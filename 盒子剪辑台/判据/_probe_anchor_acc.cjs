#!/usr/bin/env node
// 脚锚点精度探针：feet 热区屏幕位置 vs 踝关节世界坐标投影；热区是否随帧更新
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9680 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-anchor-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,900', URL_], { stdio: 'ignore' });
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

  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    p.addTrack('A', [-2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:6, label:'wave' }, 1.0);
    window._charModelFold = {}; window._charModelFold['A'] = false; window._actionDimsOpen = {}; for (const t of p.tracks) for (const n of t.nodes) window._actionDimsOpen[n.id] = true;   // 【第23轮】逐动作可视化默认收起——探针需显式展开才能验视口
    window._charModelActive = 'A';
    window._refreshAll();
    const tab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (tab) tab.click();
    return true;
  })()`);
  await sleep(3000);

  const check = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const sil = cv.querySelector('.anchor-silhouette');
    const canvas = sil.querySelector('canvas');
    // MINI_PREVIEW 不在 window 上——从 _miniPreviewDebug 拿 entry 状态
    const dbg = window._miniPreviewDebug ? window._miniPreviewDebug() : null;
    // 热区位置：feet dot 的 style left/top
    const dots = [...sil.querySelectorAll('.anchor-dot')];
    const feetDot = dots.find(d => d.dataset.anchor === 'feet');
    const headDot = dots.find(d => d.dataset.anchor === 'head');
    // 用页面全局 _resolveAnchorWorldPosition?（module 内）不可达——改为验证 dot 位置与 badge/dot 更新
    return {
      debugEntries: dbg ? dbg.entries.length : null,
      entry0: dbg && dbg.entries[0] ? {
        hasChar: dbg.entries[0].hasChar,
        charFacing: dbg.entries[0].charFacing,
        canvasConnected: dbg.entries[0].canvasConnected,
        badgeText: dbg.entries[0].badgeText,
        satVisible: dbg.entries[0].satVisible,
        trajLineVisible: dbg.entries[0].trajLineVisible,
      } : null,
      feetDot: feetDot ? { left: feetDot.style.left, top: feetDot.style.top, display: feetDot.style.display } : 'not found',
      headDot: headDot ? { left: headDot.style.left, top: headDot.style.top } : 'not found',
      canvasRect: { w: canvas.clientWidth, h: canvas.clientHeight },
      dotCount: dots.length,
    };
  })()`);
  console.log('首轮:', JSON.stringify(check, null, 2));
  await sleep(1500);
  const check2 = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const sil = cv.querySelector('.anchor-silhouette');
    const feetDot = [...sil.querySelectorAll('.anchor-dot')].find(d => d.dataset.anchor === 'feet');
    return { feetDot2: { left: feetDot.style.left, top: feetDot.style.top } };
  })()`);
  console.log('1.5s 后 feet 热区:', JSON.stringify(check2));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
