/**
 * P305-conv4-minimal-edit.cjs —— 2026-12-29
 * 覆盖汇流四机位遮挡页“极简编辑态”：四格即手柄、时间带即剪辑线（零新增常驻按钮）：
 *   T1 单镜头切点：画面拖动（预览实时改切点/在播高亮/虚影/瞬时值）、夹取、Esc 取消、单击选中、←/→ 与 Shift 步进、还原；
 *   T2 整段平移：拖下方刻度尺整体移动（C.time + 寄宿动作 + 全部副本；四格画面/条带相对不变、仅绝对刻度滚动），夹取，部署无 D-12 二次位移；
 *   T3 寄宿源动作：右上角源标签展开内联源把手，拖中段=源动作 time（同源机位联动），拖右端=duration（切点不动），覆盖不足斜纹；
 *   T4 多场景：缺 lane/无效 lane、缺源失效、播放中拖动不打断、Esc 分层、部署/还原、零 JS 异常。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9475;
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
  const profile = path.join(os.tmpdir(), 'voxel-p305-conv4-edit-' + Date.now());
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
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }); await sleep(25);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x, y: y, button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const keyAt = async (key, code, vk, shift = false) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 });
    await sleep(240);
  };
  const rectOf = async sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {l:b.left,t:b.top,w:b.width,h:b.height,x:b.left+b.width/2,y:b.top+b.height/2};})()`);
  const clickSel = async (sel, wait = 260) => { const r = await rectOf(sel); if (!r) return null; await clickAt(r.x, r.y, wait); return r; };
  // 【2026-12-30】底部播放横条已移除：汇流页时间定位走标题栏小地图时间条（窗口作用域 0~1）。
  const convSeekRatio = async ratio => ev(`(()=>{const tr=document.getElementById('minimapTlTrack'); if(!tr) return false; const r=tr.getBoundingClientRect(); const x=r.left+r.width*${ratio}, y=r.top+r.height/2; tr.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:92})); window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:92})); window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,button:0,pointerId:92})); return true;})()`);
  const drag = async (x1, y1, x2, y2, opts = {}) => {
    const steps = opts.steps || 8; const holdMs = opts.holdMs || 35;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0 }); await sleep(30);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 }); await sleep(60);
    for (let i = 1; i <= steps; i++) {
      const x = x1 + (x2 - x1) * i / steps, y = y1 + (y2 - y1) * i / steps;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 }); await sleep(holdMs);
      if (opts.atStep && opts.atStep === i) { if (opts.mid) await opts.mid(i); }
    }
    if (opts.cancelKey) { await keyAt(opts.cancelKey.key, opts.cancelKey.code, opts.cancelKey.vk); }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 }); await sleep(opts.wait || 360);
  };
  const st = () => ev(`window._mmConvState()`);
  const pending = () => ev(`(()=>{const out={}; const p=window._minimapDebug().pending||{}; for(const k of Object.keys(p)) out[k]={...p[k]}; return out;})()`);
  const rawOf = ids => ev(`(()=>{const p=window._cutPlayer; const out={}; for(const id of ${JSON.stringify(ids)}){const n=p.findNode(id); out[id]=n?{time:n.time,duration:n.duration,durationSource:n.durationSource||null,copyOf:n.copyOf||null,lane:n.lane??null,type:n.type||null}:null;} return out;})()`);
  const screenshot = async name => { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', name), Buffer.from(sh.result.data, 'base64')); };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);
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
        const r = p.createCopy(src.id, lane);
        p.setCameraParam(r.node.id, 'shotType', 'MEDIUM'); p.setCameraParam(r.node.id, 'distance', 6 + lane);
        r.node.time = 4.0 + (lane - 1) * 1.0;
        lanes.push({ lane, id: r.node.id, copyOf: src.id, time: r.node.time });
      }
      p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
      window._refreshAll(); p.seek(0.5); window._openMinimap(aIntro.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { aIntro:aIntro.id, aTalk:aTalk.id, bTalk:bTalk.id, C:C.id, lanes,
        laneIds: lanes.map(l=>l.id) };
    })()`);
    await sleep(1250);
    const tagTalk = await ev(`(()=>{const d=window._minimapDebug(); const r=(d.timeTagRects||[]).find(q=>q.nodeId===${JSON.stringify(setup.aTalk)}); if(!r) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); return {x:rc.left+r.x+r.w/2,y:rc.top+r.y+r.h/2};})()`);
    ok(!!tagTalk, 'S0 场景已建（A 挥手@0.5/对话@4.0，B 对话@6.0，C 组@4.0，F1~F4@4/5/6/7）且找到汇流时间标签', JSON.stringify(setup));
    // 屏蔽 P305 里不测的 P304 时间微调：直接点汇流时间标签打开四机位遮挡页（真实点击）
    await clickAt(tagTalk.x, tagTalk.y, 420); await sleep(750);
    const s0 = await st();
    ok(s0.open && s0.lanes.length === 4 && s0.lanes.every(l => l.valid) && s0.pendingCount === 0,
      'S0b 真实点击汇流时间标签打开四机位遮挡页（四机位有效、无暂存）', JSON.stringify({ open: s0.open, lanes: s0.lanes, pending: s0.pendingCount }));
    const F = setup.lanes.map(l => l.id);
    const laneId = n => s0.lanes.find(l => l.lane === n).nodeId;
    const [f1, f2, f3, f4] = [1,2,3,4].map(laneId);

    // ===== T1 单镜头切点：画面拖动（预览实时） =====
    const cell2 = await rectOf('.mm-conv-cell[data-lane="2"]');
    const bar1 = await rectOf('.mm-conv-strip-row[data-lane="1"] .mm-conv-strip-bar');
    const range0 = s0.range; const dur0 = range0.end - range0.start;
    const pxPerSec = bar1.w / dur0;
    // 先把暂停态播放头放到 4.7s（此时在播 F1），拖动 F2 切点到 4.5s 应实时切到 F2
    await convSeekRatio((4.7 - range0.start) / (range0.end - range0.start));
    await sleep(350);
    const beforeDrag = await st();
    ok(beforeDrag.activeLane === 1 && near(beforeDrag.currentTime, 4.7, 0.06), 'T1a 拖动前 4.7s 在播 F1（5.0s 才切 F2）', JSON.stringify({ t: beforeDrag.currentTime, a: beforeDrag.activeLane }));
    let midCut = null, midUi = null;
    await drag(cell2.x, cell2.y, cell2.x - 0.5 * pxPerSec, cell2.y, {
      steps: 8, wait: 360,
      atStep: 8,
      mid: async () => {
        midCut = await st();
        midUi = await ev(`(()=>{const lv=document.getElementById('mmConvLive2'); const g=document.querySelectorAll('.mm-conv-strip-ghost').length; return {lvHidden:lv.hidden,lvText:lv.textContent,lvClamped:lv.classList.contains('clamped'),ghosts:g};})()`);
        await screenshot('mm-conv4-edit-cut-20261229.png');
      }
    });
    ok(midCut && midCut.dragging && midCut.dragging.kind === 'laneCut' && midCut.dragging.lane === 2 && midCut.dragging.moved === true,
      'T1b 按住 F2 画面左右拖 = 单镜头切点拖动（拖动中状态可见、未松手不写暂存）', JSON.stringify(midCut && midCut.dragging));
    ok(midCut && midCut.lanes.find(l => l.lane === 2).time === 4.5 && midCut.activeLane === 2 && midUi && !midUi.lvHidden && /5\.0 → 4\.5s/.test(midUi.lvText),
      'T1c 拖动预览实时：F2 切入 5.0→4.5s，格底仅浮一行瞬时值，4.7s 在播实时从 F1 切到 F2', JSON.stringify({ lane2: midCut && midCut.lanes.find(l => l.lane === 2).time, active: midCut && midCut.activeLane, midUi }));
    ok(midUi && midUi.ghosts > 0 && midCut && midCut.pendingCount === 0,
      'T1d 拖动中时间带显示原位虚影；松手前暂存数仍为 0', JSON.stringify({ ghosts: midUi && midUi.ghosts, pending: midCut && midCut.pendingCount }));
    const afterCut = await st(); const pend1 = await pending(); const raw1 = await rawOf([f2]);
    ok(afterCut.dragging === null && afterCut.selectedLane === 2 && afterCut.pendingCount === 1 && pend1[f2] && near(pend1[f2].time, 4.5, 0.03) && near(raw1[f2].time, 5.0, 0.01),
      'T1e 松手才折进暂存：F2 copy 暂存 time=4.5，raw 仍 5.0；选中 F2 格', JSON.stringify({ pend: pend1, raw: raw1, sel: afterCut.selectedLane }));
    const pendUi = await ev(`(()=>{const p=document.getElementById('mmConvPending'); const meta=document.getElementById('mmConvMeta2').textContent; return {hidden:p.hidden,text:p.textContent,meta};})()`);
    ok(!pendUi.hidden && /1/.test(pendUi.text) && /4\.5s/.test(pendUi.meta),
      'T1f 头部出现待部署计数、F2 角标同步显示新切入点 4.5s（不暴露内部 id）', JSON.stringify(pendUi));

    // ===== 单击不拖 = 选中 + 暂停态定位到切入点；键盘步进 =====
    await clickAt(cell2.x, cell2.y, 320);
    const clickState = await st(); const seekUi = await ev(`window._cutPlayer.timeline.currentTime`);
    ok(clickState.dragging === null && clickState.selectedLane === 2 && near(seekUi, 4.5, 0.08),
      'T1g 单击 F2 画面不拖 = 选中并把暂停态播放头对到切入点 4.5s', JSON.stringify({ sel: clickState.selectedLane, t: seekUi }));
    await keyAt('ArrowRight', 'ArrowRight', 39);
    const k1 = await pending();
    ok(near(k1[f2].time, 4.6, 0.03), 'T1h 选中后 → = 切点 +0.1s（4.5→4.6s）', JSON.stringify(k1[f2]));
    await keyAt('ArrowLeft', 'ArrowLeft', 37, true);
    const k2 = await pending(); const k2st = await st();
    ok(near(k2[f2].time, 4.1, 0.03) && k2st.activeLane === 2,
      'T1i Shift+← = 1.0s 步进并夹到前一相邻切点后 0.1s（4.6→4.1s，不跨段换序），4.1s 在播 F2', JSON.stringify({ p: k2[f2], active: k2st.activeLane, t: k2st.currentTime }));
    ok(k2[f1] === undefined && pending && (await pending())[f3] === undefined,
      'T1j 只改 F2 自己的 copy.time，不写其它机位/宿主动作', JSON.stringify(k2));
    await clickSel('#minimapRevert', 420);
    const rev1 = await st(); const pendRev = await pending();
    ok(rev1.open === true && rev1.pendingCount === 0 && Object.keys(pendRev).length === 0 && rev1.lanes.find(l => l.lane === 2).time === 5.0,
      'T1k 顶栏「还原」丢弃暂存后遮挡页仍开、F2 回到 5.0s', JSON.stringify({ open: rev1.open, p: rev1.pendingCount, l2: rev1.lanes.find(l => l.lane === 2).time }));

    // ===== 夹取 + 琥珀色停住 + Esc 取消拖动 =====
    const cell1 = await rectOf('.mm-conv-cell[data-lane="1"]');
    let midClamp = null, clampUi = null;
    await drag(cell1.x, cell1.y, cell1.x + 3.0 * pxPerSec, cell1.y, {
      steps: 6, wait: 360, atStep: 6,
      mid: async () => {
        midClamp = await st();
        clampUi = await ev(`(()=>{const lv=document.getElementById('mmConvLive1'); return {hidden:lv.hidden,text:lv.textContent,clamped:lv.classList.contains('clamped')};})()`);
      }
    });
    ok(midClamp && midClamp.dragging && midClamp.dragging.clamped === true && near(midClamp.lanes.find(l => l.lane === 1).time, 4.9, 0.03) && clampUi && clampUi.clamped === true,
      'T1l 拖 F1 切点越过后邻切点：停在后邻-0.1s=4.9s（琥珀色夹取，不弹 toast）', JSON.stringify({ d: midClamp && midClamp.dragging, l1: midClamp && midClamp.lanes.find(l => l.lane === 1).time, clampUi }));
    const clampAfter = await pending();
    ok(near(clampAfter[f1].time, 4.9, 0.03), 'T1m 夹取后松手写入暂存 F1.time=4.9s', JSON.stringify(clampAfter[f1]));
    await clickSel('#minimapRevert', 420);
    // Esc 取消拖动：预览回滚、不写暂存、遮挡页不关
    const cell3 = await rectOf('.mm-conv-cell[data-lane="3"]');
    await drag(cell3.x, cell3.y, cell3.x - 0.6 * pxPerSec, cell3.y, {
      steps: 5, wait: 360, atStep: 5,
      mid: async () => { const m = await st(); ok(m.dragging && near(m.lanes.find(l => l.lane === 3).time, 5.4, 0.05), 'T1n 拖动 F3 到 5.4s 途中预览已生效', JSON.stringify(m.dragging)); },
      cancelKey: { key: 'Escape', code: 'Escape', vk: 27 }
    });
    const escDrag = await st(); const pendEsc = await pending();
    ok(escDrag.open === true && escDrag.dragging === null && escDrag.lanes.find(l => l.lane === 3).time === 6.0 && Object.keys(pendEsc).length === 0,
      'T1o 拖动中按 Esc = 取消本次拖动（预览回滚 6.0s、不写暂存、不关遮挡页）', JSON.stringify({ open: escDrag.open, l3: escDrag.lanes.find(l => l.lane === 3).time, p: pendEsc }));

    // ===== T2 整段平移：拖下方刻度尺（只滚绝对刻度；四格画面/条带相对位置不变） =====
    const rulerRect = await rectOf('#mmConvAxisRuler');
    let midShift = null, shiftUi = null;
    await drag(rulerRect.x, rulerRect.y, rulerRect.x + 0.5 * pxPerSec, rulerRect.y, {
      steps: 8, wait: 420, atStep: 8,
      mid: async () => {
        midShift = await st();
        shiftUi = await ev(`(()=>{const s=document.getElementById('mmConvSub'); const ru=document.getElementById('mmConvAxisRuler'); return {text:s.textContent,clamped:s.classList.contains('clamped'),grabbing:ru.classList.contains('grabbing'),ghosts:document.querySelectorAll('.mm-conv-strip-ghost').length};})()`);
        await screenshot('mm-conv4-edit-shift-20261229.png');
      }
    });
    ok(midShift && midShift.dragging && midShift.dragging.kind === 'groupShift' && midShift.dragging.moved && shiftUi && /→/.test(shiftUi.text) && shiftUi.grabbing === true && shiftUi.ghosts === 0,
      'T2a 拖下方刻度尺 = 整段平移预览（标题显示旧范围→新范围、刻度尺 grabbing、四行画面不产生虚影）', JSON.stringify({ d: midShift && midShift.dragging, shiftUi }));
    const midLaneTimes = midShift ? midShift.lanes.map(l => l.time) : [];
    ok(midLaneTimes.every((t, i) => near(t, [4.5, 5.5, 6.5, 7.5][i], 0.04)) && midShift && near(midShift.range.start, 4.5, 0.05),
      'T2b 整段平移 0.5s：四机位切点同步 4.5/5.5/6.5/7.5s，时间窗起点 4.0→4.5s', JSON.stringify({ times: midLaneTimes, range: midShift && midShift.range }));
    const shiftAfter = await st(); const pendShift = await pending(); const rawShift = await rawOf([setup.C, setup.aTalk, setup.bTalk, ...F]);
    const shiftKeys = Object.keys(pendShift);
    ok(shiftAfter.pendingCount === 7 && shiftKeys.length === 7 && pendShift[setup.C] && near(pendShift[setup.C].time, 4.5, 0.03) &&
       pendShift[setup.aTalk] && near(pendShift[setup.aTalk].time, 4.5, 0.03) && pendShift[setup.bTalk] && near(pendShift[setup.bTalk].time, 6.5, 0.03) &&
       F.every((id, i) => pendShift[id] && near(pendShift[id].time, [4.5, 5.5, 6.5, 7.5][i], 0.03)),
      'T2c 松手折进暂存：汇流组 C + 两寄宿动作 + 四条机位副本共 7 项最终绝对时间', JSON.stringify(pendShift));
    ok(near(rawShift[setup.C].time, 4.0, 0.01) && near(rawShift[setup.aTalk].time, 4.0, 0.01) && F.every((id, i) => near(rawShift[id].time, 4.0 + i, 0.01)),
      'T2d 部署前 raw 全部未动（仅暂存预览）', JSON.stringify(rawShift));
    await clickSel('#minimapDeploy', 650);
    const depShift = await st(); const rawDep = await rawOf([setup.C, setup.aTalk, setup.bTalk, ...F]); const pendDep = await pending();
    ok(Object.keys(pendDep).length === 0 && depShift.open === true && depShift.pendingCount === 0,
      'T2e 顶栏「部署」后暂存清空、遮挡页仍开', JSON.stringify({ open: depShift.open, p: pendDep }));
    ok(near(rawDep[setup.C].time, 4.5, 0.03) && near(rawDep[setup.aTalk].time, 4.5, 0.03) && near(rawDep[setup.bTalk].time, 6.5, 0.03) &&
       F.every((id, i) => near(rawDep[id].time, [4.5, 5.5, 6.5, 7.5][i], 0.03)),
      'T2f 部署落盘无 D-12 二次位移：C=4.5、A=4.5、B=6.5、F1~F4=4.5/5.5/6.5/7.5（不叠加成 5.0/6.0）',
      JSON.stringify({ C: rawDep[setup.C].time, A: rawDep[setup.aTalk].time, B: rawDep[setup.bTalk].time, F: F.map(id => rawDep[id].time) }));
    // 整段向左越界夹取：A 的上一动作 挥手 0.5+1.0=1.5 ⇒ 最左 A 起点=1.5，范围起点 1.5
    const rulerRect2 = await rectOf('#mmConvAxisRuler');
    let midShiftClamp = null, shiftClampUi = null;
    await drag(rulerRect2.x, rulerRect2.y, rulerRect2.x - 10 * pxPerSec, rulerRect2.y, {
      steps: 6, wait: 360, atStep: 6,
      mid: async () => {
        midShiftClamp = await st();
        shiftClampUi = await ev(`(()=>{const s=document.getElementById('mmConvSub'); const ru=document.getElementById('mmConvAxisRuler'); return {text:s.textContent,clamped:s.classList.contains('clamped'),rulerClamped:ru.classList.contains('clamped')};})()`);
      },
      cancelKey: { key: 'Escape', code: 'Escape', vk: 27 }
    });
    const afterShiftCancel = await st(); const pendSC = await pending(); const rawSC = await rawOf([setup.C, setup.aTalk, setup.bTalk, ...F]);
    ok(midShiftClamp && midShiftClamp.dragging && midShiftClamp.dragging.clamped === true && shiftClampUi.clamped === true && shiftClampUi.rulerClamped === true &&
       near(midShiftClamp.lanes.find(l => l.lane === 1).time, 1.5, 0.05) && near(midShiftClamp.lanes.find(l => l.lane === 4).time, 4.5, 0.05),
      'T2g 拖刻度尺向左越界：夹在 A 前一动作结束后（F1=1.5、F4=4.5，标题与刻度尺琥珀提示）', JSON.stringify({ d: midShiftClamp && midShiftClamp.dragging, times: midShiftClamp && midShiftClamp.lanes.map(l => l.time), ui: shiftClampUi }));
    ok(afterShiftCancel.open === true && Object.keys(pendSC).length === 0 && near(rawSC[setup.C].time, 4.5, 0.03) && near(afterShiftCancel.lanes.find(l => l.lane === 1).time, 4.5, 0.03),
      'T2h Esc 取消整段平移：预览回滚、不写暂存、已部署数据不变', JSON.stringify({ open: afterShiftCancel.open, C: rawSC[setup.C].time, l1: afterShiftCancel.lanes.find(l => l.lane === 1).time }));

    // ===== T3 寄宿源动作：源标签展开内联源把手；拖中段=time、拖右端=duration =====
    const meta1 = await rectOf('#mmConvMeta1');
    await clickAt(meta1.x, meta1.y, 360);
    const he1 = await st();
    const hostUi = await ev(`(()=>{const hb=document.getElementById('mmConvHostbar1'); const mv=hb.querySelector('.mm-conv-host-move'); const val=hb.querySelector('.mm-conv-host-val'); const m3=document.getElementById('mmConvMeta3'); const c3=document.querySelector('.mm-conv-cell[data-lane="3"]'); return {hidden:hb.hidden,move:mv.textContent,val:val.textContent,m1on:document.getElementById('mmConvMeta1').classList.contains('host-on'),m3on:m3.classList.contains('host-on'),c3linked:c3.classList.contains('host-linked'),m2on:document.getElementById('mmConvMeta2').classList.contains('host-on')};})()`);
    ok(he1.hostEdit && he1.hostEdit.lane === 1 && he1.hostEdit.hostId === setup.aTalk && !hostUi.hidden && /对话A/.test(hostUi.move) && /4\.5s/.test(hostUi.val),
      'T3a 点 F1 右上角源标签：同格展开内联源把手（A·对话A 4.5s·长度2.0s，无内部 id）', JSON.stringify({ he: he1.hostEdit, hostUi }));
    ok(hostUi.m1on && hostUi.m3on && hostUi.c3linked && !hostUi.m2on,
      'T3b 同一宿主的 F1/F3 标签同时高亮联动，F2 不联动', JSON.stringify(hostUi));
    const hbMove1 = await rectOf('#mmConvHostbar1 .mm-conv-host-move');
    const barW = (await rectOf('.mm-conv-strip-row[data-lane="1"] .mm-conv-strip-bar')).w;
    const curRange1 = he1.range; const pxs1 = barW / (curRange1.end - curRange1.start);
    let midHostT = null, midHostUi = null;
    await drag(hbMove1.x, hbMove1.y, hbMove1.x + 0.3 * pxs1, hbMove1.y, {
      steps: 6, wait: 420, atStep: 6,
      mid: async () => {
        midHostT = await st();
        midHostUi = await ev(`(()=>{const val=document.querySelector('#mmConvHostbar1 .mm-conv-host-val'); return {text:val.textContent,clamped:val.classList.contains('clamped')};})()`);
        await screenshot('mm-conv4-edit-host-20261229.png');
      }
    });
    const midTimesH = midHostT ? midHostT.lanes.map(l => l.time) : [];
    ok(midHostT && midHostT.dragging && midHostT.dragging.kind === 'hostTime' && near(midTimesH[0], 4.8, 0.05) && near(midTimesH[2], 6.8, 0.05) && near(midTimesH[1], 5.5, 0.03) && near(midTimesH[3], 7.5, 0.03),
      'T3c 拖源把手中段 +0.3s：A 的 F1/F3 切点按原偏移一起平移（4.8/6.8），B 的 F2/F4 不动（5.5/7.5）', JSON.stringify({ times: midTimesH, d: midHostT && midHostT.dragging }));
    ok(midHostUi && /4\.8s/.test(midHostUi.text) && midHostT && near(midHostT.range.start, 4.5, 0.05),
      'T3d 拖动中源把手读数实时 4.5s→4.8s；汇流组时间窗不挪（仍 4.5 起）', JSON.stringify({ ui: midHostUi, range: midHostT && midHostT.range }));
    const pendHostT = await pending(); const rawHostT = await rawOf([setup.aTalk, setup.C, ...F]);
    ok(Object.keys(pendHostT).length === 3 && pendHostT[setup.aTalk] && near(pendHostT[setup.aTalk].time, 4.8, 0.03) &&
       near(pendHostT[f1].time, 4.8, 0.03) && near(pendHostT[f3].time, 6.8, 0.03) && pendHostT[setup.C] === undefined && pendHostT[f2] === undefined && pendHostT[f4] === undefined,
      'T3e 松手暂存只含源动作 + 同源两条副本（3 项），不写汇流组/不同源机位', JSON.stringify(pendHostT));
    ok(near(rawHostT[setup.aTalk].time, 4.5, 0.01) && near(rawHostT[f1].time, 4.5, 0.01),
      'T3f 部署前 raw 未动', JSON.stringify({ A: rawHostT[setup.aTalk].time, F1: rawHostT[f1].time }));
    await clickSel('#minimapDeploy', 650);
    const rawHostDep = await rawOf([setup.aTalk, setup.C, ...F]);
    ok(near(rawHostDep[setup.aTalk].time, 4.8, 0.03) && near(rawHostDep[f1].time, 4.8, 0.03) && near(rawHostDep[f3].time, 6.8, 0.03) &&
       near(rawHostDep[f2].time, 5.5, 0.03) && near(rawHostDep[f4].time, 7.5, 0.03) && near(rawHostDep[setup.C].time, 4.5, 0.03),
      'T3g 部署：A 宿主 4.8s、F1/F3=4.8/6.8s（无二次位移），F2/F4=5.5/7.5s、C=4.5s 不动',
      JSON.stringify({ A: rawHostDep[setup.aTalk].time, C: rawHostDep[setup.C].time, F: F.map(id => rawHostDep[id].time) }));

    // 源动作长度：缩短到 1.4s ⇒ 结束 6.2s < F3 切点 6.8s ⇒ 覆盖不足斜纹（但可提交）
    const hostEnd = await rectOf('#mmConvHostbar1 .mm-conv-host-end');
    let midDur = null, midDurUi = null;
    await drag(hostEnd.x, hostEnd.y, hostEnd.x - 0.6 * pxs1, hostEnd.y, {
      steps: 6, wait: 420, atStep: 6,
      mid: async () => {
        midDur = await st();
        midDurUi = await ev(`(()=>{const val=document.querySelector('#mmConvHostbar1 .mm-conv-host-val'); const note=document.getElementById('mmConvNote').textContent; const row3=document.querySelectorAll('.mm-conv-strip-row[data-lane="3"] .mm-conv-strip-seg.short').length; const row1=document.querySelectorAll('.mm-conv-strip-row[data-lane="1"] .mm-conv-strip-seg.short').length; return {val:val.textContent,note,row3,row1};})()`);
      }
    });
    ok(midDur && midDur.dragging && midDur.dragging.kind === 'hostDur' && midDur.lanes.filter(l => l.shortCoverage).map(l => l.lane).join(',') === '3' && midDurUi && midDurUi.row3 > 0 && midDurUi.row1 === 0 && /斜纹=覆盖不足/.test(midDurUi.note),
      'T3h 拖源把手右端改长度 2.0→1.4s：切点都不动；F3 切点 6.8s 超过源结束 6.2s ⇒ 时间带斜纹+脚注“斜纹=覆盖不足”',
      JSON.stringify({ d: midDur && midDur.dragging, short: midDur && midDur.lanes.map(l => l.shortCoverage), ui: midDurUi }));
    const pendDur = await pending();
    ok(Object.keys(pendDur).length === 1 && pendDur[setup.aTalk] && near(pendDur[setup.aTalk].duration, 1.4, 0.03) && pendDur[setup.aTalk].time === undefined &&
       !pendDur[f1] && !pendDur[f3] && !pendDur[setup.C],
      'T3i 松手暂存只写 A.duration=1.4s（不挪任何切点、不改 time/组时长）', JSON.stringify(pendDur));
    await clickSel('#minimapDeploy', 650);
    const rawDur = await rawOf([setup.aTalk, ...F, setup.C]); const stDur = await st();
    ok(near(rawDur[setup.aTalk].duration, 1.4, 0.03) && !['legacy-import-default-duration', 'implicit-compiler-default'].includes(rawDur[setup.aTalk].durationSource) &&
       near(rawDur[f3].time, 6.8, 0.03) && near(rawDur[f1].time, 4.8, 0.03) && near(rawDur[setup.C].time, 4.5, 0.03),
      'T3j 部署走 setNodeDuration 单源：A.duration=1.4s（显式来源，不写回旧默认源）、切点/组时长不动',
      JSON.stringify({ A: rawDur[setup.aTalk], F: [rawDur[f1].time, rawDur[f2].time, rawDur[f3].time, rawDur[f4].time], C: rawDur[setup.C].time }));
    ok(stDur.open === true && stDur.lanes.filter(l => l.shortCoverage).map(l => l.lane).join(',') === '3' && /斜纹=覆盖不足/.test(await ev(`document.getElementById('mmConvNote').textContent`)),
      'T3k 覆盖不足警告在部署后保留（如实告知，不偷偷重排切点）', JSON.stringify(stDur.lanes.map(l => l.shortCoverage)));

    // Esc 取消源长度拖动、Esc 收源把手、Esc 关遮挡页；播放中拖动不打断
    let midCancelDur = null;
    await drag(hostEnd.x, hostEnd.y, hostEnd.x + 0.5 * pxs1, hostEnd.y, {
      steps: 4, wait: 360, atStep: 4,
      mid: async () => { midCancelDur = await st(); },
      cancelKey: { key: 'Escape', code: 'Escape', vk: 27 }
    });
    const afterCancelDur = await st(); const pendCancelDur = await pending();
    const midCancelPrev = midCancelDur && midCancelDur.dragging && midCancelDur.dragging.preview ? Object.values(midCancelDur.dragging.preview)[0] : null;
    ok(midCancelDur && midCancelDur.dragging && midCancelDur.dragging.kind === 'hostDur' && midCancelPrev && near(midCancelPrev.duration, 1.9, 0.06),
      'T3l 拖动源长度 +0.5s 途中预览 duration=1.9s（松手前不写暂存）', JSON.stringify(midCancelDur && midCancelDur.dragging));
    ok(afterCancelDur.open === true && afterCancelDur.dragging === null && Object.keys(pendCancelDur).length === 0 && near((await rawOf([setup.aTalk]))[setup.aTalk].duration, 1.4, 0.03) && afterCancelDur.hostEdit !== null,
      'T3m 拖动源长度中按 Esc：取消本次拖动、不写暂存、已部署长度仍 1.4s、源把手保留', JSON.stringify({ open: afterCancelDur.open, hostEdit: afterCancelDur.hostEdit, pend: pendCancelDur }));
    await keyAt('Escape', 'Escape', 27);
    const escHost = await st();
    ok(escHost.open === true && escHost.hostEdit === null && (await ev(`document.getElementById('mmConvHostbar1').hidden`)) === true,
      'T3n 无拖动时第一次 Esc = 收起内联源把手（遮挡页不关）', JSON.stringify({ open: escHost.open, hostEdit: escHost.hostEdit }));

    // 播放中拖动不打断：开播后拖 F2 切点（用标题栏时间条回到窗口头，空格起播）
    await convSeekRatio(0);
    await sleep(250);
    await keyAt(' ', 'Space', 32);
    await sleep(500);
    const play0 = await ev(`(()=>{const p=window._cutPlayer; return {playing:!!p.isPlaying,paused:!!p.isPaused};})()`);
    const cell2b = await rectOf('.mm-conv-cell[data-lane="2"]');
    let midPlayDrag = null, midPlayUi = null;
    await drag(cell2b.x, cell2b.y, cell2b.x + 0.2 * pxs1, cell2b.y, {
      steps: 4, wait: 300, atStep: 4,
      mid: async () => {
        midPlayDrag = await st();
        midPlayUi = await ev(`(()=>{const p=window._cutPlayer; return {playing:!!p.isPlaying,paused:!!p.isPaused};})()`);
      }
    });
    await keyAt(' ', 'Space', 32);
    await sleep(300); // 若还在播则暂停；若已暂停则点一下又播了——下面强制 pause 收口
    await ev(`(()=>{const p=window._cutPlayer; try{p.pause();}catch(e){} return true;})()`); await sleep(150);
    ok(play0.playing && !play0.paused && midPlayDrag && midPlayDrag.dragging && midPlayDrag.dragging.kind === 'laneCut' && midPlayUi && midPlayUi.playing && !midPlayUi.paused,
      'T4a 播放中按住画面拖动切点不打断播放（播放态保持，仅改预览）', JSON.stringify({ play0, midPlayUi, drag: midPlayDrag && midPlayDrag.dragging }));
    await clickSel('#minimapRevert', 420);

    // ===== T4 多场景：缺 lane / 无效 lane、缺源失效 =====
    await ev(`(()=>{const p=window._cutPlayer; const i=p.cameraTrack.nodes.findIndex(n=>n.id===${JSON.stringify(f4)}); if(i>=0) p.cameraTrack.nodes.splice(i,1); window._refreshAll(); return true;})()`);
    await ev(`window._mmOpenConvergeByNode('${setup.aTalk}'); true`); await sleep(600);
    const stMiss = await st();
    const missUi = await ev(`(()=>{const e=document.getElementById('mmConvEmpty4'); const m=document.getElementById('mmConvMeta4'); return {emptyHidden:e.hidden,emptyText:e.textContent,meta:m.textContent,sub:document.getElementById('mmConvSub').textContent};})()`);
    ok(stMiss.open && stMiss.lanes[3].nodeId === null && !missUi.emptyHidden && !/F4 机位切入/.test(missUi.meta) && /有效机位 3\/4/.test(missUi.sub) &&
       stMiss.lanes.slice(0,3).every(l => l.valid) && stMiss.lanes[2].shortCoverage === true,
      'T4b 缺 F4 机位：F4 空态「未生成 F4 机位」、头部有效机位 3/4，F1~F3 正常渲染且覆盖不足提示仍在', JSON.stringify({ lanes: stMiss.lanes.map(l => l.nodeId), missUi }));
    const cell4 = await rectOf('.mm-conv-cell[data-lane="4"]');
    await drag(cell4.x, cell4.y, cell4.x + 0.4 * pxs1, cell4.y, { steps: 4, wait: 250 });
    const stAfter4 = await st(); const pendAfter4 = await pending();
    ok(stAfter4.dragging === null && Object.keys(pendAfter4).length === 0,
      'T4c 拖空 F4 格不产生拖动/暂存（无效机位无手柄）', JSON.stringify({ dragging: stAfter4.dragging, pend: pendAfter4 }));

    // 无效源：把 B 对话挪到 20s，F2/F4 来源失效，界面降级为空态且仍可只看 F1/F3
    await ev(`(()=>{const p=window._cutPlayer; p.setNodeTime('${setup.bTalk}', 20.0); p.tracks.find(t=>t.id==='B').nodes.sort((a,b)=>a.time-b.time); window._refreshAll(); return true;})()`);
    await sleep(150);
    await ev(`window._mmCloseConv(); true`); await sleep(120);
    await ev(`window._mmOpenConvergeByNode('${setup.aTalk}'); true`); await sleep(600);
    const stInv = await st();
    const invUi = await ev(`(()=>{const e2=document.getElementById('mmConvEmpty2'); const e4=document.getElementById('mmConvEmpty4'); const sub=document.getElementById('mmConvSub').textContent; return {e2:e2.hidden,e2t:e2.textContent,e4:e4.hidden,e4t:e4.textContent,sub};})()`);
    ok(stInv.open && stInv.lanes[1].nodeId === null && stInv.lanes[3].nodeId === null && stInv.lanes[0].valid && stInv.lanes[2].valid && /有效机位 2\/4/.test(invUi.sub),
      'T4d 寄宿源 B 移出汇流窗：F2/F4 来源失效退为空态，F1/F3 仍有效，头部有效机位 2/4（不崩）', JSON.stringify({ lanes: stInv.lanes.map(l => ({ id: l.nodeId, valid: l.valid })), invUi }));

    await keyAt('Escape', 'Escape', 27);
    const escFinal = await ev(`({conv:window._mmConvState().open, map:window._isMinimapOpen()})`);
    ok(escFinal.conv === false && escFinal.map === true, 'T4e 最后 Esc 返回小地图（遮挡页关、小地图保留）', JSON.stringify(escFinal));
    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 3)));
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