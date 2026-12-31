/**
 * P300-minimap-drag-facing.cjs —— 2026-12-29 小地图微操拖点与方向系统回归
 *
 * 覆盖：
 *   S* 静态锚：toWorld 镜像 view* 且不再 0.5 格量化；朝向半径收紧；移动项显示 endFacing
 *   D1 定点拖点只位移点数像素对应世界距离（旧缺陷：按全区 96 格反算 ⇒ 跳到数十格）
 *   D2 1px 微拖产生连续浮点位移（不被 0.5 格台阶吞掉/跳格）
 *   D3 抓取偏移：在图标边缘按下再拖，点位不瞬移到指针中心
 *   D4 移动动作起止点拖动：终点/起点都写精确指针位置（起点不再吸附到 BFS 格心）
 *   D5 右键「移动位置」受约束拖动同样保留抓取偏移且不跳远
 *   F1 编辑态朝向环半径收紧为 fixed=34 / move=28，且其他人物的焦点标记有只读朝向指针
 *   F2 普通显示模式（非编辑只读）仍画出当前人物朝向环与指针
 *   F3 移动动作显示终点朝向（endFacing），不再因只读 n.facing 而消失
 *   F4 移动动作终点左键点环进入 slot='end'（与右键「改朝向 · 终点」一致）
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
const PORT = 9468;
const URL = 'http://localhost:5010/cut-player.html?rev=p300';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p300-profile-' + Date.now());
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
  const clickAt = async (x, y, button = 'left') => {
    await mouseMove(x, y);
    await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
    await sleep(45);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    await sleep(260);
  };
  const dragAt = async (x, y, dx, dy) => {
    await mouseMove(x, y);
    await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(45);
    await mouseMove(x + dx, y + dy, 1, 'left');
    await sleep(140);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(240);
  };
  const esc = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(220);
  };
  const menuClick = async (kw) => ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU';
    const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('${kw}')); if(!b) return 'NO_ITEM'; b.click(); return 'OK';})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 260000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');

    // ===== 静态锚 =====
    const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
    const tw0 = html.indexOf('function toWorld(map, mx, my)');
    const tw1 = html.indexOf('// ---------- 打开小地图', tw0);
    const twSeg = html.slice(tw0, tw1);
    ok(tw0 > 0 && twSeg.includes('map.viewMinX') && twSeg.includes('map.viewMaxX') && !/Math\.round\([^\n]*\*\s*2\)\s*\/\s*2/.test(twSeg),
      'S1 toWorld 已镜像 view* 聚焦视野并移除 0.5 格量化');
    ok(/const FACE_RENDER_R\s*=\s*\{\s*move:\s*28,\s*fixed:\s*34\s*\}/.test(html) && /const displayFaceRadius\s*=/.test(html),
      'S2 朝向半径已收紧为 move 28 / fixed 34，并有显示态小环半径');
    const cp0 = html.indexOf('function collectTrackPoints(charId)');
    const cp1 = html.indexOf('// ---------- 渲染小地图', cp0);
    const cpSeg = html.slice(cp0, cp1);
    ok(cpSeg.includes('n.endFacing != null') && cpSeg.includes('n.startFacing != null'),
      'S3 移动项朝向取 endFacing → startFacing → facing → 0');

    await sleep(2600);

    // ===== 场景：A 固定(facing=π/2) + 位移(endFacing=1.2)；B 其他人物固定(facing=-π/2) =====
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [2,0,2]);
      const fixed = p.addNode('A', { type:'wave', duration:2, position:[16,0,2], facing: Math.PI/2 }, 0.5);
      const move = p.addNode('A', { type:'walk', duration:3, path:[[6,0,12],[10,0,14]], startFacing: 0, endFacing: 1.2 }, 3.0);
      p.addTrack('villager', [12,0,12]);
      const bFixed = p.addNode('B', { type:'wave', duration:2, position:[12,0,12], facing: -Math.PI/2 }, 1.0);
      window._refreshAll();
      return { fixed: fixed.id, move: move.id, bFixed: bFixed.id };
    })()`);
    ok(setup && setup.fixed && setup.move && setup.bFixed, 'F0 造场景成功', JSON.stringify(setup));

    const openEdit = async (t) => {
      await ev(`(()=>{const p=window._cutPlayer; p.seek(${t}); window._refreshAll(); return p.timeline.currentTime;})()`);
      await sleep(320);
      await ev(`window._openMinimap && window._openMinimap('A'); true`);
      await sleep(760);
      await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
      await sleep(430);
    };

    await openEdit(0.65);
    const baseDbg = await ev(`window._minimapDebug()`);
    ok(baseDbg && baseDbg.curNodeId === setup.fixed, 'F0b 当前动作=固定节点（t=0.65）', JSON.stringify(baseDbg && baseDbg.curNodeId));
    const mapD = baseDbg.mapData;
    const spanX = mapD.viewMaxX - mapD.viewMinX;
    const spanZ = mapD.viewMaxZ - mapD.viewMinZ;
    const ptS = await ev(`window._minimapToScreen(16, 2)`);
    const rect = ptS.rect;
    const innerW = (1 - 0.12) * rect.w;
    const innerH = (1 - 0.12) * rect.h;
    const expX = px => px / innerW * spanX;
    const expZ = py => py / innerH * spanZ;

    // ===== D1 定点拖点不跳远 =====
    await ev(`(()=>{const p=window._cutPlayer; p.seek(0.65); return true;})()`);
    await dragAt(ptS.x, ptS.y, 4, 2);
    let dbg = await ev(`window._minimapDebug()`);
    let pos1 = dbg.pending[setup.fixed] && dbg.pending[setup.fixed].position;
    ok(!!pos1 && Math.abs(pos1[0] - 16) < 1 && Math.abs(pos1[2] - 2) < 1,
      'D1a 定点拖点后仍在原点附近（不再跳到数十格外）', JSON.stringify(pos1));
    ok(!!pos1 && near(pos1[0] - 16, expX(4), 0.06) && near(pos1[2] - 2, expZ(2), 0.06),
      'D1b 位移量与 4px/2px 指针位移严格对应',
      JSON.stringify({ dx: pos1 && pos1[0] - 16, expDx: expX(4), dz: pos1 && pos1[2] - 2, expDz: expZ(2) }));
    const p1x = pos1 ? pos1[0] : 16, p1z = pos1 ? pos1[2] : 2;

    // ===== D2 1px 连续微操（非 0.5 格台阶） =====
    const ptS1 = await ev(`window._minimapToScreen(${p1x}, ${p1z})`);
    await dragAt(ptS1.x, ptS1.y, 1, 0);
    dbg = await ev(`window._minimapDebug()`);
    const pos2 = dbg.pending[setup.fixed] && dbg.pending[setup.fixed].position;
    ok(!!pos2 && pos2[0] - p1x > 0 && Math.abs((pos2[0] - p1x) - expX(1)) < 0.04,
      'D2a 1px 微拖产生 ~1px 对应世界位移（连续跟手）',
      JSON.stringify({ dx: pos2 && pos2[0] - p1x, exp: expX(1) }));
    ok(!!pos2 && Math.abs(pos2[0] * 2 - Math.round(pos2[0] * 2)) > 0.02,
      'D2b 结果不是 0.5 格量化台阶（连续浮点）', pos2 && pos2[0]);
    await esc();
    await ev(`(()=>{const p=window._cutPlayer; p.seek(0.65); return true;})()`);

    // ===== D3 抓取偏移：边缘按下 +2px 拖动只移动 2px =====
    await openEdit(0.65);
    const ptS3 = await ev(`window._minimapToScreen(16, 2)`);
    const offPx = 8;
    await dragAt(ptS3.x + offPx, ptS3.y, 2, 0);
    dbg = await ev(`window._minimapDebug()`);
    const pos3 = dbg.pending[setup.fixed] && dbg.pending[setup.fixed].position;
    ok(!!pos3 && near(pos3[0] - 16, expX(2), 0.06),
      'D3a 在图标右侧 8px 按下再拖 2px：点位只右移 2px（保留抓取偏移）',
      JSON.stringify({ dx: pos3 && pos3[0] - 16, exp: expX(2), off: dbg.dragState }));
    await esc();

    // ===== D5 右键「移动位置」受约束拖动 =====
    await openEdit(0.65);
    const ptS5 = await ev(`window._minimapToScreen(16, 2)`);
    await clickAt(ptS5.x, ptS5.y, 'right');
    const pickPos = await menuClick('移动位置');
    await sleep(250);
    await dragAt(ptS5.x + 6, ptS5.y, 2, 0);
    dbg = await ev(`window._minimapDebug()`);
    const pos5 = dbg.pending[setup.fixed] && dbg.pending[setup.fixed].position;
    ok(pickPos === 'OK' && !!pos5 && Math.abs(pos5[0] - 16) < 1 && near(pos5[0] - 16, expX(2), 0.06),
      'D5 右键「移动位置」拖动 2px 也只移动 2px 对应距离（不瞬移到指针/不跳远）',
      JSON.stringify({ pickPos, dx: pos5 && pos5[0] - 16, exp: expX(2) }));
    await esc();

    // ===== D4 移动动作终点 / 起点拖动 =====
    await openEdit(3.1);
    let mvDbg = await ev(`window._minimapDebug()`);
    ok(mvDbg && mvDbg.curNodeId === setup.move, 'D4a 当前动作=移动节点（t=3.1）', JSON.stringify(mvDbg && mvDbg.curNodeId));
    const mvEnd = await ev(`window._minimapToScreen(10, 14)`);
    await dragAt(mvEnd.x, mvEnd.y, 3, 1);
    dbg = await ev(`window._minimapDebug()`);
    const path1 = dbg.pending[setup.move] && dbg.pending[setup.move].path;
    const end1 = path1 && path1[path1.length - 1];
    ok(!!end1 && near(end1[0], 10 + expX(3), 0.08) && near(end1[2], 14 + expZ(1), 0.08),
      'D4b 拖位移终点：末端精确落在指针位移处（不跳远）',
      JSON.stringify({ end: end1, exp: [10 + expX(3), 14 + expZ(1)] }));
    await esc();
    await openEdit(3.1);
    const mvStart = await ev(`window._minimapToScreen(6, 12)`);
    await dragAt(mvStart.x, mvStart.y, 2, 0);
    dbg = await ev(`window._minimapDebug()`);
    const path2 = dbg.pending[setup.move] && dbg.pending[setup.move].path;
    const start2 = path2 && path2[0];
    ok(!!start2 && near(start2[0], 6 + expX(2), 0.08) && near(start2[2], 12, 0.08),
      'D4c 拖位移起点：首端精确落在指针位移处（不吸附到 BFS 格心）',
      JSON.stringify({ start: start2, exp: [6 + expX(2), 12] }));
    await esc();

    // ===== F1 编辑态半径 + 其他人物的只读朝向 =====
    await openEdit(0.65);
    dbg = await ev(`window._minimapDebug()`);
    const fdr1 = dbg.facingDraws || [];
    const act1 = fdr1.find(q => q.nodeId === setup.fixed);
    const pas1 = fdr1.find(q => q.charId === 'B' && q.nodeId === setup.bFixed);
    ok(dbg.faceRenderR && dbg.faceRenderR.fixed === 34 && dbg.faceRenderR.move === 28 && dbg.faceDisplayR && dbg.faceDisplayR.fixed === 22,
      'F1a 平台出口半径收紧为 fixed=34 / move=28 / display=22', JSON.stringify({ r: dbg.faceRenderR, d: dbg.faceDisplayR }));
    ok(!!act1 && act1.r === 34 && act1.passive === false && near(act1.facing, Math.PI / 2, 0.02),
      'F1b 当前固定动作画出 34px 朝向环 + 指针（facing≈π/2）', JSON.stringify(act1));
    ok(!!pas1 && pas1.r === 22 && pas1.passive === true && near(pas1.facing, -Math.PI / 2, 0.02),
      'F1c 其他人物焦点标记也有只读朝向小环+指针（B，facing≈-π/2）', JSON.stringify(pas1));

    // ===== F2 显示模式（非编辑只读）也有朝向环+指针 =====
    await ev(`(()=>{const b=document.getElementById('minimapModeView'); if(b) b.click(); return true;})()`);
    await sleep(480);
    dbg = await ev(`window._minimapDebug()`);
    const fdr2 = dbg.facingDraws || [];
    const act2 = fdr2.find(q => q.nodeId === setup.fixed);
    ok(!!act2 && act2.editMode === false && act2.passive === false && act2.r === 22 && near(act2.facing, Math.PI / 2, 0.02),
      'F2 普通显示模式仍画出当前人物朝向小环(22px)+指针', JSON.stringify(act2));

    // ===== F3 移动动作显示终点朝向（edit + display） =====
    await openEdit(3.1);
    dbg = await ev(`window._minimapDebug()`);
    let mvFace = (dbg.facingDraws || []).find(q => q.nodeId === setup.move && q.charId === 'A');
    ok(!!mvFace && mvFace.r === 28 && near(mvFace.facing, 1.2, 0.02),
      'F3a 编辑态移动终点显示 endFacing=1.2（环半径 28）', JSON.stringify(mvFace));
    await ev(`(()=>{const b=document.getElementById('minimapModeView'); if(b) b.click(); return true;})()`);
    await sleep(450);
    dbg = await ev(`window._minimapDebug()`);
    mvFace = (dbg.facingDraws || []).find(q => q.nodeId === setup.move && q.charId === 'A');
    ok(!!mvFace && mvFace.editMode === false && mvFace.r === 20 && near(mvFace.facing, 1.2, 0.02),
      'F3b 显示态移动终点仍显示 endFacing=1.2（小环 20px）', JSON.stringify(mvFace));

    // ===== F4 移动终点左键点环进入 slot='end' =====
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
    await sleep(430);
    const endRing = await ev(`window._minimapToScreen(10, 14)`);
    await clickAt(endRing.x + 28, endRing.y, 'left');
    const fe = await ev(`(()=>{const d=window._minimapDebug(); return d.facingEdit;})()`);
    ok(!!fe && fe.slot === 'end' && fe.kind === 'move' && near(fe.current, 1.2, 0.02),
      'F4 左键点移动终点朝向环 → slot=end，当前值=endFacing≈1.2', JSON.stringify(fe && { slot: fe.slot, kind: fe.kind, current: fe.current }));
    await esc();

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 3)));
    console.log(JSON.stringify({ pass, fail, failures }));
  } catch (e) {
    console.log('FATAL ' + String(e && e.stack || e));
    fail++;
  }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();