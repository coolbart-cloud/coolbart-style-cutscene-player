#!/usr/bin/env node
/**
 * P-w22-w10-action-replace.mjs — WP22-6 W10 感知原位替换、校验零修改与确认状态机接线
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const ui = await imp('js/w10-combat-ui.mjs');
const svc = await imp('js/combat-pair-service.mjs');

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
    timeline: { currentTime: 2.5 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
    _durationCalls: 0,
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `r${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
      track.nodes.push(node);
      return node;
    },
    setNodeDuration(nodeId, duration) {
      for (const track of this.tracks) {
        const node = track.nodes.find((item) => item.id === nodeId);
        if (node) {
          node.duration = Number(duration);
          this._durationCalls += 1;
          return true;
        }
      }
      return false;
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

function createBound(host) {
  const draft = ui.buildPresetCardDraft(host, { actionType: 'thrust_step' }).draft;
  const result = ui.commitCardDrop(host, draft, { trackId: 'A', time: 2 });
  const state = svc.getCombatState(host);
  return { result, edge: state.edges[0] };
}

// 1) 未绑定动作替换：只改动作本体，保留 time/track/target，走公共时长写口，不造边。
const unboundHost = makeHost();
const unbound = unboundHost.addNode('A', {
  type: 'thrust_step', label: '突刺', duration: 5, target: 'B', timeLock: 0.3,
  metadata: { keep: 'yes' }, poseKeyframes: [{ t: 0 }], __previewPose: { x: 1 },
}, 1.5);
const unboundBeforeTime = unbound.time;
const unboundRes = svc.replaceCombatNodeAction(unboundHost, unbound.id, {
  type: 'overhead_swing', label: '过顶劈', duration: 4, intensity: 1, animState: 'attack',
});
ok(unboundRes.ok && unboundRes.changed
  && unbound.type === 'overhead_swing' && unbound.label === '过顶劈'
  && unbound.duration === 4 && unbound.time === unboundBeforeTime
  && unbound.target === 'B' && unbound.metadata?.keep === 'yes' && unbound.timeLock === 0.3
  && !('poseKeyframes' in unbound) && !('__previewPose' in unbound)
  && unboundHost._durationCalls === 1
  && svc.getCombatState(unboundHost).edges.length === 0,
  'W22R-01 未绑定动作原位替换保留时间/轨道/目标/依赖，走公共时长写口并清旧姿态缓存，不凭空造配对');

// WP25：已绑定动作替换改变接触相位/时长时，不再要求对端时间原封不动，
// 而是必须自动保持双方接触帧对齐；被替换节点自身保持原位（时间不变）。
const host = makeHost();
const bound = createBound(host);
const attackId = bound.result.attack.id;
const defenseId = bound.result.defense.id;
const edgeId = bound.edge.id;
const bridgeId = bound.edge.bridgeId;
const attackTime = bound.result.attack.time;
const defenseTime = bound.result.defense.time;
svc.getCombatState(host).edges[0].bake = { curves: { attack: [{ t: 0 }], defense: [{ t: 0 }] }, weights: {} };
host._durationCalls = 0;
const validReplace = svc.replaceCombatNodeAction(host, attackId, {
  type: 'overhead_swing', label: '过顶劈', duration: 4.2,
});
const replacedEdge = svc.getCombatState(host).edges.find((e) => e.id === edgeId);
const replacedAttack = findNode(host, attackId);
ok(validReplace.ok && validReplace.changed && validReplace.invalidatedBake
  && replacedAttack.type === 'overhead_swing' && replacedAttack.duration === 4.2
  && replacedAttack.time === attackTime && replacedAttack.id === attackId
  && Math.abs(Number(replacedEdge.attackContactAt) - Number(replacedEdge.defenseContactAt)) < 0.002
  && findNode(host, defenseId).time !== defenseTime
  && validReplace.contactAlignment?.mode === 'shift-counterparts'
  && replacedEdge.id === edgeId && replacedEdge.bridgeId === bridgeId
  && replacedEdge.attackNodeId === attackId && replacedEdge.defenseNodeId === defenseId
  && replacedEdge.metadata?.attackType === 'overhead_swing'
  && replacedEdge.metadata?.defenseType === 'sword_parry'
  && replacedEdge.attackContactAt !== bound.edge.attackContactAt
  && !replacedEdge.bake
  && host._durationCalls === 1,
  'W22R-02 已绑定攻击端替换保持 node/edge/bridge id 与被替换节点原位，同时带动对端保持接触帧对齐并清旧 bake',
  JSON.stringify({ ok: validReplace.ok, code: validReplace.code, edge: replacedEdge }));

// 3) 自定义距离/曲线在替换后保留（不因重算档案被抹掉）。
replacedEdge.distance = 2.35;
replacedEdge.distancePreset = 'recoil';
replacedEdge.distanceKeys = [{ at: 0.2, value: 1.2 }, { at: 0.5, value: 2.2 }, { at: 0.8, value: 1.2 }];
const customReplace = svc.replaceCombatNodeAction(host, attackId, {
  type: 'flower_thrust', label: '花刺', duration: 3.6,
});
const customEdge = svc.getCombatState(host).edges.find((e) => e.id === edgeId);
ok(customReplace.ok && customEdge.id === edgeId
  && customEdge.distance === 2.35
  && customEdge.distancePreset === 'recoil'
  && customEdge.distanceKeys?.length === 3
  && customEdge.metadata?.attackType === 'flower_thrust'
  && findNode(host, attackId).type === 'flower_thrust',
  'W22R-03 已有自定义接触距离/距离曲线键在合法替换后保留，不被新档案默认值覆盖');

// 4) 防守端替换（同角色）：更新 defenseType，保留 bridge/edge id；对端随接触差重新对齐。
const defenseTimeBefore = findNode(host, defenseId).time;
const defenseReplace = svc.replaceCombatNodeAction(host, defenseId, {
  type: 'overhead_block', label: '上架格挡', duration: 4.5,
});
const defEdge = svc.getCombatState(host).edges.find((e) => e.id === edgeId);
ok(defenseReplace.ok && defEdge.id === edgeId && defEdge.bridgeId === bridgeId
  && defEdge.metadata?.defenseType === 'overhead_block'
  && defEdge.metadata?.attackType === 'flower_thrust'
  && findNode(host, defenseId).type === 'overhead_block'
  && findNode(host, defenseId).time === defenseTimeBefore
  && Math.abs(Number(defEdge.attackContactAt) - Number(defEdge.defenseContactAt)) < 0.002
  && defEdge.defenseContactAt !== customEdge.defenseContactAt,
  'W22R-04 已绑定防守端合法替换同步更新 defenseType/接触时刻，保持配对 id 与原位并带动对端对齐');

// 5) 非法替换：角色不匹配 / 非资格动作 / 未知动作 → 零修改且不写时长。
const snapTracks = JSON.stringify(host.tracks);
const snapCombat = JSON.stringify(svc.getCombatState(host));
const callsBefore = host._durationCalls;
const historyBefore = (host._w10PairHistory || []).length;
const roleMismatch = svc.replaceCombatNodeAction(host, attackId, { type: 'sword_parry', label: '剑格挡', duration: 3 });
const notEligible = svc.replaceCombatNodeAction(host, attackId, { type: 'draw_sword', label: '拔剑', duration: 2 });
const unknown = svc.replaceCombatNodeAction(host, attackId, { type: '__unknown_action__', duration: 2 });
ok(!roleMismatch.ok && roleMismatch.code === 'replace-role-mismatch'
  && !notEligible.ok && notEligible.code === 'replace-role-mismatch'
  && !unknown.ok && unknown.code === 'replace-action-unknown'
  && JSON.stringify(host.tracks) === snapTracks
  && JSON.stringify(svc.getCombatState(host)) === snapCombat
  && host._durationCalls === callsBefore
  && (host._w10PairHistory || []).length === historyBefore,
  'W22R-05 攻防角色不匹配/拔剑/未知动作全部拒绝且零修改、不调用时长写口、不写历史',
  JSON.stringify({ roleMismatch, notEligible, unknown }));

// 6) 一对多：同一防守承接多个攻击时，防守替换必须同步全部 edge。
const multiHost = makeHost(['A', 'B', 'C']);
const base = createBound(multiHost);
const appendDraft = ui.buildCardPairDraft(multiHost, {
  role: 'attack', actionType: 'sweep_cut', defenseNodeId: base.result.defense.id,
});
const appendRes = ui.commitCardDrop(multiHost, appendDraft.draft, { trackId: 'C', time: 5 });
const multiEdgesBefore = svc.getCombatState(multiHost).edges.slice();
const multiReplace = svc.replaceCombatNodeAction(multiHost, base.result.defense.id, {
  type: 'low_stop', label: '低位截停', duration: 4,
});
const multiEdgesAfter = svc.getCombatState(multiHost).edges.slice();
ok(appendRes.ok && multiEdgesBefore.length === 2
  && multiReplace.ok
  && multiEdgesAfter.length === 2
  && multiEdgesAfter.every((e) => e.metadata?.defenseType === 'low_stop')
  && multiEdgesAfter.every((e, idx) => e.id === multiEdgesBefore[idx].id)
  && multiEdgesAfter.every((e) => e.attackNodeId),
  'W22R-06 一对多防守承接替换防守动作时，所有关联 edge 同步重算且 edge id 全部保持',
  JSON.stringify({ append: appendRes.ok, ok: multiReplace.ok, code: multiReplace.code, edges: multiEdgesAfter.map((e) => ({ id: e.id, dt: e.metadata?.defenseType })) }));

// 7) 撤销/重做：替换进入 W10 历史，恢复动作类型/时长/对端元数据。
const undo = svc.undoLastCombatPair(multiHost);
const afterUndoDef = findNode(multiHost, base.result.defense.id);
const afterUndoEdges = svc.getCombatState(multiHost).edges;
const redo = svc.redoLastCombatPair(multiHost);
ok(undo.ok && afterUndoDef.type === 'sword_parry'
  && afterUndoEdges.every((e) => e.metadata?.defenseType === 'sword_parry')
  && redo.ok && findNode(multiHost, base.result.defense.id).type === 'low_stop'
  && svc.getCombatState(multiHost).edges.every((e) => e.metadata?.defenseType === 'low_stop'),
  'W22R-07 替换操作撤销恢复原动作与全部 edge 元数据，重做恢复替换结果');

// 8) UI 接线：确认条状态机（选中→确认→替换；未选中→拾取待拖；取消不写）。
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
ok(uiSource.includes('function showReplaceConfirm(actionType)')
  && uiSource.includes('现有动作：')
  && uiSource.includes('替换为：')
  && uiSource.includes('w10ReplaceConfirmBtn')
  && uiSource.includes('w10ReplaceCancelBtn')
  && uiSource.includes('replaceCombatNodeAction(hostNow, pendingReplace.nodeId')
  && uiSource.includes('getPendingReplace: () => pendingReplace')
  && uiSource.includes('getPickedActionType: () => pickedActionType')
  && uiSource.includes('已拾取「'),
  'W22R-08 UI 具备确认状态机：选中动作时弹“现有动作→替换为”确认，确认调用替换服务，取消不写');
ok(uiSource.includes('const selectedNode = selectedActionNode();')
  && uiSource.includes('if (selectedNode) {')
  && uiSource.includes('showReplaceConfirm(def.type)')
  && uiSource.includes('if (Date.now() < suppressClickUntil) return;')
  && htmlSource.includes('getSelectedNodeId: () => selectedNodeId')
  && htmlSource.includes('getSelectedActionNode:')
  && htmlSource.includes('selectedNodeId = null;'),
  'W22R-09 页面接线：未选中时点击仅拾取待拖；选中态走替换确认；拖拽后抑制误点击；空白取消选中会清确认');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);