#!/usr/bin/env node
/**
 * P265-manual-completeness.mjs — 权威手册自身的完整性判据
 *
 * 背景（第278轮）：
 *   用户问「留下来的内容是否已经完整完善」。此前只能口头回答，没有判据。
 *   实测发现手册头部 4 个裸行数全部过期（11938/3102/2380/2108 vs 实际 12411/3197/2444/2147），
 *   且 §0.2 与附录 B 对 7-汇流图.md 的定位互相矛盾。这类问题靠人读发现不了。
 *
 * 四类检查（全部只读，不改任何文件）：
 *   A 基准快照 —— 手册头声明的行数/字节数 vs 现算
 *   B 判据数字 —— §7.1 表里 `Pxxx | **N / M**` vs 盘上 .out 的 pass/fail
 *   C 外部引用 —— 手册里出现的仓库相对路径是否真实存在
 *   D 内部引用 —— `§X.Y` / `附录 X` 是否在本文件里有对应标题
 *
 * 纪律：
 *   1. 只读。不改任何文件。
 *   2. 数字口径：行数用 `split(/\r\n|\n|\r/)` 且末尾空行不计（与 grep -ac "" 一致）。
 *   3. `.out` 解析优先 JSON（pass/fail 字段），回退「通过 N / 失败 M」文本。
 *   4. 判 A 时，手册若已改为「不写死」形态则只校验「基准快照」那一行。
 *
 * 用法：
 *   node 判据/P265-manual-completeness.mjs
 *   node 判据/P265-manual-completeness.mjs --json
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');          // 盒子剪辑台/
const BASE = path.resolve(ROOT, '..');                          // 像素方块世界/
const MANUAL = path.resolve(BASE, '多镜头汇流图-权威手册.md');
const JSON_OUT = process.argv.includes('--json');

const results = [];
function ok(cond, name, detail) {
  results.push({ ok: !!cond, name, detail: detail === undefined ? '' : String(detail) });
}

function countLines(fp) {
  const raw = fs.readFileSync(fp, 'utf8');
  const arr = raw.split(/\r\n|\n|\r/);
  if (arr.length && arr[arr.length - 1] === '') arr.pop();
  return arr.length;
}

if (!fs.existsSync(MANUAL)) {
  console.log(`FATAL 手册不存在: ${MANUAL}`);
  process.exit(1);
}
const M = fs.readFileSync(MANUAL, 'utf8');

// ─────────────────────────────────────────────────────────────
// A · 基准快照 vs 现算
// ─────────────────────────────────────────────────────────────
const SNAPSHOT = [
  { label: 'cut-player.html',      file: path.resolve(ROOT, 'cut-player.html'),       kind: 'lines' },
  { label: 'js/cut-player.js',     file: path.resolve(ROOT, 'js/cut-player.js'),      kind: 'lines' },
  { label: 'js/cinematic.js',      file: path.resolve(ROOT, 'js/cinematic.js'),       kind: 'lines' },
  { label: 'js/macro-system.js',   file: path.resolve(ROOT, 'js/macro-system.js'),    kind: 'lines' },
  { label: 'docs/cli-contract.json', file: path.resolve(ROOT, 'docs/cli-contract.json'), kind: 'bytes' },
];

const snapLine = (M.match(/^> \*\*基准快照.*$/m) || [''])[0];
ok(snapLine.length > 0,
  'A0 手册头有「基准快照」行（若改回写死行数的形态，本项即红）',
  snapLine ? 'present' : 'absent');

for (const s of SNAPSHOT) {
  if (!fs.existsSync(s.file)) {
    ok(false, `A1 基准快照·${s.label} 源文件存在`, 'MISSING');
    continue;
  }
  const actual = s.kind === 'lines' ? countLines(s.file) : fs.statSync(s.file).size;
  // ★ 口径修正（本轮）：原实现把快照行里所有 3~6 位数字抓成一个数组，再问 actual 是否在其中
  //   （`nums.includes(actual)`）。快照行当时被当成变更日志用，长度 19925 字符、塞着十余轮
  //   的旧值 ⇒ 只要「历史上出现过这个数字」就算命中，判据对漂移几乎免疫，鉴别力归零。
  //   改为**按文件标签对位取值**：`<label>` 后紧跟的那个数字，必须等于现在的实测值。
  //   标签写错、漏写、写旧值，三条都会红——这才是「基准快照」该守的东西。
  const esc = s.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = snapLine.match(new RegExp('`' + esc + '`\\s*(\\d+)'));
  const expect = m ? Number(m[1]) : null;
  const hit = expect === actual;
  ok(hit,
    `A1 基准快照·${s.label} = ${actual}`,
    hit ? 'MATCH' : (expect === null ? `快照行里没有 \`${s.label}\` 后跟数字` : `快照记 ${expect}，实测 ${actual}`));
}

// ─────────────────────────────────────────────────────────────
// B · §7.1 判据数字 vs 盘上 .out
// ─────────────────────────────────────────────────────────────
function readOutResult(basename) {
  const cands = [
    path.resolve(ROOT, `判据/${basename}.out`),
    path.resolve(ROOT, `判据/${basename}.final.out`),
  ];
  for (const fp of cands) {
    if (!fs.existsSync(fp)) continue;
    const s = fs.readFileSync(fp, 'utf8');
    let m = s.match(/"pass"\s*:\s*(\d+)[\s\S]{0,200}?"fail"\s*:\s*(\d+)/);
    if (m) return { pass: +m[1], fail: +m[2], src: path.basename(fp), fmt: 'json' };
    m = s.match(/通过\s*(\d+)\s*\/\s*失败\s*(\d+)/);
    if (m) return { pass: +m[1], fail: +m[2], src: path.basename(fp), fmt: 'text' };
  }
  return null;
}

// ★ 第 3 轮迁移改：原实现从盘上 .out 捞数字。.out 是过程产物，已整体清除。
//   改为对账 manifest.json 的 baseline 字段（唯一权威）。规则演变理由：
//   旧规则要求「必须有 .out 才能对账」⇒ 判据层被迫保存 156 个 .out；
//   新规则要求「数字必须与在册基线一致」⇒ 权威只有一处，且这一处本身被 check.mjs 校验。
const MANIFEST = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'manifest.json'), 'utf8'));
const baselineOf = (id) => {
  const j = MANIFEST.judgments.find(x => x.id === id);
  if (!j || !j.baseline) return null;
  const m = j.baseline.match(/(\d+)\s*\/\s*(\d+)/);
  return m ? { pass: +m[1], fail: +m[2] } : null;
};
const judgeRows = [...M.matchAll(/`判据\/([A-Za-z0-9._-]+)`\s*\|\s*\*\*\s*(\d+)\s*\/\s*(\d+)\s*\*\*/g)];
const seen = new Set();
let bChecked = 0, bNoEvidence = 0;
for (const r of judgeRows) {
  const id = r[1].replace(/\.(cjs|mjs)$/, '');
  if (seen.has(id)) continue;
  seen.add(id);
  const docPass = +r[2], docFail = +r[3];
  const actual = baselineOf(id);
  if (!actual) { bNoEvidence++; continue; }
  bChecked++;
  ok(actual.pass === docPass && actual.fail === docFail,
    `B 判据数字·${id} 手册=${docPass}/${docFail} manifest=${actual.pass}/${actual.fail}`,
    'manifest.json');
}
ok(bChecked > 0, 'B0 §7.1 至少有一条判据数字可与 manifest 基线对账', `checked=${bChecked} noEvidence=${bNoEvidence}`);

