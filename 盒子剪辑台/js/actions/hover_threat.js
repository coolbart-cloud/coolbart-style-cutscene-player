/**
 * hover_threat — 悬停威慑（第68轮·武器攻/守扩编 · 一次性；第72轮 §14~§15 手感重排）
 * 剑掷出后悬停在目标脸前一臂处自转不落，收势时原路飞回掷者手中被接住。
 * 四段式（43 号文档 §14~§15）：D=8.0，起势 1.33s / 发展(蓄力) 1.63s / 高潮 0.18s / 余韵 4.86s。
 *   起势 0~1.33s：0~0.30s 真静止（R4），随后举剑指目标蓄势（easeOutCubic 快起缓收）；
 *   发展 1.33~2.96s：掷出姿态到位、转入目送跟随（linear 匀速；剑的脱手/飞行由 propScript 驱动）；
 *   高潮 2.96~3.14s：最大 |Δ| 关节对（目送跟随→剑指威慑）0.18s punchIn 甩到位（末端斜率最大），
 *                    hitAt×D=0.38×8=3.04s 落段内，hitstop 0.06s 钳在命中帧——剑到目标脸前的
 *                    瞬间本体 snap 成剑指威慑；
 *   余韵 3.14~8.00s：§15.4 拆两段——悬停 3.60s（3.14~6.74s，同值保持：剑悬威慑位自转，
 *                    本体剑指不动）+ 收势 1.26s（6.74~8.00s，settleOut 右臂前伸接住飞回的剑，
 *                    终帧=接剑姿态）。
 *
 * 【第72轮 R3 重排依据】相邻关键帧对 Σ|Δ|（第68轮原五帧）：
 *   P_READY→P_WIND≈5.77 / P_WIND→P_THROW≈8.73 / P_THROW→P_WATCH≈1.46 /
 *   P_WATCH→P_POINT≈10.20（最大）→ 该对放进高潮段 [t2=(1.33+1.63)/8=0.37, t3=t2+0.18/8=0.3925]；
 *   其余按原顺序填起势（结束帧 P_WIND @ t1=1.33/8=0.1663）与余韵（悬停收口帧 0.8425、
 *   终帧 P_THROW）——悬停 3.60s 占掉 [t3,0.8425]，余韵帧不贴 t3 挤（§15.4 特殊语义优先）。
 *
 * 【第72轮 R9 快照镜像】getPoseSnapshot 结构不动（分段扫描+逐关节插值+纯函数），每段
 *   ease 常量与 update 各段曲线严格镜像（easeOutCubic / linear / punchIn / settleOut；
 *   同值段直接赋值）——原 smoothstep 的边界零速带属于「lerp 的偶然减速」（43 号 §15.1），
 *   已消灭。hitstop（pEff 钳制）与 LAG 只活在 update 实时通道；快照是纯进度函数，不镜像。
 * 【R4/同值帧说明】真静止帧（t=0.0375=0.30/8，与 t=0 完全同值）与悬停收口帧（t=0.8425，
 *   与 t3 同值）是同值保持段（R4 与 §15.4）的落地方式：静止来自同值帧，不来自插值的偶然
 *   减速。除这两处同值帧外无任何新增姿态。相邻关键帧间隔最短 0.18s（≥0.05s），无弹推微段。
 * 【R1 时间轴单一化】update 归一 p 驱动，分段边界直接写 KEYFRAMES 的 t 值（K[i].t），
 *   全程无绝对秒。
 * 【R6 滞后表】LAG 按段内进度扣减（t_j = max(0, t − LAG[j])，所有插值段生效）：
 *   腰0 躯干0.004 颈/头0.006 肩0.008 上臂0.014 前臂0.020 腕0.026 腿0.010 小腿0.016 踝0.022。
 *
 * 关节数值如实对应各段 from/to（R2 逐字未动）；rootZ 无位移（isFixed 原地表演）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612292140';
import { legacyHitRemap, resolveLegacyActionProgress } from './legacy-hitstop.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612292140';

export const id = 'hover_threat';
const ACTION_META = getActionMeta(id);
const HIT = ACTION_META.hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const HITSTOP_SECONDS = Number.isFinite(Number(ACTION_META.hitstopSeconds)) ? Number(ACTION_META.hitstopSeconds) : 0.06;
export const category = 'combat';
export const duration = 2.20;     // 起势0.55 + 发展0.77 + 高潮0.12 + 余韵0.76（第75轮 A 阶段，43 §18.3）

export const isOneShot = true;
export const isFixed = true;     // 原地威慑表演，无 group 位移

// ── 姿态常量（R2：关节姿态数值一个不改，第68轮原五帧如实搬移，只动时间与曲线）──
// P_READY 原 t=0：起手中立（全零）
const P_READY = { waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 };
// P_WIND 原 t=0.20：举剑指目标蓄势（起势结束帧）
const P_WIND = { waist: -0.05, body: -0.10, neck: -0.05, head: -0.04, leftShoulder: 0.35, leftArm: 1.90, leftForearm: -0.90, leftWrist: 0.10, rightShoulder: -0.10, rightArm: -0.35, rightForearm: -0.70, rightWrist: -0.05, rightLeg: -0.10, leftLeg: -0.25, rightShin: 0.20, leftShin: 0.40, rightAnkle: -0.05, leftAnkle: -0.08 };
// P_THROW 原 t=0.38：掷出伸展（收势终帧：右臂前伸接住飞回的剑）
const P_THROW = { waist: 0.12, body: 0.15, neck: 0.08, head: 0.05, leftShoulder: -1.30, leftArm: -2.00, leftForearm: -0.30, leftWrist: 0.25, rightShoulder: -0.30, rightArm: -0.50, rightForearm: -0.90, rightWrist: -0.05, rightLeg: 0.35, leftLeg: -0.50, rightShin: 0.35, leftShin: 0.75, rightAnkle: -0.05, leftAnkle: -0.12 };
// P_WATCH 原 t=0.85：掷出跟随、目送悬停（最大 |Δ| 对前帧）
const P_WATCH = { waist: 0.14, body: 0.18, neck: 0.09, head: 0.05, leftShoulder: -1.10, leftArm: -1.70, leftForearm: -0.40, leftWrist: 0.20, rightShoulder: -0.28, rightArm: -0.45, rightForearm: -0.85, rightWrist: -0.05, rightLeg: 0.30, leftLeg: -0.60, rightShin: 0.50, leftShin: 1.00, rightAnkle: -0.10, leftAnkle: -0.15 };
// P_POINT 原 t=1.00：剑指威慑（右手持剑收于右腰侧、左前臂前伸剑指；最大 |Δ| 对后帧＝悬停保持姿态）
const P_POINT = { waist: 0.05, body: 0.04, neck: 0.03, head: 0.02, leftShoulder: -0.15, leftArm: 0.60, leftForearm: -1.90, leftWrist: -0.10, rightShoulder: -0.20, rightArm: 0.95, rightForearm: -0.10, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0.05, leftShin: 0.05, rightAnkle: 0, leftAnkle: 0 };

// P_HOVER 第76轮 B：悬停微变体（P_POINT 基础上缓沉+剑尖微颤，总变幅 0.60 rad，linear 慢速）
const P_HOVER = { waist: 0.05, body: 0.16, neck: 0.03, head: 0.24, leftShoulder: -0.15, leftArm: 0.92, leftForearm: -1.90, leftWrist: -0.38, rightShoulder: -0.20, rightArm: 0.95, rightForearm: -0.10, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0.05, leftShin: 0.05, rightAnkle: 0, leftAnkle: 0 }; // 第76轮 B：集中式微变（臂/腕/头/身四关节各 0.12~0.32 rad，振幅集中于发力关节才过感知阈；旧版摊到 18 关节不可感知）

// ── 时间轴单一化（R1）：t×8.0=秒；update 分段边界直接取本表 t 值，无绝对秒 ──
// 0~0.30 真静止｜0.30~1.33 起势蓄势｜1.33~2.96 发展目送｜2.96~3.14 高潮 snap 成威慑
// ｜3.14~6.74 悬停同值保持（§15.4）｜6.74~8.00 收势接剑
const KEYFRAMES = [
  { t: 0.0, ...P_READY },
  { t: 0.1, ...P_READY },   // R4 真静止帧（=0.30/8，与 t=0 完全同值）
  { t: 0.25, ...P_WIND },    // t1=1.33/8 起势结束：蓄势到位
  { t: 0.6, ...P_WATCH },     // t2=(1.33+1.63)/8 高潮段起点（最大 |Δ| 对前帧）
  { t: 0.6545, ...P_POINT },   // t3=t2+0.18/8 高潮段终点（hitAt×8=3.04s 落段内）
  { t: 0.9104, ...P_HOVER },   // 悬停收口帧（第76轮 B：同值保持改微变，原与 t3 同值定格 0.56s）
  { t: 1.0, ...P_THROW },      // 收势终帧：右臂前伸接剑
];

// 每段曲线（R5），与 KEYFRAMES 相邻对一一对应；null = 同值段直接赋值
//   [0,0.0375] 真静止 / [0.0375,0.1663] 起势 easeOutCubic / [0.1663,0.37] 发展 linear
//   / [0.37,0.3925] 高潮 punchIn / [0.3925,0.8425] 悬停同值 / [0.8425,1] 收势 settleOut
const SEG_CURVES = [null, 'easeOutCubic', 'linear', 'punchIn', 'linear', 'settleOut'];

// R6 关节滞后表（段内归一 t 的减量）：躯干近端先动、腕踝最后到位
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, leftShoulder: 0.008, rightShoulder: 0.008, leftArm: 0.014, rightArm: 0.014, leftForearm: 0.020, rightForearm: 0.020, leftWrist: 0.026, rightWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };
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
  // R5+R6：显式曲线 seg(ctx,a,b,t,curve) + 关节滞后（t_j = max(0, t − LAG[j])），所有插值段生效
  const drive = (j, a, b, t, curve) => {
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], Math.max(0, (t  - LAG[j]) / (1 - LAG[j])), curve);
  };
  const hold = (kf) => {
    for (const j of JOINTS) ctx[j + 'Pivot'].rotation.x = kf[j]; // 同值段直接赋值，不插值
  };

  if (pEff < K[1].t) {
    // 起势·真静止（R4 同值保持段：直接赋值不插值）
    hold(K[1]);
  } else if (pEff < K[2].t) {
    // 起势：举剑指目标蓄势，重心微后坐 —— easeOutCubic 抬到位停住（快照同曲线镜像）
    const t = (pEff - K[1].t) / (K[2].t - K[1].t);
    for (const j of JOINTS) drive(j, K[1], K[2], t, 'easeOutCubic');
  } else if (pEff < K[3].t) {
    // 发展：掷出姿态到位、转入目送跟随 —— 长蓄力段 linear 匀速（快照同曲线镜像）
    const t = (pEff - K[2].t) / (K[3].t - K[2].t);
    for (const j of JOINTS) drive(j, K[2], K[3], t, 'linear');
  } else if (pEff < K[4].t) {
    // 高潮：最大位移对 P_WATCH→P_POINT（剑指威慑，Σ|Δ|=10.20）压进 0.18s —— punchIn，
    // hitstop 冻结在段内 0.38 处（快照同曲线镜像）
    const t = (pEff - K[3].t) / (K[4].t - K[3].t);
    for (const j of JOINTS) drive(j, K[3], K[4], t, 'punchIn');
  } else if (pEff < K[5].t) {
    // 悬停（第76轮 B：定格改微变——剑悬威慑位，本体缓沉+剑尖微颤，linear 慢速）
    const t = (pEff - K[4].t) / (K[5].t - K[4].t);
    for (const j of JOINTS) drive(j, K[4], K[5], t, 'linear');
  } else {
    // 收势：右臂前伸接住飞回的剑（settleOut 顺势收住；快照同曲线镜像）
    const t = (pEff - K[5].t) / (K[6].t - K[5].t);
    for (const j of JOINTS) drive(j, K[5], K[6], t, 'settleOut');
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧（接剑姿态），不复位
  }
}
