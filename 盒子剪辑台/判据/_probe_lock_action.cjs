#!/usr/bin/env node
// 【第25轮】动作级锁定/落盘运行时探针：验证「拖谁落谁」+ 卡头锁定迁移 + 基线补快照
// 场景：单人物双动作（wave=n1 普通视口 + walking=n2 普通视口[isMovementType 不含 walking]），
//       双双展开 → 解锁 n2（动作头自己的锁定钮）→ 拖 n2 视口 → 重新锁定 n2：
//       n2.azimuth 变、n1.azimuth 恒 undefined（旧口径会拖B落A=首动作）；
//       hasCameraOriginal(n2)=true（setCameraParam 基线补快照）、n1=false。
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9695 + Math.floor(Math.random() * 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-lk25-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(7000);
  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  if (ready !== true) { console.log('NOT READY', JSON.stringify(exs.slice(0,3))); edge.kill(); process.exit(1); }

  const ids = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    p.addTrack('A', [-2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:4, label:'wave' }, 1.0);
    p.addNode('A', { type:'walking', duration:4, label:'walk' }, 5.0);
    const t = p.tracks[0];
    window._charModelFold = {}; window._charModelFold['A'] = false;
    window._actionDimsOpen = {}; window._actionDimsOpen[t.nodes[0].id] = true; window._actionDimsOpen[t.nodes[1].id] = true;
    window._actionLock = {};
    window._charModelActive = 'A';
    window._refreshAll();
    const tab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (tab) tab.click();
    return { n1: t.nodes[0].id, n2: t.nodes[1].id };
  })()`);
  console.log('setup:', JSON.stringify(ids));
  await sleep(3000);
  const n1 = ids.n1, n2 = ids.n2;
  let failed = false;
  const check = (name, ok, detail) => { console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); if (!ok) failed = true; };

  // 【C1】卡头无锁定钮；动作头有 2 个锁定钮（均默认锁定）
  const c1 = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const headLock = cv.querySelector('.char-model-head .cm-lock');
    const adLocks = [...cv.querySelectorAll('.cm-action-dims-head .ad-lock')];
    const adRestores = [...cv.querySelectorAll('.cm-action-dims-head .ad-restore')];
    return {
      headLockGone: !headLock,
      adLockCount: adLocks.length,
      adLocksAllLocked: adLocks.every(l => l.classList.contains('locked') && !l.classList.contains('unlocked')),
      adRestoreCount: adRestores.length,
    };
  })()`);
  check('C1 卡头锁定迁移', c1.headLockGone && c1.adLockCount === 2 && c1.adLocksAllLocked && c1.adRestoreCount === 2, c1);

  // 【C2】解锁 n2（第 2 个动作头锁定钮）→ 只 n2 的 entry 进瞄准器模式
  // 注：解锁后 _freeNeedsInit 在下一动画帧接管、准星在 tick 循环点亮——必须隔帧再读（第21轮探针游离节点同款坑）
  const c2a = await ev(`(()=>{
    const locks = document.querySelectorAll('#chainView .cm-action-dims-head .ad-lock');
    locks[1].click();
    const locksNow = document.querySelectorAll('#chainView .cm-action-dims-head .ad-lock');
    return {
      lock2Class: locksNow[1] ? locksNow[1].className : null,
      lock1Class: locksNow[0] ? locksNow[0].className : null,
    };
  })()`);
  await sleep(900);
  const c2 = await ev(`(()=>{
    const dbg = window._miniPreviewDebug().entries;
    const e1 = dbg.find(d => d.nodeId === '${n1}');
    const e2 = dbg.find(d => d.nodeId === '${n2}');
    return {
      e1locked: e1 ? e1.locked : null, e1reticle: e1 ? e1.reticleOn : null, e1sat: e1 ? e1.satVisible : null,
      e2locked: e2 ? e2.locked : null, e2reticle: e2 ? e2.reticleOn : null, e2sat: e2 ? e2.satVisible : null,
      e2freeOrbit: e2 ? e2.freeOrbit : null,
    };
  })()`);
  check('C2 动作级解锁只影响 n2',
    c2a.lock2Class && c2a.lock2Class.includes('unlocked') && c2a.lock1Class && c2a.lock1Class.includes('locked') &&
    c2.e1locked === true && c2.e1reticle === false && c2.e1sat === true &&
    c2.e2locked === false && c2.e2reticle === true && c2.e2sat === false && !!c2.e2freeOrbit,
    { click: c2a, state: c2 });

  // 【C3】解锁态拖 n2 视口（第 2 个 .anchor-silhouette 容器）
  const c3 = await ev(`(()=>{
    const containers = document.querySelectorAll('#chainView .anchor-silhouette');
    const c = containers[1];
    if (!c) return { err: 'no container', count: containers.length };
    const r = c.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const opts = (x, y) => ({ bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 });
    c.dispatchEvent(new PointerEvent('pointerdown', opts(cx, cy)));
    for (let i = 1; i <= 10; i++) c.dispatchEvent(new PointerEvent('pointermove', opts(cx + i * 15, cy + i * 3)));
    c.dispatchEvent(new PointerEvent('pointerup', opts(cx + 150, cy + 30)));
    return { containers: containers.length, rect: { w: Math.round(r.width), h: Math.round(r.height) } };
  })()`);
  await sleep(900);
  const c3b = await ev(`(()=>{
    const p = window._cutPlayer;
    const n1n = p.findNode('${n1}'), n2n = p.findNode('${n2}');
    const dbg = window._miniPreviewDebug().entries;
    const e2 = dbg.find(d => d.nodeId === '${n2}');
    return {
      n1az: n1n.azimuth, n2az: n2n.azimuth,
      e2freeOrbit: e2 ? e2.freeOrbit : null,
    };
  })()`);
  check('C3 拖拽实时落盘只写 n2',
    !c3.err && typeof c3b.n2az === 'number' && c3b.n1az === undefined &&
    c3b.e2freeOrbit && Math.abs(c3b.e2freeOrbit.az - 0.6) > 0.05,
    { drag: c3, node: c3b });

  // 【C4】重新锁定 n2 → nodeOverride 落盘；n1 仍未被写
  const c4 = await ev(`(()=>{
    const locks = document.querySelectorAll('#chainView .cm-action-dims-head .ad-lock');
    locks[1].click();
    const p = window._cutPlayer;
    const n1n = p.findNode('${n1}'), n2n = p.findNode('${n2}');
    return {
      n1az: n1n.azimuth, n1dist: n1n.distance, n1elev: n1n.elevation,
      n2az: n2n.azimuth, n2dist: n2n.distance, n2elev: n2n.elevation,
      n2hasOriginal: p.hasCameraOriginal('${n2}'),
      n1hasOriginal: p.hasCameraOriginal('${n1}'),
    };
  })()`);
  await sleep(600);
  check('C4 重锁落盘到 n2（拖谁落谁）',
    typeof c4.n2az === 'number' && c4.n1az === undefined && c4.n1dist === undefined && c4.n1elev === undefined &&
    c4.n2hasOriginal === true && c4.n1hasOriginal === false, c4);

  // 【C5】↩恢复钮可用（基线补快照生效）；恢复后 n2 机位回到基线值
  const c5 = await ev(`(()=>{
    const restores = document.querySelectorAll('#chainView .cm-action-dims-head .ad-restore');
    const r2 = restores[1];
    if (!r2) return { err: 'no restore' };
    const wasDisabled = r2.classList.contains('disabled');
    const before = { az: window._cutPlayer.findNode('${n2}').azimuth };
    if (!wasDisabled) r2.click();
    const after = { az: window._cutPlayer.findNode('${n2}').azimuth };
    return { wasDisabled, before, after, hasOriginal: window._cutPlayer.hasCameraOriginal('${n2}') };
  })()`);
  check('C5 动作级恢复可用且生效',
    !c5.err && c5.wasDisabled === false && typeof c5.after.az === 'number' && c5.hasOriginal === true, c5);

  console.log(failed ? 'RESULT: FAIL' : 'RESULT: ALL-PASS');
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  edge.kill(); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
