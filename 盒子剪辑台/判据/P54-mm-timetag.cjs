/**
 * P54-mm-timetag.cjs —— 第54轮新增判据：小地图「点位时间标签」
 *
 * 用户诉求：大图标/小胸像已经能分出"是谁"，但看不出"先后"——
 *   每个图标下方必须写出它在时间轴上的时间（如 `1.2s`），小胸像用时间轴自身的 10px
 *   （= .minimap-tl-seg 字号，用户能接受的最小字号），大图标 12px；
 *   大图标常被朝向盘罩住 ⇒ 标签必须落在**盘下方**，不能压盘。
 *
 * 断言（对应 工单-第54轮 §三）：
 *   T1 覆盖完整：标签数 = **当前人物**的小胸像数 + 焦点人形数（一个图标一个时间，不漏不多）
 *      【第55轮修订】原口径是"全图所有人物的图标数"。第55轮起时间标签只给当前人物画
 *      （用户："每次只显示同一个人物上面的时间"）⇒ 旧口径必然红，且红的是判据自身
 *      过期而非实现错。此处改为按人计（avatarByChar / miniBustDraws.byChar），
 *      并新增 T1c 断言"全图图标数 > 标签数"——作用域确实在收窄，不是老行为。
 *      具体"省掉了谁、省掉的数是否等于别人的图标数"由 P55-mm-timetag-scope 负责。
 *   T2 字号分档：small(10px) = 当前人物小胸像数；large(12px) = 当前人物焦点人形数
 *   T3 几何落点：小胸像 dy 恰为 10（锚点下方，胸像在上方不冲突）；大图标 dy ≥ 32（人形视觉底之下）
 *   T4 文本口径：全部形如 `\d+\.\ds`；且含 `0.0s`（出生点）；且与时间轴段条带 `dataset.time` 对齐
 *   T5 零异常
 *
 * 纪律：
 *   · 本判据无推进率断言，但**仍建议串行**（第51轮：两套 headless 并行 ⇒ 假红）。
 *   · 不加 --disable-gpu 之外的调优；dy/fs 全部从 debug 出口取真值，不读注释。
 *
 * 依赖：需要 5010 在跑。退出码 0=全绿，3=有红/无页面。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9467;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};

const getJson = p => new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null)); req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-mmtimetag-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL], { stdio: 'ignore' });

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
  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 200000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await sleep(2600);

    // ===== 场景：A 三动作（0.5/3.0/6.5）、B 两动作（1.0/3.5）、C 一动作（2.0）=====
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('hero', [2,0,2]);
      p.addNode('A', { type:'wave', duration:2, position:[16,0,2] }, 0.5);
      p.addNode('A', { type:'walk', duration:3, path:[[6,0,14],[9,0,17]] }, 3.0);
      p.addNode('A', { type:'bow',  duration:2, position:[11,0,3] }, 6.5);
      p.addTrack('villager', [12,0,12]);
      p.addNode('B', { type:'wave', duration:2, position:[6,0,10] }, 1.0);
      p.addNode('B', { type:'walk', duration:3, path:[[6,0,10],[3,0,13]] }, 3.5);
      p.addTrack('guard', [16,0,4]);
      p.addNode('C', { type:'wave', duration:2, position:[14,0,2] }, 2.0);
      window._refreshAll();
      return { tracks: p.tracks.map(t => t.id), times: p.tracks.map(t => (t.nodes||[]).map(n => n.time)) };
    })()`);
    ok(setup && setup.tracks && setup.tracks.join(',') === 'A,B,C',
      'T0 造场景成功（三轨均有内容，时间点分散）', JSON.stringify(setup && setup.tracks));

    await ev(`window._openMinimap && window._openMinimap('A'); true`);
    await sleep(700);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
    await sleep(600);

    // ===== 一帧的完整取证 =====
    const snap = await ev(`(()=>{
      const d = window._minimapDebug();
      const av = d.avatarDraws || {};
      const avTotal = Object.values(av).reduce((a,b)=>a+b,0);
      // 【第55轮】覆盖口径按「当前人物」计（原口径是全图所有人）。原因：本轮起时间标签
      //   只给当前人物画（诉求"每次只显示同一个人物的时间"）⇒ 拿全图图标数去对标签数，
      //   语义已经变了，断言本身过期（判据错，不是实现错）。按人分组的两个旁路：
      //   avatarByChar（焦点人形）与 miniBustDraws.byChar（小胸像）。
      const abc = d.avatarByChar || {};
      const bustBy = (d.miniBustDraws && d.miniBustDraws.byChar) || {};
      const cur = d.activeCharId;
      const segs = [...document.querySelectorAll('.minimap-tl-seg')].map(e => Number(e.dataset.time));
      return {
        tag: d.timeTagDraws,
        bust: d.miniBustDraws ? d.miniBustDraws.total : -1,
        av, avTotal, segs, cur,
        curAv: abc[cur] || 0, curBust: bustBy[cur] || 0, abc, bustBy,
        tracks: window._cutPlayer.tracks.map(t => ({ id: t.id, n: (t.nodes||[]).length })),
      };
    })()`);

    const tag = snap && snap.tag;
    ok(!!tag && typeof tag.total === 'number', 'T1a 时间标签计数出口存在（_minimapDebug().timeTagDraws）', JSON.stringify(tag && tag.total));

    // T1 覆盖完整（第55轮口径）：**当前人物**一个图标一个时间，不多不少
    ok(tag && tag.total === snap.curBust + snap.curAv,
      'T1b 标签数 = 当前人物(' + snap.cur + ')的小胸像 + 焦点人形（' + (tag && tag.total) + ' = ' + snap.curBust + ' + ' + snap.curAv + '）',
      JSON.stringify({ total: tag && tag.total, curBust: snap.curBust, curAv: snap.curAv, bustBy: snap.bustBy, abc: snap.abc }));
    // T1c【第55轮】全体图标数 > 标签数 = 作用域真的在收窄（不是"全图都标"的老行为）。
    //   注意方向：这条只断言"有收窄"，具体省略了谁、省略数对不对交给 P55（避免两处各写一套算法）。
    const _allIcons = snap.bust + snap.avTotal;
    ok(_allIcons > tag.total, 'T1c 标签只覆盖当前人物（全图图标 ' + _allIcons + ' > 标签 ' + (tag && tag.total) + '）', JSON.stringify({ all: _allIcons, tag: tag && tag.total }));

    // T2 字号分档（同 T1 口径：只数当前人物）
    ok(tag && tag.small === snap.curBust, 'T2a 小字档(10px) 数 = 当前人物小胸像数（' + (tag && tag.small) + '）', JSON.stringify({ small: tag && tag.small, curBust: snap.curBust }));
    ok(tag && tag.large === snap.curAv, 'T2b 大字档(12px) 数 = 当前人物焦点人形数（' + (tag && tag.large) + '）', JSON.stringify({ large: tag && tag.large, curAv: snap.curAv }));

    // T3 几何落点：小胸像 dy=10（锚点下方）；大图标 dy ≥ 32（人形视觉底之下）
    const smallAnchors = (tag && tag.anchors || []).filter(a => a.fs === 10);
    const largeAnchors = (tag && tag.anchors || []).filter(a => a.fs === 12);
    ok(smallAnchors.length > 0 && smallAnchors.every(a => a.dy === 10),
      'T3a 小胸像时间字恒在锚点下方 dy=10（胸像在上方生长，两者不抢位）', JSON.stringify(smallAnchors.map(a => a.dy)));
    ok(largeAnchors.length > 0 && largeAnchors.every(a => a.dy >= 32),
      'T3b 大图标时间字落在人形/朝向盘之下（dy ≥ 32，最小字号档场景）', JSON.stringify(largeAnchors.map(a => a.dy)));
    // T3c：当前动作的大图标带着编辑盘（2026-12-29 收紧后 fixed R=34 / move R=28，
//   时间字 dy=R+14 ⇒ fixed 48 / move 42）⇒ 仍必须让到盘外，不能压环。
    ok(largeAnchors.some(a => a.dy >= 42),
      'T3c 有朝向盘时时间字让到盘外（dy ≥ 42 = 收紧后盘半径下界）', JSON.stringify(largeAnchors.map(a => a.dy)));

    // T4 文本口径
    const texts = (tag && tag.texts) || [];
    ok(texts.length === (tag ? tag.total : -1) && texts.length > 0,
      'T4a 每个标签都有文本（' + texts.length + ' 条）', JSON.stringify(texts.slice(0, 6)));
    ok(texts.every(t => /^\d+\.\ds$/.test(t)), 'T4b 文本格式统一为「秒.十分位 s」', JSON.stringify(texts.filter(t => !/^\d+\.\ds$/.test(t))));
    ok(texts.includes('0.0s'), 'T4c 出生点标为 0.0s（时间轴起点）', JSON.stringify(texts));
    // 与时间轴的同源校验：当前人物(A)的段条带时间必须都能在标签里找到
    const segTexts = (snap.segs || []).filter(Number.isFinite).map(t => t.toFixed(1) + 's');
    const missing = segTexts.filter(t => !texts.includes(t));
    ok(segTexts.length > 0 && missing.length === 0,
      'T4d 时间轴段条带时间与地图标签同源（A: ' + segTexts.join('/') + '）', JSON.stringify(missing));

    // T5 异常
    ok(exs.length === 0, 'T5 页面零异常', JSON.stringify(exs.slice(0, 3)));

    console.log(JSON.stringify({ pass, fail, failures }));
  } catch (e) {
    console.log(JSON.stringify({ pass, fail, failures, fatal: String(e && e.stack || e) }));
    clearTimeout(dog);
    try { edge.kill(); } catch (err) {}
    process.exit(3);
  }
  clearTimeout(dog);
  try { edge.kill(); } catch (e) {}
  process.exit(fail === 0 ? 0 : 3);
})();
