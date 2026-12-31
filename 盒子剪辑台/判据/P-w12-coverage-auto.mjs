/**
 * P-w12-coverage-auto：WP12-F coverage 自动编排与旧切点对账判据。
 *
 * 覆盖：
 * - A 模块卫生（js/ 纯 JS、不依赖 node 内建模块 / lib/ 目录）
 * - B 角色绑定来源（显式 roleTracks / speakerMap / 轨道元数据 / 自动两说话人约定）与拒绝分支
 * - C 自动编排计划（shotPlan→编译→只读、对账开关语义、无可对账相机不误删）
 * - D 阶段会话端到端：自动应用 → 重投影陈旧屏障 → 重排后旧切点 retire → undo/redo
 * - E coverage.retireCameraShot 执行器错误分支
 * - F 操作标签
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
  COVERAGE_AUTO_PLAN_SCHEMA,
  COVERAGE_RETIRE_OP,
  COVERAGE_AUTO_BINDING_SCHEMA,
  resolveCoverageRoleBinding,
  isReconcilableCoverageCamera,
  collectObsoleteCoverageCameras,
  buildCoverageRetireOperation,
  buildCoverageAutoPlan,
} = await importJs('js/coverage-auto-orchestration.mjs');
const { createPlaybackStageSession } = await importJs('js/playback-stage-session.mjs');
const { executeTimelineEditOp } = await importJs('js/timeline-edit-ops.mjs');
const { applyTimingBatch, undoTimingBatch, redoTimingBatch } = await importJs('js/timing-batch-transaction.mjs');
const { operationLabel } = await importJs('js/w9-timing-ui.mjs');

// ── 夹具 ──────────────────────────────────────────────────────────────────
function makeFixture({ withSubtitles = true } = {}) {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [-3, 0, 0]);
  p.addTrack('B', [3, 0, 0]);
  const a1 = p.addNode('A', { type: 'face', duration: 4 }, 1);
  const b1 = p.addNode('B', { type: 'reaction', duration: 4 }, 1);
  a1.convergeId = 'g1';
  b1.convergeId = 'g1';
  const grp = p.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 1);
  grp.convergeId = 'g1';
  let sA1 = null;
  let sB1 = null;
  let sA2 = null;
  if (withSubtitles) {
    sA1 = p.addSubtitle(1.0, 'A', '第一句', 0.6);
    sB1 = p.addSubtitle(2.0, 'B', '第二句', 0.8);
    sA2 = p.addSubtitle(3.6, 'A', '回应', 0.8);
  }
  return { p, a1, b1, grp, sA1, sB1, sA2 };
}
const cutCams = (p) => p.cameraTrack.nodes
  .filter((c) => /^w9cov:(?:speaker-cut|reaction):/.test(String(c.w9CoverageKey || '')))
  .slice()
  .sort((a, b) => a.time - b.time);
const cutTimes = (p) => cutCams(p).map((c) => Number(c.time.toFixed(3)));
const mkRetireOp = (p, args, overrides = {}) => ({
  schema: 'voxel.w9-edit-operation/v1',
  op: COVERAGE_RETIRE_OP,
  idempotencyKey: overrides.idempotencyKey || `w9cov:retire:test-${Math.random().toString(16).slice(2)}`,
  target: { targetType: 'cameraCoverage', id: String(args.convergeId || args.cameraId || 'g1') },
  args,
  ...overrides,
});

// ── A 模块卫生 ────────────────────────────────────────────────────────────
{
  const autoSrc = fs.readFileSync(path.join(ROOT, 'js/coverage-auto-orchestration.mjs'), 'utf8');
  const sessionSrc = fs.readFileSync(path.join(ROOT, 'js/playback-stage-session.mjs'), 'utf8');
  const badImport = /(?:from\s+|import\s*\(\s*)['"](?:node:|lib\/)/;
  ok('A1 coverage-auto-orchestration 为浏览器安全纯模块（无 node:*/lib/ 依赖）', !badImport.test(autoSrc));
  ok('A2 playback-stage-session 不依赖 node:*/lib/', !badImport.test(sessionSrc));
  ok('A3 计划/绑定 schema 常量已导出',
    COVERAGE_AUTO_PLAN_SCHEMA === 'voxel.coverage-auto-plan/v1'
    && COVERAGE_RETIRE_OP === 'coverage.retireCameraShot'
    && COVERAGE_AUTO_BINDING_SCHEMA === 'voxel.coverage-role-binding/v1');
}

