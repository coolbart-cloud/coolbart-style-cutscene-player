#!/usr/bin/env node
/**
 * P-ease-curves-complete.mjs — 缓动曲线表完整性判据。
 *
 * 守什么：`animation-engine.js` 的 `applyEase` 是**全仓唯一**缓动实现。
 *   任何调用方写了 `applyEase(t,'punchIn')`，而表里没有 `punchIn` 这条 case 时，
 *   switch 会**静默落到 default**（easeInOutSine）——不报错、不告警、画面照出，
 *   只是节奏与幅度全错。这类回归只能靠运行时探测抓，读代码看不出来。
 *
 * 为什么必须有这条（真实事故）：
 *   v4 迁移重写 animation-engine.js 时，applyEase 从 13 条曲线缩到 5 条，
 *   而 js/actions 下 126 处调用仍在用 punchIn / easeInSine / easeOutSine /
 *   settleOut / snapOut / easeOutQuart / easeInOutCubic / easeOutBack /
 *   easeOutElastic / easeInOutQuart。全部静默回退默认曲线 ⇒
 *   P-action-side 的 B2 直接红（feint_lash.armL 105°→109° 等 6 处漂移）。
 *   补全缓动表后 B2 立刻回绿 —— 这就是本判据存在的理由。
 *
 * 断言分三组：
 *   A 使用侧：源码里出现的曲线名，必须全部在已知曲线白名单内（防拼写错误静默降级）
 *   B 显式支持：每个被使用的名字，其输出必须**真的不等于 default**（easeInOutSine 自身除外）
 *   C 数学自洽：端点 0→0 / 1→1；采样无 NaN；除刻意过冲的 snapOut 外不出 [0,1]
 *
 * 变异确认：
 *   · 删掉 case 'punchIn'            ⇒ B 组红（且 A 组仍绿 —— 说明只有 B 能抓这类）
 *   · 把 case 'easeOutQuart' 改成 t  ⇒ C 组端点仍绿但 B 组绿（它确实不同），
 *     故 C 组不是万能：真正的守护是 B 组的「不同于 default」+ 动作侧 P-action-side 的幅度基线。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyEase } from '../js/animation-engine.js?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

/** 已知曲线白名单：来自旧项目的完整表（13 条）+ v4 新增 2 条。少一条都要在此显式删除并说明。 */
const KNOWN = [
  'linear',
  'easeInSine', 'easeOutSine', 'easeInOutSine',
  'easeOutQuad', 'easeInOutQuad',
  'easeOutCubic', 'easeInOutCubic',
  'easeOutQuart', 'easeInOutQuart',
  'easeOutBack', 'easeOutElastic',
  'punchIn', 'settleOut', 'snapOut',
];

/** default 分支实现的曲线：它「等于 default」是正确行为，不参与 B 组判定。 */
const DEFAULT_CURVE = 'easeInOutSine';

/**
 * 刻意过冲的曲线：值域允许短暂越出 [0,1]。
 *   easeOutBack    — 回弹超调，定义即如此（峰值 ≈1.10）；
 *   easeOutElastic — 弹簧振荡，峰值 ≈1.25；
 *   snapOut        — 前 30% 到位后靠 sin 包络回摆，峰值 ≈1.08。
 * 把它们当「越界错误」会逼人把曲线改平，反而毁掉手感。
 */
const OVERSHOOT = new Set(['easeOutBack', 'easeOutElastic', 'snapOut']);

/**
 * 自带缓动表的文件 —— 这些名字不归 applyEase 管，不能算进 A/B 组。
 * 本项目实际存在三套并行的缓动实现，各自有各自的键集：
 *   ① js/animation-engine.js  applyEase             ← 动作模块消费（本判据主战场）
 *   ② js/motion-curves.js     EasingFunctions       ← 镜头/人物平滑移动
 *   ③ js/cinematic-grammar.js MOVE_POS_EASING       ← 运镜分量缓动（与 cinematic.js Easing 镜像）
 * 混为一谈会把 ②③ 的键误判成 applyEase 缺失，判据随即变成噪音。②③ 的完整性由 D 组单独守。
 */
const SECONDARY_SOURCES = new Set(['js/motion-curves.js', 'js/cinematic-grammar.js']);

/** ② 的键数基线（v4 实测）。少于它意味着有人删了曲线。 */
const BASELINE_EASING_FUNCTIONS = 20;
/** ③ 的键数基线：与 cinematic.js Easing 逐项同源的 8 条。 */
const BASELINE_MOVE_POS_EASING = 8;

const SAMPLES = [0.05, 0.15, 0.3, 0.45, 0.55, 0.7, 0.85, 0.95];
const refOut = SAMPLES.map(t => applyEase(t, '__no_such_curve__'));

/** 是否被 switch 显式实现（而不是落 default）。 */
function isExplicit(name) {
  if (name === DEFAULT_CURVE) return true;
  return SAMPLES.some((t, i) => Math.abs(applyEase(t, name) - refOut[i]) > 1e-9);
}

