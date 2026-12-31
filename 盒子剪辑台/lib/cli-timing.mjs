/**
 * W9-04：对白节奏 plan/apply 一次性命令内核。
 *
 * 长会话 project serve 也复用本文件的 buildTimingPlanForHost/applyTimingOperations，
 * 但 serve 自己持有同一 host 与 W9 批次历史；一次性 CLI 每次从工程文本创建 headless host，
 * 成功后只返回新的工程文本，不保留进程内 undo 栈。
 */

import crypto from 'node:crypto';

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import { parseSrtCommand } from './cli-srt.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { buildDialogueTimingPlan, W9_TIMING_PLAN_SCHEMA } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import { buildDialogueShotPlan } from '../js/dialogue-shot-plan.mjs?v=202612292140';
import { compileCoveragePlan, W9_COVERAGE_PLAN_SCHEMA } from '../js/coverage-shot-compiler.mjs?v=202612292140';
import {
  applyTimingBatch,
  undoTimingBatch,
  redoTimingBatch,
} from '../js/timing-batch-transaction.mjs?v=202612292140';
import { withW9DerivedImpact } from '../js/w9-derived-impact.mjs?v=202612292140';
import {
  runDerivedInvalidation,
  collectChangedNodeIdsFromOperations,
} from '../js/derived-invalidation-runtime.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
  MACRO_PLAYBACK_APPLICATION_SCHEMA,
  MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
} from '../js/macro-playback-application.mjs?v=202612292140';

export const TIMING_CLI_SCHEMA = 'voxel.cli-w9-timing-result/v1';
export const TIMING_PLAN_ENVELOPE_SCHEMA = 'voxel.cli-w9-timing-plan/v1';
export const TIMING_APPLY_ENVELOPE_SCHEMA = 'voxel.cli-w9-timing-apply/v1';
export const COVERAGE_PLAN_ENVELOPE_SCHEMA = 'voxel.cli-w9-coverage-plan/v1';
export const COVERAGE_APPLY_ENVELOPE_SCHEMA = 'voxel.cli-w9-coverage-apply/v1';

function sha256(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function okResult(command, data = {}, human = '') {
  const result = {
    ok: true,
    schema: TIMING_CLI_SCHEMA,
    command,
    ...data,
  };
  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human,
  };
}

function errorResult(command, code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: TIMING_CLI_SCHEMA,
    command,
    applied: false,
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

function parseJson(text, label) {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return {
      error: errorResult('timing.parse', 'INVALID_JSON', `${label} 不是合法 JSON：${error.message}`, {}, 2),
    };
  }
}

function collectNodes(host) {
  const nodes = [];
  for (const track of host.tracks || []) {
    for (const node of track.nodes || []) nodes.push(node);
  }
  for (const node of host.cameraTrack?.nodes || []) nodes.push(node);
  for (const node of host.subtitles || []) nodes.push(node);
  return nodes;
}

function cuesFromSubtitles(host) {
  return (host.subtitles || []).map((sub) => {
    const start = Number(sub.time);
    const duration = Number(sub.duration);
    return {
      cueId: String(sub.id),
      captionId: String(sub.id),
      start: Number.isFinite(start) ? start : null,
      end: Number.isFinite(start) && Number.isFinite(duration) ? start + duration : null,
      speaker: sub.speaker || sub.metadata?.speaker || null,
      text: sub.text || sub.metadata?.text || '',
    };
  }).filter((cue) => cue.start != null && cue.end != null);
}

