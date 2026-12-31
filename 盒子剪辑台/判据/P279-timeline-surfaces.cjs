/**
 * P279 · 时间轴两面补齐（第280轮）
 *
 * 修的是什么：两个能力此前「只活在探针/数据层」，界面上不存在。
 *   A 段 · 播放头不标当前层：player.getActiveCamIdentity()（js/cut-player.js:2347）注释自称
 *        「界面读现在第几层、源自谁的唯一入口」，但 cut-player.html 全库零消费 ⇒ 只有 P247-revoke
 *        这类探针能验证它，用户播放时完全看不出这一刀来自哪个副本。
 *   B 段 · 时间轴不表达失效：侧栏黄条 / 镜头链黄边 / 小地图琥珀点 / 汇流图琥珀描边四面都会表达，
 *        唯独时间轴不说 —— 同一对象在 5 个面里 4 个会说、1 个沉默。
 *
 * 断言口径（刻意分开，不混用）：
 *   A 段是**行为断言**：seek 到副本时刻看 DOM 是否高亮对应轨头，seek 到无副本时刻看是否清空。
 *   B 段是**行为断言**：删源后看时间轴节点是否带失效标记、title 是否说出原因（文案走单源）。
 *   两段都不数源码文本 —— 「有 class 名」不等于「用户看得见」，必须真的选中/播放。
 */
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9461;
const URL = 'http://localhost:5010/cut-player.html';

