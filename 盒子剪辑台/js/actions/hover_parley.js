/**
 * hover_parley — 悬停对峙（第68轮·武器攻守扩编 · 一次性；第72轮 §14~§15 手感重排）
 * 来袭之剑悬停我脸前，我持剑对峙，伸剑以剑脊轻拨其柄，悬停剑被拨得转了朝向/微移位置。
 * 四段式（43 号文档 §14~§15）：D=7.5，起势 1.18s / 发展(蓄力) 1.44s / 高潮 0.18s / 余韵 4.70s。
 *   起势 0~1.18s：0~0.30s 真静止（R4），随后持剑对峙、对准来袭方向抬剑入守式
 *                 （easeOutCubic 快起缓收）；
 *   发展 1.18~2.62s：来袭减速悬停脸前、对峙张力蓄满（linear 匀速；悬停即表演段）；
 *   高潮 2.62~2.80s：最大 |Δ| 关节对（守式→前伸轻拨）0.18s punchIn 甩到位（末端斜率最大），
 *                 hitAt×D=0.36×7.5=2.70s 落段内，hitstop 0.10s 钳在命中帧——剑脊触到
 *                 悬停剑柄的瞬间本体冻结，随后悬停剑被拨转（由 propScript 驱动）；
 *   余韵 2.80~7.50s：§15.4 拆三段——对峙 3.40s（2.80~6.20s，同值保持：悬停剑已拨转，
 *                 本体守式不动、有内容的不动）+ 轻拨 0.20s（6.20~6.40s，linear 一小段
 *                 真动作：收臂回守，把拨转交代收尾）+ 收势 1.10s（6.40~7.50s，settleOut
 *                 收剑归正握剑指；1.10s 对半分两帧，两半均 settleOut）。
 *
 * 【第72轮 R3 重排依据】相邻关键帧对 Σ|Δ|（第68轮原七帧，逐关节 |Δ| 求和）：
 *   K0→K1≈3.58 / K1→K2≈0.68 / K2→K3≈3.65（最大）/ K3→K4≈3.41 / K4→K5≈3.44 / K5→K6≈1.89
 *   —— 最大对 K2→K3 放进高潮段 [t2=(1.18+1.44)/7.5=0.3493, t3=t2+0.18/7.5=0.3733]，
 *   hitAt×D=2.70s 落段内；其余按原顺序填起势（结束帧 K1 @ t1=1.18/7.5=0.1573）与余韵
 *   （对峙收口帧 0.8267 与 t3 同值、轻拨收口帧 0.8533、收势中点 0.9267、终帧 K6）——
 *   对峙 3.40s 占掉 [t3,0.8267]，余韵帧不贴 t3 挤（§15.4 特殊语义优先）。
 *
 * 【第72轮 R9 快照镜像】getPoseSnapshot 结构不动（分段扫描+逐关节插值+纯函数），每段
 *   ease 常量与 update 各段曲线严格镜像（SEG_CURVES：easeOutCubic / linear / punchIn /
 *   settleOut；同值段直接赋值）——原 smoothstep 的边界零速带属于「lerp 的偶然减速」
 *   （43 号 §15.1），已消灭。hitstop（pEff 钳制）与 LAG 只活在 update 实时通道；
 *   快照是纯进度函数，不镜像。
 * 【R4/同值帧说明】真静止帧（t=0.04=0.30/7.5，与 t=0 完全同值）与对峙收口帧（t=0.8267，
 *   与 t3 同值）是同值保持段（R4 与 §15.4）的落地方式：静止来自同值帧，不来自插值的
 *   偶然减速。除这两处同值帧外无任何新增姿态。相邻关键帧间隔最短 0.18s（≥0.05s×duration），
 *   无弹推微段。
 * 【R1 时间轴单一化】update 归一 p 驱动，分段边界直接写 KEYFRAMES 的 t 值（K[i].t），
 *   全程无绝对秒。
 * 【R6 滞后表】LAG 按段内进度扣减（t_j = Math.max(0, (t − LAG[j]) / (1 − LAG[j]))，
 *   所有插值段生效）：腰0 躯干0.004 颈/头0.006 肩0.008 上臂0.014 前臂0.020 腕0.026
 *   腿0.010 小腿0.016 踝0.022。
 *
 * 关节数值如实对应各段 from/to（R2 逐字未动）；rootZ 无位移（isFixed 原地表演，
 * 对峙张力全部用关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （本体自持剑 + 来袭 blade，双武器模式；来袭悬停不落地，终态 R3 hold）。
 */
import { seg } from './_context.js?v=202612292140';
import { legacyHitRemap, resolveLegacyActionProgress } from './legacy-hitstop.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612292140';

