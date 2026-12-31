/**
 * running-female — 女性跑步动作（移动类 · 循环）
 *
 * 【第43轮 · 步态四口】gait 轴的女跑模块。路由：characters.js runAlong() 按
 *   char.gait==='female' 时 enterAction('running_female')（男跑/方头仍走 'running'）。
 *
 * 女性差异的数值来源：工坊 `动作库/变体-步态/` 对 UAL1 男跑 vs run-female 的
 *   实测量化（`动作库/变体-步态/README.md` §三，单位：度，峰对峰）：
 *     步幅   109.9 vs 116.9 ⇒ 腿摆 ×0.93（接近，跑步步幅男女本就趋同）
 *     摆臂   36.4 vs 22.3   ⇒ 臂摆显著加大（但跑步臂基础摆幅大，×1.63 全量映射过夸张，
 *                              取 ×1.35 并保持前臂 90° 弯曲——跑步摆臂特征在弯肘不在幅）
 *     髋扭转 35.6 vs 2.6    ⇒ 腰扭 0.08 → 0.20 rad ≈ 11.5° 单侧
 *   注：工坊量的是 UAL1 源骨骼实际角活动，5010 手写 pivot 值口径不同，
 *   按「相对比例」映射 + 出图肉眼验收。帧表资产真源：动作库/变体-步态/女跑/导出/Run_Female.json（不装机）。
 *
 * 结构与 running.js 完全同构（步频2倍、腾空起伏、P16 脚底接地、三帧快照同形导出）。
 */
export const id = 'running_female';
export const category = 'locomotion';

// 女性步态参数（相对 running.js 男版的差异，全部有工坊量化依据）
const LEG_SWING = 1.0 * 0.93;      // 步幅 ×0.93
const ARM_SWING = 1.2 * 1.35;      // 摆臂 ×1.35
const LEG_EXTRA = 1.1;             // 腿部再乘系数（同男版）
const HIP_TWIST = 0.20;            // 髋扭：男 0.08 → 0.20
const BODY_BOB = 0.10;             // 腾空起伏略柔（男 0.12）

export function update(ctx, dt) {
  // 步频2倍（同男版口径）
  ctx.walkPhase += dt * ctx.walkSpeed * 2.0;
  const swing = Math.sin(ctx.walkPhase) * LEG_SWING;
  const armSwing = Math.sin(ctx.walkPhase) * ARM_SWING;
  const swingAbs = Math.abs(swing);
  const armAbs = Math.abs(armSwing);
  // 手臂前后摆动更大 + Z轴展开
  ctx.rightArmPivot.rotation.x = armSwing;
  ctx.leftArmPivot.rotation.x = -armSwing;
  ctx.rightArmPivot.rotation.z = armAbs * 0.12;
  ctx.leftArmPivot.rotation.z = -armAbs * 0.12;
  // 前臂弯曲约90度（跑步特征，男女同形）
  ctx.rightForearmPivot.rotation.x = 0.8 + armAbs * 0.2;
  ctx.leftForearmPivot.rotation.x = 0.8 + armAbs * 0.2;
  // 腕关节
  ctx.rightWristPivot.rotation.x = -armAbs * 0.15;
  ctx.leftWristPivot.rotation.x = -armAbs * 0.15;
  // 腿部摆动
  ctx.rightLegPivot.rotation.x = -swing * LEG_EXTRA;
  ctx.leftLegPivot.rotation.x = swing * LEG_EXTRA;
  // 小腿弯曲更大（膝盖抬高）
  ctx.rightShinPivot.rotation.x = Math.max(0, -swing) * 0.8 + Math.max(0, -swing) * Math.max(0, -swing) * 0.3;
  ctx.leftShinPivot.rotation.x = Math.max(0, swing) * 0.8 + Math.max(0, swing) * Math.max(0, swing) * 0.3;
  // 踝关节
  ctx.rightAnklePivot.rotation.x = Math.max(0, swing) * 0.3;
  ctx.leftAnklePivot.rotation.x = Math.max(0, -swing) * 0.3;
  // 身体上下浮动（腾空阶段，略柔于男版）
  ctx.bodyPivot.position.y = (1 - Math.cos(ctx.walkPhase * 2)) * BODY_BOB;
  ctx.bodyPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.07;
  // 身体前倾（冲刺姿态）
  ctx.bodyPivot.rotation.x = 0.13;
  // 肩部反向旋转更大
  ctx.rightShoulderPivot.rotation.z = swingAbs * 0.08;
  ctx.leftShoulderPivot.rotation.z = -swingAbs * 0.08;
  // 腰部扭转 — 女性跑步的胯部摆动（工坊量化 ×13）
  ctx.waistPivot.rotation.y = Math.sin(ctx.walkPhase) * HIP_TWIST;
  // 颈部+头部微低（注视前方）
  ctx.neckPivot.rotation.x = 0.1;
  ctx.neckPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.05;
  ctx.headPivot.rotation.x = 0.05;
  ctx.headPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.03;
  // P16: 脚底接地 — 跑步步幅更大，更需接地
  ctx.waistPivot.position.y = ctx._s * 2.925 - ctx._computeFootGroundSink();
}


/* ── 三帧快照（与 running.js 同形口径）────────────────────────
 * 只写 rotation.x 关节；y/z 摆动与位置量不进快照。相位取 p×π。 */
const _STRIDE_RAD = Math.PI;

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress || 0));
  const swing = Math.sin(p * _STRIDE_RAD) * LEG_SWING;
  const armSwing = Math.sin(p * _STRIDE_RAD) * ARM_SWING;
  const swingAbs = Math.abs(swing);
  const armAbs = Math.abs(armSwing);
  const neg = Math.max(0, -swing);
  const pos = Math.max(0, swing);
  return {
    root: { x: 0, y: 0, z: 0 },
    body: 0.13,
    neck: 0.1,
    head: 0.05,
    rightArm: armSwing,
    leftArm: -armSwing,
    rightForearm: 0.8 + armAbs * 0.2,
    leftForearm: 0.8 + armAbs * 0.2,
    rightWrist: -armAbs * 0.15,
    leftWrist: -armAbs * 0.15,
    rightLeg: -swing * LEG_EXTRA,
    leftLeg: swing * LEG_EXTRA,
    rightShin: neg * 0.8 + neg * neg * 0.3,
    leftShin: pos * 0.8 + pos * pos * 0.3,
    rightAnkle: pos * 0.3,
    leftAnkle: neg * 0.3,
  };
}
