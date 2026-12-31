#!/usr/bin/env node
/**
 * P-w15-b-dialogue-identity-contract.mjs — WP15-B 对白承载与组身份契约。
 *
 * 验证：
 * 1. 说话人有明确角色映射但没有自己的重叠动作卡时，不借用别的角色动作，输出 speaker-action-not-found；
 * 2. 动作与组有稳定 convergeId/members 时，即使两个组窗口重叠也能稳定归属，不按重叠面积猜；
 * 3. 缺稳定归属且多个组同时覆盖时，输出结构化 group-identity-ambiguous，不私自扩展任一组窗口；
 * 4. 当前 turn 的字幕/cue 被保护，不因本句 ripple 被推走（由码头夹具与 WP14-M J 覆盖）。
 */
import assert from 'node:assert/strict';
import { buildMacroPlaybackAutoPlan } from '../js/macro-playback-application.mjs?v=202612292140';
import { classifyMacroApplyStageEnvelope } from '../js/macro-apply-stage-bridge.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function hostWith({ aId = 'a1', aConverge = 'g1', groups = null, speaker = 'A' } = {}) {
  return {
    tracks: [{ id: 'A', characterId: 'A', nodes: [{ id: aId, characterId: 'A', type: 'talk', time: 4, duration: 4, ...(aConverge ? { convergeId: aConverge } : {}) }] }],
    cameraTrack: { nodes: groups || [{ id: 'g1', type: 'group', time: 4, duration: 6, convergeId: 'g1' }] },
    subtitles: [{ id: 's1', time: 4, duration: 7.2, speaker, text: '测试对白' }],
    dependencies: [],
    tailDuration: 30,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

console.log('A. 说话人映射优先，不借用其他角色动作');
{
  const host = hostWith({ speaker: 'B' });
  const plan = buildMacroPlaybackAutoPlan(host, { cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 11.2, speaker: 'B', text: 'B 的台词' }] });
  const conflict = plan.conflicts.find((c) => c.code === 'speaker-action-not-found');
  ok('A1 输出结构化 speaker-action-not-found，不生成动作时长 op',
    Boolean(conflict) && plan.operations.length === 0 && conflict.speaker === 'B'
    && Array.isArray(conflict.candidateIds) && conflict.candidateIds.includes('a1'),
    JSON.stringify({ conflicts: plan.conflicts, ops: plan.operations.map((o) => o.op) }));
  ok('A2 gap 记录 speaker 与原因',
    plan.groups[0].timingPlan.gaps[0]?.speaker === 'B'
    && plan.groups[0].timingPlan.gaps[0]?.reasons.includes('speaker-action-not-found'),
    JSON.stringify(plan.groups[0].timingPlan.gaps[0]));
  ok('A3 状态为待确认而非静默成功', plan.status === 'needs-confirmation', plan.status);
}

console.log('B. 稳定 convergeId/members 优先于窗口重叠');
{
  const groups = [
    { id: 'g1', type: 'group', time: 4, duration: 6, convergeId: 'g1' },
    { id: 'g2', type: 'group', time: 4, duration: 6, convergeId: 'g2' },
  ];
  const host = hostWith({ aConverge: 'g2', groups });
  const plan = buildMacroPlaybackAutoPlan(host, { cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 11.2, speaker: 'A', text: 'A 的台词' }] });
  ok('B1 两个重叠组同时覆盖时按 convergeId 归到 g2，不报歧义',
    !plan.conflicts.some((c) => c.code === 'group-identity-ambiguous')
    && plan.groups[0].timingPlan.gaps[0]?.groupId === 'g2',
    JSON.stringify({ conflicts: plan.conflicts, gap: plan.groups[0].timingPlan.gaps[0] }));
}

