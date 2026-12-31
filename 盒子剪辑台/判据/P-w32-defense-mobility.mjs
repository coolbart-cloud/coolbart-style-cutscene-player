#!/usr/bin/env node
/**
 * P-w32-defense-mobility.mjs — WP32 防守位移二分、移动防守规划/W10 二次修正与 1→2→3 信息流闭环（纯 Node 离线）
 *
 * A 数据二分单一真源：5 个移动防守 / 15 个固定防守；武器进攻全部保持固定
 * B 规划器：远离攻击者方向、朝向面向攻击者、超速缩距/拒绝、退化不编坐标
 * C 节点合同：移动防守缺 path / 零长 / 超速报错；固定防守带 path 只提示
 * D 宏编译：移动防守 → 一次性位移事件（displacement/grounded/animState/face）且保留武器道具展开；固定防守/武器进攻不位移
 * E 宏文本补齐（本地/2→3 出口）：缺 path 的移动防守按站位确定性补齐；固定防守与已有 path 不动
 * F W10 播放态：带 path 的移动防守不再叠加 evade 偏移（避免双倍位移）；旧无 path 节点保留 legacy 偏移
 * G 提示词与门禁文案（1→2 / 2→3）、cut-player 单源与拖卡默认路径、storyboard 文本 path 往返
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const dm = await imp('js/defense-mobility.mjs');
const nr = await imp('js/node-registry.js');
const ms = await imp('js/macro-system.js');
const cf = await imp('js/narrative/combat-facts.mjs');
const cp = await imp('js/combat-playback.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const mip = await imp('js/converters/macro-ir-pipeline.js');
const sip = await imp('js/converters/storyboard-ir-pipeline.js');

let passed = 0; let failed = 0;
function ok(cond, label, detail = '') {
  if (cond) { passed += 1; console.log(`PASS ${label}`); }
  else { failed += 1; console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const approx = (a, b, eps = 1e-2) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const MOVABLE = ['retreat_dodge', 'roll_out', 'dodge_weapon', 'dodge', 'backstep'];

// ── A. 数据二分单源 ───────────────────────────────────────────────
{
  const sum = dm.summarizeDefenseMobility();
  ok(sum.total === 20 && JSON.stringify(sum.movable.slice().sort()) === JSON.stringify(MOVABLE.slice().sort()) && sum.fixed.length === 15,
    'A1 防守位移表：20 个可配对防守动作 = 5 移动 + 15 固定', JSON.stringify(sum));
  const movedOk = MOVABLE.every((t) => nr.isMovementAction(t) && nr.isOneshotAction(t) && nr.getActionMeta(t)?.needsPath === true && nr.getActionMeta(t)?.grounded === true);
  const fixedOk = sum.fixed.every((t) => !nr.isMovementAction(t) && !nr.isOneshotAction(t) && !nr.getActionMeta(t)?.needsPath);
  ok(movedOk && fixedOk, 'A2 node-registry 二分同源：5 移动防守=movement+oneshot+needsPath+grounded，15 固定防守全为否');
  const atkTypes = nr.ACTION_TYPE_KEYS.filter((t) => { const m = nr.getActionMeta(t); return m && m.stance === 'attack'; });
  const atkAllFixed = atkTypes.length > 0 && atkTypes.every((t) => !nr.isMovementAction(t) && !nr.isOneshotAction(t) && !nr.getActionMeta(t)?.needsPath);
  ok(atkAllFixed, 'A3 全部武器进攻/攻击动作保持固定位置动作（movement/oneshot/needsPath 全否）', atkTypes.length);
  const cpSrc = read('js/cut-player.js');
  ok(/export function isMovementType\(type\) \{\s*\/\/[^\n]*\n\s*return isMovementAction\(type\);/.test(cpSrc)
    && /export function isOneShotMoveType\(type\) \{\s*return isOneshotAction\(type\);/.test(cpSrc)
    && !/type === 'walk' \|\| type === 'run' \|\|/.test(cpSrc),
    'A4 cut-player 的 isMovementType / isOneShotMoveType 改单源（不再写死 6 个枚举）');
  const mvGroup = cpSrc.slice(cpSrc.indexOf('  movement: ['), cpSrc.indexOf('  standard: ['));
  const wdGroup = cpSrc.slice(cpSrc.indexOf('  weapon_defense: ['), cpSrc.indexOf('  exaggerated: ['));
  const exGroup = cpSrc.slice(cpSrc.indexOf('  exaggerated: ['), cpSrc.indexOf('  weapon_defense: ['));
  const anyGroup = (t) => new RegExp(`type: '${t}'`).test(cpSrc);
  ok(MOVABLE.every((t) => mvGroup.includes(`type: '${t}'`)) && MOVABLE.every((t) => !wdGroup.includes(`type: '${t}'`) && !exGroup.includes(`type: '${t}'`))
    && MOVABLE.every((t) => new RegExp(`type: '${t}'[^\\n]*needsPath: true`).test(mvGroup)),
    'A5 操作端动作库：5 个移动防守归入移动组（needsPath:true），不再混在武器防守/夸张组');
}

// ── B. 规划器 ─────────────────────────────────────────────────────
{
  const def = [4, 15, 0]; const atk = [-4, 15, 0];
  const p1 = dm.planDefenseMotion({ actionType: 'retreat_dodge', defenderPos: def, attackerPos: atk, duration: 1.0 });
  ok(p1.ok && p1.code === 'defense-motion-planned' && approx(p1.end[0], 5.4) && approx(p1.end[2], 0)
    && approx(p1.startFacing, -Math.PI / 2) && p1.startFacing === p1.endFacing,
    'B1 撤步闪（duration=1.0）：沿远离攻击者 +X 后撤 1.4m 到 5.4，朝向面向攻击者 -π/2 且起止一致', JSON.stringify(p1));
  const p2 = dm.planDefenseMotion({ actionType: 'roll_out', defenderPos: def, attackerPos: atk, duration: 1.6 });
  ok(p2.ok && p2.end[0] > def[0] + 0.3 && Math.abs(p2.end[2]) > 0.4,
    'B2 滚地脱出：后撤+侧向双权重合成（既远离攻击者又横向滚出）', JSON.stringify(p2.end));
  const p3 = dm.planDefenseMotion({ actionType: 'roll_out', defenderPos: def, attackerPos: atk, duration: 0.5 });
  ok(p3.ok && p3.clamped === true && p3.code === 'defense-motion-planned-clamped' && p3.speed <= 3.2 + 1e-6,
    'B3 超速先按 maxSpeed×duration 缩距（≥0.6×defaultDist）并标 clamped', JSON.stringify(p3));
  const p4 = dm.planDefenseMotion({ actionType: 'roll_out', defenderPos: def, attackerPos: atk, duration: 0.2 });
  ok(!p4.ok && p4.code === 'defense-motion-too-fast',
    'B4 缩距后仍超速 → ok:false 交上游（不静默超速、不编路径）', JSON.stringify(p4));
  const p5 = dm.planDefenseMotion({ actionType: 'retreat_dodge', defenderPos: def, attackerPos: [4, 15, 0], duration: 1.0 });
  ok(!p5.ok && p5.code === 'defense-motion-degenerate-line', 'B5 两人位置重合 → 不能定方向，返回 degenerate 不造坐标');
  const p6 = dm.planDefenseMotion({ actionType: 'sword_parry', defenderPos: def, attackerPos: atk, duration: 2.5 });
  ok(!p6.ok && p6.code === 'defense-mobility-fixed-action', 'B6 固定防守不进入位移规划（fixed-action）');
  const all5 = MOVABLE.every((t) => {
    const r = dm.planDefenseMotion({ actionType: t, defenderPos: def, attackerPos: atk, duration: dm.defenseMobilityOf(t).baseDuration });
    const distStart = Math.hypot(def[0] - atk[0], def[2] - atk[2]);
    const distEnd = Math.hypot(r.end[0] - atk[0], r.end[2] - atk[2]);
    return r.ok && distEnd > distStart + 0.2;
  });
  ok(all5, 'B7 5 个移动防守按其自然时长规划：终点离攻击者都比起点更远（真位移）');
}

// ── C. 节点合同 ───────────────────────────────────────────────────
{
  const c1 = dm.validateDefenseNodeContract({ type: 'retreat_dodge', duration: 1.0 });
  ok(!c1.ok && c1.code === 'defense-move-path-missing', 'C1 移动防守缺 path → defense-move-path-missing');
  const c2 = dm.validateDefenseNodeContract({ type: 'retreat_dodge', duration: 1.0, path: '1,15,0;1,15,0' });
  ok(!c2.ok && c2.code === 'defense-move-path-zero-length', 'C2 移动防守 path 零长 → zero-length');
  const c3 = dm.validateDefenseNodeContract({ type: 'retreat_dodge', duration: 0.3, path: '4,15,0;9,15,0' });
  ok(!c3.ok && c3.code === 'defense-move-too-fast', 'C3 移动防守位移速度超上限 1.5 倍 → too-fast');
  const c4 = dm.validateDefenseNodeContract({ type: 'sword_parry', duration: 2.5, path: '4,15,0;5,15,0' });
  ok(c4.ok && c4.code === 'defense-fixed-with-path-ignored', 'C4 固定防守被误写 path → 只提示不判错', JSON.stringify(c4));
  const c5 = dm.validateDefenseNodeContract({ type: 'sword_parry', duration: 2.5 });
  ok(c5.ok && c5.code === 'defense-fixed-ok', 'C5 固定防守无 path → defense-fixed-ok');
  const c6 = dm.validateDefenseNodeContract({ type: 'retreat_dodge', duration: 1.0, path: [[4, 15, 0], [5.4, 15, 0]] });
  ok(c6.ok && c6.code === 'defense-move-ok', 'C6 合法移动防守 → defense-move-ok');
}

// ── D. 宏编译 ─────────────────────────────────────────────────────
{
  const macro = [
    '[场景] plains',
    '[人物A]',
    'pos=-4,15,0',
    '0.2: thrust_step dur=1.0 target=B',
    '[人物B]',
    'pos=4,15,0',
    '0.2: retreat_dodge dur=1.0 target=A path=4,15,0;5.4,15,0 face_start=-1.5708 face_end=-1.5708',
    '2.0: roll_out dur=1.6 target=A path=4,15,0;4.6,15,1.2',
    '4.2: sword_parry dur=2.5 target=A',
    '',
  ].join('\n');
  const events = ms.macroToTimeline(ms.parseMacroLanguage(macro));
  const acts = events.map((e) => e.action).filter(Boolean);
  const rd = acts.find((a) => a.type === 'character_retreat_dodge' && a.id === 'B');
  ok(rd && rd.displacement === true && rd.grounded === true && rd.animState === 'retreat_dodge'
    && Array.isArray(rd.path) && rd.path.length === 2 && approx(rd.path[1][0], 5.4)
    && approx(rd.startFacing, -1.5708) && approx(rd.endFacing, -1.5708) && rd.duration === 1,
    'D1 retreat_dodge 编译为一次性位移事件：displacement/grounded/animState/path/startFacing/endFacing/duration 齐备', JSON.stringify(rd));
  const rollProps = events.filter((e) => e.action && e.action.type && /^prop_/.test(e.action.type) && e.action.id === 'B');
  const ro = acts.find((a) => a.type === 'character_roll_out' && a.id === 'B');
  ok(ro && ro.displacement === true && rollProps.length >= 1,
    'D2 roll_out 走移动分支的同时保留武器道具展开（propScript 不再被移动分支吞掉）', JSON.stringify({ ro: !!ro, props: rollProps.length }));
  const sp = acts.find((a) => a.type === 'character_sword_parry' && a.id === 'B');
  ok(sp && sp.displacement !== true && !sp.path && sp.animState === 'sword_parry', 'D3 固定防守 sword_parry 不带 displacement/path', JSON.stringify(sp));
  const atk = acts.find((a) => a.type === 'character_thrust_step' && a.id === 'A');
  ok(atk && atk.displacement !== true && !atk.path && atk.animState, 'D4 武器进攻 thrust_step 保持固定（无 displacement/path）', JSON.stringify(atk));
}

// ── E. 宏文本补齐（本地/2→3 出口）─────────────────────────────────
{
  const text = [
    '[场景] plains',
    '[人物A]',
    'pos=-4,15,0',
    '0.2: dodge dur=0.6 target=B',
    '1.0: sword_parry dur=2.5 target=B',
    '[人物B]',
    'pos=4,15,0',
    '0.2: thrust_step dur=1.0 target=A',
    '',
  ].join('\n');
  const r = dm.completeDefensePathsInMacroText(text);
  const lineA = r.text.split('\n').find((l) => /:\s*dodge\b/.test(l));
  const pm = lineA && lineA.match(/\bpath=([^\s]+)/);
  const pts = pm ? pm[1].split(';').map((s) => s.split(',').map(Number)) : null;
  ok(pts && pts.length === 2 && pts[0][0] === -4 && pts[1][0] < pts[0][0] - 0.3 && /\bface_start=-?\d/.test(lineA) && /\bface_end=-?\d/.test(lineA),
    'E1 宏文本缺 path 的移动防守 dodge：按站位补齐远离 B（A 在 -4 → 终点更小）并写面向对手 face_start/face_end', lineA);
  ok(r.notes.some((n) => n.type === 'dodge' && /defense-motion-planned/.test(n.code)), 'E2 补齐记录结构化 note（可诊断）', JSON.stringify(r.notes));
  const lineParry = r.text.split('\n').find((l) => /sword_parry/.test(l));
  ok(lineParry && !/\bpath=/.test(lineParry), 'E3 固定防守 sword_parry 不补 path');
  const withPath = '[场景] plains\n[人物A]\npos=-4,15,0\n0.2: dodge dur=0.6 target=B path=-4,15,0;-5.5,15,0\n[人物B]\npos=4,15,0\n';
  const r2 = dm.completeDefensePathsInMacroText(withPath);
  ok(r2.text.includes('path=-4,15,0;-5.5,15,0') && !/face_start/.test(r2.text), 'E4 已有 path 的移动防守原样保留（不二次改写）');
  const exitOut = cf.applyCombatExitPostProcess(text, { storyText: '', storyboardText: '', lintFn: null });
  ok(Array.isArray(exitOut.defensePaths) && exitOut.defensePaths.length >= 1 && /dodge dur=0\.6[^\n]*path=/.test(exitOut.text),
    'E5 战斗出口后处理 applyCombatExitPostProcess 集成补齐并回传 defensePaths', JSON.stringify(exitOut.defensePaths));
}

// ── F. W10 播放态：带 path 的移动防守不再叠加 evade 偏移 ──────────
{
  function createHost(distanceX = 2.4) {
    let seq = 0;
    return {
      tracks: [
        { id: 'A', label: 'A', position: [0, 0, 0], nodes: [] },
        { id: 'B', label: 'B', position: [distanceX, 0, 0], nodes: [] },
      ],
      cameraTrack: { nodes: [] },
      timeline: { currentTime: 2 },
      _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
      addNode(trackId, data, time) {
        const track = this.tracks.find((item) => item.id === trackId);
        if (!track) return null;
        const node = { id: `n${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
        track.nodes.push(node);
        return node;
      },
      invalidatePlaybackCache() {},
    };
  }
  function setup(defenseType) {
    const host = createHost(2.4);
    const pair = svc.applyCombatPair(host, { attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType, contactAt: 2, distance: 1.6, distancePreset: 'single' });
    const edge = pair.edges?.[0];
    const nodes = host.tracks.flatMap((t) => t.nodes);
    return { host, edge, defense: nodes.find((n) => n.id === edge?.defenseNodeId) };
  }
  const legacy = setup('dodge_weapon');
  const cLegacy = Number(legacy.edge?.defenseContactAt ?? 2);
  const diagLegacy = [];
  const offLegacy = cp.collectCombatOffsetsAtTime(legacy.host, cLegacy, { diagnostics: diagLegacy });
  ok(offLegacy.get('B') && Math.abs(offLegacy.get('B').z) > 0.4 && diagLegacy.some((d) => d.code === 'w10-evade-displacement'),
    'F1 旧无 path 的 dodge_weapon 仍走 legacy evade 偏移（P-w26 兼容）', JSON.stringify({ b: offLegacy.get('B'), diagLegacy }));

  const moved = setup('dodge_weapon');
  moved.defense.path = [[2.4, 0, 0], [2.6, 0, 1.2]];
  const cMoved = Number(moved.edge?.defenseContactAt ?? 2);
  const diagMoved = [];
  const offMoved = cp.collectCombatOffsetsAtTime(moved.host, cMoved, { diagnostics: diagMoved });
  ok(!offMoved.get('B') && diagMoved.some((d) => d.code === 'w10-evade-displacement-on-path'),
    'F2 自带 path 的移动防守不再叠加 evade 偏移（位移由 path 执行，避免双倍位移）', JSON.stringify({ b: offMoved.get('B'), diagMoved }));

  // 固定位进攻 vs 先撤步再格挡的防守：无实时解析器时按轨道位移节点（移动防守 path 已走完）推站位，
  // 接触锁按防守方后撤后的新距离把固定的攻击方拉过去（而不是按出生点静态位置算）
  const clash = setup('sword_parry');
  clash.host.tracks[1].position = [2.4, 0, 0];
  clash.host.tracks[1].nodes.unshift({ id: 'bMove', type: 'retreat_dodge', time: 0, duration: 1.0, path: '2.4,0,0;3.8,0,0' });
  clash.host.tracks[0].nodes.forEach((n) => { n.time = 0; n.duration = 3; });
  clash.host.tracks[1].nodes.forEach((n) => { if (n.type !== 'retreat_dodge') { n.time = 1.0; n.duration = 2; } });
  const offClash = cp.collectCombatOffsetsAtTime(clash.host, Number(clash.edge.defenseContactAt ?? 2));
  const offA = offClash.get('A');
  ok(offA && offA.x > 0.3, 'F3 固定位进攻 + 防守方按 path 后撤后：W10 二次修正按防守方位移后的实时站位拉攻击方（而非按出生点静态位置）', JSON.stringify(offA));
}

// ── G. 提示词/门禁/操作端/分镜文本往返 ────────────────────────────
{
  const p12 = sip.buildShotPrompt('故事', [{ at: 0, emotion: '紧张' }], '', '', '');
  const movable = dm.DEFENSE_MOVABLE_TYPES;
  const fixed = dm.DEFENSE_FIXED_TYPES;
  ok(movable.every((t) => p12.includes(t)) && fixed.slice(0, 3).every((t) => p12.includes(t))
    && /移动防守 = /.test(p12) && /固定防守 = /.test(p12) && /武器进攻动作[^\n]*固定位置动作/.test(p12),
    'G1 1→2 提示词注入移动/固定防守二分与武器进攻固定（从真源表派生）');
  const p23b = typeof mip.buildIrSystemPrompt === 'function' ? String(mip.buildIrSystemPrompt('') || '') : '';
  ok(p23b.includes('移动防守') && p23b.includes('固定防守') && movable.every((t) => p23b.includes(t)),
    'G2 2→3 提示词注入移动防守 path 方向要求与固定动作/武器进攻不给 path');
  const ir = await imp('js/converters/macro-ir.js');
  const badIr = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'WIDE', duration: 4 }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.5, type: 'retreat_dodge', duration: 1.0, target: 'B' }] },
      { skin: 'hero', position: [4, 15, 0], actions: [{ time: 0.5, type: 'thrust_step', duration: 1.0, target: 'A' }] }],
  };
  // 通过 2→3 IR 门禁的公开出口验证：移动防守缺 path 必须被点名（validateMacroIRViolations 不覆盖防守 → lintMacro 必须报）
  const { lintMacro } = await imp('lib/cli-core.mjs');
  const lintErr = lintMacro('[场景] plains\n[人物A]\npos=-4,15,0\n0.5: retreat_dodge dur=1.0 target=B\n[人物B]\npos=4,15,0\n0.5: thrust_step dur=1.0 target=A\n');
  ok(lintErr.some((e) => /retreat_dodge/.test(e) && /path/.test(e)), 'G3 lintMacro 对移动防守缺 path 报错（与 needsPath 真源同步）', JSON.stringify(lintErr));
  const lintFixed = lintMacro('[场景] plains\n[人物A]\npos=-4,15,0\n0.5: sword_parry dur=2.5 target=B\n[人物B]\npos=4,15,0\n0.5: thrust_step dur=1.0 target=A\n');
  ok(!lintFixed.some((e) => /sword_parry/.test(e)), 'G4 固定防守无需 path（lint 0 误报）', JSON.stringify(lintFixed));

  const cpSrc = read('js/cut-player.js');
  ok(/isMovableDefense\(node\.type\)/.test(cpSrc) && /planDefenseMotion\(\{ actionType: node\.type, defenderPos: startPos, attackerPos, duration: node\.duration \}\)/.test(cpSrc)
    && /pathSource = 'defense-motion-plan'/.test(cpSrc) && /fallback-no-attacker/.test(cpSrc),
    'G5 cut-player.addNode：移动防守拖卡默认路径由 planDefenseMotion 按站位+攻击者方向生成（不再朝原点走），退化显式标记');
  const cineSrc = read('js/cinematic.js');
  ok(/action\.displacement/.test(cineSrc) && /oneShotMove\(/.test(cineSrc) && /isDisplacementEvent/.test(cineSrc),
    'G6 cinematic：displacement 事件统一走一次性位移入口并在 seek 快进时按位移派生');
  const srSrc = read('js/converters/storyboard-ir.js');
  const taSrc = read('js/translation-agent.js');
  ok(srSrc.includes('{path=${pathStr}}') && taSrc.includes('{path=') && /const pathPart = cue\.path \? ` path=\$\{cue\.path\}` : '';/.test(taSrc),
    'G7 1→2 自由文本分镜结构化清单携带 path（{path=…}），2→3 解析读回并写入宏行');
}

console.log(`\nP-w32-defense-mobility: ${passed}/${passed + failed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);