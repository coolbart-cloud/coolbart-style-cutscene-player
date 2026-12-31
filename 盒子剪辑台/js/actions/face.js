/**
 * face — 面向目标动作（姿态类 · 一次性）
 * 整体 yaw 旋转到目标方向，保持身体姿态不变
 * 用于序列合成中角色朝向修正（原地无位移，固定动作）
 */
import { finishToIdle } from './_context.js?v=202612292140';

export const id = 'face';
export const category = 'pose';

export function update(ctx, dt) {
  ctx.faceElapsed = (ctx.faceElapsed || 0) + dt;
  const dur = ctx.faceDuration || 0.3;
  const p = Math.min(1, ctx.faceElapsed / dur);
  // 平滑旋转到目标 yaw（目标方向由 ctx.faceTargetYaw 指定，默认0=朝南）
  const targetYaw = ctx.faceTargetYaw ?? 0;
  const currentYaw = ctx.group.rotation.y;
  const easeP = p * p * (3 - 2 * p); // smoothstep
  ctx.group.rotation.y = currentYaw + (targetYaw - currentYaw) * easeP;
  if (ctx.faceElapsed >= dur) {
    finishToIdle(ctx);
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

export function getPoseSnapshot(progress) {
  // face 的 update 只写 ctx.group.rotation.y（整体朝向），一个关节都不动。
  // 朝向归 timeline.seek 的朝向插值管，不进姿态快照 ⇒ 全零。
  // 全零不是「没有快照」：`_jointsForApply` 先铺满 18 关节零基准再叠加快照，
  //   所以全零 = 确定的站立姿态，与「跳过校正、留残留」是两件事。
  return { root: { x: 0, y: 0, z: 0 } };
}
