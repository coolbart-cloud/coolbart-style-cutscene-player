#!/usr/bin/env node
/**
 * P-83-coherence-inject — 连贯规则与过渡表进 C 链背景；无悬空动作（第83轮 E1 · W83-2）
 *
 * 守什么：
 *   A1 接线：buildCoherenceTransitionsBrief 导出；server.mjs 的 C 链（2→3 API，
 *     handleStoryboardToMacro）systemBackground 数组引用 coherenceBrief。
 *   A2 正向注入：coherence 的 stop/stand 先行条件、oneShot 清单、动作最小间隔、受击抢拍；
 *     transitions.json 显式过渡每一对的 from→to / 时长 / 曲线 / 模式，类别回退表，默认过渡值 ——
 *     逐条出现在派生段落，值与 JSON 对账。
 *   A3 注册表闭合：oneShotActions 每个动作名必须在注册表 ACTION_TYPE_KEYS 内（悬空名报项）。
 *   B 负向控制：副本删一对过渡 → 段落不带该对；删一个 oneShot → 段落不带该动作；
 *     塞假动作 ghost_move → 闭合检测器必须报；两表皆空 → 段落空串（零回归）。
 *   C 无悬空/无伪造：段落里出现的每个过渡对必须来自 transitions.json，不得自造一对。
 *
 * 数据现读 rules.json / transitions.json / node-registry；无写死名单。sideEffect none 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCoherenceTransitionsBrief } from '../lib/rule-briefs.mjs?v=202612292140';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const KB = path.join(ROOT, 'js', 'prompt-kb');
const readJson = (n) => JSON.parse(fs.readFileSync(path.join(KB, n), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const rules = readJson('rules.json');
const transitions = readJson('transitions.json');
const registry = new Set(ACTION_TYPE_KEYS);

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildCoherenceTransitionsBrief === 'function') pass('lib 导出 buildCoherenceTransitionsBrief');
  else fail('lib 未导出 buildCoherenceTransitionsBrief');

  if (/coherenceBrief\s*,\s*whitelistBriefC\s*,\s*errorBriefC\s*,\s*intensityBrief/.test(serverSrc)) {
    pass('C 链 systemBackground 数组引用 coherenceBrief（extract_fields 背景）');
  } else fail('C 链数组未引用 coherenceBrief');
}

// ── A2 正向注入对账 ──────────────────────────────────────
{
  const c = rules.coherence;
  const brief = buildCoherenceTransitionsBrief(rules, transitions);
  if (!brief) fail('连贯段落为空');

  if (c.walkToActionRequiresStop && brief.includes('stop')) pass('stop 先行条件已进段落');
  else if (c.walkToActionRequiresStop) fail('stop 先行条件未进段落');

  if (c.stopDuration != null && brief.includes(`${c.stopDuration}s`)) pass(`stop 过渡 ${c.stopDuration}s 已进段落`);
  else if (c.stopDuration != null) fail('stop 过渡时长未进段落');

  if (c.sitToNonPoseRequiresStand && brief.includes('stand')) pass('stand 先行条件已进段落');
  else if (c.sitToNonPoseRequiresStand) fail('stand 先行条件未进段落');

  if (c.standDuration != null && brief.includes(`${c.standDuration}s`)) pass(`stand 过渡 ${c.standDuration}s 已进段落`);
  else if (c.standDuration != null) fail('stand 过渡时长未进段落');

  let oneshotOk = true;
  for (const a of c.oneShotActions || []) {
    if (!brief.includes(a)) { oneshotOk = false; fail(`oneShot 动作 ${a} 未进段落`); }
  }
  if (oneshotOk && (c.oneShotActions || []).length) pass(`${c.oneShotActions.length} 个 oneShot 动作全部进段落`);

  if (c.minIntervalBetweenActions != null && brief.includes(`${c.minIntervalBetweenActions}s`)) {
    pass(`相邻动作最小间隔 ${c.minIntervalBetweenActions}s 已进段落`);
  } else if (c.minIntervalBetweenActions != null) fail('最小间隔未进段落');

  if (c.hitCanInterrupt && /hit/.test(brief)) pass('受击抢拍（hit）口径已进段落');
  else if (c.hitCanInterrupt) fail('受击抢拍口径未进段落');

  let transOk = true;
  for (const t of transitions.explicitTransitions || []) {
    const pair = `${t.from}→${t.to}`;
    if (!brief.includes(pair) || !brief.includes(String(t.duration))) { transOk = false; fail(`过渡对 ${pair} / ${t.duration}s 未进段落`); }
  }
  if (transOk && (transitions.explicitTransitions || []).length) {
    pass(`${transitions.explicitTransitions.length} 条显式过渡全部进段落（时长对账）`);
  }

  let fbOk = true;
  for (const [k, v] of Object.entries(transitions.categoryFallback || {})) {
    if (!brief.includes(`${k}=${v}s`)) { fbOk = false; fail(`类别回退 ${k}=${v}s 未进段落`); }
  }
  if (fbOk && Object.keys(transitions.categoryFallback || {}).length) pass('类别回退表全部进段落');

  const defDur = (transitions._meta && transitions._meta.defaultDuration) || c.defaultTransitionDuration;
  if (defDur != null && brief.includes(String(defDur))) pass(`默认过渡值 ${defDur} 已进段落`);
  else if (defDur != null) fail('默认过渡值未进段落');
}

// ── A3 注册表闭合（oneShot 悬空动作名报项）────────────────
{
  const dangling = (rules.coherence.oneShotActions || []).filter(a => !registry.has(a));
  if (!dangling.length) pass('oneShot 清单全部落在注册表内，无悬空动作名');
  else fail(`oneShot 悬空动作名：${dangling.join(',')}`);
}

// ── B 负向控制 ───────────────────────────────────────────
{
  const copy = (x) => JSON.parse(JSON.stringify(x));

  const noPair = copy(transitions);
  noPair.explicitTransitions = noPair.explicitTransitions.slice(1);
  const dropped = transitions.explicitTransitions[0];
  const b1 = buildCoherenceTransitionsBrief(rules, noPair);
  if (!b1.includes(`${dropped.from}→${dropped.to}`)) pass('副本删一对过渡后段落不带该对');
  else fail('删过渡对后段落仍带出旧对');

  const noOne = copy(rules);
  const droppedAction = noOne.coherence.oneShotActions[0];
  noOne.coherence.oneShotActions = noOne.coherence.oneShotActions.slice(1);
  const b2 = buildCoherenceTransitionsBrief(noOne, transitions);
  const oneshotLine = (b2.split('\n').find(l => l.includes('一次性动作')) || '');
  const listed = oneshotLine.split('/').map(s => s.replace(/[^a-z_]/g, ''));
  if (!listed.includes(droppedAction)) pass('副本删一个 oneShot 后段落不带该动作');
  else fail('删 oneShot 后段落仍带出旧动作');

  const ghost = copy(rules);
  ghost.coherence.oneShotActions.push('ghost_move');
  const ghostDangling = ghost.coherence.oneShotActions.filter(a => !registry.has(a));
  if (ghostDangling.includes('ghost_move')) pass('变异副本悬空动作名被闭合检测器识别');
  else fail('变异副本未识别悬空动作名');

  if (buildCoherenceTransitionsBrief(null, null) === '') pass('两表皆空时段落为空串（零回归：无衔接信息不追加连贯段落）');
  else fail('两表皆空时段落非空');
}

// ── C 无伪造过渡对 ──────────────────────────────────────
{
  const brief = buildCoherenceTransitionsBrief(rules, transitions);
  const known = new Set((transitions.explicitTransitions || []).map(t => `${t.from}→${t.to}`));
  // 只扫过渡表行（行内带 `: <时长>s`），排除表头描述行里的字面量 from→to。
  const found = [];
  for (const line of brief.split('\n')) {
    const m = line.match(/([a-z_]+)→([a-z_]+):\s*\d(?:\.\d+)?s/);
    if (m) found.push(`${m[1]}→${m[2]}`);
  }
  const fabricated = found.filter(p => !known.has(p));
  if (!fabricated.length) pass(`段落内 ${found.length} 个过渡对全部来自 transitions.json，无自造对`);
  else fail(`段落出现 transitions.json 外的过渡对：${fabricated.join(',')}`);
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
