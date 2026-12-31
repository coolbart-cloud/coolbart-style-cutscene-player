#!/usr/bin/env node
/**
 * P-w46-seq02-presets.mjs — WP46 序列02 第一批 #06雪岭飞刃 离线判据
 *
 * 范围：仅预设/宏文本/注册表侧（不放松任何旧判据），并为本片暴露的两处底座最小修复建立回归护栏：
 *  1) js/w10-thrown-prop-choreo.mjs：同一攻方多次投掷（B 三次 _B_thrown）按“离本拍攻击节点起点最近的 drop”选拍，不再全绑第一条 drop；
 *  2) js/macro-system.js macroToTimeline：events.sort 后按对象引用回填 propTiming.ownerIndex，cast_counter/hover_threat 等防守道具不再错位。
 *
 * 断言口径：
 *  - 注册与同源：PRESET_REGISTRY / loadPreset / weapon-index / macro-system / MACRO_LIBRARY / 主页按钮 / 不进 LEGACY；
 *  - 宏质量：preset.macro === macroToLanguage、往返逐字一致、lintMacro 0 错、合法配对、自然时长、17 段 walk 与轨道连续性；
 *  - 12 关系 = 3 fixed(0.77 四键包络) + 2 pincer(共享 dag05d，0.58，同刻) + 2 evade(三键分离) + 5 thrown(2.50–6.85m，全落 W10 合法档)；
 *  - preflight：7 近战/移动防守 ok 0 警告；5 投掷 unsupported mode=thrown，距离在 range 内且无 w10-out-of-range；
 *  - 实测：固定/夹击接触 eff=1.60±0.03、峰值/分担比/位移受控；移动防守干净窗内守方 W10 偏移 0、攻方追距、三键跟踪零误差；
 *  - 夹击：E1 合成峰值 0.751 介于 0.55 与单边上限之间，窗内守方轨始终 2 条活跃边；
 *  - 投掷：接触帧基距=contactDistance、无根位移；5 条 choreo 诊断（4 share-attacker-prop + 1 suppress）到达/释放时刻与声明一致；
 *    多投同 key 分离（B 三 drop 22.5/26.95/30.425）与 ownerIndex 回归（C cast_counter 26.501 / B hover pickup 31.554）；
 *  - 三轨站位：0.04s 扫描最小基础间距 ≥0.85m、A/B/C 每轨攻守均 ≥2 次、夹击帧三人两两 ≥1.55m；
 *  - 电影颗粒：49 cut 镜、最小间隔 ≥0.35s、5 真过肩、22 手持、resolveShotPose 全解、无三连景别、字幕不重叠、7 簇火花同帧中点、1 条依赖护栏、分镜 49+1 行；
 *  - 换导隔离与旧三预设回归。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const weaponIndex = await imp('js/presets/scenes/index.mjs');
const {
  MACRO_LIBRARY, SNOW_RIDGE_40, CLIFF_DUEL_25, ARENA_FINALE_30, CORRIDOR_AMBUSH_35,
  macroToLanguage, parseMacroLanguage, macroToTimeline,
} = await imp('js/macro-system.js');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { getDuration } = await imp('js/actions/action-registry.js');
const { DEFENSE_MOBILITY_TABLE, pathLengthXZ, parseActionPath, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost } = await imp('lib/cli-combat.mjs');
const { resolveNodeCombatTiming, collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const { lintMacro } = await imp('lib/cli-core.mjs');
const { resolveShotKey, resolveShotPose } = await imp('js/cinematic-grammar.js');

let pass = 0, fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 360) : ''}`); }
}
const R3 = (x) => Math.round(x * 1000) / 1000;

const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const ALLOWED_NON_WEAPON = new Set('walk sheathe_sword stagger lie_down'.split(' '));
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const THROWN_ATTACKS = new Set(['throw_light', 'throw_heavy', 'boomerang_throw', 'hover_threat']);
const isThrownRel = (r) => THROWN_ATTACKS.has(r.attackAction);
const DUR_ALIAS = { parry_kick: 'parry_kicking' };

const CFG = {
  key: 'snowRidge40', id: 'snow_ridge_40', duration: 40, tracks: 3,
  relations: 12, fixed: 3, pincer: 2, evade: 2, thrown: 5,
  atkNodes: 12, defNodes: 11, weaponActs: 23, walks: 17, moves: 3,
  cams: 49, over: 5, handheld: 22, subs: 13, sparks: 7, sheathe: 1,
};

// 12 拍逐条规格（atk/def/动作/模式）
const EXPECT = [
  ['dag_rel_01', 'fixed', 'A', 'B', 'thrust_step', 'sword_parry'],
  ['dag_rel_02', 'fixed', 'B', 'A', 'overhead_swing', 'overhead_block'],
  ['dag_rel_03', 'evade', 'C', 'B', 'sweep_cut', 'retreat_dodge'],
  ['dag_rel_04', 'fixed', 'B', 'C', 'thrust_step', 'deflect_side'],
  ['dag_rel_05', 'pincer', 'A', 'B', 'overhead_swing', 'sword_parry'],
  ['dag_rel_06', 'pincer', 'C', 'B', 'thrust_step', 'sword_parry'],
  ['dag_rel_07', 'evade', 'B', 'A', 'whip_lash', 'roll_out'],
  ['dag_rel_08', 'thrown-clash', 'B', 'A', 'throw_light', 'catch_return'],
  ['dag_rel_09', 'thrown-evade', 'C', 'B', 'throw_light', 'dodge_weapon'],
  ['dag_rel_10', 'thrown-clash', 'B', 'C', 'throw_light', 'cast_counter'],
  ['dag_rel_11', 'thrown-clash', 'B', 'A', 'hover_threat', 'hover_parley'],
  ['dag_rel_12', 'thrown-clash', 'A', 'B', 'throw_light', 'turn_deflect'],
];
// 5 条投掷：到达 T / 接触距离 / 释放时刻 / 策略 / 合法档
const KIND_OF = Object.fromEntries(EXPECT.map(([id, kind]) => [id, kind]));
const THROWN_SPEC = {
  dag_rel_08: { T: 23.05, dist: 4.962, release: 22.5, policy: 'share-attacker-prop', range: [2, 14], atkNode: 'dag08a', defNode: 'dag08d', attackKey: '_B_thrown' },
  dag_rel_09: { T: 25.65, dist: 2.786, release: 25.1, policy: 'suppress', range: [2, 3], atkNode: 'dag09a', defNode: 'dag09d', attackKey: '_C_thrown' },
  dag_rel_10: { T: 27.5, dist: 3.678, release: 26.95, policy: 'share-attacker-prop', range: [2, 14], atkNode: 'dag10a', defNode: 'dag10d', attackKey: '_B_thrown' },
  dag_rel_11: { T: 30.725, dist: 2.502, release: 30.425, policy: 'share-attacker-prop', range: [2, 3], atkNode: 'dag11a', defNode: 'dag11d', attackKey: '_B_thrown' },
  dag_rel_12: { T: 35.15, dist: 6.846, release: 34.6, policy: 'share-attacker-prop', range: [2, 14], atkNode: 'dag12a', defNode: 'dag12d', attackKey: '_A_thrown' },
};

const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');

console.log('[A] 注册 / 同源 / 宏文本往返 / lint');
const reg = PRESET_REGISTRY.find((p) => p.id === CFG.key);
ok(!!reg && reg.group === 'cinematic' && reg.extra === false, 'A1 PRESET_REGISTRY 含 cinematic 分组 snowRidge40（extra:false）', JSON.stringify(reg));
const preset = await loadPreset(CFG.key);
ok(!!preset && preset.id === CFG.id && preset.duration === CFG.duration, `A2 loadPreset 返回 id=${CFG.id} duration=${CFG.duration}`, JSON.stringify({ id: preset?.id, d: preset?.duration }));
ok(weaponIndex.snowRidge40 === preset && SNOW_RIDGE_40 === preset && MACRO_LIBRARY[CFG.id] === preset,
  'A3 weapon/index、macro-system(SNOW_RIDGE_40/MACRO_LIBRARY) 与 presets/index 同源同一实例');
ok(htmlText.includes(`data-preset="${CFG.id}"`) && htmlText.includes('data-preset="cliff_duel_25"'), `A4 主页有 data-preset="${CFG.id}" 按钮且首片按钮保留`);
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
ok(!legacyLine.includes(`'${CFG.id}'`) && !legacyLine.includes(`"${CFG.id}"`), 'A5 新 id 不进 LEGACY_HOME_PRESET_IDS（走注册表分支与显式关系投递）');
ok(preset.scene?.type === 'mountain' && preset.scene?.duration === 40 && preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化'),
  'A6 scene/reference 元数据：mountain/40s + 已去版权化（原创场景）', JSON.stringify(preset.reference?.film));
ok(preset.characters?.length === 3 && preset.characters[0].id === 'A' && preset.characters[0].name === 'Arthur'
  && preset.characters[1].id === 'B' && preset.characters[1].name === 'Edward'
  && preset.characters[2].id === 'C' && preset.characters[2].name === 'Henry'
  && preset.characters.every((c) => ['hero', 'wizard', 'villager'].includes(c.skin)),
  'A7 三轨 A Arthur(hero) / B Edward(wizard) / C Henry(villager)');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A8 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A9 parseMacroLanguage → macroToLanguage 往返逐字严格相等');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A10 CLI lintMacro 零错误', JSON.stringify(lintErrs));
ok(typeof preset.story === 'string' && preset.story.length >= 600 && typeof preset.storyboard === 'string' && preset.storyboard.length > 1000,
  `A11 story（${preset.story?.length} 字 ≥600）/ storyboard（${preset.storyboard?.length} 字 >1000）非空`);

const parsed = parseMacroLanguage(text);
const acts = [];
for (const ch of parsed.characters || []) for (const a of ch.actions || []) acts.push({ track: ch.id, ...a });
const nodeByNid = new Map(acts.filter((a) => a.nodeId).map((a) => [String(a.nodeId), a]));

console.log('[B] 动作构成 / 自然时长 / 合法配对 / 三轨连续性');
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
const defActs = acts.filter((a) => DEFENSES.includes(a.type));
ok(weaponActs.length === CFG.weaponActs && atkActs.length === CFG.atkNodes && defActs.length === CFG.defNodes,
  `B1 武器节点 ${CFG.weaponActs} = ${CFG.atkNodes} 攻 + ${CFG.defNodes} 守（夹击共用守方 1 个节点 dagger05d 故守少 1）`,
  `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !ALLOWED_NON_WEAPON.has(a.type));
ok(badActs.length === 0, 'B2 非武器动作仅用白名单 walk/sheathe_sword/stagger/lie_down', JSON.stringify(badActs.map((a) => a.type)));
const THROWN_NATURAL_DUR = { throw_light: 1.2 }; // cut-player 动作库 / js/actions/weapon_attack/throwing.js 导出时长（action-registry 未收录该键）
const badDur = weaponActs.filter((a) => {
  const want = DEFENSE_MOBILITY_TABLE[a.type]?.mobility === 'move' ? DEFENSE_MOBILITY_TABLE[a.type].baseDuration
    : (getDuration(DUR_ALIAS[a.type] || a.type) ?? THROWN_NATURAL_DUR[a.type]);
  return !want || Math.abs(Number(a.duration) - want) > 0.02;
});
ok(badDur.length === 0, 'B3 全部 23 个武器动作保持动作表/移动表自然时长（容差 0.02s）', JSON.stringify(badDur.map((a) => [a.type, a.duration])));
const nonPair = {};
for (const a of acts.filter((x) => !ALL_WEAPON.has(x.type))) nonPair[a.type] = (nonPair[a.type] || 0) + 1;
ok((nonPair.walk || 0) === CFG.walks && nonPair.stagger === 1 && nonPair.lie_down === 1 && nonPair.sheathe_sword === CFG.sheathe,
  `B4 叙事动作组成：${CFG.walks} walk + 1 stagger + 1 lie_down + 1 sheathe_sword`, JSON.stringify(nonPair));
const rels = preset.combatRelations || [];
ok(rels.length === CFG.relations, `B5 combatRelations ${CFG.relations} 条显式声明`, `n=${rels.length}`);
ok(new Set(rels.map((r) => r.id)).size === rels.length, 'B6 relation id 唯一');
const specOk = EXPECT.every(([id, kind, atk, def, aa, da]) => {
  const r = rels.find((x) => x.id === id);
  return r && r.attacker === atk && r.defender === def && r.attackAction === aa && r.defenseAction === da;
});
ok(specOk, 'B7 12 条关系逐条匹配设计规格（id/模式/攻击者/防守者/攻守动作）');
const illegalRels = rels.filter((r) => { const res = resolveCardPreset(r.attackAction); return !(res.ok && (res.partners || []).includes(r.defenseAction)); });
ok(illegalRels.length === 0, 'B8 每条关系 attackAction→defenseAction 均在 W10 合法配对表内（resolveCardPreset）', JSON.stringify(illegalRels.map((r) => [r.attackAction, r.defenseAction])));
const badNid = rels.filter((r) => !r.attackNid || !r.defenseNid || !nodeByNid.has(r.attackNid) || !nodeByNid.has(r.defenseNid)
  || nodeByNid.get(r.attackNid).type !== r.attackAction || nodeByNid.get(r.defenseNid).type !== r.defenseAction);
ok(badNid.length === 0, 'B9 每条关系 attackNid/defenseNid 锚定真实节点且节点类型与声明攻守动作一致', JSON.stringify(badNid.map((r) => r.id)));
const fixedRels = rels.filter((r) => KIND_OF[r.id] === 'fixed');
const pincerRels = rels.filter((r) => KIND_OF[r.id] === 'pincer');
const evadeRels = rels.filter((r) => KIND_OF[r.id] === 'evade');
const thrownRels = rels.filter((r) => isThrownRel(r));
ok(fixedRels.length === CFG.fixed && pincerRels.length === CFG.pincer && evadeRels.length === CFG.evade && thrownRels.length === CFG.thrown,
  `B10 模式分布：${CFG.fixed} fixed + ${CFG.pincer} pincer + ${CFG.evade} evade + ${CFG.thrown} thrown（投掷与非投掷不混用）`,
  JSON.stringify({ fixed: fixedRels.length, pincer: pincerRels.length, evade: evadeRels.length, thrown: thrownRels.length }));
const defNidUse = {};
for (const r of rels) defNidUse[r.defenseNid] = (defNidUse[r.defenseNid] || 0) + 1;
const sharedNids = Object.keys(defNidUse).filter((k) => defNidUse[k] >= 2);
ok(sharedNids.length === 1 && sharedNids[0] === 'dag05d' && defNidUse.dag05d === 2
  && pincerRels.length === 2 && pincerRels[0].attacker !== pincerRels[1].attacker
  && pincerRels.every((r) => r.defenseNid === 'dag05d' && r.defender === 'B'),
  'B11 同刻夹击：唯一共享防守节点 dag05d（B 的 sword_parry），两攻方来自不同轨 A/C，其余关系防守节点不共享', JSON.stringify(defNidUse));
const badShare = rels.filter((r) => {
  const k = KIND_OF[r.id];
  if (k === 'fixed') return !(r.defenseShare === 0.77);
  if (k === 'pincer') return !(r.defenseShare === 0.58);
  return r.defenseShare !== undefined;
});
ok(badShare.length === 0, 'B12 defenseShare：固定防守 0.77（∈0.76–0.78）、夹击两攻各 0.58（∈0.55–0.62 接受 E1 等比仲裁）、移动/投掷不写 share', JSON.stringify(badShare.map((r) => [r.id, r.defenseShare])));
const badKeys = rels.filter((r) => {
  const k = r.distanceKeys || [];
  if (isThrownRel(r)) return k.length !== 0 || r.contactDistance < 2 || r.contactDistance > 14;
  if (KIND_OF[r.id] === 'evade') {
    return !(k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && Math.abs(k[1].distance - 1.6) < 1e-9 && k[2].dt > 0
      && k[0].distance === 1.6 && k[0].distance <= 3 && k[2].distance > 1.6 + 0.1 && k[2].distance <= 3.0);
  }
  // fixed/pincer：四键起-峰-落-分离包络（WP45）
  return !(k.length === 4 && k[0].dt < 0 && Math.abs(k[0].distance - 1.6) < 1e-9
    && k[1].dt < 0 && k[1].dt > k[0].dt && Math.abs(k[1].dt / k[0].dt - 0.5) <= 0.1
    && k[1].distance > 2.4 && k[1].distance <= 3.0
    && k[2].dt === 0 && Math.abs(k[2].distance - 1.6) < 1e-9
    && k[3].dt > 0 && k[3].distance > 1.6 + 0.1 && k[3].distance <= 3.0);
});
ok(badKeys.length === 0, 'B13 距离曲线：固定/夹击 4 键包络（1.60→峰→1.60→分离，峰 2.4–3.0 = 起点+1.1 封顶）；移动防守 3 键（负窗 1.60、0 键 1.6、正窗分离）；投掷不写 distanceKeys 且 contactDistance∈[2,14]', JSON.stringify(badKeys.map((r) => [r.id, r.distanceKeys])));

// 轨道内不重叠 / 全部在片长内 / 起点与 walk 连续性 / 舞台边界
const overlaps = [], outOfSpan = [], contBad = [];
for (const tr of parsed.characters || []) {
  const ns = (tr.actions || []).slice().sort((a, b) => a.time - b.time);
  let cur = tr.position ? [tr.position[0], tr.position[2]] : [0, 0];
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    const st = Number(n.time);
    const dur = n.type === 'walk' ? (() => { const p = parseActionPath(n.path); return p ? pathLengthXZ(p) / Number(n.speed) : 0; })() : Number(n.duration);
    const en = st + dur;
    if (st < -1e-6 || en > CFG.duration + 0.05) outOfSpan.push(`${tr.id}:${n.type}@${st.toFixed(2)}+${dur.toFixed(2)}`);
    if (i > 0) { const prev = ns[i - 1]; const prevDur = prev.type === 'walk' ? (() => { const p = parseActionPath(prev.path); return p ? pathLengthXZ(p) / Number(prev.speed) : 0; })() : Number(prev.duration); const prevEn = Number(prev.time) + prevDur; if (st < prevEn - 0.005) overlaps.push(`${tr.id}:${prev.type}→${n.type}@${st.toFixed(2)}<${prevEn.toFixed(2)}`); }
    if (n.type === 'walk' || MOVE_DEF.has(n.type)) {
      const pts = parseActionPath(n.path);
      if (!pts || pts.length < 2) { contBad.push(`${tr.id}:${n.type}:noPath`); continue; }
      const end = pts[pts.length - 1];
      if (Math.hypot(pts[0].x - cur[0], pts[0].z - cur[1]) > 0.06 || Math.abs(end.y - 15) > 0.01) contBad.push(`${tr.id}:${n.type}@${st.toFixed(2)} gap=${Math.hypot(pts[0].x - cur[0], pts[0].z - cur[1]).toFixed(3)}`);
      cur = [end.x, end.z];
    }
  }
}
ok(overlaps.length === 0, 'B14 各角色轨内动作首尾不重叠（node 时隙合法）', overlaps.join(' | '));
ok(outOfSpan.length === 0, `B15 全部动作落在 [0, ${CFG.duration}s] 内`, outOfSpan.join(' | '));
ok(contBad.length === 0, 'B16 每条 walk/移动防守 path 起点严格接续上一动作终点（误差 ≤0.06m）且路径高度 y=15（主角 y=0 贴地）', contBad.join(' | '));
const walkCountParsed = parsed.characters.flatMap((tr) => (tr.actions || []).filter((n) => n.type === 'walk')).length;
ok(walkCountParsed === CFG.walks, `B17 宏文本含 ${CFG.walks} 段 walk（时长/速度/连续性在 D8 以播放器节点复核）`, `n=${walkCountParsed}`);

console.log('[C] Headless 导入 / 显式关系 nid 锚定 / preflight / 接触');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
ok(impRes?.ok === true, 'C1 applyMacroTextPreservingScheduling 导入 ok', JSON.stringify(impRes?.errors || []));
const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const applied = appRes?.applied || [];
const skipped = appRes?.skipped || [];
const edges = player._w10Combat?.edges || [];
ok(applied.length === CFG.relations && skipped.length === 0 && edges.length === CFG.relations && appRes?.fallbackUsed !== true,
  `C2 显式关系全部命中：applied=${applied.length} skipped=${skipped.length} edges=${edges.length} fallback=${appRes?.fallbackUsed}（autoPairFallback:false）`,
  JSON.stringify({ skipped: skipped.slice(0, 3), fb: appRes?.fallbackUsed }));

const refOf = (id) => { for (const t of player.tracks || []) for (const n of t.nodes || []) if (String(n.id) === String(id)) return { track: t, node: n }; return null; };
const basePos = (ref, t) => { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : ref.node.position; const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
const measureEdge = (edge, t, diags) => {
  const a = refOf(edge.attackNodeId), d = refOf(edge.defenseNodeId);
  if (!a || !d) return null;
  const offs = collectCombatOffsetsAtTime(player, t, diags ? { useBaked: false, diagnostics: diags } : { useBaked: false });
  const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 };
  const od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
  const ap = basePos(a, t), dp = basePos(d, t);
  return {
    base: Math.hypot(dp.x - ap.x, dp.z - ap.z),
    eff: Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)),
    offA: Math.hypot(oa.x, oa.z), offD: Math.hypot(od.x, od.z),
    ae: (oa.edges || []).length, de: (od.edges || []).length,
    mid: { x: (ap.x + dp.x + oa.x + od.x) / 2, z: (ap.z + dp.z + oa.z + od.z) / 2 },
    atkTrack: a.track.id, defTrack: d.track.id,
  };
};
const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
const nidOk = { n: 0 }, legalOk = { n: 0 }, pfOk = { n: 0 }, pfWarn = { n: 0 };
const modes = {};
const pfDetails = [];
let thrownRangeOk = 0, thrownWarnOk = 0;
for (const e of edges) {
  const rel = rels.find((r) => r.id === (e.metadata?.relationId || e.id));
  const atk = nodeByNid.get(String(e.attackNodeId)) || null;
  const def = nodeByNid.get(String(e.defenseNodeId)) || null;
  if (!rel || !atk || !def) continue;
  if (String(e.attackNodeId) === rel.attackNid && String(e.defenseNodeId) === rel.defenseNid) nidOk.n++;
  const pair = resolveCardPreset(atk.type);
  if (pair.ok && (pair.partners || []).includes(def.type)) legalOk.n++;
  const r = preflightCombatForHost(player, { edgeId: e.id });
  modes[r.mode] = (modes[r.mode] || 0) + 1;
  pfDetails.push({ id: rel.id, ok: r.ok, status: r.status, mode: r.mode, range: r.range, warn: (r.warnings || []).length, codes: (r.warnings || []).map((w) => w.code || w), warning: r.warning?.code || null, desired: r.desiredDistance });
  if (isThrownRel(rel)) {
    const spec = THROWN_SPEC[rel.id];
    const inRange = r.range && rel.contactDistance >= r.range.min - 1e-9 && rel.contactDistance <= r.range.max + 1e-9
      && r.range.min === spec.range[0] && r.range.max === spec.range[1];
    if (inRange) thrownRangeOk++;
    const codes = (r.warnings || []).map((w) => w.code || w);
    const warnCode = r.warning?.code || r.warning || null;
    if (r.status === 'unsupported' && r.mode === 'thrown' && r.ok === false && !codes.includes('w10-out-of-range')
      && (codes.includes('w10-thrown-no-root-warp') || warnCode === 'w10-thrown-no-root-warp')) thrownWarnOk++;
  } else {
    if (r.ok === true && r.mode === (KIND_OF[rel.id] === 'evade' ? 'evade_weapon' : 'melee_weapon') && (r.warnings || []).length === 0
      && r.range && rel.contactDistance >= r.range.min && rel.contactDistance <= r.range.max) pfOk.n++;
    pfWarn.n += (r.warnings || []).length;
  }
}
ok(nidOk.n === CFG.relations, `C3 12 条边的 attackNodeId/defenseNodeId 与声明 attackNid/defenseNid 逐条完全一致（nid 锚定命中）`, `nidOk=${nidOk.n}`);
ok(legalOk.n === CFG.relations, `C4 真实导入后 12 对攻防全部在 W10 合法配对表内`, `legal=${legalOk.n}`);
ok((modes.melee_weapon || 0) === 5 && (modes.evade_weapon || 0) === 2 && (modes.thrown || 0) === 5,
  'C5 播放器边模式分布：5 melee_weapon + 2 evade_weapon + 5 thrown', JSON.stringify(modes));
ok(pfOk.n === 7 && pfWarn.n === 0, 'C6 7 条近战/移动防守 preflight 全 ok、0 警告、contactDistance 在合法档 [0.7,3] 内', JSON.stringify(pfDetails.filter((p) => p.mode !== 'thrown')));
ok(thrownRangeOk === 5 && thrownWarnOk === 5, 'C7 5 条投掷 preflight：mode=thrown/status=unsupported/仅 w10-thrown-no-root-warp（无 out-of-range），距离落合法档：dag08/dag10/dag12 2–14m、dag09/dag11 2–3m；无 w10-out-of-range',
  JSON.stringify(pfDetails.filter((p) => p.mode === 'thrown')));
// 接触时刻：近战/移动防守 cA≈cD≈T；投掷 cD≈T（到达帧）
const contactBad = [];
for (const e of edges) {
  const rel = rels.find((r) => r.id === (e.metadata?.relationId || e.id));
  const atkRef = refOf(e.attackNodeId), defRef = refOf(e.defenseNodeId);
  const cA = resolveNodeCombatTiming(atkRef.node, 'attack').contactAt;
  const cD = resolveNodeCombatTiming(defRef.node, 'defense').contactAt;
  if (isThrownRel(rel)) {
    const spec = THROWN_SPEC[rel.id];
    if (Math.abs(cD - spec.T) > 0.002 || cD < rel.defenseTime - 1e-6) contactBad.push(`${rel.id}: cD=${cD} T=${spec.T}`);
  } else if (Math.abs(cA - cD) > 1e-3 || cA < rel.attackTime - 1e-6 || cD < rel.defenseTime - 1e-6) contactBad.push(`${rel.id}: cA=${cA} cD=${cD}`);
}
ok(contactBad.length === 0, 'C8 接触时刻：7 条近战/移动防守 cA≈cD（<1e-3s）且不早于各自节点起点；5 条投掷防守节点 contactAt=到达 T（±0.002s）', JSON.stringify(contactBad));

console.log('[D] 移动防守 path / 三轨连续 / 基础间距');
const movableNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => MOVE_DEF.has(n.type)));
ok(movableNodes.length === CFG.moves && new Set(movableNodes.map((n) => n.type)).size === 3
  && movableNodes.map((n) => n.type).sort().join(',') === 'dodge_weapon,retreat_dodge,roll_out',
  'D1 3 个移动防守节点覆盖全部三种移动键：retreat_dodge/roll_out/dodge_weapon', movableNodes.map((n) => n.type).join(','));
let moveLenOk = 0, moveSpeedOk = 0; const moveLens = [];
for (const n of movableNodes) {
  const pts = parseActionPath(n.path); const len = pts ? pathLengthXZ(pts) : 0;
  const defDist = DEFENSE_MOBILITY_TABLE[n.type]?.defaultDist ?? 0;
  if (pts && len >= Math.max(2.0, defDist)) moveLenOk++;
  const maxSpd = DEFENSE_MOBILITY_TABLE[n.type]?.maxSpeed ?? 1.5;
  if (Number(n.duration) > 0 && len / Number(n.duration) <= maxSpd * 1.5 + 1e-6) moveSpeedOk++;
  moveLens.push(`${n.type}:${len.toFixed(2)}m/${Number(n.duration).toFixed(2)}s`);
}
ok(moveLenOk === movableNodes.length, 'D2 每条移动防守 path 长度 ≥ max(2.0m, 移动表默认距离)', moveLens.join(' '));
ok(moveSpeedOk === movableNodes.length, 'D3 移动防守 path 速度 len/dur ≤ 1.5×移动表 maxSpeed（不超速瞬移）', moveLens.join(' '));
const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
const walkBad = walkNodes.filter((n) => {
  const pts = parseActionPath(n.path); const len = pts ? pathLengthXZ(pts) : 0;
  const spd = Number(n.duration) > 0 ? len / Number(n.duration) : 0;
  return n.durationSource !== 'path-speed-estimate' || !(n.duration > 0.15 && n.duration < 2.0) || spd < 1.2 || spd > 2.6;
});
ok(walkNodes.length === CFG.walks && walkBad.length === 0, `D8 ${CFG.walks} 段 walk 在播放器节点上全由 path-speed-estimate 推算时长且速度∈[1.2,2.6]m/s、时长∈(0.15,2.0)s`,
  JSON.stringify(walkBad.map((n) => [n.characterId, n.type, +Number(n.duration).toFixed(2), n.durationSource])));

// 三轨站位扫描（基础位置，0.04s）：最小基础间距 + 舞台边界
let minPair = 99, minPairAt = '';
const tracksById = new Map((player.tracks || []).map((tr) => [String(tr.id), tr]));
const trPos = (tid, t) => { const tr = tracksById.get(tid); const p = trackActorPositionAt({ spawn: tr.position, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
let stageOut = 0;
for (let t = 0; t <= CFG.duration; t += 0.04) {
  const ps = { A: trPos('A', t), B: trPos('B', t), C: trPos('C', t) };
  for (const k of ['A', 'B', 'C']) if (Math.abs(ps[k].x) > 9.5 || Math.abs(ps[k].z) > 6.5) stageOut++;
  for (const [a, b] of [['A', 'B'], ['A', 'C'], ['B', 'C']]) {
    const d = Math.hypot(ps[a].x - ps[b].x, ps[a].z - ps[b].z);
    if (d < minPair) { minPair = d; minPairAt = `${a}-${b}@${t.toFixed(2)}`; }
  }
}
ok(minPair >= 0.85, `D4 0.04s 全片扫描三轨最小基础间距 ${minPair.toFixed(3)}m ≥0.85m @${minPairAt}（不叠人踩点）`);
ok(stageOut === 0, 'D5 三轨全程位于雪原舞台范围 |x|≤9.5、|z|≤6.5 内（不走丢出画）', `out=${stageOut}`);
let minPairAt164 = 99;
{ const ps = { A: trPos('A', 16.4), B: trPos('B', 16.4), C: trPos('C', 16.4) }; for (const [a, b] of [['A', 'B'], ['A', 'C'], ['B', 'C']]) minPairAt164 = Math.min(minPairAt164, Math.hypot(ps[a].x - ps[b].x, ps[a].z - ps[b].z)); }
ok(minPairAt164 >= 1.55, `D6 同刻夹击帧 16.4s 三人两两基础间距最小 ${minPairAt164.toFixed(3)}m ≥1.55m（两攻分列两侧不重合）`);
// 各轨起始站位
ok(JSON.stringify(preset.characters.map((c) => c.position.map((v) => Math.round(v * 100) / 100))) === JSON.stringify([[-4.4, 0, 1], [4.6, 0, -0.5], [-5, 0, -0.6]]),
  'D7 起始站位：A(-4.4,1.0) / B(4.6,-0.5) / C(-5.0,-0.6)，三人呈三角对峙', JSON.stringify(preset.characters.map((c) => c.position)));

console.log('[E] 同口径量化：近战固定 / 夹击 / 移动防守');
const stat = {};
let oorTotal = 0;
const evalDesired = (keys, dt) => {
  if (dt <= keys[0].dt || dt >= keys[keys.length - 1].dt) return null;
  for (let i = 1; i < keys.length; i++) if (dt <= keys[i].dt) {
    const k0 = keys[i - 1], k1 = keys[i]; const f = (dt - k0.dt) / (k1.dt - k0.dt);
    return k0.distance + (k1.distance - k0.distance) * f;
  }
  return null;
};
for (const e of edges) {
  const rel = rels.find((r) => r.id === (e.metadata?.relationId || e.id));
  if (!rel || isThrownRel(rel)) continue;
  const relKind = KIND_OF[rel.id];
  const keys = rel.distanceKeys; const first = keys[0].dt, last = keys[keys.length - 1].dt;
  const contact = resolveNodeCombatTiming(refOf(e.defenseNodeId).node, 'defense').contactAt;
  const diags = [];
  let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0, maxTrackErr = 0;
  const t0 = relKind === 'evade' ? contact : contact + first;
  const t1 = contact + last + (relKind === 'evade' ? 0.15 : 0.55);
  for (let dt = t0 - contact; dt <= t1 - contact + 1e-9; dt += 0.02) {
    const t = contact + dt; const m = measureEdge(e, t, diags);
    if (!m) continue;
    if (relKind === 'evade' && dt < -0.02) continue; // 移动防守只从接触起算，避开上一拍尾段
    if (m.eff < minEff) minEff = m.eff;
    if (m.eff > maxEff) maxEff = m.eff;
    if (m.base < minBase) minBase = m.base;
    if (m.base > maxBase) maxBase = m.base;
    if (m.offD > maxOffD) maxOffD = m.offD;
    if (m.offA > maxOffA) maxOffA = m.offA;
    const des = evalDesired(keys, dt);
    if (des != null && (relKind !== 'evade' || dt >= 0)) maxTrackErr = Math.max(maxTrackErr, Math.abs(m.eff - des));
  }
  const atC = measureEdge(e, contact, diags);
  const atPost = measureEdge(e, contact + last * 0.85, diags);
  const atStart = measureEdge(e, contact + first, diags);
  const share = atPost && (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
  const oor = diags.filter((d) => d.code === 'w10-out-of-range').length;
  oorTotal += oor;
  stat[rel.id] = {
    id: rel.id, kind: relKind, atk: rel.attacker, def: rel.defender, contact: R3(contact),
    contactEff: R3(atC.eff), minEff: R3(minEff), maxEff: R3(maxEff), postEff: R3(atPost.eff),
    minBase: R3(minBase), maxBase: R3(maxBase), baseAtStart: R3(atStart.base), maxOffD: R3(maxOffD), maxOffA: R3(maxOffA),
    share: share === null ? null : R3(share), declShare: rel.defenseShare ?? null,
    trackErr: R3(maxTrackErr), oor, atC_ae: atC.ae, atC_de: atC.de, atPost_ae: atPost.ae, atPost_de: atPost.de,
    edgeObj: e,
  };
}
const meleeStats = Object.values(stat).filter((s) => s.kind === 'fixed' || s.kind === 'pincer');
const soloStats = meleeStats.filter((s) => s.kind === 'fixed');
const pincerStats = meleeStats.filter((s) => s.kind === 'pincer');
const evadeStats = Object.values(stat).filter((s) => s.kind === 'evade');
ok(meleeStats.length === 5 && soloStats.length === 3 && pincerStats.length === 2 && evadeStats.length === 2,
  'E1 量化分组：3 固定 + 2 夹击 + 2 移动防守', `melee=${meleeStats.length} solo=${soloStats.length} pincer=${pincerStats.length} evade=${evadeStats.length}`);
const badContact = [...meleeStats, ...evadeStats].filter((s) => Math.abs(s.contactEff - 1.6) > 0.03);
ok(badContact.length === 0, 'E2 每条近战/夹击/移动防守接触帧实测 eff = 1.60 ± 0.03m（接触瞬间钉在刀身有效距离）', JSON.stringify(badContact.map((s) => [s.id, s.contactEff])));
const badMin = [...meleeStats, ...evadeStats].filter((s) => s.minEff < 1.45);
ok(badMin.length === 0, 'E3 7 条近战/移动防守全程实测最近 eff ≥ 1.45m（不穿模不重叠）', JSON.stringify(badMin.map((s) => [s.id, s.minEff])));
const smallRange = [...meleeStats, ...evadeStats].filter((s) => s.maxEff - s.minEff < 0.8);
ok(smallRange.length === 0, 'E4 7 条近战/移动防守实测 eff 变化幅度 maxEff−minEff ≥ 0.8m（近—远真实发生）', JSON.stringify(smallRange.map((s) => [s.id, s.maxEff - s.minEff])));
const weakMax = soloStats.filter((s) => s.maxEff < 2.4);
ok(weakMax.length === 0, 'E5 3 条固定防守 solo 实测最远拉开 maxEff ≥ 2.4m（有来有回）', JSON.stringify(soloStats.map((s) => [s.id, s.maxEff])));
const weakDef = soloStats.filter((s) => !(s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA + 0.05 && s.maxOffD <= 1.2 && s.maxOffA <= 0.9));
ok(weakDef.length === 0, 'E6 ★ 固定防守 solo：守方 maxOffD≥0.5 且 >maxOffA+0.05（守方是位移主体），位移受控（守≤1.2/攻≤0.9）', JSON.stringify(soloStats.map((s) => [s.id, s.maxOffD, s.maxOffA])));
const shareBad = soloStats.filter((s) => s.share === null || Math.abs(s.share - s.declShare) > 0.08);
ok(shareBad.length === 0, 'E7 ★ 固定防守 solo 实测分担比 offD/(offD+offA) 与声明 0.77 误差 ≤0.08', JSON.stringify(soloStats.map((s) => [s.id, s.declShare, s.share])));
const trackBad = soloStats.filter((s) => s.trackErr > 0.08);
ok(trackBad.length === 0, 'E8 固定防守 solo 四键包络全程实测 eff 贴合期望曲线（最大跟踪误差 ≤0.08m）', JSON.stringify(soloStats.map((s) => [s.id, s.trackErr])));
const evadeBad = evadeStats.filter((s) => !(s.contactEff >= 1.57 && s.postEff >= 2.3 && s.maxEff >= 2.4 && s.maxBase >= 3.0
  && s.baseAtStart <= 1.78 && s.maxBase - s.baseAtStart >= 1.2 && s.maxBase - s.minBase >= 0.5
  && s.maxOffA >= 0.6 && s.maxOffA <= 2.0 && s.maxOffD <= 0.05 && s.trackErr <= 0.08 && s.atC_ae === 1 && s.atC_de === 0 && s.atPost_ae === 1 && s.atPost_de === 0));
ok(evadeBad.length === 0, 'E9 ★ 每条移动防守：起步 base≈1.6m（守方刚起撤）→ 贴地 path 拉开到 ≥3.0m（较起步 +≥1.2m）、结束段 eff≥2.3m、攻方追距 0.6–2.0m、守方 W10 偏移 ≤0.05m（纯 path 不双倍位移）、三键跟踪误差 ≤0.08m、攻守活跃边 1/0',
  JSON.stringify(evadeStats.map((s) => [s.id, s.baseAtStart, s.minBase, s.maxBase, s.postEff, s.maxOffA, s.maxOffD, s.trackErr, s.atC_ae, s.atC_de])));
const pincerBad = pincerStats.filter((s) => !(s.contactEff >= 1.57 && s.minEff >= 1.45 && s.maxEff >= 2.4 && s.maxEff - s.minEff >= 0.8
  && s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA && s.maxOffD <= 1.2 && s.maxOffA <= 0.9
  && s.share !== null && Math.abs(s.share - 0.58) <= 0.08));
ok(pincerBad.length === 0, 'E10 ★ 同刻夹击两条边：接触 eff=1.60±0.03、峰值 ≥2.4、守方峰值 0.5–1.2 且 >攻方偏移、实测分担比≈声明 0.58±0.08（E1 等比仲裁后仍守方为主）', JSON.stringify(pincerStats.map((s) => [s.id, s.contactEff, s.maxEff, s.maxOffD, s.maxOffA, s.share])));
ok(oorTotal === 0, 'E11 近战/移动防守 0.02s 采样全程 w10-out-of-range 诊断 0 次', `oor=${oorTotal}`);

console.log('[F] E1 同刻夹击合成仲裁');
const sharedEdges = edges.filter((e) => String(e.defenseNodeId) === 'dag05d');
const sharedContacts = sharedEdges.map((e) => resolveNodeCombatTiming(refOf(e.defenseNodeId).node, 'defense').contactAt);
ok(sharedEdges.length === 2 && Math.abs(sharedContacts[0] - sharedContacts[1]) < 1e-3 && Math.abs(sharedContacts[0] - 16.4) < 0.002,
  'F1 共享防守节点 dag05d 恰好 2 条边且接触时刻同为 16.400s', JSON.stringify(sharedContacts));
const tP = 16.4;
let peak = { dt: 0, mag: 0, edges: 0 }, twoAlways = true;
for (let dt = -0.8; dt <= 1.2; dt += 0.02) {
  const offs = collectCombatOffsetsAtTime(player, tP + dt, { useBaked: false });
  const en = offs.get('B') || {};
  const mag = Math.hypot(en.x || 0, en.z || 0);
  if (mag > peak.mag) peak = { dt: +dt.toFixed(3), mag: +mag.toFixed(3), edges: (en.edges || []).length };
  if (dt >= -0.1 && dt <= 0.7 && (en.edges || []).length !== 2) twoAlways = false;
}
const singleCap = Math.max(...soloStats.filter((s) => s.def === 'B').map((s) => s.maxOffD));
ok(twoAlways && peak.edges === 2, 'F2 夹击窗 dt∈[-0.1,0.7] 内 B 轨始终 2 条活跃边、峰值帧 edges=2（两攻同步压入，无单边掉线）', JSON.stringify({ twoAlways, peak }));
ok(peak.mag >= 0.55 && peak.mag <= singleCap + 1e-3 && peak.mag > Math.max(...pincerStats.map((s) => s.maxOffA)),
  `F3 ★ E1 合成峰值 ${peak.mag.toFixed(3)}m（dt=${peak.dt}s）≥0.55m、≤单边上限 ${singleCap.toFixed(3)}m、且大于两攻方各自峰值 ${Math.max(...pincerStats.map((s) => s.maxOffA))}m（不叠加瞬移，守方仍是位移主角）`);

console.log('[G] 投掷系统：到达帧 / 无根位移 / choreo 诊断 / 多投分离 / ownerIndex 回归');
const macroPlay = player._buildPlayMacro();
const events = macroToTimeline(macroPlay);
const rawOwnerBad = events.filter((e) => e && e.propTiming && Number.isInteger(e.propTiming.ownerIndex) && (!events[e.propTiming.ownerIndex] || !events[e.propTiming.ownerIndex].action)).length;
player._attachPlaybackPolicies(events);
const choreo = player._w10ThrownPropChoreo || [];
ok(choreo.length === 5, 'G1 _w10ThrownPropChoreo 恰好 5 条诊断（每条投掷边 1 条）', `n=${choreo.length}`);
const diagByRel = {};
let diagStructOk = 0, arrivalOk = 0, releaseOk = 0, diagArrBaseOk = 0, throwNoWarpOk = 0;
let throwOor = 0;
for (const rel of thrownRels) {
  const spec = THROWN_SPEC[rel.id];
  const e = edgeByRel.get(rel.id);
  const wantEdgeId = `w10-edge:${spec.atkNode}:${spec.defNode}`;
  const d = choreo.find((x) => x.edgeId === wantEdgeId);
  diagByRel[rel.id] = d || null;
  if (!d) continue;
  if (Math.abs(d.arrivalTime - spec.T) <= 0.002 && Math.abs(d.arrivalTime - resolveNodeCombatTiming(refOf(e.defenseNodeId).node, 'defense').contactAt) <= 0.002) arrivalOk++;
  if (Math.abs(d.releaseTime - spec.release) <= 0.003) releaseOk++;
  let structOk = d.policy === spec.policy && d.defenseType === rel.defenseAction && d.attackKey === spec.attackKey;
  if (spec.policy === 'share-attacker-prop') {
    const spreadOk = Array.isArray(d.remapped) && d.remapped.every((m) => m.toKey === spec.attackKey && Number.isFinite(m.time) && m.time >= spec.release - 0.05 && m.time <= spec.T + 0.65);
    structOk = structOk && Number.isFinite(d.delta) && d.delta > 0.1 && Array.isArray(d.remapped) && d.remapped.length > 0 && spreadOk && d.removed > 0;
  } else if (spec.policy === 'suppress') {
    structOk = structOk && d.delta === 0 && Array.isArray(d.remapped) && d.remapped.length === 0 && d.removed > 0;
  } else structOk = false;
  if (structOk) diagStructOk++;
  // 到达帧基距 = contactDistance；无 W10 根位移
  const aR = refOf(e.attackNodeId), dR = refOf(e.defenseNodeId);
  const ap = basePos(aR, spec.T), dp = basePos(dR, spec.T);
  const baseAtT = Math.hypot(dp.x - ap.x, dp.z - ap.z);
  if (Math.abs(baseAtT - rel.contactDistance) <= 0.02 && Math.abs(Number(e.distance) - rel.contactDistance) <= 0.005) diagArrBaseOk++;
  const wdiags = [];
  let maxWarp = 0;
  for (let dt = -0.15; dt <= 0.1; dt += 0.05) {
    const offs = collectCombatOffsetsAtTime(player, spec.T + dt, { useBaked: false, diagnostics: wdiags });
    const oa = offs.get(String(aR.track.id)) || { x: 0, z: 0 };
    const od = offs.get(String(dR.track.id)) || { x: 0, z: 0 };
    maxWarp = Math.max(maxWarp, Math.hypot(oa.x || 0, oa.z || 0), Math.hypot(od.x || 0, od.z || 0));
  }
  throwOor += wdiags.filter((x) => x.code === 'w10-out-of-range').length;
  if (maxWarp <= 0.02) throwNoWarpOk++;
}
ok(diagStructOk === 5, 'G2 5 条投掷 choreo 诊断结构：4 条 share-attacker-prop（catch_return/cast_counter/hover_parley/turn_deflect，delta>0、remapped>0 且全落本拍时间窗、removed>0）+ 1 条 dodge_weapon suppress（delta=0、remapped=[]、removed>0）', JSON.stringify(choreo.map((d) => [d.edgeId, d.policy, d.remapped?.length, d.removed])));
ok(arrivalOk === 5 && releaseOk === 5, 'G3 5 条投掷到达/释放时刻与声明一致：dag08 22.5→23.05、dag09 25.1→25.65、dag10 26.95→27.5、dag11 30.425→30.725、dag12 34.6→35.15（±0.003s）', JSON.stringify(choreo.map((d) => [d.defenseType, d.releaseTime, d.arrivalTime])));
ok(diagArrBaseOk === 5, 'G4 5 条投掷到达帧两轨基础间距 = contactDistance ±0.02m（23.05/25.65/27.5/30.725/35.15 逐条核对）', JSON.stringify(thrownRels.map((r) => [r.id, r.contactDistance])));
ok(throwNoWarpOk === 5 && throwOor === 0, 'G5 5 条投掷到达前后 ±0.15s 两轨 W10 根位移偏移 ≤0.02m（投掷不靠近战根位移 warp），w10-out-of-range=0');
ok(Math.abs(diagByRel.dag_rel_11.delta - 1.298) <= 0.002 && diagByRel.dag_rel_11.suppressedAttacker === 2 && diagByRel.dag_rel_11.retimedPickups === 1,
  'G6 dag11 hover_threat→hover_parley：hover 飞行 +0.30s 到达（release 30.425→arrival 30.725），delta=1.298，压掉攻方多余投射 2 条、重排拾取 1 条', JSON.stringify({ delta: diagByRel.dag_rel_11.delta, supp: diagByRel.dag_rel_11.suppressedAttacker, pick: diagByRel.dag_rel_11.retimedPickups }));
// 多投同 key 碰撞修复回归：B 三次投掷同 key _B_thrown，release 必须按最近 drop 逐拍分离
const bDiags = choreo.filter((d) => d.attackKey === '_B_thrown').sort((a, b) => a.releaseTime - b.releaseTime);
ok(bDiags.length === 3 && new Set(bDiags.map((d) => d.edgeId)).size === 3
  && Math.abs(bDiags[0].releaseTime - 22.5) <= 0.003 && Math.abs(bDiags[1].releaseTime - 26.95) <= 0.003 && Math.abs(bDiags[2].releaseTime - 30.425) <= 0.003
  && Math.abs(bDiags[0].arrivalTime - 23.05) <= 0.003 && Math.abs(bDiags[1].arrivalTime - 27.5) <= 0.003 && Math.abs(bDiags[2].arrivalTime - 30.725) <= 0.003,
  'G7 ★ 底座修复回归（w10-thrown-prop-choreo 多投同 key）：B 三次 _B_thrown 各自绑定本拍 drop——dag08 22.5→23.05、dag10 26.95→27.5、dag11 30.425→30.725，无 key 碰撞/串拍',
  JSON.stringify(bDiags.map((d) => [d.edgeId, d.releaseTime, d.arrivalTime])));
// 道具事件落点 + ownerIndex 修复回归
const propEvents = events.filter((e) => e.action && String(e.action.type || '').startsWith('prop_'));
const propDropAt = (actor, key, t) => propEvents.find((e) => e.action.type === 'prop_drop' && e.action.id === actor && e.action.key === key && Math.abs(e.time - t) <= 0.02);
let dropMatch = 0; const dropMiss = [];
for (const rel of thrownRels) {
  const spec = THROWN_SPEC[rel.id]; const d = diagByRel[rel.id];
  if (!d) { dropMiss.push(`${rel.id}:noDiag`); continue; }
  const ev = propDropAt(rel.attacker, d.attackKey, d.releaseTime);
  if (ev && ev.propTiming?.compiled === true) dropMatch++; else dropMiss.push(`${rel.id}:${rel.attacker}/${d.attackKey}@${d.releaseTime}`);
}
ok(dropMatch === 5, 'G8 ★ 每条投掷 release 时刻存在对应攻方 prop_drop 事件（action.id=攻方轨、key=attackKey、propTiming.compiled=true），与诊断逐拍一一对应', JSON.stringify(dropMiss));
const bDrops = propEvents.filter((e) => e.action.type === 'prop_drop' && e.action.id === 'B' && e.action.key === '_B_thrown').map((e) => +Number(e.time).toFixed(3)).sort((a, b) => a - b);
ok(bDrops.length === 3 && Math.abs(bDrops[0] - 22.5) <= 0.02 && Math.abs(bDrops[1] - 26.95) <= 0.02 && Math.abs(bDrops[2] - 30.425) <= 0.02,
  'G9 ★ 底座修复回归：B 轨 _B_thrown 三枚 prop_drop 分别落在 22.5 / 26.95 / 30.425（多投各自成拍）', JSON.stringify(bDrops));
const castEv = propDropAt('C', 'bladeB', 26.501);
ok(!!castEv && castEv.time > 26.3 && castEv.time < 26.75 && !propDropAt('C', 'bladeB', 24.7),
  'G10 ★ 底座修复回归（macroToTimeline 排序后 ownerIndex）：cast_counter 守方 C 的弃械事件按自身防守节点 26.366 编译（prop_drop 26.501±0.02），不再被错位到 24.70', JSON.stringify(castEv ? { t: castEv.time, id: castEv.action.id, key: castEv.action.key } : null));
const hoverPick = propEvents.find((e) => e.action.type === 'prop_pickup' && e.action.id === 'B' && e.action.key === '_B_thrown' && Math.abs(e.time - 31.554) <= 0.05);
ok(!!hoverPick, 'G11 ★ 底座修复回归：hover_parley 结束后 B 的 _B_thrown 拾取事件按原相位编译到 31.554±0.05（重排拾取 1 条，ownerTime 取到正确 owner）', JSON.stringify(hoverPick ? { t: hoverPick.time, ownerIndex: hoverPick.propTiming?.ownerIndex } : null));
ok(rawOwnerBad === 0, 'G12 propTiming.ownerIndex 在 macroToTimeline 返回数组（attach 前）全部指向有效事件下标（无越界/错位到别的轨）', `bad=${rawOwnerBad}`);

console.log('[H] 三轨角色轮换 / 电影调度分布');
const atkBy = {}, defBy = {}, thrownAtkBy = {}, thrownDefBy = {};
for (const r of rels) { atkBy[r.attacker] = (atkBy[r.attacker] || 0) + 1; defBy[r.defender] = (defBy[r.defender] || 0) + 1; }
for (const r of thrownRels) { thrownAtkBy[r.attacker] = (thrownAtkBy[r.attacker] || 0) + 1; thrownDefBy[r.defender] = (thrownDefBy[r.defender] || 0) + 1; }
ok(['A', 'B', 'C'].every((t) => (atkBy[t] || 0) >= 2 && (defBy[t] || 0) >= 2),
  'H1 ★ 三轨均攻守兼备且各 ≥2 次：A 攻 3/守 4、B 攻 6/守 6、C 攻 3/守 2（同一角色按关系轮流攻守）', JSON.stringify({ atk: atkBy, def: defBy }));
ok(thrownAtkBy.A === 1 && thrownAtkBy.B === 3 && thrownAtkBy.C === 1 && thrownDefBy.A === 2 && thrownDefBy.B === 2 && thrownDefBy.C === 1,
  'H2 投掷分工：A 掷剑 1（收束）/接刀+悬刀对峙 2；B 掷 3（飞刃/反手刀/悬刀）且闪刀+卸掷 2；C 掷 1（关键飞刃）且弃械迎击 1（三人均在投掷链中主动出手且承压）', JSON.stringify({ atk: thrownAtkBy, def: thrownDefBy }));
const Ctypes = new Set((parsed.characters.find((c) => c.id === 'C').actions || []).map((a) => a.type));
ok(Ctypes.has('sweep_cut') && Ctypes.has('thrust_step') && Ctypes.has('deflect_side') && Ctypes.has('throw_light') && Ctypes.has('cast_counter') && Ctypes.has('walk') && Ctypes.has('sheathe_sword'),
  'H3 C Henry不是站桩：旁观期有横移 walk（7.6–9.45 侧翼包抄）、横扫/突刺/侧挡、掷飞刃、弃械迎击、收剑收束', [...Ctypes].join(','));
const CwalkEarly = (parsed.characters.find((c) => c.id === 'C').actions || []).some((a) => a.type === 'walk' && a.time < 10 && pathLengthXZ(parseActionPath(a.path)) >= 4.0);
ok(CwalkEarly, 'H4 C 在上半场旁观→参战间有 ≥4.0m 横移包抄到队友侧翼（不是原地隐身）');
const trackActionCounts = Object.fromEntries(parsed.characters.map((c) => [c.id, (c.actions || []).length]));
ok(trackActionCounts.A >= 12 && trackActionCounts.B >= 14 && trackActionCounts.C >= 10, 'H5 每条轨动作密度充实（A≥12/B≥14/C≥10 个动作节点）', JSON.stringify(trackActionCounts));

console.log('[I] 电影颗粒：镜头 / 字幕 / 火花 / 依赖 / 分镜');
const cams = parsed.camera || [];
ok(cams.length === CFG.cams && cams.every((c) => c.type === 'cut'), `I1 ${CFG.cams} 个自由手排 cut 镜头`, `camera=${cams.length}`);
const camT = cams.map((c) => Number(c.time)).sort((a, b) => a - b);
let minGap = Infinity;
for (let i = 1; i < camT.length; i++) minGap = Math.min(minGap, +(camT[i] - camT[i - 1]).toFixed(6));
ok(minGap >= 0.35 - 1e-6 && camT[0] === 0 && camT[camT.length - 1] < CFG.duration, `I2 最小镜头间隔 ${minGap}s ≥0.35s（无频闪快切），首镜 0s、尾镜 <40s`);
const overShots = cams.filter((c) => OTS_FAMILY.has(c.shotType) && c.over && (c.subject === 'center' || c.over !== c.subject));
ok(overShots.length === CFG.over, `I3 真过肩镜头 ${overShots.length} 个（OVER_SHOULDER 带 over 且 over≠subject，对峙/夹击/投掷反应）`, overShots.map((c) => `${c.time}:${c.subject}${c.over ? '←' + c.over : ''}`).join(' '));
const strayOver = cams.filter((c) => !OTS_FAMILY.has(c.shotType) && c.over).length + cams.filter((c) => OTS_FAMILY.has(c.shotType) && !c.over).length;
ok(strayOver === 0, 'I4 无非过肩景别误写 over / 过肩景别漏写 over 的错配', `stray=${strayOver}`);
const posMap = { center: [0, 0, 0] };
for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
let minShotDist = Infinity; const badShot = [];
for (const c of cams) {
  const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null;
  const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
  if (!sp || !resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}/${c.subject}`); continue; }
  let pose;
  try { pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); }
  catch { badShot.push(`${c.time}:THROW:${c.shotType}`); continue; }
  const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z);
  if (!Number.isFinite(dh)) { badShot.push(`${c.time}:NaN`); continue; }
  minShotDist = Math.min(minShotDist, dh);
}
ok(badShot.length === 0 && minShotDist >= 3.2, `I5 ${cams.length} 镜经 resolveShotPose 实测全部可解算且相机水平距离 ≥3.2m（实测最小 ${minShotDist.toFixed(2)}m）`, JSON.stringify(badShot.slice(0, 4)));
const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
const hh = cams.filter((c) => c.support === 'handheld').length;
ok(supBad.length === 0 && hh === CFG.handheld, `I6 全部镜头显式 support：${hh} handheld + ${cams.length - hh} locked_off`, `hh=${hh} bad=${supBad.length}`);
let maxRun = 1, run = 1;
for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; maxRun = Math.max(maxRun, run); }
ok(maxRun <= 2, `I7 相邻同景别无 3 连排（最大连排 ${maxRun}），景别节奏有变化`);
// 镜头覆盖投掷与夹击：每次投掷到达 ±0.45s 内至少一切点
const throwCov = Object.values(THROWN_SPEC).filter((spec) => camT.some((t) => Math.abs(t - spec.T) <= 0.45));
ok(throwCov.length === 5, 'I8 5 次投掷到达帧（23.05/25.65/27.5/30.725/35.15）±0.45s 内均有镜头切点覆盖（切到出手/落点/反应）', JSON.stringify(Object.values(THROWN_SPEC).map((s) => [s.T, Math.min(...camT.map((t) => Math.abs(t - s.T))).toFixed(2)])));
const pincerNear = camT.filter((t) => Math.abs(t - 16.4) <= 0.36);
ok(pincerNear.some((t) => t < 16.4) && pincerNear.some((t) => t > 16.4), 'I9 同刻夹击 16.4s 前后各有切点（夹击前压/接触结果），接触镜不是长镜头漏拍', JSON.stringify(pincerNear));

const subs = (preset.subtitles || []).slice().sort((a, b) => a.time - b.time);
const trackIds = new Set((parsed.characters || []).map((c) => c.id));
let subBad = 0; const subProblems = [];
for (let i = 0; i < subs.length; i++) {
  const end = Number(subs[i].time) + Number(subs[i].duration || 0);
  if (i + 1 < subs.length && end > Number(subs[i + 1].time) + 1e-6) { subBad++; subProblems.push(`overlap ${subs[i].time}→${end.toFixed(2)}>${subs[i + 1].time}`); }
  if (end > CFG.duration + 1e-6 || Number(subs[i].time) < 0.3) { subBad++; subProblems.push(`span ${subs[i].time}`); }
  if (!subs[i].speakerId || !trackIds.has(subs[i].speakerId) || !subs[i].text) { subBad++; subProblems.push(`speaker ${subs[i].time}`); }
}
ok(subs.length === CFG.subs && subBad === 0, `I10 ${CFG.subs} 条字幕互不重叠、全部带合法 speakerId 且不压片头/片尾`, JSON.stringify(subProblems));
const usedSpeakers = new Set(subs.map((s) => s.speakerId).filter(Boolean));
ok(usedSpeakers.size === 3, 'I11 字幕对白由三位角色共同分担（A/B/C 全开口）', JSON.stringify([...usedSpeakers]));

const effects = parsed.effects || [];
const sparkWanted = (e) => e.type === 'spark' && e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
const wantSparkTimes = [6.8, 9.6, 13.6, 16.4, 19.6, 27.5, 35.15];
const sparkTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
ok(effects.length === CFG.sparks && effects.every(sparkWanted), `I12 ${CFG.sparks} 簇火花全部为 WP37 参数（count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst）`, `n=${effects.length}`);
ok(sparkTimes.length === wantSparkTimes.length && sparkTimes.every((t, i) => Math.abs(t - wantSparkTimes[i]) <= 0.011),
  'I13 火花时刻集合 = 6.8/9.6/13.6/16.4/19.6/27.5/35.15（近战接触 5 拍 + 夹击 1 簇 + 投掷对撞 2 拍；横扫落空 11.2 不放火花）', JSON.stringify(sparkTimes));
const sortedEffects = effects.slice().sort((a, b) => a.time - b.time);
let midOk = 0, yOk = 0, sparkIdOk = 0; const midMiss = [];
const SPARK_RELS = ['dag_rel_01', 'dag_rel_02', 'dag_rel_04', 'dag_rel_05', 'dag_rel_07', 'dag_rel_10', 'dag_rel_12'];
const contactTimeOf = (rel) => isThrownRel(rel) ? THROWN_SPEC[rel.id].T : resolveNodeCombatTiming(refOf(rel.defenseNid).node, 'defense').contactAt;
for (let i = 0; i < sortedEffects.length; i++) {
  const fx = sortedEffects[i]; const t = Number(fx.time);
  const rel = rels.find((r) => SPARK_RELS.includes(r.id) && Math.abs(contactTimeOf(r) - t) <= 0.011);
  if (fx.id === `fx_spark_${i + 1}`) sparkIdOk++;
  if (!rel) { midMiss.push(`${fx.id}:noRel`); continue; }
  const e = edgeByRel.get(rel.id);
  const m = measureEdge(e, t);
  if (m && Array.isArray(fx.position) && fx.position[1] === 17.05) yOk++;
  if (m && Math.hypot(fx.position[0] - m.mid.x, fx.position[2] - m.mid.z) <= 0.25) midOk++; else midMiss.push(`${fx.id}@${t} d=${m ? Math.hypot(fx.position[0] - m.mid.x, fx.position[2] - m.mid.z).toFixed(3) : 'x'}`);
}
ok(midOk === sortedEffects.length && yOk === sortedEffects.length, `I14 每簇火花 xz 落在实测（含 W10 偏移）交手中点 0.25m 内、y=17.05 非地面哨兵`, midMiss.join(' '));
ok(sparkIdOk === sortedEffects.length, `I15 火花 id 按时间顺序稳定编号 fx_spark_1..${sortedEffects.length}`);

const deps = parsed.dependencies || [];
const depBad = deps.filter((d) => {
  const fromTr = (parsed.characters || []).find((c) => c.id === d.fromChar);
  const toTr = (parsed.characters || []).find((c) => c.id === d.toChar);
  if (!fromTr || !toTr) return true;
  const fromAct = (fromTr.actions || []).find((a) => Math.abs(Number(a.time) - Number(d.fromTime)) < 0.02 && a.type === 'stagger');
  const toAct = (toTr.actions || []).find((a) => Math.abs(Number(a.time) - Number(d.toTime)) < 0.02 && a.type === 'lie_down');
  return !((d.on === 'onComplete' || d.on === 'complete') && Number(d.delay) >= 0 && Number(d.delay) <= 0.5 && fromAct && toAct);
});
ok(deps.length === 1 && depBad.length === 0 && deps[0].fromChar === 'B' && deps[0].toChar === 'B' && Math.abs(deps[0].fromTime - 35.83) < 0.01 && Math.abs(deps[0].toTime - 36.763) < 0.01,
  'I16 含 1 条 [依赖] 护栏：B stagger 35.83 onComplete + delay 0.1 → lie_down 36.763（力竭跪倒不起），起止动作存在且对齐', JSON.stringify(deps));
const sbLines = preset.storyboard.split('\n').filter((ln) => ln.includes('镜头'));
ok(sbLines.length === CFG.cams + 1 && new RegExp(`（${CFG.cams}\\s*镜`).test(preset.storyboard),
  `I17 分镜文本 ${CFG.cams} 条镜头行 + 1 行标题，与 camera 数一致`, `${sbLines.length} lines :: ${preset.storyboard.split('\n')[0]}`);

console.log('[J] 换导隔离 / 旧预设回归');
const pSeq = createHeadlessCutPlayer().player;
const pb = createHeadlessCutPlayer().player;
const gladiator = await loadPreset('arenaFinale30');
pb.applyMacroTextPreservingScheduling(gladiator.macro, {});
pb.applyCombatRelationsFromProposal(gladiator.combatRelations, { autoPairFallback: false });
const gEdges = pb._w10Combat?.edges || [];
pSeq.applyMacroTextPreservingScheduling(text, {});
pSeq.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const dEdges = pSeq._w10Combat?.edges || [];
ok(gEdges.length === 10 && dEdges.length === CFG.relations && dEdges.every((e) => !String(e.metadata?.relationId || '').startsWith('glad_rel')),
  'J1 换导隔离：先载《沙场终局》（10 边）再载《雪岭飞刃》只剩本片 12 条边，无旧关系残留', JSON.stringify({ g: gEdges.length, d: dEdges.length }));
const bride = await loadPreset('cliffDuel25');
const phantom = await loadPreset('corridorAmbush35');
ok(bride === CLIFF_DUEL_25 && gladiator === ARENA_FINALE_30 && phantom === CORRIDOR_AMBUSH_35
  && bride.macro === macroToLanguage(bride) && phantom.id === 'corridor_ambush_35',
  'J2 旧三 weapon 预设（bride/gladiator/phantom）仍可 loadPreset 且与 macro-system 同源、macro 自洽');
const weaponReg = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
ok(['cliffDuel25', 'arenaFinale30', 'corridorAmbush35', 'snowRidge40'].every((k) => weaponReg.some((p) => p.id === k)) && weaponReg.length === 12,
  'J3 PRESET_REGISTRY 场景预设两组共 12 个且含首片 + 旧两片 + 本片', JSON.stringify(weaponReg.map((p) => p.id)));

console.log(`\nP-w46-seq02-presets: ${pass}/${fail}`);
console.log(JSON.stringify({ judgment: 'P-w46-seq02-presets', passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);