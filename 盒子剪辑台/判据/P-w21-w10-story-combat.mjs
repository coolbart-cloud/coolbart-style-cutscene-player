#!/usr/bin/env node
/**
 * P-w21-w10-story-combat.mjs — WP21-W10-4 上游显式攻守事实 → W10 关系生成验收
 *
 * 覆盖：
 * A. 显式武器攻子句（阿梨持剑刺向沈砚，沈砚横剑格挡）→ 合法攻/防动作、A/B 归属、combatRelations、接近 walk、接触对齐；
 * B. 歧义文本（两人交锋…无明确招式）→ 不伪造 W10 关系，保留旧通用兜底并标 combat-facts-ambiguous；
 * C. 显式招式 + 笼统交锋上下文 → 仍只对明确子句生成，并标 ambiguous-context；
 * D. 播放器落地：已有节点 bindCombatNodes → edge/预检（接触 base 2m 在有效范围）/UI 行/撤销/重做/保存重开；
 * E. 桥协议透传 + 源码接线守卫 + 手动配对底座兼容。
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const { story_to_macro } = await imp('js/converters/local/story_to_macro.js');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { getCombatState, undoLastCombatPair, redoLastCombatPair, bindCombatNodes, applyCombatPair } = await imp('js/combat-pair-service.mjs');
const { collectBridgeRows, renderPanelHtml } = await imp('js/w10-combat-ui.mjs');
const cf = await imp('js/narrative/combat-facts.mjs');
const { buildCutPlayerImportMessage } = await imp('js/cut-player-bridge-protocol.mjs');

let passed = 0;
let failed = 0;
function ok(cond, label, detail = '') {
  if (cond) { passed += 1; console.log(`PASS ${label}`); }
  else { failed += 1; console.error(`FAIL ${label}${detail ? ' — ' + detail : ''}`); }
}

// ── A. 显式武器攻防样本 ─────────────────────────────────────────────
const STORY = '阿梨持剑刺向沈砚，沈砚横剑格挡。';
const r = story_to_macro(STORY);
// WP33 合同迁移（WP31-S4 / WP32-3 原设计 insertWalkCard:false 默认 + 自然模块时长合同）：
//   旧 SC-02/03/04/05/10 把“默认向分镜与宏自动塞入双方 walk 并把攻击推到 2.7、parry dur 压成 2.0”当成默认合同；
//   WP33 起默认不自动塞接近 walk、不改自然模块时长，超距未接近由诊断如实告警；显式 approach/insertWalkCard 仍可补 walk。
const cfCore = await import('../js/narrative/combat-facts.mjs?v=202612292140');
const pairTokensDefault = cfCore.buildCombatCueTokens(cfCore.extractCombatFacts(STORY).facts[0], { approach: false });
const pairTokensOptIn = cfCore.buildCombatCueTokens(cfCore.extractCombatFacts(STORY).facts[0], { approach: true });
ok(r.ok === true && (r.output || '').trim().length > 0, 'W21-SC-01 显式攻防故事本地转宏成功', JSON.stringify(r.errors || []));
ok(/（A踏步刺>B、B剑格挡>A）/.test(r.intermediate || '') && !/（A行走、B行走/.test(r.intermediate || ''),
  'W21-SC-02 分镜渲染带稳定结构化攻守清单（默认不伪造接近 walk token）', (r.intermediate || '').split('\n')[0]);
ok(!/\bwalk\b/.test(r.output.split('[镜头]')[0]) && pairTokensDefault.join(',') === 'A踏步刺>B,B剑格挡>A' && pairTokensOptIn.includes('A行走'),
  'W21-SC-03 默认 insertWalkCard:false 不自动插 walk；显式 approach:true 仍生成接近 walk token');
ok(/^\d+\.\d+: thrust_step dur=1\.4[^\n]*target=B/m.test(r.output), 'W21-SC-04 攻击方 A 落 thrust_step target=B 且保留模块自然时长 dur=1.4', r.output.split('[镜头]')[0]);
ok(/^\d+(?:\.\d+)?: sword_parry dur=2\.5[^\n]*target=A/m.test(r.output), 'W21-SC-05 防守方 B 落 sword_parry target=A 且保留模块自然时长 dur=2.5（不压短为 2.0）', r.output.split('[镜头]')[0]);
const aSection = (r.output.split('[镜头]')[0].match(/\[人物A\][\s\S]*?(?=\n\[人物B\])/) || [''])[0];
ok(!/sword_parry/.test(aSection), 'W21-SC-06 A 不再被误写成 sword_parry', aSection);
ok(Array.isArray(r.combatRelations) && r.combatRelations.length === 1, 'W21-SC-07 转换结果产出 1 条 combatRelations');
const rel = r.combatRelations?.[0] || {};
ok(rel.attacker === 'A' && rel.defender === 'B' && rel.attackAction === 'thrust_step' && rel.defenseAction === 'sword_parry',
  'W21-SC-08 关系字段稳定：A 攻 thrust_step → B 守 sword_parry', JSON.stringify(rel));
ok(rel.contactGap != null && rel.contactGap <= 0.12, 'W21-SC-09 攻防接触时差 ≤ 0.12s', String(rel.contactGap));
ok(r.combatDiagnostics?.approachWalkSatisfied === false && r.combatWarnings?.some((w) => w.code === 'combat-approach-walk-missing')
  && r.combatRelations.length === 1,
  'W21-SC-10 8m 出生点默认无接近 walk 时如实给出超距诊断（approachWalkSatisfied=false）但关系本身落成', JSON.stringify(r.combatWarnings));
ok(r.combatFacts?.factCount === 1 && r.combatFacts?.ambiguous === false, 'W21-SC-11 combatFacts 诊断摘要正确', JSON.stringify(r.combatFacts));

// ── B. 歧义文本（无明确招式）不伪造 W10 关系，保留旧通用兜底 ─────────
const AMB = '两人交锋，拳脚相向，激烈打斗。';
const amb = story_to_macro(AMB);
ok(amb.ok === true && /attack/.test(amb.output || '') && !/thrust_step|sword_parry/.test(amb.output || ''),
  'W21-SC-12 歧义文本保留旧通用 attack 兜底，不伪造武器攻防动作', amb.output?.split('[镜头]')[0]);
ok((amb.combatRelations || []).length === 0 && amb.combatFacts?.ambiguous === true && amb.combatFacts?.ambiguousOnly === true,
  'W21-SC-13 歧义文本 combatRelations=0 且 diagnostic ambiguous/ambiguousOnly');
ok((amb.combatWarnings || []).some((w) => w.code === 'combat-facts-ambiguous'), 'W21-SC-14 歧义文本带 combat-facts-ambiguous 诊断码', JSON.stringify(amb.combatWarnings));

// ── C. 明确招式 + 笼统交锋上下文 ─────────────────────────────────────
const CTX = '两人交锋，阿梨持剑刺向沈砚，沈砚横剑格挡。';
const ctx = story_to_macro(CTX);
ok((ctx.combatRelations || []).length === 1 && (ctx.combatWarnings || []).some((w) => w.code === 'combat-facts-ambiguous-context'),
  'W21-SC-15 歧义上下文+明确招式：只对明确子句生成 1 条关系并标 ambiguous-context', JSON.stringify(ctx.combatWarnings));
ok((ctx.combatRelations?.[0]?.attackAction === 'thrust_step' && ctx.combatRelations?.[0]?.defenseAction === 'sword_parry'), 'W21-SC-16 歧义上下文样本仍正确归属 A/B 攻防');

// ── 派生目录/变体归一（不写死单例） ─────────────────────────────────
const atkCat = cf.buildWeaponAttackCatalog();
const defCat = cf.buildWeaponDefenseCatalog();
ok(atkCat.length > 1 && defCat.length > 1 && atkCat.every((e) => e.meta.stance === 'attack') && defCat.every((e) => e.meta.stance === 'defense'),
  'W21-SC-17 攻/防动作目录由 node-registry stance/weapon 元数据派生', `attack=${atkCat.length}, defense=${defCat.length}`);
ok(cf.resolveDefenseActionFromText('挥剑格挡')?.actionId === 'sword_parry' && cf.resolveDefenseActionFromText('举剑格挡')?.actionId === 'sword_parry',
  'W21-SC-18 防守修饰变体（挥剑/举剑格挡）受控归一到 sword_parry');
ok(cf.resolveAttackActionFromText('持剑劈向')?.actionId === 'overhead_swing' && cf.resolveAttackActionFromText('横扫')?.actionId === 'sweep_cut',
  'W21-SC-19 攻击动词族（劈→overhead_swing / 横扫→sweep_cut）从目录得分选出');

// ── D. 播放器落地：已有节点绑定、预检、UI、撤销、重做、保存重开 ──────
const { player } = createHeadlessCutPlayer();
player.importMacroLanguage(r.output);
const tracksById = Object.fromEntries((player.tracks || []).map((t) => [String(t.id), t]));
const aAtk = (tracksById.A?.nodes || []).find((n) => n.type === 'thrust_step');
const bDef = (tracksById.B?.nodes || []).find((n) => n.type === 'sword_parry');
ok(!!aAtk?.id && !!bDef?.id && aAtk.target === 'B' && bDef.target === 'A', 'W21-SC-20 导入后 A 轨 thrust_step→B、B 轨 sword_parry→A 节点存在');
// 模拟回放采样：接触时刻 A 走过 -4→-1、B 走过 4→1，base 位置 (-1,15,0)/(1,15,0) 间距 2m
const resolverAtContact = (arg) => { const trackId = typeof arg === 'string' ? arg : arg?.trackId; return String(trackId) === 'A' ? { x: -1, y: 15, z: 0 } : { x: 1, y: 15, z: 0 }; };
const applied = player.applyCombatRelationsFromProposal(r.combatRelations, { positionResolver: resolverAtContact });
ok(applied.applied.length === 1 && applied.skipped.length === 0, 'W21-SC-21 播放器按 type+target+time 匹配已有节点并绑定（不新增动作节点）', JSON.stringify(applied));
const edge = getCombatState(player).edges[0];
ok(edge && edge.attackNodeId === aAtk.id && edge.defenseNodeId === bDef.id && edge.metadata?.source === 'story-combat-facts',
  'W21-SC-22 W10 edge 端点正确且记录 story-combat-facts 来源', JSON.stringify(edge));
const feas = applied.applied[0]?.feasibility || {};
ok(feas.status === 'ok', 'W21-SC-23 接触时 base 2m 在有效范围/允许修正内（预检 ok，不出现 8 格拉到 1.6）', JSON.stringify(feas));
ok(edge && edge.distance === 1.6 && edge.distancePreset === 'single' && edge.engagementMode === 'melee_weapon',
  'W21-SC-24 edge 距离/预设/交战档案来自 W10 底座', JSON.stringify({ d: edge?.distance, p: edge?.distancePreset, m: edge?.engagementMode }));
const rows = collectBridgeRows(player);
ok(Array.isArray(rows) && rows.length === 1 && rows[0].edgeId === edge.id, 'W21-SC-25 W10 UI 面板行可见该 edge', JSON.stringify(rows));
const panelHtml = renderPanelHtml(player, {}, { contactAt: 2, distancePreset: 'single' });
ok(typeof panelHtml === 'string' && panelHtml.includes(edge.id), 'W21-SC-26 面板 HTML 渲染出该 edge 行');
const u = undoLastCombatPair(player);
const afterUndo = getCombatState(player).edges.length;
const rd = redoLastCombatPair(player);
ok(u.ok === true && afterUndo === 0, 'W21-SC-27 撤销回到 0 条 edge');
ok(rd.ok === true && getCombatState(player).edges.length === 1, 'W21-SC-28 重做恢复 1 条 edge');
const doc = player.exportProjectDocument({ name: 'w21-story-combat' });
ok(doc.sidecar?.w10Combat?.edges?.length === 1, 'W21-SC-29 工程导出 sidecar 保留 W10 edge');
const { player: reopened } = createHeadlessCutPlayer(doc);
const reEdge = getCombatState(reopened).edges[0];
ok(getCombatState(reopened).edges.length === 1 && reEdge?.metadata?.source === 'story-combat-facts' && reEdge?.distancePreset === 'single',
  'W21-SC-30 保存重开后 edge/来源/预设保留', JSON.stringify(reEdge));

// 幂等：同关系重复落地不产生第二条 edge
const again = reopened.applyCombatRelationsFromProposal(r.combatRelations, { positionResolver: resolverAtContact });
ok(again.applied.length === 1 && again.applied[0].alreadyBound === true && getCombatState(reopened).edges.length === 1,
  'W21-SC-31 重复投递同一关系幂等（alreadyBound，不产生重复 edge）', JSON.stringify(again));
// 匹配失败不胡乱绑定
const miss = player.applyCombatRelationsFromProposal([{ attacker: 'A', defender: 'B', attackAction: 'overhead_swing', defenseAction: 'sword_parry', attackTime: 99, defenseTime: 99 }]);
ok(miss.applied.length === 0 && miss.skipped.length === 1 && miss.skipped[0].code === 'combat-relation-node-unmatched' && getCombatState(player).edges.length === 1,
  'W21-SC-32 无匹配节点时跳过并给诊断，不产生错配 edge');

// ── E. 桥协议透传、API 分镜补偿、源码接线、手动配对兼容 ─────────────
const msgWith = buildCutPlayerImportMessage({ text: r.output, combatRelations: r.combatRelations, play: true }).message;
ok(Array.isArray(msgWith.combatRelations) && msgWith.combatRelations.length === 1 && Array.isArray(msgWith.projectDocument?.combatRelations),
  'W21-SC-33 桥协议把 combatRelations 随 projectDocument/消息透传');
const msgOld = buildCutPlayerImportMessage({ text: 'x', play: true }).message;
ok(!('combatRelations' in msgOld) && msgOld.projectDocument && !('combatRelations' in msgOld.projectDocument),
  'W21-SC-34 无 combatRelations 时旧消息体不变（兼容）');
const sbFacts = cf.extractCombatFactsFromStoryboard(r.intermediate || '');
const sbDiag = cf.buildCombatConversionDiagnostics('', r.output, { factsResult: sbFacts });
ok(sbDiag.combatRelations.length === 1 && sbDiag.combatRelations[0].attackAction === 'thrust_step',
  'W21-SC-35 2→3 分镜补偿入口（无故事原文）能从结构化清单反推同一条关系', JSON.stringify(sbDiag.combatFacts));
const gameSrc = readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const htmlSrc = readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const playerSrc = readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
ok(gameSrc.includes('_lastCombatHandoff') && gameSrc.includes('combatRelations') && htmlSrc.includes('applyCombatRelationsFromProposal'),
  'W21-SC-36 主页保存转换提案 → 播放器导入消息自动落地的接线存在');
ok(playerSrc.includes('applyCombatRelationsFromProposal') && playerSrc.includes('bindCombatNodes') && !/function\s+trackPositionAt\s*\(/.test(playerSrc),
  'W21-SC-37 播放器复用 bindCombatNodes 服务，未新建位置采样/运动引擎');
// 手动配对底座仍可用（不回归）
const { player: manual } = createHeadlessCutPlayer();
manual.addTrack('hero', [-4, 0, 0]);
manual.addTrack('hero', [4, 0, 0]);
const pair = applyCombatPair(manual, { attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'sword_parry', contactAt: 2, distance: 1.6 });
ok(pair.ok === true && getCombatState(manual).edges.length === 1, 'W21-SC-38 旧手动配对 applyCombatPair 行为不变');
const manualBind = bindCombatNodes(manual, { attackNodeId: getCombatState(manual).edges[0].attackNodeId, defenseNodeId: getCombatState(manual).edges[0].defenseNodeId });
ok(manualBind.ok === true && manualBind.alreadyBound === true, 'W21-SC-39 bindCombatNodes 对已绑定节点幂等');

// 泛化：不同人名/劈砍动作走同一底座
const r2 = story_to_macro('林伯持剑劈向守卫，守卫举剑格挡。');
ok(r2.ok === true && r2.combatRelations?.length === 1 && r2.combatRelations[0].attackAction === 'overhead_swing' && r2.combatRelations[0].defenseAction === 'sword_parry',
  'W21-SC-40 同底座泛化到不同角色/招式（林伯劈向守卫→overhead_swing + sword_parry）', JSON.stringify(r2.combatRelations));

// API 路径确定性接触对齐（真实 API 1→3 曾产出：A thrust_step@1.3 dur=1.2，B sword_parry@2.7 dur=1.4，接触差 1.332s）
const apiLikeMacro = `[场景]
type=interior
duration=8.2

[人物A]
pos=-4,15,0
1.3: thrust_step dur=1.2 target=B nid=n002

[人物B]
pos=4,15,0
2.7: sword_parry dur=1.4 target=A nid=n007
5.3: backstep dur=0.8 target=A nid=n008
`;
const apiFacts = cf.extractCombatFacts('院中，阿梨拔剑踏步刺向沈砚，沈砚横剑格挡。');
const alignedApi = cf.alignDefenseTimingToContactInMacro(apiLikeMacro, apiFacts.facts);
const alignedDiag = cf.buildCombatConversionDiagnostics('院中，阿梨拔剑踏步刺向沈砚，沈砚横剑格挡。', alignedApi.text);
ok(alignedApi.changed.length === 1 && alignedApi.changed[0].track === 'B' && alignedApi.changed[0].to === 1.4 && alignedApi.changed[0].gapAfter <= 0.12,
  'W21-SC-41 API 出口把防守起点对齐到攻击接触时刻（2.7→1.4s，残差 0.032s，不改时长）', JSON.stringify(alignedApi.changed));
ok(alignedDiag.combatRelations.length === 1 && alignedDiag.combatRelations[0].attackAction === 'thrust_step' && alignedDiag.combatRelations[0].defenseAction === 'sword_parry',
  'W21-SC-42 对齐后同一条攻守事实反推出合法 combatRelation（不再 contact-mismatch 跳过）', JSON.stringify(alignedDiag.combatWarnings));
const overlapMacro = apiLikeMacro.replace('5.3: backstep', '2.0: backstep');
const overlapAligned = cf.alignDefenseTimingToContactInMacro(overlapMacro, apiFacts.facts);
ok(overlapAligned.changed.length === 0 && overlapAligned.skipped.some((s) => s.reason === 'overlap'),
  'W21-SC-43 对齐目标会与同轨动作重叠时保持原样并记 skipped（不硬改）', JSON.stringify(overlapAligned.skipped));

// API 路径接近走位补齐：8m 出生点直接挥剑时，出口按距离档案给攻守双方补 walk（不改原动作时长）
const apiWalked = cf.ensureCombatApproachWalkInMacro(alignedApi.text, apiFacts.facts);
const apiWalkedDiag = cf.buildCombatConversionDiagnostics('院中，阿梨拔剑踏步刺向沈砚，沈砚横剑格挡。', apiWalked.text);
const walkEnds = apiWalked.text.split(/\r?\n/).filter((l) => /\bwalk\b/.test(l)).map((l) => {
  const m = l.match(/path=[^;]+;(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/);
  return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null;
});
const walkedGap = walkEnds.length === 2 ? Math.hypot(walkEnds[0].x - walkEnds[1].x, walkEnds[0].z - walkEnds[1].z) : NaN;
ok(apiWalked.added.length === 2 && apiWalked.added.some((w) => w.track === 'A') && apiWalked.added.some((w) => w.track === 'B')
  && Math.abs(walkedGap - 1.6) <= 0.25 && apiWalkedDiag.combatDiagnostics.approachWalkSatisfied === true
  && !apiWalkedDiag.combatWarnings.some((w) => w.code === 'combat-approach-walk-missing')
  && apiWalked.text.includes('1.3: thrust_step dur=1.2') && apiWalked.text.includes('1.4: sword_parry dur=1.4'),
  'W21-SC-44 API 出口在攻守双方接触前补齐 walk，接触时 base 间距≈1.6m 且不改原动作时长', JSON.stringify({ added: apiWalked.added, gap: walkedGap }));
const apiWalkedAgain = cf.ensureCombatApproachWalkInMacro(apiWalked.text, apiFacts.facts);
ok(apiWalkedAgain.added.length === 0 && apiWalkedAgain.text === apiWalked.text,
  'W21-SC-45 接近走位补齐幂等（已有双方 walk 时不重复插入）', JSON.stringify(apiWalkedAgain.added));
const tooShortMacro = alignedApi.text.replace('1.3: thrust_step dur=1.2', '0: thrust_step dur=1.2').replace('1.4: sword_parry dur=1.4', '0: sword_parry dur=1.4');
const tooShort = cf.ensureCombatApproachWalkInMacro(tooShortMacro, apiFacts.facts, { maxSpeed: 3, speed: 3 });
ok(tooShort.added.length === 0 && tooShort.skipped.length >= 2 && tooShort.skipped.every((s) => /window|duration/.test(s.reason)),
  'W21-SC-46 时间窗不足以合理速度接近时跳过并记 skipped（不瞬移不改时长）', JSON.stringify(tooShort.skipped));

console.log(`\n=== P-w21-w10-story-combat: ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);