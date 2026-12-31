/**
 * P-w12-schedule-auto：WP12-G schedule 自动编排 + 真实写回适配器判据。
 *
 * 覆盖：
 * - A 模块卫生与复用（不重造走位算法：复用 w8-page-adapter / buildConvergenceSchedule / applyScheduleTransaction）
 * - B 走位意图来源：显式 options / 历史 keyed walk 节点 / 组内成员顺序约定 / 拒绝与歧义分支 / 无需走位
 * - C 自动计划 buildScheduleAutoPlan：只读、delta 与 walkPlan、目标键、意图失败合成 blocked 报告
 * - D 真实写回适配器 hostScheduleApplyAdapter：宿主/报告护栏、ripple 确认屏障、事务写入、陈旧报告保护
 * - E 阶段会话端到端：needs-confirmation → 授权 ripple → 真实事务写入 → 重投影屏障 → 二次 ready 幂等替换 → undo/redo
 * - F 无需走位 no-change 与 run() 链
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const importJs = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) passed += 1;
  else failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${condition ? '' : `  ${detail}`}`);
}

const { CutPlayer } = await importJs('js/cut-player.js');
CutPlayer.prototype._init = function () {};
const { projectTimeline } = await importJs('js/interchange/timeline-projection.mjs');
const {
  SCHEDULE_INTENT_SCHEMA,
  SCHEDULE_AUTO_PLAN_SCHEMA,
  SCHEDULE_NO_WALK_CODE,
  SCHEDULE_INTENT_UNRESOLVED_CODE,
  SCHEDULE_INTENT_AMBIGUOUS_CODE,
  resolveScheduleIntent,
  buildScheduleAutoPlan,
  hostScheduleApplyAdapter,
} = await importJs('js/schedule-auto-orchestration.mjs');
const { createPlaybackStageSession } = await importJs('js/playback-stage-session.mjs');

// ── 夹具 ──────────────────────────────────────────────────────────────────
function makeFixture({ ax = -3, bx = 3, members = 'A,B' } = {}) {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [ax, 0, 0]);
  p.addTrack('B', [bx, 0, 0]);
  const a1 = p.addNode('A', { type: 'face', duration: 4 }, 1);
  const b1 = p.addNode('B', { type: 'reaction', duration: 4 }, 1);
  a1.convergeId = 'g1';
  b1.convergeId = 'g1';
  const grp = p.addCameraNode({ type: 'group', group: members, subjects: members, duration: 4 }, 1);
  grp.convergeId = 'g1';
  return { p, a1, b1, grp };
}
const walkNodesOf = (p, trackId = 'A') => (p.tracks.find((t) => t.id === trackId)?.nodes || [])
  .filter((n) => n.type === 'walk');
// 事务 undo/redo 会用快照克隆整体替换 tracks/cameraTrack.nodes，恢复后必须按 id 重新取节点。
const findAction = (p, id) => p.tracks.flatMap((t) => t.nodes || []).find((n) => n.id === id) || null;
const findCam = (p, id) => (p.cameraTrack.nodes || []).find((n) => n.id === id) || null;
const stateOf = (p, a1, grp) => {
  const a = findAction(p, a1.id);
  const g = findCam(p, grp.id);
  return JSON.stringify({
    grp: g?.time ?? null,
    a1: a?.time ?? null,
    aPos: a?.position || null,
    walksA: walkNodesOf(p, 'A').map((n) => [n.time, n.duration]),
    walksB: walkNodesOf(p, 'B').map((n) => [n.time, n.duration]),
  });
};

// ── A 模块卫生与复用 ──────────────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'js/schedule-auto-orchestration.mjs'), 'utf8');
  const sessionSrc = fs.readFileSync(path.join(ROOT, 'js/playback-stage-session.mjs'), 'utf8');
  const badImport = /(?:from\s+|import\s*\(\s*)['"](?:node:|lib\/)/;
  ok('A1 schedule-auto-orchestration 为浏览器安全纯模块（无 node 内建 / lib 依赖）', !badImport.test(src));
  ok('A2 playback-stage-session 仍不依赖 node 内建 / lib', !badImport.test(sessionSrc));
  ok('A3 复用既有底座：buildPageScheduleRequest / resolveMemberPositions / host.applyScheduleTransaction',
    src.includes("from './w8-page-adapter.mjs?v=202612292140'")
    && src.includes('buildPageScheduleRequest')
    && src.includes('resolveMemberPositions')
    && src.includes('applyScheduleTransaction')
    && !src.includes('function planStraightConvergence'),
    '应复用页面适配层与 W8-7 事务，不重写几何/事务');
  ok('A4 schema/常量已导出',
    SCHEDULE_INTENT_SCHEMA === 'voxel.schedule-intent/v1'
    && SCHEDULE_AUTO_PLAN_SCHEMA === 'voxel.schedule-auto-plan/v1'
    && SCHEDULE_NO_WALK_CODE === 'schedule-no-walk-needed'
    && SCHEDULE_INTENT_UNRESOLVED_CODE === 'schedule-intent-unresolved'
    && SCHEDULE_INTENT_AMBIGUOUS_CODE === 'schedule-intent-ambiguous');
}

// ── B 走位意图来源 ────────────────────────────────────────────────────────
{
  const { p } = makeFixture();
  const proj = projectTimeline(p);
  const base = { convergeId: 'g1' };

  const explicit = resolveScheduleIntent(p, proj, { ...base, moverId: 'A', from: [-4, 0, 0], toward: [4, 0, 0] });
  ok('B1 显式 options → source=explicit-options，targetId 默认取另一位成员',
    explicit.ok === true && explicit.source === 'explicit-options'
    && explicit.moverId === 'A' && explicit.targetId === 'B'
    && JSON.stringify(explicit.from) === JSON.stringify([-4, 0, 0])
    && JSON.stringify(explicit.toward) === JSON.stringify([4, 0, 0])
    && explicit.noWalkNeeded === false && (explicit.warnings || []).length === 0,
    JSON.stringify(explicit));

  const explicitDuration = resolveScheduleIntent(p, proj, { ...base, moverId: 'B', walkDuration: 1.5 });
  ok('B2 显式 moverId + walkDuration（无几何）也接受，保留 walkDuration',
    explicitDuration.ok === true && explicitDuration.source === 'explicit-options'
    && explicitDuration.moverId === 'B' && explicitDuration.targetId === 'A'
    && explicitDuration.walkDuration === 1.5 && explicitDuration.from === null,
    JSON.stringify(explicitDuration));

  const order = resolveScheduleIntent(p, proj, base);
  ok('B3 无显式、无历史走位 → group-member-order 约定：A 走向 B，距离 6，附 warning',
    order.ok === true && order.source === 'group-member-order'
    && order.moverId === 'A' && order.targetId === 'B'
    && JSON.stringify(order.from) === JSON.stringify([-3, 0, 0])
    && JSON.stringify(order.toward) === JSON.stringify([3, 0, 0])
    && order.distance === 6 && order.noWalkNeeded === false
    && (order.warnings || []).some((w) => w.code === 'schedule-mover-inferred-from-member-order'),
    JSON.stringify(order));

  const disabled = resolveScheduleIntent(p, proj, { ...base, autoMoverFromMemberOrder: false });
  ok('B4 autoMoverFromMemberOrder=false 关闭成员顺序约定 → unresolved/auto-mover-inference-disabled',
    disabled.ok === false && disabled.code === SCHEDULE_INTENT_UNRESOLVED_CODE && disabled.reason === 'auto-mover-inference-disabled',
    JSON.stringify(disabled));

  const noGroupHost = {
    tracks: [{ id: 'A', nodes: [] }, { id: 'B', nodes: [] }],
    cameraTrack: { nodes: [{ id: 'cut1', type: 'cut', time: 1, duration: 2 }] },
    subtitles: [],
    dependencies: [],
    tailDuration: 15,
  };
  const noConverge = resolveScheduleIntent(noGroupHost, projectTimeline(noGroupHost), {});
  ok('B5 无 convergeId 且投影无组 → unresolved/converge-id-required', noConverge.ok === false && noConverge.reason === 'converge-id-required', JSON.stringify(noConverge));
  const autoPick = resolveScheduleIntent(p, proj, {});
  ok('B5b 投影中恰好一个带 convergeId 的组 → 自动采用该组', autoPick.ok === true && autoPick.convergeId === 'g1', JSON.stringify({ ok: autoPick.ok, c: autoPick.convergeId }));

  const threeFix = makeFixture({ members: 'A,B,C' });
  threeFix.p.addTrack('C', [10, 0, 0]);
  const three = resolveScheduleIntent(threeFix.p, projectTimeline(threeFix.p), base);
  ok('B6 组内 3 位成员 → unresolved/group-member-count-not-two（不猜 mover）',
    three.ok === false && three.reason === 'group-member-count-not-two', JSON.stringify(three));

  const plain = {
    tracks: [{ id: 'A', nodes: [] }, { id: 'B', nodes: [] }],
    cameraTrack: { nodes: [{ id: 'g1', type: 'group', group: 'A,B', subjects: 'A,B', time: 1, duration: 4, convergeId: 'g1' }] },
    subtitles: [],
    dependencies: [],
    tailDuration: 15,
    invalidatePlaybackCache() {},
  };
  const noPos = resolveScheduleIntent(plain, projectTimeline(plain), base);
  ok('B7 成员位置不可解析 → unresolved/member-positions-unresolved',
    noPos.ok === false && noPos.reason === 'member-positions-unresolved', JSON.stringify(noPos));

  // 已经在对白目标间距内（gap 2 ≤ GAP_TARGET 2.5）→ 无需走位
  const closeFix = makeFixture({ ax: -1, bx: 1 });
  const close = resolveScheduleIntent(closeFix.p, projectTimeline(closeFix.p), base);
  ok('B8 两成员间距 2 ≤ GAP_TARGET → noWalkNeeded，不再生成走位',
    close.ok === true && close.source === 'group-member-order' && close.noWalkNeeded === true && close.distance === 2,
    JSON.stringify({ ok: close.ok, noWalk: close.noWalkNeeded, dist: close.distance }));

  // 多 mover 历史走位 → 歧义拒绝
  const multiFix = makeFixture();
  multiFix.p.tracks[0].nodes.push({
    id: 'walkA1', characterId: 'A', type: 'walk', time: 0, duration: 1.5,
    convergeId: 'g1', walkRole: 'approach', walkConvergeId: 'g1', walkIdemKey: 'g1|A|approach|t1',
    path: [[-3, 0, 0], [0.5, 0, 0]],
  });
  multiFix.p.tracks[1].nodes.push({
    id: 'walkB1', characterId: 'B', type: 'walk', time: 0, duration: 1.5,
    convergeId: 'g1', walkRole: 'approach', walkConvergeId: 'g1', walkIdemKey: 'g1|B|approach|t1',
    path: [[3, 0, 0], [-0.5, 0, 0]],
  });
  const multi = resolveScheduleIntent(multiFix.p, projectTimeline(multiFix.p), base);
  ok('B9 同一 convergeId 存在多个 mover 的历史走位 → schedule-intent-ambiguous/multiple-approach-walks',
    multi.ok === false && multi.code === SCHEDULE_INTENT_AMBIGUOUS_CODE && multi.reason === 'multiple-approach-walks'
    && JSON.stringify(multi.movers || []) === JSON.stringify(['A', 'B']),
    JSON.stringify({ code: multi.code, reason: multi.reason, movers: multi.movers }));

  // 历史走位节点（无 path）→ 按时长重排（纯状态宿主：mover 无位置，目标成员有位置）
  const durPlain = {
    tracks: [
      {
        id: 'A',
        nodes: [{
          id: 'walkA-dur', characterId: 'A', type: 'walk', time: 0.2, duration: 1.2,
          convergeId: 'g1', walkRole: 'approach', walkConvergeId: 'g1', walkIdemKey: 'g1|A|approach|t-dur',
          walkTargetKey: 'w8-target:g1:A:manual:step-0:lane-0:t-1',
        }],
      },
      { id: 'B', position: [3, 0, 0], nodes: [] },
    ],
    cameraTrack: { nodes: [{ id: 'g1', type: 'group', group: 'A,B', subjects: 'A,B', time: 1, duration: 4, convergeId: 'g1' }] },
    subtitles: [],
    dependencies: [],
    tailDuration: 15,
  };
  const dur = resolveScheduleIntent(durPlain, projectTimeline(durPlain), base);
  ok('B10 历史走位节点无 path 且 mover 位置缺失 → 退回按历史 duration 重排（source=persisted-walk-node）',
    dur.ok === true && dur.source === 'persisted-walk-node' && dur.moverId === 'A'
    && dur.walkDuration === 1.2 && dur.from === null && dur.noWalkNeeded === false
    && dur.persistedTargetKey === 'w8-target:g1:A:manual:step-0:lane-0:t-1',
    JSON.stringify(dur));
}

// ── C 自动计划 buildScheduleAutoPlan ─────────────────────────────────────
{
  const { p, a1, grp } = makeFixture();
  const proj = projectTimeline(p);
  const before = stateOf(p, a1, grp);
  const auto = buildScheduleAutoPlan(p, proj, { convergeId: 'g1' });
  ok('C1 自动计划：member-order 意图 → need-ripple，delta=1，walk 1.75s 且起点 -1s',
    auto.ok === true && auto.report?.schema === 'voxel.schedule-report/v1'
    && auto.report.status === 'need-ripple' && auto.code === 'need-ripple'
    && auto.report.ripple?.delta === 1
    && auto.report.walkPlan?.duration === 1.75 && auto.report.walkPlan?.startTime === -1
    && JSON.stringify(auto.report.walkPlan?.target) === JSON.stringify([0.5, 0, 0]),
    JSON.stringify({ code: auto.code, status: auto.report?.status, delta: auto.report?.ripple?.delta, walk: auto.report?.walkPlan }));
  ok('C2 计划挂 autoPlanSchema/intentSource/targetKey/warnings，report 仍兼容 W8-6',
    auto.report.autoPlanSchema === SCHEDULE_AUTO_PLAN_SCHEMA
    && auto.report.intentSource === 'group-member-order'
    && typeof auto.report.targetKey === 'string' && auto.report.targetKey.startsWith('w8-target:g1:A')
    && auto.report.targetCutId === null
    && (auto.report.warnings || []).some((w) => w.code === 'schedule-mover-inferred-from-member-order'),
    JSON.stringify({ tk: auto.report.targetKey, tc: auto.report.targetCutId, w: auto.report.warnings?.map((x) => x.code) }));
  ok('C3 计划只读：编排前后宿主完全不改',
    stateOf(p, a1, grp) === before, `before=${before} after=${stateOf(p, a1, grp)}`);

  const explicit = buildScheduleAutoPlan(p, proj, {
    convergeId: 'g1', moverId: 'A', memberIds: ['A', 'B'], from: [-4, 0, 0], toward: [4, 0, 0],
  });
  ok('C4 显式 options：delta=2（gap 8 → 5.5s 走位，起点 -2s），intentSource=explicit-options，无推断 warning',
    explicit.ok === true && explicit.report.intentSource === 'explicit-options'
    && explicit.report.status === 'need-ripple' && explicit.report.ripple?.delta === 2
    && explicit.report.walkPlan?.duration === 2.75 && explicit.report.walkPlan?.startTime === -2
    && !(explicit.report.warnings || []).some((w) => w.code === 'schedule-mover-inferred-from-member-order'),
    JSON.stringify({ delta: explicit.report?.ripple?.delta, walk: explicit.report?.walkPlan }));

  const blocked = buildScheduleAutoPlan(p, proj, { convergeId: 'g1', autoMoverFromMemberOrder: false });
  ok('C5 意图失败也返回 voxel.schedule-report/v1 形状的 blocked 合成报告（会话信封可直接承接）',
    blocked.ok === false && blocked.code === SCHEDULE_INTENT_UNRESOLVED_CODE
    && blocked.report?.schema === 'voxel.schedule-report/v1'
    && blocked.report.status === 'blocked' && blocked.report.code === SCHEDULE_INTENT_UNRESOLVED_CODE
    && blocked.report.intent?.reason === 'auto-mover-inference-disabled'
    && blocked.targetKey === null && blocked.request === null,
    JSON.stringify({ code: blocked.code, report: blocked.report?.code, reason: blocked.report?.intent?.reason }));
  ok('C6 blocked 合成报告不写宿主', stateOf(p, a1, grp) === before);
}

// ── D 真实写回适配器 hostScheduleApplyAdapter ─────────────────────────────
{
  const { p, a1, b1, grp } = makeFixture();
  const proj = projectTimeline(p);
  const auto = buildScheduleAutoPlan(p, proj, { convergeId: 'g1' });
  const report = auto.report;
  const before = stateOf(p, a1, grp);

  const plain = resolveScheduleIntent ? {} : {};
  ok('D1 宿主无 applyScheduleTransaction → schedule-host-unsupported',
    hostScheduleApplyAdapter(plain, report, {}).code === 'schedule-host-unsupported');
  ok('D2 非 W8-6 报告 → schedule-report-required',
    hostScheduleApplyAdapter(p, { status: 'ready' }, {}).code === 'schedule-report-required');

  const synthBlocked = { ...report, status: 'blocked', code: 'geometry-or-duration-required' };
  const blockedRes = hostScheduleApplyAdapter(p, synthBlocked, { allowRipple: true });
  ok('D3 blocked 报告 → 拒绝并携带 reportCode，不写宿主',
    blockedRes.ok === false && blockedRes.code === 'geometry-or-duration-required' && stateOf(p, a1, grp) === before);

  const gate = hostScheduleApplyAdapter(p, report, {});
  ok('D4 need-ripple 未授权 → ripple-confirmation-required（reportOnly），宿主不变',
    gate.ok === false && gate.code === 'ripple-confirmation-required' && gate.reportOnly === true
    && gate.delta === 1 && stateOf(p, a1, grp) === before,
    JSON.stringify(gate));

  const applied = hostScheduleApplyAdapter(p, report, { allowRipple: true });
  const walksA1 = walkNodesOf(p, 'A');
  ok('D5 授权 ripple 后经宿主 W8-7 事务提交：adapter/mode/delta/walkKey/verification',
    applied.ok === true && applied.applied === true && applied.adapter === 'host-schedule-transaction'
    && applied.mode === 'inserted' && applied.delta === 1
    && String(applied.walkKey).startsWith('g1|A|approach|w8-target:g1:A')
    && applied.shiftedCount === 3 && applied.verification?.ok === true
    && applied.migratedNodeIds.includes(a1.id),
    JSON.stringify({ mode: applied.mode, delta: applied.delta, wk: applied.walkKey, shifted: applied.shiftedCount, ver: applied.verification }));
  ok('D6 事务结果：组窗口/动作/相机整体 +1，走位节点落在 0s 持续 1.75s，动作位置迁移到收敛点 0.5',
    grp.time === 2 && a1.time === 2 && b1.time === 2
    && walksA1.length === 1
    && walksA1[0].time === 0 && walksA1[0].duration === 1.75
    && walksA1[0].walkRole === 'approach' && walksA1[0].walkConvergeId === 'g1'
    && JSON.stringify(walksA1[0].path) === JSON.stringify([[-3, 0, 0], [0.5, 0, 0]])
    && JSON.stringify(a1.position) === JSON.stringify([0.5, 0, 0]),
    JSON.stringify({ grp: grp.time, a1: a1.time, walk: walksA1.map((w) => [w.time, w.duration, w.path]), pos: a1.position }));

  const stale = hostScheduleApplyAdapter(p, report, { allowRipple: true });
  ok('D7 同一份旧报告二次应用被事务陈旧保护拒绝（schedule-report-stale），不二次平移',
    stale.ok === false && stale.code === 'schedule-report-stale' && grp.time === 2 && walkNodesOf(p, 'A').length === 1,
    JSON.stringify({ code: stale.code, grp: grp.time }));

  // 历史走位 → 重排：已满足新切点 → ready/delta 0，沿用原 targetKey
  const auto2 = buildScheduleAutoPlan(p, projectTimeline(p), { convergeId: 'g1' });
  ok('D8 重排意图来自历史走位节点（persisted-walk-node），沿用原 targetKey，delta=0/ready',
    auto2.ok === true && auto2.intent.source === 'persisted-walk-node'
    && auto2.intent.moverId === 'A' && auto2.intent.walkNodeId === walksA1[0].id
    && JSON.stringify(auto2.intent.from) === JSON.stringify([-3, 0, 0])
    && auto2.report.status === 'ready' && auto2.report.ripple.delta === 0
    && auto2.report.targetKey === report.targetKey
    && auto2.report.walkPlan.duration === 1.75 && auto2.report.walkPlan.startTime === 0
    && (auto2.report.warnings || []).some((w) => w.code === 'schedule-intent-from-walk-node'),
    JSON.stringify({ src: auto2.intent?.source, node: auto2.intent?.walkNodeId, tk: auto2.report?.targetKey, walk: auto2.report?.walkPlan }));
  const applied2 = hostScheduleApplyAdapter(p, auto2.report, {});
  ok('D9 ready 报告无需 allowRipple 即可提交，且复用同一 keyed walk 节点（replaced-keyed，不重复插入）',
    applied2.ok === true && applied2.mode === 'replaced-keyed'
    && applied2.walkNodeId === walksA1[0].id && walkNodesOf(p, 'A').length === 1,
    JSON.stringify({ ok: applied2.ok, mode: applied2.mode, id: applied2.walkNodeId }));

  const undo1 = p.undoScheduleTransaction();
  const undo2 = p.undoScheduleTransaction();
  const a1u = findAction(p, a1.id);
  const grpu = findCam(p, grp.id);
  ok('D10 宿主调度事务栈可整组撤销：两次撤销回到初始（无 walk、组在 1s、动作位置 -3）',
    undo1.ok === true && undo2.ok === true
    && walkNodesOf(p, 'A').length === 0 && grpu?.time === 1 && a1u?.time === 1
    && JSON.stringify(a1u?.position) === JSON.stringify([-3, 0, 0]),
    stateOf(p, a1, grp));
  const redo1 = p.redoScheduleTransaction();
  ok('D11 重做一次回到首次事务后状态（walk 0→1.75、组在 2s）',
    redo1.ok === true && walkNodesOf(p, 'A').length === 1 && findCam(p, grp.id)?.time === 2,
    stateOf(p, a1, grp));
}

// ── E 阶段会话端到端（真实 CutPlayer 宿主）────────────────────────────────
{
  const { p, a1, grp } = makeFixture();
  const session = createPlaybackStageSession(p, {
    defaults: { convergeId: 'g1' },
    scheduleApply: hostScheduleApplyAdapter,
  });

  const env1 = session.planStage('schedule');
  ok('E1 会话 schedule 阶段自动出计划：needs-confirmation，信封带 intent 与 W8-6 报告',
    env1.status === 'needs-confirmation'
    && env1.schema === 'voxel.playback-stage-plan/v1' && env1.stage === 'schedule'
    && env1.plan?.schema === 'voxel.schedule-report/v1' && env1.plan.status === 'need-ripple'
    && env1.intent?.source === 'group-member-order' && env1.intent?.moverId === 'A'
    && env1.classification?.primaryCode === 'need-ripple',
    JSON.stringify({ status: env1.status, src: env1.intent?.source, code: env1.plan?.code }));

  const gated = session.applyStage('schedule', env1);
  ok('E2 未授权 ripple → ripple-confirmation-required，不写宿主',
    gated.ok === false && gated.code === 'ripple-confirmation-required' && grp.time === 1 && walkNodesOf(p, 'A').length === 0,
    JSON.stringify({ ok: gated.ok, code: gated.code }));

  const apply1 = session.applyStage('schedule', env1, { allowRipple: true });
  ok('E3 使用会话级注入的真实适配器提交：applied=true、reprojected=true、revision 推进',
    apply1.ok === true && apply1.applied === true && apply1.reprojected === true && apply1.revision === 1
    && apply1.result?.adapter === 'host-schedule-transaction'
    && apply1.result?.mode === 'inserted' && apply1.result?.delta === 1,
    JSON.stringify({ ok: apply1.ok, code: apply1.code, res: apply1.result && { a: apply1.result.adapter, m: apply1.result.mode, d: apply1.result.delta } }));
  ok('E4 事务后时间线整体 +1（组/动作/相机），walk 在 0→1.75，动作迁移到收敛点',
    grp.time === 2 && a1.time === 2 && walkNodesOf(p, 'A').length === 1
    && walkNodesOf(p, 'A')[0].time === 0 && walkNodesOf(p, 'A')[0].duration === 1.75
    && JSON.stringify(a1.position) === JSON.stringify([0.5, 0, 0]),
    JSON.stringify({ grp: grp.time, walk: walkNodesOf(p, 'A').map((w) => [w.time, w.duration]) }));

  const staleAttempt = session.applyStage('schedule', env1, { allowRipple: true });
  ok('E5 提交后旧信封再提交 → STAGE_PLAN_STALE（屏障先于事务）',
    staleAttempt.ok === false && staleAttempt.code === 'STAGE_PLAN_STALE' && grp.time === 2,
    JSON.stringify({ code: staleAttempt.code }));

  const env2 = session.planStage('schedule');
  ok('E6 重投影后重排：ready、delta=0、意图来自历史走位节点、walk 时长/起点保持 1.75/0',
    env2.status === 'ready' && env2.plan.status === 'ready'
    && env2.intent.source === 'persisted-walk-node'
    && env2.plan.ripple.delta === 0
    && env2.plan.walkPlan.duration === 1.75 && env2.plan.walkPlan.startTime === 0,
    JSON.stringify({ status: env2.status, src: env2.intent?.source, walk: env2.plan?.walkPlan }));

  const walkIdBefore = walkNodesOf(p, 'A')[0].id;
  const apply2 = session.applyStage('schedule', env2);
  ok('E7 第二次提交为幂等替换（replaced-keyed），走位节点仍 1 个且同 id',
    apply2.ok === true && apply2.applied === true
    && apply2.result?.mode === 'replaced-keyed' && apply2.result?.walkNodeId === walkIdBefore
    && walkNodesOf(p, 'A').length === 1,
    JSON.stringify({ ok: apply2.ok, mode: apply2.result?.mode, id: apply2.result?.walkNodeId }));

  const undo = p.undoScheduleTransaction();
  const undoAgain = p.undoScheduleTransaction();
  const a1e = findAction(p, a1.id);
  const grpe = findCam(p, grp.id);
  ok('E8 宿主调度栈两次撤销回到初始状态',
    undo.ok === true && undoAgain.ok === true
    && walkNodesOf(p, 'A').length === 0 && grpe?.time === 1 && a1e?.time === 1
    && JSON.stringify(a1e?.position) === JSON.stringify([-3, 0, 0]),
    stateOf(p, a1, grp));

  // 阶段级注入仍优先于会话级默认适配器
  const { p: p2, grp: grp2 } = makeFixture();
  const session2 = createPlaybackStageSession(p2, { defaults: { convergeId: 'g1' }, scheduleApply: hostScheduleApplyAdapter });
  const envS = session2.planStage('schedule');
  let stubCalls = 0;
  const stubRes = session2.applyStage('schedule', envS, {
    allowRipple: true,
    scheduleApply: () => { stubCalls += 1; return { ok: true, adapter: 'stub' }; },
  });
  ok('E9 阶段级 scheduleApply 覆盖会话级默认适配器（stub 被调用、真实宿主未写）',
    stubRes.ok === true && stubCalls === 1 && stubRes.result?.adapter === 'stub'
    && grp2.time === 1 && walkNodesOf(p2, 'A').length === 0,
    JSON.stringify({ ok: stubRes.ok, calls: stubCalls, grp: grp2.time }));
}

// ── F 无需走位 no-change 与 run() 链 ──────────────────────────────────────
{
  const { p, grp } = makeFixture({ ax: -1, bx: 1 });
  const session = createPlaybackStageSession(p, { defaults: { convergeId: 'g1' }, scheduleApply: hostScheduleApplyAdapter });
  const env = session.planStage('schedule');
  ok('F1 间距已在目标内 → 会话 schedule 阶段 no-change，intent.noWalkNeeded=true',
    env.status === 'no-change' && env.intent?.noWalkNeeded === true
    && env.plan?.code === SCHEDULE_NO_WALK_CODE && env.plan?.schema === 'voxel.schedule-report/v1',
    JSON.stringify({ status: env.status, code: env.plan?.code }));
  const noop = session.applyStage('schedule', env);
  ok('F2 no-change 计划 apply 返回 ok/applied=false/schedule-no-walk-needed，不写宿主',
    noop.ok === true && noop.applied === false && noop.code === SCHEDULE_NO_WALK_CODE && grp.time === 1,
    JSON.stringify(noop));

  const { p: p3, grp: grp3 } = makeFixture();
  const session3 = createPlaybackStageSession(p3, { defaults: { convergeId: 'g1' }, scheduleApply: hostScheduleApplyAdapter });
  const run = session3.run({
    stages: {
      timing: false,
      coverage: false,
      schedule: { apply: true, allowRipple: true },
      'w10-refresh': false,
    },
  });
  const schedResult = run.results.find((r) => r.stage === 'schedule');
  ok('F3 run() 链上 schedule 阶段可自动计划+应用（skipped 阶段不计失败），结果 applied=true',
    run.ok === true && schedResult?.planned === true && schedResult?.status === 'needs-confirmation'
    && schedResult?.ok === true && schedResult?.applied === true
    && schedResult?.result?.adapter === 'host-schedule-transaction'
    && grp3.time === 2 && walkNodesOf(p3, 'A').length === 1,
    JSON.stringify({ ok: run.ok, sched: schedResult && { ok: schedResult.ok, status: schedResult.status, applied: schedResult.applied }, grp: grp3.time }));
}

console.log(`PASS P-w12-schedule-auto: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-schedule-auto', passed, failed }));
process.exit(failed ? 1 : 0);