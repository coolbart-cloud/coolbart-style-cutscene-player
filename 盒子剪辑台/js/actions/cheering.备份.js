/**
 * cheering — 欢呼动作（情绪类 · 一次性）
 * 弹跳 + 双臂高举 + 身体左右摇摆
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'cheering';
export const category = 'emotion';
export const duration = 2;       // 时长依据：characters.js cheer(duration=2)，update 用 ctx.cheerDuration（action-assets cheer=2.0）
export const isOneShot = true;   // 一次性：cheerElapsed >= cheerDuration 时 state='idle' 收尾
export const isFixed = true;     // 原地欢呼，仅 group.position.y 垂直弹跳（最终复位回 jumpStartY）

// 关键帧（progress 0~1），数值如实提取自 update：
//   双臂高举常量（rotation.x）：shoulder=-π*0.7 全程保持（armBob=sin(p*π*4)*0.08 为 ±0.08 微浮动，取基准常量，同 waving 的 shoulder 常量处理）；
//   head=-0.1 常量（rotation.x）、neck=-0.15 基准（+sin(p*π*8)*0.03 微浮动，取基准）。
//   摆动关节取「起点→峰值→归位」（rotation 轴见括号）：body.z=sin(p*π*4)*0.05（峰值 0.05）、waist.x=sin(p*π*8)*0.03（峰值 0.03）、
//   rightForearm.z=sin(p*π*8)*0.3（峰值 0.3）、leftForearm.z=-sin(p*π*8)*0.3（峰值 -0.3）、rightWrist/leftWrist.x=sin(p*π*8)*0.2（峰值 0.2）。
//   rootY = bounce=(1-cos(p*π*8))*0.15，峰值 0.3（cos=-1 时，理论峰值）。
const KEYFRAMES = [
  { t: 0.0, rightShoulder: -Math.PI * 0.7, leftShoulder: -Math.PI * 0.7, neck: -0.15, head: -0.1, body: 0, waist: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rootY: 0 },
  { t: 0.5, rightShoulder: -Math.PI * 0.7, leftShoulder: -Math.PI * 0.7, neck: -0.15, head: -0.1, body: 0.05, waist: 0.03, rightForearm: 0.3, leftForearm: -0.3, rightWrist: 0.2, leftWrist: 0.2, rootY: 0.3 },
  { t: 1.0, rightShoulder: -Math.PI * 0.7, leftShoulder: -Math.PI * 0.7, neck: -0.15, head: -0.1, body: 0, waist: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rootY: 0 },
];

/**
 * 获取指定进度的关节快照（0~1）
 * 【迁移补全】供 pose-sequence-builder 的 getRegistryPose 调用，
 * 否则 getTransitionActionJoints 会降级到 ACTION_POSE_SNAPSHOTS 静态单帧，失去平滑插值。
 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（弹跳/摇摆往返，对称脉冲近似 sin）
      const out = { root: {
        x: (a.rootX ?? 0) + ((b.rootX ?? 0) - (a.rootX ?? 0)) * ease,
        y: (a.rootY ?? 0) + ((b.rootY ?? 0) - (a.rootY ?? 0)) * ease,
        z: (a.rootZ ?? 0) + ((b.rootZ ?? 0) - (a.rootZ ?? 0)) * ease,
      } };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootX' || k === 'rootY' || k === 'rootZ') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: last.rootX ?? 0, y: last.rootY ?? 0, z: last.rootZ ?? 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't' || k === 'rootX' || k === 'rootY' || k === 'rootZ') continue;
    out[k] = last[k];
  }
  return out;
}

export function update(ctx, dt) {
  ctx.cheerElapsed += dt;
  const p = ctx.cheerElapsed / ctx.cheerDuration;
  // v4: 用(1-cos)/2替代abs(sin)消除V形尖角，弹跳更自然
  const bounce = (1 - Math.cos(p * Math.PI * 8)) * 0.15;
  ctx.group.position.y = (ctx.jumpStartY ?? ctx.group.position.y) + bounce;
  // 双臂高举（通过肩关节）— 加入轻微上下浮动
  const armBase = -Math.PI * 0.7;
  const armBob = Math.sin(p * Math.PI * 4) * 0.08;
  ctx.rightShoulderPivot.rotation.x = armBase + armBob;
  ctx.leftShoulderPivot.rotation.x = armBase + armBob;
  // 前臂摆动
  ctx.rightForearmPivot.rotation.z = Math.sin(p * Math.PI * 8) * 0.3;
  ctx.leftForearmPivot.rotation.z = -Math.sin(p * Math.PI * 8) * 0.3;
  // 腕关节上下
  ctx.rightWristPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.2;
  ctx.leftWristPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.2;
  // 头部上仰 — 加入跟随弹跳的微动
  ctx.neckPivot.rotation.x = -0.15 + Math.sin(p * Math.PI * 8) * 0.03;
  ctx.headPivot.rotation.x = -0.1;
  // 身体左右摇摆
  ctx.bodyPivot.rotation.z = Math.sin(p * Math.PI * 4) * 0.05;
  // v4: 腰部跟随弹跳微弯
  ctx.waistPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.03;

  if (ctx.cheerElapsed >= ctx.cheerDuration) {
    ctx.state = 'idle';
    ctx.group.position.y = ctx.jumpStartY ?? ctx.group.position.y;
    ctx._resetPose();
    // P5: 动作结束时自动关闭情绪混合空间
    if (ctx._emotionBlendSpace.active) {
      ctx.setEmotionBlend(null);
    }
  }
}
