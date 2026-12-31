/**
 * cli-project-serve.mjs — W8CLI-06 `.voxel.json` 工程长会话。
 *
 * 与 lib/cli-serve.mjs 的宏文本会话严格分离：
 *   - kind = "voxel-project"
 *   - 内存中持有 headless CutPlayer，复用 W8 调度事务与 ScheduleHistory；
 *   - 写方法先改内存 host / documentText，project.save 才原子落盘；
 *   - 不把工程状态塞进 doc serve 的 currentText。
 *
 * 本模块不直接 import node:fs；readFile / atomicWrite 由 CLI 或测试注入。
 * JSON-lines 传输由 cli.mjs 负责，这里只处理一行请求与状态迁移。
 */

import { createHash } from 'node:crypto';
import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import { inspectProjectText, summarizeSidecarMerge } from './cli-project.mjs?v=202612292140';
import {
  planSrtCommand,
  importSrtCommand,
  listSpeakersCommand,
  mapSpeakerCommand,
  parseSrtCommand,
} from './cli-srt.mjs?v=202612292140';
import { planDialogueCommand } from './cli-dialogue.mjs?v=202612292140';
import {
  planScheduleCommand,
  applyScheduleCommand,
  applyScheduleBatchCommand,
} from './cli-schedule.mjs?v=202612292140';
import {
  listRecipesCommand,
  planRecipeCommand,
  applyRecipeCommand,
} from './cli-recipe.mjs?v=202612292140';
import {
  buildTimingPlanForHost,
  applyTimingOperations,
  buildCoveragePlanForHost,
  applyCoverageOperations,
  TIMING_PLAN_ENVELOPE_SCHEMA,
} from './cli-timing.mjs?v=202612292140';
import { W9_TIMING_PLAN_SCHEMA } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
  MACRO_PLAYBACK_APPLICATION_SCHEMA,
  MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
} from '../js/macro-playback-application.mjs?v=202612292140';
import {
  undoTimingBatch,
  redoTimingBatch,
  getTimingBatchHistory,
} from '../js/timing-batch-transaction.mjs?v=202612292140';
import { withW9DerivedImpact } from '../js/w9-derived-impact.mjs?v=202612292140';
import { runDerivedInvalidation } from '../js/derived-invalidation-runtime.mjs?v=202612292140';
import {
  listCombatEdgesForHost,
  alignCombatForHost,
} from './cli-combat.mjs?v=202612292140';
import {
  createCombatPairForHost,
  appendCombatAttackForHost,
  moveCombatEndpointForHost,
  bakeCombatEdgeForHost,
  clearCombatBakeForHost,
  undoCombatForHost,
  redoCombatForHost,
} from './cli-combat-mutations.mjs?v=202612292140';
import { repairW10DerivedArtifactsForHost } from './cli-combat-derived-repair.mjs?v=202612292140';
import { reapplyMacroForHost } from './cli-project-macro.mjs?v=202612292140';
import { describeTimelineForHost } from './cli-timeline-describe.mjs?v=202612292140';
import { inspectW10DerivedArtifacts } from '../js/w10-derived-status.mjs?v=202612292140';
import { getCommandJournal } from '../js/durable-command-journal.mjs?v=202612292140';
import { LIMITS } from './cli-serve.mjs?v=202612292140';

export const PROJECT_SESSION_KIND = 'voxel-project';
export const PROJECT_SERVE_SCHEMA = 'voxel.cli-project-serve/v1';

const MUTATING_COMMANDS = new Set([
  'srt.import',
  'speaker.map',
  'schedule.apply',
  'schedule.batch',
  'recipe.apply',
  'schedule.undo',
  'schedule.redo',
  'timing.autoApply',
  'timing.apply',
  'timing.undo',
  'timing.redo',
  'coverage.apply',
  'combat.align',
  'combat.create',
  'combat.appendAttack',
  'combat.moveEndpoint',
  'combat.bake',
  'combat.clearBake',
  'combat.repairDerived',
  'combat.undo',
  'combat.redo',
  'macro.reapply',
]);

export function initProjectSessionState() {
  return {
    kind: PROJECT_SESSION_KIND,
    open: false,
    path: null,
    sourceDocument: null,
    originalText: null,
    documentText: null,
    // W8CLI-06 工单中的 host：长会话 CutPlayer。W8 speakerMaps、调度事务和
    // ScheduleHistory 都由该对象持有；history 只保留其调度历史对象引用。
    host: null,
    history: null,
    timingHistoryDepth: { undo: 0, redo: 0, limit: 50, kind: 'w9-batch' },
    timingHistoryReset: null,
    identityMigration: null,
    dirty: false,
    changes: 0,
    revision: 0,
    badLineStreak: 0,
    lastSavedAt: null,
  };
}

