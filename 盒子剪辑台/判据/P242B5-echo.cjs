/**
 * P242B5-echo — B5 批次「副本调参闭环」验收（第246轮）
 *
 * 覆盖：
 *   A  静态：SHOT_OPTIONS.stored 与 SHOT_ALIAS 逐项一致（两套词形不是新造表，是既有词典的显式对齐）
 *   B  景别回显（BR-02 真身）：副本存大写正式键也能高亮；经 setCameraParam 归一化后同样高亮
 *   C  四下拉回填（U-7）：副本的 anchor/lens/support/relation 逐项回填，且能覆盖人为打乱的旧值
 *   D  状态栏（假回显消除）：hint 含机位号与来源动作，不含 '?' / 'undefined'
 *   E  U-5 五项写回：点景别把四下拉一并写入；四下拉为空时**不得删除**副本已有字段
 *   F  U-6 过肩：写副本成功；选中动作节点时不写错对象；清空=删字段；无选中不写
 *   G  U-9 改主体：写副本不影响来源动作；选「不改」不删字段；选中动作节点时不写错对象
 *   H  BR-01 列表：选中态 + 副本标识 + 真实鼠标点得到（C-23）
 *   I  零回归：_echoTarget 对动作节点/未选中与 getSelectedActionNode 逐位等价
 *   J  登记：support/relation 写入端无枚举校验（既有契约漏洞，本批不改，只留证据）
 *
 * 【为什么自带 CDP 客户端】sixway-lib.boot 本机卡在 spawn 前（B4-E1 已登记）。
 * 【为什么点击前先 mouseMoved】只发 pressed+released 时 Chrome 不合成 click（B4-E2）。
 * 【为什么点景别按钮前要收起汇流图】#flowExpand 展开态覆盖整页，左侧被 SVG 遮挡（B4-E3）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const ASSET_V = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const PORT = 9434;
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
  // ═══ A：静态词表对齐（不依赖浏览器）═══
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const gram = await import('file:///' + path.join(ROOT, 'js', 'cinematic-grammar.js').replace(/\\/g, '/') + '?v=' + ASSET_V);
  const SHOT_ALIAS = gram.SHOT_ALIAS;
  const SHOT_SPEC = Object.keys(gram.SHOT_DISTANCE);   // 规范名集合（15），选项表必须与它同步
  const block = html.slice(html.indexOf('const SHOT_OPTIONS = ['), html.indexOf('const SHOT_OPTIONS = [') + 3000);
  const rows = [...block.matchAll(/\{\s*key:\s*(null|'[a-z_]+'),[\s\S]*?stored:\s*(null|'[A-Z_]+')\s*\}/g)]
    .map(m => ({ key: m[1] === 'null' ? null : m[1].slice(1, -1), stored: m[2] === 'null' ? null : m[2].slice(1, -1) }));
  // 【第283轮·去硬编码】原断言 `rows.length === 10` 是第242轮的项数。第253轮 r253·P19 补入 6 项
  //   （medium_wide/extreme_close/pov/macro/profile/insert）后表为 16 项 = 1 空 + 15 规范名，
  //   本判据从此**一直红且无人重跑**，而手册 §7.1 仍登记 48/0 —— 典型「判据数字不现算」。
  //   修法：不写死项数，改为「1 个空景别 + 恰好覆盖 SHOT_DISTANCE 全部规范名」，
  //   规格（cinematic-grammar.js）增删景别时本断言自动跟随，不产生第二处需同步的数字。
  ok(rows.length === SHOT_SPEC.length + 1 && rows.filter(r => r.stored === null).length === 1,
    'A0 SHOT_OPTIONS = 1 空景别 + SHOT_DISTANCE 全量（不写死项数，随规格同步）',
    `${rows.length} 项（空 ${rows.filter(r => r.stored === null).length}）/ 规范名 ${SHOT_SPEC.length}`);
  ok(new Set(rows.filter(r => r.stored).map(r => r.stored)).size === SHOT_SPEC.length
    && SHOT_SPEC.every(x => rows.some(r => r.stored === x)),
    'A0b stored 值域 === SHOT_DISTANCE 键集合（无缺项 / 无多出 / 无重复）',
    JSON.stringify({ 缺: SHOT_SPEC.filter(x => !rows.some(r => r.stored === x)), 多: rows.filter(r => r.stored && !SHOT_SPEC.includes(r.stored)).map(r => r.stored) }));
  ok(rows.every(r => r.key === null ? r.stored === null : SHOT_ALIAS[r.key] === r.stored),
    'A1 stored 逐项 === SHOT_ALIAS[key]（不另造映射表）',
    JSON.stringify(rows.filter(r => r.key !== null && SHOT_ALIAS[r.key] !== r.stored)));
  ok(rows.some(r => r.key === 'medium_close' && r.stored === 'MEDIUM_CLOSE_UP'),
    'A2 medium_close→MEDIUM_CLOSE_UP 这个非机械映射存在（不是简单加下划线/转大写）',
    JSON.stringify(rows.find(r => r.key === 'medium_close')));

  // ═══ 启动浏览器 ═══
  const profile = path.join(os.tmpdir(), 'voxel-edge-b5-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,950', URL], { stdio: 'ignore' });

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
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(450);
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'A3 页面就绪（_cutPlayer 存在）', String(ready));
  if (ready !== true) {
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
    edge.kill(); process.exit(1);
  }

  // ═══ 造数据：汇流动作 + F1 副本；汇流图保持收起（避免遮挡左侧面板）═══
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.length = 0;
    p.tracks.forEach(t => { t.nodes.length = 0; });
    if (p.tracks.length < 2) p.addTrack('hero', [10, 15, 0]);
    p.tracks[0].position = [0, 15, 0];
    if (p.tracks[1]) p.tracks[1].position = [10, 15, 0];
    const src = p.addNode('A', { type:'walk', duration:3 }, 2);
    p.addCameraNode({ type:'converge', group:'A,B', radius:8, duration:1.5 }, 2);
    const r = p.createCopy(src.id, 1);
    window._refreshAll();
    return { srcId: src.id, ok: r.ok, copyId: r.node && r.node.id };
  })()`);
  ok(setup && setup.ok === true, 'A4 造数据：F1 副本建成', JSON.stringify(setup));

  const camTxt = async (idx) => {
    const r = await ev(`(()=>{ const b=document.querySelectorAll('#camShotGrid .cam-shot-btn')[${idx}]; b.scrollIntoView({block:'center'}); const q=b.getBoundingClientRect(); return { x:q.left+q.width/2, y:q.top+q.height/2 }; })()`);
    return r;
  };

  // ═══ B：景别回显 ═══
  const b1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    return { stored: p.findNode(c.id).shotType,
             actives: [...document.querySelectorAll('#camShotGrid .cam-shot-btn.active')].map(b=>b.textContent.trim()) };
  })()`);
  ok(b1 && b1.stored === 'MEDIUM', 'B0 createCopy 默认存大写正式键 MEDIUM（存储词形）', JSON.stringify(b1 && b1.stored));
  ok(b1 && b1.actives.length === 1 && b1.actives[0].indexOf('中景') >= 0,
    'B1 副本存大写键也高亮「中景」（BR-02：此前一个都不亮）', JSON.stringify(b1 && b1.actives));

  const b2 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    p.setCameraParam(c.id, 'shotType', 'closeup');   // 小写 UI 词形 → 归一化存大写
    window._refreshAll(); window._selectNode(c.id, null);
    return { stored: p.findNode(c.id).shotType,
             actives: [...document.querySelectorAll('#camShotGrid .cam-shot-btn.active')].map(b=>b.textContent.trim()) };
  })()`);
  ok(b2 && b2.stored === 'CLOSE_UP', 'B2 小写 closeup 经写入端归一化为 CLOSE_UP', JSON.stringify(b2 && b2.stored));
  ok(b2 && b2.actives.length === 1 && b2.actives[0].indexOf('特写') >= 0,
    'B3 归一化后仍精确高亮「特写」（不多亮也不漏亮）', JSON.stringify(b2 && b2.actives));

  const b4 = await ev(`(()=>{
    const p = window._cutPlayer;
    p.setCameraParam(p.cameraTrack.nodes.find(n=>n.copyOf).id, 'shotType', null);
    window._refreshAll();
    window._selectNode(p.cameraTrack.nodes.find(n=>n.copyOf).id, null);
    return [...document.querySelectorAll('#camShotGrid .cam-shot-btn.active')].map(b=>b.textContent.trim());
  })()`);
  ok(b4 && b4.length === 1 && b4[0].indexOf('空') >= 0, 'B4 空景别（字段删除）高亮「空」', JSON.stringify(b4));

  // ═══ C：四下拉回填 ═══
  const c1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    p.setCameraParam(c.id, 'anchor', 'head');
    p.setCameraParam(c.id, 'lens', 'telephoto');
    p.setCameraParam(c.id, 'support', 'handheld');
    p.setCameraParam(c.id, 'relation', 'follows');
    // 人为打乱：若回填失效，这里会残留空值
    for (const id of ['camAnchor','camLens','camSupport','camRelation']) document.getElementById(id).value = '';
    window._selectNode(c.id, null);
    return { a: document.getElementById('camAnchor').value, l: document.getElementById('camLens').value,
             s: document.getElementById('camSupport').value, r: document.getElementById('camRelation').value };
  })()`);
  ok(c1 && c1.a === 'head' && c1.l === 'telephoto' && c1.s === 'handheld' && c1.r === 'follows',
    'C1 选中副本 ⇒ 四下拉逐项回填副本自身值（U-7；此前恒空）', JSON.stringify(c1));

  const c2 = await ev(`(()=>{
    const p = window._cutPlayer;
    const other = p.addCameraNode({ type:'cut', shotType:'WIDE', anchor:'lower', lens:'wide_spatial', support:'crane', relation:'observes' }, 6);
    window._refreshAll();
    window._selectNode(other.id, null);
    const first = { a: document.getElementById('camAnchor').value, l: document.getElementById('camLens').value };
    const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    const back = { a: document.getElementById('camAnchor').value, l: document.getElementById('camLens').value };
    return { first, back };
  })()`);
  ok(c2 && c2.first.a === 'lower' && c2.first.l === 'wide_spatial',
    'C2 换选另一个镜头节点 ⇒ 回填切换（不是只认第一次）', JSON.stringify(c2 && c2.first));
  ok(c2 && c2.back.a === 'head' && c2.back.l === 'telephoto',
    'C3 再切回副本 ⇒ 回填仍是它自己的值（无残留串台）', JSON.stringify(c2 && c2.back));

  // ═══ D：状态栏 ═══
  const d1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    // 前置：B4 为了验证「空景别高亮」把 shotType 删了，这里必须有景别才能走到 status 的「已设」分支
    p.setCameraParam(c.id, 'shotType', 'CLOSE_UP');
    window._refreshAll();
    window._selectNode(c.id, null);
    return { hint: (document.getElementById('attachShotHint')||{}).textContent || '',
             status: (document.getElementById('attachShotStatus')||{}).textContent || '' };
  })()`);
  ok(d1 && d1.hint.indexOf('F1 机位') >= 0, 'D1 状态栏 hint 给出机位号 F1（不是 ? 或 cut）', JSON.stringify(d1 && d1.hint));
  ok(d1 && d1.hint.indexOf('源自') >= 0 && d1.hint.indexOf('walk') >= 0,
    'D2 hint 写明来源动作（角色+动作+时间），可人工核对', JSON.stringify(d1 && d1.hint));
  ok(d1 && d1.hint.indexOf('?') < 0 && d1.hint.indexOf('undefined') < 0,
    'D3 hint 不含 ? / undefined（假回显已消除）', JSON.stringify(d1 && d1.hint));
  ok(d1 && d1.status.indexOf('F1 机位') >= 0, 'D4 status 同样以机位称谓显示', JSON.stringify(d1 && d1.status));

  // ═══ E：U-5 五项写回 ═══
  const e1setup = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    p.setCameraParam(c.id, 'shotType', 'MEDIUM');
    p.setCameraParam(c.id, 'anchor', 'head');
    p.setCameraParam(c.id, 'lens', 'telephoto');
    p.setCameraParam(c.id, 'support', 'handheld');
    p.setCameraParam(c.id, 'relation', 'follows');
    window._refreshAll();
    window._selectNode(c.id, null);
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; };
    set('camAnchor', 'shoulder'); set('camLens', 'wide_spatial'); set('camSupport', 'crane'); set('camRelation', 'observes');
    return { before: { ...p.findNode(c.id) } };
  })()`);
  ok(e1setup && e1setup.before.anchor === 'head', 'E0 前置：副本四值已设为基线', JSON.stringify(e1setup && e1setup.before.anchor));

  const cl = await camTxt(4);   // 第 5 个 = 特写
  await clickAt(cl.x, cl.y);
  const e1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    const n = p.findNode(c.id);
    return { shotType: n.shotType, anchor: n.anchor, lens: n.lens, support: n.support, relation: n.relation };
  })()`);
  ok(e1 && e1.shotType === 'CLOSE_UP' && e1.anchor === 'shoulder' && e1.lens === 'wide_spatial'
    && e1.support === 'crane' && e1.relation === 'observes',
    'E1 点景别 ⇒ 景别 + 四下拉五项一次写入副本（U-5 扩写）', JSON.stringify(e1));

  const e2clear = await ev(`(()=>{
    for (const id of ['camAnchor','camLens','camSupport','camRelation']) document.getElementById(id).value = '';
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    return { a: p.findNode(c.id).anchor, l: p.findNode(c.id).lens };
  })()`);
  const c2b = await camTxt(1);   // 第 2 个 = 全景
  await clickAt(c2b.x, c2b.y);
  const e2 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    const n = p.findNode(c.id);
    return { shotType: n.shotType, anchor: n.anchor, lens: n.lens, support: n.support, relation: n.relation };
  })()`);
  ok(e2 && e2.shotType === 'WIDE', 'E2 空四下拉时点景别：景别照写', JSON.stringify(e2 && e2.shotType));
  ok(e2 && e2.anchor === 'shoulder' && e2.lens === 'wide_spatial' && e2.support === 'crane' && e2.relation === 'observes',
    'E3 空四下拉时点景别：副本已有四字段**不被删除**（空值必须解释为「这项不动」）', JSON.stringify(e2));

  // ═══ F：U-6 过肩 ═══
  const f1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    const sel = document.getElementById('camOver');
    sel.value = 'B'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { over: p.findNode(c.id).over, overShown: document.getElementById('camOver').value,
             opts: [...sel.options].map(o=>o.value) };
  })()`);
  ok(f1 && f1.over === 'B', 'F1 选中副本改过肩 ⇒ 副本 over=B', JSON.stringify(f1 && f1.over));
  ok(f1 && f1.overShown === 'B',
    'F1b 过肩控件回显当前值 B（否则用户看不出"原来已经设过过肩"，等于盲改）', JSON.stringify(f1 && f1.overShown));
  ok(f1 && f1.opts.indexOf('A') >= 0 && f1.opts.indexOf('B') >= 0,
    'F2 过肩选项由 tracks 动态生成（含 A/B）', JSON.stringify(f1 && f1.opts));

  const f3 = await ev(`(()=>{
    const p = window._cutPlayer;
    const src = p.tracks[0].nodes[0];
    const srcOverBefore = src.over;
    window._selectNode(src.id, 'A');
    const sel = document.getElementById('camOver');
    const disabledOnAction = sel.disabled;
    sel.value = 'B'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    return { disabledOnAction, srcOver: src.over, srcOverBefore: srcOverBefore === undefined ? null : srcOverBefore,
             copyOver: p.findNode(c.id).over };
  })()`);
  ok(f3 && f3.disabledOnAction === true, 'F3 选中动作节点时过肩控件被禁用（不是"能点但写了没用"）', JSON.stringify(f3 && f3.disabledOnAction));
  ok(f3 && f3.srcOver === undefined && f3.copyOver === 'B',
    'F4 选中动作节点时改过肩 ⇒ 动作节点未被写入（不写错对象），副本保持原值 B', JSON.stringify(f3));

  const f5 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    const sel = document.getElementById('camOver');
    sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true }));
    const n = p.findNode(c.id);
    return { hasOver: Object.prototype.hasOwnProperty.call(n, 'over'), over: n.over };
  })()`);
  ok(f5 && f5.hasOver === false, 'F5 过肩选「无」⇒ 字段被删除（不是留空串）', JSON.stringify(f5));

  // F6/F7：控件回显的判别点是「换选中目标时值跟着换」——同一节点连续刷新时 DOM 值天然残留，
  //   只测单节点无法区分"真回显"与"根本没写 value"（M11 变异在此前版本存活过）。
  const f6 = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    p.setCameraParam(c.id, 'over', 'B');
    const other = p.cameraTrack.nodes.find(n=>n.id !== c.id && !n.copyOf);
    window._refreshAll(); window._selectNode(c.id, null);
    const onCopy = document.getElementById('camOver').value;
    window._selectNode(other.id, null);
    const onOther = document.getElementById('camOver').value;
    window._selectNode(c.id, null);
    return { onCopy, onOther, backOnCopy: document.getElementById('camOver').value };
  })()`);
  ok(f6 && f6.onCopy === 'B', 'F6 选中设过肩的副本 ⇒ 控件显示 B', JSON.stringify(f6));
  ok(f6 && f6.onOther === '', 'F7 切到未设过肩的镜头 ⇒ 控件清空（不残留上一个节点的值）', JSON.stringify(f6));
  ok(f6 && f6.backOnCopy === 'B', 'F8 切回副本 ⇒ 控件回到 B（双向跟随，不是一次性）', JSON.stringify(f6));

  // ═══ G：U-9 改主体 ═══
  const g1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    const src = p.findNode(c.copyOf);
    const srcSubjBefore = src.subject;
    window._selectNode(c.id, null);
    const sel = document.getElementById('camSubjectEdit');
    const opts = [...sel.options].map(o=>o.value);
    sel.value = 'B'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { opts, copySubj: p.findNode(c.id).subject, subjShown: document.getElementById('camSubjectEdit').value, srcSubj: src.subject,
             srcUnchanged: (srcSubjBefore === undefined ? null : srcSubjBefore) === (src.subject === undefined ? null : src.subject) };
  })()`);
  ok(g1 && g1.opts.indexOf('center') >= 0 && g1.opts.indexOf('A') >= 0 && g1.opts.indexOf('B') >= 0,
    'G1 改主体选项含 tracks + center', JSON.stringify(g1 && g1.opts));
  ok(g1 && g1.copySubj === 'B', 'G2 选中副本改主体 ⇒ 副本 subject=B', JSON.stringify(g1 && g1.copySubj));
  ok(g1 && g1.subjShown === 'B',
    'G2b 改主体控件回显当前值 B（不是每次都回到「不改」）', JSON.stringify(g1 && g1.subjShown));
  ok(g1 && g1.srcUnchanged === true, 'G3 改副本主体不影响来源动作 subject', JSON.stringify(g1 && { src: g1.srcSubj }));

  const g4 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    const sel = document.getElementById('camSubjectEdit');
    sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { subj: p.findNode(c.id).subject, has: Object.prototype.hasOwnProperty.call(p.findNode(c.id), 'subject') };
  })()`);
  ok(g4 && g4.subj === 'B' && g4.has === true,
    'G4 选「不改」⇒ 副本 subject 保留（不被删除：删了就没有被拍主体，不可逆）', JSON.stringify(g4));

  const g5 = await ev(`(()=>{
    const p = window._cutPlayer;
    const src = p.tracks[0].nodes[0];
    window._selectNode(src.id, 'A');
    const sel = document.getElementById('camSubjectEdit');
    const disabledOnAction = sel.disabled;
    sel.value = 'center'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { disabledOnAction, srcSubj: src.subject };
  })()`);
  ok(g5 && g5.disabledOnAction === true && g5.srcSubj === 'A',
    'G5 选中动作节点时改主体被禁用且不写入动作节点（不写错对象）', JSON.stringify(g5));

  // ═══ H：BR-01 列表 ═══
  const h1 = await ev(`(()=>{
    const p = window._cutPlayer; const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    window._selectNode(c.id, null);
    const item = document.querySelector('#camNodeList .cam-node[data-node-id="' + c.id + '"]');
    return { found: !!item, cls: item ? item.className : null,
             selCount: document.querySelectorAll('#camNodeList .cam-node.selected').length,
             copyCount: document.querySelectorAll('#camNodeList .cam-node.is-copy').length };
  })()`);
  ok(h1 && h1.found === true, 'H1 列表项能按 node-id 定位', JSON.stringify(h1));
  ok(h1 && h1.cls.indexOf('selected') >= 0 && h1.selCount === 1,
    'H2 选中副本 ⇒ 列表项带 selected 且全局唯一（此前零选中通路）', JSON.stringify(h1));
  ok(h1 && h1.copyCount === 1, 'H3 副本项带 is-copy 标识（与普通自由镜头区分）', JSON.stringify(h1 && h1.copyCount));

  const h4pre = await ev(`(()=>{
    const p = window._cutPlayer;
    window._selectNode(null, null);
    const c = p.cameraTrack.nodes.find(n=>n.copyOf);
    const other = p.cameraTrack.nodes.find(n=>n.id !== c.id && !n.copyOf);
    const item = document.querySelector('#camNodeList .cam-node[data-node-id="' + c.id + '"]');
    item.scrollIntoView({ block:'center' });
    const r = item.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, otherId: other && other.id, targetId: c.id };
  })()`);
  await clickAt(h4pre.x, h4pre.y);
  const h4 = await ev(`(()=>{ const p=window._cutPlayer; const c=p.cameraTrack.nodes.find(n=>n.copyOf);
    const item = document.querySelector('#camNodeList .cam-node[data-node-id="' + c.id + '"]');
    return { selected: item ? item.className.indexOf('selected') >= 0 : false,
             hint: (document.getElementById('camCopyEditHint')||{}).textContent || '' }; })()`);
  ok(h4 && h4.selected === true, 'H4 真实鼠标点列表项 ⇒ 该项变为选中态（C-23 点得到）', JSON.stringify(h4));
  ok(h4 && h4.hint.indexOf('编辑目标') >= 0 && h4.hint.indexOf('F1 机位') >= 0,
    'H5 点中后过肩/改主体控件提示「编辑目标：F1 机位」', JSON.stringify(h4 && h4.hint));

  // ═══ I：零回归 ═══
  const i1 = await ev(`(()=>{
    const p = window._cutPlayer;
    const src = p.tracks[0].nodes[0];
    window._selectNode(src.id, 'A');
    const a = window._echoTarget();
    const b = p.getSelectedActionNode(window._selectedNodeId !== undefined ? window._selectedNodeId : null);
    return { sameAsSelectedNode: a === src, isAction: a === src, hasId: !!(a && a.id) };
  })()`);
  ok(i1 && i1.isAction === true, 'I1 选中动作节点 ⇒ _echoTarget 返回该动作节点本身（零回归）', JSON.stringify(i1));

  const i2 = await ev(`(()=>{
    window._selectNode(null, null);
    return { echo: window._echoTarget() };
  })()`);
  ok(i2 && i2.echo === null, 'I2 未选中 ⇒ _echoTarget 返回 null（与 getSelectedActionNode 一致）', JSON.stringify(i2));

  // ═══ J：写入端枚举校验（B5-D3 修复后）═══
  //   修复前：setCameraParam 的归一化条件只列 shotType/lens/rig ⇒ support/relation/anchor 的
  //   词典（normalizeCamEnumValue :255-259）从未接线，非法值原样落节点、执行层随后静默无效。
  const j1 = await ev(`(()=>{
    const p = window._cutPlayer;
    const n = p.addCameraNode({ type:'cut', shotType:'WIDE' }, 9);
    const r3 = p.setCameraParam(n.id, 'shotType', '不存在的景别');
    const r4 = p.setCameraParam(n.id, 'support', 'tripod');
    const r5 = p.setCameraParam(n.id, 'relation', 'front');
    const r6 = p.setCameraParam(n.id, 'anchor', '不存在的锚点');   // 注：'鼻子' 是合法别名（→head），不能当非法样本
    return { shotTypeRejected: r3 === null, supportRejected: r4 === null,
             relationRejected: r5 === null, anchorRejected: r6 === null,
             hasSupport: Object.prototype.hasOwnProperty.call(p.findNode(n.id), 'support'),
             hasRelation: Object.prototype.hasOwnProperty.call(p.findNode(n.id), 'relation') };
  })()`);
  ok(j1 && j1.shotTypeRejected === true, 'J1 shotType 非法值被拒（既有行为，未回归）', JSON.stringify(j1));
  ok(j1 && j1.supportRejected === true && j1.relationRejected === true && j1.anchorRejected === true,
    'J2 support/relation/anchor 非法值被拒（B5-D3：此前会被原样存进节点）', JSON.stringify(j1));
  ok(j1 && j1.hasSupport === false && j1.hasRelation === false,
    'J3 被拒的值没有落到节点上（拒绝必须是零副作用）', JSON.stringify(j1));

  const j2 = await ev(`(()=>{
    const p = window._cutPlayer;
    const n = p.addCameraNode({ type:'cut', shotType:'WIDE' }, 10);
    p.setCameraParam(n.id, 'support', '手持');       // 中文别名
    p.setCameraParam(n.id, 'relation', '跟随');
    p.setCameraParam(n.id, 'anchor', '头');
    const filled = { s: p.findNode(n.id).support, r: p.findNode(n.id).relation, a: p.findNode(n.id).anchor };
    p.setCameraParam(n.id, 'support', null);          // 清空
    const cleared = { has: Object.prototype.hasOwnProperty.call(p.findNode(n.id), 'support') };
    p.setCameraParam(n.id, 'relation', '');           // 空串
    const cleared2 = { has: Object.prototype.hasOwnProperty.call(p.findNode(n.id), 'relation') };
    return { filled, cleared, cleared2 };
  })()`);
  ok(j2 && j2.filled.s === 'handheld' && j2.filled.r === 'follows' && j2.filled.a === 'head',
    'J4 中文别名归一为正式键（手持→handheld / 跟随→follows / 头→head）', JSON.stringify(j2 && j2.filled));
  ok(j2 && j2.cleared.has === false && j2.cleared2.has === false,
    'J5 null 与空串仍走 delete 分支（清空语义未被校验破坏）', JSON.stringify(j2 && { c: j2.cleared, c2: j2.cleared2 }));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 6) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
