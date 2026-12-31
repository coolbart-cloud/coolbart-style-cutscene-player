/**
 * pointing — 指向动作（社交类 · 一次性）
 * 左臂前伸 + 颈部头部跟随指向
 * 左右口径：本文件所有「左/右」= 角色自身解剖侧，与关节键前缀同名（left* ↔ 左）。
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'pointing';
export const category = 'social';
export const duration = 2;       // 时长依据：characters.js point(duration=2)，update 用 ctx.pointDuration（action-assets point=2.0）
export const isOneShot = true;   // 一次性：pointElapsed >= pointDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地指向，无 group 位移

// 关键帧（progress 0~1），数值如实提取自 update 的 point=sin(min(p,1)*π*0.5) 各系数：
//   point 为「半段 sin」（p∈[0,1] 单调 0→1），峰值在 p=1（前伸到位），随后由 finishToIdle 在动作外复位，
//   故取「起点→目标」两端点（单调前伸，无自然归零帧，同 sitting 的两端点模型）。
//   各关节均为 rotation.x，取值 = point × 系数：leftShoulder -1.2、leftArm -0.3、leftForearm -0.1、leftWrist -0.05、neck -0.1。
const KEYFRAMES = [
  { t: 0.0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, neck: 0 },
  { t: 1.0, leftShoulder: -1.2, leftArm: -0.3, leftForearm: -0.1, leftWrist: -0.05, neck: -0.1 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（右臂前伸，近似 sin(p*π/2) 缓入缓出）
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
  ctx.pointElapsed += dt;
  const p = ctx.pointElapsed / ctx.pointDuration;
  // 左臂前伸（肩+臂+腕）
  const point = Math.sin(Math.min(p, 1) * Math.PI * 0.5);
  ctx.leftShoulderPivot.rotation.x = -point * 1.2;
  ctx.leftArmPivot.rotation.x = -point * 0.3;
  ctx.leftForearmPivot.rotation.x = -point * 0.1;
  ctx.leftWristPivot.rotation.x = -point * 0.05;
  // 颈部+头部跟随指向
  ctx.neckPivot.rotation.x = -point * 0.1;

  if (ctx.pointElapsed >= ctx.pointDuration) {
    finishToIdle(ctx);
  }
}
