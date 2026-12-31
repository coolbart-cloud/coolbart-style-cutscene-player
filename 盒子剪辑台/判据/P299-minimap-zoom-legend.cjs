/**
 * P299 — 小地图主图滚轮手感 + 右上图层图例（复选框显隐 / 4 预设自动记忆）
 *
 * 守什么：
 *   Z1/Z2 主图滚轮：一格 -120 恰 ×1.2，跨度按 baseSpan/newZoom 缩（修旧式二次叠 zoom）
 *   Z3/Z4 滚轮锚点：鼠标下的世界点在缩放后保持同一屏幕相对位置
 *   Z5    连续两格在同一帧内到达：仍得到 1→1.44、跨度 base/1.44、锚点不漂
 *   Z6    deltaY 比例速率：-60 的倍率小于 -120，且与 -120 的指数比例一致
 *   L1    编辑态图例 9 行、每行都有方形 checkbox；顶部 4 个预设标签
 *   L2    逐项取消勾选：状态接线、行淡化、画布像素改变（图元真的隐藏），恢复后回来
 *   L3    隐藏当前/其他人物：头像/胸像/播放头命中集合同步移除（不产生幽灵命中）
 *   L4    隐藏秒数：时间标签计数归零
 *   L5    4 个预设各自记忆并切换恢复；刷新页面后由 localStorage 恢复（active/slots）
 *   L6    图例 DOM 拦滚轮，不穿透触发主图缩放
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P299-minimap-zoom-legend.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9462;
const URL = 'http://localhost:5010/cut-player.html?rev=p299';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; failures.push(label); console.log('  FAIL ' + label + '  ' + (extra === undefined ? '' : JSON.stringify(extra))); }
};
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

function getJson(pth) {
  return new Promise(res => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pth }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch { res(null); } });
    });
    req.on('error', () => res(null));
    req.setTimeout(3000, () => { req.destroy(); res(null); });
  });
}

(async () => {
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
  const staticZ = /function zoomViewAt\(map, factor, mx, my\)/.test(htmlSrc)
    && /baseSpan \/ newZoom/.test(htmlSrc)
    && !/const newSpan = currentViewSpan\(map\) \/ newZoom;/.test(htmlSrc)
    && /function wheelZoomFactor\(/.test(htmlSrc);
  ok(staticZ, 'S1 主图缩走 baseSpan/newZoom + wheelZoomFactor（旧式 currentViewSpan/newZoom 已移除）');
  const staticL = /id="minimapLegend"/.test(htmlSrc)
    && /data-slot="4"/.test(htmlSrc)
    && /MM_LEGEND_STORE_KEY = 'boxCutMinimapLegendV1'/.test(htmlSrc);
  ok(staticL, 'S2 图例 DOM + 4 个预设标签 + localStorage 记忆键已接线');

  const profile = path.join(os.tmpdir(), 'voxel-tmp-p299-profile-' + Date.now());
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) {
      page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player'));
      if (page) break;
    }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE — 5010 未启动？'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.addTrack))()');
  ok(ready === true, 'N0 页面就绪', String(ready));
  if (ready !== true) { edge.kill(); process.exit(1); }

  const setup = async () => {
    await ev(`(()=>{
      try { localStorage.removeItem('boxCutMinimapLegendV1'); } catch (e) {}
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [0, 0, 0]);
      p.addTrack('hero', [5, 0, 1]);
      p.tracks[0].id = 'A'; p.tracks[1].id = 'B';
      p.addNode('A', { type:'walk', duration:2, label:'wa', facing:0.4, facingEnd:1.1,
        shotType:'wide', azimuth:0.2, distance:5, elevation:18,
        azimuthEnd:0.8, distanceEnd:6, elevationEnd:22, lens:55 }, 0.2);
      const trA = p.tracks[0];
      const nMove = trA.nodes[0];
      nMove.path = [[0,0,0],[2,0,0.4],[4,0,1]];
      p.addNode('A', { type:'wave', duration:2, label:'wa2', facing:2.2 }, 2.5);
      const nFixed = trA.nodes[trA.nodes.length - 1];
      nFixed.position = [3, 0, 4];
      p.addNode('B', { type:'wave', duration:2, label:'wb', facing:2.5 }, 0.6);
      p.cameraTrack.nodes = [{ id:'cam-g-1', type:'group', group:'A,B', radius:6, time:0, duration:2 }];
      window._refreshAll();
      const ob = document.getElementById('openMinimapBtn');
      if (ob) ob.click();
    })()`);
    await sleep(900);
  };
  await setup();

  const r1 = await ev(`(async()=>{
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const cv = document.getElementById('minimapCanvas');
    const nav = document.getElementById('minimapNav');
    const resetBtn = document.getElementById('minimapNavReset');
    const legend = document.getElementById('minimapLegend');
    const list = document.getElementById('mmLegendList');
    const presets = document.getElementById('mmLegendPresets');
    const dbg = () => window._minimapDebug();
    const hash = () => {
      const c = cv.getContext('2d');
      const w = cv.width, h = cv.height;
      const d = c.getImageData(0, 0, w, h).data;
      let hsh = 0;
      for (let i = 0; i < d.length; i += 97) hsh = (Math.imul(hsh, 31) + d[i]) >>> 0;
      return hsh;
    };
    const rect = () => cv.getBoundingClientRect();
    const viewOf = d => {
      const m = d.mapData;
      const span = Math.max(m.viewMaxX - m.viewMinX, m.viewMaxZ - m.viewMinZ, 1);
      return { minX:m.viewMinX, maxX:m.viewMaxX, minZ:m.viewMinZ, maxZ:m.viewMaxZ,
        cx:(m.viewMinX + m.viewMaxX) / 2, cz:(m.viewMinZ + m.viewMaxZ) / 2, span };
    };
    const toWorld = (d, mx, my) => {
      const v = viewOf(d);
      const r = rect(), pad = 0.06;
      const u = (mx - pad * r.width) / ((1 - pad * 2) * r.width);
      const vv = (my - pad * r.height) / ((1 - pad * 2) * r.height);
      return { x: v.minX + u * (v.maxX - v.minX), z: v.minZ + vv * (v.maxZ - v.minZ), u, v: vv };
    };
    const worldAt = (d, mx, my, u, vv) => {
      const v = viewOf(d);
      return { x: v.cx + (u - 0.5) * v.span, z: v.cz + (vv - 0.5) * v.span };
    };
    const wheel = async (el, x, y, deltaY) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new WheelEvent('wheel', { bubbles:true, cancelable:true,
        clientX: Math.round(r.left + x), clientY: Math.round(r.top + y), deltaY }));
    };
    const reset = async () => { resetBtn.click(); await sleep(160); };
    const clickSlot = async (n) => {
      presets.querySelector('.mm-legend-slot[data-slot="' + n + '"]').click();
      await sleep(180);
    };
    const toggle = async (key, on) => {
      const cb = list.querySelector('.mm-legend-cb[data-key="' + key + '"]');
      if (!cb) return null;
      cb.checked = on;
      cb.dispatchEvent(new Event('change', { bubbles:true }));
      await sleep(220);
      return dbg();
    };
    const out = {};
    const toggleKeys = ['current','other','path','camTraj','cams','converge','link','facing','tags'];
    const base = dbg();
    const baseHash = hash();
    out.baseCounts = {
      avatars: base.avatarDraws ? Object.values(base.avatarDraws).reduce((a,b)=>a+b,0) : 0,
      busts: base.miniBustDraws ? base.miniBustDraws.total : 0,
      tags: base.timeTagDraws ? base.timeTagDraws.total : 0,
      paths: (base.trackPoints || []).filter(p => p.kind === 'move').length,
    };
    // 图例结构
    const rows = [...list.querySelectorAll('.mm-legend-row')];
    out.legend = {
      exists: !!legend, rows: rows.length,
      cbs: list.querySelectorAll('.mm-legend-cb').length,
      slots: presets.querySelectorAll('.mm-legend-slot').length,
      checked: list.querySelectorAll('.mm-legend-cb:checked').length,
      activeSlot: dbg().layers.activeSlot,
      boxW: rows[0] ? rows[0].querySelector('.mm-legend-cb').getBoundingClientRect().width : 0,
    };
    // 逐项隐藏/恢复；记录画布像素哈希变化、状态、行淡化、专项探针
    out.toggles = {};
    for (const k of toggleKeys) {
      const before = dbg();
      const hBefore = hash();
      const dOff = await toggle(k, false);
      const hOff = hash();
      const rowOff = !!(list.querySelector('.mm-legend-row[data-key="' + k + '"]') || {}).classList?.contains('off');
      const rec = {
        vis: dOff.layers.vis[k], offClass: rowOff, hashChanged: hOff !== hBefore,
        avatars: dOff.avatarDraws ? Object.values(dOff.avatarDraws).reduce((a,b)=>a+b,0) : 0,
        busts: dOff.miniBustDraws ? dOff.miniBustDraws.total : 0,
        tags: dOff.timeTagDraws ? dOff.timeTagDraws.total : 0,
        trackPts: (dOff.trackPoints || []).length,
        activePts: (dOff.trackPoints || []).filter(p => p.active).length,
        ptChars: [...new Set((dOff.trackPoints || []).map(p => p.charId))],
        playheads: (dOff.playheads || []).length,
        playheadChars: (dOff.playheads || []).map(p => p.charId),
      };
      if (k === 'cams') rec.lastCopyMarks = (window._lastCopyMarks || []).length;
      const dOn = await toggle(k, true);
      rec.backOn = dOn.layers.vis[k] === true;
      out.toggles[k] = rec;
    }
    // 显示模式：5 行图例 + 真实 checkbox.click()（验证 label 包裹不会双触发）
    document.getElementById('minimapModeView').click();
    await sleep(220);
    const viewRows = [...list.querySelectorAll('.mm-legend-row')].map(r => r.getAttribute('data-key'));
    const viewCbCount = list.querySelectorAll('.mm-legend-cb').length;
    const viewCbTags = list.querySelector('.mm-legend-cb[data-key="tags"]');
    const viewHash0 = hash();
    if (viewCbTags) viewCbTags.click();
    await sleep(220);
    const viewOff = { tags: dbg().layers.vis.tags, hashChanged: hash() !== viewHash0 };
    if (viewCbTags) viewCbTags.click();
    await sleep(220);
    const viewOn = dbg().layers.vis.tags;
    document.getElementById('minimapModeEdit').click();
    await sleep(240);
    out.viewMode = {
      rows: viewRows, cbCount: viewCbCount,
      viewOff, viewOn, editRowsBack: list.querySelectorAll('.mm-legend-row').length,
    };
    // 预设记忆：预设1关 path/tags；切到2默认全开；预设2关 current；来回切换恢复
    await toggle('path', false);
    await toggle('tags', false);
    const after1 = dbg().layers;
    await clickSlot(2);
    const slot2 = dbg().layers;
    await toggle('current', false);
    const slot2off = dbg().layers;
    await clickSlot(1);
    const back1 = dbg().layers;
    const dom1 = {
      path: list.querySelector('.mm-legend-cb[data-key="path"]').checked,
      tags: list.querySelector('.mm-legend-cb[data-key="tags"]').checked,
      current: list.querySelector('.mm-legend-cb[data-key="current"]').checked,
    };
    await clickSlot(2);
    const back2 = dbg().layers;
    const dom2 = {
      current: list.querySelector('.mm-legend-cb[data-key="current"]').checked,
      path: list.querySelector('.mm-legend-cb[data-key="path"]').checked,
    };
    out.presets = { after1, slot2, slot2off, back1, back2, dom1, dom2 };
    // 图例区域拦滚轮：对图例发 wheel，主图 zoom 不变
    await reset();
    const zBefore = dbg().viewNav.zoom;
    await wheel(legend, 20, 16, -120);
    await sleep(180);
    out.legendWheel = { before: zBefore, after: dbg().viewNav.zoom, locked: dbg().viewNav.locked };
    // 主图滚轮：单格
    await reset();
    const r = rect();
    const mx = Math.round(r.width * 0.72), my = Math.round(r.height * 0.34);
    let d0 = dbg();
    const beforeW = toWorld(d0, mx, my);
    await wheel(cv, mx, my, -120);
    await sleep(220);
    let d1 = dbg();
    const span0 = viewOf(d0).span, span1 = viewOf(d1).span;
    const afterW1 = worldAt(d1, mx, my, beforeW.u, beforeW.v);
    out.single = { baseSpan: d0.viewNav.baseSpan, span0, span1, zoom: d1.viewNav.zoom,
      expSpan: d0.viewNav.baseSpan / 1.2, anchorDx: afterW1.x - beforeW.x, anchorDz: afterW1.z - beforeW.z };
    // 主图滚轮：再滚一格
    await wheel(cv, mx, my, -120);
    await sleep(220);
    let d2 = dbg();
    const afterW2 = worldAt(d2, mx, my, beforeW.u, beforeW.v);
    out.twice = { span1, span2: viewOf(d2).span, zoom: d2.viewNav.zoom,
      expSpan: d0.viewNav.baseSpan / 1.44, anchorDx: afterW2.x - beforeW.x, anchorDz: afterW2.z - beforeW.z };
    // 同一帧连续两格（rAF 前）：应直接 1.44、base/1.44、锚点不漂
    await reset();
    d0 = dbg();
    const beforeSync = toWorld(d0, mx, my);
    await wheel(cv, mx, my, -120);
    await wheel(cv, mx, my, -120);
    await sleep(260);
    const dSync = dbg();
    const afterSync = worldAt(dSync, mx, my, beforeSync.u, beforeSync.v);
    out.syncTwo = { zoom: dSync.viewNav.zoom, span: viewOf(dSync).span,
      expSpan: d0.viewNav.baseSpan / 1.44,
      anchorDx: afterSync.x - beforeSync.x, anchorDz: afterSync.z - beforeSync.z };
    // 比例速率：deltaY -60 → 1.2^0.5 ≈ 1.095445；+120 → ÷1.2
    await reset();
    await wheel(cv, mx, my, -60);
    await sleep(200);
    const dHalf = dbg();
    await reset();
    await wheel(cv, mx, my, 120);
    await sleep(200);
    const dOut = dbg();
    out.rate = { halfZoom: dHalf.viewNav.zoom, expHalf: Math.pow(1.2, 0.5),
      outZoom: dOut.viewNav.zoom, expOut: 1 / 1.2 };
    return out;
  })()`);

  if (r1 && r1.__ex) {
    ok(false, 'R1 浏览器探针脚本执行无异常', r1.__ex);
  } else {
    ok(r1 && r1.baseCounts && r1.baseCounts.avatars > 0, 'B0 场景有人物头像（基线）', r1 && r1.baseCounts);
    ok(r1.legend.exists && r1.legend.rows === 9 && r1.legend.cbs === 9,
      'L1a 编辑态图例 9 行且每行有 checkbox', r1.legend);
    ok(r1.legend.slots === 4 && r1.legend.activeSlot === 1 && r1.legend.checked === 9,
      'L1b 顶部 4 个预设标签，默认预设1全勾选', r1.legend);
    ok(r1.legend.boxW >= 8 && r1.legend.boxW <= 14, 'L1c 复选框是方形小选框', r1.legend.boxW);

    const T = r1.toggles || {};
    for (const k of ['current','other','path','camTraj','cams','converge','link','facing','tags']) {
      const t = T[k] || {};
      ok(t.vis === false && t.offClass === true && t.backOn === true,
        'L2 ' + k + ' 取消勾选 → 状态false + 行淡化；恢复true', t);
    }
    ok(T.current && T.current.activePts === 0
      && !T.current.ptChars.includes('A') && !T.current.playheadChars.includes('A'),
      'L3a 隐藏当前人物：当前轨 A 的头像/播放头/命中点同步移除（B 保留）', T.current);
    ok(T.other && T.other.activePts > 0 && T.other.ptChars.length > 0 && T.other.ptChars.every(c => c === 'A')
      && T.other.playheadChars.length > 0 && T.other.playheadChars.every(c => c === 'A'),
      'L3b 隐藏其他人物：其他轨 B 的胸像/播放头/命中移除，当前轨 A 仍在', T.other);
    ok(T.tags && T.tags.tags === 0 && r1.baseCounts.tags > 0,
      'L4 隐藏秒数：时间标签计数归零（基线>0）', { base: r1.baseCounts.tags, off: T.tags && T.tags.tags });
    const hiddenChange = ['current','other','path','camTraj','cams','converge','link','facing','tags'].filter(k => T[k] && !T[k].hashChanged);
    ok(hiddenChange.length === 0, 'L2b 9 项图元逐项隐藏后画布像素均确实改变', hiddenChange);
    const VM = r1.viewMode || {};
    ok(VM.rows && VM.rows.length === 5 && VM.cbCount === 5 && VM.editRowsBack === 9,
      'L7a 显示态图例 5 行且每行有 checkbox；切回编辑态恢复 9 行', VM);
    ok(VM.viewOff && VM.viewOff.tags === false && VM.viewOff.hashChanged === true && VM.viewOn === true,
      'L7b 显示态真实点击 checkbox 即可隐藏/恢复秒数图元', VM);

    const P = r1.presets || {};
    ok(P.after1 && P.after1.slots[1].path === false && P.after1.slots[1].tags === false,
      'L5a 预设1自动记忆 path=false/tags=false', P.after1 && P.after1.slots);
    ok(P.slot2 && P.slot2.activeSlot === 2 && P.slot2.vis.path === true && P.slot2.vis.tags === true,
      'L5b 切到预设2：独立默认全开', P.slot2);
    ok(P.back1 && P.back1.activeSlot === 1 && P.back1.vis.path === false && P.back1.vis.tags === false && P.back1.vis.current === true,
      'L5c 回预设1：恢复 path/tags 关闭', P.back1);
    ok(P.back2 && P.back2.activeSlot === 2 && P.back2.vis.current === false && P.back2.vis.path === true,
      'L5d 回预设2：恢复 current 关闭', P.back2);
    ok(P.dom1 && P.dom1.path === false && P.dom1.tags === false && P.dom1.current === true
      && P.dom2 && P.dom2.current === false && P.dom2.path === true,
      'L5e DOM 复选框随预设切换同步', { dom1: P.dom1, dom2: P.dom2 });

    ok(near(r1.legendWheel.before, 1, 1e-6) && near(r1.legendWheel.after, 1, 1e-6),
      'L6 图例区域滚轮不穿透主图缩放', r1.legendWheel);

    ok(near(r1.single.zoom, 1.2, 1e-6) && near(r1.single.span1, r1.single.expSpan, 0.02),
      'Z1 单格 -120：zoom=1.2，跨度=base/1.2（非 base/1.44）', r1.single);
    ok(Math.abs(r1.single.anchorDx) < 0.03 && Math.abs(r1.single.anchorDz) < 0.03,
      'Z2 单格滚轮鼠标下世界锚点不漂', r1.single);
    ok(near(r1.twice.zoom, 1.44, 1e-6) && near(r1.twice.span2, r1.twice.expSpan, 0.03),
      'Z3 二格连续：zoom=1.44，跨度=base/1.44', r1.twice);
    ok(Math.abs(r1.twice.anchorDx) < 0.04 && Math.abs(r1.twice.anchorDz) < 0.04,
      'Z4 二格缩放后锚点仍不动', r1.twice);
    ok(near(r1.syncTwo.zoom, 1.44, 1e-6) && near(r1.syncTwo.span, r1.syncTwo.expSpan, 0.03)
      && Math.abs(r1.syncTwo.anchorDx) < 0.04 && Math.abs(r1.syncTwo.anchorDz) < 0.04,
      'Z5 同一帧两格：zoom/跨度/锚点都正确（不读旧 map.view）', r1.syncTwo);
    ok(near(r1.rate.halfZoom, r1.rate.expHalf, 1e-5) && near(r1.rate.outZoom, r1.rate.expOut, 1e-5),
      'Z6 deltaY 比例速率：-60≈1.0954，+120≈0.8333', r1.rate);
  }

  // 刷新页面：预设记忆从 localStorage 恢复（此时预设2 激活且 current=false）
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);
  const r2 = await ev(`(async()=>{
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const ob = document.getElementById('openMinimapBtn');
    if (ob) ob.click();
    await sleep(700);
    const d = window._minimapDebug();
    const list = document.getElementById('mmLegendList');
    const presets = document.getElementById('mmLegendPresets');
    return {
      activeSlot: d.layers.activeSlot,
      vis: d.layers.vis,
      slot1: d.layers.slots[1],
      slot2: d.layers.slots[2],
      domCurrent: !!(list.querySelector('.mm-legend-cb[data-key="current"]') || {}).checked,
      domPath: !!(list.querySelector('.mm-legend-cb[data-key="path"]') || {}).checked,
      activeDom: (presets.querySelector('.mm-legend-slot.active') || {}).getAttribute ? presets.querySelector('.mm-legend-slot.active').getAttribute('data-slot') : null,
    };
  })()`);
  ok(r2 && r2.activeSlot === 2 && r2.vis.current === false && r2.vis.path === true,
    'L5f 刷新后恢复激活预设2及勾选组合（localStorage）', r2);
  ok(r2 && r2.slot1 && r2.slot1.path === false && r2.slot1.tags === false
    && r2.slot2 && r2.slot2.current === false,
    'L5g 刷新后预设1/2各自记忆完整保留', r2 && { s1: r2.slot1, s2: r2.slot2 });
  ok(r2 && r2.domCurrent === false && r2.domPath === true && String(r2.activeDom) === '2',
    'L5h 刷新后 DOM 勾选/激活标签与记忆一致', r2 && { activeDom: r2.activeDom, domCurrent: r2.domCurrent, domPath: r2.domPath });

  ok(exs.length === 0, 'E1 全程零页面异常', exs.slice(0, 5));

  console.log('\n════════ P299 汇总 ════════');
  console.log('PASS=' + pass + '  FAIL=' + fail);
  console.log(fail === 0 ? 'ALL-PASS' : 'FAILED: ' + failures.join(' | '));
  try { ws.close(); } catch (e) {}
  edge.kill();
  process.exit(fail > 0 ? 1 : 0);
})();