export const id = 'hover_parley';
const ACTION_META = getActionMeta(id);
const HIT = ACTION_META.hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const HITSTOP_SECONDS = Number.isFinite(Number(ACTION_META.hitstopSeconds)) ? Number(ACTION_META.hitstopSeconds) : 0.10;
export const category = 'combat';
export const duration = 2.20;     // 起势0.55 + 发展0.77 + 高潮0.16 + 余韵0.72（第75轮 A 阶段，43 §18.3）

export const isOneShot = true;
export const isFixed = true;     // 原地对峙表演，无 group 位移

// ── 姿态常量（R2：关节姿态数值一个不改，第68轮原七帧如实搬移，只动时间与曲线）──
// P_GUARD 原 t=0：起手守式（持剑中位）
const P_GUARD = { waist: 0, body: 0.04, neck: 0, head: 0.10, rightShoulder: -0.15, leftShoulder: -0.30, rightArm: -0.20, leftArm: 0.30, rightForearm: -0.50, leftForearm: -1.00, rightWrist: 0, leftWrist: 0, rightLeg: 0.10, leftLeg: -0.08, rightShin: 0.18, leftShin: 0.10, rightAnkle: 0, leftAnkle: 0 };
// P_BRACE 原 t=0.19：抬剑入守式、对准来袭方向（起势结束帧）
const P_BRACE = { waist: 0.06, body: -0.06, neck: -0.04, head: -0.10, rightShoulder: -0.25, leftShoulder: -0.70, rightArm: -0.35, leftArm: -0.50, rightForearm: -0.90, leftForearm: -1.80, rightWrist: 0, leftWrist: 0.25, rightLeg: 0.18, leftLeg: -0.12, rightShin: 0.28, leftShin: 0.16, rightAnkle: 0, leftAnkle: 0 };
// P_MEET 原 t=0.36：来袭悬停脸前、微后仰注视（最大 |Δ| 对前帧）
const P_MEET = { waist: 0.14, body: -0.18, neck: -0.10, head: -0.28, rightShoulder: -0.40, leftShoulder: -1.05, rightArm: -0.55, leftArm: -0.85, rightForearm: -1.25, leftForearm: -2.10, rightWrist: 0, leftWrist: 0.45, rightLeg: 0.28, leftLeg: -0.20, rightShin: 0.40, leftShin: 0.26, rightAnkle: 0.02, leftAnkle: -0.02 }; // 第75轮 B：拉开发展段行程（原 0.04 级微差插值低于感知阈）
// P_THRUST 原 t=0.61：右臂短促前伸、剑脊轻拨到位（最大 |Δ| 对后帧＝对峙保持姿态）
const P_THRUST = { waist: 0.18, body: 0.02, neck: -0.04, head: -0.12, rightShoulder: -0.35, leftShoulder: -1.30, rightArm: -0.50, leftArm: -1.40, rightForearm: -1.10, leftForearm: -0.50, rightWrist: 0, leftWrist: 0.45, rightLeg: 0.26, leftLeg: -0.18, rightShin: 0.36, leftShin: 0.22, rightAnkle: 0, leftAnkle: 0 };
// P_IDLE 第75轮 B：悬停微变体（P_THRUST 基础上全关节 0.87 rad 缓移，武器微颤+重心微沉）
const P_IDLE = { waist: 0.10, body: -0.20, neck: -0.04, head: 0.10, rightShoulder: -0.35, leftShoulder: -1.30, rightArm: -0.50, leftArm: -1.40, rightForearm: -1.10, leftForearm: -0.80, rightWrist: 0, leftWrist: 0.15, rightLeg: 0.26, leftLeg: -0.18, rightShin: 0.36, leftShin: 0.22, rightAnkle: 0, leftAnkle: 0 }; // 第76轮 B：集中式微变（身/头/前臂/腕四关节各 0.2~0.3 rad；旧版摊到 18 关节不可感知）
// P_RECOIL 原 t=0.72：收臂回守式（轻拨收口帧）
const P_RECOIL = { waist: 0.10, body: -0.10, neck: -0.06, head: -0.16, rightShoulder: -0.30, leftShoulder: -0.80, rightArm: -0.40, leftArm: -0.60, rightForearm: -1.00, leftForearm: -1.70, rightWrist: 0, leftWrist: 0.25, rightLeg: 0.20, leftLeg: -0.14, rightShin: 0.30, leftShin: 0.18, rightAnkle: 0, leftAnkle: 0 };
// P_GATHER 原 t=0.84：收剑回落（收势中点帧）
const P_GATHER = { waist: 0.08, body: -0.04, neck: -0.02, head: -0.08, rightShoulder: -0.45, leftShoulder: -0.10, rightArm: -0.60, leftArm: 0.15, rightForearm: -0.50, leftForearm: -1.15, rightWrist: 0, leftWrist: 0.10, rightLeg: 0.14, leftLeg: -0.10, rightShin: 0.22, leftShin: 0.12, rightAnkle: 0, leftAnkle: 0 };
// P_SEAL 原 t=1.00：收势族·正握剑指（终帧）
const P_SEAL = { waist: 0.05, body: -0.03, neck: 0, head: 0.05, rightShoulder: -0.20, leftShoulder: 0.15, rightArm: -0.85, leftArm: 0.25, rightForearm: -0.25, leftForearm: -0.95, rightWrist: 0, leftWrist: 0, rightLeg: 0.06, leftLeg: -0.06, rightShin: 0.10, leftShin: 0.06, rightAnkle: 0, leftAnkle: 0 };

