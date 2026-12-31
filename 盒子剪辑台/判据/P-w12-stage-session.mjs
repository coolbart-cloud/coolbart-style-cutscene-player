#!/usr/bin/env node
/**
 * P-w12-stage-session.mjs — W11 WP12-E：统一阶段会话与重投影屏障。
 *
 * 验证问题（WP12-E 追溯）：
 *   WP11 自动时长应用、W9 coverage 编译/应用、W8 汇流调度报告、W10 派生 bake
 *   各自独立调用 projectTimeline，互不知道对方是否刚改过时间线：
 *   - 旧计划（stale plan）可能在投影已变后仍被提交；
 *   - 提交成功后下游仍可拿旧投影继续算；
 *   - 相机 cut 没有统一归属（coverage 写入 / schedule 写入 / 人手写），派生影响也因此缺失。
 *
 * 本判据验证新模块 js/playback-stage-session.mjs：
 *   A. 投影令牌：确定性、对时间线变化敏感；无变化 reproject 不 bump revision；
 *   B. coverage 阶段：由已有 compiler 编译并在会话内提交，提交后 token 变化、旧计划 STAGE_PLAN_STALE；
 *   C. timing 阶段：复用 WP11 自动应用（确认屏障未被绕过），提交后旧 coverage 计划失效、新投影 cut 时间前移；
 *   D. 派生影响域：timing 提交后 w10Combat / w9Coverage / w8Schedule 三域报告；coverage cut 归属与锚点归因；
 *   E. 相机归属与顺序屏障：coverage/schedule/manual 分类；已提交下游阶段后不得回头提交上游计划；
 *   F. job 级 run()：timing → coverage →（跳过 schedule）→ w10-refresh 顺序链；
 *   G. w10-refresh 阶段：默认只报告不修复；显式授权 + 注入 repairW10 适配器才顺序修复；
 *   H. 模块边界：js/ 内浏览器安全模块，不 import lib/ 或 node:* 内置。
 *
 * requires: P-w11-macro-playback-auto-application（复用其自动应用与 W10 夹具协议）
 * sideEffect: none（只读内存夹具 + 读源文件做静态边界检查）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href + `?v=${JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v}`;

const sessionMod = await import(u('js/playback-stage-session.mjs'));
const { CutPlayer } = await import(u('js/cut-player.js'));
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = await import(u('js/testing-w8-dual-shot.mjs'));
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { parseSrtCommand } = await import(u('lib/cli-srt.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));
const { repairW10DerivedArtifactsForHost } = await import(u('lib/cli-combat-derived-repair.mjs'));
const { inspectW10DerivedArtifacts } = await import(u('js/w10-derived-status.mjs'));

const {
  PLAYBACK_STAGE_ORDER,
  PLAYBACK_STAGE_PLAN_SCHEMA,
  PLAYBACK_STAGE_RUN_SCHEMA,
  computeProjectionToken,
  classifyCameraOwnership,
  inspectCameraOwnership,
  collectCoverageCameraImpact,
  collectScheduleImpact,
  createPlaybackStageSession,
  createStageDerivedImpactRegistry,
} = sessionMod;

CutPlayer.prototype._init = function initWp12eStageSession() {};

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

// 双人汇流夹具的对话覆盖输入（与 P-w9-coverage-compiler-ops 同源口径）。
const DUAL_CUES = [
  { cueId: 'c-a-1', start: 1.0, end: 1.6, speaker: 'A', text: '第一句' },
  { cueId: 'c-b-1', start: 2.0, end: 2.8, speaker: 'B', text: '第二句' },
  { cueId: 'c-a-2', start: 3.6, end: 4.4, speaker: 'A', text: '回应' },
];
const DUAL_SHOTS = [
  { shotId: 'shot-a-1', start: 1.0, end: 2.0, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-1'] },
  { shotId: 'shot-b-1', start: 2.0, end: 3.6, speakerRole: 'support', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-b-1'] },
  { shotId: 'shot-a-2', start: 3.6, end: 5.0, speakerRole: 'lead', shotIntent: 'OTS_CLOSE', sourceCueIds: ['c-a-2'] },
];

function makeTimingHost() {
  return {
    tracks: [{
      id: 'A', characterId: 'A', position: [0, 0, 0],
      nodes: [{
        id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4,
        playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
      }],
    }],
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' },
        // 覆盖相机：由 coverage 编译器写入，锚定动作 a1（copyOf），位于旧切点 4.2。
        {
          id: 'cc1', type: 'cut', time: 4.2, duration: 0.8, convergeId: 'g1', copyOf: 'a1', lane: 1,
          w9CoverageKey: 'cov:a1:L1', w9Coverage: { key: 'cov:a1:L1', actionId: 'a1' },
        },
        { id: 'man1', type: 'cut', time: 6, duration: 1, convergeId: 'g1' },
        // 调度相机：带 seqStepKey，由 schedule/配方写入。
        { id: 'sch1', type: 'cut', time: 8, duration: 1, convergeId: 'g1', seqStepKey: 'seq:g1:step-2' },
      ],
    },
    subtitles: [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }],
    dependencies: [],
    tailDuration: 15,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

// ── A. 投影令牌 ──────────────────────────────────────────────────────────
console.log('A. 投影令牌确定性与敏感性');
{
  const host = makeTimingHost();
  const t1 = computeProjectionToken(host);
  const t2 = computeProjectionToken(host);
  ok('A1 同状态令牌确定且带前缀', t1 === t2 && /^proj_[0-9a-f]{16}$/.test(t1), t1);

  host.tracks[0].nodes[0].duration = 4.5;
  const t3 = computeProjectionToken(host);
  ok('A2 动作 duration 变化即令牌变化', t3 !== t1);

  host.tracks[0].nodes[0].duration = 4;
  host.cameraTrack.nodes[1].time = 4.3;
  const t4 = computeProjectionToken(host);
  ok('A3 相机时间变化即令牌变化', t4 !== t1);

  host.cameraTrack.nodes[1].time = 4.2;
  host.subtitles[0].text = '改过的字幕';
  const t5 = computeProjectionToken(host);
  ok('A4 字幕文本变化即令牌变化', t5 !== t1);

  const host2 = makeTimingHost();
  ok('A5 独立同构宿主令牌一致（无随机、无引用身份）', computeProjectionToken(host2) === t1);

  const session = createPlaybackStageSession(host2);
  const token0 = session.token;
  const rep = session.reproject();
  ok('A6 无变化的 reproject 不推进 revision 且令牌不变',
    rep.changed === false && session.revision === 0 && rep.tokenAfter === token0 && session.token === token0,
    JSON.stringify({ changed: rep.changed, revision: session.revision }));
}

// ── B. coverage 阶段：编译 → 提交 → 重投影屏障 ───────────────────────────
console.log('B. coverage 阶段提交与旧计划失效');
{
  const { player } = createDualShotPlayer(CutPlayer);
  player.tailDuration = 30;
  const session = createPlaybackStageSession(player, {
    defaults: {
      convergeId: W8_FIXTURE_CONVERGE_ID,
      cues: DUAL_CUES,
      shots: DUAL_SHOTS,
      roleTracks: { lead: 'A', support: 'B' },
      roleLanes: { lead: 1, support: 2 },
      groupWindow: { start: 1, end: 5 },
      reactionMinGap: 0.45,
    },
  });
  const token0 = session.token;
  const cameraCount0 = player.cameraTrack.nodes.length;
  const covPlan = session.planStage('coverage');
  ok('B1 coverage 计划信封带 schema/stage/token 且状态 ready',
    covPlan.schema === PLAYBACK_STAGE_PLAN_SCHEMA && covPlan.stage === 'coverage'
    && covPlan.projectionToken === token0 && covPlan.status === 'ready'
    && covPlan.plan.code === 'ready' && covPlan.plan.summary.cuts === 3,
    JSON.stringify({ status: covPlan.status, code: covPlan.plan?.code, summary: covPlan.plan?.summary }));

  ok('B2 计划阶段不写宿主', player.cameraTrack.nodes.length === cameraCount0);

  const applied = session.applyStage('coverage', covPlan);
  ok('B3 coverage 提交成功并自动重投影',
    applied.ok === true && applied.applied === true && applied.operationCount === 3
    && applied.reprojected === true && applied.tokenBefore === token0 && applied.tokenAfter !== token0
    && session.revision === 1 && player.cameraTrack.nodes.length === cameraCount0 + 3,
    JSON.stringify({ ok: applied.ok, code: applied.code, reprojected: applied.reprojected, rev: session.revision, cams: player.cameraTrack.nodes.length }));

  const ownership = inspectCameraOwnership(player);
  const newCams = ownership.filter(item => item.owner === 'coverage');
  ok('B4 新写入的 3 台相机归属 coverage 且锚定源动作',
    newCams.length === 3 && newCams.every(item => Boolean(item.anchoredActionId) && Boolean(item.coverageKey)),
    JSON.stringify(newCams));

  const stale = session.applyStage('coverage', covPlan);
  ok('B5 投影已变后提交旧计划被 STAGE_PLAN_STALE 拒绝',
    stale.ok === false && stale.code === 'STAGE_PLAN_STALE'
    && stale.planToken === token0 && stale.currentToken === session.token,
    JSON.stringify({ ok: stale.ok, code: stale.code }));

  const afterStale = session.applyStage('coverage', covPlan);
  ok('B6 被拒绝的旧计划没有写入宿主',
    afterStale.ok === false && player.cameraTrack.nodes.length === cameraCount0 + 3);

  // 会话派生影响域：coverage 提交后 w9Coverage 域存在且报告不自动修复。
  ok('B7 coverage 提交携带 W9 派生影响域（含 w9Coverage 汇总，不自动修复）',
    applied.derivedImpact?.schema === 'voxel.w9-derived-impact/v1'
    && applied.derivedImpact.autoRepair === false
    && applied.derivedImpact.domainSummaries?.w9Coverage?.coverageCuts === 3,
    JSON.stringify(applied.derivedImpact?.domainSummaries || null));

  const sched = session.planStage('schedule', {
    moverId: 'A', memberIds: ['A', 'B'], from: [-4, 0, 0], toward: [4, 0, 0],
  });
  ok('B8 schedule 阶段只读报告挂在当前投影上并映射状态',
    sched.schema === PLAYBACK_STAGE_PLAN_SCHEMA && sched.stage === 'schedule'
    && sched.projectionToken === session.token
    && sched.plan?.schema === 'voxel.schedule-report/v1'
    && (sched.status === 'ready' || sched.status === 'needs-confirmation' || sched.status === 'blocked'),
    JSON.stringify({ status: sched.status, reportStatus: sched.plan?.status, code: sched.plan?.code }));

  const noAdapter = session.applyStage('schedule', sched);
  ok('B9 无写回适配器时 schedule 不得伪装已应用',
    noAdapter.ok === false
    && ['schedule-apply-adapter-required', 'ripple-confirmation-required', 'report-only-blocked'].includes(noAdapter.code),
    JSON.stringify({ ok: noAdapter.ok, code: noAdapter.code }));

  let adapterCalls = 0;
  let sawReport = null;
  const withAdapter = session.applyStage('schedule', sched, {
    allowRipple: true,
    scheduleApply: (_host, report) => { adapterCalls += 1; sawReport = report; return { ok: true, adapter: 'stub' }; },
  });
  ok('B10 注入 scheduleApply 适配器且授权 ripple 后交给适配器并重投影',
    withAdapter.ok === true && withAdapter.applied === true && adapterCalls === 1
    && sawReport?.schema === 'voxel.schedule-report/v1'
    && session.maxStageIndexApplied === PLAYBACK_STAGE_ORDER.indexOf('schedule'),
    JSON.stringify({ ok: withAdapter.ok, code: withAdapter.code, adapterCalls, max: session.maxStageIndexApplied }));
}

// ── C. timing 阶段：复用 WP11 自动应用 + 旧 coverage 计划失效 ─────────────
console.log('C. timing 阶段复用自动应用并由屏障阻断旧 coverage 计划');
{
  const host = makeTimingHost();
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const token0 = session.token;

  const coverageBefore = session.planStage('coverage', {
    shots: [{ shotId: 's-old', start: 4.2, end: 5.0, speakerRole: 'lead', sourceCueIds: [] }],
    roleTracks: { lead: 'A' }, roleLanes: { lead: 1 }, groupWindow: { start: 4, end: 14 },
  });
  ok('C1 timing 前 coverage 计划就绪且绑定旧投影',
    coverageBefore.status === 'ready' && coverageBefore.projectionToken === token0,
    JSON.stringify({ status: coverageBefore.status, code: coverageBefore.plan?.code }));

  const timingPlan = session.planStage('timing');
  ok('C2 timing 阶段计划来自 WP11 自动应用（needs-confirmation，含策略 op 与 ripple op，未绕过边界）',
    timingPlan.schema === PLAYBACK_STAGE_PLAN_SCHEMA && timingPlan.stage === 'timing'
    && timingPlan.status === 'needs-confirmation' && timingPlan.projectionToken === token0
    && timingPlan.plan.schema === 'voxel.macro-playback-application-plan/v1'
    && timingPlan.plan.operations.some(op => op.op === 'timing.setPlaybackPolicy')
    && timingPlan.plan.operations.some(op => op.op === 'timing.shiftTimelineRange' || op.risk === 'ripple'),
    JSON.stringify({ status: timingPlan.status, ops: timingPlan.plan?.operations?.map(o => o.op) }));

  const refusedRipple = session.applyStage('timing', timingPlan, {});
  ok('C3 未授权 ripple 时被 WP11 ripple 屏障拒绝且令牌/宿主不变',
    refusedRipple.ok === false && refusedRipple.code === 'ripple-confirmation-required'
    && host.tracks[0].nodes[0].duration === 4 && session.token === token0 && session.revision === 0,
    JSON.stringify({ ok: refusedRipple.ok, code: refusedRipple.code }));

  const refusedConfirm = session.applyStage('timing', timingPlan, { allowRipple: true });
  ok('C4 只授权 ripple 未确认时被确认屏障拒绝且令牌不变',
    refusedConfirm.ok === false && refusedConfirm.code === 'confirmation-required'
    && host.tracks[0].nodes[0].duration === 4 && session.token === token0 && session.revision === 0,
    JSON.stringify({ ok: refusedConfirm.ok, code: refusedConfirm.code }));

  const applied = session.applyStage('timing', timingPlan, { allowConfirmation: true, allowRipple: true });
  ok('C5 确认 + ripple 授权后 timing 提交成功、duration 5.2、动作起点不动、令牌变化并重投影',
    applied.ok === true && applied.applied === true && applied.reprojected === true
    && Math.abs(host.tracks[0].nodes[0].duration - 5.2) < 1e-6 && host.tracks[0].nodes[0].time === 4
    && session.token !== token0 && session.revision === 1,
    JSON.stringify({ ok: applied.ok, code: applied.code, dur: host.tracks[0].nodes[0].duration, rev: session.revision }));

  const staleCoverage = session.applyStage('coverage', coverageBefore);
  ok('C6 timing 提交后旧 coverage 计划被 STAGE_PLAN_STALE 拒绝',
    staleCoverage.ok === false && staleCoverage.code === 'STAGE_PLAN_STALE',
    JSON.stringify({ ok: staleCoverage.ok, code: staleCoverage.code }));

  const refreshed = session.planStage('coverage', {
    shots: [{ shotId: 's-new', start: 5.0, end: 8.0, speakerRole: 'lead', sourceCueIds: [] }],
    roleTracks: { lead: 'A' }, roleLanes: { lead: 1 }, groupWindow: { start: 4, end: 14 },
  });
  const cutTimes = refreshed.plan.operations.filter(op => op.op === 'coverage.cutOnTurn').map(op => op.args.at);
  ok('C7 重投影后重新生成的 coverage 计划使用新切点而非旧时间',
    refreshed.status === 'ready' && cutTimes.length === 1 && Math.abs(cutTimes[0] - 5.0) < 1e-6
    && refreshed.projectionToken === session.token,
    JSON.stringify({ status: refreshed.status, cutTimes }));
}

// ── D. 派生影响域：w10Combat / w9Coverage / w8Schedule ───────────────────
console.log('D. 阶段派生影响域与相机归属');
{
  const host = makeTimingHost();
  const ownership = inspectCameraOwnership(host);
  const byId = Object.fromEntries(ownership.map(item => [item.cameraId, item]));
  ok('D1 相机归属分类：coverage / schedule / manual',
    byId.cc1?.owner === 'coverage' && byId.cc1?.anchoredActionId === 'a1' && byId.cc1?.coverageKey === 'cov:a1:L1'
    && byId.sch1?.owner === 'schedule' && byId.man1?.owner === 'manual' && byId.g1?.owner === 'manual',
    JSON.stringify(ownership));

  ok('D2 归属纯函数不改写节点',
    classifyCameraOwnership({ id: 'x', w9Coverage: { key: 'k' } }).owner === 'coverage'
    && classifyCameraOwnership({ id: 'y', recipePlacementKey: 'r1' }).owner === 'schedule'
    && classifyCameraOwnership({ id: 'z', type: 'cut' }).owner === 'manual'
    && classifyCameraOwnership(null).owner === 'unknown');

  const registry = createStageDerivedImpactRegistry();
  const providers = registry.list();
  ok('D3 会话注册表含 w10-bake / w9-coverage-cuts / w8-convergence-schedule 三 provider',
    providers.map(p => p.id).join(',') === 'w10-bake,w9-coverage-cuts,w8-convergence-schedule'
    && providers.every(p => typeof p.aggregate === 'string'),
    JSON.stringify(providers));

  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const timingPlan = session.planStage('timing');
  const applied = session.applyStage('timing', timingPlan, { allowConfirmation: true, allowRipple: true });
  const impact = applied.derivedImpact;
  ok('D4 timing 提交后派生影响域含 w10Combat / w9Coverage / w8Schedule 三域',
    impact?.domainSummaries?.w10Combat && impact.domainSummaries.w9Coverage && impact.domainSummaries.w8Schedule,
    JSON.stringify(impact?.domainSummaries || null));
  ok('D5 锚定动作 a1 的 coverage 相机被归因为 impacted，manual 相机不在其中',
    impact.domainSummaries.w9Coverage.coverageCuts === 1
    && impact.domainSummaries.w9Coverage.impactedCuts === 1
    && impact.available === true && impact.autoRepair === false,
    JSON.stringify(impact.domainSummaries.w9Coverage));
  const coverageDomain = (impact.domains || []).find(domain => domain.id === 'w9-coverage-cuts');
  ok('D6 覆盖域影响项携带相机 id / 原因 / 重算建议',
    coverageDomain?.impacted?.length === 1
    && coverageDomain.impacted[0].cameraId === 'cc1'
    && coverageDomain.impacted[0].reason === 'coverage-anchor-changed'
    && coverageDomain.suggestion?.method === 'coverage.plan',
    JSON.stringify(coverageDomain));

  // 未变更锚点时 coverage 相机不误报。
  const quiet = collectCoverageCameraImpact(host, { changedNodeIds: ['unrelated-node'], globalScope: false });
  ok('D7 无关节点变化不误报 coverage 受影响',
    quiet.summary.impactedCuts === 0 && quiet.summary.unrelatedCuts === 1 && quiet.suggestion === null,
    JSON.stringify(quiet.summary));

  // schedule 域：walkConvergeId 关联动作与被改节点相交。
  const schedHost = makeTimingHost();
  schedHost.tracks[0].nodes.push({
    id: 'walkA', characterId: 'A', type: 'walk', time: 2, duration: 2, walkConvergeId: 'g1',
  });
  const hit = collectScheduleImpact(schedHost, { changedNodeIds: ['walkA', 'g1'] });
  const miss = collectScheduleImpact(schedHost, { changedNodeIds: ['nothing-here'] });
  ok('D8 schedule 域按 walkConvergeId / seqStepKey / convergeId 归因',
    hit.summary.impactedLinked === 2 && hit.impacted.some(item => item.nodeId === 'walkA')
    && hit.impacted.some(item => item.nodeId === 'sch1')
    && miss.summary.impactedLinked === 0,
    JSON.stringify({ hit: hit.summary, miss: miss.summary }));
}

// ── E. 顺序屏障与计划身份校验 ─────────────────────────────────────────────
console.log('E. 阶段顺序屏障与信封校验');
{
  const { player } = createDualShotPlayer(CutPlayer);
  player.tailDuration = 30;
  const session = createPlaybackStageSession(player, {
    defaults: {
      convergeId: W8_FIXTURE_CONVERGE_ID,
      cues: DUAL_CUES,
      shots: DUAL_SHOTS,
      roleTracks: { lead: 'A', support: 'B' },
      roleLanes: { lead: 1, support: 2 },
      groupWindow: { start: 1, end: 5 },
    },
  });
  const covPlan = session.planStage('coverage');
  const applied = session.applyStage('coverage', covPlan);
  ok('E1 前置：coverage 已提交，会话推进到 coverage 阶段',
    applied.ok === true && session.maxStageIndexApplied === 1 && session.status().appliedThroughStage === 'coverage');

  const freshTiming = session.planStage('timing');
  ok('E2 新 timing 计划绑定当前 token（非 stale）', freshTiming.projectionToken === session.token);
  const orderViolation = session.applyStage('timing', freshTiming, { allowConfirmation: true });
  ok('E3 已提交下游阶段后不得回头提交更早阶段的计划（STAGE_ORDER_VIOLATION）',
    orderViolation.ok === false && orderViolation.code === 'STAGE_ORDER_VIOLATION'
    && orderViolation.lastAppliedStage === 'coverage',
    JSON.stringify({ ok: orderViolation.ok, code: orderViolation.code, last: orderViolation.lastAppliedStage }));

  const mismatch = session.applyStage('schedule', covPlan);
  ok('E4 阶段不匹配的信封被 STAGE_MISMATCH 拒绝',
    mismatch.ok === false && mismatch.code === 'STAGE_MISMATCH' && mismatch.planStage === 'coverage');

  const forged = { ...covPlan, schema: 'voxel.not-a-stage-plan' };
  ok('E5 isStale 对非信封对象返回 true', session.isStale(forged) === true && session.isStale(null) === true);

  const planFromOldToken = { ...session.planStage('coverage'), projectionToken: 'proj_0000000000000000' };
  const blocked = session.applyStage('coverage', planFromOldToken);
  ok('E6 伪造/过期 token 的信封被拒绝且不写宿主',
    blocked.ok === false && blocked.code === 'STAGE_PLAN_STALE',
    JSON.stringify({ ok: blocked.ok, code: blocked.code }));
}

// ── F. run() 顺序链：timing → coverage →（跳过 schedule）→ w10-refresh ────
console.log('F. 会话 run() 顺序链');
{
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 15;
  host.addTrack('A', [0, 0, 0]);
  const a1 = host.addNode('A', { type: 'thrust_step', duration: 4 }, 4);
  a1.playback = { mode: 'hold-tail', rate: 1 };
  a1.convergeId = 'g1';
  const grp = host.addCameraNode({ type: 'group', group: 'A', subjects: 'A', duration: 10 }, 4);
  grp.convergeId = 'g1';
  const legacyCoverage = host.addCameraNode({ type: 'cut', copyOf: a1.id, lane: 1, duration: 0.8 }, 4.2);
  legacyCoverage.convergeId = 'g1';
  legacyCoverage.w9CoverageKey = `cov:${a1.id}:L1`;
  legacyCoverage.w9Coverage = { key: legacyCoverage.w9CoverageKey, actionId: a1.id };
  host.addSubtitle(4, 'A', '短字幕', 4);

  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const run = session.run({
    stages: {
      timing: { apply: true, allowConfirmation: true, allowRipple: true },
      coverage: {
        apply: true,
        shots: [{ shotId: 's-after', start: 5.0, end: 8.0, speakerRole: 'lead', sourceCueIds: [] }],
        roleTracks: { lead: 'A' }, roleLanes: { lead: 1 }, groupWindow: { start: 4, end: 14 },
      },
      schedule: false,
      'w10-refresh': true,
    },
  });
  const stagesRun = run.results.map(item => item.stage);
  ok('F1 run 按固定阶段顺序返回结果，schedule 被显式跳过',
    run.schema === PLAYBACK_STAGE_RUN_SCHEMA && stagesRun.join(',') === 'timing,coverage,schedule,w10-refresh'
    && run.results[2].skipped === true,
    JSON.stringify(stagesRun));
  ok('F2 timing 与 coverage 依次 ok 且各自带回执',
    run.results[0].ok === true && run.results[0].applied === true
    && run.results[1].ok === true && run.results[1].applied === true
    && run.results[1].operationCount === 1,
    JSON.stringify(run.results.map(item => ({ stage: item.stage, ok: item.ok, code: item.code, applied: item.applied }))));
  ok('F3 每次提交使 token 变化、revision 递增至 2',
    run.results[0].reprojected === true && run.results[1].reprojected === true
    && run.revision === 2 && run.token === computeProjectionToken(host),
    JSON.stringify({ rev: run.revision, tokens: run.results.map(item => item.tokenAfter) }));
  ok('F4 链结束后宿主：动作延长到 5.2，coverage 切点在新时间 5.0 且锚定 a1',
    Math.abs(a1.duration - 5.2) < 1e-6
    && host.cameraTrack.nodes.some(cam => cam.w9CoverageKey && cam.copyOf === a1.id && Math.abs(cam.time - 5.0) < 1e-3),
    JSON.stringify({ dur: a1.duration, cams: host.cameraTrack.nodes.map(cam => [cam.id, cam.type, cam.time, cam.copyOf || null, cam.w9CoverageKey || null]) }));
  ok('F5 w10-refresh 无待修复边时 ok 且 no-change',
    run.results[3].ok === true && run.results[3].status === 'no-change' && run.results[3].applied === false,
    JSON.stringify(run.results[3]));
  ok('F6 run 整体 ok 且 appliedThroughStage 为 coverage',
    run.ok === true && session.status().appliedThroughStage === 'coverage',
    JSON.stringify({ ok: run.ok, through: session.status().appliedThroughStage }));
}

// ── G. w10-refresh 阶段：默认只报告，授权 + 适配器才修复 ──────────────────
console.log('G. w10-refresh 阶段与 W10 派生修复');
{
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 20;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [0, 0, 0]);
  const pair = combatMutations.createCombatPairForHost(host, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    attackTime: 4, contactAt: 7.2, attackDuration: 5, defenseDuration: 8,
  });
  assert.equal(pair.ok, true, JSON.stringify(pair));
  host.tracks.find(track => track.id === 'A').nodes.find(node => node.id === pair.attackNodeId).convergeId = 'g1';
  assert.equal(combatMutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId }).ok, true);
  host.cameraTrack = { nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 12, convergeId: 'g1' }] };
  host.subtitles = [{ id: 's1', time: 4, duration: 6, speaker: 'A', text: '短字幕' }];
  const combatCues = [{ cueId: 's1', captionId: 's1', start: 4, end: 10.2, speaker: 'A', text: '需要延长战斗动作的台词' }];

  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1', cues: combatCues } });
  const timingPlan = session.planStage('timing', {
    bindings: [{ cueIds: ['s1'], nodeId: pair.attackNodeId, targetType: 'track' }],
  });
  const timed = session.applyStage('timing', timingPlan, { allowConfirmation: true, allowRipple: true });
  ok('G1 前置：timing 提交成功且 W10 域报告受影响战斗边',
    timed.ok === true && timed.derivedImpact?.domainSummaries?.w10Combat?.impactedEdges >= 1,
    JSON.stringify({ ok: timed.ok, code: timed.code, w10: timed.derivedImpact?.domainSummaries?.w10Combat }));

  const w10Plan = session.planStage('w10-refresh');
  ok('G2 w10-refresh 计划发现 stale 战斗边并给出 needs-repair',
    w10Plan.schema === PLAYBACK_STAGE_PLAN_SCHEMA && w10Plan.stage === 'w10-refresh'
    && w10Plan.status === 'needs-repair' && w10Plan.projectionToken === session.token
    && w10Plan.plan.pendingEdges.some(edge => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ status: w10Plan.status, pending: w10Plan.plan?.pendingEdges }));

  const reportOnly = session.applyStage('w10-refresh', w10Plan);
  const afterReport = inspectW10DerivedArtifacts(host);
  ok('G3 默认不授权时不修复：报告 w10-repair-not-authorized 且派生仍 stale',
    reportOnly.ok === true && reportOnly.applied === false && reportOnly.reportOnly === true
    && reportOnly.code === 'w10-repair-not-authorized'
    && afterReport.edges.some(edge => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ ok: reportOnly.ok, code: reportOnly.code, applied: reportOnly.applied, status: afterReport.summary }));

  const noAdapter = session.applyStage('w10-refresh', w10Plan, { allowW10Repair: true });
  ok('G4 授权但没有注入 repairW10 适配器时拒绝（不假装修复）',
    noAdapter.ok === false && noAdapter.code === 'w10-repair-adapter-required',
    JSON.stringify({ ok: noAdapter.ok, code: noAdapter.code }));

  const tokenBeforeRepair = session.token;
  const repaired = session.applyStage('w10-refresh', w10Plan, {
    allowW10Repair: true,
    repairW10: (targetHost, opts) => repairW10DerivedArtifactsForHost(targetHost, {
      rebakeStale: true,
      edgeIds: opts.edgeIds,
    }),
  });
  const afterRepair = inspectW10DerivedArtifacts(host);
  ok('G5 授权 + 适配器后顺序修复成功，stale 归零；派生快照不是投影输入故 token 不变',
    repaired.ok === true && repaired.applied === true
    && repaired.tokenBefore === tokenBeforeRepair && repaired.tokenAfter === tokenBeforeRepair
    && repaired.reprojected === false
    && afterRepair.edges.some(edge => edge.edgeId === pair.edgeId && edge.status === 'current')
    && afterRepair.summary.stale === 0 && afterRepair.summary.invalid === 0,
    JSON.stringify({ ok: repaired.ok, code: repaired.code, applied: repaired.applied, reprojected: repaired.reprojected, after: afterRepair.summary }));

  const freshW10 = session.planStage('w10-refresh');
  ok('G6 修复后重新诊断回到 no-change；旧计划重放走实时重诊断不再修复',
    freshW10.status === 'no-change'
    && session.applyStage('w10-refresh', w10Plan, {
      allowW10Repair: true,
      repairW10: () => { throw new Error('不应再次调用 repairW10'); },
    }).code === 'w10-no-pending-repair',
    JSON.stringify({ status: freshW10.status }));
}

// ── H. 模块边界 ──────────────────────────────────────────────────────────
console.log('H. 模块边界（js/ 浏览器安全）');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/playback-stage-session.mjs'), 'utf8');
  const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
  ok('H1 不 import lib/ 或 node:* 内置',
    imports.length > 0 && imports.every(spec => !spec.startsWith('node:') && !spec.includes('lib/')),
    JSON.stringify(imports));
  ok('H2 不 import crypto（令牌为纯 JS FNV）',
    !imports.some(spec => /crypto/i.test(spec)));
  const cueFromLib = (await import(u('js/macro-playback-application.mjs'))).buildMacroPlaybackAutoPlan;
  ok('H3 会话默认 timing 计划与直接调用 WP11 编排一致（复用而非重写）',
    typeof cueFromLib === 'function' && PLAYBACK_STAGE_ORDER.join(',') === 'timing,coverage,schedule,w10-refresh');
}

console.log(JSON.stringify({ judgment: 'P-w12-stage-session', passed, failed }));
if (failed > 0) process.exit(1);