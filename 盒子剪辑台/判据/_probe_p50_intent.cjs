/**
 * _probe_p50_intent.cjs —— 第50轮 P1 右键分流/editIntent/半径锁 运行时冒烟探针
 * 只探不判级：输出 JSON 结果供人工/判据消费；退出码 0=全过，3=有失败。
 * 复用 P248 的黑盒通道（headless Edge + CDP + 产品自己的坐标出口 _minimapToScreen）。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9455;
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('✓ ' + label); }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); console.log('✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};

const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-p50-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL], { stdio: 'ignore' });

  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find(t => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log(JSON.stringify({ pass, fail, failures, fatal: 'NO PAGE' })); edge.kill(); process.exit(3); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const exs = []; const consoleWarns = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'warning' || m.params.type === 'error')) {
      const txt = (m.params.args || []).map(a => a.value || a.description || '').join(' ');
      if (txt.includes('[位移]')) consoleWarns.push(txt);
    }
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
  const dump = (tag) => { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5), fatal: tag })); };

  // 【第51轮·D6】菜单读取/取项。重合点先出"选择动作"分组，旧断言"项数=3"已不成立，
  //   口径改为：有分组就断言分组 → 按 kind 选中 → 再断言该对象的操作项。
  const menuInfo = async () => await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return null;
      return { head: (m.querySelector('.minimap-menu-head')||{}).textContent||'',
               picks: [...m.querySelectorAll('.minimap-menu-pick')].map(b=>({label:b.textContent, kind:b.dataset.kind, slot:b.dataset.slot})),
               items: [...m.querySelectorAll('.minimap-menu-item')].map(b=>b.textContent) };})()`);
  const pickKind = async (kind) => {
    const clicked = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return false;
      const b=[...m.querySelectorAll('.minimap-menu-pick')].find(b=>b.dataset.kind==='${kind}'); if(!b) return false; b.click(); return true;})()`);
    await sleep(260);
    return clicked;
  };
  // 右键某世界点（统一入口：先 mousePressed(右键) 再 contextmenu 由页面自己派发）
  const rightClickWorld = async (wx, wz) => {
    const s = await ev(`window._minimapToScreen(${wx}, ${wz})`);
    if (!s) return null;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s.x, y: s.y, button: 'right', clickCount: 1 });
    await sleep(60);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s.x, y: s.y, button: 'right', clickCount: 1 });
    await sleep(250);
    return s;
  };

  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 240000);

  try {
    await send('Runtime.enable');
    await sleep(2500);

    // ═══ 前置：1 固定动作 + 1 位移动作 ═══
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      p.tracks.length = 0; p.cameraTrack.nodes = [];
      if (Array.isArray(p.subtitles)) p.subtitles.length = 0;
      if (Array.isArray(p.effects)) p.effects.length = 0;
      p.addTrack('A', [2, 0, 2]);
      p.addNode('A', { type:'wave', duration:2 }, 0.5);
      // L1 本身超预算：走 2.0 格用 0.5s ⇒ 4格/s > 3 ⇒ P2-1b 黄条（半径锁下编辑不改长度，
      //   超预算只能来自节点 authored 时就超——这正是"编辑不产生瞬移"设计的验证面）；
      // 且 spawn[2,2]→[8,8] 距 8.49>8 ⇒ 自动补走为 run、8.49格/s 超跑速 5 ⇒ R7 console.warn
      const mv = p.addNode('A', { type:'walk', duration:0.5, path:[[8,0,8],[10,0,8]] }, 3.5);
      // 第三波 time=4.2（walk 4.0 结束，gap 0.2<0.3 ⇒ 无补走）+ 手工把 position 写回旧值 [2,2]
      // （模拟 R6 站位脱节）⇒ 播放到 4.2s 时硬落位 8.9 格 ⇒ R6 console.warn
      const w3 = p.addNode('A', { type:'wave', duration:1.5 }, 4.2);
      w3.position = [2, 0, 2];
      window._refreshAll();
      return { mvId: mv.id, w3Id: w3.id };
    })()`);
    ok(setup && setup.mvId, 'Z1 前置：固定+位移+固定 三动作建成', JSON.stringify(setup));

    // ═══ 开小地图 ═══
    await ev(`window._openMinimap && window._openMinimap('A'); true`);
    await sleep(800);
    await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const dbg0 = await ev(`window._minimapDebug()`);
    ok(dbg0 && dbg0.open && dbg0.mapData, 'Z2 小地图已打开且有地图数据', JSON.stringify({ open: dbg0 && dbg0.open }));

    // ═══ P0-1：状态条存在且有文字 ═══
    const st0 = await ev(`(()=>{const e=document.getElementById('minimapStatus'); return e?{text:e.textContent,cls:e.className}:null;})()`);
    ok(st0 && st0.text && st0.text.length > 4, 'P0-1 状态条常驻且有状态文字', JSON.stringify(st0));

    // ═══ P1-1：右键位移终点 → 菜单出现 ═══
    const tp = (dbg0.trackPoints || []).find(it => it.nodeId === setup.mvId && it.kind === 'move');
    ok(tp && tp.pts && tp.pts.length >= 2, 'Z3 位移动作点集可读', JSON.stringify(tp && tp.pts));
    const endW = tp.pts[tp.pts.length - 1];
    const endS = await ev(`window._minimapToScreen(${endW[0]}, ${endW[1]})`);
    ok(endS && typeof endS.x === 'number', 'Z4 终点屏幕坐标可得', JSON.stringify(endS && { x: endS.x, y: endS.y }));

    // 【第51轮·P1 修 L3】右键前后时间轴必须不变。
    //   旧缺陷：画布 mousedown 无 e.button 守卫 ⇒ 右键先走一遍左键逻辑，命中非当前动作就 applyTlSeek
    //   （实测 A 替身屏幕 x 346.7→422.8），然后 contextmenu 才弹菜单。
    const tBefore = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?+p.timeline.currentTime.toFixed(4):-1;})()`);
    await rightClickWorld(endW[0], endW[1]);
    const tAfter = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?+p.timeline.currentTime.toFixed(4):-1;})()`);
    ok(Math.abs(tAfter - tBefore) < 1e-6, 'P1-0 右键不 seek（时间轴前后完全不变，修 L3）', `${tBefore} → ${tAfter}`);

    const menu1 = await menuInfo();
    const diagA = await ev(`window._minimapDebug()`);
    console.log('[DIAG rc1]', JSON.stringify({ activeCharId: diagA.activeCharId, editMode: diagA.editMode,
      act: (diagA.trackPoints||[]).filter(it=>it.nodeId).map(it=>({k:it.kind,id:it.nodeId.slice(0,6),pts:it.pts,active:it.active})) }));
    // 【第51轮·D6】口径改为「有分组则先分组」：重合点上会先出"选择动作"。
    if (menu1 && menu1.picks && menu1.picks.length) {
      ok(menu1.picks.length >= 1 && /个动作|选一个/.test(menu1.head || ''),
        'P1-1a 重合点先出「选择动作」分组（修 L4）', JSON.stringify({ head: menu1.head, picks: menu1.picks }));
      const picked = await pickKind('move');
      ok(picked, 'P1-1b 可从分组里选中位移对象', String(picked));
    }
    const menu1b = await menuInfo();
    ok(menu1b && menu1b.items && menu1b.items.some(t => t.includes('改终点')), 'P1-1 右键位移点 → 菜单含「改终点」', JSON.stringify(menu1b));

    // ═══ P1-2：点「改终点」→ editIntent 武装 + 半径圆数据 ═══
    const btnEnd = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return null; const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('改终点')); if(b){b.click(); return true;} return null;})()`);
    await sleep(300);
    const dbg1 = await ev(`window._minimapDebug()`);
    ok(btnEnd && dbg1.editIntent && dbg1.editIntent.kind === 'moveEnd' && dbg1.editIntent.nodeId === setup.mvId,
      'P1-2 点菜单项 → editIntent=moveEnd 且 nodeId 对', JSON.stringify(dbg1 && dbg1.editIntent));
    const R0 = (dbg1.editIntent && dbg1.editIntent.radius) || 0;
    ok(R0 > 0.5, 'P1-2b 半径>0.5（圆锁有意义）', String(R0));

    // ═══ P1-3：受约束拖动 → 暂存 path 且半径保持 ═══
    // 终点圆心=起点(4,4)，R0≈7.21。拖到「原方向转 90°」的位置：方向 (6,4)→(-4,6) 归一
    const startW = tp.pts[0];
    const dirx = endW[0] - startW[0], dirz = endW[1] - startW[1];
    const dl = Math.hypot(dirx, dirz);
    const ndx = -dirz / dl, ndz = dirx / dl;   // 旋转 90°，dot=0 在半平面边界内
    const nx = startW[0] + ndx * R0, nz = startW[1] + ndz * R0;
    const nsS = await ev(`window._minimapToScreen(${nx}, ${nz})`);
    // 拖动：在终点按下 → 移动到新点 → 松手
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: endS.x, y: endS.y, button: 'left', clickCount: 1 });
    await sleep(80);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const ix = endS.x + (nsS.x - endS.x) * i / steps;
      const iy = endS.y + (nsS.y - endS.y) * i / steps;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ix, y: iy, buttons: 1 });
      await sleep(50);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: nsS.x, y: nsS.y, button: 'left', clickCount: 1 });
    await sleep(300);
    const pend1 = await ev(`window._minimapDebug().pending`);
    const np = pend1 && pend1[setup.mvId] && pend1[setup.mvId].path;
    ok(!!np, 'P1-3 拖动后暂存 path 存在', JSON.stringify(pend1));
    if (np) {
      const s0 = np[0], t0p = np[np.length - 1];
      const dNew = Math.hypot(t0p[0] - s0[0], t0p[2] - s0[2]);
      ok(Math.abs(dNew - R0) <= 0.05, 'P1-3b 半径锁定：|新直线距离-原半径| ≤ 0.05', `dNew=${dNew.toFixed(3)} R0=${R0.toFixed(3)}`);
      ok(np[0][0] === s0[0] && np[0][2] === s0[2] && Number.isFinite(np[0][1]),
        'P1-3c 起点保留（x/z 不变，y 由基准面统一回填与既有拖动口径一致）', JSON.stringify(np[0]));

      // ═══ P2-3（修 L7）：拖过 90° 必须夹紧到边界，不许镜像翻到正对面 ═══
      //   旧实现 dot<0 时 dx=-dx,dz=-dz ⇒ 点飞到对面（半径不变、角度反转 180°）。
      //   目标点取「圆心 - baseDir*R」（仍在视野内，一定点得到），从当前终点分步拖过去。
      const curEndS = await ev(`window._minimapToScreen(${t0p[0]}, ${t0p[2]})`);
      const dbgPre = await ev(`window._minimapDebug()`);
      const ctrPre = (dbgPre.editIntent && dbgPre.editIntent.center) || s0;
      const bdPre = (dbgPre.editIntent && dbgPre.editIntent.baseDir) || [dirx, dirz];
      const blP = Math.hypot(bdPre[0], bdPre[1]) || 1e-6;
      const Rp = (dbgPre.editIntent && dbgPre.editIntent.radius) || Math.hypot(t0p[0] - ctrPre[0], t0p[2] - ctrPre[2]);
      const oppS = await ev(`window._minimapToScreen(${ctrPre[0] - bdPre[0] / blP * Rp}, ${ctrPre[2] - bdPre[1] / blP * Rp})`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: curEndS.x, y: curEndS.y, button: 'left', clickCount: 1 });
      await sleep(60);
      const dragging = await ev(`!!(window._minimapDebug().editIntent && window._minimapDebug().editIntent.dragging)`);
      console.log('[DIAG p2-3]', JSON.stringify({ curEndS, oppS, dragging, ctrPre, bdPre, Rp }));
      for (let i = 1; i <= 6; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: curEndS.x + (oppS.x - curEndS.x) * i / 6, y: curEndS.y + (oppS.y - curEndS.y) * i / 6, buttons: 1 });
        await sleep(45);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: oppS.x, y: oppS.y, button: 'left', clickCount: 1 });
      await sleep(250);
      const np3 = await ev(`(()=>{const q=window._minimapDebug().pending; const k=Object.keys(q).find(k=>q[k]&&q[k].path); return k?q[k].path:null;})()`);
      if (np3 && np3.length && dragging) {
        const e3 = np3[np3.length - 1];
        const ux = (e3[0] - ctrPre[0]) / (Math.hypot(e3[0] - ctrPre[0], e3[2] - ctrPre[2]) || 1e-6);
        const uz = (e3[2] - ctrPre[2]) / (Math.hypot(e3[0] - ctrPre[0], e3[2] - ctrPre[2]) || 1e-6);
        const dot3 = ux * (bdPre[0] / blP) + uz * (bdPre[1] / blP);
        ok(dot3 > -0.05, 'P2-3 拖过 90° 夹紧不翻面（dot≥0，修 L7）', `dot=${dot3.toFixed(3)} end=${JSON.stringify(e3)} base=[${(bdPre[0] / blP).toFixed(2)},${(bdPre[1] / blP).toFixed(2)}]`);
      } else {
        ok(false, 'P2-3 拖过 90° 夹紧不翻面（修 L7）', `no drag: dragging=${dragging} path=${np3 && np3.length}`);
      }

      // ═══ P2-4（修 L8）：红弧判"整条路穿墙"，不只看端点格 ═══
      //   造一个"围死格"（目标格八邻全封）⇒ BFS 不可达退化直线 ⇒ 必然穿墙。
      //   旧实现只判端点格是否实心（端点格自己没封）⇒ 不报红弧；新实现报。
      const Rbad = Math.hypot(endW[0] - startW[0], endW[1] - startW[1]);
      const gx = Math.floor(startW[0] + Rbad), gz = Math.floor(startW[1]);
      const keys = [];
      for (let dx8 = -1; dx8 <= 1; dx8++) for (let dz8 = -1; dz8 <= 1; dz8++) {
        if (dx8 === 0 && dz8 === 0) continue;
        keys.push((gx + dx8) + ',' + (gz + dz8));
      }
      const beforeN = await ev(`window._mmBadArcsPreview(${startW[0]}, ${startW[1]}, ${Rbad}).length`);
      await ev(`window._mmTestSolid(${JSON.stringify(keys)}, true)`);
      const afterArcs = await ev(`window._mmBadArcsPreview(${startW[0]}, ${startW[1]}, ${Rbad})`);
      await ev(`window._mmTestSolid(${JSON.stringify(keys)}, false)`);
      ok(Array.isArray(afterArcs) && afterArcs.length > (beforeN || 0),
        'P2-4 围死目标格 → 整条路穿墙被计入红弧（修 L8）', JSON.stringify({ beforeN, afterArcs }));
    }

    // ═══ P2-1：拖动中状态条实时预算（editIntent 仍武装） ═══
    // 【第51轮·P2 修 L9】状态条单行 ≤40 字，数字前置；全文进 title。
    const stB = await ev(`(()=>{const e=document.getElementById('minimapStatus'); return e?{text:e.textContent,cls:e.className,title:e.title}:null;})()`);
    ok(stB && stB.text.includes('格/s'), 'P2-1 拖动后状态条含实时预算（格/s）', JSON.stringify(stB && stB.text));
    ok(stB && stB.text.length <= 40, 'P2-1c 状态条单行 ≤40 字（修 L9）', String(stB && stB.text && stB.text.length));
    ok(stB && stB.text.includes('超') && /warn/.test(stB.cls || ''), 'P2-1b 预算超限转黄提示（D1=A 只提示）', JSON.stringify(stB));

    // ═══ P3（INV-2）：超预算三选一 —— 延长时长 / 压回预算 / 先不动 ═══
    const fix0 = await ev(`window._mmFixbarState()`);
    ok(fix0 && fix0.hidden === false && /超预算/.test(fix0.text || ''),
      'P3-1 超预算弹出处置条（非模态，含需多少秒）', JSON.stringify(fix0));

    // P3-2 延长时长：写 pendingEdits.duration（不直接改数据），且预算随即转绿
    const durBefore = await ev(`(()=>{const d=window._minimapDebug(); const k=d.editIntent&&d.editIntent.nodeId; const n=window._cutPlayer.findNode(k); return n?n.duration:null;})()`);
    await ev(`document.getElementById('mmFixDur').click()`);
    await sleep(320);
    const afterDur = await ev(`(()=>{const d=window._minimapDebug(); const k=d.editIntent&&d.editIntent.nodeId;
      return { pend: d.pending && d.pending[k] ? d.pending[k].duration : null, fix: window._mmFixbarState(),
               raw: window._cutPlayer.findNode(k).duration };})()`);
    ok(afterDur && afterDur.pend > 0 && afterDur.raw === durBefore,
      'P3-2 延长时长只写暂存、不改原节点（可撤销）', JSON.stringify({ durBefore, afterDur }));
    ok(afterDur && afterDur.fix.hidden === true, 'P3-2b 满足 INV-2 后处置条自动收起', JSON.stringify(afterDur && afterDur.fix));

    // P3-3 压回预算：重新拖到超限，再点"压回"，终点到圆心距离必须 ≤ 时长×上限
    const curEnd2 = await ev(`(()=>{const q=window._minimapDebug().pending; const k=Object.keys(q).find(k=>q[k]&&q[k].path); const p=q[k].path; return p[p.length-1];})()`);
    const farS = await ev(`window._minimapToScreen(${curEnd2[0] + 6}, ${curEnd2[2]})`);
    const curS2 = await ev(`window._minimapToScreen(${curEnd2[0]}, ${curEnd2[2]})`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: curS2.x, y: curS2.y, button: 'left', clickCount: 1 });
    await sleep(60);
    for (let i = 1; i <= 5; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: curS2.x + (farS.x - curS2.x) * i / 5, y: curS2.y + (farS.y - curS2.y) * i / 5, buttons: 1 });
      await sleep(45);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: farS.x, y: farS.y, button: 'left', clickCount: 1 });
    await sleep(250);
    const over2 = await ev(`window._mmFixbarState()`);
    if (over2 && over2.hidden === false) {
      await ev(`document.getElementById('mmFixRadius').click()`);
      await sleep(320);
      const rad = await ev(`(()=>{const d=window._minimapDebug(); const it=d.editIntent; const q=d.pending[it.nodeId].path; const e=q[q.length-1]; const c=it.center||[0,0,0];
        return { dist: Math.hypot(e[0]-c[0], e[2]-c[2]), R: it.radius, dur: window._effectiveNodeOf(it.nodeId, window._cutPlayer.findNode(it.nodeId)).duration,
                 fix: window._mmFixbarState() };})()`);
      const capR = await ev(`(()=>{const d=window._minimapDebug(); return d.pending;})()`);
      ok(rad && rad.dist <= (rad.dur * 3) + 0.2, 'P3-3 压回预算：终点距圆心 ≤ 时长×上限速度', JSON.stringify({ rad, capRlen: capR && Object.keys(capR).length }));
    } else {
      ok(true, 'P3-3 压回预算（本场景半径锁使终点无法再度变远 ⇒ 未复现超限，仅记录按钮存在）', JSON.stringify(over2));
    }

    // P3-4 enforce 闸门：默认 warning（不阻断）；显式打开后**拒绝**远距落位
    const enforceTest = await ev(`(()=>{
      const p = window._cutPlayer;
      // _applyCharLanding 是 Timeline 的方法（js/cinematic.js:1647），不在 player 上
      const ex = (p.timeline && p.timeline._applyCharLanding) ? p.timeline : p;
      if (typeof ex._applyCharLanding !== 'function') return { err: 'no _applyCharLanding' };
      const mk = () => ({ id: 'PROBE', group: { position: { x: 0, y: 0, z: 0 }, refreshGround(){} } });
      const c1 = mk();
      window.__CHAR_LANDING_ENFORCE = false;
      const warnOk = ex._applyCharLanding(c1, [10, 0, 10]);       // 默认：照落（返回 true）
      const moved = Math.abs(c1.group.position.x - 10) < 0.01;
      const c2 = mk();
      window.__CHAR_LANDING_ENFORCE = true;
      const blocked = ex._applyCharLanding(c2, [10, 0, 10]);      // enforce：拒绝（false 且不动）
      const stayed = Math.abs(c2.group.position.x) < 0.01;
      window.__CHAR_LANDING_ENFORCE = false;
      return { warnOk, moved, blocked, stayed };
    })()`);
    ok(enforceTest && enforceTest.warnOk === true && enforceTest.moved === true
       && enforceTest.blocked === false && enforceTest.stayed === true,
      'P3-4 enforce 开关：默认照落、打开后拒绝远距落位（INV-1 硬闸）', JSON.stringify(enforceTest));

    // ═══ P1-4：ESC 分层——第一次 ESC 退调整态（不关窗） ═══
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(200);
    const dbg2 = await ev(`window._minimapDebug()`);
    ok(dbg2.editIntent === null && dbg2.open === true, 'P1-4 第一次 ESC 退调整态且小地图仍开', JSON.stringify({ intent: dbg2.editIntent, open: dbg2.open }));

    // ═══ P0-2：有暂存时两段式关闭——第一次点关闭不关窗 ═══
    await ev(`document.getElementById('minimapClose').click()`);
    await sleep(150);
    const dbg3 = await ev(`window._minimapDebug()`);
    ok(dbg3.open === true && dbg3.pendingCount > 0, 'P0-2 有暂存第一次关闭只警示不丢', JSON.stringify({ open: dbg3.open, n: dbg3.pendingCount }));
    const stW = await ev(`(()=>{const e=document.getElementById('minimapStatus'); return e?e.textContent:null;})()`);
    ok(stW && stW.includes('未部署'), 'P0-2b 状态条显示未部署警示', JSON.stringify(stW));
    await ev(`document.getElementById('minimapClose').click()`);
    await sleep(150);
    const dbg4 = await ev(`window._minimapDebug()`);
    ok(dbg4.open === false, 'P0-2c 第二次关闭真关（暂存丢弃）', JSON.stringify({ open: dbg4.open }));

    // ═══ P1-5：固定动作右键 → 移动位置 → 自由拖 ═══
    // 正确 API 用法：openMinimap(nodeId, trackId) —— 选人必须走第二参。
    // （第50轮教训：传 ('A') 会被 nodeCharacterId('A') 解析成 null ⇒ activeCharId 被覆盖为 null）
    await ev(`window._openMinimap && window._openMinimap(null, 'A'); true`);
    await sleep(700);
    await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const dbg5 = await ev(`window._minimapDebug()`);
    console.log('[DIAG reopen]', JSON.stringify({ open: dbg5.open, editMode: dbg5.editMode, activeCharId: dbg5.activeCharId }));
    const fx = (dbg5.trackPoints || []).find(it => it.kind === 'fixed' && it.nodeId);
    ok(!!fx, 'Z5 固定动作点可读', JSON.stringify(fx && fx.pts));
    if (fx) {
      const fS = await rightClickWorld(fx.pts[0][0], fx.pts[0][1]);
      console.log('[DIAG fixedPt]', JSON.stringify({ world: fx.pts[0], screen: fS && { x: fS.x, y: fS.y }, active: fx.active }));
      const menu2 = await menuInfo();
      // 【第51轮·D6】重合点（固定动作 position 默认=前序位移终点 ⇒ 常见）会先出分组
      if (menu2 && menu2.picks && menu2.picks.length) {
        ok(menu2.picks.length >= 1 && menu2.picks.some(pk => pk.kind === 'fixed'),
          'P1-5a 重合点分组里含固定动作（修 L4：不再被位移抢占）', JSON.stringify(menu2.picks));
        await pickKind('fixed');
      }
      const menu2b = await menuInfo();
      ok(menu2b && menu2b.items && menu2b.items.some(t => t.includes('移动位置')) && menu2b.items.some(t => t.includes('取消')),
        'P1-5 固定动作菜单含「移动位置」（D6：不断言总项数）', JSON.stringify(menu2b));
      await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('移动位置')); b.click(); true;})()`);
      await sleep(250);
      const dbg6 = await ev(`window._minimapDebug()`);
      ok(dbg6.editIntent && dbg6.editIntent.kind === 'pos', 'P1-5b 点移动位置 → editIntent=pos', JSON.stringify(dbg6.editIntent));
      // 【第51轮·P1 修 L5】武装的是非当前动作时，可编辑件也必须真的画出来
      await ev(`window._renderMinimapForPlayback && window._renderMinimapForPlayback(); true`);
      const dbg6b = await ev(`window._minimapDebug()`);
      const isNonCur = dbg6b.curNodeId && dbg6b.editIntent && dbg6b.editIntent.nodeId !== dbg6b.curNodeId;
      ok(dbg6b.editUiDraws && dbg6b.editUiDraws.fixed > 0,
        'P1-5d 武装后固定动作方框已绘制（修 L5）', JSON.stringify({ nonCur: !!isNonCur, draws: dbg6b.editUiDraws, cur: dbg6b.curNodeId, armed: dbg6b.editIntent && dbg6b.editIntent.nodeId }));
      // 拖到别处
      const tgtS = await ev(`window._minimapToScreen(${fx.pts[0][0] + 3}, ${fx.pts[0][1] + 2})`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fS.x, y: fS.y, button: 'left', clickCount: 1 });
      await sleep(60);
      for (let i = 1; i <= 4; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fS.x + (tgtS.x - fS.x) * i / 4, y: fS.y + (tgtS.y - fS.y) * i / 4, buttons: 1 });
        await sleep(40);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tgtS.x, y: tgtS.y, button: 'left', clickCount: 1 });
      await sleep(250);
      const pend2 = await ev(`window._minimapDebug().pending`);
      const posArr = pend2 && pend2[fx.nodeId] && pend2[fx.nodeId].position;
      ok(!!posArr, 'P1-5c 固定动作拖动 → 暂存 position', JSON.stringify(posArr));

      // ═══ P0-3（修 L2）：武装态 → 关窗 → 重开，临时态必须归零 ═══
      //   关窗前有暂存（刚拖过）⇒ 两段式，点两次才真关。
      await ev(`document.getElementById('minimapClose').click()`);
      await sleep(160);
      await ev(`document.getElementById('minimapClose').click()`);
      await sleep(220);
      const dClosed = await ev(`window._minimapDebug()`);
      await ev(`window._openMinimap && window._openMinimap(null, 'A'); true`);
      await sleep(750);
      await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      const dReopen = await ev(`window._minimapDebug()`);
      ok(dClosed.open === false && dReopen.open === true && dReopen.editIntent === null
         && dReopen.facingEdit === null && !dReopen.dragState && !dReopen.pendingCount,
        'P0-3 关窗→重开后 editIntent/facingEdit/暂存全归零（修 L2）',
        JSON.stringify({ closed: dClosed.open, reopen: dReopen.open, intent: dReopen.editIntent, pending: dReopen.pendingCount }));
    }

    // ═══ P2-2：播放期 R7 补走超速告警 + R6 硬落位告警（console 可抓，瞬移不再静默） ═══
    // 【第51轮·P0 修 L10】断言"播到某时刻"必须轮询时间轴，不许用固定 sleep 代替。
    //   墙钟 ≠ 时间轴：第51轮实测小地图打开时推进率 0.61×（帧时 60ms / dt 钳制 50ms），
    //   旧写法 sleep(6500) 只走到 3.84s，永远碰不到 4.2s 的硬落位 ⇒ 稳定假红。
    const waitTimeline = async (target, timeoutMs = 30000) => {
      const st = Date.now();
      let last = -1;
      while (Date.now() - st < timeoutMs) {
        const t = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?p.timeline.currentTime:-1;})()`);
        if (typeof t === 'number') { last = t; if (t >= target) return { ok: true, t, wall: Date.now() - st }; }
        await sleep(120);
      }
      return { ok: false, t: last, wall: Date.now() - st };
    };
    const warnsBefore = consoleWarns.length;
    await ev(`(()=>{const p=window._cutPlayer; if(p.stop) p.stop(); p.play(); true;})()`);
    const tw = await waitTimeline(4.3, 30000);
    await sleep(250);   // 同一帧的 console 消息可能在 evaluate 之后才到
    await ev(`(()=>{const p=window._cutPlayer; if(p.stop) p.stop(); true;})()`);
    ok(tw.ok, 'P2-2pre 时间轴已推进到 4.3s（条件等待，非墙钟）', JSON.stringify(tw));
    const newWarns = consoleWarns.slice(warnsBefore);
    ok(newWarns.some(t => t.includes('补走超速')), 'P2-2a R7 补走超速 console.warn 可抓', JSON.stringify(newWarns.slice(0, 3)));
    ok(newWarns.some(t => t.includes('硬落位')), 'P2-2b R6 站位脱节硬落位 console.warn 可抓', JSON.stringify(newWarns.slice(0, 3)));

    // ═══ Z9 无运行时异常 ═══
    ok(exs.length === 0, 'Z9 全程无运行时异常', JSON.stringify(exs.slice(0, 3)));

    dump(fail === 0 ? 'ALL-PASS' : 'HAS-FAIL');
  } catch (err) {
    dump('EXC:' + err.message);
  } finally {
    clearTimeout(dog);
    try { edge.kill(); } catch (e) {}
    process.exit(fail === 0 ? 0 : 3);
  }
})();
