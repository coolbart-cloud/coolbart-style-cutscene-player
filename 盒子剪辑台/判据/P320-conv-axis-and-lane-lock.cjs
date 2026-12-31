/**
 * P320-conv-axis-and-lane-lock.cjs —— 2026-12-30
 * 覆盖两项已确认的汇流编辑交互改造（真实浏览器 CDP）：
 *   L1–L7 主时间线 F1–F4 机位轨默认“拖动锁定”：表头四个色块默认实心未勾选=锁拖动（斜纹+锁标识）；
 *          锁定态拖机位块无效；点击机位块直接打开小地图→汇流四机位编辑；点击色块变空心✓解锁后恢复原拖动；
 *   A1–A9 小地图汇流四机位：窗口只取汇流组起止；F2/F3 等内部切点只重新分配不改总长；F1 最早贴齐窗口起点；
 *          仅 F4 尾部改总长（内部切点不动）；下方刻度尺左右拖动整段平移（起止同移/长度不变/四行相对位置不变/
 *          绝对刻度滚动）；标题栏时间条仍只做窗口内 seek；双击空心段补台词编辑框仍为悬浮放大态。
 *
 * 用法：node 判据/P320-conv-axis-and-lane-lock.cjs
 *       （默认连 http://localhost:5010/cut-player.html；可用 CUT_PLAYER_URL 指向独立测试端口）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9496;
const URL = process.env.CUT_PLAYER_URL || 'http://localhost:5010/cut-player.html';
const SHOT_DIR = process.env.P320_SHOT_DIR || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); } };
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p320-axis-lock-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,1400', URL], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(250);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE（5010 未启动？）' })); edge.kill(); process.exit(3); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = []; const dialogs = [];
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++mid; const timer = setTimeout(() => { pend.delete(i); rej(new Error('CDP timeout: ' + method)); }, 25000);
    pend.set(i, m => { clearTimeout(timer); res(m); }); ws.send(JSON.stringify({ id: i, method, params }));
  });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); }
  };
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text }; return r.result && r.result.result ? r.result.result.value : undefined; };
  const mouse = (type, x, y, button = 'left', buttons = 0, clickCount = 1) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount });
  const clickAt = async (x, y) => { await mouse('mouseMoved', x, y, 'none', 0); await mouse('mousePressed', x, y, 'left', 1, 1); await sleep(40); await mouse('mouseReleased', x, y, 'left', 0, 1); await sleep(220); };
  const drag = async (x1, y1, x2, y2, steps = 8) => {
    await mouse('mouseMoved', x1, y1, 'none', 0);
    await mouse('mousePressed', x1, y1, 'left', 1, 1);
    for (let i = 1; i <= steps; i++) { const x = x1 + (x2 - x1) * i / steps, y = y1 + (y2 - y1) * i / steps; await mouse('mouseMoved', x, y, 'left', 1, 1); await sleep(35); }
    await sleep(100);
    await mouse('mouseReleased', x2, y2, 'left', 0, 1);
    await sleep(420);
  };
  const shot = async name => {
    if (!SHOT_DIR) return;
    try { fs.mkdirSync(SHOT_DIR, { recursive: true }); const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(sh.result.data, 'base64')); } catch (e) {}
  };
  const scrollRect = async sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height,cx:r.left+r.width/2,cy:r.top+r.height/2};})()`);
  const rectOf = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height,cx:r.left+r.width/2,cy:r.top+r.height/2};})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1400, deviceScaleFactor: 1, mobile: false }); await sleep(2800);
    // ===== 场景：A/B 双人 0.5s 起 3s 重叠 talk，扫描生成汇流组 + F1–F4 =====
    const setup = await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.tailDuration=null; p.tracks.length=0; p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles))p.subtitles.length=0; if(Array.isArray(p.effects))p.effects.length=0; p.addTrack('A',[8,0,6]); p.addTrack('B',[12,0,6]); const a=p.addNode('A',{type:'talk',duration:3.0,position:[8,0,6],facing:1.57,label:'对话A'},0.5); const b=p.addNode('B',{type:'talk',duration:3.0,position:[12,0,6],facing:-1.57,label:'对话B'},0.5); window.__a=a.id; window.__b=b.id; window._refreshAll(); return {a:a.id,b:b.id};})()`);
    await sleep(450);
    await ev(`window._selectNode(window.__a,'A'); true`); await sleep(350);
    await ev(`document.getElementById('scanConvergeBtn').click()`); await sleep(350);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/两人同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>x.textContent.includes('生成')); if(b)b.click(); return !!b;})()`);
    await sleep(750);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/两人同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>/关闭|取消|完成|确定/.test(x.textContent)); if(b)b.click(); return true;})()`);
    await sleep(550);

    // ===== L 主时间线 F1–F4 机位轨：默认锁拖动；色块空心✓解锁；锁态点机位块进小地图汇流编辑 =====
    const lanes0 = await ev(`(()=>[...document.querySelectorAll('.tl-cam-track')].filter(r=>['1','2','3','4'].includes(r.dataset.lane)).map(r=>({lane:r.dataset.lane,locked:r.classList.contains('lane-locked'),swatch:r.querySelector('.swatch.cam-lock')?.dataset.lock,ck:r.querySelector('.swatch.cam-lock .ck')?.textContent,bg:r.querySelector('.swatch.cam-lock')?.style.background})))()`);
    ok(lanes0.length === 4 && lanes0.every(x => x.locked && x.swatch === '1' && x.ck === '' && /^rgb\(/.test(x.bg || '')),
      'L1 F1–F4 四轨默认拖动锁定：色块实心未勾选（data-lock=1、无✓、实色背景）、轨道带 lane-locked', JSON.stringify(lanes0));
    const lane1 = await ev(`(()=>{const p=window._cutPlayer; const cams=(p.cameraTrack.nodes||[]).filter(n=>n.lane===1&&n.copyOf).sort((a,b)=>a.time-b.time); const cam=cams[0]; if(!cam)return null; const row=document.querySelector('.tl-cam-track[data-lane="1"]'); const el=row&&row.querySelector('.tl-node[data-node-id="'+cam.id+'"]'); if(!el)return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {id:cam.id,time:cam.time,x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await sleep(120);
    await shot('p320-01-lane-locked.png');
    const tLock0 = await ev(`window._cutPlayer.findNode(${JSON.stringify(lane1.id)}).time`);
    await drag(lane1.x, lane1.y, lane1.x + 28, lane1.y, 5);
    const tLock1 = await ev(`window._cutPlayer.findNode(${JSON.stringify(lane1.id)}).time`);
    ok(lane1 && tLock1 === tLock0, 'L2 锁定态按住机位块拖动 28px 不改变时间（拖动被锁）', JSON.stringify({ before: tLock0, after: tLock1 }));
    await clickAt(lane1.x, lane1.y); await sleep(900);
    const openState = await ev(`(()=>({map:document.getElementById('minimapOverlay').classList.contains('open'),conv:!document.getElementById('mmConvOverlay').hidden,state:!!(window._mmConvState&&window._mmConvState().open),range:window._mmConvState&&window._mmConvState().range}))()`);
    ok(openState.map && openState.conv && openState.state && openState.range && near(openState.range.start, 0.5, 0.05) && near(openState.range.end, 3.5, 0.05),
      'L3 锁定态点击时间线机位块：直接跳到小地图并打开汇流四机位编辑（范围 0.5–3.5s）', JSON.stringify(openState));
    await shot('p320-02-conv-overlay-initial.png');
    await ev(`(()=>{try{window._mmCloseConv(true)}catch(e){} const c=document.getElementById('minimapClose'); if(c)c.click(); return true;})()`); await sleep(350);

    const sw1 = await scrollRect('.tl-cam-track[data-lane="1"] .swatch.cam-lock'); await sleep(100);
    await clickAt(sw1.cx, sw1.cy); await sleep(350);
    const unlocked = await ev(`(()=>{const r=document.querySelector('.tl-cam-track[data-lane="1"]'); const s=r.querySelector('.swatch.cam-lock'); const ck=s.querySelector('.ck'); return {locked:r.classList.contains('lane-locked'),lock:s.dataset.lock,ck:ck?ck.textContent:'',bg:s.style.background,ckColor:ck?getComputedStyle(ck).color:'',ckDisplay:ck?getComputedStyle(ck).display:''};})()`);
    ok(unlocked.locked === false && unlocked.lock === '0' && unlocked.ck === '✓' && unlocked.bg === 'rgb(10, 15, 26)' && unlocked.ckDisplay !== 'none',
      'L4 点击 F1 表头色块：变为空心✓解锁态（深底空心彩边+✓、轨道去掉 lane-locked）', JSON.stringify(unlocked));
    await shot('p320-03-lane-unlocked.png');
    const lane1b = await scrollRect(`.tl-cam-track[data-lane="1"] .tl-node[data-node-id="${lane1.id}"]`); await sleep(100);
    await drag(lane1b.cx, lane1b.cy, lane1b.cx + 34, lane1b.cy, 6);
    const tUnlocked = await ev(`window._cutPlayer.findNode(${JSON.stringify(lane1.id)}).time`);
    ok(tUnlocked > tLock0 + 0.03, 'L5 勾选解锁后拖动 F1 机位块恢复原拖动逻辑（时间前移）', JSON.stringify({ before: tLock0, after: tUnlocked }));
    const sw1b = await scrollRect('.tl-cam-track[data-lane="1"] .swatch.cam-lock'); await sleep(80);
    await clickAt(sw1b.cx, sw1b.cy); await sleep(250);
    const relocked = await ev(`(()=>{const r=document.querySelector('.tl-cam-track[data-lane="1"]'); const s=r.querySelector('.swatch.cam-lock'); return {locked:r.classList.contains('lane-locked'),lock:s.dataset.lock,ck:s.querySelector('.ck')?.textContent,bg:s.style.background};})()`);
    ok(relocked.locked === true && relocked.lock === '1' && relocked.ck === '', 'L6 再次点击色块恢复实心锁拖动态（空心✓消失）', JSON.stringify(relocked));

    // ===== A 小地图汇流四机位：范围/切点/尾长/刻度尺平移/标题seek/双击补台词 =====
    await ev(`(()=>{window._openMinimap(window.__a,'A'); const be=document.getElementById('minimapModeEdit'); if(be&&!be.classList.contains('active'))be.click(); window._mmOpenConvergeByNode(window.__a); return true;})()`); await sleep(900);
    const snap = async () => ev(`(()=>{const s=window._mmConvState(); const ruler=document.getElementById('mmConvAxisRuler'); const bar=document.querySelector('.mm-conv-strip-row[data-lane="1"] .mm-conv-strip-bar'); const br=bar?bar.getBoundingClientRect():null; const ticks=ruler?[...ruler.querySelectorAll('span')].map(x=>x.textContent):[]; const g=(window._cutPlayer.cameraTrack.nodes||[]).find(n=>n.type==='group'||n.type==='converge'); return {range:s.range,clipStart:s.clipStart,clipEnd:s.clipEnd,tlCur:document.getElementById('minimapTlCur')?.textContent,tlTotal:document.getElementById('minimapTlTotal')?.textContent,ticks,segments:s.segments,lanes:s.lanes.map(l=>({lane:l.lane,time:l.time,duration:(l.nodeId&&window._cutPlayer.findNode(l.nodeId))?window._cutPlayer.findNode(l.nodeId).duration:null,nodeId:l.nodeId})),groupEnd:g?(g.time+g.duration):null,pending:s.pendingCount,barW:br?br.width:0};})()`);
    const s0 = await snap();
    const relSegs = st => st.segments.map(s => ({ lane: s.lane, a: +((s.a - st.range.start) / Math.max(0.001, st.range.end - st.range.start)).toFixed(3), b: +((s.b - st.range.start) / Math.max(0.001, st.range.end - st.range.start)).toFixed(3) }));
    const laneUnionEnd = st => Math.max(st.groupEnd || 0, ...st.lanes.filter(l => Number.isFinite(l.time) && Number.isFinite(l.duration)).map(l => l.time + l.duration));
    const expEnd0 = laneUnionEnd(s0);
    ok(near(s0.range.start, 0.5, 0.03) && near(s0.range.end, expEnd0, 0.03) && near(s0.clipStart, s0.range.start, 0.001) && near(s0.clipEnd, s0.range.end, 0.001),
      'A1 汇流窗口=组窗口与F1–F4实际占用并集 0.5–'+s0.range.end.toFixed(2)+'s（含解锁后提前的F1尾点，不裁出窗口）', JSON.stringify({ range: s0.range, clip: [s0.clipStart, s0.clipEnd], groupEnd: s0.groupEnd, lanes: s0.lanes.map(l => [l.time, l.duration]) }));
    const expTicks0 = [0, 0.25, 0.5, 0.75, 1].map(f => (s0.range.start + f * (s0.range.end - s0.range.start)).toFixed(1) + 's').join(',');
    ok(s0.tlCur === '0.50' && s0.tlTotal === s0.range.end.toFixed(2) && s0.ticks.join(',') === expTicks0,
      'A2 汇流读数与下方刻度尺显示绝对秒数 0.50/'+s0.range.end.toFixed(2)+'s、五刻度按窗口均分', JSON.stringify({ cur: s0.tlCur, total: s0.tlTotal, ticks: s0.ticks, expTicks0 }));
    const pxs = s0.barW / (s0.range.end - s0.range.start);
    const cell2 = await rectOf('.mm-conv-cell[data-lane="2"]');
    const c2b = s0.lanes.find(l => l.lane === 2).time;
    await drag(cell2.cx, cell2.cy, cell2.cx + Math.round(pxs * 0.2), cell2.cy, 8);
    const s1 = await snap();
    const expEnd1 = laneUnionEnd(s1);
    ok(near(s1.lanes.find(l => l.lane === 2).time, c2b + 0.2, 0.05) && near(s1.range.start, s0.range.start, 0.001) && near(s1.range.end, expEnd1, 0.03),
      'A3 拖 F2 画面 +0.2s：F2 切点后移、起点不变，窗口尾点随各机位实际尾点并集更新', JSON.stringify({ before: c2b, after: s1.lanes.find(l => l.lane === 2).time, range: s1.range, expEnd1 }));
    const cell1 = await rectOf('.mm-conv-cell[data-lane="1"]');
    await drag(cell1.cx, cell1.cy, cell1.cx - Math.round(pxs * 3), cell1.cy, 8);
    const s2 = await snap();
    ok(near(s2.lanes.find(l => l.lane === 1).time, s0.range.start, 0.04) && near(s2.range.start, s0.range.start, 0.001),
      'A4 F1 切点向左拖到底：最早贴齐窗口起点 0.5s、不能早于起点', JSON.stringify({ f1: s2.lanes.find(l => l.lane === 1).time, start: s2.range.start }));
    const tail = await rectOf('#mmConvTailHandle');
    const beforeTail = await snap();
    await drag(tail.cx, tail.cy, tail.cx + Math.round(pxs * 0.4), tail.cy, 10);
    const s3 = await snap();
    const timesStable = [2, 3, 4].every(ln => near(s3.lanes.find(l => l.lane === ln).time, beforeTail.lanes.find(l => l.lane === ln).time, 0.02));
    ok(!!tail && near(s3.range.start, beforeTail.range.start, 0.001) && near(s3.range.end, beforeTail.range.end + 0.4, 0.06) && timesStable && near(s3.segments.find(g => g.lane === 4).b, s3.range.end, 0.03),
      'A5 拖 F4 尾部 +0.4s：总长 3.5→3.9s、F2/F3/F4 内部切点不动、仅 F4 段尾同步延长', JSON.stringify({ range: s3.range, beforeTimes: beforeTail.lanes.map(l => l.time), afterTimes: s3.lanes.map(l => l.time), seg4: s3.segments.find(g => g.lane === 4) }));
    ok(s3.pending > beforeTail.pending, 'A6 F4 尾拖松手折进暂存（汇流组+四机位时长），待部署计数上升', JSON.stringify({ before: beforeTail.pending, after: s3.pending }));
    const ruler = await rectOf('#mmConvAxisRuler');
    const beforePan = await snap();
    await drag(ruler.cx, ruler.cy, ruler.cx + Math.round(pxs * 0.6), ruler.cy, 10);
    const s4 = await snap();
    const dStart = +(s4.range.start - beforePan.range.start).toFixed(2), dEnd = +(s4.range.end - beforePan.range.end).toFixed(2);
    const spanSame = near(s4.range.end - s4.range.start, beforePan.range.end - beforePan.range.start, 0.01);
    const allShift = beforePan.lanes.every((l, i) => near(s4.lanes[i].time - l.time, dStart, 0.02));
    const relSame = JSON.stringify(relSegs(s4)) === JSON.stringify(relSegs(beforePan));
    const shiftList = beforePan.lanes.map((l, i) => ({ lane: l.lane, before: l.time, after: s4.lanes[i] && s4.lanes[i].time, delta: s4.lanes[i] ? +(s4.lanes[i].time - l.time).toFixed(3) : null }));
    ok(!!ruler && dStart > 0.4 && near(dStart, dEnd, 0.01) && spanSame && allShift && relSame && s4.ticks[0] !== beforePan.ticks[0] && s4.ticks[4] !== beforePan.ticks[4],
      'A7 拖下方刻度尺右移：起止同移/长度不变、四行相对位置不变（四格画面不变）、绝对刻度与读数滚动',
      JSON.stringify({ before: { range: beforePan.range, ticks: beforePan.ticks }, after: { range: s4.range, ticks: s4.ticks }, dStart, dEnd, spanSame, allShift, relSame, shiftList }));
    await ev(`(()=>{const s=window._mmConvState(); return true})()`);
    await shot('p320-04-after-tail-pan.png');
    const tl = await rectOf('#minimapTlTrack');
    const beforeSeek = await snap();
    await drag(tl.x + tl.w * 0.25, tl.cy, tl.x + tl.w * 0.60, tl.cy, 6);
    await sleep(250);
    const afterSeek = await ev(`(()=>{const s=window._mmConvState(); return {range:s.range,currentTime:s.currentTime,activeLane:s.activeLane};})()`);
    ok(near(afterSeek.currentTime, beforeSeek.range.start + 0.60 * (beforeSeek.range.end - beforeSeek.range.start), 0.12) &&
       near(afterSeek.range.start, beforeSeek.range.start, 0.001) && near(afterSeek.range.end, beforeSeek.range.end, 0.001),
      'A8 标题栏时间条仍只在窗口内定位播放头（拖到 60% ≈3.24s），不改窗口范围', JSON.stringify({ before: beforeSeek.range, after: afterSeek.range, currentTime: afterSeek.currentTime, activeLane: afterSeek.activeLane }));
    const dbl = await ev(`(()=>{const bar=document.querySelector('.mm-conv-strip-row[data-lane="1"] .mm-conv-strip-bar'); const r=bar.getBoundingClientRect(); const x=r.left+r.width*0.25, y=r.top+r.height/2; const e1=document.elementFromPoint(x,y); const mkD=()=>new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y}); const ev1=mkD(), ev2=mkD(); const mkU=()=>new PointerEvent('pointerup',{bubbles:true,button:0,clientX:x,clientY:y}); e1.dispatchEvent(ev1); window.dispatchEvent(mkU()); const e2=document.elementFromPoint(x,y); e2.dispatchEvent(ev2); window.dispatchEvent(mkU()); const ed=document.querySelector('.mm-conv-cue-editor'); const br=ed?ed.getBoundingClientRect():null; return {exists:!!ed,w:br?br.width:0,h:br?br.height:0,tsGap:ev2.timeStamp-ev1.timeStamp};})()`);
    ok(dbl.exists && dbl.w >= 440 && dbl.h >= 30 && dbl.tsGap < 450, 'A9 条带双击空心段补台词仍可用：悬浮编辑框 ≥440×30px，不被切点拖动/刻度尺平移吞掉', JSON.stringify(dbl));
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(250);
    ok(exs.length === 0 && dialogs.length === 0, 'E 全程零 JS 异常、零弹窗', JSON.stringify({ exs: exs.slice(0, 2), dialogs }));
  } catch (e) {
    fail++; failures.push('EXCEPTION: ' + (e && e.stack || e)); console.log('✗ EXCEPTION: ' + (e && e.stack || e));
  } finally {
    clearTimeout(dog);
    console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
    try { ws.close(); } catch (e) {}
    try { edge.kill(); } catch (e) {}
    if (failures.length) console.log('失败项:\n - ' + failures.join('\n - '));
    process.exit(fail ? 1 : 0);
  }
})();