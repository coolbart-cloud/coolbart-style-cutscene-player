/**
 * js/w10-derived-repair-service.mjs — W11 WP12-K：W10 派生修复的浏览器/Node 共用执行层。
 *
 * 职责边界：
 *   - 计划纯函数在 js/w10-derived-repair-plan.mjs（只读生成 actionable 列表）；
 *   - 本模块只按计划顺序调用既有 W10 变更服务 bakeCombatEdgeOffsets / clearCombatEdgeBake，
 *     不重写烘焙、指纹、历史栈或 delta；
 *   - 浏览器与 Node 共用同一实现：lib/cli-combat-derived-repair.mjs 的 *ForHost 仅转调本模块，
 *     命令行 I/O、headless 导入导出与退出码仍留在 lib；
 *   - 多 edge 默认按原子批处理：任一条 rebake/clear 失败时，本批已成功项按逆序调用既有
 *     undoLastCombatPair（撤销最近一条 W10 combat pair 变更）回滚；传 atomic:false 可保留旧的
 *     顺序部分执行语义（每条仍是独立可撤销 W10 命令）。
 *
 * 约束：浏览器安全——不 import node:* / ../lib/ / DOM 全局。
 */

import {
  bakeCombatEdgeOffsets,
  clearCombatEdgeBake,
  undoLastCombatPair,
} from './combat-pair-service.mjs?v=202612292140';
import {
  planW10DerivedRepairs,
  W10_DERIVED_REPAIR_PLAN_SCHEMA,
  W10_REPAIR_ACTION,
} from './w10-derived-repair-plan.mjs?v=202612292140';

// 沿用既有 schema 字符串（CLI / 既有判据 / 报告格式兼容）；语义是 host 级修复结果。
export const W10_DERIVED_REPAIR_SCHEMA = 'voxel.cli-w11-derived-repair/v1';

const NUMERIC_BAKE_OPTIONS = ['sampleHz', 'warpIn', 'warpOut'];

function toFiniteNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}

function normalizeBakeOptions(options = {}) {
  const normalized = {};
  for (const key of NUMERIC_BAKE_OPTIONS) {
    if (Object.prototype.hasOwnProperty.call(options, key)) {
      normalized[key] = toFiniteNumber(options[key]);
    }
  }
  if (options.weights && typeof options.weights === 'object') {
    normalized.weights = options.weights;
  }
  return normalized;
}

function stripLargeBake(mutation) {
  if (!mutation || typeof mutation !== 'object') return mutation;
  const { bake, ...rest } = mutation;
  return rest;
}

function failureResult(code, message, extra = {}) {
  return {
    ok: false,
    applied: false,
    changed: false,
    schema: W10_DERIVED_REPAIR_SCHEMA,
    action: 'repairDerived',
    code,
    message,
    ...extra,
  };
}

function bakeKeyCount(bake) {
  const curves = bake?.curves || {};
  return (curves.attack?.length || 0) + (curves.defense?.length || 0);
}

function edgeSummary(edge) {
  if (!edge) return null;
  return {
    id: edge.id,
    bridgeId: edge.bridgeId || null,
    attackNodeId: edge.attackNodeId,
    defenseNodeId: edge.defenseNodeId,
    attackContactAt: edge.attackContactAt ?? null,
    defenseContactAt: edge.defenseContactAt ?? null,
    hasBake: Boolean(edge.bake),
  };
}

function bakeEdgeForHost(host, edgeId, bakeOptions) {
  if (!host) return failureResult('host-required', '缺少工程 host');
  const result = bakeCombatEdgeOffsets(host, edgeId, {
    sampleHz: bakeOptions.sampleHz,
    warpIn: bakeOptions.warpIn,
    warpOut: bakeOptions.warpOut,
    weights: bakeOptions.weights,
  });
  if (!result?.ok) {
    return failureResult(result?.code, result?.message || result?.code || 'W10 bake 失败', { edgeId });
  }
  return {
    ok: true,
    applied: true,
    schema: W10_DERIVED_REPAIR_SCHEMA,
    action: 'bake',
    edgeId,
    bakeKeys: bakeKeyCount(result.bake),
    edge: edgeSummary(result.edge),
  };
}

function clearEdgeBakeForHost(host, edgeId) {
  if (!host) return failureResult('host-required', '缺少工程 host');
  const result = clearCombatEdgeBake(host, edgeId);
  if (!result?.ok) {
    return failureResult(result?.code, result?.message || result?.code || 'W10 clear bake 失败', { edgeId });
  }
  return {
    ok: true,
    applied: result.changed === true,
    changed: result.changed === true,
    schema: W10_DERIVED_REPAIR_SCHEMA,
    action: 'clearBake',
    edgeId,
    edge: edgeSummary(result.edge),
  };
}

