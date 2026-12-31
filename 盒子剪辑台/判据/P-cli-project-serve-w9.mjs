#!/usr/bin/env node
/**
 * P-cli-project-serve-w9.mjs — W9-04 project serve 长会话 timing 事务。
 */
import assert from 'node:assert/strict';

import {
  initProjectSessionState,
  handleProjectMessage,
  PROJECT_SERVE_METHODS,
  MUTATING_COMMANDS,
} from '../lib/cli-project-serve.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';

let passed = 0;
const tests = [];
function ok(name, fn) {
  tests.push({ name, fn });
}

function projectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 15;
  player.tracks = [{
    id: 'A',
    characterId: 'A',
    position: [-4, 0, 0],
    nodes: [{ id: 'a1', characterId: 'A', type: 'idle', time: 4, duration: 4, convergeId: 'g1' }],
  }];
  player.cameraTrack = {
    nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }],
  };
  player.subtitles = [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '旧字幕' }];
  return `${JSON.stringify(player.exportProjectDocument({ name: 'w9-serve-fixture' }), null, 2)}\n`;
}

const SRT = [
  '1',
  '00:00:04,000 --> 00:00:09,200',
  'A：长台词需要延长',
  '',
].join('\n');

const files = new Map();
const writes = [];
const io = {
  readFile: (path) => {
    if (!files.has(path)) throw new Error(`missing ${path}`);
    return files.get(path);
  },
  atomicWrite: (path, text) => {
    writes.push({ path, text });
    files.set(path, text);
  },
};

let state = initProjectSessionState();
let rpcId = 0;
async function call(method, params = {}) {
  const id = ++rpcId;
  const out = await handleProjectMessage(
    JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    state,
    io,
  );
  state = out.state;
  return out.response;
}

function resultOrThrow(response) {
  if (!response?.ok) {
    throw new Error(`${response?.error?.code}: ${response?.error?.message}\n${JSON.stringify(response?.error?.data, null, 2)}`);
  }
  return response.result;
}

ok('W9 方法和写闸门已注册', () => {
  for (const method of [
    'timing.plan', 'timing.apply', 'timing.undo', 'timing.redo',
    'coverage.plan', 'coverage.apply',
  ]) {
    assert.ok(PROJECT_SERVE_METHODS.includes(method), method);
  }
  for (const method of ['timing.apply', 'timing.undo', 'timing.redo', 'coverage.apply']) {
    assert.ok(MUTATING_COMMANDS.has(method), method);
  }
});

ok('serve plan 不改文档，apply 在内存提交且不自动落盘', async () => {
  const path = 'D:/fixtures/w9-serve.voxel.json';
  const original = projectText();
  files.set(path, original);

  const opened = resultOrThrow(await call('project.open', { path }));
  assert.equal(opened.open, true);

  const planned = resultOrThrow(await call('timing.plan', {
    srtText: SRT,
    converge: 'g1',
    binding: { nodeId: 'a1', targetType: 'track' },
  }));
  assert.equal(planned.plan.schema, 'voxel.w9-timing-plan/v1');
  assert.equal(state.documentText, original);
  const durationOp = planned.plan.operations.find((op) => op.op === 'timing.setNodeDuration');
  assert.ok(durationOp);
  assert.equal(durationOp.args.duration, 5.2);

  writes.length = 0;
  const applied = resultOrThrow(await call('timing.apply', {
    plan: planned,
    selectedKeys: [durationOp.idempotencyKey],
    allowRipple: true,
  }));
  assert.equal(applied.historyStack, 'w9-batch');
  assert.equal(applied.receipt.operationCount, 1);
  assert.equal(applied.dirty, true);
  assert.equal(applied.timingHistoryDepth.undo, 1);
  assert.match(state.documentText, /dur=5\.2/);
  assert.equal(writes.length, 0);
});