console.log('C. 无稳定归属时不猜组');
{
  const groups = [
    { id: 'g1', type: 'group', time: 4, duration: 6, convergeId: 'g1' },
    { id: 'g2', type: 'group', time: 4, duration: 6, convergeId: 'g2' },
  ];
  const host = hostWith({ aConverge: null, groups });
  const plan = buildMacroPlaybackAutoPlan(host, { cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 11.2, speaker: 'A', text: 'A 的台词' }] });
  const conflict = plan.conflicts.find((c) => c.code === 'group-identity-ambiguous');
  ok('C1 输出 group-identity-ambiguous，带两个候选组',
    Boolean(conflict) && conflict.candidateIds.includes('g1') && conflict.candidateIds.includes('g2'),
    JSON.stringify(plan.conflicts));
  ok('C2 不给动作私挂任一组窗口', plan.groups[0].timingPlan.gaps[0]?.groupId == null,
    JSON.stringify(plan.groups[0].timingPlan.gaps[0]));
  ok('C3 状态待确认', plan.status === 'needs-confirmation', plan.status);
}

console.log('D. 多组共享成员时按真实窗口收窄，不把组外动作判成歧义');
{
  const groups = [
    { id: 'g1', type: 'group', time: 0, duration: 2, subjects: 'A,B', convergeId: 'g1' },
    { id: 'g2', type: 'group', time: 16, duration: 2, subjects: 'A,B', convergeId: 'g2' },
  ];
  const host = {
    tracks: [
      { id: 'A', characterId: 'A', nodes: [
        { id: 'a1', characterId: 'A', type: 'talk', time: 0, duration: 2 },
        { id: 'a2', characterId: 'A', type: 'talk', time: 4, duration: 2 },
      ] },
      { id: 'B', characterId: 'B', nodes: [] },
    ],
    cameraTrack: { nodes: groups },
    subtitles: [
      { id: 's1', time: 0, duration: 3, speaker: 'A', text: '开场台词需要三秒' },
      { id: 's2', time: 4, duration: 3, speaker: 'A', text: '中段台词需要三秒' },
    ],
    dependencies: [],
    tailDuration: 30,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
  const cues = [
    { cueId: 's1', captionId: 's1', start: 0, end: 3, speaker: 'A', text: '开场台词需要三秒' },
    { cueId: 's2', captionId: 's2', start: 4, end: 7, speaker: 'A', text: '中段台词需要三秒' },
  ];
  const plan = buildMacroPlaybackAutoPlan(host, { cues });
  const gaps = plan.groups[0].timingPlan.gaps;
  const gap1 = gaps.find((gap) => gap.cueIds.includes('s1'));
  const gap2 = gaps.find((gap) => gap.cueIds.includes('s2'));
  ok('D1 与 g1 窗口重叠的开场 cue 归到 g1，不因 g2 同成员报歧义',
    !plan.conflicts.some((c) => c.code === 'group-identity-ambiguous') && gap1?.groupId === 'g1',
    JSON.stringify({ conflicts: plan.conflicts, gap1 }));
  ok('D2 不落在任何组窗的中段 cue 不报组歧义，groupId 为空',
    !plan.conflicts.some((c) => c.code === 'group-identity-ambiguous') && gap2?.groupId == null,
    JSON.stringify({ conflicts: plan.conflicts, gap2 }));
}
console.log('E. 零操作但有结构化冲突时不折叠成“无变更”');
{
  const info = classifyMacroApplyStageEnvelope({
    schema: 'voxel.playback-stage-plan/v1',
    stage: 'timing',
    status: 'needs-confirmation',
    plan: {
      status: 'needs-confirmation',
      operations: [],
      conflicts: [{ code: 'group-identity-ambiguous', message: '组归属不明确' }],
    },
  });
  ok('E1 无操作但存在冲突时输出 blocked 且保留冲突码',
    info.mode === 'blocked' && info.blockedReason === 'group-identity-ambiguous'
    && info.statusText.includes('group-identity-ambiguous'),
    JSON.stringify(info));
}

console.log(JSON.stringify({ judgment: 'P-w15-b-dialogue-identity-contract', passed, failed: 0 }));