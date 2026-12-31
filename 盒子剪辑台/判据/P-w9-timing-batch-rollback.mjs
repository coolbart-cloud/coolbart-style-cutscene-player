import assert from 'node:assert/strict';
import {
  W9_TIMING_BATCH_SCHEMA,
  W9_TIMING_BATCH_HISTORY_SCHEMA,
  W9_BATCH_HISTORY_KIND,
  W9TimingBatchHistory,
  applyTimingBatch,
  undoTimingBatch,
  redoTimingBatch,
  getTimingBatchHistory,
} from '../js/timing-batch-transaction.mjs?v=202612292140';
import { registerTimelineEditOp } from '../js/timeline-edit-ops.mjs?v=202612292140';

let passed = 0;
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

function hostFixture() {
  return {
    tracks: [{
      id: 't1',
      nodes: [
        { id: 'a1', time: 1, duration: 1 },
        { id: 'a2', time: 4, duration: 2 },
      ],
    }],
    cameraTrack: { nodes: [{ id: 'c1', type: 'cut', time: 4, duration: 0.1 }] },
    subtitles: [{ id: 's1', time: 1, duration: 1 }],
    dependencies: [],
    tailDuration: 0.4,
    playbackCacheCleared: 0,
    invalidatePlaybackCache() {
      this.playbackCacheCleared += 1;
    },
  };
}

function durationOp(id, duration, key) {
  return {
    op: 'timing.setNodeDuration',
    idempotencyKey: key,
    target: { id, targetType: 'action' },
    args: { duration },
    risk: 'safe',
  };
}

function shiftOp(delta, start, key) {
  return {
    op: 'timing.shiftTimelineRange',
    idempotencyKey: key,
    target: { scope: 'range' },
    args: { delta, start },
    risk: 'ripple',
  };
}

ok('成功批次顺序执行，receipt 记录每项 before/after 并失效播放缓存', () => {
  const host = hostFixture();
  const result = applyTimingBatch(host, [
    durationOp('a1', 2, 'b1-d1'),
    shiftOp(1, 4, 'b1-shift'),
  ], { allowRipple: true, batchIdempotencyKey: 'batch-1' });

  assert.equal(result.ok, true, result.detail || result.code);
  assert.equal(result.receipt.schema, W9_TIMING_BATCH_SCHEMA);
  assert.equal(result.receipt.operationCount, 2);
  assert.equal(host.tracks[0].nodes[0].duration, 2);
  assert.equal(host.tracks[0].nodes[1].time, 5);
  assert.equal(host.cameraTrack.nodes[0].time, 5);
  assert.ok(host.playbackCacheCleared >= 1);
  assert.deepEqual(getTimingBatchHistory(host), { undo: 1, redo: 0, limit: 50, kind: W9_BATCH_HISTORY_KIND });
});

ok('undo/redo 恢复整批 before/after 快照，而不是只反向执行 duration', () => {
  const host = hostFixture();
  const applied = applyTimingBatch(host, [
    durationOp('a1', 2.5, 'undo-d1'),
    shiftOp(2, 4, 'undo-shift'),
  ], { allowRipple: true, batchIdempotencyKey: 'batch-undo' });
  assert.equal(applied.ok, true);

  const undo = undoTimingBatch(host);
  assert.equal(undo.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 1);
  assert.equal(host.tracks[0].nodes[1].time, 4);
  assert.equal(host.cameraTrack.nodes[0].time, 4);
  assert.equal(getTimingBatchHistory(host).undo, 0);
  assert.equal(getTimingBatchHistory(host).redo, 1);

  const redo = redoTimingBatch(host);
  assert.equal(redo.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 2.5);
  assert.equal(host.tracks[0].nodes[1].time, 6);
  assert.equal(host.cameraTrack.nodes[0].time, 6);
});

ok('第 N 个操作失败时前 N-1 项全部回滚，且不进入 undo 历史', () => {
  const host = hostFixture();
  const before = JSON.stringify({
    tracks: host.tracks,
    cameraTrack: host.cameraTrack,
    subtitles: host.subtitles,
    tailDuration: host.tailDuration,
  });

  const result = applyTimingBatch(host, [
    durationOp('a1', 3, 'rollback-d1'),
    shiftOp(10, 4, 'rollback-shift-valid'),
    durationOp('missing-node', 2, 'rollback-missing'),
  ], { allowRipple: true, batchIdempotencyKey: 'batch-fail' });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'target-node-not-found');
  assert.equal(result.failedIndex, 2);
  assert.equal(result.executedCount, 2);
  assert.equal(result.rolledBack, true);
  assert.equal(JSON.stringify({
    tracks: host.tracks,
    cameraTrack: host.cameraTrack,
    subtitles: host.subtitles,
    tailDuration: host.tailDuration,
  }), before);
  assert.equal(getTimingBatchHistory(host).undo, 0);
});