// ── 时间轴单一化（R1）：t×7.5=秒；update 分段边界直接取本表 t 值，无绝对秒 ──
// 0~0.30 真静止｜0.30~1.18 起势守式｜1.18~2.62 发展蓄力｜2.62~2.80 高潮轻拨
// ｜2.80~6.20 对峙同值保持（§15.4）｜6.20~6.40 轻拨收臂｜6.40~7.50 收势（对半两段）
const KEYFRAMES = [
  { t: 0.0, ...P_GUARD },
  { t: 0.1, ...P_GUARD },     // R4 真静止帧（=0.30/7.5，与 t=0 完全同值）
  { t: 0.25, ...P_BRACE },   // t1=1.18/7.5 起势结束：守式到位
  { t: 0.6, ...P_MEET , waist: 0.308, body: -0.432, neck: -0.226, head: -0.658, rightShoulder: -0.715, leftShoulder: -1.785, rightArm: -0.970, leftArm: -1.585, rightForearm: -1.985, leftForearm: -2.730, leftWrist: 0.870, rightLeg: 0.490, leftLeg: -0.368, rightShin: 0.652, leftShin: 0.470, rightAnkle: 0.062, leftAnkle: -0.062 },    // t2=(1.18+1.44)/7.5 高潮段起点（最大 |Δ| 对前帧）
  { t: 0.6727, ...P_THRUST },  // t3=t2+0.18/7.5 高潮段终点（hitAt×7.5=2.70s 落段内）
  { t: 0.9095, ...P_IDLE , waist: -0.076, body: -0.684, head: 0.584, leftForearm: -1.460, leftWrist: -0.510 },   // 第75轮 B：对峙收口改微变（原与 K4 同值定格 0.52s）  // 对峙收口帧=t3+3.40/7.5（§15.4 同值保持段，值与 t3 相同）
  { t: 0.9234, ...P_RECOIL },  // 轻拨收口帧=对峙收口+0.20/7.5（§15.4 轻拨，linear）
  { t: 0.9617, ...P_GATHER , waist: 0.074, body: -0.022, neck: -0.008, head: -0.056, rightShoulder: -0.495, leftShoulder: 0.110, rightArm: -0.660, leftArm: 0.375, rightForearm: -0.350, leftForearm: -0.985, leftWrist: 0.055, rightLeg: 0.122, leftLeg: -0.088, rightShin: 0.196, leftShin: 0.102 },  // 收势中点（1.10s 对半，两半均 settleOut）
  { t: 1.0, ...P_SEAL , waist: 0.038, body: -0.034, neck: 0.004, head: 0.103, rightShoulder: -0.053, leftShoulder: 0.170, rightArm: -0.945, leftArm: 0.187, rightForearm: -0.200, leftForearm: -0.932, leftWrist: -0.028, rightLeg: 0.029, leftLeg: -0.046, rightShin: 0.052, leftShin: 0.039 },       // 收势终帧：正握剑指
];

// 每段曲线（R5），与 KEYFRAMES 相邻对一一对应；null = 同值段直接赋值
//   [0,0.04] 真静止 / [0.04,0.1573] 起势 easeOutCubic / [0.1573,0.3493] 发展 linear
//   / [0.3493,0.3733] 高潮 punchIn / [0.3733,0.8267] 对峙同值 / [0.8267,0.8533] 轻拨 linear
//   / [0.8533,0.9267]+[0.9267,1] 收势 settleOut
const SEG_CURVES = [null, 'easeOutSine', 'linear', 'easeInSine', 'linear', 'linear', 'linear', 'linear'];

// R6 关节滞后表（段内归一 t 的减量）：躯干近端先动、腕踝最后到位
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, rightShoulder: 0.008, leftShoulder: 0.008, rightArm: 0.014, leftArm: 0.014, rightForearm: 0.020, leftForearm: 0.020, rightWrist: 0.026, leftWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };
const JOINTS = Object.keys(LAG);

