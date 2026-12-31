/**
 * P296 — 第292轮 S1-1「汇流范围带 y 落位」判据
 *
 * 缺陷：drawConvergeBands 调用点（cut-player.html:8287）把人物轨下标送进 laneIndex()
 *   （镜头泳道映射），带子整体偏移落在镜头槽。修法：slotTop[laneIndex(k)] → slotTop[k]。
 *
 * 断言方向：PASS = 修复已生效。
 *   【第 11 轮 J-01 重写】不再用「人物卡 y - 37」这种布局常数假设（泳道从「细带」
 *   升级为「整泳道高亮」后常数失效，曾把已修复的实现误判成缺陷）。现改为纯几何断言：
 *   泳道背景从 SVG 实测（高度 ≥ 90 的非汇流带矩形），要求
 *   D1  带 y/h 与「A 人物卡所在泳道」逐位重合 —— 正向
 *   D2  带 ≠ 自由镜头（最下方）泳道 —— 负控制（修复前带落镜头槽）
 *   D3  B 带与 B 卡所在泳道重合，且 ≠ A 带泳道 —— 正向 + 互斥
 *   S1  源码含 slotTop[k]，不含 slotTop[laneIndex(k)]（接线层）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9448;
const URL = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P296.out');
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
  ok(/slotTop\[k\]/.test(htmlSrc), 'S1 源码含 slotTop[k]（带 y 直接用人物轨下标）', '');
  ok(!/slotTop\[laneIndex\(k\)\]/.test(htmlSrc), 'S1b 源码不含 slotTop[laneIndex(k)]（旧映射已移除）', '');

  // ── 启动 Edge + CDP ──
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p296-profile');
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

  // ── 场景：三人物轨 + 汇流(A,B) + 自由镜头 ──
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
  await sleep(900);

  const geom = await ev(`(()=>{
    const svg = window._flowSvg;
    if (!svg) return { err:'no svg' };
    const bands = [].slice.call(svg.querySelectorAll('rect[data-converge]')).map(r => ({
      track: r.getAttribute('data-converge-track'),
      y: +r.getAttribute('y'), h: +r.getAttribute('height')
    }));
    // 泳道背景：非汇流带、高度在 [90,200] 的矩形（卡高 ~46、泳道 ~116；
    // 上限 200 排除整图背景大矩形，下限排除动作卡）
    const lanes = [].slice.call(svg.querySelectorAll('rect'))
      .filter(r => !r.hasAttribute('data-converge')) 
      .map(r => ({ y: +r.getAttribute('y'), h: +r.getAttribute('height') }))
      .filter(l => l.h >= 90 && l.h <= 200)
      .sort((a, b) => a.y - b.y);
    const cards = {};
    [].slice.call(svg.querySelectorAll('g[data-node-id]')).forEach(g => {
      let bb = null;
      try { bb = g.getBBox(); } catch (e) {}
      if (bb) cards[g.getAttribute('data-node-id')] = { y: bb.y, h: bb.height };
    });
    return { bands, lanes, cards };
  })()`);

  ok(geom && geom.bands && geom.bands.length === 2, 'Z1 两条范围带已渲染', JSON.stringify(geom && (geom.err || geom.bands && geom.bands.length)));
  ok(geom && Array.isArray(geom.lanes) && geom.lanes.length >= 4, 'Z1b 泳道背景已实测（≥4 条）', JSON.stringify(geom && (geom.err || geom.lanes && geom.lanes.length)));

  const bandA = geom && geom.bands && geom.bands.find(b => b.track === 'A');
  const bandB = geom && geom.bands && geom.bands.find(b => b.track === 'B');
  ok(!!bandA && !!bandB, 'Z2 带分别归属 A 与 B', JSON.stringify(geom && geom.bands));

  // 人物卡按泳道纵序：前三张 = A/B/C 轨的动作卡；最下面一张 = 自由镜头卡
  const allCards = geom && geom.cards ? Object.values(geom.cards) : [];
  const sorted = allCards.slice().sort((a, b) => a.y - b.y);
  const cardA = sorted[0];
  const cardB = sorted[1];
  const freeCard = sorted[sorted.length - 1];

  /** 找「垂直包含该卡」的泳道；带与泳道重合判等用 ≤1px 容差 */
  const laneOf = card => (geom && geom.lanes || []).find(l => card && card.y >= l.y - 1 && card.y + card.h <= l.y + l.h + 1);
  const bandMatchesLane = (band, lane) => !!band && !!lane && Math.abs(band.y - lane.y) <= 1 && Math.abs(band.h - lane.h) <= 1;

  // ── D1 正向：带 = A 卡所在泳道整条（无布局常数，纯几何）──
  const laneA = laneOf(cardA);
  if (bandA && cardA && laneA) {
    ok(bandMatchesLane(bandA, laneA), 'D1 A 带 = A 人物卡所在泳道（y/h 与泳道实测重合）',
      JSON.stringify({ bandY: bandA.y, bandH: bandA.h, laneY: laneA.y, laneH: laneA.h, cardY: cardA.y }));
  } else {
    ok(false, 'D1 A 带 = A 人物卡所在泳道（前置缺失）', JSON.stringify({ bandA, cardA, lanes: geom && geom.lanes }));
  }

  // ── D2 负控制：带 ≠ 自由镜头泳道（修复前的 bug 落点）──
  const laneFree = laneOf(freeCard);
  if (bandA && laneFree) {
    ok(!(bandMatchesLane(bandA, laneFree)), 'D2 带 ≠ 自由镜头泳道（修复前此处为 bug 落点）',
      JSON.stringify({ bandY: bandA.y, freeLaneY: laneFree.y }));
  } else {
    ok(false, 'D2 带 ≠ 自由镜头泳道（前置缺失）', JSON.stringify({ bandA: !!bandA, laneFree: !!laneFree }));
  }

  // ── D3 正向 + 互斥：B 带 = B 卡所在泳道，且 ≠ A 带泳道 ──
  const laneB = laneOf(cardB);
  if (bandB && cardB && laneB) {
    ok(bandMatchesLane(bandB, laneB), 'D3 B 带 = B 人物卡所在泳道',
      JSON.stringify({ bandY: bandB.y, bandH: bandB.h, laneY: laneB.y, laneH: laneB.h }));
    ok(laneB.y !== (laneA && laneA.y), 'D3b B 带泳道 ≠ A 带泳道（两带各落各轨）',
      JSON.stringify({ laneAY: laneA && laneA.y, laneBY: laneB.y }));
  } else {
    ok(false, 'D3 B 带 = B 人物卡所在泳道（前置缺失）', JSON.stringify({ bandB: !!bandB, cardB: !!cardB, laneB: !!laneB }));
  }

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
