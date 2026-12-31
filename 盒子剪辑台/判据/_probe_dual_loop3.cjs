#!/usr/bin/env node
// 验证修复后：主页 render 是否归零 + 稳态帧率（预热后测量）
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/index.html';
const PORT = 9600 + Math.floor(Math.random() * 20);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
const stats = (deltas) => {
  const s = deltas.slice().sort((a, b) => a - b); const n = s.length;
  const pct = (p) => s[Math.min(n - 1, Math.floor(n * p))];
  return { n, avg: +(s.reduce((a, b) => a + b, 0) / n).toFixed(1), med: +pct(0.5).toFixed(1),
    p95: +pct(0.95).toFixed(1), max: +s[n - 1].toFixed(1), over50: deltas.filter(d => d > 50).length };
};

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-dloop3-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('index')); if (page) break; }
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
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(9000);
  const ready = await ev('(()=>!!window.__engine && !!window.__engine.renderer)()');
  if (ready !== true) { console.log('NOT READY'); edge.kill(); process.exit(1); }

  await ev(`(()=>{ const eng = window.__engine;
    window.__mainRenders = 0;
    const orig = eng.renderer.render.bind(eng.renderer);
    eng.renderer.render = (...a) => { window.__mainRenders++; return orig(...a); };
  })()`);

  const macro = ['type=plains','time=day','duration=16','','角色A: skin=hero position=[-2,0,0]','  wave duration=16','','角色B: skin=hero position=[2,0,0]','  wave duration=16','','镜头: group=A,B radius=12 duration=16'].join('\n');
  await ev(`window.__engine._openCutPlayerAndImport(${JSON.stringify(macro)})`);
  await sleep(8000);

  const st = await ev(`(()=>{
    const f = document.getElementById('cutPlayerFrame');
    const ov = document.getElementById('cutPlayerOverlay');
    let playing = null;
    try { playing = !!(f.contentWindow._cutPlayer && f.contentWindow._cutPlayer.isPlaying); } catch(e){ playing = 'x'; }
    return { playing, overlayDisplay: ov ? ov.style.display : null };
  })()`);
  console.log('状态:', JSON.stringify(st));

  const cnt0 = await ev('window.__mainRenders');
  const frame = await ev(`(async ()=>{
    const f = document.getElementById('cutPlayerFrame');
    const w = f.contentWindow;
    return await new Promise((res)=>{
      const deltas = []; let last = -1; const t0 = performance.now();
      function tick(t){ if (last>=0) deltas.push(t-last); last=t;
        if (t-t0<5000) w.requestAnimationFrame(tick); else res(deltas); }
      w.requestAnimationFrame(tick);
    });
  })()`);
  await sleep(5100);
  const cnt1 = await ev('window.__mainRenders');
  const animCount = await ev(`(()=>{ const eng = window.__engine;
    return { loopAlive: typeof eng._animate === 'function' }; })()`);
  console.log('5s 窗口内 主页 renderer.render 次数:', (cnt1 - cnt0), JSON.stringify(animCount));
  console.log('iframe 稳态帧间隔:', JSON.stringify(stats(frame)));
  console.log('页面异常:', JSON.stringify(exs.slice(0, 3)));

  edge.kill(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
