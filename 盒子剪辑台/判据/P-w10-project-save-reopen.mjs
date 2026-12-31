#!/usr/bin/env node
/**
 * P-w10-project-save-reopen.mjs — W10-02 格斗配对工程往返
 *
 * 真实 CutPlayer 创建攻击/防守 pair，攻击端换到 C 轴后导出 .voxel.json；
 * 用 headless CutPlayer 走宏重建 + sidecar 合并，验证 edge/bridge、距离和换轴后的
 * 人物轨道归属能够恢复，并在二次导出时不丢 W10 命名空间。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const pairService = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const combat = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href));
const headlessMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));

CutPlayer.prototype._init = function initW10ProjectPersistence() {};
const { createHeadlessCutPlayer } = headlessMod;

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

function findTrackOfNode(player, nodeId) {
  for (const track of player.tracks || []) {
    if ((track.nodes || []).some((n) => String(n.id) === String(nodeId))) return track.id;
  }
  return null;
}

function findNodeByTypeTime(player, type, time) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((n) => n.type === type && Math.abs(n.time - time) < 1e-3);
    if (node) return { trackId: track.id, node };
  }
  return null;
}

const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
player.tailDuration = 30;
player.addTrack('hero', [-4, 0, 0]);
player.addTrack('hero', [4, 0, 0]);
player.addTrack('hero', [0, 0, 4]);

const pair = pairService.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'overhead_block',
  contactAt: 5,
  distance: 1.45,
  // 显式固定 5s 窗口，使下方 1.8/1.75s 重建锚点与烘焙曲线不随动作 clip 资源时长漂移。
  attackDuration: 5,
  defenseDuration: 5,
});
ok(pair.ok, 'W10P-01 保存前成功创建格斗 pair', JSON.stringify(pair.errors || pair.code));

const moved = pairService.moveCombatEndpointTrack(player, pair.attack.id, 'C');
ok(moved.ok && findTrackOfNode(player, pair.attack.id) === 'C', 'W10P-02 攻击端已换到 C 轴');

const baked = pairService.bakeCombatEdgeOffsets(player, pair.edges[0].id);
ok(baked.ok && baked.bake.curves.attack.length > 0,
  'W10P-13 保存前可生成 edge 级位移烘焙曲线',
  JSON.stringify(baked.code || baked.errors));

const doc = player.exportProjectDocument({ name: 'w10-save-reopen' });
ok(doc.schema === 'voxel.project/v1', 'W10P-03 导出标准 voxel.project 文档');
ok(doc.sidecar?.w10Combat?.edges?.length === 1
  && doc.sidecar.w10Combat.bridges.length === 1
  && doc.sidecar.w10Combat.edges[0].distance === 1.45,
  'W10P-04 sidecar.w10Combat 保存 bridge/edge 与距离覆盖',
  JSON.stringify(doc.sidecar?.w10Combat));
ok(doc.sidecar.w10Combat.nodeFingerprints[pair.attack.id]?.trackId === 'C',
  'W10P-05 攻击节点指纹记录换轴后的 C 轨道');
ok(doc.sidecar.w10Combat.edges[0].bake?.schema === combat.W10_BAKE_SCHEMA
  && doc.sidecar.w10Combat.edges[0].bake.curves.attack.length > 0,
  'W10P-14 W10 sidecar 保存烘焙曲线');

const text = JSON.stringify(doc);
const reopened = createHeadlessCutPlayer(text);
ok(reopened.imported?.ok === true, 'W10P-06 工程可被 headless CutPlayer 重新导入',
  JSON.stringify(reopened.imported?.error || reopened.imported?.warnings));

const merge = reopened.imported.sidecarMerge;
ok(merge?.w10EdgesMatched === 1 && merge?.w10BridgesMatched === 1
  && !merge.missingW10NodeIds?.length && !merge.ambiguousW10NodeIds?.length,
  'W10P-07 W10 端点全部通过 id/指纹重映射',
  JSON.stringify(merge));

const restored = reopened.player._w10Combat;
ok(restored?.schema === 'voxel.w10-combat-interaction/v1'
  && restored.edges.length === 1
  && restored.bridges.length === 1,
  'W10P-08 重开后 host._w10Combat 恢复');

const edge = restored.edges[0];
const attackTrack = findTrackOfNode(reopened.player, edge.attackNodeId);
const defenseTrack = findTrackOfNode(reopened.player, edge.defenseNodeId);
ok(attackTrack === 'C' && defenseTrack === 'B',
  'W10P-09 换轴关系随宏重建恢复为攻击 C、防守 B',
  JSON.stringify({ attackTrack, defenseTrack }));
ok(edge.distance === 1.45
  && Boolean(findTrackOfNode(reopened.player, edge.attackNodeId))
  && Boolean(findTrackOfNode(reopened.player, edge.defenseNodeId)),
  'W10P-10 edge 距离保留且两端 id 均指向重建后的真实节点');

const reopenedAttack = reopened.player.tracks
  .flatMap((track) => track.nodes || [])
  .find((node) => node.id === edge.attackNodeId);
const reopenedDefense = reopened.player.tracks
  .flatMap((track) => track.nodes || [])
  .find((node) => node.id === edge.defenseNodeId);
ok(edge.bake?.curves?.attack?.length > 0
  && combat.isCombatBakeCurrent(edge.bake, {
    edge,
    attack: reopenedAttack,
    defense: reopenedDefense,
    attackTrackId: attackTrack,
    defenseTrackId: defenseTrack,
    weights: edge.bake.weights,
    warpIn: edge.bake.warp?.in,
    warpOut: edge.bake.warp?.out,
  }),
  'W10P-15 工程重开并完成 id 重映射后，烘焙曲线仍可按语义指纹使用');

const attackLookup = findNodeByTypeTime(reopened.player, 'thrust_step', 1.8);
const defenseLookup = findNodeByTypeTime(reopened.player, 'overhead_block', 1.75);
ok(attackLookup?.trackId === 'C' && defenseLookup?.trackId === 'B',
  'W10P-11 宏文本中的动作时间、类型和轨道归属完成重建');

const secondDoc = reopened.player.exportProjectDocument({ name: 'w10-reexport' });
ok(secondDoc.sidecar?.w10Combat?.edges?.length === 1
  && secondDoc.sidecar.w10Combat.bridges?.[0]?.attackNodeIds?.length === 1,
  'W10P-12 二次导出不丢 W10 bridge/edge',
  JSON.stringify(secondDoc.sidecar?.w10Combat));

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
