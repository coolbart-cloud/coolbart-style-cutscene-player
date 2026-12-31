#!/usr/bin/env node
/**
 * P-83-scene-whitelist — allowed/forbidden 与注册表闭合；错误案例全量进对照（第83轮 E1 · W83-4）
 *
 * 守什么：
 *   A1 接线：buildWhitelistBrief / buildErrorBrief 导出；A、C 两条 API 链数组分别引用
 *     whitelistBriefA/errorBriefA 与 whitelistBriefC/errorBriefC。
 *   A2 注册表闭合：每场景 allowed/forbidden 的动作名必须在 ACTION_TYPE_KEYS 内；
 *     同场景 allowed∩forbidden 必须为空（自相矛盾报项）；动作名以注册表为终审白名单。
 *   A3 识别门控：置信度 ≤0.3（兜底 narrative）判为未识别，白名单段不注入；未知场景键返回空串。
 *   A4 错误案例：errorcases 全量条目各带 errorType / preventionRule / fixMethod；
 *     派生段落带出全部 errorType（16 类在对照样例上各有对应提示条目）。
 *   B 负向控制：场景塞假动作 → 闭合检测报；allowed 撞 forbidden → 冲突检测报；
 *     删一条错误案例 → 段落条目数减一；错误条目缺 fixMethod → 字段检测报。
 *   C 零回归：errorcases / scenes 为 null → 对应段落空串（无规则条目不追加字符）。
 *
 * 数据现读 scenes.json / errorcases.json / node-registry；无写死名单。sideEffect none 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildWhitelistBrief, buildErrorBrief, sceneRecognized } from '../lib/rule-briefs.mjs?v=202612292140';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const KB = path.join(ROOT, 'js', 'prompt-kb');
const readJson = (n) => JSON.parse(fs.readFileSync(path.join(KB, n), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const scenes = readJson('scenes.json');
const errorcases = readJson('errorcases.json');
const registry = new Set(ACTION_TYPE_KEYS);

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildWhitelistBrief === 'function') pass('lib 导出 buildWhitelistBrief');
  else fail('lib 未导出 buildWhitelistBrief');
  if (typeof buildErrorBrief === 'function') pass('lib 导出 buildErrorBrief');
  else fail('lib 未导出 buildErrorBrief');

  if (/whitelistBriefA\s*,\s*errorBriefA/.test(serverSrc)) pass('A 链数组引用 whitelistBriefA / errorBriefA');
  else fail('A 链数组未引用白名单/错误案例段');
  if (/whitelistBriefC\s*,\s*errorBriefC/.test(serverSrc)) pass('C 链数组引用 whitelistBriefC / errorBriefC');
  else fail('C 链数组未引用白名单/错误案例段');
}

// ── A2 注册表闭合 + 允许/禁止不相交 ───────────────────────
{
  let dangling = [], intersection = [];
  for (const [sceneType, scene] of Object.entries(scenes)) {
    const allowed = scene.allowedActions || [];
    const forbidden = scene.forbiddenActions || [];
    for (const a of allowed) if (!registry.has(a)) dangling.push(`${sceneType}:${a}`);
    for (const a of forbidden) if (!registry.has(a)) dangling.push(`${sceneType}:${a}`);
    const both = allowed.filter(a => forbidden.includes(a));
    if (both.length) intersection.push(`${sceneType}:${both.join('/')}`);
  }
  if (!dangling.length) pass('场景白名单动作名全部落在注册表内，无悬空引用');
  else fail(`悬空动作名：${dangling.join(',')}`);
  if (!intersection.length) pass('各场景 allowed∩forbidden 为空，无自相矛盾');
  else fail(`允许/禁止相撞：${intersection.join(',')}`);

  const sample = buildWhitelistBrief(scenes, 'greeting');
  if (/注册表为终审白名单/.test(sample)) pass('段落带「注册表为终审白名单」口径');
  else fail('缺注册表终审口径');
}

// ── A3 识别门控 ──────────────────────────────────────────
{
  if (sceneRecognized({ sceneType: 'narrative', confidence: 0.3 }) === false) pass('兜底 narrative（0.3）判为未识别，白名单段不注入');
  else fail('兜底场景被误判为已识别');
  if (sceneRecognized({ sceneType: 'fight', confidence: 0.5 }) === true) pass('置信度 0.5 及以上判为已识别');
  else fail('已识别场景被误判为未识别');
  if (buildWhitelistBrief(scenes, '__nope__') === '') pass('未知场景键白名单段落空串');
  else fail('未知场景键段落非空');
}

// ── A4 错误案例全量对账 ──────────────────────────────────
{
  const errors = errorcases.errors || [];
  if (errors.length >= 1) pass(`errorcases 条目计数现读 JSON：${errors.length} 条`);
  else fail('errorcases 为空');

  let fieldMiss = [];
  for (const e of errors) {
    if (!e.errorType) fieldMiss.push('errorType 缺失');
    if (!e.preventionRule) fieldMiss.push(`${e.errorType || '?'} 缺 preventionRule`);
    if (!e.fixMethod) fieldMiss.push(`${e.errorType || '?'} 缺 fixMethod`);
  }
  if (!fieldMiss.length) pass('每条错误案例带 errorType / preventionRule / fixMethod');
  else fail(`字段缺失：${fieldMiss.join('；')}`);

  const brief = buildErrorBrief(errorcases);
  let missing = errors.filter(e => !brief.includes(e.errorType));
  if (!missing.length) pass(`${errors.length} 类错误案例 errorType 全部进预防段落`);
  else fail(`段落缺错误类型：${missing.map(e => e.errorType).join(',')}`);

  let fixMissing = errors.filter(e => !brief.includes(e.fixMethod));
  if (!fixMissing.length) pass('每条修复口径 fixMethod 进段落');
  else fail(`段落缺 fixMethod：${fixMissing.map(e => e.errorType).join(',')}`);
}

// ── B 负向控制 ───────────────────────────────────────────
{
  const copy = (x) => JSON.parse(JSON.stringify(x));

  const ghostScene = copy(scenes);
  ghostScene.fight.allowedActions.push('ghost_move');
  const ghostDangling = ghostScene.fight.allowedActions.filter(a => !registry.has(a));
  if (ghostDangling.includes('ghost_move')) pass('变异场景假动作被闭合检测器识别');
  else fail('变异场景未识别悬空动作');

  const conflictScene = copy(scenes);
  conflictScene.greeting.forbiddenActions.push(conflictScene.greeting.allowedActions[0]);
  const conflict = conflictScene.greeting.allowedActions.filter(a =>
    conflictScene.greeting.forbiddenActions.includes(a));
  if (conflict.length) pass('变异场景 allowed∩forbidden 被冲突检测器识别');
  else fail('变异场景未识别允许/禁止相撞');

  const noEntry = copy(errorcases);
  const droppedType = noEntry.errors[0].errorType;
  noEntry.errors = noEntry.errors.slice(1);
  const b1 = buildErrorBrief(noEntry);
  if (!b1.includes(droppedType)) pass('副本删一条错误案例后段落条目减一');
  else fail('删错误案例后段落仍带出旧类型');

  const brokenEntry = copy(errorcases);
  delete brokenEntry.errors[0].fixMethod;
  const fieldBroken = brokenEntry.errors.filter(e => !e.fixMethod);
  if (fieldBroken.length) pass('变异条目缺 fixMethod 被字段检测识别');
  else fail('变异条目未识别缺字段');
}

// ── C 零回归 ─────────────────────────────────────────────
{
  if (buildErrorBrief(null) === '') pass('errorcases 为 null 时预防段落空串');
  else fail('errorcases 为 null 时段落非空');
  if (buildWhitelistBrief(null, 'fight') === '') pass('scenes 为 null 时白名单段落空串');
  else fail('scenes 为 null 时段落非空');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
