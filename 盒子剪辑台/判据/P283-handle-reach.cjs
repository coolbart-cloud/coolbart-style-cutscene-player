/**
 * P283 · 时间轴重叠区时长手柄可达性（第283轮 · D-24）
 *
 * 修的是什么：D-24「动作时间重叠时，前一个节点的右缘时长手柄被后渲染节点覆盖 ⇒ 点不到」。
 *   第278轮已用 elementsFromPoint 实测确认，但因「涉 z 序策略」被挂起未修。
 *
 * 根因（本轮代码级定位）：`.tl-node` 带 `transform: translateY(-50%)`，
 *   **transform 会创建层叠上下文** ⇒ 子元素 `.tl-resize-handle{z-index:2}` 只在父节点内部有效，
 *   无法越过兄弟节点；兄弟间 z-index 全为 auto(0) ⇒ 纯按 DOM 顺序，「后渲染的 walk 块压住 wave 手柄」。
 *   同文件已有 `.tl-node.dragging{z-index:10}` 这一提升先例，缺的只是「选中态」也提升。
 *
 * 修法：`.tl-node.selected` 提 z-index。选中即代表「这是当前操作对象」，其手柄必须可达。
 *
 * 断言口径（行为，不数源码）：
 *   A1 前置：两块真重叠（几何矩形相交）
 *   A2 未选中时**确实不可达** —— 这是缺陷的正面复现，先钉住「症状真实存在」
 *   A3 真实鼠标点击前块未被遮挡的主体 ⇒ 该块进入 .selected
 *   A4 选中后手柄中心 elementsFromPoint **首选命中**该手柄
 *   A5 真拖 100px ⇒ duration 真变化（可达性不是「DOM 在就算过」，要能改数据）
 *   A6 对照组：不重叠的后块手柄本来就可达（负控制，证明 A4 不是采样偶然）
 *
 * 采样纪律：坐标一律取自真实 getBoundingClientRect 中心，且先断言坐标点在视口内。
 */
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9463;
const URL = 'http://localhost:5010/cut-player.html';

