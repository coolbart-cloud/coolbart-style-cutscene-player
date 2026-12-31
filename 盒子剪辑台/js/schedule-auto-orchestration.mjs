/**
 * WP12-G：schedule（汇流走位）自动编排 + 真实写回适配器。
 *
 * 只做编排层三件事，不发明走位算法：
 * 1. 走位意图来源 resolveScheduleIntent(host, projection, options)：
 *    - 显式 options（moverId + from/toward 或 walkDuration）→ source 'explicit-options'；
 *    - 宿主上已存在的 keyed approach walk 节点（walkRole/walkConvergeId/walkIdemKey，
 *      由 W8-7 TimelineTransaction 写入）→ 从走位节点恢复 mover 与原始起点，
 *      目标点由目标成员当前位置解析 → source 'persisted-walk-node'；
 *    - 组内恰好 2 位成员（沿用既有调度约定 memberIds[0]=mover、另一成员=target），
 *      位置由 resolveMemberPositions（_trackPosAt / 轨道 position）解析 →
 *      source 'group-member-order'，附 warning；
 *    - 其余（组窗口/成员/位置不可解析、多个 approach walk、成员数≠2）一律拒绝，不猜。
 *    非显式来源若两者已在对白目标间距（GAP_TARGET）内 → noWalkNeeded（无需走位）。
 * 2. 自动计划 buildScheduleAutoPlan：复用既有 buildPageScheduleRequest（w8-page-adapter）
 *    组装位置/成员/shotPlan/目标键，再由既有 buildConvergenceSchedule 产出 report；
 *    返回的 report 仍是 voxel.schedule-report/v1，额外挂 targetKey/targetCutId。
 * 3. 真实写回适配器 hostScheduleApplyAdapter(host, report, options)：调用宿主既有
 *    host.applyScheduleTransaction（W8-7 TimelineTransaction：ripple 闭包平移 + keyed walk
 *    幂等写入 + 位置迁移 + 校验 + undo/redo 栈），独立强制 ripple 确认屏障，不绕过事务内核。
 *
 * 本模块只产出意图/报告/适配器，不直接改 host；提交仍走阶段会话或调用方显式调用适配器。
 */

