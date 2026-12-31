#!/usr/bin/env node
// 锚点世界坐标实测：feet/head 解析 y 值 + 预览角色状态
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9700 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-aworld-' + PORT);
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
  const dbg = await ev('window._miniPreviewDebug && window._miniPreviewDebug()');
  const e0 = dbg && dbg.entries && dbg.entries[0];
  if (e0) {
    console.log('feet 锚点世界坐标:', JSON.stringify(e0.anchorFeet));
    console.log('head 锚点世界坐标:', JSON.stringify(e0.anchorHead));
    console.log('charScale:', e0.charScale, ' charPos:', JSON.stringify(e0.charPos), ' charFacing:', e0.charFacing);
    if (e0.anchorFeet && e0.anchorHead) {
      const dy = (e0.anchorHead.y - e0.anchorFeet.y).toFixed(2);
      console.log('head-feet y 差(≈体高):', dy, dy > 1.0 ? '✓ 精度正常' : '✗ 锚点聚心/失准');
    }
  } else {
    console.log('no entry:', JSON.stringify(dbg));
  }
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