export function buildTimingPlanForHost(host, options = {}) {
  let cues;
  if (options.srtText != null) {
    const parsed = parseSrtCommand(options.srtText, { knownSpeakers: options.knownSpeakers });
    if (parsed.code !== 0) {
      return {
        ok: false,
        code: parsed.result?.error?.code || 'SRT_PARSE_FAILED',
        message: parsed.result?.error?.message || 'SRT 解析失败',
        details: parsed.result || null,
      };
    }
    cues = parsed.result.cues;
  } else if (Array.isArray(options.cues)) {
    cues = options.cues;
  } else {
    cues = cuesFromSubtitles(host);
  }

  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);

  const plan = buildDialogueTimingPlan({
    projection,
    cues,
    nodes: collectNodes(host),
    bindings: options.bindings,
    binding: options.binding,
    overrides: options.overrides,
  }, {
    convergeId: options.converge || options.convergeId || null,
    start: options.start ?? null,
    end: options.end ?? null,
    ripple: options.ripple || 'ask',
    tailPadding: options.tailPadding,
    headPadding: options.headPadding,
    mergeGap: options.mergeGap,
    lockedNodeIds: options.lockedNodeIds,
    allowOverwriteManual: options.allowOverwriteManual === true,
    usePlaybackPolicies: options.usePlaybackPolicies === true,
    ...(options.rippleShift ? { rippleShift: options.rippleShift } : {}),
  });

  return { ok: true, plan, projection, cueCount: cues.length };
}

function parseRoleMap(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function buildCoveragePlanForHost(host, options = {}) {
  const cues = options.cues || cuesFromSubtitles(host);
  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);
  const convergeId = options.converge || options.convergeId || null;
  const speakerMap = options.speakerMap || host.w8SpeakerMaps || null;

  let shotPlan = options.shotPlan || null;
  if (!shotPlan && projection) {
    shotPlan = buildDialogueShotPlan(projection, {
      convergeId,
      speakerMap,
      groupWindow: options.groupWindow,
      templateLanes: options.templateLanes,
    });
  }

  const plan = compileCoveragePlan({
    projection,
    cues,
    shots: options.shots || shotPlan?.shots || [],
    shotPlan,
    tracks: host.tracks || [],
    cameraTrack: host.cameraTrack || { nodes: [] },
    speakerMaps: host.w8SpeakerMaps || {},
    roleTracks: options.roleTracks || parseRoleMap(options.roleMap),
    roleLanes: options.roleLanes,
    memberIds: options.memberIds,
  }, {
    convergeId,
    start: options.start ?? null,
    end: options.end ?? null,
    reactionMinGap: options.reactionMinGap,
    includeReactions: options.includeReactions === true,
  });

  if (shotPlan?.warnings?.length) plan.shotPlanWarnings = shotPlan.warnings;
  return { ok: true, plan, projection, cueCount: cues.length, shotPlan };
}

/**
 * 只读 timing plan。projectText 不变；返回 envelope 中带工程指纹，apply 时用于过期检测。
 */
export function planTimingCommand(projectText, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('timing.plan', 'PROJECT_IMPORT_FAILED', error.message, {
      importResult: error.importResult || null,
    });
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'timing.plan',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
      { importResult: imported.imported },
    );
  }

  const built = buildTimingPlanForHost(imported.player, options);
  if (!built.ok) return errorResult('timing.plan', built.code, built.message, built.details || {});

  const envelope = {
    schema: TIMING_PLAN_ENVELOPE_SCHEMA,
    planSchema: W9_TIMING_PLAN_SCHEMA,
    projectFingerprint: sha256(projectText),
    cueCount: built.cueCount,
    options: {
      converge: options.converge || options.convergeId || null,
      start: options.start ?? null,
      end: options.end ?? null,
      source: options.srtText != null ? 'srt' : 'subtitles',
      usePlaybackPolicies: options.usePlaybackPolicies === true,
    },
    plan: built.plan,
  };

  return okResult('timing.plan', envelope, `W9 timing plan: ${built.plan.status}, ${built.plan.operations.length} ops`);
}

/**
 * WP11：宏播放态自动时长应用（只读组合计划）。
 * 复用 core 的 buildMacroPlaybackAutoPlan；CLI 只做工程导入、SRT 解析与 envelope。
 */
