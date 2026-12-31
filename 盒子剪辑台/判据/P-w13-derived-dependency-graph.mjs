#!/usr/bin/env node
/**
 * P-w13-derived-dependency-graph.mjs — WP13-A 派生依赖图与失效传播内核
 *
 * 验证三件事：
 * 1. 依赖图如实登记当前派生域事实：只有 w10-bake 是可持久化派生快照 provider；
 *    coverage/schedule 只读影响 provider 标 impact-only；contact/root/prop/字幕不伪装成过期快照。
 * 2. 下游闭包、失效动作、未映射 changedNodeIds、全局范围都按拓扑序给出且不写宿主。
 * 3. DerivedImpactRegistry 支持 provider.dependsOn 稳定拓扑排序、环拒绝；
 *    W9 derivedImpact 附加 dependencyPlan 且与默认/阶段注册表一致。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const graphMod = await import(pathToFileURL(`${ROOT}/js/derived-dependency-graph.mjs`).href);
const registryMod = await import(pathToFileURL(`${ROOT}/js/derived-impact-registry.mjs`).href);
const impact = await import(pathToFileURL(`${ROOT}/js/w9-derived-impact.mjs`).href);
const stage = await import(pathToFileURL(`${ROOT}/js/playback-stage-session.mjs`).href);

let passed = 0;
function ok(condition, label, detail = '') {
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${label}`);
}

const GRAPH_SOURCE = fs.readFileSync(path.join(ROOT, 'js/derived-dependency-graph.mjs'), 'utf8');

function makeHost() {
  return {
    tracks: [{ id: 'track-a', nodes: [{ id: 'a1' }, { id: 'a2' }] }],
    subtitles: [{ id: 's1', text: 'hi' }, { id: 's2', text: 'yo' }],
    cameraTrack: {
      nodes: [
        { id: 'c-cov', w9CoverageKey: 'cov:1' },
        { id: 'c-sched', seqStepKey: 'step:1' },
        { id: 'c-manual' },
      ],
    },
  };
}

// ── A. 静态边界与默认依赖图事实 ──────────────────────────────────────────
{
  ok(!/from\s+['"]node:|from\s+['"]\.\.\/lib\/|document\.|window\./.test(GRAPH_SOURCE),
    'A1 依赖图内核浏览器安全：不 import node/lib/DOM');
  ok(graphMod.DERIVED_DEPENDENCY_GRAPH_SCHEMA === 'voxel.derived-dependency-graph/v1'
    && graphMod.DERIVED_INVALIDATION_PLAN_SCHEMA === 'voxel.derived-invalidation-plan/v1',
  'A2 schema 常量稳定');

  const graph = graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH;
  ok(graph.nodes.length === 10 && graph.order.length === 10,
    'A3 默认图登记 10 个派生域并得到完整拓扑序', `${graph.nodes.length}/${graph.order.length}`);
  const index = new Map(graph.order.map((id, i) => [id, i]));
  const allDepsBefore = graph.nodes.every((node) => node.dependsOn.every((dep) => index.get(dep) < index.get(node.id)));
  ok(allDepsBefore, 'A4 拓扑序满足所有依赖先于下游');

  const w10 = graph.byId['w10-bake'];
  ok(w10.providerReady === true && w10.providerMode === 'persisted-snapshot'
    && w10.providerId === 'w10-bake' && w10.snapshot?.repairCommand === 'combat.repairDerived',
  'A5 w10-bake 是唯一持久化派生快照 provider 且带指纹/修复命令元数据');

  const coverage = graph.byId['camera-coverage'];
  const schedule = graph.byId['camera-schedule'];
  ok(coverage.providerReady === true && coverage.providerMode === 'impact-only' && coverage.snapshot === null
    && coverage.providerId === 'w9-coverage-cuts',
  'A6 coverage provider 如实标 impact-only（无过期快照指纹）');
  ok(schedule.providerReady === true && schedule.providerMode === 'impact-only' && schedule.snapshot === null
    && schedule.providerId === 'w8-convergence-schedule',
  'A7 schedule provider 如实标 impact-only（无过期快照指纹）');

  ok(graph.byId['contact-alignment'].kind === 'command-source' && graph.byId['contact-alignment'].providerReady === false,
    'A8 接触对齐是显式命令真源而非过期派生快照');
  ok(graph.byId['root-pose'].kind === 'live-computation' && graph.byId['prop-script'].kind === 'live-computation'
    && graph.byId['subtitle-caption'].kind === 'authoring-data' && graph.byId['camera-manual'].kind === 'authoring-data',
  'A9 root/propScript/字幕/手工镜头不伪装成 provider 快照域');

  const dup = graphMod.validateDerivedDependencyGraph([
    { id: 'x', kind: 'live-computation' },
    { id: 'x', kind: 'live-computation' },
  ]);
  ok(dup.ok === false && dup.errors.some((e) => e.code === 'duplicate-node-id'),
    'A10 校验拒绝重复节点 id');

  const unknown = graphMod.validateDerivedDependencyGraph([
    { id: 'x', kind: 'live-computation', dependsOn: ['missing'] },
  ]);
  ok(unknown.ok === false && unknown.errors.some((e) => e.code === 'unknown-dependency'),
    'A11 校验拒绝未知依赖');

  const cyclic = graphMod.validateDerivedDependencyGraph([
    { id: 'x', kind: 'live-computation', dependsOn: ['y'] },
    { id: 'y', kind: 'live-computation', dependsOn: ['x'] },
  ]);
  ok(cyclic.ok === false && cyclic.errors.some((e) => e.code === 'dependency-cycle'),
    'A12 校验拒绝依赖环');

  let cycleError = null;
  try {
    graphMod.createDerivedDependencyGraph([
      { id: 'x', kind: 'live-computation', dependsOn: ['y'] },
      { id: 'y', kind: 'live-computation', dependsOn: ['x'] },
    ]);
  } catch (error) {
    cycleError = error;
  }
  ok(cycleError?.code === 'DERIVED_DEPENDENCY_GRAPH_INVALID', 'A13 建图遇环抛结构化错误');

  const badSnapshot = graphMod.validateDerivedDependencyGraph([
    { id: 'snap', kind: 'persisted-snapshot', providerId: 'snap-p', providerMode: 'persisted-snapshot', providerReady: true, snapshot: null },
  ]);
  ok(badSnapshot.ok === false && badSnapshot.errors.some((e) => e.code === 'persisted-snapshot-needs-metadata'),
    'A14 持久化快照缺少 snapshot 元数据被拒绝');
}

// ── B. 下游闭包与拓扑序 ────────────────────────────────────────────────
{
  const graph = graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH;
  const fromAction = graphMod.collectDownstreamNodeIds(graph, ['action-timing']);
  const expected = ['action-timing', 'prop-script', 'root-pose', 'contact-alignment', 'w10-bake', 'camera-coverage', 'camera-schedule'];
  ok(fromAction.affectedNodeIds.join(',') === expected.join(','),
    'B1 action-timing 下游闭包完整且按拓扑序', fromAction.affectedNodeIds.join(','));

  const idx = new Map(fromAction.affectedNodeIds.map((id, i) => [id, i]));
  ok(idx.get('contact-alignment') < idx.get('w10-bake') && idx.get('action-timing') < idx.get('w10-bake')
    && idx.get('root-pose') < idx.get('camera-schedule'),
  'B2 闭包顺序满足 w10-bake ← contact-alignment/action-timing 与 schedule ← root-pose');

  const fromSubtitle = graphMod.collectDownstreamNodeIds(graph, ['subtitle-caption']);
  ok(fromSubtitle.affectedNodeIds.join(',') === 'subtitle-caption,camera-coverage',
    'B3 字幕变更只传播到 camera-coverage', fromSubtitle.affectedNodeIds.join(','));

  const fromContact = graphMod.collectDownstreamNodeIds(graph, ['contact-alignment']);
  ok(fromContact.affectedNodeIds.join(',') === 'contact-alignment,w10-bake',
    'B4 接触对齐变更只传播到 w10-bake');

  const fromW10 = graphMod.collectDownstreamNodeIds(graph, ['w10-bake']);
  ok(fromW10.affectedNodeIds.join(',') === 'w10-bake' && fromW10.downstreamOnlyNodeIds.length === 0,
    'B5 w10-bake 无下游（当前无其他域消费 bake 快照）');

  const unknown = graphMod.collectDownstreamNodeIds(graph, ['nope']);
  ok(unknown.seeds.length === 0 && unknown.affectedNodeIds.length === 0,
    'B6 未知种子被忽略而不伪造影响');
}

// ── C. host changedNodeIds → 派生域分类 ────────────────────────────────
{
  const host = makeHost();
  const a = graphMod.classifyChangedNodeIdsToDomains(host, ['a1']);
  ok(a.domains.join(',') === 'action-timing' && a.unresolved.length === 0, 'C1 动作节点映射 action-timing');
  const s = graphMod.classifyChangedNodeIdsToDomains(host, ['s1']);
  ok(s.domains.join(',') === 'subtitle-caption', 'C2 字幕节点映射 subtitle-caption');
  const c1 = graphMod.classifyChangedNodeIdsToDomains(host, ['c-cov']);
  const c2 = graphMod.classifyChangedNodeIdsToDomains(host, ['c-sched']);
  const c3 = graphMod.classifyChangedNodeIdsToDomains(host, ['c-manual']);
  ok(c1.domains.join(',') === 'camera-coverage' && c2.domains.join(',') === 'camera-schedule'
    && c3.domains.join(',') === 'camera-manual',
  'C3 coverage/schedule/manual 相机按 sidecar 键分类');
  const deleted = graphMod.classifyChangedNodeIdsToDomains(host, ['a1', 'gone']);
  ok(deleted.domains.join(',') === 'action-timing' && deleted.unresolved.join(',') === 'gone',
    'C4 已删除/未知节点进入 unresolved 而不是过度归因');
  const noHost = graphMod.classifyChangedNodeIdsToDomains(null, ['a1', 's1']);
  ok(noHost.domains.length === 0 && noHost.unresolved.join(',') === 'a1,s1',
    'C5 无 host 时 changedNodeIds 全部 unresolved');
}

// ── D. 失效传播计划 ────────────────────────────────────────────────────
{
  const host = makeHost();
  const context = { changedNodeIds: ['a1'], globalScope: false };
  const plan = graphMod.buildDerivedInvalidationPlan(graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH, context, {
    host,
    registeredProviderIds: ['w10-bake', 'w9-coverage-cuts', 'w8-convergence-schedule'],
  });
  ok(plan.ok === true && plan.schema === graphMod.DERIVED_INVALIDATION_PLAN_SCHEMA,
    'D1 计划 schema 稳定且 ok');
  ok(plan.seedDomains.join(',') === 'action-timing'
    && plan.affectedNodeIds.includes('w10-bake')
    && plan.affectedNodeIds.includes('camera-coverage')
    && plan.affectedNodeIds.includes('camera-schedule'),
  'D2 动作变更种子为 action-timing，下游覆盖 W10/coverage/schedule');
  ok(plan.providerOrder.join(',') === 'w10-bake,w9-coverage-cuts,w8-convergence-schedule'
    && plan.registeredProviderOrder.join(',') === 'w10-bake,w9-coverage-cuts,w8-convergence-schedule',
  'D3 provider 顺序按拓扑序且注册状态诚实', plan.providerOrder.join(','));
  ok(plan.staleSnapshotDomains.join(',') === 'w10-bake',
    'D4 受影响持久化快照域只有 w10-bake');
  const byId = Object.fromEntries(plan.actions.map((item) => [item.nodeId, item]));
  ok(byId['w10-bake'].action === 'mark-stale-and-collect' && byId['w10-bake'].status === 'registered'
    && byId['camera-coverage'].action === 'collect-impact' && byId['prop-script'].action === 'recompute-on-demand'
    && byId['contact-alignment'].action === 'manual-command-only',
  'D5 各节点失效动作区分：快照过期检查 / 影响收集 / 按需重算 / 显式命令');
  ok(plan.unsupportedDomains.some((d) => d.nodeId === 'prop-script' && d.reason === 'playback-compile-no-persisted-snapshot')
    && plan.unsupportedDomains.some((d) => d.nodeId === 'contact-alignment' && d.reason === 'explicit-align-command-not-stale-snapshot'),
  'D6 非 provider 域显式列出不支持原因');

  const partial = graphMod.buildDerivedInvalidationPlan(graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH, context, {
    host,
    registeredProviderIds: ['w10-bake'],
  });
  const partialCov = partial.actions.find((item) => item.nodeId === 'camera-coverage');
  ok(partial.registeredProviderOrder.join(',') === 'w10-bake'
    && partialCov.status === 'graph-ready-not-registered'
    && partial.providerOrder.includes('w9-coverage-cuts'),
  'D7 仅注册 W10 时 coverage/schedule 标 graph-ready-not-registered 而不冒充已注册');

  const globalPlan = graphMod.buildDerivedInvalidationPlan(graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH, {
    changedNodeIds: [], globalScope: true,
  }, { host, registeredProviderIds: ['w10-bake', 'w9-coverage-cuts', 'w8-convergence-schedule'] });
  ok(globalPlan.globalScope === true && globalPlan.affectedNodeIds.length === 10
    && globalPlan.summary.unresolvedChangedNodes === 0,
  'D8 全局范围传播到全部 10 个派生域');

  const deletedPlan = graphMod.buildDerivedInvalidationPlan(graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH, {
    changedNodeIds: ['gone'], globalScope: false,
  }, { host, registeredProviderIds: ['w10-bake'] });
  ok(deletedPlan.affectedNodeIds.length === 0 && deletedPlan.unresolvedChangedNodeIds.join(',') === 'gone',
    'D9 只有已删除节点时计划不伪造下游受影响的派生域');

  const explicit = graphMod.buildDerivedInvalidationPlan(graphMod.DEFAULT_DERIVED_DEPENDENCY_GRAPH, context, {
    host,
    changedDomainIds: ['camera-schedule'],
    registeredProviderIds: ['w10-bake', 'w8-convergence-schedule'],
  });
  ok(explicit.seedDomains.join(',') === 'camera-schedule'
    && explicit.affectedNodeIds.join(',') === 'camera-schedule',
  'D10 显式 changedDomainIds 优先于 host 分类');
}

// ── E. DerivedImpactRegistry provider.dependsOn 拓扑排序 ────────────────
{
  const exec = [];
  const makeProvider = (id, dependsOn = []) => ({
    id,
    aggregate: `agg-${id}`,
    dependsOn,
    collect: () => {
      exec.push(id);
      return { ok: true, impacted: [], summary: { impactedArtifacts: 0 } };
    },
  });

  const registry = registryMod.createDerivedImpactRegistry([
    makeProvider('p3', ['p2']),
    makeProvider('p2', ['p1']),
    makeProvider('p1'),
  ]);
  ok(registry.list().map((item) => item.id).join(',') === 'p1,p2,p3',
    'E1 先注册下游再注册依赖时按 dependsOn 稳定拓扑重排', JSON.stringify(registry.list()));
  ok(registry.list().every((item) => Object.keys(item).sort().join(',') === 'aggregate,id'),
    'E2 list 仍只暴露 {id, aggregate} 不泄漏内部 dependsOn');

  registry.collect({}, {});
  ok(exec.join(',') === 'p1,p2,p3', 'E3 collect 按依赖拓扑序执行 provider', exec.join(','));

  const cycleRegistry = registryMod.createDerivedImpactRegistry();
  cycleRegistry.register(makeProvider('a', ['b']));
  let cycleError = null;
  try {
    cycleRegistry.register(makeProvider('b', ['a']));
  } catch (error) {
    cycleError = error;
  }
  ok(cycleError?.code === 'DERIVED_PROVIDER_DEPENDENCY_CYCLE'
    && cycleRegistry.list().map((item) => item.id).join(',') === 'a',
  'E4 provider 环在 register 时拒绝且不留下半注册状态');

  const unknownDep = registryMod.createDerivedImpactRegistry([makeProvider('solo', ['not-registered'])]);
  ok(unknownDep.list().length === 1 && unknownDep.collect({}, {}).ok === true,
    'E5 未注册依赖被宽容忽略，不阻断单向 provider');

  const removable = registryMod.createDerivedImpactRegistry([
    makeProvider('b', ['a']), makeProvider('a'), makeProvider('c'),
  ]);
  ok(removable.unregister('b') === true && removable.list().map((item) => item.id).join(',') === 'a,c',
    'E6 注销 provider 后顺序保持稳定');
}

// ── F. W9 derivedImpact 门面接线 ────────────────────────────────────────
{
  const host = makeHost();
  const batch = {
    batchKey: 'wp13-batch',
    receipt: {
      committedAt: '2026-12-24T00:00:00.000Z',
      executed: [{ target: { id: 'a1', nodeId: 'a1', targetType: 'track' } }],
    },
  };
  const result = impact.buildW9DerivedImpact(host, batch);
  const plan = result.dependencyPlan;
  ok(plan?.schema === graphMod.DERIVED_INVALIDATION_PLAN_SCHEMA && plan.ok === true,
    'F1 默认 W9 derivedImpact 附带可序列化 dependencyPlan');
  ok(plan.registeredProviderOrder.join(',') === 'w10-bake'
    && plan.actions.find((item) => item.nodeId === 'w10-bake')?.status === 'registered'
    && plan.actions.find((item) => item.nodeId === 'camera-coverage')?.status === 'graph-ready-not-registered',
  'F2 默认注册表下只有 W10 标 registered，coverage/schedule 标 graph-ready-not-registered');
  ok(plan.seedDomains.join(',') === 'action-timing' && plan.summary.affectedNodes === 7,
    'F3 host 动作节点变更映射到 action-timing 并传播到 7 个受影响域', String(plan.summary.affectedNodes));
  ok(result.impacted !== undefined && result.summary && result.autoRepair === false
    && result.domains.every((domain) => domain.id === 'w10-bake'),
  'F4 dependencyPlan 不改变原 W10 兼容投影与不自动修复口径');

  const custom = impact.buildW9DerivedImpact(host, batch, {
    providers: [{ id: 'custom-domain', aggregate: 'custom', collect: () => ({ ok: true, impacted: [] }) }],
  });
  ok(custom.domains.length === 1 && custom.diagnosisSummary === null
    && custom.dependencyPlan.registeredProviderOrder.length === 0,
  'F5 自定义未登记 provider 不被依赖图冒充为已知派生域');

  const stageRegistry = stage.createStageDerivedImpactRegistry();
  const staged = impact.buildW9DerivedImpact(host, batch, { registry: stageRegistry });
  ok(staged.domains.length === 3 && staged.dependencyPlan.registeredProviderOrder.join(',')
    === 'w10-bake,w9-coverage-cuts,w8-convergence-schedule'
    && staged.dependencyPlan.summary.registeredProviderNodes === 3,
  'F6 阶段会话注册表三者全部标 registered 且顺序与阶段 provider 拓扑一致',
  staged.dependencyPlan.registeredProviderOrder.join(','));
}

console.log(`PASS P-w13-derived-dependency-graph: ${passed}/0`);
console.log(JSON.stringify({ judgment: 'P-w13-derived-dependency-graph', passed, failed: 0 }));
process.exit(0);