#!/usr/bin/env node
/**
 * P-story-vocab-check — 故事→分镜（本地）器械·调度注入判据（第87轮）
 *
 * 守什么。
 * story_to_storyboard.js 的确定性后处理有三层新行为，本判据把它们全部变成
 * 机器守卫，并充当 reasoning.selfCheck 的第一个消费方（反思审查确认此前
 * 自检信号全仓零读取——警告再多也无人看见，属断链）：
 *
 *   A 攻守分档 —— stance pattern 计数（cinematic-grammar ACTION_LEXICON ×
 *     registry getActionMeta().stance，两表现算）能区分攻势/守势文本。
 *     含第87轮反思修正的回归用例：纯守文本（不含战/斗等基调门关键词）
 *     必须落「战斗·守势」——修正前它漏落默认档。
 *   B 输出自检 —— 标准产物的 selfCheck 必须零警告；shotLines>0；
 *     器械/调度命中数与镜头行数一致。
 *   C 词表判别力 —— 攻/守 pattern 表非空，且每条 pattern 的首个候选词
 *     能被自身命中（防 pattern 表被改坏后判据恒绿）。
 *
 * 数据来源：现跑产品函数 + 现读两张冻结表。无写死期望文本。
 *
 * 用法：node 判据/P-story-vocab-check.mjs
 */
import path from 'node:path';
import { ACTION_LEXICON } from '../js/cinematic-grammar.js?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

let pass = 0, fail = 0;
const lines = [];
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail));
         if (detail && detail.stack) lines.push(detail.stack.split('\n').slice(0, 4).join('\n')); }
}
function tiers(r) { return (r.reasoning && r.reasoning.vocab || []).map(v => v.tier); }
function selfCheck(r) { return r.reasoning && r.reasoning.selfCheck; }

lines.push('【A 攻守分档】');
// A1 攻势文本：攻词（直刺系）命中多于守词 → 战斗·攻势
const atk = story_to_storyboard('战士踏步刺向敌人要害，横斩连击，攻势如潮');
ok(atk.ok === true && tiers(atk).length > 0 && tiers(atk).every(t => t === '战斗·攻势'),
  'A1 攻势文本全镜头落「战斗·攻势」档', `实际 tiers=${JSON.stringify(tiers(atk))}`);

// A2 守势文本：守词（格挡/挂剑/低截）命中多于攻词 → 战斗·守势
const def = story_to_storyboard('敌人猛攻而来，战士上架格挡、侧身挂剑化解，随后低截稳住阵脚');
ok(def.ok === true && tiers(def).length > 0 && tiers(def).every(t => t === '战斗·守势'),
  'A2 守势文本全镜头落「战斗·守势」档', `实际 tiers=${JSON.stringify(tiers(def))}`);

// A3 盲区回归（第87轮反思修正）：纯守文本不含战斗基调门关键词，仍须落守势档
const pure = story_to_storyboard('他拔剑格挡防御，滚地闪避袭来的飞掷');
ok(tiers(pure).length > 0 && tiers(pure).every(t => t === '战斗·守势'),
  'A3 纯守文本（无基调门关键词）落「战斗·守势」——门控盲区不复发',
  `实际 tiers=${JSON.stringify(tiers(pure))}`);

// A4 逐行判定：战斗故事夹登场句，登场镜头行落「登场」档（不再全篇一档）
const mix = story_to_storyboard('大战爆发，两军对峙厮杀。远方援军到达战场。双方继续缠斗');
const mixTiers = tiers(mix);
ok(mixTiers.some(t => t === '登场') && mixTiers.some(t => t.startsWith('战斗')),
  'A4 混排故事逐行判定：登场行与战斗行各落各档',
  `实际 tiers=${JSON.stringify(mixTiers)}`);

lines.push('');
lines.push('【B 输出自检（reasoning.selfCheck 的首个消费方）】');
ok(!!selfCheck(atk) && selfCheck(atk).shotLines > 0,
  'B1 产物 reasoning 携带 selfCheck 且 shotLines>0', `实际 ${JSON.stringify(selfCheck(atk))}`);
ok(selfCheck(atk).warnings.length === 0 && selfCheck(def).warnings.length === 0,
  'B2 标准产物自检零警告',
  `实际 攻=${JSON.stringify(selfCheck(atk).warnings)} 守=${JSON.stringify(selfCheck(def).warnings)}`);
ok(selfCheck(atk).supportOk === selfCheck(atk).shotLines
  && selfCheck(atk).relationOk === selfCheck(atk).shotLines,
  'B3 器械/调度命中数与镜头行数一致（逐行可被下游词表取到）',
  `实际 support=${selfCheck(atk).supportOk}/${selfCheck(atk).shotLines} relation=${selfCheck(atk).relationOk}/${selfCheck(atk).shotLines}`);

lines.push('');
lines.push('【C 词表判别力（防 pattern 表改坏后恒绿）】');
const atkEntries = ACTION_LEXICON.filter(e => { const m = getActionMeta(e.anchor); return m && m.stance === 'attack'; });
const defEntries = ACTION_LEXICON.filter(e => { const m = getActionMeta(e.anchor); return m && m.stance === 'defense'; });
ok(atkEntries.length >= 10 && defEntries.length >= 10,
  'C1 攻/守 pattern 表各 ≥10 条（表被清空则本判据与产品同时失明）',
  `实际 攻=${atkEntries.length} 守=${defEntries.length}`);
let selfMatchBroken = [];
for (const e of [...atkEntries, ...defEntries]) {
  const firstAlt = e.pattern.source.split('|')[0].replace(/^[^(]*/, (s) => s);
  try { if (!e.pattern.test(firstAlt)) selfMatchBroken.push(e.anchor); } catch { selfMatchBroken.push(e.anchor); }
}
ok(selfMatchBroken.length === 0,
  'C2 每条 stance pattern 的首个候选词能被自身命中（自洽）',
  `破坏条目: ${selfMatchBroken.join(',') || '无'}`);

lines.push('');
lines.push(`合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  lines.push('');
  lines.push('★ 修复指引：A 类红 → 查 story_to_storyboard.js _detectCinematicVocab/_detectStanceLean；');
  lines.push('  B 类红 → 查 _selfCheckStoryboard 与注入位置；C 类红 → 查两张冻结表本身，禁改本判据迁就。');
}
process.exitCode = fail > 0 ? 1 : 0;
console.log(lines.join('\n'));
