/**
 * hit — 受击动作（战斗类 · 一次性）
 * 身体后仰+下沉 + 头部后仰 + 手臂张开 + 腿部弯曲
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'hit';
export const category = 'combat';
export const duration = 0.5;     // 时长依据：characters.js hit(duration=0.5) 默认值，update 用 ctx.hitDuration（action-assets hit=0.5）
export const isOneShot = true;   // 一次性：hitElapsed >= hitDuration 时 state='idle' 收尾
export const isFixed = true;     // 原地受击，仅 group.position.y 下沉（最终复位）

// 单段 sin 脉冲关键帧（progress 0~1），数值如实提取自 update 的 recoil=sin(min(p,1)*π) 各系数：
//   峰值在 p=0.5（recoil=1）。rightShoulder/leftShoulder 为 rotation.z（肩外展），其余关节为 rotation.x；
//   rootY = group.position.y 下沉（hitStartY - recoil*0.2）。
const KEYFRAMES = [
  { t: 0.00, body: 0, neck: 0, head: 0, rightArm: 0, leftArm: 0, rightShoulder: 0, leftShoulder: 0, rightLeg: 0, leftLeg: 0, rootY: 0 },
  { t: 0.50, body: -0.3, neck: -0.3, head: -0.2, rightArm: -0.5, leftArm: -0.5, rightShoulder: 0.3, leftShoulder: -0.3, rightLeg: 0.2, leftLeg: 0.2, rootY: -0.2 },
  { t: 1.00, body: 0, neck: 0, head: 0, rightArm: 0, leftArm: 0, rightShoulder: 0, leftShoulder: 0, rightLeg: 0, leftLeg: 0, rootY: 0 },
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
      const ease = 1 - Math.pow(1 - localT, 2); // easeOutQuad（受击瞬间快速后仰、缓慢恢复）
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
  ctx.hitElapsed += dt;
  const p = ctx.hitElapsed / ctx.hitDuration;
  // 身体后仰+下沉
  const recoil = Math.sin(Math.min(p, 1) * Math.PI);
  ctx.bodyPivot.rotation.x = -recoil * 0.3;
  ctx.group.position.y = (ctx.hitStartY ?? ctx.group.position.y) - recoil * 0.2;
  // 头部后仰
  ctx.neckPivot.rotation.x = -recoil * 0.3;
  ctx.headPivot.rotation.x = -recoil * 0.2;
  // 手臂张开
  ctx.rightArmPivot.rotation.x = -recoil * 0.5;
  ctx.leftArmPivot.rotation.x = -recoil * 0.5;
  ctx.rightShoulderPivot.rotation.z = recoil * 0.3;
  ctx.leftShoulderPivot.rotation.z = -recoil * 0.3;
  // 腿部弯曲（被打退）
  ctx.rightLegPivot.rotation.x = recoil * 0.2;
  ctx.leftLegPivot.rotation.x = recoil * 0.2;

  if (ctx.hitElapsed >= ctx.hitDuration) {
    ctx.state = 'idle';
    ctx.group.position.y = ctx.hitStartY ?? ctx.group.position.y;
    ctx._resetPose();
  }
}
