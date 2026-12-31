/**
 * W11 WP08-C3f/C3g：W9 时间批次提交后的只读派生影响报告门面。
 *
 * C3g 起，本文件不再硬编码 W10 诊断规则：
 * - 变更节点/全局范围由 derived-impact-registry 生成统一 context；
 * - 各派生域通过 DerivedImpactRegistry 注册只读 provider；
 * - 当前默认注册 W10 bake provider（w10-derived-impact-provider.mjs）；
 * - CLI/serve 继续读取顶层 impacted/summary/suggestion，保持 C3f 返回兼容。
 *
 * 影响报告是提交后的读取模型：不自动修复、不写入 W9 持久 receipt，
 * 也不是 W9/W10 跨聚合原子事务。
 */

import {
  createW9ImpactContext,
  collectW9ChangedNodeIds,
  detectW9GlobalScope,
  createDerivedImpactRegistry,
  DerivedImpactRegistry,
  DERIVED_IMPACT_COLLECTION_SCHEMA,
} from './derived-impact-registry.mjs?v=202612292140';
import { w10BakeImpactProvider } from './w10-derived-impact-provider.mjs?v=202612292140';
import {
  DEFAULT_DERIVED_DEPENDENCY_GRAPH,
  DERIVED_INVALIDATION_PLAN_SCHEMA,
  buildDerivedInvalidationPlan,
} from './derived-dependency-graph.mjs?v=202612292140';

export const W9_DERIVED_IMPACT_SCHEMA = 'voxel.w9-derived-impact/v1';

export {
  createW9ImpactContext,
  collectW9ChangedNodeIds,
  detectW9GlobalScope,
  createDerivedImpactRegistry,
  DerivedImpactRegistry,
};

export function createDefaultW9ImpactRegistry() {
  return createDerivedImpactRegistry([w10BakeImpactProvider]);
}

function emptyW10Summary() {
  return {
    impactedArtifacts: 0,
    impactedEdges: 0,
    rebake: 0,
    clearInvalid: 0,
    clearMissingEndpoints: 0,
    unrelatedStale: 0,
  };
}

function findW10Domain(domains) {
  return domains.find((item) => item.aggregate === 'w10Combat' || item.id === 'w10-bake') || null;
}

/**
 * 计算 W9 批次后的派生影响。只读，不修改任何下游派生数据。
 * @param {object} host 已完成 W9 提交的 headless/UI host
 * @param {object} batch applyTimingBatch/undo/redo 的成功结果或 receipt
 * @param {object} [options]
 * @param {DerivedImpactRegistry} [options.registry] 自定义 provider 注册表
 * @param {Array<object>} [options.providers] 未传 registry 时的一次性 provider 列表
 */
export function buildW9DerivedImpact(host, batch, options = {}) {
  const context = createW9ImpactContext(batch, options);
  const registry = options.registry
    || createDerivedImpactRegistry(options.providers || [w10BakeImpactProvider]);
  const collection = registry.collect(host, context);
  const domains = collection.providers;
  const w10 = findW10Domain(domains);

  const w10Summary = w10?.summary || emptyW10Summary();
  const domainSummaries = Object.fromEntries(domains.map((domain) => [
    domain.aggregate || domain.id,
    domain.summary || { impactedArtifacts: domain.impacted?.length || 0 },
  ]));

  // WP13-A：只读派生依赖图 / 失效传播计划（不自动修复、不改变 provider 结果）。
  let dependencyPlan;
  try {
    dependencyPlan = buildDerivedInvalidationPlan(DEFAULT_DERIVED_DEPENDENCY_GRAPH, context, {
      host,
      registeredProviderIds: domains.map((domain) => domain.id),
    });
  } catch (error) {
    dependencyPlan = {
      schema: DERIVED_INVALIDATION_PLAN_SCHEMA,
      ok: false,
      code: error?.code || 'DERIVED_DEPENDENCY_PLAN_FAILED',
      message: error?.message || String(error),
    };
  }

  return {
    ok: collection.ok,
    schema: W9_DERIVED_IMPACT_SCHEMA,
    collectionSchema: DERIVED_IMPACT_COLLECTION_SCHEMA,
    aggregate: w10 ? 'w10Combat' : 'multi-domain',
    autoRepair: false,

    // W9 变更上下文。
    globalScope: context.globalScope,
    changedNodeIds: context.changedNodeIds,
    attribution: context.attribution,
    batchKey: context.batchKey,
    committedAt: context.committedAt,

    // 多 provider 扩展面。
    providerCount: collection.providerCount,
    availableProviderCount: collection.availableCount,
    failedProviderCount: collection.failedCount,
    partial: collection.partial,
    domains,
    domainSummaries,
    dependencyPlan,
    suggestions: domains
      .filter((domain) => domain.suggestion)
      .map((domain) => ({
        providerId: domain.id,
        aggregate: domain.aggregate,
        ...domain.suggestion,
      })),

    // C3f W10 兼容投影：现有 CLI/serve/判据继续从顶层读取。
    available: w10 ? w10.available !== false : collection.availableCount > 0,
    diagnosisSummary: w10?.diagnosisSummary || null,
    impacted: w10?.impacted || [],
    unrelated: w10?.unrelated || [],
    summary: {
      ...w10Summary,
      providerCount: collection.providerCount,
      impactedArtifacts: collection.impactedArtifacts,
      failedProviders: collection.failedCount,
    },
    suggestion: w10?.suggestion || null,
  };
}

/**
 * 给成功的 W9 命令结果附加顶层 derivedImpact。
 * 不修改原 batch/receipt，避免把易过期的派生快照持久化进 W9 历史。
 */
export function withW9DerivedImpact(host, result, options = {}) {
  if (!result || result.ok !== true) return result;
  if (result.derivedImpact?.schema === W9_DERIVED_IMPACT_SCHEMA) return result;

  try {
    return {
      ...result,
      derivedImpact: buildW9DerivedImpact(host, result, options),
    };
  } catch (error) {
    // W9 已提交成功；只读影响报告失败不能让调用方误以为 W9 事务回滚。
    return {
      ...result,
      derivedImpact: {
        ok: false,
        schema: W9_DERIVED_IMPACT_SCHEMA,
        available: false,
        code: 'W9_DERIVED_IMPACT_FAILED',
        message: error?.message || String(error),
        impacted: [],
        unrelated: [],
        summary: emptyW10Summary(),
        suggestion: null,
        domains: [],
      },
    };
  }
}
