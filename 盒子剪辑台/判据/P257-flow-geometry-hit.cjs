/**
 * P257-flow-geometry-hit — 第277轮 UI 批次 2B 判据（B4 / B5 / B6 / B7）
 *
 * 判的是什么（每组一句话）：
 *   B4 相邻节点不互相遮挡：卡片宽度 === 实测文本宽 + 左右留白；重叠的卡必须换行（不是挪一点）；
 *      0.1~0.6s 这些密集间隔下，**每个节点的中心与标签中心都命中它自己**。
 *   B5 尾帧越界节点不消失：svg 宽 / 滚动宽 / 标尺时间域都由「内容最大 x」现算，
 *      滚到该节点后 elementFromPoint 能命中它。
 *   B6 依赖边双击真能删：CDP 派发**真实** dblclick 序列（不是直接调函数）；单击后 <path> 元素存活；
 *      切换选中 / 取消选中 / 重绘 三条路径下面板都收起。
 *   B7 满泳道时点空白能取消选中：采样命中率 >90%（旧判据在同样布局下 0.009%），
 *      并用真实鼠标点一个空白采样点，验证选中态真的被清掉。
 *
 * 纪律：
 *   1. 几何一律**现读 DOM**（rect 的 x/y/width、text 的 getBBox），期望值由**测量**得出，不抄常量。
 *   2. 命中一律 elementFromPoint（与用户看到的一致），点击一律 Input.dispatchMouseEvent。
 *   3. 空白判定与页面点击走**同一个函数**（window._flowHitAt），避免判据自己实现一份再自证。
 *
 * 输出：stdout + 判据/P257-flow-geometry-hit.out（含 JSON）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9454;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const lines = [];
const rec = (cond, label, extra) => {
  if (cond) { pass++; lines.push('PASS  ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); lines.push('FAIL  ' + label + (extra !== undefined ? '  →  ' + String(extra) : '')); }
};
const note = (s) => lines.push('      ' + s);

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-p257-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,950', URL], { stdio: 'ignore' });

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
  const mouse = (type, x, y, clickCount = 1) => send('Input.dispatchMouseEvent', {
    type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount,
    buttons: type === 'mousePressed' ? 1 : 0,
  });
  const clickAt = async (x, y) => { await mouse('mouseMoved', x, y, 0); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 1); await sleep(60); };
  // 标准双击：同一坐标两次 press/release，clickCount 1 → 2（浏览器据此派发 dblclick）
  const dblclickAt = async (x, y) => {
    await mouse('mouseMoved', x, y, 0);
    await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 1); await sleep(30);
    await mouse('mousePressed', x, y, 2); await mouse('mouseReleased', x, y, 2); await sleep(120);
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  // 注意：window.renderFlowGraph 由 renderFlowGraph 自己在末尾挂上（既有约定）⇒ 展开前不存在。
  // 就绪只要求数据层 + 命中测试（判据真正依赖的两个），重绘由 reset() 展开后取用。
  const ready = await ev('(()=>!!(window._cutPlayer && window._flowHitAt))()');
  rec(ready === true, 'Z0 页面就绪（_cutPlayer / _flowHitAt 均在）', String(ready));
  if (ready !== true) {
    lines.push('EXCEPTIONS ' + JSON.stringify(exs.slice(0, 5)));
    const json = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2);
    fs.writeFileSync(path.join(__dirname, 'P257-flow-geometry-hit.out'), lines.join('\n') + '\nJSON_BEGIN\n' + json + '\nJSON_END\n');
    console.log(lines.join('\n') + '\n' + json);
    edge.kill(); process.exit(1);
  }

  // 【第280轮·去镜像】本判据头注释自述「几何一律现读 DOM，不抄常量」，但 B4-1/B4-9/B5-5 三处原先写死了
  //   14 / 46 / 130+60+300 —— 与自述矛盾，且产品改几何时会假红或同错同绿。
  //   现改为读 window._flowGeom（产品 cut-player.html:8044 暴露的同一批常量），
  //   规格值（60px/s、130px 标签区）的冻结由 P247-flow 的 G1 规格锚定承担，此处只管「渲染 == 产品单源」。
  const GEO = await ev('(()=>{ const g = window._flowGeom; return g ? { LEFT:g.LEFT, PPS:g.PPS, NODE_H:g.NODE_H, NODE_PAD:g.NODE_PAD, RIGHT_PAD:g.RIGHT_PAD } : null; })()');
  rec(!!GEO, 'Z1 几何单源已暴露（_flowGeom；缺失则本判据的期望值无从现算）', JSON.stringify(GEO));
  if (!GEO) {
    const json = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2);
    fs.writeFileSync(path.join(__dirname, 'P257-flow-geometry-hit.out'), lines.join('\n') + '\nJSON_BEGIN\n' + json + '\nJSON_END\n');
    console.log(lines.join('\n') + '\n' + json);
    edge.kill(); process.exit(1);
  }

  // 公共：清空数据 + 展开汇流图 + 强制重绘
  const reset = (tracks = ['A']) => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    p.dependencies.length = 0;
    if (window.__editStaging) window.__editStaging.clear ? window.__editStaging.clear() : null;
    for (const id of ${JSON.stringify(tracks)}) p.addTrack(id === 'A' ? 'hero' : (id === 'B' ? 'hero' : 'hero'), [0, 15, 0]);
    if (p.tracks.length) { p.tracks[0].id = 'A'; }
    ${tracks.map((t, i) => `if (p.tracks[${i}]) p.tracks[${i}].id = ${JSON.stringify(t)};`).join('\n    ')}
    const exp = document.getElementById('expandFlowBtn');
    if (document.getElementById('flowExpand').style.display !== 'flex') exp.click();
    window.renderFlowGraph();
    return { tracks: p.tracks.map(t => t.id), lanes: document.querySelectorAll('#flowCanvas rect').length };
  })()`);

  /** 读几何：每张卡的 rect 与两行 text 的 bbox（都换算成视口坐标 + 本地坐标两份） */
  const readNodes = () => ev(`(()=>{
    const svg = window._flowSvg || document.querySelector('#flowCanvas svg');
    const sr = svg.getBoundingClientRect();
    const canvas = document.getElementById('flowCanvas');
    const cr = canvas.getBoundingClientRect();
    const nodes = [...document.querySelectorAll('#flowCanvas g[data-node-id]')].map(g => {
      const r = g.querySelector('rect');
      const tx = [...g.querySelectorAll('text')];
      const bb = tx.map(t => { const b = t.getBBox(); return { txt: t.textContent, x: +b.x.toFixed(2), w: +b.width.toFixed(2), cx: +(b.x + b.width / 2).toFixed(2) }; });
      return {
        id: g.dataset.nodeId,
        x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height'),
        sw: +r.getAttribute('stroke-width'),
        texts: bb,
        // 视口坐标：节点中心、标签中心
        vCenter: { x: sr.left + (+r.getAttribute('x')) + (+r.getAttribute('width')) / 2 - canvas.scrollLeft, y: sr.top + (+r.getAttribute('y')) + (+r.getAttribute('height')) / 2 - canvas.scrollTop },
        vLabel: bb[0] ? { x: sr.left + bb[0].cx - canvas.scrollLeft, y: sr.top + (+r.getAttribute('y')) + 18 - canvas.scrollTop } : null,
      };
    });
    return { nodes, svgW: +svg.getAttribute('width'), svgH: +svg.getAttribute('height'), scrollW: canvas.scrollWidth, scrollH: canvas.scrollHeight, clientW: canvas.clientWidth, clientH: canvas.clientHeight, svgRect: { l: sr.left, t: sr.top }, cvRect: { l: cr.left, t: cr.top } };
  })()`);

  const hitId = async (x, y) => ev(`(()=>{const h=window._flowHitAt(${Math.round(x)},${Math.round(y)});return h.nodeId||'(none)';})()`);

  // ═══════════════════════════ B4 相邻节点不互相遮挡 ═══════════════════════════
  lines.push('\n===== B4 相邻节点遮挡 =====');
  await reset(['A']);
  const b4setup = await ev(`(()=>{
    const p = window._cutPlayer;
    const a = p.addNode('A', { type:'walk', label:'行走', duration:1 }, 0);
    const b = p.addNode('A', { type:'run', label:'热情挥手', duration:1 }, 0.6);   // 故意取不同长度：宽度必须跟着文本走
    window.renderFlowGraph();
    return { a:a.id, b:b.id };
  })()`);
  let r4 = await readNodes();
  const A4 = r4.nodes.find(n => n.id === b4setup.a), B4 = r4.nodes.find(n => n.id === b4setup.b);
  // 宽度判据：rect.width === ceil(该卡最宽一行文本 + 2×圆角)
  const expectW = (n) => Math.ceil(Math.max(...n.texts.map(t => t.w)) + GEO.NODE_PAD);   // 【第280轮】留白读产品单源（原写死 14）
  rec(A4 && B4 && Math.abs(A4.w - expectW(A4)) <= 0.51 && Math.abs(B4.w - expectW(B4)) <= 0.51,
    'B4-1 卡片宽度 = 实测最宽文本 + 左右留白（不是固定 96）',
    A4 && B4 ? `A w=${A4.w} expect=${expectW(A4)}; B w=${B4.w} expect=${expectW(B4)}` : 'no nodes');
  rec(A4 && B4 && A4.w !== B4.w && Math.abs((B4.w - A4.w) - (B4.texts[0].w - A4.texts[0].w)) <= 1,
    'B4-1b 两卡宽度差 === 文本宽度差（宽度真的由文本决定，不是同值常量）',
    A4 && B4 ? `卡 ${A4.w}/${B4.w}（差 ${B4.w - A4.w}），文本 ${A4.texts[0].w}/${B4.texts[0].w}（差 ${B4.texts[0].w - A4.texts[0].w}）` : '');
  note(`实测文本宽：A "${A4.texts[0].txt}"=${A4.texts[0].w}px, B "${B4.texts[0].txt}"=${B4.texts[0].w}px；卡宽 ${A4.w}/${B4.w}（旧实现两者都是 96）`);
  rec(await hitId(A4.vCenter.x, A4.vCenter.y) === A4.id,
    'B4-2 0s 卡中心 elementFromPoint 命中它自己（旧实现命中 0.6s 那张）', await hitId(A4.vCenter.x, A4.vCenter.y));
  rec(await hitId(A4.vLabel.x, A4.vLabel.y) === A4.id,
    'B4-3 0s 卡**标签中心**命中它自己（旧实现标签被邻居盖住）', await hitId(A4.vLabel.x, A4.vLabel.y));
  rec(await hitId(B4.vCenter.x, B4.vCenter.y) === B4.id, 'B4-4 0.6s 卡中心命中它自己', await hitId(B4.vCenter.x, B4.vCenter.y));
  rec(A4.y !== B4.y, 'B4-5 相隔 0.6s（36px）两卡被分到不同行（纵向错层，不是横向挪 1px）', `y=${A4.y.toFixed(1)} / ${B4.y.toFixed(1)}`);

  // 密集：0.1/0.2/0.4/0.6s —— 全是「最小可表达间隔」量级（拖拽量化 0.1s = 6px）
  const dense = await ev(`(()=>{
    const p = window._cutPlayer;
    p.tracks[0].nodes.length = 0; p.dependencies.length = 0;
    const gaps=[0,0.1,0.3,0.7,1.3];
    const ids=gaps.map((g,i)=>p.addNode('A',{type:'walk',label:['行走','奔跑','环顾','挥手','待机'][i],duration:1},g).id);
    window.renderFlowGraph();
    return ids;
  })()`);
  let rd = await readNodes();
  const denseOk = [];
  for (const n of rd.nodes) {
    denseOk.push({ id: n.id, center: await hitId(n.vCenter.x, n.vCenter.y), label: await hitId(n.vLabel.x, n.vLabel.y) });
  }
  rec(denseOk.every(x => x.center === x.id) && denseOk.every(x => x.label === x.id),
    'B4-6 5 张卡挤在 0~1.3s：每张的中心与标签中心都命中自己',
    JSON.stringify(denseOk.map(x => x.center === x.id && x.label === x.id)));
  // 同泳道任意两张卡不得相交（几何判据，不靠命中）
  const boxes = rd.nodes.map(n => ({ id: n.id, x0: n.x, x1: n.x + n.w, y0: n.y, y1: n.y + n.h }));
  let inter = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) inter++;
  }
  rec(inter === 0, 'B4-7 同泳道任意两卡矩形不相交（几何层面零重叠）', 'intersections=' + inter);
  const rowsUsed = new Set(rd.nodes.map(n => Math.round(n.y * 10) / 10)).size;
  note(`密集布局用到 ${rowsUsed} 行；svg 高 ${rd.svgH}（泳道高由行数现算，2 行仍 120、3 行起变高）`);
  rec(rowsUsed >= 2, 'B4-8 行数由重叠深度决定（>=2 行）', rowsUsed);
  rec(rd.svgH >= rowsUsed * GEO.NODE_H, 'B4-9 画布高度容得下所有行（h >= 行数×卡高）', `${rd.svgH} vs ${rowsUsed * GEO.NODE_H}`);   // 【第280轮】卡高读产品单源（原写死 46）

  // 镜头长标题：卡片必须装得下文本（旧 96px 装不下 158.9px 的标题）
  await reset(['A']);
  const camG = await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.push({ id:'camlong1', type:'cut', shotType:'EXTREME_CLOSE_UP', time:1, lane:0, duration:2, subject:'A' });
    window.renderFlowGraph();
    const g = document.querySelector('#flowCanvas g[data-node-id="camlong1"]');
    const r = g.querySelector('rect'); const t = g.querySelector('text'); const b = t.getBBox();
    return { w: +r.getAttribute('width'), x: +r.getAttribute('x'), textW: +b.width.toFixed(2), textX: +b.x.toFixed(2), txt: t.textContent };
  })()`);
  rec(camG && camG.textW + 4 <= camG.w,
    'B4-10 镜头卡宽度容得下实测标题（标题 158.9px 的那类，旧 96px 卡装不下）',
    camG ? `titleW=${camG.textW} cardW=${camG.w} "${camG.txt}"` : 'n/a');
  rec(camG && camG.textX >= camG.x && camG.textX + camG.textW <= camG.x + camG.w,
    'B4-11 标题文本盒完全落在卡片内（不溢出到邻居）',
    camG ? `text[${camG.textX}, ${(camG.textX + camG.textW).toFixed(1)}] vs card[${camG.x}, ${camG.x + camG.w}]` : 'n/a');

  // ═══════════════════════════ B5 尾帧越界节点 ═══════════════════════════
  lines.push('\n===== B5 尾帧越界节点 =====');
  await reset(['A']);
  const b5 = await ev(`(()=>{
    const p = window._cutPlayer;
    p.tailDuration = 5;                       // 尾帧锚定 5s
    // 存量/导入态：直接推一条 200s 的节点（addNode 会被尾帧约束拒收）
    p.tracks[0].nodes.push({ id:'far200', type:'walk', label:'远行', time:200, duration:2, category:'movement', intensity:1 });
    window.renderFlowGraph();
    const svg = document.querySelector('#flowCanvas svg');
    const c = document.getElementById('flowCanvas');
    const g = document.querySelector('#flowCanvas g[data-node-id="far200"]');
    const r = g.querySelector('rect');
    const nx = +r.getAttribute('x'), nw = +r.getAttribute('width');
    return { total: p.getTotalDuration(), nodeX: nx, nodeW: nw, nodeRight: nx + nw, svgW: +svg.getAttribute('width'), scrollW: c.scrollWidth, clientW: c.clientWidth };
  })()`);
  rec(b5 && b5.svgW >= b5.nodeRight, 'B5-1 svg 宽度 >= 节点右边界（宽度由内容最大 x 现算，不是 total）', JSON.stringify(b5));
  rec(b5 && b5.scrollW >= b5.nodeRight, 'B5-2 滚动容器可滚到节点（scrollWidth >= 节点右边界）', b5 && b5.scrollW);
  note(`total=${b5.total}s（尾帧锚定），节点 x=${b5.nodeX}..${b5.nodeRight}，svgW=${b5.svgW}，scrollW=${b5.scrollW}（旧实现 svgW=scrollW=1574 ⇒ 滚不到）`);
  // 滚到该节点后真实可命中
  const b5hit = await ev(`(()=>{
    const c = document.getElementById('flowCanvas');
    c.scrollLeft = 12100;
    const svg = c.querySelector('svg'); const sr = svg.getBoundingClientRect();
    const g = document.querySelector('#flowCanvas g[data-node-id="far200"]'); const r = g.querySelector('rect');
    // svg 的 getBoundingClientRect 已经把滚动算进去了 ⇒ 不能再减 scrollLeft（减了会得到负数）
    const x = sr.left + (+r.getAttribute('x')) + (+r.getAttribute('width'))/2;
    const y = sr.top + (+r.getAttribute('y')) + (+r.getAttribute('height'))/2;
    const h = window._flowHitAt(x, y);
    return { x: Math.round(x), y: Math.round(y), nodeId: h.nodeId, scrollLeft: c.scrollLeft };
  })()`);
  rec(b5hit && b5hit.nodeId === 'far200', 'B5-3 滚过去之后节点中心 elementFromPoint 命中它（真的能看见/点到）', JSON.stringify(b5hit));
  const b5ruler = await ev(`(()=>{
    const c = document.getElementById('flowCanvas');
    const ticks = [...c.querySelectorAll('line')].filter(l => l.getAttribute('x1') === l.getAttribute('x2')).map(l => +l.getAttribute('x1'));
    const g = document.querySelector('#flowCanvas g[data-node-id="far200"]'); const r = g.querySelector('rect');
    const nx = +r.getAttribute('x');
    return { tickMax: Math.max(...ticks), tickN: ticks.length, nodeX: nx, ticks: [...new Set(ticks)].sort((a,b)=>a-b).slice(0,12) };
  })()`);
  rec(b5ruler && b5ruler.tickMax >= b5ruler.nodeX,
    'B5-4 标尺时间域覆盖节点（最后一个刻度线 x >= 节点 x；尺与节点同一映射 FLOW_LEFT+t*PPS）',
    JSON.stringify(b5ruler));
  // 正常数据零回归：5s 内容时宽度仍是「内容 + 留白」，且与旧口径同值（130+5*60+300=730 vs 视口宽）
  await reset(['A']);
  const b5n = await ev(`(()=>{
    const p = window._cutPlayer;
    p.addNode('A',{type:'walk',label:'行走',duration:2},1);
    window.renderFlowGraph();
    const svg = document.querySelector('#flowCanvas svg');
    const c = document.getElementById('flowCanvas');
    return { total: p.getTotalDuration(), svgW: +svg.getAttribute('width'), clientW: c.clientWidth, scrollW: c.scrollWidth };
  })()`);
  rec(b5n && b5n.svgW === Math.max(b5n.clientW, GEO.LEFT + b5n.total * GEO.PPS + GEO.RIGHT_PAD),
    'B5-5 正常数据：宽度 = max(内容+留白, 视口宽)（内容不越界时不额外加宽 = 零回归）', JSON.stringify(b5n) + ' geo=' + JSON.stringify(GEO));   // 【第280轮】去掉 `|| svgW>=clientW` 兜底：原式让前项失效后仍绿

  // ═══════════════════════════ B6 依赖边双击 + 面板 ═══════════════════════════
  lines.push('\n===== B6 依赖边双击删除 / 面板收起 =====');
  const b6setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0;
    p.addTrack('hero',[0,15,0]); p.tracks[0].id='A';
    p.addTrack('hero',[0,15,0]); p.tracks[1].id='B';
    const a = p.addNode('A',{type:'walk',label:'行走',duration:1},1);
    const b = p.addNode('B',{type:'wave',label:'挥手',duration:1},3);
    document.getElementById('expandFlowBtn').click();
    window.renderFlowGraph();
    const dep = p.addDependency(a.id, b.id, 'onComplete', 0);
    window.renderFlowGraph();
    const depId = (p.dependencies[0]||{}).id;
    const pathEl = document.querySelector('#flowCanvas path[data-dep-id="'+depId+'"]');
    const c = document.getElementById('flowCanvas'); const cr = c.getBoundingClientRect();
    const pt = pathEl.getPointAtLength(pathEl.getTotalLength()*0.5);
    return { a:a.id, b:b.id, depId, deps: p.dependencies.length,
             px: cr.left + pt.x - c.scrollLeft, py: cr.top + pt.y - c.scrollTop,
             pathLen: Math.round(pathEl.getTotalLength()) };
  })()`);
  rec(b6setup && b6setup.deps === 1 && b6setup.depId, 'B6-0 前置：A→B 依赖边已建（1 条）且能算出边上一点', JSON.stringify(b6setup && { deps: b6setup.deps, px: b6setup.px }));
  // 单击：元素必须存活（旧实现单击即重绘，探针标记丢失）
  const alive = await ev(`(()=>{
    const id = ${JSON.stringify(b6setup.depId)};
    const p0 = document.querySelector('#flowCanvas path[data-dep-id="'+id+'"]');
    p0.dataset.p257probe = 'alive';
    window.__p257path = p0;
    return { marked: true };
  })()`);
  await clickAt(b6setup.px, b6setup.py);
  const alive2 = await ev(`(()=>{
    const id = ${JSON.stringify(b6setup.depId)};
    const p1 = document.querySelector('#flowCanvas path[data-dep-id="'+id+'"]');
    return { same: window.__p257path === p1, connected: !!(p1 && p1.isConnected), probe: p1 ? (p1.dataset.p257probe||null) : null,
             editor: getComputedStyle(document.getElementById('depEditor')).display,
             stroke: p1 ? p1.getAttribute('stroke') : null };
  })()`);
  rec(alive && alive2 && alive2.same && alive2.connected && alive2.probe === 'alive',
    'B6-1 单击依赖边后 <path> 元素存活（同一对象、探针标记仍在）——双击才可能落到同一元素上',
    JSON.stringify(alive2));
  rec(alive2 && alive2.editor === 'flex' && alive2.stroke === '#fbbf24',
    'B6-2 单击打开参数面板并高亮（选中态没被「不重绘」弄丢）', JSON.stringify(alive2 && { editor: alive2.editor, stroke: alive2.stroke }));

  // 真实双击删除
  await dblclickAt(b6setup.px, b6setup.py);
  const afterDbl = await ev(`(()=>({ deps: window._cutPlayer.dependencies.length, paths: document.querySelectorAll('#flowCanvas path[data-dep-id]').length,
    editor: getComputedStyle(document.getElementById('depEditor')).display }))()`);
  rec(afterDbl && afterDbl.deps === 0 && afterDbl.paths === 0,
    'B6-3 真实鼠标双击依赖边 ⇒ 依赖被删除（旧实现 dependencies 1→1）', JSON.stringify(afterDbl));

  // 面板：切换选中节点 ⇒ 收起
  const b6b = await ev(`(()=>{
    const p = window._cutPlayer;
    const a = p.findNode(${JSON.stringify(b6setup.a)}), b = p.findNode(${JSON.stringify(b6setup.b)});
    p.addDependency(a.id, b.id, 'onComplete', 0);
    window.renderFlowGraph();
    const depId = p.dependencies[0].id;
    const c = document.getElementById('flowCanvas'); const cr = c.getBoundingClientRect();
    const el = document.querySelector('#flowCanvas path[data-dep-id="'+depId+'"]');
    const pt = el.getPointAtLength(el.getTotalLength()*0.5);
    const gB = document.querySelector('#flowCanvas g[data-node-id="'+b.id+'"]'); const rB = gB.querySelector('rect');
    const sb = window._flowSvg.getBoundingClientRect();
    return { depId, px: cr.left+pt.x-c.scrollLeft, py: cr.top+pt.y-c.scrollTop,
      bx: sb.left + (+rB.getAttribute('x')) + (+rB.getAttribute('width'))/2 - c.scrollLeft,
      by: sb.top + (+rB.getAttribute('y')) + (+rB.getAttribute('height'))/2 - c.scrollTop };
  })()`);
  await clickAt(b6b.px, b6b.py);
  const opened = await ev(`getComputedStyle(document.getElementById('depEditor')).display`);
  rec(opened === 'flex', 'B6-4 前置：点依赖边后面板打开', String(opened));
  await clickAt(b6b.bx, b6b.by);   // 真实点击另一个节点
  const afterSel = await ev(`(()=>({ editor: getComputedStyle(document.getElementById('depEditor')).display,
    replace: getComputedStyle(document.getElementById('replaceActEditor')).display }))()`);
  rec(afterSel && afterSel.editor === 'none',
    'B6-5 选中另一个节点后旧依赖面板收起（旧实现仍 display:flex ⇒ 点「应用」改到旧边）', JSON.stringify(afterSel));

  // 面板：重绘路径（依赖被删后重绘）⇒ 收起
  const b6c = await ev(`(()=>{
    const p = window._cutPlayer;
    const a = p.findNode(${JSON.stringify(b6setup.a)}), b = p.findNode(${JSON.stringify(b6setup.b)});
    p.dependencies.length = 0;
    p.addDependency(a.id, b.id, 'onComplete', 0);
    window.renderFlowGraph();
    const depId = p.dependencies[0].id;
    const c = document.getElementById('flowCanvas'); const cr = c.getBoundingClientRect();
    const el = document.querySelector('#flowCanvas path[data-dep-id="'+depId+'"]');
    const pt = el.getPointAtLength(el.getTotalLength()*0.5);
    return { depId, px: cr.left+pt.x-c.scrollLeft, py: cr.top+pt.y-c.scrollTop };
  })()`);
  await clickAt(b6c.px, b6c.py);
  const beforeRedraw = await ev(`getComputedStyle(document.getElementById('depEditor')).display`);
  await ev(`(()=>{ const p=window._cutPlayer; p.dependencies.length=0; window.renderFlowGraph(); return true; })()`);
  const afterRedraw = await ev(`getComputedStyle(document.getElementById('depEditor')).display`);
  rec(beforeRedraw === 'flex' && afterRedraw === 'none',
    'B6-6 重绘路径：依赖已不存在时面板自动收起（不留一条指向空边的面板）', beforeRedraw + ' → ' + afterRedraw);

  // ═══════════════════════════ B7 满泳道时点空白 ═══════════════════════════
  lines.push('\n===== B7 满泳道空白命中率 =====');
  const b7 = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0;
    for (const id of ['A','B','C']) { p.addTrack('hero',[0,15,0]); }
    p.tracks[0].id='A'; p.tracks[1].id='B'; p.tracks[2].id='C';
    // 5 条镜头泳道（lane 0..4）都塞节点 ⇒ 8 行铺满（审计里 11147 点只有 1 点命中 svg 的场景）
    for (let lane=0; lane<5; lane++) p.cameraTrack.nodes.push({ id:'c'+lane, type:'cut', shotType:'MEDIUM', time:1+lane*2, lane, duration:2, subject:'A' });
    p.addNode('A',{type:'walk',label:'行走',duration:2},1);
    p.addNode('B',{type:'wave',label:'挥手',duration:2},2);
    document.getElementById('expandFlowBtn').click();
    window.renderFlowGraph();
    const c = document.getElementById('flowCanvas'); const cr = c.getBoundingClientRect();
    let blank=0, total=0, oldBlank=0, skipped=0;
    const step=12;
    // 分母只收「点击能到画布」的点：浮层（依赖/替换面板）覆盖的地方，click 事件根本不到 #flowCanvas，
    // 把它们算进分母会把「浮层挡住」当成「空白不可达」，掩盖真问题。
    // ⚠ 采样坐标是**视口坐标**（elementFromPoint 的口径），所以从 canvas 的 rect 起算，
    //   并裁到视口内（画布底部可能伸出窗口，那部分点 elementFromPoint 返回 null）。
    // 用 clientWidth/clientHeight（不含滚动条）——画布是可滚的，右/下边缘十几像素是滚动条，
    // 点在那儿根本不产生 click 事件（会被误判成「空白不可达」）。
    const X0 = Math.round(cr.left) + 6, X1 = Math.round(cr.left + c.clientWidth) - 6;
    const Y0 = Math.max(Math.round(cr.top), 0) + 6, Y1 = Math.round(cr.top + c.clientHeight) - 6;
    for (let y=Y0; y<Y1; y+=step) {
      for (let x=X0; x<X1; x+=step) {
        const h = window._flowHitAt(x, y);
        const inCanvas = h.el && (h.el === c || c.contains(h.el));
        if (!inCanvas) { skipped++; continue; }
        total++;
        if (!h.nodeId && !h.depId) blank++;
        if (h.el === c || h.el.tagName === 'svg') oldBlank++;   // 旧判据：e.target === canvas || tagName==='svg'
      }
    }
    // 找一个空白点（给真实点击用）：从右下角向左上扫，且必须落在画布上
    let pick=null;
    for (let y=Y1-6; y>Y0 && !pick; y-=7) for (let x=X1-6; x>X0 && !pick; x-=7) {
      const h = window._flowHitAt(x, y);
      const inCanvas = h.el && (h.el === c || c.contains(h.el));
      if (inCanvas && !h.nodeId && !h.depId) pick = { x: Math.round(x), y: Math.round(y) };
    }
    return { blank, total, rate: +(blank/total*100).toFixed(2), oldBlank, oldRate: +(oldBlank/total*100).toFixed(3),
      skipped, lanes: c.querySelectorAll('rect').length, pick };
  })()`);
  rec(b7 && b7.rate > 90,
    'B7-1 满泳道（8 行）时空白采样命中率 >90%（白名单反面判据）',
    b7 ? `${b7.blank}/${b7.total} = ${b7.rate}%` : 'n/a');
  rec(b7 && b7.oldRate < 90 && b7.rate > b7.oldRate * 5,
    'B7-2 对照：同一采样下旧判据（tagName===\'svg\'）远达不到 90% 门槛 —— 不是采样标准放宽',
    b7 ? `新 ${b7.rate}% vs 旧 ${b7.oldRate}%` : 'n/a');
  note(`采样步长 12px：画布可达点 ${b7.total}（浮层覆盖 ${b7.skipped} 点不计入）；空白 ${b7.blank}（${b7.rate}%），旧判据 ${b7.oldBlank}（${b7.oldRate}%）；泳道背景 rect ${b7.lanes} 个`);

  // 真实点击空白 ⇒ 取消选中
  const sel = await ev(`(()=>{
    const p = window._cutPlayer;
    const g = document.querySelector('#flowCanvas g[data-node-id="'+p.tracks[0].nodes[0].id+'"]');
    const r = g.querySelector('rect'); const svg = window._flowSvg; const sr = svg.getBoundingClientRect();
    const c = document.getElementById('flowCanvas');
    return { id: g.dataset.nodeId, sw: +r.getAttribute('stroke-width'),
      x: sr.left + (+r.getAttribute('x')) + (+r.getAttribute('width'))/2 - c.scrollLeft,
      y: sr.top + (+r.getAttribute('y')) + (+r.getAttribute('height'))/2 - c.scrollTop };
  })()`);
  await clickAt(sel.x, sel.y);
  const selOn = await ev(`(()=>{const p=window._cutPlayer;const g=document.querySelector('#flowCanvas g[data-node-id="'+p.tracks[0].nodes[0].id+'"]');return +g.querySelector('rect').getAttribute('stroke-width');})()`);
  rec(selOn === 3, 'B7-3 前置：真实点击节点 ⇒ 选中态（stroke-width 3）', String(selOn));
  // 选中节点会浮出「替换动作」面板（占底部一条）⇒ 空白点要在**当前 UI 状态**下重挑，
  // 挑一个「点得到画布、且不是节点/边」的点（判据不许挑一个被浮层挡住的点然后说不可达）。
  const pickNow = await ev(`(()=>{
    const c = document.getElementById('flowCanvas'); const cr = c.getBoundingClientRect();
    const X0 = Math.round(cr.left)+6, X1 = Math.round(cr.left + c.clientWidth)-6;
    const Y0 = Math.max(Math.round(cr.top),0)+6, Y1 = Math.round(cr.top + c.clientHeight)-6;
    for (let y=Y1-6; y>Y0; y-=7) for (let x=X1-6; x>X0; x-=7) {
      const h = window._flowHitAt(x, y);
      const inCanvas = h.el && (h.el === c || c.contains(h.el));
      if (inCanvas && !h.nodeId && !h.depId) return { x: Math.round(x), y: Math.round(y) };
    }
    return null;
  })()`);
  rec(!!pickNow, 'B7-4 当前 UI 状态下仍存在可点的空白（浮层只占底部一条，空白不被挤没）', JSON.stringify(pickNow));
  await clickAt(pickNow.x, pickNow.y);
  const selOff = await ev(`(()=>{const p=window._cutPlayer;const g=document.querySelector('#flowCanvas g[data-node-id="'+p.tracks[0].nodes[0].id+'"]');return +g.querySelector('rect').getAttribute('stroke-width');})()`);
  rec(selOff === 1, 'B7-5 真实点击空白采样点 ⇒ 选中被取消（stroke-width 回到 1）', `点 (${pickNow.x},${pickNow.y}) → ${selOff}`);
  // 点节点不算空白（反面判据不能把节点也当空白）
  await clickAt(sel.x, sel.y);
  const selAgain = await ev(`(()=>{const p=window._cutPlayer;const g=document.querySelector('#flowCanvas g[data-node-id="'+p.tracks[0].nodes[0].id+'"]');return +g.querySelector('rect').getAttribute('stroke-width');})()`);
  rec(selAgain === 3, 'B7-6 点节点不判为空白（选中保持）', String(selAgain));

  lines.push('\nEXCEPTIONS ' + JSON.stringify(exs.slice(0, 5)));
  const json = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), b4: { w: [A4 && A4.w, B4 && B4.w], hit: denseOk }, b5, b7 }, null, 2);
  lines.push(`\n通过 ${pass} / 失败 ${fail}`);
  fs.writeFileSync(path.join(__dirname, 'P257-flow-geometry-hit.out'), lines.join('\n') + '\nJSON_BEGIN\n' + json + '\nJSON_END\n');
  console.log(lines.join('\n'));
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail) console.log('失败项：\n' + failures.join('\n'));
  edge.kill();
  process.exit(fail ? 1 : 0);
})();
