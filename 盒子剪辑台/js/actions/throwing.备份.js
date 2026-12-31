/**
 * throwing — 掷剑（第61轮·武器攻击类 · 一次性）
 * 侧身蓄力→挥臂掷出（武器离手 at≈0.40 由 propScript 编排）→随挥目送→收招
 * update 与 getPoseSnapshot 共读 KEYFRAMES（双通道镜像，2026-11-09 对拍修正）。
 *
 * 关节数值如实对应原 update 各段 elerp 的 from/to；rootZ 无位移（原地掷出）。
 * 武器离手不是本模块的事：道具轨道由 macroToTimeline 展开的 prop_drop/prop_fly
 * 事件驱动 —— 本体与道具解耦，seek/暂停天然正确。
 */
export const id = 'throwing';
export const category = 'combat';
export const duration = 1.2;     // 时长依据：ACTION_LIBRARY throw_light duration=1.2
export const isOneShot = true;
export const isFixed = true;     // 原地掷出，无 group 位移

// 四阶段：0~0.33 侧身蓄力（右臂后引）｜0.33~0.55 挥臂掷出｜0.55~0.8 随挥目送｜0.8~1 收招
// 2026-11-09 双通道对拍修正：插值段切角致双踝插地最深 0.128（p≈0.44）。在超阈段
//   [0,0.33]（蓄力蹲 0.031）与 [0.33,0.55]（挥臂 0.128）内各均匀插 3 帧：腿角取原表
//   smoothstep 插值、rootY 用 rig 实测解到双踝贴地零点（插后全程插地 ≤0.02，见
//   _方块世界-过程归集/07-探针/2026-11-09-插帧数值现算输出.txt）。
const KEYFRAMES = [
  { t: 0.00, waist: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, body: 0, rightArm: 0, rightForearm: 0, neck: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, rootY: 0 },
  { t: 0.083, waist: -0.07, leftShoulder: 0.141, leftArm: 0.188, leftForearm: -0.25, leftWrist: -0.062, body: -0.012, rightArm: -0.062, rightForearm: -0.125, neck: -0.009, rightLeg: -0.016, leftLeg: -0.031, rightShin: 0.023, leftShin: 0.07, rightAnkle: 0, leftAnkle: 0, rootY: -0.003 },
  { t: 0.165, waist: -0.225, leftShoulder: 0.45, leftArm: 0.6, leftForearm: -0.8, leftWrist: -0.2, body: -0.04, rightArm: -0.2, rightForearm: -0.4, neck: -0.03, rightLeg: -0.05, leftLeg: -0.1, rightShin: 0.075, leftShin: 0.225, rightAnkle: 0, leftAnkle: 0, rootY: -0.032 },
  { t: 0.248, waist: -0.38, leftShoulder: 0.759, leftArm: 1.013, leftForearm: -1.35, leftWrist: -0.337, body: -0.067, rightArm: -0.337, rightForearm: -0.675, neck: -0.051, rightLeg: -0.084, leftLeg: -0.169, rightShin: 0.127, leftShin: 0.38, rightAnkle: 0, leftAnkle: 0, rootY: -0.089 },
  { t: 0.33, waist: -0.45, leftShoulder: 0.9, leftArm: 1.2, leftForearm: -1.6, leftWrist: -0.4, body: -0.08, rightArm: -0.4, rightForearm: -0.8, neck: -0.06, rightLeg: -0.1, rightShin: 0.15, rightAnkle: 0, leftLeg: -0.2, leftShin: 0.45, leftAnkle: 0, rootY: -0.125 },
  { t: 0.385, waist: -0.333, leftShoulder: 0.525, leftArm: 0.669, leftForearm: -1.319, leftWrist: -0.291, body: -0.044, rightArm: -0.416, rightForearm: -0.816, neck: -0.032, rightLeg: -0.155, leftLeg: -0.138, rightShin: 0.266, leftShin: 0.395, rightAnkle: -0.062, leftAnkle: -0.031, rootY: -0.063 },
  { t: 0.44, waist: -0.075, leftShoulder: -0.3, leftArm: -0.5, leftForearm: -0.7, leftWrist: -0.05, body: 0.035, rightArm: -0.45, rightForearm: -0.85, neck: 0.03, rightLeg: -0.275, leftLeg: 0, rightShin: 0.52, leftShin: 0.275, rightAnkle: -0.2, leftAnkle: -0.1, rootY: -0.012 },
  { t: 0.495, waist: 0.183, leftShoulder: -1.125, leftArm: -1.669, leftForearm: -0.081, leftWrist: 0.191, body: 0.114, rightArm: -0.484, rightForearm: -0.884, neck: 0.092, rightLeg: -0.395, leftLeg: 0.138, rightShin: 0.774, leftShin: 0.155, rightAnkle: -0.338, leftAnkle: -0.169, rootY: -0.085 },
  { t: 0.55, waist: 0.30, leftShoulder: -1.5, leftArm: -2.2, leftForearm: 0.2, leftWrist: 0.3, body: 0.15, rightArm: -0.5, rightForearm: -0.9, neck: 0.12, rightLeg: -0.45, rightShin: 0.89, rightAnkle: -0.4, leftLeg: 0.2, leftShin: 0.1, leftAnkle: -0.2, rootY: -0.155 },
  { t: 0.80, waist: 0.15, leftShoulder: -1.0, leftArm: -1.6, leftForearm: 0.1, leftWrist: 0.2, body: 0.08, rightArm: -0.4, rightForearm: -0.6, neck: 0.10, rightLeg: -0.3, rightShin: 0.64, rightAnkle: -0.25, leftLeg: 0.18, leftShin: 0.05, leftAnkle: -0.1, rootY: -0.065 },
  { t: 1.00, waist: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, body: 0, rightArm: 0, rightForearm: 0, neck: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, rootY: 0 },
];