export function autoPlanTimingCommand(projectText, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('timing.auto-plan', 'PROJECT_IMPORT_FAILED', error.message, {
      importResult: error.importResult || null,
    });
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'timing.auto-plan',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
      { importResult: imported.imported },
    );
  }

  let cues;
  if (options.srtText != null) {
    const parsed = parseSrtCommand(options.srtText, { knownSpeakers: options.knownSpeakers });
    if (parsed.code !== 0) {
      return errorResult('timing.auto-plan', parsed.result?.error?.code || 'SRT_PARSE_FAILED', parsed.result?.error?.message || 'SRT 解析失败', {
        details: parsed.result || null,
      });
    }
    cues = parsed.result.cues;
  }

  const plan = buildMacroPlaybackAutoPlan(imported.player, {
    ...options,
    ...(cues ? { cues } : {}),
  });

  return okResult('timing.auto-plan', {
    schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
    planSchema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
    projectFingerprint: sha256(projectText),
    cueCount: plan.cueCount,
    options: {
      converge: options.converge || options.convergeId || null,
      source: options.srtText != null ? 'srt' : 'project',
      usePlaybackPolicies: options.usePlaybackPolicies !== false,
    },
    plan,
  }, `macro playback auto plan: ${plan.status}, ${plan.operationCount} ops`);
}

/**
 * WP11：把自动组合计划应用到同一工程并导出新文档（不直接写输入文件）。
 * 确认与 ripple 仍要求显式 flag，不因“自动”而绕过。
 */
export function autoApplyTimingCommand(projectText, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('timing.auto-apply', 'PROJECT_IMPORT_FAILED', error.message, {
      importResult: error.importResult || null,
    });
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'timing.auto-apply',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
      { importResult: imported.imported },
    );
  }

  let cues;
  if (options.srtText != null) {
    const parsed = parseSrtCommand(options.srtText, { knownSpeakers: options.knownSpeakers });
    if (parsed.code !== 0) {
      return errorResult('timing.auto-apply', parsed.result?.error?.code || 'SRT_PARSE_FAILED', parsed.result?.error?.message || 'SRT 解析失败', {
        details: parsed.result || null,
      });
    }
    cues = parsed.result.cues;
  }

  const plan = buildMacroPlaybackAutoPlan(imported.player, {
    ...options,
    ...(cues ? { cues } : {}),
  });

  const application = applyMacroPlaybackAutoPlan(imported.player, plan, {
    allowRipple: options.allowRipple === true,
    allowConfirmation: options.allowConfirmation === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    selectedKeys: options.selectedKeys,
    batchIdempotencyKey: options.batchIdempotencyKey,
  });

  if (!application.ok) {
    return errorResult('timing.auto-apply', application.code || 'AUTO_APPLY_FAILED', application.message || '自动时长应用失败', {
      plan,
      application,
    });
  }

  const documentObject = imported.player.exportProjectDocument({ name: options.projectName });
  const documentText = `${JSON.stringify(documentObject, null, 2)}\n`;

  let verification = null;
  try {
    const reimport = createHeadlessCutPlayer(documentText);
    verification = {
      ok: Boolean(reimport.imported?.ok),
      sidecarMerge: reimport.imported?.sidecarMerge || null,
    };
    if (!verification.ok) {
      return errorResult(
        'timing.auto-apply',
        'APPLIED_DOCUMENT_REIMPORT_FAILED',
        reimport.imported?.error || '导出工程无法重新导入',
        { plan, application, verification },
      );
    }
  } catch (error) {
    return errorResult('timing.auto-apply', 'APPLIED_DOCUMENT_VERIFY_THREW', error.message, {
      plan,
      application,
    });
  }

  return okResult('timing.auto-apply', {
    applied: application.applied === true,
    alreadyApplied: application.alreadyApplied === true,
    schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
    planSchema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
    projectFingerprint: sha256(projectText),
    documentText,
    plan,
    application,
    verification,
  }, `macro playback auto apply: ${application.operationCount} ops${application.alreadyApplied ? ' (already applied)' : ''}`);
}

