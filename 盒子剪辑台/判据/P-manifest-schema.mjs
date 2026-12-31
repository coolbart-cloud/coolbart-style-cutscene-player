/**
 * P-manifest-schema.mjs — 判据清单自身的完整性
 * ============================================
 * 为什么需要它（第 8 轮）。
 *   本轮给 P-root-render 登记时只写了 id/file/baseline/note 四个字段，漏了 kind/requires/sideEffect。
 *   `run.mjs` 的默认筛选是：
 *       const safe = (j) => j.sideEffect === 'none' && j.standalone !== false
 *                        && j.requires.length === 1 && j.requires[0] === 'none';
 *   `undefined === 'none'` 先短路为 false ⇒ **根本不求值 `j.requires.length`** ⇒ 既不抛异常也不报错，
 *   条目被当成「不安全」直接过滤掉。结果：判据文件在、清单条目在、默认全量里**永远不跑**。
 *   顺着这条线查下去，发现 P-scene-whitelist 和 P-story-vocab-check 也是这样被挂起的
 *   （它们比本轮早得多），而 P-scene-whitelist 一实跑就是红的（17 个动作不在任何场景白名单）。
 *
 *   ⇒ 这不是「某条判据写错了」，是**判据层的记账没人守**。缺字段的代价不是报错，是静默少一条。
 *     一条从不执行的判据，比没有这条判据更糟：它让「全绿」变成假绿。
 *
 * 守什么。
 *   S1 每条都有 file 且文件真的存在（防改名/删文件后条目变空壳）
 *   S2 id 不重复（重复时 --id 只命中第一条，后面的永不执行）
 *   S3 必需字段齐全且取值合法（kind / requires / sideEffect）——**本判据的起因**
 *   S4 磁盘上的判据文件全部登记（白名单只放 run.mjs / check.mjs 两个运行器）
 *   S5 正控：把合法条目逐字段破坏，校验函数必须报错（防本判据自己写成恒真）
 *
 * 不守什么（写清楚，避免下一轮误以为它管得更多）：
 *   不守 baseline 数值是否正确（那是各判据自己的事）。
 *   不守判据内部断言是否充分（那是变异证明的事）。
 *
 * 用法：node 判据/P-manifest-schema.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const M = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

// 合法取值域：**取自清单实测分布**，不是设计出来的清单。
//   实测 194 条：none 151 / mutates-source 23 / rewrites-docs 6 / writes-baseline 6 /
//   writes-tmpdir 3 / driver 2 / spawns-server 2 / writes-index 1。
//   为什么用穷举而不是「非空字符串就行」：`sideEffect` 是 run.mjs 判断「能不能默认跑」的唯一依据，
//   拼错一个字母（如 'mutated-source'）就等于把它排除出默认全量且不报错——正是本判据要防的那类静默。
//   新增第 9 种取值时本判据会红：那不是误报，是要求登记者显式决定它该不该进默认全量。
const SIDE_EFFECTS = new Set([
  'none', 'mutates-source', 'rewrites-docs', 'writes-baseline',
  'writes-index', 'writes-tmpdir', 'spawns-server', 'driver',
]);
const RUNNER_FILES = new Set(['run.mjs', 'check.mjs']);   // 运行器本身不是判据，不登记

/** 校验一条清单条目，返回错误列表（空数组 = 合格）。 */
function validateEntry(j) {
  const errs = [];
  if (!j || typeof j !== 'object') return ['条目不是对象'];
  if (!j.id || typeof j.id !== 'string') errs.push('缺 id');
  if (!j.file || typeof j.file !== 'string') errs.push('缺 file');
  else if (!fs.existsSync(path.join(DIR, j.file))) errs.push(`file 不存在: ${j.file}`);
  if (!j.kind || typeof j.kind !== 'string') errs.push('缺 kind');
  if (!Array.isArray(j.requires) || j.requires.length === 0) errs.push('requires 必须是非空数组');
  if (!SIDE_EFFECTS.has(j.sideEffect)) errs.push(`sideEffect 取值非法: ${JSON.stringify(j.sideEffect)}`);
  return errs;
}

