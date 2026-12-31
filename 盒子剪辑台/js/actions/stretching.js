/**
 * stretching — 拉伸动作（情绪类 · 一次性）
 * 双臂上举伸展 + 腰部后仰 + 微踮脚
 */
import { finishToIdle } from './_context.js?v=202612292140';

export const id = 'stretching';
export const category = 'emotion';
export const duration = 2;       // 时长依据：characters.js stretch(duration=2)，update 用 ctx.stretchDuration（action-assets stretch=2.0）
export const isOneShot = true;   // 一次性：stretchElapsed >= stretchDuration 时 finishToIdle 回 idle
export const isFixed = true;     // 原地伸展，无 group 位移（微踮脚通过 ankle 关节，无位移通道）

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 stretch=sin(min(p,1)*π) 各系数：
//   峰值在 p=0.5（stretch=1）；各关节均为 rotation.x，取值 = stretch × 系数：
//   rightShoulder/leftShoulder -π*0.8、rightForearm/leftForearm -0.1、rightWrist/leftWrist +0.15、
//   body -0.1、waist -0.05、neck -0.2、head -0.15、rightAnkle/leftAnkle -0.15。
const KEYFRAMES = [
  { t: 0.0, rightShoulder: 0, leftShoulder: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, body: 0, waist: 0, neck: 0, head: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.5, rightShoulder: -Math.PI * 0.8, leftShoulder: -Math.PI * 0.8, rightForearm: -0.1, leftForearm: -0.1, rightWrist: 0.15, leftWrist: 0.15, body: -0.1, waist: -0.05, neck: -0.2, head: -0.15, rightAnkle: -0.15, leftAnkle: -0.15 },
  { t: 1.0, rightShoulder: 0, leftShoulder: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, body: 0, waist: 0, neck: 0, head: 0, rightAnkle: 0, leftAnkle: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（上举伸展-回正，对称脉冲近似 sin）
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
  ctx.stretchElapsed += dt;
  const p = ctx.stretchElapsed / ctx.stretchDuration;
  const stretch = Math.sin(Math.min(p, 1) * Math.PI);

  // 第107轮：伸展两臂上举 → 双手随 stretch 脉冲由捏合展开、收回（手部两态通道 0~1）
  ctx._handOpenCh.left = stretch;
  ctx._handOpenCh.right = stretch;

  // 双臂上举伸展（肩关节完全打开）
  ctx.rightShoulderPivot.rotation.x = -stretch * Math.PI * 0.8;
  ctx.leftShoulderPivot.rotation.x = -stretch * Math.PI * 0.8;
  // 前臂伸直
  ctx.rightForearmPivot.rotation.x = -stretch * 0.1;
  ctx.leftForearmPivot.rotation.x = -stretch * 0.1;
  // 腕关节后弯
  ctx.rightWristPivot.rotation.x = stretch * 0.15;
  ctx.leftWristPivot.rotation.x = stretch * 0.15;
  // 腰部伸展（后仰）
  ctx.bodyPivot.rotation.x = -stretch * 0.1;
  ctx.waistPivot.rotation.x = -stretch * 0.05;
  // 头部上仰
  ctx.neckPivot.rotation.x = -stretch * 0.2;
  ctx.headPivot.rotation.x = -stretch * 0.15;
  // 微微踮脚
  ctx.rightAnklePivot.rotation.x = -stretch * 0.15;
  ctx.leftAnklePivot.rotation.x = -stretch * 0.15;

  if (ctx.stretchElapsed >= ctx.stretchDuration) {
    finishToIdle(ctx);
  }
}
