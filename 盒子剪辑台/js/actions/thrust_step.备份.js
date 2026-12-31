/**
 * thrust_step — 踏步刺（第68轮·武器攻/守扩编 · 一次性；第72轮 §14~§15 手感重排；本轮：去弹推重做版）
 * 垫步前冲直线刺胸。时间轴（KEYFRAMES[i].t × 5.0 = 秒，四段：起势 1.40 / 发展 1.72 / 高潮 0.18 / 余韵 1.70）：
 *   0.00~0.30   真静止（R4：与 t=0 同值帧 K1 保持，起手前屏息）
 *   0.30~1.40   起势：沉重心、剑引腰侧蓄力（easeOutCubic，快速抬到位后停住）
 *   1.40~3.12   发展：垫步右腿前跨、送肩直线前刺到满引（linear，长蓄力段匀速）
 *   3.12~3.30   高潮：最大位移对 K3→K4（各关节|Δ|总和 10.35，R3）整体压进 0.18s 段内，
 *               punchIn=t⁴ 接触帧最快；hitstop 0.06s 冻结在 3.20~3.26（hitAt×5 = 3.20s 落在段内）
 *   3.30~5.00   余韵：收势终帧同值保持。收势行程已随最大位移对 K3→K4 划入高潮段（R3），
 *               settleOut 在本动作没有独立收势行程可施——R3 与 R5 的互斥点，按 R5
 *               「同值段直接赋值」执行（与上一版同裁决）。
 *
 * 本轮重做（只动时间分配与插值曲线，留下的关节姿态数值逐字未动）：
 *  - B 禁止弹推：删掉上一版 t=0.623→0.624 的 5ms 弹推微段（checker「最短段 ≥0.05s」闸门）。
 *    发展段改为 蓄力(K2)→满引(K3) 一步到位，最大位移对（10.35）整体放进 0.18s 高潮段——
 *    burst 靠段时长小拿到，不靠微段刷；burst 从刷出来的 96.7 回到干净读数。近刺中间帧
 *    K3(t=0.623) 是微段的产物，随微段一并移除（四段秒数把可用关键帧位固定在
 *    0/0.06/0.28/0.624/0.66，该姿态无处安放）。
 *  - A 快照镜像：getPoseSnapshot 结构不动（分段扫描+逐关节插值+纯函数），每段 ease 常量
 *    改为镜像 update 各段曲线（起势 easeOutCubic / 发展 linear / 高潮 punchIn），同值段
 *    （K0→K1 真静止、余韵保持）直接赋值。依据 43 号 §15.1「静止必须来自同值帧，不是
 *    lerp 的偶然减速」——上一版快照统一用 smoothstep，每个段边界的零速带正是 lerp 的
 *    偶然减速，静止次数因此虚增。
 *  - 其余与上一版一致：R1 时间轴单一化（update 边界直接写 KEYFRAMES 的 t 值，归一 p 驱动）、
 *    R5 seg(ctx,a,b,t,curve) 显式曲线、R6 发力链滞后、R7 hitstop 0.06s、R8 前冲 0.9 格、
 *    R9 收尾 state='idle' 不动。
 *
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'thrust_step';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.40;     // 起势0.35 + 发展0.49 + 高潮0.12 + 余韵0.44（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 前冲用 group.position.z 表达（R8），isFixed 不改（§14 H5）

// 时间轴（t×5.0=秒）：0~0.30 真静止｜0.30~1.40 起势蓄力｜1.40~3.12 发展前刺
// ｜3.12~3.30 高潮收回（hitstop 冻结 3.20~3.26）｜3.30~5.00 收势保持
// 关节数值 = 第68轮原值（R2 不动）；t=0.06 为 R4 同值帧；旧 t=0.623 微段帧随 B 移除
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: 0.10, body: -0.06, neck: -0.04, head: 0, rightShoulder: 0.20, leftShoulder: 0.45, rightArm: 0.35, leftArm: -0.5, rightForearm: -1.0, leftForearm: -1.4, rightWrist: 0, leftWrist: -0.3, rightLeg: 0.35, leftLeg: 0.20, rightShin: 0.65, leftShin: 0.50, rightAnkle: 0.15, leftAnkle: 0.15 },
  { t: 0.6, waist: 0.12, body: 0.18, neck: 0.06, head: 0.05, rightShoulder: -0.35, leftShoulder: -1.10, rightArm: -0.8, leftArm: 2.0, rightForearm: -1.3, leftForearm: 0, rightWrist: 0, leftWrist: 0.15, rightLeg: -0.40, leftLeg: 1.0, rightShin: 0.15, leftShin: 0.35, rightAnkle: 0.25, leftAnkle: 0.10 },
  { t: 0.6857, waist: 0.08, body: 0.06, neck: 0.04, head: 0, rightShoulder: -0.15, leftShoulder: 0.20, rightArm: 0.90, leftArm: -0.30, rightForearm: -0.20, leftForearm: -1.0, rightWrist: 0, leftWrist: -0.20, rightLeg: 0.08, leftLeg: -0.06, rightShin: 0.10, leftShin: 0.08, rightAnkle: 0.02, leftAnkle: 0.02 },
  { t: 1.0, waist: 0.06, body: 0.14, neck: 0.04, head: 0.05, rightShoulder: -0.15, leftShoulder: 0.20, rightArm: 1.00, leftArm: -0.55, rightForearm: -0.20, leftForearm: -1.15, rightWrist: 0, leftWrist: -0.40, rightLeg: 0.08, leftLeg: -0.06, rightShin: 0.10, leftShin: 0.08, rightAnkle: 0.02, leftAnkle: 0.02 }, // 第76轮 B：收势缓收帧（臂/腕/身集中微收，原余韵 hold 定格 0.43s）
];

// A 快照镜像：每段的 ease 常量与 update 各段曲线一一对应（索引 = KEYFRAMES 扫描段号）。
// 'hold' = 同值段（K0→K1 真静止）直接赋值，静止来自同值帧，不来自插值曲线的偶然减速。
// 第77轮 L60：改名 SEG_CURVES（三表驱动单轨统一命名），null 改 'hold'。
const SEG_CURVES = ['hold', 'easeOutCubic', 'linear', 'punchIn', 'linear'];

// —— 第77轮 L60 三表驱动单轨（查表核心，update 与 getPoseSnapshot 共用）——
// 滞后归一公式（R6）：t_j = max(0, (t - LAG_j) / (1 - LAG_j))
const lagT = (t, lag) => Math.max(0, (t - lag) / (1 - lag));

// 段查表：p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1（调用方取终帧）
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

/** 关节快照（0~1）：供 pose-sequence-builder / getTransitionActionJoints 平滑插帧。
 *  第77轮 L60：补 R6 逐关节滞后（原快照无 LAG，与 update 双轨），曲线/hitstop 与 update 同口径。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress)));
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'hold' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(a)) {
    if (k === 't') continue;
    if (curve === 'hold') { out[k] = a[k]; continue; }
    out[k] = seg(null, a[k], b[k], lagT(t, LAG[k]), curve);
  }
  return out;
}

// R6 发力链滞后（归一进度）：腰 0、胸 0.004、颈/头 0.006、肩 0.008、上臂/腿 0.010~0.014、
// 前臂/小腿 0.016~0.020、腕/踝 0.022~0.026（5s 动作折算 0~130ms）
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, leftShoulder: 0.008, rightShoulder: 0.008, leftArm: 0.014, rightArm: 0.014, leftForearm: 0.020, rightForearm: 0.020, leftWrist: 0.026, rightWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };
const JOINTS = Object.keys(LAG);

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R7 hitstop：接触窗内冻结 0.06s（pEff 只在 (0.64, 0.652) 变 0.64，总时长与终帧不变）
  const HS = 0.06;
  const pEff = _hitRemap(p);

  // R8 前冲位移：p 0→hitAt 走完 0.9 格（前=-z），之后保持不动；每实例独立缓存起点
  const z0 = (ctx._w72z0 ??= ctx.group.position.z);
  ctx.group.position.z = z0 - 0.9 * applyEase(Math.min(1, pEff / HIT), 'easeOutCubic');

  // R5+R6：显式曲线 + 关节滞后（t_j = max(0, t − lag_j)），段边界依次归零是想要的效果
  const drive = (j, from, to, t, curve) => {
    ctx[j + 'Pivot'].rotation.x = seg(ctx, from, to, Math.max(0, (t  - LAG[j]) / (1 - LAG[j])), curve);
  };
  const hold = (kf) => {
    for (const j of JOINTS) ctx[j + 'Pivot'].rotation.x = kf[j];
  };

  // 第77轮 L60 三表驱动单轨：段号与 localT 全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 旧分支的裸 p 判断（p < 终帧 t）与硬编码边界废除，与 getPoseSnapshot 共用同一份表。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0 || SEG_CURVES[i] === 'hold') {
    hold(K[i < 0 ? K.length - 1 : i]);     // 真静止/终帧：直接赋值
  } else {
    const A = K[i], B = K[i + 1];
    const t = (pEff - A.t) / (B.t - A.t);
    for (const j of JOINTS) drive(j, A[j], B[j], t, SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持收势终帧，不调 _resetPose()
  }
}
