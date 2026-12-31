/**
 * slide-landing — 落地滑行动作（移动类 · 一次性）
 *
 * 语义：落地后单腿伸直贴地滑行、另一腿弯曲支撑，身体后仰减速。
 * 这是「一次性移动动作」：动画姿态播放一次即结束，位移在同一 duration 内同步完成。
 *
 * 关键设计（第91轮）：用移动进度 p = _moveWalkedLen/_moveTotalLen 驱动，天然与位移同步。
 *
 * variant（通过 ctx._moveVariant 传递）：
 *   'left'  ：左腿伸直贴地滑行，右腿弯曲支撑
 *   'right' ：右腿伸直贴地滑行，左腿弯曲支撑
 *   'neutral'（默认）：双腿微屈并滑
 */
import { elerp } from './_context.js?v=202612292140';
import { easeLerp } from '../animation-engine.js?v=202612292140';   // 快照专用：不依赖 ctx 的同一缓动实现

export const id = 'slide_landing';
export const category = 'locomotion';

export function update(ctx, dt) {
  let p;
  if (ctx._moveTotalLen > 0) {
    p = Math.min(1, (ctx._moveWalkedLen || 0) / ctx._moveTotalLen);
  } else {
    ctx.slideElapsed = (ctx.slideElapsed || 0) + dt;
    p = ctx.slideDuration > 0 ? Math.min(1, ctx.slideElapsed / ctx.slideDuration) : 0;
  }
  const variant = ctx._moveVariant || 'neutral';
  const straightLeft = variant === 'left';
  const straightRight = variant === 'right';

  // 滑行减速包络：开始滑得快(身体后仰大)，结束收腿站起
  const glide = Math.sin(Math.min(p, 1) * Math.PI);

  // 身体后仰减速（重心后移）
  ctx.bodyPivot.rotation.x = elerp(ctx, 0, -0.5, glide);
  ctx.waistPivot.rotation.x = elerp(ctx, 0, -0.2, glide);
  ctx.bodyPivot.position.y = elerp(ctx, 0, -0.3, glide);

  if (straightLeft) {
    // 左腿伸直前伸贴地滑行，右腿弯曲支撑
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -0.6, glide);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.1, glide);
    ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, -0.15, glide);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, 0.7, glide);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.6, glide);
    ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, 0.25, glide);
  } else if (straightRight) {
    // 右腿伸直前伸贴地滑行，左腿弯曲支撑
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -0.6, glide);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.1, glide);
    ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, -0.15, glide);
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, 0.7, glide);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.6, glide);
    ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, 0.25, glide);
  } else {
    // neutral：双腿微屈并滑
    ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -0.3, glide);
    ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -0.3, glide);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.3, glide);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.3, glide);
  }

  // 手臂后摆维持平衡
  ctx.rightArmPivot.rotation.x = elerp(ctx, 0, -0.4, glide);
  ctx.leftArmPivot.rotation.x = elerp(ctx, 0, -0.4, glide);
  ctx.rightShoulderPivot.rotation.z = elerp(ctx, 0, 0.15, glide);
  ctx.leftShoulderPivot.rotation.z = elerp(ctx, 0, -0.15, glide);
  // 头部后仰
  ctx.neckPivot.rotation.x = elerp(ctx, 0, -0.2, glide);
  ctx.headPivot.rotation.x = elerp(ctx, 0, -0.15, glide);

  if (ctx._moveTotalLen <= 0 && ctx.slideElapsed >= ctx.slideDuration) {
    ctx.state = 'idle';
    ctx._resetPose();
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

export function getPoseSnapshot(progress, variant) {
  const p = Math.max(0, Math.min(1, progress || 0));
  // update 用滑行包络 glide = sin(p×π) 驱动全部关节；快照沿用同一包络。
  const glide = Math.sin(p * Math.PI);
  const L = (a, b) => easeLerp(a, b, glide);
  // 【第16轮】variant 由调用方按节点数据传入（同 leap-forward）。
  const v = (variant === 'left' || variant === 'right') ? variant : 'neutral';
  const out = {
    root: { x: 0, y: 0, z: 0 },
    body: L(0, -0.5), waist: L(0, -0.2),
    rightLeg: L(0, -0.3), leftLeg: L(0, -0.3),
    rightShin: L(0, 0.3), leftShin: L(0, 0.3),
    rightArm: L(0, -0.4), leftArm: L(0, -0.4),
    neck: L(0, -0.2), head: L(0, -0.15),
  };
  // 伸直腿那侧 0.7/0.6/0.25，支撑腿那侧 -0.6/0.1/-0.15（update 的左右两支，ankle 也在内）。
  // neutral 分支 update 不写 ankle ⇒ 快照也不给 ankle（保持与既有行为一致，不凭空引入键）。
  if (v === 'left') {
    out.rightLeg = L(0, -0.6); out.rightShin = L(0, 0.1); out.rightAnkle = L(0, -0.15);
    out.leftLeg = L(0, 0.7); out.leftShin = L(0, 0.6); out.leftAnkle = L(0, 0.25);
  } else if (v === 'right') {
    out.leftLeg = L(0, -0.6); out.leftShin = L(0, 0.1); out.leftAnkle = L(0, -0.15);
    out.rightLeg = L(0, 0.7); out.rightShin = L(0, 0.6); out.rightAnkle = L(0, 0.25);
  }
  return out;
}
