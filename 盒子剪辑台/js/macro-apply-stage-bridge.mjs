/**
 * js/macro-apply-stage-bridge.mjs — WP12-I / WP12-J：浏览器「应用文本」按钮与统一阶段会话的桥接层。
 *
 * 定位（只做编排，不重写任何时长/覆盖/调度算法）：
 *   - 宏文本应用本身仍由 host.applyMacroTextPreservingScheduling(text) 完成（WP08-C2，保留 playback sidecar）。
 *   - WP12-I（timing 单阶段）：用 WP12-E createPlaybackStageSession(host) 的 timing 阶段生成只读计划：
 *       * ready（无 ripple / 无 requiresConfirmation）→ 会话内直接 applyStage('timing', envelope, {})；
 *       * needs-confirmation → 不写入，挂起 pending；用户再次点击且文本未改、投影令牌未变时带授权提交同一信封；
 *         投影已漂移（STAGE_PLAN_STALE）则丢弃旧计划并提示重新点击，绝不写旧 token 的计划；
 *       * blocked → 报告受阻原因，不写入；no-change → 无声完成。
 *   - WP12-J（全阶段自动串联）：previewPipelineAfterMacroApply 在同一会话按顺序推进
 *       timing → coverage → schedule → w10-refresh：
 *       * timing：ready 自动写入；需确认则挂起等待二次点击（同 WP12-I）；
 *       * coverage：复用 WP12-F 自动编排与 W9 批次；有 selected 且 requiresConfirmation 的操作（或 status=needs-confirmation）
 *         → 挂起等待二次点击，确认时带 includeReactions+allowCoverageRipple 提交；ready 自动应用；受阻/无对白 → 跳过并记录原因；
 *       * schedule：复用 WP12-G buildScheduleAutoPlan + hostScheduleApplyAdapter（宿主有 applyScheduleTransaction 时自动注入）；
 *         需 ripple 确认（status=needs-confirmation）→ 挂起等待二次点击；ready 自动提交；无走位/意图不可解析 → 跳过并记录原因；
 *       * w10-refresh：默认只报告待修复边（不隐式改 W10 bake 快照）；仅当显式传 allowW10Repair+repairW10 才修复；
 *       * 每次点击只跨过“当前这一个确认闸门”，确认后继续自动推进后续阶段，直到完成或遇到下一个待确认阶段。
 *
 * 约束：
 *   - 浏览器 / Node 双端可用：不触碰 DOM / window / process / node:*。
 *   - 不 import macro-system.js，不出现 importMacroLanguage（与 P-w11-macro-playback-reapply 红线不冲突）。
 */

import { createPlaybackStageSession } from './playback-stage-session.mjs?v=202612292140';
import { hostScheduleApplyAdapter } from './schedule-auto-orchestration.mjs?v=202612292140';
import { repairW10DerivedArtifactsForHost } from './w10-derived-repair-service.mjs?v=202612292140';
import {
  captureStageCheckpoint,
  summarizeCheckpointRestore,
} from './stage-transaction-checkpoint.mjs?v=202612292140';
import { classifyDerivedSkipDisposition } from './derived-invalidation-runtime.mjs?v=202612292140';
import {
  extractDurationLedger,
  projectAppliedDurationLedger,
  mergeAdaptationDurationLedger,
} from './duration-ledger.mjs?v=202612292140';
// WP16-0/C2：只读阶段快照的上下文键白名单（单一真源，session/service 共用）。
import {
  STAGE_CONTEXT_SNAPSHOT_KEYS,
  STAGE_ROLE_BINDING_KEYS,
  STAGE_SCHEDULE_INTENT_KEYS,
  STAGE_SCOPE_KEYS,
  pickStageContextKeys,
} from './stage-context-keys.mjs?v=202612292140';

export const MACRO_APPLY_STAGE_BRIDGE_SCHEMA = 'voxel.macro-apply-stage-bridge/v1';
export const MACRO_APPLY_PIPELINE_SCHEMA = 'voxel.macro-apply-pipeline/v1';
export const STAGE_DECISION_SNAPSHOT_SCHEMA = 'voxel.stage-decision-snapshot/v1';
export const MACRO_APPLY_PIPELINE_STAGES = ['timing', 'coverage', 'schedule', 'w10-refresh'];
export const DEFAULT_W10_REPAIR_POLICIES = Object.freeze({
  rebakeStale: true,
  clearInvalid: true,
  clearMissingEndpoints: true,
});

const STAGE_LABELS = {
  timing: '时长',
  coverage: '覆盖',
  schedule: '调度',
  'w10-refresh': 'W10',
};

function isRippleOp(op) {
  return op && (op.op === 'timing.shiftTimelineRange' || op.risk === 'ripple');
}

function isConfirmOp(op) {
  return op && (op.requiresConfirmation === true || op.requiresConfirmation === 'true' || op.confirmation === 'required');
}

function isStageEnvelope(envelope, stage) {
  return Boolean(
    envelope
    && envelope.schema === 'voxel.playback-stage-plan/v1'
    && envelope.stage === stage,
  );
}

/**
 * 把 session.planStage('timing', ...) 返回的信封分类成 UI 可消费的摘要。
 * 纯函数：不改 host，不改 envelope。
 */
export function classifyMacroApplyStageEnvelope(envelope) {
  if (!isStageEnvelope(envelope, 'timing')) {
    return {
      mode: 'invalid',
      status: 'invalid',
      operationCount: 0,
      rippleCount: 0,
      confirmCount: 0,
      keys: [],
      conflicts: [],
      warnings: [],
      statusText: '时长计划不可用（阶段信封无效）',
    };
  }
  const plan = envelope.plan || {};
  const operations = Array.isArray(plan.operations) && plan.operations.length
    ? plan.operations
    : (Array.isArray(envelope.operations) ? envelope.operations : []);
  const conflicts = Array.isArray(plan.conflicts) ? plan.conflicts : [];
  const warnings = Array.isArray(plan.warnings) ? plan.warnings : [];
  const rippleCount = operations.filter(isRippleOp).length;
  const confirmCount = operations.filter(isConfirmOp).length;
  const keys = operations.map((op) => String(op.idempotencyKey || op.op || '')).filter(Boolean);
  const status = envelope.status || plan.status || 'blocked';
  const base = {
    status,
    operationCount: operations.length,
    rippleCount,
    confirmCount,
    keys,
    conflicts,
    warnings,
    planId: plan.planId || null,
    projectionToken: envelope.projectionToken || null,
  };

  if (status === 'blocked' || plan.applyBlockedReason) {
    const code = plan.applyBlockedReason || conflicts[0]?.code || 'plan-blocked';
    return {
      ...base,
      mode: 'blocked',
      applicationStatus: 'blocked',
      blockedReason: code,
      statusText: `时长自动计划受阻（${code}），未写入`,
    };
  }
  // 没有可应用操作但存在结构化冲突（例如 group-identity-ambiguous / speaker-action-not-found）时，
  // 不能把冲突静默折叠成“无待调整”；必须让用户看到受阻原因。
  if (operations.length === 0 && conflicts.length > 0) {
    const code = conflicts[0]?.code || 'plan-conflict';
    return {
      ...base,
      mode: 'blocked',
      applicationStatus: 'blocked',
      blockedReason: code,
      statusText: `时长自动计划受阻（${code}），未写入`,
    };
  }
  if (status === 'no-change' || operations.length === 0) {
    return { ...base, mode: 'no-change', applicationStatus: 'no-change', statusText: '时长自动计划：无待调整' };
  }
  const needsConfirm = status === 'needs-confirmation' || rippleCount > 0 || confirmCount > 0;
  if (needsConfirm) {
    const parts = [];
    if (rippleCount > 0) parts.push(`ripple ${rippleCount} 项`);
    if (confirmCount > 0) parts.push(`需确认 ${confirmCount} 项`);
    return {
      ...base,
      mode: 'needs-confirm',
      applicationStatus: 'pending-confirmation',
      statusText: `待确认 · 时长计划 ${operations.length} 项（${parts.join(' / ')}）· 再点「应用文本」确认`,
    };
  }
  return {
    ...base,
    mode: 'ready',
    applicationStatus: 'ready',
    statusText: `时长计划 ${operations.length} 项可直接应用`,
  };
}

function explainSkippedStage(stage, code, plan = {}, status = null) {
  const disposition = classifyDerivedSkipDisposition(stage, code, status);
  const detail = plan?.blocked?.[0] || {};
  const availableConvergeIds = Array.isArray(detail.availableConvergeIds)
    ? detail.availableConvergeIds
    : (Array.isArray(plan?.availableConvergeIds)
      ? plan.availableConvergeIds
      : (Array.isArray(plan?.intent?.availableConvergeIds) ? plan.intent.availableConvergeIds : []));
  const reason = plan?.intent?.reason || detail.reason || null;
  let requiredInputs = [];
  let userMessage = '';
  if (code === 'converge-id-required' || reason === 'converge-id-required') {
    requiredInputs = ['convergeId 或 --group'];
    userMessage = `缺少汇流组选择：请指定 convergeId${availableConvergeIds.length ? `（可选：${availableConvergeIds.join('、')}）` : ''}`;
  } else if (code === 'auto-role-binding-unresolved' || code === 'role-binding-unresolved' || code === 'coverage-binding-incomplete') {
    const roleReason = reason || plan?.roleBinding?.reason || null;
    const candidates = detail.candidateSupportTrackIds
      || detail.candidates
      || plan?.candidateSupportTrackIds
      || plan?.candidates
      || [];
    requiredInputs = Array.isArray(detail.requiredInputs) && detail.requiredInputs.length
      ? detail.requiredInputs
      : (Array.isArray(plan?.requiredInputs) && plan.requiredInputs.length ? plan.requiredInputs : ['speakerMap 或 roleTracks']);
    if (roleReason === 'non-speaking-member-not-unique') {
      userMessage = `听者/反应角色不能唯一确定：请用 roleTracks 或 speakerMap 指定 support${candidates.length ? `（候选：${candidates.join('、')}）` : ''}`;
    } else if (roleReason === 'more-than-two-speakers') {
      userMessage = '组内说话人超过自动覆盖约定的双角色范围：请显式提供 roleTracks 或拆分汇流组';
    } else if (roleReason === 'speaker-not-in-group-members') {
      userMessage = '说话人不在汇流组成员中：请检查 group/memberIds 或 speakerMap';
    } else {
      userMessage = '缺少角色绑定：请补说话人映射（speakerMap）或角色轨道（roleTracks）';
    }
  } else if (code === 'schedule-intent-ambiguous' || reason === 'schedule-intent-ambiguous') {
    requiredInputs = ['moverId 或 memberIds'];
    userMessage = '走位意图不唯一：请显式指定 moverId 或 memberIds';
  } else if (code === 'schedule-intent-unresolved') {
    if (reason === 'auto-mover-inference-disabled') {
      requiredInputs = ['moverId/targetId 或显式允许成员顺序推断'];
      userMessage = '未指定走位角色：自动播放不按汇流组成员顺序猜测走位；如需走位，请在调度面板显式选择移动者与目标。';
    } else if (reason === 'group-members-unresolved') {
      requiredInputs = ['memberIds 或 roleTracks'];
      userMessage = '缺少组成员：请补齐 memberIds 或角色轨道后重试调度';
    } else if (reason === 'group-window-unresolved') {
      requiredInputs = ['convergeId 或 groupWindow'];
      userMessage = '缺少汇流组窗口：请提供 convergeId 或 groupWindow（cutTime/endTime）';
    } else {
      requiredInputs = ['convergeId', 'memberIds', 'moverId'];
      userMessage = '缺少走位意图：请指定汇流组、参与成员和移动角色（或先完成角色/走位编排）';
    }
  } else if (code === 'schedule-apply-adapter-required' || code === 'schedule-report-required') {
    requiredInputs = ['applyScheduleTransaction 或 scheduleApply'];
    userMessage = '宿主缺少调度写入适配器：本阶段只生成计划，未写入走位';
  } else if (code === 'mover-window-overlap' || code === 'walk-window-busy') {
    requiredInputs = ['显式走位时机或调整冲突动作'];
    userMessage = '调度跳过：走位窗与移动角色自身的动作占用重叠，且该动作随组同量平移、无法靠整体后移消除；请显式指定走位时机或先调整冲突动作。';
  } else if (disposition === 'conflict') {
    userMessage = '阶段输入存在身份/窗口冲突，请先解决冲突再重试';
  } else if (disposition === 'not-applicable') {
    userMessage = '当前工程不需要此阶段';
  } else {
    userMessage = `阶段未执行（${code || 'blocked'}）`;
  }
  return { disposition, reason, requiredInputs, availableConvergeIds, userMessage };
}

