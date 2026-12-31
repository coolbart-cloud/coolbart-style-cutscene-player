/**
 * cli-schedule.mjs — W8CLI-04 调度计划 / 应用 / 批次命令内核。
 *
 * 设计约束：
 *   1. CLI JSON 不能反序列化函数，因此只接受声明式 convergence 请求；
 *      浏览器序列里的闭包 mutation 不通过 JSON 伪造。
 *   2. 事务、ripple、walk 幂等和失败回滚全部复用 CutPlayer 现有方法。
 *   3. apply/batch 只有在导出文本可被新 headless 宿主重新导入后才返回 documentText；
 *      CLI 进程不保留可 undo 历史。
 */

import crypto from 'node:crypto';

import { buildPageScheduleRequest } from '../js/w8-page-adapter.mjs?v=202612292140';
import { SCHEDULE_BATCH_TRANSACTION_SCHEMA } from '../js/schedule-batch-transaction.mjs?v=202612292140';
import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import { runDerivedInvalidation } from '../js/derived-invalidation-runtime.mjs?v=202612292140';

export const SCHEDULE_CLI_SCHEMA = 'voxel.cli-schedule-result/v1';
export const SCHEDULE_REQUEST_SCHEMA = 'voxel.cli-schedule-request/v1';
export const SCHEDULE_BATCH_REQUEST_SCHEMA = 'voxel.schedule-batch-request/v1';
export const SCHEDULE_PLAN_SCHEMA = 'voxel.cli-schedule-plan/v1';

