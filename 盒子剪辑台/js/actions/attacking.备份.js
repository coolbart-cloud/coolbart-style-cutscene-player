/**
 * attacking — 攻击动作（战斗类 · 一次性）
 * 蓄力→挥砍→力尽保持→收招，四阶段
 * update 与 getPoseSnapshot 共读 KEYFRAMES（双通道镜像，2026-11-09 对拍修正）。
 */
export const id = 'attacking';
export const category = 'combat';
export const duration = 1.0;     // 时长依据：characters.js attack(duration=1) 默认值，update 用 ctx.attackDuration（action-assets attack=1.0）
export const isOneShot = true;   // 一次性：attackElapsed >= attackDuration 时 state='idle' 收尾
export const isFixed = true;     // 前冲位移最终复位回 attackStartZ（与 action-assets attack isFixed=true 对齐）

// 四阶段关键帧（progress 0~1），数值如实提取自 update 各阶段 elerp 的 from/to：
//   p<0.25 蓄力、p<0.55 挥砍、p<0.85 保持、p>=0.85 收招 _resetPose
// rootZ = group.position.z 前冲位移（挥砍段 -t*0.5 达 -0.5；保持段回 attackStartZ 即 0）
// waist 为 rotation.y（腰扭转）、其余关节为 rotation.x；bodyPivot.position.z（躯干摆动，位移）无快照通道，不输出。
//   腿部六键与 rootY（重心下沉）为设计值：蓄力/弓步语义（左前右后），update 同数值驱动（双通道同源），非从旧 update 提取。
// 2026-11-09 双通道对拍修正：段内 smoothstep 直线插值在关节空间切角，右腿中途经过近伸直位致双踝
//   插地最深 0.082（p≈0.40）。在插地段 [0.25,0.55] 与收招段 [0.85,1] 内各均匀插 3 帧：
//   腿角取原表 smoothstep 插值、rootY 用 rig 实测解到双踝贴地零点（插后全程插地 ≤0.02，见
//   _方块世界-过程归集/07-探针/2026-11-09-插帧数值现算输出.txt）。
const KEYFRAMES = [
  { t: 0.00, waist: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, body: 0, rightArm: 0, rightForearm: 0, neck: 0, rootZ: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, rootY: 0 },
  { t: 0.25, waist: -0.35, leftShoulder: 0.6, leftArm: 0.8, leftForearm: -1.2, leftWrist: -0.3, body: -0.1, rightArm: -0.3, rightForearm: -0.5, neck: 0, rootZ: 0, rightLeg: -0.18, rightShin: 0.45, rightAnkle: 0, leftLeg: -0.14, leftShin: 0.5, leftAnkle: 0, rootY: -0.073 },
  { t: 0.325, waist: -0.256, leftShoulder: 0.428, leftArm: 0.456, leftForearm: -0.95, leftWrist: -0.222, body: -0.053, rightArm: -0.3, rightForearm: -0.5, neck: 0.013, rootZ: -0.078, rightLeg: -0.222, leftLeg: -0.095, rightShin: 0.528, leftShin: 0.461, rightAnkle: -0.07, leftAnkle: -0.055, rootY: -0.038 },
  { t: 0.4, waist: -0.05, leftShoulder: 0.05, leftArm: -0.3, leftForearm: -0.4, leftWrist: -0.05, body: 0.05, rightArm: -0.3, rightForearm: -0.5, neck: 0.04, rootZ: -0.25, rightLeg: -0.315, leftLeg: 0.005, rightShin: 0.7, leftShin: 0.375, rightAnkle: -0.225, leftAnkle: -0.175, rootY: -0.028 },
  { t: 0.475, waist: 0.156, leftShoulder: -0.328, leftArm: -1.056, leftForearm: 0.15, leftWrist: 0.122, body: 0.153, rightArm: -0.3, rightForearm: -0.5, neck: 0.068, rootZ: -0.422, rightLeg: -0.408, leftLeg: 0.105, rightShin: 0.872, leftShin: 0.289, rightAnkle: -0.38, leftAnkle: -0.295, rootY: -0.093 },
  { t: 0.55, waist: 0.25, leftShoulder: -0.5, leftArm: -1.4, leftForearm: 0.4, leftWrist: 0.2, body: 0.2, rightArm: -0.3, rightForearm: -0.5, neck: 0.08, rootZ: -0.5, rightLeg: -0.45, rightShin: 0.95, rightAnkle: -0.45, leftLeg: 0.15, leftShin: 0.25, leftAnkle: -0.35, rootY: -0.146 },
  { t: 0.85, waist: 0, leftShoulder: -0.2, leftArm: -0.8, leftForearm: 0.2, leftWrist: 0.2, body: 0.05, rightArm: -0.3, rightForearm: -0.5, neck: 0.08, rootZ: 0, rightLeg: -0.28, rightShin: 0.8, rightAnkle: -0.3, leftLeg: 0.2, leftShin: 0.37, leftAnkle: -0.15, rootY: -0.089 },
  { t: 0.888, waist: 0, leftShoulder: -0.169, leftArm: -0.675, leftForearm: 0.169, leftWrist: 0.169, body: 0.042, rightArm: -0.253, rightForearm: -0.422, neck: 0.068, rootZ: 0, rightLeg: -0.236, leftLeg: 0.169, rightShin: 0.675, leftShin: 0.312, rightAnkle: -0.253, leftAnkle: -0.127, rootY: -0.063 },
  { t: 0.925, waist: 0, leftShoulder: -0.1, leftArm: -0.4, leftForearm: 0.1, leftWrist: 0.1, body: 0.025, rightArm: -0.15, rightForearm: -0.25, neck: 0.04, rootZ: 0, rightLeg: -0.14, leftLeg: 0.1, rightShin: 0.4, leftShin: 0.185, rightAnkle: -0.15, leftAnkle: -0.075, rootY: -0.022 },
  { t: 0.963, waist: 0, leftShoulder: -0.031, leftArm: -0.125, leftForearm: 0.031, leftWrist: 0.031, body: 0.008, rightArm: -0.047, rightForearm: -0.078, neck: 0.012, rootZ: 0, rightLeg: -0.044, leftLeg: 0.031, rightShin: 0.125, leftShin: 0.058, rightAnkle: -0.047, leftAnkle: -0.023, rootY: -0.002 },
  { t: 1.00, waist: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, body: 0, rightArm: 0, rightForearm: 0, neck: 0, rootZ: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, rootY: 0 },
];

