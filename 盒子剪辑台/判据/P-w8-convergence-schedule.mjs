#!/usr/bin/env node
/**
 * P-w8-convergence-schedule.mjs — W8-6 走位提前量与 ripple 闭包只读报告。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const scheduleModule = await import(
  pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href
);
const projectionModule = await import(
  pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href
);

const { buildConvergenceSchedule, SCHEDULE_REPORT_SCHEMA } = scheduleModule;
const { projectTimeline } = projectionModule;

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

function dialogueMacro(cutStart = 1, cutCount = 4) {
  const camera = [
    { time: cutStart, type: 'group', subjects: 'A,B', duration: cutCount, convergeId: 'g1' },
  ];
  for (let i = 0; i < cutCount; i++) {
    camera.push({
      time: cutStart + i,
      type: 'cut',
      duration: 1,
      convergeId: 'g1',
      copyOf: i === 0 ? null : `camera:${i}`,
    });
  }
  return {
    duration: cutStart + cutCount + 2,
    characters: [
      {
        id: 'A',
        actions: [
          { nodeId: 'walk-old', time: 0, type: 'walk', duration: 0.5, convergeId: 'g1' },
          { nodeId: 'face-a', time: cutStart, type: 'face', duration: cutCount, convergeId: 'g1' },
        ],
      },
      {
        id: 'B',
        actions: [
          { nodeId: 'reaction-b', time: cutStart, type: 'reaction', duration: cutCount, convergeId: 'g1' },
        ],
      },
      {
        id: 'C',
        actions: [
          { nodeId: 'unrelated-c', time: cutStart, type: 'wave', duration: 1 },
          { nodeId: 'later-c', time: cutStart + cutCount + 4, type: 'wave', duration: 1 },
        ],
      },
    ],
    camera,
    subtitles: [
      { time: cutStart + 0.2, duration: 1, speaker: 'A', text: '第一句' },
      { time: cutStart + cutCount + 5, duration: 1, speaker: 'C', text: '无关字幕' },
    ],
    dependencies: [],
  };
}

console.log('A 组 提前量不足与 ripple 闭包');
{
  const projection = projectTimeline(dialogueMacro(1, 4));
  projection.dependencies.push({
    id: 'dep-face-reaction',
    sourceNodeId: 'face-a',
    metadata: { toNodeId: 'reaction-b', kind: 'reaction-trigger' },
  });
  projection.dependencies.push({
    id: 'dep-reaction-successor',
    sourceNodeId: 'reaction-b',
    metadata: { toNodeId: 'after-a', kind: 'sequential' },
  });

  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    shotPlan: { ok: true, shots: [{ sourceCueIds: [] }] },
  });

  ok(report.schema === SCHEDULE_REPORT_SCHEMA, 'A1 报告 schema 正确');
  ok(report.status === 'need-ripple' && report.code === 'no-lead-time',
    'A2 cut=1 且需走 5.5 格时判定 no-lead-time', `${report.status}/${report.code}`);
  ok(approx(report.requiredLead, 3.0) && approx(report.ripple.delta, 2.0),
    'A3 提前量=走路2.75+余量0.25，最早 cut=3',
    `${report.requiredLead}/${report.ripple.delta}/${report.ripple.earliestFeasibleCutTime}`);
  ok(approx(report.ripple.earliestFeasibleCutTime, 3), 'A4 earliestFeasibleCutTime=3');

  const closure = report.ripple.closure;
  for (const id of ['face-a', 'reaction-b', 'walk-old', 'after-a']) {
    ok(closure.nodeIds.includes(id), `A5 动作闭包包含 ${id}`, JSON.stringify(closure.nodeIds));
  }
  ok(!closure.nodeIds.includes('unrelated-c') && !closure.nodeIds.includes('later-c'),
    'A6 无关角色动作不进入闭包');
  ok(closure.cameraCopyIds.length === 4, 'A7 F1–F4 相机副本全部进入闭包且不混入组节点',
    JSON.stringify(closure.cameraCopyIds));
  ok(closure.captionIds.length === 1, 'A8 仅组窗口相交字幕进入闭包',
    JSON.stringify(closure.captionIds));
  ok(closure.groupIds.some(id => String(id).includes('g1')), 'A9 组窗口进入闭包');
  ok(closure.dependencyEdgeIds.includes('dep-face-reaction')
    && closure.dependencyEdgeIds.includes('dep-reaction-successor'),
    'A10 依赖边传递闭包包含两级后继');
  ok(report.ripple.postShiftConflicts.length === 0,
    'A11 后移 2 秒后无关 C 动作不再冲突',
    JSON.stringify(report.ripple.postShiftConflicts));
  ok(JSON.stringify(report).length > 0 && !JSON.stringify(report).includes('Function'),
    'A12 报告可 JSON 序列化且不含函数');
}

console.log('B 组 坐姿与切点位移硬阻塞');
{
  const macro = dialogueMacro(4, 4);
  macro.characters[0].actions = [
    { nodeId: 'sit-a', time: 4, type: 'sit', duration: 4, convergeId: 'g1' },
  ];
  const projection = projectTimeline(macro);
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-2, 0, 0],
    toward: [2, 0, 0],
  });
  ok(report.status === 'blocked' && report.code === 'seated-anchored',
    'B1 组内坐姿锚定不能靠整体后移自动解决', `${report.status}/${report.code}`);
  ok(report.conflicts.some(c => c.nodeId === 'sit-a' && c.code === 'seated-anchored'),
    'B2 冲突保留节点 id 与原因');
}

console.log('C 组 未映射镜头容量与未决依赖');
{
  const projection = projectTimeline(dialogueMacro(4, 4));
  const unsupported = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    from: [-2, 0, 0],
    toward: [2, 0, 0],
    shotPlan: { ok: false, code: 'unsupported-shot-count', required: 9, templateLanes: 4 },
  });
  ok(unsupported.status === 'unsupported-shot-count'
    && unsupported.code === 'unsupported-shot-count',
    'C1 ShotPlan 超容量时不给出可执行开机时间');
  ok(unsupported.ripple.closure.cameraCopyIds.length >= 4,
    'C2 即使不可调度仍返回只读影响闭包');

  projection.dependencies.push({ id: 'bad-dep', sourceNodeId: 'face-a' });
  const unresolved = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    from: [-2, 0, 0],
    toward: [2, 0, 0],
  });
  ok(unresolved.status === 'blocked' && unresolved.code === 'unresolved-dependencies',
    'C3 依赖端点不明进入 unresolvedDependencies，不自动后移',
    `${unresolved.status}/${unresolved.code}`);
  ok(unresolved.ripple.unresolvedDependencies.some(d => d.edgeId === 'bad-dep'),
    'C4 未决依赖保留 edge id');
}

console.log('D 组 可行窗口与旧规划器复用证据');
{
  const macro = dialogueMacro(4, 4);
  macro.characters.find(c => c.id === 'C').actions = [
    { nodeId: 'later-c', time: 12, type: 'wave', duration: 1 },
  ];
  const projection = projectTimeline(macro);
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-2, 0, 0],
    toward: [2, 0, 0],
    positions: { A: [-2, 0, 0], B: [2, 0, 0] },
    nodesByTrack: { A: [], B: [] },
    isMoveType: type => /walk|run|move/i.test(String(type)),
  });
  ok(report.status === 'ready' && report.executable === true && report.code === 'ready',
    'D1 提前量和窗口均空闲时 ready', `${report.status}/${report.code}`);
  ok(approx(report.walkWindow.start, 3.0) && approx(report.arrival, 3.75),
    'D2 单侧收敛 walk 窗口为 [3,3.75]', JSON.stringify(report.walkWindow));
  ok(Array.isArray(report.walkPlan.target) && approx(report.walkPlan.target[0], -0.5),
    'D3 目标间距 2.5，A 从 -2 走向 -0.5', JSON.stringify(report.walkPlan.target));
  ok(report.legacyPlan && report.legacyPlan.ok === true
    && report.legacyPlan.mode === 'single',
    'D4 复用 ots-timeline-blocking 单侧规划并保留只读证据',
    JSON.stringify(report.legacyPlan && report.legacyPlan.reason));
}

console.log('G 组 W8-7b 双侧对称走位共享同一 ripple 闭包');
{
  const macro = dialogueMacro(1, 4);
  macro.characters.find(c => c.id === 'C').actions = [
    { nodeId: 'later-c', time: 12, type: 'wave', duration: 1 },
  ];
  const projection = projectTimeline(macro);
  const nodesByTrack = {
    A: [{ id: 'face-a', time: 1, duration: 4, type: 'face', position: [-4, 0, 0] }],
    B: [{ id: 'reaction-b', time: 1, duration: 4, type: 'reaction', position: [4, 0, 0] }],
  };
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    positions: { A: [-4, 0, 0], B: [4, 0, 0] },
    nodesByTrack,
    isMoveType: type => /walk|run|move/i.test(String(type)),
    singleMover: false,
  });

  ok(report.status === 'need-ripple' && approx(report.ripple.delta, 0.625),
    'G1 双侧各承担一半接近距离，公共 ripple 按较慢一侧提前量计算',
    `${report.status}/${report.ripple?.delta}`);
  ok(Array.isArray(report.walkPlans) && report.walkPlans.length === 2
    && report.walkPlans.map(p => p.moverId).join(',') === 'A,B',
    'G2 报告输出 A/B 两个 walkPlan', JSON.stringify(report.walkPlans?.map(p => p.moverId)));
  ok(approx(report.walkPlans[0].target[0], -1.25)
    && approx(report.walkPlans[1].target[0], 1.25),
    'G3 双侧按目标间距 2.5 对称收敛到中点两侧',
    JSON.stringify(report.walkPlans?.map(p => p.target)));
  ok(report.walkPlans[0].migrationNodeIds.includes('face-a')
    && report.walkPlans[1].migrationNodeIds.includes('reaction-b'),
    'G4 两个 mover 分别携带自己的迁移节点',
    JSON.stringify(report.walkPlans?.map(p => p.migrationNodeIds)));
  ok(report.ripple.postShiftConflicts.length === 0
    && report.ripple.unresolvedDependencies.length === 0,
    'G5 移位后旧规划器克隆时间线复核无冲突',
    JSON.stringify(report.ripple.postShiftConflicts));
  ok(report.legacyPlan?.ok === true && report.legacyPlan.reason === 'converge'
    && report.legacyPlan.walks.length === 2,
    'G6 ripple 后旧双侧规划器给出两条 walk 作为几何/迁移复核',
    JSON.stringify({ ok: report.legacyPlan?.ok, reason: report.legacyPlan?.reason }));
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
