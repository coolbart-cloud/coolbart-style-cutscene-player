/**
 * parry_kicking — 踢挡（第61轮·武器防御类 · 一次性）
 * 提膝蓄势→高位踢挡（武器被踢飞 at≈0.50 由 propScript 编排）→收腿站稳→收招
 * 武器侧：来袭武器由 propScript spawn+fly 编排（0~0.4 飞向面部，0.5 被踢飞），
 * 本模块只负责腿与重心的关节表演 —— 本体与道具解耦。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'parry_kicking';
export const category = 'combat';
export const duration = 1.4;     // 时长依据：ACTION_LIBRARY parry_kick duration=1.4
export const isOneShot = true;
export const isFixed = true;     // 原地踢挡，无 group 位移

// 四阶段：0~0.25 提膝蓄势｜0.25~0.5 高位踢挡｜0.5~0.8 收腿站稳｜0.8~1 收招
const KEYFRAMES = [
  { t: 0.00, waist: 0, leftLeg: 0, leftShin: 0, leftAnkle: 0, body: 0, rightArm: 0, rightForearm: 0, leftArm: 0, leftForearm: 0, neck: 0 },
  { t: 0.25, waist: -0.2, leftLeg: -0.9, leftShin: 1.5, leftAnkle: 0.2, body: 0.08, rightArm: -0.6, rightForearm: -1.0, leftArm: 0.5, leftForearm: -0.8, neck: -0.05 },
  { t: 0.50, waist: 0.15, leftLeg: -1.7, leftShin: 0.1, leftAnkle: -0.3, body: -0.15, rightArm: -0.3, rightForearm: -0.5, leftArm: -0.6, leftForearm: -0.4, neck: 0.10 },
  { t: 0.80, waist: 0, leftLeg: -0.4, leftShin: 0.5, leftAnkle: 0, body: 0, rightArm: -0.2, rightForearm: -0.3, leftArm: -0.2, leftForearm: -0.2, neck: 0 },
  { t: 1.00, waist: 0, leftLeg: 0, leftShin: 0, leftAnkle: 0, body: 0, rightArm: 0, rightForearm: 0, leftArm: 0, leftForearm: 0, neck: 0 },
];

/** 关节快照（0~1）：供 pose-sequence-builder / getTransitionActionJoints 平滑插帧 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT);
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
  ctx.parryKickElapsed += dt;
  const p = ctx.parryKickElapsed / ctx.parryKickDuration;

  if (p < 0.25) {
    // 提膝蓄势：左膝上提、小腿折叠，双臂张开平衡
    const t = p / 0.25;
    ctx.waistPivot.rotation.y = elerp(ctx, 0, -0.2, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -0.9, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 1.5, t);
    ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, 0.2, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, 0, 0.08, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, -0.6, t);
    ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, -1.0, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.5, t);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, -0.8, t);
  } else if (p < 0.50) {
    // 高位踢挡：整腿弹踢至头高位（踢中武器时刻）
    const t = (p - 0.25) / 0.25;
    ctx.waistPivot.rotation.y = elerp(ctx, -0.2, 0.15, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, -0.9, -1.7, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 1.5, 0.1, t);
    ctx.leftAnklePivot.rotation.x = elerp(ctx, 0.2, -0.3, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, 0.08, -0.15, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, -0.6, -0.3, t);
    ctx.rightForearmPivot.rotation.x = elerp(ctx, -1.0, -0.5, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0.5, -0.6, t);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, -0.8, -0.4, t);
    ctx.neckPivot.rotation.x = elerp(ctx, -0.05, 0.10, t);
  } else if (p < 0.80) {
    // 收腿站稳
    const t = (p - 0.50) / 0.30;
    ctx.waistPivot.rotation.y = elerp(ctx, 0.15, 0, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, -1.7, -0.4, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0.1, 0.5, t);
    ctx.leftAnklePivot.rotation.x = elerp(ctx, -0.3, 0, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, -0.15, 0, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, -0.6, -0.2, t);
    ctx.neckPivot.rotation.x = elerp(ctx, 0.10, 0, t);
  } else {
    // 收招
    ctx._resetPose();
  }

  if (ctx.parryKickElapsed >= ctx.parryKickDuration) {
    ctx.state = 'idle';
    ctx._resetPose();
  }
}
