#!/usr/bin/env node
/**
 * _probe_player_perf.cjs — 播放卡顿根因探针（非判据，探查用）
 * 场景 A：纯动作播放（2 角色 + 群组镜头）6s 帧间隔统计
 * 场景 B：播放中注入 buildStructureAnimated（走 World.update 逐格 setBlock 路径）
 * 场景 C：单次 World.setBlock / world._rebuildChunk 耗时（热路径微基准）
 * 附带 CDP Profiler CPU 画像（场景 B 期间），输出热点函数
 * 前置：5010 服务在听
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9540 + Math.floor(Math.random() * 20);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

const stats = (deltas) => {
  const s = deltas.slice().sort((a, b) => a - b);
  const n = s.length;
  const pct = (p) => s[Math.min(n - 1, Math.floor(n * p))];
  const avg = s.reduce((a, b) => a + b, 0) / n;
  return {
    n, avg: +avg.toFixed(1), med: +pct(0.5).toFixed(1),
    p95: +pct(0.95).toFixed(1), p99: +pct(0.99).toFixed(1), max: +s[n - 1].toFixed(1),
    over33: deltas.filter(d => d > 33).length,
    over50: deltas.filter(d => d > 50).length,
    over100: deltas.filter(d => d > 100).length,
  };
};

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-pperf-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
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
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 120000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  if (ready !== true) { console.log('NOT READY', JSON.stringify(exs.slice(0, 3))); edge.kill(); process.exit(1); }

  // 帧采样器：n 毫秒内收集 rAF 间隔
  await ev(`window.__sampleFrames = (ms) => new Promise((res) => {
    const deltas = []; let last = -1; const t0 = performance.now();
    function tick(t) { if (last >= 0) deltas.push(t - last); last = t;
      if (t - t0 < ms) requestAnimationFrame(tick); else res(deltas); }
    requestAnimationFrame(tick);
  })`);

  // 造景 helper：2 角色 + wave + 群组镜头
  const setupScene = `(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('A', [-2.5, 15, 0]);
    p.addTrack('B', [ 2.5, 15, 0]);
    p.addNode('A', { type:'wave', duration:10, label:'wave' }, 1.0);
    p.addNode('B', { type:'wave', duration:10, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:10.0 }, 1.0);
    window._refreshAll && window._refreshAll();
    return true;
  })()`;

  console.log('=== 场景 A：纯动作播放基线（无搭建） ===');
  await ev(setupScene);
  await ev('window._cutPlayer.play(); window.__playing = true;');
  await sleep(300);
  const a = await ev('window.__sampleFrames(6000)');
  await ev('window._cutPlayer.pause();');
  console.log('A 帧间隔:', JSON.stringify(stats(a)));

  console.log('=== 场景 C：热路径微基准（单次 setBlock / _rebuildChunk / chunk 扫描） ===');
  const micro = await ev(`(async ()=>{
    const p = window._cutPlayer;
    const w = p.world;
    if (!w) return { err: 'no world' };
    const sleep = ms => new Promise(r=>setTimeout(r,ms));
    // 先放一批方块让某区块有内容
    const blocks = [];
    for (let x=0;x<14;x++) for (let z=0;z<14;z++) for (let y=10;y<14;y++) blocks.push({x:x,y:y,z:z,type:1});
    w.buildStructureInstant(blocks);
    await sleep(100);
    // 微基准：单次 setBlock（含同步 _rebuildChunk）
    const t0 = performance.now();
    for (let i=0;i<20;i++) w.setBlock(7+i%2, 12, 7, 1);
    const setBlockMs = (performance.now()-t0)/20;
    // 微基准：单次 _rebuildChunk
    const key = w.chunkKey(0, 0);
    const t1 = performance.now();
    w._rebuildChunk(key);
    const rebuildMs = performance.now()-t1;
    return { setBlockMs: +setBlockMs.toFixed(2), rebuildMs: +rebuildMs.toFixed(2),
             chunkCells: 16*16*256, revision: w.revision };
  })()`);
  console.log('C 微基准:', JSON.stringify(micro));

  console.log('=== 场景 B：播放中动画搭建（World.update 逐格路径，800 块 @80块/秒） ===');
  await ev(setupScene);
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.play();
    // 播放 1s 后注入动画搭建（模拟 generate_structure animated 事件）
    setTimeout(()=>{
      const w = p.world;
      const blocks = [];
      // 14x14 两层围墙+填充 ≈ 784 块，集中在少数区块
      for (let x=0;x<14;x++) for (let z=0;z<14;z++) {
        blocks.push({x:x, y:11, z:z, type:1});
        if (x===0||x===13||z===0||z===13) blocks.push({x:x, y:12, z:z, type:2});
      }
      window.__rebuildCount = 0;
      const orig = w._rebuildChunk.bind(w);
      w._rebuildChunk = (k)=>{ window.__rebuildCount++; return orig(k); };
      w.buildStructureAnimated(blocks, 80);
    }, 1000);
    return true;
  })()`);
  await sleep(1200);
  const b1 = await ev('window.__sampleFrames(8000)');
  const rc = await ev('window.__rebuildCount');
  await ev('window._cutPlayer.pause();');
  console.log('B 帧间隔:', JSON.stringify(stats(b1)), ' rebuild 次数:', rc);

  console.log('=== 场景 B CPU 画像（Profiler，重跑一次动画搭建） ===');
  await send('Profiler.enable');
  await send('Profiler.setSamplingInterval', { interval: 200 });
  await send('Profiler.start');
  await ev(setupScene);
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.play();
    setTimeout(()=>{
      const w = p.world;
      const blocks = [];
      for (let x=0;x<14;x++) for (let z=0;z<14;z++) {
        blocks.push({x:x, y:11, z:z, type:1});
        if (x===0||x===13||z===0||z===13) blocks.push({x:x, y:12, z:z, type:2});
      }
      w.buildStructureAnimated(blocks, 80);
    }, 500);
    return true;
  })()`);
  await sleep(6000);
  const prof = await send('Profiler.stop');
  await ev('window._cutPlayer.pause();');
  // 解析热点：按 self time 排序
  const nodes = prof.result.profile.nodes || [];
  const deltas = prof.result.profile.timeDeltas || [];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const self = new Map();
  let total = 0;
  for (let i = 0; i < deltas.length; i++) {
    const id = prof.result.profile.samples[i];
    total += deltas[i];
    const n = byId.get(id);
    if (!n) continue;
    const name = n.callFrame.functionName || '(anonymous)';
    const url = (n.callFrame.url || '').replace(/.*\//, '');
    const key = name + ' @' + url + (n.callFrame.lineNumber >= 0 ? ':' + (n.callFrame.lineNumber + 1) : '');
    self.set(key, (self.get(key) || 0) + deltas[i]);
  }
  const top = [...self.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15)
    .map(([k, v]) => k + '  ' + (v / 1000).toFixed(0) + 'ms  ' + (100 * v / total).toFixed(1) + '%');
  console.log('CPU 热点 top15（self time）:');
  top.forEach(t => console.log('  ' + t));

  if (exs.length) { console.log('页面异常:', JSON.stringify(exs.slice(0, 5), null, 2)); }
  edge.kill();
  process.exit(0);
})().catch((e) => { console.error('PROBE FAIL', e); process.exit(1); });
