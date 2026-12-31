#!/usr/bin/env node
// 拼接视图截图探针：切 chain 标签 + 展开卡 + 移动动作双视口 + 截图
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9660 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-chainshot-' + PORT);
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
  await send('Page.enable');
  await sleep(7000);

  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    p.addTrack('A', [-2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:4, label:'wave' }, 1.0);
    p.addNode('A', { type:'walking', duration:4, label:'walk', path:[[-2.5,15,0],[2.5,15,0]] }, 5.0);
    p.setCameraParam(p.tracks[0].nodes[0].id, 'anchor', 'feet');
    window._charModelFold = {}; window._charModelFold['A'] = false; window._actionDimsOpen = {}; for (const t of p.tracks) for (const n of t.nodes) window._actionDimsOpen[n.id] = true;   // 【第23轮】逐动作可视化默认收起——探针需显式展开才能验视口
    window._charModelActive = 'A';
    window._refreshAll();
    // 切到 chain 标签
    const tab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (tab) tab.click();
    return true;
  })()`);
  await sleep(3000);

  const measure = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const canvases = [...cv.querySelectorAll('canvas.anchor-preview-canvas')];
    const sils = [...cv.querySelectorAll('.anchor-silhouette')];
    return {
      canvasCount: canvases.length,
      canvasSizes: canvases.map(c => ({ w: c.clientWidth, h: c.clientHeight, buf: [c.width, c.height] })),
      silSizes: sils.map(s => ({ w: s.clientWidth, h: s.clientHeight })),
      chainVisible: cv.offsetParent !== null,
      dotVisible: cv.querySelectorAll('.anchor-dot:not([style*="none"])').length,
    };
  })()`);
  console.log('可见态巡检:', JSON.stringify(measure));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(os.tmpdir(), 'chain_view.png'), Buffer.from(shot.result.data, 'base64'));
  console.log('截图: ' + path.join(os.tmpdir(), 'chain_view.png'));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
