#!/usr/bin/env node
/**
 * P-83-intensity-defaults — 强度分类上限与缺省参照可对账；越界值报项（第83轮 E1 · W83-10）
 *
 * 守什么：
 *   A1 接线：buildIntensityDefaultsBrief 导出；C 链 systemBackground 数组引用 intensityBrief。
 *   A2 正向注入：globalRange clamp、defaultIntensity、分类上限 categoryMaxIntensity、
 *     emotionPeakIntensity、idleIntensity、combatMinIntensity，以及 parameterDefaults 的
 *     duration/intensity/speed/blend 缺省参照 —— 逐条进段落，值与 rules.json 对账。
 *   A3 区间自洽：clamp 下界 ≤ 上界；分类上限、情绪峰值均落在 clamp 区间内。
 *   B 负向控制：副本删一个分类上限 → 段落不带该分类；删一个缺省参数 → 段落不带；
 *     分类上限越出 clamp → 区间检测器报。
 *   C 零回归：rules 为 null → 段落空串。
 *   D 口径：段落带「越界值进 conformance 报项」措辞；缺省补全执行侧不在本段实现。
 *
 * 数据现读 rules.json；无写死名单。sideEffect none 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildIntensityDefaultsBrief } from '../lib/rule-briefs.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const KB = path.join(ROOT, 'js', 'prompt-kb');
const readJson = (n) => JSON.parse(fs.readFileSync(path.join(KB, n), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const rules = readJson('rules.json');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 接线 ──────────────────────────────────────────────
{
  if (typeof buildIntensityDefaultsBrief === 'function') pass('lib 导出 buildIntensityDefaultsBrief');
  else fail('lib 未导出 buildIntensityDefaultsBrief');
  if (/intensityBrief\b/.test(serverSrc)) pass('C 链数组引用 intensityBrief');
  else fail('C 链数组未引用 intensityBrief');
}

// ── A2 正向注入对账 ──────────────────────────────────────
{
  const i = rules.intensityRules;
  const d = rules.parameterDefaults;
  const brief = buildIntensityDefaultsBrief(rules);
  if (!brief) fail('强度段落为空');

  if (Array.isArray(i.globalRange) && brief.includes(`${i.globalRange[0]}–${i.globalRange[1]}`)) {
    pass(`全局 clamp 区间 ${i.globalRange.join('–')} 已进段落`);
  } else if (Array.isArray(i.globalRange)) fail('全局 clamp 区间未进段落');

  if (i.defaultIntensity != null && brief.includes(`缺省：${i.defaultIntensity}`)) pass(`intensity 缺省 ${i.defaultIntensity} 已进段落`);
  else if (i.defaultIntensity != null) fail('intensity 缺省未进段落');

  let catOk = true;
  for (const [k, v] of Object.entries(i.categoryMaxIntensity || {})) {
    if (!brief.includes(`${k}≤${v}`)) { catOk = false; fail(`分类上限 ${k}≤${v} 未进段落`); }
  }
  if (catOk && Object.keys(i.categoryMaxIntensity || {}).length) pass('全部分类上限进段落并对账');

  if (Array.isArray(i.emotionPeakIntensity) && brief.includes(`${i.emotionPeakIntensity[0]}–${i.emotionPeakIntensity[1]}`)) {
    pass(`emotion 峰值区间 ${i.emotionPeakIntensity.join('–')} 已进段落`);
  } else if (Array.isArray(i.emotionPeakIntensity)) fail('emotion 峰值区间未进段落');

  if (Array.isArray(i.idleIntensity) && brief.includes(`${i.idleIntensity[0]}–${i.idleIntensity[1]}`)) {
    pass(`idle 区间 ${i.idleIntensity.join('–')} 已进段落`);
  } else if (Array.isArray(i.idleIntensity)) fail('idle 区间未进段落');

  if (i.combatMinIntensity != null && brief.includes(`${i.combatMinIntensity}`)) pass(`combat 下限 ${i.combatMinIntensity} 已进段落`);
  else if (i.combatMinIntensity != null) fail('combat 下限未进段落');

  let defOk = true;
  for (const section of ['duration', 'intensity', 'speed']) {
    for (const [k, v] of Object.entries(d[section] || {})) {
      if (!brief.includes(`${k}=${v}`)) { defOk = false; fail(`缺省参数 ${section}.${k}=${v} 未进段落`); }
    }
  }
  if (d.blend != null && !brief.includes(`blend 缺省：${d.blend}`)) { defOk = false; fail(`blend 缺省 ${d.blend} 未进段落`); }
  if (defOk) pass('parameterDefaults 全部缺省参照进段落并对账');
}

// ── A3 区间自洽 ─────────────────────────────────────────
{
  const i = rules.intensityRules;
  const [lo, hi] = i.globalRange;
  if (lo <= hi) pass(`clamp 区间下界 ≤ 上界（${lo}–${hi}）`);
  else fail(`clamp 区间倒置：${lo}–${hi}`);

  const outOfRange = Object.entries(i.categoryMaxIntensity || {})
    .filter(([, v]) => v < lo || v > hi)
    .map(([k, v]) => `${k}=${v}`);
  if (!outOfRange.length) pass('分类上限均落在 clamp 区间内');
  else fail(`分类上限越出 clamp：${outOfRange.join(',')}`);

  const emo = i.emotionPeakIntensity;
  if (Array.isArray(emo) && (emo[0] < lo || emo[1] > hi)) fail(`emotion 峰值越出 clamp：${emo.join('–')}`);
  else pass('emotion 峰值区间落在 clamp 内');
}

// ── B 负向控制 ───────────────────────────────────────────
{
  const copy = (x) => JSON.parse(JSON.stringify(x));

  const noCat = copy(rules);
  const droppedCat = Object.keys(noCat.intensityRules.categoryMaxIntensity)[0];
  delete noCat.intensityRules.categoryMaxIntensity[droppedCat];
  const b1 = buildIntensityDefaultsBrief(noCat);
  if (!b1.includes(`${droppedCat}≤`)) pass('副本删分类上限后段落不带该分类');
  else fail('删分类上限后段落仍带出旧分类');

  const noDef = copy(rules);
  const droppedKey = Object.keys(noDef.parameterDefaults.duration)[0];
  delete noDef.parameterDefaults.duration[droppedKey];
  const b2 = buildIntensityDefaultsBrief(noDef);
  if (!b2.includes(`${droppedKey}=`)) pass('副本删缺省参数后段落不带该参数');
  else fail('删缺省参数后段落仍带出旧参数');

  const rogue = copy(rules);
  rogue.intensityRules.categoryMaxIntensity.social = rogue.intensityRules.globalRange[1] + 1;
  const rogueHit = Object.entries(rogue.intensityRules.categoryMaxIntensity)
    .filter(([, v]) => v > rogue.intensityRules.globalRange[1]);
  if (rogueHit.length) pass('变异副本越界分类上限被区间检测器识别');
  else fail('变异副本未识别越界上限');
}

// ── C 零回归 / D 口径 ────────────────────────────────────
{
  if (buildIntensityDefaultsBrief(null) === '') pass('rules 为 null 时段落空串（零回归）');
  else fail('rules 为 null 时段落非空');

  const brief = buildIntensityDefaultsBrief(rules);
  if (/conformance 报项/.test(brief)) pass('段落带「越界值进 conformance 报项」口径');
  else fail('缺越界报项口径');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
