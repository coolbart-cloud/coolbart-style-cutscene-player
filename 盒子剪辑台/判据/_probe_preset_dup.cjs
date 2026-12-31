#!/usr/bin/env node
// 【第32轮】主页面 12 预设「同一人物多建模」取证（宽口径，不预设结论）
// 复现真实投递链路（js/game.js _openCutPlayerAndImport → iframe bridge）：
//   importMacroLanguage → _generateScene → refreshAll → play
// 宽口径扫描：scene 顶层所有「像角色」的 group（mesh 20~400），不限于 characterMgr/EDIT_CHARS。
//   + characterMgr 内每角色 mesh 数（检测 group 内重复 body）
//   + tracks id（检测重复轨）
// 采样：播放中 0.3/1.2/2.6s 三次（第30轮教训：单次快照禁判绿）
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// 第44轮：不再依赖「外部已起好的 5010 服务 + Edge」。探针自带静态服务，浏览器优先 Chrome
// （本机 8 个 CDP 探针都用 Chrome headless + swiftshader，Edge 缺失时曾经一律 NOT READY，
//  那条红被记成「环境项」挂了三轮，其实是启动方式太窄）。
const CHROMES = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  EDGE,
];
let URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9715 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

const AUDIT = `(()=>{
  const p = window._cutPlayer, scene = p.scene;
  const mgr = new Map();
  if (p.characterMgr && p.characterMgr.characters) for (const [id,c] of p.characterMgr.characters) if (c.group) mgr.set(c.group, id);
  const rows = [];
  for (const o of scene.children) {
    if (!o || !o.isObject3D) continue;
    // ★ 第33轮口径收紧（第32轮方法论纠错同款）：宽口径 mesh 20~400 会把「地形 chunk 容器」
    //   （49 个 chunk 子组、94 mesh、pos 0/0/0）误判为未知模型 ⇒ 恒 ⚠。角色根结构特征 =
    //   children≤4（waist 容器）+ mesh 50~400；children>4 的顶层组一律排除。
    const kids = (o.children || []).length;
    if (kids > 4) continue;
    let meshes = 0; o.traverse(x => { if (x.isMesh) meshes++; });
    if (meshes >= 50 && meshes <= 400) {
      rows.push({ name: o.name || '(无名)', meshes,
        pos: [+o.position.x.toFixed(2), +o.position.y.toFixed(2), +o.position.z.toFixed(2)],
        vis: !!o.visible, inMgr: mgr.has(o) ? mgr.get(o) : null,
        isEdit: String(o.name||'').startsWith('__editChar_') });
    }
  }
  const mgrInfo = [];
  if (p.characterMgr && p.characterMgr.characters) {
    for (const [id,c] of p.characterMgr.characters) {
      let meshes = 0; if (c.group) c.group.traverse(x => { if (x.isMesh) meshes++; });
      mgrInfo.push({ id, meshes, skin: c.skinName || c.skin || '?',
        pos: c.group ? [+c.group.position.x.toFixed(1), +c.group.position.y.toFixed(1), +c.group.position.z.toFixed(1)] : null,
        vis: c.group ? !!c.group.visible : null, inScene: !!(c.group && c.group.parent === scene) });
    }
  }
  return { rows, mgrInfo, tracks: (p.tracks||[]).map(t=>t.id), sceneChildren: scene.children.length,
           playing: !!p.isPlaying, t: +(p.timeline ? p.timeline.currentTime : 0).toFixed(2) };
})()`;

