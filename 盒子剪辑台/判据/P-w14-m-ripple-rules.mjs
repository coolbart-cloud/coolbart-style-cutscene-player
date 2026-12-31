#!/usr/bin/env node
/**
 * P-w14-m-ripple-rules.mjs — WP14-M：ripple 规则收敛与配对闸门。
 *
 * 验证：
 * 1. 默认最小碰撞后移：紧邻下游（a2@8.5 / 8.0）自动定位到 a1 并只推到刚好不重叠（9.2）；
 * 2. 空档吸收（a2@9.5）：不生成 shift、不标 ripple，时长 op 不需 ripple 授权；
 * 3. 显式 rippleShift:'rigid' 保留旧整段右移（9.5→10.7）；
 * 4. 配对闸门：时长 op 带 companionKeys；半选只提交时长 op 被 ripple-companion-required 拒绝、宿主不变
 *    （覆盖 applyMacroPlaybackAutoPlan、applyTimingBatch 直调、W9 显式绑定计划）；
 * 5. 组窗口跟随：下游被推过当前组 end 时同一条 shift op 原子延长组窗口，撤销可整批恢复；
 * 6. 自动绑定优先级：speaker→轨道 先于 cue 起点包含（双角色同组同窗时按说话人选卡）。
 */
import assert from 'node:assert/strict';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
} from '../js/macro-playback-application.mjs?v=202612292140';
import { buildTimingPlanForHost } from '../lib/cli-timing.mjs?v=202612292140';
import { applyTimingBatch, undoTimingBatch } from '../js/timing-batch-transaction.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

const CUE = [{ cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'A', text: '长台词' }];

function makeHost({ a2Time = 8.5, groupDuration = 14, withA2 = true, a2Converge = 'g1' } = {}) {
  const nodes = [{ id: 'a1', characterId: 'A', type: 'combo', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }];
  if (withA2) nodes.push({ id: 'a2', characterId: 'A', type: 'idle', time: a2Time, duration: 2, convergeId: a2Converge });
  return {
    tracks: [{ id: 'A', characterId: 'A', position: [0, 0, 0], nodes }],
    cameraTrack: { nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: groupDuration, convergeId: 'g1' }] },
    subtitles: [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }],
    dependencies: [],
    tailDuration: 30,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