// ─────────────────────────────────────────────────────────────
// C · 外部引用存在性
// ─────────────────────────────────────────────────────────────
const pathRefs = new Set();
// ★ 2026-10-27 扩覆盖：原交替项只写了「编号 + /」（`00-`|`03-`|`06-`），而真实目录名是
//   「编号-中文名」（`00-权威认知/`、`03-规格书/`、`06-根目录旧文档/`）⇒ 这些前缀后面紧跟中文，
//   `00-` 后要求 `/` 永远匹配不上，**整类路径从未被检查过**。实测：手册里 5 处指向
//   `00-权威认知/03-规格书/<未迁入的正文>` 的引用，本判据一直是绿的。
//   现改为显式列目录名。加目录时同改此行，否则新目录又落回盲区。
const DIRS = [
  '判据', 'js', 'docs', 'refs',
  '01-对照表', '04-程序文件卡', '05-变更日志', '07-Node手册', '09-参考实现', '00-权威认知',
  '03-规格书', '03-过程追溯',
  '06-根目录旧文档', '02-轮次审计与复盘', '04-进度流水', '05-旧CLI手册', '01-工作项归档',
  '过期文档', '过期', '归档', '源项目',
].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length); // 长的先试，避免 `03-规格书` 被更短的项抢走
const RE_PATH = new RegExp('`((?:' + DIRS.join('|') + ')/[A-Za-z0-9\\u4e00-\\u9fa5._\\/-]+)`', 'g');
for (const m of M.matchAll(RE_PATH)) {
  pathRefs.add(m[1]);
}
// 顶层三份/两份文档名
for (const m of M.matchAll(/`(多镜头汇流图-[A-Za-z0-9\u4e00-\u9fa5._-]+\.md)`/g)) pathRefs.add(m[1]);

