#!/usr/bin/env node
/**
 * P-w22-w10-drag-pair.mjs — WP22-2/3 预设卡直接拖出双块、任意两条人物轴与侧栏选中态收纳
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const ui = await imp('js/w10-combat-ui.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const presets = await imp('js/w10-pair-presets.mjs');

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
      { id: 'A', label: '人物甲', nodes: [] },
      { id: 'B', label: '人物乙', nodes: [] },
      { id: 'C', label: '人物丙', nodes: [] },
    ],
    cameraTrack: { nodes: [] },
    timeline: { currentTime: 0 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `d${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
      track.nodes.push(node);
      track.nodes.sort((a, b) => a.time - b.time);
      return node;
    },
    invalidatePlaybackCache() {},
  };
}

function dropPreset(host, actionType, trackId, time = 2) {
  const draftRes = ui.buildPresetCardDraft(host, { actionType });
  if (!draftRes.ok) return draftRes;
  return ui.commitCardDrop(host, draftRes.draft, { trackId, time });
}

const perTrack = ['A', 'B', 'C'].map((trackId) => {
  const host = createHost();
  const result = dropPreset(host, 'thrust_step', trackId, 2);
  const state = svc.getCombatState(host);
  const attackTrack = ui.findNodeTrack(host, result.attack?.id);
  const defenseTrack = ui.findNodeTrack(host, result.defense?.id);
  return { trackId, host, result, state, attackTrack, defenseTrack };
});
ok(perTrack.every((row) => row.result.ok
  && row.host.tracks.reduce((n, track) => n + track.nodes.length, 0) === 2
  && row.attackTrack !== row.defenseTrack
  && row.attackTrack === row.trackId
  && row.state.edges.length === 1
  && row.result.defense.type === 'sword_parry'),
  'W22D-01 拖攻击预设卡到三条人物轴任意一条，都生成攻击+默认防守两块并分属不同轴',
  JSON.stringify(perTrack.map((row) => ({ drop: row.trackId, ok: row.result.ok, atk: row.attackTrack, def: row.defenseTrack }))));

const defenseDrop = (() => {
  const host = createHost();
  const result = dropPreset(host, 'overhead_block', 'B', 1.5);
  const state = svc.getCombatState(host);
  return { host, result, state };
})();
ok(defenseDrop.result.ok
  && defenseDrop.host.tracks.reduce((n, t) => n + t.nodes.length, 0) === 2
  && defenseDrop.result.defense.type === 'overhead_block'
  && defenseDrop.result.attack.type === 'overhead_swing'
  && ui.findNodeTrack(defenseDrop.host, defenseDrop.result.defense.id) === 'B'
  && ui.findNodeTrack(defenseDrop.host, defenseDrop.result.attack.id) !== 'B'
  && defenseDrop.state.edges.length === 1
  && defenseDrop.state.edges[0].distancePreset === 'single',
  'W22D-02 拖防守预设卡同样直接生成默认攻击块到另一条轴，接触对齐且距离预设为 single');

const singleTrackHost = createHost();
singleTrackHost.tracks = singleTrackHost.tracks.slice(0, 1);
const singleTrackResult = dropPreset(singleTrackHost, 'thrust_step', 'A', 2);
ok(!singleTrackResult.ok && singleTrackResult.code === 'w10-counterpart-track-required'
  && singleTrackHost.tracks[0].nodes.length === 0,
  'W22D-03 仅有一条人物轴时预设卡拒绝落块并给出可读失败，不留半成品');

// 同一轴已有其他动作也允许继续新增双块，不强迫绑定到旧动作。
const reuseHost = createHost();
const first = dropPreset(reuseHost, 'thrust_step', 'A', 1);
const second = dropPreset(reuseHost, 'overhead_swing', 'C', 4);
ok(first.ok && second.ok
  && reuseHost.tracks.reduce((n, t) => n + t.nodes.length, 0) === 4
  && svc.getCombatState(reuseHost).edges.length === 2
  && svc.getCombatState(reuseHost).edges.every((e) => e.attackNodeId && e.defenseNodeId),
  'W22D-04 多条预设可落在不同轴组合上（含人物丙），各自成边不互相覆盖');

const selectionHost = createHost();
const selDrop = dropPreset(selectionHost, 'thrust_step', 'A', 2);
const plainNode = selectionHost.addNode('C', { type: 'rising_swing', label: '上撩', duration: 4, category: 'weapon_attack' }, 6);
const emptySelection = ui.renderSelectionDetailHtml(selectionHost, {}, { selectedNodeId: '' });
const unboundHtml = ui.renderSelectionDetailHtml(selectionHost, {}, { selectedNodeId: plainNode.id });
ok(emptySelection === '',
  'W22D-05 未选中动作时侧栏不渲染配对设置（冗余面板下线）');
ok(unboundHtml.includes('w10-selected-node="' + plainNode.id + '"')
  && !unboundHtml.includes('w10-edge-list')
  && !unboundHtml.includes('data-w10-role='),
  'W22D-06 选中普通动作只显示动作名/类型/人物轴/时间/时长，不塞配对编辑项');

// 选中已绑定动作：只显示与当前动作相关的配对详情。
const boundHtmlA = ui.renderSelectionDetailHtml(selectionHost, {}, { selectedNodeId: selDrop.attack.id });
const boundHtmlB = ui.renderSelectionDetailHtml(selectionHost, {}, { selectedNodeId: selDrop.defense.id });
const edgeId = svc.getCombatState(selectionHost).edges[0].id;
ok(boundHtmlA.includes(edgeId) && boundHtmlB.includes(edgeId)
  && boundHtmlA.includes('w10UndoBtn')
  && boundHtmlA.includes('data-w10-edge-action="align-defense"')
  && boundHtmlA.includes('data-w10-edge-preset'),
  'W22D-07 选中已绑定动作展示配对双方、换轴/距离预设/对齐/烘焙/撤销与批量修复入口');
ok(boundHtmlA.includes('类型 thrust_step') && boundHtmlA.includes('时长'),
  'W22D-08 选中态详情同时给出当前动作类型与时长信息');

const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(!uiSource.includes('openCardMenu(')
  && !htmlSource.includes('renderCardMenuHtml(')
  && htmlSource.includes('getSelectedNodeId: () => selectedNodeId')
  && htmlSource.includes('getSelectedActionNode'),
  'W22D-09 旧二级配对菜单已退出页面接线，侧栏挂载点能读取当前选中动作');
ok(uiSource.includes('buildPresetCardDraft(getHost()')
  && uiSource.includes('data-w10-card-preset')
  && uiSource.includes('card.addEventListener(\'dragstart\'')
  && uiSource.includes('data-w10-card-preset-badge'),
  'W22D-10 动作库预设卡在捕获阶段写入 W10 双块草稿，不再靠点开二级菜单拖动');
ok(uiSource.includes('handleCardClick')
  && uiSource.includes('w10ReplaceConfirmText')
  && uiSource.includes('w10ReplaceConfirmBtn')
  && uiSource.includes('w10ReplaceCancelBtn')
  && uiSource.includes('replaceCombatNodeAction'),
  'W22D-11 选中动作时点击其他卡片进入“现有动作→替换为”确认，确认后调用 W10 感知替换服务');

const presetCoverage = presets.collectWeaponPresetEligibleActions();
const chipCoverage = [...presetCoverage.attacks, ...presetCoverage.defenses].every((type) => {
  const meta = ui.renderPresetCardControlsHtml(presets.resolveCardPreset(type));
  return meta.includes('data-w10-card-preset-badge="1"');
});
ok(chipCoverage,
  'W22D-12 所有资格武器攻/防卡都带“双块”标识，无遗漏普通卡误标');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);