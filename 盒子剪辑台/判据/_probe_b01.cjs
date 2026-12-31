/** B-01 探针 v3：行走状态字段 + console 捕获 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9495;
const URL = 'http://localhost:5010/cut-player.html';
function getJson(pth) {
  return new Promise(res => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pth }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch { res(null); } });
    });
    req.on('error', () => res(null));
    req.setTimeout(3000, () => { req.destroy(); res(null); });
  });
}
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-tmp-b01v3');
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1400,900', URL], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map();
  const logs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.consoleAPICalled' && m.params) {
      const txt = (m.params.args || []).map(a => a.value !== undefined ? String(a.value) : (a.description || '')).join(' ');
      logs.push('[' + m.params.type + '] ' + txt.slice(0, 160));
    }
    if (m.method === 'Runtime.exceptionThrown' && m.params) {
      logs.push('[EXC] ' + ((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text).slice(0, 200));
    }
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(6500);

  await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tracks.length = 0; p.cameraTrack.nodes = []; p.dependencies.length = 0; p.tailDuration = null;
    const A = p.addTrack('hero', [0,15,0]);  A.id = 'A'; A.position = [0,15,0];
    const B = p.addTrack('hero', [30,15,0]); B.id = 'B'; B.position = [30,15,0];
    p.addNode('A', { type:'idle', label:'站A', duration:2 }, 2.0);
    const nb = p.addNode('B', { type:'idle', label:'站B', duration:2 }, 2.0);
    nb.position = [6.22, 15, 6.22];
    p.addCameraNode({ type:'group', group:'A,B', radius:8, duration:5 }, 2.0);
    if (window._refreshAll) window._refreshAll();
    return 1;
  })()`);

  await ev(`(()=>{ window._cutPlayer.stop(); window._cutPlayer.play(); return true; })()`);
  const samples = [];
  for (let i = 0; i < 10; i++) {
    await sleep(200);
    const s = await ev(`(()=>{
      const c = window._cutPlayer.characterMgr.get('B');
      if (!c || !c.group) return { noChar: true };
      return { x: +c.group.position.x.toFixed(2), z: +c.group.position.z.toFixed(2), y: +c.group.position.y.toFixed(2),
        isMoving: !!c.isMoving, moving: !!c.isMovingFlag, hasPath: !!c.path, pi: c.pathIndex ?? null,
        ms: c.moveSpeed != null ? +c.moveSpeed.toFixed(2) : null, stuck: c._stuck ? c._stuck.frames : null };
    })()`);
    samples.push(s);
  }
  console.log('samples:');
  samples.forEach((s, i) => console.log('  t≈' + ((i + 1) * 0.2).toFixed(1) + 's', JSON.stringify(s)));
  console.log('--- console/exception 摘要 ---');
  logs.filter(l => /walk|stuck|CutPlayer|EXC|Invalid|寻路|path/i.test(l)).slice(0, 15).forEach(l => console.log('  ' + l));
  edge.kill();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