function sha256(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function errorResult(command, code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: SCHEDULE_CLI_SCHEMA,
    command,
    phase: details.phase || 'validate',
    applied: false,
    verified: false,
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

function parseJsonText(text, label) {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return {
      error: errorResult(
        'schedule.parse',
        'INVALID_JSON',
        `${label} 不是合法 JSON：${error.message}`,
        {},
        2
      ),
    };
  }
}

/** 允许直接传 request，也允许传 schedule plan 产物。 */
export function normalizeScheduleRequest(input) {
  if (!input || typeof input !== 'object') {
    return { error: 'SCHEDULE_REQUEST_REQUIRED', message: '调度请求必须是 JSON 对象。' };
  }
  if (input.schema === SCHEDULE_PLAN_SCHEMA && input.request && typeof input.request === 'object') {
    return { request: input.request, plan: input };
  }
  if (input.request && typeof input.request === 'object' && input.schema?.includes('plan')) {
    return { request: input.request, plan: input };
  }
  return { request: input, plan: null };
}

function memberIdsOf(request) {
  if (Array.isArray(request.memberIds) && request.memberIds.length) {
    return request.memberIds.map(String);
  }
  if (request.members && typeof request.members === 'object') {
    return Object.values(request.members).map(String);
  }
  return [];
}

function resolveMoverId(request, memberIds) {
  if (!request.moverId) return memberIds[0] || null;
  const mover = String(request.moverId);
  if (request.members && typeof request.members === 'object' && request.members[mover]) {
    return String(request.members[mover]);
  }
  return mover;
}

function vector3(value) {
  if (!Array.isArray(value) || value.length < 3) return undefined;
  const point = value.slice(0, 3).map(Number);
  return point.every(Number.isFinite) ? point : undefined;
}

function windowOf(request) {
  const raw = request.window || request.groupWindow;
  if (!raw) return undefined;
  const start = Number(raw.start);
  const end = Number(raw.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    const error = new Error('INVALID_WINDOW');
    error.code = 'INVALID_WINDOW';
    throw error;
  }
  return { start, end, source: raw.source || 'request-window' };
}

function fingerprintRequest(request, projectFingerprint) {
  return sha256(JSON.stringify({
    projectFingerprint,
    convergeId: request.convergeId || null,
    window: request.window || request.groupWindow || null,
    moverId: request.moverId || null,
    memberIds: memberIdsOf(request),
    from: request.from || request.fromPosition || null,
    toward: request.toward || request.towardPosition || null,
    targetCutId: request.targetCutId || null,
    targetKey: request.targetKey || null,
    recipeId: request.recipeId || null,
    dialoguePlan: request.dialoguePlan || request.shotPlan || null,
  }));
}

function buildPageRequestOptions(request) {
  const memberIds = memberIdsOf(request);
  return {
    convergeId: request.convergeId || null,
    groupWindow: windowOf(request),
    memberIds,
    moverId: resolveMoverId(request, memberIds),
    fromPosition: vector3(request.from || request.fromPosition),
    towardPosition: vector3(request.toward || request.towardPosition),
    target: request.target || null,
    targetCutId: request.targetCutId || null,
    targetKey: request.targetKey || null,
    dialoguePlan: request.dialoguePlan || request.shotPlan || null,
    recipeId: request.recipeId || null,
  };
}

function buildReport(player, request) {
  if (!request.convergeId && !(request.window || request.groupWindow)) {
    return {
      ok: false,
      code: 'CONVERGE_OR_WINDOW_REQUIRED',
      message: '调度请求需要 convergeId，或显式 window。',
    };
  }
  try {
    const built = buildPageScheduleRequest({
      player,
      speakerMap: player.w8SpeakerMaps,
      ...buildPageRequestOptions(request),
    });
    return built;
  } catch (error) {
    return {
      ok: false,
      code: error.code || 'SCHEDULE_REPORT_BUILD_FAILED',
      message: error.message || String(error),
      error,
    };
  }
}

function collectWalkKeys(player) {
  const keys = new Set();
  for (const track of player.tracks || []) {
    for (const node of track.nodes || []) {
      if (node?.walkIdemKey) keys.add(node.walkIdemKey);
    }
  }
  return Array.from(keys);
}

export function verifyScheduleExportedDocument(documentText, expectedWalkKey = null) {
  const { player: verifyPlayer, imported } = createHeadlessCutPlayer(documentText);
  const walkKeys = collectWalkKeys(verifyPlayer);
  if (expectedWalkKey && !walkKeys.includes(expectedWalkKey)) {
    return {
      ok: false,
      code: 'WALK_KEY_MISSING_AFTER_REIMPORT',
      message: `导出后重新导入找不到 walkIdemKey：${expectedWalkKey}`,
      sidecarMerge: imported.sidecarMerge || null,
      walkKeys,
    };
  }
  return {
    ok: true,
    sidecarMerge: imported.sidecarMerge || null,
    walkCount: walkKeys.length,
    walkKeys,
  };
}

function planEnvelope(command, projectText, request, extra = {}) {
  const projectFingerprint = sha256(projectText);
  const planFingerprint = fingerprintRequest(request, projectFingerprint);
  const built = extra.built;
  const report = built?.report || null;
  const executable = report?.status === 'ready'
    || (report?.status === 'need-ripple' && extra.allowRipple === true);
  const requiresRipple = report?.status === 'need-ripple' && extra.allowRipple !== true;

  const data = {
    ok: Boolean(built?.ok),
    schema: SCHEDULE_CLI_SCHEMA,
    planSchema: SCHEDULE_PLAN_SCHEMA,
    command,
    phase: 'plan',
    applied: false,
    verified: false,
    inputFingerprint: projectFingerprint,
    planFingerprint,
    request: cloneJson(request),
    convergeId: request.convergeId || report?.convergeId || null,
    reportStatus: report?.status || null,
    executable,
    requiresRipple,
    targetCutId: built?.targetCutId || request.targetCutId || report?.targetCutId || null,
    targetKey: built?.targetKey || request.targetKey || report?.targetKey || null,
    classification: built?.classification || null,
    report: cloneJson(report),
    warnings: report?.warnings || [],
  };

  if (!built?.ok) {
    data.ok = false;
    data.error = {
      code: built.code || report?.code || 'SCHEDULE_PLAN_FAILED',
      message: built.message || report?.message || '调度计划未能生成。',
    };
  }

  const code = data.ok ? 0 : 1;
  return {
    code,
    result: data,
    stdout: JSON.stringify(data, null, 2),
    human: data.ok
      ? `schedule ${report?.status || 'unknown'}：${data.convergeId || '-'} / ${data.targetCutId || '-'}`
      : `${data.error.code}: ${data.error.message}`,
  };
}

export function planScheduleCommand(projectText, requestText) {
  const parsed = parseJsonText(requestText, '调度请求');
  if (parsed.error) return parsed.error;
  const normalized = normalizeScheduleRequest(parsed.value);
  if (normalized.error) {
    return errorResult('schedule.plan', normalized.error, normalized.message, {}, 2);
  }

  let player;
  try {
    ({ player } = createHeadlessCutPlayer(projectText));
  } catch (error) {
    return errorResult('schedule.plan', error.code || 'PROJECT_IMPORT_FAILED', error.message);
  }

  const built = buildReport(player, normalized.request);
  return planEnvelope('schedule.plan', projectText, normalized.request, { built });
}

function checkPlanFingerprint(projectText, plan) {
  if (!plan?.inputFingerprint) return null;
  const actual = sha256(projectText);
  if (actual === plan.inputFingerprint) return null;
  return errorResult(
    'schedule.apply',
    'PLAN_STALE',
    '保存计划对应的工程指纹已变化；请重新执行 schedule plan。',
    { expectedFingerprint: plan.inputFingerprint, actualFingerprint: actual }
  );
}

export function applyScheduleCommand(projectText, requestText, options = {}) {
  const parsed = parseJsonText(requestText, '调度请求/计划');
  if (parsed.error) return parsed.error;
  const normalized = normalizeScheduleRequest(parsed.value);
  if (normalized.error) {
    return errorResult('schedule.apply', normalized.error, normalized.message, {}, 2);
  }
  const request = normalized.request;
  const stale = checkPlanFingerprint(projectText, normalized.plan);
  if (stale) return stale;

  const expectedFingerprint = options.expectedInputFingerprint || request.inputFingerprint;
  if (expectedFingerprint && expectedFingerprint !== sha256(projectText)) {
    return errorResult('schedule.apply', 'PLAN_STALE', '请求中的 inputFingerprint 与当前工程不一致。', {
      expectedFingerprint,
      actualFingerprint: sha256(projectText),
    });
  }

  let player;
  try {
    // W8CLI-06 长会话可注入同一 host，以保留 ScheduleHistory；一次性 CLI 仍从文本新建。
    player = options.player || createHeadlessCutPlayer(projectText).player;
  } catch (error) {
    return errorResult('schedule.apply', error.code || 'PROJECT_IMPORT_FAILED', error.message);
  }

  const built = buildReport(player, request);
  if (!built.ok || !built.report) {
    const planned = planEnvelope('schedule.apply', projectText, request, { built });
    return { ...planned, code: 1 };
  }

  const report = built.report;
  const allowRipple = options.allowRipple === true || request.allowRipple === true;
  if (report.status === 'need-ripple' && !allowRipple) {
    const planned = planEnvelope('schedule.apply', projectText, request, { built, allowRipple: false });
    return {
      ...planned,
      code: 2,
      result: {
        ...planned.result,
        phase: 'apply-gate',
        error: {
          code: 'RIPPLE_CONFIRMATION_REQUIRED',
          message: '该调度需要 ripple；确认闭包与时间平移后使用 --allow-ripple 重新 apply。',
          delta: report.ripple?.delta ?? null,
        },
      },
      stdout: JSON.stringify({
        ...planned.result,
        phase: 'apply-gate',
        error: {
          code: 'RIPPLE_CONFIRMATION_REQUIRED',
          message: '需要显式允许 ripple。',
        },
      }, null, 2),
      human: 'RIPPLE_CONFIRMATION_REQUIRED: 使用 --allow-ripple 确认时间平移。',
    };
  }

  const tx = player.applyScheduleTransaction(report, {
    allowRipple,
    targetCutId: request.targetCutId || built.targetCutId,
    targetKey: request.targetKey || built.targetKey,
  });

  if (!tx?.ok) {
    const result = {
      ok: false,
      schema: SCHEDULE_CLI_SCHEMA,
      command: 'schedule.apply',
      phase: 'apply',
      applied: false,
      verified: false,
      status: tx?.status || 'rejected',
      error: {
        code: tx?.code || 'SCHEDULE_APPLY_FAILED',
        message: `调度事务未提交：${tx?.code || 'unknown'}`,
        transaction: cloneJson(tx),
      },
    };
    return {
      code: 1,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: `${result.error.code}: 事务未提交，宿主已由事务内核恢复。`,
    };
  }

  const documentObject = player.exportProjectDocument({
    name: options.projectName || undefined,
    artifacts: {
      lastScheduleReceipt: cloneJson(tx),
    },
  });
  const documentText = JSON.stringify(documentObject, null, 2);
  const verification = verifyScheduleExportedDocument(documentText, tx.walkKey || null);
  if (!verification.ok) {
    const result = {
      ok: false,
      schema: SCHEDULE_CLI_SCHEMA,
      command: 'schedule.apply',
      phase: 'verify',
      applied: true,
      verified: false,
      error: verification,
      receipt: cloneJson(tx),
    };
    return {
      code: 1,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: `VERIFY_AFTER_COMMIT_FAILED: ${verification.code}`,
    };
  }

  const derivedRuntime = options.derivedRuntime === true
    ? runDerivedInvalidation(player, {
      trigger: 'schedule-write',
      changedDomainIds: ['camera-schedule'],
      convergeId: options.convergeId ?? request.convergeId ?? request.converge ?? null,
    }, {
      convergeId: options.convergeId ?? request.convergeId ?? request.converge ?? null,
      allowConfirmation: options.allowConfirmation === true,
      allowRipple,
    })
    : null;
  const projectFingerprint = sha256(projectText);
  const result = {
    ok: true,
    schema: SCHEDULE_CLI_SCHEMA,
    command: 'schedule.apply',
    phase: 'apply-verify',
    applied: true,
    verified: true,
    inputFingerprint: projectFingerprint,
    planFingerprint: fingerprintRequest(request, projectFingerprint),
    convergeId: report.convergeId || request.convergeId || null,
    targetCutId: tx.targetCutId || request.targetCutId || built.targetCutId || null,
    walkKey: tx.walkKey || null,
    walkNodeId: tx.walkNodeId || null,
    walkMode: tx.walkMode || null,
    delta: tx.delta ?? report.ripple?.delta ?? 0,
    shiftedCount: Array.isArray(tx.shifted) ? tx.shifted.length : 0,
    migratedNodeIds: tx.migratedNodeIds || [],
    verification,
    receipt: cloneJson(tx),
    ...(derivedRuntime ? { derivedRuntime } : {}),
  };

  return {
    code: 0,
    result,
    documentText,
    stdout: JSON.stringify(result, null, 2),
    human: `已应用调度：${result.walkMode || 'committed'} / delta=${result.delta}`,
  };
}

function declaredBatchSteps(steps, globalOptions) {
  return steps.map((rawStep, index) => {
    if (!rawStep || typeof rawStep !== 'object') {
      return { error: { index, code: 'STEP_INVALID', message: '批次步骤必须是对象。' } };
    }
    const kind = rawStep.kind || 'convergence';
    if (kind !== 'convergence') {
      return {
        error: {
          index,
          code: 'UNSUPPORTED_CLI_STEP',
          message: `CLI 暂不支持从 JSON 重建步骤类型：${kind}`,
        },
      };
    }
    const request = rawStep.request && typeof rawStep.request === 'object' ? rawStep.request : rawStep;
    const allowRipple = rawStep.allowRipple === true
      || request.allowRipple === true
      || globalOptions.allowRipple === true;

    return {
      declared: true,
      kind: 'schedule-report',
      stepKey: rawStep.stepKey || request.idempotencyKey || `${request.convergeId || 'group'}:${index}`,
      convergeId: request.convergeId || null,
      targetKey: request.targetKey || null,
      targetCutId: request.targetCutId || null,
      allowRipple,
      request,
      resolveReport({ host }) {
        const built = buildReport(host, request);
        if (!built.ok || !built.report) {
          const error = new Error(built.message || built.code || 'SCHEDULE_REPORT_BUILD_FAILED');
          error.code = built.code || built.report?.code || 'SCHEDULE_REPORT_BUILD_FAILED';
          error.built = built;
          throw error;
        }
        const report = built.report;
        if (report.status === 'need-ripple' && !allowRipple) {
          const error = new Error('RIPPLE_CONFIRMATION_REQUIRED');
          error.code = 'RIPPLE_CONFIRMATION_REQUIRED';
          throw error;
        }
        return report;
      },
    };
  });
}

export function applyScheduleBatchCommand(projectText, stepsText, options = {}) {
  const parsed = parseJsonText(stepsText, '批次请求');
  if (parsed.error) return parsed.error;

  const batchInput = parsed.value;
  const steps = Array.isArray(batchInput) ? batchInput : batchInput?.steps;
  if (!Array.isArray(steps) || !steps.length) {
    return errorResult('schedule.batch', 'SCHEDULE_STEPS_REQUIRED', '批次需要非空 steps 数组。', {}, 2);
  }
  if (batchInput?.schema && batchInput.schema !== SCHEDULE_BATCH_REQUEST_SCHEMA) {
    return errorResult('schedule.batch', 'UNSUPPORTED_BATCH_SCHEMA', `不支持的批次 schema：${batchInput.schema}`, {}, 2);
  }

  const declared = declaredBatchSteps(steps, options);
  const invalid = declared.find((item) => item.error);
  if (invalid) {
    return errorResult(
      'schedule.batch',
      invalid.error.code,
      invalid.error.message,
      { failedStep: invalid.error.index, phase: 'validate' },
      invalid.error.code === 'UNSUPPORTED_CLI_STEP' ? 2 : 1
    );
  }

  let player;
  try {
    player = options.player || createHeadlessCutPlayer(projectText).player;
  } catch (error) {
    return errorResult('schedule.batch', error.code || 'PROJECT_IMPORT_FAILED', error.message);
  }

  const batchResult = player.applyScheduleBatchTransaction(declared, {
    allowRipple: options.allowRipple === true,
  });

  if (!batchResult?.ok && batchResult?.status !== 'committed') {
    const result = {
      ok: false,
      schema: SCHEDULE_CLI_SCHEMA,
      batchSchema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
      command: 'schedule.batch',
      phase: 'apply',
      applied: false,
      verified: false,
      status: batchResult?.status || 'rejected',
      error: {
        code: batchResult?.code || 'SCHEDULE_BATCH_FAILED',
        message: `批次未提交：${batchResult?.code || 'unknown'}`,
        failedStep: batchResult?.failedStep ?? null,
        restored: batchResult?.restored === true,
        failedReceipt: cloneJson(batchResult?.failedReceipt || null),
      },
      receipt: cloneJson(batchResult),
    };
    return {
      code: 1,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: `${result.error.code} at step ${result.error.failedStep ?? '-'}：批次已回滚。`,
    };
  }

  const receipt = batchResult;
  const documentObject = player.exportProjectDocument({
    name: options.projectName || undefined,
    artifacts: { lastScheduleBatchReceipt: cloneJson(receipt) },
  });
  const documentText = JSON.stringify(documentObject, null, 2);
  const verification = verifyScheduleExportedDocument(documentText);
  if (!verification.ok) {
    const result = {
      ok: false,
      schema: SCHEDULE_CLI_SCHEMA,
      command: 'schedule.batch',
      phase: 'verify',
      applied: true,
      verified: false,
      error: verification,
      receipt: cloneJson(receipt),
    };
    return {
      code: 1,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: `VERIFY_AFTER_COMMIT_FAILED: ${verification.code}`,
    };
  }

  const result = {
    ok: true,
    schema: SCHEDULE_CLI_SCHEMA,
    command: 'schedule.batch',
    phase: 'apply-verify',
    applied: true,
    verified: true,
    status: receipt.status || 'committed',
    stepCount: receipt.stepCount || declared.length,
    convergeIds: receipt.convergeIds || [],
    walkCount: receipt.walkCount || 0,
    verification,
    receipt: cloneJson(receipt),
  };

  return {
    code: 0,
    result,
    documentText,
    stdout: JSON.stringify(result, null, 2),
    human: `批次已提交：${result.stepCount} 步 / ${result.walkCount} 条 walk。`,
  };
}

export function scheduleCommandHelp() {
  return [
    'schedule plan <project.voxel.json> --request <request.json> [--save-plan <plan.json>] [--json]',
    'schedule apply <project.voxel.json> (--request <request.json> | --plan <plan.json>)',
    '  [--allow-ripple] (-o <out.voxel.json> | --in-place) [--json]',
    'schedule batch <project.voxel.json> --steps <batch.json>',
    '  [--allow-ripple] (-o <out.voxel.json> | --in-place) [--json]',
    '',
    '仅支持声明式 convergence 调度请求；无法从 JSON 重建的浏览器闭包步骤返回 UNSUPPORTED_CLI_STEP。',
  ].join('\n');
}