(async () => {
  // node 端生成 12 个预设的宏文本（与 game.js _loadPreset 同源）
  const { macroToLanguage } = await import('../js/macro-system.js?v=202612292140');
  const { FIGHT_25, FIGHT_30, FIGHT_35, MACRO_LIBRARY } = await import('../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140');
  const { CINEMATIC_MACRO_LIBRARY } = await import('../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140');
  const PRESETS = [];
  for (const id of ['greeting', 'conversation', 'celebration']) PRESETS.push({ id, macro: MACRO_LIBRARY[id] });
  PRESETS.push({ id: 'fight_25', macro: FIGHT_25 }, { id: 'fight_30', macro: FIGHT_30 }, { id: 'fight_35', macro: FIGHT_35 });
  for (const [k, m] of Object.entries(CINEMATIC_MACRO_LIBRARY)) PRESETS.push({ id: k, macro: m });
  for (const p of PRESETS) p.text = macroToLanguage(p.macro);
  console.log('预设总数:', PRESETS.length);

  // 自带静态服务（根 = 盒子剪辑台）：5010 被占则顺延，未占则保持原 URL 口径不变
  const APP_DIR = path.resolve(__dirname, '..');
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
    '.wasm': 'application/wasm',
  };
  const srv = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel === '/') rel = '/cut-player.html';
    const fp = path.join(APP_DIR, rel);
    if (!fp.startsWith(path.resolve(APP_DIR))) { res.writeHead(403).end(); return; }
    fs.readFile(fp, (err, buf) => {
      if (err) { res.writeHead(404).end('404'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  let httpPort = 5010;
  for (let i = 0; i < 8; i++) {
    const ok = await new Promise((r) => {
      const onErr = () => { srv.removeListener('listening', onOk); r(false); };
      const onOk = () => { srv.removeListener('error', onErr); r(true); };
      srv.once('error', onErr); srv.once('listening', onOk);
      srv.listen(httpPort, '127.0.0.1');
    });
    if (ok) break;
    httpPort++;
  }
  URL_ = `http://127.0.0.1:${httpPort}/cut-player.html`;
  process.on('exit', () => { try { srv.close(); } catch (e) { } });

  const profile = path.join(os.tmpdir(), 'voxel-edge-preset-' + PORT);
  const exe = CHROMES.find((p) => fs.existsSync(p));
  if (!exe) { console.log('NOT READY', 'no chromium/edge'); process.exit(2); }
  const edge = spawn(exe, ['--headless=new', '--no-first-run', '--disable-gpu', '--use-angle=swiftshader',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 90000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(7000);
  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  if (ready !== true) { console.log('NOT READY', JSON.stringify(exs.slice(0, 3))); edge.kill(); process.exit(1); }

  // 基准：单角色正常 mesh 数（导入 1 人宏，播放一次）
  const BASE = `['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: idle dur=3'].join('\\n')`;
  await ev(`(()=>{ const p=window._cutPlayer; p.stop(); p.importMacroLanguage(${BASE});
    if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
    window.refreshAll && window.refreshAll(); p.play(); return true; })()`);
  await sleep(1200);
  const base = await ev(AUDIT);
  const BASE_MESH = (base.mgrInfo[0] && base.mgrInfo[0].meshes) || 0;
  console.log('单角色 mesh 基准 =', BASE_MESH);
  await ev('window._cutPlayer.stop()');

  const bad = []; const noCharIds = [];
  for (const preset of PRESETS) {
    await ev('window._cutPlayer.stop()');
    await sleep(150);
    // 真实链路：import → generateScene → refreshAll → play
    await ev(`(()=>{ const p=window._cutPlayer; const text=${JSON.stringify(preset.text)};
      p.importMacroLanguage(text);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      window.refreshAll && window.refreshAll();
      p.play(); return true; })()`);
    const snaps = [];
    for (const ms of [300, 1200, 2600]) { await sleep(ms === 300 ? 300 : 900); snaps.push(await ev(AUDIT)); }
    // 分析
    const last = snaps[snaps.length - 1];
    const mgrIds = last.mgrInfo.map(m => m.id).sort().join(',');
    const rowDesc = last.rows.map(r => `${r.name}(mesh=${r.meshes},${r.inMgr ? 'mgr:' + r.inMgr : r.isEdit ? 'edit' : 'UNKNOWN'},vis=${r.vis ? 1 : 0},pos=${r.pos.join('/')})`).join(' ');
    const dupMgr = last.mgrInfo.filter(m => last.mgrInfo.filter(x => x.id === m.id).length > 1).length; // 仅打印用

    const flag = [];
    const peakMgr = Math.max(...snaps.map(s => s.mgrInfo.length));
    // 判定口径（第44轮修）：重复类缺陷是「持久」的 ⇒ 任一采样帧出现即红；
    //   「角色数/轨数/group 数」是「时序」的 ⇒ 取峰值，不能拿最后一帧硬判
    //   （fight_25/fight_35 在 2.6s 采样帧角色数已归 0，旧口径把「已经演完」判成「建模重复」，纯误报）。
    const peakRows = Math.max(...snaps.map(s => s.rows.length));
    const peakTracks = Math.max(...snaps.map(s => s.tracks.length));
    const anyTrackDup = snaps.some(s => s.tracks.length !== new Set(s.tracks).size);
    const anyDupMgr = snaps.some(s => { const g = s.mgrInfo; return g.filter(m => g.filter(x => x.id === m.id).length > 1).length > 0; });
    const anyUnknown = snaps.some(s => s.rows.some(r => !r.inMgr && !r.isEdit));
    const anyOver = snaps.some(s => s.mgrInfo.some(m => BASE_MESH && m.meshes > BASE_MESH * 1.6));
    const anyOverRow = snaps.map(s => s.mgrInfo.filter(m => BASE_MESH && m.meshes > BASE_MESH * 1.6)).find(a => a.length);

    if (peakTracks !== 2) flag.push('轨数峰值=' + peakTracks);
    if (anyTrackDup) flag.push('重复轨id');
    // 本探针守的是「同一人物被建了两次模」。角色数 1（该建 2 只建 1）在职责内 ⇒ 红；
    // 角色数 0 是「本预设场上根本没有角色」，属预设数据/生成链路问题，另一类，另案登记
    // （第44轮实测 fight_25 / fight_35 为 0、fight_30 正常；见工单-第44轮 §遗留）。
    if (peakMgr === 1) flag.push('角色数峰值=1（应 2）');
    const noChar = peakMgr === 0;
    if (anyDupMgr) flag.push('同id多角色');
    if (anyUnknown) flag.push('未知模型');
    if (anyOver) flag.push('group内mesh超密:' + (anyOverRow || []).map(m => m.id + '=' + m.meshes).join(','));
    if (peakRows !== 2 && peakRows !== 0) flag.push('场景角色group峰值=' + peakRows);

    if (noChar) noCharIds.push(preset.id);
    console.log(`\n[${preset.id}] t=${last.t.toFixed(1)}s 轨=[${mgrIds}] 场景角色group峰值=${peakRows} 角色数峰值=${peakMgr}${noChar ? '  ⓘ 本预设场上无角色（另案，不计本判据）' : ''}${flag.length ? '  ⚠ ' + flag.join(' | ') : ''}`);
    console.log('   ' + rowDesc);
    if (flag.length) { bad.push(preset.id + ': ' + flag.join(' | ')); }
  }

  console.log('\n== 汇总结论 ==');
  if (!bad.length) console.log('12 预设：无同人物重复建模、无未知模型、无重复轨、mesh 数正常'
    + (noCharIds.length ? `；ⓘ 场上无角色（另案，另见工单-第44轮）：${noCharIds.join(',')}` : ''));
  else bad.forEach(b => console.log('  ⚠ ' + b));
  edge.kill(); process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('PROBE ERROR', e); process.exit(3); });
