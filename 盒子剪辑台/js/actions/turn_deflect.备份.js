/**
 * turn_deflect — 转身卸掷（守方）· 第72轮手感重排
 * 转身让剑锋擦背而过，同时反手把来剑引向第三方向飞走。
 * D=6.5，hitAt=0.60（×D=3.90s 落在高潮段内）。
 *
 * 四段时间轴（归一 t = 秒/6.5）：
 *   起势 0~1.72s    察觉来袭，真静止沉身持剑（R4：帧 0/0.0462/0.2646 与 t=0 完全同值，
 *                   0.0462 为唯一允许新增的同值帧；同值段直接赋值，名义曲线 easeOutCubic）
 *   发展 1.72~3.82s 蓄力：沉腰屈膝、腰预拧到预备转身姿态（P0→P1，linear 匀速蓄势）
 *   高潮 3.82~4.00s 转身卸掷 —— R3 重排：全片相邻帧对中各关节 |Δ| 总和最大的一对
 *                   （P1→P2，waist.y 半周 ≈12.4）压进本段 [0.5877, 0.6154]，
 *                   punchIn 末端发力；R7 hitstop：p∈(0.60, 0.60+0.10/6.5) 全关节
 *                   定格在接触姿态，解冻后时间重映射补完，打出「转身—顿—卸掷」的顿挫感
 *   余韵 4.00~6.50s 反手一引把来剑引向第三方向、落成反手提剑收势：
 *                   P3→P4 在 [0.6154, 1] 均匀分布（0.8077 / 1.00），settleOut 逐段缓缓收住
 *
 * R6 LAG 滞后表（归一）：躯干→颈头→肩→上臂→前臂→腕 / 腿→小腿→踝，末端越远越滞后，
 * 所有插值段生效（同值段无插值，不涉及）。
 * R9 快照镜像：getPoseSnapshot 结构不动，各段 ease 常量镜像 update 曲线，并同样
 * 受 hitstop 冻结窗（含解冻后时间重映射）约束，使快照剖面与 update 实际运动逐帧一致。
 * 禁止弹推：相邻关键帧间隔（×duration）最小 0.18s ≥ 0.05s，无微段刷 burst。
 * 关节数值如实对应 KEYFRAMES（第68轮姿态逐字未改，只重排时间轴）；rootZ 无位移
 * （isFixed 原地表演，垫步/撤步/滚地全部用腿部关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'turn_deflect';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.60;     // 起势0.40 + 发展0.56 + 高潮0.16 + 余韵0.48（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地转身卸掷，无 group 位移

// 四段关键帧。R3 重排：最大位移对 P1→P2 落高潮段 [0.5877, 0.6154]
// （t2=(1.72+2.10)/6.5、t3=t2+0.18/6.5）；起势结束帧 t1=1.72/6.5=0.2646；
// 余韵帧均匀分布 [0.6154, 1]。姿态数值与第68轮逐字一致。
const KEYFRAMES = [
  { t: 0.0, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: { x: 0, y: 0, z: 0 }, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: { x: 0, y: 0, z: 0 }, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 }, // R4 起势真静止（与首帧完全同值）
  { t: 0.25, waist: { x: -0.08, y: -0.10, z: 0 }, body: -0.05, neck: 0, head: { x: 0, y: -0.15, z: 0 }, leftShoulder: 0.12, leftArm: 0.30, leftForearm: -0.60, leftWrist: -0.08, rightShoulder: 0.10, rightArm: 0.15, rightForearm: -0.45, rightWrist: 0, rightLeg: -0.12, leftLeg: -0.14, rightShin: 0.22, leftShin: 0.24, rightAnkle: -0.04, leftAnkle: -0.05 }, // 起势结束帧（第76轮 B：补察觉沉身预备姿态，原全零与 K0 同值定格 0.40s）
  { t: 0.6, waist: { x: -0.06, y: -0.25, z: 0 }, body: -0.115, neck: 0.052, head: { x: 0.03, y: -0.35, z: 0 }, leftShoulder: 0.354, leftArm: 0.950, leftForearm: -1.770, leftWrist: -0.236, rightShoulder: 0.295, rightArm: 0.475, rightForearm: -1.425, rightWrist: 0, rightLeg: -0.354, leftLeg: -0.413, rightShin: 0.649, leftShin: 0.708, rightAnkle: -0.118, leftAnkle: -0.141 }, // 发展结束＝高潮起始 t2：沉腰拧腰蓄力到位
  { t: 0.7, waist: { x: 0.05, y: 3.14, z: 0 }, body: 0.06, neck: 0.06, head: { x: 0.04, y: 2.80, z: 0 }, leftShoulder: -0.55, leftArm: -0.85, leftForearm: -0.30, leftWrist: 0.15, rightShoulder: 0.35, rightArm: 0.55, rightForearm: -0.75, rightWrist: 0, rightLeg: -0.18, leftLeg: -0.22, rightShin: 0.32, leftShin: 0.36, rightAnkle: -0.06, leftAnkle: -0.07 }, // 高潮结束 t3＝余韵起始：转身半周到位、剑锋贴背
  { t: 0.85, waist: { x: 0.04, y: 3.30, z: 0 }, body: 0.08, neck: 0.07, head: { x: 0.03, y: 2.95, z: 0 }, leftShoulder: -0.75, leftArm: -1.35, leftForearm: -0.50, leftWrist: -0.55, rightShoulder: 0.20, rightArm: 0.35, rightForearm: -0.85, rightWrist: 0, rightLeg: -0.14, leftLeg: -0.18, rightShin: 0.26, leftShin: 0.30, rightAnkle: -0.05, leftAnkle: -0.05 }, // 余韵帧 1：反手一引把来剑引向侧后方
  { t: 1.0, waist: { x: 0, y: 3.14, z: 0 }, body: 0.10, neck: 0.03, head: { x: 0.02, y: 2.60, z: 0 }, leftShoulder: -0.25, leftArm: -0.35, leftForearm: -0.25, leftWrist: -0.50, rightShoulder: 0.12, rightArm: -0.35, rightForearm: -0.55, rightWrist: 0, rightLeg: 0.02, leftLeg: -0.03, rightShin: 0.08, leftShin: 0.10, rightAnkle: -0.02, leftAnkle: -0.02 }, // 终帧：反手提剑收势
];

// R7 hitstop：接触瞬间（p=0.60）定格时长（秒），归一冻结窗 (0.60, 0.60+0.10/6.5)
const HS = 0.10;

// R6 LAG 滞后表（归一）：t_j = max(0, (t - LAG[j]) / (1 - LAG[j]))，所有插值段生效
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

// 关节枢轴 ↔ 关键帧键名。引擎口径：标量 = rotation.x；waist/head 额外吃 y 拧转（z 恒 0 不进实时通道）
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

// R5 段曲线（按 KEYFRAMES 帧对镜像 update）：起势 easeOutCubic ｜ 蓄力 linear ｜
// 高潮 punchIn ｜ 余韵 settleOut。帧对 0~2 为同值段，曲线不影响结果。
const SEG_CURVES = ['easeOutSine', 'easeOutSine', 'linear', 'easeInSine', 'linear', 'linear'];

// 同值段直接赋值（R5）：帧对两端数值相同，无插值、无滞后
function holdPose(ctx, KF) {
  for (const [pivot, key] of PIVOTS) {
    const v = KF[key];
    if (typeof v === 'number') ctx[pivot].rotation.x = v;
    else { ctx[pivot].rotation.x = v.x; ctx[pivot].rotation.y = v.y; }
  }
}

// 插值段（R5+R6）：seg 显式曲线（不读 ctx._currentEasing）+ LAG 归一滞后
function applyPose(ctx, A, B, t, curve) {
  for (const [pivot, key] of PIVOTS) {
    const lag = LAG[key];
    const v = seg(ctx, A[key], B[key], Math.max(0, (t - lag) / (1 - lag)), curve);
    if (typeof v === 'number') ctx[pivot].rotation.x = v;
    else { ctx[pivot].rotation.x = v.x; ctx[pivot].rotation.y = v.y; }
  }
}

// 第77轮 L60 三表驱动单轨：段查表。p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1。
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  第77轮 L60：hitstop 改走 _hitRemap（旧手写重映射的 H=0.60 是第72轮旧值残留，
 *  与 update 的 H=0.64 双轨分歧）；补 R6 逐关节滞后（原快照无 LAG）；
 *  段曲线/段号与 update 共用 SEG_CURVES/segmentAt。 */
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
    if (curve === 'hold') {
      const v = a[k];
      out[k] = typeof v === 'number' ? v : { x: v.x, y: v.y, z: v.z };
      continue;
    }
    const tl = Math.max(0, (t - LAG[k]) / (1 - LAG[k])); // R6 逐关节滞后，与 update 同口径
    const va = a[k], vb = b[k];
    if (typeof va === 'number') {
      out[k] = seg(null, va, vb, tl, curve);
    } else {
      out[k] = {
        x: seg(null, va.x, vb.x, tl, curve),
        y: seg(null, va.y, vb.y, tl, curve),
        z: seg(null, va.z, vb.z, tl, curve),
      };
    }
  }
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);
  // R7 hitstop：pEff 驱动全关节 —— 接触瞬间（p=0.60→0.64，第77轮 L60 统一 _hitRemap）定格，
  // 解冻后时间重映射补完
  const pEff = _hitRemap(p);

  // 第77轮 L60 三表驱动单轨：段号/localT/曲线全部由 KEYFRAMES/SEG_CURVES 查表得出，
  // 旧分支的余韵硬编码边界 0.8077（第72轮 D=6.5 残留，表值 K[5].t=0.85）废除，
  // 与 getPoseSnapshot 共用同一份表。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0 || SEG_CURVES[i] === 'hold') {
    holdPose(ctx, K[i < 0 ? K.length - 1 : i]);   // 真静止/终帧：直接赋值
  } else {
    const A = K[i], B = K[i + 1];
    applyPose(ctx, A, B, (pEff - A.t) / (B.t - A.t), SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧反手提剑收势，不复位
  }
}
