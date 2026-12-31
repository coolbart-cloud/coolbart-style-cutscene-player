/**
 * P312-facing-dial-contained.cjs —— 2026-12-29
 * 小地图朝向盘「仅在转盘内响应」真机判据（无头 Edge CDP 真鼠标）：
 *   T1 鼠标在转盘圆盘内：预设指示/预览跟随指针（hoverSnap≈90°、hoverByPointer=true、有重绘）
 *   T2 鼠标移出圆盘：悬停预览熄灭回到当前朝向；继续在盘外不同方向移动不再转、不再重绘
 *   T3 盘外单击（非 ✓/✕）：不提交、不改暂存、不关盘、不产生预览
 *   T4 盘内悬停预览后再点盘外：同样不改朝向/不提交，预览被清掉，盘保持打开
 *   T5 盘内单击：正常吸附并写入暂存、关盘
 *   T6 盘内按下拖到盘外：离开盘后角度冻结在最后盘内角（不跟盘外指针继续转），松手只提交该角
 *   T7 ←/→ 键盘微调产生的预览不被盘外鼠标移动清掉
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9486;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); } };
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const normDeg = a => { if (a === null || a === undefined) return null; const d = (a * 180 / Math.PI) % 360; return d < 0 ? d + 360 : d; };
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p312-dial-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,1000', URL], { stdio: 'ignore' });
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
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; const timer = setTimeout(() => { pend.delete(i); rej(new Error('CDP timeout: ' + method)); }, 20000); pend.set(i, m => { clearTimeout(timer); res(m); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text }; return r.result && r.result.result ? r.result.result.value : undefined; };
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'none', buttons: 0 }, extra));
  const moveTo = async (x, y, wait = 40) => { await mouse('mouseMoved', x, y); await sleep(wait); };
  const clickAt = async (x, y, wait = 300) => {
    await mouse('mouseMoved', x, y); await sleep(35);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(40);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const keyAt = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(180); };
  const feNow = () => ev(`window._minimapDebug().facingEdit`);
  const pendingNow = () => ev(`window._minimapDebug().pending`);
  const paintsNow = () => ev(`window.__mmFacingPaints || 0`);
  const menuClick = async kw => ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU'; const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes(${JSON.stringify(kw)})); if(!b) return 'NO_ITEM'; b.click(); return 'OK';})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 260000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2500);
    const setup = await ev(`(()=>{
      const p=window._cutPlayer; p.stop(); p.tailDuration=null;
      p.tracks.length=0; p.cameraTrack.nodes=[];
      if(Array.isArray(p.subtitles)) p.subtitles.length=0;
      if(Array.isArray(p.effects)) p.effects.length=0;
      p.addTrack('A',[8,0,8]);
      const fx=p.addNode('A',{type:'wave',duration:2,position:[16,0,2],facing:0.1},0.5);
      window._refreshAll(); p.seek(0.65); window._openMinimap('A'); return fx.id;
    })()`);
    await sleep(750);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`); await sleep(450);
    const canvasRect = await ev(`(()=>{const c=document.getElementById('minimapCanvas'); const r=c.getBoundingClientRect(); return {l:r.left,t:r.top,w:r.width,h:r.height};})()`);
    const arm = async () => {
      const s = await ev(`window._minimapToScreen(16, 2)`);
      await clickAt(s.x, s.y); // move pointer first harmless
      await mouse('mousePressed', s.x, s.y, { button: 'right', buttons: 2, clickCount: 1 }); await sleep(40);
      await mouse('mouseReleased', s.x, s.y, { button: 'right', buttons: 0, clickCount: 1 }); await sleep(260);
      const r = await menuClick('改朝向'); await sleep(360);
      return r;
    };
    const pickOutside = (fe) => {
      const R = fe.dialRadius, px = fe.px, py = fe.py;
      const local = { x: 0, y: 0, w: canvasRect.w, h: canvasRect.h };
      const cands = [[2.4*R,-2.4*R],[-2.4*R,-2.4*R],[2.4*R,-1.5*R],[-2.4*R,-1.5*R],[2.4*R,0],[-2.4*R,0]];
      const inR = (x,y,r) => r && x>=r.x-6 && x<=r.x+r.w+6 && y>=r.y-6 && y<=r.y+r.h+6;
      for (const [dx,dy] of cands) {
        const x = px + dx, y = py + dy;
        if (x < 12 || y < 12 || x > local.w - 12 || y > local.h - 12) continue;
        if (inR(x,y,fe.okRect) || inR(x,y,fe.cancelRect)) continue;
        return { localX:x, localY:y, x: canvasRect.l + x, y: canvasRect.t + y };
      }
      return null;
    };
    ok(!!setup, 'S0 造场景：A 固定动作 [16,0,2] 初始 facing≈0.1', String(setup));

    // ===== T1 盘内悬停：预览指示显示并跟随 =====
    const a1 = await arm(); await sleep(120);
    const fe1 = await feNow();
    ok(a1 === 'OK' && !!fe1 && fe1.dialRadius === 34, 'T1a 打开朝向盘：圆盘半径 34、命中在盘内', JSON.stringify({ arm:a1, fe:fe1 && { px:fe1.px, py:fe1.py, dialRadius:fe1.dialRadius, current:fe1.current } }));
    const sx = canvasRect.l + fe1.px, sy = canvasRect.t + fe1.py, R = fe1.dialRadius;
    const outPt = pickOutside(fe1);
    ok(!!outPt, 'T1b 找到盘外安全点（不在 ✓/✕ 胶囊内、在画布内）', JSON.stringify(outPt));
    await ev(`window.__mmFacingPaints=0; 0`);
    await moveTo(sx + R * 0.75, sy);
    const fe2 = await feNow(); const paints2 = await paintsNow();
    ok(fe2 && near(normDeg(fe2.hoverSnap), 90, 2) && near(fe2.hoverDeg, 90, 2) && fe2.hoverByPointer === true && paints2 >= 1,
      'T1c 鼠标在盘内正右：预设指示显示（hoverSnap≈90°、hoverByPointer=true）且发生重绘',
      JSON.stringify({ hoverDeg: fe2 && fe2.hoverDeg, hoverByPointer: fe2 && fe2.hoverByPointer, paints: paints2 }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-facing-dial-inside-preview-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // ===== T2 移出圆盘：预览熄灭、不再随盘外移动转 =====
    await ev(`window.__mmFacingPaints=0; 0`);
    await moveTo(outPt.x, outPt.y, 80);
    const fe3 = await feNow(); const paints3 = await paintsNow();
    ok(fe3 && fe3.hoverSnap === null && fe3.hoverAngle === null && fe3.hoverByPointer === false && paints3 >= 1,
      'T2a 鼠标移出圆盘：悬停预设预览熄灭（hoverSnap=null）、回到当前朝向，并重绘一次',
      JSON.stringify({ hoverSnap: fe3 && fe3.hoverSnap, hoverAngle: fe3 && fe3.hoverAngle, hoverByPointer: fe3 && fe3.hoverByPointer, paints: paints3 }));
    const paintsClear = await paintsNow();
    await moveTo(sx - R * 2.4, sy - R * 1.2, 50);
    await moveTo(sx + R * 2.2, sy + R * 1.1, 50);
    const fe4 = await feNow(); const paints4 = await paintsNow();
    ok(fe4 && fe4.hoverSnap === null && fe4.hoverAngle === null && fe4.hoverByPointer === false && paints4 === paintsClear,
      'T2b 在盘外换多个方向移动：指针不再转、预览仍为空、重绘次数不增',
      JSON.stringify({ hoverSnap: fe4 && fe4.hoverSnap, paintsBefore: paintsClear, paintsAfter: paints4 }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-facing-dial-outside-clear-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // ===== T3 盘外单击：不提交/不改暂存/不关盘 =====
    const pendBefore3 = await pendingNow();
    const pBeforeClickOut = await paintsNow();
    await clickAt(outPt.x, outPt.y, 320);
    const fe5 = await feNow(); const pend5 = await pendingNow(); const pAfterClickOut = await paintsNow();
    ok(!!fe5 && fe5.nodeId === fe1.nodeId && JSON.stringify(pend5 || {}) === JSON.stringify(pendBefore3 || {}) && fe5.hoverSnap === null && fe5.dragArmed === false,
      'T3a 盘外单击（非 ✓/✕）：盘仍打开、暂存不变、不产生预览、不提交',
      JSON.stringify({ open: !!fe5, pendingBefore: pendBefore3, pendingAfter: pend5, hoverSnap: fe5 && fe5.hoverSnap, armed: fe5 && fe5.dragArmed }));
    ok(pAfterClickOut === pBeforeClickOut, 'T3b 盘外单击零重绘（完全无副作用）', JSON.stringify({ before: pBeforeClickOut, after: pAfterClickOut }));

    // ===== T4 盘内悬停后再点盘外：预览清掉且不提交 =====
    await moveTo(sx - R * 0.75, sy);
    const fe6 = await feNow();
    ok(fe6 && near(normDeg(fe6.hoverSnap), 270, 2), 'T4a 鼠标在盘内正左：预览 270°（盘内预览生效）', JSON.stringify({ hoverDeg: fe6 && fe6.hoverDeg }));
    await clickAt(outPt.x, outPt.y, 340);
    const fe7 = await feNow(); const pend7 = await pendingNow();
    ok(!!fe7 && fe7.hoverSnap === null && fe7.hoverByPointer === false && JSON.stringify(pend7 || {}) === JSON.stringify(pendBefore3 || {}),
      'T4b 盘内预览后点盘外：预览熄灭、仍不提交、暂存不变、盘不关',
      JSON.stringify({ open: !!fe7, hoverSnap: fe7 && fe7.hoverSnap, pendingAfter: pend7 }));

    // ===== T5 盘内单击：正常写暂存并关盘 =====
    await clickAt(sx + R * 0.75, sy, 360);
    const fe8 = await feNow(); const pend8 = await pendingNow();
    const f8 = pend8 && pend8[setup] && pend8[setup].facing;
    ok(!fe8 && near(f8, Math.PI / 2, 0.03), 'T5 盘内单击（正右 0.75R）：正常吸附 90° 写入暂存并关盘', JSON.stringify({ closed: !fe8, pending: pend8 && pend8[setup] }));

    // ===== T6 盘内按下拖到盘外：盘外不再转，松手只提交最后盘内角 =====
    const a6 = await arm(); await sleep(120);
    const fe9 = await feNow();
    ok(a6 === 'OK' && !!fe9 && near(normDeg(fe9.current), 90, 3), 'T6a 再开朝向盘：current 回显已写入的 90°', JSON.stringify({ arm:a6, current: fe9 && normDeg(fe9.current) }));
    await moveTo(sx - R * 0.75, sy); await sleep(60);
    await mouse('mousePressed', sx - R * 0.75, sy, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(50);
    // 仍按在原位不动一段；再分步向盘左外侧拖出去（方向角始终 270°）
    for (let i = 1; i <= 8; i++) {
      await mouse('mouseMoved', sx - R * (0.75 + (2.4 - 0.75) * i / 8), sy, { button: 'left', buttons: 1 });
      await sleep(40);
    }
    await sleep(100);
    const fe10 = await feNow(); const p10a = await paintsNow();
    const pendDuringOut = await pendingNow();
    ok(fe10 && fe10.dragArmed === true && fe10.dragMoved === true && near(normDeg(fe10.hoverSnap), 270, 3) && fe10.hoverByPointer === true,
      'T6b 盘内按下拖到盘外：dragArmed/dragMoved=true，角度冻结在最后盘内角 270°（未跟随盘外坐标改写）',
      JSON.stringify({ deg: fe10 && normDeg(fe10.hoverSnap), armed: fe10 && fe10.dragArmed, moved: fe10 && fe10.dragMoved }));
    await mouse('mouseMoved', sx - R * 3.0, sy - R * 1.5, { button: 'left', buttons: 1 }); await sleep(80);
    const fe11 = await feNow(); const p11 = await paintsNow();
    ok(fe11 && near(normDeg(fe11.hoverSnap), 270, 3) && p11 === p10a,
      'T6c 在盘外继续拖动换方向：预览角保持 270°、不重绘（盘外零影响）',
      JSON.stringify({ deg: fe11 && normDeg(fe11.hoverSnap), paintsBefore: p10a, paintsAfter: p11 }));
    ok(JSON.stringify(pendDuringOut || {}) === JSON.stringify(pend8 || {}), 'T6d 拖动未松手前不写暂存（仍保持上一步 90°）', JSON.stringify({ during: pendDuringOut && pendDuringOut[setup], before: pend8 && pend8[setup] }));
    await mouse('mouseReleased', sx - R * 3.0, sy - R * 1.5, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(360);
    const fe12 = await feNow(); const pend12 = await pendingNow();
    const f12 = pend12 && pend12[setup] && pend12[setup].facing;
    ok(!fe12 && near(f12, Math.PI * 1.5, 0.04), 'T6e 盘外松手：提交的是最后盘内角 270°（不是松手盘外坐标方向），并关盘',
      JSON.stringify({ closed: !fe12, facingDeg: f12 !== undefined ? normDeg(f12) : null, facing: f12 }));

    // ===== T7 键盘微调预览不被盘外鼠标清掉 =====
    const a7 = await arm(); await sleep(120);
    const fe13 = await feNow();
    await moveTo(outPt.x, outPt.y, 80);
    await keyAt('ArrowRight', 'ArrowRight', 39);
    const fe14 = await feNow();
    const d14 = fe14 ? normDeg(fe14.hoverSnap) : null;
    await moveTo(sx - R * 2.3, sy + R * 1.1, 80);
    await moveTo(outPt.x, outPt.y, 80);
    const fe15 = await feNow();
    const d15 = fe15 ? normDeg(fe15.hoverSnap) : null;
    ok(a7 === 'OK' && fe14 && d14 !== null && fe14.hoverByPointer === false && fe15 && d15 !== null && near(d15, d14, 0.5),
      'T7 ←/→ 键盘微调预览（hoverByPointer=false）在鼠标移出盘外多次移动后仍保留，不被清除',
      JSON.stringify({ degAfterKey: d14, degAfterMove: d15, hoverByPointer: fe15 && fe15.hoverByPointer }));
    await keyAt('Escape', 'Escape', 27);
    await sleep(200);

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
  } catch (e) { console.log('FATAL ' + String(e && e.stack || e)); fail++; }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();