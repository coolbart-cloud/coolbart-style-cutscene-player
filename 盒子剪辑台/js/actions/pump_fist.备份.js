/**
 * pump_fist — 握拳振臂（Wave4B · D11 复合 · 鼓劲 · 一次性）
 * 左拳握拳上下振臂两次（鼓劲）。用正弦振荡在 0.4~0.8 段内完成两次振臂。
 * 非武器，category='emotion'。与 cheer 的区别：cheer 是双臂上举欢呼，
 * pump_fist 是单拳屈肘上下振臂（鼓劲/施压）。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'pump_fist';
export const category = 'emotion';
export const duration = 2.0;
export const isOneShot = true;
export const isFixed = true;

const BASE = { leftArm: -1.8, leftForearm: -1.5, leftShoulder: -0.5 };
const AMP = 0.4; // 振臂幅度

function _ease(p) { return p * p * (3 - 2 * p); }

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  // 0~0.2 举起，0.2~0.8 两次振臂（正弦），0.8~1.0 放下
  let lift;
  if (p < 0.2) lift = _ease(p / 0.2);
  else if (p < 0.8) lift = 1;
  else lift = _ease(1 - (p - 0.8) / 0.2);

  const pump = (p >= 0.2 && p < 0.8) ? Math.sin((p - 0.2) / 0.6 * Math.PI * 4) * AMP : 0;

  const out = { root: { x: 0, y: 0, z: 0 } };
  out.leftArm = (BASE.leftArm + pump) * lift;
  out.leftForearm = BASE.leftForearm * lift;
  out.leftShoulder = BASE.leftShoulder * lift;
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = Math.min(1, ctx.actElapsed / ctx.actDuration);
  const snap = getPoseSnapshot(p);
  for (const k of Object.keys(snap)) {
    if (k === 'root') continue;
    if (ctx[k + 'Pivot']) ctx[k + 'Pivot'].rotation.x = snap[k];
  }
  if (ctx.actElapsed >= ctx.actDuration) ctx.state = 'idle';
}
