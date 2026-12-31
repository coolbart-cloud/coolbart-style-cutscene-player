/**
 * wrist_flick — 点腕（第68轮·武器攻/守扩编 · 一次性；第72轮 §14~§15 武器手感修复）
 * 提腕短促下点，臂几乎不动，纯腕前臂的试探技：起势 1.19s（开头 0.25s 真静止保持，
 * 之后右臂抬至胸前持剑，肩臂几乎定住）→ 发展 1.45s（腕部后引蓄力，leftWrist 反向
 * 小幅）→ 高潮 0.18s（提腕猛下点，leftWrist 正向短促大幅、leftForearm 协同微伸）
 * → 余韵 1.18s（腕部回位，剑收回胸前）。
 * 总时长 4.0s 不变，hitAt 0.68（×4.0 = 2.72s，落在高潮段 2.64~2.82s 内），hitstop 0.06s。
 * 第72轮只动「时间分配与插值曲线」：KEYFRAMES 的 t 按四段秒数重写（关节姿态数值一个
 * 没动，仅按 R4 在最前面插一个同值保持帧），update 全部改 seg(...) 显式曲线 + 发力链
 * 滞后 + hitstop；getPoseSnapshot 的插值结构不动。
 * rootZ 无位移（isFixed 原地表演，垫步/撤步/滚地全部用腿部关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'wrist_flick';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.20;     // 起势0.30 + 发展0.42 + 高潮0.12 + 余韵0.36（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地表演，无世界位移

// 四段秒数（43 号文档 §15.2 A5）：起势 1.19｜发展 1.45｜高潮 0.18｜余韵 1.18，总 4.0。
// 归一边界 = 秒/4：t1=0.2975、t2=0.66、t3=0.705，与 update 的分段边界一一对应。
// R3 重排核对：按判据同口径（各关节 Δ 的欧氏范数，check-action 的速度度量就是按它算的），
// 相邻关键帧对最大的是 K2→K3（1.67，腕点发力行程），本来就在高潮段 —— 帧顺序不动，
// 只把 t 按四段秒数重排；hitAt×D=2.72s 落在 [2.64, 2.82] 段内，即对。
// R4 起势真静止：最前面插一个与 t=0 帧数值完全相同的保持帧（t=0.0625），唯一新增关键帧。
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: 0.04, body: 0.04, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0.12, rightArm: -0.15, leftArm: 0.25, rightForearm: -0.55, leftForearm: -1.35, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.6, waist: 0.04, body: 0.04, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0.12, rightArm: -0.15, leftArm: 0.25, rightForearm: -0.55, leftForearm: -1.580, rightWrist: 0, leftWrist: -1.265, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.7, waist: 0.04, body: 0.06, neck: 0, head: 0.06, rightShoulder: 0, leftShoulder: 0.12, rightArm: -0.15, leftArm: 0.25, rightForearm: -0.55, leftForearm: -1.20, rightWrist: 0, leftWrist: 1.10, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 1.0, waist: 0.06, body: 0.04, neck: 0, head: 0, rightShoulder: 0.10, leftShoulder: 0.08, rightArm: 0.30, leftArm: 0.18, rightForearm: -0.45, leftForearm: -1.10, rightWrist: 0, leftWrist: 0.10, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
];

// 第77轮 L60：旧版 getPoseSnapshot（smoothstep 快照，与 update 曲线/LAG 双轨）已删，
// 快照实现见下方三表驱动单轨块。

// R6 发力链滞后 lag 表（归一进度）：腰 0 → 腕 0.026，段内每个关节各自晚一点启动，
// 段落边界的「全身同时归零」变成「依次归零」。
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, leftShoulder: 0.008, rightShoulder: 0.008, leftArm: 0.014, rightArm: 0.014, leftForearm: 0.020, rightForearm: 0.020, leftWrist: 0.026, rightWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };

// —— 第77轮 L60 三表驱动单轨：KEYFRAMES + SEG_CURVES + LAG 三表是唯一数据源，
// update 与 getPoseSnapshot 共用同一份查表/采样实现，分支式硬编码与裸 p 全部消灭。——
// 段曲线表（索引 = KEYFRAMES 段 i→i+1）；'hold' = 同值段取前端值（R4 真静止），不进插值。
const SEG_CURVES = ['hold', 'easeOutCubic', 'linear', 'punchIn', 'linear'];

// 关节枢轴 ↔ 关键帧键名（本动作 18 关节，waist 为标量）
const PIVOTS = [
  ['waistPivot', 'waist'], ['bodyPivot', 'body'], ['neckPivot', 'neck'], ['headPivot', 'head'],
  ['leftShoulderPivot', 'leftShoulder'], ['leftArmPivot', 'leftArm'],
  ['leftForearmPivot', 'leftForearm'], ['leftWristPivot', 'leftWrist'],
  ['rightShoulderPivot', 'rightShoulder'], ['rightArmPivot', 'rightArm'],
  ['rightForearmPivot', 'rightForearm'], ['rightWristPivot', 'rightWrist'],
  ['rightLegPivot', 'rightLeg'], ['leftLegPivot', 'leftLeg'],
  ['rightShinPivot', 'rightShin'], ['leftShinPivot', 'leftShin'],
  ['rightAnklePivot', 'rightAnkle'], ['leftAnklePivot', 'leftAnkle'],
];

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

// 段内采样（纯函数）：曲线显式 + 逐关节滞后，与 update 同一口径
function sampleSeg(a, b, t, curve) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const [, key] of PIVOTS) {
    const va = a[key], vb = b[key];
    if (curve === 'hold') { out[key] = typeof va === 'number' ? va : { x: va.x, y: va.y, z: va.z }; continue; }
    const v = seg(null, va, vb, lagT(t, LAG[key]), curve);
    out[key] = typeof v === 'number' ? v : { x: v.x, y: v.y, z: v.z };
  }
  return out;
}

// 段内写枢轴（update 用）：唯一插值实现走 sampleSeg，保证两通道逐帧一致
function applySeg(ctx, a, b, t, curve) {
  const pose = sampleSeg(a, b, t, curve);
  for (const [pivot, key] of PIVOTS) {
    const v = pose[key];
    if (typeof v === 'number') ctx[pivot].rotation.x = v;
    else { ctx[pivot].rotation.x = v.x; ctx[pivot].rotation.y = v.y; }
  }
}

// 同值段/终帧直接赋值（R5：同值不插值）
function applyHold(ctx, kf) {
  for (const [pivot, key] of PIVOTS) {
    const v = kf[key];
    if (typeof v === 'number') ctx[pivot].rotation.x = v;
    else { ctx[pivot].rotation.x = v.x; ctx[pivot].rotation.y = v.y; }
  }
}

// 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
// y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
function collapseX(pose) {
  for (const k of Object.keys(pose)) {
    if (k !== 'root' && typeof pose[k] !== 'number') pose[k] = pose[k].x ?? 0;
  }
  return pose;
}

function snapshotOf(kf) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const [, key] of PIVOTS) {
    const v = kf[key];
    out[key] = typeof v === 'number' ? v : { x: v.x, y: v.y, z: v.z };
  }
  return collapseX(out);
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  第77轮 L60：与 update 共用 segmentAt + sampleSeg + SEG_CURVES + LAG（单轨），快照曲线从
 *  smoothstep 改为镜像 update 各段曲线（R9），滞后/hitstop 与 update 同口径。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress)));
  const i = segmentAt(p);
  if (i < 0) return snapshotOf(KEYFRAMES[KEYFRAMES.length - 1]);
  const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
  return collapseX(sampleSeg(a, b, (p - a.t) / (b.t - a.t), SEG_CURVES[i]));
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R7 hitstop：pEff 驱动全关节（第77轮 L60：插值通道也用 pEff，裸 p 消灭）
  const pEff = _hitRemap(p);

  const i = segmentAt(pEff);
  if (i < 0) applyHold(ctx, KEYFRAMES[KEYFRAMES.length - 1]);
  else {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    applySeg(ctx, a, b, (pEff - a.t) / (b.t - a.t), SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                 // 保持终帧收势，不调 ctx._resetPose()
  }
}
