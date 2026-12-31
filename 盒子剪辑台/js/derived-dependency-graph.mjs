/**
 * W11 WP13-A：派生依赖图与失效传播内核（浏览器/Node 共用，只读纯函数）。
 *
 * 目标不是再造一套派生计算，而是先把“变更源 → 中间投影/命令真源 → 派生快照/影响视图”
 * 的关系显式登记为可校验 DAG，供后续 provider、事务和缓存失效共用：
 *   - 只有真实存在可持久化快照、稳定指纹与显式修复命令的域，才允许标 providerReady +
 *     providerMode='persisted-snapshot'（当前事实：仅 w10-bake）；
 *   - 已有只读影响 provider、但镜头 sidecar 还没有“过期指纹”的域，标
 *     providerMode='impact-only'（w9-coverage-cuts / w8-convergence-schedule）；
 *   - 接触对齐是显式命令真源、root 是播放期纯函数、propScript 是作者事件编译、
 *     字幕是作者数据：不为了填 registry 把它们伪装成过期快照。
 *
 * 提供：
 *   - validateDerivedDependencyGraph / createDerivedDependencyGraph
 *   - topologicalNodeOrder
 *   - collectDownstreamNodeIds
 *   - classifyChangedNodeIdsToDomains
 *   - buildDerivedInvalidationPlan
 *
 * 约束：浏览器安全——不 import node:* / ../lib/ / DOM；不写 host；不执行修复。
 */

export const DERIVED_DEPENDENCY_GRAPH_SCHEMA = 'voxel.derived-dependency-graph/v1';
export const DERIVED_INVALIDATION_PLAN_SCHEMA = 'voxel.derived-invalidation-plan/v1';

export const DERIVED_NODE_KINDS = Object.freeze({
  SOURCE_AGGREGATE: 'source-aggregate',
  LIVE_PROJECTION: 'live-projection',
  LIVE_COMPUTATION: 'live-computation',
  COMMAND_SOURCE: 'command-source',
  COMMAND_OUTPUT: 'command-output',
  PERSISTED_SNAPSHOT: 'persisted-snapshot',
  AUTHORING_DATA: 'authoring-data',
});

const VALID_PROVIDER_MODES = new Set(['persisted-snapshot', 'impact-only']);

function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
}

function freezeNode(node) {
  return Object.freeze({
    ...node,
    dependsOn: Object.freeze([...(node.dependsOn || [])]),
    snapshot: node.snapshot ? Object.freeze({ ...node.snapshot }) : null,
  });
}

/**
 * 当前代码库的派生域事实表（以 WP09-A 审计为准，不为填 registry 虚构快照）。
 * 顺序即独立节点时的稳定拓扑序。
 */