// ── B 角色绑定 ────────────────────────────────────────────────────────────
{
  const { p } = makeFixture();
  const proj = projectTimeline(p);
  const base = { convergeId: 'g1' };

  const explicit = resolveCoverageRoleBinding(p, proj, { ...base, roleTracks: { lead: 'B', support: 'A' } });
  ok('B1 显式 roleTracks 原样采用（source=explicit-role-tracks）',
    explicit.ok === true && explicit.source === 'explicit-role-tracks'
    && explicit.roleTracks.lead === 'B' && explicit.roleTracks.support === 'A',
    JSON.stringify(explicit));

  const viaMap = resolveCoverageRoleBinding(p, proj, { ...base, speakerMap: { global: { A: 'lead', B: 'support' } } });
  ok('B2 显式 speakerMap 唯一反查组内成员（source=speaker-map）',
    viaMap.ok === true && viaMap.source === 'speaker-map'
    && viaMap.roleTracks.lead === 'A' && viaMap.roleTracks.support === 'B',
    JSON.stringify(viaMap));

  const metaFix = makeFixture();
  metaFix.p.tracks[0].w9Role = 'lead';
  metaFix.p.tracks[1].metadata = { ...(metaFix.p.tracks[1].metadata || {}), coverageRole: 'support' };
  const viaMeta = resolveCoverageRoleBinding(metaFix.p, projectTimeline(metaFix.p), base);
  ok('B3 轨道元数据声明角色（source=track-role-metadata）',
    viaMeta.ok === true && viaMeta.source === 'track-role-metadata'
    && viaMeta.roleTracks.lead === 'A' && viaMeta.roleTracks.support === 'B',
    JSON.stringify(viaMeta));

  // CutPlayer 宿主自带空的 w8SpeakerMaps；必须落到自动约定，而不是被空映射卡死。
  const hasHostMap = p.w8SpeakerMaps != null;
  const auto = resolveCoverageRoleBinding(p, proj, base);
  ok('B4 无显式映射时按首次发言顺序自动绑定：A=lead(lane1)、B=support(lane2)',
    auto.ok === true && auto.source === 'auto-first-speaker-order'
    && auto.roleTracks.lead === 'A' && auto.roleTracks.support === 'B'
    && auto.roleLanes.lead === 1 && auto.roleLanes.support === 2,
    `hostMap=${hasHostMap} ${JSON.stringify(auto)}`);
  ok('B5 自动推断附带 warning=auto-role-binding-inferred',
    (auto.warnings || []).some((w) => w.code === 'auto-role-binding-inferred'),
    JSON.stringify(auto.warnings));

  const one = resolveCoverageRoleBinding(p, proj, {
    ...base,
    cues: [{ start: 1.0, end: 1.6, speaker: 'A', text: 'only' }],
  });
  ok('B6 只有 1 位说话人但组内有唯一未发言成员 → 参与者补集绑定（source=group-member-complement）',
    one.ok === true && one.source === 'group-member-complement'
    && one.roleTracks.lead === 'A' && one.roleTracks.support === 'B'
    && one.warnings?.some((w) => w.inference === 'group-member-complement'),
    JSON.stringify(one));

  const oneReverse = resolveCoverageRoleBinding(p, proj, {
    ...base,
    cues: [{ start: 1.0, end: 1.6, speaker: 'B', text: 'only' }],
  });
  ok('B6b 补集绑定按实际说话者作为 lead，不写死成员顺序',
    oneReverse.ok === true && oneReverse.roleTracks.lead === 'B' && oneReverse.roleTracks.support === 'A',
    JSON.stringify(oneReverse));

  const listenerAmbiguousHost = makeFixture();
  listenerAmbiguousHost.p.addTrack('C', [6, 0, 0]);
  const cNode = listenerAmbiguousHost.p.addNode('C', { type: 'reaction', duration: 4 }, 1);
  cNode.convergeId = 'g1';
  listenerAmbiguousHost.grp.group = 'A,B,C';
  listenerAmbiguousHost.grp.subjects = 'A,B,C';
  const oneAmbiguous = resolveCoverageRoleBinding(listenerAmbiguousHost.p, projectTimeline(listenerAmbiguousHost.p), {
    ...base,
    cues: [{ start: 1.0, end: 1.6, speaker: 'A', text: 'only' }],
  });
  ok('B6c 未发言成员不唯一 → non-speaking-member-not-unique 并列出候选，不猜',
    oneAmbiguous.ok === false && oneAmbiguous.reason === 'non-speaking-member-not-unique'
    && Array.isArray(oneAmbiguous.candidateSupportTrackIds)
    && oneAmbiguous.candidateSupportTrackIds.includes('B')
    && oneAmbiguous.candidateSupportTrackIds.includes('C'),
    JSON.stringify(oneAmbiguous));

  const three = resolveCoverageRoleBinding(p, proj, {
    ...base,
    cues: [
      { start: 1.0, end: 1.5, speaker: 'A', text: 'a' },
      { start: 1.8, end: 2.2, speaker: 'B', text: 'b' },
      { start: 2.4, end: 2.8, speaker: 'C', text: 'c' },
    ],
  });
  ok('B7 3 位说话人 → more-than-two-speakers（不猜）',
    three.ok === false && three.reason === 'more-than-two-speakers', JSON.stringify(three));

  const outsider = resolveCoverageRoleBinding(p, proj, {
    ...base,
    cues: [
      { start: 1.0, end: 1.5, speaker: 'A', text: 'a' },
      { start: 2.0, end: 2.5, speaker: 'C', text: 'c' },
    ],
  });
  ok('B8 说话人不在组内成员 → speaker-not-in-group-members 且列出 unmatchedSpeakers',
    outsider.ok === false && outsider.reason === 'speaker-not-in-group-members'
    && Array.isArray(outsider.unmatchedSpeakers) && outsider.unmatchedSpeakers.includes('C'),
    JSON.stringify(outsider));

  const disabled = resolveCoverageRoleBinding(p, proj, { ...base, autoRoleBinding: false });
  ok('B9 autoRoleBinding=false 关闭自动约定 → auto-role-binding-disabled',
    disabled.ok === false && disabled.reason === 'auto-role-binding-disabled', JSON.stringify(disabled));

  const strict = resolveCoverageRoleBinding(p, proj, { ...base, roleBindingPolicy: 'explicit-only' });
  ok('B10 roleBindingPolicy=explicit-only 同样关闭自动约定',
    strict.ok === false && strict.reason === 'auto-role-binding-disabled', JSON.stringify(strict));

  const unmatchable = resolveCoverageRoleBinding(p, proj, {
    ...base,
    speakerMap: { global: { X: 'lead', Y: 'support' } },
  });
  ok('B11 显式 speakerMap 无组内唯一成员匹配 → speaker-map-has-no-unique-member-match',
    unmatchable.ok === false && unmatchable.reason === 'speaker-map-has-no-unique-member-match',
    JSON.stringify(unmatchable));

  const winSpeakers = resolveCoverageRoleBinding(p, proj, { ...base });
  ok('B12 组窗口 [1,5] 内收集到的说话人顺序为 [A,B]（组外 cue 不计）',
    JSON.stringify(winSpeakers.speakers) === JSON.stringify(['A', 'B'])
    && JSON.stringify(winSpeakers.members) === JSON.stringify(['A', 'B']),
    JSON.stringify({ speakers: winSpeakers.speakers, members: winSpeakers.members }));
}

