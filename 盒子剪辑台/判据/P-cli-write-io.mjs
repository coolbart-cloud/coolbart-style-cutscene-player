#!/usr/bin/env node
/**
 * P-cli-write-io.mjs — CLI 写盘的真实文件系统行为。
 *
 * 为什么需要这一条（第17轮）：
 *   到第16轮为止，`doc serve` / `doc set` / `doc patch` 的写盘全部只被
 *   **注入式内存文件系统**覆盖（`P-cli-serve` 注入 readFile/atomicWrite，
 *   `P-cli-patch` 是纯函数不做 I/O）。
 *   内存注入能证明「状态机在该分支上做了什么」，不能证明「真文件系统上发生了什么」。
 *   两者不是同一件事：临时文件清不清理、写盘被调用几次、写失败时原文件是否还在，
 *   都只在真实文件系统上才有答案。
 *
 * 本判据覆盖的验收标准：
 *   · W1-3 `doc.save` 失败时目标文件字节不变（10 §9 第 3 条）
 *   · W1-3 的另一半：写**临时文件本身**失败时也不得留残渣（G 组）
 *   · W2-1 一次提交多处修改，文件只写一次（11 §10 第 1 条）
 *   · W2-7 `--dry-run` 不修改文件（11 §10 第 7 条）
 *   · R-36 CLI 直写路径的失败语义（convert -o / doc set -o 两个写盘点，H 组）
 *
 * 分组与条数（52 条，全部为实测计数，不是估算）：
 *   A  前置                     2    CLI 存在、夹具逐字节
 *   B  save 失败：目标只读       6    SAVE_FAILED、可读错误、字节不变、仍是原文、无残留
 *   B' 目标路径是目录            4    同类失败的另一种触发方式
 *   C  save 成功对照 + 原子写形状 7   一次 save 只调 writeFileSync 一次且落在临时文件上
 *   D  patch/set/unset 写盘失败  10   退出码 1、无 Node 堆栈、字节不变、明确告知未修改
 *   E  一次提交 4 项全部落盘      6   writeFileSync 恰好 1 次、唯一写盘目标是被编辑文件
 *   F  --dry-run 不写盘           7   退出码 0、仍跑完三阶段、字节与 mtime 不变、零调用
 *   G  写**临时文件**失败         6   区别于 B 组的 rename 失败：写一半 ENOSPC 也要清理
 *   H  其余写盘点                 4   convert 的 -o 与 doc set 的 -o，两处都不得打堆栈
 *
 * G 组为什么不与 B 组合并：B 组锁**目标文件**，走的是「临时文件写成功、rename 失败」
 *   这条路（Windows 上目录不可写并不阻止改已有文件，只能锁文件本身）；
 *   G 组是在**写临时文件的过程中**注入 ENOSPC，走的是 catch 的第一段。
 *   两段清理范围不同：B 组只覆盖 rename 之后的清理，G 组覆盖「tmp 一被创建就归 catch 管」。
 *   曾经的写法把 `writeFileSync(tmp, t)` 放在 try 之外，G 组会留下含改后内容的半成品。
 *
 * 与 `P-cli-serve` 的分工：
 *   · 那条守**状态机**：注入内存文件系统，断言返回值、内存文本、计数、会话存活。
 *   · 本条守**接线与真实 I/O**：spawn 真 CLI 子进程，写系统临时目录，按字节判。
 *
 * 判别手段只有三种，都不依赖行号：
 *   ① 内容：sha256 与逐字节比较
 *   ② 目录：readdir 后**比整个条目集合**（不是只筛 `.tmp-` 前缀 ——
 *      那样一改临时文件命名就静默变绿，等于断言跟着实现漂）
 *   ③ 调用次数：`--import` 预加载把 `node:fs.writeFileSync` 包一层计数后仍**原样调用**
 *      （`syncBuiltinESMExports` 让 ESM 具名导入也指向包装函数）。
 *      计数不是替身：写盘真的发生了，只是被观测。
 *
 * requires: none（纯 Node 离线；spawn 用 `process.execPath`，不需要 5010、浏览器、Python）
 * sideEffect: writes-tmpdir（只在 `os.tmpdir()` 下新建目录，跑完删除；不写仓库）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');
const CLI = path.join(ROOT, 'cli.mjs');

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

// ── 夹具与工具 ────────────────────────────────────────────
const FIXTURE = '[场景]\ntype=plains\nfog=0.3\n\n[镜头]\n0: cut shot=wide subject=center az=45 dist=8\n';

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
/**
 * 目录条目集合（排序）。
 * ★ 第17轮复核后从「查 .tmp- 前缀」改成「比完整集合」。
 *   查前缀的做法有个假绿：若实现把临时文件改名成 `.swp-` 或 `~tmp`，
 *   `.tmp-` 查不到就不报残留。比集合则任何多余文件都会被发现。
 */
