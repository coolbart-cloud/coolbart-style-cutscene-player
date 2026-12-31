/**
 * cloud_hew — 云劈（第68轮·武器攻/守扩编 · 一次性；第72轮 §13.5/H1~H4 手感改造）
 * 头顶平圆绕环一周（云剑）蓄势后猛然下劈：起势 2.48s 双手举剑至头顶右上方（段首 0.35s 真静止，两帧同值）｜
 * 发展 3.04s 剑在头顶水平绕环一整周（连续弧线，绕环即蓄力；前 2.40s 匀速、后 0.64s 加速落位）｜
 * 高潮 0.18s 猛然下劈（punchIn，hitAt 0.80 = 5.60s 落点，hitstop 0.06s）｜余韵 1.30s 收剑于体前成半蹲持剑（settleOut）。
 *
 * 第72轮改造（43 号文档 §13.5/§14）：
 *  - 时间轴单一化：update 改用归一 p 驱动，分段边界直接引用 KEYFRAMES[i].t，彻底消灭 `if (e < 绝对秒)` 双轨。
 *  - 曲线显式化：全部插值走 seg(ctx, a, b, t, curve)，曲线由调用点给（easeOutCubic/linear/punchIn/settleOut），
 *    不再读 ctx._currentEasing；逐关节调用，lag 才有落点。
 *  - 发力链滞后（H3）：每关节一个 lag（归一进度），t_j = max(0, t − LAG[joint])，段边界「依次归零」。
 *  - hitstop（H4）：p 落进 (0.80, 0.80+0.06/7) 时钳在 0.80，攻 0.06s。
 *  - getPoseSnapshot 保持「关键帧遍历 + 逐关节 lerp + 口径收敛」结构不变；段内插值取 linear
 *    （linear 的段边界斜率非零，不会在关键帧接缝处制造 lerp 的偶然减速 —— §15.1：静止必须来自同值帧，
 *    不来自曲线的偶然减速；静止段只剩起势真静止与绕环匀速蓄力两处）。
 *
 * 关节数值如实对应 KEYFRAMES 各帧（第72轮未动任何姿态数值，只动时间分配与插值曲线）；
 * rootZ 无位移（isFixed 原地表演）。武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'cloud_hew';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）            // 必须与文件名一致
export const category = 'combat';
export const duration = 2.60;     // 起势0.65 + 发展0.91 + 高潮0.12 + 余韵0.92（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;

// 关键帧（t = 累计秒 ÷ 7.0，与 update 分段边界一一对应）。
// t=0.05 与 t=0 是同值帧 —— 起势段首 0.35s 真静止（两帧同值即 hold，唯一新增关键帧）。
// 段边界：0.05 ｜ 0.3543(=2.48/7 起势完) ｜ 0.5114 / 0.6971 / 0.7471（绕环三站）
// ｜ 0.7886(=5.52/7 高潮起) ｜ 0.8143(=5.70/7 下劈到位；hitAt 0.80=5.60s 落在段内) ｜ 1.00（收势族终帧）。
// waist 为 {x,y,z}（腰拧走 y 轴），其余关节为 x 轴标量。
const KEYFRAMES = [
  // —— 起势 2.48s：0~0.35s 真静止，随后双手举剑至头顶右上方 ——
  { t: 0.0,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1,   // 与 t=0 完全同值（真静止保持帧）
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, // 起势结束帧：双手举剑至头顶右上方
    waist: { x: 0.03, y: 0.35, z: 0 }, body: -0.06, neck: -0.05, head: -0.08,
    rightShoulder: 0.45, leftShoulder: 0.55, rightArm: 0.85, leftArm: 1.30,
    rightForearm: -1.45, leftForearm: -1.75, rightWrist: -0.30, leftWrist: -0.55,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // —— 发展 3.04s：头顶水平绕环一整周（连续弧线，绕环即蓄力）——
  // 环至左前
  { t: 0.3766,
    waist: { x: 0.02, y: -0.45, z: 0 }, body: -0.04, neck: -0.02, head: -0.06,
    rightShoulder: 0.50, leftShoulder: 0.60, rightArm: 0.95, leftArm: 1.42,
    rightForearm: -1.35, leftForearm: -1.55, rightWrist: 0.10, leftWrist: 0.15,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 环至左后
  { t: 0.5263,
    waist: { x: 0.04, y: -0.10, z: 0 }, body: -0.08, neck: -0.04, head: -0.10,
    rightShoulder: 0.55, leftShoulder: 0.65, rightArm: 1.00, leftArm: 1.50,
    rightForearm: -1.55, leftForearm: -1.90, rightWrist: -0.35, leftWrist: -0.65,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 环至右后
  { t: 0.5666,
    waist: { x: 0.05, y: 0.55, z: 0 }, body: -0.10, neck: -0.05, head: -0.12,
    rightShoulder: 0.50, leftShoulder: 0.60, rightArm: 0.90, leftArm: 1.40,
    rightForearm: -1.40, leftForearm: -1.70, rightWrist: -0.20, leftWrist: -0.30,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 绕环落位回头顶右上方，蓄力绷紧（高潮段起点）
  { t: 0.6,
    waist: { x: 0.06, y: 0.50, z: 0 }, body: -0.12, neck: -0.06, head: -0.14,
    rightShoulder: 0.48, leftShoulder: 0.62, rightArm: 0.82, leftArm: 1.32,
    rightForearm: -1.50, leftForearm: -1.95, rightWrist: -0.40, leftWrist: -0.70,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // —— 高潮 0.18s：猛然下劈，剑至前下（hitAt 0.80 = 5.60s 落点）——
  { t: 0.6462,
    waist: { x: 0.10, y: -0.25, z: 0 }, body: 0.22, neck: 0.10, head: 0.12,
    rightShoulder: -0.55, leftShoulder: -1.25, rightArm: -0.65, leftArm: -2.05,
    rightForearm: -0.75, leftForearm: -0.35, rightWrist: 0.15, leftWrist: 0.45,
    rightLeg: 0.20, leftLeg: 0.20, rightShin: 0.35, leftShin: 0.35, rightAnkle: 0, leftAnkle: 0 },
  // —— 余韵 1.30s：收剑于体前，半蹲持剑（终帧=收势族，不是中立姿态）——
  { t: 1.0,
    waist: { x: 0.05, y: -0.15, z: 0 }, body: 0.15, neck: 0.08, head: 0.06,
    rightShoulder: -0.25, leftShoulder: 0.40, rightArm: -0.35, leftArm: 1.10,
    rightForearm: -1.20, leftForearm: -1.70, rightWrist: -0.10, leftWrist: -0.40,
    rightLeg: 0.85, leftLeg: 0.85, rightShin: 1.35, leftShin: 1.35, rightAnkle: 0, leftAnkle: 0 },
];

// —— 第77轮 L60 三表驱动单轨：段曲线表（索引 = KEYFRAMES 段 i→i+1），
// update 与 getPoseSnapshot 共用同一份表；'hold' = 同值段取前端值（起势真静止）。
const SEG_CURVES = [
  'hold',          // 0→0.1 真静止
  'easeOutCubic',  // 起势抬手：举剑至头顶右上方，到位即停
  'linear',        // 发展·绕环 1/4：右上方 → 左前（匀速蓄力）
  'linear',        // 发展·绕环 2/4：左前 → 左后
  'linear',        // 发展·绕环 3/4：左后 → 右后（开始加速）
  'linear',        // 发展·绕环 4/4：右后 → 落位回头顶右上方（蓄力绷紧）
  'punchIn',       // 高潮：猛然下劈，剑至前下
  'linear',     // 余韵：收剑于体前，成半蹲持剑
];

// 段查表：p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1（调用方取终帧）
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

const SCALAR_JOINTS = [
  'body', 'neck', 'head', 'rightShoulder', 'leftShoulder', 'rightArm', 'leftArm',
  'rightForearm', 'leftForearm', 'rightWrist', 'leftWrist',
  'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];

// 发力链滞后 lag（H3，归一进度）：t_j = max(0, t − LAG[joint])。
// 腰 0 → 胸/颈/头 → 肩 → 上臂 → 前臂 → 腕；腿链同理。段边界由「全身同时归零」变「依次归零」。
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  leftShoulder: 0.008, rightShoulder: 0.008,
  leftArm: 0.014, rightArm: 0.014,
  leftForearm: 0.020, rightForearm: 0.020,
  leftWrist: 0.026, rightWrist: 0.026,
  rightLeg: 0.010, leftLeg: 0.010,
  rightShin: 0.016, leftShin: 0.016,
  rightAnkle: 0.022, leftAnkle: 0.022,
};

// 第77轮 L60：旧 lerpJoint（无滞后、只服务旧快照）已删，采样实现见上方 getPoseSnapshot。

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

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  第77轮 L60：与 update 共用 SEG_CURVES/segmentAt/LAG（单轨）。原「段内一律 linear」
 *  是快照单侧曲线（R9 双轨残留），改为镜像 update 各段曲线；补 R6 逐关节滞后。
 *  linear 的段边界斜率非零，不会在关键帧接缝处制造偶然减速——同值段（'hold'）承担静止。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 与 update 同一 hitstop 口径
  const i = segmentAt(p);
  if (i < 0) return snapshotOf(KEYFRAMES[KEYFRAMES.length - 1]);
  const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
  const localT = (p - a.t) / (b.t - a.t);
  const curve = SEG_CURVES[i];
  const out = { root: { x: 0, y: 0, z: 0 } };
  if (curve === 'hold') {
    out.waist = { x: a.waist.x, y: a.waist.y, z: a.waist.z };
    for (const k of SCALAR_JOINTS) out[k] = a[k];
    // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x）——
    // 第77轮 L60 修复：hold 分支原提前 return 绕过收敛，p=0 时 waist 以对象漏出（A3 红）。
    for (const k of Object.keys(out)) {
      if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
    }
    return out;
  }
  const tw = Math.max(0, (localT - LAG.waist) / (1 - LAG.waist));
  out.waist = {
    x: seg(null, a.waist.x, b.waist.x, tw, curve),
    y: seg(null, a.waist.y, b.waist.y, tw, curve),
    z: seg(null, a.waist.z, b.waist.z, tw, curve),
  };
  for (const k of SCALAR_JOINTS) {
    const tj = Math.max(0, (localT - LAG[k]) / (1 - LAG[k])); // R6 逐关节滞后，与 update 同口径
    out[k] = seg(null, a[k], b[k], tj, curve);
  }
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

/** 同值保持段：直接赋值，不插值（速度严格为 0） */
function applyHold(ctx, kf) {
  ctx.waistPivot.rotation.x = kf.waist.x;
  ctx.waistPivot.rotation.y = kf.waist.y;
  ctx.waistPivot.rotation.z = kf.waist.z;
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = kf[k];
  }
}

