#!/usr/bin/env node
/**
 * P-w46-seq03-lastsamurai.mjs — 序列03 第二批泥地试炼（Arthur vs Edward，1v1 + C 场外旁观，36s）
 * 只校验新增预设与注册接线；不改底座、不改旧预设。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { MUD_TRIAL_36, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage } = await imp('js/macro-system.js');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { DEFENSE_MOBILITY_TABLE, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
const { desiredDistanceAt } = await imp('js/w10-engagement-profile.mjs');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost } = await imp('lib/cli-combat.mjs');
const { resolveNodeCombatTiming, collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const { lintMacro } = await imp('lib/cli-core.mjs');
const { resolveShotKey, resolveShotPose } = await imp('js/cinematic-grammar.js');

let passed = 0, failed = 0;
const ok = (cond, name, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail ? ':: ' + String(detail).slice(0, 360) : ''); } };
const R2 = (x) => Math.round(x * 100) / 100;
const R3 = (x) => Math.round(x * 1000) / 1000;
const R4 = (x) => Math.round(x * 10000) / 10000;
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - Number(b)) <= eps;

const cfg = { key: 'mudTrial36', id: 'mud_trial_36', name: '泥地试炼', duration: 36, cams: 35, melee: 4, evade: 2, sparks: 0, subs: 4, minGap: 0.35 };
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const RISE_BY_REL = { lastsamurai_rel_01: 0.70, lastsamurai_rel_02: 0.56, lastsamurai_rel_06: 0.56 };

console.log('\n[A] 注册 / 三窗同源 / 文本往返');
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
ok(!!reg && reg.group === 'cinematic' && reg.extra === false, 'A1 PRESET_REGISTRY 含 cinematic 分组 mudTrial36', JSON.stringify(reg));
const preset = await loadPreset(cfg.key);
ok(!!preset && preset.id === cfg.id && preset.name === cfg.name && preset.duration === cfg.duration, 'A2 loadPreset → id/name/duration 正确', JSON.stringify({ id: preset?.id, n: preset?.name, d: preset?.duration }));
const wi = await imp('js/presets/scenes/index.mjs');
ok(wi.mudTrial36 === preset && MUD_TRIAL_36 === preset && MACRO_LIBRARY[cfg.id] === preset, 'A3 weapon/index、MUD_TRIAL_36、MACRO_LIBRARY 同源同实例');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A4 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A5 parseMacroLanguage → macroToLanguage 往返逐字一致');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A6 CLI lintMacro 零错误', JSON.stringify(lintErrs).slice(0, 200));
ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('泥地试炼') && htmlText.includes('data-preset="dim_storehouse_38"'), 'A7 主页新增按钮且旧按钮保留');
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
ok(!legacyLine.includes(cfg.id), 'A8 新 id 不进 LEGACY_HOME_PRESET_IDS');
ok(typeof preset.story === 'string' && preset.story.length >= 300 && typeof preset.storyboard === 'string' && preset.storyboard.split('\n').filter((l) => /^镜头\d+（/.test(l)).length === cfg.cams, 'A9 story 非空、storyboard 镜头行数 = 35', `sb=${preset.storyboard?.split('\n').length}`);
const forbidden = '威亚 飞行 腾空 断剑 六次换兵器 致命实战'.split(' ');
ok(!forbidden.some((w) => (text + preset.story + preset.storyboard).includes(w)), 'A10 不含底座无法承接或本片禁写内容');

const parsed = parseMacroLanguage(text);
const chars = parsed.characters || [];
ok(chars.length === 3 && preset.characters.length === 3, 'B1 三轨 A/B/C（C 场外旁观）');
const trackA = chars.find((c) => c.id === 'A'), trackB = chars.find((c) => c.id === 'B'), trackC = chars.find((c) => c.id === 'C');
ok(trackA && trackB && trackC && trackA.skin === 'hero' && trackB.skin === 'guard' && trackC.skin === 'villager', 'B2 A Arthur hero / B Edward guard / C Henry');
const allActions = chars.flatMap((c) => c.actions || []);
const attackTypes = new Set(Object.keys(W10_WEAPON_PAIR_PRESETS));
const defenseTypes = new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []));
const narrativeAllowed = new Set('walk draw_sword sheathe_sword talk idle look_around stagger kneel_cough stand'.split(' '));
const badAct = allActions.filter((a) => !attackTypes.has(a.type) && !defenseTypes.has(a.type) && !narrativeAllowed.has(a.type));
ok(badAct.length === 0, 'B3 全部动作都在合法攻防表/叙事动作白名单内（无自造动作）', JSON.stringify(badAct.slice(0, 4)));
const beatActions = allActions.filter((a) => a.nodeId);
ok(beatActions.length === 12 && beatActions.filter((a) => attackTypes.has(a.type)).length === 6 && beatActions.filter((a) => defenseTypes.has(a.type)).length === 6, 'B4 6 攻 + 6 守 = 12 个交锋节点（少而重，6 拍）', JSON.stringify(beatActions.map((a) => a.type)));
ok(allActions.some((a) => a.type === 'stagger') && allActions.some((a) => a.type === 'kneel_cough') && allActions.some((a) => a.type === 'stand') && allActions.some((a) => a.type === 'talk') && allActions.some((a) => a.type === 'draw_sword') && allActions.some((a) => a.type === 'sheathe_sword'), 'B5 叙事动作齐备：talk/look_around、stagger→kneel_cough→stand 被打倒再站起、拔/收兵');
// 轨内不重叠
function pathPts(p) {
  if (!p) return null;
  if (Array.isArray(p)) return p;
  const raw = String(p).split(';').map((s) => s.split(',').map(Number)).filter((x) => x.length >= 3 && x.every(Number.isFinite));
  return raw.length >= 2 ? raw : null;
}
function actionEnd(a) {
  const pts = pathPts(a.path);
  if (pts && (a.type === 'walk' || a.type === 'run')) {
    let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
    return Number(a.time) + len / (Number(a.speed) || 1.45);
  }
  return Number(a.time) + Number(a.duration || 0);
}
let overlaps = [];
for (const ch of chars) {
  const acts = (ch.actions || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
  for (let i = 1; i < acts.length; i++) if (Number(acts[i].time) < actionEnd(acts[i - 1]) - 0.002) overlaps.push(`${ch.id}:${acts[i - 1].type}@${acts[i - 1].time}>${acts[i].type}@${acts[i].time}`);
}
ok(overlaps.length === 0, 'B6 轨内动作零重叠', JSON.stringify(overlaps.slice(0, 3)));
const cActs = trackC.actions || [];
const cLegal = cActs.every((a) => ['walk','talk','look_around','idle'].includes(a.type) && !a.nodeId);
const aPos = preset.characters.find((c) => c.id === 'A')?.position || [0,0,0];
const bPos = preset.characters.find((c) => c.id === 'B')?.position || [0,0,0];
const cPos = preset.characters.find((c) => c.id === 'C')?.position || [0,0,0];
const mid = [(aPos[0] + bPos[0]) / 2, (aPos[2] + bPos[2]) / 2];
const cFar = Math.hypot(cPos[0] - mid[0], cPos[2] - mid[1]) >= 2.0 && cActs.every((a) => !pathPts(a.path) || pathPts(a.path).every((p) => Math.hypot(p[0] - mid[0], p[2] - mid[1]) >= 2.0));
ok(cLegal && cFar, 'B7 C 旁观者只做 walk/talk/look_around、无交锋节点且全程场外≥2m', JSON.stringify({cLegal,cFar}));
const endsOk = chars.every((c) => (c.actions || []).every((a) => actionEnd(a) <= cfg.duration + 1e-3));
ok(endsOk, 'B8 全部动作收在 36s 内');

console.log('\n[C] 关系与距离曲线');
const rels = preset.combatRelations || [];
ok(rels.every((r) => r.attacker !== 'C' && r.defender !== 'C'), 'B9 C 不在任何关系攻/守方');
const meleeRels = rels.filter((r) => !MOVE_DEF.has(r.defenseAction));
const evadeRels = rels.filter((r) => MOVE_DEF.has(r.defenseAction));
ok(rels.length === 6 && meleeRels.length === 4 && evadeRels.length === 2, 'C1 6 条关系 = 4 固定防守四键包络 + 2 移动防守三键');
ok(meleeRels.every((r) => Number(r.defenseShare) >= 0.76 && Number(r.defenseShare) <= 0.78), 'C2 固定防守 defenseShare ∈ [0.76,0.78]', JSON.stringify(meleeRels.map((r) => [r.id, r.defenseShare])));
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
ok(impRes?.ok === true, 'C3 播放器导入 ok', JSON.stringify(impRes?.errors || []));
const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const applied = appRes?.applied || [], skipped = appRes?.skipped || [];
const edges = player._w10Combat?.edges || [];
ok(applied.length === 6 && skipped.length === 0 && edges.length === 6 && appRes?.fallbackUsed !== true, 'C4 显式关系 6/6 applied、skipped=0、无自动兜底', JSON.stringify({ a: applied.length, s: skipped }));
const edgeByRel = new Map(edges.map((e) => [e.metadata?.relationId || e.id, e]));
const nodeById = new Map();
for (const tr of player.tracks || []) for (const n of tr.nodes || []) nodeById.set(String(n.id), n);
let nidOk = 0, legalCount = 0, preflightOk = 0, warnCount = 0, exact = 0;
for (const r of rels) {
  const e = edgeByRel.get(r.id); if (!e) continue;
  const atk = nodeById.get(String(e.attackNodeId)), def = nodeById.get(String(e.defenseNodeId));
  if (atk && def && String(atk.id) === r.attackNid && String(def.id) === r.defenseNid) nidOk++;
  const pfr = preflightCombatForHost(player, { edgeId: e.id });
  if (pfr.ok) preflightOk++;
  warnCount += (pfr.warnings || []).length;
  const rc = resolveCardPreset(atk.type);
  if (rc.ok && (rc.partners || []).includes(def.type)) legalCount++;
  const cA = resolveNodeCombatTiming(atk, 'attack').contactAt, cD = resolveNodeCombatTiming(def, 'defense').contactAt;
  if (Math.abs(cA - cD) < 1e-3) exact++;
}
ok(nidOk === 6, 'C5 nid 锚定 6/6');
ok(legalCount === 6, 'C6 6 对攻防均在合法配对表内');
ok(preflightOk === 6 && warnCount === 0, 'C7 6 条边 preflight 全 ok 且 0 警告（无 w10-out-of-range）', `ok=${preflightOk} warn=${warnCount}`);
ok(exact === 6, 'C8 攻/守接触时刻差 <1e-3s（6/6）');
const contactTs = rels.map((r) => Number(edgeByRel.get(r.id).defenseContactAt));
const wantedT = [10.8, 15.0, 19.2, 23.4, 27.9, 32.0];
ok(contactTs.length === 6 && contactTs.every((t, i) => approx(t, wantedT[i], 0.011)), 'C9 接触时刻贴合设计 10.8/15.0/19.2/23.4/27.9/32.0', JSON.stringify(contactTs.map(R3)));
let curveBad = [], peakDelayOk = true;
for (const r of meleeRels) {
  const e = edgeByRel.get(r.id), T = Number(e.defenseContactAt);
  const atk = nodeById.get(String(e.attackNodeId)), def = nodeById.get(String(e.defenseNodeId));
  const b = R4(T - Math.max(Number(atk.time), Number(def.time)));
  const rise = R4(Math.min(b, RISE_BY_REL[r.id] ?? b));
  const af = R4(Math.min(Number(atk.time) + Number(atk.duration), Number(def.time) + Number(def.duration)) - T);
  const peak = R3(1.6 + Math.min(1.1, 2.5 * b * 0.5));
  const want = [[R4(-rise), 1.6], [R4(-rise * 0.5), peak], [0, 1.6], [af, R3(1.6 + Math.min(1.3, 3.0 * af))]];
  const k = r.distanceKeys || [];
  const good = k.length === 4 && want.every((w, i) => approx(k[i].dt, w[0], 2e-3) && approx(k[i].distance, w[1], 2e-3)) && k[1].distance > 2.45 && k[1].distance <= 2.70 && k[3].distance > 2.5 && k[3].distance <= 3.0;
  if (!good) curveBad.push([r.id, JSON.stringify(k), JSON.stringify(want)]);
  const peakDelay = R4(b - rise * 0.5);
  if (!(peakDelay >= (peak - 1.6 + 0.08) / 2.5 - 1e-4)) { peakDelayOk = false; curveBad.push([r.id, 'peakDelay', peakDelay, (peak - 1.6 + 0.08) / 2.5]); }
}
ok(curveBad.length === 0, 'C10 固定防守四键包络公式逐项复算 + 峰在 -rise/2 窗中点 + 峰时刻满足真机 speedCap=2.5 预算', JSON.stringify(curveBad.slice(0, 3)));
let evadeBad = [];
for (const r of evadeRels) {
  const k = r.distanceKeys || [];
  const e = edgeByRel.get(r.id), T = Number(e.defenseContactAt);
  const atk = nodeById.get(String(e.attackNodeId)), def = nodeById.get(String(e.defenseNodeId));
  const af = R4(Math.min(Number(atk.time) + Number(atk.duration), Number(def.time) + Number(def.duration)) - T);
  if (!(k.length === 3 && approx(k[0].distance, 1.6) && approx(k[1].dt, 0) && approx(k[1].distance, 1.6) && k[2].dt > 0 && k[2].distance <= 2.75 && approx(k[2].distance, r.defenseAction === 'retreat_dodge' ? 2.5 : R3(1.6 + Math.min(1.15, 3 * af)), 2e-3))) evadeBad.push([r.id, r.defenseAction, JSON.stringify(k)]);
}
ok(evadeBad.length === 0, 'C11 移动防守三键：接触前1.6/接触帧1.6/接触后分离，retreat 2.5 其余按 3×after 封顶 2.75', JSON.stringify(evadeBad));

console.log('\n[D] 播放态量化（headless 同口径）');
function basePosOfRef(ref, t) { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : (Array.isArray(ref.node.position) ? ref.node.position : null); const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; }
const refOf = (id) => { for (const tr of player.tracks || []) for (const n of tr.nodes || []) if (String(n.id) === String(id)) return { track: tr, node: n }; return null; };
function measRaw(edge, t, state) {
  const a = refOf(edge.attackNodeId), d = refOf(edge.defenseNodeId);
  const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false, state });
  const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
  const ap = basePosOfRef(a, t), dp = basePosOfRef(d, t);
  return { base: Math.hypot(dp.x - ap.x, dp.z - ap.z), eff: Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)), offA: Math.hypot(oa.x, oa.z), offD: Math.hypot(od.x, od.z) };
}
const stats = [];
let oorTotal = 0;
for (const r of rels) {
  const e = edgeByRel.get(r.id), c = Number(e.defenseContactAt), a = refOf(e.attackNodeId), d = refOf(e.defenseNodeId);
  const keys = r.distanceKeys || [], first = keys[0].dt, last = keys[keys.length - 1].dt, isEvade = MOVE_DEF.has(r.defenseAction);
  const state = { ...player._w10Combat, edges: [e] };
  const mC = measRaw(e, c, state);
  let minEff = 99, maxEff = 0, minBase = 99, maxBase = 0, maxOffD = 0, maxOffA = 0;
  const diags = [];
  for (let dt = first - 0.15; dt <= (isEvade ? last + 0.55 : last) + 1e-9; dt += 0.02) {
    const offs = collectCombatOffsetsAtTime(player, c + dt, { useBaked: false, diagnostics: diags });
    const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 }, od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
    const ap = basePosOfRef(a, c + dt), dp = basePosOfRef(d, c + dt);
    minEff = Math.min(minEff, Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)));
    maxEff = Math.max(maxEff, Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z)));
    const base = Math.hypot(dp.x - ap.x, dp.z - ap.z); minBase = Math.min(minBase, base); maxBase = Math.max(maxBase, base);
    maxOffD = Math.max(maxOffD, Math.hypot(od.x, od.z)); maxOffA = Math.max(maxOffA, Math.hypot(oa.x, oa.z));
  }
  oorTotal += diags.filter((x) => x.code === 'w10-out-of-range').length;
  let preErr = null, postErr = null, peakProg = null, peakOffD = null, peakOffA = null, shareMeasured = null;
  if (!isEvade) {
    const t0 = Math.max(Number(a.node.time), Number(d.node.time));
    preErr = 0;
    for (let i = 0; i <= 70; i++) {
      const t = t0 + 0.02 + (c - 0.01 - (t0 + 0.02)) * (i / 70);
      preErr = Math.max(preErr, Math.abs(measRaw(e, t, state).eff - desiredDistanceAt(e, t, { contactAt: c, baseDistance: e.distance })));
    }
    postErr = 0;
    for (let i = 0; i <= 50; i++) {
      const t = c + 0.01 + (c + last - 0.01 - (c + 0.01)) * (i / 50);
      postErr = Math.max(postErr, Math.abs(measRaw(e, t, state).eff - desiredDistanceAt(e, t, { contactAt: c, baseDistance: e.distance })));
    }
    let pk = { offD: -1, offA: 0, dt: first };
    for (let dt = first; dt <= 1e-9; dt += 0.005) { const m = measRaw(e, c + dt, state); if (m.offD > pk.offD) pk = { offD: m.offD, offA: m.offA, dt }; }
    peakOffD = pk.offD; peakOffA = pk.offA; peakProg = (pk.dt - first) / (0 - first);
    const atPost = measRaw(e, c + last * 0.85, state);
    shareMeasured = (atPost.offD + atPost.offA) > 1e-6 ? atPost.offD / (atPost.offD + atPost.offA) : null;
  }
  stats.push({ id: r.id, kind: isEvade ? 'evade' : 'melee', rel: r, contact: c, baseContact: mC.base, effContact: mC.eff, postEff: measRaw(e, c + last * 0.85, state).eff, minEff, maxEff, minBase, maxBase, maxOffD, maxOffA, preErr, postErr, peakProg, peakOffD, peakOffA, shareMeasured });
}
const mStats = stats.filter((s) => s.kind === 'melee'), eStats = stats.filter((s) => s.kind === 'evade');
ok(stats.every((s) => Math.abs(s.effContact - 1.6) <= 0.01), 'D1 6 条关系接触帧实测 eff = 1.60 ±0.01m', JSON.stringify(stats.map((s) => [s.id, R3(s.effContact)])));
ok(mStats.every((s) => s.peakOffD > s.peakOffA + 0.2 && s.peakOffD >= 0.6 && s.peakOffD <= 1.15), 'D2 ★ 4 条固定防守守方峰值 > 攻方峰值 ≥0.2m 且守方峰值 0.6–1.15m', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakOffD), R3(s.peakOffA)])));
ok(mStats.every((s) => s.peakProg >= 0.45 && s.peakProg <= 0.55), 'D3 ★ 固定防守守方峰值进度 50%±5%', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakProg)])));
ok(mStats.every((s) => s.maxOffA <= 0.5), 'D4 固定防守攻方峰值 ≤0.5m');
ok(mStats.every((s) => s.shareMeasured !== null && Math.abs(s.shareMeasured - s.rel.defenseShare) <= 0.05), 'D5 ★ 固定防守实测分担比与 defenseShare 误差 ≤0.05', JSON.stringify(mStats.map((s) => [s.id, s.rel.defenseShare, s.shareMeasured === null ? null : R3(s.shareMeasured)])));
const maxPre = Math.max(...mStats.map((s) => s.preErr)), maxPost = Math.max(...mStats.map((s) => s.postErr));
ok(maxPre < 0.08 && maxPost < 0.08, `D6 ★ 固定防守接触前/后全程贴合 desiredDistanceAt，最大跟踪误差 pre=${maxPre.toFixed(4)}m post=${maxPost.toFixed(4)}m < 0.08m`);
ok(mStats.every((s) => s.minEff >= 1.55 && s.maxEff >= 2.4 && s.maxEff <= 2.95 && s.postEff >= 2.3), 'D7 固定防守全程最近 eff≥1.55m、最远 2.4–2.95m、分离后 ≥2.3m', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff), R3(s.maxEff), R3(s.postEff)])));
ok(eStats.every((s) => s.baseContact <= 3.0), 'D8 ★ 2 条移动防守接触帧基础距 ≤3.0m', JSON.stringify(eStats.map((s) => [s.id, R3(s.baseContact)])));
ok(eStats.every((s) => s.maxBase >= 3.0 && s.maxBase - s.minBase >= 1.2), 'D9 ★ 移动防守 path 把基础距拉开到 ≥3.0m（较起步增 ≥1.2m）', JSON.stringify(eStats.map((s) => [s.id, R3(s.minBase), R3(s.maxBase)])));
ok(eStats.every((s) => s.maxOffD <= 0.05 && s.maxOffA >= 0.6 && s.maxOffA <= 2.0), 'D10 ★ 移动防守守方 W10 偏移≈0、攻方追距峰值 0.6–2.0m', JSON.stringify(eStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(eStats.every((s) => s.maxEff >= 2.4 && s.maxEff <= 3.3 && s.postEff >= 2.3), 'D11 移动防守闪开后实测最远 2.4–3.3m、后段 ≥2.3m', JSON.stringify(eStats.map((s) => [s.id, R3(s.postEff), R3(s.maxEff)])));
ok(oorTotal === 0, 'D12 量化采样全程 w10-out-of-range 诊断 0 次', `oor=${oorTotal}`);
ok(rels.every((r) => Math.abs(Number(edgeByRel.get(r.id).distance ?? r.contactDistance) - 1.6) < 1e-6), 'D13 播放器边 distance 均为 1.6');

console.log('\n[E] 镜头 / 字幕 / 火花 / 叙事');
const cams = (preset.camera || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
ok(cams.length === cfg.cams && cams[0].time === 0, `E1 镜头 ${cams.length} 个且从 0s 起`);
let gapBad = [];
for (let i = 1; i < cams.length; i++) if (cams[i].time - cams[i - 1].time < cfg.minGap - 1e-6) gapBad.push([cams[i - 1].time, cams[i].time]);
ok(gapBad.length === 0, 'E2 最小切点间隔 ≥0.35s（无频闪）', JSON.stringify(gapBad));
ok(cams.every((c) => c.support === 'handheld' || c.support === 'locked_off' || c.support === 'gimbal'), 'E3 所有镜头显式 support');
const follows = cams.filter((c) => c.relation === 'follows'), moves = cams.filter((c) => c.isMovement);
ok(follows.length >= 5 && follows.every((c) => (c.subject === 'A' || c.subject === 'B') && c.support === 'handheld'), `E4 跟拍 ${follows.length} 镜 subject 均为 A/B 且 handheld`, JSON.stringify(follows.map((c) => [c.time, c.subject, c.support])));
ok(moves.length >= 2 && moves.every((c) => c.support === 'handheld' && c.subject === 'center' && Number(c.duration) > 0 && c.azimuthEnd !== undefined && c.distanceEnd !== undefined), `E5 缓慢横移/移动镜 ${moves.length} 个均 handheld 且带首尾机位/时长`, JSON.stringify(moves.map((c) => [c.time, c.duration])));
const OTS = cams.filter((c) => OTS_FAMILY.has(c.shotType));
ok(OTS.length >= 8 && OTS.every((c) => c.over && c.over !== c.subject && Number(c.distance) >= 3.7 && Number(c.distance) <= 4.6), `E6 过肩镜 ${OTS.length} 个：over 非本人、距离 3.7–4.6`, JSON.stringify(OTS.filter((c) => !(c.over && c.over !== c.subject)).map((c) => c.time)));
ok(cams.filter((c) => c.shotType === 'LOW_ANGLE').length >= 5 && cams.filter((c) => c.shotType === 'CLOSE_UP').length >= 3 && cams.some((c) => c.subject === 'C' && c.shotType === 'CLOSE_UP') && cams.filter((c) => c.anchor === 'right_hand').length >= 3, 'E7 低机位贴泥地 ≥5、反应特写 ≥3 含 C 旁观者反应、手/钝刀锚点 ≥3');
const typeCount = {};
for (const c of cams) typeCount[c.shotType] = (typeCount[c.shotType] || 0) + 1;
ok((typeCount.MEDIUM_WIDE || 0) >= 8 && (typeCount.WIDE || 0) >= 2 && (typeCount.EXTREME_WIDE || 0) >= 2, 'E8 中全景/远景为主，开场与收尾均有 EXTREME_WIDE', JSON.stringify(typeCount));
// 切点贴交锋：每个接触 ±0.35 内有切点
let cutMiss = [];
for (const r of rels) { const T = Number(edgeByRel.get(r.id).defenseContactAt); if (!cams.some((c) => Math.abs(c.time - T) <= 0.36)) cutMiss.push(r.id); }
ok(cutMiss.length === 0, 'E9 6 个接触时刻 ±0.36s 内均有切点', JSON.stringify(cutMiss));
// resolveShotPose
const posMap = { center: [0, 0, 0] }; for (const ch of parsed.characters || []) posMap[ch.id] = ch.position || [0, 0, 0];
let badShot = [];
for (const c of cams) {
  if (!resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}`); continue; }
  const sp0 = posMap[c.subject]; const sp = sp0 ? { x: sp0[0], y: 16, z: sp0[2] } : null;
  const ov0 = c.over ? posMap[c.over] : null; const ov = ov0 ? { x: ov0[0], z: ov0[2] } : null;
  try { const pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); if (!pose || !Number.isFinite(pose.pos?.[0])) badShot.push(`${c.time}:NaN`); } catch (e) { badShot.push(`${c.time}:THROW`); }
}
ok(badShot.length === 0, 'E10 38 镜 resolveShotPose 全部可解', JSON.stringify(badShot.slice(0, 4)));
const subs = (preset.subtitles || []).slice().sort((a, b) => a.time - b.time);
const allText = subs.map((s) => s.text).join('\n');
ok(subs.length >= 4 && subs.length <= 5 && /钝刀试炼\/无刃/.test(allText) && /Arthur/.test(allText) && /Edward/.test(allText), 'E11 字幕明确“钝刀试炼/无刃”与 Arthur/Edward，4–5 条稀疏');
ok(subs.every((s) => ['A', 'B'].includes(s.speakerId)), 'E12 字幕 speakerId 全为 A/B');
const effects = preset.effects || [];
const meleeTimes = stats.filter((s) => s.kind === 'melee').map((s) => s.contact).sort((a, b) => a - b);
const fxTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
ok(effects.length === 0, 'E13 钝刀无刃：0 火花（不放金属碰撞火花）', JSON.stringify(effects));
ok((preset.dependencies || []).length === 0, 'E14 dependencies 为空（收尾动作以固定时序展开）');
const sbText = preset.storyboard || '';
ok(sbText.includes('低机位') && sbText.includes('泥地') && sbText.includes('场外旁观者') && sbText.includes('大面积留白') && sbText.includes('手持跟移'), 'E15 分镜写清低机位泥地、场外旁观者、手持跟移、大面积留白');

// 换导隔离
const pIso = createHeadlessCutPlayer().player;
const bride = await loadPreset('cliffDuel25');
pIso.applyMacroTextPreservingScheduling(bride.macro, {});
pIso.applyCombatRelationsFromProposal(bride.combatRelations, { autoPairFallback: false });
const r1 = pIso.applyMacroTextPreservingScheduling(text, {});
const r2 = pIso.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const isoEdges = pIso._w10Combat?.edges || [];
ok(r1?.ok === true && (r2?.applied || []).length === 6 && isoEdges.length === 6 && isoEdges.every((e) => String(e.metadata?.relationId || e.id).startsWith('lastsamurai_rel_')), 'F1 换导隔离：先导首片再导本片只留 6 条 lastsamurai_rel_* 边');

console.log(`\nP-w46-seq03-lastsamurai: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
console.log(JSON.stringify({ judgment: 'P-w46-seq03-lastsamurai', preset: cfg.id, passed, failed }));
process.exit(failed === 0 ? 0 : 1);