function sha256(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function jsonText(value, fallbackLabel = 'JSON 参数') {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch (error) {
    const e = new Error(`${fallbackLabel}无法序列化：${error.message}`);
    e.code = 'INVALID_JSON';
    throw e;
  }
}

function success(id, result, state) {
  return {
    response: {
      jsonrpc: '2.0',
      id: id ?? null,
      ok: true,
      result,
    },
    state,
    exit: false,
  };
}

function failure(id, code, message, state, data = null, exit = false) {
  const error = { code, message };
  if (data && typeof data === 'object') error.data = data;
  return {
    response: {
      jsonrpc: '2.0',
      id: id ?? null,
      ok: false,
      error,
    },
    state,
    exit,
  };
}

function commandFailure(id, res, state, fallbackCode = 'COMMAND_FAILED') {
  const code = res?.result?.error?.code || res?.error?.code || fallbackCode;
  const message = res?.result?.error?.message || res?.human || code;
  return failure(id, code, message, state, {
    commandResult: res?.result || null,
    exitCode: res?.code ?? 1,
  });
}

function requireOpen(id, state) {
  if (!state.open || !state.host || state.documentText == null) {
    return failure(id, 'NOT_OPEN', '工程会话尚未打开；先调用 project.open。', state);
  }
  return null;
}

function parseProjectFile(text, path) {
  let sourceDocument;
  try {
    sourceDocument = JSON.parse(text);
  } catch (error) {
    const e = new Error(`工程 JSON 解析失败：${error.message}`);
    e.code = 'INVALID_PROJECT_JSON';
    throw e;
  }
  if (!sourceDocument || typeof sourceDocument !== 'object' || !sourceDocument.macroText) {
    const e = new Error('不是合法 voxel.project 文档：缺少 macroText。');
    e.code = 'INVALID_PROJECT_DOCUMENT';
    throw e;
  }

  const { player, imported } = createHeadlessCutPlayer(text);
  if (!imported?.ok) {
    const e = new Error(imported?.error || imported?.code || 'PROJECT_IMPORT_FAILED');
    e.code = imported?.code || 'PROJECT_IMPORT_FAILED';
    e.importResult = imported;
    throw e;
  }
  return { sourceDocument, host: player, importResult: imported };
}

function statusResult(state) {
  const historyDepth = typeof state.host?.getScheduleHistory === 'function'
    ? state.host.getScheduleHistory()
    : null;
  const timingHistoryDepth = state.host?._w9TimingBatchHistory
    ? getTimingBatchHistory(state.host)
    : { undo: 0, redo: 0, limit: 50, kind: 'w9-batch' };
  return {
    kind: PROJECT_SESSION_KIND,
    schema: PROJECT_SERVE_SCHEMA,
    open: state.open,
    path: state.path,
    dirty: state.dirty,
    changes: state.changes,
    revision: state.revision,
    inputFingerprint: state.documentText ? sha256(state.originalText || state.documentText) : null,
    documentFingerprint: state.documentText ? sha256(state.documentText) : null,
    scheduleHistoryDepth: historyDepth,
    timingHistoryDepth,
    timingHistoryReset: state.timingHistoryReset || null,
    speakerMapScopes: state.host?.w8SpeakerMaps
      ? Object.keys(state.host.w8SpeakerMaps).length
      : 0,
    lastSavedAt: state.lastSavedAt,
  };
}

function lineDiff(originalText, currentText) {
  const oldLines = String(originalText || '').split(/\r?\n/);
  const newLines = String(currentText || '').split(/\r?\n/);
  const changedLines = [];
  const max = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < max; i += 1) {
    if (oldLines[i] !== newLines[i]) changedLines.push(i + 1);
  }
  return {
    changedCount: changedLines.length,
    changedLines: changedLines.slice(0, 100),
    oldLineCount: oldLines.length,
    newLineCount: newLines.length,
  };
}

function stripReimportedW9Journal(documentText) {
  // SRT/说话人映射会重建宏文本与 host；旧 W9 批次的实体逆操作不能跨重建播放。
  // 持久化后不能再依赖“新 host 默认没有内存栈”，必须在重新导入前移除对应 sidecar。
  try {
    const doc = JSON.parse(documentText);
    const aggregates = doc?.sidecar?.w11CommandJournal?.aggregates;
    if (aggregates && Object.prototype.hasOwnProperty.call(aggregates, 'w9Batch')) {
      delete aggregates.w9Batch;
      if (doc.sidecar.w11CommandJournal
        && Object.keys(aggregates).length === 0
        && !doc.sidecar.w11CommandJournal.appliedCommandIds?.length) {
        delete doc.sidecar.w11CommandJournal;
      }
      return JSON.stringify(doc, null, 2);
    }
  } catch {
    // 非标准 JSON 交给 parseProjectFile 返回既有导入错误。
  }
  return documentText;
}

function adoptReimportedText(state, documentText) {
  // SRT/speaker 属于宏文本/映射替换；重新导入并按既有语义清空调度历史。
  const sanitizedText = stripReimportedW9Journal(documentText);
  const { host, importResult } = parseProjectFile(sanitizedText, state.path);
  return {
    ...state,
    host,
    history: null,
    timingHistoryReset: {
      reason: 'host-reimported',
      at: new Date().toISOString(),
      previousDepth: state.host?._w9TimingBatchHistory ? getTimingBatchHistory(state.host) : null,
    },
    timingHistoryDepth: { undo: 0, redo: 0, limit: 50, kind: 'w9-batch' },
    identityMigration: importResult?.identityMigration || null,
    documentText: sanitizedText,
    dirty: sanitizedText !== state.originalText,
    changes: state.changes + 1,
    revision: state.revision + 1,
  };
}

function adoptSameHostExport(state, host = state.host, changesIncrement = 1) {
  const documentObject = host.exportProjectDocument({
    name: state.sourceDocument?.name,
  });
  const documentText = JSON.stringify(documentObject, null, 2);
  return {
    ...state,
    host,
    history: host._scheduleHistory || state.history,
    timingHistoryReset: null,
    timingHistoryDepth: host._w9TimingBatchHistory
      ? getTimingBatchHistory(host)
      : { undo: 0, redo: 0, limit: 50, kind: 'w9-batch' },
    documentText,
    dirty: documentText !== state.originalText,
    changes: state.changes + changesIncrement,
    revision: state.revision + 1,
  };
}

function mappingArgs(params = {}) {
  return {
    scope: params.scope || null,
    mappings: Array.isArray(params.mappings) ? params.mappings : [],
  };
}

