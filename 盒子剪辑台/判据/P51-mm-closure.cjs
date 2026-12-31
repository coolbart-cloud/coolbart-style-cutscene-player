/**
 * P51-mm-closure.cjs —— 第51轮新增判据：小地图位移闭环四断言
 *
 * 为什么合并成一个文件（工单 §九 列了四条）：
 *   四条都需要"起一次 headless Edge + 打开小地图 + 造三动作场景"，拆成四个文件
 *   = 四次浏览器冷启动（每次 ~15s）+ 四份重复的场景搭建，且四条共享同一份前置状态。
 *   本仓库已有先例：P-minimap-gaming 是一个 judgment 内 16 条子断言。
 *   故：**一个 judgment / 四条子断言**，manifest 一条登记，输出逐条可读。
 *
 * 断言（对应工单 §九）：
 *   R1 播放期时间轴推进率：小地图开/关两态各播 6s，time/wall ≥ 0.95   （修 L1）
 *   R2 状态机生命周期：open→arm→close→reopen 后 editIntent/facingEdit/暂存全归零（修 L2）
 *   R3 右键不 seek：右键任意动作点前后 timeline.currentTime 完全不变    （修 L3）
 *   R4 重合点消歧：同点固定+位移共存时菜单出"选择动作"分组且两类都能选到（修 L4）
 *
 * 纪律（工单 §九，写进 manifest 说明）：
 *   凡断言"播放到某时刻后应发生 X"，必须轮询 timeline.currentTime，禁止用固定 sleep。
 *   墙钟 ≠ 时间轴：第51轮实测小地图打开时 0.61×（帧时 60ms / dt 钳制 50ms）。
 *
 * 依赖：需要 5010 在跑（requires: server5010）。退出码 0=全绿，3=有红。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9457;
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
  const profile = path.join(os.tmpdir(), 'voxel-edge-mmclosure-' + PORT);
  // 【口径说明·重要】本判据**不加 --disable-gpu**（与其它探针不同）。
  //   实测对照（同场景同机播 6.3s）：
  //     · 有 GPU（默认 headless）：帧时 9~15ms，推进率 0.99×
  //     · --disable-gpu（纯软件）：帧时 60~120ms，推进率 0.69~0.75×
  //   后者慢在 PIP 的两个 WebGL 渲染器被 CPU 光栅化（小地图节流救不了它），
  //   属"自动化环境特供"的瓶颈，不是用户真实浏览器的手感（工单 §十二 未取证项 2 的答案）。
  //   若给本判据加 --disable-gpu，R1a 必然假红且与真实体验无关。
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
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
    pend.set(i, m => { clearTimeout(timer); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const dump = tag => { console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 4), fatal: tag })); };
  const dog = setTimeout(() => { dump('watchdog'); try { edge.kill(); } catch (e) {} process.exit(4); }, 300000);

  try {
    await send('Runtime.enable');
    await sleep(2500);

    // ═══ 前置场景：固定 + 位移 + 固定（第三个的 position 刻意与前序位移起点脱节） ═══
    const setup = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      while (p.tracks.length > 1) p.removeTrack(p.tracks[p.tracks.length-1].id);
      const T = p.tracks[0];
      T.nodes.length = 0;
      p.addNode(T.id, { type:'wave', duration:2 }, 0.5);
      const mv = p.addNode(T.id, { type:'walk', duration:2.5, path:[[8,0,8],[10,0,8]] }, 3.5);
      const w3 = p.addNode(T.id, { type:'wave', duration:1.5 }, 6.5);
      // 刻意让第三个固定动作的站位 = 位移**起点** ⇒ 与位移起点重合（L4 的日常成因：
      //   固定动作 position 默认由 resolveNodePosition 从前序位移派生，没手挪过就必然重合）。
      w3.position = [8, 0, 8];
      window._refreshAll && window._refreshAll();
      return { mvId: mv.id, w3Id: w3.id, n: T.nodes.length };
    })()`);
    ok(setup && setup.n === 3, 'S0 场景建成（2 固定 + 1 位移）', JSON.stringify(setup));

    // ═══ R1 播放期时间轴推进率（修 L1） ═══
    // 先跑一整轮"丢弃样本"（不进断言）：P0 实测首播有一次冷启动停顿（单帧 ~1.3s，
    //   首次 PIP 初始化 + 首帧绘制），会把 6s 窗口的推进率压到 0.67。
    //   判据要测的是**稳态**（用户在连续播放时的体验），所以第一窗丢弃、第二窗才计分。
    await ev(`window._openMinimap && window._openMinimap(null, 'A'); true`);
    await sleep(900);
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); p.play(); return true;})()`);
    await sleep(5000);
    await ev(`(()=>{const p=window._cutPlayer; p.stop(); return true;})()`);
    await sleep(300);

    const measureRate = async (openMap) => {
      if (openMap) await ev(`window._isMinimapOpen && !window._isMinimapOpen() ? (window._openMinimap && window._openMinimap(null,'A'), true) : true`);
      else await ev(`(window._isMinimapOpen && window._isMinimapOpen()) ? (document.getElementById('minimapClose').click(), document.getElementById('minimapClose').click(), true) : true`);
      await sleep(openMap ? 800 : 400);
      await ev(`(()=>{ window.__t0=performance.now(); const p=window._cutPlayer; p.stop(); p.play(); return true; })()`);
      const wallStart = Date.now();
      // 轮询时间轴（纪律：不用固定 sleep 断言"播到某时刻"）
      let t = 0;
      while (Date.now() - wallStart < 6300) {
        t = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?+p.timeline.currentTime.toFixed(3):0;})()`);
        await sleep(150);
      }
      const wall = (Date.now() - wallStart) / 1000;
      await ev(`(()=>{const p=window._cutPlayer; p.stop(); return true;})()`);
      return { t: +t, wall: +wall.toFixed(2), rate: +(t / wall).toFixed(3) };
    };
    const rateOpen = await measureRate(true);
    ok(rateOpen.rate >= 0.95, 'R1a 小地图打开时推进率 ≥0.95（修 L1）', JSON.stringify(rateOpen));
    const rateClosed = await measureRate(false);
    ok(rateClosed.rate >= 0.95, 'R1b 小地图关闭时推进率 ≥0.95（对照）', JSON.stringify(rateClosed));

    // ═══ R2 状态机生命周期（修 L2） ═══
    await ev(`window._openMinimap && window._openMinimap(null, 'A'); true`);
    await sleep(800);
    const dPre = await ev(`window._minimapDebug()`);
    const mvPt = (dPre.trackPoints || []).find(it => it.nodeId === setup.mvId && it.kind === 'move');
    ok(!!mvPt, 'R2pre 位移点可读', JSON.stringify(mvPt && mvPt.pts));
    // 右键 → 选"改终点"武装
    const endW = mvPt.pts[mvPt.pts.length - 1];
    const endS = await ev(`window._minimapToScreen(${endW[0]}, ${endW[1]})`);
    const rightClick = async (wx, wz) => {
      const s = await ev(`window._minimapToScreen(${wx}, ${wz})`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s.x, y: s.y, button: 'right', clickCount: 1 });
      await sleep(60);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s.x, y: s.y, button: 'right', clickCount: 1 });
      await sleep(250);
      return s;
    };

    // ═══ R3 右键不 seek（修 L3）——必须在武装之前测，避免被菜单状态干扰 ═══
    const tB = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?+p.timeline.currentTime.toFixed(4):-1;})()`);
    await rightClick(endW[0], endW[1]);
    const tA = await ev(`(()=>{const p=window._cutPlayer; return p&&p.timeline?+p.timeline.currentTime.toFixed(4):-1;})()`);
    ok(Math.abs(tA - tB) < 1e-6, 'R3 右键任意动作点不 seek（时间轴完全不变，修 L3）', `${tB} → ${tA}`);

    // ═══ R4 重合点消歧（修 L4） ═══
    // 关掉菜单，右键"固定动作点"（它与前序位移起点/终点是否重合由场景决定）
    await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(m) m.remove(); return true;})()`);
    const dNow = await ev(`window._minimapDebug()`);
    // 取"与位移起点重合"的固定动作（场景里刻意造的那个）
    const fx = (dNow.trackPoints || []).find(it => it.kind === 'fixed' && it.nodeId === setup.w3Id)
            || (dNow.trackPoints || []).find(it => it.kind === 'fixed' && it.nodeId);
    if (fx) {
      await rightClick(fx.pts[0][0], fx.pts[0][1]);
      const menu = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return null;
        return { head:(m.querySelector('.minimap-menu-head')||{}).textContent||'',
                 picks:[...m.querySelectorAll('.minimap-menu-pick')].map(b=>({kind:b.dataset.kind,label:b.textContent})) };})()`);
      // 场景里两个固定动作 position 相同（都派生自 spawn）⇒ 必然重合 ⇒ 必须出分组
      ok(menu && menu.picks && menu.picks.length >= 2 && /个动作/.test(menu.head || ''),
        'R4a 重合点先出「选择动作」分组（修 L4）', JSON.stringify(menu));
      // 从分组里选固定动作 → 必须能选中，且重开菜单含"移动位置"
      const picked = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return false;
        const b=[...m.querySelectorAll('.minimap-menu-pick')].find(b=>b.dataset.kind==='fixed'); if(!b) return false; b.click(); return true;})()`);
      await sleep(260);
      const menu2 = await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); if(!m) return null;
        return [...m.querySelectorAll('.minimap-menu-item')].map(b=>b.textContent);})()`);
      ok(picked && menu2 && menu2.some(t => t.includes('移动位置')),
        'R4b 分组内可选到固定动作并出「移动位置」', JSON.stringify({ picked, menu2 }));
      // 武装 → 关闭 → 重开
      await ev(`(()=>{const m=document.querySelector('.minimap-action-menu'); const b=[...m.querySelectorAll('.minimap-menu-item')].find(b=>b.textContent.includes('移动位置')); if(b) b.click(); return true;})()`);
      await sleep(250);
    } else {
      ok(false, 'R4a 重合点先出「选择动作」分组（修 L4）', 'no fixed point');
      ok(false, 'R4b 分组内可选到固定动作并出「移动位置」', 'no fixed point');
    }
    const dArmed = await ev(`window._minimapDebug()`);
    ok(!!(dArmed.editIntent), 'R2a 已武装（前置：editIntent 非空）', JSON.stringify(dArmed.editIntent));
    await ev(`document.getElementById('minimapClose').click()`);
    await sleep(200);
    // 无暂存时一次即关；有暂存再点一次兜底
    await ev(`(()=>{const d=window._minimapDebug(); if(d.open) document.getElementById('minimapClose').click(); return true;})()`);
    await sleep(220);
    await ev(`window._openMinimap && window._openMinimap(null, 'A'); true`);
    await sleep(800);
    const dRe = await ev(`window._minimapDebug()`);
    ok(dRe.open === true && dRe.editIntent === null && dRe.facingEdit === null && !dRe.pendingCount,
      'R2b 关窗→重开后临时态全归零（修 L2）',
      JSON.stringify({ open: dRe.open, intent: dRe.editIntent, facing: dRe.facingEdit, pending: dRe.pendingCount }));

    ok(exs.length === 0, 'R5 全程无运行时异常', JSON.stringify(exs.slice(0, 3)));

    console.log(`\n结果：${pass}/${pass + fail} 通过，失败 ${fail}`);
    dump(fail === 0 ? 'ALL-PASS' : 'HAS-FAIL');
  } catch (err) {
    dump('EXC:' + err.message);
  } finally {
    clearTimeout(dog);
    try { edge.kill(); } catch (e) {}
    process.exit(fail === 0 ? 0 : 3);
  }
})();
