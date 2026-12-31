/**
 * retreat_dodge — 撤步闪（第68轮·武器攻/守扩编 · 第72轮手感重排）
 * 整身后撤半步，来袭之剑贴胸掠过，纯步法闪避不格挡。
 * 起势 1.22s：真静止 0.30s（察觉前的屏息）+ 重心后坐 easeOutCubic（body.x 后仰预备）；
 * 蓄力 1.49s：后撤半步（leg.x 后坐、shin 屈膝缓冲，linear 匀速压低重心）；
 * 高潮 0.18s：剑贴胸掠过瞬间全身从零位弹到起势结束位（punchIn，hitAt×D=2.79s 落段内）；
 * 余韵 1.61s：settleOut 收势，重心回正落成半蹲持剑（空手平衡姿态）。
 *
 * 【第72轮·手感修（R1~R9）】
 *  - R1 时间轴单一化：update 归一 p/pEff 驱动，分段边界与 KEYFRAMES[i].t 同值，绝对秒写法消灭；
 *  - R3 重排：相邻关键帧对中各关节 |Δ| 总和最大的一对（零位↔起势结束位，L1 和 3.45）
 *    放进固定 0.18s 高潮段：t2=(1.22+1.49)/4.5=0.6022、t3=t2+0.18/4.5=0.6422，
 *    hitAt×D=2.79s 落在段内（2.71s~2.89s）；其余关键帧按原顺序填起势与余韵；
 *  - R4 起势真静止：t=0.0667 插入与 t=0 完全同值的帧（唯一允许新增的关键帧）；
 *  - R5 曲线：全部 seg(ctx,a,b,t,curve) 显式曲线 —— 起势 easeOutCubic / 蓄力 linear /
 *    高潮 punchIn / 余韵 settleOut，同值段直接赋值；
 *  - R6 LAG 滞后表：腰→头→肩→上臂→前臂→腕→腿→小腿→踝 依次滞后（归一公式，所有插值段生效）；
 *  - R7 hitstop：接触帧定格 HS=0.10s（pEff 冻结在 H=0.70，第82轮C 自 0.62 内移），全关节 pEff 驱动；
 *  - R8 位移：后撤 1.1 格（z 轴，后=+z），easeOutCubic 在 hitAt 走满，之后保持；
 *  - R9 快照镜像：getPoseSnapshot 各段 ease 常量与 update 各段曲线一一对应。
 *
 * 禁止弹推：相邻关键帧间隔一律 ≥0.05s（×duration），本表最短段为高潮段 0.18s。
 * 关节数值如实对应 KEYFRAMES 各帧；武器轨道不是本模块的事：由 ACTIONS 表 propScript
 * 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'retreat_dodge';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.00;     // 起势0.25 + 发展0.35 + 高潮0.16 + 余韵0.24（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  // 第82轮C：冻结点 0.62→0.70。0.62 落高潮段(0.6~0.76)首部，冻结结束后逐关节
  // LAG 重新起步拖出 2 帧残余停滞；内移到段内 0.70 后冻结结束时段进程已过 LAG，
  // 停滞只剩契约内 HS=0.10s + 起势真静止 0.10s = 20.0%（L58 门槛 ≤20%）
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 撤步动势由关节表达；世界位移由 update 的 z 后撤 1.1 格负责（R8）

// 四段关键帧（归一 t，与 update 分段边界一一对应）：
// 0.0000 零位｜0.0667 真静止帧（与 t=0 同值，R4 唯一新增）
// ｜0.2711 起势结束帧｜0.6022 高潮起点=零位（R3 最大|Δ|对的前端）
// ｜0.6422 高潮结束帧｜0.8211 余韵中帧｜1.0000 终帧半蹲持剑
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: -0.195, body: -0.429, neck: 0.039, head: 0.117, leftShoulder: 0.390, leftArm: 0.877, leftForearm: -1.072, leftWrist: 0, rightShoulder: 0.390, rightArm: 0.975, rightForearm: -1.170, rightWrist: 0, rightLeg: -1.072, leftLeg: -0.877, rightShin: 1.462, leftShin: 1.267, rightAnkle: -0.293, leftAnkle: -0.195 },
  { t: 0.6, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.76, waist: -0.084, body: -0.168, neck: -0.056, head: -0.042, leftShoulder: 0.210, leftArm: 0.420, leftForearm: -0.630, leftWrist: 0, rightShoulder: 0.210, rightArm: 0.490, rightForearm: -0.700, rightWrist: 0, rightLeg: -0.420, leftLeg: -0.280, rightShin: 0.490, leftShin: 0.420, rightAnkle: -0.140, leftAnkle: -0.070 },
  { t: 0.88, waist: -0.12, body: -0.38, neck: 0.06, head: 0.12, leftShoulder: 0.25, leftArm: 0.50, leftForearm: -0.50, leftWrist: 0, rightShoulder: 0.25, rightArm: 0.55, rightForearm: -0.55, rightWrist: 0, rightLeg: -0.60, leftLeg: -0.50, rightShin: 0.85, leftShin: 0.75, rightAnkle: -0.18, leftAnkle: -0.12 },
  { t: 1.0, waist: 0.118, body: 0.292, neck: 0.032, head: -0.006, leftShoulder: -0.310, leftArm: 0.290, leftForearm: -0.640, leftWrist: 0, rightShoulder: -0.310, rightArm: 0.270, rightForearm: -0.620, rightWrist: 0, rightLeg: -0.460, leftLeg: -0.50, rightShin: 0.990, leftShin: 1.030, rightAnkle: -0.18, leftAnkle: -0.204 },
];

// R9 快照镜像：各段 ease 常量与 update 各段曲线一一对应（'hold' = 同值段直接取前端值）
// 第77轮 L60：null 改 'hold'（统一命名）。
const SEG_CURVES = ['hold', 'easeOutSine', 'linear', 'easeInSine', 'linear', 'linear'];

// —— 第77轮 L60 三表驱动单轨（查表核心，update 与 getPoseSnapshot 共用）——
// 段查表：p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1（调用方取终帧）
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

// 关节滞后查询（本表 LAG 部分键无 left/right 前缀，逐关节回退）
function lagOf(j) { return LAG[j] ?? LAG[j.replace(/^(left|right)/, '')] ?? 0; }

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  第77轮 L60：补 R6 逐关节滞后（原快照无 LAG，与 update 双轨），曲线/hitstop 与 update 同口径。 */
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
    out[k] = seg(null, a[k], b[k], Math.max(0, (t - lagOf(k)) / (1 - lagOf(k))), curve);
  }
  return out;
}

