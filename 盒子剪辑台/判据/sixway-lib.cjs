/**
 * sixway-lib.cjs — 六方对比盘点专用公共探针库（第141轮）
 *
 * 存在理由：第140轮七版探针反复踩同一批坑（对象路径、数据类型、面板可见性、
 * path 格式、pts 类型混淆）。这里把已验证的正确用法固化，Agent 直接复用，
 * 不必重新踩坑，也不必各自发明 evalJs 拼接方式。
 *
 * 已验证的硬事实（第140轮活页面实测）：
 *  - window._cutPlayer 顶层即播放器，没有 p.player
 *  - 两个 pts 类型不同：collectTrackPoints→[[x,z]] 数组；sampleNodeCameraTrajectory→[{x,y,z}] 对象
 *  - path 元素必须是数组 [x,y,z]，注入 {x,z} 会让 pts 全 null
 *  - 面板可见性 ≠ 链路通断：调用 openMinimap 前 canvas 全 visible:false
 *  - collectTrackPoints 有缓存，改字段后必须重开面板才能读到新值
 *  - CDP 必须连 localhost:5010（127.0.0.1 连不上），必须按 url 过滤 target
 *
 * 用法：
 *   const L = require('./sixway-lib.cjs');
 *   const cx = await L.boot(9401);          // 起 Edge + 连页 + 自检，不过则 exit(2)
 *   const r = await cx.evalJs(`(()=>{ ... })()`);
 *   await cx.shot('name');
 *   await cx.close();
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
// 第176轮注：fs 已在本文件更下方导入（purgeStaleProfiles 直接复用那个 fs），
//            此处**不要**重复 require('node:fs') —— 会抛 Identifier 'fs' has already been declared。
const fs = require('node:fs');

const SANDBOX = require('node:path').join(__dirname,'..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://localhost:5010/cut-player.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getJson(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p }, r => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
    }).on('error', rej);
  });
}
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

// ---------- 页内注入脚本：页面加载前先挂探针，避免抓不到早期调用 ----------
// 注意：这里只做「读」和「记录」，不改任何业务状态。
const PRELOAD = `
(() => {
  window.__SW_LOG = { calls: [], errors: [] };
  const wrap = (obj, name) => {
    try {
      if (!obj || typeof obj[name] !== 'function') return;
      const orig = obj[name];
      obj[name] = function (...a) {
        try { window.__SW_LOG.calls.push({ fn: name, args: a.slice(0, 3) }); } catch (e) {}
        return orig.apply(this, a);
      };
    } catch (e) {}
  };
  window.addEventListener('error', e => { window.__SW_LOG.errors.push(String(e.message).slice(0, 200)); });
})();
`;

/**
 * 【第176轮·治本】清理过期的Edge 临时 profile 目录。
 *
 * ★ 为什么必须有（真实事故）：
 *   boot() 每次都在 判据/ 下新建 `edge-lib-<port>-<timestamp>` 用户数据目录，
 *   **从不清理**。单profile 约 8MB；本项目多轮密集验证（每轮 4 个探针 × 反复跑）
 *   后堆积到 **2257 个目录 ≈ 18GB**，把 D 盘撑到 100% 满。
 *   磁盘满的直接后果：写文件被截断 —— `cut-player.html` 曾一度变成**0 字节**
 *   （md5 = d41d8cd9...），源码差点丢失，只能从副本救回。
 *   ⇒ 这不是"环境问题"，是 boot() 的**资源泄漏缺陷**，必须由库自己兜住。
 *
 * ★ 为什么只删"过期"的而不是全删：
 *   - 正在被 Edge 占用的目录删不掉（Windows 文件锁）⇒ 强删会抛异常；
 *   - 并行 Agent 可能正用别的端口的 profile ⇒ 全删会打断别人。
 *   故只删**创建时间超过 TTL**的（默认 2 小时），既安全又足以拦住泄漏。
 *
 * ★ 失败必须静默：清理是"锦上添花"，绝不能因为删不掉就让整个探针失败。
 *   （maxDepth受限的递归删除在 Windows 上对深层目录常会留残片。）
 *
 * @param {number} ttlMs 只删比这更老的 profile
 * @returns {{scanned:number, removed:number, failed:number}}
 */
