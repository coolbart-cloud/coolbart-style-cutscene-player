/**
 * P292 · 播放态相机覆盖优先级判据（A>B>C / F4 最高 / lane0 > 人物）
 *
 * 守什么：`_buildPlayMacro` 尾部 `_orderCameraEvents` 定下的优先级，必须是**显式规则**，
 *   而不是 `tracks[]` 顺序的副作用。
 *
 * 为什么必须行为验证（不能只读源码）：
 *   执行层 camera_cut 每命中就 hardCut，且 hardCut 首行清空 activeAction/followTarget
 *   （js/cinematic.js:503）⇒ **后执行的彻底获胜**、持续通道抢不回画面。
 *   所以「谁赢」= 播放宏 camera 数组里的先后，只能靠 seek 后读真实 camera 位姿来判。
 *
 * 判法：对同刻的多个机位，分别量「只留某一个」的位姿作基准，再看「全部都在」时落哪一个。
 *   距基准 < 0.3 视为同一机位（同一 rig/同一 subject，差异只在 shotType 的 rig 参数上）。
 *
 * 分档（判据/00-判据登记表.md §6.1）：
 *   · A/B/C 组 —— 行为断言，真跑 CDP + seek + 读 camera.position。
 *   · C2 —— 边界断言：只改播放宏、不改 buildMacro（否则「排序」变成「改写用户数据」）。
 *
 * 前提：5010 在跑（DEPLOY_RUN_PORT=5010 node server.mjs）
 * 用法：node 判据/P292-camera-priority.cjs
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9493;
const PAGE = 'http://localhost:5010/cut-player.html';
const OUT = path.join(__dirname, 'P292-camera-priority.out');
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
  const profile = path.join(os.tmpdir(), 'voxel-tmp-p292-' + PORT);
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

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer._orderCameraEvents))()');
  note('Z0 ready=' + ready);
  if (!ready) {
    note('页面未就绪或缺 _orderCameraEvents（排序未落地？）');
    fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); edge.kill(); process.exit(2);
  }

  const camPos = () => ev(`(()=>{ const c = window._cutPlayer.camera;
    if (!c || !c.position || typeof c.position.x !== 'number') return null;
    return { x:+c.position.x.toFixed(2), y:+c.position.y.toFixed(2), z:+c.position.z.toFixed(2) }; })()`);
  const seekTo = async t => { await ev(`window._cutPlayer.seek(${t})`); await sleep(420); return camPos(); };
  const dist = (a, b) => (a && b && typeof a.x === 'number' && typeof b.x === 'number')
    ? +Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2).toFixed(2) : null;
  const same = d => typeof d === 'number' && d < 0.3;
  const diff = d => typeof d === 'number' && d >= 0.3;

  /** 三人物 A/B/C 同刻，各带互不相同的 shotType；order 控制 addTrack 的先后（默认 A,B,C） */
  const build3 = (order = ['A', 'B', 'C']) => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    const POS = { A:[0,15,0], B:[30,15,0], C:[-30,15,0] };
    const SHOT = { A:'CLOSE_UP', B:'MEDIUM', C:'EXTREME_WIDE' };
    for (const id of ${JSON.stringify(order)}) {
      const t = p.addTrack('hero', POS[id].slice()); t.id = id; t.position = POS[id].slice();
    }
    for (const id of ['A','B','C']) p.addNode(id, { type:'idle', label:'站', duration:1, shotType: SHOT[id] }, 2.0);
    return p.tracks.map(t=>t.id);
  })()`);

  /** 只保留指定角色的镜头（删掉其他人的 shotType，轨道与时间不变） */
  const onlyShots = keep => ev(`(()=>{
    const p = window._cutPlayer;
    for (const t of p.tracks) {
      const id = t.id;
      for (const n of (t.nodes||[])) {
        if (!${JSON.stringify(keep)}.includes(id)) delete n.shotType;
      }
    }
    return true;
  })()`);

  const baseline = async (keep, order) => { await build3(order); await onlyShots([keep]); return seekTo(2.1); };

  // ═════════════ A 组 · 人物 A > B > C（原来是最先加的输） ═════════════
  note('');
  note('══ A 组 · 同刻三人，靠前的人物必须赢 ══');

  const P_A = await baseline('A');
  const P_B = await baseline('B');
  const P_C = await baseline('C');
  note('  基准位姿 A=' + JSON.stringify(P_A) + ' B=' + JSON.stringify(P_B) + ' C=' + JSON.stringify(P_C));
  rec(diff(dist(P_A, P_B)) && diff(dist(P_A, P_C)) && diff(dist(P_B, P_C)),
    'A0 三个基准两两可区分（否则下面全是假绿）', { AB: dist(P_A, P_B), AC: dist(P_A, P_C), BC: dist(P_B, P_C) });

  await build3();
  const P_all = await seekTo(2.1);
  note('  A1 全部同刻的实际位姿=' + JSON.stringify(P_all));
  rec(same(dist(P_all, P_A)), 'A1 三人同刻（addTrack 顺序 A,B,C）⇒ A 赢（距 A = ' + dist(P_all, P_A) + '）', JSON.stringify(P_all));

  // 语义澄清：这里的规则是「轨道顺序靠前者赢」，不是「姓名字母靠前者赢」。
  // 旧行为恰好相反——tracks[] 里最后添加的那条赢（默认顺序下 = C）。
  // 所以对调 addTrack 顺序时，赢家必须跟着「顺序里的第一个」走，这才证明
  // 优先级是显式规则（靠前），而不是「谁最后进数组谁赢」的副作用。
  await build3(['C', 'B', 'A']);
  const P_rev = await seekTo(2.1);
  note('  A2 数组顺序 C,B,A 的实际位姿=' + JSON.stringify(P_rev) + '（基准 C=' + JSON.stringify(P_C) + '）');
  rec(same(dist(P_rev, P_C)) && diff(dist(P_rev, P_A)),
    'A2 addTrack 顺序改成 C,B,A ⇒ 赢家是顺序第一个 C（距 C = ' + dist(P_rev, P_C) + '，距 A = ' + dist(P_rev, P_A) + '）⇒ 规则跟「靠前」走，不是「最后添加者」',
    JSON.stringify({ P_rev, P_C, P_A }));

  await build3(['B', 'C', 'A']);
  const P_rev2 = await seekTo(2.1);
  note('  A3 数组顺序 B,C,A 的实际位姿=' + JSON.stringify(P_rev2) + '（基准 B=' + JSON.stringify(P_B) + '）');
  rec(same(dist(P_rev2, P_B)) && diff(dist(P_rev2, P_A)),
    'A3 addTrack 顺序 B,C,A ⇒ 赢家是顺序第一个 B（距 B = ' + dist(P_rev2, P_B) + '，距 A = ' + dist(P_rev2, P_A) + '）',
    JSON.stringify({ P_rev2, P_B, P_A }));

  // ═════════════ B 组 · F1~F4 压过人物，F4 最高 ═════════════
  note('');
  note('══ B 组 · F 层（副本）压过人物，F4 最高 ══');

  const buildF = () => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    p.addTrack('hero',[0,15,0]);  p.tracks[0].id='A'; p.tracks[0].position=[0,15,0];
    p.addTrack('hero',[3,15,0]);  p.tracks[1].id='B'; p.tracks[1].position=[3,15,0];
    p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:6 }, 1.0);
    const a = p.addNode('A', { type:'idle', label:'站', duration:1, shotType:'CLOSE_UP' }, 2.0);
    const mk = (lane, shot) => { const r = p.createCopy(a.id, lane); if (r.ok) p.setCameraParam(r.node.id, 'shotType', shot); return r.ok ? r.node.id : null; };
    const ids = { 1: mk(1,'MEDIUM'), 2: mk(2,'MEDIUM_WIDE'), 3: mk(3,'WIDE'), 4: mk(4,'EXTREME_WIDE') };
    return { f1:!!ids[1], f2:!!ids[2], f3:!!ids[3], f4:!!ids[4], aNode: a.id };
  })()`);

  const f4 = await buildF();
  note('  副本建成=' + JSON.stringify(f4));
  rec(f4.f1 && f4.f2 && f4.f3 && f4.f4, 'B0 F1~F4 四条副本都建得出来（否则下面无从比较）', f4);

  /** 只保留 lane===keep 的副本（lane0 与人物镜头保留） */
  const onlyLane = async keep => {
    await ev(`(()=>{ const p = window._cutPlayer;
      p.cameraTrack.nodes = p.cameraTrack.nodes.filter(n => (n.lane??0) === 0 || (n.lane??0) === ${keep}); })()`);
    return seekTo(2.1);
  };

  const P_only2 = await buildF().then(() => onlyLane(2));
  const P_only4 = await buildF().then(() => onlyLane(4));
  note('  基准 lane2=' + JSON.stringify(P_only2) + ' lane4=' + JSON.stringify(P_only4));
  rec(diff(dist(P_only2, P_only4)), 'B1 lane2 与 lane4 基准可区分（防假绿）', { d: dist(P_only2, P_only4) });

  const P_fF = await buildF().then(() => seekTo(2.1));
  note('  B2 全部同刻（含 F1~F4）实际位姿=' + JSON.stringify(P_fF));
  rec(same(dist(P_fF, P_only4)), 'B2 F1~F4 与人物同刻 ⇒ F4 赢（距 lane4 基准 = ' + dist(P_fF, P_only4) + '）⇒ F 层整体压过人物', JSON.stringify(P_fF));

  // 只留 F1 + 人物 ⇒ F1 也必须压过人物
  const keepLane01 = `(()=>{ const p = window._cutPlayer;
    p.cameraTrack.nodes = p.cameraTrack.nodes.filter(n => (n.lane??0) === 0 || (n.lane??0) === 1); })()`;

  await buildF();
  await ev(keepLane01);
  const P_f1fight = await seekTo(2.1);          // F1 + 人物 同刻
  const P_f1only = await buildF()
    .then(() => ev(keepLane01))
    .then(() => ev(`(()=>{ const p = window._cutPlayer;
      for (const t of p.tracks) for (const n of (t.nodes||[])) delete n.shotType; })()`))
    .then(() => seekTo(2.1));                    // 只剩 F1
  note('  B3 F1 vs 人物：都在=' + JSON.stringify(P_f1fight) + ' 只留F1=' + JSON.stringify(P_f1only));
  rec(same(dist(P_f1fight, P_f1only)), 'B3 只有 F1 与人物同刻 ⇒ F1 赢（距只留 F1 = ' + dist(P_f1fight, P_f1only) + '）', JSON.stringify({ P_f1fight, P_f1only }));

  // ═════════════ C 组 · 边界：lane0 与 buildMacro 不被牵连 ═════════════
  note('');
  note('══ C 组 · 边界 ══');

  await build3();
  await ev(`(()=>{ const p = window._cutPlayer;
    p.addCameraNode({ type:'cut', subject:'A', shotType:'EXTREME_WIDE', lane:0 }, 2.0); })()`);
  const P_free = await seekTo(2.1);
  const P_freeOnly = await build3().then(async () => {
    await ev(`(()=>{ const p = window._cutPlayer;
      p.addCameraNode({ type:'cut', subject:'A', shotType:'EXTREME_WIDE', lane:0 }, 2.0);
      for (const t of p.tracks) for (const n of (t.nodes||[])) delete n.shotType; })()`);
    return seekTo(2.1);
  });
  note('  C1 lane0 自由镜头 vs 人物：都在=' + JSON.stringify(P_free) + ' 只留自由=' + JSON.stringify(P_freeOnly));
  rec(same(dist(P_free, P_freeOnly)), 'C1 lane0 自由镜头仍高于人物挂载（距只留自由 = ' + dist(P_free, P_freeOnly) + '）', JSON.stringify({ P_free, P_freeOnly }));

  await build3();
  const orderCmp = await ev(`(()=>{
    const p = window._cutPlayer;
    const a = (p.buildMacro().camera||[]).map(c => c.subject || 'x');
    const b = (p._buildPlayMacro().camera||[]).map(c => c.subject || 'x');
    return { buildMacro: a, playMacro: b };
  })()`);
  note('  C2 buildMacro=' + JSON.stringify(orderCmp.buildMacro) + ' playMacro=' + JSON.stringify(orderCmp.playMacro));
  rec(Array.isArray(orderCmp.buildMacro) && orderCmp.buildMacro.length === orderCmp.playMacro.length
    && JSON.stringify(orderCmp.buildMacro) !== JSON.stringify(orderCmp.playMacro),
    'C2 排序只作用于播放宏：buildMacro 顺序保持原样、与 playMacro 不同 ⇒ 用户数据未被改写', orderCmp);

  // ═════════════ D 组 · 排序只影响同刻，不跨时刻 ═════════════
  note('');
  note('══ D 组 · 不同时刻不被牵连 ══');

  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    p.addTrack('hero',[0,15,0]);  p.tracks[0].id='A'; p.tracks[0].position=[0,15,0];
    p.addNode('A', { type:'idle', label:'站', duration:1, shotType:'CLOSE_UP' }, 1.0);
    p.addCameraNode({ type:'cut', subject:'A', shotType:'EXTREME_WIDE', lane:2 }, 4.0);
  })()`);
  const P_t1 = await seekTo(1.1);
  const P_t4 = await seekTo(4.1);
  const P_t4only = await ev(`(()=>{ const p = window._cutPlayer;
    for (const t of p.tracks) for (const n of (t.nodes||[])) delete n.shotType;
    return true; })()`).then(() => seekTo(4.1));
  note('  D1 t=1.1 位姿=' + JSON.stringify(P_t1) + ' t=4.1 位姿=' + JSON.stringify(P_t4));
  rec(diff(dist(P_t1, P_t4)), 'D1 两个时刻生效的是不同机位（防「排序把整条时间线压成一台机位」）', { P_t1, P_t4 });
  rec(same(dist(P_t4, P_t4only)), 'D2 t=4.1 归 lane2 机位（距只留 lane2 基准 = ' + dist(P_t4, P_t4only) + '）', JSON.stringify({ P_t4, P_t4only }));

  note('');
  note('════════ 汇总 ════════');
  note('PASS=' + pass + '  FAIL=' + fail);
  note('EXIT=' + (fail ? 1 : 0));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  note('ERR ' + (e && e.message));
  try { fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); } catch (_) {}
  process.exit(1);
});
