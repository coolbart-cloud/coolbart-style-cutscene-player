/**
 * P253-reanchor.mjs — Q162-snapshot problems 锚点「通用逐条验证式」重锚
 *
 * 为什么不用 P267-v5-reanchor.mjs：
 *   那个是第267轮的一次性工具，硬编码 SHIFT=7 / BOUNDARY=2350 / 只处理 cut-player.html。
 *   当前漂移量是 +2 / +7 / +14 三种混合，且涉及 js/cinematic-grammar.js 与 js/cinematic.js，
 *   其中 F09d 漂移量 > 40 行（超出 Q162-verify 的 ±40 搜索窗口 ⇒ 被误报成「锚点失效」）。
 *
 * 纪律（沿用 P267 / T1 教训）：
 *   1. **只改行号，不全量重建 Q162-snapshot.cjs** —— 重建会把字段数 58→63 并顺手消掉
 *      G4「缺字段」基线红（铁律 14：基线红是判据，不许顺手修）。
 *   2. 每条锚点必须**先验指纹**：fpAt(新行) === 记录的 fp，不满足即拒改该条。
 *   3. 全文搜索必须**唯一命中**，多处命中即拒改（歧义不可自动裁决）。
 *   4. .cjs（源，行号字面量）与 .json（守卫实际读取）同步改；fp 字段不动。
 *
 * 用法：
 *   node 判据/P253-reanchor.mjs          # dry-run，只打印映射表
 *   node 判据/P253-reanchor.mjs --write  # 全部条目验证通过才写盘
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, '..');
const JSON_P = path.join(DIR, '基准/Q162-snapshot.json');
const CJS_P = path.join(DIR, 'Q162-snapshot.cjs');
const WRITE = process.argv.includes('--write');

// 多处命中时的人工裁决（必须写理由，不许盲选第一条）
//   P06 fp = `const d = Math.hypot(...)` 类，命中 5266 与 11210：
//       5266 = 旧 5252 + 14，与同文件其余 11 条锚点位移量一致；且现象「support 进 cam 字面量
//       而采样器体内零命中」指向 sampleNodeCameraTrajectory 内的 cam 字面量（5266 在该函数体内，
//       11210 在另一个独立字面量构造里，不是同一锚点的位移）。⇒ 取 5266。
//   P08 fp 命中 5365 与 5857：
//       5365 = 旧 5351 + 14（同位移）；5351 在 `subjectAt` 的弧长计算里，正是现象所指
//       「subjectAt 只取 pts[i][0]/[2]」。5857 差 518 行，属另一处同形代码（注释明说
//       「与 sampleNodeCameraTrajectory 的 subjectAt 完全同源」），不是本锚点位移。⇒ 取 5365。
// ★ 第277轮 UI 批次 2B 更新（两处人工裁决的**新行号**，理由与第276轮同源，仅随行号平移）：
//   本轮在 cut-player.html 插入了 B4/B5 的几何预排 + 1 段 CSS（面板浮层），前段整体 +14 行，
//   几何段之后再多 +192 行 ⇒ P06 5266→5280、P08 5365→5379（都是旧值 +14）。
//   裁决依据不变：两处 fp 在全文各有 2 个同形命中，取「sampleNodeCameraTrajectory 函数体内」那一个；
//   另一处（11479 / 5871）是独立的 cam 字面量构造，不是本锚点的位移。
// ★ 第63轮 器械真接更新（P06 人工裁决的新行号，理由同源：选 sampleNodeCameraTrajectory
//   函数体内那一个；纯 `}` fp 在全文有 897 个命中，±40 窗口最近匹配是 5331 属假命中，
//   机械位移 5327−10=5317 才是原行（备份比对确认：旧 5327 行内容与现 5317 逐字相同））。
const MANUAL = { P06: 5317, P08: 5379 };

// 与守卫 fpAt 完全同口径：latin1 读 → 去 // 注释 → 压空白 → trim → 截 80
function fpAtLines(file) {
  const raw = fs.readFileSync(path.join(ROOT, file), 'latin1');
  return raw.split(/\r\n|\n|\r/).map(s => s.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80));
}
const cache = new Map();
const getLines = (f) => { if (!cache.has(f)) cache.set(f, fpAtLines(f)); return cache.get(f); };
const fpAt = (f, line) => { const L = getLines(f); return (line >= 1 && line <= L.length) ? L[line - 1] : null; };

const snap = JSON.parse(fs.readFileSync(JSON_P, 'utf8'));
let jsonText = fs.readFileSync(JSON_P, 'utf8');
let cjsText = fs.readFileSync(CJS_P, 'utf8');

const rows = [];
let reject = 0;

for (const p of snap.problems || []) {
  const a = p.锚点;
  if (!a || !a.fp) { rows.push({ id: p.id, status: 'SKIP(无fp)' }); continue; }
  if (fpAt(a.file, a.line) === a.fp) { rows.push({ id: p.id, status: 'OK(已命中)', line: a.line }); continue; }

  const L = getLines(a.file);
  const hits = [];
  for (let i = 0; i < L.length; i++) if (L[i] === a.fp) hits.push(i + 1);

  if (hits.length === 1) {
    const nl = hits[0];
    // 二次验证：新行 fp 必须逐字等于记录值
    if (fpAt(a.file, nl) !== a.fp) { rows.push({ id: p.id, status: 'REJECT(二次验证失败)', line: nl }); reject++; continue; }
    rows.push({ id: p.id, status: 'REANCHOR', old: a.line, new: nl, delta: nl - a.line, file: a.file });
    a.line = nl;
    // ---- .json：只替换该 id 块内的 line 字面量 ----
    const idIdx = jsonText.indexOf('"id": "' + p.id + '"');
    if (idIdx > 0) {
      const seg = jsonText.slice(idIdx, idIdx + 700);
      jsonText = jsonText.slice(0, idIdx) + seg.replace(/"line":\s*\d+/, '"line": ' + nl) + jsonText.slice(idIdx + 700);
    }
    // ---- .cjs：只替换该 id 那一行里的 line 字面量 ----
    const cjsRe = new RegExp("(id:\\s*'" + p.id + "'[^\\n]*?line:\\s*)(\\d+)");
    if (cjsRe.test(cjsText)) cjsText = cjsText.replace(cjsRe, (m, pre) => pre + nl);
    else { rows.push({ id: p.id, status: 'WARN(.cjs 未找到该 id 的 line 字面量)' }); }
  } else {
    const man = MANUAL[p.id];
    if (hits.length && man && hits.indexOf(man) >= 0) {
      rows.push({ id: p.id, status: 'REANCHOR(人工裁决)', old: a.line, new: man, delta: man - a.line, file: a.file + ' hits=' + JSON.stringify(hits) });
      a.line = man;
      const idIdx = jsonText.indexOf('"id": "' + p.id + '"');
      if (idIdx > 0) {
        const seg = jsonText.slice(idIdx, idIdx + 700);
        jsonText = jsonText.slice(0, idIdx) + seg.replace(/"line":\s*\d+/, '"line": ' + man) + jsonText.slice(idIdx + 700);
      }
      const cjsRe2 = new RegExp("(id:\\s*'" + p.id + "'[^\\n]*?line:\\s*)(\\d+)");
      if (cjsRe2.test(cjsText)) cjsText = cjsText.replace(cjsRe2, (m, pre) => pre + man);
      else rows.push({ id: p.id, status: 'WARN(.cjs 未找到该 id 的 line 字面量)' });
    } else {
      rows.push({ id: p.id, status: hits.length ? 'REJECT(多处命中 ' + hits.length + ')' : 'REJECT(全文无命中)', hits });
      reject++;
    }
  }
}

console.log('id      状态                        旧行 → 新行 (Δ)');
for (const r of rows) {
  if (r.status === 'REANCHOR') console.log(`${r.id.padEnd(7)} ${r.status.padEnd(26)} ${r.old} → ${r.new} (${r.delta > 0 ? '+' : ''}${r.delta})  ${r.file}`);
  else console.log(`${r.id.padEnd(7)} ${r.status}${r.line ? ' line=' + r.line : ''}${r.hits ? ' ' + JSON.stringify(r.hits) : ''}`);
}
const changed = rows.filter(r => r.status.startsWith('REANCHOR')).length;
console.log(`\n汇总: 待重锚 ${changed} / 已命中 ${rows.filter(r => r.status === 'OK(已命中)').length} / 拒绝 ${reject}`);

if (!WRITE) {
  console.log('（dry-run，未写盘。确认无误后加 --write）');
  process.exit(reject ? 1 : 0);
}
if (reject) { console.log('存在拒绝项 ⇒ 不写盘。先人工核处。'); process.exit(2); }

// ★ 写入必须用 utf8：文件含中文，latin1 写会截断多字节字符 ⇒ JSON 直接坏
//   （第276轮实测：latin1 写盘后 `Bad control character in string literal`，已从备份还原）。
//   fp 计算仍用 latin1——那是与守卫 fpAt 对齐的**读取视图**，与写盘编码无关。
fs.writeFileSync(JSON_P, jsonText, 'utf8');
fs.writeFileSync(CJS_P, cjsText, 'utf8');
console.log('已写盘: Q162-snapshot.json + Q162-snapshot.cjs（fp 未动，字段数未重建）');
