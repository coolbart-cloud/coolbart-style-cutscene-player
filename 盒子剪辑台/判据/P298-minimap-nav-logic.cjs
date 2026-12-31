/**
 * P298 — 第297轮「小地图里的导航缩略图」联动手感判据
 *
 * 守什么：
 *   N1/N2  拖取景框：框跟手同向移动（旧版用 -u/-v，和主图平移同号，框往鼠标反方向跑）
 *   N3     框外点击跳转后再拖：中心落在点击点并按同向位移
 *   N4     拖角缩放：对角固定、被拖角跟手（旧版中心对称缩放会把对角推走）
 *   N5     滚轮：每次 zoom ×1.2，跨度按 1/1.2 缩（旧版用 newZoom 除当前跨度导致二次放大）
 *   N6     滚轮锚点：鼠标下的世界点在缩放后仍在同一相对位置
 *   N7     中心夹在全区框内，拖出边界时取景框不消失
 *   N8     只认左键；右键按下不改视野/不锁手动
 *   N9     hover 光标区分拖框/拖角/图外；双击与「⌖ 全图」仍复位跟随
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P298-minimap-nav-logic.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9458;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; failures.push(label); console.log('  FAIL ' + label + '  ' + (extra === undefined ? '' : JSON.stringify(extra))); }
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
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
  ok(/function clampNavCenter\(/.test(htmlSrc) && /navCornerList\(/.test(htmlSrc),
    'S1 导航框跟手/对角缩放辅助函数已接线', '');

  const profile = path.join(os.tmpdir(), 'voxel-tmp-p298-profile');
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) {
      page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player'));
      if (page) break;
    }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE — 5010 未启动？'); edge.kill(); process.exit(2); }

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

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.addTrack))()');
  ok(ready === true, 'N0 页面就绪', String(ready));
  if (ready !== true) { edge.kill(); process.exit(1); }

  // 固定一个短场景：两轨相距 4 格 → 自动聚焦视野约 26.6 格，导航框外仍留有点击空间
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 0, 0]);
    p.addTrack('hero', [4, 0, 0]);
    p.tracks[0].id = 'A'; p.tracks[1].id = 'B';
    p.addNode('A', { type:'wave', duration:2, label:'wa' }, 0.5);
    p.addNode('B', { type:'wave', duration:2, label:'wb' }, 0.5);
    window._refreshAll();
    const ob = document.getElementById('openMinimapBtn');
    if (ob) ob.click();
  })()`);
  await sleep(800);

  const R = await ev(`(async()=>{
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const cv = document.getElementById('minimapNav');
    const resetBtn = document.getElementById('minimapNavReset');
    const dbg = () => window._minimapDebug();
    const reset = async () => { resetBtn.click(); await sleep(160); };
    const rect = () => cv.getBoundingClientRect();
    const viewOf = d => {
      const m = d.mapData;
      const span = Math.max(m.viewMaxX - m.viewMinX, m.viewMaxZ - m.viewMinZ, 1);
      return { minX: m.viewMinX, maxX: m.viewMaxX, minZ: m.viewMinZ, maxZ: m.viewMaxZ,
               cx: (m.viewMinX + m.viewMaxX) / 2, cz: (m.viewMinZ + m.viewMaxZ) / 2, span };
    };
    const wholeBox = d => {
      const m = d.mapData;
      const cx = (m.minX + m.maxX) / 2, cz = (m.minZ + m.maxZ) / 2;
      const span = Math.max(m.maxX - m.minX, m.maxZ - m.minZ, 1);
      return { minX: cx - span / 2, minZ: cz - span / 2, span };
    };
    const navToC = (d, wx, wz) => {
      const box = wholeBox(d), w = rect().width, h = rect().height, pad = 0.05;
      return { x: (pad + (wx - box.minX) / box.span * (1 - pad * 2)) * w,
               y: (pad + (wz - box.minZ) / box.span * (1 - pad * 2)) * h };
    };
    const navToW = (d, sx, sy) => {
      const box = wholeBox(d), w = rect().width, h = rect().height, pad = 0.05;
      const u = (sx - pad * w) / ((1 - pad * 2) * w);
      const v = (sy - pad * h) / ((1 - pad * 2) * h);
      return { x: box.minX + u * box.span, z: box.minZ + v * box.span };
    };
    const frame = d => {
      const v = viewOf(d);
      return { p0: navToC(d, v.minX, v.minZ), p1: navToC(d, v.maxX, v.maxZ), v };
    };
    const evt = (el, type, x, y, opt) => el.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y,
      button: (opt && opt.button) || 0, buttons: type === 'mouseup' ? 0 : ((opt && opt.button) === 2 ? 2 : 1)
    }));
    const drag = async (x, y, dx, dy) => {
      const r = rect();
      // MouseEvent.clientX/Y 在浏览器里是按长整数存储（小数被截断）；先取同一整数起点，
      // 再在同一起点上加位移，保证合成事件的相对位移严格等于 dx/dy。
      const bx = Math.round(r.left + x), by = Math.round(r.top + y);
      evt(cv, 'mousedown', bx, by);
      await sleep(50);
      evt(window, 'mousemove', bx + dx, by + dy);
      await sleep(150);
      evt(window, 'mouseup', bx + dx, by + dy);
      await sleep(180);
      return dbg();
    };
    const wheel = async (x, y, deltaY) => {
      const r = rect();
      const bx = Math.round(r.left + x), by = Math.round(r.top + y);
      cv.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
        clientX: bx, clientY: by, deltaY }));
      await sleep(190);
      return dbg();
    };
    const out = {};

    // 初始/复位基准
    await reset();
    let d0 = dbg();
    out.ready = !!(d0 && d0.viewNav && d0.mapData && cv);
    out.reset = { locked: d0.viewNav.locked, zoom: d0.viewNav.zoom, cx: d0.viewNav.cx };
    const f0 = frame(d0);
    const r0 = rect();
    out.geom = { w: r0.width, h: r0.height, p0: f0.p0, p1: f0.p1, v0: f0.v0 };

    // N1 拖框向右下：中心同向增加（旧版为反方向）
    const cx0 = (f0.p0.x + f0.p1.x) / 2, cy0 = (f0.p0.y + f0.p1.y) / 2;
    let d1 = await drag(cx0, cy0, 16, 8);
    const v1 = viewOf(d1);
    const k = (1 - 0.1) * r0.width;
    out.dragRight = { before: { cx: f0.v.cx, cz: f0.v.cz }, after: { cx: v1.cx, cz: v1.cz },
      expDx: 16 / k * f0.v.span, expDz: 8 / k * f0.v.span,
      locked: d1.viewNav.locked };

    // N2 拖框向左上：中心同向减少
    await reset();
    let d2 = await drag(cx0, cy0, -16, -8);
    const v2 = viewOf(d2);
    out.dragLeft = { before: { cx: f0.v.cx, cz: f0.v.cz }, after: { cx: v2.cx, cz: v2.cz },
      expDx: -16 / k * f0.v.span, expDz: -8 / k * f0.v.span };

    // N3 框外点击 + 向左拖：点处成为中心，再向左拖中心继续左移（右侧贴边有夹取，故向左留空间）
    await reset();
    const ox = f0.p1.x + 20, oy = cy0;
    const clickMx = Math.round(r0.left + ox) - r0.left;
    const clickMy = Math.round(r0.top + oy) - r0.top;
    const clickW = navToW(dbg(), clickMx, clickMy);
    let d3 = await drag(ox, oy, -8, 0);
    const v3 = viewOf(d3);
    out.outside = { clickW, after: { cx: v3.cx, cz: v3.cz }, expCx: clickW.x - 8 / k * f0.v.span };

    // N4 hover 光标：框内 grab / 右下角 nwse-resize / 图外 pointer
    await reset();
    const setHover = async (x, y) => { evt(cv, 'mousemove', Math.round(r0.left + x), Math.round(r0.top + y)); await sleep(40); return cv.style.cursor; };
    out.cursors = {
      inside: await setHover(cx0, cy0),
      corner: await setHover(f0.p1.x, f0.p1.y),
      outside: await setHover(f0.p1.x + 20, cy0),
    };

    // N5 连续滚轮：zoom 1→1.2→1.44，span 每步 ÷1.2（旧版第二次会叠成 1/1.728）
    await reset();
    const baseSpan = viewOf(dbg()).span;
    const wx = 100, wy = 65;
    let dw1 = await wheel(wx, wy, -120);
    const zo1 = dw1.viewNav.zoom, sp1 = viewOf(dw1).span;
    let dw2 = await wheel(wx, wy, -120);
    const zo2 = dw2.viewNav.zoom, sp2 = viewOf(dw2).span;
    out.wheel = { baseSpan, zo1, zo2, sp1, sp2, r1: sp1 / baseSpan, r2: sp2 / sp1 };

    // N6 滚轮锚点：缩放前后鼠标下世界点在视野中相对位置不变
    await reset();
    const wMx = Math.round(r0.left + wx) - r0.left;
    const wMy = Math.round(r0.top + wy) - r0.top;
    const beforeW = navToW(dbg(), wMx, wMy);
    const dw = await wheel(wx, wy, -120);
    const vw = viewOf(dw);
    const u = (wMx - 0.05 * r0.width) / ((1 - 0.1) * r0.width);
    const v = (wMy - 0.05 * r0.height) / ((1 - 0.1) * r0.height);
    out.anchor = { beforeW, afterPoint: { x: vw.cx + (u - 0.5) * vw.span, z: vw.cz + (v - 0.5) * vw.span }, span: vw.span };

    // N4b 拖右下角向外：对角（左上）固定，右下扩大
    await reset();
    const fb = frame(dbg());
    let dr = await drag(fb.p1.x, fb.p1.y, 12, 12);
    const vr = viewOf(dr);
    out.resizeBR = { before: fb.v, after: vr, zoom: dr.viewNav.zoom };

    // N4c 拖左上角向外：对角（右下）固定，左上缩小
    await reset();
    const ft = frame(dbg());
    let dl = await drag(ft.p0.x, ft.p0.y, -12, -12);
    const vl = viewOf(dl);
    out.resizeTL = { before: ft.v, after: vl, zoom: dl.viewNav.zoom };

    // N7 拖出全区：中心被夹在全区框内，视野框不越出 nav 全区框
    await reset();
    let dc = await drag(cx0, cy0, 320, 0);
    const vc = viewOf(dc);
    out.clamp = { after: vc, map: { minX: dc.mapData.minX, maxX: dc.mapData.maxX, minZ: dc.mapData.minZ, maxZ: dc.mapData.maxZ } };

    // N8 右键按下不改视野、不锁手动
    await reset();
    evt(cv, 'mousedown', r0.left + cx0, r0.top + cy0, { button: 2 });
    await sleep(80);
    evt(window, 'mouseup', r0.left + cx0, r0.top + cy0, { button: 2 });
    await sleep(100);
    let d8 = dbg();
    out.rightClick = { locked: d8.viewNav.locked, zoom: d8.viewNav.zoom, cx: d8.viewNav.cx };

    // N9 双击复位 + ⌖ 全图复位仍生效
    await reset();
    await drag(cx0, cy0, 20, 0);
    evt(cv, 'dblclick', r0.left + cx0, r0.top + cy0);
    await sleep(180);
    let d9a = dbg();
    await drag(cx0, cy0, 20, 0);
    resetBtn.click(); await sleep(180);
    let d9b = dbg();
    out.resetPaths = {
      dbl: { locked: d9a.viewNav.locked, zoom: d9a.viewNav.zoom, cx: d9a.viewNav.cx },
      btn: { locked: d9b.viewNav.locked, zoom: d9b.viewNav.zoom, cx: d9b.viewNav.cx },
    };
    return out;
  })()`);

  if (!R || R.__ex) {
    ok(false, 'R0 交互脚本执行', R);
  } else {
    ok(R.ready === true, 'R0 导航画布与调试出口可读', R.ready);
    ok(R.reset && R.reset.locked === false && R.reset.zoom === 1 && R.reset.cx === null,
      'N0 初始/复位状态 = 跟随、zoom=1、cx=null', R.reset);

    const dr = R.dragRight;
    ok(dr.locked === true &&
       Math.abs((dr.after.cx - dr.before.cx) - dr.expDx) < 0.25 &&
       Math.abs((dr.after.cz - dr.before.cz) - dr.expDz) < 0.25,
      'N1 拖框右下：取景框跟手同向（旧版反向）', dr);
    const dlft = R.dragLeft;
    ok(Math.abs((dlft.after.cx - dlft.before.cx) - dlft.expDx) < 0.25 &&
       Math.abs((dlft.after.cz - dlft.before.cz) - dlft.expDz) < 0.25,
      'N2 拖框左上：取景框跟手同向', dlft);

    const o = R.outside;
    ok(Math.abs(o.after.cx - o.expCx) < 0.35 && Math.abs(o.after.cz - o.clickW.z) < 0.9,
      'N3 框外点击跳转后再拖：中心在点击点并按同向位移', o);

    ok(R.cursors.inside === 'grab' && R.cursors.corner === 'nwse-resize' && R.cursors.outside === 'pointer',
      'N4 hover 光标区分拖框/拖角/图外', R.cursors);

    const w = R.wheel;
    ok(Math.abs(w.zo1 - 1.2) < 1e-6 && Math.abs(w.zo2 - 1.44) < 1e-6 &&
       Math.abs(w.r1 - 1 / 1.2) < 1e-6 && Math.abs(w.r2 - 1 / 1.2) < 1e-6,
      'N5 连续滚轮 zoom=1.2/1.44，跨度每步 ÷1.2（旧版二次放大）', w);

    const a = R.anchor;
    ok(Math.abs(a.afterPoint.x - a.beforeW.x) < 0.5 && Math.abs(a.afterPoint.z - a.beforeW.z) < 0.5,
      'N6 滚轮锚点：鼠标下世界点保持同一相对位置', a);

    const rb = R.resizeBR;
    ok(Math.abs(rb.after.minX - rb.before.minX) < 0.05 && Math.abs(rb.after.minZ - rb.before.minZ) < 0.05 &&
       rb.after.maxX > rb.before.maxX + 3 && rb.after.maxZ > rb.before.maxZ + 3 && rb.zoom < 1,
      'N4b 拖右下角向外：左上对角固定、右下扩大、zoom 变小', rb);
    const rt = R.resizeTL;
    ok(Math.abs(rt.after.maxX - rt.before.maxX) < 0.05 && Math.abs(rt.after.maxZ - rt.before.maxZ) < 0.05 &&
       rt.after.minX < rt.before.minX - 3 && rt.after.minZ < rt.before.minZ - 3 && rt.zoom < 1,
      'N4c 拖左上角向外：右下对角固定、左上缩小、zoom 变小', rt);

    const c = R.clamp;
    ok(c.after.maxX <= c.map.maxX + 0.05 && c.after.minX >= c.map.minX - 0.05 &&
       c.after.maxZ <= c.map.maxZ + 0.05 && c.after.minZ >= c.map.minZ - 0.05,
      'N7 中心夹在全区框内：视野框不拖出 nav 全区', c);

    ok(R.rightClick.locked === false && R.rightClick.zoom === 1 && R.rightClick.cx === null,
      'N8 右键按下不改视野/不锁手动（只认左键）', R.rightClick);

    ok(R.resetPaths.dbl.locked === false && R.resetPaths.dbl.cx === null &&
       R.resetPaths.btn.locked === false && R.resetPaths.btn.cx === null,
      'N9 双击与 ⌖ 全图仍复位跟随', R.resetPaths);

    ok(exs.length === 0, 'N10 全程零页面异常', exs.slice(0, 3));
  }

  console.log('');
  console.log('════════ P298 汇总 ════════');
  console.log('PASS=' + pass + '  FAIL=' + fail);
  console.log(fail ? 'FAILED: ' + failures.join(' | ') : 'ALL-PASS');
  try { ws.close(); } catch (_) {}
  try { edge.kill(); } catch (_) {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });