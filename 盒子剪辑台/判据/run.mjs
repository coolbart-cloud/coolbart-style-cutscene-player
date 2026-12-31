#!/usr/bin/env node
/**
 * 判据/run.mjs — 判据层单一入口
 *
 * 用法：
 *   node 判据/run.mjs --offline            跑全部「纯 Node 可离线」判据
 *   node 判据/run.mjs --offline --kind K   只跑某类（K / V / T / DEP / LIB）
 *   node 判据/run.mjs --id P294-converge-magnet
 *   node 判据/run.mjs --offline --json     机器可读汇总（stdout）
 *   node 判据/run.mjs --list               列出清单，不执行
 *
 * 设计约束（第 3 轮迁移定）：
 *   · 不落盘。结果只走 stdout，不生成 .out / 结果 json —— 过程产物不进本目录。
 *   · 脚本自己退出码为 0 不代表绿（历史上有「打印 MISMATCH 但 exit 0」）。故同时看文本信号。
 *   · 需 5010 / 浏览器 / CDP 的判据默认跳过并标注，不伪装成通过。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const DIR = import.meta.dirname;
const M = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };

let list = M.judgments;
if (has('--kind')) list = list.filter(j => j.kind === val('--kind').toUpperCase());
if (has('--id')) list = list.filter(j => j.id === val('--id'));

// ★ 默认只跑「只读且离线」的判据。
//   变异脚本会改产品源码、重锚工具会改文档行号、生成器会覆盖基准 —— 这些都不能顺手跑。
// standalone:false = 需要命令行参数才能跑（如 P250 要 doc 路径）；不带参跑只会打印 usage，不是判据失败
const safe = (j) => j.sideEffect === 'none' && j.standalone !== false && j.requires.length === 1 && j.requires[0] === 'none';
if (has('--dirty')) list = list.filter(j => j.requires.length === 1 && j.requires[0] === 'none');
else if (!has('--all')) list = list.filter(safe);

if (has('--list')) {
  // ★ baseline 只是清单里的一列展示，不是判据能不能跑的前提。
  //   原写 `j.baseline.slice(...)`，29 条没登记 baseline 的判据直接把 --list 打成
  //   TypeError（第18轮实测），等于整张清单不可用。缺就显示「未登记」并计数，
  //   不补一个编出来的基准 —— 那是把缺口藏起来。
  let noBase = 0;
  for (const j of list) {
    const b = j.baseline || '（未登记）';
    if (!j.baseline) noBase++;
    console.log([j.kind.padEnd(4), j.id.padEnd(36), b.slice(0, 28).padEnd(30), j.requires.join(',')].join(' '));
  }
  console.log(`\n共 ${list.length} 条` + (noBase ? `，其中 ${noBase} 条未登记 baseline` : ''));
  process.exit(0);
}

const NODE = process.execPath;
const runOne = (j) => {
  const p = path.join(DIR, j.file);
  const cmd = j.file.endsWith('.sh') ? 'bash'
    : j.file.endsWith('.ps1') ? 'pwsh'
    : j.file.endsWith('.py') ? (process.env.PYTHON || 'python')
    : NODE;
  const args = j.file.endsWith('.ps1') ? ['-NoProfile', '-File', p] : [p];
  const t0 = Date.now();
  // ★ 一律在 盒子剪辑台/ 下跑：判据普遍用 process.cwd() 找 js/ 与 cut-player.html。
  //   在 判据/ 下跑会让 Q163/P274/P284/P285 全部「锚点漂移」，是假红。
  const r = spawnSync(cmd, args, { cwd: path.resolve(DIR, '..'), encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  const ms = Date.now() - t0;
  const tail = out.split(/\r?\n/).filter(Boolean).slice(-1)[0] || '';
  // ★ 只把「失败数为正」当红。历史误判：`结果：253 PASS / 0 FAIL` 曾被当成红。
  const tail6 = out.split(/\r?\n/).slice(-6).join('\n');
  const failNums = [...tail6.matchAll(/(?:失败|FAIL|漂移|MISMATCH|异常|missing)[^\d\n]{0,6}(\d+)/gi)].map(m => +m[1]);
  const redSignal = failNums.some(n => n > 0)
    || /Cannot find module|^usage:|^用法:|未就绪|Error:/.test(tail6);
  // ★ 取「最近一条含 N/M 的行」，且允许斜杠与数字之间有字。
  //   原写法 `tail.match(/(\d+)\s*\/\s*(\d+)/)` 有两个错，第18轮 P-note-counts 对账时才发现：
  //   ① 实际格式是「通过 25 / 失败 0」，斜杠后面紧跟的是「失败」，不是数字 ⇒ 永远不匹配；
  //   ② 有的判据最后一行是「全部通过」，汇总数在倒数第二行 ⇒ 只看 tail 也取不到。
  //   结果是 count 这一列长期全空，而空列不会报错，所以没人发现。
  const countLine = out.split(/\r?\n/).filter(Boolean).reverse()
    .find(l => /\d+\s*\/\s*[^\d\n]{0,8}\d+/.test(l)) || '';
  const num = countLine.match(/(\d+)\s*\/\s*[^\d\n]{0,8}(\d+)/);
  const state = r.status !== 0 ? 'RED' : redSignal ? 'SUSPECT' : 'OK';
  return { id: j.id, kind: j.kind, state, exit: r.status, ms, tail: tail.slice(0, 120), count: num ? `${num[1]}/${num[2]}` : '' };
};

const results = [];
for (const j of list) {
  if (!(j.requires.length === 1 && j.requires[0] === 'none')) {
    results.push({ id: j.id, kind: j.kind, state: 'SKIP', reason: j.sideEffect !== 'none' ? '副作用:' + j.sideEffect : '需 ' + j.requires.join('+') });
    continue;
  }
  process.stdout.write('.');
  results.push(runOne(j));
}
process.stdout.write('\n\n');

const icon = { OK: '✓', RED: '✗', SUSPECT: '⚠', SKIP: '·' };
for (const r of results) {
  if (r.state === 'OK' && !has('--verbose')) continue;
  console.log([icon[r.state], r.kind.padEnd(4), r.id.padEnd(36), (r.count || '').padEnd(9), r.state === 'SKIP' ? r.reason : r.tail].join(' '));
}
const c = (s) => results.filter(r => r.state === s).length;
console.log(`\n合计 ${results.length}：绿 ${c('OK')} / 红 ${c('RED')} / 可疑 ${c('SUSPECT')} / 跳过 ${c('SKIP')}`);
if (has('--json')) console.log(JSON.stringify(results, null, 1));
process.exit(c('RED') ? 1 : 0);
