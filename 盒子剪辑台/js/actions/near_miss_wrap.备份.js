/**
 * near_miss_wrap — 贴险缠臂（第68轮·武器攻守扩编 · 第72轮手感重排）
 * 来袭剑贴脸掠过时肩颈后仰+腕外翻缠开，最小幅度的险招。四段式（D=4.0s）：
 *   起势 1.19s：前 0.25s 真静止（R4 同值帧），随后察觉来袭身体微僵（对峙姿态，
 *              肩颈微沉、重心略后坐）；
 *   发展 1.45s：剑逼近，肩颈缓缓后仰、右腕抬起，linear 蓄力；
 *   高潮 0.18s：hitAt=0.66（2.64s）落段内。R3：相邻关键帧对各关节 |Δ| 总和最大的
 *              一对（腕 2.20→-0.55 连带全身回摆，计 5.55）放进高潮段，punchIn 爆发；
 *              守方 hitstop 0.10s（R7 时间重映射：pEff 在接触帧定格后再压缩播放）；
 *   余韵 1.18s：settleOut 缓缓收住（落回原发展末的后仰姿态，终帧保留）。
 *
 * 第72轮手感纪律落点：
 *   - R1 时间轴单一化：KEYFRAMES[i].t × duration 与 update 分段边界 0 差（≤0.02s），
 *     update 归一 p→pEff 驱动，无绝对秒写法；
 *   - R2 关节姿态数值与原版逐字一致（只重排次序），duration/id/导出结构不变；
 *   - R5 曲线全部走 seg(ctx,a,b,t,curve)：起势 easeOutCubic / 蓄力 linear /
 *     高潮 punchIn / 余韵 settleOut / 同值段直赋；
 *   - R6 LAG 滞后表（归一）：腰 0 → 躯干/头颈 → 肩 0.008 → 上臂 0.014 → 前臂 0.020
 *     → 腕 0.026（末端最滞后），t_j = max(0,(t-LAG)/(1-LAG))，所有插值段生效；
 *   - R9 快照镜像（授权）：getPoseSnapshot 结构不动，每段 ease 常量镜像 update 各段
 *     曲线（SEG_CURVES）。禁止弹推：相邻关键帧间隔全部 ≥0.05s×duration
 *     （最短段 = 高潮 0.18s）。
 * rootZ 无位移（isFixed 原地表演，避让全部用关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （守方来袭用全局键 blade，缠开后飞向身后悬停，R3 hold 收尾）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'near_miss_wrap';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.20;     // 起势0.30 + 发展0.42 + 高潮0.16 + 余韵0.32（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地避让，无世界位移

// R6 LAG 滞后表（归一进度）：腰 0，躯干/头颈 → 肩 0.008 → 上臂 0.014 → 前臂 0.020
// → 腕 0.026；腿 0.010 → 小腿 0.016 → 踝 0.022（末端关节最滞后）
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
// 滞后进度换算（R6 归一公式）
const lagT = (t, lag) => Math.max(0, (t - lag) / (1 - lag));

// R9 每段曲线（快照镜像 update 各段曲线；段0为同值段，Δ=0，曲线取值不影响结果）
const SEG_CURVES = ['linear', 'easeOutCubic', 'linear', 'easeInSine', 'linear'];

// 四段关键帧：t = 归一进度（×4.0 = 秒）。边界：0 / 0.0625 / 0.2975 / 0.66 / 0.705 / 1.00
// 关节姿态数值与原版逐字一致，仅按 R3/R4 重排：
//   原 t=0 帧 → t=0 与 t=0.0625（R4 起势真静止，完全同值，唯一允许新增）；
//   原起势末帧 → t=0.2975（起势结束帧 = 1.19/4）；
//   |Δ|总和最大的相邻对（原高潮末帧 ↔ 原收势末帧，5.55）→ t=0.66 / t=0.705
//   （高潮段固定 0.18s，hitAt×D=2.64s 落段内）；
//   原发展末帧 → t=1.00（余韵帧均匀落位 [0.705,1] 的末点，终帧保留）。
const KEYFRAMES = [
  // t=0.00（0s）起手：中立
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // t=0.0625（0.25s）R4 起势真静止帧：与 t=0 完全同值
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // t=0.2975（1.19s）起势末：察觉来袭身体微僵，对峙姿态
  { t: 0.25, waist: 0.047, body: -0.117, neck: -0.140, head: -0.094,
    leftShoulder: 0.281, leftArm: 0.421, leftForearm: -0.655, leftWrist: -0.234,
    rightShoulder: -0.234, rightArm: -0.421, rightForearm: -0.749, rightWrist: 0,
    rightLeg: 0.187, leftLeg: -0.187, rightShin: 0.328, leftShin: 0.234, rightAnkle: -0.070, leftAnkle: -0.070 },
  // t=0.66（2.64s）高潮起（=hitAt×D 落点）：腕已缠抬到位 2.20（原高潮末帧数值）
  { t: 0.6, waist: 0.03, body: -0.22, neck: -0.20, head: -0.15,
    leftShoulder: 0.20, leftArm: 0.34, leftForearm: -0.60, leftWrist: 2.20,
    rightShoulder: -0.16, rightArm: -0.30, rightForearm: -0.52, rightWrist: 0,
    rightLeg: 0.13, leftLeg: -0.13, rightShin: 0.21, leftShin: 0.15, rightAnkle: -0.04, leftAnkle: -0.04 },
  // t=0.705（2.82s）高潮末：|Δ|最大对终点——腕 2.20→-0.55 连带全身回摆（原收势帧数值）
  { t: 0.7333, waist: 0.017, body: 0.222, neck: 0.190, head: 0.123,
    leftShoulder: 0.070, leftArm: -0.492, leftForearm: -0.405, leftWrist: -1.375,
    rightShoulder: -0.056, rightArm: -0.105, rightForearm: -0.234, rightWrist: 0,
    rightLeg: -0.117, leftLeg: 0.169, rightShin: 0.171, leftShin: 0.085, rightAnkle: 0.051, leftAnkle: 0.025 },
  // t=1.00（4.0s）余韵末：身体回落成后仰避让姿态缓缓收住（原发展末帧数值）
  { t: 1.0, waist: 0.035, body: -0.369, neck: -0.328, head: -0.231,
    leftShoulder: 0.224, leftArm: 0.617, leftForearm: -0.608, leftWrist: 0.200,
    rightShoulder: -0.188, rightArm: -0.350, rightForearm: -0.606, rightWrist: 0,
    rightLeg: 0.215, leftLeg: -0.236, rightShin: 0.212, leftShin: 0.162, rightAnkle: -0.076, leftAnkle: -0.066 },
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
 *  R9 快照镜像：每段 ease 常量镜像 update 各段曲线（SEG_CURVES），滞后/hitstop 与 update 同口径。 */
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
    out[k] = seg(null, a[k], b[k], lagT(t, LAG[k]), curve); // R6 逐关节滞后，与 update 同口径
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R7 hitstop（时间重映射版）：守方 0.10s，接触帧（p=0.68，注册表 hitAt）处 pEff 定格，
  // 之后把剩余进度压缩回 [0.68,1] 播放——高潮段在真实时间里后移且加速呈现。
  const HS = 0.10; // hitstop 秒数
  const pEff = _hitRemap(p);

  // 第77轮 L60 三表驱动单轨：段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 分支式硬编码数值（0.0625/0.2975/0.66/0.705 旧边界 + 60 行手写 seg 常量）废除，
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
      ctx[k + 'Pivot'].rotation.x = seg(ctx, A[k], B[k], lagT(t, LAG[k]), SEG_CURVES[i]);
    }
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧（余韵末姿态），不调 ctx._resetPose()
  }
}