let pass = 0, fail = 0; const failures = [];
function ok(c, name, extra) { if (c) { pass++; console.log('PASS  ' + name); } else { fail++; failures.push(name + '  →  ' + (extra === undefined ? '' : extra)); console.log('FAIL  ' + name + '  →  ' + extra); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJson = (p) => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { res(null); } }); });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-p279-profile-' + PORT);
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
  ok(exs.length === 0, 'Z1 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════ 前置：两轨 + 一动作 + F1/F2 两副本（不同时刻，便于分辨层号）══════════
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
    const c1 = p.createCopy(act.id, 1);
    const c2 = p.createCopy(act.id, 2);
    if (c1.ok) c1.node.time = 2.0;
    if (c2.ok) c2.node.time = 3.5;
    window._refreshAll();
    return { act: act.id, f1: c1.ok ? c1.node.id : null, f2: c2.ok ? c2.node.id : null,
             lanes: p.cameraTrack.nodes.map(n => ({ id:n.id, lane:n.lane, time:n.time })) };
  })()`);
  ok(setup && setup.f1 && setup.f2, 'P0 前置：两副本建成（F1@2.0 / F2@3.5）', JSON.stringify(setup));

  // ══════════ A · 播放头标当前层 ══════════
  const seekTo = async (t) => {
    await ev(`(()=>{ const p = window._cutPlayer; p.seek(${t}); window._renderPlayhead(${t}); return true; })()`);
    await sleep(220);
    return await ev(`(()=>{
      const rows = [].slice.call(document.querySelectorAll('#tlTracks .tl-cam-track'));
      return { active: rows.filter(r => r.classList.contains('active-lane')).map(r => r.dataset.lane),
               total: rows.length, ident: window._cutPlayer.getActiveCamIdentity ? window._cutPlayer.getActiveCamIdentity() : 'no-api' };
    })()`);
  };

  const atF1 = await seekTo(2.0);
  ok(atF1 && atF1.ident && atF1.ident.lane === 1,
    'A1 【身份同源】seek 到 F1 时刻，getActiveCamIdentity().lane === 1（执行层真写入了身份）', JSON.stringify(atF1));
  ok(atF1 && Array.isArray(atF1.active) && atF1.active.length === 1 && atF1.active[0] === '1',
    'A2 【界面消费】此时**恰好一个**轨头带 active-lane，且是 lane=1 那条 —— API 有真消费者，不是只存在于探针',
    JSON.stringify(atF1));

  const atF2 = await seekTo(3.5);
  ok(atF2 && atF2.ident && atF2.ident.lane === 2,
    'A3 seek 到 F2 时刻身份切到 lane 2', JSON.stringify(atF2));
  ok(atF2 && Array.isArray(atF2.active) && atF2.active.length === 1 && atF2.active[0] === '2',
    'A4 高亮唯一且跟随切换（不是只高亮第一条 / 不是累加残留）', JSON.stringify(atF2));

  // 非副本时刻：找一段没有任何 camera_cut 落在其之前的时间。t=0.5 在 group(1.0) 之前
  const atNone = await seekTo(0.5);
  ok(atNone && atNone.ident === null,
    'A5 非副本时刻 identity 为 null（B7 的「显式清 null」在 seek 下成立）', JSON.stringify(atNone));
  ok(atNone && Array.isArray(atNone.active) && atNone.active.length === 0,
    'A6 identity 为 null 时**所有**轨头都不高亮 —— 界面能清空，不残留上一刀的层号', JSON.stringify(atNone));

  // ══════════ B · 时间轴表达失效 ══════════
  const beforeDel = await ev(`(()=>{
    const els = [].slice.call(document.querySelectorAll('#tlTracks .tl-node.cat-camera'));
    return els.map(e => ({ id: e.dataset.nodeId, invalid: e.classList.contains('tl-invalid'), title: e.title }));
  })()`);
  ok(Array.isArray(beforeDel) && beforeDel.length > 0 && beforeDel.every(x => !x.invalid),
    'B1 前提：有效副本在时间轴上**不带**失效标记（否则下面的断言不可信）', JSON.stringify(beforeDel));

  // 注入两个孤儿副本（copyOf 指向不存在的动作）。
  // ★ 不能用「删来源」来造 orphan：B6·X-4 已把删源改成级联删副本（_removeCopiesOf），
  //   删完副本根本不存在，时间轴上只剩汇流组 —— P279 首版就是这么写的，B2 假红。
  //   与真实入口一致：D-19 的 X-2 分支（导入时 copyOf 指向不存在 id）保留节点并标失效，这里走同一形态。
  await ev(`(()=>{ const p = window._cutPlayer;
    p.cameraTrack.nodes.push(
      { id:'orph1', type:'cut', shotType:'CLOSE_UP', time:5.0, lane:1, duration:0, copyOf:'ghost-act-1' },
      { id:'orph2', type:'cut', shotType:'MEDIUM',   time:5.5, lane:2, duration:0, copyOf:'ghost-act-2' });
    window._refreshAll(); return true; })()`);
  await sleep(400);
  const afterDel = await ev(`(()=>{
    const els = [].slice.call(document.querySelectorAll('#tlTracks .tl-node.cat-camera'));
    return els.map(e => ({ id: e.dataset.nodeId, invalid: e.classList.contains('tl-invalid'), title: e.title }));
  })()`);
  const inv = (afterDel || []).filter(x => x.invalid);
  ok(Array.isArray(afterDel) && inv.length === 2,
    'B2 【失效表达】孤儿副本在时间轴上带 tl-invalid（此前 5 面里唯独时间轴不表达）', JSON.stringify(afterDel));
  ok(inv.length > 0 && inv.every(x => /失效|来源动作已删除/.test(x.title)),
    'B3 title 说出**为什么**失效（不只是变个颜色；原因走单源 copyInvalidText）', JSON.stringify(inv.map(x => x.title)));

  // 汇流组节点仍在，应仍未失效（对照组：不是「全变红」蒙对的）
  const groupStill = (afterDel || []).filter(x => !x.invalid);
  ok(groupStill.length >= 1,
    'B4 对照组：非副本节点（汇流组）不受影响，仍是有效态 —— 证明 B2 不是「一律标红」',
    JSON.stringify(afterDel));

  ok(exs.length === 0, 'B5 全程无未捕获异常', JSON.stringify(exs.slice(0, 3)));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 3) }, null, 2));
  edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.log('FATAL ' + (e && e.stack || e)); process.exit(2); });
