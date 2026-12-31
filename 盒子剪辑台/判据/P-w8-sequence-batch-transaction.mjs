#!/usr/bin/env node
/**
 * P-w8-sequence-batch-transaction.mjs
 * W8-7b-seq：多时间窗批次事务的预检验、顺序提交、失败整批回滚、单条 undo/redo 与 CutPlayer 历史接入。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const batchMod = await import(pathToFileURL(path.join(ROOT, 'js/schedule-batch-transaction.mjs')).href);
const scheduleMod = await import(pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href);
const projectionMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const playerMod = await import(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href);
const fixtureMod = await import(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href);

const { applyScheduleBatch, validateScheduleBatchSteps, SCHEDULE_BATCH_TRANSACTION_SCHEMA } = batchMod;
const { buildConvergenceSchedule } = scheduleMod;
const { projectTimeline } = projectionMod;
const { CutPlayer } = playerMod;
const { createDualShotPlayer, dualShotScheduleOptions } = fixtureMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) {
    green += 1;
    console.log('  ok  ' + label);
  } else {
    red += 1;
    fails.push(label + (detail ? ` — ${detail}` : ''));
    console.log('  ✗ ' + label + (detail ? ` — ${detail}` : ''));
  }
}

const snap = host => JSON.stringify({
  tracks: host.tracks,
  cameraNodes: host.cameraTrack?.nodes || [],
  subtitles: host.subtitles || [],
  dependencies: host.dependencies || [],
});

function firstReport(host) {
  return buildConvergenceSchedule(projectTimeline(host), dualShotScheduleOptions({
    from: [-4, 0, 0],
    toward: [4, 0, 0],
  }));
}

function secondWindowReport(overrides = {}) {
  return {
    schema: 'voxel.schedule-report/v1',
    status: 'ready',
    executable: true,
    convergeId: 'g2',
    moverId: 'A',
    cutTime: 12,
    endTime: 16,
    ripple: {
      delta: 0,
      closure: { nodeIds: [], cameraCopyIds: [], groupIds: [], captionIds: [] },
      unresolvedDependencies: [],
      postShiftConflicts: [],
    },
    walkPlan: {
      moverId: 'A',
      startTime: 11,
      duration: 1,
      arrival: 12,
      path: [[-1.25, 0, 0], [1.25, 0, 0]],
      target: [1.25, 0, 0],
    },
    ...overrides,
  };
}

function firstStep(host, overrides = {}) {
  return {
    convergeId: 'g1',
    targetKey: 'seq:0:g1',
    allowRipple: true,
    report: firstReport(host),
    mutate({ cutTime }) {
      host.cameraTrack.nodes.push({
        id: `seq-copy-0-${cutTime}`,
        type: 'cut',
        time: cutTime,
        duration: 1,
        convergeId: 'g1',
        sequenceStepIndex: 0,
      });
      return { createdIds: [`seq-copy-0-${cutTime}`], groupTime: cutTime };
    },
    ...overrides,
  };
}

function secondStep(overrides = {}) {
  return {
    convergeId: 'g2',
    targetKey: 'seq:1:g2',
    report: secondWindowReport(),
    mutate() {
      return { createdIds: ['seq-copy-1'] };
    },
    ...overrides,
  };
}

console.log('A 组 批次预检与稳定身份');
{
  ok(validateScheduleBatchSteps([]).code === 'sequence-steps-required', 'A1 空步骤被拒绝');
  ok(validateScheduleBatchSteps([{}]).code === 'sequence-report-required', 'A2 缺 report/resolveReport 被拒绝');
  ok(
    validateScheduleBatchSteps([{ report: { schema: 'x' } }]).code === 'sequence-step-key-required',
    'A3 缺稳定 targetKey/targetCutId/converge 身份被拒绝',
  );
  ok(
    validateScheduleBatchSteps([{ targetKey: 'k', report: { schema: 'x' } }]).ok,
    'A4 显式 targetKey 通过预检',
  );
  ok(
    validateScheduleBatchSteps([{ report: { convergeId: 'g', walkPlan: { moverId: 'A' } } }]).ok,
    'A5 report.convergeId 可作为最后回退身份',
  );
}

console.log('B 组 两时间窗顺序提交、动态报告与复合撤销');
{
  CutPlayer.prototype._init = function () {};
  const { player } = createDualShotPlayer(CutPlayer);
  const before = snap(player);
  let resolvedAfterFirst = null;

  const result = applyScheduleBatch(player, [
    firstStep(player),
    {
      convergeId: 'g2',
      targetKey: 'seq:1:g2',
      resolveReport({ completed }) {
        resolvedAfterFirst = completed.length;
        return secondWindowReport();
      },
      mutate() {
        player.cameraTrack.nodes.push({
          id: 'seq-copy-1',
          type: 'cut',
          time: 12,
          duration: 1,
          convergeId: 'g2',
          sequenceStepIndex: 1,
        });
        return { createdIds: ['seq-copy-1'] };
      },
    },
  ]);

  ok(result.ok === true && result.receipt.schema === SCHEDULE_BATCH_TRANSACTION_SCHEMA,
    'B1 两窗口批次提交', JSON.stringify(result).slice(0, 240));
  ok(resolvedAfterFirst === 1, 'B2 第二窗报告在第一窗完成后动态生成');
  ok(result.receipt.stepCount === 2 && result.receipt.walkCount === 2,
    'B3 回执包含两步与两条 approach walk', JSON.stringify(result.receipt.verification));

  const walk0 = player.tracks.find(t => t.id === 'A').nodes.find(n => n.walkTargetKey === 'seq:0:g1');
  const walk1 = player.tracks.find(t => t.id === 'A').nodes.find(n => n.walkTargetKey === 'seq:1:g2');
  ok(!!walk0 && !!walk1 && walk0.walkIdemKey !== walk1.walkIdemKey,
    'B4 两个时间窗使用各自预计算稳定键，不共用幂等键',
    `${walk0?.walkIdemKey} | ${walk1?.walkIdemKey}`);
  ok(player.cameraTrack.nodes.some(n => n.id.startsWith('seq-copy-0-'))
    && player.cameraTrack.nodes.some(n => n.id === 'seq-copy-1'),
    'B5 两步外部 mutation 均落盘');

  const undo = result.transaction.undo();
  ok(undo.ok === true && snap(player) === before, 'B6 一次复合 undo 恢复两个窗口、walk 与 mutation');
  const redo = result.transaction.redo();
  ok(redo.ok === true && player.cameraTrack.nodes.some(n => n.id === 'seq-copy-1')
    && player.tracks.find(t => t.id === 'A').nodes.some(n => n.walkTargetKey === 'seq:0:g1'),
    'B7 一次复合 redo 恢复整批');
}

console.log('C 组 第二步报告阻塞或 mutation 抛错时整批回滚');
{
  CutPlayer.prototype._init = function () {};

  const blockedSetup = createDualShotPlayer(CutPlayer).player;
  const blockedBefore = snap(blockedSetup);
  const blocked = applyScheduleBatch(blockedSetup, [
    firstStep(blockedSetup),
    secondStep({ report: { schema: 'voxel.schedule-report/v1', status: 'blocked', code: 'occupied' } }),
  ]);
  ok(blocked.ok === false && blocked.code === 'schedule-blocked' && blocked.failedStep === 1,
    'C1 第二步硬阻塞返回失败步骤', JSON.stringify({ code: blocked.code, step: blocked.failedStep }));
  ok(snap(blockedSetup) === blockedBefore, 'C2 前序第一窗也随批次回滚');

  const throwSetup = createDualShotPlayer(CutPlayer).player;
  const throwBefore = snap(throwSetup);
  const thrown = applyScheduleBatch(throwSetup, [
    firstStep(throwSetup),
    secondStep({
      mutate() {
        throw new Error('fault-injection:sequence-second-copy');
      },
    }),
  ]);
  ok(thrown.ok === false && thrown.code === 'transaction-failed' && thrown.stage === 'external-mutation'
    && thrown.failedStep === 1,
    'C3 第二步镜头 mutation 抛错标记 external-mutation 并失败',
    JSON.stringify({ code: thrown.code, stage: thrown.stage }));
  ok(snap(throwSetup) === throwBefore, 'C4 第二步 mutation 失败后第一步 walk/ripple/镜头全部回滚');
}

console.log('D 组 CutPlayer 历史栈只记录一条批次事务');
{
  CutPlayer.prototype._init = function () {};
  const { player } = createDualShotPlayer(CutPlayer);
  const before = snap(player);
  const receipt = player.applyScheduleBatchTransaction([
    firstStep(player),
    secondStep(),
  ]);

  ok(receipt.ok === true && receipt.batchKind === 'sequence-multi-window',
    'D1 CutPlayer 批次 API 返回聚合回执');
  const depthAfterCommit = player.getScheduleHistory();
  ok(depthAfterCommit.undo === 1 && depthAfterCommit.redo === 0,
    'D2 两个时间窗只产生一条 undo 历史', JSON.stringify(depthAfterCommit));

  const undo = player.undoScheduleTransaction();
  ok(undo.ok === true && snap(player) === before, 'D3 页面 undo API 一次撤销整批');
  const depthAfterUndo = player.getScheduleHistory();
  ok(depthAfterUndo.undo === 0 && depthAfterUndo.redo === 1,
    'D4 撤销后进入 redo 栈', JSON.stringify(depthAfterUndo));

  const redo = player.redoScheduleTransaction();
  ok(redo.ok === true && player.tracks.find(t => t.id === 'A').nodes.some(n => n.walkTargetKey === 'seq:1:g2'),
    'D5 redo API 恢复第二窗');
}

console.log('E 组 纯生成 mutation 步骤可与调度步骤混排');
{
  ok(
    validateScheduleBatchSteps([{ kind: 'mutation', stepKey: 'k' }]).code === 'sequence-mutate-required',
    'E1 mutation 步骤缺 mutate 被拒绝',
  );
  ok(
    validateScheduleBatchSteps([{ kind: 'mutation', mutate() {} }]).code === 'sequence-step-key-required',
    'E2 mutation 步骤仍要求稳定 stepKey',
  );
  ok(
    validateScheduleBatchSteps([{ kind: 'mutation', stepKey: 'k', mutate() {} }]).ok,
    'E3 合法 mutation 步骤通过预检',
  );

  CutPlayer.prototype._init = function () {};
  const { player } = createDualShotPlayer(CutPlayer);
  const before = snap(player);
  const result = applyScheduleBatch(player, [
    {
      kind: 'mutation',
      stepKey: 'seq:gen:0',
      convergeId: 'g1',
      mutate({ batchIndex }) {
        player.cameraTrack.nodes.push({
          id: `seq-gen-${batchIndex}`,
          type: 'cut',
          time: 1,
          duration: 1,
          convergeId: 'g1',
          seqStepKey: 'seq:gen:0',
        });
        return { createdIds: [`seq-gen-${batchIndex}`] };
      },
    },
    firstStep(player),
  ]);

  ok(result.ok === true, 'E4 mutation + schedule 混排批次提交', JSON.stringify(result).slice(0, 220));
  ok(result.receipt.verification.mutationStepCount === 1
    && result.receipt.verification.scheduleStepCount === 1
    && result.receipt.steps[0].kind === 'mutation',
    'E5 回执区分生成步骤与调度步骤', JSON.stringify(result.receipt.verification));
  ok(player.cameraTrack.nodes.some(n => n.seqStepKey === 'seq:gen:0')
    && player.tracks.find(t => t.id === 'A').nodes.some(n => n.walkTargetKey === 'seq:0:g1'),
    'E6 两类步骤的产物均落盘');

  result.transaction.undo();
  ok(snap(player) === before, 'E7 一次 undo 同时撤销生成节点与调度 walk/ripple');

  const failPlayer = createDualShotPlayer(CutPlayer).player;
  const failBefore = snap(failPlayer);
  const failed = applyScheduleBatch(failPlayer, [
    firstStep(failPlayer),
    {
      kind: 'mutation',
      stepKey: 'seq:gen:boom',
      mutate() { throw new Error('boom-generation'); },
    },
  ]);
  ok(failed.ok === false && failed.code === 'sequence-mutation-failed' && failed.failedStep === 1,
    'E8 纯生成步骤抛错返回 sequence-mutation-failed', JSON.stringify({ code: failed.code }));
  ok(snap(failPlayer) === failBefore, 'E9 生成步骤失败后前序调度也整批回滚');
}

console.log(`\n${red === 0 ? '✅' : '❌'} P-w8-sequence-batch-transaction: ${green} green / ${red} red`);
if (red) {
  for (const item of fails) console.error(' - ' + item);
  process.exit(1);
}
