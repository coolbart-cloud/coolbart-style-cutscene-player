/**
 * ground_skimmer — 贴地掠（第72轮·手感修整：时间轴单一化 + 高潮重排 + hitstop + LAG）
 *
 * 四段秒数：起势 2.39 / 发展(蓄力) 2.92 / 高潮 0.18 / 余韵 1.01，D=6.5（不许改）。
 * R1 时间轴单一化：KEYFRAMES[i].t = 累计秒 ÷ 6.5，update 分段边界直接写 KEYFRAMES[i].t，
 *   归一 p = actElapsed/actDuration 驱动，绝对秒写法清零。
 * R3 重排：相邻关键帧对中 Σ|Δ| 最大的一对（中立↔深蹲，Σ|Δ|≈11.6）放进高潮段——
 *   t2=(2.39+2.92)/6.5=0.8169、t3=t2+0.18/6.5=0.8446，hitAt=0.83（≈5.395s）落段内；
 *   其余按原顺序回填：起势结束帧 t1=2.39/6.5=0.3677（反手甩出姿态），
 *   余韵帧均匀分布 [t3,1]（0.9223 目送 / 1.0 拄剑收势），不贴着 t3 挤。
 * R4 起势真静止：最前插一个与 t=0 完全同值的关键帧，t=0.35/6.5≈0.0538（唯一新增）。
 * R5 曲线（update 与快照逐段一致）：起势 easeOutCubic / 发展(蓄力) linear /
 *   高潮 punchIn / 余韵 settleOut / 同值段直接赋值。
 * R6 LAG 滞后表（秒）：waist 0 / body 0.004 / neck·head 0.006 / 肩 0.008 / 上臂 0.014 /
 *   前臂 0.020 / 腕 0.026 / 腿 0.010 / 小腿 0.016 / 踝 0.022；t_j = max(0, t − LAG[j])，所有段生效。
 * R7 hitstop：HS=0.06s，pEff 在 (0.83, 0.83+0.06/6.5) 定格 0.83，全关节 pEff 驱动。
 * R9 快照镜像：getPoseSnapshot 结构不动，每段 ease 常量镜像 update 各段曲线。
 *   防弹推：相邻关键帧间隔全部 ≥0.05s（×duration）——本表最短段=高潮 0.18s。
 *
 * 关节数值一个未改（R2）；rootZ 无位移（isFixed 原地表演，深蹲/起身全部用腿部关节角度表达）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （脱手系·回流终止式 R1 回手，全程不写 resolve:'land'）。
 */
import { seg } from './_context.js?v=202612292140';
import { legacyHitRemap, resolveLegacyActionProgress } from './legacy-hitstop.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612292140';

export const id = 'ground_skimmer';
const ACTION_META = getActionMeta(id);
const HIT = ACTION_META.hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const HITSTOP_SECONDS = Number.isFinite(Number(ACTION_META.hitstopSeconds)) ? Number(ACTION_META.hitstopSeconds) : 0.06;
export const category = 'combat';
export const duration = 2.00;     // 起势0.50 + 发展0.70 + 高潮0.12 + 余韵0.68（第75轮 A 阶段，43 §18.3）

export const isOneShot = true;
export const isFixed = true;     // 原地表演，无世界位移

