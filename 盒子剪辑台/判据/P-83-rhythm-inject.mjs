#!/usr/bin/env node
/**
 * P-83-rhythm-inject — 节奏规则进 A 链背景；dur 区间可对账（第83轮 E1 · W83-1）
 *
 * 守什么：
 *   A1 接线：lib/rule-briefs.mjs 导出 buildRhythmBrief；server.mjs 的 A 链
 *     （1→2 API，handleStoryToStoryboard）systemBackground 数组引用 rhythmBrief；
 *     B/D 本地转换路径不引用该 builder（本地文件不改）。
 *   A2 正向注入：rules.rhythm 各字段值（镜长区间 / 呼吸停顿 / 战斗停顿 / 连招间隔 /
 *     恢复拍 / 禁止项）全部出现在派生段落里，逐条对账，无遗漏。
 *   A3 区间对账：镜长区间上下界解析后与 JSON 一致，下界 ≤ 上界；段落不造 JSON 外的时长。
 *   B 负向控制：内存副本删掉某条停顿/区间值，派生段落必须不再带出该值；rules 为 null 时段落为空串。
 *   C 单一真源：server.mjs 不手抄 rhythm 规则数值（不出现 minShotDuration 等键名与硬编码区间）。
 *
 * 数据现读 js/prompt-kb/rules.json + lib/rule-briefs.mjs + server.mjs 源码；无写死名单。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildRhythmBrief } from '../lib/rule-briefs.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const KB = path.join(ROOT, 'js', 'prompt-kb');
const readJson = (n) => JSON.parse(fs.readFileSync(path.join(KB, n), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const libSrc = fs.readFileSync(path.join(ROOT, 'lib', 'rule-briefs.mjs'), 'utf8');
const rules = readJson('rules.json');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildRhythmBrief === 'function') pass('lib/rule-briefs.mjs 导出 buildRhythmBrief');
  else fail('lib/rule-briefs.mjs 未导出 buildRhythmBrief');

  if (/from '\.\/lib\/rule-briefs\.mjs[^']*'/.test(serverSrc) && /\bbuildRhythmBrief\b/.test(serverSrc)) {
    pass('server.mjs 从 rule-briefs 模块导入 buildRhythmBrief');
  } else fail('server.mjs 未接入 buildRhythmBrief 导入');

  // A 链数组特征：与 nodeLangBrief 同组，段名为 rhythmBrief / templateBrief / whitelistBriefA / errorBriefA
  if (/rhythmBrief\s*,\s*templateBrief\s*,\s*whitelistBriefA\s*,\s*errorBriefA/.test(serverSrc)) {
    pass('A 链 systemBackground 数组引用 rhythmBrief（shot_planning 背景）');
  } else fail('A 链 systemBackground 数组未引用 rhythmBrief');

  // 逆向端点（2→1 / 3→2）不得引用 rhythmBrief
  const reverseBlock = (serverSrc.match(/async function handleStoryboardToStory[\s\S]*?(?=\nasync function )/) || [])[0] || '';
  const backBlock = (serverSrc.match(/async function handleMacroToStoryboard[\s\S]*?(?=\nasync function )/) || [])[0] || '';
  if (!/rhythmBrief/.test(reverseBlock) && !/rhythmBrief/.test(backBlock)) {
    pass('逆向两条本地/API 路径未引用节奏 builder（B/D 现场不改）');
  } else fail('逆向端点混入 rhythmBrief 引用');
}

// ── A2 正向注入对账 ──────────────────────────────────────
{
  const r = rules.rhythm;
  const brief = buildRhythmBrief(rules);
  if (!brief) { fail('节奏段落为空'); }

  const rangeLine = `${r.minShotDuration}–${r.maxShotDuration}`;
  if (brief.includes(rangeLine)) pass(`镜长区间 ${rangeLine} 已进 A 背景段落`);
  else fail(`镜长区间 ${rangeLine} 未进段落`);

  if (brief.includes(`${r.breathingPause[0]}–${r.breathingPause[1]}`)) {
    pass(`呼吸停顿 ${r.breathingPause.join('–')} 已进段落`);
  } else fail('呼吸停顿未进段落');

  if (brief.includes(`${r.combatBreathingPause[0]}–${r.combatBreathingPause[1]}`)) {
    pass(`战斗停顿 ${r.combatBreathingPause.join('–')} 已进段落`);
  } else fail('战斗停顿未进段落');

  if (brief.includes(`约 ${r.comboInterval}s`)) pass(`连招间隔 ${r.comboInterval}s 已进段落`);
  else fail('连招间隔未进段落');

  for (const a of r.recoveryActions || []) {
    if (brief.includes(a)) pass(`恢复拍动作 ${a} 已进段落`);
    else fail(`恢复拍动作 ${a} 未进段落`);
  }

  if (brief.includes(r.forbidden)) pass('禁止连发口径已进段落');
  else fail('禁止连发口径未进段落');
}

// ── A3 区间对账 ───────────────────────────────────────────
{
  const r = rules.rhythm;
  const brief = buildRhythmBrief(rules);
  const m = brief.match(/(\d(?:\.\d+)?)–(\d(?:\.\d+)?)s；IR 镜头 dur/);
  if (!m) { fail('段落未解析出镜长区间行'); }
  else {
    const lo = +m[1], hi = +m[2];
    if (lo <= hi) pass(`区间下界 ≤ 上界（${lo}–${hi}）`);
    else fail(`区间倒置：${lo}–${hi}`);
    if (lo === r.minShotDuration && hi === r.maxShotDuration) pass('区间上下界与 rules.json 一致');
    else fail(`区间值与 rules.json 不符：解析 ${lo}/${hi}，表内 ${r.minShotDuration}/${r.maxShotDuration}`);
  }
}

// ── B 负向控制（内存变异副本）────────────────────────────
{
  const copy = (x) => JSON.parse(JSON.stringify(x));

  const noBreath = copy(rules);
  delete noBreath.rhythm.breathingPause;
  const b1 = buildRhythmBrief(noBreath);
  const breathPair = `${rules.rhythm.breathingPause[0]}–${rules.rhythm.breathingPause[1]}`;
  if (!b1.includes(breathPair)) pass('副本删呼吸停顿后段落不带该区间');
  else fail('删呼吸停滞后段落仍带出旧区间（注入未对账真源）');

  const noRange = copy(rules);
  delete noRange.rhythm.minShotDuration;
  delete noRange.rhythm.maxShotDuration;
  const b2 = buildRhythmBrief(noRange);
  if (!/镜长区间/.test(b2)) pass('副本删镜长区间后段落不再写区间');
  else fail('删区间后段落仍写镜长区间');

  if (buildRhythmBrief(null) === '') pass('rules 为 null 时段落为空串（零回归：无规则条目不追加字符）');
  else fail('rules 为 null 时段落非空');
}

// ── C 单一真源（server.mjs 不手抄节奏数值）────────────────
{
  if (!/minShotDuration|breathingPause|combatBreathingPause|comboInterval/.test(serverSrc)) {
    pass('server.mjs 未手抄 rhythm 键名（数值只从 JSON 派生）');
  } else fail('server.mjs 出现 rhythm 规则键名，存在第二份规则源');

  // lib builder 必须经表字段引用取值，源内出现对应键访问表达式（防把区间写死成字面量）
  if (/r\.minShotDuration/.test(libSrc) && /r\.breathingPause/.test(libSrc)) {
    pass('rule-briefs.mjs 节奏值经表字段引用派生');
  } else fail('rule-briefs.mjs 缺表字段引用，存在硬编码风险');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
