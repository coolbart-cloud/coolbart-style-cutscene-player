/**
 * catch_return — 接剑还掷（第68轮·武器攻/守扩编；第72轮·乙组手感重排）
 * 半空接住来袭武器，随即拧腰反手原路掷回（守中转攻核心）。
 *
 * 【时间轴（R0 单一化，全归一 p = actElapsed/actDuration，D=7 不变）】
 *   起势 1.44s / 发展 1.77s / 高潮 0.18s / 余韵 3.61s。
 *   归一边界：t1=0.2057（1.44/7）、t2=0.4586（3.21/7）、t3=0.4843（t2+0.18/7）。
 *   hitAt=0.47（注册表，3.29s）落在高潮段 [3.21,3.39] 内。
 *   余韵按 43 号 §15.4 拆三段：接剑 0.18s（掷出→目送落定）+
 *   掷回 1.4s（姿态冻结=同值保持，武器飞行走注册表 propScript 的 fly）+
 *   收势 2.03s（剑指指向目标）。掷回冻结段 update 直接赋值不插值，
 *   快照用同值关键帧对（K[7]/K[8] 同值）表达——这是 §15.4 冻结语义要求的
 *   唯一数值重复帧（非新姿态；R4 的 t=0.0429 起手静止帧是唯一新增姿态帧）。
 *
 * 【重排（R3）】相邻关键帧对中各关节 |Δ| 总和最大的一对=「蓄掷→掷出」（12.28），
 *   放进高潮段：K[5]@t2、K[6]@t3，punchIn 曲线末端斜率 4.0，爆发峰在 3.39s，
 *   位于 hitAt±0.15s 接触窗内。其余关键帧按原顺序填入：起势结束帧 K[2]@t1；
 *   发展段保持 K[3] 原 0.40（2.8s）位置、K[4] 紧贴高潮前（3.08s）；
 *   余韵帧按 §15.4 子段边界落位。
 *
 * 【手感（R4~R9）】
 *   R4 起势真静止：K[0]/K[1] 完全同值，前 0.30s 姿态不动（同值段直接赋值）。
 *   R5 曲线：起势 easeOutCubic、发展/蓄力 linear、高潮 punchIn、
 *       接剑与收势 settleOut、冻结/同值段直接赋值。
 *   R6 LAG 滞后表（归一公式 t_j = max(0,(t−LAG_j)/(1−LAG_j))，段边界连续），
 *      全部插值段生效；快照与 update 用同一 jointAt 实现，逐曲线逐滞后镜像。
 *   R7 hitstop（守方 0.10s，时间重映射、两端连续）：p≤0.47 原速；
 *      命中瞬间钉在 pEff=0.47；之后剩余行程拉伸回 1。全关节 pEff 驱动。
 *   R9 快照镜像（授权）：getPoseSnapshot 结构不动，各段曲线/滞后与 update 一致，
 *      冻结段同值。相邻关键帧间隔 ≥0.05s×duration，无弹推微段。
 *   关节数值全部沿用原 KEYFRAMES，一个不改；无位移（isFixed 原地表演）。
 *   武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'catch_return';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）         // 必须与文件名一致
export const category = 'combat';
export const duration = 2.20;     // 起势0.55 + 发展0.77 + 高潮0.16 + 余韵0.72（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;

// 关键帧（t 为归一值；waist 为 {x,y,z}（腰拧走 y 轴），其余关节为 x 轴标量）
const KEYFRAMES = [
  { t: 0.0,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // —— 起势·真静止（R4：与上一帧完全同值，前 0.30s 不动）——
  { t: 0.1,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // —— 起势结束帧（t1=1.44/7）：空手对来袭方向张开右臂（预备接）——
  { t: 0.25,
    waist: { x: 0.04, y: 0.15, z: 0 }, body: 0.06, neck: 0.05, head: 0.02,
    rightShoulder: 0, leftShoulder: 0.50, rightArm: -0.30, leftArm: 0.90,
    rightForearm: -0.50, leftForearm: -1.20, rightWrist: 0, leftWrist: 0.10,
    rightLeg: 0.15, leftLeg: -0.10, rightShin: 0.25, leftShin: 0.20, rightAnkle: -0.05, leftAnkle: -0.05 },
  // —— 发展·迎（保留原 2.8s 位）：武器飞近，右臂微调迎向武器轨迹（目视来袭）——
  { t: 0.5189,
    waist: { x: 0.02, y: -0.10, z: 0 }, body: -0.314, neck: -0.290, head: -0.320,
    rightShoulder: 0, leftShoulder: -0.010, rightArm: -0.810, leftArm: 2.260,
    rightForearm: -1.180, leftForearm: -0.860, rightWrist: 0, leftWrist: 0.270,
    rightLeg: 0.490, leftLeg: -0.270, rightShin: 0.590, leftShin: 0.540, rightAnkle: -0.05, leftAnkle: -0.220 },
  // —— 发展·接住（紧贴高潮前）：合掌迎住（接住姿态原样前移）——
  { t: 0.5743,
    waist: { x: 0.03, y: 0.18, z: 0 }, body: 0.04, neck: 0, head: -0.05,
    rightShoulder: 0, leftShoulder: -0.50, rightArm: -0.35, leftArm: 1.05,
    rightForearm: -0.55, leftForearm: -0.35, rightWrist: 0, leftWrist: 0,
    rightLeg: 0.20, leftLeg: -0.20, rightShin: 0.30, leftShin: 0.30, rightAnkle: -0.05, leftAnkle: -0.10 },
  // —— 高潮起（t2=3.21/7）：短暂持剑，拧腰反手蓄力（最大 Δ 对的前帧）——
  { t: 0.6,
    waist: { x: 0.05, y: -0.50, z: 0 }, body: -0.12, neck: -0.06, head: -0.10,
    rightShoulder: 0.30, leftShoulder: 0.85, rightArm: 0.55, leftArm: 1.20,
    rightForearm: -0.95, leftForearm: -1.55, rightWrist: 0, leftWrist: -0.40,
    rightLeg: 0.18, leftLeg: -0.35, rightShin: 0.30, leftShin: 0.55, rightAnkle: -0.05, leftAnkle: -0.10 },
  // —— 高潮末（t3=0.4843）：腰回拧、右臂向前鞭打掷回（最大 Δ 对的后帧，punchIn）——
  { t: 0.6727,
    waist: { x: 0.06, y: 0.42, z: 0 }, body: 0.18, neck: 0.08, head: 0.06,
    rightShoulder: -0.45, leftShoulder: -1.35, rightArm: -0.55, leftArm: -2.05,
    rightForearm: -0.85, leftForearm: 0.15, rightWrist: 0, leftWrist: 0.30,
    rightLeg: 0.45, leftLeg: -0.50, rightShin: 0.55, leftShin: 0.70, rightAnkle: -0.10, leftAnkle: -0.18 },
  // —— 余韵·接剑末（0.4843+0.18/7）：掷出随挥落定，目送武器飞向目标 ——
  { t: 0.689,
    waist: { x: 0.04, y: 0.30, z: 0 }, body: 0.12, neck: 0.06, head: 0.05,
    rightShoulder: -0.35, leftShoulder: -1.05, rightArm: -0.45, leftArm: -1.70,
    rightForearm: -0.70, leftForearm: 0.10, rightWrist: 0, leftWrist: 0.20,
    rightLeg: 0.35, leftLeg: -0.35, rightShin: 0.45, leftShin: 0.55, rightAnkle: -0.08, leftAnkle: -0.12 },
  // —— 掷回目送末（0.51+1.4/7）：第81轮 C 阶段摘除同值（43 :903 有内容的不动，
  //    原为 §15.4 冻结段：尾随武器飞远微调——抬头追视、持臂微抬、握柄微颤，
  //    各关节偏 0.04~0.12 rad，linear 匀速；段长 0.127 s 按慢带反推幅度）——
  { t: 0.816,
    waist: { x: 0.04, y: 0.36, z: 0 }, body: 0.312, neck: 0.316, head: 0.370,
    rightShoulder: -0.190, leftShoulder: -0.794, rightArm: -0.290, leftArm: -1.444,
    rightForearm: -0.508, leftForearm: 0.420, rightWrist: 0.192, leftWrist: 0.456,
    rightLeg: 0.126, leftLeg: -0.126, rightShin: 0.226, leftShin: 0.326, rightAnkle: 0.048, leftAnkle: 0.008 },
  // —— 收势中途帧（第81轮 C 阶段新增，settleOut 段内 t=0.348 处 f=0.8193 的
  //    精确插值，非新姿态）：消除 settleOut 末端数学性平坦（原尾段静止 0.15 s），
  //    末段 [0.88,1] 改 linear 匀速微动落慢带 ——
  { t: 0.88,
    waist: { x: 0.0072, y: 0.2017, z: 0 }, body: 0.0626, neck: 0.0436, head: 0.0336,
    rightShoulder: -0.0632, leftShoulder: -0.6404, rightArm: -0.3271, leftArm: -1.3723,
    rightForearm: -0.4132, leftForearm: -0.0639, rightWrist: 0, leftWrist: 0.159,
    rightLeg: 0.1124, leftLeg: -0.1124, rightShin: 0.1796, leftShin: 0.1977, rightAnkle: -0.0308, leftAnkle: -0.0381 },
  // —— 收势（终帧）：缓缓收臂成剑指指向目标（不是中立姿态）——
  { t: 1.0,
    waist: { x: 0, y: 0.18, z: 0 }, body: 0.007, neck: 0.028, head: 0.018,
    rightShoulder: 0.215, leftShoulder: -0.243, rightArm: -0.208, leftArm: -1.054,
    rightForearm: -0.135, leftForearm: -0.223, rightWrist: 0, leftWrist: 0.119,
    rightLeg: -0.118, leftLeg: 0.118, rightShin: -0.083, leftShin: -0.144, rightAnkle: 0.017, leftAnkle: 0.041 },
];

// 每段曲线（R5），与 KEYFRAMES 相邻对一一对应；快照/update 共用（R9 镜像）
const SEG_CURVES = [
  'linear',        // 起势·真静止（同值，update 直接赋值）
  'easeOutSine',  // 起势：张开右臂预备接
  'linear',        // 发展·迎
  'linear',        // 发展·接
  'linear',        // 蓄力
  'easeInSine',       // 高潮：鞭打掷出（接触帧速度最大）
  'linear',     // 余韵·接剑：随挥落定
  'linear',        // 掷回目送（第81轮 C 阶段：原「冻结（同值）」，摘除同值改匀速微动）
  'linear',     // 收势：剑指指向目标（前段）
  'linear',        // 收势末段（第81轮 C 阶段：0.88→1.0 匀速微动，消 settleOut 末端平坦）
];

// R6 LAG 滞后表（归一公式，段边界连续）：t_j = max(0, (t - LAG[j]) / (1 - LAG[j]))
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  rightShoulder: 0.008, leftShoulder: 0.008,
  rightArm: 0.014, leftArm: 0.014,
  rightForearm: 0.020, leftForearm: 0.020,
  rightWrist: 0.026, leftWrist: 0.026,
  rightLeg: 0.010, leftLeg: 0.010,
  rightShin: 0.016, leftShin: 0.016,
  rightAnkle: 0.022, leftAnkle: 0.022,
};

const SCALAR_JOINTS = [
  'body', 'neck', 'head', 'rightShoulder', 'leftShoulder', 'rightArm', 'leftArm',
  'rightForearm', 'leftForearm', 'rightWrist', 'leftWrist',
  'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];

function lagT(t, lag) {
  return Math.max(0, (t - lag) / (1 - lag));
}

/**
 * 唯一插值实现（R9 镜像的保证）：update 与 getPoseSnapshot 都走这里。
 * seg 的 ctx 参数只作签名一致用（曲线显式给定、不读角色状态），快照传 null 即纯函数。
 */