function skippedStatusText(label, code, explanation) {
  const suffix = explanation?.userMessage ? ` · ${explanation.userMessage}` : '';
  return `${label} 跳过（${code || 'blocked'}）${suffix}`;
}

/**
 * 覆盖（coverage）阶段信封分类。覆盖是可选增强：受阻/不适用归为 skipped（记录原因），不阻塞宏应用。
 */
export function classifyCoverageStageEnvelope(envelope) {
  if (!isStageEnvelope(envelope, 'coverage')) {
    return { mode: 'invalid', status: 'invalid', operationCount: 0, confirmCount: 0, code: 'invalid-coverage-envelope', disposition: 'invalid', statusText: '覆盖计划不可用（阶段信封无效）' };
  }
  const plan = envelope.plan || {};
  const operations = Array.isArray(plan.operations) ? plan.operations : [];
  const firstBlocked = Array.isArray(plan.blocked) ? plan.blocked[0] : null;
  const coverageDecision = {
    roleBinding: plan.roleBinding || envelope.roleBinding || null,
    summary: plan.summary || null,
    warnings: Array.isArray(plan.warnings) ? plan.warnings : [],
    reason: plan.reason || firstBlocked?.reason || null,
    requiredInputs: plan.requiredInputs || firstBlocked?.requiredInputs || [],
    candidates: plan.candidates
      || plan.candidateSupportTrackIds
      || firstBlocked?.candidateSupportTrackIds
      || firstBlocked?.candidates
      || [],
  };
  const selectable = operations.filter((op) => op && op.selected !== false);
  const confirmOps = selectable.filter(isConfirmOp);
  const status = envelope.status || (plan.ok ? 'ready' : 'blocked');
  const base = {
    status,
    operationCount: selectable.length,
    rippleCount: selectable.filter(isRippleOp).length,
    confirmCount: confirmOps.length,
    keys: selectable.map((op) => String(op.idempotencyKey || op.opId || op.op || '')).filter(Boolean),
    projectionToken: envelope.projectionToken || null,
    decision: coverageDecision,
  };
  if (status === 'no-change' || plan.code === 'no-dialogue-cues') {
    if (plan.code === 'no-dialogue-cues') {
      return {
        ...base,
        mode: 'no-change',
        code: 'no-dialogue-cues',
        disposition: 'not-applicable',
        statusText: '覆盖 无需处理：所选窗口内无对白 cue',
      };
    }
    const disposition = 'applied-no-change';
    return { ...base, mode: 'no-change', code: plan.code || null, disposition, statusText: '覆盖 无新增变更（当前计划与已写入状态一致）' };
  }
  if (!plan.ok || status === 'blocked') {
    const code = plan.code || plan.blocked?.[0]?.code || 'coverage-plan-blocked';
    const explanation = explainSkippedStage('coverage', code, plan, status);
    return {
      ...base,
      mode: 'skipped',
      code,
      ...explanation,
      statusText: skippedStatusText('覆盖', code, explanation),
    };
  }
  if (selectable.length === 0) {
    return { ...base, mode: 'no-change', disposition: 'applied-no-change', statusText: '覆盖 无变更' };
  }
  if (status === 'needs-confirmation' || confirmOps.length > 0) {
    const parts = [];
    if (confirmOps.length > 0) parts.push(`需确认 ${confirmOps.length} 项`);
    if (base.rippleCount > 0) parts.push(`ripple ${base.rippleCount} 项`);
    return {
      ...base,
      mode: 'needs-confirm',
      disposition: 'confirmation-required',
      statusText: `待确认（覆盖）· 镜头计划 ${selectable.length} 项${parts.length ? `（${parts.join(' / ')}）` : ''}· 再点「应用文本」确认`,
    };
  }
  return { ...base, mode: 'ready', disposition: 'ready', statusText: `覆盖计划 ${selectable.length} 项可直接应用` };
}

/**
 * 调度（schedule）阶段信封分类。无走位需求/意图不可解析归为 skipped，不阻塞宏应用。
 */
export function classifyScheduleStageEnvelope(envelope) {
  if (!isStageEnvelope(envelope, 'schedule')) {
    return { mode: 'invalid', status: 'invalid', operationCount: 0, code: 'invalid-schedule-envelope', disposition: 'invalid', statusText: '调度计划不可用（阶段信封无效）' };
  }
  const report = envelope.plan || {};
  const status = envelope.status || report.status || 'blocked';
  // 阶段会话把 resolveScheduleIntent 的结果挂在信封顶层 `envelope.intent`；
  // 旧分类器只读 `report.intent`，导致真实流水线的调度 decision 恒为 null（只有手造 plan.intent 的单测能命中）。
  const intent = envelope.intent || report.intent || null;
  const scheduleDecision = intent ? {
    source: intent.source || null,
    reason: intent.reason || null,
    moverId: intent.moverId || null,
    targetId: intent.targetId || null,
    memberIds: intent.memberIds || intent.members || [],
    warnings: Array.isArray(intent.warnings) ? intent.warnings : [],
    noWalkNeeded: intent.noWalkNeeded === true,
    availableConvergeIds: intent.availableConvergeIds || report.availableConvergeIds || [],
  } : null;
  const inferredScheduleText = scheduleDecision?.moverId
    ? `（${scheduleDecision.moverId} → ${scheduleDecision.targetId || '另一成员'}`
      + `${scheduleDecision.source ? ` · ${scheduleDecision.source}` : ''}）`
    : '';
  const base = {
    status,
    operationCount: status === 'needs-confirmation' || status === 'ready' ? 1 : 0,
    rippleCount: status === 'needs-confirmation' ? 1 : 0,
    confirmCount: status === 'needs-confirmation' ? 1 : 0,
    projectionToken: envelope.projectionToken || null,
    decision: scheduleDecision,
  };
  if (status === 'no-change' || report.code === 'schedule-no-walk-needed') {
    const disposition = report.code === 'schedule-no-walk-needed' ? 'not-applicable' : 'applied-no-change';
    return { ...base, mode: 'no-change', code: report.code || null, disposition, statusText: '调度 无需处理' };
  }
  if (status === 'blocked') {
    const code = report.code || report.intent?.code || 'schedule-blocked';
    const explanation = explainSkippedStage('schedule', code, report, status);
    return {
      ...base,
      mode: 'skipped',
      code,
      ...explanation,
      statusText: skippedStatusText('调度', code, explanation),
    };
  }
  if (status === 'needs-confirmation') {
    return {
      ...base,
      mode: 'needs-confirm',
      disposition: 'confirmation-required',
      statusText: `待确认（调度）${inferredScheduleText}· 走位调整需要 ripple 确认 · 再点「应用文本」确认`,
    };
  }
  return { ...base, mode: 'ready', disposition: 'ready', statusText: `调度走位计划可直接应用${inferredScheduleText}` };
}

/**
 * W10 派生刷新阶段分类。默认只报告待修复边；只有显式 allowW10Repair + repairW10 才进入 ready 自动修复。
 */
export function classifyW10StageEnvelope(envelope, planOptions = {}) {
  if (!isStageEnvelope(envelope, 'w10-refresh')) {
    return { mode: 'invalid', status: 'invalid', pendingCount: 0, pendingEdges: [], code: 'invalid-w10-envelope', statusText: 'W10 派生计划不可用（阶段信封无效）' };
  }
  const plan = envelope.plan || {};
  const rawEdges = Array.isArray(plan.pendingEdges)
    ? plan.pendingEdges
    : (Array.isArray(plan.edges) ? plan.edges : []);
  const pendingEdges = rawEdges
    .map((edge) => (typeof edge === 'string' ? edge : edge && edge.edgeId))
    .filter(Boolean);
  const pendingBreakdown = {
    stale: rawEdges.filter((edge) => edge && edge.status === 'stale').length,
    invalid: rawEdges.filter((edge) => edge && edge.status === 'invalid').length,
    missingEndpoints: rawEdges.filter((edge) => edge && edge.reason === 'endpoint-missing').length,
  };
  const status = envelope.status || 'no-change';
  const baseCounts = {
    operationCount: pendingEdges.length,
    rippleCount: 0,
    confirmCount: pendingEdges.length,
    pendingCount: pendingEdges.length,
    pendingEdges,
    pendingBreakdown,
  };
  if (status === 'no-change' || pendingEdges.length === 0) {
    return { ...baseCounts, operationCount: 0, confirmCount: 0, mode: 'no-change', status, statusText: 'W10 无待修复' };
  }
  if (planOptions.allowW10Repair === true && typeof planOptions.repairW10 === 'function') {
    return {
      ...baseCounts,
      mode: 'ready',
      status,
      statusText: `W10 待修复 ${pendingEdges.length} 条（已授权修复）`,
    };
  }
  const breakdownParts = [];
  if (pendingBreakdown.stale > 0) breakdownParts.push(`过期 ${pendingBreakdown.stale}`);
  if (pendingBreakdown.invalid > 0) breakdownParts.push(`无效 ${pendingBreakdown.invalid}`);
  if (pendingBreakdown.missingEndpoints > 0) breakdownParts.push(`端点缺失 ${pendingBreakdown.missingEndpoints}`);
  const breakdownText = breakdownParts.length ? `（${breakdownParts.join(' / ')}）` : '';
  if (planOptions.w10Gate === true && typeof planOptions.repairW10 === 'function') {
    return {
      ...baseCounts,
      mode: 'needs-confirm',
      status,
      statusText: `待确认（W10）· 派生快照待修复 ${pendingEdges.length} 条${breakdownText} · 再点「应用文本」确认`,
    };
  }
  return {
    ...baseCounts,
    mode: 'report-only',
    status,
    code: 'w10-repair-not-authorized',
    statusText: `W10 待修复 ${pendingEdges.length} 条${breakdownText}（需显式修复命令）`,
  };
}

