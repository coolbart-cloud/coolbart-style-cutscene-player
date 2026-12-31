#!/usr/bin/env node
/**
 * P-w18-1-schedule-stopgap.mjs — WP18-1 调度止血与走位占用真校验。
 *
 * 背景（WP17 真实浏览器 E2E 缺陷 P2）：
 *   时序 ripple 后，W9 选组续跑调度时按成员顺序自动插入 walk，与 mover 自身
 *   已随组平移的 nod 动作重叠；旧逻辑对 ripple 闭包节点一律豁免占用检查，且
 *   postShift 复核拿“已平移走位窗”比“未平移闭包动作”，坐标不一致。
 *
 * 本判据锁定四条合同：
 *   A. 闭包内“非走位”动作与 mover 自身走位窗重叠 → blocked/mover-window-overlap，
 *      且冲突带 closureBound 标记；整体同 delta 平移不能消除该重叠。
 *   B. 旧 walk 迁移节点与新规划走位窗重叠属于迁移/替换，不误判为 mover-window-overlap。
 *   C. 宏应用桥接器自动流水线默认不按成员顺序猜 mover：schedule 跳过且原因明确，
 *      已写入的 coverage 不被回滚（skipped 不是失败）。
 *   D. 显式 moverId/targetId 与显式 autoMoverFromMemberOrder:true 不受默认关闭影响。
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
const headlessModule = await import(
  pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href
);
const bridgeModule = await import(
  pathToFileURL(path.join(ROOT, 'js/macro-apply-stage-bridge.mjs')).href
);

const { buildConvergenceSchedule } = scheduleModule;
const { projectTimeline } = projectionModule;
const { createHeadlessCutPlayer } = headlessModule;
const { createMacroApplyStageBridge } = bridgeModule;

let passed = 0;
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log('  ok  ' + name);
  } else {
    failed++;
    console.log('  ✗ ' + name + (detail ? ` — ${detail}` : ''));
  }
}

function macroWithOwnGestureOverlap() {
  return {
    duration: 12,
    characters: [
      {
        id: 'A',
        actions: [
          // 组窗 [4,8]；nod 起点 3.5 与规划走位到达前窗口（约 [1,3.75]）尾部重叠。
          { nodeId: 'nod-a', time: 3.5, type: 'nod', duration: 2, convergeId: 'g1' },
        ],
      },
      {
        id: 'B',
        actions: [
          { nodeId: 'reaction-b', time: 4, type: 'reaction', duration: 4, convergeId: 'g1' },
        ],
      },
    ],
    camera: [
      { time: 4, type: 'group', subjects: 'A,B', duration: 4, convergeId: 'g1' },
      { time: 4, type: 'cut', duration: 4, convergeId: 'g1' },
    ],
    subtitles: [
      { time: 4, duration: 4, speaker: 'B', text: '你好' },
    ],
    dependencies: [],
  };
}

function macroWithMigratedWalk() {
  return {
    duration: 8,
    characters: [
      {
        id: 'A',
        actions: [
          // 旧 keyed walk 是规划器迁移/替换对象；cut=1 且距离很远时应判提前量不足，
          // 而不是 mover-window-overlap。
          { nodeId: 'walk-old', time: 0, type: 'walk', duration: 0.5, convergeId: 'g1' },
          { nodeId: 'face-a', time: 1, type: 'face', duration: 4, convergeId: 'g1' },
        ],
      },
      {
        id: 'B',
        actions: [
          { nodeId: 'reaction-b', time: 1, type: 'reaction', duration: 4, convergeId: 'g1' },
        ],
      },
    ],
    camera: [
      { time: 1, type: 'group', subjects: 'A,B', duration: 4, convergeId: 'g1' },
      { time: 1, type: 'cut', duration: 4, convergeId: 'g1' },
    ],
    subtitles: [{ time: 1.2, duration: 1, speaker: 'A', text: '第一句' }],
    dependencies: [],
  };
}

function buildBridgeHost() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a1 = player.addNode('A', { type: 'bow', duration: 4, convergeId: 'g1' }, 0);
  a1.convergeId = 'g1';
  const b1 = player.addNode('B', { type: 'talk', duration: 4, convergeId: 'g1' }, 0);
  b1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 0);
  g1.convergeId = 'g1';
  player.subtitles = [{ id: 's1', time: 0, duration: 4, speaker: 'B', text: '你好' }];
  return { player, text: player.exportMacroLanguage() };
}

function findStage(result, stage) {
  return (result?.stages || []).find((item) => item.stage === stage) || null;
}

console.log('A. mover 自身非走位动作占用走位窗：同 delta 不可消解，硬阻塞');
{
  const projection = projectTimeline(macroWithOwnGestureOverlap());
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    shotPlan: { ok: true, shots: [{ sourceCueIds: [] }] },
  });
  ok('A1 status=blocked 且 code=mover-window-overlap',
    report.status === 'blocked' && report.code === 'mover-window-overlap',
    `${report.status}/${report.code}`);
  const overlap = (report.conflicts || []).find((c) => c.nodeId === 'nod-a');
  ok('A2 冲突保留 nod-a、scope=approach-walk、closureBound=true',
    Boolean(overlap) && overlap.code === 'walk-window-busy'
    && overlap.scope === 'approach-walk' && overlap.closureBound === true,
    JSON.stringify(overlap));
}

console.log('B. 旧 walk 迁移节点不误伤');
{
  const projection = projectTimeline(macroWithMigratedWalk());
  const report = buildConvergenceSchedule(projection, {
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    shotPlan: { ok: true, shots: [{ sourceCueIds: [] }] },
  });
  ok('B1 远距离提前量不足仍走 no-lead-time（而非 mover-window-overlap）',
    report.code === 'no-lead-time' && report.code !== 'mover-window-overlap',
    `${report.status}/${report.code}`);
  ok('B2 冲突列表不把 walk-old 记为走位窗占用',
    !(report.conflicts || []).some((c) => c.nodeId === 'walk-old' && c.code === 'walk-window-busy'),
    JSON.stringify(report.conflicts));
}

console.log('C. 桥接器自动流水线默认不猜 mover，且不回滚已应用 coverage');
{
  const { player, text } = buildBridgeHost();
  const bridge = createMacroApplyStageBridge(player, { atomic: true });
  const result = bridge.previewPipelineAfterMacroApply(text, {}, { atomic: true });
  const schedule = findStage(result, 'schedule');
  const coverage = findStage(result, 'coverage');
  ok('C1 整链 completed（skipped 不是失败/回滚）',
    result.mode === 'completed',
    JSON.stringify({ mode: result.mode, status: result.statusText }));
  ok('C2 schedule skipped 且原因为 auto-mover-inference-disabled',
    schedule?.mode === 'skipped'
    && schedule?.code === 'schedule-intent-unresolved'
    && (schedule?.decision?.reason === 'auto-mover-inference-disabled'
      || schedule?.decision?.intent?.reason === 'auto-mover-inference-disabled'),
    JSON.stringify(schedule && { mode: schedule.mode, code: schedule.code, reason: schedule.decision?.reason }));
  ok('C3 coverage 已应用且未被 schedule 跳过连带回滚',
    coverage?.mode === 'applied'
    && bridge.stageSnapshot().appliedStages.includes('coverage'),
    JSON.stringify({ coverage: coverage?.mode, applied: bridge.stageSnapshot().appliedStages }));
  ok('C4 状态文案给出可操作的显式选择提示',
    /不按.*成员顺序猜测走位|显式选择移动者/.test(result.statusText || ''),
    result.statusText);
}

console.log('D. 显式走位意图与显式推断开关不受默认关闭影响');
{
  const { player, text } = buildBridgeHost();
  const bridge = createMacroApplyStageBridge(player, { atomic: false });
  bridge.previewPipelineAfterMacroApply(text, {}, { atomic: false });
  // 只发调度意图键：按 WP16-C2 合同从 schedule 续跑，不触发 coverage 作用域重规划闸门。
  const explicit = bridge.resumePipelineWithContext(
    text,
    { moverId: 'B', targetId: 'A' },
  );
  const pendingDecision = explicit.pending?.decision
    || findStage(explicit, 'schedule')?.decision
    || null;
  ok('D1 显式 moverId/targetId 进入调度计划（needs-confirm 或无走位必要）',
    explicit.handled === true
    && (explicit.mode === 'needs-confirm' || explicit.mode === 'completed')
    && pendingDecision?.source === 'explicit-options'
    && pendingDecision?.moverId === 'B' && pendingDecision?.targetId === 'A',
    JSON.stringify({ mode: explicit.mode, decision: pendingDecision && {
      source: pendingDecision.source, moverId: pendingDecision.moverId, targetId: pendingDecision.targetId,
    } }));

  const optInHost = buildBridgeHost();
  const optInBridge = createMacroApplyStageBridge(optInHost.player, {
    atomic: false,
    defaults: { autoMoverFromMemberOrder: true },
  });
  const optIn = optInBridge.previewPipelineAfterMacroApply(
    optInHost.text,
    { convergeId: 'g1' },
    { atomic: false },
  );
  const schedule = findStage(optIn, 'schedule');
  const decision = optIn.pending?.decision || schedule?.decision || null;
  ok('D2 显式 autoMoverFromMemberOrder:true 恢复成员顺序推断',
    decision?.source === 'group-member-order'
    && decision?.moverId === 'A' && decision?.targetId === 'B',
    JSON.stringify({ mode: optIn.mode, source: decision?.source }));
}

console.log(JSON.stringify({ judgment: 'P-w18-1-schedule-stopgap', passed, failed }));
process.exitCode = failed ? 1 : 0;
