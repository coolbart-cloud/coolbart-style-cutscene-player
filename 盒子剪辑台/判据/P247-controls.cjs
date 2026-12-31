/**
 * P247-controls — 第247轮 B9「入口与口径」判据（6-2 / 6-3 / 6-4 / 1-4 / 7-3）
 *
 * 与前三份判据的分工：
 *   P247-integrity / P247-revoke / P247-surfaces 测「数据与显示」；
 *   本文件测「**用户手指能不能真的操作到**」——所有断言必须走真实 DOM 事件
 *   （Input.dispatchMouseEvent）或真实控件状态（disabled / option / textContent），
 *   不接受「函数存在」这种代理证据。
 *
 * 段位：
 *   R1 · 1-4 时间轴相机块拖拽（D-18）
 *   R2 · 6-2 朝向滑杆对相机节点的错误可供性（D-16）
 *   R3 · 6-3 汇流成员动态多选 + 存量编辑（D-6）
 *   R4 · 6-4 时间输入归属（C 级待验 → 实测结论）
 *   R5 · 7-3 lane 文案统一（D-13）
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9447;
const URL = process.env.CUT_PLAYER_URL || 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
let EDGE_PROC = null;   // 【B9b】提到外层：FATAL 退出时也要 kill —— 死锁的 Edge 会占住 9447 污染后续变异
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-b9-' + PORT);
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
  // 【第247轮·B9】send 必须带超时：CDP 单条命令永挂会让整份判据静默卡死（输出 0 字节 ⇒ 无法归因）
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

  // 【第247轮·B9】进度输出 + 全局看门狗：判据只在一个出口打印时，「卡死」与「跑不完」不可区分
  let curMark = 'boot';
  const mark = (s) => { curMark = s; process.stderr.write('[MARK] ' + s + ' t=' + ((Date.now() - t0) / 1000).toFixed(1) + 's\n'); };
  const dump = (tag) => { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), stuckAt: curMark, hung: tag }, null, 2)); };
  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 420000);

  mark('runtime-enable');
  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);
  await sleep(500);

  // 页面侧异常必须先报——否则「控件找不到」会被误判成「功能缺失」
  ok(exs.length === 0, 'Z0 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  // ══════════════════════════════════════════════════════════════════
  // S · D-22 静态守卫（**必须最先跑**：页面若因 Infinity 死循环，
  //     后续所有运行时断言都会 CDP 超时 ⇒ 归因只能靠源码级证据）
  // ══════════════════════════════════════════════════════════════════
  mark('S-start');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  // S6 —— resize handle 的 move 里不得重读 detached body 的 clientWidth：
  //        renderTimeline() 之后 body 已脱离文档 ⇒ clientWidth=0 ⇒ dt=Infinity ⇒ duration=Infinity
  ok(!/const dt = \(ev\.clientX - startX\) \/ \(body\.clientWidth \/ total\)/.test(htmlSrc),
    'S6 【D-22】handle 的 move 不得重读 detached body 的 clientWidth（必须 mousedown 时单次算定 pps）', '');
  // S7 —— handle 不得绕过统一入口直接写 n.duration
  ok(!/n\.duration = Math\.max\(0\.2, Math\.round\(\(startDur \+ dt\) \* 10\) \/ 10\)/.test(htmlSrc),
    'S7 【D-22】duration 写入必须走 setNodeDuration（不得直接赋 n.duration，非法值会被静默写坏）', '');
  // S8 —— renderTimeline 与 renderFlowGraph **各自**必须有 total 护栏（两处，缺一不可）
  ok((htmlSrc.match(/let total = player\.getTotalDuration\(\); if \(!Number\.isFinite\(total\)/g) || []).length === 2,
    'S8 【D-22】renderTimeline 与 renderFlowGraph 都有 total 有限性护栏（缺一处 ⇒ total=Infinity ⇒ for 循环永真）',
    String((htmlSrc.match(/let total = player\.getTotalDuration\(\); if \(!Number\.isFinite\(total\)/g) || []).length));
  // S9 —— 相机块必须有时长拉伸手柄，且**必须受 hasDurationSemantics 门控**
  //        （否则「一律加」也能过 —— 对 hardCut 的静态 cut 就是假可供性）
  // 【2026-12-30】F1–F4 机位轨默认锁拖动：时长手柄只在未锁定轨挂载（!lockedLane && hasDurationSemantics(cam)）。
  ok(/if \(!lockedLane && hasDurationSemantics\(cam\)\) \{\s*const camHandle = document\.createElement\('div'\);/.test(htmlSrc),
    'S9 【6-4】相机块时长手柄存在且受 !lockedLane && hasDurationSemantics 门控（不是无差别给所有相机块，锁定轨也不挂手柄）', '');

  // ══════════════════════════════════════════════════════════════════
  // S10 · 【第280轮】D-22 的行为侧守门 —— 不再只靠「源码里没有某句」
  //   为什么加：window._ppsOf 是产品第278轮就暴露的判据入口（cut-player.html:12219 注释指名本文件），
  //   但本判据此前只数源码文本、从未调用它 ⇒ 接口成了无消费者的孤儿，「护栏存在」只能由文本形态间接推断。
  //   行为断言只问一件事：把 body 从文档摘掉之后，pps 会不会算出 Infinity / 非有限值。
  //   （D-22 的物理成因就是 clientWidth=0 时 0 除出 Infinity，进而 total=Infinity 死循环。）
  const ppsG = await ev(`(()=>{
    const d = document.createElement('div'); d.style.cssText = 'width:500px;height:10px;';
    document.body.appendChild(d);
    const wIn = d.clientWidth;
    const ppsIn = window._ppsOf(d, 10);
    document.body.removeChild(d);
    const cases = {
      ok: ppsIn,
      detached: window._ppsOf(d, 10),
      nullBody: window._ppsOf(null, 10),
      zeroTotal: window._ppsOf(d, 0),
      negTotal: window._ppsOf(d, -5),
      nanTotal: window._ppsOf(d, NaN),
    };
    const nonFinite = Object.keys(cases).filter(k => !Number.isFinite(cases[k]));
    return { wIn, caseCount: Object.keys(cases).length, nonFinite, cases };
  })()`);
  ok(ppsG && ppsG.wIn > 0 && Number.isFinite(ppsG.cases && ppsG.cases.ok) && ppsG.cases.ok > 0,
    'S10a 【D-22】_ppsOf 在挂载 body 上返有限正数（现场真算，不是「恒返 0」的实现）', JSON.stringify(ppsG));
  ok(ppsG && ppsG.nonFinite.length === 0,
    'S10b 【D-22】_ppsOf 对 ' + (ppsG ? ppsG.caseCount : '?') + ' 类输入（正常/脱离文档/null body/total=0/负/NaN）返回值**全部有限** —— D-22 的 Infinity 无法从这一层产生',
    JSON.stringify(ppsG && { nonFinite: ppsG.nonFinite, cases: ppsG.cases }));

  // ══════════ 前置：两轨 + 一动作 + 四副本 + 一条自由镜头 + 一条 rig ══════════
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
      if (r.ok) { r.node.time = 1 + lane * 0.5; copies.push({ id: r.node.id, lane }); }
    }
    const free = p.addCameraNode({ type:'cut', shotType:'CLOSE_UP' }, 4.0);
    const rig = p.addCameraNode({ type:'rig', rig:'dolly_in', subject:'A', duration:2 }, 8.0);
    // 【第275轮 L4fix·缺口②】纯 isMovement 副本（walk 运动源 ⇒ createCopy 打 isMovement，
    //   无 End/rig/relation）——旧 OR 门给手柄但 duration 零消费 = 假可供性，R4-2c 的靶子。
    const walk = p.addNode('A', { type:'walk', duration:2, path:[[0,15,0],[3,15,0]] }, 2.5);
    const wr = walk ? p.createCopy(walk.id, 1) : null;
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return {
      actId: act.id, copies,
      freeId: free ? free.id : null,
      rigId: rig ? rig.id : null,
      walkId: walk ? walk.id : null,
      moveCopyId: (wr && wr.ok) ? wr.node.id : null,
      lanes: p.cameraTrack.nodes.map(n => ({ id:n.id, lane:n.lane??0, type:n.type, time:n.time })),
    };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4 && setup.freeId && setup.rigId && setup.moveCopyId,
    'Z1 前置：四副本 + 自由镜头 + rig 节点 + 纯 isMovement 副本建成', JSON.stringify(setup));
  // 【2026-12-30】F1–F4 机位轨默认锁拖动（点击表头色块=空心✓解锁）：本文件验证“原有拖动逻辑不改”，先逐轨点色块解锁。
  const unlockedLanes = await ev(`(()=>{for(let lane=1;lane<=4;lane++){const sw=document.querySelector('.tl-cam-track[data-lane="'+lane+'"] .swatch.cam-lock'); if(sw&&sw.dataset.lock==='1') sw.click();} window._refreshAll(); return [...document.querySelectorAll('.tl-cam-track')].filter(r=>['1','2','3','4'].includes(r.dataset.lane)).map(r=>({lane:r.dataset.lane,locked:r.classList.contains('lane-locked'),lock:r.querySelector('.swatch.cam-lock')?.dataset.lock}));})()`);
  ok(unlockedLanes.length === 4 && unlockedLanes.every(x => x.lock === '0' && !x.locked),
    'Z1b 兼容旧拖动用例：点 F1–F4 表头色块解除默认锁拖动（变空心✓，轨道去 lane-locked）', JSON.stringify(unlockedLanes));

  // ══════════════════════════════════════════════════════════════════
  mark('R2-start');
  // R2 · 6-2 朝向滑杆：相机节点必须被禁用 + 文案指向发射角（不许静默）
  // ══════════════════════════════════════════════════════════════════
  const faceSel = '#camFreeFacing';
  const faceExists = await ev(`(()=>!!document.querySelector('${faceSel}'))()`);
  ok(faceExists === true, 'R2-0 前置：朝向滑杆 #camFreeFacing 存在', String(faceExists));

  // —— 选中动作节点：滑杆必须可用（负控制，防止「一律禁用」冒充修复）——
  const selAct = await ev(`(()=>{
    window._selectNode(${JSON.stringify(setup && setup.actId)}, 'A');
    window._refreshAll();
    const el = document.querySelector('${faceSel}');
    const box = document.querySelector('#camFreeFacingVal');
    return { disabled: el ? el.disabled : null, val: box ? box.textContent : null };
  })()`);
  ok(selAct && selAct.disabled === false,
    'R2-1 【6-2】选中动作节点时朝向滑杆可用（负控制：不能一律禁用）', JSON.stringify(selAct));

  // —— 选中 rig 节点：必须禁用 + 值清空 + 文案说明 ——
  // ★ 判别力前置：先给动作节点写一个确定的 facing（90°），刷新后滑杆应显示 90；
  //   再切到 rig 节点，若滑杆仍显示 90 ⇒ 说明 rig 分支提前 return、连回显都没刷。
  //   不这么做的话「（未设）」会因为上一节点也没有 facing 而巧合通过（第一版就踩了）。
  const faceBefore = await ev(`(()=>{
    const p = window._cutPlayer;
    p.setNodeFacing(${JSON.stringify(setup && setup.actId)}, 90 * Math.PI / 180);
    window._selectNode(${JSON.stringify(setup && setup.actId)}, 'A');
    window._refreshAll();
    const box = document.querySelector('#camFreeFacingVal');
    return { val: box ? box.textContent.trim() : null };
  })()`);
  ok(faceBefore && /90/.test(faceBefore.val || ''),
    'R2-pre 前置：动作节点 facing=90° 时滑杆回显 90（否则下面 R2-3 无判别力）', JSON.stringify(faceBefore));

  const selRig = await ev(`(()=>{
    window._selectNode(${JSON.stringify(setup && setup.rigId)}, null);
    window._refreshAll();
    const el = document.querySelector('${faceSel}');
    const elEnd = document.querySelector('#camFreeFacingEnd');
    const box = document.querySelector('#camFreeFacingVal');
    return {
      disabled: el ? el.disabled : null,
      disabledEnd: elEnd ? elEnd.disabled : null,
      val: box ? box.textContent.trim() : null,
      // 提示文案：取自由机位区块内所有可见文本，判关键词
      secText: (document.querySelector('#camFreeDist')?.closest('.cam-section')?.innerText || '').slice(0, 400),
    };
  })()`);
  ok(selRig && selRig.disabled === true,
    'R2-2 【6-2】选中 rig 节点时朝向滑杆 disabled（现可拖但 setNodeFacing 返回 false ⇒ 静默无效）', JSON.stringify(selRig && selRig.disabled));
  ok(selRig && !/90/.test(selRig.val || ''),
    'R2-3 【6-2】rig 节点不残留上一节点的滑杆回显（原 rig 分支提前 return ⇒ 滑杆停在 90°）', JSON.stringify(selRig && selRig.val));
  // ★ rig 的朝向由「运镜轨迹」决定，cut 的机位方位由「发射角」决定 —— 两类相机节点文案必须不同。
  //   手册 6-2 原文只写「相机朝向由发射角决定」，对 rig 节点是错的（rig 根本不读 azimuth/launchAz），
  //   照抄会把用户引到一个改了也没用的控件上。这里分别断言。
  ok(selRig && /运镜轨迹/.test(selRig.secText || '') && !/发射角/.test(selRig.secText || ''),
    'R2-4 【6-2】rig 节点文案指向「运镜轨迹」而非「发射角」（rig 不读 azimuth/launchAz）', JSON.stringify((selRig && selRig.secText || '').slice(0, 160)));

  // —— 选中 cut 副本：同样必须禁用（setNodeFacing 对任何相机轨节点都拒绝）——
  const copyId = setup && setup.copies && setup.copies[0] && setup.copies[0].id;
  const selCopy = await ev(`(()=>{
    window._selectNode(${JSON.stringify(copyId)}, null);
    window._refreshAll();
    const el = document.querySelector('${faceSel}');
    const secText = (document.querySelector('#camFreeDist')?.closest('.cam-section')?.innerText || '').slice(0, 400);
    return { disabled: el ? el.disabled : null, secText };
  })()`);
  ok(selCopy && selCopy.disabled === true,
    'R2-5 【6-2】选中 cut 副本时朝向滑杆 disabled（相机轨节点一律不写 facing）', JSON.stringify(selCopy && selCopy.disabled));
  ok(selCopy && /发射角/.test(selCopy.secText || ''),
    'R2-5b 【6-2】cut 副本的文案指向发射角（cut 的机位方位由 azimuth/launchAz 决定）', JSON.stringify((selCopy && selCopy.secText || '').slice(0, 160)));
  ok(selCopy && !/写回：\?/.test(selCopy.secText || ''),
    'R2-6 【6-2】相机节点不显示「✓ 写回：?「undefined」」（nodeCharacterId 返回 null 时原文案崩坏）', JSON.stringify((selCopy && selCopy.secText || '').slice(0, 160)));

  // —— 发射角控件在相机节点选中时必须仍可用（修法不能把入口也锁死）——
  const launchOk = await ev(`(()=>{
    const a = document.querySelector('#camLaunchAbs');
    const rel = document.querySelector('#camLaunchRel');
    return { abs: a ? a.disabled : null, rel: rel ? rel.disabled : null };
  })()`);
  ok(launchOk && launchOk.abs === false,
    'R2-7 【6-2】相机节点选中时发射角滑杆仍可写（禁用的是朝向，不是整个区块）', JSON.stringify(launchOk));

  // ══════════════════════════════════════════════════════════════════
  mark('R1-start');
  // R1 · 1-4 时间轴相机块拖拽（真实鼠标，多次小步移动）
  // ══════════════════════════════════════════════════════════════════
  await ev(`(()=>{ window._selectNode(null, null); window._refreshAll(); return true; })()`);
  await sleep(200);

  const geo = await ev(`(()=>{
    const els = Array.from(document.querySelectorAll('.tl-node.cat-camera'));
    const el = els.find(e => e.dataset.nodeId === ${JSON.stringify(copyId)});
    if (!el) return { missing: true, count: els.length };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const body = el.parentElement;
    const p = window._cutPlayer;
    const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
    // 命中测试：点不到元素时「拖不动」会被误判成「功能没实现」
    const hit = document.elementFromPoint(cx, cy);
    return {
      x: cx, y: cy,
      w: Math.round(r.width), h: Math.round(r.height),
      inView: r.top >= 0 && r.bottom <= window.innerHeight,
      hitIsEl: !!hit && (hit === el || el.contains(hit)),
      hitCls: hit ? String(hit.className || hit.tagName) : null,
      bodyW: body ? body.clientWidth : 0,
      total: p.getTotalDuration(),
      time: p.findNode(${JSON.stringify(copyId)})?.time,
      cursor: getComputedStyle(el).cursor,
    };
  })()`);
  ok(geo && !geo.missing, 'R1-0 前置：时间轴里能找到该相机块', JSON.stringify(geo));
  ok(geo && geo.hitIsEl === true,
    'R1-0b 前置：该坐标确实命中相机块（否则"拖不动"是坐标问题，不是功能问题）', JSON.stringify(geo && { x: geo.x, y: geo.y, inView: geo.inView, hitCls: geo.hitCls, hitIsEl: geo.hitIsEl }));
  const pxPerSec = (geo && geo.bodyW > 0 && geo.total > 0) ? geo.bodyW / geo.total : 0;
  ok(pxPerSec > 0, 'R1-1 前置：pxPerSec 可算（否则拖拽断言无意义）', JSON.stringify({ bodyW: geo && geo.bodyW, total: geo && geo.total }));

  // 真实拖拽：按下 → 5 次 +20px → 松开。总位移 100px。
  const SX = geo ? geo.x : 0, SY = geo ? geo.y : 0;
  const disp = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', {
    type, x, y, button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 0, ...extra,
  });
  await disp('mousePressed', SX, SY);
  for (let i = 1; i <= 5; i++) { await disp('mouseMoved', SX + i * 20, SY); await sleep(60); }
  await disp('mouseReleased', SX + 100, SY);
  await sleep(500);

  const after = await ev(`(()=>{
    const p = window._cutPlayer;
    const n = p.findNode(${JSON.stringify(copyId)});
    const act = p.findNode(${JSON.stringify(setup && setup.actId)});
    const others = p.cameraTrack.nodes.filter(x => x.id !== ${JSON.stringify(copyId)}).map(x => ({ id:x.id, time:x.time }));
    return { time: n ? n.time : null, actTime: act ? act.time : null, others, sel: window.__selId || null };
  })()`);

  const expDelta = pxPerSec > 0 ? 100 / pxPerSec : null;
  const gotDelta = after && after.time != null && geo && geo.time != null ? +(after.time - geo.time).toFixed(3) : null;
  ok(expDelta != null && gotDelta != null && Math.abs(gotDelta - expDelta) <= 0.25,
    'R1-2 【1-4】拖 100px 后副本 time 增量 == 100/pxPerSec（现零拖拽实现 ⇒ 增量 0）',
    JSON.stringify({ expect: expDelta && +expDelta.toFixed(3), got: gotDelta, geo: { x: SX, y: SY, w: geo && geo.w }, after: after && after.time }));

  // 放大 bug：若 onDrag 把「累计位移」当「增量」，5 次移动会累加 20+40+60+80+100 = 300px 的量
  // ★ 必须先证明「拖拽真的生效」——否则 got=0 会让这条恒真（第一版就这样假绿了）
  const amplified = pxPerSec > 0 ? 300 / pxPerSec : null;
  ok(gotDelta != null && gotDelta > 0.01 && Math.abs(gotDelta - (amplified || 0)) > 0.35,
    'R1-3 【1-4】拖拽真的生效，且不是「累计当增量」的放大实现（否则 100px 会写成 300px 的量）',
    JSON.stringify({ amplified: amplified && +amplified.toFixed(3), got: gotDelta }));

  // 拖副本不得回写来源动作（setNodeTime 单源语义）
  ok(gotDelta != null && gotDelta > 0.01 && after && Math.abs((after.actTime ?? -999) - 1.0) < 0.001,
    'R1-4 【1-4】拖副本不回写来源动作 time（setNodeTime 语义：副本独立）', JSON.stringify({ got: gotDelta, actTime: after && after.actTime }));

  // 其他相机节点不得被带动
  const othersChanged = after && after.others ? after.others.filter(o => Math.abs(o.time - (setup.lanes.find(l => l.id === o.id) || {}).time) > 0.001) : null;
  ok(gotDelta != null && gotDelta > 0.01 && Array.isArray(othersChanged) && othersChanged.length === 0,
    'R1-5 【1-4】拖一个副本，其他机位节点零变化', JSON.stringify({ got: gotDelta, changed: othersChanged }));

  // —— R1-6/7 共享骨架的语义：onDrag 必须收**增量**，不能收累计 ——
  // 证据动机：attachNodeDrag 7826 的 dx 是相对 startX 的累计值，而动作块回调写的是
  //   n.time = n.time + deltaSec ⇒ 若传累计，5 次 20px 的移动会被累加成 20+40+60+80+100=300px。
  // 这条不能靠读代码下结论：真实 mousemove 频率、<3px 过滤都会改变放大倍数，必须实测。
  await ev(`(()=>{ window._selectNode(null, null); window._refreshAll(); return true; })()`);
  await sleep(200);
  const ageo = await ev(`(()=>{
    // 动作块**没有 dataset.nodeId**（只有相机块设了）⇒ 用 title 前缀定位（title = label + ' @…'）
    const el = Array.from(document.querySelectorAll('.tl-node')).find(e => e.title && e.title.indexOf('wave @') === 0);
    if (!el) return { missing: true, all: Array.from(document.querySelectorAll('.tl-node')).map(e => e.title || e.dataset.nodeId).slice(0, 8) };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const p = window._cutPlayer;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
             w: Math.round(r.width), bodyW: el.parentElement.clientWidth,
             total: p.getTotalDuration(), time: p.findNode(${JSON.stringify(setup && setup.actId)})?.time };
  })()`);
  ok(ageo && !ageo.missing, 'R1-6 前置：时间轴里能找到来源动作块', JSON.stringify(ageo));
  if (ageo && !ageo.missing) {
    const aPps = ageo.bodyW / ageo.total;
    const AX = ageo.x, AY = ageo.y;
    await disp('mousePressed', AX, AY);
    for (let i = 1; i <= 5; i++) { await disp('mouseMoved', AX + i * 20, AY); await sleep(60); }
    await disp('mouseReleased', AX + 100, AY);
    await sleep(400);
    const aAfter = await ev(`(()=>{ const n = window._cutPlayer.findNode(${JSON.stringify(setup && setup.actId)}); return n ? n.time : null; })()`);
    const aDelta = (aAfter != null && ageo.time != null) ? +(aAfter - ageo.time).toFixed(3) : null;
    const aExp = +(100 / aPps).toFixed(3);
    const aAmp = +(300 / aPps).toFixed(3);
    ok(aDelta != null && Math.abs(aDelta - aExp) <= 0.3,
      'R1-6 【1-4】动作块拖 100px → time 增量 == 100/pxPerSec（累计当增量会放大到 ~3 倍）',
      JSON.stringify({ expect: aExp, amplified: aAmp, got: aDelta }));
  } else {
    ok(false, 'R1-6 【1-4】动作块拖拽实测（前置失败，无法验证）', '');
  }

  // ══════════════════════════════════════════════════════════════════
  mark('R3-start');
  // R3 · 6-3 汇流成员：动态多选 + 存量编辑
  // ══════════════════════════════════════════════════════════════════
  const m3 = await ev(`(()=>{
    const sel = document.querySelector('#camConvergeGroup');
    if (!sel) return { missing: true };
    const opts = Array.from(sel.options).map(o => ({ v:o.value, t:o.textContent.trim() }));
    return { opts, multiple: sel.multiple, size: sel.size };
  })()`);
  ok(m3 && !m3.missing, 'R3-0 前置：#camConvergeGroup 存在', JSON.stringify(m3 && m3.missing ? m3 : 'ok'));
  // 现有两轨（A/B）时至少要有 A、B 两项可独立选择
  ok(m3 && m3.opts && m3.opts.some(o => o.v === 'A') && m3.opts.some(o => o.v === 'B'),
    'R3-1 【6-3】成员选项按 tracks 动态生成（现在只有写死的 all / A,B 两个 value）',
    JSON.stringify(m3 && m3.opts && m3.opts.map(o => o.v)));
  ok(m3 && m3.multiple === true,
    'R3-2 【6-3】成员控件支持多选（单选做不出 A+C 这类组合）', JSON.stringify(m3 && m3.multiple));

  // —— 存量回显：选中汇流节点 → A、B 选中，all 不选（不把 A,B 归一成 all）——
  const m3b = await ev(`(()=>{
    const p = window._cutPlayer;
    const conv = p.cameraTrack.nodes.find(n => n.type === 'group' || n.type === 'converge');
    if (!conv) return { missing: true };
    window._selectNode(conv.id, null); window._refreshAll();
    const sel = document.querySelector('#camConvergeGroup');
    return { convId: conv.id, group: conv.group,
             sel: Array.from(sel.selectedOptions || []).map(o => o.value) };
  })()`);
  ok(m3b && !m3b.missing && m3b.sel.slice().sort().join(',') === 'A,B',
    'R3-3 【6-3】存量汇流节点回显 group=A,B（原 UI 建完就再也读不到 group）', JSON.stringify(m3b && m3b.sel));
  ok(m3b && !m3b.missing && m3b.sel.indexOf('all') < 0,
    'R3-4 【6-3】回显不把 A,B 归一成 all（否则用户一进页面再退出，宏文本就变了）', JSON.stringify(m3b && m3b.sel));

  // —— 存量写回：只选 A → 走 setCameraParam 落盘 ——
  const m3c = await ev(`(()=>{
    const sel = document.querySelector('#camConvergeGroup');
    if (!sel) return { missing: true };
    for (const o of sel.options) o.selected = (o.value === 'A');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const p = window._cutPlayer;
    const n = p.findNode(${JSON.stringify(m3b && m3b.convId)});
    return { group: n ? n.group : null };
  })()`);
  ok(m3c && !m3c.missing && m3c.group === 'A',
    'R3-5 【6-3】改选单成员 → 真的落盘到节点 group=A（不是只改控件）', JSON.stringify(m3c));

  // —— 三人工程：新轨 C 必须出现在选项里；选 C→A（点击顺序反）输出按 tracks 顺序 ——
  const m3d = await ev(`(()=>{
    const p = window._cutPlayer;
    p.addTrack('hero', [0, 15, -6]);
    window._refreshAll();
    const sel = document.querySelector('#camConvergeGroup');
    const vals = Array.from(sel.options).map(o => o.value);
    // 故意先点 C 再点 A，验证输出按 tracks 顺序而不是点击顺序
    for (const o of sel.options) o.selected = (o.value === 'C' || o.value === 'A');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const n = p.findNode(${JSON.stringify(m3b && m3b.convId)});
    const members = p._convergeMemberIds(n);
    return { vals, group: n ? n.group : null, members };
  })()`);
  ok(m3d && m3d.vals && m3d.vals.indexOf('C') >= 0,
    'R3-6 【6-3】三人工程时轨道 C 自动出现在成员选项里（原写死只有 all / A,B）', JSON.stringify(m3d && m3d.vals));
  ok(m3d && m3d.group === 'A,C',
    'R3-7 【6-3】选 A+C 后 group=A,C 且按 tracks 顺序（点击顺序不影响产物）', JSON.stringify(m3d && { group: m3d.group, members: m3d.members }));
  ok(m3d && Array.isArray(m3d.members) && m3d.members.join(',') === 'A,C',
    'R3-8 【6-3】判定侧 _convergeMemberIds 读到的就是 A,C（UI 与判定同源）', JSON.stringify(m3d && m3d.members));

  // ══════════════════════════════════════════════════════════════════
  mark('R4-start');
  // R4 · 6-4 时间输入归属（【第16轮改判】编辑器写回语义，实证见下）
  // ══════════════════════════════════════════════════════════════════
  const m4 = await ev(`(()=>{
    const p = window._cutPlayer;
    const before = p.cameraTrack.nodes.map(n => ({ id:n.id, time:n.time }));
    const el = document.querySelector('#camRigTime');
    if (!el) return { missing: true };
    // 选中 rig 节点后改时间输入框的值并派发 input/change —— 若它写存量节点，time 会变
    window._selectNode(${JSON.stringify(setup && setup.rigId)}, null);
    el.value = '99';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const after = p.cameraTrack.nodes.map(n => ({ id:n.id, time:n.time }));
    const changed = after.filter((n, i) => Math.abs(n.time - (before[i] || {}).time) > 0.001);
    return { changed, count: before.length };
  })()`);
  // 【第16轮·R4-1 改判】产品真相：#camRigTime 是「回显+写回」编辑器，三处证据自洽——
  //   ① syncRigEditorFromNode（cut-player.html:3494）选中即回显 node.time；
  //   ② bindRigEditorWriteback（:3523，init :4281 接线）onchange 经 rigAmpEditTarget 护栏
  //      调 player.setCameraParam(node.id,'time',v) + refreshAll；
  //   ③ cam-param-guard.js:90 公共白名单含 time。
  //   旧断言「不写存量节点」是 6-4 工单时代的过时观测。本轮实跑（5099 端口副本）：
  //   changed=[{id:<rigId>, time:99}] —— 写回真实发生。
  const rigId = setup && setup.rigId;
  ok(m4 && !m4.missing && Array.isArray(m4.changed) && m4.changed.length === 1
     && m4.changed[0].id === rigId
     && Math.abs(m4.changed[0].time - 99) < 0.001,
    'R4-1 【6-4·第16轮改判】「时间」输入框是 rig 编辑器：选中后改值写回该节点 time（bindRigEditorWriteback → setCameraParam）',
    JSON.stringify(m4) + ' 期望 id=' + rigId);

  // —— R4-2/3 相机节点的 duration 编辑入口（6-4 的**真实**缺口）——
  // 手册 6-4 问的是「时间输入写到哪」：第16轮改判——它是 rig 编辑器（R4-1 写回已实证）。
  // 但同一区块还有真缺口：动作块有 .tl-resize-handle 可改 duration，相机块**没有**
  //   ⇒ 建完的镜头时长永远改不了（只能删了重建）——与 6-3「group 建完改不了」同构。
  // ★ 但手柄不能一律给：duration 在 camera_cut / camera_setup 的静态路径里**无消费者**
  //   （hardCut 瞬时），给了就是假可供性（拖长后画面毫无变化）。故测 rig 节点（真消费）
  //   与静态 cut 副本（必须没有）两个方向。
  const h4 = await ev(`(()=>{
    const el = Array.from(document.querySelectorAll('.tl-node.cat-camera')).find(e => e.dataset.nodeId === ${JSON.stringify(setup && setup.rigId)});
    if (!el) return { missing: true, all: Array.from(document.querySelectorAll('.tl-node.cat-camera')).map(e => e.dataset.nodeId) };
    el.scrollIntoView({ block: 'center', inline: 'center' });   // 【第 11 轮 J-05】R4-3 与 R4-4 同款：先滚入视口再做命中校验
    const h = el.querySelector('.tl-resize-handle');
    const r = h ? h.getBoundingClientRect() : null;
    const x = r ? Math.round(r.left + r.width / 2) : null, y = r ? Math.round(r.top + r.height / 2) : null;
    const hit = x != null ? document.elementFromPoint(x, y) : null;
    // 【第 11 轮 J-06】pxPerSec 紧贴本次拖拽采样（R1 的采样与 R4 之间 total/body 会变 ⇒ 期望漂移）
    const body = el.parentElement;
    const p4 = window._cutPlayer;
    const tot4 = p4.getTotalDuration();
    const w4 = body ? body.clientWidth : 0;
    return { has: !!h, x, y,
             w: r ? Math.round(r.width) : null,
             hitIsHandle: !!(hit && hit.classList && hit.classList.contains('tl-resize-handle')),
             hitCls: hit ? String(hit.className || hit.tagName) : null,
             dur: window._cutPlayer.findNode(${JSON.stringify(setup && setup.rigId)}).duration,
             pps4: (w4 > 0 && tot4 > 0) ? w4 / tot4 : 0,
             semantics: window._hasDurationSemantics(window._cutPlayer.findNode(${JSON.stringify(setup && setup.rigId)})) };
  })()`);
  ok(h4 && h4.has === true,
    'R4-2 【6-4】rig 相机块有 duration 拉伸手柄（动作块有、相机块原本没有 ⇒ 时长建完改不了）', JSON.stringify(h4));
  ok(h4 && h4.semantics === true,
    'R4-2b 【6-4】rig 的 duration 语义判定为真（camera_rig 无条件读 action.duration）', JSON.stringify(h4 && h4.semantics));

  // 反向控制（第275轮 L4fix·缺口② 主靶）：纯 isMovement 副本（walk 运动源、无 End/rig/relation）
  // duration 零消费（只走 hardCut）⇒ 不得有手柄。旧 OR 门 isMove||hasEnd||hasRig||relation 对
  // 本格放行 = 假可供性；修复后门与消费矩阵同构（orbital 是 (End||rig)&&isMovement 的 AND 门）。
  const h4c = await ev(`(()=>{
    const el = Array.from(document.querySelectorAll('.tl-node.cat-camera')).find(e => e.dataset.nodeId === ${JSON.stringify(setup && setup.moveCopyId)});
    if (!el) return { missing: true };
    const n = window._cutPlayer.findNode(${JSON.stringify(setup && setup.moveCopyId)});
    return { has: !!el.querySelector('.tl-resize-handle'),
             dur: n ? n.duration : null,
             semantics: window._hasDurationSemantics(n),
             type: n ? n.type : null, isMovement: n ? !!n.isMovement : null, rig: n ? (n.rig || null) : null };
  })()`);
  ok(h4c && h4c.has === false && h4c.semantics === false,
    'R4-2c 【6-4】纯 isMovement 副本**不得**有手柄（无 End/rig/relation ⇒ 执行层 duration 零消费 ⇒ 拖长是假可供性）', JSON.stringify(h4c));

  // 反向控制（保留格）：静态 cut 副本（无 isMovement/rig/End/relation）duration 无消费者 ⇒ 不得有手柄
  const h4d = await ev(`(()=>{
    const el = Array.from(document.querySelectorAll('.tl-node.cat-camera')).find(e => e.dataset.nodeId === ${JSON.stringify(copyId)});
    if (!el) return { missing: true };
    const n = window._cutPlayer.findNode(${JSON.stringify(copyId)});
    return { has: !!el.querySelector('.tl-resize-handle'),
             dur: n ? n.duration : null,
             semantics: window._hasDurationSemantics(n),
             type: n ? n.type : null, isMovement: n ? !!n.isMovement : null, rig: n ? (n.rig || null) : null };
  })()`);
  ok(h4d && h4d.has === false && h4d.semantics === false,
    'R4-2d 【6-4】静态 cut 副本**不得**有手柄（hardCut 读不到 duration ⇒ 拖长是假可供性）', JSON.stringify(h4d));

  // 【第 11 轮 J-05/J-06】守卫补 hitIsHandle（遮挡时 mousedown 打在覆盖物上、拖拽不启动，
  // 旧口径把「探针点空了」误报成「功能坏了」got 2）；pxPerSec 用紧贴采样的 pps4
  if (h4 && h4.has && h4.hitIsHandle && h4.pps4 > 0) {
    await disp('mousePressed', h4.x, h4.y);
    for (let i = 1; i <= 5; i++) { await disp('mouseMoved', h4.x + i * 20, h4.y); await sleep(60); }
    await disp('mouseReleased', h4.x + 100, h4.y);
    await sleep(400);
    const d4 = await ev(`(()=>{ const n = window._cutPlayer.findNode(${JSON.stringify(setup && setup.rigId)}); return n ? n.duration : null; })()`);
    const expD = +((h4.dur || 0) + 100 / h4.pps4).toFixed(1);
    ok(d4 != null && Number.isFinite(d4) && Math.abs(d4 - expD) <= 0.35,
      'R4-3 【6-4】拖相机手柄 100px → duration 增量 == 100/pxPerSec 且值有限',
      JSON.stringify({ before: h4.dur, expect: expD, got: d4, pps4: h4.pps4 }));
  } else {
    ok(false, 'R4-3 【6-4】相机手柄拖拽（前置失败：无手柄/手柄被遮挡/pxPerSec 不可算）', JSON.stringify(h4));
  }

  // —— R4-6 数据层护栏：setNodeDuration 必须拒绝非有限值，且不改动原值 ——
  //    为什么单独测：UI 侧 Math.max(0.2, …) 会掩盖非法值，护栏一旦被删，
  //    任何将来新加的调用点都能再次写出 Infinity（R4-5 只覆盖当前这一条路径）。
  const g6 = await ev(`(()=>{
    const p = window._cutPlayer;
    const id = ${JSON.stringify(setup && setup.rigId)};
    const before = p.findNode(id).duration;
    const r = [p.setNodeDuration(id, Infinity), p.setNodeDuration(id, NaN), p.setNodeDuration(id, 0), p.setNodeDuration(id, -1)];
    return { before, after: p.findNode(id).duration, allNull: r.every(x => x === null), raw: r.map(x => x === null ? 'null' : typeof x) };
  })()`);
  ok(g6 && g6.allNull === true && Math.abs(g6.after - g6.before) < 1e-9,
    'R4-6 【D-22】setNodeDuration 拒绝 Infinity/NaN/0/负数且不改动原值（数据层护栏）', JSON.stringify(g6));

  // —— R4-4 动作块手柄：同一根因（move 里读 body.clientWidth，而 renderTimeline 已重建 DOM）——
  const h4b = await ev(`(()=>{
    const el = Array.from(document.querySelectorAll('.tl-node')).find(e => e.title && e.title.indexOf('walk @') === 0);
    // 靶改用 walk 块：wave 块(1.0-3.0s) 与 walk 块(2.5-4.5s) 时间重叠，wave 的右缘手柄被后渲染的 walk 节点覆盖
    //   （属独立的 UI 遮挡问题，已登记 D-24），与本断言要验的 D-22「pps 一次算定」是两个口径。
    if (!el) return { missing: true };
    // 【P260 判据补足】原实现直接取 getBoundingClientRect 就点：取样点被别的节点占据时拖拽从未开始，
    //   断言只报「duration 没变」，把「探针点空了」误报成「功能坏了」。加两道前置：滚入视口 + 命中校验。
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
    const h = el.querySelector('.tl-resize-handle');
    const r = h ? h.getBoundingClientRect() : null;
    const x = r ? Math.round(r.left + r.width / 2) : null, y = r ? Math.round(r.top + r.height / 2) : null;
    const hit = x != null ? document.elementFromPoint(x, y) : null;
    // 【第 11 轮 J-06】紧贴采样：R1 的 pxPerSec 与此处之间 total/body 已变（R4-1~R4-3 步骤动过节点）
    const body = el.parentElement;
    const p4b = window._cutPlayer;
    const tot4b = p4b.getTotalDuration();
    const w4b = body ? body.clientWidth : 0;
    return { has: !!h, x, y,
             hitIsHandle: !!(hit && hit.classList && hit.classList.contains('tl-resize-handle')),
             hitTag: hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : null,
             inView: y != null && y > 0 && y < innerHeight,
             pps4b: (w4b > 0 && tot4b > 0) ? w4b / tot4b : 0,
             dur: window._cutPlayer.findNode(${JSON.stringify(setup && setup.walkId)}).duration };
  })()`);
  if (h4b && h4b.has && h4b.hitIsHandle && h4b.inView && h4b.x != null && h4b.pps4b > 0) {
    await disp('mousePressed', h4b.x, h4b.y);
    for (let i = 1; i <= 5; i++) { await disp('mouseMoved', h4b.x + i * 20, h4b.y); await sleep(60); }
    await disp('mouseReleased', h4b.x + 100, h4b.y);
    await sleep(400);
    const d4b = await ev(`(()=>{ const n = window._cutPlayer.findNode(${JSON.stringify(setup && setup.walkId)}); return { dur: n ? n.duration : null, total: window._cutPlayer.getTotalDuration() }; })()`);
    ok(d4b && Number.isFinite(d4b.total),
      'R4-5 【D-22】拖 handle 后总时长仍有限（Infinity ⇒ 标尺/泳道 for 循环永真 ⇒ 整个 UI 主线程死锁）',
      JSON.stringify(d4b && { total: d4b.total, dur: d4b.dur }));
    const expD2 = +((h4b.dur || 0) + 100 / h4b.pps4b).toFixed(1);
    ok(d4b && Number.isFinite(d4b.dur) && Math.abs(d4b.dur - expD2) <= 0.35,
      'R4-4 【6-4】动作块手柄同一语义：拖 100px → duration 增量 == 100/pxPerSec〔靶=walk 块，避开与 wave 块的时间重叠遮挡（D-24）；pps 紧贴采样（J-06）〕',
      JSON.stringify({ before: h4b.dur, expect: expD2, got: d4b && d4b.dur, pps4b: h4b.pps4b }));
  } else {
    ok(false, 'R4-4 【6-4】动作块手柄拖拽（前置失败）', JSON.stringify(h4b));
  }

  // ══════════════════════════════════════════════════════════════════
  mark('R5-start');
  // R5 · 7-3 lane 文案统一
  // ══════════════════════════════════════════════════════════════════
  const m5 = await ev(`(()=>{
    // 时间轴轨道名
    const heads = Array.from(document.querySelectorAll('.tl-track-head, .tl-track-head *'))
      .map(e => (e.textContent || '').trim()).filter(t => /镜头|机位|F\\d/.test(t));
    // 汇流图泳道名：展开汇流图后读 SVG text
    const btn = document.querySelector('#expandFlowBtn');
    if (btn && !window._flowExpanded) btn.click();
    const svgTexts = Array.from(document.querySelectorAll('#flowSvg text, svg text'))
      .map(t => (t.textContent || '').trim()).filter(t => /镜头|机位/.test(t));
    return { heads: [...new Set(heads)].slice(0, 12), svgTexts: [...new Set(svgTexts)].slice(0, 12) };
  })()`);
  ok(m5 && m5.heads && m5.heads.length > 0, 'R5-0 前置：能读到时间轴轨道名', JSON.stringify(m5 && m5.heads));
  const lane0Names = [];
  if (m5 && m5.heads) m5.heads.forEach(t => { if (/镜头/.test(t) && !/F\d/.test(t)) lane0Names.push(t); });
  if (m5 && m5.svgTexts) m5.svgTexts.forEach(t => { if (/镜头/.test(t) && !/F\d/.test(t)) lane0Names.push(t); });
  const uniq = [...new Set(lane0Names.map(s => s.replace(/^🎥\s*/, '')))];
  ok(uniq.length <= 1,
    'R5-1 【7-3】lane 0 在时间轴与汇流图同名（现在「自由镜头」vs「🎥 镜头」两种）',
    JSON.stringify({ uniq, heads: m5 && m5.heads, svg: m5 && m5.svgTexts }));
  ok(!(m5 && m5.svgTexts || []).some(t => /^F0/.test(t)),
    'R5-2 【7-3】不出现 F0（0 号不是 F 层，是自由镜头）', JSON.stringify(m5 && m5.svgTexts));

  ok(exs.length === 0, 'Z9 全程无运行时异常', JSON.stringify(exs.slice(0, 5)));

  clearTimeout(dog);
  dump(null);
  ws.close();
  try { edge.kill(); } catch (e) {}
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  // FATAL 也要把已积累的断言吐出来：否则「死锁」与「断言红」在输出上不可区分
  console.log(JSON.stringify({ pass, fail, failures, fatal: String((e && e.message) || e) }, null, 2));
  try { if (EDGE_PROC) EDGE_PROC.kill(); } catch (e2) {}
  process.exit(3);
});
