#!/usr/bin/env node
/**
 * P-w9-ui-lock-panel.mjs — W9-07 面板逐条时间锁的数据接线。
 * 不模拟 DOM 点击；按钮事件由静态 HTML/模块接线和浏览器验收覆盖。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const ui = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w9-timing-ui.mjs')).href));

const {
  collectLockTargets,
  collectTimingGroups,
  setCueTimeLock,
  setNodeDurationLock,
  cueTimeLockState,
  nodeDurationLockState,
  buildTimingUiPlan,
} = ui;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

function makeHost() {
  return {
    tailDuration: 10,
    tracks: [{
      id: 'A',
      characterId: 'A',
      nodes: [{ id: 'a1', characterId: 'A', type: 'idle', time: 4, duration: 4, convergeId: 'g1' }],
    }],
    cameraTrack: {
      nodes: [{ id: 'grp-ephemeral', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }],
    },
    subtitles: [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '需要更长动作窗口的台词' }],
  };
}

test('锁目标收集当前组字幕和动作，组下拉使用稳定 convergeId', () => {
  const host = makeHost();
  const targets = collectLockTargets(host, { convergeId: 'g1' });
  assert.equal(targets.cues.some((cue) => cue.cueId === 's1'), true);
  assert.equal(targets.nodes.some((node) => node.id === 'a1'), true);
  assert.equal(targets.group?.convergeId, 'g1');

  const groups = collectTimingGroups(host);
  assert.equal(groups[0]?.id, 'g1');
  assert.equal(groups[0]?.convergeId, 'g1');

  const projectedGroups = collectTimingGroups({}, {
    effective: { groups: [{ sourceNodeId: 'grp-ephemeral', convergeId: 'g1', start: 1, end: 5 }] },
  });
  assert.deepEqual(projectedGroups.map((group) => [group.id, group.sourceNodeId]), [['g1', 'grp-ephemeral']]);
});

test('字幕时间锁写入稳定 sidecar 身份和内存标记，解锁可清除', () => {
  const host = makeHost();
  const locked = setCueTimeLock(host, 's1', true);
  assert.equal(locked.ok, true);
  assert.match(locked.key, /^caption:s1$/);
  assert.equal(host.subtitles[0].manualLock, true);
  assert.deepEqual(host.subtitles[0].lockedFields, ['time']);
  assert.equal(cueTimeLockState(host, host.subtitles[0]).locked, true);
  assert.ok(host._w9TimingOverrides.cueLocks[locked.key]);

  const unlocked = setCueTimeLock(host, 's1', false);
  assert.equal(unlocked.ok, true);
  assert.equal(host.subtitles[0].manualLock, undefined);
  assert.deepEqual(host.subtitles[0].lockedFields, []);
  assert.equal(cueTimeLockState(host, host.subtitles[0]).locked, false);
  assert.equal(host._w9TimingOverrides.cueLocks[locked.key], undefined);
});

test('动作时长锁使 W9 plan 进入 manual-override-conflict 且不生成 duration 写入', () => {
  const host = makeHost();
  const locked = setNodeDurationLock(host, 'a1', true);
  assert.equal(locked.ok, true);
  assert.equal(host.tracks[0].nodes[0].durationLock, true);
  assert.equal(nodeDurationLockState(host, { id: 'a1' }).locked, true);

  const built = buildTimingUiPlan(host, { convergeId: 'g1', includeCoverage: false });
  assert.ok(
    built.plan.conflicts.some((item) => item.code === 'manual-override-conflict'),
    JSON.stringify(built.plan.conflicts),
  );
  assert.equal(
    built.plan.operations.some((op) => op.op === 'timing.setNodeDuration'),
    false,
  );

  setNodeDurationLock(host, 'a1', false);
  assert.equal(host.tracks[0].nodes[0].durationLock, undefined);
  const unlockedPlan = buildTimingUiPlan(host, { convergeId: 'g1', includeCoverage: false });
  assert.equal(
    unlockedPlan.plan.operations.some((op) => op.op === 'timing.setNodeDuration'),
    true,
  );
});

test('HTML 暴露锁容器，UI 模块生成按钮事件并更新缓存版本', () => {
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  assert.match(html, /id="w9LockList"/);
  assert.match(js, /toggle-cue-time/);
  assert.match(js, /toggle-node-duration/);
  assert.match(html, /w9-timing-ui\.mjs\?v=\d{12}/);
});

console.log(`\nW9-07 lock UI: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
