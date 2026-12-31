#!/usr/bin/env node
/**
 * P-w16-0-stage-decision-matrix.mjs — WP16-0 阶段决策矩阵夹具与只读阶段快照。
 *
 * 验证的是“证据维度 → 每阶段决策”的矩阵，而不是单个故事样例：
 * 1. 作用域维度：多组未选 → coverage/schedule missing-input，带 availableConvergeIds 与结构化 reason；
 * 2. 覆盖证据维度：单说话人 + 唯一未发言成员 → group-member-complement；
 * 3. 调度意图维度：组内成员顺序推断 / 显式 moverId+targetId / 禁用自动推断 / 距离已足够无需走位；
 * 4. 无对白字幕：coverage not-applicable（no-dialogue-cues），schedule 仍按显式作用域解析；
 * 5. 桥接器 stageSnapshot() 只读、字段稳定：上下文只暴露白名单键、组与成员可读、跳过阶段也带 decision；
 * 6. 浏览器验收与 W9 面板共用同一份快照（status() 暴露 lastRun/appliedStages/maxStageIndexApplied）。
 */
import assert from 'node:assert/strict';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  createMacroApplyStageBridge,
  STAGE_DECISION_SNAPSHOT_SCHEMA,
} from '../js/macro-apply-stage-bridge.mjs?v=202612292140';
import { STAGE_CONTEXT_SNAPSHOT_KEYS } from '../js/stage-context-keys.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function buildHost(hostOptions = {}) {
  const { multiGroup = true, positions = [[-3, 0, 0], [3, 0, 0]], noSubtitles = false } = hostOptions;
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', positions[0]);
  player.addTrack('B', positions[1]);
  const a1 = player.addNode('A', { type: 'bow', duration: 4, convergeId: 'g1' }, 0);
  a1.convergeId = 'g1';
  const b1 = player.addNode('B', { type: 'talk', duration: 4, convergeId: 'g1' }, 0);
  b1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 0);
  g1.convergeId = 'g1';
  if (multiGroup) {
    const g2 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 3 }, 8);
    g2.convergeId = 'g2';
  }
  player.subtitles = noSubtitles ? [] : [
    { id: 's1', time: 0, duration: 4, speaker: 'B', text: '你好' },
    { id: 's2', time: 8, duration: 3, speaker: 'A', text: '再见' },
  ];
  return { player, text: player.exportMacroLanguage() };
}

