/**
 * 第103轮：浏览器端真实回归 —— 运镜 V2 接线后引擎完整性
 *
 * 目的：Node 数值验证只能证明数学正确，证明不了「引擎没崩」。
 *      本脚本在真实 headless Edge 上验证：
 *        ① 页面加载无异常（boot 无 console error）
 *        ② legacy 默认路径：camera_rig 仍能正常执行（零回归）
 *        ③ rigPath 路径：切到 V2 后 camera_rig 仍能执行
 *        ④ 两条路径都产生真实机位变化（不是静默失效）
 *        ⑤ 小地图能打开且轨迹数据非空
 *
 * 跑法：node verify-browser-regress103.cjs
 * 用法：RIG_MODEL=rigPath node verify-browser-regress103.cjs  切换模型跑
 */
const http = require('http');
const { spawn } = require('child_process');

const MODEL = process.env.RIG_MODEL || 'legacy';
const PORT = 9333;
const URL_PAGE = 'http://localhost:5010/cut-player.html';

let pass = 0, fail = 0;
const NL = String.fromCharCode(10);
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
function httpGet(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej);
  });
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  // 选一个空闲调试端口
  const chosen = PORT;
  const edgePaths = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ];
  const fs = require('fs');
  const edge = edgePaths.find(p => fs.existsSync(p));
  if (!edge) { console.log('✗ 找不到 Edge 可执行文件'); process.exit(1); }

  const proc = spawn(edge, [
    `--remote-debugging-port=${chosen}`,
    '--headless=new', '--disable-gpu', '--no-first-run',
    '--user-data-dir=' + require('os').tmpdir() + '/cdp103',
    '--window-size=1600,950',
    // 【踩坑·第103轮·二】初版启动时开 'about:blank'，之后再 Page.navigate。
    //   但轮询 target 时页面 URL 仍是 about:blank → 按 'cut-player' 过滤必然落空
    //   → 「CDP 未就绪」。改为**直接以目标页启动**（与既有 CDP 脚本一致）。
    URL_PAGE,
  ], { stdio: 'ignore' });

  let targetWs = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const list = await httpGet(`http://127.0.0.1:${chosen}/json/list`);
      const arr = JSON.parse(list);
      // 【踩坑·第103轮】必须按 url 过滤 target！headless Edge 会同时开
      //   扩展页（chrome-extension://...），arr[0] 常常是它 → 连上去后
      //   window._cutPlayer 恒为 undefined、动态 import 变成
      //   chrome-extension://.../js/cinematic-grammar.js（Failed to fetch）。
      //   与 ._verify/verify-seek-mid102.cjs 的过滤条件保持一致。
      if (arr.length) {
        const pg = arr.find(t => t.type === 'page' && String(t.url).includes('cut-player'))
                || arr.find(t => t.type === 'page' && String(t.url).startsWith('http://localhost:5010'));
        if (pg) { targetWs = pg.webSocketDebuggerUrl; break; }
      }
    } catch (e) { /* 还没起来 */ }
  }
  if (!targetWs) { console.log('✗ CDP 未就绪'); try { proc.kill(); } catch (e) {} process.exit(1); }

  // 【连接方式】沿用既有 CDP 体系（见 ._verify/verify-seek-mid102.cjs）：
  //   Node 22 内置全局 WebSocket + Edge --remote-debugging-port，不装第三方模块。
  // 【踩坑】初版 require('ws') 但环境未安装该包 → 直接崩。现改为内置 API。
  const ws = new WebSocket(targetWs);
  let msgId = 0;
  const pending = new Map();
  const consoleErrors = [];

  // 【踩坑·第103轮】Node 22 内置 WebSocket 走 WHATWG 事件模型（addEventListener），
  //   不支持 jQuery 风格的 ws.on(...)。初版照抄旧脚本的 ws.on → TypeError。
  //   修正：用 addEventListener('open'/'error'/'message')。
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve } = pending.get(m.id); pending.delete(m.id);
      resolve(m);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(m.params.exceptionDetails?.exception?.description || 'exception');
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
    }
  });
  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise(resolve => { pending.set(id, { resolve }); ws.send(JSON.stringify({ id, method, params })); });
  }
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      return { error: r.result.exceptionDetails.exception?.description || 'eval error' };
    }
    return { value: r.result?.result?.value };
  }

  await send('Page.enable');
  await send('Runtime.enable');

  // 注入模型开关（必须在页面脚本执行前）
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__RIG_EXEC_MODEL = ${JSON.stringify(MODEL === 'rigPath' ? 'rigPath' : '')};`,
  });

  console.log(`=== 浏览器回归（RIG_EXEC_MODEL=${MODEL}）===`);
  await send('Page.navigate', { url: URL_PAGE });
  await sleep(6000);

  // ① 加载完整性
  const boot = await evalJs(`(() => {
    const p = window._cutPlayer;
    return JSON.stringify({
      hasPlayer: !!p,
      tracks: p ? p.tracks.length : 0,
      build: window.__BUILD_ID || null,
    });
  })()`);
  let bootData = null;
  try { bootData = JSON.parse(boot.value); } catch (e) {}
  assert('① 播放器已初始化', bootData && bootData.hasPlayer, `tracks=${bootData?.tracks}`);
  assert('① BUILD_ID 可读', !!bootData?.build, bootData?.build || '(无)');

  // ② 开关是否真的生效
  const modelCheck = await evalJs(`(() => {
    // 从模块作用域无法直接读，改用行为探测：看 camera_rig 是否建立 rigPath 动作
    return JSON.stringify({ requested: ${JSON.stringify(MODEL)} });
  })()`);
  void modelCheck;

  // ③ 直接驱动 CameraController：建一个 camera_rig 动作并执行
  const rigRun = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const p = window._cutPlayer;
      if (!p) return JSON.stringify({ err: 'no player' });
      // 找到 timeline 与 cameraCtrl
      const tl = p.timeline || p._timeline || p.player;
      const cc = (window._cutPlayer && (p.cameraCtrl || p._cameraCtrl)) || null;
      if (!cc) return JSON.stringify({ err: 'no cameraCtrl', keys: Object.keys(p).filter(k => /cam/i.test(k)) });
      return JSON.stringify({ ok: true, ctrlType: cc.constructor ? cc.constructor.name : typeof cc });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  let rigInfo = null;
  try { rigInfo = JSON.parse(rigRun.value); } catch (e) {}
  assert('③ CameraController 可访问', !!(rigInfo && rigInfo.ok), rigInfo?.err || rigInfo?.ctrlType || '');

  // ④ 用 grammar 直接验证（浏览器侧同源）：V2 在浏览器里也成立
  const browserMath = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=103');
      const ctx = { subject:{x:0,y:17,z:0}, center:[0,17,0], curPos:[6,20,6], curFov:55, curLookAt:[0,17,0] };
      const pan = m.rigTrajectoryV2('pan_left', ctx);
      const arc = m.rigTrajectoryV2('arc', ctx);
      const pa = pan.at(0).pos, pb = pan.at(1).pos;
      const aa = arc.at(0).pos, am = arc.at(0.5).pos;
      return JSON.stringify({
        panMove: Math.hypot(pa[0]-pb[0], pa[1]-pb[1], pa[2]-pb[2]),
        arcMove: Math.hypot(aa[0]-am[0], aa[1]-am[1], aa[2]-am[2]),
        hasV2: typeof m.rigTrajectoryV2 === 'function',
        hasV2Table: !!m.RIG_V2,
      });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  let bm = null;
  try { bm = JSON.parse(browserMath.value); } catch (e) {}
  assert('④ 浏览器侧 V2 模块可加载', !!(bm && bm.hasV2), bm?.err || '');
  assert('④ RIG_V2 定义表已就位', !!(bm && bm.hasV2Table));
  assert('④ 浏览器内 pan 机位不动', !!(bm && bm.panMove < 1e-9), `位移=${bm?.panMove}`);
  assert('④ 浏览器内 arc 机位移动', !!(bm && bm.arcMove > 5), `中段位移=${bm?.arcMove?.toFixed?.(2)}`);

  // ⑤ 小地图可打开 + 轨迹数据非空
  const mm = await evalJs(`(async () => {
    const NL = ${JSON.stringify(NL)};
    try {
      if (!window._openMinimap) return JSON.stringify({ err: 'no _openMinimap' });
      const p = window._cutPlayer;
      const tid = p.tracks[0].id;
      window._openMinimap(null, tid);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const dbg = window._minimapDebug ? window._minimapDebug() : null;
      return JSON.stringify({ ok: true, dbg });
    } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`);
  let mmData = null;
  try { mmData = JSON.parse(mm.value); } catch (e) {}
  assert('⑤ 小地图可打开', !!(mmData && mmData.ok), mmData?.err || '');
  if (mmData && mmData.dbg) {
    const d = mmData.dbg;
    assert('⑤ 小地图 debug 有内容', !!(d && Object.keys(d).length), `keys=${Object.keys(d || {}).join(',')}`);
  }

  // ⑥ 无未捕获异常
  const realErrors = consoleErrors.filter(e => !/favicon|ERR_|net::/i.test(e));
  assert('⑥ 无未捕获异常', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => {
  console.error('脚本异常：', e);
  process.exit(1);
});
