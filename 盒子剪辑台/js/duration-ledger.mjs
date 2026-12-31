/**
 * WP19-1：播放态卡片时长影响账本（只读）。
 *
 * 目标不是再算一遍 timing，而是把“这张卡的哪个时长被谁改变”显式归类：
 * - own：节点自身 duration/宏 dur/面板卡宽；
 * - effective：投影后的实际覆盖（硬切、组窗、字幕、尾帧）；
 * - planned：本次 plan 准备写入的操作；
 * - shift-only：只后移起点/下游，不改变本卡长度；
 * - blocked：合同不允许自动写，需要策略、调度或人工选择。
 *
 * 浏览器 W9、CLI describe、证据输出可共用同一结构；本模块不修改节点。
 */

import { getActionDurationContract } from './duration-contract.mjs?v=202612292140';

export const DURATION_LEDGER_SCHEMA = 'voxel.wp19-duration-ledger/v1';

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function intervalId(item) {
  return String(item?.sourceNodeId || item?.nodeId || item?.id || '');
}

/** 将 timeline-projection 的 effective 分组区间按稳定节点 id 建索引。 */
export function projectionIntervalMap(projection = {}) {
  const effective = projection?.effective || {};
  const groups = Array.isArray(projection)
    ? { all: projection }
    : {
        tracks: effective.tracks,
        cuts: effective.cuts,
        groups: effective.groups,
        captions: effective.captions,
        transitions: effective.transitions,
      };
  const map = new Map();
  for (const list of Object.values(groups)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const id = intervalId(item);
      if (id) map.set(id, item);
    }
  }
  return map;
}

function indexIntervals(intervals = []) {
  return projectionIntervalMap({ effective: { all: intervals } });
}

function mutationClassFor({ kind, contract, plannedOps, blockedConflicts }) {
  if (blockedConflicts.length) return 'blocked';
  if (!plannedOps.length) return 'none';
  if (kind === 'subtitle') return 'subtitle-align';
  // WP19-6：ripple 的三类影响分开记账：前镜自身时长延长 / 组窗延长 / 仅位置后移。
  if (plannedOps.some((op) => op.op === 'ripple.shotExtension')) return 'camera-shot-extension';
  if (plannedOps.some((op) => op.op === 'ripple.groupExtension')) return 'group-window-extension';
  if (plannedOps.some((op) => op.op === 'timing.shiftTimelineRange')) return 'ripple-shift';
  if (plannedOps.some((op) => op.op === 'timing.holdNodeTail')) return 'hold-tail-window';
  if (plannedOps.some((op) => op.op === 'timing.setPlaybackPolicy')) return 'playback-policy-window';
  if (plannedOps.some((op) => op.op === 'timing.setNodeDuration')) {
    return contract?.keyed ? 'unsafe-direct-duration-write' : 'own-duration-write';
  }
  if (plannedOps.some((op) => String(op.op || '').startsWith('coverage.'))) return 'coverage-boundary-write';
  if (plannedOps.some((op) => String(op.op || '').startsWith('schedule.'))) return 'schedule-walk-write';
  return 'other-write';
}