// 矩阵：每行仅声明证据维度 + 期望的每阶段决策（不写死角色名/故事）。
const STAGE_DECISION_MATRIX = [
  {
    id: 'M1',
    dimension: 'scope:multi-group-unselected',
    // WP18-3：本矩阵行专门验证“手动机位组”歧义短路；播放态对白多窗由 P-w18-3 覆盖。
    stageOptions: { autoDialogueScopes: false },
    hostOptions: {},
    expect: {
      overallMode: 'completed',
      coverage: { mode: 'skipped', code: 'converge-id-required', disposition: 'missing-input', reason: 'multiple-converge-groups' },
      schedule: { mode: 'skipped', code: 'schedule-intent-unresolved', disposition: 'missing-input', reason: 'converge-id-required' },
    },
  },
  {
    id: 'M2',
    dimension: 'coverage:group-member-complement + schedule:group-member-order',
    // WP18-1：桥接器自动流水线默认不按成员顺序猜走位；本行专门验证“显式允许推断”时的决策机制。
    stageOptions: { convergeId: 'g1', autoMoverFromMemberOrder: true },
    hostOptions: {},
    expect: {
      overallMode: 'needs-confirm',
      coverage: { mode: 'applied', disposition: 'ready', roleSource: 'group-member-complement', lead: 'B', support: 'A' },
      schedule: { mode: 'needs-confirm', source: 'group-member-order', moverId: 'A', targetId: 'B', noWalkNeeded: false, warningCode: 'schedule-mover-inferred-from-member-order' },
    },
  },
  {
    id: 'M3',
    dimension: 'schedule:explicit-mover-target',
    stageOptions: { convergeId: 'g1', moverId: 'B', targetId: 'A' },
    hostOptions: {},
    expect: {
      overallMode: 'needs-confirm',
      schedule: { mode: 'needs-confirm', source: 'explicit-options', moverId: 'B', targetId: 'A', noWalkNeeded: false },
    },
  },
  {
    id: 'M4',
    dimension: 'schedule:auto-inference-disabled',
    stageOptions: { convergeId: 'g1', autoMoverFromMemberOrder: false },
    hostOptions: {},
    expect: {
      overallMode: 'completed',
      coverage: { mode: 'applied', disposition: 'ready', roleSource: 'group-member-complement' },
      schedule: { mode: 'skipped', code: 'schedule-intent-unresolved', disposition: 'missing-input', reason: 'auto-mover-inference-disabled' },
    },
  },
  {
    id: 'M5',
    dimension: 'schedule:no-walk-needed',
    stageOptions: { convergeId: 'g1', autoMoverFromMemberOrder: true },
    hostOptions: { positions: [[-1, 0, 0], [1, 0, 0]] },
    expect: {
      overallMode: 'completed',
      schedule: { mode: 'no-change', code: 'schedule-no-walk-needed', disposition: 'not-applicable', source: 'group-member-order', noWalkNeeded: true },
    },
  },
  {
    id: 'M6',
    dimension: 'coverage:no-dialogue-cues',
    stageOptions: { convergeId: 'g1', autoMoverFromMemberOrder: true },
    hostOptions: { noSubtitles: true },
    expect: {
      overallMode: 'needs-confirm',
      coverage: { mode: 'no-change', code: 'no-dialogue-cues', disposition: 'not-applicable' },
      schedule: { mode: 'needs-confirm', source: 'group-member-order' },
    },
  },
  {
    id: 'M7',
    dimension: 'schedule:wp18-bridge-default-no-inference',
    // 不传 autoMoverFromMemberOrder：桥接器默认即关闭成员顺序推断（区别于 M4 的显式 false）。
    stageOptions: { convergeId: 'g1' },
    hostOptions: {},
    expect: {
      overallMode: 'completed',
      coverage: { mode: 'applied', disposition: 'ready', roleSource: 'group-member-complement' },
      schedule: { mode: 'skipped', code: 'schedule-intent-unresolved', disposition: 'missing-input', reason: 'auto-mover-inference-disabled' },
    },
  },
];

function stageView(snapshot, stage) {
  const fromStages = [...(snapshot.stages || [])].reverse().find((item) => item.stage === stage);
  if (fromStages) return fromStages;
  if (snapshot.pending && snapshot.pending.stage === stage) {
    return {
      stage,
      mode: snapshot.pending.mode,
      disposition: snapshot.pending.mode === 'needs-confirm' ? 'confirmation-required' : snapshot.pending.mode,
      code: null,
      decision: snapshot.pending.decision || null,
      applied: false,
    };
  }
  return null;
}

