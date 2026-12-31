/**
 * P314-pip-outfit-skin-parity.cjs —— 2026-12-29
 * 小地图「主画面实况」PIP A 与播放态服装/皮肤同源真机判据（无头 Edge CDP）：
 *   T1 播放态真身按 garment=mc/outfit=0 穿 MC 外壳后，小地图编辑替身同源穿上（皮肤/三态/盔甲/素体状态一致、素体同样隐藏）
 *   T2 换装面板改服装（mc/soldier）与三态（0全装/2无装）即时同步到编辑替身，无装真实脱甲
 *   T3 换装面板改皮肤：替身 skinName 跟随，重建后 MC 外壳仍挂上新替身
 *   T4 换装面板改素体 female→auto：替身手替身挂/摘外部素体，清理无残留
 *   T5 关闭小地图：替身清理，scene 不残留 __editChar / mcOutfitWrapper，真身恢复可见
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9492;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); } };
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p314-pipoutfit-' + Date.now());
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
  const waitFor = async (expr, timeout = 6000, step = 150) => { const t = Date.now(); while (Date.now() - t < timeout) { const v = await ev(expr); if (v) return v; await sleep(step); } return await ev(expr); };
  const liveInfo = () => ev(`(()=>{const c=window._cutPlayer.characterMgr.get('A'); if(!c) return null; const aw=c.__cpArmorWrapper||null; let vis=0,total=0; if(c._skinParts) Object.values(c._skinParts).forEach(list=>(list||[]).forEach(m=>{total++; if(m&&m.visible) vis++;})); return {skinName:c.skinName||null,garment:c.garment||'none',outfitState:c.outfitState,body:c.body||'auto',armorKind:c.__cpArmorKind||null,hasArmor:!!aw,armorMc:!!(aw&&aw.userData&&aw.userData.mc),armorMeshes:(aw&&aw.userData&&aw.userData.mcMeshes)?aw.userData.mcMeshes.length:0,placeholderForcedHidden:!!c.placeholderForcedHidden,visibleSkin:vis,totalSkin:total,bodyKind:c.__cpBodyKind||null,hasBody:!!c.__cpBodyWrapper};})()`);
  const editInfo = () => ev(`(()=>{const l=window._editCharsDebug().list; return l[0]||null;})()`);
  const sameLook = (a, b) => {
    if (!a || !b) return false;
    const keys = ['skinName', 'garment', 'outfitState', 'body', 'armorKind', 'hasArmor', 'armorMc', 'armorMeshes', 'placeholderForcedHidden', 'visibleSkin', 'totalSkin'];
    return keys.every(k => {
      const av = (k === 'skinName') ? (a.skinName !== undefined ? a.skinName : a.skin) : a[k];
      const bv = (k === 'skinName') ? (b.skinName !== undefined ? b.skinName : b.skin) : b[k];
      return av === bv;
    });
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 180000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(2800);

    // ---------- S0 场景：A 轨单节点，轨道先设 mc 全装；按播放态同一套钩子造真身 ----------
    const setup = await ev(`(()=>{
      const p=window._cutPlayer; p.stop(); p.tailDuration=2.0;
      p.tracks.length=0; p.cameraTrack.nodes=[];
      if(Array.isArray(p.subtitles)) p.subtitles.length=0;
      if(Array.isArray(p.effects)) p.effects.length=0;
      p.addTrack('A',[16,0,2]);
      const tr=p.tracks.find(t=>t.id==='A');
      tr.skin='hero'; tr.garment='mc'; tr.outfitState=0; tr.body='auto'; tr.armorWorn=true;
      const n=p.addNode('A',{type:'wave',label:'甲',duration:0.4,position:[16,0,2],facing:0.2},0);
      // 播放态 spawn_character 的真实换装钩子序列（cinematic.js:2186-2212）
      const live=p.characterMgr.spawn('A','hero',[16,0,2],null,{skinExplicit:true});
      live.garment='mc'; live.outfitState=0; live.applyOutfit();
      if(window.__cpBody && window.__cpBody.syncChar) window.__cpBody.syncChar(live,'auto');
      if(window.__cpArmor && window.__cpArmor.sync) window.__cpArmor.sync({id:'A',garment:'mc',armorWorn:true});
      window._refreshAll();
      return {nodeId:n.id};
    })()`);
    const liveOk = await waitFor(`(()=>{const c=window._cutPlayer.characterMgr.get('A'); if(!c) return false; const aw=c.__cpArmorWrapper||null; return !!(c.__cpArmorKind==='mc' && aw && aw.userData && aw.userData.mc && aw.userData.mcMeshes && aw.userData.mcMeshes.length>=12);})()`, 6000);
    const liveRef = await liveInfo();
    ok(!!setup.nodeId && liveOk && liveRef && liveRef.armorMc === true && liveRef.visibleSkin === 0 && liveRef.totalSkin > 0,
      'S0 播放态真身按宏 mc/outfit=0 穿上 MC 外壳（素体全隐），作为同源基准', JSON.stringify(liveRef));

    // ---------- T1 打开小地图：替身与真身外观同源 ----------
    await ev(`window._openMinimap('A')`); await sleep(900);
    const e1 = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.armorKind==='mc' && e.armorMeshes>=12) ? e : null;})()`, 5000);
    const liveAfterOpen = await liveInfo();
    ok(!!e1 && e1.name === '__editChar_A' && e1.inScene === true && e1.skin === 'hero' && e1.garment === 'mc' && e1.outfitState === 0 && e1.armorKind === 'mc' && e1.hasArmor === true && e1.armorMc === true && e1.armorMeshes >= 12 && e1.visibleSkin === 0,
      'T1a 小地图编辑替身穿上同一套 MC 服装/皮肤：garment=mc outfit=0 armor=mc 素体全隐', JSON.stringify(e1));
    ok(sameLook(liveAfterOpen, e1), 'T1b 替身与播放态真身外观字段逐项一致（皮肤/服装/三态/盔甲/MC 网格数/素体显隐）', JSON.stringify({ live: liveAfterOpen, edit: e1 }));
    // 取证取景：把小地图主相机（PIP A 同源）对准角色，便于截图核对服装
    await ev(`(()=>{const p=window._cutPlayer; const e=window._editCharsDebug().list[0]; const y=e?e.pos[1]:15; p.camTarget.set(16, y+1.0, 2); p.camDist=5.2; p.camYaw=0.55; p.camPitch=0.18; if(p._updateCamera) p._updateCamera(); if(window._wakePip) window._wakePip();})()`); await sleep(450);
    { const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'pip-outfit-mc-20261229.png'), Buffer.from(sh.result.data, 'base64')); }

    // ---------- T2 换装面板：无装真脱甲，回到全装重新穿甲，切 soldier 真盔甲 ----------
    await ev(`(()=>{document.querySelector('.sidebar-tab[data-tab="outfit"]').click(); if(window.__cpOutfitPanel) window.__cpOutfitPanel.setTarget('A');})()`); await sleep(200);
    await ev(`document.querySelector('.outfit-seg-btn[data-outfit="2"]').click()`); await sleep(450);
    const eNo = await editInfo(); const liveNo = await liveInfo();
    ok(eNo && eNo.outfitState === 2 && eNo.garment === 'mc' && eNo.hasArmor === false && !eNo.armorMc && liveNo && liveNo.outfitState === 2 && liveNo.hasArmor === false,
      'T2a 面板切无装(2)：替身与真身都真实脱甲，garment 选择保留为 mc', JSON.stringify({ edit: eNo, live: liveNo }));
    ok(sameLook(liveNo, eNo), 'T2b 无装态替身与真身仍逐项一致', JSON.stringify({ live: liveNo, edit: eNo }));
    await ev(`document.querySelector('.outfit-seg-btn[data-outfit="0"]').click()`); await sleep(500);
    const eBack = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.hasArmor && e.armorKind==='mc') ? e : null;})()`, 3000);
    ok(!!eBack && eBack.outfitState === 0 && eBack.armorMc === true, 'T2c 面板切回全装(0)：替身重新挂上 MC 外壳', JSON.stringify(eBack));
    await ev(`(()=>{const s=document.getElementById('cpArmorSelect'); s.value='soldier'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(200);
    const eSoldier = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.hasArmor && e.armorKind==='soldier') ? e : null;})()`, 6000);
    const liveSoldier = await liveInfo();
    ok(!!eSoldier && eSoldier.garment === 'soldier' && eSoldier.outfitState === 0 && eSoldier.armorMc === false && eSoldier.placeholderForcedHidden === true && liveSoldier && liveSoldier.armorKind === 'soldier' && sameLook(liveSoldier, eSoldier),
      'T2d 面板切 soldier 全装：替身走同一 bind-pipeline 挂真盔甲，且与真身一致', JSON.stringify({ edit: eSoldier, live: liveSoldier }));

    // ---------- T3 换皮肤：替身 skinName 跟随，重建后仍穿 MC ----------
    await ev(`(()=>{const s=document.getElementById('cpArmorSelect'); s.value='mc'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(450);
    await ev(`document.querySelector('.outfit-seg-btn[data-outfit="0"]').click()`); await sleep(450);
    const skinPick = await ev(`(()=>{const s=document.getElementById('cpSkinSelect'); if(!s) return null; const opt=[...s.options].find(o=>o.value && o.value!=='hero') || s.options[0]; if(!opt) return null; s.value=opt.value; s.dispatchEvent(new Event('change',{bubbles:true})); return {value:s.value,text:opt.textContent};})()`);
    const eSkin = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.skin===${JSON.stringify(skinPick && skinPick.value)} && e.armorKind==='mc' && e.armorMeshes>=12) ? e : null;})()`, 6000);
    const liveSkin = await liveInfo();
    ok(!!skinPick && !!eSkin && eSkin.skin === skinPick.value && eSkin.armorKind === 'mc' && eSkin.hasArmor === true && eSkin.inScene === true && liveSkin && liveSkin.skinName === skinPick.value && sameLook(liveSkin, eSkin),
      'T3 换皮肤后：替身 skinName 跟随并重建，MC 外壳仍挂上新替身；与真身一致', JSON.stringify({ skinPick, edit: eSkin, live: liveSkin }));

    // ---------- T4 素体 female→auto：替身同步挂/摘外部素体 ----------
    await ev(`(()=>{const s=document.getElementById('cpBodySelect'); s.value='female'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(200);
    const eBody = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.bodyKind==='female' && e.hasBody) ? e : null;})()`, 9000);
    const liveBody = await liveInfo();
    ok(!!eBody && eBody.body === 'female' && eBody.bodyKind === 'female' && eBody.hasBody === true && liveBody && liveBody.bodyKind === 'female' && liveBody.hasBody === true,
      'T4a 面板切 female 素体：替身挂上外部素体（与真身同源）', JSON.stringify({ edit: eBody, live: liveBody }));
    if (eBody) { await ev(`window._wakePip && window._wakePip(); 0`); await sleep(350); const sh = await send('Page.captureScreenshot', { format: 'png' }); if (sh && sh.result && sh.result.data) fs.writeFileSync(path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence', 'pip-outfit-mc-female-20261229.png'), Buffer.from(sh.result.data, 'base64')); }
    await ev(`(()=>{const s=document.getElementById('cpBodySelect'); s.value='auto'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(200);
    const eBodyOff = await waitFor(`(()=>{const e=window._editCharsDebug().list[0]; return (e && e.bodyKind===null && !e.hasBody) ? e : null;})()`, 6000);
    const liveBodyOff = await liveInfo();
    ok(!!eBodyOff && eBodyOff.body === 'auto' && eBodyOff.hasBody === false && liveBodyOff && liveBodyOff.bodyKind === null && liveBodyOff.hasBody === false,
      'T4b 面板切回 auto：替身摘除外部素体，与真身一致', JSON.stringify({ edit: eBodyOff, live: liveBodyOff }));

    // ---------- T5 关闭小地图：替身与外部壳清理，真身恢复可见 ----------
    await ev(`document.getElementById('minimapClose').click()`); await sleep(600);
    const clean = await ev(`(()=>{const p=window._cutPlayer; const sc=p.scene; const live=p.characterMgr.get('A'); let mc=0, edit=0; sc.traverse(o=>{if(!o) return; if(o.name==='__editChar_A') edit++; if(o.name==='mcOutfitWrapper') mc++;}); return {editDebug:window._editCharsDebug().count, editNodes:edit, mcWrappers:mc, liveVisible:!!(live&&live.group&&live.group.visible), liveSkin:live?live.skinName:null};})()`);
    ok(clean && clean.editDebug === 0 && clean.editNodes === 0 && clean.mcWrappers === 0 && clean.liveVisible === true && clean.liveSkin === skinPick.value,
      'T5 关闭小地图：__editChar 替身与 mcOutfitWrapper 均清理，播放态真身恢复可见且保留皮肤', JSON.stringify(clean));

    ok(exs.length === 0, 'E 全程零 JS 异常', exs.join(' | '));
  } catch (e) {
    fail++; failures.push('FATAL: ' + (e && e.stack || e)); console.log('✗ FATAL', e && e.stack || e);
  } finally {
    clearTimeout(dog);
    console.log(`结果: P314 ${pass}/${fail}`);
    console.log(JSON.stringify({ pass, fail, failures }));
    try { ws.close(); } catch (e) {}
    try { edge.kill(); } catch (e) {}
    process.exit(fail ? 1 : 0);
  }
})();