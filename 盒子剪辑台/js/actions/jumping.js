/**
 * jumping — 跳跃动作（战斗类 · 一次性）
 * 蓄力下蹲→起跳空中伸展→落地恢复，三阶段
 */
import { elerp } from './_context.js?v=202612292140';

export const id = 'jumping';
export const category = 'combat';
export const duration = 1.0;     // 时长依据：characters.js jump(duration=1) 默认值，update 用 ctx.jumpDuration（action-assets jump=1.0）
export const isOneShot = true;   // 一次性：jumpElapsed >= jumpDuration 时 state='idle' 收尾
export const isFixed = true;     // 原地起跳，无水平位移（仅 group.position.y 垂直弧线）

// 三阶段关键帧（progress 0~1），数值如实提取自 update 各阶段 elerp 的 from/to + 弧线峰值：
//   p<0.2 蓄力下蹲、p<0.7 起跳空中、p>=0.7 落地恢复
// rootY = group.position.y 跳跃弧线（起跳段 sin(t*π)*2.5），峰值 2.5 落在段内 t=0.5（p=0.45），故加中间帧。
// 落地缓冲为 sin(t*π) 脉冲，峰值落在段内 t=0.5（p=0.85）；bodyPivot.position.y（下沉，位移）无快照通道，不输出。
const KEYFRAMES = [
  { t: 0.00, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rootY: 0 },
  { t: 0.20, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.6, leftShin: 0.6, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rootY: 0 },
  { t: 0.45, rightLeg: 0.05, leftLeg: 0.05, rightShin: 0.45, leftShin: 0.45, rightShoulder: -0.25, leftShoulder: -0.25, rightArm: -0.15, leftArm: -0.15, rootY: 0.75 },
  { t: 0.70, rightLeg: -0.2, leftLeg: -0.2, rightShin: 0.3, leftShin: 0.3, rightShoulder: -0.5, leftShoulder: -0.5, rightArm: -0.3, leftArm: -0.3, rootY: 0 },
  { t: 0.85, rightLeg: 0.2, leftLeg: 0.2, rightShin: 0.3, leftShin: 0.3, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rootY: 0 },
  { t: 1.00, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rootY: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（起跳/落地平滑）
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
  ctx.jumpElapsed += dt;
  // WP43-1：固定动作声明垂直所有权，逐帧把根偏移交给 tickAction 的地面合成（不再被地面钳制吞掉/写死）。
  if (!ctx._actBasePos) {
    ctx._actBasePos = { x: ctx.group.position.x, y: ctx.group.position.y, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : ctx.group.position.y;
  }
  ctx._actVerticalOwned = true;
  ctx._actRootOffset = { x: 0, y: 0, z: 0 };

  const p = ctx.jumpElapsed / ctx.jumpDuration;

  if (p < 0.2) {
    // 蓄力下蹲
    const t = p / 0.2;
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.6, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.6, t);
    ctx.bodyPivot.position.y = -t * 0.15;
  } else if (p < 0.7) {
    // 起跳+空中伸展
    const t = (p - 0.2) / 0.5;
    const arc = Math.sin(t * Math.PI) * 0.75;
    ctx._actRootOffset = { x: 0, y: arc, z: 0 };
    ctx.group.position.y = ctx._actBasePos.y + arc;
    // 腿部伸展+微弯
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0.3, -0.2, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0.3, -0.2, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0.6, 0.3, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0.6, 0.3, t);
    // 手臂上举
    ctx.rightShoulderPivot.rotation.x = elerp(ctx, 0, -0.5, t);
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, -0.5, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, -0.3, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, -0.3, t);
    // 身体伸展
    ctx.bodyPivot.position.y = elerp(ctx, -0.15, 0, t);
  } else {
    // 落地恢复
    const t = (p - 0.7) / 0.3;
    ctx._actRootOffset = { x: 0, y: 0, z: 0 };
    ctx.group.position.y = ctx._actBasePos.y;
    ctx._resetPose();
    // 落地缓冲
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, 0.2, Math.sin(t * Math.PI));
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0.2, Math.sin(t * Math.PI));
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.3, Math.sin(t * Math.PI));
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.3, Math.sin(t * Math.PI));
  }

  if (ctx.jumpElapsed >= ctx.jumpDuration) {
    ctx.state = 'idle';
    ctx._actRootOffset = { x: 0, y: 0, z: 0 };
    ctx.group.position.y = ctx._actBasePos.y;
    ctx._resetPose();
  }
}
