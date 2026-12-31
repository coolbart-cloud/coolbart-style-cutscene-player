/**
 * P-w10-playback-planning-seam.mjs — WP10 播放语义接入投影与既有对白节奏规划器。
 *
 * 验证：
 * 1. projectTimeline 只读携带非 legacy playback 的 W11 编译窗口，legacy 不制造噪声；
 * 2. 旧四动作的显式策略仍带 legacy-route-policy-not-consumed warning；
 * 3. dialogue-timing-plan 的 gap 消费投影 playback 信息；
 * 4. 默认模式不启用 setPlaybackPolicy；keyed 动作按 WP19-3 合同安全走 timing.holdNodeTail，并消费投影 playback 信息；
 *    - 已有可消费策略 -> timing.setPlaybackPolicy（duration 同事务，保留策略）；
 *    - 无策略的关键表演 -> timing.holdNodeTail（自然速度+末帧保持，不拉伸）；
 *    - 不可消费的旧四动作策略不误切 W11 op，按 WP19-3 安全走 timing.holdNodeTail；
 * 5. CLI / serve 参数透传存在，且 CLI plan/apply 能真实写入 duration+playback。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { planTimingCommand, applyTimingCommand, buildTimingPlanForHost } from '../lib/cli-timing.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { buildDialogueTimingPlan } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import { compilePlaybackTimeMap } from '../js/playback-time-map.mjs?v=202612292140';
import { resolvePlaybackCompileArgs, LEGACY_POLICY_UNCONSUMED_WARNING } from '../js/playback-compile-context.mjs?v=202612292140';
import { applyTimingBatch } from '../js/timing-batch-transaction.mjs?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.mjs');
const SRT = ['1', '00:00:04,000 --> 00:00:09,200', 'A：这句台词需要延长一点二秒', ''].join('\n');

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function hostFixture(action) {
  return {
    tracks: [{ id: 'A', characterId: 'A', position: [0, 0, 0], nodes: [action] }],
    cameraTrack: { nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }] },
    subtitles: [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }],
    dependencies: [],
    tailDuration: 15,
    invalidatePlaybackCache() {},
  };
}

function projectText(action) {
  const { player } = createHeadlessCutPlayer();
  const host = hostFixture(action);
  player.tailDuration = host.tailDuration;
  player.tracks = host.tracks;
  player.cameraTrack = host.cameraTrack;
  player.subtitles = host.subtitles;
  return JSON.stringify(player.exportProjectDocument({ name: 'wp10-playback-planning' }), null, 2);
}

function planForHost(host, action, options = {}) {
  const projection = projectTimeline(host);
  return {
    projection,
    plan: buildDialogueTimingPlan({
      projection,
      cues: [{ cueId: 's1', start: 4, end: 9.2, speaker: 'A', text: '长台词' }],
      nodes: [action],
      binding: { nodeId: action.id, targetType: 'track' },
    }, { convergeId: 'g1', ...options }),
  };
}

// ── 1. 投影：非 legacy 策略携带 W11 编译窗口 ───────────────────────────
console.log('A. projectTimeline 只读携带 W11 编译窗口');
{
  const action = {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 5,
    playback: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.06 }, convergeId: 'g1',
  };
  const host = hostFixture(action);
  const before = JSON.stringify(host);
  const projection = projectTimeline(host);
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a1');
  const policy = { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.06, tail: 'hold-last' };
  const directArgs = resolvePlaybackCompileArgs({ ...action, playback: policy });
  const direct = compilePlaybackTimeMap({ ...directArgs, windowDuration: 5, policy });

  ok('1 投影不改写源 host（只读）', JSON.stringify(host) === before);
  ok('1 动作区间携带 playbackCompiled 且可用',
    interval?.playbackCompiled?.available === true && interval.playbackCompiled.ok === true,
    JSON.stringify(interval?.playbackCompiled));
  ok('1 投影编译接触窗与 W11 唯一内核一致',
    Math.abs(interval.playbackCompiled.contactWindow - direct.contactWindow) < 1e-6,
    `${interval.playbackCompiled.contactWindow} vs ${direct.contactWindow}`);
  ok('1 投影编译冻结窗与 W11 唯一内核一致',
    Math.abs(interval.playbackCompiled.freezeWindow.start - direct.freezeWindow.start) < 1e-6
    && Math.abs(interval.playbackCompiled.freezeWindow.end - direct.freezeWindow.end) < 1e-6);
  ok('1 投影保留窗口起点/终点与末帧保持起点',
    interval.start === 4 && interval.end === 9 && Math.abs(interval.playbackCompiled.tailStartW - direct.tailStartW) < 1e-6
    && interval.playbackCompiled.windowDuration === 5);
  ok('1 投影携带源时长与来源诊断',
    Math.abs(interval.playbackCompiled.clipDuration - direct.clipDuration) < 1e-6
    && interval.playbackCompiled.clipSource === 'registry' && interval.playbackCompiled.phaseSource === 'hitAt');
}

// ── 2. legacy 默认不制造编译噪声 ──────────────────────────────────────
console.log('B. legacy 不制造 playbackCompiled 噪声');
{
  const action = { id: 'a2', characterId: 'A', type: 'thrust_step', time: 4, duration: 5, convergeId: 'g1' };
  const projection = projectTimeline(hostFixture(action));
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a2');
  ok('2 legacy 投影 playbackCompiled 为 null', interval?.playbackCompiled === null);
  ok('2 legacy 线性窗口保持不变', interval.start === 4 && interval.end === 9 && interval.duration === 5);
}

// ── 3. 旧四动作显式策略仍保留诊断 warning ──────────────────────────────
console.log('C. 旧四动作显式策略带不可消费 warning');
{
  const action = {
    id: 'a3', characterId: 'A', type: 'throw_light', time: 4, duration: 5,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  };
  const { plan, projection } = planForHost(hostFixture(action), action, { usePlaybackPolicies: true });
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a3');
  ok('3 投影编译结果保留 legacy warning',
    interval?.playbackCompiled?.warnings?.includes(LEGACY_POLICY_UNCONSUMED_WARNING),
    JSON.stringify(interval?.playbackCompiled?.warnings));
  ok('3 规划器不把旧四动作误切为 W11 setPlaybackPolicy',
    plan.operations.every((op) => op.op !== 'timing.setPlaybackPolicy'),
    JSON.stringify(plan.operations.map((op) => op.op)));
  // WP21-0 基线归因（2026-12-26）：WP19-3 后 keyed/道具动作（含旧四动作）在策略不可消费时
  // 由 duration-contract 统一安全落 timing.holdNodeTail，不再直接 setNodeDuration（会压缩作者事件相位）。
  // 原断言“仍走 setNodeDuration”是 WP10 时代基线，已过期；此处钉住当前合同：不误切 setPlaybackPolicy，
  // 且走安全 holdNodeTail 写入时长（duration/delta 仍正确）。
  ok('3 旧四动作策略不可消费时安全走 timing.holdNodeTail',
    plan.operations.some((op) => op.op === 'timing.holdNodeTail'),
    JSON.stringify(plan.operations.map((op) => op.op)));
  {
    const op = plan.operations.find((item) => item.op === 'timing.holdNodeTail');
    ok('3 holdNodeTail 携带目标 duration 与 delta',
      op?.args?.duration === 5.2 && Math.abs((op?.args?.delta ?? 0) - 0.2) < 1e-6,
      JSON.stringify(op?.args));
  }
}

// ── 4. 规划器默认模式：不切 W11 显式策略，keyed 安全走 holdNodeTail ─────────
console.log('D. 默认模式走 holdNodeTail 且不切 setPlaybackPolicy，并消费投影 playback 信息');
{
  const action = {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  };
  const { plan, projection } = planForHost(hostFixture(action), action);
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a1');
  const op = plan.operations.find((item) => item.op === 'timing.holdNodeTail');
  ok('4 默认走 timing.holdNodeTail 且不生成 setPlaybackPolicy',
    !!op && plan.operations.every((item) => item.op !== 'timing.setPlaybackPolicy'),
    JSON.stringify(plan.operations.map((item) => item.op)));
  ok('4 gap 携带投影 playback 摘要',
    plan.gaps[0].playback?.available === true
    && Math.abs(plan.gaps[0].playback.contactWindow - interval.playbackCompiled.contactWindow) < 1e-6
    && Math.abs(plan.gaps[0].playback.tailStartW - interval.playbackCompiled.tailStartW) < 1e-6,
    JSON.stringify(plan.gaps[0].playback));
}

// ── 5. usePlaybackPolicies：已有策略 -> setPlaybackPolicy 同事务写 duration ─
console.log('E. usePlaybackPolicies 保留已有策略并同事务写 duration');
{
  const action = {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  };
  const { plan, projection } = planForHost(hostFixture(action), action, { usePlaybackPolicies: true });
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a1');
  const op = plan.operations.find((item) => item.op === 'timing.setPlaybackPolicy');
  ok('5 生成 timing.setPlaybackPolicy', !!op, JSON.stringify(plan.operations.map((item) => item.op)));
  ok('5 duration 同事务到 5.2', op.args.duration === 5.2 && op.args.delta === 1.2);
  ok('5 保留 hold-tail 策略且规范化', op.args.playback.mode === 'hold-tail'
    && op.args.playback.rate === 1 && op.args.playback.hitstopSeconds === 0.1);
  ok('5 reason 记录 contact/freeze/tailStartW',
    !!op.reason.playback
    && Math.abs(op.reason.playback.contactWindow - interval.playbackCompiled.contactWindow) < 1e-6
    && Math.abs(op.reason.playback.tailStartW - interval.playbackCompiled.tailStartW) < 1e-6
    && op.reason.playback.freezeWindow?.start != null);
  ok('5 没有起点>=boundary 的下游时不生成伪造 ripple 候选',
    plan.operations.every((item) => item.op !== 'timing.shiftTimelineRange'),
    JSON.stringify(plan.operations.map((item) => item.op)));
}

// ── 6. usePlaybackPolicies：无策略的关键表演 -> holdNodeTail ─────────────
console.log('F. usePlaybackPolicies 关键表演无策略时改 holdNodeTail');
{
  const action = { id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4, convergeId: 'g1' };
  const { plan, projection } = planForHost(hostFixture(action), action, { usePlaybackPolicies: true });
  const interval = projection.effective.tracks.find((item) => item.sourceNodeId === 'a1');
  const op = plan.operations.find((item) => item.op === 'timing.holdNodeTail');
  ok('6 无显式策略时投影不带 palette', interval.playbackCompiled === null);
  ok('6 生成 timing.holdNodeTail', !!op, JSON.stringify(plan.operations.map((item) => item.op)));
  ok('6 holdNodeTail 携带 duration=5.2', op.args.duration === 5.2 && op.args.delta === 1.2);
  ok('6 reason 说明保持作者事件相位+末帧保持',
    op.reason.playback?.mode === 'hold-tail'
    && /保持作者事件相位|末帧保持/.test(op.reason.playback?.reason || ''));
}

// ── 7. 真实事务执行：plan -> applyTimingBatch 写入 duration + playback ──
console.log('G. 批次事务执行候选并回读');
{
  const action = {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  };
  const host = hostFixture(action);
  const { plan } = planForHost(host, action, { usePlaybackPolicies: true });
  const res = applyTimingBatch(host, plan.operations, { allowRipple: true });
  const node = host.tracks[0].nodes[0];
  ok('7 批次执行成功', res?.ok === true, JSON.stringify(res?.error || res));
  ok('7 节点 duration 写到 5.2', Math.abs(node.duration - 5.2) < 1e-6, String(node.duration));
  ok('7 节点 playback 保持 hold-tail', node.playback?.mode === 'hold-tail');
  const after = projectTimeline(host).effective.tracks.find((item) => item.sourceNodeId === 'a1');
  ok('7 重新投影的窗口尾随 duration=5.2',
    after.end === 9.2 && after.playbackCompiled?.windowDuration === 5.2);
}

// ── 8. CLI plan/apply 透传与真实进程参数 ───────────────────────────────
console.log('H. CLI plan/apply 与 serve 参数透传');
{
  const action = {
    id: 'a1', characterId: 'A', type: 'thrust_step', time: 4, duration: 4,
    playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  };
  const text = projectText(action);
  const planned = planTimingCommand(text, {
    srtText: SRT, converge: 'g1', binding: { nodeId: 'a1', targetType: 'track' }, usePlaybackPolicies: true,
  });
  ok('8 planTimingCommand 透传 usePlaybackPolicies',
    planned.code === 0
    && planned.result.options.usePlaybackPolicies === true
    && planned.result.plan.operations.some((item) => item.op === 'timing.setPlaybackPolicy'),
    planned.stdout?.slice(0, 400));

  // CLI 一次性 apply 重新导入工程时，宏生成的相机/字幕 ID 可能不稳定；
  // 这里只选 duration+playback 同事务 op 验证真实写盘（ripple 已在 G 用同一批次直验）。
  const durationKey = planned.result.plan.operations.find((item) => item.op === 'timing.setPlaybackPolicy')?.idempotencyKey;
  const applied = applyTimingCommand(text, JSON.stringify(planned.result), {
    selectedKeys: [durationKey], allowRipple: true,
  });
  ok('8 applyTimingCommand 成功写入并重导入验证',
    applied.code === 0 && applied.result.applied === true && applied.result.verification?.ok === true,
    applied.stdout?.slice(0, 500));
  ok('8 输出工程保留 playback hold-tail 且 duration=5.2',
    /"duration": 5\.2/.test(applied.result.documentText)
    && /"mode": "hold-tail"/.test(applied.result.documentText));

  const { player } = createHeadlessCutPlayer(text);
  const defaultBuilt = buildTimingPlanForHost(player, {
    srtText: SRT, converge: 'g1', binding: { nodeId: 'a1', targetType: 'track' },
  });
  ok('8 buildTimingPlanForHost 默认不启用 playback 显式策略 op（keyed 安全走 holdNodeTail）',
    defaultBuilt.ok === true
    && defaultBuilt.plan.operations.some((item) => item.op === 'timing.holdNodeTail')
    && defaultBuilt.plan.operations.every((item) => item.op !== 'timing.setPlaybackPolicy'));
  const playbackBuilt = buildTimingPlanForHost(player, {
    srtText: SRT, converge: 'g1', binding: { nodeId: 'a1', targetType: 'track' }, usePlaybackPolicies: true,
  });
  ok('8 buildTimingPlanForHost 透传 usePlaybackPolicies',
    playbackBuilt.ok === true
    && playbackBuilt.plan.operations.some((item) => item.op === 'timing.setPlaybackPolicy'));

  const serveSrc = fs.readFileSync(path.join(ROOT, 'lib', 'cli-project-serve.mjs'), 'utf8');
  ok('8 serve timing.plan 透传 p.usePlaybackPolicies',
    /usePlaybackPolicies:\s*p\.usePlaybackPolicies === true/.test(serveSrc));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp10-cli-'));
  const projectPath = path.join(dir, 'scene.voxel.json');
  const srtPath = path.join(dir, 'scene.srt');
  fs.writeFileSync(projectPath, text);
  fs.writeFileSync(srtPath, SRT);
  const run = spawnSync(process.execPath, [
    CLI, 'timing', 'plan', projectPath, '--srt', srtPath, '--group', 'g1', '--use-playback-policies', '--json',
  ], { cwd: ROOT, encoding: 'utf8' });
  let parsed = null;
  try { parsed = JSON.parse(run.stdout); } catch {}
  ok('8 真实 CLI --use-playback-policies 进程参数生效',
    run.status === 0 && parsed?.ok === true
    && parsed.options?.usePlaybackPolicies === true
    && parsed.plan?.operations?.some((item) => item.op === 'timing.setPlaybackPolicy'),
    `${run.status} ${run.stdout?.slice(0, 400)} ${run.stderr?.slice(0, 200)}`);
}

console.log(JSON.stringify({ judgment: 'P-w10-playback-planning-seam', passed, failed: 0 }));