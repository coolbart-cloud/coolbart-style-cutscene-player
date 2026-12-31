/**
 * 临时只读探针 3：实时通道 root 位移应用 + hitstop 墙钟 + onFinish 重入计数（不进项目判据目录）。
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const ROOT = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台';
const mod = await import(pathToFileURL(path.join(ROOT, 'js/actions/thrust_step.js')).href);

function makeCtx() {
  const group = { position: { x: 0, y: 10, z: 0 } };
  const ctx = new Proxy({ group, _handOpenCh: {}, state: 'thrust_step', _finishCalls: 0, _resetPose() { this._finishCalls++; } }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string' && k.endsWith('Pivot')) {
        const p = { rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } };
        t[k] = p; return p;
      }
      return undefined;
    },
  });
  return ctx;
}

// 1) snapshot root 位移全貌
let sx = 0, sy = 0, sz = 0;
for (let i = 0; i <= 100; i++) {
  const s = mod.getPoseSnapshot(i / 100);
  sx = Math.max(sx, Math.abs(s.root.x)); sy = Math.max(sy, Math.abs(s.root.y)); sz = Math.max(sz, Math.abs(s.root.z));
}
console.log(`[A] getPoseSnapshot(经 frame-render applyRootOffset 应用 x/y/z)  root 峰值: |x|=${sx.toFixed(4)} |y|=${sy.toFixed(4)} |z|=${sz.toFixed(4)}`);

// 2) 实时 update 通道：经真实 update() 跑 60fps 全程，看 group.position 变化
for (const D of [1.400033, 5]) {
  let finish = 0;
  const ctx = makeCtx();
  ctx.actDuration = D;
  ctx.actElapsed = 0;
  const dt = 1 / 60;
  let px = 0, pz = 0, py = 0;
  let frames = 0, frozenFrames = 0, hitSeen = false, hitFrame = -1;
  let lastKey = '';
  const steps = Math.ceil(D / dt) + 10;
  for (let i = 0; i < steps; i++) {
    mod.update(ctx, dt);
    frames++;
    const wp = ctx.waistPivot.rotation;
    const key = [wp.x, wp.y, wp.z].map(v => v.toFixed(6)).join(',');
    if (key !== lastKey) { lastKey = key; }
    px = Math.max(px, Math.abs(ctx.group.position.x));
    py = Math.max(py, Math.abs(ctx.group.position.y - 10));
    pz = Math.max(pz, Math.abs(ctx.group.position.z));
  }
  finish = ctx._finishCalls;
  console.log(`[B] update() D=${D}: group.position 峰值 |x|=${px.toFixed(4)} |Δy|=${py.toFixed(4)} |z|=${pz.toFixed(4)} | onFinish(finishToIdle) 回调次数=${finish}`);
}

// 3) 精确计数 onFinish 与冻结帧（60fps，从 elapsed=0 跑到 D 之后 5 帧）
for (const D of [1.400033, 2, 5]) {
  let finish = 0;
  const ctx = makeCtx();
  ctx.actDuration = D; ctx.actElapsed = 0;
  const origProxy = ctx;
  // 给代理挂 onFinish 无法直接传——模块的 onFinish 是工厂闭包 opts.onFinish；thrust_step.js 透传 opts? 检查：若 factory 未传 onFinish，update 里 typeof onFinish !== 'function' 恒不触发。
  // 这里只统计冻结帧：waist 关节值完全不变的连续帧（命中后）。
  const dt = 1 / 60;
  let prev = null, freezeRun = 0, maxFreezeRun = 0, hitAtFrame = -1, changedBefore = 0;
  const steps = Math.ceil((D + 0.1) / dt);
  for (let i = 0; i < steps; i++) {
    mod.update(ctx, dt);
    const wp = ctx.waistPivot.rotation;
    const key = [wp.x, wp.y, wp.z].map(v => v.toFixed(7)).join(',');
    if (prev !== null && key === prev) { freezeRun++; if (freezeRun > maxFreezeRun) maxFreezeRun = freezeRun; if (hitAtFrame < 0) hitAtFrame = i; }
    else freezeRun = 0;
    prev = key;
  }
  console.log(`[C] update() D=${D}: 命中后最长零速冻结 ${maxFreezeRun} 帧 ≈ ${(maxFreezeRun * dt).toFixed(3)}s（理论 0.10×D/1.400033=${(0.10 * D / 1.400033).toFixed(3)}s）`);
}

// 4) 检查模块是否暴露 onFinish 传递口（看工厂是否被传 onFinish）
console.log('[D] module.exports keys:', Object.keys(mod).join(','));
console.log('[D] module.duration =', mod.duration, '| isOneShot =', mod.isOneShot, '| loop =', mod.loop);