// 四段关键帧：t = 累计秒 ÷ 6.5（R1 单一化，与 update 分段边界同源）
// 0 / 0.0538(R4 真静止) / 0.3677 / 0.8169 / 0.8446 / 0.9223 / 1.00
// waist 为 rotation.y（腰拧带动反手甩出，快照用 {x,y,z} 对象形式），其余关节为 rotation.x
const KEYFRAMES = [
  // t=0.0000（0s）起手：中立持剑
  { t: 0.0, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // t=0.0538（0.35s）R4 起势真静止：与 t=0 完全同值（唯一允许新增的关键帧）
  { t: 0.1, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // t=0.3677（2.39s）起势末：反手由下向前甩出姿态（R3 其余帧按原顺序回填）
  { t: 0.25, waist: { x: 0, y: -0.70, z: 0 }, body: 0.22, neck: 0.08, head: 0.06,
    leftShoulder: -0.90, leftArm: -1.60, leftForearm: -0.15, leftWrist: 0.25,
    rightShoulder: -0.20, rightArm: -0.50, rightForearm: -0.80, rightWrist: 0,
    rightLeg: 0.70, leftLeg: 0.70, rightShin: 1.30, leftShin: 1.30, rightAnkle: -0.25, leftAnkle: -0.25 },
  // t=0.8169（5.31s）发展末=高潮起：中立持剑（R3 Σ|Δ| 最大对·前半）
  { t: 0.6, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // t=0.8446（5.49s）高潮末：深蹲沉身（R3 Σ|Δ| 最大对·后半；hitAt=0.83≈5.395s 落段内）
  { t: 0.66, waist: { x: 0, y: 0.9, z: 0 }, body: 0.10, neck: 0.05, head: 0.04,
    leftShoulder: -0.30, leftArm: -0.80, leftForearm: -1.30, leftWrist: -0.30,
    rightShoulder: 0.30, rightArm: 0.70, rightForearm: -0.50, rightWrist: 0,
    rightLeg: 1.00, leftLeg: 1.00, rightShin: 1.80, leftShin: 1.80, rightAnkle: -0.35, leftAnkle: -0.35 },
  // t=0.9223（5.99s）余韵：低位目送（余韵帧均匀分布 [t3,1]，不贴 t3）
  { t: 0.83, waist: { x: 0, y: -0.45, z: 0 }, body: 0.26, neck: 0.12, head: 0.10,
    leftShoulder: -0.70, leftArm: -1.30, leftForearm: -0.20, leftWrist: 0.20,
    rightShoulder: -0.15, rightArm: -0.40, rightForearm: -0.70, rightWrist: 0,
    rightLeg: 0.60, leftLeg: 0.60, rightShin: 1.15, leftShin: 1.15, rightAnkle: -0.20, leftAnkle: -0.20 },
  // t=1.0000（6.5s）余韵末：起身收剑——收势族=拄剑（右手拄剑于体前地面、右臂伸直向下、微屈膝）
  { t: 1.0, waist: { x: 0, y: -0.10, z: 0 }, body: 0.14, neck: 0.07, head: 0.04,
    leftShoulder: 0.10, leftArm: 0.30, leftForearm: -0.05, leftWrist: 0,
    rightShoulder: -0.08, rightArm: -0.18, rightForearm: -0.35, rightWrist: 0,
    rightLeg: 0.15, leftLeg: 0.15, rightShin: 0.35, leftShin: 0.35, rightAnkle: -0.08, leftAnkle: -0.08 },
];

// R5 段曲线（按 KEYFRAMES 相邻对索引）：快照与 update 共用这一张表（R9 镜像）。
// 第 0 段为 R4 真静止同值段 → 直接赋值，曲线名不参与插值。
const SEG_CURVES = ['linear', 'easeOutCubic', 'linear', 'punchIn', 'linear', 'linear'];

// R6 LAG 滞后表（秒）：t_j = max(0, t − LAG[j])，所有段生效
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

function lerpJoint(a, b, ease) {
  if (typeof a === 'number') return a + (b - a) * ease;
  return {
    x: (a.x ?? 0) + ((b.x ?? 0) - (a.x ?? 0)) * ease,
    y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ease,
    z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * ease,
  };
}

function jointEquals(a, b) {
  if (a === b) return true;
  if (typeof a === 'object' && typeof b === 'object') {
    return (a.x ?? 0) === (b.x ?? 0) && (a.y ?? 0) === (b.y ?? 0) && (a.z ?? 0) === (b.z ?? 0);
  }
  return false;
}

/**
 * 一段姿态驱动：from→to，curve=R5 段曲线（R5）。
 * 同值关节直接赋值（R5 同值段）；其余按 R6 滞后 t_j = max(0, t − LAG[j]) 走 seg。
 */
function applySeg(ctx, a, b, t, curve) {
  const put = (key, pivot, axis) => {
    const va = a[key], vb = b[key];
    const v = jointEquals(va, vb) ? vb : seg(ctx, va, vb, Math.max(0, (t  - LAG[key]) / (1 - LAG[key])), curve);
    pivot.rotation[axis] = typeof v === 'object' ? (v[axis] ?? 0) : v;
  };
  put('waist', ctx.waistPivot, 'y');
  put('body', ctx.bodyPivot, 'x');
  put('neck', ctx.neckPivot, 'x');
  put('head', ctx.headPivot, 'x');
  put('leftShoulder', ctx.leftShoulderPivot, 'x');
  put('rightShoulder', ctx.rightShoulderPivot, 'x');
  put('leftArm', ctx.leftArmPivot, 'x');
  put('rightArm', ctx.rightArmPivot, 'x');
  put('leftForearm', ctx.leftForearmPivot, 'x');
  put('rightForearm', ctx.rightForearmPivot, 'x');
  put('leftWrist', ctx.leftWristPivot, 'x');
  put('rightWrist', ctx.rightWristPivot, 'x');
  put('rightLeg', ctx.rightLegPivot, 'x');
  put('leftLeg', ctx.leftLegPivot, 'x');
  put('rightShin', ctx.rightShinPivot, 'x');
  put('leftShin', ctx.leftShinPivot, 'x');
  put('rightAnkle', ctx.rightAnklePivot, 'x');
  put('leftAnkle', ctx.leftAnklePivot, 'x');
}

/** 原始源片段快照（0~1）：不做旧 hitstop 重映射，供播放 map / frame-render 源采样调用。 */
export function sampleSourcePose(sourceProgress) {
  const p = Math.max(0, Math.min(1, sourceProgress));
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        // L61·第79轮：与 update 同式（seg + R6 逐关节滞后）；同值关节取 b（applySeg 同分支）
        out[k] = jointEquals(a[k], b[k]) ? b[k]
          : seg(null, a[k], b[k], Math.max(0, (localT - LAG[k]) / (1 - LAG[k])), SEG_CURVES[i]);
      }
      // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
    }
  }
  // p>=1：返回终帧（收势族），不返回 null
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't') continue;
    out[k] = typeof last[k] === 'number' ? last[k] : { x: last[k].x ?? 0, y: last[k].y ?? 0, z: last[k].z ?? 0 };
  }
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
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

  // R1：分段边界直接写 KEYFRAMES[i].t（=累计秒÷6.5），与关键帧表单一同源
  if (pEff < KEYFRAMES[1].t) {
    // 起势·真静止（R4，0~0.35s）：与 t=0 完全同值 → 直接赋值（R5 同值段）
    applySeg(ctx, KEYFRAMES[0], KEYFRAMES[1], 0, SEG_CURVES[0]);
  } else if (pEff < KEYFRAMES[2].t) {
    // 起势（0.35~2.39s）：中立→反手甩出姿态，easeOutCubic
    applySeg(ctx, KEYFRAMES[1], KEYFRAMES[2], (pEff - KEYFRAMES[1].t) / (KEYFRAMES[2].t - KEYFRAMES[1].t), SEG_CURVES[1]);
  } else if (pEff < KEYFRAMES[3].t) {
    // 发展/蓄力（2.39~5.31s）：甩出姿态→中立回引（蓄力），linear
    applySeg(ctx, KEYFRAMES[2], KEYFRAMES[3], (pEff - KEYFRAMES[2].t) / (KEYFRAMES[3].t - KEYFRAMES[2].t), SEG_CURVES[2]);
  } else if (pEff < KEYFRAMES[4].t) {
    // 高潮（5.31~5.49s，hitAt=0.83 落段内 + hitstop 定格）：中立→深蹲沉身，punchIn
    applySeg(ctx, KEYFRAMES[3], KEYFRAMES[4], (pEff - KEYFRAMES[3].t) / (KEYFRAMES[4].t - KEYFRAMES[3].t), SEG_CURVES[3]);
  } else if (pEff < KEYFRAMES[5].t) {
    // 余韵前半（5.49~5.99s）：深蹲→低位目送，settleOut
    applySeg(ctx, KEYFRAMES[4], KEYFRAMES[5], (pEff - KEYFRAMES[4].t) / (KEYFRAMES[5].t - KEYFRAMES[4].t), SEG_CURVES[4]);
  } else {
    // 余韵后半（5.99~6.5s）：目送→拄剑收势，settleOut（终帧保留，不 _resetPose）
    const t = Math.min(1, (pEff - KEYFRAMES[5].t) / (1 - KEYFRAMES[5].t));
    applySeg(ctx, KEYFRAMES[5], KEYFRAMES[6], t, SEG_CURVES[5]);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧（收势族=拄剑），不调 ctx._resetPose()
  }
}
