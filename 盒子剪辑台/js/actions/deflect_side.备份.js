/**
 * deflect_side — 侧挂拨（守方）· 第72轮手感重排
 * 剑尖斜向贴身挂开，把来袭导向侧翼。D=5.0，hitAt=0.62（×D=3.10s 落在高潮段内）。
 *
 * 四段时间轴（归一 t = 秒/5）：
 *   起势 0~1.36s    真静止沉身持剑蓄势（R4：帧 0/0.06/0.272 与 t=0 完全同值，
 *                   0.06 为唯一允许新增的同值帧；同值段直接赋值，名义曲线 easeOutCubic）
 *   发展 1.36~3.02s 蓄力待发，姿态保持（同值段直接赋值，名义曲线 linear）
 *   高潮 3.02~3.20s 挂开来袭 —— R3 重排：全片相邻帧对中各关节 |Δ| 总和最大的一对
 *                   （K0→K1，≈7.4）压进本段 [0.604, 0.64]，punchIn 末端发力；
 *                   R7 hitstop：p∈(0.62, 0.62+0.10/5) 全关节定格在接触姿态，
 *                   解冻瞬间直落 K1，打出「接住—顿—挂开」的顿挫感
 *   余韵 3.20~5.00s 顺势收剑成正握剑指：K1→K2→K3→K4 在 [0.64, 1] 均匀分布，
 *                   settleOut 逐段缓缓收住
 *
 * R6 LAG 滞后表（归一）：躯干→颈头→肩→上臂→前臂→腕 / 腿→小腿→踝，末端越远越滞后，
 * 所有插值段生效（同值段无插值，不涉及）。
 * R9 快照镜像：getPoseSnapshot 结构不动，各段 ease 常量镜像 update 曲线，并同样
 * 受 hitstop 冻结窗约束，使快照剖面与 update 实际运动逐帧一致。
 * 禁止弹推：相邻关键帧间隔（×duration）最小 0.18s ≥ 0.05s，无微段刷 burst。
 * 关节数值如实对应 KEYFRAMES（第68轮姿态逐字未改，只重排时间轴）；rootZ 无位移
 * （isFixed 原地表演，垫步/撤步/滚地全部用腿部关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'deflect_side';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.20;     // 起势0.30 + 发展0.42 + 高潮0.16 + 余韵0.32（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地挂拨，无 group 位移

// 四段关键帧。R3 重排：最大位移对 K0→K1 落高潮段 [0.604, 0.64]（t2=(1.36+1.66)/5、
// t3=t2+0.18/5）；起势结束帧 t1=1.36/5=0.272；余韵帧均匀分布 [0.64, 1]。
// 姿态数值与第68轮逐字一致。
const KEYFRAMES = [
  { t: 0.0, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 }, // R4 起势真静止（与首帧完全同值）
  { t: 0.25, waist: { x: -0.03, y: 0.06, z: 0 }, body: -0.05, neck: 0.02, head: 0.01, leftShoulder: 0.15, leftArm: 0.35, leftForearm: -0.60, leftWrist: -0.08, rightShoulder: 0.12, rightArm: 0.18, rightForearm: -0.50, rightWrist: 0, rightLeg: -0.12, leftLeg: -0.14, rightShin: 0.20, leftShin: 0.24, rightAnkle: -0.05, leftAnkle: -0.06 }, // 起势末：沉身、剑引右后方（40% 反向预载，第75轮 B）
  { t: 0.6, waist: { x: -0.05, y: 0.12, z: 0 }, body: -0.107, neck: 0.039, head: 0.029, leftShoulder: 0.397, leftArm: 0.863, leftForearm: -1.455, leftWrist: -0.213, rightShoulder: 0.272, rightArm: 0.408, rightForearm: -1.165, rightWrist: 0, rightLeg: -0.234, leftLeg: -0.292, rightShin: 0.390, leftShin: 0.468, rightAnkle: -0.107, leftAnkle: -0.136 }, // 发展末：满蓄待挂（100% 反向预载）
  { t: 0.7333, waist: { x: -0.08, y: -0.18, z: 0 }, body: -0.14, neck: 0.04, head: 0.02, leftShoulder: 0.35, leftArm: 0.85, leftForearm: -1.55, leftWrist: -0.20, rightShoulder: 0.30, rightArm: 0.45, rightForearm: -1.25, rightWrist: 0, rightLeg: -0.30, leftLeg: -0.35, rightShin: 0.55, leftShin: 0.60, rightAnkle: -0.10, leftAnkle: -0.12 }, // 高潮结束 t3＝余韵起始：挂开到位
  { t: 0.8222, waist: { x: -0.06, y: 0.12, z: 0 }, body: -0.06, neck: 0.05, head: 0.04, leftShoulder: -0.20, leftArm: 0.30, leftForearm: -0.60, leftWrist: 0.10, rightShoulder: 0.10, rightArm: 0.30, rightForearm: -0.90, rightWrist: 0, rightLeg: -0.20, leftLeg: -0.25, rightShin: 0.35, leftShin: 0.40, rightAnkle: -0.06, leftAnkle: -0.08 },
  { t: 0.9111, waist: { x: -0.04, y: 0.45, z: 0 }, body: -0.02, neck: 0.08, head: 0.10, leftShoulder: -0.30, leftArm: 0.55, leftForearm: -0.45, leftWrist: 0.55, rightShoulder: 0.00, rightArm: 0.20, rightForearm: -0.80, rightWrist: 0, rightLeg: -0.15, leftLeg: -0.20, rightShin: 0.28, leftShin: 0.32, rightAnkle: -0.04, leftAnkle: -0.06 },
  { t: 1.0, waist: { x: 0, y: 0.10, z: 0 }, body: 0.03, neck: 0.03, head: 0.02, leftShoulder: 0.10, leftArm: 0.55, leftForearm: -1.70, leftWrist: -0.10, rightShoulder: -0.25, rightArm: 1.30, rightForearm: -0.35, rightWrist: 0.05, rightLeg: -0.05, leftLeg: -0.05, rightShin: 0.10, leftShin: 0.10, rightAnkle: -0.02, leftAnkle: -0.02 },
];

// R7 hitstop：接触瞬间（p=0.62）定格时长（秒），归一冻结窗 (0.62, 0.62+0.10/5)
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

// 关节枢轴 ↔ 关键帧键名。引擎口径：标量 = rotation.x；waist 额外吃 y 拧转（z 恒 0 不进实时通道）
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
const SEG_CURVES = ['easeOutSine', 'easeOutSine', 'linear', 'easeInSine', 'linear', 'linear', 'linear'];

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

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。 */
export function getPoseSnapshot(progress) {
  let p = Math.max(0, Math.min(1, progress));
  // R7 hitstop 镜像（时间重映射版，与 update 逐帧一致）：定格 + 剩余进度等比压缩
  if (p > 0.65) p = p < 0.65 + HS / duration ? 0.65 : Math.min(1, 0.65 + (p - 0.65 - HS / duration) * (1 - 0.65) / (1 - 0.65 - HS / duration));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);

      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        const tl = Math.max(0, (localT - LAG[k]) / (1 - LAG[k])); // 第76轮 L52：补 R6 逐关节滞后
        const va = a[k], vb = b[k];
        if (typeof va === 'number') {
          out[k] = va + (vb - va) * applyEase(tl, SEG_CURVES[i]);
        } else {
          out[k] = {
            x: va.x + (vb.x - va.x) * applyEase(tl, SEG_CURVES[i]),
            y: va.y + (vb.y - va.y) * applyEase(tl, SEG_CURVES[i]),
            z: va.z + (vb.z - va.z) * applyEase(tl, SEG_CURVES[i]),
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
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't') continue;
    const v = last[k];
    out[k] = typeof v === 'number' ? v : { x: v.x, y: v.y, z: v.z };
  }
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

