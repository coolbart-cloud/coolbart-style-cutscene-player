#!/usr/bin/env node
/**
 * P-w9-ui-timing-panel.mjs — W9-05 最小节奏 UI 数据接线与历史路由判据。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  buildTimingUiPlan,
  selectPlanOperations,
  operationLabel,
  chooseBottomUndo,
  chooseBottomRedo,
  bottomHistoryButtonState,
  collectTimingGroups,
} from '../js/w9-timing-ui.mjs?v=202612292140';
import {
  applyTimingBatch,
  getTimingBatchHistory,
  resetTimingBatchHistory,
} from '../js/timing-batch-transaction.mjs?v=202612292140';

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
      position: [-4, 0, 0],
      nodes: [{ id: 'a1', characterId: 'A', type: 'idle', time: 4, duration: 4, convergeId: 'g1' }],
    }],
    cameraTrack: {
      nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }],
    },
    subtitles: [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '需要更长动作窗口的台词' }],
  };
}

test('UI plan 从当前字幕和投影生成稳定 duration 候选', () => {
  const host = makeHost();
  const built = buildTimingUiPlan(host, { convergeId: 'g1' });
  assert.equal(built.plan.schema, 'voxel.w9-timing-plan/v1');
  assert.equal(built.cues.length, 1);
  assert.ok(collectTimingGroups(host, built.projection).some((g) => g.id === 'g1'));
  const op = built.plan.operations.find((item) => item.op === 'timing.setNodeDuration');
  assert.ok(op, `应有 duration op：${JSON.stringify(built.plan.conflicts)}`);
  assert.equal(op.target.id, 'a1');
  assert.equal(op.args.duration, 5.2);
  assert.match(operationLabel(op), /a1.*5\.20s/);
});

test('勾选过滤只返回选中的 JSON op', () => {
  const plan = {
    operations: [
      { idempotencyKey: 'k1', op: 'timing.setNodeDuration' },
      { idempotencyKey: 'k2', op: 'timing.alignSubtitleRange' },
    ],
  };
  assert.equal(selectPlanOperations(plan, ['k2']).length, 1);
  assert.equal(selectPlanOperations(plan, new Set(['k1']))[0].idempotencyKey, 'k1');
  assert.deepEqual(selectPlanOperations(plan, ['missing']), []);
});

test('UI 选中批次可提交，W9 undo/redo 优先于普通时间线历史', () => {
  const host = makeHost();
  const built = buildTimingUiPlan(host, { convergeId: 'g1' });
  const op = built.plan.operations.find((item) => item.op === 'timing.setNodeDuration');

  // WP14-M 后该夹具只有时长缺口、没有下游碰撞：op.risk=safe，
  // allowRipple=false 不应拒绝；真正的 ripple 配对闸门由 P-w14-m 专项覆盖。
  const applied = applyTimingBatch(host, [op], { allowRipple: false });
  assert.equal(applied.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 5.2);
  assert.equal(getTimingBatchHistory(host).undo, 1);

  const undoChoice = chooseBottomUndo(host);
  assert.equal(undoChoice.stack, 'w9-batch');
  const undone = undoChoice.run();
  assert.equal(undone.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 4);

  const redoChoice = chooseBottomRedo(host);
  assert.equal(redoChoice.stack, 'w9-batch');
  const redone = redoChoice.run();
  assert.equal(redone.ok, true);
  assert.equal(host.tracks[0].nodes[0].duration, 5.2);

  const state = bottomHistoryButtonState(host);
  assert.equal(state.undoStack, 'w9-batch');
  assert.match(state.undoLabel, /对白批次/);
});

test('W9 栈为空时底部路由回退到 timeline edit，而不是 W8 schedule', () => {
  const calls = [];
  const host = {
    getTimelineEditHistory: () => ({ undo: 2, redo: 1 }),
    undoTimelineEdit: () => { calls.push('undo-edit'); return { ok: true }; },
    redoTimelineEdit: () => { calls.push('redo-edit'); return { ok: true }; },
  };

  const undo = chooseBottomUndo(host);
  const redo = chooseBottomRedo(host);
  assert.equal(undo.stack, 'timeline-edit');
  assert.equal(redo.stack, 'timeline-edit');
  undo.run();
  redo.run();
  assert.deepEqual(calls, ['undo-edit', 'redo-edit']);

  const state = bottomHistoryButtonState(host);
  assert.equal(state.undoDisabled, false);
  assert.equal(state.redoDisabled, false);
  assert.equal(state.undoLabel, '↩ 撤销移动');
});

test('resetTimingBatchHistory 释放浏览器重导入前的旧批次栈', () => {
  const host = makeHost();
  const built = buildTimingUiPlan(host, { convergeId: 'g1' });
  const op = built.plan.operations.find((item) => item.op === 'timing.setNodeDuration');
  applyTimingBatch(host, [op], { allowRipple: true });
  assert.equal(getTimingBatchHistory(host).undo, 1);
  resetTimingBatchHistory(host);
  assert.equal(getTimingBatchHistory(host).undo, 0);
  assert.equal(getTimingBatchHistory(host).redo, 0);
});

test('cut-player.html 暴露 W9 面板、授权项、重做按钮和分栈路由接线', () => {
  const htmlPath = new URL('../cut-player.html', import.meta.url);
  const html = fs.readFileSync(htmlPath, 'utf8');
  for (const id of [
    'w9TimingPanel',
    'w9TimingSummary',
    'w9TimingGapList',
    'w9TimingPreviewBtn',
    'w9TimingApplyBtn',
    'w9TimingUndoBtn',
    'w9TimingMessage',
    'w9TimingGroupSelect',
    'w9TimingAllowRipple',
    'w9TimingAllowOverwriteManual',
    'w9TimingAllowAmbiguousIdentity',
    'redoTimelineEditBtn',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `缺少 DOM id ${id}`);
  }

  assert.match(html, /from '\.\/js\/w9-timing-ui\.mjs/);
  assert.match(html, /mountW9TimingPanel\(/);
  assert.match(html, /chooseBottomUndo\(player\)/);
  assert.match(html, /chooseBottomRedo\(player\)/);
  assert.match(html, /resetTimingBatchHistory\(player\)/);
  assert.match(html, /historyStack|w9-batch/);
  // W9 面板不得用阻塞 confirm 代替内联风险授权。
  const panelStart = html.indexOf('id="w9TimingPanel"');
  const panelEnd = html.indexOf('</section>', panelStart);
  const panelHtml = html.slice(panelStart, panelEnd);
  assert.doesNotMatch(panelHtml, /\b(?:window\.)?(?:confirm|prompt)\s*\(/);
});

console.log(`\nW9-05 timing UI: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
