#!/usr/bin/env node
/**
 * P-w9-ui-coverage-panel.mjs — W9-06 最小镜头覆盖面板数据接线。
 * 不模拟浏览器点击；DOM 结构只做静态契约检查。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const ui = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w9-timing-ui.mjs')).href));
const batch = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href));
const playerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const fixture = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href));

const { buildCoverageUiPlan, selectUiOperations, isUiOperationSelected, operationLabel } = ui;
const { applyTimingBatch, getTimingBatchHistory } = batch;
const { CutPlayer } = playerMod;
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = fixture;

CutPlayer.prototype._init = function initW9CoverageUi() {};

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

const cues = [
  { cueId: 'c-a-1', start: 1.0, end: 1.6, speaker: 'A' },
  { cueId: 'c-b-1', start: 2.0, end: 2.8, speaker: 'B' },
  { cueId: 'c-a-2', start: 3.6, end: 4.4, speaker: 'A' },
];
const shots = [
  { shotId: 's1', start: 1, end: 2, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-1'] },
  { shotId: 's2', start: 2, end: 3.6, speakerRole: 'support', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-b-1'] },
  { shotId: 's3', start: 3.6, end: 5, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-2'] },
];

test('UI coverage builder 生成切点和需确认反应候选', () => {
  const { player } = createDualShotPlayer(CutPlayer);
  player.tailDuration = 30;
  const built = buildCoverageUiPlan(player, {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    start: 1,
    end: 5,
    cues,
    shots,
    roleTracks: { lead: 'A', support: 'B' },
  });
  assert.equal(built.coveragePlan.schema, 'voxel.w9-coverage-plan/v1');
  assert.equal(built.coveragePlan.summary.cuts, 3);
  assert.equal(built.coveragePlan.summary.reactions, 1);
  assert.match(operationLabel(built.coveragePlan.operations[0]), /@1\.00s/);
});

test('默认勾选说话人切点，不自动勾选反应候选；联合选择可提交 W9 批次', () => {
  const { player } = createDualShotPlayer(CutPlayer);
  player.tailDuration = 30;
  const { coveragePlan } = buildCoverageUiPlan(player, {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    start: 1,
    end: 5,
    cues,
    shots,
    roleTracks: { lead: 'A', support: 'B' },
  });

  const cuts = coveragePlan.operations.filter((op) => op.op === 'coverage.cutOnTurn');
  const reactions = coveragePlan.operations.filter((op) => op.op === 'coverage.insertReactionShot');
  assert.equal(cuts.every(isUiOperationSelected), true);
  assert.equal(reactions.every((op) => !isUiOperationSelected(op)), true);

  const keys = cuts.map((op) => op.idempotencyKey);
  const selected = selectUiOperations(null, coveragePlan, keys);
  assert.equal(selected.length, 3);

  const result = applyTimingBatch(player, selected, {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(player.cameraTrack.nodes.filter((n) => n.w9Coverage?.coverageKind === 'speaker-cut').length, 3);
  assert.equal(getTimingBatchHistory(player).undo, 1);
});

test('默认自动角色归纳可生成计划；显式关闭自动绑定时返回阻塞', () => {
  const { player } = createDualShotPlayer(CutPlayer);
  delete player.w8SpeakerMaps;
  const autoBuilt = buildCoverageUiPlan(player, {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    start: 1,
    end: 5,
    cues,
    shots,
  });
  assert.equal(autoBuilt.coveragePlan.ok, true, JSON.stringify(autoBuilt.coveragePlan.blocked));
  assert.ok(['auto-first-speaker-order', 'group-member-complement'].includes(autoBuilt.roleBinding?.source));

  const { coveragePlan } = buildCoverageUiPlan(player, {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    start: 1,
    end: 5,
    cues,
    shots,
    roleBindingPolicy: 'explicit-only',
  });
  assert.equal(coveragePlan.ok, false);
  assert.ok(coveragePlan.blocked.some((item) => item.code === 'role-track-unresolved'));
});

test('HTML 面板包含独立镜头覆盖列表并复用 W9 模块', () => {
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const uiSource = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  for (const id of ['w9CoverageSummary', 'w9CoverageList']) {
    assert.match(html, new RegExp(`id="${id}"`), `缺少 ${id}`);
  }
  assert.match(html, /buildCoverageUiPlan|mountW9TimingPanel/);
  assert.match(html, /onScopeChange:\s*__wp16HandleW9ScopeChange/);
  assert.match(html, /w9-timing-ui\.mjs\?v=\d{12}/);
  // 阶段桥接器返回的待确认/阻断文案不能被 change 后的第二次本地 preview 覆盖：
  // WP16-C2 后刷新条件扩展为 handled/appliedAny，但刷新后必须重放桥接 statusText。
  assert.match(uiSource, /scopeResult\?\.refreshPanel === true/);
  assert.match(uiSource, /lastPlan = null;\s*preview\(\);\s*if \(resultMessage\) message\(resultMessage, resultKind\);/);
});

console.log(`\nW9-06 coverage UI: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
