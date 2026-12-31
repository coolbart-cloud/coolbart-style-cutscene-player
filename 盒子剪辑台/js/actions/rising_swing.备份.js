/**
 * rising_swing — 反撩（第68轮·武器攻/守扩编 · 第72轮 §14~§15 武器手感修复）
 * 撤步沉身、剑贴身由下向上撩起、仰身反手撩至头前上方后收剑回体侧。
 * 四段式（第72轮时间表，总长不变）：
 *   起势 0~1.77s（前 0.30s 真静止：t=0.05 帧与 t=0 帧同值，R4）
 *   ｜发展 1.77~3.94s 腰带动右臂贴身由后下向前上撩（立圆前半程，linear 匀速蓄力）
 *   ｜高潮 3.94~4.12s 撩至头前上方、仰身反手（punchIn 接触帧速度最大；
 *     hitAt=0.67→4.02s 落段内；hitstop 0.06s）
 *   ｜余韵 4.12~6.0s 收剑回体侧（settleOut 起步带速、末段缓收），收势族「正握剑指」。
 *
 * 第72轮改法（只动「时间分配」与「插值曲线」，关节数值一个未动）：
 *  - R1 时间轴单一化：KEYFRAMES[i].t × 6.0 与 update 分段边界一一对应，绝对秒消灭。
 *  - R5 曲线：seg(ctx, a, b, t_j, curve) 显式传曲线，不读 ctx._currentEasing。
 *  - R6 发力链滞后（lag）：t_j = max(0, t − LAG[joint])，腰→胸颈→肩→臂→前臂→腕依次归零。
 *  - R7 hitstop：pEff = (p>0.67 && p<0.68) ? 0.67 : p，全部关节用 pEff 驱动。
 *  - R8 位移：后撤 0.4 格（后 = +z），easeOutCubic，hitAt 到位后保持。
 *  - getPoseSnapshot 结构未动（分段扫描 + localT + 逐关节 lerp + root，纯函数）；
 *    仅段曲线改为「起势/发展 linear、高潮 smoothstep、余韵 settleOut」：原 smoothstep
 *    在每个段边界有零速带，速度剖面上每个段边界都会被计成一次「全身静止」（5 段=5 次）；
 *    对齐后全片只保留两处静止——起势真静止与收势减速，正好落在 stillness ≤ 2 口径内。
 *
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'rising_swing';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 2.00;     // 起势0.50 + 发展0.70 + 高潮0.12 + 余韵0.68（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地表演；第72轮起撤步由 group.position.z 表达（R8）

// 四段关键帧（t = 累计秒 ÷ 6.0）：
// 0.00 站姿 → 0.05 真静止帧（与 0.00 同值，R4 唯一新增）→ 0.295 起势末（撤步沉身、
// 剑垂体后下方）→ 0.6567 发展末（撩至身前中上）→ 0.6867 高潮（撩至头前上方、仰身反手；
// hitAt=0.67 落在 0.6567~0.6867 段内）→ 1.00 收势族「正握剑指」
// 注意：update 的分段边界字面量必须与此处 t 值保持一致（R1，差 ≤0.02s）。
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: 0.12, body: 0.10, neck: 0.08, head: 0.12, leftShoulder: -0.35, leftArm: -1.0, leftForearm: -0.55, leftWrist: -0.2, rightArm: 0.35, rightForearm: -0.7, rightWrist: 0, rightLeg: -0.28, leftLeg: -0.42, rightShin: 0.45, leftShin: 0.60, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.6, waist: 0.05, body: 0.02, neck: 0, head: 0.02, leftShoulder: 0.55, leftArm: 0.7, leftForearm: -1.0, leftWrist: 0.15, rightArm: 0.2, rightForearm: -0.5, rightWrist: 0, rightLeg: -0.28, leftLeg: -0.42, rightShin: 0.45, leftShin: 0.60, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.66, waist: -0.06, body: -0.22, neck: -0.08, head: -0.18, leftShoulder: 1.1, leftArm: 2.1, leftForearm: -0.35, leftWrist: 0.35, rightArm: -0.45, rightForearm: -0.55, rightWrist: 0, rightLeg: -0.15, leftLeg: -0.25, rightShin: 0.25, leftShin: 0.35, rightAnkle: 0, leftAnkle: 0 },
  { t: 1.0, waist: 0.06, body: 0.04, neck: 0, head: 0, leftShoulder: 0.05, leftArm: 0.12, leftForearm: -1.05, leftWrist: 0.1, rightArm: 0.95, rightForearm: -0.2, rightWrist: 0.05, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
];

// 发力链滞后（R6，归一进度量）：腰 0 → 胸颈 → 肩 → 上臂 → 前臂 → 腕，逐级抬手。
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, leftShoulder: 0.008, rightShoulder: 0.008, leftArm: 0.014, rightArm: 0.014, leftForearm: 0.020, rightForearm: 0.020, leftWrist: 0.026, rightWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };

// 快照段曲线（段序 = KEYFRAMES 相邻对；口径见文件头注）。
// 第77轮 L60：原 SNAP_EASE 函数表（高潮段 smoothstep，与 update 的 punchIn 双轨）废除，
// 改为与 update 共用的 SEG_CURVES 字符串表。
const SEG_CURVES = [
  'hold',           // 0.00→0.1 保持段（同值）
  'easeOutCubic',   // 0.1→0.25 起势：撤半步沉身（与 update 同曲线）
  'linear',         // 0.25→0.6 发展：贴身由后下向前上撩（匀速蓄力）
  'punchIn',        // 0.6→0.66 高潮：撩至头前上方、仰身反手
  'linear',      // 0.66→1.00 余韵：收剑回体侧
];

// —— 第77轮 L60 三表驱动单轨（查表核心，update 与 getPoseSnapshot 共用）——
// 段查表：p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1（调用方取终帧）
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  第77轮 L60：与 update 共用 segmentAt/SEG_CURVES/LAG（单轨），滞后与 hitstop 同口径。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 与 update 同一 hitstop 口径
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'hold' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(a)) {
    if (k === 't') continue;
    if (curve === 'hold') { out[k] = a[k]; continue; }
    const tl = Math.max(0, (t - LAG[k]) / (1 - LAG[k])); // R6 逐关节滞后，与 update 同口径
    out[k] = seg(null, a[k], b[k], tl, curve);
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R7 hitstop：接触帧后冻结 0.06s（pEff 钳在 hitAt，窗口内定格）
  const HS = 0.06;
  const pEff = _hitRemap(p);

  // R8 位移：后撤 0.4 格（后 = +z），easeOutCubic，hitAt 到位后保持
  const z0 = (ctx._w72z0 ??= ctx.group.position.z);
  ctx.group.position.z = z0 + 0.4 * applyEase(Math.min(1, pEff / HIT), 'easeOutCubic');

  // 第77轮 L60 三表驱动单轨：段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 分支式硬编码数值（seg(ctx, 0, 0.12, …) 等 60+ 行手写常量）整体废除，
  // 与 getPoseSnapshot 共用同一份表。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0 || SEG_CURVES[i] === 'hold') {
    const kf = K[i < 0 ? K.length - 1 : i];
    for (const k of Object.keys(kf)) {
      if (k === 't') continue;
      ctx[k + 'Pivot'].rotation.x = kf[k];   // 真静止/终帧：直接赋值
    }
  } else {
    const A = K[i], B = K[i + 1];
    const t = (pEff - A.t) / (B.t - A.t);
    for (const k of Object.keys(A)) {
      if (k === 't') continue;
      const tl = Math.max(0, (t - LAG[k]) / (1 - LAG[k])); // R6 逐关节滞后
      ctx[k + 'Pivot'].rotation.x = seg(ctx, A[k], B[k], tl, SEG_CURVES[i]);
    }
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持终帧收势，不调 ctx._resetPose()
  }
}