/**
 * 在当前 host 上顺序执行显式修复计划。
 * @param {object} host CutPlayer/headless host
 * @param {object} options 策略、edge 过滤、dryRun 与 bake 参数
 */
export function repairW10DerivedArtifactsForHost(host, options = {}) {
  if (!host) return failureResult('host-required', '缺少工程 host');

  const bakeOptions = normalizeBakeOptions(options);
  if (Object.values(bakeOptions).some((value) => Number.isNaN(value))) {
    return failureResult('invalid-bake-option', 'sampleHz/warpIn/warpOut 必须是有限数字');
  }

  const plan = planW10DerivedRepairs(host, options);
  if (!plan.ok) {
    return failureResult(plan.code, plan.message, {
      policies: plan.policies,
      unknownEdgeIds: plan.unknownEdgeIds || null,
      plan,
    });
  }

  if (options.dryRun === true || plan.actionable.length === 0) {
    return {
      ok: true,
      applied: false,
      changed: false,
      dryRun: options.dryRun === true,
      schema: W10_DERIVED_REPAIR_SCHEMA,
      action: 'repairDerived',
      plan,
      results: [],
      after: plan.diagnosis,
    };
  }

  const results = [];
  let changed = false;
  let undoableApplied = 0;
  // WP14-F：多 edge 批量修复默认原子；失败时逆序调用既有 W10 undo（每条 bake/clear 都是独立历史条目），
  // 不伪装“已自动回滚”如果任一 undo 失败。显式 atomic:false 保留旧的顺序部分执行诊断语义。
  const atomic = options.atomic !== false;
  const injectedRepairItem = typeof options.repairItem === 'function' ? options.repairItem : null;

  for (let index = 0; index < plan.actionable.length; index += 1) {
    const item = plan.actionable[index];
    const mutation = injectedRepairItem
      ? injectedRepairItem(item, { host, bakeOptions, index })
      : (item.action === W10_REPAIR_ACTION.REBAKE
        ? bakeEdgeForHost(host, item.edgeId, bakeOptions)
        : clearEdgeBakeForHost(host, item.edgeId));

    if (!mutation.ok) {
      const rollbackFailures = [];
      let rolledBackCount = 0;
      if (atomic) {
        for (let undoIndex = 0; undoIndex < undoableApplied; undoIndex += 1) {
          const undone = undoLastCombatPair(host);
          if (undone?.ok) rolledBackCount += 1;
          else rollbackFailures.push({ index: undoableApplied - undoIndex - 1, code: undone?.code || 'w10-undo-failed' });
        }
      }
      const fullyRolledBack = atomic && rollbackFailures.length === 0 && undoableApplied > 0;
      return {
        ok: false,
        applied: atomic ? !fullyRolledBack && undoableApplied > 0 : results.length > 0,
        changed: atomic ? !fullyRolledBack && changed : changed,
        partial: atomic ? !fullyRolledBack && undoableApplied > 0 : changed,
        atomic,
        rolledBack: fullyRolledBack,
        rolledBackCount,
        rollbackFailures,
        schema: W10_DERIVED_REPAIR_SCHEMA,
        action: 'repairDerived',
        code: mutation.code || 'W10_DERIVED_REPAIR_ITEM_FAILED',
        message: mutation.message || `修复 ${item.edgeId} 失败`,
        failedIndex: index,
        failedEdgeId: item.edgeId,
        failedAction: item.action,
        results,
        plan,
        conflicts: mutation.conflicts || null,
      };
    }

    const safe = stripLargeBake(mutation);
    if (safe.changed !== false) {
      changed = true;
      undoableApplied += 1;
    }
    results.push({
      edgeId: item.edgeId,
      action: item.action,
      statusBefore: item.status,
      reasonBefore: item.reason,
      mutation: safe,
    });
  }

  const afterPlan = planW10DerivedRepairs(host, {
    // 复查不受策略影响：只读取状态；传空策略也会保留所有诊断项。
    edgeIds: plan.actionable.map((item) => item.edgeId),
  });

  return {
    ok: true,
    applied: true,
    changed,
    schema: W10_DERIVED_REPAIR_SCHEMA,
    action: 'repairDerived',
    repairSummary: {
      requested: plan.summary.actionable,
      executed: results.length,
      rebake: results.filter((item) => item.action === W10_REPAIR_ACTION.REBAKE).length,
      clear: results.filter((item) => item.action === W10_REPAIR_ACTION.CLEAR).length,
    },
    results,
    plan,
    after: afterPlan.ok ? afterPlan.diagnosis : null,
  };
}

export { W10_DERIVED_REPAIR_PLAN_SCHEMA, W10_REPAIR_ACTION };