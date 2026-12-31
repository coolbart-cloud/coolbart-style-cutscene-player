#!/usr/bin/env node
// 【第34轮·工单J 运行时取证】主页面 12 预设 anchor 是否真的落进播放器时间轴
//   链路同 _probe_index_preset.cjs（index.html → preset-btn → generateBtn → iframe 导入），
//   审计目标改为：iframe 内 player.tracks 的镜头节点 anchor 字段。
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/index.html';
const PORT = 9755 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

const AUDIT = `(()=>{
  const f = document.getElementById('cutPlayerFrame');
  if (!f || !f.contentWindow) return { err: 'no-frame' };
  const p = f.contentWindow._cutPlayer;
  if (!p || !p.tracks) return { err: 'no-player' };
  const out = [];
  // 镜头有两个落点：cameraTrack.nodes（自由镜头/指令卡）与 tracks[].nodes（挂载镜头的动作节点）
  const ct = p.cameraTrack;
  const ctNodes = ct && Array.isArray(ct.nodes) ? ct.nodes : [];
  for (const n of ctNodes) {
    if (!n) continue;
    if (n.anchor || n.shotType) out.push({ src: 'cam', track: 'camera', time: n.time, shot: n.shotType || null, anchor: n.anchor || null });
  }
  for (const t of p.tracks) {
    for (const n of (t.nodes || [])) {
      if (!n) continue;
      if (n.anchor || n.shotType) out.push({ src: 'act', track: t.id, time: n.time, shot: n.shotType || null, anchor: n.anchor || null });
    }
  }
  return { tracks: p.tracks.length, camTrack: ctNodes.length, cams: out.length, withA: out.filter(x => x.anchor).length, list: out };
})()`;

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-pa-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('index.html')); if (page) break; }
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
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 90000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(8000);

  const uiReady = await ev('(()=>document.querySelectorAll(".preset-btn").length + "|" + !!document.getElementById("generateBtn"))()');
  console.log('父页 UI:', uiReady);
  if (!String(uiReady).startsWith('12|true')) { console.log('父页未就绪', exs.slice(0, 3)); edge.kill(); process.exit(1); }

  // 12 预设清单走共享真源（判据/preset-list.cjs），勿在此再写一份副本。
  const { PRESETS_12: PRESETS_ALL } = require('./preset-list.cjs');
  // --only=a,b 只跑指定预设；--fresh 每个预设重启页面（避免 cameraTrack 跨预设累积）
  const argv = process.argv.slice(2);
  const onlyArg = (argv.find(a => a.startsWith('--only=')) || '').slice(7);
  const PRESETS = onlyArg ? onlyArg.split(',').map(s => s.trim()).filter(Boolean) : PRESETS_ALL;
  const FRESH = argv.includes('--fresh');

  const waitFrame = async (ms = 25000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      const ok = await ev(`(()=>{ const f=document.getElementById('cutPlayerFrame'); if(!f||!f.contentWindow) return false; const p=f.contentWindow._cutPlayer; return !!(p && p.tracks && p.tracks.length); })()`);
      if (ok === true) return true;
      await sleep(400);
    }
    return false;
  };

  console.log('\n预设'.padEnd(24) + '本轮新增镜头  新增带anchor  值分布');
  const rows = [];
  let first = true;
  let prevTotal = 0;
  for (const pid of PRESETS) {
    if (FRESH) {
      // 每个预设重置页面：cameraTrack 在同一 iframe 内跨预设累积，差集会错位（第34轮实证：
      //   conversation 在全量跑中读成 0，单跑读成 2）。精确断言必须每轮重建页面。
      await send('Page.enable');
      await send('Page.navigate', { url: URL_ });
      await sleep(9000);
    }
    const before = await ev(AUDIT);
    const prevCams = before && !before.err ? before.cams : 0;
    await ev(`(()=>{ document.querySelector('.preset-btn[data-preset="${pid}"]').click(); return true; })()`);
    await sleep(300);
    await ev(`(()=>{ document.getElementById('generateBtn').click(); return true; })()`);
    await waitFrame();          // 每轮都确认 iframe 播放器存在（首轮创建、后续复用）
    await sleep(7000);          // 等导入重建场景 + 首个镜头节点落地
    first = false;
    const s = await ev(AUDIT);
    if (!s || s.err) { console.log(String(pid).padEnd(24) + '取数失败 ' + JSON.stringify(s)); rows.push({ pid, err: true }); continue; }
    // cameraTrack 可能跨预设累积，也可能整表重建 —— 两种情况都兼容：
    //   新长度 > 旧长度 ⇒ 取尾部差集；否则视为已重建，取全量。
    const fresh = (prevCams > 0 && s.cams > prevCams) ? s.list.slice(prevCams) : s.list;
    const dist = {};
    for (const c of fresh) if (c.anchor) dist[c.anchor] = (dist[c.anchor] || 0) + 1;
    const distStr = Object.entries(dist).map(([k, v]) => k + '×' + v).join(' ');
    console.log(String(pid).padEnd(24) + String(fresh.length).padStart(10) + String(fresh.filter(x => x.anchor).length).padStart(13) + '  ' + (distStr || '—'));
    rows.push({ pid, cams: fresh.length, withA: fresh.filter(x => x.anchor).length });
    prevTotal = s.cams;
  }

  console.log('\n=== 汇总 ===');
  console.log('带 anchor:', rows.filter(r => !r.err && r.withA > 0).map(r => `${r.pid}(${r.withA})`).join(' ') || '无');
  console.log('无 anchor:', rows.filter(r => !r.err && r.withA === 0).map(r => r.pid).join(' ') || '无');
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('PROBE ERROR', e); process.exit(3); });
