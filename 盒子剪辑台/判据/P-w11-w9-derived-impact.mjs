#!/usr/bin/env node
/**
 * P-w11-w9-derived-impact.mjs — W11 WP08-C3f
 *
 * W9 时间提交后只生成只读 W10 派生影响与显式修复建议，不自动 rebake/clear。
 * 覆盖纯影响归类、W9 操作适配、CLI command、project serve 与真实 CLI 子进程。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI_PATH = path.join(ROOT, 'cli.mjs');

const impact = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w9-derived-impact.mjs')).href)
);
const mutations = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href)
);
const timingCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href)
);
const timingCore = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href)
);
const derived = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-derived-status.mjs')).href)
);
const { createHeadlessCutPlayer } = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href)
);
const serve = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href)
);

let passed = 0;
function ok(condition, label, detail = '') {
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${label}`);
}

function durationOperation(nodeId, duration, key) {
  return {
    schema: 'voxel.w9-edit-op/v1',
    op: 'timing.setNodeDuration',
    idempotencyKey: key,
    target: { id: nodeId, nodeId, targetType: 'track' },
    args: { duration },
    risk: 'ripple',
  };
}

function durationPlan(nodeId, duration, key) {
  return JSON.stringify({
    schema: 'voxel.w9-timing-plan/v1',
    operations: [durationOperation(nodeId, duration, key)],
  });
}

function createTwoBakedEdges() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [0, 0, 0]);
  player.addTrack('C', [-3, 0, 0]);
  player.addTrack('D', [0, 0, 0]);

  const first = mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const bake1 = mutations.bakeCombatEdgeForHost(player, { edgeId: first.edgeId });
  assert.equal(bake1.ok, true, JSON.stringify(bake1));

  const second = mutations.createCombatPairForHost(player, {
    attackTrackId: 'C',
    defenseTrackId: 'D',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 4.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  const bake2 = mutations.bakeCombatEdgeForHost(player, { edgeId: second.edgeId });
  assert.equal(bake2.ok, true, JSON.stringify(bake2));

  return {
    player,
    first,
    second,
    text: JSON.stringify(player.exportProjectDocument()),
  };
}

function importText(text) {
  const imported = createHeadlessCutPlayer(text);
  assert.equal(imported.imported?.ok, true, JSON.stringify(imported.imported));
  return imported.player;
}

// 01：节点 id 收集与空 host 降级。
{
  const ids = impact.collectW9ChangedNodeIds({
    receipt: {
      executed: [{
        target: { id: 'n1', nodeId: 'n1' },
        before: { id: 'n1', duration: 5 },
        after: { id: 'n1', duration: 5.9 },
        shifted: [{ nodeId: 'n2' }],
      }],
    },
  });
  ok(ids.includes('n1') && ids.includes('n2'), 'C3F-PURE-01a 从 target/before/shifted 收集节点');
  ok(new Set(ids).size === ids.length, 'C3F-PURE-01b 节点 id 去重');

  const degraded = impact.withW9DerivedImpact(null, { ok: true, batchKey: 'b1' });
  ok(degraded.ok && degraded.derivedImpact.ok === false
    && degraded.derivedImpact.available === false,
  'C3F-PURE-01c 诊断失败不改变 W9 成功结果');
}

// 02：真实 W9 提交只归因被修改 edge，且不自动修复。
{
  const fixture = createTwoBakedEdges();
  const host = fixture.player;
  const unrelatedEdge = host._w10Combat.edges.find((item) => item.id === fixture.second.edgeId);
  unrelatedEdge.bake.fingerprintVersion = 0;

  const batch = timingCli.applyTimingOperations(
    host,
    [durationOperation(fixture.first.attackNodeId, 5.9, 'c3f-op-02')],
    { allowRipple: true, allowOverwriteManual: true },
  );

  ok(batch.ok && batch.committed === true, 'C3F-W9-02a W9 批次提交成功', JSON.stringify(batch));
  ok(batch.derivedImpact?.schema === impact.W9_DERIVED_IMPACT_SCHEMA,
    'C3F-W9-02b 返回结构化 derivedImpact');
  ok(batch.derivedImpact.summary.impactedEdges === 1,
    'C3F-W9-02c 仅一条 W10 edge 归因于本次时长修改',
    JSON.stringify(batch.derivedImpact.summary));
  ok(batch.derivedImpact.impacted[0].edgeId === fixture.first.edgeId,
    'C3F-W9-02d 影响项是被改攻击节点所在 edge');
  ok(batch.derivedImpact.unrelated[0]?.edgeId === fixture.second.edgeId,
    'C3F-W9-02e 另一条历史 stale/current edge 不被错误归因');
  ok(batch.derivedImpact.impacted[0].suggestedAction === 'rebake',
    'C3F-W9-02f 指纹失配建议 rebake');
  ok(batch.derivedImpact.suggestion.method === 'combat.repairDerived'
    && batch.derivedImpact.suggestion.params.rebakeStale === true
    && batch.derivedImpact.suggestion.params.edgeIds.join(',') === fixture.first.edgeId,
  'C3F-W9-02g 生成可直接交给 serve 的修复参数');
  ok(batch.derivedImpact.autoRepair === false,
    'C3F-W9-02h 影响报告不自动修复');

  const status = derived.inspectW10DerivedArtifacts(host);
  const staleEdge = status.edges.find((item) => item.edgeId === fixture.first.edgeId);
  ok(staleEdge.status === 'stale', 'C3F-W9-02i 报告后旧 bake 仍保持 stale，未被隐式重烘焙');
}

// 03：幂等重放仍可基于当前 host 给影响报告，但不产生新提交。
{
  const fixture = createTwoBakedEdges();
  const op = durationOperation(fixture.first.attackNodeId, 5.9, 'c3f-op-03');
  const first = timingCli.applyTimingOperations(fixture.player, [op], {
    allowRipple: true,
    allowOverwriteManual: true,
  });
  const second = timingCli.applyTimingOperations(fixture.player, [op], {
    allowRipple: true,
    allowOverwriteManual: true,
  });

  ok(first.ok && second.ok && second.alreadyApplied === true,
    'C3F-IDEMPOTENT-03a 同 batch 重放命中幂等表');
  ok(second.derivedImpact?.summary.impactedEdges === 1,
    'C3F-IDEMPOTENT-03b 幂等返回仍附带当前派生影响');
}

// 04：W9 undo 后影响重新计算；恢复原时长时旧 bake 指纹重新匹配。
{
  const fixture = createTwoBakedEdges();
  const applied = timingCli.applyTimingOperations(
    fixture.player,
    [durationOperation(fixture.first.attackNodeId, 5.9, 'c3f-op-04')],
    { allowRipple: true, allowOverwriteManual: true },
  );
  ok(applied.derivedImpact.summary.impactedEdges === 1, 'C3F-UNDO-04a 修改后 stale');

  const undone = timingCore.undoTimingBatch(fixture.player);
  const withImpact = impact.withW9DerivedImpact(fixture.player, undone);
  ok(withImpact.ok && withImpact.receipt?.batchKey === applied.batchKey,
    'C3F-UNDO-04b undo 结果带回 receipt 供影响计算');
  ok(withImpact.derivedImpact.summary.impactedEdges === 0,
    'C3F-UNDO-04c 恢复时长后没有本批导致的 stale',
    JSON.stringify(withImpact.derivedImpact.summary));
  ok(derived.inspectW10DerivedArtifacts(fixture.player).summary.current === 2,
    'C3F-UNDO-04d 两条 bake 均恢复 current');
}

// 05：一次性 Node command 导出的结果包含 derivedImpact。
{
  const fixture = createTwoBakedEdges();
  const w9 = timingCli.applyTimingCommand(
    fixture.text,
    durationPlan(fixture.first.attackNodeId, 5.9, 'c3f-op-05'),
    { allowRipple: true, allowOverwriteManual: true },
  );
  ok(w9.code === 0 && w9.result.documentText, 'C3F-CMD-05a timing apply command 成功');
  ok(w9.result.derivedImpact?.summary.impactedEdges === 1,
    'C3F-CMD-05b command result 携带派生影响');
  ok(w9.result.derivedImpact.suggestion.cli.args.includes('--rebake-stale'),
    'C3F-CMD-05c 提供 CLI 参数建议');
}

// 06：project serve timing.apply 返回影响，并能用建议参数完成显式修复。
{
  const fixture = createTwoBakedEdges();
  let state = serve.initProjectSessionState();
  const io = { readFile: () => fixture.text };
  let rpcId = 0;
  async function call(method, params = {}) {
    const message = await serve.handleProjectMessage(
      JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      state,
      io,
    );
    state = message.state;
    return message.response;
  }

  const opened = await call('project.open', { path: 'c3f.voxel.json' });
  ok(opened.ok, 'C3F-SERVE-06a 打开工程');

  const applied = await call('timing.apply', {
    operations: [durationOperation(fixture.first.attackNodeId, 5.9, 'c3f-op-06')],
    allowRipple: true,
    allowOverwriteManual: true,
  });
  ok(applied.ok && applied.result.derivedImpact?.summary.impactedEdges === 1,
    'C3F-SERVE-06b serve timing.apply 返回 W10 影响',
    JSON.stringify(applied.error || applied.result?.derivedImpact));

  const repairParams = applied.result.derivedImpact.suggestion.params;
  const repaired = await call('combat.repairDerived', repairParams);
  ok(repaired.ok && repaired.result.after.summary.current === 2,
    'C3F-SERVE-06c AI 可按建议调用 repairDerived 闭合修复',
    JSON.stringify(repaired.error || repaired.result));
}

// 07：真实 CLI 子进程写盘 JSON 不输出 documentText，但输出 derivedImpact。
{
  const fixture = createTwoBakedEdges();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c3f-impact-'));
  const input = path.join(dir, 'input.voxel.json');
  const plan = path.join(dir, 'plan.json');
  const output = path.join(dir, 'output.voxel.json');
  fs.writeFileSync(input, fixture.text, 'utf8');
  fs.writeFileSync(plan, durationPlan(fixture.first.attackNodeId, 5.9, 'c3f-op-07'), 'utf8');

  try {
    const stdout = execFileSync(
      process.execPath,
      [
        CLI_PATH, 'timing', 'apply', input,
        '--plan', plan,
        '--allow-ripple', '--allow-overwrite-manual',
        '-o', output, '--json',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const receipt = JSON.parse(stdout);
    ok(receipt.ok && receipt.outputPath === output, 'C3F-CLI-07a 子进程写盘并返回 JSON');
    ok(receipt.derivedImpact?.summary.impactedEdges === 1,
      'C3F-CLI-07b 写盘 JSON 包含 derivedImpact');
    ok(!('documentText' in receipt), 'C3F-CLI-07c stdout 不回灌整份工程文本');
    ok(fs.existsSync(output), 'C3F-CLI-07d 输出文件存在');

    const reopened = importText(fs.readFileSync(output, 'utf8'));
    ok(derived.inspectW10DerivedArtifacts(reopened).summary.stale === 1,
      'C3F-CLI-07e 输出工程保留 stale bake，修复仍需显式执行');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\nW11 WP08-C3f W9 derived impact: ${passed} passed, 0 failed`);
