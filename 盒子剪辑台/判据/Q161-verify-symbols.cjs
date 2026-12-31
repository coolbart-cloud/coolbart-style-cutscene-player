/**
 * G2 校验器：符号底档 vs 当前代码 —— 核对「行号处的实际内容」是否仍等于底档指纹。
 *
 * ★ 两个已踩过的坑（第161轮）：
 *  1) 不可用"整块 replace 剥注释"来算行号 —— 多行注释被压成一行会使行数从10135 → 9898（少237），
 *     导致"剥注释后的行号"与原始行号错位。本文件用**逐行独立剥注释**（stripLine），保持行数不变。
 *  2) 必须写独立 .cjs 文件 —— 内联 node -e 会被 shell 吃掉正则里的引号。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const p = path.join(__dirname, '基准', 'Q161-symbols.json');
if (!fs.existsSync(p)) { console.log('      x 底档不存在'); process.exit(2); }

const d = JSON.parse(fs.readFileSync(p, 'utf8'));
const sym = d.symbols || {};

/** 逐行独立剥注释：保持行数不变（关键！） */
function stripLine(line, state) {
  let s = line, out = '', i = 0;
  while (i < s.length) {
    if (state.inBlock) {
      const e = s.indexOf('*/', i);
      if (e === -1) { i = s.length; break; }
      state.inBlock = false; i = e + 2; out += ' '; continue;
    }
    const b = s.indexOf('/*', i);
    const l = s.indexOf('//', i);
    const q1 = s.lastIndexOf("'", i), q2 = s.lastIndexOf('"', i);
    const inStr = (x) => (q1 > q2 ? q1 > x : q2 > x);
    if (l !== -1 && (b === -1 || l < b) && !inStr(l)) { out += s.slice(i, l); break; }
    if (b !== -1) {
      out += s.slice(i, b);
      const e = s.indexOf('*/', b + 2);
      if (e === -1) { state.inBlock = true; i = s.length; break; }
      i = e + 2; out += ' '; continue;
    }
    out += s.slice(i); break;
  }
  return out;
}

const norm = x => x.replace(/\s+/g, ' ').trim();
const cache = {};
function readRaw(f) {
  if (!cache[f]) cache[f] = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r\n|\n|\r/);
  return cache[f];
}

let bad = 0, nf = 0, ok = 0;
for (const [k, s] of Object.entries(sym)) {
  if (s.status !== 'OK') { console.log('      x ' + k + ': NOT_FOUND'); nf++; continue; }
  // ★ 指纹取**原始行**（未剥注释）—— 底档就是这么存的
  const cur = (readRaw(s.file)[s.line - 1] || '').trim().slice(0, 70);
  if (norm(cur) !== norm(s.fingerprint)) {
    console.log('      x ' + k + ' 行号' + s.line + ' 指纹漂移');
    console.log('        底档: ' + s.fingerprint);
    console.log('        实际: ' + cur);
    bad++;
  } else ok++;
}
console.log('符号 ' + Object.keys(sym).length + '：一致 ' + ok + ' / 漂移 ' + bad + ' / 未找到 ' + nf);
process.exit(bad + nf > 0 ? 1 : 0);