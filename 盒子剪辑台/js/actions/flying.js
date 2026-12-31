/**
 * flying — 飞行动作（移动类 · 一次性）
 *
 * 语义：超人式横向飞行，手臂并在身上（不伸直），身体平俯。
 * 这是「一次性移动动作」：动画姿态播放一次即结束，位移在同一 duration 内从起点到终点同步完成。
 *
 * 关键设计（第91轮）：本动作**不独立计时**，而是用移动进度 p = _moveWalkedLen/_moveTotalLen 驱动。
 * 位移走到哪、姿态就演到哪，天然与位移同步；位移走完由移动循环置 state='idle'。
 * 无移动进度时（防御：被直接 dispatch）回退到独立 elapsed 计时。
 *
 * variant（通过 ctx._moveVariant 传递）：
 *   'neutral'（默认）：双臂并拢在身体两侧
 *   'left'            ：左手向前伸出，右手并身
 *   'right'           ：右手向前伸出，左手并身
 */
import { elerp } from './_context.js?v=202612292140';
import { easeLerp } from '../animation-engine.js?v=202612292140';   // 快照专用：不依赖 ctx 的同一缓动实现

export const id = 'flying';
export const category = 'locomotion';

export function update(ctx, dt) {
  // 进度：优先用移动进度（与位移同步），回退独立计时
  let p;
  if (ctx._moveTotalLen > 0) {
    p = Math.min(1, (ctx._moveWalkedLen || 0) / ctx._moveTotalLen);
  } else {
    ctx.flyElapsed = (ctx.flyElapsed || 0) + dt;
    p = ctx.flyDuration > 0 ? Math.min(1, ctx.flyElapsed / ctx.flyDuration) : 0;
  }
  const variant = ctx._moveVariant || 'neutral';

  // 起降包络：起飞(前15%)→平飞(中70%)→降落(后15%)，让飞行有进入/退出过渡
  const lean = Math.sin(Math.min(p, 1) * Math.PI); // 0→1→0，起降处竖直、平飞段水平

  // 整体姿态：身体俯身(绕X轴前倾近水平)，模拟超人飞行
  ctx.bodyPivot.rotation.x = elerp(ctx, 0, 1.15, lean);
  ctx.waistPivot.rotation.x = elerp(ctx, 0, 0.25, lean);
  ctx.neckPivot.rotation.x = elerp(ctx, 0, 0.35, lean);
  ctx.headPivot.rotation.x = elerp(ctx, 0, 0.2, lean);

  // 双腿并拢向后伸直（超人式）
  ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -0.35, lean);
  ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -0.35, lean);
  ctx.rightShinPivot.rotation.x = elerp(ctx, 0, -0.15, lean);
  ctx.leftShinPivot.rotation.x = elerp(ctx, 0, -0.15, lean);
  ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, -0.1, lean);
  ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, -0.1, lean);

  // 手臂：默认并拢在身体两侧（不伸直）
  if (variant === 'left') {
    // 左手向前伸出，右手并身
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, -0.9, lean);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, -1.2, lean);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, 0.1, lean);
    ctx.rightShoulderPivot.rotation.x = elerp(ctx, 0, 0.15, lean);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, 0.35, lean);
    ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, 0.5, lean);
  } else if (variant === 'right') {
    // 右手向前伸出，左手并身
    ctx.rightShoulderPivot.rotation.x = elerp(ctx, 0, -0.9, lean);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, -1.2, lean);
    ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, 0.1, lean);
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, 0.15, lean);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.35, lean);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, 0.5, lean);
  } else {
    // neutral：双臂并拢贴身体两侧
    ctx.rightShoulderPivot.rotation.x = elerp(ctx, 0, 0.15, lean);
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, 0.15, lean);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, 0.35, lean);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.35, lean);
    ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, 0.5, lean);
    ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, 0.5, lean);
    ctx.rightWristPivot.rotation.x = elerp(ctx, 0, 0.1, lean);
    ctx.leftWristPivot.rotation.x = elerp(ctx, 0, 0.1, lean);
  }

  // 手臂 Z 轴微展（并身时的自然收拢，非伸直）
  ctx.rightArmPivot.rotation.z = elerp(ctx, 0, 0.12, lean);
  ctx.leftArmPivot.rotation.z = elerp(ctx, 0, -0.12, lean);

  // 飞行高度包络：平飞段轻微抬升，起降段贴地
  ctx.bodyPivot.position.y = Math.sin(Math.min(p, 1) * Math.PI) * 0.35;

  // 一次性动作收尾（仅独立计时回退路径需要；位移驱动路径由移动循环置 idle）
  if (ctx._moveTotalLen <= 0 && ctx.flyElapsed >= ctx.flyDuration) {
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
  // update 用移动进度 p = _moveWalkedLen/_moveTotalLen 驱动。快照直接令 p = progress。
  // 缓动与 update 的 elerp 同曲线：角色默认 _currentEasing = 'easeInOutSine'。
  const L = (a, b) => easeLerp(a, b, Math.sin(p * Math.PI));   // 起降包络 0→1→0
  // 【第16轮】variant 是**节点数据**（node.variant），取帧时由调用方传进来。
  //   原文写「_moveVariant 是播放期上下文，纯函数读不到」——这句只对「读运行时状态」成立，
  //   而取帧链路手上就有节点（cut-player.html 的 buildFrameActors 持有 n）。
  //   不传时按 'neutral'（既有 22 个模块的两参调用方不受影响）。
  const v = (variant === 'left' || variant === 'right') ? variant : 'neutral';
  const out = {
    root: { x: 0, y: 0, z: 0 },
    body: L(0, 1.15), waist: L(0, 0.25), neck: L(0, 0.35), head: L(0, 0.2),
    rightLeg: L(0, -0.35), leftLeg: L(0, -0.35),
    rightShin: L(0, -0.15), leftShin: L(0, -0.15),
    rightAnkle: L(0, -0.1), leftAnkle: L(0, -0.1),
  };
  // 手臂三段与 update 的分支逐一对应：伸出的那侧 -0.9/-1.2/+0.1，并身的那侧 +0.15/+0.35/+0.5。
  if (v === 'left') {
    out.leftShoulder = L(0, -0.9); out.leftArm = L(0, -1.2); out.leftForearm = L(0, 0.1);
    out.rightShoulder = L(0, 0.15); out.rightArm = L(0, 0.35); out.rightForearm = L(0, 0.5);
  } else if (v === 'right') {
    out.rightShoulder = L(0, -0.9); out.rightArm = L(0, -1.2); out.rightForearm = L(0, 0.1);
    out.leftShoulder = L(0, 0.15); out.leftArm = L(0, 0.35); out.leftForearm = L(0, 0.5);
  } else {
    out.rightShoulder = L(0, 0.15); out.leftShoulder = L(0, 0.15);
    out.rightArm = L(0, 0.35); out.leftArm = L(0, 0.35);
    out.rightForearm = L(0, 0.5); out.leftForearm = L(0, 0.5);
    out.rightWrist = L(0, 0.1); out.leftWrist = L(0, 0.1);
  }
  return out;
}
