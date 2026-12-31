/**
 * 临时只读探针（不进项目判据目录）：实测数据动作时长消费。
 * A. 真实 thrust_step 帧表：命中墙钟 / hitstop 冻结 / root 位移速度 随显式 dur 变化。
 * B. 受控最小动作 + 可计数 onFinish：验证到点收尾与结束后是否有 finished 幂等闸。
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台';
const mod = await import(pathToFileURL(path.join(ROOT, 'js/actions/thrust_step.js')).href);
const reg = await import(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href);
const factory = await import(pathToFileURL(path.join(ROOT, 'js/actions/data-action.js')).href);

const hitAt = Number(reg.getActionMeta('thrust_step')?.hitAt);
const clipDur = mod.duration;

function euler() {
  return { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; }, setFromEuler() { return this; } };
}
function makeCtx(total) {
  const rotations = new Map();
  const group = { position: { x: 0, y: 0, z: 0 } };
  const target = { actElapsed: 0, actDuration: total, group, state: '', _resetPose() {} };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (String(prop).endsWith('Pivot')) {
        if (!rotations.has(prop)) rotations.set(prop, { rotation: euler() });
        return rotations.get(prop);
      }
      return undefined;
    },
    set(t, prop, v) { t[prop] = v; return true; },
  });
}

const KEYS = Object.keys(mod.getPoseSnapshot(0)).filter((k) => k !== 'root');
function dist(a, b) {
  let s = 0;
  for (const k of KEYS) {
    const va = a[k], vb = b[k];
    const ax = typeof va === 'number' ? va : va?.x || 0;
    const bx = typeof vb === 'number' ? vb : vb?.x || 0;
    s += (bx - ax) ** 2;
  }
  return Math.sqrt(s);
}

function measureReal(D, dt = 1 / 60) {
  const ctx = makeCtx(D);
  let prev = mod.getPoseSnapshot(0);
  let hitWall = null, freezeStart = null, longestFreeze = 0, err = null;
  const root0 = prev.root.x;
  const frames = Math.round(D / dt);
  try {
    for (let f = 0; f < frames; f++) {
      mod.update(ctx, dt);
      const rawP = Math.min(ctx.actElapsed / D, 1);
      const snap = mod.getPoseSnapshot(rawP);
      const d = dist(prev, snap);
      if (hitWall === null && rawP >= hitAt) hitWall = ctx.actElapsed;
      if (d < 1e-7 && rawP > 0.15 && rawP < 0.98) {
        if (freezeStart === null) freezeStart = ctx.actElapsed - dt;
        longestFreeze = Math.max(longestFreeze, ctx.actElapsed - freezeStart);
      } else freezeStart = null;
      prev = snap;
    }
  } catch (e) { err = String(e?.message || e); }
  const end = mod.getPoseSnapshot(1);
  return {
    D, frames,
    hitWallSec: hitWall === null ? null : +hitWall.toFixed(3),
    hitAtTimesD: +(hitAt * D).toFixed(3),
    longestFreezeSec: +longestFreeze.toFixed(3),
    rootDx: +(end.root.x - root0).toFixed(4),
    avgRootSpeed: +((end.root.x - root0) / D).toFixed(5),
    updateError: err,
  };
}

console.log('== A. thrust_step 真实帧表 ==');
console.log('clipDur =', clipDur, ' hitAt =', hitAt, ' HITSTOP_SEC = 0.10 (工厂常量)');
for (const D of [clipDur, 2, 5]) console.log(JSON.stringify(measureReal(D)));

// B. 受控动作：2 帧线性 root，onFinish 计数；到点后再空跑 5 帧
console.log('\n== B. onFinish 收尾幂等性（合成一次性动作）==');
let calls = 0;
const act = factory.createDataAction({
  id: 'thrust_step', // 借 hitAt 元数据不影响本观测
  category: 'combat', duration: 1, ctxField: 'act', isOneShot: true,
  data: { frames: [{ t: 0, j: {}, root: [0, 0, 0] }, { t: 1, j: {}, root: [1, 0, 0] }] },
  onFinish: () => { calls++; },
});
const ctxB = makeCtx(1);
const dt = 1 / 60;
for (let f = 0; f < 60; f++) act.update(ctxB, dt);
const atEnd = calls;
for (let f = 0; f < 5; f++) act.update(ctxB, dt); // 模拟播放端尚未切走
console.log(JSON.stringify({ finishCallsAtDurationEnd: atEnd, finishCallsAfter5MoreFrames: calls, elapsed: +ctxB.actElapsed.toFixed(3) }));