function normalizeApplyRequest(planText) {
  const parsed = parseJson(planText, 'plan');
  if (parsed.error) return parsed;
  const raw = parsed.value;

  if (Array.isArray(raw?.operations)) {
    return {
      envelope: raw.schema === TIMING_PLAN_ENVELOPE_SCHEMA ? raw : null,
      plan: raw.schema === W9_TIMING_PLAN_SCHEMA ? raw : { operations: raw.operations },
      operations: raw.operations,
    };
  }
  if (Array.isArray(raw?.plan?.operations)) {
    return { envelope: raw, plan: raw.plan, operations: raw.plan.operations };
  }
  if (Array.isArray(raw)) {
    return { envelope: null, plan: { operations: raw }, operations: raw };
  }
  return { error: errorResult('timing.apply', 'PLAN_OPERATIONS_REQUIRED', 'plan JSON 必须包含 operations 数组。', {}, 2) };
}

function selectOperations(operations, options = {}) {
  if (!Array.isArray(options.selectedKeys) || options.selectedKeys.length === 0) return operations;
  const selected = new Set(options.selectedKeys.map(String));
  return operations.filter((op) => selected.has(String(op.idempotencyKey)));
}

/**
 * 在给定 host 上执行 W9 批次。serve 与一次性 CLI 共用，保证 undo/收据/回滚同内核。
 */
function derivedRuntimeOptions(options = {}) {
  return {
    ...(options.runtimeOptions && typeof options.runtimeOptions === 'object' ? options.runtimeOptions : {}),
    convergeId: options.convergeId || options.converge || null,
    allowConfirmation: options.allowConfirmation === true,
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    ...(options.w10Policies ? { w10Policies: options.w10Policies } : {}),
    ...(options.repairW10 !== undefined ? { repairW10: options.repairW10 } : {}),
    ...(options.autoCoverage !== undefined ? { autoCoverage: options.autoCoverage } : {}),
    ...(options.autoSchedule !== undefined ? { autoSchedule: options.autoSchedule } : {}),
  };
}

function attachDerivedRuntimeIfRequested(host, result, context, options = {}) {
  if (!result?.ok || options.derivedRuntime !== true) return result;
  const derivedRuntime = runDerivedInvalidation(host, context, derivedRuntimeOptions(options));
  return { ...result, derivedRuntime };
}

export function applyTimingOperations(host, operations, options = {}) {
  const selected = selectOperations(operations, options);
  if (selected.length === 0) {
    return {
      ok: false,
      code: 'NO_SELECTED_OPERATIONS',
      message: '没有可执行的 timing operations。',
    };
  }

  const batch = applyTimingBatch(host, selected, {
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    batchIdempotencyKey: options.batchIdempotencyKey,
    history: options.history,
  });
  const impacted = withW9DerivedImpact(host, batch, { operations: selected });
  return attachDerivedRuntimeIfRequested(host, impacted, {
    trigger: 'w9-batch',
    changedNodeIds: collectChangedNodeIdsFromOperations(selected),
    convergeId: options.convergeId || options.converge || null,
  }, options);
}

export function applyCoverageOperations(host, operations, options = {}) {
  let selected = selectOperations(operations, options);
  if (!options.selectedKeys && options.includeUnconfirmedReactions !== true) {
    // compiler 将反应候选标为 selected:false；未显式勾选或授权时不自动写入。
    selected = selected.filter((op) => op?.selected !== false);
  }
  if (selected.length === 0) {
    return {
      ok: false,
      code: 'NO_SELECTED_COVERAGE_OPERATIONS',
      message: '没有可执行的 coverage operations；未确认反应候选不会自动应用。',
    };
  }
  const batch = applyTimingBatch(host, selected, {
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    batchIdempotencyKey: options.batchIdempotencyKey,
    history: options.history,
  });
  const impacted = withW9DerivedImpact(host, batch, { operations: selected });
  return attachDerivedRuntimeIfRequested(host, impacted, {
    trigger: 'coverage-write',
    changedNodeIds: collectChangedNodeIdsFromOperations(selected),
    changedDomainIds: ['camera-coverage'],
    convergeId: options.convergeId || options.converge || null,
  }, options);
}