/** 把某一关键帧对按 seg 逐关节写到 ctx 关节枢轴（waist 走 x/y/z 三轴；
 *  每关节先减自己的 lag 再钳 0 —— 滞后才有落点，见 _context.seg 注释） */
function applySeg(ctx, a, b, t, curve) {
  const w = seg(ctx, a.waist, b.waist, Math.max(0, (t - LAG.waist) / (1 - LAG.waist)), curve);
  ctx.waistPivot.rotation.x = w.x;
  ctx.waistPivot.rotation.y = w.y;
  ctx.waistPivot.rotation.z = w.z;
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k], b[k], Math.max(0, (t - LAG[k]) / (1 - LAG[k])), curve);
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;
  const HS = 0.06;                        // hitstop（H4：攻 0.06s）
  const pEff = _hitRemap(p);

  // 第77轮 L60 三表驱动单轨：段号/localT/曲线全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 与 getPoseSnapshot 共用 segmentAt。同值段（'hold'）直接赋值，插值段走 applySeg。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0 || SEG_CURVES[i] === 'hold') {
    applyHold(ctx, K[i < 0 ? K.length - 1 : i]);   // 真静止/终帧：直接赋值
  } else {
    const A = K[i], B = K[i + 1];
    applySeg(ctx, A, B, (pEff - A.t) / (B.t - A.t), SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（半蹲持剑收势），不调 _resetPose()
  }
}