/**
 * 按进度取 KEYFRAMES 的 smoothstep 插值姿态（0~1）。
 * update 与 getPoseSnapshot 共用本函数（双通道契约：两通道镜像同一套数值）。
 */
function samplePose(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（蓄力慢、挥砍快，段内平滑近似）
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

/**
 * 获取指定进度的关节快照（0~1）
 * 【迁移补全】供 pose-sequence-builder 的 getRegistryPose 调用，
 * 否则 getTransitionActionJoints 会降级到 ACTION_POSE_SNAPSHOTS 静态单帧，失去平滑插值。
 */
export function getPoseSnapshot(progress) {
  return samplePose(progress);
}

export function update(ctx, dt) {
  ctx.attackElapsed += dt;
  // 首帧锁定站立高度（attack() 不设 Y 基准）：腿弯/重心下沉以它为基准，收招还原
  if (ctx.attackElapsed <= dt) ctx.attackBaseY = ctx.group.position.y;
  const p = Math.min(ctx.attackElapsed / ctx.attackDuration, 1);
  // 双通道镜像（2026-11-09 对拍修正）：与 getPoseSnapshot 同表同 smoothstep。
  // 原 elerp+相位分段与快照缓动（snapOut vs smoothstep）/时间轴不同源，且 p≥0.85 直接
  // _resetPose 归零早于快照收招段（p=0.85 处两通道差 0.8rad）。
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
  ctx.group.position.y = ctx.attackBaseY + s.root.y;
  ctx.group.position.z = ctx.attackStartZ + s.root.z;
  // 原 bodyPivot.position.z 躯干前后摆（0.2→-0.4）为 update 独有位移通道，快照口径无位移键，
  // 为双通道镜像移除（_resetPose 保证入动作时为 0）。

  if (ctx.attackElapsed >= ctx.attackDuration) {
    ctx.state = 'idle';
    ctx._resetPose();
    ctx.group.position.x = ctx.attackStartX;
    ctx.group.position.z = ctx.attackStartZ;
    ctx.group.position.y = ctx.attackBaseY;
    // P5: 动作结束时自动关闭战斗混合空间
    if (ctx._combatBlendSpace.active) {
      ctx.setCombatBlend(null);
    }
  }
}