export function classifyPipelineStageEnvelope(stage, envelope, planOptions = {}) {
  switch (stage) {
    case 'timing': return classifyMacroApplyStageEnvelope(envelope);
    case 'coverage': return classifyCoverageStageEnvelope(envelope);
    case 'schedule': return classifyScheduleStageEnvelope(envelope);
    case 'w10-refresh': return classifyW10StageEnvelope(envelope, planOptions);
    default: return { mode: 'invalid', status: 'invalid', code: 'unknown-stage', statusText: `未知阶段 ${stage}` };
  }
}

function stageApplyOptions(stage, planOptions, confirmOptions = {}, confirming = false) {
  if (stage === 'timing') {
    return confirming
      ? {
        ...planOptions,
        allowRipple: confirmOptions.allowRipple === true,
        allowConfirmation: confirmOptions.allowConfirmation === true,
        allowOverwriteManual: confirmOptions.allowOverwriteManual === true,
        allowAmbiguousIdentity: confirmOptions.allowAmbiguousIdentity === true,
        batchIdempotencyKey: confirmOptions.batchIdempotencyKey,
      }
      : { ...planOptions };
  }
  if (stage === 'coverage') {
    return confirming
      ? {
        ...planOptions,
        includeReactions: true,
        allowCoverageRipple: confirmOptions.allowRipple === true || confirmOptions.allowConfirmation === true,
      }
      : { ...planOptions };
  }
  if (stage === 'schedule') {
    return confirming ? { ...planOptions, allowRipple: true } : { ...planOptions };
  }
  if (stage === 'w10-refresh') {
    const policies = {
      ...DEFAULT_W10_REPAIR_POLICIES,
      ...(planOptions.w10Policies && typeof planOptions.w10Policies === 'object' ? planOptions.w10Policies : {}),
    };
    const repairAdapter = typeof planOptions.repairW10 === 'function'
      ? planOptions.repairW10
      : repairW10DerivedArtifactsForHost;
    if (confirming) {
      const allowRepair = confirmOptions.allowW10Repair === true
        || planOptions.allowW10Repair === true
        || planOptions.w10Gate === true;
      return {
        ...planOptions,
        ...policies,
        allowW10Repair: allowRepair,
        repairW10: repairAdapter,
      };
    }
    return {
      ...planOptions,
      allowW10Repair: planOptions.allowW10Repair === true,
      repairW10: repairAdapter,
    };
  }
  return { ...planOptions };
}

function stagePlanOptions(stage, planOptions, session) {
  if (stage === 'schedule') {
    return {
      ...planOptions,
      shotPlan: planOptions.shotPlan || (session && session.lastShotPlan) || null,
    };
  }
  return { ...planOptions };
}

function stageSummaryText(record) {
  const stage = record.stage;
  const label = STAGE_LABELS[stage] || stage;
  if (record.mode === 'applied') {
    if (stage === 'timing') return `时长 ${record.operationCount || 0} 项已应用`;
    if (stage === 'coverage') return `覆盖 ${record.operationCount || 0} 项已应用`;
    if (stage === 'schedule') return '调度 走位已应用';
    if (stage === 'w10-refresh') return record.operationCount > 0 ? `W10 已修复 ${record.operationCount} 条` : 'W10 已修复';
    return `${label} 已应用`;
  }
  if (record.mode === 'no-change') return `${label} 无变更`;
  if (record.mode === 'report-only') return record.statusText || `${label} 仅报告`;
  if (record.mode === 'skipped') return record.statusText || `${label} 跳过${record.code ? `（${record.code}）` : ''}`;
  if (record.mode === 'blocked') return `时长 受阻（${record.code || 'blocked'}）`;
  if (record.mode === 'failed') return `${label} 失败（${record.code || 'failed'}）`;
  if (record.mode === 'invalid') return `${label} 计划无效`;
  return `${label} ${record.status || record.mode}`;
}

function summarizeRecords(records) {
  return (records || []).map(stageSummaryText).join(' · ');
}

/**
 * 创建宏应用阶段桥接器。
 * @param {object} host CutPlayer 实例（或 headless stub）
 * @param {object} [options]
 * @param {object} [options.defaults] 传给 createPlaybackStageSession 的默认参数（convergeId/cues/...）
 * @param {Function} [options.scheduleApply] 可选 schedule 适配器；缺省且 host.applyScheduleTransaction 存在时自动用 hostScheduleApplyAdapter
 * @param {Function} [options.createSession] 可选会话工厂（默认 createPlaybackStageSession；判据用于注入 ready/apply-failed 假会话）
 * @param {object} [options.sessionOptions] 其余直传 createPlaybackStageSession 的参数
 */