export const DEFAULT_DERIVED_DEPENDENCY_NODES = Object.freeze([
  freezeNode({
    id: 'w9-timing-batch',
    title: 'W9 时间编辑批次',
    kind: DERIVED_NODE_KINDS.SOURCE_AGGREGATE,
    aggregate: 'w9Batch',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: [],
    snapshot: null,
    notProviderReason: 'change-source-not-derived',
  }),
  freezeNode({
    id: 'action-timing',
    title: '动作时长/播放策略投影',
    kind: DERIVED_NODE_KINDS.LIVE_PROJECTION,
    aggregate: 'timelineProjection',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: ['w9-timing-batch'],
    snapshot: null,
    notProviderReason: 'live-projection-no-persisted-snapshot',
  }),
  freezeNode({
    id: 'subtitle-caption',
    title: '字幕/对白数据',
    kind: DERIVED_NODE_KINDS.AUTHORING_DATA,
    aggregate: 'subtitles',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: [],
    snapshot: null,
    notProviderReason: 'authoring-data-not-derived',
  }),
  freezeNode({
    id: 'prop-script',
    title: '道具事件时间编译',
    kind: DERIVED_NODE_KINDS.LIVE_COMPUTATION,
    aggregate: 'propScript',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: ['action-timing'],
    snapshot: null,
    notProviderReason: 'playback-compile-no-persisted-snapshot',
  }),
  freezeNode({
    id: 'root-pose',
    title: 'root 位移补偿（播放期纯函数）',
    kind: DERIVED_NODE_KINDS.LIVE_COMPUTATION,
    aggregate: 'rootPose',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: ['action-timing'],
    snapshot: null,
    notProviderReason: 'live-pure-function-no-persisted-snapshot',
  }),
  freezeNode({
    id: 'contact-alignment',
    title: '接触时刻对齐（显式命令真源）',
    kind: DERIVED_NODE_KINDS.COMMAND_SOURCE,
    aggregate: 'contactAlignment',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: ['action-timing'],
    snapshot: null,
    notProviderReason: 'explicit-align-command-not-stale-snapshot',
  }),
  freezeNode({
    id: 'w10-bake',
    title: 'W10 战斗派生 bake 快照',
    kind: DERIVED_NODE_KINDS.PERSISTED_SNAPSHOT,
    aggregate: 'w10Combat',
    providerId: 'w10-bake',
    providerMode: 'persisted-snapshot',
    providerReady: true,
    dependsOn: ['action-timing', 'contact-alignment'],
    snapshot: {
      container: 'w10Combat.edges[].bake',
      fingerprint: 'isCombatBakeCurrent',
      repairCommand: 'combat.repairDerived',
      producer: 'js/w10-derived-status.mjs',
    },
    notProviderReason: null,
  }),
  freezeNode({
    id: 'camera-coverage',
    title: '覆盖镜头输出（sidecar）',
    kind: DERIVED_NODE_KINDS.COMMAND_OUTPUT,
    aggregate: 'w9Coverage',
    providerId: 'w9-coverage-cuts',
    providerMode: 'impact-only',
    providerReady: true,
    dependsOn: ['action-timing', 'subtitle-caption'],
    snapshot: null,
    notProviderReason: 'camera-sidecar-has-no-stale-fingerprint-impact-only',
  }),
  freezeNode({
    id: 'camera-schedule',
    title: '汇流调度镜头/走位输出（sidecar）',
    kind: DERIVED_NODE_KINDS.COMMAND_OUTPUT,
    aggregate: 'w8Schedule',
    providerId: 'w8-convergence-schedule',
    providerMode: 'impact-only',
    providerReady: true,
    dependsOn: ['action-timing', 'root-pose'],
    snapshot: null,
    notProviderReason: 'camera-placement-has-no-stale-fingerprint-impact-only',
  }),
  freezeNode({
    id: 'camera-manual',
    title: '手工镜头',
    kind: DERIVED_NODE_KINDS.AUTHORING_DATA,
    aggregate: 'cameraManual',
    providerId: null,
    providerMode: null,
    providerReady: false,
    dependsOn: [],
    snapshot: null,
    notProviderReason: 'manual-authoring-data',
  }),
]);

function graphError(code, message, detail = null) {
  const error = new Error(`[derived-dependency-graph] ${message}`);
  error.code = code;
  if (detail) error.detail = detail;
  return error;
}

/**
 * 校验节点表并返回稳定拓扑序；未知依赖、重复 id、非法 kind/providerMode、环都明确报错。
 */