ok('参数校验失败在任何写入前拒绝，不产生部分执行', () => {
  const host = hostFixture();
  const result = applyTimingBatch(host, [
    durationOp('a1', 3, 'preflight-1'),
    shiftOp(1, 4, 'preflight-bad'),
  ], { batchIdempotencyKey: 'batch-preflight' }); // ripple 未授权

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ripple-confirmation-required');
  assert.equal(result.index, 1);
  assert.equal(host.tracks[0].nodes[0].duration, 1);
  assert.equal(host.tracks[0].nodes[1].time, 4);
});

ok('批次内幂等键重复被拒绝；同 batchKey 重放返回已应用回执且不重复改状态', () => {
  const host = hostFixture();
  const duplicateInBatch = applyTimingBatch(host, [
    durationOp('a1', 2, 'same-key'),
    durationOp('a2', 3, 'same-key'),
  ]);
  assert.equal(duplicateInBatch.ok, false);
  assert.equal(duplicateInBatch.code, 'duplicate-operation-idempotency-key-in-batch');
  assert.equal(host.tracks[0].nodes[0].duration, 1);
  assert.equal(host.tracks[0].nodes[1].duration, 2);

  const ops = [durationOp('a1', 1.8, 'idempotent-op-1')];
  const first = applyTimingBatch(host, ops, { batchIdempotencyKey: 'same-batch' });
  assert.equal(first.ok, true);
  assert.equal(first.alreadyApplied, undefined);
  const second = applyTimingBatch(host, ops, { batchIdempotencyKey: 'same-batch' });
  assert.equal(second.ok, true);
  assert.equal(second.alreadyApplied, true);
  assert.equal(second.receipt.batchKey, first.receipt.batchKey);
  assert.equal(host.tracks[0].nodes[0].duration, 1.8);
  assert.equal(getTimingBatchHistory(host).undo, 1);
});

ok('JSON 不可序列化的函数操作被拒绝，且不执行', () => {
  const host = hostFixture();
  const result = applyTimingBatch(host, [{
    ...durationOp('a1', 9, 'function-op'),
    args: { duration: 2, mutate() {} },
  }], { batchIdempotencyKey: 'json-fail' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'operation-must-be-json-serializable');
  assert.match(result.functionPath, /mutate/);
  assert.equal(host.tracks[0].nodes[0].duration, 1);
});

ok('W9 批次历史与 W8 schedule 历史分栈，schema/kind 可识别', () => {
  const history = new W9TimingBatchHistory();
  assert.equal(history.schema, W9_TIMING_BATCH_HISTORY_SCHEMA);
  assert.equal(history.kind, W9_BATCH_HISTORY_KIND);
  assert.deepEqual(history.depth.kind, 'w9-batch');

  const host = hostFixture();
  host._scheduleHistory = { undoStack: [{ w8: true }] };
  const result = applyTimingBatch(host, [durationOp('a1', 1.5, 'separate-stack')], {
    batchIdempotencyKey: 'separate-batch',
  });
  assert.equal(result.ok, true);
  assert.equal(host._scheduleHistory.undoStack.length, 1);
  assert.equal(host._w9TimingBatchHistory.undoStack.length, 1);
});

ok('自定义注册 op 抛错时同样整批回滚', () => {
  registerTimelineEditOp('timing.testThrow', {
    summary: 'test-only throw',
    execute() { throw new Error('boom'); },
  });
  const host = hostFixture();
  const result = applyTimingBatch(host, [
    durationOp('a1', 4, 'before-throw'),
    {
      op: 'timing.testThrow',
      idempotencyKey: 'throw-op',
      target: { id: 'a1' },
      args: {},
      risk: 'safe',
    },
  ], { batchIdempotencyKey: 'throw-batch' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'edit-op-threw');
  assert.equal(result.rolledBack, true);
  assert.equal(host.tracks[0].nodes[0].duration, 1);
});

console.log(`\nW9-03 batch rollback: ${passed} passed, ${process.exitCode ? 'failures' : '0 failed'}`);
if (process.exitCode) process.exit(1);