function purgeStaleProfiles(ttlMs, budgetMs, t0) {
  const dir = path.join(SANDBOX, '判据');
  const TTL = ttlMs || 2 * 60 * 60 * 1000;
  // 【P273】预算制。默认 20s（`boot` 可经 opts.purgeBudgetMs 覆盖）。
  //   事故：2026-10-20 外部探针套件并发跑批，edge-* 目录被反复占用，同步 unlink
  //   逐个慢失败（实测 ~100ms/文件），purge 无预算 ⇒ 单次 boot 被拖 30 分钟以上，
  //   且**同步 fs 阻塞事件循环 ⇒ 调用方 setTimeout 看门狗都不响**（P270 两次悬挂即此因）。
  //   t0 由 boot 统一传入 ⇒ purge1/purge2/CAP 三段共享同一个预算窗口（总量 ≤ budgetMs）。
  const BUDGET = budgetMs != null ? budgetMs : 20000;
  const START = t0 != null ? t0 : performance.now();
  const stat = { scanned: 0, removed: 0, failed: 0, budgetExceeded: false };
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return stat; }
  // 按 mtime 升序处理 ⇒ 预算耗尽前优先杀最旧的（每次 boot 都有确定进展，不会被中间的"新目录"饿死）
  let withTime = [];
  for (const name of names) {
    if (!name.startsWith('edge-')) continue;
    stat.scanned++;
    try { withTime.push({ name, p: path.join(dir, name), mtimeMs: fs.statSync(path.join(dir, name)).mtimeMs }); }
    catch (e) { stat.failed++; }
  }
  withTime.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const now = Date.now();
  for (const it of withTime) {
    if (performance.now() - START > BUDGET) { stat.budgetExceeded = true; break; }
    const p = it.p;
    try {
      if (now - it.mtimeMs < TTL) continue;   // 还很新 ⇒ 可能正在用
      rmrfShallow(p, t0, BUDGET);
      if (!fs.existsSync(p)) stat.removed++;
      else stat.failed++;
    } catch (e) { stat.failed++; }
  }
  return stat;
}

/**
 * 删一个 profile 目录（尽力而为）。
 * 不用 fs.rmSync(recursive) —— Windows 上它对深层目录容易抛 EPERM/EBUSY；
 * 逐层 bottom-up 删除 + 忽略单个文件失败，实测最稳。
 * 【P273】t0/budgetMs 可选：传入即受总预算约束（超预算立刻停手，留残片给下次，
 *   与"文件被占用"的既有语义一致）；不传则保持旧的无预算行为（兼容直接调用方）。
 */
