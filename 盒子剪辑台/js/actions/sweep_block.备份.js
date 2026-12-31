/**
 * sweep_block — 扫格（第72轮·手感重排）
 * 低位平剑水平拦截，把扫来的剑顶停。四段时间轴（×D=5.0s）：
 *   起势 1.36s（0~0.272）：前 0.30s 真静止定格（R4），随后持剑下沉对准低路；
 *   发展 1.66s（0.272~0.604）：右臂横移把剑横到腰线高度，重心下沉；
 *   高潮 0.18s（0.604~0.640）：顶停来袭的短促反向顶压发力 —— 重排后放进
 *     「相邻关键帧对中各关节 |Δ| 总和最大」的一对（K3→K4，3.49）；
 *     hitAt×D=3.10s 落在段内，命中瞬间 hitstop 0.10s（R7）；
 *   余韵 1.80s（0.640~1.00）：收剑回腰，落回横剑持势。
 *
 * 手感纪律（本轮落实）：
 *   R1 时间轴单一化 —— update 只用归一 p 驱动，分段边界直接写 KEYFRAMES[i].t，绝对秒消灭；
 *   R5/R9 曲线 —— 插值全部走 seg(ctx,a,b,t,curve)：起势 easeOutCubic / 发展（蓄力）linear /
 *     高潮 easeInSine（第82轮C，原 punchIn）/ 余韵 linear（第82轮C，原 settleOut），
 *     同值段直接赋值；getPoseSnapshot 逐段镜像同一张曲线表 SEG_CURVES；
 *   L65（第83轮）单源化 —— update 五分支全字面量块重写为 driveSeg 引帧表：
 *     主轴 18 关节读 KEYFRAMES、副轴（waistY/leftArmY/legsZ 拧转侧摆）读 AUX 表、
 *     曲线读 SEG_CURVES，双通道唯一真源，消除「帧表放大后字面量漏同步」整类缺陷
 *     （第82轮 seg3 漏 19 处 from ⇒ A2 红 0.074 即此类）；
 *   R6 滞后 —— LAG 表逐关节滞后 t_j = max(0,(t−LAG[j])/(1−LAG[j]))，所有插值段生效，
 *     快照同样带滞后（与 update 保持同一手感剖面）；
 *   禁止弹推 —— 相邻关键帧间隔一律 ≥0.05s（×duration）：本表最短段为高潮 0.18s，
 *     不允许再插更密的微段去刷 burst。
 *
 * 关节数值如实对应 KEYFRAMES；rootZ 无位移（isFixed 原地表演，双脚生根的扎根感全部用
 * 腿部关节角度表达，不做世界位移）。武器轨道不是本模块的事：来袭武器由 ACTIONS 表
 * propScript 展开的 prop_* 事件驱动（weapon: incoming 双武器模式，本体自持剑）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'sweep_block';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.30;     // 起势0.32 + 发展0.46 + 高潮0.16 + 余韵0.36（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地拦截，无 group 位移

// 四段关键帧（R3 重排 + R4 静止帧）：0~0.06 真静止（t=0 同值复制帧，唯一新增）｜
// 0.06~0.272 起势（持剑下沉）｜0.272~0.604 发展（横剑腰线）｜0.604~0.640 高潮（顶停）｜
// 0.640~1.00 余韵（收剑）。相邻帧间隔最短 0.18s，全部 ≥0.05s×D（禁弹推）。
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0.1, leftArm: 0.3, leftForearm: -0.5, leftWrist: 0, rightShoulder: 0, rightArm: -0.2, rightForearm: -0.4, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.0985, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0.1, leftArm: 0.3, leftForearm: -0.5, leftWrist: 0, rightShoulder: 0, rightArm: -0.2, rightForearm: -0.4, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.2462, waist: 0.065, body: 0.104, neck: -0.052, head: 0.104, leftShoulder: 0.425, leftArm: 0.625, leftForearm: -0.760, leftWrist: -0.260, rightShoulder: 0, rightArm: -0.330, rightForearm: -0.660, rightWrist: 0, rightLeg: 0.195, leftLeg: 0.195, rightShin: 0.325, leftShin: 0.325, rightAnkle: -0.130, leftAnkle: -0.130 },
  { t: 0.6, waist: 0.12, body: 0.12, neck: 0, head: 0.05, leftShoulder: 0.65, leftArm: 1.5, leftForearm: -0.1, leftWrist: 0.15, rightShoulder: 0, rightArm: -0.5, rightForearm: -0.95, rightWrist: 0, rightLeg: 0.35, leftLeg: 0.35, rightShin: 0.6, leftShin: 0.6, rightAnkle: -0.2, leftAnkle: -0.2 },
  { t: 0.7231, waist: 0.08, body: 0.12, neck: 0, head: 0.05, leftShoulder: 0.5, leftArm: 1.1, leftForearm: -0.9, leftWrist: 0.1, rightShoulder: 0, rightArm: -0.3, rightForearm: -0.7, rightWrist: 0, rightLeg: 0.6, leftLeg: 0.6, rightShin: 1.0, leftShin: 1.0, rightAnkle: -0.35, leftAnkle: -0.35 },
  { t: 1.0, waist: 0.1, body: 0.1, neck: 0, head: 0.03, leftShoulder: 0.6, leftArm: 1.35, leftForearm: -0.15, leftWrist: 0.1, rightShoulder: 0, rightArm: -0.45, rightForearm: -0.9, rightWrist: 0, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.5, leftShin: 0.5, rightAnkle: -0.18, leftAnkle: -0.18 },
];

// R6 关节滞后表（归一进度）：远端关节晚起步，t_j = max(0, (t − LAG[j]) / (1 − LAG[j]))。
// update 每个插值段与 getPoseSnapshot 都按此表滞后，快照剖面与实跑手感同源。
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  leftShoulder: 0.008, rightShoulder: 0.008,
  leftArm: 0.014, rightArm: 0.014,
  leftForearm: 0.02, rightForearm: 0.02,
  leftWrist: 0.026, rightWrist: 0.026,
  rightLeg: 0.01, leftLeg: 0.01,
  rightShin: 0.016, leftShin: 0.016,
  rightAnkle: 0.022, leftAnkle: 0.022,
};
const lagT = (joint, t) => {
  const L = LAG[joint] || 0;
  return Math.max(0, (t - L) / (1 - L));
};

// R9 每段曲线单一来源：快照与 update 共用（0~1 同值段 / 1~2 起势 / 2~3 发展 / 3~4 高潮 / 4~5 余韵）
const SEG_CURVES = ['linear', 'easeOutCubic', 'linear', 'easeInSine', 'linear'];

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = b.t > a.t ? (p - a.t) / (b.t - a.t) : 1;
      const curve = SEG_CURVES[i];
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        out[k] = a[k] === b[k] ? a[k] : a[k] + (b[k] - a[k]) * applyEase(lagT(k, localT), curve);
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't') continue;
    out[k] = last[k];
  }
  return out;
}

// ── 第83轮 L65 单源化 ────────────────────────────────────────────────
// 副轴轨道（update 独有的拧转/侧摆轴）也入帧表：与 KEYFRAMES 六帧一一同序。
// 主轴 18 关节走 rotation.x（帧表标量）；副轴 rotation.y/z 不进快照——引擎口径
// 「y/z 拧转活在 update 实时通道」（43 :292 已记录），滞后关节与段曲线与主轴同源。
const AUX = [
  // [名, 帧表(6帧), pivot, 轴, 滞后关节]
  ['waistY',    [0, 0, 0, 0.45, 0.2, 0.4],       'waistPivot',    'y', 'waist'],
  ['leftArmY', [0, 0, 0.26, 0.95, 0.3, 0.9],    'leftArmPivot', 'y', 'leftArm'],
  ['rightLegZ',  [0, 0, 0.078, 0.15, 0.12, 0.12], 'rightLegPivot',  'z', 'rightLeg'],
  ['leftLegZ', [0, 0, 0.078, 0.15, 0.12, 0.12], 'leftLegPivot', 'z', 'leftLeg'],
];

/** 段驱动（L65 单源）：主轴读 KEYFRAMES、副轴读 AUX、曲线读 SEG_CURVES，update 字面量零残留。 */
function driveSeg(ctx, i, t) {
  const curve = SEG_CURVES[i];
  const A = KEYFRAMES[i], B = KEYFRAMES[i + 1];
  for (const j of Object.keys(LAG)) {
    const va = A[j], vb = B[j];
    const P = ctx[j + 'Pivot'];
    if (!P) continue;
    P.rotation.x = va === vb ? vb : seg(ctx, va, vb, lagT(j, t), curve);
  }
  for (const [, arr, pivot, axis, lagJoint] of AUX) {
    const va = arr[i], vb = arr[i + 1];
    const P = ctx[pivot];
    if (!P) continue;
    P.rotation[axis] = va === vb ? vb : seg(ctx, va, vb, lagT(lagJoint, t), curve);
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);

  // R1 分段边界 = KEYFRAMES[i].t（单一来源）；R7 hitstop 由 _hitRemap 钳在 H=0.62
  const pEff = _hitRemap(p);
  let i = 0;
  for (let k = KEYFRAMES.length - 2; k >= 0; k--) {
    if (pEff >= KEYFRAMES[k].t) { i = k; break; }
  }
  const span = KEYFRAMES[i + 1].t - KEYFRAMES[i].t;
  const t = span > 0 ? (pEff - KEYFRAMES[i].t) / span : 1;
  driveSeg(ctx, i, t);

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持终帧（横剑持势），不调 ctx._resetPose()（收势要留住）
  }
}
