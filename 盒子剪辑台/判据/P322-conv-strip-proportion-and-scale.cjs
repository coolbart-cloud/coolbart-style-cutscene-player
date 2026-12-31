/**
 * P322-conv-strip-proportion-and-scale.cjs —— 2026-12-30
 * 覆盖两项本轮修正（真实浏览器 CDP，三人序列 + 未关联轴隔离）：
 *   P 比例显示：三人汇流遮挡页 F1–F4 四条时间带纳入全部步骤副本（每格 3 段、共 12 段），
 *     每段位置/宽度按真实秒数在窗口内归一化，与下方刻度尺起点/宽度对齐，12 段连续覆盖整个窗口；
 *     逐段中点触发渲染时在播机位按 F1→F2→F3→F4 循环，跨 3 个步骤不再在 2s 后丢失 activeLane；
 *   S 倍率控件：头部内嵌 ≪◀ 可填框× ▶≫（不另起行、不增高头部），默认 1.00；
 *     ▶ 到 1.10 / 输入 1.50 后只缩放当前汇流组及成员轴（A/B/C）窗口内动作、根组+3 个步骤组、12 条 F1–F4 副本，
 *     组窗/切点/时长同比缩放、尾点同收在 5.50s 不漂移；其他人物轴 D 与窗口外动作 A 后段完全不进暂存；
 *     撤销暂存恢复 1–4s/倍率 1.00；1.50 部署后真实节点写入 4.5s/步骤组 1.5s；
 *     三人序列 F4 尾部拖动走等比整体缩放（+0.5s→6.00s），不再只改第一段；全程零 JS 异常。
 *
 * 用法：node 判据/P322-conv-strip-proportion-and-scale.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9497;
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
  const profile = path.join(os.tmpdir(), 'voxel-p322-conv-scale-' + Date.now());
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
    await sleep(90); await mouse('mouseReleased', x2, y2, 'left', 0, 1); await sleep(500);
  };
  const rectOf = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height,cx:r.left+r.width/2,cy:r.top+r.height/2,right:r.right,bottom:r.bottom};})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1600, height: 1400, deviceScaleFactor: 1, mobile: false }); await sleep(2800);
    // ===== 场景：A/B/C 三人同窗 1–4s + D 其他轴同窗 + A 后段 7–9s（窗口外） =====
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.tailDuration=null; p.tracks.length=0; p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles))p.subtitles.length=0; if(Array.isArray(p.effects))p.effects.length=0; p.addTrack('A',[8,0,6]); p.addTrack('B',[12,0,6]); p.addTrack('C',[16,0,6]); p.addTrack('D',[50,0,6]); const a=p.addNode('A',{type:'talk',duration:3,position:[8,0,6],facing:1.57,label:'A说'},1); const b=p.addNode('B',{type:'talk',duration:3,position:[12,0,6],facing:-1.57,label:'B说'},1); const c=p.addNode('C',{type:'talk',duration:3,position:[16,0,6],facing:-1.57,label:'C说'},1); const d=p.addNode('D',{type:'talk',duration:3,position:[50,0,6],facing:-1.57,label:'D旁白'},1); const a2=p.addNode('A',{type:'talk',duration:2,position:[8,0,6],facing:1.57,label:'A后段'},7); window.__a=a.id; window.__b=b.id; window.__c=c.id; window.__d=d.id; window.__a2=a2.id; window._refreshAll(); return true;})()`);
    await sleep(450);
    await ev(`document.getElementById('scanConvergeBtn').click()`); await sleep(350);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>x.textContent.includes('生成')); if(b)b.click(); return !!b;})()`);
    await sleep(2000);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>/关闭|取消|完成|确定/.test(x.textContent)); if(b)b.click(); return true;})()`);
    await sleep(450);
    await ev(`(()=>{window._openMinimap(window.__a,'A'); const be=document.getElementById('minimapModeEdit'); if(be&&!be.classList.contains('active'))be.click(); window._mmOpenConvergeByNode(window.__a); return true;})()`); await sleep(900);
    const ids = await ev(`({a:window.__a,b:window.__b,c:window.__c,d:window.__d,a2:window.__a2})`);

    const snap = () => ev(`(()=>{
      const p=window._cutPlayer; const s=window._mmConvState();
      const rows=[...document.querySelectorAll('.mm-conv-strip-row')].map(row=>{
        const bar=row.querySelector('.mm-conv-strip-bar'); const br=bar?bar.getBoundingClientRect():null;
        return {lane:row.dataset.lane, bar:br?{x:br.left,w:br.width}:null,
          segs:[...row.querySelectorAll('.mm-conv-strip-seg')].map(e=>{const r=e.getBoundingClientRect(); return {ls:e.style.left,ws:e.style.width,x:r.left,w:r.width};})};
      });
      const head=document.querySelector('.mm-conv-head'); const hr=head?head.getBoundingClientRect():null;
      const sc=document.getElementById('mmConvScale'); const scr=sc?sc.getBoundingClientRect():null;
      const inp=document.getElementById('mmConvScaleInput'); const live=document.getElementById('mmConvLive').getBoundingClientRect();
      const note=document.getElementById('mmConvNote').getBoundingClientRect();
      const close=document.getElementById('mmConvClose').getBoundingClientRect();
      const ruler=document.getElementById('mmConvAxisRuler'); const rr=ruler?ruler.getBoundingClientRect():null;
      const raw=id=>{const n=p.findNode(id); return n?{time:+Number(n.time).toFixed(3),dur:+Number(n.duration).toFixed(3)}:null;};
      const gs=(p.cameraTrack.nodes||[]).filter(n=>n.type==='group'||n.type==='converge');
      const cs=(p.cameraTrack.nodes||[]).filter(n=>n.copyOf);
      const pd={}; for(const [id,v] of window._pendingSnapshot().entries()) pd[id]={time:v.time,dur:v.duration};
      return {range:s.range,segments:s.segments,pending:s.pendingCount,lanes:s.lanes.map(l=>l.lane),activeLane:s.activeLane,
        rows,strip:(()=>{const w=document.getElementById('mmConvStrip').getBoundingClientRect(); return {w:w.width,headH:hr?hr.height:0,headW:hr?hr.width:0,scaleW:scr?scr.width:0,scaleH:scr?scr.height:0,scaleVisible:sc?!sc.hidden:false,inputVal:inp?inp.value:null,scaleBetween:!!(scr&&scr.left>=live.right-1&&scr.right<=close.left+1),scaleInsideHead:!!(scr&&hr&&scr.top>=hr.top-1&&scr.bottom<=hr.bottom+1)};})(),
        ruler:rr?{x:rr.left,w:rr.width,ticks:[...ruler.querySelectorAll('span')].map(x=>x.textContent)}:null,
        headText:head?head.innerText.replace(/\\s+/g,' '):'',
        acts:{A:raw(window.__a),B:raw(window.__b),C:raw(window.__c),D:raw(window.__d),A2:raw(window.__a2)},
        groups:gs.map(g=>({id:g.id,time:+Number(g.time).toFixed(3),dur:+Number(g.duration).toFixed(3),group:g.group,seq:g.seqStepKey||null,root:g.id===s.groupNodeId})),
        copies:cs.map(c=>({id:c.id,time:+Number(c.time).toFixed(3),dur:+Number(c.duration).toFixed(3),lane:+c.lane})).sort((a,b)=>a.time-b.time||a.lane-b.lane),
        pendingMap:pd,
      };
    })()`);

    const s0 = await snap();
    const segs0 = s0.segments || [];
    const byLane = [1,2,3,4].map(l => segs0.filter(g => g.lane === l));
    const contiguous = segs0.every((g,i) => i === 0 || Math.abs(g.a - segs0[i-1].b) < 0.012) && near(segs0[0].a, 1, 0.01) && near(segs0[segs0.length-1].b, 4, 0.01);
    ok(s0.groups.length === 4 && near(s0.groups[0].dur, 3, 0.02) && s0.copies.length === 12 && segs0.length === 12 &&
       byLane.every(arr => arr.length === 3) && contiguous && segs0.every(g => near(g.b - g.a, 0.25, 0.025)),
      'P1 三人汇流四机位条带纳入全部步骤副本：每格 3 段共 12 段，每段 0.25s 连续覆盖 1–4s（旧版只显示首段 4 段）',
      JSON.stringify({ groups: s0.groups.map(g => [g.time, g.dur, g.seq]), segs: segs0 }));
    const expOrder = [];
    for (let st = 0; st < 3; st++) for (const lane of [1,2,3,4]) expOrder.push(lane);
    ok(segs0.map(g => g.lane).join(',') === expOrder.join(','),
      'P2 12 段时间归属按 F1→F2→F3→F4 循环三段（顺序与真实切点秒数一致）', JSON.stringify(segs0.map(g => [g.lane, g.a, g.b])));

    let pxOk = true, pxBad = null;
    const span0 = s0.range.end - s0.range.start;
    for (const row of s0.rows) {
      if (!row.bar || !row.segs.length) { pxOk = false; pxBad = { row: row.lane, why: 'no bar/segs' }; break; }
      const expected = segs0.filter(g => String(g.lane) === row.lane);
      if (expected.length !== row.segs.length) { pxOk = false; pxBad = { row: row.lane, n: expected.length, got: row.segs.length }; break; }
      for (let i = 0; i < expected.length; i++) {
        const g = expected[i], el = row.segs[i];
        const relL = (g.a - s0.range.start) / span0, relW = (g.b - g.a) / span0;
        const actL = (el.x - row.bar.x) / row.bar.w, actW = el.w / row.bar.w;
        if (Math.abs(actL - relL) > 0.006 || Math.abs(actW - relW) > 0.008) { pxOk = false; pxBad = { lane: row.lane, g, relL, actL, relW, actW }; break; }
      }
      if (!pxOk) break;
    }
    const bar0 = s0.rows[0] && s0.rows[0].bar;
    ok(pxOk && s0.ruler && Math.abs(s0.ruler.x - bar0.x) <= 1.1 && Math.abs(s0.ruler.w - bar0.w) <= 1.6 &&
       s0.ruler.ticks.join(',') === '1.0s,1.8s,2.5s,3.3s,4.0s',
      'P3 每段像素位置/宽度严格按（秒-窗口起点）/窗口时长比例落在条带上，条带与下方 5 刻度尺同起同宽（1.0/1.8/2.5/3.3/4.0s）',
      JSON.stringify({ pxBad, bar: bar0, ruler: s0.ruler, ticks: s0.ruler && s0.ruler.ticks }));

    const activeSeq = [];
    for (const g of segs0) {
      const mid = (g.a + g.b) / 2;
      const a = await ev(`(()=>{window._renderConvForTime(${mid.toFixed(3)}, true); const s=window._mmConvState(); return {lane:s.activeLane,live:document.getElementById('mmConvLive').textContent,outside:s.outside};})()`);
      activeSeq.push(a && a.lane);
      if (!a || a.lane !== g.lane || a.outside) break;
    }
    ok(activeSeq.length === 12 && activeSeq.join(',') === expOrder.join(','),
      'P4 逐段中点触发四窗渲染：在播机位全程按 F1→F4 循环 12 段（跨 2s/3s 步骤后不再丢 activeLane 或长期停在 F1）',
      JSON.stringify({ activeSeq, expOrder }));

    const liveR = await rectOf('#mmConvLive'), closeR = await rectOf('#mmConvClose');
    const stripH = s0.strip;
    ok(stripH.scaleVisible && stripH.inputVal === '1.00' && stripH.headH <= 24 && stripH.scaleH <= 20 && stripH.scaleW <= 100 &&
       stripH.scaleBetween && stripH.scaleInsideHead && s0.headText.includes('源动作 A·A说 / B·B说 / C·C说'),
      'S1 头部内嵌倍率控件：默认 1.00，夹在「F? 正在播放」与「返回小地图」之间且不另起行（头高 '+stripH.headH+'px、控件 '+stripH.scaleW+'×'+stripH.scaleH+'px），头部源动作含 A/B/C 三源',
      JSON.stringify({ stripH, headText: s0.headText, liveR, closeR }));

    await ev(`document.getElementById('mmConvScalePlus').click()`); await sleep(600);
    const s1 = await snap();
    const pm1 = s1.pendingMap;
    const p1Root = s1.groups.find(g => g.root), p1Steps = s1.groups.filter(g => g.seq);
    const pendA1 = pm1[ids.a];
    const noD1 = !pm1[ids.d] && !pm1[ids.a2];
    const stepExp1 = [[1,1.1],[2.1,1.1],[3.2,1.1]];
    const stepsOk1 = p1Steps.length === 3 && p1Steps.every((g,i) => {
      const v = pm1[g.id] || {};
      return near(v.time !== undefined ? v.time : g.time, stepExp1[i][0], 0.02) && near(v.dur, stepExp1[i][1], 0.02);
    });
    ok(near(s1.range.end, 4.3, 0.03) && s1.pending === 19 && near(pm1[p1Root.id] && pm1[p1Root.id].dur, 3.3, 0.02) &&
       near(pm1[ids.a].dur, 3.3, 0.02) && near(pm1[ids.b].dur, 3.3, 0.02) && near(pm1[ids.c].dur, 3.3, 0.02) &&
       stepsOk1 && noD1 && s1.strip.inputVal === '1.10',
      'S2 点 ▶ 到 1.10：窗口 1–4.3s，暂存 19 节点（根组+3步骤组+3成员动作+12机位），组窗/步骤组/动作同倍率 1.1，D 轴与 A 后段不写入暂存',
      JSON.stringify({ range: s1.range, pending: s1.pending, rootPending: pm1[p1Root.id], pendA1, steps: p1Steps.map(g => pm1[g.id]), noD1, val: s1.strip.inputVal }));

    await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); i.focus(); i.value='1.50'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true;})()`); await sleep(700);
    const s2 = await snap();
    const pm2 = s2.pendingMap;
    const root2 = s2.groups.find(g => g.root), steps2 = s2.groups.filter(g => g.seq);
    const endById2 = {};
    for (const c of s2.copies) { const pv = pm2[c.id]; if (pv) endById2[c.id] = +(Number(pv.time) + Number(pv.dur)).toFixed(3); } // 仅示意，实际再取一次 pending
    const ends2 = await ev(`(()=>{const p=window._cutPlayer; const m=window._pendingSnapshot(); return p.cameraTrack.nodes.filter(n=>n.copyOf).map(c=>{const v=m.get(c.id)||{}; return +(Number(v.time!==undefined?v.time:c.time)+Number(v.duration!==undefined?v.duration:c.duration)).toFixed(3);});})()`);
    const maxEnd2 = Math.max(...ends2), minEnd2 = Math.min(...ends2);
    const copyPend2 = await ev(`(()=>{const p=window._cutPlayer; const m=window._pendingSnapshot(); return p.cameraTrack.nodes.filter(n=>n.copyOf).map(c=>{const v=m.get(c.id)||{}; return {id:c.id,lane:c.lane,time:v.time!==undefined?v.time:c.time,dur:v.duration!==undefined?v.duration:c.duration,ot:c.time,od:c.duration};});})()`);
    const scaledCopiesOk = copyPend2.length === 12 && copyPend2.every(c => {
      const idx = Math.min(2, Math.max(0, Math.floor((c.ot - 1) / 1 + 1e-6)));
      const stepEnd = 1 + (idx + 1) * 1.5;
      return near(c.time, 1 + (c.ot - 1) * 1.5, 0.03) && near(c.dur, c.od * 1.5, 0.03) && near(c.time + c.dur, stepEnd, 0.03);
    });
    const segs2 = s2.segments || [];
    const segDur2 = segs2.map(g => +(g.b - g.a).toFixed(3));
    const contig2 = segs2.length === 12 && segs2.every((g,i)=>i===0||Math.abs(g.a-segs2[i-1].b)<0.02) && near(segs2[0].a,1,0.02) && near(segs2[11].b,5.5,0.02);
    ok(near(s2.range.start, 1, 0.02) && near(s2.range.end, 5.5, 0.03) && s2.segments.length === 12 && segs2.every(g => near(g.b-g.a, 0.375, 0.035)) && maxEnd2 <= 5.52 && near(maxEnd2, 5.5, 0.03) &&
       near(pm2[root2.id] && pm2[root2.id].dur, 4.5, 0.02) && near(pm2[ids.a].dur, 4.5, 0.02) && near(pm2[ids.b].dur, 4.5, 0.02) && near(pm2[ids.c].dur, 4.5, 0.02) &&
       steps2.length === 3 && steps2.every((g,i) => { const v = pm2[g.id] || {}; return near(v.time !== undefined ? v.time : g.time, [1,2.5,4][i], 0.03) && near(v.dur, 1.5, 0.03); }) &&
       scaledCopiesOk && !pm2[ids.d] && !pm2[ids.a2] && s2.strip.inputVal === '1.50',
      'S3 输入 1.50 应用：窗口 1–5.50s，根组/3 步骤组/3 成员动作(4.5s)/12 机位切点与时长等比 1.5 倍，12 段各 0.375s 连续覆盖，尾点统一 5.50s 不漂移',
      JSON.stringify({ range: s2.range, segDur2, roots: pm2[root2.id], stepIds: steps2.map(g=>[g.id,pm2[g.id]]), ends2, maxEnd2, minEnd2, scaledCopiesOk, val: s2.strip.inputVal }));

    await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); i.focus(); i.value='abc'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true;})()`); await sleep(200);
    const invS = await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); const s=window._mmConvState(); return {val:i.value, pending:s.pendingCount, end:s.range.end};})()`);
    ok(invS && invS.val === '1.50' && invS.pending === 19 && near(invS.end, 5.5, 0.03),
      'S3b 非法输入 abc 按 Enter 不生效且输入框立即回显当前倍率 1.50（不残留 abc），暂存与窗口不变', JSON.stringify(invS));
    await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); i.blur(); return true;})()`); await sleep(150);

    await ev(`window._revertPendingEdits()`); await sleep(600);
    const s3 = await snap();
    ok(near(s3.range.start, 1, 0.02) && near(s3.range.end, 4, 0.03) && s3.pending === 0 && s3.segments.length === 12 && s3.segments.every(g => near(g.b-g.a, 0.25, 0.02)) && s3.strip.inputVal === '1.00',
      'S4 撤销暂存：窗口回 1–4s、12 段各 0.25s、倍率回 1.00，原动作与组窗均未落盘', JSON.stringify({ range: s3.range, pending: s3.pending, val: s3.strip.inputVal, acts: s3.acts }));

    await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); i.focus(); i.value='1.50'; i.blur(); return true;})()`); await sleep(700);
    await ev(`window._deployPendingEdits()`); await sleep(900);
    const s4 = await snap();
    const root4 = s4.groups.find(g => g.root), steps4 = s4.groups.filter(g => g.seq);
    const ends4 = s4.copies.map(c => +(c.time + c.dur).toFixed(3));
    const stepEnds4 = [2.5, 4, 5.5];
    const perStepEndsOk = s4.copies.length === 12 && s4.copies.every(c => {
      const hit = stepEnds4.find(e => c.time >= e - 1.51 && c.time < e - 1e-4);
      return hit != null && near(c.time + c.dur, hit, 0.03);
    });
    ok(s4.pending === 0 && s4.acts.A && near(s4.acts.A.time, 1, 0.02) && near(s4.acts.A.dur, 4.5, 0.03) && near(s4.acts.B.dur, 4.5, 0.03) && near(s4.acts.C.dur, 4.5, 0.03) &&
       near(s4.acts.D.dur, 3, 0.02) && near(s4.acts.D.time, 1, 0.02) && near(s4.acts.A2.time, 7, 0.02) && near(s4.acts.A2.dur, 2, 0.02) &&
       near(root4.dur, 4.5, 0.03) && steps4.length === 3 && steps4.every((g,i) => near(g.time, [1,2.5,4][i], 0.03) && near(g.dur, 1.5, 0.03)) &&
       perStepEndsOk && near(Math.max(...ends4), 5.5, 0.03) && near(s4.range.end, 5.5, 0.03) && s4.strip.inputVal === '1.00' && s4.segments.length === 12,
      'S5 1.50 部署落盘：A/B/C 动作 4.5s，根组 4.5s，步骤组 1/2.5/4 各 1.5s，12 条机位同尾 5.50s；D 轴动作与 A 后段 7–9s 完全未变，倍率回基准 1.00',
      JSON.stringify({ acts: s4.acts, root4, steps4: steps4.map(g=>[g.time,g.dur]), ends4, range: s4.range, val: s4.strip.inputVal }));

    const tailR = await rectOf('#mmConvTailHandle');
    const bar4 = s4.rows[0] && s4.rows[0].bar;
    const pxs4 = bar4.w / (s4.range.end - s4.range.start);
    await drag(tailR.cx, tailR.cy, tailR.cx + Math.round(pxs4 * 0.5), tailR.cy, 10);
    const s5 = await snap();
    const root5 = s5.groups.find(g => g.root);
    const pm5 = s5.pendingMap;
    const ends5 = await ev(`(()=>{const p=window._cutPlayer; const m=window._pendingSnapshot(); return p.cameraTrack.nodes.filter(n=>n.copyOf).map(c=>{const v=m.get(c.id)||{}; return +(Number(v.time!==undefined?v.time:c.time)+Number(v.duration!==undefined?v.duration:c.duration)).toFixed(3);});})()`);
    ok(tailR && near(s5.range.end, 6, 0.14) && s5.pending > 0 && near(pm5[root5.id] && pm5[root5.id].dur, 5, 0.12) &&
       near(pm5[ids.a] && pm5[ids.a].dur, 5, 0.12) &&
       pm5[ids.d] === undefined && pm5[ids.a2] === undefined &&
       ends5.length === 12 && near(Math.max(...ends5), 6, 0.08) && s5.segments.length === 12 &&
       near(parseFloat(s5.strip.inputVal), 1.11, 0.03),
      'S6 三人序列拖 F4 尾部 +0.5s：整段按比例放大到约 6.00s（组窗/三动作约 5.0s、12 机位同尾 6.00s），倍率框同步显示约 1.11（不再跳回 1.00），D 轴/A 后段不触碰',
      JSON.stringify({ range: s5.range, pending: s5.pending, rootPend: pm5[root5.id], aPend: pm5[ids.a], ends5, tailR, pxs4, val: s5.strip.inputVal }));
    await ev(`document.getElementById('mmConvScalePlus').click()`); await sleep(650);
    const s5b = await snap();
    const root5b = s5b.groups.find(g => g.root), pm5b = s5b.pendingMap;
    ok(near(s5b.range.end, 6.45, 0.16) && near(parseFloat(s5b.strip.inputVal), 1.21, 0.03) && s5b.pending > 0 &&
       near(pm5b[root5b.id] && pm5b[root5b.id].dur, 5.45, 0.16) && s5b.segments.length === 12,
      'S6b 拖 F4 尾部后继续点 ▶：沿用同一基准从约 1.11 增至约 1.21（窗口约 6.45s、组窗约 5.45s），倍率框与几何同源不叠加错位',
      JSON.stringify({ range: s5b.range, pending: s5b.pending, rootPend: pm5b[root5b.id], val: s5b.strip.inputVal, segs: s5b.segments.length }));
    await ev(`window._revertPendingEdits()`); await sleep(600);
    const s6 = await snap();
    ok(near(s6.range.end, 5.5, 0.05) && s6.pending === 0 && s6.strip.inputVal === '1.00', 'S7 拖尾及叠点后的暂存可撤销：窗口回 5.50s、暂存清空、倍率回 1.00', JSON.stringify({ range: s6.range, pending: s6.pending, val: s6.strip.inputVal }));

    // ===== T 两人错峰 reverse（非序列）同样可倍率，且不再依赖 steps：A 1–4 / B 2–5 =====
    await ev(`window._mmCloseConv(true)`); await sleep(350);
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.tracks.length=0; p.cameraTrack.nodes=[]; if(Array.isArray(p.subtitles))p.subtitles.length=0; if(Array.isArray(p.effects))p.effects.length=0; p.addTrack('A',[8,0,6]); p.addTrack('B',[12,0,6]); const a=p.addNode('A',{type:'talk',duration:3,position:[8,0,6],facing:1.57,label:'A说'},1); const b=p.addNode('B',{type:'talk',duration:3,position:[12,0,6],facing:-1.57,label:'B说'},2); window.__a=a.id; window.__b=b.id; window.__d=null; window.__a2=null; window._refreshAll(); return true;})()`);
    await sleep(450);
    await ev(`document.getElementById('scanConvergeBtn').click()`); await sleep(350);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>x.textContent.includes('生成')); if(b)b.click(); return !!b;})()`);
    await sleep(1800);
    await ev(`(()=>{const ps=[...document.querySelectorAll('body div')].filter(d=>d.style&&d.style.position==='fixed'&&/同框|生成/.test(d.textContent||'')); const p=ps[ps.length-1]; const b=p&&[...p.querySelectorAll('button')].find(x=>/关闭|取消|完成|确定/.test(x.textContent)); if(b)b.click(); return true;})()`);
    await sleep(450);
    await ev(`(()=>{window._openMinimap(window.__a,'A'); const be=document.getElementById('minimapModeEdit'); if(be&&!be.classList.contains('active'))be.click(); window._mmOpenConvergeByNode(window.__a); return true;})()`); await sleep(800);
    ids.a = await ev(`window.__a`); ids.b = await ev(`window.__b`); ids.d = null; ids.a2 = null; ids.c = null;
    const t0s = await snap();
    await ev(`(()=>{const i=document.getElementById('mmConvScaleInput'); i.focus(); i.value='1.50'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true;})()`); await sleep(700);
    const t1s = await snap();
    const tCopies = await ev(`(()=>{const p=window._cutPlayer; const m=window._pendingSnapshot(); return p.cameraTrack.nodes.filter(n=>n.copyOf).map(c=>{const v=m.get(c.id)||{}; return {time:v.time!==undefined?v.time:c.time,dur:v.duration!==undefined?v.duration:c.duration,ot:c.time,od:c.duration};});})()`);
    const tm = t1s.pendingMap;
    const tg = id => (tm.get ? tm.get(id) : tm[id]) || {};
    const tCopiesOk = tCopies.length === 4 && tCopies.every(c => near(c.time, 2 + (c.ot - 2) * 1.5, 0.03) && near(c.time + c.dur, 6.5, 0.035));
    ok(t0s.copies.length === 4 && near(t0s.range.start, 2, 0.03) && near(t0s.range.end, 5, 0.03) && t0s.segments.length === 4 && t0s.strip.inputVal === '1.00',
      'T1 两人错峰 reverse 初始：窗口 2–5s、4 条机位 4 段连续，头部倍率 1.00', JSON.stringify({ range: t0s.range, copies: t0s.copies, segs: t0s.segments }));
    ok(near(t1s.range.start, 2, 0.03) && near(t1s.range.end, 6.5, 0.04) && t1s.segments.length === 4 && near(t1s.segments[3].b, 6.5, 0.04) &&
       near(tg(ids.b).dur, 4.5, 0.03) && near(tg(ids.a).dur, 4.5, 0.03) && near(tg(ids.a).time !== undefined ? tg(ids.a).time : 1, 1, 0.02) &&
       tCopiesOk && t1s.pending === 7 && t1s.strip.inputVal === '1.50',
      'T2 两人错峰倍率 1.50：窗口 2–6.5s，A(起1)/B(起2) 动作时长同×1.5，4 条 reverse 机位切点/时长相对起点等比放大并同收 6.5s（暂存 7 节点）',
      JSON.stringify({ range: t1s.range, segs: t1s.segments, acts: t1s.acts, tm: [...tm.entries ? tm.entries() : []], tCopies, val: t1s.strip.inputVal }));
    await ev(`window._revertPendingEdits()`); await sleep(500);
    const t2s = await snap();
    ok(near(t2s.range.end, 5, 0.03) && t2s.pending === 0, 'T3 两人倍率暂存撤销回 2–5s、倍率 1.00', JSON.stringify({ range: t2s.range, pending: t2s.pending }));

    ok(exs.length === 0 && dialogs.length === 0, 'E 全程零 JS 异常、零弹窗', JSON.stringify({ exs: exs.slice(0, 3), dialogs }));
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