function rmrfShallow(target, t0, budgetMs) {
  if (t0 != null && budgetMs != null && performance.now() - t0 > budgetMs) return; // 预算耗尽，停手
  try { fs.chmodSync(target, 0o666); } catch (e) {}
  let entries;
  try { entries = fs.readdirSync(target, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    if (t0 != null && budgetMs != null && performance.now() - t0 > budgetMs) return; // 每个文件前都查
    const child = path.join(target, ent.name);
    if (ent.isDirectory()) {
      rmrfShallow(child, t0, budgetMs);
    } else {
      try { fs.unlinkSync(child); } catch (e) { /* 被占用，放弃该文件 */ }
    }
  }
  try { fs.rmdirSync(target); } catch (e) { /* 非空或被占用，留给下次 */ }
}

/**
 * 起浏览器 + 连页 + 环境自检组。不过则直接 exit(2)，绝不产出假红。
 * @param {number} cdpPort 端口，避免多个 Agent 互相抢占
 * @param {object} [opts]
 * @param {boolean} [opts.webgl] 走 SwiftShader 软件 WebGL（默认 --disable-gpu）
 * @param {string}  [opts.profileTag] profile 目录 tag（默认 'lib'；多库区分用 'libgl'）
 * @param {boolean} [opts.purge=false] 逃生开关：整段跳过 profile 清理（同步 fs 慢失败时会堵死事件循环）
 * @param {number}  [opts.purgeBudgetMs=20000] 清理三阶段共享的总预算（ms），超时停手留给下次 boot
 */
async function boot(cdpPort, opts = {}) {
  if (!await selfCheck(5010)) {
    console.error('[FATAL] 5010 不可连 —— 先起服务：DEPLOY_RUN_PORT=5010 node server.mjs（后台任务）');
    process.exit(2);
  }
  console.error('[env] 5010 OPEN');

  // 【第176轮·治本】先清过期 profile，再开新的 —— 防止 boot 反复调用把磁盘撑爆。
  // 【P273】预算制 + 逃生开关：purge 是同步 fs，慢失败时会把调用方事件循环堵死
  //   （见 purgeStaleProfiles 注释里 2026-10-20 事故）。故：
  //   · opts.purge === false ⇒ 整段跳过（探测必须秒起时的逃生开关）；
  //   · opts.purgeBudgetMs ⇒ 覆盖默认 20s 预算；
  //   · 预算耗尽只打印观测行，绝不因此让 boot 失败（清理延后到下次 boot）。
  const budgetMs = opts.purgeBudgetMs;
  // 三段清理（purge 2h / purge 30min / CAP 硬删）共享同一个预算窗口 ⇒ 总量 ≤ budgetMs
  const cleanT0 = performance.now();
  const reportClean = (tag, st) => {
    if (st.removed || st.failed || st.budgetExceeded) {
      const extra = st.budgetExceeded ? ` / 预算耗尽已停手（剩余留给下次 boot）` : '';
      console.error(`[clean] ${tag}:扫描 ${st.scanned} / 删 ${st.removed} / 失败 ${st.failed}${extra}`);
    }
  };
  if (opts.purge !== false) {
    const purge = purgeStaleProfiles(undefined, budgetMs, cleanT0);
    reportClean('stale Edge profiles', purge);
    const purge2 = purgeStaleProfiles(30 * 60 * 1000, budgetMs, cleanT0);
    reportClean('Edge profiles(30min)', purge2);
  } else {
    console.error('[clean] opts.purge=false ⇒ 跳过 profile 清理（逃生开关；请确认磁盘不会因此膨胀）');
  }
  // —— 硬上限兜底：无论 TTL 判定如何，只要 profile 总数超阈值，就按"从旧到新"删到阈值 ——
  //   这道闸拦住 TTL 的漏网场景（如同一分钟内跑了几十个探针，全都"很新"）。
  const CAP = 20;
  let over = 0, capExceeded = false;
  try {
    const all = fs.readdirSync(path.join(SANDBOX, '判据'))
      .filter(n => n.startsWith('edge-'));
    if (all.length > CAP) {
      const withTime = all.map(n => {
        const p = path.join(SANDBOX, '判据', n);
        try { return { p, t: fs.statSync(p).mtimeMs }; } catch (_) { return null; }
      }).filter(Boolean).sort((a, b) => a.t - b.t);
      const excess = withTime.length - CAP;
      for (let i = 0; i < excess; i++) {
        if (performance.now() - cleanT0 > (budgetMs != null ? budgetMs : 20000)) { capExceeded = true; break; }
        rmrfShallow(withTime[i].p, cleanT0, budgetMs != null ? budgetMs : 20000);
        over++;
      }
      console.error(`[clean] Edge profiles 超上限(${all.length} > ${CAP})：按从旧到新删除 ${over} 个${capExceeded ? '（预算耗尽，剩余留给下次）' : ''}`);
    }
  } catch (e) { /* 清理是锦上添花，失败静默 */ }

  // 【第220轮·治本·源2】固定 profile 名。
  //   原 `edge-lib-${cdpPort}-${Date.now()}` 每次 boot 新建目录，靠本函数自己 purge 兜底；
  //   但**直连 spawn 的探针不走 boot**，那批 profile 无人清理（第218轮结论不完整）。
  //   改为固定名后，N 次运行复用同一目录 ⇒ 从源头消除累积，purge 降级为兜底。
  //   profileTag 供多库区分（'lib' 主库 / 'libgl' WebGL 库），避免同名抢锁。
  const profileTag = opts.profileTag || 'lib';
  const userData = path.join(SANDBOX, '判据', `edge-${profileTag}-${cdpPort}`);
  const edge = spawn(EDGE, [
    '--headless=new',
    ...(opts.webgl
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl']
      : ['--disable-gpu']),
    '--no-first-run',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userData}`,
    '--window-size=1600,950', URL,
  ], { stdio: 'ignore' });

  const page = await poll(async () => {
    const ts = await getJson(cdpPort, '/json/list');
    return ts && Array.isArray(ts) ? (ts.find(t => t.type === 'page' && t.url.includes('cut-player')) || null) : null;
  });
  if (!page) { console.error('[FATAL] no page target exit(2)'); edge.kill(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });

  let mid = 0; const pend = new Map();
  const errors = []; const consoleErrs = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrs.push((m.params.args || []).map(a => a.value || a.description).join(' ').slice(0, 200));
    }
  };
  const send = (method, params = {}) => new Promise(res => {
    const i = ++mid; pend.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  await send('Runtime.enable'); await send('Page.enable');
  // 页面加载后再注入包裹（此时 _cutPlayer 已存在）
  await sleep(2500);
  await send('Runtime.evaluate', { expression: PRELOAD });
  await sleep(3500);

  const ctx = {
    errors, consoleErrs,

    /**
     * 【第153轮新增·关键】强制重载页面并等待工作台重建。
     * ★ 为什么必须有：boot() 只 attach 到**已存在**的 cut-player 标签页，**从不 navigate/reload**。
     *   ⇒ 改完 cut-player.html / js/*.js 后再跑探针，浏览器里跑的仍是**修改前的旧页面**，
     *     探针会给出「代码没生效」的假结论（P-2 验证就是这样被误导的）。
     *   ⇒ 任何「验证业务代码修改」的探针，boot 后必须先调本函数，否则测的是旧页面。
     * 用法：const cx = await L.boot(9401); await cx.reload(); await cx.openPanels();
     */
    async reload() {
      await send('Page.enable');
      await send('Page.reload', { ignoreCache: true });
      // 页面要重建 _cutPlayer + 解析全部模块；PRELOAD 包裹也需重新注入。
      // 耗时参照 boot 的2500+3500ms，此处给足，避免"注入过早 ⇒ _cutPlayer 还不存在"。
      await sleep(2500);
      await send('Runtime.evaluate', { expression: PRELOAD });
      await sleep(3500);
      const alive = await ctx.evalJs('(()=> !!(window._cutPlayer && window._cutPlayer.tracks))()');
      if (alive !== true) {
        console.error('[FATAL] reload 后 _cutPlayer 未就绪，探针会测到空页面');
      }
      return { reloaded: true, playerReady: alive };
    },

    async evalJs(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) {
        return { __ex: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
      }
      return r.result?.result?.value;
    },

    /** 打开小地图 + 建模卡面板（必须在读小地图数据前调用，否则读到的是不可见态） */
    async openPanels() {
      await ctx.evalJs('(()=>{ try{ if(window._openMinimap) window._openMinimap(); }catch(e){} return 1; })()');
      await sleep(2500);
      return ctx.evalJs('(()=>{ try{ return { minimapOpen: window._isMinimapOpen? window._isMinimapOpen(): null }; }catch(e){ return {err:String(e)}; } })()');
    },

    /** 读六方 canvas 的真实活性（可见性 + 像素），不自行反算任何屏幕坐标 */
    async canvasActivity() {
      return ctx.evalJs(`(() => {
        const out = [];
        document.querySelectorAll('canvas').forEach(c => {
          const r = { id: c.id || '(main-unlabeled)', w: c.width, h: c.height,
                      vis: c.offsetWidth > 0 && c.offsetHeight > 0 };
          try {
            const c2d = c.getContext('2d');
            if (c2d) {
              const d = c2d.getImageData(0, 0, Math.min(c.width, 200), Math.min(c.height, 200)).data;
              let nz = 0, sum = 0;
              for (let i = 0; i < d.length; i += 4) { const v = d[i]+d[i+1]+d[i+2]; if (v > 0) nz++; sum += v; }
              r.type = '2d'; r.nonZeroPx = nz; r.avg = +(sum/(d.length/4)).toFixed(2);
            } else { r.type = 'webgl'; }
          } catch (e) { r.err = String(e).slice(0, 60); }
          out.push(r);
        });
        return out;
      })()`);
    },

    /** 读轨道/节点真实数据（顶层 tracks，不是 p.player.tracks） */
    async readTracks() {
      return ctx.evalJs(`(() => {
        const p = window._cutPlayer;
        return {
          trackIds: (p.tracks||[]).map(t => t.id),
          trackCount: (p.tracks||[]).length,
          cameraTrackNodes: p.cameraTrack ? (p.cameraTrack.nodes||[]).length : null,
          tracks: (p.tracks||[]).map(t => ({
            id: t.id, position: t.position,
            nodes: (t.nodes||[]).map(n => ({
              id: n.id, type: n.type, time: n.time, duration: n.duration,
              shotType: n.shotType === undefined ? '(undef)' : String(n.shotType),
              azimuth: n.azimuth === undefined ? '(undef)' : String(n.azimuth),
              distance: n.distance === undefined ? '(undef)' : String(n.distance),
              elevation: n.elevation === undefined ? '(undef)' : String(n.elevation),
              anchor: n.anchor === undefined ? '(undef)' : String(n.anchor),
              relation: n.relation === undefined ? '(undef)' : String(n.relation),
              lens: n.lens === undefined ? '(undef)' : String(n.lens),
              support: n.support === undefined ? '(undef)' : String(n.support),
              rig: n.rig === undefined ? '(undef)' : String(n.rig),
              rigParams: n.rigParams === undefined ? '(undef)' : JSON.stringify(n.rigParams),
              startFacing: n.startFacing, endFacing: n.endFacing,
              pathLen: Array.isArray(n.path) ? n.path.length : null,
              path0: Array.isArray(n.path) && n.path[0] ? JSON.stringify(n.path[0]) : null,
            })),
          })),
        };
      })()`);
    },

    /** 读小地图调试面（投影方数据源） */
    async readMinimapDebug() {
      return ctx.evalJs(`(() => {
        try {
          const d = window._minimapDebug ? window._minimapDebug() : null;
          if (!d) return { err: 'no _minimapDebug' };
          return {
            open: d.open, editMode: d.editMode, activeCharId: d.activeCharId,
            dragState: d.dragState, panState: d.panState, facingEdit: d.facingEdit,
            rev: d.rev, worldRev: d.worldRev,
            trackPoints: (d.trackPoints||[]).map(t => ({
              nodeId: t.nodeId, kind: t.kind, hasCam: t.hasCam,
              ptsType: t.pts && t.pts[0] ? (Array.isArray(t.pts[0]) ? 'ARRAY2D' : 'OBJ') : 'none',
              ptsLen: t.pts ? t.pts.length : null,
              pts0: t.pts && t.pts[0] ? JSON.stringify(t.pts[0]) : null,
              cam: t.cam ? {
                shotType: t.cam.shotType, azimuth: t.cam.azimuth, distance: t.cam.distance,
                elevation: t.cam.elevation, anchor: t.cam.anchor, relation: t.cam.relation,
                lens: t.cam.lens, support: t.cam.support, rig: t.cam.rig, rigParams: t.cam.rigParams,
              } : null,
            })),
            editChars: d.editChars,
            mapData: d.mapData ? { minX: d.mapData.minX, maxX: d.mapData.maxX,
              minZ: d.mapData.minZ, maxZ: d.mapData.maxZ, solidCount: d.mapData.solidCount } : null,
            viewNav: d.viewNav,
          };
        } catch (e) { return { err: String(e).slice(0, 150) }; }
      })()`);
    },

    /** 读采样唯一源（★ 必须用对象访问 .x/.y/.z，用下标 [0] 恒得 null） */
    async sampleTrajectory(node, track) {
      return ctx.evalJs(`(() => {
        try {
          const p = window._cutPlayer;
          const tr = track || p.tracks[0];
          const n = typeof node === 'string' ? tr.nodes.find(x => x.id === node) : node;
          const r = window.__sampleNodeCameraTrajectory(n, tr);
          if (!r) return { result: 'NULL' };
          const f = v => (v === null || v === undefined) ? null : (typeof v === 'number' ? +v.toFixed(3) : v);
          const pick = i => {
            const q = r.pts[i], la = r.lookAts[i];
            return { pos: q ? [f(q.x), f(q.y), f(q.z)] : null,
                     look: la ? [f(la.x), f(la.y), f(la.z)] : null,
                     fov: f(r.fovs[i]) };
          };
          const mid = Math.floor((r.pts.length - 1) / 2);
          let maxStep = 0;
          for (let i = 1; i < r.pts.length; i++) {
            const a = r.pts[i-1], b = r.pts[i];
            if (a && b) maxStep = Math.max(maxStep, Math.hypot(b.x-a.x, b.y-a.y, b.z-a.z));
          }
          return { source: r.source, STEPS: r.STEPS, len: r.pts.length,
                   lookLen: r.lookAts.length, fovLen: r.fovs.length,
                   ptType: r.pts[0] ? (Array.isArray(r.pts[0]) ? 'ARRAY' : 'OBJECT') : 'none',
                   first: pick(0), mid: pick(mid), last: pick(r.pts.length-1),
                   maxStepBetweenSamples: +maxStep.toFixed(4) };
        } catch (e) { return { err: String(e).slice(0, 150) }; }
      })()`);
    },

    /** 读播放头唯一源 */
    async readPlayhead(track, times) {
      return ctx.evalJs(`(() => {
        const p = window._cutPlayer;
        const tr = ${JSON.stringify(track === null ? null : track)} || p.tracks[0];
        const o = {};
        for (const t of ${JSON.stringify(times || [0, 0.5, 1, 1.5, 2])}) {
          try {
            const r = window.__resolvePlayheadForTrack(tr, t);
            o['t' + t] = r ? { nodeId: r.node && r.node.id, s: r.s === undefined ? null : +(+r.s).toFixed(4) } : null;
          } catch (e) { o['t' + t] = 'EX:' + String(e).slice(0, 60); }
        }
        return o;
      })()`);
    },

    /** 读播放本体（方1 = 唯一真相源） */
    async readPlaybackBody() {
      return ctx.evalJs(`(() => {
        const p = window._cutPlayer;
        return {
          pos: [+p.camera.position.x.toFixed(3), +p.camera.position.y.toFixed(3), +p.camera.position.z.toFixed(3)],
          fov: +p.camera.fov.toFixed(3),
          driven: p._cameraDriven,
          isPlaying: p.isPlaying,
          timelineTime: +p.timeline.currentTime.toFixed(3),
          timelineTotal: p.timeline.totalDuration,
          camDist: +p.camDist.toFixed(3), camYaw: +p.camYaw.toFixed(4), camPitch: +p.camPitch.toFixed(4),
          camTarget: p.camTarget ? [+p.camTarget.x.toFixed(3), +p.camTarget.y.toFixed(3), +p.camTarget.z.toFixed(3)] : null,
          cameraCtrlFollowTarget: !!(p.cameraCtrl && p.cameraCtrl.followTarget),
          cameraCtrlActiveAction: p.cameraCtrl && p.cameraCtrl.activeAction ? p.cameraCtrl.activeAction.type : null,
          PLAYBACK_STATE: window.__PLAYBACK_STATE ? JSON.parse(JSON.stringify(window.__PLAYBACK_STATE)) : null,
        };
      })()`);
    },

    /** 播放并沿时间轴采样主画面本体（判断「是否真动」的正解） */
    async playAndSample(samples, gapMs) {
      await ctx.evalJs('(()=>{ const p=window._cutPlayer; try{ p.play && p.play(); return 1; }catch(e){ return "EX:"+String(e).slice(0,60); } })()');
      const out = [];
      for (let i = 0; i < samples; i++) {
        await sleep(gapMs);
        out.push(await ctx.readPlaybackBody());
      }
      return out;
    },

    /** 扫全部可见控件（左侧栏/右侧栏/播放条），返回 id + 文本 + 标签 + 当前值 */
    async scanControls(filterRe) {
      return ctx.evalJs(`(() => {
        const re = ${JSON.stringify(filterRe || '')};
        const rx = re ? new RegExp(re, 'i') : null;
        const out = [];
        document.querySelectorAll('input, select, button, [data-field], [id]').forEach(el => {
          const id = el.id || '';
          const label = (el.textContent || '').trim().slice(0, 24);
          const tag = el.tagName.toLowerCase();
          let val = '';
          if (tag === 'input') val = el.type === 'range' ? String(el.value) : (el.value || '');
          else if (tag === 'select') val = (el.selectedOptions && el.selectedOptions[0]) ? el.selectedOptions[0].text : '';
          const blob = [id, label, el.className, el.dataset ? JSON.stringify(el.dataset) : ''].join(' ');
          if (rx && !rx.test(blob)) return;
          if (!rx && !/^(cam|shot|rig|lens|anchor|relation|support|view|azim|dist|elev)/i.test(id)) return;
          out.push({ tag, id, label, value: String(val).slice(0, 40),
                     visible: el.offsetWidth > 0 || el.offsetHeight > 0,
                     disabled: !!el.disabled,
                     data: el.dataset ? JSON.parse(JSON.stringify(el.dataset)) : null });
        });
        return out;
      })()`);
    },

    /** 看一个元素的定位与可见性 */
    async probeEl(id) {
      return ctx.evalJs(`(() => {
        const el = document.getElementById(${JSON.stringify(id)});
        if (!el) return { id: ${JSON.stringify(id)}, exists: false };
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { id: ${JSON.stringify(id)}, exists: true,
                 rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
                 visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden',
                 display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
                 tag: el.tagName.toLowerCase(), childCount: el.children.length };
      })()`);
    },

    async shot(name) {
      try {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        if (r.result?.data) {
          const dir = path.join(SANDBOX, '判据', 'shots');
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(r.result.data, 'base64'));
          console.error('[shot] ' + name + '.png');
        }
      } catch (e) { console.error('[shot] fail ' + e.message); }
    },

    /**
     * 【第F12轮·新增】返回截图**字节Buffer**（不落盘）。
     * 存在理由：端到端判据要「两张截图 md5 必须不同」来证明画面真的变了，
     * 而既有 shot(name) 只落盘、不返回字节 ⇒ 判据拿不到 md5。
     * ★ 纯追加，不改动 shot() 的任何行为（shot() 仍原样落盘），零回归。
     * ★ 必须用**本ctx 自己的 CDP 连接**截图：另起浏览器截到的是另一个页面
     *   （另一个 _cutPlayer、另一份数据），会出现"两张截图拍的是同一个空场景"的假红。
     * @returns {Promise<Buffer|null>}
     */
    async shotBuf() {
      try {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        return (r.result && r.result.data) ? Buffer.from(r.result.data, 'base64') : null;
      } catch (e) { return null; }
    },

    async close() {
      try { ws.close(); } catch (e) {}
      try { edge.kill(); } catch (e) {}
      console.error('[done] errors=' + JSON.stringify(errors.slice(0, 5)));
    },
  };
  return ctx;
}

// 第176轮·治本：导出 purgeStaleProfiles / rmrfShallow，
// 让独立的清理脚本（clean-edge-profiles.py 的 Node 版）与手工排查都能复用同一套删除逻辑，
// 避免"库内删法"与"脚本删法"两套实现漂移。
module.exports = { boot, SANDBOX, EDGE, URL, sleep, purgeStaleProfiles, rmrfShallow };