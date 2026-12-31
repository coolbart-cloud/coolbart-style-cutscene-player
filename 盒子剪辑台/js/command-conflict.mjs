/**
 * W11 WP08-C3c：持久命令逆操作的实体级乐观并发检查。
 *
 * W9/W10 各自维护 LIFO，但两个聚合可能引用同一动作/相机/字幕。跨进程 undo/redo 前，
 * 不能盲目用旧 delta 覆盖“命令提交后又被其他事务或外部手改”的当前状态。
 *
 * 这里只比较事务拥有的持久时间字段，不比较 joints/运行时缓存等可由采样重建的字段；
 * 因此它不是完整文档 diff，也不替代 W9/W10 的领域校验。
 */

export const COMMAND_CONFLICT_SCHEMA = 'voxel.command-entity-conflict/v1';

const TIMING_ENTITY_FIELDS = Object.freeze([
  // 稳定身份与轨/角色归属
  'id', 'copyOf', 'sourceNodeId', 'characterId', 'trackId', 'subject', 'subjects',
  // 宏时间线真源
  'type', 'animState', 'time', 'start', 'duration', 'end', 'lane',
  // W9 播放/锁/调度字段
  'playback', 'durationLock', 'timingLockedFields', 'convergeId',
  'manualDuration', 'manualTime',
  // 字幕
  'speaker', 'text',
  // 相机常见调度字段
  'cameraMode', 'target', 'targets', 'zoom', 'fov',
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (key.startsWith('_')) continue;
      const next = canonicalize(value[key]);
      if (next !== undefined) out[key] = next;
    }
    return out;
  }
  if (typeof value === 'number') {
    // 宏/JSON 往返可能有毫秒级浮点噪声；冲突检测不负责 1e-9 级误差。
    return Math.abs(value) < 1e-9 ? 0 : Math.round(value * 1e6) / 1e6;
  }
  return value ?? null;
}

export function timingFingerprint(value, extraFields = []) {
  if (value === null || value === undefined) return null;
  const fields = new Set([...TIMING_ENTITY_FIELDS, ...extraFields]);
  const picked = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(value, field) && value[field] !== undefined) {
      picked[field] = value[field];
    }
  }
  return JSON.stringify(canonicalize(picked));
}

export function fingerprintEqual(a, b) {
  return timingFingerprint(a) === timingFingerprint(b);
}

export function findTrackEntity(host, id) {
  for (const [trackIndex, track] of (host?.tracks || []).entries()) {
    const nodeIndex = (track.nodes || []).findIndex((node) => String(node?.id) === String(id));
    if (nodeIndex >= 0) {
      return {
        trackId: String(track.id ?? trackIndex),
        trackIndex,
        nodeIndex,
        node: track.nodes[nodeIndex],
      };
    }
  }
  return null;
}

export function findFlatEntity(nodes, id, idKeys = ['id', 'copyOf']) {
  const list = Array.isArray(nodes) ? nodes : [];
  const index = list.findIndex((node) => idKeys.some((key) => String(node?.[key]) === String(id)));
  return index >= 0 ? { index, node: list[index] } : null;
}

function expectedSnapshotForDirection(op, direction) {
  // undo(before) 要求当前等于 after；redo(after) 要求当前等于 before。
  return direction === 'before' ? op.after : op.before;
}

function conflictForTrackOp(host, op, direction, entityType) {
  const expected = expectedSnapshotForDirection(op, direction);
  const currentRef = findTrackEntity(host, op.id);

  if (expected === null || expected === undefined) {
    if (!currentRef) return null;
    return {
      schema: COMMAND_CONFLICT_SCHEMA,
      entityType,
      entityId: String(op.id),
      code: 'unexpected-created',
      expected: null,
      actualTrackId: currentRef.trackId,
    };
  }

  if (!expected?.node) return null;
  const expectedFp = timingFingerprint({
    ...expected.node,
    trackId: expected.trackId,
  });

  if (!currentRef) {
    return {
      schema: COMMAND_CONFLICT_SCHEMA,
      entityType,
      entityId: String(op.id),
      code: 'missing',
      expectedTrackId: expected.trackId,
    };
  }

  const actualFp = timingFingerprint({
    ...currentRef.node,
    trackId: currentRef.trackId,
  });
  if (expectedFp === actualFp) return null;

  return {
    schema: COMMAND_CONFLICT_SCHEMA,
    entityType,
    entityId: String(op.id),
    code: 'modified',
    expectedTrackId: expected.trackId,
    actualTrackId: currentRef.trackId,
  };
}

