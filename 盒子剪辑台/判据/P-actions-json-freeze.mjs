#!/usr/bin/env node
/**
 * P-actions-json-freeze.mjs — L36-D 收口：actions.json 字节冻结（第67轮）。
 *
 * 病灶（第61轮登记）：actions.json 曾被 python json.dump 标准重排（语义等价、
 *   缩进/换行全变，diff 巨大），无判据字节断言——下次任何脚本写盘仍会静默重排。
 *
 * 修法：基线 = 判据/基准/actions-json-baseline.json（bytes + sha256 + 顶层键序 hash）。
 *   任何写盘（重排/重缩进/语义改动）后本判据红 ⇒ 改动者必须跑 --rebase 并归因。
 *
 * 断言：
 *   A  字节数 === 基线；sha256 === 基线（逐字节冻结）
 *   B  顶层键数与键序 hash === 基线（重排/重缩进必红，即使字节凑巧同数）
 *   C  内容抽查：四武器动作 weapon 语义在位（语义变化走 --rebase 正式流程，不许静默）
 *   D  变异自证：内存重排（sortKeys 重序列化）后 keyHash 必变——hash 有判别力
 *   E  --rebase 模式：重算基线并强制归因（无 note 不许写）
 */
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ROOT = path.resolve('.');
const FILE = path.join(ROOT, 'js', 'prompt-kb', 'actions.json');
const BASE = path.join(ROOT, '判据', '基准', 'actions-json-baseline.json');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

const raw = readFileSync(FILE, 'utf8');
const data = JSON.parse(raw);
const keys = Object.keys(data);
const keyHash = sha(JSON.stringify(keys));

if (process.argv.includes('--rebase')) {
  const noteIdx = process.argv.indexOf('--note');
  const note = noteIdx >= 0 ? process.argv[noteIdx + 1] : '';
  if (!note) { console.error('✗ --rebase 必须带 --note <归因>（不许无归因重锚）'); process.exit(2); }
  const base = {
    bytes: Buffer.byteLength(raw, 'utf8'), sha256: sha(raw),
    topKeyCount: keys.length, topKeyHash: keyHash,
    note: String(note),
  };
  writeFileSync(BASE, JSON.stringify(base, null, 2) + '\n');
  console.log('基线已重锚：bytes=' + base.bytes + ' keys=' + base.topKeyCount + '\nnote=' + note);
  process.exit(0);
}

const base = JSON.parse(readFileSync(BASE, 'utf8'));

console.log('=== A. 逐字节冻结 ===');
const bytes = Buffer.byteLength(raw, 'utf8');
ok(bytes === base.bytes, `字节数 === 基线（${base.bytes}）`, `现值 ${bytes}`);
ok(sha(raw) === base.sha256, 'sha256 === 基线（逐字节一致）');

console.log('=== B. 键序冻结 ===');
ok(keys.length === base.topKeyCount, `顶层键数 === 基线（${base.topKeyCount}）`, `现值 ${keys.length}`);
ok(keyHash === base.topKeyHash, '顶层键序 hash === 基线（重排必红）');

console.log('=== C. 内容抽查（语义变化须走 --rebase） ===');
for (const [k, w] of [['throw_light', 'held'], ['throw_heavy', 'held'], ['parry_kick', 'incoming'], ['dodge_weapon', 'incoming']]) {
  ok(data[k] && data[k].weapon === w, `${k}.weapon === '${w}'（L47-A 语义在位）`);
}
ok(!Object.values(data).some(v => v && typeof v === 'object' && 'needsProp' in v),
  '全表无已废字段 needsProp');

console.log('=== D. 变异自证：重排后 keyHash 必变 ===');
{
  const sorted = Object.fromEntries([...keys].sort().map(k => [k, data[k]]));
  const sortedHash = sha(JSON.stringify(Object.keys(sorted)));
  ok(sortedHash !== keyHash, 'sortKeys 重排后键序 hash 改变（hash 有判别力）');
  const resorted = Object.fromEntries([...keys].sort().reverse().map(k => [k, data[k]]));
  const revHash = sha(JSON.stringify(Object.keys(resorted)));
  ok(revHash !== keyHash && revHash !== sortedHash, '逆序 hash 与正序重排 hash 也不同（区分不同重排形态）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
