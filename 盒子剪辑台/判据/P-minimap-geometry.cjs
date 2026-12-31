/**
 * P-minimap-geometry — 小地图汇流几何判据（第52轮）
 *
 * 守什么。
 * 小地图要从「画出汇流图」变成「画出汇流图的真实几何」。三件几何（轴、视锥、组框）
 * 全部必须从真实算法反算，不许画示意。本判据守六件事，外加一条防回归：
 *
 *   G1 组几何产出（轴 / 半平面有值）
 *   G2 副本已建且机位数 = 配方静态机位数（rig 副本走运镜轨迹，不进 marks）
 *   G3 离轴机位落在半平面同一侧 —— 180° 规则（正对贴轴 lane 豁免，见 G7b）
 *   G4 每条视锥的水平角 = 竖直 fov 按成片纵横比换算
 *   G5 组框包住机位 / 视锥远端 / 成员
 *   G6 无运行时异常
 *   G7a 过肩机位不落在轴线上（|到轴距离| > 0.5 格）
 *   G7b 正对机位确实贴轴（azRel=0 生效的几何证据）
 *   G7c 单人镜到轴距离 = dist·sin(azRel)（方位角恒等式）
 *
 * G7 为什么必须单列。
 *   第52轮修过一次「采样器漏传第 9 参」：漏传时过肩镜走改前的共线摆位，
 *   两台机位落在轴线（z=0）上，而 G3 仍然绿 —— 因为 0 既不大于 0 也不小于 0，
 *   我的符号判断会把它算成「同侧」。所以「同侧」这一条抓不到这个缺陷，
 *   必须再有一条「不许贴着轴」。
 *
 * 为什么走真实 UI：
 *   出片是一段 click handler，内含磁力主从、幂等、最近组判定。在判据里重写一遍，
 *   验的就是副本实现。这里只做「选中动作卡 → 选配方 → 点按钮」。
 *
 * 用法：node 判据/P-minimap-geometry.cjs
 * 前置：5010 服务在听（判据自带 Edge headless）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://localhost:5010/cut-player.html';
const PORT = 9470 + Math.floor(Math.random() * 15);

// 预设清单。九个预设建完后逐个加进来 —— 每加一个，本判据自动多跑一组断言。
// ★ 只列「已实现」的，不列计划中的：判据里出现建不出的预设会变成永久红。
// ★ 值 = 每条 lane 的机位期望（配方六元组在判据侧的投影）：
//     kind:'ots'    过肩镜 —— 机位由角差联立解出，必须离轴（|v| > 0.5，G7a）
//     kind:'angle'  单人镜 —— 机位由方位角解出，|v| 期望 = dist·sin(azRel)（G7c）；
//                   azRel=0（正对）贴轴是**正确几何**（180° 规则禁越轴不禁在轴上），
//                   G3 对它豁免、G7b 反查「确实贴轴」—— 否则把正确几何当缺陷
//     kind:'rig'    带镜内运动的副本 —— 机位随时间移动，不进 marks，以运镜轨迹画
const PRESETS = {
  reverse: [
    { lane: 1, kind: 'ots' }, { lane: 2, kind: 'ots' },
    { lane: 3, kind: 'angle', azRel: 30 }, { lane: 4, kind: 'angle', azRel: 30 },
  ],
  two_shot_dialogue: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
    { lane: 3, kind: 'angle', azRel: 0 }, { lane: 4, kind: 'angle', azRel: 0 },
  ],
  profile_two: [
    { lane: 1, kind: 'angle', azRel: 90 }, { lane: 2, kind: 'angle', azRel: 90 },
    { lane: 3, kind: 'angle', azRel: 90 }, { lane: 4, kind: 'angle', azRel: 90 },
  ],
  over_the_shoulder_push: [
    { lane: 1, kind: 'rig' }, { lane: 2, kind: 'rig' },
    { lane: 3, kind: 'ots' }, { lane: 4, kind: 'ots' },
  ],
  walk_and_talk: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
    { lane: 3, kind: 'angle', azRel: 0 }, { lane: 4, kind: 'angle', azRel: 0 },
  ],
  confrontation: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
  ],
  reaction_cut: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
    { lane: 3, kind: 'angle', azRel: 0 },
  ],
  // —— 第58轮八预设（42 §7.4 补全）——
  standard_coverage: [
    { lane: 1, kind: 'angle', azRel: 90 }, { lane: 2, kind: 'ots' },
    { lane: 3, kind: 'ots' }, { lane: 4, kind: 'angle', azRel: 30 },
  ],
  master_wide: [
    { lane: 1, kind: 'angle', azRel: 90 },
  ],
  insert_reverse: [
    { lane: 1, kind: 'ots' }, { lane: 2, kind: 'angle', azRel: 0 },
    { lane: 3, kind: 'ots' },
  ],
  pov_pair: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
  ],
  power_angle: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
  ],
  reveal_two: [
    { lane: 1, kind: 'angle', azRel: 90 }, { lane: 2, kind: 'rig' },
  ],
  arc_two: [
    { lane: 1, kind: 'angle', azRel: 90 }, { lane: 2, kind: 'rig' },
  ],
  vertigo_point: [
    { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'rig' },
  ],
  // —— 第59轮序列预设（42 §7.4 #7 甲化）——
  // kind:'sequence'：fixture 建三人组，UI 展开成三段双人单轴组（等分主组时长）。
  // 每步 lanes = 该段子配方的机位期望。定场 = 主组主镜头（不建副本，不进 marks）。
  three_way: { sequence: [
    { pair: [0, 1], lanes: [
      { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
      { lane: 3, kind: 'angle', azRel: 0 }, { lane: 4, kind: 'angle', azRel: 0 },
    ] },
    { pair: [1, 2], lanes: [
      { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
      { lane: 3, kind: 'angle', azRel: 0 }, { lane: 4, kind: 'angle', azRel: 0 },
    ] },
    { pair: [2, 0], lanes: [
      { lane: 1, kind: 'angle', azRel: 0 }, { lane: 2, kind: 'angle', azRel: 0 },
      { lane: 3, kind: 'angle', azRel: 0 }, { lane: 4, kind: 'angle', azRel: 0 },
    ] },
  ] },
};
const SIDES = ['left', 'right'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-pminigeo-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  ok(ready === true, 'Z0 页面就绪', String(ready));
  if (ready !== true) { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 3) }, null, 2)); edge.kill(); process.exit(1); }

  // Z1 只能问 typeof，不能直接取函数 —— CDP 的 returnByValue 无法序列化函数，
  //   取函数本体只会得到 undefined，写成 `typeof (await ev(...)) === 'function'` 是恒假。
  const tGeo = await ev('typeof window._computeConvergeGeometry');
  ok(tGeo === 'function', 'Z1 几何纯函数已挂到 window（判据入口）', String(tGeo));
  const tFru = await ev('typeof window._computeCopyFrusta');
  ok(tFru === 'function', 'Z2 视锥纯函数已挂到 window', String(tFru));
  const tBox = await ev('typeof window._computeFrameBox');
  ok(tBox === 'function', 'Z3 组框纯函数已挂到 window', String(tBox));

  for (const recipe of Object.keys(PRESETS)) {
    for (const side of SIDES) {
      const tag = recipe + '·' + side;
      // 序列配方（three_way）：fixture 建三人组，UI 把主组窗等分成三段双人组
      const seqCfg = Array.isArray(PRESETS[recipe]) ? null : PRESETS[recipe].sequence;

      const setup = await ev(seqCfg ? `(()=>{
        const p = window._cutPlayer;
        p.stop(); p.tailDuration = null;
        p.tracks.length = 0; p.cameraTrack.nodes = [];
        if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
        if (Array.isArray(p.effects)) p.effects.length = 0;
        p.addTrack('A', [-2.5, 15, 0]);
        p.addTrack('B', [ 2.5, 15, 0]);
        p.addTrack('C', [ 2.5, 15, 6]);
        const a = p.addNode('A', { type:'wave', duration:6, label:'wave' }, 1.0);
        p.addNode('B', { type:'wave', duration:6, label:'wave' }, 1.0);
        p.addNode('C', { type:'wave', duration:6, label:'wave' }, 1.0);
        const C = p.addCameraNode({ type:'group', group:'A,B,C', radius:12, duration:6.0 }, 1.0);
        C.lead = 'A'; C.side = ${JSON.stringify(side === 'right' ? 'right' : 'left')}; C.time = 1.0;
        window._refreshAll();
        return { actA: a.id };
      })()` : `(()=>{
        const p = window._cutPlayer;
        p.stop(); p.tailDuration = null;
        p.tracks.length = 0; p.cameraTrack.nodes = [];
        if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
        if (Array.isArray(p.effects)) p.effects.length = 0;
        p.addTrack('A', [-2.5, 15, 0]);
        p.addTrack('B', [ 2.5, 15, 0]);
        const a = p.addNode('A', { type:'wave', duration:2, label:'wave' }, 1.0);
        p.addNode('B', { type:'wave', duration:2, label:'wave' }, 1.0);
        const C = p.addCameraNode({ type:'group', group:'A,B', radius:12, duration:6.0 }, 1.0);
        C.lead = 'A'; C.side = ${JSON.stringify(side === 'right' ? 'right' : 'left')}; C.time = 1.0;
        window._refreshAll();
        return { actA: a.id };
      })()`);
      ok(!!(setup && setup.actA), tag + ' · 前置造景', JSON.stringify(setup));
      if (!setup || !setup.actA) continue;

      const applied = await ev(`(async ()=>{
        const sleep = ms => new Promise(r=>setTimeout(r,ms));
        const sel = document.getElementById('comboPresetSelect');
        const btn = document.getElementById('comboApplyBtn');
        if (!sel || !btn) return { err:'控件不存在' };
        for (let i=0;i<20 && !sel.options.length;i++) await sleep(200);
        const want = ${JSON.stringify(recipe)};
        // 【第59轮】等待重试而非一次判定：下拉由 refreshAll 钩子异步重建（fetch），
        //   上一个迭代世界（两成员）的重建结果会把 needsMembers=3 的 three_way
        //   正确地过滤掉 —— 用它判定会误报「下拉无此配方」。等本次世界的重建完成。
        let opt = null;
        for (let i = 0; i < 20 && !opt; i++) {
          opt = Array.from(sel.options).find(o=>o.value===want);
          if (!opt) await sleep(200);
        }
        if (!opt) return { err:'下拉无此配方', options: Array.from(sel.options).map(o=>o.value) };
        // 【第57轮】设值放在选卡之后：refreshAll 会触发下拉重建（8635 行钩子），
        //   先设值会被重建吞掉、回落到第一项 —— 七个预设曾因此全被套成 confrontation。
        if (typeof window._selectNode === 'function') window._selectNode(${JSON.stringify(setup.actA)}, 'A');
        await sleep(300);
        sel.value = want;
        sel.dispatchEvent(new Event('change', { bubbles:true }));
        await sleep(150);
        btn.click();
        await sleep(1200);
        return { ok:true, appliedRecipe: document.getElementById('comboPresetSelect').value,
          copies:(window._cutPlayer.cameraTrack.nodes||[]).filter(n=>n.copyOf).length };
      })()`);
      ok(!!(applied && applied.ok), tag + ' · 出片', JSON.stringify(applied));
      ok(!!(applied && applied.appliedRecipe === recipe), tag + ' · 出片用的配方正确（选择不被重建吞掉）',
        JSON.stringify(applied && applied.appliedRecipe));
      if (!applied || !applied.ok) continue;

      const d = await ev(`(()=>{
        const p = window._cutPlayer;
        const groups = window._computeConvergeGeometry(p);
        const marks = window._computeCopyCamMarkers(p);
        const fr = window._computeCopyFrusta(p, marks);
        const box = window._computeFrameBox(groups, fr);
        const nodeTimes = {};
        for (const n of (p.cameraTrack.nodes || [])) if (n.copyOf) nodeTimes[n.id] = n.time;
        return { groups, marks, fr, box, aspect: p.camera ? p.camera.aspect : null,
          copies:(p.cameraTrack.nodes||[]).filter(n=>n.copyOf).length, nodeTimes };
      })()`);

      // —— 步骤化断言（第59轮）：单配方 = 一步全量（行为与改前一致）；
      //   序列 = 按副本时间把机位落进步骤窗，逐段验几何。
      const MEM3 = ['A', 'B', 'C'];
      const stepDefs = seqCfg
        ? seqCfg.map((st, k) => ({
            lanes: st.lanes,
            pairIds: st.pair.map((i) => MEM3[i]),
            t0: 1.0 + k * (6.0 / seqCfg.length),
            segLen: 6.0 / seqCfg.length,
          }))
        : [{ lanes: PRESETS[recipe], pairIds: null, t0: null, segLen: null }];

      for (const sd of stepDefs) {
        const g = seqCfg
          ? ((d.groups || []).find((gg) => gg.leadId === sd.pairIds[0] && gg.supportId === sd.pairIds[1]
              && Math.abs(gg.time - sd.t0) < 0.5) || null)
          : ((d.groups || [])[0] || null);
        ok(!!g, tag + (seqCfg ? ' · G1 步骤组几何 ' + sd.pairIds.join('') : ' · G1 组几何产出'),
          g ? '' : 'null');
        const laneCfg = sd.lanes;
        const stepMarks = seqCfg
          ? (d.marks || []).filter((m) => {
              const t = (d.nodeTimes || {})[m.nodeId];
              return Number.isFinite(t) && t >= sd.t0 && t < sd.t0 + sd.segLen;
            })
          : (d.marks || []);

        if (g) {
          const distToAxis = (x, z) => (x - g.a.x) * g.halfNormal.x + (z - g.a.z) * g.halfNormal.z;
          const ds = stepMarks.map((m) => {
            const cfg = laneCfg.find((l) => l.lane === m.lane) || { kind: 'ots' };
            return { lane: m.lane, kind: cfg.kind, azRel: cfg.azRel, v: +distToAxis(m.x, m.z).toFixed(3) };
          });
        // G3 同侧：只对「应离轴」的 lane 判。正对单人镜（azRel=0）贴轴是正确几何
        //   —— 180° 规则禁的是越轴，不是在轴上；把它算进符号判断等于把正确几何当缺陷。
        //   全部 lane 都贴轴时本条空真（180° 规则平凡成立），由 G7b 反查贴轴确实成立。
        const offAxis = ds.filter((s) => s.kind === 'ots' || (s.kind === 'angle' && s.azRel > 0));
        const frontal = ds.filter((s) => s.kind === 'angle' && s.azRel === 0);
        ok(offAxis.every((s) => s.v > 1e-6),
          tag + ' · G3 离轴机位全部在半平面同一侧（180° 规则）', JSON.stringify(offAxis));
        // G7b：正对机位确实贴轴 —— 反查 azRel=0 真的生效了（求解失败也会给 v≈0，
        //   但那会同时挂 G4b 视锥方向；两条互为佐证）。
        ok(frontal.every((s) => Math.abs(s.v) <= 0.35),
          tag + ' · G7b 正对机位贴轴（azRel=0 已生效）', JSON.stringify(frontal));
        // G7a：过肩机位不贴轴。修复前采样器漏传第 9 参时，过肩两机位贴轴 ⇒ v=0，
        //   G3 的符号判断把它算成「同侧」—— 所以过肩 lane 必须单列「不许贴轴」。
        ok(offAxis.filter((s) => s.kind === 'ots').every((s) => Math.abs(s.v) > 0.5),
          tag + ' · G7a 过肩机位不落在轴线上', JSON.stringify(offAxis));
        // G7c：单人镜到轴距离 = dist·sin(azRel)（方位角策略的几何恒等式）。
        //   profile_two（90°）离轴最远、two_shot_dialogue（0°）贴轴，同一恒等式都该成立。
        const frByNode = {};
        for (const f of (d.fr || [])) frByNode[f.nodeId] = f;
        const angleLanes = ds.filter((s) => s.kind === 'angle' && s.azRel > 0);
        ok(angleLanes.every((s) => {
          const mk = stepMarks.find((m) => m.lane === s.lane);
          const f = mk && frByNode[mk.nodeId];
          if (!f) return false;
          const expect = f.distToSubject * Math.sin(s.azRel * Math.PI / 180);
          return Math.abs(Math.abs(s.v) - expect) <= 0.15;
        }), tag + ' · G7c 单人镜到轴距离 = dist·sin(azRel)（方位角几何恒等式）',
          JSON.stringify(angleLanes));
      }
      } // end per-step

      // G2/G2b：跨步骤合计（单配方 = 单步，行为与改前一致）
      const lanesAll = stepDefs.flatMap((s) => s.lanes);
      ok((d.copies || 0) >= lanesAll.length, tag + ' · G2 副本已建（≥ 配方 m）',
        'copies=' + d.copies + ' m=' + lanesAll.length);
      ok((d.marks || []).length === lanesAll.filter((l) => l.kind !== 'rig').length,
        tag + ' · G2b 机位数 = 配方静态机位数（rig 副本走运镜轨迹，不进 marks）',
        'marks=' + (d.marks || []).length + ' 期望=' + lanesAll.filter((l) => l.kind !== 'rig').length);

      const ASPECT = d.aspect || 1.5473;
      const expectH = (v) => 2 * Math.atan(Math.tan((v * Math.PI / 180) / 2) * ASPECT) * 180 / Math.PI;
      const fr = d.fr || [];
      ok(fr.length > 0 && fr.length === (d.marks || []).length, tag + ' · G4a 每条机位都有视锥',
        fr.length + ' vs ' + (d.marks || []).length);
      ok(fr.every((f) => Math.abs(f.hFovDeg - expectH(f.vFovDeg)) <= 0.05),
        tag + ' · G4b 视锥水平角 = 竖直 fov 换算',
        fr.map((f) => 'F' + f.lane + ' ' + f.hFovDeg.toFixed(1) + '°').join(' '));

      const box = d.box;
      let boxOk = !!box;
      if (box) {
        const inside = (x, z) => x >= box.minX - 1e-6 && x <= box.maxX + 1e-6 && z >= box.minZ - 1e-6 && z <= box.maxZ + 1e-6;
        for (const f of fr) {
          if (!inside(f.x, f.z)) boxOk = false;
          const base = Math.atan2(f.dirZ, f.dirX);
          for (const s of [-1, 1]) {
            const ang = base + s * f.halfAngle;
            if (!inside(f.x + Math.cos(ang) * f.len, f.z + Math.sin(ang) * f.len)) boxOk = false;
          }
        }
        for (const gg of (d.groups || [])) if (!inside(gg.a.x, gg.a.z) || !inside(gg.b.x, gg.b.z)) boxOk = false;
      }
      ok(boxOk, tag + ' · G5 组框包住机位 / 视锥远端 / 成员',
        box ? [box.minX, box.maxX, box.minZ, box.maxZ].map((v) => v.toFixed(2)).join(',') : 'null');
    }
  }

  ok(exs.length === 0, 'G6 无运行时异常', JSON.stringify(exs.slice(0, 3)));

  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 3) }, null, 2));
  edge.kill();
  process.exit(fail ? 1 : 0);
})();