export function createMacroApplyStageBridge(host, options = {}) {
  if (!host || typeof host !== 'object') throw new Error('createMacroApplyStageBridge: host required');
  // WP18-1：宏应用自动流水线默认不按“汇流组成员顺序”猜测走位（镜头汇流组不等于角色走位指令）。
  // 显式 moverId/targetId、宿主已有 keyed walk 或调用方显式 autoMoverFromMemberOrder:true 不受影响
  // （resolveScheduleIntent 中这些分支先于成员顺序推断）。W9 面板用户显式选择 mover 时走上下文补丁覆盖。
  const baseDefaults = {
    autoMoverFromMemberOrder: false,
    ...(options.defaults || {}),
  };
  const w10RepairGate = options.w10RepairGate === true;
  const bridgeAtomic = options.atomic === true;
  const bridgeW10Repair = typeof options.w10Repair === 'function'
    ? options.w10Repair
    : repairW10DerivedArtifactsForHost;
  const bridgeW10Policies = {
    ...DEFAULT_W10_REPAIR_POLICIES,
    ...(options.w10Policies && typeof options.w10Policies === 'object' ? options.w10Policies : {}),
  };
  const createSession = typeof options.createSession === 'function' ? options.createSession : createPlaybackStageSession;
  let session = null;
  let pending = null;
  let pipelineRun = null;
  let lastPipelineRun = null;
  // WP19-6：本轮自动适配的汇总时长账本（timing + coverage + schedule）；仅在内存里跟随后续撤销状态。
  let lastAdaptationLedger = null;
  // WP18-6b：同一次播放态自动适配的整组撤销/重做栈。
  // 只保存在当前 JS 进程：W8 调度事务是带方法的内存对象，跨进程仍由 WP14-D 的域级 CLI 合同负责。
  const adaptationUndoStack = [];
  const adaptationRedoStack = [];
  const ADAPTATION_HISTORY_LIMIT = 10;
  let adaptationSeq = 0;

  function makeSession() {
    const sessionOptions = { ...(options.sessionOptions || {}), defaults: { ...baseDefaults } };
    if (typeof options.scheduleApply === 'function') {
      sessionOptions.scheduleApply = options.scheduleApply;
    } else if (host && typeof host.applyScheduleTransaction === 'function') {
      sessionOptions.scheduleApply = hostScheduleApplyAdapter;
    }
    return createSession(host, sessionOptions);
  }

  function invalidate() {
    pending = null;
    // WP13-C：用户改写文本/作废挂起计划时丢弃运行级检查点；已写入阶段不自动回滚，
    // 避免用旧检查点覆盖用户在确认间隔里做的其他编辑。
    pipelineRun = null;
    lastPipelineRun = null;
    lastAdaptationLedger = null;
  }

  function hasPending() {
    return pending !== null;
  }

  // ── WP13-C：宏应用运行级原子检查点（跨确认闸门） ─────────────────────
  function currentAtomicInfo(overrides = {}) {
    if (!pipelineRun || pipelineRun.atomic !== true) return null;
    return {
      checkpointAvailable: pipelineRun.checkpointAvailable === true,
      rolledBack: false,
      rolledBackStages: [],
      failureStage: null,
      failureCode: null,
      tokenRestored: null,
      checkpoint: null,
      ...overrides,
    };
  }

  function rollbackPipelineRun(failureStage, failureCode, records) {
    const run = pipelineRun;
    pending = null;
    if (!run || run.atomic !== true) return null;
    const appliedStages = (records || [])
      .filter((record) => record && record.mode === 'applied')
      .map((record) => record.stage);
    let rolledBack = false;
    let checkpointSummary = null;
    if (appliedStages.length > 0 && run.checkpointAvailable === true && run.checkpoint
      && session && typeof session.restoreCheckpoint === 'function') {
      const restored = session.restoreCheckpoint(run.checkpoint);
      session.maxStageIndexApplied = run.startedMaxStageIndexApplied;
      session.reproject();
      rolledBack = restored?.restored === true;
      if (rolledBack) {
        for (const record of (records || [])) {
          if (record && record.mode === 'applied') record.rolledBack = true;
        }
        checkpointSummary = summarizeCheckpointRestore(run.checkpoint, restored);
      }
    }
    const info = {
      checkpointAvailable: run.checkpointAvailable === true,
      rolledBack,
      rolledBackStages: rolledBack ? appliedStages : [],
      failureStage,
      failureCode: failureCode || null,
      tokenRestored: rolledBack ? session.token === run.startedToken : null,
      checkpoint: checkpointSummary,
    };
    pipelineRun = null;
    return info;
  }

  function captureRunCheckpoint() {
    if (session && typeof session.createCheckpoint === 'function') {
      const captured = session.createCheckpoint();
      if (captured && captured.ok === true) return captured;
    }
    const captured = captureStageCheckpoint(host);
    return captured && captured.ok === true ? captured : null;
  }

  function restoreRunCheckpoint(checkpoint) {
    if (session && typeof session.restoreCheckpoint === 'function') {
      return session.restoreCheckpoint(checkpoint);
    }
    return { ok: false, code: 'stage-session-restore-unavailable' };
  }

  function markLastRunAdaptation(entry, undone) {
    const stages = new Set(Array.isArray(entry.appliedStages) ? entry.appliedStages : []);
    // WP18-6c：确认后 UI 会用“已写入时长”的规范化宏文本回写 lastPipelineRun.text，
    // 因此不能再用宏文本相等性判断是否为同一批记录。提交时直接保存记录对象引用，
    // 即使 confirmPending 用新数组包装 records，快照中的同一对象仍会被标记。
    const currentRecords = lastPipelineRun && Array.isArray(lastPipelineRun.records)
      ? lastPipelineRun.records
      : [];
    const records = Array.isArray(entry.recordRefs) && entry.recordRefs.length
      ? entry.recordRefs
      : currentRecords.filter((record) => record && stages.has(record.stage));

    for (const record of records) {
      if (!record || (stages.size && !stages.has(record.stage))) continue;
      record.aggregateUndone = undone === true;
      if (undone === true) record.aggregateUndoneAt = entry.undoneAt || null;
      else delete record.aggregateUndoneAt;
    }
    if (lastAdaptationLedger) {
      lastAdaptationLedger = { ...lastAdaptationLedger, aggregateUndone: undone === true };
    }

    const belongsToCurrentView = currentRecords.some((record) => records.includes(record));
    if (belongsToCurrentView && lastPipelineRun) {
      const labels = [...stages].map((stage) => STAGE_LABELS[stage] || stage).join('、');
      lastPipelineRun.statusText = undone === true
        ? `已整组撤销本次自动适配（${labels}）；可重做，或调整作用域/调度意图后重新规划`
        : `已重做本次自动适配（${labels}）`;
    }
  }

  function commitAdaptationRun(run, result, context) {
    if (!run || run.checkpointAvailable !== true || !run.checkpoint) return null;
    if (result?.rolledBack === true) return null;
    const records = Array.isArray(context?.records) ? context.records : [];
    const appliedRecordRefs = records
      .filter((record) => record && record.mode === 'applied' && record.applied === true && record.rolledBack !== true);
    const appliedStages = appliedRecordRefs.map((record) => record.stage);
    if (!appliedStages.length) return null;

    if (typeof session?.reproject === 'function') session.reproject();
    const afterCheckpoint = captureRunCheckpoint();
    if (!afterCheckpoint) return null;

    const entry = {
      id: `adaptation-${++adaptationSeq}`,
      schema: 'voxel.wp18-adaptation-transaction/v1',
      text: typeof context?.text === 'string' ? context.text : '',
      appliedStages,
      // 保留原始阶段记录引用：UI 确认后可能用新数组/规范化文本替换 lastPipelineRun，
      // 但 stageSnapshot 仍读取同一批 record 对象，聚合撤销标记不能因此丢失。
      recordRefs: appliedRecordRefs,
      tokenBefore: run.startedToken ?? null,
      tokenAfter: session?.token ?? null,
      maxStageBefore: Number.isInteger(run.startedMaxStageIndexApplied) ? run.startedMaxStageIndexApplied : -1,
      maxStageAfter: Number.isInteger(session?.maxStageIndexApplied) ? session.maxStageIndexApplied : -1,
      beforeCheckpoint: run.checkpoint,
      afterCheckpoint,
      committedAt: new Date().toISOString(),
      undone: false,
      undoneAt: null,
    };
    adaptationUndoStack.push(entry);
    while (adaptationUndoStack.length > ADAPTATION_HISTORY_LIMIT) adaptationUndoStack.shift();
    adaptationRedoStack.length = 0;
    return {
      id: entry.id,
      appliedStages: entry.appliedStages,
      committedAt: entry.committedAt,
      undoDepth: adaptationUndoStack.length,
      redoDepth: adaptationRedoStack.length,
    };
  }

  function adaptationConflict(entry, expectedToken) {
    if (!entry) return null;
    if (typeof session?.reproject === 'function') session.reproject();
    const currentToken = session?.token ?? null;
    if (expectedToken && currentToken !== expectedToken) {
      return {
        ok: false,
        code: 'adaptation-state-changed',
        message: '自动适配后时间线已被其他编辑或单阶段撤销改变；为避免覆盖这些改动，未执行整组撤销/重做。',
        currentToken,
        expectedToken,
      };
    }
    return null;
  }

  function undoLastAdaptation(options = {}) {
    if (pending) {
      return { ok: false, code: 'adaptation-confirm-pending', message: '仍有待确认阶段，请先确认或取消后再整组撤销。' };
    }
    const entry = adaptationUndoStack[adaptationUndoStack.length - 1] || null;
    if (!entry) return { ok: false, code: 'no-adaptation-undo' };
    const conflict = options.force === true ? null : adaptationConflict(entry, entry.tokenAfter);
    if (conflict) return conflict;

    const restored = restoreRunCheckpoint(entry.beforeCheckpoint);
    if (!restored?.ok) return { ok: false, code: restored?.code || 'adaptation-undo-restore-failed', restore: restored };

    entry.undone = true;
    entry.undoneAt = new Date().toISOString();
    adaptationUndoStack.pop();
    adaptationRedoStack.push(entry);
    if (typeof session?.reproject === 'function') {
      if (Number.isInteger(entry.maxStageBefore) && typeof session.maxStageIndexApplied === 'number') {
        session.maxStageIndexApplied = entry.maxStageBefore;
      }
      session.reproject();
    }
    markLastRunAdaptation(entry, true);
    return {
      ok: true,
      undone: true,
      adaptationId: entry.id,
      appliedStages: entry.appliedStages,
      restore: summarizeCheckpointRestore(entry.beforeCheckpoint, restored),
      undoDepth: adaptationUndoStack.length,
      redoDepth: adaptationRedoStack.length,
    };
  }

  function redoLastAdaptation(options = {}) {
    if (pending) {
      return { ok: false, code: 'adaptation-confirm-pending' };
    }
    const entry = adaptationRedoStack[adaptationRedoStack.length - 1] || null;
    if (!entry) return { ok: false, code: 'no-adaptation-redo' };
    const conflict = options.force === true ? null : adaptationConflict(entry, entry.tokenBefore);
    if (conflict) return conflict;

    const restored = restoreRunCheckpoint(entry.afterCheckpoint);
    if (!restored?.ok) return { ok: false, code: restored?.code || 'adaptation-redo-restore-failed', restore: restored };

    entry.undone = false;
    entry.undoneAt = null;
    adaptationRedoStack.pop();
    adaptationUndoStack.push(entry);
    if (typeof session?.reproject === 'function') {
      if (Number.isInteger(entry.maxStageAfter) && typeof session.maxStageIndexApplied === 'number') {
        session.maxStageIndexApplied = entry.maxStageAfter;
      }
      session.reproject();
    }
    markLastRunAdaptation(entry, false);
    return {
      ok: true,
      redone: true,
      adaptationId: entry.id,
      appliedStages: entry.appliedStages,
      restore: summarizeCheckpointRestore(entry.afterCheckpoint, restored),
      undoDepth: adaptationUndoStack.length,
      redoDepth: adaptationRedoStack.length,
    };
  }

  function adaptationStatus() {
    const undoEntry = adaptationUndoStack[adaptationUndoStack.length - 1] || null;
    const redoEntry = adaptationRedoStack[adaptationRedoStack.length - 1] || null;
    return {
      undoDepth: adaptationUndoStack.length,
      redoDepth: adaptationRedoStack.length,
      canUndo: Boolean(undoEntry && !pending),
      canRedo: Boolean(redoEntry && !pending),
      lastUndo: undoEntry ? { id: undoEntry.id, appliedStages: undoEntry.appliedStages, committedAt: undoEntry.committedAt } : null,
      lastRedo: redoEntry ? { id: redoEntry.id, appliedStages: redoEntry.appliedStages, undoneAt: redoEntry.undoneAt } : null,
      durationLedgerSummary: latestDurationLedger()?.summary || null,
    };
  }

  function applyStageSafely(targetSession, stage, envelope, stageOptions) {
    try {
      return targetSession.applyStage(stage, envelope, stageOptions);
    } catch (error) {
      return {
        ok: false,
        stage,
        code: 'stage-run-exception',
        error: String(error && error.message || error),
      };
    }
  }

  function rebindPendingText(text) {
    if (!pending) return false;
    pending.text = typeof text === 'string' ? text : '';
    return true;
  }

  function pendingSummary() {
    if (!pending) return null;
    return {
      text: pending.text,
      stage: pending.stage || 'timing',
      projectionToken: pending.envelope.projectionToken,
      mode: pending.classification.mode,
      operationCount: pending.classification.operationCount || 0,
      rippleCount: pending.classification.rippleCount || 0,
      confirmCount: pending.classification.confirmCount || 0,
      statusText: pending.classification.statusText,
      decision: pending.classification.decision || null,
      durationLedger: pending.stage === 'timing'
        ? extractDurationLedger(pending.envelope?.plan)
        : null,
      pipeline: pending.pipeline === true,
    };
  }

  function latestDurationLedger() {
    if (pending && (pending.stage || 'timing') === 'timing') {
      const ledger = extractDurationLedger(pending.envelope?.plan);
      if (ledger) {
        return {
          ...ledger,
          phase: 'pending-confirmation',
          aggregateUndone: false,
        };
      }
    }

    if (lastAdaptationLedger) {
      return {
        ...lastAdaptationLedger,
        phase: lastAdaptationLedger.applied === true ? 'applied' : (lastAdaptationLedger.phase || null),
        aggregateUndone: lastAdaptationLedger.aggregateUndone === true,
      };
    }
    const records = lastPipelineRun && Array.isArray(lastPipelineRun.records)
      ? lastPipelineRun.records
      : [];
    for (let i = records.length - 1; i >= 0; i -= 1) {
      const record = records[i];
      if (record?.stage !== 'timing' || !record.durationLedger) continue;
      return {
        ...record.durationLedger,
        phase: record.mode || null,
        aggregateUndone: record.aggregateUndone === true,
        applied: record.applied === true,
      };
    }
    return null;
  }

  // ── WP12-J：全阶段流水线（timing → coverage → schedule → w10-refresh） ──

  /**
   * WP16-A2：从阶段 outcome 提取“宿主可撤销写入”的身份，写入阶段记录。
   * 只用于把宿主撤销事件对回流水线写入：对不上就不放开重规划（禁止把任意撤销当成本流水线的撤销）。
   */
  function extractAppliedRef(stage, outcome) {
    if (!outcome || outcome.ok !== true || outcome.applied === false || outcome.reportOnly === true) return null;
    // WP16-FIX：timing 阶段同样通过 W9 批次事务写入；记录 batchKey 才能让宿主撤销
    // （W9 面板“撤销本次”/底部 W9 批次撤销）对回本流水线，避免快照仍宣称 timing 已应用。
    if (stage === 'timing') {
      const batchKey = outcome?.result?.batchKey || outcome?.result?.receipt?.batchKey || null;
      return batchKey ? { kind: 'w9-batch', batchKey } : null;
    }
    if (stage === 'coverage') {
      const batchKey = outcome?.result?.batchKey || outcome?.result?.receipt?.batchKey || null;
      return batchKey ? { kind: 'w9-batch', batchKey } : null;
    }
    if (stage === 'schedule') {
      const applied = outcome?.result || null;
      if (!applied || applied.ok === false) return null;
      const receipt = applied.receipt || {};
      const walkKey = applied.walkKey || receipt.walkKey || null;
      const convergeId = receipt.convergeId || null;
      const moverId = applied.moverId || receipt.moverId || null;
      if (!walkKey && !(convergeId && moverId)) return null;
      return {
        kind: 'schedule-transaction',
        walkKey,
        convergeId,
        moverId,
        targetKey: receipt.targetKey || null,
        walkNodeId: applied.walkNodeId || receipt.walkNodeId || null,
      };
    }
    return null;
  }

  function buildPipelineRecord(stage, classification, outcome, fallbackCode, durationLedger = null) {
    const applied = Boolean(outcome && outcome.ok === true && outcome.applied !== false);
    const reportOnly = Boolean(outcome && outcome.reportOnly === true);
    let mode = 'failed';
    if (applied) mode = 'applied';
    else if (reportOnly) mode = 'report-only';
    else if (outcome && outcome.code === 'schedule-apply-adapter-required') mode = 'skipped';
    else if (outcome && outcome.code === 'w10-no-pending-repair') mode = 'no-change';
    const code = applied
      ? (outcome?.code || null)
      : ((outcome && outcome.code) || classification.code || fallbackCode || null);
    const pendingEdges = Array.isArray(outcome?.pendingEdges)
      ? outcome.pendingEdges
      : (classification.pendingEdges || []);
    const operationCount = stage === 'coverage'
      ? (outcome?.operationCount ?? classification.operationCount ?? 0)
      : (stage === 'w10-refresh' && applied
        ? (outcome?.result?.repairSummary?.executed ?? classification.operationCount ?? 0)
        : (classification.operationCount || 0));
    return {
      stage,
      mode,
      status: classification.status || null,
      operationCount,
      rippleCount: classification.rippleCount || 0,
      confirmCount: classification.confirmCount || 0,
      applied,
      code,
      disposition: classification.disposition || (applied ? 'applied' : 'failed'),
      requiredInputs: classification.requiredInputs || [],
      availableConvergeIds: classification.availableConvergeIds || [],
      decision: classification.decision || null,
      userMessage: classification.userMessage || null,
      statusText: mode === 'applied'
        ? stageSummaryText({ stage, mode, operationCount })
        : (mode === 'no-change'
          ? 'W10 无变更'
          : (mode === 'report-only'
            ? `W10 待修复 ${pendingEdges.length} 条（需显式修复命令）`
            : (mode === 'skipped' && stage === 'schedule'
              ? `调度 跳过（${code || 'adapter-required'}）`
              : `${STAGE_LABELS[stage] || stage} 失败（${code || 'apply-failed'}）`))),
      outcome: outcome || null,
      derivedImpact: outcome?.derivedImpact || null,
      durationLedger: stage === 'timing' ? (() => {
        const raw = durationLedger || extractDurationLedger(outcome?.result) || null;
        if (!raw) return null;
        if (!applied) return raw;
        // WP19-6：已应用的 timing 账本必须对账成 applied，不能把待确认项残留给 W9/阶段快照。
        return projectAppliedDurationLedger(raw, {
          operationKeys: outcome?.result?.operationKeys || null,
          batchKey: outcome?.result?.batchKey || outcome?.result?.receipt?.batchKey || null,
          appliedSource: 'pipeline-auto',
        });
      })() : null,
      // WP19-6：coverage/schedule 的真实提交事实只挂在内部记录上，供汇总账本并入相机/走位写入。
      coverageExecuted: stage === 'coverage' && applied
        ? (outcome?.result?.receipt?.executed || null)
        : null,
      scheduleWrites: stage === 'schedule' && applied
        ? (() => {
          // WP19-7：按事务真实 walkMode 区分新建与幂等/legacy 替换，不把迁移写成新建。
          const appliedSchedule = outcome?.result || null;
          const receipt = appliedSchedule?.receipt || appliedSchedule?.applied || {};
          const rawWalks = Array.isArray(appliedSchedule?.walks) && appliedSchedule.walks.length
            ? appliedSchedule.walks
            : (Array.isArray(receipt.walks) ? receipt.walks : []);
          const walkModeOf = (walk) => String(walk?.walkMode || walk?.mode || appliedSchedule?.mode || receipt.walkMode || '');
          const toWrite = (walk) => {
            const walkMode = walkModeOf(walk);
            const migrated = walkMode.startsWith('replaced');
            return {
              op: migrated ? 'schedule.walk-migrate' : 'schedule.walk-create',
              nodeId: walk?.walkNodeId || walk?.nodeId
                || appliedSchedule?.walkNodeId || receipt.walkNodeId || null,
              duration: walk?.duration ?? appliedSchedule?.duration ?? receipt.duration ?? null,
              delta: walk?.delta ?? appliedSchedule?.delta ?? receipt.delta ?? null,
              walkMode: walkMode || null,
              created: !migrated,
            };
          };
          const writes = rawWalks.map(toWrite).filter((write) => write.nodeId);
          return writes.length ? writes : [toWrite(null)].filter((write) => write.nodeId);
        })()
        : null,
      pendingEdges,
      appliedRef: applied ? extractAppliedRef(stage, outcome) : null,
    };
  }

  // WP19-6：汇总本轮已应用的 timing + coverage + schedule 写入为一本账，供 W9 与阶段快照读取。
  function composeAdaptationDurationLedger(records = []) {
    if (!host || !Array.isArray(records) || !records.length) return null;
    const timingRecord = [...records].reverse().find((record) => record?.stage === 'timing' && record.durationLedger);
    const base = timingRecord?.durationLedger || null;
    const coverageExecuted = records
      .filter((record) => record?.stage === 'coverage' && record.applied === true && Array.isArray(record.coverageExecuted))
      .flatMap((record) => record.coverageExecuted);
    const scheduleWrites = records
      .filter((record) => record?.stage === 'schedule' && record.applied === true && Array.isArray(record.scheduleWrites))
      .flatMap((record) => record.scheduleWrites)
      .filter((write) => write && write.nodeId);
    if (!base && !coverageExecuted.length && !scheduleWrites.length) return null;
    const merged = mergeAdaptationDurationLedger({
      ledger: base,
      host,
      coverageExecuted,
      scheduleWrites,
    });
    if (!merged) return null;
    const anyApplied = records.some((record) => record?.applied === true && record.aggregateUndone !== true);
    const explicitlyUndone = records.length > 0
      && records.every((record) => record?.aggregateUndone === true || record?.applied !== true);
    return {
      ...merged,
      phase: anyApplied && !explicitlyUndone ? 'applied' : (base?.phase || 'preview'),
      applied: anyApplied && !explicitlyUndone,
      aggregateUndone: explicitlyUndone,
    };
  }

  function buildPipelineResult({ mode, records, pendingInfo, text, atomicInfo = null }) {
    const rolledBack = atomicInfo && atomicInfo.rolledBack === true;
    const ok = !records.some((record) => record.mode === 'failed' || record.mode === 'invalid' || record.mode === 'blocked');
    const attemptedAppliedStages = records.filter((record) => record.mode === 'applied').map((record) => record.stage);
    const appliedStages = rolledBack ? [] : attemptedAppliedStages;
    const failures = records.filter((record) => record.mode === 'failed' || record.mode === 'invalid');
    let statusText = '';
    if (mode === 'needs-confirm' && pendingInfo) {
      const doneText = summarizeRecords(records);
      statusText = doneText
        ? `已完成：${doneText} · ${pendingInfo.classification.statusText}`
        : pendingInfo.classification.statusText;
    } else {
      statusText = `全阶段：${summarizeRecords(records) || '无变更'}`;
    }
    if (atomicInfo && atomicInfo.rolledBack === true) {
      statusText += ` · 原子回滚：已撤销 ${atomicInfo.rolledBackStages.length} 个已应用阶段`;
    }
    lastAdaptationLedger = rolledBack ? null : composeAdaptationDurationLedger(records);
    const result = {
      schema: MACRO_APPLY_PIPELINE_SCHEMA,
      bridgeSchema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
      pipeline: true,
      text: typeof text === 'string' ? text : '',
      mode,
      ok,
      appliedAny: appliedStages.length > 0 && !rolledBack,
      appliedStages,
      stages: records,
      stageDispositions: records.map((record) => ({
        stage: record.stage,
        mode: record.mode,
        code: record.code || null,
        disposition: record.disposition || null,
        requiredInputs: record.requiredInputs || [],
        availableConvergeIds: record.availableConvergeIds || [],
        decision: record.decision || null,
        userMessage: record.userMessage || null,
      })),
      incompleteStages: records
        .filter((record) => ['skipped', 'report-only', 'blocked', 'failed', 'invalid'].includes(record.mode)
          || ['missing-input', 'conflict', 'unknown'].includes(record.disposition))
        .map((record) => record.stage),
      chainComplete: records.every((record) => record.mode === 'applied' || record.mode === 'no-change')
        && !records.some((record) => ['missing-input', 'conflict', 'unknown'].includes(record.disposition)),
      failures,
      needsConfirm: mode === 'needs-confirm',
      pending: pendingInfo ? {
        stage: pendingInfo.stage,
        pipeline: true,
        status: pendingInfo.classification.status || null,
        mode: pendingInfo.classification.mode,
        operationCount: pendingInfo.classification.operationCount || 0,
        rippleCount: pendingInfo.classification.rippleCount || 0,
        confirmCount: pendingInfo.classification.confirmCount || 0,
        projectionToken: pendingInfo.envelope.projectionToken || null,
        statusText: pendingInfo.classification.statusText,
        decision: pendingInfo.classification.decision || null,
        atomic: atomicInfo ? atomicInfo.checkpointAvailable !== false : false,
      } : null,
      statusText,
    };
    if (atomicInfo) {
      result.atomic = true;
      result.atomicCheckpointAvailable = atomicInfo.checkpointAvailable === true;
      result.rolledBack = atomicInfo.rolledBack === true;
      result.rolledBackStages = atomicInfo.rolledBackStages || [];
      result.failureStage = atomicInfo.failureStage || null;
      result.failureCode = atomicInfo.failureCode || null;
      result.tokenRestored = atomicInfo.tokenRestored === undefined ? null : atomicInfo.tokenRestored;
      result.checkpoint = atomicInfo.checkpoint || null;
    }
    return result;
  }

  function advancePipeline(stagesToRun, context) {
    const records = [...(context.records || [])];
    const planOptions = context.planOptions || {};
    let appliedAny = context.appliedAny === true;

    for (let i = 0; i < stagesToRun.length; i += 1) {
      const stage = stagesToRun[i];
      const basePerStageOptions = stagePlanOptions(stage, planOptions, session);
      let perStagePlanOptions = basePerStageOptions;
      if (stage === 'w10-refresh') {
        const explicitGate = planOptions.w10Gate;
        perStagePlanOptions = {
          ...basePerStageOptions,
          w10Gate: explicitGate === undefined ? w10RepairGate : explicitGate === true,
          w10Policies: {
            ...bridgeW10Policies,
            ...(planOptions.w10Policies && typeof planOptions.w10Policies === 'object' ? planOptions.w10Policies : {}),
          },
          repairW10: typeof planOptions.repairW10 === 'function'
            ? planOptions.repairW10
            : bridgeW10Repair,
        };
      }
      const envelope = session.planStage(stage, perStagePlanOptions);
      const classification = classifyPipelineStageEnvelope(stage, envelope, perStagePlanOptions);

      if (classification.mode === 'invalid') {
        records.push({ stage, mode: 'invalid', status: envelope?.status || 'invalid', code: classification.code || 'invalid-stage-envelope', disposition: 'invalid', requiredInputs: [], availableConvergeIds: [], userMessage: null, statusText: classification.statusText || `${stage} 计划无效` });
        if (pipelineRun && pipelineRun.atomic === true) {
          const atomicInfo = rollbackPipelineRun(stage, classification.code || 'invalid-stage-envelope', records);
          const result = buildPipelineResult({ mode: 'completed', records, pendingInfo: null, text: context.text, atomicInfo });
          result.code = atomicInfo.failureCode || 'invalid-stage-envelope';
          return result;
        }
        continue;
      }

      if (classification.mode === 'needs-confirm') {
        pending = {
          pipeline: true,
          text: context.text,
          session,
          stage,
          envelope,
          stageOptions: perStagePlanOptions,
          classification,
          remainingStages: stagesToRun.slice(i + 1),
          records,
        };
        return buildPipelineResult({
          mode: 'needs-confirm',
          records,
          pendingInfo: pending,
          text: context.text,
          atomicInfo: currentAtomicInfo(),
        });
      }

      if (classification.mode === 'ready') {
        const outcome = applyStageSafely(session, stage, envelope, stageApplyOptions(stage, perStagePlanOptions, {}, false));
        const record = buildPipelineRecord(
          stage,
          classification,
          outcome,
          'apply-failed',
          extractDurationLedger(envelope.plan),
        );
        records.push(record);
        if (record.mode === 'applied') appliedAny = true;
        if (record.mode === 'failed' && pipelineRun && pipelineRun.atomic === true) {
          const atomicInfo = rollbackPipelineRun(stage, record.code || 'apply-failed', records);
          const result = buildPipelineResult({ mode: 'completed', records, pendingInfo: null, text: context.text, atomicInfo });
          result.code = atomicInfo.failureCode || record.code || 'apply-failed';
          return result;
        }
        continue;
      }

      // no-change / report-only / skipped / blocked：不写 host，只记录（blocked 仅 timing 会出现）
      const passRecord = {
        stage,
        mode: classification.mode,
        status: classification.status || (envelope && envelope.status) || null,
        operationCount: classification.operationCount || 0,
        rippleCount: classification.rippleCount || 0,
        confirmCount: classification.confirmCount || 0,
        applied: false,
        code: classification.code || classification.blockedReason || null,
        disposition: classification.disposition || (classification.mode === 'no-change' ? 'applied-no-change' : classification.mode),
        requiredInputs: classification.requiredInputs || [],
        availableConvergeIds: classification.availableConvergeIds || [],
        // WP16-0：跳过/无变更阶段也保留结构化决策（候选、原因、可用组），供快照与矩阵断言，不只靠文案。
        decision: classification.decision || null,
        userMessage: classification.userMessage || null,
        statusText: classification.statusText || stageSummaryText({ stage, mode: classification.mode, code: classification.code }),
        pendingEdges: classification.pendingEdges || [],
        pendingCount: classification.pendingCount || 0,
      };
      records.push(passRecord);
      if (classification.mode === 'blocked' && pipelineRun && pipelineRun.atomic === true) {
        const atomicInfo = rollbackPipelineRun(stage, passRecord.code || 'blocked', records);
        const result = buildPipelineResult({ mode: 'completed', records, pendingInfo: null, text: context.text, atomicInfo });
        result.code = atomicInfo.failureCode || passRecord.code || 'blocked';
        return result;
      }
    }

    pending = null;
    const atomicInfo = currentAtomicInfo();
    const runToCommit = pipelineRun;
    const result = buildPipelineResult({
      mode: 'completed',
      records,
      pendingInfo: null,
      text: context.text,
      atomicInfo,
    });
    if (!result.ok && !result.code) {
      const failedRecord = records.find((record) => record.mode === 'failed' || record.mode === 'invalid' || record.mode === 'blocked');
      if (failedRecord?.code) result.code = failedRecord.code;
    }
    result.appliedAny = appliedAny;
    result.adaptation = result.ok === true && result.rolledBack !== true
      ? commitAdaptationRun(runToCommit, result, { ...context, records })
      : null;
    pipelineRun = null;
    return result;
  }

  /**
   * WP12-J：宏文本已写入 host 之后调用，在同一会话里顺序推进全阶段。
   * 遇到第一个待确认闸门返回 needs-confirm；确认后 confirmPending 继续推进后续阶段。
   */
  function previewPipelineAfterMacroApply(text, stageOptions = {}, pipelineOptions = {}) {
    pending = null;
    pipelineRun = null;
    session = makeSession();
    const atomicRequested = pipelineOptions.atomic !== undefined
      ? pipelineOptions.atomic === true
      : bridgeAtomic;
    if (atomicRequested) {
      // WP18-6b：同一检查点也作为成功后整组撤销点；非 atomic 运行遵守 WP13-C，不额外捕获。
      const checkpoint = captureRunCheckpoint();
      pipelineRun = {
        atomic: true,
        checkpoint,
        checkpointAvailable: Boolean(checkpoint),
        startedToken: session.token,
        startedMaxStageIndexApplied: session.maxStageIndexApplied,
      };
    }
    const stages = Array.isArray(pipelineOptions.stages) && pipelineOptions.stages.length
      ? pipelineOptions.stages.filter((stage) => MACRO_APPLY_PIPELINE_STAGES.includes(stage))
      : MACRO_APPLY_PIPELINE_STAGES.slice();
    const planOptions = { ...baseDefaults, ...stageOptions };
    const result = advancePipeline(stages, {
      text: typeof text === 'string' ? text : '',
      planOptions,
      records: [],
      appliedAny: false,
    });
    lastPipelineRun = {
      text: typeof text === 'string' ? text : '',
      planOptions,
      records: Array.isArray(result.stages) ? result.stages : [],
      statusText: result?.statusText || '',
    };
    return result;
  }

  function syncPipelineText(text) {
    if (!lastPipelineRun || typeof text !== 'string' || !text) {
      return { ok: false, code: 'no-pipeline-text' };
    }
    lastPipelineRun.text = text;
    if (session && typeof session === 'object') session.macroText = text;
    return { ok: true };
  }

  /**
   * WP16-A：在不重跑 timing 的前提下，用新的阶段上下文（当前主要是 convergeId，
   * 后续可扩展 scheduleIntent/roleBindings）继续推进尚未完成的覆盖/调度/W10 阶段。
   *
   * 安全边界：
   * - 文本已变化、无活动流水线、或已有覆盖/调度阶段真实写入时，不做跨阶段回滚/重放；
   *   调用方应走“应用文本”重新导入或先撤销对应批次。
   * - 若仍有旧确认闸门，作用域变化后旧 pending 作废，并按新上下文重新规划当前后续阶段。
   */
  function resumePipelineWithContext(text, contextPatch = {}, resumeOptions = {}) {
    if (!session || !lastPipelineRun) {
      return { handled: false, ok: false, code: 'no-active-pipeline' };
    }
    const expectedText = lastPipelineRun.text || '';
    if (typeof text === 'string' && text !== expectedText) {
      return { handled: false, ok: false, code: 'macro-text-changed' };
    }
    const patch = contextPatch && typeof contextPatch === 'object' ? contextPatch : {};
    // WP16-C2：补丁只含调度意图键时从 schedule 起规划（保留已应用的覆盖）；
    // 含作用域/角色绑定键时从 coverage 起重规划。
    const touchesScope = STAGE_SCOPE_KEYS.some((key) => patch[key] !== undefined)
      || STAGE_ROLE_BINDING_KEYS.some((key) => patch[key] !== undefined);
    const touchesScheduleIntent = STAGE_SCHEDULE_INTENT_KEYS.some((key) => patch[key] !== undefined);
    const requestedStartStage = (() => {
      if (resumeOptions.fromStage && MACRO_APPLY_PIPELINE_STAGES.includes(resumeOptions.fromStage)) {
        return resumeOptions.fromStage;
      }
      if (!touchesScope && touchesScheduleIntent) return 'schedule';
      return 'coverage';
    })();
    const startIdx = MACRO_APPLY_PIPELINE_STAGES.indexOf(requestedStartStage);
    if (session.maxStageIndexApplied >= startIdx) {
      const latestApplied = MACRO_APPLY_PIPELINE_STAGES[session.maxStageIndexApplied] || null;
      const stageLabel = requestedStartStage === 'schedule' ? '调度' : '覆盖或调度';
      return {
        handled: false,
        ok: false,
        code: 'context-replan-after-derived-apply-unsupported',
        message: `${stageLabel}阶段已写入（${latestApplied || '已应用'}）；请先撤销对应批次或重新应用宏后再按新上下文重规划。`,
        maxStageIndexApplied: session.maxStageIndexApplied,
        blockingStage: latestApplied,
        requiredStartStage: requestedStartStage,
      };
    }

    if (pending) {
      // 旧信封绑定旧 convergeId/意图；不能 confirmPending，直接丢弃并重新规划。
      pending = null;
    }
    if (typeof session.reproject === 'function') session.reproject();

    const planOptions = { ...baseDefaults, ...lastPipelineRun.planOptions, ...patch };
    // 只更新当前宏会话默认值；baseDefaults 是桥接器构造默认值，不能被一次选组污染到后续导入。
    if (session.defaults && typeof session.defaults === 'object') {
      Object.assign(session.defaults, patch);
    }

    const replanStages = MACRO_APPLY_PIPELINE_STAGES.slice(startIdx);
    const requestedStages = Array.isArray(resumeOptions.stages) && resumeOptions.stages.length
      ? resumeOptions.stages.filter((stage) => replanStages.includes(stage))
      : replanStages;
    // 保留起始阶段之前已应用/已跳过的记录，让结果 stages 仍是完整阶段视图。
    const prefixRecords = (lastPipelineRun.records || [])
      .filter((record) => MACRO_APPLY_PIPELINE_STAGES.indexOf(record.stage) < startIdx);

    // WP16-A2：重规划与首次导入一样在 atomic 模式下先建检查点；
    // 重规划中途失败时只回滚本次重规划（恢复到 startedMaxStageIndexApplied / startedToken）。
    const atomicRequested = resumeOptions.atomic !== undefined
      ? resumeOptions.atomic === true
      : bridgeAtomic;
    if (atomicRequested) {
      // WP18-6b：同一检查点也作为成功后整组撤销点；非 atomic 运行遵守 WP13-C，不额外捕获。
      const checkpoint = captureRunCheckpoint();
      pipelineRun = {
        atomic: true,
        checkpoint,
        checkpointAvailable: Boolean(checkpoint),
        startedToken: session.token,
        startedMaxStageIndexApplied: session.maxStageIndexApplied,
      };
    }

    const result = advancePipeline(requestedStages, {
      text: expectedText,
      planOptions,
      records: prefixRecords,
      appliedAny: session.maxStageIndexApplied >= 0,
    });
    result.handled = true;
    result.replanned = true;
    result.contextPatch = patch;
    result.startStage = requestedStartStage;
    lastPipelineRun = {
      text: expectedText,
      planOptions,
      records: Array.isArray(result.stages) ? result.stages : prefixRecords,
      statusText: result?.statusText || '',
    };
    return result;
  }

  /**
   * WP16-A2：宿主撤销完成后回传被撤销写入的身份。
   * 只有当被撤销的批次/事务确实是本流水线写入的阶段（批标识匹配）时，才回退
   * `maxStageIndexApplied` 并裁剪后续阶段记录，让下一次 resumePipelineWithContext 能重新规划；
   * 对不上（普通拖动、别的批次、历史批次）不改状态，避免把无关撤销误当成流水线回滚。
   */
  function noteHostUndo(undoInfo = {}) {
    if (!lastPipelineRun) {
      return { handled: false, ok: false, code: 'no-active-pipeline' };
    }
    const kind = undoInfo && undoInfo.kind ? String(undoInfo.kind) : '';
    const records = Array.isArray(lastPipelineRun.records) ? lastPipelineRun.records : [];
    let matchIndex = -1;
    for (let i = records.length - 1; i >= 0; i -= 1) {
      const record = records[i];
      const ref = record && record.appliedRef;
      if (!record || record.applied !== true || !ref || ref.kind !== kind) continue;
      if (kind === 'w9-batch') {
        if (undoInfo.batchKey && ref.batchKey && String(undoInfo.batchKey) === String(ref.batchKey)) {
          matchIndex = i;
          break;
        }
      } else if (kind === 'schedule-transaction') {
        const walkKeyMatch = undoInfo.walkKey && ref.walkKey && String(undoInfo.walkKey) === String(ref.walkKey);
        const pairMatch = undoInfo.convergeId && undoInfo.moverId
          && String(undoInfo.convergeId) === String(ref.convergeId || '')
          && String(undoInfo.moverId) === String(ref.moverId || '');
        if (walkKeyMatch || (!undoInfo.walkKey && pairMatch)) {
          matchIndex = i;
          break;
        }
      }
    }
    if (matchIndex < 0) {
      return { handled: false, ok: false, code: 'undo-not-from-pipeline' };
    }
    const undoneStage = records[matchIndex].stage;
    const stageIdx = MACRO_APPLY_PIPELINE_STAGES.indexOf(undoneStage);
    const prefixRecords = records.slice(0, matchIndex);
    // WP16-A2 补丁：撤销后 lastPipelineRun.statusText 不能继续宣称已撤销阶段“已应用”，
    // 否则只读快照与真实 appliedStages 自相矛盾（浏览器复验发现）。
    const undoStageLabel = { timing: '时长', coverage: '覆盖', schedule: '调度', 'w10-refresh': 'W10' }[undoneStage] || undoneStage;
    const remainingAppliedLabels = prefixRecords
      .filter((record) => record && record.applied === true)
      .map((record) => ({ timing: '时长', coverage: '覆盖', schedule: '调度', 'w10-refresh': 'W10' }[record.stage] || record.stage));
    const undoStatusText = `已撤销流水线写入的${undoStageLabel}批次；${remainingAppliedLabels.length
      ? `当前仍已写入：${remainingAppliedLabels.join('、')}`
      : '当前无已写入阶段'}（可重新选择作用域或调度意图继续规划）`;
    lastPipelineRun = { ...lastPipelineRun, records: prefixRecords, statusText: undoStatusText };
    lastAdaptationLedger = prefixRecords.length
      ? (() => {
        const recomposed = composeAdaptationDurationLedger(prefixRecords);
        return recomposed
          ? { ...recomposed, phase: 'applied', applied: true, aggregateUndone: false }
          : null;
      })()
      : null;
    if (pending && MACRO_APPLY_PIPELINE_STAGES.indexOf(pending.stage) >= stageIdx) pending = null;
    if (session && typeof session.maxStageIndexApplied === 'number') {
      session.maxStageIndexApplied = Math.min(session.maxStageIndexApplied, Math.max(-1, stageIdx - 1));
    }
    if (session && typeof session.reproject === 'function') session.reproject();
    return {
      handled: true,
      ok: true,
      undoneStage,
      maxStageIndexApplied: session ? session.maxStageIndexApplied : undefined,
      remainingStages: prefixRecords.map((record) => record.stage),
    };
  }

  /**
   * WP19-7：W9 面板手动“应用已选”成功后的正向对账。
   *
   * 手动 W9 批次不经过 confirmPending，但其 batchKey 与 noteHostUndo 使用同一 appliedRef。
   * 兼容两类手动写入：timing 待确认信封（保留既有 timing 对账）以及覆盖面板勾选的
   * coverage.* 操作（如反应镜头）。只追加真实提交的批次记录，不清空此前阶段记录。
   */
  function noteHostTimingBatchApplied(applyInfo = {}) {
    const appliedOperations = Array.isArray(applyInfo.operations) ? applyInfo.operations : [];
    const coverageOperations = appliedOperations.filter((op) => String(op?.op || '').startsWith('coverage.'));
    const timingPending = Boolean(pending && pending.stage === 'timing');
    if (!timingPending && !coverageOperations.length) {
      return { handled: false, ok: false, code: 'no-pending-timing-confirmation' };
    }

    const batchKey = applyInfo.batchKey
      || applyInfo.receipt?.batchKey
      || applyInfo.result?.batchKey
      || applyInfo.result?.receipt?.batchKey
      || null;
    const receipt = applyInfo.receipt || applyInfo.result?.receipt || null;
    const operationKeys = Array.isArray(applyInfo.operationKeys)
      ? applyInfo.operationKeys
      : appliedOperations.map((op) => op?.idempotencyKey).filter(Boolean);
    const prefixRecords = timingPending
      ? (pending.pipeline === true && Array.isArray(pending.records) ? pending.records : [])
      : (Array.isArray(lastPipelineRun?.records) ? lastPipelineRun.records : []);
    const records = [...prefixRecords];

    let timingRecord = null;
    let timingOperationCount = 0;
    if (timingPending) {
      const sourceLedger = extractDurationLedger(pending.envelope?.plan);
      const durationLedger = projectAppliedDurationLedger(sourceLedger, {
        operationKeys,
        operations: appliedOperations,
        batchKey,
        appliedSource: 'manual-w9-panel',
      });
      timingOperationCount = Number(applyInfo.operationCount)
        || durationLedger?.summary?.plannedOperationCount
        || 0;
      const rippleCount = Number(applyInfo.rippleCount)
        || durationLedger?.summary?.rippleOperationCount
        || 0;
      const outcome = {
        ok: true,
        applied: true,
        result: {
          batchKey,
          receipt,
          operationCount: timingOperationCount,
        },
      };
      timingRecord = buildPipelineRecord(
        'timing',
        pending.classification || { status: 'applied', operationCount: timingOperationCount, rippleCount },
        outcome,
        'manual-w9-apply',
        durationLedger,
      );
      timingRecord.code = 'manual-w9-apply';
      timingRecord.manual = true;
      timingRecord.statusText = `W9 面板已手动提交 ${timingOperationCount} 项时长调整`
        + (rippleCount ? `（含 ${rippleCount} 项联动后移）` : '');
      records.push(timingRecord);
    }

    let coverageRecord = null;
    if (coverageOperations.length) {
      const coverageOutcome = {
        ok: true,
        applied: true,
        result: {
          batchKey,
          receipt: receipt || { executed: [] },
          operationCount: coverageOperations.length,
        },
      };
      coverageRecord = buildPipelineRecord(
        'coverage',
        { status: 'applied', operationCount: coverageOperations.length, rippleCount: 0 },
        coverageOutcome,
        'manual-w9-apply',
        null,
      );
      coverageRecord.code = 'manual-w9-apply';
      coverageRecord.manual = true;
      coverageRecord.statusText = `W9 面板已手动提交 ${coverageOperations.length} 项覆盖写入`;
      records.push(coverageRecord);
    }

    const statusText = [timingRecord?.statusText, coverageRecord?.statusText].filter(Boolean).join('；');
    const appliedText = (timingPending ? pending.text : null) || lastPipelineRun?.text || '';
    const pendingPlanOptions = (timingPending ? pending.stageOptions : null) || lastPipelineRun?.planOptions || {};
    const pendingSession = (timingPending ? pending.session : null) || session;

    try {
      if (pendingSession && typeof pendingSession.reproject === 'function') {
        pendingSession.reproject();
      }
    } catch {
      // 宿主已经真实写入；投影刷新失败不应回滚对账，下一次 stageSnapshot 会重新投影。
    }

    if (timingPending) {
      pending = null;
      pipelineRun = null;
    }
    const composedLedger = composeAdaptationDurationLedger(records);
    lastAdaptationLedger = composedLedger
      ? {
        ...composedLedger,
        phase: 'applied',
        applied: true,
        aggregateUndone: false,
        appliedSource: timingPending ? 'manual-w9-panel' : 'manual-w9-coverage',
        batchKey,
      }
      : null;
    lastPipelineRun = {
      ...(lastPipelineRun || {}),
      text: appliedText,
      planOptions: pendingPlanOptions,
      records,
      statusText,
      ...(timingRecord ? { manualTimingApply: true } : {}),
      ...(coverageRecord ? { manualCoverageApply: true } : {}),
    };
    if (session && typeof session.maxStageIndexApplied === 'number') {
      let nextAppliedIndex = session.maxStageIndexApplied;
      if (timingRecord) {
        nextAppliedIndex = Math.max(nextAppliedIndex, MACRO_APPLY_PIPELINE_STAGES.indexOf('timing'));
      }
      if (coverageRecord) {
        nextAppliedIndex = Math.max(nextAppliedIndex, MACRO_APPLY_PIPELINE_STAGES.indexOf('coverage'));
      }
      session.maxStageIndexApplied = nextAppliedIndex;
      if (typeof session.reproject === 'function') session.reproject();
    }

    const handledStages = [];
    if (timingRecord) handledStages.push('timing');
    if (coverageRecord) handledStages.push('coverage');
    return {
      handled: true,
      ok: true,
      stage: handledStages.length === 1 ? handledStages[0] : 'mixed',
      stages: handledStages,
      batchKey,
      operationCount: timingRecord ? timingOperationCount : coverageOperations.length,
      coverageOperationCount: coverageOperations.length,
      durationLedger: lastAdaptationLedger,
      records: records.map((item) => item.stage),
    };
  }

  // ── WP12-I：timing 单阶段（保留既有入口与返回形状） ─────────────────────

  /**
   * 宏文本已写入 host 之后调用：规划 timing 阶段，并在「可自动」时立刻提交。
   * @returns {object} 预览结果：{ mode, statusText, envelope, plan, autoApplied, outcome, ... }
   */
  function previewAfterMacroApply(text, stageOptions = {}) {
    pending = null;
    session = makeSession();
    const planOptions = { ...baseDefaults, ...stageOptions };
    const envelope = session.planStage('timing', planOptions);
    const classification = classifyMacroApplyStageEnvelope(envelope);
    const preview = {
      schema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
      text: typeof text === 'string' ? text : '',
      mode: classification.mode,
      status: classification.status,
      statusText: classification.statusText,
      classification,
      envelope: {
        schema: envelope.schema,
        stage: envelope.stage,
        status: envelope.status,
        projectionToken: envelope.projectionToken,
      },
      plan: envelope.plan || null,
      operationCount: classification.operationCount,
      rippleCount: classification.rippleCount,
      confirmCount: classification.confirmCount,
      keys: classification.keys,
      autoApplied: false,
      outcome: null,
      needsConfirm: false,
    };

    if (classification.mode === 'ready') {
      const outcome = session.applyStage('timing', envelope, planOptions);
      preview.outcome = outcome;
      preview.autoApplied = outcome.ok === true && outcome.applied !== false;
      preview.mode = preview.autoApplied ? 'auto-applied' : 'apply-failed';
      if (preview.autoApplied) {
        preview.statusText = `已自动应用 ${classification.operationCount} 项时长调整`
          + (outcome.derivedImpact ? ' · 已带派生影响报告' : '');
      } else {
        preview.code = outcome.code || 'apply-failed';
        preview.statusText = `时长计划自动应用失败（${preview.code}），未写入`;
      }
      return preview;
    }

    if (classification.mode === 'needs-confirm') {
      pending = {
        text: preview.text,
        stage: 'timing',
        session,
        envelope,
        stageOptions: planOptions,
        classification,
      };
      preview.needsConfirm = true;
      return preview;
    }

    return preview;
  }

  /**
   * 第二次点击「应用文本」时调用：仅当文本一致、投影令牌仍新鲜时提交挂起的信封。
   * - timing 单阶段挂起：返回原有形状（WP12-I 判据锁）；
   * - 全阶段流水线挂起：提交当前阶段后继续推进后续阶段，返回 pipeline 结果。
   * 任何不一致都返回 handled（已消费/拒绝本次确认），由调用方决定展示并让用户重新点击。
   */
  function confirmPending(text, confirmOptions = {}) {
    if (!pending) {
      return { schema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA, handled: false, ok: false, code: 'no-pending-plan' };
    }
    if (pending.text !== (typeof text === 'string' ? text : '')) {
      pending = null;
      return {
        schema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
        handled: false,
        ok: false,
        code: 'macro-text-changed',
        statusText: '文本已变化，待确认计划已作废；本次按新文本重新应用',
      };
    }
    const { session: pendingSession, envelope, stageOptions, classification } = pending;
    // 先重投影一次：点击间隔里若有其他 UI 编辑改了 host，token 会在此推进，isStale 才看得见。
    if (pendingSession) pendingSession.reproject();
    if (!pendingSession || pendingSession.isStale(envelope)) {
      const staleCode = 'STAGE_PLAN_STALE';
      const stage = pending.stage || 'timing';
      const wasPipeline = pending.pipeline === true;
      pending = null;
      // WP13-C：确认间隔中宿主被改动 ⇒ 先用重投影屏障拒绝旧计划；此时不拿旧检查点覆盖外部新状态。
      pipelineRun = null;
      return {
        schema: wasPipeline ? MACRO_APPLY_PIPELINE_SCHEMA : MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
        pipeline: wasPipeline,
        handled: true,
        ok: false,
        applied: false,
        stage,
        code: staleCode,
        statusText: `${STAGE_LABELS[stage] || '时长'}计划已过期（投影已变化），未写入；请再点一次「应用文本」重新生成计划`,
      };
    }

    if (pending.pipeline) {
      const stage = pending.stage;
      const remainingStages = pending.remainingStages || [];
      const recordsBefore = pending.records || [];
      const contextText = pending.text;
      const planOptions = pending.stageOptions;
      const outcome = applyStageSafely(
        pendingSession,
        stage,
        envelope,
        stageApplyOptions(stage, planOptions, confirmOptions, true),
      );
      pending = null;
      const record = buildPipelineRecord(
        stage,
        classification,
        outcome,
        'apply-failed',
        extractDurationLedger(envelope.plan),
      );
      const records = [...recordsBefore, record];
      if (record.mode !== 'applied' && record.mode !== 'no-change') {
        // 确认阶段本身未生效：停下并明确报告，不继续推进后续阶段
        const atomicInfo = rollbackPipelineRun(stage, record.code || 'apply-failed', records);
        const result = buildPipelineResult({ mode: 'completed', records, pendingInfo: null, text: contextText, atomicInfo });
        result.handled = true;
        result.ok = false;
        result.code = record.code || 'apply-failed';
        result.applied = false;
        result.statusText = `${STAGE_LABELS[stage] || stage}确认未应用（${result.code}）`
          + (result.atomic && result.rolledBack
            ? ` · 原子回滚：已撤销 ${result.rolledBackStages.length} 个已应用阶段`
            : '');
        return result;
      }
      const confirmedApplied = record.mode === 'applied';
      const resumed = advancePipeline(remainingStages, {
        text: contextText,
        planOptions,
        records,
        appliedAny: true,
      });
      resumed.handled = true;
      resumed.applied = confirmedApplied && resumed.rolledBack !== true;
      resumed.confirmedStage = stage;
      lastPipelineRun = {
        text: contextText,
        planOptions,
        records: Array.isArray(resumed.stages) ? resumed.stages : records,
        statusText: resumed?.statusText || '',
      };
      return resumed;
    }

    const outcome = pendingSession.applyStage('timing', envelope, {
      ...stageOptions,
      allowRipple: confirmOptions.allowRipple === true,
      allowConfirmation: confirmOptions.allowConfirmation === true,
      allowOverwriteManual: confirmOptions.allowOverwriteManual === true,
      allowAmbiguousIdentity: confirmOptions.allowAmbiguousIdentity === true,
      batchIdempotencyKey: confirmOptions.batchIdempotencyKey,
    });
    pending = null;
    const ok = outcome.ok === true && outcome.applied !== false;
    return {
      schema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
      handled: true,
      ok,
      applied: ok,
      mode: ok ? 'confirmed-applied' : 'apply-failed',
      code: outcome.code || (ok ? null : 'apply-failed'),
      outcome,
      operationCount: classification.operationCount,
      rippleCount: classification.rippleCount,
      confirmCount: classification.confirmCount,
      derivedImpact: outcome.derivedImpact || null,
      tokenBefore: outcome.tokenBefore || null,
      tokenAfter: outcome.tokenAfter || null,
      statusText: ok
        ? `已确认应用 ${classification.operationCount} 项时长调整`
          + (outcome.derivedImpact ? ' · 已带派生影响报告' : '')
        : `待确认时长计划未应用（${outcome.code || 'apply-failed'}）`,
    };
  }

  function stageViewOfRecord(record) {
    if (!record || typeof record !== 'object') return null;
    return {
      stage: record.stage,
      mode: record.mode,
      disposition: record.disposition || null,
      code: record.code || null,
      operationCount: record.operationCount || 0,
      rippleCount: record.rippleCount || 0,
      confirmCount: record.confirmCount || 0,
      requiredInputs: Array.isArray(record.requiredInputs) ? record.requiredInputs : [],
      availableConvergeIds: Array.isArray(record.availableConvergeIds) ? record.availableConvergeIds : [],
      decision: record.decision || null,
      summary: record.statusText || '',
      applied: record.applied === true && record.rolledBack !== true && record.aggregateUndone !== true,
      appliedRef: record.appliedRef || null,
      rolledBack: record.rolledBack === true,
      aggregateUndone: record.aggregateUndone === true,
      technical: { code: record.code || null, userMessage: record.userMessage || null },
    };
  }

  /**
   * WP16-0：只读阶段决策快照。浏览器验收、状态栏与 W9 面板都从这里取同一份数据，
   * 不再从 DOM 文案反推；本函数不触碰 host，不产生写入。
   */
  function stageSnapshot() {
    const records = lastPipelineRun && Array.isArray(lastPipelineRun.records) ? lastPipelineRun.records : [];
    const defaults = session && session.defaults && typeof session.defaults === 'object'
      ? session.defaults
      : baseDefaults;
    const context = pickStageContextKeys(defaults, STAGE_CONTEXT_SNAPSHOT_KEYS);
    const groups = [];
    const projection = session ? session.projection : null;
    const rawGroups = [
      ...((projection && projection.effective && Array.isArray(projection.effective.groups)) ? projection.effective.groups : []),
      ...((projection && projection.authoring && Array.isArray(projection.authoring.groups)) ? projection.authoring.groups : []),
    ];
    for (const g of rawGroups) {
      const convergeId = String((g && (g.convergeId ?? g.id)) ?? '');
      if (!convergeId || groups.some((item) => item.convergeId === convergeId)) continue;
      groups.push({
        convergeId,
        members: Array.isArray(g?.metadata?.members) ? g.metadata.members.map(String) : [],
        start: Number.isFinite(g?.start) ? g.start : null,
        end: Number.isFinite(g?.end) ? g.end : null,
      });
    }
    const stages = records.map(stageViewOfRecord).filter(Boolean);
    return {
      schema: STAGE_DECISION_SNAPSHOT_SCHEMA,
      sessionToken: session ? session.token : null,
      sessionRevision: session ? session.revision : null,
      maxStageIndexApplied: session ? session.maxStageIndexApplied : -1,
      context,
      groups,
      stages,
      durationLedger: latestDurationLedger(),
      pending: pendingSummary(),
      pendingStage: pending ? (pending.stage || null) : null,
      appliedStages: stages.filter((item) => item.applied).map((item) => item.stage),
      adaptation: adaptationStatus(),
      statusText: lastPipelineRun ? (lastPipelineRun.statusText || '') : '',
    };
  }

  function status() {
    const snapshot = stageSnapshot();
    return {
      schema: MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
      hasPending: pending !== null,
      pending: pendingSummary(),
      sessionToken: session ? session.token : null,
      sessionRevision: session ? session.revision : null,
      atomicRun: Boolean(pipelineRun && pipelineRun.atomic === true),
      atomicCheckpointAvailable: Boolean(pipelineRun && pipelineRun.checkpointAvailable === true),
      maxStageIndexApplied: snapshot.maxStageIndexApplied,
      appliedStages: snapshot.appliedStages,
      adaptation: snapshot.adaptation,
      hasLastRun: Boolean(lastPipelineRun),
      lastStatusText: snapshot.statusText,
    };
  }

  return {
    invalidate,
    hasPending,
    rebindPendingText,
    pendingSummary,
    previewAfterMacroApply,
    previewPipelineAfterMacroApply,
    resumePipelineWithContext,
    noteHostUndo,
    noteHostTimingBatchApplied,
    undoLastAdaptation,
    redoLastAdaptation,
    adaptationStatus,
    stageSnapshot,
    syncPipelineText,
    confirmPending,
    status,
  };
}