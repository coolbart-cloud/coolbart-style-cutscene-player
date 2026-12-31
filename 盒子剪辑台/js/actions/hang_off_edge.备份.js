/**
 * hang_off_edge — 扒沿悬垂（姿态类 · 循环）
 * 身体悬空在边缘下，双手扒边、腿下垂。与 sitting/crouch 的区别：
 *   rootY 降到边缘下方（约 -1.6m，比坐姿 -0.5 低得多），双臂上举抓住边缘，
 *   躯干接近水平（悬挂姿态），腿自然下垂。周期性小幅晃动（风/体力不支）。
 * 时长默认 2s，循环姿态（不自动回 idle，由后续动作接管）。
 * update 与 getPoseSnapshot 同进度基准（elapsed/duration + smoothstep，2026-11-09 对拍修正）。
 */

export const id = 'hang_off_edge';
export const category = 'pose';
export const duration = 2.0;
export const isOneShot = false;
export const isFixed = true;

// 悬垂目标姿态（hangBlend 0→1 时到达）：
//   rightArm/leftArm 上举到 -2.5rad（手臂过头抓边，本 rig 负角=臂前上举）
//   body 保持垂直 0.05（躯干垂直悬挂，不后仰；臂直上时躯干自然下垂）
//   neck/head 后仰 -0.2/-0.1（抬头看崖边）
//   rightLeg/leftLeg 微弯后摆分相位（0.12/0.22，悬垂松弛感），shin 0.3/0.42、踝放松 0.25/0.3
//   rootY 降到 -1.3（身体悬空在边缘下方，站立 1.7→悬垂 0.4）
const TARGET = {
  rightArm: -2.5, leftArm: -2.5,
  rightForearm: -0.3, leftForearm: -0.3,
  body: 0.05, neck: -0.2, head: -0.1,
  rightLeg: 0.12, leftLeg: 0.22,
  rightShin: 0.3, leftShin: 0.42,
  rightAnkle: 0.25, leftAnkle: 0.3,
  rootY: -1.3,
};

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const ease = p * p * (3 - 2 * p);
  const out = { root: { x: 0, y: TARGET.rootY * ease, z: 0 } };
  for (const k of Object.keys(TARGET)) {
    if (k === 'rootY') continue;
    out[k] = TARGET[k] * ease;
  }
  return out;
}

export function update(ctx, dt) {
  // 进度基准与快照同轴（2026-11-09 对拍修正）：原 blend 以 dt*2.0 速率 0.5s 到位 + elerp
  // （easeInOutSine）驱动，快照是 p=elapsed/duration 的 smoothstep —— 时间轴/缓动双差
  // （p=0.25 处两通道差 1.1）。现统一 p=elapsed/duration、ease=smoothstep(p)。
  ctx.hangOffEdgeElapsed += dt;
  ctx.hangOffEdgePhase = (ctx.hangOffEdgePhase || 0) + dt;
  ctx.hangOffEdgeBlend = Math.min(1, ctx.hangOffEdgeElapsed / duration);
  const t = ctx.hangOffEdgeBlend;
  const ease = t * t * (3 - 2 * t); // 与快照同式

  // 悬垂晃动：到达后（p≥1）身体小幅左右摆动（体力不支/风）。
  // 相位从到达点起算（原实现在到达瞬间从 sin(相位) 跳入，现连续从 0 起）
  const swayT = ctx.hangOffEdgePhase - duration;
  const sway = swayT > 0 ? Math.sin(swayT * Math.PI * 2 / 1.8) * 0.05 : 0;

  // 整体降到边缘下方
  ctx.group.position.y = (ctx.jumpStartY ?? ctx.group.position.y) + TARGET.rootY * ease;

  // 双臂上举抓住边缘
  ctx.rightArmPivot.rotation.x = TARGET.rightArm * ease;
  ctx.leftArmPivot.rotation.x = TARGET.leftArm * ease;
  ctx.rightForearmPivot.rotation.x = TARGET.rightForearm * ease;
  ctx.leftForearmPivot.rotation.x = TARGET.leftForearm * ease;
  // 躯干后仰悬挂
  ctx.bodyPivot.rotation.x = TARGET.body * ease;
  // 身体左右摆动（z 轴旋转，叠加在躯干上；时间量不进快照，同 casting 腕颤口径）
  ctx.bodyPivot.rotation.z = sway;
  ctx.neckPivot.rotation.x = TARGET.neck * ease;
  ctx.headPivot.rotation.x = TARGET.head * ease;
  // 腿微弯后摆 + 到达后小幅分相位摆荡（=TARGET 腿键；摆荡是时间量不进快照，同 casting 腕颤口径）
  const legSway = swayT > 0 ? Math.sin(swayT * Math.PI * 2 / 1.8) * 0.04 : 0;
  ctx.rightLegPivot.rotation.x = TARGET.rightLeg * ease + legSway;
  ctx.leftLegPivot.rotation.x = TARGET.leftLeg * ease - legSway * 0.6;
  ctx.rightShinPivot.rotation.x = TARGET.rightShin * ease;
  ctx.leftShinPivot.rotation.x = TARGET.leftShin * ease;
  ctx.rightAnklePivot.rotation.x = TARGET.rightAnkle * ease;
  ctx.leftAnklePivot.rotation.x = TARGET.leftAnkle * ease;
}
