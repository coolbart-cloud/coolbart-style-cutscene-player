#!/usr/bin/env node
/**
 * P-w15-e-stage-gate-diagnostics.mjs — WP15-E coverage/schedule 阶段门禁与可操作诊断。
 *
 * 验证：
 * 1. coverage 多组缺 convergeId：跳过但 disposition=missing-input，带 availableConvergeIds 与补输入提示；
 * 2. schedule 缺 convergeId / 缺成员：disposition=missing-input，文案能区分缺什么；
 * 3. schedule 意图歧义：disposition=conflict；
 * 4. 多组宿主真实流水线：显式关闭 WP18-3 自动对白窗后，旧“按机位组 coverage/schedule”
 *    仍跳过并带诊断；默认自动对白窗路径由 WP18-3 专项判据覆盖，不再强制 coverage 选 convergeId。
 */
import assert from 'node:assert/strict';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  classifyCoverageStageEnvelope,
  classifyScheduleStageEnvelope,
  createMacroApplyStageBridge,
} from '../js/macro-apply-stage-bridge.mjs?v=202612292140';
import { runMacroPlaybackPipeline } from '../js/macro-playback-pipeline-service.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}
const env = (stage, status, plan) => ({ schema: 'voxel.playback-stage-plan/v1', stage, status, plan });

console.log('A. 分类器诊断');
{
  const cov = classifyCoverageStageEnvelope(env('coverage', 'blocked', {
    ok: false, code: 'converge-id-required',
    blocked: [{ code: 'converge-id-required', reason: 'multiple-converge-groups', availableConvergeIds: ['g1', 'g2'], hint: '存在多个 converge 组' }],
  }));
  ok('A1 coverage 多组缺 convergeId = missing-input，保留旧前缀与可用组',
    cov.mode === 'skipped' && cov.code === 'converge-id-required' && cov.disposition === 'missing-input'
    && cov.availableConvergeIds.join(',') === 'g1,g2'
    && /覆盖 跳过（converge-id-required）/.test(cov.statusText)
    && /g1、g2/.test(cov.statusText) && cov.requiredInputs.length > 0,
    JSON.stringify(cov));

  const schConverge = classifyScheduleStageEnvelope(env('schedule', 'blocked', {
    code: 'schedule-intent-unresolved',
    intent: { code: 'schedule-intent-unresolved', reason: 'converge-id-required', availableConvergeIds: ['g1', 'g2'] },
  }));
  ok('A2 schedule 缺 convergeId：提示可用组与补 convergeId',
    schConverge.disposition === 'missing-input' && /调度 跳过（schedule-intent-unresolved）/.test(schConverge.statusText)
    && /g1、g2/.test(schConverge.statusText) && schConverge.requiredInputs.includes('convergeId 或 --group'),
    JSON.stringify(schConverge));

  const schMembers = classifyScheduleStageEnvelope(env('schedule', 'blocked', {
    code: 'schedule-intent-unresolved',
    intent: { code: 'schedule-intent-unresolved', reason: 'group-members-unresolved' },
  }));
  ok('A3 schedule 缺成员：提示 memberIds/roleTracks 而非泛泛失败',
    schMembers.disposition === 'missing-input'
    && /memberIds/.test(schMembers.statusText) && schMembers.requiredInputs.includes('memberIds 或 roleTracks'),
    JSON.stringify(schMembers));

  const schAmb = classifyScheduleStageEnvelope(env('schedule', 'blocked', {
    code: 'schedule-intent-ambiguous',
    intent: { code: 'schedule-intent-ambiguous', reason: 'multiple-movers' },
  }));
  ok('A4 schedule 走位歧义 = conflict 且提示指定 moverId/memberIds',
    schAmb.disposition === 'conflict' && /moverId/.test(schAmb.statusText),
    JSON.stringify(schAmb));

  const covNoCues = classifyCoverageStageEnvelope(env('coverage', 'no-change', { ok: true, code: 'no-dialogue-cues', operations: [] }));
  ok('A5 无对白 = not-applicable（良性不适用）', covNoCues.disposition === 'not-applicable', JSON.stringify(covNoCues));

  const covDecision = classifyCoverageStageEnvelope(env('coverage', 'ready', {
    ok: true,
    operations: [{ op: 'coverage.cutOnTurn', idempotencyKey: 'k1' }],
    roleBinding: { source: 'group-member-complement', roleTracks: { lead: 'B', support: 'A' } },
    summary: { cuts: 1, reactions: 0 },
  }));
  ok('A6 coverage 分类结果保留角色推断决策，供阶段记录/UI 同源展示',
    covDecision.decision?.roleBinding?.source === 'group-member-complement'
    && covDecision.decision.roleBinding.roleTracks.support === 'A',
    JSON.stringify(covDecision.decision));

  const schDecision = classifyScheduleStageEnvelope(env('schedule', 'needs-confirmation', {
    status: 'needs-confirmation',
    intent: { source: 'group-member-order', moverId: 'A', targetId: 'B', warnings: [] },
  }));
  ok('A7 schedule 待确认文案与 decision 保留 mover/target/source',
    schDecision.decision?.moverId === 'A' && schDecision.decision.targetId === 'B'
    && schDecision.decision.source === 'group-member-order'
    && /A → B/.test(schDecision.statusText),
    JSON.stringify({ decision: schDecision.decision, statusText: schDecision.statusText }));
}

