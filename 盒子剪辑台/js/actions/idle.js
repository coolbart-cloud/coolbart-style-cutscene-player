/**
 * idle — 待机动作（移动类 · 循环）
 * 多频率呼吸 + 重心微移 + 手臂有机摆动 + 头部微动 + 腿部阻尼恢复站立
 */
export const id = 'idle';
export const category = 'locomotion';

export function update(ctx, dt) {
  // v4: 增强idle — 多频率呼吸 + 重心微移 + 手臂有机摆动
  const t = ctx._time;
  // 主呼吸（慢）+ 次呼吸（快）= 更有机的胸腔起伏
  const breath = Math.sin(t * 1.5) * 0.018 + Math.sin(t * 3.2) * 0.005;
  ctx.bodyPivot.position.y = breath;
  // 头部有机微动（多频率叠加替代单频率sin）
  ctx.headPivot.rotation.x = Math.sin(t * 0.8) * 0.008 + Math.sin(t * 2.3) * 0.004;
  ctx.headPivot.rotation.z = Math.sin(t * 0.6) * 0.005;
  // 颈部独立微动
  ctx.neckPivot.rotation.y = Math.sin(t * 0.45) * 0.015;
  // 手臂自然摆动 — 使用不同频率避免对称机械感
  ctx.rightArmPivot.rotation.x = Math.sin(t * 0.7) * 0.025 + Math.sin(t * 1.9) * 0.008;
  ctx.leftArmPivot.rotation.x = -Math.sin(t * 0.7 + 0.3) * 0.025 - Math.sin(t * 1.9 + 0.5) * 0.008;
  // 肩部呼吸跟随
  ctx.rightShoulderPivot.rotation.x = Math.sin(t * 1.5) * 0.01;
  ctx.leftShoulderPivot.rotation.x = Math.sin(t * 1.5) * 0.01;
  // P16: 腿部姿态阻尼恢复站立 — 走路结束后腿会永远冻结在最后摆角，
  // 用阻尼趋近 0（站立），配合 crossfade 的旧姿态混合，停下动作自然收腿。
  {
    const rec = Math.min(1, dt * 8);
    ctx.rightLegPivot.rotation.x += (0 - ctx.rightLegPivot.rotation.x) * rec;
    ctx.leftLegPivot.rotation.x += (0 - ctx.leftLegPivot.rotation.x) * rec;
    ctx.rightShinPivot.rotation.x += (0 - ctx.rightShinPivot.rotation.x) * rec;
    ctx.leftShinPivot.rotation.x += (0 - ctx.leftShinPivot.rotation.x) * rec;
    ctx.rightAnklePivot.rotation.x += (0 - ctx.rightAnklePivot.rotation.x) * rec;
    ctx.leftAnklePivot.rotation.x += (0 - ctx.leftAnklePivot.rotation.x) * rec;
    // 腰高阻尼恢复基准（清除走路接地下沉的残留）
    ctx.waistPivot.position.y += (ctx._s * 2.925 - ctx.waistPivot.position.y) * rec;
    ctx._footSink = (ctx._footSink || 0) * (1 - rec);
  }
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

const _IDLE_TIME = 2.0;   // `action-assets.js` 的 idle.duration = 2.0，秒

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress || 0));
  // update 用 ctx._time（动作内的绝对时间）驱动多频率呼吸。快照取 t = progress × 时长。
  const t = p * _IDLE_TIME;
  return {
    root: { x: 0, y: 0, z: 0 },
    // 呼吸写的是 bodyPivot.position.y（高度），不是旋转 ⇒ 不进快照。
    head: Math.sin(t * 0.8) * 0.008 + Math.sin(t * 2.3) * 0.004,
    rightArm: Math.sin(t * 0.7) * 0.025 + Math.sin(t * 1.9) * 0.008,
    leftArm: -Math.sin(t * 0.7 + 0.3) * 0.025 - Math.sin(t * 1.9 + 0.5) * 0.008,
    rightShoulder: Math.sin(t * 1.5) * 0.01,
    leftShoulder: Math.sin(t * 1.5) * 0.01,
    // 腿部：update 的职责是把腿「阻尼恢复到站立」，终态是 0 ⇒ 快照写 0。
    // 这一条让 idle 卡的姿态确定，不再取到上一次动作留下的摆角。
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0,
    rightAnkle: 0, leftAnkle: 0,
  };
}
