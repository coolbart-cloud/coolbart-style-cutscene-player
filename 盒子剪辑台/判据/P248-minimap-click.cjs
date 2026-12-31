/**
 * P248-minimap-click — 2-1「点机位点 → 选中副本」交互判据（第248轮）
 *
 * 为什么必须另立判据：`P247-minimap` 22/0 全绿，但它只断言了**数据与渲染不抛异常**。
 * 实测（P248-minimap-click-probe.out）证明点击是死代码：
 *   mousedown 的第一段是平移分支 `if (!hit0 && !faceHit0) { panState = ...; return; }`，
 *   机位点既不是动作点(hitTest)也不是朝向环(hitTestFacing) ⇒ 先 return，
 *   11038 的 `hitTestCopyMark` 分支永远到不了。取证：按下瞬间 `canvas.style.cursor === 'grabbing'`，
 *   `[data-node-id]` 的选中态无变化。
 *
 * 判据分层：
 *   S · 静态守卫（平移分支必须把机位点算作「可点对象」；探针出口必须存在）
 *   C · 真实交互（Input.dispatchMouseEvent → 左栏行 .selected；负控制：点空白仍是平移、不选中）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9453;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
let EDGE_PROC = null;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-p248k-' + PORT);
  const edge = EDGE_PROC = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1500,1000', URL], { stdio: 'ignore' });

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

  let curMark = 'boot';
  const mark = (s) => { curMark = s; process.stderr.write('[MARK] ' + s + ' t=' + ((Date.now() - t0) / 1000).toFixed(1) + 's\n'); };
  const dump = (tag) => { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), stuckAt: curMark, hung: tag }, null, 2)); };
  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);

  mark('runtime-enable');
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);
  ok(exs.length === 0, 'Z0 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════ S · 静态守卫 ══════════
  mark('S-start');
  const src = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const cnt = (re) => (src.match(re) || []).length;
  ok(cnt(/const markHit0 = editMode \? hitTestCopyMark\(mapData, mx0, my0\) : null;/g) === 1,
    'S1 【2-1】平移分支前置判定把机位点算作「可点对象」（唯一一处）',
    String(cnt(/const markHit0 = editMode \? hitTestCopyMark\(mapData, mx0, my0\) : null;/g)));
  ok(cnt(/if \(!hit0 && !faceHit0 && !markHit0\) \{/g) === 1,
    'S2 【2-1】平移分支的进入条件是「三样都没命中」（缺 markHit0 ⇒ 又变回吞点击）',
    String(cnt(/if \(!hit0 && !faceHit0 && !markHit0\) \{/g)));
  ok(cnt(/window\._lastCopyMarks = _lastCopyMarks;/g) === 1,
    'S3 探针出口：绘制结果对外可读（判据据此取屏幕坐标，不重抄投影数学）', '');
  ok(cnt(/mk\.cx = c\.x; mk\.cy = c\.y;/g) === 1,
    'S4 绘制时记录屏幕坐标（与命中用同一个 c）', '');
  ok(/window\._selectNode\(cm\.nodeId,/.test(src),
    'S5 【负控制】点击分支仍真实调用 selectNode（不许用「删掉选中」冒充修好）', '');

  // ══════════ 前置：4 副本 + 1 自由镜头 ══════════
  mark('setup');
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 15, 0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A', radius:12, duration:6.0 }, 1.0);
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (r.ok) { r.node.time = 1 + lane * 0.5; copies.push({ id: r.node.id, lane }); }
    }
    const free = p.addCameraNode({ type:'cut', shotType:'CLOSE_UP' }, 4.0);
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return { actId: act.id, copies, freeId: free ? free.id : null };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4 && setup.freeId,
    'Z1 前置：4 副本 + 自由镜头建成', JSON.stringify(setup && setup.copies && setup.copies.length));

  mark('open-minimap');
  await ev(`window._openMinimap && window._openMinimap(); true`);
  await sleep(700);
  await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);

  const geo = await ev(`(()=>{
    const cv = document.getElementById('minimapCanvas');
    const r = cv.getBoundingClientRect();
    const ms = (window._lastCopyMarks || []).map(m => ({ nodeId:m.nodeId, lane:m.lane, cx:m.cx, cy:m.cy }));
    return { left:r.left, top:r.top, w:r.width, h:r.height, marks:ms };
  })()`);
  ok(geo && geo.w > 100 && Array.isArray(geo.marks) && geo.marks.length === 4
    && geo.marks.every(m => typeof m.cx === 'number' && typeof m.cy === 'number'),
    'Z2 前置：小地图已绘制 4 个机位点且带屏幕坐标（探针出口可用）',
    JSON.stringify(geo && { w: geo.w, n: geo.marks && geo.marks.length, first: geo.marks && geo.marks[0] }));

  const selOf = async (id) => ev(`(()=>{const e=document.querySelector('[data-node-id="${id}"]'); return e?e.classList.contains('selected'):null;})()`);
  const anySel = async () => ev(`(()=>[...document.querySelectorAll('[data-node-id].selected')].map(n=>n.dataset.nodeId))()`);
  const cursorNow = async () => ev(`(()=>{const c=document.getElementById('minimapCanvas'); return c?c.style.cursor:null;})()`);

  const press = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(40);
    const cDown = await cursorNow();
    await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(250);
    return cDown;
  };

  if (geo && geo.marks && geo.marks.length) {
    const R = geo;
    const target = geo.marks[0];

    // ══════════ C1 · 点机位点 → 选中该副本 ══════════
    mark('C1-click-mark');
    await ev(`window._selectNode(${JSON.stringify(setup.freeId)}, null); window._refreshAll(); true`);
    await sleep(150);
    const preSel = await selOf(target.nodeId);
    const cDown1 = await press(R.left + target.cx, R.top + target.cy);
    const postSel = await selOf(target.nodeId);
    const anyAfter = await anySel();
    ok(preSel === false, 'C1-pre 前置：点之前该副本未选中（否则「选中」无判别力）', String(preSel));
    ok(postSel === true,
      'C1 【2-1】真实点击机位点 → 左侧对应副本行 .selected === true（修前恒 false）',
      JSON.stringify({ postSel, anyAfter }));
    ok(cDown1 !== 'grabbing',
      'C2 【2-1】点机位点时不得进入平移分支（修前 cursorDown=grabbing ⇒ 那句 return 吞掉了选中）',
      JSON.stringify({ cursorDown: cDown1 }));

    // ══════════ C2 · 负控制：点空白仍是平移、不选中 ══════════
    mark('C3-blank');
    // 找一个离所有机位点都 >90px 的画布内点
    let blank = null;
    for (let gy = 0.08; gy <= 0.92 && !blank; gy += 0.06) {
      for (let gx = 0.08; gx <= 0.92 && !blank; gx += 0.06) {
        const x = R.w * gx, y = R.h * gy;
        if (geo.marks.every(m => Math.hypot(m.cx - x, m.cy - y) > 90)) blank = { x, y };
      }
    }
    ok(!!blank, 'C3-pre 前置：画布上存在离机位点 >90px 的空白点', JSON.stringify(blank));
    if (blank) {
      await ev(`window._selectNode(${JSON.stringify(setup.freeId)}, null); window._refreshAll(); true`);
      await sleep(120);
      const cDown2 = await press(R.left + blank.x, R.top + blank.y);
      const anyBlank = await anySel();
      ok(cDown2 === 'grabbing',
        'C3 【负控制】点空白仍然进入平移（cursorDown=grabbing）—— 修法没有把整块画布变成「一点就选中」',
        JSON.stringify({ cursorDown: cDown2 }));
      ok(anyBlank.length === 0 || !anyBlank.some(id => (setup.copies || []).some(c => c.id === id)),
        'C4 【负控制】点空白不得选中任何副本', JSON.stringify(anyBlank));
    }

    // ══════════ C3 · 点空白之后仍能点中（panState 已复位） ══════════
    mark('C5-reclick');
    const cDown3 = await press(R.left + target.cx, R.top + target.cy);
    const sel3 = await selOf(target.nodeId);
    ok(sel3 === true && cDown3 !== 'grabbing',
      'C5 点空白之后的再次点击仍能选中副本（panState 复位未被破坏）',
      JSON.stringify({ sel3, cursorDown: cDown3 }));
  }

  ok(exs.length === 0, 'Z3 全程无运行时异常', JSON.stringify(exs.slice(0, 3)));

  dump(null);
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  process.exit(0);
})().catch(e => {
  console.log(JSON.stringify({ fatal: String(e && e.message || e), pass, fail, failures }));
  try { EDGE_PROC && EDGE_PROC.kill(); } catch (x) {}
  process.exit(3);
});