console.log('B. 关闭自动对白窗：旧机位组 coverage/schedule 缺组时部分成功、不伪装整链完成');
{
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a1 = player.addNode('A', { type: 'thrust_step', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }, 4);
  a1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  g1.convergeId = 'g1';
  const g2 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 8 }, 16);
  g2.convergeId = 'g2';
  player.subtitles = [
    { id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' },
    { id: 's2', time: 16, duration: 4, speaker: 'A', text: '第二句' },
  ];
  const macroText = player.exportMacroLanguage();
  const res = runMacroPlaybackPipeline(player, {
    text: macroText,
    confirm: true,
    atomic: false,
    autoDialogueScopes: false,
  });
  const covStage = res.stageDispositions.find((s) => s.stage === 'coverage');
  const schStage = res.stageDispositions.find((s) => s.stage === 'schedule');
  ok('B1 timing 已提交成功',
    res.stages.find((s) => s.stage === 'timing')?.mode === 'applied' || res.stages.find((s) => s.stage === 'timing')?.mode === 'no-change',
    JSON.stringify(res.stages.map((s) => [s.stage, s.mode])));
  ok('B2 coverage/schedule 均 skipped，missing-input 带可用组',
    covStage?.mode === 'skipped' && covStage?.disposition === 'missing-input'
    && covStage?.availableConvergeIds.join(',') === 'g1,g2'
    && schStage?.mode === 'skipped' && schStage?.disposition === 'missing-input'
    && schStage?.availableConvergeIds.join(',') === 'g1,g2',
    JSON.stringify({ covStage, schStage }));
  ok('B3 chainComplete=false，incompleteStages 明确列出 coverage/schedule',
    res.chainComplete === false && res.incompleteStages.includes('coverage') && res.incompleteStages.includes('schedule'),
    JSON.stringify({ chainComplete: res.chainComplete, incomplete: res.incompleteStages }));
  ok('B4 状态文案包含可执行补输入提示',
    /缺少汇流组选择/.test(res.statusText) && /g1、g2/.test(res.statusText),
    res.statusText);
}