// WP19-6：ripple 的全局 shift op 的 target 是 timeline-range；把 closure / shotExtension /
// groupExtension 的语义投影到具体成员 item，避免账本只剩“计划 1 项”看不出谁后移、谁被延长。
function rippleDerivedOpsForItem(id, operations = []) {
  const out = [];
  for (const op of operations) {
    if (op?.op !== 'timing.shiftTimelineRange') continue;
    const args = op.args || {};
    const closure = args.closure || {};
    const lists = [
      closure.nodeIds,
      closure.cameraCopyIds,
      closure.captionIds,
      closure.groupIds,
      closure.transitionIds,
    ];
    if (lists.some((list) => Array.isArray(list) && list.map(String).includes(id))) {
      out.push({
        op: 'timing.shiftTimelineRange',
        delta: num(args.delta),
        duration: null,
        requiresConfirmation: op.requiresConfirmation === true,
        idempotencyKey: op.idempotencyKey || null,
      });
    }
    const shot = args.shotExtension;
    if (shot && String(shot.nodeId || '') === id) {
      out.push({
        op: 'ripple.shotExtension',
        delta: num(shot.toDuration) !== null && num(shot.fromDuration) !== null
          ? Number((num(shot.toDuration) - num(shot.fromDuration)).toFixed(6))
          : null,
        duration: num(shot.toDuration),
        requiresConfirmation: op.requiresConfirmation === true,
        idempotencyKey: op.idempotencyKey || null,
      });
    }
    const group = args.groupExtension;
    if (group && String(group.nodeId || '') === id) {
      out.push({
        op: 'ripple.groupExtension',
        delta: num(group.toEnd) !== null && num(group.fromEnd) !== null
          ? Number((num(group.toEnd) - num(group.fromEnd)).toFixed(6))
          : null,
        duration: num(group.duration),
        requiresConfirmation: op.requiresConfirmation === true,
        idempotencyKey: op.idempotencyKey || null,
      });
    }
  }
  return out;
}

/**
 * @param {object} input
 * @param {Array} [input.nodes] 原始节点（可带 __collection）
 * @param {Array|object} [input.intervals] 投影区间数组，或按 track/captions/cuts/groups 分组
 * @param {Array} [input.operations] timing plan operations
 * @param {Array} [input.conflicts] timing plan conflicts
 */
export function buildDurationLedger(input = {}) {
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const operations = Array.isArray(input.operations) ? input.operations : [];
  const conflicts = Array.isArray(input.conflicts) ? input.conflicts : [];

  const intervalMap = Array.isArray(input.intervals)
    ? indexIntervals(input.intervals)
    : projectionIntervalMap({ effective: input.intervals || {} });

  const items = nodes.map((node) => {
    const id = String(node.id ?? node.nodeId ?? '');
    const kind = node.__collection
      || (node.speaker != null || ('text' in node && ('cueId' in node || 'sourceCueIds' in node)) ? 'subtitle' : 'track');
    const type = String(node.type || node.action || (kind === 'subtitle' ? 'subtitle' : ''));
    const projected = intervalMap.get(id) || null;
    const contract = kind === 'track' && type
      ? getActionDurationContract(type, node)
      : null;

    const plannedOps = [
      ...operations.filter((op) => String(op?.target?.id ?? '') === id),
      ...rippleDerivedOpsForItem(id, operations),
    ];
    const blockedConflicts = conflicts.filter((c) => Array.isArray(c?.targetIds) && c.targetIds.includes(id));
    const ownDuration = num(node.duration);
    const effectiveDuration = num(projected?.duration)
      ?? (projected?.end != null && projected?.start != null
        ? num(projected.end) - num(projected.start)
        : null);

    return {
      id,
      kind,
      type,
      start: num(node.time ?? projected?.start),
      ownDuration,
      effectiveDuration,
      durationSource: projected?.durationSource || node.durationSource || null,
      durationRole: contract?.durationRole
        || (kind === 'subtitle' ? 'subtitle-display-window' : projected?.durationRole || null),
      autoNormalize: contract?.dialogueCarrierAutoNormalize ?? null,
      mutationClass: mutationClassFor({ kind, contract, plannedOps, blockedConflicts }),
      plannedOperations: plannedOps.map((op) => ({
        op: op.op,
        delta: num(op.args?.delta),
        duration: num(op.args?.duration),
        requiresConfirmation: op.requiresConfirmation === true,
        idempotencyKey: op.idempotencyKey || null,
      })),
      conflicts: blockedConflicts.map((c) => ({ code: c.code, message: c.message || null })),
    };
  });

  const summary = items.reduce((acc, item) => {
    acc.total += 1;
    acc[item.mutationClass] = (acc[item.mutationClass] || 0) + 1;
    if (item.ownDuration !== null && item.effectiveDuration !== null
      && Math.abs(item.ownDuration - item.effectiveDuration) > 1e-3) {
      acc.ownEffectiveDiffer += 1;
    }
    if (item.plannedOperations.some((op) => op.requiresConfirmation)) {
      acc.requiresConfirmationItemCount += 1;
    }
    if (item.conflicts.length) acc.blockedItemCount += 1;
    if (item.mutationClass === 'own-duration-write') acc.ownDurationWriteCount += 1;
    if (item.mutationClass === 'hold-tail-window') acc.holdTailCount += 1;
    if (item.mutationClass === 'playback-policy-window') acc.playbackPolicyCount += 1;
    if (item.mutationClass === 'subtitle-align') acc.subtitleAlignCount += 1;
    return acc;
  }, {
    total: 0,
    ownEffectiveDiffer: 0,
    requiresConfirmationItemCount: 0,
    blockedItemCount: 0,
    ownDurationWriteCount: 0,
    holdTailCount: 0,
    playbackPolicyCount: 0,
    subtitleAlignCount: 0,
  });

  summary.plannedOperationCount = operations.length;
  summary.requiresConfirmationOperationCount = operations
    .filter((op) => op?.requiresConfirmation === true).length;
  summary.rippleOperationCount = operations
    .filter((op) => op?.op === 'timing.shiftTimelineRange').length;
  // WP19-6：按“受影响卡片张数”补充联动/延长计数，和上面的操作数区分。
  summary.rippleShiftItemCount = summary['ripple-shift'] || 0;
  summary.cameraShotExtensionCount = summary['camera-shot-extension'] || 0;
  summary.groupWindowExtensionCount = summary['group-window-extension'] || 0;
  summary.coverageBoundaryWriteCount = summary['coverage-boundary-write'] || 0;
  summary.scheduleWalkWriteCount = summary['schedule-walk-write'] || 0;

  return {
    schema: DURATION_LEDGER_SCHEMA,
    summary,
    items,
  };
}

