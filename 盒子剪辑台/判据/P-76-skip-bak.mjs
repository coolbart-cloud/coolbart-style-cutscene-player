#!/usr/bin/env node
/**
 * P-76-skip-bak.mjs — 升版工具必须跳过备份快照判据（第76轮·D4）
 * ============================================================
 * 病灶（第76轮盘点第五节实测）：
 *   升版工具 `工具/升版.mjs` 只有**目录**黑名单（`备份/`、`vendor/`…），没有**单文件**规则。
 *   散放在 `js/**` 下的 `xxx.备份-第N轮前.js` 一直在扫描集合内 —— 实测 60 个备份文件、
 *   227 处 `?v=` 引用被历次升版反复改写。结果是备份不再是「当时是哪个版本」的凭据，
 *   但仍能被当作回滚源：一半真一半假，比全假更危险。
 *
 * 修法：`walk()` 的文件分支加 `!e.name.includes('.备份')`。
 *
 * ⚠ 口径坑（本判据初版踩过）：
 *   `--check` 输出的「扫描 N 文件」统计的是**含本地模块引用**的文件（`stats.files++`
 *   在 `if (!refs.length) continue` 之后），不是 collectFiles 的收集总数。实测 360 vs 692。
 *   拿它当集合规模去比必红。故工具新增 `--list-files` 干跑参数输出真实集合。
 *
 * 本判据守四组：
 *   A组 集合级一致：工具收集集合 == 判据独立遍历集合（逐条，双向对称差 0），且其中 0 个备份。
 *   B组 测试对象非空：仓库内确有符合扩展名的备份文件，否则 A 组恒真无意义。
 *   C组 负向控制：含备份的集合必须**大于**不含备份的集合 —— 证明排除真的发生。
 *   D组 形状：`walk()` 内确实含 `.备份` 排除条件（先断言定位成功再断言内容，
 *       避免 indexOf=-1 时 slice 吞掉整个文件导致恒真）。
 *
 * sideEffect: none（`--list-files` / `--check` 都是干跑，不写任何文件）
 * requires: none（纯 Node 离线）
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, extname, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');                       // 盒子剪辑台/
const TOOL = join(ROOT, '工具', '升版.mjs');

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

/* ── 独立遍历：刻意与升版工具分开实现，避免「自己验自己」 ───────────────
   两者口径必须相同（同起点、同扩展名集、同目录黑名单），但代码各写一遍。
   若口径不同，A 组会红 —— 那时要判断是工具错还是判据错，这正是判据的价值。 */
const SKIP_DIRS = new Set(['备份', 'backup', '_backup', 'vendor', 'legacy-entries', 'node_modules', '.git', '截图库', 'artifacts', '_artifacts', 'docs', 'models', 'dwpose_models', '归档', '过期文档', '交接序列', '过期']);
const SCAN_EXT = new Set(['.html', '.htm', '.js', '.mjs', '.cjs']);

function collect(withBackup) {
  const out = new Set();
  (function walk(dir) {
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('_trace-')) continue;
        walk(p);
      } else if (SCAN_EXT.has(extname(e.name).toLowerCase())) {
        if (e.name.includes('.备份') && !withBackup) continue;
        out.add(relative(ROOT, p).split(sep).join('/'));
      }
    }
  })(ROOT);
  return out;
}

const mine = collect(false);
const mineWithBak = collect(true);
const bakOnly = [...mineWithBak].filter((x) => x.includes('.备份'));

/* ── 取工具集合：spawn 时只传最小 env ─────────────────────────────────
   本机环境变量过大，直接继承会让 exec 报 `environment is too large`（实测 xargs /
   find -exec 都已因此失败）。只传 PATH/SystemRoot 即可绕开，不影响工具行为。 */
const MIN_ENV = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
function run(args) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: ROOT, env: MIN_ENV, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

const list = run(['--list-files']);
const theirs = new Set(list.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));

assert('A0 `--list-files` 退出码 0 且输出非空',
  list.status === 0 && theirs.size > 0,
  `status=${list.status} 行数=${theirs.size}`);

const onlyMine = [...mine].filter((x) => !theirs.has(x));
const onlyTheirs = [...theirs].filter((x) => !mine.has(x));
assert('A1 集合逐条一致（工具 vs 独立遍历，双向对称差为 0）',
  onlyMine.length === 0 && onlyTheirs.length === 0,
  `工具 ${theirs.size} / 判据 ${mine.size}｜判据多 ${onlyMine.length}、工具多 ${onlyTheirs.length}`
  + (onlyTheirs.length ? `｜工具多出：${onlyTheirs.slice(0, 3).join(', ')}` : ''));

assert('A2 工具收集集合内不得出现任何 `.备份` 文件',
  [...theirs].every((x) => !x.includes('.备份')),
  `命中 ${[...theirs].filter((x) => x.includes('.备份')).length} 个`);

assert('A2b 工具收集集合内不得出现历史 `_backup/` 快照目录',
  [...theirs].every((x) => !x.startsWith('_backup/')),
  `命中 ${[...theirs].filter((x) => x.startsWith('_backup/')).length} 个`);

assert('A3 `--check` 仍报版本戳一致（改动未破坏一致性）',
  run(['--check']).status === 0,
  run(['--check']).out.trim().split('\n').pop());

assert('B1 仓库内确有备份文件落在可扫扩展名内（测试对象非空）',
  bakOnly.length > 0,
  `备份 ${bakOnly.length} 个`);

assert('C1 负向控制：含备份集合必须大于不含备份集合',
  mineWithBak.size > mine.size && bakOnly.length > 0,
  `含备份 ${mineWithBak.size} > 不含 ${mine.size}（差 ${bakOnly.length}）`);

assert('C2 负向控制：工具集合不得等于「含备份」集合',
  theirs.size !== mineWithBak.size,
  `工具 ${theirs.size} 应 ≠ ${mineWithBak.size}`);

/* ── D组：形状。先断言定位成功，再断言内容 ───────────────────────────── */
const src = (() => { try { return readFileSync(TOOL, 'utf8'); } catch { return ''; } })();
const at = src.indexOf('function walk(');
assert('D1 定位到 walk() 函数（indexOf 必须 >= 0）',
  at >= 0,
  at < 0 ? '未找到 `function walk(` —— 工具被改写，本判据口径需重核' : `@${at}`);

const hasRule = at >= 0 && src.slice(at, at + 2000).includes("includes('.备份')");
assert('D2 walk() 内含 `.备份` 单文件排除条件',
  hasRule,
  at < 0 ? '前置 D1 未定位，跳过即为假绿' : (hasRule ? "命中 `includes('.备份')`" : '缺失 —— 目录黑名单盖不住散放单文件'));

let pass = 0, fail = 0;
for (const x of results) {
  console.log((x.ok ? '✓' : '✗') + ' ' + x.name + (x.detail ? '  [' + x.detail + ']' : ''));
  x.ok ? pass++ : fail++;
}
console.log(`\nP-76-skip-bak: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
