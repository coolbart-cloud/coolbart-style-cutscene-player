/**
 * blade_shatter — 剑碎裂（Wave4B · D9 武器类 · 守势 · 一次性）
 * 举剑格挡时武器被打飞碎裂，双手猛震后张开。四段关键帧：
 *   K0 举剑挡｜K1 对撞瞬间手臂猛震（hitAt=0.5）｜K2 双手张开脱手｜K3 踉跄收手。
 * propScript：ensure 本方剑 + spawn 来袭 blade 撞飞本方剑（drop + fly 散出）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';

export const id = 'blade_shatter';
export const category = 'combat';
export const duration = 2.0;
export const isOneShot = true;
export const isFixed = true;

const HIT = (getActionMeta(id) || {}).hitAt || 0.5;

const KEYFRAMES = [
  { t: 0.0, waist: 0.05, body: 0.02, neck: 0, head: 0, rightShoulder: 0.30, leftShoulder: 0.45, rightArm: 0.6, leftArm: 0.9, rightForearm: -1.0, leftForearm: -1.1, rightWrist: 0.1, leftWrist: 0.1, rightLeg: 0.15, leftLeg: 0.15, rightShin: 0.25, leftShin: 0.25, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 0.5, waist: 0.15, body: -0.20, neck: -0.06, head: -0.10, rightShoulder: 0.55, leftShoulder: 0.85, rightArm: 1.0, leftArm: 1.6, rightForearm: -1.6, leftForearm: -1.9, rightWrist: 0.3, leftWrist: 0.3, rightLeg: 0.30, leftLeg: 0.30, rightShin: 0.55, leftShin: 0.55, rightAnkle: 0.10, leftAnkle: 0.10 },
  { t: 0.7, waist: 0.08, body: -0.10, neck: 0, head: 0, rightShoulder: 0.40, leftShoulder: 0.60, rightArm: 1.0, leftArm: 1.2, rightForearm: -0.3, leftForearm: -0.2, rightWrist: 0, leftWrist: 0, rightLeg: 0.20, leftLeg: 0.20, rightShin: 0.30, leftShin: 0.30, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 1.0, waist: 0.03, body: -0.05, neck: 0, head: 0, rightShoulder: 0.10, leftShoulder: 0.15, rightArm: 0.2, leftArm: 0.2, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0.10, leftLeg: 0.10, rightShin: 0.15, leftShin: 0.15, rightAnkle: 0.05, leftAnkle: 0.05 },
];

const SEG_CURVES = ['punchIn', 'linear', 'easeOutCubic'];

const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, rightShoulder: 0.008, leftShoulder: 0.008, rightArm: 0.014, leftArm: 0.014, rightForearm: 0.020, leftForearm: 0.020, rightWrist: 0.026, leftWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };

const lagT = (t, lag) => Math.max(0, (t - lag) / (1 - lag));

function segmentAt(p) {
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (p >= KEYFRAMES[i].t && p <= KEYFRAMES[i + 1].t) return i;
  }
  return -1;
}

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'linear' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(a)) {
    if (k === 't') continue;
    out[k] = seg(null, a[k], b[k], lagT(t, LAG[k]), curve);
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);
  const i = segmentAt(p);
  const a = i < 0 ? KEYFRAMES[KEYFRAMES.length - 1] : KEYFRAMES[i];
  const b = i < 0 ? a : KEYFRAMES[i + 1];
  const curve = i < 0 ? 'linear' : SEG_CURVES[i];
  const t = i < 0 ? 0 : (p - a.t) / (b.t - a.t);
  for (const j of Object.keys(LAG)) {
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], lagT(t, LAG[j]), curve);
  }
  if (ctx.actElapsed >= ctx.actDuration) ctx.state = 'idle';
}
