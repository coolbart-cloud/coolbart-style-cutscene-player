/**
 * talk — 对话体态（社交类 · 循环）
 * 角色说话时的身体语言：多频率呼吸打底（参考 idle.js）+ 周期性轻点头脉冲（参考 nodding.js）
 * + 周期性轻抬手比划。不需要 lip-sync 嘴型，只要「在说话」的体态。
 * 循环动作（isOneShot=false, isFixed=true），默认 duration=3s；
 * blend 约 0.4s 从站立淡入，之后循环；不自行回 idle（由 cinematic 时长驱动切换）。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'talk';
export const category = 'social';
export const duration = 3;
export const isOneShot = false;
export const isFixed = true;

// 对话时的稳态姿态（talkBlend 0→1 到达）：近乎站立，仅身体微微前倾 0.03
// （面向交谈对象的轻微前倾），其余关节从 0 开始叠加有机脉冲。
// 与 kneel_cough 的区别：talk 不下 rootY、不弯腿、不撑膝，脚仍站地。
const TARGET = {
  body: 0.03,
};

// 呼吸打底参数（与 idle.js 同口径：慢呼吸 + 快呼吸叠加）
const BREATH_SLOW = 1.5;
const BREATH_FAST = 3.2;

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const ease = p * p * (3 - 2 * p); // smoothstep 淡入
  const t = p * duration;

  // 点头脉冲：每 1.3s 一次小点头（与 nodding.js 的 sin 脉冲同形，幅度更小）
  const nodCycle = (t % 1.3) / 1.3;
  const nodPulse = Math.max(0, Math.sin(nodCycle * Math.PI)) * 0.12;

  // 抬手比划：每 2.2s 一次，抬手持续约 0.6s（gestureT 0.2~0.5 段）
  const gestCycle = (t % 2.2) / 2.2;
  let gesture = 0;
  if (gestCycle > 0.2 && gestCycle < 0.5) {
    gesture = Math.sin((gestCycle - 0.2) / 0.3 * Math.PI);
  }

  return {
    root: { x: 0, y: 0, z: 0 },
    body: TARGET.body * ease,
    neck: nodPulse * 0.8 * ease,
    head: nodPulse * 0.4 * ease,
    leftArm: -0.35 * gesture * ease,       // 右臂轻抬比划（负=前伸，与 kneel_cough 同号）
    leftForearm: -0.25 * gesture * ease,    // 前臂微屈
    rightShoulder: Math.sin(t * BREATH_SLOW) * 0.01 * ease,
    leftShoulder: Math.sin(t * BREATH_SLOW + 0.3) * 0.01 * ease,
  };
}

export function update(ctx, dt) {
  // 一次性过渡：0.4s 内从站立淡入对话体态
  ctx.talkBlend = Math.min(1, (ctx.talkBlend || 0) + dt * 2.5);
  const t = ctx.talkBlend;

  // 动作内绝对时间（驱动呼吸/点头/比划的多频率脉冲）
  ctx.talkPhase = (ctx.talkPhase || 0) + dt;
  const T = ctx.talkPhase;

  // 多频率呼吸打底（参考 idle.js：写 bodyPivot.position.y，不进姿态快照）
  const breath = Math.sin(T * BREATH_SLOW) * 0.016 + Math.sin(T * BREATH_FAST) * 0.005;
  ctx.bodyPivot.position.y = breath * t;

  // 点头脉冲（到达对话体态后才起振）：每 1.3s 一次
  const nodCycle = (T % 1.3) / 1.3;
  const nodPulse = t >= 1 ? Math.max(0, Math.sin(nodCycle * Math.PI)) : 0;

  // 抬手比划：每 2.2s 一次，右臂抬约 0.6s
  const gestCycle = (T % 2.2) / 2.2;
  let gesture = 0;
  if (t >= 1 && gestCycle > 0.2 && gestCycle < 0.5) {
    gesture = Math.sin((gestCycle - 0.2) / 0.3 * Math.PI);
  }

  // 身体微前倾 + 呼吸微晃
  ctx.bodyPivot.rotation.x = elerp(ctx, 0, TARGET.body + Math.sin(T * 0.6) * 0.008, t);
  ctx.neckPivot.rotation.x = elerp(ctx, 0, nodPulse * 0.8, t);
  ctx.headPivot.rotation.x = elerp(ctx, 0, nodPulse * 0.4, t);

  // 右臂轻抬比划；左臂自然摆动（呼吸跟随）
  ctx.leftArmPivot.rotation.x = elerp(ctx, 0, -0.35 * gesture, t);
  ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, -0.25 * gesture, t);
  ctx.rightArmPivot.rotation.x = elerp(ctx, 0, Math.sin(T * 0.9) * 0.02, t);
  ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, 0, t);

  // 肩部呼吸跟随
  ctx.rightShoulderPivot.rotation.x = Math.sin(T * BREATH_SLOW) * 0.01 * t;
  ctx.leftShoulderPivot.rotation.x = Math.sin(T * BREATH_SLOW + 0.3) * 0.01 * t;

  // 腿部保持站立不动（talk 不弯腿、不下 rootY）
  ctx.rightLegPivot.rotation.x = elerp(ctx, 0, 0, t);
  ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0, t);
  ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0, t);
  ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0, t);
  ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, 0, t);
  ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, 0, t);
}
