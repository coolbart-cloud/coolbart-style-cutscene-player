/**
 * P247-minimap — 第247轮 B8·2-1「小地图四机位点」判据
 *
 * 为什么这批判据不读 canvas 像素：
 *   小地图是 canvas，headless 下「画没画」无法归因到具体断言（像素差分还受字体/抗锯齿影响）。
 *   手册 §10.10 因此把前置工作定为「先把该画哪些机位抽成纯函数」，绘制循环只消费它。
 *   本文件的断言对象就是这个纯函数 —— 它一旦错，画面必错；它对了，绘制只剩 3 行画线代码。
 *
 * 判据分两类：
 *   M* 数据层：几何、层号、同源、失效态、非副本不扩大范围
 *   S* 接线层：源码钉住「绘制循环真的消费了纯函数」（否则纯函数存在但没人调 = 死代码）
 *
 * 先在 2-1 未实现的 html 上跑过（红：_computeCopyCamMarkers 不存在），实现后必须绿。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9445;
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
  // ══════════ S · 接线（源码级，先于浏览器：函数不存在也能给出明确原因）══════════
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const hasPure = /function computeCopyCamMarkers\s*\(/.test(htmlSrc);
  ok(hasPure, 'S1 【2-1】存在纯函数 computeCopyCamMarkers（前置：先把「该画哪些机位」抽出来）',
    hasPure ? '' : 'html 内无此函数');
  ok(/window\._computeCopyCamMarkers\s*=/.test(htmlSrc),
    'S2 【2-1】纯函数有可测性出口 window._computeCopyCamMarkers', '');
  // ★ 必须带分号：函数定义是 `function computeCopyCamMarkers(p) {`，不含 ");"
  //   否则「定义存在但没人调用」也会被判绿（本轮已用变异 V8 验证过这个陷阱）
  // 【第52轮】参数放宽为 `(p, ...)`：绘制循环现在传第二个参数（播放头时刻，用于动态机位）。
  //   原本硬匹配 `(p)`，加了第二参就红 —— 那是判据守得太窄，不是产品错。
  //   守的是「有调用」，不是「调用时只能有一个参数」。变异仍能抓到「只定义不调用」。
  ok(/computeCopyCamMarkers\(\s*p\b[^)]*\)\s*;/.test(htmlSrc),
    'S3 【2-1】绘制循环真的调用纯函数（存在但不被调用 = 死代码）',
    (htmlSrc.match(/computeCopyCamMarkers\([^)]*\)/g) || []).join(' | '));

  const profile = path.join(os.tmpdir(), 'voxel-edge-b8m-' + PORT);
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

  // 页面侧若有异常，说明实现把页面搞崩了——必须先报出来，不能当成"数据不对"
  ok(exs.length === 0, 'Z1 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════ 前置：两轨 + 一汇流 + 四副本（方位角互不相同，用于正反打）══════════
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
    const az = [0, Math.PI/2, Math.PI, -Math.PI/2];
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (r.ok) {
        p.setCameraParam(r.node.id, 'shotType', 'WIDE');
        p.setCameraParam(r.node.id, 'azimuth', az[lane-1]);
        r.node.time = 1 + lane * 0.5;
        copies.push({ id: r.node.id, lane });
      }
    }
    // 反向对照：一条无 copyOf 的自由镜头（不得进 markers，防止"扩大范围"冒充修复）
    const free = p.addCameraNode({ type:'cut', shotType:'CLOSE_UP' }, 4.0);
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return { actId: act.id, copies, freeId: free ? free.id : null };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4, 'M0 前置：四副本 + 一条自由镜头建成', JSON.stringify(setup && setup.copies));

  const fn = await ev('(()=>typeof window._computeCopyCamMarkers)()');
  ok(fn === 'function', 'M1 【2-1】纯函数已挂到 window（未实现时本条红，是这批判据的主缺口）', String(fn));

  const m = await ev(`(()=>{
    if (typeof window._computeCopyCamMarkers !== 'function') return { missing: true };
    return { marks: window._computeCopyCamMarkers(window._cutPlayer) };
  })()`);
  const marks = (m && m.marks) || [];

  ok(!(m && m.missing) && marks.length === 4,
    'M2 【2-1】四个副本各产出一条机位标记（原先 type:cut 无 rig 被 continue ⇒ 零可视化）',
    JSON.stringify(m && m.missing ? 'function missing' : marks.length));

  const laneSet = marks.map(x => x.lane).sort();
  ok(laneSet.join(',') === '1,2,3,4',
    'M3 【2-1】层号覆盖 1..4 且不重复（用户要能分清第几层）', JSON.stringify(laneSet));

  // ★ 非空前置：every() 对空数组恒真，不钉长度会把「一条标记都没有」判成通过
  const nm = marks.length > 0;
  ok(nm && marks.every(x => x.copyOf === (setup && setup.actId)),
    'M4 【2-1】每条标记都指回同一来源动作（copyOf 未被改写）',
    JSON.stringify(nm ? marks.map(x => x.copyOf) : 'marks 为空'));

  ok(nm && marks.every(x => Number.isFinite(x.x) && Number.isFinite(x.z)),
    'M5 【2-1】每条标记都有有限坐标（NaN/undefined 会让 toCanvas 画出屏外）',
    JSON.stringify(nm ? marks.map(x => [x.x, x.z]) : 'marks 为空'));

  // 同源：坐标必须逐位等于 sampleNodeCameraTrajectory 的 static 单点 —— 不许另写一套数学
  const same = await ev(`(()=>{
    const p = window._cutPlayer;
    const marks = window._computeCopyCamMarkers(p);
    const out = [];
    for (const mk of marks) {
      const cam = p.findNode(mk.nodeId);
      const srcTrackId = p.nodeCharacterId(cam.copyOf);
      const tr = p.tracks.find(t => t.id === srcTrackId);
      const traj = window.__sampleNodeCameraTrajectory(cam, tr);
      out.push({ id: mk.nodeId,
                 dx: traj && traj.pts && traj.pts[0] ? Math.abs(traj.pts[0].x - mk.x) : null,
                 dz: traj && traj.pts && traj.pts[0] ? Math.abs(traj.pts[0].z - mk.z) : null,
                 src: traj ? traj.source : null });
    }
    return out;
  })()`);
  ok(Array.isArray(same) && same.length === 4 && same.every(x => x.dx !== null && x.dx < 1e-9 && x.dz < 1e-9),
    'M6 【2-1】坐标与 sampleNodeCameraTrajectory(static) 逐位同源（不新写数学）', JSON.stringify(same));
  ok(Array.isArray(same) && same.every(x => x.src === 'static'),
    'M7 【2-1】走的确实是 static 单点分支（cut 副本无连续轨迹语义）',
    JSON.stringify(Array.isArray(same) ? same.map(x => x.src) : same));

  // 朝向线：正反打两机位必须落在主体异侧
  // ★ 不能用「x 偏移相反」判：azimuth=0 与 π 的差异在 z 轴，两机位 x 偏移都是 0，
  //   断言会退化成 0+0<0.5 恒真。改用「机位→主体」单位向量点积（正反打 = -1）。
  const geo = await ev(`(()=>{
    const p = window._cutPlayer;
    const marks = window._computeCopyCamMarkers(p);
    const byLane = {};
    for (const mk of marks) byLane[mk.lane] = mk;
    const subj = p.tracks.find(t => t.id === 'A').position;   // [-4,15,0]
    const f1 = byLane[1], f3 = byLane[3];
    let dot = null, n1 = 0, n3 = 0;
    if (f1 && f3) {
      const v1 = { x: f1.x - subj[0], z: f1.z - subj[2] };
      const v3 = { x: f3.x - subj[0], z: f3.z - subj[2] };
      n1 = Math.hypot(v1.x, v1.z); n3 = Math.hypot(v3.x, v3.z);
      if (n1 > 1e-9 && n3 > 1e-9) dot = (v1.x * v3.x + v1.z * v3.z) / (n1 * n3);
    }
    return {
      n: marks.length,
      lookOk: marks.length > 0 && marks.every(mk => Number.isFinite(mk.lookX) && Number.isFinite(mk.lookZ)),
      dot, n1, n3,
      distinct: new Set(marks.map(mk => Math.round(mk.x * 100) + ':' + Math.round(mk.z * 100))).size,
    };
  })()`);
  ok(geo && geo.lookOk === true,
    'M8 【2-1】朝向线端点（lookX/lookZ）齐全（缺了就画不出 10px 朝向线）', JSON.stringify(geo));
  ok(geo && geo.distinct === 4,
    'M9 【2-1】四个机位坐标两两不同（相同 ⇒ 等于只画一个点，仍看不见四层）', JSON.stringify(geo && geo.distinct));
  ok(geo && geo.dot !== null && geo.dot < -0.9,
    'M10 【2-1】azimuth 0 与 π 的两机位落在主体异侧（单位向量点积 ≈ -1 = 正反打）',
    JSON.stringify(geo && { dot: geo.dot, n1: geo.n1, n3: geo.n3 }));

  // 失效态：与 evaluateCopyValidity 同源，不是本地再判一次
  const inv = await ev(`(()=>{
    const p = window._cutPlayer;
    const g = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    g.radius = 1;                        // 收窄 ⇒ out_of_range（副本仍在）
    const marks = window._computeCopyCamMarkers(p);
    const sdk = p.cameraTrack.nodes.filter(n => n.copyOf)
      .map(n => p.evaluateCopyValidity(n).reason);
    g.radius = 12;
    return { valid: marks.map(x => x.valid), reason: marks.map(x => x.reason), sdk };
  })()`);
  ok(inv && Array.isArray(inv.valid) && inv.valid.length === 4 && inv.valid.every(v => v === false),
    'M11 【2-1】范围失效时四条标记 valid=false（画面要能表达"这层现在不生效"）', JSON.stringify(inv && inv.valid));
  ok(inv && Array.isArray(inv.sdk) && inv.sdk.every(r => r === 'out_of_range') && (inv.reason || []).every(r => r === 'out_of_range'),
    'M12 【2-1】失效原因与 evaluateCopyValidity 逐条同源（不本地重判）', JSON.stringify(inv && { m: inv.reason, sdk: inv.sdk }));

  // 非副本不得进结果（否则"修好"只是把范围放大的假象）
  const ex = await ev(`(()=>{
    const p = window._cutPlayer;
    const marks = window._computeCopyCamMarkers(p);
    return { ids: marks.map(x => x.nodeId),
             freeIn: marks.some(x => x.nodeId === ${JSON.stringify(setup && setup.freeId)}),
             allCopy: p.cameraTrack.nodes.filter(n => n.copyOf).length };
  })()`);
  ok(ex && ex.freeIn === false,
    'M13 【2-1】无 copyOf 的自由镜头不进 markers（不扩大范围冒充修复）', JSON.stringify(ex));
  ok(ex && ex.allCopy === 4 && Array.isArray(ex.ids) && ex.ids.length === ex.allCopy,
    'M14 【2-1】markers 条数 == 副本条数（一对一，无重复无遗漏）',
    JSON.stringify(ex && { n: Array.isArray(ex.ids) ? ex.ids.length : ex.ids, allCopy: ex.allCopy }));

  // ══════════ E · 真实渲染（本轮血泪教训，必须有）══════════
  // 为什么前 14 条不够：M 段直接调 window._computeCopyCamMarkers，绕过了 renderMinimap 的调用点；
  //   S3 只读源码文本，读不出「函数被插进了另一个 IIFE」。
  //   实测踩过：纯函数与绘制函数都写对，但被插到 B5 的 IIFE 里，
  //   M/S 全绿、P247-minimap 20/0，而 verify-fixed-rig144 立刻报
  //   `ReferenceError: drawCopyCamMarkers is not defined` —— 一开小地图就崩。
  //   所以判据必须真的走一次渲染路径。
  const exBefore = exs.length;
  await ev(`(()=>{ window._openMinimap(${JSON.stringify(setup && setup.actId)}, 'A'); return true; })()`);
  await sleep(1600);
  ok(exs.length === exBefore,
    'E1 【2-1】真实打开小地图并渲染一帧，无未捕获异常（ReferenceError 也计入）',
    JSON.stringify(exs.slice(exBefore, exBefore + 3)));

  const afterOpen = await ev(`(()=>{
    const p = window._cutPlayer;
    const m = window._computeCopyCamMarkers(p);
    return { n: m.length, allFinite: m.every(x => Number.isFinite(x.x) && Number.isFinite(x.z)) };
  })()`);
  ok(afterOpen && afterOpen.n === 4 && afterOpen.allFinite === true,
    'E2 【2-1】渲染后 markers 仍为 4 条且坐标有限（渲染不污染数据）', JSON.stringify(afterOpen));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
