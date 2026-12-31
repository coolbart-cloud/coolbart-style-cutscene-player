/**
 * P247-flow — 第247轮 B8·7-1「汇流范围带」判据
 *
 * 缺口原文（手册 §11.7 / D-7）：汇流图不画汇流范围 —— 用户看不出「这段动作会被哪个汇流接管」。
 *
 * 口径（不是拍脑袋，由两处既有单源推得）：
 *   · 时间窗 = max(C.duration || 1.5, 3.0)     ← js/cut-player.js `_nearestConvergeNode`
 *   · 成员集 = group 优先、'all' → 全部轨       ← js/cut-player.js `_convergeMemberIds`
 *   ⇒ 带画在**每个成员所在的人物泳道**上。
 *     画全宽会把非成员泳道也染上（与成员集冲突 = 谎报范围）；
 *     只画 lane 0 则与汇流节点自身位置重复（零信息量）。两种都不成立。
 *
 * 判据：
 *   P* 纯函数数据层；D* SVG DOM 层（rect 的 x/width 逐位等于公式）
 *   S* 源码接线层（绘制真的消费纯函数）
 *
 * 先在 7-1 未实现的 html 上跑过（红：无 computeConvergeBands / 无 rect[data-converge]）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9446;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

// 【第280轮·去镜像】期望值不再抄产品单源。几何一律读 window._flowGeom（产品 cut-player.html:8044 暴露的同一批常量对象），
//   时间一律读 window._flowTimeOf（产品的唯一 time 读取口，含暂存层叠加）。
//   此处只保留**规格值** SPEC —— 规格是需求（手册 §3.3：60px/s、130px 标签区、120px 泳道），
//   与「实现取什么值」是两件事：产品改实现（如改成 80px/s 但规格未改）由规格锚定抓住，
//   产品合法重构常量名则判据自动跟随、不产生假红。原写法见 归档/备份-2026-10-21-探针接线/P247-flow.cjs:46。
const SPEC = { PPS: 60, LEFT: 130, LANE_H: 120 };

(async () => {
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok(/function computeConvergeBands\s*\(/.test(htmlSrc),
    'S1 【7-1】存在纯函数 computeConvergeBands', '');
  ok(/window\._computeConvergeBands\s*=/.test(htmlSrc),
    'S2 【7-1】纯函数有可测性出口', '');
  ok(/data-converge/.test(htmlSrc),
    'S3 【7-1】SVG 带带 data-converge 标记（DOM 可断言的前提；全库此前零命中）', '');
  // ★ 必须带分号：函数定义是 `function computeConvergeBands(p) {`，不含 ");"
  //   否则「定义存在但没人调用」也会被判绿（与 minimap S3 同一个陷阱）
  ok(/computeConvergeBands\(\s*p\s*\)\s*;/.test(htmlSrc),
    'S4 【7-1】renderFlowGraph 真的调用纯函数（存在不调用 = 死代码）',
    (htmlSrc.match(/computeConvergeBands\([^)]*\)/g) || []).join(' | '));

  const profile = path.join(os.tmpdir(), 'voxel-edge-b8f-' + PORT);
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
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'Z0 页面就绪', String(ready));
  if (ready !== true) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2)); edge.kill(); process.exit(1); }
  ok(exs.length === 0, 'Z1 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════ 前置：三轨 + 汇流(group=A,B, duration=6) + 一个动作 ══════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [-4, 15, 0]);
    p.addTrack('hero', [4, 15, 0]);
    p.addTrack('hero', [0, 15, 8]);
    p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    const conv = p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:6.0 }, 1.0);
    window._refreshAll();
    return { convId: conv ? conv.id : null, tracks: p.tracks.map(t => t.id) };
  })()`);
  ok(setup && setup.convId && setup.tracks.length === 3, 'P0 前置：三轨 + 汇流建成', JSON.stringify(setup));

  const fn = await ev('(()=>typeof window._computeConvergeBands)()');
  ok(fn === 'function', 'P1 【7-1】纯函数已挂到 window（未实现时本条红）', String(fn));

  const bands = await ev(`(()=>{
    if (typeof window._computeConvergeBands !== 'function') return { missing: true };
    return { b: window._computeConvergeBands(window._cutPlayer) };
  })()`);
  const B = (bands && bands.b) || [];

  ok(!(bands && bands.missing) && B.length === 2,
    'P2 【7-1】只给成员轨出带：group=A,B + 三轨 ⇒ 2 条（不是 3 条全宽）',
    JSON.stringify(bands && bands.missing ? 'function missing' : B.length));
  // ★ 非空前置：下列 every() 必须先钉 B.length，否则空数组恒真（本轮已踩过）
  const nb = B.length > 0;
  ok(nb && B.every(x => x.convergeId === (setup && setup.convId)),
    'P3 【7-1】每条带都归属同一汇流（convergeId 未串号）', JSON.stringify(nb ? B.map(x => x.convergeId) : 'B 为空'));
  ok(B.map(x => x.trackId).sort().join(',') === 'A,B',
    'P4 【7-1】成员集与 _convergeMemberIds 同源（group 优先）', JSON.stringify(B.map(x => x.trackId)));
  ok(nb && B.every(x => x.start === 1 && x.duration === 6),
    'P5 【7-1】时间窗 = max(duration,3.0)：duration=6 ⇒ 起 1s、长 6s',
    JSON.stringify(nb ? B.map(x => [x.start, x.duration]) : 'B 为空'));
  ok(nb && B.every(x => x.radius === 12),
    'P6 【7-1】带标注的半径取自节点（未设时须为 8，与 isConvergeAction 同值）',
    JSON.stringify(nb ? B.map(x => x.radius) : 'B 为空'));

  // 接管窗的下界：duration 小到 1.0 时必须被 3.0 托底（与 _nearestConvergeNode 逐字一致）
  const win = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const out = [];
    for (const d of [1.0, 3.0, 6.0, null]) {
      c.duration = d;
      const b = window._computeConvergeBands(p);
      out.push({ d, duration: b.length ? b[0].duration : null });
    }
    c.duration = 6.0;
    return out;
  })()`);
  ok(Array.isArray(win) && win[0].duration === 3 && win[1].duration === 3 && win[2].duration === 6 && win[3].duration === 3,
    'P7 【7-1】duration=1.0/3.0/6.0/缺省 ⇒ 3/3/6/3（max(duration||1.5,3.0) 逐字一致，不许"改进"公式）',
    JSON.stringify(win));

  // 半径缺省 8：与 isConvergeAction（js/cut-player.js:2921）和 macro-system.js:1670 同值
  const rdef = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    c.radius = null;
    const b = window._computeConvergeBands(p);
    c.radius = 12;
    return b.length ? b[0].radius : null;
  })()`);
  ok(rdef === 8, 'P8 【7-1】未设半径时标 8（三处同值：判定 / 小地图 / 执行层）', String(rdef));

  // group='all' ⇒ 全部轨各一条（成员解析用单源，不在绘图里另写）
  const allB = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    c.group = 'all';
    const b = window._computeConvergeBands(p);
    c.group = 'A,B';
    return { n: b.length, ids: b.map(x => x.trackId) };
  })()`);
  ok(allB && allB.n === 3, 'P9 【7-1】group=all ⇒ 三轨各一条（与 _convergeMemberIds 的 all 展开同源）', JSON.stringify(allB));

  // ══════════ G · 规格锚定（唯一允许写死数字的地方）══════════
  //   为什么必须有这一段：下面 D2/D3/D4 的期望值全读产品接口，若无锚定就成了自证（产品怎么定都绿）。
  //   分工：G 段断言「需求值」（手册 §3.3，改需求必须同步改这里）；D 段断言「渲染 == 产品单源」（单源性质）。
  const GEO = await ev(`(()=>{ const g = window._flowGeom; return g ? { LEFT:g.LEFT, PPS:g.PPS, LANE_H:g.LANE_H, NODE_H:g.NODE_H, NODE_PAD:g.NODE_PAD, RIGHT_PAD:g.RIGHT_PAD, ROW_GUTTER:g.ROW_GUTTER } : null; })()`);
  ok(!!GEO && GEO.PPS === SPEC.PPS && GEO.LEFT === SPEC.LEFT && GEO.LANE_H === SPEC.LANE_H,
    'G1 【规格锚定】几何单源 == 手册 §3.3 规格（' + SPEC.PPS + 'px/s / ' + SPEC.LEFT + 'px 标签区 / ' + SPEC.LANE_H + 'px 泳道）',
    JSON.stringify(GEO));
  if (!GEO) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2)); edge.kill(); process.exit(1); }

  // ══════════ D · SVG DOM：rect 的 x/width 必须逐位等于公式 ══════════
  await ev(`document.getElementById('expandFlowBtn').click()`);
  await sleep(800);
  const dom = await ev(`(()=>{
    const svg = window._flowSvg;
    if (!svg) return { err: 'no svg' };
    const rs = [].slice.call(svg.querySelectorAll('rect[data-converge]'));
    const texts = [].slice.call(svg.querySelectorAll('text[data-converge-label]'));
    return {
      n: rs.length,
      rects: rs.map(r => ({ x: +r.getAttribute('x'), y: +r.getAttribute('y'),
                             w: +r.getAttribute('width'), h: +r.getAttribute('height'),
                             id: r.getAttribute('data-converge') })),
      labels: texts.map(t => (t.textContent || '').trim()),
      laneSum: rs.reduce((m, r) => (m[r.getAttribute('data-converge')] = (m[r.getAttribute('data-converge')] || 0) + 1, m), {}),
    };
  })()`);

  ok(dom && !dom.err && dom.n === 2,
    'D1 【7-1】SVG 里出现 2 条 data-converge 带（此前全库零命中 ⇒ 用户完全看不见范围）', JSON.stringify(dom && (dom.err || dom.n)));
  // 期望值全部来自产品单源：start 走 _flowTimeOf（唯一 time 读取口），比例/标签区/泳道走 _flowGeom
  const convT = await ev(`(()=>{ const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n => n.id === ${JSON.stringify(setup && setup.convId)}); return window._flowTimeOf(c); })()`);
  const expX = GEO.LEFT + convT * GEO.PPS;              // start 由产品给定（setup 里是 1s）
  const expW = 6 * GEO.PPS;                             // duration=6s（用例输入，不是产品常量）
  const expH = GEO.LANE_H - GEO.ROW_GUTTER;             // 带高 = 泳道高 - 行间距（与 cut-player.html:12103 同源）
  // ★ 必须显式要求非空：空数组的 every() 恒为 true，否则「一条带都没有」会被判成通过
  const hasRects = !!(dom && Array.isArray(dom.rects) && dom.rects.length > 0);
  ok(hasRects && dom.rects.every(r => Math.abs(r.x - expX) < 0.51),
    'D2 【7-1】带左缘 x = _flowGeom.LEFT + _flowTimeOf(node)*_flowGeom.PPS = ' + expX,
    JSON.stringify({ n: dom && Array.isArray(dom.rects) ? dom.rects.length : dom, xs: dom && Array.isArray(dom.rects) ? dom.rects.map(r => r.x) : null, convT, geo: GEO }));
  ok(hasRects && dom.rects.every(r => Math.abs(r.w - expW) < 0.51),
    'D3 【7-1】带宽度 width = 接管窗秒数*_flowGeom.PPS = ' + expW,
    JSON.stringify({ n: dom && Array.isArray(dom.rects) ? dom.rects.length : dom, ws: dom && Array.isArray(dom.rects) ? dom.rects.map(r => r.w) : null }));
  ok(hasRects && dom.rects.every(r => Math.abs(r.h - expH) < 0.51),
    'D4 【7-1】带高度贴合人物泳道（_flowGeom.LANE_H - _flowGeom.ROW_GUTTER = ' + expH + '），不是压到别的泳道',
    JSON.stringify({ n: dom && Array.isArray(dom.rects) ? dom.rects.length : dom, hs: dom && Array.isArray(dom.rects) ? dom.rects.map(r => r.h) : null }));
  ok(hasRects && dom.rects.every(r => r.id === (setup && setup.convId)),
    'D5 【7-1】两带的 data-converge 都等于汇流节点 id（可据此点选/追溯）',
    JSON.stringify(dom && Array.isArray(dom.rects) ? dom.rects.map(r => r.id) : dom));
  ok(dom && dom.labels && dom.labels.length === 2 && dom.labels.every(t => /A,B|半径|12/.test(t)),
    'D6 【7-1】带上标注成员与半径（用户要知道"这条带是谁、多大"）', JSON.stringify(dom && dom.labels));

  // 改半径 / 改成员 ⇒ 带必须跟着变（证明是现算，不是一次性画死）
  const live = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const before = { w: 0, n: 0 };
    const svg = window._flowSvg;
    before.n = svg.querySelectorAll('rect[data-converge]').length;
    before.w = +svg.querySelector('rect[data-converge]').getAttribute('width');
    c.duration = 2.0;                       // 2 > 1.5 但 < 3.0 ⇒ 窗仍 3.0
    window.renderFlowGraph ? window.renderFlowGraph() : null;
    const svg2 = window._flowSvg;
    const mid = { n: svg2.querySelectorAll('rect[data-converge]').length,
                  w: +svg2.querySelector('rect[data-converge]').getAttribute('width') };
    c.group = 'B';                          // 只留一个成员 ⇒ 带减到 1 条
    c.duration = 6.0;
    window.renderFlowGraph ? window.renderFlowGraph() : null;
    const svg3 = window._flowSvg;
    const after = { n: svg3.querySelectorAll('rect[data-converge]').length,
                    w: +svg3.querySelector('rect[data-converge]').getAttribute('width') };
    c.group = 'A,B';
    window.renderFlowGraph ? window.renderFlowGraph() : null;
    return { before, mid, after };
  })()`);
  ok(live && live.mid && live.mid.n === 2 && Math.abs(live.mid.w - 3 * GEO.PPS) < 0.51,
    'D7 【7-1】duration 2.0 ⇒ 带宽变 3.0s*' + GEO.PPS + '=' + (3 * GEO.PPS) + '（接管窗托底，现算而非画死）', JSON.stringify(live && live.mid));
  ok(live && live.after && live.after.n === 1 && Math.abs(live.after.w - 6 * GEO.PPS) < 0.51,
    'D8 【7-1】成员改成 B ⇒ 带减为 1 条且宽回 6s*' + GEO.PPS + '=' + (6 * GEO.PPS) + '（成员集现算）', JSON.stringify(live && live.after));

  // D7/D8 期间共强制重绘 3 次，任何一次抛异常都会进 exs —— 这里统一收口
  ok(exs.length === 0,
    'D9 【7-1】整轮无未捕获异常（含 3 次强制重绘；与 minimap E1 同一类断言）',
    JSON.stringify(exs.slice(0, 3)));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
