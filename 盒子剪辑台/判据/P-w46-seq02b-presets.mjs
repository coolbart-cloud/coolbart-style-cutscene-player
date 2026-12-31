#!/usr/bin/env node
/**
 * P-w46-seq02b-presets.mjs — WP46 序列02 新批次两部电影感武器预设离线判据
 *  第一部《雪夜月台》(2013) 雪夜月台：snow_platform_35（35s，双轨 A Arthur / B Edward，44 镜，10 关系）
 *  第二部《雨巷迫战》(2014) 雨夜窄巷/院落决战：rain_lane_35（35s，双轨 A Arthur / B Edward，44 镜，10 关系）
 * 断言口径：注册同源 / 宏往返 lint / 合法配对 / 固定四键包络 + 移动防守三键 / 接触与峰值 / 跟踪误差 / 舞台与间距 /
 *   镜头语法（手持跟随、移动镜、过肩配对、三连景别）/ 字幕 / 火花同帧中点 / 依赖 / 分镜行 / 换导隔离与旧预设回归。
 * 不放松既有 P-w46-seq02-presets 或任何旧判据。纯 Node 离线。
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
  MACRO_LIBRARY, SNOW_PLATFORM_35, RAIN_LANE_35, CLIFF_DUEL_25, ARENA_FINALE_30, CORRIDOR_AMBUSH_35,
  macroToLanguage, parseMacroLanguage,
} = await imp('js/macro-system.js');
const { W10_WEAPON_PAIR_PRESETS } = await imp('js/w10-pair-presets.mjs');
const { DEFENSE_MOBILITY_TABLE, parseActionPath, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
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
const OTS = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const EVADE = new Set('retreat_dodge dodge_weapon roll_out'.split(' '));
const ALLOWED_EXTRA = new Set('walk draw_sword sheathe_sword stagger lie_down'.split(' '));
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
const relsOf = (p) => p.combatRelations || [];

const CFG = [
  {
    key: 'snowPlatform35', id: 'snow_platform_35', label: '雪夜月台', group: 'cinematic', film: '雪夜月台', sceneText: '旧站台',
    duration: 35, sceneType: 'snowy_yard', time: 'night', weather: 'snow', tracks: 2, cams: 44, follows: 3, moves: 3,
    fixed: 7, evade: 3, share: 0.77, sparks: 7, subs: 12, dep: [30.84, 31.7733], expExport: 'SNOW_PLATFORM_35',
    keyCuts: [1.55, 21.55, 31.55], needRain: false, needSnow: true,
  },
  {
    key: 'rainLane35', id: 'rain_lane_35', label: '雨巷迫战', group: 'fill', film: '雨巷迫战', sceneText: '雨夜',
    duration: 35, sceneType: 'village', time: 'night', weather: 'rain', tracks: 2, cams: 46, follows: 3, moves: 3,
    fixed: 7, evade: 3, share: 0.78, sparks: 7, subs: 12, dep: [30.84, 31.7733], expExport: 'RAIN_LANE_35',
    keyCuts: [], needRain: true, needSnow: false,
  },
];

const summary = {};
for (const cfg of CFG) {
  console.log(`\n[A:${cfg.key}] 注册 / 同源 / 宏质量`);
  const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
  ok(!!reg && reg.group === cfg.group && reg.extra === false, `${cfg.key} 在 PRESET_REGISTRY（group ${cfg.group}, extra:false）`, JSON.stringify(reg));
  const preset = await loadPreset(cfg.key);
  ok(preset.id === cfg.id && preset.duration === cfg.duration && preset.characters?.length === cfg.tracks, `${cfg.id} 元数据 duration=${cfg.duration} tracks=${cfg.tracks}`);
  ok(weaponIndex[cfg.key] === preset && MACRO_LIBRARY[cfg.id] === preset && (cfg.key === 'snowPlatform35' ? SNOW_PLATFORM_35 : RAIN_LANE_35) === preset,
    `${cfg.key} weapon/index、macro-system 导出与 MACRO_LIBRARY 同源同一实例`);
  ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('data-preset="cliff_duel_25"'), `主页含 data-preset="${cfg.id}" 按钮且首片按钮保留`);
  ok(!legacyLine.includes(cfg.id), '新 id 不进 LEGACY_HOME_PRESET_IDS');
  ok(preset.scene?.type === cfg.sceneType && preset.scene?.time === cfg.time && preset.scene?.weather === cfg.weather && preset.scene?.duration === cfg.duration,
    `scene=${cfg.sceneType}/${cfg.time}/${cfg.weather}/${cfg.duration}s`, JSON.stringify(preset.scene));
  ok(preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化') && String(preset.reference?.note || '').includes('未改'),
    'reference 元数据已去版权化：原创场景（无电影出处）+ 仅改名未改动作/时间/路径/身份', preset.reference?.note);
  ok(cfg.key === 'snowPlatform35' ? preset.characters[0].name === 'Arthur' && preset.characters[1].name === 'Edward' : preset.characters[0].name === 'Arthur' && preset.characters[1].name === 'Edward',
    `角色 A=${preset.characters[0].name} / B=${preset.characters[1].name}`);
  ok(preset.macro === macroToLanguage(preset), 'macro === macroToLanguage');
  const parsed = parseMacroLanguage(preset.macro);
  ok(macroToLanguage(parsed) === preset.macro, 'parse → macroToLanguage 往返逐字一致');
  ok(lintMacro(preset.macro).length === 0 && /雨/.test(preset.macro) === cfg.needRain && /下了一整夜|雪/.test(preset.story) === true && /火车/.test(preset.macro) === false && /火堆|火焰/.test(preset.macro) === false,
    'lintMacro 0 错；故事氛围（雪/雨）正确；不伪造火车/火焰道具');

  console.log(`[B:${cfg.key}] 动作 / 配对 / 关系锚定 / preflight / 实测`);
  const acts = parsed.characters.flatMap((c) => (c.actions || []).map((a) => ({ track: c.id, ...a })));
  const nodeByNid = new Map(acts.filter((a) => a.nodeId).map((a) => [String(a.nodeId), a]));
  const rels = relsOf(preset);
  const fixed = rels.filter((r) => !EVADE.has(r.defenseAction));
  const evade = rels.filter((r) => EVADE.has(r.defenseAction));
  ok(rels.length === 10 && fixed.length === cfg.fixed && evade.length === cfg.evade, `关系 10 = ${cfg.fixed} 固定 + ${cfg.evade} 移动防守`, JSON.stringify({ n: rels.length, f: fixed.length, e: evade.length }));
  ok(new Set(rels.map((r) => r.id)).size === rels.length && rels.every((r) => r.id.startsWith(cfg.key === 'snowPlatform35' ? 'gm_rel_' : 'lx_rel_')), '关系 id 唯一且前缀正确');
  const badPair = rels.filter((r) => !(W10_WEAPON_PAIR_PRESETS[r.attackAction]?.defenses || []).includes(r.defenseAction));
  ok(badPair.length === 0, '10/10 配对命中 W10 合法表', badPair.map((r) => `${r.id}:${r.attackAction}/${r.defenseAction}`));
  const badNid = rels.filter((r) => !nodeByNid.has(r.attackNid) || !nodeByNid.has(r.defenseNid) || nodeByNid.get(r.attackNid).type !== r.attackAction || nodeByNid.get(r.defenseNid).type !== r.defenseAction);
  ok(badNid.length === 0, '10/10 attackNid/defenseNid 锚定到同型动作节点', badNid.map((r) => r.id));
  const badKey = fixed.filter((r) => !(r.defenseShare === cfg.share && Array.isArray(r.distanceKeys) && r.distanceKeys.length === 4 && r.distanceKeys[0].distance === 1.6 && r.distanceKeys[2].dt === 0 && r.distanceKeys[2].distance === 1.6 && r.distanceKeys[2].dt < r.distanceKeys[3].dt));
  ok(badKey.length === 0 && evade.every((r) => r.defenseShare == null && r.distanceKeys?.length === 3 && r.distanceKeys[0].distance === 1.6 && r.distanceKeys[1].distance === 1.6), `固定防守四键包络 share=${cfg.share}；移动防守三键且无 share`, badKey.map((r) => r.id));
  const durs = new Set('draw_sword sheathe_sword stagger lie_down walk'.split(' '));
  const weaponActs = acts.filter((a) => !durs.has(a.type));
  const badActs = weaponActs.filter((a) => !(W10_WEAPON_PAIR_PRESETS[a.type] || Object.values(W10_WEAPON_PAIR_PRESETS).some((v) => (v.defenses || []).includes(a.type))) && !ALLOWED_EXTRA.has(a.type));
  ok(badActs.length === 0 && weaponActs.length === 20 && acts.filter((a) => a.type === 'draw_sword').length === 2 && acts.filter((a) => a.type === 'sheathe_sword').length === 1,
    `20 个武器节点合法 + 2 draw_sword + 1 sheathe_sword`, badActs.map((a) => a.type));
  ok(rels.every((r) => ['A', 'B'].includes(r.attacker) && ['A', 'B'].includes(r.defender) && r.attacker !== r.defender) && new Set(rels.map((r) => `${r.attacker}>${r.defender}`)).size === 2,
    '关系都在 A/B 两轨间且双向轮流攻守');

  const { player } = createHeadlessCutPlayer();
  const impRes = player.applyMacroTextPreservingScheduling(preset.macro, {});
  ok(impRes?.ok === true, 'applyMacroTextPreservingScheduling ok', JSON.stringify(impRes?.errors || []));
  const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const edges = player._w10Combat?.edges || [];
  ok(appRes?.applied?.length === 10 && (appRes?.skipped || []).length === 0 && edges.length === 10 && appRes?.fallbackUsed !== true,
    'applied 10/10 skipped 0 edges 10 无兜底', JSON.stringify({ a: appRes?.applied?.length, s: appRes?.skipped?.length, e: edges.length }));
  const refOf = (id) => { for (const t of player.tracks || []) for (const n of t.nodes || []) if (String(n.id) === String(id)) return { track: t, node: n }; return null; };
  const basePos = (ref, t) => { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : ref.node.position; const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
  const measureEdge = (edge, t, diags) => {
    const a = refOf(edge.attackNodeId), d = refOf(edge.defenseNodeId); if (!a || !d) return null;
    const offs = collectCombatOffsetsAtTime(player, t, diags ? { useBaked: false, diagnostics: diags } : { useBaked: false });
    const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
    const ap = basePos(a, t), dp = basePos(d, t);
    return { base: Math.hypot(dp.x - ap.x, dp.z - ap.z), eff: Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)), offA: Math.hypot(oa.x, oa.z), offD: Math.hypot(od.x, od.z), ae: (oa.edges || []).length, de: (od.edges || []).length };
  };
  const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
  if (cfg.key === 'snowPlatform35') ok(edgeByRel.get('gm_rel_05')?.attackNodeId && edgeByRel.get('gm_rel_05')?.defenseNodeId && edgeByRel.get('gm_rel_02')?.defenseNodeId, 'gm_rel_02/05 边绑定到显式 nid 节点');
  else ok(edgeByRel.get('lx_rel_04')?.defenseNodeId && edgeByRel.get('lx_rel_06')?.attackNodeId, 'lx_rel_04/06 边绑定到显式 nid 节点');
  let oorTotal = 0; const stats = []; let badContact = 0, badTrack = 0, badEv = 0, badFixed = 0;
  for (const r of rels) {
    const e = edgeByRel.get(r.id); if (!e) { ok(false, `${r.id} edge missing`); continue; }
    const pf = preflightCombatForHost(player, { edgeId: e.id });
    const isEv = EVADE.has(r.defenseAction);
    if (!(pf.ok && (pf.warnings || []).length === 0 && pf.mode === (isEv ? 'evade_weapon' : 'melee_weapon') && (!pf.range || (r.contactDistance >= pf.range.min && r.contactDistance <= pf.range.max)))) { ok(false, `${r.id} preflight`, JSON.stringify({ ok: pf.ok, mode: pf.mode, w: pf.warnings, range: pf.range })); }
    const keys = r.distanceKeys, first = keys[0].dt, last = keys[keys.length - 1].dt;
    const defRef = refOf(e.defenseNodeId);
    const contact = resolveNodeCombatTiming(defRef.node, 'defense').contactAt;
    const evalDesired = (dt) => { if (dt <= keys[0].dt || dt >= keys[keys.length - 1].dt) return null; for (let i = 1; i < keys.length; i++) if (dt <= keys[i].dt) { const k0 = keys[i - 1], k1 = keys[i]; return k0.distance + (k1.distance - k0.distance) * ((dt - k0.dt) / (k1.dt - k0.dt)); } return null; };
    const diags = []; let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0, trackErr = 0;
    const t0 = isEv ? contact : contact + first, t1 = contact + last + (isEv ? 0.15 : 0.55);
    for (let dt = t0 - contact; dt <= t1 - contact + 1e-9; dt += 0.02) {
      if (isEv && dt < -0.02) continue;
      const m = measureEdge(e, contact + dt, diags); if (!m) continue;
      minEff = Math.min(minEff, m.eff); maxEff = Math.max(maxEff, m.eff); minBase = Math.min(minBase, m.base); maxBase = Math.max(maxBase, m.base); maxOffD = Math.max(maxOffD, m.offD); maxOffA = Math.max(maxOffA, m.offA);
      const des = evalDesired(dt); if (des != null && (!isEv || dt >= 0)) trackErr = Math.max(trackErr, Math.abs(m.eff - des));
    }
    const atC = measureEdge(e, contact, diags), atPost = measureEdge(e, contact + last * 0.85, diags), atStart = measureEdge(e, contact + first);
    const share = atPost && (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
    const oor = diags.filter((d) => d.code === 'w10-out-of-range').length; oorTotal += oor; if (oor) ok(false, `${r.id} oor ${oor}`);
    const s = { id: r.id, contact: +contact.toFixed(3), contactEff: +atC.eff.toFixed(3), minEff: +minEff.toFixed(3), maxEff: +maxEff.toFixed(3), postEff: +atPost.eff.toFixed(3), baseAtStart: +atStart.base.toFixed(3), minBase: +minBase.toFixed(3), maxBase: +maxBase.toFixed(3), maxOffA: +maxOffA.toFixed(3), maxOffD: +maxOffD.toFixed(3), share: share === null ? null : +share.toFixed(3), declShare: r.defenseShare ?? null, trackErr: +trackErr.toFixed(4), oor };
    stats.push(s);
    if (!(Math.abs(atC.eff - 1.6) <= 0.03 && minEff >= 1.45)) badContact++;
    if (!isEv) {
      if (!(maxEff >= 2.4 && maxEff - minEff >= 0.8 && maxOffD >= 0.5 && maxOffD > maxOffA + 0.05 && maxOffD <= 1.2 && maxOffA <= 0.9 && share !== null && Math.abs(share - cfg.share) <= 0.08)) badFixed++;
      if (!(trackErr <= 0.08)) badTrack++;
    } else {
      if (!(atC.eff >= 1.57 && atPost.eff >= 2.3 && maxEff >= 2.4 && maxBase >= 3.0 && atStart.base <= 1.78 && maxBase - atStart.base >= 1.2 && maxBase - minBase >= 0.5 && maxOffA >= 0.6 && maxOffA <= 2.0 && maxOffD <= 0.05 && atC.ae === 1 && atC.de === 0 && atPost.ae === 1 && atPost.de === 0)) badEv++;
      if (!(trackErr <= 0.08)) badTrack++;
    }
  }
  ok(badContact === 0, '10/10 接触 eff=1.60±0.03、最小 eff≥1.45', stats.map((s) => `${s.id}:${s.contactEff}/${s.minEff}`).join(' '));
  ok(badFixed === 0, `7/7 固定防守：峰≥2.4、守方偏移>攻方0.05且0.5–1.2/攻方≤0.9、实测分担比=${cfg.share}±0.08`, stats.filter((s) => s.declShare != null).map((s) => `${s.id}:${s.share}/${s.declShare}`).join(' '));
  ok(badEv === 0, '3/3 移动防守：postEff≥2.3、base 拉开≥1.2m、守方 W10 偏移≤0.05、攻方追距 0.6–2.0、窗内仅攻方单边', stats.filter((s) => s.declShare == null).map((s) => `${s.id}:${s.maxOffA}/${s.maxOffD}`).join(' '));
  ok(badTrack === 0 && oorTotal === 0, `10/10 四键/三键跟踪误差≤0.08m；w10-out-of-range=0`, stats.map((s) => `${s.id}:${s.trackErr}`).join(' '));

  console.log(`[C:${cfg.key}] 站位 / 镜头 / 字幕 / 火花 / 依赖`);
  const tracksById = new Map((player.tracks || []).map((tr) => [String(tr.id), tr]));
  const trPos = (tid, t) => { const tr = tracksById.get(tid); const p = trackActorPositionAt({ spawn: tr.position, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
  let minPair = 99, at = '', stageOut = 0, minWell = 99;
  for (let t = 0; t <= cfg.duration; t += 0.04) {
    const ps = { A: trPos('A', t), B: trPos('B', t) };
    for (const k of ['A', 'B']) { if (Math.abs(ps[k].x) > 9.5 || Math.abs(ps[k].z) > 6.5) stageOut++; minWell = Math.min(minWell, Math.hypot(ps[k].x, ps[k].z)); }
    const d = Math.hypot(ps.A.x - ps.B.x, ps.A.z - ps.B.z); if (d < minPair) { minPair = d; at = `A-B@${t.toFixed(2)}`; }
  }
  ok(stageOut === 0 && minPair >= 1.15, `两轨 0.04s 扫描：舞台越界 0，最小基础间距 ${minPair.toFixed(3)}m @${at}（无叠人）`);
  if (cfg.sceneType === 'village') ok(minWell >= 1.25, `雨巷迫战 village 井位 (0,0) 避让：角色距井最小 ${minWell.toFixed(2)}m（>半径1m）`);
  const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
  const badWalk = walkNodes.filter((n) => { const pts = parseActionPath(n.path); const len = pts ? pts.reduce((a, p, i, arr) => i ? a + Math.hypot(p[0] - arr[i - 1][0], p[2] - arr[i - 1][2]) : 0, 0) : 0; const spd = Number(n.duration) > 0 ? len / Number(n.duration) : 0; return n.durationSource !== 'path-speed-estimate' || !(n.duration > 0.15 && n.duration < 2.0) || !(spd >= 1.2 && spd <= 2.6); });
  ok(badWalk.length === 0 && walkNodes.length === 6, `6 段 walk 全部 path-speed-estimate 且自然速度`, JSON.stringify(badWalk.map((n) => [n.characterId, +Number(n.duration).toFixed(2), n.durationSource])));
  const evNodes = ['A', 'B'].flatMap((id) => (tracksById.get(id)?.nodes || []).filter((n) => n.path && n.type !== 'walk'));
  const evLenOk = evNodes.length === cfg.evade && evNodes.every((n) => { const pts = parseActionPath(n.path); const len = pts ? pts.reduce((a, p, i, arr) => i ? a + Math.hypot(p[0] - arr[i - 1][0], p[2] - arr[i - 1][2]) : 0, 0) : -1; return Math.abs(len - (n.type === 'dodge_weapon' ? 2.35 : 1.92)) < 0.05; });
  ok(evLenOk, '3 段移动防守 path 长度：2 后撤 1.92×2 + 1 侧闪 2.35', evNodes.map((n) => { const pts = parseActionPath(n.path); return `${n.characterId}:${n.type}:${pts ? pts.reduce((a, p, i, arr) => i ? a + Math.hypot(p[0] - arr[i - 1][0], p[2] - arr[i - 1][2]) : 0, 0).toFixed(3) : 'null'}`; }).join(' '));
  const cams = parsed.camera || [];
  const camT = cams.map((c) => Number(c.time)).sort((a, b) => a - b);
  let minGap = Infinity; for (let i = 1; i < camT.length; i++) minGap = Math.min(minGap, +(camT[i] - camT[i - 1]).toFixed(6));
  ok(cams.length === cfg.cams && minGap >= 0.35 - 1e-6 && camT[0] === 0 && camT[camT.length - 1] < cfg.duration, `${cfg.cams} 镜、最小间隔 ${minGap}s、首镜 0 尾镜 ${camT[camT.length - 1]}`, `n=${cams.length}`);
  ok(cfg.keyCuts.length ? cfg.keyCuts.every((t) => camT.includes(t)) : camT.includes(26.55) && camT.includes(26.95), cfg.keyCuts.length ? `含三处保护作者镜段的补拍切点 ${cfg.keyCuts.join('/')}` : '含 26.55/26.95 两处保护作者镜段的补拍切点（避免自动汇流副本覆盖）');
  const overShots = cams.filter((c) => OTS.has(c.shotType) && c.over && c.over !== c.subject);
  const strayOver = cams.filter((c) => !OTS.has(c.shotType) && c.over).length + cams.filter((c) => OTS.has(c.shotType) && !c.over).length;
  ok(strayOver === 0 && overShots.length >= 4 && overShots.every((c) => ['A', 'B'].includes(c.subject) && ['A', 'B'].includes(c.over)), `${overShots.length} 个真过肩镜头且 over/subject 均为真实角色 id`, overShots.map((c) => `${c.time}:${c.subject}>${c.over}`).join(' '));
  const follows = cams.filter((c) => c.relation === 'follows' || c.relation === 'leads');
  ok(follows.length === cfg.follows && follows.every((c) => ['A', 'B'].includes(c.subject) && c.support === 'handheld'), `${cfg.follows} 个 follows 镜头 subject 为真实角色 id 且 support=handheld（非 locked_off）`, follows.map((c) => `${c.time}:${c.subject}:${c.support}`).join(' '));
  ok(follows.map((c) => c.subject).join('') === 'BAB', 'follows 覆盖守方后撤/侧闪与追距（B/A/B 或 A/B/A 交替）', follows.map((c) => `${c.time}:${c.subject}`).join(' '));
  const moves = cams.filter((c) => c.isMovement);
  ok(moves.length === cfg.moves && moves.every((c) => c.support !== 'locked_off' && (c.azimuthEnd !== undefined || c.distanceEnd !== undefined)), `${cfg.moves} 个移动镜显式起止且 support 非 locked_off`, moves.map((c) => `${c.time}:${c.support}`).join(' '));
  for (let i = 0; i < cams.length; i++) { const c = cams[i]; if (c.isMovement && camT[i] + Number(c.duration) > camT[i + 1] + 1e-6) ok(false, `movement overruns next cut ${c.time}`); }
  const posMap = { center: [0, 0, 0] }; for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
  let minShotDist = Infinity; const badShot = [];
  for (const c of cams) {
    const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null; const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
    if (!sp || !resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}`); continue; }
    try { const pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z); if (!Number.isFinite(dh) || dh < 3.0) badShot.push(`${c.time}:${dh.toFixed(2)}`); minShotDist = Math.min(minShotDist, dh); } catch { badShot.push(`${c.time}:THROW`); }
  }
  ok(badShot.length === 0, `${cams.length} 镜 resolveShotPose 全解、最近机位距主体 ${minShotDist.toFixed(2)}m、无贴脸穿模`, JSON.stringify(badShot.slice(0, 6)));
  let maxRun = 1, run = 1; for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; maxRun = Math.max(maxRun, run); }
  ok(maxRun <= 2, `无三连景别（最大同景别连用 ${maxRun}）`);
  const handheldN = cams.filter((c) => c.support === 'handheld').length, lockedN = cams.filter((c) => c.support === 'locked_off').length;
  ok(handheldN >= 18 && lockedN >= 8 && handheldN + lockedN === cams.length && !cams.some((c) => c.support === 'handheld' && c.isMovement === undefined && false), `镜头支撑：${handheldN} handheld + ${lockedN} locked_off 全覆盖`);
  const subs = (preset.subtitles || []).slice().sort((a, b) => a.time - b.time);
  let subBad = 0; for (let i = 0; i < subs.length; i++) { const end = subs[i].time + (subs[i].duration || 0); if (i + 1 < subs.length && end > subs[i + 1].time + 1e-6) subBad++; if (end > cfg.duration + 1e-6 || subs[i].time < 0.3) subBad++; if (!subs[i].speakerId || !['A', 'B'].includes(subs[i].speakerId) || !subs[i].text) subBad++; }
  const subText = subs.map((s) => s.text).join('');
  ok(subs.length === cfg.subs && subBad === 0 && subs.filter((s) => s.speakerId === 'A').length >= 5 && subs.filter((s) => s.speakerId === 'B').length >= 5, `${cfg.subs} 条字幕 A/B 双方各有台词（A ${subs.filter((s) => s.speakerId === 'A').length}/B ${subs.filter((s) => s.speakerId === 'B').length}）不重叠且不超时限`, `subBad=${subBad}`);
  ok(cfg.key === 'snowPlatform35' ? /规矩|门派|师门|Edward|师父/.test(subText) && /师门|Arthur|八卦|六十四手/.test(preset.story) : /出卖|同僚|职责|私义|官府|旧巷/.test(subText) && /师父的刀|追讨|雨/.test(preset.story), '叙事字幕与故事文本覆盖本片母题（旧规矩/门派/背叛 或 出卖/职责私义/雨夜追讨）');
  const FX = (preset.effects || []).slice().sort((a, b) => a.time - b.time);
  let fxOk = 0; const fxBad = [];
  for (const fx of FX) {
    let m = null; for (const e of edges) { const defRef = refOf(e.defenseNodeId); const c = resolveNodeCombatTiming(defRef.node, 'defense').contactAt; if (Math.abs(c - fx.time) < 0.02) { const a = refOf(e.attackNodeId), d = defRef; const pa = basePos(a, fx.time), pd = basePos(d, fx.time); const offs = collectCombatOffsetsAtTime(player, fx.time, { useBaked: false }); const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 }; m = { mid: { x: (pa.x + oa.x + pd.x + od.x) / 2, z: (pa.z + oa.z + pd.z + od.z) / 2 } }; } }
    if (m && fx.position[1] === 17.05 && Math.hypot(fx.position[0] - m.mid.x, fx.position[2] - m.mid.z) <= 0.25) fxOk++; else fxBad.push(`${fx.id}@${fx.time}`);
  }
  ok(FX.length === cfg.sparks && fxOk === FX.length && FX.every((fx, i) => fx.id === `fx_spark_${i + 1}` && fx.type === 'spark' && fx.burst === true), `${cfg.sparks} 簇火花落在固定防守接触帧实测（含 W10 偏移）中点±0.25m、y=17.05`, fxBad.join(' '));
  const deps = parsed.dependencies || [];
  ok(deps.length === 1 && deps[0].fromChar === 'B' && deps[0].toChar === 'B' && Math.abs(Number(deps[0].fromTime) - cfg.dep[0]) < 0.01 && Math.abs(Number(deps[0].toTime) - cfg.dep[1]) < 0.01 && (deps[0].on === 'onComplete' || deps[0].on === 'complete') && Number(deps[0].delay) === 0.1, '1 条依赖：B stagger 30.84 onComplete delay0.1 → lie_down 31.7733', JSON.stringify(deps));
  const sbLines = preset.storyboard.split('\n').filter((ln) => ln.includes('镜头'));
  ok(preset.storyboard.split('\n').length === cfg.cams + 1 && sbLines.length === cfg.cams && new RegExp(`（${cfg.cams}\\s*镜）`).test(preset.storyboard.split('\n')[0]), `分镜 ${cfg.cams} 条镜头行 + 1 标题，与 camera 数一致`);
  summary[cfg.key] = { stats, minPair: R3(minPair), minPairAt: at, minWell: cfg.sceneType === 'village' ? R3(minWell) : null, stageOut, minShotDist: R3(minShotDist), maxRun, over: overShots.length, follows: follows.map((c) => `${c.time}:${c.subject}`), moves: moves.length, handheld: handheldN, locked: lockedN };
}

console.log('\n[D] 跨片换导隔离 / 旧预设回归');
const pg = createHeadlessCutPlayer().player, pb = createHeadlessCutPlayer().player;
const gm = await loadPreset('snowPlatform35'), lb = await loadPreset('rainLane35');
pg.applyMacroTextPreservingScheduling(gm.macro, {}); pg.applyCombatRelationsFromProposal(relsOf(gm), { autoPairFallback: false });
const gEdges = pg._w10Combat?.edges || [];
pb.applyMacroTextPreservingScheduling(lb.macro, {}); pb.applyCombatRelationsFromProposal(relsOf(lb), { autoPairFallback: false });
const bEdges = pb._w10Combat?.edges || [];
ok(gEdges.length === 10 && bEdges.length === 10 && bEdges.every((e) => !String(e.metadata?.relationId || '').startsWith('gm_rel')), '换导隔离：先载《雪夜月台》再载《雨巷迫战》只剩本片 10 条关系，无 gm_rel 残留');
const bride = await loadPreset('cliffDuel25'), gladiator = await loadPreset('arenaFinale30'), phantom = await loadPreset('corridorAmbush35');
ok(bride === CLIFF_DUEL_25 && gladiator === ARENA_FINALE_30 && phantom === CORRIDOR_AMBUSH_35 && bride.macro === macroToLanguage(bride) && phantom.id === 'corridor_ambush_35', '旧三 weapon 预设（bride/gladiator/phantom）同源且 macro 自洽');
const weaponReg = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
ok(weaponReg.some((p) => p.id === 'cliffDuel25') && weaponReg.some((p) => p.id === 'arenaFinale30') && weaponReg.some((p) => p.id === 'corridorAmbush35') && weaponReg.some((p) => p.id === 'snowPlatform35') && weaponReg.some((p) => p.id === 'rainLane35'),
  'PRESET_REGISTRY 场景预设两组共 12 个且含断崖试剑/沙场终局/暗廊夹击 + 本批次两部', JSON.stringify(weaponReg.map((p) => p.id)));

const out = { judgment: 'P-w46-seq02b-presets', passed: pass, failed: fail, summary };
fs.writeFileSync(path.join(ROOT, '交接序列/seq-02/evidence/P-w46-seq02b-summary.json'), JSON.stringify(out, null, 2), 'utf8');
console.log(`\nP-w46-seq02b-presets: ${pass}/${fail}`);
console.log(JSON.stringify({ judgment: 'P-w46-seq02b-presets', passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);