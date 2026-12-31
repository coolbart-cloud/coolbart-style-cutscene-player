/**
 * P-w18-3-dialogue-scope-coverage.mjs
 * WP18-3：coverage 对白作用域、必需角色绑定、多窗合并与按窗退役判据。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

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

const { CutPlayer } = await import(u('js/cut-player.js'));
CutPlayer.prototype._init = function () {};
const { projectTimeline } = await import(u('js/interchange/timeline-projection.mjs'));
const {
  buildCoverageAutoPlan,
  buildCoverageMultiScopeAutoPlan,
  collectObsoleteCoverageCameras,
} = await import(u('js/coverage-auto-orchestration.mjs'));
const { applyTimingBatch } = await import(u('js/timing-batch-transaction.mjs'));

function makeSparseDialogueHost() {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [-3, 0, 0]);
  p.addTrack('B', [3, 0, 0]);

  // 三个与 12–18s 对白窗无关的动作汇流组，验证 coverage 不再被“多组必须选 group”短路。
  const groups = [];
  for (const [id, time] of [['g1', 0], ['g2', 3], ['g3', 6]]) {
    const a = p.addNode('A', { type: 'face', duration: 1 }, time);
    const b = p.addNode('B', { type: 'face', duration: 1 }, time);
    a.convergeId = id;
    b.convergeId = id;
    const cam = p.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 1 }, time);
    cam.convergeId = id;
    groups.push(cam);
  }

  // 车站同构：A 的对白承载动作覆盖 12–18s；B 在该窗没有可绑定动作。
  const talk = p.addNode('A', { type: 'talk', duration: 6 }, 12);
  talk.convergeId = null;
  p.addSubtitle(12, 'A', '你终于来了，我等了很久。', 6);
  return { p, talk, groups };
}

function makeTwoScopeHost() {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [-3, 0, 0]);
  p.addTrack('B', [3, 0, 0]);
  const a = p.addNode('A', { type: 'talk', duration: 2 }, 12);
  const b = p.addNode('B', { type: 'talk', duration: 2 }, 20);
  p.addSubtitle(12, 'A', '第一句', 2);
  p.addSubtitle(20, 'B', '第二句', 2);
  return { p, a, b };
}

function groupCount(projection) {
  return Array.isArray(projection?.effective?.groups) ? projection.effective.groups.length : 0;
}

// 1. 显式对白窗优先于多汇流组短路；稀疏 support 不阻塞 lead 切镜。
{
  const { p } = makeSparseDialogueHost();
  const projection = projectTimeline(p);
  const beforeGroups = groupCount(projection);
  const result = buildCoverageAutoPlan(p, projection, {
    start: 12,
    end: 18,
    includeReactions: false,
  });
  const cuts = (result.plan?.operations || []).filter((op) => op.op === 'coverage.cutOnTurn');

  ok('WP18-3/1 多 converge 组 + 显式对白窗不再返回 converge-id-required',
    result.code !== 'converge-id-required'
    && result.plan?.code !== 'converge-id-required',
    JSON.stringify({ code: result.code, planCode: result.plan?.code, blocked: result.plan?.blocked }));

  ok('WP18-3/2 B 窗内无动作时只绑定/解析 lead，仍生成有效 speaker-cut 且 plan.ok=true',
    result.ok === true && result.code === 'ready' && result.plan?.ok === true
    && cuts.length === 1
    && cuts[0].args.trackId === 'A'
    && cuts[0].args.copyOf === p.tracks[0].nodes.find((n) => Math.abs(n.time - 12) < 1e-6)?.id,
    JSON.stringify({ code: result.code, blocked: result.plan?.blocked, cuts: cuts.map((op) => op.args) }));

  const applied = applyTimingBatch(p, result.plan.operations, { batchKey: 'wp18-3-single-scope' });
  const afterProjection = projectTimeline(p);
  const coverageCams = p.cameraTrack.nodes.filter((cam) => String(cam.w9CoverageKey || '').startsWith('w9cov:'));

  ok('WP18-3/3 coverage 写入只新增 w9cov 相机且 copyOf 有效，不伪造/改变 group 数量',
    applied.ok === true
    && coverageCams.length === 1
    && coverageCams[0].copyOf === cuts[0].args.copyOf
    && coverageCams[0].w9CoverageScopeId?.startsWith('dlg-explicit:')
    && groupCount(afterProjection) === beforeGroups,
    JSON.stringify({ applied, coverageCams: coverageCams.map((c) => [c.id, c.copyOf, c.w9CoverageScopeId]), beforeGroups, afterGroups: groupCount(afterProjection) }));
}

// 2. 多说话人缺必需 support 映射仍显式阻塞，不能因“必需角色收窄”放水。
{
  const { p } = makeTwoScopeHost();
  const projection = projectTimeline(p);
  const result = buildCoverageAutoPlan(p, projection, {
    start: 12,
    end: 22,
    roleTracks: { lead: 'A' },
    speakerMap: { global: { A: 'lead', B: 'support' } },
    includeReactions: false,
  });
  ok('WP18-3/4 多说话人显式缺少 support 轨道仍返回 role-track-unresolved',
    result.ok === false
    && result.plan?.ok === false
    && (result.plan?.blocked || []).some((item) => item.code === 'role-track-unresolved' && item.role === 'support'),
    JSON.stringify({ code: result.code, blocked: result.plan?.blocked }));
}

// 3. 多对白窗自动合并：两个分离 cue 窗各产切镜，同一批次写入，幂等重跑不增生。
{
  const { p } = makeTwoScopeHost();
  const projection = projectTimeline(p);
  const beforeGroups = groupCount(projection);
  const multi = buildCoverageMultiScopeAutoPlan(p, projection, { includeReactions: false });
  const cuts = (multi.plan?.operations || []).filter((op) => op.op === 'coverage.cutOnTurn');

  ok('WP18-3/5 分离对白被解析为两个 scope 且合并计划产出 A/B 两个切镜',
    multi.multiScope === true
    && multi.coverageScopes?.length === 2
    && multi.plan?.ok === true
    && cuts.length === 2
    && cuts.map((op) => op.args.trackId).join(',') === 'A,B'
    && cuts.every((op) => String(op.args.coverageScopeId || '').startsWith('dlg:')),
    JSON.stringify({ scopes: multi.coverageScopes, cuts: cuts.map((op) => [op.args.at, op.args.trackId, op.args.coverageScopeId]) }));

  const applied = applyTimingBatch(p, multi.plan.operations, { batchKey: 'wp18-3-multi-scope' });
  const camsAfterFirst = p.cameraTrack.nodes.filter((cam) => String(cam.w9CoverageKey || '').startsWith('w9cov:')).length;

  const second = buildCoverageMultiScopeAutoPlan(p, projectTimeline(p), { includeReactions: false });
  ok('WP18-3/6 多窗操作可在同一 W9 批次提交且 group 数量不变',
    applied.ok === true && camsAfterFirst === 2
    && groupCount(projectTimeline(p)) === beforeGroups,
    JSON.stringify({ applied, camsAfterFirst, beforeGroups }));

  // 已存在事件会生成 skip；即使重新 compile，也不应新增相机。这里直接重放同批幂等键。
  const replay = applyTimingBatch(p, multi.plan.operations, { batchKey: 'wp18-3-multi-scope-replay' });
  const camsAfterReplay = p.cameraTrack.nodes.filter((cam) => String(cam.w9CoverageKey || '').startsWith('w9cov:')).length;
  ok('WP18-3/7 同幂等操作重放不增生 coverage 相机',
    replay.ok === true && camsAfterReplay === 2,
    JSON.stringify({ replay, camsAfterReplay }));
}

// 4. 过期 w9cov 镜头按 scope/时间窗隔离，不跨对白窗退役。
{
  const oldA = {
    id: 'old-a',
    time: 13,
    duration: 1,
    w9CoverageKey: 'w9cov:speaker-cut:old-a',
    w9CoverageScopeId: 'scope-a',
    w9Coverage: { coverageKind: 'speaker-cut', scopeId: 'scope-a' },
  };
  const oldB = {
    id: 'old-b',
    time: 21,
    duration: 1,
    w9CoverageKey: 'w9cov:speaker-cut:old-b',
    w9CoverageScopeId: 'scope-b',
    w9Coverage: { coverageKind: 'speaker-cut', scopeId: 'scope-b' },
  };
  const host = { cameraTrack: { nodes: [oldA, oldB] } };
  const { obsolete } = collectObsoleteCoverageCameras(host, null, [], {
    window: { start: 12, end: 18 },
    scopeId: 'scope-a',
  });
  ok('WP18-3/8 退役对账只选择本 scope 旧镜头，其他对白窗 w9cov 不动',
    obsolete.length === 1 && obsolete[0].id === 'old-a',
    JSON.stringify(obsolete.map((cam) => cam.id)));
}

// 5. 相邻双说话人合并为同一对白窗时，每个角色只按自己的镜头起点绑定动作。
{
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [-3, 0, 0]);
  p.addTrack('B', [3, 0, 0]);
  const wa = p.addNode('A', { type: 'walk', duration: 1.5 }, 6.2);
  const wb = p.addNode('B', { type: 'walk', duration: 1.5 }, 6.2);
  wa.convergeId = 'g-620-AB';
  wb.convergeId = 'g-620-AB';
  const cam = p.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 6.2);
  cam.convergeId = 'g-620-AB';
  p.addNode('A', { type: 'talk', duration: 2 }, 11);
  p.addNode('B', { type: 'talk', duration: 2 }, 13);
  p.addSubtitle(11, 'A', '信送到了。', 2);
  p.addSubtitle(13, 'B', '辛苦你了。', 2);
  const multi = buildCoverageMultiScopeAutoPlan(p, projectTimeline(p), { includeReactions: false });
  const cuts = (multi.plan?.operations || []).filter((op) => op.op === 'coverage.cutOnTurn');
  ok('WP18-3/9 相邻双说话人合并窗不再把另一角色在错位时刻误报 action-at-turn-unresolved',
    multi.ok === true && multi.plan?.ok === true
      && !(multi.plan?.blocked || []).some((item) => item.code === 'action-at-turn-unresolved'),
    JSON.stringify({ code: multi.code, blocked: multi.plan?.blocked, summary: multi.plan?.summary }));
  ok('WP18-3/10 双人同窗分别按各自镜头起点产出 A@11 / B@13 两个 OTS_CLOSE 切镜',
    cuts.length === 2
      && cuts.some((op) => op.args.trackId === 'A' && Math.abs(op.args.at - 11) < 1e-6 && op.args.shotType === 'OTS_CLOSE')
      && cuts.some((op) => op.args.trackId === 'B' && Math.abs(op.args.at - 13) < 1e-6 && op.args.shotType === 'OTS_CLOSE'),
    JSON.stringify(cuts.map((op) => [op.args.at, op.args.trackId, op.args.shotType])));

  const applied = applyTimingBatch(p, multi.plan.operations, { batchKey: 'wp18-3-merged-two-speakers' });
  const covCams = p.cameraTrack.nodes.filter((n) => n && n.w9CoverageKey);
  const macro = p.buildMacro();
  const filtered = p._filterInvalidCopies(macro);
  ok('WP18-3/11 双人同窗 coverage 切镜不被判为汇流副本失效，播放前过滤仍保留 2 个切镜',
    applied.ok === true && covCams.length === 2
      && covCams.every((cam) => p.evaluateCopyValidity(cam).ok === true)
      && covCams.every((cam) => filtered.camera.some((entry) => entry.nodeId === cam.id)),
    JSON.stringify({
      applied: applied.ok,
      covIds: covCams.map((cam) => cam.id),
      validity: covCams.map((cam) => p.evaluateCopyValidity(cam)),
      kept: (filtered.camera || []).map((entry) => entry.nodeId).filter(Boolean),
    }));

  const playbackActions = covCams.map((cam) => ({
    copyOf: cam.copyOf,
    lane: cam.lane,
    nodeId: cam.id,
  }));
  ok('WP18-3/12 coverage 切镜进入执行层后仅凭 nodeId/copyOf/lane 仍判有效（不会在 11s 播放时静默跳过）',
    playbackActions.length === 2
      && playbackActions.every((action) => p.evaluateCopyValidity(action).ok === true)
      && p.evaluateCopyValidity({ copyOf: covCams[0].copyOf }).ok === false,
    JSON.stringify({
      playbackActions,
      view: playbackActions.map((action) => p.evaluateCopyValidity(action)),
      bare: p.evaluateCopyValidity({ copyOf: covCams[0].copyOf }),
    }));
}

console.log(`PASS P-w18-3-dialogue-scope-coverage: ${passed}/${passed + failed}`);
if (failed) {
  console.error(`FAIL P-w18-3-dialogue-scope-coverage: ${failed} failed`);
  process.exit(1);
}
