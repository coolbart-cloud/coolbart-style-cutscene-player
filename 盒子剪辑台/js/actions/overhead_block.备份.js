/**
 * overhead_block — 头顶横架格挡（第72轮·手感修订：时间轴重排 + 曲线/滞后/hitstop）
 * 正面硬架：起手架定(0~0.30s)→双手握剑收胸蓄势(0.30~1.22s)→双臂上举剑横架头顶
 * (1.22~2.72s)→来袭武器撞剑、全身猛然沉架收势(2.72~2.90s)→缓缓定回横架(2.90~5.0s)。
 * 双脚钉地正面架，stance=defense；来袭武器轨道由 ACTIONS 表 propScript 展开的 prop_*
 * 事件驱动（本体自持剑双武器模式），不是本模块的事。
 *
 * 本轮纪律落点：
 *  R1 时间轴单一化：唯一事实源是 KEYFRAMES[i].t（×duration 即秒），update 用归一 p
 *     （p = actElapsed / actDuration）驱动、分支边界直接写 KEYFRAMES[i].t，无绝对秒。
 *  R2 关节姿态数值一个不改；duration/id/导出结构不变。
 *  R3 重排：相邻关键帧对里各关节 |Δ| 总和最大的一对（架势→收势，Σ|Δ|=8.80）放进固定
 *     0.18s 高潮段（t=0.544~0.58，hitAt×D=2.80s 落段内）；其余帧按原顺序填起势与余韵。
 *  R4 起势真静止：t=0 与 t=0.06 两帧完全同值（唯一允许新增的帧），起手 0.30s 纯静止。
 *  R5 曲线：起势 easeOutCubic｜发展 linear 蓄力｜高潮 punchIn｜余韵 settleOut；
 *     同值段直接赋值，插值全部经 seg(ctx,a,b,t,curve) 显式曲线。
 *  R6 LAG 滞后表：t_j = max(0, (t−LAG[j])/(1−LAG[j]))，核心先动、末梢跟进，
 *     段边界严格连续（t_j=1 恰在段尾），所有插值段生效。
 *  R7 hitstop：守方 0.10s（攻短守长，MUGEN p1<p2 口径），p∈(0.56, 0.56+0.10/5) 冻结在
 *     0.56，全关节 pEff 驱动。
 *  R9 快照镜像：getPoseSnapshot 与 update 同曲线、同滞后，逐位同源（去掉 smoothstep
 *     边界零速带的「lerp 偶然减速」）；相邻关键帧间隔最短 0.18s（≥0.05s×duration），
 *     无弹推微段。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'overhead_block';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）        // 与文件名一致
export const category = 'combat';
export const duration = 1.20;     // 起势0.30 + 发展0.42 + 高潮0.16 + 余韵0.32（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;               // 原地硬架，无 group 位移

// 六帧五段（t 为归一进度，×5.0 即秒）：
//   0~0.06 起势真静止（R4，与首帧完全同值）｜0.06~0.244 收胸蓄势(easeOutCubic)
//   0.244~0.544 上举横架(linear 蓄力)｜0.544~0.58 猛然沉架收势(punchIn，0.18s 高潮)
//   0.58~1.00 匀速定回横架(第82轮C settleOut→linear，余韵帧落在段尾不贴 t3)
// 帧排列依据 R3：最大 |Δ| 对（架势→收势）占高潮段，其余按原顺序填起势与余韵。
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: 0, body: 0.08, neck: 0, head: 0.04, leftShoulder: 0.35, leftArm: 0.65, leftForearm: -1.45, leftWrist: -0.25, rightShoulder: 0.35, rightArm: 0.60, rightForearm: -1.35, rightWrist: -0.15, rightLeg: 0.28, leftLeg: 0.28, rightShin: 0.55, leftShin: 0.55, rightAnkle: -0.18, leftAnkle: -0.18 },
  { t: 0.6, waist: 0, body: -0.02, neck: -0.08, head: -0.10, leftShoulder: 1.05, leftArm: 2.65, leftForearm: -0.35, leftWrist: -0.40, rightShoulder: 1.05, rightArm: 2.55, rightForearm: -0.45, rightWrist: -0.35, rightLeg: 0.55, leftLeg: 0.55, rightShin: 1.00, leftShin: 1.00, rightAnkle: -0.35, leftAnkle: -0.35 },
  { t: 0.7333, waist: 0, body: 0.10, neck: 0.04, head: 0.06, leftShoulder: 0.30, leftArm: 0.70, leftForearm: -1.50, leftWrist: -0.20, rightShoulder: 0.12, rightArm: 0.18, rightForearm: -0.35, rightWrist: 0, rightLeg: 0.45, leftLeg: 0.45, rightShin: 0.85, leftShin: 0.85, rightAnkle: -0.30, leftAnkle: -0.30 },
  { t: 1.0, waist: 0, body: -0.06, neck: -0.10, head: -0.12, leftShoulder: 0.85, leftArm: 2.40, leftForearm: -0.45, leftWrist: -0.35, rightShoulder: 0.85, rightArm: 2.30, rightForearm: -0.55, rightWrist: -0.30, rightLeg: 0.32, leftLeg: 0.32, rightShin: 0.62, leftShin: 0.62, rightAnkle: -0.20, leftAnkle: -0.20 },
];

// 各段曲线表（与 KEYFRAMES 相邻对一一对应，R5；段 0 为同值直赋段，曲线名不参与生效）
const SEG_CURVES = ['linear', 'easeOutCubic', 'linear', 'punchIn', 'linear'];

// R6 LAG 滞后表：核心先动、末梢跟进；t_j = max(0, (t−LAG[j])/(1−LAG[j]))，段边界严格连续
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

// 18 关节（快照键 = 关节名，update 写 ctx.<名>Pivot.rotation.x）
const JOINTS = [
  'waist', 'body', 'neck', 'head',
  'leftShoulder', 'leftArm', 'leftForearm', 'leftWrist',
  'rightShoulder', 'rightArm', 'rightForearm', 'rightWrist',
  'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  R9：段曲线与 LAG 滞后逐位镜像 update（seg 不读 ctx，快照复用同一实现）。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of JOINTS) {
        const tj = Math.max(0, (localT - LAG[k]) / (1 - LAG[k]));   // R6 滞后归一
        out[k] = seg(null, a[k], b[k], tj, SEG_CURVES[i]);
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of JOINTS) {
    out[k] = last[k];
  }
  return out;
}

/** 同值段直接赋值（R5）：起势真静止专用 */
function holdPose(ctx, k) {
  for (const j of JOINTS) {
    ctx[j + 'Pivot'].rotation.x = k[j];
  }
}

