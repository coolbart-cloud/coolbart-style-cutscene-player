#!/usr/bin/env node
/**
 * P-l47d-matrix-compare.mjs — Q237 权威对照表生成器的 compare-only 接线（第66轮 L47-D②）。
 *
 * 病灶（第65轮审计）：Q237-matrix.mjs 在 manifest 标 registered:false + requires:server5010
 *   ⇒ 从不进离线套件，其防漂移自检（F集合 vs Q162 一致性等 6 项）**休眠**——
 *   Q162 从 58 涨到 68 字段、F 停在 62，漂移无人报警（结构性缺口，同 Q231 病灶形态）。
 *
 * 修法（仿 P-engine-baseline-compare 的包装模式，不改 Q237 的写盘标注）：
 *   给 Q237 加 --local-only（6 条 local 确定性列，不依赖 5010）与 --no-write（纯比对不落盘）
 *   两个旗标；本包装以 sideEffect=none 跑「--local-only --no-write」并断言其自检全绿。
 *
 * 四组断言：
 *   A  compare 模式真跑绿（6 项自检 PASS / 0 FAIL）
 *   B  compare 模式只读（前后 md/csv 字节相等——证明 --no-write 标注诚实）
 *   C  变异自证：篡改 Q162 基准（删一个字段）再跑必须 FAIL；finally 恢复逐字节一致后回绿
 *   D  静态：--no-write 写盘闸门真实存在（写盘与显式旗标绑定）
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const Q237 = path.join(__dirname, 'Q237-matrix.mjs');
const Q162 = path.join(__dirname, '基准', 'Q162-snapshot.json');
const OUT_MD = path.join(ROOT, '..', '00-权威认知', '01-对照表', 'node字段×12算法-对照表.md');
const OUT_CSV = path.join(ROOT, '..', '00-权威认知', '01-对照表', 'node字段×12算法-对照表.csv');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const runQ237 = (args = []) => spawnSync(process.execPath, [Q237, ...args], {
  cwd: ROOT, encoding: 'utf8', timeout: 120000,
});
const outBytes = () => {
  try {
    return readFileSync(OUT_MD).toString('hex') + '|' + readFileSync(OUT_CSV).toString('hex');
  } catch { return null; }   // 产物不存在也允许（compare 模式不要求产物在场）
};

console.log('=== A. compare 模式真跑绿（接线成功的直接证据） ===');
const before = outBytes();
const r1 = runQ237(['--local-only', '--no-write']);
ok(r1.status === 0, 'Q237 --local-only --no-write 退出码 0',
  'exit=' + r1.status + ' tail=' + String(r1.stderr || r1.stdout).slice(-200));
// ★ 计数按行首「  PASS  /  FAIL  」锚定：md 正文（如「六项任一 FAIL 即视为表已失真」）
//   会整篇打到 stdout，子串计数会假红（run.mjs 第69行的同款教训）。
const passLines = (r1.stdout.match(/^  PASS  /gm) || []).length;
const failLines = (r1.stdout.match(/^  FAIL  /gm) || []).length;
// ★ 第59轮 P0：生成器自检由 6 项增到 7 项（新增「NO_LAND ∩ 真实赋值写入点 = ∅」）。
//   此处不再钉死项数——项数会随生成器演进，钉死只会逼下一轮改判据。
//   改为「FAIL=0 且 PASS≥6」，并单独断言第 7 项真实存在（增项不假红，减项不漏检）。
ok(failLines === 0 && passLines >= 6, `自检全 PASS / 0 FAIL（PASS=${passLines}）`, `PASS=${passLines} FAIL=${failLines}`);
ok(/NO_LAND ∩ 真实赋值写入点/.test(r1.stdout), '第7项自检（NO_LAND ∩ 真实赋值写入点 = ∅）真实存在');
ok(/\[自检\]/.test(r1.stdout), '输出含 [自检] 段（自检真实执行）');

console.log('=== B. compare 模式只读（--no-write 标注诚实性） ===');
const after = outBytes();
ok(before === after, '跑完 compare 模式产物字节不变（md/csv 均未被写）',
  before === after ? '' : '产物字节发生变化');

console.log('=== C. 变异自证：篡改 Q162 基准必须红 ===');
{
  const orig = readFileSync(Q162);
  const obj = JSON.parse(orig.toString('utf8'));
  const removed = obj.fields.pop();          // 删最后一个字段 ⇒ F集合一致性必须 FAIL
  let restored = false;
  try {
    writeFileSync(Q162, JSON.stringify(obj, null, 2), 'utf8');
    const r2 = runQ237(['--local-only', '--no-write']);
    ok(r2.status !== 0 || /^  FAIL  /m.test(r2.stdout),
      'Q162 被删字段后自检 FAIL / 退出码非 0（判据链有判别力）',
      'exit=' + r2.status);
  } finally {
    writeFileSync(Q162, orig, 'utf8');
    restored = readFileSync(Q162).equals(orig);
  }
  ok(restored, 'finally 恢复 Q162 基准逐字节一致（不留坏基准）');
  ok(!!removed, '变异确实删掉了一个字段（' + (removed && removed.field) + '）');
  const r3 = runQ237(['--local-only', '--no-write']);
  ok(r3.status === 0 && !/^  FAIL  /m.test(r3.stdout), '恢复后再跑回到绿（闭环）', 'exit=' + r3.status);
}

console.log('=== D. --no-write 才不落盘（标注区分正当性） ===');
{
  const src = readFileSync(Q237, 'utf8');
  ok(src.includes('--no-write'), 'Q237 源码存在 --no-write 旗标');
  ok(/if\s*\(!NO_WRITE\)\s*\{/.test(src), '写盘调用被 if (!NO_WRITE) 闸门包裹（写盘与显式旗标绑定）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