function jointAt(ctx, a, b, t, curve) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  const w = seg(ctx, a.waist, b.waist, lagT(t, LAG.waist), curve);
  out.waist = { x: w.x, y: w.y, z: w.z };
  for (const k of SCALAR_JOINTS) {
    out[k] = seg(ctx, a[k], b[k], lagT(t, LAG[k]), curve);
  }
  return out;
}

/** 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
 *  y/z 拧转活在 update 实时通道 —— 快照在此收敛为 x 标量，防 A3 口径红与静默丢轴。 */
function collapseX(pose) {
  for (const k of Object.keys(pose)) {
    if (k !== 'root' && typeof pose[k] !== 'number') pose[k] = pose[k].x ?? 0;
  }
  return pose;
}

function snapshotOf(kf) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  out.waist = { x: kf.waist.x, y: kf.waist.y, z: kf.waist.z };
  for (const k of SCALAR_JOINTS) out[k] = kf[k];
  return collapseX(out);
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  各段曲线与滞后同 update 逐段镜像（R9）；冻结段为同值关键帧对，结果同值。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      return collapseX(jointAt(null, a, b, localT, SEG_CURVES[i]));
    }
  }
  return snapshotOf(KEYFRAMES[KEYFRAMES.length - 1]);
}

/** 同值段直接赋值（R5：冻结/同值段不插值） */
function applyPose(ctx, kf) {
  ctx.waistPivot.rotation.x = kf.waist.x;
  ctx.waistPivot.rotation.y = kf.waist.y;
  ctx.waistPivot.rotation.z = kf.waist.z;
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = kf[k];
  }
}

