/**
 * bowing — 鞠躬动作（社交类 · 一次性）
 * 弯腰鞠躬（腰部）+ 颈部头部跟随 + 膝盖微弯
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'bowing';
export const category = 'social';
export const duration = 1.5;     // 时长依据：characters.js bow(duration=1.5)，update 用 ctx.bowDuration（action-assets bow=1.5）
export const isOneShot = true;   // 一次性：bowElapsed >= bowDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地鞠躬，无 group 位移

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 bow=sin(min(p,1)*π)*0.6 各系数：
//   峰值在 p=0.5（bow=0.6）；各关节均为 rotation.x，取值 = bow × 系数：
//   body 1.0（0.6）、neck 0.3（0.18）、head 0.2（0.12）、rightArm/leftArm 0.2（0.12）、rightLeg/leftLeg 0.1（0.06）。
const KEYFRAMES = [
  { t: 0.0, body: 0, neck: 0, head: 0, rightArm: 0, leftArm: 0, rightLeg: 0, leftLeg: 0 },
  { t: 0.5, body: 0.6, neck: 0.18, head: 0.12, rightArm: 0.12, leftArm: 0.12, rightLeg: 0.06, leftLeg: 0.06 },
  { t: 1.0, body: 0, neck: 0, head: 0, rightArm: 0, leftArm: 0, rightLeg: 0, leftLeg: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（鞠躬下探-回正，对称脉冲近似 sin）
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
  ctx.bowElapsed += dt;
  const p = ctx.bowElapsed / ctx.bowDuration;
  // 弯腰鞠躬（通过腰部）
  const bow = Math.sin(Math.min(p, 1) * Math.PI) * 0.6;
  ctx.bodyPivot.rotation.x = bow;
  // 颈部跟随
  ctx.neckPivot.rotation.x = bow * 0.3;
  // 头部低垂
  ctx.headPivot.rotation.x = bow * 0.2;
  // 手臂自然下垂
  ctx.rightArmPivot.rotation.x = bow * 0.2;
  ctx.leftArmPivot.rotation.x = bow * 0.2;
  // 膝盖微弯
  ctx.rightLegPivot.rotation.x = bow * 0.1;
  ctx.leftLegPivot.rotation.x = bow * 0.1;

  if (ctx.bowElapsed >= ctx.bowDuration) {
    finishToIdle(ctx);
  }
}