export function validateDerivedDependencyGraph(nodes = DEFAULT_DERIVED_DEPENDENCY_NODES) {
  const errors = [];
  const list = Array.isArray(nodes) ? nodes : [];
  if (!list.length) errors.push({ code: 'empty-graph', message: '依赖图至少需要一个节点' });

  const byId = new Map();
  const normalized = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      errors.push({ code: 'invalid-node', message: '节点必须是对象' });
      continue;
    }
    const id = String(raw.id || '').trim();
    if (!id) {
      errors.push({ code: 'node-id-required', message: '节点缺少 id' });
      continue;
    }
    if (byId.has(id)) {
      errors.push({ code: 'duplicate-node-id', nodeId: id, message: `节点 id 重复：${id}` });
      continue;
    }
    const kind = String(raw.kind || '');
    if (!Object.values(DERIVED_NODE_KINDS).includes(kind)) {
      errors.push({ code: 'invalid-node-kind', nodeId: id, kind, message: `未知节点类型：${kind}` });
    }
    const providerId = raw.providerId ? String(raw.providerId) : null;
    const providerMode = raw.providerMode ? String(raw.providerMode) : null;
    if (providerMode && !VALID_PROVIDER_MODES.has(providerMode)) {
      errors.push({ code: 'invalid-provider-mode', nodeId: id, providerMode, message: `未知 providerMode：${providerMode}` });
    }
    if (providerMode && !providerId) {
      errors.push({ code: 'provider-mode-without-id', nodeId: id, message: 'providerMode 需要 providerId' });
    }
    if (providerId && !providerMode) {
      errors.push({ code: 'provider-id-without-mode', nodeId: id, message: 'providerId 需要 providerMode' });
    }
    const node = {
      ...raw,
      id,
      kind,
      aggregate: raw.aggregate ? String(raw.aggregate) : null,
      providerId,
      providerMode,
      providerReady: raw.providerReady === true && Boolean(providerId),
      dependsOn: asStringArray(raw.dependsOn),
      snapshot: raw.snapshot && typeof raw.snapshot === 'object' ? { ...raw.snapshot } : null,
      notProviderReason: raw.notProviderReason ? String(raw.notProviderReason) : null,
    };
    if (node.providerReady && node.providerMode === 'persisted-snapshot' && !node.snapshot) {
      errors.push({ code: 'persisted-snapshot-needs-metadata', nodeId: id, message: '持久化派生快照必须声明 snapshot 元数据' });
    }
    if (!node.providerReady && node.kind === DERIVED_NODE_KINDS.PERSISTED_SNAPSHOT) {
      errors.push({ code: 'persisted-snapshot-without-provider', nodeId: id, message: '持久化派生快照必须提供 provider' });
    }
    byId.set(id, node);
    normalized.push(node);
  }

  for (const node of normalized) {
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        errors.push({ code: 'unknown-dependency', nodeId: node.id, dependency: dep, message: `${node.id} 依赖未知节点 ${dep}` });
      }
      if (dep === node.id) {
        errors.push({ code: 'self-dependency', nodeId: node.id, message: `${node.id} 不能依赖自身` });
      }
    }
  }

  // Kahn 稳定拓扑：每次从输入顺序里取第一个入度为 0 的节点。
  const indegree = new Map(normalized.map((node) => [node.id, 0]));
  const dependents = new Map(normalized.map((node) => [node.id, []]));
  for (const node of normalized) {
    for (const dep of node.dependsOn) {
      if (!byId.has(dep) || dep === node.id) continue;
      indegree.set(node.id, (indegree.get(node.id) || 0) + 1);
      dependents.get(dep).push(node.id);
    }
  }
  const order = [];
  const visited = new Set();
  while (order.length < normalized.length) {
    let picked = null;
    for (const node of normalized) {
      if (!visited.has(node.id) && (indegree.get(node.id) || 0) === 0) {
        picked = node;
        break;
      }
    }
    if (!picked) break;
    visited.add(picked.id);
    order.push(picked.id);
    for (const next of dependents.get(picked.id) || []) {
      indegree.set(next, (indegree.get(next) || 0) - 1);
    }
  }
  if (order.length !== normalized.length) {
    const cycleNodes = normalized.filter((node) => !visited.has(node.id)).map((node) => node.id);
    errors.push({ code: 'dependency-cycle', nodeIds: cycleNodes, message: `依赖图存在环：${cycleNodes.join(' -> ')}` });
  }

  return {
    ok: errors.length === 0,
    errors,
    order,
    nodeCount: normalized.length,
  };
}

/**
 * 创建不可变依赖图对象；校验失败抛带 code 的 Error。
 */
export function createDerivedDependencyGraph(nodes = DEFAULT_DERIVED_DEPENDENCY_NODES) {
  const validation = validateDerivedDependencyGraph(nodes);
  if (!validation.ok) {
    throw graphError('DERIVED_DEPENDENCY_GRAPH_INVALID', validation.errors.map((item) => item.message).join('; '), validation.errors);
  }
  const normalized = nodes.map((raw) => freezeNode({
    ...raw,
    id: String(raw.id),
    providerId: raw.providerId ? String(raw.providerId) : null,
    providerMode: raw.providerMode ? String(raw.providerMode) : null,
    providerReady: raw.providerReady === true && Boolean(raw.providerId),
    dependsOn: asStringArray(raw.dependsOn),
    snapshot: raw.snapshot && typeof raw.snapshot === 'object' ? { ...raw.snapshot } : null,
  }));
  const byId = Object.freeze(Object.fromEntries(normalized.map((node) => [node.id, node])));
  return Object.freeze({
    schema: DERIVED_DEPENDENCY_GRAPH_SCHEMA,
    nodes: Object.freeze(normalized),
    byId,
    order: Object.freeze(validation.order),
  });
}

