/**
 * P248-support — B10「support 逐帧采样」判据（第248轮）
 *
 * 背景：support=handheld 走 CameraController 的 shake 通道。该通道是**逐帧型**状态，
 * 单点 seek 采样对它无效（seek 只重放事件、不跑 update 循环）。所以本判据只能**真播放 + 逐帧采样**，
 * 采样窗用时间线时间切，不用「第几次调用」切（帧率会抖）。
 *
 * 修前实测（P248-support-probe.out / P248-delta.out）：
 *   ① 静态机位 + handheld：位移 sd=0.617、x 从 -0.48 漂到 1.79 —— 幅度 0.18，漂了 6 倍
 *      （P248-delta 逐帧 dPos 与 shake 公式**逐位相等** ⇒ 位移全部来自 _applyShake 的累加不撤销）
 *   ② handheld 之后的普通 cut：shake 仍=0.18，sd=0.659 ⇒ 抖动跨镜永久续传
 *   ③ 复播同一时间线 t≈2.0：_shakeTime 相差 6.73s、机位相差 2.79 ⇒ 同一条时间线不可复现
 *
 * 段位：
 *   T · 静态守卫（四处改动缺一不可；T6 是负控制，防「删抖动冒充不漂」）
 *   R · 运行时逐帧断言（R1 幅度包络 / R2 基准不动 / R3 跨镜不续传 / R4 显式收抖 /
 *                        R5 相位锚定镜次 / R6 轨迹不被污染）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9451;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-p248-' + PORT);
  const edge = EDGE_PROC = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1500,1000', URL], { stdio: 'ignore' });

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
  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 420000);

  mark('runtime-enable');
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);

  ok(exs.length === 0, 'Z0 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════════════════════════════════════════════════════════════
  // T · 静态守卫
  // ══════════════════════════════════════════════════════════════════
  mark('T-start');
  const src = fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8');
  const cnt = (re) => (src.match(re) || []).length;

  // T1 每帧先撤销上一帧叠加（修 ①：累加不撤销）
  ok(cnt(/if \(this\._shakeApplied\) \{ this\.camera\.position\.sub\(this\._shakeApplied\); this\._shakeApplied = null; \}/g) === 1,
    'T1 【D1】_applyShake 每帧先撤销上一帧叠加（唯一一处，且是「减回去」不是「置零」）',
    String(cnt(/if \(this\._shakeApplied\) \{ this\.camera\.position\.sub\(this\._shakeApplied\); this\._shakeApplied = null; \}/g)));
  // T2 记录本帧叠加量
  ok(cnt(/\(this\._shakeApplied \|\| \(this\._shakeApplied = new THREE\.Vector3\(\)\)\)\.set\(offset\.x, offset\.y, offset\.z\)/g) === 1,
    'T2 【D1】_applyShake 记录本帧叠加量（否则下一帧无从撤销）', '');
  // T3 setShake：相位归零 + 幅度归零即时撤销
  //    ★ 不能用 /_shakeTime = 0;/ —— 构造函数（:190）也有同名赋值，会把删掉的一行蒙混过关
  //      （第一版就是这样，变异 M3 报 KILLED-WRONG-ASSERT 才暴露）。锚点必须落在 setShake 体内相邻两行。
  ok(/this\._shakeFrequency = frequency;\r?\n\s*this\._shakeTime = 0;/.test(src)
    && /if \(!\(amplitude > 0\) && this\._shakeApplied\)/.test(src),
    'T3 【D2/D3】setShake 重置相位并在幅度归零时立即撤销已叠加偏移', '');
  // T4 每个 camera_* 事件先收抖（跨镜不续传的唯一收口点）
  ok(cnt(/if \(action\.type && action\.type\.startsWith\('camera_'\) && cameraCtrl\) cameraCtrl\.setShake\(0\);/g) === 1,
    'T4 【D2】_executeAction 对每个 camera_* 事件先 setShake(0)（唯一收口点）',
    String(cnt(/if \(action\.type && action\.type\.startsWith\('camera_'\) && cameraCtrl\) cameraCtrl\.setShake\(0\);/g)));
  // T5 stop() 收抖（play/seek 都经 stop ⇒ 跨会话清零）
  ok(/this\.activeAction = null; this\.setShake\(0\);\s*\/\/ 【第248轮】/.test(src),
    'T5 【D2】stop() 收抖（play()/seek() 都调 stop ⇒ 跨会话不残留）', '');
  // T6 负控制：抖动仍真实叠加（防「把 shake 删掉」冒充修好）
  ok(cnt(/this\.camera\.position\.x \+= offset\.x; this\.camera\.position\.y \+= offset\.y; this\.camera\.position\.z \+= offset\.z;/g) === 1
    && /_applySupport\(supportId/.test(src) && /BASE_AMP = 0\.08/.test(src)
    && /cameraCtrl\.setShake\(\s*[_a-zA-Z$]/.test(src),
    'T6 【负控制】handheld 仍真实叠加抖动（参数来自常量+距离缩放，非调用点字面量；不是用「删抖动」换「不漂」）', '');
  // T7 行尾与行数不漂（cinematic.js 是 CRLF，G6 三处锚点在 1687/1728/1729）
  const raw = fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'));
  const crlf = (raw.toString('binary').match(/\r\n/g) || []).length;
  const lfAll = (raw.toString('binary').match(/\n/g) || []).length;
  ok(crlf === lfAll,
    'T7 cinematic.js 全 CRLF（无裸 LF 混入）', crlf + '/' + lfAll);
  // 【P260 判据补足】原断言 `行数 === 2380` 是「把某一次的文件长度当成永久不变量」——第274/275轮
  //   cinematic.js 因新增表 E 消费与 movement 上下文增至 2444 行，断言反红，而 G6 三处锚点**一处未漂**。
  //   它括号里写的真意图是「1687/1728/1729 三处 G6 锚点不漂」，但从未验证那三行内容。改为直接验内容：
  //   行数增减不算漂（只要锚点内容仍匹配）；锚点指向别的代码才红。
  const cl = raw.toString('utf8').split(/\r?\n/);
  ok(/characterMgr\.kick\(action\.id, action\.duration \?\? 0\.8\);/.test(cl[1686] || '') &&
     /case 'character_remove': \{/.test(cl[1727] || '') &&
     /characterMgr\.remove\(action\.id\);/.test(cl[1728] || ''),
    'T8 cinematic.js 三处 G6 锚点（1687/1728/1729）行内容仍匹配（行数变化不算漂，锚点漂才红）',
    JSON.stringify({ lines: cl.length - 1, a: (cl[1686] || '').trim().slice(0, 44), b: (cl[1727] || '').trim().slice(0, 30), c: (cl[1728] || '').trim().slice(0, 36) }));

  // ══════════════════════════════════════════════════════════════════
  // 页内采样器
  // ══════════════════════════════════════════════════════════════════
  await ev(`window.__collect = (frames) => new Promise(res => {
    const p = window._cutPlayer, c = p.camera, cc = p.cameraCtrl;
    const s = []; let n = 0;
    const fin = () => res(s);
    const to = setTimeout(fin, 25000);
    const tick = () => {
      s.push({ t: +p.timeline.currentTime.toFixed(4), x: c.position.x, y: c.position.y, z: c.position.z,
               sh: cc.shake, st: +cc._shakeTime.toFixed(5) });
      if (++n < frames) requestAnimationFrame(tick); else { clearTimeout(to); fin(); }
    };
    requestAnimationFrame(tick);
  }); true`);

  const build = async (shots) => ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [0, 15, 0]);
    p.addNode('A', { type:'wave', duration:9, label:'wave' }, 0.5);
    ${shots.map(s => `p.addCameraNode(${JSON.stringify(s.node)}, ${s.time});`).join('\n    ')}
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return { total: p.getTotalDuration(), nodes: p.cameraTrack.nodes.map(n=>({id:n.id,type:n.type,time:n.time,support:n.support||null})) };
  })()`);

  const runPlay = async (shots, frames) => {
    const b = await build(shots);
    await ev(`window._cutPlayer.play(); true`);
    const s = await ev(`window.__collect(${frames || 330})`);
    return { build: b, samples: s || [] };
  };
  const win = (s, a, b) => s.filter(o => o.t >= a && o.t <= b);
  const axis = (arr, k) => {
    if (!arr.length) return null;
    const v = arr.map(o => o[k]);
    const mean = v.reduce((x, y) => x + y, 0) / v.length;
    const sd = Math.sqrt(v.reduce((x, y) => x + (y - mean) * (y - mean), 0) / v.length);
    return { mean, sd, min: Math.min(...v), max: Math.max(...v), span: Math.max(...v) - Math.min(...v) };
  };
  const allAxis = (arr) => ({ x: axis(arr, 'x'), y: axis(arr, 'y'), z: axis(arr, 'z') });
  const near = (s, t, tol) => {
    let best = null, bd = 1e9;
    for (const o of s) { const d = Math.abs(o.t - t); if (d < bd) { bd = d; best = o; } }
    return (best && bd <= (tol || 0.03)) ? best : null;
  };

  // ══════════════════════════════════════════════════════════════════
  // R2 基准：同一机位 support=null（对照组）
  // ══════════════════════════════════════════════════════════════════
  mark('R0-base');
  const baseRun = await runPlay([{ node: { type: 'cut', shotType: 'WIDE', duration: 3 }, time: 0.5 }]);
  const baseW = win(baseRun.samples, 0.8, 3.2);
  const baseAx = allAxis(baseW);
  ok(baseW.length > 40 && baseAx.x && baseAx.x.span === 0 && baseAx.y.span === 0 && baseAx.z.span === 0,
    'R0 对照组（support 缺省）逐帧位置恒定（否则「基准」不可用）',
    JSON.stringify({ n: baseW.length, span: baseAx.x && [baseAx.x.span, baseAx.y.span, baseAx.z.span] }));
  const basePos = baseW.length ? { x: baseAx.x.mean, y: baseAx.y.mean, z: baseAx.z.mean } : null;

  // ══════════════════════════════════════════════════════════════════
  // R1/R2 手持静态镜：有抖动、包络 ≤0.36、基准不被拖走
  // ══════════════════════════════════════════════════════════════════
  mark('R1-handheld-static');
  const hRun = await runPlay([
    { node: { type: 'cut', shotType: 'WIDE', support: 'handheld', duration: 3 }, time: 0.5 },
    { node: { type: 'cut', shotType: 'CLOSE_UP', duration: 2 }, time: 3.6 },
  ]);
  const hW = win(hRun.samples, 0.8, 3.2);
  const hAx = allAxis(hW);
  ok(hW.length > 40 && hAx.x.sd > 0.01,
    'R1 【D1】手持镜逐帧确有抖动（sd>0.01；不是「为了不漂把抖动关了」）',
    JSON.stringify({ n: hW.length, sd: hAx.x.sd }));
  // 包络：Wave7 起幅度按景别距离缩放，本镜 WIDE(d=12) ⇒ 0.08×12/5=0.192/轴 ⇒ x 全距上限 0.384；余量 0.40
  ok(hAx.x.span <= 0.40 && hAx.y.span <= 0.40 && hAx.z.span <= 0.40,
    'R2 【D1】抖动包络 ≤0.40（修前 x 全距 2.27，漂了 6 倍；抖动必须是叠加不是积分）',
    JSON.stringify({ span: [hAx.x.span, hAx.y.span, hAx.z.span] }));
  // 基准不被拖走：均值必须贴住对照组机位（修前 mean x=0.749 vs base 0）
  ok(basePos && Math.abs(hAx.x.mean - basePos.x) <= 0.06
    && Math.abs(hAx.y.mean - basePos.y) <= 0.06 && Math.abs(hAx.z.mean - basePos.z) <= 0.06,
    'R3 【D1】抖动不改变基准机位（均值贴住 support=null 的同一机位，差 ≤0.06）',
    JSON.stringify({ base: basePos, mean: { x: hAx.x.mean, y: hAx.y.mean, z: hAx.z.mean } }));

  // ══════════════════════════════════════════════════════════════════
  // R4 跨镜不续传：handheld 之后的普通 cut
  // ══════════════════════════════════════════════════════════════════
  mark('R4-after-plain');
  const aW = win(hRun.samples, 3.8, 5.2);
  const aAx = allAxis(aW);
  ok(aW.length > 30 && aW.every(o => o.sh === 0),
    'R4 【D2】handheld 之后的普通 cut：shake 归零（修前恒 0.18，跨镜永久续传）',
    JSON.stringify({ n: aW.length, sh: [...new Set(aW.map(o => o.sh))] }));
  ok(aW.length > 30 && aAx.x.span === 0 && aAx.y.span === 0 && aAx.z.span === 0,
    'R5 【D2】后续普通 cut 逐帧位置恒定（修前 sd=0.659）',
    JSON.stringify({ span: [aAx.x.span, aAx.y.span, aAx.z.span] }));

  // ══════════════════════════════════════════════════════════════════
  // R6 复播相位锚定镜次起点：t − _shakeTime ≈ 事件时刻(0.5)
  // ══════════════════════════════════════════════════════════════════
  mark('R5-replay');
  const h2 = await runPlay([
    { node: { type: 'cut', shotType: 'WIDE', support: 'handheld', duration: 3 }, time: 0.5 },
    { node: { type: 'cut', shotType: 'CLOSE_UP', duration: 2 }, time: 3.6 },
  ]);
  const p1 = near(win(hRun.samples, 1.5, 2.5), 2.0, 0.05);
  const p2 = near(win(h2.samples, 1.5, 2.5), 2.0, 0.05);
  // 相位锚定：t − st 必须 ≈ 0.5（事件时刻），两次都成立 ⇒ 与「会话历史」无关
  const anch = (o) => o ? Math.abs((o.t - o.st) - 0.5) : 9;
  ok(p1 && p2 && anch(p1) < 0.08 && anch(p2) < 0.08,
    'R6 【D3】抖动相位锚定镜次起点（t−_shakeTime≈0.5，两次复播都成立；修前第二次 −6.23）',
    JSON.stringify({ p1: p1 && { t: p1.t, st: p1.st, d: +(p1.t - p1.st).toFixed(3) }, p2: p2 && { t: p2.t, st: p2.st, d: +(p2.t - p2.st).toFixed(3) } }));
  const dPos = (p1 && p2) ? Math.hypot(p1.x - p2.x, p1.y - p2.y, p1.z - p2.z) : 99;
  const dT = (p1 && p2) ? Math.abs(p1.t - p2.t) : 99;
  // 位置差只允许来自采样时刻差（≤0.02s × 抖动速度 ~7/s ⇒ 0.15），不允许来自相位错位（修前 2.79）
  ok(dPos < 0.30 && dT < 0.03,
    'R7 【D3】复播同一时刻机位一致（差 <0.30 且采样时刻差 <0.03；修前差 2.79）',
    JSON.stringify({ dPos: +dPos.toFixed(4), dT: +dT.toFixed(4) }));

  // ══════════════════════════════════════════════════════════════════
  // R8 显式收抖：locked_off
  // ══════════════════════════════════════════════════════════════════
  mark('R7-locked');
  const lRun = await runPlay([
    { node: { type: 'cut', shotType: 'WIDE', support: 'handheld', duration: 3 }, time: 0.5 },
    { node: { type: 'cut', shotType: 'CLOSE_UP', support: 'locked_off', duration: 2 }, time: 3.6 },
  ]);
  const lW = win(lRun.samples, 3.8, 5.2);
  const lAx = allAxis(lW);
  ok(lW.length > 30 && lW.every(o => o.sh === 0) && lAx.x.span === 0,
    'R8 【D2】locked_off 显式收抖：shake=0 且位置恒定',
    JSON.stringify({ n: lW.length, sh: [...new Set(lW.map(o => o.sh))], span: lAx.x.span }));

  // ══════════════════════════════════════════════════════════════════
  // R9 轨迹不被污染：同一 rig 镜头 handheld vs none，逐时刻差 ≤0.40
  // ══════════════════════════════════════════════════════════════════
  mark('R8-rig');
  const rigNone = await runPlay([{ node: { type: 'rig', rig: 'dolly_in', subject: 'A', duration: 3 }, time: 0.5 }]);
  const rigHh = await runPlay([{ node: { type: 'rig', rig: 'dolly_in', subject: 'A', support: 'handheld', duration: 3 }, time: 0.5 }]);
  let maxD = 0, cmpN = 0;
  for (const t of [1.0, 1.4, 1.8, 2.2, 2.6, 3.0]) {
    const a = near(rigNone.samples, t, 0.03); const b = near(rigHh.samples, t, 0.03);
    if (a && b) { cmpN++; maxD = Math.max(maxD, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)); }
  }
  ok(cmpN >= 5 && maxD <= 0.40,
    'R9 【D1】rig 轨迹不被抖动污染（同镜头 handheld vs none 逐时刻差 ≤0.40；抖动只准叠加，不准改变轨迹起点）',
    JSON.stringify({ cmpN, maxD: +maxD.toFixed(4) }));

  // ══════════════════════════════════════════════════════════════════
  // R10 起播无残留：上一轮以 handheld 结束（shake>0），新一轮 play 后
  //     在第一个 camera_* 事件（t=0.5）之前必须已是 0
  //     —— 这条是 T5（stop 收抖）唯一的可判别证据；没有它 T5 只是「看起来该有」的防御代码
  // ══════════════════════════════════════════════════════════════════
  mark('R9-playhead');
  const carry = await ev(`(()=>{ const c=window._cutPlayer.cameraCtrl; return { sh:c.shake, st:c._shakeTime, hasApplied: !!c._shakeApplied }; })()`);
  ok(carry && carry.sh > 0, 'R10-pre 前置：上一轮结束时 shake 仍 >0（否则本条无判别力）', JSON.stringify(carry));
  const preRun = await runPlay([{ node: { type: 'cut', shotType: 'WIDE', duration: 3 }, time: 0.5 }], 60);
  const preW = (preRun.samples || []).filter(o => o.t < 0.45);
  ok(preW.length > 5 && preW.every(o => o.sh === 0),
    'R10 【D2】起播到第一个镜头事件之前不得带上一轮的手持抖动（stop() 收抖的可判别证据）',
    JSON.stringify({ n: preW.length, sh: [...new Set(preW.map(o => o.sh))] }));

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
