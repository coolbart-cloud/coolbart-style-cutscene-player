#!/usr/bin/env node
/**
 * P-w9proj-save-reopen.mjs — W9PROJ 组合工程保存/重开判据。
 *
 * 同一工程内组合：
 *   1) W9 duration 事务修改动作时长；
 *   2) 动作时长人工值 + duration 锁；
 *   3) 字幕时间锁；
 *   4) W9-06 coverage 切点事件与幂等键；
 * 导出 .voxel.json 后用新的 headless CutPlayer 走真实宏重建 + sidecar 合并，
 * 再导出一次，验证稀疏状态不会在二次保存时丢失。
 *
 * 不验证 WebGL 画面、真实文件保存对话框或浏览器点击。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const compilerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/coverage-shot-compiler.mjs')).href));
const batchMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href));
const overridesMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-overrides.mjs')).href));
const uiMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w9-timing-ui.mjs')).href));
const headlessMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const playerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const fixtureMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href));

const { compileCoveragePlan } = compilerMod;
const { applyTimingBatch } = batchMod;
const { markDurationOverride, cueIdentity } = overridesMod;
const { setCueTimeLock, setNodeDurationLock } = uiMod;
const { createHeadlessCutPlayer } = headlessMod;
const { CutPlayer } = playerMod;
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = fixtureMod;

CutPlayer.prototype._init = function initW9ProjPersistence() {};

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

function findNode(player, nodeId) {
  for (const track of player.tracks || []) {
    const node = track.nodes?.find((item) => String(item.id) === String(nodeId));
    if (node) return node;
  }
  return null;
}

function findCaption(player, cueIndex) {
  return (player.subtitles || []).find((item) => Number(item.cueIndex ?? item.index) === cueIndex) || null;
}

const groupWindow = { start: 1, end: 5 };
const coverageCues = [
  { cueId: 'c-a-1', start: 1.0, end: 1.6, speaker: 'A', text: '第一句' },
  { cueId: 'c-b-1', start: 2.0, end: 2.8, speaker: 'B', text: '第二句' },
  { cueId: 'c-a-2', start: 3.6, end: 4.4, speaker: 'A', text: '回应' },
];
const shots = [
  { shotId: 'shot-a-1', start: 1.0, end: 2.0, speakerRole: 'lead', sourceCueIds: ['c-a-1'] },
  { shotId: 'shot-b-1', start: 2.0, end: 3.6, speakerRole: 'support', sourceCueIds: ['c-b-1'] },
  { shotId: 'shot-a-2', start: 3.6, end: 5.0, speakerRole: 'lead', sourceCueIds: ['c-a-2'] },
];

const { player, ids } = createDualShotPlayer(CutPlayer);
player.tailDuration = 30;

// 1) 真实 W9 duration 事务修改源动作。
const durationOp = {
  op: 'timing.setNodeDuration',
  idempotencyKey: 'w9proj-duration-face-a',
  target: { id: ids.faceA, targetType: 'action' },
  args: { duration: 4.2 },
  risk: 'safe',
};
const durationResult = applyTimingBatch(player, [durationOp], {
  allowRipple: true,
  batchIdempotencyKey: 'w9proj-duration-batch',
});
ok(durationResult.ok === true, 'P1 W9 duration 批次执行成功', JSON.stringify(durationResult));
ok(Math.abs(findNode(player, ids.faceA)?.duration - 4.2) < 1e-6,
  'P2 源动作时长已改为 4.2s',
  String(findNode(player, ids.faceA)?.duration));

// 2) 人工值与锁分离记录，再同步节点内存锁字段。
player._w9TimingOverrides = markDurationOverride(
  player._w9TimingOverrides,
  ids.faceA,
  4.2,
  'w9-batch',
  durationResult.receipt?.batchId || null,
  { locked: true },
);
const nodeLockResult = setNodeDurationLock(player, ids.faceA, true);
ok(nodeLockResult.ok === true && findNode(player, ids.faceA).durationLock === true,
  'P3 动作时长锁写入 sidecar 状态和节点内存字段',
  JSON.stringify(nodeLockResult));

// 3) 字幕使用稳定 cueIndex 身份加时间锁。
const caption = player.addSubtitle(1.0, 'A', 'W9PROJ 锁定字幕', 3.4);
caption.cueIndex = 1;
caption.durationSource = 'w9-test';
const cueLockResult = setCueTimeLock(player, caption.id, true);
const cueStableKey = cueIdentity(caption);
ok(cueLockResult.ok === true && cueStableKey === 'cue-index:1',
  'P4 字幕锁使用 cue-index 稳定身份',
  JSON.stringify({ cueLockResult, cueStableKey }));
ok(caption.manualLock === true && caption.lockedFields?.includes('time'),
  'P5 字幕内存 manualLock/lockedFields 已同步');

// 4) coverage 切点通过同一 W9 事务写入。
const coveragePlan = compileCoveragePlan({
  convergeId: W8_FIXTURE_CONVERGE_ID,
  ...groupWindow,
  tracks: player.tracks,
  cameraTrack: player.cameraTrack,
  cues: coverageCues,
  shots,
  roleTracks: { lead: 'A', support: 'B' },
  roleLanes: { lead: 1, support: 2 },
}, { convergeId: W8_FIXTURE_CONVERGE_ID, reactionMinGap: 0.45 });
ok(coveragePlan.ok === true && coveragePlan.summary.cuts === 3,
  'P6 组合工程仍可编译 3 个 coverage 切点',
  JSON.stringify(coveragePlan.summary || coveragePlan.blocked));

const coverageResult = applyTimingBatch(player, coveragePlan.operations.filter((op) => op.op === 'coverage.cutOnTurn'), {
  batchIdempotencyKey: 'w9proj-coverage-batch',
});
ok(coverageResult.ok === true, 'P7 coverage 批次执行成功', JSON.stringify(coverageResult));
const coverageBefore = player.cameraTrack.nodes.filter((node) => String(node.w9CoverageKey || '').startsWith('w9cov:'));
ok(coverageBefore.length === 3, 'P8 保存前存在 3 个 coverage 幂等事件', String(coverageBefore.length));

// 5) 导出版本化工程容器。
const document = player.exportProjectDocument({ name: 'w9proj-save-reopen' });
const documentText = JSON.stringify(document);
ok(document?.schema === 'voxel.project/v1' && document?.macroText?.includes('dur=4.2'),
  'P9 macroText 保存可播放时长 4.2',
  document?.macroText?.slice(0, 500));
ok(document?.sidecar?.schema === 'voxel.project-sidecar/v1',
  'P10 sidecar schema 正确');
ok(document?.sidecar?.w9Timing?.manualNodeDurations?.[ids.faceA]?.duration === 4.2
  && document.sidecar.w9Timing.nodeLocks?.[ids.faceA]?.fields?.includes('duration'),
  'P11 sidecar 保存人工时长值和节点锁',
  JSON.stringify(document?.sidecar?.w9Timing));
ok(document?.sidecar?.w9Timing?.cueLocks?.['cue-index:1']?.fields?.includes('time'),
  'P12 sidecar 保存稳定字幕时间锁');
ok((document?.sidecar?.cameraNodes || []).filter((node) => String(node.w9CoverageKey || '').startsWith('w9cov:')).length === 3,
  'P13 sidecar 保存 3 个 coverage 稀疏身份字段');
ok(documentText.includes('w9CoverageKey') && documentText.includes('manualLock'),
  'P14 工程 JSON 文本包含 W9 持久化字段');

if (process.env.W9PROJ_BROWSER_FIXTURE) {
  fs.mkdirSync(path.dirname(process.env.W9PROJ_BROWSER_FIXTURE), { recursive: true });
  fs.writeFileSync(process.env.W9PROJ_BROWSER_FIXTURE, documentText, 'utf8');
}

// 6) 新 host 导入：真实宏重建 + sidecar 合并。
const reopened = createHeadlessCutPlayer(documentText);
ok(reopened.imported?.ok === true,
  'R1 工程可导入新的 headless CutPlayer',
  JSON.stringify(reopened.imported?.error || reopened.imported?.warnings));

const restoredNode = findNode(reopened.player, ids.faceA);
ok(Math.abs(restoredNode?.duration - 4.2) < 1e-6 && restoredNode?.durationLock === true,
  'R2 宏重建后动作时长与 durationLock 恢复',
  JSON.stringify({ duration: restoredNode?.duration, durationLock: restoredNode?.durationLock }));

const restoredCue = findCaption(reopened.player, 1);
ok(restoredCue?.manualLock === true && restoredCue?.lockedFields?.includes('time'),
  'R3 宏重建字幕恢复 manualLock/lockedFields',
  JSON.stringify(restoredCue && {
    cueIndex: restoredCue.cueIndex,
    manualLock: restoredCue.manualLock,
    lockedFields: restoredCue.lockedFields,
  }));

const restoredOverrides = reopened.player._w9TimingOverrides;
ok(restoredOverrides?.schema === 'voxel.w9-timing-overrides/v1'
  && restoredOverrides.cueLocks?.['cue-index:1']?.fields?.includes('time')
  && restoredOverrides.nodeLocks?.[ids.faceA]?.fields?.includes('duration')
  && restoredOverrides.manualNodeDurations?.[ids.faceA]?.duration === 4.2,
  'R4 host._w9TimingOverrides 完整恢复',
  JSON.stringify(restoredOverrides));

const restoredCoverage = (reopened.player.cameraTrack?.nodes || [])
  .filter((node) => String(node.w9CoverageKey || '').startsWith('w9cov:'));
ok(restoredCoverage.length === 3
  && restoredCoverage.every((node) => node.copyOf && node.lane >= 1 && node.convergeId === W8_FIXTURE_CONVERGE_ID),
  'R5 coverage 切点、copyOf/lane/convergeId 与幂等键恢复',
  JSON.stringify(restoredCoverage.map((node) => ({
    key: node.w9CoverageKey,
    copyOf: node.copyOf,
    lane: node.lane,
    convergeId: node.convergeId,
  }))));

// 7) 二次导出：合并后的 sidecar 不应丢字段。
const secondDocument = reopened.player.exportProjectDocument({ name: 'w9proj-reexport' });
ok(secondDocument?.sidecar?.w9Timing?.cueLocks?.['cue-index:1']
  && secondDocument.sidecar.w9Timing.nodeLocks?.[ids.faceA]
  && secondDocument.sidecar.w9Timing.manualNodeDurations?.[ids.faceA]?.duration === 4.2,
  'R6 重开后再次导出仍保留 W9 锁与人工时长');
ok((secondDocument?.sidecar?.cameraNodes || []).filter((node) => String(node.w9CoverageKey || '').startsWith('w9cov:')).length === 3,
  'R7 重开后再次导出仍保留 3 个 coverage sidecar 记录');

console.log(`\nW9PROJ save/reopen: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
