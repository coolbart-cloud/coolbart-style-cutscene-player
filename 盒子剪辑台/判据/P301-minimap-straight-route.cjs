/**
 * P301-minimap-straight-route.cjs —— 2026-12-29 小地图拖点时邻接路线保持直线 & 不产生瞬移虚线
 *
 * 根因（旧行为）：
 *   1) 拖移动端点走 _buildWalkPath(BFS) → 绕建筑生成中间折点，路线出现新折线；
 *   2) 只改当前节点，不重接邻接的固定点/移动段 → 邻接处世界距离 >0.05，地图画出琥珀瞬移虚线；
 *   3) 暂存预览里隐式固定点用 p.resolveNodePosition 读原始 node.path，不读暂存 → 预览留在旧位。
 *
 * 新合同（游戏路径 keyframe 语义）：
 *   拖动一条带时序的位置点，当前点与相邻路线一起重接为直线；同站隐式固定点随动；
 *   不新增隐藏路点、不产生琥珀瞬移虚线；不改 time / duration（速度变化交由既有预算条提示）。
 *
 * 覆盖：
 *   S1 直接拖点不再调用 _buildWalkPath；handleIntentMove 走统一重接函数
 *   S2 暂存预览的隐式固定点回溯前序「有效」移动终点
 *   F1 拖中间固定点：前一段移动终点=新点、后一段移动起点=新点，两段均为 2 点直线；无琥珀虚线
 *   F2 时间/时长不被改写（暂存仅 position/path）
 *   F3 部署后真实节点写回直线路径与位置，后续固定点仍衔接零缺口
 *   F4 拖移动终点：当前移动段压直、后侧隐式固定点与下一段移动起点/整段直线跟随；无琥珀虚线
 *   F5 拖移动起点：前侧隐式固定点与上一段移动终点/整段直线跟随；无琥珀虚线
 *   E  全程零 JS 异常
 *
 * 依赖：5010 在跑。串行执行（避免 headless 并行假红）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9469;
const URL = 'http://localhost:5010/cut-player.html?rev=p301';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const eq2 = (a, b, tol = 0.06) => Array.isArray(a) && Array.isArray(b) && near(a[0], b[0], tol) && near(a[2], b[2], tol);

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p301-profile-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE（5010 未启动？）' })); try { edge.kill(); } catch (e) {} process.exit(3); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++mid;
    const timer = setTimeout(() => { pend.delete(i); rej(new Error('CDP timeout: ' + method)); }, 20000);
    pend.set(i, (m) => { clearTimeout(timer); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const mouseMove = async (x, y, buttons = 0, button = 'none') => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons });
  };
  const dragAt = async (x, y, dx, dy) => {
    await mouseMove(x, y);
    await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(45);
    await mouseMove(x + dx, y + dy, 1, 'left');
    await sleep(150);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(260);
  };
  const esc = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(220);
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 240000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');

    // ===== 静态锚 =====
    const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
    const dd0 = html.indexOf('if (dragState.kind === \'move\') {');
    const dd1 = html.indexOf('syncEditCharacters();     // 【第129轮】拖动即时更新编辑态替身', dd0);
    const ddSeg = html.slice(dd0, dd1);
    ok(dd0 > 0 && ddSeg.includes('applyStraightRouteEdit') && !ddSeg.includes('_buildWalkPath'),
      'S1a 直接拖移动点改为统一直线重接，不再调用 _buildWalkPath 生成折线');
    const im0 = html.indexOf('function handleIntentMove(e)');
    const im1 = html.indexOf('// 【第50轮·P1 §3.3】两类动作分显示', im0);
    const imSeg = html.slice(im0, im1);
    ok(im0 > 0 && imSeg.includes('applyStraightRouteEdit') && !imSeg.includes('_buildWalkPath'),
      'S1b 右键调整态拖动同样走统一直线重接（不再 BFS 折线）');
    const cp0 = html.indexOf('function collectTrackPoints(charId)');
    const cp1 = html.indexOf('// ---------- 渲染小地图', cp0);
    const cpSeg = html.slice(cp0, cp1);
    ok(cpSeg.includes('effectiveNode(sorted[k].id, sorted[k])') && cpSeg.includes('pn.path[pn.path.length - 1]'),
      'S2 暂存预览中隐式固定点回溯前序「有效」移动终点');

    await sleep(2600);

    // ===== 场景 A：定1 [2,2] → M1 walk → 隐式固定 F2 [8,2] → M2 带折线 [8,2]→[8,4]→[14,6] → 隐式固定 F3 =====
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [2,0,2]);
      const f1 = p.addNode('A', { type:'wave', duration:1, position:[2,0,2], facing:0 }, 0.5);
      const m1 = p.addNode('A', { type:'walk', duration:2, path:[[2,0,2],[8,0,2]], startFacing:0, endFacing:0 }, 2.0);
      const f2 = p.addNode('A', { type:'slash', duration:1, position:[8,0,2], facing:0 }, 4.5);
      const m2 = p.addNode('A', { type:'walk', duration:2, path:[[8,0,2],[8,0,4],[14,0,6]], startFacing:0, endFacing:0 }, 6.0);
      const f3 = p.addNode('A', { type:'wave', duration:1, position:[14,0,6], facing:0 }, 8.5);
      delete f2.position; delete f3.position;   // 模拟宏导入/旧数据里的隐式固定点
      p.addTrack('villager', [2,0,12]);
      const bm0 = p.addNode('B', { type:'walk', duration:2, path:[[2,0,12],[4,0,12],[8,0,12]], startFacing:0, endFacing:0 }, 1.0);
      const bf0 = p.addNode('B', { type:'wave', duration:1, position:[8,0,12], facing:0 }, 3.5);
      const bm1 = p.addNode('B', { type:'walk', duration:2, path:[[8,0,12],[10,0,12],[14,0,16]], startFacing:0, endFacing:0 }, 5.0);
      const bf1 = p.addNode('B', { type:'slash', duration:1, position:[14,0,16], facing:0 }, 7.5);
      const bm2 = p.addNode('B', { type:'walk', duration:2, path:[[14,0,16],[14,0,20],[20,0,20]], startFacing:0, endFacing:0 }, 9.0);
      const bf2 = p.addNode('B', { type:'wave', duration:1, position:[20,0,20], facing:0 }, 11.5);
      delete bf0.position; delete bf1.position; delete bf2.position;
      window._refreshAll();
      return { f1:f1.id, m1:m1.id, f2:f2.id, m2:m2.id, f3:f3.id,
               bm0:bm0.id, bf0:bf0.id, bm1:bm1.id, bf1:bf1.id, bm2:bm2.id, bf2:bf2.id };
    })()`);
    ok(setup && setup.f1 && setup.bm0, 'F0 造场景成功', JSON.stringify(setup));

    const openEdit = async (t, charId = 'A') => {
      await ev(`(()=>{const p=window._cutPlayer; p.seek(${t}); window._refreshAll(); return p.timeline.currentTime;})()`);
      await sleep(320);
      await ev(`window._openMinimap && window._openMinimap(null, '${charId}'); true`);
      await sleep(760);
      await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
      await sleep(430);
    };

    // ===== F1/F2：拖中间固定点（隐式 F2），两侧邻接路线保持直线且无琥珀虚线 =====
    await openEdit(4.6, 'A');
    let dbg = await ev(`window._minimapDebug()`);
    ok(dbg && dbg.curNodeId === setup.f2, 'F1a 当前动作=中间隐式固定点 F2（t=4.6）', JSON.stringify(dbg && dbg.curNodeId));
    const mapD = dbg.mapData;
    const spanX = mapD.viewMaxX - mapD.viewMinX, spanZ = mapD.viewMaxZ - mapD.viewMinZ;
    const ptF2 = await ev(`window._minimapToScreen(8, 2)`);
    const innerW = (1 - 0.12) * ptF2.rect.w, innerH = (1 - 0.12) * ptF2.rect.h;
    const expX = px => px / innerW * spanX, expZ = py => py / innerH * spanZ;
    const qX = 8 + expX(14), qZ = 2 + expZ(7);   // 拖 (14,7)px
    await dragAt(ptF2.x, ptF2.y, 14, 7);
    dbg = await ev(`window._minimapDebug()`);
    const pd = dbg.pending || {};
    const f2pos = pd[setup.f2] && pd[setup.f2].position;
    const m1p = pd[setup.m1] && pd[setup.m1].path;
    const m2p = pd[setup.m2] && pd[setup.m2].path;
    ok(!!f2pos && near(f2pos[0], qX, 0.08) && near(f2pos[2], qZ, 0.08),
      'F1b 被拖固定点 F2 精确落在指针位移处', JSON.stringify({ f2pos, exp: [qX, qZ] }));
    ok(Array.isArray(m1p) && m1p.length === 2 && eq2(m1p[0], [2, 0, 2]) && eq2(m1p[1], f2pos || [qX, 0, qZ], 0.08),
      'F1c 前邻移动段重接为 2 点直线 [原起点 → 新点]（无 BFS 折线）', JSON.stringify(m1p));
    ok(Array.isArray(m2p) && m2p.length === 2 && eq2(m2p[0], f2pos || [qX, 0, qZ], 0.08) && eq2(m2p[1], [14, 0, 6]),
      'F1d 后邻移动段重接为 2 点直线 [新点 → 原终点]（旧中间折点被压直）', JSON.stringify(m2p));
    const amberA = (dbg.linkDraws || []).filter(l => l.charId === 'A' && l.amber);
    ok(amberA.length === 0, 'F1e 拖完中间固定点后 A 轨无琥珀瞬移虚线（邻接 gap≤0.05）',
      JSON.stringify({ amberA, links: (dbg.linkDraws || []).filter(l => l.charId === 'A') }));
    ok(!pd[setup.f2]?.time && !pd[setup.f2]?.duration && !pd[setup.m1]?.time && !pd[setup.m1]?.duration && !pd[setup.m2]?.time && !pd[setup.m2]?.duration,
      'F2 拖点只改几何：暂存不含 time/duration（不压缩/联动播放时长）', JSON.stringify(Object.keys(pd).map(k => [k, Object.keys(pd[k])])));
    const ptsA = (dbg.trackPoints || []).filter(it => it.charId === 'A');
    const f2Item = ptsA.find(it => it.nodeId === setup.f2);
    ok(!!f2Item && near(f2Item.pts[0][0], qX, 0.08) && near(f2Item.pts[0][1], qZ, 0.08),
      'F1f 预览中隐式固定点 F2 也显示在新位（不留在旧位拉虚线）', JSON.stringify(f2Item && f2Item.pts));

    // ===== F3：部署写回真实节点 =====
    const dep = await ev(`(()=>{const n=window._deployPendingEdits(); return n;})()`);
    await sleep(350);
    const after = await ev(`(()=>{const p=window._cutPlayer; const g=id=>{const n=p.findNode(id); return { path:n&&n.path?n.path.map(q=>[...q]):null, position:n&&n.position?[...n.position]:null, duration:n&&n.duration, time:n&&n.time };}; return { f2:g('${setup.f2}'), m1:g('${setup.m1}'), m2:g('${setup.m2}'), f3:g('${setup.f3}') };})()`);
    ok(dep >= 3 && after.m1.path && after.m1.path.length === 2 && eq2(after.m1.path[1], [qX, 0, qZ], 0.08)
      && after.f2.position && eq2(after.f2.position, [qX, 0, qZ], 0.08)
      && after.m2.path && after.m2.path.length === 2 && eq2(after.m2.path[0], [qX, 0, qZ], 0.08) && eq2(after.m2.path[1], [14, 0, 6]),
      'F3 部署后真实节点写回：F2 新位 + 前后两段均 2 点直线', JSON.stringify(after));
    ok(after.m1.duration === 2 && after.m2.duration === 2 && after.f2.duration === 1 && after.m1.time === 2 && after.m2.time === 6,
      'F3b 部署后各动作 time/duration 保持原值（无时间压缩/联动）', JSON.stringify(after));
    await esc();

    // ===== F4：拖移动终点（B 轨 bm1 终点），当前段+后侧固定点+下一段全部接直 =====
    await openEdit(5.2, 'B');
    dbg = await ev(`window._minimapDebug()`);
    ok(dbg && dbg.curNodeId === setup.bm1, 'F4a 当前动作=移动节点 bm1（t=5.2）', JSON.stringify(dbg && dbg.curNodeId));
    const mapB = dbg.mapData;
    const spanBX = mapB.viewMaxX - mapB.viewMinX, spanBZ = mapB.viewMaxZ - mapB.viewMinZ;
    const ptEnd = await ev(`window._minimapToScreen(14, 16)`);
    const bw = (1 - 0.12) * ptEnd.rect.w, bh = (1 - 0.12) * ptEnd.rect.h;
    const bqx = 14 + 12 / bw * spanBX, bqz = 16 + 6 / bh * spanBZ;
    await dragAt(ptEnd.x, ptEnd.y, 12, 6);
    dbg = await ev(`window._minimapDebug()`);
    const pB = dbg.pending || {};
    const bm1p = pB[setup.bm1] && pB[setup.bm1].path;
    const bf1pos = pB[setup.bf1] && pB[setup.bf1].position;
    const bm2p = pB[setup.bm2] && pB[setup.bm2].path;
    ok(Array.isArray(bm1p) && bm1p.length === 2 && eq2(bm1p[0], [8, 0, 12]) && eq2(bm1p[1], [bqx, 0, bqz], 0.08),
      'F4b 拖移动终点：当前移动段压直为 [原起点 → 新终点]', JSON.stringify(bm1p));
    ok(!!bf1pos && eq2(bf1pos, [bqx, 0, bqz], 0.08),
      'F4c 后侧隐式固定点 F1 随新终点移动（不留在旧位拉虚线）', JSON.stringify(bf1pos));
    ok(Array.isArray(bm2p) && bm2p.length === 2 && eq2(bm2p[0], [bqx, 0, bqz], 0.08) && eq2(bm2p[1], [20, 0, 20]),
      'F4d 下一段移动起点接到新终点并压成 2 点直线', JSON.stringify(bm2p));
    const amberB = (dbg.linkDraws || []).filter(l => l.charId === 'B' && l.amber);
    ok(amberB.length === 0, 'F4e 拖移动终点后 B 轨无琥珀瞬移虚线', JSON.stringify({ amberB, links: (dbg.linkDraws || []).filter(l => l.charId === 'B') }));
    await esc();
    await ev(`(()=>{window._revertPendingEdits(); return true;})()`);
    await sleep(280);

    // ===== F5：拖移动起点（B 轨 bm1 起点 [8,12]），前侧固定点 + 上一段移动终点/整段直线跟随 =====
    await openEdit(5.2, 'B');
    const ptStart = await ev(`window._minimapToScreen(8, 12)`);
    const mb = await ev(`window._minimapDebug()`);
    const mapB2 = mb.mapData;
    const spanB2X = mapB2.viewMaxX - mapB2.viewMinX, spanB2Z = mapB2.viewMaxZ - mapB2.viewMinZ;
    const sPt = await ev(`window._minimapToScreen(8, 12)`);
    const sw = (1 - 0.12) * sPt.rect.w, sh = (1 - 0.12) * sPt.rect.h;
    const sqx = 8 - 10 / sw * spanB2X, sqz = 12 + 5 / sh * spanB2Z;
    await dragAt(sPt.x, sPt.y, -10, 5);
    dbg = await ev(`window._minimapDebug()`);
    const pB2 = dbg.pending || {};
    const bf0pos = pB2[setup.bf0] && pB2[setup.bf0].position;
    const bm0p = pB2[setup.bm0] && pB2[setup.bm0].path;
    const bm1p2 = pB2[setup.bm1] && pB2[setup.bm1].path;
    ok(!!bf0pos && eq2(bf0pos, [sqx, 0, sqz], 0.08),
      'F5a 拖移动起点：前侧隐式固定点 F0 随新起点移动', JSON.stringify(bf0pos));
    ok(Array.isArray(bm0p) && bm0p.length === 2 && eq2(bm0p[0], [2, 0, 12]) && eq2(bm0p[1], [sqx, 0, sqz], 0.08),
      'F5b 上一段移动终点接到新起点并压成 2 点直线', JSON.stringify(bm0p));
    ok(Array.isArray(bm1p2) && bm1p2.length === 2 && eq2(bm1p2[0], [sqx, 0, sqz], 0.08) && eq2(bm1p2[1], [14, 0, 16]),
      'F5c 当前移动段压直为 [新起点 → 原终点]', JSON.stringify(bm1p2));
    const amberB2 = (dbg.linkDraws || []).filter(l => l.charId === 'B' && l.amber);
    ok(amberB2.length === 0, 'F5d 拖移动起点后 B 轨无琥珀瞬移虚线', JSON.stringify({ amberB2, links: (dbg.linkDraws || []).filter(l => l.charId === 'B') }));
    await esc();

    ok(exs.length === 0, 'E 全程零 JS 异常', exs.join(' | ').slice(0, 500));
    console.log(JSON.stringify({ pass, fail, failures }));
  } catch (e) {
    console.log(JSON.stringify({ pass, fail, failures, fatal: e && e.message || String(e) }));
    process.exitCode = 2;
  } finally {
    clearTimeout(dog);
    try { edge.kill(); } catch (e) {}
  }
  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
})();
