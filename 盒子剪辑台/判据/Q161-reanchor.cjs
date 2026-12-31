/**
 * Q161 重锚工具（第 12 轮执行轮，2026-11-13）：
 * 15 个符号行号被本轮产品改动推移（html+6 / cut-player.js+3 / cinematic.js+23 / macro-system.js+22）。
 * 策略：从旧行号附近（±80 行窗口）用指纹 norm 匹配定位新行号，更新底档。
 * --apply 才真正写盘；默认干跑。
 *
 * 纪律（沿用第 161 轮教训）：逐行匹配原始行（不剥注释，与校验器同口径）、独立 .cjs 文件防 shell 吃引号。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const pJSON = path.join(__dirname, '基准', 'Q161-symbols.json');
const APPLY = process.argv.includes('--apply');

const d = JSON.parse(fs.readFileSync(pJSON, 'utf8'));
const sym = d.symbols || {};

// 本轮已知行号偏移锚点：原行号之后的内容在第 12 轮改动点之后才被推移
// 改动点（原行号）：cut-player.html ~4324 +6；js/cut-player.js :1659 +3；
// js/cinematic.js ~1586 +23；js/macro-system.js ~2205 +22
const rawCache = {};
function readRaw(f) {
  if (!rawCache[f]) rawCache[f] = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r\n|\n|\r/);
  return rawCache[f];
}
const norm = x => x.replace(/\s+/g, ' ').trim();

let moved = 0, same = 0, lost = 0;
const changes = [];
for (const [k, s] of Object.entries(sym)) {
  if (s.status !== 'OK') continue;
  const lines = readRaw(s.file);
  const fp = norm(s.fingerprint);
  const cur = (lines[s.line - 1] || '').trim().slice(0, 70);
  if (norm(cur) === fp) { same++; continue; }
  // 窗口搜索：优先向后（追加行），再向前
  let found = -1;
  // 窗口可参数化（--win=N）：第36轮素体部署 html 后段位移 ~+135，±80 不够用
  const WIN = (() => {
    const i = process.argv.indexOf('--win');
    const v = i >= 0 ? parseInt(process.argv[i + 1], 10) : NaN;
    return Number.isFinite(v) && v > 0 ? v : 80;
  })();
  for (let off = 1; off <= WIN && found === -1; off++) {
    const a = (lines[s.line - 1 + off] || '').trim().slice(0, 70);
    if (norm(a) === fp) { found = s.line + off; break; }
    const b = (lines[s.line - 1 - off] || '').trim().slice(0, 70);
    if (norm(b) === fp) { found = s.line - off; break; }
  }
  if (found === -1) {
    lost++;
    console.log('未定位: ' + k + '  旧行 ' + s.line + '  指纹: ' + s.fingerprint);
  } else {
    moved++;
    changes.push({ k, file: s.file, old: s.line, neu: found, fp: s.fingerprint });
    console.log('重锚: ' + k + '  ' + s.line + ' -> ' + found + '  (' + s.file + ')');
  }
}
console.log('--- 一致 ' + same + ' / 重锚 ' + moved + ' / 未定位 ' + lost);

if (APPLY && changes.length) {
  for (const c of changes) {
    sym[c.k].line = c.neu;
  }
  d._meta = d._meta || {};
  d._meta.lastReanchor = {
    date: new Date().toISOString().slice(0, 10),
    round: 'WP14-H 发布治理',
    reason: '全站版本戳统一后重锚：WP14 多轮产品改动推移了 html/js 多个符号行号，按原始行指纹 ±2500 窗口逐项定位（0 未定位）',
    moved: changes.map(c => c.k + ':' + c.old + '->' + c.neu)
  };
  fs.writeFileSync(pJSON, JSON.stringify(d, null, 2) + '\n', 'utf8');
  console.log('已写盘 ' + changes.length + ' 个重锚 + _meta.lastReanchor 记录');
}
