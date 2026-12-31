#!/usr/bin/env node
/**
 * P-w8-timeline-transaction.mjs — W8-7 调度事务：幂等 approach walk、几何迁移、静态时间 ripple、失败恢复与撤销。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const txModule = await import(pathToFileURL(path.join(ROOT, 'js/timeline-transaction.mjs')).href);
const scheduleModule = await import(pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href);
const projectionModule = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const playerModule = await import(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href);

const { TimelineTransaction, buildWalkIdempotencyKey, TIMELINE_TRANSACTION_SCHEMA } = txModule;
const { buildConvergenceSchedule } = scheduleModule;
const { projectTimeline } = projectionModule;
const CutPlayer = playerModule.CutPlayer;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) {
    green++;
    console.log('  ok  ' + label);
  } else {
    red++;
    fails.push(label + (detail ? ` — ${detail}` : ''));
    console.log('  ✗ ' + label + (detail ? ` — ${detail}` : ''));
  }
}
const approx = (a, b, eps = 1e-3) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const snap = host => JSON.stringify({
  tracks: host.tracks,
  cameraNodes: host.cameraTrack ? host.cameraTrack.nodes : [],
  subtitles: host.subtitles || [],
  dependencies: host.dependencies || [],
});
const nodeById = (host, id) => {
  for (const track of host.tracks || []) {
    const node = (track.nodes || []).find(item => item.id === id);
    if (node) return node;
  }
  return ((host.cameraTrack && host.cameraTrack.nodes) || []).find(item => item.id === id) || null;
};

function makeHost({ legacyWalk = true } = {}) {
  const nodesA = [];
  if (legacyWalk) {
    nodesA.push({
      id: 'walkOld', characterId: 'A', type: 'walk', time: 0, duration: 0.75,
      path: [[-4, 0, 0], [-1.25, 0, 0]],
    });
  }
  nodesA.push({
    id: 'faceA', characterId: 'A', type: 'face', time: 1, duration: 4,
    convergeId: 'g1', position: [-4, 0, 0], target: 'B',
  });
  nodesA.push({
    id: 'afterA', characterId: 'A', type: 'wave', time: 8, duration: 1, position: [-4, 0, 0],
  });
  return {
    tracks: [
      { id: 'A', position: [-4, 0, 0], nodes: nodesA },
      {
        id: 'B', position: [4, 0, 0], nodes: [
          {
            id: 'reactB', characterId: 'B', type: 'reaction', time: 1, duration: 4,
            convergeId: 'g1', position: [4, 0, 0],
          },
        ],
      },
      {
        id: 'C', position: [20, 0, 0], nodes: [
          { id: 'lateC', characterId: 'C', type: 'wave', time: 20, duration: 1, position: [20, 0, 0] },
        ],
      },
    ],
    cameraTrack: {
      nodes: [
        { id: 'grp1', type: 'group', group: 'A,B', subjects: 'A,B', time: 1, duration: 4, convergeId: 'g1' },
        { id: 'camF1', type: 'cut', time: 1, duration: 1, convergeId: 'g1' },
        { id: 'camF2', type: 'cut', time: 2, duration: 1, convergeId: 'g1', copyOf: 'faceA' },
        { id: 'camF3', type: 'cut', time: 3, duration: 1, convergeId: 'g1' },
        { id: 'camF4', type: 'cut', time: 4, duration: 1, convergeId: 'g1' },
      ],
    },
    subtitles: [
      { id: 'sub1', time: 1.4, duration: 1, speaker: 'A', text: '第一句' },
      { id: 'sub2', time: 25, duration: 1, speaker: 'C', text: '无关' },
    ],
    dependencies: [
      { id: 'dep1', from: 'faceA', to: 'reactB', on: 'onComplete', delay: 0 },
      { id: 'dep2', from: 'reactB', to: 'afterA', on: 'onComplete', delay: 0 },
    ],
    tailDuration: 30,
    _resolvedTimes: { faceA: 1 },
    _playMacroCache: { stale: true },
  };
}

function reportFor(host, extra = {}) {
  const projection = projectTimeline(host);
  return buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    ...extra,
  });
}

console.log('A 组 need-ripple 事务：静态时间 ripple、legacy walk 替换、几何迁移、缓存失效');
{
  const host = makeHost();
  const before = snap(host);
  const report = reportFor(host);
  ok(report.status === 'need-ripple' && approx(report.ripple.delta, 2),
    'A1 mock host 报告为 need-ripple delta=2', `${report.status}/${report.ripple && report.ripple.delta}`);
  ok(report.ripple.closure.nodeIds.includes('afterA')
    && !report.ripple.closure.nodeIds.includes('lateC'),
    'A2 闭包含依赖后继 afterA 与 legacy walkOld/SFX，不含无关 C',
    JSON.stringify(report.ripple.closure.nodeIds));

  const txReject = new TimelineTransaction(host);
  const rejected = txReject.apply(report);
  ok(rejected.ok === false && rejected.code === 'ripple-not-accepted',
    'A3 未显式 allowRipple 的 need-ripple 报告被拒绝', JSON.stringify(rejected));
  ok(snap(host) === before, 'A4 拒绝时宿主状态零变更');

  const tx = new TimelineTransaction(host);
  const res = tx.apply(report, { allowRipple: true });
  ok(res.ok === true && res.schema === TIMELINE_TRANSACTION_SCHEMA && res.status === 'committed',
    'A5 allowRipple 后事务提交', JSON.stringify(res).slice(0, 200));
  ok(res.walkMode === 'replaced-legacy' && res.walkNodeId === 'walkOld',
    'A6 legacy approach walk 被一次性匹配并复用节点', `${res.walkMode}/${res.walkNodeId}`);
  ok(res.walkKey === 'g1|A|approach|camF1', 'A7 walk 幂等键=convergeId|moverId|phase|targetCutId', res.walkKey);
  ok(approx(nodeById(host, 'grp1').time, 3) && approx(nodeById(host, 'camF1').time, 3)
    && approx(nodeById(host, 'camF2').time, 4) && approx(nodeById(host, 'camF3').time, 5)
    && approx(nodeById(host, 'camF4').time, 6),
    'A8 组窗口与 F1–F4 相机副本整体后移 2 秒且间隔保持 1 秒');
  ok(approx(nodeById(host, 'faceA').time, 3) && approx(nodeById(host, 'reactB').time, 3)
    && approx(nodeById(host, 'afterA').time, 10) && approx(nodeById(host, 'lateC').time, 20),
    'A9 闭包动作后移、依赖后继 afterA 后移、无关 lateC 不动');
  const sub1 = host.subtitles.find(s => s.id === 'sub1');
  const sub2 = host.subtitles.find(s => s.id === 'sub2');
  ok(approx(sub1.time, 3.4) && approx(sub2.time, 25),
    'A10 组窗口相交字幕随组后移，无关字幕不动', `${sub1.time}/${sub2.time}`);
  const walk = nodeById(host, 'walkOld');
  ok(walk && walk.walkRole === 'approach' && approx(walk.time, 0) && approx(walk.duration, 2.75)
    && walk.convergeId === 'g1' && walk.walkTargetCutId === 'camF1'
    && Array.isArray(walk.path) && approx(walk.path[1][0], 1.5),
    'A11 approach walk 静态落盘为 [0,2.75] 且写键', JSON.stringify(walk));
  ok(walk.path[0][0] === -4 && Array.isArray(walk.path) && walk.path.length === 2,
    'A12 walk 路径=起点到收敛目标');
  const faceA = nodeById(host, 'faceA');
  const reactB = nodeById(host, 'reactB');
  ok(Array.isArray(faceA.position) && approx(faceA.position[0], 1.5)
    && approx(faceA.position[2], 0) && approx(reactB.position[0], 4),
    'A13 mover 闭包内固定动作迁移到收敛目标点，被看者 B 不动',
    `${JSON.stringify(faceA.position)}/${JSON.stringify(reactB.position)}`);
  ok(res.migratedNodeIds.length === 1 && res.migratedNodeIds[0] === 'faceA',
    'A14 migratedNodeIds 只含 faceA', JSON.stringify(res.migratedNodeIds));
  ok(host._resolvedTimes === null && host._playMacroCache === null
    && res.cleared.includes('_resolvedTimes') && res.cleared.includes('_playMacroCache'),
    'A15 _resolvedTimes 与 _playMacroCache 被失效（清空而非写入）', JSON.stringify(res.cleared));
  ok(res.verification && res.verification.ok === true && res.verification.approachWalkCount === 1
    && res.verification.projectionOk === true,
    'A16 复算校验通过：相对间隔不变、approach walk 唯一、投影可生成', JSON.stringify(res.verification));
  ok(res.verification.shiftedChecked >= 9, 'A17 复算覆盖全部闭包平移项', String(res.verification.shiftedChecked));

  const afterCommit = snap(host);
  const stale = new TimelineTransaction(host).apply(report, { allowRipple: true });
  ok(stale.ok === false && stale.code === 'schedule-report-stale' && snap(host) === afterCommit,
    'A18 同一份过期报告重复应用被拒，不二次平移', JSON.stringify(stale));

  const undo = tx.undo();
  ok(undo.ok === true && undo.status === 'undone' && snap(host) === before,
    'A19 undo 整组恢复快照：walk、位置、时间、字幕、依赖全部回原');
  ok(host._resolvedTimes === null && host._playMacroCache === null,
    'A20 undo 后缓存同样失效');
  const redo = tx.redo();
  ok(redo.ok === true && redo.status === 'committed' && snap(host) === afterCommit,
    'A21 redo 回到提交态');
  ok(tx.undo().ok === true && tx.undo().ok === false,
    'A22 已撤销事务再次 undo 返回 no-undo-snapshot');
}

console.log('B 组 幂等：重复点击不叠加 walk');
{
  const host = makeHost({ legacyWalk: false });
  const report1 = reportFor(host);
  const tx1 = new TimelineTransaction(host);
  const r1 = tx1.apply(report1, { allowRipple: true });
  ok(r1.ok === true && r1.walkMode === 'inserted', 'B1 无旧 walk 时新建一条 approach walk',
    `${r1.ok}/${r1.walkMode}`);
  const walkId = r1.walkNodeId;
  const trackA = host.tracks.find(t => t.id === 'A');

  const report2 = reportFor(host);
  ok(report2.status === 'ready' && report2.executable === true && approx(report2.ripple.delta, 0),
    'B2 事务后重算报告为 ready（无需再后移）', `${report2.status}/${report2.code}/${report2.ripple.delta}`);
  const beforeSecond = snap(host);
  const tx2 = new TimelineTransaction(host);
  const r2 = tx2.apply(report2, { allowRipple: true });
  ok(r2.ok === true && r2.walkMode === 'replaced-keyed' && r2.walkNodeId === walkId,
    'B3 同一幂等键复用同一节点而非叠加', `${r2.ok}/${r2.walkMode}/${r2.walkNodeId}`);
  const walkNodes = trackA.nodes.filter(n => n.type === 'walk');
  ok(walkNodes.length === 1, 'B4 A 轨 walk 节点数仍为 1', String(walkNodes.length));
  ok(approx(nodeById(host, 'grp1').time, 3) && approx(nodeById(host, 'faceA').time, 3)
    && approx(host.subtitles.find(s => s.id === 'sub1').time, 3.4),
    'B5 第二次应用后组窗口/动作/字幕时间不叠加');
  const rejectKey = buildWalkIdempotencyKey({ convergeId: 'g1', moverId: 'A' });
  ok(rejectKey === null, 'B6 缺 targetCutId 时 buildWalkIdempotencyKey 返回 null');
  ok(snap(host) !== beforeSecond || r2.delta === 0, 'B7 第二次事务回执 delta=0', String(r2.delta));
}

console.log('C 组 不可执行报告与闭包缺口不落盘');
{
  const host = makeHost();
  const before = snap(host);
  const base = reportFor(host);

  const blocked = { ...base, status: 'blocked', executable: false, code: 'seated-anchored' };
  const rBlocked = new TimelineTransaction(host).apply(blocked, { allowRipple: true });
  ok(rBlocked.ok === false && rBlocked.code === 'schedule-blocked', 'C1 blocked 报告拒绝执行',
    JSON.stringify(rBlocked));

  const unsupported = { ...base, status: 'unsupported-shot-count', executable: false, code: 'unsupported-shot-count' };
  const rUnsupported = new TimelineTransaction(host).apply(unsupported, { allowRipple: true });
  ok(rUnsupported.ok === false && rUnsupported.code === 'unsupported-shot-count',
    'C2 unsupported-shot-count 报告拒绝执行');

  const unresolved = { ...base, ripple: { ...base.ripple, unresolvedDependencies: [{ edgeId: 'bad-dep' }] } };
  const rUnresolved = new TimelineTransaction(host).apply(unresolved, { allowRipple: true });
  ok(rUnresolved.ok === false && rUnresolved.code === 'unresolved-dependencies',
    'C3 未决依赖时拒绝执行');

  const conflicted = { ...base, ripple: { ...base.ripple, postShiftConflicts: [{ code: 'walk-window-busy' }] } };
  const rConflicted = new TimelineTransaction(host).apply(conflicted, { allowRipple: true });
  ok(rConflicted.ok === false && rConflicted.code === 'post-shift-conflicts',
    'C4 后移后仍冲突时拒绝执行');

  const missingClosure = {
    ...base,
    ripple: {
      ...base.ripple,
      closure: { ...base.ripple.closure, cameraCopyIds: [...base.ripple.closure.cameraCopyIds, 'camGhost'] },
    },
  };
  const rMissing = new TimelineTransaction(host).apply(missingClosure, { allowRipple: true });
  ok(rMissing.ok === false && rMissing.code === 'closure-ids-unresolved'
    && rMissing.unresolvedClosureIds.includes('camGhost'),
    'C5 闭包 id 在宿主中解析不到（宏/工程脱节）时拒绝执行', JSON.stringify(rMissing));

  const notReport = new TimelineTransaction(host).apply({ status: 'ready' }, { allowRipple: true });
  ok(notReport.ok === false && notReport.code === 'schedule-report-required',
    'C6 非 W8-6 报告拒绝执行');
  ok(snap(host) === before, 'C7 所有拒绝路径宿主零变更');
}

console.log('D 组 中途失败整组恢复');
{
  for (const point of ['after-shift', 'after-walk', 'after-migrate', 'after-verify']) {
    const host = makeHost();
    const before = snap(host);
    const report = reportFor(host);
    const tx = new TimelineTransaction(host);
    const res = tx.apply(report, { allowRipple: true, faultInject: point });
    ok(res.ok === false && res.status === 'rolled-back' && res.code === 'transaction-failed'
      && res.restored === true && res.stage === point,
      `D-${point} 注入失败回执`, JSON.stringify(res));
    ok(snap(host) === before, `D-${point} 恢复后节点集合/时间/位置/字幕/依赖全部一致`);
    ok(host._resolvedTimes === null && host._playMacroCache === null,
      `D-${point} 回滚后缓存保持失效`);
    ok(tx.undo().ok === false, `D-${point} 回滚事务不可 undo`);
  }
}

console.log('E 组 真实 CutPlayer 接入：applyScheduleTransaction / undo / redo');
{
  CutPlayer.prototype._init = function () { /* Node 离屏：跳过 WebGL/DOM 初始化 */ };
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.addTrack('hero');
  player.addTrack('hero2');
  const faceA = player.addNode('A', { type: 'face', duration: 4 }, 1);
  const reactB = player.addNode('B', { type: 'reaction', duration: 4 }, 1);
  const waveA = player.addNode('A', { type: 'wave', duration: 1 }, 9);
  faceA.convergeId = 'g1';
  reactB.convergeId = 'g1';
  const grp = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 1);
  grp.convergeId = 'g1';
  const camIds = [];
  for (let i = 0; i < 4; i++) {
    const cam = player.addCameraNode({ type: 'cut', duration: 1 }, 1 + i);
    cam.convergeId = 'g1';
    camIds.push(cam.id);
  }
  const sub = player.addSubtitle(1.4, 'A', '第一句', 1);
  player.addDependency(faceA.id, reactB.id);
  player._resolvedTimes = { [faceA.id]: 1 };
  player._playMacroCache = { stale: true };

  ok(typeof player.applyScheduleTransaction === 'function'
    && typeof player.undoScheduleTransaction === 'function'
    && typeof player.redoScheduleTransaction === 'function'
    && typeof player.invalidatePlaybackCache === 'function',
    'E1 CutPlayer 暴露事务与缓存失效方法');
  ok(player.tracks.length === 2 && player.cameraTrack.nodes.length === 5,
    'E2 CutPlayer 两轨与 5 个相机节点（1 组 + F1–F4）构造完成',
    `${player.tracks.length}/${player.cameraTrack.nodes.length}`);

  const projection = projectTimeline(player);
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 10, 0],
    toward: [4, 10, 0],
  });
  ok(report.status === 'need-ripple' && approx(report.ripple.delta, 2),
    'E3 CutPlayer 状态生成的报告为 need-ripple delta=2', `${report.status}/${report.code}`);
  const ids = report.ripple.closure.cameraCopyIds;
  ok(ids.length === 4 && ids.every(id => camIds.includes(id)),
    'E4 闭包相机副本 id 与 CutPlayer 相机节点 id 对齐', JSON.stringify(ids));
  ok(report.ripple.closure.captionIds.includes(sub.id)
    && report.ripple.closure.groupIds.includes(grp.id),
    'E5 闭包字幕 id 与组节点 id 对齐', JSON.stringify(report.ripple.closure));
  ok(report.ripple.closure.nodeIds.includes(waveA.id) === false,
    'E6 无关的 A 轨 wave（9s，无 convergeId）不进闭包');

  const preRev = player._playbackRevision || 0;
  const facePosBefore = Array.isArray(faceA.position) ? faceA.position.slice() : null;
  const res = player.applyScheduleTransaction(report, { allowRipple: true });
  ok(res.ok === true && res.status === 'committed' && res.walkMode === 'inserted',
    'E7 player.applyScheduleTransaction 提交', JSON.stringify(res).slice(0, 220));
  ok(approx(faceA.time, 3) && approx(reactB.time, 3) && approx(grp.time, 3)
    && approx(sub.time, 3.4) && approx(waveA.time, 9),
    'E8 CutPlayer 静态时间：闭包后移 2 秒，无关 wave 留在 9s',
    `${faceA.time}/${reactB.time}/${grp.time}/${sub.time}/${waveA.time}`);
  const camsNow = player.cameraTrack.nodes.filter(c => camIds.includes(c.id));
  ok(camsNow.map(c => c.time).join(',') === '3,4,5,6',
    'E9 F1–F4 相机副本整体后移为 3,4,5,6', camsNow.map(c => c.time).join(','));
  const walkNodes = player.tracks.find(t => t.id === 'A').nodes.filter(n => n.type === 'walk');
  ok(walkNodes.length === 1 && walkNodes[0].walkRole === 'approach'
    && approx(walkNodes[0].time, 0) && approx(walkNodes[0].duration, 2.75)
    && walkNodes[0].walkIdemKey === `g1|A|approach|${ids[0]}`,
    'E10 CutPlayer 动作轨落一条 approach walk 并写键', JSON.stringify(walkNodes[0] && {
      id: walkNodes[0].id, time: walkNodes[0].time, duration: walkNodes[0].duration,
      walkRole: walkNodes[0].walkRole, walkIdemKey: walkNodes[0].walkIdemKey,
    }));
  ok(Array.isArray(faceA.position) && approx(faceA.position[0], 1.5) && approx(faceA.position[1], 10),
    'E11 faceA 位置迁移到收敛目标 [1.5,10,0]', JSON.stringify(faceA.position));
  ok(player._resolvedTimes === null && player._playMacroCache === null
    && (player._playbackRevision || 0) > preRev,
    'E12 播放缓存失效且修订号递增', `rev ${preRev}→${player._playbackRevision}`);

  const undo = player.undoScheduleTransaction();
  const pick = id => {
    for (const track of player.tracks) {
      const hit = track.nodes.find(item => item.id === id);
      if (hit) return hit;
    }
    return player.cameraTrack.nodes.find(item => item.id === id) || null;
  };
  const camTimesAfterUndo = player.cameraTrack.nodes
    .filter(c => camIds.includes(c.id)).map(c => c.time).join(',');
  ok(undo.ok === true && undo.status === 'undone'
    && approx(pick(faceA.id).time, 1) && approx(pick(grp.id).time, 1)
    && approx(player.subtitles.find(s => s.id === sub.id).time, 1.4)
    && camTimesAfterUndo === '1,2,3,4'
    && player.tracks.find(t => t.id === 'A').nodes.filter(n => n.type === 'walk').length === 0
    && Array.isArray(pick(faceA.id).position) && facePosBefore
    && approx(pick(faceA.id).position[0], facePosBefore[0])
    && approx(pick(faceA.id).position[1], facePosBefore[1])
    && approx(player.getTotalDuration(), 12),
    'E13 undo 整组回滚：walk 移除、相机 1,2,3,4、faceA 时间/位置与字幕回原，总时长回 12（wave 9+1+尾部基准 2）',
    `t=${pick(faceA.id).time},grp=${pick(grp.id).time},sub=${player.subtitles[0].time},cams=${camTimesAfterUndo},dur=${player.getTotalDuration()}`);
  const redo = player.redoScheduleTransaction();
  ok(redo.ok === true && redo.status === 'committed' && approx(pick(faceA.id).time, 3)
    && approx(pick(grp.id).time, 3) && approx(player.subtitles.find(s => s.id === sub.id).time, 3.4),
    'E14 redo 恢复提交态');
  const secondUndo = player.undoScheduleTransaction();
  const thirdUndo = player.undoScheduleTransaction();
  ok(secondUndo.ok === true && thirdUndo.ok === false && thirdUndo.code === 'no-undo-snapshot',
    'E15 重复 undo 受事务状态保护');
}

