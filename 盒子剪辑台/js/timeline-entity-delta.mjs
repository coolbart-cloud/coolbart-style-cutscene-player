/**
 * W11 WP08-C3b：W8/W9 时间线事务的实体级增量。
 *
 * captureTimelineState() 的状态域是 tracks/cameraNodes/subtitles/dependencies/
 * tailDuration。W9 批次通常只改时间、时长、播放策略、锁和字幕时间，因此持久撤销
 * 不需要为每批复制全部 tracks；这里按稳定 id 保存变化实体的前后快照。
 *
 * 与 W10 delta 相同，它只服务 W9 自己的 LIFO。跨 W9/W10/宏重建的全局冲突检测仍需
 * 后续统一事务顺序，不能把本模块当成跨聚合合并器。
 */

import { checkEntityDelta } from './command-conflict.mjs?v=202612292140';

export const TIMELINE_ENTITY_DELTA_SCHEMA = 'voxel.timeline-entity-delta/v1';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function stable(value) {
  return JSON.stringify(value ?? null);
}

function indexNodes(container, idKey = 'id') {
  const map = new Map();
  for (const [index, node] of (container || []).entries()) {
    if (!node || node[idKey] == null) continue;
    map.set(String(node[idKey]), { index, node: clone(node) });
  }
  return map;
}