/** 段插值（R5/R6）：曲线由调用点显式给，关节滞后在调用侧归一计算后经 seg 落值 */
function applySegment(ctx, from, to, t, curve) {
  const c = Math.max(0, Math.min(1, t));
  for (const j of JOINTS) {
    const tj = Math.max(0, (c - LAG[j]) / (1 - LAG[j]));
    ctx[j + 'Pivot'].rotation.x = seg(ctx, from[j], to[j], tj, curve);
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  const p = ctx.actElapsed / ctx.actDuration;

  // R7 守方 hitstop（攻短守长，MUGEN p1<p2 口径）：命中瞬间起冻结 0.10s，全关节 pEff 驱动
  const HITSTOP = 0.10;
  const pEff = _hitRemap(p);

  if (pEff < KEYFRAMES[1].t) {
    // 起势·真静止(0~0.30s)：起手架定（同值段直接赋值）
    holdPose(ctx, KEYFRAMES[0]);
  } else if (pEff < KEYFRAMES[2].t) {
    // 起势(0.30~1.22s)：双手握剑收于胸前蓄势，双腿微屈
    applySegment(ctx, KEYFRAMES[1], KEYFRAMES[2], (pEff - KEYFRAMES[1].t) / (KEYFRAMES[2].t - KEYFRAMES[1].t), 'easeOutCubic');
  } else if (pEff < KEYFRAMES[3].t) {
    // 发展(1.22~2.72s)：双臂上举把剑横架头顶（leftArm/rightArm 同举，剑横置；linear 蓄力）
    applySegment(ctx, KEYFRAMES[2], KEYFRAMES[3], (pEff - KEYFRAMES[2].t) / (KEYFRAMES[3].t - KEYFRAMES[2].t), 'linear');
  } else if (pEff < KEYFRAMES[4].t) {
    // 高潮(2.72~2.90s)：来袭武器撞上横架的剑，全身猛然沉架收势（0.18s punchIn，hitAt=0.56 落段内）
    applySegment(ctx, KEYFRAMES[3], KEYFRAMES[4], (pEff - KEYFRAMES[3].t) / (KEYFRAMES[4].t - KEYFRAMES[3].t), 'punchIn');
  } else {
    // 余韵：架势匀速定回横架（第82轮C settleOut→linear，秒数为重排前旧注）
    applySegment(ctx, KEYFRAMES[4], KEYFRAMES[5], (pEff - KEYFRAMES[4].t) / (1 - KEYFRAMES[4].t), 'linear'); // 第82轮C settleOut→linear 尾停滞压除
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（收势要留住），不调 ctx._resetPose()
  }
}