import {
  SCHEDULE_REPORT_SCHEMA,
} from './convergence-schedule.mjs?v=202612292140';
import {
  buildPageScheduleRequest,
  resolveMemberPositions,
  isMoveAction,
} from './w8-page-adapter.mjs?v=202612292140';
import { resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import { NEAR_OTS_WALK } from './combo-spacing.mjs?v=202612292140';

export const SCHEDULE_INTENT_SCHEMA = 'voxel.schedule-intent/v1';
export const SCHEDULE_AUTO_PLAN_SCHEMA = 'voxel.schedule-auto-plan/v1';
export const SCHEDULE_NO_WALK_CODE = 'schedule-no-walk-needed';
export const SCHEDULE_INTENT_UNRESOLVED_CODE = 'schedule-intent-unresolved';
export const SCHEDULE_INTENT_AMBIGUOUS_CODE = 'schedule-intent-ambiguous';

const EPS = 1e-6;
const APPROACH_ROLE = 'approach';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function vec3(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const out = value.slice(0, 3).map(Number);
  return out.every(Number.isFinite) ? out : null;
}

function dist2D(a, b) {
  if (!a || !b) return null;
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function emptyClosure() {
  return {
    nodeIds: [],
    captionIds: [],
    cameraCopyIds: [],
    groupIds: [],
    dependencyEdgeIds: [],
    convergenceIds: [],
  };
}

function synthReport({ convergeId, status, code, cutTime = null, endTime = null }) {
  return {
    schema: SCHEDULE_REPORT_SCHEMA,
    convergeId: convergeId || null,
    status,
    executable: false,
    code: code || status,
    cutTime,
    endTime,
    arrival: null,
    requiredLead: null,
    walkWindow: null,
    moverId: null,
    moverIds: [],
    walkPlan: null,
    conflicts: [],
    ripple: {
      delta: 0,
      earliestFeasibleCutTime: null,
      closure: emptyClosure(),
      closureReasons: {},
      unresolvedDependencies: [],
      affectedSubsequentGroups: [],
      postShiftConflicts: [],
    },
  };
}

function failedIntent(code, reason, base = {}) {
  return { ok: false, schema: SCHEDULE_INTENT_SCHEMA, code, reason, ...base };
}

function groupMembers(host, projection, convergeId) {
  const group = convergeId ? resolveGroupWindow(String(convergeId), projection) : null;
  const members = asArray(group?.metadata?.members).map(String).filter(Boolean);
  return { group, members };
}

/** 扫描宿主上属于该 convergeId 的 keyed approach walk 节点（由 W8-7 事务写入）。 */
function collectApproachWalkNodes(host, convergeId) {
  const found = [];
  for (const track of asArray(host?.tracks)) {
    const trackId = String(track?.id ?? '');
    for (const node of asArray(track?.nodes)) {
      if (!node || typeof node !== 'object') continue;
      const idem = typeof node.walkIdemKey === 'string' ? node.walkIdemKey : '';
      const isWalkRole = node.walkRole === APPROACH_ROLE || Boolean(node.walkConvergeId != null);
      if (!idem && !isWalkRole) continue;
      const keyParts = idem ? idem.split('|') : [];
      const nodeConverge = node.walkConvergeId ?? node.convergeId ?? keyParts[0] ?? null;
      if (String(nodeConverge ?? '') !== String(convergeId)) continue;
      const moverId = String(keyParts[1] || node.characterId || trackId || '').trim();
      if (!moverId) continue;
      found.push({
        nodeId: String(node.id ?? ''),
        moverId,
        trackId,
        time: num(node.time),
        duration: num(node.duration),
        path: Array.isArray(node.path) && node.path.length >= 2 ? node.path : null,
        walkKey: idem || null,
        // 事务幂等目标键（跨 ripple 稳定）：重排时沿用，避免 windowStart 变化导致新 walkKey 重复插入。
        targetKey: node.walkTargetKey || null,
        targetCutId: node.walkTargetCutId || null,
      });
    }
  }
  found.sort((a, b) => String(a.moverId).localeCompare(String(b.moverId)) || String(a.nodeId).localeCompare(String(b.nodeId)));
  return found;
}

/**
 * 解析走位意图。返回：
 * { ok, schema, source, convergeId, members, memberIds, moverId, targetId, from, toward,
 *   walkDuration, positions, distance, cutTime, endTime, noWalkNeeded, warnings, walkNodeId? }
 * 或 { ok:false, code:'schedule-intent-unresolved'|'schedule-intent-ambiguous', reason, ... }
 */
export function resolveScheduleIntent(host, projection, options = {}) {
  // 未显式给 convergeId 时只在「投影里恰好一个带 convergeId 的组」时自动采用；多个组不猜。
  let fallbackConvergeId = null;
  const groupIds = [...new Set(
    asArray(projection?.effective?.groups)
      .map((g) => (g?.convergeId != null ? String(g.convergeId) : ''))
      .filter(Boolean),
  )];
  if (!(options.convergeId || options.group)) {
    if (groupIds.length === 1) fallbackConvergeId = groupIds[0];
  }
  const convergeId = options.convergeId || options.group || fallbackConvergeId || null;
  const base = { schema: SCHEDULE_INTENT_SCHEMA, convergeId: convergeId || null, availableConvergeIds: groupIds };
  if (!convergeId) return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'converge-id-required', base);

  const { group, members: groupMemberList } = groupMembers(host, projection, convergeId);
  const explicitWindow = options.groupWindow && num(options.groupWindow.start) !== null && num(options.groupWindow.end) !== null
    ? options.groupWindow
    : null;
  const cutTime = num(options.cutTime) ?? num(group?.start) ?? num(explicitWindow?.start);
  const endTime = num(options.endTime) ?? num(group?.end) ?? num(explicitWindow?.end);
  if (cutTime === null || endTime === null) {
    return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'group-window-unresolved', { ...base, cutTime, endTime });
  }

  const explicitMembers = asArray(options.memberIds).map(String).filter(Boolean);
  const memberIds = explicitMembers.length ? explicitMembers : groupMemberList;
  if (memberIds.length < 2) {
    return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'group-members-unresolved', {
      ...base, members: memberIds, cutTime, endTime,
    });
  }

  const positions = resolveMemberPositions(host, memberIds, cutTime, {
    positions: options.positions,
    anchorNodes: options.anchorNodes,
  });

  const explicitMover = options.moverId != null && String(options.moverId).trim()
    ? String(options.moverId).trim()
    : null;
  const explicitFrom = vec3(options.from ?? options.fromPosition);
  const explicitToward = vec3(options.toward ?? options.towardPosition);
  const explicitWalkDuration = num(options.walkDuration);

  // 1) 显式 options：moverId 必须由调用方给出
  if (explicitMover) {
    const targetId = options.targetId != null && String(options.targetId).trim()
      ? String(options.targetId).trim()
      : (memberIds.find((id) => id !== explicitMover) || null);
    return {
      ...base,
      ok: true,
      source: 'explicit-options',
      members: memberIds,
      memberIds,
      moverId: explicitMover,
      targetId,
      from: explicitFrom,
      toward: explicitToward,
      walkDuration: explicitWalkDuration,
      positions,
      distance: dist2D(explicitFrom || positions[explicitMover], explicitToward || positions[targetId]),
      cutTime,
      endTime,
      noWalkNeeded: false,
      warnings: [],
    };
  }

  // 2) 宿主上已有的 keyed approach walk 节点（曾执行过 W8-7 调度事务）
  const persisted = collectApproachWalkNodes(host, convergeId);
  const distinctMovers = [...new Set(persisted.map((item) => item.moverId))];
  if (distinctMovers.length > 1) {
    return failedIntent(SCHEDULE_INTENT_AMBIGUOUS_CODE, 'multiple-approach-walks', {
      ...base, members: memberIds, movers: distinctMovers, cutTime, endTime,
    });
  }
  if (distinctMovers.length === 1) {
    const node = persisted[0];
    const moverId = node.moverId;
    if (!memberIds.includes(moverId)) {
      return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'walk-mover-not-in-group-members', {
        ...base, members: memberIds, moverId, cutTime, endTime,
      });
    }
    const targetId = options.targetId != null && String(options.targetId).trim()
      ? String(options.targetId).trim()
      : (memberIds.find((id) => id !== moverId) || null);
    const pathFrom = node.path ? vec3(node.path[0]) : null;
    const from = explicitFrom || pathFrom || positions[moverId] || null;
    const toward = explicitToward || (targetId ? positions[targetId] : null) || null;
    const distance = dist2D(from, toward);
    const walkDuration = explicitWalkDuration != null
      ? explicitWalkDuration
      : (node.path ? null : node.duration);
    // 无几何但有历史 duration：仍可按时长重排；否则位置/起点必须齐全。
    const geometricUsable = Boolean(from && toward && (distance ?? 0) > EPS);
    const durationUsable = walkDuration !== null && walkDuration >= 0;
    if (!geometricUsable && !durationUsable) {
      return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'member-positions-unresolved', {
        ...base, members: memberIds, moverId, targetId, cutTime, endTime,
      });
    }
    const noWalkNeeded = geometricUsable && (distance ?? 0) <= NEAR_OTS_WALK.GAP_TARGET + EPS;
    return {
      ...base,
      ok: true,
      source: 'persisted-walk-node',
      members: memberIds,
      memberIds,
      moverId,
      targetId,
      from,
      toward,
      walkDuration: geometricUsable ? null : walkDuration,
      positions,
      distance,
      cutTime,
      endTime,
      noWalkNeeded,
      walkNodeId: node.nodeId,
      walkKey: node.walkKey,
      persistedTargetKey: node.targetKey,
      persistedTargetCutId: node.targetCutId,
      warnings: [{
        code: 'schedule-intent-from-walk-node',
        message: '走位意图来自宿主已有的 keyed approach walk 节点（W8-7 事务写入）；按其原始起点与目标成员当前位置重排。',
        convergeId,
        moverId,
        walkNodeId: node.nodeId,
      }],
    };
  }

  // 3) 组内成员顺序约定：恰好 2 位成员，memberIds[0] 走向另一位（沿用既有 resolveMoverId 约定）
  if (memberIds.length !== 2) {
    return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'group-member-count-not-two', {
      ...base, members: memberIds, cutTime, endTime,
    });
  }
  if (options.autoMoverFromMemberOrder === false) {
    return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'auto-mover-inference-disabled', {
      ...base, members: memberIds, cutTime, endTime,
    });
  }
  const [first, second] = memberIds;
  const from = explicitFrom || positions[first] || null;
  const toward = explicitToward || positions[second] || null;
  if (!from || !toward) {
    return failedIntent(SCHEDULE_INTENT_UNRESOLVED_CODE, 'member-positions-unresolved', {
      ...base, members: memberIds, cutTime, endTime, resolvedPositions: Object.keys(positions),
    });
  }
  const distance = dist2D(from, toward);
  return {
    ...base,
    ok: true,
    source: 'group-member-order',
    members: memberIds,
    memberIds,
    moverId: first,
    targetId: second,
    from,
    toward,
    walkDuration: explicitWalkDuration,
    positions,
    distance,
    cutTime,
    endTime,
    noWalkNeeded: (distance ?? 0) <= NEAR_OTS_WALK.GAP_TARGET + EPS,
    warnings: [{
      code: 'schedule-mover-inferred-from-member-order',
      message: '无显式 moverId 也无历史走位节点：按组内成员顺序推断 memberIds[0] 走向 memberIds[1]；如需改写请显式提供 moverId/from/toward。',
      convergeId,
      memberIds,
      distance,
    }],
  };
}