const entries = (dir) => fs.readdirSync(dir).sort();

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-write-io-'));

/** 每个用例独立的子目录，互不污染 */
function mkCase(name) {
  const d = path.join(WORK, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function writeFixture(dir, name = 'a.macro') {
  const p = path.join(dir, name);
  fs.writeFileSync(p, FIXTURE, 'utf8');
  return p;
}

/** 只读化。Windows 上 chmod 0o444 会让 writeFileSync 与 rename 覆盖都报 EPERM（实测）。 */
function lock(p) { fs.chmodSync(p, 0o444); }
function unlock(p) { try { fs.chmodSync(p, 0o666); } catch { /* 已删除时忽略 */ } }

/**
 * 计数预加载脚本。写在临时目录，不落仓库。
 * 关键：包装后仍调用原函数。观测不改变被测行为。
 */
const PRELOAD = path.join(WORK, 'count-write.mjs');
fs.writeFileSync(PRELOAD, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const calls = [];
const orig = fs.writeFileSync;
fs.writeFileSync = function (p, ...rest) { calls.push(String(p)); return orig.call(this, p, ...rest); };
syncBuiltinESMExports();
process.on('exit', () => {
  try { fs.appendFileSync(process.env.COUNT_OUT, JSON.stringify(calls) + '\\n'); } catch {}
});
`, 'utf8');

// ★ Windows 上 `--import` 只接受 URL，裸 `C:\...` 会被当成 scheme `c:` 而报
//   ERR_UNSUPPORTED_ESM_URL_SCHEME（实测）。必须转成 file:// URL。
const PRELOAD_URL = pathToFileURL(PRELOAD).href;

/**
 * 故障预加载：让「写临时文件」只写一半就以 ENOSPC 失败。
 *
 * 为什么要单独一个：B 组的失败点在 renameSync（只读目标时 tmp 写成功、重命名失败）。
 * 「写 tmp 本身就失败」是另一条路径，R-35 的第一版修法漏了它。
 * 这里用 openSync/writeSync 写一半，不能改用 appendFileSync ——
 * 后者内部会再调 writeFileSync，被包装后无限递归（实测 Maximum call stack size exceeded）。
 */
const FAULT = path.join(WORK, 'enospc-write.mjs');
fs.writeFileSync(FAULT, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const orig = fs.writeFileSync;
fs.writeFileSync = function (p, data, ...rest) {
  if (String(p).includes('.tmp-')) {
    const fd = fs.openSync(p, 'w');
    fs.writeSync(fd, String(data).slice(0, 5));
    fs.closeSync(fd);
    const e = new Error('ENOSPC: no space left on device, write');
    e.code = 'ENOSPC';
    throw e;
  }
  return orig.call(this, p, data, ...rest);
};
syncBuiltinESMExports();
`, 'utf8');
const FAULT_URL = pathToFileURL(FAULT).href;

/** 跑一次 CLI。count=true 时挂计数预加载，返回 { status, stdout, stderr, writes }。 */
function runCli(args, opts = {}) {
  const env = { ...process.env };
  let countFile = null;
  const nodeArgs = [];
  if (opts.count) {
    countFile = path.join(WORK, 'count-' + Math.random().toString(36).slice(2) + '.txt');
    env.COUNT_OUT = countFile;
    nodeArgs.push('--import', PRELOAD_URL);
  }
  if (opts.fault) nodeArgs.push('--import', FAULT_URL);
  const r = spawnSync(process.execPath, [...nodeArgs, CLI, ...args], {
    cwd: ROOT, encoding: 'utf8', env, windowsHide: true,
  });
  let writes = null;
  if (countFile && fs.existsSync(countFile)) {
    const raw = fs.readFileSync(countFile, 'utf8').trim();
    writes = raw ? JSON.parse(raw.split('\n').pop()) : [];
  }
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', writes };
}

/** 跑 `doc serve`，把请求行灌进 stdin。返回解析后的响应数组。 */
function runServe(requests, opts = {}) {
  const lines = requests.map((q) => JSON.stringify(q)).join('\n') + '\n';
  const env = { ...process.env };
  const nodeArgs = [];
  let countFile = null;
  if (opts.count) {
    countFile = path.join(WORK, 'count-serve-' + Math.random().toString(36).slice(2) + '.txt');
    env.COUNT_OUT = countFile;
    nodeArgs.push('--import', PRELOAD_URL);
  }
  const r = spawnSync(process.execPath, [...nodeArgs, CLI, 'doc', 'serve'], {
    cwd: ROOT, encoding: 'utf8', input: lines, env, windowsHide: true,
  });
  const responses = (r.stdout || '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let writes = null;
  if (countFile && fs.existsSync(countFile)) {
    const raw = fs.readFileSync(countFile, 'utf8').trim();
    writes = raw ? JSON.parse(raw.split('\n').pop()) : [];
  }
  return { status: r.status, responses, stderr: r.stderr || '', writes };
}

// ════════════════════════════════════════════════════════════
console.log('\n── A 前置 ─────────────────────────────────────────');
{
  // 【自检】这条不读产品行为（空文件也过），它的作用是：cli.mjs 不存在时
  // A2 之后的 spawn 会全部失败，错误会表现成一片 TypeError 而不是一条清晰的红。
  ok(fs.existsSync(CLI), 'A1【自检】cli.mjs 存在');
  const ping = runServe([{ id: 1, method: 'ping' }]);
  ok(ping.status === 0 && ping.responses[0] && ping.responses[0].ok === true,
    'A2 doc serve 的 stdin/stdout 通路可用（ping 成功）',
    JSON.stringify(ping.responses) + ' / stderr=' + JSON.stringify(ping.stderr));
  // ★ 第17轮复核后删掉原 A3（`readFileSync(p) === FIXTURE`）。
  //   writeFixture 刚写完就读，测的是 Node 的 fs 往返，产品代码未参与，恒真。
  //   夹具内容是否真的落地，由 B4/B5（save 失败后字节与内容不变）间接守。
}

// ════════════════════════════════════════════════════════════
console.log('\n── B save 失败：目标只读（W1-3）─────────────────────');
{
  const d = mkCase('b');
  const p = writeFixture(d);
  lock(p);
  const before = sha(p);
  const r = runServe([
    { id: 1, method: 'doc.open', params: { path: p } },
    { id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } },
    { id: 3, method: 'doc.save' },
  ]);
  const open = r.responses[0], set = r.responses[1], save = r.responses[2];
  ok(open.ok === true && set.ok === true && set.result.changed === true,
    'B1 前置：open 与 set 均成功（确保 save 走的是真有内存修改的路径）',
    JSON.stringify([open, set]));
  ok(save.ok === false && save.error && save.error.code === 'SAVE_FAILED',
    'B2 只读目标上 save 返回 SAVE_FAILED', JSON.stringify(save));
  ok(/写入失败/.test(save.error.message), 'B3 错误消息含「写入失败」，不是空串', save.error.message);
  ok(sha(p) === before, 'B4 目标文件字节不变', `${before.slice(0, 12)} → ${sha(p).slice(0, 12)}`);
  ok(fs.readFileSync(p, 'utf8') === FIXTURE, 'B5 目标文件内容仍是原文（未出现半截写）');
  // 失败点必须说清：只读目标时 writeFileSync(tmp) 是成功的，renameSync 才 EPERM。
  // 所以这条守的是「重命名失败后的清理」，不是「写入失败后的清理」（后者见 G 组）。
  ok(JSON.stringify(entries(d)) === JSON.stringify(['a.macro']),
    'B6 目标目录只留下原文件，没有任何临时文件残留', JSON.stringify(entries(d)));
  unlock(p);
}

// ════════════════════════════════════════════════════════════
console.log('\n── B\' save 失败：目标路径是目录 ──────────────────────');
{
  const d = mkCase('b2');
  const src = writeFixture(d, 'src.macro');
  const asDir = path.join(d, 'target.macro');
  fs.mkdirSync(asDir);
  fs.writeFileSync(path.join(asDir, 'keep.txt'), 'keep\n');
  const before = sha(src);
  const r = runServe([
    { id: 1, method: 'doc.open', params: { path: src } },
    { id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } },
    { id: 3, method: 'doc.save', params: { path: asDir } },
  ]);
  const save = r.responses[2];
  ok(save.ok === false && save.error.code === 'SAVE_FAILED',
    'B7 目标路径是目录时 save 返回 SAVE_FAILED', JSON.stringify(save));
  ok(sha(src) === before, 'B8 源文件字节不变');
  ok(fs.readdirSync(asDir).length === 1
    && fs.readFileSync(path.join(asDir, 'keep.txt'), 'utf8') === 'keep\n',
    'B9 目标目录内容未被改动（文件名与文件内容都比）', JSON.stringify(fs.readdirSync(asDir)));
  ok(JSON.stringify(entries(d)) === JSON.stringify(['src.macro', 'target.macro']),
    'B10 工作目录只留下源文件与目标目录，没有任何临时文件残留', JSON.stringify(entries(d)));
}

// ════════════════════════════════════════════════════════════
console.log('\n── C save 成功：对照组 + 原子写的形状 ────────────────');
{
  const d = mkCase('c');
  const p = writeFixture(d);
  const r = runServe([
    { id: 1, method: 'doc.open', params: { path: p } },
    { id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } },
    { id: 3, method: 'doc.save' },
  ]);
  ok(r.responses[2].ok === true, 'C1 可写目标上 save 成功', JSON.stringify(r.responses[2]));
  ok(fs.readFileSync(p, 'utf8').includes('az=60'), 'C2 落盘内容含新值');
  ok(JSON.stringify(entries(d)) === JSON.stringify(['a.macro']),
    'C3 成功后目录只剩目标文件（临时文件已被重命名或清理）', JSON.stringify(entries(d)));

  // 原子写的形状：写的是临时文件，不是直接覆盖目标。
  // 若实现改成直接 writeFileSync(target)，本断言变红 —— 那是可观测的行为差异。
  const rc = runServe([
    { id: 1, method: 'doc.open', params: { path: p } },
    { id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '75' } },
    { id: 3, method: 'doc.save' },
  ], { count: true });
  ok(rc.responses[2].ok === true, 'C4 计数场景前置：save 成功');
  ok(Array.isArray(rc.writes) && rc.writes.length === 1,
    'C5 serve 的一次 save 只调用 writeFileSync 一次',
    `实际 ${JSON.stringify(rc.writes)}`);
  ok(rc.writes.length === 1 && rc.writes[0].includes('.tmp-'),
    'C6 唯一一次写盘落在临时文件上（先写临时文件再重命名，不是直接覆盖目标）',
    JSON.stringify(rc.writes));
  ok(fs.readFileSync(p, 'utf8').includes('az=75'), 'C7 重命名后目标文件是改后内容');
}

