#!/usr/bin/env node
/**
 * P-83-templates-anchor — 骨架节拍可追溯；动作链单一真源（第83轮 E1 · W83-3）
 *
 * 守什么：
 *   A1 接线：buildTemplateBrief 导出；A 链 systemBackground 数组引用 templateBrief。
 *   A2 节拍对齐：每个场景默认模板的 beats 数组顺序与段落「拍1…拍N」一一对应，
 *     拍号连续、拍内 action/function/动作池可回溯到 beats 条目；骨架只作参考，
 *     段落带「文本明确偏离以文本为准」口径。
 *   A3 动作链单一真源：templates.actionChains 全量计数现读 JSON；triggerScenes 命中
 *     当前场景的链才进该场景段落；链内动作名落在注册表内（悬空报项）；server.mjs 不硬编码链名。
 *   B 负向控制：副本删一个 beat 动作池项 → 段落不带该项；删一条链 → 段落不带该链；
 *     链内塞假动作 → 注册表闭合检测器报。
 *   C 零回归：未知场景键 / templates 为 null → 段落空串。
 *
 * 数据现读 templates.json / scenes.json / node-registry；无写死名单。sideEffect none 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildTemplateBrief } from '../lib/rule-briefs.mjs?v=202612292140';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const KB = path.join(ROOT, 'js', 'prompt-kb');
const readJson = (n) => JSON.parse(fs.readFileSync(path.join(KB, n), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const templates = readJson('templates.json');
const scenes = readJson('scenes.json');
const registry = new Set(ACTION_TYPE_KEYS);

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildTemplateBrief === 'function') pass('lib 导出 buildTemplateBrief');
  else fail('lib 未导出 buildTemplateBrief');
  if (/templateBrief\s*,\s*whitelistBriefA/.test(serverSrc)) pass('A 链数组引用 templateBrief');
  else fail('A 链数组未引用 templateBrief');
}

// ── A2 节拍编号与 beats 数组对齐 ───────────────────────────
{
  let scenesChecked = 0;
  for (const [sceneType, scene] of Object.entries(scenes)) {
    const tpl = templates[scene.defaultTemplate];
    if (!tpl || !Array.isArray(tpl.beats)) continue;
    scenesChecked++;
    const brief = buildTemplateBrief(scenes, templates, sceneType);
    const beatLines = brief.split('\n').filter(l => /^\s*拍\d+/.test(l));
    if (beatLines.length !== tpl.beats.length) {
      fail(`${sceneType} 骨架：段落 ${beatLines.length} 拍 ≠ beats 数组 ${tpl.beats.length} 拍`);
      continue;
    }
    let aligned = true;
    tpl.beats.forEach((b, i) => {
      const line = beatLines[i];
      const expectNo = `拍${i + 1}`;
      if (!line.startsWith('  ' + expectNo)) { aligned = false; fail(`${sceneType} 拍号错位：期望 ${expectNo}`); }
      if (b.action && !line.includes(b.action)) { aligned = false; fail(`${sceneType} ${expectNo} 动作 ${b.action} 不可回溯`); }
      if (b.function && !line.includes(b.function)) { aligned = false; fail(`${sceneType} ${expectNo} 功能 ${b.function} 不可回溯`); }
      for (const a of b.allowedActions || []) {
        if (!line.includes(a)) { aligned = false; fail(`${sceneType} ${expectNo} 动作池缺 ${a}`); }
      }
    });
    if (aligned) pass(`${sceneType} 骨架 ${tpl.beats.length} 拍编号与 beats 数组对齐、可回溯`);
  }
  if (!scenesChecked) fail('没有任何场景挂载默认模板');

  const sample = buildTemplateBrief(scenes, templates, 'fight');
  if (/以文本为准/.test(sample)) pass('段落带「文本明确偏离骨架以文本为准」口径');
  else fail('骨架参考口径缺失（可能被改成强制套拍）');
}

// ── A3 动作链单一真源 + 注册表闭合 ─────────────────────────
{
  const chains = templates.actionChains || {};
  const chainCount = Object.keys(chains).length;
  if (chainCount >= 1) pass(`actionChains 计数现读 JSON：${chainCount} 条`);
  else fail('actionChains 为空');

  let dangling = [];
  for (const c of Object.values(chains)) {
    dangling = dangling.concat((c.sequence || []).filter(a => !registry.has(a)));
  }
  if (!dangling.length) pass('动作链 sequence 全部落在注册表内，无悬空动作名');
  else fail(`动作链悬空动作名：${[...new Set(dangling)].join(',')}`);

  const fightBrief = buildTemplateBrief(scenes, templates, 'fight');
  const fightChains = Object.entries(chains).filter(([, c]) =>
    Array.isArray(c.triggerScenes) && c.triggerScenes.includes('fight'));
  let chainOk = true;
  for (const [chainKey, c] of fightChains) {
    if (!fightBrief.includes(chainKey)) { chainOk = false; fail(`战斗场景段落缺动作链 ${chainKey}`); }
    for (const a of c.sequence) if (!fightBrief.includes(a)) { chainOk = false; fail(`动作链 ${chainKey} 缺动作 ${a}`); }
  }
  if (chainOk) pass(`fight 场景命中 ${fightChains.length} 条动作链，链键与链序可回溯`);

  // server.mjs 不得手抄链名清单（单一真源在 templates.json）
  const chainNames = Object.keys(chains);
  const hardInServer = chainNames.filter(n => serverSrc.includes(n));
  if (!hardInServer.length) pass('server.mjs 未硬编码动作链名');
  else fail(`server.mjs 硬编码动作链名：${hardInServer.join(',')}`);
}

// ── B 负向控制 ───────────────────────────────────────────
{
  const copy = (x) => JSON.parse(JSON.stringify(x));

  const noPool = copy(templates);
  const fightTpl = noPool[scenes.fight.defaultTemplate];
  const droppedPool = fightTpl.beats[2].allowedActions[0];
  fightTpl.beats[2].allowedActions = fightTpl.beats[2].allowedActions.slice(1);
  const b1 = buildTemplateBrief(scenes, noPool, 'fight');
  const beatLine3 = (b1.split('\n').filter(l => /^\s*拍\d+/.test(l)))[2] || '';
  if (!beatLine3.includes(droppedPool)) pass('副本删 beat 动作池项后该拍不带该项');
  else fail('删动作池项后该拍仍带出旧动作');

  const noChain = copy(templates);
  const firstChainKey = Object.keys(noChain.actionChains)[0];
  delete noChain.actionChains[firstChainKey];
  const b2 = buildTemplateBrief(scenes, noChain, 'fight');
  if (!b2.includes(firstChainKey)) pass('副本删一条动作链后段落不带该链键');
  else fail('删动作链后段落仍带出旧链键');

  const ghost = copy(templates);
  ghost.actionChains[Object.keys(ghost.actionChains)[0]].sequence.push('ghost_move');
  const ghostSeq = Object.values(ghost.actionChains)[0].sequence.filter(a => !registry.has(a));
  if (ghostSeq.includes('ghost_move')) pass('变异副本链内假动作被闭合检测器识别');
  else fail('变异副本未识别链内悬空动作');
}

// ── C 零回归 ─────────────────────────────────────────────
{
  if (buildTemplateBrief(scenes, templates, '__nope__') === '') pass('未知场景键段落为空串');
  else fail('未知场景键段落非空');
  if (buildTemplateBrief(scenes, null, 'fight') === '') pass('templates 为 null 时段落空串');
  else fail('templates 为 null 时段落非空');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
