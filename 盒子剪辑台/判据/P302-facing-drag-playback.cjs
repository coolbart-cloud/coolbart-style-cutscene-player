/**
 * P302-facing-drag-playback.cjs —— 2026-12-29 朝向操作游戏化 + 单边终点朝向播放语义
 *
 * 覆盖：
 *   S* 静态锚：朝向盘钟点按屏幕方位计算；characters.js 支持只写 endFacing 时补齐起点朝向并在收尾落位
 *   T* 钟点标签：真实画布 fillText 坐标证明 上=12 / 右=3 / 下=6 / 左=9（修上下颠倒）
 *   D* 按住朝向环拖动旋转：按下武装、移动预览、松手提交；单击不拖仍保留盘
 *   K* ←→ 逐档微调：→ 顺时针、← 逆时针，吸附到 30° 栅格
 *   P* 移动动作只调终点朝向 → 部署只写 endFacing → 真实播放到终点后角色 facingAngle 落在所调角度
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9470;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const D2R = Math.PI / 180;
const norm = a => ((a * 180 / Math.PI) % 360 + 360) % 360;

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-facingdrag-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE（5010 未启动？）' })); edge.kill(); process.exit(3); }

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
  const clickAt = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
    await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
    await sleep(260);
  };
  const dragFromTo = async (x0, y0, x1, y1) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0, button: 'none', buttons: 0 });
    await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(60);
    for (let k = 1; k <= 4; k++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * k / 4, y: y0 + (y1 - y0) * k / 4, button: 'left', buttons: 1 });
      await sleep(35);
    }
    await sleep(160);
  };
  const keyAt = async (key, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    await sleep(180);
  };
  const esc = async () => keyAt('Escape', 'Escape', 27);
  const menuClick = async (kw) => ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU';
    const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('${kw}')); if(!b) return 'NO_ITEM'; b.click(); return 'OK';})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 280000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');

    // ===== 静态锚 =====
    const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
    const chars = fs.readFileSync(path.join(__dirname, '..', 'js', 'characters.js'), 'utf8');
    ok(html.includes('function clockHourOfDir(dx, dz)') && html.includes('Math.atan2(dx, -dz)') && html.includes('const hour = clockHourOfDir(dx, dz)'),
      'S1 朝向盘钟点由屏幕向量计算（不再按槽位下标硬算）');
    ok(/if \(this\._moveEndFacing !== null && this\._moveStartFacing === null\)/.test(chars)
      && /this\._moveStartFacing = Math\.atan2\(sdx, sdz\)/.test(chars)
      && /if \(this\._moveEndFacing !== null && Number\.isFinite\(this\._moveEndFacing\)\)/.test(chars),
      'S2 移动动作只写 endFacing 时由首段路径方向补齐起点朝向，收尾应用终点朝向');

    await sleep(2600);

    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [8,0,8]);
      const fixed = p.addNode('A', { type:'wave', duration:2, position:[16,0,2], facing:0.1 }, 0.5);
      const move = p.addNode('A', { type:'walk', duration:3, path:[[6,0,12],[10,0,14]] }, 3.0);
      window._refreshAll();
      window.__facingTextLog = [];
      const proto = CanvasRenderingContext2D.prototype;
      if (!proto.__facingTextHooked) {
        const orig = proto.fillText;
        proto.fillText = function(text, x, y) {
          if (window.__facingTextLog && window.__facingTextLog.length < 4000) {
            window.__facingTextLog.push({ s: String(text), x, y });
          }
          return orig.call(this, text, x, y);
        };
        proto.__facingTextHooked = true;
      }
      return { fixed: fixed.id, move: move.id };
    })()`);
    ok(setup && setup.fixed && setup.move, 'S0 造场景（A：固定 facing=0.1 + 移动无起止朝向）', JSON.stringify(setup));

    const openEdit = async (t) => {
      await ev(`(()=>{const p=window._cutPlayer; p.seek(${t}); window._refreshAll(); return p.timeline.currentTime;})()`);
      await sleep(300);
      await ev(`window._openMinimap && window._openMinimap('A'); true`);
      await sleep(720);
      await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
      await sleep(420);
    };
    const feNow = () => ev(`(()=>{const d=window._minimapDebug(); return d.facingEdit;})()`);
    const pendingNow = () => ev(`(()=>{const d=window._minimapDebug(); return d.pending;})()`);

    await openEdit(0.65);
    const ptFixed = await ev(`window._minimapToScreen(16, 2)`);
    const cx = ptFixed.x, cy = ptFixed.y;
    const R_FIXED = 34;

    // ===== T1 钟点标签真实坐标：上12/右3/下6/左9 =====
    await ev(`(()=>{const p=window._cutPlayer; p.seek(0.65); return 0;})()`);
    await clickAt(cx + R_FIXED, cy, 'left');   // 单击环进入角度盘（不拖）
    await ev(`window.__facingTextLog = []; 0`);
    await keyAt('ArrowLeft', 'ArrowLeft', 37); // 触发一次朝向盘重绘
    await sleep(120);
    const dialLabels = await ev(`(()=>{
      const d = window._minimapDebug(); const fe = d.facingEdit; if (!fe) return null;
      const rc = document.getElementById('minimapCanvas').getBoundingClientRect();
      const raw = (window.__facingTextLog || []).map(q => ({ s: q.s, x: q.x + rc.left, y: q.y + rc.top }));
      const nearRing = raw.filter(q => /^(1[0-2]|[1-9])$/.test(q.s));
      const cx = rc.left + fe.px, cy = rc.top + fe.py;
      const ring = nearRing.filter(q => { const dd = Math.hypot(q.x - cx, q.y - cy); return dd > 25 && dd < 70; });
      if (!ring.length) return { n: 0 };
      const top = ring.reduce((a, b) => b.y < a.y ? b : a);
      const bottom = ring.reduce((a, b) => b.y > a.y ? b : a);
      const left = ring.reduce((a, b) => b.x < a.x ? b : a);
      const right = ring.reduce((a, b) => b.x > a.x ? b : a);
      return { n: ring.length, top: top.s, bottom: bottom.s, left: left.s, right: right.s };
    })()`);
    ok(!!dialLabels && (dialLabels.n >= 12) && dialLabels.top === '12' && dialLabels.right === '3' && dialLabels.bottom === '6' && dialLabels.left === '9',
      'T1 朝向盘钟点标签按屏幕方位：上12 / 右3 / 下6 / 左9', JSON.stringify(dialLabels));
    await esc();

    // ===== D1 按住朝向环拖动：移动预览、松手提交 =====
    await dragFromTo(cx + R_FIXED, cy, cx, cy - R_FIXED);   // 右(90°) → 上(180°)
    const feDuring = await feNow();
    ok(!!feDuring && feDuring.dragArmed === true && feDuring.dragMoved === true && near(norm(feDuring.hoverSnap), 180, 2),
      'D1a 按住环拖动中：dragArmed/dragMoved=true，预览角≈180°（上）', JSON.stringify(feDuring && { deg: feDuring.hoverDeg, moved: feDuring.dragMoved }));
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy - R_FIXED, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(300);
    const feAfterDrag = await feNow();
    const pendAfterDrag = await pendingNow();
    const fAfter = pendAfterDrag && pendAfterDrag[setup.fixed] && pendAfterDrag[setup.fixed].facing;
    ok(!feAfterDrag, 'D1b 松手后角度盘关闭（拖完即生效，不用再点第二下）', JSON.stringify(feAfterDrag));
    ok(near(fAfter, Math.PI, 0.03), 'D1c 松手写入暂存 facing≈π（180°）', JSON.stringify(pendAfterDrag && pendAfterDrag[setup.fixed]));

    // ===== D2 单击环不拖动：保持打开、不误提交 =====
    await clickAt(cx + R_FIXED, cy, 'left');
    await sleep(220);
    const feClick = await feNow();
    const pendClick = await pendingNow();
    ok(!!feClick && feClick.dragArmed === false && feClick.dragMoved === false,
      'D2a 单击环（未拖过阈值）后角度盘保持打开、不武装拖动', JSON.stringify(feClick && { armed: feClick.dragArmed, moved: feClick.dragMoved }));
    ok(pendClick && near(pendClick[setup.fixed] && pendClick[setup.fixed].facing, Math.PI, 0.03),
      'D2b 单击未改暂存朝向（仍 π）', JSON.stringify(pendClick && pendClick[setup.fixed]));

    // ===== D3 盘已打开时再按住环拖动：仍能拖到新方向后松手提交（旧实现按下即按右侧 90° 提交）=====
    await dragFromTo(cx + R_FIXED, cy, cx, cy - R_FIXED);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy - R_FIXED, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(320);
    const feD3 = await feNow();
    const pendD3 = await pendingNow();
    ok(!feD3 && pendD3 && near(pendD3[setup.fixed] && pendD3[setup.fixed].facing, Math.PI, 0.03),
      'D3 角度盘已打开时按住环拖到正上再松手：提交 π（而非旧行为按右侧 90° 立即锁死）',
      JSON.stringify({ fe: !!feD3, facing: pendD3 && pendD3[setup.fixed] && pendD3[setup.fixed].facing }));
    await clickAt(cx + R_FIXED, cy, 'left');   // 重新单击环打开盘做键盘微调
    await sleep(220);

    // ===== K1 ←→ 逐档微调 =====
    // 当前 π=180°（上=12点）；ArrowRight 顺时针到 150°，ArrowLeft 逆时针回 180/210
    await keyAt('ArrowRight', 'ArrowRight', 39);
    let feK = await feNow();
    ok(!!feK && near(norm(feK.hoverSnap), 150, 1), 'K1a → 顺时针微调一档：180°→150°', JSON.stringify(feK && feK.hoverDeg));
    await keyAt('ArrowLeft', 'ArrowLeft', 37);
    await keyAt('ArrowLeft', 'ArrowLeft', 37);
    feK = await feNow();
    ok(!!feK && near(norm(feK.hoverSnap), 210, 1), 'K1b ← 逆时针微调两档：150°→210°', JSON.stringify(feK && feK.hoverDeg));
    await esc();
    const pendAfterEsc = await pendingNow();
    ok(pendAfterEsc && near(pendAfterEsc[setup.fixed] && pendAfterEsc[setup.fixed].facing, Math.PI, 0.03),
      'K1c ESC 回滚微调预览（暂存仍为拖动写入的 π）', JSON.stringify(pendAfterEsc && pendAfterEsc[setup.fixed]));

    // ===== P1 移动动作只调终点朝向 → 部署 → 真实播放收尾朝向 =====
    await openEdit(3.1);
    const mvDbg0 = await ev(`window._minimapDebug()`);
    const ptEnd = await ev(`window._minimapToScreen(10, 14)`);
    const R_MOVE = 28;
    await dragFromTo(ptEnd.x + R_MOVE, ptEnd.y, ptEnd.x, ptEnd.y - R_MOVE);  // 右 → 上(π)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ptEnd.x, y: ptEnd.y - R_MOVE, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(300);
    const pendMove = await pendingNow();
    const pm = pendMove && pendMove[setup.move];
    // 【2026-12-29】移动动作已改为 360° 连续：拖到屏幕正上 ≈ 180°（允许鼠标像素取整误差），不再吸附旧 4 向槽。
    const expectMoveEnd = Math.PI;
    const _deg = a => ((a * 180 / Math.PI) % 360 + 360) % 360;
    const near180 = a => { const d = Math.abs(_deg(a) - 180); return Math.min(d, 360 - d) <= 2.5; };
    ok(!!pm && near180(pm.endFacing) && pm.startFacing === undefined,
      'P1a 移动动作终点环只写入 endFacing（360° 连续，正上≈180°、实 ' + (pm && _deg(pm.endFacing).toFixed(1)) + '°），不写 startFacing', JSON.stringify(pm));
    const depClick = await ev(`(()=>{const b=document.getElementById('minimapDeploy'); if(!b) return 'NO_BTN'; b.click(); return 'OK';})()`);
    await sleep(520);
    const nodeAfterDeploy = await ev(`(()=>{const n=window._cutPlayer.findNode('${setup.move}'); return n?{endFacing:n.endFacing,startFacing:n.startFacing,type:n.type,duration:n.duration,path:n.path}:null;})()`);
    ok(depClick === 'OK' && nodeAfterDeploy && near180(nodeAfterDeploy.endFacing) && nodeAfterDeploy.startFacing === undefined,
      'P1b 部署写回节点：endFacing≈180°、startFacing 仍缺省', JSON.stringify(nodeAfterDeploy && { e: nodeAfterDeploy.endFacing, s: nodeAfterDeploy.startFacing }));
    ok(mvDbg0 && mvDbg0.curNodeId === setup.move, 'P1c 当前动作确为移动节点', JSON.stringify(mvDbg0 && mvDbg0.curNodeId));

    await esc();
    await sleep(200);
    // 真实步进角色运行态：seek 造出角色后，以 cinematic 同款 facingOpts 契约启动 walk，
    // 按 60fps 步长推进 characterMgr.updateAll；验证单边 endFacing 在路径行进插值/收尾时落到角色身上。
    //   （不直接用 seek 的静态快进分支，也不依赖 headless 被节流的 rAF 墙钟。）
    const playState = await ev(`(()=>{const p=window._cutPlayer; p.seek(3.05); const c=p.characterMgr&&p.characterMgr.get?p.characterMgr.get('A'):null;
      if (!c) return { err:'NO_CHAR' };
      const n=p.findNode('${setup.move}');
      p.characterMgr.walk('A', n.path, 3, null, 1, { endFacing: n.endFacing }, n.duration);
      for (let i=0;i<300;i++) p.characterMgr.updateAll(1/60);
      return { facing:c.facingAngle, rotY:c.group?c.group.rotation.y:null, isMoving:!!c.isMoving, x:c.group?c.group.position.x:null, z:c.group?c.group.position.z:null, startF:c._moveStartFacing, endF:c._moveEndFacing };})()`);
    ok(!!playState && near180(playState.facing) && near(playState.facing, nodeAfterDeploy && nodeAfterDeploy.endFacing, 0.02) && near(playState.rotY, playState.facing, 0.02),
      'P1d 角色运行到路径终点后朝向=endFacing≈180°（单边 endFacing 插值真实生效）', JSON.stringify(playState));
    ok(!!playState && playState.x != null && near(playState.x, 10, 0.15) && near(playState.z, 14, 0.15) && playState.isMoving === false,
      'P1e 到达路径终点(10,14)（朝向修正未破坏移动收尾）', JSON.stringify(playState));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 3)));
  } catch (e) {
    console.log('FATAL ' + String(e && e.stack || e));
    fail++;
  }

  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();