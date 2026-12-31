import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  W9_EDIT_OP_SCHEMA,
  listTimelineEditOps,
  executeTimelineEditOp,
  validateTimelineEditOp,
} from '../js/timeline-edit-ops.mjs?v=202612292140';
import {
  W9_TIMING_BATCH_SCHEMA,
  applyTimingBatch,
} from '../js/timing-batch-transaction.mjs?v=202612292140';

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
    tracks: [
      {
        id: 'track-alice',
        characterId: 'alice',
        nodes: [
          { id: 'a1', type: 'wave', time: 1, duration: 1 },
          { id: 'a2', type: 'walk', time: 5, duration: 2 },
        ],
      },
    ],
    cameraTrack: {
      nodes: [
        { id: 'c1', type: 'cut', time: 2, duration: 0.1 },
        { id: 'g1', type: 'group', time: 5, duration: 3, convergeId: 'cv-1' },
      ],
    },
    subtitles: [
      { id: 's1', time: 2, duration: 1, text: '你好' },
      { id: 's2', time: 6, duration: 1, text: '再见' },
    ],
    dependencies: [
      { id: 'd1', from: 'a1', to: 'a2', type: 'sequential' },
      { id: 'd-time', fromTime: 8, toTime: 9, type: 'time-window' },
    ],
    tailDuration: 0.5,
  };
}

function op(overrides = {}) {
  return {
    schema: W9_EDIT_OP_SCHEMA,
    op: 'timing.setNodeDuration',
    idempotencyKey: 'k-duration-1',
    target: { id: 'a1', targetType: 'action' },
    args: { duration: 2.25 },
    risk: 'safe',
    ...overrides,
  };
}

ok('注册表列出 W9-03 命名操作；W11 解禁 holdNodeTail 并可同事务写时长', () => {
  const names = listTimelineEditOps();
  for (const name of [
    'timing.setNodeDuration',
    'timing.shiftTimelineRange',
    'timing.holdNodeTail',
    'timing.setPlaybackPolicy',
    'timing.alignSubtitleRange',
    'timing.setTailDuration',
    'coverage.upsertCameraShot',
    'coverage.cutOnTurn',
    'coverage.insertReactionShot',
  ]) assert.ok(names.includes(name), name);

  const host = hostFixture();
  const hold = executeTimelineEditOp(host, op({
    op: 'timing.holdNodeTail',
    idempotencyKey: 'hold-1',
    args: { duration: 3 },
  }));
  // W11 WP-05 / D7：旧占位失败断言演进为真实 hold-tail 策略 + 可选 duration 写入。
  assert.equal(hold.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 3);
  assert.equal(host.tracks[0].nodes[0].playback.mode, 'hold-tail');
});

ok('duration op 执行并返回 before/after；非法值不写', () => {
  const host = hostFixture();
  const result = executeTimelineEditOp(host, op());
  assert.equal(result.ok, true);
  assert.equal(result.before, 1);
  assert.equal(result.after, 2.25);
  assert.equal(host.tracks[0].nodes[0].duration, 2.25);

  const invalid = executeTimelineEditOp(host, op({
    idempotencyKey: 'bad-duration',
    args: { duration: 0 },
  }));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'duration-positive-finite-required');
});

ok('存在真实 setNodeDuration 宿主方法时优先复用其校验/三位小数写入', () => {
  const host = hostFixture();
  let calledWith = null;
  host.setNodeDuration = (id, duration) => {
    calledWith = [id, duration];
    const node = host.tracks[0].nodes.find((item) => item.id === id);
    node.duration = Math.round(duration * 1000) / 1000;
    return node;
  };
  const result = executeTimelineEditOp(host, op({ args: { duration: 1.23456 } }));
  assert.equal(result.ok, true);
  assert.deepEqual(calledWith, ['a1', 1.235]);
  assert.equal(host.tracks[0].nodes[0].duration, 1.235);
});

ok('字幕对齐和 tail duration 只改明确字段', () => {
  const host = hostFixture();
  const sub = executeTimelineEditOp(host, op({
    op: 'timing.alignSubtitleRange',
    idempotencyKey: 'sub-1',
    target: { id: 's1', targetType: 'subtitle' },
    args: { start: 3.5, end: 5.25, durationSource: 'cue-range' },
  }));
  assert.equal(sub.ok, true);
  assert.deepEqual(sub.after, { time: 3.5, duration: 1.75 });
  assert.equal(host.subtitles[0].durationSource, 'cue-range');
  assert.equal(host.subtitles[0].text, '你好');

  const tail = executeTimelineEditOp(host, op({
    op: 'timing.setTailDuration',
    idempotencyKey: 'tail-1',
    target: { targetType: 'project' },
    args: { duration: 1.2 },
  }));
  assert.equal(tail.ok, true);
  assert.equal(host.tailDuration, 1.2);
});