function runTimingHistoryCommand(projectText, action, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult(`timing.${action}`, 'PROJECT_IMPORT_FAILED', error.message);
  }
  if (!imported.imported?.ok) {
    return errorResult(
      `timing.${action}`,
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
    );
  }

  const result = action === 'undo'
    ? undoTimingBatch(imported.player)
    : redoTimingBatch(imported.player);
  if (!result?.ok) {
    return errorResult(
      `timing.${action}`,
      result?.code || `TIMING_${action.toUpperCase()}_FAILED`,
      result?.message || `没有可${action === 'undo' ? '撤销' : '重做'}的 W9 批次。`,
      {
        history: imported.player._w9TimingBatchHistory?.depth || null,
        ...(Array.isArray(result?.conflicts) ? { conflicts: result.conflicts } : {}),
      },
    );
  }

  const impactResult = withW9DerivedImpact(imported.player, result);
  const derivedRuntime = options.derivedRuntime === true
    ? runDerivedInvalidation(imported.player, { trigger: `w9-${action}`, globalScope: true }, derivedRuntimeOptions(options))
    : null;

  const documentObject = imported.player.exportProjectDocument();
  const documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  try {
    const reimport = createHeadlessCutPlayer(documentText);
    if (!reimport.imported?.ok) {
      return errorResult(
        `timing.${action}`,
        'HISTORY_DOCUMENT_REIMPORT_FAILED',
        reimport.imported?.error || '历史变更后的工程无法重新导入',
      );
    }
  } catch (error) {
    return errorResult(`timing.${action}`, 'HISTORY_DOCUMENT_VERIFY_THREW', error.message);
  }

  return okResult(`timing.${action}`, {
    applied: true,
    action,
    documentText,
    history: imported.player._w9TimingBatchHistory?.depth || null,
    derivedImpact: impactResult.derivedImpact || null,
    ...(derivedRuntime ? { derivedRuntime } : {}),
  }, `timing batch ${action} committed`);
}

/** 一次性 timing undo；撤销栈来自工程 sidecar.w11CommandJournal.aggregates.w9Batch。 */
export function undoTimingCommand(projectText, options = {}) {
  return runTimingHistoryCommand(projectText, 'undo', options);
}

/** 一次性 timing redo；重做栈同样持久化在工程 sidecar。 */
export function redoTimingCommand(projectText, options = {}) {
  return runTimingHistoryCommand(projectText, 'redo', options);
}

/**
 * 一次性 timing apply。默认不写输入文件；CLI 层负责 -o/--in-place。
 */
