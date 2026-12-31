#!/usr/bin/env node
/**
 * P-w11-derived-impact-registry.mjs — W11 WP08-C3g
 *
 * C3f 只有 W10 一个影响判断；C3g 验证通用 provider 注册/收集协议。
 * 这里不伪造“接触窗/root 已接入”，只验证未来只读派生域可按同一协议扩展，
 * 且单个 provider 抛错不会拖垮其他域或回滚已成功的 W9 结果。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');

const registryMod = await import(
  withAssetVersion(pathToFileURL(`${ROOT}/js/derived-impact-registry.mjs`).href)
);
const impact = await import(
  withAssetVersion(pathToFileURL(`${ROOT}/js/w9-derived-impact.mjs`).href)
);
const w10Provider = await import(
  withAssetVersion(pathToFileURL(`${ROOT}/js/w10-derived-impact-provider.mjs`).href)
);

let passed = 0;
function ok(condition, label, detail = '') {
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${label}`);
}

const batch = {
  batchKey: 'batch-1',
  receipt: {
    committedAt: '2026-12-23T00:00:00.000Z',
    executed: [{
      target: { id: 'node-a', nodeId: 'node-a', targetType: 'track' },
      shifted: [{ nodeId: 'node-b' }],
    }],
  },
};

// 01：默认 registry 只注册当前已核实的 W10 provider，不假装已有其他域。
{
  const registry = impact.createDefaultW9ImpactRegistry();
  const list = registry.list();
  ok(list.length === 1, 'C3G-REG-01a 默认仅一个真实 provider', JSON.stringify(list));
  ok(list[0].id === 'w10-bake' && list[0].aggregate === 'w10Combat',
    'C3G-REG-01b W10 provider 身份稳定');
  ok(w10Provider.w10BakeImpactProvider.id === 'w10-bake',
    'C3G-REG-01c provider 模块导出可复用定义');
}

// 02：上下文统一提取节点、批次和全局范围。
{
  const context = impact.createW9ImpactContext(batch);
  ok(context.schema === 'voxel.w9-derived-impact-context/v1',
    'C3G-CTX-02a context schema 稳定');
  ok(context.changedNodeIds.join(',') === 'node-a,node-b',
    'C3G-CTX-02b 收集 target/shifted 节点');
  ok(context.changedNodeIdSet instanceof Set && context.changedNodeIdSet.has('node-a'),
    'C3G-CTX-02c 提供 Set 便于 provider 求交集');
  ok(context.attribution === 'endpoint-intersection' && context.batchKey === 'batch-1',
    'C3G-CTX-02d 归因方式与 batchKey 进入上下文');

  const globalContext = impact.createW9ImpactContext({
    receipt: { executed: [{ target: { targetType: 'playback-policy' } }] },
  });
  ok(globalContext.globalScope === true && globalContext.attribution === 'global-w9-scope',
    'C3G-CTX-02e 全局播放策略目标被识别为全局影响');

  const unresolved = impact.createW9ImpactContext({ receipt: { executed: [] } });
  ok(unresolved.attribution === 'unresolved-targets',
    'C3G-CTX-02f 无节点且非全局时不伪造端点归因');
}

// 03：自定义只读 provider 可接入，并收到同一 host/context。
{
  let receivedHost = null;
  let receivedContext = null;
  const custom = {
    id: 'contact-window',
    aggregate: 'contactWindows',
    collect(host, context) {
      receivedHost = host;
      receivedContext = context;
      return {
        available: true,
        impacted: [{ artifactId: 'cw-1', nodeIds: context.changedNodeIds }],
        summary: { impactedWindows: 1 },
        suggestion: { method: 'contact.align', params: { edgeIds: ['cw-1'] } },
      };
    },
  };

  const host = { tracks: [] };
  const report = impact.buildW9DerivedImpact(host, batch, { providers: [custom] });

  ok(report.schema === impact.W9_DERIVED_IMPACT_SCHEMA,
    'C3G-EXT-03a 顶层报告 schema 不变');
  ok(report.providerCount === 1 && report.domains[0].id === 'contact-window',
    'C3G-EXT-03b 自定义域出现在 domains');
  ok(report.domainSummaries.contactWindows.impactedWindows === 1,
    'C3G-EXT-03c 域 summary 按 aggregate 归档');
  ok(report.suggestions[0].method === 'contact.align'
    && report.suggestions[0].providerId === 'contact-window',
  'C3G-EXT-03d 多域建议带 provider 来源');
  ok(receivedHost === host && receivedContext.batchKey === 'batch-1',
    'C3G-EXT-03e provider 收到 host 与统一上下文');
  ok(report.impacted.length === 0 && report.suggestion === null,
    'C3G-EXT-03f 未注册 W10 时兼容投影为空而不是读取错域');
}

// 04：注册协议错误显式失败，不允许匿名/重复/无 collect provider。
{
  assert.throws(
    () => impact.createDerivedImpactRegistry([{ collect() {} }]),
    /稳定 id/,
    'C3G-REG-04a 缺少 id 抛错',
  );
  assert.throws(
    () => impact.createDerivedImpactRegistry([{ id: 'x' }]),
    /collect/,
    'C3G-REG-04b 缺少 collect 抛错',
  );
  assert.throws(
    () => impact.createDerivedImpactRegistry([
      { id: 'x', collect() { return {}; } },
      { id: 'x', collect() { return {}; } },
    ]),
    /重复/,
    'C3G-REG-04c 重复 id 抛错',
  );

  const registry = impact.createDerivedImpactRegistry();
  ok(registry.list().length === 0, 'C3G-REG-04d 空 registry 可用');
  registry.register({ id: 'once', collect: () => ({}) });
  ok(registry.unregister('once') === true && registry.list().length === 0,
    'C3G-REG-04e 支持注销 provider');
}

// 05：provider 抛错被隔离；W9 成功结果不被影响报告拖成失败。
{
  const good = {
    id: 'good-domain',
    aggregate: 'good',
    collect() {
      return { impacted: [{ id: 'g1' }], summary: { impactedArtifacts: 1 } };
    },
  };
  const bad = {
    id: 'bad-domain',
    aggregate: 'bad',
    collect() {
      const error = new Error('boom');
      error.code = 'BOOM';
      throw error;
    },
  };

  const registry = impact.createDerivedImpactRegistry([good, bad]);
  const collection = registry.collect({}, impact.createW9ImpactContext(batch));

  ok(collection.ok === false && collection.partial === true,
    'C3G-FAIL-05a 部分失败标记 partial', JSON.stringify(collection));
  ok(collection.availableCount === 1 && collection.failedCount === 1,
    'C3G-FAIL-05b 成功/失败计数正确');

  const failed = collection.providers.find((item) => item.id === 'bad-domain');
  ok(failed.ok === false && failed.code === 'BOOM' && failed.impacted.length === 0,
    'C3G-FAIL-05c 异常转换为结构化域错误');

  const w9Result = { ok: true, batchKey: 'batch-1', receipt: batch.receipt };
  const attached = impact.withW9DerivedImpact({}, w9Result, { registry });
  ok(attached.ok === true && attached.derivedImpact.partial === true,
    'C3G-FAIL-05d W9 提交仍为成功，影响报告只标记 provider 部分失败');
  ok(w9Result.derivedImpact === undefined,
    'C3G-FAIL-05e 不原地修改原 W9 result');
}

// 06：async provider 可通过 collectAsync 收集；同步 registry 明确拒绝 Promise。
{
  const asyncProvider = {
    id: 'async-domain',
    async collect() {
      return { impacted: [{ id: 'a1' }], summary: { impactedArtifacts: 1 } };
    },
  };
  const registry = impact.createDerivedImpactRegistry([asyncProvider]);
  const asyncCollection = await registry.collectAsync({}, impact.createW9ImpactContext(batch));
  ok(asyncCollection.ok === true && asyncCollection.impactedArtifacts === 1,
    'C3G-ASYNC-06a collectAsync 支持未来异步只读 provider');

  const syncCollection = registry.collect({}, impact.createW9ImpactContext(batch));
  ok(syncCollection.ok === false
    && syncCollection.providers[0].code === 'DERIVED_IMPACT_PROVIDER_FAILED',
  'C3G-ASYNC-06b 同步收集不静默等待 Promise');
}

// 07：provider 返回非对象或缺失数组时归一化，避免命令面 JSON 崩溃。
{
  const registry = impact.createDerivedImpactRegistry([
    { id: 'weird', collect: () => null },
  ]);
  const collection = registry.collect({}, impact.createW9ImpactContext(batch));
  ok(collection.ok === false
    && collection.providers[0].code === 'DERIVED_IMPACT_PROVIDER_INVALID_REPORT'
    && Array.isArray(collection.providers[0].impacted),
  'C3G-NORMALIZE-07a 非法报告转为错误且 impacted 为数组');
}

console.log(`\nW11 WP08-C3g derived impact registry: ${passed} passed, 0 failed`);
