/**
 * leap-forward — 前跃动作（移动类 · 一次性）
 *
 * 语义：向前跃出，单腿主导蹬地、另一腿跟进。跃起→空中伸展→落地。
 * 这是「一次性移动动作」：动画姿态播放一次即结束，位移在同一 duration 内同步完成。
 *
 * 关键设计（第91轮）：用移动进度 p = _moveWalkedLen/_moveTotalLen 驱动，天然与位移同步。
 *
 * variant（通过 ctx._moveVariant 传递）：
 *   'left'  ：左腿主导前跃（左腿前伸蹬地）
 *   'right' ：右腿主导前跃（右腿前伸蹬地）
 *   'neutral'（默认）：双腿并跃
 */
import { elerp } from './_context.js?v=202612292140';
import { easeLerp } from '../animation-engine.js?v=202612292140';   // 快照专用：不依赖 ctx 的同一缓动实现

export const id = 'leap_forward';
export const category = 'locomotion';

export function update(ctx, dt) {
  let p;
  if (ctx._moveTotalLen > 0) {
    p = Math.min(1, (ctx._moveWalkedLen || 0) / ctx._moveTotalLen);
  } else {
    ctx.leapElapsed = (ctx.leapElapsed || 0) + dt;
    p = ctx.leapDuration > 0 ? Math.min(1, ctx.leapElapsed / ctx.leapDuration) : 0;
  }
  const variant = ctx._moveVariant || 'neutral';
  const leadLeft = variant === 'left';
  const leadRight = variant === 'right';

  if (p < 0.25) {
    // 起跳：主导腿蹬地、后腿微屈蓄力
    const t = p / 0.25;
    const leadBend = elerp(ctx, 0, 0.5, t);
    const trailBend = elerp(ctx, 0, 0.3, t);
    ctx.leftLegPivot.rotation.x = leadLeft ? leadBend : trailBend;
    ctx.rightLegPivot.rotation.x = leadRight ? leadBend : trailBend;
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0, 0.4, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0, 0.4, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, 0, 0.25, t);
    ctx.bodyPivot.position.y = -t * 0.12;
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0, 0.3, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.3, t);
  } else if (p < 0.75) {
    // 空中伸展
    const t = (p - 0.25) / 0.5;
    ctx.bodyPivot.position.y = elerp(ctx, -0.12, 0.35, Math.sin(t * Math.PI));
    ctx.bodyPivot.rotation.x = elerp(ctx, 0.25, 0.35, t);
    if (leadLeft) {
      ctx.leftLegPivot.rotation.x = elerp(ctx, 0.5, -0.5, t);
      ctx.rightLegPivot.rotation.x = elerp(ctx, 0.3, 0.4, t);
    } else if (leadRight) {
      ctx.rightLegPivot.rotation.x = elerp(ctx, 0.5, -0.5, t);
      ctx.leftLegPivot.rotation.x = elerp(ctx, 0.3, 0.4, t);
    } else {
      ctx.rightLegPivot.rotation.x = elerp(ctx, 0.5, -0.25, t);
      ctx.leftLegPivot.rotation.x = elerp(ctx, 0.5, -0.25, t);
    }
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0.4, 0.15, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0.4, 0.15, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, 0.3, -0.5, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, 0.3, -0.5, t);
    ctx.rightShoulderPivot.rotation.x = elerp(ctx, 0, -0.2, t);
    ctx.leftShoulderPivot.rotation.x = elerp(ctx, 0, -0.2, t);
  } else {
    // 落地缓冲
    const t = (p - 0.75) / 0.25;
    const sink = Math.sin(t * Math.PI);
    ctx.bodyPivot.position.y = elerp(ctx, 0.35, 0, t);
    ctx.bodyPivot.rotation.x = elerp(ctx, 0.35, 0, t);
    ctx.rightLegPivot.rotation.x = elerp(ctx, -0.25, 0.3, t);
    ctx.leftLegPivot.rotation.x = elerp(ctx, -0.25, 0.3, t);
    ctx.rightShinPivot.rotation.x = elerp(ctx, 0.15, 0.4, t);
    ctx.leftShinPivot.rotation.x = elerp(ctx, 0.15, 0.4, t);
    ctx.rightArmPivot.rotation.x = elerp(ctx, -0.5, 0, t);
    ctx.leftArmPivot.rotation.x = elerp(ctx, -0.5, 0, t);
    ctx.bodyPivot.position.y -= sink * 0.1;
  }

  if (ctx._moveTotalLen <= 0 && ctx.leapElapsed >= ctx.leapDuration) {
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
  const out = { root: { x: 0, y: 0, z: 0 } };
  // 【第16轮】variant 由调用方按节点数据传入（见 action-registry 的同名注释）。
  //   缺省 'neutral' ⇒ 两腿同步写 trailBend，与修前行为逐位一致。
  const v = (variant === 'left' || variant === 'right') ? variant : 'neutral';
  const leadLeft = v === 'left', leadRight = v === 'right';
  // 三段与 update 的分段边界一致：起跳 0~0.25、空中 0.25~0.75、落地 0.75~1。
  if (p < 0.25) {
    const t = p / 0.25;
    const L = (a, b) => easeLerp(a, b, t);
    const lead = L(0, 0.5), trail = L(0, 0.3);     // update：leadBend / trailBend
    out.body = L(0, 0.25);
    out.leftLeg = leadLeft ? lead : trail;
    out.rightLeg = leadRight ? lead : trail;
    out.rightShin = L(0, 0.4); out.leftShin = L(0, 0.4);
    out.rightArm = L(0, 0.3); out.leftArm = L(0, 0.3);
  } else if (p < 0.75) {
    const t = (p - 0.25) / 0.5;
    const L = (a, b) => easeLerp(a, b, t);
    out.body = L(0.25, 0.35);
    if (leadLeft) {
      out.leftLeg = L(0.5, -0.5); out.rightLeg = L(0.3, 0.4);
    } else if (leadRight) {
      out.rightLeg = L(0.5, -0.5); out.leftLeg = L(0.3, 0.4);
    } else {
      out.rightLeg = L(0.5, -0.25); out.leftLeg = L(0.5, -0.25);
    }
    out.rightShin = L(0.4, 0.15); out.leftShin = L(0.4, 0.15);
    out.rightArm = L(0.3, -0.5); out.leftArm = L(0.3, -0.5);
    out.rightShoulder = L(0, -0.2); out.leftShoulder = L(0, -0.2);
  } else {
    // 落地缓冲：update 里三段写成同一组数值，变体不参与。
    const t = (p - 0.75) / 0.25;
    const L = (a, b) => easeLerp(a, b, t);
    out.body = L(0.35, 0);
    out.rightLeg = L(-0.25, 0.3); out.leftLeg = L(-0.25, 0.3);
    out.rightShin = L(0.15, 0.4); out.leftShin = L(0.15, 0.4);
    out.rightArm = L(-0.5, 0); out.leftArm = L(-0.5, 0);
  }
  return out;
}