/** 插值段：统一走 jointAt（曲线+滞后），再写到枢轴（waist 三轴都写） */
function applySeg(ctx, a, b, t, curve) {
  const pose = jointAt(ctx, a, b, t, curve);
  ctx.waistPivot.rotation.x = pose.waist.x;
  ctx.waistPivot.rotation.y = pose.waist.y;
  ctx.waistPivot.rotation.z = pose.waist.z;
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = pose[k];
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  // R0 归一时间轴：p = clamp(actElapsed, actDuration) / actDuration，消灭绝对秒
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;

  // R7 hitstop（守方 0.10s，时间重映射、两端连续）：命中瞬间钉住，
  // 之后剩余行程拉伸回 1，首尾速度连续。全关节 pEff 驱动。
  const HS = 0.10;
  const pEff = _hitRemap(p);

  // 第77轮 L60 三表驱动单轨：分支式旧 localT（0.0429/0.2057/0.40/0.44/0.4586/0.4843/0.71
  // 等第75轮 retiming 前残留）整体废除，段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 与 getPoseSnapshot 共用同一份表。同值段（'linear' 标注的真静止/冻结段）两端数值相同，
  // 插值结果 = 该值，等价直接赋值。
  const K = KEYFRAMES;
  let i = -1;
  for (let s = 0; s < K.length - 1; s++) {
    if (pEff >= K[s].t && pEff <= K[s + 1].t) { i = s; break; }
  }
  if (i < 0) {
    applyPose(ctx, K[K.length - 1]);                                 // 越过终帧：收势终帧保持
  } else {
    applySeg(ctx, K[i], K[i + 1], (pEff - K[i].t) / (K[i + 1].t - K[i].t), SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（剑指指向目标收势），不调 _resetPose()
  }
}
