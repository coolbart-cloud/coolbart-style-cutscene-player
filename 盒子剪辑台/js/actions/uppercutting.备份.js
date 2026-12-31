/**
 * uppercutting — 上勾拳动作（战斗类 · 一次性）
 * 蓄力下蹲→上勾→收招，三阶段
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'uppercutting';
export const category = 'combat';
export const duration = 1.0;     // 时长依据：characters.js uppercut(duration=1) 默认值，update 用 ctx.uppercutDuration（action-assets uppercut=1.0）
export const isOneShot = true;   // 一次性：uppercutElapsed >= uppercutDuration 时 state='idle' 收尾
export const isFixed = true;     // 原地，仅 group.position.y 小幅起跳（最终复位）

// 三阶段关键帧（progress 0~1），数值如实提取自 update 各阶段 elerp 的 from/to + 弧线峰值：
//   p<0.3 蓄力下蹲、p<0.6 上勾、p>=0.6 收招 _resetPose
// rootY = group.position.y 起跳弧线（上勾段 sin(t*π)*0.3），峰值 0.3 落在段内 t=0.5（p=0.45），故加中间帧。
// waist 为 rotation.y（腰扭转）、其余关节为 rotation.x；bodyPivot.position.y（下沉，位移）无快照通道，不输出。
const KEYFRAMES = [
  { t: 0.00, waist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, neck: 0, rootY: 0 },
  { t: 0.30, waist: -0.3, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.4, leftShin: 0.4, leftShoulder: 0.5, leftArm: 0.6, leftForearm: -1.0, leftWrist: 0, neck: 0, rootY: 0 },
  { t: 0.45, waist: -0.05, rightLeg: 0.15, leftLeg: 0.15, rightShin: 0.4, leftShin: 0.4, leftShoulder: -0.35, leftArm: 0.05, leftForearm: -0.65, leftWrist: -0.1, neck: 0.05, rootY: 0.3 },
  { t: 0.60, waist: 0.2, rightLeg: 0, leftLeg: 0, rightShin: 0.4, leftShin: 0.4, leftShoulder: -1.2, leftArm: -0.5, leftForearm: -0.3, leftWrist: -0.2, neck: 0.1, rootY: 0 },
  { t: 1.00, waist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, neck: 0, rootY: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（蓄力→上勾→收招平滑）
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
  ctx.uppercutElapsed += dt;
  const p = ctx.uppercutElapsed / ctx.uppercutDuration;

  if (p < 0.3) {
    // 蓄力：下蹲+腰部扭转
    const t = p / 0.3;
    ctx.waistPivot.rotation.y = elerp(ctx, 0, -0.3, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.4, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.4, t);
    ctx.bodyPivot.position.y = -t * 0.2;
    // 左臂下拉
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, 0.5, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.6, t);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, -1.0, t);
  } else if (p < 0.6) {
    // 上勾：腰部猛转+左臂上冲
    const t = (p - 0.3) / 0.30;
    ctx.waistPivot.rotation.y = elerp(ctx, -0.3, 0.2, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0.3, 0, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0.3, 0, t);
    ctx.bodyPivot.position.y = elerp(ctx, -0.2, 0.1, t);
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0.5, -1.2, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0.6, -0.5, t);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, -1.0, -0.3, t);
    ctx.leftWristPivot.rotation.x = elerp(ctx, 0, -0.2, t);
    // 跳起一点
    ctx.group.position.y = (ctx.jumpStartY ?? ctx.group.position.y) + Math.sin(t * Math.PI) * 0.3;
    // 颈部跟随
    ctx.neckPivot.rotation.x = elerp(ctx, 0, 0.1, t);
  } else {
    // 收招
    const t = (p - 0.6) / 0.40;
    ctx._resetPose();
    ctx.group.position.y = ctx.jumpStartY ?? ctx.group.position.y;
  }

  if (ctx.uppercutElapsed >= ctx.uppercutDuration) {
    ctx.state = 'idle';
    ctx.group.position.y = ctx.jumpStartY ?? ctx.group.position.y;
    ctx._resetPose();
  }
}