// ── C 自动编排计划 ────────────────────────────────────────────────────────
{
  const { p, a1, b1 } = makeFixture();
  const proj = projectTimeline(p);
  const before = p.cameraTrack.nodes.length;
  const auto = buildCoverageAutoPlan(p, proj, { convergeId: 'g1' });
  ok('C1 自动编排：shotPlan 自建 → 编译成功（schema 兼容既有 W9_COVERAGE_PLAN_SCHEMA）',
    auto.ok === true && auto.code === 'ready'
    && auto.plan.schema === 'voxel.w9-coverage-plan/v1'
    && auto.plan.autoPlanSchema === COVERAGE_AUTO_PLAN_SCHEMA,
    JSON.stringify({ ok: auto.ok, code: auto.code, schema: auto.plan?.schema, auto: auto.plan?.autoPlanSchema }));
  const cuts = auto.plan.operations.filter((o) => o.op === 'coverage.cutOnTurn');
  const reactions = auto.plan.operations.filter((o) => o.op === 'coverage.insertReactionShot');
  ok('C2 3 句对白（A/B/A）→ 3 个切点 + 反应候选，切点角色/轨道来自自动绑定',
    cuts.length === 3 && cuts[0].args.at === 1 && cuts[1].args.at === 2 && cuts[2].args.at === 3.6
    && cuts[0].args.role === 'lead' && cuts[0].args.actionId === a1.id && cuts[0].args.lane === 1
    && cuts[1].args.role === 'support' && cuts[1].args.actionId === b1.id && cuts[1].args.lane === 2)
    ;
  ok('C3 反应候选默认需确认且未选中，切点隐式选中且不需确认',
    reactions.length >= 1 && reactions.every((o) => o.requiresConfirmation === true && o.selected === false)
    && cuts.every((o) => o.selected !== false && o.requiresConfirmation !== true),
    JSON.stringify({ reactions: reactions.length }));
  ok('C4 计划只读：编排前后相机节点数不变',
    p.cameraTrack.nodes.length === before, `before=${before} after=${p.cameraTrack.nodes.length}`);
  ok('C5 首次编排无历史覆盖相机 → reconcile 可用但无可下线（retireCount=0）',
    auto.reconcile.eligible === true && auto.reconcile.retireCount === 0
    && auto.plan.summary.retired === 0 && auto.roleBinding.source === 'auto-first-speaker-order',
    JSON.stringify(auto.reconcile));

  // 先真实应用一次，让轨道上出现 3 个 w9cov 切点
  const applied = executeApplyAll(p, auto);
  ok('C6 准备：3 个自动切点已写入', applied === true && cutCams(p).length === 3,
    JSON.stringify(cutTimes(p)));

  const proj2 = projectTimeline(p);
  // 只给部分 shots（调用方显式指定）→ 默认不对账，避免误删其它时段切点
  const partialShots = auto.shotPlan.shots.slice(0, 1);
  const partial = buildCoverageAutoPlan(p, proj2, {
    convergeId: 'g1', roleTracks: { lead: 'A', support: 'B' }, shots: partialShots,
  });
  ok('C7 调用方显式给 shots 时默认不对账（reason=partial-scope-no-explicit-reconcile, retire=0）',
    partial.ok === true && partial.reconcile.eligible === false
    && partial.reconcile.reason === 'partial-scope-no-explicit-reconcile'
    && partial.reconcile.retireCount === 0
    && !partial.plan.operations.some((o) => o.op === COVERAGE_RETIRE_OP),
    JSON.stringify(partial.reconcile));
  ok('C8 部分 shots 场景下仍残留 2 个未被引用的 w9cov 切点只是候选，不生成下线操作',
    collectObsoleteCoverageCameras(p, 'g1', partial.plan.operations).obsolete.length === 2,
    JSON.stringify(collectObsoleteCoverageCameras(p, 'g1', partial.plan.operations).obsolete.map((c) => c.time)));

  const partialReconcile = buildCoverageAutoPlan(p, proj2, {
    convergeId: 'g1', roleTracks: { lead: 'A', support: 'B' }, shots: partialShots, reconcileObsolete: true,
  });
  ok('C9 显式 reconcileObsolete:true 时即使只给部分 shots 也对账（retireCount=2，追加在编译器操作之后）',
    partialReconcile.ok === true && partialReconcile.reconcile.eligible === true
    && partialReconcile.reconcile.retireCount === 2
    && partialReconcile.plan.operations.slice(-2).every((o) => o.op === COVERAGE_RETIRE_OP),
    JSON.stringify(partialReconcile.reconcile));

  const disabled = buildCoverageAutoPlan(p, proj2, { convergeId: 'g1', reconcileObsolete: false });
  ok('C10 完整 shotPlan 但 reconcileObsolete:false → 对账关闭（reason=disabled, retire=0）',
    disabled.ok === true && disabled.reconcile.eligible === false
    && disabled.reconcile.reason === 'disabled' && disabled.reconcile.retireCount === 0,
    JSON.stringify(disabled.reconcile));
}

