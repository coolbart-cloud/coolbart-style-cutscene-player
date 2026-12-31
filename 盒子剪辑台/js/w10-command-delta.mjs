/**
 * W11 WP08-C3：W10 聚合的实体级增量逆操作。
 *
 * 旧内存历史保存完整 tracks/combat/cameraTrack 快照，适合进程内 LIFO，但不适合直接
 * 写入工程。这里只抽取一次 W10 事务实际改动的动作节点、相机节点、相机轨元数据和
 * W10 sidecar；跨进程 undo/redo 按 id 做 upsert/remove。
 *
 * 约束：调用顺序仍是 W10 自己的 LIFO。若之后有其他聚合（W9/宏重建/外部手改）改了
 * 同一节点，必须由后续统一事务日志做冲突检测，不能把本模块当成跨聚合合并器。
 */

import { W10_COMBAT_SCHEMA, normalizeCombatState } from './combat-interaction.mjs?v=202612292140';
import { checkEntityDelta } from './command-conflict.mjs?v=202612292140';

export const W10_ENTITY_DELTA_SCHEMA = 'voxel.w10-entity-delta/v1';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function stableJson(value) {
  if (value === undefined) return undefined;
  return JSON.stringify(value);
}

function actionNodeMap(state) {
  const map = new Map();
  for (const [trackIndex, track] of (state?.tracks || []).entries()) {
    const trackId = String(track?.id ?? trackIndex);
    for (const [nodeIndex, node] of (track.nodes || []).entries()) {
      if (!node || node.id == null) continue;
      map.set(String(node.id), {
        trackId,
        index: nodeIndex,
        node: clone(node),
      });
    }
  }
  return map;
}

function cameraNodeMap(state) {
  const map = new Map();
  const nodes = state?.cameraTrack?.nodes || [];
  nodes.forEach((node, index) => {
    if (!node || (node.id == null && node.copyOf == null)) return;
    const id = String(node.id ?? node.copyOf);
    map.set(id, { index, node: clone(node) });
  });
  return map;
}

function readCameraTrackMeta(track) {
  if (!track || typeof track !== 'object') return null;
  const { nodes, ...meta } = track;
  return clone(meta);
}

function diffEntityMap(beforeMap, afterMap, { camera = false } = {}) {
  const ops = [];
  const ids = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  for (const id of ids) {
    const before = beforeMap.get(id) || null;
    const after = afterMap.get(id) || null;
    const beforeValue = before ? stableJson(before.node) : null;
    const afterValue = after ? stableJson(after.node) : null;
    const beforePlacement = before ? `${before.trackId || ''}#${before.index}` : null;
    const afterPlacement = after ? `${after.trackId || ''}#${after.index}` : null;
    if (beforeValue === afterValue && beforePlacement === afterPlacement) continue;

    ops.push({
      id,
      ...(camera
        ? {
            before: before ? { node: before.node } : null,
            after: after ? { node: after.node } : null,
          }
        : {
            before: before ? { trackId: before.trackId, node: before.node } : null,
            after: after ? { trackId: after.trackId, node: after.node } : null,
          }),
    });
  }
  return ops;
}

function changedValue(before, after) {
  const beforeJson = stableJson(before ?? null);
  const afterJson = stableJson(after ?? null);
  if (beforeJson === afterJson) return undefined;
  return { before: clone(before ?? null), after: clone(after ?? null) };
}

/**
 * 对比 combat service 历史 entry.before/after。
 * 输入保持 { tracks, combat, cameraTrack } 形态；输出只含变化实体。
 */
export function captureW10EntityDelta(before, after) {
  const beforeActions = actionNodeMap(before);
  const afterActions = actionNodeMap(after);
  const beforeCameras = cameraNodeMap(before);
  const afterCameras = cameraNodeMap(after);

  const actionNodes = diffEntityMap(beforeActions, afterActions);
  const cameraNodes = diffEntityMap(beforeCameras, afterCameras, { camera: true });
  const combat = changedValue(
    before?.combat ? normalizeCombatState(before.combat) : normalizeCombatState(),
    after?.combat ? normalizeCombatState(after.combat) : normalizeCombatState(),
  );
  const cameraTrackMetaChange = changedValue(
    readCameraTrackMeta(before?.cameraTrack),
    readCameraTrackMeta(after?.cameraTrack),
  );

  return {
    schema: W10_ENTITY_DELTA_SCHEMA,
    ...(actionNodes.length ? { actionNodes } : {}),
    ...(cameraNodes.length ? { cameraNodes } : {}),
    ...(combat ? { combat } : {}),
    ...(cameraTrackMetaChange ? { cameraTrackMeta: cameraTrackMetaChange } : {}),
  };
}

