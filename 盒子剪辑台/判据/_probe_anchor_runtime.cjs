#!/usr/bin/env node
/**
 * _probe_anchor_runtime.cjs — 锚点「播放器层到底认不认」端到端实测（只读探针）
 *
 * 三个用例，全部经真实播放器（cut-player.html → importMacroLanguage → play → pause）：
 *   A  cut shot=close_up subject=A                 （无锚点，默认取景）
 *   B  cut shot=close_up subject=A anchor=head     （带锚点）
 *   C  orbit center=0,16,0 radius=10 height=8 anchor=head  （运动线带锚点）
 *
 * 判据：相机朝向（-Z 轴）与「指向头/指向躯干」方向的夹角（度）。
 *   夹角≈0 → 镜头确实对准该部位；夹角大 → 没对上。
 *   只做几何量测，不依赖截图，不受渲染/降级影响。
 *
 * 用法：node 判据/_probe_anchor_runtime.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9760 + Math.floor(Math.random() * 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

const HEAD_MACRO = `[场景]
type=plains

[人物A]
skin=hero pos=0,15,0
0.2: idle dur=30
`;

const MEASURE = `(()=>{
  const p = window._cutPlayer;
  if (!p || !p.camera) return { err: 'no-player' };
  const c = p.characterMgr && p.characterMgr.get ? p.characterMgr.get('A') : null;
  if (!c || !c.group) return { err: 'no-char' };
  c.group.updateMatrixWorld(true);
  const w = (o) => { if (!o) return null; const e = o.matrixWorld.elements; return [e[12], e[13], e[14]]; };
  const head = w(c.headPivot) || w(c.neckPivot);
  const body = w(c.bodyPivot) || w(c.waistPivot);
  const cam = p.camera; cam.updateMatrixWorld(true);
  const ce = cam.matrixWorld.elements;
  const cp = [ce[12], ce[13], ce[14]];
  const fwd = [-ce[8], -ce[9], -ce[10]];
  const ang = (a, b) => {
    const n = Math.hypot(b[0], b[1], b[2]) || 1;
    const d = (a[0]*b[0] + a[1]*b[1] + a[2]*b[2]) / n;
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  };
  const toHead = [head[0]-cp[0], head[1]-cp[1], head[2]-cp[2]];
  const toBody = [body[0]-cp[0], body[1]-cp[1], body[2]-cp[2]];
  // NDC：head/body 投影到画面（|y|<=1 在画面内；>1 = 出画）
  const ndc = (p3) => { try { const v = cam.position.clone().set(p3[0], p3[1], p3[2]); v.project(cam);
    return [+v.x.toFixed(2), +v.y.toFixed(2)]; } catch (e) { return null; } };
  return {
    t: +(p.timeline ? p.timeline.currentTime : 0).toFixed(2),
    cam: cp.map(v => +v.toFixed(2)),
    head: head.map(v => +v.toFixed(2)),
    body: body.map(v => +v.toFixed(2)),
    angHead: +ang(fwd, toHead).toFixed(1),
    angBody: +ang(fwd, toBody).toFixed(1),
    distHead: +Math.hypot(toHead[0], toHead[1], toHead[2]).toFixed(2),
    ndcHead: ndc(head),
    ndcBody: ndc(body),
    fov: +cam.fov.toFixed(1),
    trackCamAnchor: (p.cameraTrack && p.cameraTrack.nodes && p.cameraTrack.nodes[0] && p.cameraTrack.nodes[0].anchor) || null,
  };
})()`;

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-anchor-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1280,800', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) {
      page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player.html'));
      if (page) break;
    }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
    }
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(9000);

  const ready = await ev('(()=>{const p=window._cutPlayer;return p? (p.width||0)+"|"+!!p.camera+"|"+!!p.characterMgr : "no-player";})()');
  console.log('播放器就绪:', ready);

  const cases = [
    ['A 无锚点 close_up', HEAD_MACRO + `\n[镜头]\n0: cut shot=close_up subject=A\n`, 1600],
    ['B 锚点 head close_up', HEAD_MACRO + `\n[镜头]\n0: cut shot=close_up subject=A anchor=head\n`, 1600],
    ['C 锚点 head orbit', HEAD_MACRO + `\n[镜头]\n0: orbit center=0,16,0 radius=10 height=8 dur=30 anchor=head\n`, 2600],
    ['D 锚点 head move', HEAD_MACRO + `\n[镜头]\n0: move to=0,18,2 dur=1 anchor=head\n`, 1800],
    // E/F：完全照抄 12 预设的特写写法（portrait_compression 长焦），只差 anchor 一项
    ['E 预设同款特写(无锚点)', HEAD_MACRO + `\n[镜头]\n0: cut shot=close_up subject=A view=level support=locked_off lens=portrait_compression\n`, 1600],
    ['F 预设同款特写+anchor=head', HEAD_MACRO + `\n[镜头]\n0: cut shot=close_up subject=A anchor=head view=level support=locked_off lens=portrait_compression\n`, 1600],
    // 第33轮工单验证：G orbit subject+anchor（环绕中心=头部）；H move subject+anchor（终点看向=头部）；
    // I walk+anchor（orbital 通道边走边拍头）
    ['G orbit subject+anchor=head', HEAD_MACRO + `\n[镜头]\n0: orbit subject=A anchor=head radius=10 height=8 dur=30 startAngle=0\n`, 2600],
    ['H move subject+anchor=head', HEAD_MACRO + `\n[镜头]\n0: move subject=A anchor=head to=0,18,2 dur=1\n`, 1800],
    ['I walk+anchor=head(orbital)', HEAD_MACRO + `\n[镜头]\n0: cut shot=medium subject=A anchor=head moves=1 az=0 azEnd=0.5 dur=6\n`, 2300],
  ];

  for (const [name, macro, waitMs] of cases) {
    const r = await ev(`(()=>{
      const p = window._cutPlayer;
      try {
        if (p.stop) p.stop();
        p.importMacroLanguage(${JSON.stringify(macro)});
        p.play();
        return { ok: true, warn: (p.macroWarnings || []).slice(0, 3) };
      } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
    })()`);
    console.log('\n--- ' + name + ' ---');
    console.log('  import:', JSON.stringify(r));
    await sleep(waitMs);
    await ev('(()=>{const p=window._cutPlayer; if(p.pause) p.pause(); return 1;})()');
    await sleep(300);
    const m = await ev(MEASURE);
    console.log('  量测:', JSON.stringify(m));
  }

  if (exs.length) console.log('\n[页面异常]', exs.slice(0, 3).map(s => String(s).slice(0, 160)));
  ws.close(); edge.kill();
})().catch((e) => { console.error('PROBE FAIL', e); process.exit(1); });
