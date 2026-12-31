/**
 * P256-copy-surface-text — 第277轮 UI 批次 2A 判据（D-1 / B1 / B2 / B3 / U-1~U-4）
 *
 * 判的是什么（一句话）：**同一句文案只有一个来源，且四个面都真的显示它**。
 *   · 失效说明（D-1）：orphan / out_of_range 两态都必须有非空文案，且文案 === 单源函数输出
 *   · 偏移说明（U-1~U-3）：偏移 ≠ 0 才出现、数值正确；偏移 = 0 时**一个字符都不许多**
 *   · 身份（B2）：同一动作的 N 个副本在汇流图上必须可区分（F1..F4），lane 0 副本必须能看见（F0）
 *   · 术语（B3）：同一 converge 节点在汇流图 / 时间线 / 镜头链必须是同一个中文名
 *
 * 纪律（沿用 P247 系列）：
 *   1. 只断言**可见结果**（DOM / canvas 数据层 / 绘制用的 label 字符串），不断言「函数被调用」。
 *   2. 单源不是「四处字符串相等」就算：每条断言都拿 window._copySurfaceText 的**现算输出**比对，
 *      再另用源码计数（文案字面量在 cut-player.html 中只出现 1 次）证明没有第二份真值。
 *   3. 偏移 0 的用例是**否定断言**（不许出现 Δ/偏移），这是「不伪造信息」的唯一可执行形式。
 *
 * 输出：stdout + 判据/P256-copy-surface-text.out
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
// 期望文案的规格（判据自己的真值，不从被测代码里读）——
// 逐面断言必须「既等于本规格、又等于单源函数现算值」：只对后者会让「映射改空」钻进绿。
const T_ORPHAN = '来源动作已删除';
const T_OOR = '已离开汇流范围';

let pass = 0, fail = 0;
const failures = [];
const lines = [];
const rec = (cond, label, extra) => {
  if (cond) { pass++; lines.push('PASS  ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); lines.push('FAIL  ' + label + (extra !== undefined ? '  →  ' + String(extra) : '')); }
};

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const jsSrc = fs.readFileSync(path.join(ROOT, 'js', 'cut-player.js'), 'utf8');

  // ══════════ S · 源码层：文案字面量只许出现一次（单源的静态证据）══════════
  const cnt = (re) => (htmlSrc.match(re) || []).length;
  rec(cnt(/来源动作已删除/g) === 1,
    'S1 【D-1】「来源动作已删除」在 cut-player.html 中只出现 1 次（第二份就该红）', cnt(/来源动作已删除/g));
  rec(cnt(/已离开汇流范围/g) === 1,
    'S2 【D-1】「已离开汇流范围」只出现 1 次（不允许某面内联一份）', cnt(/已离开汇流范围/g));
  rec(cnt(/cut: '硬切'/g) === 1,
    'S3 【B3】镜头类型名表只出现 1 份（改前 4 份内联（3628/7146/7202/7593）+ 汇流图直接显示英文 type）', cnt(/cut: '硬切'/g));
  rec(cnt(/const COPY_INVALID_TEXT = \{/g) === 1 && cnt(/const CAM_TYPE_TEXT = \{/g) === 1,
    'S4 【D-1/B3】COPY_INVALID_TEXT / CAM_TYPE_TEXT 各只定义 1 次', cnt(/const COPY_INVALID_TEXT = \{/g) + '/' + cnt(/const CAM_TYPE_TEXT = \{/g));
  rec(/function copyOffsetText\(act, src, affix\)/.test(htmlSrc) && cnt(/copyOffsetText\(/g) >= 4,
    'S5 【U-1~U-4】偏移格式化函数存在且被 ≥4 面消费（镜头链/侧栏/小地图/汇流图）', cnt(/copyOffsetText\(/g));
  // B1 的静态证据：renderFlowGraph 镜头节点段必须消费判定（改前该区间 0 命中）。
  // ★ 第277轮 UI2B 改强（原断言在本轮几何升级后必然红，不是放宽）：
  //   B4 让「卡片宽度 = 实测文本宽」，镜头卡的正文与测宽必须**同一份字符串** ⇒ 判定/文案搬进
  //   flowCameraTexts 单一出口，renderFlowGraph 里改为调用它。原文案断言「这两句字面出现在
  //   renderFlowGraph 区间」变成「renderFlowGraph 必须经该出口取文案，且该出口必须现算
  //   evaluateCopyValidity + 取 copyInvalidText 单源」——两段都要成立，比原断言更强（多了一条链路可达性）。
  const flowStart = htmlSrc.indexOf('function renderFlowGraph()');
  const flowEnd = htmlSrc.indexOf('canvas.appendChild(svg);', flowStart);
  const flowSrc = htmlSrc.slice(flowStart, flowEnd > 0 ? flowEnd : flowStart + 40000);
  const camTextsStart = htmlSrc.indexOf('function flowCameraTexts(');
  const camTextsEnd = camTextsStart > 0 ? htmlSrc.indexOf('\n}', camTextsStart) : -1;
  const camTextsSrc = camTextsStart > 0 ? htmlSrc.slice(camTextsStart, camTextsEnd > 0 ? camTextsEnd : camTextsStart + 2000) : '';
  rec(/flowCameraTexts\(node\)/.test(flowSrc) && /evaluateCopyValidity\(node\)/.test(camTextsSrc) && /copyInvalidText\(/.test(camTextsSrc),
    'S6 【B1】汇流图镜头文案经 flowCameraTexts 单出口，且该出口现算 evaluateCopyValidity + 取 copyInvalidText 单源',
    'renderConsumes=' + /flowCameraTexts\(node\)/.test(flowSrc) + ' judge=' + /evaluateCopyValidity\(node\)/.test(camTextsSrc) + ' text=' + /copyInvalidText\(/.test(camTextsSrc));

  const profile = path.join(os.tmpdir(), 'voxel-edge-p256-' + PORT);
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

  const ready = await ev('(()=>!!(window._cutPlayer && window._copySurfaceText))()');
  rec(ready === true, 'Z0 页面就绪且单源出口 window._copySurfaceText 存在', String(ready));
  if (ready !== true) {
    lines.push('EXCEPTIONS ' + JSON.stringify(exs.slice(0, 5)));
    const json = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2);
    fs.writeFileSync(path.join(__dirname, 'P256-copy-surface-text.out'), lines.join('\n') + '\nJSON_BEGIN\n' + json + '\nJSON_END\n');
    console.log(lines.join('\n') + '\n' + json);
    edge.kill(); process.exit(1);
  }

  // ══════════ Z · 单源函数本身的行为（两态、未知回落、偏移四舍五入）══════════
  const z = await ev(`(()=>{
    const t = window._copySurfaceText;
    const src = { time: 2.0 };
    const cp = d => ({ copyOf:'x', time: 2.0 + d });
    return {
      orphan: t.invalid('orphan'),
      oor: t.invalid('out_of_range'),
      unknown: t.invalid('time_drift'),
      none: t.invalid(undefined),
      off6: t.offset(cp(6), src, ' ·Δ'),
      offNeg: t.offset(cp(-1.5), src, ' ·Δ'),
      offZero: t.offset(cp(0), src, ' ·Δ'),
      offRound: t.offset(cp(0.04), src, ' ·Δ'),
      offNoSrc: t.offset(cp(1), null, ' ·Δ'),
      typeConverge: t.type('converge'),
      typeUnknown: t.type('weird_cam'),
      keys: Object.keys(t.INVALID).sort().join(','),
    };
  })()`);
  rec(z && z.orphan === T_ORPHAN, 'Z1 【D-1】orphan 文案', JSON.stringify(z && z.orphan));
  rec(z && z.oor === T_OOR, 'Z2 【D-1】out_of_range 文案', JSON.stringify(z && z.oor));
  rec(z && z.orphan !== z.oor, 'Z3 【D-1】两态文案必须不同（一态一句，不许一码通吃）', JSON.stringify(z && [z.orphan, z.oor]));
  rec(z && z.unknown === 'time_drift' && z.none === '',
    'Z4 【D-1】未知 reason 原样回落（不吞、不写「未知错误」）', JSON.stringify(z && [z.unknown, z.none]));
  rec(z && z.keys === 'orphan,out_of_range', 'Z5 【D-1】映射键 === evaluateCopyValidity 的 reason 枚举（两态齐全）', z && z.keys);
  rec(z && z.off6 === ' ·Δ+6.0s' && z.offNeg === ' ·Δ-1.5s',
    'Z6 【U】偏移格式化：正负号与 0.1s 精度', JSON.stringify(z && [z.off6, z.offNeg]));
  rec(z && z.offZero === '' && z.offRound === '',
    'Z7 【U】偏移 0 / 四舍五入到 0.0 ⇒ 空串（不造「+0.0s」噪声）', JSON.stringify(z && [z.offZero, z.offRound]));
  rec(z && z.offNoSrc === '',
    'Z8 【U】来源已删除 ⇒ 空串（「不知道基准」不得显示成「偏移 0」）', JSON.stringify(z && z.offNoSrc));
  rec(z && z.typeConverge === '汇流' && z.typeUnknown === 'weird_cam',
    'Z9 【B3】类型表单源：converge→汇流，未知 type 原样回落', JSON.stringify(z && [z.typeConverge, z.typeUnknown]));

  // ══════════ 工程：1 汇流 + 4 副本（偏移 0）══════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [-4, 15, 0]);
    p.addTrack('hero', [4, 15, 0]);
    const act = p.addNode('A', { type:'walk', duration:2, label:'walk' }, 2.0);
    p.addCameraNode({ type:'converge', group:'A,B', radius:12, duration:6.0 }, 2.0);
    const ids = [];
    for (let lane = 1; lane <= 4; lane++) { const r = p.createCopy(act.id, lane); if (r.ok) ids.push(r.node.id); }
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    document.getElementById('expandFlowBtn').click();   // 汇流图收起时 renderFlowGraph 直接 return ⇒ 不展开会假绿
    document.querySelector('.sidebar-tab[data-tab="chain"]').click();   // 拼接视图默认 display:none ⇒ 不切 tab，镜头链块高度为 0（看不见的「表达」不算表达）
    window._refreshAll(); window.renderFlowGraph();
    return { actId: act.id, ids, srcTime: act.time, svg: !!document.querySelector('#flowCanvas svg') };
  })()`);
  rec(setup && setup.ids && setup.ids.length === 4, 'A0 前置：四副本建成（偏移均 0）', JSON.stringify(setup && setup.ids));
  rec(setup && setup.svg === true, 'A0b 汇流图已展开（否则 B1 相关断言全是空集假绿）', JSON.stringify(setup && setup.svg));

  // 读数器：一次取四面当前显示（避免各面分头写读数逻辑导致判据自己抄一遍实现）
  const readAll = async () => ev(`(()=>{
    const p = window._cutPlayer;
    const camWhy = window._copySurfaceText.invalid;
    const chain = [].slice.call(document.querySelectorAll('.chain-block.cat-camera')).map(b => { const nm = b.querySelector('.name'); return { txt: b.textContent || '', title: b.title || '', border: b.style.borderLeft || '', h: Math.round(b.getBoundingClientRect().height), over: nm ? (nm.scrollWidth > nm.clientWidth + 1) : false, vis: b.getBoundingClientRect().height > 0 }; });
    const rows = [].slice.call(document.querySelectorAll('#camNodeList .cam-node')).map(r => ({
      name: ((r.querySelector('.name') || {}).textContent || '').trim(), title: r.title || '', border: r.style.borderLeft || '' }));
    const marks = window._computeCopyCamMarkers(p).map(m => ({ nodeId: m.nodeId, lane: m.lane, valid: m.valid, reason: m.reason, reasonText: m.reasonText, offsetText: m.offsetText }));
    const flow = [].slice.call(document.querySelectorAll('#flowCanvas g[data-node-id]')).map(g => {
      const rect = g.querySelector('rect'); const ts = [].slice.call(g.querySelectorAll('text')).map(t => t.textContent);
      const ttl = g.querySelector('title');
      return { nodeId: g.dataset.nodeId, stroke: rect ? rect.getAttribute('stroke') : null, sw: rect ? rect.getAttribute('stroke-width') : null,
               texts: ts, title: ttl ? ttl.textContent : null };
    });
    const laneLabels = [].slice.call(document.querySelectorAll('#flowCanvas text')).map(t => t.textContent).filter(s => s === '🎥 自由镜头' || /^F\\d 机位$/.test(s));
    return { chain, rows, marks, flow, laneLabels,
             camNodes: p.cameraTrack.nodes.map(n => ({ id: n.id, lane: (n.lane ?? 0), copyOf: n.copyOf, time: n.time, type: n.type })) };
  })()`);

  const pick = (arr, id) => (arr || []).filter(x => x.nodeId === id)[0] || null;
  const ids = (setup && setup.ids) || [];
  const ID1 = ids[0], ID2 = ids[1], ID3 = ids[2], ID4 = ids[3];
  const camOf = (r, id) => (r && r.camNodes || []).filter(c => c.id === id)[0] || {};
  const srcTime = 2.0;

  // ══════════ A · 偏移 = 0 ⇒ 四面零多余文字（否定断言）══════════
  const a = await readAll();
  rec(a && a.chain.length === 5, 'A1 前置：镜头链 5 块（1 汇流 + 4 副本）', JSON.stringify(a && a.chain.length));
  rec(a && a.chain.every(b => b.vis === true),
    'A1b 前置：镜头链块真的可见（切到「拼接视图」tab 后高度 > 0；隐藏 DOM 里的文字不算「表达」）', JSON.stringify((a && a.chain || []).map(b => b.h)));
  rec(a && a.chain.every(b => b.txt.indexOf('Δ') < 0),
    'A2 【U-2】偏移 0：镜头链任何块都不出现「Δ」', JSON.stringify((a && a.chain || []).map(x => x.txt.slice(0, 30))));
  rec(a && a.rows.every(r => r.title.indexOf('偏移') < 0),
    'A3 【U-1】偏移 0：侧栏任何行都不出现「偏移」', JSON.stringify((a && a.rows || []).map(x => x.title.slice(0, 30))));
  rec(a && a.marks.length === 4 && a.marks.every(m => m.offsetText === ''),
    'A4 【U-3】偏移 0：小地图机位标签无时刻后缀', JSON.stringify((a && a.marks || []).map(x => x.offsetText)));
  const flowCopies0 = (a && a.flow || []).filter(f => ids.indexOf(f.nodeId) >= 0);
  rec(a && flowCopies0.length === 4 && flowCopies0.every(f => f.texts[1].indexOf('Δ') < 0),
    'A5 【U-4】偏移 0：汇流图机位节点第二行无「Δ」', JSON.stringify(flowCopies0.map(f => f.texts[1])));

  // ══════════ B · 偏移 ≠ 0 ⇒ 四面同时出现且数值正确 ══════════
  const b0 = await ev(`(()=>{ const p=window._cutPlayer; p.setNodeTime(${JSON.stringify(ID2)}, 8.0); p.setNodeTime(${JSON.stringify(ID3)}, 0.5); p.setNodeTime(${JSON.stringify(ID4)}, 2.04); window._refreshAll(); window.renderFlowGraph(); return 1; })()`);
  const b = await readAll();
  rec(camOf(b, ID2).time === 8 && camOf(b, ID2).copyOf != null, 'B0 前置：F2 拖到 8.0（来源仍在 2.0）', JSON.stringify(camOf(b, ID2)));
  // 镜头链的块没有 nodeId，只能用「F{n}·副本」定位（B8 5-3 已经保证这句话在块里）
  const chainF2 = (b.chain || []).filter(x => x.txt.indexOf('F2·副本') >= 0)[0] || null;
  rec(!!chainF2 && chainF2.txt.indexOf('·Δ+6.0s') >= 0,
    'B1 【U-2】偏移 +6.0 ⇒ 镜头链该块出现「·Δ+6.0s」', chainF2 && chainF2.txt.slice(0, 60));
  const chainF3 = (b.chain || []).filter(x => x.txt.indexOf('F3·副本') >= 0)[0] || null;
  rec(!!chainF3 && chainF3.txt.indexOf('·Δ-1.5s') >= 0,
    'B2 【U-2】负偏移 -1.5 ⇒ 「·Δ-1.5s」（符号不丢）', chainF3 && chainF3.txt.slice(0, 60));
  const rowF2 = (b.rows || []).filter(r => /^F2/.test(r.name))[0] || null;
  rec(!!rowF2 && rowF2.title.indexOf('偏移 +6.0s') >= 0,
    'B3 【U-1】偏移 +6.0 ⇒ 侧栏 F2 行 hint 出现「· 偏移 +6.0s」', rowF2 && rowF2.title);
  const markF2 = (b.marks || []).filter(m => m.nodeId === ID2)[0] || null;
  rec(!!markF2 && markF2.offsetText === '+6.0s',
    'B4 【U-3】偏移 +6.0 ⇒ 小地图标签后缀「+6.0s」（供 placeLabel 直贴）', markF2 && markF2.offsetText);
  const flowF2 = pick(b.flow, ID2);
  rec(!!flowF2 && flowF2.texts[1].indexOf('Δ+6.0s') >= 0,
    'B5 【U-4】偏移 +6.0 ⇒ 汇流图节点第二行出现「Δ+6.0s」', flowF2 && flowF2.texts[1]);
  const markF4 = (b.marks || []).filter(m => m.nodeId === ID4)[0] || null;
  const chainF4 = (b.chain || []).filter(x => x.txt.indexOf('F4·副本') >= 0)[0] || null;
  rec(camOf(b, ID4).time === 2.04 && (!markF4 || markF4.offsetText === '') && (!chainF4 || chainF4.txt.indexOf('Δ') < 0),
    'B6 【U】偏移 0.04 ⇒ 四舍五入到 0.0 ⇒ 四面仍不出现（精度是 0.1s，不是「有差值就报」）', JSON.stringify([camOf(b, ID4).time, markF4 && markF4.offsetText]));

  // ══════════ C · orphan：两态之一（每面都必须说清「为什么」）══════════
  const c0 = await ev(`(()=>{ const p=window._cutPlayer; const n=p.cameraTrack.nodes.filter(c=>c.id===${JSON.stringify(ID1)})[0]; n.copyOf='__p256_missing__'; n.lane=1; window._refreshAll(); window.renderFlowGraph();
    return p.evaluateCopyValidity(n); })()`);
  rec(c0 && c0.ok === false && c0.reason === 'orphan', 'C0 前置：F1 转 orphan', JSON.stringify(c0));
  const c = await readAll();
  const cFlow = pick(c.flow, ID1);
  rec(!!cFlow && cFlow.stroke === '#f59e0b', 'C1 【B1】orphan：汇流图机位节点琥珀描边 #f59e0b', cFlow && cFlow.stroke);
  rec(!!cFlow && cFlow.sw === '3', 'C2 【B1】orphan：描边加粗到 3（与选中态同宽，弱视也能分辨）', cFlow && cFlow.sw);
  rec(!!cFlow && cFlow.texts[0].indexOf('⚠') === 0,
    'C3 【B1】orphan：节点标题首字符是 ⚠（节点内可读标记）', cFlow && cFlow.texts[0]);
  rec(!!cFlow && cFlow.texts[2] === T_ORPHAN && cFlow.texts[2] === (z && z.orphan),
    'C4 【D-1/B1】orphan：节点内第三行 === 单源文案（不是另写一句）', cFlow && cFlow.texts[2]);
  rec(!!cFlow && (cFlow.title || '').indexOf(T_ORPHAN) >= 0,
    'C5 【B1】orphan：节点 <title> 含同一文案（hover 与节点内同字）', cFlow && cFlow.title);
  const cChain = (c.chain || []).filter(x => x.txt.indexOf('F1·副本') >= 0)[0] || null;
  rec(!!cChain && cChain.txt.indexOf('·⚠' + T_ORPHAN) >= 0,
    'C6 【D-1】orphan：镜头链块内出现「·⚠来源动作已删除」', cChain && cChain.txt.slice(0, 60));
  rec(!!cChain && (cChain.title || '').indexOf(T_ORPHAN) >= 0,
    'C7 【D-1】orphan：镜头链 title 也交代原因（黄条不再是唯一线索）', cChain && cChain.title);
  rec(!!cChain && cChain.over === false,
    'C7b 【D-1】orphan：加了原因文案的块没有横向溢出（长文案只换行，不撑破块）', cChain && [cChain.over, cChain.h]);
  const cRow = (c.rows || []).filter(r => /^F1/.test(r.name))[0] || null;
  rec(!!cRow && cRow.title.indexOf(T_ORPHAN) >= 0,
    'C8 【D-1】orphan：侧栏行 hint 含「来源动作已删除」', cRow && cRow.title);
  rec(!!cRow && / ⚠$/.test(cRow.name),
    'C9 【B1】orphan：侧栏行名带 ⚠ 尾标（不 hover 也能看出失效）', cRow && cRow.name);
  const cMark = (c.marks || []).filter(m => m.nodeId === ID1)[0] || null;
  // ★ 小地图对 orphan 的表达边界（不是漏改，是表达形式的必然结果）：marker 的位置来自
  //   sampleNodeCameraTrajectory(来源动作所属轨) —— 来源已删 ⇒ 没有世界坐标，画不出来。
  //   所以这里断言的是「结构性缺席 + 其余三面照常给字」，而不是硬造一个假位置的点。
  const cMarkBasis = await ev(`(()=>{ const p=window._cutPlayer; return { char: p.nodeCharacterId('__p256_missing__'), n: window._computeCopyCamMarkers(p).length }; })()`);
  rec(cMark === null && cMarkBasis && cMarkBasis.char === null && cMarkBasis.n === 3,
    'C10 【D-1】orphan：小地图无该点，因来源已删 ⇒ nodeCharacterId=null ⇒ 无投影基准（其余 3 副本仍画）；理由改由镜头链/侧栏/汇流图说',
    JSON.stringify([cMark && cMark.nodeId, cMarkBasis]));
  rec(cMark === null && cMarkBasis && cMarkBasis.n === 3 && (c.camNodes || []).filter(x => x.copyOf).length === 4,
    'C11 【D-1】小地图对 orphan 的边界：4 条副本只画 3 个点（第 4 条无坐标）；两态的可画性差异在 D6 另证，不是「只补 orphan 那一态」',
    JSON.stringify([cMarkBasis && cMarkBasis.n, (c.camNodes || []).filter(x => x.copyOf).length]));

  // ══════════ D · out_of_range：两态之另一态（必须与 orphan 有区别，不许只补一态）══════════
  const d0 = await ev(`(()=>{ const p=window._cutPlayer; const n=p.cameraTrack.nodes.filter(c=>c.id===${JSON.stringify(ID1)})[0]; n.copyOf=${JSON.stringify(setup.actId)}; n.lane=1; window._refreshAll();
    const g=p.cameraTrack.nodes.find(c=>c.type==='converge'); g.radius=1; window._refreshAll(); window.renderFlowGraph();
    return p.evaluateCopyValidity(n); })()`);
  rec(d0 && d0.ok === false && d0.reason === 'out_of_range', 'D0 前置：四副本全部转 out_of_range', JSON.stringify(d0));
  const d = await readAll();
  const dFlows = (d.flow || []).filter(f => ids.indexOf(f.nodeId) >= 0);
  rec(dFlows.length === 4 && dFlows.every(f => f.stroke === '#f59e0b'),
    'D1 【B1】out_of_range：四个机位节点全部琥珀描边（不是只补 orphan 那一态）', JSON.stringify(dFlows.map(f => f.stroke)));
  rec(dFlows.length === 4 && dFlows.every(f => f.texts[2] === T_OOR && f.texts[2] === (z && z.oor)),
    'D2 【B1】out_of_range：四个节点内第三行都 === 「已离开汇流范围」', JSON.stringify(dFlows.map(f => f.texts[2])));
  rec(dFlows.every(f => f.texts[2] !== T_ORPHAN),
    'D3 【D-1】out_of_range 与 orphan 文案不同 ⇒ 判定真的分两态（一码通吃会在这里红）', '');
  const dChain = (d.chain || []).filter(x => x.txt.indexOf('⚠' + T_OOR) >= 0);
  rec(dChain.length === 4, 'D4 【D-1】out_of_range：四块镜头链都写「⚠已离开汇流范围」', JSON.stringify(dChain.length));
  rec((d.rows || []).filter(r => r.title.indexOf(T_OOR) >= 0).length === 4,
    'D5 【D-1】out_of_range：四行侧栏 hint 都写「已离开汇流范围」', JSON.stringify((d.rows || []).map(r => r.title.slice(-24))));
  rec((d.marks || []).filter(m => m.reasonText === T_OOR && m.reasonText === (z && z.oor)).length === 4,
    'D6 【D-1】out_of_range：四个小地图 marker 都带原因文案', JSON.stringify((d.marks || []).map(m => m.reasonText)));

  // 复原：半径回 12（副本恢复有效，验证标记是现算而非一次性着色）
  const e0 = await ev(`(()=>{ const p=window._cutPlayer; p.cameraTrack.nodes.find(c=>c.type==='converge').radius=12; window._refreshAll(); window.renderFlowGraph(); return 1; })()`);
  const e = await readAll();
  rec((e.flow || []).filter(f => ids.indexOf(f.nodeId) >= 0).every(f => f.stroke !== '#f59e0b' && f.texts.length === 2),
    'E1 【B1】恢复范围后琥珀描边与第三行消失（现算，不是一次性着色）', JSON.stringify((e.flow || []).filter(f => ids.indexOf(f.nodeId) >= 0).map(f => [f.stroke, f.texts.length])));
  rec((e.rows || []).every(r => !/ ⚠$/.test(r.name)), 'E2 【B1】恢复后侧栏 ⚠ 尾标被剥掉（无残影）', JSON.stringify((e.rows || []).map(r => r.name)));

  // ══════════ F · B2 身份：4 个副本在汇流图可区分 ══════════
  const f = await readAll();
  const fCopies = (f.flow || []).filter(x => ids.indexOf(x.nodeId) >= 0).map(x => x.texts[0]);
  rec(fCopies.length === 4, 'F1 前置：汇流图 4 个副本节点', JSON.stringify(fCopies));
  rec(fCopies.every((t, i) => t.indexOf('F' + (i + 1) + '·') === 0) || fCopies.slice().sort().every((t, i) => t.indexOf('F' + (i + 1) + '·') === 0),
    'F2 【B2】四个节点标题分别以 F1·/F2·/F3·/F4· 开头（改前四个都叫 cut·MEDIUM）', JSON.stringify(fCopies));
  rec(new Set(fCopies).size === 4, 'F3 【B2】四个标题互不相同（图上可区分是 B2 的全部诉求）', JSON.stringify(fCopies));

  // ══════════ G · B3 术语：同一 converge 节点三面同名 ══════════
  const g = await readAll();
  const gFlow = (g.flow || []).filter(x => /汇流/.test(x.texts[0]))[0] || null;
  rec(!!gFlow && gFlow.texts[0] === (z && z.typeConverge),
    'G1 【B3】汇流图里 converge 节点显示「汇流」（改前是英文 converge）', gFlow && gFlow.texts[0]);
  rec((g.flow || []).every(x => !/converge|group/.test(x.texts[0])),
    'G2 【B3】汇流图内不再出现英文 type 名', JSON.stringify((g.flow || []).map(x => x.texts[0])));
  const gChain = (g.chain || []).filter(x => x.txt.indexOf('汇流') >= 0)[0] || null;
  rec(!!gChain && gChain.txt.indexOf('汇流') >= 0, 'G3 【B3】镜头链同名「汇流」', gChain && gChain.txt.slice(0, 30));
  const gTl = await ev(`(()=>{ const xs=[].slice.call(document.querySelectorAll('.tl-cam-track .nlabel')).map(e=>e.textContent.trim()); return xs; })()`);
  rec(Array.isArray(gTl) && gTl.filter(s => s === '汇流').length === 1,
    'G4 【B3】时间线同名「汇流」（与汇流图同一张类型表）', JSON.stringify(gTl));

  // ══════════ H · lane 0 查证：UI 不可达 + 导入可造 ⇒ 必须可见（F0）══════════
  const h1 = await ev(`(()=>{ const bs=[].slice.call(document.querySelectorAll('#camCopyLanes button')); return bs.map(b=>b.dataset.lane); })()`);
  rec(Array.isArray(h1) && h1.join(',') === '1,2,3,4',
    'H1 【B2】UI 创建入口只有 F1~F4 四个按钮 ⇒ lane 0 用户点不出来（不是靠读代码断言，是读 DOM）', JSON.stringify(h1));

  // 导入可造：真实 export → 抹掉 lane 字段 → import（parseCameraLine 只接受 1~4，故 lane 无从落地 ⇒ ?? 0）
  const h2 = await ev(`(()=>{
    const p = window._cutPlayer;
    let text = p.exportMacroLanguage();
    const before = (text.match(/lane=\\d+/g) || []);
    text = text.replace(/ lane=\\d+/g, '');
    p.importMacroLanguage(text);
    const cp = p.cameraTrack.nodes.filter(n => n.copyOf);
    return { before, afterLane: cp.map(n => n.lane === undefined ? 'undefined' : n.lane), copies: cp.length };
  })()`);
  rec(h2 && h2.before.length === 4 && h2.afterLane.length === 4 && h2.afterLane.every(v => v === 'undefined'),
    'H2 【B2】导入态可造 lane 0：导出带 lane=1..4，抹掉后导入 ⇒ 节点 lane 字段为 undefined（?? 0 落 0）', JSON.stringify(h2));

  const h3 = await ev(`(()=>{
    const p = window._cutPlayer;
    window._refreshAll(); window.renderFlowGraph();
    const zero = p.cameraTrack.nodes.filter(n => n.copyOf && (n.lane ?? 0) === 0);
    const gs = [].slice.call(document.querySelectorAll('#flowCanvas g[data-node-id]')).map(g => ({ id: g.dataset.nodeId, t: (g.querySelector('text') || {}).textContent || '' }));
    return { zeroIds: zero.map(n => n.id),
             titles: zero.map(n => (gs.filter(x => x.id === n.id)[0] || {}).t || null),
             laneLabel: [].slice.call(document.querySelectorAll('#flowCanvas text')).map(t => t.textContent).filter(s => s === '🎥 自由镜头') };
  })()`);
  rec(h3 && h3.zeroIds.length === 4, 'H3 【B2】前置：导入后 4 条副本全在 lane 0（无 lane 字段）', JSON.stringify(h3 && h3.zeroIds));
  rec(h3 && h3.titles.length === 4 && h3.titles.every(t => t && t.indexOf('F0·') === 0),
    'H4 【B2】lane 0 副本在汇流图上必须带 F0 身份（导入态要能看见，不给「自由镜头」冒充）', JSON.stringify(h3 && h3.titles));
  const h4 = await ev(`(()=>{ const p=window._cutPlayer; const m=window._computeCopyCamMarkers(p); return m.map(x=>x.lane); })()`);
  rec(Array.isArray(h4) && h4.length === 4 && h4.every(l => l === 0),
    'H5 【B2】小地图 marker 的 lane 也如实为 0（不吞成 1）', JSON.stringify(h4));

  // 复原：重载页面（内存工程不落盘，reload 即回到默认空项目）
  await send('Page.reload', { ignoreCache: true });
  await sleep(5000);
  const back = await ev(`(()=>({ tracks: (window._cutPlayer||{}).tracks ? window._cutPlayer.tracks.length : -1, cams: (window._cutPlayer||{}).cameraTrack ? window._cutPlayer.cameraTrack.nodes.length : -1 }))()`);
  rec(back && back.tracks === 3 && back.cams === 0, 'Z99 收尾：reload 后回到默认空项目（探针无持久化副作用）', JSON.stringify(back));

  rec(exs.length === 0, 'Z98 全程无页面异常', JSON.stringify(exs.slice(0, 3)));

  edge.kill();
  const json = JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2);
  const out = lines.join('\n') + '\nJSON_BEGIN\n' + json + '\nJSON_END\n';
  fs.writeFileSync(path.join(__dirname, 'P256-copy-surface-text.out'), out);
  console.log(lines.join('\n'));
  console.log(json);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.log('FATAL', e && e.stack || e); process.exit(3); });
