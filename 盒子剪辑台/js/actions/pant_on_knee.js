/**
 * pant_on_knee — 撑膝喘气（姿态类 · 循环）
 * 战斗结束后双脚仍站地（区别于 kneel_cough 双膝着地），髋部前屈弯腰、
 * 双手撑在膝盖/大腿上、头低下，随喘气节奏躯干起伏。
 * 循环动作（isOneShot=false, isFixed=true），默认 duration=4s；
 * 按 duration 进度从站立弯下腰（与快照同轴），之后按 0.8s 一个喘气周期循环；不自行回 idle。
 * update 与 getPoseSnapshot 同进度基准（elapsed/duration + smoothstep），
 * 喘气脉冲为 progress 的确定函数、两通道同式（2026-11-09 对拍修正）。
 *
 * 与 kneel_cough 的关键区别：
 *   kneel_cough 双膝跪地（rootY -1.0、小腿后摆 1.7）；
 *   pant_on_knee 双脚站地（腿仅微屈、rootY 仅微沉 -0.25），弯腰幅度更大（body 0.7）。
 */

export const id = 'pant_on_knee';
export const category = 'pose';
export const duration = 4;
export const isOneShot = false;
export const isFixed = true;

// 撑膝目标姿态（pantKneeBlend 0→1 时到达）：
//   rightLeg/leftLeg 髋微屈 -0.15（大腿仍接近垂直，双脚站地，不跪）
//   rightShin/leftShin 胫骨微摆 0.1（膝盖微弯缓冲）
//   body 前屈 0.7（≈40°，弯腰双手撑膝）、neck 0.35、head 0.2（头低下）
//   rightArm/leftArm 前伸 -0.9（手臂前伸撑膝，与 kneel_cough 左手撑膝 -0.7 同号，幅度更大）
//   rightForearm/leftForearm 屈肘 -0.7（前臂弯曲，手掌落在大腿/膝盖上）
//   rightAnkle/leftAnkle -0.15（脚跟贴地微绷；2026-11-09 补收：update 已驱动、快照缺收，镜像补齐）
//   rootY 微沉 -0.25（弯腰时重心略降，远浅于 kneel_cough 的 -1.0）
const TARGET = {
  rightLeg: -0.15, leftLeg: -0.15,
  rightShin: 0.1, leftShin: 0.1,
  rightAnkle: -0.15, leftAnkle: -0.15,
  body: 0.7, neck: 0.35, head: 0.2,
  rightArm: -0.9, leftArm: -0.9,
  rightForearm: -0.7, leftForearm: -0.7,
  rootY: 0,
};

/** 喘气脉冲核心（0.8s 周期恒正半波）；update 与快照共用同式 */
function pantPulseCore(tSeconds) {
  return Math.max(0, Math.sin(((tSeconds % 0.8) / 0.8) * Math.PI));
}

/** 单点姿态（不含 root）：喘气增量随 ease 渐入，两通道同式 */
function poseAt(ease, pantPulse) {
  const out = {};
  for (const k of Object.keys(TARGET)) {
    if (k === 'rootY') continue;
    // 喘气时身体再前压一点、头再低下一点、颈臂微松
    let extra = 0;
    if (k === 'body') extra = pantPulse * 0.12;
    if (k === 'head') extra = pantPulse * 0.08;
    if (k === 'neck') extra = pantPulse * 0.05;
    if (k === 'rightArm' || k === 'leftArm') extra = pantPulse * 0.05;
    out[k] = (TARGET[k] + extra) * ease;
  }
  return out;
}

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const ease = p * p * (3 - 2 * p); // smoothstep
  // 喘气周期 0.8s：在 progress 时刻采样喘气脉冲
  const t = p * duration;
  const pantPulse = pantPulseCore(t) * ease;

  const out = {
    root: { x: 0, y: (TARGET.rootY - pantPulse * 0.02) * ease, z: 0 },
  };
  Object.assign(out, poseAt(ease, pantPulse));
  return out;
}

export function update(ctx, dt) {
  // 进度基准与快照同轴（2026-11-09 对拍修正）：原 blend 以 dt*2.5 速率 0.4s 到位 + elerp 驱动，
  // 快照是 p=elapsed/duration 的 smoothstep —— 时间轴/缓动双差；且原喘气为 sin(相位*2π/0.8)
  // 正半波（0.4s 峰 + 0.4s 间歇），快照是 0.8s 恒正半波，脉冲形状也不同源，现统一为快照同式。
  ctx.pantKneeElapsed += dt;
  // WP43-1：固定动作声明垂直所有权，逐帧把根偏移交给 tickAction 的地面合成（不再被地面钳制吞掉/写死）。
  if (!ctx._actBasePos) {
    ctx._actBasePos = { x: ctx.group.position.x, y: ctx.group.position.y, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : ctx.group.position.y;
  }
  ctx._actVerticalOwned = true;
  ctx._actRootOffset = { x: 0, y: 0, z: 0 };

  ctx.pantKneePhase = (ctx.pantKneePhase || 0) + dt;
  ctx.pantKneeBlend = Math.min(1, ctx.pantKneeElapsed / duration);
  const t = ctx.pantKneeBlend;
  const ease = t * t * (3 - 2 * t); // 与快照同式

  // 喘气周期：每 0.8s 一次喘气（躯干前压-回弹；相位=进行时间，与快照 t=p*duration 同源）
  const pantPulse = pantPulseCore(ctx.pantKneePhase) * ease;

  // 整体弯腰下沉到撑膝高度（远浅于跪地）+ 喘气时 rootY 微沉（与快照同式）
  const rootY = (TARGET.rootY - pantPulse * 0.04) * ease;
  ctx._actRootOffset = { x: 0, y: rootY, z: 0 };
  ctx.group.position.y = ctx._actBasePos.y + rootY;

  // 髋/膝/踝：双脚站地，腿仅微屈（不跪）
  ctx.rightLegPivot.rotation.x = TARGET.rightLeg * ease;
  ctx.leftLegPivot.rotation.x = TARGET.leftLeg * ease;
  ctx.rightShinPivot.rotation.x = TARGET.rightShin * ease;
  ctx.leftShinPivot.rotation.x = TARGET.leftShin * ease;
  ctx.rightAnklePivot.rotation.x = TARGET.rightAnkle * ease;
  ctx.leftAnklePivot.rotation.x = TARGET.leftAnkle * ease;

  // 上身前屈 + 喘气起伏（喘气时 body 再多前压一点、头再低一点、颈臂微松）
  ctx.bodyPivot.rotation.x = (TARGET.body + pantPulse * 0.12) * ease;
  ctx.neckPivot.rotation.x = (TARGET.neck + pantPulse * 0.05) * ease;
  ctx.headPivot.rotation.x = (TARGET.head + pantPulse * 0.08) * ease;

  // 双手撑膝（喘气时手臂微松再压回）
  ctx.rightArmPivot.rotation.x = (TARGET.rightArm + pantPulse * 0.05) * ease;
  ctx.leftArmPivot.rotation.x = (TARGET.leftArm + pantPulse * 0.05) * ease;
  ctx.rightForearmPivot.rotation.x = TARGET.rightForearm * ease;
  ctx.leftForearmPivot.rotation.x = TARGET.leftForearm * ease;
}
