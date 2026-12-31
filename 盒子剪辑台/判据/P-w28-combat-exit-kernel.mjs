#!/usr/bin/env node
/**
 * P-w28-combat-exit-kernel.mjs — WP28-1P / WP28-3P 算法内核与共享战斗出口判据
 * 反假绿设计：所有阈值类断言均带非空性对照（thrownTolerance 收紧后必须变 0；关系必须带真实 nid）。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { W10_WEAPON_PAIR_PRESETS } from '../js/w10-pair-presets.mjs?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import {
  extractCombatFacts,
  extractCombatFactsFromStoryboard,
  parseMacroActionNodes,
  macroNodeOccupancy,
  deriveCombatRelationsFromMacro,
  alignDefenseTimingToContactInMacro,
  findSameTrackOverlaps,
  applyCombatExitPostProcess,
} from '../js/narrative/combat-facts.mjs?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
void ROOT;
const results = [];
const ok = (cond, name, detail = '') => { results.push({ ok: !!cond, name, detail: String(detail || '') }); };

const cn0 = (key) => {
  const m = getActionMeta(key);
  const c = m?.cn;
  return (Array.isArray(c) ? c[0] : c) || key;
};

// A. 17 组武器预设紧凑串词法与归属（不以单组特例代替全集）
const entries = Object.entries(W10_WEAPON_PAIR_PRESETS);
ok(entries.length >= 17, 'A0 武器配对预设真源数量 >= 17', `实得 ${entries.length}`);
let hitCount = 0;
for (const [atk, p] of entries) {
  const line = `A${cn0(atk)}B，B${cn0(p.defaultDefense)}A`;
  const facts = extractCombatFacts(line).facts || [];
  if (facts.some((f) => f.attacker === 'A' && f.defender === 'B' && f.attackAction === atk && f.defenseAction === p.defaultDefense)) hitCount++;
}
ok(hitCount === entries.length, `A1 紧凑串 ${entries.length} 组预设攻防与 A/B 归属 100% 命中`, `${hitCount}/${entries.length}`);

const letterProse = extractCombatFacts('A拔剑踏步刺向沈砚，沈砚横剑格挡').facts || [];
ok(letterProse.some((f) => f.attacker === 'A' && f.defender === 'B'), 'A2 字母角色别名 A 配中文宾语时不把宾语人误判为 A', JSON.stringify(letterProse));

const sbCue = '镜头1 (0-4s)：中景·平视 | 距离3 | （A拔剑、A踏步刺>B、B剑格挡>A） → 固定机位';
const sbFacts = extractCombatFactsFromStoryboard(sbCue);
ok((sbFacts.facts || []).length >= 1, 'A3 无 > 括号或带 > 的 cue 分镜抽取非零事实（storyboardToMacroText 不经无 cue 分支丢失）', `facts=${(sbFacts.facts || []).length}`);

// B. 节点解析轨道隔离与真实占用（face 无 dur 不按 2s、walk 按 path/speed）
const mixedMacro = '[场景]\ntype=plains\n[镜头]\n0: cut type=medium dur=2\n[特效]\n0: flash dur=1\n[人物A]\n0: face target=B\n2: walk path=0,15,0;3,15,0 speed=2\n';
const mNodes = parseMacroActionNodes(mixedMacro);
ok(mNodes.length === 2 && mNodes.every((n) => n.track === 'A'), 'B1 镜头/特效段不串入人物动作轨', JSON.stringify(mNodes.map((n) => `${n.track}:${n.type}`)));
const faceNode = mNodes.find((n) => n.type === 'face');
const walkNode = mNodes.find((n) => n.type === 'walk');
ok(macroNodeOccupancy(faceNode) === 0.2, 'B2 无 dur 的 face 占位为 0.2s 而非 2s', `occ=${macroNodeOccupancy(faceNode)}`);
ok(Math.abs(macroNodeOccupancy(walkNode) - 1.5) < 1e-6, 'B3 无 dur walk 按 path 距离/speed 计算占位（3m/2 = 1.5s）', `occ=${macroNodeOccupancy(walkNode)}`);

// C. 对齐不制造同轨重叠（face 邻接场景）
const busyMacro = '[场景]\ntype=plains\n[人物A]\n0: face target=B\n4.6: thrust_step target=B dur=1.2\n[人物B]\n0.5: face target=A\n2.4: sword_parry target=A dur=1.2\n6.0: wave dur=1\n';
const alignedBusy = alignDefenseTimingToContactInMacro(busyMacro, [{ id: 'f1', attacker: 'A', defender: 'B', attackAction: 'thrust_step', defenseAction: 'sword_parry' }]);
ok(findSameTrackOverlaps(alignedBusy.text).length === 0, 'C1 接触对齐后无同轨非 face 区间重叠', JSON.stringify(findSameTrackOverlaps(alignedBusy.text)));

// D. thrown 容差（0.16s gap 在默认 0.12 之外、thrown 0.25 之内；收紧容差必须为 0 防假绿）
const tFacts = [{ id: 't1', attacker: 'A', defender: 'B', attackAction: 'throw_light', defenseAction: 'catch_return' }];
const tMacro = '[场景]\ntype=plains\n[人物A]\n0.2: throw_light target=B dur=1.6 nid=n001\n[人物B]\n0.53: catch_return target=A dur=1.0 nid=n002\n';
const rThDef = deriveCombatRelationsFromMacro(tMacro, tFacts);
const rThTight = deriveCombatRelationsFromMacro(tMacro, tFacts, { thrownTolerance: 0.1 });
ok(rThDef.relations.length === 1 && rThDef.relations[0].mode === 'thrown', 'D1 thrown 配对 0.16s 接触差能产出关系提案', JSON.stringify(rThDef.relations.map((r) => [r.mode, r.contactGap])));
ok(rThTight.relations.length === 0, 'D2 非空性对照：thrownTolerance=0.1 时同一对必须不产出（证明测试真实消费容差）', `got=${rThTight.relations.length}`);

// E. 本地 1→3 / 2→3 门面出口均产带 nid 的关系且接触差收敛、无重叠
const s13 = story_to_macro('阿梨拔剑踏步刺向沈砚，沈砚横剑格挡。');
ok(s13.ok && (s13.combatRelations || []).length >= 1 && s13.combatRelations.every((r) => r.attackNodeId && r.defenseNodeId) && s13.combatRelations.every((r) => Math.abs(r.contactGap) <= 0.12),
  'E1 本地 1→3 产出带 nid 的 W10 关系且接触差 <=0.12s', JSON.stringify(s13.combatRelations));

const s23 = storyboard_to_macro(sbCue);
ok(s23.ok && (s23.combatRelations || []).length >= 1 && s23.combatRelations.every((r) => r.attackNodeId && r.defenseNodeId),
  'E2 本地 2→3 门面产出带 nid 的 W10 关系', JSON.stringify(s23.combatRelations));
ok(findSameTrackOverlaps(s23.output || '').length === 0, 'E3 本地 2→3 出口无同轨重叠动作', JSON.stringify(findSameTrackOverlaps(s23.output || '')));

const ep = applyCombatExitPostProcess('[场景]\ntype=plains\n[人物A]\n0: thrust_step target=B dur=1.2\n[人物B]\n2.2: sword_parry target=A dur=1.2\n', { storyText: 'A拔剑踏步刺B，B剑格挡A' });
ok(ep.text.includes('target=B') && ep.combatRelations.length >= 1, 'E4 无 nid 裸宏过共享战斗出口后自动补出可绑关系');

// F. WP28-7：浏览器真机暴露的多句散文别名冲突、无介词招式名与 1→2→3 全链路角色串轨
const multiStory = '阿梨拔剑踏步刺向沈砚，沈砚横剑格挡。阿梨虚点变撩，沈砚侧挂拨开。';
const mf = extractCombatFacts(multiStory).facts || [];
ok(mf.length === 2 && mf.every((f) => f.attacker === 'A' && f.defender === 'B'), 'F1 多句专名散文不因别名槽位冲突反转 A/B（两对均 A→B）', JSON.stringify(mf.map((f) => [f.attacker, f.attackAction, f.defender, f.defenseAction])));
const bareLabelF = extractCombatFacts('阿梨虚点变撩，沈砚侧挂拨开。').facts || [];
ok(bareLabelF.length === 1 && bareLabelF[0].attackAction === 'feint_lash' && bareLabelF[0].defenseAction === 'deflect_side',
  'F2 无「向」介词的卡名句（虚点变撩/侧挂拨开）可抽取招式事实', JSON.stringify(bareLabelF));

const s12out = story_to_storyboard(multiStory);
const chain23 = storyboard_to_macro(s12out.output);
const chainNodes = parseMacroActionNodes(chain23.output || '');
const relOkTrack = (chain23.combatRelations || []).every((r) => {
  const an = chainNodes.find((n) => n.nodeId === r.attackNodeId);
  const dn = chainNodes.find((n) => n.nodeId === r.defenseNodeId);
  return an && dn && an.track === 'A' && dn.track === 'B' && an.target === 'B' && dn.target === 'A' && an.type === r.attackAction && dn.type === r.defenseAction;
});
ok(s12out.ok && chain23.ok && (chain23.combatRelations || []).length >= 2 && relOkTrack,
  'F3 真实本地 1→2→3 链路上防守落在 B 轨、进攻落在 A 轨且互指目标（≥2 对，非各打各的）',
  JSON.stringify((chain23.combatRelations || []).map((r) => [r.attackAction, r.defenseAction, r.contactGap])));

const cueSb = '镜头1 (0-6s)：中景 | （A踏步刺>B、B剑格挡>A） → 固定机位';
const prioMacro = '[场景]\ntype=plains\n[人物A]\n4.6: thrust_step target=B dur=1.0 nid=n001\n[人物B]\n4.6: sword_parry target=A dur=1.0 nid=n002\n';
const prioOut = applyCombatExitPostProcess(prioMacro, { storyboardText: cueSb, factsResult: extractCombatFactsFromStoryboard(cueSb) });
ok(prioOut.combatRelations.length === 1 && Math.abs(prioOut.combatRelations[0].contactGap) <= 0.12,
  'F4 分镜显式 cue 优先于摘要散文（避免摘要首名为沈砚导致 A/B 颠倒而漏对齐）', JSON.stringify(prioOut.combatRelations));

const nonCombat = story_to_macro('两人寒暄点头，挥手道别。');
ok(extractCombatFacts('两人寒暄点头，挥手道别。').facts.length === 0 && (nonCombat.combatRelations || []).length === 0,
  'F5 非战斗社交散文不伪造 W10 配对（非空对照负样本）', JSON.stringify(nonCombat.combatRelations));

const pass = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('  x', r.name, r.detail);
console.log(`\nP-w28-combat-exit-kernel: 通过 ${pass} / 失败 ${results.length - pass}`);
console.log(JSON.stringify({ judgment: 'P-w28-combat-exit-kernel', passed: pass, failed: results.length - pass }));
process.exit(pass === results.length ? 0 : 1);