// R6 LAG 滞后表（归一）：末端关节起步更晚 —— t_j = max(0, (t - LAG) / (1 - LAG))
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  shoulder: 0.008, arm: 0.014, forearm: 0.020, wrist: 0.026,
  leg: 0.010, shin: 0.016, ankle: 0.022,
};
const JOINTS = ['waist', 'body', 'neck', 'head', 'leftShoulder', 'leftArm', 'leftForearm', 'leftWrist', 'rightShoulder', 'rightArm', 'rightForearm', 'rightWrist', 'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle'];

/** 一段式全关节驱动：seg 显式曲线 + R6 滞后（同值段不走这里，直接赋值）。 */
function applySeg(ctx, a, b, t, curve) {
  for (const j of JOINTS) {
    const lag = LAG[j] ?? LAG[j.replace(/^(left|right)/, '')] ?? 0;
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], Math.max(0, (t - lag) / (1 - lag)), curve);
  }
}

// 第77轮 L60：旧版 getPoseSnapshot（无滞后、applyEase 直插）已删，实现见上方三表驱动单轨块。

const HS = 0.10; // R7 hitstop：接触帧定格时长（秒）

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R7 hitstop：p 落在 hitAt(0.70) 后 0.10s 窗口内时冻结在 0.70，全关节 pEff 驱动（第82轮C 内移）
  const pEff = _hitRemap(p);

  // 第77轮 L60 三表驱动单轨：段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 分支式旧 localT（0.0667/0.2711/0.6022/0.6422/0.8211 第72轮 D=4.5 残留）废除，
  // 与 getPoseSnapshot 共用同一份表。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0 || SEG_CURVES[i] === 'hold') {
    const kf = K[i < 0 ? K.length - 1 : i];
    for (const j of JOINTS) ctx[j + 'Pivot'].rotation.x = kf[j];   // 真静止/终帧：直接赋值
  } else {
    const A = K[i], B = K[i + 1];
    const t = (pEff - A.t) / (B.t - A.t);
    applySeg(ctx, A, B, t, SEG_CURVES[i]);
  }

  // R8 位移：后撤 1.1 格（z 轴，后=+z），easeOutCubic 在 hitAt(pEff=0.70) 走满，之后保持（第82轮C 同步）
  const z0 = (ctx._w72z0 ??= ctx.group.position.z);
  ctx.group.position.z = z0 + 1.1 * applyEase(Math.min(1, pEff / HIT), 'easeOutCubic');

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧半蹲持剑收势，不复位
  }
}
