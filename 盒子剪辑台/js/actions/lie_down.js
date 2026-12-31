/**
 * lie_down — 躺下（标准动作组 · 循环姿态）
 * WP41 新加：「被击倒之后有明显躺地停留的时间段」。
 *
 * 语义与既有倒地系动作的区别：
 *   hit             —— 受击后仰脉冲（原地一下，不倒地）；
 *   stagger         —— 踉跄后退（站着的失衡步，随后回稳）；
 *   fall_back_stiff —— 僵直向后倒地，1.2s 一次性，末帧平躺但**结束即回 idle 起身**（不留地）；
 *   lie_down（本动作）—— 先向后仰倒（前 0.85s 由站姿倒向平躺），其后**保持仰卧不起**，
 *                     带极弱呼吸起伏，直到节点时长结束（isOneShot=false、isFixed=true），
 *                     不自行回 idle；是否起身由下一段动作节点决定。
 *
 * 姿态口径（按 v4 骨架实际包围盒量测对齐）：
 *   waist.rotation.x = -π/2（≈ -1.5708，绕 X 后仰 90°，躯干+双腿整体放平，面朝上）
 *   rootY = -0.654m（腰枢轴高 2.9×0.3=0.87m；放平后躯干/四肢背部最低点在腰心下方约 0.216m，
 *                   下沉 0.654 使整具身体最低点刚好贴住地面，呼吸鼓包 ±0.006 时不悬空/不穿地）
 *   注意：必须同时声明动作运行时的垂直所有权（_actVerticalOwned + _actRootOffset + _actBasePos），
 *         否则 tickAction 第 5 段地面钳制每帧把 group.y 重置回 groundY，腰心停在 0.87m，
 *         放平的身体会整体悬在地面上方约 0.65m（2026-12-28 WP42 实测根因）。
 *   四肢：双臂略张开贴地（left/rightArm.z 外展）、前臂微屈；双膝微屈一高一低（不对称更自然）。
 *
 * 时间轴：elapsed 由 ctx.actElapsed 计（enterAction 归零、seekActionClock 可回写 → seek 安全）；
 *   progress = elapsed / duration；前 FALL_TIME 秒倒下（p = elapsed / FALL_TIME，加速 e = p²），
 *   其后呼吸相位 breath = sin(2π (elapsed - FALL_TIME) / 2.4)。
 *   update 与 getPoseSnapshot 共用 sampleAt(elapsed)，两通道同源。
 */

export const id = 'lie_down';
export const category = 'pose';
export const duration = 3.2;
export const isOneShot = false;
export const isFixed = true;

/** 倒向平躺的用时（秒）：之后仰卧保持 + 微呼吸 */
const FALL_TIME = 0.85;
/** 呼吸周期（秒） */
const BREATH_PERIOD = 2.4;

/** 平躺目标姿态（{x,y,z} 三轴；x 为主轴，z 用于双臂外展、双腿微开） */
const TARGET = {
  waist: { x: -1.5708, y: 0, z: 0 },
  body: { x: 0.06, y: 0, z: 0 },
  neck: { x: -0.18, y: 0, z: 0 },
  head: { x: -0.08, y: 0, z: 0 },
  leftShoulder: { x: 0, y: 0, z: 0 },
  rightShoulder: { x: 0, y: 0, z: 0 },
  leftArm: { x: -0.22, y: 0, z: -0.42 },
  leftForearm: { x: -0.28, y: 0, z: 0 },
  leftWrist: { x: 0, y: 0, z: 0 },
  rightArm: { x: -0.18, y: 0, z: 0.38 },
  rightForearm: { x: -0.22, y: 0, z: 0 },
  rightWrist: { x: 0, y: 0, z: 0 },
  leftLeg: { x: -0.16, y: 0, z: -0.10 },
  leftShin: { x: 0.42, y: 0, z: 0 },
  leftAnkle: { x: -0.22, y: 0, z: 0 },
  rightLeg: { x: -0.08, y: 0, z: 0.08 },
  rightShin: { x: 0.30, y: 0, z: 0 },
  rightAnkle: { x: -0.18, y: 0, z: 0 },
};
const ROOT_Y = -0.654;
const JOINT_KEYS = Object.keys(TARGET);

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/**
 * 纯函数采样：给定动作内时刻 elapsed，返回 18 关节 {x,y,z} + rootY。
 * 分三段：
 *   1) 倒下（0 ≤ t < FALL_TIME）：e = p² 加速后仰；膝盖先软（腿屈曲随 sin(pπ) 鼓包再落到目标），
 *      双臂在失衡瞬间被动外扬（sin(pπ) 鼓包），躯干微蜷（body +0.30·sin(pπ)）后落平；
 *   2) 落定回弹（FALL_TIME ≤ t < FALL_TIME+0.35）：落地瞬间轻微回弹（指数衰减正弦），幅度 ≤0.03；
 *   3) 仰卧保持（其余时间）：目标姿态 + 微弱呼吸（body +0.025·breath、rootY +0.006·breath）。
 */
