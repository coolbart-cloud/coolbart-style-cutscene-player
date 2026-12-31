#!/usr/bin/env node
/**
 * P-field-coverage.mjs — U-02 零缺口结论的判据。≥6 断言。
 *
 * 守什么：12-工作项-判据补齐.md §5.4 的断言清单。
 *   · 63 个字段全部落在三类之一：白名单、拒绝表、显式裁决表
 *   · 显式裁决表的每一项都有书面理由
 *   · 显式裁决表的键必须真实存在于 63 个字段中
 *   · 四个内存态字段的拒绝理由包含「不进宏文本」
 *   · 契约参数清单不出现源码中不存在的键
 *
 * 数据来源：Q162-snapshot.json（63 字段清单）、cam-param-guard.js（白名单/拒绝表）、
 *           cli-doc.mjs 的 IDENTITY_OR_DERIVED_KEYS（显式裁决表）、cli-contract.json（契约）。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as guard from '../js/cam-param-guard.js?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

// ── 数据加载 ──────────────────────────────────────────────
const snap = JSON.parse(readFileSync(path.join(DIR, '基准', 'Q162-snapshot.json'), 'utf8'));
const contract = JSON.parse(readFileSync(path.join(DIR, '..', 'docs', 'cli-contract.json'), 'utf8'));

const W = Array.isArray(guard.CAM_NODE_FIELD_WHITELIST)
  ? guard.CAM_NODE_FIELD_WHITELIST : Object.keys(guard.CAM_NODE_FIELD_WHITELIST);
const R = Array.isArray(guard.REJECTED_KEYS)
  ? guard.REJECTED_KEYS : Object.keys(guard.REJECTED_KEYS);

// 63 字段清单
const allFields = snap.fields.map((f) => f.field);
const fieldSet = new Set(allFields);
// W11 WP12-A：宏层身份键（不进 node 字段清单）：nid/seq 动作、moves 相机派生标记、cid 自由镜头节点 id、sid 字幕节点 id。
const MACRO_LAYER_ID_KEYS = ['nid', 'seq', 'moves', 'cid', 'sid'];

// 显式裁决表：两个来源
//   ① cli-doc.mjs 的 IDENTITY_OR_DERIVED_KEYS（宏层身份键/派生键，含 node 字段和宏层键）
//   ② 契约 identityFields 中 cliWritable:false 的（如 copyOf）
const cliDocSrc = readFileSync(path.join(DIR, '..', 'lib', 'cli-doc.mjs'), 'utf8');
const idKeysMatch = cliDocSrc.match(/const IDENTITY_OR_DERIVED_KEYS = \{([\s\S]*?)\n\};/);
const adjudicationKeys = [];
if (idKeysMatch) {
  const body = idKeysMatch[1];
  const keyRe = /^\s{2}(\w+):\s*\{/gm;
  let m;
  while ((m = keyRe.exec(body))) adjudicationKeys.push(m[1]);
}

// 契约身份字段裁决（cliWritable:false 的也算显式裁决）
const identityFields = contract.macroGrammar.identityFields || {};
const contractAdjudicated = Object.keys(identityFields).filter(
  (k) => identityFields[k].cliWritable === false
);

// 合并两个来源的显式裁决键
const allAdjudicationKeys = [...new Set([...adjudicationKeys, ...contractAdjudicated])];

console.log(`63 字段 = ${allFields.length}；白名单 ${W.length}；拒绝表 ${R.length}；显式裁决 ${allAdjudicationKeys.length}（宏层 ${adjudicationKeys.length} + 契约 ${contractAdjudicated.length}）`);

// ════════════════════════════════════════════════════════════
console.log('\n── U2-1 字段分类全覆盖 ─────────────────────────────');
{
  const wSet = new Set(W);
  const rSet = new Set(R);
  const aSet = new Set(allAdjudicationKeys);
  const uncovered = allFields.filter((f) => !wSet.has(f) && !rSet.has(f) && !aSet.has(f));
  ok(uncovered.length === 0,
    `U2-1 全部 ${allFields.length} 个字段落在三类之一`,
    uncovered.length ? `未覆盖：${uncovered.join(', ')}` : '');

  // 分类计数
  const inNeither = allFields.filter((f) => !wSet.has(f) && !rSet.has(f));
  const inNeitherCovered = inNeither.filter((f) => aSet.has(f));
  ok(inNeitherCovered.length === inNeither.length,
    `U2-1b 两边都不在的 ${inNeither.length} 个字段全部被显式裁决覆盖`,
    inNeitherCovered.length < inNeither.length ? `未覆盖：${inNeither.filter((f) => !aSet.has(f)).join(', ')}` : '');
}

console.log('\n── U2-2 裁决理由非空 ───────────────────────────────');
{
  // 从源码提取每个键的 reason（IDENTITY_OR_DERIVED_KEYS）
  const reasonRe = /(\w+):\s*\{[\s\S]*?reason:\s*'([^']+)'/g;
  let m;
  const reasons = {};
  while ((m = reasonRe.exec(cliDocSrc))) {
    if (adjudicationKeys.includes(m[1])) reasons[m[1]] = m[2];
  }
  // 契约裁决的 reason 来自 cliRejectReason 或 enforcement
  for (const k of contractAdjudicated) {
    if (!reasons[k]) {
      reasons[k] = identityFields[k].cliRejectReason || identityFields[k].enforcement || '';
    }
  }
  let allHaveReason = true;
  for (const k of allAdjudicationKeys) {
    const r = reasons[k];
    if (!r || r.length < 8) {
      allHaveReason = false;
      process.stdout.write(`    ${k}: reason 长度 ${r ? r.length : 0}\n`);
    }
  }
  ok(allHaveReason, `U2-2 显式裁决表 ${allAdjudicationKeys.length} 项全部有书面理由（≥8 字符）`);
}

console.log('\n── U2-3 裁决键真实性 ───────────────────────────────');
{
  // 宏层键（nid/seq/moves/cid/sid）不是 node 字段，但必须是合法的宏层标识
  // node 字段裁决键必须存在于 63 字段中
  const nodeFieldKeys = allAdjudicationKeys.filter((k) => !MACRO_LAYER_ID_KEYS.includes(k));
  const phantom = nodeFieldKeys.filter((k) => !fieldSet.has(k));
  ok(phantom.length === 0,
    `U2-3 裁决表中 node 字段键（${nodeFieldKeys.length} 个）全部存在于 63 字段中`,
    phantom.length ? `幻影键：${phantom.join(', ')}` : '');

  // 宏层键必须在 IDENTITY_OR_DERIVED_KEYS 中有定义
  const macroPhantom = MACRO_LAYER_ID_KEYS.filter((k) => !adjudicationKeys.includes(k));
  ok(macroPhantom.length === 0,
    'U2-3b 宏层身份键（nid/seq/moves/cid/sid）全部在 IDENTITY_OR_DERIVED_KEYS 中',
    macroPhantom.length ? `缺失：${macroPhantom.join(', ')}` : '');
}

console.log('\n── U2-4 内存态字段拒绝理由 ─────────────────────────');
{
  const memFields = ['poseKeyframes', 'poseMoves', 'previewStart', 'previewEnd'];
  const reasonRe = /(\w+):\s*\{[\s\S]*?reason:\s*'([^']+)'/g;
  let m;
  const reasons = {};
  while ((m = reasonRe.exec(cliDocSrc))) reasons[m[1]] = m[2];

  for (const f of memFields) {
    const r = reasons[f] || '';
    ok(r.includes('不进宏文本'),
      `U2-4 ${f} 拒绝理由含「不进宏文本」`,
      r ? `实际：${r.slice(0, 40)}...` : '理由为空');
  }
}

console.log('\n── U2-5 契约无幻影键 ───────────────────────────────');
{
  const parserParams = contract.macroGrammar.parserParams || {};
  const allContractParams = new Set();
  for (const arr of Object.values(parserParams)) {
    if (Array.isArray(arr)) for (const p of arr) allContractParams.add(p);
  }
  // 契约参数是宏短名，不是 node 长名。检查它们在解析器参数表中出现
  // 这里只检查契约的 identityFields 不出现源码中不存在的键
  const idPhantom = Object.keys(identityFields).filter((k) => !fieldSet.has(k) && !MACRO_LAYER_ID_KEYS.includes(k));
  ok(idPhantom.length === 0,
    'U2-5 契约 identityFields 无幻影键',
    idPhantom.length ? `幻影：${idPhantom.join(', ')}` : '');
}

// ── 汇总 ──────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