// ── 收集源码里实际使用的曲线名 ────────────────────────────
const CURVE_TOKEN = /'(ease[A-Z][A-Za-z]*|linear|punch[A-Z][A-Za-z]*|settle[A-Z][A-Za-z]*|snap[A-Z][A-Za-z]*)'/g;
const used = new Map();   // name -> Set(file)
const scanDirs = ['js', 'js/actions'];
for (const rel of scanDirs) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) continue;
  for (const f of fs.readdirSync(abs)) {
    if (!f.endsWith('.js')) continue;
    if (f.includes('.备份')) continue;   // ★ 第92轮：排除原地备份副本（x.备份-NN轮前.js），与升版/其余扫描器同口径
    const relFile = rel + '/' + f;
    if (SECONDARY_SOURCES.has(relFile)) continue;   // ②③ 的键不归 applyEase 管
    const p = path.join(abs, f);
    const t = fs.readFileSync(p, 'utf8');
    for (const m of t.matchAll(CURVE_TOKEN)) {
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1]).add(relFile);
    }
  }
}

console.log('\n── A 使用侧：源码出现的曲线名必须在白名单内 ─────────');
{
  ok(used.size > 0, 'A1 抽到曲线名（判据没空转）', `实际 ${used.size} 种`);
  const stray = [...used.keys()].filter(n => !KNOWN.includes(n));
  ok(stray.length === 0, 'A2 无白名单外的曲线名（防拼写错误静默降级）',
    stray.map(n => `${n} ← ${[...used.get(n)].slice(0, 2).join(',')}`).join('; '));
}

console.log('\n── B 显式支持：每个被使用的曲线都要真的实现 ────────');
{
  const missing = [];
  for (const n of used.keys()) {
    if (!isExplicit(n)) missing.push(`${n}（${[...used.get(n)].slice(0, 2).join(',')}）`);
  }
  ok(missing.length === 0, 'B1 被使用的曲线全部显式实现（不是落 default）', missing.join('; '));

  // B2：白名单里每条都必须显式实现 —— 白名单是「对外承诺」，承诺了就得有。
  const promised = KNOWN.filter(n => !isExplicit(n));
  ok(promised.length === 0, 'B2 白名单承诺的曲线全部显式实现', promised.join(', '));
}

console.log('\n── C 数学自洽：端点与值域 ────────────────────────────');
{
  const badEnd = [];
  const nonFinite = [];
  const outOfRange = [];
  for (const n of KNOWN) {
    const a = applyEase(0, n), b = applyEase(1, n);
    if (Math.abs(a) > 1e-9 || Math.abs(b - 1) > 1e-9) badEnd.push(`${n}(${a.toFixed(3)},${b.toFixed(3)})`);
    for (let i = 0; i <= 20; i++) {
      const v = applyEase(i / 20, n);
      if (!Number.isFinite(v)) nonFinite.push(`${n}@${(i / 20).toFixed(2)}`);
      // 过冲曲线（easeOutBack / snapOut）刻意越界，见 OVERSHOOT 注释
      if (!OVERSHOOT.has(n) && (v < -1e-9 || v > 1 + 1e-9)) outOfRange.push(`${n}@${(i / 20).toFixed(2)}=${v.toFixed(4)}`);
    }
  }
  ok(badEnd.length === 0, 'C1 全部曲线端点 0→0 / 1→1', badEnd.join(', '));
  ok(nonFinite.length === 0, 'C2 无 NaN / Infinity', nonFinite.slice(0, 5).join(', '));
  ok(outOfRange.length === 0, 'C3 除过冲曲线（easeOutBack/snapOut）外不越出 [0,1]', outOfRange.slice(0, 5).join(', '));
  // C4：未知曲线名必须安静回退（不抛），否则调用方一个拼写错误就能炸整场动画
  let threw = false;
  try { applyEase(0.5, '__no_such_curve__'); } catch (e) { threw = true; }
  ok(!threw, 'C4 未知曲线名安静回退 default（不抛异常）');
  // C5：入参越界要钳制
  ok(applyEase(-5, 'linear') === 0 && applyEase(5, 'linear') === 1, 'C5 t 越界被钳到 [0,1]');
}

console.log('\n── D 另外两套缓动表：键集不许被削 ────────────────────');
{
  // ② motion-curves.EasingFunctions
  let ec = 0, ecErr = '';
  try {
    const mod = await import('../js/motion-curves.js?v=202612292140');
    ec = Object.values(mod.EasingFunctions || {}).filter(v => typeof v === 'function').length;
  } catch (e) { ecErr = e.message; }
  ok(!ecErr && ec >= BASELINE_EASING_FUNCTIONS,
    `D1 motion-curves.EasingFunctions 函数键 ≥ ${BASELINE_EASING_FUNCTIONS}`,
    ecErr || `实际 ${ec}`);

  // ③ cinematic-grammar.MOVE_POS_EASING
  let mc = 0, mcErr = '';
  try {
    const mod = await import('../js/cinematic-grammar.js?v=202612292140');
    mc = Object.keys(mod.MOVE_POS_EASING || {}).length;
  } catch (e) { mcErr = e.message; }
  ok(!mcErr && mc === BASELINE_MOVE_POS_EASING,
    `D2 cinematic-grammar.MOVE_POS_EASING 键数 === ${BASELINE_MOVE_POS_EASING}`,
    mcErr || `实际 ${mc}`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n  - ' + failures.join('\n  - ')); process.exit(1); }
