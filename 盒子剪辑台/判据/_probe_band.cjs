/**
 * _probe_band.cjs — 一次性几何探针：测范围带 y 与各泳道槽顶/人物卡 bbox 的真实关系
 * 只测量、不下断言。用于判定 P295/P296 的红到底是"产品缺陷"还是"判据常数假设失效"。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9451;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const profile = path.join(os.tmpdir(), 'voxel-probe-band-profile');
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
    if (r.result && r.result.exceptionDetails) return { __err: r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  console.log('页面就绪:', ready);
  if (ready !== true) { edge.kill(); process.exit(1); }

  // 与 P296 完全相同的场景
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 0, 0]);
    p.addTrack('hero', [20, 0, 0]);
    p.addTrack('hero', [40, 0, 0]);
    p.tracks[0].id = 'A'; p.tracks[1].id = 'B'; p.tracks[2].id = 'C';
    p.addNode('A', { type:'wave', duration:2, label:'wa' }, 1.0);
    p.addNode('B', { type:'wave', duration:2, label:'wb' }, 1.0);
    p.addNode('C', { type:'wave', duration:2, label:'wc' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:6.0 }, 1.0);
    p.addCameraNode({ type:'cut', lane:0, subject:'A', shotType:'MEDIUM', duration:1.0 }, 3.0);
    window._refreshAll();
  })()`);
  await ev(`document.getElementById('expandFlowBtn').click()`);
  await sleep(1200);

  const out = await ev(`(()=>{
    const svg = window._flowSvg;
    if (!svg) return { err: 'no _flowSvg' };
    const vb = svg.viewBox && svg.viewBox.baseVal ? { x: vb0().x, y: vb0().y, w: vb0().width, h: vb0().height } : null;
    function vb0(){ return svg.viewBox.baseVal; }

    // 范围带
    const bands = [].slice.call(svg.querySelectorAll('rect[data-converge]')).map(r => ({
      track: r.getAttribute('data-converge-track'),
      x: +r.getAttribute('x'), y: +r.getAttribute('y'),
      w: +r.getAttribute('width'), h: +r.getAttribute('height')
    }));

    // 人物泳道行（找带 data-lane 或泳道背景 rect）
    const laneRects = [].slice.call(svg.querySelectorAll('rect')).map(r => ({
      cls: r.getAttribute('class') || '',
      dy: r.getAttribute('data-lane'),
      x: +r.getAttribute('x'), y: +r.getAttribute('y'),
      w: +r.getAttribute('width'), h: +r.getAttribute('height')
    })).filter(r => r.w > 100);

    // 所有节点卡 bbox
    const cards = [].slice.call(svg.querySelectorAll('g[data-node-id]')).map(g => {
      let bb = null;
      try { bb = g.getBBox(); } catch (e) {}
      return { id: g.getAttribute('data-node-id'), y: bb ? bb.y : null, h: bb ? bb.height : null, hy: bb ? bb.y + bb.height : null };
    });

    // 泳道槽顶：从 _cutPlayer 侧取
    const slotTop = (typeof window._laneSlotTop === 'function') ? null : null;

    return { viewBox: vb, bands, laneRects, cards, slotTopFn: typeof slotTop };
  })()`);

  console.log('\n=== viewBox ===\n', JSON.stringify(out.viewBox));
  console.log('\n=== 范围带 ===');
  (out.bands || []).forEach(b => console.log('  track=' + b.track, 'y=' + b.y, 'h=' + b.h, 'x=' + b.x, 'w=' + b.w));
  console.log('\n=== 宽 rect（泳道背景候选，w>100）===');
  (out.laneRects || []).slice(0, 20).forEach(r => console.log('  y=' + r.y, 'h=' + r.h, 'w=' + r.w, 'cls=' + r.cls, 'data-lane=' + r.dy));
  console.log('\n=== 节点卡 bbox ===');
  (out.cards || []).forEach(c => console.log('  ' + c.id, 'y=' + c.y, 'h=' + c.h, 'bottom=' + c.hy));

  // 再查：slotTop 到底怎么算的
  const fnSrc = await ev(`(()=>{
    try {
      const f = window.computeConvergeBands || (typeof computeConvergeBands === 'function' ? computeConvergeBands : null);
      return f ? f.toString().slice(0, 800) : 'NOT_GLOBAL';
    } catch(e) { return 'ERR:' + e.message; }
  })()`);
  console.log('\n=== computeConvergeBands 源码前 800 字 ===\n' + fnSrc);

  const slotTopSrc = await ev(`(()=>{
    try {
      const el = document.getElementById('expandFlowBtn');
      // slotTop 通常在 drawConvergeBands 内部构建，尝试从源码抓
      const s = document.documentElement.innerHTML;
      const i = s.indexOf('const slotTop');
      return i >= 0 ? s.slice(i, i + 600) : 'NOT_FOUND_IN_HTML';
    } catch(e){ return 'ERR:'+e.message; }
  })()`);
  console.log('\n=== slotTop 构建处 ===\n' + slotTopSrc);

  edge.kill();
  process.exit(0);
})();