export function sampleAt(elapsed) {
  const t = Math.max(0, Number(elapsed) || 0);
  const p = clamp01(t / FALL_TIME);
  const e = p * p;                       // 加速倒下（重力感）
  const arc = Math.sin(p * Math.PI);     // 半程鼓包：0 → 1 → 0
  let bounce = 0;
  if (t > FALL_TIME) {
    const dt = t - FALL_TIME;
    bounce = Math.exp(-dt * 11) * Math.sin(dt * 24); // 落定衰减回弹
    if (dt > 0.5) bounce = 0;
  }
  let breath = 0;
  if (t > FALL_TIME) breath = Math.sin(((t - FALL_TIME) / BREATH_PERIOD) * Math.PI * 2);

  const joints = {};
  for (const k of JOINT_KEYS) {
    const g = TARGET[k];
    let x = g.x * e, y = g.y * e, z = g.z * e;
    if (k === 'waist') x += bounce * 0.035;
    if (k === 'body') { x += arc * 0.30 + (t > FALL_TIME ? (0.04 + 0.025 * breath) * clamp01((t - FALL_TIME) / 0.4) : 0) - bounce * 0.03; }
    if (k === 'neck' || k === 'head') x += arc * -0.22; // 倒下时收下巴（前屈）
    if (k === 'leftLeg' || k === 'rightLeg') x += arc * -0.32; // 膝盖先软：大腿前抬
    if (k === 'leftShin' || k === 'rightShin') x += arc * 0.58; // 小腿后折（屈膝）
    if (k === 'leftArm') { z += arc * -0.5; x += arc * -0.35; }
    if (k === 'rightArm') { z += arc * 0.5; x += arc * -0.35; }
    if (k === 'leftForearm' || k === 'rightForearm') x += arc * -0.35;
    joints[k] = { x, y, z };
  }
  const rootY = ROOT_Y * e + bounce * 0.022 + (t > FALL_TIME ? 0.006 * breath : 0);

  return { joints, rootY };
}

/** 三格取帧/快照契约：progress 0~1（= elapsed / duration）；返回 18 关节 {x,y,z} + root */
export function getPoseSnapshot(progress) {
  const p = clamp01(Number(progress) || 0);
  const s = sampleAt(p * duration);
  const out = { root: { x: 0, y: s.rootY, z: 0 } };
  for (const k of JOINT_KEYS) out[k] = { x: s.joints[k].x, y: s.joints[k].y, z: s.joints[k].z };
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed = (ctx.actElapsed || 0) + dt;
  const s = sampleAt(ctx.actElapsed);
  // root 基线：enterAction 每次进入都记录 ctx.jumpStartY（= 进入瞬间高度）；
  // 与 data-action 同一垂直表演合同：首次 update 捕获 _actBasePos，此后写 _actRootOffset
  // 并声明 _actVerticalOwned，让 tickAction 的地面钳制按 resolveGroundedScriptedY 保留 root.y。
  // 缺失 jumpStartY 时（离屏/工坊台座）用自有字段锁一次基线，绝不逐帧累加。
  if (!ctx._actBasePos) {
    const baseY = ctx.jumpStartY;
    ctx._actBasePos = {
      x: ctx.group.position.x,
      y: Number.isFinite(baseY) ? baseY : ctx.group.position.y,
      z: ctx.group.position.z,
    };
  }
  ctx.group.position.y = ctx._actBasePos.y + s.rootY;
  ctx._actRootOffset = { x: 0, y: s.rootY, z: 0 };
  ctx._actVerticalOwned = true;

  ctx.waistPivot.rotation.set(s.joints.waist.x, s.joints.waist.y, s.joints.waist.z);
  ctx.bodyPivot.rotation.set(s.joints.body.x, s.joints.body.y, s.joints.body.z);
  ctx.neckPivot.rotation.set(s.joints.neck.x, s.joints.neck.y, s.joints.neck.z);
  ctx.headPivot.rotation.set(s.joints.head.x, s.joints.head.y, s.joints.head.z);
  ctx.leftShoulderPivot.rotation.set(s.joints.leftShoulder.x, s.joints.leftShoulder.y, s.joints.leftShoulder.z);
  ctx.rightShoulderPivot.rotation.set(s.joints.rightShoulder.x, s.joints.rightShoulder.y, s.joints.rightShoulder.z);
  ctx.leftArmPivot.rotation.set(s.joints.leftArm.x, s.joints.leftArm.y, s.joints.leftArm.z);
  ctx.leftForearmPivot.rotation.set(s.joints.leftForearm.x, s.joints.leftForearm.y, s.joints.leftForearm.z);
  ctx.leftWristPivot.rotation.set(s.joints.leftWrist.x, s.joints.leftWrist.y, s.joints.leftWrist.z);
  ctx.rightArmPivot.rotation.set(s.joints.rightArm.x, s.joints.rightArm.y, s.joints.rightArm.z);
  ctx.rightForearmPivot.rotation.set(s.joints.rightForearm.x, s.joints.rightForearm.y, s.joints.rightForearm.z);
  ctx.rightWristPivot.rotation.set(s.joints.rightWrist.x, s.joints.rightWrist.y, s.joints.rightWrist.z);
  ctx.leftLegPivot.rotation.set(s.joints.leftLeg.x, s.joints.leftLeg.y, s.joints.leftLeg.z);
  ctx.leftShinPivot.rotation.set(s.joints.leftShin.x, s.joints.leftShin.y, s.joints.leftShin.z);
  ctx.leftAnklePivot.rotation.set(s.joints.leftAnkle.x, s.joints.leftAnkle.y, s.joints.leftAnkle.z);
  ctx.rightLegPivot.rotation.set(s.joints.rightLeg.x, s.joints.rightLeg.y, s.joints.rightLeg.z);
  ctx.rightShinPivot.rotation.set(s.joints.rightShin.x, s.joints.rightShin.y, s.joints.rightShin.z);
  ctx.rightAnklePivot.rotation.set(s.joints.rightAnkle.x, s.joints.rightAnkle.y, s.joints.rightAnkle.z);
}