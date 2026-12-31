/**
 * shrugging — 耸肩动作（社交类 · 一次性）
 * 肩关节上耸（核心展示）+ 手臂微外张
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'shrugging';
export const category = 'social';
export const duration = 1;       // 时长依据：characters.js shrug(duration=1)，update 用 ctx.shrugDuration（action-assets shrug=1.0）
export const isOneShot = true;   // 一次性：shrugElapsed >= shrugDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地耸肩，无 group 位移（bodyPivot.position.y 为躯干位移，无快照通道，见下注释）

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 shrug=sin(min(p,1)*π) 各系数：
//   峰值在 p=0.5（shrug=1）。rightShoulder/leftShoulder/rightArm/leftArm 为 rotation.z、
//   rightForearm/leftForearm 为 rotation.x；取值 = shrug × 系数：
//   rightShoulder +0.4、leftShoulder -0.4、rightArm +0.2、leftArm -0.2、rightForearm/leftForearm +0.3。
//   neckPivot.rotation.z = sin(ctx._time*3)*0.05 为时间摆动（非 progress 相关），无进度关键帧意义，忽略；
//   bodyPivot.position.y = shrug*0.05 为躯干位移，无快照通道，忽略（注释说明）。
const KEYFRAMES = [
  { t: 0.0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0 },
  { t: 0.5, rightShoulder: 0.4, leftShoulder: -0.4, rightArm: 0.2, leftArm: -0.2, rightForearm: 0.3, leftForearm: 0.3 },
  { t: 1.0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（耸肩上耸-回正，对称脉冲近似 sin）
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
  ctx.shrugElapsed += dt;
  const p = ctx.shrugElapsed / ctx.shrugDuration;
  const shrug = Math.sin(Math.min(p, 1) * Math.PI);
  // 肩关节上耸（核心展示）
  ctx.rightShoulderPivot.rotation.z = shrug * 0.4;
  ctx.leftShoulderPivot.rotation.z = -shrug * 0.4;
  // 手臂微微外张
  ctx.rightArmPivot.rotation.z = shrug * 0.2;
  ctx.leftArmPivot.rotation.z = -shrug * 0.2;
  // 前臂微弯
  ctx.rightForearmPivot.rotation.x = shrug * 0.3;
  ctx.leftForearmPivot.rotation.x = shrug * 0.3;
  // 头部微侧
  ctx.neckPivot.rotation.z = Math.sin(ctx._time * 3) * 0.05;
  // 嘴部动作不可用，但身体微动
  ctx.bodyPivot.position.y = shrug * 0.05;

  if (ctx.shrugElapsed >= ctx.shrugDuration) {
    finishToIdle(ctx);
  }
}
