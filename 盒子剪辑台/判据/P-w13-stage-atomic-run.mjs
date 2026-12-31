#!/usr/bin/env node
/**
 * P-w13-stage-atomic-run.mjs — WP13-B 跨阶段原子回滚检查点与 atomic run
 *
 * 覆盖：
 *   A. 静态边界与复用（stage-transaction-checkpoint 浏览器安全，复用既有快照/历史序列化器）
 *   B. 检查点单元：时间线 + W9 历史 + W8 调度历史 + W10 配对历史 + W11 命令账本捕获/恢复
 *   C. 默认 run（atomic 未开）保持原行为：失败不回滚前序阶段
 *   D. atomic run 成功：不回滚、结果照常
 *   E. atomic run 失败：整组回滚（时间线/相机/字幕/历史）、重投影令牌还原、会话 appliedThroughStage 退回、W9 幂等表恢复可重放
 *   F. atomic run 异常：捕获异常并回滚前序写入
 *   G. atomic run 无写入失败：不虚报 rolledBack
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const checkpointMod = await import(u('js/stage-transaction-checkpoint.mjs'));
const sessionMod = await import(u('js/playback-stage-session.mjs'));
const { CutPlayer } = await import(u('js/cut-player.js'));
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { parseSrtCommand } = await import(u('lib/cli-srt.mjs'));
const w9tx = await import(u('js/timing-batch-transaction.mjs'));
const journalMod = await import(u('js/durable-command-journal.mjs'));

const {
  STAGE_TRANSACTION_CHECKPOINT_SCHEMA,
  captureStageCheckpoint,
  restoreStageCheckpoint,
  summarizeCheckpointRestore,
} = checkpointMod;
const {
  PLAYBACK_STAGE_PLAN_SCHEMA,
  PLAYBACK_STAGE_RUN_SCHEMA,
  computeProjectionToken,
  createPlaybackStageSession,
} = sessionMod;

CutPlayer.prototype._init = function initWp13bAtomic() {};

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const SRT = ['1', '00:00:04,000 --> 00:00:09,200', 'A：这句台词需要延长', ''].join('\n');
const srtCues = parseSrtCommand(SRT).result.cues;

const findAction = (host, id) => host.tracks.flatMap((track) => track.nodes || [])
  .find((node) => node.id === id) || null;

function makeStageHost() {
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 15;
  host.addTrack('A', [0, 0, 0]);
  const a1 = host.addNode('A', { type: 'combo', duration: 4 }, 4);
  a1.playback = { mode: 'hold-tail', rate: 1 };
  a1.convergeId = 'g1';
  const grp = host.addCameraNode({ type: 'group', group: 'A', subjects: 'A', duration: 10 }, 4);
  grp.convergeId = 'g1';
  const legacyCoverage = host.addCameraNode({ type: 'cut', copyOf: a1.id, lane: 1, duration: 0.8 }, 4.2);
  legacyCoverage.convergeId = 'g1';
  legacyCoverage.w9CoverageKey = `cov:${a1.id}:L1`;
  legacyCoverage.w9Coverage = { key: legacyCoverage.w9CoverageKey, actionId: a1.id };
  host.addSubtitle(4, 'A', '短字幕', 4);
  return { host, a1 };
}

function stageConfigs() {
  return {
    timing: { apply: true, allowConfirmation: true, allowRipple: true },
    coverage: {
      apply: true,
      shots: [{ shotId: 's-after', start: 5.0, end: 8.0, speakerRole: 'lead', sourceCueIds: [] }],
      roleTracks: { lead: 'A' }, roleLanes: { lead: 1 }, groupWindow: { start: 4, end: 14 },
    },
    schedule: false,
    'w10-refresh': true,
  };
}

// ── A. 静态边界与复用 ────────────────────────────────────────────────────
{
  const cpSrc = fs.readFileSync(path.join(ROOT, 'js/stage-transaction-checkpoint.mjs'), 'utf8');
  const sessionSrc = fs.readFileSync(path.join(ROOT, 'js/playback-stage-session.mjs'), 'utf8');
  const badImport = /(?:from\s+|import\s*\(\s*)['"](?:node:|lib\/)/;
  ok('A1 checkpoint 模块浏览器安全（无 node:/lib 依赖）', !badImport.test(cpSrc));
  ok('A2 复用既有快照与历史序列化器（不重写恢复算法）',
    cpSrc.includes("from './timeline-transaction.mjs?v=202612292140'")
    && cpSrc.includes('captureTimelineState')
    && cpSrc.includes('restoreTimelineState')
    && cpSrc.includes("from './timing-batch-transaction.mjs?v=202612292140'")
    && cpSrc.includes('serializeTimingBatchHistory')
    && cpSrc.includes('hydrateTimingBatchHistory')
    && cpSrc.includes("from './durable-command-journal.mjs?v=202612292140'")
    && cpSrc.includes('serializeCommandJournal')
    && cpSrc.includes('hydrateCommandJournal'));
  ok('A3 schema 导出稳定', STAGE_TRANSACTION_CHECKPOINT_SCHEMA === 'voxel.stage-transaction-checkpoint/v1');
  ok('A4 session 接入 checkpoint 并暴露 createCheckpoint/restoreCheckpoint',
    sessionSrc.includes("from './stage-transaction-checkpoint.mjs?v=202612292140'")
    && sessionSrc.includes('session.createCheckpoint')
    && sessionSrc.includes('session.restoreCheckpoint'));
  ok('A5 atomic 由 runOptions.atomic===true 显式开启', /const atomic = runOptions\.atomic === true;/.test(sessionSrc));
}

// ── B. 检查点单元恢复 ────────────────────────────────────────────────────
{
  const host = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 1, duration: 4 }] }],
    cameraTrack: { nodes: [{ id: 'c1', time: 2, duration: 1 }] },
    subtitles: [{ id: 's1', time: 1, duration: 3, text: 'base' }],
    dependencies: [],
    tailDuration: 20,
  };
  const batch = w9tx.applyTimingBatch(host, [{
    schema: 'voxel.w9-edit-op/v1', op: 'timing.setNodeDuration', idempotencyKey: 'k1',
    target: { id: 'a1', nodeId: 'a1', targetType: 'track' }, args: { duration: 5 },
  }]);
  ok('B1 前置：W9 批次写入成功', batch.ok === true && host.tracks[0].nodes[0].duration === 5);
  host._scheduleHistory = { undoStack: ['tx1'], redoStack: [], depth: { undo: 1, redo: 0, limit: 20 } };
  host._w10PairHistory = ['pair1'];
  journalMod.recordJournalEvent(host, { aggregate: 'w9', type: 'test-event', recordId: 'e1' });

  const cp = captureStageCheckpoint(host);
  ok('B2 检查点 schema/内容完整',
    cp.ok === true && cp.schema === STAGE_TRANSACTION_CHECKPOINT_SCHEMA
    && cp.timeline.tracks[0].nodes[0].duration === 5
    && cp.w9History?.undoStack?.length === 1
    && cp.scheduleHistory?.undoStack?.length === 1
    && cp.w10PairHistory?.length === 1
    && Boolean(cp.w11Journal));

  // 模拟后续阶段改动与历史增长。
  host.tracks[0].nodes[0].duration = 9;
  host.cameraTrack.nodes.push({ id: 'c2', time: 3, duration: 2 });
  host.subtitles[0].text = 'mutated';
  host.tailDuration = 99;
  w9tx.applyTimingBatch(host, [{
    schema: 'voxel.w9-edit-op/v1', op: 'timing.setNodeDuration', idempotencyKey: 'k2',
    target: { id: 'a1', nodeId: 'a1', targetType: 'track' }, args: { duration: 9 },
  }]);
  host._scheduleHistory.undoStack.push('tx2');
  host._w10PairHistory.push('pair2');
  journalMod.recordJournalEvent(host, { aggregate: 'w9', type: 'second-event', recordId: 'e2' });

  const restored = restoreStageCheckpoint(host, cp);
  ok('B3 时间线恢复到检查点（含相机/字幕/tailDuration）',
    restored.ok === true && restored.restored === true
    && host.tracks[0].nodes[0].duration === 5
    && host.cameraTrack.nodes.length === 1 && host.cameraTrack.nodes[0].id === 'c1'
    && host.subtitles[0].text === 'base' && host.tailDuration === 20,
    JSON.stringify({ dur: host.tracks[0].nodes[0].duration, cams: host.cameraTrack.nodes.length, sub: host.subtitles[0].text, tail: host.tailDuration }));
  ok('B4 W9 批次历史恢复到检查点深度（幂等表来自 undoStack）',
    w9tx.getTimingBatchHistory(host).undo === 1
    && host._w9TimingBatchHistory.findAppliedBatch('batch:k1')
    && !host._w9TimingBatchHistory.findAppliedBatch('k2'),
    JSON.stringify(w9tx.getTimingBatchHistory(host)));
  ok('B5 W8 调度历史栈恢复',
    host._scheduleHistory.undoStack.join(',') === 'tx1' && host._scheduleHistory.redoStack.length === 0);
  ok('B6 W10 配对历史与 W11 命令账本恢复',
    host._w10PairHistory.join(',') === 'pair1'
    && journalMod.serializeCommandJournal(host._w11CommandJournal).events.length === 2);
  ok('B7 检查点摘要如实标记历史存在',
    summarizeCheckpointRestore(cp, restored).restored === true
    && summarizeCheckpointRestore(cp, restored).hadW9History === true
    && summarizeCheckpointRestore(cp, restored).hadScheduleHistory === true);
  const invalid = restoreStageCheckpoint(host, { schema: 'bad' });
  ok('B8 非法检查点被拒绝', invalid.ok === false && invalid.code === 'stage-checkpoint-invalid');
}

// ── C. 默认 run（atomic 未开）保持原行为 ─────────────────────────────────
{
  const { host, a1 } = makeStageHost();
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const cfg = stageConfigs();
  cfg.schedule = { apply: true }; // 无 scheduleApply 适配器 → schedule 阶段失败
  const run = session.run({ stages: cfg });
  ok('C1 默认 run 失败但不回滚：timing/coverage 已写入保留',
    run.schema === PLAYBACK_STAGE_RUN_SCHEMA && run.ok === false
    && run.rolledBack === undefined && run.atomic === undefined
    && Math.abs(a1.duration - 5.2) < 1e-6
    && host.cameraTrack.nodes.some((cam) => cam.w9CoverageKey && Math.abs(cam.time - 5.0) < 1e-3),
    JSON.stringify({ ok: run.ok, dur: a1.duration, codes: run.results.map((x) => [x.stage, x.ok, x.code]) }));
  ok('C2 默认 run 失败后 in-memory W9 批次历史保留 2 条以上', w9tx.getTimingBatchHistory(host).undo >= 2,
    JSON.stringify(w9tx.getTimingBatchHistory(host)));
}

// ── D. atomic run 成功 ────────────────────────────────────────────────────
{
  const { host, a1 } = makeStageHost();
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const cfg = stageConfigs();
  cfg.schedule = false;
  const run = session.run({ stages: cfg, atomic: true });
  ok('D1 atomic run 全成功：ok=true、未回滚、各阶段写入保留',
    run.ok === true && run.atomic === true && run.rolledBack === false
    && run.rolledBackStages.length === 0 && run.failureStage === null
    && run.tokenRestored === null
    && Math.abs(a1.duration - 5.2) < 1e-6
    && host.cameraTrack.nodes.some((cam) => cam.w9CoverageKey && Math.abs(cam.time - 5.0) < 1e-3),
    JSON.stringify({ ok: run.ok, rolledBack: run.rolledBack, dur: a1.duration }));
  ok('D2 成功时 token 仍等于宿主当前投影令牌', run.token === computeProjectionToken(host) && session.token === run.token);
}

// ── E. atomic run 失败回滚 ────────────────────────────────────────────────
{
  const { host, a1 } = makeStageHost();
  const initialCameraIds = host.cameraTrack.nodes.map((cam) => cam.id).sort();
  const initialToken = computeProjectionToken(host);
  const initialSub = { text: host.subtitles[0].text, duration: host.subtitles[0].duration };
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const cfg = stageConfigs();
  cfg.schedule = { apply: true };
  const run = session.run({ stages: cfg, atomic: true });
  ok('E1 atomic run 在 schedule 失败：ok=false、标记已回滚、rolledBackStages 含 timing/coverage',
    run.ok === false && run.atomic === true && run.rolledBack === true
    && run.failureStage === 'schedule'
    && run.rolledBackStages.includes('timing') && run.rolledBackStages.includes('coverage'),
    JSON.stringify({ ok: run.ok, rolled: run.rolledBack, stages: run.rolledBackStages, failure: run.failureStage, res: run.results.map((x) => [x.stage, x.ok, x.code]) }));
  ok('E2 宿主时间线/相机/字幕恢复：动作时长回到 4、旧覆盖镜头回 4.2、新覆盖镜头清除',
    Math.abs(findAction(host, a1.id)?.duration - 4) < 1e-6
    && host.cameraTrack.nodes.map((cam) => cam.id).sort().join(',') === initialCameraIds.join(',')
    && host.cameraTrack.nodes.some((cam) => cam.w9CoverageKey && Math.abs(cam.time - 4.2) < 1e-3)
    && host.subtitles[0].text === initialSub.text && host.subtitles[0].duration === initialSub.duration,
    JSON.stringify({ dur: findAction(host, a1.id)?.duration, cams: host.cameraTrack.nodes.map((c) => [c.id, c.time, c.w9CoverageKey]) }));
  ok('E3 会话令牌与 appliedThroughStage 退回开始状态，tokenRestored=true',
    session.token === initialToken && run.token === initialToken && run.tokenRestored === true
    && session.status().appliedThroughStage === null,
    JSON.stringify({ token: session.token, initialToken, through: session.status().appliedThroughStage }));
  ok('E4 W9 批次历史清空（rollback 后无残留批次、无幂等记录）',
    w9tx.getTimingBatchHistory(host).undo === 0
    && !host._w9TimingBatchHistory.findAppliedBatch('batch:k1'),
    JSON.stringify(w9tx.getTimingBatchHistory(host)));
  // 回滚后同会话重新 plan/apply timing，必须不是 alreadyApplied（幂等表已恢复）。
  const replayPlan = session.planStage('timing', { allowConfirmation: true, allowRipple: true });
  const replay = session.applyStage('timing', replayPlan, { allowConfirmation: true, allowRipple: true });
  ok('E5 回滚后可重新应用 timing：applied=true 且不是 alreadyApplied',
    replay.ok === true && replay.applied === true && replay.alreadyApplied !== true
    && Math.abs(findAction(host, a1.id)?.duration - 5.2) < 1e-6,
    JSON.stringify({ ok: replay.ok, applied: replay.applied, already: replay.alreadyApplied, dur: findAction(host, a1.id)?.duration }));
}

// ── F. atomic run 异常回滚 ────────────────────────────────────────────────
{
  const { host, a1 } = makeStageHost();
  const initialToken = computeProjectionToken(host);
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const originalPlanStage = session.planStage;
  const originalApplyStage = session.applyStage;
  session.planStage = function patchedPlan(stage, opts) {
    if (stage === 'schedule') {
      return {
        schema: PLAYBACK_STAGE_PLAN_SCHEMA,
        stage: 'schedule',
        status: 'ready',
        projectionToken: session.token,
        plan: { schema: 'voxel.schedule-report/v1', status: 'ready' },
      };
    }
    return originalPlanStage(stage, opts);
  };
  session.applyStage = function patchedApply(stage, envelope, opts) {
    if (stage === 'schedule') throw new Error('schedule adapter exploded');
    return originalApplyStage(stage, envelope, opts);
  };
  const cfg = stageConfigs();
  cfg.schedule = { apply: true };
  const run = session.run({ stages: cfg, atomic: true });
  ok('F1 阶段异常被捕获为 stage-run-exception，并回滚前序 timing/coverage',
    run.ok === false && run.atomic === true && run.rolledBack === true
    && run.results.some((x) => x.stage === 'schedule' && x.ok === false && x.code === 'stage-run-exception')
    && run.rolledBackStages.includes('timing') && run.rolledBackStages.includes('coverage'),
    JSON.stringify({ ok: run.ok, rolled: run.rolledBack, stages: run.rolledBackStages, res: run.results.map((x) => [x.stage, x.ok, x.code, x.error]) }));
  ok('F2 异常回滚后宿主与令牌恢复',
    Math.abs(findAction(host, a1.id)?.duration - 4) < 1e-6 && session.token === initialToken && run.tokenRestored === true);
}

// ── G. atomic run 无写入失败不虚报回滚 ───────────────────────────────────
{
  const host = {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', time: 4, duration: 4, type: 'combo', convergeId: 'g1' }] }],
    cameraTrack: { nodes: [] }, subtitles: [], dependencies: [], tailDuration: 15,
    invalidatePlaybackCache() {},
  };
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1' } });
  const run = session.run({
    atomic: true,
    stages: {
      timing: { apply: true },
      coverage: { apply: true },
      schedule: false,
      'w10-refresh': true,
    },
  });
  ok('G1 无阶段写入而失败时 rolledBack=false、不虚报 rolledBackStages',
    run.ok === false && run.atomic === true && run.rolledBack === false
    && run.rolledBackStages.length === 0 && run.checkpoint === null,
    JSON.stringify({ ok: run.ok, rolled: run.rolledBack, stages: run.rolledBackStages, checkpoint: run.checkpoint, res: run.results.map((x) => [x.stage, x.ok, x.status, x.code]) }));
}

console.log(`PASS P-w13-stage-atomic-run: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w13-stage-atomic-run', passed, failed }));
process.exit(failed ? 1 : 0);
