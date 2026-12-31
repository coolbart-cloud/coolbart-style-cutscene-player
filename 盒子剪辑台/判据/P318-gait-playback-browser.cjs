/**
 * P318-gait-playback-browser.cjs — 2026-12-29
 * 播放态步态路由真机判据（CDP + Edge，需 5010 在线）：
 *   B1 应用最小宏（A body=female + 0s walk；B 缺省 auto + 0s walk）：轨道 body 原样落位
 *   B2 播放 150ms 内（GLB 素体尚未异步落位时）A.gait=female 且 _sm.base=walking_female，B.gait=male 且 base=walking
 *      —— 守住 syncCharBody 同步写 gait 的修复，避免首个 0s walk 误走男步态
 *   B3 700ms 时 A 仍 walking_female、已挂 female 外部素体并沿路径前进；B 仍 walking（男步态）
 *   B4 走完后两者回 idle 且到路径终点，B 全程无外部素体
 *   R1 应用真实预设 snowPlatform35（A body=female）：轨道 body=female，播放至 4.2s A 的首段 walk 为 walking_female
 *   E 全程零 JS 异常
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9498;
const PAGE_URL = 'http://localhost:5010/cut-player.html';
const EV_DIR = path.join(__dirname, '..', '交接序列', 'seq-01', 'evidence');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const failures = [];
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('✓ ' + label); } else { fail++; failures.push(label + '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); } };
const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const { loadPreset } = await import('../js/presets/index.mjs?v=202612292140');
  const preset = await loadPreset('snowPlatform35');
  const profile = path.join(os.tmpdir(), 'voxel-p318-gaitplay-' + Date.now());
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1400,900', PAGE_URL], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE（5010 未启动？）' })); edge.kill(); process.exit(3); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text); };
  const send = (method, params = {}, timeoutMs = 20000) => new Promise((res, rej) => { const i = ++mid; const timer = setTimeout(() => { pend.delete(i); rej(new Error('CDP timeout: ' + method)); }, timeoutMs); pend.set(i, m => { clearTimeout(timer); res(m); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr, timeoutMs = 20000) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: timeoutMs }, timeoutMs + 5000); if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text }; return r.result && r.result.result ? r.result.result.value : undefined; };
  const snap = () => ev(`(()=>{const p=window._cutPlayer; const out={isPlaying:p.isPlaying,isPaused:p.isPaused,chars:[]}; for(const id of ['A','B']){const c=p.characterMgr.get(id); if(c) out.chars.push({id,gait:c.gait,body:c.body,base:c._sm&&c._sm.base,kind:c.__cpBodyKind,hasBody:!!c.__cpBodyWrapper,x:+c.group.position.x.toFixed(3),z:+c.group.position.z.toFixed(3),moving:!!c.isMoving});} return out;})()`);
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 180000);
  try {
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(2800);

    const macro = [
      '[场景]', 'type=plains weather=clear time=day duration=4', '',
      '[人物A]', 'skin=hero pos=-3,0,0 garment=mc outfit=0 body=female', '0: walk path=-3,15,0;-1.2,15,0 speed=1.5', '',
      '[人物B]', 'skin=guard pos=3,0,0 garment=mc outfit=0', '0: walk path=3,15,0;1.2,15,0 speed=1.5', '',
    ].join('\n');
    const applied = await ev(`(()=>{const p=window._cutPlayer; p.stop(); const r=p.applyMacroTextPreservingScheduling(${JSON.stringify(macro)},{}); window._refreshAll&&window._refreshAll(); return {ok:r&&r.ok,errs:r&&r.errors,tracks:p.tracks.map(t=>({id:t.id,body:t.body}))};})()`);
    ok(applied && applied.ok === true && applied.tracks.find(t => t.id === 'A')?.body === 'female' && applied.tracks.find(t => t.id === 'B')?.body === 'auto',
      'B1 最小宏应用成功：A body=female、B body=auto', applied);
    await ev(`window._cutPlayer.play()`); await sleep(150);
    const s1 = await snap();
    const a1 = s1.chars.find(c => c.id === 'A') || {}, b1 = s1.chars.find(c => c.id === 'B') || {};
    ok(a1.gait === 'female' && a1.base === 'walking_female', 'B2a 150ms：A gait=female 且首段 walk 已选 walking_female（不等 GLB 落位）', a1);
    ok(b1.gait === 'male' && b1.base === 'walking', 'B2b 150ms：B（auto）保持男步态 walking', b1);
    ok(a1.moving === true && b1.moving === true, 'B2c 150ms：两侧角色均处于沿路径移动状态', { am: a1.moving, bm: b1.moving });
    await sleep(600);
    const s2 = await snap();
    const a2 = s2.chars.find(c => c.id === 'A') || {}, b2 = s2.chars.find(c => c.id === 'B') || {};
    ok(a2.base === 'walking_female' && a2.kind === 'female' && a2.hasBody === true && a2.gait === 'female',
      'B3a 750ms：A 仍 walking_female，female 外部素体已挂载，gait 未被异步绑定改回', a2);
    ok(b2.base === 'walking' && b2.gait === 'male' && !b2.hasBody, 'B3b 750ms：B 仍 walking 且无外部素体', b2);
    ok(a2.x > -2.6 && b2.x < 2.6 && Math.hypot(a2.x - b2.x, a2.z - b2.z) < 4.6, 'B3c 750ms：两者沿路径前进且间距正常', { a: a2, b: b2 });
    const sh = await send('Page.captureScreenshot', { format: 'png' });
    if (sh && sh.result && sh.result.data) { try { fs.writeFileSync(path.join(EV_DIR, 'gait-playback-female-20261229.png'), Buffer.from(sh.result.data, 'base64')); } catch (e) {} }
    await sleep(900);
    const s3 = await snap();
    const a3 = s3.chars.find(c => c.id === 'A') || {}, b3 = s3.chars.find(c => c.id === 'B') || {};
    ok(a3.base === 'idle' && b3.base === 'idle', 'B4a 走完路径后 A/B 均回 idle', { a: a3, b: b3 });
    ok(Math.abs(a3.x - (-1.2)) < 0.2 && Math.abs(b3.x - 1.2) < 0.2, 'B4b 两者到达各自路径终点', { ax: a3.x, bx: b3.x });
    ok(a3.hasBody === true && a3.kind === 'female' && !b3.hasBody && b3.kind === null, 'B4c 结束后 A 保留 female 素体、B 始终无外部素体', { a: a3, b: b3 });

    // 真实预设：snowPlatform35（A 身份行 body=female）播放至 4.2s 首段 walk
    const appliedPreset = await ev(`(()=>{const p=window._cutPlayer; p.stop(); const r=p.applyMacroTextPreservingScheduling(${JSON.stringify(preset.macro)},{}); window._refreshAll&&window._refreshAll(); return {ok:r&&r.ok,errs:(r&&r.errors||[]).slice(0,3),tracks:p.tracks.map(t=>({id:t.id,body:t.body}))};})()`, 90000);
    ok(appliedPreset && appliedPreset.ok === true && appliedPreset.tracks.find(t => t.id === 'A')?.body === 'female',
      'R1 真实预设 snowPlatform35 应用成功：A 轨道 body=female', appliedPreset);
    await ev(`window._cutPlayer.play()`); await sleep(4200);
    const sp = await snap();
    const ap = sp.chars.find(c => c.id === 'A') || {}, bp = sp.chars.find(c => c.id === 'B') || {};
    ok(ap.gait === 'female' && /^(walking|running)_female$/.test(ap.base || ''),
      'R2 snowPlatform35 播放至 4.2s：A 首段 walk 进入女性步态（walking_female/running_female）', ap);
    ok(!(bp.base || '').endsWith('_female') && bp.gait === 'male', 'R3 snowPlatform35 同刻 B（auto）仍为男步态', bp);
    await ev(`window._cutPlayer.stop()`);
  } catch (e) {
    fail++; failures.push('EXCEPTION: ' + (e && e.message || e)); console.log('✗ EXCEPTION: ' + (e && e.stack || e));
  }
  ok(exs.length === 0, 'E 全程零 JS 异常', exs.slice(0, 4));
  clearTimeout(dog);
  console.log(`\n合计 ${pass + fail}：通过 ${pass} / 失败 ${fail}`);
  if (fail) console.log('失败项：\n - ' + failures.join('\n - '));
  try { edge.kill(); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();