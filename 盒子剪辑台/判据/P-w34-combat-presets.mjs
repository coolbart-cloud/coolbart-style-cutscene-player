#!/usr/bin/env node
/**
 * P-w34-combat-presets.mjs — 武器攻防电影复刻预设离线判据（WP35 适配首片《断崖试剑》宏语言做足版重置）
 *
 * 本轮边界：只重置首片预设宏与判据，不改播放态/投递态底座代码。
 * 判据分两层表达这一事实：
 *  - A–F：对「宏本身已做足的品质」做严格硬断言（含文本往返严格一致、10 对接触时刻零误差、38 刀电影镜头颗粒、
 *    handheld/locked_off 交替防抖动残留、火花对齐 melee 接触帧、walk path-speed-estimate 时长来源、依赖与 W10 生命周期）。
 *  - G：对「主页投递管线后的真实结果」做事实性映照断言与缺口计数输出（当前投递侧会注入汇流副本、改写切镜节奏；
 *    不伪装成已修复，量化数据同步输出供《WP35-播放态自动调整需求工单》对账）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { CLIFF_DUEL_25, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage, macroToTimeline } = await imp('js/macro-system.js');
const { FIGHT_25 } = await imp('过期/旧预设冗余-20261228/legacy-macro-library.mjs');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { getDuration } = await imp('js/actions/action-registry.js');
const { DEFENSE_MOBILITY_TABLE, pathLengthXZ, parseActionPath } = await imp('js/defense-mobility.mjs');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost, previewCombatForHost } = await imp('lib/cli-combat.mjs');
const { resolveNodeCombatTiming, collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const { lintMacro } = await imp('lib/cli-core.mjs');

let pass = 0, fail = 0;
const fails = [];
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 300) : ''}`); }
}

const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVABLE = Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k);

console.log('[A] 注册与旧预设隔离');
check(PRESET_REGISTRY.some((p) => p.id === 'cliffDuel25' && p.group === 'fill' && p.extra === false),
  'PRESET_REGISTRY 含 fill 分组 cliffDuel25');
const loaded = await loadPreset('cliffDuel25');
check(loaded && loaded.id === 'cliff_duel_25', 'loadPreset(cliffDuel25) 返回 cliff_duel_25');
check(CLIFF_DUEL_25 === loaded, 'macro-system 的 CLIFF_DUEL_25 与 presets/index loadPreset 同源');
let legacyRejected = false;
try { await loadPreset('fight25'); } catch (_) { legacyRejected = true; }
check(legacyRejected && loaded === (await imp('js/presets/scenes/cliff-duel-25.mjs')).cliffDuel25,
  '旧 basic 预设 fight25 已退役被 loadPreset 拒绝；动态导入沿用 ?v= 与静态 export 同一模块实例');
check(MACRO_LIBRARY.cliff_duel_25 === CLIFF_DUEL_25 && FIGHT_25 && FIGHT_25.id === 'fight_25' && FIGHT_25 !== CLIFF_DUEL_25,
  'MACRO_LIBRARY 新片注册且旧 fight_25 仅保留在过期归档夹具中');

console.log('[B] 三块文本同源、文本往返严格一致与 CLI 语法合同');
const preset = CLIFF_DUEL_25;
check(preset.scene && preset.scene.type === 'mountain' && preset.scene.time === 'dawn' && preset.duration === 33,
  '场景 mountain/dawn，总时长 33s（WP41 重排：尾部补躺下收尾镜）');
check(typeof preset.story === 'string' && preset.story.length > 250 && typeof preset.storyboard === 'string' && preset.storyboard.length > 500,
  'story/storyboard 非空且与 38 镜新剧情同源重写');
const text = macroToLanguage(preset);
check(text === preset.macro, 'preset.macro === macroToLanguage(preset)');
check(macroToLanguage(parseMacroLanguage(preset.macro)) === preset.macro,
  'parseMacroLanguage → macroToLanguage 往返逐字严格相等（无字段丢失/坐标改写）');
const lintErrs = lintMacro(text);
check(Array.isArray(lintErrs) && lintErrs.length === 0, 'CLI lintMacro 零错误', JSON.stringify(lintErrs));

const parsed = parseMacroLanguage(text);
const acts = [];
for (const ch of parsed.characters || []) for (const a of ch.actions || []) acts.push({ track: ch.id, ...a });
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const attackActs = acts.filter((a) => ATTACKS.includes(a.type));
const defenseActs = acts.filter((a) => DEFENSES.includes(a.type));
check(weaponActs.length === 20 && attackActs.length === 10 && defenseActs.length === 10,
  '20 个武器动作 = 10 攻 + 10 守', `weapon=${weaponActs.length} atk=${attackActs.length} def=${defenseActs.length}`);
const allowedNonWeapon = new Set(['walk', 'draw_sword', 'sheathe_sword', 'stagger', 'lie_down']);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !allowedNonWeapon.has(a.type));
check(badActs.length === 0, '非武器动作仅用叙事/位移白名单 {walk,draw_sword,sheathe_sword,stagger,lie_down}，无 backstep/dodge 等 legacy 键混入',
  JSON.stringify(badActs.map((a) => a.type)));
check(attackActs.every((a) => !!a.target) && defenseActs.every((a) => !!a.target), '每个攻/守动作都显式声明 target 对手');
const nonPairByType = {};
for (const a of acts.filter((x) => !ALL_WEAPON.has(x.type))) nonPairByType[a.type] = (nonPairByType[a.type] || 0) + 1;
check(nonPairByType.draw_sword === 2 && nonPairByType.sheathe_sword === 1 && nonPairByType.stagger === 1 && nonPairByType.lie_down === 1 && !nonPairByType.pant_on_knee && nonPairByType.walk === 17,
  '叙事动作配置：2 拔剑 + 1 收剑 + 1 踉跄 + 1 躺下不起 + 17 段舞台化走位（旧 1 单膝跪地 / 5 段 walk 已替换；WP41 走位增密）', JSON.stringify(nonPairByType));

console.log('[C] 真实 CutPlayer 导入：自动配对 / 88 对合法 / 接触零误差 / 预检');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
check(impRes?.ok === true, 'applyMacroTextPreservingScheduling 导入 ok', JSON.stringify(impRes?.errors || []));
const edges = player._w10Combat?.edges || [];
const applied = player._lastCombatAutoPair?.applied || [];
const skipped = player._lastCombatAutoPair?.skipped || [];
check(edges.length === 10 && applied.length === 10 && skipped.length === 0, '自动配对 10 条 W10 边、0 skipped', `edges=${edges.length} skipped=${skipped.length}`);
const nodeById = new Map();
for (const tr of player.tracks || []) for (const n of tr.nodes || []) nodeById.set(n.id, n);
let legalCount = 0, preflightOk = 0, warnCount = 0, contactExact = 0;
const modes = {};
const meleeContacts = [];
for (const e of edges) {
  const atk = nodeById.get(e.attackNodeId);
  const def = nodeById.get(e.defenseNodeId);
  const r = preflightCombatForHost(player, { edgeId: e.id });
  if (r.ok) preflightOk++;
  warnCount += (r.warnings || []).length;
  const res = resolveCardPreset(atk.type);
  if (res.ok && (res.partners || []).includes(def.type)) legalCount++;
  const cA = resolveNodeCombatTiming(atk, 'attack').contactAt;
  const cD = resolveNodeCombatTiming(def, 'defense').contactAt;
  if (Number.isFinite(cA) && Number.isFinite(cD) && Math.abs(cA - cD) < 1e-6) contactExact++;
  modes[r.mode] = (modes[r.mode] || 0) + 1;
  if (r.mode === 'melee_weapon') meleeContacts.push(+cA.toFixed(4));
}
check(legalCount === 10, '10 对攻防全部在 88 对合法配对表内（resolveCardPreset）', `legal=${legalCount}`);
check(contactExact === 10, '10 对攻/守接触时刻 contactAt 差全部 <1e-6s（相位反推零误差）', `exact=${contactExact}/10`);
check(preflightOk === 10 && warnCount === 0, '10 条边 preflight 全 ok 且 0 警告', `ok=${preflightOk} warn=${warnCount}`);
check(modes.melee_weapon === 6 && modes.evade_weapon === 4, '模式分布：6 次 melee 格挡交锋 + 4 次 evade 移动防守（WP41 重排）', JSON.stringify(modes));

console.log('[D] 移动防守 path、自然时长与 walk 时长合同');
const movableNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => MOVABLE.includes(n.type)));
check(movableNodes.length === 4 && ['dodge_weapon', 'retreat_dodge', 'roll_out'].every((t) => movableNodes.some((n) => n.type === t)),
  '4 个移动防守节点覆盖全部 3 种 W10 合法移动防守键 dodge_weapon/retreat_dodge×2/roll_out', movableNodes.map((n) => n.type).join(','));
// WP41：移动防守统一改为 2.375m 斜向（径向 1.2 + 侧向 2.05），接触帧 base≈2.45~2.85 不越 preflight 3.0m 上限，
// 结束后 base 拉到 3.49m；仍不小于 defense-mobility 默认距离。
const WP41_MOVE_PATH = 2.375;
for (const n of movableNodes) {
  const pts = parseActionPath(n.path);
  const len = pts ? pathLengthXZ(pts) : 0;
  const want = WP41_MOVE_PATH;
  check(pts && Math.abs(len - want) <= 0.08 && len >= Math.max(2.0, DEFENSE_MOBILITY_TABLE[n.type].defaultDist), `${n.type} path 长度 ≈ ${want}m 且不小于 max(2.0m, 移动表默认 ${DEFENSE_MOBILITY_TABLE[n.type].defaultDist}m)（实测 ${len.toFixed(3)}m）`, JSON.stringify(n.path));
}
const weaponNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => ALL_WEAPON.has(n.type)));
const badDur = weaponNodes.filter((n) => {
  const want = DEFENSE_MOBILITY_TABLE[n.type]?.mobility === 'move' ? DEFENSE_MOBILITY_TABLE[n.type].baseDuration : getDuration(n.type);
  return !want || Math.abs(Number(n.duration) - want) > 0.02;
});
check(badDur.length === 0 && weaponNodes.length === 20, '20 个武器动作均保持动作表/移动表自然时长（未被压短拉长）', JSON.stringify(badDur.map((n) => [n.type, n.duration])));
const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
check(walkNodes.length === 17 && walkNodes.every((n) => n.durationSource === 'path-speed-estimate' && n.duration > 0.15 && n.duration < 2.0),
  '17 段舞台化 walk 全由时长合同 path-speed-estimate 自动推算时长且落在动作间隙（0.15s < dur < 2.0s）', JSON.stringify(walkNodes.map((n) => [+n.duration.toFixed(3), n.durationSource])));

console.log('[E] 40 镜电影颗粒 / 字幕 / 火花与接触帧同帧 / 依赖护栏');
check((parsed.camera || []).length === 42 && parsed.camera.every((c) => c.type === 'cut' && !(c.lane > 0) && !c.copyOf),
  '42 个自由手排 cut（无 lane 副本；38 原有 + 2 逼退/躺倒中插镜 + 2 收尾躺下镜）', `camera=${(parsed.camera || []).length}`);
const camSorted = parsed.camera.map((c) => Number(c.time)).sort((a, b) => a - b);
let minCamGap = Infinity;
for (let i = 1; i < camSorted.length; i++) minCamGap = Math.min(minCamGap, +(camSorted[i] - camSorted[i - 1]).toFixed(6));
check(minCamGap >= 0.35 - 1e-6, `原宏最小镜头间隔 ≥0.35s（实测 ${minCamGap}s，无频闪快切）`);
check(parsed.camera.filter((c) => c.over && ['OVER_SHOULDER', 'OTS_CLOSE', 'OTS_WIDE'].includes(c.shotType)).length === 17,
  '17 个过肩族景别且带 over 的真过肩镜头（无“非过肩景别误写 over 被忽略”）',
  `overAny=${parsed.camera.filter((c) => c.over).length}`);
check(parsed.camera.filter((c) => c.relation === 'follows').length === 3, '3 个 relation=follows 瞬切持续跟拍镜头');
check(parsed.camera.filter((c) => c.isMovement === true).length === 2, '2 个 moves=1 首尾机位插值跟拍镜头');
check(parsed.camera.filter((c) => c.rig === 'dolly_in').length === 1, '1 个挂载 rig=dolly_in 推镜镜头');
const supportBad = parsed.camera.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
check(supportBad.length === 0 && parsed.camera.filter((c) => c.support === 'handheld').length === 16,
  '全部镜头显式 support（16 镜 handheld + 24 镜 locked_off），杜绝 handheld 跨镜抖动残留');
const { resolveShotKey, resolveShotPose } = await imp('js/cinematic-grammar.js');
let minShotDist = Infinity;
for (const c of parsed.camera) {
  const sp = c.subject === 'A' ? { x: -0.8, y: 16, z: 0 } : c.subject === 'B' ? { x: 0.8, y: 16, z: 0 } : { x: 0, y: 16, z: 0 };
  const ov = c.over === 'B' ? { x: 0.8, z: 0 } : c.over === 'A' ? { x: -0.8, z: 0 } : null;
  const pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {});
  minShotDist = Math.min(minShotDist, Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z));
}
check(minShotDist >= 3.4, `40 镜经 resolveShotPose 实测相机水平距离全部 ≥3.4m（实测最小 ${minShotDist.toFixed(2)}m，无 0.78m 贴脸色块镜头）`);
const subs = (preset.subtitles || []).slice().sort((a, b) => a.time - b.time);
let overlap = 0;
for (let i = 0; i < subs.length; i++) {
  const end = subs[i].time + Number(subs[i].duration || 0);
  if (i + 1 < subs.length && end > subs[i + 1].time + 1e-6) overlap++;
  if (end > preset.duration + 1e-6) overlap++;
}
const firstAtk = Math.min(...attackActs.map((a) => Number(a.time)));
check(subs.length === 5 && overlap === 0 && subs[1].time + subs[1].duration <= firstAtk,
  '5 条字幕互不重叠、开场两句均在首个武器动作起手 3.15s 前结束', `firstAtk=${firstAtk} sub2End=${subs[1].time + subs[1].duration}`);
const effects = preset.effects || [];
const expectedMeleeTimes = [...meleeContacts].sort((a, b) => a - b);
const effTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
check(effects.length === 6 && effects.every((e) => e.type === 'spark' && e.position?.[1] === 17.05) && effTimes.every((t, i) => Math.abs(t - expectedMeleeTimes[i]) < 1e-6),
  '6 簇 spark 火花严格落在 6 次 melee 接触帧上（闪避不放火花），y=17.05 非地面哨兵', JSON.stringify(effTimes));
const sparkParamsOk = (e) => e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
check(effects.every((e, i) => sparkParamsOk(e) && e.id === `fx_spark_${i + 1}` && e.duration === undefined)
  && (parsed.effects || []).every((e, i) => sparkParamsOk(e) && e.id === `fx_spark_${i + 1}`),
  'WP37-02：6 簇火花 burst 单次迸发 + count=36 + 更细碎参数（size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4）+ 稳定 id，文本往返保留全部字段',
  JSON.stringify(parsed.effects?.[0]));
check((parsed.dependencies || []).length === 1, '含 1 条 [依赖] 护栏（stagger onComplete → lie_down 仰倒）');

const pm = player._buildPlayMacro();
const allPlayActs = pm.characters.flatMap((c) => c.actions);
const autoMoveCount = allPlayActs.filter((a) => a._autoMove).length;
check(pm.characters[0].actions.length === (parsed.characters[0].actions || []).length && pm.characters[1].actions.length === (parsed.characters[1].actions || []).length && autoMoveCount === 0,
  `_buildPlayMacro 动作数保持与宏一致（${(parsed.characters[0].actions || []).length}/${(parsed.characters[1].actions || []).length}），_injectAutoMove 自动补位插入 0 个`, `autoMove=${autoMoveCount}`);
const lieNode = pm.characters[1].actions.find((a) => a.type === 'lie_down');
check(lieNode && Math.abs(lieNode.time - 28.95) < 1e-6, '依赖护栏下 lie_down 播放计划时间保持 28.95s（stagger 27.95 完成后 0.1s 衔接仰倒）', `time=${lieNode?.time}`);
const tl = macroToTimeline(pm);
const spawnEvs = tl.filter((e) => e.action?.type === 'spawn_particle');
const cutEvs = tl.filter((e) => e.action?.type === 'camera_cut');
check(spawnEvs.length === 6 && cutEvs.length === 42 && cutEvs.some((e) => e.action.relation === 'follows') && cutEvs.some((e) => e.action.isMovement && e.action.azimuthEnd !== null),
  'macroToTimeline 编译出 42 个 camera_cut（透传 follows/moves）与 6 个 spawn_particle 事件');
check(spawnEvs.every((e, i) => e.action.id === `fx_spark_${i + 1}` && e.action.options?.burst === true && e.action.options?.count === 36
  && e.action.options?.size === 0.06 && e.action.options?.speed === 6 && e.action.options?.spread === 2.2 && e.action.options?.lifetime === 0.45 && e.action.options?.gravity === -4 && e.action.options?.duration === undefined),
  'WP37-02：macroToTimeline spawn_particle 携带 action.id、burst、count=36 及 size/speed/spread/lifetime/gravity，无临时 duration');

console.log('[F] W10 二次修正生命周期闸门与播放预览');
const offQuiet82 = collectCombatOffsetsAtTime(player, 8.2);
const offQuiet136 = collectCombatOffsetsAtTime(player, 13.66);
check(offQuiet82.size === 0 && offQuiet136.size === 0, '两拍间隙 8.2s 与 13.66s 无残留 W10 偏移（上一拍释放完、下一拍未起手）');
const offDodge = collectCombatOffsetsAtTime(player, 12.15);
const onlyRetreat = offDodge.size === 1 && [...offDodge.values()][0].edges?.length === 1;
check(onlyRetreat, '12.15s retreat_dodge 接触帧仅当前 1 条 evade 边贡献偏移，无历史边累加', JSON.stringify([...offDodge.keys()]));
const offEnd = collectCombatOffsetsAtTime(player, 29.5);
check(offEnd.size === 0, '收尾 29.5s 无任何 W10 残留偏移');
const pv = movableNodes[0] ? previewCombatForHost(player, { edgeId: (edges.find((e) => e.defenseNodeId === movableNodes[0].id) || edges[0]).id, sampleHz: 5 }) : null;
check(pv && pv.ok === true && Array.isArray(pv.samples) && pv.samples.length >= 3, 'CLI 同源 previewCombatForHost 预览返回非空采样');

console.log('[G] 投递管线映照（WP35 底座修复后：手排镜头优先保护）与阶段参数对照');
const { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines, applyDefaultAnchors, autoFollowWalkCuts, retimeLaneDurations, normalizeExtremeWideFraming } = await imp('js/converters/local/_nid-group.mjs');
const { injectOtsTightWalkIntoMacro } = await imp('js/translation-agent.js');
let piped = annotateMacroWithNids(preset.macro);
piped = injectGroupCopiesIntoMacro(piped);
piped = normalizeOrphanLaneLines(piped).text;
piped = injectOtsTightWalkIntoMacro(piped).text;
piped = applyDefaultAnchors(piped).text;
piped = autoFollowWalkCuts(piped).text;
piped = retimeLaneDurations(piped).text;
piped = normalizeExtremeWideFraming(piped).text;
const { player: pPiped } = createHeadlessCutPlayer();
pPiped.importMacroLanguage(piped);
const apPiped = pPiped.autoBindCombatPairsFromTimeline({ source: 'home-import-macro' });
const pmPiped = pPiped._buildPlayMacro();
const cutsPiped = macroToTimeline(pmPiped).filter((e) => e.action?.type === 'camera_cut').sort((a, b) => a.time - b.time || macroToTimeline(pmPiped).indexOf(a) - macroToTimeline(pmPiped).indexOf(b));
const gapsPiped = cutsPiped.slice(1).map((c, i) => c.time - cutsPiped[i].time);
const lt025 = gapsPiped.filter((g) => g < 0.25).length;
const minGapPiped = Math.min(...gapsPiped);
const nonCopyCutsPiped = cutsPiped.filter((c) => !c.action.copyOf && !(c.action.lane > 0)).length;
check(apPiped.applied.length === 10 && apPiped.skipped.length === 0, '投递后动作配对仍为 10/10、0 skipped（投递侧未破坏动作与配对）');
check(nonCopyCutsPiped === 42, '投递后原手排 42 个非副本 cut 节点全部仍在（未被删）', `nonCopyCuts=${nonCopyCutsPiped}`);
check(cutsPiped.length === 42 && pPiped.cameraTrack.nodes.filter((n) => n.copyOf).length === 0
  && lt025 === 0 && minGapPiped >= 0.35 - 1e-6,
  'WP35-01/02 底座修复：完整投递后零自动副本注入、总切镜保持 40、最小间隔 ≥0.35s、无 <0.25s 频闪',
  `camNodes=${pPiped.cameraTrack.nodes.length} cuts=${cutsPiped.length} minGap=${minGapPiped.toFixed(3)} lt025=${lt025}`);
console.log(`  [映照数据] 宏原生 42 刀(minGap=${minCamGap}s) → 投递后 ${cutsPiped.length} 刀(副本 ${cutsPiped.length - nonCopyCutsPiped} 个, minGap=${minGapPiped.toFixed(3)}s, <0.25s 段 ${lt025} 个)`);

// 反向护栏：去掉手排镜头只留 1 个远景的同一动作剧本，自动汇流仍照常注入正反打副本（证明未一刀切关闭自动汇流）
{
  const lines = preset.macro.split('\n');
  const kept = [];
  let inCam = false;
  for (const l of lines) {
    if (l.startsWith('[')) inCam = l.startsWith('[镜头]');
    if (inCam && /^\s*\d/.test(l)) continue;
    kept.push(l);
  }
  const sparseMacro = kept.join('\n').replace('0: cut', '0: cut') + '\n';
  // 用保留的 0: cut 之外清掉其它镜头后仅剩 1 个手排镜头
  const sparseNoExtra = kept.filter(l => !/^\d+(\.\d+)?:\s*cut\b/.test(l)).join('\n') + '\n[镜头]\n0: cut shot=EXTREME_WIDE\n';
  const sparseOut = injectGroupCopiesIntoMacro(annotateMacroWithNids(sparseNoExtra));
  const sm = parseMacroLanguage(sparseOut);
  check((sm.camera || []).some((c) => c.copyOf) && (sm.camera || []).some((c) => c.type === 'group' || c.type === 'converge'),
    'WP35-01 反向护栏：稀疏手排镜头段落仍自动注入汇流组与多机位副本（未一刀切关闭自动汇流）',
    `sparseCam=${(sm.camera || []).length} copies=${(sm.camera || []).filter((c) => c.copyOf).length}`);
}

const { createPlaybackStageSession } = await imp('js/playback-stage-session.mjs');
const rcCovDefault = createPlaybackStageSession(pPiped, {}).planStage('coverage', {});
const rcCov = createPlaybackStageSession(pPiped, {}).planStage('coverage', { roleTracks: { lead: 'A', support: 'B' }, start: 0, end: 4 });
check(rcCovDefault.status === 'blocked' && ['ready', 'no-change'].includes(rcCov.status),
  'coverage 未给角色映射时按防猜角色安全边界不自动编排（bridge 归类 skipped/missing-input）；显式 roleTracks+窗口后正常编排（ready 或已覆盖 no-change）',
  `default=${rcCovDefault.status} withRoleTracks=${rcCov.status}`);

console.log(`\nP-w34-combat-presets: ${pass}/${fail}`);
if (fail) { console.log('FAILS:', fails.join(' | ')); process.exit(1); }
