/**
 * stop — 停步动作（姿态类 · 一次性）
 * 从移动状态阻尼恢复到站立姿态，清除走路残留的腿部摆角和接地下沉
 * 用于序列合成中移动→固定动作的过渡（原地无位移，固定动作）
 */
import { finishToIdle } from './_context.js?v=202612292140';

export const id = 'stop';
export const category = 'pose';
export const duration = 0.3;      // 过渡时长依据：update 内 const dur = ctx.stopDuration || 0.3（rules.json coherence.stopDuration=0.3，SSOT §3.4）
export const isOneShot = true;    // 一次性过渡：阻尼结束后 finishToIdle 回 idle（actions.json: isOneShot=true）
export const isFixed = true;      // 原地无位移

// 关键帧（update 为状态相关阻尼，无固定中间姿态，两端点如实提取）：
// t=0 制动残留：双膝微屈 0.30 —— 源：js/actions/action-assets.js ACTION_POSE_SNAPSHOTS.stop
//   （"停步：躯干微后倾、双腿微屈制动"，预烘焙自5010动作库；shin 屈膝为正与 crouch/land 约定一致）。
//   不含 body：stop 的 update 不操作 bodyPivot，躯干由上游姿态经 baseJoints 提供；
//   不含腿/踝/臂入口值：入口为 walk/run 残留（相位相关，本文件无固定数值），阻尼归零由 t=1 表达。
// t=1 站立：update 的阻尼目标 (0 - rotation) * rec，所有被阻尼旋转归零；rootY 恒 0
//   （stop 不写 group.position.y；waistPivot.position.y→baseY 与 _footSink→0 属腰高/FootIK 复位，非 root 偏移）。
// 阻尼速率 rec = min(1, dt*8) * (0.3 + p*0.7)（前快后慢），快照插值用 easeOutQuad 近似（同 land 吸收曲线）。
const KEYFRAMES = [
  { t: 0.0, rightShin: 0.30, leftShin: 0.30, rootY: 0 },
  { t: 1.0, rightShin: 0, leftShin: 0, rootY: 0 },
];

/**
 * 获取指定进度的关节快照（0~1）
 * 【迁移补全】供 pose-sequence-builder 的 getRegistryPose 调用，
 * 否则 getTransitionActionJoints 会降级到 ACTION_POSE_SNAPSHOTS 静态单帧，失去平滑插值。
 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = 1 - Math.pow(1 - localT, 2); // easeOutQuad（停步制动快速吸收）
      const out = { root: { x: 0, y: a.rootY + (b.rootY - a.rootY) * ease, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootY') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  return { root: { x: 0, y: last.rootY, z: 0 }, rightShin: last.rightShin, leftShin: last.leftShin };
}

export function update(ctx, dt) {
  ctx.stopElapsed = (ctx.stopElapsed || 0) + dt;
  const dur = ctx.stopDuration || 0.3;
  const p = Math.min(1, ctx.stopElapsed / dur);
  // 腿部阻尼恢复站立（同 idle 的腿部恢复逻辑，但带进度控制）
  const rec = Math.min(1, dt * 8) * (0.3 + p * 0.7);
  ctx.rightLegPivot.rotation.x += (0 - ctx.rightLegPivot.rotation.x) * rec;
  ctx.leftLegPivot.rotation.x += (0 - ctx.leftLegPivot.rotation.x) * rec;
  ctx.rightShinPivot.rotation.x += (0 - ctx.rightShinPivot.rotation.x) * rec;
  ctx.leftShinPivot.rotation.x += (0 - ctx.leftShinPivot.rotation.x) * rec;
  ctx.rightAnklePivot.rotation.x += (0 - ctx.rightAnklePivot.rotation.x) * rec;
  ctx.leftAnklePivot.rotation.x += (0 - ctx.leftAnklePivot.rotation.x) * rec;
  // 腰高恢复基准
  const baseY = (ctx._s || 1) * 2.925;
  ctx.waistPivot.position.y += (baseY - ctx.waistPivot.position.y) * rec;
  ctx._footSink = (ctx._footSink || 0) * (1 - rec);
  // 手臂自然回收
  ctx.rightArmPivot.rotation.x += (0 - ctx.rightArmPivot.rotation.x) * rec * 0.5;
  ctx.leftArmPivot.rotation.x += (0 - ctx.leftArmPivot.rotation.x) * rec * 0.5;
  if (ctx.stopElapsed >= dur) {
    finishToIdle(ctx);
  }
}
