/**
 * P242B4-lane — B4 批次「四轨 UI」验收（第246轮）
 *
 * 覆盖：
 *   A  D-11 零回归：无相机节点时时间轴 0 条、汇流图 0 条相机泳道
 *   B  单 lane0：恰好 1 条 tl-cam-track[data-lane=0]，汇流图 1 条「🎥 自由镜头」
 *   C  四轨展开：lane0（汇流/自由镜头）+ F1~F4 共 5 条轨 / 5 条泳道；F1~F4 文案与副标签正确
 *      ⚠ 注意：converge 节点没有 lane 字段 ⇒ (lanes ?? 0) === 0，属 lane0。这是正确行为，
 *        不是缺陷——「汇流镜头属于自由镜头轨」是既有语义（html:8163 原先只有一条镜头泳道）。
 *   D  绘制序：F4 节点在 DOM 中位于 F1 之后（SVG 无 z-index ⇒ 文档序 = 绘制序）
 *   E  U-3 拖拽（★ 第276轮订正为两阶段语义）：拖 F2 副本 +90px ⇒ 暂存层 time=3.5、
 *      node.time 仍 2.0（未部署不落盘）；点「⚡ 部署」⇒ node.time 真落盘 3.5、暂存清空；
 *      来源动作 time 逐位不变（===）；来源轨 nodes 数量不变；时间轴块 left 与 node.time 同源。
 *      ⚠ 原 E1/E4 断言「拖完立即读 node.time=3.5」恒红，原因是漏看了两阶段提交
 *        （doc166 §10 S5-15 选项①），不是功能缺陷。全链实证 = P251-flow-two-phase（14/0）。
 *   F  真实鼠标路径：点汇流图 F3 副本 ⇒ 选中态生效（C-23「鼠标点得到」）
 *   G  U-4 入口：选中汇流动作 ⇒ 提示可用；点 F1 ⇒ 新增副本；再点同钮 ⇒ 只选中不新增
 *   H  U-4 提示：选中非汇流动作 ⇒ 视觉置灰但可点，点击给出「不在汇流镜头范围内」
 *   I  U-4 提示：无选中 ⇒ 提示「先在汇流图或时间线选中一个动作节点」
 *
 * 【为什么不用 sixway-lib.boot】本机 boot() 在 spawn 之前卡死（不进入 poll 的 30s 超时）：
 * 9421 端口从未监听、profile 目录从未创建、进程 9 分钟不退出。本探针自带最小 CDP 客户端。
 * 该环境缺陷单独登记为 B4-E1，不影响判据本身。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9432;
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

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-b4-' + PORT);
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
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const clickAt = async (x, y) => {
    // ★ 必须先派发一次 mouseMoved 建立 hover 目标：只发 pressed+released 时，绑在 mousedown 上的
    //   处理器能收到，但 **click 永不合成**（本批实测：md/mu/cl = 1/1/0）。见 B4-E2。
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
  };
  const drag = async (x1, y1, dx) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + dx * i / 6, y: y1, button: 'left', buttons: 1 });
      await sleep(50);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1 + dx, y: y1, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(600);
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev(`(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()`);
  ok(ready === true, 'A0 页面就绪（_cutPlayer 存在）', String(ready));
  if (ready !== true) {
    console.log('__P242B4_RESULT__');
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
    edge.kill(); process.exit(1);
  }

  const reset = async () => ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.length = 0;
    p.tracks.forEach(t => { t.nodes.length = 0; });
    if (p.tracks.length < 2) p.addTrack('hero', [10, 15, 0]);
    p.tracks[0].position = [0, 15, 0];
    if (p.tracks[1]) p.tracks[1].position = [10, 15, 0];
    window._refreshAll();
    return { tracks: p.tracks.length, cams: p.cameraTrack.nodes.length };
  })()`);
  const openFlow = async () => {
    await ev(`(()=>{ const b=document.getElementById('expandFlowBtn'); if(b) b.click(); return 1; })()`);
    await sleep(500);
  };

  // ═══ A：常驻五轨（第290轮推翻 R-D11，原「只渲染有节点的 lane」）═══
  await reset();
  await openFlow();
  const a0 = await ev(`(()=>{
    const rows = document.querySelectorAll('.tl-cam-track').length;
    const camTexts = [...document.querySelectorAll('#flowCanvas text')].map(t=>t.textContent).filter(s=>s==='🎥 自由镜头'||/^F\\d 机位$/.test(s));
    return { rows, camLaneTexts: camTexts, flowSvg: !!document.querySelector('#flowCanvas svg') };
  })()`);
  ok(a0 && a0.flowSvg === true, 'A0b 汇流图已展开（svg 存在，否则 A1/A2 会因未渲染而假绿）', JSON.stringify(a0 && a0.flowSvg));
  ok(a0 && a0.rows === 5, 'A1 无相机节点 ⇒ 时间轴仍 5 条常驻轨（第290轮推翻 R-D11）', JSON.stringify(a0 && a0.rows));
  ok(a0 && JSON.stringify(a0.camLaneTexts) === JSON.stringify(['🎥 自由镜头','F1 机位','F2 机位','F3 机位','F4 机位']), 'A2 无相机节点 ⇒ 汇流图仍 5 条常驻泳道（顺序 自由+F1~F4）', JSON.stringify(a0 && a0.camLaneTexts));

  // ═══ B：单 lane0 ═══
  await ev(`(()=>{ window._cutPlayer.addCameraNode({ type:'cut', shotType:'MEDIUM' }, 1); window._refreshAll(); return 1; })()`);
  await sleep(300);
  const b0 = await ev(`(()=>{
    const rows = [...document.querySelectorAll('.tl-cam-track')];
    return { n: rows.length, lanes: rows.map(r=>r.dataset.lane), heads: rows.map(r=>r.querySelector('.name')?.textContent),
             laneTexts: [...document.querySelectorAll('#flowCanvas text')].map(t=>t.textContent).filter(s=>s==='🎥 自由镜头'||/^F\\d 机位$/.test(s)) };
  })()`);
  ok(b0 && b0.n === 5, 'B1 单个 lane0 相机节点 ⇒ 仍是 5 条常驻轨（节点不改变轨数）', JSON.stringify(b0 && b0.n));
  ok(b0 && b0.lanes[0] === '0', 'B2 该轨 data-lane=0', JSON.stringify(b0 && b0.lanes));
  ok(b0 && b0.heads[0] === '🎥 自由镜头', 'B3 该轨头文案 = 自由镜头', JSON.stringify(b0 && b0.heads));
  ok(b0 && JSON.stringify(b0.laneTexts) === JSON.stringify(['🎥 自由镜头','F1 机位','F2 机位','F3 机位','F4 机位']), 'B4 汇流图 5 条常驻泳道（B9·7-3 标签 + 第290轮常驻）', JSON.stringify(b0 && b0.laneTexts));

  // ═══ C：四轨展开 ═══
  const c0 = await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.length = 0;
    p.tracks.forEach(t => { t.nodes.length = 0; });
    p.tracks[0].position = [0, 15, 0];
    if (p.tracks[1]) p.tracks[1].position = [10, 15, 0];
    const src = p.addNode('A', { type:'walk', duration:3 }, 2);
    p.addCameraNode({ type:'converge', group:'A,B', radius:8, duration:1.5 }, 2);
    const rs = [1,2,3,4].map(l => p.createCopy(src.id, l));
    window._refreshAll();
    return { srcId: src.id, srcTime: src.time, oks: rs.map(x=>x.ok), reasons: rs.map(x=>x.reason),
             copies: p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>({ id:n.id, lane:n.lane, time:n.time })) };
  })()`);
  ok(c0 && c0.oks.every(Boolean), 'C0 四条副本全部建成', JSON.stringify(c0 && c0.reasons));
  ok(c0 && c0.copies.length === 4, 'C1 4 条副本落在 cameraTrack', JSON.stringify(c0 && c0.copies.length));

  await sleep(400);
  const c1 = await ev(`(()=>{
    const rows = [...document.querySelectorAll('.tl-cam-track')];
    const labels = [...document.querySelectorAll('#flowCanvas text')].map(t=>t.textContent).filter(s=>s==='🎥 自由镜头'||/^F\\d 机位$/.test(s));
    // 副标签：取每个泳道 label 的相邻下一个 text（DOM 顺序 lbl→sub）
    const svg = document.querySelector('#flowCanvas svg');
    const subs = [];
    if (svg) for (const t of svg.querySelectorAll('text')) {
      if (t.textContent === '🎥 自由镜头' || /^F\\d 机位$/.test(t.textContent)) {
        const nx = t.nextElementSibling;
        subs.push({ lane: t.textContent, sub: nx ? nx.textContent : null });
      }
    }
    const order = [...document.querySelectorAll('#flowCanvas g[data-node-id]')].map(g=>g.dataset.nodeId);
    return { n: rows.length, lanes: rows.map(r=>r.dataset.lane), heads: rows.map(r=>r.querySelector('.name')?.textContent),
             labels, subs, order };
  })()`);
  ok(c1 && c1.n === 5, 'C2 时间轴 5 条相机轨（lane0 汇流 + F1~F4）', JSON.stringify({ n: c1 && c1.n, lanes: c1 && c1.lanes }));
  ok(c1 && JSON.stringify(c1.lanes) === JSON.stringify(['0','1','2','3','4']), 'C3 lane 升序 0~4', JSON.stringify(c1 && c1.lanes));
  ok(c1 && JSON.stringify(c1.heads) === JSON.stringify(['🎥 自由镜头','F1 机位','F2 机位','F3 机位','F4 机位']),
    'C4 轨头文案 lane0→F4 全部正确', JSON.stringify(c1 && c1.heads));
  ok(c1 && JSON.stringify(c1.labels) === JSON.stringify(['🎥 自由镜头','F1 机位','F2 机位','F3 机位','F4 机位']),
    'C5 汇流图五条泳道标签正确（lane0=自由镜头）', JSON.stringify(c1 && c1.labels));
  ok(c1 && c1.subs.length === 5 && c1.subs.every(x => x.sub === '1 节点'),
    'C6 每条泳道副标签按 lane 统计 = 1 节点', JSON.stringify(c1 && c1.subs));

  // ═══ D：绘制序 ═══
  const d0 = await ev(`(()=>{
    const p = window._cutPlayer;
    const byLane = {};
    for (const n of p.cameraTrack.nodes) if (n.copyOf) byLane[n.lane] = n.id;
    const order = [...document.querySelectorAll('#flowCanvas g[data-node-id]')].map(g=>g.dataset.nodeId);
    return { i1: order.indexOf(byLane[1]), i4: order.indexOf(byLane[4]), byLane };
  })()`);
  ok(d0 && d0.i1 >= 0 && d0.i4 >= 0 && d0.i4 > d0.i1,
    'D1 F4 节点在 DOM 中位于 F1 之后（SVG 无 z-index ⇒ 文档序=绘制序）', JSON.stringify({ i1: d0 && d0.i1, i4: d0 && d0.i4 }));

  // ═══ E：U-3 拖拽 ═══
  const ePre = await ev(`(()=>{
    const p = window._cutPlayer;
    const n2 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===2);
    const g = document.querySelector('#flowCanvas g[data-node-id="' + n2.id + '"]');
    g.scrollIntoView({ block:'center', inline:'center' });
    const r = g.querySelector('rect').getBoundingClientRect();
    const src = p.findNode(n2.copyOf);
    const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="' + n2.id + '"]');
    return { id:n2.id, time:n2.time, srcId:src.id, srcTime:src.time,
             srcCount:p.tracks.find(t=>t.id==='A').nodes.length, total:p.getTotalDuration(),
             left: row ? row.style.left : null,
             x:r.left + r.width/2, y:r.top + r.height/2, rect:{l:Math.round(r.left),t:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)} };
  })()`);
  ok(ePre && ePre.x > 0 && ePre.y > 0 && ePre.rect.w > 10, 'E0 拖拽前能拿到 F2 节点屏幕坐标', JSON.stringify(ePre && ePre.rect));
  if (ePre && ePre.x > 0) {
    await drag(ePre.x, ePre.y, 90);   // FLOW_PX_PER_SEC=60 ⇒ +90px = +1.5s
    // ★★ 第276轮订正（原 E1/E4 恒红）：汇流图 time 走**两阶段提交**（doc166 §10 S5-15 选项①）——
    //   拖拽只写 window.__editStaging（暂存），点「⚡ 部署」才经 deployPendingEdits → setNodeTime 落盘。
    //   原断言「拖完立即读 node.time === 3.5」在结构上永不成立 ⇒ 复跑恒 33/2。
    //   这不是功能坏：全链实证 = 判据/P251-flow-two-phase.cjs（14/0，含源码级变异 3 红）。
    const eStage = await ev(`(()=>{
      const pd = window.__editStaging ? window.__editStaging.pending('${ePre.id}') : null;
      const p = window._cutPlayer; const n2 = p.cameraTrack.nodes.find(n=>n.id==='${ePre.id}');
      return { pending: pd, nodeTime: n2 && n2.time,
               stageCount: window.__editStaging ? window.__editStaging.snapshot().size : -1 };
    })()`);
    ok(eStage && eStage.pending && eStage.pending.time === 3.5,
      'E1a 拖动 90px ⇒ 暂存层 time=3.5（两阶段·第一阶段）', JSON.stringify(eStage && eStage.pending));
    ok(eStage && eStage.nodeTime === 2 && eStage.stageCount === 1,
      'E1b 未部署 ⇒ node.time 仍 2.0（两阶段设计，非丢数据）', JSON.stringify(eStage && { t: eStage.nodeTime, n: eStage.stageCount }));

    // 第二阶段：点「⚡ 部署」真落盘
    const eDep = await ev(`(()=>{ const b=document.getElementById('flowDeployBtn'); if(!b) return null;
      const r=b.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width }; })()`);
    if (eDep && eDep.w > 4) await clickAt(eDep.x, eDep.y);

    const ePost = await ev(`(()=>{
      const p = window._cutPlayer;
      const n2 = p.cameraTrack.nodes.find(n=>n.id==='${ePre.id}');
      const src = p.findNode('${ePre.srcId}');
      const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="${ePre.id}"]');
      return { time:n2 && n2.time, srcTime:src && src.time,
               srcCount:p.tracks.find(t=>t.id==='A').nodes.length,
               stageCount: window.__editStaging ? window.__editStaging.snapshot().size : -1,
               left: row ? row.style.left : null, total: p.getTotalDuration() };
    })()`);
    ok(ePost && ePost.time === 3.5, 'E1c 点「⚡ 部署」⇒ F2 副本 time 真落盘 3.5（两阶段全链）', JSON.stringify(ePost && ePost.time));
    ok(ePost && ePost.stageCount === 0, 'E1d 部署后暂存清空（不反复叠加）', JSON.stringify(ePost && ePost.stageCount));
    ok(ePost && Object.is(ePost.srcTime, ePre.srcTime) && ePost.srcTime === 2,
      'E2 G-03 来源动作 time 逐位不变（===）', JSON.stringify({ before: ePre.srcTime, after: ePost && ePost.srcTime }));
    ok(ePost && ePost.srcCount === ePre.srcCount, 'E3 来源轨 nodes 数量不变', JSON.stringify({ before: ePre.srcCount, after: ePost && ePost.srcCount }));
    const leftOk = ePost && ePost.left && Math.abs(parseFloat(ePost.left) / 100 * ePost.total - 3.5) < 0.05;
    ok(leftOk, 'E4 时间轴块 left 与 node.time 同源（部署后 left% × total ≈ 3.5）', JSON.stringify(ePost && { left: ePost.left, total: ePost.total }));
  }

  // ═══ F：真实鼠标选中 ═══
  const fPre = await ev(`(()=>{
    const p = window._cutPlayer;
    const n3 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===3);
    const g = document.querySelector('#flowCanvas g[data-node-id="' + n3.id + '"]');
    g.scrollIntoView({ block:'center', inline:'center' });
    const r = g.querySelector('rect').getBoundingClientRect();
    return { id:n3.id, x:r.left+r.width/2, y:r.top+r.height/2 };
  })()`);
  await clickAt(fPre.x, fPre.y);
  const fPost = await ev(`(()=>{
    const row = document.querySelector('.tl-cam-track[data-lane="3"] [data-node-id="${fPre.id}"]');
    const hint = (document.getElementById('camCopyHint')||{}).textContent || '';
    return { selected: row ? row.classList.contains('selected') : false, hint };
  })()`);
  ok(fPost && fPost.selected === true, 'F1 真实鼠标点 F3 副本 ⇒ 时间轴对应块带 selected（C-23）', JSON.stringify(fPost));
  ok(fPost && fPost.hint.indexOf('当前副本的来源动作') >= 0 && fPost.hint.indexOf('已建 4 / 4') >= 0,
    'F2 选中副本 ⇒ 按钮组回溯到来源动作并显示已占 4/4（B4-D1 修正）', JSON.stringify(fPost && fPost.hint));

  // ═══ G：U-4 入口 ═══
  // ★ 必须先收起汇流图：`#flowExpand` 是覆盖整页的层（display:flex），展开时左侧面板被 SVG
  //   遮挡 ⇒ elementFromPoint 命中 `<rect>` 而非按钮，CDP 点击落在汇流图上（本批实测，B4-E3）。
  await ev(`(()=>{ const b=document.getElementById('collapseFlowBtn'); if(b) b.click(); return 1; })()`);
  await sleep(500);
  await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.filter(n=>n.copyOf).forEach(n=>p.removeCopy(n.id));
    window._refreshAll(); return 1;
  })()`);
  await ev(`(()=>{
    const p = window._cutPlayer;
    const src = p.tracks.find(t=>t.id==='A').nodes[0];
    window._selectNode(src.id,'A'); return 1;
  })()`);
  await sleep(400);
  const gPre = await ev(`(()=>{
    const hint = (document.getElementById('camCopyHint')||{}).textContent || '';
    const b = document.querySelector('#camCopyLanes button[data-lane="1"]');
    b.scrollIntoView({ block:'center' });
    const r = b.getBoundingClientRect();
    const x = r.left+r.width/2, y = r.top+r.height/2;
    const hit = document.elementFromPoint(x, y);
    return { hint, text: b.textContent, x, y, cams: window._cutPlayer.cameraTrack.nodes.length,
             scrollY: window.scrollY, hit: hit ? (hit.tagName + '::' + (hit.textContent||'').slice(0,6)) : null,
             rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
             disabled: b.disabled, pe: getComputedStyle(b).pointerEvents };
  })()`);
  console.log('GDIAG ' + JSON.stringify(gPre));
  ok(gPre && gPre.hint.indexOf('可用 F1~F4') >= 0, 'G1 选中汇流动作 ⇒ 提示「可用 F1~F4（已建 0 / 4）」', JSON.stringify(gPre && gPre.hint));
  ok(gPre && gPre.text === 'F1', 'G2 F1 按钮初始文案 = F1', JSON.stringify(gPre && gPre.text));

  await clickAt(gPre.x, gPre.y);
  const gPost = await ev(`(()=>{
    const p = window._cutPlayer;
    const copies = p.cameraTrack.nodes.filter(n=>n.copyOf);
    const b = document.querySelector('#camCopyLanes button[data-lane="1"]');
    return { n: copies.length, lanes: copies.map(n=>n.lane), text: b && b.textContent,
             hint: (document.getElementById('camCopyHint')||{}).textContent || '' };
  })()`);
  ok(gPost && gPost.n === 1 && gPost.lanes[0] === 1, 'G3 真实点击 F1 ⇒ 新增 1 条 lane=1 副本', JSON.stringify(gPost));
  ok(gPost && gPost.text === 'F1 ✓', 'G4 点后该按钮变「F1 ✓」', JSON.stringify(gPost && gPost.text));

  const g2Pre = await ev(`(()=>{ const b=document.querySelector('#camCopyLanes button[data-lane="1"]'); b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; })()`);
  await clickAt(g2Pre.x, g2Pre.y);
  const g2Post = await ev(`(()=>{ const p=window._cutPlayer; const copies=p.cameraTrack.nodes.filter(n=>n.copyOf);
    if (!copies.length) return { n:0, selected:false };
    const row = document.querySelector('.tl-cam-track[data-lane="1"] [data-node-id="' + copies[0].id + '"]');
    return { n: copies.length, selected: row ? row.classList.contains('selected') : false }; })()`);
  ok(g2Post && g2Post.n === 1, 'G5 再次点击同一 F1 ⇒ 只选中、不重复建（仍是 1 条）', JSON.stringify(g2Post));
  ok(g2Post && g2Post.selected === true, 'G6 该次点击选中的是已有副本', JSON.stringify(g2Post));

  // ═══ H：非汇流动作的可见拒绝 ═══
  const hBase = await ev(`(()=>window._cutPlayer.cameraTrack.nodes.filter(n=>n.copyOf).length)()`);
  await ev(`(()=>{
    const p = window._cutPlayer;
    const far = p.addNode('A', { type:'wave', duration:2 }, 20);
    window._selectNode(far.id, 'A');
    return 1;
  })()`);
  await sleep(400);
  const hPre = await ev(`(()=>{ const b=document.querySelector('#camCopyLanes button[data-lane="2"]'); b.scrollIntoView({block:'center'});
    const r=b.getBoundingClientRect();
    return { hint:(document.getElementById('camCopyHint')||{}).textContent||'', opacity:b.style.opacity,
             x:r.left+r.width/2, y:r.top+r.height/2 }; })()`);
  ok(hPre && hPre.hint.indexOf('不在汇流镜头范围内') >= 0, 'H1 选中非汇流动作 ⇒ 提示写明原因（不静默置灰）', JSON.stringify(hPre && hPre.hint));
  ok(hPre && hPre.opacity === '0.45', 'H2 该状态下按钮视觉置灰（opacity 0.45）', JSON.stringify(hPre && hPre.opacity));
  await clickAt(hPre.x, hPre.y);
  const hPost = await ev(`(()=>{ const p=window._cutPlayer;
    return { n:p.cameraTrack.nodes.filter(n=>n.copyOf).length, hint:(document.getElementById('camCopyHint')||{}).textContent||'' }; })()`);
  ok(hPost && hPost.n === hBase, 'H3 点击被置灰的按钮不会建出副本（数量不增）', JSON.stringify({ before: hBase, after: hPost && hPost.n }));
  ok(hPost && hPost.hint.length > 0, 'H4 点击后仍有可见提示文案', JSON.stringify(hPost && hPost.hint));

  // ═══ I：无选中 ═══
  const iBase = await ev(`(()=>window._cutPlayer.cameraTrack.nodes.filter(n=>n.copyOf).length)()`);
  await ev(`(()=>{ window._selectNode(null, null); return 1; })()`);
  await sleep(300);
  const i0 = await ev(`(()=>{ const b=document.querySelector('#camCopyLanes button[data-lane="3"]'); b.scrollIntoView({block:'center'});
    const r=b.getBoundingClientRect();
    return { hint:(document.getElementById('camCopyHint')||{}).textContent||'', x:r.left+r.width/2, y:r.top+r.height/2 }; })()`);
  ok(i0 && i0.hint.indexOf('先在汇流图') >= 0, 'I1 无选中 ⇒ 提示「先在汇流图或时间线选中一个动作节点」', JSON.stringify(i0 && i0.hint));
  await clickAt(i0.x, i0.y);
  const i1 = await ev(`(()=>({ hint:(document.getElementById('camCopyHint')||{}).textContent||'', n:window._cutPlayer.cameraTrack.nodes.filter(n=>n.copyOf).length }))()`);
  ok(i1 && i1.n === iBase, 'I2 无选中时点击不建副本（数量不增）', JSON.stringify({ before: iBase, after: i1 && i1.n }));

  console.log('__P242B4_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(2); });