function checkStageExpectation(scenarioId, stage, view, expect, extra = {}) {
  if (!expect) return;
  if (expect.mode !== undefined) ok(`${scenarioId} ${stage} mode=${expect.mode}`, view?.mode === expect.mode, JSON.stringify(view));
  if (expect.code !== undefined) ok(`${scenarioId} ${stage} code=${expect.code}`, view?.code === expect.code, JSON.stringify(view));
  if (expect.disposition !== undefined) ok(`${scenarioId} ${stage} disposition=${expect.disposition}`, view?.disposition === expect.disposition, JSON.stringify(view));
  const decision = view?.decision || {};
  if (expect.reason !== undefined) ok(`${scenarioId} ${stage} decision.reason=${expect.reason}`, decision.reason === expect.reason, JSON.stringify(decision));
  if (expect.roleSource !== undefined) ok(`${scenarioId} ${stage} roleBinding.source=${expect.roleSource}`, decision.roleBinding?.source === expect.roleSource, JSON.stringify(decision));
  if (expect.lead !== undefined) ok(`${scenarioId} ${stage} roleBinding.lead=${expect.lead}`, decision.roleBinding?.roleTracks?.lead === expect.lead, JSON.stringify(decision));
  if (expect.support !== undefined) ok(`${scenarioId} ${stage} roleBinding.support=${expect.support}`, decision.roleBinding?.roleTracks?.support === expect.support, JSON.stringify(decision));
  if (expect.source !== undefined) ok(`${scenarioId} ${stage} decision.source=${expect.source}`, decision.source === expect.source, JSON.stringify(decision));
  if (expect.moverId !== undefined) ok(`${scenarioId} ${stage} decision.moverId=${expect.moverId}`, decision.moverId === expect.moverId, JSON.stringify(decision));
  if (expect.targetId !== undefined) ok(`${scenarioId} ${stage} decision.targetId=${expect.targetId}`, decision.targetId === expect.targetId, JSON.stringify(decision));
  if (expect.noWalkNeeded !== undefined) ok(`${scenarioId} ${stage} decision.noWalkNeeded=${expect.noWalkNeeded}`, decision.noWalkNeeded === expect.noWalkNeeded, JSON.stringify(decision));
  if (expect.warningCode !== undefined) {
    const codes = (decision.warnings || []).map((w) => (typeof w === 'string' ? w : w?.code));
    ok(`${scenarioId} ${stage} warning=${expect.warningCode}`, codes.includes(expect.warningCode), JSON.stringify(decision.warnings));
  }
  if (extra.availableConvergeIds) {
    const ids = view?.availableConvergeIds?.length ? view.availableConvergeIds : (decision.availableConvergeIds || []);
    ok(`${scenarioId} ${stage} 可用组保留`, ids.join(',') === 'g1,g2', JSON.stringify({ ids, view }));
  }
}

console.log('A. 证据维度 × 阶段决策矩阵');
for (const scenario of STAGE_DECISION_MATRIX) {
  const { player, text } = buildHost(scenario.hostOptions);
  const bridge = createMacroApplyStageBridge(player, { atomic: false });
  const result = bridge.previewPipelineAfterMacroApply(text, scenario.stageOptions, { atomic: false });
  const snapshot = bridge.stageSnapshot();
  ok(`${scenario.id} 矩阵行可执行 (${scenario.dimension})`, result.mode === scenario.expect.overallMode, JSON.stringify({ mode: result.mode, status: result.statusText }));
  ok(`${scenario.id} 快照 schema 稳定`, snapshot.schema === STAGE_DECISION_SNAPSHOT_SCHEMA, snapshot.schema);
  const coverageView = stageView(snapshot, 'coverage');
  const scheduleView = stageView(snapshot, 'schedule');
  checkStageExpectation(scenario.id, 'coverage', coverageView, scenario.expect.coverage, { availableConvergeIds: scenario.id === 'M1' });
  checkStageExpectation(scenario.id, 'schedule', scheduleView, scenario.expect.schedule, { availableConvergeIds: scenario.id === 'M1' });
}