// ════════════════════════════════════════════════════════════
console.log('\n── D patch / set 写盘失败（R-36）───────────────────');
{
  const d = mkCase('d');
  const p = writeFixture(d);
  const pf = path.join(d, 'p1.json');
  fs.writeFileSync(pf, JSON.stringify({ edits: [{ addr: 'cam#0.azimuth', value: '60' }] }));
  lock(p);
  const before = sha(p);

  const rp = runCli(['doc', 'patch', p, pf]);
  ok(rp.status === 1, 'D1 patch 写盘失败时退出码为 1', `实际 ${rp.status}`);
  ok(/\[cli\] 写入失败/.test(rp.stderr), 'D2 patch 输出可读的「写入失败」，不是裸异常',
    JSON.stringify(rp.stderr));
  ok(!/Node\.js v|at Object\.|at docMain/.test(rp.stderr),
    'D3 patch 的 stderr 不含 Node 堆栈（不泄漏仓库绝对路径）', JSON.stringify(rp.stderr));
  ok(sha(p) === before, 'D4 patch 写盘失败时目标字节不变');
  ok(/目标文件未被修改/.test(rp.stderr), 'D5 patch 明确告知目标文件未被修改');

  const rs = runCli(['doc', 'set', p, 'cam#0.azimuth', '70']);
  ok(rs.status === 1 && /\[cli\] 写入失败/.test(rs.stderr),
    'D6 doc set 写盘失败同样返回可读错误', JSON.stringify(rs.stderr));
  ok(!/Node\.js v|at Object\.|at docMain/.test(rs.stderr),
    'D7 doc set 的 stderr 不含 Node 堆栈', JSON.stringify(rs.stderr));
  ok(sha(p) === before, 'D8 doc set 写盘失败时目标字节不变');

  const ru = runCli(['doc', 'unset', p, 'cam#0.dist']);
  ok(ru.status === 1 && /\[cli\] 写入失败/.test(ru.stderr),
    'D9 doc unset 写盘失败同样返回可读错误（与 set 共用 commit）', JSON.stringify(ru.stderr));
  ok(sha(p) === before, 'D10 doc unset 写盘失败时目标字节不变');
  unlock(p);
}