// ═══════════ S3 必需字段（先跑，它是本轮的直接起因）═══════════
group('S3 必需字段齐全（缺字段 = 被 run.mjs 静默跳过，不报错）');
const fieldErrs = [];
for (const j of M.judgments) {
  const e = validateEntry(j);
  if (e.length) fieldErrs.push(`${j.id || '(无id)'}: ${e.join(' / ')}`);
}
ok(fieldErrs.length === 0,
  `全部 ${M.judgments.length} 条字段齐全、取值合法`,
  fieldErrs.slice(0, 6).join('；') + (fieldErrs.length > 6 ? `（共${fieldErrs.length}条）` : ''));

// 明确把「会被静默跳过」的判定写出来，而不是只说「缺字段」
const silentlySkipped = M.judgments.filter(j =>
  !(j.sideEffect === 'none' && j.standalone !== false && Array.isArray(j.requires)
    && j.requires.length === 1 && j.requires[0] === 'none')
  && !Array.isArray(j.requires));
ok(silentlySkipped.length === 0,
  '没有「字段不全导致 run.mjs 连判据都不跑」的条目',
  silentlySkipped.map(j => j.id).join(','));

// ═══════════ S1 / S2 ═══════════
group('S1 / S2 文件存在与 id 唯一');
const missingFile = M.judgments.filter(j => j.file && !fs.existsSync(path.join(DIR, j.file)));
ok(missingFile.length === 0, '每条登记的 file 都在磁盘上', missingFile.map(j => j.file).join(','));

const seen = new Map();
const dup = [];
for (const j of M.judgments) {
  if (!j.id) continue;
  if (seen.has(j.id)) dup.push(`${j.id}(${seen.get(j.id)}/${j.file})`);
  else seen.set(j.id, j.file);
}
ok(dup.length === 0, 'id 无重复（重复时 --id 只命中第一条，其余永不执行）', dup.join(','));

// ═══════════ S4 磁盘文件全部登记 ═══════════
group('S4 磁盘判据文件全部登记（防「写好了但没人跑」）');
const disk = fs.readdirSync(DIR).filter(f => /\.(mjs|cjs)$/.test(f) && !RUNNER_FILES.has(f));
const registered = new Set(M.judgments.map(j => j.file));
const orphan = disk.filter(f => !registered.has(f));
ok(orphan.length === 0,
  `判据目录 ${disk.length} 个可执行文件全部在清单里`,
  orphan.join(','));

// 反向：清单里是否有条目指向根本不存在的 kind 分组（拼错 = --kind 过滤漏掉）
const kinds = new Set(M.judgments.map(j => j.kind).filter(Boolean));
ok(kinds.size >= 3 && ![...kinds].some(k => k !== k.toUpperCase()),
  `kind 分组标签合法（当前 ${[...kinds].sort().join('/')}）`, [...kinds].join(','));

// ═══════════ S5 正控：校验函数必须真的能红 ═══════════
group('S5 正控（防本判据写成恒真）');
const good = { id: 'X', file: 'run.mjs', kind: 'K', requires: ['none'], sideEffect: 'none' };
ok(validateEntry(good).length === 0, 'S5a 合法条目 → 零错误（否则下面的破坏样本没有对照）');
ok(validateEntry({ ...good, sideEffect: undefined }).length > 0, 'S5b 去掉 sideEffect → 报错（本轮的缺陷形态）');
ok(validateEntry({ ...good, requires: undefined }).length > 0, 'S5c 去掉 requires → 报错');
ok(validateEntry({ ...good, kind: undefined }).length > 0, 'S5d 去掉 kind → 报错');
ok(validateEntry({ ...good, file: '不存在.mjs' }).length > 0, 'S5e file 不存在 → 报错');
ok(validateEntry({ ...good, sideEffect: 'whatever' }).length > 0, 'S5f sideEffect 拼错 → 报错（拼错等价于没写）');

for (const l of lines) console.log(l);
console.log('');
console.log(`P-manifest-schema：${pass} / ${pass + fail}${fail === 0 ? '　全绿' : `　${fail} 红`}`);
process.exit(fail === 0 ? 0 : 1);
