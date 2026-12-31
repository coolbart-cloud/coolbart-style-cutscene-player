/**
 * P242B5-contract — 写入端契约回归（第246轮 B5-D3 改动后的直接验证）
 *
 * 为什么要这个文件：既有 F04-probe / F04-verify-main 都依赖 sixway-lib.boot，本机 boot() 在
 * spawn 前就卡死（B4-E1；本轮实测 25 分钟零输出）。判据跑不起来 ≠ 问题不存在，故用自带 CDP
 * 复刻与本次 js 改动**直接相关**的三类断言，不比全量 133 条，但覆盖改动面：
 *   A 表 A 拒绝字段全部被拒且字段不变——从 REJECTED_KEYS 常量派生全集（第7轮：原只抽 5/10）
 *   B 白名单外 key 仍被拒（含 __proto__/constructor/prototype 原型污染）
 *   C 白名单键全集覆盖（第7轮：原只抽 6/48）——活键写入 + 死键拒绝 + 六枚举键归一化
 *   D 非法值被拒且零副作用 + 有 warn（拒绝必须可诊断，不能静默）
 *   E null/''/undefined 走 delete（清空语义未被校验破坏）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const ASSET_V = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const PORT = 9435;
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
  // ── 从 cam-param-guard.js 派生全集常量（ESM 动态导入，同 F04-guard-test 模式）──
  const GUARD_URL = 'file:///' + path.join(ROOT, 'js', 'cam-param-guard.js').replace(/\\/g, '/') + '?v=' + ASSET_V;
  const G = await import(GUARD_URL);
  const REJECT_KEYS = Object.keys(G.REJECTED_KEYS);
  const WL_KEYS = G.CAM_NODE_FIELD_WHITELIST;
  const ENUM_KEYS = ['shotType', 'lens', 'rig', 'support', 'relation', 'anchor'];
  // 在 cut 节点上按 checkCamParamForNode 预判活/死，测试期望与护栏同一事实源
  const _tn = { type: 'cut', duration: 2 };
  const _ctx = { movement: false };
  const ALIVE_ON_CUT = WL_KEYS.filter(k => G.checkCamParamForNode(k, _tn, _ctx).ok);
  const DEAD_ON_CUT = WL_KEYS.filter(k => !G.checkCamParamForNode(k, _tn, _ctx).ok);

  const profile = path.join(os.tmpdir(), 'voxel-edge-b5c-' + PORT);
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
  ok(ready === true, 'A0 页面就绪', String(ready));
  if (ready !== true) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2)); edge.kill(); process.exit(1); }

  // 捕获 console.warn（拒绝必须留诊断，不许静默）
  await ev(`(()=>{ window.__warns = []; const ow = console.warn; console.warn = function(){ window.__warns.push([].slice.call(arguments).join(' ')); return ow.apply(console, arguments); }; return 1; })()`);

  // ═══ A：拒绝表全集（第7轮：从 REJECTED_KEYS 派生，不再只抽 5/10）═══
  const a = await ev(`(()=>{
    const p = window._cutPlayer;
    const t = p.addTrack('hero', [0,0,0]);
    const n = p.addNode(t.id, { type:'cut', duration:2 }, 0);
    p.setCameraParam(n.id, 'shotType', 'MEDIUM');
    const cases = ${JSON.stringify(REJECT_KEYS.map(k => [k, 'XXX']))};
    const res = cases.map(([k,v]) => {
      const before = JSON.stringify(p.findNode(n.id)[k] === undefined ? null : p.findNode(n.id)[k]);
      const r = p.setCameraParam(n.id, k, v);
      const after = JSON.stringify(p.findNode(n.id)[k] === undefined ? null : p.findNode(n.id)[k]);
      return { k, rejected: r === null, unchanged: before === after };
    });
    return { nid: n.id, res };
  })()`);
  ok(a && a.res.length === REJECT_KEYS.length, `A0 拒绝表全集覆盖（${REJECT_KEYS.length} 键）`, JSON.stringify(a && a.res.length));
  ok(a && a.res.every(x => x.rejected), `A1 拒绝表全集全部被拒（${REJECT_KEYS.join('/')}）`, JSON.stringify(a && a.res.filter(x => !x.rejected)));
  ok(a && a.res.every(x => x.unchanged), 'A2 被拒后字段逐字节未变（拒绝=零副作用）', JSON.stringify(a && a.res.filter(x => !x.unchanged)));

  // ═══ B：白名单外 + 原型污染 ═══
  const b = await ev(`(()=>{
    const p = window._cutPlayer; const nid = ${JSON.stringify(a && a.nid)};
    const protoBefore = Object.getPrototypeOf(p.findNode(nid));
    const keys = ['distanc','xxx','','__proto__','constructor','prototype'];
    const res = keys.map(k => ({ k, rejected: p.setCameraParam(nid, k, 'zzz') === null || p.setCameraParam(nid, k, 1) === null }));
    const protoAfter = Object.getPrototypeOf(p.findNode(nid));
    return { res, protoSame: protoBefore === protoAfter };
  })()`);
  ok(b && b.res.every(x => x.rejected), 'B1 白名单外 key 全部被拒（含空串）', JSON.stringify(b && b.res.filter(x => !x.rejected)));
  ok(b && b.protoSame === true, 'B2 原型未被污染（__proto__/constructor/prototype 均无效）', JSON.stringify(b && b.protoSame));

  // ═══ C：白名单全集覆盖（第7轮：从 6/48 抽样改为全 48 派生）═══
  // C1/C2 六枚举键归一化（保留原精测）；C3 活键全量写入；C4 死键全量拒绝
  const c = await ev(`(()=>{
    const p = window._cutPlayer; const nid = ${JSON.stringify(a && a.nid)};
    const writes = [
      ['shotType','closeup','CLOSE_UP'], ['lens','telephoto','telephoto'], ['rig','pan_left','pan_left'],
      ['support','handheld','handheld'], ['relation','follows','follows'], ['anchor','head','head'],
    ];
    const res = writes.map(([k,v,exp]) => {
      const r = p.setCameraParam(nid, k, v);
      return { k, ok: r !== null, got: p.findNode(nid)[k], exp };
    });
    const alias = [
      ['shotType','特写','CLOSE_UP'], ['support','手持','handheld'],
      ['relation','跟随','follows'], ['anchor','头','head'], ['lens','远摄','telephoto'],
    ].map(([k,v,exp]) => {
      const r = p.setCameraParam(nid, k, v);
      return { k, v, ok: r !== null, got: p.findNode(nid)[k], exp };
    });
    return { res, alias };
  })()`);
  ok(c && c.res.every(x => x.ok && x.got === x.exp), 'C1 六键正式键写入成功且值未被改写', JSON.stringify(c && c.res.filter(x => !(x.ok && x.got === x.exp))));
  ok(c && c.alias.every(x => x.ok && x.got === x.exp), 'C2 中文别名五键归一为正式键（B5-D3 新增覆盖面）', JSON.stringify(c && c.alias.filter(x => !(x.ok && x.got === x.exp))));

  // ── C3/C4：白名单全集 48 键（cut 节点上 36 活 + 12 死）──
  // 用全新节点避免前面测试的写入干扰；活键用值 1 写入验接受，死键验拒绝
  const cFull = await ev(`(()=>{
    const p = window._cutPlayer;
    const t2 = p.addTrack('fullcov', [0,0,0]);
    const n2 = p.addNode(t2.id, { type:'cut', duration:2 }, 0);
    const alive = ${JSON.stringify(ALIVE_ON_CUT)};
    const dead = ${JSON.stringify(DEAD_ON_CUT)};
    const aliveRes = alive.map(k => {
      const r = p.setCameraParam(n2.id, k, 1);
      return { k, ok: r !== null };
    });
    const deadRes = dead.map(k => {
      const r = p.setCameraParam(n2.id, k, 1);
      return { k, rejected: r === null };
    });
    return { aliveRes, deadRes, aliveLen: alive.length, deadLen: dead.length };
  })()`);
  ok(cFull && cFull.aliveRes.length === ALIVE_ON_CUT.length && cFull.deadRes.length === DEAD_ON_CUT.length,
    `C3a 全集覆盖数对账（活 ${ALIVE_ON_CUT.length} + 死 ${DEAD_ON_CUT.length} = ${WL_KEYS.length}）`,
    JSON.stringify(cFull && { a: cFull.aliveRes.length, d: cFull.deadRes.length }));
  ok(cFull && cFull.aliveRes.every(x => x.ok),
    `C3b cut 节点上 ${ALIVE_ON_CUT.length} 个活键全部写入成功`,
    JSON.stringify(cFull && cFull.aliveRes.filter(x => !x.ok)));
  ok(cFull && cFull.deadRes.every(x => x.rejected),
    `C4 cut 节点上 ${DEAD_ON_CUT.length} 个死键全部被拒（type-dead）`,
    JSON.stringify(cFull && cFull.deadRes.filter(x => !x.rejected)));

  // ═══ D：非法值被拒 + 有 warn ═══
  const d = await ev(`(()=>{
    const p = window._cutPlayer; const nid = ${JSON.stringify(a && a.nid)};
    window.__warns.length = 0;
    const before = JSON.stringify([p.findNode(nid).support, p.findNode(nid).relation, p.findNode(nid).anchor]);
    const r1 = p.setCameraParam(nid, 'support', 'tripod');
    const r2 = p.setCameraParam(nid, 'relation', 'front');
    const r3 = p.setCameraParam(nid, 'anchor', '不存在的锚点');
    const r4 = p.setCameraParam(nid, 'shotType', '不存在的景别');
    const after = JSON.stringify([p.findNode(nid).support, p.findNode(nid).relation, p.findNode(nid).anchor]);
    return { rejected: [r1, r2, r3, r4].every(x => x === null), unchanged: before === after,
             warns: window.__warns.length, firstWarn: window.__warns[0] || '' };
  })()`);
  ok(d && d.rejected === true, 'D1 六键非法值全部被拒', JSON.stringify(d));
  ok(d && d.unchanged === true, 'D2 被拒后三字段未变', JSON.stringify(d && d.unchanged));
  ok(d && d.warns >= 4, 'D3 每次拒绝都有 warn（可诊断，不静默）', JSON.stringify(d && d.warns));
  ok(d && d.firstWarn.indexOf('拒绝写入') >= 0, 'D4 warn 文案含「拒绝写入」（与既有口径一致）', JSON.stringify(d && (d.firstWarn || '').slice(0, 60)));

  // ═══ E：delete 语义 ═══
  const e = await ev(`(()=>{
    const p = window._cutPlayer; const nid = ${JSON.stringify(a && a.nid)};
    const has = k => Object.prototype.hasOwnProperty.call(p.findNode(nid), k);
    p.setCameraParam(nid, 'support', 'handheld');
    const s1 = p.findNode(nid).support;
    p.setCameraParam(nid, 'support', null);
    const c1 = has('support');
    p.setCameraParam(nid, 'relation', '');
    const c2 = has('relation');
    p.setCameraParam(nid, 'anchor', undefined);
    const c3 = has('anchor');
    return { s1, c1, c2, c3 };
  })()`);
  ok(e && e.s1 === 'handheld', 'E0 前置：可写入', JSON.stringify(e && e.s1));
  ok(e && e.c1 === false && e.c2 === false && e.c3 === false,
    'E1 null / 空串 / undefined 三者都走 delete（清空语义未被枚举校验破坏）', JSON.stringify(e && { c1: e.c1, c2: e.c2, c3: e.c3 }));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
