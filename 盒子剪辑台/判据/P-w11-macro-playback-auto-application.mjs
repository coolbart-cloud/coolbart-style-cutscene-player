#!/usr/bin/env node
/**
 * P-w11-macro-playback-auto-application.mjs — WP11 宏播放态自动时长应用编排。
 *
 * 验证：
 * 1. core 组合 projectTimeline → dialogue.shot → dialogue.timing(usePlaybackPolicies) → timing batch；
 *    已有策略 -> setPlaybackPolicy；无策略关键表演 -> holdNodeTail；
 * 2. 确认屏障与 ripple 屏障不被“自动”绕过；确认后 duration 与投影窗口尾随，动作起点不被误移；
 * 3. 同计划重复应用走批次幂等；无 group 时 blocked 且 apply 失败返回明确原因；
 * 4. CLI auto-plan/auto-apply、serve timing.autoPlan/timing.autoApply、macro.reapply --auto-timing 钩子。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  autoPlanTimingCommand,
  autoApplyTimingCommand,
} from '../lib/cli-timing.mjs?v=202612292140';
import { reapplyMacroCommand } from '../lib/cli-project-macro.mjs?v=202612292140';
import * as combatMutations from '../lib/cli-combat-mutations.mjs?v=202612292140';
import { repairW10DerivedArtifactsForHost } from '../lib/cli-combat-derived-repair.mjs?v=202612292140';
import { inspectW10DerivedArtifacts } from '../js/w10-derived-status.mjs?v=202612292140';
import {
  initProjectSessionState,
  handleProjectMessage,
  PROJECT_SERVE_METHODS,
  MUTATING_COMMANDS,
} from '../lib/cli-project-serve.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
  MACRO_PLAYBACK_APPLICATION_SCHEMA,
  MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
} from '../js/macro-playback-application.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { parseSrtCommand } from '../lib/cli-srt.mjs?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.mjs');
const SRT = ['1', '00:00:04,000 --> 00:00:09,200', 'A：这句台词需要延长', ''].join('\n');

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function makeHost({ action = { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }, withGroup = true } = {}) {
  return {
    tracks: [{ id: 'A', characterId: 'A', position: [0, 0, 0], nodes: [action] }],
    cameraTrack: withGroup
      ? { nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }] }
      : { nodes: [] },
    subtitles: [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }],
    dependencies: [],
    tailDuration: 15,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

function projectText(action = { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' }) {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 15;
  player.tracks = [{ id: 'A', characterId: 'A', position: [0, 0, 0], nodes: [action] }];
  player.cameraTrack = { nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }] };
  player.subtitles = [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }];
  return `${JSON.stringify(player.exportProjectDocument({ name: 'wp11-auto' }), null, 2)}\n`;
}

const cues = parseSrtCommand(SRT).result.cues;

// ── 1. core：已有策略 → setPlaybackPolicy，确认后同事务写 duration ─────────
console.log('A. core 自动组合计划与确认屏障');
{
  const host = makeHost();
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues });
  ok('1 schema/planSchema 正确',
    plan.schema === MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA
    && plan.readOnly === true,
    JSON.stringify({ schema: plan.schema }));
  ok('1 已确认策略时仅生成 setPlaybackPolicy 且不生成假 ripple',
    plan.status === 'needs-confirmation'
    && plan.operations.length === 1
    && plan.operations[0].op === 'timing.setPlaybackPolicy'
    && plan.operations.every((op) => op.op !== 'timing.shiftTimelineRange'),
    JSON.stringify({ status: plan.status, ops: plan.operations.map((op) => op.op) }));
  ok('1 计划带幂等键且无冲突',
    plan.operationCount === 1
    && plan.operations.every((op) => Boolean(op.idempotencyKey))
    && plan.conflicts.length === 0,
    JSON.stringify({ keys: plan.operations.map((op) => op.idempotencyKey), conflicts: plan.conflicts }));

  const blockedApply = applyMacroPlaybackAutoPlan(host, plan, {});
  ok('1 未携带 allowConfirmation 时拒绝自动写盘',
    blockedApply.ok === false && blockedApply.code === 'confirmation-required',
    JSON.stringify(blockedApply));
  ok('1 拒绝后宿主未被修改',
    host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[0].time === 4,
    JSON.stringify(host.tracks[0].nodes[0]));

  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('1 确认后应用成功',
    applied.ok === true && applied.applied === true && applied.operationCount === 1,
    JSON.stringify(applied));
  ok('1 duration 写到 5.2 且动作起点保持 4',
    Math.abs(host.tracks[0].nodes[0].duration - 5.2) < 1e-6
    && host.tracks[0].nodes[0].time === 4,
    JSON.stringify({ time: host.tracks[0].nodes[0].time, duration: host.tracks[0].nodes[0].duration }));
  ok('1 playback 策略仍为 hold-tail',
    host.tracks[0].nodes[0].playback?.mode === 'hold-tail',
    JSON.stringify(host.tracks[0].nodes[0].playback));
  const interval = projectTimeline(host).effective.tracks.find((item) => item.sourceNodeId === 'a1');
  ok('1 重新投影窗口尾随至 9.2',
    interval.end === 9.2 && interval.playbackCompiled?.windowDuration === 5.2,
    JSON.stringify({ end: interval.end, windowDuration: interval.playbackCompiled?.windowDuration }));

  const again = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('1 同一计划重复应用走幂等',
    again.ok === true && again.alreadyApplied === true,
    JSON.stringify(again));
}

// ── 2. 无策略关键表演 → holdNodeTail ─────────────────────────────────────
console.log('B. 无策略关键表演自动改 holdNodeTail');
{
  const action = { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, convergeId: 'g1' };
  const host = makeHost({ action });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues });
  ok('2 生成 timing.holdNodeTail',
    plan.operations.length === 1 && plan.operations[0].op === 'timing.holdNodeTail',
    JSON.stringify(plan.operations.map((op) => op.op)));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('2 holdNodeTail 应用成功且写入自然速度末帧保持',
    applied.ok === true
    && Math.abs(host.tracks[0].nodes[0].duration - 5.2) < 1e-6
    && host.tracks[0].nodes[0].playback?.mode === 'hold-tail',
    JSON.stringify({ ok: applied.ok, node: host.tracks[0].nodes[0] }));
}

// ── 3. blocked 与无 group ───────────────────────────────────────────────
console.log('C. 无 group / 冲突时 blocked 不伪装成功');
{
  const host = makeHost({ withGroup: false });
  const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'missing-group', cues });
  ok('3 无 group 时计划 blocked 且带 applyBlockedReason',
    plan.status === 'blocked' && plan.applyBlockedReason === 'group-window-unresolved',
    JSON.stringify({ status: plan.status, reason: plan.applyBlockedReason }));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('3 blocked 计划 apply 明确失败',
    applied.ok === false && applied.code === 'group-window-unresolved',
    JSON.stringify(applied));
  ok('3 blocked 后节点未变',
    host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[0].time === 4);

  const noCueHost = makeHost();
  noCueHost.subtitles = [];
  const noCuePlan = buildMacroPlaybackAutoPlan(noCueHost, { convergeId: 'g1' });
  ok('3 无字幕 cue 时保持 no-change 并给 warning',
    noCuePlan.status === 'no-change'
    && noCuePlan.warnings.some((warning) => warning.code === 'no-dialogue-cues'),
    JSON.stringify({ status: noCuePlan.status, warnings: noCuePlan.warnings }));
}

// ── 4. CLI auto-plan / auto-apply（真实子进程）────────────────────────────
console.log('D. CLI auto-plan / auto-apply 真实子进程');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp11-auto-'));
try {
  const src = path.join(tmpDir, 'project.voxel.json');
  const srt = path.join(tmpDir, 'dialogue.srt');
  const out = path.join(tmpDir, 'out.voxel.json');
  fs.writeFileSync(src, projectText(), 'utf8');
  fs.writeFileSync(srt, SRT, 'utf8');

  const planned = spawnSync(process.execPath, [CLI, 'timing', 'auto-plan', src, '--srt', srt, '--group', 'g1', '--json'], {
    cwd: ROOT, encoding: 'utf8',
  });
  const planJson = JSON.parse(planned.stdout || '{}');
  ok('4 CLI auto-plan 退出 0 且只读计划为 needs-confirmation',
    planned.status === 0 && planJson.plan?.status === 'needs-confirmation'
    && planJson.plan?.operations?.map((op) => op.op).join(',') === 'timing.setPlaybackPolicy',
    `${planned.status} ${planned.stderr?.slice(0, 300)} ${planned.stdout?.slice(0, 300)}`);

  const refused = spawnSync(process.execPath, [CLI, 'timing', 'auto-apply', src, '--srt', srt, '--group', 'g1', '-o', out, '--json'], {
    cwd: ROOT, encoding: 'utf8',
  });
  ok('4 CLI auto-apply 无 --confirm 时非 0 且不写盘',
    refused.status !== 0 && !fs.existsSync(out),
    `${refused.status} exists=${fs.existsSync(out)} ${refused.stdout?.slice(0, 250)}`);

  const applied = spawnSync(process.execPath, [CLI, 'timing', 'auto-apply', src, '--srt', srt, '--group', 'g1', '--confirm', '-o', out, '--json'], {
    cwd: ROOT, encoding: 'utf8',
  });
  const applyJson = JSON.parse(applied.stdout || '{}');
  ok('4 CLI auto-apply --confirm 成功写盘',
    applied.status === 0 && applyJson.applied === true && applyJson.application?.operationCount === 1 && fs.existsSync(out),
    `${applied.status} ${applied.stderr?.slice(0, 300)} ${applied.stdout?.slice(0, 300)}`);
  const reimported = createHeadlessCutPlayer(fs.readFileSync(out, 'utf8'));
  const node = reimported.player.tracks[0].nodes[0];
  ok('4 写盘结果重导入 duration=5.2 且起点=4',
    reimported.imported?.ok === true && Math.abs(node.duration - 5.2) < 1e-6 && node.time === 4,
    JSON.stringify({ imported: reimported.imported?.ok, time: node?.time, duration: node?.duration }));
  ok('4 CLI 返回的 schema 与 core 一致',
    applyJson.schema === MACRO_PLAYBACK_APPLICATION_SCHEMA
    && applyJson.planSchema === MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA);

  const viaFnPlan = autoPlanTimingCommand(projectText(), { srtText: SRT, converge: 'g1' });
  const viaFnApply = autoApplyTimingCommand(projectText(), { srtText: SRT, converge: 'g1', allowConfirmation: true });
  ok('4 函数入口与子进程同源',
    viaFnPlan.code === 0 && viaFnApply.code === 0 && viaFnApply.result?.applied === true,
    JSON.stringify({ p: viaFnPlan.code, a: viaFnApply.code }));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// ── 5. serve autoPlan/autoApply 与宏重应用钩子 ────────────────────────────
console.log('E. serve 方法注册、确认屏障与 macro.reapply 钩子');
{
  ok('5 serve 注册 autoPlan/autoApply，且 autoApply 属于写方法',
    PROJECT_SERVE_METHODS.includes('timing.autoPlan')
    && PROJECT_SERVE_METHODS.includes('timing.autoApply')
    && MUTATING_COMMANDS.has('timing.autoApply')
    && !MUTATING_COMMANDS.has('timing.autoPlan'));

  const src = 'D:/fixtures/wp11-serve.voxel.json';
  const files = new Map([[src, projectText()]]);
  const io = { readFile: (p) => files.get(p), atomicWrite: (p, text) => files.set(p, text) };
  let state = initProjectSessionState();
  let rpcId = 0;
  async function call(method, params = {}) {
    const id = ++rpcId;
    const out = await handleProjectMessage(JSON.stringify({ jsonrpc: '2.0', id, method, params }), state, io);
    state = out.state;
    return out.response;
  }

  await call('project.open', { path: src });
  const planResp = await call('timing.autoPlan', { srtText: SRT, converge: 'g1' });
  ok('5 serve timing.autoPlan 只读返回计划',
    planResp.ok === true && planResp.result?.plan?.status === 'needs-confirmation'
    && planResp.result?.plan?.operations?.map((op) => op.op).join(',') === 'timing.setPlaybackPolicy',
    JSON.stringify(planResp).slice(0, 400));
  const refused = await call('timing.autoApply', { srtText: SRT, converge: 'g1' });
  ok('5 serve timing.autoApply 无确认被拒绝',
    refused.ok === false && refused.error?.code === 'confirmation-required',
    JSON.stringify(refused).slice(0, 300));
  const applied = await call('timing.autoApply', { srtText: SRT, converge: 'g1', allowConfirmation: true });
  ok('5 serve timing.autoApply 确认后成功并推进 state',
    applied.ok === true && applied.result?.applied === true
    && applied.result?.application?.operationCount === 1
    && Math.abs(state.host.tracks[0].nodes[0].duration - 5.2) < 1e-6
    && state.host.tracks[0].nodes[0].time === 4,
    JSON.stringify(applied).slice(0, 500));

  const macro = reapplyMacroCommand(projectText(), null, {
    autoTiming: true,
    autoTimingApply: true,
    allowConfirmation: true,
    cues,
    converge: 'g1',
  });
  ok('5 macro reapply 钩子：附带自动计划并确认后应用',
    macro.code === 0
    && macro.result?.autoTiming?.plan?.status === 'needs-confirmation'
    && macro.result?.autoTiming?.applied === true
    && macro.result?.autoTiming?.application?.operationCount === 1,
    macro.stdout?.slice(0, 400));
  const macroPlanOnly = reapplyMacroCommand(projectText(), null, {
    autoTiming: true,
    cues,
    converge: 'g1',
  });
  ok('5 macro reapply 只计划时不写时长',
    macroPlanOnly.code === 0
    && macroPlanOnly.result?.autoTiming?.plan?.status === 'needs-confirmation'
    && macroPlanOnly.result?.autoTiming?.applied === false,
    macroPlanOnly.stdout?.slice(0, 400));
}

// ── 6. 真实下游 ripple：确认屏障 + 只移下游 ──────────────────────────────
// WP14-M 更新默认口径：默认 minimal-collision（紧邻 8.5 才碰撞，只推 0.7 刚好不重叠）；
// 显式 rippleShift:'rigid' 保留旧整段右移（9.5→10.7）；空档 9.5 默认不再产生 shift。
console.log('F. 有真实下游时 ripple 屏障独立生效');
{
  const host = makeHost({ action: { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' } });
  host.tracks[0].nodes.push({ id: 'a2', characterId: 'A', type: 'idle', time: 8.5, duration: 2, convergeId: 'g1' });
  host.cameraTrack.nodes[0].duration = 14;
  host.tailDuration = 20;
  const plan = buildMacroPlaybackAutoPlan(host, {
    convergeId: 'g1',
    cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'A', text: '长台词' }],
  });
  const shiftOp = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const durationOp = plan.operations.find((op) => ['timing.setPlaybackPolicy', 'timing.setNodeDuration', 'timing.holdNodeTail'].includes(op.op));
  ok('6 紧邻下游存在时计划包含 shiftTimelineRange（最小碰撞 0.7）与字幕对齐',
    Boolean(shiftOp)
    && Math.abs(shiftOp.args.delta - 0.7) < 1e-6
    && plan.operations.some((op) => op.op === 'timing.alignSubtitleRange'),
    JSON.stringify({ ops: plan.operations.map((op) => op.op), delta: shiftOp?.args?.delta }));
  ok('6 时长 op 携带伴随 shift 键，只选时长 op 会被拒绝且宿主不变',
    Array.isArray(durationOp?.companionKeys)
    && durationOp.companionKeys.includes(shiftOp.idempotencyKey),
    JSON.stringify({ companionKeys: durationOp?.companionKeys, shiftKey: shiftOp?.idempotencyKey }));
  const half = applyMacroPlaybackAutoPlan(host, plan, {
    allowConfirmation: true,
    allowRipple: true,
    selectedKeys: [durationOp.idempotencyKey],
  });
  ok('6 半选（只选时长 op）被 ripple-companion-required 拒绝',
    half.ok === false && half.code === 'ripple-companion-required'
    && host.tracks[0].nodes[0].duration === 4 && host.tracks[0].nodes[1].time === 8.5,
    JSON.stringify(half));
  const noRipple = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true });
  ok('6 只确认不授权 ripple 时被拒绝',
    noRipple.ok === false && noRipple.code === 'ripple-confirmation-required',
    JSON.stringify(noRipple));
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  ok('6 同时确认与允许 ripple 后应用成功',
    applied.ok === true && applied.applied === true,
    JSON.stringify(applied));
  const byId = Object.fromEntries(host.tracks[0].nodes.map((n) => [n.id, n]));
  ok('6 被延长动作留在起点、紧邻下游只推到刚好不重叠（8.5→9.2）',
    byId.a1.time === 4 && Math.abs(byId.a1.duration - 5.2) < 1e-6
    && Math.abs(byId.a2.time - 9.2) < 1e-6,
    JSON.stringify({ a1: [byId.a1.time, byId.a1.duration], a2: byId.a2.time }));

  // 6b. 空档吸收：9.5 > 9.2，不生成 shift、不标 ripple；时长 op 不要求 ripple 授权。
  const gapHost = makeHost({ action: { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' } });
  gapHost.tracks[0].nodes.push({ id: 'a2', characterId: 'A', type: 'idle', time: 9.5, duration: 2, convergeId: 'g1' });
  gapHost.cameraTrack.nodes[0].duration = 14;
  gapHost.tailDuration = 20;
  const gapPlan = buildMacroPlaybackAutoPlan(gapHost, {
    convergeId: 'g1',
    cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'A', text: '长台词' }],
  });
  ok('6b 空档吸收时不产生 shift、不标 ripple',
    !gapPlan.operations.some((op) => op.op === 'timing.shiftTimelineRange')
    && gapPlan.operations.some((op) => op.op === 'timing.setPlaybackPolicy' && op.risk === 'safe' && !op.companionKeys),
    JSON.stringify(gapPlan.operations.map((op) => ({ op: op.op, risk: op.risk, companionKeys: op.companionKeys }))));
  const gapApplied = applyMacroPlaybackAutoPlan(gapHost, gapPlan, { allowConfirmation: true });
  ok('6b 空档吸收时只需确认、无需 ripple，下游不动',
    gapApplied.ok === true && gapHost.tracks[0].nodes[0].duration === 5.2 && gapHost.tracks[0].nodes[1].time === 9.5,
    JSON.stringify({ ok: gapApplied.ok, nodes: gapHost.tracks[0].nodes.map((n) => [n.id, n.time, n.duration]) }));

  // 6c. 显式 rigid：保留旧“整段右移完整缺口”策略（9.5→10.7）。
  const rigidHost = makeHost({ action: { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1' } });
  rigidHost.tracks[0].nodes.push({ id: 'a2', characterId: 'A', type: 'idle', time: 9.5, duration: 2, convergeId: 'g1' });
  rigidHost.cameraTrack.nodes[0].duration = 14;
  rigidHost.tailDuration = 20;
  const rigidPlan = buildMacroPlaybackAutoPlan(rigidHost, {
    convergeId: 'g1',
    rippleShift: 'rigid',
    cues: [{ cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'A', text: '长台词' }],
  });
  const rigidShift = rigidPlan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  const rigidApplied = applyMacroPlaybackAutoPlan(rigidHost, rigidPlan, { allowConfirmation: true, allowRipple: true });
  ok('6c 显式 rigid 策略仍整段右移 1.2（下游 9.5→10.7）',
    rigidApplied.ok === true && Math.abs(rigidShift?.args?.delta - 1.2) < 1e-6
    && Math.abs(rigidHost.tracks[0].nodes[1].time - 10.7) < 1e-6,
    JSON.stringify({ delta: rigidShift?.args?.delta, a2: rigidHost.tracks[0].nodes[1]?.time }));
}

// ── 7. WP12：自动时长提交后返回 W10 派生影响，但不隐式修复 ────────────────
console.log('G. WP11 自动编排接入 W9/W10 派生影响报告');
{
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 20;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [0, 0, 0]);

  const pair = combatMutations.createCombatPairForHost(host, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    attackTime: 4,
    contactAt: 7.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  assert.equal(pair.ok, true, JSON.stringify(pair));

  const attack = host.tracks.find((track) => track.id === 'A').nodes
    .find((node) => node.id === pair.attackNodeId);
  attack.convergeId = 'g1';

  const baked = combatMutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId });
  assert.equal(baked.ok, true, JSON.stringify(baked));

  host.cameraTrack = {
    nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 12, convergeId: 'g1' }],
  };
  host.subtitles = [{ id: 's1', time: 4, duration: 6, speaker: 'A', text: '短字幕' }];
  const combatCues = [{ cueId: 's1', captionId: 's1', start: 4, end: 10.2, speaker: 'A', text: '需要延长战斗动作的台词' }];

  const beforeStatus = inspectW10DerivedArtifacts(host);
  ok('7 前置：战斗接触派生已 bake 且当前有效',
    beforeStatus.summary.current >= 1
    && beforeStatus.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'current'),
    JSON.stringify(beforeStatus.summary));

  const plan = buildMacroPlaybackAutoPlan(host, {
    convergeId: 'g1',
    cues: combatCues,
    bindings: [{ cueIds: ['s1'], nodeId: pair.attackNodeId, targetType: 'track' }],
  });
  ok('7 无播放策略的关键表演生成 holdNodeTail 操作',
    plan.operations.some((op) => op.op === 'timing.holdNodeTail'),
    JSON.stringify(plan.operations.map((op) => op.op)));

  const applied = applyMacroPlaybackAutoPlan(host, plan, {
    allowConfirmation: true,
    allowRipple: true,
  });
  ok('7 自动应用成功并携带 W10 派生影响报告',
    applied.ok === true
    && applied.derivedImpact?.schema === 'voxel.w9-derived-impact/v1'
    && applied.derivedImpact.summary.impactedEdges >= 1,
    JSON.stringify({ ok: applied.ok, code: applied.code, impact: applied.derivedImpact }));
  ok('7 影响项归因到被修改动作所在战斗边并建议显式 rebake',
    applied.derivedImpact.impacted.some((item) => item.edgeId === pair.edgeId)
    && applied.derivedImpact.suggestion?.method === 'combat.repairDerived'
    && applied.derivedImpact.autoRepair === false,
    JSON.stringify({
      impacted: applied.derivedImpact?.impacted,
      suggestion: applied.derivedImpact?.suggestion,
    }));

  const afterStatus = inspectW10DerivedArtifacts(host);
  ok('7 报告后不自动 rebake，旧派生仍为 stale',
    afterStatus.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify(afterStatus.summary));

  const repaired = repairW10DerivedArtifactsForHost(host, {
    rebakeStale: true,
    edgeIds: [pair.edgeId],
  });
  ok('7 显式 repair-derived 按当前播放接触重烘焙并恢复 current',
    repaired.ok === true
    && repaired.repairSummary?.rebake === 1
    && repaired.after?.summary?.current === 1
    && repaired.after?.summary?.stale === 0,
    JSON.stringify({ ok: repaired.ok, summary: repaired.after?.summary, code: repaired.code }));
}

console.log('H. 无显式组时使用整条时间线作用域，多汇流组不再一刀切阻断');
{
  const host = makeHost();
  host.cameraTrack.nodes.push({
    id: 'g2', type: 'group', subjects: 'A', time: 12, duration: 2, convergeId: 'g2',
  });
  const globalCues = [
    { cueId: 's1', captionId: 's1', start: 4, end: 9.2, speaker: 'A', text: '需要延长动作的第一句台词' },
    { cueId: 's2', captionId: 's2', start: 20, end: 21, speaker: 'B', text: '没有对应动作或镜头的第二句' },
  ];

  const plan = buildMacroPlaybackAutoPlan(host, { cues: globalCues });
  ok('8 默认计划标记为 timeline-global', plan.scope === 'timeline-global', plan.scope);
  ok('8 多个汇流组不再产生 multiple-groups 阻断',
    plan.applyBlockedReason !== 'multiple-groups-sequential-ripple-unsupported'
    && plan.applyBlockedReason !== 'group-window-unresolved',
    JSON.stringify({ reason: plan.applyBlockedReason, status: plan.status }));
  ok('8 可绑定台词仍生成时长候选',
    plan.operations.some((op) => [
      'timing.setNodeDuration',
      'timing.holdNodeTail',
      'timing.setPlaybackPolicy',
    ].includes(op.op) && op.target?.id === 'a1'),
    JSON.stringify(plan.operations.map((op) => ({ op: op.op, target: op.target?.id }))));
  ok('8 无法绑定的台词以冲突暴露但不伪装成已应用',
    plan.conflicts.some((c) => String(c.code).startsWith('binding-')),
    JSON.stringify(plan.conflicts.map((c) => c.code)));

  const applied = applyMacroPlaybackAutoPlan(host, plan, {
    allowConfirmation: true,
    allowRipple: true,
  });
  ok('8 已生成的时长操作可在授权后提交，歧义 cue 不阻断同批其他候选',
    applied.ok === true,
    JSON.stringify({ ok: applied.ok, code: applied.code, message: applied.message }));
}

console.log('I. 起点晚于 cue 的动作应用后重算幂等，不重复叠加头部偏移');
{
  const host = makeHost();
  const action = host.tracks[0].nodes[0];
  action.time = 4.4;
  action.duration = 2;
  host.cameraTrack.nodes[0].duration = 12;
  const cues = [{ cueId: 'late-start', captionId: 's1', start: 4, end: 7, speaker: 'A', text: '三秒台词' }];

  const first = buildMacroPlaybackAutoPlan(host, { cues });
  const durationOp = first.operations.find((op) => [
    'timing.setNodeDuration',
    'timing.holdNodeTail',
    'timing.setPlaybackPolicy',
  ].includes(op.op) && op.target?.id === 'a1');
  ok('9 首次只按尾端缺口生成 2.6s 候选',
    durationOp && Math.abs(durationOp.args.duration - 2.6) < 1e-6,
    JSON.stringify(durationOp?.args));

  const applied = applyMacroPlaybackAutoPlan(host, first, {
    allowConfirmation: true,
    allowRipple: true,
  });
  ok('9 首次应用成功', applied.ok === true, JSON.stringify({ code: applied.code, message: applied.message }));
  ok('9 动作实际时长为 2.6s', Math.abs(host.tracks[0].nodes[0].duration - 2.6) < 1e-6);

  const second = buildMacroPlaybackAutoPlan(host, { cues });
  const secondDurationOps = second.operations.filter((op) => [
    'timing.setNodeDuration',
    'timing.holdNodeTail',
    'timing.setPlaybackPolicy',
  ].includes(op.op) && op.target?.id === 'a1');
  ok('9 应用后重算不再生成延长操作（旧缺陷会再要 0.4s）',
    secondDurationOps.length === 0,
    JSON.stringify(secondDurationOps.map((op) => ({ op: op.op, args: op.args }))));
}

console.log('J. 多句连续 ripple：后一句基于前一句顺延结果，整批应用后重算零增量');
{
  const host = makeHost();
  host.tailDuration = 22;
  const a1 = host.tracks[0].nodes[0];
  Object.assign(a1, {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 2,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  });
  host.tracks[0].nodes.push(
    { id: 'a2', characterId: 'A', type: 'idle', time: 6.5, duration: 1, convergeId: 'g1' },
    { id: 'a3', characterId: 'A', type: 'idle', time: 10, duration: 1, convergeId: 'g1' },
  );
  host.cameraTrack.nodes[0].duration = 16;
  host.subtitles = [
    { id: 's1', time: 4, duration: 3, speaker: 'A', text: '第一句' },
    { id: 's2', time: 8, duration: 3, speaker: 'A', text: '第二句' },
  ];
  const cues = [
    { cueId: 's1', captionId: 's1', start: 4, end: 7, speaker: 'A', text: '第一句' },
    { cueId: 's2', captionId: 's2', start: 8, end: 11, speaker: 'A', text: '第二句' },
  ];
  const bindings = [
    { cueIds: ['s1'], nodeId: 'a1', targetType: 'track' },
    { cueIds: ['s2'], nodeId: 'a2', targetType: 'track' },
  ];

  const plan = buildMacroPlaybackAutoPlan(host, { cues, bindings });
  const durationOps = plan.operations.filter((op) => [
    'timing.setNodeDuration',
    'timing.holdNodeTail',
    'timing.setPlaybackPolicy',
  ].includes(op.op));
  const shiftOps = plan.operations.filter((op) => op.op === 'timing.shiftTimelineRange');
  ok('10 两句分别生成时长与下游联动候选，且无重复幂等键',
    plan.scope === 'timeline-global'
    && durationOps.length === 2
    && shiftOps.length >= 2
    && new Set(plan.operations.map((op) => op.idempotencyKey)).size === plan.operations.length,
    JSON.stringify({
      status: plan.status,
      blocked: plan.applyBlockedReason,
      durations: durationOps.map((op) => [op.target.id, op.args.duration]),
      shifts: shiftOps.map((op) => [op.args.delta, op.args.closure?.nodeIds]),
      conflicts: plan.conflicts.map((c) => c.code),
    }));

  const applied = applyMacroPlaybackAutoPlan(host, plan, {
    allowConfirmation: true,
    allowRipple: true,
  });
  ok('10 连续 ripple 同批应用成功', applied.ok === true,
    JSON.stringify({ code: applied.code, message: applied.message, result: applied }));

  const byId = Object.fromEntries(host.tracks[0].nodes.map((n) => [n.id, n]));
  ok('10 第一句延长到 3s，紧邻动作与更后段累计右移（a2=7.0/a3=11.5）',
    Math.abs(byId.a1.duration - 3) < 1e-6
    && Math.abs(byId.a2.time - 7) < 1e-6
    && Math.abs(byId.a2.duration - 4.5) < 1e-6
    && Math.abs(byId.a3.time - 11.5) < 1e-6,
    JSON.stringify({
      a1: [byId.a1.time, byId.a1.duration],
      a2: [byId.a2.time, byId.a2.duration],
      a3: [byId.a3.time, byId.a3.duration],
    }));

  const replay = buildMacroPlaybackAutoPlan(host, { cues, bindings });
  const replayDurationOps = replay.operations.filter((op) => [
    'timing.setNodeDuration',
    'timing.holdNodeTail',
    'timing.setPlaybackPolicy',
  ].includes(op.op));
  ok('10 应用后按原 cue 重算不产生新的延长候选（事务结果与规划收敛）',
    replayDurationOps.length === 0,
    JSON.stringify(replayDurationOps.map((op) => [op.target.id, op.args])));
}

console.log(JSON.stringify({ judgment: 'P-w11-macro-playback-auto-application', passed, failed: 0 }));