ok('显式 closure 平移同时移动动作、相机、字幕和无节点引用时间依赖', () => {
  const host = hostFixture();
  const result = executeTimelineEditOp(host, op({
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'shift-closure-1',
    target: { scope: 'range' },
    risk: 'ripple',
    args: {
      delta: 1.5,
      start: 5,
      closure: {
        nodeIds: ['a2'],
        cameraCopyIds: ['g1'],
        captionIds: ['s2'],
        groupIds: [],
        unresolvedDependencies: [],
      },
    },
  }), { allowRipple: true });

  assert.equal(result.ok, true, result.message);
  assert.equal(host.tracks[0].nodes[0].time, 1);
  assert.equal(host.tracks[0].nodes[1].time, 6.5);
  assert.equal(host.cameraTrack.nodes[0].time, 2);
  assert.equal(host.cameraTrack.nodes[1].time, 6.5);
  assert.equal(host.subtitles[0].time, 2);
  assert.equal(host.subtitles[1].time, 7.5);
  assert.equal(host.dependencies[1].fromTime, 9.5);
  assert.equal(host.dependencies[1].toTime, 10.5);
  assert.equal(host.dependencies[0].from, 'a1');
});

ok('range-start 模式平移所有不早于起点的时间节点', () => {
  const host = hostFixture();
  const result = executeTimelineEditOp(host, op({
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'shift-range-1',
    target: { scope: 'range' },
    risk: 'ripple',
    args: { delta: -1, start: 5 },
  }), { allowRipple: true });
  assert.equal(result.ok, true);
  assert.equal(host.tracks[0].nodes[1].time, 4);
  assert.equal(host.cameraTrack.nodes[1].time, 4);
  assert.equal(host.subtitles[1].time, 5);
});

ok('未解析依赖、缺失 closure id 和未授权 ripple 均在写入前拒绝', () => {
  const unresolved = validateTimelineEditOp(op({
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'shift-bad-dep',
    risk: 'ripple',
    args: { delta: 1, closure: { unresolvedDependencies: [{ from: 'x' }] } },
  }), { allowRipple: true });
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.code, 'unresolved-dependencies');

  const host = hostFixture();
  const missing = executeTimelineEditOp(host, op({
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'shift-missing',
    risk: 'ripple',
    args: { delta: 1, closure: { nodeIds: ['missing'], unresolvedDependencies: [] } },
  }), { allowRipple: true });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'closure-ids-unresolved');
  assert.equal(host.tracks[0].nodes[1].time, 5);

  const unauthorized = applyTimingBatch(host, [op({
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'shift-unauthorized',
    risk: 'ripple',
    args: { delta: 1, start: 5 },
  })]);
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.code, 'ripple-confirmation-required');
  assert.equal(host.tracks[0].nodes[1].time, 5);
});

ok('operation 信封要求 JSON 字段、target、args 和幂等键', () => {
  assert.equal(validateTimelineEditOp({ op: 'timing.setNodeDuration' }).ok, false);
  assert.equal(validateTimelineEditOp(op({ idempotencyKey: '' })).code, 'operation-idempotency-key-required');
  assert.equal(validateTimelineEditOp(op({ target: null })).code, 'operation-target-required');
  assert.equal(validateTimelineEditOp(op({ args: null })).code, 'operation-args-object-required');
  assert.equal(validateTimelineEditOp(op({ risk: 'bogus' })).code, 'operation-risk-invalid');
  assert.equal(validateTimelineEditOp(op({ op: 'nope' })).code, 'unknown-edit-op');
});

ok('批次 receipt 带 W9 schema 且可 JSON 序列化', () => {
  const host = hostFixture();
  const result = applyTimingBatch(host, [op()]);
  assert.equal(result.ok, true);
  assert.equal(result.receipt.schema, W9_TIMING_BATCH_SCHEMA);
  assert.equal(result.receipt.operationCount, 1);
  assert.doesNotThrow(() => JSON.stringify(result.receipt));
});

ok('W9-03 不构造或校验 voxel.schedule-report/v1 假报告', async () => {
  const editSource = await readFile(fileURLToPath(new URL('../js/timeline-edit-ops.mjs', import.meta.url)), 'utf8');
  const batchSource = await readFile(fileURLToPath(new URL('../js/timing-batch-transaction.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(editSource, /voxel\.schedule-report\/v1/);
  assert.doesNotMatch(batchSource, /TimelineTransaction\.apply|voxel\.schedule-report\/v1/);
  assert.match(batchSource, /captureTimelineState/);
  assert.match(batchSource, /restoreTimelineState/);
});

console.log(`\nW9-03 edit ops: ${passed} passed, ${process.exitCode ? 'failures' : '0 failed'}`);
if (process.exitCode) process.exit(1);
