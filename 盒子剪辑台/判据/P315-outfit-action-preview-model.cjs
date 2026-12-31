/**
 * P315-outfit-action-preview-model.cjs —— 2026-12-29
 * 换装面板「单人动作预览（联动服装 / 三态 / 皮肤）」独立模特台真机判据：
 *   T1 未播放（characterMgr 为空）也直接有模特；独立 scene，不在 player.scene/characterMgr；外观同源 MC 全装
 *   T2 待机/挥手/走路按钮直接驱动模特动作（挥手循环、走路原地且腿在动），不依赖 playPose/播放态角色
 *   T3 面板改素体 female：模特挂外部素体在 preview scene，走路自动切 walking_female，仍原地
 *   T4 面板改 soldier 全装/半装/无装、换肤：模特同源联动、外挂壳都在 preview scene、旧模特清理干净
 *   T5 切换轨道 B：模特外观跟随 B；播放态 A 角色另在场景远处移动，不影响模特位置/场景
 *   T6 无人物轨道：仍显示默认模特且无残留模型
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9493;
const URL = 'http://localhost:5010/cut-player.html';
const EV_DIR = path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); } };
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p315-actionpreview-' + Date.now());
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
  const waitFor = async (expr, timeout = 7000, step = 150) => { const t = Date.now(); while (Date.now() - t < timeout) { const v = await ev(expr); if (v) return v; await sleep(step); } return await ev(expr); };
  const dbg = () => ev(`window.__cpPreview && window.__cpPreview.getDebug ? window.__cpPreview.getDebug() : null`);
  const clickPose = p => ev(`(()=>{const b=document.querySelector('#cpPoseSeg .outfit-btn[data-pose="${p}"]'); if(!b) return false; b.click(); return true;})()`);
  const clickOutfit = n => ev(`(()=>{const b=document.querySelector('#cpOutfitSeg .outfit-seg-btn[data-outfit="${n}"]'); if(!b) return false; b.click(); return true;})()`);
  const setSel = async (id, val) => ev(`(()=>{const s=document.getElementById(${JSON.stringify(id)}); if(!s) return null; s.value=${JSON.stringify(val)}; s.dispatchEvent(new Event('change',{bubbles:true})); return s.value;})()`);
  const shotClip = async name => {
    const r = await ev(`(()=>{const w=document.getElementById('cpPreviewWrap'); if(!w) return null; const b=w.getBoundingClientRect(); return {x:b.x,y:b.y,width:b.width,height:b.height};})()`);
    if (!r || !r.width || !r.height) return false;
    const sh = await send('Page.captureScreenshot', { format: 'png', clip: { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 } });
    if (sh && sh.result && sh.result.data) { fs.writeFileSync(path.join(EV_DIR, name), Buffer.from(sh.result.data, 'base64')); return true; }
    return false;
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 200000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2800);

    // ---------- S0 建 A/B 两条轨道：A=MC 全装 hero；B=无装 hero。此时不播放、不生成任何播放态角色 ----------
    const setup = await ev(`(()=>{
      const p=window._cutPlayer; p.stop(); p.tailDuration=2.0;
      p.tracks.length=0; p.cameraTrack.nodes=[];
      if(Array.isArray(p.subtitles)) p.subtitles.length=0;
      if(Array.isArray(p.effects)) p.effects.length=0;
      p.addTrack('A',[16,0,2]);
      const a=p.tracks.find(t=>t.id==='A'); a.skin='hero'; a.garment='mc'; a.outfitState=0; a.armorWorn=true; a.body='auto';
      p.addNode('A',{type:'wave',label:'甲',duration:0.4,position:[16,0,2],facing:0.2},0);
      p.addTrack('B',[18,0,4]);
      const b=p.tracks.find(t=>t.id==='B'); b.skin='hero'; b.garment='none'; b.outfitState=2; b.armorWorn=false; b.body='auto';
      p.addNode('B',{type:'idle',label:'乙',duration:0.4,position:[18,0,4],facing:0.1},0);
      window._refreshAll();
      document.querySelector('.sidebar-tab[data-tab="outfit"]').click();
      if(window.__cpOutfitPanel) window.__cpOutfitPanel.refresh();
      return {tracks:p.tracks.map(t=>t.id), chars:p.characterMgr.characters.size};
    })()`);
    ok(setup && setup.tracks.join(',') === 'A,B' && setup.chars === 0, 'S0 准备 A/B 两条轨道且全程未播放（characterMgr=0）', JSON.stringify(setup));
    const d1 = await waitFor(`(()=>{const d=window.__cpPreview&&window.__cpPreview.getDebug&&window.__cpPreview.getDebug(); return (d&&d.hasModel&&d.armorKind==='mc'&&d.armorMc&&d.armorMeshes>=12&&d.visible)?d:null;})()`, 6000);
    ok(!!d1 && d1.ready === true && d1.inPreviewScene === true && d1.inPlayerScene === false && d1.inCharacterMgr === false && d1.sceneModelCount === 1,
      'T1a 未播放也直接生成独立模特：在自己的 preview scene，不在 player.scene / characterMgr', JSON.stringify(d1));
    ok(!!d1 && d1.boundTrackId === 'A' && d1.skinName === 'hero' && d1.garment === 'mc' && d1.outfitState === 0 && d1.body === 'auto' && d1.armorKind === 'mc' && d1.armorMc === true && d1.armorMeshes >= 12,
      'T1b 模特外观同源联动轨道 A：hero + MC 外壳 + 全装，MC 分段网格齐全', JSON.stringify(d1));
    ok(!!d1 && /模特预览/.test(d1.hint) && /轨道 A/.test(d1.hint) && /待机/.test(d1.hint) && !/播放一次|尚未生成|角色尚未生成|没有姿势预览接口/.test(d1.hint),
      'T1c 预览提示是模特台口径，不再要求播放一次/播放态角色', d1 && d1.hint);
    ok(!!d1 && d1.canvas.cssW > 120 && d1.canvas.cssH > 150 && d1.canvas.w >= d1.canvas.cssW && d1.canvas.h >= d1.canvas.cssH,
      'T1d 预览 canvas 已按面板尺寸实际渲染（非 0×0/隐藏空帧）', d1 && d1.canvas);
    await sleep(300); await shotClip('preview-model-idle-20261229.png');
    const idleArm = (await dbg()).leftArmRot;

    // ---------- T2 姿势按钮：挥手循环（无需 playPose / 播放态） ----------
    ok(await clickPose('wave'), 'T2a 点击「挥手」按钮');
    await sleep(600);
    const dw = await dbg();
    const waveArmDiff = !!(dw && idleArm && dw.leftArmRot && (Math.abs(dw.leftArmRot[0]-idleArm[0])>0.15 || Math.abs(dw.leftArmRot[1]-idleArm[1])>0.15 || Math.abs(dw.leftArmRot[2]-idleArm[2])>0.15));
    ok(dw && dw.pose === 'wave' && dw.base === 'idle' && dw.overlay === 'waving' && dw.overlayWeight > 0.25 && waveArmDiff,
      'T2b 未播放时挥手也能直接驱动模特：overlay=waving、权重>0.25、左臂关节实际抬起', JSON.stringify({ pose: dw && dw.pose, base: dw && dw.base, overlay: dw && dw.overlay, w: dw && dw.overlayWeight, arm: dw && dw.leftArmRot, idleArm }));
    const btnWaveActive = await ev(`!!document.querySelector('#cpPoseSeg .outfit-btn[data-pose="wave"].active')`);
    const poseStatTxt = await ev(`document.getElementById('cpPoseStat')?.textContent || ''`);
    ok(btnWaveActive && /模特预览/.test(poseStatTxt) && /挥手/.test(poseStatTxt), 'T2c 姿势按钮高亮与状态行切换为挥手模特预览', JSON.stringify({ btnWaveActive, poseStatTxt }));
    await shotClip('preview-model-wave-20261229.png');
    const fullShot = await send('Page.captureScreenshot', { format: 'png' });
    if (fullShot && fullShot.result && fullShot.result.data) fs.writeFileSync(path.join(EV_DIR, 'preview-model-panel-wave-20261229.png'), Buffer.from(fullShot.result.data, 'base64'));
    // 2.4s 一次性挥手结束后应自动重播（2.95s 循环）
    await sleep(2650);
    const dw2 = await dbg();
    ok(dw2 && dw2.pose === 'wave' && dw2.overlay === 'waving' && dw2.overlayWeight > 0.2 && dw2.poseT < 1.5,
      'T2d 挥手 2.4s 播完后自动进入下一轮（poseT 已重置且 overlay 仍为 waving）', JSON.stringify({ poseT: dw2 && dw2.poseT, overlay: dw2 && dw2.overlay, w: dw2 && dw2.overlayWeight }));

    // ---------- T2e 走路：原地踏步、腿实际在动 ----------
    await clickPose('walk'); await sleep(260);
    const dk1 = await dbg(); await sleep(260); const dk2 = await dbg();
    const legMoves = !!(dk1 && dk2 && dk1.leftLegRot && dk2.leftLegRot && (Math.abs(dk1.leftLegRot[0]-dk2.leftLegRot[0])>0.03 || Math.abs(dk1.leftArmRot[0]-dk2.leftArmRot[0])>0.03));
    ok(dk1 && dk2 && dk1.pose === 'walk' && (dk1.base === 'walking' || dk1.base === 'walking_female') && dk1.moving === true && legMoves &&
      dk1.position.join(',') === '0,0,0' && dk2.position.join(',') === '0,0,0' && dk2.inPreviewScene === true,
      'T2e 走路预览：状态机进 walking、四肢持续摆动、位置锁定原点（模特原地踏步）', JSON.stringify({ base: dk1 && dk1.base, moving: dk1 && dk1.moving, p1: dk1 && dk1.position, p2: dk2 && dk2.position, l1: dk1 && dk1.leftLegRot, l2: dk2 && dk2.leftLegRot }));
    await shotClip('preview-model-walk-20261229.png');

    // ---------- T3 素体 female：挂到 preview scene，走路自动切 walking_female ----------
    await setSel('cpBodySelect', 'female');
    const dff = await waitFor(`(()=>{const d=window.__cpPreview.getDebug(); return (d.hasBody&&d.bodyKind==='female'&&d.gait==='female'&&d.base==='walking_female'&&d.hasArmor&&d.armorKind==='mc')?d:null;})()`, 10000);
    const dffNow = dff || await dbg();
    ok(!!dff && dff.pose === 'walk' && dff.moving === true && dff.bodyParent === 'preview' && dff.inPreviewScene === true && dff.position.join(',') === '0,0,0' && dff.body === 'female',
      'T3 female 素体：外部素体挂在 preview scene；走路自动切 walking_female，仍锁定原点且 MC 重挂', JSON.stringify(dffNow && { pose: dffNow.pose, body: dffNow.body, bodyKind: dffNow.bodyKind, bodyParent: dffNow.bodyParent, gait: dffNow.gait, base: dffNow.base, poseGait: dffNow.poseGait, lastGait: dffNow.lastGait, reenterCount: dffNow.reenterCount, moving: dffNow.moving, pos: dffNow.position, armorKind: dffNow.armorKind, hasArmor: dffNow.hasArmor, armorMc: dffNow.armorMc, armorMeshes: dffNow.armorMeshes }));

    // ---------- T4 待机 + soldier 全装/半装/无装 + 换肤 ----------
    await clickPose('idle'); await sleep(450);
    const di = await dbg();
    ok(di && di.pose === 'idle' && di.base === 'idle' && !di.overlay && di.moving === false && di.position.join(',') === '0,0,0' && di.inPreviewScene === true,
      'T4a 待机：退出动作与位移，回 idle，模特仍在原位', JSON.stringify({ pose: di && di.pose, base: di && di.base, overlay: di && di.overlay, moving: di && di.moving, pos: di && di.position }));

    await setSel('cpArmorSelect', 'soldier');
    const ds = await waitFor(`(()=>{const d=window.__cpPreview.getDebug(); return (d.hasArmor&&d.armorKind==='soldier'&&!d.armorMc&&d.armorParent==='preview'&&d.garment==='soldier'&&d.outfitState===0)?d:null;})()`, 7000);
    ok(!!ds && ds.sceneModelCount === 1 && ds.inPreviewScene === true && ds.inPlayerScene === false,
      'T4b 面板切 soldier 全装：真盔甲挂在 preview scene（非 player.scene），模特外观同步', JSON.stringify(ds && { armorKind: ds.armorKind, armorParent: ds.armorParent, garment: ds.garment, outfitState: ds.outfitState, sceneModelCount: ds.sceneModelCount, skin: ds.skinName }));

    await clickOutfit(1); await sleep(300);
    const dh = await dbg();
    ok(dh && dh.outfitState === 1 && dh.garment === 'soldier' && dh.hasArmor === true && dh.armorKind === 'soldier',
      'T4c 面板切半装(1)：soldier 仍穿着，模特三态同步', JSON.stringify({ outfitState: dh && dh.outfitState, hasArmor: dh && dh.hasArmor, armorKind: dh && dh.armorKind }));
    await clickOutfit(2); await sleep(300);
    const dn = await dbg();
    ok(dn && dn.outfitState === 2 && dn.garment === 'soldier' && dn.hasArmor === false && dn.armorParent === null,
      'T4d 面板切无装(2)：模特真实脱甲，garment 选择保留', JSON.stringify({ outfitState: dn && dn.outfitState, garment: dn && dn.garment, hasArmor: dn && dn.hasArmor, armorParent: dn && dn.armorParent }));
    await clickOutfit(0); await sleep(400);

    const skinPick = await ev(`(()=>{const s=document.getElementById('cpSkinSelect'); if(!s) return null; const cur=s.value; const opt=[...s.options].find(o=>o.value&&o.value!=='hero'&&o.value!==cur); if(!opt) return null; s.value=opt.value; s.dispatchEvent(new Event('change',{bubbles:true})); return {value:s.value,text:opt.textContent};})()`);
    const dsk = await waitFor(`(()=>{const d=window.__cpPreview.getDebug(); return (d.skinName===${JSON.stringify(skinPick && skinPick.value)}&&d.hasArmor&&d.armorKind==='soldier'&&d.armorParent==='preview'&&d.sceneModelCount===1)?d:null;})()`, 7000);
    ok(!!skinPick && !!dsk && dsk.inPreviewScene === true && dsk.inPlayerScene === false,
      'T4e 面板换肤：模特重建/更新后 skinName 跟随，soldier 盔甲仍挂 preview scene、旧模特无残留', JSON.stringify({ skinPick, d: dsk && { skin: dsk.skinName, armorKind: dsk.armorKind, armorParent: dsk.armorParent, sceneModelCount: dsk.sceneModelCount } }));

    // ---------- T5 切轨道 B + 播放态真身隔离 ----------
    await setSel('outfitTrackSelect', 'B');
    const db = await waitFor(`(()=>{const d=window.__cpPreview.getDebug(); return (d.boundTrackId==='B'&&d.garment==='none'&&d.outfitState===2&&!d.hasArmor&&d.body==='auto'&&!d.hasBody&&d.skinName==='hero')?d:null;})()`, 7000);
    ok(!!db && db.sceneModelCount === 1 && db.inPreviewScene === true && /轨道 B/.test(db.hint),
      'T5a 轨道下拉切到 B：模特同步 B 的无装/auto/hero 外观，提示与模型仍绑定正确', JSON.stringify(db && { bound: db.boundTrackId, garment: db.garment, outfitState: db.outfitState, hasArmor: db.hasArmor, body: db.body, hasBody: db.hasBody, skin: db.skinName, hint: db.hint }));

    const liveSpawn = await ev(`(()=>{const p=window._cutPlayer; const live=p.characterMgr.spawn('A','hero',[40,15,40],null,{skinExplicit:true}); live.garment='soldier'; live.outfitState=0; live.applyOutfit(); if(window.__cpBody&&window.__cpBody.syncChar) window.__cpBody.syncChar(live,'auto'); if(window.__cpArmor&&window.__cpArmor.sync) window.__cpArmor.sync({id:'A',garment:'soldier',armorWorn:true}); live.group.position.set(42,15,41); return {chars:p.characterMgr.characters.size, livePos:[live.group.position.x,live.group.position.y,live.group.position.z]};})()`);
    await sleep(500);
    const dIso = await dbg();
    ok(liveSpawn && liveSpawn.chars === 1 && dIso && dIso.boundTrackId === 'B' && dIso.inPreviewScene === true && dIso.inPlayerScene === false && dIso.inCharacterMgr === false && dIso.position.join(',') === '0,0,0' && dIso.sceneModelCount === 1,
      'T5b 播放态真身生成在远处（A@42,15,41）后，预览模特仍在 preview scene 原点，两张皮彻底隔离', JSON.stringify({ live: liveSpawn, preview: dIso && { bound: dIso.boundTrackId, pos: dIso.position, inPreviewScene: dIso.inPreviewScene, inPlayerScene: dIso.inPlayerScene, inCharacterMgr: dIso.inCharacterMgr } }));

    // ---------- T6 无人物轨道：仍显示默认模特且仅一个 ----------
    const clearTracks = await ev(`(()=>{const p=window._cutPlayer; p.tracks.length=0; if(window.__cpOutfitPanel) window.__cpOutfitPanel.refresh(); if(window.__cpPreview) window.__cpPreview.setTrack(null); return true;})()`);
    const dEmpty = await waitFor(`(()=>{const d=window.__cpPreview.getDebug(); return (d&&!d.boundTrackId&&d.hasModel&&d.skinName==='hero'&&d.garment==='none'&&d.outfitState===2&&!d.hasArmor&&d.sceneModelCount===1)?d:null;})()`, 5000);
    ok(clearTracks && !!dEmpty && /默认模特/.test(dEmpty.hint) && dEmpty.inPreviewScene === true,
      'T6 无人物轨道时仍展示默认 hero 模特（像模特台一样可用），且仅保留一个模型', JSON.stringify(dEmpty && { bound: dEmpty.boundTrackId, skin: dEmpty.skinName, garment: dEmpty.garment, outfitState: dEmpty.outfitState, hint: dEmpty.hint, count: dEmpty.sceneModelCount }));

    ok(exs.length === 0, 'E 全程零 JS 异常', exs.join(' | '));
  } catch (e) {
    fail++; failures.push('FATAL: ' + (e && e.stack || e)); console.log('✗ FATAL', e && e.stack || e);
  } finally {
    clearTimeout(dog);
    console.log(`结果: P315 ${pass}/${fail}`);
    console.log(JSON.stringify({ pass, fail, failures }));
    try { ws.close(); } catch (e) {}
    try { edge.kill(); } catch (e) {}
    process.exit(fail ? 1 : 0);
  }
})();