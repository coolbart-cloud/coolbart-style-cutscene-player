#!/usr/bin/env node
/**
 * P-note-counts.mjs — manifest 的 note 里写的断言数，必须等于实跑总数。
 *
 * 为什么需要这一条（第18轮，D10）：
 *   note 里那些「48 断言」「62 断言」是**手填的缓存**。第17轮就漂了两次：
 *   `P-cli-patch` 原记 41（实为 48）、`P-cli-serve` 删掉 J6 之后仍写 25（实为 24）。
 *   缓存漂移的危害不是数字本身，而是**读的人会据此判断覆盖度**。
 *
 * 做法：不自己解析判据输出，而是调 `run.mjs --id <id> --json`，用它的 `count` 字段。
 *   ★ 为什么不自己写正则：run.mjs 已经有一份「怎么从输出里取 N/M」的解析，再写一份
 *     就是第二套实现，两边早晚会不一致 —— 这正是本项目反复出现的分叉形态。
 *   代价是每条判据多起一个 node 进程，慢，但换来的是「只有一处解析」。
 *
 * 判定范围：note 里出现「N 断言」的条目，取**第一个**匹配当总数。
 *   这个取法不是猜的：全库 16 条都在开头写总数（「第17轮重写、第18轮按实测重算，26 断言」），
 *   后面出现的数字一律用「（6 条，守 W1-3）」这种「条」而不是「断言」。
 *   万一将来有人在总数之前先写一个小计（「新增 4 断言，共 30 断言」），本判据会红，
 *   那时应当把 note 改回「总数在前」，而不是放宽匹配 —— 放宽就等于放弃对账。
 *
 * 覆盖边界（说清楚，不含糊）：
 *   · 只查 note 里**声明了**断言数的条目。没声明的（116 条）不查 —— 没有声明就没有漂移。
 *   · 只查能离线独跑的条目。若这 16 条将来出现需要 5010/浏览器的，本判据会因取不到
 *     count 而红，届时要么把它移出声明、要么补环境，不许静默跳过。
 *
 * requires: none
 * sideEffect: writes-tmpdir（被调的子判据里有一个 P-cli-write-io 会写系统临时目录）
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const M = JSON.parse(readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

console.log('\n── A 声明集非空（否则本判据是空转）─────────────────');
// 选取口径：note 里写了断言数 **且** requires 恰好是 ['none'] 的条目。
//   ★ 第22轮修正：原来「requires 全是 none」是一条**断言**，现在它是**选取条件**。
//   为什么必须改：P-text-entry-dom 需要 5010 + Edge，它写了「41 断言」但离线跑不起来。
//   旧写法会让本判据红在「取不到实跑总数」上——那不是数字漂移，是选取口径把两件事混成一件。
//   改法不是放宽：原来那条断言在选取后变成恒真，于是换成下面一条能真红的新断言（在线条目必须自标环境）。
const offline = (j) => Array.isArray(j.requires) && j.requires.length === 1 && j.requires[0] === 'none';
const declared = M.judgments
  .filter((j) => j.id !== 'P-note-counts') // 见下「自指」说明
  .filter(offline)
  .map((j) => {
    const mm = (j.note || '').match(/(\d+)\s*断言/);
    return mm ? { id: j.id, stated: +mm[1], requires: j.requires, file: j.file } : null;
  })
  .filter(Boolean);

// ★ 自指必须显式排除，不能只靠「note 里别写数字」这个约定。
//   本判据会 spawn `run.mjs --id <id>`，如果把自己也放进声明集，就会
//   P-note-counts → run.mjs → P-note-counts → … 无限递归。
//   靠约定（note 不写数字）挡不住：下一个人补一句「18 断言」就炸。
ok(!M.judgments.some((j) => j.id === 'P-note-counts' && /(\d+)\s*断言/.test(j.note || '')),
  'P-note-counts 自己的 note 不含「N 断言」（外层另有代码级排除，此处只作提示）');

ok(declared.length > 0, `存在声明了断言数的条目（${declared.length} 条）`,
  '一条都没有说明匹配规则失效，本判据会永远全绿');
// 在线条目（requires 非 none）也写了断言数的，本判据**不跑**它们。
//   但必须点名，并且要求它自己在 note 里标注环境 —— 否则就是「混进离线账的在线条目」，
//   读账的人会以为这个数字每轮都被机器核过。
//   这一条能真红：给某条在线判据的 note 写上「42 断言」而不写「需 5010 / 需浏览器 / 在线」，它就红。
const onlineDeclared = M.judgments
  .filter((j) => j.id !== 'P-note-counts')
  .filter((j) => !offline(j))
  .filter((j) => /(\d+)\s*断言/.test(j.note || ''));
const unmarked = onlineDeclared.filter((j) => !/需\s*(5010|浏览器|python|server)|在线|需 Edge/i.test(j.note || ''));
ok(unmarked.length === 0,
  `在线条目写了断言数的共 ${onlineDeclared.length} 条，全部在 note 里自标了环境（本判据不跑它们）`,
  `未标注环境：${unmarked.map((j) => j.id).join(', ')} —— 这类条目会在离线账里冒充每轮被核过的数字`);

console.log('\n── B 逐条对账 ───────────────────────────────────────');
for (const d of declared) {
  // 复用 run.mjs 的解析：--id 只跑这一条，--json 把结果作为最后一行打印。
  // ★ 必须带 --all：run.mjs 默认只跑「无副作用」的安全集，带 writes-tmpdir 的条目
  //   会被静默过滤掉，结果 count 为空 —— 第一版就踩了这个，表现为「取不到实跑总数」。
  const r = spawnSync(process.execPath, [path.join(DIR, 'run.mjs'), '--all', '--id', d.id, '--json'], {
    cwd: ROOT, encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024,
  });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).filter(Boolean);
  let rows = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('[')) {
      try { rows = JSON.parse(lines.slice(i).join('\n')); } catch { /* 继续往前找 */ }
      if (rows) break;
    }
  }
  const row = Array.isArray(rows) ? rows.find((x) => x.id === d.id) : null;
  const got = row && row.count ? Number(String(row.count).split('/')[0]) : NaN;

  if (Number.isNaN(got)) {
    // 取不到总数就是红，不许当作「无法判断」放过。
    ok(false, `${d.id}：note 写 ${d.stated} 断言，但取不到实跑总数`,
      `run.mjs 输出 ${JSON.stringify(row)}`);
    continue;
  }
  ok(got === d.stated, `${d.id}：note 写 ${d.stated}，实跑 ${got}`,
    got === d.stated ? '' : `note 需改为 ${got}`);
}

console.log('\n── C 汇总 ───────────────────────────────────────────');
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
  console.log('\n改法只有两种：把 note 的数字改成实测值；或删掉数字改指「见文件末尾汇总」。');
  console.log('不许放宽本判据的匹配规则来让它变绿。');
}
process.exit(fail > 0 ? 1 : 0);
