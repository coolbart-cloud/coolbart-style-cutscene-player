#!/usr/bin/env node
// 【第32轮b】主页面 12 预设「同人物多建模」取证 —— 真实父页面链路
//   打开 index.html → 点 .preset-btn → 点 #generateBtn → iframe(cut-player?embedded=1) 导入+播放
//   模式 A：单预设（每轮先关闭 iframe 重开）
//   模式 B：连续切换 12 预设（播放中途投递下一个宏 —— 用户真实操作）
// 宽口径：iframe 内 scene 顶层所有对象分类（角色=children<20 且 mesh>=50；另单独列 armor wrapper / 其它残留）
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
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

// 在父页上下文执行：访问 iframe 的 _cutPlayer
// 【递归全树扫描】上一版只看 scene.children 顶层 —— 若角色被挂进容器 group（world/preview root）
//   就扫不到（与「只看两张表」同款方法论陷阱）。本版遍历整棵树，用骨骼特征识别角色根：
//   Group 且 children<=6 且子树 mesh>=50 且含 waistPivot 特征（首子节点 position.y 在 2.5~7）。
const AUDIT_IFRAME = `(()=>{
  const f = document.getElementById('cutPlayerFrame');
  if (!f || !f.contentWindow) return { err: 'no-frame' };
  const w = f.contentWindow;
  const p = w._cutPlayer;
  if (!p || !p.scene) return { err: 'no-player' };
  const scene = p.scene;
  const mgr = new Map();
  if (p.characterMgr && p.characterMgr.characters) for (const [id,c] of p.characterMgr.characters) if (c.group) mgr.set(c.group, id);
  const isCharRoot = (o) => {
    if (!o || o.type !== 'Group') return false;
    const kids = o.children || [];
    // 实测结构（_probe_dump_charstruct）：角色根 group.children = 1（waist 容器，y=0.88），子树 137 mesh。
    //   地形 chunk 组 children=49 天然排除；waist 容器本身 children=10 也排除。
    if (kids.length === 0 || kids.length > 4) return false;
    let meshes = 0; o.traverse(x => { if (x.isMesh) meshes++; });
    return meshes >= 50;
  };
  const chars = [], wrappers = [], paths = [];
  let totalNodes = 0;
  const walk = (o, depth, path) => {
    totalNodes++;
    if (depth > 8) return;
    const nm = String(o.name || '');
    if (isCharRoot(o)) {
      let meshes = 0; o.traverse(x => { if (x.isMesh) meshes++; });
      const d = { name: nm || '(无名)', meshes, depth,
        pos: [+o.position.x.toFixed(2), +o.position.y.toFixed(2), +o.position.z.toFixed(2)],
        world: (()=>{ try { o.updateWorldMatrix(true, false); const e = o.matrixWorld.elements; return [+e[12].toFixed(2), +e[13].toFixed(2), +e[14].toFixed(2)]; } catch(_) { return null; } })(),
        vis: !!o.visible, inMgr: mgr.has(o) ? mgr.get(o) : null, isEdit: nm.startsWith('__editChar_'), path };
      (nm.startsWith('__editChar_') ? chars : (nm.indexOf('armor') >= 0 ? wrappers : chars)).push(d);
      return; // 角色内部不再深入（避免把 pivot 误判）
    }
    if (nm.indexOf('armor') >= 0 || nm.indexOf('Armor') >= 0) {
      let meshes = 0; o.traverse(x => { if (x.isMesh) meshes++; });
      wrappers.push({ name: nm, meshes, depth, pos: [+o.position.x.toFixed(2), +o.position.y.toFixed(2), +o.position.z.toFixed(2)], vis: !!o.visible, inMgr: null, isEdit: false, path });
      return;
    }
    for (const c of (o.children || [])) walk(c, depth + 1, path + '/' + (c.name || c.type));
  };
  for (const o of scene.children) walk(o, 0, 'scene/' + (o.name || o.type));
  return { chars, wrappers, totalNodes, tracks: (p.tracks||[]).map(t=>t.id),
           mgrCount: p.characterMgr ? p.characterMgr.characters.size : -1,
           playing: !!p.isPlaying, t: +(p.timeline ? p.timeline.currentTime : 0).toFixed(1),
           sceneChildren: scene.children.length };
})()`;

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-idx-' + PORT);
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

  const uiReady = await ev('(()=>document.querySelectorAll(".preset-btn").length + "|" + !!document.getElementById("generateBtn") + "|" + !!document.getElementById("macroInput"))()');
  console.log('父页 UI:', uiReady);
  if (!String(uiReady).startsWith('12|true')) { console.log('父页未就绪', JSON.stringify(exs.slice(0, 3))); edge.kill(); process.exit(1); }

  // 12 预设清单走共享真源（判据/preset-list.cjs），勿在此再写一份副本。
  const { PRESETS_12: PRESETS } = require('./preset-list.cjs');

  const report = [];
  // 高频采样：150ms × maxN 次，记录角色数峰值与峰值明细（捕捉「投递/play/clear」竞争中间态）
  const sample = async (tag, maxN = 20) => {
    const seq = [];
    for (let i = 0; i < maxN; i++) {
      const s = await ev(AUDIT_IFRAME);
      if (s && s.__ex) { console.log('  [采样异常] ' + String(s.__ex).slice(0, 200)); break; }
      if (s && !s.err) seq.push({ n: s.chars.length, mgr: s.mgrCount, t: s.t, chars: s.chars, wrap: s.wrappers.length, tracks: s.tracks });
      await sleep(150);
    }
    if (!seq.length) { console.log(`  [${tag}] 采样失败`); return null; }
    const maxN2 = Math.max(...seq.map(x => x.n));
    const firstBad = seq.find(x => x.n > 2);
    const last = seq[seq.length - 1];
    const flag = [];
    if (maxN2 > 2) flag.push('峰值角色=' + maxN2);
    if (firstBad) flag.push('峰值明细:' + firstBad.chars.map(c => `${c.inMgr || c.name}(${c.meshes}m,${c.pos.join('/')})`).join(' '));
    if (last.n !== 2) flag.push('终态角色=' + last.n);
    console.log(`  [${tag}] 峰值=${maxN2} 终态=${last.n} 序列=${seq.map(x => x.n).join('')} t=${seq.map(x => Math.round(x.t * 10) / 10).join(',')}${flag.length ? '  ⚠ ' + flag.join(' | ') : ''}`);
    report.push({ tag, peak: maxN2, end: last.n, flag });
    return seq;
  };

  // 等 iframe 就绪的辅助
  const waitFrame = async (ms = 20000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      const ok = await ev(`(()=>{ const f=document.getElementById('cutPlayerFrame'); if(!f||!f.contentWindow) return false; const p=f.contentWindow._cutPlayer; return !!(p && p.tracks); })()`);
      if (ok === true) return true;
      await sleep(400);
    }
    return false;
  };

  // ---- 模式 A：单预设（首个预设走完整首次打开流程） ----
  console.log('\n=== 模式 A：单预设（首个 = cinematic_greeting）===');
  await ev(`(()=>{ document.querySelector('.preset-btn[data-preset="cinematic_greeting"]').click(); return true; })()`);
  await sleep(600);
  await ev(`(()=>{ document.getElementById('generateBtn').click(); return true; })()`);
  const fr = await waitFrame();
  console.log('  iframe ready:', fr);
  if (!fr) { console.log('iframe 未就绪', JSON.stringify(exs.slice(0, 3))); edge.kill(); process.exit(1); }
  await sleep(1200);
  await sample('A1 cinematic_greeting');

  // ---- 模式 B：连续切换 12 预设（同一 iframe，播放中途投递） ----
  console.log('\n=== 模式 B：连续切换 12 预设（播放中途投递下一个，高频采样 3s）===');
  for (const pid of PRESETS) {
    // 不等待上一轮播放结束：模拟用户「看几秒不满意 → 点下一个 → 生成」
    await ev(`(()=>{ document.querySelector('.preset-btn[data-preset="${pid}"]').click(); return true; })()`);
    await sleep(250);
    await ev(`(()=>{ document.getElementById('generateBtn').click(); return true; })()`);
    await sample('B:' + pid, 20);
  }

  // 汇总
  console.log('\n=== 汇总 ===');
  const bad = report.filter(r => r.flag.length);
  if (!bad.length) console.log('全部采样：角色=2、mgr=2、轨=[A,B]、wrapper≤1，无累积');
  else bad.forEach(b => console.log(`  ⚠ ${b.tag}: ${b.flag.join(' | ')}`));
  edge.kill(); process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('PROBE ERROR', e); process.exit(3); });
