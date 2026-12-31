/**
 * P247-surfaces — 第247轮 B8「显示打通」判据（5-3 / 6-1 / 7-2）
 *
 * 只测 DOM 可见结果，不测「函数有没有被调用」——可见性只能从渲染结果读。
 * 本文件先在 B8 改前的 html 上跑过一次（红：四行同形、无层号、无标黄），
 * 改后必须绿；随后 P247-surfaces-mutate.cjs 逐条回退实现，要求全部杀死。
 *
 *   A  侧栏镜头列表：四个副本行必须肉眼可区分（F1..F4 前缀）
 *   B  侧栏失效标黄：out_of_range 时该行左缘出现黄条（判定走 evaluateCopyValidity 单源）
 *   C  侧栏删除语义：✕ 删副本只减副本，源动作必须还在（走 removeCopy）
 *   D  镜头链：四个副本块同样带层号
 *   E  镜头链失效标黄
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9443;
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
  // ══════════ S · 小地图口径（canvas 绘制，DOM 读不出，只能用源码钉住）══════════
  // 小地图是 canvas：像素差分在 headless 下不稳定，且「有没有画」无法归因到具体判据。
  // 因此这一段的断言目标不是"画得对不对"，而是"数据口径与判定同源"——
  // 口径不同源时，用户会看到「判定放行但没圈」或反过来，这是无法归因的坏状态。
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok(/const ids = String\(\(\(cam\.group != null && cam\.group !== ''\) \? cam\.group : \(cam\.subjects != null \? cam\.subjects : ''\)\)\)/.test(htmlSrc),
    'S1 【2-2】小地图成员解析回落 subjects（原只读 cam.group ⇒ D-9：能判定能播、零可视化）', '');
  ok(/const rPx = Math\.max\(10, player\.convergeRadius\(cam\) \* cellPx\)/.test(htmlSrc),
    'S2 【2-3】小地图画圈半径调 convergeRadius 单源（缺省 8；原内联 ?: 8 ⇒ 与标签各写一份）', '');
  // 【FA-03】标签与画圈同调 —— 第 101 轮 S3 演进：标签「汇流·半径N格」整段删除
  //   （洋红圈本身就是半径的图形表达，文字与圈并存是重复表达）。本断言改钉新设计：
  //   标签文字不得回流；画圈半径仍由 S2（convergeRadius 单源）钉住。
  //   【第 11 轮】原断言钉旧字面量 placeLabel('汇流·半径'...)，在标签删除后永远假红。
  ok(!/placeLabel\(\s*['"`]汇流·半径/.test(htmlSrc),
    'S2b 【FA-03】「汇流·半径」placeLabel 调用已随第101轮 S3 删除（洋红圈即半径表达，不得回流）', '');
  ok(!/\.radius != null \? \w+\.radius : [0-9]+/.test(htmlSrc) && !/\.radius !== undefined \? \w+\.radius : 8/.test(htmlSrc),
    'S2c 【FA-03】html 内联半径缺省已清零（不许再散写 ?: 6 / ?: 8）', '');

  const profile = path.join(os.tmpdir(), 'voxel-edge-b8-' + PORT);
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

  // 【FA-03】单源行为：缺省 8 / 显式 0 合法 / 显式值尊重 / null 与 undefined 同归缺省。
  //   这是「标签显示值 == 实际画圈值」的语义底座——两处都只调这一个函数（S2/S2b 钉住调用点）。
  const s3 = await ev(`(()=>{
    const f = window._cutPlayer && window._cutPlayer.convergeRadius;
    if (typeof f !== 'function') return { missing: true };
    return { def: window._cutPlayer.convergeRadius({}),
             undef: window._cutPlayer.convergeRadius(undefined),
             nul: window._cutPlayer.convergeRadius({ radius: null }),
             zero: window._cutPlayer.convergeRadius({ radius: 0 }),
             twelve: window._cutPlayer.convergeRadius({ radius: 12 }) };
  })()`);
  ok(s3 && !s3.missing && s3.def === 8 && s3.undef === 8 && s3.nul === 8 && s3.zero === 0 && s3.twelve === 12,
    'S3 【FA-03】convergeRadius 单源行为：缺省/null/undefined→8、0 合法、显式值尊重', JSON.stringify(s3));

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
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (r.ok) { p.setCameraParam(r.node.id, 'shotType', 'WIDE'); r.node.time = 1 + lane; copies.push(r.node.id); }
    }
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return { actId: act.id, copies };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4, 'A0 前置：四副本建成', JSON.stringify(setup && setup.copies));

  // ══════════ A · 侧栏列表层号 ══════════
  const a = await ev(`(()=>{
    const rows = [].slice.call(document.querySelectorAll('#camNodeList .cam-node'));
    return rows.map(r => ({ name: ((r.querySelector('.name') || {}).textContent || '').trim(),
                            border: r.style.borderLeft || '' }));
  })()`);
  ok(Array.isArray(a) && a.length === 5,
    'A1 前置：侧栏 5 行（1 汇流 + 4 副本）', JSON.stringify(a && a.length));
  const copyRows = (a || []).filter(x => /^F[1-4]/.test(x.name));
  ok(copyRows.length === 4,
    'A2 【6-1】四行副本的可见名称都以 F1..F4 开头（原先同形，只能 hover 看 title）', JSON.stringify((a || []).map(x => x.name)));
  const lanes = copyRows.map(x => x.name.match(/^F(\d)/)[1]).sort();
  ok(lanes.join(',') === '1,2,3,4',
    'A3 【6-1】层号覆盖 1..4 且不重复', JSON.stringify(lanes));

  // ══════════ B · 侧栏失效标黄 ══════════
  const b = await ev(`(()=>{
    const p = window._cutPlayer;
    const g = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    const before = [].slice.call(document.querySelectorAll('#camNodeList .cam-node')).filter(r => r.style.borderLeft).length;
    g.radius = 1;                       // 制造 out_of_range（副本仍在）
    window._refreshAll();
    const rows = [].slice.call(document.querySelectorAll('#camNodeList .cam-node'));
    const bordered = rows.filter(r => /f59e0b|245, 158, 11/i.test(r.style.borderLeft));
    const reason = p.evaluateCopyValidity(p.cameraTrack.nodes.find(n => n.copyOf)).reason;
    g.radius = 12;
    window._refreshAll();
    const after = [].slice.call(document.querySelectorAll('#camNodeList .cam-node')).filter(r => r.style.borderLeft).length;
    return { before, reason, bordered: bordered.length, after };
  })()`);
  ok(b && b.before === 0, 'B1 前置：有效时无黄条', JSON.stringify(b && b.before));
  ok(b && b.reason === 'out_of_range', 'B2 前置：确为 out_of_range', JSON.stringify(b && b.reason));
  ok(b && b.bordered === 4,
    'B3 【7-2】范围失效时四行副本全部标黄（不靠 hover、不需点开）', JSON.stringify(b && b.bordered));
  ok(b && b.after === 0,
    'B4 【7-2】恢复范围后黄条消失（标黄是现算，不是一次性着色）', JSON.stringify(b && b.after));

  // ══════════ C · 侧栏删除语义 ══════════
  const c = await ev(`(()=>{
    const p = window._cutPlayer;
    const before = p.cameraTrack.nodes.filter(n => n.copyOf).length;
    const row = [].slice.call(document.querySelectorAll('#camNodeList .cam-node')).filter(r => /^F[1-4]/.test(((r.querySelector('.name')||{}).textContent||'').trim()))[0];
    if (!row) return { err: 'no copy row' };
    row.querySelector('.del').click();
    return { before, after: p.cameraTrack.nodes.filter(n => n.copyOf).length,
             srcAlive: !!p.findNode(${JSON.stringify(setup && setup.actId)}) };
  })()`);
  ok(c && !c.err && c.before === 4, 'C1 前置：删除前 4 条副本', JSON.stringify(c));
  ok(c && c.after === 3,
    'C2 【6-1】点副本 ✕ 只删该副本（走 removeCopy）', JSON.stringify(c && c.after));
  ok(c && c.srcAlive === true,
    'C3 【6-1】删副本不动来源动作（这正是「删入口选错」会误删的证据）', JSON.stringify(c && c.srcAlive));

  // ══════════ D · 镜头链层号 ══════════
  const d = await ev(`(()=>{
    const blocks = [].slice.call(document.querySelectorAll('.chain-block.cat-camera'));
    return blocks.map(x => ({ txt: (x.textContent || '').trim().slice(0, 40), border: x.style.borderLeft || '' }));
  })()`);
  // 上面已删掉一条副本 → 剩 3 条副本 + 1 汇流
  const dCopy = (d || []).filter(x => /F[1-4]·副本/.test(x.txt));
  ok(Array.isArray(d) && d.length === 4,
    'D1 前置：镜头链 4 块（1 汇流 + 3 剩余副本）', JSON.stringify(d && d.length));
  ok(dCopy.length === 3,
    'D2 【5-3】镜头链副本块显示「F{n}·副本」（与侧栏同口径）', JSON.stringify((d || []).map(x => x.txt)));

  // ══════════ E · 镜头链失效标黄 ══════════
  const e = await ev(`(()=>{
    const p = window._cutPlayer;
    const g = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    g.radius = 1;
    window._refreshAll();
    const blocks = [].slice.call(document.querySelectorAll('.chain-block.cat-camera'));
    const bordered = blocks.filter(b => /f59e0b|245, 158, 11/i.test(b.style.borderLeft)).length;
    g.radius = 12;
    window._refreshAll();
    return { bordered };
  })()`);
  ok(e && e.bordered === 3,
    'E1 【7-2】镜头链失效副本同样标黄（两面同源，不是只修一处）', JSON.stringify(e && e.bordered));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
