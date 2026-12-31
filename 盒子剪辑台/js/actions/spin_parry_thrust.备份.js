/**
 * spin_parry_thrust — 转身挂刺（第68轮·武器攻/守扩编 · 第72轮乙组重排）
 * 四段（D=6.5 不变）：起势 2.16s 沉身剑引向右下（前 0.30s 真静止，R4 同值帧）｜
 * 发展 2.64s waist.y 转身半周（约 π），剑贴身由前向下向后挂出（蓄力 linear）｜
 * 高潮 0.18s 拧腰回正顺势直刺（punchIn，hitAt=0.75×6.5=4.875s 落段内，hitstop 0.06s）｜
 * 余韵 1.53s 收剑回腰侧，成正握剑指收势（settleOut），总 6.5s。
 *
 * 第72轮·乙组改造（R0~R9）：
 *  - R0 update 改归一进度 p 分段，边界直接写 KEYFRAMES 的 t 值，消灭绝对秒；
 *  - R3 重排：相邻帧对 |Δ| 总和最大的（转身到位帧→直刺帧，≈11.24 rad）放进 0.18s
 *    高潮段 t2=0.7385 / t3=0.7662；发展帧按原节奏比例重排在 [t1,t2]；余韵帧落 t=1；
 *  - R4 起势最前插同值帧 t=0.046 造真静止（唯一新增帧）；
 *  - R5 曲线显式化：全部经 seg(ctx,a,b,t,curve)（起势 easeOutCubic／蓄力 linear／
 *    高潮 punchIn／余韵 settleOut），同值段直接赋值；
 *  - R6 LAG 滞后表（waist 0 → 腕 0.026），t_j = max(0, t − LAG[j])，所有段生效；
 *  - R7 hitstop：p∈(0.75, 0.75+0.06/6.5) 冻结在 0.75，全关节 pEff 驱动；
 *  - R8 位移：侧移 0.5 格（+x），easeOutCubic(min(1, pEff/0.75))，hitAt 后保持；
 *  - R9 快照镜像：getPoseSnapshot 逐段 ease 常量经 CURVES 表与 update 各段曲线一一
 *    对应，smoothstep 的边界零速带按 §15.1 去除；相邻关键帧间隔 ≥0.05s×duration，无弹推。
 *
 * §12.2 数据缺陷处置（汇报项）：waist「0.63 帧到 π、0.75 帧归 0」的 0.78s 内 180°
 * 反向弹回——R3 重排后该帧对即 0.18s 高潮段，「0.78s 弹回」模式已随段长压缩消除，
 * π 拧回与直刺同步完成、成为发力本身（§12.5 的删除授权未动用：删归 0 帧会同时删掉
 * 唯一的直刺姿态 leftArm=1.85，且余韵将无帧可排，违反 R3「余韵帧均匀分布 [t3,1]」）。
 *
 * 关节数值如实对应 KEYFRAMES（第72轮重排只动 t 与分段曲线，姿态数值一个不改）；
 * isFixed 原地表演的约束由 R8 的授权侧移覆盖（0.5 格 +x）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'spin_parry_thrust';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）    // 必须与文件名一致
export const category = 'combat';
export const duration = 2.40;     // 起势0.60 + 发展0.84 + 高潮0.12 + 余韵0.84（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;

// 关键帧（t = 归一进度；秒值 = t × 6.5：0 / 0.30 / 2.16 / 2.89 / 4.01 / 4.80 / 4.98 / 6.50。
// waist 为 {x,y,z}（转身半周走 y 轴），其余关节为 x 轴标量。姿态数值与第68轮逐字一致）
const KEYFRAMES = [
  // —— 起势 2.16s：立势起点（0~0.30s 与下一帧同值 = 真静止，R4）——
  { t: 0.0,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // R4 真静止帧：与 t=0 完全同值（唯一允许新增的关键帧）
  { t: 0.1,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 起势结束帧 t1=2.16/6.5：沉身剑引向右下（挂势预备）
  { t: 0.25,
    waist: { x: 0.06, y: 0.18, z: 0 }, body: -0.06, neck: -0.03, head: -0.04,
    rightShoulder: 0.25, leftShoulder: 0.45, rightArm: 0.40, leftArm: -0.65,
    rightForearm: -0.95, leftForearm: -1.30, rightWrist: 0, leftWrist: -0.35,
    rightLeg: 0.28, leftLeg: 0.22, rightShin: 0.50, leftShin: 0.42, rightAnkle: 0.10, leftAnkle: 0.08 },
  // —— 发展 2.64s（蓄力 linear）：转身半周（约 π），剑贴身由前向下向后挂出 ——
  // 转体启动：剑贴身由前向下（按原节奏比例重排：0.34→0.444）
  { t: 0.3462,
    waist: { x: 0.08, y: 1.05, z: 0 }, body: 0.02, neck: 0, head: -0.02,
    rightShoulder: 0.30, leftShoulder: 0.50, rightArm: 0.55, leftArm: -0.85,
    rightForearm: -1.00, leftForearm: -0.95, rightWrist: 0, leftWrist: -0.10,
    rightLeg: 0.24, leftLeg: 0.20, rightShin: 0.44, leftShin: 0.38, rightAnkle: 0.08, leftAnkle: 0.08 },
  // 转身过半：剑由下向后挂出，右臂沿弧线后引（0.51→0.6166）
  { t: 0.495,
    waist: { x: 0.10, y: 2.20, z: 0 }, body: 0.06, neck: 0.02, head: 0,
    rightShoulder: 0.35, leftShoulder: 0.55, rightArm: 0.60, leftArm: -1.05,
    rightForearm: -1.05, leftForearm: -0.60, rightWrist: 0, leftWrist: 0.20,
    rightLeg: 0.18, leftLeg: 0.16, rightShin: 0.34, leftShin: 0.30, rightAnkle: 0.06, leftAnkle: 0.06 },
  // —— 高潮 0.18s（punchIn）：t2=(2.16+2.64)/6.5——转身到位帧即高潮起点 ——
  // 转身到位：半周挂势完成，剑已挂至身后（|Δ| 最大帧对的起点）
  { t: 0.6,
    waist: { x: 0.10, y: 3.14, z: 0 }, body: 0.08, neck: 0.04, head: 0.02,
    rightShoulder: 0.35, leftShoulder: 0.50, rightArm: 0.55, leftArm: -1.15,
    rightForearm: -1.00, leftForearm: -0.45, rightWrist: 0, leftWrist: 0.30,
    rightLeg: 0.16, leftLeg: 0.14, rightShin: 0.30, leftShin: 0.26, rightAnkle: 0.06, leftAnkle: 0.06 },
  // 直刺到位（t3=t2+0.18/6.5；hitAt 0.75×6.5=4.875s 落本段内）：腰拧回正、leftArm 前伸
  { t: 0.65,
    waist: { x: 0.10, y: 0, z: 0 }, body: 0.16, neck: 0.05, head: 0.04,
    rightShoulder: 0.35, leftShoulder: -0.95, rightArm: -0.65, leftArm: 1.85,
    rightForearm: -1.15, leftForearm: 0, rightWrist: 0, leftWrist: 0.15,
    rightLeg: -0.35, leftLeg: 0.85, rightShin: 0.18, leftShin: 0.35, rightAnkle: 0.10, leftAnkle: 0.18 },
  // —— 余韵 1.53s（settleOut）：收剑回腰侧（终帧=收势族·正握剑指：右手持剑收于右腰侧、
  // 左前臂前伸剑指、直立微侧，不是中立姿态），均匀分布在 [t3,1] 远端，不贴 t3 ——
  { t: 1.0,
    waist: { x: 0.06, y: -0.10, z: 0 }, body: 0.05, neck: 0.03, head: 0,
    rightShoulder: -0.15, leftShoulder: 0.20, rightArm: 0.90, leftArm: -0.30,
    rightForearm: -0.20, leftForearm: -1.00, rightWrist: 0, leftWrist: -0.20,
    rightLeg: 0.06, leftLeg: -0.05, rightShin: 0.08, leftShin: 0.06, rightAnkle: 0.02, leftAnkle: 0.02 },
];

// R9 段曲线表：与 KEYFRAMES 相邻对一一对应，getPoseSnapshot 与 update 共用同一份常量
// （hold=同值段直接赋值；起势 easeOutCubic／蓄力 linear／高潮 punchIn／余韵 settleOut）。
// 第77轮 L60：改名 SEG_CURVES（三表驱动单轨统一命名）。
const SEG_CURVES = [
  'hold',          // 0→0.1 真静止
  'easeOutCubic',  // 起势：沉身剑引右下
  'linear',        // 发展 1/3：转体启动
  'linear',        // 发展 2/3：转身过半
  'linear',        // 发展 3/3：转身到位
  'punchIn',       // 高潮：拧腰回正、顺势直刺
  'linear',     // 余韵：收剑回腰侧
];

// R6 LAG 滞后表（段内 local t 单位）：躯干领先、末端关节渐次跟进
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

function snapshotOf(kf) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  out.waist = { x: kf.waist.x, y: kf.waist.y, z: kf.waist.z };
  for (const k of SCALAR_JOINTS) out[k] = kf[k];
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

// —— 第77轮 L60 三表驱动单轨（查表核心，update 与 getPoseSnapshot 共用）——
// 滞后归一公式（R6）：t_j = max(0, (t - LAG_j) / (1 - LAG_j))
function lagT(t, lag) { return Math.max(0, (t - lag) / (1 - lag)); }

// 段查表：p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1（调用方取终帧）
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

// 段内采样（纯函数）：曲线显式 + 逐关节滞后（第77轮 L60：快照补 LAG，与 update 同口径）
function sampleSeg(a, b, t, curve) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  if (curve === 'hold') {                            // 同值段直接赋值
    out.waist = { x: a.waist.x, y: a.waist.y, z: a.waist.z };
    for (const k of SCALAR_JOINTS) out[k] = a[k];
    return out;
  }
  out.waist = {
    x: seg(null, a.waist.x, b.waist.x, lagT(t, LAG.waist), curve),
    y: seg(null, a.waist.y, b.waist.y, lagT(t, LAG.waist), curve),
    z: seg(null, a.waist.z, b.waist.z, lagT(t, LAG.waist), curve),
  };
  for (const k of SCALAR_JOINTS) out[k] = seg(null, a[k], b[k], lagT(t, LAG[k]), curve);
  return out;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  R9 镜像：逐段 ease 常量取 SEG_CURVES[i]，与 update 各段曲线一一对应。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 与 update 同一 hitstop 口径
  const i = segmentAt(p);
  if (i < 0) return snapshotOf(KEYFRAMES[KEYFRAMES.length - 1]);
  const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
  const out = sampleSeg(a, b, (p - a.t) / (b.t - a.t), SEG_CURVES[i]);
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

/** 把某一关键帧对按 seg（显式曲线）逐关节写到 ctx 关节枢轴（waist 走 x/y/z 三轴），
 *  R6：逐关节 t_j = max(0, t − LAG[j])，所有段生效。 */
