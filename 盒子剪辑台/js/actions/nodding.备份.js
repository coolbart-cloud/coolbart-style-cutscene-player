/**
 * nodding — 点头动作（社交类 · 一次性）
 * 颈部上下运动（独立于头部）
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'nodding';
export const category = 'social';
export const duration = 1;       // 时长依据：characters.js nod(duration=1)，update 用 ctx.nodDuration（action-assets nod=1.0）
export const isOneShot = true;   // 一次性：nodElapsed >= nodDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地点头，无 group 位移

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 nod=sin(p*π*4)*0.25 各系数：
//   代表性「头前屈」峰值取幅度 0.25（p=0.5）；各关节均为 rotation.x：
//   neck 1.0（0.25）、head 0.4（0.1）。
const KEYFRAMES = [
  { t: 0.0, neck: 0, head: 0 },
  { t: 0.5, neck: 0.25, head: 0.1 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（点头下探-回正，对称脉冲近似 sin）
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
  ctx.nodElapsed += dt;
  const p = ctx.nodElapsed / ctx.nodDuration;
  // 颈部上下运动（独立于头部）
  const nod = Math.sin(p * Math.PI * 4) * 0.25;
  ctx.neckPivot.rotation.x = nod;
  ctx.headPivot.rotation.x = nod * 0.4;

  if (ctx.nodElapsed >= ctx.nodDuration) {
    finishToIdle(ctx);
  }
}
