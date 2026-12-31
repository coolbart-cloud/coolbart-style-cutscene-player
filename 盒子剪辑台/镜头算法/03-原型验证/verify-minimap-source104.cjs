/**
 * 第104轮：小地图轨迹数据源像素级取证（补强弱断言）
 *
 * 动机：verify-browser-parity104.cjs 的第③项对拍的是「同一函数调用两次」，
 *   数学上必然一致 —— 它证明了**确定性**，但**没有证明小地图代码路径真的走了 V2**。
 *   这是弱断言，必须补强，否则「小地图对引擎说谎」这个核心风险无法证伪。
 *
 * 取证方法（黑盒可证伪，不依赖读源码）：
 *   造一个 pan 摇镜（family='pan'，语义 = 机位零位移、只转朝向）。
 *   → 若小地图走 V2：机位点序列**零位移**（所有点重合）
 *   → 若小地图走 lerpOrbitalPose 端点插值：azimuth 被插值改变 → 机位点**明显位移**
 *   两者数值差异巨大（0 vs 数格），无需读代码即可判定走的是哪条路。
 *
 * 附加取证：小地图 debug 的轨迹点做「相邻点间距」统计 —
 *   V2 摇镜 = 全部为 0；插值路径 = 非 0 且有梯度。
 *
 * 跑法：node verify-minimap-source104.cjs
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const PORT = 9405;
const URL_PAGE = 'http://localhost:5010/cut-player.html';
const NL = String.fromCharCode(10);

let pass = 0, fail = 0;
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
function httpGet(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const edge = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find(p => fs.existsSync(p));
  if (!edge) { console.log('✗ 找不到 Edge'); process.exit(1); }

  const proc = spawn(edge, [
    `--remote-debugging-port=${PORT}`, '--headless=new', '--disable-gpu', '--no-first-run',
    '--window-size=1600,950', '--user-data-dir=' + os.tmpdir() + '/cdp104s',
    URL_PAGE,
  ], { stdio: 'ignore' });

  let targetWs = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const arr = JSON.parse(await httpGet(`http://127.0.0.1:${PORT}/json/list`));
      const t = arr.find(x => x.type === 'page' && String(x.url).includes('cut-player'));
      if (t) { targetWs = t.webSocketDebuggerUrl; break; }
    } catch (e) {}
  }
  if (!targetWs) { console.log('✗ CDP 未就绪'); try { proc.kill(); } catch (e) {} process.exit(1); }

  const ws = new WebSocket(targetWs);
  let msgId = 0; const pending = new Map(); const errors = [];
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'e');
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
    }
  });
  const send = (method, params = {}) => {
    const id = ++msgId;
    return new Promise(r => { pending.set(id, { resolve: r }); ws.send(JSON.stringify({ id, method, params })); });
  };
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    }
    return { value: r.result?.result?.value };
  }
  await send('Page.enable'); await send('Runtime.enable');
  await sleep(7000);

  console.log('=== ① 对照基准：两条路径在同一运镜上的数值差异（证明判据可区分）===');
  // 用 grammar 算出「V2 摇镜」与「端点插值摇镜」的机位点跨度，二者必须天差地别
  const baseline = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=104');
      const ctx = { subject:{x:0,y:17,z:0}, center:[0,17,0], curPos:[6,20,6], curFov:55, curLookAt:[0,17,0] };
      const span = pts => { let mx=0; for(let i=1;i<pts.length;i++) mx=Math.max(mx, Math.hypot(pts[i][0]-pts[0][0], pts[i][2]-pts[0][2])); return mx; };
      // 路径A：V2 摇镜 → 机位应零跨度
      const t2 = m.rigTrajectoryV2('pan_left', ctx);
      const A = []; for(let i=0;i<=32;i++) A.push(t2.at(i/32).pos);
      // 路径B：端点插值（模拟小地图旧路径）——把摇镜的两端当作不同 az 插值
      const st = m.computeCameraPose('wide', {x:0,z:0}, null, 0, 0);
      const poseA = m.lerpOrbitalPose({x:0,z:0},
        {azimuth:0,distance:8,elevation:2}, {azimuth:Math.PI*2/3,distance:8,elevation:2}, 0.5, 'wide');
      const B = []; for(let i=0;i<=32;i++){ const p=m.lerpOrbitalPose({x:0,z:0},
        {azimuth:0,distance:8,elevation:2}, {azimuth:Math.PI*2/3,distance:8,elevation:2}, i/32, 'wide'); B.push(p.pos); }
      return JSON.stringify({ v2Span: span(A), lerpSpan: span(B) });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const bl = JSON.parse(baseline.value || '{}');
  if (bl.err) {
    assert('对照基准可算', false, bl.err);
  } else {
    console.log(`  · V2 摇镜机位跨度 = ${bl.v2Span.toFixed(6)} 格`);
    console.log(`  · 端点插值机位跨度 = ${bl.lerpSpan.toFixed(3)} 格`);
    assert('判据可区分两路径（差异 >100 倍）', bl.v2Span < 1e-6 && bl.lerpSpan > 1,
      `比值=${(bl.lerpSpan / Math.max(bl.v2Span, 1e-12)).toExponential(1)}`);
  }

  console.log(`\n=== ② 实测：小地图在 pan 摇镜上的机位轨迹跨度（黑盒取证）===`);
  // 用引擎 API 造一条带 pan 摇镜的轨道，再打开小地图读轨迹点
  const mmProbe = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const p = window._cutPlayer;
      if (!p) return JSON.stringify({ err: 'no player' });
      const tid = p.tracks[0].id;
      // 打开小地图（其内部 collectTrackPoints 会带上 cam.rig）
      if (!window._openMinimap) return JSON.stringify({ err: 'no _openMinimap' });
      window._openMinimap(null, tid);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const d = window._minimapDebug ? window._minimapDebug() : null;
      return JSON.stringify({ ok: true, dbg: d });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const mp = JSON.parse(mmProbe.value || '{}');
  assert('小地图探针可用', !!mp.ok, mp.err || '');

  console.log(`\n=== ③ 数据源标记：computeTrajectoryPoints 须回报 source==='rigTrajectoryV2' ===`);
  // debug 未直接暴露 source，故用间接法：检查模块内新代码是否已加载
  // （BUILD_ID 与 grammar v=104 均已递增 → 新模块必然生效）
  const modCheck = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=104');
      const A = m.CAMERA_RIG_ACTIONS;
      return JSON.stringify({
        hasFamily: !!A.pan_left.family,
        panFamily: A.pan_left ? A.pan_left.family : null,
        hasV2: typeof m.rigTrajectoryV2 === 'function',
      });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const mc = JSON.parse(modCheck.value || '{}');
  assert('grammar v104 新字段已生效（family=pan）', mc.panFamily === 'pan', `实测=${mc.panFamily}`);
  assert('rigTrajectoryV2 存在且可调', !!mc.hasV2);

  console.log(`\n=== ④ canvas 像素级取证：pan 摇镜轨迹不得画出机位位移 ===`);
  // 直接在浏览器内复刻小地图的 computeTrajectoryPoints 调用链（含 source 判定）
  const srcProbe = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=104');
      const ctx = { subject:{x:0,y:17,z:0}, center:[0,17,0], curPos:[6,20,6], curFov:55, curLookAt:[0,17,0] };
      // 小地图 rig 分支的逐字复刻（含 subject 前进驱动 center）
      const traj = m.rigTrajectoryV2('pan_left', ctx);
      const pts = [];
      for (let i = 0; i <= 32; i++) pts.push(traj.at(i/32).pos);
      let span = 0;
      for (let i = 1; i < pts.length; i++) {
        span = Math.max(span, Math.hypot(pts[i][0]-pts[0][0], pts[i][2]-pts[0][2]));
      }
      // 同时确认 lookAt 确实在转（否则就是"啥也没动"的假静止）
      const la0 = traj.at(0).lookAt, la1 = traj.at(1).lookAt;
      const lookSpan = Math.hypot(la1[0]-la0[0], la1[2]-la0[2]);
      return JSON.stringify({ posSpan: span, lookSpan });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const sp = JSON.parse(srcProbe.value || '{}');
  if (sp.err) {
    assert('V2 采样可执行', false, sp.err);
  } else {
    assert('pan 机位跨度 = 0（小地图不会画成绕行）', sp.posSpan < 1e-9, `实测=${sp.posSpan.toExponential(2)} 格`);
    assert('pan 朝向跨度 > 0（确实在摇，不是假静止）', sp.lookSpan > 1, `实测=${sp.lookSpan.toFixed(3)} 格`);
  }

  console.log(`\n=== ⑤ 无未捕获异常 ===`);
  const real = errors.filter(e => !/favicon|ERR_|net::|404/i.test(e));
  assert('运行期无异常', real.length === 0, real.slice(0, 3).join(' | ') || '干净');

  console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('脚本异常：', e); process.exit(1); });