/** 按 progress 取 KEYFRAMES 的 smoothstep 插值姿态；update 与 getPoseSnapshot 共用 */
function samplePose(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT);
      const out = { root: {
        x: 0,
        y: (a.rootY ?? 0) + ((b.rootY ?? 0) - (a.rootY ?? 0)) * ease,
        z: 0,
      } };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootY') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: last.rootY ?? 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't' || k === 'rootY') continue;
    out[k] = last[k];
  }
  return out;
}

/** 关节快照（0~1）：供 pose-sequence-builder / getTransitionActionJoints 平滑插帧 */
export function getPoseSnapshot(progress) {
  return samplePose(progress);
}

export function update(ctx, dt) {
  ctx.throwElapsed += dt;
  // 首帧锁定站立高度（throwWeapon() 不设 Y 基准）：跨步/重心下沉以它为基准
  if (ctx.throwElapsed <= dt) ctx.throwBaseY = ctx.group.position.y;
  const p = Math.min(ctx.throwElapsed / ctx.throwDuration, 1);
  // 双通道镜像（2026-11-09 对拍修正）：与 getPoseSnapshot 同表同 smoothstep。
  // 原 elerp+相位分段与快照缓动/时间轴不同源，且 p≥0.8 直接 _resetPose 归零早于快照收招段
  // （p=0.80 处两通道差 1.6rad）。
  const s = samplePose(p);
  ctx.waistPivot.rotation.y = s.waist;   // 腰扭转走 y 轴；快照口径只收 rotation.x（错轴分歧=第 4 类设计分歧，禁修不动）
  ctx.leftShoulderPivot.rotation.x = s.leftShoulder;
  ctx.leftArmPivot.rotation.x = s.leftArm;
  ctx.leftForearmPivot.rotation.x = s.leftForearm;
  ctx.leftWristPivot.rotation.x = s.leftWrist;
  ctx.bodyPivot.rotation.x = s.body;
  ctx.rightArmPivot.rotation.x = s.rightArm;
  ctx.rightForearmPivot.rotation.x = s.rightForearm;
  ctx.neckPivot.rotation.x = s.neck;
  ctx.rightLegPivot.rotation.x = s.rightLeg;
  ctx.leftLegPivot.rotation.x = s.leftLeg;
  ctx.rightShinPivot.rotation.x = s.rightShin;
  ctx.leftShinPivot.rotation.x = s.leftShin;
  ctx.rightAnklePivot.rotation.x = s.rightAnkle;
  ctx.leftAnklePivot.rotation.x = s.leftAnkle;
  ctx.group.position.y = ctx.throwBaseY + s.root.y;

  if (ctx.throwElapsed >= ctx.throwDuration) {
    ctx.state = 'idle';
    ctx._resetPose();
    ctx.group.position.y = ctx.throwBaseY;
  }
}
