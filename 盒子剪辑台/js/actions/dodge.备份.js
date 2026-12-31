/**
 * dodge — 闪避动作（战斗类 · 一次性）
 * 侧向位移 + 身体侧倾 + 腿部弯曲 + 手臂收拢
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'dodge';
export const category = 'combat';
export const duration = 0.6;     // 时长依据：characters.js dodge(duration=0.6, dir=1) 默认值，update 用 ctx.dodgeDuration（action-assets dodge=0.6）
export const isOneShot = true;   // 一次性：dodgeElapsed >= dodgeDuration 时 state='idle' 收尾
export const isFixed = true;     // 侧移最终复位回 dodgeStartX（与 action-assets dodge isFixed=true 对齐）

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 dodge=sin(min(p,1)*π) 各系数：
//   dodgeDir 取默认 1（characters.js dodge(dir=1)）；峰值在 p=0.5（dodge=1）。
// body/waist/neck 为 rotation.z（侧倾）、leg/shin/arm 为 rotation.x；rootX = group.position.x 侧移（dodge*1.2*dir）。
const KEYFRAMES = [
  { t: 0.00, body: 0, waist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightArm: 0, leftArm: 0, neck: 0, rootX: 0 },
  { t: 0.50, body: -0.3, waist: -0.2, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.2, leftShin: 0.2, rightArm: 0.4, leftArm: 0.4, neck: -0.15, rootX: 1.2 },
  { t: 1.00, body: 0, waist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightArm: 0, leftArm: 0, neck: 0, rootX: 0 },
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
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（闪避快进快出，对称脉冲近似 sin）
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
  ctx.dodgeElapsed += dt;
  const p = ctx.dodgeElapsed / ctx.dodgeDuration;
  const dodge = Math.sin(Math.min(p, 1) * Math.PI);
  // 侧向位移
  const offset = dodge * 1.2 * ctx.dodgeDir;
  ctx.group.position.x = (ctx.dodgeStartX ?? ctx.group.position.x) + offset;
  // 身体侧倾
  ctx.bodyPivot.rotation.z = -dodge * 0.3 * ctx.dodgeDir;
  ctx.waistPivot.rotation.z = -dodge * 0.2 * ctx.dodgeDir;
  // 腿部弯曲
  ctx.rightLegPivot.rotation.x = dodge * 0.3;
  ctx.leftLegPivot.rotation.x = dodge * 0.3;
  ctx.rightShinPivot.rotation.x = dodge * 0.2;
  ctx.leftShinPivot.rotation.x = dodge * 0.2;
  // 手臂收拢
  ctx.rightArmPivot.rotation.x = dodge * 0.4;
  ctx.leftArmPivot.rotation.x = dodge * 0.4;
  // 头部偏转
  ctx.neckPivot.rotation.z = -dodge * 0.15 * ctx.dodgeDir;

  if (ctx.dodgeElapsed >= ctx.dodgeDuration) {
    ctx.state = 'idle';
    ctx.group.position.x = ctx.dodgeStartX ?? ctx.group.position.x;
    ctx._resetPose();
  }
}
