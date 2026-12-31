#!/usr/bin/env node
/**
 * P-w11-durable-w9-batch.mjs — W11 WP08-C3b
 *
 * W9 timing batch 必须跨 Node/CLI/工程重开保留：
 * 1) 日志保存变化实体增量，而不是无界完整 tracks 快照；
 * 2) 新 host 从 sidecar 恢复后可 undo/redo；
 * 3) 同一批次重放保持幂等；
 * 4) 一次性 `node cli.mjs timing undo/redo` 子进程可直接消费工程文件。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI_PATH = path.join(ROOT, 'cli.mjs');

const { createHeadlessCutPlayer } = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href)
);
const timingCli = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href)
);
const batchModule = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href)
);
const deltaModule = await import(
  withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timeline-entity-delta.mjs')).href)
);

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

function makeProjectText() {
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
  player.subtitles = [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '旧字幕' }];
  return `${JSON.stringify(player.exportProjectDocument({ name: 'w9-durable-fixture' }), null, 2)}\n`;
}

function durationPlan(duration = 5.2, key = 'w9-durable-duration-1') {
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

function findDuration(documentText) {
  // 工程交换格式以 macroText 为时间线真源，state 只保留少量宿主映射；
  // 因此通过与 CLI 相同的导入路径重建 host 后读取节点。
  const imported = createHeadlessCutPlayer(documentText);
  assert.ok(imported.imported?.ok, imported.imported?.error || '测试工程重新导入失败');
  const node = imported.player.tracks
    ?.flatMap((track) => track.nodes || [])
    .find((item) => item.id === 'a1');
  return Number(node?.duration);
}

function w9Journal(documentText) {
  const doc = JSON.parse(documentText);
  return doc.sidecar?.w11CommandJournal?.aggregates?.w9Batch || null;
}

// 01：纯增量内核只记录变化节点，支持 before/after 双向应用。
{
  const before = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 0, duration: 4 }] }],
    cameraNodes: [],
    subtitles: [],
    dependencies: [],
    tailDuration: 10,
  };
  const after = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 0, duration: 5.2 }] }],
    cameraNodes: [],
    subtitles: [],
    dependencies: [],
    tailDuration: 10,
  };
  const delta = deltaModule.captureTimelineEntityDelta(before, after);
  ok(delta.schema === deltaModule.TIMELINE_ENTITY_DELTA_SCHEMA, 'C3B-DELTA-01a schema 正确');
  ok(delta.actionNodes?.length === 1, 'C3B-DELTA-01b 只捕获一个变化动作节点');
  ok(delta.actionNodes[0].before.node.duration === 4
    && delta.actionNodes[0].after.node.duration === 5.2,
  'C3B-DELTA-01c 节点前后值完整');
  ok(!Object.prototype.hasOwnProperty.call(delta, 'tracks'), 'C3B-DELTA-01d 不复制完整 tracks 容器');

  const host = JSON.parse(JSON.stringify(after));
  const undo = deltaModule.applyTimelineEntityDelta(host, delta, 'before');
  ok(undo.ok && host.tracks[0].nodes[0].duration === 4, 'C3B-DELTA-01e before 方向可恢复');
  const redo = deltaModule.applyTimelineEntityDelta(host, delta, 'after');
  ok(redo.ok && host.tracks[0].nodes[0].duration === 5.2, 'C3B-DELTA-01f after 方向可重放');
}

// 02：一次性 apply 输出工程携带 W9 持久批次。
const initialText = makeProjectText();
const applied = timingCli.applyTimingCommand(initialText, durationPlan(), {
  allowRipple: true,
});
ok(applied.code === 0 && applied.result?.documentText, 'C3B-APPLY-02a timing apply 成功');
ok(findDuration(applied.result.documentText) === 5.2, 'C3B-APPLY-02b 目标时长写入为 5.2');
const appliedJournal = w9Journal(applied.result.documentText);
ok(appliedJournal?.schema === batchModule.W9_TIMING_BATCH_HISTORY_SCHEMA,
  'C3B-APPLY-02c sidecar 保存 W9 history schema');
ok(appliedJournal.undoStack?.length === 1 && appliedJournal.redoStack?.length === 0,
  'C3B-APPLY-02d undo/redo 栈深度正确');
ok(appliedJournal.undoStack[0]?.delta?.actionNodes?.length >= 1,
  'C3B-APPLY-02e 批次记录实体 delta');
ok(!appliedJournal.undoStack[0]?.delta?.cameraNodes?.length
  && !appliedJournal.undoStack[0]?.delta?.subtitles?.length,
'C3B-APPLY-02f 未发生 ripple 的相机/字幕不进入 delta');
ok(appliedJournal.appliedBatches?.length === 1, 'C3B-APPLY-02g 幂等批次表持久化');

// 03：同一工程文本和同一 op key 跨“新进程”重放，不产生第二条 undo。
const reapplied = timingCli.applyTimingCommand(applied.result.documentText, durationPlan(), {
  allowRipple: true,
});
ok(reapplied.code === 0 && reapplied.result?.alreadyApplied === true,
  'C3B-IDEMPOTENCY-03a 已应用批次返回 alreadyApplied');
ok(w9Journal(reapplied.result.documentText).undoStack.length === 1,
  'C3B-IDEMPOTENCY-03b 幂等重放不新增历史栈');
ok(findDuration(reapplied.result.documentText) === 5.2,
  'C3B-IDEMPOTENCY-03c 幂等重放不改变文档');

// 04：从已应用工程直接 undo，再从 undo 后工程 redo，模拟两个独立 CLI 进程。
const undone = timingCli.undoTimingCommand(applied.result.documentText);
ok(undone.code === 0 && undone.result?.documentText, 'C3B-UNDO-04a 跨 host undo 成功');
ok(findDuration(undone.result.documentText) === 4, 'C3B-UNDO-04b delta 恢复原时长 4');
const undoneJournal = w9Journal(undone.result.documentText);
ok(undoneJournal.undoStack.length === 0 && undoneJournal.redoStack.length === 1,
  'C3B-UNDO-04c undo 后记录移动到 redo 栈');
ok(undoneJournal.appliedBatches.length === 0, 'C3B-UNDO-04d undo 后幂等表移除该批次');

const redone = timingCli.redoTimingCommand(undone.result.documentText);
ok(redone.code === 0 && findDuration(redone.result.documentText) === 5.2,
  'C3B-REDO-05a 从持久 redo 栈恢复到 5.2');
ok(w9Journal(redone.result.documentText).undoStack.length === 1
  && w9Journal(redone.result.documentText).redoStack.length === 0,
'C3B-REDO-05b redo 后栈位置正确');

const undoAgain = timingCli.undoTimingCommand(redone.result.documentText);
ok(undoAgain.code === 0 && findDuration(undoAgain.result.documentText) === 4,
  'C3B-REDO-05c redo 后可再次 undo');

const emptyUndo = timingCli.undoTimingCommand(undone.result.documentText);
// undone 文本 redoStack 有一条，因此这里先复制一个空 undo 工程：直接清空 undo 栈。
const exhaustedDoc = (() => {
  const doc = JSON.parse(undone.result.documentText);
  doc.sidecar.w11CommandJournal.aggregates.w9Batch.undoStack = [];
  return JSON.stringify(doc);
})();
const noUndo = timingCli.undoTimingCommand(exhaustedDoc);
ok(noUndo.code !== 0 && noUndo.result?.error?.code === 'no-w9-batch-undo',
  'C3B-EMPTY-06a 空 undo 栈返回结构化错误');

// 05：真实 node cli.mjs 子进程读写工程文件，证明不是库内假打通。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w9-durable-cli-'));
try {
  const appliedPath = path.join(tmp, 'applied.json');
  const undonePath = path.join(tmp, 'undone.json');
  const redonePath = path.join(tmp, 'redone.json');
  const planPath = path.join(tmp, 'plan.json');
  fs.writeFileSync(appliedPath, applied.result.documentText, 'utf8');
  fs.writeFileSync(planPath, durationPlan(), 'utf8');

  const undoProc = spawnSync(process.execPath, [
    CLI_PATH, 'timing', 'undo', appliedPath, '-o', undonePath,
  ], { cwd: ROOT, encoding: 'utf8' });
  ok(undoProc.status === 0 && fs.existsSync(undonePath),
    'C3B-CLI-07a `timing undo` 子进程退出 0 并写文件',
    undoProc.stderr || undoProc.stdout);
  if (fs.existsSync(undonePath)) {
    ok(findDuration(fs.readFileSync(undonePath, 'utf8')) === 4,
      'C3B-CLI-07b CLI undo 文件时长为 4');
  }

  const redoProc = spawnSync(process.execPath, [
    CLI_PATH, 'timing', 'redo', undonePath, '-o', redonePath,
  ], { cwd: ROOT, encoding: 'utf8' });
  ok(redoProc.status === 0 && fs.existsSync(redonePath),
    'C3B-CLI-07c `timing redo` 子进程退出 0 并写文件',
    redoProc.stderr || redoProc.stdout);
  if (fs.existsSync(redonePath)) {
    ok(findDuration(fs.readFileSync(redonePath, 'utf8')) === 5.2,
      'C3B-CLI-07d CLI redo 文件时长为 5.2');
  }

  const duplicatePath = path.join(tmp, 'duplicate.json');
  const dupProc = spawnSync(process.execPath, [
    CLI_PATH, 'timing', 'apply', appliedPath, '--plan', planPath,
    '--allow-ripple', '-o', duplicatePath,
  ], { cwd: ROOT, encoding: 'utf8' });
  ok(dupProc.status === 0 && fs.existsSync(duplicatePath),
    'C3B-CLI-07e 重复 apply 同批次仍安全退出',
    dupProc.stderr || dupProc.stdout);
  if (fs.existsSync(duplicatePath)) {
    const text = fs.readFileSync(duplicatePath, 'utf8');
    ok(findDuration(text) === 5.2 && w9Journal(text).undoStack.length === 1,
      'C3B-CLI-07f CLI 幂等重放不新增历史');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 06：宏整体重建会清掉旧 W9 批次，避免新节点 id 上执行旧实体逆操作。
{
  const source = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
  const macroBarrier = source.indexOf('applyMacroTextPreservingScheduling') >= 0
    && /applyMacroTextPreservingScheduling[\s\S]{0,2500}this\._w9TimingBatchHistory = null/.test(source);
  const importBarrier = /importProjectDocument[\s\S]{0,2500}this\._w9TimingBatchHistory = null/.test(source);
  ok(macroBarrier, 'C3B-BARRIER-08a 宏整体重应用设置 W9 事务屏障');
  ok(importBarrier, 'C3B-BARRIER-08b 导入其他工程设置 W9 事务屏障');
}

console.log(`\nW11 WP08-C3b durable W9 batch: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
