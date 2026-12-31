/**
 * looking_around — 环顾动作（社交类 · 一次性）
 * 颈部Y轴旋转360度 + X轴微动
 */
import { finishToIdle } from './_context.js?v=202612292140';

export const id = 'looking_around';
export const category = 'social';
export const duration = 3;       // 时长依据：characters.js lookAround(duration=3)，update 用 ctx.lookAroundDuration（action-assets look_around=3.0）
export const isOneShot = true;   // 一次性：lookAroundElapsed >= lookAroundDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地环顾，无 group 位移

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 各 sin 系数：
//   neck 取 rotation.y（颈部 Y 轴环顾，主导）sin(p*π*2)*0.8 幅度 0.8（p=0.5 峰值）；
//   head 取 rotation.x sin(p*π*4)*0.05 幅度 0.05；
//   neck 的 rotation.x（sin(p*π*6)*0.1 微动）与主导 Y 轴共用 neck 通道，无独立快照轴，忽略（注释说明）。
const KEYFRAMES = [
  { t: 0.0, neck: 0, head: 0 },
  { t: 0.5, neck: 0.8, head: 0.05 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（环顾转-回正，对称脉冲近似 sin）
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
  ctx.lookAroundElapsed += dt;
  const p = ctx.lookAroundElapsed / ctx.lookAroundDuration;
  // 颈部Y轴旋转360度 + X轴微动
  ctx.neckPivot.rotation.y = Math.sin(p * Math.PI * 2) * 0.8;
  ctx.neckPivot.rotation.x = Math.sin(p * Math.PI * 6) * 0.1;
  ctx.headPivot.rotation.x = Math.sin(p * Math.PI * 4) * 0.05;

  if (ctx.lookAroundElapsed >= ctx.lookAroundDuration) {
    finishToIdle(ctx);
  }
}
