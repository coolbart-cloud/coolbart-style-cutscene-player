/**
 * raise_fist_half — 举拳停半空（Wave4B · D11 复合 · 蓄力态 · 一次性）
 * 左拳举到一半停住，保持蓄力不动。三段：
 *   p 0~0.4 举拳到半高｜p 0.4~0.8 定格蓄力｜p 0.8~1.0 放下。
 * 非武器，category='emotion'。与 punch 的区别：不挥出，停在半空蓄力。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'raise_fist_half';
export const category = 'emotion';
export const duration = 2.0;
export const isOneShot = true;
export const isFixed = true;

const HALF = {
  leftArm: -1.8, leftForearm: -1.4, leftShoulder: -0.6,
  rightArm: -0.1, body: 0.05,
};

function _ease(p) { return p * p * (3 - 2 * p); }

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  // 0~0.4 举起，0.4~0.8 定格（同值），0.8~1.0 放下
  let e;
  if (p < 0.4) e = _ease(p / 0.4);
  else if (p < 0.8) e = 1;
  else e = _ease(1 - (p - 0.8) / 0.2);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(HALF)) out[k] = HALF[k] * e;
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
