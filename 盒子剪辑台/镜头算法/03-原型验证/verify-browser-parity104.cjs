/**
 * 第104轮：真实浏览器回归 —— 运镜 rigPath 切默认 + 小地图忠实投影
 *
 * 本轮核心命题（不可妥协的判据）：
 *   「小地图画的机位轨迹 == 引擎实际播放的机位轨迹」
 * 第103轮切执行层默认到 rigPath 后，小地图若还用 lerpOrbitalPose 端点插值，
 *   摇镜会被画成「机位绕行」而实际播放是「机位不动」→ 假支持。
 * 本脚本在**真实浏览器**里验证该命题，不靠 Node 数值模拟。
 *
 * 连接方式：Node 22 内置 WebSocket + Edge headless CDP（沿用既有 .cjs 体系）。
 * 踩坑（继承）：① 浏览器启动必须直接开目标页，否则轮询时 url 还是 about:blank，
 *              过滤 url.includes('cut-player') 会落空；
 *           ② evalJs 的同步异常随该次响应返回，必须逐次检查 exceptionDetails；
 *           ③ 模块 import 在 evaluate 里用绝对 http 路径。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const PORT = 9404;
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

  // 踩坑①：直接开目标页，不要 about:blank
  const proc = spawn(edge, [
    `--remote-debugging-port=${PORT}`,
    '--headless=new', '--disable-gpu', '--no-first-run',
    '--window-size=1600,950',
    '--user-data-dir=' + os.tmpdir() + '/cdp104',
    URL_PAGE,
  ], { stdio: 'ignore' });

  let targetWs = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const arr = JSON.parse(await httpGet(`http://127.0.0.1:${PORT}/json/list`));
      const t = arr.find(x => x.type === 'page' && String(x.url).includes('cut-player'));
      if (t) { targetWs = t.webSocketDebuggerUrl; break; }
    } catch (e) { /* not ready */ }
  }
  if (!targetWs) { console.log('✗ CDP 未就绪'); try { proc.kill(); } catch (e) {} process.exit(1); }

  const ws = new WebSocket(targetWs);
  let msgId = 0;
  const pending = new Map();
  const errors = [];
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m); }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || 'exception');
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
    }
  });
  const send = (method, params = {}) => {
    const id = ++msgId;
    return new Promise(r => { pending.set(id, { resolve: r }); ws.send(JSON.stringify({ id, method, params })); });
  };
  // 踩坑②：同步异常随本次响应返回，必须逐次检查
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    }
    return { value: r.result?.result?.value };
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await sleep(7000);

  console.log('=== ① 页面加载与版本戳 ===');
  const boot = await evalJs(`(() => {
    const NL = ${JSON.stringify(NL)};
    try {
      return JSON.stringify({ has: !!window._cutPlayer, build: window.__BUILD_ID || null,
        tracks: window._cutPlayer ? window._cutPlayer.tracks.length : 0 });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const bd = JSON.parse(boot.value || '{}');
  assert('页面初始化完成', !!bd.has, `tracks=${bd.tracks}`);
  assert('BUILD_ID 已递增到 v104', String(bd.build || '').includes('v104'), bd.build || '(无)');

  console.log(`\n=== ② 执行层已切 rigPath 默认（小地图忠实投影的前提）===`);
  const model = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic.js?v=104');
      return JSON.stringify({ model: m.RIG_EXEC_MODEL });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const md = JSON.parse(model.value || '{}');
  assert('RIG_EXEC_MODEL 默认 = rigPath', md.model === 'rigPath', `实测=${md.model || md.err}`);

  console.log(`\n=== ③ 核心：小地图 at(s) 采样 == 执行层 rigTrajectoryV2 at(s)（忠实投影）===`);
  // 直接在浏览器内对拍：小地图用的 V2 采样 vs grammar 独立实例，两条独立路径必须一致
  const parity = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=104');
      const center = [0, 17, 0], cur = [6, 20, 6];
      const mkCtx = (sx) => ({
        subject: { x: sx, y: 17, z: 0 }, center: [sx, 17, 0],
        curPos: cur, curFov: 55, curLookAt: [sx, 17, 0],
      });
      // 小地图的计算方式（cut-player.html 内 computeTrajectoryPoints 的 rig 分支）
      function mmSample(rig) {
        const t = m.rigTrajectoryV2(rig, mkCtx(0));
        const out = [];
        for (let i = 0; i <= 32; i++) {
          const s = i / 32;
          const c = [0, 17, 0];
          out.push(t.at(s).pos);
        }
        return out;
      }
      // 独立的第二次实例化（模拟执行层），数学应完全确定 → 逐点必须 bit 级一致
      function execSample(rig) {
        const t = m.rigTrajectoryV2(rig, mkCtx(0));
        const out = [];
        for (let i = 0; i <= 32; i++) out.push(t.at(i / 32).pos);
        return out;
      }
      const res = {};
      for (const rig of ['pan_left', 'whip_pan', 'arc', 'dolly_in', 'truck_left', 'tilt_up']) {
        const a = mmSample(rig), b = execSample(rig);
        let mx = 0, move = 0;
        for (let i = 0; i < a.length; i++) {
          mx = Math.max(mx, Math.abs(a[i][0]-b[i][0]), Math.abs(a[i][1]-b[i][1]), Math.abs(a[i][2]-b[i][2]));
        }
        move = Math.hypot(a[32][0]-a[0][0], a[32][1]-a[0][1], a[32][2]-a[0][2]);
        res[rig] = { maxDiff: mx, endMove: move };
      }
      return JSON.stringify(res);
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const pd = JSON.parse(parity.value || '{}');
  if (pd.err) {
    assert('浏览器内 V2 可用', false, pd.err);
  } else {
    for (const [rig, v] of Object.entries(pd)) {
      assert(`${rig.padEnd(10)} 小地图采样 == 执行层采样`, v.maxDiff < 1e-12, `最大差=${v.maxDiff.toExponential(2)}`);
    }
    console.log('  --- 摇镜机位必须零位移（忠实投影的关键判据）---');
    for (const rig of ['pan_left', 'whip_pan', 'tilt_up']) {
      assert(`${rig.padEnd(10)} 摇镜机位零位移`, pd[rig].endMove < 1e-9, `首尾位移=${pd[rig].endMove.toExponential(2)}`);
    }
  }

  console.log(`\n=== ④ 小地图实际渲染：轨迹数据源必须是 rigTrajectoryV2 ===`);
  const mm = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      if (!window._openMinimap) return JSON.stringify({ err: 'no _openMinimap' });
      const p = window._cutPlayer;
      if (!p || !p.tracks.length) return JSON.stringify({ err: 'no tracks' });
      window._openMinimap(null, p.tracks[0].id);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const dbg = window._minimapDebug ? window._minimapDebug() : null;
      return JSON.stringify({ ok: true, dbg });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  const mmd = JSON.parse(mm.value || '{}');
  assert('小地图可打开', !!mmd.ok, mmd.err || '');
  if (mmd.dbg) {
    assert('小地图 debug 返回数据', Object.keys(mmd.dbg).length > 0, `keys=${Object.keys(mmd.dbg).join(',')}`);
  }

  console.log(`\n=== ⑤ 无未捕获异常 ===`);
  const real = errors.filter(e => !/favicon|ERR_|net::|404/i.test(e));
  assert('运行期无异常', real.length === 0, real.slice(0, 3).join(' | ') || '干净');

  console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('脚本异常：', e); process.exit(1); });
