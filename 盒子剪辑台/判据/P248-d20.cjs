/**
 * P248-d20 — 关闭 D-20：运镜节点（type=rig）自由机位标量必须「界面说不适用 + 数据层拒收 + 第二入口不漏」
 *
 * 修前实测（P248-d20-probe.out）：
 *   setCameraParam(rig,'azimuth'|'distance'|'elevation') 全部 ok，节点留值；
 *   编译出的 camera_rig 事件 10 个键里没有它们；写入后重播轨迹差 0.061312 == 连播噪声 0.061312。
 *
 * 判据分层：
 *   T · 静态守卫（表 D 存在且 8 键齐全；**分层事实源**；**c161 锚点保护**；调用点单一；追加式布局）
 *   R · 运行时（rig 三值必须拒写且不留值；cut 同字段必须仍可写＝负控制；rigParams 不得误伤）
 *   I · 第二入口（addCameraNode / 宏导入同样不得在 rig 节点上留这三值）
 *
 * ★ 第248轮订正（判据自身的一处「例子当方法论」）：
 *   原 T3 断言「表 D 的 rig-dead 文本位置在 if (!WHITELIST_SET.has(key)) 之前 」、
 *   原 T5 断言「checkCamParamKey 签名是 (key, node)」——这两条把**某一种实现形态**当成了性质：
 *     · 文本先后：真性质是「写入前必须经过类型级判定」，与两段代码是否写在同一函数里无关。
 *       改为追加式分层（checkCamParamForNode 先调 checkCamParamKey）后性质照旧成立，文本顺序却反了
 *       ⇒ 原 T3 会对**正确的实现**报红（假红）。
 *     · 签名 (key, node)：会顶飞 c161 守卫 V5 的 F04c 锚点（本文件第 144 行），把「修缺陷」变成
 *       「改快照登记表」，守卫凭空多一条红（实测：3 红 → 4 红）。
 *   现按性质重写，并新增 T3/T4 两条「保护锚点本身」的守卫（防下一轮同样的手滑）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9456;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
let EDGE_PROC = null;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-p248d20c-' + PORT);
  const edge = EDGE_PROC = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1300,900', URL], { stdio: 'ignore' });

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

  let curMark = 'boot';
  const mark = (s) => { curMark = s; process.stderr.write('[MARK] ' + s + ' t=' + ((Date.now() - t0) / 1000).toFixed(1) + 's\n'); };
  const dump = (tag) => { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), stuckAt: curMark, hung: tag }, null, 2)); };
  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 240000);

  mark('runtime-enable');
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);
  ok(exs.length === 0, 'Z0 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════ T · 静态守卫 ══════════
  mark('T-start');
  const guard = fs.readFileSync(path.join(ROOT, 'js', 'cam-param-guard.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(ROOT, 'js', 'cut-player.js'), 'utf8');
  const gLines = guard.split('\n');
  ok(/export const RIG_REJECTED_KEYS = \{/.test(guard),
    'T1 守卫新增表 D（RIG_REJECTED_KEYS）', '');
  const rigKeys = ['azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd', 'launchAz', 'launchAzEnd'];
  const missKeys = rigKeys.filter(k => !new RegExp('\\n  ' + k + ':').test(guard));
  ok(missKeys.length === 0, 'T2 表 D 覆盖 8 个自由机位标量（缺一个就漏一条死字段）', JSON.stringify(missKeys));

  // ── T3 · 锚点保护：母本第 144 行 = c161 V5 的 F04c 指纹（快照 problems[0]）
  //   存在理由：上一轮为了给 checkCamParamKey 加 node 参数，就地把签名改成 (key, node)，
  //   第 144 行被顶掉 ⇒ c161 报「F04c 锚点失效」⇒ 守卫由既定 3 红变 4 红。
  //   把要修缺陷的登记项一起改掉＝自证式作弊，所以这条必须钉死：**类型判定不得改原函数签名**。
  ok(gLines[143] === 'export function checkCamParamKey(key) {',
    'T3a 母本第 144 行仍是 checkCamParamKey 原签名（c161 V5 / F04c 锚点，动了就凭空多一条守卫红）',
    JSON.stringify(gLines[143]));
  ok(!/export function checkCamParamKey\s*\(/.test(guard.replace(/export function checkCamParamKey\(key\) \{/g, 'X')) &&
     (guard.match(/export function checkCamParamKey\(key\) \{/g) || []).length === 1,
    'T3b checkCamParamKey 保持单参且只定义一处（类型级判定不得塞进这个函数）', '');

  // ── T4 · 追加式布局：新增逻辑整体在母本 179 行之后
  const iTail = gLines.findIndex(l => l.startsWith('// 表 D：节点类型级拒绝'));
  ok(iTail >= 179, 'T4a 表 D 整体位于母本 179 行之后（追加式：母本逐字节不动）', JSON.stringify({ iTail }));
  ok(gLines.slice(0, 179).join('\n').indexOf('RIG_REJECTED_KEYS') < 0,
    'T4b 母本前 179 行内不出现 RIG_REJECTED_KEYS（证明是追加而非插入）', '');

  // ── T5 · 分层不吞：真性质是「键级放行之后，类型级判定仍必执行」
  //   反向风险：写成 `if (!base.ok) return base;` 之外又加 `if (base.ok) return base;`（提前放行）⇒ 表 D 恒不触发。
  // 【P260 判据补足】原断言的 iFn 用 `export function checkCamParamForNode(key, node) {` 精确匹配签名——
  //   第274轮 F04c 给该函数加第三参 ctx（表 E 分类上下文）后，签名变为 (key, node, ctx)，iFn 恒 -1。
  //   真性质是「分层结构仍在」：键级失败才早退、表 E 在 ctx 分支内必执行、无 ctx 才走旧行为。
  //   这正是原注释写的意图（「键级放行之后类型级仍必执行」），改为按性质断言，不绑参数个数。
  const iFn = guard.indexOf('export function checkCamParamForNode(');
  const iFnEnd = iFn >= 0 ? guard.indexOf('\n}\n', iFn) : -1;
  const fnBody = (iFn >= 0 && iFnEnd > iFn) ? guard.slice(iFn, iFnEnd) : '';
  const earlyReturns = (fnBody.match(/return base;/g) || []).length;
  ok(iFn > 0 && /export function checkCamParamForNode\(key, node, ctx\)/.test(fnBody) &&
     /const base = checkCamParamKey\(key\);/.test(fnBody) &&
     /if \(!base\.ok \|\| !node\) return base;/.test(fnBody) &&
     /if \(!ctx\) \{/.test(fnBody) &&
     /TYPE_DEAD_FIELDS\[effType\]/.test(fnBody) &&
     /code: 'type-dead'/.test(fnBody) &&
     earlyReturns >= 2,
    'T5 分层判定完整：键级失败才早退；表 E 在 ctx 分支内必执行；仅无 ctx 时走旧行为（不吞类型级）',
    JSON.stringify({ iFn, iFnEnd, earlyReturns }));

  // ── T6 · 调用点单一：写入口必须走类型级判定，且旧写法 grep 为 0（防回退）
  //   【P260 判据补足】原正则写死 `(key, act)` 两参形态，第274轮加 ctx 后反红。真性质是
  //   「把节点（act）作为第二参传进去」——只传 key 时表 E 恒不触发。故匹配 `act` 后可接 `,` 或 `)`。
  ok(/const verdict = checkCamParamForNode\(key,\s*act[,)]/.test(playerSrc),
    'T6a setCameraParam 调用类型级判定并传节点（只传 key 时表 E 恒不触发）', '');
  ok(!/checkCamParamKey\(key, act\)/.test(playerSrc),
    'T6b 写入口不得再有 checkCamParamKey(key, act) 旧写法（防回退）', '');

  // ══════════ 前置 ══════════
  mark('setup');
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 15, 0]);
    p.addNode('A', { type:'wave', duration:9, label:'wave' }, 0.5);
    const rig = p.addCameraNode({ type:'rig', rig:'dolly_in', subject:'A', duration:3 }, 0.5);
    const cut = p.addCameraNode({ type:'cut', shotType:'WIDE', duration:3 }, 4.0);
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time));
    window._refreshAll();
    return { rigId: rig.id, cutId: cut.id };
  })()`);
  ok(setup && setup.rigId && setup.cutId, 'Z1 前置：rig 节点 + cut 节点建成', JSON.stringify(setup));

  // ══════════ R · 运行时 ══════════
  mark('R1-rig-reject');
  const r1 = await ev(`(()=>{
    const p = window._cutPlayer, id = ${JSON.stringify(setup.rigId)};
    const out = {};
    for (const [k, v] of [['azimuth', 2.0], ['distance', 3.0], ['elevation', 0.8], ['azimuthEnd', 1.0], ['launchAz', 0.5]]) {
      out[k] = { ret: p.setCameraParam(id, k, v) === null ? 'null' : 'ok', stay: p.findNode(id)[k] ?? null };
    }
    return out;
  })()`);
  const rejected = ['azimuth', 'distance', 'elevation', 'azimuthEnd', 'launchAz'];
  ok(r1 && rejected.every(k => r1[k] && r1[k].ret === 'null'),
    'R1 【D-20】rig 节点写自由机位标量全部被拒（返回 null）',
    JSON.stringify(r1));
  ok(r1 && rejected.every(k => r1[k] && r1[k].stay === null),
    'R2 【D-20】被拒后节点上不得留值（拒绝必须发生在写之前，不能先写后清）',
    JSON.stringify(rejected.map(k => [k, r1 && r1[k] && r1[k].stay])));

  mark('R3-cut-accept');
  const r3 = await ev(`(()=>{
    const p = window._cutPlayer, id = ${JSON.stringify(setup.cutId)};
    const a = p.setCameraParam(id, 'azimuth', 2.0);
    const d = p.setCameraParam(id, 'distance', 3.0);
    const n = p.findNode(id);
    return { a: a === null ? 'null' : 'ok', d: d === null ? 'null' : 'ok', az: n.azimuth ?? null, dist: n.distance ?? null };
  })()`);
  ok(r3 && r3.a === 'ok' && r3.d === 'ok' && r3.az === 2 && r3.dist === 3,
    'R3 【负控制】同一字段在 cut 节点上必须仍可写（不能一刀切成「全局禁写」）', JSON.stringify(r3));

  mark('R4-rigparams');
  const r4 = await ev(`(()=>{
    const p = window._cutPlayer, id = ${JSON.stringify(setup.rigId)};
    const r = p.setCameraParam(id, 'rigParams', { total: 60 });
    const n = p.findNode(id);
    return { ret: r === null ? 'null' : 'ok', v: n.rigParams || null, rig: n.rig || null };
  })()`);
  ok(r4 && r4.ret === 'ok' && r4.v && r4.v.total === 60,
    'R4 【负控制】rig 节点的合法字段（rigParams）不得被表 D 误伤', JSON.stringify(r4));

  // ══════════ I · 第二入口：addCameraNode / 宏导入 ══════════
  mark('I1-addnode');
  const i1 = await ev(`(()=>{
    const p = window._cutPlayer;
    const n = p.addCameraNode({ type:'rig', rig:'dolly_in', subject:'A', duration:2, azimuth: 1.1, distance: 4.4 }, 8.0);
    return { id: n && n.id, az: n ? (n.azimuth ?? null) : 'NO-NODE', dist: n ? (n.distance ?? null) : null };
  })()`);
  ok(i1 && i1.az === null && i1.dist === null,
    'I1 【第二入口】addCameraNode 建 rig 节点时也不得留下 azimuth/distance（否则 schema 入口绕过表 D）',
    JSON.stringify(i1));

  mark('I2-import');
  const i2 = await ev(`(()=>{
    const p = window._cutPlayer;
    const txt = '[镜头]\\n0.0: rig rig=dolly_in subject=A dur=2 az=1.0 dist=4.0 elev=0.5';
    let err = null;
    try { p.importMacroLanguage(txt); } catch (e) { err = String(e && e.message || e); }
    const n = (p.cameraTrack.nodes || []).find(x => x.type === 'rig');
    return { err, az: n ? (n.azimuth ?? null) : 'NO-NODE', dist: n ? (n.distance ?? null) : null, elev: n ? (n.elevation ?? null) : null };
  })()`);
  ok(i2 && i2.az === null && i2.dist === null && i2.elev === null,
    'I2 【第二入口】宏导入的 rig 行带 az=/dist=/elev= 时不得落到节点上（导入是 setCameraParam 之外的第二条写路径）',
    JSON.stringify(i2));

  // ══════════ R6 · 负控制：摘键不得误伤非 rig 节点 ══════════
  //   变异 N5 曾存活：把 stripRigDeadKeys 改成「对所有类型生效」，R1~I2 全绿 ——
  //   因为 cut 节点的 azimuth 是事后经 setCameraParam 写的，压根不经过摘键函数。
  //   必须直接断言 schema 入口对 cut 节点保字段，否则「防护过度」这一类改动无法被发现。
  mark('R6-cut-schema');
  const r6 = await ev(`(()=>{
    const p = window._cutPlayer;
    const n = p.addCameraNode({ type:'cut', shotType:'WIDE', duration:2, azimuth:1.5, distance:6.0, elevation:0.4 }, 9.0);
    return n ? { az: n.azimuth ?? null, dist: n.distance ?? null, elev: n.elevation ?? null } : { none:true };
  })()`);
  ok(r6 && r6.az === 1.5 && r6.dist === 6 && r6.elev === 0.4,
    'R6 【负控制】addCameraNode 建 cut 节点时 azimuth/distance/elevation 必须原样保留（摘键只针对 rig，不得一刀切）',
    JSON.stringify(r6));

  // 播放无异常（确保拒绝路径没把执行链搞崩）
  mark('R5-play');
  await ev(`(()=>{ const p=window._cutPlayer; p.camera.position.set(0,20,0); p.play(); return true; })()`);
  await sleep(1500);
  ok(exs.length === 0, 'R5 拒写路径下真实播放无异常', JSON.stringify(exs.slice(0, 3)));

  ok(exs.length === 0, 'Z1 全程无运行时异常', JSON.stringify(exs.slice(0, 3)));

  dump(null);
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  process.exit(0);
})().catch(e => {
  console.log(JSON.stringify({ fatal: String(e && e.message || e), pass, fail, failures }));
  try { EDGE_PROC && EDGE_PROC.kill(); } catch (x) {}
  process.exit(3);
});
