#!/usr/bin/env node
/**
 * P-w25-w10-timelock-curve-ui.mjs — WP25 配对时间锁、速度反推距离曲线与极简控件
 *
 * 覆盖：
 * A 相近/相离速度 → distanceKeys 纯函数
 * B 服务层速度曲线、播放态实际距离求解、复原与一档记忆
 * C 时间锁：水平拖动整组跟随、时长改动按接触差带动、替换后对齐、冲突零修改
 * D 极简 UI：只渲染 复原/相近-相离/时间滑轴/速度滑轴；仅已绑定武器攻防出现
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const prof = await imp('js/w10-engagement-profile.mjs');
const cp = await imp('js/combat-playback.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const ui = await imp('js/w10-combat-ui.mjs');

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const approx = (a, b, eps = 1e-4) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const clone = (v) => JSON.parse(JSON.stringify(v));
const round3 = (x) => Math.round(Number(x) * 1000) / 1000;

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
    setNodeTime(nodeId, t) {
      for (const track of this.tracks) {
        const node = track.nodes.find((item) => item.id === nodeId);
        if (!node) continue;
        const v = Number(t);
        if (!Number.isFinite(v) || v < 0) return null;
        node.time = round3(v);
        track.nodes.sort((a, b) => Number(a.time) - Number(b.time));
        return node;
      }
      return null;
    },
    setNodeDuration(nodeId, d) {
      for (const track of this.tracks) {
        const node = track.nodes.find((item) => item.id === nodeId);
        if (!node) continue;
        const v = Number(d);
        if (!Number.isFinite(v) || v <= 0) return null;
        node.duration = round3(v);
        return node;
      }
      return null;
    },
    invalidatePlaybackCache() { this._cacheBusts = (this._cacheBusts || 0) + 1; },
  };
}

function findNode(host, id) {
  for (const track of host.tracks) {
    const node = track.nodes.find((item) => item.id === id);
    if (node) return node;
  }
  return null;
}

function setupPair(options = {}) {
  const host = createHost(options.distanceX ?? 2.4);
  const pair = svc.applyCombatPair(host, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: options.attackType || 'thrust_step',
    defenseType: options.defenseType || 'sword_parry',
    contactAt: options.contactAt ?? 2,
    distance: options.distance ?? 1.6,
    distancePreset: options.distancePreset || 'single',
  });
  const edge = pair.edges?.[0];
  const attack = edge ? findNode(host, edge.attackNodeId) : null;
  const defense = edge ? findNode(host, edge.defenseNodeId) : null;
  return { host, pair, edge, attack, defense };
}

// A. 速度 → 距离曲线纯函数
const approachCurve = prof.buildPairSpeedCurve({ baseDistance: 1.6, direction: 'approach', speed: 1.0, before: 0.6 });
const separateCurve = prof.buildPairSpeedCurve({ baseDistance: 1.6, direction: 'separate', speed: 1.0, after: 0.5 });
const zeroCurve = prof.buildPairSpeedCurve({ baseDistance: 1.6, direction: 'separate', speed: 0, before: 0.6, after: 0.5 });
ok(approachCurve.ok && approachCurve.active && approachCurve.keys.length === 2
  && approx(approachCurve.keys[0].dt, -0.6) && approx(approachCurve.keys[0].distance, 2.2)
  && approx(approachCurve.keys[1].dt, 0) && approx(approachCurve.keys[1].distance, 1.6)
  && approx(prof.desiredDistanceAt({ distance: 1.6, distancePreset: 'single', distanceKeys: approachCurve.keys }, 1.7, { contactAt: 2 }), 1.9)
  && separateCurve.ok && separateCurve.active
  && approx(separateCurve.keys[0].dt, 0) && approx(separateCurve.keys[0].distance, 1.6)
  && approx(separateCurve.keys[1].dt, 0.5) && approx(separateCurve.keys[1].distance, 2.1)
  && approx(prof.desiredDistanceAt({ distance: 1.6, distancePreset: 'single', distanceKeys: separateCurve.keys }, 2.25, { contactAt: 2 }), 1.85)
  && zeroCurve.ok && !zeroCurve.active && zeroCurve.keys.length === 0,
  'W25-01 相近/相离按平均速度生成线性 distanceKeys：接触前收拢、接触后拉开；速度 0 不写键',
  JSON.stringify({ approachCurve, separateCurve, zeroCurve }));

// B. 服务层曲线 + 播放态距离求解
const base = setupPair();
ok(base.pair.ok && base.edge && approx(base.edge.defenseContactAt ?? base.edge.attackContactAt, 2, 1e-3),
  'W25-02 基线配对创建成功且共同接触帧=2', JSON.stringify({ ok: base.pair.ok, edge: base.edge }));
const edgeId = base.edge.id;
const attackId = base.attack.id;
const defenseId = base.defense.id;
base.edge.bake = { curves: { attack: [{ t: 0 }], defense: [{ t: 0 }] }, weights: { attack: 1, defense: 0 } };
const historyBefore = (base.host._w10PairHistory || []).length;
const setApproach = svc.setCombatEdgeSpeedCurve(base.host, edgeId, { direction: 'approach', speed: 1.0 });
const edgeAfterApproach = svc.getCombatState(base.host).edges.find((e) => e.id === edgeId);
ok(setApproach.ok && setApproach.changed && setApproach.active && setApproach.direction === 'approach'
  && approx(setApproach.speed, 1.0) && setApproach.keys.length === 2
  && approx(setApproach.peakDelta, setApproach.window?.before ?? 0, 1e-3)
  && (setApproach.window?.before ?? 0) > 0.6
  && edgeAfterApproach.distancePreset === 'single'
  && edgeAfterApproach.distanceKeys?.length === 2
  && edgeAfterApproach.metadata?.w10PairCurve?.direction === 'approach'
  && !edgeAfterApproach.bake
  && (base.host._w10PairHistory || []).length === historyBefore + 1,
  'W25-03 setCombatEdgeSpeedCurve 写入 distanceKeys/metadata、清旧烘焙并进入 W10 历史',
  JSON.stringify({ setApproach, edge: edgeAfterApproach }));

const cBase = Number(edgeAfterApproach.defenseContactAt ?? 2);
const interactionContact = svc.getCombatEdgeInteraction(base.host, edgeId, cBase);
const interactionPre = svc.getCombatEdgeInteraction(base.host, edgeId, cBase - 0.3);
const curveState = svc.readCombatPairCurve(base.host, edgeId);
ok(interactionContact.ok && interactionPre.ok && curveState.ok && curveState.active
  && approx(interactionContact.desiredDistance, 1.6, 1e-3) && approx(interactionContact.delta, 0, 1e-3)
  && approx(interactionPre.desiredDistance, 1.9, 1e-3) && approx(interactionPre.delta, 0.3, 1e-3)
  && interactionPre.range.start <= cBase - 0.3 && interactionPre.range.end >= cBase
  && approx(curveState.before, setApproach.window?.before ?? 0.896, 1e-3) && curveState.after === 0,
  'W25-04 目标距离按速度线性变化：接触帧=基础 1.6m，接触前 0.3s=1.9m（+0.3m），时间滑轴范围覆盖互动窗',
  JSON.stringify({ interactionContact, interactionPre, curveState }));

const offContact = cp.collectCombatOffsetsAtTime(base.host, cBase).get('A');
const offPre = cp.collectCombatOffsetsAtTime(base.host, cBase - 0.3).get('A');
ok(offContact && offPre && offContact.x > 0.7 && offPre.x > 0.15 && offContact.x > offPre.x + 0.2,
  'W25-05 播放态实际位移消费相近曲线：基础间距 2.4m 时接触帧拉近约 0.8m，接触前 0.3s 拉近更少（随包络平滑过渡）',
  JSON.stringify({ offContact, offPre }));

const setSeparate = svc.setCombatEdgeSpeedCurve(base.host, edgeId, { direction: 'separate', speed: 1.0 });
const edgeAfterSep = svc.getCombatState(base.host).edges.find((e) => e.id === edgeId);
const cAfterSep = Number(edgeAfterSep.defenseContactAt ?? 2);
const sepAfter = svc.getCombatEdgeInteraction(base.host, edgeId, cAfterSep + 0.25);
const offSepContact = cp.collectCombatOffsetsAtTime(base.host, cAfterSep).get('A');
const offSepAfter = cp.collectCombatOffsetsAtTime(base.host, cAfterSep + 0.25).get('A');
ok(setSeparate.ok && setSeparate.direction === 'separate' && approx(sepAfter.desiredDistance, 1.85, 0.01)
  && offSepContact && offSepAfter && offSepAfter.x > 0.1 && offSepAfter.x < offSepContact.x - 0.08,
  'W25-06 播放态实际位移消费相离曲线：接触后 0.25s 目标距离 1.85m，攻击方相对接触帧退开',
  JSON.stringify({ setSeparate, sepAfter, offSepContact, offSepAfter }));

const edgeBeforeReset = clone(svc.getCombatState(base.host).edges.find((e) => e.id === edgeId));
const reset1 = svc.restoreCombatEdgeCurveDefault(base.host, edgeId);
const edgeAfterReset = clone(svc.getCombatState(base.host).edges.find((e) => e.id === edgeId));
const reset2 = svc.restoreCombatEdgeCurveDefault(base.host, edgeId);
const edgeAfterReplay = clone(svc.getCombatState(base.host).edges.find((e) => e.id === edgeId));
const reset3 = svc.restoreCombatEdgeCurveDefault(base.host, edgeId);
const edgeAfterReset3 = clone(svc.getCombatState(base.host).edges.find((e) => e.id === edgeId));
ok(reset1.ok && reset1.changed && reset1.restoredDefault
  && edgeAfterReset.distanceKeys === undefined && edgeAfterReset.distancePreset === 'single'
  && edgeAfterReset.metadata?.w10PairCurve === undefined
  && reset2.ok && reset2.replayed && edgeAfterReplay.distanceKeys?.length === 2
  && edgeAfterReplay.metadata?.w10PairCurve?.direction === 'separate'
  && approx(edgeAfterReplay.metadata?.w10PairCurve?.speed, 1.0)
  && reset3.ok && reset3.restoredDefault && edgeAfterReset3.distanceKeys === undefined,
  'W25-07 复原键清除当前曲线并回到固定接触距离；再次点击可用一档记忆恢复上次相近/相离设置',
  JSON.stringify({ reset1, reset2, reset3, before: edgeBeforeReset.metadata }));

// C. 时间锁
const lock = setupPair();
const lockEdgeId = lock.edge.id;
const lockAttackId = lock.attack.id;
const lockDefenseId = lock.defense.id;
const lockStart = { a: lock.attack.time, d: lock.defense.time, ca: lock.edge.attackContactAt, cd: lock.edge.defenseContactAt };
const lockMove = svc.setCombatNodeTimeWithPairFollow(lock.host, lockAttackId, lock.attack.time + 0.5);
const lockEdgeAfter = svc.getCombatState(lock.host).edges.find((e) => e.id === lockEdgeId);
const lockAttackAfter = findNode(lock.host, lockAttackId);
const lockDefenseAfter = findNode(lock.host, lockDefenseId);
ok(lockMove.ok && lockMove.changed && approx(lockMove.delta, 0.5)
  && lockMove.movedNodeIds.length === 2
  && approx(lockAttackAfter.time, lockStart.a + 0.5) && approx(lockDefenseAfter.time, lockStart.d + 0.5)
  && approx(lockEdgeAfter.attackContactAt - lockStart.ca, 0.5, 0.01)
  && approx(lockEdgeAfter.defenseContactAt - lockStart.cd, 0.5, 0.01)
  && Math.abs(Number(lockEdgeAfter.attackContactAt) - Number(lockEdgeAfter.defenseContactAt)) < 0.002,
  'W25-08 横向拖动时间锁：拖动一端 +0.5s，同一 W10 绑定组两端一起 +0.5s，接触帧差保持不变',
  JSON.stringify({ lockStart, lockMove, lockAttackAfter, lockDefenseAfter, lockEdgeAfter }));

const blocker = lock.host.addNode('B', { type: 'nod', label: '阻挡', duration: 1.2 }, lockDefenseAfter.time + 0.7);
const snapshotBeforeConflict = clone(lock.host.tracks);
const conflictMove = svc.setCombatNodeTimeWithPairFollow(lock.host, lockAttackId, lockAttackAfter.time + 0.5);
ok(!conflictMove.ok && conflictMove.code === 'time-overlap'
  && JSON.stringify(lock.host.tracks) === JSON.stringify(snapshotBeforeConflict)
  && blocker.time === lockDefenseAfter.time + 0.7,
  'W25-09 时间锁冲突零修改：对端同步后若与同轴相邻动作重叠，整次拖动拒绝、两端时间都不变',
  JSON.stringify({ conflictMove }));

const trimHost = setupPair();
const trimAttack = trimHost.attack;
const trimDefense = trimHost.defense;
const trimEdgeId = trimHost.edge.id;
const trimOldContact = Number(trimHost.edge.defenseContactAt ?? trimHost.edge.attackContactAt);
const trimOldDefenseTime = trimDefense.time;
const trimResult = svc.setCombatNodeDurationWithPairFollow(trimHost.host, trimAttack.id, 2.0);
const trimEdge = svc.getCombatState(trimHost.host).edges.find((e) => e.id === trimEdgeId);
const trimDefenseAfter = findNode(trimHost.host, trimDefense.id);
ok(trimResult.ok && trimResult.changed && trimResult.contactDelta > 0.1
  && approx(trimDefenseAfter.time - trimOldDefenseTime, trimResult.contactDelta, 1e-3)
  && findNode(trimHost.host, trimAttack.id).duration === 2.0
  && Math.abs(Number(trimEdge.attackContactAt) - Number(trimEdge.defenseContactAt)) < 0.002
  && Math.abs(Number(trimEdge.defenseContactAt) - (trimOldContact + trimResult.contactDelta)) < 0.01,
  'W25-10 改时长时间锁：拉伸攻击动作改变接触偏移后，防守端按接触差自动平移，双方接触帧重新同刻',
  JSON.stringify({ trimResult, trimEdge }));

const trimBlockerTime = findNode(trimHost.host, trimDefense.id).time + 0.4;
trimHost.host.addNode('B', { type: 'nod', label: '阻挡', duration: 1.0 }, trimBlockerTime);
const trimSnap = clone(trimHost.host.tracks);
const trimConflict = svc.setCombatNodeDurationWithPairFollow(trimHost.host, trimAttack.id, 2.6);
ok(!trimConflict.ok && trimConflict.code === 'time-overlap'
  && JSON.stringify(trimHost.host.tracks) === JSON.stringify(trimSnap)
  && findNode(trimHost.host, trimAttack.id).duration === 2.0,
  'W25-11 改时长冲突回滚：对端让位会重叠时，动作时长与对端时间整体回滚',
  JSON.stringify({ trimConflict }));

const replaceHost = setupPair();
const repAttackTime = replaceHost.attack.time;
const repDefenseTime = replaceHost.defense.time;
const repRes = svc.replaceCombatNodeAction(replaceHost.host, replaceHost.attack.id, {
  type: 'overhead_swing', label: '过顶劈', duration: 4.2,
});
const repEdge = svc.getCombatState(replaceHost.host).edges.find((e) => e.id === replaceHost.edge.id);
ok(repRes.ok && repRes.changed && repRes.contactAlignment?.mode === 'shift-counterparts'
  && findNode(replaceHost.host, replaceHost.attack.id).time === repAttackTime
  && findNode(replaceHost.host, replaceHost.defense.id).time !== repDefenseTime
  && Math.abs(Number(repEdge.attackContactAt) - Number(repEdge.defenseContactAt)) < 0.002,
  'W25-12 替换动作后保持接触帧：被替换动作原位、对端按新接触帧自动移动，无需手动对齐',
  JSON.stringify({ repRes, repEdge }));

// D. 极简 UI 与显示门控
ok(ui.resolveW10WeaponRole('thrust_step') === 'attack'
  && ui.resolveW10WeaponRole('sword_parry') === 'defense'
  && ui.resolveW10WeaponRole('attack') === null
  && ui.resolveW10WeaponRole('dodge') === null
  && ui.resolveW10WeaponRole('nod') === null
  && ui.resolveW10WeaponRole('draw_sword') === null
  && ui.resolveW10WeaponRole('throw_light') === null,
  'W25-13 控件资格真源：仅武器近战攻/防进入；徒手、普通、拔剑与投掷类全部排除',
  JSON.stringify({ attack: ui.resolveW10WeaponRole('thrust_step'), defense: ui.resolveW10WeaponRole('sword_parry') }));

const uiHost = setupPair().host;
const uiState = svc.getCombatState(uiHost);
const uiEdge = uiState.edges[0];
const uiAttackId = uiEdge.attackNodeId;
const uiDefenseId = uiEdge.defenseNodeId;
const normalNode = uiHost.addNode('A', { type: 'walk', label: '行走', duration: 2 }, 8);
const panelHtml = ui.renderPairCurvePanelHtml(uiHost, uiAttackId, { time: 2 });
const defensePanelHtml = ui.renderPairCurvePanelHtml(uiHost, uiDefenseId, { time: 2 });
const countToken = (src, token) => src.split(token).length - 1;
ok(panelHtml.includes('id="w10PairCurvePanel"')
  && countToken(panelHtml, 'id="w10CurveResetBtn"') === 1
  && countToken(panelHtml, 'id="w10CurveDirectionSwitch"') === 1
  && countToken(panelHtml, 'id="w10CurveTimeSlider"') === 1
  && countToken(panelHtml, 'id="w10CurveSpeedSlider"') === 1
  && !panelHtml.includes('w10UndoBtn') && !panelHtml.includes('w10BatchRepairBtn')
  && !panelHtml.includes('data-w10-role') && !panelHtml.includes('data-w10-edge-preset')
  && !panelHtml.includes('data-w10-edge-action') && !panelHtml.includes('选中动作与格斗配对详情')
  && defensePanelHtml.includes('id="w10PairCurvePanel"'),
  'W25-14 极简控件只有 1 个复原键、1 个相近/相离切换、1 条时间滑轴、1 条速度滑轴；无旧对齐/换轴/预设/详情项',
  panelHtml);

const unboundHost = createHost();
const unboundAttack = unboundHost.addNode('A', { type: 'thrust_step', label: '踏步刺', duration: 1.4 }, 2);
const thrown = setupPair({ attackType: 'throw_light', defenseType: 'catch_return', distancePreset: 'single' });
ok(ui.renderPairCurvePanelHtml(uiHost, normalNode.id) === ''
  && ui.renderPairCurvePanelHtml(unboundHost, unboundAttack.id) === ''
  && (!thrown.edge || ui.renderPairCurvePanelHtml(thrown.host, thrown.attack.id) === ''),
  'W25-15 门控：普通动作、未绑定武器动作、投掷类配对都不渲染极简控件');

const sharedHost = createHost(2.4);
sharedHost.tracks.push({ id: 'C', label: 'C', position: [0, 0, 0], nodes: [] });
const sharedPair = svc.applyCombatPair(sharedHost, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'sword_parry',
  contactAt: 2, distance: 1.6, distancePreset: 'single',
});
const sharedDefenseId = sharedPair.edges[0].defenseNodeId;
const sharedContactAt = Number(svc.getCombatState(sharedHost).edges[0].defenseContactAt ?? 2);
const second = ui.commitCardDrop(sharedHost, ui.buildCardPairDraft(sharedHost, {
  role: 'attack', actionType: 'sweep_cut', defenseNodeId: sharedDefenseId,
}).draft, { trackId: 'C', time: 7 });
const defenseEdgeIds = ui.collectW10CurveEdgeIds(sharedHost, sharedDefenseId);
const sharedEdgesAfter = svc.getCombatState(sharedHost).edges;
const oneToManySet = defenseEdgeIds.every((id) => svc.setCombatEdgeSpeedCurve(sharedHost, id, { direction: 'approach', speed: 0.8 }).ok);
ok(second.ok && defenseEdgeIds.length === 2 && oneToManySet
  && sharedEdgesAfter.every((e) => Math.abs(Number(e.attackContactAt) - Number(e.defenseContactAt)) < 0.01)
  && defenseEdgeIds.every((id) => svc.getCombatState(sharedHost).edges.find((e) => e.id === id)?.distanceKeys?.length === 2),
  'W25-16 一对多防守：选中该防守动作时收集全部绑定边，速度曲线逐条写入不串边',
  JSON.stringify({ second: second.ok, defenseEdgeIds, oneToManySet, contacts: sharedEdgesAfter.map((e) => [e.attackContactAt, e.defenseContactAt]) }));

const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const playerSource = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
ok(uiSource.includes('export function renderPairCurvePanelHtml')
  && uiSource.includes('const jumpEligible = Boolean(selectedNode && (resolveW10WeaponRole(selectedType) || resolveCardPreset(selectedType).ok));')
  && uiSource.includes("if (jumpEligible && matched && libraryVisible")
  && uiSource.includes("mode = 'mini'")
  && uiSource.includes('bindPairCurveControls(host, container, curveEdgeIds)')
  && playerSource.includes('setCombatNodeTimeWithPairFollow(this, nodeId, t')
  && playerSource.includes('setCombatNodeDurationWithPairFollow(this, nodeId, dur')
  && htmlSource.includes("player.setNodeTime(n.id, Math.max(0, Math.round((n.time + deltaSec) * 10) / 10), { followPairs: true })")
  && htmlSource.includes("player.setNodeDuration(node.id, next, { followPairs: true })")
  && htmlSource.includes('window._w10CombatPanel'),
  'W25-17 接线：侧栏仅武器攻防进入 mini 分支并按角色自动跳转；时间线水平拖动/时长拉伸显式启用配对跟随');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);