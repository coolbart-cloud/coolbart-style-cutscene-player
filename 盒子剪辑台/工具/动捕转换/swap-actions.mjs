#!/usr/bin/env node
/**
 * swap-actions.mjs — 动作文件换键器（默认 dry-run）
 *
 * 做什么：把 79 个动作源码里的 `left*` ↔ `right*` 标识符互换，**数值一个不动**。
 * 依据：swap-equivalence.mjs 实测 79/79 全为 0.000e+0 —— 几何翻正 + 数据换键后
 * 画面逐位不变，所以这是无损迁移。
 *
 * 三个会让它静默出错的坑（第 10 轮真实踩过）：
 *   1. 直接 s/left/right/ 再 s/right/left/ ⇒ 全部变 left。必须两段式占位符。
 *   2. \bright 会误伤 brightness / righteous。必须用 lookahead 限定 7 个肢体段。
 *   3. 运行时换键写成 `k.startsWith('left') ? ... : 'left'+k.slice(5)` ⇒ 中轴键
 *      body/waist/neck/head/root 走进第二支被换成 left。文本换键不受这条影响，
 *      但同一套逻辑在 swap-equivalence.mjs 里必须保留原样返回。
 *
 * 不做什么：不换中文（「左手」「右拳」这类注释与显示名）。中文承载语义标签，
 * 换键后画面不变但标签可能不再相符，必须人工签核，不能脚本代劳。
 *
 * 用法：
 *   node 工具/动捕转换/swap-actions.mjs                    # dry-run，79 个文件全跑
 *   node 工具/动捕转换/swap-actions.mjs --file js/actions/idle.js
 *   node 工具/动捕转换/swap-actions.mjs --json
 *   node 工具/动捕转换/swap-actions.mjs --apply --confirm-window
 *        ↑ 只在手册 §9 的切换窗口内使用。缺 --confirm-window 一律拒绝写盘。
 *
 * 退出码：0 = 全部校验通过；1 = 有文件校验失败；2 = 用法错误
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEGMENTS } from './_chirality-core.mjs?v=202612292140';

const SEGS = SEGMENTS;
const RE_L = new RegExp('\\bleft(?=' + SEGS.join('|') + ')', 'g');
const RE_R = new RegExp('\\bright(?=' + SEGS.join('|') + ')', 'g');
// 不该被换的 left/right：前面不是词边界开头的肢体名，或后面不是肢体段
const RE_STRAY_L = new RegExp('\\bleft(?!' + SEGS.join('|') + ')', 'g');
const RE_STRAY_R = new RegExp('\\bright(?!' + SEGS.join('|') + ')', 'g');
const AXIS_KEYS = ['body', 'waist', 'neck', 'head', 'root'];

/** 两段式文本换键。返回 { text, nL, nR } */
export function swapSource(s) {
  const nL = (s.match(RE_L) || []).length;
  const nR = (s.match(RE_R) || []).length;
  const text = s.replace(RE_L, '\u0000L').replace(RE_R, 'left').replace(/\u0000L/g, 'right');
  return { text, nL, nR };
}

const numbersOf = t => (t.match(/-?\d+\.?\d*/g) || []).join(',');
const countAxis = t => Object.fromEntries(AXIS_KEYS.map(k => [k, (t.match(new RegExp('\\b' + k + '\\b', 'g')) || []).length]));
const countCJK = t => ({
  左手: (t.match(/左手/g) || []).length, 右手: (t.match(/右手/g) || []).length,
  左臂: (t.match(/左臂/g) || []).length, 右臂: (t.match(/右臂/g) || []).length,
  左腿: (t.match(/左腿/g) || []).length, 右腿: (t.match(/右腿/g) || []).length,
});
/**
 * 带引号的裸 'left' / 'right'——它们不是关节键，是**语义值**。
 * 例：`flying.js:51 if (variant === 'left')`。翻正骨架后 variant='left' 仍应指左肢，
 * 换掉它会让 `_moveVariant` 的语义反向。正则的 lookahead 保证不会命中它们，
 * 本计数是这条保证的守卫：任何把 lookahead 删掉的改动都会让这里对不上。
 */
const countQuoted = t => ({
  ql: (t.match(/'left'/g) || []).length + (t.match(/"left"/g) || []).length,
  qr: (t.match(/'right'/g) || []).length + (t.match(/"right"/g) || []).length,
});

/**
 * 残差等价：把 14 个关节键整体抹成同一占位符后，换键前后的文本必须**逐字节相同**。
 *
 * 这是「换键只动了关节键」的精确判据，比计数法强得多。
 * 计数法（countQuoted）在左右成对出现时抓不到误换——`flying.js` 里注释与代码各有
 * 一份 `'left'`/`'right'`，互换后两侧计数都没变，实测该文件在 lookahead 失效时
 * 依然报绿。残差法不依赖对称性：只要有一个非关节键的 left/right 被换，残差就不同。
 */
const RE_KEY_ALL = new RegExp('\\b(?:left|right)(?:' + SEGS.join('|') + ')', 'g');
const stripKeys = t => t.replace(RE_KEY_ALL, '\u0001');

