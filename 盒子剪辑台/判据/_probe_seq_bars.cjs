#!/usr/bin/env node
// 动作卡片图形化探针：动作库三格条 + 拼接视图 + 截图
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9740 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-seq-' + PORT);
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
  await sleep(8000);

  // 动作库 tab：三格条
  const lib = await ev(`(()=>{
    const tab = document.querySelector('.sidebar-tab[data-tab="library"]') || [...document.querySelectorAll('.sidebar-tab')].find(t=>/动作库|素材/.test(t.textContent));
    if (tab) tab.click();
    const items = document.querySelectorAll('.lib-item');
    const bars = document.querySelectorAll('.lib-item .lib-seq-bar');
    const imgs = document.querySelectorAll('.lib-item .lib-seq-bar img');
    const loaded = [...imgs].filter(i => i.complete && i.naturalWidth > 0).length;
    return { tabText: tab ? tab.textContent.trim() : null, items: items.length, bars: bars.length, imgs: imgs.length, imgsLoaded: loaded };
  })()`);
  console.log('动作库:', JSON.stringify(lib));
  await sleep(2000);
  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(os.tmpdir(), 'lib_tab.png'), Buffer.from(shot1.result.data, 'base64'));

  // 拼接视图 tab
  await ev(`(()=>{
    const tab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (tab) tab.click();
    return true;
  })()`);
  await sleep(2000);
  const chain = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const blocks = cv.querySelectorAll('.chain-block');
    const canvases = cv.querySelectorAll('canvas.anchor-preview-canvas');
    const dots = cv.querySelectorAll('.anchor-dot');
    return { blocks: blocks.length, previewCanvases: canvases.length, anchorDots: dots.length };
  })()`);
  console.log('拼接视图:', JSON.stringify(chain));
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(os.tmpdir(), 'chain_tab.png'), Buffer.from(shot2.result.data, 'base64'));
  console.log('截图1: ' + path.join(os.tmpdir(), 'lib_tab.png'));
  console.log('截图2: ' + path.join(os.tmpdir(), 'chain_tab.png'));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
