#!/usr/bin/env node
/**
 * P-w9-coverage-compiler-ops.mjs — W9-06-S1/S2/S3
 *
 * 稳定角色/动作绑定、对白切点与听者反应候选编译、coverage 命名操作执行、
 * 幂等写入和 W9 批次撤销。真实 WebGL 画面验收不在本判据范围。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const compilerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/coverage-shot-compiler.mjs')).href));
const opsMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timeline-edit-ops.mjs')).href));
const batchMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timing-batch-transaction.mjs')).href));
const cliTimingMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-timing.mjs')).href));
const headlessMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const playerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const fixtureMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href));

const { compileCoveragePlan } = compilerMod;
const { executeTimelineEditOp } = opsMod;
const { applyTimingBatch, undoTimingBatch } = batchMod;
const { planCoverageCommand, applyCoverageCommand } = cliTimingMod;
const { createHeadlessCutPlayer } = headlessMod;
const { CutPlayer } = playerMod;
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = fixtureMod;

CutPlayer.prototype._init = function initW9CoverageCompiler() {};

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

const groupWindow = { start: 1, end: 5 };
const cues = [
  { cueId: 'c-a-1', start: 1.0, end: 1.6, speaker: 'A', text: '第一句' },
  { cueId: 'c-b-1', start: 2.0, end: 2.8, speaker: 'B', text: '第二句' },
  { cueId: 'c-a-2', start: 3.6, end: 4.4, speaker: 'A', text: '回应' },
];
const shots = [
  { shotId: 'shot-a-1', start: 1.0, end: 2.0, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-1'] },
  { shotId: 'shot-b-1', start: 2.0, end: 3.6, speakerRole: 'support', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-b-1'] },
  { shotId: 'shot-a-2', start: 3.6, end: 5.0, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-2'] },
];

function compilerInput(player) {
  return {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    ...groupWindow,
    tracks: player.tracks,
    cameraTrack: player.cameraTrack,
    cues,
    shots,
    roleTracks: { lead: 'A', support: 'B' },
    roleLanes: { lead: 1, support: 2 },
  };
}

const { player, ids } = createDualShotPlayer(CutPlayer);
player.tailDuration = 30;

const plan = compileCoveragePlan(compilerInput(player), {
  convergeId: W8_FIXTURE_CONVERGE_ID,
  reactionMinGap: 0.45,
});

ok(plan.ok === true && plan.code === 'ready', 'C1 双人长动作与 cue 可解析为稳定 coverage 计划', JSON.stringify({ code: plan.code, blocked: plan.blocked }));
ok(plan.summary.cuts === 3 && plan.summary.reactions === 1,
  'C2 生成 3 个说话人切点和 1 个听者反应候选', JSON.stringify(plan.summary));

const cutOps = plan.operations.filter((op) => op.op === 'coverage.cutOnTurn');
const reactionOps = plan.operations.filter((op) => op.op === 'coverage.insertReactionShot');
ok(cutOps.map((op) => [op.args.at, op.args.actionId, op.args.lane]).join('|')
  === [
    [1, ids.faceA, 1],
    [2, ids.reactB, 2],
    [3.6, ids.faceA, 1],
  ].map((row) => row.join(',')).join('|'),
  'C3 切点绑定到正确时刻、源动作和 lane',
  JSON.stringify(cutOps.map((op) => [op.args.at, op.args.actionId, op.args.lane])));

ok(reactionOps.length === 1
  && reactionOps[0].args.at === 2.8
  && reactionOps[0].args.duration > 0.79
  && reactionOps[0].args.actionId === ids.faceA
  && reactionOps[0].args.reactionToCueId === 'c-b-1'
  && reactionOps[0].requiresConfirmation === true,
  'C4 B 语音结束到 A 下一句之间的空隙生成 A 反应候选且需确认',
  JSON.stringify(reactionOps[0]?.args));

const keySet = new Set(plan.operations.map((op) => op.idempotencyKey));
ok(keySet.size === plan.operations.length, 'C5 每个 coverage op 具有稳定且互不相同的幂等键');

const repeatedPlan = compileCoveragePlan(compilerInput(player), {
  convergeId: W8_FIXTURE_CONVERGE_ID,
  reactionMinGap: 0.45,
});
ok(JSON.stringify(repeatedPlan.operations.map((op) => op.idempotencyKey))
  === JSON.stringify(plan.operations.map((op) => op.idempotencyKey)),
  'C6 相同输入重复编译得到相同幂等键');

const ambiguous = compileCoveragePlan({
  convergeId: W8_FIXTURE_CONVERGE_ID,
  ...groupWindow,
  tracks: player.tracks,
  cues,
  shots,
}, { convergeId: W8_FIXTURE_CONVERGE_ID });
ok(ambiguous.ok === false
  && ambiguous.blocked.some((item) => item.code === 'role-track-unresolved'),
  'C7 缺少 lead/support 到角色轨映射时显式阻塞，不按 A/B 顺序猜身份',
  JSON.stringify(ambiguous.blocked));

const beforeCount = player.cameraTrack.nodes.length;
const applyResult = applyTimingBatch(player, cutOps, { allowAmbiguousIdentity: false });
ok(applyResult.ok === true, 'E1 三个切点通过 W9 批次事务执行', JSON.stringify(applyResult));
const createdCuts = player.cameraTrack.nodes.filter((node) => node.w9Coverage?.coverageKind === 'speaker-cut');
ok(createdCuts.length === 3
  && createdCuts.every((node) => player.evaluateCopyValidity(node).ok),
  'E2 实际写入 3 个相机事件且通过 copyOf/汇流有效性校验',
  JSON.stringify(createdCuts.map((node) => ({ time: node.time, copyOf: node.copyOf, lane: node.lane }))));

const replay = executeTimelineEditOp(player, cutOps[0]);
ok(replay.ok === true && replay.created === false && replay.nodeId === createdCuts[0].id,
  'E3 同一幂等操作重放更新原事件而不是新增重复相机节点',
  JSON.stringify(replay));
ok(player.cameraTrack.nodes.length === beforeCount + 3, 'E4 幂等重放后相机节点总数不变');

const reactionResult = executeTimelineEditOp(player, reactionOps[0]);
ok(reactionResult.ok === true && reactionResult.created === true,
  'E5 反应候选可由同一执行器写入', JSON.stringify(reactionResult));
const reactionNode = player.cameraTrack.nodes.find((node) => node.id === reactionResult.nodeId);
ok(reactionNode?.reactionToCueId === 'c-b-1'
  && reactionNode?.w9Coverage?.coverageKind === 'reaction',
  'E6 反应来源 cue 与 coverage 类型保留在节点 W9 命名空间',
  JSON.stringify(reactionNode?.w9Coverage));

const undo = undoTimingBatch(player);
ok(undo.ok === true, 'E7 W9 批次撤销成功', JSON.stringify(undo));
ok(player.cameraTrack.nodes.length === beforeCount,
  'E8 撤销恢复批次前整轨快照，批次后单独写入的反应节点也回到快照状态',
  `before=${beforeCount}, after=${player.cameraTrack.nodes.length}`);

const badStancePlayer = createDualShotPlayer(CutPlayer).player;
badStancePlayer.validateConvergeStance = () => ({ ok: false, conflicts: [{ characterId: 'A' }] });
const rejected = executeTimelineEditOp(badStancePlayer, cutOps[0]);
ok(rejected.ok === false && rejected.code === 'coverage-converge-stance-invalid',
  'E9 宿主姿态校验失败时在写入前拒绝 coverage op', JSON.stringify(rejected));

const projectText = JSON.stringify(player.exportProjectDocument({ name: 'w9-coverage-cli' }));
const cliPlan = planCoverageCommand(projectText, {
  convergeId: W8_FIXTURE_CONVERGE_ID,
  start: groupWindow.start,
  end: groupWindow.end,
  cues,
  shots,
  roleTracks: { lead: 'A', support: 'B' },
  roleLanes: { lead: 1, support: 2 },
});
ok(cliPlan.code === 0 && cliPlan.result.plan.summary.cuts === 3,
  'F1 一次性 CLI coverage-plan 可从工程文本生成切点计划', cliPlan.stdout);

const cliApply = applyCoverageCommand(projectText, cliPlan.stdout, {});
ok(cliApply.code === 0 && cliApply.result.applied === true,
  'F2 CLI coverage-apply 默认跳过未确认反应并提交切点批次', cliApply.stdout);
ok(cliApply.code === 0
  && cliApply.result.documentText.includes('w9CoverageKey'),
  'F3 导出工程包含 W9 coverage sidecar 字段',
  cliApply.stdout);

const reopened = createHeadlessCutPlayer(cliApply.result.documentText);
const restoredCoverage = reopened.player?.cameraTrack?.nodes
  ?.filter((node) => String(node.w9CoverageKey || '').startsWith('w9cov:')) || [];
ok(reopened.imported?.ok === true && restoredCoverage.length === 3,
  'F4 宏重建并合并 sidecar 后恢复 3 个 coverage 幂等标记',
  JSON.stringify({ imported: reopened.imported?.ok, count: restoredCoverage.length }));

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} P-w9-coverage-compiler-ops: ${passed}/${passed + failed}`);
process.exitCode = failed ? 1 : 0;
