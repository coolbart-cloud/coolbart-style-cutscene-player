/**
 * P246C-multicam — 多镜头（F1~F4 副本）播放层与六方面板打通判据（第246轮·只读审计）
 *
 * 目的：回答「代码层面是否真的能实现想要的效果」，并把结论分成三层：
 *   甲 编辑层：四副本是否携带 copyOf/lane，宏对象是否搬运
 *   乙 编译层：事件里还在不在（不在 ⇒ 执行层对「这是哪条机位、属于谁」全盲）
 *   丙 播放层：四个独立镜头是否真的各自生效；同刻是否 F4>F3>F2>F1；来源失效是否停播
 *
 * 另附 丁 面板层：四个渲染面是否显示机位标识（F1~F4）
 *
 * 判据口径：
 *   · 「真的生效」不看字段值，看**相机世界坐标/视场**在 seek 后的实测变化（跨到 cinematic.js）
 *   · 同刻覆盖用「逐层删除高 lane 后回落到下一层」证明严格序，而不是只看最后一次
 *   · 面板缺失用「容器 textContent 里有没有 F1~F4」直接断言，不用推断
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9438;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};
const near = (a, b, eps = 0.02) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= eps;

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(os.tmpdir(), 'voxel-edge-c-' + PORT)}`,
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

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.cameraTrack))()');
  ok(ready === true, 'A0 页面就绪', String(ready));
  if (ready !== true) {
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
    edge.kill(); process.exit(1);
  }

  // ══════════ 造数据：2 人 + 汇流镜头 + 四副本（时间错开 2/3/4/5）══════════
  const setup = await ev(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p.tailDuration = null;
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
    if (Array.isArray(p.effects)) p.effects.length = 0;
    p.addTrack('hero', [-4, 15, 0]);
    p.addTrack('hero', [4, 15, 0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:1.0 }, 1.0);
    const inRange = p.isConvergeAction('A', act);
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (!r.ok) { copies.push({ lane, err: r.reason }); continue; }
      p.setCameraParam(r.node.id, 'shotType', 'WIDE');
      p.setCameraParam(r.node.id, 'distance', 4 + (lane - 1) * 3);
      r.node.time = 2 + (lane - 1);
      copies.push({ lane, id: r.node.id, dist: 4 + (lane - 1) * 3, time: r.node.time });
    }
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return { actId: act.id, inRange, copies };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4 && setup.copies.every(c => c.id),
    'A1 四个副本全部建成（createCopy 返回 ok）', JSON.stringify(setup && setup.copies));
  ok(setup && setup.inRange === true, 'A2 来源动作在汇流范围内（前置成立，否则后续无意义）', String(setup && setup.inRange));

  // ══════════ 甲 编辑层：宏对象搬运 copyOf / lane ══════════
  const macro = await ev(`(()=>{
    const p = window._cutPlayer;
    const m = p._buildPlayMacro();
    return (m.camera||[]).map(e=>({ time:e.time, type:e.type, lane:e.lane, copyOf:e.copyOf, dist:e.distance }));
  })()`);
  const mc = (macro || []).filter(e => e.type === 'cut');
  ok(Array.isArray(mc) && mc.length === 4, 'A3 播放宏里 4 条 cut（副本全部进入播放数据）', JSON.stringify(mc));
  ok(mc.length === 4 && mc.every((e, i) => e.lane === i + 1 && !!e.copyOf),
    'A4 宏 entry 逐条携带 lane=1..4 与 copyOf（B2 的八段链路在这一段成立）', JSON.stringify(mc.map(e => [e.lane, !!e.copyOf])));

  // ══════════ 乙 编译层：事件是否还认识「机位」══════════
  const tl = await ev(`(async()=>{
    const p = window._cutPlayer;
    const ms = await import('./js/macro-system.js?v=202612292140');
    const evs = ms.macroToTimeline(p._buildPlayMacro());
    return evs.filter(e=>String(e.action&&e.action.type||'').startsWith('camera_'))
      .map(e=>({ time:e.time, type:e.action.type, dist:e.action.distance,
                 hasCopyOf:Object.prototype.hasOwnProperty.call(e.action,'copyOf'),
                 hasLane:Object.prototype.hasOwnProperty.call(e.action,'lane') }));
  })()`);
  ok(Array.isArray(tl) && tl.length === 5, 'B1 编译出 1 converge + 4 cut（数量对）', JSON.stringify(tl && tl.length));
  const cuts = (tl || []).filter(e => e.type === 'camera_cut');
  ok(cuts.length === 4 && cuts.every(e => e.hasCopyOf === true),
    'B2 【已修·B7】camera_cut 事件**携带 copyOf** ⇒ 执行层能判副本归属与失效', JSON.stringify(cuts.map(e => e.hasCopyOf)));
  ok(cuts.length === 4 && cuts.every(e => e.hasLane === true),
    'B3 【已修·B7】camera_cut 事件**携带 lane** ⇒ 执行层知道自己在第几层', JSON.stringify(cuts.map(e => e.hasLane)));

  // ══════════ 丙 播放层：四个镜头是否各自生效 ══════════
  const sample = async (times) => await ev(`(()=>{
    const p = window._cutPlayer;
    const out = [];
    for (const t of ${JSON.stringify(times)}) {
      p.seek(t);
      const a = p.characterMgr && p.characterMgr.get ? p.characterMgr.get('A') : null;
      const ap = a && a.group ? a.group.position : null;
      const cp = p.camera.position;
      out.push({ t, hasA: !!ap,
        dist: ap ? Math.round(Math.hypot(cp.x-ap.x, cp.y-ap.y, cp.z-ap.z)*100)/100 : null,
        fov: p.camera.fov, driven: p._cameraDriven });
    }
    return out;
  })()`);

  const s1 = await sample([2.5, 3.5, 4.5, 5.5]);
  ok(Array.isArray(s1) && s1.every(x => x.hasA === true && x.driven === true),
    'C0 seek 后角色在场且相机被镜头事件接管（采样前置成立）', JSON.stringify(s1));
  const d = (s1 || []).map(x => x.dist);
  ok(d.length === 4 && d[0] < d[1] && d[1] < d[2] && d[2] < d[3],
    'C1 【实测】四个副本在 2/3/4/5s 各自生效：机位距离严格递增（4/7/10/13 的设定被真实执行）', JSON.stringify(d));
  ok(d.length === 4 && (d[3] - d[0]) > 6,
    'C2 四次采样跨度 > 6 格，排除「四次都在同一机位」的假通过', JSON.stringify(d));

  // —— 同刻叠放：四条全部移到 3.0s，F4 应压住 F1~F3 ——
  const sameTime = await ev(`(()=>{
    const p = window._cutPlayer;
    for (const c of p.cameraTrack.nodes.filter(n=>n.copyOf)) c.time = 3.0;
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    window._refreshAll();
    return p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>[n.lane, n.time]);
  })()`);
  ok(Array.isArray(sameTime) && sameTime.every(x => x[1] === 3),
    'C3 四条副本同刻（全部 3.0s）', JSON.stringify(sameTime));
  const s2 = await sample([3.5]);
  ok(near(s2[0].dist, d[3]), 'C4 【实测】同刻时 F4 胜出（距离 = 错开时的 F4 值）', JSON.stringify({ now: s2[0].dist, f4: d[3] }));

  const afterRm4 = await ev(`(()=>{
    const p = window._cutPlayer;
    const f4 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===4);
    const okRm = p.removeCopy(f4.id);
    window._refreshAll();
    return { okRm, left: p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>n.lane) };
  })()`);
  const s3 = await sample([3.5]);
  ok(afterRm4.okRm === true && near(s3[0].dist, d[2]),
    'C5 【实测】删 F4 ⇒ 回落到 F3（严格序，不是「随便挑一条」）', JSON.stringify({ now: s3[0].dist, f3: d[2], left: afterRm4.left }));

  const afterRm3 = await ev(`(()=>{
    const p = window._cutPlayer;
    const f3 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===3);
    const okRm = p.removeCopy(f3.id);
    window._refreshAll();
    return { okRm, left: p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>n.lane) };
  })()`);
  const s4 = await sample([3.5]);
  ok(afterRm3.okRm === true && near(s4[0].dist, d[1]),
    'C6 【实测】再删 F3 ⇒ 回落到 F2（F4>F3>F2>F1 逐层可证）', JSON.stringify({ now: s4[0].dist, f2: d[1] }));

  // —— 视场（lens）也随层切换：F1 广角 vs F2 长焦，高出者生效 ——
  const fovSame = await ev(`(()=>{
    const p = window._cutPlayer;
    const c1 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===1);
    const c2 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===2);
    p.setCameraParam(c1.id, 'lens', 'wide_spatial');
    p.setCameraParam(c2.id, 'lens', 'portrait_compression');
    window._refreshAll();
    return { f1: p.findNode(c1.id).lens, f2: p.findNode(c2.id).lens };
  })()`);
  const s5 = await sample([3.5]);
  ok(fovSame.f1 === 'wide_spatial' && fovSame.f2 === 'portrait_compression' && near(s5[0].fov, 34),
    'C7 【实测】同刻 F2(34°) 压住 F1(78°)：叠放不只切机位，视场也随层切换', JSON.stringify({ fov: s5[0].fov }));

  // —— 过肩 over 是否真的进执行层（V-02 的一项）——
  //   ★ 必须在**当前最高层的副本**上测：同刻只有最高层可见，改低层机位画面不变（这是覆盖语义，不是缺陷）。
  const overRes = await ev(`(()=>{
    const p = window._cutPlayer;
    const live = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    p.setCameraParam(live.id, 'shotType', 'ots');
    live.subject = 'A';
    const t = live.time + 0.5;
    const before = (()=>{ p.seek(t); const q=p.camera.position; return [q.x,q.y,q.z]; })();
    p.setCameraParam(live.id, 'over', 'B');
    const after = (()=>{ p.seek(t); const q=p.camera.position; return [q.x,q.y,q.z]; })();
    return { lane: live.lane, before, after, over: p.findNode(live.id).over };
  })()`);
  const dOver = (overRes && overRes.before && overRes.after)
    ? Math.hypot(overRes.after[0] - overRes.before[0], overRes.after[2] - overRes.before[2]) : 0;
  ok(overRes.over === 'B' && dOver > 1.0,
    'C8 【实测】过肩 over=B 真的改变机位（副本上的 over 不是假支持，V-02 该项可判达成）', JSON.stringify({ d: Math.round(dOver*100)/100, over: overRes.over }));

  // ══════════ 丁 监督层：来源失效是否停播 ══════════
  const outRange = await ev(`(()=>{
    const p = window._cutPlayer;
    const b = p.tracks.find(t=>t.id==='B'); b.position = [100, 15, 100];
    const copy = p.cameraTrack.nodes.find(n=>n.copyOf);
    const v = p.evaluateCopyValidity(copy);
    const m = p._buildPlayMacro();
    return { validity: v, cutInMacro: (m.camera||[]).filter(e=>e.type==='cut').length };
  })()`);
  ok(outRange.validity && outRange.validity.reason === 'out_of_range',
    'D1 来源移出汇流范围 ⇒ evaluateCopyValidity 正确判 out_of_range（判定层是好的）', JSON.stringify(outRange.validity));
  ok(outRange.cutInMacro === 0,
    'D2 【已修·B7】判 out_of_range 后，播放宏已过滤失效副本（判定结果有人消费）', String(outRange.cutInMacro));
  const stillPlays = await sample([3.5]);
  ok(stillPlays[0].driven === true && typeof stillPlays[0].dist === 'number',
    'D3 【缺口】来源已失效，副本仍照常切镜（G-07「停播」未实现）', JSON.stringify(stillPlays[0]));

  const orphan = await ev(`(()=>{
    const p = window._cutPlayer;
    const actId = p.tracks[0].nodes[0].id;
    p.removeNode(actId);
    const copy = p.cameraTrack.nodes.find(n=>n.copyOf);
    return { validity: p.evaluateCopyValidity(copy), left: p.cameraTrack.nodes.filter(n=>n.copyOf).length };
  })()`);
  ok(orphan.validity && orphan.validity.reason === 'orphan' && orphan.left === 0,
    'D4 【已修·X-4】删来源动作后副本级联删除（不再悬空）',
    JSON.stringify(orphan));

  // ══════════ 戊 面板层：四个渲染面是否显示机位标识 ══════════
  const panels = await ev(`(()=>{
    const p = window._cutPlayer;
    // 重建一条干净的四副本（前面的已删到 2 条，且来源已删）
    p.tracks.length = 0; p.cameraTrack.nodes = [];
    p.addTrack('hero', [-4,15,0]); p.addTrack('hero', [4,15,0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:1.0 }, 1.0);
    for (let lane=1; lane<=4; lane++) p.createCopy(act.id, lane);
    window._refreshAll();
    const txt = (id) => { const el=document.getElementById(id); return el ? (el.textContent||'').replace(/\\s+/g,' ') : ''; };
    const tl = txt('tlTracks');
    const list = txt('camNodeList');
    const chain = txt('chainView');
    return { tl, list, chain };
  })()`);
  const hasF = (s) => ['F1','F2','F3','F4'].every(x => (s || '').includes(x));
  ok(hasF(panels.tl), 'E1 时间轴四轨显示 F1~F4 机位标识（已打通）', (panels.tl || '').slice(0, 160));
  ok(hasF(panels.list), 'E2 【已修·B8】侧栏相机列表显示 F1~F4 lane 标识', (panels.list || '').slice(0, 200));
  ok(hasF(panels.chain), 'E3 【已修·B8】拼接视图镜头链显示 F1~F4 lane 标识', (panels.chain || '').slice(0, 200));

  const flow = await ev(`(()=>{
    document.getElementById('expandFlowBtn').click();
    return 1;
  })()`);
  await sleep(700);
  const flowTxt = await ev(`(()=>{
    const s = window._flowSvg;
    return s ? (s.textContent||'').replace(/\\s+/g,' ') : '';
  })()`);
  ok(hasF(flowTxt), 'E4 汇流图泳道显示 F1~F4 机位标识（已打通）', (flowTxt || '').slice(0, 220));
  const zoneTxt = (flowTxt || '');
  ok(zoneTxt.indexOf('半径') >= 0,
    'E5 【已修·B8】汇流图已画/标汇流半径与可建范围', zoneTxt.slice(0, 200));

  const status = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===3);
    window._selectNode(c.id, null);
    const st = document.getElementById('attachShotStatus');
    const hi = document.getElementById('attachShotHint');
    return { status: st?st.textContent:'', hint: hi?hi.textContent:'' };
  })()`);
  ok(String(status.status).indexOf('F3') >= 0,
    'E6 侧栏状态栏显示「F3 机位 + 来源动作」（B5 已打通的那一面）', JSON.stringify(status));

  // 小地图：副本为 type=cut 且无 rig ⇒ 现有 loop 在 :9907 直接 continue
  const mini = await ev(`(()=>{
    const p = window._cutPlayer;
    const cs = p.cameraTrack.nodes.filter(n=>n.copyOf);
    return cs.map(c=>({ lane:c.lane, type:c.type, hasRig:!!c.rig }));
  })()`);
  ok(Array.isArray(mini) && mini.every(c => !c.hasRig && c.type !== 'group' && c.type !== 'converge'),
    'E7 【缺口】小地图绘制条件要求 rig 或 group/converge；副本两者都不满足 ⇒ F1~F4 在小地图零可视化',
    JSON.stringify(mini));

  // ══════════ 己 左侧栏（数据唯一入口）对副本的写回 ══════════
  const leftDist = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    window._selectNode(c.id, null);
    const src = p.findNode(c.copyOf);
    const before = { copy: p.findNode(c.id).distance, src: src.distance ?? null };
    const sl = document.getElementById('camFreeDist');
    sl.value = '20'; sl.dispatchEvent(new Event('input', { bubbles:true }));
    const after = { copy: p.findNode(c.id).distance, src: p.findNode(c.copyOf).distance ?? null };
    return { lane:c.lane, before, after };
  })()`);
  ok(leftDist && leftDist.after.copy === 20 && leftDist.after.src === leftDist.before.src,
    'E8 左侧栏「距离」滑杆写副本、不写来源动作（唯一数据入口对相机节点是通的）', JSON.stringify(leftDist));

  const leftFacing = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    window._selectNode(c.id, null);
    const sl = document.getElementById('camFreeFacing');
    sl.value = '45'; sl.dispatchEvent(new Event('input', { bubbles:true }));
    const n = p.findNode(c.id);
    const ret = p.setNodeFacing(c.id, 0.5);
    return { facing: n.facing ?? null, ret, hint: (document.getElementById('camFreeEcho')||{}).textContent || '' };
  })()`);
  ok(leftFacing && leftFacing.ret === false && leftFacing.facing === null,
    'E9 【缺口】左侧栏「人物朝向」对副本是静默 no-op（setNodeFacing 按身份拒绝，UI 无提示）', JSON.stringify(leftFacing));

  const leftLaunch = await ev(`(()=>{
    const p = window._cutPlayer;
    const c = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    window._selectNode(c.id, null);
    const sl = document.getElementById('camLaunchAbs');
    sl.value = '90'; sl.dispatchEvent(new Event('input', { bubbles:true }));
    const n = p.findNode(c.id);
    const m = p._buildPlayMacro().camera.find(e=>e.copyOf && e.lane===c.lane);
    return { azimuth: n.azimuth ?? null, launchAz: n.launchAz ?? null, macroAz: m ? m.azimuth : null };
  })()`);
  ok(leftLaunch && near(leftLaunch.azimuth, Math.PI / 2, 0.01) && near(leftLaunch.macroAz, Math.PI / 2, 0.01),
    'E10 左侧栏「发射角」写副本并进播放宏（azimuth≈π/2）', JSON.stringify(leftLaunch));

  // —— 右侧建模卡是否跟随副本 ——
  //   renderChainView 用 representativeNode(track) 取节点，而该函数只在 track.nodes 里找
  //   ⇒ 选中副本（相机轨）时它必然回落 nodes[0]。用卡片上真实显示的动作名断言，不看代码推断。
  const modelCard = await ev(`(()=>{
    const p = window._cutPlayer;
    window._charModelActive = 'A';
    const c = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    window._selectNode(c.id, null);
    window._refreshAll();
    const card = document.querySelector('.char-model-card.active');
    const lbl = card ? (card.querySelector('.cm-action')||{}).textContent : null;
    return { lane:c.lane, selectedIsCopy: p._isFreeCamNode(p.findNode(c.id)),
             cardAction: lbl, firstLabel: p.tracks[0].nodes[0] ? p.tracks[0].nodes[0].label : null };
  })()`);
  ok(modelCard && modelCard.selectedIsCopy === true &&
     String(modelCard.cardAction || '').indexOf(String(modelCard.firstLabel)) >= 0 &&
     String(modelCard.cardAction || '').indexOf('cut') < 0,
    'E11 【缺口】右侧建模卡不跟随副本：选中 F4 后卡片仍显示来源轨首个动作（3D 预览与选中对象不一致）',
    JSON.stringify(modelCard));

  // —— G-05 逐参数播放实测：改一项 → 相机世界坐标必须变 ——
  //   基线统一重置成 WIDE/distance=8/subject=A，避免上一项残留污染下一项。
  const sweep = await ev(`(()=>{
    const p = window._cutPlayer;
    const top = p.cameraTrack.nodes.filter(n=>n.copyOf).sort((a,b)=>(b.lane??0)-(a.lane??0))[0];
    const T = top.time + 0.5;
    const posAt = () => { p.seek(T); const q=p.camera.position; return [q.x,q.y,q.z]; };
    const d = (a,b) => Math.round(Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])*100)/100;
    const reset = () => {
      p.setCameraParam(top.id,'subject','A'); p.setCameraParam(top.id,'anchor',null);
      p.setCameraParam(top.id,'elevation',null); p.setCameraParam(top.id,'azimuth',null);
      p.setCameraParam(top.id,'launchAz',null); p.setCameraParam(top.id,'relation',null);
      p.setCameraParam(top.id,'shotType','WIDE'); p.setCameraParam(top.id,'distance',8);
      p.setCameraParam(top.id,'over',null);
    };
    reset(); const base = posAt(); const out = { lane: top.lane, base };
    // 负控制：连续两次 reset 后位置必须逐位不变，否则上面的 delta 可能来自 seek 抖动
    reset(); const b2 = posAt(); out.stability = d(base, b2);
    p.setCameraParam(top.id,'subject','B'); out.subject = d(base, posAt()); reset();
    p.setCameraParam(top.id,'anchor','head'); out.anchor = d(base, posAt()); reset();
    p.setCameraParam(top.id,'elevation',0.6); out.elevation = d(base, posAt()); reset();
    p.setCameraParam(top.id,'azimuth',Math.PI/2); out.azimuth = d(base, posAt()); reset();
    p.setCameraParam(top.id,'relation','discovers'); out.relation = d(base, posAt()); reset();
    return out;
  })()`);
  ok(sweep && sweep.stability < 0.01,
    'C9-0 负控制：同一基线重复 seek 后相机坐标逐位不变（证明上面的 delta 不是抖动）',
    JSON.stringify({ stability: sweep && sweep.stability }));
  for (const [key, label] of [['subject','主体'], ['anchor','锚点'], ['elevation','俯仰'], ['azimuth','方位角'], ['relation','关系']]) {
    ok(sweep && typeof sweep[key] === 'number' && sweep[key] > 0.5,
      'C9-' + key + ' 【实测】改「' + label + '」后相机世界坐标真的移动（G-05 该项在播放层成立）',
      JSON.stringify({ delta: sweep && sweep[key], base: sweep && sweep.base }));
  }

  // —— 存盘往返：copyOf 必须在 id 重映射后仍指向存在的来源 ——
  const rt = await ev(`(()=>{
    const p = window._cutPlayer;
    const text = p.exportMacroLanguage();
    const copyLines = text.split(String.fromCharCode(10)).filter(l=>l.indexOf('copyOf=')>=0).length;
    p.importMacroLanguage(text);
    const copies = p.cameraTrack.nodes.filter(n=>n.copyOf);
    return { copyLines, n: copies.length,
      resolved: copies.filter(c=>!!p.findNode(c.copyOf)).length,
      lanes: copies.map(c=>c.lane).sort(),
      validity: copies.map(c=>p.evaluateCopyValidity(c).reason) };
  })()`);
  ok(rt && rt.copyLines === 4 && rt.n === 4 && rt.resolved === 4 &&
     JSON.stringify(rt.lanes) === '[1,2,3,4]' && rt.validity.every(x => x === null),
    'E12 存盘往返：4 条 copyOf= 写出、导入后 id 全部重映射成功、lane 保持 1~4、判定仍有效', JSON.stringify(rt));

  // ══════════ 庚 收尾：无运行时异常 ══════════
  ok(exs.length === 0, 'F1 全程零 Runtime.exceptionThrown', JSON.stringify(exs.slice(0, 3)));

  const out = { pass, fail, failures, exceptions: exs.slice(0, 5) };
  console.log(JSON.stringify(out, null, 2));
  edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})();
