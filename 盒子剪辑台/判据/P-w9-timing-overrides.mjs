#!/usr/bin/env node
/**
 * P-w9-timing-overrides.mjs — W9-07 人工时长/字幕锁、SRT 重导合并与 sidecar 持久化。
 */

import assert from 'node:assert/strict';
import {
  W9_TIMING_OVERRIDES_SCHEMA,
  normalizeTimingOverrides,
  markDurationOverride,
  lockCueTime,
  planSrtReimport,
  applyCueTimeDecisions,
  cueIdentity,
} from '../js/timing-overrides.mjs?v=202612292140';
import {
  extractSchedulingSidecar,
  serializeProjectDocument,
  parseProjectDocument,
} from '../js/interchange/project-document.mjs?v=202612292140';
import { createTimelineHostFromDocument } from '../lib/timeline-project-host.mjs?v=202612292140';
import { buildUpdatedProjectSidecar } from '../lib/macro-subtitle-writer.mjs?v=202612292140';
import { importSrtCommand } from '../lib/cli-srt.mjs?v=202612292140';
import { resolveTimingLocks } from '../js/w9-timing-ui.mjs?v=202612292140';

let pass = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    pass += 1;
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (error) {
    failures.push({ name, error });
    process.stdout.write(`  ✗ ${name}: ${error.message}\n`);
  }
}

const existingCue = {
  id: 'caption-random-old',
  cueIndex: 1,
  time: 1,
  duration: 1,
  text: '旧文本',
  speaker: 'A',
  durationSource: 'manual-trim',
};
const incomingCue = {
  index: 1,
  start: 3,
  end: 4,
  text: '新 SRT 文本',
  speaker: 'A',
};

test('未锁定人工时间与 SRT 不同：产生冲突且不采用 SRT 时间，但文本可更新', () => {
  const plan = planSrtReimport([existingCue], [incomingCue], null);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.conflictCueIds, ['cue-index:1']);
  assert.equal(plan.cues[0].start, 1);
  assert.equal(plan.cues[0].duration, 1);
  assert.equal(plan.cues[0].text, '新 SRT 文本');
  assert.equal(plan.conflicts[0].code, 'manual-time-conflict');
});

test('forceSrtTimes 才覆盖未锁定人工时间', () => {
  const plan = planSrtReimport([existingCue], [incomingCue], null, { forceSrtTimes: true });
  assert.equal(plan.conflictCueIds.length, 0);
  assert.equal(plan.cues[0].start, 3);
  assert.equal(plan.cues[0].duration, 1);
  assert.equal(plan.conflicts.some(item => item.code === 'manual-time-overwritten-by-force'), true);
});

test('显式锁定字幕后重复导入：保留时间并产生 locked-cue-preserved，文本仍更新', () => {
  const key = cueIdentity(existingCue);
  const overrides = lockCueTime(null, key, { now: '2026-12-20T00:00:00.000Z' });
  const plan = planSrtReimport(
    [{ ...existingCue, durationSource: 'explicit-srt' }],
    [incomingCue],
    overrides
  );
  assert.deepEqual(plan.lockedCueIds, [key]);
  assert.deepEqual(plan.preservedCueIds, [key]);
  assert.equal(plan.conflicts[0].code, 'locked-cue-preserved');
  assert.equal(plan.cues[0].start, 1);
  assert.equal(plan.cues[0].text, '新 SRT 文本');

  const captions = [{ cueIndex: 1, time: 3, duration: 1, text: '新 SRT 文本' }];
  const applied = applyCueTimeDecisions(captions, plan);
  assert.equal(applied.changedCount, 1);
  assert.equal(captions[0].time, 1);
  assert.equal(captions[0].manualLock, true);
});

test('markDurationOverride 默认只记录人工值；locked=true 才写时长锁', () => {
  const manual = markDurationOverride(null, 'a1', 5.2, 'w9-batch', 'plan-1');
  assert.equal(manual.schema, W9_TIMING_OVERRIDES_SCHEMA);
  assert.equal(manual.manualNodeDurations.a1.duration, 5.2);
  assert.equal(manual.nodeLocks.a1, undefined);

  const locked = markDurationOverride(manual, 'a1', 5.2, 'manual-lock', 'plan-1', { locked: true });
  assert.deepEqual(locked.nodeLocks.a1.fields, ['duration']);
  assert.equal(locked.nodeLocks.a1.planId, 'plan-1');
});

test('normalize 容忍旧工程缺省/脏 W9 字段', () => {
  const state = normalizeTimingOverrides({
    cueLocks: { x: { fields: ['time', 'unknown'] }, bad: null },
    manualNodeDurations: { a: { duration: -1 }, b: { duration: 2 } },
  });
  assert.deepEqual(state.cueLocks.x.fields, ['time']);
  assert.equal(state.cueLocks.bad, undefined);
  assert.equal(state.manualNodeDurations.a, undefined);
  assert.equal(state.manualNodeDurations.b.duration, 2);
});