let pass = 0, fail = 0; const failures = [];
function ok(c, name, extra) { if (c) { pass++; console.log('PASS  ' + name); } else { fail++; failures.push(name + '  →  ' + (extra === undefined ? '' : extra)); console.log('FAIL  ' + name + '  →  ' + extra); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJson = (p) => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(ROOT, '判据', 'p283-profile-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,900', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((((m.params.exceptionDetails || {}).exception) || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (((r.result.exceptionDetails.exception) || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'Z0 页面就绪', String(ready));
  if (ready !== true) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2)); edge.kill(); process.exit(1); }
  ok(exs.length === 0, 'Z1 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // 前置：一轨两动作，时间重叠 0.5s。wave 1.0–3.0，walk 2.5–4.5
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 15, 0]);
    const a = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    const b = p.addNode('A', { type:'walk', duration:2, label:'walk' }, 2.5);
    window._refreshAll();
    return { a: a.id, b: b.id };
  })()`);
  ok(setup && setup.a && setup.b, 'P0 前置：两动作建成（wave 1.0–3.0 / walk 2.5–4.5，重叠 0.5s）', JSON.stringify(setup));
  await sleep(400);

  // 取几何：两块矩形 + 两块各自手柄的中心点
  const geo = await ev(`(()=>{
    const el = id => document.querySelector('#tlTracks .tl-node[data-node-id="'+id+'"]');
    const A = el('${setup.a}'), B = el('${setup.b}');
    if (!A || !B) return null;
    const ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect();
    const ha = A.querySelector('.tl-resize-handle'), hb = B.querySelector('.tl-resize-handle');
    const rh = h => h ? h.getBoundingClientRect() : null;
    const c = r => r ? { x: r.left + r.width/2, y: r.top + r.height/2 } : null;
    return { ra: {l:ra.left,r:ra.right,t:ra.top,b:ra.bottom,w:ra.width}, rb: {l:rb.left,r:rb.right,w:rb.width},
             handleA: c(rh(ha)), handleB: c(rh(hb)),
             selA: A.classList.contains('selected'), selB: B.classList.contains('selected') };
  })()`);
  const overlap = geo && geo.ra.r > geo.rb.l && geo.ra.l < geo.rb.r;
  ok(!!overlap, 'A1 前置：两矩形真重叠（几何相交，不是靠时间推断）', JSON.stringify(geo && { ra: geo.ra, rb: geo.rb }));

  // A2：未选中时前块手柄是否被覆盖（正面复现缺陷）
  const probe = (pt) => ev(`(()=>{
    const els = document.elementsFromPoint(${pt.x}, ${pt.y});
    return els.slice(0,4).map(e => e.tagName + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : ''));
  })()`);
  const hitA0 = await probe(geo.handleA);
  const topIsHandleA0 = Array.isArray(hitA0) && hitA0[0] && hitA0[0].indexOf('tl-resize-handle') >= 0;
  ok(topIsHandleA0 === false,
    'A2 【缺陷复现】未选中时，前块手柄中心的首选命中**不是**手柄（被后块压住）',
    JSON.stringify(hitA0));

  // A3：真实鼠标点击前块未被遮挡的主体（wave 左段 = 1.0–2.5 区间内）
  const bodyA = { x: geo.ra.l + Math.min(20, geo.ra.w * 0.3), y: geo.handleA.y };
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bodyA.x, y: bodyA.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bodyA.x, y: bodyA.y, button: 'left', clickCount: 1 });
  await sleep(500);
  const afterClick = await ev(`(()=>{
    const el = id => document.querySelector('#tlTracks .tl-node[data-node-id="'+id+'"]');
    const A = el('${setup.a}');
    return { selA: !!A && A.classList.contains('selected'), exists: !!A };
  })()`);
  ok(afterClick && afterClick.selA === true,
    'A3 真实鼠标点击前块主体 ⇒ 该块进入 .selected（选中入口可达）', JSON.stringify(afterClick));

  // A4：选中后手柄首选命中
  const geo2 = await ev(`(()=>{
    const A = document.querySelector('#tlTracks .tl-node[data-node-id="${setup.a}"]');
    const h = A && A.querySelector('.tl-resize-handle');
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width/2, y: r.top + r.height/2 };
  })()`);
  const hitA1 = await probe(geo2);
  const topIsHandleA1 = Array.isArray(hitA1) && hitA1[0] && hitA1[0].indexOf('tl-resize-handle') >= 0;
  ok(topIsHandleA1 === true,
    'A4 【D-24 修复判据】选中前块后，其手柄中心的首选命中**是**手柄（压过重叠的后块）',
    JSON.stringify(hitA1));

  // A6：对照组 —— 后块（不重叠的右段）手柄本来就可达。
  //   ★ 必须在 A5 拖拽**之前**取：D-24 未修时 A5 的 mousePressed 落在后块上会把它拖走，
  //     A2 阶段算出的旧坐标随即失效（首版就是这么写的，A6 假红成 tl-track-body）。
  const geoB = await ev(`(()=>{
    const B = document.querySelector('#tlTracks .tl-node[data-node-id="${setup.b}"]');
    const h = B && B.querySelector('.tl-resize-handle');
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width/2, y: r.top + r.height/2 };
  })()`);
  const hitB = await probe(geoB);
  const topIsHandleB = Array.isArray(hitB) && hitB[0] && hitB[0].indexOf('tl-resize-handle') >= 0;
  ok(topIsHandleB === true,
    'A6 对照组：后块手柄本来就命中（负控制，排除采样点本身错位）',
    JSON.stringify(hitB));

  // A5：真拖 100px ⇒ duration 真变化
  const durBefore = await ev(`(()=>{ const n = window._cutPlayer.findNode('${setup.a}'); return n ? n.duration : null; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geo2.x, y: geo2.y, button: 'left', clickCount: 1 });
  for (const dx of [20, 50, 80, 100]) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geo2.x + dx, y: geo2.y, button: 'left' });
    await sleep(60);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geo2.x + 100, y: geo2.y, button: 'left', clickCount: 1 });
  await sleep(500);
  const durAfter = await ev(`(()=>{ const n = window._cutPlayer.findNode('${setup.a}'); return n ? n.duration : null; })()`);
  ok(typeof durAfter === 'number' && Number.isFinite(durAfter) && Math.abs(durAfter - durBefore) > 0.3,
    'A5 真拖 100px ⇒ 前块 duration 真的变化（可达性落到数据，不是「DOM 在就算过」）',
    JSON.stringify({ durBefore, durAfter }));

  // （A6 对照组已在 A5 之前完成，见上）

  console.log('');
  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  ws.close(); edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})();
