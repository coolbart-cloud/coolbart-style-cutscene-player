/**
 * W11 WP08-C3d：W10 派生数据只读诊断。
 *
 * 烘焙曲线不是独立真源，而是 edge/动作时间/播放策略/空间参数的派生快照。
 * 播放层原本已用 fingerprint 决定是否回退实时求解；本模块把同一判断提升为
 * CLI/serve/AI 可读取的结构化状态，避免命令面只能看到 edge.bake 存在，却不知道它已过期。
 *
 * 本模块不自动删 bake、不自动重烘焙：失效后的人工/AI 裁决仍应走显式 combat bake 事务。
 */

import {
  isCombatBakeCurrent,
  normalizeCombatBake,
} from './combat-interaction.mjs?v=202612292140';
import { getCombatState } from './combat-pair-service.mjs?v=202612292140';

export const W10_DERIVED_STATUS_SCHEMA = 'voxel.w10-derived-status/v1';

function findNodeRef(host, nodeId) {
  const id = String(nodeId || '');
  for (const [trackIndex, track] of (host?.tracks || []).entries()) {
    const nodeIndex = (track.nodes || []).findIndex((item) => String(item?.id) === id);
    if (nodeIndex >= 0) {
      return {
        node: track.nodes[nodeIndex],
        trackId: String(track.id ?? trackIndex),
      };
    }
  }
  return null;
}

function inspectBake(host, edge) {
  if (!edge.bake) {
    return {
      edgeId: edge.id,
      status: 'none',
      current: false,
      stale: false,
      attackNodeId: edge.attackNodeId || null,
      defenseNodeId: edge.defenseNodeId || null,
    };
  }

  const attackRef = findNodeRef(host, edge.attackNodeId);
  const defenseRef = findNodeRef(host, edge.defenseNodeId);
  const normalizedBake = normalizeCombatBake(edge.bake);

  let reason = null;
  if (!attackRef || !defenseRef) {
    reason = 'endpoint-missing';
  } else if (!normalizedBake) {
    reason = 'bake-invalid';
  } else {
    const current = isCombatBakeCurrent(edge.bake, {
      edge,
      attack: attackRef.node,
      defense: defenseRef.node,
      attackTrackId: attackRef.trackId,
      defenseTrackId: defenseRef.trackId,
      weights: normalizedBake.weights,
      warpIn: normalizedBake.warp?.in,
      warpOut: normalizedBake.warp?.out,
    });
    if (!current) {
      reason = normalizedBake.fingerprintVersion == null
        ? 'fingerprint-missing'
        : 'fingerprint-mismatch';
    }
  }

  const status = reason
    ? (reason === 'bake-invalid' ? 'invalid' : 'stale')
    : 'current';

  return {
    edgeId: edge.id,
    status,
    current: status === 'current',
    stale: status === 'stale' || status === 'invalid',
    reason,
    fingerprintVersion: normalizedBake?.fingerprintVersion ?? null,
    attackKeys: normalizedBake?.curves?.attack?.length || 0,
    defenseKeys: normalizedBake?.curves?.defense?.length || 0,
    attackNodeId: edge.attackNodeId || null,
    defenseNodeId: edge.defenseNodeId || null,
    attackTrackId: attackRef?.trackId || null,
    defenseTrackId: defenseRef?.trackId || null,
  };
}

/**
 * 返回 W10 派生烘焙状态汇总。只读，不修改 host。
 * @param {object} host CutPlayer/headless host
 */
export function inspectW10DerivedArtifacts(host) {
  if (!host || typeof host !== 'object') {
    return {
      ok: false,
      code: 'host-required',
      schema: W10_DERIVED_STATUS_SCHEMA,
      edges: [],
      summary: { edges: 0, baked: 0, current: 0, stale: 0, invalid: 0, missingEndpoints: 0 },
    };
  }

  const combat = getCombatState(host);
  const bakes = (combat.edges || []).map((edge) => inspectBake(host, edge));
  const baked = bakes.filter((item) => item.status !== 'none');
  const summary = {
    edges: bakes.length,
    baked: baked.length,
    current: bakes.filter((item) => item.status === 'current').length,
    stale: bakes.filter((item) => item.status === 'stale').length,
    invalid: bakes.filter((item) => item.status === 'invalid').length,
    missingEndpoints: bakes.filter((item) => item.reason === 'endpoint-missing').length,
  };

  return {
    ok: true,
    schema: W10_DERIVED_STATUS_SCHEMA,
    summary,
    bakes,
    // edges 作为 AI/CLI 更通用的只读集合别名，避免调用方把“无 bake”误读成不存在。
    edges: bakes,
  };
}
