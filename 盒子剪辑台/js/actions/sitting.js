/**
 * sitting — 坐下动作（姿态类 · 循环）
 * 平滑过渡到坐姿：整体下降 + 腿弯曲 + 手臂放膝上
 */
import { elerp } from './_context.js?v=202612292140';

export const id = 'sitting';
export const category = 'pose';
export const duration = 0.25;     // 过渡时长依据：update 中 ctx.sitBlend 以 dt*4 递增，0.25s 达到 1（完整坐姿），即关键帧跨度
export const isOneShot = false;   // 循环姿态：坐姿达成后持续保持（update 无 finishToIdle 收尾，与文件头「循环」一致）
export const isFixed = true;      // 原地动作：整体下沉 SIT_DROP，无水平位移（同 crouch 的 rootY 性质）
// WP43-1：按真实骨架包围盒把坐姿下沉从 0.5 校为 0.38（原值让臀部陷地约 0.12m）；并与 standing 共享同一地面基线。
export const SIT_DROP = 0.38;

// 关键帧：从 update 的 elerp 起点/终点如实提取（update 本身是单段 lerp，无中间帧，故只取两端点，不新增臆造帧）
// t=0 站立基准：各 elerp 起点均为 0，rootY 起点 0
// t=1 坐姿目标：各 elerp 终点 —— 腿 -π/2、胫 +π/2、踝 -0.3、躯干 0.08、上臂 0.4、前臂 -0.6、rootY -0.5
const KEYFRAMES = [
  { t: 0.0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, body: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rootY: 0 },
  { t: 1.0, rightLeg: -Math.PI / 2, leftLeg: -Math.PI / 2, rightShin: Math.PI / 2, leftShin: Math.PI / 2, rightAnkle: -0.3, leftAnkle: -0.3, body: 0.08, rightArm: 0.4, leftArm: 0.4, rightForearm: -0.6, leftForearm: -0.6, rootY: -0.38 },
];

/**
 * 获取指定进度的关节快照（0~1）
 * 【迁移补全】供 pose-sequence-builder 的 getRegistryPose 调用，
 * 否则 getTransitionActionJoints 会降级到 ACTION_POSE_SNAPSHOTS 静态单帧，失去平滑插值。
 * 注：update 的 elerp 使用 ctx._currentEasing（角色当前缓动），快照无 ctx，
 * 按文件头「平滑过渡」语义取 smoothstep 近似（与 crouch 同款曲线）。
 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（坐姿平滑过渡）
      const out = { root: { x: 0, y: a.rootY + (b.rootY - a.rootY) * ease, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't' || k === 'rootY') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  return { root: { x: 0, y: last.rootY, z: 0 }, rightLeg: last.rightLeg, leftLeg: last.leftLeg, rightShin: last.rightShin, leftShin: last.leftShin, rightAnkle: last.rightAnkle, leftAnkle: last.leftAnkle, body: last.body, rightArm: last.rightArm, leftArm: last.leftArm, rightForearm: last.rightForearm, leftForearm: last.leftForearm };
}

export function update(ctx, dt) {
  // 平滑过渡到坐姿
  // 第100轮 W1：sitBlend 同 standing 一样必须有限才参与运算（读前兜底 0、写回夹取 [0,1]），
  //   否则未初始化时 `undefined + dt*4 = NaN` 会让全身关节 NaN（与 standing 同源缺陷）。
  const _sb0 = Number.isFinite(ctx.sitBlend) ? ctx.sitBlend : 0;
  ctx.sitBlend = Math.min(1, Math.max(0, _sb0 + dt * 4));
  ctx.isSitting = true;
  // WP43-1：固定动作声明垂直所有权，逐帧把根偏移交给 tickAction 的地面合成（不再被地面钳制吞掉/写死）。
  if (!ctx._actBasePos) {
    ctx._actBasePos = { x: ctx.group.position.x, y: ctx.group.position.y, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : ctx.group.position.y;
  }
  ctx._actVerticalOwned = true;
  ctx._actRootOffset = { x: 0, y: 0, z: 0 };
  ctx._sitBaselineY = ctx._actBasePos.y;
  const t = ctx.sitBlend;
  // 整体下降
  const rootY = -SIT_DROP * t;
  ctx._actRootOffset = { x: 0, y: rootY, z: 0 };
  ctx.group.position.y = ctx._actBasePos.y + rootY;
  // 腿弯曲
  ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -Math.PI / 2, t);
  ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -Math.PI / 2, t);
  ctx.rightShinPivot.rotation.x = elerp(ctx, 0, Math.PI / 2, t);
  ctx.leftShinPivot.rotation.x = elerp(ctx, 0, Math.PI / 2, t);
  // 踝关节自然下垂
  ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, -0.3, t);
  ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, -0.3, t);
  // 身体微微前倾
  ctx.bodyPivot.rotation.x = elerp(ctx, 0, 0.08, t);
  // 手臂放在膝上
  ctx.rightArmPivot.rotation.x = elerp(ctx, 0, 0.4, t);
  ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.4, t);
  ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, -0.6, t);
  ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, -0.6, t);
}