function ledgerFromTimingPlan(timingPlan) {
  const ledger = timingPlan?.durationLedger;
  return ledger && ledger.schema === DURATION_LEDGER_SCHEMA ? ledger : null;
}

/**
 * 从自动适配计划、阶段 envelope 或分组结果中取出主时长账本。
 * 全局时间线只有一份；旧分组路径可能在每个 scope 内嵌 timingPlan，
 * 这里选择计划操作最多的一份，避免 UI/CLI 各自探索嵌套结构。
 */
export function extractDurationLedger(plan) {
  if (!plan || typeof plan !== 'object') return null;
  if (plan.schema === DURATION_LEDGER_SCHEMA) return plan;

  const direct = ledgerFromTimingPlan(plan)
    || (plan.durationLedger?.schema === DURATION_LEDGER_SCHEMA ? plan.durationLedger : null);
  if (direct) return direct;

  const nested = [
    plan.timingPlan,
    ...(Array.isArray(plan.groups) ? plan.groups.map((group) => group?.timingPlan) : []),
    ...(Array.isArray(plan.groupResults) ? plan.groupResults.map((group) => group?.timingPlan) : []),
  ];
  const ledgers = nested.map(ledgerFromTimingPlan).filter(Boolean);
  if (!ledgers.length) return null;
  if (ledgers.length === 1) return ledgers[0];
  return ledgers.reduce((best, current) => (
    (current.summary?.plannedOperationCount || 0) > (best.summary?.plannedOperationCount || 0)
      ? current
      : best
  ), ledgers[0]);
}

/**
 * WP19-7：W9 面板手动应用成功后，把“已确认并写入的操作”从待确认账本投影为已应用账本。
 *
 * 这里不重新规划时长，只按稳定幂等键筛选本次实际提交的操作，并清除确认标记；
 * 未选中的操作不冒充已应用。operationKeys 无法提供时（旧宿主批次）才回退为整份计划。
 */