export function applyTimingCommand(projectText, planText, options = {}) {
  const normalized = normalizeApplyRequest(planText);
  if (normalized.error) return normalized.error;

  if (normalized.envelope?.projectFingerprint
    && normalized.envelope.projectFingerprint !== sha256(projectText)
    && options.allowStale !== true) {
    return errorResult(
      'timing.apply',
      'TIMING_PLAN_STALE',
      '计划基于的工程文本已变化；请重新 timing plan。',
      { expectedFingerprint: normalized.envelope.projectFingerprint, actualFingerprint: sha256(projectText) },
    );
  }

  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('timing.apply', 'PROJECT_IMPORT_FAILED', error.message);
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'timing.apply',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
    );
  }

  const batch = applyTimingOperations(imported.player, normalized.operations, {
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    selectedKeys: options.selectedKeys,
    batchIdempotencyKey: options.batchIdempotencyKey,
    derivedRuntime: options.derivedRuntime === true,
    convergeId: options.convergeId || options.converge || normalized.envelope?.options?.converge || null,
    allowConfirmation: options.allowConfirmation === true,
    w10Policies: options.w10Policies,
    repairW10: options.repairW10,
    autoCoverage: options.autoCoverage,
    autoSchedule: options.autoSchedule,
    runtimeOptions: options.runtimeOptions,
  });

  if (!batch.ok) {
    return errorResult('timing.apply', batch.code || 'TIMING_APPLY_FAILED', batch.message || '批次执行失败', {
      failedIndex: batch.failedIndex ?? null,
      failedOp: batch.failedOp || null,
      rolledBack: batch.rolledBack === true,
      detail: batch.detail || null,
      executedCount: batch.executedCount ?? 0,
    });
  }

  const documentObject = imported.player.exportProjectDocument({
    name: options.projectName,
  });
  const documentText = `${JSON.stringify(documentObject, null, 2)}\n`;

  let verification = null;
  try {
    const reimport = createHeadlessCutPlayer(documentText);
    verification = {
      ok: Boolean(reimport.imported?.ok),
      sidecarMerge: reimport.imported?.sidecarMerge || null,
    };
    if (!verification.ok) {
      return errorResult(
        'timing.apply',
        'APPLIED_DOCUMENT_REIMPORT_FAILED',
        reimport.imported?.error || '导出工程无法重新导入',
        { receipt: batch.receipt, verification },
      );
    }
  } catch (error) {
    return errorResult('timing.apply', 'APPLIED_DOCUMENT_VERIFY_THREW', error.message, {
      receipt: batch.receipt,
    });
  }

  return okResult('timing.apply', {
    applied: true,
    alreadyApplied: batch.alreadyApplied === true,
    schema: TIMING_APPLY_ENVELOPE_SCHEMA,
    documentText,
    receipt: batch.receipt,
    history: batch.history,
    derivedImpact: batch.derivedImpact || null,
    ...(batch.derivedRuntime ? { derivedRuntime: batch.derivedRuntime } : {}),
    verification,
  }, batch.alreadyApplied ? 'timing batch already applied' : `timing batch committed: ${batch.receipt.operationCount} ops`);
}

export function planCoverageCommand(projectText, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('coverage.plan', 'PROJECT_IMPORT_FAILED', error.message, {
      importResult: error.importResult || null,
    });
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'coverage.plan',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
      { importResult: imported.imported },
    );
  }

  const built = buildCoveragePlanForHost(imported.player, options);
  if (!built.ok) return errorResult('coverage.plan', built.code, built.message, built.details || {});

  const envelope = {
    schema: COVERAGE_PLAN_ENVELOPE_SCHEMA,
    planSchema: W9_COVERAGE_PLAN_SCHEMA,
    projectFingerprint: sha256(projectText),
    cueCount: built.cueCount,
    options: {
      converge: options.converge || options.convergeId || null,
      start: options.start ?? null,
      end: options.end ?? null,
      includeReactions: options.includeReactions === true,
    },
    plan: built.plan,
  };
  return okResult('coverage.plan', envelope, `W9 coverage plan: ${built.plan.summary?.cuts || 0} cuts`);
}