function indexTrackNodes(state) {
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

function diffMaps(beforeMap, afterMap, { trackScoped = false } = {}) {
  const ops = [];
  for (const id of new Set([...beforeMap.keys(), ...afterMap.keys()])) {
    const before = beforeMap.get(id) || null;
    const after = afterMap.get(id) || null;
    const beforeJson = before ? stable(before.node) : null;
    const afterJson = after ? stable(after.node) : null;
    const beforePlacement = before ? `${before.trackId || ''}#${before.index}` : null;
    const afterPlacement = after ? `${after.trackId || ''}#${after.index}` : null;
    if (beforeJson === afterJson && beforePlacement === afterPlacement) continue;

    ops.push({
      id,
      before: before
        ? (trackScoped ? { trackId: before.trackId, node: before.node } : { node: before.node })
        : null,
      after: after
        ? (trackScoped ? { trackId: after.trackId, node: after.node } : { node: after.node })
        : null,
    });
  }
  return ops;
}

function changedScalar(before, after) {
  if (stable(before) === stable(after)) return undefined;
  return { before: clone(before ?? null), after: clone(after ?? null) };
}

/** 对比 captureTimelineState() 产生的 before/after 快照。 */
export function captureTimelineEntityDelta(before, after) {
  const actionNodes = diffMaps(indexTrackNodes(before), indexTrackNodes(after), { trackScoped: true });
  const cameraNodes = diffMaps(indexNodes(before?.cameraNodes), indexNodes(after?.cameraNodes));
  const subtitles = diffMaps(indexNodes(before?.subtitles), indexNodes(after?.subtitles));
  const dependencies = changedScalar(before?.dependencies || [], after?.dependencies || []);
  const tailDuration = changedScalar(before?.tailDuration ?? null, after?.tailDuration ?? null);

  return {
    schema: TIMELINE_ENTITY_DELTA_SCHEMA,
    ...(actionNodes.length ? { actionNodes } : {}),
    ...(cameraNodes.length ? { cameraNodes } : {}),
    ...(subtitles.length ? { subtitles } : {}),
    ...(dependencies ? { dependencies } : {}),
    ...(tailDuration ? { tailDuration } : {}),
  };
}

function sortTimelineNodes(nodes) {
  if (!Array.isArray(nodes)) return;
  nodes.sort((a, b) => {
    const ta = Number(a?.time ?? a?.start ?? 0);
    const tb = Number(b?.time ?? b?.start ?? 0);
    if (ta !== tb) return ta - tb;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

function upsertTrackNode(host, snapshot) {
  if (!snapshot?.node) return;
  const id = String(snapshot.node.id);
  for (const track of host.tracks || []) {
    const index = (track.nodes || []).findIndex((node) => String(node.id) === id);
    if (index >= 0) track.nodes.splice(index, 1);
  }
  let track = (host.tracks || []).find((item) => String(item.id) === String(snapshot.trackId));
  if (!track) {
    track = { id: snapshot.trackId, nodes: [] };
    if (!Array.isArray(host.tracks)) host.tracks = [];
    host.tracks.push(track);
  }
  if (!Array.isArray(track.nodes)) track.nodes = [];
  track.nodes.push(clone(snapshot.node));
  sortTimelineNodes(track.nodes);
}

function upsertFlatNode(container, snapshot) {
  if (!snapshot?.node) return;
  const nodes = Array.isArray(container) ? container : [];
  const id = String(snapshot.node.id);
  const index = nodes.findIndex((node) => String(node.id) === id);
  if (index >= 0) nodes.splice(index, 1);
  nodes.push(clone(snapshot.node));
  sortTimelineNodes(nodes);
  return nodes;
}

/** 只做冲突预检，不修改 host；供 W9 内存闭包撤销与持久 delta 共用。 */
export function checkTimelineEntityDelta(host, delta, direction) {
  return checkEntityDelta(host, delta, direction, {
    conflictCode: 'w9-delta-conflict',
    actionType: 'action',
    scalarChanges: [
      {
        key: 'dependencies',
        entityType: 'dependencies',
        change: delta?.dependencies,
        readCurrent: (currentHost) => currentHost.dependencies || [],
      },
      {
        key: 'tailDuration',
        entityType: 'tailDuration',
        change: delta?.tailDuration,
        readCurrent: (currentHost) => currentHost.tailDuration ?? null,
      },
    ],
  });
}

/** 应用 W9 实体增量；direction='before' 为 undo，'after' 为 redo。 */
export function applyTimelineEntityDelta(host, delta, direction = 'before') {
  if (!host || typeof host !== 'object') return { ok: false, code: 'host-required' };
  if (!delta || delta.schema !== TIMELINE_ENTITY_DELTA_SCHEMA) {
    return { ok: false, code: 'timeline-delta-invalid' };
  }
  if (direction !== 'before' && direction !== 'after') {
    return { ok: false, code: 'timeline-delta-direction-invalid' };
  }

  const conflict = checkTimelineEntityDelta(host, delta, direction);
  if (!conflict.ok) return conflict;

  try {
    for (const op of delta.actionNodes || []) {
      const snapshot = op[direction];
      if (snapshot?.node) {
        upsertTrackNode(host, snapshot);
      } else if (snapshot === null) {
        for (const track of host.tracks || []) {
          if (!Array.isArray(track.nodes)) continue;
          track.nodes = track.nodes.filter((node) => String(node.id) !== String(op.id));
        }
      }
    }

    if (delta.cameraNodes?.length) {
      if (!host.cameraTrack || typeof host.cameraTrack !== 'object') host.cameraTrack = { nodes: [] };
      if (!Array.isArray(host.cameraTrack.nodes)) host.cameraTrack.nodes = [];
      for (const op of delta.cameraNodes) {
        const snapshot = op[direction];
        if (snapshot?.node) {
          upsertFlatNode(host.cameraTrack.nodes, snapshot);
        } else if (snapshot === null) {
          host.cameraTrack.nodes = host.cameraTrack.nodes.filter(
            (node) => String(node.id) !== String(op.id),
          );
        }
      }
    }

    if (delta.subtitles?.length) {
      if (!Array.isArray(host.subtitles)) host.subtitles = [];
      for (const op of delta.subtitles) {
        const snapshot = op[direction];
        if (snapshot?.node) {
          upsertFlatNode(host.subtitles, snapshot);
        } else if (snapshot === null) {
          host.subtitles = host.subtitles.filter(
            (node) => String(node.id) !== String(op.id),
          );
        }
      }
    }

    if (delta.dependencies?.[direction] !== undefined) {
      host.dependencies = clone(delta.dependencies[direction]);
    }
    if (delta.tailDuration?.[direction] !== undefined) {
      host.tailDuration = clone(delta.tailDuration[direction]);
    }

    return { ok: true, direction };
  } catch (error) {
    return { ok: false, code: error.code || 'timeline-delta-apply-failed', message: error.message };
  }
}
