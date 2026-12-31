#!/usr/bin/env node
/**
 * P265-mutate.mjs — P265-manual-completeness 的变异自检
 *
 * 目的：证明「改判据口径」没有把判别力一起改掉。
 * 做法：逐条把手册改坏 → 跑 P265 → 断言必须红 → 还原 → md5 逐字节一致。
 *
 * 四个变异对应 P265 的四类检查：
 *   M1 基准快照行数写错   -> A 类必红
 *   M2 §7.1 判据数字写错  -> B 类必红
 *   M3 外部引用路径改坏   -> C 类必红
 *   M4 内部章节号改坏     -> D 类必红
 *
 * 纪律：每条变异后必须还原，且 md5 与改前逐字节一致。任一变异「不死」即整体非零退出。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = path.resolve(ROOT, '..');
const MANUAL = path.resolve(BASE, '多镜头汇流图-权威手册.md');
const PROBE = path.resolve(ROOT, '判据/P265-manual-completeness.mjs');
const NODE = process.execPath;

const md5 = (fp) => crypto.createHash('md5').update(fs.readFileSync(fp)).digest('hex');

function runProbe() {
  try {
    const out = execFileSync(NODE, [PROBE, '--json'], { encoding: 'utf8', timeout: 180000 });
    return JSON.parse(out.slice(out.indexOf('{')));
  } catch (e) {
    const s = (e.stdout || '') + (e.stderr || '');
    const i = s.indexOf('{');
    if (i >= 0) { try { return JSON.parse(s.slice(i)); } catch { /* fallthrough */ } }
    return { pass: null, fail: null, failures: ['probe crashed: ' + s.slice(0, 200)] };
  }
}

const orig = md5(MANUAL);
const origText = fs.readFileSync(MANUAL, 'utf8');
const baseline = runProbe();
console.log(`baseline: pass=${baseline.pass} fail=${baseline.fail}`);

const MUTANTS = [
  {
    id: 'M1',
    desc: '基准快照·cut-player.html 行数改成 99999 => A 类必红',
    find: /(\*\*基准快照（[^）]*）\*\*：[^\n]*?`cut-player\.html` )(\d{3,6})/,
    repl: (m) => m[1] + '99999',
  },
  {
    id: 'M2',
    desc: '§7.1 · P247-integrity 判据数字改成 999/0 => B 类必红',
    find: /(`\判据\/P247-integrity\.cjs`\s*\|\s*\*\*\s*)(\d+)(\s*\/\s*)(\d+)(\s*\*\*)/,
    repl: (m) => m[1] + '999' + m[3] + '0' + m[5],
  },
  {
    id: 'M3',
    desc: '外部引用 · js/cut-player.js 改成 js/NOT-EXIST.js => C 类必红',
    find: /(`)js\/cut-player\.js(`)/,
    repl: (m) => m[1] + 'js/NOT-EXIST.js' + m[2],
  },
  {
    id: 'M4',
    desc: '内部章节号 · 新增一个不存在的 §99.9 => D 类必红',
    find: /(## 8 变更记录)/,
    repl: (m) => m[1] + '\n\n（变异自检：本条引用不存在的 §99.9）',
  },
];

let killed = 0;
const rows = [];
try {
  for (const mu of MUTANTS) {
    const hit = origText.match(mu.find);
    if (!hit) {
      rows.push({ id: mu.id, killed: false, note: 'NOT-APPLIED（模式未命中，变异无效）' });
      continue;
    }
    const mutated = origText.replace(mu.find, (...args) => mu.repl(args));
    if (mutated === origText) {
      rows.push({ id: mu.id, killed: false, note: 'NO-CHANGE（替换后无变化，变异无效）' });
      continue;
    }
    fs.writeFileSync(MANUAL, mutated, 'utf8');
    const r = runProbe();
    const isKilled = (r.fail || 0) > 0;
    if (isKilled) killed++;
    rows.push({
      id: mu.id, killed: isKilled,
      pass: r.pass, fail: r.fail,
      first: (r.failures || [''])[0].slice(0, 110),
      note: mu.desc,
    });
    fs.writeFileSync(MANUAL, origText, 'utf8');   // 立即还原
  }
} finally {
  fs.writeFileSync(MANUAL, origText, 'utf8');
}

const restored = md5(MANUAL) === orig;
const after = runProbe();

for (const r of rows) {
  console.log(`${r.killed ? 'KILLED ' : 'SURVIVED'} ${r.id}  pass=${r.pass} fail=${r.fail}  ${r.first || r.note}`);
}
console.log(`\n${killed}/${MUTANTS.length} killed | restored_md5=${restored ? 'IDENTICAL' : 'DIFF!'} | after: ${after.pass}/${after.fail}`);
process.exit(killed === MUTANTS.length && restored && (after.fail || 0) === 0 ? 0 : 1);