export function checkFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const { text, nL, nR } = swapSource(src);
  const r = { file, bytes: Buffer.byteLength(src, 'utf8'), crlf: src.includes('\r\n') };

  r.nL = nL; r.nR = nR;
  // 换后：原 left 数应等于现 right 数，反之亦然
  const afterL = (text.match(RE_L) || []).length;
  const afterR = (text.match(RE_R) || []).length;
  r.afterL = afterL; r.afterR = afterR;

  const errs = [];
  if (afterL !== nR) errs.push(`left 数不符：换前 ${nL}、换后 ${afterL}、应等于换前 right ${nR}`);
  if (afterR !== nL) errs.push(`right 数不符：换前 ${nR}、换后 ${afterR}、应等于换前 left ${nL}`);

  // 数值序列必须逐位相同（只换字母，不动数字）
  const numSame = numbersOf(src) === numbersOf(text);
  if (!numSame) errs.push('数值序列发生变化（换键只应改字母）');

  // 中轴键计数不变
  const aA = countAxis(src), bA = countAxis(text);
  for (const k of AXIS_KEYS) if (aA[k] !== bA[k]) errs.push(`中轴键 ${k} 计数变化 ${aA[k]}→${bA[k]}`);

  // 中文标签计数不变（本工具刻意不动中文）
  const aC = countCJK(src), bC = countCJK(text);
  for (const k of Object.keys(aC)) if (aC[k] !== bC[k]) errs.push(`中文标签 ${k} 计数变化 ${aC[k]}→${bC[k]}`);

  // 语义值（带引号的 'left'/'right'）计数不变 —— 它们不是关节键，不参与换键
  const aQ = countQuoted(src), bQ = countQuoted(text);
  for (const k of Object.keys(aQ)) if (aQ[k] !== bQ[k]) errs.push(`语义值 ${k} 计数变化 ${aQ[k]}→${bQ[k]}（lookahead 失效）`);

  // 残差等价：抹掉关节键后必须逐字节相同 —— 这条能抓住计数法抓不到的「对称误换」
  if (stripKeys(src) !== stripKeys(text)) {
    errs.push('残差不等：关节键以外的 left/right 被改动（语义值 / 注释被误换）');
  }

  r.quoted = aQ;

  // 残留的 left/right（不属于 7 个肢体段）：列出供人工看，不算错
  r.strayL = [...new Set((src.match(RE_STRAY_L) || []))].slice(0, 6);
  r.strayR = [...new Set((src.match(RE_STRAY_R) || []))].slice(0, 6);

  r.ok = errs.length === 0;
  r.errs = errs;
  r.cjk = aC;
  r.hasCJK = Object.values(aC).some(v => v > 0);
  r.text = text;
  return r;
}

// ── CLI ────────────────────────────────────────────────────────────────
const isMain = !!process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const doApply = argv.includes('--apply');
  const confirmed = argv.includes('--confirm-window');
  const fIdx = argv.indexOf('--file');

  if (doApply && !confirmed) {
    console.error('拒绝写盘：--apply 必须同时给 --confirm-window。');
    console.error('理由：换键只在手册 §9 的「切换窗口」内执行——几何未翻正前换键会让动作左右颠倒。');
    process.exit(2);
  }

  const dir = fileURLToPath(new URL('../../js/actions/', import.meta.url));
  let files;
  if (fIdx >= 0) files = [path.resolve(argv[fIdx + 1])];
  else files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.js'))
    .filter(f => !f.startsWith('_') && !['action-assets.js', 'action-registry.js', 'data-action.js'].includes(f))
    .map(f => path.join(dir, f));

  const rows = files.map(checkFile);
  const bad = rows.filter(r => !r.ok);

  if (asJson) {
    console.log(JSON.stringify(rows.map(r => ({
      file: path.basename(r.file), bytes: r.bytes, crlf: r.crlf,
      left: r.nL, right: r.nR, ok: r.ok, errs: r.errs,
      strayLeft: r.strayL, strayRight: r.strayR, cjk: r.cjk,
    })), null, 2));
  } else {
    console.log('=== 换键 dry-run ===');
    console.log('文件'.padEnd(26), 'left→'.padStart(6), 'right→'.padStart(7), '  ', '校验', '中文标签');
    console.log('-'.repeat(78));
    for (const r of rows) {
      const cjk = r.hasCJK ? Object.entries(r.cjk).filter(([, v]) => v > 0).map(([k, v]) => `${k}×${v}`).join(' ') : '—';
      console.log(
        path.basename(r.file).padEnd(26),
        String(r.nL).padStart(6), String(r.nR).padStart(7), '  ',
        r.ok ? '✓' : (r.crlf ? '✗ CRLF' : '✗'),
        cjk);
      for (const e of r.errs) console.log('     ↳', e);
      if (r.strayL.length || r.strayR.length) {
        console.log('     ↳ 不换的 left/right：', [...r.strayL, ...r.strayR].join(', '));
      }
    }
    const totL = rows.reduce((a, r) => a + r.nL, 0);
    const totR = rows.reduce((a, r) => a + r.nR, 0);
    const withCJK = rows.filter(r => r.hasCJK).length;
    const crlf = rows.filter(r => r.crlf).length;
    console.log('\n  文件数 =', rows.length, ' 通过 =', rows.length - bad.length, ' 失败 =', bad.length);
    console.log('  换键总量 = left ' + totL + ' 处、right ' + totR + ' 处');
    console.log('  含中文左右标签的文件 =', withCJK, '（标签需人工签核，脚本不动）');
    console.log('  含 CRLF 行尾的文件 =', crlf, '（写盘时保持原行尾，不做归一）');
  }

  if (doApply) {
    let n = 0;
    for (const r of rows) {
      if (!r.ok) { console.error('跳过（校验失败）:', r.file); continue; }
      fs.writeFileSync(r.file, r.text, 'utf8');
      n++;
    }
    console.log(`已写盘 ${n} 个文件。`);
    console.log('下一步必须立刻跑：node 工具/动捕转换/swap-equivalence.mjs --all');
  } else {
    console.log('\n（dry-run，未写盘）');
  }

  process.exit(bad.length ? 1 : 0);
}
