/**
 * P254-copy-time-drift — 副本 time 与来源分离的语义裁决实证（第277轮 · 任务#138）
 *
 * 为什么写这个探针：
 *   报告句：「把 F2 副本拖到 8.0s（来源动作在 2.0s）后，副本仍判 ok（不失效、不停播、
 *   图上无黄边），但播放时该副本在 8.0s 抢画面 ⇒ 与『同一动作的不同机位』语义脱节」。
 *   这句话里藏着一个**未证明的前提**：副本的 time 必须等于来源 time。
 *   本探针不假设任何一方，逐项实测四件事：
 *     ① 判定层到底读不读副本自身 time（读/不读，各自的可观测后果）
 *     ② 判定结果与播放时刻是否一致（判据 vs 所见）
 *     ③ 来源移动时副本怎么动（跟随路径存在 ⇒ 一旦与②冲突，必有一侧在说两套话）
 *     ④ 副本与来源的时刻差有没有任何界面表达
 *
 * 与 P251 同协议（headless Edge + CDP + 真实 setNodeTime 写入口），只换端口/目录。
 *
 * 断言分组（每条都能被变异证伪，变异记录见报告）：
 *   T1  副本可拖到任意时刻且不回写来源（规格书 13-…-第242轮.md G-03 / D-03）
 *   T2  T1 之后判定为 ok:true / reason:null —— 判定只锚定来源（§8.2 明文「判定不含 lane/time」）
 *   T3  该副本仍在播放宏里、事件时刻 = 它自己的时刻（判据 ok ⇔ 画面在该刻切过去，同源）
 *   T4  来源移动 ⇒ 同刻副本跟随（D-12 已关闭的路径仍在）
 *   T5  已偏移副本不被来源移动清零（本批唯一改动：位移守恒，不是绝对吸附）
 *   T6  偏移在汇流图/时间轴上就是位置差（现有可见表达，判据可自证）
 *   T7  左移越过 0 时偏移被压缩到 0 且必须点名告警（不静默）
 *   T8  拖副本永不回写来源（G-03 双向都成立）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9437;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const facts = {};
const ok = (cond, label, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(ROOT, '判据', 'p254prof-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,950', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev2 = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev2(`(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()`);
  ok(ready === true, 'A0 页面就绪（_cutPlayer 存在）', String(ready));
  if (ready !== true) {
    console.log('__P254_RESULT__');
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), facts }, null, 2));
    edge.kill(); process.exit(1);
  }

  // ═══ 前置：清场 + 建四副本（与 P251/P242B4 同构）═══
  const setup = await ev2(`(()=>{
    const p = window._cutPlayer;
    window.__p254warns = []; if (!window.__p254hook) { window.__p254hook = 1; const _w = console.warn; console.warn = function(){ try { window.__p254warns.push(Array.prototype.join.call(arguments,' ')); } catch(e){} return _w.apply(console, arguments); }; }
    p.cameraTrack.nodes.length = 0;
    p.tracks.forEach(t => { t.nodes.length = 0; });
    if (p.tracks.length < 2) p.addTrack('hero', [10, 15, 0]);
    p.tracks[0].position = [0, 15, 0];
    p.tracks[1].position = [10, 15, 0];
    const src = p.addNode('A', { type:'walk', duration:3 }, 2);
    p.addCameraNode({ type:'converge', group:'A,B', radius:8, duration:1.5 }, 2);
    const rs = [1,2,3,4].map(l => p.createCopy(src.id, l));
    window._refreshAll();
    return { srcId: src.id, srcTime: src.time, oks: rs.map(x=>x.ok), reasons: rs.map(x=>x.reason),
             trackIds: p.tracks.map(t=>t.id),
             copies: p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>({ id:n.id, lane:n.lane, time:n.time })),
             converge: p.cameraTrack.nodes.filter(n=>n.type==='converge').map(n=>({ id:n.id, time:n.time, duration:n.duration })) };
  })()`);
  facts.setup = setup;
  ok(setup && Array.isArray(setup.copies) && setup.copies.length === 4 && setup.oks.every(Boolean),
    'A1 四条副本全部建成（前置，失败则整份无意义）', JSON.stringify(setup && setup.reasons));
  if (!setup || setup.copies.length !== 4) {
    console.log('__P254_RESULT__');
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), facts }, null, 2));
    edge.kill(); process.exit(1);
  }
  const f2Id = setup.copies.find(c => c.lane === 2).id;
  const laneId = (n) => (setup.copies.find(c => c.lane === n) || {}).id;

  // ═══ T1：拖副本出窗（走真实写入口 setNodeTime，与时间轴/汇流图部署同一条）═══
  const drift = await ev2(`(()=>{
    const p = window._cutPlayer;
    const r = p.setNodeTime('${f2Id}', 8.0);
    const src = p.findNode('${setup.srcId}');
    const f2 = p.findNode('${f2Id}');
    const C = p.cameraTrack.nodes.find(n => n.type === 'converge');
    const win = Math.max((C.duration || 1.5), 3.0);
    const nearestF2Time = (()=>{ let best=null,bestErr=Infinity; for (const c of p.cameraTrack.nodes) { if (c.type!=='converge'&&c.type!=='group') continue; const w=Math.max((c.duration||1.5),3.0); const e=Math.abs(c.time - f2.time); if (e>w) continue; if (e<bestErr){bestErr=e;best=c.id;} } return best; })();
    const v = p.evaluateCopyValidity(f2);
    return { writeReturned: !!r, f2Time: f2.time, srcTime: src.time, validity: v,
             window: { Ctime: C.time, win, dist: Math.abs(C.time - f2.time), covers: Math.abs(C.time - f2.time) <= win },
             nearestConvergeForCopyTime: nearestF2Time };
  })()`);
  facts.drift = drift;
  ok(drift && drift.f2Time === 8 && drift.writeReturned === true,
    'T1a 副本可拖到任意时刻（F2 → 8.0，写入生效）', JSON.stringify(drift && { f2Time: drift.f2Time }));
  ok(drift && drift.srcTime === 2,
    'T1b 拖副本不回写来源（来源仍在 2.0）', JSON.stringify(drift && { srcTime: drift.srcTime }));
  ok(drift && drift.validity && drift.validity.ok === true && drift.validity.reason === null,
    'T2 【设计】判定仍 ok:true —— 该副本时刻已出接管窗（dist 6 > win 3），判定并未读它',
    JSON.stringify(drift && { v: drift.validity, win: drift.window, nearest: drift.nearestConvergeForCopyTime }));

  // ═══ T3：播放宏 / 编译事件是否仍含它，且时刻就是它自己的时刻 ═══
  const play = await ev2(`(async()=>{
    const p = window._cutPlayer;
    const m = p._buildPlayMacro();
    const entries = (m.camera||[]).map(e=>({ time:e.time, type:e.type, lane:e.lane, copyOf:e.copyOf }));
    const ms = await import('./js/macro-system.js?v=202612292140');
    const evs = ms.macroToTimeline(m).filter(e=>String(e.action&&e.action.type||'').startsWith('camera_'))
      .map(e=>({ time:e.time, type:e.action.type, lane:e.action.lane, copyOf:e.action.copyOf }));
    return { entries, events: evs };
  })()`);
  facts.play = play;
  const eF2 = play && (play.entries || []).find(e => e.lane === 2 && e.copyOf);
  ok(eF2 && eF2.time === 8,
    'T3a 该副本仍在播放宏里，entry.time = 8.0（未被过滤、未被改写）', JSON.stringify(eF2));
  const vF2 = play && (play.events || []).find(e => e.type === 'camera_cut' && e.lane === 2 && e.copyOf);
  ok(vF2 && vF2.time === 8,
    'T3b 编译事件时刻 = 8.0 ⇒ 判定 ok 与「画面在 8.0 切过去」同源（判据 vs 所见一致，不是错位）', JSON.stringify(vF2));
  const others = (play && play.events || []).filter(e => e.type === 'camera_cut' && e.lane !== 2 && e.copyOf).map(e => e.time);
  ok(others.length === 3 && others.every(t => t === 2),
    'T3c 其余三副本仍在 2.0（只有被拖的那条变了）', JSON.stringify(others));

  // ═══ T4/T5：来源移动 —— 同刻副本跟随，已偏移副本的偏移必须守恒 ═══
  const moved = await ev2(`(()=>{
    const p = window._cutPlayer;
    const before = p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>({ lane:n.lane, time:n.time }));
    p.setNodeTime('${setup.srcId}', 8.0);
    const src = p.findNode('${setup.srcId}');
    const after = p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>({ lane:n.lane, time:n.time, off: Math.round((n.time - src.time)*1000)/1000 }));
    return { before, after, srcTime: src.time };
  })()`);
  facts.moved = moved;
  const afterMap = {};
  (moved && moved.after || []).forEach(c => { afterMap[c.lane] = c; });
  ok(moved && moved.srcTime === 8 && [1,3,4].every(l => afterMap[l] && afterMap[l].time === 8),
    'T4 来源移到 8.0 ⇒ 同刻(偏移0)的三条副本跟随到 8.0（D-12 路径仍在）',
    JSON.stringify(moved && { src: moved.srcTime, after: moved.after }));
  ok(afterMap[2] && afterMap[2].time === 14,
    'T5a 已偏移 +6.0 的 F2 位移守恒 ⇒ 14.0（不是被吸附回 8.0）', JSON.stringify(afterMap[2]));
  ok(afterMap[2] && afterMap[2].off === 6,
    'T5b F2 相对来源的偏移逐位仍是 +6.0', JSON.stringify(afterMap[2] && afterMap[2].off));

  // ═══ T5c：判据与所见在同一条时间轴上（位置差 = 偏移）═══
  await ev2(`(()=>{ const b=document.getElementById('expandFlowBtn'); if(b) b.click(); return 1; })()`);
  await sleep(700);
  const geo = await ev2(`(()=>{
    const p = window._cutPlayer;
    window._refreshAll();
    const gA = document.querySelector('#flowCanvas g[data-node-id="${setup.srcId}"]');
    const gF = document.querySelector('#flowCanvas g[data-node-id="${f2Id}"]');
    const xA = gA ? parseFloat(gA.querySelector('rect').getAttribute('x')) : null;
    const xF = gF ? parseFloat(gF.querySelector('rect').getAttribute('x')) : null;
    const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="${f2Id}"]');
    return { xA, xF, dxPx: (xA!=null&&xF!=null)?(xF-xA):null, left: row?row.style.left:null,
             total: p.getTotalDuration(), f2: p.findNode('${f2Id}').time, src: p.findNode('${setup.srcId}').time };
  })()`);
  facts.geo = geo;
  ok(geo && geo.dxPx != null && Math.abs(geo.dxPx / 60 - 6) < 0.05,
    'T6a 汇流图上 F2 与来源的横向距离 = 6.0s×60px（偏移就是可见位置差）', JSON.stringify(geo && { dx: geo.dxPx }));
  ok(geo && geo.left && Math.abs(parseFloat(geo.left) / 100 * geo.total - 14) < 0.05,
    'T6b 时间轴 F2 块 left% × total ≈ 14.0（与宏事件同刻，不是画在一处播在另一处）',
    JSON.stringify(geo && { left: geo.left, total: geo.total }));

  // ═══ T7：左移越过 0 —— 偏移被压缩必须点名（不静默）═══
  const clamp = await ev2(`(()=>{
    const p = window._cutPlayer;
    p.setNodeTime('${laneId(3)}', 0.5);              // F3 拖到 0.5（相对来源 8.0 的偏移 = -7.5）
    window.__p254warns.length = 0;
    p.setNodeTime('${setup.srcId}', 0.2);            // 来源左移 -7.8 ⇒ F3 会落到 -7.3
    const f3 = p.findNode('${laneId(3)}');
    const f2 = p.findNode('${f2Id}');
    const src = p.findNode('${setup.srcId}');
    return { f3: f3.time, f2: f2.time, src: src.time,
             f2off: Math.round((f2.time - src.time)*1000)/1000,
             warns: window.__p254warns.slice() };
  })()`);
  facts.clamp = clamp;
  ok(clamp && clamp.f3 === 0,
    'T7a F3 左移越界 ⇒ 压到 0（时间域下限，不写负数）', JSON.stringify(clamp && { f3: clamp.f3 }));
  ok(clamp && Array.isArray(clamp.warns) && clamp.warns.some(w => w.indexOf('压到 0') >= 0 || w.indexOf('压缩') >= 0),
    'T7b 压缩必须 console.warn 点名（不静默改偏移）', JSON.stringify(clamp && clamp.warns));
  ok(clamp && clamp.f2off === 6 && Math.abs(clamp.f2 - 6.2) < 0.001,
    'T7c 未越界的 F2 偏移仍守恒（+6 ⇒ 6.2）', JSON.stringify(clamp && { f2: clamp.f2, off: clamp.f2off }));

  // ═══ T8：拖副本永不回写来源（G-03 双向）═══
  const g03 = await ev2(`(()=>{
    const p = window._cutPlayer;
    const srcBefore = p.findNode('${setup.srcId}').time;
    const srcCount = p.tracks.find(t=>t.id==='A').nodes.length;
    p.setNodeTime('${f2Id}', 9.0);
    return { srcBefore, srcAfter: p.findNode('${setup.srcId}').time, srcCount, srcCountAfter: p.tracks.find(t=>t.id==='A').nodes.length,
             f2: p.findNode('${f2Id}').time, validity: p.evaluateCopyValidity(p.findNode('${f2Id}')) };
  })()`);
  facts.g03 = g03;
  ok(g03 && Object.is(g03.srcBefore, g03.srcAfter) && g03.srcCount === g03.srcCountAfter,
    'T8 拖副本不回写来源（time 逐位相同、来源轨节点数不变）',
    JSON.stringify({ before: g03 && g03.srcBefore, after: g03 && g03.srcAfter }));

  // ═══ 事实采集（不作断言）：偏移有没有文本层表达 ═══
  const surfaces = await ev2(`(()=>{
    const p = window._cutPlayer;
    window._refreshAll();
    const f2 = p.findNode('${f2Id}');
    const src = p.findNode('${setup.srcId}');
    const info = (typeof window._camStatusInfo === 'function') ? window._camStatusInfo(f2) : null;
    const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="${f2Id}"]');
    const g = document.querySelector('#flowCanvas g[data-node-id="${f2Id}"]');
    const mm = (typeof window._computeCopyCamMarkers === 'function') ? window._computeCopyCamMarkers(p) : null;
    const mk = mm ? mm.find(m=>m.nodeId==='${f2Id}') : null;
    const texts = { sidebarHint: info ? info.hint : null, sidebarTag: info ? info.tag : null,
                    timelineTitle: row ? row.title : null,
                    flowText: g ? Array.prototype.map.call(g.querySelectorAll('text'), t=>t.textContent).join(' | ') : null };
    const blob = Object.keys(texts).map(k=>texts[k]).filter(Boolean).join(' ');
    return { off: Math.round((f2.time - src.time)*1000)/1000, texts,
             marker: mk ? { valid: mk.valid, reason: mk.reason } : null,
             anyOffsetText: /偏移|offset|\\+\\d/.test(blob) };
  })()`);
  facts.surfaces = surfaces;

  console.log('__P254_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), facts }, null, 2));
  edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(3); });
