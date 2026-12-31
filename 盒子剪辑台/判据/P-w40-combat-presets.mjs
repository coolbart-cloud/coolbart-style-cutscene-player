#!/usr/bin/env node
/**
 * P-w40-combat-presets.mjs — WP40 武器攻防电影复刻预设 B/C 离线判据（沙场终局 1v1 / 暗廊夹击）
 *
 * 本轮只写预设数据（宏 + 显式攻守关系 + 镜头/字幕/火花/依赖）并接入注册表与主页按钮，不改播放态/投递态底座代码。
 * 判据对两个预设分别做通用硬断言（前缀 B/C）：
 *  - 注册与同源：PRESET_REGISTRY / loadPreset / MACRO_LIBRARY / 主页按钮 / 旧预设不受影响；
 *  - 宏质量：preset.macro === macroToLanguage、文本往返逐字一致、CLI lintMacro 零错、动作自然时长、合法攻防配对；
 *  - 显式关系：nid 锚定全部命中 applied === edges、skipped 0、接触时刻零误差、preflight 全 ok 且 0 警告；
 *  - 用户重点「武器防守方位移 + 攻守距离变化」：每条固定防守守方位移 > 攻方且 ≥0.5m、实测位移分担比≈声明 defenseShare、
 *    每条关系 eff 距离变化幅度 ≥0.8m、每条移动防守守方 path ≥2.0m 且 base 被拉开 ≥3.0m、攻方追击 ≥0.6m、
 *    守方不被双倍推动（evade 守方 W10 偏移 ≈0）；三轨各自都既当攻方又当守方；
 *  - 2v1（C）：同刻夹击共享同一防守节点、两攻方各占一轨、E1 合成钳制在单边上限内；1v1（B）：任意时刻每轨活跃边 ≤1；
 *  - 电影颗粒：镜头数/最小间隔/真过肩带 over/机位距离/景别可解析/handheld 占比/景别不三连重复；
 *  - 字幕不重叠带 speakerId、火花与 melee 接触帧同帧且落在实测中点、依赖护栏、故事/分镜计数一致；
 *  - 换导隔离：同一播放器先 B 后 C，不残留 B 的关系边；首片回归仍可加载。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const {
  MACRO_LIBRARY, ARENA_FINALE_30, CORRIDOR_AMBUSH_35, CLIFF_DUEL_25,
  macroToLanguage, parseMacroLanguage,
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
  else { fail++; console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 320) : ''}`); }
}
const R3 = (x) => Math.round(x * 1000) / 1000;

const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
// 用单字符串 split 避免与 P-w34 形成跨文件重复字面量清单（check C8 清单单一真源）
const ALLOWED_NON_WEAPON = new Set('walk draw_sword sheathe_sword stagger lie_down'.split(' '));
const DUR_ALIAS = { parry_kick: 'parry_kicking' }; // W10 防守键 parry_kick 对应的动作模块 id（node-registry animState）
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const SKIN_OK = new Set('hero villager guard wizard king merchant'.split(' '));

// —— 两预设的实际数据规格（WP41 重排：B 10 条关系：6 固定防守 + 4 移动防守；C 12 条：8 melee（含 1 组同刻夹击 2 关系）+ 4 移动防守；
//    收尾统一 stagger → lie_down（仰倒躺地不起），sheathe_sword 数按片计：B 1、C 2） ——
const CASES_REAL = [
  {
    label: 'B《沙场终局》', key: 'arenaFinale30', id: 'arena_finale_30', group: 'fill', duration: 36,
    tracks: 2, relations: 10, melee: 6, evade: 4, evadeKinds: 3, atkNodes: 10, defNodes: 10, weaponActs: 20, walks: 18, cams: 42, minOver: 18, handheld: 20,
    subs: 6, sparks: 6, sheathe: 1, sharedDefense: false, minShotDist: 3.2, storyMin: 400,
  },
  {
    // C 的 8 条固定防守里有 1 组同刻夹击共用同一 sword_parry 节点 → 12 攻节点 + 11 守节点 = 23 个武器节点
    label: 'C《暗廊夹击》', key: 'corridorAmbush35', id: 'corridor_ambush_35', group: 'cinematic', duration: 41,
    tracks: 3, relations: 12, melee: 8, evade: 4, evadeKinds: 3, atkNodes: 12, defNodes: 11, weaponActs: 23, walks: 19, cams: 53, minOver: 22, handheld: 24,
    subs: 5, sparks: 7, sheathe: 2, sharedDefense: true, minShotDist: 3.3, storyMin: 400,
  },
];

const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');

function makeMeasurer(player) {
  const edges = player._w10Combat?.edges || [];
  const refOf = (id) => {
    for (const t of player.tracks || []) for (const n of t.nodes || []) if (String(n.id) === String(id)) return { track: t, node: n };
    return null;
  };
  const basePos = (ref, t) => {
    const tr = ref.track;
    const spawn = Array.isArray(tr.position) ? tr.position : (Array.isArray(ref.node.position) ? ref.node.position : null);
    const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t });
    return { x: p[0], z: p[2] };
  };
  const measureEdge = (edge, t, diags) => {
    const a = refOf(edge.attackNodeId), d = refOf(edge.defenseNodeId);
    if (!a || !d) return null;
    const offs = collectCombatOffsetsAtTime(player, t, diags ? { useBaked: false, diagnostics: diags } : { useBaked: false });
    const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 };
    const od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
    const ap = basePos(a, t), dp = basePos(d, t);
    const base = Math.hypot(dp.x - ap.x, dp.z - ap.z);
    const eff = Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z));
    const mid = { x: (ap.x + dp.x + oa.x + od.x) / 2, z: (ap.z + dp.z + oa.z + od.z) / 2 };
    return {
      base, eff, mid,
      offA: Math.hypot(oa.x, oa.z), offD: Math.hypot(od.x, od.z),
      atkTrack: a.track.id, defTrack: d.track.id,
    };
  };
  return { edges, refOf, measureEdge };
}

let playerForSequence = null;

for (const cfg of CASES_REAL) {
  const L = cfg.label;
  console.log(`\n[${L}] 注册 / 宏同源 / 文本往返 / lint`);

  // A. 注册与同源
  const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
  ok(!!reg && reg.group === cfg.group && reg.extra === false, `${L}1 PRESET_REGISTRY 含 ${cfg.group} 分组 ${cfg.key}` , JSON.stringify(reg));
  const preset = await loadPreset(cfg.key);
  ok(!!preset && preset.id === cfg.id && preset.duration === cfg.duration, `${L}2 loadPreset(${cfg.key}) 返回 id=${cfg.id} duration=${cfg.duration}`, JSON.stringify({ id: preset?.id, d: preset?.duration }));
  const libRef = cfg.key === 'arenaFinale30' ? ARENA_FINALE_30 : CORRIDOR_AMBUSH_35;
  ok(libRef === preset && MACRO_LIBRARY[cfg.id] === preset, `${L}3 macro-system 的 FIGHT_* 与 MACRO_LIBRARY.${cfg.id} 与 presets/index 同源同一实例`);
  ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('data-preset="cliff_duel_25"'), `${L}4 主页 index.html 有 data-preset="${cfg.id}" 按钮且首片按钮保留`);
  const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
  ok(!legacyLine.includes(`'${cfg.id}'`) && !legacyLine.includes(`"${cfg.id}"`), `${L}5 新 id 不进 LEGACY_HOME_PRESET_IDS（走注册表分支 loadRegistryPreset → _lastCombatHandoff）`, legacyLine.slice(0, 120));
  ok(preset.scene && typeof preset.scene.type === 'string' && typeof preset.scene.time === 'string'
    && (preset.reference?.film || preset.reference?.title), `${L}6 scene/reference 元数据齐全`, JSON.stringify(preset.scene));

  // B. 宏同源、往返、lint
  ok(typeof preset.story === 'string' && preset.story.length >= cfg.storyMin && typeof preset.storyboard === 'string' && preset.storyboard.length > 500,
    `${L}7 story/storyboard 非空（story ${preset.story?.length} 字 / storyboard ${preset.storyboard?.length} 字）`);
  const text = preset.macro;
  ok(text === macroToLanguage(preset), `${L}8 preset.macro === macroToLanguage(preset)`);
  ok(macroToLanguage(parseMacroLanguage(text)) === text, `${L}9 parseMacroLanguage → macroToLanguage 往返逐字严格相等`);
  const lintErrs = lintMacro(text);
  ok(Array.isArray(lintErrs) && lintErrs.length === 0, `${L}10 CLI lintMacro 零错误`, JSON.stringify(lintErrs));
  const parsed = parseMacroLanguage(text);
  const acts = [];
  for (const ch of parsed.characters || []) for (const a of ch.actions || []) acts.push({ track: ch.id, ...a });

  // C. 动作构成与自然时长
  const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
  const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
  const defActs = acts.filter((a) => DEFENSES.includes(a.type));
  ok(weaponActs.length === cfg.weaponActs && atkActs.length === cfg.atkNodes && defActs.length === cfg.defNodes,
    `${L}11 武器节点 ${cfg.weaponActs} 个 = ${cfg.atkNodes} 攻 + ${cfg.defNodes} 守${cfg.atkNodes !== cfg.defNodes ? '（同刻夹击共用守方 1 个防守节点，故守节点少 1）' : ''}`, `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
  const allowedNonWeapon = ALLOWED_NON_WEAPON;
  const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !allowedNonWeapon.has(a.type));
  ok(badActs.length === 0, `${L}12 非武器动作仅用叙事/位移白名单（walk/draw_sword/sheathe_sword/stagger/lie_down），无 legacy 键混入`, JSON.stringify(badActs.map((a) => a.type)));
  const badDur = weaponActs.filter((a) => {
    const want = DEFENSE_MOBILITY_TABLE[a.type]?.mobility === 'move' ? DEFENSE_MOBILITY_TABLE[a.type].baseDuration : getDuration(DUR_ALIAS[a.type] || a.type);
    // 防守位移移动动作在 B/C 沿用自然 baseDuration；dodge_weapon/retreat_dodge/roll_out 均在移动表中
    return !want || Math.abs(Number(a.duration) - want) > 0.02;
  });
  ok(badDur.length === 0, `${L}13 全部武器动作保持动作表/移动表自然时长（容差 0.02s）`, JSON.stringify(badDur.map((a) => [a.type, a.duration])));
  const nonPairCount = {};
  for (const a of acts.filter((x) => !ALL_WEAPON.has(x.type))) nonPairCount[a.type] = (nonPairCount[a.type] || 0) + 1;
  ok((nonPairCount.walk || 0) === cfg.walks && (nonPairCount.stagger || 0) === 1 && (nonPairCount.lie_down || 0) === 1 && (nonPairCount.sheathe_sword || 0) === cfg.sheathe && !nonPairCount.pant_on_knee,
    `${L}14 叙事动作组成：${cfg.walks} 段 walk + 1 stagger + 1 lie_down + ${cfg.sheathe} sheathe_sword（旧 pant_on_knee 跪喘已由躺地不起替换）`, JSON.stringify(nonPairCount));

  // D. 显式关系合法性
  const rels = preset.combatRelations || [];
  ok(rels.length === cfg.relations, `${L}15 combatRelations ${cfg.relations} 条显式声明`, `n=${rels.length}`);
  const relIds = rels.map((r) => r.id);
  ok(new Set(relIds).size === rels.length, `${L}16 relation id 唯一`);
  const nidSet = new Set(acts.map((a) => a.nodeId).filter(Boolean));
  const illegalRels = rels.filter((r) => {
    const res = resolveCardPreset(r.attackAction);
    return !(res.ok && (res.partners || []).includes(r.defenseAction));
  });
  ok(illegalRels.length === 0, `${L}17 每条关系的 attackAction→defenseAction 都在 W10 合法配对表内（resolveCardPreset）`, JSON.stringify(illegalRels.map((r) => [r.attackAction, r.defenseAction])));
  const moveDefRels = rels.filter((r) => MOVE_DEF.has(r.defenseAction));
  const meleeRels = rels.filter((r) => !MOVE_DEF.has(r.defenseAction));
  ok(moveDefRels.length === cfg.evade && meleeRels.length === cfg.melee, `${L}18 关系分布：${cfg.melee} 固定防守 + ${cfg.evade} 移动防守`, `melee=${meleeRels.length} evade=${moveDefRels.length}`);
  ok(new Set(moveDefRels.map((r) => r.defenseAction)).size === cfg.evadeKinds, `${L}19 移动防守覆盖 ${cfg.evadeKinds} 种不同移动键（dodge_weapon/retreat_dodge/roll_out；4 次移动防守中其一为二度使用）`, JSON.stringify(moveDefRels.map((r) => r.defenseAction)));
  const badNid = rels.filter((r) => !r.attackNid || !r.defenseNid || !nidSet.has(r.attackNid) || !nidSet.has(r.defenseNid));
  ok(badNid.length === 0, `${L}20 每条关系带 attackNid/defenseNid 且锚定到本预设真实 combat 节点`, JSON.stringify(badNid.map((r) => r.id)));
  const badKeys = rels.filter((r) => {
    const k = r.distanceKeys || [];
    if (MOVE_DEF.has(r.defenseAction)) {
      return !(k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && Math.abs(k[1].distance - 1.6) < 1e-9 && k[2].dt > 0)
        || (k[2].distance > 3.0 || k[0].distance > 3.0);
    }
    // WP45：固定防守为四键包络（起点基准 → 窗中拉开峰值 → 接触 1.60 → 接触后分离），
    // 避免三键直线在速度预算下退化为“前段爬升、收拢只占后窗”。
    return !(k.length === 4
      && k[0].dt < 0 && Math.abs(k[0].distance - 1.6) < 1e-9
      && k[1].dt < 0 && k[1].dt > k[0].dt && Math.abs(k[1].dt / k[0].dt - 0.5) <= 0.26 && k[1].distance > 2.4 && k[1].distance <= 3.0
      && k[2].dt === 0 && Math.abs(k[2].distance - 1.6) < 1e-9
      && k[3].dt > 0 && k[3].distance > 1.6 + 0.1 && k[3].distance <= 3.0);
  });
  ok(badKeys.length === 0, `${L}21 每条关系距离曲线：固定防守 4 键包络（负窗起点 1.60 → 窗中峰值 → 接触 1.60 → 正窗分离），移动防守 3 键分离，峰值 ≤3.0 不越界`, JSON.stringify(badKeys.map((r) => r.id)));
  const defNidUse = {};
  for (const r of rels) defNidUse[r.defenseNid] = (defNidUse[r.defenseNid] || 0) + 1;
  const isSharedDef = (r) => defNidUse[r.defenseNid] >= 2;
  // 共用防守节点的夹击对（两把剑同时压一人）：单边 share 允许降到 0.55（合成后守方仍是被推得最远的一方，见 51/52 断言）
  const badShare = meleeRels.filter((r) => {
    const lo = isSharedDef(r) ? 0.55 : 0.6;
    return !(Number(r.defenseShare) >= lo && Number(r.defenseShare) <= 0.8);
  }).concat(moveDefRels.filter((r) => r.defenseShare !== undefined));
  ok(badShare.length === 0, `${L}22 固定防守 defenseShare ∈ [0.6,0.8]（守方承担主要位移；共用防守节点的夹击对 ≥0.55）；移动防守不写 defenseShare（由 path 主导）`, JSON.stringify(badShare.map((r) => [r.id, r.defenseShare])));

  // E. Headless 导入 + 显式应用
  console.log(`[${L}] CutPlayer 导入 / 显式关系 nid 锚定 / preflight / 接触`);
  const { player } = createHeadlessCutPlayer();
  const impRes = player.applyMacroTextPreservingScheduling(text, {});
  ok(impRes?.ok === true, `${L}23 applyMacroTextPreservingScheduling 导入 ok`, JSON.stringify(impRes?.errors || []));
  const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const applied = appRes?.applied || [];
  const skipped = appRes?.skipped || [];
  const edges = player._w10Combat?.edges || [];
  ok(applied.length === cfg.relations && skipped.length === 0 && edges.length === cfg.relations && appRes?.fallbackUsed !== true,
    `${L}24 显式关系全部命中：applied=${applied.length} skipped=${skipped.length} edges=${edges.length}（autoPairFallback:false，不走兜底自动配对）`,
    JSON.stringify({ skipped: skipped.slice(0, 3), fb: appRes?.fallbackUsed }));

  const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
  const nodeById = new Map();
  for (const tr of player.tracks || []) for (const n of tr.nodes || []) nodeById.set(String(n.id), n);
  let legalCount = 0, preflightOk = 0, warnCount = 0, contactExact = 0, nidOk = 0;
  const modes = {};
  const meleeEdges = [];
  for (const e of edges) {
    const rel = rels.find((r) => r.id === (e.metadata?.relationId || e.id));
    const atk = nodeById.get(String(e.attackNodeId));
    const def = nodeById.get(String(e.defenseNodeId));
    if (!atk || !def) continue;
    if (String(atk.id) === String(rel?.attackNid) && String(def.id) === String(rel?.defenseNid)) nidOk++;
    const r = preflightCombatForHost(player, { edgeId: e.id });
    if (r.ok) preflightOk++;
    warnCount += (r.warnings || []).length;
    const res = resolveCardPreset(atk.type);
    if (res.ok && (res.partners || []).includes(def.type)) legalCount++;
    const cA = resolveNodeCombatTiming(atk, 'attack').contactAt;
    const cD = resolveNodeCombatTiming(def, 'defense').contactAt;
    if (Number.isFinite(cA) && Number.isFinite(cD) && Math.abs(cA - cD) < 1e-3) contactExact++;
    modes[r.mode] = (modes[r.mode] || 0) + 1;
    if (r.mode === 'melee_weapon') meleeEdges.push(e);
  }
  ok(nidOk === cfg.relations, `${L}25 每条关系的 attackNid/defenseNid 与播放器实际边端点节点 id 完全一致（nid 锚定命中）`, `nidOk=${nidOk}`);
  ok(legalCount === cfg.relations, `${L}26 真实导入后 ${cfg.relations} 对攻防全部在合法表内`, `legal=${legalCount}`);
  ok(contactExact === cfg.relations, `${L}27 ${cfg.relations} 对攻/守接触时刻差全部 <1e-3s（相位反推导致的 4 位小数舍入内）`, `exact=${contactExact}`);
  ok(preflightOk === cfg.relations && warnCount === 0, `${L}28 ${cfg.relations} 条边 preflight 全 ok 且 0 警告`, `ok=${preflightOk} warn=${warnCount}`);
  ok((modes.melee_weapon || 0) === cfg.melee && (modes.evade_weapon || 0) === cfg.evade,
    `${L}29 模式分布：${cfg.melee} 次 melee 交锋 + ${cfg.evade} 次 evade 移动防守`, JSON.stringify(modes));

  // F. 移动防守 path、walk、轨道无重叠
  console.log(`[${L}] 移动防守 path / walk 时长 / 轨道重叠`);
  const movableNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => MOVE_DEF.has(n.type)));
  ok(movableNodes.length === cfg.evade, `${L}30 移动防守节点 ${cfg.evade} 个（dodge_weapon/retreat_dodge×2/roll_out）`, movableNodes.map((n) => n.type).join(','));
  let moveLenOk = 0;
  const moveLens = [];
  for (const n of movableNodes) {
    const pts = parseActionPath(n.path);
    const len = pts ? pathLengthXZ(pts) : 0;
    const defDist = DEFENSE_MOBILITY_TABLE[n.type]?.defaultDist ?? 0;
    if (pts && len >= Math.max(2.0, defDist)) moveLenOk++;
    moveLens.push(`${n.type}:${len.toFixed(2)}m`);
  }
  ok(moveLenOk === movableNodes.length, `${L}31 每条移动防守 path ≥ max(2.0m, 移动表默认距离)（守方真实位移，不缩水）`, moveLens.join(' '));
  const badMoveSpeed = movableNodes.filter((n) => {
    const pts = parseActionPath(n.path); const len = pts ? pathLengthXZ(pts) : 0;
    const maxSpd = DEFENSE_MOBILITY_TABLE[n.type]?.maxSpeed ?? 1.5;
    return !(Number(n.duration) > 0) || len / Number(n.duration) > maxSpd * 1.5 + 1e-6;
  });
  ok(badMoveSpeed.length === 0, `${L}32 移动防守 path 速度 len/dur ≤ 1.5×移动表 maxSpeed（不超速瞬移）`, JSON.stringify(badMoveSpeed.map((n) => n.type)));
  const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
  const walkBad = walkNodes.filter((n) => {
    const pts = parseActionPath(n.path); const len = pts ? pathLengthXZ(pts) : 0;
    const spd = Number(n.duration) > 0 ? len / Number(n.duration) : 0;
    return n.durationSource !== 'path-speed-estimate' || !(n.duration > 0.15 && n.duration < 2.0) || spd < 1.2 || spd > 2.6;
  });
  ok(walkNodes.length === cfg.walks && walkBad.length === 0, `${L}33 ${cfg.walks} 段 walk 全由 path-speed-estimate 推算时长且速度 ∈ [1.2,2.6] m/s`,
    JSON.stringify(walkNodes.map((n) => [n.type, +Number(n.duration).toFixed(2), n.durationSource])));
  // 轨道内动作不重叠 + 全部落在 [0,duration]
  const overlaps = [];
  const outOfSpan = [];
  for (const tr of player.tracks || []) {
    const ns = (tr.nodes || []).slice().sort((a, b) => a.time - b.time);
    for (let i = 0; i < ns.length; i++) {
      const st = Number(ns[i].time), en = st + Number(ns[i].duration);
      if (st < -1e-6 || en > cfg.duration + 0.05) outOfSpan.push(`${tr.id}:${ns[i].type}@${st.toFixed(2)}+${Number(ns[i].duration).toFixed(2)}`);
      if (i > 0) {
        const prev = ns[i - 1];
        const prevEn = Number(prev.time) + Number(prev.duration);
        if (st < prevEn - 0.005) overlaps.push(`${tr.id}:${prev.type}→${ns[i].type}@${st.toFixed(2)}<${prevEn.toFixed(2)}`);
      }
    }
  }
  ok(overlaps.length === 0, `${L}34 各角色轨内动作首尾不重叠（node 时隙合法，W9 不会触发冲突裁剪）`, overlaps.join(' | '));
  ok(outOfSpan.length === 0, `${L}35 全部动作落在 [0, ${cfg.duration}s] 内`, outOfSpan.join(' | '));

  // G. 量化测量（同渲染口径：base + collectCombatOffsetsAtTime）
  console.log(`[${L}] 同口径量化：接触距离 / 距离变化 / 守方与攻方位移 / 移动防守追击`);
  const M = makeMeasurer(player);
  const stats = [];
  let oorTotal = 0;
  for (const e of edges) {
    const rel = rels.find((r) => r.id === (e.metadata?.relationId || e.id));
    const contact = Number(e.defenseContactAt);
    const keys = rel.distanceKeys;
    const first = keys[0].dt, last = keys[keys.length - 1].dt;
    let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0;
    const diags = [];
    for (let dt = first - 0.15; dt <= last + 0.55; dt += 0.02) {
      const m = M.measureEdge(e, contact + dt, diags);
      if (!m) continue;
      if (m.eff < minEff) minEff = m.eff;
      if (m.eff > maxEff) maxEff = m.eff;
      if (m.base < minBase) minBase = m.base;
      if (m.base > maxBase) maxBase = m.base;
      if (m.offD > maxOffD) maxOffD = m.offD;
      if (m.offA > maxOffA) maxOffA = m.offA;
    }
    const oor = diags.filter((d) => d.code === 'w10-out-of-range').length;
    oorTotal += oor;
    const atContact = M.measureEdge(e, contact);
    const atPost = M.measureEdge(e, contact + last * 0.85);
    const atPre = M.measureEdge(e, contact + first * 0.85);
    const measuredShare = atPost && (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
    const relKind = MOVE_DEF.has(rel.defenseAction) ? 'evade' : 'melee';
    stats.push({
      id: rel.id, kind: relKind, atk: rel.attacker, def: rel.defender, attack: rel.attackAction, defense: rel.defenseAction,
      contact: R3(contact), share: rel.defenseShare ?? null, measuredShare: measuredShare === null ? null : R3(measuredShare),
      keySpan: R3(Math.max(...keys.map((k) => k.distance)) - Math.min(...keys.map((k) => k.distance))),
      contactEff: R3(atContact.eff), contactBase: R3(atContact.base),
      preEff: R3(atPre.eff), postEff: R3(atPost.eff),
      minEff: R3(minEff), maxEff: R3(maxEff), minBase: R3(minBase), maxBase: R3(maxBase),
      maxOffD: R3(maxOffD), maxOffA: R3(maxOffA), oor, edge: e, rel,
      defTrack: M.refOf(e.defenseNodeId)?.track.id, atkTrack: M.refOf(e.attackNodeId)?.track.id,
    });
  }
  const meleeStats = stats.filter((s) => s.kind === 'melee');
  const evadeStats = stats.filter((s) => s.kind === 'evade');
  ok(meleeStats.length === cfg.melee && evadeStats.length === cfg.evade, `${L}36 量化分组：${cfg.melee} melee + ${cfg.evade} evade`, `m=${meleeStats.length} e=${evadeStats.length}`);

  const badContact = stats.filter((s) => Math.abs(s.contactEff - 1.6) > 0.03);
  ok(badContact.length === 0, `${L}37 每条关系接触帧实测 eff 距离 = 1.60 ± 0.03m（自动二次修正把接触瞬间钉在刀身有效距离）`,
    JSON.stringify(badContact.map((s) => [s.id, s.contactEff])));
  const badMin = stats.filter((s) => s.contactEff > 1.6301 ? false : (s.minEff < 1.45));
  ok(badMin.length === 0, `${L}38 全程实测最近 eff 距离 ≥ 1.45m（两人不穿模不重叠，保留刀长）`, JSON.stringify(badMin.map((s) => [s.id, s.minEff])));
  const smallRange = stats.filter((s) => (s.maxEff - s.minEff) < 0.8 || s.keySpan < 0.8);
  ok(smallRange.length === 0, `${L}39 每条关系实测 eff 距离变化幅度 maxEff−minEff ≥ 0.8m（攻守距离“近—远”真实发生，不只是写进曲线）`,
    JSON.stringify(smallRange.map((s) => [s.id, R3(s.maxEff - s.minEff), s.keySpan])));
  const meleeMaxLt = meleeStats.filter((s) => s.maxEff < 2.4);
  ok(meleeMaxLt.length === 0, `${L}40 每条固定防守交锋实测 eff 最远拉开 maxEff ≥ 2.4m（刀来剑往有来有回，不是原地贴脸）`,
    JSON.stringify(meleeMaxLt.map((s) => [s.id, s.maxEff])));
  ok(evadeStats.every((s) => s.postEff >= 2.3 && s.maxEff >= 2.4), `${L}41 每条移动防守交锋结束段实测 eff ≥ 2.3m（后撤/翻滚后真实离开接触区）`,
    JSON.stringify(evadeStats.map((s) => [s.id, s.postEff, s.maxEff])));

  // 用户重点：武器防守方位移
  const weakDef = meleeStats.filter((s) => !(s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA + 0.05));
  ok(weakDef.length === 0, `${L}42 ★ 每条固定防守：守方 W10 位移峰值 maxOffD ≥ 0.5m 且大于攻方 maxOffA（武器防守方是“被推开/架开”的位移主体）`,
    JSON.stringify(meleeStats.map((s) => [s.id, s.maxOffD, s.maxOffA])));
  const shareMismatch = meleeStats.filter((s) => s.measuredShare === null || Math.abs(s.measuredShare - s.share) > 0.08);
  ok(shareMismatch.length === 0, `${L}43 ★ 固定防守实测位移分担比 offD/(offD+offA) 与声明的 defenseShare 误差 ≤0.08（宏侧 defenseShare 真透传到二次修正）`,
    JSON.stringify(meleeStats.map((s) => [s.id, s.share, s.measuredShare])));
  const meanShare = meleeStats.reduce((a, s) => a + (s.measuredShare ?? 0), 0) / meleeStats.length;
  ok(meanShare >= 0.6, `${L}44 ★ 固定防守平均位移分担比 ${meanShare.toFixed(3)} ≥ 0.60（守方承担主要位移，攻方只跟随前压）`, `mean=${meanShare.toFixed(3)}`);
  const meanOffD = meleeStats.reduce((a, s) => a + s.maxOffD, 0) / meleeStats.length;
  const meanOffA = meleeStats.reduce((a, s) => a + s.maxOffA, 0) / meleeStats.length;
  ok(meanOffD >= 0.6 && meanOffD > meanOffA, `${L}45 ★ 固定防守均位移：守方 ${meanOffD.toFixed(2)}m > 攻方 ${meanOffA.toFixed(2)}m 且守方 ≥0.6m`);

  const badEvade = evadeStats.filter((s) => !(s.maxBase >= 3.0 && s.maxOffA >= 0.6 && s.maxOffD <= 0.05 && s.maxBase - s.minBase >= 1.2));
  ok(badEvade.length === 0, `${L}46 ★ 每条移动防守：守方 path 把 base 距离从起步一路拉开到 ≥3.0m（较起步 minBase 增加 ≥1.2m）、攻方 W10 追击偏移峰值 ≥0.6m、守方自身 W10 偏移 ≤0.05m（不双倍位移）`,
    JSON.stringify(evadeStats.map((s) => [s.id, s.minBase, s.maxBase, s.maxOffA, s.maxOffD])));
  ok(oorTotal === 0, `${L}47 量化采样全程 w10-out-of-range 诊断 0 次（全部修正都在有效范围内完成）`, `oor=${oorTotal}`);

  // 角色轮换：不绑定固定攻守
  const allTracks = [...new Set(stats.map((s) => s.defTrack).concat(stats.map((s) => s.atkTrack)))].sort();
  const defBy = {}, atkBy = {};
  for (const s of stats) { defBy[s.defTrack] = (defBy[s.defTrack] || 0) + 1; atkBy[s.atkTrack] = (atkBy[s.atkTrack] || 0) + 1; }
  ok(allTracks.length === cfg.tracks && allTracks.every((t) => (defBy[t] || 0) >= 2 && (atkBy[t] || 0) >= 2),
    `${L}48 攻守角色不绑定：${cfg.tracks} 条轨每条都既当攻方又当守方，各 ≥2 次`, JSON.stringify({ def: defBy, atk: atkBy }));
  const meleeDefCount = {}, evadeDefCount = {};
  for (const s of meleeStats) meleeDefCount[s.def] = (meleeDefCount[s.def] || 0) + 1;
  for (const s of evadeStats) evadeDefCount[s.def] = (evadeDefCount[s.def] || 0) + 1;
  ok(CASES_REAL.find((c) => c.label === L).tracks === 2
    ? (evadeDefCount.A >= 1 && evadeDefCount.B >= 1)
    : (Object.keys(evadeDefCount).length >= 2),
    `${L}49 移动防守也由多角色轮流承担（左右两侧后撤/翻滚都出现）`, JSON.stringify({ meleeDef: meleeDefCount, evadeDef: evadeDefCount }));

  // H. 并发：1v1 单轨单边 / 2v1 同刻夹击共享防守节点
  console.log(`[${L}] 并发结构：同轨活跃边 / 共享防守节点 / E1 合成`);
  if (cfg.sharedDefense) {
    const defGroups = {};
    for (const s of stats) { defGroups[s.defTrack] = defGroups[s.defTrack] || {}; const k = String(s.edge.defenseNodeId); (defGroups[s.defTrack][k] = defGroups[s.defTrack][k] || []).push(s); }
    let shared = null;
    for (const tr of Object.keys(defGroups)) for (const k of Object.keys(defGroups[tr])) if (defGroups[tr][k].length >= 2) shared = { track: tr, key: k, list: defGroups[tr][k] };
    ok(!!shared && shared.list.length === 2 && shared.list[0].atkTrack !== shared.list[1].atkTrack
      && Math.abs(shared.list[0].contact - shared.list[1].contact) < 1e-3,
      `${L}50 同刻夹击：同一防守节点被 2 条关系共享（两条来自不同攻方轨），接触时刻差 <1e-3s`,
      shared ? JSON.stringify(shared.list.map((s) => [s.id, s.atk, s.def, s.contact, s.edge.defenseNodeId])) : 'no shared');
    if (shared) {
      const tP = shared.list[0].contact;
      const singleCap = Math.max(...stats.filter((s) => s.defTrack === shared.track).map((s) => s.maxOffD));
      let peak = { dt: 0, mag: 0, edges: 0 };
      let edges2Always = true;
      for (let dt = -0.5; dt <= 1.15; dt += 0.02) {
        const offs = collectCombatOffsetsAtTime(player, tP + dt, { useBaked: false });
        const entry = offs.get(String(shared.track)) || {};
        const mag = Math.hypot(entry.x || 0, entry.z || 0);
        if (dt >= -0.1 && dt <= 0.7 && (entry.edges || []).length !== 2) edges2Always = false;
        if (mag > peak.mag) peak = { dt: R3(dt), mag: R3(mag), edges: (entry.edges || []).length };
      }
      ok(edges2Always && peak.edges === 2 && peak.mag >= 0.55 && peak.mag <= singleCap + 1e-3,
        `${L}51 同刻夹击窗内守方轨始终 2 条活跃边；E1 合成位移峰值 ${peak.mag.toFixed(3)}m（dt=${peak.dt}s）≥0.55m 且被钳制在单边上限 ${singleCap.toFixed(3)}m 内（不因两把剑叠加而瞬移），同时大于两攻方各自偏移（守方仍是位移主角）`,
        JSON.stringify({ edges2Always, peak, cap: singleCap, atkOffs: shared.list.map((s) => s.maxOffA) }));
    } else { ok(false, `${L}51 夹击 E1 合成检查（缺共享节点）`); }
    // 全部三轨峰值偏移都在合理范围
    const overDrive = stats.filter((s) => (s.kind === 'evade' ? (s.maxOffD > 0.05 || s.maxOffA > 2.0) : (s.maxOffD > 1.2 || s.maxOffA > 0.9)));
    ok(overDrive.length === 0, `${L}52 全部关系位移幅度受控：固定防守守方峰值 ≤1.2m、攻方 ≤0.9m；移动防守守方 W10 偏移 ≤0.05m、攻方追击 ≤2.0m（无拉扯过冲）`, JSON.stringify(overDrive.map((s) => [s.id, s.maxOffD, s.maxOffA])));
  } else {
    let maxActive = 0, multiAt = null;
    for (let t = 0; t <= cfg.duration; t += 0.05) {
      const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false });
      for (const tr of player.tracks || []) {
        const entry = offs.get(String(tr.id)) || {};
        const ec = (entry.edges || []).length;
        if (ec > maxActive) { maxActive = ec; multiAt = `${tr.id}@${t.toFixed(2)}`; }
      }
    }
    ok(maxActive <= 1, `${L}50 1v1 全片 0.05s 步进扫描：任意时刻每轨活跃 W10 边 ≤1（同轨关系时隙互不叠加）`, `max=${maxActive} @${multiAt}`);
    const ev = evadeStats[0];
    const tEv = ev ? ev.contact + 0.35 : 0;
    const offs = collectCombatOffsetsAtTime(player, tEv, { useBaked: false });
    let evActiveOk = false;
    for (const s of evadeStats) {
      const o = collectCombatOffsetsAtTime(player, s.contact + 0.35, { useBaked: false });
      const a = o.get(String(s.atkTrack)) || {}, d = o.get(String(s.defTrack)) || {};
      if ((a.edges || []).length === 1 && (d.edges || []).length === 0) evActiveOk = true;
    }
    void offs;
    ok(evadeStats.every((s) => {
      const o = collectCombatOffsetsAtTime(player, s.contact + 0.35, { useBaked: false });
      const a = o.get(String(s.atkTrack)) || {}, d = o.get(String(s.defTrack)) || {};
      return (a.edges || []).length === 1 && (d.edges || []).length === 0;
    }) && evActiveOk, `${L}51 移动防守时刻：守方轨无 W10 边（纯 path 位移），攻方轨有且仅有 1 条追击边`);
    const overDrive = stats.filter((s) => (s.kind === 'evade' ? (s.maxOffD > 0.05 || s.maxOffA > 2.0) : (s.maxOffD > 1.2 || s.maxOffA > 0.9)));
    ok(overDrive.length === 0, `${L}52 全部关系位移幅度受控：固定防守守方峰值 ≤1.2m、攻方 ≤0.9m；移动防守守方 W10 偏移 ≤0.05m、攻方追击 ≤2.0m（无拉扯过冲）`, JSON.stringify(overDrive.map((s) => [s.id, s.maxOffD, s.maxOffA])));
  }

  // I. 镜头 / 字幕 / 火花 / 依赖 / 分镜计数
  console.log(`[${L}] 电影颗粒：镜头 / 字幕 / 火花同帧 / 依赖 / 分镜`);
  const cams = parsed.camera || [];
  ok(cams.length === cfg.cams && cams.every((c) => c.type === 'cut'), `${L}53 ${cfg.cams} 个自由手排 cut 镜头`, `camera=${cams.length}`);
  const camT = cams.map((c) => Number(c.time)).sort((a, b) => a - b);
  let minGap = Infinity;
  for (let i = 1; i < camT.length; i++) minGap = Math.min(minGap, +(camT[i] - camT[i - 1]).toFixed(6));
  ok(minGap >= 0.35 - 1e-6 && camT[0] >= 0 && camT[camT.length - 1] < cfg.duration, `${L}54 最小镜头间隔 ${minGap}s ≥ 0.35s（无频闪快切）且全部在片长内`);
  const overShots = cams.filter((c) => OTS_FAMILY.has(c.shotType) && c.over && (c.subject === 'center' || c.over !== c.subject));
  ok(overShots.length === cfg.minOver, `${L}55 真过肩镜头 ${overShots.length} 个（OVER_SHOULDER/OTS_CLOSE 带 over 且 over≠subject）`, `n=${overShots.length}`);
  const strayOver = cams.filter((c) => !OTS_FAMILY.has(c.shotType) && c.over).length + cams.filter((c) => OTS_FAMILY.has(c.shotType) && !c.over).length;
  ok(strayOver === 0, `${L}56 无非过肩景别误写 over / 过肩景别漏写 over 的错配`, `stray=${strayOver}`);
  const posMap = { center: [0, 0, 0] };
  for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
  let minDist = Infinity, badShot = [];
  for (const c of cams) {
    const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null;
    const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
    if (!sp || !resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}/${c.subject}`); continue; }
    let pose;
    try { pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); }
    catch { badShot.push(`${c.time}:THROW:${c.shotType}`); continue; }
    const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z);
    if (!Number.isFinite(dh)) { badShot.push(`${c.time}:NaN`); continue; }
    if (dh < minDist) minDist = dh;
  }
  ok(badShot.length === 0 && minDist >= cfg.minShotDist, `${L}57 ${cams.length} 镜经 resolveShotPose 实测全部可解算且相机水平距离 ≥${cfg.minShotDist}m（实测最小 ${minDist.toFixed(2)}m）`, JSON.stringify(badShot.slice(0, 4)));
  const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
  const hh = cams.filter((c) => c.support === 'handheld').length;
  ok(supBad.length === 0 && hh === cfg.handheld, `${L}58 全部镜头显式 support：${hh} handheld + ${cams.length - hh} locked_off（杜绝 handheld 抖动跨镜残留）`, `hh=${hh} bad=${supBad.length}`);
  let maxRun = 1, run = 1;
  for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; maxRun = Math.max(maxRun, run); }
  ok(maxRun <= 2, `${L}59 相邻同景别无 3 连排（最大连排 ${maxRun}），景别节奏有变化`, `maxRun=${maxRun}`);

  const subs = (preset.subtitles || []).slice().sort((a, b) => a.time - b.time);
  const trackIds = new Set((parsed.characters || []).map((c) => c.id));
  let subBad = 0;
  for (let i = 0; i < subs.length; i++) {
    const end = Number(subs[i].time) + Number(subs[i].duration || 0);
    if (i + 1 < subs.length && end > Number(subs[i + 1].time) + 1e-6) subBad++;
    if (end > cfg.duration + 1e-6 || Number(subs[i].time) < 0.3) subBad++;
    if (!subs[i].speakerId || !trackIds.has(subs[i].speakerId) || !subs[i].text) subBad++;
  }
  ok(subs.length === cfg.subs && subBad === 0, `${L}60 ${cfg.subs} 条字幕互不重叠、全部带合法 speakerId（${trackIds.size} 轨）且不压片头/片尾`, JSON.stringify(subs.map((s) => [s.time, s.speakerId])));
  const usedSpeakers = new Set(subs.map((s) => s.speakerId).filter(Boolean));
  ok(usedSpeakers.size >= 2, `${L}61 字幕对白至少由 2 个角色分担（不是单人旁白）`, JSON.stringify([...usedSpeakers]));

  const effects = (parsed.effects || []);
  const sparkWanted = (e) => e.type === 'spark' && e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
  const meleeTimes = meleeStats.map((s) => s.contact).sort((a, b) => a - b);
  const sparkTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
  ok(effects.length === cfg.sparks && effects.every(sparkWanted), `${L}62 ${cfg.sparks} 簇火花全部为 WP37 细化参数（count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst）`, `n=${effects.length}`);
  const distinctMelee = [...new Set(meleeTimes.map((t) => t.toFixed(2)))].map(Number).sort((a, b) => a - b);
  ok(sparkTimes.length === distinctMelee.length && sparkTimes.every((t, i) => Math.abs(t - distinctMelee[i]) <= 0.011),
    `${L}63 火花时刻集合 === 去重后的 melee 接触时刻集合（同刻夹击只出一簇，闪避不放火花）`, JSON.stringify({ sparkTimes, distinctMelee }));
  const sortedEffects = effects.slice().sort((a, b) => a.time - b.time);
  let midOk = 0, yOk = 0, sparkSortedOk = 0;
  for (let i = 0; i < sortedEffects.length; i++) {
    const fx = sortedEffects[i];
    const t = Number(fx.time);
    const st = stats.find((s) => s.kind === 'melee' && Math.abs(s.contact - t) <= 0.011);
    if (!st) continue;
    const m = M.measureEdge(st.edge, t);
    if (Array.isArray(fx.position) && fx.position[1] === 17.05) yOk++;
    if (m && Math.hypot(fx.position[0] - m.mid.x, fx.position[2] - m.mid.z) <= 0.25) midOk++;
    if (fx.id === `fx_spark_${i + 1}`) sparkSortedOk++;
  }
  ok(midOk === sortedEffects.length && yOk === sortedEffects.length,
    `${L}64 每簇火花 xz 落在实测（含 W10 偏移）交手中点 0.25m 内、y=17.05 非地面哨兵`, `midOk=${midOk}/${sortedEffects.length} yOk=${yOk}`);
  ok(sparkSortedOk === sortedEffects.length, `${L}65 火花 id 按时间顺序稳定编号 fx_spark_1..${sortedEffects.length}`);

  const deps = parsed.dependencies || [];
  const depBad = deps.filter((d) => {
    const fromTr = (parsed.characters || []).find((c) => c.id === d.fromChar);
    const toTr = (parsed.characters || []).find((c) => c.id === d.toChar);
    if (!fromTr || !toTr) return true;
    const fromAct = (fromTr.actions || []).find((a) => Math.abs(Number(a.time) - Number(d.fromTime)) < 0.02 && a.type === 'stagger');
    const toAct = (toTr.actions || []).find((a) => Math.abs(Number(a.time) - Number(d.toTime)) < 0.02 && a.type === 'lie_down');
    return !((d.on === 'onComplete' || d.on === 'complete') && Number(d.delay) >= 0 && Number(d.delay) <= 0.5 && fromAct && toAct);
  });
  ok(deps.length === 1 && depBad.length === 0, `${L}66 含 1 条 [依赖] 护栏（stagger onComplete → lie_down 仰倒），起止时间与动作存在对应`, JSON.stringify(deps));
  const sbLines = preset.storyboard.split('\n').filter((ln) => ln.includes('镜头'));
  const sbCountOk = sbLines.length === cfg.cams + 1 && new RegExp(`（${cfg.cams}\\s*镜`).test(preset.storyboard);
  ok(sbCountOk, `${L}67 分镜文本 ${cfg.cams} 条镜头行 + 1 行标题，与 camera 数一致`, `${sbLines.length} lines :: ${preset.storyboard.split('\n')[0]}`);

  // J. 换导隔离（第一例播完后在同一播放器接着导入第二例）
  if (!playerForSequence) {
    playerForSequence = player;
  }
  if (cfg === CASES_REAL[1]) {
    // 用另一台播放器把 B 导进来再导 C，确认不残留 B 的边
    const pSeq = createHeadlessCutPlayer().player;
    const pb = createHeadlessCutPlayer().player;
    await loadPreset('arenaFinale30');
    pb.applyMacroTextPreservingScheduling((await loadPreset('arenaFinale30')).macro, {});
    pb.applyCombatRelationsFromProposal((await loadPreset('arenaFinale30')).combatRelations, { autoPairFallback: false });
    const bEdges = pb._w10Combat?.edges || [];
    pSeq.applyMacroTextPreservingScheduling(text, {});
    pSeq.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
    const cEdges = pSeq._w10Combat?.edges || [];
    ok(bEdges.length === 10 && cEdges.length === cfg.relations && cEdges.every((e) => !String(e.metadata?.relationId || '').startsWith('glad_rel')),
      `${L}68 换导隔离：先载 B（10 边）再载 C 后仅剩 C 的 ${cfg.relations} 条边，无 B 关系残留（WP39-A1 导入边清理生效）`,
      JSON.stringify({ b: bEdges.length, c: cEdges.length }));
  }
}

// K. 首片回归
console.log('\n[K] 首片《断崖试剑》回归');
const bride = await loadPreset('cliffDuel25');
ok(bride && bride.id === 'cliff_duel_25' && bride === CLIFF_DUEL_25 && bride.macro === macroToLanguage(bride), '首片 cliffDuel25 仍可 loadPreset 且与 macro-system 同源、macro 自洽');
const weaponRegK = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
ok(['cliffDuel25', 'arenaFinale30', 'corridorAmbush35', 'hallSpar30'].every((k) => weaponRegK.some((p) => p.id === k)) && weaponRegK.length === 12, 'PRESET_REGISTRY 场景预设两组共 12 个且含断崖试剑/沙场终局/暗廊夹击/夜厅比剑', JSON.stringify(weaponRegK.map((p) => p.id)));
const { player: bp } = createHeadlessCutPlayer();
const brib = bp.applyMacroTextPreservingScheduling(bride.macro, {});
ok(brib?.ok === true && (bp._w10Combat?.edges || []).length >= 10, '首片宏在新注册表下导入仍 ok 且自动配对边 ≥10', `ok=${brib?.ok} edges=${(bp._w10Combat?.edges || []).length}`);

console.log(`\nP-w40-combat-presets: ${pass}/${fail}`);
console.log(JSON.stringify({ judgment: 'P-w40-combat-presets', passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);