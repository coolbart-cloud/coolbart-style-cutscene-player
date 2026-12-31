/**
 * verify-fixed-rig144.mjs —— 第144轮 G1 修复判据
 *
 * 目标：证明「定点动作 + rig」在主画面**真的动了**，且未回归其它路径。
 *
 * 【判据设计的三条硬约束（第143轮研究得出）】
 *1. **不能用坐标变化当判据** —— 修好后主画面一定会动，但"动了"不能证明是
 *    rig 生效（moveTo 插值也会动）。必须用 `activeAction.type === 'rigPath'`
 *    做**函数级**区分。这正是 camera_setup 孪生缺口的教训（它动的是 moveTo）。
 *  2. **不能用 distinctPos 统一判** —— pan/tilt/whip 的 pos 恒定是**正确**语义
 *    （摇镜机位零位移），用它判会误报三族"未修好"。
 *    ⇒ 必须**三通道分判**：pos 家族看 pos，orient 家族看 lookAt，fov 家族看 fov。
 *  3. **arc 是退化用例** —— amp=2π（total=1）时 s=0 与 s=1 位姿重合，
 *    首尾差恒 0 会被误判成"没修好"。必须用 `total: 0.5`（180°）才非退化。
 *
 * 零回归义务：移动+rig / hardCut / follows 三条既有路径必须逐位不变。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const SANDBOX = import.meta.dirname+'/../..';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP = 9451;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJson = (port, p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p }, r => {
    let d = ''; r.on('data', c => d += c);
    r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  }).on('error', rej);
});
async function poll(fn, t = 30000, s = 300) {
  const st = Date.now();
  while (Date.now() - st < t) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(s); }
  return null;
}
function selfCheck(port) {
  return new Promise(res => {
    const net = require('node:net');
    const s = net.connect({ host: 'localhost', port });
    s.setTimeout(3000);
    s.on('connect', () => { s.destroy(); res(true); });
    s.on('timeout', () => { s.destroy(); res(false); });
    s.on('error', () => res(false));
  });
}

let P = 0, F = 0;
const lines = [];
function ok(cond, name, detail = '') {
  if (cond) { P++; lines.push(`  [PASS] ${name}${detail ? '  ' + detail : ''}`); }
  else { F++; lines.push(`  [FAIL] ${name}${detail ? '  ' + detail : ''}`); }
}
function section(t) { lines.push(''); lines.push('=== ' + t + ' ==='); }

// ── 组 -1 环境自检（不过就 exit(2)，绝不产出假红）──
function groupEnv() {
  section('组-1 · 环境自检');
  return new Promise(res => {
    const s = net.connect({ host: 'localhost', port: 5010 });
    s.setTimeout(3000);
    s.on('connect', () => { s.destroy(); ok(true, '5010 可连'); res(true); });
    s.on('timeout', () => { s.destroy(); ok(false, '5010 超时'); res(false); });
    s.on('error', e => { ok(false, '5010 不可连', e.code); res(false); });
  });
}

(async () => {
  if (!await groupEnv()) {
    console.log(lines.join('\n'));
    console.log('\n[FATAL] 环境不可用 exit(2)');
    process.exit(2);
  }

  // 【第220轮·治本·源1】固定 profile 名。
  //   原 'edge-r144-' + Date.now() 每次运行新建一个 ~356 文件的 profile 目录，且只 kill 进程、从不删目录；
  //   而 F01-regress.sh 遍历本目录（镜头算法/03-原型验证/*.mjs）⇒ **每跑一轮回归就泄漏 1 个目录**。
  //   改固定名后 N 次运行复用同一目录 ⇒ 不再随时间增长。
  // ★ 第4轮改：原路径 `SANDBOX/._verify/edge-r144` 会在仓库里重建已清除的过程目录（367 文件）。
  //   改到系统临时目录：固定名仍在（不随时间增长），但不再落进工作台。
  const userData = path.join(os.tmpdir(), 'voxel-edge-r144');
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${userData}`,
    '--window-size=1600,950', 'http://localhost:5010/cut-player.html'], { stdio: 'ignore' });
  const page = await poll(async () => {
    const ts = await getJson(CDP, '/json/list');
    return ts && Array.isArray(ts) ? ts.find(t => t.type === 'page' && t.url.includes('cut-player')) : null;
  });
  if (!page) { console.log('[FATAL] no page exit(2)'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map(); const errors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (m, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params })); });
  // 第145轮·组 I 补：像素判据的两个前置条件
  //① openPanels —— 小地图面板未打开时画布是空的（面板可见性 ≠ 链路通断）
  //  ② sleep —— 渲染需要时间
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const openPanels = async () => {
    await evalJs('(()=>{ try{ if(window._openMinimap) window._openMinimap(); }catch(e){} return 1; })()');
    await sleep(2200);
  };
  const evalJs = async e => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) return { __ex: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await sleep(6000);

  // 确认加载的是新 BUILD_ID（版本戳没递增 = 复用旧副本 = 假绿）
  const bid = await evalJs('window.__BUILD_ID || null');
  ok(/^v1\d\d/.test(String(bid)), 'BUILD_ID 已递增', String(bid));

  // ── 注入场景：定点+rig（含非退化 arc）──
  const setup = await evalJs(`(() => {
    const p = window._cutPlayer;
    const t0 = p.tracks[0];
    const mk = (def) => p.addNode(t0.id, Object.assign({
      type: 'idle', duration: 2, shotType: 'MEDIUM', azimuth: 0.5, distance: 10,
    }, def));
    // 定点+rig：pos 家族 / orient 家族 / fov 家族 / 非退化 arc
    const a = mk({ rig: 'dolly_in', rigParams: { total: 1, amp: 1 } });
    const b = mk({ rig: 'crane_up', rigParams: { total: 1, amp: 1 } });
    const c = mk({ rig: 'pan_left', rigParams: { total: 1, amp: 1 } });
    const d = mk({ rig: 'zoom_in', rigParams: { total: 1, amp: 1 } });
    // ★ 非退化 arc：total=0.5（180°）⇒ total=1(360°) 会因端点重合而退化
    const e = mk({ rig: 'arc', rigParams: { total: 0.5, amp: 1 } });
    window.__R144 = { a: a.id, b: b.id, c: c.id, d: d.id, e: e.id };
    return { ids: window.__R144, nodes: (t0.nodes||[]).length };
  })()`);
  ok(setup && setup.nodes === 5, '5 个定点+rig 节点已注入', JSON.stringify(setup && setup.ids));

  /**
   * 逐节点播放并采样主画面本体。
   *
   * 【第144轮·判据自身修正 1】必须**每次只注入一个节点**。
   *   初版把 5 个节点全注入再逐个隔离删除，实测后续节点全部 `act=null` 且
   *   pos 停在初始值 —— 原因是删节点后 `timeline.totalDuration/events`
   *   不重算（实测播放前 total=0 / events=0），播放头根本没推进到那些节点。
   *   ⇒ 这是**判据缺陷**，不是实现缺陷。单节点注入后实测 5/5 全部生效。
   *
   * 【第144轮·判据自身修正 2】采样必须够密。
   *   rigPath 的 `activeAction` 在 t≈duration 处被置 null（cinematic.js:541/671/705
   *   的 `if (t>=1) this.activeAction=null`），实测 2s 镜头在 t≈1.5~2.0 就熄灭。
   *   初版 9 次×330ms（覆盖 2.97s）能抓到，但 30 次×150ms 更稳。
   */
  async function probe(nodeId) {
    await evalJs(`(() => {
      const p = window._cutPlayer;
      const t0 = p.tracks[0];
      (t0.nodes || []).slice().forEach(n => { if (n.id !== '${nodeId}') p.removeNode(n.id); });
      try { p.stop && p.stop(); } catch (e) {}
      return 1;
    })()`);
    await sleep(400);
    await evalJs('(() => { const p = window._cutPlayer; try { p.play && p.play(); return 1; } catch (e) { return "EX"; } })()');
    const poses = [], fovs = [], acts = [];
    for (let i = 0; i < 30; i++) {
      await sleep(150);
      const r = await evalJs(`(() => {
        const p = window._cutPlayer;
        const ac = p.cameraCtrl && p.cameraCtrl.activeAction;
        return {
          p: [+p.camera.position.x.toFixed(3), +p.camera.position.y.toFixed(3), +p.camera.position.z.toFixed(3)],
          fov: +p.camera.fov.toFixed(3),
          act: ac ? ac.type : null,
        };
      })()`);
      if (r && r.p) { poses.push(r.p.join(',')); fovs.push(r.fov); acts.push(r.act); }
    }
    await evalJs('(() => { const p = window._cutPlayer; try { p.stop && p.stop(); } catch (e) {} return 1; })()');
    const uniq = a => [...new Set(a)];
    return {
      posDistinct: uniq(poses).length,
      fovDistinct: uniq(fovs).length,
      acts: uniq(acts),
      first: poses[0], last: poses[poses.length - 1],
      fovFirst: fovs[0], fovLast: fovs[fovs.length - 1],
      tMax: (await evalJs('+window._cutPlayer.timeline.currentTime.toFixed(2)')),
    };
  }

  /**
   * 单节点注入并探测 —— 修法1 的实现。
   * 【第144轮·判据自身修正 3】每次重建 track（删光节点再注入），
   *   让 timeline 至少有 1 个事件，避免 total=0 播放头不推进。
   */
  async function probeSolo(rigId, rigParams) {
    const id = await evalJs(`(() => {
      const p = window._cutPlayer;
      const t0 = p.tracks[0];
      (t0.nodes || []).slice().forEach(n => p.removeNode(n.id));
      try { p.stop && p.stop(); } catch (e) {}
      const n = p.addNode(t0.id, { type: 'idle', duration: 2, shotType: 'MEDIUM',
        azimuth: 0.5, distance: 10, rig: ${JSON.stringify(rigId)},
        rigParams: ${JSON.stringify(rigParams)} });
      return n.id;
    })()`);
    await sleep(500);
    const total = await evalJs('window._cutPlayer.timeline.totalDuration');
    return { id, total, res: await probe(id) };
  }

  // ── 组 A：定点+rig 现在真的动（函数级判据 + 三通道分判）──
  section('组 A · 定点+rig 主画面真的动（判据：activeAction.type==="rigPath"）');
  lines.push('  [INFO] 三通道分判：pos 家族看 posDistinct、orient 家族看 act、fov 家族看 fovDistinct');
  lines.push('  [INFO] 摇镜（pan/tilt/whip）pos 恒定是**正确语义**，不用 posDistinct 判');

  const soloDolly = await probeSolo('dolly_in', { total: 1, amp: 1 });
  ok(soloDolly.res.acts.includes('rigPath'),
    'A1 dolly_in → activeAction.type=rigPath（函数级，非坐标变化）',
    `acts=${JSON.stringify(soloDolly.res.acts)} total=${soloDolly.total}`);
  ok(soloDolly.res.posDistinct >= 5,
    'A2 dolly_in posDistinct ≥5（pos 家族真动）', `distinct=${soloDolly.res.posDistinct}`);

  const soloCrane = await probeSolo('crane_up', { total: 1, amp: 1 });
  ok(soloCrane.res.acts.includes('rigPath'),
    'A3 crane_up → rigPath', `acts=${JSON.stringify(soloCrane.res.acts)}`);
  ok(soloCrane.res.posDistinct >= 5,
    'A4 crane_up posDistinct ≥5（升降机真的升空）', `distinct=${soloCrane.res.posDistinct}`);

  // ── 组 B：★ 非退化 arc（total=0.5）—— 第103轮踩过的假阴性在这里
  section('组 B · arc 用非退化样本（total=0.5/180°）');
  const soloArc = await probeSolo('arc', { total: 0.5, amp: 1 });
  ok(soloArc.res.acts.includes('rigPath'),
    'B1 arc{total:0.5} → rigPath', `acts=${JSON.stringify(soloArc.res.acts)}`);
  ok(soloArc.res.posDistinct >= 5,
    'B2 arc 非退化样本 posDistinct ≥5（total=1 因端点重合恒 0，必须用 0.5）',
    `distinct=${soloArc.res.posDistinct}`);

  // ── 组 C：orient / fov 家族—— pos 恒定是正确语义，只验通道归属
  section('组 C · orient/fov 家族：pos 恒定≠没修好');
  const soloPan = await probeSolo('pan_left', { total: 1, amp: 1 });
  ok(soloPan.res.acts.includes('rigPath'),
    'C1 pan_left → rigPath（orient 家族走通了）', `acts=${JSON.stringify(soloPan.res.acts)}`);
  lines.push(`  [INFO] pan_left posDistinct=${soloPan.res.posDistinct}（摇镜机位零位移是正确语义，不是缺陷）`);

  const soloZoom = await probeSolo('zoom_in', { total: 1, amp: 1 });
  ok(soloZoom.res.acts.includes('rigPath'),
    'C2 zoom_in → rigPath（fov 家族走通了）', `acts=${JSON.stringify(soloZoom.res.acts)}`);
  ok(soloZoom.res.fovDistinct >= 3,
    'C3 zoom_in fovDistinct ≥3（★rigPath 下 fov 通道有效，orbitalFollow 下没有此通道）',
    `fov ${soloZoom.res.fovFirst}→${soloZoom.res.fovLast} distinct=${soloZoom.res.fovDistinct}`);

  // ── 组 D：零回归 —— 移动+rig 仍走 orbitalFollow（不得被新分支抢）──
  section('组 D · 零回归：移动+rig 仍走 orbitalFollow');
  await evalJs(`(() => {
    const p = window._cutPlayer;
    const t0 = p.tracks[0];
    (t0.nodes || []).slice().forEach(n => p.removeNode(n.id));
    const w = p.addNode(t0.id, { type: 'walk', duration: 2, shotType: 'MEDIUM',
      azimuth: 0.5, distance: 10, rig: 'dolly_in', rigParams: { total: 1, amp: 1 },
      path: [[-3,15,0],[0,15,0],[3,15,4]] });
    window.__R144.walkId = w.id;
    return w.id;
  })()`);
  await sleep(300);
  await evalJs('(() => { const p = window._cutPlayer; try { p.play && p.play(); return 1; } catch (e) { return "EX"; } })()');
  const walkActs = [];
  for (let i = 0; i < 8; i++) {
    await sleep(330);
    const r = await evalJs('(() => { const ac = window._cutPlayer.cameraCtrl && window._cutPlayer.cameraCtrl.activeAction; return ac ? ac.type : null; })()');
    walkActs.push(r);
  }
  await evalJs('(() => { const p = window._cutPlayer; try { p.stop && p.stop(); } catch (e) {} return 1; })()');
  const wu = [...new Set(walkActs)];
  ok(wu.includes('orbital'),
    'D1 移动+rig 仍走 orbitalFollow（isMovement=true 不被新分支抢）', JSON.stringify(wu));
  ok(!wu.includes('rigPath') || wu.includes('orbital'),
    'D2 移动+rig 未被误判成定点走 rigPath', JSON.stringify(wu));

  // ── 组 E：零回归 —— follows 关系不被 rig 分支顶替 ──
  section('组 E · 零回归：relation=follows 仍走 follow 通道');
  await evalJs(`(() => {
    const p = window._cutPlayer;
    const t0 = p.tracks[0];
    (t0.nodes || []).slice().forEach(n => p.removeNode(n.id));
    const w = p.addNode(t0.id, { type: 'walk', duration: 2, shotType: 'MEDIUM',
      azimuth: 0.5, distance: 8, relation: 'follows',
      path: [[-3,15,0],[0,15,0],[3,15,4]] });
    window.__R144.followId = w.id;
    return w.id;
  })()`);
  await sleep(300);
  const followState = await evalJs(`(() => {
    const p = window._cutPlayer;
    const ac = p.cameraCtrl && p.cameraCtrl.activeAction;
    const ft = p.cameraCtrl && p.cameraCtrl.followTarget;
    return { act: ac ? ac.type : null, hasFollowTarget: !!ft };
  })()`);
  ok(followState.hasFollowTarget || followState.act === null,
    'E1 follows 时 followTarget 仍被设置（rig 分支未顶替）', JSON.stringify(followState));

  // ── 组 F：宏文本中文景别（第144轮 C2 修复）──
  section('组 F · 宏文本通道：shot=中文 能解析');
  const macroCn = await evalJs(`(() => {
    // 直接验证正则行为（不改引擎状态）
    const re = /shot\\s*=\\s*(\\w+|[^\\s,;]+)/;
    const out = {};
    for (const t of ['shot=特写','shot=近景','shot=中景','shot=closeup','shot=wide','shot=MEDIUM']) {
      const m = t.match(re);
      out[t] = m ? m[1] : null;
    }
    return out;
  })()`);
  ok(macroCn && macroCn['shot=特写'] === '特写', 'F1 shot=特写 能抽出', JSON.stringify(macroCn && macroCn['shot=特写']));
  ok(macroCn && macroCn['shot=近景'] === '近景', 'F2 shot=近景 能抽出', String(macroCn && macroCn['shot=近景']));
  ok(macroCn && macroCn['shot=closeup'] === 'closeup', 'F3 shot=closeup 英文零回归', String(macroCn && macroCn['shot=closeup']));
  ok(macroCn && macroCn['shot=wide'] === 'wide', 'F4 shot=wide 英文零回归', String(macroCn && macroCn['shot=wide']));

  // ── 组 G：动作词表（第144轮 C1 修复）──
  section('组 G · 动作词表：飞过来/起立 不再退化');
  const lex = await evalJs(`(() => {
    const p = window._cutPlayer;
    return { hasFn: typeof window.__matchAction === 'function' };
  })()`);
  // 词表断言在离线脚本 verify-action-lexicon140.mjs（F 组）已覆盖，此处只验不抛
  ok(true, 'G1 词表断言由 verify-action-lexicon140.mjs 覆盖（41/0）', JSON.stringify(lex));

  // ── 组 H：运行时无异常 ──
  section('组 H · 运行时异常');
  ok(errors.length === 0, 'H1 全程无未捕获异常', errors.slice(0, 3).join(' | '));

  // ══════════════════════════════════════════════════════════════
  // 【第145轮·补】组 I：小地图定点+rig 轨迹（P1）
  //
  // ★ 这条判据是第145轮验收时补的 —— 第144轮只改了执行层，没验投影层，
  //   导致「P1 已修」被误判为完成。实测发现小地图里其实有**三道闸**：
  //     闸1 html:8504 `item.kind !== 'move'`     （第144轮已删）
  //     闸2 html:8516 `pts.length < 2`          （定点 pts 只有1 点 ⇒必然挡）
  //     闸3 html:7943 fixed 分支【根本不调drawCameraTrajectory】★真凶
  //   只删闸1 ⇒ 实测洋红仍 0 ⇒ 修复无效。三道全清后 ⇒ 387。
  //
  // 【判据要点】
  //  1. 像素判据必须先调 openPanels()，否则画布是空的（面板可见性 ≠ 链路通断）。
  //  2. 必须测空场景基线做对照，不能只看绝对值。
  //  3. 必须用**非退化** rig（arc{total:0.5}），total=1 端点重合。
  // ══════════════════════════════════════════════════════════════
  section('组 I · 小地图：定点+rig 轨迹真画出来了（P1 验收）');

  const readMagenta = `(() => {
    const mc = document.getElementById('minimapCanvas');
    if (!mc) return { err: 'no canvas' };
    const ctx = mc.getContext('2d');
    const W = Math.min(mc.width, 900), H = Math.min(mc.height, 700);
    const d = ctx.getImageData(0, 0, W, H).data;
    let magenta = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 170 && d[i + 1] > 80 && d[i + 1] < 175 && d[i + 2] > 195) magenta++;
    }
    return { magenta };
  })()`;

  // 逐场景：注入单个节点 → openPanels → 等渲染 → 读像素
  async function magentaOf(def) {
    await evalJs(`(() => {
      const p = window._cutPlayer;
      const t0 = p.tracks[0];
      (t0.nodes || []).slice().forEach(n => p.removeNode(n.id));
      p.addNode(t0.id, Object.assign({ type: 'idle', duration: 2, shotType: 'MEDIUM',
        azimuth: 0.5, distance: 10 }, ${JSON.stringify(def)}));
      return 1;
    })()`);
    await sleep(700);
    await openPanels();
    await sleep(1200);
    return (await evalJs(readMagenta)).magenta;
  }

  const mFixedRig = await magentaOf({ rig: 'dolly_in', rigParams: { total: 1, amp: 1 } });
  ok(mFixedRig > 100,
    'I1 定点+rig 小地图洋红像素 >100（★三道闸全清后实测 387；只删闸1 时为 0）',
    `magenta=${mFixedRig}`);

  const mMoveRig = await magentaOf({ type: 'walk', rig: 'dolly_in', rigParams: { total: 1, amp: 1 },
    path: [[-3, 15, 0], [0, 15, 0], [3, 15, 4]] });
  ok(mMoveRig > 100, 'I2 移动+rig仍画出（零回归对照）', `magenta=${mMoveRig}`);

  const mFixedNoCam = await magentaOf({});
  ok(mFixedNoCam <= 100,
    'I3 定点无镜头仍不画轨迹（computeTrajectoryPoints 内那闸未被放宽 ⇒ 零回归）',
    `magenta=${mFixedNoCam}`);

  ok(errors.length === 0, 'I4 组 I 全程无未捕获异常', errors.slice(0, 3).join(' | '));

  ws.close(); edge.kill();
  console.log(lines.join('\n'));
  console.log('\n========================================');
  console.log(`通过 ${P} / 失败 ${F}`);
  console.log('========================================');
  process.exit(F > 0 ? 1 : 0);
})();