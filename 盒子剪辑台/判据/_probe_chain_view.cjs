#!/usr/bin/env node
// 拼接视图运行时探针：3D 视口是否挂上 / 锚点热区数量与位置 / 脚锚点投影精度
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9640 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-chain-' + PORT);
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
  let mid = 0; const pend = new Map(); const logs = []; const exs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push(m.params.args.map(a=>a.value||a.description||'').join(' '));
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

  // 造景：普通动作 + 移动动作；展开建模卡
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    p.addTrack('A', [-2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:4, label:'wave' }, 1.0);
    p.addNode('A', { type:'walking', duration:4, label:'walk', path:[[-2.5,15,0],[2.5,15,0]] }, 5.0);
    window._charModelFold = {}; window._charModelFold['A'] = false; window._actionDimsOpen = {}; for (const t of p.tracks) for (const n of t.nodes) window._actionDimsOpen[n.id] = true;   // 【第23轮】逐动作可视化默认收起——探针需显式展开才能验视口
    window._charModelActive = 'A';
    window._refreshAll();
    return true;
  })()`);
  console.log('setup:', JSON.stringify(setup));
  await sleep(2500);

  const inspect = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    if (!cv) return { err: 'no chainView' };
    const cards = cv.querySelectorAll('.char-model-card');
    const canvases = cv.querySelectorAll('canvas.anchor-preview-canvas');
    const dots = cv.querySelectorAll('.anchor-dot');
    const badges = cv.querySelectorAll('.anchor-preview-badge');
    const fallbacks = cv.querySelectorAll('.anchor-svg-fallback');
    const dims = cv.querySelectorAll('.char-model-dims');
    const visibleDots = [...dots].filter(d => d.style.display !== 'none');
    // 每张卡第一个可见 dot 采样位置
    const card = cards[0];
    const sil = card ? card.querySelector('.anchor-silhouette') : null;
    const silRect = sil ? sil.getBoundingClientRect() : null;
    // 脚锚点精度：找 entry.char
    let anchorAcc = null;
    try {
      const w = window;
      const mp = w.MINI_PREVIEW || null;
      if (mp && mp.entries && mp.entries.size) {
        const first = mp.entries.values().next().value;
        const ch = first.char;
        if (ch) {
          const cg = (id) => { const p = ch[id]; return p && p.getWorldPosition ? (p.getWorldPosition(new (Object.getPrototypeOf(p.position).constructor)()), p.position.clone()) : null; };
          // 用导出的 resolveAnchorWorldPosition
          const r = w._resolveAnchorWorldPosition ? w._resolveAnchorWorldPosition(ch, 'feet') : null;
          const ankleL = ch.leftAnklePivot, ankleR = ch.rightAnklePivot;
          const V = ankleL ? Object.getPrototypeOf(ankleL.position).constructor : null;
          const lw = (ankleL && V) ? ankleL.getWorldPosition(new V()) : null;
          const rw = (ankleR && V) ? ankleR.getWorldPosition(new V()) : null;
          anchorAcc = {
            feetAnchor: r,
            ankleL: lw ? {x:+lw.x.toFixed(2),y:+lw.y.toFixed(2),z:+lw.z.toFixed(2)} : null,
            ankleR: rw ? {x:+rw.x.toFixed(2),y:+rw.y.toFixed(2),z:+rw.z.toFixed(2)} : null,
            groupY: ch.group ? +ch.group.position.y.toFixed(2) : null,
          };
        }
      }
    } catch(e) { anchorAcc = { err: e.message }; }
    return {
      cards: cards.length, canvases: canvases.length, dots: dots.length,
      visibleDots: visibleDots.length, badges: badges.length,
      svgFallback: fallbacks.length, dimsBlocks: dims.length,
      silRect: silRect ? { w: +silRect.width.toFixed(0), h: +silRect.height.toFixed(0) } : null,
      mpEntries: (window.MINI_PREVIEW && window.MINI_PREVIEW.entries) ? window.MINI_PREVIEW.entries.size : 'no MINI_PREVIEW',
      anchorAcc,
      cardTextSample: card ? card.textContent.slice(0, 200) : null,
    };
  })()`);
  console.log('DOM 巡检:', JSON.stringify(inspect, null, 2));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 5)));
  console.log('console.error:', JSON.stringify(logs.slice(0, 5)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