/**
 * 自动调度计划：意图解析 → buildPageScheduleRequest（位置/成员/shotPlan/目标键）→ report。
 * 返回 { ok, code, intent, report, targetKey, targetCutId, classification, request }；
 * report 始终是 voxel.schedule-report/v1（意图失败时为 blocked 合成报告，可直接进会话信封）。
 */
export function buildScheduleAutoPlan(host, projection, options = {}) {
  const intent = resolveScheduleIntent(host, projection, options);
  if (!intent.ok) {
    const report = synthReport({
      convergeId: intent.convergeId,
      status: 'blocked',
      code: intent.code,
      cutTime: intent.cutTime ?? null,
      endTime: intent.endTime ?? null,
    });
    report.intent = {
      ok: false,
      code: intent.code,
      reason: intent.reason,
      ...(Array.isArray(intent.availableConvergeIds) ? { availableConvergeIds: intent.availableConvergeIds } : {}),
    };
    return {
      ok: false,
      code: intent.code,
      reason: intent.reason || null,
      intent,
      report,
      targetKey: null,
      targetCutId: null,
      classification: null,
      request: null,
    };
  }
  if (intent.noWalkNeeded) {
    const report = synthReport({
      convergeId: intent.convergeId,
      status: 'ready',
      code: SCHEDULE_NO_WALK_CODE,
      cutTime: intent.cutTime,
      endTime: intent.endTime,
    });
    report.intent = { ok: true, source: intent.source, moverId: intent.moverId, targetId: intent.targetId, distance: intent.distance };
    return {
      ok: true,
      code: SCHEDULE_NO_WALK_CODE,
      reason: null,
      intent,
      report,
      targetKey: null,
      targetCutId: null,
      classification: null,
      request: null,
    };
  }

  const extraScheduleOptions = {};
  if (intent.walkDuration != null) extraScheduleOptions.walkDuration = intent.walkDuration;
  let built;
  try {
    built = buildPageScheduleRequest({
      player: host,
      projection,
      convergeId: intent.convergeId,
      groupWindow: options.groupWindow,
      memberIds: intent.memberIds,
      moverId: intent.moverId,
      targetId: intent.targetId,
      from: intent.from || options.from || options.fromPosition,
      toward: intent.toward || options.toward || options.towardPosition,
      cutTime: intent.cutTime,
      endTime: intent.endTime,
      // 用意图里已解析好的位置（含历史走位原始起点/目标当前位置），避免 page adapter 在迁移后重解出收敛后的位置。
      positions: intent.positions,
      surfaceY: options.surfaceY,
      isMoveType: typeof options.isMoveType === 'function' ? options.isMoveType : isMoveAction,
      recipe: options.recipe || null,
      entrySource: 'playback-stage-auto',
      shotPlan: options.shotPlan || null,
      includeProjectCues: false,
      stepIndex: options.stepIndex ?? 0,
      lane: options.lane ?? 0,
      targetCutId: options.targetCutId || null,
      expectMultiMover: false,
      parallelBatchSupported: false,
      extraScheduleOptions,
    });
  } catch (error) {
    const report = synthReport({
      convergeId: intent.convergeId,
      status: 'blocked',
      code: 'schedule-report-build-failed',
      cutTime: intent.cutTime,
      endTime: intent.endTime,
    });
    return {
      ok: false,
      code: 'schedule-report-build-failed',
      reason: String(error?.message || error),
      intent,
      report,
      targetKey: null,
      targetCutId: null,
      classification: null,
      request: null,
    };
  }
  if (!built?.ok || !built.report) {
    const code = built?.code || built?.report?.code || 'schedule-report-build-failed';
    const report = synthReport({
      convergeId: intent.convergeId,
      status: 'blocked',
      code,
      cutTime: intent.cutTime,
      endTime: intent.endTime,
    });
    return {
      ok: false,
      code,
      reason: null,
      intent,
      report,
      targetKey: null,
      targetCutId: null,
      classification: built?.classification || null,
      request: built || null,
    };
  }

  // 历史 keyed walk 重排：沿用节点上记录的幂等目标键/目标切点，避免 windowStart 变化产生新 walkKey。
  const targetKey = intent.persistedTargetKey || built.targetKey || null;
  const targetCutId = intent.persistedTargetCutId || built.targetCutId || options.targetCutId || null;
  const report = {
    ...built.report,
    targetKey,
    targetCutId,
    targetKeys: built.targetKeys || undefined,
    autoPlanSchema: SCHEDULE_AUTO_PLAN_SCHEMA,
    intentSource: intent.source,
  };
  if (!Array.isArray(report.warnings)) report.warnings = [];
  report.warnings = [...report.warnings, ...asArray(intent.warnings)];

  return {
    ok: true,
    code: built.code || built.classification?.primaryCode || report.code || report.status,
    reason: null,
    intent,
    report,
    targetKey: report.targetKey,
    targetCutId: report.targetCutId,
    classification: built.classification || null,
    request: built,
  };
}

