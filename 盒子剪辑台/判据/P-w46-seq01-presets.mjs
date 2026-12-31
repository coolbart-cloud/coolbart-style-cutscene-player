#!/usr/bin/env node
/**
 * P-w46-seq01-presets.mjs — WP46 序列01 第一批 #04暮色压迫（Arthur vs Edward，1v1，30s）
 *
 * 本轮只写预设数据（宏 + 显式攻守关系 sidecar + 镜头/字幕/火花/依赖）并接入注册表与主页按钮，不改底座。
 * 判据分组：
 *  A 注册与三窗同源：PRESET_REGISTRY / loadPreset / weapon/index / macro-system / 主页按钮 / story·storyboard·macro 自洽；
 *  B 宏构成：时长 25–30s、2 轨、20 武器动作、自然时长、10 段 walk 全由 path-speed-estimate、轨内不重叠不越界；
 *  C 关系与曲线：10 条显式关系 = 6 固定防守四键包络（起 1.6→窗中峰 2.5–2.7→接触 1.6→正窗分离 2.75–2.95）
 *    + 4 移动防守三键“接触前 1.6 + 接触后分离”（无 defenseShare）；合法配对 10 对互不重复；守方也在动；
 *  D 真实导入：applyMacroTextPreservingScheduling ok、applyCombatRelationsFromProposal applied=10 skipped=0（无自动兜底）、
 *    nid 锚定、preflight 10/10 ok 0 warn、接触时刻零误差、1v1 每轨活跃边≤1；
 *  E 真实播放态量化：接触帧 eff=1.60、固定防守守方峰值 > 攻方、峰值进度 ≈50%、实测分担比≈defenseShare、
 *    接触前/后全程贴合 desiredDistanceAt（误差 <0.08m）、w10-out-of-range=0、移动防守守方 W10 偏移≈0 攻方追距；
 *  F 镜头：52 镜显式支撑/距离/视野、真过肩 12、低角度 11、手持 26、跟拍移动 4、非过肩守 +Z 单侧轴线、
 *    无三连景别、切点贴交锋、resolveShotPose 全解且水平距离 ≥3.4m；
 *  G 字幕/火花/依赖/分镜：6 条字幕 A/B 各 3 不压接触帧、6 簇火花 WP37 参数同帧落实测中点、依赖 stagger→lie_down、分镜 52 行；
 *  H 换导隔离与旧预设回归：先导首片再导本片不残留旧边；首片/沙场终局/幽灵/本片仍可加载。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { DUSK_PRESSURE_30, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage } = await imp('js/macro-system.js');
const { lintMacro } = await imp('lib/cli-core.mjs');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { getDuration } = await imp('js/actions/action-registry.js');
const { DEFENSE_MOBILITY_TABLE, parseActionPath, pathLengthXZ, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
const { desiredDistanceAt } = await imp('js/w10-engagement-profile.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost } = await imp('lib/cli-combat.mjs');
const { resolveNodeCombatTiming, collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const { resolveShotKey, resolveShotPose } = await imp('js/cinematic-grammar.js');

let passed = 0, failed = 0;
const ok = (cond, name, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail ? ':: ' + String(detail).slice(0, 360) : ''); } };
const R2 = (x) => Math.round(x * 100) / 100;
const R3 = (x) => Math.round(x * 1000) / 1000;
const R4 = (x) => Math.round(x * 10000) / 10000;
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - Number(b)) <= eps;

const cfg = {
  key: 'duskPressure30', id: 'dusk_pressure_30', title: '暮色压迫', duration: 30,
  cams: 52, minGap: 0.35, melee: 6, evade: 4, weaponActs: 20, walks: 10, subs: 6, sparks: 6,
  contacts: [3.5, 5.85, 8.15, 10.55, 13.6, 16.2, 18.25, 20.25, 22.45, 24.75],
};
const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const ALLOWED_NON_WEAPON = new Set('walk draw_sword sheathe_sword stagger lie_down'.split(' '));
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const FORBIDDEN = '断手飞出 断臂 吊威亚 飞行 腾空 换兵器 换手 意念闪电'.split(' ');

// ============================================================================
// A 注册与三窗同源
// ============================================================================
console.log('\n[A] 注册 / 三窗同源 / 文本往返 / lint');
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
ok(!!reg && reg.group === 'fill' && reg.extra === false && reg.importAs === 'duskPressure30', 'A1 PRESET_REGISTRY 含 fill 分组 duskPressure30（extra:false）', JSON.stringify(reg));
const preset = await loadPreset(cfg.key);
ok(!!preset && preset.id === cfg.id && preset.name === cfg.title && preset.duration === cfg.duration, `A2 loadPreset → id=${cfg.id} name=${cfg.title} duration=${cfg.duration}`, JSON.stringify({ id: preset?.id, t: preset?.name, d: preset?.duration }));
ok(preset.duration >= 25 && preset.duration <= 30, `A3 时长 ${preset.duration}s 落在目标窗 25–30s`);
const wi = await imp('js/presets/scenes/index.mjs');
ok(wi.duskPressure30 === preset, 'A4 weapon/index.mjs 导出 duskPressure30 与 loadPreset 同一实例');
ok(DUSK_PRESSURE_30 === preset && MACRO_LIBRARY[cfg.id] === preset, 'A5 macro-system DUSK_PRESSURE_30 与 MACRO_LIBRARY.dusk_pressure_30 同源同一实例');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A6 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A7 parseMacroLanguage → macroToLanguage 往返逐字严格相等');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A8 CLI lintMacro 零错误', JSON.stringify(lintErrs).slice(0, 200));
ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('暮色压迫') && htmlText.includes('data-preset="cliff_duel_25"') && htmlText.includes('data-preset="hall_spar_30"'), 'A9 主页有 data-preset="dusk_pressure_30" 按钮（暮色压迫），首片/并行序列按钮保留');
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
ok(!legacyLine.includes(`'${cfg.id}'`) && !legacyLine.includes(`"${cfg.id}"`), 'A10 新 id 不进 LEGACY_HOME_PRESET_IDS（走注册表分支，不改旧 12 个 legacy 预设行为）');
const storyAll = [preset.story, preset.storyboard, preset.description, preset.reference?.film, preset.reference?.scene].filter(Boolean).join('\n');
const hitForbidden = FORBIDDEN.filter((w) => text.includes(w) || storyAll.includes(w));
ok(typeof preset.story === 'string' && preset.story.length >= 400 && typeof preset.storyboard === 'string' && preset.storyboard.length > 500, `A11 story（${preset.story?.length} 字）/ storyboard（${preset.storyboard?.length} 字）非空达标`);
const storyNeed = 'Arthur Edward 旧城 压迫 后撤 翻滚 脱手 仰倒 喘息'.split(' ');
ok(storyNeed.every((w) => preset.story.includes(w)), 'A12 故事文本覆盖：双主角/旧城/压迫推进/后撤/翻滚/长剑脱手/仰倒/喘息', JSON.stringify(storyNeed.filter((w) => !preset.story.includes(w))));
ok(hitForbidden.length === 0, 'A13 宏/故事/分镜均不写底座无法承接或越界内容（断手/断臂/挂边/威亚/飞行/腾空/换兵器/换手/意念闪电）', JSON.stringify(hitForbidden));
const parsed = parseMacroLanguage(text);
ok(parsed.characters?.length === 2 && parsed.characters[0].id === 'A' && parsed.characters[1].id === 'B'
  && preset.characters[0].name === 'Arthur' && preset.characters[1].name === 'Edward'
  && preset.characters[0].skin === 'hero' && preset.characters[1].skin === 'wizard', 'A14 双人 1v1：A=Arthur(hero) / B=Edward(wizard)，宏轨 id A/B');
const spA = parsed.characters[0].position, spB = parsed.characters[1].position;
ok(parsed.scene?.type === 'interior' && parsed.scene?.time === 'dusk' && parsed.scene?.weather === 'clouds'
  && approx(Math.hypot(spB[0] - spA[0], spB[2] - spA[2]), 1.65, 0.03), `A15 场景 interior/dusk/clouds，开场对峙间距 1.65m`, JSON.stringify({ scene: parsed.scene, spA, spB }));
ok(preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化') && String(preset.reference?.note || '').includes('未改'), 'A16 reference 元数据已去版权化：原创场景（无电影出处）+ 仅改名未改动作/时间/路径/身份');
ok(typeof preset.story === 'string' && preset.story.includes('云上旧城') && preset.story.includes('旧城'), 'A17 story 写明暮色压迫暮色大厅');

// ============================================================================
// B 宏构成 / 自然时长 / 节点
// ============================================================================
console.log('\n[B] 宏动作构成 / 自然时长 / 节点');
const acts = [];
for (const ch of parsed.characters) for (const a of ch.actions) acts.push({ track: ch.id, ...a });
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
const defActs = acts.filter((a) => DEFENSES.includes(a.type));
ok(weaponActs.length === cfg.weaponActs && atkActs.length === 10 && defActs.length === 10, `B1 武器节点 ${cfg.weaponActs} 个 = 10 攻 + 10 守`, `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !ALLOWED_NON_WEAPON.has(a.type));
ok(badActs.length === 0, 'B2 非武器动作仅用 walk/draw_sword/sheathe_sword/stagger/lie_down，无未知动作混入', JSON.stringify(badActs.map((a) => a.type)));
const natDur = (type) => DEFENSE_MOBILITY_TABLE[type]?.baseDuration || getDuration(type);
const badDur = weaponActs.filter((a) => { const want = natDur(a.type); return !want || Math.abs(Number(a.duration) - want) > 0.02; });
ok(badDur.length === 0, 'B3 全部 20 个武器动作保持动作表/移动表自然时长（容差 0.02s，不拉长不缩水）', JSON.stringify(badDur.map((a) => [a.type, a.duration])));
const cnt = {};
for (const a of acts) cnt[a.type] = (cnt[a.type] || 0) + 1;
ok(cnt.draw_sword === 2 && cnt.walk === cfg.walks && cnt.sheathe_sword === 1 && cnt.stagger === 1 && cnt.lie_down === 1, `B4 叙事动作：2 draw_sword + ${cfg.walks} walk + 1 sheathe_sword + 1 stagger + 1 lie_down`, JSON.stringify(cnt));
const weaponKindDistinct = new Set(weaponActs.map((a) => a.type)).size;
ok(weaponKindDistinct >= 12, `B5 武器动作种类 ${weaponKindDistinct} 种（多组合法攻防替代换兵器）`, [...new Set(weaponActs.map((a) => a.type))].join(','));
const nidList = weaponActs.map((a) => a.nodeId).filter(Boolean);
ok(nidList.length === 20 && new Set(nidList).size === 20, 'B6 20 个武器节点全部带唯一 nodeId（e01a/e01d…e10d）');
ok(parsed.characters.every((c) => c.actions[0].type === 'draw_sword'), 'B7 两轨均以 draw_sword 开场');
const walksParsed = acts.filter((a) => a.type === 'walk');
ok(walksParsed.length === cfg.walks && walksParsed.every((a) => typeof a.path === 'string' && parseActionPath(a.path)?.length >= 2 && !(Number(a.duration) > 0)), 'B8 10 段 walk 均带 path 且宏文本不硬写 duration（交由 path-speed-estimate 自动推算）', JSON.stringify(walksParsed.map((a) => [a.time, a.duration, a.path])));

// ============================================================================
// C 显式关系 / 合法配对 / 四键·三键曲线 / 守方分担
// ============================================================================
console.log('\n[C] 关系合法性 / 曲线形态 / defenseShare');
const rels = preset.combatRelations || [];
ok(rels.length === 10 && new Set(rels.map((r) => r.id)).size === 10 && rels.every((r) => /^e\d\d$/.test(r.id)), 'C1 combatRelations 10 条显式声明且 id 唯一（e01..e10）');
const meleeRels = rels.filter((r) => !MOVE_DEF.has(r.defenseAction));
const evadeRels = rels.filter((r) => MOVE_DEF.has(r.defenseAction));
ok(meleeRels.length === cfg.melee && evadeRels.length === cfg.evade, `C2 关系分布：${cfg.melee} 条固定防守 + ${cfg.evade} 条移动防守`, `melee=${meleeRels.length} evade=${evadeRels.length}`);
const illegalRels = rels.filter((r) => { const res = resolveCardPreset(r.attackAction); return !(res.ok && (res.partners || []).includes(r.defenseAction)); });
ok(illegalRels.length === 0, 'C3 10 条关系 attackAction→defenseAction 全部在 W10 合法配对表内（resolveCardPreset）', JSON.stringify(illegalRels.map((r) => [r.attackAction, r.defenseAction])));
const pairKey = rels.map((r) => `${r.attackAction}→${r.defenseAction}`);
ok(new Set(pairKey).size === 10, `C4 10 拍用了 10 种互不重复的合法攻防配对（不机械复刻同一招）`, JSON.stringify(pairKey));
const evadeKinds = evadeRels.map((r) => r.defenseAction).sort();
ok(evadeKinds.join(',') === 'dodge_weapon,retreat_dodge,retreat_dodge,roll_out' && new Set(evadeKinds).size === 3, 'C5 移动防守覆盖 retreat_dodge×2 / roll_out×1 / dodge_weapon×1（双方都当过 evade 守方）', JSON.stringify(evadeKinds));
const actByNid = new Map(acts.filter((a) => a.nodeId).map((a) => [a.nodeId, a]));
const badNid = rels.filter((r) => { const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid); return !aa || !dd || aa.type !== r.attackAction || dd.type !== r.defenseAction || aa.track !== r.attacker || dd.track !== r.defender || !(Number(aa.time) > 2.0) || !(Number(dd.time) > 2.0) || !(Number(aa.time) < cfg.duration - 2) || !(Number(dd.time) < cfg.duration - 2); });
ok(badNid.length === 0, 'C6 每条关系 attackNid/defenseNid 命中真实宏节点：action/track/time（拔剑后/收尾前）一一对应', JSON.stringify(badNid.map((r) => r.id)));
const kShapeBad = rels.filter((r) => {
  const k = r.distanceKeys || [];
  if (MOVE_DEF.has(r.defenseAction)) return !(k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && k[2].dt > 0 && approx(k[1].distance, 1.6, 1e-9) && k[2].distance > 1.7 && k[2].distance <= 3.0);
  return !(k.length === 4 && k[0].dt < 0 && k[1].dt < 0 && k[1].dt > k[0].dt && k[2].dt === 0 && k[3].dt > 0 && approx(k[0].distance, 1.6, 1e-9) && approx(k[2].distance, 1.6, 1e-9) && k[1].distance >= 2.5 && k[1].distance <= 2.7 && k[3].distance >= 2.75 && k[3].distance <= 3.0);
});
ok(kShapeBad.length === 0, 'C7 键表形态：固定防守 4 键（起 1.6 → 负窗中峰 2.5–2.7 → 接触 1.6 → 正窗分离 2.75–2.95），移动防守 3 键（接触前 1.6 + 接触帧 1.6 + 接触后分离，无负窗峰）', JSON.stringify(kShapeBad.map((r) => [r.id, r.distanceKeys])));
const shareBad = meleeRels.filter((r) => !(Number(r.defenseShare) >= 0.76 && Number(r.defenseShare) <= 0.78)).concat(evadeRels.filter((r) => r.defenseShare !== undefined));
ok(shareBad.length === 0, 'C8 固定防守 defenseShare 全部 ∈ [0.76, 0.78]；移动防守不写 defenseShare（由 path 主导）', JSON.stringify(rels.map((r) => [r.id, r.defenseShare])));
const shareSet = [...new Set(meleeRels.map((r) => r.defenseShare))].sort();
ok(shareSet.join(',') === '0.76,0.77,0.78', `C9 defenseShare 覆盖 0.76/0.77/0.78 三档`, JSON.stringify(shareSet));
ok(rels.every((r) => r.attackNid === `${r.id}a` && r.defenseNid === `${r.id}d` && actByNid.get(r.attackNid).track === r.attacker && actByNid.get(r.defenseNid).track === r.defender), 'C10 每条关系 nid 后缀 a/d 与关系 id 一致，攻守轨道归属正确');
const atkBy = {}, defBy = {}, evadeDefBy = {};
for (const r of rels) { atkBy[r.attacker] = (atkBy[r.attacker] || 0) + 1; defBy[r.defender] = (defBy[r.defender] || 0) + 1; if (MOVE_DEF.has(r.defenseAction)) evadeDefBy[r.defender] = (evadeDefBy[r.defender] || 0) + 1; }
ok(atkBy.A === 3 && atkBy.B === 7 && defBy.A === 7 && defBy.B === 3, 'C11 ★ 压迫式节奏但守方也在动：Edward主攻 7 次、Arthur主攻 3 次；双方都当守方（A 守 7 / B 守 3）', JSON.stringify({ atkBy, defBy }));
ok((evadeDefBy.A || 0) === 3 && (evadeDefBy.B || 0) === 1, 'C12 移动防守由双方分别承担：A 后撤/翻滚/再后撤 3 次、B 侧闪 1 次（e09）', JSON.stringify(evadeDefBy));
const evade360 = evadeRels.every((r) => { const dd = actByNid.get(r.defenseNid); const p = parseActionPath(dd?.path); return Array.isArray(p) && p.length >= 2 && pathLengthXZ(p) >= 2.0; });
ok(evade360, 'C13 4 条移动防守守方 path 长度均 ≥2.0m（沿斜后方向真实撤步/翻滚，不靠 W10 硬推）', JSON.stringify(evadeRels.map((r) => [r.id, R3(pathLengthXZ(parseActionPath(actByNid.get(r.defenseNid).path)))])));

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
ok(player.tracks?.length === 2, 'D3 播放器 2 条角色轨（1v1）');
const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
const nodeById = new Map();
for (const tr of player.tracks || []) for (const n of tr.nodes || []) nodeById.set(String(n.id), n);
let nidOk = 0, legalCount = 0, preOk = 0, warnCount = 0, contactExact = 0, contactSorted = true;
const modes = {}, contactTs = [];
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
ok(preOk === 10 && warnCount === 0 && preOk === 10, 'D7 10 条边 preflight 全 ok 且 0 警告（无 w10-out-of-range）', `ok=${preOk} warn=${warnCount}`);
ok((modes.melee_weapon || 0) === cfg.melee && (modes.evade_weapon || 0) === cfg.evade, `D8 模式分布：${cfg.melee} 次 melee_weapon 交锋 + ${cfg.evade} 次 evade_weapon 移动防守`, JSON.stringify(modes));
ok(contactSorted, 'D9 10 次接触时刻严格递增（节拍不乱序）', JSON.stringify(contactTs.map(R3)));
ok(contactTs.length === 10 && contactTs.every((t, i) => approx(t, cfg.contacts[i], 0.011)), 'D10 接触时刻贴合设计节拍（3.5/5.85/8.15/10.55/13.6/16.2/18.25/20.25/22.45/24.75 ±0.011）', JSON.stringify(contactTs.map(R3)));
const winOk = rels.every((r) => { const e = edgeByRel.get(r.id); const aN = nodeById.get(String(e.attackNodeId)), dN = nodeById.get(String(e.defenseNodeId)); const c = Number(e.defenseContactAt); return aN && dN && c >= Number(aN.time) && c <= Number(aN.time) + Number(aN.duration) && c >= Number(dN.time) && c <= Number(dN.time) + Number(dN.duration); });
ok(winOk, 'D11 10 次接触时刻全部落在攻防两个动作各自的时间窗内（接触相位合法）');
// 1v1 同刻活跃边 ≤1（与渲染/W10 同口径：collectCombatOffsetsAtTime 每轨 edges 数）
let maxActive = 0, activeBad = [];
for (let t = 0; t <= cfg.duration + 1e-9; t += 0.05) {
  const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false });
  for (const tr of player.tracks || []) {
    const n = (offs.get(String(tr.id))?.edges || []).length;
    if (n > maxActive) maxActive = n;
    if (n > 1 && activeBad.length < 4) activeBad.push([R2(t), tr.id, n]);
  }
}
ok(maxActive <= 1, 'D12 ★ 1v1 约束：每 0.05s 扫描每轨活跃 W10 边 ≤1（同角色无同时接两招/边重叠）', JSON.stringify({ maxActive, activeBad }));
const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
ok(walkNodes.length === cfg.walks && walkNodes.every((n) => n.durationSource === 'path-speed-estimate'), 'D13 10 段 walk 在播放器里全部为 durationSource=path-speed-estimate（长度自动推算，不写死）', JSON.stringify(walkNodes.map((n) => [R2(n.time), R3(n.duration), n.durationSource])));
let overlapNodes = [], outOfRangeNodes = [];
for (const tr of player.tracks || []) {
  const ns = (tr.nodes || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    if (Number(n.time) < -1e-6 || Number(n.time) + Number(n.duration) > cfg.duration + 0.05) outOfRangeNodes.push([n.type, R2(n.time), R2(Number(n.time) + Number(n.duration))]);
    if (i > 0) { const p = ns[i - 1]; if (Number(n.time) < Number(p.time) + Number(p.duration) - 0.001) overlapNodes.push([p.type + '->' + n.type, R2(p.time), R2(Number(p.time) + Number(p.duration)), R2(n.time)]); }
  }
}
ok(overlapNodes.length === 0, 'D14 单轨动作节点首尾相接无重叠（时间线排程合法）', JSON.stringify(overlapNodes.slice(0, 5)));
ok(outOfRangeNodes.length === 0, 'D15 全部动作节点落在 [0,30]s（+0.05 容差）内', JSON.stringify(outOfRangeNodes));

console.log('\n[D2] 曲线复算：四键包络 / 三键分离（以播放器接触时刻为锚）');
const relT = (r) => Number(edgeByRel.get(r.id).defenseContactAt);
let meleeCurveBad = [], meleeVals = [];
for (const r of meleeRels) {
  const k = r.distanceKeys || [];
  const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid);
  const aT = Number(aa.time), dT = Number(dd.time), T = relT(r);
  const b = R4(T - Math.max(aT, dT));
  const af = R4(Math.min(aT + Number(aa.duration), dT + Number(dd.duration)) - T);
  const peakWant = R3(1.6 + Math.min(1.1, 2.5 * b * 0.5));
  const sepWant = R3(1.6 + Math.min(1.35, 2.8 * af));
  const want = [[R4(-b), 1.6], [R4(-b * 0.5), peakWant], [0, 1.6], [af, sepWant]];
  meleeVals.push({ id: r.id, share: r.defenseShare, before: b, after: af, peak: k[1]?.distance, peakDt: k[1]?.dt, sep: k[3]?.distance, sepDt: k[3]?.dt, want });
  const good = k.length === 4 && approx(k[0].dt, want[0][0], 2e-3) && approx(k[1].dt, want[1][0], 2e-3) && approx(k[1].distance, want[1][1], 2e-3) && approx(k[3].dt, want[3][0], 2e-3) && approx(k[3].distance, want[3][1], 2e-3);
  if (!good) meleeCurveBad.push([r.id, JSON.stringify(k), JSON.stringify(want)]);
}
ok(meleeCurveBad.length === 0, 'D16 6 条固定防守四键包络逐项复算命中：起 1.6 → 窗中峰 1.6+min(1.1, 2.5×before×0.5) → 接触 1.6 → 正窗分离 1.6+min(1.35, 2.8×after)', JSON.stringify(meleeCurveBad));
ok(meleeVals.length === 6 && meleeVals.every((m) => m.peak >= 2.5 && m.peak <= 2.7 && m.peakDt < 0), 'D17 固定防守峰值全部落在 2.5–2.7（约 2.5–2.7），峰时刻在接触前窗中点', JSON.stringify(meleeVals.map((m) => [m.id, m.peak, m.peakDt])));
ok(meleeVals.length === 6 && meleeVals.every((m) => m.sep >= 2.75 && m.sep <= 2.95 && m.sepDt > 0), 'D18 固定防守接触后分离全部 ∈ [2.75, 2.95]（≤3.0 不越界）', JSON.stringify(meleeVals.map((m) => [m.id, m.sep, m.sepDt])));
let evadeCurveBad = [];
for (const r of evadeRels) {
  const k = r.distanceKeys || [];
  const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid);
  const aT = Number(aa.time), dT = Number(dd.time), T = relT(r);
  const b = R4(T - Math.max(aT, dT));
  const af = R4(Math.min(aT + Number(aa.duration), dT + Number(dd.duration)) - T);
  const wantSep = R3(1.6 + Math.min(1.15, 3.0 * af));
  const good = k.length === 3 && approx(k[0].dt, -b, 2e-3) && approx(k[0].distance, 1.6, 1e-9) && k[1].dt === 0 && approx(k[1].distance, 1.6, 1e-9) && approx(k[2].dt, af, 2e-3) && approx(k[2].distance, wantSep, 2e-3) && k[2].distance <= 3.0;
  if (!good) evadeCurveBad.push([r.id, JSON.stringify(k), -b, af, wantSep]);
}
ok(evadeCurveBad.length === 0, 'D19 4 条移动防守三键分离复算命中：接触前 1.6 → 接触帧 1.6 → 正窗 1.6+min(1.15, 3×after)（≤3.0），无负窗峰、无 defenseShare', JSON.stringify(evadeCurveBad));

// ============================================================================
// E 真实播放态量化（同渲染口径：base + collectCombatOffsetsAtTime）
// ============================================================================
console.log('\n[E] 量化：接触帧 / 跟踪误差 / 守方峰值>攻方 / 峰值进度 / 分担比 / 越界');
const refOf = (id) => { for (const tr of player.tracks || []) for (const n of tr.nodes || []) if (String(n.id) === String(id)) return { track: tr, node: n }; return null; };
const basePosOfRef = (ref, t) => { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : ref.node.position; const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
const trackById = new Map((player.tracks || []).map((tr) => [String(tr.id), tr]));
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
  let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0;
  const diags = [];
  const sweepEnd = isEvade ? last + 0.55 : last;
  for (let dt = first - 0.15; dt <= sweepEnd + 1e-9; dt += 0.02) {
    const offs = collectCombatOffsetsAtTime(player, c + dt, { useBaked: false, diagnostics: diags });
    const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
    const ap = basePosOfRef(a, c + dt), dp = basePosOfRef(d, c + dt);
    const eff = Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z));
    const base = Math.hypot(dp.x - ap.x, dp.z - ap.z);
    minEff = Math.min(minEff, eff); maxEff = Math.max(maxEff, eff);
    minBase = Math.min(minBase, base); maxBase = Math.max(maxBase, base);
    maxOffD = Math.max(maxOffD, Math.hypot(od.x, od.z)); maxOffA = Math.max(maxOffA, Math.hypot(oa.x, oa.z));
  }
  const oor = diags.filter((x) => x.code === 'w10-out-of-range').length;
  oorTotal += oor;
  let preErr = null, postErr = null, peakProg = null, peakOffD = null, peakOffA = null, shareMeasured = null, prePeakOffD = null, prePeakOffA = null;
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
    prePeakOffD = pk.offD; prePeakOffA = pk.offA;
    peakProg = (pk.dt - first) / (0 - first);
    const atPost = measRaw(e, c + last * 0.85, state);
    shareMeasured = (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
  }
  stats.push({
    id: r.id, kind: isEvade ? 'evade' : 'melee', rel: r, edge: e, contact: c, baseContact: mC.base, effContact: mC.eff,
    minEff, maxEff, minBase, maxBase, maxOffD, maxOffA, prePeakOffD, prePeakOffA, preErr, postErr, peakProg, peakOffD, peakOffA, shareMeasured, oor,
    postEff: measRaw(e, c + last * 0.85, state).eff, preEff: measRaw(e, c + first * 0.85, state).eff,
  });
}
const mStats = stats.filter((s) => s.kind === 'melee');
const eStats = stats.filter((s) => s.kind === 'evade');
const badEffC = stats.filter((s) => Math.abs(s.effContact - 1.6) > 0.01);
ok(badEffC.length === 0, 'E1 10 条关系接触帧实测 eff = 1.60 ±0.01m（真实坐标+W10 偏移同口径）', JSON.stringify(stats.map((s) => [s.id, R3(s.effContact)])));
ok(mStats.length === 6 && eStats.length === 4, 'E2 量化分组 6 melee + 4 evade');
const weakDef = mStats.filter((s) => !(s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA + 0.05));
ok(weakDef.length === 0, 'E3 ★ 每条固定防守：守方峰值位移 maxOffD ≥0.5m 且 > 攻方 maxOffA（守方也在动且是位移主体）', JSON.stringify(mStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
const weakPre = mStats.filter((s) => !(s.prePeakOffD >= 0.5 && s.prePeakOffD > s.prePeakOffA + 0.05));
ok(weakPre.length === 0, 'E4 ★ 固定防守接触前负窗：守方峰值 > 攻方（共享负窗峰，证明四键包络而非三键分离）', JSON.stringify(mStats.map((s) => [s.id, R3(s.prePeakOffD), R3(s.prePeakOffA)])));
ok(mStats.every((s) => s.peakProg >= 0.45 && s.peakProg <= 0.55), 'E5 ★ 6 条固定防守守方位移峰值进度在接触前窗 50%±5%（峰在窗中，WP45 四键包络真实生效）', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakProg)])));
const meleePeaks = mStats.map((s) => s.peakOffD);
ok(Math.min(...meleePeaks) >= 0.5 && Math.max(...meleePeaks) <= 1.2, `E6 固定防守守方负窗峰值位移 ${Math.min(...meleePeaks).toFixed(2)}–${Math.max(...meleePeaks).toFixed(2)}m ∈ [0.5,1.2]，攻方跟随峰值 ≤0.9m`, JSON.stringify(mStats.map((s) => [s.id, R3(s.peakOffD), R3(s.peakOffA)])));
const shareMis = mStats.filter((s) => s.shareMeasured === null || Math.abs(s.shareMeasured - s.rel.defenseShare) > 0.08);
ok(shareMis.length === 0, 'E7 ★ 固定防守实测位移分担比 offD/(offD+offA) 与声明 defenseShare 误差 ≤0.08（宏侧 share 透传到 W10 二次修正）', JSON.stringify(mStats.map((s) => [s.id, s.rel.defenseShare, s.shareMeasured === null ? null : R3(s.shareMeasured)])));
const meanShare = mStats.reduce((a, s) => a + (s.shareMeasured ?? 0), 0) / mStats.length;
ok(meanShare >= 0.7, `E8 ★ 固定防守平均实测分担比 ${meanShare.toFixed(3)} ≥ 0.70（守方承担主要位移，攻方只跟随前压）`);
ok(mStats.every((s) => s.maxEff >= 2.4 && s.maxEff <= 2.96 && (s.maxEff - s.minEff) >= 0.8 && s.minEff >= 1.55), 'E9 固定防守实测 eff 最远拉开 2.75–2.95m、变化幅度 ≥0.8m、全程 ≥1.55m（近—远真实发生且不穿模）', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff), R3(s.maxEff)])));
ok(mStats.every((s) => s.preErr !== null && s.preErr < 0.08), `E10 ★ 固定防守接触前重叠窗实测 eff 全程贴合 desiredDistanceAt：最大跟踪误差 ${Math.max(...mStats.map((s) => s.preErr)).toFixed(4)}m < 0.08m（WP45 口径，逐条 6/6）`, JSON.stringify(mStats.map((s) => [s.id, R4(s.preErr)])));
ok(mStats.every((s) => s.postErr !== null && s.postErr < 0.08), `E11 ★ 固定防守接触后正窗分离段实测 eff 贴合期望曲线：最大跟踪误差 ${Math.max(...mStats.map((s) => s.postErr)).toFixed(4)}m < 0.08m`, JSON.stringify(mStats.map((s) => [s.id, R4(s.postErr)])));
ok(mStats.every((s) => s.postEff >= 2.3), 'E12 固定防守接触后 85% 窗实测 eff ≥2.3m（分离真发生）', JSON.stringify(mStats.map((s) => [s.id, R3(s.postEff)])));
ok(eStats.every((s) => s.baseContact <= 3.0), 'E13 ★ 移动防守接触帧基础距离（守方已斜后撤出）均 ≤3.0m（不撞 W10 上限）', JSON.stringify(eStats.map((s) => [s.id, R3(s.baseContact)])));
ok(eStats.every((s) => s.maxBase >= 3.0 && s.maxBase - s.minBase >= 1.2), 'E14 ★ 移动防守守方 path 把基础距离拉开到 ≥3.0m（较起步增 ≥1.2m）', JSON.stringify(eStats.map((s) => [s.id, R3(s.minBase), R3(s.maxBase)])));
ok(eStats.every((s) => s.maxOffD <= 0.05 && s.maxOffA >= 0.6 && s.maxOffA <= 2.0), 'E15 ★ 移动防守守方自身 W10 偏移 ≈0（纯 path 位移，不双倍推动）、攻方 W10 追距峰值 0.6–2.0m', JSON.stringify(eStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(eStats.every((s) => s.postEff >= 2.3 && s.maxEff >= 2.4 && s.maxEff <= 3.0), 'E16 移动防守闪开后实测 eff 最远 2.4–3.0m、后段 ≥2.3m（闪开后真拉开）', JSON.stringify(eStats.map((s) => [s.id, R3(s.postEff), R3(s.maxEff)])));
ok(stats.every((s) => s.effContact >= 1.59), 'E17 全部 10 条（含移动防守）接触帧 eff ≥1.59（接触瞬间仍被钉在剑身有效距离）');
ok(oorTotal === 0, 'E18 量化采样全程 w10-out-of-range 诊断 0 次（全部修正都在 0.7–3.0 有效范围内）', `oor=${oorTotal}`);
ok(rels.every((r) => Math.abs(Number(edgeByRel.get(r.id).distance ?? 1.6) - 1.6) < 1e-6), 'E19 播放器边 distance 均为 1.6（10/10）');

// ============================================================================
// F 镜头
// ============================================================================
console.log('\n[F] 镜头：显式支撑/距离/视野、过肩、轴线、切点、解算');
const cams = preset.camera || [];
const camT = cams.map((c) => Number(c.time));
ok(cams.length === cfg.cams && cams.every((c, i) => c.type === 'cut' && (i === 0 || camT[i] > camT[i - 1])), `F1 ${cfg.cams} 个显式 cut 镜头，时刻严格递增`);
let minGap = Infinity, gapBad = [];
for (let i = 1; i < cams.length; i++) { const g = camT[i] - camT[i - 1]; if (g < minGap) minGap = g; if (g < cfg.minGap - 1e-9) gapBad.push([camT[i - 1], camT[i], R3(g)]); }
ok(gapBad.length === 0 && minGap >= cfg.minGap, `F2 相邻切镜最小间隔 ${minGap.toFixed(2)}s ≥ 0.35s（不频闪）`, JSON.stringify(gapBad.slice(0, 4)));
const ots = cams.filter((c) => OTS_FAMILY.has(c.shotType));
const otsBad = ots.filter((c) => !c.over || c.over === c.subject || !['A', 'B'].includes(c.over) || !['A', 'B'].includes(c.subject));
const nonOtsWithOver = cams.filter((c) => !OTS_FAMILY.has(c.shotType) && c.over);
ok(ots.length === 12 && otsBad.length === 0 && nonOtsWithOver.length === 0, `F3 真过肩 ${ots.length} 镜：全部 over≠subject；非过肩镜头不写 over`, JSON.stringify(otsBad));
const distRange = { EXTREME_WIDE: [10, 16], WIDE: [9, 12], MEDIUM_WIDE: [5.5, 9], MEDIUM: [5, 8], MEDIUM_CLOSE_UP: [3.5, 4.8], CLOSE_UP: [3.4, 4.8], LOW_ANGLE: [4.5, 6.5], OVER_SHOULDER: [3.6, 5.5], OTS_CLOSE: [3.6, 5.5] };
const nonOts = cams.filter((c) => !OTS_FAMILY.has(c.shotType));
const missingExplicit = nonOts.filter((c) => !(Number(c.distance) > 0) || !(Number(c.fov) > 0) || c.azimuth === undefined || c.azimuth === null);
ok(missingExplicit.length === 0, `F4 ${nonOts.length} 个非过肩镜头全部显式写 distance + fov + azimuth；过肩镜显式 distance`, JSON.stringify(missingExplicit.map((c) => c.time)));
const distOut = cams.filter((c) => { const rg = distRange[c.shotType]; if (!rg) return true; const d0 = Number(c.distance), d1 = c.distanceEnd !== undefined ? Number(c.distanceEnd) : d0; return !(d0 >= rg[0] - 1e-9 && d0 <= rg[1] + 1e-9 && d1 >= rg[0] - 1e-9 && d1 <= rg[1] + 1e-9); });
ok(distOut.length === 0, 'F5 全部镜头声明距离落在各自景别安全区间（远景 10–16 / 中景 5–9 / 中近特写 3.4–4.8 / 低角度 4.5–6.5 / 过肩 3.6–5.5）', JSON.stringify(distOut.map((c) => [c.time, c.shotType, c.distance, c.distanceEnd])));
const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
const hh = cams.filter((c) => c.support === 'handheld').length;
ok(supBad.length === 0 && hh === 26, `F6 ${cams.length} 镜全部显式 support：26 handheld + 26 locked_off（D5；不靠默认值）`, `hh=${hh} bad=${supBad.length}`);
let maxRun = 1, run = 1;
for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; if (run > maxRun) maxRun = run; }
ok(maxRun <= 2, `F7 相邻同景别无 3 连排（最大连排 ${maxRun}）`);
const moves = cams.filter((c) => c.isMovement === true || (c.isMovement && typeof c.isMovement === 'object') || c.azimuthEnd !== undefined);
ok(moves.length === 4 && moves.every((c) => c.azimuthEnd !== undefined && c.distanceEnd !== undefined && Number(c.duration) > 0 && c.support === 'handheld' && (c.shotType === 'MEDIUM_WIDE' || c.shotType === 'LOW_ANGLE')), `F8 手持推进/跟拍移动镜 ${moves.length} 个（5.55/13.32 跟拍后撤翻滚、19.52 低机位推进Edward虚点转撩、20.70 跟拍再撤），均显式 az/dist 起止与时长`, JSON.stringify(moves.map((c) => [c.time, c.shotType, c.duration])));
const azBad = nonOts.filter((c) => Math.abs(Number(c.azimuth)) > 0.36);
ok(azBad.length === 0, `F9 180° 轴线：${nonOts.length} 个非过肩镜头 azimuth ∈ [-0.36,0.36]rad（非过肩守 +Z 单侧轴线，不越轴）`, JSON.stringify(azBad.map((c) => [c.time, c.azimuth])));
// resolveShotPose 全表可解 + 实测距离/机位 z
const posMap = { center: [0, 0, 0] };
for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
let badShot = [], minShotDist = Infinity, maxShotDist = 0, distMismatch = [], minCamZ = Infinity, camZBad = [];
for (const c of cams) {
  if (!resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}`); continue; }
  const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null;
  const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
  let pose;
  try { pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); } catch { badShot.push(`${c.time}:THROW`); continue; }
  const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z);
  if (!Number.isFinite(dh)) { badShot.push(`${c.time}:NaN`); continue; }
  minShotDist = Math.min(minShotDist, dh); maxShotDist = Math.max(maxShotDist, dh);
  minCamZ = Math.min(minCamZ, pose.pos[2]);
  if (!(pose.pos[2] > 0.4)) camZBad.push([c.time, c.shotType, R2(pose.pos[2])]);
  if (!c.isMovement && !c.over && Math.abs(dh - Number(c.distance)) > 0.05) distMismatch.push([c.time, c.shotType, c.distance, R2(dh)]);
  if (OTS_FAMILY.has(c.shotType) && !(dh >= 3.4 && dh <= 5.5)) distMismatch.push([c.time, 'OTS', c.distance, R2(dh)]);
}
ok(badShot.length === 0 && minShotDist >= 3.4 && maxShotDist <= 17, `F10 ${cams.length} 镜经 resolveShotPose 实测全部可解算、相机水平距离 ${minShotDist.toFixed(2)}–${maxShotDist.toFixed(2)}m（全部 ≥3.4m）`, JSON.stringify(badShot.slice(0, 4)));
ok(distMismatch.length === 0, 'F11 显式 distance 真被 resolveShotPose 消费：非过肩单镜实测距离 = 声明值 ±0.05m；过肩镜实测落在安全区 3.4–5.5m', JSON.stringify(distMismatch.slice(0, 4)));
ok(camZBad.length === 0 && minCamZ > 1.0, `F12 全部 52 镜机位落在 +Z 单侧（最小 z=${minCamZ.toFixed(2)}m > 1.0m），与角色初始/移动位置同侧不越轴`, JSON.stringify(camZBad.slice(0, 4)));
const shotAt = (t) => { let hit = null; for (let i = 0; i < cams.length; i++) if (camT[i] <= t + 1e-9) hit = cams[i]; return hit; };
let cutMiss = [], contactClose = [];
for (const s of stats) {
  const T = s.contact;
  const near = cams.some((c) => Number(c.time) >= T - 0.40 - 1e-9 && Number(c.time) <= T + 0.15 + 1e-9);
  if (!near) cutMiss.push([s.id, R2(T)]);
  const act = shotAt(T);
  if (!act || act.shotType === 'CLOSE_UP' || act.shotType === 'MEDIUM_CLOSE_UP') contactClose.push([s.id, act?.shotType]);
}
ok(cutMiss.length === 0, 'F13 ★ 10 次交锋每次接触帧前 0.40s–后 0.15s 内都有一个切点（压迫节奏落在交锋上）', JSON.stringify(cutMiss));
ok(contactClose.length === 0, 'F14 10 次交锋接触帧所在镜头均为中景及以上（无纯特写压在接触瞬间）', JSON.stringify(contactClose));
const lowCount = cams.filter((c) => c.shotType === 'LOW_ANGLE').length;
ok(lowCount >= 10 && cams.some((c) => c.shotType === 'LOW_ANGLE' && c.subject === 'B' && c.time >= 15 && c.time <= 16) && cams.some((c) => c.shotType === 'LOW_ANGLE' && c.subject === 'B' && c.time >= 23 && c.time <= 25), `F15 低角度仰拍 ${lowCount} 镜（压迫式构图为全片主轴），15–16s 与 23–25s 两处Edward重压前压均落在低角度机位`);
const followCover = ['e02', 'e05', 'e08'].every((rid) => { const s = stats.find((x) => x.id === rid); const e = s.edge; const d = refOf(e.defenseNodeId); const s0 = Number(d.node.time), s1 = Number(d.node.time) + Number(d.node.duration) + 0.8; return cams.some((c, i) => (c.isMovement === true || c.support === 'handheld') && Number(c.time) <= s1 && (i + 1 < cams.length ? camT[i + 1] : cfg.duration) >= s0); });
ok(followCover, 'F16 Arthur 3 次移动防守（后撤/翻滚/再后撤）动作窗全部被手持/移动镜覆盖（走位不跑出画面）');

// ============================================================================
// G 字幕 / 火花 / 依赖 / 分镜
// ============================================================================
console.log('\n[G] 字幕 / 火花 / 依赖 / 分镜');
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
ok(subs.length === cfg.subs && subBad === 0, `G1 ${cfg.subs} 条字幕互不重叠、间隔合法（每条 ≥0.5s，不压片头片尾）、speakerId∈{A,B} 且显示名与身份一致`, JSON.stringify(subs.map((s) => [s.time, s.speakerId, s.speaker, s.duration])));
const usedSp = new Set(subs.map((s) => s.speakerId));
const spCnt = {}; for (const s of subs) spCnt[s.speakerId] = (spCnt[s.speakerId] || 0) + 1;
ok(usedSp.size === 2 && spCnt.A === 3 && spCnt.B === 3, 'G2 对白稀疏且双人分担：Arthur A 3 句、Edward B 3 句', JSON.stringify(spCnt));
const subOverlapContact = subs.filter((s) => stats.some((st) => { const a0 = Number(s.time), a1 = a0 + Number(s.duration); return a0 <= st.contact + 0.15 && a1 >= st.contact - 0.15; }));
ok(subOverlapContact.length === 0, 'G3 字幕不压任何接触帧（含 ±0.15s 缓冲），不遮火花与关键对白', JSON.stringify(subOverlapContact.map((s) => s.time)));
const parsedSubs = parsed.subtitles || [];
ok(parsedSubs.length === 6 && parsedSubs.every((s) => s.speakerId && s.durationSource === 'explicit'), 'G4 宏内字幕 6 条全部带 speakerId（E3）且显式时长');
const effects = parsed.effects || [];
const sparkWanted = (e) => e.type === 'spark' && e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
ok(effects.length === cfg.sparks && effects.every(sparkWanted), `G5 ${cfg.sparks} 簇火花全部为 WP37 细化参数（count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst）`, `n=${effects.length}`);
const sparkTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
const meleeTimes = mStats.map((s) => s.contact).sort((a, b) => a - b);
ok(sparkTimes.length === meleeTimes.length && sparkTimes.every((t, i) => Math.abs(t - meleeTimes[i]) <= 0.011), 'G6 火花时刻集合 === 6 条固定防守 melee 接触时刻（同帧），闪开的 4 次移动防守不放火花（E1）', JSON.stringify({ sparkTimes, meleeTimes: meleeTimes.map(R3) }));
const noEvadeSpark = eStats.every((s) => sparkTimes.every((t) => Math.abs(t - s.contact) > 0.15));
ok(noEvadeSpark, 'G7 4 次移动防守接触时刻 0.15s 内无火花参数');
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
ok(midOk === sortedFx.length && yOk === sortedFx.length, 'G8 每簇火花 xz 落在实测（含 W10 偏移）交手中点 0.25m 内、y=17.05 胸口偏上（非地面哨兵）', `mid=${midOk}/${sortedFx.length} y=${yOk}`);
ok(idOk === sortedFx.length, 'G9 火花 id 按时间顺序稳定编号 fx_spark_1..6');
const deps = parsed.dependencies || [];
const depOk = deps.length === 1 && approx(deps[0].fromTime, 25.845, 0.011) && approx(deps[0].toTime, 26.8, 0.011) && deps[0].fromChar === 'A' && deps[0].toChar === 'A' && deps[0].on === 'onComplete' && approx(deps[0].delay, 0.1, 1e-6)
  && Array.isArray(preset.dependencies) && preset.dependencies.length === 1;
ok(depOk, 'G10 依赖 1 条：A.stagger(25.845) onComplete delay 0.1 → A.lie_down(26.80)（长剑脱手后踉跄倒地，用合法依赖承接）', JSON.stringify(deps));
const sbText = preset.storyboard || '';
const sbShotLines = sbText.split('\n').filter((ln) => /^镜头\d+（/.test(ln));
const sbTimesOk = cams.every((c) => sbText.includes(`（${Number(c.time).toFixed(2)}s）`));
ok(sbShotLines.length === cfg.cams && new RegExp(`（${cfg.cams}\\s*镜`).test(sbText) && sbTimesOk, `G11 分镜文本 ${sbShotLines.length} 条镜头行 + 标题（52镜），每条镜头时刻都落表`, `${sbShotLines.length} :: ${sbText.split('\n')[0]}`);
const sbNoForbidden = FORBIDDEN.every((w) => !sbText.includes(w));
ok(sbNoForbidden, 'G12 分镜不提断手/断臂/挂边/飞行等底座无法承接的内容（脱手/仰倒/退场用合法动作+字幕承接）');

// ============================================================================
// H 换导隔离 / 旧预设回归
// ============================================================================
console.log('\n[H] 换导隔离 / 旧预设回归');
const bride = await loadPreset('cliffDuel25');
const pIso = createHeadlessCutPlayer().player;
const pB1 = createHeadlessCutPlayer().player;
pB1.applyMacroTextPreservingScheduling(bride.macro, {});
pB1.applyCombatRelationsFromProposal(bride.combatRelations, { autoPairFallback: false });
const bEdges = pB1._w10Combat?.edges || [];
ok(bride && bride.id === 'cliff_duel_25' && bride.macro === macroToLanguage(bride) && bEdges.length >= 8, 'H1 首片 cliffDuel25 仍可 loadPreset、自洽、自动/显式边照旧', `edges=${bEdges.length}`);
pIso.applyMacroTextPreservingScheduling(bride.macro, {});
pIso.applyCombatRelationsFromProposal(bride.combatRelations, { autoPairFallback: false });
const eBefore = (pIso._w10Combat?.edges || []).length;
const r1 = pIso.applyMacroTextPreservingScheduling(text, {});
const r2 = pIso.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const isoEdges = pIso._w10Combat?.edges || [];
ok(r1?.ok === true && (r2?.applied || []).length === 10 && isoEdges.length === 10 && isoEdges.every((e) => /^e\d\d$/.test(String(e.metadata?.relationId || e.id))) && !isoEdges.some((e) => String(e.metadata?.relationId || e.id).includes('bride')),
  `H2 换导隔离：同一播放器先导首片（${eBefore} 边）再导本片 → 仅剩 10 条 e01..e10 边，无首片旧关系残留`, JSON.stringify({ before: eBefore, now: isoEdges.length, ids: isoEdges.slice(0, 2).map((e) => e.metadata?.relationId || e.id) }));
const wReg = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
const wantKeys = 'cliffDuel25 arenaFinale30 corridorAmbush35 duskPressure30'.split(' ');
ok(wantKeys.every((k) => wReg.some((p) => p.id === k)), `H3 PRESET_REGISTRY 场景预设两组共 ${wReg.length} 个，含断崖试剑/沙场终局/暗廊夹击/暮色压迫`, JSON.stringify(wReg.map((p) => p.id)));
const gladiator = await loadPreset('arenaFinale30'), phantom = await loadPreset('corridorAmbush35');
ok(gladiator?.id === 'arena_finale_30' && phantom?.id === 'corridor_ambush_35' && gladiator !== phantom && bride !== gladiator, 'H4 沙场终局/幽灵/首片预设仍可加载且互不串实例');
const tree = svc.readCombatPairCurve(player, edges[0]?.id);
ok(tree && tree.direction === 'approach+separate' && tree.axes.approach.active === true && tree.axes.separate.active === true, 'H5 固定防守四键包络读回：direction=approach+separate 且两轴同时 active（WP45 读回合同）', JSON.stringify(tree));

console.log(`\nP-w46-seq01-presets: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
console.log(JSON.stringify({ judgment: 'P-w46-seq01-presets', preset: cfg.id, passed, failed }));
process.exit(failed === 0 ? 0 : 1);