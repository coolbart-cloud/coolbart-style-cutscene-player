/**
 * P247-integrity — 第247轮 B6「数据完整性」判据（5-2 / 5-1 / X-4 / X-5 / X-3）
 *
 * 纪律（与 B5 同款）：本文件在**改产品代码之前**跑，必须红；改完必须绿；随后用
 * P247-integrity-mutate.cjs 逐项把代码改坏，证明每条断言都能被杀死（不是空断言）。
 *
 * 为什么自带 CDP：sixway-lib.boot 在本机 spawn 前卡死（B4-E1，实测 25 分钟零输出），
 * 本文件复刻 P242B5-contract 的最小 CDP，只覆盖 B6 改动面，不比全量 133 条。
 *
 * 断言分五段，每段对应手册 §12 表里一个编号：
 *   A  5-2 落盘对象：选中副本时，自由机位必须落到**副本自己**，不落来源动作、不落无关镜头
 *   B  5-1 建模卡：选中副本（type=cut，无 rig）也必须有 3D 视口，否则 G-05 的机位三值无处可调
 *   C  X-4 删源级联：删动作后不得留下 copyOf 指向已删节点的孤儿（且不许误删无关镜头）
 *   D  X-5 尾帧口径：time+duration 恰好等于尾帧必须允许；duration=0 不得被 ||2 放大成 2
 *   E  X-3 时间单源：改来源动作时间，同动作的副本同步同移；改副本不回写来源
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9441;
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
  // ══════════ S · 静态接线守卫（防「API 建了没人用」的表面修正）══════════
  // 为什么必须有这一段：运行时断言只能证明「API 行为对」，不能证明「UI 真的走 API」。
  // 建了 setNodeTime 却让三处 UI 继续直接写 node.time，就是典型的表面修正——
  // 判据全绿而用户操作依然错位。故用源码文本断言把「接线」也钉住。
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const jsSrc = fs.readFileSync(path.join(ROOT, 'js', 'cut-player.js'), 'utf8');
  const cnt = (s, sub) => s.split(sub).length - 1;
  ok(cnt(htmlSrc, 'player.setNodeTime(') >= 3,
    'S1 html 三处时间写入全部走 setNodeTime（X-3 真接线，不是只建 API）', cnt(htmlSrc, 'player.setNodeTime('));
  ok(!/node\.time\s*=\s*newTime/.test(htmlSrc), 'S2 旧写法 node.time = newTime 已不存在', '');
  ok(!/node\.time\s*=\s*nt\b/.test(htmlSrc), 'S3 旧写法 node.time = nt 已不存在', '');
  ok(!/n\.time\s*=\s*times\[i\]/.test(htmlSrc), 'S4 旧写法 n.time = times[i] 已不存在', '');
  ok(cnt(jsSrc, '_removeCopiesOf(') === 2, 'S5 _removeCopiesOf 定义1+调用1（X-4 真接线）', cnt(jsSrc, '_removeCopiesOf('));
  // 【P260 判据补足】原断言 `cnt(jsSrc,'camDefaultDuration(') === 3` 把「当时的调用点数」当成不变量。
  //   第275轮 X-5 导入腿收编后调用点由 2 增为 3（总数 4），断言反红——但功能是**变强了**（导入也统一口径）。
  //   真性质不是「恰好 3 处」，而是「有唯一缺省口径函数，且没有内联旧写法」。按该性质重写：
  //   ① 定义 1 + 调用 ≥2（不写死数量，允许后续新增消费点）
  //   ② 代码行内不得再出现 `.duration || 2`（注释不算——注释里提到旧写法是说明，不是缺陷）
  const jsCode = jsSrc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const dfltN = (jsCode.match(/camDefaultDuration\(/g) || []).length;
  const dfltStore = (jsCode.match(/duration:\s*camDefaultDuration\(/g) || []).length;
  ok(dfltN >= 3 && dfltStore >= 2 && !/\.duration\s*\|\|\s*2\b/.test(jsCode),
    'S6 X-5 单源：camDefaultDuration 定义1+调用≥2 且其中≥2 处直接写 duration: 字段，代码行无内联 `.duration || 2`（注释提及不算）',
    JSON.stringify({ n: dfltN, store: dfltStore, inline: /\.duration\s*\|\|\s*2\b/.test(jsCode) }));
  ok(/window\._renderPlayhead = renderPlayhead; window\._commitPreviewPoseToCamera = commitPreviewPoseToCamera;/.test(htmlSrc),
    'S7 落盘入口的可测性出口仍在同一物理行（G6 行号零漂移）', '');

  const profile = path.join(os.tmpdir(), 'voxel-edge-b6-' + PORT);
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

  // 全局可调用性前置：落盘函数与刷新函数必须是全局（否则后续断言测的是空）
  const glob = await ev(`(()=>({
    commit: typeof window._commitPreviewPoseToCamera,
    refresh: typeof window._refreshAll,
  }))()`);
  ok(glob && glob.commit === 'function',
    'Z1 落盘入口有可测性出口 window._commitPreviewPoseToCamera（module 作用域下顶层函数不可达）', JSON.stringify(glob));
  ok(glob && glob.refresh === 'function', 'Z2 _refreshAll 全局可见', JSON.stringify(glob));

  // ══════════════ 造数据：2 人 + 汇流镜头 + 4 副本（lane 1..4）══════════════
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
    const grp = p.cameraTrack.nodes.filter(n => n.type === 'group')[0] || null;
    const copies = [];
    for (let lane = 1; lane <= 4; lane++) {
      const r = p.createCopy(act.id, lane);
      if (!r.ok) { copies.push({ lane, err: r.reason }); continue; }
      p.setCameraParam(r.node.id, 'shotType', 'WIDE');
      p.setCameraParam(r.node.id, 'distance', 4 + (lane - 1) * 3);
      p.setCameraParam(r.node.id, 'azimuth', 0);
      r.node.time = 1 + (lane - 1);
      copies.push({ lane, id: r.node.id, dist: 4 + (lane - 1) * 3, time: r.node.time });
    }
    p.cameraTrack.nodes.sort((a,b)=>(a.time-b.time)||((a.lane??0)-(b.lane??0)));
    const rep = p.tracks[0] && p.tracks[0].nodes[0] ? p.tracks[0].nodes[0] : null;
    return { actId: act.id, grpId: grp ? grp.id : null, copies, repId: rep ? rep.id : null,
             trackId: p.tracks[0].id };
  })()`);
  ok(setup && setup.copies && setup.copies.length === 4 && setup.copies.every(c => c.id),
    'A1 前置：四副本全部建成', JSON.stringify(setup && setup.copies));
  ok(setup && !!setup.repId, 'A2 前置：人物轨有代表节点', String(setup && setup.repId));

  // ══════════════ A · 5-2 落盘对象 ══════════════
  // 模拟「人物卡视口里拖完 → 手势结束落盘」。freeOrbit 三值取 (az=0.9, dist=9, ph=0.3)，
  // 便于与既有值区分（副本原 dist=7 / az=0）。
  const a = await ev(`(()=>{
    const p = window._cutPlayer;
    const copies = ${JSON.stringify((setup && setup.copies) || [])};
    const c2 = copies[1];                        // F2
    if (!c2) return { err: 'no copy' };
    const repBefore = { dist: p.findNode(${JSON.stringify(setup && setup.repId)}).distance ?? null,
                        az: p.findNode(${JSON.stringify(setup && setup.repId)}).azimuth ?? null };
    // 选中 F2
    window._selectNode ? window._selectNode(c2.id) : (window.selectedNodeId = c2.id);
    const entry = { locked:false, frameRole:'start', freeOrbit:{ az:0.9, dist:9, ph:0.3 } };
    const track = p.tracks[0];
    window._commitPreviewPoseToCamera(entry, track);
    const c2After = { dist: p.findNode(c2.id).distance ?? null, az: p.findNode(c2.id).azimuth ?? null };
    const repAfter = { dist: p.findNode(${JSON.stringify(setup && setup.repId)}).distance ?? null,
                       az: p.findNode(${JSON.stringify(setup && setup.repId)}).azimuth ?? null };
    return { c2Before: { dist: c2.dist, az: 0 }, c2After, repBefore, repAfter, sel: window.selectedNodeId || null };
  })()`);
  ok(a && !a.err, 'A3 前置：F2 存在', JSON.stringify(a));
  ok(a && a.c2After && Math.abs(a.c2After.dist - 9) < 0.05,
    'A4 【5-2】选中 F2 拖预览 → 距离落到 F2 自己（期望 9.00）', JSON.stringify(a && a.c2After));
  ok(a && a.c2After && Math.abs(a.c2After.az - 0.9) < 0.02,
    'A5 【5-2】选中 F2 拖预览 → 方位落到 F2 自己（期望 0.90）', JSON.stringify(a && a.c2After));
  ok(a && a.repAfter && a.repBefore && a.repAfter.dist === a.repBefore.dist && a.repAfter.az === a.repBefore.az,
    'A6 【5-2】来源人物动作的距离/方位零变化（不许写错对象）',
    JSON.stringify(a && { before: a.repBefore, after: a.repAfter }));

  // A7：选中「不属于本卡」的 group 镜头（且 camera_converge 不消费三值）→ 落盘仍归本卡代表节点，
  // 且 group 节点三值不得被写（写进去就是又造一个死字段）。
  const a7 = await ev(`(()=>{
    const p = window._cutPlayer;
    const gid = ${JSON.stringify(setup && setup.grpId)};
    if (!gid) return { err: 'no group' };
    window._selectNode ? window._selectNode(gid) : (window.selectedNodeId = gid);
    const gBefore = JSON.stringify([p.findNode(gid).distance ?? null, p.findNode(gid).azimuth ?? null]);
    const entry = { locked:false, frameRole:'start', freeOrbit:{ az:-0.5, dist:12, ph:0.1 } };
    window._commitPreviewPoseToCamera(entry, p.tracks[0]);
    const gAfter = JSON.stringify([p.findNode(gid).distance ?? null, p.findNode(gid).azimuth ?? null]);
    return { gBefore, gAfter, repDist: p.findNode(${JSON.stringify(setup && setup.repId)}).distance ?? null };
  })()`);
  ok(a7 && !a7.err, 'A7 前置：group 镜头存在', JSON.stringify(a7));
  ok(a7 && a7.gBefore === a7.gAfter,
    'A8 【5-2】选中 group 镜头时不得把三值写进 group（camera_converge 不消费 ⇒ 死字段）',
    JSON.stringify(a7 && { before: a7.gBefore, after: a7.gAfter }));
  ok(a7 && Math.abs(a7.repDist - 12) < 0.05,
    'A9 【5-2】选中 group 镜头时落盘退回本卡代表节点（保持既有兜底语义）', JSON.stringify(a7 && a7.repDist));

  // A10：真正的攻击面——宏可以手写 `type=group copyOf=<动作>`（导入不校验 type 与 copyOf 的匹配）。
  //   这类节点 ownCard 为真（copyOf 指向本轨动作），但 camera_converge 编译时不搬三值
  //   ⇒ 若接管落盘就是「写进去即死字段」。M2 变异（去掉类型判据）只有本断言能杀死。
  const a10 = await ev(`(()=>{
    const p = window._cutPlayer;
    const cg = { id:'cg_probe', type:'group', copyOf:${JSON.stringify(setup && setup.actId)}, lane:3,
                 time:1, group:'A,B', radius:12 };
    p.cameraTrack.nodes.push(cg);
    window._selectNode ? window._selectNode('cg_probe') : (window.selectedNodeId = 'cg_probe');
    const before = JSON.stringify([cg.distance ?? null, cg.azimuth ?? null]);
    window._commitPreviewPoseToCamera({ locked:false, frameRole:'start', freeOrbit:{ az:0.3, dist:14, ph:0.2 } }, p.tracks[0]);
    const after = JSON.stringify([cg.distance ?? null, cg.azimuth ?? null]);
    // 清理探针节点，避免影响 C 段计数语义（C 段会连带统计共删）
    const i = p.cameraTrack.nodes.findIndex(n => n.id === 'cg_probe');
    if (i >= 0) p.cameraTrack.nodes.splice(i, 1);
    return { before, after };
  })()`);
  ok(a10 && a10.before === a10.after,
    'A10 【5-2】type=group 的 copyOf 节点不得接管落盘（camera_converge 不搬三值 ⇒ 死字段）',
    JSON.stringify(a10));

  // ══════════════ B · 5-1 建模卡视口 ══════════════
  const b = await ev(`(()=>{
    const p = window._cutPlayer;
    const copies = ${JSON.stringify((setup && setup.copies) || [])};
    const c2 = copies[1];
    window._selectNode ? window._selectNode(c2.id) : (window.selectedNodeId = c2.id);
    window._refreshAll();
    const card = document.querySelector('[data-cam-node-id="' + c2.id + '"]');
    const canvas = card ? card.querySelector('canvas') : null;
    const sil = card ? card.querySelector('.anchor-silhouette') : null;
    const rigCard = document.querySelector('[data-cam-node-id="' + (${JSON.stringify(setup && setup.grpId)} || '') + '"]');
    return { hasCard: !!card, hasCanvas: !!canvas, hasSil: !!sil,
             title: card ? (card.querySelector('.cm-char') || {}).textContent || '' : '' };
  })()`);
  ok(b && b.hasCard === true, 'B1 前置：选中副本能渲染独立镜头卡', JSON.stringify(b && b.hasCard));
  ok(b && (b.hasCanvas === true || b.hasSil === true),
    'B2 【5-1】副本卡内有 3D 视口（canvas 或 silhouette），否则 G-05 机位三值无处可调',
    JSON.stringify(b && { canvas: b.hasCanvas, sil: b.hasSil }));
  ok(b && typeof b.title === 'string' && b.title.indexOf('F2') >= 0,
    'B3 【5-1】副本卡标题标明层号 F2（肉眼可区分四层）', JSON.stringify(b));

  // ══════════════ C · X-4 删源级联 ══════════════
  const c = await ev(`(()=>{
    const p = window._cutPlayer;
    const actId = ${JSON.stringify(setup && setup.actId)};
    const camsBefore = p.cameraTrack.nodes.length;
    const nonCopyBefore = p.cameraTrack.nodes.filter(n => n.copyOf !== actId).length;
    p.removeNode(actId);
    const left = p.cameraTrack.nodes.filter(n => n.copyOf === actId).length;
    const leftTotal = p.cameraTrack.nodes.length;
    const nonCopyAfter = p.cameraTrack.nodes.filter(n => n.copyOf !== actId).length;
    return { camsBefore, nonCopyBefore, left, leftTotal, nonCopyAfter, actGone: p.findNode(actId) === null };
  })()`);
  ok(c && c.actGone === true, 'C1 前置：源动作已被删除', JSON.stringify(c && c.actGone));
  ok(c && c.left === 0,
    'C2 【X-4】删源后不得残留 copyOf 指向已删动作的孤儿副本', JSON.stringify(c && { left: c.left }));
  ok(c && c.nonCopyAfter === c.nonCopyBefore,
    'C3 【X-4】级联只删副本，不误删无关镜头', JSON.stringify(c && { before: c.nonCopyBefore, after: c.nonCopyAfter }));

  // ══════════════ D · X-5 尾帧口径 ══════════════
  const d = await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes = [];
    p.tailDuration = 5;
    const probe = (def, t) => { const n = p.addCameraNode(def, t); return n ? { id: n.id, dur: n.duration } : null; };
    const r1 = probe({ type:'cut', duration:0 }, 5);      // time+0 == tail  必须允许
    p.cameraTrack.nodes = [];
    const r2 = probe({ type:'cut', duration:0 }, 5.5);    // 越过尾帧        必须拒绝
    p.cameraTrack.nodes = [];
    const r3 = probe({ type:'cut' }, 5);                  // cut 缺省 duration=0，同 r1
    p.cameraTrack.nodes = [];
    const r4 = probe({ type:'shot' }, 4);                 // shot 缺省 2 → 6 > 5 必须拒绝
    p.cameraTrack.nodes = [];
    const r5 = probe({ type:'shot' }, 3);                 // 3+2 == 5 必须允许
    p.cameraTrack.nodes = [];
    p.tailDuration = null;
    return { r1, r2, r3, r4, r5 };
  })()`);
  ok(d && d.r1 && d.r1.dur === 0,
    'D1 【X-5】time+duration 恰好等于尾帧必须允许（cut duration=0 @5s）', JSON.stringify(d && d.r1));
  ok(d && d.r2 === null,
    'D2 【X-5】越过尾帧仍必须拒绝（cut duration=0 @5.5s）', JSON.stringify(d && d.r2));
  ok(d && d.r3 && d.r3.dur === 0,
    'D3 【X-5】cut 缺省 duration 按 0 计（不得被 ||2 放大成 2）', JSON.stringify(d && d.r3));
  ok(d && d.r4 === null,
    'D4 【X-5】非 cut 缺省 2 的既有拒绝行为不变（shot @4s / tail=5）', JSON.stringify(d && d.r4));
  ok(d && d.r5 && d.r5.dur === 2,
    'D5 【X-5】非 cut 恰好贴尾帧允许（shot @3s + 2 = 5）', JSON.stringify(d && d.r5));

  // ══════════════ E · X-3 时间单源 ══════════════
  const e = await ev(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes = []; p.tracks.length = 0;
    p.addTrack('hero', [-4, 15, 0]); p.addTrack('hero', [4, 15, 0]);
    const act = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
    p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:1.0 }, 1.0);
    const ids = [];
    for (let lane = 1; lane <= 4; lane++) { const r = p.createCopy(act.id, lane); if (r.ok) ids.push(r.node.id); }
    const api = typeof p.setNodeTime;
    if (api !== 'function') return { api, ids, actId: act.id };
    p.setNodeTime(act.id, 2.0);
    const actT = p.findNode(act.id).time;
    const copyT = ids.map(id => p.findNode(id).time);
    // 再拖副本：来源不得被回写
    const srcBefore = p.findNode(act.id).time;
    p.setNodeTime(ids[0], 3.5);
    return { api, actId: act.id, ids, actT, copyT,
             srcBefore, srcAfter: p.findNode(act.id).time, copy0: p.findNode(ids[0]).time };
  })()`);
  ok(e && e.api === 'function',
    'E1 【X-3】存在单一时间写入入口 player.setNodeTime（时间写入不得散落在 UI 各处）', JSON.stringify(e && e.api));
  ok(e && e.actT === 2.0 && Array.isArray(e.copyT) && e.copyT.every(t => t === 2.0),
    'E2 【X-3】改来源时间 1.0→2.0，四副本同步到 2.0', JSON.stringify(e && { actT: e.actT, copyT: e.copyT }));
  ok(e && e.srcAfter === e.srcBefore,
    'E3 【X-3】拖副本不回写来源时间', JSON.stringify(e && { before: e.srcBefore, after: e.srcAfter }));

  // E4/E5：非法入参不得静默写入（负时间不存在；NaN 更是旧实现会写成 NaN 的坑）
  const e4 = await ev(`(()=>{
    const p = window._cutPlayer;
    if (typeof p.setNodeTime !== 'function') return { api: false };
    const actId = ${JSON.stringify(e && e.actId)};
    const before = p.findNode(actId).time;
    const rNeg = p.setNodeTime(actId, -1);
    const afterNeg = p.findNode(actId).time;
    const rNaN = p.setNodeTime(actId, 'abc');
    const afterNaN = p.findNode(actId).time;
    const rNull = p.setNodeTime('不存在的节点', 1);
    return { api: true, before, afterNeg, afterNaN, negNull: rNeg === null, nanNull: rNaN === null, missingNull: rNull === null };
  })()`);
  ok(e4 && e4.api === true && e4.negNull === true && e4.afterNeg === e4.before,
    'E4 【X-3】负时间被拒且零副作用（不静默写）', JSON.stringify(e4));
  ok(e4 && e4.nanNull === true && e4.afterNaN === e4.before && e4.missingNull === true,
    'E5 【X-3】NaN 与非存在节点都被拒且零副作用', JSON.stringify(e4));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(3); });
