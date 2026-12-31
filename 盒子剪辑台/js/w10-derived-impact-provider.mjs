/**
 * W11 WP08-C3g：W10 bake 派生影响 provider。
 *
 * 从 WP08-C3f 的 w9-derived-impact 中迁出，保持同一因果口径和修复建议：
 * 只报告与本次 W9 变更节点/全局时间策略相交的 stale/invalid/missing bake，
 * 不自动修复，也不把报告写入 W9 receipt。
 */

import { inspectW10DerivedArtifacts } from './w10-derived-status.mjs?v=202612292140';

export const W10_DERIVED_IMPACT_PROVIDER_ID = 'w10-bake';
export const W10_COMBAT_AGGREGATE = 'w10Combat';

function classifyW10Item(item) {
  if (!item || item.status === 'current' || item.status === 'none') return null;

  if (item.reason === 'endpoint-missing') {
    return {
      action: 'clear-missing-endpoints',
      policy: 'clearMissingEndpoints',
      reason: item.reason,
    };
  }

  if (item.status === 'invalid' || item.reason === 'bake-invalid') {
    return {
      action: 'clear-bake',
      policy: 'clearInvalid',
      reason: item.reason || 'bake-invalid',
    };
  }

  return {
    action: 'rebake',
    policy: 'rebakeStale',
    reason: item.reason || 'fingerprint-mismatch',
  };
}

export function buildW10RepairSuggestion(impacted) {
  if (!impacted.length) return null;

  const edgeIds = [...new Set(impacted.map((item) => item.edgeId))].sort();
  const policies = {
    rebakeStale: impacted.some((item) => item.policy === 'rebakeStale'),
    clearInvalid: impacted.some((item) => item.policy === 'clearInvalid'),
    clearMissingEndpoints: impacted.some((item) => item.policy === 'clearMissingEndpoints'),
  };

  const flags = [];
  if (policies.rebakeStale) flags.push('--rebake-stale');
  if (policies.clearInvalid) flags.push('--clear-invalid');
  if (policies.clearMissingEndpoints) flags.push('--clear-missing-endpoints');

  return {
    method: 'combat.repairDerived',
    params: {
      ...policies,
      edgeIds,
    },
    cli: {
      command: 'combat repair-derived',
      edgeIds,
      flags,
      // 输出路径由调用方按自己的 -o/--in-place 策略补全；这里不假装知道文件路径。
      args: [
        'combat', 'repair-derived', '<project.voxel.json>',
        '--edge', edgeIds.join(','),
        ...flags,
        '-o', '<out.voxel.json>',
        '--json',
      ],
    },
    note: '这是建议的显式修复命令；W9 提交本身不会自动执行 rebake/clear。',
  };
}

/**
 * Registry provider 入口。
 * @param {object} host 已完成 W9 提交的 headless/UI host
 * @param {object} context createW9ImpactContext() 生成的只读变更上下文
 */
export function collectW10BakeImpact(host, context = {}) {
  const changedSet = context.changedNodeIdSet instanceof Set
    ? context.changedNodeIdSet
    : new Set(context.changedNodeIds || []);
  const globalScope = context.globalScope === true;
  const diagnosis = inspectW10DerivedArtifacts(host);

  if (!diagnosis.ok) {
    return {
      ok: false,
      available: false,
      aggregate: W10_COMBAT_AGGREGATE,
      code: diagnosis.code || 'W10_DOCTOR_FAILED',
      message: diagnosis.message || 'W10 派生诊断不可用',
      impacted: [],
      unrelated: [],
      summary: {
        impactedArtifacts: 0,
        impactedEdges: 0,
        rebake: 0,
        clearInvalid: 0,
        clearMissingEndpoints: 0,
        unrelatedStale: 0,
      },
      suggestion: null,
    };
  }

  const impacted = [];
  const unrelated = [];

  for (const item of diagnosis.edges || []) {
    const decision = classifyW10Item(item);
    if (!decision) continue;

    const endpointIds = [item.attackNodeId, item.defenseNodeId]
      .filter((id) => typeof id === 'string' && id);
    const intersects = globalScope
      || endpointIds.some((id) => changedSet.has(id));

    const impactItem = {
      edgeId: item.edgeId,
      status: item.status,
      reason: decision.reason,
      suggestedAction: decision.action,
      policy: decision.policy,
      attackNodeId: item.attackNodeId || null,
      defenseNodeId: item.defenseNodeId || null,
      attackTrackId: item.attackTrackId || null,
      defenseTrackId: item.defenseTrackId || null,
      matchedBy: globalScope
        ? 'global-w9-scope'
        : endpointIds.filter((id) => changedSet.has(id)),
    };

    if (intersects) impacted.push(impactItem);
    else unrelated.push(impactItem);
  }

  const summary = {
    impactedArtifacts: impacted.length,
    w10Edges: diagnosis.summary.edges,
    staleEdges: diagnosis.summary.stale,
    impactedEdges: impacted.length,
    rebake: impacted.filter((item) => item.suggestedAction === 'rebake').length,
    clearInvalid: impacted.filter((item) => item.suggestedAction === 'clear-bake'
      && item.policy === 'clearInvalid').length,
    clearMissingEndpoints: impacted.filter((item) => item.policy === 'clearMissingEndpoints').length,
    unrelatedStale: unrelated.length,
  };

  return {
    ok: true,
    available: true,
    aggregate: W10_COMBAT_AGGREGATE,
    attribution: context.attribution || 'endpoint-intersection',
    diagnosisSummary: diagnosis.summary,
    impacted,
    unrelated,
    summary,
    suggestion: buildW10RepairSuggestion(impacted),
  };
}

export const w10BakeImpactProvider = Object.freeze({
  id: W10_DERIVED_IMPACT_PROVIDER_ID,
  aggregate: W10_COMBAT_AGGREGATE,
  collect: collectW10BakeImpact,
});
