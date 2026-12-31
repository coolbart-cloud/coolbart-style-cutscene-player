/**
 * pin_press — 扣压（第72轮·手感重排）
 * 左手助按剑身，把来袭压死在身前：起势前 0.30s 真静止，随后右手持剑迎向来袭、
 * 左手抬起预备（0~1.57s）→ 发展两刃相搭、左手也按上剑身双臂合力蓄力（1.57~3.49s，
 * linear 匀速）→ 高潮双臂同步下压、重心沉降压死接触（3.49~3.67s，固定 0.18s 窄段，
 * punchIn 末端最快）→ 余韵保持压制片刻、左手放开收剑（3.67~5.5s，settleOut 缓收）。
 *
 * 【第72轮手感纪律】
 *  R1 时间轴单一化：update 分段边界一律引用 KEYFRAMES[i].t（归一 p 驱动），
 *     文件里不存在第二份绝对秒时间轴（pEff 式里的 0.65 是注册表 hitAt 的镜像，非分段）。
 *  R2 关节姿态数值只活在 KEYFRAMES 一处，update 全部经 seg(ctx, K[i].k, K[j].k, …) 引用；
 *     duration / id / 导出结构不动。
 *  R3 重排：相邻关键帧对放进高潮段（固定 0.18s：t2=(1.57+1.92)/5.5=0.6345、
 *     t3=t2+0.18/5.5=0.6673，hitAt×D=3.575s 落段内），其余按原顺序填起势与余韵
 *     （起势结束帧 t1=1.57/5.5=0.2855；余韵帧落 [t3,1]）。
 *  R4 起势真静止：最前插一个与 t=0 完全同值的关键帧（t=0.30/5.5≈0.0545，唯一新增）。
 *  R5 曲线：seg(ctx,a,b,t,curve) 显式曲线 —— 起势 easeOutCubic / 蓄力 linear /
 *     高潮 punchIn / 余韵 settleOut；同值段直接赋值。
 *  R6 LAG 滞后：t_j = max(0, (t − LAG[j]) / (1 − LAG[j]))，所有插值段生效。
 *  R7 hitstop：命中后 0.10s 时间冻结（pEff 时间重映射），全关节 pEff 驱动。
 *  R9 快照镜像：getPoseSnapshot 结构不动，各段 ease 常量与 update 曲线一一对应；
 *     禁止弹推 —— 相邻关键帧间隔 ≥ 0.05s（×duration），本表最短 0.18s。
 *
 * rootZ 无位移（isFixed 原地表演，垫步/撤步/滚地全部用腿部关节角度表达）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612292140';
import { legacyHitRemap, resolveLegacyActionProgress } from './legacy-hitstop.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'pin_press';
const ACTION_META = getActionMeta(id);
const HIT = ACTION_META.hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const HITSTOP_SECONDS = Number.isFinite(Number(ACTION_META.hitstopSeconds)) ? Number(ACTION_META.hitstopSeconds) : 0.10;
export const category = 'combat';
export const duration = 1.60;     // 起势0.40 + 发展0.56 + 高潮0.16 + 余韵0.48（第75轮 A 阶段，43 §18.3）

export const isOneShot = true;
export const isFixed = true;     // 原地扣压，无 group 位移

// 六帧关键帧：t = 累计秒 ÷ 5.5（0 / 0.30 / 1.57 / 3.49 / 3.67 / 5.50）
// K0 与 K1 完全同值（R4 起势真静止）；相邻间隔全部 ≥ 0.05s×duration（最短 0.18s），禁弹推。
// 终帧 = 收势族·半蹲持剑：双膝屈半蹲、右手持剑横于胸前、微前倾
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.1, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.25, waist: 0.104, body: 0.078, neck: -0.104, head: -0.065, leftShoulder: -0.520, leftArm: -1.040, leftForearm: -0.650, leftWrist: 0, rightShoulder: -0.260, rightArm: -0.390, rightForearm: -0.780, rightWrist: 0, rightLeg: 0.195, leftLeg: -0.130, rightShin: 0.260, leftShin: 0.195, rightAnkle: -0.104, leftAnkle: -0.065 },
  { t: 0.6, waist: 0.177, body: 0.159, neck: -0.021, head: -0.019, leftShoulder: -0.884, leftArm: -1.248, leftForearm: -0.975, leftWrist: 0.260, rightShoulder: -0.962, rightArm: -1.833, rightForearm: -1.326, rightWrist: 0.260, rightLeg: 0.267, leftLeg: 0.429, rightShin: 0.312, leftShin: 0.267, rightAnkle: -0.125, leftAnkle: -0.123 },
  { t: 0.7, waist: 0.18, body: 0.14, neck: 0.05, head: 0.06, leftShoulder: -0.8, leftArm: -1.3, leftForearm: -0.4, leftWrist: 0.2, rightShoulder: -0.7, rightArm: -1.2, rightForearm: -0.5, rightWrist: 0.2, rightLeg: 0.55, leftLeg: 0.5, rightShin: 0.9, leftShin: 0.85, rightAnkle: -0.25, leftAnkle: -0.22 },
  { t: 1.0, waist: 0.12, body: 0.10, neck: 0.03, head: 0.05, leftShoulder: -0.5, leftArm: -0.9, leftForearm: -1.2, leftWrist: 0.2, rightShoulder: 0, rightArm: -0.2, rightForearm: -0.5, rightWrist: 0, rightLeg: 0.7, leftLeg: 0.7, rightShin: 1.2, leftShin: 1.2, rightAnkle: -0.35, leftAnkle: -0.35 },
];

// R6 LAG 滞后表（归一）：躯干即时、末端最滞后，做出力量传导的次序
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
const lagT = (t, j) => Math.max(0, (t - LAG[j]) / (1 - LAG[j]));

// R9 快照镜像：各段 ease 常量与 update 各段曲线一一对应（0→1 同值段曲线无所谓，取 linear）
const SEG_EASE = ['linear', 'easeOutCubic', 'linear', 'easeInSine', 'linear'];

/** 原始源片段快照（0~1）：不做旧 hitstop 重映射，供播放 map / 三格取帧调用。 */
export function sampleSourcePose(sourceProgress) {
  const p = Math.max(0, Math.min(1, sourceProgress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        // L61·第79轮：与 update 同式。段0 真静止：update 在 pEff≤T0 钳 K[1]（=本段 b）；其余 seg + R6 滞后
        out[k] = i === 0 ? b[k]
          : seg(null, a[k], b[k], Math.max(0, (localT - LAG[k]) / (1 - LAG[k])), SEG_EASE[i]);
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
  const T0 = K[1].t, T1 = K[2].t, T2 = K[3].t, T3 = K[4].t;

  if (pEff < T1) {
    // 起势：pEff ≤ T0 时 t≤0、各关节钳在 K0 同值（R4 真静止 0.30s）；
    // 随后 easeOutCubic 迎向来袭，手腕同值直接赋值
    const t = (pEff - T0) / (T1 - T0);
    ctx.waistPivot.rotation.x = seg(ctx, K[1].waist, K[2].waist, lagT(t, 'waist'), 'easeOutCubic');
    ctx.bodyPivot.rotation.x = seg(ctx, K[1].body, K[2].body, lagT(t, 'body'), 'easeOutCubic');
    ctx.neckPivot.rotation.x = seg(ctx, K[1].neck, K[2].neck, lagT(t, 'neck'), 'easeOutCubic');
    ctx.headPivot.rotation.x = seg(ctx, K[1].head, K[2].head, lagT(t, 'head'), 'easeOutCubic');
    ctx.leftShoulderPivot.rotation.x = seg(ctx, K[1].leftShoulder, K[2].leftShoulder, lagT(t, 'leftShoulder'), 'easeOutCubic');
    ctx.leftArmPivot.rotation.x = seg(ctx, K[1].leftArm, K[2].leftArm, lagT(t, 'leftArm'), 'easeOutCubic');
    ctx.leftForearmPivot.rotation.x = seg(ctx, K[1].leftForearm, K[2].leftForearm, lagT(t, 'leftForearm'), 'easeOutCubic');
    ctx.leftWristPivot.rotation.x = K[1].leftWrist;   // 同值段直接赋值
    ctx.rightShoulderPivot.rotation.x = seg(ctx, K[1].rightShoulder, K[2].rightShoulder, lagT(t, 'rightShoulder'), 'easeOutCubic');
    ctx.rightArmPivot.rotation.x = seg(ctx, K[1].rightArm, K[2].rightArm, lagT(t, 'rightArm'), 'easeOutCubic');
    ctx.rightForearmPivot.rotation.x = seg(ctx, K[1].rightForearm, K[2].rightForearm, lagT(t, 'rightForearm'), 'easeOutCubic');
    ctx.rightWristPivot.rotation.x = K[1].rightWrist;     // 同值段直接赋值
    ctx.rightLegPivot.rotation.x = seg(ctx, K[1].rightLeg, K[2].rightLeg, lagT(t, 'rightLeg'), 'easeOutCubic');
    ctx.leftLegPivot.rotation.x = seg(ctx, K[1].leftLeg, K[2].leftLeg, lagT(t, 'leftLeg'), 'easeOutCubic');
    ctx.rightShinPivot.rotation.x = seg(ctx, K[1].rightShin, K[2].rightShin, lagT(t, 'rightShin'), 'easeOutCubic');
    ctx.leftShinPivot.rotation.x = seg(ctx, K[1].leftShin, K[2].leftShin, lagT(t, 'leftShin'), 'easeOutCubic');
    ctx.rightAnklePivot.rotation.x = seg(ctx, K[1].rightAnkle, K[2].rightAnkle, lagT(t, 'rightAnkle'), 'easeOutCubic');
    ctx.leftAnklePivot.rotation.x = seg(ctx, K[1].leftAnkle, K[2].leftAnkle, lagT(t, 'leftAnkle'), 'easeOutCubic');
  } else if (pEff < T2) {
    // 发展/蓄力：两刃相搭，左手也按上剑身（rightArm 前伸扣压，双臂合力，linear 匀速蓄力）
    const t = (pEff - T1) / (T2 - T1);
    ctx.waistPivot.rotation.x = seg(ctx, K[2].waist, K[3].waist, lagT(t, 'waist'), 'linear');
    ctx.bodyPivot.rotation.x = seg(ctx, K[2].body, K[3].body, lagT(t, 'body'), 'linear');
    ctx.neckPivot.rotation.x = seg(ctx, K[2].neck, K[3].neck, lagT(t, 'neck'), 'linear');
    ctx.headPivot.rotation.x = seg(ctx, K[2].head, K[3].head, lagT(t, 'head'), 'linear');
    ctx.leftShoulderPivot.rotation.x = seg(ctx, K[2].leftShoulder, K[3].leftShoulder, lagT(t, 'leftShoulder'), 'linear');
    ctx.leftArmPivot.rotation.x = seg(ctx, K[2].leftArm, K[3].leftArm, lagT(t, 'leftArm'), 'linear');
    ctx.leftForearmPivot.rotation.x = seg(ctx, K[2].leftForearm, K[3].leftForearm, lagT(t, 'leftForearm'), 'linear');
    ctx.leftWristPivot.rotation.x = seg(ctx, K[2].leftWrist, K[3].leftWrist, lagT(t, 'leftWrist'), 'linear');
    ctx.rightShoulderPivot.rotation.x = seg(ctx, K[2].rightShoulder, K[3].rightShoulder, lagT(t, 'rightShoulder'), 'linear');
    ctx.rightArmPivot.rotation.x = seg(ctx, K[2].rightArm, K[3].rightArm, lagT(t, 'rightArm'), 'linear');
    ctx.rightForearmPivot.rotation.x = seg(ctx, K[2].rightForearm, K[3].rightForearm, lagT(t, 'rightForearm'), 'linear');
    ctx.rightWristPivot.rotation.x = seg(ctx, K[2].rightWrist, K[3].rightWrist, lagT(t, 'rightWrist'), 'linear');
    ctx.rightLegPivot.rotation.x = seg(ctx, K[2].rightLeg, K[3].rightLeg, lagT(t, 'rightLeg'), 'linear');
    ctx.leftLegPivot.rotation.x = seg(ctx, K[2].leftLeg, K[3].leftLeg, lagT(t, 'leftLeg'), 'linear');
    ctx.rightShinPivot.rotation.x = seg(ctx, K[2].rightShin, K[3].rightShin, lagT(t, 'rightShin'), 'linear');
    ctx.leftShinPivot.rotation.x = seg(ctx, K[2].leftShin, K[3].leftShin, lagT(t, 'leftShin'), 'linear');
    ctx.rightAnklePivot.rotation.x = seg(ctx, K[2].rightAnkle, K[3].rightAnkle, lagT(t, 'rightAnkle'), 'linear');
    ctx.leftAnklePivot.rotation.x = seg(ctx, K[2].leftAnkle, K[3].leftAnkle, lagT(t, 'leftAnkle'), 'linear');
  } else if (pEff < T3) {
    // 高潮：向下压死来袭（双臂同步下压、重心沉降，punchIn 末端最快；hitstop 冻结点 pEff=0.65 落在本段）
    const t = (pEff - T2) / (T3 - T2);
    ctx.waistPivot.rotation.x = seg(ctx, K[3].waist, K[4].waist, lagT(t, 'waist'), 'easeInSine');
    ctx.bodyPivot.rotation.x = seg(ctx, K[3].body, K[4].body, lagT(t, 'body'), 'easeInSine');
    ctx.neckPivot.rotation.x = seg(ctx, K[3].neck, K[4].neck, lagT(t, 'neck'), 'easeInSine');
    ctx.headPivot.rotation.x = seg(ctx, K[3].head, K[4].head, lagT(t, 'head'), 'easeInSine');
    ctx.leftShoulderPivot.rotation.x = seg(ctx, K[3].leftShoulder, K[4].leftShoulder, lagT(t, 'leftShoulder'), 'easeInSine');
    ctx.leftArmPivot.rotation.x = seg(ctx, K[3].leftArm, K[4].leftArm, lagT(t, 'leftArm'), 'easeInSine');
    ctx.leftForearmPivot.rotation.x = seg(ctx, K[3].leftForearm, K[4].leftForearm, lagT(t, 'leftForearm'), 'easeInSine');
    ctx.leftWristPivot.rotation.x = seg(ctx, K[3].leftWrist, K[4].leftWrist, lagT(t, 'leftWrist'), 'easeInSine');
    ctx.rightShoulderPivot.rotation.x = seg(ctx, K[3].rightShoulder, K[4].rightShoulder, lagT(t, 'rightShoulder'), 'easeInSine');
    ctx.rightArmPivot.rotation.x = seg(ctx, K[3].rightArm, K[4].rightArm, lagT(t, 'rightArm'), 'easeInSine');
    ctx.rightForearmPivot.rotation.x = seg(ctx, K[3].rightForearm, K[4].rightForearm, lagT(t, 'rightForearm'), 'easeInSine');
    ctx.rightWristPivot.rotation.x = seg(ctx, K[3].rightWrist, K[4].rightWrist, lagT(t, 'rightWrist'), 'easeInSine');
    ctx.rightLegPivot.rotation.x = seg(ctx, K[3].rightLeg, K[4].rightLeg, lagT(t, 'rightLeg'), 'easeInSine');
    ctx.leftLegPivot.rotation.x = seg(ctx, K[3].leftLeg, K[4].leftLeg, lagT(t, 'leftLeg'), 'easeInSine');
    ctx.rightShinPivot.rotation.x = seg(ctx, K[3].rightShin, K[4].rightShin, lagT(t, 'rightShin'), 'easeInSine');
    ctx.leftShinPivot.rotation.x = seg(ctx, K[3].leftShin, K[4].leftShin, lagT(t, 'leftShin'), 'easeInSine');
    ctx.rightAnklePivot.rotation.x = seg(ctx, K[3].rightAnkle, K[4].rightAnkle, lagT(t, 'rightAnkle'), 'easeInSine');
    ctx.leftAnklePivot.rotation.x = seg(ctx, K[3].leftAnkle, K[4].leftAnkle, lagT(t, 'leftAnkle'), 'easeInSine');
  } else {
    // 余韵：保持压制片刻，左手放开收剑 → 半蹲持剑（settleOut 缓收；leftWrist/rightForearm 同值直接赋值）
    const t = (pEff - T3) / (1 - T3);
    ctx.waistPivot.rotation.x = seg(ctx, K[4].waist, K[5].waist, lagT(t, 'waist'), 'linear');
    ctx.bodyPivot.rotation.x = seg(ctx, K[4].body, K[5].body, lagT(t, 'body'), 'linear');
    ctx.neckPivot.rotation.x = seg(ctx, K[4].neck, K[5].neck, lagT(t, 'neck'), 'linear');
    ctx.headPivot.rotation.x = seg(ctx, K[4].head, K[5].head, lagT(t, 'head'), 'linear');
    ctx.leftShoulderPivot.rotation.x = seg(ctx, K[4].leftShoulder, K[5].leftShoulder, lagT(t, 'leftShoulder'), 'linear');
    ctx.leftArmPivot.rotation.x = seg(ctx, K[4].leftArm, K[5].leftArm, lagT(t, 'leftArm'), 'linear');
    ctx.leftForearmPivot.rotation.x = seg(ctx, K[4].leftForearm, K[5].leftForearm, lagT(t, 'leftForearm'), 'linear');
    ctx.leftWristPivot.rotation.x = K[4].leftWrist;   // 同值段直接赋值
    ctx.rightShoulderPivot.rotation.x = seg(ctx, K[4].rightShoulder, K[5].rightShoulder, lagT(t, 'rightShoulder'), 'linear');
    ctx.rightArmPivot.rotation.x = seg(ctx, K[4].rightArm, K[5].rightArm, lagT(t, 'rightArm'), 'linear');
    ctx.rightForearmPivot.rotation.x = K[4].rightForearm; // 同值段直接赋值
    ctx.rightWristPivot.rotation.x = seg(ctx, K[4].rightWrist, K[5].rightWrist, lagT(t, 'rightWrist'), 'linear');
    ctx.rightLegPivot.rotation.x = seg(ctx, K[4].rightLeg, K[5].rightLeg, lagT(t, 'rightLeg'), 'linear');
    ctx.leftLegPivot.rotation.x = seg(ctx, K[4].leftLeg, K[5].leftLeg, lagT(t, 'leftLeg'), 'linear');
    ctx.rightShinPivot.rotation.x = seg(ctx, K[4].rightShin, K[5].rightShin, lagT(t, 'rightShin'), 'linear');
    ctx.leftShinPivot.rotation.x = seg(ctx, K[4].leftShin, K[5].leftShin, lagT(t, 'leftShin'), 'linear');
    ctx.rightAnklePivot.rotation.x = seg(ctx, K[4].rightAnkle, K[5].rightAnkle, lagT(t, 'rightAnkle'), 'linear');
    ctx.leftAnklePivot.rotation.x = seg(ctx, K[4].leftAnkle, K[5].leftAnkle, lagT(t, 'leftAnkle'), 'linear');
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持终帧收势，不调 ctx._resetPose()
  }
}
