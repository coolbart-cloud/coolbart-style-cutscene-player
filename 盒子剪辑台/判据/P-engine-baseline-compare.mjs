#!/usr/bin/env node
/**
 * P-engine-baseline-compare.mjs — Q231 引擎基线的 compare-only 接线（第64轮）。
 *
 * 为什么需要这一条（第63轮发现的结构性缺口）：
 *   Q231（引擎行为基线）在 manifest 里标 sideEffect=writes-baseline，而 run.mjs 的
 *   safe 过滤只放行 sideEffect==='none' 的判据 ⇒ **守卫存在但从没被离线套件跑过**。
 *   第231轮存档后基线静默漂移 2 例，直到第63轮人工重算才暴露。守卫不接线 = 工单假绿。
 *
 * 修法（为什么是包装而不是改 Q231 的 sideEffect 标注）：
 *   Q231 带 --save 模式时真的会写盘，把标注改成 none 是撒谎——下次有人跑 --save
 *   时套件的假设就破了。正确做法是给它的**比对模式**（无参运行，纯读）包一层
 *   sideEffect=none 的包装判据，让 safe 过滤放行。
 *
 * 本判据四组断言：
 *   A  比对模式真跑绿    — spawn Q231 无参，退出码 0，11 例全「一致」
 *   B  比对模式是只读的  — 前后基线字节相等（证明 sideEffect=none 的标注诚实）
 *   C  变异自证判别力    — 篡改基线一个 md5 字符再跑，必须退出码 1；
 *                          finally 恢复原字节并核逐字节一致（崩溃也不能留坏基线）
 *   D  --save 才写盘     — 标注区分正当性：无参不写、--save 才是写盘路径（静态断言源码）
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const Q231 = path.join(__dirname, 'Q231-engine-baseline.mjs');
const BASELINE = path.join(__dirname, '基准', 'BASELINE-engine.json');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const bytes = () => readFileSync(BASELINE);
const runQ231 = (args = []) => spawnSync(process.execPath, [Q231, ...args], {
  cwd: ROOT, encoding: 'utf8', timeout: 60000,
});

console.log('=== A. 比对模式真跑绿（接线成功的直接证据） ===');
const before = bytes();
const r1 = runQ231();
ok(r1.status === 0, 'Q231 无参（比对模式）退出码 0', 'exit=' + r1.status + ' tail=' + String(r1.stderr || r1.stdout).slice(-160));
const okLines = r1.stdout.split('\n').filter(l => l.startsWith('  ✓ ')).length;
ok(okLines === 11, '11 例全部一致（逐例 ✓ 行计数）', '✓ 行=' + okLines);
ok(/通过 11 \/ 失败 0/.test(r1.stdout), 'Q231 自报「通过 11 / 失败 0」');

console.log('=== B. 比对模式是只读的（sideEffect=none 标注诚实性） ===');
const after = bytes();
ok(before.equals(after), '跑完比对模式基线字节不变', before.equals(after) ? '' : `长度 ${before.length} → ${after.length}`);

console.log('=== C. 变异自证判别力（篡改一个 md5 字符必须红） ===');
{
  const orig = bytes();
  const obj = JSON.parse(orig.toString('utf8'));
  const first = obj.cases[0];
  const oldMd5 = first.md5;
  first.md5 = (oldMd5[0] === '0' ? '1' : '0') + oldMd5.slice(1);
  let restored = false;
  try {
    writeFileSync(BASELINE, JSON.stringify(obj, null, 2), 'utf8');
    const r2 = runQ231();
    ok(r2.status !== 0, '基线被篡改后 Q231 退出码非 0（判据链有判别力）', 'exit=' + r2.status);
  } finally {
    writeFileSync(BASELINE, orig, 'utf8');
    restored = bytes().equals(orig);
  }
  ok(restored, 'finally 恢复基线逐字节一致（不留坏基线）');
  const r3 = runQ231();
  ok(r3.status === 0, '恢复后再跑回到绿（闭环）', 'exit=' + r3.status);
}

console.log('=== D. --save 才是写盘路径（标注区分正当性） ===');
{
  const src = readFileSync(Q231, 'utf8');
  ok(src.includes('--save'), 'Q231 源码存在 --save 分支（写盘能力挂在显式旗标上）');
  const saveIdx = src.indexOf('--save');
  const writeCall = src.slice(saveIdx, saveIdx + 4000).match(/writeFileSync|fs\.write/);
  ok(!!writeCall, '--save 分支 4000 字符内含写盘调用（写盘与旗标绑定）');
}

console.log(`\n${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