// 用极简批处理把计划里的“选中操作”写进去（不走会话，仅准备夹具状态）
function executeApplyAll(p, auto) {
  const chosen = auto.plan.operations.filter((o) => o.selected !== false && o.requiresConfirmation !== true);
  return applyPlainBatch(p, chosen);
}
function applyPlainBatch(p, chosen) {
  return applyTimingBatch(p, chosen, {}).ok === true;
}

// ── C-2 无可对账相机时的“不误删” ──────────────────────────────────────────
{
  const { p, a1 } = makeFixture();
  const manual = p.addCameraNode({ type: 'cut', duration: 1 }, 2.1);
  const legacy = p.addCameraNode({ type: 'cut', duration: 1, copyOf: a1.id, lane: 3 }, 2.3);
  legacy.convergeId = 'g1';
  legacy.w9CoverageKey = 'cov:hand-written:L3';
  legacy.w9Coverage = { coverageKind: 'speaker-cut', key: 'cov:hand-written:L3' };
  const retireKeyCam = p.addCameraNode({ type: 'cut', duration: 1, copyOf: a1.id, lane: 4 }, 2.5);
  retireKeyCam.convergeId = 'g1';
  retireKeyCam.w9CoverageKey = 'w9cov:retire:already-retired';
  retireKeyCam.w9Coverage = { coverageKind: 'speaker-cut' };

  ok('C11 isReconcilableCoverageCamera：手工/group/旧式 cov:/retire 键均不可对账',
    isReconcilableCoverageCamera(manual, 'g1') === false
    && isReconcilableCoverageCamera(legacy, 'g1') === false
    && isReconcilableCoverageCamera(retireKeyCam, 'g1') === false
    && isReconcilableCoverageCamera(p.cameraTrack.nodes.find((c) => c.type === 'group'), 'g1') === false);
  ok('C12 isReconcilableCoverageCamera：仅 w9cov: 前缀且 speaker-cut/reaction 可对账',
    isReconcilableCoverageCamera({
      id: 'x', convergeId: 'g1', w9CoverageKey: 'w9cov:speaker-cut:abcd', w9Coverage: { coverageKind: 'speaker-cut' },
    }, 'g1') === true
    && isReconcilableCoverageCamera({
      id: 'y', convergeId: 'g1', w9CoverageKey: 'w9cov:reaction:abcd', w9Coverage: { coverageKind: 'reaction' },
    }, 'g1') === true
    && isReconcilableCoverageCamera({
      id: 'z', convergeId: 'g2', w9CoverageKey: 'w9cov:speaker-cut:abcd', w9Coverage: { coverageKind: 'speaker-cut' },
    }, 'g1') === false);

  const proj = projectTimeline(p);
  const auto = buildCoverageAutoPlan(p, proj, { convergeId: 'g1' });
  const obs = collectObsoleteCoverageCameras(p, 'g1', auto.plan.operations);
  ok('C13 对账只忽略旧式覆盖键相机，不把手工/group 当候选也不当 kept',
    auto.ok === true && auto.reconcile.eligible === true && auto.reconcile.retireCount === 0
    && obs.obsolete.length === 0
    && obs.ignored.length === 2 && obs.ignored.some((c) => c.id === legacy.id) && obs.ignored.some((c) => c.id === retireKeyCam.id),
    JSON.stringify({ reconcile: auto.reconcile, ignored: obs.ignored.map((c) => c.id), obsolete: obs.obsolete.map((c) => c.id) }));

  const applied = applyPlainBatch(p, auto.plan.operations.filter((o) => o.selected !== false && !o.requiresConfirmation));
  ok('C14 自动应用后手工/旧式/retire 键相机与 group 全部保留',
    applied === true && p.cameraTrack.nodes.some((c) => c.id === manual.id)
    && p.cameraTrack.nodes.some((c) => c.id === legacy.id)
    && p.cameraTrack.nodes.some((c) => c.id === retireKeyCam.id)
    && p.cameraTrack.nodes.some((c) => c.type === 'group')
    && cutCams(p).length === 3,
    JSON.stringify(p.cameraTrack.nodes.map((c) => [c.type, c.time])));
}