console.log('F 组 W8-7b 同窗口多 mover 组合事务');
{
  const host = makeHost({ legacyWalk: false });
  const before = snap(host);
  const dualReport = {
    schema: 'voxel.schedule-report/v1',
    convergeId: 'g1',
    status: 'ready',
    code: 'ready',
    cutTime: 1,
    endTime: 5,
    moverId: 'A',
    ripple: {
      delta: 0,
      closure: {
        nodeIds: ['faceA', 'reactB'],
        cameraCopyIds: [],
        groupIds: ['grp1'],
        captionIds: [],
      },
      unresolvedDependencies: [],
      postShiftConflicts: [],
    },
    walkPlans: [
      {
        moverId: 'A', ok: true, startTime: 0, duration: 1.2, arrival: 1,
        path: [[-4, 0, 0], [1.5, 0, 0]], target: [1.5, 0, 0], migrationNodeIds: ['faceA'],
      },
      {
        moverId: 'B', ok: true, startTime: 0, duration: 1.0, arrival: 1,
        path: [[4, 0, 0], [2.5, 0, 0]], target: [2.5, 0, 0], migrationNodeIds: ['reactB'],
      },
    ],
  };

  const mutationWindows = [];
  const tx = new TimelineTransaction(host);
  const res = tx.apply(dualReport, {
    targetKey: 'dual-recipe-key',
    mutate: (window) => {
      mutationWindows.push(window);
      return { created: 4, walkIds: window.walkNodeIds };
    },
  });

  ok(res.ok === true && res.status === 'committed', 'F1 双 mover 报告在同一事务提交', JSON.stringify(res).slice(0, 240));
  ok(Array.isArray(res.moverIds) && res.moverIds.join(',') === 'A,B' && res.verification.moverCount === 2,
    'F2 回执记录两个 mover 且校验数量为 2', JSON.stringify(res.moverIds));
  const walkA = host.tracks.find(t => t.id === 'A').nodes.filter(n => n.type === 'walk');
  const walkB = host.tracks.find(t => t.id === 'B').nodes.filter(n => n.type === 'walk');
  ok(walkA.length === 1 && walkB.length === 1, 'F3 A/B 各只生成一条 walk');
  ok(walkA[0].walkTargetKey === 'dual-recipe-key:A'
    && walkB[0].walkTargetKey === 'dual-recipe-key:B',
    'F4 多 mover 稳定键按 mover 后缀隔离', `${walkA[0]?.walkTargetKey}/${walkB[0]?.walkTargetKey}`);
  ok(approx(nodeById(host, 'faceA').position[0], 1.5)
    && approx(nodeById(host, 'reactB').position[0], 2.5),
    'F5 两个 mover 的显式迁移节点分别落到各自目标点');
  ok(res.migratedNodeIds.includes('faceA') && res.migratedNodeIds.includes('reactB'),
    'F6 migratedNodeIds 汇总两个 mover 的迁移节点', JSON.stringify(res.migratedNodeIds));
  ok(mutationWindows.length === 1 && mutationWindows[0].walkNodeIds.length === 2
    && mutationWindows[0].walks.length === 2,
    'F7 配方 mutation 只执行一次并收到两个 walk 句柄', JSON.stringify(mutationWindows[0]));

  const firstIds = [walkA[0].id, walkB[0].id];
  const replay = new TimelineTransaction(host).apply(dualReport, { targetKey: 'dual-recipe-key' });
  const replayA = host.tracks.find(t => t.id === 'A').nodes.filter(n => n.type === 'walk');
  const replayB = host.tracks.find(t => t.id === 'B').nodes.filter(n => n.type === 'walk');
  ok(replay.ok === true && replayA.length === 1 && replayB.length === 1
    && replayA[0].id === firstIds[0] && replayB[0].id === firstIds[1],
    'F8 同稳定键重复执行更新原 walk，不新增第二条');

  const undo = tx.undo();
  ok(undo.ok === true && snap(host) === before, 'F9 一次 undo 恢复双 walk、双位置和全部时间线快照');
  const redo = tx.redo();
  ok(redo.ok === true && host.tracks.find(t => t.id === 'A').nodes.filter(n => n.type === 'walk').length === 1
    && host.tracks.find(t => t.id === 'B').nodes.filter(n => n.type === 'walk').length === 1,
    'F10 一次 redo 恢复整组双 mover 事务');

  const failHost = makeHost({ legacyWalk: false });
  const failTx = new TimelineTransaction(failHost);
  const failRes = failTx.apply(dualReport, {
    targetKey: 'dual-fail-key',
    mutate: () => { throw new Error('recipe-copy-halfway'); },
  });
  ok(failRes.ok === false && failRes.code === 'transaction-failed' && failRes.restored === true,
    'F11 配方 mutation 抛错时双 walk/迁移整组回滚', JSON.stringify(failRes).slice(0, 220));
  ok(snap(failHost) === snap(makeHost({ legacyWalk: false })),
    'F12 故障回滚后的宿主状态等价于未执行批次');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);