function conflictForFlatOp(collection, op, direction, entityType, idKeys) {
  const expected = expectedSnapshotForDirection(op, direction);
  const currentRef = findFlatEntity(collection, op.id, idKeys);

  if (expected === null || expected === undefined) {
    if (!currentRef) return null;
    return {
      schema: COMMAND_CONFLICT_SCHEMA,
      entityType,
      entityId: String(op.id),
      code: 'unexpected-created',
    };
  }

  if (!expected?.node) return null;
  const expectedFp = timingFingerprint(expected.node);
  if (!currentRef) {
    return {
      schema: COMMAND_CONFLICT_SCHEMA,
      entityType,
      entityId: String(op.id),
      code: 'missing',
    };
  }
  if (expectedFp === timingFingerprint(currentRef.node)) return null;
  return {
    schema: COMMAND_CONFLICT_SCHEMA,
    entityType,
    entityId: String(op.id),
    code: 'modified',
  };
}

/**
 * 检查实体 delta 是否仍可按指定方向应用。
 * 返回 { ok:true } 或 { ok:false, code, conflicts }；不修改 host。
 */
export function checkEntityDelta(host, delta, direction, options = {}) {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'host-required', conflicts: [] };
  }
  if (!delta || typeof delta !== 'object') {
    return { ok: false, code: 'delta-invalid', conflicts: [] };
  }
  if (direction !== 'before' && direction !== 'after') {
    return { ok: false, code: 'delta-direction-invalid', conflicts: [] };
  }

  const conflicts = [];
  const checkTrack = options.trackEntities !== false;
  const checkCameras = options.cameraEntities !== false;
  const checkSubtitles = options.subtitleEntities !== false;
  const checkScalars = options.scalars !== false;

  if (checkTrack) {
    for (const op of delta.actionNodes || []) {
      const conflict = conflictForTrackOp(host, op, direction, options.actionType || 'action');
      if (conflict) conflicts.push(conflict);
    }
  }

  if (checkCameras) {
    for (const op of delta.cameraNodes || []) {
      const conflict = conflictForFlatOp(
        host.cameraTrack?.nodes,
        op,
        direction,
        'camera',
        ['id', 'copyOf'],
      );
      if (conflict) conflicts.push(conflict);
    }
  }

  if (checkSubtitles) {
    for (const op of delta.subtitles || []) {
      const conflict = conflictForFlatOp(host.subtitles, op, direction, 'subtitle', ['id']);
      if (conflict) conflicts.push(conflict);
    }
  }

  if (checkScalars) {
    for (const scalar of options.scalarChanges || []) {
      const change = scalar.change;
      if (!change || change[direction === 'before' ? 'after' : 'before'] === undefined) continue;
      const expectedValue = direction === 'before' ? change.after : change.before;
      let actualValue = scalar.readCurrent?.(host);
      if (scalar.normalize) {
        actualValue = scalar.normalize(actualValue);
      }
      const expectedNormalized = scalar.normalize
        ? scalar.normalize(expectedValue)
        : expectedValue;
      if (timingFingerprint(actualValue) !== timingFingerprint(expectedNormalized)) {
        conflicts.push({
          schema: COMMAND_CONFLICT_SCHEMA,
          entityType: scalar.entityType || 'scalar',
          entityId: scalar.key,
          code: 'modified',
        });
      }
    }
  }

  if (conflicts.length) {
    return {
      ok: false,
      code: options.conflictCode || 'command-delta-conflict',
      conflicts,
    };
  }
  return { ok: true };
}
