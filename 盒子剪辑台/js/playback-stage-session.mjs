/**
 * WP12-E：统一阶段会话与重投影屏障（timing → coverage → schedule → w10-refresh）。
 *
 * 解决的问题（不是新增能力，而是把已存在的阶段执行器放进同一条有顺序、可验证的通道）：
 * 1. 现状：WP11 的自动时长应用、W9 coverage 编译/应用、W8 汇流调度报告、W10 派生 bake
 *    各自独立调用 projectTimeline，互相不知道对方是否刚改过时间线；旧计划（stale plan）
 *    可能在投影已变后仍被提交，或提交后下游仍拿旧投影继续算。
 * 2. 本模块把“投影令牌（projectionToken）+ 会话修订（revision）+ 计划信封”作为显式屏障：
 *    - 计划生成时把当时 token 绑进信封；
 *    - 提交前 token 不一致 ⇒ 拒绝 STAGE_PLAN_STALE，不写任何东西；
 *    - 任一阶段提交成功 ⇒ 立即 reproject()，token 变化使所有旧计划自然失效；
 *    - 阶段顺序固定（timing → coverage → schedule → w10-refresh），不允许倒序/跳级执行。
 * 3. 职责边界：本模块只做“编排 + 屏障 + 阶段分派”，不发明任何优化算法；
 *    timing 复用宏播放态自动应用，coverage 复用 coverage-shot-compiler + applyTimingBatch，
 *    schedule 复用 buildConvergenceSchedule（写回必须由调用方注入 adapter），
 *    w10-refresh 复用 W10 诊断（修复必须显式授权并注入 adapter）。
 * 4. 只 import js/ 内浏览器安全模块：CutPlayer（浏览器）与 headless/CLI host 共用同一内核。
 *
 * schema:
 * - 会话/计划信封：voxel.playback-stage-plan/v1
 * - 运行汇总：voxel.playback-stage-run/v1
 */

import { projectTimeline } from './interchange/timeline-projection.mjs?v=202612292140';
import { buildMacroPlaybackAutoPlan, applyMacroPlaybackAutoPlan } from './macro-playback-application.mjs?v=202612292140';
import { buildCoverageAutoPlan, buildCoverageMultiScopeAutoPlan } from './coverage-auto-orchestration.mjs?v=202612292140';
import { buildScheduleAutoPlan, SCHEDULE_NO_WALK_CODE } from './schedule-auto-orchestration.mjs?v=202612292140';
import { applyTimingBatch } from './timing-batch-transaction.mjs?v=202612292140';
import { withW9DerivedImpact } from './w9-derived-impact.mjs?v=202612292140';
import { createDerivedImpactRegistry } from './derived-impact-registry.mjs?v=202612292140';
import { w10BakeImpactProvider } from './w10-derived-impact-provider.mjs?v=202612292140';
import { inspectW10DerivedArtifacts } from './w10-derived-status.mjs?v=202612292140';
import {
  captureStageCheckpoint,
  restoreStageCheckpoint,
  summarizeCheckpointRestore,
} from './stage-transaction-checkpoint.mjs?v=202612292140';
// WP16-C2：阶段上下文键单一真源（含 targetId / autoMoverFromMemberOrder 等调度意图键）。
import { STAGE_SESSION_DEFAULT_KEYS } from './stage-context-keys.mjs?v=202612292140';

export const PLAYBACK_STAGE_PLAN_SCHEMA = 'voxel.playback-stage-plan/v1';
export const PLAYBACK_STAGE_RUN_SCHEMA = 'voxel.playback-stage-run/v1';
export const PLAYBACK_STAGE_TOKEN_SCHEMA = 'voxel.playback-stage-token/v1';

export const PLAYBACK_STAGE_ORDER = Object.freeze([
  'timing',
  'coverage',
  'schedule',
  'w10-refresh',
]);

export const COVERAGE_IMPACT_PROVIDER_ID = 'w9-coverage-cuts';
export const COVERAGE_IMPACT_AGGREGATE = 'w9Coverage';
export const SCHEDULE_IMPACT_PROVIDER_ID = 'w8-convergence-schedule';
export const SCHEDULE_IMPACT_AGGREGATE = 'w8Schedule';

const EPS = 1e-6;

