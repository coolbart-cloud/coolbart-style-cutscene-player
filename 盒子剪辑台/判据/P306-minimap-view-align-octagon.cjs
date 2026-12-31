/**
 * P306-minimap-view-align-octagon.cjs —— 2026-12-29
 * 守什么（小地图顶视图视角对齐 + 八边形导航图，不新增按钮）：
 *   V1 默认顶视图 = 地图四方四正（viewRot=0 来源 terrain）；关闭重开仍回默认
 *   V2 双击右下“镜头运动·第三人称”预览 = 主小地图顶视图按 camB 水平视线对齐（θ=atan2(-fx,-fz)）
 *      · 仅取快照：PIP 相机不被小地图改动；之后转 PIP 不会自动带动地图
 *   V3 旋转后主图坐标闭环：点/拖动命中与 toCanvas 同源（点哪抓哪），拖动世界位移=屏幕位移逆旋转
 *   V4 主图与导航图共用同一 mmViewRot；导航图拖框/滚轮锚点在旋转态仍按逆旋转正确换算
 *   V5 双击导航小图 = 回到四方四正（viewRot=0 + 视野复位），PIP 相机朝向不变
 *   V6 导航小图改八边形（clip-path polygon、尺寸 176×176、四角不可点中而中心可点），零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9476;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); } };
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p306-viewalign-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader',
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
  const rectOf = async sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {l:b.left,t:b.top,w:b.width,h:b.height,x:b.left+b.width/2,y:b.top+b.height/2};})()`);
  const drag = async (x1, y1, x2, y2, opts = {}) => {
    const steps = opts.steps || 6;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0 }); await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 }); await sleep(55);
    for (let i = 1; i <= steps; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + (x2 - x1) * i / steps, y: y1 + (y2 - y1) * i / steps, button: 'left', buttons: 1 }); await sleep(32);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 }); await sleep(opts.wait || 280);
  };
  const dblclickAt = async (x, y, wait = 420) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }); await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); await sleep(60);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 }); await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 }); await sleep(wait);
  };
  const pipInfo = () => ev(`(()=>{const pv=window.__PIP_VIEW; if(!pv) return null; let fx=null,fz=null,theta=null; if(pv.camB){ pv.camB.updateMatrixWorld(true); const e=pv.camB.matrixWorld.elements; fx=-e[8]; fz=-e[10]; theta=Math.atan2(-fx,-fz); } const p=window._cutPlayer; let anchorErr=null; try{ const ch=Array.from(p.characterMgr.characters.values())[0]; if(ch&&ch.group&&pv.camB){ const dx=pv.camB.position.x-ch.group.position.x, dz=pv.camB.position.z-ch.group.position.z; anchorErr={dx,dz}; } }catch(e){} return {bAzimuth:pv.bAzimuth, bPitch:pv.bPitch, bDist:pv.bDist, fx, fz, theta, camPos: pv.camB?{x:pv.camB.position.x,y:pv.camB.position.y,z:pv.camB.position.z}:null, anchorErr};})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 240000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2600);

    const setup = await ev(`(()=>{
      const p = window._cutPlayer; p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [8,0,6]); p.addTrack('B', [12,0,6]);
      const a = p.addNode('A', { type:'wave', duration:2.0, position:[8,0,6], facing:0, label:'A站' }, 0.5);
      const b = p.addNode('B', { type:'wave', duration:2.0, position:[12,0,6], facing:Math.PI/2, label:'B站' }, 0.5);
      window._refreshAll();
      p.seek(0.9);
      window._openMinimap(a.id, 'A');
      setTimeout(()=>{ const e=document.getElementById('minimapModeEdit'); if(e) e.click(); }, 360);
      return { a:a.id, b:b.id };
    })()`);
    await sleep(1400);
    const A = setup.a;

    // ===== V1 初始：四方四正 + 八边形导航 =====
    const d0 = await ev(`window._minimapDebug()`);
    ok(d0 && d0.open === true && Math.abs(d0.viewRot) < 1e-9 && d0.viewRotSource === 'terrain',
      'V1a 打开小地图默认四边形正视角（viewRot=0 / terrain）', JSON.stringify({ rot: d0 && d0.viewRot, src: d0 && d0.viewRotSource }));
    const oct = await ev(`(()=>{const b=document.getElementById('minimapNavBox'); const r=b.getBoundingClientRect(); const cs=getComputedStyle(b); const c=document.getElementById('minimapNav').getBoundingClientRect(); const corner=document.elementFromPoint(c.left+2,c.top+2); const ctr=document.elementFromPoint(c.left+c.width/2,c.top+c.height/2); return {w:Math.round(r.width),h:Math.round(r.height),clip:cs.clipPath||cs.webkitClipPath||'', cornerIsNav: !!(corner&&corner.closest&&corner.closest('#minimapNavBox')), centerIsNav: !!(ctr&&ctr.closest&&ctr.closest('#minimapNavBox'))};})()`);
    ok(oct && oct.w === 176 && oct.h === 176 && /polygon/i.test(oct.clip) && oct.centerIsNav === true && oct.cornerIsNav === false,
      'V6a 导航小图八边形（176×176 / clip-path polygon / 中心可点中、切角不可点中）', JSON.stringify(oct));

    // ===== V2 双击第三人称预览 → 对齐 camB 水平视线 =====
    const pipCv = await rectOf('#pipCanvasB');
    await drag(pipCv.x, pipCv.y, pipCv.x + 96, pipCv.y + 26, { steps: 7, wait: 320 });
    const pi1 = await pipInfo();
    ok(pi1 && Number.isFinite(pi1.bAzimuth) && Math.abs(pi1.bAzimuth) > 0.3,
      'V2a 拖动第三人称预览改变了环绕角（bAzimuth 离开自动态）', JSON.stringify(pi1));
    await dblclickAt(pipCv.x, pipCv.y, 560);
    const d1 = await ev(`window._minimapDebug()`);
    const pi1b = await pipInfo();
    const expTheta = pi1b && pi1b.theta != null ? pi1b.theta : (pi1 ? pi1.bAzimuth : null);
    ok(d1 && d1.viewRotSource === 'pip' && expTheta != null && Math.abs(angDiff(d1.viewRot, expTheta)) < 1e-3 && Math.abs(d1.viewRot) > 0.05,
      'V2b 双击第三人称预览：主小地图顶视图旋转角 = camB 水平视线 θ=atan2(-fx,-fz)', JSON.stringify({ viewRot: d1 && d1.viewRot, expTheta, src: d1 && d1.viewRotSource, bAz: pi1b && pi1b.bAzimuth }));
    ok(pi1 && pi1b && Math.abs(angDiff(pi1.bAzimuth, pi1b.bAzimuth)) < 1e-4 && near(pi1.bPitch, pi1b.bPitch, 1e-4),
      'V2c 对齐只读取 PIP，不反向修改第三人称相机状态（bAzimuth/bPitch 不变）', JSON.stringify({ before: pi1 && pi1.bAzimuth, after: pi1b && pi1b.bAzimuth }));
    // 之后继续转动 PIP：地图角保持不变（快照，不是实时跟随）
    const rotAfterAlign = d1.viewRot;
    await drag(pipCv.x, pipCv.y, pipCv.x - 70, pipCv.y, { steps: 5, wait: 300 });
    const d1c = await ev(`window._minimapDebug()`);
    const piMoved = await pipInfo();
    ok(Math.abs(angDiff(d1c.viewRot, rotAfterAlign)) < 1e-9 && Math.abs(angDiff(piMoved.bAzimuth, pi1b.bAzimuth)) > 0.2,
      'V2d 对齐后继续转 PIP 不会实时带动地图（有限影响=双击取一次快照）', JSON.stringify({ mapRot: d1c.viewRot, pipAz: piMoved.bAzimuth }));
    // 用回第一次对齐角，便于后续几何测试（再次双击 PIP 更新快照）
    await dblclickAt(pipCv.x, pipCv.y, 520);
    const d2 = await ev(`window._minimapDebug()`); const pi2 = await pipInfo();
    const th = d2.viewRot;
    ok(d2.viewRotSource === 'pip' && Math.abs(th) > 0.5 && Math.abs(angDiff(th, pi2.theta)) < 1e-3,
      'V2e 再次双击第三人称：按最新 camB 朝向更新快照（θ 明显非 0）', JSON.stringify({ thr: th, camTheta: pi2.theta }));

    // ===== V3 旋转后点命中 + 拖动逆旋转 =====
    const geo = await ev(`(()=>{
      const d=window._minimapDebug(), cv=document.getElementById('minimapCanvas'), r=cv.getBoundingClientRect(), m=d.mapData;
      const cx=(m.viewMinX+m.viewMaxX)/2, cz=(m.viewMinZ+m.viewMaxZ)/2, sx=(m.viewMaxX-m.viewMinX), sz=(m.viewMaxZ-m.viewMinZ);
      const item=(d.trackPoints||[]).find(p=>p.nodeId===${JSON.stringify(A)});
      const w=item.pts[0]; const rx=(w[0]-cx)/sx, rz=(w[1]-cz)/sz; const c=Math.cos(d.viewRot), s=Math.sin(d.viewRot);
      const qx=c*rx-s*rz, qz=s*rx+c*rz;
      const x=(0.5+qx*0.88)*r.width, y=(0.5+qz*0.88)*r.height;
      return {cx,cz,sx,sz,rot:d.viewRot,canvas:{l:r.left,t:r.top,w:r.width,h:r.height}, pt:{x:r.left+x,y:r.top+y}, wx:w[0], wz:w[1]};
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geo.pt.x, y: geo.pt.y, button: 'none', buttons: 0 }); await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geo.pt.x, y: geo.pt.y, button: 'left', buttons: 1, clickCount: 1 }); await sleep(120);
    const ds1 = await ev(`window._minimapDebug().dragState`);
    ok(ds1 && ds1.nodeId === A && ds1.kind === 'fixed', 'V3a 旋转态按 toCanvas 算出的屏幕位置点动作点：命中该节点（点哪抓哪）', JSON.stringify({ ds: ds1, pt: geo.pt }));
    const dxScreen = 28, dyScreen = -10;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geo.pt.x + dxScreen, y: geo.pt.y + dyScreen, button: 'left', buttons: 1 }); await sleep(160);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geo.pt.x + dxScreen, y: geo.pt.y + dyScreen, button: 'left', buttons: 0, clickCount: 1 }); await sleep(280);
    const moved = await ev(`(()=>{const p=window._minimapDebug().pending||{}; return {p:${JSON.stringify(A)} ? (${JSON.stringify(A)} && p[${JSON.stringify(A)}]) : null, raw: window._cutPlayer.findNode(${JSON.stringify(A)}).position};})()`);
    const du = dxScreen / (0.88 * geo.canvas.w) * geo.sx, dv = dyScreen / (0.88 * geo.canvas.h) * geo.sz;
    const c = Math.cos(th), s = Math.sin(th);
    const expDx = c * du + s * dv, expDz = -s * du + c * dv;
    const act = moved && moved.p && moved.p.position;
    ok(act && near(act[0] - geo.wx, expDx, 0.25) && near(act[2] - geo.wz, expDz, 0.25) && Math.abs(expDx) + Math.abs(expDz) > 0.2,
      'V3b 旋转态拖动：屏幕位移→世界位移按 R(-θ) 逆旋转（拖动方向与点位跟手，不偏轴）', JSON.stringify({ act, raw: moved && moved.raw, exp: [geo.wx + expDx, geo.wz + expDz], delta: act ? [act[0]-geo.wx, act[2]-geo.wz] : null }));
    // 丢弃这个拖动暂存（关闭重开），并确认重开回默认 0
    await ev(`document.getElementById('minimapClose').click()`); await sleep(260);
    await ev(`(()=>{ const p=window._cutPlayer; const n=p.tracks.find(t=>t.id==='A').nodes[0]; window._openMinimap(n.id,'A'); return true; })()`); await sleep(1150);
    const dr = await ev(`window._minimapDebug()`);
    ok(dr.open === true && Math.abs(dr.viewRot) < 1e-9 && dr.viewRotSource === 'terrain',
      'V1b 关闭再打开：默认视角回到四方四正（不沿用上次旋转）', JSON.stringify({ open: dr.open, rot: dr.viewRot, src: dr.viewRotSource }));
    // 再对齐一次供 V4/V5
    const pipCv2 = await rectOf('#pipCanvasB');
    await dblclickAt(pipCv2.x, pipCv2.y, 520);
    const d3 = await ev(`window._minimapDebug()`); const pi3 = await pipInfo();
    const th3 = d3.viewRot;
    ok(d3.viewRotSource === 'pip' && Math.abs(angDiff(th3, pi3.theta)) < 1e-3 && Math.abs(th3) > 0.2,
      'V4a 重开后再次双击第三人称可重新对齐', JSON.stringify({ thr: th3, camTheta: pi3.theta }));

    // ===== V4 导航图同步旋转：拖框世界位移、滚轮锚点 =====
    const navInfo = await rectOf('#minimapNav');
    const nv0 = await ev(`window._minimapDebug().viewNav`);
    const frame0 = await ev(`(()=>{
      const d=window._minimapDebug(), m=d.mapData, cv=document.getElementById('minimapNav'), r=cv.getBoundingClientRect();
      const cx=(m.viewMinX+m.viewMaxX)/2, cz=(m.viewMinZ+m.viewMaxZ)/2, span=Math.max(m.viewMaxX-m.viewMinX,m.viewMaxZ-m.viewMinZ,1);
      return {cx,cz,span, rot:d.viewRot, rect:{l:r.left,t:r.top,w:r.width,h:r.height}};
    })()`);
    const navMoveDx = 14;
    await drag(frame0.rect.l + frame0.rect.w / 2, frame0.rect.t + frame0.rect.h / 2, frame0.rect.l + frame0.rect.w / 2 + navMoveDx, frame0.rect.t + frame0.rect.h / 2, { steps: 5, wait: 300 });
    const nv1 = await ev(`window._minimapDebug().viewNav`);
    const nu = navMoveDx / ((1 - 0.1) * frame0.rect.w) * frame0.span;
    const nc = Math.cos(th3), ns = Math.sin(th3);
    const expNavDx = nc * nu, expNavDz = -ns * nu;
    ok(nv1 && near(nv1.cx - frame0.cx, expNavDx, 0.25) && near(nv1.cz - frame0.cz, expNavDz, 0.25) && Math.abs(expNavDz) > 0.05,
      'V4b 导航小图同步旋转：拖取景框的屏幕位移按 R(-θ) 换算世界中心移动', JSON.stringify({ after: [nv1.cx, nv1.cz], before: [frame0.cx, frame0.cz], expDelta: [expNavDx, expNavDz] }));
    // 滚轮锚点：旋转态，鼠标下世界点在缩放前后保持不变
    const wheelX = frame0.rect.l + frame0.rect.w / 2 + 20, wheelY = frame0.rect.t + frame0.rect.h / 2 - 12;
    const beforeFull = await ev(`(()=>{const d=window._minimapDebug(), m=d.mapData, cv=document.getElementById('minimapNav'), r=cv.getBoundingClientRect();
      const bX=m.minX+(m.maxX-m.minX)/2, bZ=m.minZ+(m.maxZ-m.minZ)/2, bSpan=Math.max(m.maxX-m.minX,m.maxZ-m.minZ,1), pad=0.05, th=d.viewRot;
      const u=(((${wheelX.toFixed(2)}-r.left)/r.width)-pad)/(1-pad*2)-0.5, v=(((${wheelY.toFixed(2)}-r.top)/r.height)-pad)/(1-pad*2)-0.5;
      const c=Math.cos(th), s=Math.sin(th); return {x:bX+(c*u+s*v)*bSpan, z:bZ+(-s*u+c*v)*bSpan}; })()`);
    await ev(`(()=>{const cv=document.getElementById('minimapNav'); cv.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:${wheelX.toFixed(2)},clientY:${wheelY.toFixed(2)},deltaY:-120})); return true;})()`);
    await sleep(300);
    // 缩放后：同一世界点应落在新视野的同一屏幕相对位置（center + R(-θ)·(u-0.5)·newSpan == 鼠标下全区点）
    const afterW = await ev(`(()=>{const d=window._minimapDebug(), m=d.mapData, cv=document.getElementById('minimapNav'), r=cv.getBoundingClientRect();
      const bx=(m.viewMinX+m.viewMaxX)/2, bz=(m.viewMinZ+m.viewMaxZ)/2, span=Math.max(m.viewMaxX-m.viewMinX,m.viewMaxZ-m.viewMinZ,1), pad=0.05, th=d.viewRot;
      const u=(((${wheelX.toFixed(2)}-r.left)/r.width)-pad)/(1-pad*2)-0.5, v=(((${wheelY.toFixed(2)}-r.top)/r.height)-pad)/(1-pad*2)-0.5;
      const c=Math.cos(th), s=Math.sin(th); return {x:bx+(c*u+s*v)*span, z:bz+(-s*u+c*v)*span, zoom:d.viewNav.zoom}; })()`);
    ok(afterW && near(afterW.zoom, 1.2, 0.03) && near(afterW.x, beforeFull.x, 0.3) && near(afterW.z, beforeFull.z, 0.3),
      'V4c 导航小图旋转态滚轮缩放：鼠标下全区点锚定不漂（新视野按 R(-θ) 反解中心）', JSON.stringify({ beforeFull, afterW }));

    // ===== V5 双击导航小图 → 四方四正复位；PIP 相机不变 =====
    const piBeforeReset = await pipInfo();
    await dblclickAt(frame0.rect.l + frame0.rect.w / 2, frame0.rect.t + frame0.rect.h / 2, 520);
    const d4 = await ev(`window._minimapDebug()`); const piAfterReset = await pipInfo();
    ok(Math.abs(d4.viewRot) < 1e-9 && d4.viewRotSource === 'terrain' && d4.viewNav.locked === false && near(d4.viewNav.zoom, 1, 1e-6),
      'V5a 双击导航小图：回到四方四正（viewRot=0 / terrain）并复位视野跟随', JSON.stringify({ rot: d4.viewRot, src: d4.viewRotSource, nav: d4.viewNav }));
    ok(piBeforeReset && piAfterReset && Math.abs(angDiff(piBeforeReset.bAzimuth, piAfterReset.bAzimuth)) < 1e-6 && near(piBeforeReset.bPitch, piAfterReset.bPitch, 1e-6),
      'V5b 复位地图视角不反向影响第三人称相机（bAzimuth/bPitch 不变）', JSON.stringify({ before: piBeforeReset && piBeforeReset.bAzimuth, after: piAfterReset && piAfterReset.bAzimuth }));
    // 复位后转 PIP：地图仍保持 0（不自动联动）
    await drag(pipCv2.x, pipCv2.y, pipCv2.x + 60, pipCv2.y, { steps: 5, wait: 280 });
    const d5 = await ev(`window._minimapDebug()`);
    ok(Math.abs(d5.viewRot) < 1e-9,
      'V5c 归正后转动第三人称：地图保持四方四正（需再次双击才重新对齐）', JSON.stringify({ rot: d5.viewRot, src: d5.viewRotSource }));

    // 截图证据（旋转 45° 附近 + 全区缩放展示地形方向；再双击导航归正）
    if (typeof fs.mkdirSync === 'function') fs.mkdirSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence'), { recursive: true });
    const piNow = await pipInfo();
    const dx45 = -(Math.PI / 4 - (piNow && Number.isFinite(piNow.bAzimuth) ? piNow.bAzimuth : 0)) / 0.008;
    if (Math.abs(dx45) > 2) {
      // bAzimuth = bAz - dx*0.008（拖动位移为负/正决定角增减），分 3 段拖动避免超出面板
      const seg = Math.max(-90, Math.min(90, dx45));
      await drag(pipCv2.x, pipCv2.y, pipCv2.x + seg, pipCv2.y, { steps: 6, wait: 240 });
    }
    await dblclickAt(pipCv2.x, pipCv2.y, 560);
    await ev(`(()=>{ document.getElementById('minimapNavReset').click(); return true; })()`); await sleep(320);
    const navR = await rectOf('#minimapNav');
    for (let i = 0; i < 8; i++) {
      await ev(`(()=>{const cv=document.getElementById('minimapNav'); cv.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:${(navR.x).toFixed(2)},clientY:${(navR.y).toFixed(2)},deltaY:120})); return true;})()`);
      await sleep(90);
    }
    await sleep(420);
    const shot1 = await send('Page.captureScreenshot', { format: 'png' });
    if (shot1 && shot1.result && shot1.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-view-align-pip-20261229.png'), Buffer.from(shot1.result.data, 'base64'));
    const nv2 = await rectOf('#minimapNav');
    await dblclickAt(nv2.x, nv2.y, 520);
    const shot2 = await send('Page.captureScreenshot', { format: 'png' });
    if (shot2 && shot2.result && shot2.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-view-align-octagon-terrain-20261229.png'), Buffer.from(shot2.result.data, 'base64'));

    ok(exs.length === 0, 'E1 全程零页面异常', exs.slice(0, 4).join(' | '));
  } catch (e) {
    ok(false, '脚本执行异常', String(e && e.stack || e));
  }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n════════ P306 汇总 ════════');
  console.log('PASS=' + pass + '  FAIL=' + fail);
  if (fail) console.log('FAILED: ' + failures.join(' || '));
  process.exit(fail ? 1 : 0);
})();