/**
 * throw_head_back_yell — 仰头长啸（Wave4B · D11 复合 · 情绪爆发 · 一次性）
 * 头后仰、张嘴喊叫、身体微仰、双臂微张。三段：
 *   p 0~0.3 仰头后摆｜p 0.3~0.7 保持长啸｜p 0.7~1.0 回正。
 * 非武器，category='emotion'。
 */
import { elerp } from './_context.js?v=202612131909';

export const id = 'throw_head_back_yell';
export const category = 'emotion';
export const duration = 2.5;
export const isOneShot = true;
export const isFixed = true;

const YELL = {
  head: -0.6, neck: -0.3, body: -0.25,
  rightArm: 0.3, leftArm: 0.3,
  rightShoulder: 0.1, leftShoulder: 0.1,
};

function _ease(p) { return p * p * (3 - 2 * p); }

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  let e;
  if (p < 0.3) e = _ease(p / 0.3);
  else if (p < 0.7) e = 1;
  else e = _ease(1 - (p - 0.7) / 0.3);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(YELL)) out[k] = YELL[k] * e;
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
