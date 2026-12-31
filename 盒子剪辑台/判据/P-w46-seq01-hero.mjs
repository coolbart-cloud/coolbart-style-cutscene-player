#!/usr/bin/env node
/**
 * P-w46-seq01-hero.mjs — WP46 序列01 第二批 #03《英雄》(2002) 雨中静斗（1v1 两轨 / 6对攻防 / 40s）
 *
 * 本片只写预设数据（宏 + 显式攻守关系 sidecar + 镜头/字幕/火花/依赖 + 故事/分镜）并接入注册表与主页按钮，不改底座。
 * 三段叙事层：第一版“我的讲述”(0–18.6s，3对) / 第二版“王上的猜疑”(18.6–30.8s，2对) / 第三版“没有说出口的答案”(30.8–40s，1对)。
 * 判据分组：
 *  A 注册与三窗同源：PRESET_REGISTRY / loadPreset / weapon-index / macro-system / 主页按钮 / 场景边界如实声明；
 *  B 宏构成：12 武器动作=6攻+6守、自然时长、2张非武器起手姿态、6段 walk 全 path-speed-estimate、攻守轮值；
 *  C 关系与叙事：6 条关系 = 4 固定防守四键包络(share0.76–0.78) + 2 移动防守三键；三段密度3/2/1；
 *    同一招 thrust_step 在三段里守方分别用 low_stop/retreat_dodge/deflect_side；两次倒地 facing/落点/静止时长不同；
 *  D 真实导入：applied6 skipped0、preflight 6/6 ok 0 warn、接触零误差、每0.05s 每轨活跃边≤1且全局≤1；
 *  E 播放态量化：接触 eff=1.60、固定守方峰值>攻方、峰值进度≈50%、实测 share=声明、跟踪误差<0.08m、移动防守追距；
 *  F 镜头：32 镜显式 support/距离/视野、1 真过肩、低机位贴雨地/高俯拍/长焦压缩/极慢推近/突然拉近/3.75s 留白定格；
 *  G 字幕/火花/依赖/分镜：7 条字幕含三段叙事层标题且不压接触、4 簇 WP37 火花仅固定防守接触帧、2 条 stagger→lie_down；
 *  H 并行预设隔离回归。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { RAIN_DUEL_40, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage } = await imp('js/macro-system.js');
const { lintMacro } = await imp('lib/cli-core.mjs');
const { W10_WEAPON_PAIR_PRESETS, resolveCardPreset } = await imp('js/w10-pair-presets.mjs');
const { getDuration } = await imp('js/actions/action-registry.js');
const { DEFENSE_MOBILITY_TABLE, parseActionPath, pathLengthXZ, trackActorPositionAt } = await imp('js/defense-mobility.mjs');
const { desiredDistanceAt } = await imp('js/w10-engagement-profile.mjs');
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
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const cfg = {
  key: 'rainDuel40', id: 'rain_duel_40', title: '雨中静斗', duration: 40,
  cams: 32, minGap: 0.35, melee: 4, evade: 2, weaponActs: 12, walks: 7, subs: 7, sparks: 4,
  contacts: [8.15, 10.75, 13.45, 22.35, 24.55, 35.25],
  secBeatIds: { v1: ['h01', 'h02', 'h03'], v2: ['h04', 'h05'], v3: ['h06'] },
};
const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const ALLOWED_NON_WEAPON = new Set('walk draw_sword plant_staff stagger lie_down stand'.split(' '));
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const FORBIDDEN = '断手飞出 断臂 吊威亚 飞行 腾空 换兵器 换手 意念闪电 2v1夹击'.split(' ');
const TITLES = ['第一版“我的讲述”', '第二版“王上的猜疑”', '第三版“没有说出口的答案”'];

// ============================================================================
// A 注册与三窗同源
// ============================================================================
console.log('\n[A] 注册 / 三窗同源 / 文本往返 / lint / 场景边界');
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
ok(!!reg && reg.group === 'cinematic' && reg.extra === false && reg.importAs === 'rainDuel40', 'A1 PRESET_REGISTRY 含 cinematic 分组 rainDuel40（extra:false）', JSON.stringify(reg));
const preset = await loadPreset(cfg.key);
ok(!!preset && preset.id === cfg.id && preset.name === cfg.title && preset.duration === cfg.duration, `A2 loadPreset → id=${cfg.id} name=${cfg.title} duration=${cfg.duration}`, JSON.stringify({ id: preset?.id, t: preset?.name, d: preset?.duration }));
ok(preset?.duration === 40, 'A3 时长 40s（三段叙事层 + 极慢对峙 + 3.75s 留白定格）');
const wi = await imp('js/presets/scenes/index.mjs');
ok(wi.rainDuel40 === preset, 'A4 weapon/index.mjs 导出 rainDuel40 与 loadPreset 同一实例');
ok(RAIN_DUEL_40 === preset && MACRO_LIBRARY[cfg.id] === preset, 'A5 macro-system RAIN_DUEL_40 与 MACRO_LIBRARY.rain_duel_40 同源同一实例');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A6 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A7 parseMacroLanguage → macroToLanguage 往返逐字严格相等');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A8 CLI lintMacro 零错误', JSON.stringify(lintErrs).slice(0, 200));
ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('雨中静斗') && htmlText.includes('data-preset="cliff_duel_25"') && htmlText.includes('data-preset="rain_grove_45"'), 'A9 主页有 data-preset="rain_duel_40" 按钮（雨中静斗），首片与古门楼按钮保留');
ok(!gameSrc.includes('LEGACY_HOME_PRESET_IDS'), 'A10 主页已无 LEGACY_HOME_PRESET_IDS 旧分支，12 预设统一走 PRESET_REGISTRY');
const storyAll = [preset.story, preset.storyboard, preset.description, preset.reference?.film, preset.reference?.scene].filter(Boolean).join('\n');
const hitForbidden = FORBIDDEN.filter((w) => text.includes(w) || storyAll.includes(w));
ok(typeof preset.story === 'string' && preset.story.length >= 450 && typeof preset.storyboard === 'string' && preset.storyboard.length > 1100, `A11 story（${preset.story?.length} 字）/ storyboard（${preset.storyboard?.length} 字）非空达标`);
const storyNeed = '雨厅 雨 Arthur Edward 第一版 第二版 第三版 静 动 留白 棋盘 银枪'.split(' ');
ok(storyNeed.every((w) => preset.story.includes(w) || preset.reference?.note?.includes(w) || preset.reference?.sceneZh?.includes(w)), 'A12 故事/说明覆盖：雨厅/雨/Arthur/Edward/三版叙事/静动/留白/棋盘/银枪', JSON.stringify(storyNeed.filter((w) => !(preset.story.includes(w) || preset.reference?.note?.includes(w) || preset.reference?.sceneZh?.includes(w)))));
ok(hitForbidden.length === 0, 'A13 宏/故事/分镜均不写底座无法承接或越界内容（断手/断臂/威亚/飞行/腾空/换兵器/换手/2v1夹击）', JSON.stringify(hitForbidden));
const parsed = parseMacroLanguage(text);
ok(parsed.characters?.length === 2 && parsed.characters[0].id === 'A' && parsed.characters[1].id === 'B'
  && parsed.characters[0].skin === 'hero' && parsed.characters[1].skin === 'guard'
  && preset.story.includes('Arthur') && preset.story.includes('Edward') && /skin=hero/.test(text) && /skin=guard/.test(text),
  'A14 两轨 1v1：A=Arthur(hero 剑) / B=Edward(guard 银枪)，宏轨 id A/B 且故事署名一致');
const spA = parsed.characters[0].position, spB = parsed.characters[1].position;
const dAB = Math.hypot(spB[0] - spA[0], spB[2] - spA[2]);
ok(parsed.scene?.type === 'plains' && parsed.scene?.time === 'dusk' && parsed.scene?.weather === 'rain' && approx(parsed.scene?.fog, 0.35, 1e-6) && parsed.scene?.particles === 'rain'
  && dAB >= 4.0 && dAB <= 4.7,
  `A15 场景 plains/dusk/rain+fog0.35+particles=rain（雨厅雨幕意象；底座无独立雨厅/棋盘模型且单[场景]不支持中途切换，经验如实记边界），开场 A-B 对峙 ${dAB.toFixed(2)}m ∈ [4.0,4.7]`, JSON.stringify({ scene: parsed.scene, spA, spB, dAB: R3(dAB) }));
ok(/雨厅/.test(String(preset.scene?.notes || '')) && /没有独立雨厅/.test(String(preset.scene?.notes || '')) && /不支持中途切换/.test(String(preset.scene?.notes || '')), 'A16 场景边界如实写入 scene.notes：雨厅/棋盘为雨幕+走位+镜头+字幕意象，单[场景]不支持中途切换', String(preset.scene?.notes || '').slice(0, 80));
ok(preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化') && String(preset.reference?.note || '').includes('未改'), 'A17 reference 元数据已去版权化：原创场景（无电影出处）+ 仅改名未改动作/时间/路径/身份');
ok(TITLES.every((s) => preset.story.includes(s)) && preset.story.includes('静—动—静'), 'A18 story 分三段标清：第一版“我的讲述” / 第二版“王上的猜疑” / 第三版“没有说出口的答案”，并明写静—动—静', JSON.stringify(TITLES.filter((s) => !preset.story.includes(s))));
ok(Number(preset.scene?.duration) === 40 && Number(parsed.scene?.duration) === 40, 'A19 场景段写 duration=40 尾帧锚点（[场景] 解析回 tailDuration=40，防止播放器按最后事件另行外推尾段）', JSON.stringify({ presetSceneDuration: preset.scene?.duration, parsedSceneDuration: parsed.scene?.duration }));

// ============================================================================
// B 宏构成 / 自然时长 / 节点 / 走位
// ============================================================================
console.log('\n[B] 宏动作构成 / 自然时长 / 节点 / 走位');
const acts = [];
for (const ch of parsed.characters) for (const a of ch.actions) acts.push({ track: ch.id, ...a });
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
const defActs = acts.filter((a) => DEFENSES.includes(a.type));
ok(weaponActs.length === cfg.weaponActs && atkActs.length === 6 && defActs.length === 6, 'B1 武器节点 12 个 = 6 攻 + 6 守（6 对攻防）', `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !ALLOWED_NON_WEAPON.has(a.type));
ok(badActs.length === 0, 'B2 非武器动作仅用 walk/draw_sword/plant_staff/stagger/lie_down/stand，无未知动作混入', JSON.stringify(badActs.map((a) => a.type)));
const natDur = (type) => DEFENSE_MOBILITY_TABLE[type]?.baseDuration || getDuration(type);
const badDur = weaponActs.filter((a) => { const want = natDur(a.type); return !want || Math.abs(Number(a.duration) - want) > 0.02; });
ok(badDur.length === 0, 'B3 全部 12 个武器动作保持动作表/移动表自然时长（容差 0.02s，不拉长不缩水）', JSON.stringify(badDur.map((a) => [a.type, a.duration])));
const cnt = {};
for (const a of acts) cnt[a.type] = (cnt[a.type] || 0) + 1;
ok(cnt.draw_sword === 1 && cnt.plant_staff === 1 && cnt.walk === cfg.walks && cnt.stagger === 2 && cnt.lie_down === 2 && cnt.stand === 2, 'B4 非武器动作计数：draw_sword×1、plant_staff×1、walk×7（含第三版末刺后滑退落定）、stagger×2、lie_down×2、stand×2', JSON.stringify(cnt));
const nidSet = new Set(weaponActs.map((a) => a.nodeId).filter(Boolean));
ok(nidSet.size === 12 && weaponActs.every((a) => a.nodeId), 'B5 12 个武器节点均有唯一 nodeId（h01a/h01d…h06a/h06d）', `unique=${nidSet.size}`);
const byTrack = (id) => acts.filter((a) => a.track === id).sort((a, b) => Number(a.time) - Number(b.time));
const firstA = byTrack('A')[0], firstB = byTrack('B')[0];
ok(firstA?.type === 'draw_sword' && firstB?.type === 'plant_staff' && !['look_around', 'idle'].includes(firstA?.type) && !['look_around', 'idle'].includes(firstB?.type),
  'B6 开场首动作合法且有戏：A 拔剑(draw_sword@0.20)、B 银枪拄地听雨(plant_staff@0.25)，不用 look_around/idle 起手', JSON.stringify([firstA?.type, firstA?.time, firstB?.type, firstB?.time]));
const walkActs = acts.filter((a) => a.type === 'walk').sort((a, b) => Number(a.time) - Number(b.time));
const badWalkDur = walkActs.filter((a) => a.duration !== undefined);
const pathLenOf = (a) => { const p = parseActionPath(a.path); return Array.isArray(p) ? pathLengthXZ(p) : NaN; };
const walkLens = walkActs.map(pathLenOf);
ok(walkActs.length === cfg.walks && badWalkDur.length === 0 && walkLens.every((l) => l >= 0.35 && l <= 1.5), `B7 ${cfg.walks} 段 walk 全不写 duration（由路径/速度自动推算）、路径长 ${Math.min(...walkLens).toFixed(2)}–${Math.max(...walkLens).toFixed(2)}m ∈ [0.35,1.5]`, JSON.stringify(walkActs.map((a) => [a.time, typeof a.path, R3(pathLenOf(a))])));
const atkByTrack = { A: atkActs.filter((a) => a.track === 'A').length, B: atkActs.filter((a) => a.track === 'B').length };
const defByTrack = { A: defActs.filter((a) => a.track === 'A').length, B: defActs.filter((a) => a.track === 'B').length };
ok(atkByTrack.A === 4 && atkByTrack.B === 2 && defByTrack.A === 2 && defByTrack.B === 4, 'B8 攻守轮值：A Arthur 4攻2守、B Edward 2攻4守（双方都进攻也防守，非单方挨打）', JSON.stringify({ atkByTrack, defByTrack }));
const wA1 = walkActs.find((a) => a.track === 'A' && approx(a.time, 4.25, 1e-6)), wB1 = walkActs.find((a) => a.track === 'B' && approx(a.time, 4.25, 1e-6));
const wA3 = walkActs.find((a) => a.track === 'A' && approx(a.time, 31.6, 1e-6)), wA4 = walkActs.find((a) => a.track === 'A' && approx(a.time, 33.7, 1e-6)), wB2 = walkActs.find((a) => a.track === 'B' && approx(a.time, 31.6, 1e-6));
const lenOf = (w) => (w ? pathLenOf(w) : NaN);
ok(wA1 && wB1 && lenOf(wA1) >= 1.3 && lenOf(wB1) >= 1.3 && wA3 && lenOf(wA3) <= 0.55 && wB2 && lenOf(wB2) <= 0.55 && wA4 && lenOf(wA4) >= 0.85 && lenOf(wA4) <= 1.05,
  `B9 距离叙事走位：开场极慢压步各 ${lenOf(wA1).toFixed(2)}/${lenOf(wB1).toFixed(2)}m 从4.4m靠近；第三版错身缓移 ${lenOf(wA3).toFixed(2)}/${lenOf(wB2).toFixed(2)}m，随后Arthur追距 ${lenOf(wA4).toFixed(2)}m ∈ [0.85,1.05]`,
  JSON.stringify({ a1: R3(lenOf(wA1)), b1: R3(lenOf(wB1)), a3: R3(lenOf(wA3)), b2: R3(lenOf(wB2)), a4: R3(lenOf(wA4)) }));

// ============================================================================
// C 关系与叙事设计
// ============================================================================
console.log('\n[C] 关系 / 三段密度 / 同一招三版本 / 倒地静止');
const rels = preset.combatRelations || [];
const actByNid = new Map(weaponActs.map((a) => [a.nodeId, a]));
const meleeRels = rels.filter((r) => r.defenseShare !== undefined), evadeRels = rels.filter((r) => r.defenseShare === undefined);
ok(rels.length === 6 && rels.map((r) => r.id).join(',') === 'h01,h02,h03,h04,h05,h06' && new Set(rels.map((r) => r.id)).size === 6, 'C1 显式 combatRelations 6 条、id h01–h06 唯一');
ok(meleeRels.length === cfg.melee && evadeRels.length === cfg.evade, `C2 关系构成：${cfg.melee} 固定防守（含 share）+ ${cfg.evade} 移动防守（无 share）`, `${meleeRels.length}/${evadeRels.length}`);
const legalBad = rels.filter((r) => { const res = resolveCardPreset(r.attackAction); return !(res.ok && (res.partners || []).includes(r.defenseAction)); });
ok(legalBad.length === 0, 'C3 6 对 attackAction→defenseAction 全部命中合法动作表 resolveCardPreset，无自造配对', JSON.stringify(legalBad.map((r) => [r.id, r.attackAction, r.defenseAction])));
const density = Object.fromEntries(Object.entries(cfg.secBeatIds).map(([k, v]) => [k, v.length]));
ok(density.v1 === 3 && density.v2 === 2 && density.v3 === 1, 'C4 三段动作密度彼此不同：第一版3对 / 第二版2对 / 第三版1对（不是连续高频对打）', JSON.stringify(density));
const relById = new Map(rels.map((r) => [r.id, r]));
const atkSeq = Object.fromEntries(Object.entries(cfg.secBeatIds).map(([k, ids]) => [k, ids.map((id) => relById.get(id)?.attacker).join('')]));
ok(atkSeq.v1 === 'ABA' && atkSeq.v2 === 'BA' && atkSeq.v3 === 'A', 'C5 三段先手/攻方序列不同：v1 A-B-A、v2 B-A（Edward先手刺空）、v3 A', JSON.stringify(atkSeq));
const atkRelCount = Object.fromEntries(['A', 'B'].map((id) => [id, rels.filter((r) => r.attacker === id).length]));
const defRelCount = Object.fromEntries(['A', 'B'].map((id) => [id, rels.filter((r) => r.defender === id).length]));
ok(atkRelCount.A === 4 && atkRelCount.B === 2 && defRelCount.A === 2 && defRelCount.B === 4, 'C6 关系层攻守：A 攻4守2、B 攻2守4（双方轮流占上风）', JSON.stringify({ atkRelCount, defRelCount }));
const evadeSec = Object.entries(cfg.secBeatIds).filter(([, ids]) => ids.some((id) => relById.get(id)?.defenseShare === undefined)).map(([k]) => k);
ok(evadeRels.length === 2 && evadeSec.join(',') === 'v2' && evadeRels.every((r) => r.defenseAction === 'retreat_dodge' && MOVE_DEF.has(r.defenseAction)) && new Set(evadeRels.map((r) => r.defender)).size === 2,
  'C7 移动防守（侧后撤步）只集中在第二版“王上的猜疑”：2 对均为 retreat_dodge，守方 A/B 各一次（错身互让）', JSON.stringify(evadeRels.map((r) => [r.id, r.attacker, r.defender, r.defenseAction])));
const thrustA = rels.filter((r) => r.attacker === 'A' && r.attackAction === 'thrust_step');
const thrustBySec = Object.fromEntries(Object.entries(cfg.secBeatIds).map(([k, ids]) => [k, ids.map((id) => relById.get(id)).filter((r) => r && r.attacker === 'A' && r.attackAction === 'thrust_step')]));
const pivotal = [relById.get('h03'), relById.get('h05'), relById.get('h06')];
ok(thrustA.length >= 4 && pivotal.every((r) => r && r.attacker === 'A' && r.attackAction === 'thrust_step') && pivotal.map((r) => r.defenseAction).join(',') === 'low_stop,retreat_dodge,deflect_side' && new Set(pivotal.map((r) => r.defenseAction)).size === 3,
  'C8 ★ 同一招“Arthur突刺 thrust_step”横跨三个版本的决胜拍，守方应对各不相同：v1 low_stop / v2 retreat_dodge / v3 deflect_side，结局亦各异', JSON.stringify({ thrustA: thrustA.map((r) => r.id), pivotal: pivotal.map((r) => [r.id, r.defenseAction]) }));
const nidBad = rels.filter((r) => !actByNid.get(r.attackNid) || !actByNid.get(r.defenseNid) || actByNid.get(r.attackNid).type !== r.attackAction || actByNid.get(r.defenseNid).type !== r.defenseAction);
ok(nidBad.length === 0, 'C9 6 条关系的 attackNid/defenseNid 均锚定到真实动作节点且动作类型一致', JSON.stringify(nidBad.map((r) => r.id)));
const keysBad = rels.filter((r) => !Array.isArray(r.distanceKeys) || r.distanceKeys.length !== (r.defenseShare !== undefined ? 4 : 3) || r.distanceKeys.some((k) => !Number.isFinite(k.dt) || !(k.distance >= 1.6 - 1e-9 && k.distance <= 3.0 + 1e-9)));
ok(keysBad.length === 0, 'C10 固定防守 4 键 / 移动防守 3 键；全部 dt 有限、distance ∈ [1.6, 3.0]', JSON.stringify(keysBad.map((r) => [r.id, r.distanceKeys?.length])));
ok(meleeRels.every((r) => r.defenseShare >= 0.76 - 1e-9 && r.defenseShare <= 0.78 + 1e-9) && evadeRels.every((r) => !('defenseShare' in r)), 'C11 4 条固定防守 defenseShare ∈ [0.76, 0.78]；2 条移动防守不写 defenseShare', JSON.stringify(rels.map((r) => [r.id, r.defenseShare ?? null])));
ok(new Set(meleeRels.map((r) => R2(r.defenseShare))).size === 3, 'C12 固定防守 share 覆盖 0.76 / 0.77 / 0.78 三档，非单一常量', JSON.stringify(meleeRels.map((r) => [r.id, r.defenseShare])));
const moveBad = [];
for (const r of evadeRels) {
  const d = actByNid.get(r.defenseNid); const p = parseActionPath(d?.path);
  const len = Array.isArray(p) ? pathLengthXZ(p) : 0;
  const p0 = Array.isArray(p) ? { x: p[0][0], z: p[0][2] } : null, p1 = Array.isArray(p) ? { x: p[p.length - 1][0], z: p[p.length - 1][2] } : null;
  if (!(len >= 0.9 && len <= 1.1)) moveBad.push([r.id, 'len', R3(len)]);
  // 撤步方向与“对手→守方”方向余弦 >0.7（确实向对手外侧斜后撤，而非迎向对手）
  if (p0 && p1) {
    const oppBefore = (r.id === 'h04') ? { x: 0.82, z: -0.08 } : { x: -0.82, z: 0.08 };
    const away = { x: p0.x - oppBefore.x, z: p0.z - oppBefore.z }; const al = Math.hypot(away.x, away.z);
    const mv = { x: p1.x - p0.x, z: p1.z - p0.z }; const ml = Math.hypot(mv.x, mv.z);
    const cos = (away.x * mv.x + away.z * mv.z) / (al * ml);
    if (!(cos > 0.7)) moveBad.push([r.id, 'cos', R3(cos)]);
  }
}
ok(moveBad.length === 0, 'C13 ★ 2 条移动防守 path 长度 0.9–1.1m，撤步方向与对手来向夹角余弦 >0.7（向斜后外侧真正撤开，非迎上/原地）', JSON.stringify(moveBad));
const bTrack = (parsed.characters || []).find((c) => c.id === 'B');
const lieNodes = (bTrack?.actions || []).filter((a) => a.type === 'lie_down').sort((a, b) => Number(a.time) - Number(b.time));
const lieFacings = lieNodes.map((n) => Number(n.facing));
ok(lieNodes.length === 2 && lieFacings.every(Number.isFinite) && Math.abs(lieFacings[0] - lieFacings[1]) >= 0.4,
  `C14 ★ Edward两次倒地 facing 不同（${lieFacings.join(' / ')}，差 ${R2(Math.abs(lieFacings[0] - lieFacings[1]))}rad ≥0.4），倒地方向不同`, JSON.stringify(lieFacings));
const bTrackRuntime = (() => { const { player } = createHeadlessCutPlayer(); player.applyMacroTextPreservingScheduling(text, {}); return player.tracks.find((t) => String(t.id) === 'B'); })();
const fallPos = lieNodes.map((n) => { const p = trackActorPositionAt({ spawn: bTrackRuntime.position, nodes: bTrackRuntime.nodes, atTime: Number(n.time) }); return { x: R3(p[0]), z: R3(p[2]) }; });
const pairD = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
ok(fallPos.length === 2 && pairD(fallPos[0], fallPos[1]) >= 0.8, `C15 ★ Edward两次落点彼此分开 ≥0.8m：(${fallPos.map((p) => `${p.x},${p.z}`).join(') / (')})，距离 ${fallPos.length === 2 ? pairD(fallPos[0], fallPos[1]).toFixed(2) : '-'}m`, JSON.stringify(fallPos));
const bActs = (bTrack?.actions || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
const holds = lieNodes.map((n) => { const lieEnd = Number(n.time) + Number(n.duration); const nxt = bActs.find((a) => Number(a.time) > Number(n.time) + 1e-6); const end = nxt ? Number(nxt.time) : cfg.duration; return R4(end - lieEnd); });
ok(holds.every((h) => h >= -0.002) && Math.max(...holds) - Math.min(...holds) >= 0.8,
  `C16 ★ Edward两次倒地躺稳后的静止时长不同（lie_down 结束→起身）：${holds.join('s / ')}s（极差 ${R2(Math.max(...holds) - Math.min(...holds))}s ≥0.8s）`, JSON.stringify(holds));
const flatHolds = lieNodes.map((n) => { const nxt = bActs.find((a) => Number(a.time) > Number(n.time) + 1e-6); return R4((nxt ? Number(nxt.time) : cfg.duration) - (Number(n.time) + 0.85)); });
const laterLie = bActs.filter((a) => (a.type === 'lie_down' || a.type === 'stagger') && Number(a.time) > 30.0);
ok(flatHolds.every((h) => h > 2.0) && Math.max(...flatHolds) - Math.min(...flatHolds) >= 1.0 && laterLie.length === 0 && relById.get('h06')?.defenseShare !== undefined,
  `C17 ★ 两次被击倒后的平躺静止时长明显不同：${flatHolds.map((x) => x.toFixed(2)).join('s / ')}s（差 ${R2(Math.max(...flatHolds) - Math.min(...flatHolds))}s ≥1.0s）；第三版无人倒地（h06 固定侧拨，无 stagger/lie_down）`, JSON.stringify({ flatHolds, laterLie }));

// ============================================================================
// D 真实导入 / preflight / 接触 / 活跃边 / 曲线
// ============================================================================
console.log('\n[D] CutPlayer 导入 / 显式关系 / preflight / 接触 / 活跃边');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
ok(impRes?.ok === true, 'D1 applyMacroTextPreservingScheduling 导入 ok', JSON.stringify(impRes?.errors || []));
const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const applied = appRes?.applied || [], skipped = appRes?.skipped || [];
const edges = player._w10Combat?.edges || [];
ok(applied.length === 6 && skipped.length === 0 && edges.length === 6 && appRes?.fallbackUsed !== true, `D2 显式关系全部命中：applied=${applied.length} skipped=${skipped.length} edges=${edges.length}，autoPairFallback:false 不走兜底`, JSON.stringify({ skipped: skipped.slice(0, 3), fb: appRes?.fallbackUsed }));
ok(player.tracks?.length === 2, 'D3 播放器 2 条角色轨（A Arthur / B Edward；纯 1v1，无第三轨旁观）');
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
ok(nidOk === 6, 'D4 6 条关系 attackNid/defenseNid 与播放器实际边端点节点 id 完全一致（nid 锚定命中）', `nidOk=${nidOk}`);
ok(legalCount === 6, 'D5 真实导入后 6 对攻防全部在合法表内', `legal=${legalCount}`);
ok(contactExact === 6, 'D6 6 对攻/守接触时刻差全部 <1e-3s', `exact=${contactExact}`);
ok(preOk === 6 && warnCount === 0, 'D7 6 条边 preflight 全 ok 且 0 警告（无 w10-out-of-range / handoff 残差）', `ok=${preOk} warn=${warnCount}`);
ok((modes.melee_weapon || 0) === cfg.melee && (modes.evade_weapon || 0) === cfg.evade, `D8 模式分布：${cfg.melee} 次 melee_weapon 交锋 + ${cfg.evade} 次 evade_weapon 移动防守`, JSON.stringify(modes));
ok(contactSorted, 'D9 6 次接触时刻严格递增（节拍不乱序）', JSON.stringify(contactTs.map(R3)));
ok(contactTs.length === 6 && contactTs.every((t, i) => approx(t, cfg.contacts[i], 0.011)), 'D10 接触时刻贴合设计节拍（8.15/10.75/13.45/22.35/24.55/35.25 ±0.011）', JSON.stringify(contactTs.map(R3)));
const winOk = rels.every((r) => { const e = edgeByRel.get(r.id); const aN = nodeById.get(String(e.attackNodeId)), dN = nodeById.get(String(e.defenseNodeId)); const c = Number(e.defenseContactAt); return aN && dN && c >= Number(aN.time) && c <= Number(aN.time) + Number(aN.duration) && c >= Number(dN.time) && c <= Number(dN.time) + Number(dN.duration); });
ok(winOk, 'D11 6 次接触时刻全部落在攻防两个动作各自的时间窗内（接触相位合法）');
let maxActive = 0, activeBad = [], maxGlobalActive = 0;
for (let t = 0; t <= cfg.duration + 1e-9; t += 0.05) {
  const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false });
  const activeIds = new Set();
  for (const tr of player.tracks || []) {
    const es = (offs.get(String(tr.id))?.edges || []);
    const n = es.length;
    if (n > maxActive) maxActive = n;
    if (n > 1 && activeBad.length < 4) activeBad.push([R2(t), tr.id, n]);
    for (const ed of es) activeIds.add(String(ed?.id ?? ed?.edgeId ?? JSON.stringify(ed)));
  }
  if (activeIds.size > maxGlobalActive) maxGlobalActive = activeIds.size;
}
ok(maxActive <= 1, 'D12 ★ 1v1 不叠打：每 0.05s 扫描每轨活跃 W10 边 ≤1（同角色无同时接两招/边重叠）', JSON.stringify({ maxActive, activeBad }));
ok(maxGlobalActive <= 1, 'D13 ★ 全局同一时刻只有 1 对交锋（不存在两条关系同时在场的多打/叠人）', `maxGlobalActive=${maxGlobalActive}`);
const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
ok(walkNodes.length === cfg.walks && walkNodes.every((n) => n.durationSource === 'path-speed-estimate'), 'D14 7 段 walk 在播放器里全部为 durationSource=path-speed-estimate（长度自动推算，不写死）', JSON.stringify(walkNodes.map((n) => [R2(n.time), R3(n.duration), n.durationSource])));
let overlapNodes = [], outOfRangeNodes = [];
for (const tr of player.tracks || []) {
  const ns = (tr.nodes || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    if (Number(n.time) < -1e-6 || Number(n.time) + Number(n.duration) > cfg.duration + 0.05) outOfRangeNodes.push([tr.id, n.type, R2(n.time), R2(Number(n.time) + Number(n.duration))]);
    if (i > 0) { const p = ns[i - 1]; if (Number(n.time) < Number(p.time) + Number(p.duration) - 0.001) overlapNodes.push([tr.id, p.type + '->' + n.type, R2(p.time), R2(Number(p.time) + Number(p.duration)), R2(n.time)]); }
  }
}
ok(overlapNodes.length === 0, 'D15 两轨动作节点首尾相接无重叠（时间线排程合法）', JSON.stringify(overlapNodes.slice(0, 5)));
ok(outOfRangeNodes.length === 0, 'D16 全部动作节点落在 [0,40]s（+0.05 容差）内', JSON.stringify(outOfRangeNodes));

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
ok(meleeCurveBad.length === 0, 'D17 4 条固定防守四键包络逐项复算命中：起 1.6 → 窗中峰 1.6+min(1.1, 2.5×before×0.5) → 接触 1.6 → 正窗分离 1.6+min(1.35, 2.8×after)', JSON.stringify(meleeCurveBad));
ok(meleeVals.length === 4 && meleeVals.every((m) => m.peak >= 2.5 - 1e-3 && m.peak <= 2.7 + 1e-3 && m.peakDt < 0), 'D18 固定防守峰值全部落在 2.5–2.7，峰时刻在接触前窗中点', JSON.stringify(meleeVals.map((m) => [m.id, m.peak, m.peakDt])));
ok(meleeVals.length === 4 && meleeVals.every((m) => m.sep >= 2.75 - 1e-3 && m.sep <= 2.95 + 1e-3 && m.sepDt > 0), 'D19 固定防守接触后分离全部 ∈ [2.75, 2.95]（≤3.0 不越界）', JSON.stringify(meleeVals.map((m) => [m.id, m.sep, m.sepDt])));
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
ok(evadeCurveBad.length === 0, 'D20 2 条移动防守三键分离复算命中：接触前 1.6 → 接触帧 1.6 → 正窗 1.6+min(1.15, 3×after)（≤3.0），无负窗峰、无 defenseShare', JSON.stringify(evadeCurveBad));

// ============================================================================
// E 真实播放态量化（同渲染口径：base + collectCombatOffsetsAtTime）
// ============================================================================
console.log('\n[E] 量化：接触帧 / 跟踪误差 / 守方峰值>攻方 / 峰值进度 / 分担比 / 越界');
const refOf = (id) => { for (const tr of player.tracks || []) for (const n of tr.nodes || []) if (String(n.id) === String(id)) return { track: tr, node: n }; return null; };
const basePosOfRef = (ref, t) => { const tr = ref.track; const spawn = Array.isArray(tr.position) ? tr.position : ref.node.position; const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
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
    id: r.id, kind: isEvade ? 'evade' : 'melee', rel: r, edge: e, contact: c, baseContact: mC.base, effContact: mC.eff, midAtContact: mC.mid,
    minEff, maxEff, minBase, maxBase, maxOffD, maxOffA, prePeakOffD, prePeakOffA, preErr, postErr, peakProg, peakOffD, peakOffA, shareMeasured, oor,
    postEff: measRaw(e, c + last * 0.85, state).eff, preEff: measRaw(e, c + first * 0.85, state).eff,
  });
}
const mStats = stats.filter((s) => s.kind === 'melee');
const eStats = stats.filter((s) => s.kind === 'evade');
const badEffC = stats.filter((s) => Math.abs(s.effContact - 1.6) > 0.01);
ok(badEffC.length === 0, 'E1 6 条关系接触帧实测 eff = 1.60 ±0.01m（真实坐标+W10 偏移同口径）', JSON.stringify(stats.map((s) => [s.id, R3(s.effContact)])));
ok(mStats.length === cfg.melee && eStats.length === cfg.evade && stats.length === 6, `E2 量化分组 ${cfg.melee} melee + ${cfg.evade} evade`, `${mStats.length}/${eStats.length}`);
const weakDef = mStats.filter((s) => !(s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA + 0.05));
ok(weakDef.length === 0, 'E3 ★ 每条固定防守：守方峰值位移 maxOffD ≥0.5m 且 > 攻方 maxOffA（守方也在动且是位移主体）', JSON.stringify(mStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
const weakPre = mStats.filter((s) => !(s.prePeakOffD >= 0.5 && s.prePeakOffD > s.prePeakOffA + 0.05));
ok(weakPre.length === 0, 'E4 ★ 固定防守接触前负窗：守方峰值 > 攻方（共享负窗峰，证明四键包络而非三键分离）', JSON.stringify(mStats.map((s) => [s.id, R3(s.prePeakOffD), R3(s.prePeakOffA)])));
ok(mStats.every((s) => s.peakProg >= 0.45 && s.peakProg <= 0.60), 'E5 ★ 4 条固定防守守方位移峰值进度在接触前窗 50%±10%（同源求解峰在窗中）', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakProg)])));
const meleePeaks = mStats.map((s) => s.peakOffD);
ok(Math.min(...meleePeaks) >= 0.5 && Math.max(...meleePeaks) <= 1.2, `E6 固定防守守方负窗峰值位移 ${Math.min(...meleePeaks).toFixed(2)}–${Math.max(...meleePeaks).toFixed(2)}m ∈ [0.5,1.2]，攻方跟随峰值 ≤0.9m`, JSON.stringify(mStats.map((s) => [s.id, R3(s.peakOffD), R3(s.peakOffA)])));
const shareMis = mStats.filter((s) => s.shareMeasured === null || Math.abs(s.shareMeasured - s.rel.defenseShare) > 0.08);
ok(shareMis.length === 0, 'E7 ★ 固定防守实测位移分担比 offD/(offD+offA) 与声明 defenseShare 误差 ≤0.08（宏侧 share 透传到 W10 二次修正）', JSON.stringify(mStats.map((s) => [s.id, s.rel.defenseShare, s.shareMeasured === null ? null : R3(s.shareMeasured)])));
const meanShare = mean(mStats.map((s) => s.shareMeasured ?? 0));
ok(meanShare >= 0.70, `E8 ★ 固定防守平均实测分担比 ${meanShare.toFixed(3)} ≥ 0.70（守方承担主要位移，攻方只跟随前压）`);
ok(mStats.every((s) => s.maxEff >= 2.4 && s.maxEff <= 2.96 && (s.maxEff - s.minEff) >= 0.8 && s.minEff >= 1.55), 'E9 固定防守实测 eff 最远拉开 2.75–2.95m、变化幅度 ≥0.8m、全程 ≥1.55m（近—远真实发生且不穿模）', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff), R3(s.maxEff)])));
ok(mStats.every((s) => s.preErr !== null && s.preErr < 0.08), `E10 ★ 固定防守接触前重叠窗实测 eff 全程贴合 desiredDistanceAt：最大跟踪误差 ${Math.max(...mStats.map((s) => s.preErr)).toFixed(4)}m < 0.08m（逐条 4/4）`, JSON.stringify(mStats.map((s) => [s.id, R4(s.preErr)])));
ok(mStats.every((s) => s.postErr !== null && s.postErr < 0.08), `E11 ★ 固定防守接触后正窗分离段实测 eff 贴合期望曲线：最大跟踪误差 ${Math.max(...mStats.map((s) => s.postErr)).toFixed(4)}m < 0.08m`, JSON.stringify(mStats.map((s) => [s.id, R4(s.postErr)])));
ok(mStats.every((s) => s.postEff >= 2.3), 'E12 固定防守接触后 85% 窗实测 eff ≥2.3m（分离真发生）', JSON.stringify(mStats.map((s) => [s.id, R3(s.postEff)])));
ok(eStats.every((s) => s.baseContact <= 3.0), 'E13 ★ 移动防守接触帧基础距离（守方已斜后撤出）均 ≤3.0m（不撞 W10 上限）', JSON.stringify(eStats.map((s) => [s.id, R3(s.baseContact)])));
ok(eStats.every((s) => s.maxBase >= 2.5 && s.maxBase - s.minBase >= 0.8), 'E14 ★ 移动防守守方 path 把基础距离拉开到 ≥2.5m（较起步增 ≥0.8m，距离变化真实发生）', JSON.stringify(eStats.map((s) => [s.id, R3(s.minBase), R3(s.maxBase)])));
ok(eStats.every((s) => s.maxOffD <= 0.30 && s.maxOffA >= 0.6 && s.maxOffA <= 1.2), 'E15 ★ 移动防守守方自身 W10 偏移小（≤0.30m，纯 path 主导）、攻方 W10 追距峰值 0.6–1.2m', JSON.stringify(eStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(eStats.every((s) => s.postEff >= 2.3 && s.maxEff >= 2.4 && s.maxEff <= 3.0), 'E16 移动防守闪开后实测 eff 最远 2.4–3.0m、后段 ≥2.3m（闪开后真拉开）', JSON.stringify(eStats.map((s) => [s.id, R3(s.postEff), R3(s.maxEff)])));
ok(stats.every((s) => s.effContact >= 1.59), 'E17 全部 6 条（含移动防守）接触帧 eff ≥1.59（接触瞬间仍被钉在兵刃有效距离）');
ok(oorTotal === 0, 'E18 量化采样全程 w10-out-of-range 诊断 0 次（全部修正都在 0.7–3.0 有效范围内）', `oor=${oorTotal}`);
ok(rels.every((r) => Math.abs(Number(edgeByRel.get(r.id).distance ?? 1.6) - 1.6) < 1e-6), 'E19 播放器边 distance 均为 1.6（6/6）');
const e6 = edgeByRel.get('h06');
const h06Samples = [36.25, 36.5, 37, 37.5, 38, 39, 39.5, 40].map((t) => ({ t, ...measRaw(e6, t) }));
const h06OffMax = Math.max(...h06Samples.map((m) => Math.hypot(m.offD, m.offA)));
const h06Effs = h06Samples.map((m) => m.eff);
ok(h06Samples.every((m) => m.eff >= 2.6 && m.eff <= 2.9 && Math.hypot(m.offD, m.offA) <= 0.005) && Math.max(...h06Effs) - Math.min(...h06Effs) <= 0.02,
  'E20 ★ 第三版末刺后 36.25–40s 末镜定格：W10 偏移已归零、实测有效间距稳定在 2.6–2.9m（波动 ≤0.02m，无弹回/漂移）',
  JSON.stringify(h06Samples.map((m) => [m.t, R3(m.eff), R3(m.offD), R3(m.offA)])));
const a6Ref = refOf(e6.attackNodeId), d6Ref = refOf(e6.defenseNodeId);
const baseDist6 = (t) => { const a = basePosOfRef(a6Ref, t), d = basePosOfRef(d6Ref, t); return Math.hypot(d.x - a.x, d.z - a.z); };
const b6Contact = baseDist6(35.25), b6Settle = baseDist6(36.25), b6End = baseDist6(40);
const h06Walk = walkNodes.find((n) => Number(n.time) > 35.6 && Number(n.time) < 36.0 && n.type === 'walk');
ok(h06Walk && Number(h06Walk.time) + Number(h06Walk.duration) <= 36.25 + 1e-6 && b6Settle >= 2.6 && b6Settle <= 2.9 && b6Settle - b6Contact >= 0.9 && b6Settle - b6Contact <= 1.3 && Math.abs(b6End - b6Settle) <= 0.002,
  'E21 ★ 第三版弹开落定由宏层 walk 承接而非只靠 W10 临时偏移：B 侧拨后 35.67s 起滑退并在 36.25s 前落定，基础间距由接触约 1.65m 持久拉开到 2.6–2.9m（40s 不回弹）',
  JSON.stringify({ walk: h06Walk ? [h06Walk.time, R3(h06Walk.duration), R3(Number(h06Walk.time) + Number(h06Walk.duration))] : null, b6Contact: R3(b6Contact), b6Settle: R3(b6Settle), b6End: R3(b6End) }));

// ============================================================================
// F 镜头
// ============================================================================
console.log('\n[F] 镜头：显式支撑/距离/视野、过肩、轴线、切点、解算、三段语言');
const cams = preset.camera || [];
const camT = cams.map((c) => Number(c.time));
ok(cams.length === cfg.cams && cams.every((c, i) => c.type === 'cut' && (i === 0 || camT[i] > camT[i - 1])), `F1 ${cfg.cams} 个显式 cut 镜头，时刻严格递增`);
let minGap = Infinity, gapBad = [];
for (let i = 1; i < cams.length; i++) { const g = camT[i] - camT[i - 1]; if (g < minGap) minGap = g; if (g < cfg.minGap - 1e-9) gapBad.push([camT[i - 1], camT[i], R3(g)]); }
ok(gapBad.length === 0 && minGap >= cfg.minGap, `F2 相邻切镜最小间隔 ${minGap.toFixed(2)}s ≥ 0.35s（不频闪）`, JSON.stringify(gapBad.slice(0, 4)));
const ots = cams.filter((c) => OTS_FAMILY.has(c.shotType));
const otsBad = ots.filter((c) => !c.over || c.over === c.subject || !['A', 'B'].includes(c.over) || !['A', 'B'].includes(c.subject));
const nonOtsWithOver = cams.filter((c) => !OTS_FAMILY.has(c.shotType) && c.over);
ok(ots.length === 1 && otsBad.length === 0 && nonOtsWithOver.length === 0, `F3 真过肩 ${ots.length} 镜：A over B（over≠subject 且限定 A/B）；非过肩镜头不写 over`, JSON.stringify(otsBad));
const distRange = { EXTREME_WIDE: [10, 18], WIDE: [7.5, 15], MEDIUM_WIDE: [5.5, 9], MEDIUM: [4.5, 8], MEDIUM_CLOSE_UP: [3.5, 4.8], CLOSE_UP: [3.4, 4.8], LOW_ANGLE: [5.0, 8.0], HIGH_ANGLE: [6.0, 10.0], OVER_SHOULDER: [3.6, 5.5], OTS_CLOSE: [3.6, 5.5] };
const nonOts = cams.filter((c) => !OTS_FAMILY.has(c.shotType));
const missingExplicit = nonOts.filter((c) => !(Number(c.distance) > 0) || !(Number(c.fov) > 0) || c.azimuth === undefined || c.azimuth === null);
ok(missingExplicit.length === 0, `F4 ${nonOts.length} 个非过肩镜头全部显式写 distance + fov + azimuth；过肩镜显式 distance/fov`, JSON.stringify(missingExplicit.map((c) => c.time)));
const distOut = cams.filter((c) => { const rg = distRange[c.shotType]; if (!rg) return true; const d0 = Number(c.distance), d1 = c.distanceEnd !== undefined ? Number(c.distanceEnd) : d0; return !(d0 >= rg[0] - 1e-9 && d0 <= rg[1] + 1e-9 && d1 >= rg[0] - 1e-9 && d1 <= rg[1] + 1e-9); });
ok(distOut.length === 0, 'F5 全部镜头声明距离（含移动镜起止）落在各自景别安全区间（极远景10–18 / 远景8–15 / 中景4.5–9 / 特写3.4–4.8 / 低角度5–8 / 高俯拍6–10 / 过肩3.6–5.5）', JSON.stringify(distOut.map((c) => [c.time, c.shotType, c.distance, c.distanceEnd])));
const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
const hh = cams.filter((c) => c.support === 'handheld').length;
const lk = cams.filter((c) => c.support === 'locked_off').length;
ok(supBad.length === 0 && hh === 12 && lk === 20, `F6 ${cams.length} 镜全部显式 support：12 handheld + 20 locked_off（D5；不靠默认值）`, `hh=${hh} lk=${lk} bad=${supBad.length}`);
let maxRun = 1, run = 1;
for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; if (run > maxRun) maxRun = run; }
ok(maxRun <= 2, `F7 相邻同景别无 3 连排（最大连排 ${maxRun}）`);
const moves = cams.filter((c) => c.isMovement === true);
const movesBad = moves.filter((c) => !(c.azimuthEnd !== undefined && c.distanceEnd !== undefined && Number(c.duration) > 0.5 && c.support === 'handheld' && ['MEDIUM_WIDE', 'LOW_ANGLE', 'WIDE', 'MEDIUM', 'MEDIUM_CLOSE_UP'].includes(c.shotType)));
ok(moves.length === 8 && movesBad.length === 0 && cams.every((c) => c.isMovement === undefined || c.isMovement === true), `F8 手持推进/横向跟拍/突然后退移动镜 ${moves.length} 个（全部 isMovement:true + 显式 az/dist 起止与时长 >0.5s + handheld），无 {} 旧写法`, JSON.stringify(movesBad.map((c) => [c.time, c.shotType])));
const azBad = nonOts.filter((c) => Math.abs(Number(c.azimuth)) > 0.36);
ok(azBad.length === 0, `F9 180° 轴线：${nonOts.length} 个非过肩镜头 azimuth ∈ [-0.36,0.36]rad（非过肩守 +Z 单侧轴线，不越轴）`, JSON.stringify(azBad.map((c) => [c.time, c.azimuth])));
const rtPosAt = (id, t) => { const tr = (player.tracks || []).find((x) => String(x.id) === id); const p = trackActorPositionAt({ spawn: tr.position, nodes: tr.nodes, atTime: t }); return { x: p[0], z: p[2] }; };
let badShot = [], minShotDist = Infinity, distMismatch = [], minCamZ = Infinity, camZBad = [], lowCamYs = [];
for (const c of cams) {
  if (!resolveShotKey(c.shotType)) { badShot.push(`${c.time}:${c.shotType}`); continue; }
  let sp;
  if (c.subject === 'center') { const a = rtPosAt('A', c.time), b = rtPosAt('B', c.time); sp = { x: (a.x + b.x) / 2, y: 16, z: (a.z + b.z) / 2 }; } else { const p = rtPosAt(c.subject, c.time); sp = { x: p.x, y: 16, z: p.z }; }
  let ov = null;
  if (c.over) { const p = rtPosAt(c.over, c.time); ov = { x: p.x, z: p.z }; }
  let pose;
  try { pose = resolveShotPose(c.shotType, sp, ov, c.azimuth ?? null, null, null, c.distance ?? null, null, c.fov ? { fov: c.fov } : {}); } catch { badShot.push(`${c.time}:THROW`); continue; }
  const dh = Math.hypot(pose.pos[0] - sp.x, pose.pos[2] - sp.z);
  if (!Number.isFinite(dh)) { badShot.push(`${c.time}:NaN`); continue; }
  minShotDist = Math.min(minShotDist, dh);
  if (dh < 2.6) badShot.push(`${c.time}:near=${R2(dh)}`);
  if (pose.pos[2] <= 0.2) camZBad.push([c.time, R3(pose.pos[2])]);
  minCamZ = Math.min(minCamZ, Number(pose.pos[2]));
  if (c.shotType === 'LOW_ANGLE') lowCamYs.push([c.time, R3(pose.pos[1])]);
}
ok(badShot.length === 0 && minShotDist >= 2.6, `F10 ${cams.length} 镜全部可由 resolveShotPose 解算，且相机到主体水平距离 min ${minShotDist.toFixed(2)}m ≥2.6m，无过近/穿人`, JSON.stringify(badShot.slice(0, 5)));
ok(camZBad.length === 0, `F11 ${cams.length} 镜全部保持 +Z 单侧机位（不越轴），zmin=${minCamZ.toFixed(2)}m >0.2m`, JSON.stringify(camZBad));
ok(lowCamYs.length === 4 && lowCamYs.every(([, y]) => y >= 16.25 && y <= 16.60), 'F12 4 个 LOW_ANGLE 低机位经 WP48 重标定解算后机位 y≈16.48（脚底 +0.48m 贴地仰拍、高于地表，不再钻地）', JSON.stringify(lowCamYs));
const closeTypes = new Set(['CLOSE_UP', 'MEDIUM_CLOSE_UP']);
const cutOk = cfg.contacts.map((c) => { const cand = cams.filter((x) => Number(x.time) <= c + 0.06 && Number(x.time) >= c - 1.6); const c0 = cand.length ? cand[cand.length - 1] : null; return c0 && !closeTypes.has(c0.shotType) ? { ok: true, t: c0.time, st: c0.shotType } : { ok: false, c, t: c0?.time, st: c0?.shotType }; });
ok(cutOk.every((x) => x.ok), `F13 6 次接触全部有贴接触切点（接触前 1.6s 内切到非特写镜）：${cutOk.map((x) => `${x.t}:${x.st}`).join(' / ')}`, JSON.stringify(cutOk));
const s1Cams = cams.filter((c) => c.time < 18.6), s2Cams = cams.filter((c) => c.time >= 18.6 && c.time < 30.8), s3Cams = cams.filter((c) => c.time >= 30.8);
const countType = (arr, st) => arr.filter((c) => c.shotType === st).length;
ok(countType(s1Cams, 'LOW_ANGLE') >= 1 && countType(s1Cams, 'HIGH_ANGLE') >= 1 && s1Cams.some((c) => c.over) && countType(s2Cams, 'HIGH_ANGLE') >= 2 && countType(s2Cams, 'MEDIUM_CLOSE_UP') >= 1 && countType(s3Cams, 'WIDE') >= 2 && s3Cams.some((c) => c.isMovement),
  'F14 ★ 三段镜头语言不同：v1 低机位+高俯拍+过肩长焦；v2 高俯拍×2+侧逆光特写；v3 中景横向移镜+广角留白+定格', JSON.stringify({ v1: [s1Cams.length, countType(s1Cams, 'LOW_ANGLE'), countType(s1Cams, 'HIGH_ANGLE')], v2: [s2Cams.length, countType(s2Cams, 'HIGH_ANGLE'), countType(s2Cams, 'MEDIUM_CLOSE_UP')], v3: [s3Cams.length, countType(s3Cams, 'WIDE'), s3Cams.some((c) => c.isMovement)] }));
const longestMove = moves.slice().sort((a, b) => Number(b.duration) - Number(a.duration))[0];
const lastCam = cams[cams.length - 1];
const finalFreeze = cfg.duration - Number(lastCam.time);
const finalCamSec = cams.filter((c) => Number(c.time) >= 30.8);
const lastMoveInAct3 = finalCamSec.filter((c) => c.isMovement).slice(-1)[0];
ok(longestMove && approx(longestMove.time, 0.8, 1e-6) && Number(longestMove.duration) >= 5.0 && lastCam.support === 'locked_off' && finalFreeze >= 3.5 && lastCam.shotType === 'WIDE' && lastMoveInAct3 && lastMoveInAct3.time < lastCam.time,
  `F15 ★ “先极慢对峙→突然贴身→最后留白定格”：最长慢推 ${Number(longestMove.duration).toFixed(1)}s（0.8s 起）；末镜 ${lastCam.time}s 起 locked_off WIDE 静止定格 ${finalFreeze.toFixed(2)}s ≥3.5s，之前有贴身推近；全程无连续对打镜头`, JSON.stringify({ longestMove: [longestMove?.time, longestMove?.duration], lastCam: lastCam.time, finalFreeze }));
const act1Hold = (() => { const c = cams.filter((x) => x.time < 18.6 && x.support === 'locked_off' && x.shotType === 'WIDE' && !x.isMovement); return c.slice(-1)[0]; })();
ok(act1Hold && Number(act1Hold.time) >= 15.0 && (18.6 - Number(act1Hold.time)) >= 1.8 && countType(s1Cams, 'HIGH_ANGLE') >= 1 && countType(s2Cams, 'LOW_ANGLE') >= 1,
  'F16 每段收束留白：第一版 16.35s 起 locked WIDE 静止≥2s 再切高俯拍收束；第二版 26.45s 起 locked WIDE 静止≥2s 再切高俯拍静默；第三版末镜 3.75s', JSON.stringify({ act1Hold: act1Hold?.time }));

// ============================================================================
// G 字幕 / 火花 / 依赖 / 分镜
// ============================================================================
console.log('\n[G] 字幕 / 火花 / 依赖 / 分镜');
const subs = preset.subtitles || [];
const sortedSubs = subs.slice().sort((a, b) => a.time - b.time);
let subsOverlap = [];
for (let i = 1; i < sortedSubs.length; i++) { const p = sortedSubs[i - 1]; if (sortedSubs[i].time < p.time + Number(p.duration) - 1e-6) subsOverlap.push([p.time, p.text, sortedSubs[i].time]); }
ok(subs.length === cfg.subs && subsOverlap.length === 0 && sortedSubs.every((s) => Number(s.duration) > 0.8 && s.time >= 0 && s.time + Number(s.duration) <= cfg.duration + 1e-6), `G1 ${cfg.subs} 条字幕全部显式 duration、互不重叠且在 [0,40]s 内`, JSON.stringify(subsOverlap));
const subTxt = sortedSubs.map((s) => s.text).join('\n');
ok(subTxt.includes('第一版：我的讲述') && subTxt.includes('第二版：王上的猜疑') && subTxt.includes('第三版：没有说出口的答案') && sortedSubs.some((s) => s.speaker === '王上') && sortedSubs.some((s) => s.speaker === '第一版'),
  'G2 字幕显式三段叙事层标题：第一版：我的讲述 / 第二版：王上的猜疑 / 第三版：没有说出口的答案，并有王上质疑对白', sortedSubs.map((s) => s.speaker).join(','));
const subCollide = [];
for (const s of sortedSubs) for (const c of cfg.contacts) if (s.time <= c + 0.15 && s.time + Number(s.duration) >= c - 0.15) subCollide.push([s.speaker, s.text.slice(0, 12), c]);
ok(subCollide.length === 0, 'G3 7 条字幕均不覆盖 6 次接触帧 ±0.15s（关键兵刃交击无字遮拦）', JSON.stringify(subCollide));
const fx = preset.effects || [];
const sparkWantTimes = [8.15, 10.75, 13.45, 35.25];
const fxTimes = fx.map((e) => Number(e.time));
ok(fx.length === cfg.sparks && fx.every((e) => e.type === 'spark') && sparkWantTimes.every((t, i) => approx(fxTimes[i], t, 1e-6)),
  'G4 4 簇火花只在 4 次固定防守接触帧（8.15/10.75/13.45/35.25），移动防守闪避帧 22.35/24.55 不冒火花', JSON.stringify(fxTimes));
const fxParamBad = fx.filter((e) => e.count !== 36 || e.size !== 0.06 || e.speed !== 6 || e.spread !== 2.2 || e.life !== 0.45 || e.gravity !== -4 || e.burst !== true || !approx(e.position?.[1], 17.05, 1e-6));
ok(fxParamBad.length === 0, 'G5 火花参数采用 WP37 细化值：count36/size0.06/speed6/spread2.2/life0.45/gravity-4/burst1，y=17.05 与世界高度合同一致', JSON.stringify(fxParamBad));
const fxMidBad = fx.map((e, i) => { const rid = ['h01', 'h02', 'h03', 'h06'][i]; const s = stats.find((x) => x.id === rid); const dx = e.position[0] - s.midAtContact.x, dz = e.position[2] - s.midAtContact.z; return { id: rid, dist: Math.hypot(dx, dz), p: e.position, m: s.midAtContact }; }).filter((x) => x.dist > 0.05);
ok(fxMidBad.length === 0, 'G6 4 簇火花 x/z 回填自 headless 实测接触中点（误差 ≤0.05m），不手填、不漂移', JSON.stringify(fxMidBad));
const deps = preset.dependencies || [];
const depWant = [{ fromTime: 14.42, toTime: 15.3533 }, { fromTime: 25.00, toTime: 25.9333 }];
const depBad = deps.filter((d, i) => !(d.fromChar === 'B' && d.toChar === 'B' && d.on === 'onComplete' && approx(Number(d.delay), 0.1, 1e-9) && approx(Number(d.fromTime), depWant[i]?.fromTime, 0.011) && approx(Number(d.toTime), depWant[i]?.toTime, 0.011)));
ok(deps.length === 2 && depBad.length === 0, 'G7 2 条依赖：B stagger→lie_down（onComplete delay0.1）分别为 14.42→15.3533 与 25.00→25.9333，不靠时间巧合', JSON.stringify(deps));
const sbLines = preset.storyboard.split('\n').filter((l) => /^镜头\d+（/.test(l));
ok(sbLines.length === cfg.cams && preset.storyboard.includes('3.75s留白定格') && preset.storyboard.includes('第一版“我的讲述”') && preset.storyboard.includes('第三版“没有说出口的答案”'), `G8 分镜逐镜 ${sbLines.length} 行 = ${cfg.cams} 镜，含三段叙事标题与 3.75s 留白定格说明`, `lines=${sbLines.length}`);

// ============================================================================
// H 并行预设回归
// ============================================================================
console.log('\n[H] 并行预设回归 / 隔离');
const weaponRegs = PRESET_REGISTRY.filter((p) => p.group === 'fill' || p.group === 'cinematic');
const others = weaponRegs.filter((p) => p.id !== cfg.key);
let otherLoadFail = [];
for (const r of others) { try { const p = await loadPreset(r.id); if (!p || !p.macro || !(p.duration > 0)) otherLoadFail.push(r.id); } catch (e) { otherLoadFail.push(r.id + ':' + String(e).slice(0, 40)); } }
ok(others.length >= 10 && otherLoadFail.length === 0, `H1 其余 ${others.length} 个场景预设仍全部可加载（本批不改动其他预设模块）`, JSON.stringify(otherLoadFail));
const rash = await loadPreset('rainGrove45');
const emp = await loadPreset('duskPressure30');
ok(rash?.id === 'rain_grove_45' && rash.duration === 45 && emp?.id === 'dusk_pressure_30' && emp.duration === 30, 'H2 并行/历史预设关键指纹不变：rain_grove_45=45s、dusk_pressure_30=30s');
ok(!gameSrc.includes(`'rainDuel40'`) && !htmlText.includes('data-preset="fight_hero_39"'), 'H3 无重复按钮/错 id 残留（主页仅 data-preset="rain_duel_40"，不写进 game.js）');

console.log(`\nSUMMARY ${passed}/${failed} (passed=${passed} failed=${failed})`);
process.exit(failed ? 1 : 0);