function removeActionNode(host, nodeId) {
  for (const track of host.tracks || []) {
    const index = (track.nodes || []).findIndex((node) => String(node.id) === nodeId);
    if (index >= 0) {
      track.nodes.splice(index, 1);
      return true;
    }
  }
  return false;
}

function upsertActionNode(host, trackId, snapshot) {
  if (!snapshot?.node) return;
  const id = String(snapshot.node.id);
  removeActionNode(host, id);
  let track = (host.tracks || []).find((item) => String(item.id) === String(trackId));
  if (!track) {
    // 正常 W10 换轴只会在已有角色轨之间移动；缺轨说明工程版本/轨道被外部删除，不能静默造轨。
    throw new Error(`w10-delta-track-not-found:${trackId}`);
  }
  if (!Array.isArray(track.nodes)) track.nodes = [];
  track.nodes.push(clone(snapshot.node));
  track.nodes.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
}

function removeCameraNode(host, nodeId) {
  const nodes = host?.cameraTrack?.nodes;
  if (!Array.isArray(nodes)) return false;
  const index = nodes.findIndex((node) => String(node.id ?? node.copyOf) === nodeId);
  if (index >= 0) {
    nodes.splice(index, 1);
    return true;
  }
  return false;
}

function upsertCameraNode(host, snapshot) {
  if (!snapshot?.node) return;
  if (!host.cameraTrack || typeof host.cameraTrack !== 'object') host.cameraTrack = { nodes: [] };
  if (!Array.isArray(host.cameraTrack.nodes)) host.cameraTrack.nodes = [];
  const id = String(snapshot.node.id ?? snapshot.node.copyOf);
  removeCameraNode(host, id);
  host.cameraTrack.nodes.push(clone(snapshot.node));
  host.cameraTrack.nodes.sort((a, b) => Number(a.time ?? a.start ?? 0) - Number(b.time ?? b.start ?? 0));
}

/** W10 持久 delta 应用前的实体/战斗状态冲突预检。 */
export function checkW10EntityDelta(host, delta, direction) {
  return checkEntityDelta(host, delta, direction, {
    conflictCode: 'w10-delta-conflict',
    actionType: 'combat-action',
    scalarChanges: [
      {
        key: 'combat',
        entityType: 'w10Combat',
        change: delta?.combat,
        readCurrent: (currentHost) => currentHost._w10Combat,
        normalize: (value) => normalizeCombatState(value),
      },
    ],
  });
}

/**
 * 应用实体增量。direction='before' 为 undo，'after' 为 redo。
 * 成功后失效播放缓存。
 */
export function applyW10EntityDelta(host, delta, direction = 'before') {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'host-required' };
  }
  if (!delta || delta.schema !== W10_ENTITY_DELTA_SCHEMA) {
    return { ok: false, code: 'w10-delta-invalid' };
  }
  if (direction !== 'before' && direction !== 'after') {
    return { ok: false, code: 'w10-delta-direction-invalid', direction };
  }

  const conflict = checkW10EntityDelta(host, delta, direction);
  if (!conflict.ok) return conflict;

  try {
    for (const op of delta.actionNodes || []) {
      const snapshot = op[direction];
      if (!snapshot) removeActionNode(host, op.id);
      else upsertActionNode(host, snapshot.trackId, snapshot);
    }

    for (const op of delta.cameraNodes || []) {
      const snapshot = op[direction];
      if (!snapshot) removeCameraNode(host, op.id);
      else upsertCameraNode(host, snapshot);
    }

    if (delta.cameraTrackMeta?.[direction]) {
      if (!host.cameraTrack || typeof host.cameraTrack !== 'object') host.cameraTrack = { nodes: [] };
      const meta = clone(delta.cameraTrackMeta[direction]);
      for (const [key, value] of Object.entries(meta)) {
        if (key !== 'nodes') host.cameraTrack[key] = value;
      }
    }

    if (delta.combat?.[direction] !== undefined) {
      const combat = normalizeCombatState(clone(delta.combat[direction]));
      host._w10Combat = combat.schema === W10_COMBAT_SCHEMA ? combat : normalizeCombatState(combat);
    }

    if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
    return { ok: true, direction };
  } catch (error) {
    return { ok: false, code: error.code || 'w10-delta-apply-failed', message: error.message };
  }
}
