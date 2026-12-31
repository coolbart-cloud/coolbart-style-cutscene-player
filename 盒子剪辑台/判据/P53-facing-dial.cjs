/**
 * P53-facing-dial.cjs —— 第53轮新增判据：朝向盘「角度化」（预览 / 确定 / 取消 / 回滚）
 *
 * 为什么要一组断言：第52轮修好环心坐标后，"朝向不好用"还剩一半——圆盘是 12/4 个 16px 圆点的
 * 按钮阵列，鼠标位置除"点中圆点"外全部映射到"取消"，且全程零重绘。本判据把新模型的每条性质
 * 都锁在一个可黑盒证伪的断言上（对应 工单-第53轮 §三）。
 *
 * 断言：
 *   R1 进盘：facingEdit 非空 + 两枚出口胶囊矩形已算出 + 状态条给角度/出口
 *   R2 移动即预览：鼠标到正右方 ⇒ hoverSnap≈π/2、hoverDeg≈90，且确实发生重绘（__mmFacingPaints 增）
 *   R3 重绘闸门：40 次 0.2° 抖动（累计 8°）⇒ 重绘次数远小于事件数（1.5°/槽位阈值生效，不逐像素重画）
 *   R4 Alt 自由角：按住 Alt 指向 37° ⇒ free=true 且 hoverDeg≈37（不被吸附到 30/60）
 *   R5 单击即确定：点盘内非候选点（距心 24px，旧实现=静默取消）⇒ 写入暂存 + 关盘
 *   R6 暂存回显：再进盘 ⇒ current 读的是暂存值（effectiveNode 链路通）
 *   R7 ESC 回滚：进盘→移动→ESC ⇒ 暂存保持进入前的值、盘关闭、小地图不关
 *   R8 ✕取消胶囊：不写入任何新值
 *   R9 ✓确定胶囊：写入 = 预览角
 *   R10 4 向（移动动作）强制吸附：Alt 也不自由（语义只有顺/左/逆/右）
 *
 * 纪律：串行跑（与 P51/P52 同理，headless 争 CPU 会制造假红）；不加 --disable-gpu。
 * 依赖：5010 在跑。退出码 0=全绿，3=有红/无页面。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9457;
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

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-facingdial-' + PORT);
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
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
    await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    await sleep(260);
  };
  const moveTo = async (x, y, modifiers = 0) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, modifiers });
    await sleep(22);   // 让 rAF 落地（合帧回调在下一帧执行）
  };
  const esc = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(260);
  };
  const menuClick = async (kw) => ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU';
    const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('${kw}')); if(!b) return 'NO_ITEM:'+[...m.querySelectorAll('.minimap-menu-item')].map(x=>x.textContent).join('|'); b.click(); return 'OK';})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 260000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await sleep(2600);

    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [8,0,8]);
      const fx = p.addNode('A', { type:'wave', duration:2, position:[16,0,2] }, 0.5);
      const mv = p.addNode('A', { type:'walk', duration:3, path:[[6,0,14],[9,0,17]] }, 3.0);
      window._refreshAll();
      window.__arcLog = [];
      const proto = CanvasRenderingContext2D.prototype;
      if (!proto.__hooked) { const orig = proto.arc;
        proto.arc = function (x,y,r,a0,a1,ccw) { if (window.__arcLog && window.__arcLog.length < 20000) window.__arcLog.push(1); return orig.call(this,x,y,r,a0,a1,ccw); };
        proto.__hooked = true; }
      return { fixed: fx.id, walk: mv.id };
    })()`);
    ok(setup && setup.fixed && setup.walk, 'R0 造场景（A：固定动作 + 移动动作）', JSON.stringify(setup));

    await ev(`window._openMinimap && window._openMinimap('A'); true`);
    await sleep(700);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
    await sleep(450);

    const canvasRect = await ev(`(()=>{const c=document.getElementById('minimapCanvas'); const r=c.getBoundingClientRect(); return {l:r.left,t:r.top,w:r.width,h:r.height};})()`);

    // 打开某节点的朝向盘（右键菜单）
    const arm = async (worldX, worldZ, kw) => {
      const s = await ev(`window._minimapToScreen(${worldX}, ${worldZ})`);
      await clickAt(s.x, s.y, 'right');
      const items = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); return m? [...m.querySelectorAll('.minimap-menu-item')].map(b=>b.textContent):null;})()`);
      const pick = await menuClick(kw);
      await sleep(320);
      return { items, pick };
    };
    const feNow = () => ev(`(()=>{const d=window._minimapDebug(); return d.facingEdit;})()`);
    const pendingNow = () => ev(`(()=>{const d=window._minimapDebug(); return d.pending;})()`);

    // ===== R1 进盘 =====
    const a1 = await arm(16, 2, '改朝向');
    const fe1 = await feNow();
    ok(!!fe1, 'R1a 右键「改朝向」进入角度盘（' + JSON.stringify(a1.items) + '）', JSON.stringify(a1));
    ok(!!fe1 && !!fe1.okRect && !!fe1.cancelRect, 'R1b 两枚出口胶囊已算出矩形（确定/取消可点）', JSON.stringify(fe1 && { ok: fe1.okRect, cancel: fe1.cancelRect }));
    const st1 = await ev(`document.getElementById('minimapStatus').textContent`);
    ok(typeof st1 === 'string' && /确定/.test(st1) && /ESC/.test(st1), 'R1c 状态条给出两个出口（' + st1 + '）', st1);

    const cx = canvasRect.l + fe1.px, cy = canvasRect.t + fe1.py;
    const R = 34;   // 当前 FACE_RENDER_R.fixed=34（【2026-12-29】已从旧 62 收紧；悬停预览改为仅盘内生效）

    // ===== R2 移动即预览（正右方 = 90°）=====
    const p0 = await ev(`window.__mmFacingPaints = 0; 0`);
    await moveTo(cx + R * 0.8, cy);
    const fe2 = await feNow();
    const paints2 = await ev(`window.__mmFacingPaints`);
    ok(fe2 && near(fe2.hoverDeg, 90, 2), 'R2a 鼠标正右方 ⇒ 预览 90°（实 ' + (fe2 && fe2.hoverDeg) + '°）', JSON.stringify(fe2 && fe2.hoverDeg));
    ok(fe2 && near(fe2.hoverSnap, Math.PI / 2, 0.02), 'R2b 吸附值 = π/2（与候选点同值，不产生浮点漂移）', fe2 && fe2.hoverSnap);
    ok(paints2 >= 1, 'R2c 移动触发了真实重绘（旧实现 0 次，' + paints2 + ' 次）', paints2);

    // ===== R3 重绘闸门（两条口径）=====
    // R3a 吸附态：同槽内 40 次 0.2° 抖动 ⇒ 吸附值恒定 ⇒ **一次都不该重画**（比"少画几次"更强的证据）
    await ev(`window.__mmFacingPaints = 0; 0`);
    for (let i = 0; i < 40; i++) {
      const deg = 90 + i * 0.2;
      await moveTo(cx + Math.sin(deg * D2R) * R * 0.8, cy + Math.cos(deg * D2R) * R * 0.8);
    }
    const paints3a = await ev(`window.__mmFacingPaints`);
    ok(paints3a === 0, 'R3a 吸附态同槽 40 次移动 ⇒ 0 次重绘（角度未变不白画，实 ' + paints3a + '）', paints3a);

    // R3b Alt 自由角：0.2°×40=8° 变化 ⇒ 按 1.5° 阈值约 5 次，远小于 40（证明未逐像素重画）
    await ev(`window.__mmFacingPaints = 0; 0`);
    for (let i = 0; i < 40; i++) {
      const deg = 90 + i * 0.2;
      await moveTo(cx + Math.sin(deg * D2R) * R * 0.8, cy + Math.cos(deg * D2R) * R * 0.8, 1);
    }
    const paints3b = await ev(`window.__mmFacingPaints`);
    ok(paints3b >= 1 && paints3b <= 14, 'R3b 自由角 40 次移动只重绘 ' + paints3b + ' 次（1.5° 闸门生效）', paints3b);

    // ===== R4 Alt 自由角（37°）=====
    await moveTo(cx + Math.sin(37 * D2R) * R * 0.8, cy + Math.cos(37 * D2R) * R * 0.8, 1);
    const fe4 = await feNow();
    ok(fe4 && fe4.free === true, 'R4a 按住 Alt ⇒ free=true（自由角模式）', JSON.stringify(fe4 && { free: fe4.free, deg: fe4.hoverDeg }));
    ok(fe4 && near(fe4.hoverDeg, 37, 2), 'R4b 自由角不被吸附到 30/60（实 ' + (fe4 && fe4.hoverDeg) + '°）', JSON.stringify(fe4 && fe4.hoverDeg));

    // ===== R5 单击盘内非候选点（距心 24px）⇒ 确定 =====
    const pendingBefore5 = await pendingNow();
    await clickAt(cx + 24, cy);   // 正右 24px：既不是候选点（在 R=62 上），旧实现=静默取消
    const fe5 = await feNow();
    const pend5 = await pendingNow();
    const idFixed = setup.fixed;
    ok(!fe5, 'R5a 单击后盘关闭（不再需要精确点中 16px 圆点）', JSON.stringify(fe5));
    ok(pend5 && pend5[idFixed] && near(pend5[idFixed].facing, Math.PI / 2, 0.02),
      'R5b 写入 facing≈π/2（旧实现在这里什么都没写）', JSON.stringify(pend5 && pend5[idFixed]));

    // ===== R6 暂存回显：再进盘 current = 暂存值 =====
    await arm(16, 2, '改朝向');
    const fe6 = await feNow();
    ok(fe6 && near(fe6.current, Math.PI / 2, 0.02), 'R6 再进盘 current 读暂存值（effectiveNode 链路通，实 ' + (fe6 && fe6.current) + '）', JSON.stringify(fe6 && fe6.current));

    // ===== R7 ESC 回滚（移动后 ESC，暂存必须保持进入前的 π/2）=====
    await moveTo(cx + Math.sin(200 * D2R) * R * 0.8, cy + Math.cos(200 * D2R) * R * 0.8);
    await esc();
    const fe7 = await feNow();
    const pend7 = await pendingNow();
    const overlayOpen7 = await ev(`window._minimapDebug().open`);
    ok(!fe7, 'R7a ESC 后盘关闭', JSON.stringify(fe7));
    ok(pend7 && pend7[idFixed] && near(pend7[idFixed].facing, Math.PI / 2, 0.02),
      'R7b ESC 回滚到进入前（暂存仍 π/2，未被预览角污染）', JSON.stringify(pend7 && pend7[idFixed]));
    ok(overlayOpen7 === true, 'R7c ESC 只退朝向态，不关小地图', String(overlayOpen7));

    // ===== R8 ✕取消胶囊 =====
    await arm(16, 2, '改朝向');
    const fe8a = await feNow();
    await moveTo(cx + Math.sin(300 * D2R) * R * 0.8, cy + Math.cos(300 * D2R) * R * 0.8);
    await clickAt(canvasRect.l + fe8a.cancelRect.x + fe8a.cancelRect.w / 2, canvasRect.t + fe8a.cancelRect.y + fe8a.cancelRect.h / 2);
    const pend8 = await pendingNow();
    ok(pend8 && pend8[idFixed] && near(pend8[idFixed].facing, Math.PI / 2, 0.02),
      'R8 「✕ 取消」不写入预览角（暂存仍 π/2）', JSON.stringify(pend8 && pend8[idFixed]));

    // ===== R9 ✓确定胶囊 =====
    await arm(16, 2, '改朝向');
    const fe9a = await feNow();
    await moveTo(cx + Math.sin(270 * D2R) * R * 0.8, cy + Math.cos(270 * D2R) * R * 0.8);   // 正上方 = 180°
    const fe9b = await feNow();
    await clickAt(canvasRect.l + fe9a.okRect.x + fe9a.okRect.w / 2, canvasRect.t + fe9a.okRect.y + fe9a.okRect.h / 2);
    const pend9 = await pendingNow();
    ok(pend9 && pend9[idFixed] && near(pend9[idFixed].facing, fe9b.hoverSnap, 0.02),
      'R9 「✓ 确定」写入当前预览角（' + (fe9b && fe9b.hoverDeg) + '°）', JSON.stringify(pend9 && pend9[idFixed]));

    // ===== R10 360°（移动动作）连续可调，不再锁死 4 向 =====
    await arm(9, 17, '改朝向 · 终点');
    const mvScr = await ev(`window._minimapToScreen(9, 17)`);
    const mcx = mvScr.x, mcy = mvScr.y;
    const fe10 = await feNow();
    const Rm = 28;   // move 环半径（FACE_RENDER_R.move）
    await moveTo(mcx + Math.sin(37 * D2R) * Rm * 0.8, mcy + Math.cos(37 * D2R) * Rm * 0.8, 1);
    const fe10b = await feNow();
    ok(fe10 && fe10.count === 360, 'R10a 移动动作是 360° 连续盘（count=360）', JSON.stringify(fe10 && fe10.count));
    ok(fe10b && fe10b.free === true, 'R10b 360° 盘全程自由角（Alt 不 Alt 都可连续调）', JSON.stringify(fe10b && { free: fe10b.free, deg: fe10b.hoverDeg }));
    ok(fe10b && near(((fe10b.hoverDeg % 360) + 360) % 360, 37, 2), 'R10c 360° 预览值跟随指针原始角 37°（不吸附 4 向槽，实 ' + (fe10b && fe10b.hoverDeg) + '°）', JSON.stringify(fe10b && fe10b.hoverDeg));
    await esc();

    ok(exs.length === 0, 'R11 全程零 JS 异常', JSON.stringify(exs.slice(0, 2)));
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
