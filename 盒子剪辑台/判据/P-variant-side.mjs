#!/usr/bin/env node
/**
 * P-variant-side.mjs — 动作 variant 分支的「标签侧 == 驱动侧」
 *
 * 为什么需要这一支。
 *   `getPoseSnapshot` 自己写明「variant 取 neutral，纯函数读不到 _moveVariant」。
 *   所以 `swap-equivalence --all`、`P-joint-semantics`、签名审计**全都看不见** variant 分支。
 *   第 13 轮实测：flying / leap-forward / leap-backward 三个文件的 variant 分支
 *   在翻正前就是「标签说左、驱动右」，换键保持了视觉不变，于是这个错误一直绿色通过。
 *
 * 守什么。
 *   A 块形式：`if (variant === 'left') { ... }` 或 `if (leadLeft) { ... }` 的块内，
 *            赋值幅值之和更大的一侧必须等于标签侧。
 *   B 内联形式：`ctx.leftLegPivot.rotation.x = leadLeft ? a : b` —— 关节侧必须等于条件侧。
 *   C 覆盖守卫：动作目录里出现的每一个 variant 标签，必须在上表登记。
 *            新动作加了 variant 分支却没登记，本判据变红——防止「新写的代码没人守」。
 *
 * 为什么用「幅值之和」而不是跑 update 量世界坐标。
 *   世界坐标受 body 旋转影响（slide-landing 身体后仰 -0.5，腿的世界 z 会整体偏后），
 *   实测会判反方向。局部赋值是代码直接写下的量，没有中间变换。
 *   幅值之和也不受 p 走到哪一段影响。
 */

import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const ACT_DIR = path.join(ROOT, 'js', 'actions');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
/** 只报告、不计分：用于「这条不归本判据管」的分工说明，避免它被误读成放行。 */
function note(label, why) {
  lines.push('  ·· ' + label + (why === undefined ? '' : '  —— ' + why));
}
function onCrash(e) {
  for (const l of lines) console.log(l);
  console.log('');
  console.log(`P-variant-side：崩溃于第 ${pass + fail + 1} 条断言 —— ${e && e.message ? e.message : e}`);
  console.log('  判据崩溃 ≠ 判据报红：崩溃说明后续断言没跑，读数不可信。');
  process.exit(1);
}
process.on('uncaughtException', onCrash);
process.on('unhandledRejection', onCrash);

/**
 * 已知 variant 分支登记表。
 * 每个文件的每个标签都要登记；新增而未登记会被 C 组抓到。
 *   arm  = 该动作由「手臂」体现变体（flying）
 *   leg  = 该动作由「腿」体现变体（leap / slide）
 * 这里不靠 arm/leg 做判定（判定用幅值），只作报告可读性 + 人工复核锚点。
 */
const REGISTRY = {
  'flying.js':        { left: 'arm',  right: 'arm'  },
  'leap-forward.js':  { left: 'leg',  right: 'leg'  },
  'leap-backward.js': { left: 'leg',  right: 'leg'  },
  'slide-landing.js': { left: 'leg',  right: 'leg'  },
};

/* ── 解析 ─────────────────────────────────────────────────── */

/** `const leadLeft = variant === 'left';` → { leadLeft: 'left' } */
function varMap(src) {
  const m = {};
  const re = /const\s+(\w+)\s*=\s*variant\s*===\s*'(left|right)'\s*;/g;
  let x;
  while ((x = re.exec(src))) m[x[1]] = x[2];
  return m;
}

