#!/usr/bin/env node
/**
 * P-w10-combat-binding-solver.mjs — W10-00/01/02 最小领域闭环
 *
 * 覆盖：
 * - 只承认武器攻击/武器防守动作；
 * - 一个防守节点对多个攻击节点的 bridge/edge 模型；
 * - 接触帧、时间漂移、接触时间对齐；
 * - 默认防守锚定的距离求解与播放态 warp 采样；
 * - 同时多攻击过度约束报告；
 * - 三人场景中的端点换轴（节点跨 track 移动，edge 身份不变）。
 *
 * 不启动浏览器，不验证 WebGL 画面；UI 二级菜单、真实拖拽和播放接入由后续判据覆盖。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const registry = await import(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href);
const combat = await import(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href);

const { getActionMeta } = registry;
const {
  isCombatAttackMeta,
  isCombatDefenseMeta,
  createCombatEdge,
  createCombatBridge,
  normalizeCombatState,
  addAttackToBridge,
  findSimultaneousContactConflicts,
  solveContactAlignment,
  buildAlignmentWarp,
  alignedStartTimeToContact,
  moveNodeBetweenTracks,
  buildCombatAlignmentPlan,
  buildCombatEdgeBake,
  sampleCombatBakeCurve,
  isCombatBakeCurrent,
  edgeIdFor,
  W10_COMBAT_SCHEMA,
  W10_BAKE_SCHEMA,
} = combat;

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
const approx = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const attackType = 'thrust_step';
const defenseType = 'overhead_block';
const attackMeta = getActionMeta(attackType);
const defenseMeta = getActionMeta(defenseType);

ok(isCombatAttackMeta(attackMeta), 'W10-01 真实 thrust_step 被识别为武器攻击口');
ok(isCombatDefenseMeta(defenseMeta), 'W10-02 真实 overhead_block 被识别为武器防守口');
ok(!isCombatAttackMeta(getActionMeta('draw_sword')), 'W10-03 拔剑等非接触 needsTarget 攻击姿态不进入第一版格斗配对');

function makeNode(id, type, trackId, time, duration, position) {
  return { id, type, characterId: trackId, time, duration, position };
}

const attack = makeNode('atk-1', attackType, 'A', 1, 5, [2, 0, 0]);
const defense = makeNode('def-1', defenseType, 'B', 0.95, 5, [-2, 0, 0]);

const edgeResult = createCombatEdge({ attack, defense, attackMeta, defenseMeta });
ok(edgeResult.ok === true, 'W10-04 攻击/防守节点可建立二元 edge', JSON.stringify(edgeResult.errors || []));
ok(edgeResult.edge.id === edgeIdFor('atk-1', 'def-1'), 'W10-05 edge id 由双方稳定节点 id 派生');
ok(approx(edgeResult.edge.attackContactAt, 4.2) && approx(edgeResult.edge.defenseContactAt, 4.2),
  'W10-06 接触时间按 hitAt/blockAt 归一化相位计算',
  JSON.stringify(edgeResult.edge));
ok(edgeResult.edge.distance > 0, 'W10-07 未提供动作对距离时返回可调默认接触距离');

const attack2 = makeNode('atk-2', 'sweep_cut', 'A', 6, 5, [2, 0, 0]);
const bridgeResult = createCombatBridge({
  defense,
  attacks: [attack, attack2],
  metaResolver: getActionMeta,
});
ok(bridgeResult.ok && bridgeResult.bridge.attackNodeIds.length === 2 && bridgeResult.edges.length === 2,
  'W10-08 一个防守承接节点可桥接多个顺序攻击节点',
  JSON.stringify(bridgeResult.errors || []));

const sameTrack = createCombatEdge({
  attack,
  defense: { ...defense, characterId: 'A' },
  attackMeta,
  defenseMeta,
});
ok(!sameTrack.ok && sameTrack.errors.some((e) => e.code === 'same-character-track'),
  'W10-09 同一人物轴上的攻击/防守不能被当成双人交互');

const driftedDefense = makeNode('def-drift', defenseType, 'B', 2, 5, [-2, 0, 0]);
const driftEdge = createCombatEdge({ attack, defense: driftedDefense, attackMeta, defenseMeta });
ok(driftEdge.ok && driftEdge.warnings.some((w) => w.code === 'contact-time-drift'),
  'W10-10 接触时间超出容差时给出漂移警告，但不擅自移动节点',
  JSON.stringify(driftEdge.warnings));

const alignedStart = alignedStartTimeToContact(defense, defenseMeta, 4.2, 'defense');
ok(approx(alignedStart, 0.95), 'W10-11 可反推防守动作对齐指定接触帧所需开始时间');

const solve = solveContactAlignment({
  attackPosition: [2, 0, 0],
  defensePosition: [-2, 0, 0],
  desiredDistance: 1.6,
});
ok(solve.ok && approx(solve.currentDistance, 4) && approx(solve.attackDelta.x, -2.4) && approx(solve.defenseDelta.x, 0),
  'W10-12 默认防守锚定时，攻击方承担全部水平距离修正',
  JSON.stringify(solve));

const warp = buildAlignmentWarp({
  node: attack,
  contactAt: 4.2,
  delta: solve.attackDelta,
  warpIn: 0.35,
  warpOut: 0.45,
});
const atInStart = warp.keys.find((k) => approx(k.time, 3.85));
const atContact = warp.keys.find((k) => approx(k.time, 4.2));
const atEnd = warp.keys.find((k) => approx(k.time, 6));
ok(warp.ok && atInStart && approx(atInStart.positionOffset.x, 0)
  && atContact && approx(atContact.positionOffset.x, -2.4)
  && atEnd && approx(atEnd.positionOffset.x, 0),
  'W10-13 warp 曲线在进入点为 0、接触点达到修正量、退出后回到 0',
  JSON.stringify(warp.keys));

const simultaneousState = normalizeCombatState({
  bridges: [{ defenseNodeId: 'def-1', attackNodeIds: ['a1', 'a2'] }],
  edges: [
    { attackNodeId: 'a1', defenseNodeId: 'def-1', defenseContactAt: 4.2 },
    { attackNodeId: 'a2', defenseNodeId: 'def-1', defenseContactAt: 4.22 },
  ],
});
const conflicts = findSimultaneousContactConflicts(simultaneousState, { tolerance: 0.12 });
ok(conflicts.length === 1 && conflicts[0].attackNodeIds.length === 2,
  'W10-14 同一防守窗口内同时承受多个攻击时报告过度约束，不猜朝向');

let state = normalizeCombatState();
state = addAttackToBridge(state, edgeResult.edge);
ok(state.schema === W10_COMBAT_SCHEMA
  && state.bridges[0]?.defenseNodeId === 'def-1'
  && state.bridges[0]?.attackNodeIds.includes('atk-1')
  && state.edges.length === 1,
  'W10-15 bridge/edge 状态可规范化并增量加入 sidecar 集合');

const host = {
  tracks: [
    { id: 'A', nodes: [attack] },
    { id: 'C', nodes: [] },
  ],
};
const moved = moveNodeBetweenTracks(host, 'atk-1', 'C', { time: 1.25 });
ok(moved.ok && moved.moved
  && host.tracks[0].nodes.length === 0
  && host.tracks[1].nodes[0].id === 'atk-1'
  && host.tracks[1].nodes[0].characterId === 'C'
  && approx(host.tracks[1].nodes[0].time, 1.25)
  && edgeResult.edge.attackNodeId === 'atk-1',
  'W10-16 三人场景可把已锚定端点换到另一人物轴，节点 id 与 edge 身份保持不变');

const plan = buildCombatAlignmentPlan({ attack, defense, attackMeta, defenseMeta });
ok(plan.ok && plan.warps.length >= 1 && approx(plan.solve.desiredDistance, 1.6),
  'W10-17 汇总计划同时给出接触信息、距离求解和播放态 warp 曲线',
  JSON.stringify(plan.errors || []));

const bakeAttack = makeNode('atk-bake', attackType, 'A', 1, 5, [2, 0, 0]);
const bakeDefense = makeNode('def-bake', defenseType, 'B', 0.95, 5, [-2, 0, 0]);
const bakeEdgeResult = createCombatEdge({
  attack: bakeAttack,
  defense: bakeDefense,
  attackMeta,
  defenseMeta,
});
const bakeResult = buildCombatEdgeBake({
  edge: bakeEdgeResult.edge,
  attack: bakeAttack,
  defense: bakeDefense,
  attackTrackId: 'A',
  defenseTrackId: 'B',
  sampleHz: 20,
});
ok(bakeResult.ok && bakeResult.bake.schema === W10_BAKE_SCHEMA,
  'W10-18 接触补偿可采样为 edge 级烘焙曲线',
  JSON.stringify(bakeResult.errors || bakeResult.code));
const attackCurve = bakeResult.bake.curves.attack;
const firstKey = attackCurve[0];
const contactKey = attackCurve.reduce((best, key) => (
  Math.abs(key.t - bakeEdgeResult.edge.attackContactAt) < Math.abs(best.t - bakeEdgeResult.edge.attackContactAt) ? key : best
), attackCurve[0]);
ok(firstKey && approx(firstKey.x, 0) && firstKey.e === 0,
  'W10-19 烘焙窗口起点偏移为零');
ok(contactKey && approx(contactKey.x, -2.4, 1e-3) && approx(contactKey.e, 1, 1e-3),
  'W10-20 烘焙接触点保留完整水平修正量',
  JSON.stringify(contactKey));
ok(approx(sampleCombatBakeCurve(attackCurve, bakeEdgeResult.edge.attackContactAt).x, -2.4, 1e-3),
  'W10-21 曲线插值器可在接触帧取回烘焙偏移');
ok(isCombatBakeCurrent(bakeResult.bake, {
  edge: bakeEdgeResult.edge,
  attack: bakeAttack,
  defense: bakeDefense,
  attackTrackId: 'A',
  defenseTrackId: 'B',
}), 'W10-22 未修改源节点时烘焙指纹有效');

bakeAttack.time = 1.2;
ok(!isCombatBakeCurrent(bakeResult.bake, {
  edge: bakeEdgeResult.edge,
  attack: bakeAttack,
  defense: bakeDefense,
  attackTrackId: 'A',
  defenseTrackId: 'B',
}), 'W10-23 攻击时间变化后旧烘焙曲线指纹失效');

const normalizedBakeState = normalizeCombatState({
  bridges: [],
  edges: [{ ...bakeEdgeResult.edge, bake: bakeResult.bake }],
});
ok(normalizedBakeState.edges[0].bake?.fingerprint === bakeResult.bake.fingerprint
  && normalizedBakeState.edges[0].bake.curves.attack.length > 0,
  'W10-24 W10 state 规范化保留合法烘焙曲线');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
