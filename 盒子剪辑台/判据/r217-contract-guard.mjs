/**
 * r217-contract-guard.mjs — 契约文件「生成即一致」守卫（第217轮）
 * ============================================================
 * 存在理由（用户反复强调的 dsl-kit 范式：单一契约源派生一切）：
 *   docs/cli-contract.json 由 判据/r210-extract-contract.mjs 生成（幂等）。
 *   但此前缺「生成即一致」的自动守卫 —— 改 js/node-registry.js 后若忘记重跑脚本，
 *   契约文件会静默过时。**已发生过真实漂移**：脚本原手写「needsPath 共 7 个」真值 6 个。
 *
 * 本守卫做 3 件事：
 *   1. 把已提交的 docs/cli-contract.json 读入内存（备份）
 *   2. 重跑提取脚本（覆盖生成）
 *   3. 逐字节比对内存备份 vs 新生成；不一致 → 非零退出
 *   并在 finally 里把原内容写回 —— **对仓库零副作用**（无论成败）。
 *
 * 用法：node 判据/r217-contract-guard.mjs
 * 退出码：0 = 一致；1 = 漂移（需重跑提取脚本并提交）
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT = join(ROOT, 'docs', 'cli-contract.json');
const EXTRACT = join(ROOT, '判据', 'r210-extract-contract.mjs');
const NODE = process.execPath;

let P = 0, F = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { P++; console.log(`  [PASS] ${name}${detail ? '  ' + detail : ''}`); }
  else { F++; console.log(`  [FAIL] ${name}${detail ? '  ' + detail : ''}`); }
};

console.log('契约守卫：' + CONTRACT.replace(ROOT, '.') + '\n');

// ── 1. 读入已提交内容（备份）────────────────────────────────────────
let committed = null;
try {
  committed = readFileSync(CONTRACT, 'utf8');
  ok(true, 'G1 契约文件存在且可读', `${committed.length} 字节`);
} catch (e) {
  ok(false, 'G1 契约文件存在且可读', '★' + e.message);
  console.log('\n契约守卫：通过 ' + P + ' / 失败 ' + F);
  process.exit(1);
}

let regenerated = null;
let restoreErr = null;
try {
  // ── 2. 重跑提取（覆盖生成）─────────────────────────────────────────
  try {
    execFileSync(NODE, [EXTRACT], { cwd: ROOT, stdio: 'pipe' });
    ok(true, 'G2 提取脚本执行成功');
  } catch (e) {
    ok(false, 'G2 提取脚本执行成功', '★' + (e.message || '').slice(0, 120));
    throw e;
  }

  // ── 3. 比对 ───────────────────────────────────────────────────────
  regenerated = readFileSync(CONTRACT, 'utf8');
  ok(committed === regenerated, 'G3 ★重跑结果与已提交契约逐字节一致（无漂移）',
    committed === regenerated ? '一致' : '★不一致 ⇒ 契约文件已过时，需重跑并提交');

  if (committed !== regenerated) {
    // 打印首个差异位置，便于定位
    const a = committed.split('\n'), b = regenerated.split('\n');
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        console.log(`     首个差异 @第 ${i + 1} 行：`);
        console.log(`       已提交: ${JSON.stringify((a[i] || '').slice(0, 100))}`);
        console.log(`       重生成: ${JSON.stringify((b[i] || '').slice(0, 100))}`);
        break;
      }
    }
  }
} finally {
  // ── 4. 还原已提交内容（零副作用）───────────────────────────────────
  try {
    writeFileSync(CONTRACT, committed);
  } catch (e) {
    restoreErr = e;
  }
}

ok(restoreErr === null, 'G4 仓库零副作用（已还原原契约文件）',
  restoreErr ? '★还原失败：' + restoreErr.message : '');

console.log('\n' + '='.repeat(56));
console.log(`契约守卫：通过 ${P} / 失败 ${F}`);
process.exit(F === 0 ? 0 : 1);
