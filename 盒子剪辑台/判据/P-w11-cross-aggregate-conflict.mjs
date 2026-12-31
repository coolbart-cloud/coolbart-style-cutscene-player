#!/usr/bin/env node
/**
 * P-w11-cross-aggregate-conflict.mjs — W11 WP08-C3c
 *
 * W9/W10 持久 undo/redo 不能盲目覆盖提交后的外部修改：
 * - 只比较事务拥有的时间/身份/播放策略字段，运行时姿态缓存变化不算冲突；
 * - 当前实体与逆操作预期不一致时返回结构化 conflicts，且不移动历史栈；
 * - 恢复到预期状态后，原 undo 仍可继续。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');

const conflict = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/command-conflict.mjs')).href)
);
const w9Delta = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timeline-entity-delta.mjs')).href)
);
const w9Batch = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href)
);
const { createHeadlessCutPlayer } = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href)
);
const timingCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href)
);
const { CutPlayer } = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href)
);
const combat = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href)
);
const mutations = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href)
);

CutPlayer.prototype._init = function initWp08c3cConflict() {};

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeW9ProjectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 15;
  player.characters = [{ id: 'A', name: 'A', position: [0, 0, 0] }];
  player.tracks = [{
    id: 'A',
    characterId: 'A',
    position: [-4, 0, 0],
    nodes: [{
      id: 'a1',
      characterId: 'A',
      type: 'idle',
      animState: 'idle',
      time: 4,
      duration: 4,
      convergeId: 'g1',
    }],
  }];
  player.cameraTrack = {
    id: 'cam',
    nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }],
  };
  return `${JSON.stringify(player.exportProjectDocument({ name: 'w9-conflict-fixture' }), null, 2)}\n`;
}

function durationPlan(duration = 5.2, key = 'w9-conflict-duration-1') {
  return JSON.stringify({
    schema: 'voxel.w9-timing-plan/v1',
    operations: [{
      schema: 'voxel.w9-edit-op/v1',
      op: 'timing.setNodeDuration',
      idempotencyKey: key,
      target: { id: 'a1', nodeId: 'a1', targetType: 'track' },
      args: { duration },
      risk: 'ripple',
    }],
  });
}

function findNode(player, id) {
  return player.tracks.flatMap((track) => track.nodes || []).find((node) => node.id === id) || null;
}

function createCombatHost() {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  return player;
}

function createPair(player) {
  return mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
}

// 01：冲突指纹只覆盖事务字段；运行时姿态字段不触发。
{
  const before = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 0, duration: 4, joints: { x: 1 } }] }],
    dependencies: [],
    tailDuration: 10,
  };
  const after = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 0, duration: 5.2, joints: { x: 2 } }] }],
    dependencies: [],
    tailDuration: 10,
  };
  const delta = w9Delta.captureTimelineEntityDelta(before, after);

  const runtimeOnlyHost = JSON.parse(JSON.stringify(after));
  runtimeOnlyHost.tracks[0].nodes[0].joints = { x: 999, runtimeCache: true };
  const runtimeCheck = w9Delta.checkTimelineEntityDelta(runtimeOnlyHost, delta, 'before');
  ok(runtimeCheck.ok, 'C3C-FP-01a joints 等非事务字段变化不判冲突');

  const conflictHost = JSON.parse(JSON.stringify(after));
  conflictHost.tracks[0].nodes[0].duration = 7.7;
  const modifiedCheck = w9Delta.checkTimelineEntityDelta(conflictHost, delta, 'before');
  ok(!modifiedCheck.ok && modifiedCheck.code === 'w9-delta-conflict',
    'C3C-FP-01b duration 被外部修改时返回冲突码');
  ok(modifiedCheck.conflicts?.[0]?.entityId === 'a1'
    && modifiedCheck.conflicts[0].code === 'modified',
  'C3C-FP-01c conflicts 指出实体 id 与修改类型');

  const missingHost = { tracks: [], dependencies: [], tailDuration: 10 };
  const missingCheck = w9Delta.checkTimelineEntityDelta(missingHost, delta, 'before');
  ok(!missingCheck.ok && missingCheck.conflicts?.[0]?.code === 'missing',
    'C3C-FP-01d 实体被删除时返回 missing 冲突');

  ok(conflict.COMMAND_CONFLICT_SCHEMA === 'voxel.command-entity-conflict/v1',
    'C3C-FP-01e 冲突结构有稳定 schema');
}

// 02：W9 已提交批次后若同一节点被外部修改，undo 不覆盖且历史栈不移动。
{
  const initialText = makeW9ProjectText();
  const applied = timingCli.applyTimingCommand(initialText, durationPlan(), {
    allowRipple: true,
  });
  ok(applied.code === 0, 'C3C-W9-02a 前置 W9 apply 成功');

  const imported = createHeadlessCutPlayer(applied.result.documentText);
  ok(imported.imported?.ok, 'C3C-W9-02b 工程可重新导入');
  const host = imported.player;
  const node = findNode(host, 'a1');
  ok(Number(node.duration) === 5.2, 'C3C-W9-02c 当前时长为 after 值 5.2');

  node.duration = 9.9;
  const blocked = w9Batch.undoTimingBatch(host);
  ok(!blocked.ok && blocked.code === 'w9-delta-conflict',
    'C3C-W9-02d 外部修改后 W9 undo 被拒绝', JSON.stringify(blocked));
  ok(Number(findNode(host, 'a1').duration) === 9.9,
    'C3C-W9-02e 冲突时不把节点覆盖回旧值');
  ok(host._w9TimingBatchHistory.depth.undo === 1
    && host._w9TimingBatchHistory.depth.redo === 0,
  'C3C-W9-02f 冲突时 undo/redo 栈不移动');

  node.duration = 5.2;
  const resolved = w9Batch.undoTimingBatch(host);
  ok(resolved.ok, 'C3C-W9-02g 恢复到预期 after 状态后 undo 成功');
  ok(Number(findNode(host, 'a1').duration) === 4,
    'C3C-W9-02h 冲突解除后恢复 before 值 4');
  ok(host._w9TimingBatchHistory.depth.undo === 0
    && host._w9TimingBatchHistory.depth.redo === 1,
  'C3C-W9-02i 成功 undo 后记录进入 redo 栈');

  const redoConflictHost = host;
  findNode(redoConflictHost, 'a1').duration = 3.3;
  const redoBlocked = w9Batch.redoTimingBatch(redoConflictHost);
  ok(!redoBlocked.ok && redoBlocked.code === 'w9-delta-conflict',
    'C3C-W9-02j redo 前同样执行冲突检查');
}

// 03：W10 同进程内存 undo 也执行 delta 预检，避免 W9/手改后旧快照覆盖。
{
  const host = createCombatHost();
  const pair = createPair(host);
  ok(pair?.ok && pair.attackNodeId, 'C3C-W10-03a 前置建对成功');

  const journalRecord = host._w11CommandJournal.serialize()
    .aggregates.w10Combat.undoStack[0];
  const expectedAfterDuration = journalRecord.delta.actionNodes
    .find((op) => String(op.id) === String(pair.attackNodeId))?.after?.node?.duration;
  const attack = findNode(host, pair.attackNodeId);
  ok(expectedAfterDuration != null && attack.duration === expectedAfterDuration,
    'C3C-W10-03b 测试节点当前值等于日志 after 指纹');

  attack.duration = 77.7;
  const blocked = combat.undoLastCombatPair(host);
  ok(!blocked.ok && blocked.code === 'w10-delta-conflict',
    'C3C-W10-03c 外部修改后 W10 undo 被拒绝', JSON.stringify(blocked));
  ok(Number(findNode(host, pair.attackNodeId).duration) === 77.7,
    'C3C-W10-03d W10 冲突时不恢复旧快照');
  ok(host._w10PairHistory.length === 1,
    'C3C-W10-03e 内存历史栈不弹出');

  attack.duration = expectedAfterDuration;
  const undone = combat.undoLastCombatPair(host);
  ok(undone.ok, 'C3C-W10-03f 冲突解除后 W10 undo 成功');
  ok(findNode(host, pair.attackNodeId) === null,
    'C3C-W10-03g W10 create 逆操作删除攻击节点');
}

// 04：W10 持久日志在新 host 中冲突时回滚 journal 位置，不丢命令。
{
  const original = createCombatHost();
  const pair = createPair(original);
  const expectedAfterDuration = original.tracks
    .flatMap((track) => track.nodes || [])
    .find((node) => String(node.id) === String(pair.attackNodeId))?.duration;
  const doc = original.exportProjectDocument();

  const reopened = createHeadlessCutPlayer(JSON.stringify(doc));
  ok(reopened.imported?.ok, 'C3C-W10-04a 工程重开成功');
  const host = reopened.player;
  const attack = findNode(host, pair.attackNodeId);
  attack.duration = 88.8;

  const blocked = mutations.undoCombatForHost(host);
  ok(!blocked.ok && blocked.code === 'w10-delta-conflict',
    'C3C-W10-04b 跨进程 W10 undo 返回冲突');
  ok(host._w11CommandJournal.depth('w10Combat').undo === 1
    && host._w11CommandJournal.depth('w10Combat').redo === 0,
  'C3C-W10-04c 冲突后持久日志仍保留在 undo 栈');

  attack.duration = expectedAfterDuration;
  const undone = mutations.undoCombatForHost(host);
  ok(undone.ok && undone.durable, 'C3C-W10-04d 恢复后跨进程 undo 成功');
  ok(findNode(host, pair.attackNodeId) === null,
    'C3C-W10-04e 攻击节点按持久 delta 删除');
}

console.log(`\nW11 WP08-C3c cross-aggregate conflict: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