export const DEFAULT_DERIVED_DEPENDENCY_GRAPH = createDerivedDependencyGraph();

function asGraph(graphOrNodes) {
  if (graphOrNodes && graphOrNodes.schema === DERIVED_DEPENDENCY_GRAPH_SCHEMA && graphOrNodes.byId) return graphOrNodes;
  return createDerivedDependencyGraph(graphOrNodes || DEFAULT_DERIVED_DEPENDENCY_NODES);
}

export function topologicalNodeOrder(graphOrNodes = DEFAULT_DERIVED_DEPENDENCY_GRAPH) {
  return [...asGraph(graphOrNodes).order];
}

/**
 * 给定种子域，返回包含种子及所有传递下游的拓扑序。
 */
export function collectDownstreamNodeIds(graphOrNodes, seedIds = []) {
  const graph = asGraph(graphOrNodes);
  const seeds = asStringArray(seedIds).filter((id) => Boolean(graph.byId[id]));
  const children = new Map(graph.nodes.map((node) => [node.id, []]));
  for (const node of graph.nodes) {
    for (const dep of node.dependsOn) {
      if (children.has(dep)) children.get(dep).push(node.id);
    }
  }
  const reachable = new Set(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const current = queue.shift();
    for (const child of children.get(current) || []) {
      if (reachable.has(child)) continue;
      reachable.add(child);
      queue.push(child);
    }
  }
  return {
    seeds,
    affectedNodeIds: graph.order.filter((id) => reachable.has(id)),
    downstreamOnlyNodeIds: graph.order.filter((id) => reachable.has(id) && !seeds.includes(id)),
  };
}

/**
 * 把 W9 changedNodeIds 按 host 现有对象映射到派生域。
 * 不存在的 id（例如 undo 删除后的节点）进入 unresolved，不做过度猜测。
 */
export function classifyChangedNodeIdsToDomains(host, changedNodeIds = []) {
  const ids = new Set(asStringArray(changedNodeIds));
  const domains = new Set();
  const unresolved = [];
  if (!ids.size) return { domains: [], unresolved: [] };
  if (!host || typeof host !== 'object') {
    return { domains: [], unresolved: [...ids].sort() };
  }
  for (const track of host.tracks || []) {
    for (const node of track?.nodes || []) {
      if (node && ids.has(node.id)) domains.add('action-timing');
    }
  }
  for (const subtitle of host.subtitles || []) {
    if (subtitle && ids.has(subtitle.id)) domains.add('subtitle-caption');
  }
  for (const node of host.cameraTrack?.nodes || []) {
    if (!node || !ids.has(node.id)) continue;
    if (node.w9CoverageKey || node.w9Coverage) domains.add('camera-coverage');
    else if (node.seqStepKey || node.recipePlacementKey || node.recipeSourceKey) domains.add('camera-schedule');
    else domains.add('camera-manual');
  }
  const mappedIds = collectMappedIds(host, ids);
  for (const id of ids) {
    if (!mappedIds.has(id)) unresolved.push(id);
  }
  return { domains: [...domains].sort(), unresolved: unresolved.sort() };
}

function collectMappedIds(host, ids) {
  const mapped = new Set();
  for (const track of host.tracks || []) {
    for (const node of track?.nodes || []) {
      if (node && ids.has(node.id)) mapped.add(node.id);
    }
  }
  for (const subtitle of host.subtitles || []) {
    if (subtitle && ids.has(subtitle.id)) mapped.add(subtitle.id);
  }
  for (const node of host.cameraTrack?.nodes || []) {
    if (node && ids.has(node.id)) mapped.add(node.id);
  }
  return mapped;
}