export function projectAppliedDurationLedger(ledger, options = {}) {
  if (!ledger || ledger.schema !== DURATION_LEDGER_SCHEMA) return null;
  const requestedKeys = Array.isArray(options.operationKeys)
    ? options.operationKeys.map((key) => String(key || '')).filter(Boolean)
    : [];
  const keySet = requestedKeys.length ? new Set(requestedKeys) : null;
  const selectedOperations = Array.isArray(options.operations) ? options.operations : [];
  const hasSelection = keySet !== null || selectedOperations.length > 0;

  const closeNumber = (a, b) => a !== null && b !== null && Math.abs(a - b) < 1e-6;
  const samePlannedOperation = (item, ledgerOp, selectedOp) => {
    if (!selectedOp || selectedOp.op !== ledgerOp.op) return false;
    if (ledgerOp.idempotencyKey && selectedOp.idempotencyKey
      && String(ledgerOp.idempotencyKey) === String(selectedOp.idempotencyKey)) {
      return true;
    }
    const targetId = String(selectedOp.target?.id || '');
    if (targetId && targetId !== 'timeline-range' && targetId !== String(item.id)) return false;
    const ledgerDuration = num(ledgerOp.duration);
    const selectedDuration = num(selectedOp.args?.duration);
    if (ledgerDuration !== null || selectedDuration !== null) {
      return closeNumber(ledgerDuration, selectedDuration);
    }
    const ledgerDelta = num(ledgerOp.delta);
    const selectedDelta = num(selectedOp.args?.delta);
    if (ledgerDelta !== null || selectedDelta !== null) {
      return closeNumber(ledgerDelta, selectedDelta);
    }
    return true;
  };

  const items = [];
  const retainedMappedOperations = [];
  for (const item of Array.isArray(ledger.items) ? ledger.items : []) {
    const plannedOperations = (Array.isArray(item.plannedOperations) ? item.plannedOperations : [])
      .filter((op) => {
        if (!hasSelection) return true;
        if (keySet && op.idempotencyKey && keySet.has(String(op.idempotencyKey))) return true;
        return selectedOperations.some((selectedOp) => samePlannedOperation(item, op, selectedOp));
      })
      .map((op) => ({ ...op, requiresConfirmation: false }));
    if (!plannedOperations.length) continue;
    retainedMappedOperations.push(...plannedOperations);
    items.push({ ...item, plannedOperations });
  }

  // 全局 ripple 操作的 target 是 timeline-range，不会挂到某个节点 item；
  // 有真实宿主批次操作时以该批次为汇总真源，避免漏掉联动后移计数。
  const summaryOperations = selectedOperations.length
    ? selectedOperations.map((op) => ({
      op: op?.op,
      duration: num(op?.args?.duration),
      delta: num(op?.args?.delta),
      requiresConfirmation: false,
      idempotencyKey: op?.idempotencyKey || null,
    }))
    : retainedMappedOperations;
  const countOp = (predicate) => summaryOperations.filter(predicate).length;
  const countItems = (mutationClass) => items.filter((item) => item.mutationClass === mutationClass).length;
  const uniqueOpCount = (name) => {
    const keys = new Set(summaryOperations
      .filter((op) => op.op === name)
      .map((op) => String(op.idempotencyKey || ''))
      .filter(Boolean));
    return keys.size || countOp((op) => op.op === name);
  };
  const summary = {
    total: items.length,
    ownEffectiveDiffer: 0,
    requiresConfirmationItemCount: 0,
    blockedItemCount: 0,
    ownDurationWriteCount: countOp((op) => op.op === 'timing.setNodeDuration'),
    holdTailCount: countOp((op) => op.op === 'timing.holdNodeTail'),
    playbackPolicyCount: countOp((op) => op.op === 'timing.setPlaybackPolicy'),
    subtitleAlignCount: countOp((op) => op.op === 'timing.alignSubtitleRange'),
    rippleShiftItemCount: countItems('ripple-shift'),
    cameraShotExtensionCount: countItems('camera-shot-extension'),
    groupWindowExtensionCount: countItems('group-window-extension'),
    coverageBoundaryWriteCount: countItems('coverage-boundary-write'),
    scheduleWalkWriteCount: countItems('schedule-walk-write'),
    plannedOperationCount: summaryOperations.length,
    requiresConfirmationOperationCount: 0,
    rippleOperationCount: uniqueOpCount('timing.shiftTimelineRange'),
  };

  return {
    ...ledger,
    items,
    summary,
    phase: 'applied',
    applied: true,
    aggregateUndone: false,
    appliedSource: options.appliedSource || 'manual-w9-panel',
    batchKey: options.batchKey || null,
  };
}

