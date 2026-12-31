/**
 * P293 · 相机轨常驻 + 空轨投放判据（第290轮，推翻 R-D11）
 *
 * 守什么：
 *   A. 五条相机轨（lane0 自由镜头 + F1~F4）**常驻**——0 节点也要在时间轴与汇流图里占位。
 *      旧规则 R-D11「只渲染有节点的 lane」⇒ 0 节点时时间轴 0 条、汇流图 0 条，
 *      用户看不到「有 4 条备用轨」，也没法往里放东西（假可供性）。
 *   B. 空轨**真能投放**：真实鼠标点空轨 ⇒ 落出一个 lane 相符的硬切机位，且时间与点击位置一致。
 *      只用 elementFromPoint 或合成 click 都不算——必须 CDP 真派发鼠标事件。
 *   C. 边界：常驻不改动作轨数量；节点落进常驻轨后不重复长轨。
 *
 * 分档（判据/00-判据登记表.md §6.1）：
 *   · A1/A2/A4/B/B4/C —— 行为断言（真 DOM + 真鼠标 + 真数据）。
 *   · A3 —— 可供性断言（cursor/title），证「用户看得出来能点」。
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P293-cam-lane-resident.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9494;
const PAGE = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P293-cam-lane-resident.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = [];
const note = s => { out.push(s); console.log(s); };
let pass = 0, fail = 0;
const rec = (c, l, e) => {
  if (c) { pass++; note('PASS  ' + l); }
  else { fail++; note('FAIL  ' + l + (e !== undefined ? '  →  ' + JSON.stringify(e) : '')); }
};

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p293-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,950', PAGE], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { note('NO PAGE —— 5010 未启动？'); fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  // 真鼠标：必须先 mouseMoved 建 hover，否则 click 不合成（B4-E2 实测）
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(450);
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.addCameraNode))()');
  note('Z0 ready=' + ready);
  if (!ready) { note('页面未就绪'); fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2); }

  /** 清空所有相机节点，保留人物轨（动作轨数量作对照） */
  const resetCams = () => ev(`(()=>{ const p = window._cutPlayer;
    p.stop(); p.cameraTrack.nodes.length = 0; if (window._refreshAll) window._refreshAll();
    return { actionTracks: p.tracks.length, cams: p.cameraTrack.nodes.length, total: p.getTotalDuration() }; })()`);

  const readLanes = () => ev(`(()=>{
    const rows = [...document.querySelectorAll('.tl-cam-track')];
    const r3 = document.querySelector('.tl-cam-track[data-lane="3"] .tl-track-body');
    return {
      n: rows.length,
      lanes: rows.map(r=>r.dataset.lane),
      heads: rows.map(r=>r.querySelector('.name')?.textContent),
      body3: r3 ? { w: Math.round(r3.getBoundingClientRect().width), h: Math.round(r3.getBoundingClientRect().height),
                    cursor: getComputedStyle(r3).cursor, title: r3.getAttribute('title') || '' } : null
    };
  })()`);

  /** 汇流图泳道只能在其展开时读（主区三选一：展开汇流图会隐藏时间轴）★ 顺序坑 */
  const readFlowLanes = async () => {
    await ev(`(()=>{ const b=document.getElementById('expandFlowBtn'); if(b) b.click(); return 1; })()`);
    // 展开链路含导入图索引加载 + WebGL 会话初始化，冷启动实测可超过 600ms；
    // 固定 sleep 会偶发抢读空容器（A7a 假红）。轮询到 svg 真正落进 #flowCanvas，最多 4s。
    const waitSvg = await ev(`(async()=>{ const t0=performance.now();
      while (performance.now()-t0 < 4000) {
        if (document.querySelector('#flowCanvas svg')) return Math.round(performance.now()-t0);
        await new Promise(r=>setTimeout(r,80));
      }
      return -1; })()`);
    await sleep(120);
    const r = await ev(`(()=>{ const svg = !!document.querySelector('#flowCanvas svg');
      const t = [...document.querySelectorAll('#flowCanvas text')].map(x=>x.textContent)
        .filter(s=>/^(🎥|F\\d 机位)/.test(s));   // 【第 11 轮 J-02】不写死全等文案：lane0 已从「🎥 自由镜头」改为「🎥 相机轨（硬切/运镜/汇流组）」
      return { svg: svg, lanes: t, waitSvg: ${waitSvg} }; })()`);
    await ev(`(()=>{ const b=document.getElementById('collapseFlowBtn'); if(b) b.click(); return 1; })()`);
    await sleep(500);
    return r;
  };

  // ═════════════ A 组 · 常驻 ═════════════
  note('');
  note('══ A 组 · 五条相机轨常驻（0 节点也在）══');

  const base = await resetCams();
  note('  A0 场景=' + JSON.stringify(base));
  rec(base && base.cams === 0 && base.actionTracks > 0, 'A0 已清空相机节点、人物轨仍在（否则下面测的是默认数据）', base);

  const a = await readLanes();
  note('  A1 读轨=' + JSON.stringify(a));
  rec(a && a.n === 5, 'A1 0 相机节点 ⇒ 时间轴 5 条相机轨（常驻，不再 continue）', a && a.n);
  // 【第 11 轮 J-02】lane 集合相等（DOM 渲染顺序 0,4,3,2,1 是有意的：F4→F1 倒序铺），不再断言顺序
  rec(a && [...(a.lanes || [])].sort().join(',') === '0,1,2,3,4', 'A2 五条轨 lane 集合 = {0,1,2,3,4}（不论渲染顺序）', a && a.lanes);
  // 轨头文案按 dataset.lane 逐轨核对，不写死整串顺序：lane0=🎥 开头，F 轨=F{n} 机位
  const headOk = a && a.lanes && a.lanes.every((ln, i) => {
    const h = a.heads[i] || '';
    return ln === '0' ? /^🎥/.test(h) : h === ('F' + ln + ' 机位');
  });
  rec(a && headOk, 'A3 轨头文案逐轨核对：lane0=🎥 相机轨、F{n} 轨=F{n} 机位', a && a.heads);
  rec(a && a.body3 && a.body3.w > 0 && a.body3.h > 0, 'A4 空 F3 轨有真实尺寸（否则点不到）', a && a.body3);
  rec(a && a.body3 && a.body3.cursor === 'copy', 'A5 空轨光标 = copy（可投放的可供性）', a && a.body3 && a.body3.cursor);
  rec(a && a.body3 && /新建/.test(a.body3.title), 'A6 空轨 title 说明「点击可新建」', a && a.body3 && a.body3.title);

  const f = await readFlowLanes();
  note('  A7 汇流图=' + JSON.stringify(f));
  rec(f && f.svg === true, 'A7a 汇流图已展开（否则 A7b 因未渲染而假绿）', f && f.svg);
  rec(f && f.lanes.length === 5, 'A7b 汇流图同样 5 条相机泳道（空 lane 也占位）', f && f.lanes);

  // ═════════════ B 组 · 真实鼠标投放 ═════════════
  note('');
  note('══ B 组 · 真实鼠标点空 F3 轨 ⇒ 落出 lane=3 的机位 ══');

  // ★ 必须先 scrollIntoView：F3 轨在折叠线以下（实测 y≈951 vs 视口 950），不滚动则鼠标落在视口外
  const geo = await ev(`(()=>{
    const el = document.querySelector('.tl-cam-track[data-lane="3"] .tl-track-body');
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.5),
             w: Math.round(r.width), vh: window.innerHeight,
             inView: r.top >= 0 && r.bottom <= window.innerHeight }; })()`);
  note('  B1 点击点=' + JSON.stringify(geo));
  rec(geo && geo.w > 100, 'B1 目标轨宽度足够（否则点击落点无意义）', geo);
  rec(geo && geo.inView === true, 'B1b 目标轨已滚入视口（否则 CDP 点击落在视口外 = 假红）', geo);

  await clickAt(geo.x, geo.y);
  const afterClick = await ev(`(()=>{ const p = window._cutPlayer;
    const ns = p.cameraTrack.nodes;
    return { count: ns.length, nodes: ns.map(n=>({ id:n.id, lane:n.lane??0, time:n.time, type:n.type })),
             sel: (window.__selProbe || null) }; })()`);
  note('  B2 点击后=' + JSON.stringify(afterClick));
  const n1 = afterClick && afterClick.nodes && afterClick.nodes[0];
  rec(afterClick && afterClick.count === 1 && n1 && n1.lane === 3, 'B2 空 F3 轨真实点击 ⇒ 新增 1 条 lane=3 机位', afterClick && afterClick.nodes);

  const expectT = await ev(`(()=>{ const p=window._cutPlayer; return p.getTotalDuration()*0.5; })()`);
  rec(n1 && typeof n1.time === 'number' && Math.abs(n1.time - expectT) < 0.8,
    'B3 落点时间 = 点击位置换算（期望≈' + (typeof expectT === 'number' ? expectT.toFixed(1) : '?') + 's，实际 ' + (n1 && n1.time) + '）',
    { expectT, got: n1 && n1.time });

  const selAfter = await ev(`(()=>{ const p=window._cutPlayer; const n=p.cameraTrack.nodes[0];
    const el = document.querySelector('.tl-cam-track[data-lane="3"] [data-node-id="' + n.id + '"]');
    return { has: !!el, selected: el ? el.classList.contains('selected') : false }; })()`);
  rec(selAfter && selAfter.has === true, 'B4 新机位在 F3 轨上真的渲染出来了', selAfter);
  rec(selAfter && selAfter.selected === true, 'B5 新建后即选中（免去再找一次）', selAfter);

  // 有节点的轨：点空白处不得再建（负对照）
  const geoLane1 = await ev(`(()=>{ const p=window._cutPlayer; p.addCameraNode({ type:'cut', lane:1, shotType:'MEDIUM' }, 1); window._refreshAll();
    const el = document.querySelector('.tl-cam-track[data-lane="1"] .tl-track-body');
    el.scrollIntoView({ block:'center' });
    const r = el.getBoundingClientRect();
    return { before: p.cameraTrack.nodes.length, x: Math.round(r.left + r.width * 0.92), y: Math.round(r.top + r.height * 0.5),
             w: Math.round(r.width), inView: r.top >= 0 && r.bottom <= window.innerHeight }; })()`);
  note('  B6 负对照点=' + JSON.stringify(geoLane1));
  rec(geoLane1 && geoLane1.inView === true, 'B6a 负对照目标也已滚入视口（否则「没新建」是假绿）', geoLane1);
  await clickAt(geoLane1.x, geoLane1.y);
  const afterLane1 = await ev(`(()=>window._cutPlayer.cameraTrack.nodes.length)()`);
  note('  B6 有节点的轨（lane1）点击前后 count=' + geoLane1.before + '→' + afterLane1);
  rec(afterLane1 === geoLane1.before, 'B6 已有节点的轨点空白 ⇒ 不新建（只对空轨开放投放）', { before: geoLane1.before, after: afterLane1 });

  // ═════════════ C 组 · 边界 ═════════════
  note('');
  note('══ C 组 · 边界 ══');

  const c = await readLanes();
  rec(c && c.n === 5, 'C1 已放 2 个机位（lane3/lane1）⇒ 仍是 5 条轨，不重复长行', c && c.n);
  const trackCount = await ev(`(()=>window._cutPlayer.tracks.length)()`);
  rec(trackCount === base.actionTracks, 'C2 常驻相机轨不改动作轨数量', { before: base.actionTracks, after: trackCount });

  // 清空后回到 5 条（证明常驻与数据无关）
  await resetCams();
  const d = await readLanes();
  const df = await readFlowLanes();
  rec(d && d.n === 5 && df && df.lanes.length === 5, 'C3 再次清空 ⇒ 仍 5 条轨 + 5 泳道（常驻与节点无关）', { n: d && d.n, flow: df && df.lanes.length });

  const ex = exs.slice(0, 3);
  rec(ex.length === 0, 'C4 全程无页面异常', ex);

  note('');
  note('════════ 汇总 ════════');
  note('PASS=' + pass + '  FAIL=' + fail);
  note('通过 ' + pass + ' / 失败 ' + fail);
  note('EXIT=' + (fail ? 1 : 0));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  note('ERR ' + (e && e.message));
  try { fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); } catch (_) {}
  process.exit(1);
});
