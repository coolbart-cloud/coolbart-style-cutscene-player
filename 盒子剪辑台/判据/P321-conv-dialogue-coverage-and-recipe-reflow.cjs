/**
 * P321-conv-dialogue-coverage-and-recipe-reflow.cjs —— 2026-12-30
 * 覆盖本轮“一键生成对话镜头”审计后的三类修正（真实浏览器 CDP + 纯函数）：
 *   C 真实覆盖尾点：applyRecipe 优先用 coverageEnd-group.time，不再让 max(sourceDurations) 越过动作并集尾点；
 *   B 错峰两人生成：A 1–4 / B 2–6 → 汇流组窗口统一覆盖窗 2–6、F1–F4 同尾 6、遮挡页范围 2–6 且 F3/F4 不被裁；
 *   R 配方副本组级跟随：主时间线拖动来源动作 B +0.5s → 整组 F1–F4 与组窗一起重排到尾点 6.5，尾点不分裂；
 *   T 三人同窗：一键生成自动走 three_way 序列（12 条副本），双人配方从三人下拉中移除且强点也不抛错。
 *
 * 用法：node 判据/P321-conv-dialogue-coverage-and-recipe-reflow.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9498;
const URL = process.env.CUT_PLAYER_URL || 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); } };
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  // ===== 纯函数：coverageEnd 优先，旧调用回落不变 =====
  try {
    const { applyRecipe } = await import('../js/combo-presets.mjs?v=202612292140');
    const { default: REVERSE_RECIPE } = await import('../js/combo-recipes/reverse.mjs?v=202612292140');
    const ctx = {
      group: { time: 2, duration: 2 },
      leadPos: { id: 'A', x: 0, z: 0 }, supportPos: { id: 'B', x: 0, z: 4 },
      sourceNodes: { lead: 'a1', support: 'b1' },
      sourceDurations: [6, 2],
    };
    const withCover = applyRecipe(REVERSE_RECIPE, { ...ctx, coverageEnd: 7 });
    const noCover = applyRecipe(REVERSE_RECIPE, ctx);
    ok(near(Math.max(...withCover.map(s => s.absTime + s.duration)), 7, 0.001) && near(withCover[0].absTime, 2.85, 0.01),
      'C1 coverageEnd=7 时 D=5，四机位全部在真实尾点 7s 收束（F1 2.85s）', JSON.stringify(withCover.map(s => [s.absTime, s.duration])));
    ok(near(Math.max(...noCover.map(s => s.absTime + s.duration)), 8, 0.001), 'C2 未给 coverageEnd 的旧调用仍按 max(sourceDurations)=6 收在 8s（零回归）',
      JSON.stringify(noCover.map(s => [s.absTime, s.duration])));
  } catch (e) { ok(false, 'C 纯函数判据执行失败', String(e && e.message || e)); }

  const profile = path.join(os.tmpdir(), 'voxel-p321-conv-dialogue-' + Date.now());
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
  const drag = async (x1, y1, x2, y2, steps = 10) => {
    await mouse('mouseMoved', x1, y1, 'none', 0); await mouse('mousePressed', x1, y1, 'left', 1, 1);
    for (let i = 1; i <= steps; i++) { const x = x1 + (x2 - x1) * i / steps, y = y1 + (y2 - y1) * i / steps; await mouse('mouseMoved', x, y, 'left', 1, 1); await sleep(35); }
    await sleep(90); await mouse('mouseReleased', x2, y2, 'left', 0, 1); await sleep(450);
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1400, deviceScaleFactor: 1, mobile: false }); await sleep(2800);
    const snap = () => ev(`(()=>{const p=window._cutPlayer; const gs=(p.cameraTrack.nodes||[]).filter(n=>n.type==='group'||n.type==='converge'); const cs=(p.cameraTrack.nodes||[]).filter(n=>n.copyOf); return {group:gs[0]?{id:gs[0].id,time:gs[0].time,dur:gs[0].duration,group:gs[0].group}:null,groups:gs.map(g=>({time:g.time,dur:g.duration,group:g.group,seq:!!g.seqStepKey})),copies:cs.map(c=>({lane:c.lane,time:c.time,dur:c.duration,recipe:c.recipe||null,src:c.copyOf})).sort((a,b)=>a.time-b.time||a.lane-b.lane)};})()`);
    const scanAndGen = async () => {
      await ev(`document.getElementById('scanConvergeBtn').click()`); await sleep(350);
      await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>x.textContent.includes('生成')); if(b)b.click(); return !!b;})()`);
      await sleep(1800);
    };

    // ===== 两人错峰：A 1–4 / B 2–6 =====
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.tailDuration=null; p.tracks.length=0; p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles))p.subtitles.length=0; if(Array.isArray(p.effects))p.effects.length=0; p.addTrack('A',[8,0,6]); p.addTrack('B',[12,0,6]); const a=p.addNode('A',{type:'talk',duration:3.0,position:[8,0,6],facing:1.57,label:'A说'},1.0); const b=p.addNode('B',{type:'talk',duration:4.0,position:[12,0,6],facing:-1.57,label:'B说'},2.0); window.__a=a.id; window.__b=b.id; window._refreshAll(); return {a:a.id,b:b.id};})()`);
    await sleep(450); await scanAndGen();
    const s0 = await snap();
    const f4End0 = Math.max(...s0.copies.map(c => c.time + c.dur));
    ok(s0.group && near(s0.group.time, 2, 0.02) && near(s0.group.dur, 4, 0.02), 'B1 错峰组窗口统一为覆盖窗 2–6s（不再只到重叠尾点 4s）', JSON.stringify(s0.group));
    ok(s0.copies.length === 4 && s0.copies.every(c => c.recipe === 'reverse') && near(f4End0, 6, 0.02) && near(s0.copies.find(c => c.lane === 4).time, 5.17, 0.03),
      'B2 F1–F4 全部同尾收在 6s，F4 起点 5.17s（F3/F4 落在真实覆盖窗内）', JSON.stringify(s0.copies));
    const ov0 = await ev(`(()=>{window._openMinimap(window.__a,'A'); const be=document.getElementById('minimapModeEdit'); if(be)be.click(); window._mmOpenConvergeByNode(window.__a); return true;})()`); await sleep(900);
    const ovS0 = await ev(`(()=>{const s=window._mmConvState(); return {range:s.range,lanes:s.lanes.map(l=>l.time)};})()`);
    ok(near(ovS0.range.start, 2, 0.03) && near(ovS0.range.end, 6, 0.03) && ovS0.lanes.every(t => t >= ovS0.range.start - 0.001 && t < ovS0.range.end - 0.001),
      'B3 小地图汇流遮挡页范围 2–6s，F1–F4 切点 2.68/3.51/4.34/5.17 全部在窗口内可编辑', JSON.stringify(ovS0));
    await ev(`(()=>{try{window._mmCloseConv(true)}catch(e){} const c=document.getElementById('minimapClose'); if(c)c.click(); return true;})()`); await sleep(400);

    // ===== 主时间线拖动来源 B +0.5s：整组 F1–F4 与组窗重排 =====
    const bDrag = await ev(`(()=>{const p=window._cutPlayer; const el=document.querySelector('.tl-node[data-node-id="'+window.__b+'"]'); const body=el?el.closest('.tl-track-body'):null; if(!el||!body) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); const br=body.getBoundingClientRect(); const total=Math.max(1,p.getTotalDuration()); return {x:r.left+r.width/2,y:r.top+r.height/2,dx:0.5*(br.width/total)};})()`);
    await sleep(250);
    await drag(bDrag.x, bDrag.y, bDrag.x + bDrag.dx, bDrag.y, 10); await sleep(500);
    const s1 = await snap();
    const bT = await ev(`window._cutPlayer.findNode(window.__b).time`);
    const ends1 = s1.copies.map(c => +(c.time + c.dur).toFixed(2));
    const tailSpread = Math.max(...ends1) - Math.min(...ends1);
    ok(near(bT, 2.5, 0.3) && s1.group && near(s1.group.time, bT, 0.02) && near(s1.group.dur, 4, 0.05),
      'R1 拖动来源 B +约0.5s 后：汇流组起点同步到 B 新起点，窗口为 '+bT.toFixed(2)+'–'+(bT+4).toFixed(2)+'s', JSON.stringify({ bT, group: s1.group }));
    ok(s1.copies.length === 4 && tailSpread < 0.06 && near(Math.max(...ends1), bT + 4, 0.05) && near(s1.copies.find(c => c.lane === 1).time, bT + 0.68, 0.06),
      'R2 整组 F1–F4 一起重排：尾点统一 '+(bT+4).toFixed(2)+'s 不分裂，F1 起 '+(bT+0.68).toFixed(2)+'s（不再仅 B 副本被 D-12 平移）', JSON.stringify({ ends: ends1, spread: tailSpread, f1: s1.copies.find(c => c.lane === 1) }));
    const undoOk = await ev(`(()=>{try{return window._cutPlayer.undoTimelineEdit();}catch(e){return {err:String(e&&e.message||e)};}})()`); await sleep(450);
    const sU = await snap(); const bU = await ev(`window._cutPlayer.findNode(window.__b).time`);
    ok(near(bU, 2, 0.03) && sU.group && near(sU.group.time, 2, 0.03) && near(sU.group.dur, 4, 0.04) && near(sU.copies.find(c => c.lane === 1).time, 2.68, 0.05) && near(Math.max(...sU.copies.map(c => c.time + c.dur)), 6, 0.05),
      'R3 撤销这次拖动：来源 B、汇流组窗、F1–F4 整套一起回到 2.0s/2–6s/同尾 6s（重排纳入同一撤销事务）', JSON.stringify({ undoOk, bU, group: sU.group, f1: sU.copies.find(c => c.lane === 1) }));

    // ===== 三人同窗：一键自动走 three_way；双人配方不出现且强点不抛错 =====
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.tracks.length=0; p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles))p.subtitles.length=0; p.addTrack('A',[8,0,6]); p.addTrack('B',[12,0,6]); p.addTrack('C',[16,0,6]); const a=p.addNode('A',{type:'talk',duration:3,position:[8,0,6],label:'A说'},1); const b=p.addNode('B',{type:'talk',duration:3,position:[12,0,6],label:'B说'},1); const c=p.addNode('C',{type:'talk',duration:3,position:[16,0,6],label:'C说'},1); window.__a=a.id; window.__b=b.id; window.__c=c.id; window._refreshAll(); return {a:a.id,b:b.id,c:c.id};})()`);
    await sleep(400); await scanAndGen();
    const s2 = await snap();
    const opts3 = await ev(`(()=>{const s=document.getElementById('comboPresetSelect'); return {val:s?s.value:null,opts:s?[...s.options].map(o=>o.value):[]};})()`);
    ok(s2.copies.length === 12 && s2.copies.every(c => c.recipe === 'three_way') && new Set(s2.copies.map(c => c.src)).size === 3,
      'T1 三人同窗一键自动生成 three_way 三段序列（12 条副本、A/B/C 三源均参与）', JSON.stringify({ n: s2.copies.length, recipes: [...new Set(s2.copies.map(c => c.recipe))], src: new Set(s2.copies.map(c => c.src)).size }));
    ok(opts3.val === 'three_way' && opts3.opts.includes('three_way') && !opts3.opts.includes('reverse') && opts3.opts.every(v => v === 'three_way' || ['hero_orbit_360', 'steadicam_follow'].includes(v)),
      'T2 三人组下拉默认选中 three_way，且不再出现双人 reverse', JSON.stringify(opts3));
    const forced = await ev(`(async()=>{const s=document.getElementById('comboPresetSelect'); const o=document.createElement('option'); o.value='reverse'; o.textContent='正反打（强注）'; s.appendChild(o); s.value='reverse'; const b=document.getElementById('comboApplyBtn'); b.click(); await new Promise(r=>setTimeout(r,500)); const p=window._cutPlayer; return {copies:p.cameraTrack.nodes.filter(n=>n.copyOf).length, hint:(document.getElementById('camCopyHint')||{}).textContent||''};})()`);
    ok(forced && forced.copies === 12 && /双人配方/.test(forced.hint || ''), 'T3 即使强注双人 reverse 到三人组，也被人数组护栏拦截且不抛错/不新增半成品', JSON.stringify(forced));
    ok(exs.length === 0 && dialogs.length === 0, 'E 全程零 JS 异常、零弹窗', JSON.stringify({ exs: exs.slice(0, 2), dialogs }));
  } catch (e) {
    ok(false, '运行异常', String(e && e.stack || e));
  }
  clearTimeout(dog);
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项:'); failures.forEach(f => console.log(' - ' + f)); }
  try { edge.kill(); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();