// ════════════════════════════════════════════════════════════
console.log('\n── E 写盘次数：一次提交恰好写一次（W2-1）────────────');
{
  const d = mkCase('e');
  const p = writeFixture(d);
  const pf = path.join(d, 'p4.json');
  fs.writeFileSync(pf, JSON.stringify({ edits: [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.distance', value: '3' },
    { addr: 'cam#0.shotType', value: 'closeup' },
    { addr: 'scene.fog', value: '0.5' },
  ] }));

  const r = runCli(['doc', 'patch', p, pf], { count: true });
  const text = fs.readFileSync(p, 'utf8');
  ok(r.status === 0, 'E1 patch 4 项提交成功', `实际 ${r.status} / ${JSON.stringify(r.stderr)}`);
  ok(text.includes('az=60') && text.includes('dist=3')
    && text.includes('shot=closeup') && text.includes('fog=0.5'),
    'E2 4 项修改全部落盘', text.split('\n').slice(5, 7).join(' | '));
  ok(Array.isArray(r.writes), 'E3 计数文件可读（预加载生效）', JSON.stringify(r.writes));
  ok(r.writes.length === 1, 'E4 一次提交 4 项，writeFileSync 恰好 1 次',
    `实际 ${r.writes.length} 次：${JSON.stringify(r.writes)}`);
  // ★ 第17轮：写盘从「直接覆盖目标」改成「写目标文件的临时文件再重命名」。
  //   所以唯一一次 writeFileSync 的路径是 `<目标>.tmp-<时间戳>-<pid>`，不是目标本身。
  //   这条同时证明 patch 走的是原子写，与 doc serve 的 save 同一份实现。
  ok(r.writes.length === 1 && path.resolve(ROOT, r.writes[0]).startsWith(path.resolve(p) + '.tmp-'),
    'E5 唯一一次写盘落在目标文件的临时文件上（原子写，不是直接覆盖）', JSON.stringify(r.writes));

  const p2 = writeFixture(mkCase('e2'));
  const rs = runCli(['doc', 'set', p2, 'cam#0.azimuth', '70'], { count: true });
  ok(rs.status === 0 && rs.writes.length === 1
    && path.resolve(ROOT, rs.writes[0]).startsWith(path.resolve(p2) + '.tmp-'),
    'E6 doc set 也是恰好写 1 次，且同样走临时文件', `${rs.status} / ${JSON.stringify(rs.writes)}`);
}

