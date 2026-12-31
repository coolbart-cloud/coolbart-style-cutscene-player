/**
 * P260-axis-drag-copy — 时间轴「动作块」拖拽是否走 setNodeTime 单源（第278轮）
 *
 * 为什么写这个探针：
 *   P247-integrity 的 S1 断言「html 三处时间写入全部走 setNodeTime」本轮复跑由 3 降为 2（34/2 红）。
 *   逐条查证后确认：S1 反红本身是计数口径过期（汇流图那条改走 __editStaging 暂存，字面消失），
 *   但**顺带暴露了一条它从未覆盖的路径**：
 *     cut-player.html:7599-7604（renderTimeline 动作轨节点 attachNodeDrag 的 onDrag）
 *       onDrag: (deltaSec) => { n.time = Math.max(0, Math.round((n.time + deltaSec) * 10) / 10); ... }
 *   这是**直接赋值**，绕过了 player.setNodeTime —— 而 setNodeTime 正是「偏移守恒」的唯一实现：
 *   拖来源动作时按 delta 平移整族副本（R7 裁决，第277轮）。绕过它 ⇒ 拖动作时副本留在旧时刻。
 *
 *   S2/S3/S4 三条正则只覆盖 `node.time = newTime` / `node.time = nt` / `n.time = times[i]`，
 *   本路径是 `n.time = Math.max(...)`，三条都不命中 ⇒ 判据盲区。
 *
 * 判据（不许读源码推断，一律真实鼠标 + 运行时现读）：
 *   T1 前置：动作 + 副本建成
 *   T2 前置：副本与来源同刻（偏移 0）
 *   T3 真实鼠标拖时间轴动作块 +100px ⇒ 动作 time 真的变了（拖拽链路本身可用）
 *   T4 ★ 副本 time 同步位移同量（偏移守恒；本条是核心，反红=缺陷成立）
 *   T5 对照：直接调 player.setNodeTime(actId, t) ⇒ 副本跟着变（证明单源有能力，缺的是接线）
 *   T6 对照：给副本造一个非零偏移，再拖动作 ⇒ 偏移量保持不变
 *   T7 反证：脚本内重现旧写法（直接赋值）⇒ 副本不动（证明缺陷机制就是这一行）
 *
 * 只读：不写任何项目文件。页面内存态，结束 Page.reload。
 * 用法：node 判据/P260-axis-drag-copy.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9452;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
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
  const profile = path.join(ROOT, '判据', 'p260prof-' + PORT);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,950', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass: 0, fail: 1, failures: ['CDP 连不上 5010'], exceptions: [] })); process.exit(1); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0; const waits = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (m) => {
    let j; try { j = JSON.parse(m.data); } catch (e) { return; }
    if (j.id && waits.has(j.id)) { waits.get(j.id)(j); waits.delete(j.id); }
  };
  const send = (method, params) => new Promise((res) => {
    const id = ++mid; waits.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return null;
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const disp = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 });

  await send('Page.enable'); await send('Runtime.enable');
  await sleep(1500);

  // ══════════ 前置 ══════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 15, 0]);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:1.0 }, 1.0);   // ② 副本必须在汇流范围内才可建（createCopy 前置）
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    const cp = p.createCopy(act.id, 1);
    if (window._refreshAll) window._refreshAll();
    return { actId: act.id, copyId: cp && cp.ok ? cp.node.id : null, copyOk: !!(cp && cp.ok),
             actTime: p.findNode(act.id).time, copyTime: cp && cp.ok ? p.findNode(cp.node.id).time : null };
  })()`);
  ok(setup && setup.actId && setup.copyId, 'T1 前置：动作与副本均已建成', JSON.stringify(setup));
  ok(setup && Math.abs(setup.actTime - setup.copyTime) < 1e-9, 'T2 前置：副本与来源同刻（偏移 0）',
    setup && JSON.stringify({ act: setup.actTime, copy: setup.copyTime }));
  if (!setup || !setup.copyId) {
    console.log(JSON.stringify({ pass, fail, failures, exceptions: [] }, null, 2));
    ws.close(); edge.kill(); process.exit(fail ? 1 : 0);
  }

  // ══════════ T3/T4 真实鼠标拖时间轴动作块 ══════════
  const geo = await ev(`(()=>{
    const p = window._cutPlayer;
    const el = Array.from(document.querySelectorAll('.tl-node')).find(e => e.title && e.title.indexOf('wave @') === 0);
    if (!el) return { missing: true, titles: Array.from(document.querySelectorAll('.tl-node')).slice(0,8).map(e => (e.title||'').slice(0,20)) };
    const r = el.getBoundingClientRect();
    const body = el.parentElement;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
             bw: body ? body.clientWidth : 0, total: p.getTotalDuration(),
             actTime: p.findNode(${JSON.stringify(setup.actId)}).time,
             copyTime: p.findNode(${JSON.stringify(setup.copyId)}).time };
  })()`);
  ok(geo && !geo.missing && geo.bw > 0 && geo.total > 0, 'T3a 前置：动作块可见且泳道有宽度', JSON.stringify(geo));

  let after = null;
  if (geo && !geo.missing && geo.bw > 0) {
    const pps = geo.bw / geo.total;
    await disp('mouseMoved', geo.x, geo.y);
    await disp('mousePressed', geo.x, geo.y);
    for (let i = 1; i <= 6; i++) { await disp('mouseMoved', geo.x + i * 20, geo.y); await sleep(50); }
    await disp('mouseReleased', geo.x + 120, geo.y);
    await sleep(500);
    after = await ev(`(()=>{
      const p = window._cutPlayer;
      return { actTime: p.findNode(${JSON.stringify(setup.actId)}).time,
               copyTime: p.findNode(${JSON.stringify(setup.copyId)}).time };
    })()`);
    const expSec = 120 / pps;
    ok(after && Math.abs(after.actTime - geo.actTime) > 0.05,
      'T3 真实鼠标拖动作块 ⇒ 动作 time 真的变了（拖拽链路可用）',
      JSON.stringify({ before: geo.actTime, after: after && after.actTime, expDelta: +expSec.toFixed(3) }));
    const dAct = after ? +(after.actTime - geo.actTime).toFixed(3) : null;
    const dCopy = after ? +(after.copyTime - geo.copyTime).toFixed(3) : null;
    ok(dAct !== null && dCopy !== null && Math.abs(dAct - dCopy) < 0.02,
      'T4 ★ 拖动作源 ⇒ 副本同步位移同量（偏移守恒 R7；反红=单源漏口成立）',
      JSON.stringify({ dAct, dCopy, gap: dAct !== null && dCopy !== null ? +(dAct - dCopy).toFixed(3) : null }));
  }

  // ══════════ T5 对照：直接调用单源 ⇒ 副本应跟着变 ══════════
  const ctl = await ev(`(()=>{
    const p = window._cutPlayer;
    const a0 = p.findNode(${JSON.stringify(setup.actId)}).time;
    const c0 = p.findNode(${JSON.stringify(setup.copyId)}).time;
    p.setNodeTime(${JSON.stringify(setup.actId)}, a0 + 1.0);
    return { a0, c0, a1: p.findNode(${JSON.stringify(setup.actId)}).time,
             c1: p.findNode(${JSON.stringify(setup.copyId)}).time };
  })()`);
  ok(ctl && Math.abs((ctl.a1 - ctl.a0) - (ctl.c1 - ctl.c0)) < 0.02,
    'T5 对照：直接调 setNodeTime ⇒ 副本同步位移（单源本身有该能力，缺的是接线）',
    JSON.stringify(ctl));

  // ══════════ T6 非零偏移：先拖副本造偏移，再拖动作，偏移应守恒 ══════════
  const off = await ev(`(()=>{
    const p = window._cutPlayer;
    // 造偏移：把副本推到 +0.8（模拟用户拖副本）
    const c0 = p.findNode(${JSON.stringify(setup.copyId)});
    p.setNodeTime(c0.id, c0.time + 0.8);
    const a = p.findNode(${JSON.stringify(setup.actId)}).time;
    const c = p.findNode(${JSON.stringify(setup.copyId)}).time;
    if (window._refreshAll) window._refreshAll();
    return { actTime: a, copyTime: c, offset: +(c - a).toFixed(3) };
  })()`);
  let after2 = null;
  if (off) {
    const g2 = await ev(`(()=>{
      const el = Array.from(document.querySelectorAll('.tl-node')).find(e => e.title && e.title.indexOf('wave @') === 0);
      if (!el) return { missing: true };
      const r = el.getBoundingClientRect(); const body = el.parentElement;
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), bw: body ? body.clientWidth : 0 };
    })()`);
    if (g2 && !g2.missing && g2.bw > 0) {
      await disp('mouseMoved', g2.x, g2.y);
      await disp('mousePressed', g2.x, g2.y);
      for (let i = 1; i <= 5; i++) { await disp('mouseMoved', g2.x + i * 20, g2.y); await sleep(50); }
      await disp('mouseReleased', g2.x + 100, g2.y);
      await sleep(500);
      after2 = await ev(`(()=>{
        const p = window._cutPlayer;
        const a = p.findNode(${JSON.stringify(setup.actId)}).time;
        const c = p.findNode(${JSON.stringify(setup.copyId)}).time;
        return { actTime: a, copyTime: c, offset: +(c - a).toFixed(3) };
      })()`);
    }
  }
  ok(off && after2 && Math.abs(after2.offset - off.offset) < 0.02,
    'T6 有偏移时拖来源 ⇒ 偏移量守恒（副本不被清零也不被甩开）',
    JSON.stringify({ before: off && off.offset, after: after2 && after2.offset }));

  // ══════════ T7 反证：脚本内重现旧写法，证明缺陷机制就是那一行 ══════════
  const rev = await ev(`(()=>{
    const p = window._cutPlayer;
    const a = p.findNode(${JSON.stringify(setup.actId)});
    const c0 = p.findNode(${JSON.stringify(setup.copyId)}).time;
    a.time = a.time + 0.5;                       // ← 复刻 7599-7604 的写法：直接赋值
    const c1 = p.findNode(${JSON.stringify(setup.copyId)}).time;
    return { c0, c1, moved: +(c1 - c0).toFixed(3) };
  })()`);
  ok(rev && Math.abs(rev.moved) < 1e-9,
    'T7 反证：直接赋值（旧写法复刻）⇒ 副本一动不动，确认缺陷机制',
    JSON.stringify(rev));

  await ev(`(()=>{ if (window._refreshAll) window._refreshAll(); return 1; })()`);
  await sleep(200);
  await send('Page.reload', {});

  console.log(JSON.stringify({ pass, fail, failures, exceptions: [] }, null, 2));
  ws.close(); edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.log(JSON.stringify({ pass, fail: fail + 1, failures: ['EXCEPTION ' + (e && e.message)], exceptions: [String(e && e.stack || e)] }, null, 2));
  process.exit(1);
});
