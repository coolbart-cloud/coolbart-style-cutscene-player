/**
 * crouch — 下蹲蓄力动作（战斗类 · 一次性过渡）
 * 三阶段关键帧：站立 → 下蹲最低点（蓄力） → 微起准备发力
 * 用于跳跃/踢击等爆发动作前的蓄力过渡（原地无位移，固定动作）
 * 时长默认 0.3s，与5000姿态序列合成 crouch 过渡一致
 */
import { finishToIdle, elerp } from './_context.js?v=202612292140';

export const id = 'crouch';
export const category = 'combat';
export const duration = 0.3;      // 过渡时长（与5000姿态序列合成对齐）
export const isOneShot = true;
export const isFixed = true;      // 原地无位移

// 三阶段关键帧（与5000 action-assets.js crouch poseSnapshot 对齐）
const KEYFRAMES = [
  { t: 0.0, rightShin: 0.3, leftShin: 0.3, body: 0.05, rightLeg: -0.1, leftLeg: -0.1, rootY: 0 },
  { t: 0.5, rightShin: 0.9, leftShin: 0.9, body: 0.2, rightLeg: -0.6, leftLeg: -0.6, rootY: -0.015 },
  { t: 1.0, rightShin: 0.6, leftShin: 0.6, body: 0.1, rightLeg: -0.3, leftLeg: -0.3, rootY: -0.005 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep
      const out = { root: { x: 0, y: a.rootY + (b.rootY - a.rootY) * ease, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootY') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  return { root: { x: 0, y: last.rootY, z: 0 }, rightShin: last.rightShin, leftShin: last.leftShin, body: last.body, rightLeg: last.rightLeg, leftLeg: last.leftLeg };
}

function sampleFrame(p) {
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const out = {};
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        out[k] = a[k] + (b[k] - a[k]) * localT;
      }
      return out;
    }
  }
  return KEYFRAMES[KEYFRAMES.length - 1];
}

export function update(ctx, dt) {
  ctx.crouchElapsed = (ctx.crouchElapsed || 0) + dt;
  if (ctx.crouchStartY === undefined) ctx.crouchStartY = ctx.group.position.y;
  const dur = ctx.crouchDuration || 0.3;
  const p = Math.min(1, ctx.crouchElapsed / dur);
  const f = sampleFrame(p);
  // 应用关键帧
  ctx.rightShinPivot.rotation.x = f.rightShin;
  ctx.leftShinPivot.rotation.x = f.leftShin;
  ctx.bodyPivot.rotation.x = f.body;
  ctx.rightLegPivot.rotation.x = f.rightLeg;
  ctx.leftLegPivot.rotation.x = f.leftLeg;
  // WP43-1：固定动作声明垂直所有权，逐帧把根偏移交给 tickAction 的地面合成（不再被地面钳制吞掉/写死）。
  if (!ctx._actBasePos) {
    ctx._actBasePos = { x: ctx.group.position.x, y: ctx.group.position.y, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : ctx.group.position.y;
  }
  ctx._actVerticalOwned = true;
  ctx._actRootOffset = { x: 0, y: f.rootY, z: 0 };
  ctx.group.position.y = ctx._actBasePos.y + f.rootY;
  // 手臂自然下垂微收（蓄力时手臂稍后摆准备摆动）
  ctx.rightArmPivot.rotation.x = -0.15 * p;
  ctx.leftArmPivot.rotation.x = -0.15 * p;
  if (ctx.crouchElapsed >= dur) {
    ctx.group.position.y = ctx._actBasePos.y;
    ctx._actRootOffset = { x: 0, y: 0, z: 0 };
    finishToIdle(ctx);
  }
}
