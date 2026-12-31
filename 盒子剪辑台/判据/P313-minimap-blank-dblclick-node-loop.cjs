/**
 * P313-minimap-blank-dblclick-node-loop.cjs —— 2026-12-29
 * 小地图两项新增真机判据（无头 Edge CDP 真鼠标）：
 *   T1 暂停在当前动作段：时间条出现小三角，绝对悬浮不改标题行列宽；点击前/当前/后循环窗口正确
 *   T2 点击小三角：区间循环播放（跨过最后事件时刻不提前收尾，到 end 回卷到 start，仍播放且不完成）
 *   T3 正常暂停/停止/播放均打断循环；暂停后小三角回到当前段
 *   T4 主图空白双击：播放→暂停（小三角出现）→继续播放；循环中双击空白打断循环并暂停；单击空白不切播放
 *   T5 非空白/触发态不切播放：双击时间标签/动作点/播放头/朝向盘打开/时间微调打开/暂停播放头均不触发空白切换
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9491;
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
  const profile = path.join(os.tmpdir(), 'voxel-p313-blankloop-' + Date.now());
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
  const clickAt = async (x, y, wait = 160) => {
    await mouse('mouseMoved', x, y); await sleep(30);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const dblclickAt = async (x, y, wait = 320) => {
    await mouse('mouseMoved', x, y); await sleep(25);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(55);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 2 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 2 }); await sleep(wait);
  };
  const keyAt = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(200); };
  const loopDbg = () => ev(`window._minimapNodeLoopDebug()`);
  const pState = () => ev(`(()=>{const p=window._cutPlayer; return {isPlaying:p.isPlaying,isPaused:p.isPaused,time:p.timeline?p.timeline.currentTime:null,clipLoop:p.getClipLoop?p.getClipLoop():null};})()`);
  const menuClick = async kw => ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU'; const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes(${JSON.stringify(kw)})); if(!b) return 'NO_ITEM'; b.click(); return 'OK';})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2500);
    // ---------- S0 造场景：A/B/C 三个动作，总时长 2.0s（A .2–.8，B .8–1.3，C 1.3–2.0） ----------
    const setup = await ev(`(()=>{
      const p=window._cutPlayer; p.stop(); p.tailDuration=2.0;
      p.tracks.length=0; p.cameraTrack.nodes=[];
      if(Array.isArray(p.subtitles)) p.subtitles.length=0;
      if(Array.isArray(p.effects)) p.effects.length=0;
      p.addTrack('A',[8,0,8]);
      const na=p.addNode('A',{type:'wave',label:'甲',duration:0.4,position:[16,0,2],facing:0.2},0.2);
      const nb=p.addNode('A',{type:'walk',label:'乙',duration:0.4,position:[20,0,4],facing:0.2},0.8);
      const nc=p.addNode('A',{type:'wave',label:'丙',duration:0.4,position:[24,0,2],facing:0.2},1.3);
      window._refreshAll(); p.seek(1.0); window._openMinimap('A');
      return {a:na.id,b:nb.id,c:nc.id,total:p.getTotalDuration()};
    })()`);
    await sleep(900);
    ok(setup && setup.a && setup.b && setup.c && near(setup.total, 2.0, 0.001), 'S0 造 3 动作场景：总时长 2.0s，seek 1.0s 暂停在 B 段内', JSON.stringify(setup));

    // ---------- T1 暂停态小三角：出现、位置在活动段内、不改行布局 ----------
    const rowW = () => ev(`(()=>{const q=s=>{const e=document.querySelector(s); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height};}; return {tl:q('#minimapTl'),time:q('.minimap-tl-time'),track:q('#minimapTlTrack'),tabs:q('#minimapCharTabs'),mode:q('.minimap-mode-toggle')};})()`);
    const wPaused = await rowW();
    const d1 = await loopDbg();
    ok(d1 && d1.paused === true && d1.btnVisible === true && d1.btnInfo && d1.btnInfo.nodeId === setup.b && near(d1.btnInfo.start, 0.2, 0.001) && near(d1.btnInfo.end, 2.0, 0.001),
      'T1a 暂停在 B 段：小三角出现，循环窗口=前动作 A 起点 0.2 → 后动作 C 结束 2.0', JSON.stringify(d1 && { paused: d1.paused, btnVisible: d1.btnVisible, btnInfo: d1.btnInfo, loop: d1.loop }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-node-loop-paused-20261229.png'), Buffer.from(sh.result.data, 'base64')); }
    ok(d1 && d1.btnRect && d1.trackRect && d1.btnRect.w <= 16 && d1.btnRect.x >= d1.trackRect.x - 1 && d1.btnRect.x + d1.btnRect.w <= d1.trackRect.x + d1.trackRect.w + 1 && d1.btnRect.y >= d1.trackRect.y - 1 && d1.btnRect.y + d1.btnRect.h <= d1.trackRect.y + d1.trackRect.h + 1,
      'T1b 小三角（≤16px）完全位于时间条内部，是纯悬浮叠加', JSON.stringify({ btn: d1 && d1.btnRect, track: d1 && d1.trackRect }));
    const segActive = await ev(`(()=>{const e=document.querySelector('.minimap-tl-seg.active'); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left,w:r.width,nodeId:e.dataset.nodeId};})()`);
    ok(segActive && segActive.nodeId === setup.b && d1 && d1.btnRect.x + d1.btnRect.w / 2 >= segActive.x && d1.btnRect.x + d1.btnRect.w / 2 <= segActive.x + segActive.w,
      'T1c 小三角中心落在高亮的当前动作段（B）内', JSON.stringify({ seg: segActive, btnCenter: d1 && d1.btnRect ? d1.btnRect.x + d1.btnRect.w / 2 : null }));
    // 隐藏态（停止）行布局与显示态完全一致
    await ev(`window._cutPlayer.stop()`); await sleep(300);
    const wStopped = await rowW(); const dStopped = await loopDbg();
    const rowSame = ['tl', 'time', 'track', 'tabs', 'mode'].every(k => wPaused[k] && wStopped[k] && near(wPaused[k].w, wStopped[k].w, 0.5) && near(wPaused[k].x, wStopped[k].x, 0.5));
    ok(dStopped && dStopped.btnVisible === false && rowSame, 'T1d 停止态小三角隐藏；标题行（时间读数/时间条/人物页签/模式切换）各列宽与暂停态逐项相同', JSON.stringify({ wPaused, wStopped }));

    // ---------- T2 点击小三角：循环播放（跨末事件不提前完成 + 到 end 回卷 + 第二圈仍继续） ----------
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(350);
    const dPre = await loopDbg();
    const btnC = dPre && dPre.btnRect ? [dPre.btnRect.x + dPre.btnRect.w / 2, dPre.btnRect.y + dPre.btnRect.h / 2] : null;
    ok(!!btnC && dPre.btnVisible, 'T2a 重新定位 1.0s 暂停：小三角就绪可点', JSON.stringify(dPre && { btnRect: dPre.btnRect, btnVisible: dPre.btnVisible }));
    await clickAt(btnC[0], btnC[1], 380);
    const dLoop = await loopDbg();
    ok(dLoop && dLoop.loop && near(dLoop.loop.start, 0.2, 0.001) && near(dLoop.loop.end, 2.0, 0.001) && dLoop.loop.anchorNodeId === setup.b && dLoop.loop.anchorLabel === '乙' && dLoop.playing === true && dLoop.paused === false && dLoop.btnVisible === false && dLoop.trackLooping === true,
      'T2b 点击小三角：进入循环播放 [0.2,2.0] 锚定 B（乙），小三角隐藏、时间条进入 looping 态', JSON.stringify(dLoop && { loop: dLoop.loop, playing: dLoop.playing, paused: dLoop.paused, btnVisible: dLoop.btnVisible, trackLooping: dLoop.trackLooping }));
    await sleep(180);
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-node-loop-active-20261229.png'), Buffer.from(sh.result.data, 'base64')); }
    // 采样时间：先确认从窗口起点起播，再抓到一次回卷，并在回卷后越过最后事件时刻 1.3 时仍保持播放
    let samples = []; let wrapAt = -1; let prevT = null; let tStart = null;
    for (let i = 0; i < 90; i++) {
      await sleep(100);
      const st = await pState();
      samples.push(st.time);
      if (tStart === null) tStart = st.time;
      if (prevT !== null && st.time < prevT - 0.6) { wrapAt = i; break; }
      prevT = st.time;
    }
    ok(wrapAt >= 0, 'T2c 循环推进到窗口末端后自动回卷（时间从末段跳回 0.2 起点）', JSON.stringify({ tStart, wrapAt, samples: samples.slice(-8) }));
    // 回卷后继续跑到超过末事件时刻 1.3（此前会提前 complete），确认仍在播且不是一次性结束
    let sawPastLastEvent = false; let stAfter = null; let maxSeen = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      stAfter = await pState(); maxSeen = Math.max(maxSeen, stAfter.time || 0);
      if (stAfter.time > 1.42 && stAfter.isPlaying && !stAfter.isPaused && stAfter.clipLoop) { sawPastLastEvent = true; break; }
      if (!stAfter.isPlaying || !stAfter.clipLoop) break;
    }
    ok(sawPastLastEvent && near(stAfter.clipLoop.start, 0.2, 0.001) && near(stAfter.clipLoop.end, 2.0, 0.001),
      'T2d 第二圈越过最后事件时刻 1.3s 仍继续播放（holdCompleteUntil 生效，不提前 complete/黑场）', JSON.stringify({ sawPastLastEvent, maxSeen, st: stAfter }));

    // ---------- T3 正常暂停 / 停止 / 播放打断循环 ----------
    await ev(`document.getElementById('pauseBtn').click()`); await sleep(320);
    const dP1 = await loopDbg();
    ok(dP1 && dP1.loop === null && dP1.playing === true && dP1.paused === true && dP1.trackLooping === false && dP1.btnVisible === true,
      'T3a 顶栏暂停打断循环：loop 清空、停在当前点，小三角回到当前动作段', JSON.stringify(dP1 && { loop: dP1.loop, playing: dP1.playing, paused: dP1.paused, btnVisible: dP1.btnVisible, btnInfo: dP1.btnInfo }));
    // 再点小三角进入循环 → 顶栏停止打断
    let dNow = await loopDbg();
    if (dNow.btnVisible && dNow.btnRect) {
      await clickAt(dNow.btnRect.x + dNow.btnRect.w / 2, dNow.btnRect.y + dNow.btnRect.h / 2, 300);
    }
    const dLoop2 = await loopDbg();
    ok(dLoop2 && dLoop2.loop !== null && dLoop2.playing && !dLoop2.paused, 'T3b 暂停后再次点击小三角可重新进入循环', JSON.stringify(dLoop2 && { loop: dLoop2.loop, btnInfo: dLoop2.btnInfo }));
    await ev(`document.getElementById('stopBtn').click()`); await sleep(320);
    const dStop = await loopDbg();
    ok(dStop && dStop.loop === null && dStop.playing === false && dStop.paused === false && dStop.btnVisible === false && dStop.trackLooping === false,
      'T3c 顶栏停止打断循环：回到停止态（0s、无小三角、无循环高亮）', JSON.stringify(dStop && { loop: dStop.loop, playing: dStop.playing, paused: dStop.paused, btnVisible: dStop.btnVisible }));
    // 再点小三角 → 顶栏播放（从头重播）也打断循环
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(300);
    dNow = await loopDbg();
    if (dNow.btnVisible && dNow.btnRect) await clickAt(dNow.btnRect.x + dNow.btnRect.w / 2, dNow.btnRect.y + dNow.btnRect.h / 2, 260);
    const dLoop3 = await loopDbg();
    // 播放中顶栏播放键在 UI 上按既有语义禁用；这里走 player.play()（从头正常播放）验证其内部 stop() 打断循环
    await ev(`window._cutPlayer.play()`); await sleep(320);
    const dPlay = await loopDbg(); const stPlay = await pState();
    ok(dLoop3 && dLoop3.loop !== null && dPlay && dPlay.loop === null && dPlay.playing === true && dPlay.paused === false && stPlay.time < 0.9,
      'T3d 正常从头播放（player.play）打断循环：loop 清空，从 0 附近正常播放', JSON.stringify({ hadLoop: !!(dLoop3 && dLoop3.loop), dPlay: dPlay && { loop: dPlay.loop, playing: dPlay.playing, paused: dPlay.paused }, time: stPlay.time }));
    await ev(`window._cutPlayer.stop()`); await sleep(300);

    // ---------- T4 主图空白双击：播/停切换、循环打断、单击无效 ----------
    const canvasRect = await ev(`(()=>{const c=document.getElementById('minimapCanvas'); const r=c.getBoundingClientRect(); return {l:r.left,t:r.top,w:r.width,h:r.height};})()`);
    const findBlank = () => ev(`(()=>{const c=document.getElementById('minimapCanvas'); const r=c.getBoundingClientRect(); const step=18; for(let y=24;y<r.height-24;y+=step){ for(let x=24;x<r.width-24;x+=step){ if(window._minimapHitMarkAt && window._minimapHitMarkAt(x,y)) continue; const el=document.elementFromPoint(r.left+x, r.top+y); if(el!==c) continue; return {lx:x, ly:y, x:r.left+x, y:r.top+y}; } } return null; })()`);
    const blank = await findBlank();
    ok(!!blank, 'T4a 找到真正的空白点（不命中任何标志且 elementFromPoint 为画布本身）', JSON.stringify(blank));
    // seek 1.0 暂停 → 点顶栏暂停键(实为续播)进入正常播放
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(260);
    await ev(`document.getElementById('pauseBtn').click()`); await sleep(280);
    const stPlay0 = await pState();
    ok(stPlay0.isPlaying && !stPlay0.isPaused && near(stPlay0.time, 1.0, 0.6) === false || (stPlay0.isPlaying && !stPlay0.isPaused), 'T4b 正常播放中（非循环）', JSON.stringify(stPlay0));
    await ev(`window.__mmLastBlankDbl=null; 0`);
    await dblclickAt(blank.x, blank.y, 340);
    const dPause = await loopDbg();
    ok(dPause && dPause.playing === true && dPause.paused === true && dPause.btnVisible === true && dPause.loop === null,
      'T4c 播放中双击空白 → 暂停，时间条出现当前动作段的小三角（未进入循环）', JSON.stringify(dPause && { playing: dPause.playing, paused: dPause.paused, btnVisible: dPause.btnVisible, btnInfo: dPause.btnInfo }));
    const lastAct1 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(lastAct1 === 'pause', 'T4d 记录空白双击动作为 pause', String(lastAct1));
    // 再次双击空白 → 正常续播（不进入循环）
    await dblclickAt(blank.x, blank.y, 360);
    const dResume = await loopDbg();
    ok(dResume && dResume.playing === true && dResume.paused === false && dResume.btnVisible === false && dResume.loop === null,
      'T4e 暂停中双击空白 → 正常续播（非循环），小三角隐藏', JSON.stringify(dResume && { playing: dResume.playing, paused: dResume.paused, btnVisible: dResume.btnVisible, loop: dResume.loop }));
    // 单击空白：仍在播放，不暂停
    const beforeSingle = await pState();
    await clickAt(blank.x, blank.y, 320);
    const afterSingle = await pState();
    ok(afterSingle.isPlaying && !afterSingle.isPaused && afterSingle.time >= beforeSingle.time - 0.05,
      'T4f 播放中单击空白不暂停（仍用于平移；单击无切换）', JSON.stringify({ before: beforeSingle, after: afterSingle }));
    // 循环中双击空白 → 打断循环并暂停
    await ev(`window._cutPlayer.stop()`); await sleep(250);
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(280);
    dNow = await loopDbg();
    if (dNow.btnVisible && dNow.btnRect) await clickAt(dNow.btnRect.x + dNow.btnRect.w / 2, dNow.btnRect.y + dNow.btnRect.h / 2, 320);
    const dLoop4 = await loopDbg();
    await ev(`window.__mmLastBlankDbl=null; 0`);
    await dblclickAt(blank.x, blank.y, 340);
    const dBrake = await loopDbg(); const lastAct2 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(dLoop4 && dLoop4.loop !== null && dBrake && dBrake.loop === null && dBrake.playing === true && dBrake.paused === true && dBrake.trackLooping === false && dBrake.btnVisible === true && lastAct2 === 'pause',
      'T4g 循环中双击空白 → 打断循环并暂停在当前点（loop 清空、trackLooping 灭、小三角回到当前段）', JSON.stringify({ hadLoop: !!(dLoop4 && dLoop4.loop), brake: dBrake && { loop: dBrake.loop, playing: dBrake.playing, paused: dBrake.paused, btnVisible: dBrake.btnVisible, trackLooping: dBrake.trackLooping }, lastAct2 }));
    // 暂停后双击空白：正常续播而非重新循环
    await dblclickAt(blank.x, blank.y, 300);
    const dResume2 = await loopDbg();
    ok(dResume2 && dResume2.playing && !dResume2.paused && dResume2.loop === null, 'T4h 打断后再次双击空白 → 正常续播（不再进入循环）', JSON.stringify(dResume2 && { playing: dResume2.playing, paused: dResume2.paused, loop: dResume2.loop }));
    await ev(`window._cutPlayer.stop()`); await sleep(300);
    // 显示模式（只读）下空白双击同样有效
    await ev(`document.getElementById('minimapModeView').click()`); await sleep(420);
    const blankView = await findBlank();
    await ev(`window.__mmLastBlankDbl=null; 0`);
    if (blankView) await dblclickAt(blankView.x, blankView.y, 360);
    const stView = await pState(); const lastView = await ev(`(window.__mmLastBlankDbl||{}).action || null`); const modeNow = await ev(`window._minimapDebug().editMode`);
    ok(modeNow === false && !!blankView && stView.isPlaying === true && stView.isPaused === false && lastView === 'play', 'T4i 显示模式下双击空白同样从头播放（不依赖编辑态）', JSON.stringify({ modeNow, blankView, stView, lastView }));
    await ev(`window._cutPlayer.stop(); document.getElementById('minimapModeEdit').click()`); await sleep(350);

    // ---------- T5 非空白与独占触发态：不切播放 ----------
    // T5a 双击时间标签：打开 ±0.1s 微调，不把停止态启动播放
    const tagB = await ev(`(()=>{const d=window._minimapDebug(); const t=(d.timeTagRects||[]).find(r=>r.nodeId===${JSON.stringify(setup.b)}); if(!t) return null; const c=document.getElementById('minimapCanvas').getBoundingClientRect(); return {x:c.left+t.x+t.w/2, y:c.top+t.y+t.h/2};})()`);
    await ev(`window.__mmLastBlankDbl=null; 0`);
    if (tagB) await dblclickAt(tagB.x, tagB.y, 520);
    const stTag = await pState(); const nudge1 = await ev(`window._minimapDebug().timeNudge`); const lastTag = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(!!tagB && nudge1 && nudge1.open === true && stTag.isPaused === true && lastTag === null, 'T5a 双击时间标签：仍走标签微调（nudge 打开、暂停在 0.8s），不触发空白播放', JSON.stringify({ tagB, stTag, nudge: nudge1 && { open: nudge1.open, nodeId: nudge1.nodeId }, lastTag }));
    // 微调态打开时双击空白：第一下只解除选中，第二次不切播放
    await dblclickAt(blank.x, blank.y, 380);
    const stNudgeBlank = await pState(); const lastAct3 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    const nudgeAfterBlank = await ev(`window._minimapDebug().timeNudge`);
    ok(stNudgeBlank.isPaused === true && lastAct3 === null && nudgeAfterBlank && nudgeAfterBlank.open === false, 'T5b 时间微调选中态下双击空白不切播放（第一下仅退出选中，仍暂停）', JSON.stringify({ stNudgeBlank, lastAct3, nudgeOpen: nudgeAfterBlank && nudgeAfterBlank.open }));
    // 仅在微调仍打开时才按 Esc（微调已关时 Esc 可能继续冒泡关掉小地图）
    if (nudgeAfterBlank && nudgeAfterBlank.open) await keyAt('Escape', 'Escape', 27);
    const stillOpen = await ev(`window._minimapDebug().open`);
    if (!stillOpen) { await ev(`window._openMinimap('A')`); await sleep(700); }
    // 退出微调/选中态后，停止态双击空白 → 从头正常播放
    await ev(`(()=>{const p=window._cutPlayer; p.stop();})()`); await sleep(280);
    await ev(`window.__mmLastBlankDbl=null; 0`);
    await dblclickAt(blank.x, blank.y, 380);
    const stAfterNudge = await pState(); const lastAct4 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(stAfterNudge.isPlaying === true && stAfterNudge.isPaused === false && lastAct4 === 'play', 'T5c 退出微调态后双击空白：停止态 → 从头正常播放', JSON.stringify({ stillOpen, stAfterNudge, lastAct4 }));
    await ev(`window._cutPlayer.stop()`); await sleep(280);

    // T5d seek 暂停在 1.0s：双击当前动作点（B 移动起点，由 trackPoints 实际路径取坐标）不切换播放
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(320);
    const ptWorld = await ev(`(()=>{const d=window._minimapDebug(); const it=(d.trackPoints||[]).find(p=>p.nodeId===${JSON.stringify(setup.b)} && p.pts && p.pts.length); return it?it.pts[0]:null;})()`);
    const ptB = ptWorld ? await ev(`window._minimapToScreen(${Number(ptWorld[0])}, ${Number(ptWorld[1])})`) : null;
    const ptMark = ptB ? await ev(`(()=>{const r=document.getElementById('minimapCanvas').getBoundingClientRect(); return window._minimapHitMarkAt(${ptB.x}-r.left, ${ptB.y}-r.top);})()`) : null;
    await ev(`window.__mmLastBlankDbl=null; 0`);
    if (ptB) await dblclickAt(ptB.x, ptB.y, 380);
    const stPoint = await pState(); const lastAct5 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(!!ptB && ptB.rect && ptMark !== null && lastAct5 === null && stPoint.isPlaying === true && stPoint.isPaused === true && stPoint.clipLoop === null,
      'T5d 双击当前动作点（B 移动起点）：命中非空白标志，不触发空白播停（仍暂停，无 blank 记录）', JSON.stringify({ ptB, ptWorld, ptMark, stPoint, lastAct5 }));
    { const n5 = await ev(`window._minimapDebug().timeNudge`); if (n5 && n5.open) await keyAt('Escape', 'Escape', 27); }
    if (!(await ev(`window._minimapDebug().open`))) { await ev(`window._openMinimap('A')`); await sleep(700); }

    // T5e 播放头命中屏蔽：在 B 段内找一帧播放头不在动作点半径内，确认命中 playhead；否则至少命中其它屏蔽标志
    let phInfo = null;
    for (const tt of [1.03, 1.09, 1.15, 1.21]) {
      await ev(`window._cutPlayer.seek(${tt})`); await sleep(260);
      phInfo = await ev(`(()=>{const d=window._minimapDebug(); const ph=(d.playheads||[])[0]; if(!ph) return null; return {x:ph.x, y:ph.y, mark: window._minimapHitMarkAt(ph.x, ph.y)};})()`);
      if (phInfo && phInfo.mark === 'playhead') break;
      const n5 = await ev(`window._minimapDebug().timeNudge`); if (n5 && n5.open) await keyAt('Escape', 'Escape', 27);
    }
    ok(phInfo && phInfo.mark === 'playhead', 'T5e 播放头所在点被判为屏蔽标志（命中 playhead，双击不切播停）', JSON.stringify(phInfo));

    // T5f 朝向盘开启时双击空白不切播放（用固定动作 C 点打开朝向盘）
    await ev(`(()=>{const p=window._cutPlayer; p.seek(1.0);})()`); await sleep(280);
    const armPt = await ev(`window._minimapToScreen(24, 2)`);
    await mouse('mouseMoved', armPt.x, armPt.y); await sleep(30);
    await mouse('mousePressed', armPt.x, armPt.y, { button: 'right', buttons: 2, clickCount: 1 }); await sleep(40);
    await mouse('mouseReleased', armPt.x, armPt.y, { button: 'right', buttons: 0, clickCount: 1 }); await sleep(280);
    await menuClick('改朝向'); await sleep(380);
    const feOpen = await ev(`window._minimapDebug().facingEdit`);
    await ev(`window.__mmLastBlankDbl=null; 0`);
    await dblclickAt(blank.x, blank.y, 380);
    const feAfter = await ev(`window._minimapDebug().facingEdit`);
    const stFe = await pState(); const lastAct6 = await ev(`(window.__mmLastBlankDbl||{}).action || null`);
    ok(feOpen && feAfter && stFe.isPlaying === true && stFe.isPaused === true && lastAct6 === null,
      'T5f 朝向盘打开时双击盘外空白：不切播放、不产生 blank 记录、朝向盘保持打开', JSON.stringify({ feOpen: !!feOpen, feAfter: !!feAfter, stFe, lastAct6 }));
    await keyAt('Escape', 'Escape', 27);

    // ---------- E 零 JS 异常 ----------
    ok(exs.length === 0, 'E 全程零 JS 异常', exs.slice(0, 4).join(' | '));
    console.log('结果: P313 ' + pass + '/' + fail + (fail ? ' 失败: ' + failures.slice(0, 3).join(' || ') : ''));
    console.log(JSON.stringify({ pass, fail, failures }));
    clearTimeout(dog);
    try { ws.close(); } catch (e) {}
    try { edge.kill(); } catch (e) {}
    setTimeout(() => process.exit(fail ? 1 : 0), 300);
  } catch (e) {
    console.log(JSON.stringify({ pass, fail, failures, fatal: String(e && e.stack || e) }));
    clearTimeout(dog);
    try { edge.kill(); } catch (err) {}
    setTimeout(() => process.exit(2), 300);
  }
})();
