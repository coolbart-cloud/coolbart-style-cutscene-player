/**
 * P294 · 磁力拉近判据（第291轮 · ③ 磁力）
 *
 * 守什么：
 *   A. **缺陷正面复现**：两成员相距 33 格、半径 8 ⇒ isConvergeAction=false、createCopy=out_of_range。
 *      这就是用户说的「手动达成汇流视角很困难」的可观测形态。
 *   B. **磁力真修好**：magnetizePair 后 ⇒ 判定 true、createCopy 成功、画面距离真缩短。
 *      且写值口径是 B 口径的直接推论：**只写动作 position，不动 track.position**（旧结论已推翻）。
 *   C. **拒绝路径不静默**：no_action / moving_action / not_member / already（幂等不写值）。
 *   D. **UI 可得**：磁力行插在 #camConvergeRadius 行之后、按钮数 = C(n,2)、选中者作释放方、
 *      真实鼠标点击能拉近（探针调通 ≠ 用户点得到）。
 *   E. **不发明内容**：不改 time / 不改 track.position / 不改 radius / 不改节点数 / 不改总时长。
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P294-converge-magnet.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9495;
const PAGE = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P294-converge-magnet.out');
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
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p294-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,950', PAGE], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { note('NO PAGE —— 5010 未启动？'); fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2); }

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
  // 真鼠标：必须先 mouseMoved 建 hover，否则 click 不合成（B4-E2 实测）
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(500);
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.magnetizePair && window._refreshAll))()');
  note('Z0 ready=' + ready);
  if (!ready) {
    note('页面未就绪或缺 magnetizePair —— 5010 是否服务旧文件？');
    fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2);
  }

  // ── 场景构建：A@-3 / B@30（相距 33），t=2 各一个 idle，t=2 一个汇流镜头 radius=8 ──
  const build = (opt = {}) => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop();
    p.tracks.length = 0; p.cameraTrack.nodes.length = 0;
    p.dependencies.length = 0; p.tailDuration = null;
    const A = p.addTrack('hero', [-3, 15, 0]); A.id = 'A'; A.position = [-3, 15, 0];
    const B = p.addTrack('hero', [30, 15, 0]); B.id = 'B'; B.position = [30, 15, 0];
    ${opt.third ? "const C3 = p.addTrack('hero', [60, 15, 0]); C3.id = 'C'; C3.position = [60, 15, 0];" : ''}
    const a = p.addNode('A', { type:'idle', label:'A站', duration:1 }, ${opt.aTime != null ? opt.aTime : 2.0});
    const b = p.addNode('B', { type:'idle', label:'B站', duration:1 }, ${opt.bTime != null ? opt.bTime : 2.0});
    ${opt.bMove ? "b.type = 'walk';" : ''}
    ${opt.third ? "const c3 = p.addNode('C', { type:'idle', label:'C站', duration:1 }, 2.0);" : ''}
    a.position = [-3, 15, 0];
    b.position = ${JSON.stringify(opt.bPos || [30, 15, 0])};
    const C = p.addCameraNode({ type:'group', group:${JSON.stringify(opt.group || 'A,B')}, radius:8, duration:10 }, 2.0);
    if (window._refreshAll) window._refreshAll();
    return { aId:a?a.id:null, bId:b?b.id:null, cId:C?C.id:null, camCount:p.cameraTrack.nodes.length };
  })()`);

  const snapshot = () => ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge') || null;
    const tr = id => { const t = p.tracks.find(x => x.id === id);
      return t ? { pos: t.position ? [...t.position] : null,
                   nodes: (t.nodes||[]).map(n => ({ id:n.id, time:n.time, type:n.type,
                     pos: Array.isArray(n.position) ? [...n.position] : null })) } : null; };
    return {
      radius: C ? p.convergeRadius(C) : null,
      cTime: C ? C.time : null,
      bbox: C ? p._convergeGroupRadius(C, 2.0) : null,
      A: tr('A'), B: tr('B'),
      trackCount: p.tracks.length, camCount: p.cameraTrack.nodes.length,
      total: p.getTotalDuration(),
    };
  })()`);

  const judge = (at = 2.0) => ev(`(()=>{
    const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    // 与 _trackPosAt 同口径：取 time<=at 的**最近**节点（不能用 find 拿第一个）
    const pick = id => { const t = p.tracks.find(x => x.id === id); if (!t) return null;
      let best = null;
      for (const n of (t.nodes || [])) {
        if (!Number.isFinite(n.time) || n.time > ${at}) continue;
        if (best === null || n.time >= best.time) best = n;
      }
      return best; };
    const a = pick('A');
    const copyA = a ? p.createCopy(a.id, 4) : null;
    return {
      hasC: !!C,
      aId: a ? a.id : null,
      bId: (pick('B') || {}).id || null,
      isConvA: (a && C) ? p.isConvergeAction('A', a) : null,
      copyA,
      bbox: C ? p._convergeGroupRadius(C, ${at}) : null,
      camCount: p.cameraTrack.nodes.length,
    };
  })()`);

  const distXZ = (a, b) => (Array.isArray(a) && Array.isArray(b))
    ? +Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2).toFixed(2) : null;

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

  // ═════════════ A 组 · 缺陷正面复现 ═════════════
  note('══ A 组 · 磁力的必要性：残缺不是假想，是可观测拒绝 ══');
  const ids = await build({});
  note('  A0 ids=' + JSON.stringify(ids));
  const s0 = await snapshot();
  const j0 = await judge();
  note('  A0 快照=' + JSON.stringify({ bbox: s0.bbox, radius: s0.radius, A: s0.A.pos, B: s0.B.pos }));
  rec(s0 && Math.abs(s0.bbox - 16.5) < 0.6, 'A1 初始包围盒半径 ≈ 16.5（相距 33 / 2）', s0 && s0.bbox);
  rec(j0 && j0.isConvA === false, 'A2 isConvergeAction("A") = false（13.5 > 半径 8）', j0 && j0.isConvA);
  rec(j0 && j0.copyA && j0.copyA.ok === false && j0.copyA.reason === 'out_of_range',
      'A3 createCopy 被拒且 reason=out_of_range（缺陷正面复现）', j0 && j0.copyA);

  // ═════════════ B 组 · 磁力真修好 ═════════════
  note('');
  note('══ B 组 · magnetizePair 后判定/建副本/画面三线同变 ══');
  const m1 = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  note('  B1 返回=' + JSON.stringify(m1));
  rec(m1 && m1.ok === true && m1.reason === null, 'B1 magnetizePair ok（reason=null）', m1 && m1.reason);
  rec(m1 && Math.abs(m1.target - 8.8) < 0.01, 'B2 目标间距 = 1.1 × 半径 = 8.8', m1 && m1.target);
  rec(m1 && Math.abs(m1.dist - 33) < 0.5, 'B3 拉前实际相距 ≈ 33', m1 && m1.dist);

  const s1 = await snapshot();
  const bNode = s1 && s1.B && s1.B.nodes.find(n => n.id === ids.bId);
  const distAfter = bNode ? distXZ(bNode.pos, [-3, 15, 0]) : null;
  note('  B4 B 节点 position=' + JSON.stringify(bNode && bNode.pos) + ' 距 A=' + distAfter);
  rec(typeof distAfter === 'number' && Math.abs(distAfter - 8.8) < 0.05,
      'B4 被拉节点 position 距释放方 = 8.8（方向守恒：沿 +x 原方向）', distAfter);
  // ★ B 口径：只写动作位置，track.position 不动
  rec(s1 && JSON.stringify(s1.B.pos) === JSON.stringify([30, 15, 0]),
      'B5 ★ track.position 未被改动（B 口径：只写动作位置就够，旧「两者同改」已推翻）', s1 && s1.B.pos);
  rec(s1 && Math.abs(s1.B.nodes.find(n => n.id === ids.bId).time - 2.0) < 1e-9,
      'B6 被拉节点 time 未被改动（磁力不改时间）', s1 && s1.B.nodes.find(n => n.id === ids.bId).time);

  const j1 = await judge();
  rec(j1 && j1.bbox !== null && j1.bbox <= 8, 'B7 包围盒半径 ≤ 8（判定条件③成立）', j1 && j1.bbox);
  rec(j1 && j1.isConvA === true, 'B8 isConvergeAction("A") = true', j1 && j1.isConvA);
  rec(j1 && j1.copyA && j1.copyA.ok === true, 'B9 createCopy 成功（F4 副本建出来了）', j1 && j1.copyA);

  const p1 = await playTo(2.6);
  const d1 = distXZ(p1 && p1.A, p1 && p1.B);
  note('  B10 画面=' + JSON.stringify(p1) + ' 相距=' + d1);
  rec(typeof d1 === 'number' && Math.abs(d1 - 8.8) < 0.6,
      'B10 画面实际距离 ≈ 8.8（判定与画面同源，不是只在数据层改对）', d1);

  // ═════════════ C 组 · 拒绝路径 ═════════════
  note('');
  note('══ C 组 · 拒绝路径必须明确（不静默、不替用户造内容）══');
  const m2 = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  const s2 = await snapshot();
  rec(m2 && m2.ok === true && m2.reason === 'already',
      'C1 已在范围内 ⇒ reason=already（幂等，不报错）', m2 && m2.reason);
  rec(s2 && JSON.stringify(s2.B.nodes.find(n => n.id === ids.bId).pos) === JSON.stringify(bNode.pos),
      'C2 already 时**不写值**（数据逐位不变）', s2 && s2.B.nodes.find(n => n.id === ids.bId).pos);

  await build({ bTime: 6.0 });
  const m3 = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  rec(m3 && m3.ok === false && m3.reason === 'no_action',
      'C3 被拉轨在判定时刻前无动作 ⇒ no_action（不替你造动作）', m3 && m3.reason);

  await build({ bMove: true });
  const m4 = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  rec(m4 && m4.ok === false && m4.reason === 'moving_action',
      'C4 最近节点是移动动作 ⇒ moving_action（位置由 path 决定，不绕写入口）', m4 && m4.reason);

  await build({ group: 'A' });
  const m5 = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  rec(m5 && m5.ok === false && m5.reason === 'not_member',
      'C5 B 不在该汇流组 ⇒ not_member', m5 && m5.reason);

  await build({});
  const cand = await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizeCandidates(C, 2.0, undefined, 'B').map(x=>({ r:x.release, p:x.pull, ok:x.info.ok, why:x.info.reason||null })); })()`);
  note('  C6 候选=' + JSON.stringify(cand));
  rec(cand && cand.length === 1 && cand[0].r === 'B' && cand[0].p === 'A',
      'C6 选中 B 时 ⇒ B 作释放方、A 被拉（裁决②：选中者不动）', cand);

  // ═════════════ D 组 · UI 可得 ═════════════
  note('');
  note('══ D 组 · UI：入口位置 / 按钮数 / 真实鼠标点击 ══');
  const ui0 = await ev(`(()=>{
    const row = document.getElementById('camMagnetRow');
    if (!row) return { exists:false };
    const radRow = document.getElementById('camConvergeRadius') ? document.getElementById('camConvergeRadius').closest('.cam-row') : null;
    return { exists:true, afterRadiusRow: !!(radRow && radRow.nextSibling === row),
             parentId: row.parentNode ? (row.parentNode.className||'') : '' };
  })()`);
  note('  D1 UI=' + JSON.stringify(ui0));
  rec(ui0 && ui0.exists === true, 'D1 #camMagnetRow 已注入', ui0);
  rec(ui0 && ui0.afterRadiusRow === true,
      'D2 紧跟在 #camConvergeRadius 所在 .cam-row 之后（用户指定「半径设置那里」）', ui0);

  // 选中汇流镜头 + 选动作（决定 at 与方向）
  const uiReady = await ev(`(()=>{
    const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const a = (p.tracks.find(t=>t.id==='A').nodes||[])[0];
    if (window._selectNode) window._selectNode(a.id, 'A');
    if (window._refreshAll) window._refreshAll();
    return { cId: C ? C.id : null, aId: a.id };
  })()`);
  await sleep(400);
  const ui1 = await ev(`(()=>{
    const row = document.getElementById('camMagnetRow');
    const btns = row ? [...row.querySelectorAll('button')].map(b=>({ t:b.textContent, pair:b.dataset.pair||'', title:b.title||'' })) : [];
    return { btns, hint: (document.getElementById('camMagnetHint')||{}).textContent || '' };
  })()`);
  note('  D3 按钮=' + JSON.stringify(ui1 && ui1.btns) + ' hint=' + (ui1 && ui1.hint));
  rec(ui1 && ui1.btns.length === 1, 'D3 两成员 ⇒ 恰好 1 个按钮（C(2,2)=1）', ui1 && ui1.btns.length);
  rec(ui1 && ui1.btns[0] && /A/.test(ui1.btns[0].t) && /B/.test(ui1.btns[0].t),
      'D4 按钮文案含两成员代号（不写死 A/B/C，按 tracks 生成）', ui1 && ui1.btns[0] && ui1.btns[0].t);
  rec(ui1 && /8\.8|半径/.test(ui1.btns[0] ? ui1.btns[0].title : ''),
      'D5 按钮 title 写明目标间距（不是裸按钮）', ui1 && ui1.btns[0] && ui1.btns[0].title);

  // 真实鼠标：先滚动进视口再点（D-24 那轮的教训：探针调通 ≠ 用户点得到）
  const beforeClick = await snapshot();
  const geo = await ev(`(()=>{
    const row = document.getElementById('camMagnetRow');
    if (!row) return null;
    row.scrollIntoView({ block:'center' });
    return true;
  })()`);
  await sleep(350);
  const geo2 = await ev(`(()=>{
    const row = document.getElementById('camMagnetRow');
    const b = row ? row.querySelectorAll('button')[0] : null;
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2),
             w: Math.round(r.width), h: Math.round(r.height),
             inView: r.top >= 0 && r.bottom <= window.innerHeight };
  })()`);
  note('  D6 点击几何=' + JSON.stringify(geo2));
  rec(geo2 && geo2.inView === true && geo2.w > 10, 'D6 按钮在视口内且可命中（否则点击无意义）', geo2);
  if (geo2 && geo2.inView) await clickAt(geo2.x, geo2.y);
  await ev(`window._deployPendingEdits && window._deployPendingEdits()`);   // 【S1-3】磁力入暂存，部署后落位
  await sleep(300);
  const afterClick = await snapshot();
  const bBefore = (beforeClick && beforeClick.B && beforeClick.B.nodes[0]) ? beforeClick.B.nodes[0].pos : null;
  const bAfter = (afterClick && afterClick.B && afterClick.B.nodes[0]) ? afterClick.B.nodes[0].pos : null;
  const dBefore = distXZ(bBefore, [-3, 15, 0]);
  const dAfter2 = distXZ(bAfter, [-3, 15, 0]);
  note('  D7 点击前后 B 位置=' + JSON.stringify(bBefore) + ' → ' + JSON.stringify(bAfter));
  rec(typeof dBefore === 'number' && dBefore > 20 && typeof dAfter2 === 'number' && Math.abs(dAfter2 - 8.8) < 0.05,
      'D7 真实鼠标点击按钮 ⇒ B 被真拉到 8.8 格（不是只在控制台能调通）', { dBefore, dAfter2 });

  // 三人组 ⇒ 3 个按钮
  await build({ third: true, group: 'A,B,C' });
  await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const a = (p.tracks.find(t=>t.id==='A').nodes||[])[0];
    if (window._selectNode) window._selectNode(a.id, 'A');
    if (window._refreshAll) window._refreshAll(); return true; })()`);
  await sleep(400);
  const ui3 = await ev(`(()=>{ const row = document.getElementById('camMagnetRow');
    return row ? [...row.querySelectorAll('button')].map(b=>b.dataset.pair) : []; })()`);
  note('  D8 三人组按钮=' + JSON.stringify(ui3));
  rec(ui3 && ui3.length === 3, 'D8 三成员 ⇒ 3 个按钮（C(3,2)=3，组合而非写死）', ui3);

  // ═════════════ G 组 · 取值时刻 = 判定时刻 ═════════════
  // ★ 这是本项最容易做错、且做错了会「看起来成功但副本仍建不出来」的地方：
  //   判定读 actionNode.time；若磁力图省事用 C.time，就会拉另一个节点 ⇒ 数据变了、判定没过。
  note('');
  note('══ G 组 · 时刻口径：磁力取值时刻必须 = 判定读的时刻（不许用汇流镜头 C.time 顶替）══');
  await build({});
  const gIds = await ev(`(()=>{
    const p = window._cutPlayer;
    const a8 = p.addNode('A', { type:'idle', label:'A8', duration:1 }, 8.0);
    a8.position = [-3, 15, 0];
    const b8 = p.addNode('B', { type:'idle', label:'B8', duration:1 }, 8.0);
    b8.position = [60, 15, 0];
    if (window._selectNode) window._selectNode(a8.id, 'A');
    if (window._refreshAll) window._refreshAll();
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return { a8:a8.id, b8:b8.id, cTime: C ? C.time : null,
             conv8: p.isConvergeAction('A', a8), bbox8: p._convergeGroupRadius(C, 8.0) };
  })()`);
  note('  G1 场景=' + JSON.stringify(gIds));
  rec(gIds && gIds.cTime === 2 && gIds.conv8 === false && gIds.bbox8 > 25,
      'G1 场景成立：C@2 但选中动作@8；t=8 时刻判定 false（包围盒 31.5 > 8）', gIds);

  await sleep(350);
  const gGeo = await ev(`(()=>{
    const row = document.getElementById('camMagnetRow');
    if (!row) return null;
    row.scrollIntoView({ block:'center' });
    const b = row.querySelectorAll('button')[0];
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2),
             inView: r.top >= 0 && r.bottom <= window.innerHeight, title: b.title };
  })()`);
  note('  G2 按钮=' + JSON.stringify(gGeo));
  rec(gGeo && gGeo.inView === true && /相距 63/.test(gGeo.title || ''),
      'G2 按钮按 t=8 算距离（相距 63），不是按 C.time=2 的 33', gGeo && gGeo.title);
  if (gGeo && gGeo.inView) await clickAt(gGeo.x, gGeo.y);

  // 【第292轮 S1-3】磁力成果进暂存：先验暂存，再部署，再验落位
  const staged = await ev(`(()=>{
    const pd = window._pendingOf && window._pendingOf(null);
    const snap = window._pendingSnapshot && window._pendingSnapshot();
    if (!snap) return null;
    const entries = [...snap.entries()].map(([k, v]) => ({ id: k, pos: v.position || null }));
    return entries;
  })()`);
  note('  G3a 暂存态=' + JSON.stringify(staged));
  rec(Array.isArray(staged) && staged.some(e => Array.isArray(e.pos)),
      'G3a 磁力成果进暂存（不直写 node.position）', staged);

  await ev(`window._deployPendingEdits && window._deployPendingEdits()`);
  await sleep(300);

  const gRes = await ev(`(()=>{
    const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const tr = p.tracks.find(t => t.id === 'B');
    const byT = t => { const n = (tr.nodes || []).find(x => Math.abs(x.time - t) < 1e-6);
      return n && Array.isArray(n.position) ? [...n.position] : null; };
    const a8 = (p.tracks.find(t => t.id === 'A').nodes || []).find(n => Math.abs(n.time - 8) < 1e-6);
    return { b2: byT(2), b8: byT(8),
             conv8: a8 ? p.isConvergeAction('A', a8) : null,
             bbox8: p._convergeGroupRadius(C, 8.0), bbox2: p._convergeGroupRadius(C, 2.0) };
  })()`);
  note('  G3 结果=' + JSON.stringify(gRes));
  const d8 = gRes && gRes.b8 ? distXZ(gRes.b8, [-3, 15, 0]) : null;
  rec(typeof d8 === 'number' && Math.abs(d8 - 8.8) < 0.05,
      'G3 被拉的是 t=8 那个节点（距 A = 8.8，部署后落位）', { b8: gRes && gRes.b8, d8 });
  rec(gRes && JSON.stringify(gRes.b2) === JSON.stringify([30, 15, 0]),
      'G4 ★ t=2 的节点未被误拉（决定性：时刻取自选中动作，不是 C.time）', gRes && gRes.b2);
  rec(gRes && gRes.conv8 === true && gRes.bbox8 <= 8,
      'G5 t=8 判定转 true ⇒ 拉的那一个正是判定读的那一个（部署后）', gRes && { conv8: gRes.conv8, bbox8: gRes.bbox8 });

  // ═════════════ E 组 · 不发明内容 ═════════════
  note('');
  note('══ E 组 · 磁力只做一件事：改被拉节点的 position ══');
  await build({});
  const e0 = await snapshot();
  await ev(`(()=>{ const p = window._cutPlayer;
    const C = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    return p.magnetizePair(C, 'A', 'B', 2.0); })()`);
  const e1 = await snapshot();
  rec(e0 && e1 && e0.trackCount === e1.trackCount && e0.camCount === e1.camCount,
      'E1 不改轨数 / 相机节点数（不偷偷建节点）', e0 && e1 && { trk: [e0.trackCount, e1.trackCount], cam: [e0.camCount, e1.camCount] });
  rec(e0 && e1 && e0.radius === e1.radius && e1.radius === 8,
      'E2 不改汇流镜头的 radius 声明（磁力不靠放半径作弊）', e0 && e1 && [e0.radius, e1.radius]);
  rec(e0 && e1 && Math.abs(e0.total - e1.total) < 1e-9,
      'E3 不改总时长（时间轴未被动过）', e0 && e1 && [e0.total, e1.total]);
  rec(e0 && e1 && e0.A.nodes.length === e1.A.nodes.length && e0.B.nodes.length === e1.B.nodes.length,
      'E4 各轨动作数不变（不新建动作填补）', e0 && e1 && [e0.A.nodes.length, e1.A.nodes.length]);

  note('');
  note('异常捕获：' + (exs.length ? JSON.stringify(exs.slice(0, 3)) : '无'));
  rec(exs.length === 0, 'Z1 全程零未捕获异常', exs.slice(0, 2));

  note('');
  note('PASS=' + pass + '  FAIL=' + fail);
  note('通过 ' + pass + ' / 失败 ' + fail);
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  ws.close(); edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  note('EXCEPTION ' + (e && e.stack || e));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(3);
});
