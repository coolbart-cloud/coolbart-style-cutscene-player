/**
 * W11 WP08-C3e：W10 派生 bake 修复计划纯函数。
 *
 * 职责边界：
 * - 本模块只根据 C3d 诊断结果和调用方显式策略生成“可执行计划”，不修改 host；
 * - 真正 rebake/clear 必须复用既有 W10 变更服务，以进入持久命令日志、事件流和冲突屏障；
 * - 不提供“检测到 stale 就自动改工程”的隐式行为。AI/人类必须显式选择修复策略。
 *
 * 多 edge 执行层的默认策略是原子批处理（失败时由执行服务按逆序调用既有 undo 回滚）；计划层只生成
 * 只读 actionable 列表，不自行修改 host 或伪装成事务。
 */

import { inspectW10DerivedArtifacts } from './w10-derived-status.mjs?v=202612292140';

export const W10_DERIVED_REPAIR_PLAN_SCHEMA = 'voxel.w10-derived-repair-plan/v1';

export const W10_REPAIR_ACTION = Object.freeze({
  REBAKE: 'rebake',
  CLEAR: 'clear-bake',
  SKIP: 'skip',
});

// WP14-G：按整体目标统一默认策略——派生 bake 以“保持与上游一致、可撤销”为准：
// stale 重烘焙、结构损坏的 invalid 清除、端点缺失的失联曲线清除；三项都只改派生快照，
// 不触碰动作节点/手工编排，且每次修改进入既有 W10 历史可逐条撤销。
export const W10_DEFAULT_REPAIR_POLICIES = Object.freeze({
  rebakeStale: true,
  clearInvalid: true,
  clearMissingEndpoints: true,
});

function normalizeIdList(value) {
  if (value == null) return [];
  const values = Array.isArray(value) ? value : String(value).split(',');
  return [...new Set(values
    .map((item) => String(item || '').trim())
    .filter(Boolean))];
}

export function normalizeDerivedRepairOptions(options = {}) {
  return {
    // 指纹过期/缺失版本，且攻防端点仍存在：用当前上游状态重新采样 bake。
    rebakeStale: options.rebakeStale === true,
    // bake 结构损坏且无法归一化：显式清除，避免反复尝试重烘焙一个坏快照。
    clearInvalid: options.clearInvalid === true,
    // 端点已删除/迁移失联：旧曲线无法证明仍属于当前实体，显式清除。
    clearMissingEndpoints: options.clearMissingEndpoints === true,
    edgeIds: normalizeIdList(options.edgeIds ?? options.edgeId),
  };
}

function decideAction(item, policies) {
  if (item.status === 'current' || item.status === 'none') {
    return { action: W10_REPAIR_ACTION.SKIP, skipReason: item.status === 'none' ? 'no-bake' : 'already-current' };
  }

  if (item.reason === 'endpoint-missing') {
    return policies.clearMissingEndpoints
      ? { action: W10_REPAIR_ACTION.CLEAR, skipReason: null }
      : { action: W10_REPAIR_ACTION.SKIP, skipReason: 'missing-endpoint-policy-disabled' };
  }

  if (item.status === 'invalid' || item.reason === 'bake-invalid') {
    if (policies.clearInvalid) {
      return { action: W10_REPAIR_ACTION.CLEAR, skipReason: null };
    }
    // 结构损坏也允许调用方显式要求 rebake 覆盖；rebakeStale 是“用当前状态重建”的通用授权。
    if (policies.rebakeStale) {
      return { action: W10_REPAIR_ACTION.REBAKE, skipReason: null };
    }
    return { action: W10_REPAIR_ACTION.SKIP, skipReason: 'invalid-policy-disabled' };
  }

  if (policies.rebakeStale) {
    return { action: W10_REPAIR_ACTION.REBAKE, skipReason: null };
  }

  return { action: W10_REPAIR_ACTION.SKIP, skipReason: 'stale-rebake-policy-disabled' };
}

/**
 * 生成只读修复计划。
 * @param {object} host CutPlayer/headless host
 * @param {object} options 显式策略与 edge 过滤
 */
export function planW10DerivedRepairs(host, options = {}) {
  const policies = normalizeDerivedRepairOptions(options);
  const diagnosis = inspectW10DerivedArtifacts(host);
  if (!diagnosis.ok) {
    return {
      ok: false,
      schema: W10_DERIVED_REPAIR_PLAN_SCHEMA,
      code: diagnosis.code || 'W10_DOCTOR_FAILED',
      message: 'W10 派生诊断失败',
      policies,
      items: [],
      summary: null,
    };
  }

  const allowedIds = policies.edgeIds.length ? new Set(policies.edgeIds) : null;
  const unknownEdgeIds = allowedIds
    ? policies.edgeIds.filter((edgeId) => !diagnosis.bakes.some((item) => item.edgeId === edgeId))
    : [];

  const items = diagnosis.bakes.map((item) => {
    const selected = !allowedIds || allowedIds.has(item.edgeId);
    if (!selected) {
      return {
        edgeId: item.edgeId,
        selected: false,
        action: W10_REPAIR_ACTION.SKIP,
        skipReason: 'edge-filtered-out',
        status: item.status,
        reason: item.reason,
        attackNodeId: item.attackNodeId,
        defenseNodeId: item.defenseNodeId,
      };
    }

    const decision = decideAction(item, policies);
    return {
      edgeId: item.edgeId,
      selected: true,
      action: decision.action,
      skipReason: decision.skipReason,
      status: item.status,
      reason: item.reason,
      attackNodeId: item.attackNodeId,
      defenseNodeId: item.defenseNodeId,
      attackTrackId: item.attackTrackId,
      defenseTrackId: item.defenseTrackId,
    };
  });

  const actionable = items.filter((item) => item.selected && item.action !== W10_REPAIR_ACTION.SKIP);
  const summary = {
    edges: diagnosis.summary.edges,
    matchingEdges: items.filter((item) => item.selected).length,
    actionable: actionable.length,
    rebake: actionable.filter((item) => item.action === W10_REPAIR_ACTION.REBAKE).length,
    clear: actionable.filter((item) => item.action === W10_REPAIR_ACTION.CLEAR).length,
    skipped: items.filter((item) => item.action === W10_REPAIR_ACTION.SKIP).length,
    stale: diagnosis.summary.stale,
    invalid: diagnosis.summary.invalid,
    missingEndpoints: diagnosis.summary.missingEndpoints,
  };

  if (unknownEdgeIds.length) {
    return {
      ok: false,
      schema: W10_DERIVED_REPAIR_PLAN_SCHEMA,
      code: 'W10_REPAIR_EDGE_NOT_FOUND',
      message: '指定的 W10 edge 不存在',
      policies,
      unknownEdgeIds,
      items,
      summary,
      diagnosis,
    };
  }

  return {
    ok: true,
    schema: W10_DERIVED_REPAIR_PLAN_SCHEMA,
    policies,
    items,
    actionable,
    summary,
    diagnosis,
  };
}
