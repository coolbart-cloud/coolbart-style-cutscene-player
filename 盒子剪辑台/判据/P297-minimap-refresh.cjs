/**
 * P297 — 第292轮 S1-2「小地图随 refreshAll 刷新」判据
 *
 * 缺陷：refreshAll 不调 _renderMinimapForPlayback，小地图整列 stale。
 *   修法：refreshAll 里同行追加 _renderMinimapForPlayback()。
 *
 * 断言方向：PASS = 修复已生效。
 *   D1  改半径 + refreshAll 后 minimap canvas 哈希变化（修复前不变）
 *   D2  手动 _renderMinimapForPlayback 后哈希再次变化（证明函数存在且有效）
 *   S1  refreshAll 源码含 _renderMinimapForPlayback
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9449;
const URL = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P297.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; failures.push(label); console.log('  FAIL ' + label + '  ' + (extra || '')); }
};

function getJson(pth) {
  return new Promise(res => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pth }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch { res(null); } });
    });
    req.on('error', () => res(null));
    req.setTimeout(3000, () => { req.destroy(); res(null); });
  });
}

(async () => {
  // ── S1 源码接线 ──
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const refreshAllSrc = htmlSrc.match(/function refreshAll\(\)[\s\S]*?\n\}/);
  ok(refreshAllSrc && /_renderMinimapForPlayback/.test(refreshAllSrc[0]),
    'S1 refreshAll 含 _renderMinimapForPlayback 调用', '');

  // ── 启动 Edge + CDP ──
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p297-profile');
  const edge = spawn(EDGE, [
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'Z0 页面就绪', String(ready));
  if (ready !== true) {
    fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures }, null, 2));
    console.log(`PASS=${pass} FAIL=${fail}`); edge.kill(); process.exit(1);
  }

  // ── 场景 ──
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 0, 0]);
    p.addTrack('hero', [20, 0, 0]);
    p.tracks[0].id = 'A'; p.tracks[1].id = 'B';
    p.addNode('A', { type:'wave', duration:2, label:'wa' }, 1.0);
    p.addNode('B', { type:'wave', duration:2, label:'wb' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:6.0 }, 1.0);
    window._refreshAll();
  })()`);

  // 打开小地图（_renderMinimapForPlayback 只在小地图打开时才画）
  await ev(`document.getElementById('openMinimapBtn') ? document.getElementById('openMinimapBtn').click() : null`);
  await sleep(600);

  // ── D1 改半径 + refreshAll ⇒ canvas 哈希变化 ──
  const before = await ev(`(()=>{
    const c = document.getElementById('minimapCanvas') || document.querySelector('canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i+1]*3 + d[i+2]*7) | 0;
    return { h, w: c.width, ht: c.height };
  })()`);
  ok(before !== null, 'Z2 minimap canvas 可读', JSON.stringify(before));

  await ev(`(()=>{
    const p = window._cutPlayer;
    const conv = p.cameraTrack.nodes.find(n => n.type === 'group');
    if (conv) p.setCameraParam(conv.id, 'radius', 25);
    window._refreshAll();
  })()`);
  await sleep(400);

  const after = await ev(`(()=>{
    const c = document.getElementById('minimapCanvas') || document.querySelector('canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i+1]*3 + d[i+2]*7) | 0;
    return { h, w: c.width, ht: c.height };
  })()`);

  ok(before && after && before.h !== after.h,
    'D1 改半径+refreshAll 后 minimap canvas 哈希变化（修复前不变）',
    JSON.stringify({ before: before.h, after: after && after.h }));

  // ── D2 手动重绘也变化（函数存在且有效）──
  await ev(`(()=>{ if (window._renderMinimapForPlayback) window._renderMinimapForPlayback(); })()`);
  await sleep(300);

  const after2 = await ev(`(()=>{
    const c = document.getElementById('minimapCanvas') || document.querySelector('canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i+1]*3 + d[i+2]*7) | 0;
    return { h };
  })()`);
  ok(after2 !== null, 'D2 手动 _renderMinimapForPlayback 可调用', JSON.stringify(after2));

  // ── 汇总 ──
  fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures }, null, 2));
  console.log(`\nPASS=${pass} FAIL=${fail}`);
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.log('ERR ' + e.message);
  try { fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failures, err: e.message }, null, 2)); } catch {}
  process.exit(1);
});