console.log('C. WP16-A 显式选择作用域后在同一桥接器重规划未完成阶段');
{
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
  const g2 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 3 }, 8);
  g2.convergeId = 'g2';
  player.subtitles = [
    { id: 's1', time: 0, duration: 4, speaker: 'B', text: '你好' },
    { id: 's2', time: 8, duration: 3, speaker: 'A', text: '再见' },
  ];
  const macroText = player.exportMacroLanguage();
  const bridge = createMacroApplyStageBridge(player, {
    atomic: true,
    defaults: { autoDialogueScopes: false },
  });
  const first = bridge.previewPipelineAfterMacroApply(macroText, { autoDialogueScopes: false }, { atomic: true });
  const firstCov = first.stages.find((s) => s.stage === 'coverage');
  const firstSch = first.stages.find((s) => s.stage === 'schedule');
  ok('C1 初始多组：coverage 因缺 convergeId 跳过，schedule 缺组窗口/意图且带候选',
    firstCov?.code === 'converge-id-required'
    && firstSch?.mode === 'skipped'
    && Array.isArray(firstSch?.availableConvergeIds)
    && firstSch.availableConvergeIds.join(',') === 'g1,g2',
    JSON.stringify(first.stages.map((s) => [s.stage, s.mode, s.code, s.availableConvergeIds])));

  const resumed = bridge.resumePipelineWithContext(macroText, { convergeId: 'g1' });
  const resumedCodes = (resumed.stages || []).map((s) => [s.stage, s.mode, s.code]);
  ok('C2 选择 g1 后同一桥接器重规划：不再返回 converge-id-required，且不重放 timing',
    resumed.handled === true && resumed.replanned === true
    && !resumedCodes.some(([, , code]) => code === 'converge-id-required')
    && (resumed.stages || []).filter((s) => s.stage === 'timing')
      .every((s) => s.mode === 'no-change' && (s.operationCount || 0) === 0),
    JSON.stringify({ mode: resumed.mode, code: resumed.code, resumedCodes, pending: resumed.pending?.stage }));
  ok('C3 重规划保留上下文补丁与后续确认门（若调度需要 ripple）',
    resumed.contextPatch?.convergeId === 'g1'
    && (resumed.mode === 'needs-confirm' ? resumed.pending?.stage === 'schedule' : true),
    JSON.stringify({ mode: resumed.mode, pending: resumed.pending?.stage }));

  const rebasedText = `${macroText}\n; normalized-by-host`;
  const syncResult = bridge.syncPipelineText(rebasedText);
  ok('C4 宿主规范化宏文本后可重绑流水线基线，避免误判 macro-text-changed',
    syncResult.ok === true,
    JSON.stringify(syncResult));
}

console.log('D. 默认自动对白窗：coverage 不被多机位组短路，schedule 仍独立要求走位意图');
{
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a1 = player.addNode('A', { type: 'thrust_step', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }, 4);
  a1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  g1.convergeId = 'g1';
  const g2 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 8 }, 16);
  g2.convergeId = 'g2';
  player.subtitles = [
    { id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' },
    { id: 's2', time: 16, duration: 4, speaker: 'A', text: '第二句' },
  ];
  const macroText = player.exportMacroLanguage();
  const res = runMacroPlaybackPipeline(player, {
    text: macroText,
    confirm: true,
    atomic: false,
    includeReactions: false,
  });
  const covStage = res.stageDispositions.find((s) => s.stage === 'coverage');
  const schStage = res.stageDispositions.find((s) => s.stage === 'schedule');

  ok('D1 默认 coverage 不再因存在 g1/g2 而要求 convergeId',
    covStage && covStage.code !== 'converge-id-required'
    && covStage.disposition !== 'missing-input',
    JSON.stringify(covStage));
  ok('D2 schedule 仍按自身职责报告缺组/走位意图，不被 coverage 自动窗伪装完成',
    schStage?.mode === 'skipped' && schStage?.disposition === 'missing-input',
    JSON.stringify(schStage));
  ok('D3 未完成阶段明确包含 schedule，且 coverage 已应用或良性无变更',
    res.chainComplete === false && res.incompleteStages.includes('schedule')
    && ['applied', 'no-change'].includes(covStage?.mode),
    JSON.stringify({
      chainComplete: res.chainComplete,
      incompleteStages: res.incompleteStages,
      modes: res.stages.map((s) => [s.stage, s.mode, s.code]),
    }));
}

console.log(JSON.stringify({ judgment: 'P-w15-e-stage-gate-diagnostics', passed, failed: 0 }));