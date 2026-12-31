/**
 * draw_sword — 拔剑（Wave4B · D9 武器类 · 一次性）
 * 左手从腰间鞘中拔剑，双臂前平举剑尖指前。四段关键帧：
 *   K0 中立｜K1 左手探到腰间握柄（蓄力）｜K2 拔剑出鞘前指（hitAt=0.5）｜K3 收势剑尖微沉。
 * 左右口径：本文件所有「左/右」= 角色自身解剖侧，与关节键前缀同名（left* ↔ 左）。
 * 武器轨道由 ACTIONS 表 propScript 展开（ensure sword 起手）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';

export const id = 'draw_sword';
export const category = 'combat';
export const duration = 1.8;
export const isOneShot = true;
export const isFixed = true;

const HIT = (getActionMeta(id) || {}).hitAt || 0.5;

const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.3, waist: 0.05, body: -0.03, neck: 0, head: 0, rightShoulder: 0.05, leftShoulder: 0.30, rightArm: -0.15, leftArm: -0.55, rightForearm: -0.2, leftForearm: -1.2, rightWrist: 0, leftWrist: 0.2, rightLeg: 0.1, leftLeg: 0.1, rightShin: 0.15, leftShin: 0.15, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 0.5, waist: 0.10, body: 0.08, neck: 0.04, head: 0.02, rightShoulder: -0.10, leftShoulder: -0.25, rightArm: -0.25, leftArm: -1.1, rightForearm: -0.2, leftForearm: -0.25, rightWrist: 0, leftWrist: 0.1, rightLeg: 0.15, leftLeg: 0.15, rightShin: 0.20, leftShin: 0.20, rightAnkle: 0.05, leftAnkle: 0.05 },
  { t: 1.0, waist: 0.06, body: 0.05, neck: 0.02, head: 0, rightShoulder: -0.05, leftShoulder: -0.15, rightArm: -0.15, leftArm: -0.85, rightForearm: -0.1, leftForearm: -0.35, rightWrist: 0, leftWrist: 0, rightLeg: 0.1, leftLeg: 0.1, rightShin: 0.15, leftShin: 0.15, rightAnkle: 0.05, leftAnkle: 0.05 },
];

const SEG_CURVES = ['easeOutCubic', 'punchIn', 'linear'];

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
