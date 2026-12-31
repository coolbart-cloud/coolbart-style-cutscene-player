#!/usr/bin/env node
/**
 * P-100-w1 — 第100轮 W1：NODE 动作卡 sitBlend 未初始化 NaN（状态初始化 + 卡片有限性守卫）
 *
 * A 卡片守卫：无 sitBlend 的宿主 ctx 直接驱动 standing/sitting.update → sitBlend 有限、
 *   13 关节/位移全有限、standing 收尾到 idle（_resetPose 被调）。
 * B 边界：已有值时增量语义不变（standing 1→递减夹 0；sitting 0→递增夹 1）；NaN/undefined 兜底 0。
 * C 状态初始化：characters.js _initActionCtx 含 this.sitBlend = 0 / this.isSitting = false；
 *   action-runtime.js enterBaseAction 对非 standing/sitting 动作清 sitBlend（stand/sit 不清）。
 * D 零回归：关键帧/getPoseSnapshot 未被改（源锚），正常值路径数值不变。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');
const ACT = path.join(ROOT, 'js/actions');

const standSrc = fs.readFileSync(path.join(ACT, 'standing.js'), 'utf8');
const sitSrc = fs.readFileSync(path.join(ACT, 'sitting.js'), 'utf8');
const charSrc = fs.readFileSync(path.join(ROOT, 'js/characters.js'), 'utf8');
const rtSrc = fs.readFileSync(path.join(ACT, 'action-runtime.js'), 'utf8');

function fakeCtx() {
  const pivot = () => ({ rotation: { x: 0 } });
  return {
    group: { position: { y: 16 } },
    rightLegPivot: pivot(), leftLegPivot: pivot(),
    rightShinPivot: pivot(), leftShinPivot: pivot(),
    rightAnklePivot: pivot(), leftAnklePivot: pivot(),
    bodyPivot: pivot(),
    rightArmPivot: pivot(), leftArmPivot: pivot(),
    rightForearmPivot: pivot(), leftForearmPivot: pivot(),
    state: 'standing', _resetPose() { this.__reset = true; },
    // 故意不设 sitBlend（复现宿主漏初始化）
  };
}
async function loadCard(file) {
  let src = fs.readFileSync(path.join(ACT, file), 'utf8');
  src = src.replace(/import\s*\{\s*elerp\s*\}\s*from\s*'\.\/_context\.js[^']*';/, 'const elerp = (ctx,a,b,t) => a + (b - a) * t;');
  return import('data:text/javascript;base64,' + Buffer.from(src, 'utf8').toString('base64'));
}
const jointsOf = (ctx) => Object.keys(ctx).filter(k => ctx[k] && typeof ctx[k] === 'object' && ctx[k].rotation).map(k => ctx[k].rotation.x);

// ── A 卡片守卫（真实源码，非补丁） ──
{
  const standing = await loadCard('standing.js');
  const ctx = fakeCtx();
  let threw = null;
  try { for (let i = 0; i < 20; i++) standing.update(ctx, 0.016); } catch (e) { threw = e; }
  ok(!threw, `A1 standing：无 sitBlend 宿主上 20 帧不抛错${threw ? ' ' + threw.message : ''}`);
  ok(Number.isFinite(ctx.sitBlend) && ctx.sitBlend >= 0 && ctx.sitBlend <= 1,
    'A2 standing：sitBlend 有限且夹在 [0,1]', String(ctx.sitBlend));
  ok(jointsOf(ctx).every(Number.isFinite) && jointsOf(ctx).length >= 11,
    `A3 standing：13 关节全有限（${jointsOf(ctx).length} 个）`);
  ok(ctx.state === 'idle' && ctx.__reset === true, 'A4 standing：0.32s 后收尾 idle + _resetPose');

  const sitting = await loadCard('sitting.js');
  const c2 = fakeCtx();
  let threw2 = null;
  try { for (let i = 0; i < 20; i++) sitting.update(c2, 0.016); } catch (e) { threw2 = e; }
  ok(!threw2, `A5 sitting：无 sitBlend 宿主上 20 帧不抛错${threw2 ? ' ' + threw2.message : ''}`);
  ok(Number.isFinite(c2.sitBlend) && c2.sitBlend > 0 && c2.sitBlend <= 1,
    'A6 sitting：sitBlend 有限递增且 ≤1', String(c2.sitBlend));
  ok(jointsOf(c2).every(Number.isFinite) && c2.isSitting === true, 'A7 sitting：关节全有限且 isSitting=true');
}

// ── B 边界与兜底 ──
{
  const standing = await loadCard('standing.js');
  const ctx = fakeCtx();
  ctx.sitBlend = 1;
  standing.update(ctx, 0.1);
  ok(Math.abs(ctx.sitBlend - 0.6) < 1e-9, 'B1 standing：1 - 0.1*4 = 0.6（增量语义不变）', String(ctx.sitBlend));
  ctx.sitBlend = NaN;
  standing.update(ctx, 0.016);
  ok(Number.isFinite(ctx.sitBlend) && ctx.sitBlend <= 1, 'B2 standing：NaN 兜底后有限', String(ctx.sitBlend));

  const sitting = await loadCard('sitting.js');
  const c2 = fakeCtx();
  sitting.update(c2, 0.1);
  ok(Math.abs(c2.sitBlend - 0.4) < 1e-9, 'B3 sitting：0 + 0.1*4 = 0.4', String(c2.sitBlend));
  c2.sitBlend = 5;
  sitting.update(c2, 0.1);
  ok(c2.sitBlend === 1, 'B4 sitting：越界值夹到 ≤1', String(c2.sitBlend));
  c2.sitBlend = undefined;
  sitting.update(c2, 0.016);
  ok(Number.isFinite(c2.sitBlend), 'B5 sitting：undefined 兜底后有限', String(c2.sitBlend));
}

// ── C 状态初始化与复位（源码锚：符号 + 内容集合，不判行号） ──
{
  ok(/this\.sitBlend\s*=\s*0;/.test(charSrc) && /this\.isSitting\s*=\s*false;/.test(charSrc),
    'C1 characters.js _initActionCtx 含 sitBlend=0 / isSitting=false 初值');
  const initFn = charSrc.slice(charSrc.indexOf('_initActionCtx()'), charSrc.indexOf('_initActionCtx()') + 6000);
  ok(/sitBlend/.test(initFn), 'C2 初值写在 _initActionCtx 函数体内');
  ok(/id !== 'standing' && id !== 'sitting'/.test(rtSrc) && /char\.sitBlend\s*=\s*0/.test(rtSrc),
    'C3 enterBaseAction：非 stand/sit 动作清 sitBlend（stand/sit 不清，保过渡）');
}

// ── D 零回归锚 ──
{
  ok(/export const duration = 0\.25;/.test(standSrc) && /ctx\._resetPose\(\)/.test(standSrc),
    'D1 standing：时长 0.25 与收尾语义未改');
  ok(/elerp\(ctx, 0, -Math\.PI \/ 2, t\)/.test(standSrc) && /elerp\(ctx, 0, -Math\.PI \/ 2, t\)/.test(sitSrc),
    'D2 两卡关节目标值未改（elerp 目标仍 -π/2）');
  ok(/if \(ctx\.sitBlend <= 0\)/.test(standSrc) && /ctx\.isSitting = false;/.test(standSrc),
    'D3 standing 收尾条件 sitBlend<=0 → idle 保留');
}

console.log(`\nP-100-w1-sitblend-finite：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
