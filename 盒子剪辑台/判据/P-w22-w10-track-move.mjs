#!/usr/bin/env node
/**
 * P-w22-w10-track-move.mjs — WP22-4 绑定动作跨人物轨拖动换轴（三条轴任选两条且禁止同轴）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const ui = await imp('js/w10-combat-ui.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const inter = await imp('js/combat-interaction.mjs');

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

function createHost() {
  let seq = 0;
  return {
    tracks: [
      { id: 'A', label: '甲', nodes: [] },
      { id: 'B', label: '乙', nodes: [] },
      { id: 'C', label: '丙', nodes: [] },
    ],
    cameraTrack: { nodes: [] },
    timeline: { currentTime: 3 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `m${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
      track.nodes.push(node);
      return node;
    },
    invalidatePlaybackCache() { this._cacheInvalidated = (this._cacheInvalidated || 0) + 1; },
  };
}

function makeBoundPair(host, trackId = 'A') {
  const draft = ui.buildPresetCardDraft(host, { actionType: 'thrust_step' }).draft;
  const result = ui.commitCardDrop(host, draft, { trackId, time: 2 });
  return result;
}

const host = createHost();
const bound = makeBoundPair(host);
const edgeId = svc.getCombatState(host).edges[0].id;
const originalAttackTime = bound.attack.time;
const originalDefenseTime = bound.defense.time;
const originalDuration = bound.attack.duration;

const moveAtkC = svc.moveCombatEndpointTrack(host, bound.attack.id, 'C');
ok(moveAtkC.ok && moveAtkC.moved
  && ui.findNodeTrack(host, bound.attack.id) === 'C'
  && bound.attack.time === originalAttackTime
  && bound.attack.duration === originalDuration
  && bound.attack.characterId === 'C'
  && svc.getCombatState(host).edges[0].id === edgeId
  && svc.getCombatState(host).edges[0].attackNodeId === bound.attack.id
  && svc.getCombatState(host).edges[0].defenseNodeId === bound.defense.id,
  'W22M-01 攻击端点跨轨从 A 移到 C：保持时间/时长/edge id/对端不变');

const moveDefA = svc.moveCombatEndpointTrack(host, bound.defense.id, 'A');
ok(moveDefA.ok && moveDefA.moved
  && ui.findNodeTrack(host, bound.defense.id) === 'A'
  && bound.defense.time === originalDefenseTime
  && svc.getCombatState(host).edges[0].id === edgeId,
  'W22M-02 防守端点可移到空出的原攻击轴 A，配对关系仍成立（三条轴任选两条）');

const blocked = svc.moveCombatEndpointTrack(host, bound.attack.id, 'A');
ok(!blocked.ok && blocked.code === 'target-track-is-combat-counterpart'
  && ui.findNodeTrack(host, bound.attack.id) === 'C'
  && ui.findNodeTrack(host, bound.defense.id) === 'A'
  && svc.getCombatState(host).edges[0].id === edgeId,
  'W22M-03 禁止把攻击端拖到对端所在的 A 轴：拒绝同轴且无副作用');

const moveDefB = svc.moveCombatEndpointTrack(host, bound.defense.id, 'B');
ok(moveDefB.ok && moveDefB.moved
  && ui.findNodeTrack(host, bound.defense.id) === 'B'
  && ui.findNodeTrack(host, bound.attack.id) === 'C'
  && svc.getCombatState(host).edges[0].id === edgeId,
  'W22M-04 防守端再换到第三轴 B 成功，最终组合为 C×B，配对 id 仍稳定');

// undo / redo 换轴
const undo = svc.undoLastCombatPair(host);
ok(undo.ok && ui.findNodeTrack(host, bound.defense.id) === 'A'
  && ui.findNodeTrack(host, bound.attack.id) === 'C'
  && svc.getCombatState(host).edges[0].id === edgeId,
  'W22M-06 换轴进入 W10 历史，撤销可恢复到前一轴且 edge id 不变');
const redo = svc.redoLastCombatPair(host);
ok(redo.ok && ui.findNodeTrack(host, bound.defense.id) === 'B',
  'W22M-06b 重做恢复换轴后的轴归属');

const beforeBad = JSON.stringify(host.tracks);
const sameSource = svc.moveCombatEndpointTrack(host, bound.attack.id, 'C');
ok(sameSource.ok && !sameSource.moved
  && JSON.stringify(host.tracks) === beforeBad
  && svc.getCombatState(host).edges.length === 1,
  'W22M-05 拖回原轴为空操作（不产生重复节点或改动时间/轴数据）');

// 相机主体同步：若动作有 follow 相机则换轴应更新主体。
const camHost = createHost();
const camPair = makeBoundPair(camHost);
camHost.cameraTrack.nodes.push({ id: 'cam1', type: 'follow', time: 2, duration: 2, copyOf: camPair.attack.id, subject: 'A', lane: 0 });
const camMove = svc.moveCombatEndpointTrack(camHost, camPair.attack.id, 'C');
ok(camMove.ok && camMove.updatedCameraNodeIds.includes('cam1')
  && camHost.cameraTrack.nodes[0].subject === 'C',
  'W22M-07 跨轨换轴同步跟随该动作的相机主体（复用既有 syncCameraSubjectAfterTrackMove）');

const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(htmlSource.includes('onCrossTrackDrop')
  && htmlSource.includes('resolveCrossTrack')
  && htmlSource.includes('moveNodeToTrack?.(n.id, targetTrackId)')
  && htmlSource.includes('w10-track-drop-hover'),
  'W22M-08 时间线动作块 mousedown 拖拽支持识别其他 .tl-track 并在松手时调用 swap 服务');
ok(uiSource.includes('function moveNodeToTrack(nodeId, targetTrackId)')
  && uiSource.includes('moveCombatEndpointTrack(host, nodeId, targetTrackId)')
  && uiSource.includes('describeW10Failure(result, \'换轴失败\')'),
  'W22M-09 W10 面板暴露 moveNodeToTrack 桥接，失败原因走同一中文错误翻译');

const second = createHost();
const p1 = makeBoundPair(second, 'A');
const p2 = ui.commitCardDrop(second, ui.buildPresetCardDraft(second, { actionType: 'overhead_swing' }).draft, { trackId: 'C', time: 8 });
const blockedSamePair = svc.moveCombatEndpointTrack(second, p1.attack.id, 'B');
const moveAllowed = svc.moveCombatEndpointTrack(second, p1.attack.id, 'C');
ok(p1.ok && p2.ok
  && !blockedSamePair.ok && blockedSamePair.code === 'target-track-is-combat-counterpart'
  && moveAllowed.ok && moveAllowed.moved
  && svc.getCombatState(second).edges.length === 2
  && svc.getCombatState(second).edges.every((e) => {
    const at = ui.findNodeTrack(second, e.attackNodeId);
    const dt = ui.findNodeTrack(second, e.defenseNodeId);
    return at !== dt;
  }),
  'W22M-10 多条配对共享三条轴时，换轴只拒绝同一配对的对端同轨，不误拦与其他配对共享人物轴');

// 纯交互模块既有移动行为仍正常
const interHost = createHost();
const interPair = makeBoundPair(interHost);
const moveResult = inter.moveNodeBetweenTracks(interHost, interPair.defense.id, 'C');
ok(moveResult.ok && moveResult.moved && moveResult.toTrackId === 'C'
  && ui.findNodeTrack(interHost, interPair.defense.id) === 'C',
  'W22M-11 复用既有 combat-interaction.moveNodeBetweenTracks，不另造节点迁移实现');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);