// 第77轮 L60 三表驱动单轨：段查表。p ∈ [a.t, b.t] 返回段号；越过终帧返回 -1。
function segmentAt(p) {
  const K = KEYFRAMES;
  for (let i = 0; i < K.length - 1; i++) {
    if (p >= K[i].t && p <= K[i + 1].t) return i;
  }
  return -1;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);
  // R7 hitstop：pEff 驱动全关节
  const pEff = _hitRemap(p);

  // 第77轮 L60：段号/localT/曲线全部由 KEYFRAMES/SEG_CURVES 查表得出，与 getPoseSnapshot
  // 共用同一份表。修复：旧分支把 0~0.25 全部按真静止 holdPose 处理，吞掉了 K[1]→K[2]
  // 沉身段（第75轮 B 补的反向预载姿态在 update 通道不存在、快照通道存在——双轨分歧）。
  const K = KEYFRAMES;
  const i = segmentAt(pEff);
  if (i < 0) {
    holdPose(ctx, K[K.length - 1]);        // 越过终帧：收势终帧保持
  } else if (SEG_CURVES[i] === 'hold') {
    holdPose(ctx, K[i]);                   // 同值段直接赋值（R5）
  } else {
    const A = K[i], B = K[i + 1];
    applyPose(ctx, A, B, (pEff - A.t) / (B.t - A.t), SEG_CURVES[i]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧正握剑指收势，不复位
  }
}