// ════════════════════════════════════════════════════════════
console.log('\n── F --dry-run 不写盘（W2-7）───────────────────────');
{
  const d = mkCase('f');
  const p = writeFixture(d);
  const pf = path.join(d, 'p4.json');
  fs.writeFileSync(pf, JSON.stringify({ edits: [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.distance', value: '3' },
    { addr: 'cam#0.shotType', value: 'closeup' },
    { addr: 'scene.fog', value: '0.5' },
  ] }));
  const before = sha(p);
  const beforeMtime = fs.statSync(p).mtimeMs;

  const r = runCli(['doc', 'patch', p, pf, '--dry-run'], { count: true });
  ok(r.status === 0, 'F1 patch --dry-run 退出码 0', `实际 ${r.status}`);
  ok(/\[dry-run\] 未写盘/.test(r.stderr), 'F2 输出明确说明未写盘', JSON.stringify(r.stderr));
  ok(/预检 4 项通过/.test(r.stderr) && /验证 通过/.test(r.stderr),
    'F3 dry-run 仍完整跑三阶段（不是跳过预检）', JSON.stringify(r.stderr));
  ok(sha(p) === before, 'F4 dry-run 前后文件字节逐字节相同',
    `${before.slice(0, 12)} → ${sha(p).slice(0, 12)}`);
  // ★ 文案收紧：mtime 不变只能推出「没有发生写入」，推不出「没打开写句柄」。
  //   打开写句柄而不写，mtime 同样不变。所以只说能说的。
  ok(fs.statSync(p).mtimeMs === beforeMtime, 'F5 dry-run 不产生任何写入（mtime 未变）',
    `${beforeMtime} → ${fs.statSync(p).mtimeMs}`);
  ok(Array.isArray(r.writes) && r.writes.length === 0,
    'F6 dry-run 的 writeFileSync 调用次数为 0', JSON.stringify(r.writes));

  const rs = runCli(['doc', 'set', p, 'cam#0.azimuth', '70', '--dry-run'], { count: true });
  ok(rs.status === 0 && sha(p) === before && rs.writes.length === 0,
    'F7 doc set --dry-run 同样零写盘', `${rs.status} / ${JSON.stringify(rs.writes)}`);
}