function nodeAction(node, registeredSet) {
  if (node.providerReady && node.providerId) {
    const status = registeredSet === null
      ? 'not-checked'
      : (registeredSet.has(node.providerId) ? 'registered' : 'graph-ready-not-registered');
    return {
      action: node.providerMode === 'persisted-snapshot' ? 'mark-stale-and-collect' : 'collect-impact',
      status,
      reason: node.providerMode === 'persisted-snapshot' ? 'persisted-snapshot-stale-check' : 'impact-view-only',
    };
  }
  if (node.kind === DERIVED_NODE_KINDS.SOURCE_AGGREGATE) {
    return { action: 'change-source', status: 'not-applicable', reason: node.notProviderReason || 'change-source' };
  }
  if (node.kind === DERIVED_NODE_KINDS.COMMAND_SOURCE) {
    return { action: 'manual-command-only', status: 'not-applicable', reason: node.notProviderReason || 'command-source' };
  }
  if (node.kind === DERIVED_NODE_KINDS.LIVE_COMPUTATION || node.kind === DERIVED_NODE_KINDS.LIVE_PROJECTION) {
    return { action: 'recompute-on-demand', status: 'not-applicable', reason: node.notProviderReason || 'live-computation' };
  }
  if (node.kind === DERIVED_NODE_KINDS.AUTHORING_DATA) {
    return { action: 'source-data', status: 'not-applicable', reason: node.notProviderReason || 'authoring-data' };
  }
  if (node.kind === DERIVED_NODE_KINDS.COMMAND_OUTPUT) {
    return { action: 'manual-command-only', status: 'not-applicable', reason: node.notProviderReason || 'command-output' };
  }
  return { action: 'no-provider', status: 'not-applicable', reason: node.notProviderReason || 'no-provider' };
}

/**
 * 基于 W9 变更上下文生成只读失效传播计划。
 * options:
 *   - host：用于 changedNodeIds → 派生域分类
 *   - changedDomainIds：显式种子域（优先于 host 分类）
 *   - registeredProviderIds：已注册 provider id 列表；不传则 status='not-checked'
 *   - graph：自定义依赖图
 */
export function buildDerivedInvalidationPlan(graphOrNodes, context = {}, options = {}) {
  const graph = asGraph(graphOrNodes || DEFAULT_DERIVED_DEPENDENCY_GRAPH);
  const changedNodeIds = asStringArray(context.changedNodeIds);
  const globalScope = context.globalScope === true;
  const registeredSet = Array.isArray(options.registeredProviderIds)
    ? new Set(options.registeredProviderIds.map(String))
    : null;

  let seeds = [];
  let unresolved = [];
  if (globalScope) {
    seeds = [...graph.order];
  } else if (Array.isArray(options.changedDomainIds) && options.changedDomainIds.length) {
    seeds = asStringArray(options.changedDomainIds).filter((id) => Boolean(graph.byId[id]));
  } else {
    const classified = classifyChangedNodeIdsToDomains(options.host, changedNodeIds);
    seeds = classified.domains.filter((id) => Boolean(graph.byId[id]));
    unresolved = classified.unresolved;
  }

  const closure = collectDownstreamNodeIds(graph, seeds);
  const actions = closure.affectedNodeIds.map((nodeId) => {
    const node = graph.byId[nodeId];
    const detail = nodeAction(node, registeredSet);
    return {
      nodeId,
      title: node.title,
      kind: node.kind,
      aggregate: node.aggregate,
      isSeed: closure.seeds.includes(nodeId),
      providerId: node.providerId,
      providerMode: node.providerMode,
      providerReady: node.providerReady,
      ...detail,
    };
  });

  const providerOrder = [];
  for (const action of actions) {
    if (!action.providerId || !action.providerReady) continue;
    if (!providerOrder.includes(action.providerId)) providerOrder.push(action.providerId);
  }
  const registeredProviderOrder = registeredSet === null
    ? []
    : providerOrder.filter((id) => registeredSet.has(id));
  const staleSnapshotDomains = actions
    .filter((item) => item.providerMode === 'persisted-snapshot')
    .map((item) => item.nodeId);
  const unsupportedDomains = actions
    .filter((item) => !item.providerReady)
    .map((item) => ({ nodeId: item.nodeId, kind: item.kind, action: item.action, reason: item.reason }));

  return {
    schema: DERIVED_INVALIDATION_PLAN_SCHEMA,
    graphSchema: graph.schema,
    ok: true,
    changedNodeIds,
    globalScope,
    seedDomains: closure.seeds,
    affectedNodeIds: closure.affectedNodeIds,
    unresolvedChangedNodeIds: unresolved,
    actions,
    providerOrder,
    registeredProviderOrder,
    staleSnapshotDomains,
    unsupportedDomains,
    summary: {
      affectedNodes: actions.length,
      providerNodes: providerOrder.length,
      registeredProviderNodes: registeredProviderOrder.length,
      staleSnapshotNodes: staleSnapshotDomains.length,
      unsupportedNodes: unsupportedDomains.length,
      unresolvedChangedNodes: unresolved.length,
    },
  };
}