console.log('B. 只读快照合同：白名单上下文、组与成员、只读不改状态');
{
  const { player, text } = buildHost();
  const bridge = createMacroApplyStageBridge(player, { atomic: false });
  bridge.previewPipelineAfterMacroApply(text, { autoDialogueScopes: false }, { atomic: false });
  // 与 W9 面板真实路径一致：先应用文本得到会话，再以上下文补丁重规划后续阶段。
  bridge.resumePipelineWithContext(text, { convergeId: 'g1', moverId: 'B', targetId: 'A' });

  const hostBefore = JSON.stringify({
    tracks: player.tracks.map((track) => track.nodes.map((node) => [node.id, node.type, node.time, node.duration])),
    camera: player.cameraTrack.nodes.map((node) => [node.id, node.type, node.time, node.duration]),
    subtitles: player.subtitles.map((sub) => [sub.id, sub.time, sub.duration, sub.speaker]),
    scheduleUndo: player.getScheduleHistory().undo,
  });
  const first = bridge.stageSnapshot();
  const second = bridge.stageSnapshot();
  const hostAfter = JSON.stringify({
    tracks: player.tracks.map((track) => track.nodes.map((node) => [node.id, node.type, node.time, node.duration])),
    camera: player.cameraTrack.nodes.map((node) => [node.id, node.type, node.time, node.duration]),
    subtitles: player.subtitles.map((sub) => [sub.id, sub.time, sub.duration, sub.speaker]),
    scheduleUndo: player.getScheduleHistory().undo,
  });

  ok('B1 stageSnapshot 只读：两次调用结果一致且未改动宿主',
    JSON.stringify(first) === JSON.stringify(second) && hostBefore === hostAfter,
    JSON.stringify({ same: JSON.stringify(first) === JSON.stringify(second), hostSame: hostBefore === hostAfter }));
  ok('B2 上下文只暴露白名单键（不把 cues/speakerMap 等大对象抄进快照）',
    Object.keys(first.context).length > 0
    && Object.keys(first.context).every((key) => STAGE_CONTEXT_SNAPSHOT_KEYS.includes(key))
    && first.context.convergeId === 'g1' && first.context.moverId === 'B' && first.context.targetId === 'A',
    JSON.stringify(first.context));
  ok('B3 快照携带组与成员，供调度意图下拉使用',
    Array.isArray(first.groups) && first.groups.length === 2
    && first.groups[0].convergeId === 'g1' && first.groups[0].members.join(',') === 'A,B',
    JSON.stringify(first.groups));
  ok('B4 阶段视图字段齐全（阶段顺序、决策、应用标识位）',
    Array.isArray(first.stages) && first.stages[0].stage === 'timing'
    && first.stages.some((stage) => stage.stage === 'coverage' && stage.decision?.roleBinding?.source === 'group-member-complement')
    && ['mode', 'disposition', 'decision', 'applied', 'appliedRef', 'summary'].every((key) => key in first.stages[0]),
    JSON.stringify(first.stages.map((stage) => [stage.stage, stage.mode])));
  ok('B5 待确认阶段在 snapshot.pending 中带 decision（先选组再确认调度）',
    first.pendingStage === 'schedule' && first.pending?.stage === 'schedule'
    && first.pending.decision?.source === 'explicit-options' && first.pending.decision?.moverId === 'B',
    JSON.stringify(first.pending));

  const status = bridge.status();
  ok('B6 status() 暴露 lastRun/appliedStages/maxStageIndexApplied 供验收与面板共用',
    status.hasLastRun === true && status.maxStageIndexApplied === 1
    && Array.isArray(status.appliedStages) && status.appliedStages.includes('coverage')
    && typeof status.lastStatusText === 'string' && status.lastStatusText.length > 0,
    JSON.stringify(status));
}

console.log('C. 矩阵声明完整性与“不是单例”约束');
{
  const dims = STAGE_DECISION_MATRIX.map((row) => row.dimension);
  ok('C1 矩阵覆盖 作用域/覆盖角色/调度四类意图/无对白 四个维度',
    dims.some((d) => d.startsWith('scope:'))
    && dims.some((d) => d.includes('group-member-complement'))
    && dims.filter((d) => d.includes('schedule:')).length >= 4
    && dims.some((d) => d.includes('no-dialogue-cues')),
    JSON.stringify(dims));
  ok('C2 每一行都有明确的阶段期望（不允许空期望混入）',
    STAGE_DECISION_MATRIX.every((row) => row.expect && (row.expect.coverage || row.expect.schedule)),
    JSON.stringify(STAGE_DECISION_MATRIX.map((row) => row.id)));
}

console.log(JSON.stringify({ judgment: 'P-w16-0-stage-decision-matrix', passed, failed: 0 }));