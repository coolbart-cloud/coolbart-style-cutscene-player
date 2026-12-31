/**
 * P307-minimap-timetag-direct-nudge.cjs —— 2026-12-29
 * 小地图两项小修正 + 边界适配（无头 Edge CDP 真鼠标）：
 *   T1 主小地图画布双击空白不再“复位/摆正”视野（双击复位冗余功能取消；平移/缩放状态不被改写）
 *   T2 非汇流时间标签：单击只跳转；双击 → 标签左右出现 ◀/▶ 两枚三角，步进 ±0.1s
 *   T3 点三角/按 ←→ = 真实时间线移动：raw time 立刻变化、duration 不变、pending 为空、
 *      走同一撤销栈、跨边界时播放占位（occupyingNodeAt）同步改变、无需部署
 *   T4 有未部署暂存时双击标签：先走三选一弹窗；取消保留暂存/不开三角；丢弃并继续 → 清空暂存 + 开三角
 *   T5 0 秒边界：起点 0.0s 时 ◀ 禁用；▶ 后到 0.1s、◀ 回到 0.0s 并重新禁用
 *   T6 旋转视角下标签命中与三角贴边/点击仍正确；旋转态双击空白不把视角摆正
 *   T7 Esc 只关三角、不关小地图；全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9477;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); } };
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p307-direct-nudge-' + Date.now());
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
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'none', buttons: 0 }, extra));
  const clickAt = async (x, y, wait = 260) => {
    await mouse('mouseMoved', x, y); await sleep(28);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(38);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const dblclickAt = async (x, y, wait = 380) => {
    await mouse('mouseMoved', x, y); await sleep(25);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(60);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 2 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 2 }); await sleep(wait);
  };
  const drag = async (x1, y1, x2, y2, steps = 6, wait = 300) => {
    await mouse('mouseMoved', x1, y1); await sleep(25);
    await mouse('mousePressed', x1, y1, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(50);
    for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, { button: 'left', buttons: 1 }); await sleep(30); }
    await mouse('mouseReleased', x2, y2, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const keyAt = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(320); };
  const rectClick = async sel => { const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height};})()`); if (!r) return null; await clickAt(r.x, r.y); return r; };
  const tagOfNode = nodeId => ev(`(()=>{const d=window._minimapDebug(); const r=(d.timeTagRects||[]).find(q=>q.nodeId===${JSON.stringify(nodeId)}); if(!r) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); return {x:rc.left+r.x+r.w/2,y:rc.top+r.y+r.h/2,left:rc.left+r.x,right:rc.left+r.x+r.w,top:rc.top+r.y,bottom:rc.top+r.y+r.h,w:r.w,h:r.h,time:r.time,text:r.text,nodeId:r.nodeId,charId:r.charId};})()`);
  const nudgeState = () => ev(`window._mmTimeNudgeState()`);
  const viewSnap = () => ev(`(()=>{const d=window._minimapDebug(); return {nav:{zoom:d.viewNav.zoom,cx:d.viewNav.cx,cz:d.viewNav.cz,locked:d.viewNav.locked,baseSpan:d.viewNav.baseSpan},rot:d.viewRot,src:d.viewRotSource};})()`);
  const nodeState = nodeId => ev(`(()=>{const p=window._cutPlayer; const n=p.findNode(${JSON.stringify(nodeId)}); return {raw:n.time,dur:n.duration,hist:p.getTimelineEditHistory(),pending:window._minimapDebug().pending,tag:(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId===${JSON.stringify(nodeId)})||null};})()`);
  const triGeom = nodeId => ev(`(()=>{const tag=(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId===${JSON.stringify(nodeId)}); if(!tag) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); const m=document.getElementById('mmTnMinus').getBoundingClientRect(); const p=document.getElementById('mmTnPlus').getBoundingClientRect(); const w=document.getElementById('minimapTimeNudge'); const wb=document.getElementById('mmTimeNudge').getBoundingClientRect(); const wrap=document.getElementById('minimapCanvasWrap').getBoundingClientRect(); return {tag:{left:rc.left+tag.x,right:rc.left+tag.x+tag.w,top:rc.top+tag.y,bottom:rc.top+tag.y+tag.h},minus:{left:m.left,right:m.right,top:m.top,bottom:m.bottom,w:m.width,h:m.height,text:document.getElementById('mmTnMinus').textContent,disabled:document.getElementById('mmTnMinus').disabled},plus:{left:p.left,right:p.right,top:p.top,bottom:p.bottom,w:p.width,h:p.height,text:document.getElementById('mmTnPlus').textContent,disabled:document.getElementById('mmTnPlus').disabled},wrap:{left:wb.left,right:wb.right,top:wb.top,bottom:wb.bottom,hidden:document.getElementById('mmTimeNudge').hidden},wrapBox:{left:wrap.left,right:wrap.right,top:wrap.top,bottom:wrap.bottom}};})()`);
  const blankPoint = () => ev(`(()=>{
    const rc=document.getElementById('minimapCanvas').getBoundingClientRect();
    const nav=document.getElementById('minimapNavBox').getBoundingClientRect();
    const leg=document.getElementById('minimapLegend').getBoundingClientRect();
    const blocked=[];
    for(const r of (window._minimapDebug().timeTagRects||[])) blocked.push({x:rc.left+r.x+r.w/2,y:rc.top+r.y+r.h/2,r:Math.max(r.w,r.h)+8});
    for(const q of (window.__lastAllPoints||[])) for(const pt of (q.pts||[])) blocked.push({x:rc.left+pt[0],y:rc.top+pt[1],r:30});
    for(const h of (window._lastPlayheadPts||[])) blocked.push({x:rc.left+h.x,y:rc.top+h.y,r:26});
    const cands=[];
    for(let gy=0.2; gy<=0.86; gy+=0.08) for(let gx=0.16; gx<=0.84; gx+=0.055){
      const x=rc.left+rc.width*gx, y=rc.top+rc.height*gy;
      if(x>=nav.left-20 && x<=nav.right+20 && y>=nav.top-20 && y<=nav.bottom+20) continue;
      if(x>=leg.left-20 && x<=leg.right+20 && y>=leg.top-20 && y<=leg.bottom+20) continue;
      let free=true; for(const b of blocked){ if(Math.hypot(x-b.x,y-b.y) < b.r+18){ free=false; break; } }
      if(free) cands.push({x,y});
    }
    return cands.length ? cands[Math.floor(cands.length/2)] : null;
  })()`);
  const pipInfo = () => ev(`(()=>{const pv=window.__PIP_VIEW; if(!pv||!pv.camB) return null; pv.camB.updateMatrixWorld(true); const e=pv.camB.matrixWorld.elements; const fx=-e[8], fz=-e[10]; return {bAzimuth:pv.bAzimuth, theta:Math.atan2(-fx,-fz)};})()`);
  const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 280000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2500);
    const setup = await ev(`(()=>{
      const p = window._cutPlayer; p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [8,0,6]); p.addTrack('B', [12,0,6]);
      const aIntro = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:0.2, label:'挥手引入' }, 0.5);
      const aNext = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:1.2, label:'下一段A' }, 2.0);
      const bIntro = p.addNode('B', { type:'wave', duration:0.5, position:[12,0,6], facing:-0.4, label:'B起点' }, 0.0);
      window._refreshAll(); p.seek(0.55); window._openMinimap(aIntro.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { aIntro:aIntro.id, aNext:aNext.id, bIntro:bIntro.id,
        convA:p.isConvergeAction('A', aIntro), convB:p.isConvergeAction('B', bIntro) };
    })()`);
    await sleep(1350);
    ok(setup && setup.aIntro && setup.bIntro && setup.convA === false && setup.convB === false,
      'S0 造场景：A 挥手@0.5(1.0s)/A 下一段@2.0/B 起点@0.0(0.5s)，均为非汇流动作', JSON.stringify(setup));

    // ===== T1 主画布双击空白不再复位视野 =====
    const bp0 = await blankPoint();
    await drag(bp0.x, bp0.y, bp0.x + 74, bp0.y + 36, 6, 340);
    const vPanned = await viewSnap();
    ok(vPanned.nav.locked === true && (vPanned.nav.cx != null) && Math.abs(vPanned.nav.cx - (vPanned.nav.cx)) < 1e-9,
      'T1a 空白拖动：小地图进入手动视野（locked=true，cx/cz 有值）', JSON.stringify(vPanned));
    const bp1 = await blankPoint();
    await dblclickAt(bp1.x, bp1.y, 360);
    const vAfterDbl = await viewSnap();
    ok(bp1 && JSON.stringify(vAfterDbl) === JSON.stringify(vPanned) && (await nudgeState()).open === false,
      'T1b 双击主小地图空白：viewNav/viewRot 逐字段不变（取消冗余复位）、不误开三角微调',
      JSON.stringify({ before: vPanned, after: vAfterDbl, pt: bp1 }));
    // 导航小图双击仍保留复位（上一轮功能，不受本次取消影响）
    const navR = await ev(`(()=>{const e=document.getElementById('minimapNav'); const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2};})()`);
    await dblclickAt(navR.x, navR.y, 420);
    const vReset = await viewSnap();
    ok(vReset.nav.locked === false && near(vReset.nav.zoom, 1, 1e-6) && Math.abs(vReset.rot) < 1e-9,
      'T1c 双击左下八边形导航小图：仍回四方四正 + 视野复位（保留上一轮对齐回正入口）', JSON.stringify(vReset));

    // ===== T2 单击只跳转；双击出现左右 ◀/▶ 三角 =====
    const tagA0 = await tagOfNode(setup.aIntro);
    await clickAt(tagA0.x, tagA0.y, 260);
    const nSingle = await nudgeState();
    const tSingle = await ev(`window._cutPlayer.timeline.currentTime`);
    ok(!!tagA0 && nSingle.open === false && near(tSingle, 0.5, 0.06),
      'T2a 单击非汇流时间标签：只跳到 0.5s，不弹三角（双击才进入微调）', JSON.stringify({ nSingle, tSingle, tagA0 }));
    const tagA1 = await tagOfNode(setup.aIntro);
    await dblclickAt(tagA1.x, tagA1.y, 360);
    const n1 = await nudgeState(); const g1 = await triGeom(setup.aIntro);
    ok(n1.open === true && n1.nodeId === setup.aIntro && n1.step === 0.1 && n1.direct === true && near(n1.time, 0.5, 0.001),
      'T2b 双击标签：打开 ±0.1s 直写微调，当前 raw 起点 0.5s', JSON.stringify({ n1, tag: tagA1 }));
    ok(g1 && g1.wrap.hidden === false && g1.minus.text === '◀' && g1.plus.text === '▶' &&
       g1.minus.right <= g1.tag.left + 13 && g1.plus.left >= g1.tag.right - 13 &&
       Math.abs((g1.minus.top + g1.minus.bottom) / 2 - (g1.plus.top + g1.plus.bottom) / 2) <= 2 &&
       g1.minus.left >= g1.wrapBox.left - 1 && g1.plus.right <= g1.wrapBox.right + 1,
      'T2c 两枚三角分列黑色时间标签左右、垂直居中、贴边不出地图容器', JSON.stringify(g1));

    // ===== T3 直写等价真实时间线移动 + 跨播放边界生效 =====
    const occBefore = await ev(`(()=>{const p=window._cutPlayer; const tr=p.tracks.find(t=>t.id==='A'); return {n55:(p.occupyingNodeAt(tr,0.55)||{}).id||null, n61:(p.occupyingNodeAt(tr,0.61)||{}).id||null};})()`);
    ok(occBefore.n55 === setup.aIntro && occBefore.n61 === setup.aIntro,
      'T3a 移动前：0.55s / 0.61s 均由 A 挥手@0.5 占位（播放态正在演该动作）', JSON.stringify(occBefore));
    await rectClick('#mmTnPlus'); await sleep(420);
    const sPlus = await nodeState(setup.aIntro);
    const occAfter = await ev(`(()=>{const p=window._cutPlayer; const tr=p.tracks.find(t=>t.id==='A'); return {n55:(p.occupyingNodeAt(tr,0.55)||{}).id||null, n61:(p.occupyingNodeAt(tr,0.61)||{}).id||null};})()`);
    ok(near(sPlus.raw, 0.6, 0.001) && near(sPlus.dur, 1.0, 0.01) && Object.keys(sPlus.pending).length === 0 && near(sPlus.hist.undo, 1, 0.01),
      'T3b 点 ▶ +0.1s：raw 0.5→0.6、duration 仍 1.0、pending 为空、撤销栈+1（不需部署）', JSON.stringify({ raw: sPlus.raw, dur: sPlus.dur, pending: sPlus.pending, hist: sPlus.hist }));
    ok(occAfter.n55 === null && occAfter.n61 === setup.aIntro,
      'T3c 直写同步播放态：0.55s 从“在演 A 挥手”变为空档（0.6s 才起步），0.61s 仍由该动作占位', JSON.stringify(occAfter));
    ok(sPlus.tag && near(sPlus.tag.time, 0.6, 0.001) && /0\.6s/.test(sPlus.tag.text || '') && (await nudgeState()).open === true,
      'T3d 重绘后标签显示 0.6s，三角控件仍保持打开并贴新标签', JSON.stringify(sPlus.tag));

    // 时间线同一撤销栈：撤销回 0.5（播放占位恢复），重做到 0.6
    await ev(`window._cutPlayer.undoTimelineEdit(); window._refreshAll(); true`); await sleep(400);
    const sUndo = await nodeState(setup.aIntro);
    const occUndo = await ev(`(()=>{const p=window._cutPlayer; const tr=p.tracks.find(t=>t.id==='A'); return (p.occupyingNodeAt(tr,0.55)||{}).id||null;})()`);
    ok(near(sUndo.raw, 0.5, 0.001) && near(sUndo.dur, 1.0, 0.01) && Object.keys(sUndo.pending).length === 0 && occUndo === setup.aIntro && (await nudgeState()).open === true,
      'T3e 时间线同栈撤销一条：回 0.5s、0.55s 重新由该动作占位、三角仍开（不依赖部署）', JSON.stringify({ raw: sUndo.raw, occUndo, undo: sUndo.hist }));
    await ev(`window._cutPlayer.redoTimelineEdit(); window._refreshAll(); true`); await sleep(360);
    const sRedo = await nodeState(setup.aIntro);
    ok(near(sRedo.raw, 0.6, 0.001) && near(sRedo.hist.undo, 1, 0.01),
      'T3f 重做：回 0.6s、undo=1（与时间线动作块拖动同一撤销栈）', JSON.stringify(sRedo.hist));

    // 鼠标连点可连续步进（0.6 → 0.7 → 0.6），不弹任何部署确认
    await rectClick('#mmTnPlus'); await sleep(360);
    const sTwo = await nodeState(setup.aIntro);
    ok(near(sTwo.raw, 0.7, 0.001) && near(sTwo.hist.undo, 2, 0.01) && Object.keys(sTwo.pending).length === 0,
      'T3g 再点一次 ▶：0.6→0.7s 连续步进，各自一条历史、零 pending', JSON.stringify({ raw: sTwo.raw, hist: sTwo.hist }));
    await rectClick('#mmTnMinus'); await sleep(360);
    const sBack = await nodeState(setup.aIntro);
    ok(near(sBack.raw, 0.6, 0.001) && near(sBack.hist.undo, 3, 0.01),
      'T3h 点 ◀：0.7→0.6s 直接回退，仍各自入历史', JSON.stringify({ raw: sBack.raw, hist: sBack.hist }));

    // ===== T4 有未部署暂存时双击非汇流标签：先弹三选一，取消保留；丢弃后继续进三角 =====
    await ev(`window._setPending('${setup.aIntro}', { facing: 0.9 }); true`); await sleep(350);
    await keyAt('Escape', 'Escape', 27);   // 先关三角，只留暂存
    const tagA2 = await tagOfNode(setup.aIntro);
    await dblclickAt(tagA2.x, tagA2.y, 420);
    const m1 = await ev(`window._mmCommitModalState()`);
    ok(m1.open === true && m1.target && m1.target.after === 'nudge' && m1.pending === 1,
      'T4a 有未部署暂存时双击非汇流标签：先弹三选一确认（目标带 nudge 意图、暂存 1 条）', JSON.stringify(m1));
    await ev(`document.getElementById('mmCommitCancel').click(); true`); await sleep(320);
    const m2 = await ev(`({modal:window._mmCommitModalState().open, nudge:window._mmTimeNudgeState().open, pending:Object.keys(window._minimapDebug().pending||{}).length, map:window._isMinimapOpen()})`);
    ok(m2.modal === false && m2.nudge === false && m2.pending === 1 && m2.map === true,
      'T4b 取消：暂存保留、不打开三角、小地图仍开', JSON.stringify(m2));
    await clickAt(tagA2.x, tagA2.y, 320);
    await ev(`document.getElementById('mmCommitDiscard').click(); true`); await sleep(750);
    const m3 = await ev(`({modal:window._mmCommitModalState().open, nudge:window._mmTimeNudgeState(), pending:Object.keys(window._minimapDebug().pending||{}).length, t:window._cutPlayer.timeline.currentTime})`);
    ok(m3.modal === false && m3.nudge.open === true && m3.pending === 0 && near(m3.t, 0.6, 0.08),
      'T4c 丢弃并继续：清空暂存、跳到 0.6s 并进入三角微调', JSON.stringify({ modal: m3.modal, open: m3.nudge.open, pending: m3.pending, t: m3.t }));

    // ===== T5 0 秒边界：◀ 禁用，▶ 0.0→0.1，◀ 回 0.0 后再禁用 =====
    await keyAt('Escape', 'Escape', 27);
    // 切到 B 人物轴（标签只画当前人物轴的动作；重新打开小地图并进入编辑态）
    await ev(`window._openMinimap('${setup.bIntro}','B'); true`); await sleep(750);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`); await sleep(450);
    const tagB0 = await tagOfNode(setup.bIntro);
    await dblclickAt(tagB0.x, tagB0.y, 380);
    const gB0 = await triGeom(setup.bIntro);
    const nb0 = await nudgeState();
    ok(nb0.open === true && nb0.nodeId === setup.bIntro && near(nb0.time, 0.0, 0.001) && gB0 && gB0.minus.disabled === true && gB0.plus.disabled === false,
      'T5a B 起点 0.0s：双击开三角后 ◀ 禁用（不能移到负时间）、▶ 可用', JSON.stringify({ n: nb0, g: gB0 && { minus: gB0.minus.disabled, plus: gB0.plus.disabled } }));
    await rectClick('#mmTnPlus'); await sleep(400);
    const sB1 = await nodeState(setup.bIntro); const gB1 = await triGeom(setup.bIntro);
    ok(near(sB1.raw, 0.1, 0.001) && near(sB1.dur, 0.5, 0.01) && Object.keys(sB1.pending).length === 0 && gB1 && gB1.minus.disabled === false,
      'T5b 点 ▶：B 起点 0.0→0.1s（duration 0.5 不变、pending 空），◀ 解禁', JSON.stringify({ raw: sB1.raw, dur: sB1.dur, pending: sB1.pending, minus: gB1 && gB1.minus.disabled }));
    await rectClick('#mmTnMinus'); await sleep(400);
    const sB2 = await nodeState(setup.bIntro); const gB2 = await triGeom(setup.bIntro);
    ok(near(sB2.raw, 0.0, 0.001) && near(sB2.dur, 0.5, 0.01) && gB2 && gB2.minus.disabled === true,
      'T5c 点 ◀：B 起点 0.1→0.0s，◀ 重新禁用', JSON.stringify({ raw: sB2.raw, minus: gB2 && gB2.minus.disabled }));

    // ===== T6 旋转视角（对齐第三人称）下标签命中、三角贴边、点击有效；旋转态双击空白不摆正 =====
    await keyAt('Escape', 'Escape', 27);
    // 切回 A 人物轴，旋转态下验证 A 的标签命中与三角微调
    await ev(`window._openMinimap('${setup.aIntro}','A'); true`); await sleep(750);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`); await sleep(450);
    const pipCv = await ev(`(()=>{const b=document.getElementById('pipCanvasB').getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2};})()`);
    await drag(pipCv.x, pipCv.y, pipCv.x + 96, pipCv.y + 26, 7, 340);
    await dblclickAt(pipCv.x, pipCv.y, 520);
    const dRot = await ev(`window._minimapDebug()`); const piRot = await pipInfo();
    ok(dRot.viewRotSource === 'pip' && Math.abs(dRot.viewRot) > 0.05 && Math.abs(angDiff(dRot.viewRot, piRot.theta)) < 2e-3,
      'T6a 先双击第三人称：主小地图进入旋转视角（viewRot≈camB.theta）', JSON.stringify({ rot: dRot.viewRot, theta: piRot && piRot.theta, src: dRot.viewRotSource }));
    const tagRot = await tagOfNode(setup.aIntro);
    ok(!!tagRot && near(tagRot.time, 0.6, 0.001),
      'T6b 旋转后时间标签仍按 toCanvas 新位置绘制（命中盒坐标=屏幕实际位置）', JSON.stringify(tagRot));
    await dblclickAt(tagRot.x, tagRot.y, 420);
    const nRot = await nudgeState(); const gRot = await triGeom(setup.aIntro);
    ok(nRot.open === true && nRot.nodeId === setup.aIntro && gRot &&
       gRot.minus.right <= gRot.tag.left + 13 && gRot.plus.left >= gRot.tag.right - 13 &&
       Math.abs((gRot.minus.top + gRot.minus.bottom) / 2 - (gRot.plus.top + gRot.plus.bottom) / 2) <= 2,
      'T6c 旋转态双击标签仍命中：两三角贴着旋转后的标签左右、垂直居中打开', JSON.stringify({ open: nRot.open, g: gRot && { tag: gRot.tag, minus: gRot.minus, plus: gRot.plus } }));
    await rectClick('#mmTnPlus'); await sleep(400);
    const sRotMove = await nodeState(setup.aIntro);
    ok(near(sRotMove.raw, 0.7, 0.001) && near(sRotMove.dur, 1.0, 0.01) && Object.keys(sRotMove.pending).length === 0,
      'T6d 旋转态点 ▶：仍直写 0.6→0.7s、duration 1.0 不变、pending 空', JSON.stringify({ raw: sRotMove.raw, dur: sRotMove.dur, pending: sRotMove.pending }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-timetag-tri-rotated-20261229.png'), Buffer.from(sh.result.data, 'base64')); }
    await keyAt('Escape', 'Escape', 27);   // 关三角，保留旋转
    const vRotBefore = await viewSnap();
    const bpRot = await blankPoint();
    await dblclickAt(bpRot.x, bpRot.y, 360);
    const vRotAfter = await viewSnap();
    ok(bpRot && JSON.stringify(vRotAfter) === JSON.stringify(vRotBefore) && Math.abs(vRotAfter.rot) > 0.05 && vRotAfter.src === 'pip',
      'T6e 旋转态双击空白：既不摆正旋转角也不复位视野（主图双击彻底不再有复位行为）', JSON.stringify({ before: vRotBefore, after: vRotAfter, pt: bpRot }));

    // ===== T7 Esc 只关三角不关小地图 =====
    const tagLast = await tagOfNode(setup.aIntro);
    await dblclickAt(tagLast.x, tagLast.y, 360);
    const nOpenLast = await nudgeState();
    await keyAt('Escape', 'Escape', 27);
    const escN = await ev(`({nudge:window._mmTimeNudgeState().open, map:window._isMinimapOpen()})`);
    ok(nOpenLast.open === true && escN.nudge === false && escN.map === true,
      'T7 打开三角后按 Esc：只收起三角微调，小地图仍保持打开', JSON.stringify({ before: nOpenLast.open, escN }));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
  } catch (e) { console.log('FATAL ' + String(e && e.stack || e)); fail++; }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();