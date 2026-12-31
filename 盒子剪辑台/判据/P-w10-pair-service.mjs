#!/usr/bin/env node
/**
 * P-w10-pair-service.mjs — W10-01 host 成对创建最小服务
 *
 * 使用真实 CutPlayer.addNode 验证：
 * - 一次创建攻击/防守两个节点；
 * - 按共同接触帧反推开始时间；
 * - host._w10Combat 保存 bridge/edge；
 * - 失败/撤销恢复 tracks 与 W10 状态；
 * - 端点跨人物轴迁移不改变 edge 身份。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const service = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const combat = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href));
const { applyCombatPair, applyCombatAttackToDefense } = service;

CutPlayer.prototype._init = function initW10PairService() {};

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

const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
player.tailDuration = 30;
player.addTrack('hero', [-4, 0, 0]);
player.addTrack('hero', [4, 0, 0]);
player.addTrack('hero', [0, 0, 4]);

const result = service.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'overhead_block',
  contactAt: 5,
  distance: 1.5,
  // 显式固定表演窗口时长：本文件验证相位反推/对齐/烘焙算法，不依赖动作资源 clip 时长。
  // 默认时长是否与 action-registry 同源由 W10-S29 单独守护。
  attackDuration: 5,
  defenseDuration: 5,
});

ok(result.ok === true, 'W10-S1 真实 CutPlayer 可一次创建攻击与防守节点', JSON.stringify(result.errors || result.code));
ok(player.tracks[0].nodes.length === 1 && player.tracks[1].nodes.length === 1,
  'W10-S2 两个动作分别落入两条人物轴');
ok(approx(result.attack.time, 1.8) && approx(result.defense.time, 1.75),
  'W10-S3 双方按同一接触帧和各自 hitAt/blockAt 反推开始时间',
  JSON.stringify({ attack: result.attack.time, defense: result.defense.time }));
ok(result.attack.target === 'B' && result.defense.target === 'A',
  'W10-S4 两个节点保留既有 target 人物轴字段');
ok(player._w10Combat.bridges.length === 1 && player._w10Combat.edges.length === 1,
  'W10-S5 host 挂载一个 bridge 和一条 edge');
ok(result.edges[0].distance === 1.5 && result.alignmentPlan.ok,
  'W10-S6 实例距离覆盖与空间对齐计划同时返回');

const thirdTrackMove = service.moveCombatEndpointTrack(player, result.attack.id, 'C');
ok(thirdTrackMove.ok && thirdTrackMove.moved
  && player.tracks[0].nodes.length === 0
  && player.tracks[2].nodes[0].id === result.attack.id
  && player._w10Combat.edges[0].attackNodeId === result.attack.id,
  'W10-S7 攻击端点可换到第三人轴且 W10 edge 不重建');

const undoMove = service.undoLastCombatPair(player);
ok(undoMove.ok && player.tracks[0].nodes[0]?.id === result.attack.id,
  'W10-S8 换轴操作可由 W10 历史撤销');

const undoCreate = result.undo();
ok(undoCreate.ok && player.tracks.every((t) => t.nodes.length === 0)
  && player._w10Combat.edges.length === 0,
  'W10-S9 成对创建可整体撤销，不留下半对节点或 edge');

const rejectedSameTrack = service.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'A',
  attackType: 'thrust_step',
  defenseType: 'overhead_block',
});
ok(!rejectedSameTrack.ok && rejectedSameTrack.code === 'same-character-track',
  'W10-S10 同一人物轴拒绝建立双人攻击/防守 pair');

const rejectedRole = service.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'walk',
  defenseType: 'overhead_block',
});
ok(!rejectedRole.ok && rejectedRole.code === 'attack-role-invalid',
  'W10-S11 非攻击口动作不能通过 W10 pair 服务创建');

const bridgeFirst = applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'overhead_block',
  contactAt: 5,
});
const appended = applyCombatAttackToDefense(player, {
  attackTrackId: 'C',
  defenseNodeId: bridgeFirst.defense.id,
  attackType: 'sweep_cut',
  contactAt: 5,
});
ok(appended.ok, 'W10-S12 可向已有防守节点追加第二个攻击', JSON.stringify(appended.errors || appended.code));
ok(player.tracks[1].nodes.filter((n) => n.type === 'overhead_block').length === 1
  && player._w10Combat.bridges[0].attackNodeIds.length === 2
  && player._w10Combat.edges.length === 2,
  'W10-S13 一对多 bridge 不复制防守动作并保留两条 edge');
ok(appended.attack.target === 'B' && appended.edges[0].defenseNodeId === bridgeFirst.defense.id,
  'W10-S14 追加攻击仍指向同一防守承接节点');

player.cameraTrack = player.cameraTrack || { nodes: [] };
const cameraCopy = {
  id: 'w10-cam-copy',
  type: 'cut',
  copyOf: bridgeFirst.attack.id,
  subject: 'A',
};
player.cameraTrack.nodes.push(cameraCopy);

const blockedToAttackerAxis = service.moveCombatEndpointTrack(player, bridgeFirst.defense.id, 'A');
ok(!blockedToAttackerAxis.ok
  && blockedToAttackerAxis.code === 'target-track-is-combat-counterpart'
  && blockedToAttackerAxis.conflicts.length >= 1,
  'W10-S15 防守端点不能迁到任一关联攻击所在轴，避免 W10 edge 退化为同轨');

const moveWithCamera = service.moveCombatEndpointTrack(player, bridgeFirst.attack.id, 'C');
ok(moveWithCamera.ok
  && moveWithCamera.moved
  && cameraCopy.subject === 'C'
  && moveWithCamera.updatedCameraNodeIds.includes(cameraCopy.id),
  'W10-S16 动作换轴时跟随该动作的相机副本 subject 同步到新轴');

service.undoLastCombatPair(player);
const restoredCameraCopy = player.cameraTrack.nodes.find((n) => n.id === cameraCopy.id);
ok(restoredCameraCopy?.subject === 'A'
  && player.tracks.find((t) => t.id === 'A').nodes.some((n) => n.id === bridgeFirst.attack.id),
  'W10-S17 W10 换轴撤销同时恢复动作轴与相机副本主体');

const blockedSecondAttackerAxis = service.moveCombatEndpointTrack(player, bridgeFirst.defense.id, 'C');
ok(!blockedSecondAttackerAxis.ok
  && blockedSecondAttackerAxis.code === 'target-track-is-combat-counterpart',
  'W10-S18 一对多防守迁移时，目标轴存在任一攻击端点即拒绝并列出冲突 edge');

const legacyDefenseFallback = service.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'C',
  attackType: 'thrust_step',
  defenseType: 'parry_kick',
  attackTime: 2,
  // thrust_step 显式 5s 窗口（旧手写档）；parry_kick 为 clip 豁免动作，服务回退 2s。
  attackDuration: 5,
  defenseDuration: 2,
});
ok(legacyDefenseFallback.ok && approx(legacyDefenseFallback.defense.time, 4.2),
  'W10-S19 未标注 blockAt 的旧防守动作按中段接触相位反推开始时间',
  JSON.stringify(legacyDefenseFallback.defense?.time));
ok(Array.isArray(legacyDefenseFallback.warnings)
  && legacyDefenseFallback.warnings.some((w) => w.code === 'contact-phase-fallback' && w.role === 'defense'),
  'W10-S20 旧动作接触相位兜底必须返回显式 warning，不伪装成注册表标定值');

player.addTrack('hero', [0, 0, -4]);
legacyDefenseFallback.defense.metadata = { ...(legacyDefenseFallback.defense.metadata || {}), characterId: 'C' };
const metadataMove = service.moveCombatEndpointTrack(player, legacyDefenseFallback.defense.id, 'D');
ok(metadataMove.ok
  && legacyDefenseFallback.defense.characterId === 'D'
  && legacyDefenseFallback.defense.metadata.characterId === 'D',
  'W10-S21 换轴同步节点 metadata.characterId 镜像，避免 W9/coverage 投影仍读旧轴');

const alignPlayer = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
alignPlayer.tailDuration = 30;
alignPlayer.addTrack('hero', [-4, 0, 0]);
alignPlayer.addTrack('hero', [4, 0, 0]);
const alignedPair = service.applyCombatPair(alignPlayer, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'overhead_block',
  contactAt: 5,
  distance: 1.5,
  attackDuration: 5,
  defenseDuration: 5,
});
ok(alignedPair.ok, 'W10-S22 对齐事务夹具创建成功', JSON.stringify(alignedPair.errors || alignedPair.code));
alignPlayer.setNodeTime(alignedPair.attack.id, 1);
const driftEdge = alignPlayer._w10Combat.edges[0];
driftEdge.attackContactAt = 1 + 0.64 * 5;
const alignResult = service.alignCombatEdgeContact(alignPlayer, driftEdge.id);
ok(alignResult.ok && approx(alignResult.nextTime, 1.8)
  && approx(driftEdge.attackContactAt, 5)
  && approx(driftEdge.defenseContactAt, 5),
  'W10-S23 对齐事务把攻击开始时间移到防守接触帧之前',
  JSON.stringify(alignResult.code || alignResult));

const bakeResult = service.bakeCombatEdgeOffsets(alignPlayer, driftEdge.id);
ok(bakeResult.ok && driftEdge.bake?.schema === combat.W10_BAKE_SCHEMA
  && driftEdge.bake.curves.attack.length > 0,
  'W10-S24 服务可把接触补偿固化到 edge.bake',
  JSON.stringify(bakeResult.code || bakeResult.errors));
ok(combat.isCombatBakeCurrent(driftEdge.bake, {
  edge: driftEdge,
  attack: alignedPair.attack,
  defense: alignedPair.defense,
  attackTrackId: 'A',
  defenseTrackId: 'B',
}), 'W10-S25 固化曲线指纹与当前节点一致');
ok(!Array.isArray(alignedPair.attack.path),
  'W10-S26 烘焙不把水平补偿写成攻击 walk path');

const clearedBake = service.clearCombatEdgeBake(alignPlayer, driftEdge.id);
ok(clearedBake.ok && clearedBake.changed && !driftEdge.bake,
  'W10-S27 可清除固化曲线并恢复实时求解');
service.undoLastCombatPair(alignPlayer);
const restoredBakeEdge = alignPlayer._w10Combat.edges.find((edge) => edge.id === driftEdge.id);
ok(Boolean(restoredBakeEdge?.bake), 'W10-S28 清除烘焙可由 W10 历史撤销恢复');

// W10-S29（20261222 浏览器实测修复）：未显式传时长时，W10 新建节点必须与动作库
//   落轨/addNode/播放运行时同源——数据动作取 action-registry 的 clip 时长，而不是
//   node-registry 的旧手写档 5s（否则 ~1.4s 帧表被等比拉长慢放，第80轮 A5 同类问题）；
//   throw_light/parry_kick 等 clip 缺失的豁免动作保留 registry/2s 回退。
const clipRegistry = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/actions/action-registry.js')).href));
const durationPlayer = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
durationPlayer.tailDuration = 30;
durationPlayer.addTrack('hero', [-4, 0, 0]);
durationPlayer.addTrack('hero', [4, 0, 0]);
const defaultDurationPair = service.applyCombatPair(durationPlayer, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'parry_kick',
  attackTime: 2,
});
const expectedThrustClip = clipRegistry.getDuration('thrust_step');
ok(defaultDurationPair.ok
  && Number.isFinite(expectedThrustClip)
  && approx(defaultDurationPair.attack?.duration, expectedThrustClip, 1e-6)
  && defaultDurationPair.defense?.duration === 2,
  'W10-S29 默认时长与动作库 clip 同源，豁免防守动作回退 2s',
  JSON.stringify({
    attack: defaultDurationPair.attack?.duration,
    defense: defaultDurationPair.defense?.duration,
    expectedThrustClip,
  }));

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
