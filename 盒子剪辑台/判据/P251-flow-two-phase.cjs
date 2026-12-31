/**
 * P251-flow-two-phase — 汇流图「拖拽改 time」两阶段提交全链验收（第276轮）
 *
 * 为什么写这个探针：
 *   P242B4-lane 的 E1/E4 断言「拖 90px ⇒ node.time 立即变 3.5」，复跑 33/2 恒红。
 *   实读源码发现汇流图 time 走的是 **两阶段提交**（doc166 §10 S5-15 选项①）：
 *     拖拽 → window.__editStaging.set()（暂存）→ renderFlowGraph 读 flowTimeOf 叠加暂存
 *     → 用户点「⚡ 部署」→ __editStaging.deploy() → deployPendingEdits() → setNodeTime 单源写
 *   所以「拖完立刻读 node.time」必然还是旧值 —— 不是功能坏，是探针只走了第一阶段。
 *
 *   但「探针漏了第二阶段」这个结论本身必须被实测证明，否则就是又一层推断。
 *   本探针把两个阶段都走完，正面判定：汇流图拖拽到底能不能真正改掉时间。
 *
 * 覆盖：
 *   T1 四条副本建成（前置，失败则整份无意义）
 *   T2 拖 +90px ⇒ 暂存层 pending.time = 3.5（第一阶段生效）
 *   T3 拖完但未部署 ⇒ node.time 仍 2.0（「未部署不落盘」是设计，不是丢数据）
 *   T4 点「⚡ 部署」⇒ node.time = 3.5（第二阶段真落盘）
 *   T5 点部署后暂存清空（避免 +1.5 反复叠加）
 *   T6 来源动作 time 逐位不变（G-03）
 *   T7 时间轴块 left 与 node.time 同源（left% × total ≈ 3.5）
 *   T8 再拖 +60px 不部署、直接点「↺ 还原」⇒ node.time 保持 3.5（还原只清暂存）
 *   T9 还原后暂存清空
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const PORT = 9433;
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
  const profile = path.join(ROOT, '判据', 'p251prof-' + PORT);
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
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev2 = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  // 真实鼠标拖动：按下 → 6 段移动 → 抬起（与 P242B4 同协议，保证可比）
  const drag = async (x1, y1, dx) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + dx * i / 6, y: y1, button: 'left', buttons: 1 });
      await sleep(50);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1 + dx, y: y1, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(600);
  };
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
    await sleep(80);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(700);
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(7000);

  const ready = await ev2(`(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()`);
  ok(ready === true, 'A0 页面就绪（_cutPlayer 存在）', String(ready));
  if (ready !== true) {
    console.log('__P251_RESULT__');
    console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
    edge.kill(); process.exit(1);
  }

  // ═══ 前置：清场 + 建四副本 ═══
  const setup = await ev2(`(()=>{
    const p = window._cutPlayer;
    p.cameraTrack.nodes.length = 0;
    p.tracks.forEach(t => { t.nodes.length = 0; });
    if (p.tracks.length < 2) p.addTrack('hero', [10, 15, 0]);
    p.tracks[0].position = [0, 15, 0];
    if (p.tracks[1]) p.tracks[1].position = [10, 15, 0];
    const src = p.addNode('A', { type:'walk', duration:3 }, 2);
    p.addCameraNode({ type:'converge', group:'A,B', radius:8, duration:1.5 }, 2);
    const rs = [1,2,3,4].map(l => p.createCopy(src.id, l));
    // 先把暂存层清空，避免上一轮残留
    if (window.__editStaging) window.__editStaging.revert();
    window._refreshAll();
    return { srcId: src.id, srcTime: src.time, oks: rs.map(x=>x.ok), reasons: rs.map(x=>x.reason),
             copies: p.cameraTrack.nodes.filter(n=>n.copyOf).map(n=>({ id:n.id, lane:n.lane, time:n.time })) };
  })()`);
  ok(setup && setup.oks.every(Boolean), 'T1 四条副本全部建成', JSON.stringify(setup && setup.reasons));
  await ev2(`(()=>{ const b=document.getElementById('expandFlowBtn'); if(b) b.click(); return 1; })()`);
  await sleep(600);

  // ═══ 第一阶段：拖拽进暂存 ═══
  const pre = await ev2(`(()=>{
    const p = window._cutPlayer;
    const n2 = p.cameraTrack.nodes.find(n=>n.copyOf && n.lane===2);
    const g = document.querySelector('#flowCanvas g[data-node-id="' + n2.id + '"]');
    if (!g) return { err:'no g' };
    g.scrollIntoView({ block:'center', inline:'center' });
    const r = g.querySelector('rect').getBoundingClientRect();
    const src = p.findNode(n2.copyOf);
    const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="' + n2.id + '"]');
    return { id:n2.id, time:n2.time, srcId:src.id, srcTime:src.time, total:p.getTotalDuration(),
             left: row ? row.style.left : null,
             x:r.left + r.width/2, y:r.top + r.height/2, rect:{l:Math.round(r.left),t:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)} };
  })()`);
  ok(pre && pre.x > 0 && pre.rect && pre.rect.w > 10, 'T1b 能定位到 F2 节点屏幕坐标', JSON.stringify(pre && pre.rect));
  ok(pre && pre.time === 2, 'T1c 前置：F2 副本初始 time = 2.0', JSON.stringify(pre && pre.time));

  if (pre && pre.x > 0) {
    await drag(pre.x, pre.y, 90);   // FLOW_PX_PER_SEC=60 ⇒ +90px = +1.5s

    const s1 = await ev2(`(()=>{
      const p = window._cutPlayer;
      const n2 = p.cameraTrack.nodes.find(n=>n.id==='${pre.id}');
      const pd = window.__editStaging ? window.__editStaging.pending('${pre.id}') : null;
      const n = window.__editStaging ? window.__editStaging.snapshot().size : -1;
      const cnt = document.getElementById('flowCommitCount');
      const bd = document.getElementById('flowDeployBtn');
      return { nodeTime:n2 && n2.time, pending:pd, stageCount:n, commitText:cnt&&cnt.textContent,
               deployDisabled: bd ? bd.disabled : null };
    })()`);
    ok(s1 && s1.pending && s1.pending.time === 3.5,
      'T2 拖 +90px ⇒ 暂存层 pending.time = 3.5（第一阶段生效）', JSON.stringify(s1 && s1.pending));
    ok(s1 && s1.nodeTime === 2,
      'T3 未部署 ⇒ node.time 仍 2.0（两阶段设计，不是丢数据）', JSON.stringify(s1 && s1.nodeTime));
    ok(s1 && s1.stageCount === 1 && s1.deployDisabled === false,
      'T3b 提交面板角标=暂存 1 且「部署」按钮已启用', JSON.stringify(s1 && { n:s1.stageCount, txt:s1.commitText, disabled:s1.deployDisabled }));

    // ═══ 第二阶段：点「⚡ 部署」 ═══
    const btn = await ev2(`(()=>{
      const b = document.getElementById('flowDeployBtn');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height };
    })()`);
    ok(btn && btn.w > 4, 'T4a 「⚡ 部署」按钮真实可点（有尺寸）', JSON.stringify(btn));
    if (btn && btn.w > 4) {
      await clickAt(btn.x, btn.y);
      const s2 = await ev2(`(()=>{
        const p = window._cutPlayer;
        const n2 = p.cameraTrack.nodes.find(n=>n.id==='${pre.id}');
        const src = p.findNode('${pre.srcId}');
        const row = document.querySelector('.tl-cam-track[data-lane="2"] [data-node-id="${pre.id}"]');
        const n = window.__editStaging ? window.__editStaging.snapshot().size : -1;
        return { nodeTime:n2 && n2.time, srcTime:src && src.time,
                 left: row ? row.style.left : null, total:p.getTotalDuration(), stageCount:n };
      })()`);
      ok(s2 && s2.nodeTime === 3.5,
        'T4 点「⚡ 部署」⇒ node.time 真落盘 3.5（两阶段全链通）', JSON.stringify(s2 && s2.nodeTime));
      ok(s2 && s2.stageCount === 0,
        'T5 部署后暂存清空（不会 +1.5 反复叠加）', JSON.stringify(s2 && s2.stageCount));
      ok(s2 && Object.is(s2.srcTime, pre.srcTime) && s2.srcTime === 2,
        'T6 G-03 来源动作 time 逐位不变（===）', JSON.stringify({ before:pre.srcTime, after:s2 && s2.srcTime }));
      const leftOk = s2 && s2.left && Math.abs(parseFloat(s2.left) / 100 * s2.total - 3.5) < 0.05;
      ok(leftOk, 'T7 时间轴块 left 与 node.time 同源（≈3.5）', JSON.stringify(s2 && { left:s2.left, total:s2.total }));

      // ═══ 还原：拖了但不部署，直接 ↺还原 ═══
      const pre2 = await ev2(`(()=>{
        const g = document.querySelector('#flowCanvas g[data-node-id="${pre.id}"]');
        if (!g) return null;
        g.scrollIntoView({ block:'center', inline:'center' });
        const r = g.querySelector('rect').getBoundingClientRect();
        return { x:r.left+r.width/2, y:r.top+r.height/2 };
      })()`);
      if (pre2 && pre2.x > 0) {
        await drag(pre2.x, pre2.y, 60);   // +1.0s ⇒ 暂存 4.5
        const rb = await ev2(`(()=>{
          const b = document.getElementById('flowRevertBtn');
          if (!b) return null;
          const r = b.getBoundingClientRect();
          return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width };
        })()`);
        if (rb && rb.w > 4) {
          await clickAt(rb.x, rb.y);
          const s3 = await ev2(`(()=>{
            const p = window._cutPlayer;
            const n2 = p.cameraTrack.nodes.find(n=>n.id==='${pre.id}');
            const n = window.__editStaging ? window.__editStaging.snapshot().size : -1;
            return { nodeTime:n2 && n2.time, stageCount:n };
          })()`);
          ok(s3 && s3.stageCount === 0, 'T9 还原后暂存清空', JSON.stringify(s3 && s3.stageCount));
          ok(s3 && s3.nodeTime === 3.5,
            'T8 未部署就还原 ⇒ node.time 保持 3.5（还原只清暂存，不动已部署值）', JSON.stringify(s3 && s3.nodeTime));
        } else {
          ok(false, 'T9a 「↺ 还原」按钮可点', JSON.stringify(rb));
        }
      }
    }
  }

  console.log('__P251_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures, exceptions: exs.slice(0, 5) }, null, 2));
  edge.kill();
  process.exit(fail === 0 ? 0 : 1);
})();