// ★ 第 3 轮迁移改：判据引用已改为 id 形式（`判据/P294-converge-magnet`），不是文件路径。
//   故先在 manifest 里按 id 解析；`已归档/` 是显式声明（不要求存在）；
//   `过期文档/` 是未迁入的历史材料，单列为「未迁移」而不是「缺失」。
let cChecked = 0, cMissing = 0, cDeclared = 0, cUnmigrated = 0;
const cMissList = [];
for (const rel of pathRefs) {
  if (/[*{}$<>]/.test(rel) || /(^|\/)NN-/.test(rel)) continue; // 通配/模板/占位符跳过（如 `<批次>-before`、`NN-字段名.md`）
  if (rel.startsWith('已归档/')) { cDeclared++; continue; }
  // `源项目/` = 「这份文件留在源项目，本库没有」的显式声明。
  //   ★ 必须留一条这样的写法。否则「引用一份本库没有的文件」只有两种表达：
  //   写一个假路径（被判据抓成缺失），或故意不加反引号（躲过判据，判据就瞎了）。
  //   声明式是第三种：看得出来它不存在，且是有意的。
  if (rel.startsWith('源项目/')) { cDeclared++; continue; }
  if (rel.startsWith('过期文档/') || rel.startsWith('归档/')) { cUnmigrated++; continue; }
  if (rel.startsWith('判据/')) {
    const id = rel.slice(3).replace(/\/(?!.*\/).*$/, '').replace(/\.(cjs|mjs|sh|py)$/, '');
    cChecked++;
    if (!MANIFEST.judgments.some(j => j.id === id)) { cMissing++; cMissList.push(rel); }
    continue;
  }
  const cands = [
    path.resolve(BASE, rel),
    path.resolve(ROOT, rel),
    // 旧 02-CLI手册 16 篇已于 2026-10-27 整体移入 封装相关事项/过期/05-旧CLI手册/（原文一字未改）。
    // 旧路径原样保留会变成「指向不存在的目录」⇒ 候选集静默缩水，外部引用检查出现漏判。
    path.resolve(BASE, '封装相关事项/过期/05-旧CLI手册', rel),
    path.resolve(BASE, '00-权威认知/03-规格书', rel),
    path.resolve(BASE, '00-权威认知/07-Node手册', rel),
  ];
  cChecked++;
  const found = cands.some(p => fs.existsSync(p));
  if (!found) { cMissing++; cMissList.push(rel); }
}
ok(cMissing === 0,
  `C 外部引用可解析（checked=${cChecked} declared=${cDeclared} unmigrated=${cUnmigrated}）`,
  cMissing === 0 ? 'all resolved' : `missing ${cMissing}: ${cMissList.slice(0, 8).join(' | ')}`);

// ─────────────────────────────────────────────────────────────
// D · 内部章节引用存在性
// ─────────────────────────────────────────────────────────────
const headings = new Set();
for (const m of M.matchAll(/^#{1,4}\s+(\d+(?:\.\d+){0,2})\s/gm)) headings.add(m[1]);
// 附录 A / B
const aparx = new Set([...(M.matchAll(/^##\s+(附录\s*[A-Z])/gm))].map(x => x[1].replace(/\s+/g, '')));

// 排除外部文件章节号：`§X` 前 40 字符内出现 `.md` / 「策略」/「契约」等 = 指向别的文件
// 【第120轮】补「契约」——手册叙述「契约 31 §2.3/§4.0/§2.6」引用的是 31 号契约文件的章节，
//   不是本手册自身章节；原词表缺该词 ⇒ 误报 missing（R31：判据排除词表不完备）。
const isExternalRef = (idx) => {
  const back = M.slice(Math.max(0, idx - 40), idx);
  return /\.md|策略|规格书|施工台账|设计文档|同书|同上书|契约/.test(back);
};
const secRefs = new Set();
for (const m of M.matchAll(/§\s*(\d+(?:\.\d+){0,2})/g)) {
  if (isExternalRef(m.index)) continue;
  secRefs.add(m[1]);
}
for (const m of M.matchAll(/附录\s*([A-Z])/g)) secRefs.add(`附录${m[1]}`);

let dChecked = 0, dMissing = 0;
const dMissList = [];
for (const ref of secRefs) {
  dChecked++;
  if (ref.startsWith('附录')) {
    if (!aparx.has(ref)) { dMissing++; dMissList.push(ref); }
    continue;
  }
  // §X 可匹配 X 或 X.Y / §X.Y 可匹配 X.Y 或 X.Y.Z
  const hit = headings.has(ref) || [...headings].some(h => h.startsWith(ref + '.'));
  if (!hit) { dMissing++; dMissList.push(ref); }
}
ok(dMissing === 0,
  `D 内部章节引用可解析（checked=${dChecked}）`,
  dMissing === 0 ? 'all resolved' : `missing ${dMissing}: ${dMissList.slice(0, 12).join(' ')}`);

// ─────────────────────────────────────────────────────────────
// 输出
// ─────────────────────────────────────────────────────────────
const pass = results.filter(r => r.ok).length;
const fail = results.length - pass;

if (JSON_OUT) {
  console.log(JSON.stringify({ pass, fail, failures: results.filter(r => !r.ok).map(r => r.name + ' :: ' + r.detail) }, null, 1));
} else {
  for (const r of results) {
    if (!r.ok) console.log(`  x ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
  }
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail) console.log('（失败项见上方 x 行）');
}
process.exit(fail ? 1 : 0);
