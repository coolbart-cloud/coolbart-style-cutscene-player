/**
 * running — 跑步动作（移动类 · 循环）
 * 基于 walking 但步频2倍、手臂摆动更大、身体前倾、膝盖抬高、上下浮动更大
 */
export const id = 'running';
export const category = 'locomotion';

export function update(ctx, dt) {
  // P10: 跑步动作 — 基于 walking 但更快、更有力量
  ctx.walkPhase += dt * ctx.walkSpeed * 2.0;  // 步频2倍
  const swing = Math.sin(ctx.walkPhase) * 1.0;  // 摆动幅度更大
  const swingAbs = Math.abs(swing);
  // 手臂前后摆动更大 + Z轴展开
  ctx.rightArmPivot.rotation.x = swing * 1.2;
  ctx.leftArmPivot.rotation.x = -swing * 1.2;
  ctx.rightArmPivot.rotation.z = swingAbs * 0.12;
  ctx.leftArmPivot.rotation.z = -swingAbs * 0.12;
  // 前臂弯曲更大（跑步时手臂弯曲约90度）
  ctx.rightForearmPivot.rotation.x = 0.8 + swingAbs * 0.2;
  ctx.leftForearmPivot.rotation.x = 0.8 + swingAbs * 0.2;
  // 腕关节
  ctx.rightWristPivot.rotation.x = -swingAbs * 0.15;
  ctx.leftWristPivot.rotation.x = -swingAbs * 0.15;
  // 腿部摆动更大
  ctx.rightLegPivot.rotation.x = -swing * 1.1;
  ctx.leftLegPivot.rotation.x = swing * 1.1;
  // 小腿弯曲更大（膝盖抬高）
  ctx.rightShinPivot.rotation.x = Math.max(0, -swing) * 0.8 + Math.max(0, -swing) * Math.max(0, -swing) * 0.3;
  ctx.leftShinPivot.rotation.x = Math.max(0, swing) * 0.8 + Math.max(0, swing) * Math.max(0, swing) * 0.3;
  // 踝关节
  ctx.rightAnklePivot.rotation.x = Math.max(0, swing) * 0.3;
  ctx.leftAnklePivot.rotation.x = Math.max(0, -swing) * 0.3;
  // 身体上下浮动更大（跑步时有腾空阶段）
  ctx.bodyPivot.position.y = (1 - Math.cos(ctx.walkPhase * 2)) * 0.12;
  ctx.bodyPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.08;
  // 身体前倾更大（冲刺姿态）
  ctx.bodyPivot.rotation.x = 0.15;
  // 肩部反向旋转更大
  ctx.rightShoulderPivot.rotation.z = swingAbs * 0.08;
  ctx.leftShoulderPivot.rotation.z = -swingAbs * 0.08;
  // 腰部扭转更大
  ctx.waistPivot.rotation.y = Math.sin(ctx.walkPhase) * 0.08;
  // 颈部+头部微低（冲刺时注视前方）
  ctx.neckPivot.rotation.x = 0.1;
  ctx.neckPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.05;
  ctx.headPivot.rotation.x = 0.05;
  ctx.headPivot.rotation.z = Math.sin(ctx.walkPhase) * 0.03;
  // P16: 脚底接地 — 支撑脚贴地（跑步步幅更大，悬空更明显，更需接地）
  ctx.waistPivot.position.y = ctx._s * 2.925 - ctx._computeFootGroundSink();
}


/* ── 三帧快照（第43轮 T4，`41-工作项-三格画面的可信度` §T4）────────────────────────
 * 为什么要它：取帧链路 `js/frame-render.js` 的第 3 步是「按 t 校正每个在场角色的姿态」，
 *   入口条件写的是 `if (mod && typeof mod.getPoseSnapshot === 'function')`。
 *   本文件此前没有这个导出 ⇒ 那一步整段跳过 ⇒ 三格画面是同一个残留姿态，
 *   用户看不出人物在动（实测：`walk` 卡三帧关节全 0，首帧 hash 与 `nod` 卡首帧逐字节相同）。
 *
 * 口径三条（与 22 个既有模块同形，见 `nodding.js`）：
 *   ① 关节写标量，等于 rotation.x；`root` 是位移，恒 {0,0,0}
 *      （位置由 `timeline.seek` 的路径插值负责，不进姿态快照）。
 *   ② 纯函数：不读 ctx、不改 ctx、不调 update。update 里的位置量与副作用
 *      （`bodyPivot.position.y`、`waistPivot.position.y`、`_computeFootGroundSink()`）不进快照。
 *   ③ 只写 update 里真正写 rotation.x 的关节。update 中属 rotation.y / rotation.z 的摆动
 *      不进快照 —— 快照口径只有 rotation.x（`frame-render.js` 的 `_jointsForApply` 注释写定）。
 */

const _STRIDE_RAD = Math.PI;   // 同 walking：一次 run 动作走过半步（180°）。

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress || 0));
  // 摆幅 1.0（walking 是 0.7），腿部再乘 1.1；相位取 p×π 的理由同 walking。
  const swing = Math.sin(p * _STRIDE_RAD) * 1.0;
  const swingAbs = Math.abs(swing);
  const neg = Math.max(0, -swing);
  const pos = Math.max(0, swing);
  return {
    root: { x: 0, y: 0, z: 0 },
    body: 0.15,                                     // update: bodyPivot.rotation.x = 0.15（常量）
    neck: 0.1,                                      // update: neckPivot.rotation.x = 0.1（常量）
    head: 0.05,                                     // update: headPivot.rotation.x = 0.05（常量）
    rightArm: swing * 1.2,
    leftArm: -swing * 1.2,
    rightForearm: 0.8 + swingAbs * 0.2,
    leftForearm: 0.8 + swingAbs * 0.2,
    rightWrist: -swingAbs * 0.15,
    leftWrist: -swingAbs * 0.15,
    rightLeg: -swing * 1.1,
    leftLeg: swing * 1.1,
    rightShin: neg * 0.8 + neg * neg * 0.3,
    leftShin: pos * 0.8 + pos * pos * 0.3,
    rightAnkle: pos * 0.3,
    leftAnkle: neg * 0.3,
  };
}