function serveDerivedRuntimeOptions(p = {}) {
  return {
    convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    allowConfirmation: p.derivedRuntimeConfirm === true || p.confirm === true,
    allowRipple: p.allowRipple === true,
    allowOverwriteManual: p.allowOverwriteManual === true,
    allowAmbiguousIdentity: p.allowAmbiguousIdentity === true,
    ...(p.w10Policies && typeof p.w10Policies === 'object' ? { w10Policies: p.w10Policies } : {}),
  };
}

function maybeRunServeDerivedRuntime(host, p, context) {
  if (p.derivedRuntime !== true && p.derived_runtime !== true) return null;
  return runDerivedInvalidation(host, context, serveDerivedRuntimeOptions(p));
}

function dialogueOptions(params = {}) {
  return {
    converge: params.converge ?? null,
    start: params.start ?? null,
    end: params.end ?? null,
    recipe: params.recipe ?? null,
    capacityPolicy: params.capacityPolicy ?? null,
    mergeGap: params.mergeGap ?? null,
    minimumShotDuration: params.minimumShotDuration ?? null,
  };
}

async function dispatch(id, method, params, state, opts) {
  const p = params && typeof params === 'object' ? params : {};

  if (method === 'ping') {
    return success(id, { pong: true, kind: PROJECT_SESSION_KIND }, state);
  }

  if (method === 'project.open') {
    if (state.open) {
      return failure(id, 'ALREADY_OPEN', '工程会话已打开；先 project.close。', state);
    }
    const path = p.path;
    if (!path) return failure(id, 'INVALID_PARAMS', 'project.open 需要 path。', state);
    if (typeof opts.readFile !== 'function') {
      return failure(id, 'IO_UNAVAILABLE', '未注入 readFile。', state);
    }

    let text;
    try {
      text = opts.readFile(path);
    } catch (error) {
      return failure(id, 'FILE_NOT_FOUND', `文件不存在或不可读：${path}`, state, {
        reason: error.code || error.message,
      });
    }

    try {
      const { sourceDocument, host, importResult } = parseProjectFile(text, path);
      const promotionCount = importResult?.identityMigration?.counts?.convergePromotions || 0;
      // W8DATA-01：旧组身份提升只发生在内存；打开时生成待保存导出文本，显式 project.save 才落盘。
      let documentText = text;
      let dirty = false;
      if (promotionCount > 0) {
        const migratedDocument = host.exportProjectDocument({ name: sourceDocument.name });
        documentText = `${JSON.stringify(migratedDocument, null, 2)}\n`;
        dirty = true;
      }
      const next = {
        ...initProjectSessionState(),
        open: true,
        path,
        sourceDocument,
        originalText: text,
        documentText,
        host,
        identityMigration: importResult?.identityMigration || null,
        timingHistoryDepth: getTimingBatchHistory(host),
        dirty,
        changes: dirty ? 1 : 0,
      };
      const openMergeSummary = summarizeSidecarMerge(importResult?.sidecarMerge || null);
      const schedulingDiagnostics = openMergeSummary
        ? {
            onConflict: openMergeSummary.onConflict,
            conflictCount: openMergeSummary.conflictCount,
            conflicts: openMergeSummary.conflicts,
            droppedSidecarNodeIds: openMergeSummary.droppedSidecarNodeIds,
          }
        : null;
      return success(id, {
        ...statusResult(next),
        identityMigration: next.identityMigration,
        schedulingDiagnostics,
      }, next);
    } catch (error) {
      return failure(id, error.code || 'PROJECT_IMPORT_FAILED', error.message, initProjectSessionState(), {
        importResult: error.importResult || null,
      });
    }
  }

  if (method === 'project.close') {
    // 幂等关闭：host、speakerMaps、ScheduleHistory 均随状态对象释放。
    return success(id, { closed: true, discardedDirty: state.dirty }, initProjectSessionState());
  }

  const openError = requireOpen(id, state);
  if (openError) return openError;

  if (method === 'project.status') {
    return success(id, statusResult(state), state);
  }

  if (method === 'project.diff') {
    return success(id, {
      dirty: state.dirty,
      ...lineDiff(state.originalText, state.documentText),
      originalFingerprint: sha256(state.originalText),
      currentFingerprint: sha256(state.documentText),
    }, state);
  }

  if (method === 'project.save' || method === 'project.saveAs') {
    const target = method === 'project.saveAs' ? p.path : (p.path || state.path);
    if (!target) return failure(id, 'INVALID_PARAMS', '保存需要 path；或使用 project.saveAs。', state);
    if (typeof opts.atomicWrite !== 'function') {
      return failure(id, 'IO_UNAVAILABLE', '未注入 atomicWrite。', state);
    }
    try {
      opts.atomicWrite(target, state.documentText);
    } catch (error) {
      // 原子写实现负责清理临时文件并保证旧目标不被截断；会话内存保持不变。
      return failure(id, 'SAVE_FAILED', `保存失败：${error.message}`, state, {
        path: target,
        code: error.code || null,
      });
    }
    const savedState = {
      ...state,
      path: target,
      originalText: state.documentText,
      sourceDocument: safeParse(state.documentText, state.sourceDocument),
      dirty: false,
      changes: 0,
      lastSavedAt: opts.now ? opts.now() : new Date().toISOString(),
    };
    return success(id, { saved: true, path: target, ...statusResult(savedState) }, savedState);
  }

  if (method === 'timeline.stats') {
    const res = inspectProjectText(state.documentText, { command: 'timeline.stats' });
    if (res.code !== 0) return commandFailure(id, res, state, 'TIMELINE_STATS_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'timeline.describe') {
    if (!state.host) {
      return failure(id, 'PROJECT_NOT_OPEN', '请先 project.open 再调用 timeline.describe。', state);
    }
    const described = describeTimelineForHost(state.host, {
      trackId: p.trackId,
      kind: p.kind,
    });
    if (!described.ok) {
      return failure(id, described.code || 'TIMELINE_DESCRIBE_FAILED', described.message || '时间线描述失败。', state);
    }
    return success(id, described, state);
  }

  if (method === 'srt.plan') {
    const srtText = p.srtText ?? (p.srtPath ? opts.readFile?.(p.srtPath) : null);
    if (srtText == null) return failure(id, 'INVALID_PARAMS', 'srt.plan 需要 srtText 或可读 srtPath。', state);
    const args = mappingArgs(p);
    const res = planSrtCommand(state.documentText, srtText, args);
    if (res.code !== 0) return commandFailure(id, res, state, 'SRT_PLAN_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'srt.import') {
    const srtText = p.srtText ?? (p.srtPath ? opts.readFile?.(p.srtPath) : null);
    if (srtText == null) return failure(id, 'INVALID_PARAMS', 'srt.import 需要 srtText 或可读 srtPath。', state);
    const args = {
      ...mappingArgs(p),
      forceSrtTimes: p.forceSrtTimes === true || p.force === true,
    };
    const res = importSrtCommand(state.documentText, srtText, args);
    if (res.code !== 0 || !res.documentText) {
      return commandFailure(
        id,
        res,
        state,
        res.result?.error?.code === 'SRT_MANUAL_TIME_CONFLICTS'
          ? 'SRT_MANUAL_TIME_CONFLICTS'
          : 'SRT_IMPORT_FAILED'
      );
    }
    const next = adoptReimportedText(state, res.documentText);
    const derivedRuntime = maybeRunServeDerivedRuntime(next.host, p, {
      trigger: 'subtitle-change',
      changedDomainIds: ['subtitle-caption'],
      convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    });
    const finalState = derivedRuntime?.summary?.writes > 0 ? adoptSameHostExport(next) : next;
    return success(id, {
      ...res.result,
      ...(derivedRuntime ? { derivedRuntime } : {}),
      ...statusResult(finalState),
    }, finalState);
  }

  if (method === 'speaker.list') {
    const res = listSpeakersCommand(state.documentText);
    if (res.code !== 0) return commandFailure(id, res, state, 'SPEAKER_LIST_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'speaker.map') {
    if (!p.speaker || !p.role) {
      return failure(id, 'INVALID_PARAMS', 'speaker.map 需要 speaker 与 role。', state);
    }
    const res = mapSpeakerCommand(state.documentText, p.speaker, p.role, p.scope || null);
    if (res.code !== 0 || !res.documentText) return commandFailure(id, res, state, 'SPEAKER_MAP_FAILED');
    const next = adoptReimportedText(state, res.documentText);
    return success(id, { ...res.result, ...statusResult(next) }, next);
  }

  if (method === 'dialogue.plan') {
    const res = await planDialogueCommand(state.documentText, dialogueOptions(p));
    if (res.code !== 0) return commandFailure(id, res, state, 'DIALOGUE_PLAN_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'recipe.list') {
    const res = await listRecipesCommand();
    if (res.code !== 0) return commandFailure(id, res, state, 'RECIPE_LIST_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'recipe.plan') {
    const requestText = jsonText(p.request ?? p.requestText, 'recipe request');
    if (!requestText) return failure(id, 'INVALID_PARAMS', 'recipe.plan 需要 request 对象或 requestText。', state);
    const res = await planRecipeCommand(state.documentText, requestText);
    if (res.code !== 0) return commandFailure(id, res, state, 'RECIPE_PLAN_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'recipe.apply') {
    const requestText = jsonText(p.request ?? p.requestText, 'recipe request');
    if (!requestText) return failure(id, 'INVALID_PARAMS', 'recipe.apply 需要 request 对象或 requestText。', state);
    const res = await applyRecipeCommand(state.documentText, requestText, { player: state.host });
    if (res.code !== 0 || !res.documentText) return commandFailure(id, res, state, 'RECIPE_APPLY_FAILED');
    const next = adoptSameHostExport(state);
    return success(id, { ...res.result, ...statusResult(next) }, next);
  }

  if (method === 'schedule.plan') {
    const requestText = jsonText(p.request ?? p.requestText, 'schedule request');
    if (!requestText) return failure(id, 'INVALID_PARAMS', 'schedule.plan 需要 request 对象或 requestText。', state);
    const res = planScheduleCommand(state.documentText, requestText);
    if (res.code !== 0) return commandFailure(id, res, state, 'SCHEDULE_PLAN_FAILED');
    return success(id, res.result, state);
  }

  if (method === 'schedule.apply') {
    const requestText = jsonText(p.request ?? p.requestText ?? p.plan, 'schedule request/plan');
    if (!requestText) return failure(id, 'INVALID_PARAMS', 'schedule.apply 需要 request、requestText 或 plan。', state);
    const res = applyScheduleCommand(state.documentText, requestText, {
      allowRipple: p.allowRipple === true,
      player: state.host,
    });
    if (res.code !== 0 || !res.documentText) return commandFailure(id, res, state, 'SCHEDULE_APPLY_FAILED');
    const derivedRuntime = maybeRunServeDerivedRuntime(state.host, p, {
      trigger: 'schedule-write',
      changedDomainIds: ['camera-schedule'],
      convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    });
    const next = adoptSameHostExport(state);
    return success(id, {
      ...res.result,
      ...(derivedRuntime ? { derivedRuntime } : {}),
      ...statusResult(next),
    }, next);
  }

  if (method === 'schedule.batch') {
    const stepsText = jsonText(p.steps ?? p.batch ?? p.stepsText, 'schedule batch');
    if (!stepsText) return failure(id, 'INVALID_PARAMS', 'schedule.batch 需要 steps 数组/对象或 stepsText。', state);
    const res = applyScheduleBatchCommand(state.documentText, stepsText, {
      allowRipple: p.allowRipple === true,
      player: state.host,
    });
    if (res.code !== 0 || !res.documentText) {
      // 批次内核失败时已恢复 host；不推进 documentText/dirty，避免把回滚前状态当成新提交。
      return commandFailure(id, res, state, 'SCHEDULE_BATCH_FAILED');
    }
    const derivedRuntime = maybeRunServeDerivedRuntime(state.host, p, {
      trigger: 'schedule-write',
      changedDomainIds: ['camera-schedule'],
      convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    });
    const next = adoptSameHostExport(state);
    return success(id, {
      ...res.result,
      ...(derivedRuntime ? { derivedRuntime } : {}),
      ...statusResult(next),
    }, next);
  }

  if (method === 'schedule.undo' || method === 'schedule.redo') {
    const action = method === 'schedule.undo' ? 'undoScheduleTransaction' : 'redoScheduleTransaction';
    if (typeof state.host?.[action] !== 'function') {
      return failure(id, 'HISTORY_UNAVAILABLE', '当前 host 不支持调度历史。', state);
    }
    const tx = state.host[action]();
    if (!tx?.ok) {
      return failure(id, tx?.code || 'HISTORY_EMPTY', `${method} 未执行：${tx?.code || 'empty'}`, state, {
        transaction: tx || null,
      });
    }
    const derivedRuntime = maybeRunServeDerivedRuntime(state.host, p, {
      trigger: method === 'schedule.undo' ? 'w9-undo' : 'w9-redo',
      globalScope: true,
      convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    });
    const next = adoptSameHostExport(state);
    return success(id, {
      historyStack: 'schedule',
      [method === 'schedule.undo' ? 'undone' : 'redone']: true,
      receipt: tx,
      ...(derivedRuntime ? { derivedRuntime } : {}),
      ...statusResult(next),
    }, next);
  }

  if (method === 'timing.plan') {
    const srtText = p.srtText ?? (p.srtPath ? opts.readFile?.(p.srtPath) : null);
    if (p.srtPath && srtText == null) {
      return failure(id, 'SRT_NOT_FOUND', `SRT 文件不存在或不可读：${p.srtPath}`, state);
    }
    const built = buildTimingPlanForHost(state.host, {
      srtText,
      converge: p.converge ?? p.group ?? null,
      start: p.start ?? null,
      end: p.end ?? null,
      bindings: p.bindings,
      binding: p.binding,
      overrides: p.overrides,
      lockedNodeIds: p.lockedNodeIds,
      allowOverwriteManual: p.allowOverwriteManual === true,
      tailPadding: p.tailPadding,
      headPadding: p.headPadding,
      mergeGap: p.mergeGap,
      usePlaybackPolicies: p.usePlaybackPolicies === true,
    });
    if (!built.ok) {
      return failure(id, built.code || 'TIMING_PLAN_FAILED', built.message || '节奏计划生成失败', state, built.details || null);
    }
    return success(id, {
      ...statusResult(state),
      schema: 'voxel.cli-w9-timing-plan/v1',
      projectFingerprint: sha256(state.documentText),
      cueCount: built.cueCount,
      plan: built.plan,
    }, state);
  }

  if (method === 'timing.autoPlan' || method === 'timing.autoApply') {
    const srtText = p.srtText ?? (p.srtPath ? opts.readFile?.(p.srtPath) : null);
    if (p.srtPath && srtText == null) {
      return failure(id, 'SRT_NOT_FOUND', `SRT 文件不存在或不可读：${p.srtPath}`, state);
    }
    let cues;
    if (srtText != null) {
      const parsed = parseSrtCommand(srtText, { knownSpeakers: p.knownSpeakers });
      if (parsed.code !== 0) {
        return failure(id, parsed.result?.error?.code || 'SRT_PARSE_FAILED', parsed.result?.error?.message || 'SRT 解析失败', state, parsed.result || null);
      }
      cues = parsed.result.cues;
    }
    const plan = buildMacroPlaybackAutoPlan(state.host, {
      convergeId: p.converge ?? p.group ?? p.convergeId ?? null,
      start: p.start ?? null,
      end: p.end ?? null,
      cues,
      speakerMap: p.speakerMap,
      minimumShotDuration: p.minimumShotDuration,
      mergeGap: p.mergeGap,
      headPadding: p.headPadding,
      tailPadding: p.tailPadding,
      extendAction: p.extendAction,
      ripple: p.ripple,
      usePlaybackPolicies: p.usePlaybackPolicies !== false,
      bindings: p.bindings,
      binding: p.binding,
      overrides: p.overrides,
      lockedNodeIds: p.lockedNodeIds,
      allowOverwriteManual: p.allowOverwriteManual === true,
    });

    if (method === 'timing.autoPlan') {
      return success(id, {
        ...statusResult(state),
        schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
        planSchema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
        projectFingerprint: sha256(state.documentText),
        plan,
      }, state);
    }

    const application = applyMacroPlaybackAutoPlan(state.host, plan, {
      allowRipple: p.allowRipple === true,
      allowConfirmation: p.allowConfirmation === true || p.confirm === true,
      allowOverwriteManual: p.allowOverwriteManual === true,
      allowAmbiguousIdentity: p.allowAmbiguousIdentity === true,
      selectedKeys: p.selectedKeys,
      batchIdempotencyKey: p.batchIdempotencyKey,
    });
    if (!application.ok) {
      return failure(id, application.code || 'AUTO_APPLY_FAILED', application.message || '自动时长应用失败', state, {
        plan,
        application,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, {
      applied: application.applied === true,
      alreadyApplied: application.alreadyApplied === true,
      schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
      planSchema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
      plan,
      application,
      batchKey: application.batchKey,
      receipt: application.receipt,
      timingHistory: getTimingBatchHistory(state.host),
      ...statusResult(next),
    }, next);
  }

  if (method === 'timing.apply') {
    const requestEnvelope = p.schema === TIMING_PLAN_ENVELOPE_SCHEMA ? p : null;
    const nestedEnvelope = p.plan?.schema === TIMING_PLAN_ENVELOPE_SCHEMA
      ? p.plan
      : (p.plan?.plan?.schema === W9_TIMING_PLAN_SCHEMA ? p.plan : null);
    const w9Plan = p.plan?.schema === W9_TIMING_PLAN_SCHEMA
      ? p.plan
      : (p.plan?.plan?.schema === W9_TIMING_PLAN_SCHEMA ? p.plan.plan : null);
    const envelope = requestEnvelope || nestedEnvelope;
    const operations = p.operations
      ?? w9Plan?.operations
      ?? envelope?.plan?.operations
      ?? null;
    if (!Array.isArray(operations)) {
      return failure(id, 'INVALID_PARAMS', 'timing.apply 需要 operations 数组，或包含 plan.operations 的计划。', state);
    }

    const expectedFingerprint = p.projectFingerprint
      ?? envelope?.projectFingerprint
      ?? p.plan?.projectFingerprint
      ?? null;
    if (
      expectedFingerprint
      && expectedFingerprint !== sha256(state.documentText)
      && p.allowStale !== true
    ) {
      return failure(id, 'TIMING_PLAN_STALE', '计划基于的工程状态已变化；请重新 timing.plan。', state, {
        expectedFingerprint,
        actualFingerprint: sha256(state.documentText),
      });
    }

    const batch = applyTimingOperations(state.host, operations, {
      allowRipple: p.allowRipple === true,
      allowOverwriteManual: p.allowOverwriteManual === true,
      allowAmbiguousIdentity: p.allowAmbiguousIdentity === true,
      selectedKeys: p.selectedKeys,
      batchIdempotencyKey: p.batchIdempotencyKey,
      derivedRuntime: p.derivedRuntime === true || p.derived_runtime === true,
      convergeId: p.convergeId ?? p.converge ?? p.group ?? envelope?.options?.converge ?? null,
      allowConfirmation: p.derivedRuntimeConfirm === true || p.confirm === true,
      w10Policies: p.w10Policies,
    });
    if (!batch.ok) {
      return failure(id, batch.code || 'TIMING_APPLY_FAILED', batch.message || 'W9 批次执行失败', state, {
        failedIndex: batch.failedIndex ?? null,
        failedOp: batch.failedOp || null,
        rolledBack: batch.rolledBack === true,
        executedCount: batch.executedCount ?? 0,
        detail: batch.detail || null,
      });
    }

    const next = adoptSameHostExport(state);
    return success(id, {
      applied: true,
      historyStack: 'w9-batch',
      batchKey: batch.batchKey,
      receipt: batch.receipt,
      timingHistory: batch.history,
      derivedImpact: batch.derivedImpact || null,
      derivedRuntime: batch.derivedRuntime || null,
      ...statusResult(next),
    }, next);
  }

  if (method === 'timing.undo' || method === 'timing.redo') {
    const action = method === 'timing.undo' ? undoTimingBatch : redoTimingBatch;
    const result = action(state.host);
    if (!result?.ok) {
      return failure(id, result?.code || 'W9_HISTORY_EMPTY', `${method} 未执行：${result?.code || 'empty'}`, state, {
        historyStack: 'w9-batch',
        transaction: result || null,
      });
    }
    const impactResult = withW9DerivedImpact(state.host, result);
    const derivedRuntime = maybeRunServeDerivedRuntime(state.host, p, {
      trigger: method === 'timing.undo' ? 'w9-undo' : 'w9-redo',
      globalScope: true,
      convergeId: p.convergeId ?? p.converge ?? p.group ?? null,
    });
    const next = adoptSameHostExport(state);
    return success(id, {
      historyStack: 'w9-batch',
      [method === 'timing.undo' ? 'undone' : 'redone']: true,
      transaction: impactResult,
      derivedImpact: impactResult.derivedImpact || null,
      derivedRuntime: derivedRuntime || null,
      timingHistory: getTimingBatchHistory(state.host),
      ...statusResult(next),
    }, next);
  }

  if (method === 'coverage.plan') {
    const built = buildCoveragePlanForHost(state.host, {
      converge: p.converge ?? p.group ?? null,
      start: p.start ?? null,
      end: p.end ?? null,
      roleTracks: p.roleTracks,
      roleLanes: p.roleLanes,
      memberIds: p.memberIds,
      includeReactions: p.includeReactions === true,
      reactionMinGap: p.reactionMinGap,
    });
    if (!built.ok) {
      return failure(id, built.code || 'COVERAGE_PLAN_FAILED', built.message || '镜头覆盖计划生成失败', state, built.details || null);
    }
    return success(id, {
      ...statusResult(state),
      schema: 'voxel.cli-w9-coverage-plan/v1',
      projectFingerprint: sha256(state.documentText),
      cueCount: built.cueCount,
      plan: built.plan,
    }, state);
  }

  if (method === 'coverage.apply') {
    const operations = p.operations ?? p.plan?.operations ?? null;
    if (!Array.isArray(operations) || operations.length === 0) {
      return failure(id, 'INVALID_PARAMS', 'coverage.apply 需要非空 operations 数组，或包含 plan.operations 的计划。', state);
    }

    const expectedFingerprint = p.projectFingerprint ?? p.plan?.projectFingerprint ?? null;
    if (
      expectedFingerprint
      && expectedFingerprint !== sha256(state.documentText)
      && p.allowStale !== true
    ) {
      return failure(id, 'COVERAGE_PLAN_STALE', '覆盖计划基于的工程状态已变化；请重新 coverage.plan。', state, {
        expectedFingerprint,
        actualFingerprint: sha256(state.documentText),
      });
    }

    const batch = applyCoverageOperations(state.host, operations, {
      selectedKeys: p.selectedKeys,
      includeUnconfirmedReactions: p.includeReactions === true || p.includeUnconfirmedReactions === true,
      batchIdempotencyKey: p.batchIdempotencyKey,
      derivedRuntime: p.derivedRuntime === true || p.derived_runtime === true,
      convergeId: p.convergeId ?? p.converge ?? p.group ?? p.plan?.options?.converge ?? null,
      allowConfirmation: p.derivedRuntimeConfirm === true || p.confirm === true || p.includeReactions === true,
      w10Policies: p.w10Policies,
    });
    if (!batch.ok) {
      return failure(id, batch.code || 'COVERAGE_APPLY_FAILED', batch.message || 'coverage 批次执行失败', state, {
        failedIndex: batch.failedIndex ?? null,
        failedOp: batch.failedOp || null,
        rolledBack: batch.rolledBack === true,
        executedCount: batch.executedCount ?? 0,
      });
    }

    const next = adoptSameHostExport(state);
    return success(id, {
      applied: true,
      historyStack: 'w9-batch',
      batchKey: batch.batchKey,
      receipt: batch.receipt,
      timingHistory: batch.history,
      derivedImpact: batch.derivedImpact || null,
      derivedRuntime: batch.derivedRuntime || null,
      ...statusResult(next),
    }, next);
  }

  if (method === 'combat.edges') {
    return success(id, listCombatEdgesForHost(state.host), state);
  }

  if (method === 'combat.doctor') {
    return success(id, inspectW10DerivedArtifacts(state.host), state);
  }

  if (method === 'journal.inspect') {
    const journal = getCommandJournal(state.host);
    return success(id, {
      schema: 'voxel.w11-journal-inspect/v1',
      eventSeq: journal.eventSeq || 0,
      eventCount: journal.events.length,
      events: journal.timeline(),
      aggregates: {
        w10Combat: journal.depth('w10Combat'),
        w9Batch: getTimingBatchHistory(state.host),
      },
      appliedCommandCount: journal.appliedCommandIds.size,
      derived: {
        w10Bakes: inspectW10DerivedArtifacts(state.host),
      },
    }, state);
  }

  if (method === 'combat.align') {
    const result = alignCombatForHost(state.host, {
      edgeId: p.edgeId,
      attackNodeId: p.attackNodeId,
      defenseNodeId: p.defenseNodeId,
      role: p.role,
    });
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_ALIGN_FAILED', result.detail?.message || 'W10 接触对齐失败', state, {
        alignment: result,
      });
    }

    const next = adoptSameHostExport(state);
    return success(id, {
      ...result,
      ...statusResult(next),
    }, next);
  }

  if (method === 'combat.create') {
    const result = createCombatPairForHost(state.host, p);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_CREATE_FAILED', result.message || 'W10 建对失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.appendAttack') {
    const result = appendCombatAttackForHost(state.host, p);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_APPEND_FAILED', result.message || 'W10 追加攻击失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.moveEndpoint') {
    const result = moveCombatEndpointForHost(state.host, p);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_MOVE_ENDPOINT_FAILED', result.message || 'W10 端点换轴失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.bake') {
    const result = bakeCombatEdgeForHost(state.host, p);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_BAKE_FAILED', result.message || 'W10 烘焙失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.clearBake') {
    const result = clearCombatBakeForHost(state.host, p);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_CLEAR_BAKE_FAILED', result.message || 'W10 清除烘焙失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.repairDerived') {
    const result = repairW10DerivedArtifactsForHost(state.host, p);
    // 顺序批处理可能在部分 edge 成功后失败；只要 host 已变更就导出当前状态，
    // 不把已成功的 bake/clear 回滚，调用方可按 W10 历史逐条 undo。
    const next = result.changed ? adoptSameHostExport(state) : state;
    if (!result.ok) {
      return failure(
        id,
        result.code || 'COMBAT_DERIVED_REPAIR_FAILED',
        result.message || 'W10 派生修复失败',
        next,
        { combatRepair: result },
      );
    }
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.undo') {
    const result = undoCombatForHost(state.host);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_UNDO_FAILED', result.message || 'W10 撤销失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'combat.redo') {
    const result = redoCombatForHost(state.host);
    if (!result.ok) {
      return failure(id, result.code || 'COMBAT_REDO_FAILED', result.message || 'W10 重做失败', state, {
        combatMutation: result,
      });
    }
    const next = adoptSameHostExport(state);
    return success(id, { ...result, ...statusResult(next) }, next);
  }

  if (method === 'macro.reapply') {
    const pipeline = p.pipeline === true || p.autoPipeline === true || p.fullPipeline === true;
    const autoTiming = !pipeline && (p.autoTiming === true || p.autoTimingApply === true);
    // WP14-F：serve 复用同一 SRT 解析器/cues 输入面；显式 cues 优先，其次 srtText/srtPath。
    let cues = Array.isArray(p.cues) ? p.cues : undefined;
    if (!cues) {
      const srtText = p.srtText ?? (p.srtPath ? opts.readFile?.(p.srtPath) : null);
      if (srtText != null) {
        const parsed = parseSrtCommand(srtText);
        if (parsed.code !== 0) return failure(id, 'SRT_PARSE_ERRORS', parsed.result?.error?.message || 'SRT 解析失败', state, { srt: parsed.result });
        cues = parsed.result.cues;
      }
    }
    const result = reapplyMacroForHost(state.host, p.macroText, {
      onConflict: p.mergeStrategy || p.onConflict,
      mergeStrategy: p.mergeStrategy || p.onConflict,
      pipeline,
      atomic: pipeline ? p.atomic !== false : p.atomic === true,
      confirm: p.confirm === true || p.allowConfirmation === true,
      repairW10: p.repairW10 === true,
      w10RepairGate: p.w10RepairGate === true,
      w10Policies: p.w10Policies,
      stages: p.stages,
      autoTiming,
      autoTimingApply: p.autoTimingApply === true,
      allowConfirmation: p.allowConfirmation === true || p.confirm === true,
      allowRipple: p.allowRipple === true,
      allowOverwriteManual: p.allowOverwriteManual === true,
      allowAmbiguousIdentity: p.allowAmbiguousIdentity === true,
      converge: p.converge ?? p.convergeId ?? p.group ?? null,
      usePlaybackPolicies: p.usePlaybackPolicies !== false,
      cues,
      speakerMap: p.speakerMap,
      roleTracks: p.roleTracks,
      roleLanes: p.roleLanes,
      memberIds: p.memberIds,
      moverId: p.moverId,
      lockedNodeIds: p.lockedNodeIds,
      binding: p.binding,
      bindings: p.bindings,
      overrides: p.overrides,
      selectedKeys: p.selectedKeys,
      batchIdempotencyKey: p.batchIdempotencyKey,
      derivedRuntime: p.derivedRuntime === true || p.derived_runtime === true,
    });
    if (!result.ok) {
      const next = result.macroReapply?.applied === true ? adoptSameHostExport(state) : state;
      return failure(id, result.code || 'MACRO_REAPPLY_FAILED', result.message || '当前工程宏重应用失败', next, {
        macroReapply: result.macroReapply || result,
        autoTiming: result.autoTiming || null,
        pipeline: result.pipeline || null,
      });
    }

    const next = adoptSameHostExport(state);
    return success(id, {
      ...result,
      ...statusResult(next),
    }, next);
  }

  return failure(id, 'METHOD_NOT_FOUND', `未知工程会话方法：${method}`, state);
}

function safeParse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * 处理一行 JSON 请求。异步方法也统一返回 Promise<{response,state,exit}>。
 * 无 id 的通知按 JSON-RPC 不产生响应（response=null）。
 */
export async function handleProjectMessage(line, state = initProjectSessionState(), opts = {}) {
  const text = String(line ?? '');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.MAX_REQUEST_BYTES) {
    return failure(null, 'LINE_TOO_LONG', `单行超过 ${LIMITS.MAX_REQUEST_BYTES} 字节。`, state);
  }

  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    const streak = state.badLineStreak + 1;
    const next = { ...state, badLineStreak: streak };
    return failure(null, 'BAD_JSON', '请求不是合法 JSON。', next, null, streak >= LIMITS.MAX_BAD_LINES);
  }

  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
    return failure(msg?.id ?? null, 'INVALID_REQUEST', '缺少字符串 method。', { ...state, badLineStreak: 0 });
  }

  // JSON-RPC notification：没有 id。仍执行副作用，但不回包。
  const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id');
  const id = msg.id ?? null;

  try {
    const result = await dispatch(msg.id, msg.method, msg.params || {}, state, { ...opts, now: opts.now });
    if (isNotification) return { ...result, response: null };
    return result;
  } catch (error) {
    return failure(id, error.code || 'INTERNAL_ERROR', error.message || String(error), state, {
      stack: opts.includeStack === true ? error.stack : undefined,
    });
  }
}

export function projectServeHelp() {
  return [
    '用法：cutcli project serve',
    '',
    'JSON-lines 工程长会话：stdin 每行一个 JSON-RPC 请求，stdout 每行一个 JSON 响应；人类日志只走 stderr。',
    '请求格式：{"id":1,"method":"project.open","params":{"path":"x.voxel.json"}}',
    '',
    '方法：',
    ...PROJECT_SERVE_METHODS.map((method) => `  ${method}`),
    '',
    '写方法只修改内存 host；调用 project.save 或 project.saveAs 后才原子落盘。',
  ].join('\n');
}

export const PROJECT_SERVE_METHODS = Object.freeze([
  'ping',
  'project.open',
  'project.status',
  'project.diff',
  'project.save',
  'project.saveAs',
  'project.close',
  'timeline.stats',
  'timeline.describe',
  'srt.plan',
  'srt.import',
  'speaker.list',
  'speaker.map',
  'dialogue.plan',
  'recipe.list',
  'recipe.plan',
  'recipe.apply',
  'schedule.plan',
  'schedule.apply',
  'schedule.batch',
  'schedule.undo',
  'schedule.redo',
  'timing.plan',
  'timing.autoPlan',
  'timing.autoApply',
  'timing.apply',
  'timing.undo',
  'timing.redo',
  'coverage.plan',
  'coverage.apply',
  'combat.edges',
  'combat.doctor',
  'journal.inspect',
  'combat.align',
  'combat.create',
  'combat.appendAttack',
  'combat.moveEndpoint',
  'combat.bake',
  'combat.clearBake',
  'combat.repairDerived',
  'combat.undo',
  'combat.redo',
  'macro.reapply',
]);

export { MUTATING_COMMANDS };
