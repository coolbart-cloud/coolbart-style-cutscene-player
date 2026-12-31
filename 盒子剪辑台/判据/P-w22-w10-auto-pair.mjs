#!/usr/bin/env node
/**
 * P-w22-w10-auto-pair.mjs — WP22-5 无显式 combatRelations 时的默认自动配对
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const svc = await imp('js/combat-pair-service.mjs');
const inter = await imp('js/combat-interaction.mjs');
const reg = await imp('js/node-registry.js');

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

function makeHost(trackIds = ['A', 'B', 'C']) {
  let seq = 0;
  return {
    tracks: trackIds.map((id) => ({ id, label: id, nodes: [] })),
    cameraTrack: { nodes: [] },
    timeline: { currentTime: 0 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `a${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
      track.nodes.push(node);
      return node;
    },
    invalidatePlaybackCache() { this._cacheBusts = (this._cacheBusts || 0) + 1; },
  };
}

function placePairAccurate(host, attackTrack, defenseTrack, attackType = 'thrust_step', defenseType = 'sword_parry', base = 2) {
  const atkDur = reg.getActionMeta(attackType)?.duration || 5;
  const defDur = reg.getActionMeta(defenseType)?.duration || 5;
  const attack = host.addNode(attackTrack, { type: attackType, duration: atkDur, label: attackType, category: 'weapon_attack' }, base);
  const contact = inter.contactTime({ ...attack, __w10Role: 'attack' }, reg.getActionMeta(attackType));
  const defenseOffset = inter.contactTime({ type: defenseType, time: 0, duration: defDur, __w10Role: 'defense' }, reg.getActionMeta(defenseType));
  const defTime = Math.max(0, contact - defenseOffset);
  const defense = host.addNode(defenseTrack, { type: defenseType, duration: defDur, label: defenseType, category: 'weapon_defense' }, defTime);
  return { attack, defense, contact, defTime };
}

const uniqueHost = makeHost();
const pair = placePairAccurate(uniqueHost, 'A', 'B');
const beforeTimes = uniqueHost.tracks.flatMap((t) => t.nodes.map((n) => n.time));
const auto = svc.autoBindCombatPairs(uniqueHost, { source: 'test' });
const edge = svc.getCombatState(uniqueHost).edges[0];
ok(auto.ok && auto.applied.length === 1 && auto.warnings.length === 0
  && auto.applied[0].attackNodeId === pair.attack.id
  && auto.applied[0].defenseNodeId === pair.defense.id
  && edge?.attackNodeId === pair.attack.id && edge?.defenseNodeId === pair.defense.id,
  'W22A-01 全局唯一一攻一守时自动绑定为同一条 W10 edge',
  JSON.stringify(auto));

ok(uniqueHost.tracks.flatMap((t) => t.nodes.map((n) => n.time)).join(',') === beforeTimes.join(',')
  && uniqueHost.tracks.reduce((n, t) => n + t.nodes.length, 0) === 2
  && edge.distancePreset === 'single'
  && edge.metadata?.source === 'default-auto-pair'
  && edge.metadata?.autoPairBatchId === auto.batchId,
  'W22A-02 自动配对不改时间、不新增动作、不静默对齐，并记录 default-auto-pair 来源与 single 预设');

const undo = svc.undoLastCombatPair(uniqueHost);
const afterUndoEdges = svc.getCombatState(uniqueHost).edges.length;
const redo = svc.redoLastCombatPair(uniqueHost);
ok(undo.ok && afterUndoEdges === 0
  && redo.ok && svc.getCombatState(uniqueHost).edges.length === 1
  && svc.getCombatState(uniqueHost).edges[0].id === auto.applied[0].edgeId,
  'W22A-03 自动配对进入 W10 统一历史，撤销/重做恢复 edge 且 id 稳定');

const farHost = makeHost();
placePairAccurate(farHost, 'A', 'B');
const farAuto = svc.autoBindCombatPairs(farHost, { timeTolerance: 0.001 });
ok(farAuto.ok && farAuto.applied.length === 1 && farAuto.warnings.length === 0,
  'W22A-04 全局仅一攻一守直接配对，不受多候选容差阈值影响');

const multiHost = makeHost();
const pNear = placePairAccurate(multiHost, 'A', 'C', 'thrust_step', 'sword_parry', 2);
const farAttack = multiHost.addNode('B', { type: 'overhead_swing', duration: 5, label: '过顶劈', category: 'weapon_attack' }, 9);
const multiAuto = svc.autoBindCombatPairs(multiHost, {});
const multiEdges = svc.getCombatState(multiHost).edges;
ok(multiAuto.ok && multiAuto.applied.length === 1
  && multiEdges.length === 1
  && multiEdges[0].attackNodeId === pNear.attack.id
  && multiEdges[0].defenseNodeId === pNear.defense.id
  && multiAuto.skipped.some((s) => s.nodeId === farAttack.id && s.code === 'combat-auto-pair-no-mutual-nearest'),
  'W22A-05 多候选时只配彼此唯一最近的一对，其余候选跳过并给出可读诊断',
  JSON.stringify({ applied: multiAuto.applied, skipped: multiAuto.skipped, warnings: multiAuto.warnings }));

// 构造同一接触时间的 2 攻 2 防（所有不同轴组合都合法且等距）。
const ambHost = makeHost(['A', 'B', 'C', 'D']);
const atkMeta = reg.getActionMeta('thrust_step');
const defMeta = reg.getActionMeta('sword_parry');
const contactAt = 3;
const atkOffset = inter.contactTime({ type: 'thrust_step', time: 0, duration: atkMeta.duration || 5, __w10Role: 'attack' }, atkMeta);
const defOffset = inter.contactTime({ type: 'sword_parry', time: 0, duration: defMeta.duration || 5, __w10Role: 'defense' }, defMeta);
const atkStart = contactAt - atkOffset;
const defStart = contactAt - defOffset;
ambHost.addNode('A', { type: 'thrust_step', duration: atkMeta.duration || 5, label: '突刺', category: 'weapon_attack' }, atkStart);
ambHost.addNode('B', { type: 'thrust_step', duration: atkMeta.duration || 5, label: '突刺', category: 'weapon_attack' }, atkStart);
ambHost.addNode('C', { type: 'sword_parry', duration: defMeta.duration || 5, label: '剑格挡', category: 'weapon_defense' }, defStart);
ambHost.addNode('D', { type: 'sword_parry', duration: defMeta.duration || 5, label: '剑格挡', category: 'weapon_defense' }, defStart);
const ambAuto = svc.autoBindCombatPairs(ambHost, { timeTolerance: 2, ambiguityMargin: 0.2 });
ok(ambAuto.ok && ambAuto.applied.length === 0
  && svc.getCombatState(ambHost).edges.length === 0
  && ambAuto.warnings.some((w) => w.code === 'combat-auto-pair-ambiguous'),
  'W22A-06 多候选等距无法唯一判定时全部跳过并返回 ambiguous，绝不错配',
  JSON.stringify({ applied: ambAuto.applied, warnings: ambAuto.warnings }));

const sameTrackHost = makeHost(['A', 'B']);
sameTrackHost.addNode('A', { type: 'thrust_step', duration: 5, label: '突刺', category: 'weapon_attack' }, 2);
sameTrackHost.addNode('A', { type: 'sword_parry', duration: 5, label: '剑格挡', category: 'weapon_defense' }, 2);
const sameTrackAuto = svc.autoBindCombatPairs(sameTrackHost, {});
ok(sameTrackAuto.ok && sameTrackAuto.applied.length === 0
  && svc.getCombatState(sameTrackHost).edges.length === 0
  && sameTrackAuto.warnings.every((w) => w.code !== ''),
  'W22A-07 同一条人物轴上的攻防动作不会被自动配对（禁止同轴不变量）');

const unarmedHost = makeHost();
unarmedHost.addNode('A', { type: 'kick', duration: 2, label: '踢', category: 'standard' }, 2);
unarmedHost.addNode('B', { type: 'dodge', duration: 2, label: '闪避', category: 'standard' }, 2);
const unarmedAuto = svc.autoBindCombatPairs(unarmedHost, {});
// WP32 迁移：dodge 归移动防守（intent=evade），自动配对模式由 melee_unarmed 接触锁改为 evade；距离仍取徒手档案 1.1m。
ok(unarmedAuto.ok && unarmedAuto.applied.length === 1
  && svc.getCombatState(unarmedHost).edges[0].distance === 1.1
  && svc.getCombatState(unarmedHost).edges[0].engagementMode === 'evade_weapon'
  && svc.getCombatState(unarmedHost).edges[0].metadata?.defenseType === 'dodge',
  'W22A-08 徒手+闪避同样按 W10 档案自动配对，默认距离/模式来自档案（1.1m / evade）', JSON.stringify(svc.getCombatState(unarmedHost).edges[0]));

const boundHost = makeHost();
const boundPair = placePairAccurate(boundHost, 'A', 'B');
const bindRes = svc.bindCombatNodes(boundHost, {
  attackNodeId: boundPair.attack.id,
  defenseNodeId: boundPair.defense.id,
  distancePreset: 'single',
});
const extraDef = boundHost.addNode('C', { type: 'sword_parry', duration: 5, label: '剑格挡', category: 'weapon_defense' }, 5);
const boundAuto = svc.autoBindCombatPairs(boundHost, {});
ok(bindRes.ok && boundAuto.ok && boundAuto.applied.length === 0
  && svc.getCombatState(boundHost).edges.length === 1
  && svc.getCombatState(boundHost).edges[0].id === bindRes.edge.id
  && boundAuto.skipped.some((s) => s.nodeId === extraDef.id),
  'W22A-09 已绑定节点不被二次自动配对，已存在 edge id 保持不变');

const pageSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const playerSource = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
ok(playerSource.includes('autoBindCombatPairsFromTimeline')
  && playerSource.includes('autoBindCombatPairs(this')
  && pageSource.includes('let explicitCombatState = Array.isArray(d.combatRelations)')
  && pageSource.includes("sidecar.w10Combat")
  && pageSource.includes('if (!explicitCombatState && proposalRelations.length === 0')
  && !pageSource.includes('!hasProjectDocument && proposalRelations.length === 0')
  && pageSource.includes('player.autoBindCombatPairsFromTimeline({ source: \'home-import-macro\' })')
  && pageSource.includes("importProjectDocument("),
  'W22A-10 只在无显式攻守状态时触发默认自动配对（主页最小 projectDocument 不误判为工程重开；显式 relations 或 sidecar.w10Combat 不越权配对）');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);