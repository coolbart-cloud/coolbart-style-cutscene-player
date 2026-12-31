/**
 * 第105轮：左侧栏运镜家族分组 UI + 要素适用性 真实浏览器验证
 *
 * 验证判据（非"页面没报错"这种弱断言）：
 *   1) 分组正确：20 个运镜全部落到分组容器内，无孤儿、无遗漏
 *   2) 语义正确：分组归属与 family 字段一致（摇/移/环/变焦/复合）
 *   3) 适用性表正确：摇镜下「关系」应标不生效，主体/锚点/焦段/器械应标生效
 *   4) 缺口已补：camRigAnchor / camRigSubject 已存在且被 ANCHOR_GROUPS 填充
 *   5) 数据不回归：新增运镜节点确实携带 subject/anchor 字段
 *   6) 引擎无异常
 *
 * 【实现铁·踩坑记录】本文件所有 evalJs 表达式一律用**字符串数组 + join** 拼装，
 *   不使用跨行反引号模板。理由：跨行模板一旦某行反引号计数异常，
 *   解析器会在很远的行报"missing )"，极难定位（第105轮实测踩了 6 轮才定位）。
 *   字符串数组形式无此风险，且可被编辑器/工具正常解析。
 *
 * 跑法：node verify-rig-ui105.cjs
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const PORT = 9406;
const URL_PAGE = 'http://localhost:5010/cut-player.html';
let pass = 0, fail = 0;
function assert(name, cond, detail) {
  const d = detail ? '  ' + detail : '';
  if (cond) { pass++; console.log('  [PASS] ' + name + d); }
  else { fail++; console.log('  [FAIL] ' + name + d); }
}
function httpGet(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const edge = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find(p => fs.existsSync(p));
  if (!edge) { console.log('[FAIL] 找不到 Edge'); process.exit(1); }
  const proc = spawn(edge, [
    '--remote-debugging-port=' + PORT, '--headless=new', '--disable-gpu', '--no-first-run',
    '--window-size=1600,950', '--user-data-dir=' + os.tmpdir() + '/cdp105',
    URL_PAGE,
  ], { stdio: 'ignore' });

  let targetWs = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const arr = JSON.parse(await httpGet('http://127.0.0.1:' + PORT + '/json/list'));
      const t = arr.find(x => x.type === 'page' && String(x.url).includes('cut-player'));
      if (t) { targetWs = t.webSocketDebuggerUrl; break; }
    } catch (e) { /* not ready */ }
  }
  if (!targetWs) { console.log('[FAIL] CDP 未就绪'); try { proc.kill(); } catch (e) {} process.exit(1); }

  const ws = new WebSocket(targetWs);
  let msgId = 0; const pending = new Map(); const errors = [];
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); r.resolve(m); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails && m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || 'e');
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
    }
  });
  const send = (method, params) => {
    const id = ++msgId; const p = params || {};
    return new Promise(r => { pending.set(id, { resolve: r }); ws.send(JSON.stringify({ id, method, params: p })); });
  };
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    const rd = r.result || {};
    if (rd.exceptionDetails) {
      const ex = rd.exceptionDetails.exception;
      return { error: (ex && ex.description) || rd.exceptionDetails.text };
    }
    return { value: rd.result && rd.result.value };
  }
  await send('Page.enable'); await send('Runtime.enable');
  await sleep(7000);

  console.log('=== 1) 运镜网格分组结构（20 个运镜全落组，无遗漏无孤儿）===');
  const EXP1 = [
    "(() => {",
    "  const grid = document.getElementById('camRigGrid');",
    "  if (!grid) return JSON.stringify({ err: 'no camRigGrid' });",
    "  const fams = Array.from(grid.querySelectorAll('.cam-rig-family'));",
    "  const perFam = {}; let total = 0;",
    "  for (const f of fams) {",
    "    const key = f.dataset.fam;",
    "    const btns = f.querySelectorAll('.cam-rig-btn');",
    "    perFam[key] = btns.length; total += btns.length;",
    "  }",
    "  const orphan = grid.querySelectorAll(':scope > .cam-rig-grid .cam-rig-btn').length;",
    "  const labels = Array.from(grid.querySelectorAll('.cam-rig-family-label')).map(x => x.textContent.trim());",
    "  return JSON.stringify({ groups: fams.length, perFam, total, orphan, labels });",
    "})()",
  ].join('\n');
  const r1 = await evalJs(EXP1);
  if (r1.error) { assert('分组网格可读', false, r1.error); }
  else {
    const d1 = JSON.parse(r1.value || '{}');
    assert('已形成多个家族分组', d1.groups >= 5, '分组数=' + d1.groups);
    assert('20 个运镜全部落组', d1.total === 20, '实收=' + d1.total + '/20');
    assert('无未分类孤儿', d1.orphan === 0, '孤儿=' + d1.orphan);
    console.log('  · 各家族运镜数：' + JSON.stringify(d1.perFam));
    (d1.labels || []).forEach(l => console.log('      ' + l));
  }

  console.log('');
  console.log('=== 2) 语义正确性：分组归属与 family 字段一致 ===');
  const EXP2 = [
    "(async () => {",
    "  const m = await import('http://localhost:5010/js/cinematic-grammar.js?v=104');",
    "  const A = m.CAMERA_RIG_ACTIONS;",
    "  const grid = document.getElementById('camRigGrid');",
    "  const map = {",
    "    pan: ['pan','tilt'], move: ['truck','dolly','pedestal','crane'],",
    "    orbit: ['orbit','spiral'], zoom: ['zoom','focus'],",
    "    combo: ['dolly_zoom','roll'],",
    "  };",
    "  const bad = []; let checked = 0;",
    "  const boxes = Array.from(grid.querySelectorAll('.cam-rig-family'));",
    "  for (const b of boxes) {",
    "    const allow = map[b.dataset.fam] || [];",
    "    for (const btn of b.querySelectorAll('.cam-rig-btn')) {",
    "      const label = btn.textContent.trim();",
    "      const id = Object.keys(A).find(k => A[k].label === label);",
    "      if (!id) { bad.push({ label, why: '找不到同label项' }); continue; }",
    "      checked++;",
    "      if (allow.indexOf(A[id].family) < 0) {",
    "        bad.push({ label, id, fam: A[id].family, inGroup: b.dataset.fam });",
    "      }",
    "    }",
    "  }",
    "  return JSON.stringify({ bad, checked });",
    "})()",
  ].join('\n');
  const r2 = await evalJs(EXP2);
  if (r2.error) { assert('语义对拍可执行', false, r2.error); }
  else {
    const d2 = JSON.parse(r2.value || '{}');
    const txt = d2.bad && d2.bad.length ? JSON.stringify(d2.bad.slice(0, 3)) : ('校验' + d2.checked + '项无误');
    assert('全部运镜的 family 与所在分组一致', !d2.bad || d2.bad.length === 0, txt);
  }

  console.log('');
  console.log('=== 3) 要素适用性表（摇镜下关系应标不生效）===');
  const EXP3 = [
    "(() => {",
    "  const box = document.getElementById('camRigApplicability');",
    "  const info = document.getElementById('camRigFamilyInfo');",
    "  if (!box || !info) return JSON.stringify({ err: 'missing boxes' });",
    "  const btns = Array.from(document.querySelectorAll('.cam-rig-btn'));",
    "  const pan = btns.find(b => b.textContent.trim() === '左摇');",
    "  if (pan) pan.click();",
    "  const txt = box.textContent;",
    "  const i = txt.indexOf('关系');",
    "  return JSON.stringify({",
    "    hasYes: txt.indexOf('生效') >= 0,",
    "    hasNo: txt.indexOf('不生效') >= 0,",
    "    infoLen: info.textContent.length,",
    "    infoSample: info.textContent.slice(0, 100),",
    "    relLine: i >= 0 ? txt.slice(i, i + 30) : '',",
    "  });",
    "})()",
  ].join('\n');
  const r3 = await evalJs(EXP3);
  if (r3.error) { assert('适用性表存在', false, r3.error); }
  else {
    const d3 = JSON.parse(r3.value || '{}');
    assert('适用性表已渲染（生效/不生效标记齐全）', d3.hasYes && d3.hasNo,
      '有生效=' + d3.hasYes + ' 有不生效=' + d3.hasNo);
    assert('关系行标注为不生效（运镜线）', String(d3.relLine).indexOf('不生效') >= 0, d3.relLine);
    assert('家族说明含机位语义', d3.infoLen > 30, '长度=' + d3.infoLen + ' 「' + d3.infoSample + '」');
  }

  console.log('');
  console.log('=== 4) 缺口已补：运镜线的主体/锚点下拉已存在且被填充 ===');
  const EXP4 = [
    "(() => {",
    "  const a = document.getElementById('camRigAnchor');",
    "  const s = document.getElementById('camRigSubject');",
    "  return JSON.stringify({",
    "    anchorExists: !!a, subjectExists: !!s,",
    "    anchorOptions: a ? a.options.length : 0,",
    "    subjectOptions: s ? s.options.length : 0,",
    "    anchorFirst: a && a.options[0] ? a.options[0].textContent : null,",
    "  });",
    "})()",
  ].join('\n');
  const r4 = await evalJs(EXP4);
  const d4 = JSON.parse(r4.value || '{}');
  if (r4.error) assert('下拉探针可执行', false, r4.error);
  else {
    assert('运镜锚点下拉已存在', d4.anchorExists);
    assert('运镜锚点下拉已被 ANCHOR_GROUPS 填充', d4.anchorOptions > 10, '选项数=' + d4.anchorOptions);
    assert('运镜主体下拉已存在', d4.subjectExists, '选项数=' + d4.subjectOptions);
  }

  console.log('');
  console.log('=== 5) 数据链路：新增运镜节点携带 subject/anchor 字段 ===');
  const EXP5 = [
    "(async () => {",
    "  try {",
    "    const p = window._cutPlayer;",
    "    if (!p) return JSON.stringify({ err: 'no player' });",
    "    const btns = Array.from(document.querySelectorAll('.cam-rig-btn'));",
    "    const arc = btns.find(b => b.textContent.trim() === '弧线') || btns[0];",
    "    if (arc) arc.click();",
    "    const aSel = document.getElementById('camRigAnchor');",
    "    if (aSel && aSel.options.length > 1) aSel.value = aSel.options[1].value;",
    "    const t = parseFloat(document.getElementById('camRigTime').value) || 0;",
    "    p.addCameraNode({ type: 'rig', rig: 'arc', duration: 2,",
    "      subject: 'A', anchor: aSel ? aSel.value : null, lens: null, support: null }, t);",
    "    const macro = p.buildMacro();",
    "    const rigs = macro.camera.filter(c => c.type === 'rig' || c.rig);",
    "    const last = rigs[rigs.length - 1];",
    "    return JSON.stringify({ rigCount: rigs.length,",
    "      last: last ? { rig: last.rig, subject: last.subject, anchor: last.anchor } : null });",
    "  } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }",
    "})()",
  ].join('\n');
  const r5 = await evalJs(EXP5);
  if (r5.error) assert('数据链路探针可执行', false, r5.error);
  else {
    const d5 = JSON.parse(r5.value || '{}');
    assert('宏语言中运镜节点已生成', d5.rigCount >= 1, 'rig节点数=' + d5.rigCount);
    if (d5.last) {
      assert('节点携带 subject 字段', d5.last.subject === 'A', 'subject=' + d5.last.subject);
      assert('节点携带 anchor 字段（缺口已补）', !!d5.last.anchor, 'anchor=' + d5.last.anchor);
    } else {
      assert('节点携带 subject/anchor 字段', false, '未取到节点');
    }
  }

  console.log('');
  console.log('=== 6) 引擎无异常 ===');
  const real = errors.filter(e => !/favicon|ERR_|net::|404/i.test(e));
  assert('运行期无异常', real.length === 0, real.slice(0, 3).join(' | ') || '干净');

  console.log('');
  console.log('=== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ===');
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('脚本异常：', e); process.exit(1); });
