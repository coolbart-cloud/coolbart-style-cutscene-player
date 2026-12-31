/**
 * P304-minimap-timetag-conv4.cjs —— 2026-12-29
 * 覆盖小地图时间标签两类后续动作（2026-12-29 第二轮按用户口径升级）：
 *   N* 非汇流动作：单击标签只跳到该时刻；双击标签 → 标签左右出现 ◀/▶ 三角，步进 ±0.1s；
 *      点一下直接写 raw time（等同时间线拖动，走撤销栈，不写 pending、不需部署），duration 不动；
 *      同站位非当前动作时间标签仍可见（标签入口不丢）。
 *   C* 汇流动作：点时间标签 → 打开完全遮挡小地图方形主区的 F1~F4 四机位页；四窗共享同一时间线，
 *      当前实际在播的机位彩色高亮、其余灰白；拖动/播放/暂停/窗口外行为与返回小地图正确。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9474;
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
  const profile = path.join(os.tmpdir(), 'voxel-p304-conv4-' + Date.now());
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
  const clickAt = async (x, y, wait = 260) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }); await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await sleep(40);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const dblclickAt = async (x, y, wait = 320) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }); await sleep(25);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); await sleep(55);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 }); await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 }); await sleep(wait);
  };
  const keyAt = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(280); };
  const rectClick = async sel => { const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height};})()`); if (!r) return null; await clickAt(r.x, r.y); return r; };
  // 【2026-12-30】底部播放横条已移除：汇流遮挡页的时间定位改用标题栏小地图时间条（窗口作用域 0~1）。
  const convSeekRatio = async ratio => ev(`(()=>{const tr=document.getElementById('minimapTlTrack'); if(!tr) return false; const r=tr.getBoundingClientRect(); const x=r.left+r.width*${ratio}, y=r.top+r.height/2; tr.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:91})); window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:91})); window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:91})); return true;})()`);
  const tagOfNode = nodeId => ev(`(()=>{const d=window._minimapDebug(); const r=(d.timeTagRects||[]).find(q=>q.nodeId===${JSON.stringify(nodeId)}); if(!r) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); return {x:rc.left+r.x+r.w/2,y:rc.top+r.y+r.h/2,w:r.w,h:r.h,time:r.time,text:r.text,nodeId:r.nodeId};})()`);
  const convState = () => ev(`window._mmConvState()`);
  const nudgeState = () => ev(`window._mmTimeNudgeState()`);
  const cellStats = () => ev(`(()=>{const out=[]; document.querySelectorAll('.mm-conv-cell').forEach(c=>{const cv=c.querySelector('canvas'); const g=cv.getContext('2d'); let non=0,sum=0,sq=0,n=0; try{const d=g.getImageData(0,0,cv.width,cv.height).data; for(let i=0;i<d.length;i+=16){const lum=0.3*d[i]+0.59*d[i+1]+0.11*d[i+2]; sum+=lum; sq+=lum*lum; n++; if(lum>25)non++;}}catch(e){} out.push({lane:+c.dataset.lane,cls:c.className,filter:getComputedStyle(cv).filter,opacity:+getComputedStyle(cv).opacity,w:cv.width,h:cv.height,nonPct:n?Math.round(non/n*100):null,std:n?Math.round(Math.sqrt(Math.max(0,sq/n-(sum/n)*(sum/n)))):null,emptyShown:(()=>{const e=c.querySelector('.mm-conv-empty'); return !!e && !e.hidden;})()});}); return out;})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 280000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2400);
    const setup = await ev(`(()=>{
      const p = window._cutPlayer; p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [8,0,6]); p.addTrack('B', [12,0,6]);
      const aIntro = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:0.2, label:'挥手引入' }, 0.5);
      const aTalk = p.addNode('A', { type:'talk', duration:2.0, position:[8,0,6], facing:1.57, label:'对话A' }, 4.0);
      const bTalk = p.addNode('B', { type:'talk', duration:2.0, position:[12,0,6], facing:-1.57, label:'对话B' }, 6.0);
      const C = p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:4.0 }, 4.0);
      const lanes = [];
      for (const [src, lane] of [[aTalk,1],[bTalk,2],[aTalk,3],[bTalk,4]]) {
        const r = p.createCopy(src.id, lane); if (!r.ok) { lanes.push({lane, err:r.reason}); continue; }
        p.setCameraParam(r.node.id, 'shotType', 'MEDIUM'); p.setCameraParam(r.node.id, 'distance', 6 + lane);
        r.node.time = 4.0 + (lane - 1) * 1.0;
        lanes.push({ lane, id: r.node.id, copyOf: src.id, time: r.node.time, shot: r.node.shotType, dist: r.node.distance });
      }
      p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
      window._refreshAll(); p.seek(0.5); window._openMinimap(aIntro.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { aIntro:aIntro.id, aTalk:aTalk.id, bTalk:bTalk.id, C:C.id, lanes,
        introConv:p.isConvergeAction('A', aIntro), talkConv:p.isConvergeAction('A', aTalk), bConv:p.isConvergeAction('B', bTalk) };
    })()`);
    await sleep(1250);
    ok(setup && setup.aIntro && setup.lanes && setup.lanes.length === 4 && setup.introConv === false && setup.talkConv === true && setup.bConv === true,
      'S0 造场景：非汇流 A 挥手@0.5 与汇流 A 对话@4.0 同站位；B 对话@6.0；F1~F4 副本切入 4.0/5.0/6.0/7.0',
      JSON.stringify(setup));
    ok(await ev(`window._isMinimapOpen()`), 'S0b 小地图已打开（编辑态）');

    // ===== N1 同站位标签可见性（标签入口不因胸像重叠被吞） =====
    const nOpen0 = await nudgeState();
    const tagIntro0 = await tagOfNode(setup.aIntro);
    const tagTalk0 = await tagOfNode(setup.aTalk);
    ok(!!tagIntro0 && !!tagTalk0 && tagIntro0.time === 0.5 && tagTalk0.time === 4.0,
      'N1 同站位两个动作的时间标签均有命中盒（≥2 标签；汇流对话可点）',
      JSON.stringify({ intro: tagIntro0, talk: tagTalk0 }));

    // ===== N2 非汇流时间标签：单击只跳转；双击 → 标签左右出现 ◀/▶ 三角 =====
    await clickAt(tagIntro0.x, tagIntro0.y);
    await sleep(220);
    const nSingle = await nudgeState();
    const tSingle = await ev(`window._cutPlayer.timeline.currentTime`);
    ok(nSingle.open === false && near(tSingle, 0.5, 0.06),
      'N2a 单击非汇流时间标签：只跳到 0.5s，不弹微调控件（双击才进入三角微调）', JSON.stringify({ nSingle, tSingle }));

    const tagIntroD = await tagOfNode(setup.aIntro);
    await dblclickAt(tagIntroD.x, tagIntroD.y);
    await sleep(280);
    const n1 = await nudgeState();
    const tAfterTag = await ev(`window._cutPlayer.timeline.currentTime`);
    const triGeom = await ev(`(()=>{const tag=(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId==='${setup.aIntro}'); const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); const m=document.getElementById('mmTnMinus').getBoundingClientRect(); const p=document.getElementById('mmTnPlus').getBoundingClientRect(); const w=document.getElementById('mmTimeNudge').getBoundingClientRect(); return {tag:{left:rc.left+tag.x,right:rc.left+tag.x+tag.w,top:rc.top+tag.y,bottom:rc.top+tag.y+tag.h},minus:{left:m.left,right:m.right,top:m.top,bottom:m.bottom,w:m.width,h:m.height,text:document.getElementById('mmTnMinus').textContent},plus:{left:p.left,right:p.right,top:p.top,bottom:p.bottom,w:p.width,h:p.height,text:document.getElementById('mmTnPlus').textContent},wrap:{left:w.left,right:w.right,top:w.top,bottom:w.bottom,hidden:document.getElementById('mmTimeNudge').hidden},wrapBox:(()=>{const r=document.getElementById('minimapCanvasWrap').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};})()};})()`);
    ok(n1 && n1.open === true && n1.nodeId === setup.aIntro && near(tAfterTag, 0.5, 0.06) && near(n1.time, 0.5, 0.03) && near(n1.duration, 1.0, 0.03),
      'N2b 双击非汇流时间标签：跳到 0.5s 并在标签两侧打开微调（当前起点 0.5s、时长 1.0s）', JSON.stringify({ n1, tAfterTag }));
    ok(n1 && n1.step === 0.1 && n1.direct === true &&
       triGeom && triGeom.minus.text === '◀' && triGeom.plus.text === '▶' &&
       triGeom.minus.right <= triGeom.tag.left + 13 && triGeom.plus.left >= triGeom.tag.right - 13 &&
       Math.abs((triGeom.minus.top + triGeom.minus.bottom) / 2 - (triGeom.plus.top + triGeom.plus.bottom) / 2) <= 2 &&
       triGeom.minus.left >= triGeom.wrapBox.left - 1 && triGeom.plus.right <= triGeom.wrapBox.right + 1,
      'N2c 控件是标签左右两个三角（◀ 在左、▶ 在右、垂直居中、不越地图容器），步进 0.1s 且直写',
      JSON.stringify({ step: n1 && n1.step, direct: n1 && n1.direct, triGeom }));

    // ===== N3 ±0.1s 直写：raw time 立刻变化、duration 不变、pending 为空、每击一条撤销历史 =====
    const plusRect = await rectClick('#mmTnPlus');
    await sleep(420);
    const n2 = await nudgeState();
    const afterPlus = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aIntro}'); return {rawTime:n.time, duration:n.duration, pending:window._minimapDebug().pending, tag:(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId==='${setup.aIntro}')||null,history:p.getTimelineEditHistory()};})()`);
    ok(!!plusRect && n2.open === true && near(n2.time, 0.6, 0.03) && near(afterPlus.rawTime, 0.6, 0.001) && near(afterPlus.duration, 1.0, 0.01) &&
       near(afterPlus.history.undo, 1, 0.01) && Object.keys(afterPlus.pending).length === 0,
      'N3a 点 ▶ +0.1s：raw time 0.5→0.6s 立即生效、duration 仍 1.0s、pending 为空、撤销栈+1（等同时间线拖动，不需部署）',
      JSON.stringify({ n2, rawTime: afterPlus.rawTime, duration: afterPlus.duration, history: afterPlus.history, pending: afterPlus.pending }));
    ok(afterPlus.tag && near(afterPlus.tag.time, 0.6, 0.001) && /0\.6s/.test(afterPlus.tag.text || ''),
      'N3b 小地图标签同步显示新起点 0.6s', JSON.stringify(afterPlus.tag && { t: afterPlus.tag.time, text: afterPlus.tag.text }));
    ok(n2 && n2.open === true && n2.anchor && Math.abs(n2.anchor.x - (afterPlus.tag ? afterPlus.tag.x : NaN)) <= 2,
      'N3c 移动后三角仍贴着最新标签锚点（不漂移/不消失）', JSON.stringify(n2 && n2.anchor));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-time-tag-tri-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // 键盘 ← 回 0.5（仍直写、仍各自入历史），→ 再到 0.6
    await keyAt('ArrowLeft', 'ArrowLeft', 37);
    const n3 = await nudgeState();
    const afterLeft = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aIntro}'); return {raw:n.time,dur:n.duration,pending:Object.keys(window._minimapDebug().pending||{}).length,hist:p.getTimelineEditHistory()};})()`);
    ok(n3.open === true && near(n3.time, 0.5, 0.03) && near(afterLeft.raw, 0.5, 0.001) && near(afterLeft.dur, 1.0, 0.01) && afterLeft.pending === 0 && afterLeft.hist.undo === 2,
      'N3d 三角微调时按 ←：-0.1s 回 0.5s，raw/duration/pending/历史口径与点按钮一致', JSON.stringify({ n3, afterLeft }));
    await keyAt('ArrowRight', 'ArrowRight', 39);
    const n4 = await nudgeState();
    const afterRight = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aIntro}'); return {raw:n.time,hist:p.getTimelineEditHistory()};})()`);
    ok(n4.open === true && near(n4.time, 0.6, 0.03) && near(afterRight.raw, 0.6, 0.001) && afterRight.hist.undo === 3,
      'N3e 按 →：+0.1s 回 0.6s 并再入一条历史（步进 0.1s）', JSON.stringify({ n4, afterRight }));

    // 时间线同源撤销：不点部署，直接撤销一条回到 0.5s
    await ev(`window._cutPlayer.undoTimelineEdit(); window._refreshAll(); true`);
    await sleep(420);
    const undoRes = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aIntro}'); return {raw:n.time,dur:n.duration,pending:Object.keys(window._minimapDebug().pending||{}).length,hist:p.getTimelineEditHistory(),tag:(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId==='${setup.aIntro}')||null};})()`);
    ok(near(undoRes.raw, 0.5, 0.001) && near(undoRes.dur, 1.0, 0.01) && undoRes.pending === 0 && undoRes.hist.undo === 2 && near(undoRes.hist.redo, 1, 0.01) && undoRes.tag && /0\.5s/.test(undoRes.tag.text || ''),
      'N4 直接撤销一条（不点部署）：回到 0.5s、duration 仍 1.0s、无 pending、redo=1，标签同步回 0.5s', JSON.stringify(undoRes));
    await ev(`window._cutPlayer.redoTimelineEdit(); window._refreshAll(); true`);
    await sleep(360);
    const redoRes = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aIntro}'); return {raw:n.time,hist:p.getTimelineEditHistory()};})()`);
    ok(near(redoRes.raw, 0.6, 0.001) && redoRes.hist.undo === 3,
      'N4b 重做一条：回到 0.6s、undo=3（与时间线同一撤销栈）', JSON.stringify(redoRes));

    // Esc 先关三角微调、小地图不关
    await keyAt('Escape', 'Escape', 27);
    const escN = await ev(`({nudge:window._mmTimeNudgeState().open, map:window._isMinimapOpen()})`);
    ok(escN.nudge === false && escN.map === true, 'N5 Esc 关闭三角微调而非关闭小地图', JSON.stringify(escN));

    // ===== C1 汇流时间标签：跳转 + 打开完全遮挡小地图方形主区的四机位页 =====
    const tagTalk1 = await tagOfNode(setup.aTalk);
    await clickAt(tagTalk1.x, tagTalk1.y, 420);
    await sleep(750);
    const c1 = await convState();
    const ovRect = await ev(`(()=>{const e=document.getElementById('mmConvOverlay'); const r=e.getBoundingClientRect(); const w=document.getElementById('minimapCanvasWrap').getBoundingClientRect(); return {hidden:e.hidden,left:r.left,top:r.top,w:r.width,h:r.height,wrap:{left:w.left,top:w.top,w:w.width,h:w.height},cells:document.querySelectorAll('.mm-conv-cell').length};})()`);
    ok(c1 && c1.open === true && c1.groupNodeId === setup.C && c1.lanes.length === 4 && c1.lanes.every(l => l.valid && l.nodeId),
      'C1a 点汇流动作时间标签：打开四机位页，归属汇流组 C 且 F1~F4 四机位全部有效',
      JSON.stringify({ open: c1 && c1.open, group: c1 && c1.groupNodeId, lanes: c1 && c1.lanes }));
    ok(c1 && near(c1.currentTime, 4.0, 0.08) && c1.outside === false && c1.activeLane === 1,
      'C1b 初始定位 4.0s：实际在播 F1（activeLane=1）', JSON.stringify({ t: c1 && c1.currentTime, a: c1 && c1.activeLane, out: c1 && c1.outside }));
    ok(ovRect && !ovRect.hidden && ovRect.cells === 4 && Math.abs(ovRect.left - ovRect.wrap.left) <= 3 && Math.abs(ovRect.top - ovRect.wrap.top) <= 3 && Math.abs(ovRect.w - ovRect.wrap.w) <= 3 && Math.abs(ovRect.h - ovRect.wrap.h) <= 3,
      'C1c 遮挡页完全覆盖小地图方形主区域（几何四边对齐）且分成 4 格', JSON.stringify(ovRect));
    ok(c1 && c1.range && near(c1.range.start, 4.0, 0.05) && near(c1.range.end, 8.0, 0.05) && c1.segments && c1.segments.length === 4,
      'C1d 时间范围只取汇流组起止 4.0~8.0s；F1~F4 四段切镜时间带齐全',
      JSON.stringify({ range: c1 && c1.range, segs: c1 && c1.segments }));
    const cells1 = await cellStats();
    ok(cells1.length === 4 && cells1.every(c => c.std >= 8 && c.nonPct >= 50 && !c.emptyShown),
      'C1e 四窗均真实渲染出画面（有像素变化/无空占位），不是空画布',
      JSON.stringify(cells1));
    ok(cells1[0] && /active/.test(cells1[0].cls) && cells1[0].filter === 'none' && cells1[0].opacity === 1 &&
       cells1.slice(1).every(c => /inactive/.test(c.cls) && /grayscale/.test(c.filter) && c.opacity < 1),
      'C1f 当前在播 F1 保持彩色高亮；F2~F4 未在播呈灰白（grayscale+降透明）', JSON.stringify(cells1));
    ok((await nudgeState()).open === false, 'C1g 汇流动作不进入 ±0.1s 三角微调（只适用于非汇流动作）');

    // ===== C2 共享时间线：拖标题栏汇流作用域时间条到窗口 36%（≈5.5s）→ 切到 F2 =====
    await convSeekRatio(0.36);
    await sleep(550);
    const c2 = await convState();
    const cells2 = await cellStats();
    const ptl = await ev(`(()=>{const p=window._cutPlayer; return {t:p.timeline.currentTime, cur:document.getElementById('curTime').textContent};})()`);
    ok(c2.open === true && c2.currentTime > 5.4 && c2.currentTime < 5.7 && c2.activeLane === 2 && near(ptl.t, c2.currentTime, 0.08) && near(parseFloat(ptl.cur), c2.currentTime, 0.2),
      'C2a 拖汇流作用域时间条到 36%（≈5.5s）：主播放器/读数/四窗同一时间线同步，实际在播切到 F2',
      JSON.stringify({ c2: { t: c2.currentTime, lane: c2.activeLane }, ptl }));
    ok(cells2[1] && /active/.test(cells2[1].cls) && cells2[1].filter === 'none' &&
       [cells2[0], cells2[2], cells2[3]].every(c => c && /inactive/.test(c.cls) && /grayscale/.test(c.filter)),
      'C2b 切到 5.5s 后彩色高亮从 F1 转到 F2；F1/F3/F4 转灰白', JSON.stringify(cells2));
    ok(c2.framesRendered > c1.framesRendered, 'C2c 拖动后四窗重新取帧（framesRendered 增长）', JSON.stringify({ before: c1.framesRendered, after: c2.framesRendered }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-conv4-overlay-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // ===== C3 拖标题栏时间条到窗口尾/头：在播机位跟随时间线切换 =====
    await convSeekRatio(0.995); await sleep(450);
    const cEnd = await convState();
    ok(cEnd && cEnd.activeLane === 4 && cEnd.outside === false, 'C3a 拖到窗口尾（≈8.0s）：实际在播为最后一段 F4', JSON.stringify({ t: cEnd && cEnd.currentTime, lane: cEnd && cEnd.activeLane, out: cEnd && cEnd.outside }));
    await convSeekRatio(0); await sleep(450);
    const cStart = await convState();
    ok(cStart && cStart.activeLane === 1 && near(cStart.currentTime, 4.0, 0.08), 'C3b 拖回窗口头 4.0s：实际在播回到 F1', JSON.stringify({ t: cStart && cStart.currentTime, lane: cStart && cStart.activeLane }));

    // ===== C4 遮挡页内播放/暂停（共享主时间线，空格在窗口内播放/暂停） =====
    await keyAt(' ', 'Space', 32);
    await sleep(950);
    const cPlay = await convState();
    const playUi = await ev(`(()=>{const p=window._cutPlayer; const s=window._mmConvState(); return {isPlaying:!!p.isPlaying,isPaused:!!p.isPaused,scope:s.timelineScope};})()`);
    ok(playUi.isPlaying && !playUi.isPaused && playUi.scope && playUi.scope.span > 0 && cPlay.currentTime > 4.0 + 0.004 && cPlay.framesRendered > cStart.framesRendered,
      'C4a 空格播放：主时间线从 4.0s 继续推进，帧数持续增长，时间条为汇流窗口作用域', JSON.stringify({ cPlay: { t: cPlay.currentTime, fr: cPlay.framesRendered }, playUi }));
    await keyAt(' ', 'Space', 32);
    await sleep(350);
    const pauseUi = await ev(`(()=>{const p=window._cutPlayer; return {isPaused:!!p.isPaused,isPlaying:!!p.isPlaying};})()`);
    ok(pauseUi.isPaused && pauseUi.isPlaying, 'C4b 再按空格暂停：主时间线暂停（isPaused=true）', JSON.stringify(pauseUi));

    // ===== C5 主时间线在窗口外：四窗全灰并标明窗口外，不伪装成窗口内时刻 =====
    await ev(`(()=>{const sb=document.getElementById('seekBar'); sb.value='1.0'; sb.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`);
    await sleep(500);
    const cOut = await convState();
    const outUi = await ev(`(()=>{const l=document.getElementById('mmConvLive'); return {text:l.textContent,on:l.classList.contains('on'),note:document.getElementById('mmConvNote').textContent};})()`);
    const cellsOut = await cellStats();
    ok(cOut.open === true && cOut.outside === true && cOut.activeLane === null && cellsOut.every(c => /inactive/.test(c.cls)),
      'C5a 主时间线移到 1.0s（窗口外）：四窗全部灰白、无在播机位高亮', JSON.stringify({ out: cOut.outside, lane: cOut.activeLane, cells: cellsOut.map(c => c.cls) }));
    ok(/窗口外/.test(outUi.text) && !outUi.on && /窗口外/.test(outUi.note),
      'C5b 顶部状态与脚注明确提示「主时间线在窗口外」', JSON.stringify(outUi));
    await convSeekRatio(0.05);
    await sleep(500);
    const cBack = await convState();
    ok(cBack.open === true && cBack.outside === false && cBack.activeLane === 1,
      'C5c 拖汇流作用域时间条回窗口内 5%（≈4.2s）：四窗恢复同步，F1 重新高亮', JSON.stringify({ t: cBack.currentTime, out: cBack.outside, lane: cBack.activeLane }));

    // ===== C6 Esc 先关遮挡页，小地图保留 =====
    await keyAt('Escape', 'Escape', 27);
    const escC = await ev(`({conv:window._mmConvState().open, hidden:document.getElementById('mmConvOverlay').hidden, map:window._isMinimapOpen()})`);
    ok(escC.conv === false && escC.hidden === true && escC.map === true, 'C6 Esc 返回小地图：遮挡页收起且小地图仍打开', JSON.stringify(escC));

    // ===== C7 汇流标签 + 未部署暂存：沿用三选一弹窗，取消不打开；丢弃并继续 → 打开遮挡页 =====
    await ev(`window._setPending('${setup.aIntro}', { facing: 0.9 }); true`);
    await sleep(350);
    const tagTalk2 = await tagOfNode(setup.aTalk);
    await clickAt(tagTalk2.x, tagTalk2.y, 350);
    const m1 = await ev(`window._mmCommitModalState()`);
    ok(m1.open === true && m1.target && m1.target.after === 'converge' && m1.pending === 1,
      'C7a 有未部署暂存时点汇流时间标签：先弹三选一弹窗并携带 converge 意图', JSON.stringify(m1));
    await ev(`document.getElementById('mmCommitCancel').click(); true`); await sleep(320);
    const m2 = await ev(`({modal:window._mmCommitModalState().open, conv:window._mmConvState().open, pending:Object.keys(window._minimapDebug().pending||{}).length})`);
    ok(m2.modal === false && m2.conv === false && m2.pending === 1, 'C7b 取消：不打开四机位页、暂存保留', JSON.stringify(m2));
    await clickAt(tagTalk2.x, tagTalk2.y, 350);
    await ev(`document.getElementById('mmCommitDiscard').click(); true`); await sleep(800);
    const cDiscard = await convState();
    const pendAfter = await ev(`Object.keys(window._minimapDebug().pending||{}).length`);
    ok(cDiscard.open === true && pendAfter === 0 && near(cDiscard.currentTime, 4.0, 0.12),
      'C7c 丢弃并继续：清空暂存、跳到 4.0s 并打开四机位页', JSON.stringify({ open: cDiscard.open, t: cDiscard.currentTime, pending: pendAfter }));
    await ev(`document.getElementById('mmConvClose').click(); true`); await sleep(420);
    const cClose = await ev(`({conv:window._mmConvState().open, map:window._isMinimapOpen()})`);
    ok(cClose.conv === false && cClose.map === true, 'C8 返回小地图按钮：关闭遮挡页、小地图仍打开', JSON.stringify(cClose));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
  } catch (e) { console.log('FATAL ' + String(e && e.stack || e)); fail++; }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();