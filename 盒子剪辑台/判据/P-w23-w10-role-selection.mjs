#!/usr/bin/env node
/**
 * P-w23-w10-role-selection.mjs — WP23 选中动作的角色域高亮/点击门禁/服务一致性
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

// 1) 角色真源：直接复用 W10 档案层，拔剑/点头等普通卡无攻防角色。
const roleCases = {
  thrust_step: ui.resolveW10ActionRole('thrust_step'),
  overhead_swing: ui.resolveW10ActionRole('overhead_swing'),
  sword_parry: ui.resolveW10ActionRole('sword_parry'),
  overhead_block: ui.resolveW10ActionRole('overhead_block'),
  draw_sword: ui.resolveW10ActionRole('draw_sword'),
  nod: ui.resolveW10ActionRole('nod'),
  unarmedAttack: ui.resolveW10ActionRole('attack'),
  unarmedDefense: ui.resolveW10ActionRole('dodge'),
};
ok(roleCases.thrust_step === 'attack' && roleCases.overhead_swing === 'attack'
  && roleCases.sword_parry === 'defense' && roleCases.overhead_block === 'defense'
  && roleCases.draw_sword === null && roleCases.nod === null
  && roleCases.unarmedAttack === 'attack' && roleCases.unarmedDefense === 'defense',
  'W23-01 角色真源统一：武器/徒手攻防动作判为 attack/defense，拔剑与普通动作无攻防角色',
  JSON.stringify(roleCases));

// 2) 选中攻击动作的点击关系：只有同角色攻击卡可替换，防守卡/普通卡均无对应关系。
const attackNode = { id: 'a1', type: 'thrust_step' };
const attackSame = ui.evaluateW10ReplaceRelation(attackNode, 'overhead_swing');
const attackVsDefense = ui.evaluateW10ReplaceRelation(attackNode, 'sword_parry');
const attackVsPlain = ui.evaluateW10ReplaceRelation(attackNode, 'nod');
const attackVsDraw = ui.evaluateW10ReplaceRelation(attackNode, 'draw_sword');
const attackVsSelf = ui.evaluateW10ReplaceRelation(attackNode, 'thrust_step');
ok(attackSame.ok && attackSame.code === 'replaceable'
  && attackSame.selectedRole === 'attack' && attackSame.actionRole === 'attack'
  && !attackVsDefense.ok && attackVsDefense.code === 'role-mismatch' && attackVsDefense.actionRole === 'defense'
  && !attackVsPlain.ok && attackVsPlain.code === 'role-mismatch' && attackVsPlain.actionRole === null
  && !attackVsDraw.ok && attackVsDraw.code === 'role-mismatch' && attackVsDraw.actionRole === null
  && !attackVsSelf.ok && attackVsSelf.code === 'same-action',
  'W23-02 选中攻击动作：仅同角色攻击卡进入替换；防守卡/普通卡/非同角色武器卡返回无对应关系',
  JSON.stringify({ attackSame, attackVsDefense, attackVsPlain, attackVsDraw, attackVsSelf }));

// 3) 选中防守动作的点击关系对称。
const defenseNode = { id: 'd1', type: 'sword_parry' };
const defenseSame = ui.evaluateW10ReplaceRelation(defenseNode, 'overhead_block');
const defenseVsAttack = ui.evaluateW10ReplaceRelation(defenseNode, 'thrust_step');
const defenseVsPlain = ui.evaluateW10ReplaceRelation(defenseNode, 'nod');
const defenseVsSelf = ui.evaluateW10ReplaceRelation(defenseNode, 'sword_parry');
ok(defenseSame.ok && defenseSame.code === 'replaceable'
  && defenseSame.selectedRole === 'defense' && defenseSame.actionRole === 'defense'
  && !defenseVsAttack.ok && defenseVsAttack.code === 'role-mismatch' && defenseVsAttack.actionRole === 'attack'
  && !defenseVsPlain.ok && defenseVsPlain.code === 'role-mismatch'
  && !defenseVsSelf.ok && defenseVsSelf.code === 'same-action',
  'W23-03 选中防守动作：仅同角色防守卡进入替换；攻击卡/普通卡返回无对应关系',
  JSON.stringify({ defenseSame, defenseVsAttack, defenseVsPlain, defenseVsSelf }));

// 4) 普通动作（无攻防角色）保留通用原位替换路径。
const plainNode = { id: 'p1', type: 'nod' };
const plainToMove = ui.evaluateW10ReplaceRelation(plainNode, 'walk');
const plainToAttack = ui.evaluateW10ReplaceRelation(plainNode, 'thrust_step');
ok(plainToMove.ok && plainToMove.code === 'replaceable' && plainToMove.selectedRole === null
  && plainToAttack.ok && plainToAttack.code === 'replaceable' && plainToAttack.actionRole === 'attack',
  'W23-04 选中普通动作不纳入攻守域门禁，保留通用原位替换路径',
  JSON.stringify({ plainToMove, plainToAttack }));

// 5) 服务层一致性：未绑定但自身有攻防角色的动作也拒绝异角色替换，零修改且不调用时长写口。
const unboundHost = makeHost();
const unboundAttack = unboundHost.addNode('A', {
  type: 'thrust_step', label: '踏步刺', duration: 4, target: 'B', timeLock: 0.3,
}, 1.5);
const snapTracks = JSON.stringify(unboundHost.tracks);
const crossRole = svc.replaceCombatNodeAction(unboundHost, unboundAttack.id, {
  type: 'sword_parry', label: '剑格挡', duration: 2.5,
});
const toPlain = svc.replaceCombatNodeAction(unboundHost, unboundAttack.id, {
  type: 'nod', label: '点头', duration: 2,
});
const crossRoleBlocked = !crossRole.ok && crossRole.code === 'replace-role-mismatch'
  && !toPlain.ok && toPlain.code === 'replace-role-mismatch'
  && JSON.stringify(unboundHost.tracks) === snapTracks
  && unboundHost._durationCalls === 0
  && (unboundHost._w10PairHistory || []).length === 0;
const sameRole = svc.replaceCombatNodeAction(unboundHost, unboundAttack.id, {
  type: 'overhead_swing', label: '抡劈', duration: 4,
});
ok(crossRoleBlocked && sameRole.ok && sameRole.changed
  && findNode(unboundHost, unboundAttack.id).type === 'overhead_swing'
  && unboundHost._durationCalls === 1,
  'W23-05 未绑定攻击动作：跨角色/普通卡替换被服务层拒绝且零修改，同角色替换仍正常',
  JSON.stringify({ crossRole, toPlain, sameRole }));

// 6) 未绑定普通动作仍可通用替换（普通→武器卡由 UI 走通用确认，服务允许）。
const plainHost = makeHost();
const walkNode = plainHost.addNode('A', { type: 'walk', label: '行走', duration: 2 }, 1);
const plainReplace = svc.replaceCombatNodeAction(plainHost, walkNode.id, {
  type: 'thrust_step', label: '踏步刺', duration: 3,
});
ok(plainReplace.ok && plainReplace.changed && findNode(plainHost, walkNode.id).type === 'thrust_step',
  'W23-06 未绑定普通动作→武器卡仍按通用原位替换成功，不被攻守角色门禁误伤',
  JSON.stringify(plainReplace));

// 7) 选中详情提示随角色切换：攻击/防守明确“只换同角色，其他无对应关系”，普通动作保留旧提示。
const hintHost = makeHost();
const drop = ui.commitCardDrop(hintHost, ui.buildPresetCardDraft(hintHost, { actionType: 'thrust_step' }).draft, { trackId: 'A', time: 2 });
const plainHintNode = hintHost.addNode('C', { type: 'nod', label: '点头', duration: 2 }, 6);
const attackHtml = ui.renderSelectionDetailHtml(hintHost, {}, { selectedNodeId: drop.attack.id });
const defenseHtml = ui.renderSelectionDetailHtml(hintHost, {}, { selectedNodeId: drop.defense.id });
const plainHtml = ui.renderSelectionDetailHtml(hintHost, {}, { selectedNodeId: plainHintNode.id });
ok(attackHtml.includes('点击右侧攻击动作卡') && attackHtml.includes('无对应关系')
  && !attackHtml.includes('点击右侧其他动作卡会先确认')
  && defenseHtml.includes('点击右侧防守动作卡') && defenseHtml.includes('无对应关系')
  && !defenseHtml.includes('点击右侧其他动作卡会先确认')
  && plainHtml.includes('点击右侧其他动作卡会先确认') && !plainHtml.includes('无对应关系'),
  'W23-07 选中详情提示按角色区分：攻击/防守提示只替换同角色并提示无对应关系，普通动作保留通用替换说明');

// 8) UI 接线：选中高亮/定位、无对应关系通知条、点击门禁在写 pendingReplace 之前。
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const relationIndex = uiSource.indexOf('const relation = evaluateW10ReplaceRelation(selectedNode, actionType)');
const pendingIndex = uiSource.indexOf('pendingReplace = { nodeId: String(selectedNode.id), actionType }');
ok(uiSource.includes('export function resolveW10ActionRole')
  && uiSource.includes('export function evaluateW10ReplaceRelation')
  && uiSource.includes('.lib-item.w10-selected{')
  && uiSource.includes('#w10RoleNoticeBar{')
  && uiSource.includes('function syncLibrarySelection(options = {})')
  && uiSource.includes('matched.scrollIntoView(')
  && uiSource.includes("matched.dataset.w10SelectedCard = 'true'")
  && uiSource.includes('getRoleNotice: () => roleNotice')
  && uiSource.includes('revealSelectedCard: () => syncLibrarySelection({ forceScroll: true })'),
  'W23-08 UI 具备选中卡片高亮/自动定位与无对应关系通知条的状态与样式');
ok(relationIndex >= 0 && pendingIndex > relationIndex
  && uiSource.includes("relation.code === 'role-mismatch'")
  && uiSource.includes('showRoleNotice(selectedNode, noticeText)')
  && uiSource.includes('无对应关系：当前选中的是')
  && uiSource.indexOf('showRoleNotice(selectedNode, noticeText)') < pendingIndex
  && uiSource.includes("if (pendingReplace || roleNotice) hideReplaceConfirm();")
  && uiSource.includes("syncLibrarySelection();")
  && uiSource.includes("if (roleNotice && String(roleNotice.nodeId) !== String(selectedNode.id)) hideRoleNotice();"),
  'W23-09 点击门禁先判角色再写 pendingReplace：异角色/普通卡只发通知不进入替换确认状态机',
  JSON.stringify({ relationIndex, pendingIndex }));
ok(htmlSource.includes('revealSelectedCard')
  && htmlSource.includes('function syncLibrarySelection(options = {})') === false
  && htmlSource.includes("if (t === 'lib') { if (window._w10CombatPanel?.revealSelectedCard) window._w10CombatPanel.revealSelectedCard(); }"),
  'W23-10 页面切换回动作库 tab 时触发选中卡片定位，补齐隐藏侧栏后再显示的定位场景');

// 9) 兼容性：既有状态机符号与“选中→showReplaceConfirm(def.type)”入口保留。
ok(uiSource.includes('function showReplaceConfirm(actionType)')
  && uiSource.includes('const selectedNode = selectedActionNode();')
  && uiSource.includes('if (selectedNode) {')
  && uiSource.includes('showReplaceConfirm(def.type)')
  && uiSource.includes('function handleCardClick(card, def)')
  && uiSource.includes("if (Date.now() < suppressClickUntil) return;"),
  'W23-11 保留既有确认状态机与拣选入口符号，WP22 兼容断言不被破坏');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);