// ── C-3 无对白 cue ────────────────────────────────────────────────────────
{
  const { p } = makeFixture({ withSubtitles: false });
  const proj = projectTimeline(p);
  const auto = buildCoverageAutoPlan(p, proj, { convergeId: 'g1' });
  ok('C15 无对白 cue → ok:false code=no-dialogue-cues（不是错误，也无操作）',
    auto.ok === false && auto.code === 'no-dialogue-cues' && (auto.plan.operations || []).length === 0,
    JSON.stringify({ ok: auto.ok, code: auto.code }));
  const session = createPlaybackStageSession(p, { defaults: { convergeId: 'g1' } });
  const env = session.planStage('coverage');
  ok('C16 会话 coverage 阶段把 no-dialogue-cues 归为 no-change 而非 blocked',
    env.status === 'no-change' && env.plan.code === 'no-dialogue-cues', JSON.stringify({ status: env.status, code: env.plan.code }));
}

// ── D 阶段会话端到端：自动 coverage → 重投影屏障 → 旧切点对账 ────────────
{
  const { p, sB1 } = makeFixture();
  const session = createPlaybackStageSession(p, { defaults: { convergeId: 'g1' } });

  const plan1 = session.planStage('coverage');
  ok('D1 会话 coverage 阶段自动出计划：ready，roleBinding 随信封返回',
    plan1.status === 'ready' && plan1.schema === 'voxel.playback-stage-plan/v1'
    && plan1.roleBinding?.ok === true && plan1.roleBinding.source === 'auto-first-speaker-order'
    && plan1.reconcile?.eligible === true && plan1.reconcile.retireCount === 0,
    JSON.stringify({ status: plan1.status, binding: plan1.roleBinding?.source, rec: plan1.reconcile }));
  ok('D2 信封携带完整 shotPlan 供下游 schedule 复用',
    Array.isArray(plan1.shotPlan?.shots) && plan1.shotPlan.shots.length === 3,
    JSON.stringify(plan1.shotPlan?.shots?.map((s) => [s.start, s.end, s.speakerRole])));

  const apply1 = session.applyStage('coverage', plan1);
  ok('D3 首次应用写入 3 个自动切点（反应候选未确认不写入），应用后自动重投影',
    apply1.ok === true && apply1.applied === true && apply1.operationCount === 3
    && apply1.reprojected === true && session.revision === 1,
    JSON.stringify({ ok: apply1.ok, code: apply1.code, n: apply1.operationCount, rev: session.revision }));
  const cams1 = cutCams(p);
  ok('D4 相机轨出现 3 个 w9cov:speaker-cut 镜头，时间 [1,2,3.6]，均通过 copyOf 有效性',
    JSON.stringify(cutTimes(p)) === JSON.stringify([1, 2, 3.6])
    && cams1.every((c) => String(c.w9CoverageKey).startsWith('w9cov:speaker-cut:') && c.w9Coverage?.convergeId === 'g1')
    && cams1.every((c) => p.evaluateCopyValidity(c).ok === true),
    JSON.stringify(cutTimes(p)));
  const oldB = cams1.find((c) => Math.abs(c.time - 2) < 1e-6);
  ok('D5 会话状态把自动切点归类为 coverage 所有权',
    session.status().cameraOwnership.filter((item) => item.owner === 'coverage').length === 3,
    JSON.stringify(session.status().cameraOwnership.map((item) => [item.type, item.owner])));

  const staleAttempt = session.applyStage('coverage', plan1);
  ok('D6 应用后投影已变 → 用旧信封再次提交被 STAGE_PLAN_STALE 拦下，不重复写',
    staleAttempt.ok === false && staleAttempt.code === 'STAGE_PLAN_STALE' && cutCams(p).length === 3,
    JSON.stringify({ code: staleAttempt.code }));

  // 重新调度：B 的第二句 2.0 → 2.4（时间线内容改变）
  sB1.time = 2.4;
  const rep = session.reproject();
  ok('D7 修改字幕时间后 reproject 检测到投影变化（revision 推进）',
    rep.changed === true && rep.revision === 2, JSON.stringify(rep.changed));

  const plan2 = session.planStage('coverage');
  const retireOps = plan2.plan.operations.filter((o) => o.op === COVERAGE_RETIRE_OP);
  ok('D8 重排后新计划：仍 3 个切点（1.0/2.4/3.6），旧 B 切点在 2.0 成为过期候选',
    plan2.status === 'ready' && plan2.reconcile.eligible === true
    && plan2.reconcile.retireCount === 1
    && plan2.reconcile.obsoleteCameraIds.length === 1 && plan2.reconcile.obsoleteCameraIds[0] === oldB.id
    && plan2.reconcile.keptCameraIds.length === 2
    && plan2.plan.summary.retired === 1 && retireOps.length === 1,
    JSON.stringify({ rec: plan2.reconcile, retired: plan2.plan.summary.retired }));
  const rop = retireOps[0];
  ok('D9 下线操作声明式且带护栏：risk=safe/selected、args 记录 cameraId+coverageKey+expectedAt±',
    rop.risk === 'safe' && rop.selected === true && rop.args.cameraId === oldB.id
    && rop.args.coverageKey === oldB.w9CoverageKey && rop.args.expectedAt === 2
    && rop.args.convergeId === 'g1' && String(rop.idempotencyKey).startsWith('w9cov:retire:'),
    JSON.stringify(rop));
  ok('D10 下线操作排在编译器操作之后（先 upsert 新切点，再下线旧切点）',
    plan2.plan.operations[plan2.plan.operations.length - 1].op === COVERAGE_RETIRE_OP,
    JSON.stringify(plan2.plan.operations.map((o) => [o.op, o.args?.at])));

  const apply2 = session.applyStage('coverage', plan2);
  ok('D11 第二次应用：3 切点 upsert + 1 retire，共 4 个操作',
    apply2.ok === true && apply2.applied === true && apply2.operationCount === 4,
    JSON.stringify({ ok: apply2.ok, code: apply2.code, n: apply2.operationCount }));
  ok('D12 应用后切点收敛到新时间 [1,2.4,3.6]，旧 2.0 切点已移除',
    JSON.stringify(cutTimes(p)) === JSON.stringify([1, 2.4, 3.6])
    && !p.cameraTrack.nodes.some((c) => c.id === oldB.id)
    && cutCams(p).find((c) => Math.abs(c.time - 2.4) < 1e-6)?.copyOf === oldB.copyOf,
    JSON.stringify(cutTimes(p)));

  const undo = undoTimingBatch(p);
  ok('D13 W9 批次撤销：恢复第二次应用前状态（旧 2.0 切点回来、2.4 切点消失）',
    undo.ok === true && p.cameraTrack.nodes.some((c) => c.id === oldB.id)
    && JSON.stringify(cutTimes(p)) === JSON.stringify([1, 2, 3.6]),
    JSON.stringify(cutTimes(p)));
  const redo = redoTimingBatch(p);
  ok('D14 W9 批次重做：回到第二次应用后状态（旧切点移除、新 2.4 切点回来）',
    redo.ok === true && !p.cameraTrack.nodes.some((c) => c.id === oldB.id)
    && JSON.stringify(cutTimes(p)) === JSON.stringify([1, 2.4, 3.6]),
    JSON.stringify(cutTimes(p)));
}

