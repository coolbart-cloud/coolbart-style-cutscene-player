#!/usr/bin/env node
/**
 * P-card-form — 四态卡片形态与画面判据（第42轮·批 8）
 *
 * 权威清单：`34` §5（六组 35 条）+「另加展示层静态断言四条」= 39 条；此后三轮追加：
 *   批 9 G 替换与导入 9、第42轮·L30/L31 H 放大层与泳道 9、第42轮·改景别 I 副本取景参数面板 8、
 *   第43轮·T4 J 三帧姿态校正 2、第43轮·T1/T2/T5 B7 B8 A10 三条（`41` §4）。
 * 分组：A 形态 10 ｜ B 内容 8 ｜ C 取帧 5 ｜ D 降级 3 ｜ E 身份 5 ｜ F 时刻 7 ｜ G 替换与导入 9
 *      ｜ H 放大层与泳道 9 ｜ I 副本取景参数面板 8 ｜ J 三帧姿态校正 2 ｜ S 静态 4 = 70 条。
 *
 * B7 / B8 / A10 三条补的是三种「页面看不见自己坏了」的情形：
 *   B7 主画面被取帧链路带坏（主渲染器没开 preserveDrawingBuffer ⇒ 只能用 CDP 截屏验，`41` §3.5）；
 *   B8 展开汇流图把页面卡住（`35` §2 只写「卡顿不超过 1 秒」，没有别的数字，也没有任何判据量它）；
 *   A10 三格的宽高比与主画面不一致（取整误差，`41` §3.4 实测 1.5%）。
 *
 * 本判据存在的理由（`34` §5 原文）：批 4/5/6 三批共 35 条断言全部只数 `<canvas>` 个数与尺寸，
 * 于是「三格全是透明空框」（`39` L15）、「三帧逐像素相同」（L16）、「`lane 0` 三格全 0」（L18）
 * 三个缺陷一路绿灯。数节点不等于看画面。凡涉「用户看到什么」，断言必须读到像素。
 * 所以 A5/A6/C1/D2/D3 五条都读 `getImageData`，不用「有几个 canvas」代替。
 *
 * 运行前提：`盒子剪辑台/` 在 5010 上跑（`node start-server-daemon.mjs 5010`），本机有 Edge。
 * 本判据不拉 server、不写仓库：Edge 用 os.tmpdir() 下的一次性 profile；
 * E5 那一条会在 截图库/ 写两个 sidecar json，跑完逐个删除（只删自己建的）。
 *
 * 用法：node 判据/P-card-form.mjs
 * 环境变量：CARDFORM_BASE（默认 http://127.0.0.1:5010）、CARDFORM_CDP（默认 9471）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

// B7 要读 PNG 像素。用仓库既有的零依赖解码器（判据/pngdiff.cjs，Node 内置 zlib），
// 不引第三方包：它已经把「PNG 字节不同 ≠ 像素不同」这件事处理掉了（deflate 非确定，
// 同一画面两次截图的 md5 也常差几个字节）。
const cjsRequire = createRequire(import.meta.url);
const pngdiff = cjsRequire('./pngdiff.cjs');

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const DOCDIR = path.resolve(ROOT, '..', '封装相关事项');
// 截图库在 盒子剪辑台/ 下（lib/shot-store.mjs 的 SHOT_DIR = join(HERE,'..','截图库')）。
//   项目根下**没有** 截图库/ —— 按根目录猜路径会写到一个没人读的空目录（批8 首跑踩过）。
const SHOTDIR = path.join(ROOT, '截图库');
const BASE = (process.env.CARDFORM_BASE || 'http://127.0.0.1:5010').replace(/\/$/, '');
const EDGE = process.env.CARDFORM_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP_PORT = Number(process.env.CARDFORM_CDP || 9471);

// ── 汇总 ────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
const lines = [];
function group(name) { lines.push(''); lines.push(`【${name}】`); }
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function note(msg) { lines.push('  ·· ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 截图库清理。Windows 上 Edge 活着时会向 server 请求导入图，文件句柄未关时 rmSync 抛
// EPERM；旧代码 catch 掉就当删干净了 ⇒ 下一轮判据的基线里留着上一轮的导入图
// （实测：A4 distinct=7、G3 导入前后像素相同、G4 红，第42轮 L30/L31 变异连跑连中四次）。
// 删不干净必须留痕（note），不能让污染静默进入下一轮。
async function rmRetry(paths) {
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  let left = paths.filter(exists);
  for (let attempt = 0; attempt < 6 && left.length; attempt++) {
    for (const p of left) { try { fs.rmSync(p, { force: true }); } catch {} }
    left = left.filter(exists);
    if (left.length) await sleep(400);
  }
  return left;
}

// 截图的「非退化」统计。B7 要回答两件不同的事：
//   ① 收起后主画面与展开前**是不是同一个场景**（差分比例）；
//   ② 主画面**还在不在渲染**（平均亮度、颜色数）。
// 只有 ① 挡不住「整张画布变成同一色」——差异比例会给出 1.0，但差异方向不可知；
// 只有 ② 挡不住「换了一个场景」——黑底白字也能凑够颜色数。两条一起才闭合。
function imgStats(buf) {
  const p = pngdiff.pixels(buf);
  const n = p.w * p.h;
  let sum = 0; const set = new Set();
  for (let i = 0; i < p.px.length; i += p.channels) {
    const r = p.px[i], g = p.channels > 1 ? p.px[i + 1] : r, b = p.channels > 2 ? p.px[i + 2] : r;
    sum += (r + g + b) / 3;
    if (set.size < 4096) set.add((r << 16) | (g << 8) | b);
  }
  return { w: p.w, h: p.h, mean: n ? sum / n : 0, colors: set.size };
}

// ══ 静态四条（不入 A~G，`34` §5 末段）════════════════════════════════
function staticChecks() {
  group('S 静态展示层');
  const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };

  // S1 显示层取数模块只有一个依赖：帧位表 + 状态表都从存档层转发，不自建。
  const sf = read('js/shot-frames.js');
  const imports = sf ? (sf.match(/^\s*import\s/gm) || []).length : -1;
  ok(imports === 1, 'S1: shot-frames.js 的 import 语句 = 1（转发存档层的帧位表与状态表）', 'imports=' + imports);

  // S2 帧位表单一真源（`32` §3.3）：显示层三处不得自建「首/中/尾」数组字面量。
  //   原契约写「全仓字面量出现次数 = 2（frame-line.mjs 与 shot-frames.js）」——这条写错了：
  //   shot-frames.js 里没有字面量（它 `= KINDS` 转发），而存档层有三份（save-client / frame-line / shot-store）。
  //   改判「显示层不得自建」：能抓真实漂移（cut-player.html 的分类器曾自带一份），且与规则同向。
  const LIT = /\[\s*'首帧'\s*,\s*'中段'\s*,\s*'尾帧'\s*\]/;
  const display = ['js/shot-frames.js', 'cut-player.html', 'pose-studio-dual.html'];
  const owners = display.filter((f) => { const t = read(f); return t != null && LIT.test(t); });
  const forwards = sf ? /export\s+const\s+SEQ_KINDS\s*=\s*KINDS\s*;/.test(sf) : false;
  ok(owners.length === 0 && forwards,
    'S2: 显示层三处不自建帧位表，且 SEQ_KINDS = KINDS 转发',
    'owners=' + JSON.stringify(owners) + ' forwards=' + forwards);

  // S3 本判据必须已登记（否则 run.mjs / check.mjs 看不见它）
  let reg = null;
  try {
    const m = JSON.parse(read('判据/manifest.json') || '{}');
    reg = (m.judgments || []).find((j) => j.id === 'P-card-form') || null;
  } catch { reg = null; }
  ok(!!reg && reg.file === 'P-card-form.mjs' && reg.registered === true,
    'S3: P-card-form 已在 manifest.json 登记且 registered=true', JSON.stringify(reg && { id: reg.id, file: reg.file, registered: reg.registered }));

  // S4 契约九份（30~38）都在 00 索引里
  const idx = read('../封装相关事项/00-总策略.md');
  const need = ['30', '31', '32', '33', '34', '35', '36', '37', '38'];
  const miss = need.filter((n) => !idx || !idx.includes(n + '-'));
  ok(!!idx && miss.length === 0, 'S4: 30~38 九份文档都在 00 索引内', 'miss=' + JSON.stringify(miss));
}

// ══ 浏览器驱动 ═══════════════════════════════════════════════════════
function getJson(port, p) {
  return new Promise((res) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, (r) => {
      let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch { res(null); } });
    });
    req.on('error', () => res(null));
    req.setTimeout(2000, () => { req.destroy(); res(null); });
  });
}
function httpGet(url) {
  return new Promise((res) => {
    const req = http.get(url, (r) => {
      let d = ''; r.on('data', (c) => d += c); r.on('end', () => res({ status: r.statusCode, body: d }));
    });
    req.on('error', (e) => res({ status: 0, body: String(e && e.message) }));
    req.setTimeout(5000, () => { req.destroy(); res({ status: 0, body: 'timeout' }); });
  });
}

async function main() {
  staticChecks();

  // ── 取帧模块的说明符必须与页面一致（第44轮·L34）──
  // cut-player.html 用带版本号的写法 import：`'./js/frame-render.js?v=1'`。
  // ES 模块按**解析后的 URL** 去重，带查询串与不带是**两个实例**（探针实测 same=false）。
  // 原判据全用裸路径 ⇒ 判据的 `renderCardFrames`/`ensureShotRenderer` 落在第二个实例上：
  //   ① C4 在那个实例里建了渲染器；
  //   ② F7 再从**同一个**实例读 `shotRendererInfo()` ⇒ 读到的是判据自己建的那个（geometries 1146），
  //      而页面收起时的 `disposeShotRenderer()` 释放的是页面实例 ⇒ F7 常红。
  // 实测（探针 _probe-mod）：两款实例在收起后都回 null，**产品的释放链本来就是对的**。
  // 这里从 cut-player.html 现读页面真正用的说明符，判据跟着页面走，不再另起一个上下文。
  const FRQ = (() => {
    let h = '';
    try { h = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8'); } catch { h = ''; }
    const m = /from\s+'\.\/(js\/frame-render\.js(?:\?[^']*)?)'/.exec(h);
    return m ? m[1] : 'js/frame-render.js';
  })();

  const probe = await httpGet(BASE + '/api/shot-index');
  if (probe.status !== 200) {
    lines.push('');
    lines.push(`未就绪：${BASE} 的 /api/shot-index 返回 ${probe.status || '连接失败'}。`);
    lines.push('本判据 requires server5010+browser。先起服务：node start-server-daemon.mjs 5010');
    console.log(lines.join('\n'));
    process.exit(2);
  }

  const profile = path.join(os.tmpdir(), 'cardform-edge-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'],
  { stdio: 'ignore' });

  let page = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const list = await getJson(CDP_PORT, '/json/list');
    if (Array.isArray(list)) { page = list.find((t) => t.type === 'page'); if (page) break; }
  }
  if (!page) throw new Error('CDP 未就绪（Edge 没起来）');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let msgId = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const id = ++msgId; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      return { __err: d.text + ' ' + ((d.exception && d.exception.description) || '') };
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const press = (x, y) => send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  const moveTo = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left' });
  const release = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  const clickAt = async (x, y) => { await press(x, y); await release(x, y); };

  const PAGE_UTIL = `
    window.__cf = {
      hash(c) {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let h = 2166136261, nz = 0; const set = new Set();
        for (let i = 0; i < d.length; i += 4) {
          const v = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
          h = ((h ^ v) * 16777619) >>> 0;
          if (d[i] + d[i + 1] + d[i + 2] > 0) nz++;
          set.add(v);
        }
        return { h, nz, distinct: set.size, total: c.width * c.height, w: c.width, hgt: c.height };
      },
      grids(nodeId) {
        const g = document.querySelector('g[data-node-id="' + nodeId + '"]');
        if (!g) return null;
        return [...g.querySelectorAll('canvas.flow-frame-canvas')].map((c) => window.__cf.hash(c));
      },
      card(nodeId) {
        const g = document.querySelector('g[data-node-id="' + nodeId + '"]');
        if (!g) return null;
        const rect = g.querySelector('rect');
        if (rect) {
          const r = rect.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.bottom - 7, w: r.width, h: r.height };
        }
        // 【第127轮】指令卡（renderInstructionCard）无 rect——旧实现返回 null ⇒「点自由镜头卡」
        //   从未真正点过（pre-127 恰好靠声明卡 g 冒泡收面板凑绿）。回落 g 包围盒底部，
        //   命中时序层文本带（无子块点击语义的区域），事件冒泡到卡 g 走正常选中。
        const gr = g.getBoundingClientRect();
        return { x: gr.left + gr.width / 2, y: gr.bottom - 7, w: gr.width, h: gr.height };
      },
      // 【L61·第78轮】机位卡可能排在视口外（第73轮扩编后场景高，flow-canvas overflow:auto）。
      //   press 是视口绝对坐标，卡在视口外 ⇒ elementFromPoint 返回 null ⇒ mousedown 落空
      //   （F1 拖动 / G9 点卡全失效，实测 cy=1050 > vh=907）。滚动容器把卡居中，返回是否可见。
      reveal(nodeId) {
        const g = document.querySelector('#flowCanvas g[data-node-id="' + nodeId + '"]');
        if (!g) return false;
        const box = document.getElementById('flowCanvas');
        const r = g.getBoundingClientRect();
        const br = box.getBoundingClientRect();
        if (r.top >= br.top && r.bottom <= br.bottom) return true;
        box.scrollTop += (r.top + r.bottom) / 2 - (br.top + br.bottom) / 2;
        return true;
      },
      // 【第124轮】期望值改为「画面口径」（与契约 31 §2.3 新规则、framingSetOf 同语义、独立实现）：
      // 机位卡子块=subject 轨 + over 轨的在场动作（≤2 块）；无声明回落全体轨。旧口径
      // （汇流声明成员逐轨）在三人窗会拉入第三者，与三格画面不符，已由第124轮裁决废弃。
      expectedM(copyNodeId) {
        const p = window._cutPlayer;
        const cp = p.findNode(copyNodeId);
        if (!cp) return null;
        const src = cp.copyOf ? p.findNode(cp.copyOf) : cp;
        if (!src) return null;
        const roles = [];
        if (cp.subject) roles.push(cp.subject);
        if (cp.over && cp.over !== cp.subject) roles.push(cp.over);
        const ids = roles.length ? roles : p.tracks.map((t) => t.id);
        const ts = src.time || 0;
        const out = [];
        for (const tid of ids) {
          const tr = p.tracks.find((t) => t.id === tid);
          if (!tr) continue;
          for (const n of tr.nodes) {
            const t0 = n.time || 0, d = n.duration || 1;
            if (t0 <= ts + 1e-6 && ts < t0 + d) out.push({ id: n.id, type: n.type, track: tid, name: n.label || n.type });
          }
        }
        return { ts, memberIds: ids, M: out };
      },
      subblocks(nodeId) {
        const g = document.querySelector('g[data-node-id="' + nodeId + '"]');
        if (!g) return null;
        return [...g.querySelectorAll('.flow-subnode')].map((el) => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent || '', left: r.left, top: r.top, right: r.right, height: r.height };
        });
      },
      timeLine(nodeId) {
        const g = document.querySelector('g[data-node-id="' + nodeId + '"]');
        const t = g && g.querySelector('[data-role="timeline"]');
        return t ? t.textContent : null;
      },
      poses() {
        const p = window._cutPlayer, out = [];
        if (p.characterMgr && p.characterMgr.characters) for (const [, ch] of p.characterMgr.characters) out.push(!!ch.poseMode);
        return out;
      },
      effTime(id) { const n = window._cutPlayer.findNode(id); return n ? window._flowTimeOf(n) : null; },
      nodeTime(id) { const n = window._cutPlayer.findNode(id); return n ? n.time : null; },
    };
    'ok'
  `;

  const MACRO = [
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=-8,15,0',
    '0.0: nod nid=t-a1 dur=2.0',
    '4.0: nod nid=t-a2 dur=1.5', '',
    '[人物B]', 'skin=hero pos=8,15,0',
    '0.0: wave nid=t-b1 dur=2.0', '',
    '[镜头]', '0.0: converge group=A,B duration=2',
    '0.0: cut copyOf=t-a1 lane=1 subject=A',
    '0.0: cut copyOf=t-a1 lane=1 subject=B over=A',   // 【第124轮】over=A：B 组子块=画面口径（subject/over），N=2 才测得到并置（B6）
  ].join('\n');

  // I 组夹具：与 MACRO 只差第二条副本的 time。两条副本同 (lane, copyOf) 不同 time ⇒
  // 按 overriddenCameraIds 的 lane|time 分组互不覆盖，两条都有三格，I4 才比得了像素。
  const MACRO2 = [
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=-8,15,0',
    '0.0: nod nid=t-a1 dur=2.0',
    '4.0: nod nid=t-a2 dur=1.5', '',
    '[人物B]', 'skin=hero pos=8,15,0',
    '0.0: wave nid=t-b1 dur=2.0', '',
    '[镜头]', '0.0: converge group=A,B duration=2',
    '0.0: cut copyOf=t-a1 lane=1 subject=A',
    '2.0: cut copyOf=t-a1 lane=1 subject=A',
  ].join('\n');

  const importMacro = async (text) => {
    await ev(`window.postMessage({ type: 'cut-player:import-macro', text: ${JSON.stringify(text)} }, '*')`);
    for (let i = 0; i < 25; i++) {
      const n = await ev(`document.querySelectorAll('.tl-node:not(.cat-camera)').length`);
      if (typeof n === 'number' && n >= 2) break;
      await sleep(400);
    }
    await sleep(600);
  };
  const expandBtn = () => ev(`(() => { const b = document.getElementById('expandFlowBtn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
  const collapseBtn = () => ev(`(() => { const b = document.getElementById('collapseFlowBtn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);

  const createdShots = [];
  try {
    // ══════════ 第一阶段：主场景 ══════════
    await send('Page.navigate', { url: BASE + '/cut-player.html' });
    await sleep(4500);
    await importMacro(MACRO);
    await ev(PAGE_UTIL);

    // ══════════ T1 / T2 的取数（`41` §T1、§T2）══════════
    // 为什么在这里单独走一遍「展开 → 收起」：A~J 全程停在展开态，判断结束直接进 finally，
    //   收起路径**从来没有被点过一次** ⇒「收起后主画面还是不是原来那张」零观测。
    // 为什么用 Page.captureScreenshot：主渲染器（js/cut-player.js:343）没开
    //   preserveDrawingBuffer，合成后 GL 绘制缓冲失效，getImageData 读不到（`41` §3.5）。
    //   截屏读的是合成器输出，先例是判据/sixway-lib.cjs 的 shotBuf()。
    // 为什么先暂停：不暂停时角色每帧在动，两张截图必然不同，差异里分不出「画布坏了」。
    //   代价是暂停态下姿态不会被 update 重算（探针实测：收起后人物右臂抬着、名牌底色变黑），
    //   所以 B7 不判「像素相同」，判「还是同一个场景」+「画面没退化」。
    const vpRect = await ev(`(() => { const v = document.getElementById('viewport'); if (!v) return null; const r = v.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
    const grabMain = async () => {
      if (!vpRect || vpRect.w < 100 || vpRect.h < 100) return null;
      const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: vpRect.x, y: vpRect.y, width: vpRect.w, height: vpRect.h, scale: 1 } });
      return (r.result && r.result.data) ? Buffer.from(r.result.data, 'base64') : null;
    };
    const hold = () => ev(`(() => { const p = window._cutPlayer; if (p.isPlaying && !p.isPaused) p.pause(); p.seek(1.7); return { t: p.timeline.currentTime, paused: !!p.isPaused }; })()`);

    await hold();
    await sleep(900);
    note('主画面截图矩形：' + JSON.stringify(vpRect));
    const mainBefore = await grabMain();

    // T2 计时：从点下按钮到卡片出现（`#flowCanvas` 里第一个非零读数）。
    // 量的是**用户等待**，不是单次 seek。`35` §2 的「seek 单次不超过 20 毫秒」全仓无出处，
    // 同一节自己写的边注是「展开时卡顿不超过 1 秒」——那才是 B8 的判准。
    const eb0 = await expandBtn();
    if (!eb0) throw new Error('expandFlowBtn 不存在，T1/T2 无法取数');
    const tExp = Date.now();
    await clickAt(eb0.x, eb0.y);
    let expandMs = null;
    for (let i = 0; i < 220; i++) {
      const n = await ev(`document.querySelectorAll('#flowCanvas g[data-node-id]').length`);
      if (typeof n === 'number' && n > 0) { expandMs = Date.now() - tExp; break; }
      await sleep(25);
    }
    // 预热重绘：首次展开是冷启动态（角色刚由 seek 生成），与后续不同。判据关心稳态。
    await ev(`typeof window.renderFlowGraph === 'function' && window.renderFlowGraph()`);
    await sleep(900);

    // 收起。完成信号取 #flowExpand 的 display：`.flow-expand` 这个元素收起后**仍在 DOM 里**
    // （style.display='none'），用 querySelector 判存在会恒真——探针首跑就是被这一点骗了，
    // 收起耗时记成 null，而截图其实拍到了收起后的画面。
    const cb0 = await collapseBtn();
    let collapsed = false;
    if (cb0 && cb0.w > 10 && cb0.h > 5) {
      await clickAt(cb0.x, cb0.y);
      for (let i = 0; i < 60; i++) {
        const d = await ev(`(() => { const el = document.getElementById('flowExpand'); return el ? el.style.display : 'missing'; })()`);
        if (d === 'none') { collapsed = true; break; }
        await sleep(100);
      }
    }
    await sleep(1200);
    await hold();
    await sleep(1000);
    const mainAfter = await grabMain();

    // B7 的读数在收齐之前先算好，断言放到 B 组里发（与组序一致）。
    const b7 = (() => {
      if (!mainBefore || !mainAfter) return { err: '截图失败', before: !!mainBefore, after: !!mainAfter, collapsed };
      const d = pngdiff.diff(mainBefore, mainAfter, 0);
      const sb = imgStats(mainBefore), sa = imgStats(mainAfter);
      return {
        collapsed, sameSize: !d.sizeMismatch, size: [sb.w, sb.h],
        total: d.totalPixels, diffPixels: d.diffPixels, diffRatio: d.diffRatio, maxChannelDiff: d.maxChannelDiff,
        meanBefore: Math.round(sb.mean * 10) / 10, meanAfter: Math.round(sa.mean * 10) / 10,
        colorsBefore: sb.colors, colorsAfter: sa.colors,
      };
    })();
    note('主画面 展开前 / 收起后：' + JSON.stringify(b7));
    note('展开耗时（冷启动，点下到卡片出现）：' + expandMs + ' ms');

    const preAnchor = await ev(`(() => { const p = window._cutPlayer; p.seek(1.7); return p.timeline.currentTime; })()`);    const eb = await expandBtn();
    await clickAt(eb.x, eb.y);
    await sleep(2500);
    // 预热重绘：展开后第一次取帧是冷启动态（角色刚由 seek 生成），与后续不同。判据关心的是稳态。
    await ev(`typeof window.renderFlowGraph === 'function' && window.renderFlowGraph()`);
    await sleep(900);

    const renderErr = await ev(`window.__renderError || null`);
    note('renderFlowGraph 抛错：' + (renderErr ? String(renderErr).slice(0, 240) : 'none'));

    const ids = await ev(`(() => {
      const p = window._cutPlayer;
      const copies = p.cameraTrack.nodes.filter((n) => n.copyOf);
      const free = p.cameraTrack.nodes.filter((n) => !n.copyOf);
      const loser = copies.find((n) => n._overriddenBy) || null;
      const winner = copies.find((n) => !n._overriddenBy) || null;
      return {
        copies: copies.map((n) => ({ id: n.id, subject: n.subject || null, lane: n.lane, time: n.time, overriddenBy: n._overriddenBy || null })),
        free: free.map((n) => ({ id: n.id, type: n.type, time: n.time })),
        winner: winner ? winner.id : null, loser: loser ? loser.id : null,
        aspect: p.camera.aspect,
      };
    })()`);
    note('节点：' + JSON.stringify(ids));
    if (!ids || !ids.winner || !ids.free.length) throw new Error('场景不完整：' + JSON.stringify(ids));
    const CAM = ids.winner;            // 未被覆盖的副本卡（F1 副本）
    const LOSER = ids.loser;           // 同 lane 同时刻的另一张（被覆盖）
    const FREE = ids.free[0].id;       // 🎥 自由镜头卡（converge 节点）
    const gridH = Math.round(46 / ids.aspect);

    // ── A 形态 9 条 ──
    group('A 形态');
    const forms = await ev(`(() => {
      const p = window._cutPlayer, out = {};
      for (const tr of p.tracks) for (const n of tr.nodes) out[n.id] = window.cardFormOf(p, n);
      return out;
    })()`);
    note('cardFormOf：' + JSON.stringify(forms));

    const dom = await ev(`(() => {
      const out = {};
      for (const g of document.querySelectorAll('g[data-node-id]')) {
        out[g.dataset.nodeId] = {
          canvas: g.querySelectorAll('canvas.flow-frame-canvas').length,
          sub: g.querySelectorAll('.flow-subnode').length,
        };
      }
      return out;
    })()`);

    ok(forms && forms['t-a1'] === 'plain' && dom['t-a1'] && dom['t-a1'].canvas === 0,
      'A1: 人物轨汇流动作（t-a1）为形态甲，零个 <canvas>',
      `form=${forms && forms['t-a1']} canvas=${dom['t-a1'] && dom['t-a1'].canvas}`);
    ok(forms && forms['t-a2'] === 'render' && dom['t-a2'] && dom['t-a2'].canvas === 3,
      'A2: 人物轨非汇流动作（t-a2）为形态丙，3 个 <canvas>',
      `form=${forms && forms['t-a2']} canvas=${dom['t-a2'] && dom['t-a2'].canvas}`);

    // 【第120轮重锚】31 §2.6/§2.3 修订：lane0 无 copyOf 相机事件 = 指令卡（不取帧）。
    //   丁形三格只剩 F1~F4 副本；FREE 断言翻转为「0 canvas + 斜切 path」（指令形态）。
    const camCards = [CAM, FREE].filter((x) => x && dom[x]);
    ok(camCards.length === 2 && dom[CAM].canvas === 3 && dom[FREE].canvas === 0,
      'A3: F1 副本 3 个 <canvas>；lane0 指令卡 0 个 <canvas>（31 §2.6 第120轮口径）',
      JSON.stringify(camCards.map((id) => ({ id, canvas: dom[id].canvas }))));
    ok(await ev(`!!document.querySelector('g[data-node-id="${FREE}"] path')`),
      'A3b: lane0 指令卡为斜切 path 形态（renderInstructionCard）');

    const gCam = await ev(`window.__cf.grids('${CAM}')`);
    const gFree = await ev(`window.__cf.grids('${FREE}')`);
    const gAct = await ev(`window.__cf.grids('t-a2')`);
    note('三格指纹 副本=' + JSON.stringify(gCam && gCam.map((s) => [s.nz, s.distinct])));
    note('三格指纹 自由镜头=' + JSON.stringify(gFree && gFree.map((s) => [s.nz, s.distinct])));
    note('三格指纹 丙卡=' + JSON.stringify(gAct && gAct.map((s) => [s.nz, s.distinct])));
    const fillOk = (arr) => !!arr && arr.length === 3 && arr.every((s) => s.nz > 0 && s.distinct > 8);
    ok(fillOk(gCam) && fillOk(gAct),
      'A4: 副本与丙卡每格非零像素 > 0 且颜色数 > 8（不是透明空框；指令卡无格不参与）',
      JSON.stringify({ cam: gCam && gCam.map((s) => s.nz), act: gAct && gAct.map((s) => s.nz) }));

    // A5 原契约写「三帧 hash 互不相同」。**这条写错了**：任何表演动作的末帧都回到静止姿态，
    //   而尾帧取 0.999×区间 ⇒ 首帧与尾帧的姿态必然几乎重合（实测 首=尾，中段不同）。
    //   判据的真实目标是抓 L16「三帧全同（取景没按时刻校正）」，等价且可达的形态是：
    //   至少两种不同 hash，且**中段与首帧不同**（中段不同才证明 seek+姿态校正真的生效）。
    const distinct = (arr) => (arr ? new Set(arr.map((s) => s.h)) : new Set()).size;
    const midDiff = (arr) => !!arr && arr.length === 3 && arr[1].h !== arr[0].h;
    ok(distinct(gCam) >= 2 && midDiff(gCam) && distinct(gAct) >= 2 && midDiff(gAct),
      'A5: 副本/丙卡三帧不是同一张（≥2 种像素 hash，且中段与首帧不同；指令卡无帧不参与）',
      JSON.stringify({ cam: gCam && gCam.map((s) => s.h), act: gAct && gAct.map((s) => s.h) }));

    const geo = await ev(`(() => {
      const p = window._cutPlayer, gh = Math.round(46 / p.camera.aspect), out = {};
      for (const id of ['${CAM}', '${FREE}', 't-a2']) {
        const g = document.querySelector('g[data-node-id="' + id + '"]');
        const rect = g && g.querySelector('rect');
        out[id] = rect ? { w: parseFloat(rect.getAttribute('width')), h: parseFloat(rect.getAttribute('height')), sub: g.querySelectorAll('.flow-subnode').length } : null;
      }
      return { gh, cards: out };
    })()`);
    note('几何：' + JSON.stringify(geo));

    // A6 子块数与卡高自洽（几何）：rows = ceil(N/2)，卡高 = 格高+3+(46×rows+3×(rows−1))+3+16
    const hOfRows = (rows) => gridH + 3 + (46 * rows + 3 * (rows - 1)) + 3 + 16;
    const a6 = [CAM].map((id) => {
      const c = geo && geo.cards[id];
      if (!c) return false;
      const rows = Math.max(1, Math.ceil(c.sub / 2));
      return Math.abs(c.h - hOfRows(rows)) <= 1;
    });
    ok(a6.every(Boolean), 'A6: 机位卡高与自身子块数（rows）自洽（格高+3+子块层+3+16，±1）',
      JSON.stringify([CAM].map((id) => ({ id, h: geo && geo.cards[id] && geo.cards[id].h, sub: geo && geo.cards[id] && geo.cards[id].sub }))));

    // 【第120轮重锚】副本/丙卡宽 162±1；指令卡无 rect（chips rect 会被误抓），宽断言走 path bbox ∝ 时长。
    ok(geo && geo.gh === gridH && geo.cards[CAM] && geo.cards['t-a2']
      && Math.abs(geo.cards[CAM].w - 162) <= 1
      && Math.abs(geo.cards['t-a2'].w - 162) <= 1,
      'A7: 卡宽 = 162±1（机位卡与动作·渲染卡同宽）',
      JSON.stringify(geo && geo.cards));
    const instrBox = await ev(`(() => { const p = window._cutPlayer; const g = document.querySelector('g[data-node-id="${FREE}"] path'); if (!g) return null; const b = g.getBBox(); return { w: Math.round(b.width), h: Math.round(b.height) }; })()`);
    ok(instrBox && instrBox.w >= 96 && instrBox.w <= 260 && instrBox.h >= 40,
      'A7b: lane0 指令卡宽∝时长（96~260）、高 ≥40（camInstrWidth/camInstrHeight 口径）',
      JSON.stringify(instrBox));

    // A8 卡高公式：格高读 player.camera.aspect；丙卡高 = 格高+3+46+3+16
    const rendH = geo && geo.cards['t-a2'] ? geo.cards['t-a2'].h : null;
    ok(rendH != null && Math.abs(rendH - (gridH + 3 + 46 + 3 + 16)) <= 1,
      'A8: 动作·渲染卡高 = 格高+3+46+3+16（±1），其中格高由 player.camera.aspect 现算',
      `aspect=${ids.aspect} gridH=${gridH} rendH=${rendH}`);

    // ── A9/A10【第120轮】汇流相机精调字段表：面板 = 表 E 活字段（31 §2.6 第120轮口径）──
    const a9 = await ev(`(() => {
      const p = window._cutPlayer;
      // 夹具宏 lane0 只有 converge ⇒ 运行时造一张硬切指令卡（addCameraNode 白名单含 subject/duration）
      p.addCameraNode({ type: 'cut', subject: 'A', duration: 1.5 }, 5.0);
      window._refreshAll();
      const cut = p.cameraTrack.nodes.find(n => (n.lane ?? 0) === 0 && n.type === 'cut' && !n.rig && !n.copyOf);
      window._selectNode(cut.id, null); window._refreshAll();
      const lanes = document.getElementById('camCopyLanes');
      const labels = [...lanes.querySelectorAll(':scope > div > span')].map(s => s.textContent);
      const title = document.getElementById('camTuneTitle');
      return { title: title && title.textContent, labels };
    })()`);
    ok(a9 && a9.title === '汇流相机精调'
      && ['拍谁', '景别', '过肩', '视点', '锚点', '调度', '方位角', '距离', '俯仰', '发射角', '构图偏心', '视野角', '焦段', '器械', '时间', '时长'].every(k => a9.labels.includes(k)),
      'A9: 选中硬切指令卡 → 汇流相机精调 + 表 E 活字段给控件（16 项，第120轮字段表）',
      JSON.stringify(a9 && a9.labels));
    const a10 = await ev(`(() => {
      const p = window._cutPlayer;
      const grp = p.cameraTrack.nodes.find(n => (n.lane ?? 0) === 0 && n.type === 'converge' && !n.copyOf);
      window._selectNode(grp.id, null); window._refreshAll();
      const lanes = document.getElementById('camCopyLanes');
      const labels = [...lanes.querySelectorAll(':scope > div > span')].map(s => s.textContent);
      return { labels };
    })()`);
    ok(a10 && ['成员', '汇流半径', '高度偏置', '缓动', '焦段', '器械', '拍谁', '时间', '时长'].every(k => a10.labels.includes(k)),
      'A10: 汇流声明卡面板含 radius/heightBias/easing（第117轮版漏掉的三活字段）+ 成员 chips 只读',
      JSON.stringify(a10 && a10.labels));
    // ── A11【第120轮】F 轴错轨指令卡：琥珀 + why + 指令形态 + 面板可达（死角消除）──
    const a11 = await ev(`(() => {
      const p = window._cutPlayer;
      p.addCameraNode({ type: 'cut', lane: 2, subject: 'A', duration: 1.5 }, 6.0);
      window._refreshAll();
      const bad = p.cameraTrack.nodes.find(n => (n.lane ?? 0) !== 0 && !n.copyOf);
      const g = document.querySelector('g[data-node-id="' + bad.id + '"]');
      const path = g && g.querySelector('path');
      const txt = g ? [...g.querySelectorAll('text')].map(t => t.textContent).join('|') : '';
      window._selectNode(bad.id, null); window._refreshAll();
      const title = document.getElementById('camTuneTitle');
      return { stroke: path && path.getAttribute('stroke'), whyVisible: txt.includes('指令卡应放相机轴'), ncv: g ? g.querySelectorAll('canvas').length : -1, panel: title && title.textContent };
    })()`);
    ok(a11 && a11.stroke === '#f59e0b' && a11.whyVisible && a11.ncv === 0 && a11.panel === '汇流相机精调',
      'A11: F 轴错轨指令卡 = 指令形态 + 琥珀警示 + why 可见 + 汇流相机精调可达（第120轮死角消除）',
      JSON.stringify(a11));

    const libSlots = await ev(`(() => {
      const cards = [...document.querySelectorAll('.lib-item')];
      // 第44轮·方案B：无截图的动作不渲染 .lib-seq-bar；有截图的只渲染命中槽位。
      // 动作库卡片上不允许出现空占位槽（.empty）或无 img 的裸槽。
      let emptySlots = 0, bareSlots = 0, bars = 0;
      for (const c of cards) {
        if (c.querySelector('.lib-seq-bar')) bars++;
        for (const s of c.querySelectorAll('.lib-seq-slot')) {
          if (s.classList.contains('empty')) emptySlots++;
          if (!s.querySelector('img')) bareSlots++;
        }
      }
      return { total: cards.length, bars, emptySlots, bareSlots };
    })()`);
    ok(libSlots && libSlots.total > 0 && libSlots.emptySlots === 0 && libSlots.bareSlots === 0,
      'A9: 动作库卡片无空占位槽（方案B：无截图不渲 bar，有截图只渲带 img 的命中槽）', JSON.stringify(libSlots));

    // ── A10 三格与主画面的构图比例（`41` §T5）──
    // 判的是**产物**，不是算术：三格 canvas 的实际像素比例（width / height）应当等于主画面
    //   aspect，误差 < 2%。取整误差来自 js/frame-render.js:130 的 `w / h`，其中
    //   h = round(46 / 主画面 aspect) ⇒ 实测 aspect=1.61815、h=28、比例 1.6429，差 1.53%。
    // 为什么不用 `46 / Math.round(46/aspect)` 直接算（`41` §T5 的原写法）：那是恒真式。
    //   它的相对误差 ≈ 0.5/gridH，在 aspect ∈ [0.5, 2.7] 内都算不出 2%，写进判据等于空转。
    //   改成读 canvas 的实际尺寸后，`setSize(46,46)` 那一类（`39` U7 的原始形态）会立刻红：
    //   46/46 = 1.0 对 1.618 差 38%。
    // 编号是 A10 不是 `41` §T5 写的 A9：A9 已被「动作库每张卡 3 个 .lib-seq-slot」占用。
    const gridAspect = await ev(`(() => {
      const g = document.querySelector('g[data-node-id="${CAM}"]');
      const c = g && g.querySelector('canvas.flow-frame-canvas');
      if (!c) return null;
      return { w: c.width, h: c.height, ratio: c.width / c.height };
    })()`);
    const fra = (() => { try { return fs.readFileSync(path.join(ROOT, 'js/frame-render.js'), 'utf8'); } catch { return null; } })();
    const srcOk = !!fra && /shotCam\.aspect\s*=\s*w\s*\/\s*h\s*;/.test(fra);
    const asp0 = ids.aspect;
    const relErr = gridAspect && asp0 > 0 ? Math.abs(gridAspect.ratio - asp0) / asp0 : null;
    note('三格尺寸 vs 主画面：' + JSON.stringify({ canvas: gridAspect && [gridAspect.w, gridAspect.h], ratio: gridAspect && Math.round(gridAspect.ratio * 10000) / 10000, aspect: Math.round(asp0 * 10000) / 10000, rel: relErr == null ? null : Math.round(relErr * 10000) / 10000 }));
    ok(gridAspect && Number.isFinite(asp0) && asp0 > 0 && srcOk && relErr < 0.02,
      'A10: 三格 canvas 的宽高比 == 主画面 aspect（相对误差 < 2%，且 shotCam.aspect = w / h 源码在位）',
      `canvas=${gridAspect && gridAspect.w + '×' + gridAspect.h} ratio=${gridAspect && gridAspect.ratio.toFixed(4)} aspect=${asp0} rel=${relErr == null ? 'n/a' : (relErr * 100).toFixed(2) + '%'} srcOk=${srcOk}`);

    // ── B 内容 6 条 ──
    group('B 内容');
    const expM = await ev(`window.__cf.expectedM('${CAM}')`);
    const subs = await ev(`window.__cf.subblocks('${CAM}')`);
    note('现查 M = ' + JSON.stringify(expM && expM.M));
    note('子块 = ' + JSON.stringify(subs));

    ok(expM && expM.M.length >= 1 && subs && subs.length === expM.M.length,
      'B1: 机位卡子块数 = 合并时刻现查的在场动作数',
      `expect=${expM && expM.M.length} dom=${subs && subs.length}`);

    const subText = (subs || []).map((s) => s.text).join(' | ');
    const rolesOk = expM && expM.M.every((m) => subText.includes('[' + m.track + ']'));
    ok(rolesOk, 'B2: 子块角色位含 [A] / [B]（按轨 id）', 'subText=' + subText);

    const engTypes = expM ? expM.M.map((m) => m.type) : [];
    const hasEng = /^[a-z_]+$/i.test(subText.trim()) || engTypes.some((t) => t && new RegExp('\\b' + t + '\\b').test(subText));
    ok(!hasEng, 'B3: 子块文案不含英文 type', 'types=' + JSON.stringify(engTypes) + ' text=' + subText);

    const labels = await ev(`(async () => {
      const m = await import('./js/cut-player.js?v=202612292140');
      const out = {};
      for (const k of Object.keys(m.ACTION_LIBRARY)) for (const d of m.ACTION_LIBRARY[k]) if (!(d.type in out)) out[d.type] = d.label;
      return out;
    })()`);
    const namesOk = expM && subs && expM.M.every((m, i) => {
      const want = labels && labels[m.type];
      return !!want && !!subs[i] && subs[i].text.startsWith(want);
    });
    ok(namesOk, 'B4: 子块名 = 同一时刻现查动作的中文名（按动作库唯一标签现算，不读 copyOf）',
      JSON.stringify((subs || []).map((s) => s.text)) + ' labels=' + JSON.stringify(labels && { nod: labels.nod, wave: labels.wave }));

    const tlCam = await ev(`window.__cf.timeLine('${CAM}')`);
    const tlFree = await ev(`window.__cf.timeLine('${FREE}')`);
    const shotType = await ev(`(window._cutPlayer.findNode('${CAM}') || {}).shotType || 'MEDIUM'`);
    ok(!!tlCam && tlCam.includes('·') && tlCam.includes(shotType),
      'B5: 副本卡时序层含分隔符与景别', `tl=${tlCam} shotType=${shotType}`);
    note('自由镜头卡时序层：' + tlFree + '（L18：不写假景别，写「主相机」）');

    const two = (subs || []).length >= 2 ? subs.slice(0, 2) : null;
    const sideOk = !!two && Math.abs(two[0].top - two[1].top) <= 1 && two[1].left > two[0].left && two[1].left >= two[0].right - 1;
    ok(sideOk, 'B6: N=2 时两子块左右并置且矩形不相交',
      JSON.stringify(two && two.map((s) => ({ l: Math.round(s.left), r: Math.round(s.right), t: Math.round(s.top) }))));

    // ── B7 主画面在展开→收起之后仍然可信（`41` §T1）──
    // 守的是「取帧链路把主画面带坏」这一类：teardownFlowSession 会 disposeShotRenderer()
    //   释放一个 WebGL 上下文，而主渲染器没有 preserveDrawingBuffer（`41` §3.5），
    //   出问题时用户只说「画面坏了」，没人会想到是汇流图造成的。
    // 判两个方向，缺一个就漏：
    //   差分比例 ≤ 10%  —— 还是同一个场景同一个机位（探针实测 3.5%，差异全在人物姿态与名牌上）；
    //   平均亮度与颜色数 —— 画面还在渲染（黑屏/白屏时差分比例也会是 1.0，方向不可知）。
    ok(b7 && b7.collapsed === true && b7.sameSize === true && b7.diffRatio <= 0.10
      && b7.meanBefore > 8 && b7.meanBefore < 250 && b7.meanAfter > 8 && b7.meanAfter < 250
      && b7.colorsAfter > 64,
      'B7: 展开→收起后主画面仍是同一场景（与展开前差分 ≤10%，且非黑非白）',
      JSON.stringify(b7));

    // ── B8 展开汇流图的等待时间（`41` §T2）──
    // 阈值 1000ms 的唯一出处是 `35` §2 的边注「展开时卡顿不超过 1 秒」。
    //   同一节 U3 那行写的「seek 单次不超过 20 毫秒」全仓无出处，不采用。
    // 这一条同时是常驻读数：note 里每次都会打印冷启动的实测毫秒数。
    ok(typeof expandMs === 'number' && expandMs > 0 && expandMs < 1000,
      'B8: 点「展开汇流图」到卡片出现 < 1000 ms（冷启动，含首次取帧）',
      'expandMs=' + expandMs + '（阈值 1000，`35` §2 边注）' + (expandMs == null ? '；节点始终没出现在 #flowCanvas' : ''));

    // ── C 取帧 5 条 ──
    group('C 取帧');
    ok(gCam && new Set(gCam.map((s) => s.h)).size >= 2,
      'C1: 同一张卡三格像素不全同', JSON.stringify(gCam && gCam.map((s) => s.h)));

    // C2 三次 seek 时刻：记录 player.timeline.seek 的实参，再触发一次整图重绘
    const seeks = await ev(`(async () => {
      const p = window._cutPlayer;
      // 清帧缓存：renderFlowGraph 第二次调用会命中缓存跳过 seek，
      // 本判据要测的是「每张卡三次 seek 时刻不同」，必须从 fresh 状态测。
      // 说明符必须与页面解析后的 URL 完全一致，否则是两个模块实例（L34）。
      // 不写死戳值 —— 页面戳会随升版变化，写死就变成「判据跟随失败」。
      try { const fr = await import('./${FRQ}'); fr.invalidateFrameCache && fr.invalidateFrameCache(); } catch (e) {}
      const orig = p.timeline.seek.bind(p.timeline);
      const log = [];
      p.timeline.seek = (t) => { log.push(Number(t)); return orig(t); };
      window.renderFlowGraph();
      p.timeline.seek = orig;
      window.__cf.lastSeeks = log;
      return log;
    })()`);
    const triples = [];
    if (Array.isArray(seeks)) for (let i = 0; i + 2 < seeks.length; i += 3) triples.push(seeks.slice(i, i + 3));
    const triplesOk = triples.length >= 2 && triples.every((tr) => {
      const uniq = new Set(tr.map((x) => Math.round(x * 1000)));
      return uniq.size === 3;
    });
    // 【第120轮重锚】指令卡不取帧 ⇒ 取帧卡 = 副本 + 丙卡（夹具 2 组），>=3 → >=2
    ok(triplesOk, 'C2: 每张取帧卡三次 timeline.seek 的时刻互不相同（首/中/尾）',
      'seeks=' + JSON.stringify(seeks) + ' triples=' + triples.length);
    const threeFrames = triples.length ? triples[0].map((x) => Math.round(x * 100) / 100) : null;
    note('第一组三帧时刻：' + JSON.stringify(threeFrames));

    // C3 姿态生命周期：取帧期间进静态姿态，clearAllPose 之后回动态管线。
    //
    // 【第42轮·批8】原写法是「展开后读 characterMgr 里每个角色的 poseMode，全 false」。
    //   实测这条路**恒真、零鉴别力**，两个原因叠加：
    //     ① 展开结束时 `player.seek()` 会重建角色（cut-player.js 的 seek 先 clear 再 spawn），
    //        map 里读到的是新建对象，构造函数里 poseMode 就是 false（探针实测 replaced=true、tag=0）；
    //     ② 收起路径 `teardownFlowSession` 是「先 p.seek(anchor) 再 clearAllPose」，
    //        清的对象同样是刚新建的 ⇒ 那次 clearAllPose 按定义是空操作。
    //   于是 M-c1（把 clearAllPose 的函数体清空）打不红这条，也打不红 F7。
    //   改为直接对 `renderCardFrames` 与 `clearAllPose` 这一对做判定：
    //     posedDuring 证明取帧真的进过静态姿态（否则断言又是空转）；
    //     clearedAfter 证明收尾真的清了（M-c1 会把它变 false）。
    const c3 = await ev(`(async () => {
      const fr = await import('./${FRQ}');
      const p = window._cutPlayer;
      const node = p.findNode('t-a2');
      const cam = fr.cameraOfAction(p, node);
      const ch = p.characterMgr.get('A');
      if (!node || !cam || !ch) return { err: 'missing', node: !!node, cam: !!cam, ch: !!ch };
      const actors = [{ module: { getPoseSnapshot: () => ({}) }, character: ch,
        start: node.time || 0, duration: node.duration || 1 }];
      const res = fr.renderCardFrames({
        player: p,
        card: { kind: 'action', nodeId: node.id, ts: node.time || 0, te: (node.time || 0) + (node.duration || 1) },
        camera: cam, actors, size: { w: 46, h: ${gridH} },
      });
      const posedDuring = !!ch.poseMode;
      fr.clearAllPose([{ character: ch }]);
      const clearedAfter = !ch.poseMode;
      return { ok: !!res.ok, posedDuring, clearedAfter, frames: res.ok ? res.frames.length : 0 };
    })()`);
    ok(c3 && c3.ok === true && c3.posedDuring === true && c3.clearedAfter === true,
      'C3: 取帧期间角色进入静态姿态（poseMode=true），clearAllPose 之后回到动态管线（false）',
      JSON.stringify(c3));

    // C4 渲染器生命周期：一次会话只一个实例；释放后重建得到不同实例。
    //   为什么不判「dispose 被调用一次」的字面量：three.js 的 dispose 是幂等的，
    //   重放一次不产生可观测差异 ⇒ 该字面量不可判定。判可观测的等价更强的形态。
    const life = await ev(`(async () => {
      const m = await import('./${FRQ}');
      const a = m.ensureShotRenderer({ w: 46, h: 32 });
      const b = m.ensureShotRenderer({ w: 46, h: 32 });
      return { same: a === b, alive: !!m.shotRendererInfo(), tag: a && a.constructor ? a.constructor.name : null };
    })()`);
    ok(life && life.same === true && life.alive === true,
      'C4: 一次会话内多张卡共用一个渲染器实例（单例，不是每卡一个上下文）', JSON.stringify(life));

    // C5 格尺寸：46 × round(46 / player.camera.aspect)，宽度是常量、高度是运行时量。
    //   写死高度（或不读 aspect）会让格子在非 16:9 视口里变形；M-c6 就是打这条。
    const canvasSize = await ev(`(() => {
      const out = [];
      for (const g of document.querySelectorAll('g[data-node-id]')) {
        for (const c of g.querySelectorAll('canvas.flow-frame-canvas')) out.push({ id: g.dataset.nodeId, w: c.width, h: c.height });
      }
      return out;
    })()`);
    const badSize = (canvasSize || []).filter((c) => c.w !== 46 || Math.abs(c.h - gridH) > 1);
    ok(Array.isArray(canvasSize) && canvasSize.length >= 6 && badSize.length === 0,
      'C5: 格尺寸 = 46 × round(46 / player.camera.aspect)（±1，全图所有格）',
      `gridH=${gridH} 异常=${JSON.stringify(badSize.slice(0, 4))} 共${canvasSize && canvasSize.length}格`);

    // ── D2 降级：全图所有 canvas 逐格非全透明（全数扫描，不抽检）──
    group('D 降级');
    const sweep = await ev(`(() => {
      const out = [];
      for (const g of document.querySelectorAll('g[data-node-id]')) {
        for (const c of g.querySelectorAll('canvas.flow-frame-canvas')) {
          const s = window.__cf.hash(c);
          out.push({ id: g.dataset.nodeId, nz: s.nz, distinct: s.distinct });
        }
      }
      return out;
    })()`);
    const blank = (sweep || []).filter((x) => !(x.nz > 0 && x.distinct > 8));
    ok(Array.isArray(sweep) && sweep.length >= 6 && blank.length === 0,
      'D2: 全图所有三格 canvas 逐格非全透明（drawImage 真的画进去了）',
      `总格数=${sweep && sweep.length} 空/近空=${JSON.stringify(blank)}`);

    // ── F3 / F5：投放入口与被覆盖判定 ──
    group('F 时刻');
    const dock = await ev(`(() => {
      const sec = document.getElementById('camCopySection');
      if (!sec) return { found: false };
      const r = sec.getBoundingClientRect();
      return { found: true, inFlow: !!sec.closest('#flowExpand'), w: Math.round(r.width), h: Math.round(r.height),
        count: document.querySelectorAll('#camCopySection').length, visible: r.width > 0 && r.height > 0 };
    })()`);
    ok(dock && dock.found && dock.inFlow && dock.visible && dock.count === 1,
      'F3: 展开态 #camCopySection 在展开层内可见，且全页仍只有 1 份', JSON.stringify(dock));

    const ovr = await ev(`(() => {
      const p = window._cutPlayer;
      const loser = p.cameraTrack.nodes.find((n) => n._overriddenBy);
      if (!loser) return { found: false };
      const gl = document.querySelector('g[data-node-id="' + loser.id + '"]');
      const gw = document.querySelector('g[data-node-id="' + loser._overriddenBy + '"]');
      const txt = (g) => g ? [...g.querySelectorAll('text')].map((t) => t.textContent).join(' ') : '';
      return { found: true, loser: loser.id, winner: loser._overriddenBy,
        loserCanvas: gl ? gl.querySelectorAll('canvas.flow-frame-canvas').length : -1,
        winnerCanvas: gw ? gw.querySelectorAll('canvas.flow-frame-canvas').length : -1,
        loserText: txt(gl), winnerText: txt(gw),
        twoGroups: !!gl && !!gw && gl !== gw };
    })()`);
    note('被覆盖现场：' + JSON.stringify(ovr));
    ok(ovr && ovr.found && ovr.twoGroups && ovr.loserCanvas === 0 && ovr.winnerCanvas === 3
      && /被\s*F1\s*覆盖/.test(ovr.loserText || '') && !(ovr.loserText || '').includes('⊘'),
      'F5: 同 lane 同时刻两张副本不合并；低优先级那张 0 个 <canvas>、时序层标「被 F1 覆盖」、无 ⊘（N-74）',
      JSON.stringify(ovr && { loser: ovr.loser, lc: ovr.loserCanvas, wc: ovr.winnerCanvas, text: ovr.loserText }));

    // ── F1 拖机位卡三个不变量 ──
    //
    // 【第42轮·批8 实测两处修正】
    // ① 拖动量取 4.0s，不取 2.0s。2.0s 恰好落在 t-a1 区间的右端点（0~2.0）：
    //    挪到那里之后「该时刻在场的动作」为空 ⇒ convergeSetOf 回落 [src] ⇒ 三帧区间不变，
    //    于是「取景时刻误用副本自己的 time」（M-t1）在像素上没有差异，F1 恒绿。
    //    4.0s 落在 t-a2 区间内，误用副本 time 会让整段三帧换掉。
    // ② 像素比较必须放在**部署之后**。拖动只写 `window.__editStaging`（`node.time` 未变），
    //    部署才把暂存写回节点。在暂存态比像素，`t_s = node.time` 仍等于 `src.time`，变异照样看不出来。
    //    部署后再强制重绘一次，比较的才是「数据落盘后重新取的三帧」。
    const cardOf = (id) => ev(`window.__cf.card('${id}')`);
    const deploy = async () => {
      const b = await ev(`(() => { const x = document.getElementById('flowDeployBtn'); if (!x) return null; const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: x.disabled }; })()`);
      if (b && !b.disabled) await clickAt(b.x, b.y);
      await sleep(1600);
      return b;
    };
    const DRAG_SEC = 4.0;
    await ev(`window.__cf.reveal('${CAM}')`);
    const camCard = await cardOf(CAM);
    // 【L61·F1 诊断】press 落点是否真命中机位卡：bbox 中心 + bottom-7 处 elementFromPoint 的元素链
    const diag = await ev(`(() => {
      const g = document.querySelector('g[data-node-id="${CAM}"]');
      if (!g) return null;
      const rect = g.querySelector('rect');
      const r = rect.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.bottom - 7;
      const hit = document.elementFromPoint(cx, cy);
      const chain = [];
      let el = hit;
      while (el && chain.length < 6) { chain.push(el.tagName + (el.dataset && el.dataset.role ? '[' + el.dataset.role + ']' : '') + (el.dataset && el.dataset.nodeId ? '#' + el.dataset.nodeId.slice(0, 6) : '')); el = el.parentElement; }
      return { cx: Math.round(cx), cy: Math.round(cy), hit: hit ? hit.tagName : null, inside: g.contains(hit), chain, nRects: g.querySelectorAll('rect').length, firstRectRole: rect.dataset && rect.dataset.role, vw: window.innerWidth, vh: window.innerHeight };
    })()`);
    note('F1 命中诊断：' + JSON.stringify(diag));
    const baseHash = await ev(`window.__cf.grids('${CAM}').map((s) => s.h)`);
    const baseEff = await ev(`window.__cf.effTime('${CAM}')`);
    const baseSrc = await ev(`window.__cf.nodeTime('t-a1')`);
    await press(camCard.x, camCard.y);
    await sleep(450);
    const steps = Math.round(DRAG_SEC * 60 / 20);
    for (let i = 1; i <= steps; i++) await moveTo(camCard.x + 20 * i, camCard.y);
    await sleep(120);
    await release(camCard.x + 20 * steps, camCard.y);
    await sleep(1400);
    const staged = await ev(`({ eff: window.__cf.effTime('${CAM}'), src: window.__cf.nodeTime('t-a1') })`);
    await deploy();
    await ev(`typeof window.renderFlowGraph === 'function' && window.renderFlowGraph()`);
    await sleep(1200);
    const afterDrag = await ev(`({ eff: window.__cf.effTime('${CAM}'), src: window.__cf.nodeTime('t-a1'), nodeTime: window.__cf.nodeTime('${CAM}'), hash: window.__cf.grids('${CAM}').map((s) => s.h) })`);
    note('拖卡前后：' + JSON.stringify({ baseEff, baseSrc, staged, afterDrag }));
    const inv1 = afterDrag && Math.abs(afterDrag.eff - (baseEff + DRAG_SEC)) < 0.35;
    const inv2 = afterDrag && afterDrag.src === baseSrc;
    const inv3 = afterDrag && Array.isArray(afterDrag.hash) && afterDrag.hash.length === 3 && afterDrag.hash.every((h, i) => h === baseHash[i]);
    ok(inv1 && inv2 && inv3,
      `F1: 拖机位卡三个不变量（有效时刻 +${DRAG_SEC.toFixed(1)}s ／ 来源动作 time 不变 ／ 部署后重绘三格像素逐格不变）`,
      `eff ${baseEff}→${afterDrag && afterDrag.eff} src ${baseSrc}→${afterDrag && afterDrag.src} 卡time=${afterDrag && afterDrag.nodeTime} hash=${JSON.stringify(afterDrag && afterDrag.hash)} base=${JSON.stringify(baseHash)}`);

    // ── F2 拖来源动作：全副本平移，偏移守恒 ──
    const camBefore2 = await ev(`window.__cf.nodeTime('${CAM}')`);
    const srcBefore2 = await ev(`window.__cf.nodeTime('t-a1')`);
    const srcCard = await cardOf('t-a1');
    await press(srcCard.x, srcCard.y);
    await sleep(200);
    const movers = [];
    for (let i = 1; i <= 12; i++) movers.push(moveTo(srcCard.x + 5 * i, srcCard.y));
    await Promise.all(movers);
    await release(srcCard.x + 60, srcCard.y);
    await sleep(1400);
    await deploy();
    const after2 = await ev(`({ src: window.__cf.nodeTime('t-a1'), cam: window.__cf.nodeTime('${CAM}') })`);
    const delta = after2.src - srcBefore2;
    ok(delta > 0.5 && Math.abs(after2.cam - (camBefore2 + delta)) < 0.02,
      'F2: 拖来源动作 ⇒ 全部副本按同一 delta 平移（偏移守恒）',
      `src ${srcBefore2}→${after2.src} delta=${delta} cam ${camBefore2}→${after2.cam}`);

    // ── F6 / F7 收起恢复 ──
    // anchor 必须是**展开那一刻**的播放时刻（preAnchor=1.7），不是收起前随手读的此刻：
    //   取帧过程会把播放头推到各卡区间里，收起前读到的值已经不是 anchor 了。
    await ev(`window._cutPlayer.seek(0.4)`);
    await sleep(300);
    const cb = await collapseBtn();
    await clickAt(cb.x, cb.y);
    await sleep(1600);
    const afterCollapse = await ev(`(async () => {
      const m = await import('./${FRQ}');
      const p = window._cutPlayer;
      const poses = [];
      if (p.characterMgr && p.characterMgr.characters) for (const [, ch] of p.characterMgr.characters) poses.push(!!ch.poseMode);
      return { t: p.timeline.currentTime, renderer: m.shotRendererInfo(), anyPose: poses.some(Boolean),
        flow: document.getElementById('flowExpand').style.display,
        dockBack: !!document.getElementById('camCopySection') && !document.getElementById('camCopySection').closest('#flowExpand') };
    })()`);
    note('收起后：' + JSON.stringify(afterCollapse));
    ok(Math.abs(afterCollapse.t - preAnchor) < 0.06,
      'F6: 收起后 timeline.currentTime 回到展开前的 anchor（不留在取帧的最后一个时刻）',
      `anchor=${preAnchor} now=${afterCollapse.t}`);

    // F7 收起后的收尾：渲染器释放链（真销毁，不是把变量指到空对象）。
    // 「dispose 被调用一次」的字面量不可判定：three.js 的 dispose 幂等，重放不产生可观测差异。
    //
    // 【第42轮·批8】本条**不再判 poseMode**。原写法把 afterCollapse.anyPose === false 计入通过条件，
    //   实测该条件是空转：`teardownFlowSession` 的顺序是「先 p.seek(anchor) 再 clearAllPose」，
    //   而 `player.seek()` 会 clear + spawn 重建全部角色（cut-player.js），
    //   clearAllPose 清的是刚新建的对象，poseMode 本来就是 false。删掉 clearPose 也照样 false。
    //   姿态清理改由 C3 直接对 renderCardFrames + clearAllPose 这一对判定。此处只打印读数，不入条件。
    const rebirth = await ev(`(async () => {
      const m = await import('./${FRQ}');
      const a = m.ensureShotRenderer({ w: 46, h: 32 });
      const alive = !!m.shotRendererInfo();
      m.disposeShotRenderer();
      return { alive, gone: m.shotRendererInfo() === null };
    })()`);
    note('收起后 anyPose = ' + afterCollapse.anyPose + '（已知空转：teardown 先 seek 重建角色，不列入通过条件）');
    ok(afterCollapse.renderer === null && rebirth && rebirth.alive === true && rebirth.gone === true,
      'F7: 收起后渲染器已释放（null），且释放后可重建再释放仍归零（dispose 真销毁上下文）',
      JSON.stringify({ renderer: afterCollapse.renderer, anyPose: afterCollapse.anyPose, rebirth }));

    // ══════════ 第二阶段：宏往返（lane + copyOf 存盘重载都在）══════════
    await send('Page.navigate', { url: BASE + '/cut-player.html' });
    await sleep(4200);
    await importMacro(MACRO);
    await ev(PAGE_UTIL);
    // 往返路径必须走产品自己的宏语言出口：player.buildMacro() → macroToLanguage() → 文本 → 导入。
    //   不自己拼字符串 —— 自己拼就把「序列化漏写 lane/copyOf」这个缺陷绕过去了。
    const exported = await ev(`(async () => {
      const m = await import('./js/macro-system.js?v=202612292140');
      const p = window._cutPlayer;
      const obj = p.buildMacro();
      const txt = m.macroToLanguage(obj);
      return { txt, cam: p.cameraTrack.nodes.map((n) => ({ id: n.id, copyOf: n.copyOf || null, lane: n.lane ?? null })) };
    })()`);
    note('往返前 cam = ' + JSON.stringify(exported && exported.cam));
    const txt = exported && exported.txt;
    if (typeof txt !== 'string' || txt.length < 20) throw new Error('macroToLanguage 没有产出文本');
    const camLine = txt.split(/\r?\n/).filter((l) => /copyOf=/.test(l));
    note('[镜头] 副本行：' + JSON.stringify(camLine));
    await importMacro(txt);
    const back = await ev(`(() => {
      const p = window._cutPlayer;
      return p.cameraTrack.nodes.map((n) => ({ id: n.id, copyOf: n.copyOf || null, lane: n.lane ?? null, srcExists: n.copyOf ? !!p.findNode(n.copyOf) : null }));
    })()`);
    note('往返后 cam = ' + JSON.stringify(back));
    const copies = (back || []).filter((n) => n.copyOf);
    ok(copies.length >= 2 && copies.every((n) => n.lane === 1 && n.srcExists === true)
      && camLine.length >= 2 && camLine.every((l) => /lane=1/.test(l)),
      'F4: lane + copyOf 存盘重载都在（宏文本每条副本行都带 lane=1 与 copyOf，重载后仍指向存在的来源）',
      JSON.stringify({ camLine, back }));

    // ══════════ 第三阶段：降级（渲染器创建失败）══════════
    // 注入方式：让 getContext 对 webgl 返回 null ⇒ THREE.WebGLRenderer 构造抛错。
    //   31 §7：「渲染器创建失败（上下文超限）⇒ 三格灰底 + 无画面，卡片仍可拖动、仍可部署」。
    await ev(`(() => {
      window.__origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        if (typeof type === 'string' && /webgl/i.test(type)) return null;
        return window.__origGetContext.call(this, type, ...rest);
      };
      return 'patched';
    })()`);
    const eb2 = await expandBtn();
    await clickAt(eb2.x, eb2.y);
    await sleep(2500);
    const degraded = await ev(`(() => {
      const gs = [...document.querySelectorAll('g[data-node-id]')];
      const perCard = gs.map((g) => ({ id: g.dataset.nodeId, canvas: g.querySelectorAll('canvas.flow-frame-canvas').length }));
      const err = window.__renderError || null;
      const withCanvas = perCard.filter((c) => c.canvas === 3);
      const frames = [];
      const target = withCanvas.length ? document.querySelector('g[data-node-id="' + withCanvas[0].id + '"]') : null;
      if (target) for (const c of target.querySelectorAll('canvas.flow-frame-canvas')) frames.push(window.__cf.hash(c));
      return { nodes: gs.length, perCard, err: err ? String(err).slice(0, 200) : null, frames,
        target: withCanvas.length ? withCanvas[0].id : null };
    })()`);
    note('降级现场：nodes=' + (degraded && degraded.nodes) + ' 抛错=' + (degraded && degraded.err));
    note('降级逐卡 canvas：' + JSON.stringify(degraded && degraded.perCard));

    // D1：卡仍在、仍可拖
    let dragOk = false;
    if (degraded && degraded.target) {
      const c = await cardOf(degraded.target);
      const before = await ev(`window.__cf.effTime('${degraded.target}')`);
      await press(c.x, c.y);
      await sleep(200);
      for (let i = 1; i <= 5; i++) await moveTo(c.x + 12 * i, c.y);
      await release(c.x + 60, c.y);
      await sleep(1200);
      const after = await ev(`window.__cf.effTime('${degraded.target}')`);
      dragOk = Math.abs(after - (before + 1.0)) < 0.35;
      note(`降级下拖动：${before} → ${after}`);
    }
    ok(degraded && degraded.nodes >= 4 && degraded.target && dragOk && degraded.err === null,
      'D1: 渲染器创建失败时卡片照常渲染且仍可拖动（降级不抛错、图上不空）',
      JSON.stringify({ nodes: degraded && degraded.nodes, target: degraded && degraded.target, dragOk, err: degraded && degraded.err }));

    const sameThree = degraded && degraded.frames && degraded.frames.length === 3
      && new Set(degraded.frames.map((f) => f.h)).size === 1;
    ok(!!sameThree, 'D3: 画面取不到时三格同为同一空态（不是三张不同的残影）',
      JSON.stringify(degraded && degraded.frames && degraded.frames.map((f) => ({ h: f.h, nz: f.nz }))));

    await ev(`(() => { if (window.__origGetContext) HTMLCanvasElement.prototype.getContext = window.__origGetContext; return 'restored'; })()`);
    // 恢复后收起，清掉降级会话
    const cb2 = await collapseBtn();
    if (cb2) await clickAt(cb2.x, cb2.y);
    await sleep(1200);

    // ══════════ 第四阶段：E 身份（显示层取数）══════════
    group('E 身份');
    // E1/E2/E3：用 fetch 拦截喂一份受控索引，走产品自己的 refreshSeqBars ⇒ framesForAction / pickFrame / 角色位。
    //   不写盘的理由：身份角标是显示层谓词，与存档层无关；写盘会让判据在 截图库/ 留垃圾。
    await ev(`(() => {
      const NOW = new Date().toISOString();
      const idx = [
        { actionName: '点头', kind: '首帧', seq: 1, nodeId: 'z1', characterId: 'A', file: 'sync_首帧_001.png', textFile: 'sync_首帧_001.txt', capturedAt: NOW },
        { actionName: '点头', kind: '首帧', seq: 2, nodeId: 'z2', characterId: 'B', file: 'sync_首帧_002.png', textFile: 'sync_首帧_002.txt', capturedAt: NOW },
        { actionName: '点头', kind: '中段', seq: 1, nodeId: 'z1', characterId: 'A', file: 'sync_中段_001.png', textFile: 'sync_中段_001.txt', capturedAt: NOW },
      ];
      window.__origFetch = window.fetch;
      window.fetch = function (url, ...rest) {
        if (typeof url === 'string' && url.indexOf('/api/shot-index') === 0) {
          return Promise.resolve(new Response(JSON.stringify(idx), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return window.__origFetch.call(this, url, ...rest);
      };
      return 'patched';
    })()`);
    const seqBars = await ev(`(async () => {
      await window.refreshSeqBars();
      await new Promise((r) => setTimeout(r, 200));
      const card = [...document.querySelectorAll('.lib-item')].find((c) => c.dataset.label === '点头');
      const empty = [...document.querySelectorAll('.lib-item')].find((c) => c.dataset.label === '鞠躬');
      const read = (c) => c ? [...c.querySelectorAll('.lib-seq-slot')].map((s) => ({
        empty: s.classList.contains('empty'),
        text: s.textContent.trim(),
        role: s.querySelector('.lib-seq-role') ? s.querySelector('.lib-seq-role').textContent : null,
        src: s.querySelector('img') ? s.querySelector('img').getAttribute('src') : null,
      })) : null;
      const rows = read(card), emptyRows = read(empty);
      // 精确通道：索引里没有这些节点 id（z1/z2 是编的），而「点头」这个名字有 3 张。
      //   徽标若显示非 0，说明精确通道失配后回退到了名字通道（M-i1）。
      const badges = [...document.querySelectorAll('.tl-node .seq-badge')].map((b) => ({ text: b.textContent.trim(), title: b.title }));
      window.fetch = window.__origFetch;
      return { rows, emptyRows, badges };
    })()`);
    note('点头 三格：' + JSON.stringify(seqBars && seqBars.rows));
    note('鞠躬 三格：' + JSON.stringify(seqBars && seqBars.emptyRows));

    const r0 = seqBars && seqBars.rows;
    const filled = (r0 || []).filter((x) => !x.empty);
    ok(!!r0 && r0.length === 2 && filled.length === 2 && filled[0].role === 'B' && filled[1].role === 'A',
      'E1: 双角色角标分别正确（首帧属 B、中段属 A，一卡两角色不混淆）',
      JSON.stringify(r0 && r0.map((x) => x.role)));
    const emptyOk = !!seqBars && Array.isArray(seqBars.emptyRows) && seqBars.emptyRows.length === 0;
    // 未截图 = 两种视图都不能凭空出图：
    //   ① 动作库卡无截图时不渲染 .lib-seq-bar（方案B），故 emptyRows 长度为 0；
    //   ② 时间轴徽标对「本节点没截图、但同名动作有截图」必须显示 0 —— 精确通道失配不许回退名字通道。
    const badges = (seqBars && seqBars.badges) || [];
    const noFallback = badges.length > 0 && badges.every((b) => b.text === '📷0' && b.title === '尚无截图');
    ok(emptyOk && noFallback, 'E2: 未截图节点不出图（动作库无截图不渲条 + 时间轴徽标 📷0，不失配回退名字通道）',
      JSON.stringify({ emptyRows: seqBars && seqBars.emptyRows, badges: badges.slice(0, 6) }));
    ok(!!r0 && r0[0].src && /_002\.png$/.test(r0[0].src),
      'E3: 同帧位取 seq 最大（首帧显示 002，不是 001）', r0 && r0[0].src);
    const badge = await ev(`(async () => {
      const m = await import('./js/shot-frames.js?v=202612292140');
      const idx = [
        { actionName: '点头', kind: '首帧', seq: 1, characterId: 'A' },
        { actionName: '点头', kind: '首帧', seq: 2, characterId: 'B' },
        { actionName: '点头', kind: '中段', seq: 1, characterId: 'A' },
      ];
      return m.badgeText(idx);
    })()`);
    ok(typeof badge === 'string' && /已存\s*3\s*张/.test(badge) && /覆盖\s*2\s*个帧位/.test(badge),
      'E4: badgeText 用「张/帧位」两个量（不写「4/3 帧」）', badge);

    // E5：服务端口径 —— ?subjectKind=action 不含取景条目。写两个 sidecar，跑完删。
    const stamp = Date.now().toString(36);
    fs.mkdirSync(SHOTDIR, { recursive: true });   // 截图库为空时目录可能不存在
    const mkSidecar = (name, kind, subjectKind) => {
      const stem = `${name}_${kind}_001`;
      const p = path.join(SHOTDIR, stem + '.json');
      const obj = {
        actionName: name, actionType: 'nod', kind, seq: 1, nodeId: 'e5-' + stamp,
        characterId: 'A', playbackTime: 0, capturedAt: new Date().toISOString(), duration: 0,
        coverage: { camLane: '自由', charLane: '人物A' }, sourcePage: '', labelOriginal: name,
        autoReverse: 'manual', subjectKind, copyId: '',
      };
      fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
      createdShots.push(p);
      return stem;
    };
    const actStem = mkSidecar('E5动作', '首帧', 'action');
    const shotStem = mkSidecar('E5取景', '首帧', 'shot');
    const all = await httpGet(BASE + '/api/shot-index');
    const filtered = await httpGet(BASE + '/api/shot-index?subjectKind=action');
    const has = (body, stem) => String(body).includes(stem);
    ok(all.status === 200 && filtered.status === 200 && has(all.body, actStem) && has(all.body, shotStem)
      && has(filtered.body, actStem) && !has(filtered.body, shotStem),
      'E5: ?subjectKind=action 过滤掉取景条目（不传则全部返回）',
      `all(=action:${has(all.body, actStem)}, =shot:${has(all.body, shotStem)}) filtered(=action:${has(filtered.body, actStem)}, =shot:${has(filtered.body, shotStem)})`);

    // ══════════ G 组：替换与导入（`34` §5 G 行，批 9 完成）══════════
    // 六条对应 `34` §4 批 9 的验收清单。契约表原文列了六项却写「5 条」—— 表内数目笔误，
    // 按列出的六项实现（每项都有独立的失败模式，合并会丢掉鉴别力）。
    group('G 替换与导入');

    // G 组必须在**展开态**跑。F 组最后一条（F7）判的是「收起后渲染器已释放」，
    //   跑完页面停在收起态：渲染器已 dispose（取帧返回 null ⇒ 三格全空），
    //   flowExpanded=false（点动作卡不弹替换面板）。不重新展开，G1~G6 全部在测一个空壳。
    //   首跑的实测形态就是「三格 hash 三个相同值 + 面板 shown=false」，两者都是这个状态的表现。
    const ebG = await expandBtn();
    if (ebG) { await clickAt(ebG.x, ebG.y); }
    await sleep(2600);

    // ── G1 定点动作替换：path 未造、position 未删 ──
    // 前置：t-a2 必须先有一个发生点，否则「position 未删」是同义反复（原本就没有）。
    // 造前置走唯一写入通道 setNodePosition（它是「仅非移动」的既有 API，t-a2 是 nod）。
    const g1 = await ev(`(() => {
      const p = window._cutPlayer;
      const n = p.findNode('t-a2');
      if (!n) return { err: '节点 t-a2 不存在' };
      const setOk = (typeof p.setNodePosition === 'function') ? p.setNodePosition('t-a2', [-8, 15, 0]) : false;
      const before = { pos: Array.isArray(n.position) ? n.position.slice() : null, hasPath: ('path' in n) };
      const after = p.replaceNodeWithFixed('t-a2', { type: 'wave', label: '挥手', duration: 2 });
      if (!after) return { err: 'replaceNodeWithFixed 返回 null', setOk, before };
      return {
        setOk, before,
        type: after.type, category: after.category,
        pos: Array.isArray(after.position) ? after.position.slice() : null,
        hasPath: ('path' in after),
      };
    })()`);
    note('G1 定点替换：' + JSON.stringify(g1));
    ok(g1 && !g1.err && g1.type === 'wave' && g1.category === 'standard'
      && Array.isArray(g1.pos) && g1.hasPath === false
      && g1.before && g1.before.hasPath === false,
      'G1: 定点动作替换后 path 未造、position 仍在（category 按 intensity 判为 standard）',
      g1 && g1.err ? g1.err : JSON.stringify(g1));

    // ── G2 移动动作替换：path 继承仍在 ──
    // 先换 walk 造出 path，再换 run —— 第二次替换要沿用同一份 path，不能重新反推。
    // **typeA 必须在第一次替换后立刻取字符串快照**：a 与 b 是同一个节点对象，
    //   第二次替换会就地改掉 a.type，等到 return 时读 a.type 得到的是 'run'（首跑实测）。
    const g2 = await ev(`(() => {
      const p = window._cutPlayer;
      const a = p.replaceNodeWithMovement('t-b1', { type: 'walk', label: '行走', duration: 3 });
      const typeA = (a && a.type) || null;
      const pathA = (a && Array.isArray(a.path)) ? JSON.stringify(a.path) : null;
      const b = p.replaceNodeWithMovement('t-b1', { type: 'run', label: '奔跑', duration: 2 });
      const typeB = (b && b.type) || null;
      const pathB = (b && Array.isArray(b.path)) ? JSON.stringify(b.path) : null;
      return { typeA, typeB, pathA, pathB, same: pathA !== null && pathA === pathB };
    })()`);
    note('G2 移动替换：' + JSON.stringify(g2));
    ok(g2 && g2.typeA === 'walk' && g2.typeB === 'run' && g2.same === true,
      'G2: 移动动作替换后 path 继承仍在（walk→run 同一份 path，不重新反推）',
      JSON.stringify(g2));

    // ── G3 导入前帧图：首格变、中格尾格不变、首格带「导」角标 ──
    // 取帧必须取**稳态**：展开后第一轮 renderFlowGraph 的角色刚由 player.seek 重建，
    //   取帧结果与后续重绘不同（批8 判据开头已踩过，那里做了一次「预热重绘」）。
    //   本组要在「导入前 / 导入后 / 删除后」三次比较像素，三次必须同处稳态，
    //   否则中格会因为「冷启动 vs 稳态」而变，看起来像「导入改了中格」——那是假红。
    const renderSteady = async () => {
      await ev(`window.renderFlowGraph()`); await sleep(800);
      await ev(`window.renderFlowGraph()`); await sleep(800);
      await ev(`window.renderFlowGraph()`); await sleep(900);
    };
    const g3Key = 't-a2';
    await renderSteady();
    const baseGrid = await ev(`(window.__cf.grids('${g3Key}') || []).map((s) => s.h)`);
    note('G3 基线三格：' + JSON.stringify(baseGrid));
    // 导入图由判据自己造：一张 64×64 的纯色 PNG + 同词干 sidecar（subjectKind='imported'）。
    //   不走 /api/shot-save —— 那条路要 PNG 结构与 iTXt 注入，与本条要判的事（三格锚定）无关；
    //   判据只关心 sidecar 的 nodeId / kind / subjectKind 三个字段与对应的图片文件。
    const canvasPng = await ev(`(() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const x = c.getContext('2d');
      x.fillStyle = '#ff2d55'; x.fillRect(0, 0, 64, 64);
      x.fillStyle = '#ffffff'; x.fillRect(8, 8, 48, 48);
      return c.toDataURL('image/png');
    })()`);
    const gStem = 'G3导入_首帧_001';
    const gPng = path.join(SHOTDIR, gStem + '.png');
    const gJson = path.join(SHOTDIR, gStem + '.json');
    fs.mkdirSync(SHOTDIR, { recursive: true });
    fs.writeFileSync(gPng, Buffer.from(String(canvasPng).split(',')[1], 'base64'));
    const gNodeInfo = await ev(`(() => { const n = window._cutPlayer.findNode('${g3Key}'); return n ? { label: n.label, type: n.type, dur: n.duration } : null; })()`);
    fs.writeFileSync(gJson, JSON.stringify({
      actionName: (gNodeInfo && gNodeInfo.label) || '导入',
      actionType: (gNodeInfo && gNodeInfo.type) || '',
      kind: '首帧', seq: 1, nodeId: g3Key, characterId: 'A', playbackTime: 0,
      capturedAt: new Date().toISOString(), duration: (gNodeInfo && gNodeInfo.dur) || 0,
      coverage: { camLane: '自由', charLane: '人物A' }, sourcePage: 'judge',
      labelOriginal: (gNodeInfo && gNodeInfo.label) || '导入',
      autoReverse: 'no-macro', subjectKind: 'imported', copyId: '',
    }, null, 2), 'utf8');
    createdShots.push(gPng, gJson);

    await ev(`window.loadImportedIndex()`);
    await renderSteady();
    const impGrid = await ev(`(window.__cf.grids('${g3Key}') || []).map((s) => s.h)`);
    const impBadge = await ev(`document.querySelectorAll('g[data-node-id="${g3Key}"] .flow-import-badge').length`);
    note('G3 导入后三格：' + JSON.stringify(impGrid) + ' 角标=' + impBadge);
    ok(Array.isArray(baseGrid) && baseGrid.length === 3 && Array.isArray(impGrid) && impGrid.length === 3
      && impGrid[0] !== baseGrid[0] && impGrid[1] === baseGrid[1] && impGrid[2] === baseGrid[2]
      && impBadge === 1,
      'G3: 导入前帧图后首格变、中格与尾格不变，且该格带「导」角标（三格仍 3 个 canvas）',
      JSON.stringify({ baseGrid, impGrid, impBadge }));

    // ── G7 导入尾帧图：尾格变、首格与中格不变、角标增至 2 ──
    // 首格与尾格是两条独立分支（`renderFourLayerCard` 里 `i===0` 取 overrides.head、`i===2` 取 overrides.tail）。
    // G3 只走首格；把尾格那条改成恒 null，G1~G6 全都不会红 —— 这条分支在补 G7 之前零覆盖。
    const tStem = 'G7导入_尾帧_001';
    const tPng = path.join(SHOTDIR, tStem + '.png');
    const tJson = path.join(SHOTDIR, tStem + '.json');
    const tailPng = await ev(`(() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const x = c.getContext('2d');
      x.fillStyle = '#2d55ff'; x.fillRect(0, 0, 64, 64);
      x.fillStyle = '#ffffff'; x.fillRect(8, 8, 48, 48);
      return c.toDataURL('image/png');
    })()`);
    fs.writeFileSync(tPng, Buffer.from(String(tailPng).split(',')[1], 'base64'));
    fs.writeFileSync(tJson, JSON.stringify({
      actionName: (gNodeInfo && gNodeInfo.label) || '导入',
      actionType: (gNodeInfo && gNodeInfo.type) || '',
      kind: '尾帧', seq: 1, nodeId: g3Key, characterId: 'A', playbackTime: 1.5,
      capturedAt: new Date().toISOString(), duration: (gNodeInfo && gNodeInfo.dur) || 0,
      coverage: { camLane: '自由', charLane: '人物A' }, sourcePage: 'judge',
      labelOriginal: (gNodeInfo && gNodeInfo.label) || '导入',
      autoReverse: 'no-macro', subjectKind: 'imported', copyId: '',
    }, null, 2), 'utf8');
    createdShots.push(tPng, tJson);

    await ev(`window.loadImportedIndex()`);
    await renderSteady();
    const tailGrid = await ev(`(window.__cf.grids('${g3Key}') || []).map((s) => s.h)`);
    const tailBadge = await ev(`document.querySelectorAll('g[data-node-id="${g3Key}"] .flow-import-badge').length`);
    note('G7 尾帧导入后三格：' + JSON.stringify(tailGrid) + ' 角标=' + tailBadge);
    ok(Array.isArray(tailGrid) && tailGrid.length === 3 && Array.isArray(impGrid) && impGrid.length === 3
      && tailGrid[0] === impGrid[0] && tailGrid[1] === impGrid[1] && tailGrid[2] !== impGrid[2]
      && tailBadge === 2,
      'G7: 导入尾帧图后尾格变、首格与中格不变（首格仍是导入的首帧图），角标 2 个',
      JSON.stringify({ impGrid, tailGrid, tailBadge }));

    // ── G4 删掉导入条目后首格回到播放器现算 ──
    // 同一条 Windows 句柄竞争：这里删不干净，本轮 G4 自己会红，还会把导入图留给下一轮。
    await rmRetry([gPng, gJson, tPng, tJson]);
    await ev(`window.loadImportedIndex()`);
    await renderSteady();
    const backGrid = await ev(`(window.__cf.grids('${g3Key}') || []).map((s) => s.h)`);
    const backBadge = await ev(`document.querySelectorAll('g[data-node-id="${g3Key}"] .flow-import-badge').length`);
    note('G4 删除后三格：' + JSON.stringify(backGrid) + ' 角标=' + backBadge);
    ok(Array.isArray(backGrid) && backGrid.length === 3 && Array.isArray(baseGrid) && baseGrid.length === 3
      && backGrid.every((h, i) => h === baseGrid[i]) && backBadge === 0,
      'G4: 删掉导入条目后首格回到播放器现算（三格与基线逐格相同，角标消失）',
      JSON.stringify({ baseGrid, backGrid, backBadge }));

    // ── G5 imported 不进动作库三格 ──
    const g5 = await ev(`(async () => {
      const m = await import('./js/shot-frames.js?v=202612292140');
      const idx = [
        { actionName: '挥手', kind: '首帧', seq: 1, nodeId: 'x1', subjectKind: 'action' },
        { actionName: '挥手', kind: '首帧', seq: 2, nodeId: 'x1', subjectKind: 'imported' },
        { actionName: '挥手', kind: '首帧', seq: 3, nodeId: 'x1', subjectKind: 'shot' },
      ];
      return {
        act: m.framesForAction(idx, '挥手').map((e) => e.subjectKind),
        node: m.framesForNode(idx, 'x1').map((e) => e.subjectKind),
        imp: m.importedForNode(idx, 'x1').map((e) => e.subjectKind),
      };
    })()`);
    note('G5 取数分流：' + JSON.stringify(g5));
    ok(g5 && JSON.stringify(g5.act) === JSON.stringify(['action', 'shot'])
      && JSON.stringify(g5.node) === JSON.stringify(['action', 'shot'])
      && JSON.stringify(g5.imp) === JSON.stringify(['imported']),
      'G5: imported 不进动作库三格（framesForAction / framesForNode 只回截图，导入图走 importedForNode）',
      JSON.stringify(g5));

    // ── G6 下拉三组 + 「应用替换」单次点击生效 ──
    await ev(`window.renderFlowGraph()`);
    await sleep(900);
    const g6card = await ev(`window.__cf.card('${g3Key}')`);
    if (g6card) { await press(g6card.x, g6card.y); await release(g6card.x, g6card.y); }
    await sleep(1000);
    const panel = await ev(`(() => {
      const ed = document.getElementById('replaceActEditor');
      const sel = document.getElementById('replaceActSelect');
      if (!ed || !sel) return null;
      const opts = [...sel.options];
      const groups = [...new Set(opts.map((o) => o.dataset.group))];
      const byGroup = {};
      for (const o of opts) byGroup[o.dataset.group] = (byGroup[o.dataset.group] || 0) + 1;
      const i = opts.findIndex((o) => o.dataset.group === 'standard' && o.value === 'bow');
      return { shown: ed.style.display !== 'none', count: opts.length, groups, byGroup, idx: i };
    })()`);
    let g6after = null;
    if (panel && panel.idx >= 0) {
      await ev(`(() => { document.getElementById('replaceActSelect').selectedIndex = ${panel.idx}; return true; })()`);
      const applyBtn = await ev(`(() => { const b = document.getElementById('replaceActApplyBtn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (applyBtn) await clickAt(applyBtn.x, applyBtn.y);
      await sleep(1800);
      g6after = await ev(`(() => {
        const p = window._cutPlayer; const n = p.findNode('${g3Key}');
        const ed = document.getElementById('replaceActEditor');
        return {
          type: n && n.type, category: n && n.category,
          hasPos: !!(n && n.position), hasPath: n ? ('path' in n) : null,
          panelHidden: ed ? ed.style.display === 'none' : null,
        };
      })()`);
    }
    note('G6 面板：' + JSON.stringify(panel) + ' 结果：' + JSON.stringify(g6after));
    // 【L61·第78轮】不写死 42。第73轮扩编把 weapon_attack / weapon_defense 两组加进下拉
    //   （cut-player.html GROUPS 五组），写死数字的判据在扩编时全红（假红掩盖真缺陷）。
    // 口径改为三条可守语义：
    //   ① DOM 自洽：总数 = 各组 option 实数之和（防生成中断/漏挂）；
    //   ② 组键集合：三组预置 + 两组武器全部在、pose 不在（pose 走姿态序列通道）；
    //   ③ 基线下限：总数 ≥ 42（旧基线只升不降，防下拉漏项倒退）。
    const g6sum = panel ? Object.values(panel.byGroup).reduce((a, b) => a + b, 0) : 0;
    ok(panel && panel.shown === true && panel.count === g6sum && panel.count >= 42
      && ['movement', 'standard', 'exaggerated', 'weapon_attack', 'weapon_defense'].every((k) => panel.groups.includes(k))
      && !panel.groups.includes('pose')
      && g6after && g6after.type === 'bow' && g6after.panelHidden === true
      && g6after.hasPos === true && g6after.hasPath === false,
      `G6: 下拉组与项数 = 注册表实数（三组预置 + 两组武器，pose 不进，基线 ≥42），「应用替换」单次点击即生效（type=bow、position 保留、path 未造、面板收起）`,
      JSON.stringify({ panel, g6after }));

    // ── G8 夸张组判分类 + 残留字段清空 ──
    // `replaceNodeWithFixed` 的 category 按 `intensity > 1` 判，不写死 'standard'。
    //   G1 用 wave、G6 用 bow —— 两者都在标准组，把函数改成写死 'standard'，这两条照样绿。
    // 同时守「三个残留字段显式清空」：从 intensity 1.8 换到没有 intensity 的动作，
    //   若写成 `if (def.intensity != null) node.intensity = def.intensity`，旧的 1.8 会留下，
    //   界面上完全看不出，播放时幅度仍按 1.8 演。
    // t-b1 在 G2 里已被换成 run（带 path）。换成定点动作后 path 字段仍在 —— 这是**继承来的**，
    //   不是本函数造的。buildMacro 写 path 的条件带 isMovementType 守卫（js/cut-player.js:2219），
    //   所以残留 path 不会进宏。note 里打印它，供后来者看清「有字段」与「写进宏」不是一回事。
    const g8 = await ev(`(() => {
      const p = window._cutPlayer;
      const a = p.replaceNodeWithFixed('t-b1', { type: 'attack', label: '猛击', duration: 1.2, intensity: 1.8, animState: 'attacking', variant: 'left' });
      const snapA = a ? { category: a.category, intensity: a.intensity, animState: a.animState, variant: a.variant, hasPath: ('path' in a) } : null;
      const b = p.replaceNodeWithFixed('t-b1', { type: 'nod', label: '点头', duration: 1.2 });
      const snapB = b ? { category: b.category, intensity: b.intensity, animState: b.animState, variant: b.variant, hasPath: ('path' in b) } : null;
      return { snapA, snapB };
    })()`);
    note('G8 夸张组与残留字段：' + JSON.stringify(g8));
    ok(g8 && g8.snapA && g8.snapA.category === 'exaggerated' && g8.snapA.intensity === 1.8
      && g8.snapA.animState === 'attacking' && g8.snapA.variant === 'left'
      && g8.snapB && g8.snapB.category === 'standard'
      && g8.snapB.intensity === undefined && g8.snapB.animState === undefined && g8.snapB.variant === undefined,
      'G8: 夸张组（intensity>1）判为 exaggerated，换回无 intensity 的动作后 category 回 standard 且 intensity/animState/variant 三个残留字段全部清空',
      JSON.stringify(g8));

    // ── G9 机位卡入口：点机位卡开面板，目标恒为当前选中对象 ──
    // L27：`getSelectedActionNode` 首行 `if (_isFreeCamNode(node)) return null`，而副本住在
    //   `cameraTrack.nodes` 里 ⇒ 点机位卡恒返 null ⇒ 面板不弹 ⇒ 面板里的两个文件输入在机位卡上不可达。
    // 三层鉴别力：
    //   ① 面板要开。去掉 `_replaceActTargetFor` 回落即红（G1~G8 全部只点动作卡，一条都不会红）。
    //   ② 目标必须是**来源动作**。回落若写成「返回副本自己」，面板照开、标题照对，
    //      但落盘 nodeId 会是副本 id ⇒ `importedOverrides(copyOf)` 查不到 ⇒ 首格不变（红）。
    //   ③ 面板目标必须跟着选中走。点自由镜头卡后面板必须收起 —— 否则「应用替换」会改到
    //      一个已不再选中的节点，而界面上看不出来（标题仍写着那个动作名）。
    // 机位副本的 id 由服务端生成，**F4 存盘重载后整批换新** ⇒ 必须现查，不能用 A 组那份 CAM。
    //   首跑实测：拿旧 id 去 findNode 返回 null、三格读到 []、面板 shown=false —— 红得看不出原因。
    const camNow = await ev(`(() => {
      const cams = (window._cutPlayer.cameraTrack.nodes || []).filter((n) => n.copyOf);
      for (const n of cams) {
        const g = document.querySelector('g[data-node-id="' + n.id + '"]');
        if (g && g.querySelectorAll('canvas.flow-frame-canvas').length === 3) return { id: n.id, copyOf: n.copyOf };
      }
      return null;
    })()`);
    const camId = camNow ? camNow.id : '';
    const camSrc = camNow ? camNow.copyOf : null;
    await renderSteady();
    await ev(`window.__cf.reveal('${camId}')`);   // L61：机位卡可能在视口外，先滚进来再取坐标
    const camBase = await ev(`(window.__cf.grids('${camId}') || []).map((s) => s.h)`);
    const camClick = await ev(`window.__cf.card('${camId}')`);
    if (camClick) { await press(camClick.x, camClick.y); await release(camClick.x, camClick.y); }
    await sleep(1000);
    const camPanel = await ev(`(() => {
      const ed = document.getElementById('replaceActEditor');
      const sel = document.getElementById('replaceActSelect');
      const t = ed && ed.querySelector('.dep-editor-title');
      return { shown: !!ed && ed.style.display !== 'none', count: sel ? sel.options.length : -1, title: t ? t.textContent : '' };
    })()`);
    // 走真实入口导入：不在判据里手写 sidecar，让 /api/shot-save 这只手落地 ——
    //   本条的鉴别点之一就是「落盘 nodeId 是哪一张」，只有走真入口才测得到。
    const g9imp = await ev(`(async () => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const x = c.getContext('2d');
      x.fillStyle = '#22c55e'; x.fillRect(0, 0, 64, 64);
      x.fillStyle = '#ffffff'; x.fillRect(8, 8, 48, 48);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      const r = await window.handleImportFrame('首帧', new File([blob], 'g9.png', { type: 'image/png' }));
      return r ? { ok: r.ok, stem: r.stem || null, error: r.error || null } : null;
    })()`);
    let g9side = null;
    if (g9imp && g9imp.stem) {
      const sp = path.join(SHOTDIR, g9imp.stem + '.json');
      try { g9side = JSON.parse(fs.readFileSync(sp, 'utf8')); } catch { g9side = null; }
      // 落盘是**三件套** .png + .json + .txt（lib/shot-store.mjs:11）。只删前两个会留一个
      //   0 字节的 .txt 在库里，下一轮的判据读到它就多了个孤儿（首跑实测残留 `nod_首帧_001.txt`）。
      createdShots.push(path.join(SHOTDIR, g9imp.stem + '.png'), sp, path.join(SHOTDIR, g9imp.stem + '.txt'));
    }
    await renderSteady();
    const camAfter = await ev(`(window.__cf.grids('${camId}') || []).map((s) => s.h)`);
    const camBadge = await ev(`document.querySelectorAll('g[data-node-id="${camId}"] .flow-import-badge').length`);
    // ③ 点自由镜头卡（没有来源动作）⇒ 面板必须收起。自由镜头同样可能在重载后换 id，现查。
    //   【第127轮】选择器必须排除 group/converge：声明卡也无 copyOf，但它是另一种卡形——
    //   其成员块第127轮起有 sanctioned 点击语义（跳转来源动作，面板不收）。旧选择器命中
    //   声明卡即误红（判据自身夹具错，非产品缺陷）。「自由镜头」= 无 copyOf 且非声明。
    //   夹具宏的相机轨只有副本与声明（第127轮前 G9 误把声明卡当自由镜头点，恰好绿）——
    //   没有真自由镜头就运行时造一张（A9 同款 addCameraNode），不再靠类型混淆凑绿。
    const freeId = await ev(`(() => { const p = window._cutPlayer; let f = (p.cameraTrack.nodes || []).find((n) => !n.copyOf && n.type !== 'group' && n.type !== 'converge'); if (!f) { p.addCameraNode({ type: 'cut', subject: 'A', duration: 1.5 }, 12.0); window._refreshAll(); f = p.cameraTrack.nodes.find((n) => !n.copyOf && n.type !== 'group' && n.type !== 'converge'); } return f ? f.id : null; })()`);
    // 【第127轮】改派发到卡 g 的 mousedown：自由镜头卡常被后绘的机位/声明卡叠压，坐标点击
    //   命中顶层卡的子块/时序层——顶层行为各自 sanctioned（子块跳转/整卡选中），坐标法测的
    //   是 z 序不是本断言。本条本质 = 「选中自由镜头后面板收起」（selectNode→hideReplaceActEditor），
    //   直接派发到目标卡 g 即真实走到该契约路径。
    const g9FreeHit = await ev(`(() => { const g = document.querySelector('#flowCanvas g[data-node-id="${freeId}"]'); if (!g) return false; g.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
    await sleep(900);
    const camPanelFree = await ev(`(() => { const ed = document.getElementById('replaceActEditor'); return !!ed && ed.style.display !== 'none'; })()`);
    note('G9 机位卡面板：' + JSON.stringify(camPanel) + ' 卡=' + camId + ' 来源=' + camSrc
      + ' 导入=' + JSON.stringify(g9imp) + ' 落盘=' + JSON.stringify(g9side && { nodeId: g9side.nodeId, subjectKind: g9side.subjectKind, kind: g9side.kind })
      + ' 三格=' + JSON.stringify(camBase) + '→' + JSON.stringify(camAfter) + ' 角标=' + camBadge
      + ' 自由镜头=' + freeId + ' 点它后面板=' + camPanelFree);
    ok(camPanel && camPanel.shown === true && camPanel.count === panel.count && /共用/.test(camPanel.title)
      && g9side && g9side.nodeId === camSrc && g9side.subjectKind === 'imported' && g9side.kind === '首帧'
      && Array.isArray(camBase) && camBase.length === 3 && Array.isArray(camAfter) && camAfter.length === 3
      && camAfter[0] !== camBase[0] && camAfter[1] === camBase[1] && camAfter[2] === camBase[2]
      && camBadge === 1 && camPanelFree === false,
      'G9: 点机位卡也开替换面板（项数 = G6 同一面板实数，标题标「来源动作 · N 张机位卡共用」），从面板导入的图落盘 nodeId=来源动作 copyOf，该机位卡首格变而中格尾格不变；点自由镜头卡后面板收起（目标不留在上一个动作上）',
      JSON.stringify({ camPanel, camSrc, g9imp, g9sideNode: g9side && g9side.nodeId, camBase, camAfter, camBadge, camPanelFree }));

    // ══════════ H 组：放大层与泳道（`30` §7 第 1/7 条，L30/L31）════════════
    // 两条契约原先无守卫：
    //   第 7 条「点任一格出放大层，尺寸等于主画面」—— 验收是批 6 一次性脚本
    //     （`verify-batch6-zoom.cjs`，13/13），未登记 manifest ⇒ 回归无人守（`39` L30）。
    //   第 1 条「汇流图泳道数为 人物轨数 + 5」—— `P242B4-lane` 只守相机侧 +5 那一半，
    //     人物轨在汇流图里的条数从未断言（`39` L31）。
    // 与 A~G 组同环境：同一 server、同一浏览器会话、同一展开态，不另起夹具。
    group('H 放大层与泳道');

    // ── H1 挂载点：放大层必须是 .flow-expand 的子节点 ──
    // 挂 body 会越过「收起时不残留」（`30` §7），且 z-index 语境全变。
    const zoomParent = await ev(`(() => { const z = document.getElementById('frameZoomLayer'); return z ? (z.parentElement.className || z.parentElement.id || '') : null; })()`);
    ok(!!zoomParent && String(zoomParent).includes('flow-expand'), 'H1: 放大层挂 .flow-expand 内（收起时不残留）', 'parent=' + zoomParent);

    // ── H2 初始隐藏 ──
    // A~G 全程没点过三格：`__cf.card()` 取的是卡片底部 -7px（时序层），
    // 三格在卡片顶部 ⇒ 此处读到的必是初值。若哪一组的点击漏进了三格，这条会红。
    const zoomInit = await ev(`document.getElementById('frameZoomLayer').style.display`);
    ok(zoomInit === 'none', 'H2: 放大层初始 display:none', 'display=' + zoomInit);

    // ── H3 点一格打开 ──
    // foreignObject 内的 canvas 收不到 CDP 坐标点击，按产品自己的事件派发（批 6 同法）。
    // 点动作卡（t-a2，形态丙）第一格：H7 要判的正是「动作卡无存档按钮」，点错卡型会漏判。
    const zoomClicked = await ev(`(() => {
      const g = document.querySelector('g[data-node-id="t-a2"]');
      const c = g && g.querySelector('canvas.flow-frame-canvas');
      if (!c) return false;
      c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await sleep(900);
    const zoomOpen = await ev(`document.getElementById('frameZoomLayer').style.display`);
    ok(zoomClicked === true && zoomOpen === 'flex', 'H3: 点三格中一格后放大层打开（display:flex）', 'clicked=' + zoomClicked + ' display=' + zoomOpen);

    // ── H4 不越出主画面且居中（第118轮动态比例口径）──
    // 旧口径「尺寸 == 主画面」（31 §6.1 同一矩形）随 11-06 高清放大功能过期：
    // 层现在 = canvas + meta + footer 按分辨率比例居中于 viewport，不再等于 viewport。
    // 守卫精神保留：① 不越出主画面（L33 防铺满 flowExpand 回归）；② 居中；③ 主画面非退化。
    // 静态组成断言在 P-zoom C3/C3b/C4/C4b，此处只守浏览器端实测几何。
    const zoomSize = await ev(`(() => {
      const z = document.getElementById('frameZoomLayer'), vp = document.getElementById('viewport');
      if (!z || !vp) return null;
      const zr = z.getBoundingClientRect(), vr = vp.getBoundingClientRect();
      return { zW: Math.round(zr.width), zH: Math.round(zr.height), vW: Math.round(vr.width), vH: Math.round(vr.height),
        inside: zr.width <= vr.width + 1 && zr.height <= vr.height + 1,
        centeredX: Math.abs((zr.left + zr.width / 2) - (vr.left + vr.width / 2)) < 8,
        centeredY: Math.abs((zr.top + zr.height / 2) - (vr.top + vr.height / 2)) < 8 };
    })()`);
    ok(zoomSize && zoomSize.inside && zoomSize.centeredX && zoomSize.centeredY && zoomSize.vW > 100 && zoomSize.vH > 100,
      'H4: 放大层不越出主画面且在 viewport 内居中（动态比例口径，主画面非退化）', JSON.stringify(zoomSize));

    // ── H5 元信息条有内容 ──
    const zoomMeta1 = await ev(`document.getElementById('frameZoomMetaText').textContent`);
    ok(!!zoomMeta1 && zoomMeta1.length > 0, 'H5: 元信息条有内容', 'meta=' + zoomMeta1);

    // ── H6 点「下一格」后元信息变化 ──
    // 按钮在主文档（不在 foreignObject 里），走真实 CDP 点击。
    const nextBtn = await ev(`(() => { const b = document.getElementById('frameZoomNext'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (nextBtn) await clickAt(nextBtn.x, nextBtn.y);
    await sleep(500);
    const zoomMeta2 = await ev(`document.getElementById('frameZoomMetaText').textContent`);
    ok(!!zoomMeta1 && !!zoomMeta2 && zoomMeta1 !== zoomMeta2, 'H6: 点「下一格」后元信息变化', `before=${zoomMeta1} after=${zoomMeta2}`);

    // ── H7 动作卡放大层无存档按钮 ──
    // 31 §6.1：存档按钮只属于机位卡（form === 'cam'）。动作卡也显示，就是把「能存」画在不能存的卡上。
    const zoomSave = await ev(`document.getElementById('frameZoomSaveBtn').style.display`);
    ok(zoomSave === 'none', 'H7: 动作卡放大层无存档按钮', 'display=' + zoomSave);

    // ── H8 点「关闭」后隐藏 ──
    const closeBtn = await ev(`(() => { const b = document.getElementById('frameZoomClose'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (closeBtn) await clickAt(closeBtn.x, closeBtn.y);
    await sleep(500);
    const zoomClosed = await ev(`document.getElementById('frameZoomLayer').style.display`);
    ok(zoomClosed === 'none', 'H8: 点「关闭」后放大层隐藏', 'display=' + zoomClosed);

    // ── H9 泳道条数（`30` §7 第 1 条，L31 补人物侧）──
    // 期望值从产品单源取：人物泳道数 == player.tracks.length。相机侧 5 条是契约常数
    // （「人物轨数 + 5」的 +5，P242B4-lane 已守），这里补的是原先没人守的人物侧。
    // 只数 svg <text>：四层卡（丙/丁）没有标题文本，形态甲标题是动作名，
    // 都撞不上「人物 X」泳道标签；依赖边标签是 onComplete 一类，也不撞。
    const laneCounts = await ev(`(() => {
      const p = window._cutPlayer;
      const svg = document.querySelector('#flowCanvas svg');
      if (!svg) return null;
      const texts = [...svg.querySelectorAll('text')].map((t) => t.textContent || '');
      return {
        char: texts.filter((t) => /^人物 /.test(t)).length,
        cam: texts.filter((t) => /^(🎥 相机轨|F[1-4] 机位)/.test(t)).length,
        tracks: p.tracks.length,
        charTexts: texts.filter((t) => /^人物 /.test(t)),
      };
    })()`);
    note('泳道标签：' + JSON.stringify(laneCounts));
    ok(laneCounts && laneCounts.char === laneCounts.tracks && laneCounts.cam === 5
      && laneCounts.char + laneCounts.cam === laneCounts.tracks + 5,
      'H9: 汇流图人物泳道数 == player.tracks.length，总泳道数 == 轨数 + 5',
      JSON.stringify(laneCounts));

    // ══════════ I 组：副本取景参数面板（`33` §6.5，`39` L5 R6 收口）════════════
    // 为什么单开一组：改景别是本轮唯一新增的**用户可写**入口。A~H 全部只读画面与 DOM 结构，
    //   没有一条断言写过节点字段 ⇒「面板看得见、改不动」这一类缺陷在判据层零守卫。
    //   （本轮界面实测真出过一次：bindNum 早于 renderRow 执行，五个控件零监听。）
    // 同环境：同一 server、同一会话、同一展开态。但**夹具要换**——A~H 的两条副本同 (lane,time)，
    //   按 overriddenCameraIds 的 lane|time 分组必有一条被覆盖、三格留空，I4 无从比像素。
    //   故本组开头走产品自己的入口（postMessage 导入）换夹具：两条副本同 lane=1、同 copyOf=t-a1、
    //   **不同 time**（0.0 / 2.0）⇒ 两条都未被覆盖、都有三格。导入后 flowExpanded 不变，
    //   importMacroLanguage → refreshAll → renderFlowGraph 自行重画，不需要再点展开。
    //
    // 排序与取参的规则（变异孤立性，M-I1~M-I7 逐条打过）：
    //   ① I4 必须排在 I3 之前。I4 比的是「同 copyOf 两条副本、只差一个参数」的画面差；
    //      I3 先给 P1 写 azimuth 的话，两条副本同时差 azimuth 与 distance，
    //      「同 copyOf 一起改」这一类变异就仍会让两条画面不同 ⇒ 打不红 I4。
    //   ② I4 用 distance、I3 用 azimuth、I7 用 distance：三条各踩至少一个专属参数，
    //      于是「cameraOfCopy 不读 azimuth」只打红 I3b，不连带 I4/I7。
    //   ③ I6 只断言 launchAz 被清，不断言 azimuth 的值——值归 I3a 管；
    //      否则「去掉 round(rad*10000)/10000 舍入」会连带打红 I6，两条都不孤立。
    group('I 副本取景参数面板');
    await importMacro(MACRO2);
    await ev(`typeof window.renderFlowGraph === 'function' && window.renderFlowGraph()`);
    await sleep(1200);
    const ids2 = await ev(`(() => {
      const p = window._cutPlayer;
      return {
        copies: p.cameraTrack.nodes.filter((n) => n.copyOf)
          .map((n) => ({ id: n.id, copyOf: n.copyOf, lane: n.lane, time: n.time, overriddenBy: n._overriddenBy || null })),
        free: p.cameraTrack.nodes.filter((n) => !n.copyOf).map((n) => n.id),
      };
    })()`);
    note('I 组夹具节点：' + JSON.stringify(ids2));
    const live = (ids2.copies || []).filter((c) => !c.overriddenBy).sort((a, b) => (a.time || 0) - (b.time || 0));
    const P1 = live[0], P2 = live[1];
    const IFREE = (ids2.free || [])[0];
    if (!P1 || !P2 || !IFREE) throw new Error('I 组夹具不完整：' + JSON.stringify(ids2));
    if (P1.copyOf !== P2.copyOf) throw new Error('I 组夹具两条副本不同源：' + JSON.stringify(live));
    const select = (id) => ev(`window._selectNode(${JSON.stringify(id)}, null)`);
    const pose = (id) => ev(`(() => {
      const row = document.getElementById('camCopyPose');
      const n = window._cutPlayer.findNode(${JSON.stringify(id)});
      const v = (x) => { const e = document.getElementById(x); return e ? e.value : null; };
      return {
        rowExists: !!row,
        display: row ? row.style.display : null,
        shot: v('copyPoseShot'), az: v('copyPoseAz'), dist: v('copyPoseDist'), elev: v('copyPoseElev'), lens: v('copyPoseLens'),
        node: n ? { hasShot: Object.prototype.hasOwnProperty.call(n, 'shotType'), shotType: n.shotType, azimuth: n.azimuth, distance: n.distance, hasLaunchAz: Object.prototype.hasOwnProperty.call(n, 'launchAz') } : null,
      };
    })()`);
    const writePose = (elmId, val) => ev(`(() => {
      const el = document.getElementById(${JSON.stringify(elmId)});
      if (!el) return false;
      el.value = ${JSON.stringify(String(val))};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);

    // ── I1 选中副本 ⇒ 参数区出现 ──
    await select(P1.id);
    await sleep(500);
    const i1 = await pose(P1.id);
    ok(i1.rowExists && i1.display === 'block' && i1.az !== null && i1.dist !== null
      && i1.elev !== null && i1.shot !== null && i1.lens !== null,
      'I1: 选中副本后「取景参数」区出现（五个控件都在）', JSON.stringify(i1));

    // ── I2 未设显示空，不是 0 ──
    // 夹具是宏导入的副本：createCopy 才写 shotType:'MEDIUM'，导入路径不写 ⇒ 正确地全空。
    // 填 0 会把「没设」画成「设了 0°」——0 是合法角度，setCameraParam 的守卫注释钉过这一点。
    ok(i1.shot === '' && i1.az === '' && i1.dist === '' && i1.elev === '' && i1.lens === ''
      && i1.node && i1.node.hasShot === false,
      'I2: 未设的五键回显为空（「（未设）」不是 0）', JSON.stringify(i1));

    // ── I4 同 copyOf 两副本 distance 不同 ⇒ 三格互不相同（`39` L5 R6 的验收标准）──
    // 必须排在 I3 之前：两条副本此刻除 distance 外完全相同（见组头规则 ①）。
    // 用 distance 而不用 azimuth：让「cameraOfCopy 不读 azimuth」的变异只打红 I3b。
    await select(P1.id);
    await sleep(400);
    await writePose('copyPoseDist', 6);
    await sleep(1400);
    await select(P2.id);
    await sleep(400);
    await writePose('copyPoseDist', 16);
    await sleep(1400);
    const i4g1 = await ev(`window.__cf.grids(${JSON.stringify(P1.id)})`);
    const i4g2 = await ev(`window.__cf.grids(${JSON.stringify(P2.id)})`);
    ok(i4g1 && i4g2 && i4g1.length === 3 && i4g2.length === 3 && i4g1.some((x, i) => x.h !== i4g2[i].h),
      'I4: 同 copyOf 两副本 distance 不同 ⇒ 两条卡三格互不相同',
      JSON.stringify({ p1: i4g1 && i4g1.map((x) => x.h), p2: i4g2 && i4g2.map((x) => x.h) }));

    // ── I3 改 azimuth ⇒ 落盘弧度（applyLaunchDeg 的 round(rad*10000)/10000）+ 三格像素变化 ──
    const i3before = await ev(`window.__cf.grids(${JSON.stringify(P1.id)})`);
    await select(P1.id);
    await sleep(400);
    await writePose('copyPoseAz', 90);
    await sleep(1500);
    const i3after = await ev(`window.__cf.grids(${JSON.stringify(P1.id)})`);
    const i3node = await pose(P1.id);
    const wantRad = Math.round(Math.PI / 2 * 10000) / 10000;   // = 1.5708
    ok(i3node.node && i3node.node.azimuth === wantRad,
      'I3a: 写 90° 落盘为弧度 1.5708（按 applyLaunchDeg 的 1e-4 舍入）', JSON.stringify(i3node.node));
    const i3pix = !!i3before && !!i3after && i3before.length === 3 && i3after.length === 3
      && i3before.some((b, i) => b && i3after[i] && b.h !== i3after[i].h);
    ok(i3pix, 'I3b: 改参后该副本三格像素变化',
      JSON.stringify({ before: i3before && i3before.map((x) => x.h), after: i3after && i3after.map((x) => x.h) }));

    // ── I5 选中非副本 ⇒ 参数区隐藏 ──
    await select('t-a2');
    await sleep(450);
    const i5a = await pose('t-a2');
    await select(IFREE);
    await sleep(450);
    const i5b = await pose(IFREE);
    ok(i5a.display === 'none' && i5b.display === 'none',
      'I5: 选中动作节点 / 自由镜头（非副本）时参数区隐藏', JSON.stringify({ action: i5a.display, free: i5b.display }));

    // ── I6 写绝对方位角同步清 launchAz ──
    // 先经产品写入口给 P1 塞一个 launchAz（cut 上该键不在死写表 ⇒ 允许）。
    // 不预置这条断言是空的：没写过 launchAz 的节点本来就没有这个键，删不删都验不出。
    // 只断言「清」，不断言 azimuth 的值——值归 I3a 管（组头规则 ③）。
    await ev(`window._cutPlayer.setCameraParam(${JSON.stringify(P1.id)}, 'launchAz', 0.5)`);
    await select(P1.id);
    await sleep(400);
    const i6seed = await pose(P1.id);
    await writePose('copyPoseAz', 180);
    await sleep(1500);
    const i6 = await pose(P1.id);
    ok(i6seed.node && i6seed.node.hasLaunchAz === true && i6.node && i6.node.hasLaunchAz === false,
      'I6: 写绝对方位角同步清 launchAz（不清则执行层用 facing+launchAz 覆盖，静默吞掉用户操作）',
      JSON.stringify({ seed: i6seed.node, after: i6.node }));

    // ── I7 放大层开着时改参 ⇒ 放大层内容随新帧变 ──
    // 用 distance：与 I3 的 azimuth 错开，免得「azimuth 没接上画面」的变异连带打红本条。
    await select(P1.id);
    await sleep(400);
    const i7open = await ev(`(() => {
      const g = document.querySelector('g[data-node-id=${JSON.stringify(P1.id)}]');
      const cs = g ? [...g.querySelectorAll('canvas.flow-frame-canvas')] : [];
      if (cs.length < 3) return null;
      cs[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return document.getElementById('frameZoomLayer').style.display;
    })()`);
    await sleep(1000);
    const zoomHash = () => ev(`(() => { const c = document.getElementById('frameZoomCanvas'); const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data; let h=2166136261; for (let i=0;i<d.length;i+=4){const v=(d[i]<<16)|(d[i+1]<<8)|d[i+2]; h=((h^v)*16777619)>>>0;} return h; })()`);
    const i7h1 = await zoomHash();
    await writePose('copyPoseDist', 3);
    await sleep(1800);
    const i7h2 = await zoomHash();
    ok(i7open === 'flex' && i7h1 !== i7h2,
      'I7: 放大层开着时改参，放大层内容随新帧变（resyncZoom）', JSON.stringify({ opened: i7open, h1: i7h1, h2: i7h2 }));
    await ev(`document.getElementById('frameZoomClose').click()`);

    // ══════════ J 组：三帧姿态校正（第43轮 T4，`41-工作项-三格画面的可信度` §T4）══════════
    // 守什么。取帧链路第 3 步「按 t 校正每个在场角色的姿态」的入口条件是
    //   `if (mod && typeof mod.getPoseSnapshot === 'function')`。动作模块没有这个导出
    //   ⇒ 整段跳过 ⇒ 角色保持上一次 applyPose 的残留 ⇒ 三格是同一个姿态。
    //   这个缺陷 A5 抓不到：A5 只要求「≥2 种像素 hash 且中段与首帧不同」，而残留姿态
    //   自带 11 个像素的噪声就够它绿（第42轮实测：walk 卡首尾帧 hash 与 nod 卡逐字节相同）。
    //   所以这一组读**关节值**，不读像素：像素只能证明「有差异」，关节才能证明「差异是姿态」。
    // 夹具。一条 walk 动作 + 它的机位副本。选 walk 的两个理由：
    //   ① `_injectAutoMove` 在间隙 >0.3s 且距离 >0.6 格时自动插一条 walk，几乎每个真实宏都有；
    //   ② 八个原本没有快照的动作里，只有 walk/run 的相位由 `walkPhase` 驱动，其余由移动进度驱动，
    //      两类写法各验一个（run 与 walk 同构，不重复验）。
    {
      const MACRO3 = [
        '[场景]', 'type=plains', '',
        '[人物A]', 'skin=hero pos=-8,15,0',
        '0.0: walk nid=t-a1 dur=2.0', '',
        '[人物B]', 'skin=hero pos=8,15,0',
        '0.0: nod nid=t-b1 dur=2.0', '',
        '[镜头]', '0.0: converge group=A,B duration=2',
        '0.0: cut copyOf=t-a1 lane=1 subject=A',
      ].join('\n');
      await importMacro(MACRO3);

      // 直接调产品出口 renderCardFrames，与汇流图渲染走同一条路径；只包一层 applyPose 记关节。
      const jr = await ev(`(async () => {
        const p = window._cutPlayer;
        const fr = await import('./${FRQ}');
        const reg = await import('./js/actions/action-registry.js?v=202612292140');
        const nodes = (p.cameraTrack && p.cameraTrack.nodes) || [];
        const copy = nodes.find((n) => n.copyOf === 't-a1') || nodes.find((n) => n.copyOf);
        if (!copy) return { err: '没有副本节点', nodes: nodes.length };
        const src = p.findNode(copy.copyOf);
        if (!src) return { err: '副本来源动作不存在', copyOf: copy.copyOf };
        const mod = reg.getAction(src.type) || reg.getAction('walking');
        if (!mod) return { err: '动作模块未解析', type: src.type };
        const cm = p.characterMgr;
        const char = cm && cm.characters && cm.characters.get(copy.subject || 'A');
        if (!char) return { err: '角色不存在', subject: copy.subject };
        const gridH = Math.round(46 / p.camera.aspect);
        const camera = fr.cameraOfCopy(p, copy);
        const log = [];
        const orig = char.applyPose.bind(char);
        char.applyPose = function (joints) {
          orig(joints);
          log.push({
            leg: Math.round((char.leftLegPivot.rotation.x || 0) * 10000) / 10000,
            leg2: Math.round((char.rightLegPivot.rotation.x || 0) * 10000) / 10000,
            arm: Math.round((char.leftArmPivot.rotation.x || 0) * 10000) / 10000,
          });
        };
        let res = null;
        try {
          res = fr.renderCardFrames({
            player: p,
            card: { kind: 'copy', nodeId: copy.id, copyOf: copy.copyOf, lane: copy.lane, ts: src.time || 0, te: (src.time || 0) + (src.duration || 2) },
            camera,
            actors: [{ module: mod, character: char, start: src.time || 0, duration: src.duration || 2 }],
            size: { w: 46, h: gridH },
          });
        } finally {
          char.applyPose = orig;
        }
        return {
          type: src.type, modId: mod.id, hasSnap: typeof mod.getPoseSnapshot === 'function',
          calls: log.length, legs: log.map((x) => x.leg), legs2: log.map((x) => x.leg2), arms: log.map((x) => x.arm),
          ok: res && res.ok, reason: res && res.reason,
        };
      })()`);
      note('T4 关节读数：' + JSON.stringify(jr));

      ok(jr && jr.hasSnap === true && jr.calls === 3,
        'J1: walk 卡取帧时 applyPose 被调 3 次（动作模块导出 getPoseSnapshot ⇒ 第 3 步真的执行）',
        JSON.stringify(jr && { type: jr.type, modId: jr.modId, hasSnap: jr.hasSnap, calls: jr.calls, err: jr.err }));

      ok(jr && Array.isArray(jr.legs) && jr.legs.length === 3 && Math.abs(jr.legs[1] - jr.legs[0]) > 0.1,
        'J2: walk 卡中段帧的左腿与首帧差 > 0.1 rad（三格的差异来自姿态，不是残留噪声）',
        JSON.stringify(jr && { legs: jr.legs, legs2: jr.legs2, arms: jr.arms }));
    }

    // ── J3：一次性移动动作卡的三格（第16轮）────────────────────────────
    // 守什么。J1/J2 只覆盖 `walk` —— 而 walk 恰好是**能过**的那一类：
    //   action-registry 的短名派生（R2 现在分词）把 'walk' 派生成 'walking'，查得到模块。
    //   一次性移动动作的节点 type 是 'fly'/'leap_fwd'/'leap_back'/'slide'，
    //   播放走 animState（'flying'/…），取帧却走 type ⇒ 派生失败 ⇒ null ⇒ 全零姿态。
    //   J1/J2 的样本选在「恰好能过」的那一侧，所以这个缺陷从未被看见（R32 的变体：
    //   清单式校验选错样本，比没有更危险 —— 这里能过的样本承担了「全类都过」的错觉）。
    // 为什么必须在这一层验：A 组的「≥2 种像素 hash」抓不到它 —— 全零姿态也会因相机不同产生 hash 差。
    //   只有关节值能分辨「画的是飞行」还是「画的是站直」。
    {
      // 宏语言没有 variant 字段，所以这里只验名字口径（variant 由 P-snapshot-parity 的 A/B 组按 node 级守）。
      const MACRO_FLY = [
        '[场景]', 'type=plains', '',
        '[人物A]', 'skin=hero pos=-8,15,0',
        '0.0: fly nid=t-f1 dur=1.6', '',
        '[镜头]', '0.0: cut copyOf=t-f1 lane=1 subject=A',
      ].join('\n');
      // 只造一个动作节点：importMacro 的等待条件是「动作节点 ≥2」，这里会白等到超时 10s，故直接调产品方法。
      await ev(`window._cutPlayer.importMacroLanguage(${JSON.stringify(MACRO_FLY)})`);
      await sleep(1200);
      // 取帧模块说明符跟着页面走（与 FRQ 同一理由：带查询串与不带是两个模块实例）
      const CPQ = (() => {
        let h = '';
        try { h = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8'); } catch { h = ''; }
        const m = /from\s+'\.\/(js\/cut-player\.js(?:\?[^']*)?)'/.exec(h);
        return m ? m[1] : 'js/cut-player.js';
      })();
      const jf = await ev(`(async () => {
        const p = window._cutPlayer;
        const node = p.findNode('t-f1');
        if (!node) return { err: '宏没有产出 t-f1', ids: (p.tracks||[]).flatMap(t => (t.nodes||[]).map(n => n.id)) };
        const cp = await import('./${CPQ}');
        const reg = await import('./js/actions/action-registry.js?v=202612292140');
        const fr = await import('./${FRQ}');
        const key = cp.frameActionKey(node);
        const oldKeySnap = reg.getPoseSnapshot(node.type, 0.5);   // 旧口径（type）：应解析失败
        const char = p.characterMgr && p.characterMgr.get(p.tracks[0].id);
        if (!char) return { err: '角色不存在' };
        const gridH = Math.round(46 / p.camera.aspect);
        const log = [];
        const orig = char.applyPose.bind(char);
        char.applyPose = function (joints) {
          orig(joints);
          log.push({
            body: Math.round((char.bodyPivot.rotation.x || 0) * 10000) / 10000,
            armL: Math.round((char.leftArmPivot.rotation.x || 0) * 10000) / 10000,
            armR: Math.round((char.rightArmPivot.rotation.x || 0) * 10000) / 10000,
          });
        };
        let res = null;
        try {
          res = fr.renderCardFrames({
            player: p,
            card: { kind: 'action', nodeId: node.id, ts: node.time || 0, te: (node.time || 0) + (node.duration || 1.6) },
            camera: fr.cameraOfAction(p, node),
            // ★ 与产品的 buildFrameActors 同源：名字过 frameActionKey，变体透传
            actors: [{
              module: { getPoseSnapshot: (pr) => reg.getPoseSnapshot(key, pr, node.variant) },
              character: char, start: node.time || 0, duration: node.duration || 1.6,
            }],
            size: { w: 46, h: gridH },
            cache: false,
          });
        } finally {
          char.applyPose = orig;
        }
        return {
          nodeType: node.type, animState: node.animState, key,
          oldKey: node.type, oldKeyIsNull: oldKeySnap === null,
          calls: log.length, bodies: log.map(x => x.body), arms: log.map(x => [x.armL, x.armR]),
          ok: res && res.ok, reason: res && res.reason,
        };
      })()`);
      note('J3 关节读数：' + JSON.stringify(jf));

      ok(jf && jf.animState === 'flying' && jf.key === 'flying',
        'J3a: fly 节点的取帧名走 animState（flying），不是 type（fly）',
        JSON.stringify(jf && { type: jf.nodeType, animState: jf.animState, key: jf.key, err: jf.err }));
      ok(jf && jf.oldKeyIsNull === true,
        'J3b: 旧口径 node.type（fly）在 action-registry 里解析不到 —— 这正是三格全零的根因',
        JSON.stringify(jf && { oldKey: jf.oldKey, isNull: jf.oldKeyIsNull }));
      ok(jf && jf.calls === 3 && Array.isArray(jf.bodies) && jf.bodies[1] > 0.5,
        'J3c: fly 卡中段帧画出飞行姿态（body > 0.5 rad），不是全零站直',
        JSON.stringify(jf && { calls: jf.calls, bodies: jf.bodies, arms: jf.arms }));
    }

  } finally {
    try { ws.close(); } catch {}
    try { edge.kill(); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    // 清理必须晚于 Edge 真正退出：kill() 是异步的，Edge 在跑期间向 server 请求过的
    // 导入图句柄可能还没关，此刻 rmSync 会 EPERM 静默失败。等 exit（至多 3s）再删。
    try {
      await new Promise((res) => {
        const t = setTimeout(res, 3000);
        edge.once('exit', () => { clearTimeout(t); res(); });
      });
    } catch {}
    const leaked = await rmRetry(createdShots);
    if (leaked.length) note('!! 截图库清理未净（会污染下一轮基线）：' + leaked.join(', '));
  }

  lines.push('');
  lines.push(`合计 ${pass + fail}：通过 ${pass} / 失败 ${fail}`);
  console.log(lines.join('\n'));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  lines.push('');
  lines.push('异常：' + (e && e.stack ? e.stack : e));
  lines.push('');
  lines.push(`合计 ${pass + fail}：通过 ${pass} / 失败 ${fail}`);
  console.log(lines.join('\n'));
  process.exit(1);
});