/** 原始源片段快照（0~1）：不做旧 hitstop 重映射，供播放 map / frame-render 源采样调用。
 *  R9：结构不动，每段 ease 常量镜像 update 各段曲线（SEG_CURVES）；同值段直接赋值。 */
export function sampleSourcePose(sourceProgress) {
  const p = Math.max(0, Math.min(1, sourceProgress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const curve = SEG_CURVES[i];
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        // L61·第79轮：与 update 同式（seg + R6 逐关节滞后）；同值段取 b（update 的 hold(kf) 用该帧值）
        out[k] = curve ? seg(null, a[k], b[k], Math.max(0, (localT - LAG[k]) / (1 - LAG[k])), curve) : b[k];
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

/** 旧快照入口：无播放 map 的调用方仍得到内置 hitstop 后的姿态。 */
export function getPoseSnapshot(progress) {
  const p = legacyHitRemap(Math.max(0, Math.min(1, progress)), {
    hitAt: HIT,
    seconds: HITSTOP_SECONDS,
    clipDuration: duration,
  });
  return sampleSourcePose(p);
}
getPoseSnapshot.sourcePose = sampleSourcePose;

export function update(ctx, dt) {
  ctx.actElapsed += dt;

  // W11 WP08-B：宿主播放 map 优先；无 map 时保留旧内置 hitstop。
  const pEff = resolveLegacyActionProgress({
    elapsed: ctx.actElapsed,
    total: ctx.actDuration,
    hitAt: HIT,
    hitstopSeconds: HITSTOP_SECONDS,
    clipDuration: duration,
    playbackTimeMap: ctx.playbackTimeMap,
    playbackPolicy: ctx.playbackPolicy,
    cacheOwner: ctx,
  });

  const K = KEYFRAMES;
  // R5+R6：显式曲线 seg(ctx,a,b,t,curve) + 关节滞后（t_j = max(0, (t − LAG[j]) / (1 − LAG[j]))），所有插值段生效
  const drive = (j, a, b, t, curve) => {
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], Math.max(0, (t - LAG[j]) / (1 - LAG[j])), curve);
  };
  const hold = (kf) => {
    for (const j of JOINTS) ctx[j + 'Pivot'].rotation.x = kf[j]; // 同值段直接赋值，不插值
  };

  if (pEff < K[1].t) {
    // 起势·真静止（R4 同值保持段：直接赋值不插值）
    hold(K[1]);
  } else if (pEff < K[2].t) {
    // 起势：持剑对峙、对准来袭方向抬剑入守式 —— easeOutCubic 抬到位停住（快照同曲线镜像）
    const t = (pEff - K[1].t) / (K[2].t - K[1].t);
    for (const j of JOINTS) drive(j, K[1], K[2], t, 'easeOutSine');
  } else if (pEff < K[3].t) {
    // 发展：来袭减速悬停脸前、对峙张力蓄满 —— 长蓄力段 linear 匀速（快照同曲线镜像）
    const t = (pEff - K[2].t) / (K[3].t - K[2].t);
    for (const j of JOINTS) drive(j, K[2], K[3], t, 'linear');
  } else if (pEff < K[4].t) {
    // 高潮：最大位移对 P_MEET→P_THRUST（前伸轻拨，Σ|Δ|=3.65）压进 0.18s —— punchIn，
    // hitstop 冻结在段内 0.36 处（快照同曲线镜像）
    const t = (pEff - K[3].t) / (K[4].t - K[3].t);
    for (const j of JOINTS) drive(j, K[3], K[4], t, 'easeInSine');
  } else if (pEff < K[5].t) {
    // 对峙（第75轮 B：定格改微变——悬停剑已拨转，本体缓沉+武器微颤，linear 慢速）
    const t = (pEff - K[4].t) / (K[5].t - K[4].t);
    for (const j of JOINTS) drive(j, K[4], K[5], t, 'linear');
  } else if (pEff < K[6].t) {
    // 轻拨（§15.4 一小段真动作：收臂回守，linear 交代拨转收尾；快照同曲线镜像）
    const t = (pEff - K[5].t) / (K[6].t - K[5].t);
    for (const j of JOINTS) drive(j, K[5], K[6], t, 'linear');
  } else if (pEff < K[7].t) {
    // 收势前半：收剑回落（settleOut 起步带速末段缓收；快照同曲线镜像）
    const t = (pEff - K[6].t) / (K[7].t - K[6].t);
    for (const j of JOINTS) drive(j, K[6], K[7], t, 'linear');
  } else {
    // 收势后半：归正握剑指（settleOut 顺势收住；快照同曲线镜像）
    const t = (pEff - K[7].t) / (K[8].t - K[7].t);
    for (const j of JOINTS) drive(j, K[7], K[8], t, 'linear');
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持终帧收势（正握剑指），不调 ctx._resetPose()
  }
}
