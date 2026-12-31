/**
 * W11 WP08-C3g：W9 提交后派生影响 provider 注册/收集内核。
 *
 * 设计目标：
 * - W9 事务和命令适配层只负责生成“本次改了哪些节点/是否全局策略变更”的上下文；
 * - W10 bake、未来接触窗/root/镜头字幕等派生域各自实现只读 provider；
 * - 单个 provider 失败被隔离为结构化 domain error，不阻断其他派生域，也不回滚已提交 W9；
 * - registry 不执行修复、不写 host、不持久化报告。修复仍必须走各域显式变更命令。
 *
 * Provider 最小协议：
 *   {
 *     id: 'stable-provider-id',
 *     aggregate: 'domainAggregateName', // 可选，默认同 id
 *     collect(host, context): DomainImpactReport | Promise<...>
 *   }
 *
 * 当前调用均为同步；保留 async 收集能力是为了未来 provider 需要只读 IO/大索引时不破坏协议。
 */

export const DERIVED_IMPACT_PROVIDER_SCHEMA = 'voxel.derived-impact-provider/v1';
export const DERIVED_IMPACT_COLLECTION_SCHEMA = 'voxel.derived-impact-collection/v1';

const GLOBAL_TARGET_TYPES = new Set([
  'project',
  'timeline',
  'playback-policy',
  'playbackPolicy',
  'global',
  'settings',
]);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 从 W9 receipt/操作结果中收集可能被时间编辑影响的节点 id。
 * 只读取 JSON 可序列化字段；不执行 op，也不依赖具体 op 名称白名单。
 */
export function collectW9ChangedNodeIds(batchOrReceipt) {
  const receipt = batchOrReceipt?.receipt || batchOrReceipt;
  const executed = Array.isArray(receipt?.executed) ? receipt.executed : [];
  const ids = new Set();

  const visit = (value, depth = 0) => {
    if (!value || depth > 6) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isObject(value)) return;

    for (const key of ['id', 'nodeId', 'attackNodeId', 'defenseNodeId']) {
      const id = value[key];
      if (typeof id === 'string' && id.trim()) ids.add(id.trim());
    }

    // target/before/after/shifted 是主要结构；args/detail 只作为旧 op 形态兜底。
    for (const key of ['target', 'before', 'after', 'shifted', 'args', 'detail', 'nodes']) {
      if (value[key] && typeof value[key] === 'object') visit(value[key], depth + 1);
    }
  };

  visit(executed);

  // 某些批次摘要可能直接给 changedNodeIds/nodeIds/affectedNodeIds。
  for (const key of ['changedNodeIds', 'nodeIds', 'affectedNodeIds']) {
    const list = receipt?.[key] || batchOrReceipt?.[key];
    if (Array.isArray(list)) {
      for (const id of list) {
        if (typeof id === 'string' && id.trim()) ids.add(id.trim());
      }
    }
  }

  return [...ids].sort();
}

export function detectW9GlobalScope(batchOrReceipt, operations) {
  const receipt = batchOrReceipt?.receipt || batchOrReceipt;
  const executed = Array.isArray(receipt?.executed) ? receipt.executed : [];
  const sourceOps = Array.isArray(operations) ? operations : [];
  const candidates = [...executed, ...sourceOps];

  return candidates.some((item) => {
    if (item?.global === true || item?.scope === 'global') return true;
    const targetType = item?.target?.targetType || item?.targetType;
    return typeof targetType === 'string' && GLOBAL_TARGET_TYPES.has(targetType);
  });
}

/**
 * 构造传给所有派生 provider 的只读上下文。host 不放进可序列化 context，
 * 而是作为 collect(host, context) 的第一个参数，避免调用方误把 host 当 JSON 快照。
 */
export function createW9ImpactContext(batch, options = {}) {
  const changedNodeIds = options.changedNodeIds || collectW9ChangedNodeIds(batch);
  const globalScope = options.globalScope === true
    || detectW9GlobalScope(batch, options.operations);

  let attribution = 'endpoint-intersection';
  if (globalScope) attribution = 'global-w9-scope';
  else if (changedNodeIds.length === 0) attribution = 'unresolved-targets';

  return {
    schema: 'voxel.w9-derived-impact-context/v1',
    changedNodeIds,
    changedNodeIdSet: new Set(changedNodeIds),
    globalScope,
    attribution,
    operations: Array.isArray(options.operations) ? options.operations : null,
    batchKey: batch?.batchKey || batch?.receipt?.batchKey || null,
    committedAt: batch?.receipt?.committedAt || null,
  };
}

function normalizeProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    return { error: 'provider 必须是对象' };
  }
  const id = String(provider.id || provider.aggregate || '').trim();
  if (!id) return { error: 'provider 缺少稳定 id' };
  const collect = provider.collect || provider.collectImpact;
  if (typeof collect !== 'function') {
    return { id, error: 'provider 必须实现 collect(host, context)' };
  }
  return {
    id,
    aggregate: String(provider.aggregate || id),
    // WP13-A：允许 provider 声明 dependsOn（其他 provider id）。注册表内部按拓扑序执行，
    // 对未注册依赖宽容忽略；出现环在 register 时显式拒绝。
    dependsOn: Array.isArray(provider.dependsOn)
      ? [...new Set(provider.dependsOn.map((item) => String(item || '').trim()).filter(Boolean))]
      : [],
    collect: collect.bind(provider),
  };
}

