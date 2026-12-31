/**
 * kneel_cough — 跪撑咳嗽（姿态类 · 循环）
 * 双膝跪地、上身前倾、一手撑膝一手捂嘴。与 crouch 的区别：
 *   crouch 是主动半蹲蓄力（膝弯 90°、脚不离地），kneel_cough 是被动跪地
 *   （双膝着地、上身前倾、根节点 Y 降到接近膝高），且伴随周期性咳嗽起伏。
 * 时长默认 1.5s，循环姿态（不自动回 idle，由后续动作接管）。
 * update 与 getPoseSnapshot 同进度基准（elapsed/duration + smoothstep），
 * 咳嗽脉冲为 progress 的确定函数、两通道同式（2026-11-09 对拍修正）。
 */

export const id = 'kneel_cough';
export const category = 'pose';
export const duration = 1.5;
export const isOneShot = false;
export const isFixed = true;

// 跪撑目标姿态（kneelBlend 0→1 时到达）：
//   rightLeg/leftLeg 髋微屈 -0.3（大腿近似垂直向下，双膝着地）、rightShin/leftShin 胫骨向后摆 1.7（小腿平贴地面）
//   body 前倾 0.5（≈29°）、neck 0.2、head 0.15
//   rightArm 前伸撑膝（-0.7，前臂微屈）、leftArm 贴体侧、leftForearm 屈肘 1.4 把右手抬到嘴前（捂嘴咳嗽）
//   rightAnkle/leftAnkle -0.2（脚背贴地；2026-11-09 补收：update 已驱动、快照缺收，镜像补齐）
//   rootY 降到 -1.0（双膝着地，臀部落到膝高上方）
const TARGET = {
  rightLeg: -0.3, leftLeg: -0.3,
  rightShin: 1.7, leftShin: 1.7,
  rightAnkle: -0.2, leftAnkle: -0.2,
  body: 0.5, neck: 0.2, head: 0.15,
  rightArm: -0.7, leftArm: -0.2,
  rightForearm: -0.2, leftForearm: -1.4,
  rootY: -0.19,
};

/** 咳嗽脉冲：0.6s 周期正半波，progress 的确定函数（update 与快照共用同式） */
function coughPulseOf(tSeconds) {
  return Math.max(0, Math.sin(tSeconds * Math.PI * 2 / 0.6));
}

/** 单点姿态（不含 root）：咳嗽增量随 ease 渐入，两通道同式 */
function poseAt(ease, coughPulse) {
  const out = {};
  for (const k of Object.keys(TARGET)) {
    if (k === 'rootY') continue;
    let extra = 0;
    if (k === 'body') extra = coughPulse * 0.15;      // 咳嗽时上身额外前倾
    if (k === 'neck' || k === 'head') extra = coughPulse * 0.1;
    if (k === 'leftArm') extra = -coughPulse * 0.2;  // 咳嗽时右手微抬
    out[k] = (TARGET[k] + extra) * ease;
  }
  return out;
}

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const t = p * duration;           // 与 update 的 elapsed 同源（p=elapsed/duration）
  const ease = p * p * (3 - 2 * p); // smoothstep
  const coughPulse = coughPulseOf(t);
  const out = { root: { x: 0, y: (TARGET.rootY - coughPulse * 0.05) * ease, z: 0 } };
  Object.assign(out, poseAt(ease, coughPulse));
  return out;
}

export function update(ctx, dt) {
  // 进度基准与快照同轴（2026-11-09 对拍修正）：原 blend 以 dt*2.5 速率 0.4s 到位 + elerp 驱动，
  // 快照是 p=elapsed/duration 的 smoothstep —— 时间轴/缓动双差（p=0.25 处两通道差 1.0）
  ctx.kneelCoughElapsed += dt;
  // WP43-1：固定动作声明垂直所有权，逐帧把根偏移交给 tickAction 的地面合成（不再被地面钳制吞掉/写死）。
  if (!ctx._actBasePos) {
    ctx._actBasePos = { x: ctx.group.position.x, y: ctx.group.position.y, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : ctx.group.position.y;
  }
  ctx._actVerticalOwned = true;
  ctx._actRootOffset = { x: 0, y: 0, z: 0 };

  ctx.kneelCoughPhase = (ctx.kneelCoughPhase || 0) + dt;
  ctx.kneelCoughBlend = Math.min(1, ctx.kneelCoughElapsed / duration);
  const t = ctx.kneelCoughBlend;
  const ease = t * t * (3 - 2 * t); // 与快照同式

  // 咳嗽周期：每 0.6s 一次短促咳嗽（相位=进行时间，与快照 t=p*duration 同源）
  const coughPulse = coughPulseOf(ctx.kneelCoughPhase);

  // 整体下降到跪地高度 + 咳嗽时 rootY 微沉（与快照同式，随 ease 渐入）
  const rootY = (TARGET.rootY - coughPulse * 0.05) * ease;
  ctx._actRootOffset = { x: 0, y: rootY, z: 0 };
  ctx.group.position.y = ctx._actBasePos.y + rootY;

  // 髋/膝/踝
  ctx.rightLegPivot.rotation.x = TARGET.rightLeg * ease;
  ctx.leftLegPivot.rotation.x = TARGET.leftLeg * ease;
  ctx.rightShinPivot.rotation.x = TARGET.rightShin * ease;
  ctx.leftShinPivot.rotation.x = TARGET.leftShin * ease;
  ctx.rightAnklePivot.rotation.x = TARGET.rightAnkle * ease;
  ctx.leftAnklePivot.rotation.x = TARGET.leftAnkle * ease;

  // 上身前倾 + 咳嗽起伏
  ctx.bodyPivot.rotation.x = (TARGET.body + coughPulse * 0.15) * ease;
  ctx.neckPivot.rotation.x = (TARGET.neck + coughPulse * 0.1) * ease;
  ctx.headPivot.rotation.x = (TARGET.head + coughPulse * 0.1) * ease;

  // 左手撑膝、右手捂嘴（咳嗽时右手微抬）
  ctx.rightArmPivot.rotation.x = TARGET.rightArm * ease;
  ctx.leftArmPivot.rotation.x = (TARGET.leftArm - coughPulse * 0.2) * ease;
  ctx.rightForearmPivot.rotation.x = TARGET.rightForearm * ease;
  ctx.leftForearmPivot.rotation.x = TARGET.leftForearm * ease;
}