// ════════════════════════════════════════════════════════════
console.log("\n── G 写临时文件中途失败（与 B 组的 rename 失败不同）──");
{
  const d = mkCase('g');
  const p = writeFixture(d);
  const pf = path.join(d, 'p1.json');
  fs.writeFileSync(pf, JSON.stringify({ edits: [{ addr: 'cam#0.azimuth', value: '60' }] }));
  const before = sha(p);

  const r = runCli(['doc', 'set', p, 'cam#0.azimuth', '60'], { fault: true });
  ok(r.status === 1, 'G1 写临时文件失败时退出码 1', `实际 ${r.status}`);
  ok(/写入失败/.test(r.stderr), 'G2 输出「写入失败」', JSON.stringify(r.stderr));
  ok(sha(p) === before && fs.readFileSync(p, 'utf8') === FIXTURE,
    'G3 目标文件字节与内容都不变（没有被清成 0 字节）',
    `sha ${before.slice(0, 12)} → ${sha(p).slice(0, 12)} / 字节 ${fs.statSync(p).size}`);
  ok(JSON.stringify(entries(d)) === JSON.stringify(['a.macro', 'p1.json']),
    'G4 写了一半的临时文件已被清理', JSON.stringify(entries(d)));
  ok(!/Node\.js v|at Object\./.test(r.stderr), 'G5 无 Node 堆栈', JSON.stringify(r.stderr));

  const r2 = runCli(['doc', 'patch', p, pf], { fault: true });
  ok(r2.status === 1 && sha(p) === before
    && JSON.stringify(entries(d)) === JSON.stringify(['a.macro', 'p1.json']),
    'G6 patch 走同一份原子写，中途失败同样不留残留',
    `${r2.status} / ${JSON.stringify(entries(d))}`);
}

// ════════════════════════════════════════════════════════════
console.log("\n── H 其余写盘点：emit 的 -o 与 doc set 的 -o ──────");
{
  const d = mkCase('h');
  const src = path.join(d, 'story.txt');
  fs.writeFileSync(src, '小明走进咖啡馆，看见窗外下雨。');
  const asDir = path.join(d, 'outdir');
  fs.mkdirSync(asDir);

  const r = runCli(['convert', src, '-o', asDir]);
  ok(r.status === 1 && /\[cli\] 写入失败/.test(r.stderr),
    'H1 convert 的 -o 指向目录时返回可读错误', `${r.status} / ${JSON.stringify(r.stderr)}`);
  ok(!/Node\.js v|at Object\.|at emit/.test(r.stderr),
    'H2 convert 的 -o 不再打 Node 堆栈（R-36 的第四个写盘点）', JSON.stringify(r.stderr));

  const p = writeFixture(d, 'h.macro');
  const h0 = sha(p);
  const out = path.join(d, 'out.macro');
  const r2 = runCli(['doc', 'set', p, 'cam#0.azimuth', '60', '-o', out]);
  ok(r2.status === 0 && fs.existsSync(out) && fs.readFileSync(out, 'utf8').includes('az=60'),
    'H3 doc set 的 -o 生效，另存到指定文件（R-37）',
    `${r2.status} / ${JSON.stringify(r2.stderr)}`);
  ok(sha(p) === h0, 'H4 doc set 带 -o 时原文件不变（值里没有混进 -o 与其参数）');
}

// ── 汇总 ──────────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
}

// 清理：只读文件先解锁，再整目录删除。
for (const sub of fs.readdirSync(WORK)) {
  const full = path.join(WORK, sub);
  try { if (fs.statSync(full).isFile()) unlock(full); } catch { /* 忽略 */ }
}
fs.rmSync(WORK, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);