export function applyCoverageCommand(projectText, planText, options = {}) {
  const normalized = normalizeApplyRequest(planText);
  if (normalized.error) {
    return { ...normalized.error, command: 'coverage.apply' };
  }

  if (normalized.envelope?.projectFingerprint
    && normalized.envelope.projectFingerprint !== sha256(projectText)
    && options.allowStale !== true) {
    return errorResult(
      'coverage.apply',
      'COVERAGE_PLAN_STALE',
      '计划基于的工程文本已变化；请重新 coverage-plan。',
      { expectedFingerprint: normalized.envelope.projectFingerprint, actualFingerprint: sha256(projectText) },
    );
  }

  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('coverage.apply', 'PROJECT_IMPORT_FAILED', error.message);
  }
  if (!imported.imported?.ok) {
    return errorResult(
      'coverage.apply',
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
    );
  }

  const batch = applyCoverageOperations(imported.player, normalized.operations, {
    selectedKeys: options.selectedKeys,
    includeUnconfirmedReactions: options.includeUnconfirmedReactions === true,
    batchIdempotencyKey: options.batchIdempotencyKey,
    derivedRuntime: options.derivedRuntime === true,
    convergeId: options.convergeId || options.converge || normalized.envelope?.options?.converge || null,
    allowConfirmation: options.allowConfirmation === true,
    w10Policies: options.w10Policies,
    repairW10: options.repairW10,
    autoCoverage: options.autoCoverage,
    autoSchedule: options.autoSchedule,
    runtimeOptions: options.runtimeOptions,
  });
  if (!batch.ok) {
    return errorResult('coverage.apply', batch.code || 'COVERAGE_APPLY_FAILED', batch.message || 'coverage 批次执行失败', {
      failedIndex: batch.failedIndex ?? null,
      failedOp: batch.failedOp || null,
      rolledBack: batch.rolledBack === true,
      executedCount: batch.executedCount ?? 0,
    });
  }

  const documentObject = imported.player.exportProjectDocument({ name: options.projectName });
  const documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  try {
    const reimport = createHeadlessCutPlayer(documentText);
    if (!reimport.imported?.ok) {
      return errorResult('coverage.apply', 'APPLIED_DOCUMENT_REIMPORT_FAILED', reimport.imported?.error || '导出工程无法重新导入', {
        receipt: batch.receipt,
      });
    }
  } catch (error) {
    return errorResult('coverage.apply', 'APPLIED_DOCUMENT_VERIFY_THREW', error.message, { receipt: batch.receipt });
  }

  return okResult('coverage.apply', {
    applied: true,
    schema: COVERAGE_APPLY_ENVELOPE_SCHEMA,
    documentText,
    receipt: batch.receipt,
    history: batch.history,
    derivedImpact: batch.derivedImpact || null,
    ...(batch.derivedRuntime ? { derivedRuntime: batch.derivedRuntime } : {}),
  }, `coverage batch committed: ${batch.receipt.operationCount} ops`);
}

export function timingCommandHelp() {
  return [
    '用法：',
    '  node cli.mjs timing plan <project.voxel.json> [--srt <dialogue.srt>] [--group <convergeId>] [--json]',
    '  node cli.mjs timing apply <project.voxel.json> --plan <timing-plan.json> [-o <out.voxel.json> | --in-place]',
    '      [--allow-ripple] [--allow-overwrite-manual] [--allow-ambiguous-identity] [--derived-runtime] [--group <id>]',
    '  node cli.mjs timing undo <project.voxel.json> [-o <out.voxel.json> | --in-place] [--derived-runtime] [--group <id>]',
    '  node cli.mjs timing redo <project.voxel.json> [-o <out.voxel.json> | --in-place] [--derived-runtime] [--group <id>]',
    '  node cli.mjs timing auto-plan <project.voxel.json> [--srt <dialogue.srt>] [--group <convergeId>] [--no-playback-policies] [--json]',
    '  node cli.mjs timing auto-apply <project.voxel.json> [--srt <dialogue.srt>] [--group <convergeId>] [-o <out.voxel.json> | --in-place]',
    '      [--confirm] [--allow-ripple] [--allow-overwrite-manual] [--allow-ambiguous-identity] [--selected key1,key2]',
    '  node cli.mjs timing coverage-plan <project.voxel.json> [--group <id>] [--role-map \'{"lead":"A"}\'] [--json]',
    '  node cli.mjs timing coverage-apply <project.voxel.json> --plan <coverage-plan.json> [-o <out> | --in-place]',
    '      [--selected key1,key2] [--include-reactions] [--derived-runtime] [--group <id>]',
    '',
    '说明：plan 只读；apply 默认不覆盖输入文件。ripple/手动覆盖/身份歧义必须显式授权；反应候选默认不自动应用。',
    'JSON 结果中的 derivedImpact 只报告本次 W9 提交影响的 W10 bake 与显式 repair-derived 建议，不会自动修复。',
    '--derived-runtime 为显式 opt-in：在 W9/coverage 写回后运行派生失效运行时（默认自动重烘焙 stale W10；coverage/schedule 的确认计划仍需 --allow-ripple/--include-reactions）。',
    'auto-plan/auto-apply 把 projectTimeline → dialogue.shot → dialogue.timing(usePlaybackPolicies) → timing.apply 串为一次宏播放态自动时长应用；仍保留 --confirm 与 --allow-ripple 屏障。',
  ].join('\n');
}