function summarizeLedgerItems(items = []) {
  const summary = items.reduce((acc, item) => {
    acc.total += 1;
    acc[item.mutationClass] = (acc[item.mutationClass] || 0) + 1;
    if (item.ownDuration !== null && item.ownDuration !== undefined
      && item.effectiveDuration !== null && item.effectiveDuration !== undefined
      && Math.abs(Number(item.ownDuration) - Number(item.effectiveDuration)) > 1e-3) {
      acc.ownEffectiveDiffer += 1;
    }
    if ((item.plannedOperations || []).some((op) => op.requiresConfirmation === true)) {
      acc.requiresConfirmationItemCount += 1;
    }
    if ((item.conflicts || []).length) acc.blockedItemCount += 1;
    return acc;
  }, {
    total: 0,
    ownEffectiveDiffer: 0,
    requiresConfirmationItemCount: 0,
    blockedItemCount: 0,
  });
  const countItems = (cls) => items.filter((item) => item.mutationClass === cls).length;
  const allOps = items.flatMap((item) => item.plannedOperations || []);
  const uniqueOpKeys = (name) => new Set(allOps
    .filter((op) => op.op === name)
    .map((op) => String(op.idempotencyKey || ''))
    .filter(Boolean)).size;
  summary.ownDurationWriteCount = countItems('own-duration-write');
  summary.holdTailCount = countItems('hold-tail-window');
  summary.playbackPolicyCount = countItems('playback-policy-window');
  summary.subtitleAlignCount = countItems('subtitle-align');
  summary.rippleShiftItemCount = countItems('ripple-shift');
  summary.cameraShotExtensionCount = countItems('camera-shot-extension');
  summary.groupWindowExtensionCount = countItems('group-window-extension');
  summary.coverageBoundaryWriteCount = countItems('coverage-boundary-write');
  summary.scheduleWalkWriteCount = countItems('schedule-walk-write');
  summary.plannedOperationCount = allOps.length;
  summary.requiresConfirmationOperationCount = allOps
    .filter((op) => op.requiresConfirmation === true).length;
  summary.rippleOperationCount = uniqueOpKeys('timing.shiftTimelineRange');
  return summary;
}

function findHostEventNode(host, id) {
  if (!host || !id) return null;
  const key = String(id);
  for (const track of host.tracks || []) {
    for (const node of track.nodes || []) {
      if (String(node?.id ?? '') === key) return { node, kind: 'track', type: node?.type || '' };
    }
  }
  for (const node of host.cameraTrack?.nodes || host.cameraNodes || []) {
    if (String(node?.id ?? '') === key) return { node, kind: 'cameraNode', type: node?.type || 'cut' };
  }
  return null;
}

/**
 * WP19-6：把一轮自动适配中 coverage / schedule 真实提交的相机与走位写入并进同一份账本。
 * 只读 host 最终节点与批次 receipt；不重算时长、不把未提交计划混进已应用账本。
 */
