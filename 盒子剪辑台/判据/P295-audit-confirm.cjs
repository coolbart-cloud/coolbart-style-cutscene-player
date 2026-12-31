/**
 * P295-audit-confirm — 第292轮只读审计的「缺陷确认」探针
 *
 * ⚠⚠ 断言方向警示（第 11 轮 J-03）：
 *   本判据是**缺陷确认型**（polarity: confirm-defect）——PASS = 缺陷确认成立，
 *   FAIL = 缺陷已被推翻（好消息）或环境前置不满足。**FAIL 不是产品红！**
 *   第 9 轮曾把本判据的 FAIL 当成产品缺陷登记（连累 09/10 号文档），勿再重演。
 *   第 10 轮实测：A/B/C 三组全 FAIL ⇒ 三条缺陷全部不成立（带子没落错槽、
 *   磁力没被暂存覆盖、小地图确实重绘）。
 *
 * 目的：把审计报告里三条「疑似」变成实测坐实。断言方向全部是「缺陷存在」——
 *   PASS = 缺陷确认成立，FAIL = 审计结论被推翻（或环境前置不满足）。
 *
 * A 组 · 汇流范围带 y 落位
 *   代码事实：computeConvergeBands 产出 lane = tracks.findIndex（人物轨下标）；
 *            drawConvergeBands 调 laneGeom.top(b.lane)；
 *            调用点传入 top:(k)=>slotTop[laneIndex(k)]，而 laneIndex 是「镜头泳道 → 全局槽位」映射。
 *   ⇒ 人物轨 0 的带子应落在 slot(n+0)=自由镜头槽，人物轨 1 落在 F1 槽（n=人物轨数）。
 *
 * B 组 · 磁力 × 两阶段暂存竞态
 *   代码事实：magnetizePair → setNodePosition 直写（不经 __editStaging）；
 *            deployPendingEdits: `if (pd.position) p.setNodePosition(nodeId, pd.position)` 无条件写。
 *   ⇒ 先暂存旧位置、再磁力、再部署 ⇒ 磁力结果被旧暂存覆盖。
 *
 * C 组 · 小地图不随 refreshAll 刷新
 *   代码事实：refreshAll 链无 renderMinimap；心跳只认 world.revision。
 *   ⇒ 改半径 + refreshAll 后小地图画布字节不变；手动 _renderMinimapForPlayback 才变。
 *
 * 只读：不改产品源码，只读 DOM/数据；结束时关闭浏览器。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9447;
const URL = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P295-audit-confirm.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const evidence = {};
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
  const profile = path.join(ROOT, '判据', 'edge-p295-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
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
  if (ready !== true) {
    const txt = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2);
    fs.writeFileSync(OUT, txt); console.log(txt); edge.kill(); process.exit(1);
  }

  // ══════════ 场景：三人物轨 A/B/C + 一条汇流(A,B) + 每轨一个动作 ══════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 0, 0]);
    p.addTrack('hero', [20, 0, 0]);
    p.addTrack('hero', [40, 0, 0]);
    p.tracks[0].id = 'A'; p.tracks[1].id = 'B'; p.tracks[2].id = 'C';
    const na = p.addNode('A', { type:'wave', duration:2, label:'wa' }, 1.0);
    const nb = p.addNode('B', { type:'wave', duration:2, label:'wb' }, 1.0);
    const nc = p.addNode('C', { type:'wave', duration:2, label:'wc' }, 1.0);
    const conv = p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:6.0 }, 1.0);
    const free = p.addCameraNode({ type:'cut', lane:0, subject:'A', shotType:'MEDIUM', duration:1.0 }, 3.0);
    window._refreshAll();
    return { a:na&&na.id, b:nb&&nb.id, c:nc&&nc.id, conv:conv&&conv.id, free:free&&free.id,
             tracks:p.tracks.map(t=>t.id) };
  })()`);
  ok(setup && setup.a && setup.b && setup.conv, 'Z1 前置：三轨 + 三动作 + 汇流(A,B) + 自由镜头 建成', JSON.stringify(setup));

  // ══════════ A · 范围带 y 落位 ══════════
  await ev(`document.getElementById('expandFlowBtn').click()`);
  await sleep(900);

  const geom = await ev(`(()=>{
    const svg = window._flowSvg;
    if (!svg) return { err:'no svg' };
    const bands = [].slice.call(svg.querySelectorAll('rect[data-converge]')).map(r => ({
      track: r.getAttribute('data-converge-track'),
      y: +r.getAttribute('y'), h: +r.getAttribute('height')
    }));
    const cards = {};
    [].slice.call(svg.querySelectorAll('g[data-node-id]')).forEach(g => {
      let bb = null;
      try { bb = g.getBBox(); } catch (e) {}
      if (bb) cards[g.getAttribute('data-node-id')] = { y: bb.y, h: bb.height };
    });
    return { bands, cards, svgH: +svg.getAttribute('height') };
  })()`);

  const A = setup && setup.a, Bn = setup && setup.b, FREE = setup && setup.free;
  const cardA = geom && geom.cards ? geom.cards[A] : null;
  const cardFree = geom && geom.cards ? geom.cards[FREE] : null;
  const bandA = geom && geom.bands ? geom.bands.find(b => b.track === 'A') : null;
  const bandB = geom && geom.bands ? geom.bands.find(b => b.track === 'B') : null;
  evidence.A = { bandA, bandB, cardA, cardFree, svgH: geom && geom.svgH };

  ok(!!(geom && geom.bands && geom.bands.length === 2), 'A0 两条范围带已渲染（前置）', JSON.stringify(geom && (geom.err || geom.bands && geom.bands.length)));
  // 正确口径：单行泳道时 band.y == 人物卡 y - 37（rowTop 公式 gap=(120-46)/2）
  const expBandY = cardA ? cardA.y - 37 : null;
  ok(!!bandA && !!cardA && Math.abs(bandA.y - expBandY) <= 6,
    'A1 缺陷确认：A 轨范围带 y 应在 A 人物泳道（卡 y-37=' + (expBandY === null ? '?' : expBandY.toFixed(1)) + '）',
    JSON.stringify({ bandY: bandA && bandA.y, cardY: cardA && cardA.y, expBandY }));
  // 反面：它是不是落到了自由镜头槽（自由镜头卡 y - 37）
  const freeSlotY = cardFree ? cardFree.y - 37 : null;
  ok(!!bandA && freeSlotY !== null && Math.abs(bandA.y - freeSlotY) <= 6,
    'A2 缺陷确认：A 轨范围带实际落在「自由镜头」槽（自由卡 y-37=' + (freeSlotY === null ? '?' : freeSlotY.toFixed(1)) + '）',
    JSON.stringify({ bandY: bandA && bandA.y, freeSlotY, cardFreeY: cardFree && cardFree.y }));
  // B 轨（人物下标 1）应落到 F1 槽；此处只记录其 y 是否等于「A 槽位 + 泳道高」，供报告引用
  evidence.A.chainCheck = { bandAy: bandA && bandA.y, bandBy: bandB && bandB.y };

  await ev(`document.getElementById('collapseFlowBtn') && document.getElementById('collapseFlowBtn').click()`);
  await sleep(400);

  // ══════════ B · 磁力 × 暂存竞态 ══════════
  const race = await ev(`(()=>{
    const p = window._cutPlayer;
    const conv = p.cameraTrack.nodes.find(n => n.id === ${JSON.stringify(setup && setup.conv)});
    const trB = p.tracks.find(t => t.id === 'B');
    const nb = trB.nodes[0];
    const STAGED = [99, 15, 99];
    // 1) 模拟小地图拖点：写暂存（未部署）
    window.__editStaging.set(nb.id, { position: STAGED.slice() });
    const pendingAfterStage = window.__editStaging.pending(nb.id);
    // 2) 磁力：A 为释放方，拉 B
    const r = p.magnetizePair(conv, 'A', 'B', 1.0);
    const posAfterMagnet = nb.position.slice();
    // 3) 渲染层看到的有效值（effective）——部署前 UI 显示的是这个
    const eff = window.__editStaging.effective(nb.id, nb);
    const effPos = eff && eff.position ? eff.position.slice() : null;
    // 4) 部署：写回暂存
    const n = window.__editStaging.deploy();
    const posAfterDeploy = nb.position.slice();
    return { okMagnet: r && r.ok, reason: r && r.reason, distAfterMagnet: r && r.dist,
             pendingAfterStage: !!pendingAfterStage, posAfterMagnet, effPos, posAfterDeploy, deployedCount: n,
             staged: STAGED };
  })()`);
  evidence.B = race;

  ok(!!(race && race.okMagnet === true), 'B0 前置：磁力写值成功', JSON.stringify(race && (race.reason || race.okMagnet)));
  ok(!!(race && Array.isArray(race.posAfterMagnet) && Math.abs(race.posAfterMagnet[0] - 99) > 1),
    'B1 磁力确实直接改了 node.position（绕开暂存）', JSON.stringify(race && race.posAfterMagnet));
  ok(!!(race && Array.isArray(race.effPos) && Math.abs(race.effPos[0] - 99) < 1),
    'B2 缺陷确认：部署前 effective 仍返回暂存旧值 ⇒ UI 显示「磁力没生效」', JSON.stringify(race && race.effPos));
  ok(!!(race && Array.isArray(race.posAfterDeploy) && Math.abs(race.posAfterDeploy[0] - 99) < 1),
    'B3 缺陷确认：部署把旧暂存写回 ⇒ 磁力结果被覆盖（position 回到 [99,15,99]）', JSON.stringify(race && race.posAfterDeploy));

  // ══════════ C · 小地图不随 refreshAll 刷新 ══════════
  const mini = await ev(`(()=>{
    const hash = () => { const c = document.getElementById('minimapCanvas'); if (!c) return null;
      const s = c.toDataURL(); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h + ':' + s.length; };
    document.getElementById('openMinimapBtn').click();
    return { opened: window._isMinimapOpen ? window._isMinimapOpen() : null };
  })()`);
  await sleep(900);

  const miniTest = await ev(`(()=>{
    const p = window._cutPlayer;
    const hash = () => { const c = document.getElementById('minimapCanvas'); if (!c) return null;
      const s = c.toDataURL(); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h + ':' + s.length; };
    const conv = p.cameraTrack.nodes.find(n => n.id === ${JSON.stringify(setup && setup.conv)});
    const before = hash();
    p.setCameraParam(conv.id, 'radius', 25);        // 半径 8 → 25，圈应明显变大
    window._refreshAll();
    const afterRefresh = hash();
    const hb = window._minimapSyncHeartbeat ? window._minimapSyncHeartbeat() : null;
    const afterHeartbeat = hash();
    window._renderMinimapForPlayback();             // 手动重绘（播放循环每帧会调）
    const afterManual = hash();
    return { before, afterRefresh, afterHeartbeat, afterManual, hb,
             radiusNow: p.convergeRadius(conv) };
  })()`);
  evidence.C = { mini, miniTest };

  ok(!!(mini && mini.opened === true), 'C0 前置：小地图已打开', JSON.stringify(mini));
  ok(!!(miniTest && miniTest.radiusNow === 25), 'C1 前置：半径已改到 25（圈应有可见变化）', JSON.stringify(miniTest && miniTest.radiusNow));
  ok(!!(miniTest && miniTest.before && miniTest.afterRefresh && miniTest.before === miniTest.afterRefresh),
    'C2 缺陷确认：改半径 + refreshAll 后小地图画布字节完全不变（无人重绘）',
    JSON.stringify({ before: miniTest && miniTest.before, afterRefresh: miniTest && miniTest.afterRefresh }));
  ok(!!(miniTest && miniTest.hb === false), 'C3 缺陷确认：心跳只认 world.revision ⇒ 返回 false 不重绘', JSON.stringify(miniTest && miniTest.hb));
  ok(!!(miniTest && miniTest.afterManual && miniTest.afterManual !== miniTest.afterRefresh),
    'C4 对照：手动 _renderMinimapForPlayback 后画布确实变化 ⇒ C2 不是「画不出变化」而是「没人调」',
    JSON.stringify({ afterRefresh: miniTest && miniTest.afterRefresh, afterManual: miniTest && miniTest.afterManual }));

  const txt = JSON.stringify({
    title: 'P295 缺陷确认（PASS = 缺陷成立）',
    pass, fail, failures, evidence,
    exceptions: exs.slice(0, 5)
  }, null, 2);
  fs.writeFileSync(OUT, txt);
  // 【第 11 轮 J-03】缺陷确认型判据：FAIL = 缺陷被推翻（好消息）。汇总行必须说清方向，
  // 防止再次被当成产品红登记进账本（第 9 轮教训）。
  console.log('[方向提示] 本判据为缺陷确认型：FAIL = 缺陷已推翻（审计结论不成立）；PASS = 缺陷确认成立');
  console.log(txt);
  edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  const txt = JSON.stringify({ error: String(e && e.stack || e), pass, fail, failures }, null, 2);
  try { fs.writeFileSync(OUT, txt); } catch (_) {}
  console.log(txt);
  process.exit(3);
});
