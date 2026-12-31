/**
 * timing-state-reducer.mjs — WP15-A 时间操作状态归约器。
 *
 * 目的：规划器内部的“只读预演”与真实 timing 事务对时间字段的迁移规则必须同源。
 * 本模块不碰 DOM、不网络、不读写磁盘；只对传入的普通对象做确定性迁移。
 *
 * state 形如：
 *   {
 *     collections: { track: [], cameraNode: [], subtitle: [], group: [], dependency: [] },
 *     rawNodes: Map<string, object> | Record<string, object>,
 *     cues: Array<{cueId, captionId, start, end}> | Map<string, object>
 *   }
 *
 * 约定：
 *   - applyTimingOperationToDraft 就地修改 state 内对象，调用方应传入工作副本；
 *   - reduceTimingOperation / reduceTimingOperations 先克隆再归约，输入保持不变；
 *   - 不认识的 op 返回 { ok:false, code:'unsupported-operation' }，绝不静默跳过或只改一半。
 */

const EPS = 1e-6;

export function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : n;
}

export function round6(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000000) / 1000000 : n;
}

/** 与真实 shiftTimelineRange 执行器同口径：不低于 0，保留 3 位。 */
export function shiftTimeValue(value, delta) {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return round3(Math.max(0, n + delta));
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function cloneItem(item) {
  if (!item || typeof item !== 'object') return item;
  const out = { ...item };
  if (item.metadata && typeof item.metadata === 'object') out.metadata = { ...item.metadata };
  if (item.playback && typeof item.playback === 'object') out.playback = { ...item.playback };
  return out;
}

function cloneRawNodes(rawNodes) {
  if (rawNodes instanceof Map) {
    return new Map([...rawNodes.entries()].map(([id, node]) => [id, cloneItem(node)]));
  }
  const out = {};
  for (const [id, node] of Object.entries(rawNodes || {})) out[id] = cloneItem(node);
  return out;
}

function cloneCues(cues) {
  if (cues instanceof Map) {
    return new Map([...cues.entries()].map(([id, cue]) => [id, cloneItem(cue)]));
  }
  return (Array.isArray(cues) ? cues : []).map(cloneItem);
}

export function cloneTimingState(state = {}) {
  const c = state.collections || {};
  return {
    collections: {
      track: (c.track || []).map(cloneItem),
      cameraNode: (c.cameraNode || []).map(cloneItem),
      subtitle: (c.subtitle || []).map(cloneItem),
      group: (c.group || []).map(cloneItem),
      dependency: (c.dependency || []).map(cloneItem),
    },
    rawNodes: cloneRawNodes(state.rawNodes),
    cues: cloneCues(state.cues),
  };
}

function getRawNode(rawNodes, id) {
  if (!rawNodes || !id) return null;
  if (rawNodes instanceof Map) return rawNodes.get(String(id)) || null;
  return rawNodes[String(id)] || null;
}

function getCueValues(cues) {
  if (cues instanceof Map) return [...cues.values()];
  return Array.isArray(cues) ? cues : [];
}

function matchId(item, id) {
  if (!item || !id) return false;
  return String(item.sourceNodeId || item.id || '') === String(id);
}

function findInterval(state, targetType, id) {
  const collections = state.collections || {};
  const typeMap = {
    track: ['track'],
    action: ['track'],
    cameraNode: ['cameraNode'],
    camera: ['cameraNode'],
    subtitle: ['subtitle'],
    caption: ['subtitle'],
    group: ['group'],
  };
  const order = typeMap[targetType] || ['track', 'cameraNode', 'subtitle', 'group'];
  for (const type of order) {
    const hit = (collections[type] || []).find((item) => matchId(item, id));
    if (hit) return { interval: hit, type };
  }
  for (const type of ['track', 'cameraNode', 'subtitle', 'group']) {
    if (order.includes(type)) continue;
    const hit = (collections[type] || []).find((item) => matchId(item, id));
    if (hit) return { interval: hit, type };
  }
  return { interval: null, type: null };
}

function intervalEnd(item) {
  if (!item || typeof item !== 'object') return null;
  const start = finiteNumber(item.start);
  const explicitEnd = finiteNumber(item.end);
  if (start !== null && explicitEnd !== null) return explicitEnd;
  const duration = finiteNumber(item.duration);
  if (start !== null && duration !== null) return start + duration;
  return explicitEnd;
}

function setDuration(item, duration) {
  if (!item || typeof item !== 'object' || !Number.isFinite(duration)) return;
  item.duration = round3(duration);
  const start = finiteNumber(item.start);
  if (start !== null && finiteNumber(item.end) !== null) {
    item.end = round3(start + duration);
  }
}

function shiftItem(item, delta) {
  if (!item || typeof item !== 'object' || !Number.isFinite(delta) || Math.abs(delta) <= EPS) return;
  const start = finiteNumber(item.start ?? item.time);
  if (start !== null) {
    const next = shiftTimeValue(start, delta);
    if ('start' in item || !('time' in item)) item.start = next;
    if ('time' in item) item.time = next;
  }
  const end = finiteNumber(item.end);
  if (end !== null) item.end = shiftTimeValue(end, delta);
}

function shiftCues(state, captionIds, delta) {
  const ids = new Set((captionIds || []).map(String));
  if (!ids.size) return;
  for (const cue of getCueValues(state.cues)) {
    if (!cue) continue;
    const cueId = String(cue.captionId || cue.cueId || '');
    if (!ids.has(cueId) && !ids.has(String(cue.cueId || ''))) continue;
    const start = finiteNumber(cue.start);
    const end = finiteNumber(cue.end);
    if (start !== null) cue.start = shiftTimeValue(start, delta);
    if (end !== null) cue.end = shiftTimeValue(end, delta);
  }
}

function applyDurationOp(state, op, args, id) {
  const found = findInterval(state, op.target?.type, id);
  const raw = getRawNode(state.rawNodes, id);
  if (!found.interval && !raw) return { ok: false, code: 'target-node-not-found', targetId: id };
  const duration = finiteNumber(args.duration);
  if (duration !== null) {
    const rounded = round3(duration);
    if (found.interval) setDuration(found.interval, rounded);
    if (raw && typeof raw === 'object') raw.duration = rounded;
  }
  if (raw && typeof raw === 'object' && args.playback && typeof args.playback === 'object') {
    raw.playback = { ...args.playback };
  }
  if (found.interval && args.playback && typeof args.playback === 'object') {
    found.interval.playback = { ...args.playback };
  }
  return { ok: true, changed: true };
}

function applyShiftOp(state, args) {
  const delta = round3(Number(args.delta));
  if (!Number.isFinite(delta) || Math.abs(delta) < EPS) return { ok: true, changed: false };
  const closure = args.closure || {};
  const idLists = [
    [closure.nodeIds, 'track'],
    [closure.cameraCopyIds, 'cameraNode'],
    [closure.transitionIds, 'transition'],
    [closure.captionIds, 'subtitle'],
    [closure.groupIds, 'group'],
  ];
  const rangeStart = finiteNumber(args.closure && args.rangeStart);
  for (const [ids, type] of idLists) {
    for (const rawId of ids || []) {
      const found = findInterval(state, type, String(rawId));
      const item = found.interval;
      const raw = getRawNode(state.rawNodes, String(rawId));
      // 镜头作者节点可能与有效切点同刻但不是 tie-break 胜者（投影 effective 里没有它）；
      // 此时仍须平移 raw 节点，才能和真实执行器 host.cameraTrack 的闭包一致。
      const start = finiteNumber(item?.start ?? item?.time ?? raw?.time);
      if (rangeStart !== null && (start === null || start < rangeStart - EPS)) continue;
      if (item) shiftItem(item, delta);
      if (raw && typeof raw === 'object') {
        const rawTime = finiteNumber(raw.time);
        if (rawTime !== null) raw.time = shiftTimeValue(rawTime, delta);
      }
    }
  }
  if (args.shotExtension?.nodeId) {
    const found = findInterval(state, 'cameraNode', String(args.shotExtension.nodeId));
    const toDuration = finiteNumber(args.shotExtension.toDuration);
    if (found.interval && toDuration !== null) setDuration(found.interval, toDuration);
    const raw = getRawNode(state.rawNodes, String(args.shotExtension.nodeId));
    if (raw && typeof raw === 'object' && toDuration !== null) raw.duration = round3(toDuration);
  }
  shiftCues(state, closure.captionIds, delta);
  if (args.groupExtension?.nodeId) {
    const found = findInterval(state, 'group', String(args.groupExtension.nodeId));
    const toEnd = finiteNumber(args.groupExtension.toEnd);
    if (found.interval && toEnd !== null) {
      found.interval.end = round3(toEnd);
      const start = finiteNumber(found.interval.start);
      if (start !== null) found.interval.duration = round3(toEnd - start);
    } else if (found.interval && Number.isFinite(args.groupExtension.duration)) {
      setDuration(found.interval, args.groupExtension.duration);
    }
    const raw = getRawNode(state.rawNodes, String(args.groupExtension.nodeId));
    if (raw && typeof raw === 'object' && Number.isFinite(args.groupExtension.duration)) {
      raw.duration = round3(args.groupExtension.duration);
    }
  }
  return { ok: true, changed: true };
}

function applySubtitleAlign(state, args, id) {
  const found = findInterval(state, 'subtitle', id);
  const start = finiteNumber(args.start);
  const end = finiteNumber(args.end);
  if (found.interval) {
    if (start !== null) {
      found.interval.start = round3(start);
      if ('time' in found.interval) found.interval.time = round3(start);
    }
    if (end !== null) {
      found.interval.end = round3(end);
      if (start !== null) found.interval.duration = round3(end - start);
    } else if (Number.isFinite(args.duration)) {
      setDuration(found.interval, args.duration);
    }
  }
  for (const cue of getCueValues(state.cues)) {
    if (!cue) continue;
    if (String(cue.captionId || '') !== String(id) && String(cue.cueId || '') !== String(id)) continue;
    if (start !== null) cue.start = round3(start);
    if (end !== null) cue.end = round3(end);
  }
  const raw = getRawNode(state.rawNodes, id);
  if (raw && typeof raw === 'object') {
    if (start !== null) raw.time = round3(start);
    if (end !== null && start !== null) raw.duration = round3(end - start);
    else if (Number.isFinite(args.duration)) raw.duration = round3(args.duration);
  }
  return { ok: true, changed: true };
}

/**
 * 对一个已准备好的工作副本就地应用单个 timing 操作。
 * 不负责授权、锁、历史与回滚；这些由真实事务层负责。
 */
export function applyTimingOperationToDraft(state, op) {
  const operation = op || {};
  const args = operation.args || {};
  const id = operation.target?.id ? String(operation.target.id) : null;
  switch (operation.op) {
    case 'timing.setNodeDuration':
      return id ? applyDurationOp(state, operation, args, id) : { ok: false, code: 'target-id-required' };
    case 'timing.setPlaybackPolicy':
    case 'timing.holdNodeTail':
      return id ? applyDurationOp(state, operation, args, id) : { ok: false, code: 'target-id-required' };
    case 'timing.alignSubtitleRange':
      return id ? applySubtitleAlign(state, args, id) : { ok: false, code: 'target-id-required' };
    case 'timing.shiftTimelineRange':
      return applyShiftOp(state, args);
    default:
      return { ok: false, code: 'unsupported-operation', op: operation.op || null };
  }
}

/** 不可变归约：返回新 state，不修改入参。 */
export function reduceTimingOperation(state, op) {
  const next = cloneTimingState(state);
  const result = applyTimingOperationToDraft(next, op);
  return { ...result, state: next };
}

export function reduceTimingOperations(state, operations = []) {
  const next = cloneTimingState(state);
  const results = [];
  for (const op of operations || []) {
    const result = applyTimingOperationToDraft(next, op);
    results.push({ op: op?.op || null, ...result });
  }
  return { ok: results.every((item) => item.ok !== false), state: next, results };
}

/** 测试/诊断用：提取稳定排序的时间快照。 */
export function snapshotTimingState(state) {
  const collections = state?.collections || {};
  const list = (type) => (collections[type] || [])
    .map((item) => ({
      id: String(item.sourceNodeId || item.id || ''),
      start: finiteNumber(item.start ?? item.time),
      end: intervalEnd(item),
      duration: finiteNumber(item.duration),
    }))
    .filter((item) => item.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    track: list('track'),
    cameraNode: list('cameraNode'),
    subtitle: list('subtitle'),
    group: list('group'),
    cues: getCueValues(state?.cues).map((cue) => ({
      cueId: String(cue.cueId || cue.captionId || ''),
      start: finiteNumber(cue.start),
      end: finiteNumber(cue.end),
    })).sort((a, b) => a.cueId.localeCompare(b.cueId)),
  };
}