/** 收集「条件 → 块体」：条件写成 variant==='X' 或已映射的布尔变量 */
function blocks(src, vmap) {
  const ls = src.split('\n');
  const out = [];
  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    const m = line.match(/^\s*(?:\}\s*)?(?:else\s+)?if\s*\(\s*(?:variant\s*===\s*'(left|right)'|(\w+))\s*\)\s*\{\s*$/);
    if (!m) continue;
    const label = m[1] || vmap[m[2]];
    if (!label) continue;                       // 非 variant 条件，跳过
    // 括号计数，找到块尾。
    //   注意 `} else if (...) {` 这类行「关上一个块、开下一个块」，
    //   若只做括号加减，它会让 depth 回到 1 继续往下走，把下一个块也吞进来
    //   ——第 13 轮实测：slide-landing 因此算出左右各 3.00 的假平局。
    //   块内不会有以 `}` 开头的行，遇到即视为本块结束。
    let depth = 1;
    const body = [];
    for (let j = i + 1; j < ls.length; j++) {
      const t = ls[j];
      if (/^\s*\}/.test(t)) break;
      const opens = (t.match(/\{/g) || []).length;
      const closes = (t.match(/\}/g) || []).length;
      depth += opens - closes;
      if (depth <= 0) break;
      body.push(t);
    }
    out.push({ label, body, line: i + 1 });
  }
  return out;
}

