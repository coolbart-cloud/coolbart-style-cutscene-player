#!/usr/bin/env node
/**
 * P-w11-derived-repair-command.mjs — W11 WP08-C3e
 *
 * C3d 只报告 stale；C3e 验证显式修复策略会复用既有 W10 bake/clear 事务，
 * 不另写烘焙公式或历史栈。多 edge 顺序执行不是原子批事务，本判据不声称该语义。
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

const repairPlan = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-derived-repair-plan.mjs')).href)
);
const repairCommand = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-derived-repair.mjs')).href)
);
const mutations = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href)
);
const timingCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href)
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

function createBakedCombatText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);

  const pair = mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  assert.equal(pair.ok, true, JSON.stringify(pair));
  const bake = mutations.bakeCombatEdgeForHost(player, { edgeId: pair.edgeId });
  assert.equal(bake.ok, true, JSON.stringify(bake));
  return {
    player,
    pair,
    text: JSON.stringify(player.exportProjectDocument()),
  };
}

function durationPlan(nodeId, duration, key) {
  return JSON.stringify({
    schema: 'voxel.w9-timing-plan/v1',
    operations: [{
      schema: 'voxel.w9-edit-op/v1',
      op: 'timing.setNodeDuration',
      idempotencyKey: key,
      target: { id: nodeId, nodeId, targetType: 'track' },
      args: { duration },
      risk: 'ripple',
    }],
  });
}

function staleProjectText(key = 'c3e-w9-duration') {
  const baked = createBakedCombatText();
  const w9 = timingCli.applyTimingCommand(
    baked.text,
    durationPlan(baked.pair.attackNodeId, 5.9, key),
    { allowRipple: true, allowOverwriteManual: true },
  );
  assert.equal(w9.code, 0, JSON.stringify(w9.result?.error || w9));
  return {
    edgeId: baked.pair.edgeId,
    attackNodeId: baked.pair.attackNodeId,
    text: w9.result.documentText,
  };
}

function importText(text) {
  const imported = createHeadlessCutPlayer(text);
  assert.equal(imported.imported?.ok, true, JSON.stringify(imported.imported));
  return imported.player;
}

// 01：默认策略只诊断、不选择修复；显式 rebake 策略才生成动作。
{
  const project = staleProjectText('c3e-plan-selection');
  const host = importText(project.text);

  const before = derived.inspectW10DerivedArtifacts(host);
  ok(before.summary.stale === 1, 'C3E-PLAN-01a 前置 W10 bake 已 stale');

  const dryPlan = repairPlan.planW10DerivedRepairs(host);
  ok(dryPlan.ok && dryPlan.summary.actionable === 0,
    'C3E-PLAN-01b 未授权修复策略时不生成动作', JSON.stringify(dryPlan.summary));
  ok(dryPlan.items[0].skipReason === 'stale-rebake-policy-disabled',
    'C3E-PLAN-01c 跳过原因明确');

  const rebakePlan = repairPlan.planW10DerivedRepairs(host, { rebakeStale: true });
  ok(rebakePlan.summary.actionable === 1 && rebakePlan.summary.rebake === 1,
    'C3E-PLAN-01d rebakeStale 选择一条重烘焙');
  ok(rebakePlan.actionable[0].edgeId === project.edgeId
    && rebakePlan.actionable[0].action === 'rebake',
  'C3E-PLAN-01e 计划项携带 edge 与动作');

  const filtered = repairPlan.planW10DerivedRepairs(host, {
    rebakeStale: true,
    edgeIds: ['w10-edge:not-exist'],
  });
  ok(!filtered.ok && filtered.code === 'W10_REPAIR_EDGE_NOT_FOUND',
    'C3E-PLAN-01f 未知 edge 显式报错而不是空计划');
}

// 02：执行 rebake 复用 bake 事务，修复后 current，且可 undo 回旧 bake。
{
  const project = staleProjectText('c3e-execute-rebake');
  const host = importText(project.text);
  const depthBefore = host._w11CommandJournal.depth('w10Combat').undo;

  const result = repairCommand.repairW10DerivedArtifactsForHost(host, { rebakeStale: true });
  ok(result.ok && result.changed && result.repairSummary.executed === 1,
    'C3E-EXEC-02a 顺序修复执行 1 条 bake', JSON.stringify(result));
  ok(result.after.summary.current === 1 && result.after.summary.stale === 0,
    'C3E-EXEC-02b 修复后诊断 current');
  ok(host._w11CommandJournal.depth('w10Combat').undo === depthBefore + 1,
    'C3E-EXEC-02c 修复进入既有 W10 journal 栈');

  const undone = mutations.undoCombatForHost(host);
  ok(undone.ok && undone.historyKind === 'w10-offset-bake',
    'C3E-EXEC-02d 修复命令可按 bake 事务撤销', JSON.stringify(undone));
  const afterUndo = derived.inspectW10DerivedArtifacts(host);
  ok(afterUndo.bakes[0].status === 'stale',
    'C3E-EXEC-02e undo 恢复修复前的旧 bake 快照');
}

// 03：损坏 bake 走显式 clear 策略；未授权 clear 时不写。
{
  const baked = createBakedCombatText();
  const host = baked.player;
  const edge = host._w10Combat.edges.find((item) => item.id === baked.pair.edgeId);
  edge.bake = { schema: 'broken-bake', curves: null };

  const invalidStatus = derived.inspectW10DerivedArtifacts(host);
  ok(invalidStatus.summary.invalid === 1, 'C3E-CLEAR-03a 损坏 bake 被诊断为 invalid');

  const skipped = repairCommand.repairW10DerivedArtifactsForHost(host, {});
  ok(skipped.ok && skipped.changed === false,
    'C3E-CLEAR-03b 未授权 clearInvalid 时不修改');
  ok(Boolean(edge.bake), 'C3E-CLEAR-03c 跳过路径保留损坏 bake');

  const cleared = repairCommand.repairW10DerivedArtifactsForHost(host, { clearInvalid: true });
  ok(cleared.ok && cleared.repairSummary.clear === 1,
    'C3E-CLEAR-03d clearInvalid 执行清除', JSON.stringify(cleared));
  ok(edge.bake == null, 'C3E-CLEAR-03e 损坏 bake 已清空');
  ok(cleared.after.summary.baked === 0, 'C3E-CLEAR-03f 修复后无 bake');
}

// 04：一次性 CLI command 导出可重导入工程；无策略时不产生 documentText。
{
  const project = staleProjectText('c3e-command-export');
  const dry = repairCommand.repairW10DerivedArtifactsCommand(project.text, { dryRun: true });
  ok(dry.code === 0 && dry.result.changed === false && !dry.result.documentText,
    'C3E-CMD-04a dry-run 不返回写盘文本');

  const applied = repairCommand.repairW10DerivedArtifactsCommand(project.text, { rebakeStale: true });
  ok(applied.code === 0 && applied.result.documentText,
    'C3E-CMD-04b 修复成功并返回导出工程');
  const reopened = importText(applied.result.documentText);
  ok(derived.inspectW10DerivedArtifacts(reopened).summary.current === 1,
    'C3E-CMD-04c 导出重导入后 bake 仍为 current');
}

// 05：project serve 注册为变更方法并在长会话中执行。
{
  ok(serve.PROJECT_SERVE_METHODS.includes('combat.repairDerived'),
    'C3E-SERVE-05a combat.repairDerived 已注册');
  ok(serve.MUTATING_COMMANDS.has('combat.repairDerived'),
    'C3E-SERVE-05b 修复是变更型方法');

  const project = staleProjectText('c3e-serve');
  let state = serve.initProjectSessionState();
  const io = { readFile: () => project.text };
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

  const opened = await call('project.open', { path: 'c3e.voxel.json' });
  ok(opened.ok, 'C3E-SERVE-05c 打开 stale 工程');
  const repaired = await call('combat.repairDerived', { rebakeStale: true });
  ok(repaired.ok && repaired.result.changed === true
    && repaired.result.after.summary.current === 1,
  'C3E-SERVE-05d serve 修复成功', JSON.stringify(repaired.error || repaired.result));
  ok(repaired.result.dirty === true, 'C3E-SERVE-05e 修复后会话 dirty');

  const undone = await call('combat.undo', {});
  ok(undone.ok && undone.result.historyKind === 'w10-offset-bake',
    'C3E-SERVE-05f serve 可撤销修复 bake');
}

// 06：真实 CLI 子进程写文件，AI/shell 可直接消费 JSON。
{
  const project = staleProjectText('c3e-cli-subprocess');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c3e-repair-'));
  const input = path.join(dir, 'input.voxel.json');
  const output = path.join(dir, 'output.voxel.json');
  fs.writeFileSync(input, project.text, 'utf8');

  try {
    const stdout = execFileSync(
      process.execPath,
      [
        CLI_PATH, 'combat', 'repair-derived', input,
        '--rebake-stale', '-o', output, '--json',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const receipt = JSON.parse(stdout);
    ok(receipt.ok && receipt.repairSummary.executed === 1,
      'C3E-CLI-06a 子进程修复命令退出 0 并返回 JSON');
    ok(fs.existsSync(output), 'C3E-CLI-06b 输出工程已写入');

    const reopened = importText(fs.readFileSync(output, 'utf8'));
    ok(derived.inspectW10DerivedArtifacts(reopened).summary.current === 1,
      'C3E-CLI-06c 输出文件重导入后 bake current');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\nW11 WP08-C3e derived repair command: ${passed} passed, 0 failed`);
