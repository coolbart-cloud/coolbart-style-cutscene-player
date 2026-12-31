/**
 * dodging_weapon — 侧闪（第61轮·武器防御类 · 一次性）
 * 压低重心→向侧方撤身（来袭武器贴身飞过，由 propScript fly away 编排）→回正→收招
 * 与 dodge（翻滚）的区别：不翻滚，是贴地侧滑半步 + 上身侧倾 —— 武侠式的「让过一剑」。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'dodging_weapon';
export const category = 'combat';
export const duration = 1.0;     // 时长依据：ACTION_LIBRARY dodge_weapon duration=1.0
export const isOneShot = true;
export const isFixed = true;     // 侧滑位移最终复位回 dodgeWeaponStartX

// 四阶段：0~0.3 压低蓄势｜0.3~0.6 侧滑撤身（武器飞过头顶时刻）｜0.6~0.85 回正｜0.85~1 收招
const KEYFRAMES = [
  { t: 0.00, waist: 0, body: 0, rightLeg: 0, rightShin: 0, leftLeg: 0, leftShin: 0, rightArm: 0, leftArm: 0, neck: 0, rootX: 0, rootZ: 0 },
  { t: 0.30, waist: -0.3, body: -0.25, rightLeg: -0.4, rightShin: 0.8, leftLeg: 0.3, leftShin: -0.3, rightArm: -1.2, leftArm: -1.0, neck: -0.15, rootX: 0, rootZ: 0 },
  { t: 0.60, waist: -0.5, body: -0.35, rightLeg: -0.6, rightShin: 0.5, leftLeg: 0.5, leftShin: -0.5, rightArm: -1.6, leftArm: -1.4, neck: -0.25, rootX: 0.9, rootZ: -0.2 },
  { t: 0.85, waist: -0.15, body: -0.08, rightLeg: -0.2, rightShin: 0.2, leftLeg: 0.1, leftShin: -0.1, rightArm: -0.6, leftArm: -0.5, neck: -0.05, rootX: 0.4, rootZ: 0 },
  { t: 1.00, waist: 0, body: 0, rightLeg: 0, rightShin: 0, leftLeg: 0, leftShin: 0, rightArm: 0, leftArm: 0, neck: 0, rootX: 0, rootZ: 0 },
];

/** 关节快照（0~1）：供 pose-sequence-builder / getTransitionActionJoints 平滑插帧 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT);
      const out = {
        root: {
          x: (a.rootX ?? 0) + ((b.rootX ?? 0) - (a.rootX ?? 0)) * ease,
          y: 0,
          z: (a.rootZ ?? 0) + ((b.rootZ ?? 0) - (a.rootZ ?? 0)) * ease,
        }
      };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootX' || k === 'rootZ') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: last.rootX ?? 0, y: 0, z: last.rootZ ?? 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't' || k === 'rootX' || k === 'rootZ') continue;
    out[k] = last[k];
  }
  return out;
}

export function update(ctx, dt) {
  ctx.dodgeWeaponElapsed += dt;
  const p = ctx.dodgeWeaponElapsed / ctx.dodgeWeaponDuration;
  const baseX = ctx.dodgeWeaponStartX;
  const baseZ = ctx.dodgeWeaponStartZ;

  if (p < 0.30) {
    // 压低蓄势：屈膝、上身前倾、双臂护头
    const t = p / 0.30;
    ctx.waistPivot.rotation.y = elerp(ctx, 0, -0.3, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, 0, -0.25, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -0.4, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.8, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, -0.3, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, -1.2, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, -1.0, t);
    ctx.neckPivot.rotation.x = elerp(ctx, 0, -0.15, t);
  } else if (p < 0.60) {
    // 侧滑撤身：向侧方滑半步、上身侧倾让过来袭
    const t = (p - 0.30) / 0.30;
    ctx.waistPivot.rotation.y = elerp(ctx, -0.3, -0.5, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, -0.25, -0.35, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, -0.4, -0.6, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0.8, 0.5, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0.3, 0.5, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, -0.3, -0.5, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, -1.2, -1.6, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, -1.0, -1.4, t);
    ctx.neckPivot.rotation.x = elerp(ctx, -0.15, -0.25, t);
    ctx.group.position.x = baseX + ctx.dodgeWeaponDir * t * 0.9;
    ctx.group.position.z = baseZ - t * 0.2;
  } else if (p < 0.85) {
    // 回正：重心收回
    const t = (p - 0.60) / 0.25;
    ctx.waistPivot.rotation.y = elerp(ctx, -0.5, -0.15, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, -0.35, -0.08, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, -0.6, -0.2, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0.5, 0.2, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0.5, 0.1, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, -0.5, -0.1, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, -1.6, -0.6, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, -1.4, -0.5, t);
    ctx.neckPivot.rotation.x = elerp(ctx, -0.25, -0.05, t);
    ctx.group.position.x = baseX + ctx.dodgeWeaponDir * (0.9 - t * 0.5);
    ctx.group.position.z = elerp(ctx, baseZ - 0.2, baseZ, t);
  } else {
    // 收招
    ctx._resetPose();
    ctx.group.position.x = baseX;
    ctx.group.position.z = baseZ;
  }

  if (ctx.dodgeWeaponElapsed >= ctx.dodgeWeaponDuration) {
    ctx.state = 'idle';
    ctx._resetPose();
    ctx.group.position.x = baseX;
    ctx.group.position.z = baseZ;
  }
}