console.log('A. 默认最小碰撞后移 + 空档吸收 + rigid 保留');
{
  const host = makeHost({ a2Time: 8.5 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const dur = plan.operations.find((op) => op.op === 'timing.setPlaybackPolicy');
  ok('A1 紧邻下游 8.5：自动定位 a1 并生成最小碰撞 shift 0.7',
    Boolean(shift) && Math.abs(shift.args.delta - 0.7) < 1e-6 && shift.args.closure.nodeIds.includes('a2'),
    JSON.stringify({ delta: shift?.args?.delta, closure: shift?.args?.closure }));
  ok('A2 时长 op 标 ripple 并携带 companionKeys=shift 键',
    dur?.risk === 'ripple' && dur?.requiresConfirmation === true
    && Array.isArray(dur.companionKeys) && dur.companionKeys[0] === shift.idempotencyKey,
    JSON.stringify({ risk: dur?.risk, companionKeys: dur?.companionKeys, shiftKey: shift?.idempotencyKey }));
  const noRipple = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('A3 未授权 ripple 整体拒绝且不写 host',
    noRipple.ok === false && noRipple.code === 'ripple-confirmation-required'
    && host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[1].time === 8.5,
    JSON.stringify(noRipple));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  const byId = Object.fromEntries(host.tracks[0].nodes.map((n) => [n.id, n]));
  ok('A4 应用后 a1 留 4 长 5.2、a2 推至 9.2 刚好不重叠',
    applied.ok === true && byId.a1.time === 4 && Math.abs(byId.a1.duration - 5.2) < 1e-6
    && Math.abs(byId.a2.time - 9.2) < 1e-6 && byId.a1.time + byId.a1.duration <= byId.a2.time + 1e-6,
    JSON.stringify({ a1: [byId.a1.time, byId.a1.duration], a2: byId.a2.time }));
}
{
  const host = makeHost({ a2Time: 8.0 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  ok('A5 紧邻 8.0：最小碰撞 shift=1.2，应用后 a2=9.2',
    Math.abs(shift?.args?.delta - 1.2) < 1e-6
    && applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true }).ok === true
    && Math.abs(host.tracks[0].nodes[1].time - 9.2) < 1e-6,
    JSON.stringify({ delta: shift?.args?.delta, a2: host.tracks[0].nodes[1]?.time }));
}
{
  const host = makeHost({ a2Time: 9.5 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const dur = plan.operations.find((op) => op.op === 'timing.setPlaybackPolicy');
  ok('A6 空档 9.5：不产生 shift、时长 op 不标 ripple 且无 companionKeys',
    !plan.operations.some((op) => op.op === 'timing.shiftTimelineRange')
    && dur?.risk === 'safe' && !dur?.companionKeys,
    JSON.stringify(plan.operations.map((op) => ({ op: op.op, risk: op.risk, companionKeys: op.companionKeys }))));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('A7 空档吸收时只需确认：a1 变 5.2、a2 保持 9.5 不动',
    applied.ok === true && host.tracks[0].nodes[0].duration === 5.2 && host.tracks[0].nodes[1].time === 9.5,
    JSON.stringify({ ok: applied.ok, nodes: host.tracks[0].nodes.map((n) => [n.id, n.time, n.duration]) }));
}
{
  const host = makeHost({ a2Time: 9.5 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE, rippleShift: 'rigid' });
  const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  ok('A8 显式 rigid：仍整段右移 1.2（9.5→10.7）',
    applied.ok === true && Math.abs(shift?.args?.delta - 1.2) < 1e-6
    && Math.abs(host.tracks[0].nodes[1].time - 10.7) < 1e-6,
    JSON.stringify({ delta: shift?.args?.delta, a2: host.tracks[0].nodes[1]?.time }));
}

console.log('B. 配对闸门：半选拒绝（自动应用 / 批次直调 / W9 显式绑定计划）');
{
  const host = makeHost({ a2Time: 8.5 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const dur = plan.operations.find((op) => op.op === 'timing.setPlaybackPolicy');
  const half = applyMacroPlaybackAutoPlan(host, plan, {
    allowConfirmation: true, allowRipple: true, selectedKeys: [dur.idempotencyKey],
  });
  ok('B1 applyMacroPlaybackAutoPlan 半选被 ripple-companion-required 拒绝且宿主不变',
    half.ok === false && half.code === 'ripple-companion-required'
    && host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[1].time === 8.5,
    JSON.stringify(half));
  const batchHalf = applyTimingBatch(host, [dur], { allowRipple: true, allowConfirmation: true });
  ok('B2 applyTimingBatch 直调只给时长 op 同样被拒（validateBatch 伴随键校验）',
    batchHalf.ok === false && batchHalf.code === 'ripple-companion-required'
    && host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[1].time === 8.5,
    JSON.stringify(batchHalf));
  const batchFull = applyTimingBatch(host, plan.operations, { allowRipple: true, allowConfirmation: true });
  ok('B3 同批带上 shift op 后提交成功',
    batchFull.ok === true && Math.abs(host.tracks[0].nodes[0].duration - 5.2) < 1e-6
    && Math.abs(host.tracks[0].nodes[1].time - 9.2) < 1e-6,
    JSON.stringify({ ok: batchFull.ok, nodes: host.tracks[0].nodes.map((n) => [n.id, n.time, n.duration]) }));
}
{
  // W9 显式绑定计划（UI/CLI 路径）：a2@8.5 与 cue 窗口重叠→若只勾时长 op + 授权，旧行为会重叠；
  // WP14-M 后时长 op 带 companionKeys，批次层拒绝。
  const host = makeHost({ a2Time: 8.5 });
  const built = buildTimingPlanForHost(host, { cues: CUE, convergeId: 'g1', bindings: [{ nodeId: 'a1' }], usePlaybackPolicies: true });
  const dur = built.plan.operations.find((op) => op.op === 'timing.setPlaybackPolicy');
  const shift = built.plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  ok('B4 W9 显式绑定计划同样带 companionKeys 与 shift 0.7',
    Array.isArray(dur?.companionKeys) && dur.companionKeys[0] === shift?.idempotencyKey
    && Math.abs(shift?.args?.delta - 0.7) < 1e-6,
    JSON.stringify({ companionKeys: dur?.companionKeys, delta: shift?.args?.delta }));
  const half = applyTimingBatch(host, [dur], { allowRipple: true, allowConfirmation: true });
  ok('B5 只勾时长 op 被拒、无重叠',
    half.ok === false && half.code === 'ripple-companion-required'
    && host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[1].time === 8.5,
    JSON.stringify(half));
  const both = applyTimingBatch(host, [dur, shift], { allowRipple: true, allowConfirmation: true });
  ok('B6 两条同批成功：a1 到 9.2、a2 到 9.2，不重叠',
    both.ok === true && Math.abs(host.tracks[0].nodes[0].duration - 5.2) < 1e-6
    && Math.abs(host.tracks[0].nodes[1].time - 9.2) < 1e-6,
    JSON.stringify({ ok: both.ok, nodes: host.tracks[0].nodes.map((n) => [n.id, n.time, n.duration]) }));
}

console.log('C. 组窗口跟随 + 整批撤销');
{
  // 组 [4, 9.5]（duration 5.5），a2@8.5 被推到 9.2..11.2 → 越过组尾 9.5 → 组应延长到 end=11.2（duration 7.2）
  const host = makeHost({ a2Time: 8.5, groupDuration: 5.5 });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const ext = shift?.args?.groupExtension;
  ok('C1 shift op 携带 groupExtension（g1: end 9.5→11.2，duration 7.2）',
    ext?.nodeId === 'g1' && Math.abs(ext.fromEnd - 9.5) < 1e-6 && Math.abs(ext.toEnd - 11.2) < 1e-6
    && Math.abs(ext.duration - 7.2) < 1e-6,
    JSON.stringify(ext));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  const groupNode = host.cameraTrack.nodes[0];
  const projection = projectTimeline(host);
  const groupInterval = (projection.effective?.groups || []).find((g) => (g.sourceNodeId || g.id) === 'g1');
  ok('C2 应用后组节点 duration=7.2、投影组窗口 end=11.2，a2 在组内',
    applied.ok === true && Math.abs(groupNode.duration - 7.2) < 1e-6
    && Math.abs((groupInterval?.end ?? NaN) - 11.2) < 1e-6
    && host.tracks[0].nodes[1].time + host.tracks[0].nodes[1].duration <= 11.2 + 1e-6,
    JSON.stringify({ duration: groupNode.duration, groupInterval: groupInterval ? [groupInterval.start, groupInterval.end] : null, a2: host.tracks[0].nodes[1] }));
  const undone = undoTimingBatch(host);
  ok('C3 撤销整批：a1 回 4s、a2 回 8.5、组回 5.5',
    undone.ok === true && host.tracks[0].nodes[0].duration === 4
    && host.tracks[0].nodes[1].time === 8.5 && host.cameraTrack.nodes[0].duration === 5.5,
    JSON.stringify({ undone: undone.ok, nodes: host.tracks[0].nodes.map((n) => [n.id, n.time, n.duration]), group: host.cameraTrack.nodes[0].duration }));
}

console.log('D. 自动绑定优先级：speaker→轨道 先于 cue 起点包含');
{
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.tracks = [
    { id: 'A', characterId: 'A', position: [0, 0, 0], nodes: [{ id: 'a1', characterId: 'A', type: 'combo', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }] },
    { id: 'B', characterId: 'B', position: [1, 0, 0], nodes: [{ id: 'b1', characterId: 'B', type: 'combo', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }] },
  ];
  player.cameraTrack = { nodes: [{ id: 'g1', type: 'group', subjects: 'A,B', time: 4, duration: 12, convergeId: 'g1' }] };
  player.subtitles = [{ id: 's1', time: 4, duration: 4, speaker: 'B', text: '乙的台词' }];
  const cues = [{ cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'B', text: '乙的台词' }];
  const built = buildTimingPlanForHost(player, { cues, convergeId: 'g1', usePlaybackPolicies: true });
  const gap = (built.plan.gaps || [])[0];
  ok('D1 双角色同组同窗：按 speaker=B 绑定到 b1 而非报歧义',
    built.plan.conflicts.length === 0 && gap?.trackId === 'b1'
    && gap?.bindingSource === 'unique-speaker-track-overlap',
    JSON.stringify({ conflicts: built.plan.conflicts, trackId: gap?.trackId, bindingSource: gap?.bindingSource }));
  const target = built.plan.operations.find((op) => op.target?.id === 'b1');
  ok('D2 只对 b1 生成长度计划（不误改 a1）',
    Boolean(target) && !built.plan.operations.some((op) => op.target?.id === 'a1'),
    JSON.stringify(built.plan.operations.map((op) => [op.op, op.target?.id])));
}

{
  // 真实宏导入路径：动作节点不带显式 convergeId，组归属靠 group=A 的成员角色与 track.characterId 匹配。
  const host = makeHost({ a2Time: 8.5, groupDuration: 5.5, a2Converge: null });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const ext = shift?.args?.groupExtension;
  ok('C4 无显式 convergeId 的节点按角色成员归属仍生成 groupExtension（9.5→11.2）',
    ext?.nodeId === 'g1' && Math.abs(ext.fromEnd - 9.5) < 1e-6 && Math.abs(ext.toEnd - 11.2) < 1e-6,
    JSON.stringify(ext));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  ok('C5 应用后组节点 duration=7.2 且 a2 落点 9.2 在组内',
    applied.ok === true && Math.abs(host.cameraTrack.nodes[0].duration - 7.2) < 1e-6
    && Math.abs(host.tracks[0].nodes[1].time - 9.2) < 1e-6,
    JSON.stringify({ ok: applied.ok, group: host.cameraTrack.nodes[0].duration, a2: host.tracks[0].nodes[1].time }));
}

console.log(`\nWP14-M ripple rules: ${passed} passed, 0 failed`);