function providerFailure(provider, error) {
  const id = provider?.id || provider?.aggregate || 'unknown-provider';
  const aggregate = provider?.aggregate || id;
  return {
    id,
    aggregate,
    schema: DERIVED_IMPACT_PROVIDER_SCHEMA,
    ok: false,
    available: false,
    code: error?.code || 'DERIVED_IMPACT_PROVIDER_FAILED',
    message: error?.message || String(error),
    impacted: [],
    unrelated: [],
    summary: { impactedArtifacts: 0 },
    suggestion: null,
  };
}

function normalizeReport(provider, report) {
  if (!report || typeof report !== 'object') {
    return {
      ...providerFailure(provider, new Error('provider 返回值必须是对象')),
      code: 'DERIVED_IMPACT_PROVIDER_INVALID_REPORT',
    };
  }

  const impacted = Array.isArray(report.impacted) ? report.impacted : [];
  return {
    schema: DERIVED_IMPACT_PROVIDER_SCHEMA,
    ok: report.ok !== false,
    available: report.available !== false,
    id: provider.id,
    aggregate: provider.aggregate,
    impacted,
    unrelated: Array.isArray(report.unrelated) ? report.unrelated : [],
    summary: {
      impactedArtifacts: impacted.length,
      ...(report.summary && typeof report.summary === 'object' ? report.summary : {}),
    },
    suggestion: report.suggestion || null,
    ...report,
    // 固定身份字段，防止 provider 用返回体覆盖注册 id/aggregate。
    id: provider.id,
    aggregate: provider.aggregate,
  };
}

/**
 * 派生影响 provider 注册表。默认同步收集；若未来 provider 返回 Promise，
 * collectAsync 会等待，而同步 collect 遇到 Promise 会给出明确协议错误。
 */
export class DerivedImpactRegistry {
  constructor(providers = []) {
    this.providers = new Map();
    for (const provider of providers) this.register(provider);
  }

  register(provider) {
    const normalized = normalizeProvider(provider);
    if (normalized.error) {
      throw new Error(`[DerivedImpactRegistry] ${normalized.error}`);
    }
    if (this.providers.has(normalized.id)) {
      throw new Error(`[DerivedImpactRegistry] provider id 重复：${normalized.id}`);
    }
    this.providers.set(normalized.id, normalized);
    try {
      this.reorderByDependencies();
    } catch (error) {
      this.providers.delete(normalized.id);
      this.reorderByDependencies();
      throw error;
    }
    return this;
  }

  /**
   * WP13-A：按 provider.dependsOn 稳定拓扑排序（Map 插入顺序即执行顺序）。
   * 未知依赖忽略；环抛 DERIVED_PROVIDER_DEPENDENCY_CYCLE。
   */
  reorderByDependencies() {
    const ordered = [];
    const visiting = new Set();
    const done = new Set();
    const visit = (id) => {
      if (done.has(id)) return;
      if (visiting.has(id)) {
        const error = new Error(`[DerivedImpactRegistry] provider 依赖成环：${id}`);
        error.code = 'DERIVED_PROVIDER_DEPENDENCY_CYCLE';
        throw error;
      }
      visiting.add(id);
      const provider = this.providers.get(id);
      for (const dep of provider.dependsOn) {
        if (this.providers.has(dep)) visit(dep);
      }
      visiting.delete(id);
      done.add(id);
      ordered.push(provider);
    };
    for (const id of this.providers.keys()) visit(id);
    this.providers = new Map(ordered.map((provider) => [provider.id, provider]));
    return this;
  }

  unregister(id) {
    const removed = this.providers.delete(String(id));
    if (removed) this.reorderByDependencies();
    return removed;
  }

  list() {
    return [...this.providers.values()].map(({ id, aggregate }) => ({ id, aggregate }));
  }

  collect(host, context) {
    const reports = [];
    for (const provider of this.providers.values()) {
      try {
        const report = provider.collect(host, context);
        if (report && typeof report.then === 'function') {
          reports.push(providerFailure(
            provider,
            new Error('同步 registry.collect 不支持 async provider，请使用 collectAsync'),
          ));
        } else {
          reports.push(normalizeReport(provider, report));
        }
      } catch (error) {
        reports.push(providerFailure(provider, error));
      }
    }
    return finalizeCollection(reports);
  }

  async collectAsync(host, context) {
    const reports = [];
    for (const provider of this.providers.values()) {
      try {
        const report = await provider.collect(host, context);
        reports.push(normalizeReport(provider, report));
      } catch (error) {
        reports.push(providerFailure(provider, error));
      }
    }
    return finalizeCollection(reports);
  }
}

function finalizeCollection(providers) {
  const failed = providers.filter((item) => item.ok === false || item.available === false);
  const impactedArtifacts = providers.reduce(
    (total, item) => total + (Number(item.summary?.impactedArtifacts) || item.impacted?.length || 0),
    0,
  );

  return {
    schema: DERIVED_IMPACT_COLLECTION_SCHEMA,
    ok: failed.length === 0,
    partial: failed.length > 0 && failed.length < providers.length,
    providerCount: providers.length,
    availableCount: providers.length - failed.length,
    failedCount: failed.length,
    impactedArtifacts,
    providers,
  };
}

export function createDerivedImpactRegistry(providers = []) {
  return new DerivedImpactRegistry(providers);
}
