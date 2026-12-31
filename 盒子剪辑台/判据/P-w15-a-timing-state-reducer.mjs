#!/usr/bin/env node
/**
 * P-w15-a-timing-state-reducer.mjs — WP15-A 规划预演与真实事务同源状态归约。
 *
 * 验证：
 * 1. 同一组码头规划操作经过纯 reducer 预演，与真实 applyTimingBatch 后的时间字段一致；
 * 2. reducer 不修改输入状态；
 * 3. 未知操作明确失败，不静默半应用。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  reduceTimingOperations,
  snapshotTimingState,
  applyTimingOperationToDraft,
} from '../js/timing-state-reducer.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
} from '../js/macro-playback-application.mjs?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'docs', 'w11-evidence', 'fixtures', 'wp15-dock-dialogue-20261224.json'), 'utf8'));
let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
const clone = (v) => JSON.parse(JSON.stringify(v));

function stateFromFixture(initial) {
  const rawNodes = {};
  const track = [];
  for (const t of initial.tracks) {
    for (const n of t.nodes) {
      rawNodes[n.id] = clone(n);
      track.push({
        sourceNodeId: n.id, start: n.time, end: n.time + n.duration,
        duration: n.duration, convergeId: n.convergeId || null,
      });
    }
  }
  const cameraNode = [];
  const group = [];
  for (const g of initial.cameraTrack.nodes) {
    const item = { sourceNodeId: g.id, start: g.time, end: g.time + g.duration, duration: g.duration, convergeId: g.convergeId || null };
    group.push(clone(item));
    cameraNode.push(clone(item));
  }
  const subtitle = initial.subtitles.map((s) => ({
    sourceNodeId: s.id, start: s.time, end: s.time + s.duration, duration: s.duration,
  }));
  return {
    collections: { track, cameraNode, subtitle, group, dependency: [] },
    rawNodes,
    cues: FIXTURE.cues.map(clone),
  };
}

console.log('A. 纯 reducer 预演');
const initial = stateFromFixture(FIXTURE.initial);
const beforeSnapshot = JSON.stringify(snapshotTimingState(initial));
const host = clone(FIXTURE.initial);
const plan = buildMacroPlaybackAutoPlan(host, { cues: clone(FIXTURE.cues) });
ok('1 规划产生时长与 ripple 操作', plan.operations.some((op) => op.op === 'timing.setNodeDuration')
  && plan.operations.some((op) => op.op === 'timing.shiftTimelineRange'),
  JSON.stringify(plan.operations.map((op) => op.op)));

const reduced = reduceTimingOperations(initial, plan.operations);
ok('1 全部操作被 reducer 识别并成功归约', reduced.ok === true && reduced.results.every((r) => r.ok !== false),
  JSON.stringify(reduced.results));

console.log('B. 与真实事务结果对齐');
const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
ok('2 真实事务应用成功', applied.ok === true, JSON.stringify(applied));

const pre = snapshotTimingState(reduced.state);
const byId = (list, id) => list.find((x) => x.id === id);
for (const [id, exp] of Object.entries(FIXTURE.expected.final.tracks)) {
  const interval = byId(pre.track, id);
  const node = host.tracks.flatMap((t) => t.nodes).find((n) => n.id === id);
  ok(`2 动作 ${id} reducer 与真实事务一致`,
    near(interval.start, node.time) && near(interval.duration, node.duration) && near(interval.end, node.time + node.duration)
    && near(node.time, exp.time) && near(node.duration, exp.duration),
    JSON.stringify({ reducer: interval, host: { time: node.time, duration: node.duration }, expected: exp }));
}
for (const [id, exp] of Object.entries(FIXTURE.expected.final.subtitles)) {
  const interval = byId(pre.subtitle, id);
  const sub = host.subtitles.find((s) => s.id === id);
  ok(`2 字幕 ${id} reducer 与真实事务一致`,
    near(interval.start, sub.time) && near(interval.duration, sub.duration)
    && near(sub.time, exp.time) && near(sub.duration, exp.duration),
    JSON.stringify({ reducer: interval, host: sub, expected: exp }));
}
for (const [id, exp] of Object.entries(FIXTURE.expected.final.groups)) {
  const interval = byId(pre.group, id);
  const g = host.cameraTrack.nodes.find((n) => n.id === id);
  ok(`2 汇流组 ${id} reducer 与真实事务一致`,
    near(interval.start, g.time) && near(interval.duration, g.duration)
    && near(g.time, exp.time) && near(g.duration, exp.duration),
    JSON.stringify({ reducer: interval, host: g, expected: exp }));
}

console.log('C. 不可变与未知操作');
ok('3 reducer 不修改输入状态', JSON.stringify(snapshotTimingState(initial)) === beforeSnapshot);
const unknown = applyTimingOperationToDraft(clone(initial), { op: 'timing.unknown', target: { id: 'a1' }, args: {} });
ok('3 未知操作明确失败而非静默成功', unknown.ok === false && unknown.code === 'unsupported-operation', JSON.stringify(unknown));

console.log(JSON.stringify({ judgment: 'P-w15-a-timing-state-reducer', passed, failed: 0 }));