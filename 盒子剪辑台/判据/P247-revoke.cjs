/**
 * P247-revoke — 第247轮 B7「监督闭环」判据（1-1 / 1-2 / 1-3 / X-2 / 5-4）
 *
 * 与 P247-integrity 同款最小 CDP（sixway-lib.boot 本机卡死，见 B4-E1）。
 * 本文件在**改产品代码之前**跑必须红，改完必须绿，随后由 P247-revoke-mutate.cjs 逐条杀死。
 *
 * 断言分段：
 *   A  1-1 编译层：copyOf/lane 必须进 camera_cut 事件（副本带值、普通 cut 显式 null）
 *   B  1-1 执行层：seek 到副本时刻，player.activeCamIdentity 报告现在第几层、源自谁
 *   C  1-2 播放宏过滤：来源失效后 _buildPlayMacro 不产出该副本；buildMacro 原样保留（5-4）
 *   D  1-3 运行时二次校验：时间线已 load 的情况下删源，副本事件不得再抢画面
 *   E  X-2 导入孤儿：copyOf 指向不存在 id 时必须 warn，且节点保留（不静默、不丢数据）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9442;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-b7-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1400,900', URL], { stdio: 'ignore' });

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
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'Z0 页面就绪', String(ready));
  if (ready !== true) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2)); edge.kill(); process.exit(1); }

  // ══════════════ 造数据：2 人 + 汇流 + 1 普通 cut(0.5s) + 4 副本(2/3/4/5s) ══════════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [-4, 15, 0]);
    p.addTrack('hero', [4, 15, 0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:6.0 }, 1.0);
    // 普通 cut（非副本）：用来验证「身份必须被清空」，不能残留上一刀
    const plain = p.addCameraNode({ type:'cut', shotType:'WIDE', subject:'A', distance:6 }, 0.5);
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (!r.ok) { copies.push({ lane, err: r.reason }); continue; }
      p.setCameraParam(r.node.id, 'shotType', 'WIDE');
      p.setCameraParam(r.node.id, 'distance', 4 + (lane - 1) * 3);
      r.node.time = 1 + lane;              // 2/3/4/5
      copies.push({ lane, id: r.node.id, dist: 4 + (lane - 1) * 3, time: r.node.time });
    }
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    return { actId: act.id, plainId: plain ? plain.id : null, copies };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4 && setup.copies.every(c => c.id),
    'A0 前置：四副本建成（否则后续断言测的是空）', JSON.stringify(setup && setup.copies));
  ok(setup && !!setup.plainId, 'A0b 前置：普通 cut 建成', String(setup && setup.plainId));
  const c3 = setup.copies[2];   // lane=3，time=4

  // ══════════════ A · 1-1 编译层身份 ══════════════
  const a = await ev(`(async()=>{
    const p = window._cutPlayer;
    const ms = await import('./js/macro-system.js?v=202612292140');
    const evs = ms.macroToTimeline(p._buildPlayMacro());
    const cuts = evs.filter(e => e.action && e.action.type === 'camera_cut');
    return cuts.map(e => ({
      t: e.time,
      hasCopyOf: Object.prototype.hasOwnProperty.call(e.action,'copyOf'),
      copyOf: e.action.copyOf === undefined ? '__absent__' : e.action.copyOf,
      hasLane: Object.prototype.hasOwnProperty.call(e.action,'lane'),
      lane: e.action.lane === undefined ? '__absent__' : e.action.lane,
      dist: e.action.distance,
    }));
  })()`);
  ok(a && !a.__ex, 'A1 编译可执行', JSON.stringify(a && a.__ex));
  const copyCuts = (a || []).filter(x => typeof x.copyOf === 'string' && x.copyOf !== '__absent__');
  const plainCuts = (a || []).filter(x => x.copyOf === null);
  ok(copyCuts.length === 4,
    'A2 【1-1】四条副本事件都带 copyOf（执行层才知道「本刀源自哪个动作」）', JSON.stringify(a));
  ok(copyCuts.length === 4 && copyCuts.every(x => x.lane >= 1 && x.lane <= 4),
    'A3 【1-1】四条副本事件都带 lane=1..4（叠放优先级有权威值，不只靠行序）', JSON.stringify(copyCuts.map(x => x.lane)));
  ok(plainCuts.length === 1 && plainCuts[0].lane === null && plainCuts[0].hasLane === true,
    'A4 【1-1】普通 cut 显式 copyOf=null / lane=null（不是缺键——缺键会让 seek 残留上一刀身份）', JSON.stringify(plainCuts));

  // ══════════════ B · 1-1 执行层身份 ══════════════
  const b = await ev(`(()=>{
    const p = window._cutPlayer;
    const read = () => (typeof p.getActiveCamIdentity === 'function')
      ? p.getActiveCamIdentity() : '__absent__';
    p.seek(${c3.time + 0.5});
    const f3 = read();
    p.seek(0.6);
    const plain = read();
    return { f3, plain, hasGetter: typeof p.getActiveCamIdentity };
  })()`);
  ok(b && b.f3 && typeof b.f3 === 'object' && b.f3.lane === 3 && b.f3.copyOf === (setup && setup.actId),
    'B1 【1-1】seek 到 F3 时刻，执行层身份 = {lane:3, copyOf:来源}',
    JSON.stringify(b && { f3: b.f3 }));
  ok(b && b.plain === null,
    'B2 【1-1】seek 到普通 cut 时刻，身份被清成 null（不残留上一刀）', JSON.stringify(b && b.plain));
  ok(b && b.hasGetter === 'function',
    'B3 【1-1】提供 player.getActiveCamIdentity()（界面读身份的唯一入口）', JSON.stringify(b && b.hasGetter));

  // ══════════════ C · 1-2 播放宏过滤 + 5-4 文本保留 ══════════════
  // 失效有两种，语义不同（B6 的 X-4 已把「源被删」变成级联删副本，副本不复存在）：
  //   ① orphan（源被删）→ X-4 级联删除，宏文本里副本也没了 —— 不适用「文本保留」；
  //   ② out_of_range（源移出汇流范围，副本仍在）→ 副本必须停播、宏文本必须原样保留。
  // 本段测 ②：把汇流半径收到 1 格，成员包围盒远大于 1 ⇒ 条件③不成立。
  const c = await ev(`(()=>{
    const p = window._cutPlayer;
    const before = (p._buildPlayMacro().camera || []).filter(x => x.copyOf).length;
    const g = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    if (!g) return { err: 'no converge node' };
    const oldR = g.radius;
    g.radius = 1;
    const probe = p.cameraTrack.nodes.find(n => n.copyOf);
    const validity = p.evaluateCopyValidity(probe);
    const playAfter = (p._buildPlayMacro().camera || []).filter(x => x.copyOf).length;
    const rawAfter = (p.buildMacro().camera || []).filter(x => x.copyOf).length;
    const textAfter = p.exportMacroLanguage();
    g.radius = oldR;                     // 还原，避免污染 D 段
    return { before, reason: validity.reason, playAfter, rawAfter,
             hasCopyOfAfter: textAfter.indexOf('copyOf=') >= 0,
             stillInNodes: p.cameraTrack.nodes.filter(x => x.copyOf).length };
  })()`);
  ok(c && c.before === 4, 'C1 前置：未失效时播放宏含 4 条副本', JSON.stringify(c && c.before));
  ok(c && c.reason === 'out_of_range' && c.stillInNodes === 4,
    'C2 前置：判定为 out_of_range 且副本仍在（这是「范围失效」不是「源被删」）',
    JSON.stringify(c && { reason: c.reason, stillInNodes: c.stillInNodes }));
  ok(c && c.playAfter === 0,
    'C3 【1-2】范围失效后播放宏不再产出该副本（停播，不再 hardCut 抢画面）', JSON.stringify(c && c.playAfter));
  ok(c && c.rawAfter === 4,
    'C4 【5-4】buildMacro 原样保留副本（只过滤播放，不删用户数据）', JSON.stringify(c && c.rawAfter));
  ok(c && c.hasCopyOfAfter === true,
    'C5 【5-4】失效后宏文本仍含 copyOf=（数据保留，界面另行标黄）', JSON.stringify(c && c.hasCopyOfAfter));

  // ══════════════ D · 1-3 运行时二次校验 ══════════════
  // 场景重建（C 段已删源）：新造一份，load 后删源，直接驱动 timeline.seek（不经 _buildPlayMacro）
  const d = await ev(`(()=>{
    const p = window._cutPlayer;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    p.addTrack('hero', [-4, 15, 0]); p.addTrack('hero', [4, 15, 0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:8.0 }, 1.0);
    p.addCameraNode({ type:'cut', shotType:'WIDE', subject:'A', distance:6 }, 0.5);
    const r = p.createCopy(act.id, 3);
    if (!r.ok) return { err: r.reason };
    p.setCameraParam(r.node.id, 'shotType', 'WIDE');
    p.setCameraParam(r.node.id, 'distance', 13);
    r.node.time = 4;
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    // 先真实 load 一份时间线（此时副本有效）
    p.seek(4.5);
    const loaded = p.timeline && Array.isArray(p.timeline.events) ? p.timeline.events.length : 0;
    const beforeDel = p.activeCamIdentity ? JSON.stringify(p.activeCamIdentity) : null;
    // 播放中删源：events 已 load，不会被 _buildPlayMacro 重算
    p.removeNode(act.id);
    p.timeline.seek(0.6);      // 回到普通 cut → 身份清空
    const mid = p.activeCamIdentity ? JSON.stringify(p.activeCamIdentity) : null;
    p.timeline.seek(4.5);      // 再进副本时刻 → 应被运行时校验挡住
    const after = p.activeCamIdentity ? JSON.stringify(p.activeCamIdentity) : null;
    return { loaded, beforeDel, mid, after, copyId: r.node.id };
  })()`);
  ok(d && !d.err && d.loaded > 0, 'D1 前置：时间线已 load（事件数 > 0）', JSON.stringify(d && { loaded: d.loaded, err: d.err }));
  ok(d && d.beforeDel && JSON.parse(d.beforeDel).lane === 3,
    'D2 前置：删源前 seek 到 4.5s 身份为 F3', JSON.stringify(d && d.beforeDel));
  ok(d && d.mid === null,
    'D3 前置：seek 到普通 cut 后身份清空', JSON.stringify(d && d.mid));
  ok(d && d.after === null,
    'D4 【1-3】播放中删源后，已 load 的副本事件不得再抢画面（运行时二次校验）', JSON.stringify(d && d.after));

  // ══════════════ E · X-2 导入孤儿告警 ══════════════
  const e = await ev(`(()=>{
    const p = window._cutPlayer;
    const warns = [];
    const ow = console.warn;
    console.warn = function(){ warns.push([].slice.call(arguments).join(' ')); };
    const text = '[镜头]\\n1.0: cut shot=WIDE copyOf=NO_SUCH_NODE lane=2\\n';
    p.importMacroLanguage(text);
    console.warn = ow;
    const nodes = p.cameraTrack.nodes.filter(n => n.copyOf);
    return { warns: warns.length, hit: warns.filter(w => w.indexOf('copyOf') >= 0 || w.indexOf('副本') >= 0).length,
             first: warns[0] ? warns[0].slice(0, 120) : '',
             kept: nodes.length, copyOf: nodes[0] ? nodes[0].copyOf : null,
             lane: nodes[0] ? nodes[0].lane : null };
  })()`);
  ok(e && e.kept === 1,
    'E1 【X-2】孤儿副本不丢数据（节点保留）', JSON.stringify(e && { kept: e.kept }));
  ok(e && e.copyOf === 'NO_SUCH_NODE' && e.lane === 2,
    'E2 【X-2】copyOf/lane 原样保留（用户手写内容不改写）', JSON.stringify(e && { copyOf: e.copyOf, lane: e.lane }));
  ok(e && e.hit >= 1,
    'E3 【X-2】导入孤儿必须 warn 点名 copyOf/副本（不静默）', JSON.stringify(e && { warns: e.warns, first: e.first }));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