export function mergeAdaptationDurationLedger(options = {}) {
  const base = options.ledger && options.ledger.schema === DURATION_LEDGER_SCHEMA
    ? options.ledger
    : null;
  const items = (base?.items || []).map((item) => ({
    ...item,
    plannedOperations: (item.plannedOperations || []).map((op) => ({ ...op })),
    conflicts: (item.conflicts || []).map((conflict) => ({ ...conflict })),
  }));
  const host = options.host || null;
  const ensureItem = ({ id, node, kind, type, writer, op, duration, delta = null, created = null }) => {
    if (!id) return;
    let item = items.find((entry) => String(entry.id) === String(id));
    const contract = kind === 'track' && type ? getActionDurationContract(type, node || {}) : null;
    if (!item) {
      item = {
        id: String(id),
        kind,
        type: type || '',
        start: num(node?.time ?? op?.args?.at ?? op?.args?.start),
        ownDuration: num(node?.duration ?? duration),
        effectiveDuration: num(node?.duration ?? duration),
        durationSource: node?.durationSource || (kind === 'cameraNode' ? 'coverage-camera-duration' : 'schedule-walk-duration'),
        durationRole: kind === 'cameraNode'
          ? 'camera-coverage-boundary'
          : (contract?.durationRole || (type === 'walk' ? 'locomotion-path-window' : null)),
        autoNormalize: contract?.dialogueCarrierAutoNormalize ?? null,
        mutationClass: kind === 'cameraNode' ? 'coverage-boundary-write' : (String(writer || '').startsWith('schedule.') ? 'schedule-walk-write' : 'other-write'),
        plannedOperations: [],
        conflicts: [],
        writer: writer || op?.op || null,
        created: created === true,
      };
      items.push(item);
    }
    const key = op?.idempotencyKey || null;
    const exists = item.plannedOperations.some((entry) => entry.op === (writer || op?.op)
      && String(entry.idempotencyKey || '') === String(key || ''));
    if (!exists) {
      item.plannedOperations.push({
        op: writer || op?.op || 'unknown',
        delta: num(delta),
        duration: num(duration ?? node?.duration),
        requiresConfirmation: false,
        idempotencyKey: key,
      });
    }
  };

  for (const executed of options.coverageExecuted || []) {
    const op = executed?.op;
    if (!String(op || '').startsWith('coverage.')) continue;
    const nodeId = executed.nodeId
      || executed.createdNodeId
      || (op === 'coverage.retireCameraShot' ? executed.args?.existingCameraId : null)
      || executed.args?.existingCameraId
      || null;
    const found = findHostEventNode(host, nodeId);
    // WP19-7：retire 的相机已从宿主移除，仍用执行前快照保留其原始起止信息与下线操作。
    const retiredBefore = op === 'coverage.retireCameraShot' ? executed.before || null : null;
    ensureItem({
      id: nodeId,
      node: found?.node || (retiredBefore
        ? { time: retiredBefore.time, duration: retiredBefore.duration, durationSource: 'coverage-camera-duration' }
        : null),
      kind: 'cameraNode',
      type: found?.type || retiredBefore?.type || 'cut',
      writer: op,
      op: executed,
      duration: executed.after?.duration ?? executed.args?.duration ?? retiredBefore?.duration,
      delta: null,
      created: executed.created === true && op !== 'coverage.retireCameraShot',
    });
  }

  for (const write of options.scheduleWrites || []) {
    const found = findHostEventNode(host, write.nodeId);
    ensureItem({
      id: write.nodeId,
      node: found?.node || null,
      kind: 'track',
      type: found?.type || 'walk',
      writer: write.op || 'schedule.walk-create',
      op: write,
      duration: write.duration ?? found?.node?.duration,
      delta: write.delta ?? null,
      created: write.created !== false,
    });
  }

  if (!items.length) return base;
  return {
    schema: DURATION_LEDGER_SCHEMA,
    ...(base || {}),
    items,
    summary: summarizeLedgerItems(items),
  };
}
