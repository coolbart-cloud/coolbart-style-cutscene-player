/**
 * 镜头算法研究 —— 核心 gap 实证：动作节点上的 rig（函数镜头）是否被编译执行？
 *
 * 假设（来自读码）：
 *   挂载镜头链路 buildMacro 1277-1286：hasCamFields 只看 camFieldKeys（不含 rig），
 *   且 entry.type 被硬编码为 'cut' → 动作节点上的 rig 被静默丢弃，不可能有运动。
 *   自由镜头链路 buildMacro 1288-1319：entry.type = cam.type，rig 被保留 → 执行生效。
 *
 * 对照组设计（关键）：
 *   A 组 = rig 挂在动作节点（期望：宏语言无 rig / 无 camera_rig 事件）→ 证明 gap
 *   B 组 = rig 作为独立自由镜头节点（期望：宏语言有 rig / 有 camera_rig 事件）→ 证明通路本身是活的
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const SANDBOX = require('node:path').join(__dirname,'..','..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP_PORT = 9972;
// Edge 用户数据目录放系统临时目录：避免在项目内产生 edge-* 垃圾目录
const USER_DATA = path.join(os.tmpdir(), 'ca-riggap');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function getJson(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => {
        try { res(JSON.parse(d)); } catch (e) { res(null); }
      });
    }).on('error', rej);
  });
}
async function poll(fn, t = 30000, s = 300) {
  const st = Date.now();
  while (Date.now() - st < t) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(s); }
  return null;
}
let pass = 0, fail = 0;
function assert(name, cond, detail) {
  if (cond) { pass++; console.log('✅', name); }
  else { fail++; console.log('❌', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}

(async () => {
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + USER_DATA,
    '--window-size=1600,950', 'http://localhost:5010/cut-player.html'], { stdio: 'ignore' });
  const page = await poll(async () => {
    const ts = await getJson(CDP_PORT, '/json/list');
    return ts && Array.isArray(ts) ? (ts.find(t => t.type === 'page' && t.url.includes('cut-player')) || null) : null;
  });
  if (!page) { console.log('❌ 无法连接 5010'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async e => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : 'exc' };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable'); await send('Page.enable'); await sleep(4500);

  console.log('===== 核心 gap 实证：rig 挂在动作节点 vs 挂在自由镜头 =====\n');

  // ===== A 组：rig 挂在移动动作节点上 =====
  const A = await evalJs(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    const n = p.addNode('A', { type:'fly', category:'movement', duration:3, label:'飞行', oneshot:true, animState:'flying' }, 0);
    n.path = [[0,15,0],[0,15,4]];
    // 同时给景别（让它成为挂载镜头）+ rig（试图让挂载镜头会运动）
    p.setCameraParam(n.id, 'shotType', 'wide');
    p.setCameraParam(n.id, 'rig', 'orbit');
    const macro = p.buildMacro();
    const entries = macro.camera.map(c => ({ type: c.type, rig: c.rig || null, attachTo: c.attachTo || null, shotType: c.shotType||null }));
    return { nodeRig: n.rig, shotType: n.shotType, entries };
  })()`);
  console.log('A 组（rig 挂动作节点）：');
  console.log('  动作节点 rig 字段 =', A && A.nodeRig, '| shotType =', A && A.shotType);
  console.log('  buildMacro 镜头 entry =', JSON.stringify(A && A.entries));
  const aHasRig = A && A.entries && A.entries.some(e => e.rig);
  const aAllCut = A && A.entries && A.entries.every(e => e.type === 'cut');
  assert('【A1】动作节点确实存住了 rig 字段（UI/对象层可写）', A && A.nodeRig === 'orbit', A);
  assert('【A2】buildMacro 未保留 rig（挂载镜头丢弃运动意图）← 核心 gap', aHasRig === false, A && A.entries);
  assert('【A3】挂载镜头 entry 类型恒为 cut（静态硬切）', aAllCut === true, A && A.entries);

  // ===== A 组延伸：编译后有没有 camera_rig 事件 =====
  const A2 = await evalJs(`(()=>{
    const p = window._cutPlayer;
    const macro = p.buildMacro();
    // 用页面的 import 能力拿 macroToTimeline：通过 player 内部是否有 timeline 接口
    const tl = (window._cutPlayer && typeof window._cutPlayer.buildTimeline === 'function')
      ? window._cutPlayer.buildTimeline() : null;
    if (!tl) return { noApi: true, note: 'buildTimeline 不可用，改用 player.play 态观察' };
    const evs = (tl.events || tl).map(e => e.action ? e.action.type : (e.type || '?'));
    return { noApi:false, types: evs.filter(t => String(t).startsWith('camera')) };
  })()`);
  console.log('A 组编译事件:', JSON.stringify(A2));

  // ===== B 组：rig 作为独立自由镜头节点 =====
  const B = await evalJs(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    const act = p.addNode('A', { type:'wave', category:'standard', duration:2, label:'挥手' }, 0);
    // 独立 rig 镜头（走「运镜动作库」的真实入口）
    const cam = p.addCameraNode({ type:'rig', rig:'orbit', duration:3 }, 0);
    const macro = p.buildMacro();
    const entries = macro.camera.map(c => ({ type: c.type, rig: c.rig || null, attachTo: c.attachTo || null }));
    return { camId: cam && (cam.id||cam), cameraTrackCount: p.cameraTrack.nodes.length, entries };
  })()`);
  console.log('\nB 组（rig 作独立自由镜头）：');
  console.log('  buildMacro 镜头 entry =', JSON.stringify(B && B.entries));
  const bHasRig = B && B.entries && B.entries.some(e => e.rig === 'orbit');
  assert('【B1】自由 rig 镜头保留 rig 进宏语言', bHasRig === true, B && B.entries);
  const bRigType = B && B.entries && B.entries.find(e => e.rig === 'orbit');
  assert('【B2】自由 rig 镜头 entry.type = rig（非 cut）', bRigType && bRigType.type === 'rig', bRigType);

  // ===== C 组：验证 camera_rig 事件真的会被执行层消费 =====
  const C = await evalJs(`(()=>{
    // 直接查 cinematic.js 的 case 是否覆盖 camera_rig：用 presence 检查源码无法做，
    // 改为运行时验证：播放时 CameraController.activeAction.type 是否变成 orbit
    const p = window._cutPlayer;
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    p.addNode('A', { type:'wave', category:'standard', duration:2, label:'挥手' }, 0);
    p.addCameraNode({ type:'rig', rig:'orbit', duration:3 }, 0);
    const before = p.cameraCtrl ? p.cameraCtrl.activeAction : 'no-cameraCtrl-on-player';
    // seek 到 rig 事件触发后
    p.seek ? p.seek(0.5) : null;
    return { apiNote: 'cameraCtrl 是否挂在主对象上待查', before: String(before) };
  })()`);
  console.log('\nC 组（执行层）:', JSON.stringify(C));

  console.log('\n===== 汇总 =====');
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  await sleep(300);
  try { edge.kill(); } catch (e) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('❌ 脚本异常:', e && e.message); process.exit(1); });