// ── 小工具 ────────────────────────────────────────────────────────────────

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableValue(value) {
  if (value == null || typeof value !== 'object') {
    return value === undefined ? null : value;
  }
  if (Array.isArray(value)) return value.map(stableValue);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    if (v === undefined) continue;
    out[key] = stableValue(v);
  }
  return out;
}

/** FNV-1a 32bit ×2，纯 JS、无 Node 依赖；令牌只用于同会话/同文本一致性比对，不做安全承诺。 */
function fnvHex(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function cameraNodesOf(host) {
  const list = host?.cameraTrack?.nodes;
  if (Array.isArray(list)) return list;
  if (Array.isArray(host?.cameraNodes)) return host.cameraNodes;
  return [];
}

function actionNodesOf(host) {
  const out = [];
  for (const track of (host?.tracks || [])) {
    for (const node of (track.nodes || [])) out.push(node);
  }
  return out;
}

function normalizeIdSet(list) {
  const source = list instanceof Set ? [...list] : (Array.isArray(list) ? list : []);
  return new Set(source.map(item => String(item || '')).filter(Boolean));
}

// ── 投影令牌 ──────────────────────────────────────────────────────────────

/**
 * 计算当前时间线的投影令牌。覆盖 projection 消费到的全部字段：
 * 动作起止/播放策略/汇流归属、相机类型/起止/归属/覆盖键/派生键、字幕起止/说话人/文本、依赖边数量。
 * 任一字段变化 ⇒ 令牌变化 ⇒ 旧计划失效（保守但确定，不依赖旧投影对象引用）。
 */
export function computeProjectionToken(host) {
  if (!host || typeof host !== 'object') return `${PLAYBACK_STAGE_TOKEN_SCHEMA}:invalid`;
  const snapshot = {
    schema: PLAYBACK_STAGE_TOKEN_SCHEMA,
    tracks: (host.tracks || []).map((track, index) => ({
      id: String(track?.id ?? track?.characterId ?? index),
      position: Array.isArray(track?.position) ? track.position : null,
      nodes: (track?.nodes || []).map(node => ({
        id: String(node?.id ?? ''),
        type: node?.type ?? null,
        time: finiteOrNull(node?.time),
        duration: finiteOrNull(node?.duration),
        convergeId: node?.convergeId ?? null,
        playbackMode: node?.playback?.mode ?? null,
        playbackRate: finiteOrNull(node?.playback?.rate),
        playbackHoldTail: finiteOrNull(node?.playback?.holdTail),
        playbackStepDurations: Array.isArray(node?.playback?.stepDurations)
          ? node.playback.stepDurations.map(finiteOrNull)
          : null,
        walkConvergeId: node?.walkConvergeId ?? null,
      })),
    })),
    cameras: cameraNodesOf(host).map(node => ({
      id: String(node?.id ?? ''),
      type: node?.type ?? null,
      time: finiteOrNull(node?.time),
      duration: finiteOrNull(node?.duration),
      convergeId: node?.convergeId ?? null,
      copyOf: node?.copyOf ?? null,
      lane: node?.lane ?? null,
      group: node?.group ?? node?.subjects ?? null,
      coverageKey: node?.w9CoverageKey ?? null,
      seqStepKey: node?.seqStepKey ?? null,
      recipePlacementKey: node?.recipePlacementKey ?? null,
      sourceCueIds: Array.isArray(node?.sourceCueIds) ? node.sourceCueIds : null,
    })),
    subtitles: (host.subtitles || []).map(sub => ({
      id: String(sub?.id ?? ''),
      time: finiteOrNull(sub?.time),
      duration: finiteOrNull(sub?.duration),
      speaker: sub?.speaker ?? null,
      // WP39-A2：speakerId 稀疏进入快照（旧字幕无该键时快照字节不变，不扰动既有投影令牌）。
      ...(sub?.speakerId ? { speakerId: String(sub.speakerId) } : {}),
      text: sub?.text ?? '',
      sourceCueIds: Array.isArray(sub?.sourceCueIds) ? sub.sourceCueIds : null,
    })),
    dependencyCount: Array.isArray(host.dependencies) ? host.dependencies.length : 0,
    tailDuration: finiteOrNull(host.tailDuration),
  };
  const text = JSON.stringify(stableValue(snapshot));
  const token = `${fnvHex(text)}${fnvHex(text, 0x9e3779b9)}`;
  return `proj_${token}`;
}

// ── 相机 cut 归属 ─────────────────────────────────────────────────────────

/**
 * 判定一条相机节点（或相机 cut）由谁拥有。归属决定后续重算应由哪个阶段负责：
 * - coverage：覆盖编译器写入（w9CoverageKey / w9Coverage），随说话轮次/动作锚点重算；
 * - schedule：调度/配方写入（seqStepKey / recipePlacementKey / recipeSourceKey），随走位/汇流窗重算；
 * - manual：人/AI 手写相机，任何自动阶段不得改动它，只作为报告里的冲突/约束来源。
 */
export function classifyCameraOwnership(node) {
  if (!node || typeof node !== 'object') return { owner: 'unknown' };
  if (node.w9CoverageKey || node.w9Coverage) {
    return {
      owner: 'coverage',
      coverageKey: node.w9CoverageKey || node.w9Coverage?.key || node.w9Coverage?.coverageKey || null,
      convergeId: node.convergeId ?? null,
      anchoredActionId: node.copyOf ?? node.w9Coverage?.actionId ?? node.w9Coverage?.anchorActionId ?? null,
    };
  }
  if (node.seqStepKey || node.recipePlacementKey || node.recipeSourceKey) {
    return {
      owner: 'schedule',
      scheduleKey: node.seqStepKey || node.recipePlacementKey || node.recipeSourceKey,
      convergeId: node.convergeId ?? null,
    };
  }
  return { owner: 'manual', convergeId: node.convergeId ?? null };
}

/** 列出 host 上所有相机的归属表；只读。 */
export function inspectCameraOwnership(host) {
  return cameraNodesOf(host).map(node => ({
    cameraId: String(node?.id ?? ''),
    type: node?.type ?? null,
    time: finiteOrNull(node?.time),
    duration: finiteOrNull(node?.duration),
    ...classifyCameraOwnership(node),
  }));
}

// ── 阶段派生影响 provider（coverage / schedule）──────────────────────────

function impactItem(entry, reason) {
  return {
    ...entry,
    owner: 'coverage',
    reason,
    suggestedAction: 'replan-coverage',
    method: 'coverage.plan',
  };
}

export function collectCoverageCameraImpact(host, context = {}) {
  const changedIds = normalizeIdSet(context.changedNodeIds ?? context.changedNodeIdSet);
  const globalScope = context.globalScope === true;
  const ownership = inspectCameraOwnership(host).filter(item => item.owner === 'coverage');
  const impacted = [];
  const unrelated = [];
  for (const entry of ownership) {
    const anchor = entry.anchoredActionId != null ? String(entry.anchoredActionId) : null;
    const converge = entry.convergeId != null ? String(entry.convergeId) : null;
    const hit = globalScope
      || (anchor && changedIds.has(anchor))
      || (converge && changedIds.has(converge));
    const item = impactItem(entry, hit ? 'coverage-anchor-changed' : 'coverage-unrelated');
    (hit ? impacted : unrelated).push(item);
  }
  const convergeIds = [...new Set(impacted.map(item => item.convergeId).filter(Boolean))];
  return {
    ok: true,
    available: true,
    aggregate: COVERAGE_IMPACT_AGGREGATE,
    impacted,
    unrelated,
    summary: {
      impactedArtifacts: impacted.length,
      coverageCuts: ownership.length,
      impactedCuts: impacted.length,
      unrelatedCuts: unrelated.length,
    },
    suggestion: impacted.length
      ? {
        method: 'coverage.plan',
        params: { convergeIds, cameraIds: impacted.map(item => item.cameraId) },
        note: '锚定动作/汇流组已变，请重新编译并核对覆盖计划；本报告不自动改写相机。',
      }
      : null,
  };
}

function scheduleLinkedNodes(host) {
  const out = [];
  for (const node of actionNodesOf(host)) {
    if (node?.walkConvergeId || node?.walkRole) {
      out.push({
        artifact: 'action',
        nodeId: String(node.id ?? ''),
        convergeId: node.walkConvergeId ?? node.convergeId ?? null,
      });
    }
  }
  for (const node of cameraNodesOf(host)) {
    const own = classifyCameraOwnership(node);
    if (own.owner === 'schedule') {
      out.push({
        artifact: 'camera',
        nodeId: String(node.id ?? ''),
        convergeId: node.convergeId ?? null,
        scheduleKey: own.scheduleKey ?? null,
      });
    }
  }
  return out;
}

export function collectScheduleImpact(host, context = {}) {
  const changedIds = normalizeIdSet(context.changedNodeIds ?? context.changedNodeIdSet);
  const globalScope = context.globalScope === true;
  const linked = scheduleLinkedNodes(host);
  const impacted = [];
  const unrelated = [];
  for (const entry of linked) {
    const converge = entry.convergeId != null ? String(entry.convergeId) : null;
    const hit = globalScope || changedIds.has(entry.nodeId) || (converge && changedIds.has(converge));
    const item = {
      ...entry,
      owner: 'schedule',
      reason: hit ? 'schedule-anchor-changed' : 'schedule-unrelated',
      suggestedAction: 'replan-schedule',
      method: 'schedule.plan',
    };
    (hit ? impacted : unrelated).push(item);
  }
  const convergeIds = [...new Set(impacted.map(item => item.convergeId).filter(Boolean))];
  return {
    ok: true,
    available: true,
    aggregate: SCHEDULE_IMPACT_AGGREGATE,
    impacted,
    unrelated,
    summary: {
      impactedArtifacts: impacted.length,
      scheduleLinked: linked.length,
      impactedLinked: impacted.length,
      unrelatedLinked: unrelated.length,
    },
    suggestion: impacted.length
      ? {
        method: 'schedule.plan',
        params: { convergeIds },
        note: '汇流窗口/走位相关节点已变，请重新生成调度报告并按注入的写回适配器提交。',
      }
      : null,
  };
}

export const coverageCutImpactProvider = Object.freeze({
  id: COVERAGE_IMPACT_PROVIDER_ID,
  aggregate: COVERAGE_IMPACT_AGGREGATE,
  collect: (host, context) => collectCoverageCameraImpact(host, context),
});

export const convergenceScheduleImpactProvider = Object.freeze({
  id: SCHEDULE_IMPACT_PROVIDER_ID,
  aggregate: SCHEDULE_IMPACT_AGGREGATE,
  collect: (host, context) => collectScheduleImpact(host, context),
});

/** 阶段会话专用派生影响注册表：W10 bake（默认）+ coverage cut + schedule 关联节点。 */
export function createStageDerivedImpactRegistry(extraProviders = []) {
  return createDerivedImpactRegistry([
    w10BakeImpactProvider,
    coverageCutImpactProvider,
    convergenceScheduleImpactProvider,
    ...(Array.isArray(extraProviders) ? extraProviders : []),
  ]);
}

// ── 阶段会话 ──────────────────────────────────────────────────────────────

function stageIndex(stage) {
  const index = PLAYBACK_STAGE_ORDER.indexOf(stage);
  if (index < 0) throw new Error(`unknown-playback-stage:${stage}`);
  return index;
}

function buildCoverageEnvelopePlan(host, projection, options = {}) {
  const convergeId = options.convergeId || options.group || null;
  const hasExplicitWindow = Boolean(
    options.coverageScope || options.coverageWindow
    || (options.start != null && options.end != null)
    || (options.cutTime != null && options.endTime != null),
  );
  const hasPartialShots = Boolean(options.shots || options.shotPlan);
  const useMultiScope = options.multiScope !== false
    && options.autoDialogueScopes !== false
    && !convergeId
    && !hasExplicitWindow
    && !hasPartialShots;
  const auto = useMultiScope
    ? buildCoverageMultiScopeAutoPlan(host, projection, { ...options, convergeId })
    : buildCoverageAutoPlan(host, projection, { ...options, convergeId });
  return {
    shotPlan: auto.shotPlan || null,
    roleBinding: auto.roleBinding || null,
    reconcile: auto.reconcile || null,
    coverageScopes: auto.coverageScopes || auto.plan?.coverageScopes || null,
    plan: auto.plan,
  };
}

function planStageEnvelope(session, stage, rawOptions = {}) {
  const host = session.host;
  const options = { ...session.defaults, ...rawOptions };
  const projection = session.projection;
  const base = {
    schema: PLAYBACK_STAGE_PLAN_SCHEMA,
    stage,
    projectionToken: session.token,
    sessionRevision: session.revision,
    projectFingerprint: session.projectFingerprint,
    createdAtStep: session.stepCount,
  };

  if (stage === 'timing') {
    const plan = buildMacroPlaybackAutoPlan(host, { ...options, projection });
    return { ...base, status: plan.status || 'planned', plan };
  }

  if (stage === 'coverage') {
    const { shotPlan, roleBinding, reconcile, coverageScopes, plan } = buildCoverageEnvelopePlan(host, projection, options);
    let status = plan.ok ? 'ready' : 'blocked';
    if (plan.ok) {
      const selectable = (plan.operations || []).filter(op => op.selected !== false);
      const onlyConfirmable = selectable.length > 0 && selectable.every(op => op.requiresConfirmation === true);
      if (onlyConfirmable && options.includeReactions !== true) status = 'needs-confirmation';
      else if (!selectable.length) status = 'no-change';
    } else if (plan.code === 'no-dialogue-cues') {
      status = 'no-change';
    }
    return { ...base, status, roleBinding, reconcile, coverageScopes, shotPlan, plan };
  }

  if (stage === 'schedule') {
    // WP12-G：走位意图解析（显式 / 历史 keyed walk / 组内成员顺序约定）→ 既有 page adapter 组装
    // → 既有 buildConvergenceSchedule 报告；意图失败或无走位需要时也返回 voxel.schedule-report/v1 形状。
    const auto = buildScheduleAutoPlan(host, projection, {
      ...options,
      shotPlan: options.shotPlan || session.lastShotPlan || null,
    });
    const report = auto.report;
    let status = 'ready';
    if (!auto.ok || !report) status = 'blocked';
    else if (auto.code === SCHEDULE_NO_WALK_CODE) status = 'no-change';
    else if (report.status === 'blocked' || report.status === 'unsupported-shot-count') status = 'blocked';
    else if (report.status === 'need-ripple') status = 'needs-confirmation';
    return {
      ...base,
      status,
      intent: auto.intent || null,
      classification: auto.classification || null,
      plan: report,
    };
  }

  // w10-refresh
  const diagnosis = inspectW10DerivedArtifacts(host);
  const pending = (diagnosis.edges || []).filter(edge => edge.status !== 'current' && edge.status !== 'none');
  return {
    ...base,
    status: pending.length ? 'needs-repair' : 'no-change',
    plan: {
      schema: 'voxel.playback-stage-w10-plan/v1',
      summary: diagnosis.summary,
      pendingEdges: pending.map(edge => ({
        edgeId: edge.edgeId,
        status: edge.status,
        reason: edge.reason ?? null,
      })),
      edges: pending,
    },
  };
}

function applyTiming(session, envelope, options = {}) {
  const result = applyMacroPlaybackAutoPlan(session.host, envelope.plan, {
    ...options,
    registry: options.registry || session.registry,
  });
  const ok = result?.ok === true || result?.status === 'applied' || result?.applied === true;
  if (!ok) {
    return {
      ok: false,
      stage: 'timing',
      code: result?.code || result?.blockedReason || 'timing-apply-failed',
      result,
    };
  }
  return {
    ok: true,
    stage: 'timing',
    applied: !(result.alreadyApplied === true || result.status === 'already-applied'),
    alreadyApplied: result.alreadyApplied === true || result.status === 'already-applied',
    result,
    derivedImpact: result.derivedImpact ?? null,
  };
}

function selectedCoverageOperations(plan, options = {}) {
  const ops = Array.isArray(plan?.operations) ? plan.operations : [];
  if (Array.isArray(options.selectedKeys) && options.selectedKeys.length) {
    const keys = new Set(options.selectedKeys.map(item => String(item)));
    return ops.filter(op => keys.has(String(op.idempotencyKey ?? op.opId ?? op.op)));
  }
  if (options.includeReactions === true) return ops;
  return ops.filter(op => op.selected !== false && (op.requiresConfirmation !== true || options.includeUnconfirmedReactions === true));
}

function applyCoverage(session, envelope, options = {}) {
  if (!envelope.plan?.ok) {
    return {
      ok: false,
      stage: 'coverage',
      code: envelope.plan?.code || 'coverage-plan-blocked',
      detail: envelope.plan,
    };
  }
  const chosen = selectedCoverageOperations(envelope.plan, options);
  if (!chosen.length) {
    return { ok: false, stage: 'coverage', code: 'no-selected-coverage-operations' };
  }
  const batch = applyTimingBatch(session.host, chosen, {
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    allowRipple: options.allowCoverageRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    batchIdempotencyKey: options.batchIdempotencyKey,
  });
  if (!batch?.ok) {
    return { ok: false, stage: 'coverage', code: batch?.code || 'coverage-batch-failed', result: batch };
  }
  const committed = withW9DerivedImpact(session.host, batch, {
    operations: chosen,
    registry: options.registry || session.registry,
  });
  return {
    ok: true,
    stage: 'coverage',
    applied: committed.alreadyApplied !== true,
    alreadyApplied: committed.alreadyApplied === true,
    operationCount: chosen.length,
    result: committed,
    derivedImpact: committed.derivedImpact ?? null,
  };
}

function applySchedule(session, envelope, options = {}) {
  const report = envelope.plan;
  if (envelope.status === 'no-change' || report?.code === SCHEDULE_NO_WALK_CODE) {
    return {
      ok: true,
      stage: 'schedule',
      applied: false,
      reportOnly: true,
      code: SCHEDULE_NO_WALK_CODE,
      report,
    };
  }
  if (envelope.status === 'blocked') {
    return { ok: false, stage: 'schedule', code: report?.code || 'schedule-blocked', report };
  }
  if (envelope.status === 'needs-confirmation' && options.allowRipple !== true) {
    return {
      ok: false,
      stage: 'schedule',
      code: 'ripple-confirmation-required',
      report,
      reportOnly: true,
    };
  }
  const adapter = typeof options.scheduleApply === 'function'
    ? options.scheduleApply
    : session.scheduleApply;
  if (typeof adapter !== 'function') {
    return {
      ok: false,
      stage: 'schedule',
      code: 'schedule-apply-adapter-required',
      report,
      reportOnly: true,
    };
  }
  const applied = adapter(session.host, report, options);
  if (applied && applied.ok === false) {
    return { ok: false, stage: 'schedule', code: applied.code || 'schedule-apply-failed', result: applied };
  }
  return { ok: true, stage: 'schedule', applied: true, result: applied ?? null };
}

function applyW10(session, envelope, options = {}) {
  // W10 bake 是派生快照，不是 projectTimeline 的输入：修复它不会改变投影令牌。
  // 因此防重复/防过期不靠令牌，而是在 apply 时对宿主做一次实时重诊断，只修“此刻仍待修复”的边。
  const live = inspectW10DerivedArtifacts(session.host);
  const pending = (live.edges || []).filter(edge => edge.status !== 'current' && edge.status !== 'none');
  const plannedEdgeIds = (envelope.plan?.edges || []).map(edge => edge.edgeId);
  if (!pending.length) {
    return {
      ok: true,
      stage: 'w10-refresh',
      applied: false,
      code: 'w10-no-pending-repair',
      alreadyApplied: plannedEdgeIds.length > 0,
    };
  }
  if (options.allowW10Repair !== true) {
    return {
      ok: true,
      stage: 'w10-refresh',
      applied: false,
      reportOnly: true,
      code: 'w10-repair-not-authorized',
      pendingEdges: pending.map(edge => edge.edgeId),
    };
  }
  if (typeof options.repairW10 !== 'function') {
    return { ok: false, stage: 'w10-refresh', code: 'w10-repair-adapter-required', pendingEdges: pending.map(e => e.edgeId) };
  }
  const repaired = options.repairW10(session.host, {
    edges: pending,
    edgeIds: pending.map(edge => edge.edgeId),
    allowW10Repair: true,
    ...options,
  });
  if (repaired && repaired.ok === false) {
    return { ok: false, stage: 'w10-refresh', code: repaired.code || 'w10-repair-failed', result: repaired };
  }
  if (repaired && repaired.applied === false) {
    return {
      ok: true,
      stage: 'w10-refresh',
      applied: false,
      code: repaired.code || 'w10-repair-no-actionable',
      result: repaired,
    };
  }
  return { ok: true, stage: 'w10-refresh', applied: true, result: repaired ?? null };
}

function applyByStage(session, envelope, options) {
  switch (envelope.stage) {
    case 'timing': return applyTiming(session, envelope, options);
    case 'coverage': return applyCoverage(session, envelope, options);
    case 'schedule': return applySchedule(session, envelope, options);
    case 'w10-refresh': return applyW10(session, envelope, options);
    default: return { ok: false, stage: envelope.stage, code: 'unknown-stage' };
  }
}

export function createPlaybackStageSession(host, options = {}) {
  if (!host || typeof host !== 'object') {
    throw new Error('createPlaybackStageSession: host required');
  }
  const defaults = { ...(options.defaults || {}) };
  for (const key of STAGE_SESSION_DEFAULT_KEYS) {
    if (options[key] !== undefined && defaults[key] === undefined) defaults[key] = options[key];
  }

  const session = {
    schema: PLAYBACK_STAGE_PLAN_SCHEMA,
    host,
    defaults,
    registry: options.registry || createStageDerivedImpactRegistry(),
    scheduleApply: typeof options.scheduleApply === 'function' ? options.scheduleApply : null,
    projectFingerprint: options.projectFingerprint || null,
    revision: 0,
    token: computeProjectionToken(host),
    projection: null,
    lastShotPlan: null,
    stepCount: 0,
    maxStageIndexApplied: -1,
  };
  session.projection = projectTimeline(host);

  session.reproject = function reproject() {
    const previousToken = session.token;
    const nextProjection = projectTimeline(host);
    const nextToken = computeProjectionToken(host);
    const changed = nextToken !== previousToken;
    if (changed) {
      session.revision += 1;
      session.token = nextToken;
    }
    session.projection = nextProjection;
    session.stepCount += 1;
    return {
      changed,
      revision: session.revision,
      tokenBefore: previousToken,
      tokenAfter: session.token,
      projection: session.projection,
    };
  };

  session.planStage = function planStage(stage, stageOptions = {}) {
    stageIndex(stage);
    const envelope = planStageEnvelope(session, stage, stageOptions);
    if (stage === 'coverage' && envelope.shotPlan) session.lastShotPlan = envelope.shotPlan;
    return envelope;
  };

  session.isStale = function isStale(envelope) {
    if (!envelope || envelope.schema !== PLAYBACK_STAGE_PLAN_SCHEMA) return true;
    return envelope.projectionToken !== session.token;
  };

  session.applyStage = function applyStage(stage, planOrOptions = {}, maybeOptions = {}) {
    stageIndex(stage);
    let envelope = null;
    let options = {};
    if (planOrOptions && planOrOptions.schema === PLAYBACK_STAGE_PLAN_SCHEMA) {
      envelope = planOrOptions;
      options = maybeOptions || {};
    } else {
      options = planOrOptions || {};
      envelope = options.plan && options.plan.schema === PLAYBACK_STAGE_PLAN_SCHEMA
        ? options.plan
        : session.planStage(stage, options.stageOptions || options);
    }
    if (envelope.stage !== stage) {
      return {
        ok: false,
        stage,
        code: 'STAGE_MISMATCH',
        planStage: envelope.stage,
      };
    }
    if (session.isStale(envelope)) {
      return {
        ok: false,
        stage,
        code: 'STAGE_PLAN_STALE',
        planToken: envelope.projectionToken,
        currentToken: session.token,
        revision: session.revision,
        message: '投影已变化，请重新 planStage 后再提交；旧计划不得写入。',
      };
    }
    const index = stageIndex(stage);
    if (index < session.maxStageIndexApplied) {
      return {
        ok: false,
        stage,
        code: 'STAGE_ORDER_VIOLATION',
        lastAppliedStage: PLAYBACK_STAGE_ORDER[session.maxStageIndexApplied],
        message: '上游阶段已提交，不可回头提交更早阶段的旧投影计划。',
      };
    }
    const before = session.token;
    const outcome = applyByStage(session, envelope, options);
    const touched = outcome.ok === true && outcome.applied !== false && outcome.reportOnly !== true;
    if (touched) {
      session.maxStageIndexApplied = Math.max(session.maxStageIndexApplied, index);
    }
    const reprojected = session.reproject();
    return {
      ...outcome,
      tokenBefore: before,
      tokenAfter: reprojected.tokenAfter,
      reprojected: reprojected.changed,
      revision: reprojected.revision,
    };
  };

  /**
   * 顺序跑完整条通道。stages 配置缺省为全部开启（只计划+应用可应用者）：
   * - stages.timing = { apply:false } 只计划
   * - stages.schedule / stages['w10-refresh'] 需要调用方注入 adapter 才能 applied
   */
  session.createCheckpoint = function createCheckpoint() {
    return captureStageCheckpoint(host);
  };

  session.restoreCheckpoint = function restoreCheckpoint(checkpoint) {
    return restoreStageCheckpoint(host, checkpoint);
  };

  /**
   * WP13-B：atomic=true 时，把整条 run 视为一个跨聚合事务单元：
   * 开始前捕获检查点；任一阶段失败/异常且此前已有阶段写入，则恢复时间线快照与
   * W9/W8/W10/W11 历史、重投影并把会话 maxStageIndexApplied 退回开始值。
   * 默认 false：保持各阶段独立提交（原 WP12-E 行为）。
   */
  session.run = function run(runOptions = {}) {
    const atomic = runOptions.atomic === true;
    const checkpoint = atomic ? captureStageCheckpoint(host) : null;
    const startedToken = session.token;
    const startedMaxStageApplied = session.maxStageIndexApplied;
    const touchedStages = [];
    const results = [];
    const stageConf = runOptions.stages || {};
    let rolledBack = false;
    let rollbackSummary = null;
    let failureStage = null;

    const rollback = () => {
      if (!atomic || !checkpoint?.ok || rolledBack || !touchedStages.length) return;
      const restored = restoreStageCheckpoint(host, checkpoint);
      session.maxStageIndexApplied = startedMaxStageApplied;
      session.reproject();
      rolledBack = restored?.restored === true;
      rollbackSummary = summarizeCheckpointRestore(checkpoint, restored);
    };

    for (const stage of PLAYBACK_STAGE_ORDER) {
      const conf = stageConf[stage];
      if (conf === false) {
        results.push({ stage, skipped: true, ok: true });
        continue;
      }
      const cfg = conf && typeof conf === 'object' ? { ...conf } : {};
      if (stage === 'schedule' && cfg.shotPlan == null && session.lastShotPlan) {
        cfg.shotPlan = session.lastShotPlan;
      }
      const tokenAtPlan = session.token;
      let envelope;
      let outcome;
      try {
        envelope = session.planStage(stage, cfg);
        const planned = { stage, planned: true, status: envelope.status, planToken: envelope.projectionToken };
        if (envelope.status === 'blocked' || envelope.status === 'no-change') {
          results.push({ ...planned, ok: envelope.status === 'no-change', applied: false, blocked: envelope.status === 'blocked' });
          if (envelope.status === 'blocked') {
            failureStage = stage;
            if (atomic) break;
            if (runOptions.continueOnError !== true) break;
          }
          continue;
        }
        if (cfg.apply === false) {
          results.push({ ...planned, ok: true, applied: false });
          continue;
        }
        outcome = session.applyStage(stage, envelope, cfg);
        results.push({ ...planned, ...outcome });
      } catch (error) {
        const failed = {
          stage,
          planned: true,
          ok: false,
          code: 'stage-run-exception',
          error: String(error && error.message || error),
        };
        results.push(failed);
        failureStage = stage;
        break;
      }
      if (outcome?.ok === false) {
        failureStage = stage;
        if (atomic) break;
        if (runOptions.continueOnError !== true) break;
        continue;
      }
      const wrote = outcome?.ok === true && outcome?.applied !== false && outcome?.reportOnly !== true;
      if (wrote) touchedStages.push(stage);
    }

    const failed = results.some((item) => item.ok === false);
    if (atomic && failed) {
      rollback();
    }
    const summary = {
      schema: PLAYBACK_STAGE_RUN_SCHEMA,
      ok: !failed,
      token: session.token,
      revision: session.revision,
      results,
    };
    if (atomic) {
      summary.atomic = true;
      summary.rolledBack = rolledBack;
      summary.rolledBackStages = rolledBack ? [...touchedStages] : [];
      summary.failureStage = failureStage;
      summary.tokenRestored = rolledBack ? session.token === startedToken : null;
      summary.checkpoint = rollbackSummary;
    }
    return summary;
  };

  session.status = function status() {
    return {
      token: session.token,
      revision: session.revision,
      maxStageIndexApplied: session.maxStageIndexApplied,
      appliedThroughStage: session.maxStageIndexApplied >= 0 ? PLAYBACK_STAGE_ORDER[session.maxStageIndexApplied] : null,
      cameraOwnership: inspectCameraOwnership(host),
    };
  };

  return session;
}

export function runPlaybackStagePipeline(host, options = {}) {
  const session = createPlaybackStageSession(host, options);
  return { session, run: session.run(options.run || options) };
}