ok('timing.undo/redo 走 W9 批次栈并同步导出文本', async () => {
  const undone = resultOrThrow(await call('timing.undo'));
  assert.equal(undone.historyStack, 'w9-batch');
  assert.equal(undone.undone, true);
  assert.match(state.documentText, /dur=4/);
  assert.equal(state.timingHistoryDepth.undo, 0);
  assert.equal(state.timingHistoryDepth.redo, 1);

  const redone = resultOrThrow(await call('timing.redo'));
  assert.equal(redone.historyStack, 'w9-batch');
  assert.equal(redone.redone, true);
  assert.match(state.documentText, /dur=5\.2/);
  assert.equal(state.timingHistoryDepth.undo, 1);
});

ok('未授权 ripple 不修改当前文档', async () => {
  const before = state.documentText;
  const response = await call('timing.apply', {
    operations: [{
      op: 'timing.shiftTimelineRange',
      idempotencyKey: 'serve-ripple-denied',
      target: { scope: 'range' },
      risk: 'ripple',
      args: { delta: 1, start: 4 },
    }],
  });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'ripple-confirmation-required');
  assert.equal(state.documentText, before);
});

ok('project.save 后重开结果一致', async () => {
  const path = state.path;
  const saved = resultOrThrow(await call('project.save', {}));
  assert.equal(saved.dirty, false);
  assert.equal(writes.length, 1);
  assert.match(writes[0].text, /dur=5\.2/);

  resultOrThrow(await call('project.close'));
  assert.equal(state.open, false);

  const reopened = resultOrThrow(await call('project.open', { path }));
  assert.equal(reopened.open, true);
  assert.match(state.documentText, /dur=5\.2/);
  // WP08-C3b：W9 批次已进入工程 sidecar，保存重开后可继续跨进程 undo/redo。
  assert.equal(state.timingHistoryDepth.undo, 1);
  assert.equal(state.timingHistoryDepth.redo, 0);
});

ok('SRT 重建 host 后 W9 历史显式失效', async () => {
  // 重开后持久 W9 栈仍在；这里在同一 host 再制造一次新的 W9 提交，验证 SRT 重建屏障。
  resultOrThrow(await call('timing.apply', {
    operations: [{
      op: 'timing.setNodeDuration',
      idempotencyKey: 'serve-before-srt-reset',
      target: { id: 'a1', nodeId: 'a1', targetType: 'track' },
      args: { duration: 6.0 },
      risk: 'ripple',
    }],
    allowRipple: true,
  }));
  assert.equal(state.timingHistoryDepth.undo, 2);

  const imported = resultOrThrow(await call('srt.import', { srtText: SRT }));
  assert.equal(imported.timingHistoryDepth.undo, 0);
  assert.equal(imported.timingHistoryReset.reason, 'host-reimported');
  assert.equal(imported.timingHistoryReset.previousDepth.undo, 2);
  assert.ok(state.host._w9TimingBatchHistory == null,
    'SRT 重建后不应保留 W9 批次历史对象');
});

ok('坏 JSON 行不终止 JSON-lines 会话，后续 ping 正常', async () => {
  const bad = await handleProjectMessage('{bad-json', state, io);
  assert.equal(bad.response.ok, false);
  assert.equal(bad.exit, false);
  state = bad.state;

  const pong = resultOrThrow(await call('ping'));
  assert.equal(pong.pong, true);
});

ok('coverage.plan 在缺少组窗口时返回结构化阻塞计划，coverage.apply 拒绝空操作', async () => {
  const planResponse = await call('coverage.plan', { converge: 'missing-group' });
  assert.equal(planResponse.ok, true);
  assert.equal(planResponse.result.plan.ok, false);
  assert.equal(planResponse.result.plan.code, 'group-window-unresolved');

  const applyResponse = await call('coverage.apply', { operations: [] });
  assert.equal(applyResponse.ok, false);
  assert.equal(applyResponse.error.code, 'INVALID_PARAMS');
});

let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

console.log(`\nW9-04 project serve: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
