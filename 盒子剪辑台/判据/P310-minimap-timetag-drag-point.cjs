/**
 * P310-minimap-timetag-drag-point.cjs —— 2026-12-29
 * 小地图「选中时间标签 = 单点解锁，拖标签带动对应动作点」真机判据（无头 Edge CDP 真鼠标）：
 *   T1 多动作/多人物点重叠时双击标签：进入选中态（selected=true），◀/▶ 三角仍在
 *   T2 按住选中标签拖动：仅该动作锚点移动（固定=position / 移动=终点 path），邻接动作与其它人物点不变
 *   T3 拖动中标签与人物点屏幕相对偏移恒定、人物点屏幕位移=指针位移（1:1 跟手），视野范围不漂移
 *   T4 松手后：改动进 pendingEdits（未部署），三角贴新标签；部署后写回 raw，其它节点保持原样
 *   T5 选中期间其余点/标签锁定：直接拖别的动作点只解除选中并吞掉，不产生拖动/暂存
 *   T6 旋转视角（对齐第三人称）下同样 1:1、相对偏移恒定、只动选中动作点
 *   T7 移动动作：拖标签只移动终点，起点不变，不联动同站固定动作（严格单点）
 *   T8 选中态下 ◀/▶ 时间微调仍直写 time、duration 不变、位置不变；Esc 只解除选中不关小地图
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9484;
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
  const profile = path.join(os.tmpdir(), 'voxel-p310-tagtone-' + Date.now());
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
  const clickAt = async (x, y, wait = 300) => {
    await mouse('mouseMoved', x, y); await sleep(25);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(40);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(wait);
  };
  const dblclickAt = async (x, y, wait = 420) => {
    await mouse('mouseMoved', x, y); await sleep(25);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }); await sleep(60);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 2 }); await sleep(35);
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 2 }); await sleep(wait);
  };
  const dragCapture = async (x1, y1, x2, y2, steps = 8, midFrac = 0.5, midCb = null) => {
    await mouse('mouseMoved', x1, y1); await sleep(30);
    await mouse('mousePressed', x1, y1, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(80);
    let midI = Math.round(steps * midFrac);
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, { button: 'left', buttons: 1 });
      await sleep(45);
      if (midCb && i === midI) { await sleep(120); await midCb({ i, frac: i / steps }); }
    }
    await mouse('mouseReleased', x2, y2, { button: 'left', buttons: 0, clickCount: 1 });
    await sleep(420);
  };
  const keyAt = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(360); };
  const rectClick = async sel => { const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height};})()`); if (!r) return null; await clickAt(r.x, r.y); return r; };
  const tagOfNode = nodeId => ev(`(()=>{const d=window._minimapDebug(); const r=(d.timeTagRects||[]).find(q=>q.nodeId===${JSON.stringify(nodeId)}); if(!r) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); return {x:rc.left+r.x+r.w/2,y:rc.top+r.y+r.h/2,left:rc.left+r.x,right:rc.left+r.x+r.w,top:rc.top+r.y,bottom:rc.top+r.y+r.h,w:r.w,h:r.h,time:r.time,text:r.text,nodeId:r.nodeId,charId:r.charId};})()`);
  const nudgeState = () => ev(`window._mmTimeNudgeState()`);
  // 计算某动作锚点当前在屏幕上的位置（与服务端 toCanvas 同公式，含旋转与视野）
  const anchorInfo = nodeId => ev(`(()=>{
    const p=window._cutPlayer; const d=window._minimapDebug();
    const raw=p.findNode(${JSON.stringify(nodeId)});
    if(!raw) return null;
    const eff=window._effectiveNodeOf ? window._effectiveNodeOf(${JSON.stringify(nodeId)}, raw) : raw;
    const all=(d.trackPoints||[]); const it=all.find(q=>q.nodeId===${JSON.stringify(nodeId)} && q.active) || all.find(q=>q.nodeId===${JSON.stringify(nodeId)});
    const kind=it?it.kind:(Array.isArray(eff.path)&&eff.path.length>=2?'move':'fixed');
    let pt=null;
    if(it && it.pts && it.pts.length) pt = kind==='move' ? it.pts[it.pts.length-1] : it.pts[0];
    if(!pt) pt = (kind==='move'&&Array.isArray(eff.path)&&eff.path.length) ? [eff.path[eff.path.length-1][0],eff.path[eff.path.length-1][2]] : (eff.position?[eff.position[0],eff.position[2]]:null);
    if(!pt) return null;
    const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); const m=d.mapData;
    const minX=m.viewMinX??m.minX, maxX=m.viewMaxX??m.maxX, minZ=m.viewMinZ??m.minZ, maxZ=m.viewMaxZ??m.maxZ;
    const cx=(minX+maxX)/2, cz=(minZ+maxZ)/2, spanX=(maxX-minX)||1, spanZ=(maxZ-minZ)||1;
    let rx=(pt[0]-cx)/spanX, rz=(pt[1]-cz)/spanZ; const th=d.viewRot||0;
    if(th){ const c=Math.cos(th), s=Math.sin(th); const dx=c*rx-s*rz, dz=s*rx+c*rz; rx=dx; rz=dz; }
    return { x:rc.left+(0.5+rx*(1-0.12))*rc.width, y:rc.top+(0.5+rz*(1-0.12))*rc.height,
      worldPt:[pt[0],pt[1]], kind, rawPos:raw.position?[...raw.position]:null, rawPath:raw.path?raw.path.map(q=>[...q]):null,
      effPos:eff.position?[...eff.position]:null, effPath:eff.path?eff.path.map(q=>[...q]):null };
  })()`);
  const viewSnap = () => ev(`(()=>{const d=window._minimapDebug(); const m=d.mapData; return {nav:{zoom:d.viewNav.zoom,cx:d.viewNav.cx,cz:d.viewNav.cz,locked:d.viewNav.locked,baseSpan:d.viewNav.baseSpan,fixedSpan:d.viewNav.fixedSpan},rot:d.viewRot,src:d.viewRotSource,view:m?{minX:m.viewMinX,maxX:m.viewMaxX,minZ:m.viewMinZ,maxZ:m.viewMaxZ}:null};})()`);
  const triGeom = nodeId => ev(`(()=>{const tag=(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId===${JSON.stringify(nodeId)}); if(!tag) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); const m=document.getElementById('mmTnMinus').getBoundingClientRect(); const p=document.getElementById('mmTnPlus').getBoundingClientRect(); const wb=document.getElementById('mmTimeNudge').getBoundingClientRect(); const wrap=document.getElementById('minimapCanvasWrap').getBoundingClientRect(); return {tag:{left:rc.left+tag.x,right:rc.left+tag.x+tag.w,top:rc.top+tag.y,bottom:rc.top+tag.y+tag.h},minus:{left:m.left,right:m.right,top:m.top,bottom:m.bottom},plus:{left:p.left,right:p.right,top:p.top,bottom:p.bottom},wrap:{left:wb.left,right:wb.right,top:wb.top,bottom:wb.bottom,hidden:document.getElementById('mmTimeNudge').hidden},wrapBox:{left:wrap.left,right:wrap.right,top:wrap.top,bottom:wrap.bottom}};})()`);
  const nodesSnap = ids => ev(`(()=>{const p=window._cutPlayer; const out={}; for(const id of ${JSON.stringify(ids)}){ const n=p.findNode(id); if(!n) { out[id]=null; continue; } out[id]={pos:n.position?[...n.position]:null,path:n.path?n.path.map(q=>[...q]):null,time:n.time,duration:n.duration}; } return out;})()`);
  const midpoint = (tag, anchor) => ({ x: (tag.left + tag.right) / 2 - anchor.x, y: (tag.top + tag.bottom) / 2 - anchor.y });
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 290000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2500);
    const setup = await ev(`(()=>{
      const p = window._cutPlayer; p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [8,0,6]); p.addTrack('B', [8,0,6]);
      const a1 = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:0.2, label:'A挥手重合1' }, 0.5);
      const a2 = p.addNode('A', { type:'wave', duration:0.8, position:[8,0,6], facing:0.6, label:'A挥手重合2' }, 2.0);
      const a3 = p.addNode('A', { type:'wave', duration:0.8, position:[8,0,6], facing:1.0, label:'A挥手重合3' }, 4.0);
      const aMove = p.addNode('A', { type:'walk', duration:1.0, path:[[8,0,6],[10,0,6]], startFacing:0, endFacing:1.57, label:'A走过去' }, 6.0);
      const aAfter = p.addNode('A', { type:'wave', duration:1.0, position:[10,0,6], facing:0.4, label:'A到位同站' }, 7.2);
      const b1 = p.addNode('B', { type:'wave', duration:1.0, position:[8,0,6], facing:-0.3, label:'B同站重叠' }, 0.0);
      window._refreshAll(); p.seek(0.55); window._openMinimap(a1.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { a1:a1.id, a2:a2.id, a3:a3.id, aMove:aMove.id, aAfter:aAfter.id, b1:b1.id,
        same: p.findNode(a1.id).position[0]===p.findNode(a2.id).position[0] && p.findNode(a1.id).position[2]===p.findNode(b1.id).position[2] };
    })()`);
    await sleep(1450);
    ok(setup && setup.a1 && setup.same === true, 'S0 造场景：A 三个动作与 B 同点 [8,0,6] 重叠；A 移动 6.0s(8→10)+同站到位 7.2s（均非汇流）', JSON.stringify(setup));
    const idsOther = [setup.a2, setup.a3, setup.aAfter, setup.b1];
    const baseOthers = await nodesSnap(idsOther);
    const baseMove = (await nodesSnap([setup.aMove]))[setup.aMove];

    // ===== T1 重叠场景双击时间标签 =====
    const tag1 = await tagOfNode(setup.a1);
    ok(!!tag1, 'T1a 重叠点多动作下 a1 时间标签仍有独立排版盒', JSON.stringify(tag1));
    await dblclickAt(tag1.x, tag1.y, 480);
    const n1 = await nudgeState();
    const dbg1 = await ev(`(()=>{const d=window._minimapDebug(); return {tagSelected:d.tagSelected, status:document.getElementById('minimapStatus')?.textContent||'', pending:d.pending};})()`);
    const g1 = await triGeom(setup.a1);
    ok(n1.open === true && n1.nodeId === setup.a1 && n1.selected === true && dbg1.tagSelected && dbg1.tagSelected.nodeId === setup.a1 &&
       g1 && g1.wrap.hidden === false && g1.minus && g1.plus,
      'T1b 双击 a1 标签：进入选中态（timeNudge.selected/tagSelected=a1）、左右三角打开', JSON.stringify({ n1, dbg1, g: g1 && { minus: g1.minus, plus: g1.plus } }));

    // ===== T2/T3 拖选中标签：仅锚点移动 + 1:1 + 相对偏移恒定 + 视野不漂 =====
    const anch0 = await anchorInfo(setup.a1);
    const tag0 = await tagOfNode(setup.a1);
    const off0 = midpoint(tag0, anch0);
    const view0 = await viewSnap();
    const rawA1Before = (await nodesSnap([setup.a1]))[setup.a1];
    const DX = 56, DY = 34, STEPS = 8;
    let midSnap = null;
    await dragCapture(tag0.x, tag0.y, tag0.x + DX, tag0.y + DY, STEPS, 0.5, async ({ frac }) => {
      midSnap = await ev(`(()=>{const d=window._minimapDebug(); return {drag:d.dragState,tagSelected:d.tagSelected,pending:d.pending,nudge:window._mmTimeNudgeState(),view:d.viewNav, map:d.mapData?{minX:d.mapData.viewMinX,maxX:d.mapData.viewMaxX,minZ:d.mapData.viewMinZ,maxZ:d.mapData.viewMaxZ}:null};})()`);
      const am = await anchorInfo(setup.a1);
      const tm = await tagOfNode(setup.a1);
      const others = await nodesSnap(idsOther);
      midSnap = Object.assign(midSnap, { anch: am, tag: tm, others, frac });
      { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-timetag-drag-point-20261229.png'), Buffer.from(sh.result.data, 'base64')); }
    });
    const anchEnd = await anchorInfo(setup.a1);
    const tagEnd = await tagOfNode(setup.a1);
    const offEnd = midpoint(tagEnd, anchEnd);
    const viewEnd = await viewSnap();
    const afterRawA1 = (await nodesSnap([setup.a1]))[setup.a1];
    const pendAfter1 = await ev(`window._minimapDebug().pending`);
    const othersAfter1 = await nodesSnap(idsOther);
    const moveAfter1 = (await nodesSnap([setup.aMove]))[setup.aMove];
    ok(midSnap && midSnap.drag && midSnap.drag.via === 'tag' && midSnap.drag.nodeId === setup.a1 && midSnap.drag.moved === true &&
       midSnap.drag.kind === 'fixed' && midSnap.tagSelected && midSnap.tagSelected.nodeId === setup.a1,
      'T2a 按住选中标签拖动中：dragState.via=tag、nodeId=a1、kind=fixed、moved=true，选中态保持', JSON.stringify(midSnap && { drag: midSnap.drag, tagSelected: midSnap.tagSelected }));
    const dxMidPtr = DX * midSnap.frac, dyMidPtr = DY * midSnap.frac;
    const dxMidAnchor = midSnap.anch.x - anch0.x, dyMidAnchor = midSnap.anch.y - anch0.y;
    ok(near(dxMidAnchor, dxMidPtr, 1.5) && near(dyMidAnchor, dyMidPtr, 1.5),
      'T2b 拖动中人物点屏幕位移=指针位移（1:1 跟手，无台阶/打滑）',
      JSON.stringify({ ptr: [dxMidPtr, dyMidPtr], anchor: [dxMidAnchor, dyMidAnchor] }));
    const offMid = midpoint(midSnap.tag, midSnap.anch);
    ok(near(offMid.x, off0.x, 0.9) && near(offMid.y, off0.y, 0.9) && near(offEnd.x, off0.x, 0.9) && near(offEnd.y, off0.y, 0.9),
      'T2c 拖动中/松手后标签相对人物点屏幕偏移恒定（距离不跳变）',
      JSON.stringify({ off0, offMid, offEnd }));
    ok(JSON.stringify(midSnap.view) === JSON.stringify({ zoom: view0.nav.zoom, cx: view0.nav.cx, cz: view0.nav.cz, locked: true, baseSpan: midSnap.view.baseSpan, fixedSpan: view0.nav.fixedSpan }) || (midSnap.view.locked === true && midSnap.view.fixedSpan > 0),
      'T2d 拖动中视野进入手动锁定（fixedSpan>0），不再自动重算缩放', JSON.stringify({ before: view0.nav, mid: midSnap.view }));
    const sameViewExpr = (a, b) => !!a && !!b && near(a.minX, b.minX, 1e-6) && near(a.maxX, b.maxX, 1e-6) && near(a.minZ, b.minZ, 1e-6) && near(a.maxZ, b.maxZ, 1e-6);
    ok(sameViewExpr(viewEnd.view, view0.view),
      'T2e 松手后地图视野范围与拖前逐界相等（松手不跳画面）', JSON.stringify({ before: view0.view, end: viewEnd.view }));
    ok(JSON.stringify(midSnap.others) === JSON.stringify(baseOthers) && JSON.stringify(othersAfter1) === JSON.stringify(baseOthers) &&
       JSON.stringify(moveAfter1) === JSON.stringify(baseMove) &&
       JSON.stringify(afterRawA1) === JSON.stringify(rawA1Before),
      'T2f 其它重叠动作点/其它人物/未部署 raw 均原样：只暂存选中 a1 的位置',
      JSON.stringify({ midOthersChanged: JSON.stringify(midSnap.others) !== JSON.stringify(baseOthers), rawChanged: JSON.stringify(afterRawA1) !== JSON.stringify(rawA1Before) }));
    ok(pendAfter1 && pendAfter1[setup.a1] && pendAfter1[setup.a1].position && Object.keys(pendAfter1).length === 1 &&
       near(anchEnd.x - anch0.x, DX, 1.8) && near(anchEnd.y - anch0.y, DY, 1.8),
      'T3a 松手：pending 仅一项 {a1.position}，最终屏幕位移≈指针总位移',
      JSON.stringify({ pendingKeys: Object.keys(pendAfter1 || {}), dx: anchEnd.x - anch0.x, dy: anchEnd.y - anch0.y, pend: pendAfter1 }));

    // ===== T4 三角贴新标签 + 部署写回 =====
    const nAfterDrag = await nudgeState();
    const gAfterDrag = await triGeom(setup.a1);
    ok(nAfterDrag.open === true && nAfterDrag.selected === true && gAfterDrag && gAfterDrag.wrap.hidden === false &&
       gAfterDrag.minus.right <= gAfterDrag.tag.left + 13 && gAfterDrag.plus.left >= gAfterDrag.tag.right - 13,
      'T4a 松手后选中态与三角保持，三角贴到移动后的新标签两侧', JSON.stringify({ open: nAfterDrag.open, tag: gAfterDrag && gAfterDrag.tag, minus: gAfterDrag && gAfterDrag.minus, plus: gAfterDrag && gAfterDrag.plus }));
    await rectClick('#minimapDeploy'); await sleep(520);
    const rawAfterDeploy = await nodesSnap([setup.a1]);
    const pendAfterDeploy = await ev(`window._minimapDebug().pending`);
    const othersAfterDeploy = await nodesSnap(idsOther);
    const moveAfterDeploy = (await nodesSnap([setup.aMove]))[setup.aMove];
    ok(rawAfterDeploy[setup.a1].pos && near(rawAfterDeploy[setup.a1].pos[0], pendAfter1[setup.a1].position[0], 1e-6) &&
       near(rawAfterDeploy[setup.a1].pos[2], pendAfter1[setup.a1].position[2], 1e-6) &&
       Object.keys(pendAfterDeploy).length === 0 && JSON.stringify(othersAfterDeploy) === JSON.stringify(baseOthers) &&
       JSON.stringify(moveAfterDeploy) === JSON.stringify(baseMove),
      'T4b 点⚡部署：a1.position 写回 raw=pending 值、pending 清空，其它节点原样',
      JSON.stringify({ rawPos: rawAfterDeploy[setup.a1].pos, pending: pendAfterDeploy }));
    ok((await nudgeState()).open === true && (await nudgeState()).selected === true,
      'T4c 部署后选中态不丢（仍锁定 a1，可继续微调/拖动）', JSON.stringify(await nudgeState()));

    // ===== T5 其余点锁定 =====
    await clickAt(tagEnd.x, tagEnd.y, 300);   // 再点一下选中标签（不拖）：不应关闭选中
    const nClickSel = await nudgeState();
    const pendAfterClick = await ev(`Object.keys(window._minimapDebug().pending||{}).length`);
    ok(nClickSel.open === true && nClickSel.selected === true && pendAfterClick === 0,
      'T5a 选中态下单击选中标签本身：保持选中、不产生新暂存', JSON.stringify({ nClickSel, pendAfterClick }));
    const anchA2 = await anchorInfo(setup.a2);
    await dragCapture(anchA2.x, anchA2.y, anchA2.x + 44, anchA2.y + 24, 6, 0.5, null);
    const nLock = await nudgeState();
    const pendingLock = await ev(`window._minimapDebug().pending`);
    const dbgLock = await ev(`(()=>{const d=window._minimapDebug(); return {drag:d.dragState,tagSelected:d.tagSelected,status:document.getElementById('minimapStatus')?.textContent||''};})()`);
    const othersAfterLock = await nodesSnap(idsOther);
    ok(nLock.open === false && !dbgLock.tagSelected && !dbgLock.drag && Object.keys(pendingLock).length === 0 &&
       JSON.stringify(othersAfterLock) === JSON.stringify(baseOthers),
      'T5b 选中期间直接拖另一个重叠动作点 a2：本次被锁吞（只解除选中），无拖动/无暂存/节点不变',
      JSON.stringify({ nLock, dbgLock, pendingLock }));

    // ===== T6 旋转视角（对齐第三人称）下拖标签 =====
    const pipCv = await ev(`(()=>{const b=document.getElementById('pipCanvasB').getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2};})()`);
    await dragCapture(pipCv.x, pipCv.y, pipCv.x + 96, pipCv.y + 26, 7, 1, null);
    await dblclickAt(pipCv.x, pipCv.y, 560);
    const dRot = await ev(`window._minimapDebug()`);
    ok(dRot.viewRotSource === 'pip' && Math.abs(dRot.viewRot) > 0.05,
      'T6a 先对齐第三人称：主小地图进入旋转视角', JSON.stringify({ rot: dRot.viewRot, src: dRot.viewRotSource }));
    const tagA2Rot = await tagOfNode(setup.a2);
    await dblclickAt(tagA2Rot.x, tagA2Rot.y, 520);
    const nRot = await nudgeState();
    // 冻结排版下标签留在双击前原槽；这里读打开选中态后的冻结标签位置作为拖动抓取点
    const tagA2Drag = await tagOfNode(setup.a2);
    const anchA2R0 = await anchorInfo(setup.a2);
    const tagA2R0 = tagA2Drag;
    const offR0 = midpoint(tagA2R0, anchA2R0);
    const viewR0 = await viewSnap();
    const rawBeforeRot = await nodesSnap([setup.a1, setup.a2, setup.a3, setup.aMove, setup.aAfter, setup.b1]);
    const DX2 = -48, DY2 = 36, STEPS2 = 8;
    let midRot = null;
    await dragCapture(tagA2Drag.x, tagA2Drag.y, tagA2Drag.x + DX2, tagA2Drag.y + DY2, STEPS2, 0.5, async ({ frac }) => {
      const am = await anchorInfo(setup.a2); const tm = await tagOfNode(setup.a2);
      const db = await ev(`window._minimapDebug()`);
      midRot = { anch: am, tag: tm, frac, drag: db.dragState, view: db.viewNav, map: { minX: db.mapData.viewMinX, maxX: db.mapData.viewMaxX, minZ: db.mapData.viewMinZ, maxZ: db.mapData.viewMaxZ } };
    });
    const anchA2R1 = await anchorInfo(setup.a2);
    const viewR1 = await viewSnap();
    const pendR = await ev(`window._minimapDebug().pending`);
    const rawDuringRot = await nodesSnap([setup.a1, setup.a2, setup.a3, setup.aMove, setup.aAfter, setup.b1]);
    ok(nRot.open === true && nRot.nodeId === setup.a2 && nRot.selected === true && midRot && midRot.drag && midRot.drag.via === 'tag' && midRot.drag.nodeId === setup.a2,
      'T6b 旋转态双击 a2 标签并按住拖动：选中 a2 并进入 via=tag 拖动', JSON.stringify({ nRot: { open: nRot.open, nodeId: nRot.nodeId, selected: nRot.selected }, drag: midRot && midRot.drag }));
    const dxRotPtr = DX2 * midRot.frac, dyRotPtr = DY2 * midRot.frac;
    ok(near(midRot.anch.x - anchA2R0.x, dxRotPtr, 1.6) && near(midRot.anch.y - anchA2R0.y, dyRotPtr, 1.6) &&
       near(anchA2R1.x - anchA2R0.x, DX2, 2.0) && near(anchA2R1.y - anchA2R0.y, DY2, 2.0),
      'T6c 旋转态拖动仍 1:1 跟手（屏幕位移=指针位移，含视角逆变换）',
      JSON.stringify({ ptrMid: [dxRotPtr, dyRotPtr], anchMid: [midRot.anch.x - anchA2R0.x, midRot.anch.y - anchA2R0.y], end: [anchA2R1.x - anchA2R0.x, anchA2R1.y - anchA2R0.y] }));
    const offRM = midpoint(midRot.tag, midRot.anch);
    const tagA2R1 = await tagOfNode(setup.a2); const offR1 = midpoint(tagA2R1, anchA2R1);
    ok(near(offRM.x, offR0.x, 1.0) && near(offRM.y, offR0.y, 1.0) && near(offR1.x, offR0.x, 1.0) && near(offR1.y, offR0.y, 1.0),
      'T6d 旋转态标签相对人物点屏幕偏移仍恒定', JSON.stringify({ offR0, offRM, offR1 }));
    ok(sameViewExpr(midRot.map, viewR0.view) && sameViewExpr(viewR1.view, viewR0.view),
      'T6e 旋转态拖动中/松手后视野逐界不变（不因点移动缩放漂移）', JSON.stringify({ before: viewR0.view, end: viewR1.view }));
    ok(pendR && pendR[setup.a2] && pendR[setup.a2].position && Object.keys(pendR).length === 1 && near(pendR[setup.a2].position[0], anchA2R1.worldPt[0], 0.08) && near(pendR[setup.a2].position[2], anchA2R1.worldPt[1], 0.08),
      'T6f 旋转态只暂存 a2.position，其世界坐标与拖动后锚点一致', JSON.stringify(pendR));
    const rawDuringRotMap = rawDuringRot;
    ok(JSON.stringify(rawDuringRotMap) === JSON.stringify(rawBeforeRot),
      'T6g 旋转态拖动/未部署期间所有 raw 节点保持不变（含 a1/a3/move/B）', JSON.stringify({ changed: Object.keys(rawBeforeRot).filter(k => JSON.stringify(rawDuringRotMap[k]) !== JSON.stringify(rawBeforeRot[k])) }));
    await rectClick('#minimapDeploy'); await sleep(480);
    const rawAfterRotDeploy = await nodesSnap([setup.a2]);
    ok(rawAfterRotDeploy[setup.a2].pos && near(rawAfterRotDeploy[setup.a2].pos[0], pendR[setup.a2].position[0], 1e-6) && near(rawAfterRotDeploy[setup.a2].pos[2], pendR[setup.a2].position[2], 1e-6),
      'T6h 部署：a2.position 写回 raw', JSON.stringify(rawAfterRotDeploy));

    // ===== T7 移动动作：只移动终点、不联动同站固定动作 =====
    await keyAt('Escape', 'Escape', 27);   // 先解除 a2 选中
    await ev(`(()=>{const p=window._cutPlayer; const tr=p.tracks.find(t=>t.id==='A'); const seg=p.occupyingNodeAt? null:null; window._openMinimap('${setup.aMove}','A'); return true;})()`);
    await sleep(800);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`); await sleep(480);
    const tagMove0 = await tagOfNode(setup.aMove);
    ok(!!tagMove0 && near(tagMove0.time, 6.0, 0.06), 'T7a 找到移动动作 aMove 的时间标签（6.0s，位于终点 [10,0,6]）', JSON.stringify(tagMove0));
    const rawMoveBefore = await nodesSnap([setup.aMove, setup.aAfter, setup.a1, setup.a2, setup.a3, setup.b1]);
    await dblclickAt(tagMove0.x, tagMove0.y, 520);
    const nM = await nudgeState();
    const anchM0 = await anchorInfo(setup.aMove);
    const tagM0 = await tagOfNode(setup.aMove);
    await dragCapture(tagM0.x, tagM0.y, tagM0.x + 38, tagM0.y + 24, 7, 1, null);
    const pendM = await ev(`window._minimapDebug().pending`);
    const rawMoveDuring = await nodesSnap([setup.aMove, setup.aAfter, setup.a1, setup.a2, setup.a3, setup.b1]);
    ok(nM.open === true && nM.nodeId === setup.aMove && nM.selected === true,
      'T7b 双击移动动作标签：进入选中态', JSON.stringify({ open: nM.open, nodeId: nM.nodeId, selected: nM.selected }));
    const pm = pendM && pendM[setup.aMove];
    ok(pm && pm.path && pm.path.length === 2 && Math.abs(pm.path[0][0] - 8) < 1e-6 && Math.abs(pm.path[0][2] - 6) < 1e-6 &&
       (Math.abs(pm.path[1][0] - 10) > 0.05 || Math.abs(pm.path[1][2] - 6) > 0.05) && !pendM[setup.aAfter],
      'T7c 拖移动动作标签：pending 只有 aMove.path=[原起点→新终点]，起点不变、不联动同站 aAfter',
      JSON.stringify({ pendingKeys: Object.keys(pendM || {}), pm, afterPending: pendM && pendM[setup.aAfter] }));
    ok(JSON.stringify(rawMoveDuring) === JSON.stringify(rawMoveBefore),
      'T7d 拖动未部署期间 raw 全部不变（aAfter 仍在 [10,0,6]）',
      JSON.stringify({ afterRaw: rawMoveDuring[setup.aAfter], beforeRaw: rawMoveBefore[setup.aAfter] }));
    await rectClick('#minimapDeploy'); await sleep(520);
    const deployedMove = await nodesSnap([setup.aMove, setup.aAfter]);
    ok(deployedMove[setup.aMove].path && Math.abs(deployedMove[setup.aMove].path[1][0] - pm.path[1][0]) < 1e-6 &&
       deployedMove[setup.aMove].path[0][0] === 8 && deployedMove[setup.aAfter].pos[0] === 10 && deployedMove[setup.aAfter].pos[2] === 6,
      'T7e 部署后移动动作终点写回、起点仍 8、同站固定动作 aAfter 保持原位置（严格单点）',
      JSON.stringify(deployedMove));

    // ===== T8 选中态下 ◀/▶ 时间微调仍直写；Esc 只解除选中 =====
    const nBeforePlus = await nudgeState();
    const posBeforePlus = (await nodesSnap([setup.aMove]))[setup.aMove];
    await rectClick('#mmTnPlus'); await sleep(520);
    const nAfterPlus = await nudgeState();
    const posAfterPlus = (await nodesSnap([setup.aMove]))[setup.aMove];
    const pendAfterPlus = await ev(`window._minimapDebug().pending`);
    ok(nBeforePlus.open === true && nAfterPlus.open === true && nAfterPlus.selected === true &&
       near(nAfterPlus.time, nBeforePlus.time + 0.1, 0.011) &&
       JSON.stringify(posAfterPlus.path) === JSON.stringify(posBeforePlus.path) &&
       near(posAfterPlus.duration, posBeforePlus.duration, 1e-6) && Object.keys(pendAfterPlus).length === 0,
      'T8a 选中态点 ▶：时间 6.0→6.1s 直写、duration 与路径位置不变、不产生 pending、选中保持',
      JSON.stringify({ before: nBeforePlus.time, after: nAfterPlus.time, dur: posAfterPlus.duration, pending: pendAfterPlus }));
    await keyAt('Escape', 'Escape', 27);
    const escEnd = await ev(`({nudge:window._mmTimeNudgeState().open, selected:window._mmTimeNudgeState().selected, tagSelected:window._minimapDebug().tagSelected, map:window._isMinimapOpen()})`);
    ok(escEnd.nudge === false && escEnd.selected === false && !escEnd.tagSelected && escEnd.map === true,
      'T8b Esc 解除选中/收起三角，小地图仍打开', JSON.stringify(escEnd));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
  } catch (e) { console.log('FATAL ' + String(e && e.stack || e)); fail++; }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();