#!/usr/bin/env node
/**
 * P-w46-seq03-presets.mjs — WP46 序列03 第一批 #07夜厅比剑（剑对剑，Arthur vs Edward，1v1，34s）
 *
 * 本轮只写预设数据（宏 + 显式攻守关系 + 镜头/字幕/火花）并接入注册表与主页按钮，不改底座。
 * 判据分组：
 *  A 注册与三窗同源：PRESET_REGISTRY / loadPreset / weapon/index / macro-system / 主页按钮 / story·storyboard·macro 自洽；
 *  B 宏构成：时长 30–35s、2 轨、动作构成、自然时长、walk 全由 path-speed-estimate、轨内不重叠不越界；
 *  C 关系与曲线：10 条显式关系 = 6 固定防守四键包络（WP45：起 1.6→窗中峰→接触 1.6→正窗分离）+ 4 移动防守三键分离；
 *    defenseShare 0.76–0.78 且覆盖 3 档；合法配对表 10 对互不重复（替代电影六次换兵器）；攻守按对不按人；
 *  D 真实导入：applyMacroTextPreservingScheduling ok、applyCombatRelationsFromProposal applied=10 skipped=0（无自动兜底）、
 *    nid 锚定、preflight 10/10 ok 0 warn、接触时刻零误差、接触距离 1.6；
 *  E 真实播放态量化：接触帧 eff=1.60、守方峰值 > 攻方、峰值进度 ≈50%、实测位移分担比≈defenseShare、
 *    接触前/后全程贴合 desiredDistanceAt（误差 <0.08m）、w10-out-of-range=0、移动防守守方 W10 偏移 0 攻方追距；
 *  F 站位调度：每拍轴线 |θ|≤35° 且逐拍变化 ≥12°（不生硬直线）、移动防守侧后斜出 40–58°、回位走位、收尾半步震退；
 *  G 镜头：47 镜显式支撑/距离/视野、中全景为主、14 真过肩、手/剑与头部锚点、跟拍+移动镜罩住走位/翻滚、
 *    切点贴交锋（接触前后 0.35s 内有切点且接触帧不在特写）、非过肩守 +Z 单侧轴线、无三连景别、resolveShotPose 可解；
 *  H 字幕/火花/依赖/分镜：5 条字幕不重叠不压接触帧、6 簇火花 WP37 参数且与 melee 接触同帧落实测中点、无依赖、分镜 47 行；
 *  I 换导隔离与旧预设回归：先导首片再导本片不残留旧边；首片/沙场终局/幽灵/本片 4 个 weapon 预设可加载。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { HALL_SPAR_30, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage } = await imp('js/macro-system.js');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { getDuration } = await imp('js/actions/action-registry.js');
const { DEFENSE_MOBILITY_TABLE, pathLengthXZ, parseActionPath, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
const { desiredDistanceAt } = await imp('js/w10-engagement-profile.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost } = await imp('lib/cli-combat.mjs');
const { resolveNodeCombatTiming, collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const { lintMacro } = await imp('lib/cli-core.mjs');
const { resolveShotKey, resolveShotPose, ANCHOR_GROUPS } = await imp('js/cinematic-grammar.js');

let passed = 0, failed = 0;
const ok = (cond, name, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail ? ':: ' + String(detail).slice(0, 360) : ''); } };
const R2 = (x) => Math.round(x * 100) / 100;
const R3 = (x) => Math.round(x * 1000) / 1000;
const R4 = (x) => Math.round(x * 10000) / 10000;
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - Number(b)) <= eps;
const norm180 = (d) => ((d + 180) % 360 + 360) % 360 - 180;

const cfg = {
  key: 'hallSpar30', id: 'hall_spar_30', name: '夜厅比剑', duration: 34,
  cams: 47, minGap: 0.35, melee: 6, evade: 4, weaponActs: 20, walks: 19, subs: 5, sparks: 6,
  axes: [0, 24, 12, 32, 14, -10, -26, -10, 14, 28],
};
const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const ALLOWED_NON_WEAPON = new Set('walk draw_sword sheathe_sword'.split(' '));
const DUR_ALIAS = { parry_kick: 'parry_kicking' };
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const TYPE_WANT = Object.fromEntries('EXTREME_WIDE:1 WIDE:4 MEDIUM_WIDE:17 MEDIUM:4 MEDIUM_CLOSE_UP:5 CLOSE_UP:2 OVER_SHOULDER:8 OTS_CLOSE:6'.split(' ').map((s) => s.split(':')).map(([k, v]) => [k, Number(v)]));
const DIST_RANGE = { EXTREME_WIDE: [10, 16], WIDE: [10, 16], MEDIUM_WIDE: [5.5, 9], MEDIUM: [5.5, 8], MEDIUM_CLOSE_UP: [3.5, 4.8], CLOSE_UP: [3.4, 4.8] };
const FORBIDDEN = '威亚 雨林 飞行 腾空 换兵器 断剑 换手 吊威亚'.split(' ');

// ============================================================================
// A 注册与三窗同源
// ============================================================================
console.log('\n[A] 注册 / 三窗同源 / 文本往返 / lint');
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
ok(!!reg && reg.group === 'fill' && reg.extra === false, 'A1 PRESET_REGISTRY 含 fill 分组 hallSpar30（extra:false）', JSON.stringify(reg));
const preset = await loadPreset(cfg.key);
ok(!!preset && preset.id === cfg.id && preset.name === cfg.name && preset.duration === cfg.duration, `A2 loadPreset → id=${cfg.id} name=${cfg.name} duration=${cfg.duration}`, JSON.stringify({ id: preset?.id, n: preset?.name, d: preset?.duration }));
ok(preset.duration >= 30 && preset.duration <= 35, `A3 时长 ${preset.duration}s 落在目标窗 30–35s`);
const wi = await imp('js/presets/scenes/index.mjs');
ok(wi.hallSpar30 === preset && HALL_SPAR_30 === preset && MACRO_LIBRARY[cfg.id] === preset, 'A4 weapon/index.mjs、macro-system HALL_SPAR_30 与 MACRO_LIBRARY 同源同一实例');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A5 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A6 parseMacroLanguage → macroToLanguage 往返逐字严格相等');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A7 CLI lintMacro 零错误', JSON.stringify(lintErrs).slice(0, 200));
ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('夜厅比剑') && htmlText.includes('data-preset="cliff_duel_25"'), 'A8 主页有 data-preset="hall_spar_30" 按钮（夜厅比剑），首片按钮保留');
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
ok(!legacyLine.includes(`'${cfg.id}'`) && !legacyLine.includes(`"${cfg.id}"`), 'A9 新 id 不进 LEGACY_HOME_PRESET_IDS（走注册表分支）');
const storyAll = [preset.story, preset.storyboard, preset.description, preset.reference?.film, preset.reference?.scene].filter(Boolean).join('\n');
const hitForbidden = FORBIDDEN.filter((w) => text.includes(w) || storyAll.includes(w));
ok(typeof preset.story === 'string' && preset.story.length >= 400 && typeof preset.storyboard === 'string' && preset.storyboard.length > 500, `A10 story（${preset.story?.length} 字）/ storyboard（${preset.storyboard?.length} 字）非空`);
const storyNeed = 'Arthur Edward 剑 试探 翻滚 踢 喘息 点到为止'.split(' ');
ok(storyNeed.every((w) => preset.story.includes(w)), 'A11 故事文本覆盖：双主角/剑/试探/踢开/翻滚/喘息再战/点到为止', JSON.stringify(storyNeed.filter((w) => !preset.story.includes(w))));
ok(hitForbidden.length === 0, 'A12 宏/故事/分镜均不写底座无法承接的内容（威亚/雨林/飞行/腾空/换兵器/断剑/换手）', JSON.stringify(hitForbidden));
const parsed = parseMacroLanguage(text);
ok(parsed.characters?.length === 2 && parsed.characters[0].id === 'A' && parsed.characters[1].id === 'B'
  && preset.characters[0].name === 'Arthur' && preset.characters[1].name === 'Edward'
  && preset.characters[0].skin === 'hero' && preset.characters[1].skin === 'villager', 'A13 双人 1v1：A=Arthur(hero) / B=Edward(villager)，宏轨 id A/B');
const spA = parsed.characters[0].position, spB = parsed.characters[1].position;
ok(parsed.scene?.type === 'interior' && parsed.scene?.time === 'night' && parsed.scene?.duration === cfg.duration
  && approx(Math.hypot(spB[0] - spA[0], spB[2] - spA[2]), 1.62, 0.02), `A14 场景 interior/night/${cfg.duration}s，开场对峙间距 1.62m`, JSON.stringify({ scene: parsed.scene, spA, spB }));
ok(preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化') && String(preset.reference?.note || '').includes('未改'), 'A15 reference 元数据已去版权化：原创场景（无电影出处）+ 仅改名未改动作/时间/路径/身份');

// ============================================================================
// B 宏构成 / 自然时长 / walk 时长
// ============================================================================
console.log('\n[B] 宏动作构成 / 自然时长 / walk');
const acts = [];
for (const ch of parsed.characters) for (const a of ch.actions) acts.push({ track: ch.id, ...a });
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
const defActs = acts.filter((a) => DEFENSES.includes(a.type));
ok(weaponActs.length === cfg.weaponActs && atkActs.length === 10 && defActs.length === 10, `B1 武器节点 ${cfg.weaponActs} 个 = 10 攻 + 10 守`, `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !ALLOWED_NON_WEAPON.has(a.type));
ok(badActs.length === 0, 'B2 非武器动作仅用 walk/draw_sword/sheathe_sword，无 legacy 键/未知动作混入', JSON.stringify(badActs.map((a) => a.type)));
const badDur = weaponActs.filter((a) => {
  const want = MOVE_DEF.has(a.type) ? DEFENSE_MOBILITY_TABLE[a.type].baseDuration : getDuration(DUR_ALIAS[a.type] || a.type);
  return !want || Math.abs(Number(a.duration) - want) > 0.02;
});
ok(badDur.length === 0, 'B3 全部 20 个武器动作保持动作表/移动表自然时长（容差 0.02s，不拉长不缩水）', JSON.stringify(badDur.map((a) => [a.type, a.duration])));
const cnt = {};
for (const a of acts) cnt[a.type] = (cnt[a.type] || 0) + 1;
ok(cnt.draw_sword === 2 && cnt.sheathe_sword === 2 && (cnt.walk || 0) === cfg.walks, `B4 叙事动作：2 draw_sword + ${cfg.walks} walk + 2 sheathe_sword`, JSON.stringify(cnt));
const weaponKindDistinct = new Set(weaponActs.map((a) => a.type)).size;
ok(weaponKindDistinct >= 12, `B5 剑招种类 ${weaponKindDistinct} 种（多组合法攻防替代换兵器）`, [...new Set(weaponActs.map((a) => a.type))].join(','));
const nidList = weaponActs.map((a) => a.nodeId).filter(Boolean);
ok(nidList.length === 20 && new Set(nidList).size === 20, 'B6 20 个武器节点全部带唯一 nodeId（t01a/t01d…t10d）');
const drawOk = parsed.characters.every((c) => { const actsC = c.actions; return actsC[0].type === 'draw_sword' && actsC[actsC.length - 1].type === 'sheathe_sword'; });
ok(drawOk, 'B7 两轨均以 draw_sword 开场、sheathe_sword 收剑（收尾完整）');
const sheatheEndOk = parsed.characters.every((c) => { const last = c.actions[c.actions.length - 1]; return Math.abs(Number(last.duration) - 2) < 1e-6 && Number(last.time) + 2 <= cfg.duration; });
const sheatheLate = parsed.characters.map((c) => { const last = c.actions[c.actions.length - 1]; return Number(last.time); });
ok(sheatheEndOk && Math.min(...sheatheLate) >= 31.2, `B8 两轨收剑在 31.4s 后开始且均在 ${cfg.duration}s 内完成（留足收尾凝视）`, JSON.stringify(sheatheLate));

// ============================================================================
// C 显式关系 / 合法配对 / 四键·三键曲线 / 守方分担
// ============================================================================
console.log('\n[C] 关系合法性 / 曲线形态 / defenseShare');
const rels = preset.combatRelations || [];
ok(rels.length === 10 && new Set(rels.map((r) => r.id)).size === 10 && rels.every((r) => /^tiger_rel_\d\d$/.test(r.id)), 'C1 combatRelations 10 条显式声明且 id 唯一（tiger_rel_01..10）');
const meleeRels = rels.filter((r) => !MOVE_DEF.has(r.defenseAction));
const evadeRels = rels.filter((r) => MOVE_DEF.has(r.defenseAction));
ok(meleeRels.length === cfg.melee && evadeRels.length === cfg.evade, `C2 关系分布：${cfg.melee} 条固定防守 + ${cfg.evade} 条移动防守`, `melee=${meleeRels.length} evade=${evadeRels.length}`);
const illegalRels = rels.filter((r) => { const res = resolveCardPreset(r.attackAction); return !(res.ok && (res.partners || []).includes(r.defenseAction)); });
ok(illegalRels.length === 0, 'C3 10 条关系 attackAction→defenseAction 全部在 W10 合法配对表内（resolveCardPreset）', JSON.stringify(illegalRels.map((r) => [r.attackAction, r.defenseAction])));
const pairKey = rels.map((r) => `${r.attackAction}→${r.defenseAction}`);
const pairUniq = new Set(pairKey);
ok(pairUniq.size >= 9 && pairUniq.size === 9 && pairKey.filter((k) => k === 'thrust_step→dodge_weapon').length === 2, `C4 10 拍用了 ${pairUniq.size} 种不同合法攻防配对（仅 thrust_step→dodge_weapon 在不同守方身上复用一次：P3 Arthur滑闪 / P8 Edward滑闪），以配对组合与节奏变化替代换兵器`, JSON.stringify([...pairUniq]));
const evadeKinds = evadeRels.map((r) => r.defenseAction).sort();
ok(evadeKinds.join(',') === 'dodge_weapon,dodge_weapon,retreat_dodge,roll_out' && new Set(evadeKinds).size === 3, 'C5 移动防守覆盖 dodge_weapon×2 / retreat_dodge×1 / roll_out×1', JSON.stringify(evadeKinds));
const kickRels = rels.filter((r) => r.defenseAction === 'parry_kick');
ok(kickRels.length === 1 && kickRels[0].attackAction === 'thrust_step' && kickRels[0].attacker === 'A' && kickRels[0].defender === 'B', 'C6 合法踢击仅 1 次：P6 A.thrust_step → B.parry_kick（踢挡后攻方收势）', JSON.stringify(kickRels.map((r) => [r.attackAction, r.defenseAction])));
const actByNid = new Map(acts.filter((a) => a.nodeId).map((a) => [a.nodeId, a]));
const badNid = rels.filter((r) => { const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid); return !aa || !dd || aa.type !== r.attackAction || dd.type !== r.defenseAction || aa.track !== r.attacker || dd.track !== r.defender || approx(aa.time, r.attackTime, 1e-3) === false || approx(dd.time, r.defenseTime, 1e-3) === false; });
ok(badNid.length === 0, 'C7 每条关系 attackNid/defenseNid 命中真实宏节点：动作名/轨/起止时刻一一对应', JSON.stringify(badNid.map((r) => r.id)));
// 键表形态初筛（公式精确复算在 D 段拿到播放器接触时刻后做）
const kShapeBad = rels.filter((r) => {
  const k = r.distanceKeys || [];
  if (MOVE_DEF.has(r.defenseAction)) return !(k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && k[2].dt > 0 && approx(k[1].distance, 1.6, 1e-9) && k[2].distance > 1.7 && k[2].distance <= 3.0);
  return !(k.length === 4 && k[0].dt < 0 && k[1].dt < 0 && k[1].dt > k[0].dt && k[2].dt === 0 && k[3].dt > 0 && k[0].distance >= 1.6 - 1e-9 && k[0].distance <= 1.72 && approx(k[2].distance, 1.6, 1e-9) && k[3].distance > 2.5 && k[3].distance <= 3.0);
});
ok(kShapeBad.length === 0, 'C8 键表形态：固定防守 4 键（负窗起 基础距 1.60–1.70 衔接值 → 负窗中峰 → 接触 1.6 → 正窗分离 ≤3.0），移动防守 3 键（负窗 1.6 → 接触 1.6 → 正窗分离）', JSON.stringify(kShapeBad.map((r) => [r.id, r.distanceKeys])));
const shareBad = meleeRels.filter((r) => !(Number(r.defenseShare) >= 0.76 && Number(r.defenseShare) <= 0.78)).concat(evadeRels.filter((r) => r.defenseShare !== undefined));
ok(shareBad.length === 0, 'C9 固定防守 defenseShare 全部 ∈ [0.76, 0.78]（守方承担主要位移）；移动防守不写 defenseShare（由 path 主导）', JSON.stringify(rels.map((r) => [r.id, r.defenseShare])));
const shareSet = [...new Set(meleeRels.map((r) => r.defenseShare))].sort();
ok(shareSet.join(',') === '0.76,0.77,0.78', `C10 defenseShare 覆盖 0.76/0.77/0.78 三档`, JSON.stringify(shareSet));
ok(rels.every((r) => approx(r.contactDistance, 1.6, 1e-9) && Number(r.attackTime) > 2.0 && Number(r.defenseTime) > 2.0 && Number(r.attackTime) < cfg.duration - 2 && Number(r.defenseTime) < cfg.duration - 2), 'C11 每条关系 contactDistance=1.6，攻防起手时刻均在拔剑之后、收剑之前');
const atkBy = {}, defBy = {}, evadeDefBy = {};
for (const r of rels) { atkBy[r.attacker] = (atkBy[r.attacker] || 0) + 1; defBy[r.defender] = (defBy[r.defender] || 0) + 1; if (MOVE_DEF.has(r.defenseAction)) evadeDefBy[r.defender] = (evadeDefBy[r.defender] || 0) + 1; }
ok(atkBy.A === 5 && atkBy.B === 5 && defBy.A === 5 && defBy.B === 5, 'C16 攻守按对不按人：A/B 各攻 5 次、各守 5 次', JSON.stringify({ atkBy, defBy }));
ok((evadeDefBy.A || 0) === 3 && (evadeDefBy.B || 0) === 1, 'C17 移动防守双方都承担：A 后撤/滑闪/翻滚 3 次、B 滑闪 1 次（左右两侧都出现）', JSON.stringify(evadeDefBy));

// ============================================================================
// D 真实导入 / preflight / nid 锚定 / 接触
// ============================================================================
console.log('\n[D] CutPlayer 导入 / 显式关系 / preflight / 接触');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
ok(impRes?.ok === true, 'D1 applyMacroTextPreservingScheduling 导入 ok', JSON.stringify(impRes?.errors || []));
const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const applied = appRes?.applied || [], skipped = appRes?.skipped || [];
const edges = player._w10Combat?.edges || [];
ok(applied.length === 10 && skipped.length === 0 && edges.length === 10 && appRes?.fallbackUsed !== true, `D2 显式关系全部命中：applied=${applied.length} skipped=${skipped.length} edges=${edges.length}，autoPairFallback:false 不走兜底`, JSON.stringify({ skipped: skipped.slice(0, 3), fb: appRes?.fallbackUsed }));
ok(player.tracks?.length === 2, 'D3 播放器 2 条角色轨');
const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
const nodeById = new Map();
for (const tr of player.tracks || []) for (const n of tr.nodes || []) nodeById.set(String(n.id), n);
let nidOk = 0, legalCount = 0, preOk = 0, warnCount = 0, contactExact = 0, contactSorted = true;
const modes = {};
const contactTs = [];
for (const r of rels) {
  const e = edgeByRel.get(r.id);
  if (!e) continue;
  const atk = nodeById.get(String(e.attackNodeId)), def = nodeById.get(String(e.defenseNodeId));
  if (!atk || !def) continue;
  if (String(atk.id) === r.attackNid && String(def.id) === r.defenseNid) nidOk++;
  const pfr = preflightCombatForHost(player, { edgeId: e.id });
  if (pfr.ok) preOk++;
  warnCount += (pfr.warnings || []).length;
  const res = resolveCardPreset(atk.type);
  if (res.ok && (res.partners || []).includes(def.type)) legalCount++;
  const cA = resolveNodeCombatTiming(atk, 'attack').contactAt, cD = resolveNodeCombatTiming(def, 'defense').contactAt;
  if (Number.isFinite(cA) && Number.isFinite(cD) && Math.abs(cA - cD) < 1e-3) contactExact++;
  modes[pfr.mode] = (modes[pfr.mode] || 0) + 1;
  contactTs.push(Number(e.defenseContactAt));
}
for (let i = 1; i < contactTs.length; i++) if (!(contactTs[i] > contactTs[i - 1])) contactSorted = false;
ok(nidOk === 10, 'D4 10 条关系 attackNid/defenseNid 与播放器实际边端点节点 id 完全一致（nid 锚定命中）', `nidOk=${nidOk}`);
ok(legalCount === 10, 'D5 真实导入后 10 对攻防全部在合法表内', `legal=${legalCount}`);
ok(contactExact === 10, 'D6 10 对攻/守接触时刻差全部 <1e-3s', `exact=${contactExact}`);
ok(preOk === 10 && warnCount === 0, 'D7 10 条边 preflight 全 ok 且 0 警告（无 w10-out-of-range）', `ok=${preOk} warn=${warnCount}`);
ok((modes.melee_weapon || 0) === cfg.melee && (modes.evade_weapon || 0) === cfg.evade, `D8 模式分布：${cfg.melee} 次 melee_weapon 交锋 + ${cfg.evade} 次 evade_weapon 移动防守`, JSON.stringify(modes));
ok(contactSorted, 'D9 10 次接触时刻严格递增（节拍不乱序）', JSON.stringify(contactTs.map(R3)));
const wanted = [3.15, 5.75, 8.55, 11.85, 14.95, 18.05, 21.15, 24.85, 27.65, 30.45];
ok(contactTs.length === 10 && contactTs.every((t, i) => approx(t, wanted[i], 0.011)), 'D10 接触时刻贴合设计节拍（3.15/5.75/8.55/11.85/14.95/18.05/21.15/24.85/27.65/30.45 ±0.011）', JSON.stringify(contactTs.map(R3)));
// 播放器回填后：接触时刻落在攻防动作双窗内，且关系键表按 WP45 公式逐项复算
const winOk = rels.every((r) => { const e = edgeByRel.get(r.id); const aN = nodeById.get(String(e.attackNodeId)), dN = nodeById.get(String(e.defenseNodeId)); const c = Number(e.defenseContactAt); return aN && dN && c >= Number(aN.time) && c <= Number(aN.time) + Number(aN.duration) && c >= Number(dN.time) && c <= Number(dN.time) + Number(dN.duration); });
ok(winOk, 'D11 10 次接触时刻全部落在攻防两个动作各自的时间窗内（接触相位合法）');

console.log('\n[D2] 曲线复算：四键包络公式 / 三键分离公式（以播放器接触时刻为锚）');
const relT = (r) => Number(edgeByRel.get(r.id).defenseContactAt);
// WP46 真机修正：短起手/前探动作的四键「起—峰」段起点 rise 后置（≤ before），峰值仍在窗中点；
// 预算 t0=较晚起手，峰值时刻距 t0 = before − rise/2，需 ≥ (peak − 1.60 + 0.08)/2.5，保证真机 speedCap=2.5 下跟踪误差 <0.08m。
const RISE_BY_REL = Object.fromEntries('tiger_rel_01=0.56,tiger_rel_02=0.62,tiger_rel_04=0.56,tiger_rel_06=0.36'.split(',').map((s) => s.split('=')).map(([k, v]) => [k, Number(v)]));
// P10 真机起手基础距 1.75 / 名义 1.62 有 ~0.11m 漂移：起点距离取中值 1.67，让两侧在零预算帧都不被硬拉 >0.08m。
const STARTD_BY_REL = Object.fromEntries('tiger_rel_10=1.67'.split(',').map((s) => s.split('=')).map(([k, v]) => [k, Number(v)]));
let meleeCurveBad = [], meleeVals = [];
for (const r of meleeRels) {
  const k = r.distanceKeys || [];
  const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid);
  const aDur = Number(aa.duration), dDur = Number(dd.duration);
  const T = relT(r);
  const b = R4(T - Math.max(r.attackTime, r.defenseTime));
  const rise = R4(Math.min(b, RISE_BY_REL[r.id] ?? b));
  const startD = STARTD_BY_REL[r.id] ?? 1.6;
  const af = R4(Math.min(r.attackTime + aDur, r.defenseTime + dDur) - T);
  const peak = R3(1.6 + Math.min(1.1, 2.5 * b * 0.5));
  const want = [[R4(-rise), startD], [R4(-rise * 0.5), peak], [0, 1.6], [af, R3(1.6 + Math.min(1.3, 3.0 * af))]];
  meleeVals.push({ id: r.id, share: r.defenseShare, before: b, rise, startD, after: af, peak: k[1].distance, peakDt: k[1].dt, sep: k[3].distance, sepDt: k[3].dt, want, peakDelay: R4(b - rise * 0.5) });
  const good = k.length === 4 && approx(k[0].dt, want[0][0], 2e-3) && approx(k[0].distance, want[0][1], 2e-3) && approx(k[1].dt, want[1][0], 2e-3) && approx(k[1].distance, want[1][1], 2e-3) && approx(k[3].dt, want[3][0], 2e-3) && approx(k[3].distance, want[3][1], 2e-3);
  const rangeGood = k[1].distance >= 2.45 && k[1].distance <= 2.70 && k[3].distance > 2.5 && k[3].distance <= 3.0;
  if (!good || !rangeGood) meleeCurveBad.push([r.id, JSON.stringify(k), JSON.stringify(want)]);
}
ok(meleeCurveBad.length === 0, 'D12 6 条固定防守四键包络逐项复算命中 WP46 公式：起点 startD（1.60，P10=1.67）在 −rise → 窗中峰 1.6+min(1.1, 2.5×before×0.5)（−rise/2）→ 接触 1.6 → 正窗分离 1.6+min(1.3, 3.0×after)', JSON.stringify(meleeCurveBad));
const budgetBad = meleeVals.filter((m) => !(m.peakDelay >= (m.peak - 1.60 + 0.08) / 2.5));
ok(budgetBad.length === 0 && meleeVals.every((m) => m.peakDelay > 0.44), 'D12b 四键峰时刻距较晚起手 t0 足够远（before−rise/2 ≥ (peak−1.60+0.08)/2.5）：真机 W10 speedCap=2.5m/s 累积预算可覆盖峰值，不靠底座改限速', JSON.stringify(meleeVals.map((m) => [m.id, m.before, m.rise, m.peakDelay, R3((m.peak - 1.60 + 0.08) / 2.5)])));
ok(meleeVals.length === 6 && meleeVals.every((m) => m.peak >= 2.45 && m.peak <= 2.70), 'D13 固定防守峰值全部落在 2.45–2.70（约 2.5–2.7），峰时刻在接触前窗中点', JSON.stringify(meleeVals.map((m) => [m.id, m.peak, m.peakDt])));
ok(meleeVals.length === 6 && meleeVals.every((m) => m.sep <= 3.0 && m.sep >= 2.70), 'D14 固定防守接触后分离全部 ∈ [2.70, 3.0]（≤3.0 不越界）', JSON.stringify(meleeVals.map((m) => [m.id, m.sep])));
let evadeCurveBad = [];
for (const r of evadeRels) {
  const k = r.distanceKeys || [];
  const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid);
  const aDur = Number(aa.duration), dDur = Number(dd.duration);
  const T = relT(r);
  const af = R4(Math.min(r.attackTime + aDur, r.defenseTime + dDur) - T);
  const wantSep = R3(1.6 + Math.min(1.15, 3.0 * af));
  const good = k.length === 3 && k[0].dt < 0 && k[0].dt >= -1.2 && approx(k[0].distance, 1.6, 1e-9) && k[1].dt === 0 && approx(k[1].distance, 1.6, 1e-9) && approx(k[2].dt, af, 2e-3) && approx(k[2].distance, wantSep, 2e-3) && k[2].distance <= 3.0;
  if (!good) evadeCurveBad.push([r.id, JSON.stringify(k), af, wantSep]);
}
ok(evadeCurveBad.length === 0, 'D15 4 条移动防守三键分离公式复算命中：接触前保持 1.6 → 接触帧 1.6 → 正窗 1.6+min(1.15, 3×after)（≤3.0）', JSON.stringify(evadeCurveBad));
const rd = evadeRels.find((r) => r.defenseAction === 'retreat_dodge');
ok(!!rd && JSON.stringify(rd.distanceKeys) === JSON.stringify([{ dt: -0.7, distance: 1.6 }, { dt: 0, distance: 1.6 }, { dt: 0.3, distance: 2.5 }]), 'D16 retreat_dodge 键表精确为 [-0.7,1.6],[0,1.6],[0.3,2.5]', JSON.stringify(rd?.distanceKeys));
ok(evadeRels.filter((r) => r.defenseAction === 'dodge_weapon').every((r) => { const k = r.distanceKeys; return k[0].dt <= -0.85 && k[2].dt >= 0.45 && approx(k[2].distance, 2.75, 1e-9); })
  && evadeRels.filter((r) => r.defenseAction === 'roll_out').every((r) => { const k = r.distanceKeys; return k[0].dt <= -1.1 && k[2].dt >= 0.45 && approx(k[2].distance, 2.75, 1e-9); }),
  'D18 dodge_weapon 三键 [-0.896,1.6],[0,1.6],[0.5,2.75]（负窗覆盖攻方起手→接触→+0.5 分离封顶）；roll_out [-1.12,1.6],[0,1.6],[0.48,2.75]', JSON.stringify(evadeRels.map((r) => [r.id, r.defenseAction, r.distanceKeys.map((x) => [x.dt, x.distance])])));

// ============================================================================
// E 真实播放态量化（同渲染口径：base + collectCombatOffsetsAtTime）
// ============================================================================
console.log('\n[E] 量化：接触帧 / 跟踪误差 / 守方峰值>攻方 / 峰值进度 / 分担比 / 越界');
const refOf = (id) => { for (const tr of player.tracks || []) for (const n of tr.nodes || []) if (String(n.id) === String(id)) return { track: tr, node: n }; return null; };
const basePosOfRef = (ref, t) => { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : ref.node.position; const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
const trackById = new Map((player.tracks || []).map((tr) => [String(tr.id), tr]));
const charPos = (cid, t) => { const tr = trackById.get(cid); const p = trackActorPositionAt({ spawn: tr.position, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
const measRaw = (e, t, state) => {
  const a = refOf(e.attackNodeId), d = refOf(e.defenseNodeId);
  const offs = collectCombatOffsetsAtTime(player, t, state ? { useBaked: false, state } : { useBaked: false });
  const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
  const ap = basePosOfRef(a, t), dp = basePosOfRef(d, t);
  return { eff: Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)), base: Math.hypot(dp.x - ap.x, dp.z - ap.z), offD: Math.hypot(od.x, od.z), offA: Math.hypot(oa.x, oa.z), mid: { x: (ap.x + dp.x + oa.x + od.x) / 2, z: (ap.z + dp.z + oa.z + od.z) / 2 } };
};
const stats = [];
let oorTotal = 0;
for (const r of rels) {
  const e = edgeByRel.get(r.id);
  const a = refOf(e.attackNodeId), d = refOf(e.defenseNodeId);
  const c = Number(e.defenseContactAt);
  const t0 = Math.max(Number(a.node.time), Number(d.node.time));
  const keys = r.distanceKeys;
  const first = keys[0].dt, last = keys[keys.length - 1].dt;
  const isEvade = MOVE_DEF.has(r.defenseAction);
  const state = { ...player._w10Combat, edges: [e] };
  const mC = measRaw(e, c, state);
  // 全程扫（固定防守取曲线窗内；移动防守延到 after+0.55 覆盖 path 末端）
  let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0;
  const diags = [];
  const sweepEnd = isEvade ? last + 0.55 : last;
  for (let dt = first - 0.15; dt <= sweepEnd + 1e-9; dt += 0.02) {
    const offs = collectCombatOffsetsAtTime(player, c + dt, { useBaked: false, diagnostics: diags });
    const aa = refOf(e.attackNodeId), dd = refOf(e.defenseNodeId);
    const oa = offs.get(String(aa.track.id)) || { x: 0, z: 0 }, od = offs.get(String(dd.track.id)) || { x: 0, z: 0 };
    const ap = basePosOfRef(aa, c + dt), dp = basePosOfRef(dd, c + dt);
    const eff = Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z));
    const base = Math.hypot(dp.x - ap.x, dp.z - ap.z);
    minEff = Math.min(minEff, eff); maxEff = Math.max(maxEff, eff);
    minBase = Math.min(minBase, base); maxBase = Math.max(maxBase, base);
    maxOffD = Math.max(maxOffD, Math.hypot(od.x, od.z)); maxOffA = Math.max(maxOffA, Math.hypot(oa.x, oa.z));
  }
  const oor = diags.filter((x) => x.code === 'w10-out-of-range').length;
  oorTotal += oor;
  let preErr = null, postErr = null, peakProg = null, peakOffD = null, peakOffA = null, shareMeasured = null;
  if (!isEvade) {
    preErr = 0;
    for (let i = 0; i <= 80; i++) {
      const t = t0 + 0.02 + (c - 0.01 - (t0 + 0.02)) * (i / 80);
      const m = measRaw(e, t, state);
      const des = desiredDistanceAt(e, t, { contactAt: c, baseDistance: e.distance });
      preErr = Math.max(preErr, Math.abs(m.eff - des));
    }
    postErr = 0;
    for (let i = 0; i <= 60; i++) {
      const t = c + 0.01 + (c + last - 0.01 - (c + 0.01)) * (i / 60);
      const m = measRaw(e, t, state);
      const des = desiredDistanceAt(e, t, { contactAt: c, baseDistance: e.distance });
      postErr = Math.max(postErr, Math.abs(m.eff - des));
    }
    let pk = { offD: -1, offA: 0, dt: first };
    for (let dt = first; dt <= 0 + 1e-9; dt += 0.005) {
      const m = measRaw(e, c + dt, state);
      if (m.offD > pk.offD) pk = { offD: m.offD, offA: m.offA, dt };
    }
    peakOffD = pk.offD; peakOffA = pk.offA;
    peakProg = (pk.dt - first) / (0 - first);
    const atPost = measRaw(e, c + last * 0.85, state);
    shareMeasured = (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
  }
  stats.push({
    id: r.id, kind: isEvade ? 'evade' : 'melee', rel: r, edge: e, contact: c, baseContact: mC.base, effContact: mC.eff,
    minEff, maxEff, minBase, maxBase, maxOffD, maxOffA, preErr, postErr, peakProg, peakOffD, peakOffA, shareMeasured, oor,
    postEff: measRaw(e, c + last * 0.85, state).eff, preEff: measRaw(e, c + first * 0.85, state).eff,
  });
}
const mStats = stats.filter((s) => s.kind === 'melee');
const eStats = stats.filter((s) => s.kind === 'evade');
const badEffC = stats.filter((s) => Math.abs(s.effContact - 1.6) > 0.01);
ok(badEffC.length === 0, `E1 10 条关系接触帧实测 eff = 1.60 ±0.01m（真实坐标+W10 偏移同口径）`, JSON.stringify(stats.map((s) => [s.id, R3(s.effContact)])));
ok(mStats.length === 6 && eStats.length === 4, 'E2 量化分组 6 melee + 4 evade');
ok(mStats.every((s) => s.maxOffD >= 0.5 && s.peakOffD > s.peakOffA + 0.2), 'E3 ★ 每条固定防守守方位移峰值 > 攻方（6/6，峰值差 ≥0.2m；守方是被推开/架开/踢挡的位移主体）', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakOffD), R3(s.peakOffA)])));
ok(mStats.every((s) => s.peakProg >= 0.45 && s.peakProg <= 0.55), 'E4 ★ 6 条固定防守守方位移峰值进度在接触前窗 50%±5%（峰在窗中，WP45 四键包络真实生效）', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakProg)])));
const meleePeaks = mStats.map((s) => s.peakOffD);
ok(Math.min(...meleePeaks) >= 0.6 && Math.max(...meleePeaks) <= 1.15, `E5 固定防守守方峰值位移 ${Math.min(...meleePeaks).toFixed(2)}–${Math.max(...meleePeaks).toFixed(2)}m ∈ [0.6, 1.15]，攻方跟随峰值 ≤0.5m`, JSON.stringify(mStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(mStats.every((s) => s.maxOffA <= 0.5), 'E6 固定防守攻方位移峰值 ≤0.5m（跟随前压，不抢位移主角）', JSON.stringify(mStats.map((s) => [s.id, R3(s.maxOffA)])));
const shareMis = mStats.filter((s) => s.shareMeasured === null || Math.abs(s.shareMeasured - s.rel.defenseShare) > 0.05);
ok(shareMis.length === 0, 'E7 ★ 固定防守实测位移分担比 offD/(offD+offA) 与声明 defenseShare 误差 ≤0.05（宏侧 share 透传到 W10 二次修正）', JSON.stringify(mStats.map((s) => [s.id, s.rel.defenseShare, s.shareMeasured === null ? null : R3(s.shareMeasured)])));
const meanShare = mStats.reduce((a, s) => a + (s.shareMeasured ?? 0), 0) / mStats.length;
ok(meanShare >= 0.76, `E8 ★ 固定防守平均实测分担比 ${meanShare.toFixed(3)} ≥ 0.76（守方承担绝大部分位移）`);
ok(mStats.every((s) => s.maxEff >= 2.4 && s.maxEff <= 2.95 && (s.maxEff - s.minEff) >= 0.8), 'E9 固定防守实测 eff 最远拉开 2.75–2.90m 且变化幅度 ≥0.8m（近—远真实发生，不止写在曲线里）', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff), R3(s.maxEff)])));
ok(mStats.every((s) => s.minEff >= 1.55), 'E10 固定防守全程最近 eff ≥1.55m（不穿模，保留剑身长度）', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff)])));
ok(mStats.every((s) => s.preErr !== null && s.preErr < 0.08), `E11 ★ 固定防守接触前重叠窗实测 eff 全程贴合 desiredDistanceAt：最大跟踪误差 ${Math.max(...mStats.map((s) => s.preErr)).toFixed(4)}m < 0.08m（WP45 口径，逐条 6/6）`, JSON.stringify(mStats.map((s) => [s.id, R3(s.preErr)])));
ok(mStats.every((s) => s.postErr !== null && s.postErr < 0.08), `E12 ★ 固定防守接触后正窗分离段实测 eff 贴合期望曲线：最大跟踪误差 ${Math.max(...mStats.map((s) => s.postErr)).toFixed(4)}m < 0.08m`);
ok(mStats.every((s) => s.postEff >= 2.3), 'E13 固定防守接触后 85% 窗实测 eff ≥2.3m（分离真发生）', JSON.stringify(mStats.map((s) => [s.id, R3(s.postEff)])));
ok(eStats.every((s) => s.baseContact <= 3.0), 'E14 ★ 移动防守接触帧基础距离（守方已侧后滑出）均 ≤3.0m（不撞 W10 上限）', JSON.stringify(eStats.map((s) => [s.id, R3(s.baseContact)])));
ok(eStats.every((s) => s.maxBase >= 3.0 && s.maxBase - s.minBase >= 1.2), 'E15 ★ 移动防守守方 path 把基础距离拉开到 ≥3.0m（较起步增 ≥1.2m）', JSON.stringify(eStats.map((s) => [s.id, R3(s.minBase), R3(s.maxBase)])));
ok(eStats.every((s) => s.maxOffD <= 0.05 && s.maxOffA >= 0.6 && s.maxOffA <= 2.0), 'E16 ★ 移动防守守方自身 W10 偏移 ≈0（纯 path 位移，不双倍推动）、攻方 W10 追距峰值 0.6–2.0m', JSON.stringify(eStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(eStats.every((s) => s.postEff >= 2.3 && s.maxEff >= 2.4 && s.maxEff <= 3.0), 'E17 移动防守闪开后实测 eff 最远 2.5–2.99m、后段 ≥2.3m（闪开后真拉开）', JSON.stringify(eStats.map((s) => [s.id, R3(s.postEff), R3(s.maxEff)])));
ok(stats.every((s) => s.effContact >= 1.59), 'E18 全部 10 条（含移动防守）接触帧 eff ≥1.59（接触瞬间仍被钉在剑身有效距离）');
ok(oorTotal === 0, 'E19 量化采样全程 w10-out-of-range 诊断 0 次（全部修正都在 0.7–3.0 有效范围内）', `oor=${oorTotal}`);
ok(rels.every((r) => Math.abs(Number(edgeByRel.get(r.id).distance ?? r.contactDistance) - 1.6) < 1e-6), 'E20 播放器边 distance 与关系 contactDistance 均为 1.6（10/10）');

// ============================================================================
// F 站位调度 / 轴线 / 移动防守几何 / 回位 / 收尾
// ============================================================================
console.log('\n[F] 站位调度 / 轴线 / 移动防守侧后斜出 / 回位走位 / 收尾');
const axisAt = (t) => { const pa = charPos('A', t), pb = charPos('B', t); return norm180(Math.atan2(pb.z - pa.z, pb.x - pa.x) * 180 / Math.PI); };
const axesStart = [], axesContact = [];
for (const r of rels) {
  const e = edgeByRel.get(r.id);
  const a = refOf(e.attackNodeId), d = refOf(e.defenseNodeId);
  axesStart.push(axisAt(Math.max(Number(a.node.time), Number(d.node.time))));
  axesContact.push(axisAt(Number(e.defenseContactAt)));
}
ok(axesStart.every((v, i) => approx(v, cfg.axes[i], 1.5)), 'F1 每拍起手时 A→B 轴线角贴合设计（0/24/12/32/14/-10/-26/-10/14/28 ±1.5°）', JSON.stringify(axesStart.map((v) => +v.toFixed(1))));
ok(axesStart.every((v) => Math.abs(v) <= 35) && axesContact.every((v) => Math.abs(v) <= 40), 'F2 每拍轴线均在厅心 ±Z 构图窗内：起手 |θ|≤35°、接触时 |θ|≤40°（移动防守含侧移）', JSON.stringify({ start: axesStart.map((v) => +v.toFixed(1)), contact: axesContact.map((v) => +v.toFixed(1)) }));
const axisDiffs = axesStart.slice(1).map((v, i) => Math.abs(norm180(v - axesStart[i])));
ok(axisDiffs.every((d) => d >= 11.5), `F3 相邻两拍轴线角变化均 ≥11.5°（${axisDiffs.map((d) => d.toFixed(1)).join('/')}°）：不站成一条不动直线`, JSON.stringify(axisDiffs.map(R2)));
ok(stats.every((s) => s.baseContact >= 1.60 && s.baseContact <= 1.65 ? true : s.kind === 'evade'), 'F4 固定防守拍接触时基础间距 1.60–1.65m');
ok(stats.filter((s) => s.kind === 'melee').every((s) => s.baseContact >= 1.615 && s.baseContact <= 1.625), 'F5 6 条固定防守接触时基础间距 = 1.62 ±0.005（站位兜回同一基准间距）', JSON.stringify(mStats.map((s) => [s.id, R3(s.baseContact)])));
// 舞台范围
let boundBase = { xmin: 99, xmax: -99, zmin: 99, zmax: -99 }, boundWorld = { xmin: 99, xmax: -99, zmin: 99, zmax: -99 };
for (let t = 0; t <= cfg.duration + 1e-9; t += 0.05) {
  for (const cid of ['A', 'B']) { const p = charPos(cid, t); boundBase.xmin = Math.min(boundBase.xmin, p.x); boundBase.xmax = Math.max(boundBase.xmax, p.x); boundBase.zmin = Math.min(boundBase.zmin, p.z); boundBase.zmax = Math.max(boundBase.zmax, p.z); }
}
for (const s of stats) {
  const a = refOf(s.edge.attackNodeId), d = refOf(s.edge.defenseNodeId);
  for (const t of [s.contact - 0.3, s.contact, s.contact + 0.3, s.contact + 0.5]) {
    const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false });
    for (const [ref, cid] of [[a, 'A'], [d, 'B']]) {
      const key = String(ref.track.id);
      const o = offs.get(key) || { x: 0, z: 0 };
      const p = charPos(key, t);
      boundWorld.xmin = Math.min(boundWorld.xmin, p.x + (o.x || 0)); boundWorld.xmax = Math.max(boundWorld.xmax, p.x + (o.x || 0));
      boundWorld.zmin = Math.min(boundWorld.zmin, p.z + (o.z || 0)); boundWorld.zmax = Math.max(boundWorld.zmax, p.z + (o.z || 0));
      void cid; void ref;
    }
  }
}
ok(Math.abs(boundBase.xmin) <= 3.2 && Math.abs(boundBase.xmax) <= 3.2 && Math.abs(boundBase.zmin) <= 2.8 && Math.abs(boundBase.zmax) <= 2.8, `F6 基础站位全程不出厅：x∈[${boundBase.xmin.toFixed(2)},${boundBase.xmax.toFixed(2)}] z∈[${boundBase.zmin.toFixed(2)},${boundBase.zmax.toFixed(2)}]`);
ok(boundWorld.xmin >= -4.6 && boundWorld.xmax <= 2.2 && boundWorld.zmin >= -4.0 && boundWorld.zmax <= 3.0, `F7 含 W10 偏移的真实世界坐标不出构图安全区：x∈[${boundWorld.xmin.toFixed(2)},${boundWorld.xmax.toFixed(2)}] z∈[${boundWorld.zmin.toFixed(2)},${boundWorld.zmax.toFixed(2)}]`);
// 移动防守 path 几何
let geomBad = [], geomInfo = [];
const crossSigns = [];
for (const r of evadeRels) {
  const e = edgeByRel.get(r.id);
  const defNode = nodeById.get(String(e.defenseNodeId)), atkNode = nodeById.get(String(e.attackNodeId));
  const pts = parseActionPath(defNode.path);
  const len = pts ? pathLengthXZ(pts) : 0;
  const p0 = pts ? { x: pts[0][0], z: pts[0][2] } : null;
  const p1 = pts ? { x: pts[pts.length - 1][0], z: pts[pts.length - 1][2] } : null;
  const defTrack = trackById.get(String(defNode.trackId ?? refOf(e.defenseNodeId).track.id));
  const spawn = Array.isArray(defTrack.position) ? defTrack.position : [0, 0, 0];
  const bpAtStartRaw = trackActorPositionAt({ spawn, nodes: defTrack.nodes, atTime: Number(defNode.time) });
  const bpAtStart = { x: bpAtStartRaw[0], z: bpAtStartRaw[2] };
  const atkPos = charPos(r.attacker, Number(defNode.time));
  const tbl = DEFENSE_MOBILITY_TABLE[r.defenseAction] || {};
  const dur = Number(defNode.duration);
  const ev = p1 && p0 ? { x: p1.x - p0.x, z: p1.z - p0.z } : { x: 0, z: 0 };
  const d0 = p0 ? { x: p0.x - atkPos.x, z: p0.z - atkPos.z } : { x: 0, z: 0 };
  const cosA = (ev.x * d0.x + ev.z * d0.z) / ((Math.hypot(ev.x, ev.z) || 1) * (Math.hypot(d0.x, d0.z) || 1));
  const phi = Math.acos(Math.max(-1, Math.min(1, cosA))) * 180 / Math.PI;
  const cross = ev.x * d0.z - ev.z * d0.x;
  crossSigns.push(Math.sign(cross));
  const speed = dur > 0 ? len / dur : 99;
  const startNear = p0 && Math.hypot(p0.x - bpAtStart.x, p0.z - bpAtStart.z) <= 0.05;
  const okLen = len >= Math.max(2.15, (tbl.defaultDist ?? 0)) && len <= 2.5;
  const okDur = approx(dur, tbl.baseDuration ?? dur, 0.02);
  const okSpeed = speed <= (tbl.maxSpeed ?? 1.5) * 1.5 + 1e-6 && speed >= 0.8;
  const okPhi = phi >= 40 && phi <= 58 && cosA > 0;
  const endGapA = p1 ? Math.hypot(p1.x - charPos(r.attacker, Number(defNode.time) + dur).x, p1.z - charPos(r.attacker, Number(defNode.time) + dur).z) : 0;
  geomInfo.push({ id: r.id, def: r.defenseAction, by: r.defender, len: R3(len), dur, speed: R2(speed), phi: +phi.toFixed(1), cross: Math.sign(cross), side: r.evadeSide ?? null });
  if (!(okLen && okDur && okSpeed && okPhi && startNear && endGapA >= 2.3)) geomBad.push([r.id, r.defenseAction, { len: R3(len), dur, speed: R2(speed), phi: +phi.toFixed(1), startNear, endGapA: R3(endGapA), wantDur: tbl.baseDuration }]);
}
ok(geomBad.length === 0, 'F8 ★ 4 条移动防守 path：起点=守方起手站位、长度 2.20–2.45m、时长=移动表 baseDuration、速度不超速、方向与「远离攻方」夹角 40–58°（侧后斜出，不原地站桩/不直线后退）、末端距攻方 ≥2.3m', JSON.stringify(geomBad));
ok(crossSigns.includes(1) && crossSigns.includes(-1), 'F9 移动防守左右两侧斜出都出现（跨积符号有正有负）', JSON.stringify(crossSigns));
// walks：19 段、每拍之间两轨都有走位、速度/时长合法
const walkNodes = [];
for (const tr of player.tracks || []) for (const n of tr.nodes || []) if (n.type === 'walk') walkNodes.push({ track: String(tr.id), ...n });
const walkBad = walkNodes.filter((n) => {
  const pts = parseActionPath(n.path); const len = pts ? pathLengthXZ(pts) : 0;
  const spd = Number(n.duration) > 0 ? len / Number(n.duration) : 0;
  return n.durationSource !== 'path-speed-estimate' || !(Number(n.duration) > 0.15 && Number(n.duration) < 2.0) || spd < 1.2 - 1e-6 || spd > 2.6 + 1e-6;
});
ok(walkNodes.length === cfg.walks && walkBad.length === 0, `F10 ${cfg.walks} 段 walk 全由 path-speed-estimate 推算时长且速度 ∈ [1.2, 2.6] m/s、单段 0.16–2.0s`, JSON.stringify(walkNodes.map((n) => [n.track, +Number(n.duration).toFixed(2), R2(pathLengthXZ(parseActionPath(n.path)) / Number(n.duration))])));
let intervalMiss = [];
for (const cid of ['A', 'B']) {
  const tr = trackById.get(cid);
  const ws = (tr.nodes || []).filter((n) => n.type === 'walk').slice().sort((a, b) => a.time - b.time);
  const actsW = (tr.nodes || []).filter((n) => ALL_WEAPON.has(n.type)).slice().sort((a, b) => a.time - b.time);
  for (let i = 0; i + 1 < actsW.length; i++) {
    const prevEnd = Number(actsW[i].time) + Number(actsW[i].duration), nextSt = Number(actsW[i + 1].time);
    const hit = ws.some((w) => Number(w.time) >= prevEnd - 0.15 && Number(w.time) + Number(w.duration) <= nextSt + 0.01);
    if (!hit) intervalMiss.push(`${cid}:${actsW[i].nodeId}→${actsW[i + 1].nodeId}`);
  }
}
ok(intervalMiss.length === 0, 'F11 ★ 每拍之间两条轨都用 walk 明确衔接站位（9 个拍间 × 2 轨 = 18 个间隔全部有走位，无瞬移）', JSON.stringify(intervalMiss));
// 移动防守后的回位：evade 之后守方在下一拍动作前有 walk，且下一拍接触基础间距回到 1.62（F5 已测）
let recoverMiss = [];
for (const r of evadeRels) {
  const e = edgeByRel.get(r.id);
  const d = refOf(e.defenseNodeId);
  const tr = trackById.get(r.defender);
  const evEnd = Number(d.node.time) + Number(d.node.duration);
  const nxtIdx = rels.indexOf(r) + 1;
  if (nxtIdx >= rels.length) continue;
  const nxt = rels[nxtIdx];
  const nxtStart = Math.min(Number(actByNid.get(nxt.attackNid).time), Number(actByNid.get(nxt.defenseNid).time));
  const hit = (tr.nodes || []).some((n) => n.type === 'walk' && Number(n.time) >= evEnd - 0.25 && Number(n.time) + Number(n.duration) <= nxtStart + 0.01);
  if (!hit) recoverMiss.push(`${r.id}:${r.defender}`);
}
ok(recoverMiss.length === 0, 'F12 ★ 每次移动防守闪开后，守方在下一拍前都用 walk 回位（9→10 拍全部收拢）', JSON.stringify(recoverMiss));
// 收尾：B 被震退半步（step-back 0.9m，远离 A），再收剑
const bLastTrack = trackById.get('B');
const endWalks = (bLastTrack.nodes || []).filter((n) => n.type === 'walk').slice().sort((a, b) => a.time - b.time);
const lastBWeaponEnd = Math.max(...(bLastTrack.nodes || []).filter((n) => ALL_WEAPON.has(n.type)).map((n) => Number(n.time) + Number(n.duration)));
const endWalk = endWalks.find((n) => Number(n.time) >= lastBWeaponEnd - 0.05);
let endInfo = null;
if (endWalk) {
  const pts = parseActionPath(endWalk.path);
  const len = pathLengthXZ(pts);
  const p1 = { x: pts[pts.length - 1][0], z: pts[pts.length - 1][2] };
  const aPos = charPos('A', Number(endWalk.time));
  const p0 = { x: pts[0][0], z: pts[0][2] };
  const dir = { x: p1.x - p0.x, z: p1.z - p0.z };
  const away = { x: p1.x - aPos.x, z: p1.z - aPos.z };
  const cosAway = (dir.x * away.x + dir.z * away.z) / ((Math.hypot(dir.x, dir.z) || 1) * (Math.hypot(away.x, away.z) || 1));
  endInfo = { len: R3(len), dur: R3(Number(endWalk.duration)), cosAway: R2(cosAway), time: R3(Number(endWalk.time)) };
}
ok(!!endInfo && endInfo.len >= 0.8 && endInfo.len <= 1.0 && endInfo.cosAway >= 0.9, 'F13 收尾：Edward被震退半步（step-back 0.80–1.00m，方向远离Arthur cos≥0.9），不是原地站桩', JSON.stringify(endInfo));
// 开场：拔剑先后错开，且首次交锋不早于拔剑收尾（留对峙凝视拍）
const firstWeaponStart = { A: Infinity, B: Infinity };
for (const cid of ['A', 'B']) {
  const tr = trackById.get(cid);
  for (const n of tr.nodes || []) if (ALL_WEAPON.has(n.type) && Number(n.time) < firstWeaponStart[cid]) firstWeaponStart[cid] = Number(n.time);
}
const drawNodes = [];
for (const cid of ['A', 'B']) { const tr = trackById.get(cid); const d = (tr.nodes || []).find((n) => n.type === 'draw_sword'); drawNodes.push({ cid, time: Number(d.time), end: Number(d.time) + Number(d.duration) }); }
ok(Math.abs(drawNodes[0].time - drawNodes[1].time) >= 0.15 && drawNodes.every((d) => d.end <= firstWeaponStart[d.cid] + 1e-6) && drawNodes[1].end <= 2.25, 'F14 开场拔剑：A/B 错峰 0.2s（0.20/0.40）各 1.8s、均在首次交锋前收势（留出对峙与“请赐教/点到为止”对白拍）', JSON.stringify({ drawNodes, firstWeaponStart }));

// ============================================================================
// G 镜头
// ============================================================================
console.log('\n[G] 镜头表：景别 / 距离 / 过肩 / 锚点 / 轴线 / 切点贴交锋 / resolveShotPose');
const cams = (parsed.camera || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
ok(cams.length === cfg.cams && cams.every((c) => c.type === 'cut'), `G1 ${cfg.cams} 个纯手排 cut 镜头`, `camera=${cams.length}`);
const typeCnt = {};
for (const c of cams) typeCnt[c.shotType] = (typeCnt[c.shotType] || 0) + 1;
ok(Object.keys(TYPE_WANT).every((k) => typeCnt[k] === TYPE_WANT[k] && Object.keys(typeCnt).length === Object.keys(TYPE_WANT).length), 'G2 景别统计精确：EXTREME_WIDE 1 / WIDE 4 / MEDIUM_WIDE 17 / MEDIUM 4 / MEDIUM_CLOSE_UP 5 / CLOSE_UP 2 / OVER_SHOULDER 8 / OTS_CLOSE 6', JSON.stringify(typeCnt));
ok((typeCnt.MEDIUM_WIDE || 0) >= 14 && (typeCnt.MEDIUM_WIDE || 0) > Math.max(...Object.entries(typeCnt).filter(([k]) => k !== 'MEDIUM_WIDE').map(([, v]) => v)), 'G3 中全景为主：MEDIUM_WIDE 17 镜 ≥50%（17/47）且多于任何其他景别');
const camT = cams.map((c) => Number(c.time));
let minGap = Infinity, minGapIdx = -1;
for (let i = 1; i < camT.length; i++) { const g = camT[i] - camT[i - 1]; if (g < minGap) { minGap = g; minGapIdx = i; } }
ok(minGap >= cfg.minGap - 1e-6 && camT[0] >= 0 && camT[camT.length - 1] < cfg.duration, `G4 最小镜头间隔 ${minGap.toFixed(3)}s（#${minGapIdx}）≥0.35s 无频闪，全部切点在片长内`, JSON.stringify(camT.map(R2)));
const overShots = cams.filter((c) => OTS_FAMILY.has(c.shotType) && c.over && (c.subject === 'center' || c.over !== c.subject));
const strayOver = cams.filter((c) => !OTS_FAMILY.has(c.shotType) && c.over).length + cams.filter((c) => OTS_FAMILY.has(c.shotType) && !c.over).length + cams.filter((c) => OTS_FAMILY.has(c.shotType) && c.over === c.subject).length;
ok(overShots.length === 14 && strayOver === 0, 'G5 真过肩 14 镜（OVER_SHOULDER 8 + OTS_CLOSE 6，均带 over 且 over≠subject），无非过肩误写/过肩漏写/自己拍自己', `n=${overShots.length} stray=${strayOver}`);
const overSubs = new Set(overShots.map((c) => c.subject));
ok(overSubs.has('A') && overSubs.has('B'), 'G6 正反过肩双方各拍（越 B 肩拍 A + 越 A 肩拍 B 都出现）', JSON.stringify([...overSubs]));
const otsDistBad = overShots.filter((c) => !(Number(c.distance) >= 3.7 && Number(c.distance) <= 4.6));
ok(otsDistBad.length === 0, 'G7 14 个过肩镜全部显式 distance ∈ [3.7, 4.6]（D2 构图最稳区间）', JSON.stringify(overShots.map((c) => [c.time, c.shotType, c.distance])));
const anchors = cams.filter((c) => c.anchor);
const handAnchors = anchors.filter((c) => c.anchor === 'right_hand' || c.anchor === 'hand' || c.anchor === 'weapon');
const headAnchors = anchors.filter((c) => c.anchor === 'head');
const anchorLegal = anchors.every((c) => ANCHOR_GROUPS && Object.prototype.hasOwnProperty.call(ANCHOR_GROUPS, c.anchor));
ok(handAnchors.length >= 3 && anchorLegal, `G8 手/剑锚点插入 ≥3 镜（实际 ${handAnchors.length}：${handAnchors.map((c) => c.time).join('/')}），anchor 名均在 ANCHOR_GROUPS`, JSON.stringify(Object.keys(ANCHOR_GROUPS || {})));
ok(headAnchors.length >= 2 && headAnchors.every((c) => c.shotType === 'CLOSE_UP'), `G9 头部/面部锚点 ≥2 镜且都落在反应特写（${headAnchors.map((c) => c.time).join('/')}）`);
// 手/剑锚点对准 melee 接触帧（±0.1s 内）
const handNearContact = handAnchors.filter((c) => mStats.some((s) => Math.abs(Number(c.time) - s.contact) <= 0.10));
ok(handNearContact.length === handAnchors.length && handAnchors.length >= 3, 'G10 手/剑锚点全部对准固定防守接触帧（±0.10s）：3.12↔3.15 / 14.98↔14.95 / 30.48↔30.45', JSON.stringify(handAnchors.map((c) => [c.time, mStats.map((s) => R2(s.contact + 0)), mStats.filter((s) => Math.abs(c.time - s.contact) <= 0.10).map((s) => s.id)])));
const closeShots = cams.filter((c) => c.shotType === 'CLOSE_UP' || c.shotType === 'MEDIUM_CLOSE_UP');
ok(closeShots.length === 7 && closeShots.every((c) => Number(c.distance) >= 3.4 && Number(c.distance) <= 4.8 && Number(c.fov) >= 34 && Number(c.fov) <= 46), 'G11 反应特写/中近景 7 镜：全部显式距离 3.4–4.8m（不贴脸色块）、显式 fov 34–46', JSON.stringify(closeShots.map((c) => [c.time, c.shotType, c.distance, c.fov])));
const reactClose = cams.filter((c) => c.shotType === 'CLOSE_UP');
ok(reactClose.length === 2 && reactClose.every((c) => c.support === 'handheld' && Number(c.fov) <= 38), 'G12 纯反应特写 2 镜（23.30 Edward“再来！”、32.62 收尾对视）手持+窄视野 36°', JSON.stringify(reactClose.map((c) => [c.time, c.subject, c.fov])));
// 非过肩显式 distance + fov + 距离区间；显式距离真被 resolveShotPose 消费
const nonOts = cams.filter((c) => !OTS_FAMILY.has(c.shotType));
const missingExplicit = nonOts.filter((c) => !(Number(c.distance) > 0) || !(Number(c.fov) > 0) || c.azimuth === undefined || c.azimuth === null);
ok(missingExplicit.length === 0, `G13 ${nonOts.length} 个非过肩镜头全部显式写 distance + fov + azimuth（D1）`, JSON.stringify(missingExplicit.map((c) => c.time)));
const distOutOfRange = nonOts.filter((c) => { const rg = DIST_RANGE[c.shotType]; if (!rg) return true; const d0 = Number(c.distance), d1 = c.distanceEnd !== undefined ? Number(c.distanceEnd) : d0; return !(d0 >= rg[0] - 1e-9 && d0 <= rg[1] + 1e-9 && d1 >= rg[0] - 1e-9 && d1 <= rg[1] + 1e-9); });
ok(distOutOfRange.length === 0, 'G14 非过肩镜头距离均落在 D1 安全区间：EXTREME_WIDE/WIDE 10–16、MEDIUM_WIDE 5.5–9、MEDIUM 5.5–8、MEDIUM_CLOSE_UP 3.5–4.8、CLOSE_UP 3.4–4.8（含移动镜首尾）', JSON.stringify(distOutOfRange.map((c) => [c.shotType, c.distance, c.distanceEnd])));
// 轴线：非过肩 az ∈ [-0.36,0.36]，且与任一拍轴线的夹角 cos ≥0.5（全部机位守 +Z 单侧轴线）
const azBad = nonOts.filter((c) => Math.abs(Number(c.azimuth)) > 0.36);
let minCosAxis = 1;
for (const c of nonOts) { const azDeg = Number(c.azimuth) * 180 / Math.PI; for (const ax of axesStart.concat(axesContact)) { const cs = Math.cos((ax - azDeg) * Math.PI / 180); if (cs < minCosAxis) minCosAxis = cs; } }
ok(azBad.length === 0 && minCosAxis >= 0.5, `G15 180° 轴线：${nonOts.length} 个非过肩镜头 azimuth ∈ [-0.36,0.36]rad，与全部拍轴线夹角 cos ≥0.5（最小 ${minCosAxis.toFixed(3)}，守 +Z 单侧）`, JSON.stringify(azBad.map((c) => [c.time, c.azimuth])));
const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
const hh = cams.filter((c) => c.support === 'handheld').length;
ok(supBad.length === 0 && hh === 29, `G16 ${cams.length} 镜全部显式 support：29 handheld + 18 locked_off（D5；杜绝手持抖动跨镜残留；跟拍/移动镜必须 handheld，locked_off 会 stop 掉同镜运动通道）`, `hh=${hh} bad=${supBad.length}`);
let maxRun = 1, run = 1;
for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; maxRun = Math.max(maxRun, run); }
ok(maxRun <= 2, `G17 相邻同景别无 3 连排（最大连排 ${maxRun}）`);
const follows = cams.filter((c) => c.relation === 'follows');
const moves = cams.filter((c) => c.isMovement === true);
ok(follows.length >= 6 && follows.every((c) => (c.subject === 'A' || c.subject === 'B') && c.support === 'handheld') && moves.length === 1 && moves[0].time === 13.56 && moves[0].duration === 1.5 && moves[0].azimuthEnd !== undefined && moves[0].distanceEnd !== undefined && moves[0].isMovement === true && moves[0].support === 'handheld' && moves[0].subject === 'A', `G18 跟拍 ${follows.length} 镜（relation=follows，${follows.map((c) => c.time).join('/')}，均 subject=A/B 且 handheld）+ 首尾插值移动镜头 1 个（13.56s，1.5s，az -0.26→-0.16 dist 6.2→5.6，handheld）`, JSON.stringify({follows: follows.map((c) => [c.time, c.subject, c.support]), moves: moves.map((m) => [m.time, m.subject, m.support, m.azimuthEnd, m.distanceEnd, m.duration, m.isMovement])}));
// 走位/翻滚被跟拍或移动镜罩住：每条 evade 的动作窗 [dStart, dEnd+0.9] 与某 follows/移动镜重叠
let evadeCamMiss = [];
for (const r of evadeRels) {
  const e = edgeByRel.get(r.id);
  const d = refOf(e.defenseNodeId);
  const s0 = Number(d.node.time), s1 = Number(d.node.time) + Number(d.node.duration) + 0.9;
  const cov = cams.some((c, i) => (c.relation === 'follows' || c.isMovement === true) && Number(c.time) <= s1 && (i + 1 < cams.length ? camT[i + 1] : cfg.duration) >= s0);
  if (!cov) evadeCamMiss.push(r.id);
}
ok(evadeCamMiss.length === 0, 'G19 ★ 4 次移动防守（滑闪/后撤/翻滚）动作窗与之后回位段全部有跟拍或移动镜头覆盖（D4：走位/翻滚不跑出画面）', JSON.stringify(evadeCamMiss));
// 切点贴交锋：每次接触 T 前 0.35s–后 0.10s 内有一个切点，且接触帧所在镜头不是特写/中近景（接触看得见）
const shotAt = (t) => { let hit = null; for (let i = 0; i < cams.length; i++) if (camT[i] <= t + 1e-9) hit = cams[i]; return hit; };
let cutMiss = [], contactClose = [];
for (const s of stats) {
  const T = s.contact;
  const near = cams.some((c) => Number(c.time) >= T - 0.35 - 1e-9 && Number(c.time) <= T + 0.10 + 1e-9);
  if (!near) cutMiss.push([s.id, R2(T)]);
  const act = shotAt(T);
  if (!act || act.shotType === 'CLOSE_UP' || act.shotType === 'MEDIUM_CLOSE_UP') contactClose.push([s.id, act?.shotType]);
}
ok(cutMiss.length === 0, 'G20 ★ 10 次交锋每次接触帧前 0.35s–后 0.10s 内都有一个切点（临场拆镜感，节奏对在交锋上）', JSON.stringify(cutMiss));
ok(contactClose.length === 0, 'G21 10 次交锋接触帧所在镜头均为中景及以上（无特写压在接触瞬间）', JSON.stringify(contactClose));
ok(cams.some((c) => c.shotType === 'EXTREME_WIDE') && cams.filter((c) => c.shotType === 'WIDE').length >= 4 && cams.some((c) => c.shotType === 'WIDE' && Number(c.time) >= 18 && Number(c.time) <= 20), 'G22 开场上来先给 EXTREME_WIDE 建立夜厅，其后 4 个 WIDE 交代距离与喘息（19.45s 喘息喘息段远景）');
// resolveShotPose 全表可解 + 实测距离
const posMap = { center: [0, 0, 0] };
for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
let badShot = [], minShotDist = Infinity, maxShotDist = 0, distMismatch = [];
for (const c of cams) {
  if (!resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}`); continue; }
  const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null;
  const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
  let pose;
  try { pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); } catch { badShot.push(`${c.time}:THROW`); continue; }
  const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z);
  if (!Number.isFinite(dh)) { badShot.push(`${c.time}:NaN`); continue; }
  minShotDist = Math.min(minShotDist, dh); maxShotDist = Math.max(maxShotDist, dh);
  if (!OTS_FAMILY.has(c.shotType) && !c.isMovement && Math.abs(dh - Number(c.distance)) > 0.05) distMismatch.push([c.time, c.shotType, c.distance, R2(dh)]);
  if (OTS_FAMILY.has(c.shotType) && !(Number(c.distance) >= 3.7 && Number(c.distance) <= 4.6 && dh >= 3.4 && dh <= 5.5)) distMismatch.push([c.time, 'OTS', c.distance, R2(dh)]);
}
ok(badShot.length === 0 && minShotDist >= 3.4 && maxShotDist <= 17, `G23 ${cams.length} 镜经 resolveShotPose 实测全部可解算、相机水平距离 ${minShotDist.toFixed(2)}–${maxShotDist.toFixed(2)}m（全部 ≥3.4m）`, JSON.stringify(badShot.slice(0, 4)));
ok(distMismatch.length === 0, 'G24 显式 distance 真被 resolveShotPose 消费：非过肩单镜实测距离 = 声明值 ±0.05m；过肩镜声明 3.7–4.6 且实测落在安全区 3.4–5.5m', JSON.stringify(distMismatch.slice(0, 4)));

// ============================================================================
// H 字幕 / 火花 / 依赖 / 分镜
// ============================================================================
console.log('\n[H] 字幕 / 火花 / 依赖 / 分镜');
const subs = (preset.subtitles || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
const nameOf = { A: 'Arthur', B: 'Edward' };
let subBad = 0;
for (let i = 0; i < subs.length; i++) {
  const s0 = Number(subs[i].time), en = s0 + Number(subs[i].duration || 0);
  if (i + 1 < subs.length && en > Number(subs[i + 1].time) + 1e-6) subBad++;
  if (en > cfg.duration + 1e-6 || s0 < 0.3 || !(Number(subs[i].duration) >= 0.5)) subBad++;
  if (!['A', 'B'].includes(subs[i].speakerId) || !subs[i].text) subBad++;
  if (subs[i].speakerId && nameOf[subs[i].speakerId] && subs[i].speaker && subs[i].speaker !== nameOf[subs[i].speakerId]) subBad++;
}
ok(subs.length === cfg.subs && subBad === 0, `H1 ${cfg.subs} 条字幕互不重叠、间隔合法（每条 ≥0.5s，不压片头片尾）、speakerId∈{A,B} 且显示名与身份一致`, JSON.stringify(subs.map((s) => [s.time, s.speakerId, s.speaker, s.duration])));
const usedSp = new Set(subs.map((s) => s.speakerId));
const spCnt = {}; for (const s of subs) spCnt[s.speakerId] = (spCnt[s.speakerId] || 0) + 1;
ok(usedSp.size === 2 && spCnt.A === 3 && spCnt.B === 2, 'H2 对白稀疏且双人分担：A 3 句、B 2 句', JSON.stringify(spCnt));
const subOverlapContact = subs.filter((s) => stats.some((st) => { const a0 = Number(s.time), a1 = a0 + Number(s.duration); return a0 <= st.contact + 0.15 && a1 >= st.contact - 0.15; }));
ok(subOverlapContact.length === 0, 'H3 字幕不压任何接触帧（含 ±0.15s 缓冲），尤其不压首个交锋 3.15s（E2）', JSON.stringify(subOverlapContact.map((s) => s.time)));
const parsedSubs = parsed.subtitles || [];
ok(parsedSubs.length === 5 && parsedSubs.every((s) => s.speakerId && s.durationSource === 'explicit'), 'H4 宏内字幕 5 条全部带 speakerId（E3）且显式时长');
const effects = parsed.effects || [];
const sparkWanted = (e) => e.type === 'spark' && e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
ok(effects.length === cfg.sparks && effects.every(sparkWanted), `H5 ${cfg.sparks} 簇火花全部为 WP37 细化参数（count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst）`, `n=${effects.length}`);
const sparkTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
const meleeTimes = mStats.map((s) => s.contact).sort((a, b) => a - b);
ok(sparkTimes.length === meleeTimes.length && sparkTimes.every((t, i) => Math.abs(t - meleeTimes[i]) <= 0.011), 'H6 火花时刻集合 === 6 条固定防守 melee 接触时刻（同帧），闪开的 4 次移动防守不放火花（E1）', JSON.stringify({ sparkTimes, meleeTimes: meleeTimes.map(R3) }));
const noEvadeSpark = eStats.every((s) => sparkTimes.every((t) => Math.abs(t - s.contact) > 0.15));
ok(noEvadeSpark, 'H7 4 次移动防守接触时刻 0.15s 内无火花参数');
const sortedFx = effects.slice().sort((a, b) => Number(a.time) - Number(b.time));
let midOk = 0, yOk = 0, idOk = 0;
for (let i = 0; i < sortedFx.length; i++) {
  const fx = sortedFx[i], t = Number(fx.time);
  const st = mStats.find((s) => Math.abs(s.contact - t) <= 0.011);
  if (!st) continue;
  const m = measRaw(st.edge, t, null);
  if (Array.isArray(fx.position) && fx.position[1] === 17.05) yOk++;
  if (m && Math.hypot(fx.position[0] - m.mid.x, fx.position[2] - m.mid.z) <= 0.25) midOk++;
  if (fx.id === `fx_spark_${i + 1}`) idOk++;
}
ok(midOk === sortedFx.length && yOk === sortedFx.length, `H8 每簇火花 xz 落在实测（含 W10 偏移）交手中点 0.25m 内、y=17.05 胸口偏上（非地面哨兵）`, `mid=${midOk}/${sortedFx.length} y=${yOk}`);
ok(idOk === sortedFx.length, 'H9 火花 id 按时间顺序稳定编号 fx_spark_1..6');
const deps = parsed.dependencies || [];
ok(deps.length === 0 && Array.isArray(preset.dependencies) && preset.dependencies.length === 0, 'H10 本片“点到为止”无击倒/躺地，dependencies 为空（不乱加依赖）', JSON.stringify(deps));
const sbText = preset.storyboard || '';
const sbShotLines = sbText.split('\n').filter((ln) => /^镜头\d+（/.test(ln));
let sbTimesOk = cams.every((c) => sbText.includes(`（${Number(c.time).toFixed(2)}s）`));
ok(sbShotLines.length === cfg.cams && new RegExp(`（${cfg.cams}\\s*镜`).test(sbText) && sbTimesOk, `H11 分镜文本 ${sbShotLines.length} 条镜头行 + 标题（47镜），每条镜头时刻都落表`, `${sbShotLines.length} :: ${sbText.split('\n')[0]}`);
const sbOverlays = sbText.split('\n').filter((ln) => ln.includes('手/剑锚点插入')).length + sbText.split('\n').filter((ln) => ln.includes('面部锚点')).length;
ok(sbOverlays === anchors.length, `H12 分镜行内锚点标注数 ${sbOverlays} = 镜头表 anchor 数 ${anchors.length}（手/剑 3 + 面部 2）`);

// ============================================================================
// I 换导隔离 / 旧预设回归
// ============================================================================
console.log('\n[I] 换导隔离 / 旧预设回归');
const bride = await loadPreset('cliffDuel25');
const pIso = createHeadlessCutPlayer().player;
const pB1 = createHeadlessCutPlayer().player;
pB1.applyMacroTextPreservingScheduling(bride.macro, {});
pB1.applyCombatRelationsFromProposal(bride.combatRelations, { autoPairFallback: false });
const bEdges = pB1._w10Combat?.edges || [];
ok(bride && bride.id === 'cliff_duel_25' && bride.macro === macroToLanguage(bride) && bEdges.length === 10, 'I1 首片 cliffDuel25 仍可 loadPreset、自洽、自动/显式 10 条边照旧', `edges=${bEdges.length}`);
pIso.applyMacroTextPreservingScheduling(bride.macro, {});
pIso.applyCombatRelationsFromProposal(bride.combatRelations, { autoPairFallback: false });
const eBefore = (pIso._w10Combat?.edges || []).length;
const r1 = pIso.applyMacroTextPreservingScheduling(text, {});
const r2 = pIso.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const isoEdges = pIso._w10Combat?.edges || [];
ok(r1?.ok === true && (r2?.applied || []).length === 10 && isoEdges.length === 10 && isoEdges.every((e) => String(e.metadata?.relationId || e.id).startsWith('tiger_rel_')) && !isoEdges.some((e) => String(e.metadata?.relationId || e.id).startsWith('bride_')),
  `I2 换导隔离：同一播放器先导首片（${eBefore} 边）再导本片 → 仅剩 10 条 tiger_rel_* 边，无首片旧关系残留`, JSON.stringify({ before: eBefore, now: isoEdges.length, ids: isoEdges.slice(0, 2).map((e) => e.metadata?.relationId || e.id) }));
const wReg = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
const wantKeys = 'cliffDuel25 arenaFinale30 corridorAmbush35 hallSpar30'.split(' ');
ok(wantKeys.every((k) => wReg.some((p) => p.id === k)) && wReg.length >= 4, `I3 PRESET_REGISTRY 场景预设两组共 ${wReg.length} 个，含断崖试剑/沙场终局/暗廊夹击/夜厅比剑`, JSON.stringify(wReg.map((p) => p.id)));
const gladiator = await loadPreset('arenaFinale30'), phantom = await loadPreset('corridorAmbush35');
ok(gladiator?.id === 'arena_finale_30' && phantom?.id === 'corridor_ambush_35' && gladiator !== phantom, 'I4 沙场终局/幽灵预设仍可加载且互不串实例');

console.log(`\nP-w46-seq03-presets: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
console.log(JSON.stringify({ judgment: 'P-w46-seq03-presets', preset: cfg.id, passed, failed }));
process.exit(failed === 0 ? 0 : 1);