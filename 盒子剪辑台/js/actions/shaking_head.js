/**
 * shaking_head — 摇头动作（社交类 · 一次性）
 * 颈部左右摇（独立于身体）
 */
import { finishToIdle } from './_context.js?v=202612292140';

export const id = 'shaking_head';
export const category = 'social';
export const duration = 1;       // 时长依据：characters.js shakeHead(duration=1)，update 用 ctx.shakeHeadDuration（action-assets shake_head=1.0）
export const isOneShot = true;   // 一次性：shakeHeadElapsed >= shakeHeadDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地摇头，无 group 位移

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 shake=sin(p*π*6)*0.3 各系数：
//   代表性「左右 yaw」峰值取幅度 0.3（p=0.5）；各关节均为 rotation.y：
//   neck 1.0（0.3）、head 0.3（0.09）。
const KEYFRAMES = [
  { t: 0.0, neck: 0, head: 0 },
  { t: 0.5, neck: 0.3, head: 0.09 },
  { t: 1.0, neck: 0, head: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（摇头左右-回正，对称脉冲近似 sin）
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't') continue;
    out[k] = last[k];
  }
  return out;
}

export function update(ctx, dt) {
  ctx.shakeHeadElapsed += dt;
  const p = ctx.shakeHeadElapsed / ctx.shakeHeadDuration;
  // 颈部左右摇（独立于身体）
  const shake = Math.sin(p * Math.PI * 6) * 0.3;
  ctx.neckPivot.rotation.y = shake;
  ctx.headPivot.rotation.y = shake * 0.3;

  if (ctx.shakeHeadElapsed >= ctx.shakeHeadDuration) {
    finishToIdle(ctx);
  }
}
