#!/usr/bin/env node
/**
 * P-w11-global-order-derived.mjs — W11 WP08-C3d
 *
 * 1. 统一 journal 增加跨 W9/W10 生命周期事件顺序；
 * 2. W9 修改战斗节点时间后，既有 W10 bake 能被只读诊断为 stale；
 * 3. CLI `journal show` 与 project serve `journal.inspect/combat.doctor` 可消费这些结果。
 *
 * 注意：本判据不声称已经实现跨聚合原子提交；事件流是审计/读取模型，不是分布式事务日志。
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

const journalModule = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/durable-command-journal.mjs')).href)
);
const derivedModule = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-derived-status.mjs')).href)
);
const mutations = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href)
);
const timingCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href)
);
const journalCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-command-journal.mjs')).href)
);
const { createHeadlessCutPlayer } = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href)
);
const serve = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href)
);
const {
  undoTimingBatch,
  redoTimingBatch,
} = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href)
);

let passed = 0;
function ok(condition, label, detail = '') {
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${label}`);
}

function createCombatHost() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  return player;
}

function createBakedCombatProject() {
  const host = createCombatHost();
  const pair = mutations.createCombatPairForHost(host, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  assert.ok(pair.ok, JSON.stringify(pair));
  const bake = mutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId });
  assert.ok(bake.ok && bake.bakeKeys > 0, JSON.stringify(bake));
  return {
    host,
    pair,
    projectText: JSON.stringify(host.exportProjectDocument()),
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

function w9OnlyProjectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 15;
  player.characters = [{ id: 'A', name: 'A', position: [0, 0, 0] }];
  player.tracks = [{
    id: 'A',
    characterId: 'A',
    position: [-4, 0, 0],
    nodes: [{
      id: 'w9-a1',
      characterId: 'A',
      type: 'idle',
      animState: 'idle',
      time: 4,
      duration: 4,
      convergeId: 'w9-g1',
    }],
  }];
  player.cameraTrack = {
    id: 'cam',
    nodes: [{ id: 'w9-g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'w9-g1' }],
  };
  return JSON.stringify(player.exportProjectDocument());
}

// 01：事件账本全局递增、可序列化/hydrate，并保留聚合来源。
{
  const journal = new journalModule.AggregateCommandJournal();
  const first = journal.recordEvent({ aggregate: 'w10Combat', type: 'commit', recordId: 'r1' });
  const second = journal.recordEvent({ aggregate: 'w9Batch', type: 'commit', batchKey: 'b1' });
  ok(first.schema === journalModule.W11_COMMAND_EVENT_SCHEMA && first.seq === 1,
    'C3D-EVENT-01a 事件带稳定 schema 与全局 seq');
  ok(second.seq === 2 && second.aggregate === 'w9Batch',
    'C3D-EVENT-01b 跨聚合事件顺序递增');

  const text = JSON.stringify(journal.serialize());
  const restored = journalModule.hydrateCommandJournal(JSON.parse(text));
  const events = restored.timeline();
  ok(events.length === 2 && events[1].batchKey === 'b1' && restored.eventSeq === 2,
    'C3D-EVENT-01c 事件流与高水位可跨 JSON 恢复');
}

// 02：W10 create/bake 自动产生 commit 事件；诊断初始为 current。
{
  const { host, pair } = createBakedCombatProject();
  const events = host._w11CommandJournal.timeline();
  ok(events.length === 2, 'C3D-W10-02a create+bake 产生两条事件', JSON.stringify(events));
  ok(events.map((event) => event.type).join(',') === 'commit,commit'
    && events.every((event) => event.aggregate === 'w10Combat'),
  'C3D-W10-02b 事件聚合与类型正确');
  ok(events[0].attackNodeId === pair.attackNodeId && events[1].edgeId === pair.edgeId,
    'C3D-W10-02c 事件携带可定位实体 id');

  const status = derivedModule.inspectW10DerivedArtifacts(host);
  ok(status.ok && status.summary.baked === 1 && status.summary.current === 1
    && status.summary.stale === 0,
  'C3D-DERIVED-02d 新 bake 指纹为 current', JSON.stringify(status.summary));
}

// 03：跨进程 W9 改战斗节点时长后，W10 bake 被识别为 stale，且全局事件顺序保留。
{
  const baked = createBakedCombatProject();
  const w9 = timingCli.applyTimingCommand(
    baked.projectText,
    durationPlan(baked.pair.attackNodeId, 5.8, 'c3d-w9-duration-after-w10'),
    { allowRipple: true, allowOverwriteManual: true },
  );
  ok(w9.code === 0, 'C3D-CROSS-03a W9 在 W10 bake 后修改攻击时长成功', JSON.stringify(w9.result?.error || w9));

  const afterText = w9.result.documentText;
  const inspected = journalCli.inspectCommandJournal(afterText);
  ok(inspected.code === 0, 'C3D-CROSS-03b journal 只读检查成功', JSON.stringify(inspected.result?.error));

  const events = inspected.result.events;
  ok(events.length === 3, 'C3D-CROSS-03c W10/W9 事件在同一全局流中保留', JSON.stringify(events));
  ok(events[0].aggregate === 'w10Combat' && events[0].type === 'commit'
    && events[1].aggregate === 'w10Combat' && events[1].type === 'commit'
    && events[2].aggregate === 'w9Batch' && events[2].type === 'commit',
  'C3D-CROSS-03d 全局顺序为 W10 create、W10 bake、W9 duration');
  ok(events.every((event, index) => event.seq === index + 1),
    'C3D-CROSS-03e 跨进程 seq 连续');
  ok(inspected.result.aggregates.w9Batch.undo === 1
    && inspected.result.aggregates.w10Combat.undo === 2,
  'C3D-CROSS-03f 两个聚合栈深度分别可读');

  const bake = inspected.result.derived.items[0];
  ok(bake?.status === 'stale' && bake.reason === 'fingerprint-mismatch',
    'C3D-DERIVED-03g W9 上游时长变化使旧 bake 指纹失效', JSON.stringify(bake));
  ok(inspected.result.derived.w10Bakes.stale === 1,
    'C3D-DERIVED-03h 汇总 stale=1');

  // 诊断只读：重新导入后工程文本不应因为 inspect 而产生保存差异。
  const beforeInspect = afterText;
  journalCli.inspectCommandJournal(afterText);
  ok(afterText === beforeInspect, 'C3D-DERIVED-03i inspect 不修改输入文本');
}

// 04：W9 undo/redo 生命周期也进入统一事件流。
{
  const applied = timingCli.applyTimingCommand(
    w9OnlyProjectText(),
    durationPlan('w9-a1', 5.2, 'c3d-w9-lifecycle'),
    { allowRipple: true },
  );
  ok(applied.code === 0, 'C3D-W9-EVENT-04a 前置 W9 apply 成功');
  const imported = createHeadlessCutPlayer(applied.result.documentText);
  const host = imported.player;

  const undone = undoTimingBatch(host);
  ok(undone.ok, 'C3D-W9-EVENT-04b undo 成功');
  const redone = redoTimingBatch(host);
  ok(redone.ok, 'C3D-W9-EVENT-04c redo 成功');

  const types = host._w11CommandJournal.timeline().map((event) => `${event.aggregate}:${event.type}`);
  ok(types.join('|') === 'w9Batch:commit|w9Batch:undo|w9Batch:redo',
    'C3D-W9-EVENT-04d W9 生命周期事件顺序正确', types.join('|'));
}

// 05：project serve 暴露只读 journal/doctor 方法，且不登记为变更命令。
{
  ok(serve.PROJECT_SERVE_METHODS.includes('journal.inspect')
    && serve.PROJECT_SERVE_METHODS.includes('combat.doctor'),
  'C3D-SERVE-05a journal.inspect/combat.doctor 已注册');
  ok(!serve.MUTATING_COMMANDS.has('journal.inspect')
    && !serve.MUTATING_COMMANDS.has('combat.doctor'),
  'C3D-SERVE-05b 诊断方法不是变更型命令');

  const baked = createBakedCombatProject();
  let state = serve.initProjectSessionState();
  const io = { readFile: () => baked.projectText };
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

  const opened = await call('project.open', { path: 'c3d.voxel.json' });
  ok(opened.ok, 'C3D-SERVE-05c serve 打开工程');

  const journalResponse = await call('journal.inspect');
  ok(journalResponse.ok && journalResponse.result.eventCount === 2,
    'C3D-SERVE-05d journal.inspect 返回事件', JSON.stringify(journalResponse.error));
  const doctorResponse = await call('combat.doctor');
  ok(doctorResponse.ok && doctorResponse.result.summary.current === 1,
    'C3D-SERVE-05e combat.doctor 返回 current bake', JSON.stringify(doctorResponse.error));
}

// 06：真实 CLI 子进程 `journal show --json` 可被 AI/脚本消费。
{
  const baked = createBakedCombatProject();
  const w9 = timingCli.applyTimingCommand(
    baked.projectText,
    durationPlan(baked.pair.attackNodeId, 6.1, 'c3d-cli-journal-show'),
    { allowRipple: true, allowOverwriteManual: true },
  );
  assert.equal(w9.code, 0, JSON.stringify(w9.result?.error));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c3d-journal-'));
  const file = path.join(dir, 'project.voxel.json');
  fs.writeFileSync(file, w9.result.documentText, 'utf8');
  try {
    const stdout = execFileSync(
      process.execPath,
      [CLI_PATH, 'journal', 'show', file, '--json'],
      { encoding: 'utf8', windowsHide: true },
    );
    const parsed = JSON.parse(stdout);
    ok(parsed.ok && parsed.eventCount === 3,
      'C3D-CLI-06a journal show 子进程返回 3 个事件', stdout);
    ok(parsed.derived.w10Bakes.stale === 1,
      'C3D-CLI-06b CLI JSON 报告 stale bake');
    ok(parsed.events.at(-1).aggregate === 'w9Batch',
      'C3D-CLI-06c 最后事件为 W9 提交');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\nW11 WP08-C3d global order + derived status: ${passed} passed, 0 failed`);
