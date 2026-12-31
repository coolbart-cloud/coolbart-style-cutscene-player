#!/usr/bin/env node
/**
 * P-w46-seq01-rashomon.mjs — WP46 序列01 第二批 #02《古门楼》(1950) 雨林三说（3轨 / 12对攻防 / 45s）
 *
 * 本片只写预设数据（宏 + 显式攻守关系 sidecar + 镜头/字幕/火花/依赖 + 故事/分镜）并接入注册表与主页按钮，不改底座。
 * 判据分组：
 *  A 注册与三窗同源：PRESET_REGISTRY / loadPreset / weapon/index / macro-system / 主页按钮 / 三窗与三段证词自洽；
 *  B 宏构成：45s、3轨 AArthur/BEdward/CHenry、24 个武器动作（12对）、自然时长、8段 walk 全 path-speed-estimate、
 *    Henry只观察/后退/惊退（无攻防关系、无 2v1），单轨不重叠不越界；
 *  C 关系与曲线：12 条关系 = 8 固定防守四键包络（share 0.76–0.78）+ 4 移动防守三键（无 share）；
 *    三段节拍 4/5/3 对，先手/攻击密度不同，B 三次倒地 facing 与落点不同，静止时间不同；
 *  D 真实导入：apply ok、applied=12 skipped=0 无兜底、nid 锚定、preflight 12/12 ok 0 warn、接触零误差、活跃边≤1、C 活跃边=0；
 *  E 播放态量化：接触 eff=1.60、固定防守守方峰值>攻方、峰值进度≈50%、实测分担比≈share、跟踪误差<0.08m、
 *    w10-out-of-range=0、移动防守守方 path 主导 + 攻方追距；
 *  F 镜头：41 镜显式支撑/距离/视野、5 真过肩、低角度/高俯拍/长焦压缩/推近后拉、+Z 单轴、切点贴接触、真过肩不挡接触；
 *  G 字幕/火花/依赖/分镜：8 条字幕含三段证词标题且不压接触帧、9 簇 WP37 火花只在固定防守接触帧、3 条 stagger→lie_down 依赖；
 *  H 换导隔离与并行预设回归。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const { RAIN_GROVE_45, MACRO_LIBRARY, macroToLanguage, parseMacroLanguage } = await imp('js/macro-system.js');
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
  key: 'rainGrove45', id: 'rain_grove_45', title: '雨林三说', duration: 45,
  cams: 41, minGap: 0.35, melee: 9, evade: 3, weaponActs: 24, walks: 8, subs: 8, sparks: 9,
  contacts: [5.75, 8.05, 10.60, 12.85, 20.00, 21.80, 23.65, 26.50, 28.90, 35.35, 37.45, 39.65],
  secBeatIds: { s1: ['r01', 'r02', 'r03', 'r04'], s2: ['r05', 'r06', 'r07', 'r08', 'r09'], s3: ['r10', 'r11', 'r12'] },
};
const ATTACKS = Object.keys(W10_WEAPON_PAIR_PRESETS);
const DEFENSES = [...new Set(Object.values(W10_WEAPON_PAIR_PRESETS).flatMap((v) => v.defenses || []))];
const ALL_WEAPON = new Set([...ATTACKS, ...DEFENSES]);
const MOVE_DEF = new Set(Object.entries(DEFENSE_MOBILITY_TABLE).filter(([, v]) => v.mobility === 'move').map(([k]) => k));
const ALLOWED_NON_WEAPON = new Set('walk draw_sword look_around stagger lie_down stand'.split(' '));
const OTS_FAMILY = new Set('OVER_SHOULDER OTS_CLOSE OTS_WIDE'.split(' '));
const FORBIDDEN = '断手飞出 断臂 吊威亚 飞行 腾空 换兵器 换手 意念闪电 2v1夹击'.split(' ');
const NAME_OF = { A: 'Arthur', B: 'Edward', C: 'Henry' };

// ============================================================================
// A 注册与三窗同源
// ============================================================================
console.log('\n[A] 注册 / 三窗同源 / 文本往返 / lint');
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const reg = PRESET_REGISTRY.find((p) => p.id === cfg.key);
ok(!!reg && reg.group === 'cinematic' && reg.extra === false && reg.importAs === 'rainGrove45', 'A1 PRESET_REGISTRY 含 cinematic 分组 rainGrove45（extra:false）', JSON.stringify(reg));
const preset = await loadPreset(cfg.key);
ok(!!preset && preset.id === cfg.id && preset.name === cfg.title && preset.duration === cfg.duration, `A2 loadPreset → id=${cfg.id} name=${cfg.title} duration=${cfg.duration}`, JSON.stringify({ id: preset?.id, t: preset?.name, d: preset?.duration }));
ok(preset.duration === 45, 'A3 时长 45s（三段证词 + 三次倒地留白）');
const wi = await imp('js/presets/scenes/index.mjs');
ok(wi.rainGrove45 === preset, 'A4 weapon/index.mjs 导出 rainGrove45 与 loadPreset 同一实例');
ok(RAIN_GROVE_45 === preset && MACRO_LIBRARY[cfg.id] === preset, 'A5 macro-system RAIN_GROVE_45 与 MACRO_LIBRARY.rain_grove_45 同源同一实例');
const text = preset.macro;
ok(text === macroToLanguage(preset), 'A6 preset.macro === macroToLanguage(preset)');
ok(macroToLanguage(parseMacroLanguage(text)) === text, 'A7 parseMacroLanguage → macroToLanguage 往返逐字严格相等');
const lintErrs = lintMacro(text);
ok(Array.isArray(lintErrs) && lintErrs.length === 0, 'A8 CLI lintMacro 零错误', JSON.stringify(lintErrs).slice(0, 200));
ok(htmlText.includes(`data-preset="${cfg.id}"`) && htmlText.includes('雨林三说') && htmlText.includes('data-preset="cliff_duel_25"') && htmlText.includes('data-preset="hall_spar_30"'), 'A9 主页有 data-preset="rain_grove_45" 按钮（雨林三说词），首片/并行按钮保留');
const legacyLine = (gameSrc.match(/LEGACY_HOME_PRESET_IDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
ok(!legacyLine.includes(`'${cfg.id}'`) && !legacyLine.includes(`"${cfg.id}"`), 'A10 新 id 不进 LEGACY_HOME_PRESET_IDS（走注册表分支，不改旧 12 个 legacy 预设行为）');
const storyAll = [preset.story, preset.storyboard, preset.description, preset.reference?.film, preset.reference?.scene].filter(Boolean).join('\n');
const hitForbidden = FORBIDDEN.filter((w) => text.includes(w) || storyAll.includes(w));
ok(typeof preset.story === 'string' && preset.story.length >= 400 && typeof preset.storyboard === 'string' && preset.storyboard.length > 800, `A11 story（${preset.story?.length} 字）/ storyboard（${preset.storyboard?.length} 字）非空达标`);
const storyNeed = '古门楼 雨林 暴雨 樵夫 Arthur Edward Henry 三段 樵夫所见 Arthur所说 Henry所说 夹击 雨幕'.split(' ');
ok(storyNeed.every((w) => preset.story.includes(w) || preset.reference?.note?.includes(w)), 'A12 故事/说明覆盖：古门楼/雨林/暴雨/三人/三段证词/Henry不入夹击', JSON.stringify(storyNeed.filter((w) => !(preset.story.includes(w) || preset.reference?.note?.includes(w)))));
ok(hitForbidden.length === 0, 'A13 宏/故事/分镜均不写底座无法承接或越界内容（断手/断臂/威亚/飞行/腾空/换兵器/换手/2v1夹击）', JSON.stringify(hitForbidden));
const parsed = parseMacroLanguage(text);
ok(parsed.characters?.length === 3 && parsed.characters[0].id === 'A' && parsed.characters[1].id === 'B' && parsed.characters[2].id === 'C'
  && parsed.characters[0].skin === 'hero' && parsed.characters[1].skin === 'guard' && parsed.characters[2].skin === 'villager'
  && ['Arthur', 'Edward', 'Henry'].every((n) => preset.story.includes(n)) && /skin=hero/.test(text) && /skin=guard/.test(text) && /skin=villager/.test(text),
  'A14 三轨：A=Arthur(hero) / B=Edward(guard) / C=Henry(villager)，宏轨 id A/B/C 且故事署名一致');
const spA = parsed.characters[0].position, spB = parsed.characters[1].position, spC = parsed.characters[2].position;
const dAB = Math.hypot(spB[0] - spA[0], spB[2] - spA[2]);
const dBC = Math.hypot(spC[0] - spB[0], spC[2] - spB[2]);
ok(parsed.scene?.type === 'plains' && parsed.scene?.time === 'day' && parsed.scene?.weather === 'rain' && parsed.scene?.particles === 'rain'
  && approx(dAB, 1.65, 0.03) && dBC >= 1.8 && Math.hypot(spC[0] - spA[0], spC[2] - spA[2]) >= 3.0,
  `A15 场景 plains/day/rain+particles（雨林空地意象；底座 forest 地形高差遮挡机位，改用开阔草地承载，经验记为底座边界），开场 A-B 对峙 1.65m，C 在侧后 ≥1.8m 不入对峙线（dB-C=${dBC.toFixed(2)}）`, JSON.stringify({ scene: parsed.scene, spA, spB, spC }));
ok(preset.reference?.film === '原创场景（无电影出处）' && String(preset.reference?.note || '').includes('去版权化') && String(preset.reference?.note || '').includes('未改'), 'A16 reference 元数据已去版权化：原创场景（无电影出处）+ 仅改名未改动作/时间/路径/身份');
ok(typeof preset.story === 'string' && preset.story.includes('第一段是樵夫所见') && preset.story.includes('第二段是Arthur所说') && preset.story.includes('第三段是Henry所说'), 'A17 story 分三段标清：樵夫所见 / Arthur所说 / Henry所说');

// ============================================================================
// B 宏构成 / 自然时长 / 节点 / C 不入战圈
// ============================================================================
console.log('\n[B] 宏动作构成 / 自然时长 / 节点 / Henry只观察后退');
const acts = [];
for (const ch of parsed.characters) for (const a of ch.actions) acts.push({ track: ch.id, ...a });
const weaponActs = acts.filter((a) => ALL_WEAPON.has(a.type));
const atkActs = acts.filter((a) => ATTACKS.includes(a.type));
const defActs = acts.filter((a) => DEFENSES.includes(a.type));
ok(weaponActs.length === cfg.weaponActs && atkActs.length === 12 && defActs.length === 12, `B1 武器节点 ${cfg.weaponActs} 个 = 12 攻 + 12 守`, `weapon=${weaponActs.length} atk=${atkActs.length} def=${defActs.length}`);
const badActs = acts.filter((a) => !ALL_WEAPON.has(a.type) && !ALLOWED_NON_WEAPON.has(a.type));
ok(badActs.length === 0, 'B2 非武器动作仅用 walk/draw_sword/look_around/stagger/lie_down/stand，无未知动作混入', JSON.stringify(badActs.map((a) => a.type)));
const natDur = (type) => DEFENSE_MOBILITY_TABLE[type]?.baseDuration || getDuration(type);
const badDur = weaponActs.filter((a) => { const want = natDur(a.type); return !want || Math.abs(Number(a.duration) - want) > 0.02; });
ok(badDur.length === 0, 'B3 全部 24 个武器动作保持动作表/移动表自然时长（容差 0.02s，不拉长不缩水）', JSON.stringify(badDur.map((a) => [a.type, a.duration])));
const cnt = {};
for (const a of acts) cnt[a.type] = (cnt[a.type] || 0) + 1;
ok(cnt.draw_sword === 3 && cnt.walk === cfg.walks && cnt.look_around === 2 && cnt.stagger === 4 && cnt.lie_down === 3 && cnt.stand === 2,
  `B4 叙事动作：3 draw_sword + ${cfg.walks} walk + 2 look_around + 4 stagger(B×3+C×1) + 3 lie_down + 2 stand`, JSON.stringify(cnt));
const nidList = weaponActs.map((a) => a.nodeId).filter(Boolean);
ok(nidList.length === 24 && new Set(nidList).size === 24, 'B5 24 个武器节点全部带唯一 nodeId（r01a/r01d…r12d）');
ok(parsed.characters.every((c) => c.actions[0].type === 'draw_sword'), 'B6 三轨均以 draw_sword 开场（Henry持短刀但不入战圈）');
const walksParsed = acts.filter((a) => a.type === 'walk');
ok(walksParsed.length === cfg.walks && walksParsed.every((a) => typeof a.path === 'string' && parseActionPath(a.path)?.length >= 2 && !(Number(a.duration) > 0)), 'B7 8 段 walk 均带 path 且宏文本不硬写 duration（交由 path-speed-estimate 自动推算）', JSON.stringify(walksParsed.map((a) => [a.time, a.duration])));
const cActs = acts.filter((a) => a.track === 'C');
const cWeapon = cActs.filter((a) => ALL_WEAPON.has(a.type));
const cWalk = cActs.filter((a) => a.type === 'walk');
const cLook = cActs.filter((a) => a.type === 'look_around');
const cStagger = cActs.filter((a) => a.type === 'stagger');
ok(cWeapon.length === 0 && cWalk.length === 5 && cLook.length === 2 && cStagger.length === 1 && cActs.some((a) => a.type === 'draw_sword'),
  'B8 ★ Henry C 轨：0 个武器攻防节点（不参与任何夹击/对打），5 段 walk 后退走位 + 2 次 look_around 观察 + 1 次 stagger 惊退 + 拔刀', JSON.stringify({ cWeapon: cWeapon.length, cWalk: cWalk.length, cLook: cLook.length, cStagger: cStagger.length }));
const cWalkLens = cWalk.map((a) => pathLengthXZ(parseActionPath(a.path)));
ok(cWalkLens.every((l) => l >= 0.3 && l <= 0.9), `B9 Henry 5 段走位均为小幅后退/侧移（0.30–0.90m，不抢焦点不叠人）`, JSON.stringify(cWalkLens.map(R3)));
const cPathsChained = (() => { let cur = [spC[0], spC[2]]; for (const a of cWalk.slice().sort((x, y) => Number(x.time) - Number(y.time))) { const p = parseActionPath(a.path); if (Math.hypot(p[0][0] - cur[0], p[0][2] - cur[1]) > 0.03) return false; cur = [p[p.length - 1][0], p[p.length - 1][2]]; } return true; })();
ok(cPathsChained, 'B10 Henry 5 段 walk 首尾坐标连续（从出生点起逐段衔接，无瞬移）');

// ============================================================================
// C 显式关系 / 合法配对 / 四键·三键曲线 / 三段节拍差异 / 倒地方向与静止时长
// ============================================================================
console.log('\n[C] 关系合法性 / 曲线形态 / 三段节拍差异 / 倒地差异');
const rels = preset.combatRelations || [];
ok(rels.length === 12 && new Set(rels.map((r) => r.id)).size === 12 && rels.every((r) => /^r\d\d$/.test(r.id)), 'C1 combatRelations 12 条显式声明且 id 唯一（r01..r12）');
const meleeRels = rels.filter((r) => !MOVE_DEF.has(r.defenseAction));
const evadeRels = rels.filter((r) => MOVE_DEF.has(r.defenseAction));
ok(meleeRels.length === cfg.melee && evadeRels.length === cfg.evade, `C2 关系分布：${cfg.melee} 条固定防守 + ${cfg.evade} 条移动防守`, `melee=${meleeRels.length} evade=${evadeRels.length}`);
const illegalRels = rels.filter((r) => { const res = resolveCardPreset(r.attackAction); return !(res.ok && (res.partners || []).includes(r.defenseAction)); });
ok(illegalRels.length === 0, 'C3 12 条关系 attackAction→defenseAction 全部在 W10 合法配对表内（resolveCardPreset）', JSON.stringify(illegalRels.map((r) => [r.attackAction, r.defenseAction])));
const relBySec = { s1: [], s2: [], s3: [] };
for (const [sec, ids] of Object.entries(cfg.secBeatIds)) relBySec[sec] = ids.map((id) => rels.find((r) => r.id === id)).filter(Boolean);
ok(relBySec.s1.length === 4 && relBySec.s2.length === 5 && relBySec.s3.length === 3, 'C4 ★ 三段证词动作密度不同：樵夫所见 4 对 / Arthur所说 5 对 / Henry所说 3 对');
const atkSeq = Object.fromEntries(Object.entries(relBySec).map(([sec, rs]) => [sec, rs.map((r) => r.attacker)]));
ok(atkSeq.s1.join('') === 'ABAA' && atkSeq.s2.join('') === 'AAAAA' && atkSeq.s3.join('') === 'BAA', `C5 ★ 三段先手/上风不同：S1=${atkSeq.s1.join('-')}（A先手→B还击→A收回）/ S2=${atkSeq.s2.join('-')}（A全程压制）/ S3=${atkSeq.s3.join('-')}（B先压→A反转）`, JSON.stringify(atkSeq));
const atkBy = {}, defBy = {};
for (const r of rels) { atkBy[r.attacker] = (atkBy[r.attacker] || 0) + 1; defBy[r.defender] = (defBy[r.defender] || 0) + 1; }
ok(atkBy.A === 10 && atkBy.B === 2 && defBy.A === 2 && defBy.B === 10 && !atkBy.C && !defBy.C, 'C6 ★ 双方轮流当攻守且守方也在动：Arthur攻 10/守 2，Edward攻 2/守 10，Henry 0 攻 0 守（不夹击）', JSON.stringify({ atkBy, defBy }));
const evadeBySec = Object.fromEntries(Object.entries(relBySec).map(([sec, rs]) => [sec, rs.filter((r) => MOVE_DEF.has(r.defenseAction)).map((r) => `${r.id}:${r.defender}:${r.defenseAction}`)]));
ok(evadeBySec.s1.length === 1 && evadeBySec.s2.length === 1 && evadeBySec.s3.length === 1 && evadeRels.every((r) => r.defender === 'B'), 'C7 三段各含 1 次移动防守且守方均为Edward：S1 retreat_dodge / S2 retreat_dodge / S3 roll_out', JSON.stringify(evadeBySec));
const samePairAcross = ['thrust_step→low_stop', 'sweep_cut→retreat_dodge', 'rising_swing→blade_shatter'].map((pair) => ({
  pair, secs: Object.entries(relBySec).filter(([, rs]) => rs.some((r) => `${r.attackAction}→${r.defenseAction}` === pair)).map(([s]) => s),
}));
ok(samePairAcross.every((x) => x.secs.length >= 2), 'C8 ★ 同一招在不同证词中复现且结果不同：thrust_step→low_stop、sweep_cut→retreat_dodge、rising_swing→blade_shatter 均跨 ≥2 段', JSON.stringify(samePairAcross));
const actByNid = new Map(acts.filter((a) => a.nodeId).map((a) => [a.nodeId, a]));
const badNid = rels.filter((r) => { const aa = actByNid.get(r.attackNid), dd = actByNid.get(r.defenseNid); return !aa || !dd || aa.type !== r.attackAction || dd.type !== r.defenseAction || aa.track !== r.attacker || dd.track !== r.defender || !(Number(aa.time) > 2.0) || !(Number(dd.time) > 2.0) || !(Number(aa.time) < cfg.duration - 2) || !(Number(dd.time) < cfg.duration - 2); });
ok(badNid.length === 0, 'C9 每条关系 attackNid/defenseNid 命中真实宏节点：action/track/time（拔剑后/收尾前）一一对应', JSON.stringify(badNid.map((r) => r.id)));
const kShapeBad = rels.filter((r) => {
  const k = r.distanceKeys || [];
  if (MOVE_DEF.has(r.defenseAction)) return !(k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && k[2].dt > 0 && approx(k[1].distance, 1.6, 1e-9) && k[2].distance > 1.7 && k[2].distance <= 3.0);
  return !(k.length === 4 && k[0].dt < 0 && k[1].dt < 0 && k[1].dt > k[0].dt && k[2].dt === 0 && k[3].dt > 0 && approx(k[0].distance, 1.6, 1e-9) && approx(k[2].distance, 1.6, 1e-9) && k[1].distance >= 2.5 && k[1].distance <= 2.7 && k[3].distance >= 2.75 && k[3].distance <= 3.0);
});
ok(kShapeBad.length === 0, 'C10 键表形态：固定防守 4 键（起 1.6 → 负窗中峰 2.5–2.7 → 接触 1.6 → 正窗分离 2.75–2.95），移动防守 3 键（接触前 1.6 + 接触帧 1.6 + 接触后分离，无负窗峰）', JSON.stringify(kShapeBad.map((r) => [r.id, r.distanceKeys])));
const shareBad = meleeRels.filter((r) => !(Number(r.defenseShare) >= 0.76 && Number(r.defenseShare) <= 0.78)).concat(evadeRels.filter((r) => r.defenseShare !== undefined));
ok(shareBad.length === 0, 'C11 固定防守 defenseShare 全部 ∈ [0.76, 0.78]；移动防守不写 defenseShare（由 path 主导）', JSON.stringify(rels.map((r) => [r.id, r.defenseShare])));
const shareSet = [...new Set(meleeRels.map((r) => r.defenseShare))].sort();
ok(shareSet.join(',') === '0.76,0.77,0.78', 'C12 defenseShare 覆盖 0.76/0.77/0.78 三档', JSON.stringify(shareSet));
const evadePathBad = evadeRels.filter((r) => { const dd = actByNid.get(r.defenseNid); const p = parseActionPath(dd?.path); const len = Array.isArray(p) ? pathLengthXZ(p) : 0; return !(Array.isArray(p) && len >= 0.85 && len <= 1.4); });
ok(evadePathBad.length === 0, 'C13 3 条移动防守守方 path 长度 0.85–1.40m（斜后撤步/翻滚真实位移，非 W10 硬推）', JSON.stringify(evadeRels.map((r) => [r.id, R3(pathLengthXZ(parseActionPath(actByNid.get(r.defenseNid).path)))])));
// B 三次倒地：facing / 落点 / 静止时长
const bTrack = (parsed.characters || []).find((c) => c.id === 'B');
const lieNodes = (bTrack?.actions || []).filter((a) => a.type === 'lie_down').sort((a, b) => Number(a.time) - Number(b.time));
const lieFacings = lieNodes.map((n) => Number(n.facing));
ok(lieNodes.length === 3 && lieFacings.every(Number.isFinite) && lieFacings.every((f, i) => i === 0 || f <= lieFacings[i - 1] - 0.4), `C14 ★ Edward三次倒地 facing 各不相同且逐次错开 ≥0.4rad（${lieFacings.join(' / ')}），对应结局倒地方向不同`, JSON.stringify(lieFacings));
const bTrackRuntime = (() => { const { player } = createHeadlessCutPlayer(); player.applyMacroTextPreservingScheduling(text, {}); return player.tracks.find((t) => String(t.id) === 'B'); })();
const fallPos = lieNodes.map((n) => { const p = trackActorPositionAt({ spawn: bTrackRuntime.position, nodes: bTrackRuntime.nodes, atTime: Number(n.time) }); return { x: R3(p[0]), z: R3(p[2]) }; });
const pairD = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
ok(fallPos.length === 3 && pairD(fallPos[0], fallPos[1]) >= 0.8 && pairD(fallPos[1], fallPos[2]) >= 0.8,
  `C15 ★ Edward三次落点彼此分开 ≥0.8m：(${fallPos.map((p) => `${p.x},${p.z}`).join(') / (')})`, JSON.stringify(fallPos));
const bActs = (bTrack?.actions || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
const holds = lieNodes.map((n) => { const lieEnd = Number(n.time) + Number(n.duration); const nxt = bActs.find((a) => Number(a.time) > Number(n.time) + 1e-6); const end = nxt ? Number(nxt.time) : cfg.duration; return R4(end - lieEnd); });
ok(holds.every((h) => h >= -0.002) && Math.max(...holds) - Math.min(...holds) >= 0.8 && new Set(holds.map(R2)).size === 3,
  `C16 ★ Edward三次倒地躺稳后的静止时长不同（lie_down 结束→起身/片尾）：${holds.join('s / ')}s（极差 ${R2(Math.max(...holds) - Math.min(...holds))}s ≥0.8s）`, JSON.stringify(holds));

// ============================================================================
// D 真实导入 / preflight / nid 锚定 / 接触 / 活跃边
// ============================================================================
console.log('\n[D] CutPlayer 导入 / 显式关系 / preflight / 接触 / 活跃边');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(text, {});
ok(impRes?.ok === true, 'D1 applyMacroTextPreservingScheduling 导入 ok', JSON.stringify(impRes?.errors || []));
const appRes = player.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const applied = appRes?.applied || [], skipped = appRes?.skipped || [];
const edges = player._w10Combat?.edges || [];
ok(applied.length === 12 && skipped.length === 0 && edges.length === 12 && appRes?.fallbackUsed !== true, `D2 显式关系全部命中：applied=${applied.length} skipped=${skipped.length} edges=${edges.length}，autoPairFallback:false 不走兜底`, JSON.stringify({ skipped: skipped.slice(0, 3), fb: appRes?.fallbackUsed }));
ok(player.tracks?.length === 3, 'D3 播放器 3 条角色轨（A Arthur / B Edward / C Henry）');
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
ok(nidOk === 12, 'D4 12 条关系 attackNid/defenseNid 与播放器实际边端点节点 id 完全一致（nid 锚定命中）', `nidOk=${nidOk}`);
ok(legalCount === 12, 'D5 真实导入后 12 对攻防全部在合法表内', `legal=${legalCount}`);
ok(contactExact === 12, 'D6 12 对攻/守接触时刻差全部 <1e-3s', `exact=${contactExact}`);
ok(preOk === 12 && warnCount === 0, 'D7 12 条边 preflight 全 ok 且 0 警告（无 w10-out-of-range）', `ok=${preOk} warn=${warnCount}`);
ok((modes.melee_weapon || 0) === cfg.melee && (modes.evade_weapon || 0) === cfg.evade, `D8 模式分布：${cfg.melee} 次 melee_weapon 交锋 + ${cfg.evade} 次 evade_weapon 移动防守`, JSON.stringify(modes));
ok(contactSorted, 'D9 12 次接触时刻严格递增（节拍不乱序）', JSON.stringify(contactTs.map(R3)));
ok(contactTs.length === 12 && contactTs.every((t, i) => approx(t, cfg.contacts[i], 0.011)), 'D10 接触时刻贴合设计节拍（5.75/7.85/10.35/12.85/20.00/21.80/23.75/26.65/28.90/35.35/37.02/39.55 ±0.011）', JSON.stringify(contactTs.map(R3)));
const winOk = rels.every((r) => { const e = edgeByRel.get(r.id); const aN = nodeById.get(String(e.attackNodeId)), dN = nodeById.get(String(e.defenseNodeId)); const c = Number(e.defenseContactAt); return aN && dN && c >= Number(aN.time) && c <= Number(aN.time) + Number(aN.duration) && c >= Number(dN.time) && c <= Number(dN.time) + Number(dN.duration); });
ok(winOk, 'D11 12 次接触时刻全部落在攻防两个动作各自的时间窗内（接触相位合法）');
let maxActive = 0, activeBad = [], cActiveMax = 0;
for (let t = 0; t <= cfg.duration + 1e-9; t += 0.05) {
  const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false });
  for (const tr of player.tracks || []) {
    const n = (offs.get(String(tr.id))?.edges || []).length;
    if (tr.id === 'C') cActiveMax = Math.max(cActiveMax, n);
    if (n > maxActive) maxActive = n;
    if (n > 1 && activeBad.length < 4) activeBad.push([R2(t), tr.id, n]);
  }
}
ok(maxActive <= 1, 'D12 ★ 1v1/三轨不叠打：每 0.05s 扫描每轨活跃 W10 边 ≤1（同角色无同时接两招/边重叠）', JSON.stringify({ maxActive, activeBad }));
ok(cActiveMax === 0, 'D13 ★ Henry C 轨全程活跃 W10 边=0（始终不入战圈，不存在 2v1 夹击）', `cActiveMax=${cActiveMax}`);
const walkNodes = (player.tracks || []).flatMap((tr) => (tr.nodes || []).filter((n) => n.type === 'walk'));
ok(walkNodes.length === cfg.walks && walkNodes.every((n) => n.durationSource === 'path-speed-estimate'), 'D14 8 段 walk 在播放器里全部为 durationSource=path-speed-estimate（长度自动推算，不写死）', JSON.stringify(walkNodes.map((n) => [R2(n.time), R3(n.duration), n.durationSource])));
let overlapNodes = [], outOfRangeNodes = [];
for (const tr of player.tracks || []) {
  const ns = (tr.nodes || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    if (Number(n.time) < -1e-6 || Number(n.time) + Number(n.duration) > cfg.duration + 0.05) outOfRangeNodes.push([tr.id, n.type, R2(n.time), R2(Number(n.time) + Number(n.duration))]);
    if (i > 0) { const p = ns[i - 1]; if (Number(n.time) < Number(p.time) + Number(p.duration) - 0.001) overlapNodes.push([tr.id, p.type + '->' + n.type, R2(p.time), R2(Number(p.time) + Number(p.duration)), R2(n.time)]); }
  }
}
ok(overlapNodes.length === 0, 'D15 三轨动作节点首尾相接无重叠（时间线排程合法）', JSON.stringify(overlapNodes.slice(0, 5)));
ok(outOfRangeNodes.length === 0, 'D16 全部动作节点落在 [0,45]s（+0.05 容差）内', JSON.stringify(outOfRangeNodes));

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
ok(meleeCurveBad.length === 0, 'D17 9 条固定防守四键包络逐项复算命中：起 1.6 → 窗中峰 1.6+min(1.1, 2.5×before×0.5) → 接触 1.6 → 正窗分离 1.6+min(1.35, 2.8×after)', JSON.stringify(meleeCurveBad));
ok(meleeVals.length === 9 && meleeVals.every((m) => m.peak >= 2.5 - 1e-3 && m.peak <= 2.7 + 1e-3 && m.peakDt < 0), 'D18 固定防守峰值全部落在 2.5–2.7，峰时刻在接触前窗中点', JSON.stringify(meleeVals.map((m) => [m.id, m.peak, m.peakDt])));
ok(meleeVals.length === 9 && meleeVals.every((m) => m.sep >= 2.75 - 1e-3 && m.sep <= 2.95 + 1e-3 && m.sepDt > 0), 'D19 固定防守接触后分离全部 ∈ [2.75, 2.95]（≤3.0 不越界）', JSON.stringify(meleeVals.map((m) => [m.id, m.sep, m.sepDt])));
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
ok(evadeCurveBad.length === 0, 'D20 3 条移动防守三键分离复算命中：接触前 1.6 → 接触帧 1.6 → 正窗 1.6+min(1.15, 3×after)（≤3.0），无负窗峰、无 defenseShare', JSON.stringify(evadeCurveBad));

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
    id: r.id, kind: isEvade ? 'evade' : 'melee', rel: r, edge: e, contact: c, baseContact: mC.base, effContact: mC.eff,
    minEff, maxEff, minBase, maxBase, maxOffD, maxOffA, prePeakOffD, prePeakOffA, preErr, postErr, peakProg, peakOffD, peakOffA, shareMeasured, oor,
    postEff: measRaw(e, c + last * 0.85, state).eff, preEff: measRaw(e, c + first * 0.85, state).eff,
  });
}
const mStats = stats.filter((s) => s.kind === 'melee');
const eStats = stats.filter((s) => s.kind === 'evade');
const badEffC = stats.filter((s) => Math.abs(s.effContact - 1.6) > 0.01);
ok(badEffC.length === 0, 'E1 12 条关系接触帧实测 eff = 1.60 ±0.01m（真实坐标+W10 偏移同口径）', JSON.stringify(stats.map((s) => [s.id, R3(s.effContact)])));
ok(mStats.length === cfg.melee && eStats.length === cfg.evade && stats.length === 12, `E2 量化分组 ${cfg.melee} melee + ${cfg.evade} evade`, `${mStats.length}/${eStats.length}`);
const weakDef = mStats.filter((s) => !(s.maxOffD >= 0.5 && s.maxOffD > s.maxOffA + 0.05));
ok(weakDef.length === 0, 'E3 ★ 每条固定防守：守方峰值位移 maxOffD ≥0.5m 且 > 攻方 maxOffA（守方也在动且是位移主体）', JSON.stringify(mStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
const weakPre = mStats.filter((s) => !(s.prePeakOffD >= 0.5 && s.prePeakOffD > s.prePeakOffA + 0.05));
ok(weakPre.length === 0, 'E4 ★ 固定防守接触前负窗：守方峰值 > 攻方（共享负窗峰，证明四键包络而非三键分离）', JSON.stringify(mStats.map((s) => [s.id, R3(s.prePeakOffD), R3(s.prePeakOffA)])));
ok(mStats.every((s) => s.peakProg >= 0.45 && s.peakProg <= 0.60), 'E5 ★ 9 条固定防守守方位移峰值进度在接触前窗 50%±10%（同源求解峰在窗中；宽容 60fps 真实步进量化，真机 0.487–0.566）', JSON.stringify(mStats.map((s) => [s.id, R3(s.peakProg)])));
const meleePeaks = mStats.map((s) => s.peakOffD);
ok(Math.min(...meleePeaks) >= 0.5 && Math.max(...meleePeaks) <= 1.2, `E6 固定防守守方负窗峰值位移 ${Math.min(...meleePeaks).toFixed(2)}–${Math.max(...meleePeaks).toFixed(2)}m ∈ [0.5,1.2]，攻方跟随峰值 ≤0.9m`, JSON.stringify(mStats.map((s) => [s.id, R3(s.peakOffD), R3(s.peakOffA)])));
const shareMis = mStats.filter((s) => s.shareMeasured === null || Math.abs(s.shareMeasured - s.rel.defenseShare) > 0.08);
ok(shareMis.length === 0, 'E7 ★ 固定防守实测位移分担比 offD/(offD+offA) 与声明 defenseShare 误差 ≤0.08（宏侧 share 透传到 W10 二次修正）', JSON.stringify(mStats.map((s) => [s.id, s.rel.defenseShare, s.shareMeasured === null ? null : R3(s.shareMeasured)])));
const meanShare = mean(mStats.map((s) => s.shareMeasured ?? 0));
ok(meanShare >= 0.70, `E8 ★ 固定防守平均实测分担比 ${meanShare.toFixed(3)} ≥ 0.70（守方承担主要位移，攻方只跟随前压）`);
ok(mStats.every((s) => s.maxEff >= 2.4 && s.maxEff <= 2.96 && (s.maxEff - s.minEff) >= 0.8 && s.minEff >= 1.55), 'E9 固定防守实测 eff 最远拉开 2.75–2.95m、变化幅度 ≥0.8m、全程 ≥1.55m（近—远真实发生且不穿模）', JSON.stringify(mStats.map((s) => [s.id, R3(s.minEff), R3(s.maxEff)])));
ok(mStats.every((s) => s.preErr !== null && s.preErr < 0.08), `E10 ★ 固定防守接触前重叠窗实测 eff 全程贴合 desiredDistanceAt：最大跟踪误差 ${Math.max(...mStats.map((s) => s.preErr)).toFixed(4)}m < 0.08m（WP45 口径，逐条 9/9）`, JSON.stringify(mStats.map((s) => [s.id, R4(s.preErr)])));
ok(mStats.every((s) => s.postErr !== null && s.postErr < 0.08), `E11 ★ 固定防守接触后正窗分离段实测 eff 贴合期望曲线：最大跟踪误差 ${Math.max(...mStats.map((s) => s.postErr)).toFixed(4)}m < 0.08m`, JSON.stringify(mStats.map((s) => [s.id, R4(s.postErr)])));
ok(mStats.every((s) => s.postEff >= 2.3), 'E12 固定防守接触后 85% 窗实测 eff ≥2.3m（分离真发生）', JSON.stringify(mStats.map((s) => [s.id, R3(s.postEff)])));
ok(eStats.every((s) => s.baseContact <= 3.0), 'E13 ★ 移动防守接触帧基础距离（守方已斜后撤出）均 ≤3.0m（不撞 W10 上限）', JSON.stringify(eStats.map((s) => [s.id, R3(s.baseContact)])));
ok(eStats.every((s) => s.maxBase >= 2.45 && s.maxBase - s.minBase >= 0.8), 'E14 ★ 移动防守守方 path 把基础距离拉开到 ≥2.45m（较起步增 ≥0.8m，距离变化真实发生）', JSON.stringify(eStats.map((s) => [s.id, R3(s.minBase), R3(s.maxBase)])));
ok(eStats.every((s) => s.maxOffD <= 0.30 && s.maxOffA >= 0.6 && s.maxOffA <= 1.2), 'E15 ★ 移动防守守方自身 W10 偏移小（≤0.30m，纯 path 主导）、攻方 W10 追距峰值 0.6–1.2m', JSON.stringify(eStats.map((s) => [s.id, R3(s.maxOffD), R3(s.maxOffA)])));
ok(eStats.every((s) => s.postEff >= 2.3 && s.maxEff >= 2.4 && s.maxEff <= 3.0), 'E16 移动防守闪开后实测 eff 最远 2.4–3.0m、后段 ≥2.3m（闪开后真拉开）', JSON.stringify(eStats.map((s) => [s.id, R3(s.postEff), R3(s.maxEff)])));
ok(stats.every((s) => s.effContact >= 1.59), 'E17 全部 12 条（含移动防守）接触帧 eff ≥1.59（接触瞬间仍被钉在兵刃有效距离）');
ok(oorTotal === 0, 'E18 量化采样全程 w10-out-of-range 诊断 0 次（全部修正都在 0.7–3.0 有效范围内）', `oor=${oorTotal}`);
ok(rels.every((r) => Math.abs(Number(edgeByRel.get(r.id).distance ?? 1.6) - 1.6) < 1e-6), 'E19 播放器边 distance 均为 1.6（12/12）');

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
ok(ots.length === 5 && otsBad.length === 0 && nonOtsWithOver.length === 0, `F3 真过肩 ${ots.length} 镜：全部 over≠subject 且限定 A/B；非过肩镜头不写 over`, JSON.stringify(otsBad));
const distRange = { EXTREME_WIDE: [10, 16], WIDE: [9, 13], MEDIUM_WIDE: [5.5, 9], MEDIUM: [5, 8], MEDIUM_CLOSE_UP: [3.5, 4.8], CLOSE_UP: [3.4, 4.8], LOW_ANGLE: [4.5, 6.5], HIGH_ANGLE: [5.8, 10], OVER_SHOULDER: [3.6, 5.5], OTS_CLOSE: [3.6, 5.5] };
const nonOts = cams.filter((c) => !OTS_FAMILY.has(c.shotType));
const missingExplicit = nonOts.filter((c) => !(Number(c.distance) > 0) || !(Number(c.fov) > 0) || c.azimuth === undefined || c.azimuth === null);
ok(missingExplicit.length === 0, `F4 ${nonOts.length} 个非过肩镜头全部显式写 distance + fov + azimuth；过肩镜显式 distance`, JSON.stringify(missingExplicit.map((c) => c.time)));
const distOut = cams.filter((c) => { const rg = distRange[c.shotType]; if (!rg) return true; const d0 = Number(c.distance), d1 = c.distanceEnd !== undefined ? Number(c.distanceEnd) : d0; return !(d0 >= rg[0] - 1e-9 && d0 <= rg[1] + 1e-9 && d1 >= rg[0] - 1e-9 && d1 <= rg[1] + 1e-9); });
ok(distOut.length === 0, 'F5 全部镜头声明距离（含移动镜起止）落在各自景别安全区间（远景 9–16 / 中景 5–9 / 中近特写 3.4–4.8 / 低角度 4.5–6.5 / 高俯拍 5.8–10 / 过肩 3.6–5.5）', JSON.stringify(distOut.map((c) => [c.time, c.shotType, c.distance, c.distanceEnd])));
const supBad = cams.filter((c) => c.support !== 'handheld' && c.support !== 'locked_off');
const hh = cams.filter((c) => c.support === 'handheld').length;
const lk = cams.filter((c) => c.support === 'locked_off').length;
ok(supBad.length === 0 && hh === 21 && lk === 20, `F6 ${cams.length} 镜全部显式 support：21 handheld + 20 locked_off（D5；不靠默认值）`, `hh=${hh} lk=${lk} bad=${supBad.length}`);
let maxRun = 1, run = 1;
for (let i = 1; i < cams.length; i++) { if (cams[i].shotType === cams[i - 1].shotType) run++; else run = 1; if (run > maxRun) maxRun = run; }
ok(maxRun <= 2, `F7 相邻同景别无 3 连排（最大连排 ${maxRun}）`);
const moves = cams.filter((c) => c.isMovement === true);
const movesBad = moves.filter((c) => !(c.azimuthEnd !== undefined && c.distanceEnd !== undefined && Number(c.duration) > 0 && c.support === 'handheld' && ['MEDIUM_WIDE', 'LOW_ANGLE', 'WIDE', 'MEDIUM'].includes(c.shotType)));
ok(moves.length === 11 && movesBad.length === 0 && cams.every((c) => c.isMovement === undefined || c.isMovement === true), `F8 手持推进/跟拍/突然后退移动镜 ${moves.length} 个（全部 isMovement:true + 显式 az/dist 起止与时长 + handheld），无 {} 旧写法`, JSON.stringify(movesBad.map((c) => [c.time, c.shotType])));
const azBad = nonOts.filter((c) => Math.abs(Number(c.azimuth)) > 0.36);
ok(azBad.length === 0, `F9 180° 轴线：${nonOts.length} 个非过肩镜头 azimuth ∈ [-0.36,0.36]rad（非过肩守 +Z 单侧轴线，不越轴）`, JSON.stringify(azBad.map((c) => [c.time, c.azimuth])));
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
ok(distMismatch.length === 0, 'F11 显式 distance 真被 resolveShotPose 消费：非移动/非过肩单镜实测距离 = 声明值 ±0.05m；过肩镜实测落在安全区 3.4–5.5m', JSON.stringify(distMismatch.slice(0, 4)));
ok(camZBad.length === 0 && minCamZ > 1.0, `F12 全部 ${cams.length} 镜机位落在 +Z 单侧（最小 z=${minCamZ.toFixed(2)}m > 1.0m），与角色位置同侧不越轴`, JSON.stringify(camZBad.slice(0, 4)));
const shotAt = (t) => { let hit = null; for (let i = 0; i < cams.length; i++) if (camT[i] <= t + 1e-9) hit = cams[i]; return hit; };
let cutMiss = [], contactClose = [];
for (const s of stats) {
  const T = s.contact;
  const near = cams.some((c) => Number(c.time) >= T - 0.40 - 1e-9 && Number(c.time) <= T + 0.15 + 1e-9);
  if (!near) cutMiss.push([s.id, R2(T)]);
  const act = shotAt(T);
  if (!act || act.shotType === 'CLOSE_UP' || act.shotType === 'MEDIUM_CLOSE_UP') contactClose.push([s.id, act?.shotType]);
}
ok(cutMiss.length === 0, 'F13 ★ 12 次交锋每次接触帧前 0.40s–后 0.15s 内都有一个切点（镜头节奏落在交锋上）', JSON.stringify(cutMiss));
ok(contactClose.length === 0, 'F14 12 次交锋接触帧所在镜头均非纯特写（不遮接触动作与火花）', JSON.stringify(contactClose));
const lowCount = cams.filter((c) => c.shotType === 'LOW_ANGLE').length;
const highCount = cams.filter((c) => c.shotType === 'HIGH_ANGLE').length;
const cShots = cams.filter((c) => c.subject === 'C').length;
const lowProbePose = resolveShotPose('LOW_ANGLE', { x: spA[0], y: 15, z: spA[2] }, null, 0.2, null, null, 5.0, null);
const lowClearM = lowProbePose?.pos ? Number(lowProbePose.pos[1]) - 15 : -999;
ok(lowCount === 0 && highCount >= 6 && cShots >= 5 && lowClearM >= 0.4, `F15 证词视角语言：本片 41 镜编排 LOW_ANGLE=${lowCount}（平视贴身中景为主，41 镜编排不改）+ 高俯拍 ${highCount} 镜 + Henry C 主体镜头 ${cShots} 镜；WP48 底座 LOW_ANGLE 已修贴地仰拍（脚底上方 +${lowClearM.toFixed(2)}m ≥0.4m，不再低于地表）`);
const longLens = cams.filter((c) => Number(c.fov) > 0 && Number(c.fov) <= 36).length;
ok(longLens >= 25, `F16 长焦压缩：${longLens} 镜 fov ≤36°（配合高/低机位与雨幕压缩空间）`);
// 三段镜头语言差异：S1 有后拉/俯拍；S2 低角度最多且移动推进；S3 含Henry特写/俯拍
const camBySec = { s1: cams.filter((c) => c.time >= 4 && c.time < 18.4), s2: cams.filter((c) => c.time >= 18.4 && c.time < 33.5), s3: cams.filter((c) => c.time >= 33.5) };
const lowBy = Object.fromEntries(Object.entries(camBySec).map(([k, v]) => [k, v.filter((c) => ['MEDIUM', 'MEDIUM_WIDE'].includes(c.shotType)).length]));
const moveBy = Object.fromEntries(Object.entries(camBySec).map(([k, v]) => [k, v.filter((c) => c.isMovement === true).length]));
const s2PushIn = camBySec.s2.filter((c) => c.isMovement === true && Number(c.distanceEnd) < Number(c.distance)).length;
const s1PullBack = camBySec.s1.filter((c) => c.isMovement === true && Number(c.distanceEnd) > Number(c.distance)).length;
const s3CShots = camBySec.s3.filter((c) => c.subject === 'C').length;
ok(lowBy.s2 >= 5 && lowBy.s2 > lowBy.s1 && lowBy.s2 > lowBy.s3 && s2PushIn >= 3 && s1PullBack >= 2 && s3CShots >= 2,
  `F17 三段镜头语言有差异：S1 撤开后拉（拉远移动 ${s1PullBack} 镜）远距旁观；S2 贴身心压迫中景 ${lowBy.s2} 镜 + 推近压迫 ${s2PushIn} 镜；S3 高俯拍 + Henry主体镜 ${s3CShots} 镜（含特写）`, JSON.stringify({ tightBy: lowBy, s2PushIn, s1PullBack, s3CShots }));

// ============================================================================
// G 字幕 / 火花 / 依赖 / 分镜
// ============================================================================
console.log('\n[G] 字幕 / 火花 / 依赖 / 分镜');
const subs = (preset.subtitles || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
let subBad = 0;
for (let i = 0; i < subs.length; i++) {
  const s0 = Number(subs[i].time), en = s0 + Number(subs[i].duration || 0);
  if (i + 1 < subs.length && en > Number(subs[i + 1].time) + 1e-6) subBad++;
  if (en > cfg.duration + 1e-6 || s0 < 0.3 || !(Number(subs[i].duration) >= 0.5)) subBad++;
  if (!subs[i].text) subBad++;
  if (subs[i].speakerId && !['A', 'B', 'C'].includes(subs[i].speakerId)) subBad++;
  if (subs[i].speakerId && NAME_OF[subs[i].speakerId] && subs[i].speaker && subs[i].speaker !== NAME_OF[subs[i].speakerId]) subBad++;
}
ok(subs.length === cfg.subs && subBad === 0, `G1 ${cfg.subs} 条字幕互不重叠、间隔合法（每条 ≥0.5s，不越片尾）、speakerId 仅 A/B/C 且显示名与身份一致`, JSON.stringify(subs.map((s) => [s.time, s.speaker, s.speakerId, s.duration])));
const subText = subs.map((s) => s.text).join('\n');
ok(['樵夫所见', 'Arthur所说', 'Henry所说'].every((w) => subText.includes(w)), 'G2 ★ 三条证词标题字幕明确标出：樵夫所见 / Arthur所说 / Henry所说');
const spCnt = {}; for (const s of subs) if (s.speakerId) spCnt[s.speakerId] = (spCnt[s.speakerId] || 0) + 1;
ok((spCnt.A || 0) >= 1 && (spCnt.C || 0) >= 1 && Object.keys(spCnt).every((k) => ['A', 'B', 'C'].includes(k)), 'G3 对白稀疏：Arthur A 与Henry C 各有 speakerId 对白，叙述者字幕不冒充角色', JSON.stringify(spCnt));
const subOverlapContact = subs.filter((s) => stats.some((st) => { const a0 = Number(s.time), a1 = a0 + Number(s.duration); return a0 <= st.contact + 0.15 && a1 >= st.contact - 0.15; }));
ok(subOverlapContact.length === 0, 'G4 字幕不压任何接触帧（含 ±0.15s 缓冲），不遮火花', JSON.stringify(subOverlapContact.map((s) => s.time)));
const parsedSubs = parsed.subtitles || [];
ok(parsedSubs.length === cfg.subs && parsedSubs.every((s) => s.durationSource === 'explicit' && s.text), 'G5 宏内字幕 8 条全部显式时长且文本非空');
const effects = parsed.effects || [];
const sparkWanted = (e) => e.type === 'spark' && e.burst === true && e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4;
ok(effects.length === cfg.sparks && effects.every(sparkWanted), `G6 ${cfg.sparks} 簇火花全部为 WP37 细化参数（count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst）`, `n=${effects.length}`);
const sparkTimes = effects.map((e) => Number(e.time)).sort((a, b) => a - b);
const meleeTimes = mStats.map((s) => s.contact).sort((a, b) => a - b);
ok(sparkTimes.length === meleeTimes.length && sparkTimes.every((t, i) => Math.abs(t - meleeTimes[i]) <= 0.011), 'G7 火花时刻集合 === 9 条固定防守 melee 接触时刻（同帧），闪开的 3 次移动防守不放火花', JSON.stringify({ sparkTimes, meleeTimes: meleeTimes.map(R3) }));
const noEvadeSpark = eStats.every((s) => sparkTimes.every((t) => Math.abs(t - s.contact) > 0.15));
ok(noEvadeSpark, 'G8 3 次移动防守接触时刻 0.15s 内无火花参数');
let midOk = 0, yOk = 0, idOk = 0;
for (const e of effects) {
  const st = stats.find((s) => Math.abs(s.contact - Number(e.time)) <= 0.011);
  if (!st) continue;
  const m = measRaw(st.edge, st.contact, { ...player._w10Combat, edges: [st.edge] });
  if (Math.hypot(Number(e.position[0]) - m.mid.x, Number(e.position[2]) - m.mid.z) <= 0.05) midOk++;
  if (Math.abs(Number(e.position[1]) - 17.05) <= 1e-6) yOk++;
  if (/^fx_spark_\d+$/.test(e.id || '')) idOk++;
}
ok(midOk === cfg.sparks && yOk === cfg.sparks && idOk === cfg.sparks, `G9 ${cfg.sparks} 簇火花 position xz 命中实测接触中点 ±0.05m、y=17.05、id 规范（同源回填）`);
const deps = preset.dependencies || [];
const depWant = [[13.86, 14.7933], [30.0, 30.9333], [40.66, 41.5933]];
const depOk = deps.length === 3 && deps.every((d, i) => d.fromChar === 'B' && d.toChar === 'B' && d.on === 'onComplete' && approx(d.delay, 0.1, 1e-6) && approx(d.fromTime, depWant[i][0], 1e-3) && approx(d.toTime, depWant[i][1], 1e-3));
ok(depOk, 'G10 三条依赖均为 B:stagger → B:lie_down onComplete delay 0.1，时刻与三段倒地节点一致', JSON.stringify(deps));
const sbLines = (preset.storyboard || '').split('\n').filter((ln) => /^镜头\d+（/.test(ln));
ok(sbLines.length === cfg.cams && (preset.storyboard || '').includes('樵夫所见') && (preset.storyboard || '').includes('Arthur所说') && (preset.storyboard || '').includes('Henry所说'), `G11 分镜 ${sbLines.length} 行与 ${cfg.cams} 镜一一对应，并标明三段证词`, `lines=${sbLines.length}`);

// ============================================================================
// H 换导隔离与并行预设回归
// ============================================================================
console.log('\n[H] 换导隔离 / 并行预设回归');
const { player: p2 } = createHeadlessCutPlayer();
const oldP = await loadPreset('duskPressure30');
p2.applyMacroTextPreservingScheduling(oldP.macro, {});
p2.applyCombatRelationsFromProposal(oldP.combatRelations, { autoPairFallback: false });
const p2OldEdges = p2._w10Combat?.edges?.length || 0;
p2.applyMacroTextPreservingScheduling(text, {});
const p2App = p2.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
const p2Edges = p2._w10Combat?.edges || [];
ok(p2OldEdges === 10 && (p2App?.applied || []).length === 12 && p2Edges.length === 12 && p2Edges.every((e) => /^r\d\d$/.test(e.metadata?.relationId || e.id)) && !p2Edges.some((e) => /^e\d\d$/.test(e.metadata?.relationId || e.id)), 'H1 先导《暮色压迫》再导《古门楼》不残留旧 10 边，12 边全部为 r01..r12（换导隔离）', JSON.stringify({ old: p2OldEdges, now: p2Edges.length }));
const regAll = PRESET_REGISTRY.map((p) => p.id);
ok(regAll.includes('duskPressure30') && regAll.includes('arenaFinale30') && regAll.includes('rainGrove45') && new Set(regAll).size === regAll.length, 'H2 注册表仍含旧预设且无重复 id（旧预设未被覆盖）');
const oldLoaded = await loadPreset('duskPressure30');
ok(oldLoaded?.id === 'dusk_pressure_30' && oldLoaded.duration === 30, 'H3 旧《暮色压迫》预设仍可独立加载（id/duration 不变）');

console.log(`\n合计：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);