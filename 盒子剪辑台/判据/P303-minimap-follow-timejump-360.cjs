/**
 * P303-minimap-follow-timejump-360.cjs —— 2026-12-29
 * 覆盖本轮三项小地图优化：
 *   F* 右上角联动复选框：拖动一个角色位置时，同时间点以它为目标的角色朝向实时跟随（只转视角不动位置）；
 *      关闭不联动；显式朝向覆盖优先且不被派生值写脏 pending。
 *   T* 点击其他时间点的位置标签（含文字盒）：同步主播放器/行动轨迹/PIP/当前人物位置点，视野不还原；
 *      有未部署暂存时弹窗（部署并跳转 / 丢弃并跳转 / 取消），无暂存不弹窗。
 *   A* 移动动作朝向 360° 连续：任意角拖拽 + ←→ 1° 微调（不再 4 向吸附）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9472;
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
const norm = a => ((a * 180 / Math.PI) % 360 + 360) % 360;
const nearDeg = (a, b, tol) => { const d = Math.abs(norm(a) - b); return Math.min(d, 360 - d) <= tol; };

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p303-follow-' + PORT);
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
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(45);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(280);
  };
  const dragFromTo = async (x0, y0, x1, y1, release = true) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0, button: 'none', buttons: 0 });
    await sleep(35);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(70);
    for (let k = 1; k <= 5; k++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * k / 5, y: y0 + (y1 - y0) * k / 5, button: 'left', buttons: 1 });
      await sleep(45);
    }
    await sleep(140);
    if (release) {
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(360);
    }
  };
  const keyAt = async (key, code, vk, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
    await sleep(200);
  };
  const wheelAt = async (x, y, dy) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
    await sleep(300);
  };
  const dbg = () => ev(`window._minimapDebug()`);
  const pending = () => ev(`(()=>{const d=window._minimapDebug(); return d.pending;})()`);
  const clickTab = async (ch) => {
    const info = await ev(`(()=>{const el=document.getElementById('minimapCharTabs'); const bs=el?[...el.querySelectorAll('button')]:[]; const norm=s=>(s||'').replace(/\\s+/g,''); const b=bs.find(x=>norm(x.textContent).includes('人物${ch}')); if(b){b.click(); return {ok:true, ids:bs.map(x=>norm(x.textContent))};} return {ok:false, hasEl:!!el, html:el?el.innerHTML.slice(0,200):null, texts:bs.map(x=>norm(x.textContent))};})()`);
    await sleep(320); return info;
  };
  const tagRectOf = (time) => ev(`(()=>{const d=window._minimapDebug(); const r=(d.timeTagRects||[]).find(q=>Math.abs(q.time-${time})<0.12 && q.nodeId); if(!r) return null; const rc=document.getElementById('minimapCanvas').getBoundingClientRect(); return { x: rc.left+r.x+r.w/2, y: rc.top+r.y+r.h/2, w:r.w, h:r.h, nodeId:r.nodeId, time:r.time, text:r.text };})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 290000);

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
      p.addTrack('hero', [12,0,4]);
      p.addTrack('villager', [6,0,12]);
      const aFace = p.addNode('A', { type:'face', duration:2, position:[12,0,4], target:'B' }, 1.0);
      const aWave = p.addNode('A', { type:'wave', duration:2, position:[18,0,4], facing:0.4 }, 4.0);
      const bP1 = p.addNode('B', { type:'wave', duration:1.5, position:[6,0,12] }, 1.0);
      const bWalk = p.addNode('B', { type:'walk', duration:2, path:[[6,0,12],[10,0,8]] }, 3.0);
      const bP2 = p.addNode('B', { type:'wave', duration:1.5, position:[14,0,10] }, 5.5);
      window._refreshAll();
      p.seek(1.0);
      window._openMinimap(aFace.id, 'A');
      setTimeout(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click();}, 420);
      return { aFace:aFace.id, aWave:aWave.id, bP1:bP1.id, bWalk:bWalk.id, bP2:bP2.id };
    })()`);
    await sleep(1300);
    ok(setup && setup.aFace && setup.aWave && setup.bP1 && setup.bWalk, 'S0 造场景（A face target=B @12,4 + A wave @18,4；B 固定/移动/固定）', JSON.stringify(setup));
    // 锁定视野：未锁定时地图会按点位自动 fit，拖到边缘过程中视野重算会让指针世界坐标漂移（真实用户先缩放后拖也不应漂）。
    const lockScr = await ev(`window._minimapToScreen(12,4)`);
    await wheelAt(lockScr.x, lockScr.y, -420);
    await sleep(220);

    // ===== F1 联动开关存在 + 初始派生朝向 =====
    const f0 = await dbg();
    const aPt0 = (f0.trackPoints || []).find(q => q.nodeId === setup.aFace);
    const der0 = (f0.derivedFacings || []).find(q => q.nodeId === setup.aFace);
    const subA0 = await ev(`(()=>{const e=window._EDIT_CHARS&&window._EDIT_CHARS.get('A'); return e&&e.char&&e.char.group?e.char.group.rotation.y:null;})()`);
    ok(f0.followEnabled === true, 'F1a 联动开关默认启用', JSON.stringify(f0.followEnabled));
    ok(!!der0 && nearDeg(der0.angle, 323.13, 2), 'F1b A 的 face 节点初始派生朝向往 B(6,12)：≈-36.9°/323.1°', JSON.stringify(der0));
    ok(!!aPt0 && nearDeg(aPt0.facing, 323.13, 2) && aPt0.facingCount === 12, 'F1c A 点位渲染朝向与派生值同源（face 仍固定12向盘）', JSON.stringify(aPt0 && { f: aPt0.facing, c: aPt0.facingCount }));
    ok(subA0 != null && nearDeg(subA0, 323.13, 2), 'F1d 编辑态替身 A 朝向同源（PIP/3D 预览跟随）', JSON.stringify(subA0));

    // ===== F2 拖动 B 位置 → A 实时转向（只转视角，不写 pending）=====
    const tabB = await clickTab('B');
    ok(tabB && tabB.ok, 'F2a 切到人物 B 页签', JSON.stringify(tabB));
    const bScr0 = await ev(`window._minimapToScreen(6,12)`);
    // 目标 z=13.5 保持在当前缩放视野内（toWorld 对视野外沿有夹取保护，不能拿边界 padding 里的坐标做跟手断言）
    const bScr1 = await ev(`window._minimapToScreen(12,13.5)`);
    await dragFromTo(bScr0.x, bScr0.y, bScr1.x, bScr1.y);
    const f2 = await dbg();
    const der2 = (f2.derivedFacings || []).find(q => q.nodeId === setup.aFace);
    const aPt2 = (f2.trackPoints || []).find(q => q.nodeId === setup.aFace);
    const subA2 = await ev(`(()=>{const e=window._EDIT_CHARS&&window._EDIT_CHARS.get('A'); return e&&e.char&&e.char.group?e.char.group.rotation.y:null;})()`);
    const pend2 = await pending();
    const tgtPos = await ev(`(()=>{const n=window._effectiveNodeOf('${setup.bP1}', window._cutPlayer.findNode('${setup.bP1}')); return n?n.position:null;})()`);
    const pend2Detail = await ev(`(()=>{const p=window._cutPlayer; const d=window._minimapDebug().pending; const o={}; for(const k in d){const n=p.findNode(k); o[k]={type:n&&n.type,char:p.nodeCharacterId(k),pos:d[k].position||null};} return o;})()`);
    const pendKeys = Object.keys(pend2 || {});
    const pendChars = pendKeys.map(k => pend2Detail[k] && pend2Detail[k].char);
    const bPosNow = pend2 && pend2[setup.bP1] && pend2[setup.bP1].position;
    ok(pendKeys.includes(setup.bP1) && !pend2[setup.aFace] && pendChars.every(c => c === 'B'),
      'F2b 拖动 B 只暂存 B 轨改动（含保持路线笔直的邻接移动段）；A 的 face 节点不被写脏', JSON.stringify({ detail: pend2Detail }));
    ok(bPosNow && near(bPosNow[0], 12, 0.6) && near(bPosNow[2], 13.5, 0.6),
      'F2b2 B 固定点拖到 (12,13.5) 附近（锁定视野后跟手）', JSON.stringify(bPosNow));
    ok(!!der2 && nearDeg(der2.angle, 0, 3) && nearDeg(aPt2 && aPt2.facing, 0, 3),
      'F2c B 拖到 (≈12,≈13.5) 后 A 派生朝向实时转到正下/0°（对准 B）', JSON.stringify({ der: der2 && der2.deg, pt: aPt2 && norm(aPt2.facing), bpos: tgtPos }));
    ok(subA2 != null && nearDeg(subA2, 0, 3), 'F2d 编辑态替身 A 随拖动实时转向（PIP 同步）', JSON.stringify(subA2 && norm(subA2)));

    // 再拖到 B (16,4) → A 应≈90°；然后关闭开关 → A 回落存储朝向 0，替身也复位
    const bStart2 = await ev(`window._minimapToScreen(${bPosNow[0]}, ${bPosNow[2]})`);
    const bScr2 = await ev(`window._minimapToScreen(16,4)`);
    await dragFromTo(bStart2.x, bStart2.y, bScr2.x, bScr2.y);
    const f3 = await dbg();
    const der3 = (f3.derivedFacings || []).find(q => q.nodeId === setup.aFace);
    const bPos2 = f3.pending && f3.pending[setup.bP1] && f3.pending[setup.bP1].position;
    ok(!!der3 && nearDeg(der3.angle, 90, 8),
      'F3a B 再拖到 (≈16,≈4) ⇒ A 派生朝向 ≈90°（连续跟随，不是一次性）', JSON.stringify({ der: der3, bPos2 }));

    const toggled = await ev(`(()=>{const cb=document.getElementById('mmFollowToggle'); if(!cb) return null; cb.click(); return cb.checked;})()`);
    await sleep(420);
    const f4 = await dbg();
    const aPt4 = (f4.trackPoints || []).find(q => q.nodeId === setup.aFace);
    const subA4 = await ev(`(()=>{const e=window._EDIT_CHARS&&window._EDIT_CHARS.get('A'); return e&&e.char&&e.char.group?e.char.group.rotation.y:null;})()`);
    ok(toggled === false && f4.followEnabled === false && (f4.derivedFacings || []).length === 0,
      'F3b 取消勾选后联动停用（derivedFacings 为空）', JSON.stringify({ checked: toggled, en: f4.followEnabled, der: f4.derivedFacings && f4.derivedFacings.length }));
    ok(aPt4 && nearDeg(aPt4.facing, 0, 1) && subA4 != null && nearDeg(subA4, 0, 1),
      'F3c 关闭联动后 A 回到节点存储朝向=0（替身同步复位，不残留 90°）', JSON.stringify({ pt: aPt4 && norm(aPt4.facing), sub: subA4 != null ? norm(subA4) : null }));

    // 关闭状态拖 B 到新位置，A 不应跟随
    const bStart3 = await ev(`window._minimapToScreen(${(bPos2)[0]}, ${(bPos2)[2]})`);
    const bScr3 = await ev(`window._minimapToScreen(8,13)`);
    await dragFromTo(bStart3.x, bStart3.y, bScr3.x, bScr3.y);
    const f5 = await dbg();
    const aPt5 = (f5.trackPoints || []).find(q => q.nodeId === setup.aFace);
    ok((f5.derivedFacings || []).length === 0 && aPt5 && nearDeg(aPt5.facing, 0, 1),
      'F3d 关闭联动时移动 B：A 朝向保持 0，不联动', JSON.stringify({ der: f5.derivedFacings, facing: aPt5 && norm(aPt5.facing) }));

    // 重新开启联动
    const toggledOn = await ev(`(()=>{const cb=document.getElementById('mmFollowToggle'); if(!cb) return null; cb.click(); return cb.checked;})()`);
    await sleep(420);
    const f6 = await dbg();
    const der6 = (f6.derivedFacings || []).find(q => q.nodeId === setup.aFace);
    ok(toggledOn === true && f6.followEnabled === true && !!der6, 'F3e 重新勾选后联动恢复', JSON.stringify({ checked: toggledOn, der: der6 && der6.deg }));

    // ===== F4 显式朝向覆盖优先：手动调 A 朝向后，再拖 B 不覆盖 A =====
    await clickTab('A');
    const aScr = await ev(`window._minimapToScreen(12,4)`);
    await dragFromTo(aScr.x + 34, aScr.y, aScr.x, aScr.y - 34);   // 沿固定环拖到正上 ≈180°
    const pendF4 = await pending();
    const manualFacing = pendF4 && pendF4[setup.aFace] && pendF4[setup.aFace].facing;
    ok(manualFacing != null && nearDeg(manualFacing, 180, 3), 'F4a 手动在 A 朝向环拖到正上 ⇒ 暂存 facing≈180°（显式覆盖）', JSON.stringify(pendF4 && pendF4[setup.aFace]));
    await clickTab('B');
    const bPos3 = (await pending())[setup.bP1].position;
    const bStart4 = await ev(`window._minimapToScreen(${bPos3[0]}, ${bPos3[2]})`);
    const bScr4 = await ev(`window._minimapToScreen(12,13.5)`);
    await dragFromTo(bStart4.x, bStart4.y, bScr4.x, bScr4.y);   // 把 B 拖到 A 正下方：若不覆盖会变成 0°
    await sleep(220);
    const f7 = await dbg();
    const der7 = (f7.derivedFacings || []).find(q => q.nodeId === setup.aFace);
    const aPt7 = (f7.trackPoints || []).find(q => q.nodeId === setup.aFace);
    ok(!der7 && aPt7 && nearDeg(aPt7.facing, 180, 3),
      'F4b 已有显式朝向覆盖时不再派生；拖动 B 后 A 仍保持 180°（覆盖优先）', JSON.stringify({ der: der7, facing: aPt7 && norm(aPt7.facing) }));

    // ===== T1 标签点击：无待处理时直接同步；有暂存时弹窗 =====
    // 视野此前已用滚轮锁定；记录当前视野，验证后续跳转不“还原视野”
    await clickTab('A');
    const viewBefore = (await dbg()).viewNav;

    const tag4 = await tagRectOf(4.0);
    const tagDump = await ev(`(()=>{const d=window._minimapDebug(); return { active:d.activeCharId, cur:d.curNodeId, rects:(d.timeTagRects||[]).map(r=>({n:r.nodeId,t:r.time,x:Math.round(r.x),y:Math.round(r.y)})), draws:d.timeTagDraws&&{total:d.timeTagDraws.total,byChar:d.timeTagDraws.byChar,texts:d.timeTagDraws.texts} };})()`);
    ok(!!tag4 && tag4.w > 10 && tag4.h > 8, 'T1a 时间标签命中盒已记录且含真实排版尺寸（画哪里点哪里）', JSON.stringify({ tag4, tagDump }));
    // 有暂存（A facing 180 + B 位置）→ 点 4.0 标签先弹窗
    const tNowBefore = await ev(`window._cutPlayer.timeline.currentTime`);
    await clickAt(tag4.x, tag4.y);
    await sleep(260);
    const m1 = await ev(`window._mmCommitModalState()`);
    const tAfterModal = await ev(`window._cutPlayer.timeline.currentTime`);
    const modalVisible1 = await ev(`(()=>{const m=document.getElementById('mmCommitModal'); return !!m && !m.hidden && getComputedStyle(m).display!=='none';})()`);
    ok(m1 && m1.open === true && modalVisible1, 'T1b 有未部署暂存时点其他时间点标签 → 弹窗出现', JSON.stringify(m1));
    ok(near(tAfterModal, tNowBefore, 0.03), 'T1c 弹窗期间时间不跳（等待用户选择）', JSON.stringify({ before: tNowBefore, after: tAfterModal }));
    // 取消
    await ev(`document.getElementById('mmCommitCancel').click(); true`);
    await sleep(280);
    const m2 = await ev(`window._mmCommitModalState()`);
    const tAfterCancel = await ev(`window._cutPlayer.timeline.currentTime`);
    const pendAfterCancel = await pending();
    ok(m2 && m2.open === false && near(tAfterCancel, tNowBefore, 0.03) && pendAfterCancel && Object.keys(pendAfterCancel).length >= 2,
      'T1d 取消：弹窗关闭、留在原时间点、暂存保留', JSON.stringify({ m2, t: tAfterCancel, keys: Object.keys(pendAfterCancel||{}) }));

    // 再点标签 → 部署并跳转
    await clickAt(tag4.x, tag4.y);
    await sleep(260);
    const modal2 = await ev(`window._mmCommitModalState()`);
    ok(modal2 && modal2.open === true, 'T1e 取消后再次点同一标签，弹窗可再次打开（不会误触关闭浮层/清空暂存）', JSON.stringify(modal2));
    await ev(`document.getElementById('mmCommitDeploy').click(); true`);
    await sleep(720);
    const tDeploy = await ev(`(()=>{const p=window._cutPlayer; return { t:p.timeline.currentTime, open:window._isMinimapOpen(), debug:window._minimapDebug(), curTime:(document.getElementById('curTime')||{}).textContent, subA:(()=>{const e=window._EDIT_CHARS&&window._EDIT_CHARS.get('A'); return e?e.nodeId:null;})(), nodeA:p.findNode('${setup.aFace}'), view: window._minimapDebug().viewNav };})()`);
    const pendAfterDeploy = await pending();
    ok(pendAfterDeploy && Object.keys(pendAfterDeploy).length === 0, 'T2a 部署并跳转后暂存清空', JSON.stringify(pendAfterDeploy));
    ok(tDeploy.open === true, 'T2a2 部署跳转后小地图仍保持打开', JSON.stringify(tDeploy.open));
    ok(near(tDeploy.t, 4.0, 0.06) && tDeploy.debug.curNodeId === setup.aWave && near(parseFloat(tDeploy.curTime), 4.0, 0.15),
      'T2b 跳转到 4.0s A wave：当前动作/主播放器/时间读数全部同步', JSON.stringify({ t: tDeploy.t, cur: tDeploy.debug.curNodeId, curTime: tDeploy.curTime }));
    ok(tDeploy.subA === setup.aWave, 'T2c 编辑态替身切到目标动作（PIP/右侧两小窗同步）', JSON.stringify(tDeploy.subA));
    ok(tDeploy.nodeA && nearDeg(tDeploy.nodeA.facing, 180, 3), 'T2d 部署写回显式朝向覆盖（A face.facing≈180°）', JSON.stringify(tDeploy.nodeA && tDeploy.nodeA.facing));
    ok(viewBefore && tDeploy.view && near(tDeploy.view.zoom, viewBefore.zoom, 1e-3) && near(tDeploy.view.cx, viewBefore.cx, 1e-3) && near(tDeploy.view.cz, viewBefore.cz, 1e-3) && tDeploy.view.locked === true,
      'T2e 跳转不还原/不重置视野（zoom/cx/cz/locked 保持）', JSON.stringify({ before: viewBefore, after: tDeploy.view }));
    ok(tDeploy.debug.commitModal && tDeploy.debug.commitModal.open === false, 'T2f 弹窗已关闭', JSON.stringify(tDeploy.debug.commitModal));

    // 无暂存时点 1.0 标签 → 不弹窗直接跳
    const tag1 = await tagRectOf(1.0);
    await clickAt(tag1.x, tag1.y);
    await sleep(520);
    const tNoPend = await ev(`(()=>{const p=window._cutPlayer; return { t:p.timeline.currentTime, cur:window._minimapDebug().curNodeId, modal:window._mmCommitModalState().open, view:window._minimapDebug().viewNav };})()`);
    ok(tNoPend.modal === false && near(tNoPend.t, 1.0, 0.06) && tNoPend.cur === setup.aFace,
      'T3a 无暂存时点 1.0 标签：不弹窗直接跳并选中 A face', JSON.stringify(tNoPend));
    ok(viewBefore && near(tNoPend.view.zoom, viewBefore.zoom, 1e-3) && tNoPend.view.locked === true,
      'T3b 无暂存标签跳转同样保持视野', JSON.stringify(tNoPend.view));

    // ===== T4 丢弃并跳转：用真实拖动制造待暂存，再点 4.0 标签 → 丢弃 =====
    const aScr2 = await ev(`window._minimapToScreen(12,4)`);
    const aScr3 = await ev(`window._minimapToScreen(15,7)`);
    await dragFromTo(aScr2.x, aScr2.y, aScr3.x, aScr3.y);
    const pendT4 = await pending();
    ok(pendT4 && pendT4[setup.aFace] && pendT4[setup.aFace].position, 'T4a 再拖 A 位置产生暂存', JSON.stringify(pendT4));
    const tag4b = await tagRectOf(4.0);
    await clickAt(tag4b.x, tag4b.y);
    await sleep(220);
    await ev(`document.getElementById('mmCommitDiscard').click(); true`);
    await sleep(620);
    const tDiscard = await ev(`(()=>{const p=window._cutPlayer; const n=p.findNode('${setup.aFace}'); return { t:p.timeline.currentTime, cur:window._minimapDebug().curNodeId, pos:n?n.position:null, pending:Object.keys(window._minimapDebug().pending||{}), modal:window._mmCommitModalState().open };})()`);
    ok(tDiscard.pending.length === 0 && tDiscard.modal === false && near(tDiscard.t, 4.0, 0.06) && tDiscard.cur === setup.aWave,
      'T4b 丢弃并跳转：暂存清空并跳到 4.0s', JSON.stringify(tDiscard));
    ok(tDiscard.pos && near(tDiscard.pos[0], 12, 0.05) && near(tDiscard.pos[2], 4, 0.05),
      'T4c 丢弃的拖动未写回落盘节点（A face.position 仍 [12,4]）', JSON.stringify(tDiscard.pos));

    // ===== A1 移动动作 360° 连续：B walk 终点环任意角 + ←→ 1° =====
    await clickTab('B');
    const bTag3 = await tagRectOf(3.0);
    ok(!!bTag3, 'A1a B 的 3.0 标签命中盒存在', JSON.stringify(bTag3));
    await clickAt(bTag3.x, bTag3.y);
    await sleep(420);
    const endScr = await ev(`window._minimapToScreen(10,8)`);
    const Rm = 28;
    // 从右侧(90°)拖到 37° 方向
    await dragFromTo(endScr.x + Rm, endScr.y, endScr.x + Math.sin(37 * D2R) * Rm, endScr.y + Math.cos(37 * D2R) * Rm, false);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endScr.x + Math.sin(37 * D2R) * Rm, y: endScr.y + Math.cos(37 * D2R) * Rm, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(360);
    const pA1 = await pending();
    const ef0 = pA1 && pA1[setup.bWalk] && pA1[setup.bWalk].endFacing;
    ok(ef0 != null && nearDeg(ef0, 37, 3), 'A1b 移动终点环拖到 37°：360° 连续写入 endFacing≈37°（不吸附 4 向槽）', JSON.stringify({ deg: ef0 != null ? norm(ef0) : null, pend: pA1 && pA1[setup.bWalk] }));
    // 单击环打开盘（不拖），← 逆时针 1° 后 Enter 确定
    await clickAt(endScr.x + Math.sin(ef0) * Rm, endScr.y + Math.cos(ef0) * Rm);
    await sleep(300);
    const feA = await ev(`(()=>{const d=window._minimapDebug(); return d.facingEdit;})()`);
    const curDegBefore = feA && typeof feA.current === 'number' ? norm(feA.current) : null;
    await keyAt('ArrowLeft', 'ArrowLeft', 37);
    const feA2 = await ev(`(()=>{const d=window._minimapDebug(); return d.facingEdit;})()`);
    const feExpect = curDegBefore != null ? (Math.round((curDegBefore + 1 + 360) % 360 * 10) / 10) : null;
    ok(!!feA && feA.count === 360 && !!feA2 && feA2.hoverDeg != null && near(feExpect, feA2.hoverDeg, 0.3),
      'A1c 移动朝向盘 count=360；← 逆时针微调 1°（' + (curDegBefore != null ? curDegBefore.toFixed(1) : 'null') + '°→' + (feA2 && feA2.hoverDeg) + '°）',
      JSON.stringify({ current: feA && feA.current, curDegBefore, before: feA && feA.hoverDeg, after: feA2 && feA2.hoverDeg }));
    await keyAt('Enter', 'Enter', 13);
    await sleep(320);
    const pA2 = await pending();
    const ef1 = pA2 && pA2[setup.bWalk] && pA2[setup.bWalk].endFacing;
    ok(ef1 != null && nearDeg(ef1, 38, 3) && nearDeg(ef1, 37, 3), 'A1d Enter 提交 1° 微调（endFacing≈38°，连续可调）', JSON.stringify(ef1 != null ? norm(ef1) : null));
    // 清理本次 walk 暂存（不影响后续断言）
    await ev(`window._revertPendingEdits && window._revertPendingEdits(); true`);
    await sleep(200);

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 4)));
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