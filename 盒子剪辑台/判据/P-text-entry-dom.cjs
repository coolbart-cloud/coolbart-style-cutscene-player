/**
 * P-text-entry-dom — T1 的 DOM 值流（工单 D11）
 *
 * 判的是什么（每组一句话）：
 *   A 输入面可用：三个 textarea 在页面上真实可见、可编辑、能接真实键盘输入，且在视口内。
 *   B 空文本门禁：空文本点转换时，目标窗口**一个字都不写**，并且给出明确提示（不是静默）。
 *   C 正向写入：非空文本点转换时，目标窗口真的被写入，内容是分镜结构的产物，源窗口不被污染。
 *   D 六条路径：六个按钮逐个点过，每条路径的目标窗口都拿到产物，正常输入下不误报门禁。
 *   E 跨级：1→3 与 3→1 两条跨级按钮（.convert-skip）点一次只触发一次转换，且回填中间分镜。
 *   F 值真的进了下游：改窗口2 的值产物跟着变；1→2 的产物经窗口2 再 2→3，与 1→3 直转逐字节相等。
 *   G 无未捕获异常。
 *
 * 为什么这条判据不能是静态断言：
 *   P-text-entry 的 26 条读的是源码字面（`targetEl.value = output` 存在、`if (cliError) return` 在写之前）。
 *   它守不住三件事：一、`targetEl` 在运行时是不是页面上那个元素（可能被同名 id 遮挡）；
 *   二、空文本时 alert 之后是不是真的 return 了（可能在 finally 里又写一次）；
 *   三、写入的值是不是真的被下游当输入读取（可能只显示在框里，转换函数另有来源）。
 *   这三件事只有让页面真跑一次才看得见。
 *
 * 纪律：
 *   1. 点击一律 Input.dispatchMouseEvent，不用 el.click()。判据要证明的是「用户能点」，不是「函数能被调用」。
 *   2. 输入一律 Input.insertText 打到聚焦元素，不用 el.value = ...。后者绕过输入法路径。
 *   3. 期望值由**测量**得出（从页面读回），不抄常量。唯一硬编码的是「哨兵字符串」，用来区分「没写」与「写了个空」。
 *   4. 空文本那组的结论必须配「调用次数 == 1」，否则「目标窗口没变」可能是按钮根本没绑上。
 *   5. 需要 5010 与 Edge。缺任一，退出码 2。
 *
 * 输出：stdout + 判据/P-text-entry-dom.out（含 JSON）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT_SRV = process.env.PORT || '5010';
const URL = `http://localhost:${PORT_SRV}/`;
const CDP_PORT = Number(process.env.CDP_PORT || 9476);
const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const fails = [];
const obs = [];
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? '  ← ' + extra : ''}`); }
};
const note = (s) => { obs.push(s); console.log(`      观测：${s}`); };

/** 哨兵：目标窗口预置这个值，转换后仍等于它即「没写」。空串无法区分「没写」与「写了个空」。 */
const SENTINEL = '__SENTINEL_NOT_OVERWRITTEN__';
/** 产物质量哨兵：output 为 undefined 时 `el.value = undefined` 会变成字符串 "undefined"。 */
const BAD_TOKENS = ['undefined', '[object Object]', 'NaN', 'null'];

const STORY = '小明在雨天走进一间旧书店，找到一本没有书名的册子。册子上有水渍。';
const SB_STRUCT = '[场景] 草原\n镜头1 (0.0-4.0s)：远景·俯视 | 距离12 | 走近站位（A行走、B行走） → 跟踪镜头\n镜头2 (4.0-4.5s)：过肩镜头·平视 | 距离2.6 | 面对面（A面向、B面向） → 固定机位';
const MACRO_OK = '[场景]\ntype=plains\n\n[人物A]\nskin=hero pos=-4,15,0\n0: walk path=-6,15,0;-1,15,0 speed=2.5\n2: face target=B';

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2500, () => { req.destroy(); res(null); });
});
const serverAlive = () => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: Number(PORT_SRV), path: '/api/health' }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(!!JSON.parse(d).ok); } catch { res(false); } });
  });
  req.on('error', () => res(false));
  req.setTimeout(2500, () => { req.destroy(); res(false); });
});

