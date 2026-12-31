/**
 * P309-draft-change-list-e2e.cjs —— 草稿缓存 + 导出前“本次更改”清单真机判据（无头 Edge CDP，端口 9483）
 *
 * A. 独立剪辑台：初始干净 → 编辑自动入 IndexedDB 草稿 → 导出宏清单逐条勾选/全选/全部恢复预设 →
 *    导出工程按勾选裁剪 sidecar → 刷新后恢复/丢弃 → 回到基线自动清草稿。
 * B. 主页真实预设（夜厅比剑）：preset:hall_spar_30 基线 → 改动作时长 → 清单只列 1 条并解释 →
 *    取消勾选导出回基线、勾选导出含修改 → 工程保存按勾选还原/保留 sidecar → 父页刷新重进预设弹恢复 → 恢复后时长回来。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9483;
const BASE = 'http://localhost:5010';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (_) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p309-draft-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,1000', BASE + '/cut-player.html'], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE（5010 未启动？）' })); edge.kill(); process.exit(3); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++mid; const timer = setTimeout(() => { pend.delete(i); rej(new Error('CDP timeout: ' + method)); }, 25000);
    pend.set(i, (m) => { clearTimeout(timer); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const jsonEv = async (expr) => { const v = await ev(expr); try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { return { raw: v }; } };
  const waitFor = async (expr, ms = 30000) => {
    const t = Date.now();
    while (Date.now() - t < ms) { const v = await ev(expr); if (v === true) return true; await sleep(200); }
    return false;
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (_) {} process.exit(4); }, 290000);

  try {
    await send('Runtime.enable'); await send('Page.enable');
    await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(2200);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);

    // 弹窗/剪贴板拦截（独立页）
    await ev(`(()=>{ window.alert = (m) => { window.__lastAlert = String(m || ''); }; Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => ({ writeText: async (t) => { window.__copied = String(t); } }) }); return true; })()`);

    console.log('\n=== A 独立剪辑台：草稿缓存 / 更改清单 / 导出 ===');
    const st0 = await jsonEv(`JSON.stringify(window._cpDraft.getState())`);
    ok(st0.active === true && st0.projectKey === 'blank:default' && st0.dirty === false && st0.storeMode === 'indexeddb', 'A1 初始会话干净，草稿存储模式为 IndexedDB', JSON.stringify(st0));

    const edit1 = await jsonEv(`(async()=>{
      const p = window._cutPlayer; p.stop();
      const n = p.addNode('A', { type:'wave', duration:1.0, position:[0,0,0], facing:0 }, 0.5);
      window.__p309node = n.id; window._refreshAll(); p.setNodeTime(n.id, 0.6); p.setNodeDuration(n.id, 2.0); window._refreshAll();
      await new Promise(r => setTimeout(r, 850));
      const st = window._cpDraft.getState();
      const badge = document.getElementById('draftCacheBadge');
      return JSON.stringify({ st, badgeHidden: badge.hidden, badgeText: badge.textContent, node: n.id });
    })()`);
    ok(edit1.st && edit1.st.dirty === true && edit1.st.hadSavedDraft === true && edit1.st.storeMode === 'indexeddb', 'A2 编辑后自动写入 IndexedDB 草稿（无需手动保存）', JSON.stringify(edit1.st));
    ok(edit1.badgeHidden === false && /草稿已缓存/.test(edit1.badgeText || ''), 'A3 顶栏出现“草稿已缓存”状态徽标', JSON.stringify({ hidden: edit1.badgeHidden, text: edit1.badgeText }));
    const stored1 = await jsonEv(`(async()=>{ const r = await window._cpDraft.getStored(); return JSON.stringify(r ? { key:r.projectKey, dirty:r.dirty, hasBase:!!(r.baselineDoc&&r.baselineDoc.macroText), hasCur:!!(r.currentDoc&&r.currentDoc.macroText), curHas06:r.currentDoc.macroText.includes('0.6'), curHasDur2:r.currentDoc.macroText.includes('dur=2'), baseHasWave:r.baselineDoc.macroText.includes('wave'), curKeys:Object.keys(r.currentDoc) } : null); })()`);
    ok(stored1 && stored1.dirty === true && stored1.hasBase && stored1.hasCur && stored1.curHas06 && stored1.curHasDur2 && stored1.baseHasWave === false, 'A4 草稿同时保存基线/当前工程文档：基线无本次动作，当前含 0.6s/dur=2', JSON.stringify(stored1));
    ok(stored1 && Array.isArray(stored1.curKeys) && stored1.curKeys.includes('macroText') && stored1.curKeys.includes('sidecar'), 'A5 草稿当前文档是完整工程载荷（含 macroText 与 sidecar）');

    // 导出宏语言：清单出现，取消勾选 → 计数/合并回基线；全选 → 带本次修改
    await ev(`document.getElementById('exportMacroBtn').click()`); await sleep(450);
    const modal1 = await jsonEv(`(()=>{ const d=document; return JSON.stringify({ hidden:document.getElementById('exportChangeModal').hidden, rows:[...d.querySelectorAll('#exportChangeList .cp-change-item')].map(x=>({key:x.dataset.key,type:x.dataset.changeType,text:x.innerText.replace(/\\n+/g,' | ')})), head:document.getElementById('exportChangeCount').textContent, confirm:document.getElementById('exportChangeConfirm').textContent }); })()`);
    ok(modal1 && modal1.hidden === false && modal1.rows.length === 1, 'A6 导出宏先弹“本次更改”清单：仅列出本次新增的 1 条动作', JSON.stringify(modal1 && modal1.rows));
    ok(modal1 && modal1.rows.some((r) => /新增/.test(r.text) && /人物A · 挥手/.test(r.text) && /起点 0\.6s/.test(r.text) && /时长 2s/.test(r.text)), 'A7 清单行中文解释含动作中文名与起止/时长前后值', JSON.stringify(modal1 && modal1.rows));
    // 全部恢复预设 → 确认导出 = 基线
    await ev(`document.getElementById('exportChangeNone').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(450);
    const expNone = await jsonEv(`JSON.stringify({ mode:window.__cpLastExport&&window.__cpLastExport.mode, sel:window.__cpLastExport&&window.__cpLastExport.selectedKeys, copied:typeof window.__copied==='string', hasWave:window.__copied&&window.__copied.includes('wave'), len:window.__copied&&window.__copied.length })`);
    ok(expNone.mode === 'macro' && Array.isArray(expNone.sel) && expNone.sel.length === 0 && expNone.copied === true && expNone.hasWave === false, 'A8 “全部恢复预设”后确认导出：宏文本回到基线（不含本次 wave）', JSON.stringify(expNone));
    // 再次打开 → 全选 → 只取消动作勾选？先验证全选导出含修改
    await ev(`document.getElementById('exportMacroBtn').click()`); await sleep(400);
    const afterOpen2 = await jsonEv(`JSON.stringify({ hidden:document.getElementById('exportChangeModal').hidden, head:document.getElementById('exportChangeCount').textContent, defaultChecked:[...document.querySelectorAll('#exportChangeList input[type=checkbox]')].every(c=>c.checked) })`);
    ok(afterOpen2.hidden === false && afterOpen2.defaultChecked === true && /已选 1 项/.test(afterOpen2.head), 'A9 再次打开清单默认全选当前修改', JSON.stringify(afterOpen2));
    await ev(`(()=>{ const cbs=[...document.querySelectorAll('#exportChangeList input[type=checkbox]')]; if(cbs[0]) cbs[0].click(); return true; })()`); await sleep(150);
    const countPartial = await ev(`document.getElementById('exportChangeCount').textContent`);
    ok(/已选 0 项/.test(countPartial || '') && /1 项用预设原样/.test(countPartial || ''), 'A10 取消唯一勾选后计数实时更新为 0/1', countPartial);
    await ev(`document.getElementById('exportChangeAll').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(450);
    const expAll = await jsonEv(`JSON.stringify({ sel:window.__cpLastExport&&window.__cpLastExport.selectedKeys, hasWave:window.__copied&&window.__copied.includes('wave'), hasTime:window.__copied&&/0\\.6: wave/.test(window.__copied), hasDur:window.__copied&&window.__copied.includes('dur=2'), alertOk:window.__lastAlert&&window.__lastAlert.includes('已复制到剪贴板') })`);
    ok(expAll.sel && expAll.sel.length === 1 && expAll.hasWave && expAll.hasTime && expAll.hasDur && expAll.alertOk, 'A11 全选确认导出：剪贴板宏含 wave@0.6s dur=2 并沿用原提示', JSON.stringify(expAll));

    // 导出工程：带 sidecar 的节点在取消勾选时被裁剪；勾选时保留
    await ev(`(()=>{ const p=window._cutPlayer; const n=p.findNode(window.__p309node); n.durationLock=true; window._refreshAll(); return true; })()`); await sleep(500);
    await ev(`document.getElementById('saveProjectBtn').click()`); await sleep(450);
    const projModal = await jsonEv(`JSON.stringify({ hidden:document.getElementById('exportChangeModal').hidden, title:document.getElementById('exportChangeTitle').textContent, sub:document.getElementById('exportChangeSub').textContent, confirm:document.getElementById('exportChangeConfirm').textContent })`);
    ok(projModal.hidden === false && /导出工程/.test(projModal.title) && /确认导出工程/.test(projModal.confirm) && /非宏设置不在清单/.test(projModal.sub), 'A12 “保存工程”走同一清单并说明非宏设置不显示', JSON.stringify(projModal));
    await ev(`document.getElementById('exportChangeNone').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(500);
    const docNone = await jsonEv(`(()=>{ const x=window.__cpLastExport; const d=x&&x.doc; return JSON.stringify({ mode:x&&x.mode, macroHasWave:d&&d.macroText.includes('wave'), sidecarHasNode:!!(d&&d.sidecar&&Array.isArray(d.sidecar.nodes)&&d.sidecar.nodes.some(r=>r.id===window.__p309node)) }); })()`);
    ok(docNone.mode === 'project' && docNone.macroHasWave === false && docNone.sidecarHasNode === false, 'A13 工程导出去勾全部：宏回基线且已删除节点的 sidecar 记录一并裁掉', JSON.stringify(docNone));
    await ev(`document.getElementById('saveProjectBtn').click()`); await sleep(400);
    await ev(`document.getElementById('exportChangeAll').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(500);
    const docAll = await jsonEv(`(()=>{ const x=window.__cpLastExport; const d=x&&x.doc; const rec=d&&d.sidecar&&d.sidecar.nodes&&d.sidecar.nodes.find(r=>r.id===window.__p309node); return JSON.stringify({ mode:x&&x.mode, macroHasWave:d&&d.macroText.includes('wave'), rec:rec?{id:rec.id,durationLock:rec.durationLock}:null }); })()`);
    ok(docAll.mode === 'project' && docAll.macroHasWave === true && docAll.rec && docAll.rec.durationLock === true, 'A14 工程导出全选：保留当前宏与节点 sidecar（durationLock）', JSON.stringify(docAll));

    // 刷新 → 丢弃草稿（回初始默认轨，草稿移除）
    await ev(`window._cpDraft.saveNow()`); await sleep(350);
    await send('Page.reload'); await sleep(2200);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);
    const reload1 = await jsonEv(`JSON.stringify({ modalHidden:document.getElementById('draftRestoreModal').hidden, desc:document.getElementById('draftRestoreDesc').textContent, discardText:document.getElementById('draftRestoreDiscard').textContent, state:window._cpDraft.getState() })`);
    ok(reload1.modalHidden === false && reload1.state && reload1.state.pendingRestore === true && reload1.state.suspended === true && /未命名工程/.test(reload1.desc), 'A15 刷新后自动弹出草稿恢复提示（项目名/时间/恢复说明）', JSON.stringify(reload1));
    ok(/回到初始状态/.test(reload1.discardText || ''), 'A16 空白页草稿的丢弃按钮文案为“回到初始状态”', reload1.discardText);
    const discard1 = await jsonEv(`(async()=>{ document.getElementById('draftRestoreDiscard').click(); await new Promise(r=>setTimeout(r,600)); window.__restoreHook=1; const st=window._cpDraft.getState(); const stored=await window._cpDraft.getStored(); const p=window._cutPlayer; return JSON.stringify({ modalHidden:document.getElementById('draftRestoreModal').hidden, st, storedIsNull:stored===null, tracks:p.tracks.length }); })()`);
    ok(discard1.modalHidden === true && discard1.storedIsNull === true && discard1.st.suspended === false && discard1.tracks === 3, 'A17 选择丢弃后回到默认 3 条空轨、本地草稿删除、会话恢复干净', JSON.stringify(discard1));

    // 再编辑 → 刷新 → 恢复
    await ev(`(()=>{ const p=window._cutPlayer; p.stop(); const n=p.addNode('A',{type:'wave',duration:1,position:[0,0,0],facing:0},0.5); p.setNodeTime(n.id,0.6); p.setNodeDuration(n.id,2.0); window._refreshAll(); return true; })()`); await sleep(800);
    await ev(`window._cpDraft.saveNow()`); await sleep(350);
    await send('Page.reload'); await sleep(2200);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);
    const accept1 = await jsonEv(`(async()=>{ const modalShown=!document.getElementById('draftRestoreModal').hidden; document.getElementById('draftRestoreAccept').click(); await new Promise(r=>setTimeout(r,1100)); const p=window._cutPlayer; const nodes=p.tracks.flatMap(t=>t.nodes||[]); const n=nodes[0]; return JSON.stringify({ modalShown, modalHidden:document.getElementById('draftRestoreModal').hidden, tracks:p.tracks.length, nodeCount:nodes.length, node:n?{time:n.time,dur:n.duration,type:n.type}:null, st:window._cpDraft.getState() }); })()`);
    ok(accept1.modalShown === true && accept1.modalHidden === true && accept1.tracks === 3 && accept1.nodeCount === 1 && accept1.node && accept1.node.time === 0.6 && accept1.node.dur === 2 && accept1.node.type === 'wave' && accept1.st.dirty === true, 'A18 选择恢复：wave@0.6s dur=2 回来，草稿保持脏状态可继续编辑', JSON.stringify(accept1));

    // 回到基线（清掉新增动作）→ 草稿自动移除
    const cleanRes = await jsonEv(`(async()=>{ const p=window._cutPlayer; p.tracks.forEach(t=>{ t.nodes=[]; }); p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles)) p.subtitles=[]; if(Array.isArray(p.effects)) p.effects=[]; window._refreshAll(); await new Promise(r=>setTimeout(r,150)); const r=await window._cpDraft.saveNow(); const stored=await window._cpDraft.getStored(); return JSON.stringify({ r, storedIsNull:stored===null, st:window._cpDraft.getState(), badgeHidden:document.getElementById('draftCacheBadge').hidden }); })()`);
    ok(cleanRes.r && cleanRes.r.ok === true && cleanRes.r.dirty === false && cleanRes.storedIsNull === true && cleanRes.st.dirty === false && cleanRes.badgeHidden === true, 'A19 手动改回基线后 saveNow 自动删除草稿、徽标隐藏', JSON.stringify(cleanRes));

    // A20/A21：工程导出按勾选清理所有节点型 sidecar（含终态零动作/零字幕/零镜头、W9 锁、W10 配对）
    const setupSidecar = await jsonEv(`(()=>{ const p=window._cutPlayer; const n1=p.addNode('A',{type:'wave',duration:1,position:[0,0,0],facing:0},0.2); const n2=p.addNode('B',{type:'walk',duration:1,position:[1,0,0],facing:0},0.4); n1.durationLock=true; const pose=p.addNode('A',{type:'pose',duration:2,joints:{head:{x:0.1}}},1.2); pose.poseKeyframes=[{time:0,dur:1,joints:{head:{x:0.1}}},{time:1,dur:1,joints:{head:{x:0.2}}}]; pose.durationLock=true; const cam=p.addCameraNode({type:'cut',shotType:'MEDIUM',subject:'A'},0); if(cam) cam.seqStepKey='seq1'; const sub=p.addSubtitle(0.2,'A','测试字幕',1.0); if(sub) sub.dialogueId='d1'; p._w9TimingOverrides={ nodeLocks:{ [n1.id]:{locked:true,fields:['duration']} }, manualNodeDurations:{ [n1.id]:{duration:1.2} } }; p._w10Combat={ bridges:[{ id:'b1', defenseNodeId:n2.id, attackNodeIds:[n1.id] }], edges:[{ id:'e1', attackNodeId:n1.id, defenseNodeId:n2.id }] }; window.__a20={ n1:n1.id, n2:n2.id, pose:pose.id, cam:cam&&cam.id, sub:sub&&sub.id }; window._refreshAll(); return JSON.stringify(window.__a20); })()`); await sleep(350);
    await ev(`document.getElementById('saveProjectBtn').click()`); await sleep(450);
    const a20Modal = await jsonEv(`(()=>{ const d=document; return JSON.stringify({ hidden:d.getElementById('exportChangeModal').hidden, rowCount:d.querySelectorAll('#exportChangeList .cp-change-item').length, head:d.getElementById('exportChangeCount').textContent, rows:[...d.querySelectorAll('#exportChangeList .cp-change-item')].map(x=>x.innerText.replace(/\\n+/g,' | ')) }); })()`);
    ok(a20Modal.hidden === false && a20Modal.rowCount === 5 && a20Modal.rows.some((r) => /姿态序列/.test(r)), 'A20 动作×2 + 姿态序列 + 镜头 + 字幕 5 类宏改动同时进入工程导出清单（姿态序列合并为 1 行）', JSON.stringify(a20Modal.rows));
    await ev(`document.getElementById('exportChangeNone').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(500);
    const a20Zero = await jsonEv(`(()=>{ const x=window.__cpLastExport; const d=x&&x.doc; const sc=d&&d.sidecar||{}; const w9=sc.w9Timing||{}; const w10=sc.w10Combat||{}; return JSON.stringify({ mode:x&&x.mode, macroHasAction:/wave|walk/.test(d.macroText), macroHasSub:/测试字幕/.test(d.macroText), nodes:(sc.nodes||[]).length, camNodes:(sc.cameraNodes||[]).length, caps:(sc.captions||[]).length, nodeLocks:Object.keys(w9.nodeLocks||{}).length, manualDur:Object.keys(w9.manualNodeDurations||{}).length, edges:(w10.edges||[]).length, bridges:(w10.bridges||[]).length, fps:Object.keys(w10.nodeFingerprints||{}).length }); })()`);
    ok(a20Zero.mode === 'project' && a20Zero.macroHasAction === false && a20Zero.macroHasSub === false && a20Zero.nodes === 0 && a20Zero.camNodes === 0 && a20Zero.caps === 0 && a20Zero.nodeLocks === 0 && a20Zero.manualDur === 0 && a20Zero.edges === 0 && a20Zero.bridges === 0 && a20Zero.fps === 0, 'A21 全不选（终态零动作/零字幕/零镜头）：nodes/cameraNodes/captions/W9锁/W10边桥指纹全部清空', JSON.stringify(a20Zero));
    await ev(`document.getElementById('saveProjectBtn').click()`); await sleep(400);
    await ev(`document.getElementById('exportChangeAll').click(); document.getElementById('exportChangeConfirm').click()`); await sleep(500);
    const a20All = await jsonEv(`(()=>{ const x=window.__cpLastExport; const d=x&&x.doc; const sc=d&&d.sidecar||{}; const w9=sc.w9Timing||{}; const w10=sc.w10Combat||{}; const ids=window.__a20; return JSON.stringify({ macroHasAction:/wave/.test(d.macroText), macroHasPose:/seq=/.test(d.macroText), poseSidecar:(sc.nodes||[]).some(r=>r.id===ids.pose), nodeLock:!!(w9.nodeLocks&&w9.nodeLocks[ids.n1]), manualDur:!!(w9.manualNodeDurations&&w9.manualNodeDurations[ids.n1]), hasEdge:(w10.edges||[]).some(e=>e.attackNodeId===ids.n1&&e.defenseNodeId===ids.n2), hasBridge:(w10.bridges||[]).some(b=>b.defenseNodeId===ids.n2&&(b.attackNodeIds||[]).includes(ids.n1)), hasFps:!!(w10.nodeFingerprints&&w10.nodeFingerprints[ids.n1]), nodes:(sc.nodes||[]).length, caps:(sc.captions||[]).length, camNodes:(sc.cameraNodes||[]).length }); })()`);
    ok(a20All.macroHasAction === true && a20All.macroHasPose === true && a20All.poseSidecar === true && a20All.nodeLock === true && a20All.manualDur === true && a20All.hasEdge === true && a20All.hasBridge === true && a20All.hasFps === true && a20All.nodes >= 2 && a20All.caps >= 1 && a20All.camNodes >= 1, 'A22 全选：动作/姿态序列/镜头/字幕及 W9 时长锁、W10 边桥指纹完整保留（姿态节点 sidecar 不回丢）', JSON.stringify(a20All));
    // 收尾：清掉本次临时编辑，回到干净空白会话（后续 B 段不受影响）
    await ev(`(async()=>{ const p=window._cutPlayer; p.tracks.forEach(t=>{ t.nodes=[]; }); p.cameraTrack.nodes=[]; p.subtitles=[]; p.effects=[]; p._w9TimingOverrides=null; p._w10Combat=null; window._refreshAll(); await new Promise(r=>setTimeout(r,120)); await window._cpDraft.saveNow(); return true; })()`); await sleep(350);

    console.log('\n=== B 主页真实预设：preset:hall_spar_30 全链路 ===');
    await send('Page.navigate', { url: BASE + '/index.html' }); await sleep(2500);
    ok(await waitFor(`!!document.querySelector('.preset-btn[data-preset="hall_spar_30"]')`, 20000), 'B1 主页加载并出现“夜厅比剑”预设按钮');
    await ev(`document.querySelector('.preset-btn[data-preset="hall_spar_30"]').click()`); await sleep(900);
    await ev(`document.getElementById('generateBtn').click()`);
    ok(await waitFor(`(()=>{ const f=document.getElementById('cutPlayerFrame'); return !!(f && f.contentWindow && f.contentWindow._cpDraft && f.contentWindow._cpDraft.getState().active === true && f.contentWindow._cpDraft.getState().projectKey === 'preset:hall_spar_30'); })()`, 30000), 'B2 剪辑台以 preset:hall_spar_30 建会话（主页已随消息传入 presetId）');
    await sleep(1500);
    const b0 = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const st=w._cpDraft.getState(); const base=w._cpDraft.getBaselineMacro(); return JSON.stringify({ st, baseLen:base.length, nidCount:(base.match(/\\bnid=/g)||[]).length, cidCount:(base.match(/\\bcid=/g)||[]).length, sidCount:(base.match(/\\bsid=/g)||[]).length }); })()`);
    ok(b0.st && b0.st.dirty === false && b0.st.source === 'preset' && b0.st.projectKey === 'preset:hall_spar_30', 'B3 预设导入后基线干净、来源 preset', JSON.stringify(b0.st));
    ok(b0.baseLen > 8000 && b0.nidCount >= 40 && b0.cidCount >= 40 && b0.sidCount >= 5, 'B4 基线为 CutPlayer 规范化导出：动作/镜头/字幕均带稳定 nid/cid/sid（可直接逐条比对）', JSON.stringify(b0));

    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; w.alert=(m)=>{w.__lastAlert=String(m||'');}; Object.defineProperty(w.Navigator.prototype,'clipboard',{configurable:true,get:()=>({writeText:async t=>{w.__copied=String(t);}})}); return true; })()`);
    const bEdit = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const p=w._cutPlayer; p.stop(); const n=p.findNode('n001'); w.__b309={oldDur:n.duration,newDur:2.2}; n.duration=2.2; w._refreshAll(); return JSON.stringify({ id:n.id, type:n.type, oldDur:w.__b309.oldDur, newDur:n.duration }); })()`);
    await sleep(900);
    const bState = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; return JSON.stringify(w._cpDraft.getState()); })()`);
    ok(bEdit.id === 'n001' && bEdit.newDur === 2.2 && bState.dirty === true && bState.hadSavedDraft === true, 'B5 在预设里把人物A·拔剑时长 1.8→2.2：自动缓存为脏草稿', JSON.stringify({ bState: bState.dirty, saved: bState.hadSavedDraft }));
    const bStored = await jsonEv(`(async()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const r=await w._cpDraft.getStored(); return JSON.stringify({ key:r.projectKey, curHas:r.currentDoc.macroText.includes('dur=2.2'), baseHas:r.baselineDoc.macroText.includes('dur=2.2'), hasSidecar:!!r.currentDoc.sidecar }); })()`);
    ok(bStored.key === 'preset:hall_spar_30' && bStored.curHas === true && bStored.baseHas === false && bStored.hasSidecar === true, 'B6 预设草稿按 preset 键保存，当前/基线可区分（当前含 dur=2.2，基线不含）', JSON.stringify(bStored));

    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; w.document.getElementById('exportMacroBtn').click(); return true; })()`); await sleep(500);
    const bModal = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; const rows=[...d.querySelectorAll('#exportChangeList .cp-change-item')]; return JSON.stringify({ hidden:d.getElementById('exportChangeModal').hidden, count:rows.length, head:d.getElementById('exportChangeCount').textContent, rows:rows.map(x=>x.innerText.replace(/\\n+/g,' | ')) }); })()`);
    ok(bModal.hidden === false && bModal.count === 1 && bModal.rows[0].includes('人物A · 拔剑') && bModal.rows[0].includes('时长：1.8s → 2.2s'), 'B7 预设改动清单只列 1 条：人物A · 拔剑，时长 1.8s → 2.2s（无内部字段/ID 噪音）', JSON.stringify(bModal.rows));

    // 取消勾选导出 → 宏回到基线
    const bExpNone = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; const cb=d.querySelector('#exportChangeList input[type=checkbox]'); cb.click(); const head=d.getElementById('exportChangeCount').textContent; d.getElementById('exportChangeConfirm').click(); return JSON.stringify({ head, mode:w.__cpLastExport&&w.__cpLastExport.mode, sel:w.__cpLastExport&&w.__cpLastExport.selectedKeys, has22:w.__copied&&w.__copied.includes('dur=2.2'), has18:w.__copied&&/nid=n001[^\\n]*dur=1\\.8/.test(w.__copied) }); })()`); await sleep(300);
    ok(/已选 0 项/.test(bExpNone.head || '') && bExpNone.mode === 'macro' && bExpNone.sel.length === 0 && bExpNone.has22 === false && bExpNone.has18 === true, 'B8 取消勾选导出宏：n001 回到 dur=1.8，不含当前修改', JSON.stringify(bExpNone));

    // 勾选导出 → 含 dur=2.2
    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; w.document.getElementById('exportMacroBtn').click(); return true; })()`); await sleep(400);
    const bExpAll = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; d.getElementById('exportChangeAll').click(); d.getElementById('exportChangeConfirm').click(); return JSON.stringify({ sel:w.__cpLastExport&&w.__cpLastExport.selectedKeys, has22:w.__copied&&w.__copied.includes('dur=2.2'), alert:w.__lastAlert&&w.__lastAlert.includes('已复制到剪贴板') }); })()`); await sleep(300);
    ok(bExpAll.sel && bExpAll.sel.length === 1 && bExpAll.has22 === true && bExpAll.alert === true, 'B9 全选导出宏：n001 dur=2.2 写入导出文本', JSON.stringify(bExpAll));

    // 工程保存：加 sidecar 字段 durationLock；取消勾选 → 宏回基线且 n001 sidecar 不保留；勾选 → 保留
    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const p=w._cutPlayer; const n=p.findNode('n001'); n.durationLock=true; w._refreshAll(); return true; })()`); await sleep(500);
    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; w.document.getElementById('saveProjectBtn').click(); return true; })()`); await sleep(450);
    const bProjNone = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; const shown=!d.getElementById('exportChangeModal').hidden; d.getElementById('exportChangeNone').click(); d.getElementById('exportChangeConfirm').click(); const x=w.__cpLastExport; const dcm=x&&x.doc; const rec=dcm&&dcm.sidecar&&Array.isArray(dcm.sidecar.nodes)&&dcm.sidecar.nodes.find(r=>r.id==='n001'); return JSON.stringify({ shown, mode:x&&x.mode, macHas22:dcm&&dcm.macroText.includes('dur=2.2'), macHas18:dcm&&/nid=n001[^\\n]*dur=1\\.8/.test(dcm.macroText), rec:rec?{id:rec.id,durationLock:rec.durationLock}:null }); })()`); await sleep(400);
    ok(bProjNone.shown === true && bProjNone.mode === 'project' && bProjNone.macHas22 === false && bProjNone.macHas18 === true && bProjNone.rec === null, 'B10 预设工程导出去勾全部：宏 n001 回 dur=1.8，且当前 durationLock sidecar 记录被还原/裁掉（基线无记录）', JSON.stringify(bProjNone));
    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; w.document.getElementById('saveProjectBtn').click(); return true; })()`); await sleep(400);
    const bProjAll = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; d.getElementById('exportChangeAll').click(); d.getElementById('exportChangeConfirm').click(); const x=w.__cpLastExport; const dcm=x&&x.doc; const rec=dcm&&dcm.sidecar&&dcm.sidecar.nodes.find(r=>r.id==='n001'); return JSON.stringify({ mode:x&&x.mode, macHas22:dcm&&dcm.macroText.includes('dur=2.2'), rec:rec?{id:rec.id,durationLock:rec.durationLock}:null }); })()`); await sleep(400);
    ok(bProjAll.mode === 'project' && bProjAll.macHas22 === true && bProjAll.rec && bProjAll.rec.durationLock === true, 'B11 预设工程导出全选：宏 dur=2.2 与 n001 durationLock sidecar 同时保留', JSON.stringify(bProjAll));

    // 刷新父页 → 再进预设 → 恢复提示 → 恢复后 n001 dur=2.2
    await ev(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; return w._cpDraft.saveNow(); })()`); await sleep(450);
    await send('Page.reload'); await sleep(2500);
    ok(await waitFor(`!!document.querySelector('.preset-btn[data-preset="hall_spar_30"]')`, 20000), 'B12 父页刷新后重新加载');
    await ev(`document.querySelector('.preset-btn[data-preset="hall_spar_30"]').click()`); await sleep(900);
    await ev(`document.getElementById('generateBtn').click()`);
    ok(await waitFor(`(()=>{ const f=document.getElementById('cutPlayerFrame'); return !!(f && f.contentWindow && f.contentWindow._cpDraft && f.contentWindow._cpDraft.getState().active === true && f.contentWindow._cpDraft.getState().projectKey === 'preset:hall_spar_30'); })()`, 30000), 'B13 父页刷新后重新进入同一预设');
    const bReload = await jsonEv(`(async()=>{ await new Promise(r=>setTimeout(r,1200)); const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; return JSON.stringify({ modalHidden:d.getElementById('draftRestoreModal').hidden, desc:d.getElementById('draftRestoreDesc').textContent, discardText:d.getElementById('draftRestoreDiscard').textContent, st:w._cpDraft.getState() }); })()`);
    ok(bReload.modalHidden === false && bReload.st && bReload.st.pendingRestore === true && bReload.st.suspended === true && /预设:hall_spar_30/.test(bReload.desc) && /用本次导入/.test(bReload.discardText || ''), 'B14 重新进入同一预设时弹恢复提示，指明项目与时间，按钮为“丢弃草稿，用本次导入”', JSON.stringify({ hidden: bReload.modalHidden, desc: bReload.desc, btn: bReload.discardText }));
    const bAccept = await jsonEv(`(async()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const d=w.document; d.getElementById('draftRestoreAccept').click(); await new Promise(r=>setTimeout(r,1400)); const p=w._cutPlayer; const n=p.findNode('n001'); const st=w._cpDraft.getState(); const n2=p.tracks.flatMap(t=>t.nodes||[]).filter(x=>x.id==='n001'); return JSON.stringify({ modalHidden:d.getElementById('draftRestoreModal').hidden, count:n2.length, n001:n?{dur:n.duration,durationLock:n.durationLock}:null, st }); })()`);
    ok(bAccept.modalHidden === true && bAccept.count === 1 && bAccept.n001 && bAccept.n001.dur === 2.2 && bAccept.st && bAccept.st.dirty === true && bAccept.st.pendingRestore === false, 'B15 选择恢复：n001 时长恢复为 2.2s（sidecar durationLock 同步恢复），会话继续可编辑', JSON.stringify({ n001: bAccept.n001, dirty: bAccept.st && bAccept.st.dirty, suspended: bAccept.st && bAccept.st.suspended }));
    const bAfter = await jsonEv(`(()=>{ const w=document.getElementById('cutPlayerFrame').contentWindow; const cs=w._cpDraft.getChangeSet(); return JSON.stringify({ ok:cs.ok, count:cs.items.length, rows:cs.items.map(i=>({title:i.title,exp:i.explanation})) }); })()`);
    ok(bAfter.ok === true && bAfter.count === 1 && /人物A · 拔剑/.test(bAfter.rows[0].title) && /时长：1\.8s → 2\.2s/.test(bAfter.rows[0].exp), 'B16 恢复后再次对比：仍只有 1 条时长修改，基线未被恢复动作污染', JSON.stringify(bAfter.rows));

    console.log('\n=== C 直接重开剪辑台（不经主页重新点预设）也能找回上次活动草稿 ===');
    await send('Page.navigate', { url: BASE + '/cut-player.html' }); await sleep(2300);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);
    await waitFor(`!document.getElementById('draftRestoreModal').hidden`, 9000);
    const cStart = await jsonEv(`JSON.stringify({ modalHidden:document.getElementById('draftRestoreModal').hidden, desc:document.getElementById('draftRestoreDesc').textContent, discard:document.getElementById('draftRestoreDiscard').textContent, lastKey:window._cpDraft.getLastDraftKey(), st:window._cpDraft.getState() })`);
    ok(cStart.modalHidden === false && cStart.lastKey === 'preset:hall_spar_30' && cStart.st && cStart.st.projectKey === 'preset:hall_spar_30' && cStart.st.pendingRestore === true && cStart.st.suspended === true, 'C1 直接打开 cut-player.html 启动即发现上次活动草稿 preset:hall_spar_30 并弹恢复提示', JSON.stringify({ hidden: cStart.modalHidden, lastKey: cStart.lastKey, st: cStart.st && { k: cStart.st.projectKey, pend: cStart.st.pendingRestore, susp: cStart.st.suspended } }));
    ok(/预设:hall_spar_30/.test(cStart.desc || '') && /回到初始空白状态/.test(cStart.desc || '') && /回到初始状态/.test(cStart.discard || ''), 'C2 启动恢复说明与丢弃按钮一致（丢弃=回初始空白态）', JSON.stringify({ desc: cStart.desc, btn: cStart.discard }));
    // C2b：启动恢复弹层显示中，若又导入了另一个没有草稿的新来源，旧弹层必须收起，不能拿旧弹层去操作新会话。
    await ev(`window.postMessage({ type:'cut-player:import-macro', text:'[场景]\\ntype=plains\\n[人物A]\\nskin=hero pos=0,0,0\\n0: wave dur=1\\n', presetId:'other_test', play:false }, location.origin)`);
    await waitFor(`(()=>{ const s=window._cpDraft.getState(); return s.active===true && s.projectKey==='preset:other_test'; })()`, 30000);
    await sleep(700);
    const cSwitch = await jsonEv(`JSON.stringify({ modalHidden:document.getElementById('draftRestoreModal').hidden, st:window._cpDraft.getState(), lastKey:window._cpDraft.getLastDraftKey() })`);
    ok(cSwitch.modalHidden === true && cSwitch.st && cSwitch.st.projectKey === 'preset:other_test' && cSwitch.st.dirty === false && cSwitch.st.suspended === false && cSwitch.st.pendingRestore === false && cSwitch.lastKey === 'preset:hall_spar_30', 'C2b 导入无草稿的新预设时旧恢复弹层立即收起，会话干净且不改写上次草稿指针', JSON.stringify({ hidden: cSwitch.modalHidden, k: cSwitch.st && cSwitch.st.projectKey, dirty: cSwitch.st && cSwitch.st.dirty, susp: cSwitch.st && cSwitch.st.suspended, pend: cSwitch.st && cSwitch.st.pendingRestore, lastKey: cSwitch.lastKey }));
    await send('Page.navigate', { url: BASE + '/cut-player.html' }); await sleep(2300);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);
    await waitFor(`!document.getElementById('draftRestoreModal').hidden`, 9000);
    const cAccept = await jsonEv(`(async()=>{ document.getElementById('draftRestoreAccept').click(); await new Promise(r=>setTimeout(r,1400)); const p=window._cutPlayer; const n=p.findNode('n001'); const st=window._cpDraft.getState(); return JSON.stringify({ modalHidden:document.getElementById('draftRestoreModal').hidden, dur:n&&n.duration, lock:n&&n.durationLock, st }); })()`);
    ok(cAccept.modalHidden === true && cAccept.dur === 2.2 && cAccept.lock === true && cAccept.st && cAccept.st.projectKey === 'preset:hall_spar_30' && cAccept.st.source === 'preset' && cAccept.st.dirty === true && cAccept.st.suspended === false, 'C3 启动提示选恢复：n001 2.2s + durationLock 回来，会话切回 preset:hall_spar_30 且仍可对比', JSON.stringify({ dur: cAccept.dur, lock: cAccept.lock, k: cAccept.st && cAccept.st.projectKey, dirty: cAccept.st && cAccept.st.dirty }));
    await ev(`window._cpDraft.saveNow()`); await sleep(450);
    await send('Page.navigate', { url: BASE + '/cut-player.html' }); await sleep(2300);
    await waitFor(`!!(window._cpDraft && window._cpDraft.getState().active === true)`, 20000);
    await waitFor(`!document.getElementById('draftRestoreModal').hidden`, 9000);
    const cDiscard = await jsonEv(`(async()=>{ const shown=!document.getElementById('draftRestoreModal').hidden; document.getElementById('draftRestoreDiscard').click(); await new Promise(r=>setTimeout(r,700)); const p=window._cutPlayer; const st=window._cpDraft.getState(); const stored=await window._cpDraft.getStored('preset:hall_spar_30'); return JSON.stringify({ shown, modalHidden:document.getElementById('draftRestoreModal').hidden, st, storedNull:stored===null, lastKey:window._cpDraft.getLastDraftKey(), tracks:p.tracks.length, nodes:p.tracks.reduce((n,t)=>n+(t.nodes||[]).length,0) }); })()`);
    ok(cDiscard.shown === true && cDiscard.modalHidden === true && cDiscard.storedNull === true && cDiscard.lastKey === null && cDiscard.st && cDiscard.st.projectKey === 'blank:default' && cDiscard.st.dirty === false && cDiscard.st.suspended === false && cDiscard.tracks === 3 && cDiscard.nodes === 0, 'C4 启动提示选丢弃：回到空白默认 3 轨 0 节点、删除 preset 草稿与活动指针', JSON.stringify(cDiscard));

    ok(exs.length === 0, 'E 全程零 JS 异常', JSON.stringify(exs.slice(0, 6)));
  } catch (err) {
    fail++; failures.push('EXCEPTION: ' + (err && err.stack || err));
    console.log('✗ EXCEPTION:', err && err.stack || err);
  }

  clearTimeout(dog);
  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
  try { edge.kill(); } catch (_) {}
  process.exit(fail ? 1 : 0);
})();