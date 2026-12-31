/**
 * combo — 连击宏动作（Wave4B · D11 复合 · 战斗 · 一次性）
 * 一个时间轴内串联三段攻击：右直拳（0~0.33）→ 上勾拳（0.33~0.66）→ 踢腿（0.66~1.0）。
 * 用 KEYFRAMES 表表达三段姿态串联，每段 punchIn 爆发。
 * category='combat'。非武器（空手连击）。
 */
import { seg } from './_context.js?v=202612292140';
import { resolveLegacyActionProgress } from './legacy-hitstop.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';

export const id = 'combo';
export const category = 'combat';
export const duration = 4.0;
export const isOneShot = true;
export const isFixed = true;

const ACTION_META = getActionMeta(id) || {};
const HIT = ACTION_META.hitAt || 0.5;
export const HITSTOP_SECONDS = Number.isFinite(Number(ACTION_META.hitstopSeconds)) ? Number(ACTION_META.hitstopSeconds) : 0;

// 三段关键帧：中立→直拳峰值→收→上勾峰值→收→踢腿峰值→收
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 第一段：右直拳（0~0.33）——对照 attacking：出拳臂前伸=负、肩前送=负
  { t: 0.17, waist: 0.12, body: 0.18, neck: 0.05, head: 0.03, rightShoulder: -0.20, leftShoulder: -0.45, rightArm: -0.3, leftArm: -1.3, rightForearm: -0.5, leftForearm: 0.3, rightWrist: 0, leftWrist: 0, rightLeg: 0.15, leftLeg: 0.20, rightShin: 0.25, leftShin: 0.30, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 0.33, waist: -0.15, body: -0.10, neck: 0, head: 0, rightShoulder: 0.30, leftShoulder: 0.55, rightArm: 0.1, leftArm: 0.6, rightForearm: -0.3, leftForearm: -1.2, rightWrist: 0, leftWrist: 0, rightLeg: 0.35, leftLeg: 0.35, rightShin: 0.45, leftShin: 0.45, rightAnkle: 0.05, leftAnkle: 0.05 },
  // 第二段：上勾拳（0.33~0.66）——对照 uppercutting：下蹲蓄力→臂向前上勾=负、肩猛前上送
  { t: 0.5, waist: 0.10, body: 0.12, neck: 0.10, head: 0.06, rightShoulder: -0.30, leftShoulder: -1.0, rightArm: -0.2, leftArm: -0.5, rightForearm: -0.4, leftForearm: -0.3, rightWrist: 0, leftWrist: -0.1, rightLeg: 0.10, leftLeg: 0.10, rightShin: 0.20, leftShin: 0.20, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 0.66, waist: 0.05, body: 0.05, neck: 0.02, head: 0, rightShoulder: 0.05, leftShoulder: 0.15, rightArm: 0.1, leftArm: 0.3, rightForearm: -0.1, leftForearm: -0.6, rightWrist: 0, leftWrist: 0, rightLeg: 0.10, leftLeg: 0.10, rightShin: 0.15, leftShin: 0.15, rightAnkle: 0.05, leftAnkle: 0.05 },
  // 第三段：右腿踢（0.66~1.0）——对照 kicking：前踢=leftLeg 负、小腿前弹、身体后仰平衡
  { t: 0.83, waist: -0.05, body: -0.15, neck: 0, head: 0, rightShoulder: -0.20, leftShoulder: 0.30, rightArm: -0.3, leftArm: 0.4, rightForearm: -0.4, leftForearm: -0.3, rightWrist: 0, leftWrist: 0, rightLeg: 0.15, leftLeg: -1.3, rightShin: 0.10, leftShin: -0.2, rightAnkle: 0.05, leftAnkle: 0.10 },
  { t: 1.0, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
];

const SEG_CURVES = ['punchIn', 'easeOutCubic', 'punchIn', 'easeOutCubic', 'punchIn', 'easeOutCubic'];

const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, rightShoulder: 0.008, leftShoulder: 0.008, rightArm: 0.014, leftArm: 0.014, rightForearm: 0.020, leftForearm: 0.020, rightWrist: 0.026, leftWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };

const lagT = (t, lag) => Math.max(0, (t - lag) / (1 - lag));

function segmentAt(p) {
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (p >= KEYFRAMES[i].t && p <= KEYFRAMES[i + 1].t) return i;
  }
  return -1;
}

/** 原始源片段快照（0~1）。combo 为多段连击，没有单一 hitstop 重映射。 */
export function sampleSourcePose(sourceProgress) {
  const p = Math.max(0, Math.min(1, sourceProgress));
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'linear' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(a)) {
    if (k === 't') continue;
    const lag = LAG[k];
    out[k] = seg(null, a[k], b[k], lagT(t, lag), curve);
  }
  return out;
}

/** 旧快照入口：combo 无内置顿帧，等价于 raw source。 */
export function getPoseSnapshot(progress) {
  return sampleSourcePose(progress);
}
getPoseSnapshot.sourcePose = sampleSourcePose;

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = resolveLegacyActionProgress({
    elapsed: ctx.actElapsed,
    total: ctx.actDuration,
    hitAt: HIT,
    hitstopSeconds: 0,
    clipDuration: duration,
    playbackTimeMap: ctx.playbackTimeMap,
    playbackPolicy: ctx.playbackPolicy,
    cacheOwner: ctx,
  });
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'linear' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  for (const j of Object.keys(LAG)) {
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], lagT(t, LAG[j]), curve);
  }
  // 此处曾有 Z 外展旁路（rightArmZ/leftArmZ），因快照口径只有 rotation.x、双通道必须镜像而移除，日期 2026-11-09。
  if (ctx.actElapsed >= ctx.actDuration) ctx.state = 'idle';
}
