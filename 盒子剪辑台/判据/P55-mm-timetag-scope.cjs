/**
 * P55-mm-timetag-scope.cjs —— 第55轮新增判据：点位时间的「人物作用域」
 *
 * 用户诉求：上方 A/B/C/D 那几个按钮是"协同跳动"的人（选动作点 ⇒ tab 跟着跳）。
 *   在这一点上再加一条：**时间只显示当前人物**——每次只显示同一人物各点的时间，
 *   切到另一个人物时才换成那个人的。否则四条轨的点各挂一个秒数 = 一堵数字墙。
 *
 * 实现口径（单真源）：drawTimeTag 是唯一出口，进闸门前判 `mmTagOwnerOn(o.charId)`
 *   ⇔ charId === activeCharId。两个图标函数（drawCharAvatar / drawMiniBust）只负责递 charId。
 *
 * 断言（对应 工单-第55轮 §三）：
 *   S1 出口齐备：skip / owner / byChar 三个字段可读，owner == activeCharId
 *   S2 只画一个人：byChar 的键集合 == {当前人物}
 *   S3 当前人物覆盖完整：byChar[cur] == 该人的焦点人形数 + 该人的小胸像数
 *   S4 别人是有意省略（不是漏画）：skip == 其他所有轨道图标数之和，且 > 0
 *   S5 文本口径随之收窄：只含当前人物的时间，别人独有的秒数一个不出现
 *   S6 切人（点 tab B）⇒ 作用域整体换人，标签数 = B 的图标数
 *   S7 点 A 的动作点 ⇒ tab 协同跳回 A，标签同时跳回 A（两条链路同一帧一致）
 *   S8 显示态同样生效（非编辑态也是"只标一个人"）
 *   S9 零异常
 *
 * 纪律：
 *   · 本判据无推进率断言，但**必须串行**（第51轮：两套 headless 并行 ⇒ 0.918 假红）。
 *   · 一切数字取自 _minimapDebug() 真值，不读注释、不写死期望的图标数
 *     （图标数随 focusC 近距跳过而变，写死就会变成脆弱判据）。
 *   · 等式两侧都来自同一帧的计数器 ⇒ 不会因"少画一个"而自洽通过：
 *     S4 的右侧由独立旁路（__mmAvatarByChar + miniBust.byChar）给出，与 S3 的左侧互不共享数据源。
 *
 * 依赖：需要 5010 在跑。退出码 0=全绿，3=有红/无页面。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9468;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-mmtagscope-' + PORT);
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
  const clickAt = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
    await sleep(50);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    await sleep(320);
  };
  /** 一帧的完整取证：标签作用域 + 两类图标按人计数（两条独立旁路）。 */
  const snap = async () => ev(`(()=>{
    const d = window._minimapDebug();
    const bs = d.miniBustDraws || { total: 0, byChar: {} };
    const ab = d.avatarByChar || {};
    const icon = {};
    for (const k of new Set([...Object.keys(ab), ...Object.keys(bs.byChar || {})])) {
      icon[k] = (ab[k] || 0) + ((bs.byChar || {})[k] || 0);
    }
    return {
      active: d.activeCharId, editMode: d.editMode,
      tag: d.timeTagDraws, avByChar: ab, bust: bs,
      icon, texts: (d.timeTagDraws && d.timeTagDraws.texts) || [],
      segs: [...document.querySelectorAll('.minimap-tl-seg')].map(e => e.dataset.time),
    };
  })()`);
  /** 点上方人物 tab（真实鼠标，走与用户完全相同的 listener）。 */
  const clickTab = async (charId) => {
    const r = await ev(`(()=>{
      const bs=[...document.querySelectorAll('.minimap-char-btn')];
      const i=${JSON.stringify(charId)};
      const b=bs.find(x=>x.textContent.includes('人物 '+i));
      if(!b) return null; const rc=b.getBoundingClientRect();
      return { x: rc.left + rc.width/2, y: rc.top + rc.height/2, label: b.textContent };
    })()`);
    if (!r) return null;
    await clickAt(r.x, r.y);
    return r;
  };

  const dog = setTimeout(() => { console.log(JSON.stringify({ pass, fail, failures, fatal: 'watchdog' })); try { edge.kill(); } catch (e) {} process.exit(4); }, 200000);

  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await sleep(2600);

    // ===== 场景：A 三动作（0.5/3.0/6.5）、B 两动作（1.0/3.5）、C 一动作（2.0）=====
    //   三人时间集合互不重叠 ⇒ 文本里出现谁的秒数，就证明标签是谁的。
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
      return { tracks: p.tracks.map(t => t.id) };
    })()`);
    ok(setup && setup.tracks && setup.tracks.join(',') === 'A,B,C',
      'S0 造场景成功（A 三点 / B 两点 / C 一点，时间互不重叠）', JSON.stringify(setup && setup.tracks));

    await ev(`window._openMinimap && window._openMinimap('A'); true`);
    await sleep(700);
    await ev(`(()=>{const b=document.getElementById('minimapModeEdit'); if(b) b.click(); return true;})()`);
    await sleep(600);

    // ===== S1 出口齐备 =====
    const s1 = await snap();
    const t1 = s1 && s1.tag;
    ok(!!t1 && typeof t1.skip === 'number' && !!t1.byChar && 'owner' in t1,
      'S1a 作用域出口齐备（skip / owner / byChar 可读）', JSON.stringify({ skip: t1 && t1.skip, owner: t1 && t1.owner, byChar: t1 && t1.byChar }));
    ok(!!t1 && t1.owner === s1.active && s1.active === 'A',
      'S1b 作用域主人 = 当前人物（owner=' + (t1 && t1.owner) + ' / active=' + (s1 && s1.active) + '）', JSON.stringify(s1 && s1.active));

    // ===== S2 只画一个人 =====
    const keys = Object.keys((t1 && t1.byChar) || {});
    ok(keys.length === 1 && keys[0] === s1.active,
      'S2a 标签只落在一个人身上（键集合 = [' + keys.join(',') + ']）', JSON.stringify(t1 && t1.byChar));
    ok(!!t1 && t1.total === (t1.byChar[s1.active] || 0),
      'S2b 标签总数 = 该人物的标签数（total ' + (t1 && t1.total) + '）', JSON.stringify(t1 && { t: t1.total, c: t1.byChar[s1.active] }));

    // ===== S3 当前人物覆盖完整（一个图标一个秒数，不多不少） =====
    const curIcon = s1.icon[s1.active] || 0;
    ok(curIcon > 0 && t1.byChar[s1.active] === curIcon,
      'S3a 当前人物图标数与标签数相等（' + (t1.byChar[s1.active] || 0) + ' = ' + curIcon + '：人形 ' + (s1.avByChar[s1.active] || 0) + ' + 胸像 ' + ((s1.bust.byChar || {})[s1.active] || 0) + '）',
      JSON.stringify({ icon: s1.icon, av: s1.avByChar, bust: s1.bust.byChar }));

    // ===== S4 别人是有意省略，不是漏画 =====
    const other = Object.keys(s1.icon).filter(k => k !== s1.active);
    const otherIcons = other.reduce((a, k) => a + s1.icon[k], 0);
    ok(other.length > 0 && otherIcons > 0 && t1.skip === otherIcons,
      'S4a 被省略的标签数 = 其他人物的图标数（' + t1.skip + ' = ' + otherIcons + '：' + other.join('+') + '）',
      JSON.stringify({ skip: t1.skip, otherIcons, icon: s1.icon }));
    ok(!other.some(k => (t1.byChar[k] || 0) > 0),
      'S4b 其他人物的标签数恒为 0（不是"少画一点"）', JSON.stringify(t1.byChar));

    // ===== S5 文本口径 =====
    const txt1 = s1.texts || [];
    ok(txt1.includes('6.5s'), 'S5a 当前人物 A 的末点时间在图上（含 6.5s）', JSON.stringify(txt1));
    const alien = ['1.0s', '3.5s', '2.0s'].filter(t => txt1.includes(t));
    ok(alien.length === 0, 'S5b 别人独有的秒数一个都不出现（B 1.0/3.5、C 2.0）', JSON.stringify(alien));

    // ===== S6 点 tab B ⇒ 作用域整体换人 =====
    const tabB = await clickTab('B');
    ok(!!tabB, 'S6a 找得到「人物 B」按钮并点击', JSON.stringify(tabB && tabB.label));
    const s6 = await snap();
    const t6 = s6 && s6.tag;
    const k6 = Object.keys((t6 && t6.byChar) || {});
    ok(s6 && s6.active === 'B' && t6.owner === 'B', 'S6b 切人后作用域主人变 B（active=' + (s6 && s6.active) + ' / owner=' + (t6 && t6.owner) + '）', JSON.stringify(t6 && t6.owner));
    ok(k6.length === 1 && k6[0] === 'B', 'S6c 图上标签整体换成 B（键集合 = [' + k6.join(',') + ']）', JSON.stringify(t6 && t6.byChar));
    ok(!!t6 && t6.byChar.B === (s6.icon.B || 0) && t6.byChar.B > 0,
      'S6d B 的图标全部带秒数（' + (t6 && t6.byChar.B) + ' = ' + (s6 && s6.icon.B) + '）', JSON.stringify(s6 && s6.icon));
    ok((s6.texts || []).includes('3.5s') && !(s6.texts || []).includes('6.5s'),
      'S6e 文本随人切换（有 3.5s、无 6.5s）', JSON.stringify(s6 && s6.texts));

    // ===== S7 点 A 的动作点 ⇒ tab 协同跳回 A 且标签同步 =====
    const dA = await ev(`window._minimapDebug()`);
    const mv = (dA.trackPoints || []).find(it => it.charId === 'A' && it.kind === 'fixed' && it.nodeId);
    let s7 = null;
    if (mv && mv.pts && mv.pts.length) {
      const sp = await ev(`window._minimapToScreen(${mv.pts[0][0]}, ${mv.pts[0][1]})`);
      await clickAt(sp.x, sp.y);
      s7 = await snap();
    }
    ok(!!s7 && s7.active === 'A', 'S7a 点 A 的动作点 ⇒ 当前人物协同跳回 A', JSON.stringify(s7 && s7.active));
    const k7 = Object.keys((s7 && s7.tag && s7.tag.byChar) || {});
    ok(k7.length === 1 && k7[0] === 'A', 'S7b 标签同帧跟着跳回 A（键集合 = [' + k7.join(',') + ']）', JSON.stringify(s7 && s7.tag && s7.tag.byChar));

    // ===== S8 显示态同样只标一个人 =====
    await ev(`(()=>{const b=document.getElementById('minimapModeView'); if(b) b.click(); return true;})()`);
    await sleep(550);
    const s8 = await snap();
    const t8 = s8 && s8.tag;
    const k8 = t8 ? Object.keys(t8.byChar || {}) : [];
    ok(!!s8 && s8.editMode === false, 'S8a 已切到显示态', JSON.stringify(s8 && s8.editMode));
    ok(k8.length === 1 && k8[0] === s8.active && t8.byChar[s8.active] === (s8.icon[s8.active] || 0),
      'S8b 显示态同样只标当前人物、且覆盖完整（' + (t8 && t8.byChar[s8.active]) + ' = ' + (s8 && s8.icon[s8.active]) + '）',
      JSON.stringify(t8 && { byChar: t8.byChar, icon: s8.icon }));

    // ===== S9 异常 =====
    ok(exs.length === 0, 'S9 页面零异常', JSON.stringify(exs.slice(0, 3)));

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
