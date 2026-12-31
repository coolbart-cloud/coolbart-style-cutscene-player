#!/usr/bin/env node
// 【第23轮】默认收起验证：3 人物工程 → 拼接视图入口应为索引态（0 视口，全 ▸ 收起钮）；
// 点单个 ▸ 只渲染该动作；_openAllActionDims 全展开后视口齐备；人物卡头部折叠切换仍可用
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9800 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-cdef-' + PORT);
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
  await send('Runtime.enable'); await send('Page.enable');
  await sleep(8000);

  // 3 人物工程（含移动动作=前帧/后帧双视口），不设置任何折叠状态
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    p.addTrack('A', [-2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:4, label:'挥手' }, 1.0);
    p.addNode('A', { type:'walking', duration:4, label:'行走', path:[[-2.5,15,0],[2.5,15,0]] }, 5.0);
    p.addTrack('B', [2.5, 15, 0]);
    p.addNode('B', { type:'nod', duration:4, label:'点头' }, 1.0);
    p.addTrack('C', [0, 17, 0]);
    p.addNode('C', { type:'idle', duration:4, label:'待机' }, 1.0);
    window._charModelActive = 'A';
    window._refreshAll();
    const tab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (tab) tab.click();
    return true;
  })()`);
  await sleep(3500);

  const st = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const cards = [...cv.querySelectorAll('.char-model-card')];
    return {
      cards: cards.length,
      folded: cards.filter(c=>c.classList.contains('folded')).length,
      // 【第23轮】逐动作可视化默认收起：入口应为索引态（0 视口、0 热区），每块有 ▸ 展开钮
      canvases: [...cv.querySelectorAll('canvas.anchor-preview-canvas')].map(c=>({w:c.clientWidth,h:c.clientHeight})),
      expButtons: [...cv.querySelectorAll('.chain-block .exp')].length,
      expClosed: [...cv.querySelectorAll('.chain-block .exp')].filter(e=>e.textContent==='▸').length,
      dots: cv.querySelectorAll('.anchor-dot').length,
      dimsBlocks: cv.querySelectorAll('.cm-action-dims').length,
      charTabs: [...cv.querySelectorAll('#chainCharTabs .char-tab, #chainCharTabs [class*=tab]')].length,
    };
  })()`);
  console.log('默认态(不碰折叠,应为全收起索引):', JSON.stringify(st));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(os.tmpdir(), 'chain_default.png'), Buffer.from(shot.result.data, 'base64'));

  // 【第23轮】逐动作单独展开验证：点第一个积木的 ▸ 展开钮 → 只该动作出现渲染区
  const tog1 = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    const exp = cv.querySelector('.chain-block .exp');
    if (!exp) return 'no exp';
    const block = exp.closest('.chain-block');
    const nid = block.dataset.nodeId;
    exp.click();
    return { clicked: nid, openedNow: !!(window._actionDimsOpen && window._actionDimsOpen[nid]) };
  })()`);
  await sleep(1500);
  const st1 = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    return { canvasesAfterOne: cv.querySelectorAll('canvas.anchor-preview-canvas').length,
             dimsBlocksAfterOne: cv.querySelectorAll('.cm-action-dims').length };
  })()`);
  console.log('点单个展开钮:', JSON.stringify(tog1), '→', JSON.stringify(st1));

  // 一键全展开（_openAllActionDims）→ 全部视口出现
  await ev('window._openAllActionDims()');
  await sleep(2000);
  const stAll = await ev(`(()=>{
    const cv = document.getElementById('chainView');
    return { canvasesAfterAll: cv.querySelectorAll('canvas.anchor-preview-canvas').length,
             dotsAfterAll: cv.querySelectorAll('.anchor-dot').length,
             visibleDotsAfterAll: [...cv.querySelectorAll('.anchor-dot')].filter(d=>d.style.display!=='none').length };
  })()`);
  console.log('一键全展开:', JSON.stringify(stAll));

  // 折叠切换验证：点 A 卡头部 → 应折叠（点后**重查新 DOM**——renderChainView 重建后旧节点游离，
  // 读游离节点 classList 恒为旧值，第 21 轮已踩过此坑）
  await ev(`(()=>{
    const head = document.querySelector('#chainView .char-model-card .char-model-head');
    if (!head) return 'no head';
    head.click();
    return true;
  })()`);
  const tog = await ev(`(()=>{
    const card = document.querySelector('#chainView .char-model-card');
    return { foldedAfterClick: card.classList.contains('folded') };
  })()`);
  console.log('点击头部折叠切换:', JSON.stringify(tog));
  // 再点一次恢复展开
  await ev(`(()=>{ document.querySelector('#chainView .char-model-card .char-model-head').click(); return true; })()`);
  const st2 = await ev(`(()=>{ const c=document.querySelector('#chainView .char-model-card'); return { foldedRestored: c.classList.contains('folded') }; })()`);
  console.log('再点恢复展开:', JSON.stringify(st2));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));
  console.log('截图: ' + path.join(os.tmpdir(), 'chain_default.png'));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
