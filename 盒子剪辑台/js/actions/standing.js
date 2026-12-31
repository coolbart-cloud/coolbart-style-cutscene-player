/**
 * standing — 站起动作（姿态类 · 一次性，sitBlend 回落到 0 后转 idle）
 * 从坐姿恢复站立：反向插值 + sitBlend 递减
 */
import { elerp } from './_context.js?v=202612292140';

export const id = 'standing';
export const category = 'pose';
export const duration = 0.25;    // 过渡时长依据：update 中 ctx.sitBlend 以 dt*4 递减，从 1 到 0 需 0.25s（与 sitting 的坐姿过渡时长一致）
export const isOneShot = true;   // 一次性：sitBlend<=0 时 state='idle' 收尾
export const isFixed = true;     // 原地动作：仅 group.position.y 从坐姿下沉量回升到地面基线，无水平位移
// WP43-1：与 sitting 共享 SIT_DROP=0.38 和同一地面基线，避免把已下沉的 group.y 再当基线叠减。
const SIT_DROP = 0.38;

// 关键帧（progress 0~1），数值如实提取自 update 各 elerp 的 from/to，与 sitting 完全镜像：
//   progress 语义：p=0 对应坐姿（sitBlend=1），p=1 对应站立（sitBlend=0）。
//   update 是单段反向 lerp（sitBlend 递减），无中间帧，故只取两端点，不新增臆造帧。
//   t=0（坐姿目标）：leg -π/2、shin +π/2、ankle -0.3、body 0.08、arm 0.4、forearm -0.6、rootY -0.5
//   t=1（站立基准）：各 elerp 起点均为 0，rootY 0
const KEYFRAMES = [
  { t: 0.0, rightLeg: -Math.PI / 2, leftLeg: -Math.PI / 2, rightShin: Math.PI / 2, leftShin: Math.PI / 2, rightAnkle: -0.3, leftAnkle: -0.3, body: 0.08, rightArm: 0.4, leftArm: 0.4, rightForearm: -0.6, leftForearm: -0.6, rootY: -0.38 },
  { t: 1.0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0, body: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rootY: 0 },
];

/**
 * 获取指定进度的关节快照（0~1）
 * 【迁移补全】供 pose-sequence-builder 的 getRegistryPose 调用，
 * 否则 getTransitionActionJoints 会降级到 ACTION_POSE_SNAPSHOTS 静态单帧，失去平滑插值。
 * 注：update 的 elerp 使用 ctx._currentEasing（角色当前缓动），快照无 ctx，
 * 按文件头「反向插值」语义取 smoothstep 近似（与 sitting 同款曲线）。
 */
export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT); // smoothstep（坐姿→站立平滑过渡）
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

export function update(ctx, dt) {
  // 第100轮 W1：sitBlend 必须有限才参与运算——该字段历史上只在本卡与 sitting 读写、
  //   角色构造器（_initActionCtx）从未初始化，直接 `undefined - dt*4 = NaN`
  //   会经 elerp 把 13 个关节全部打成 NaN（matrixWorld NaN → 角色只剩 2 个方块）。
  //   修法：读前兜底 0，写回夹取 [0,1]；NaN 永不进入姿态。
  const _sb0 = Number.isFinite(ctx.sitBlend) ? ctx.sitBlend : 0;
  ctx.sitBlend = Math.min(1, Math.max(0, _sb0 - dt * 4));
  const t = ctx.sitBlend;
  if (!ctx._actBasePos) {
    const baseline = (ctx.sitBlend > 0 && Number.isFinite(ctx._sitBaselineY)) ? ctx._sitBaselineY : ctx.group.position.y;
    ctx._actBasePos = { x: ctx.group.position.x, y: baseline, z: ctx.group.position.z };
    ctx._actGroundRefY = Number.isFinite(ctx.groundY) ? ctx.groundY : baseline;
  }
  ctx._actVerticalOwned = true;
  const rootY = -SIT_DROP * t;
  ctx._actRootOffset = { x: 0, y: rootY, z: 0 };
  ctx.group.position.y = ctx._actBasePos.y + rootY;
  ctx.rightLegPivot.rotation.x = elerp(ctx, 0, -Math.PI / 2, t);
  ctx.leftLegPivot.rotation.x = elerp(ctx, 0, -Math.PI / 2, t);
  ctx.rightShinPivot.rotation.x = elerp(ctx, 0, Math.PI / 2, t);
  ctx.leftShinPivot.rotation.x = elerp(ctx, 0, Math.PI / 2, t);
  ctx.rightAnklePivot.rotation.x = elerp(ctx, 0, -0.3, t);
  ctx.leftAnklePivot.rotation.x = elerp(ctx, 0, -0.3, t);
  ctx.bodyPivot.rotation.x = elerp(ctx, 0, 0.08, t);
  ctx.rightArmPivot.rotation.x = elerp(ctx, 0, 0.4, t);
  ctx.leftArmPivot.rotation.x = elerp(ctx, 0, 0.4, t);
  ctx.rightForearmPivot.rotation.x = elerp(ctx, 0, -0.6, t);
  ctx.leftForearmPivot.rotation.x = elerp(ctx, 0, -0.6, t);
  if (ctx.sitBlend <= 0) {
    ctx.isSitting = false;
    ctx._sitBaselineY = null;
    ctx.state = 'idle';
    ctx._resetPose();
  }
}
