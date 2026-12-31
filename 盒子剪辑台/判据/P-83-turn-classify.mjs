#!/usr/bin/env node
/**
 * P-83-turn-classify — 回合编排与分类裁决依据进背景（第83轮 E2 · W83-8）
 *
 * 守什么：
 *   A1 接线：lib/rule-briefs.mjs 导出 buildTurnTakingBrief / buildClassificationBrief；
 *      A 链数组接回合段+归类段，C 链数组接配对表段；1→3 两段随 A/C 口径接入。
 *   A2 正向对账：rules.turnTaking 错位窗口 / 配对表 / 高潮例外进 A 背景；
 *      rules.actionClassification 裁决顺序 combat→pose→emotion→social→locomotion 进背景。
 *   B 零回归：单角色输入（dual=false）回合段返回空串；responseMap 缺动作不硬配。
 *   C 单一真源：配对表/裁决顺序只从 rules.json 派生，rule-briefs 不手抄第二份键值。
 *
 * 数据现读 rules.json + rule-briefs.mjs + server.mjs；无写死名单。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';
import { buildTurnTakingBrief, buildClassificationBrief } from '../lib/rule-briefs.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'prompt-kb', 'rules.json'), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const libSrc = fs.readFileSync(path.join(ROOT, 'lib', 'rule-briefs.mjs'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

const registry = new Set(ACTION_TYPE_KEYS);
const pairKeys = Object.keys((rules.turnTaking && rules.turnTaking.responseMap) || {});

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildTurnTakingBrief === 'function' && typeof buildClassificationBrief === 'function') {
    pass('rule-briefs.mjs 导出回合段/归类段 builder');
  } else fail('rule-briefs.mjs 缺回合/归类 builder 导出');

  if (/buildTurnTakingBrief/.test(serverSrc) && /buildClassificationBrief/.test(serverSrc)) {
    pass('server.mjs 导入回合/归类 builder');
  } else fail('server.mjs 未接入回合/归类 builder');

  if (/turnBriefA\s*,\s*classifyBriefA\s*,\s*boundaryBriefA/.test(serverSrc)) {
    pass('A 链 systemBackground 数组接回合段 + 归类段');
  } else fail('A 链数组未接回合/归类段');

  if (/turnBriefC\s*,\s*boundaryBriefC/.test(serverSrc)) {
    pass('C 链 systemBackground 数组接配对表段');
  } else fail('C 链数组未接配对表段');
}

// ── A2 正向对账 ──────────────────────────────────────────
{
  const t = rules.turnTaking;
  if (t && Array.isArray(t.offsetRange) && t.offsetRange.length === 2) {
    pass(`错位窗口 ${t.offsetRange.join('–')}s 取自 rules.json`);
  } else fail('turnTaking.offsetRange 缺失');

  if (pairKeys.length >= 1) pass(`配对表 ${pairKeys.length} 条取自 rules.json`);
  else fail('turnTaking.responseMap 为空');

  if (t.celebrationException) pass('高潮同步例外取自 rules.json');
  else fail('turnTaking.celebrationException 缺失');

  const turnBrief = buildTurnTakingBrief(rules, { dual: true });
  if (turnBrief.includes(`${t.offsetRange[0]}–${t.offsetRange[1]}`)) pass('错位窗口已进 A 背景段落');
  else fail('错位窗口未进段落');
  for (const k of pairKeys.slice(0, 5)) {
    if (turnBrief.includes(`${k} → ${t.responseMap[k]}`)) pass(`配对 ${k} → ${t.responseMap[k]} 已进段落`);
    else fail(`配对 ${k} 未进段落`);
  }
  if (turnBrief.includes(t.celebrationException)) pass('高潮例外已进段落');
  else fail('高潮例外未进段落');

  const c = rules.actionClassification;
  const expectPriority = ['combat', 'pose', 'emotion', 'social', 'locomotion'];
  if (Array.isArray(c.priority) && c.priority.join(',') === expectPriority.join(',')) {
    pass('裁决顺序 = combat→pose→emotion→social→locomotion');
  } else fail(`裁决顺序不符：${(c.priority || []).join(',')}`);

  const classifyBrief = buildClassificationBrief(rules);
  if (classifyBrief.includes(expectPriority.join(' → '))) pass('裁决顺序已进 A 背景段落');
  else fail('裁决顺序未进段落');
}

// ── B 零回归：单角色不追加回合段；缺动作不硬配 ─────────────
{
  if (buildTurnTakingBrief(rules, { dual: false }) === '') {
    pass('单角色输入回合段为空串（零回归）');
  } else fail('单角色输入仍追加回合段');

  const badPair = pairKeys.filter((k) => !registry.has(k));
  if (!badPair.length) pass('responseMap 键全部 ∈ 注册表动作键（无硬配动作）');
  else fail(`responseMap 出现注册表外动作：${badPair.join(',')}`);

  // builder 不手抄配对：lib 源内不得出现表外的中文→动作硬编码条目
  if (!/wave\s*:\s*['\"]bow['\"]/.test(libSrc)) pass('rule-briefs 未手抄配对表键值（真源 rules.json）');
  else fail('rule-briefs 存在第二份配对表');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