// ── E coverage.retireCameraShot 执行器错误分支 ────────────────────────────
{
  const { p, a1 } = makeFixture();
  const w9cam = p.addCameraNode({ type: 'cut', duration: 1, copyOf: a1.id, lane: 1 }, 1.0);
  w9cam.convergeId = 'g1';
  w9cam.w9CoverageKey = 'w9cov:speaker-cut:deadbeef';
  w9cam.w9Coverage = { coverageKind: 'speaker-cut', convergeId: 'g1' };
  const handCam = p.addCameraNode({ type: 'cut', duration: 1, copyOf: a1.id, lane: 3 }, 2.0);
  handCam.convergeId = 'g1';
  const legacyCam = p.addCameraNode({ type: 'cut', duration: 1, copyOf: a1.id, lane: 4 }, 3.0);
  legacyCam.convergeId = 'g1';
  legacyCam.w9CoverageKey = 'cov:old-style';

  const r1 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: '' }));
  ok('E1 缺少 cameraId → coverage-retire-camera-id-required', r1.ok === false && r1.code === 'coverage-retire-camera-id-required', JSON.stringify(r1));

  const r2 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: 'no-such-camera' }));
  ok('E2 相机不存在 → coverage-camera-not-found', r2.ok === false && r2.code === 'coverage-camera-not-found', JSON.stringify(r2));

  const r3 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: handCam.id }));
  ok('E3 手工相机（无 w9 键）→ coverage-retire-not-coverage-owned 且节点仍在',
    r3.ok === false && r3.code === 'coverage-retire-not-coverage-owned' && p.cameraTrack.nodes.some((c) => c.id === handCam.id),
    JSON.stringify(r3));

  const r4 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: legacyCam.id }));
  ok('E4 旧式 cov: 键 → coverage-retire-not-coverage-owned', r4.ok === false && r4.code === 'coverage-retire-not-coverage-owned', JSON.stringify(r4));

  const r5 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: w9cam.id, coverageKey: 'w9cov:speaker-cut:other' }));
  ok('E5 coverageKey 不匹配 → coverage-retire-key-mismatch', r5.ok === false && r5.code === 'coverage-retire-key-mismatch', JSON.stringify(r5));

  const r6 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: w9cam.id, convergeId: 'g-other', coverageKey: w9cam.w9CoverageKey }));
  ok('E6 convergeId 不匹配 → coverage-retire-converge-mismatch', r6.ok === false && r6.code === 'coverage-retire-converge-mismatch', JSON.stringify(r6));

  const r7 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: w9cam.id, coverageKey: w9cam.w9CoverageKey, expectedAt: 5.0 }));
  ok('E7 expectedAt 漂移超 0.016s → coverage-retire-time-mismatch', r7.ok === false && r7.code === 'coverage-retire-time-mismatch', JSON.stringify(r7));

  ok('E8 以上拒绝分支均未删除任何相机', p.cameraTrack.nodes.some((c) => c.id === w9cam.id)
    && p.cameraTrack.nodes.some((c) => c.id === handCam.id)
    && p.cameraTrack.nodes.some((c) => c.id === legacyCam.id));

  const r8 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: w9cam.id, coverageKey: w9cam.w9CoverageKey, expectedAt: 1.0 }));
  ok('E9 合法下线：ok/removed=true、before 快照保留、节点移除',
    r8.ok === true && r8.removed === true && r8.changed === true && r8.nodeId === w9cam.id
    && r8.before?.time === 1.0 && r8.before?.w9CoverageKey === w9cam.w9CoverageKey && r8.after === null
    && !p.cameraTrack.nodes.some((c) => c.id === w9cam.id),
    JSON.stringify(r8));
  const r9 = executeTimelineEditOp(p, mkRetireOp(p, { cameraId: w9cam.id }));
  ok('E10 同一相机重复下线 → coverage-camera-not-found（不再二次成功）', r9.ok === false && r9.code === 'coverage-camera-not-found', JSON.stringify(r9));

  const op = buildCoverageRetireOperation({ id: 'camX', time: 1.25, w9CoverageKey: 'w9cov:speaker-cut:abc', copyOf: 'a1', lane: 2 }, 'g1');
  const opAgain = buildCoverageRetireOperation({ id: 'camX', time: 1.25, w9CoverageKey: 'w9cov:speaker-cut:abc', copyOf: 'a1', lane: 2 }, 'g1');
  ok('E11 下线操作幂等键确定性：同 convergeId+相机+键 → 相同键',
    op.idempotencyKey === opAgain.idempotencyKey && op.args.expectedAt === 1.25 && op.args.expectedCopyOf === 'a1' && op.args.lane === 2,
    JSON.stringify(op));
}

// ── F 操作标签 ────────────────────────────────────────────────────────────
{
  const label = operationLabel({
    op: COVERAGE_RETIRE_OP,
    args: { cameraId: 'cam123', expectedAt: 2.0 },
  });
  ok('F1 operationLabel 为 retire 操作生成中文标签（含相机 id 与时间）',
    typeof label === 'string' && label.includes('cam123') && label.includes('2') && label.includes('下线'),
    label);
}

console.log(`PASS P-w12-coverage-auto: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-coverage-auto', passed, failed }));
process.exit(failed ? 1 : 0);