/**
 * P52-mm-identity.cjs —— 第52轮新增判据：小地图「空轨幽灵 / 人物身份 / 朝向入口」
 *
 * 为什么一个文件四条断言：四条共享同一份「三轨（两有内容 + 一空轨）+ 打开小地图」前置状态，
 * 拆开等于四次 headless 冷启动（各 ~15s）与四份重复造场景。仓库先例：P51-mm-closure 同款。
 *
 * 断言（对应 工单-第52轮 §六）：
 *   R1 空轨零标记：空轨出生点 canvas 坐标上 arc 数 = 0（修 U1：两个角色三个点）
 *                  且 trackPoints / playheads 均不含该轨
 *   R2 身份辨识：每轨焦点人形恰 1（守 probe-w15-audit B2/B4 口径）
 *                + 非焦点站小胸像被真的画出来（__mmMiniBustDraws.total > 0，且 charId 属于现有轨道）
 *   R3 朝向入口：右键「改朝向 · 终点」后 facingEdit 环心(px,py) 与动作点 canvas 坐标差 ≤ 1.5px（修 Q3 漂 339px）
 *   R4 切人即定位：点与播放头同格的「别人的动作点」⇒ activeCharId 切换 + curNodeId=该节点 + 时间头落到段起点（修 Q2）
 *
 * 纪律：
 *   · 页面坐标 ≠ canvas 局部坐标：arc 记录的是 canvas 局部 ⇒ 一律 `_minimapToScreen() - rect` 后再比。
 *   · 带推进率/时序断言的套件**禁止并行跑**（第51轮踩过：两套 headless 争 CPU ⇒ 假红）。本判据无推进率断言，仍建议串行。
 *
 * 依赖：需要 5010 在跑（requires: server5010）。退出码 0=全绿，3=有红/无页面。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9459;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-mmidentity-' + PORT);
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
  const clickAt = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
    await sleep(50);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    await sleep(280);
  };
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 200000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await sleep(2600);

    // ===== 场景：A 两动作（固定+位移）、B 一动作（与出生点同格 = 复现 Q2）、C 空轨 =====
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [2,0,2]);
      const a1 = p.addNode('A', { type:'wave', duration:2, position:[5,0,5] }, 0.5);
      const a2 = p.addNode('A', { type:'walk', duration:3, path:[[5,0,5],[9,0,9]] }, 3.0);
      p.addTrack('villager', [12,0,12]);
      const b1 = p.addNode('B', { type:'wave', duration:2, position:[12,0,12] }, 1.0);
      p.addTrack('wizard', [22,0,22]);                       // 空轨：无 node / 无宏
      window._refreshAll();
      // Canvas arc 钩子：记录一帧里每个圆/弧的圆心与半径（只记录，不改绘制）
      window.__arcLog = [];
      const proto = CanvasRenderingContext2D.prototype;
      if (!proto.__hooked) {
        const orig = proto.arc;
        proto.arc = function (x, y, r, a0, a1, ccw) {
          if (window.__arcLog && window.__arcLog.length < 8000) window.__arcLog.push({ x: Math.round(x*10)/10, y: Math.round(y*10)/10, r: Math.round(r*10)/10 });
          return orig.call(this, x, y, r, a0, a1, ccw);
        };
        proto.__hooked = true;
      }
      return { a1: a1.id, a2: a2.id, b1: b1.id, tracks: p.tracks.map(t => t.id) };
    })()`);
    ok(setup && setup.tracks && setup.tracks.join(',') === 'A,B,C', 'R0 造场景成功（A/B 有内容 + C 空轨）', JSON.stringify(setup && setup.tracks));

    await ev(`window._openMinimap && window._openMinimap('A'); true`);
    await sleep(700);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
    await sleep(450);

    // ===== R1 空轨零标记 =====
    const r1 = await ev(`(()=>{
      const c = document.getElementById('minimapCanvas'); const rc = c.getBoundingClientRect();
      const p = window._cutPlayer; const t = p.tracks.find(t => t.id === 'C');
      const s = window._minimapToScreen(t.position[0], t.position[2]);
      const cx = s.x - rc.left, cy = s.y - rc.top;
      const near = (window.__arcLog || []).filter(q => Math.abs(q.x - cx) < 3 && Math.abs(q.y - cy) < 3).map(q => q.r);
      const d = window._minimapDebug();
      return { arcs: near,
        inTrackPoints: (d.trackPoints || []).filter(it => it.charId === 'C').length,
        inPlayheads: (d.playheads || []).filter(q => q.charId === 'C').length,
        playheads: (d.playheads || []).map(q => q.charId) };
    })()`);
    ok(r1 && r1.arcs.length === 0, 'R1a 空轨出生点坐标上零绘制（' + (r1 ? r1.arcs.length : '?') + ' 个 arc）', JSON.stringify(r1 && r1.arcs));
    ok(r1 && r1.inTrackPoints === 0, 'R1b 空轨不进 trackPoints（无出生点/无轨迹）', r1 && r1.inTrackPoints);
    ok(r1 && r1.inPlayheads === 0, 'R1c 空轨不画播放头（播放侧 buildMacro 也不 spawn）', JSON.stringify(r1 && r1.playheads));

    // ===== R2 身份辨识 =====
    const r2 = await ev(`(()=>{const d = window._minimapDebug();
      return { bust: d.miniBustDraws, av: d.avatarDraws, tracks: window._cutPlayer.tracks.map(t => ({ id: t.id, skin: t.skin, n: (t.nodes||[]).length })) };})()`);
    const av = r2.av || {};
    // 只对有内容的轨道断言（空轨本就不该画人形 —— 正是 R1 的口径；含空轨断言会把"正确"判成红）
    const contentTracks = r2.tracks.filter(t => t.n > 0);
    ok(contentTracks.every(t => (av[t.skin] || 0) === 1), 'R2a 每有内容轨焦点人形恰 1（守 B2/B4 口径）', JSON.stringify(av));
    ok(!!r2.bust && r2.bust.total > 0, 'R2b 非焦点站画出了小胸像（' + (r2.bust ? r2.bust.total : 0) + ' 枚）', JSON.stringify(r2.bust));
    const ids = new Set(r2.tracks.map(t => t.id));
    ok(!!r2.bust && Object.keys(r2.bust.byChar || {}).every(k => ids.has(k)), 'R2c 小胸像身份色只落在现有轨道 id 上', JSON.stringify(r2.bust && r2.bust.byChar));

    // ===== R3 右键「改朝向 · 终点」环心 = 动作点 =====
    const dA = await ev(`window._minimapDebug()`);
    const mv = (dA.trackPoints || []).find(it => it.nodeId === setup.a2 && it.kind === 'move');
    ok(!!mv && mv.pts.length >= 2, 'R3a 位移动作点可取证', JSON.stringify(mv && mv.nodeId));
    if (mv && mv.pts.length >= 2) {
      const endP = mv.pts[mv.pts.length - 1];
      const endS = await ev(`window._minimapToScreen(${endP[0]}, ${endP[1]})`);
      await clickAt(endS.x, endS.y, 'right');
      const picked = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return 'NO_MENU';
        const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('改朝向 · 终点'));
        if(!b) return 'NO_ITEM'; b.click(); return 'OK';})()`);
      await sleep(300);
      const fe = await ev(`(()=>{const d=window._minimapDebug(); const c=document.getElementById('minimapCanvas'); const rc=c.getBoundingClientRect();
        const s=window._minimapToScreen(${endP[0]}, ${endP[1]});
        return { fe: d.facingEdit, exp: { x: s.x-rc.left, y: s.y-rc.top } };})()`);
      ok(picked === 'OK', 'R3b 右键菜单能选中「改朝向 · 终点」', picked);
      const dd = fe && fe.fe ? Math.hypot(fe.fe.px - fe.exp.x, fe.fe.py - fe.exp.y) : 999;
      ok(dd <= 1.5, 'R3c 朝向环心 = 动作点（偏差 ' + (Number.isFinite(dd) ? dd.toFixed(2) : '?') + 'px ≤ 1.5）',
        JSON.stringify({ ring: fe && fe.fe && { x: fe.fe.px, y: fe.fe.py }, pt: fe && fe.exp }));
      // 清掉朝向态，进入 R4 前恢复干净状态
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await sleep(250);
    } else { ok(false, 'R3b 右键菜单能选中「改朝向 · 终点」', '位移动作缺失'); ok(false, 'R3c 朝向环心 = 动作点', '位移动作缺失'); }

    // ===== R4 点别人的动作点（与播放头同格）⇒ 切人 + 定位 =====
    const pre = await ev(`(()=>({ active: window._minimapDebug().activeCharId, t: window._cutPlayer.timeline.currentTime }))()`);
    const bS = await ev(`window._minimapToScreen(12, 12)`);
    await clickAt(bS.x, bS.y, 'left');
    await sleep(450);
    const r4 = await ev(`(()=>{const d=window._minimapDebug();
      return { active: d.activeCharId, cur: d.curNodeId, t: window._cutPlayer.timeline.currentTime };})()`);
    ok(r4 && r4.active === 'B', 'R4a 点别人的动作点 ⇒ 切到该人物（' + (pre && pre.active) + ' → ' + (r4 && r4.active) + '）', JSON.stringify(r4));
    ok(r4 && r4.cur === setup.b1, 'R4b 切人后该动作成为「当前动作」（curNodeId 命中）', JSON.stringify(r4 && r4.cur));
    ok(r4 && Math.abs(r4.t - 1.0) < 0.12, 'R4c 时间头落到该动作段起点 t≈1.0（实 ' + (r4 && r4.t) + '）', JSON.stringify(r4 && r4.t));

    ok(exs.length === 0, 'R5 全程零 JS 异常', JSON.stringify(exs.slice(0, 2)));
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