/**
 * 真实写回适配器：签名与阶段会话 options.scheduleApply(host, report, options) 一致。
 * 只调用宿主既有 applyScheduleTransaction（W8-7 TimelineTransaction），不自行改时间线；
 * ripple 确认屏障在这里独立强制一次，避免绕过会话层直接调用适配器时静默 ripple。
 */
export function hostScheduleApplyAdapter(host, report, options = {}) {
  if (!host || typeof host.applyScheduleTransaction !== 'function') {
    return { ok: false, code: 'schedule-host-unsupported' };
  }
  if (!report || report.schema !== SCHEDULE_REPORT_SCHEMA) {
    return { ok: false, code: 'schedule-report-required' };
  }
  if (report.status === 'blocked' || report.status === 'unsupported-shot-count') {
    return { ok: false, code: report.code || 'schedule-blocked', reportStatus: report.status };
  }
  if (report.status === 'need-ripple' && options.allowRipple !== true) {
    return {
      ok: false,
      code: 'ripple-confirmation-required',
      reportOnly: true,
      delta: report.ripple?.delta ?? null,
    };
  }
  if (report.status !== 'ready' && report.status !== 'need-ripple') {
    return { ok: false, code: 'schedule-not-executable', reportStatus: report.status || null };
  }
  const txOptions = {
    allowRipple: options.allowRipple === true,
    targetCutId: options.targetCutId || report.targetCutId || undefined,
    targetKey: options.targetKey || report.targetKey || undefined,
  };
  if (report.targetKeys || options.targetKeys) txOptions.targetKeys = options.targetKeys || report.targetKeys;
  let tx;
  try {
    tx = host.applyScheduleTransaction(report, txOptions);
  } catch (error) {
    return { ok: false, code: 'schedule-apply-threw', message: String(error?.message || error) };
  }
  if (!tx || tx.ok !== true) {
    return { ok: false, code: tx?.code || 'schedule-apply-failed', transaction: tx || null };
  }
  return {
    ok: true,
    applied: true,
    adapter: 'host-schedule-transaction',
    mode: tx.walkMode || null,
    delta: tx.delta ?? report.ripple?.delta ?? 0,
    walkKey: tx.walkKey ?? null,
    walkNodeId: tx.walkNodeId ?? null,
    walkWindow: tx.walkWindow ?? null,
    shiftedCount: Array.isArray(tx.shifted) ? tx.shifted.length : 0,
    migratedNodeIds: tx.migratedNodeIds || [],
    walks: tx.walks || null,
    verification: tx.verification || null,
    receipt: tx,
  };
}