/**
 * P311-minimap-timetag-freeze-inplace.cjs —— 2026-12-29
 * 小地图「双击选中时间标签：原地冻结整组标签排版，不跳到头像下方/不改一串标签顺序」真机判据（无头 Edge CDP 真鼠标）：
 *   T1 焦点在 a2（大字标签）时双击非焦点小字标签 a1：a1 进入选中态后排版原地冻结（位置/字号/所有同点标签相对顺序完全不变）
 *   T2 ◀/▶ 时间微调只改文字与时间，冻结槽位左上角不动、三角仍贴当前标签两侧
 *   T3 拖选中标签：标签与人物点 1:1 同向移动、相对偏移恒定；其余标签保持冻结原位不重排
 *   T4 Esc 解除选中后释放冻结，恢复正常焦点排版（a1 回到焦点大字形态）
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9485;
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
  const profile = path.join(os.tmpdir(), 'voxel-p311-freeze-' + Date.now());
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
  const nudgeState = () => ev(`window._mmTimeNudgeState()`);
  const tagsSnap = ids => ev(`(()=>{
    const rc=document.getElementById('minimapCanvas').getBoundingClientRect();
    const all=(window.__mmTimeTagRects||[]);
    const out={};
    for(const id of ${JSON.stringify(ids)}){
      const r=all.find(q=>q.nodeId===id);
      if(!r){ out[id]=null; continue; }
      out[id]={ nodeId:id, x:r.x, y:r.y, w:r.w, h:r.h, fs:r.fs, ax:r.ax, ay:r.ay, time:r.time, text:r.text,
        left:rc.left+r.x, top:rc.top+r.y, right:rc.left+r.x+r.w, bottom:rc.top+r.y+r.h,
        cx:rc.left+r.x+r.w/2, cy:rc.top+r.y+r.h/2 };
    }
    return out;
  })()`);
  const anchorInfo = nodeId => ev(`(()=>{
    const p=window._cutPlayer; const d=window._minimapDebug();
    const raw=p.findNode(${JSON.stringify(nodeId)}); if(!raw) return null;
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
    return { x:rc.left+(0.5+rx*(1-0.12))*rc.width, y:rc.top+(0.5+rz*(1-0.12))*rc.height, worldPt:[pt[0],pt[1]], kind };
  })()`);
  const triGeom = nodeId => ev(`(()=>{const tag=(window._minimapDebug().timeTagRects||[]).find(r=>r.nodeId===${JSON.stringify(nodeId)}); if(!tag) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); const m=document.getElementById('mmTnMinus').getBoundingClientRect(); const p=document.getElementById('mmTnPlus').getBoundingClientRect(); const wb=document.getElementById('mmTimeNudge').getBoundingClientRect(); return {tag:{left:rc.left+tag.x,right:rc.left+tag.x+tag.w,top:rc.top+tag.y,bottom:rc.top+tag.y+tag.h},minus:{left:m.left,right:m.right,top:m.top,bottom:m.bottom},plus:{left:p.left,right:p.right,top:p.top,bottom:p.bottom},wrap:{hidden:document.getElementById('mmTimeNudge').hidden,left:wb.left,right:wb.right,top:wb.top,bottom:wb.bottom}};})()`);
  const sameRect = (a, b, tol = 1.5) => !!a && !!b && near(a.x, b.x, tol) && near(a.y, b.y, tol) && near(a.w, b.w, tol) && near(a.h, b.h, tol) && near(a.fs, b.fs, 0.01);
  const midOf = (tag, anch) => ({ x: (tag.left + tag.right) / 2 - anch.x, y: (tag.top + tag.bottom) / 2 - anch.y });
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 220000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2500);
    const setup = await ev(`(()=>{
      const p = window._cutPlayer; p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [8,0,6]); p.addTrack('B', [8,0,6]);
      const a1 = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:0.2, label:'A挥手1' }, 0.5);
      const a2 = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:0.6, label:'A挥手2' }, 2.0);
      const a3 = p.addNode('A', { type:'wave', duration:1.0, position:[8,0,6], facing:1.0, label:'A挥手3' }, 4.0);
      const b1 = p.addNode('B', { type:'wave', duration:1.0, position:[8,0,6], facing:-0.3, label:'B重叠' }, 0.0);
      window._refreshAll(); p.seek(2.2); window._openMinimap(a2.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { a1:a1.id, a2:a2.id, a3:a3.id, b1:b1.id };
    })()`);
    await sleep(1450);
    const ids = [setup.a1, setup.a2, setup.a3];
    const pre = await tagsSnap(ids);
    const dbg0 = await ev(`(()=>{const d=window._minimapDebug(); return {curNodeId:d.curNodeId, tagSelected:d.tagSelected, tagFrozen:d.tagFrozen};})()`);
    ok(!!pre[setup.a1] && near(pre[setup.a1].fs, 10, 0.01) && !!pre[setup.a2] && near(pre[setup.a2].fs, 12, 0.01),
      'S0 造场景：A 三个固定动作同点重叠，焦点在 a2（大字 fs12），a1/a3 为同点小字标签（fs10）',
      JSON.stringify({ pre, dbg0 }));
    const preIdsByTop = ids.slice().sort((x, y) => pre[x].top - pre[y].top);
    ok(new Set(preIdsByTop).size === 3 && preIdsByTop[0] !== preIdsByTop[2],
      'S1 选中前同站三个标签分槽不重叠且顺序可辨', JSON.stringify({ preIdsByTop, tops: preIdsByTop.map(id => pre[id].top) }));

    // ===== T1 双击非焦点小字标签 a1 =====
    await dblclickAt(pre[setup.a1].cx, pre[setup.a1].cy, 560);
    const n1 = await nudgeState();
    const dbg1 = await ev(`(()=>{const d=window._minimapDebug(); return {tagSelected:d.tagSelected, tagFrozen:d.tagFrozen, tagFrozenCount:d.tagFrozenCount, curNodeId:d.curNodeId};})()`);
    const post = await tagsSnap(ids);
    const g1 = await triGeom(setup.a1);
    ok(n1.open === true && n1.nodeId === setup.a1 && n1.selected === true && dbg1.tagSelected && dbg1.tagSelected.nodeId === setup.a1 && dbg1.tagFrozen === true && dbg1.tagFrozenCount >= 3,
      'T1a 双击非焦点小字标签 a1：进入选中态并启用整组标签冻结快照（tagFrozen=true）',
      JSON.stringify({ n1, dbg1 }));
    ok(sameRect(post[setup.a1], pre[setup.a1]), 'T1b 选中标签 a1 原地不动：位置/宽高/字号 10 与双击前逐项一致（不跳到头像下方变大字）',
      JSON.stringify({ before: pre[setup.a1] && { x: pre[setup.a1].x, y: pre[setup.a1].y, w: pre[setup.a1].w, h: pre[setup.a1].h, fs: pre[setup.a1].fs }, after: post[setup.a1] && { x: post[setup.a1].x, y: post[setup.a1].y, w: post[setup.a1].w, h: post[setup.a1].h, fs: post[setup.a1].fs } }));
    const allStable = ids.every(id => sameRect(post[id], pre[id]));
    ok(allStable, 'T1c 整组同点标签（a1/a2/a3）排版全部原地冻结，无一因焦点切换/避让栈重排',
      JSON.stringify({ diff: ids.filter(id => !sameRect(post[id], pre[id])).map(id => ({ id, pre: pre[id], post: post[id] })) }));
    const postIdsByTop = ids.slice().sort((x, y) => post[x].top - post[y].top);
    const rankBefore = Object.fromEntries(preIdsByTop.map((id, i) => [id, i]));
    const rankAfter = Object.fromEntries(postIdsByTop.map((id, i) => [id, i]));
    ok(JSON.stringify(postIdsByTop) === JSON.stringify(preIdsByTop) && ids.every(id => rankBefore[id] === rankAfter[id]),
      'T1d 重叠标签串的上下顺序保持原样（不跳来跳去）', JSON.stringify({ before: preIdsByTop, after: postIdsByTop }));
    ok(g1 && g1.wrap.hidden === false && g1.minus.right <= g1.tag.left + 13 && g1.plus.left >= g1.tag.right - 13 &&
       g1.minus.right > g1.tag.left - 60 && g1.plus.left < g1.tag.right + 60,
      'T1e ◀/▶ 三角围在原位冻结的小字标签左右两侧（不贴到别处/头像下列）',
      JSON.stringify({ tag: g1 && g1.tag, minus: g1 && g1.minus, plus: g1 && g1.plus }));
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'mm-timetag-freeze-inplace-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // ===== T2 时间微调：文字/时间更新，冻结槽位与三角仍稳定 =====
    await rectClick('#mmTnPlus'); await sleep(480);
    const n2 = await nudgeState();
    const postPlus = await tagsSnap(ids);
    const g2 = await triGeom(setup.a1);
    ok(n2.open === true && n2.selected === true && near(n2.time, 0.6, 0.011) && postPlus[setup.a1] && /0\.6/.test(postPlus[setup.a1].text || '') &&
       near(postPlus[setup.a1].x, pre[setup.a1].x, 1.5) && near(postPlus[setup.a1].y, pre[setup.a1].y, 1.5) && near(postPlus[setup.a1].fs, pre[setup.a1].fs, 0.01),
      'T2a 选中态点 ▶：a1 时间 0.5→0.6s、标签文字更新，左上角槽位与字号保持原位不动',
      JSON.stringify({ before: pre[setup.a1], after: postPlus[setup.a1], time: n2.time }));
    ok(g2 && g2.wrap.hidden === false && g2.minus.right <= g2.tag.left + 13 && g2.plus.left >= g2.tag.right - 13 &&
       sameRect(postPlus[setup.a2], pre[setup.a2]) && sameRect(postPlus[setup.a3], pre[setup.a3]),
      'T2b 时间变化后三角仍贴当前标签左右，其余标签继续冻结原位', JSON.stringify({ g2, a2: postPlus[setup.a2], a3: postPlus[setup.a3] }));
    await rectClick('#mmTnMinus'); await sleep(480);
    const n2b = await nudgeState();
    const postMinus = await tagsSnap(ids);
    ok(n2b.open === true && n2b.selected === true && near(n2b.time, 0.5, 0.011) && sameRect(postMinus[setup.a1], pre[setup.a1]),
      'T2c 再点 ◀ 回到 0.5s：标签排版与双击前逐项一致', JSON.stringify({ time: n2b.time, a1: postMinus[setup.a1] }));

    // ===== T3 拖选中标签 =====
    const anch0 = await anchorInfo(setup.a1);
    const tag0 = await tagsSnap([setup.a1]).then(s => s[setup.a1]);
    const off0 = midOf(tag0, anch0);
    const DX = 46, DY = 28, STEPS = 8;
    let midSnap = null;
    await dragCapture(tag0.cx, tag0.cy, tag0.cx + DX, tag0.cy + DY, STEPS, 0.5, async ({ frac }) => {
      const db = await ev(`window._minimapDebug()`);
      const am = await anchorInfo(setup.a1);
      const tm = (await tagsSnap(ids))[setup.a1];
      const others = await tagsSnap([setup.a2, setup.a3]);
      midSnap = { frac, drag: db.dragState, tagSelected: db.tagSelected, tagFrozen: db.tagFrozen, anch: am, tag: tm, others };
    });
    const anch1 = await anchorInfo(setup.a1);
    const tag1 = (await tagsSnap(ids))[setup.a1];
    const off1 = midOf(tag1, anch1);
    const postDrag = await tagsSnap(ids);
    const pend1 = await ev(`window._minimapDebug().pending`);
    ok(midSnap && midSnap.drag && midSnap.drag.via === 'tag' && midSnap.drag.nodeId === setup.a1 && midSnap.drag.moved === true && midSnap.tagFrozen === true && midSnap.tagSelected && midSnap.tagSelected.nodeId === setup.a1,
      'T3a 按住原地冻结的小字标签拖动：dragState.via=tag，选中/冻结均保持',
      JSON.stringify(midSnap && { drag: midSnap.drag, tagSelected: midSnap.tagSelected, tagFrozen: midSnap.tagFrozen }));
    const offMid = midOf(midSnap.tag, midSnap.anch);
    const dxPtr = DX * midSnap.frac, dyPtr = DY * midSnap.frac;
    ok(near(midSnap.anch.x - anch0.x, dxPtr, 1.6) && near(midSnap.anch.y - anch0.y, dyPtr, 1.6) &&
       near(midSnap.tag.cx - tag0.cx, dxPtr, 1.8) && near(midSnap.tag.cy - tag0.cy, dyPtr, 1.8) &&
       near(offMid.x, off0.x, 1.0) && near(offMid.y, off0.y, 1.0) && near(off1.x, off0.x, 1.0) && near(off1.y, off0.y, 1.0),
      'T3b 拖标签：人物点与标签同向、屏幕位移 1:1 跟手，拖动中/松手后相对偏移恒定',
      JSON.stringify({ ptrMid: [dxPtr, dyPtr], anchMid: [midSnap.anch.x - anch0.x, midSnap.anch.y - anch0.y], tagMid: [midSnap.tag.cx - tag0.cx, midSnap.tag.cy - tag0.cy], off0, offMid, off1 }));
    ok(sameRect(midSnap.others[setup.a2], pre[setup.a2], 1.0) && sameRect(midSnap.others[setup.a3], pre[setup.a3], 1.0) &&
       sameRect(postDrag[setup.a2], pre[setup.a2], 1.0) && sameRect(postDrag[setup.a3], pre[setup.a3], 1.0),
      'T3c 拖动中/松手后其余同点标签保持冻结原位，不跟着重排',
      JSON.stringify({ midA2: midSnap.others[setup.a2], midA3: midSnap.others[setup.a3] }));
    ok(pend1 && pend1[setup.a1] && pend1[setup.a1].position && Object.keys(pend1).length === 1 && postDrag[setup.a1] && near(postDrag[setup.a1].x - pre[setup.a1].x, DX, 2.2) && near(postDrag[setup.a1].y - pre[setup.a1].y, DY, 2.2),
      'T3d 松手：仅暂存 a1.position，标签槽位随人物点一起同步位移指针总量',
      JSON.stringify({ pendingKeys: Object.keys(pend1 || {}), tagDelta: postDrag[setup.a1] ? [postDrag[setup.a1].x - pre[setup.a1].x, postDrag[setup.a1].y - pre[setup.a1].y] : null }));

    // ===== T4 Esc 释放冻结、恢复焦点排版 =====
    await keyAt('Escape', 'Escape', 27);
    await sleep(260);
    const nEnd = await nudgeState();
    const dbgEnd = await ev(`(()=>{const d=window._minimapDebug(); return {tagSelected:d.tagSelected, tagFrozen:d.tagFrozen, tagFrozenCount:d.tagFrozenCount};})()`);
    const postEsc = await tagsSnap(ids);
    ok(nEnd.open === false && nEnd.selected === false && !dbgEnd.tagSelected && dbgEnd.tagFrozen === false && dbgEnd.tagFrozenCount === 0,
      'T4a Esc 解除选中并释放冻结快照（tagFrozen=false）', JSON.stringify({ nEnd, dbgEnd }));
    ok(postEsc[setup.a1] && near(postEsc[setup.a1].fs, 12, 0.01),
      'T4b 释放后 a1 回归正常焦点大字标签排版（fs12），无残留冻结', JSON.stringify({ a1: postEsc[setup.a1] && { fs: postEsc[setup.a1].fs, x: postEsc[setup.a1].x, y: postEsc[setup.a1].y } }));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
  } catch (e) { console.log('FATAL ' + String(e && e.stack || e)); fail++; }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (failures.length) { failures.forEach(f => console.log('  ✗ ' + f)); process.exit(3); }
  process.exit(0);
})();