function applySegment(ctx, a, b, t, curve) {
  const tw = Math.max(0, Math.max(0, (t - LAG.waist) / (1 - LAG.waist)));
  ctx.waistPivot.rotation.x = seg(ctx, a.waist.x, b.waist.x, tw, curve);
  ctx.waistPivot.rotation.y = seg(ctx, a.waist.y, b.waist.y, tw, curve);
  ctx.waistPivot.rotation.z = seg(ctx, a.waist.z, b.waist.z, tw, curve);
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k], b[k], Math.max(0, (t  - LAG[k]) / (1 - LAG[k])), curve);
  }
}

/** 同值段直接赋值（R4 真静止段，不做插值） */
function applyHold(ctx, kf) {
  ctx.waistPivot.rotation.x = kf.waist.x;
  ctx.waistPivot.rotation.y = kf.waist.y;
  ctx.waistPivot.rotation.z = kf.waist.z;
  for (const k of SCALAR_JOINTS) ctx[k + 'Pivot'].rotation.x = kf[k];
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  // R0 时间轴单一化：归一进度 p，段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出
  // （第77轮 L60：分支式旧 localT 0.046/0.3323/0.444/0.6166/0.7385/0.7662 等第72轮 D=6.5 残留废除）
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;
  // R7 hitstop：命中顿帧 0.06s，冻结在 hitAt（高潮段内）
  const HS = 0.06;
  const pEff = _hitRemap(p);

  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0) {
    // 越过终帧：余韵收势终帧保持
    applyHold(ctx, K[K.length - 1]);
  } else {
    applySegment(ctx, K[i], K[i + 1], (pEff - K[i].t) / (K[i + 1].t - K[i].t), SEG_CURVES[i]);
  }

  // R8 位移：侧移 0.5 格（+x），hitAt 后保持；x0 首帧缓存
  const x0 = (ctx._w72x0 ??= ctx.group.position.x);
  ctx.group.position.x = x0 + 0.5 * applyEase(Math.min(1, pEff / HIT), 'easeOutCubic');

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（正握剑指收势），不调 _resetPose()
  }
}
