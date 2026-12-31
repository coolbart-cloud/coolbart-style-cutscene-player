#!/usr/bin/env node
// 【第32轮·决定性实验】遮挡法：同一时刻分别隐藏 A / 隐藏 B 截图对比
//   若隐藏 B 后画面「少掉一半方块」⇒ 交叠是两个不同角色（贴身站位的视觉错觉）
//   若隐藏 B 后画面几乎不变 ⇒ 交叠是同一角色身上的重复建模
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/index.html';
const PORT = 9715 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const OUT = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台/判据/';
  const profile = path.join(os.tmpdir(), 'voxel-edge-iso-' + PORT);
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
  let mid = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await sleep(8000);
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.result && r.result.data) fs.writeFileSync(OUT + name, Buffer.from(r.result.data, 'base64'));
  };
  // 主视口区域的像素差统计（裁剪 3D 视口区域，避免 UI 噪声）
  const crop = (name) => {
    const b = fs.readFileSync(OUT + name);
    return b;
  };

  await ev(`(()=>{ document.querySelector('.preset-btn[data-preset="cinematic_fight_25"]').click(); return true; })()`);
  await sleep(400);
  await ev(`(()=>{ document.getElementById('generateBtn').click(); return true; })()`);
  await sleep(6500);

  // 必须走数据层 track.visible：直接改 group.visible 会被 _applyHandProps 每帧写回 true（第29轮假绿同款陷阱）
  const SETVIS = (id, v) => `(()=>{ const f=document.getElementById('cutPlayerFrame'); const p=f.contentWindow._cutPlayer;
    const tr = (p.tracks||[]).find(t=>t.id==='${id}'); if (tr) { tr.visible = ${v}; }
    const c = p.characterMgr && p.characterMgr.get('${id}'); if (c && c.group) { c.group.visible = ${v}; }
    return true; })()`;

  // 0) 暂停——保证四张图同一时刻同一构图（上一版未暂停，两次截图间隔播放推进，不可比）
  await ev("(()=>{ const f=document.getElementById('cutPlayerFrame'); const p=f.contentWindow._cutPlayer; try{p.pause();}catch(e){} p.isPlaying=false; return true; })()");
  await sleep(600);
  // 1) 原始（两个都可见）
  await ev(SETVIS('A', true)); await ev(SETVIS('B', true));
  await sleep(500); await shot('r32-iso-both.png');
  // 2) 隐藏 B
  await ev(SETVIS('B', false)); await sleep(500); await shot('r32-iso-noB.png');
  // 3) 隐藏 A（B 可见）
  await ev(SETVIS('A', false)); await ev(SETVIS('B', true)); await sleep(500); await shot('r32-iso-noA.png');
  // 4) 都隐藏
  await ev(SETVIS('A', false)); await ev(SETVIS('B', false)); await sleep(500); await shot('r32-iso-none.png');
  // 恢复
  await ev(SETVIS('A', true)); await ev(SETVIS('B', true));

  console.log('四张截图完成：both / noB / noA / none');
  console.log(JSON.stringify(await ev(`(()=>{
    const f=document.getElementById('cutPlayerFrame'); const p=f.contentWindow._cutPlayer;
    const cs=[]; if (p.characterMgr) for (const [id,c] of p.characterMgr.characters) if (c.group) {
      let m=0; c.group.traverse(x=>{ if(x.isMesh) m++; });
      cs.push({ id, pos: [+c.group.position.x.toFixed(1), +c.group.position.y.toFixed(1), +c.group.position.z.toFixed(1)], meshes: m, vis: !!c.group.visible });
    }
    return { chars: cs, t: +(p.timeline?p.timeline.currentTime:0).toFixed(1) };
  })()`)));
  edge.kill(); process.exit(0);
})().catch((e) => { console.error('ERR', e); process.exit(3); });