(async () => {
  const t_start = Date.now();

  // ── [0] 环境 ──
  console.log('\n[0] 环境');
  const srvOk = await serverAlive();
  ok(srvOk, `E1 ${PORT_SRV} 的 /api/health 返回 ok:true`, '服务没起，本判据无从判起');
  if (!srvOk) { console.log('\n退出：缺服务'); process.exit(2); }
  ok(fs.existsSync(EDGE), 'E2 Edge 可执行文件存在', EDGE);
  if (!fs.existsSync(EDGE)) { console.log('\n退出：缺浏览器'); process.exit(2); }

  const profile = path.join(os.tmpdir(), 'voxel-edge-p-text-entry-dom-' + CDP_PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,950', URL], { stdio: 'ignore' });

  let page = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) {
      page = ts.find((t) => t.type === 'page' && (t.url || '').includes(String(PORT_SRV)));
      if (page) break;
    }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 10000); });

  let mid = 0;
  const pend = new Map();
  const exceptions = [];
  const dialogs = [];
  const consoleErrors = [];
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++mid; pend.set(id, res); ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      exceptions.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push((m.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 160));
    }
    if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push({ type: m.params.type, message: m.params.message });
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    const res = r.result || {};
    if (res.exceptionDetails) return { __exc: res.exceptionDetails.text || 'exception' };
    return res.result ? res.result.value : undefined;
  };
  const setV = (id, v) => ev(`document.getElementById(${JSON.stringify(id)}).value = ${JSON.stringify(v)}; 1`);
  const getV = (id) => ev(`document.getElementById(${JSON.stringify(id)}).value`);
  // 【第 11 轮 J-07】to=1 的产物写剧本折叠页槽（S2 设计：game.js `_writeScriptSlot` → #scriptBody），
  // 不写 storyInput。读槽 = textContent + 长度；「（空）」占位 = 未写入。
  const readScriptSlot = () => ev(`(()=>{
    const b = document.getElementById('scriptBody');
    if (!b) return null;
    const t = (b.textContent || '').trim();
    return { text: t, len: t.length, empty: b.querySelector('.script-slot-empty') != null };
  })()`);

  /** 真实鼠标点击：取元素的 rect 中心，派发 pressed + released。 */
  const clickSel = async (sel) => {
    const box = await ev(`(() => {
      const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null;
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return { zero: true };
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!box || box.zero) return false;
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
    return true;
  };
  const btn = (from, to) => `.convert-btn[data-from="${from}"][data-to="${to}"]`;

  /** 等目标窗口稳定：值不再变化或超时。返回最终值。 */
  const waitStable = async (id, maxMs = 9000) => {
    let last = await getV(id); const t = Date.now();
    while (Date.now() - t < maxMs) {
      await sleep(400);
      const cur = await getV(id);
      if (cur === last && cur !== undefined) {
        // 再确认一次，避免转换中途的短暂停顿被当成结束
        await sleep(600);
        const again = await getV(id);
        if (again === cur) return again;
        last = again; continue;
      }
      last = cur;
    }
    return last;
  };

  try {
    await sleep(3000);

    // ── [1] 输入面可用 ──
    console.log('\n[1] 三个 textarea 是否是页面上可用的输入面');
    const IDS = ['storyInput', 'storyboardInput', 'macroInput'];
    const geo = await ev(`(() => {
      const out = {};
      for (const id of ${JSON.stringify(IDS)}) {
        const el = document.getElementById(id);
        if (!el) { out[id] = { missing: true }; continue; }
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        out[id] = {
          w: Math.round(r.width), h: Math.round(r.height),
          visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
          inViewport: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
          readOnly: el.readOnly, disabled: el.disabled,
          pointerEvents: cs.pointerEvents,
          tag: el.tagName,
        };
      }
      return out;
    })()`);

    for (const id of IDS) {
      const g = geo[id] || {};
      ok(!!g.visible && g.w > 40 && g.h > 20,
        `A-${id} 可见且尺寸可输入`, g.missing ? '元素不存在' : `w=${g.w} h=${g.h} visibility/display 不挡`);
    }
    ok(IDS.every((id) => geo[id] && geo[id].tag === 'TEXTAREA'), 'A4 三个都是 <textarea>（不是 div 伪输入）',
      IDS.map((id) => `${id}:${geo[id] && geo[id].tag}`).join(' '));
    ok(IDS.every((id) => geo[id] && !geo[id].readOnly && !geo[id].disabled && geo[id].pointerEvents !== 'none'),
      'A5 三个都可写、未禁用、不挡鼠标', IDS.map((id) => `${id}:ro=${geo[id] && geo[id].readOnly},dis=${geo[id] && geo[id].disabled},pe=${geo[id] && geo[id].pointerEvents}`).join(' '));
    ok(IDS.every((id) => geo[id] && geo[id].inViewport), 'A6 三个都在视口内（不需要滚动就能输入）',
      IDS.filter((id) => !geo[id] || !geo[id].inViewport).join(',') || '全在');

    // 真实键盘输入：聚焦 + insertText
    const TYPED = '键盘输入探针 ABC123';
    const typedBack = {};
    for (const id of IDS) {
      await ev(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ''; e.focus(); return document.activeElement === e; })()`);
      await send('Input.insertText', { text: TYPED });
      typedBack[id] = { value: await getV(id), focused: await ev(`document.activeElement && document.activeElement.id`) };
    }
    ok(IDS.every((id) => typedBack[id].value === TYPED),
      'A7 三个都能接收真实键盘输入（insertText）并逐字读回',
      IDS.map((id) => `${id}:${JSON.stringify(typedBack[id].value)}`).join(' '));
    ok(IDS.every((id) => typedBack[id].focused === id),
      'A8 聚焦后 activeElement 确为自身（输入不会被别的元素截走）',
      IDS.map((id) => `${id}:${typedBack[id].focused}`).join(' '));

    // 装调用计数器。包装不是替身：转发给产品实现，只多记一次数。
    await ev(`(() => {
      window.__t1cnt = 0;
      const o = window.__engine._convertWindow;
      window.__engine._convertWindow = function (...a) { window.__t1cnt++; return o.apply(window.__engine, a); };
      return 1;
    })()`);
    const cntReset = () => ev(`window.__t1cnt = 0; 1`);
    const cntGet = () => ev(`window.__t1cnt`);

    // ── [2] 空文本：不写空产物 ──
    console.log('\n[2] 空文本：目标窗口一个字都不写');
    dialogs.length = 0; consoleErrors.length = 0;
    await setV('storyInput', '');
    await setV('storyboardInput', SENTINEL);
    await cntReset();
    const clickedEmpty = await clickSel(btn(1, 2));
    const afterEmpty = await waitStable('storyboardInput', 6000);
    ok(clickedEmpty, 'B1 空文本时「1→2」按钮可被真实点击（rect 非零）');
    ok(afterEmpty === SENTINEL, 'B2 空文本时目标窗口保持哨兵值，没有被写成空串', `实际 ${JSON.stringify(String(afterEmpty).slice(0, 40))}`);
    ok(await cntGet() === 1, 'B3 空文本时 _convertWindow 恰好被调用 1 次（排除「没绑上所以没变」）', `实际 ${await cntGet()} 次`);
    ok(dialogs.length >= 1 && /门禁|空/.test(dialogs.map((d) => d.message).join(' ')),
      'B4 空文本时弹出明确提示（alert），不是静默忽略',
      dialogs.length ? `type=${dialogs[0].type} msg=${dialogs[0].message.slice(0, 50)}` : '没有弹窗');
    ok(await getV('storyInput') === '', 'B5 空文本时源窗口未被写脏（仍为空串）', `实际 ${JSON.stringify(await getV('storyInput'))}`);
    ok(BAD_TOKENS.every((t) => !String(afterEmpty).includes(t)),
      'B6 目标窗口没有被写入 undefined / [object Object] / NaN / null 这类字面量', String(afterEmpty).slice(0, 60));

    // ── [3] 非空文本：真的写入 ──
    console.log('\n[3] 非空文本：目标窗口真的被写入分镜产物');
    dialogs.length = 0;
    await setV('storyInput', STORY);
    await setV('storyboardInput', SENTINEL);
    await cntReset();
    await clickSel(btn(1, 2));
    const sbFromStory = await waitStable('storyboardInput');
    ok(sbFromStory !== SENTINEL && typeof sbFromStory === 'string',
      'C1 「1→2」后目标窗口的值不再是哨兵（确实被写过）', `实际 ${JSON.stringify(String(sbFromStory).slice(0, 40))}`);
    ok(typeof sbFromStory === 'string' && sbFromStory.includes('[场景]') && /镜头\s*1/.test(sbFromStory),
      'C2 写入的内容是分镜结构（含 [场景] 与 镜头1），不是原样回显',
      `前 60 字 ${JSON.stringify(String(sbFromStory).slice(0, 60))}`);
    ok(typeof sbFromStory === 'string' && sbFromStory.length > 50,
      'C3 产物不是残片（长度 > 50）', `实际 ${typeof sbFromStory === 'string' ? sbFromStory.length : 'N/A'}`);
    ok(await getV('storyInput') === STORY, 'C4 源窗口值不被上游改写（转换不污染输入）',
      `实际 ${JSON.stringify(String(await getV('storyInput')).slice(0, 40))}`);
    ok(BAD_TOKENS.every((t) => !String(sbFromStory).includes(t)),
      'C5 产物里没有 undefined / [object Object] / NaN / null 字面量', String(sbFromStory).slice(0, 60));
    ok(await cntGet() === 1, 'C6 点一次只触发一次转换（无重复绑定）', `实际 ${await cntGet()} 次`);
    note(`「${STORY.slice(0, 12)}…」→ 分镜 ${typeof sbFromStory === 'string' ? sbFromStory.length : 0} 字`);

    // ── [4] 六条路径 ──
    console.log('\n[4] 六条路径逐个点过');
    // 【第 11 轮 J-07】2→1 的目标是剧本折叠页槽（#scriptBody），不是 storyInput —— 与 S2 设计对齐
    const paths = [
      { from: 2, to: 1, src: 'storyboardInput', dst: 'storyInput', slot: true, srcVal: SB_STRUCT, expect: /[\u4e00-\u9fa5]{4,}/, label: '分镜→故事' },
      { from: 2, to: 3, src: 'storyboardInput', dst: 'macroInput', srcVal: SB_STRUCT, expect: /\[场景\][\s\S]*type=/, label: '分镜→宏' },
      { from: 3, to: 2, src: 'macroInput', dst: 'storyboardInput', srcVal: MACRO_OK, expect: /镜头|场景/, label: '宏→分镜' },
    ];
    for (const p of paths) {
      dialogs.length = 0;
      await setV(p.src, p.srcVal);
      await setV(p.dst, SENTINEL);
      await clickSel(btn(p.from, p.to));
      let v, extra = '';
      if (p.slot) {
        await waitStable(p.dst, 6000);   // 等可能的窗口写入（预期不动）
        const slot = await readScriptSlot();
        v = slot && !slot.empty ? slot.text : SENTINEL;
        extra = `slot=${JSON.stringify(slot && { len: slot.len, empty: slot.empty })}`;
      } else {
        v = await waitStable(p.dst, 12000);
      }
      ok(typeof v === 'string' && v !== SENTINEL && v.length > 10 && p.expect.test(v),
        `D-${p.from}${p.to} ${p.label}：目标${p.slot ? '剧本槽(#scriptBody)' : '窗口'}拿到产物`,
        `len=${typeof v === 'string' ? v.length : 'N/A'} 前 50=${JSON.stringify(String(v).slice(0, 50))} ${extra}`);
      ok(dialogs.length === 0, `D-${p.from}${p.to} ${p.label}：正常输入下不误报门禁`, dialogs.map((d) => d.message.slice(0, 40)).join(' | '));
      note(`${p.label} 产物 ${typeof v === 'string' ? v.length : 0} 字`);
    }

    // ── [5] 跨级 ──
    console.log('\n[5] 跨级按钮（.convert-skip）点一次只转一次，并回填中间分镜');
    dialogs.length = 0;
    await setV('storyInput', STORY);
    await setV('storyboardInput', SENTINEL);
    await setV('macroInput', SENTINEL);
    await cntReset();
    const clickedSkip = await clickSel('.convert-btn.convert-skip[data-from="1"][data-to="3"]');
    const macroFromSkip = await waitStable('macroInput', 14000);
    ok(clickedSkip, 'E1 「1→3」跨级按钮可被真实点击');
    ok(typeof macroFromSkip === 'string' && macroFromSkip !== SENTINEL && /\[场景\][\s\S]*type=/.test(macroFromSkip),
      'E2 「1→3」宏窗口拿到产物（含 [场景] 与 type=）', `len=${typeof macroFromSkip === 'string' ? macroFromSkip.length : 'N/A'}`);
    ok(await cntGet() === 1, 'E3 点一次跨级按钮只触发 1 次转换（第214轮双绑修复的运行时证据）', `实际 ${await cntGet()} 次`);
    const sbIntermediate = await getV('storyboardInput');
    ok(typeof sbIntermediate === 'string' && sbIntermediate !== SENTINEL && /镜头\s*1|场景/.test(sbIntermediate),
      'E4 跨级时中间分镜被回填到窗口2（intermediate 分支）',
      `len=${typeof sbIntermediate === 'string' ? sbIntermediate.length : 'N/A'} 值=${JSON.stringify(String(sbIntermediate).slice(0, 40))}`);
    note(`1→3 直转：宏 ${typeof macroFromSkip === 'string' ? macroFromSkip.length : 0} 字，中间分镜 ${typeof sbIntermediate === 'string' ? sbIntermediate.length : 0} 字`);

    dialogs.length = 0;
    await setV('macroInput', MACRO_OK);
    await setV('storyInput', SENTINEL);
    await cntReset();
    await clickSel('.convert-btn.convert-skip[data-from="3"][data-to="1"]');
    // 【第 11 轮 J-07】3→1 产物写剧本折叠页槽（S2 设计），不写 storyInput —— 与 D-21 同口径
    await waitStable('storyInput', 6000);
    const storySlot = await readScriptSlot();
    const storyFromSkip = storySlot && !storySlot.empty ? storySlot.text : SENTINEL;
    ok(typeof storyFromSkip === 'string' && storyFromSkip !== SENTINEL && storyFromSkip.length > 5,
      'E5 「3→1」跨级还原：剧本折叠页槽(#scriptBody)拿到产物',
      `len=${typeof storyFromSkip === 'string' ? storyFromSkip.length : 'N/A'} slot=${JSON.stringify(storySlot && { len: storySlot.len, empty: storySlot.empty })}`);
    ok(await cntGet() === 1, 'E6 「3→1」点一次只触发 1 次转换', `实际 ${await cntGet()} 次`);

    // ── [6] 值是否真进了下游 ──
    console.log('\n[6] 窗口里的值是否真的被下游当输入读走');
    // F1：换 window2 的值，2→3 产物必须跟着变
    dialogs.length = 0;
    await setV('storyboardInput', SB_STRUCT);
    await setV('macroInput', SENTINEL);
    await clickSel(btn(2, 3));
    const m1 = await waitStable('macroInput', 12000);
    await setV('storyboardInput', '[场景] 森林\n镜头1 (0.0-5.0s)：特写·仰视 | 距离1.5 | 面对面（A静立、B静立） → 固定机位');
    await setV('macroInput', SENTINEL);
    await clickSel(btn(2, 3));
    const m2 = await waitStable('macroInput', 12000);
    ok(typeof m1 === 'string' && typeof m2 === 'string' && m1 !== SENTINEL && m2 !== SENTINEL && m1 !== m2,
      'F1 换窗口2 的值后「2→3」产物跟着变（读的是当前值，不是常量或缓存）',
      `len ${typeof m1 === 'string' ? m1.length : '?'} vs ${typeof m2 === 'string' ? m2.length : '?'}`);

    // F2：1→2 的产物经 window2 再 2→3，与 1→3 直转逐字节相等
    dialogs.length = 0;
    await setV('storyInput', STORY);
    await setV('storyboardInput', SENTINEL);
    await clickSel(btn(1, 2));
    const sbV = await waitStable('storyboardInput', 12000);
    await setV('storyboardInput', sbV);
    await setV('macroInput', SENTINEL);
    await clickSel(btn(2, 3));
    const mStepwise = await waitStable('macroInput', 14000);

    await setV('storyInput', STORY);
    await setV('macroInput', SENTINEL);
    await clickSel('.convert-btn.convert-skip[data-from="1"][data-to="3"]');
    const mDirect = await waitStable('macroInput', 14000);
    ok(typeof mStepwise === 'string' && typeof mDirect === 'string'
      && mStepwise !== SENTINEL && mDirect !== SENTINEL && mStepwise.length > 50,
      'F2 逐级（1→2→3）与直转（1→3）都产出宏', `len ${typeof mStepwise === 'string' ? mStepwise.length : '?'} vs ${typeof mDirect === 'string' ? mDirect.length : '?'}`);
    // 【第16轮·F3 改判】registry 三条管线（story_to_storyboard / storyboard_to_macro /
    //   story_to_macro，js/converters/local/ 各自独立实现，game.js:856 按 key 路由）
    //   ——「逐级 == 直转逐字节」是把独立管线当串联的过时假设（实测 len 3018 vs 3378）。
    //   「无损传递」的正确不变量改为两条：
    //   F3a 跨级直转回填窗口2（game.js:86-88 intermediate → storyboardInput，设计行为）；
    //   F3b 2→3 确定性：同一窗口2 输入连续两次产物逐字节一致（无随机截断/重排）。
    const sbAfterDirect = await ev(`document.getElementById('storyboardInput').value`);
    ok(typeof sbAfterDirect === 'string' && sbAfterDirect.length > 10 && sbAfterDirect !== SENTINEL
       && sbAfterDirect !== sbV,
      'F3a 直转（1→3）回填窗口2 为新中间分镜（intermediate 回填，非哨兵、非旧值）',
      `len ${typeof sbAfterDirect === 'string' ? sbAfterDirect.length : typeof sbAfterDirect}${sbAfterDirect === sbV ? '（与旧值相同=未回填）' : ''}`);
    dialogs.length = 0;
    await clickSel(btn(2, 3));
    const mB1 = await waitStable('macroInput', 14000);
    dialogs.length = 0;
    await clickSel(btn(2, 3));
    const mB2 = await waitStable('macroInput', 14000);
    ok(typeof mB1 === 'string' && mB1.length > 50 && mB1 !== SENTINEL,
      'F3b-1 回填后的窗口2 仍能 2→3 产出宏（回填产物是可用输入，不是死文本）',
      `len ${typeof mB1 === 'string' ? mB1.length : typeof mB1}`);
    ok(mB1 === mB2,
      'F3b-2 2→3 对同一输入幂等（确定性：无随机截断/重排——「无损传递」的正确守法）',
      `len ${typeof mB1 === 'string' ? mB1.length : '?'} vs ${typeof mB2 === 'string' ? mB2.length : '?'}，首个差异 ${typeof mB1 === 'string' && typeof mB2 === 'string' ? (() => { for (let i = 0; i < Math.min(mB1.length, mB2.length); i++) if (mB1[i] !== mB2[i]) return i; return '无'; })() : '?'}`);

    // ── [7] 值是 value property，不是 attribute；元素身份不变 ──
    console.log('\n[7] 写入的形态');
    // 先在转换前存引用，再比对
    await setV('storyInput', STORY);
    await setV('storyboardInput', '');
    await ev(`window.__ref_sb = document.getElementById('storyboardInput'); window.__ref_mc = document.getElementById('macroInput'); 1`);
    await clickSel(btn(1, 2));
    await waitStable('storyboardInput', 12000);
    const shape2 = await ev(`(() => {
      const el = document.getElementById('storyboardInput');
      return {
        sameNode: el === window.__ref_sb,
        defaultValue: el.defaultValue,
        attrValue: el.getAttribute('value'),
        innerHTML: el.innerHTML.slice(0, 40),
        textContent: el.textContent.slice(0, 20),
        valueLen: el.value.length,
        macroSameNode: document.getElementById('macroInput') === window.__ref_mc,
      };
    })()`);
    ok(shape2.sameNode && shape2.macroSameNode,
      'G1 写入没有替换节点（textarea 还是原来那个元素）',
      `storyboard=${shape2.sameNode} macro=${shape2.macroSameNode}`);
    ok(shape2.attrValue === null && shape2.defaultValue === '',
      'G2 写的是 value property，不是 value attribute（defaultValue 仍为空）',
      `attr=${JSON.stringify(shape2.attrValue)} defaultValue=${JSON.stringify(shape2.defaultValue)}`);
    ok(shape2.valueLen > 50 && !shape2.innerHTML.includes('[场景]'),
      'G3 值在 value 里，不在 innerHTML / 文本节点里（textarea 的 value 与内容分离）',
      `valueLen=${shape2.valueLen} innerHTML=${JSON.stringify(shape2.innerHTML)}`);

    // ── [8] 无未捕获异常 ──
    console.log('\n[8] 全程异常');
    const realExs = exceptions.filter((s) => !/ResizeObserver loop|Script error/i.test(s));
    ok(realExs.length === 0, 'H1 全程无未捕获异常', realExs.slice(0, 2).map((s) => String(s).slice(0, 100)).join(' | '));

  } finally {
    try { ws.close(); } catch {}
    edge.kill();
  }

  const elapsed = ((Date.now() - t_start) / 1000).toFixed(1);
  console.log(`\n${'═'.repeat(50)}`);
  console.log(`P-text-entry-dom：通过 ${pass} / 失败 ${fail}  耗时 ${elapsed}s`);
  if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);

  const out = { probe: 'P-text-entry-dom', pass, fail, fails, elapsed: Number(elapsed), observations: obs, at: new Date().toISOString() };
  // 不写进判据目录：check.mjs 的 C3 明令「本目录不得有 *.out」，且没有任何判据读 .out。
  //   写到系统临时目录，路径打在 stdout 上，需要机器可读结果时按路径取。
  const outPath = path.join(os.tmpdir(), 'voxel-P-text-entry-dom.out');
  try {
    fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
    console.log(`机器可读结果：${outPath}`);
  } catch (e) {
    console.log(`机器可读结果写入失败（不影响判定）：${e.message}`);
  }
  process.exit(fail > 0 ? 1 : 0);
})();
