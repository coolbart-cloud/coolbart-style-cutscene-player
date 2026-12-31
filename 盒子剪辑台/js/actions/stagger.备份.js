/**
 * stagger — 受击踉跄后退（战斗类 · 一次性）
 * 与 hit 的区别：hit 是定点后仰（recoil 脉冲），stagger 带水平后退位移（0.3~0.5m）
 * 且上身有左右摇晃（失去平衡的摆动），不是单纯后仰。
 * 时长默认 0.8s，一次性：staggerElapsed >= staggerDuration 时复位 idle。
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'stagger';
export const category = 'exaggerated';
export const duration = 0.8;
export const isOneShot = true;
export const isFixed = false;   // 有水平位移（向后退 0.4m 左右）

// 关键帧（progress 0~1）：
//   t=0     站立基准（受击瞬间刚到）
//   t=0.35  后仰峰值 + 后退峰值 + 上身左右晃幅峰值
//   t=1     回正到 idle（位置复位、关节回零）
// rootZ 为后退位移（z 轴负向 ≈ 向后 0.4m）；body/neck/head 后仰；
// rightArm/leftArm 张开维持平衡；rightLeg/leftLeg 弯曲做制动。
const KEYFRAMES = [
  { t: 0.00, body: 0.0, neck: 0.0, head: 0.0, rightArm: 0.0, leftArm: 0.0, rightLeg: 0.0, leftLeg: 0.0, rightShin: 0.0, leftShin: 0.0, sway: 0.0, rootZ: 0.0, rootY: 0.0 },
  { t: 0.35, body: -0.35, neck: -0.25, head: -0.15, rightArm: -0.7, leftArm: -0.45, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.45, leftShin: 0.45, sway: 0.18, rootZ: -0.4, rootY: -0.15 },
  { t: 1.00, body: 0.0, neck: 0.0, head: 0.0, rightArm: 0.0, leftArm: 0.0, rightLeg: 0.0, leftLeg: 0.0, rightShin: 0.0, leftShin: 0.0, sway: 0.0, rootZ: 0.0, rootY: 0.0 },
];

function sampleFrame(p) {
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      // 失稳段(0→0.35)：easeOutQuad 快速后仰爆发；回稳段(0.35→1)：easeInOut 缓慢回正
      const ease = i === 0
        ? 1 - (1 - localT) * (1 - localT)
        : (localT < 0.5 ? 2 * localT * localT : 1 - Math.pow(-2 * localT + 2, 2) / 2);
      const out = {};
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  return KEYFRAMES[KEYFRAMES.length - 1];
}

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const f = sampleFrame(p);
  return {
    root: { x: 0, y: f.rootY, z: f.rootZ },
    body: f.body, neck: f.neck, head: f.head,
    rightArm: f.rightArm, leftArm: f.leftArm,
    rightLeg: f.rightLeg, leftLeg: f.leftLeg,
  };
}

export function update(ctx, dt) {
  ctx.staggerElapsed = (ctx.staggerElapsed || 0) + dt;
  if (ctx.staggerStartX === undefined) ctx.staggerStartX = ctx.group.position.x;
  if (ctx.staggerStartZ === undefined) ctx.staggerStartZ = ctx.group.position.z;
  if (ctx.staggerStartY === undefined) ctx.staggerStartY = ctx.group.position.y;
  const dur = ctx.staggerDuration || 0.8;
  const p = Math.min(1, ctx.staggerElapsed / dur);
  const f = sampleFrame(p);

  // 后仰 + 下沉
  ctx.bodyPivot.rotation.x = f.body;
  ctx.neckPivot.rotation.x = f.neck;
  ctx.headPivot.rotation.x = f.head;
  // 上身左右摇晃（失去平衡的摆动，叠加在后仰上）
  ctx.bodyPivot.rotation.z = f.sway * Math.sin(p * Math.PI * 2);
  // 手臂张开维持平衡
  ctx.rightArmPivot.rotation.x = f.rightArm;
  ctx.leftArmPivot.rotation.x = f.leftArm;
  // 腿部弯曲制动
  ctx.rightLegPivot.rotation.x = f.rightLeg;
  ctx.leftLegPivot.rotation.x = f.leftLeg;
  ctx.rightShinPivot.rotation.x = f.rightShin;
  ctx.leftShinPivot.rotation.x = f.leftShin;
  // 水平后退 + 轻微下沉（结束时复位）
  ctx.group.position.z = ctx.staggerStartZ + f.rootZ;
  ctx.group.position.y = ctx.staggerStartY + f.rootY;

  if (ctx.staggerElapsed >= dur) {
    ctx.group.position.x = ctx.staggerStartX;
    ctx.group.position.z = ctx.staggerStartZ;
    ctx.group.position.y = ctx.staggerStartY;
    finishToIdle(ctx);
  }
}
