/**
 * P291 · 汇流判定的「位置口径」判据（B 口径）
 *
 * 守什么：`isConvergeAction` 条件③ 用的成员位置，必须等于**该动作时刻画面上的位置**。
 *   改前只读出生点 `tracks[].position` ⇒ 与画面脱节：
 *     · 动作已拖到 A 旁边、出生点仍在 30 格 ⇒ 判定 false（磁力改动作位置无效）
 *     · 出生点拖到 A 旁边、动作仍在 30 格 ⇒ 判定 true 但画面 30 格（假汇流）
 *   改后：每成员取「该时刻及之前最近动作」的位置，该轨此前无动作才回落出生点。
 *
 * 分三档标明（. _verify/00-判据登记表.md §6.1 纪律）：
 *   · 行为断言 A/B/D/E —— 真跑 CDP + 真播放读 char.group.position，改源码会红。
 *   · 结构断言 C —— 只证「声明半径与范围带未被这次改动污染」，属回归护栏，不是缺陷判据。
 *
 * 不做的事：不比对源码文本、不 pin 行号、不数调用点次数（那类断言改实现就会假红）。
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P291-converge-pos-at.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9492;
const PAGE = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P291-converge-pos-at.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = [];
const note = s => { out.push(s); console.log(s); };
let pass = 0, fail = 0;
const rec = (c, l, e) => {
  if (c) { pass++; note('PASS  ' + l); }
  else { fail++; note('FAIL  ' + l + (e !== undefined ? '  →  ' + JSON.stringify(e) : '')); }
};

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p291-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1400,900', PAGE], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { note('NO PAGE —— 5010 未启动？'); fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.isConvergeAction))()');
  note('Z0 ready=' + ready);
  if (!ready) { note('页面未就绪'); fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2); }

  // ─────────────────────────────────────────────────────────────
  // 场景构建器：A@[0,15,0] / B@[30,15,0]，各 1 个 idle@2.0(dur2)，
  // 汇流镜头 C@2.0 group='A,B' radius=8 duration=5。
  // opt.bPos / opt.bBirth 分别改写 B 的动作位置 / 出生点（其余保持基线）。
  // ─────────────────────────────────────────────────────────────
  const build = opt => ev(`(()=>{
    const o = ${JSON.stringify(opt || {})};
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    const A = p.addTrack('hero', [0,15,0]);  A.id = 'A'; A.position = [0,15,0];
    const B = p.addTrack('hero', [30,15,0]); B.id = 'B'; B.position = [30,15,0];
    const na = p.addNode('A', { type:'idle', label:'站A', duration:2 }, 2.0);
    const nb = p.addNode('B', { type:'idle', label:'站B', duration:2 }, 2.0);
    if (o.bPos)   nb.position = o.bPos.slice();
    if (o.bBirth) B.position  = o.bBirth.slice();
    const C = p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:5 }, 2.0);
    if (window._refreshAll) window._refreshAll();
    return { aNode: na.id, bNode: nb.id, cId: C ? C.id : null };
  })()`);

  /** 读判定结果（不读源码，只调公开方法） */
  const judge = ids => ev(`(()=>{
    const p = window._cutPlayer;
    const nb = p.findNode(${JSON.stringify(ids.bNode)});
    const C  = (p.cameraTrack.nodes||[]).find(c=>c.type==='group'||c.type==='converge');
    const at = nb ? nb.time : null;
    return {
      conv:   C ? p.isConvergeAction('A', nb) : null,
      bbox:   C ? p._convergeGroupRadius(C, at) : null,
      bboxLegacy: C ? p._convergeGroupRadius(C) : null,
      declR:  C ? p.convergeRadius(C) : null,
      bTrack: p.tracks[1].position.slice(),
      bNodePos: nb && nb.position ? nb.position.slice() : null
    };
  })()`);

  /** 真播放到 t 秒后读两个角色在场景里的真实坐标 */
  const playTo = async t => {
    await ev(`(()=>{ const p=window._cutPlayer; p.stop(); p.play(); return true; })()`);
    await sleep(t * 1000 + 400);
    const r = await ev(`(()=>{
      const p = window._cutPlayer, mgr = p.characterMgr;
      const g = id => {
        if (!mgr || typeof mgr.get !== 'function') return null;
        const c = mgr.get(id); if (!c || !c.group) return null;
        const q = c.group.position;
        if (!q || typeof q.x !== 'number') return null;
        return [ +q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2) ];
      };
      return { A: g('A'), B: g('B') };
    })()`);
    await ev(`(()=>{ window._cutPlayer.stop(); return true; })()`);
    return r;
  };
  // 严格距离：任一不是数组 ⇒ null（防 null<12 被 JS 当 true 的假绿）
  const distXZ = (a, b) => (Array.isArray(a) && Array.isArray(b))
    ? +Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2).toFixed(2) : null;

  const NEAR = [6.22, 15, 6.22];   // 与 A 相距 8.8 格 ⇒ 包围盒半径 4.4

  // ═════════════════ A 组 · 位置口径本身 ═════════════════
  note('');
  note('══ A 组 · 判定读的是哪一份位置 ══');

  let ids = await build({ bPos: NEAR });
  let s = await judge(ids);
  note('  A1 状态=' + JSON.stringify(s));
  rec(s.conv === true, 'A1 只把动作位置拖到 A 旁（出生点仍 30）⇒ 判定成立', s);
  rec(s.bbox !== null && typeof s.bbox === 'number' && s.bbox <= 8, 'A2 条件③ 用的半径按动作位置算（≤ 声明半径）', s.bbox);
  rec(s.bboxLegacy !== null && s.bboxLegacy > 8, 'A3 对照：不传时刻时仍按出生点算（旧口径 > 8）⇒ 旧口径确实曾判 false', s.bboxLegacy);

  ids = await build({ bBirth: NEAR });
  s = await judge(ids);
  note('  A4 状态=' + JSON.stringify(s));
  rec(s.conv === false, 'A4 只把出生点拖到 A 旁（动作位置仍 30）⇒ 判定不成立（假汇流已消除）', s);
  rec(s.bbox !== null && s.bbox > 8, 'A5 条件③ 半径按动作位置算 = > 8（不再被出生点带偏）', s.bbox);

  ids = await build({ bPos: NEAR, bBirth: NEAR });
  s = await judge(ids);
  note('  A6 状态=' + JSON.stringify(s));
  rec(s.conv === true, 'A6 位置与出生点都近 ⇒ 成立（正对照：不是一律 false）', s);

  ids = await build({});
  s = await judge(ids);
  note('  A7 状态=' + JSON.stringify(s));
  rec(s.conv === false, 'A7 两者都远（相距 30）⇒ 不成立（负对照：不是一律 true）', s);

  // ═════════════════ B 组 · 回落出生点 ═════════════════
  note('');
  note('══ B 组 · 该时刻之前没有动作时回落出生点 ══');

  const buildNoBNode = (bBirth, cTime) => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    const A = p.addTrack('hero', [0,15,0]);  A.id = 'A'; A.position = [0,15,0];
    const B = p.addTrack('hero', ${JSON.stringify(bBirth)}); B.id = 'B'; B.position = ${JSON.stringify(bBirth)}.slice();
    const na = p.addNode('A', { type:'idle', label:'站A', duration:2 }, 2.0);
    const C = p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:5 }, ${cTime});
    if (window._refreshAll) window._refreshAll();
    return { aNode: na.id, bNode: null, cId: C ? C.id : null };
  })()`);

  await buildNoBNode(NEAR, 2.0);
  const j1 = await ev(`(()=>{ const p=window._cutPlayer;
    const na = p.tracks[0].nodes[0];
    return p.isConvergeAction('A', na); })()`);
  note('  B1 判定=' + JSON.stringify(j1));
  rec(j1 === true, 'B1 B 在该时刻前无动作 ⇒ 回落出生点（近）⇒ 成立', j1);

  await buildNoBNode([30, 15, 0], 2.0);
  const j2 = await ev(`(()=>{ const p=window._cutPlayer;
    const na = p.tracks[0].nodes[0];
    return p.isConvergeAction('A', na); })()`);
  note('  B2 判定=' + JSON.stringify(j2));
  rec(j2 === false, 'B2 B 在该时刻前无动作 ⇒ 回落出生点（远）⇒ 不成立', j2);

  // ═════════════════ C 组 · 声明半径与范围带未被污染 ═════════════════
  note('');
  note('══ C 组 · 声明半径 / 范围带（回归护栏，不是缺陷判据）══');

  ids = await build({ bPos: NEAR });
  s = await judge(ids);
  note('  C1 声明半径=' + s.declR + ' 条件③半径=' + s.bbox);
  rec(s.declR === 8, 'C1 声明半径仍是 8（不随动作位置变化）', s.declR);
  rec(s.bbox !== s.declR, 'C2 声明半径 ≠ 实测包围盒半径 ⇒ 两者独立，未互相污染', { decl: s.declR, bbox: s.bbox });

  // 打开汇流图读范围带（DOM 实测）。不读 computeConvergeBands——它在 module 作用域，
  //   CDP 的 Runtime.evaluate 是全局作用域，取不到（第一版就是这么假红的）。
  const readBands = () => ev(`(async ()=>{
    const f = document.getElementById('flowExpand');
    if (f && getComputedStyle(f).display === 'none') {
      const btn = document.getElementById('expandFlowBtn');
      if (btn) btn.click();
      await new Promise(r=>setTimeout(r,700));
    }
    const rects = [...document.querySelectorAll('rect[data-converge]')].map(r=>({
      track: r.getAttribute('data-converge-track'),
      x: Math.round(+r.getAttribute('x')), w: Math.round(+r.getAttribute('width'))
    }));
    const labels = [...document.querySelectorAll('svg text')].map(t=>t.textContent).filter(t=>t && t.indexOf('半径')>=0);
    return { rects, labels };
  })()`);

  const bPosBands = await readBands();
  note('  C3 DOM=' + JSON.stringify(bPosBands && bPosBands.rects) + ' 标签=' + JSON.stringify(bPosBands && bPosBands.labels));
  rec(bPosBands && Array.isArray(bPosBands.rects) && bPosBands.rects.length === 2,
      'C3 范围带仍是 2 条（每成员一条）', bPosBands && bPosBands.rects);
  rec(bPosBands && bPosBands.rects && bPosBands.rects.every(r => r.w === 300),
      'C4 带宽 300px = duration 5 × 60px/s（时长口径未变）', bPosBands && bPosBands.rects);
  rec(bPosBands && Array.isArray(bPosBands.labels) && bPosBands.labels.some(t => t.indexOf('半径 8') >= 0),
      'C5 标签仍写「半径 8」（声明值，不是实测包围盒）', bPosBands && bPosBands.labels);

  // C6 决定性：把位置口径的输入换掉（动作近 / 出生点近 / 都不改），范围带必须逐项相同
  //   —— 这是「本次改动没有污染范围带」的正面证据，且不依赖任何绝对像素假设。
  const bBirthBands = await (async () => { await build({ bBirth: NEAR }); return readBands(); })();
  const bNoneBands  = await (async () => { await build({}); return readBands(); })();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  note('  C6 三种口径的带=' + JSON.stringify([
    bPosBands && bPosBands.rects, bBirthBands && bBirthBands.rects, bNoneBands && bNoneBands.rects
  ]));
  rec(same(bPosBands && bPosBands.rects, bBirthBands && bBirthBands.rects)
   && same(bPosBands && bPosBands.rects, bNoneBands && bNoneBands.rects),
      'C6 动作位置/出生点/都不改 三种情形范围带逐项相同 ⇒ 位置口径未污染范围带',
      [bPosBands && bPosBands.rects, bBirthBands && bBirthBands.rects, bNoneBands && bNoneBands.rects]);

  // ═════════════════ D 组 · 判定与画面同源 ═════════════════
  note('');
  note('══ D 组 · 判定 true/false 必须与画面一致 ══');

  await build({ bPos: NEAR });
  const p1 = await playTo(2.6);
  const d1 = distXZ(p1 && p1.A, p1 && p1.B);
  note('  D1 画面=' + JSON.stringify(p1) + ' 相距=' + d1);
  rec(typeof d1 === 'number' && d1 < 12, 'D1 只改动作位置：判定 true 且画面确实靠近（判定与画面同源）', d1);

  await build({ bBirth: NEAR });
  const p2 = await playTo(2.6);
  const d2 = distXZ(p2 && p2.A, p2 && p2.B);
  note('  D2 画面=' + JSON.stringify(p2) + ' 相距=' + d2);
  rec(typeof d2 === 'number' && d2 > 25, 'D2 只改出生点：判定 false 且画面仍在远处（旧口径「假汇流」已消除）', d2);

  // ═════════════════ E 组 · 按时刻取位，不是恒取最后一帧 ═════════════════
  note('');
  note('══ E 组 · 同一轨两个动作，判定须随时刻变化 ══');

  const eIds = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    const A = p.addTrack('hero', [0,15,0]);  A.id = 'A'; A.position = [0,15,0];
    const B = p.addTrack('hero', [30,15,0]); B.id = 'B'; B.position = [30,15,0];
    const a1 = p.addNode('A', { type:'idle', label:'A1', duration:1 }, 1.0);
    const a2 = p.addNode('A', { type:'idle', label:'A2', duration:1 }, 6.0);
    const b1 = p.addNode('B', { type:'idle', label:'B1', duration:1 }, 1.0);
    const b2 = p.addNode('B', { type:'idle', label:'B2', duration:1 }, 6.0);
    a1.position = [0,15,0]; a2.position = [0,15,0];
    b1.position = [3,15,0]; b2.position = [30,15,0];   // t=1 近（相距 3） / t=6 远（相距 30）
    const C = p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:10 }, 0.5);
    if (window._refreshAll) window._refreshAll();
    return { a1:a1.id, a2:a2.id, b1:b1.id, b2:b2.id, c:C?C.id:null };
  })()`);
  const eJ = await ev(`(()=>{
    const p = window._cutPlayer;
    const f = id => p.findNode(id);
    const rOf = (t) => { const C = p.cameraTrack.nodes[0]; return p._convergeGroupRadius(C, t); };
    return {
      at1: p.isConvergeAction('A', f(${JSON.stringify(eIds.a1)})),
      at6: p.isConvergeAction('A', f(${JSON.stringify(eIds.a2)})),
      r1: rOf(1), r6: rOf(6)
    };
  })()`);
  note('  E 结果=' + JSON.stringify(eJ));
  rec(eJ && eJ.at1 === true, 'E1 t=1 的动作（此刻两人相距 3）⇒ 成立', eJ);
  rec(eJ && eJ.at6 === false, 'E2 t=6 的动作（此刻两人相距 30）⇒ 不成立 ⇒ 按时刻取位，不是恒取最后一帧', eJ);
  rec(eJ && typeof eJ.r1 === 'number' && typeof eJ.r6 === 'number' && eJ.r1 !== eJ.r6,
      'E3 同一汇流镜头在两个时刻算出不同半径（半径随时刻，不是常量）', eJ);

  // ═════════════════ F 组 · 磁力的真实落点（用户可见结果）═════════════════
  note('');
  note('══ F 组 · 只写动作位置就该建得出副本（磁力不再需要动出生点）══');

  const tryCopy = () => ev(`(()=>{
    const p = window._cutPlayer;
    const nb = p.tracks[1].nodes[0];
    const r = p.createCopy(nb.id, 1);
    return { ok: !!(r && r.ok), reason: r ? (r.reason || null) : 'no_return', cams: p.cameraTrack.nodes.length };
  })()`);

  await build({ bPos: NEAR });
  const f1 = await tryCopy();
  note('  F1 ' + JSON.stringify(f1));
  rec(f1 && f1.ok === true, 'F1 只改动作位置 ⇒ createCopy 成功（磁力只写动作位置就够）', f1);

  await build({ bBirth: NEAR });
  const f2 = await tryCopy();
  note('  F2 ' + JSON.stringify(f2));
  rec(f2 && f2.ok === false && f2.reason === 'out_of_range',
      'F2 只改出生点 ⇒ createCopy 仍被拒（out_of_range）⇒ 旧「假汇流」不会留下垃圾副本', f2);

  await build({});
  const f3 = await tryCopy();
  note('  F3 ' + JSON.stringify(f3));
  rec(f3 && f3.ok === false, 'F3 基线（相距 30）⇒ 拒绝（负对照）', f3);

  note('');
  note('════════ 汇总 ════════');
  note(`PASS=${pass}  FAIL=${fail}`);
  note("通过 " + pass + ' / 失败 ' + fail);
  note(fail === 0 ? 'EXIT=0' : 'EXIT=1');
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');

  ws.close(); edge.kill();
  await sleep(600);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  note('CRASH ' + (e && e.stack || e));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(2);
});