test('SRT import CLI 内核：未锁冲突拒绝写回，force 可覆盖；锁定时间放行且保留', () => {
  const macroText = [
    '[场景]',
    'type=plains',
    '',
    '[字幕]',
    '1: 1.0: A："旧文本" dur=1',
    '',
  ].join('\n');
  const baseDoc = parseProjectDocument(serializeProjectDocument({ macroText }));
  const timeline = createTimelineHostFromDocument(baseDoc);
  timeline.host.subtitles[0].cueIndex = 1;
  timeline.host.subtitles[0].durationSource = 'manual-trim';
  const sidecar = buildUpdatedProjectSidecar(baseDoc, timeline.host);

  const srtAt = (start, end, text) => [
    '1',
    `00:00:0${start.toFixed(3).replace('.', ',')} --> 00:00:0${end.toFixed(3).replace('.', ',')}`,
    `A：${text}`,
    '',
  ].join('\n');
  const incoming = srtAt(1.2, 2.3, '新文本');

  const manualProject = JSON.stringify(serializeProjectDocument({ macroText, sidecar }));
  const blocked = importSrtCommand(manualProject, incoming, {});
  assert.equal(blocked.code, 2);
  assert.equal(blocked.result.error.code, 'SRT_MANUAL_TIME_CONFLICTS');
  assert.deepEqual(blocked.result.error.timing.conflictCueIds, ['cue-index:1']);
  assert.equal(blocked.documentText, undefined);

  const forced = importSrtCommand(manualProject, incoming, { forceSrtTimes: true });
  assert.equal(forced.code, 0, forced.stdout);
  assert.equal(forced.result.timing.forceSrtTimes, true);

  const lockedSidecar = {
    ...sidecar,
    w9Timing: lockCueTime(null, 'cue-index:1'),
  };
  const lockedProject = JSON.stringify(serializeProjectDocument({ macroText, sidecar: lockedSidecar }));
  const locked = importSrtCommand(lockedProject, incoming, {});
  assert.equal(locked.code, 0, locked.stdout);
  assert.deepEqual(locked.result.timing.lockedCueIds, ['cue-index:1']);
  assert.ok(locked.documentText.includes('"manualLock": true'));
});

test('UI plan 锁解析把持久化 cue-index/node 锁映射到当前内存 id', () => {
  const overrides = markDurationOverride(
    lockCueTime(null, 'cue-index:7'),
    'a1',
    2,
    'manual-lock',
    null,
    { locked: true }
  );
  const host = {
    subtitles: [{ id: 'random-new-id', cueIndex: 7, time: 1, duration: 1 }],
    tracks: [{ nodes: [{ id: 'a1', type: 'action', duration: 2 }] }],
    _w9TimingOverrides: overrides,
  };
  const locks = resolveTimingLocks(host);
  assert.deepEqual(locks.lockedCueIds, ['random-new-id']);
  assert.deepEqual(locks.lockedNodeIds, ['a1']);
});

test('sidecar.w9Timing 与字幕锁可导出、宏重建合并并再次导出', () => {
  const macroText = [
    '[场景]',
    'type=plains',
    '',
    '[字幕]',
    '1: 1.0: A："旧文本" dur=1',
    '',
  ].join('\n');

  const firstDoc = serializeProjectDocument({ macroText });
  const host1 = createTimelineHostFromDocument(parseProjectDocument(firstDoc)).host;
  assert.equal(host1.subtitles.length, 1);
  const cueKey = cueIdentity(host1.subtitles[0]);
  host1._w9TimingOverrides = lockCueTime(null, cueKey, { now: '2026-12-20T00:00:00.000Z' });
  host1.subtitles[0].cueIndex = 1;
  host1.subtitles[0].manualLock = true;

  const sidecar1 = extractSchedulingSidecar(host1);
  assert.equal(sidecar1.w9Timing.schema, W9_TIMING_OVERRIDES_SCHEMA);
  assert.equal(Object.keys(sidecar1.w9Timing.cueLocks).length, 1);
  assert.equal(sidecar1.captions[0].manualLock, true);

  const rebuiltDoc = serializeProjectDocument({ macroText, sidecar: sidecar1 });
  const parsedDoc = parseProjectDocument(rebuiltDoc);
  assert.equal(parsedDoc.sidecar.w9Timing.schema, W9_TIMING_OVERRIDES_SCHEMA);

  const host2 = createTimelineHostFromDocument(parsedDoc).host;
  assert.ok(host2._w9TimingOverrides, 'merge 后 host 应持有 W9 overrides');
  assert.equal(Object.keys(host2._w9TimingOverrides.cueLocks).length, 1);
  assert.equal(host2.subtitles[0].manualLock, true);

  const sidecar2 = extractSchedulingSidecar(host2);
  assert.equal(Object.keys(sidecar2.w9Timing.cueLocks).length, 1);
  assert.equal(sidecar2.captions[0].manualLock, true);
});

if (failures.length) {
  process.stdout.write(`\nW9-07 判据失败：${failures.length}/${pass + failures.length}\n`);
  process.exit(1);
}
process.stdout.write(`\nW9-07 判据通过：${pass}/0\n`);