/** 块内按侧累计幅值。返回 { left, right } */
function ampBySide(body) {
  const sum = { left: 0, right: 0 };
  for (const t of body) {
    if (/^\s*\/\//.test(t)) continue;                       // 注释不计
    const m = t.match(/ctx\.(left|right)\w+Pivot\.rotation\.[xyz]\s*=\s*(.+?);\s*$/);
    if (!m) continue;
    const side = m[1], rhs = m[2];
    const nums = rhs.match(/-?\d+(?:\.\d+)?/g);
    if (!nums) continue;
    // elerp(ctx, a, b, t) 取 a、b 两端；直接赋值只取一个数
    for (const n of nums) sum[side] += Math.abs(parseFloat(n));
  }
  return sum;
}

/**
 * 块体是不是「驱动侧」的块 —— 即真的写了 ctx.*Pivot.rotation。
 *
 * 为什么必须分开：第 16 轮给 4 个一次性动作的 `getPoseSnapshot` 加了 variant 分支，
 * 写法是 `out.leftLeg = leadLeft ? lead : trail`（快照只拼对象，不碰 pivot）。
 * 本判据的幅值口径读的是字面数值，对 `out.*` 只能量到 0/0，于是 4 条被误判成 tie。
 *
 * 分工（不是放水）：
 *   驱动侧（ctx.*Pivot 赋值）—— 本判据用「幅值之和更大的一侧」静态判；
 *   快照侧（out.* 赋值）    —— 由 `P-snapshot-parity.mjs` 用**运行期**比对判
 *                              （同一 variant、同一进度下 getPoseSnapshot 必须等于 update 写下的 rotation.x）。
 *   两种写法各有专门的尺，谁也不替谁兜底。
 */
function hasDriveAssign(body) {
  return body.some(t => !/^\s*\/\//.test(t) && /ctx\.(left|right)\w+Pivot\.rotation\.[xyz]\s*=/.test(t));
}
/** 块体是不是快照写法（out.<关节> = ...） */
function hasSnapshotAssign(body) {
  return body.some(t => !/^\s*\/\//.test(t) && /\bout\.(left|right)\w+\s*=/.test(t));
}

/** 内联三目：`ctx.leftLegPivot.rotation.x = leadLeft ? a : b;` → [{side, cond, line}] */
function inlineTernaries(src, vmap) {
  const out = [];
  const ls = src.split('\n');
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i].match(/ctx\.(left|right)\w+Pivot\.rotation\.[xyz]\s*=\s*(\w+)\s*\?/);
    if (!m) continue;
    const label = vmap[m[2]];
    if (!label) continue;
    out.push({ side: m[1], label, line: i + 1, text: ls[i].trim() });
  }
  return out;
}

/* ── 执行 ─────────────────────────────────────────────────── */

const files = fs.readdirSync(ACT_DIR).filter(f => f.endsWith('.js'));
const found = {};      // 文件 → Set(标签)
const rows = [];

for (const f of files) {
  const src = fs.readFileSync(path.join(ACT_DIR, f), 'utf8');
  if (!src.includes('variant')) continue;
  const vmap = varMap(src);
  const bs = blocks(src, vmap);
  const inl = inlineTernaries(src, vmap);
  if (!bs.length && !inl.length) continue;

  for (const b of bs) {
    if (b.label === 'neutral') continue;
    (found[f] ||= new Set()).add(b.label);
    const a = ampBySide(b.body);
    const drive = hasDriveAssign(b.body);
    const snap = hasSnapshotAssign(b.body);
    const lead = a.left > a.right ? 'left' : (a.right > a.left ? 'right' : 'tie');
    rows.push({ f, label: b.label, kind: 'block', lead, a, line: b.line, drive, snap });
  }
  for (const t of inl) {
    (found[f] ||= new Set()).add(t.label);
    rows.push({ f, label: t.label, kind: 'inline', lead: t.side, a: null, line: t.line, text: t.text });
  }
}

group('A 块形式：幅值更大的一侧 == 标签侧（仅驱动侧块）');
const driveBlocks = rows.filter(r => r.kind === 'block' && r.drive);
const snapBlocks = rows.filter(r => r.kind === 'block' && !r.drive && r.snap);
const orphanBlocks = rows.filter(r => r.kind === 'block' && !r.drive && !r.snap);
for (const r of driveBlocks) {
  ok(r.lead === r.label,
    `A ${r.f}:${r.line} variant='${r.label}' → 主导侧 ${r.lead}`,
    `左 ${r.a.left.toFixed(2)} vs 右 ${r.a.right.toFixed(2)}`);
}
if (!driveBlocks.length) {
  ok(false, 'A 块形式：动作目录里应至少存在一个驱动侧 variant 块', '一个都没解析到 —— 解析器可能失效');
}
for (const r of snapBlocks) {
  note(`${r.f}:${r.line} variant='${r.label}' 是快照块（out.* 赋值）→ 由 P-snapshot-parity 运行期判`,
    '本判据的静态幅值口径对 out.* 不适用，不计入 A 组');
}
ok(orphanBlocks.length === 0,
  'A-补充：每个 variant 块要么写驱动侧（ctx.*Pivot），要么写快照（out.*），不得两者都不是',
  orphanBlocks.map(r => `${r.f}:${r.line}`).join(', '));

group('B 内联三目：关节侧 == 条件侧');
for (const r of rows.filter(r => r.kind === 'inline')) {
  ok(r.lead === r.label,
    `B ${r.f}:${r.line} 关节侧 ${r.lead} == 条件侧 ${r.label}`,
    r.text);
}
if (!rows.some(r => r.kind === 'inline')) {
  ok(false, 'B 内联三目：动作目录里应至少存在一处 variant 三目', '一个都没解析到 —— 解析器可能失效');
}

group('C 覆盖守卫：每个 variant 分支都已登记');
{
  const missing = [];
  for (const [f, set] of Object.entries(found)) {
    const reg = REGISTRY[f];
    if (!reg) { missing.push(`${f}（整文件未登记）`); continue; }
    for (const lab of set) if (!reg[lab]) missing.push(`${f}:${lab}`);
  }
  ok(missing.length === 0, 'C：无「有 variant 分支但未登记」的文件', missing.join(', ') || '无');

  // 反向：登记了却已无该分支，说明登记过期，也应清理
  const stale = [];
  for (const [f, reg] of Object.entries(REGISTRY)) {
    if (!fs.existsSync(path.join(ACT_DIR, f))) { stale.push(`${f}（文件不存在）`); continue; }
    const set = found[f] || new Set();
    for (const lab of Object.keys(reg)) if (!set.has(lab)) stale.push(`${f}:${lab}`);
  }
  ok(stale.length === 0, 'C：登记表无过期项', stale.join(', ') || '无');
}

group('D 覆盖数');
ok(rows.length >= 6, `D：解析到 ${rows.length} 条 variant 判定（4 文件 × 2 标签 ≈ 8）`, `仅 ${rows.length} 条`);
ok(Object.keys(found).length === Object.keys(REGISTRY).length,
  `D：文件数 ${Object.keys(found).length} == 登记 ${Object.keys(REGISTRY).length}`,
  `实际 ${Object.keys(found).join(',')}`);

/* ── 输出 ── */
for (const l of lines) console.log(l);
console.log('');
console.log(`P-variant-side：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
