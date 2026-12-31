#!/usr/bin/env node
/**
 * P-w10-ui-panel.mjs — W10 最小页面面板数据接线
 *
 * 不启动浏览器；验证动作目录过滤、配对行模型、端点换轴命令、HTML 挂载点和模块版本接线。
 * 真实点击/拖放/浏览器保存重开留待浏览器 E2E。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const ui = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-combat-ui.mjs')).href));

const {
  collectCombatCatalog,
  collectTrackOptions,
  collectBridgeRows,
  moveEdgeEndpoint,
  renderPanelHtml,
  renderCardMenuHtml,
  renderPresetCardControlsHtml,
  renderSelectionDetailHtml,
  buildCardPairDraft,
  buildPresetCardDraft,
  commitCardDrop,
  describeW10Failure,
  W10_CARD_DND_MIME,
} = ui;

// 【W10 时长同源修复 20261222】卡片落轴走服务默认时长：数据动作取 action-registry
// clip 时长，接触相位取 node-registry 归一化字段。期望值由真源现算，不写死旧的 5s 档。
const { getDuration } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/actions/action-registry.js')).href));
const { getActionMeta } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href));
const THRUST_DUR = getDuration('thrust_step');
const OVERHEAD_DUR = getDuration('overhead_block');
const SWORD_DUR = getDuration('sword_parry');
const THRUST_PHASE = getActionMeta('thrust_step').hitAt;
const OVERHEAD_PHASE = getActionMeta('overhead_block').blockAt;
const SWORD_PHASE = getActionMeta('sword_parry').blockAt;
const OVERHEAD_CN = getActionMeta('overhead_block').cn?.[0] || '头顶格挡';
const SWING_CN = getActionMeta('overhead_swing').cn?.[0] || '抡劈';
const { resolveCardPreset } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-pair-presets.mjs')).href));

const approx = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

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

const library = {
  weapon_attack: [
    { type: 'thrust_step', label: '突刺', duration: 5 },
    { type: 'draw_sword', label: '拔剑', duration: 2 },
  ],
  weapon_defense: [
    { type: 'overhead_block', label: '上架格挡', duration: 5 },
  ],
};
const catalog = collectCombatCatalog(library);
ok(catalog.attacks.length === 1 && catalog.attacks[0].type === 'thrust_step',
  'W10UI-01 面板只列出武器接触攻击动作，排除拔剑');
ok(catalog.defenses.length === 1 && catalog.defenses[0].type === 'overhead_block',
  'W10UI-02 面板列出武器防守动作');

const host = {
  tracks: [
    { id: 'A', nodes: [{ id: 'a1', type: 'thrust_step', time: 1.8, duration: 5 }] },
    { id: 'B', nodes: [{ id: 'd1', type: 'overhead_block', time: 1.75, duration: 5 }] },
    { id: 'C', nodes: [] },
  ],
  _w10Combat: {
    schema: 'voxel.w10-combat-interaction/v1',
    bridges: [{ id: 'w10-bridge:d1', defenseNodeId: 'd1', attackNodeIds: ['a1'] }],
    edges: [{
      id: 'w10-edge:a1:d1',
      bridgeId: 'w10-bridge:d1',
      attackNodeId: 'a1',
      defenseNodeId: 'd1',
      distance: 1.45,
      attackContactAt: 4.2,
      defenseContactAt: 4.2,
    }],
  },
};

ok(collectTrackOptions(host).map((t) => t.id).join(',') === 'A,B,C',
  'W10UI-03 人物轴下拉来自真实 tracks');

const rows = collectBridgeRows(host);
ok(rows.length === 1
  && rows[0].attack.trackId === 'A'
  && rows[0].defense.trackId === 'B'
  && rows[0].distance === 1.45,
  'W10UI-04 配对行解析双方动作、当前轨道和距离');

const html = renderPanelHtml(host, catalog, { contactAt: 5, distance: 1.45 });
ok(!html.includes('w10CreateBtn')
  && !html.includes('id="w10AttackType"')
  && html.includes('w10-edge:a1:d1')
  && html.includes(OVERHEAD_CN)
  && html.includes('value="C"')
  && html.includes('data-w10-edge-action="align"')
  && html.includes('data-w10-edge-action="bake"'),
  'W10UI-05 面板 HTML 已下线旧手工创建表单，保留配对行、动作名、第三人轴选项和对齐/固化操作');
const selectedBoundHtml = renderSelectionDetailHtml(host, catalog, { selectedNodeId: 'a1' });
ok(selectedBoundHtml.includes('w10-selected-node="a1"')
  && selectedBoundHtml.includes(OVERHEAD_CN)
  && selectedBoundHtml.includes('w10-edge:a1:d1')
  && selectedBoundHtml.includes('w10UndoBtn'),
  'W10UI-05b 选中已绑定动作时侧栏详情收纳动作信息与配对操作');

const moved = moveEdgeEndpoint(host, 'w10-edge:a1:d1', 'attack', 'C');
ok(moved.ok && moved.moved
  && host.tracks[0].nodes.length === 0
  && host.tracks[2].nodes[0].id === 'a1'
  && host._w10Combat.edges[0].id === 'w10-edge:a1:d1',
  'W10UI-06 下拉换轴调用服务迁移节点且 edge id 不变');

const cardModuleSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
ok(page.includes('id="w10CombatMount"'), 'W10UI-07 cut-player.html 存在 W10 面板挂载点');
ok(/\.\/js\/w10-combat-ui\.mjs\?v=[A-Za-z0-9._-]+/.test(page), 'W10UI-08 cut-player.html 引入带版本的 W10 卡片 UI 模块');
ok(page.includes('mountW10CombatPanel({')
  && page.includes("getLibrary: () => (typeof ACTION_LIBRARY !== 'undefined' ? ACTION_LIBRARY : {})"),
  'W10UI-09 页面使用真实 ACTION_LIBRARY 挂载 W10 面板');
ok(page.includes("if (window._w10CombatPanel) window._w10CombatPanel.refresh();"),
  'W10UI-10 refreshAll/工程导入后刷新 W10 面板');

function createDropHost() {
  let seq = 0;
  return {
    tracks: [
      { id: 'A', label: '攻击轴', nodes: [] },
      { id: 'B', label: '防守轴', nodes: [] },
      { id: 'C', label: '第三轴', nodes: [] },
    ],
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `drop-node-${++seq}`, time, ...data };
      track.nodes.push(node);
      track.nodes.sort((a, b) => a.time - b.time);
      return node;
    },
  };
}

const thrustPreset = resolveCardPreset('thrust_step');
ok(thrustPreset.ok && thrustPreset.defaultPartner === 'sword_parry'
  && thrustPreset.partners.length > 1
  && renderPresetCardControlsHtml(thrustPreset).includes('data-w10-card-preset="1"')
  && renderPresetCardControlsHtml(thrustPreset).includes('data-w10-card-preset-badge="1"'),
  'W10UI-11 武器攻击卡由后台唯一预设表解析默认防守与其他预设（预设卡直拖双块入口）');

const attackDraftResult = buildPresetCardDraft(createDropHost(), {
  role: 'attack',
  actionType: 'thrust_step',
  partnerType: 'sword_parry',
  distance: 1.5,
});
ok(attackDraftResult.ok && attackDraftResult.draft.schema === W10_CARD_DND_MIME
  && attackDraftResult.draft.role === 'attack'
  && attackDraftResult.draft.defenseType === 'sword_parry',
  'W10UI-11b 预设卡直接生成双块草稿且不提前绑定另一端轴');

const dropHost = createDropHost();
const droppedPair = commitCardDrop(dropHost, attackDraftResult.draft, { trackId: 'A', time: 1 });
// attackTime=1 先定接触帧，再按 sword_parry 的 blockAt×clip 时长反推防守起点。
const expectedDefenseStart = 1 + THRUST_PHASE * THRUST_DUR - SWORD_PHASE * SWORD_DUR;
ok(droppedPair.ok
  && dropHost.tracks[0].nodes[0].type === 'thrust_step'
  && dropHost.tracks[1].nodes[0].type === 'sword_parry'
  && approx(dropHost.tracks[1].nodes[0].time, expectedDefenseStart, 1e-3)
  && dropHost._w10Combat.edges.length === 1,
  'W10UI-12 攻击预设卡落到攻击轴后自动生成默认防守块到另一条人物轴并按同一接触帧对齐',
  JSON.stringify(droppedPair.errors || droppedPair));

const defensePreset = resolveCardPreset('overhead_block');
const defenseControlsHtml = renderPresetCardControlsHtml(defensePreset);
const defenseMenuHtml = renderCardMenuHtml(dropHost, catalog, 'overhead_block', 'defense');
ok(defensePreset.ok && defensePreset.defaultPartner === 'overhead_swing'
  && defenseControlsHtml.includes('data-w10-card-preset="1"')
  && defenseMenuHtml.includes('旧二级菜单已下线')
  && defenseMenuHtml.includes(SWING_CN),
  'W10UI-13 防守预设卡直接拖出默认攻击+防守双块，旧二级菜单仅保留退役提示');

const existingDefenseHost = createDropHost();
existingDefenseHost.tracks[1].nodes.push({
  id: 'fixed-defense',
  type: 'overhead_block',
  time: 0.95,
  duration: 5,
});
const appendDraft = buildCardPairDraft(existingDefenseHost, {
  role: 'attack',
  actionType: 'sweep_cut',
  defenseNodeId: 'fixed-defense',
  distance: 1.4,
});
ok(appendDraft.ok && appendDraft.draft.defenseNodeId === 'fixed-defense'
  && !appendDraft.draft.defenseType,
  'W10UI-14 攻击卡可选择已有防守承接，形成一对多追加草稿');
const appended = commitCardDrop(existingDefenseHost, appendDraft.draft, { trackId: 'A', time: 6 });
ok(appended.ok
  && existingDefenseHost.tracks[1].nodes.length === 1
  && existingDefenseHost._w10Combat.bridges[0].attackNodeIds.length === 1
  && existingDefenseHost._w10Combat.edges[0].defenseNodeId === 'fixed-defense',
  'W10UI-15 追加攻击不复制防守动作，只新增攻击节点和 edge');

const defenseDraft = buildCardPairDraft(createDropHost(), {
  role: 'defense',
  actionType: 'overhead_block',
  attackType: 'thrust_step',
  attackTrackId: 'A',
}).draft;
const defenseDropHost = createDropHost();
const defenseDropped = commitCardDrop(defenseDropHost, defenseDraft, { trackId: 'B', time: 0.95 });
// 防守起点 0.95 先定接触帧，再按 thrust_step 的 hitAt×clip 时长反推攻击起点。
const expectedAttackStart = 0.95 + OVERHEAD_PHASE * OVERHEAD_DUR - THRUST_PHASE * THRUST_DUR;
ok(defenseDropped.ok
  && approx(defenseDropHost.tracks[0].nodes[0].time, expectedAttackStart, 1e-3)
  && defenseDropHost.tracks[1].nodes[0].type === 'overhead_block',
  'W10UI-16 防守卡落轴时反向对齐攻击开始时间',
  JSON.stringify(defenseDropped.errors || defenseDropped));

const sameTrackHost = createDropHost();
const sameTrack = commitCardDrop(sameTrackHost, attackDraftResult.draft, { trackId: 'B', time: 1 });
const singleTrackHost = createDropHost();
singleTrackHost.tracks = singleTrackHost.tracks.slice(0, 1);
const singleTrack = commitCardDrop(singleTrackHost, attackDraftResult.draft, { trackId: 'A', time: 1 });
ok(sameTrack.ok
  && sameTrack.attack && sameTrack.defense
  && sameTrack.attack.time === 1
  && sameTrackHost.tracks[0].nodes.some((n) => n.id === sameTrack.defense.id)
  && sameTrackHost.tracks[1].nodes.some((n) => n.id === sameTrack.attack.id)
  && singleTrackHost.tracks[0].nodes.length === 0
  && !singleTrack.ok && singleTrack.code === 'w10-counterpart-track-required',
  'W10UI-17 预设卡落任意人物轴自动把另一端放到不同轴；仅一条人物轴时拒绝半成品落块');

ok(page.includes('enhanceLibrary(document)')
  && page.includes('W10_CARD_DND_MIME')
  && page.includes('window._w10CombatPanel.commitDrop'),
  'W10UI-18 页面已接通卡片增强、自定义拖放 MIME 和两条时间线 drop 路径');
ok(cardModuleSource.includes('handleCardClick')
  && cardModuleSource.includes('showReplaceConfirm')
  && cardModuleSource.includes('w10ReplaceConfirmBtn')
  && !cardModuleSource.includes('openCardMenu(')
  && !page.includes('renderCardMenuHtml('),
  'W10UI-19 点选动作卡不再弹二级配对菜单：选中动作走原位替换确认，未选中走拾取待拖');

const blockedUiMove = moveEdgeEndpoint(host, 'w10-edge:a1:d1', 'defense', 'C');
ok(!blockedUiMove.ok && blockedUiMove.code === 'target-track-is-combat-counterpart',
  'W10UI-20 换轴下拉透传对手同轨冲突，不把防守迁到当前攻击所在轴');
ok(cardModuleSource.includes('host.seek(currentTime)'),
  'W10UI-21 换轴成功后按当前时间重建播放态，避免只改数据而场景角色留在旧轴');
ok(cardModuleSource.includes('alignCombatEdgeContact')
  && cardModuleSource.includes('bakeCombatEdgeOffsets')
  && cardModuleSource.includes('clearCombatEdgeBake'),
  'W10UI-22 面板接通接触对齐、位移固化和清除曲线服务');

// 【W10 实测修复 20261222】旧面板只在成功分支提示，同轴/负起点等失败被静默。
// 错误码必须翻译成可读中文，且未知 code 与冲突上下文不丢失。
const sameTrackMsg = describeW10Failure({ ok: false, code: 'same-character-track' }, '拖放失败');
ok(/同一人物轴/.test(sameTrackMsg),
  'W10UI-23 同轴拖放失败给出中文原因与处置方向', sameTrackMsg);

const negativeTimeMsg = describeW10Failure({ ok: false, code: 'time-negative', time: -1.2 });
ok(negativeTimeMsg.includes('-1.20') && /后移防守|右移攻击/.test(negativeTimeMsg),
  'W10UI-24 接触对齐负起点显示具体秒数与调整建议', negativeTimeMsg);

const unknownMsg = describeW10Failure(
  { ok: false, code: 'some-new-code', conflictTracks: 'B' },
  '操作失败',
);
ok(unknownMsg.includes('some-new-code') && unknownMsg.includes('B'),
  'W10UI-25 未映射错误保留 code 与冲突轴上下文', unknownMsg);

let failureDescribeSafe = true;
try {
  describeW10Failure(null);
  describeW10Failure(undefined);
} catch {
  failureDescribeSafe = false;
}
ok(failureDescribeSafe, 'W10UI-26 错误描述对空结果安全兜底');

// 【W10 P3 复现判据 20261222】拖到已有动作块子元素（.tl-node/.nlabel）上不触发 drop。
// 放置目标只由容器（时间线 .tl-track-body、拼接视图 actionsDiv）承担：dragenter/dragover/drop
// 三类监听都必须注册在容器上，子元素不另挂 drop/dragover 拦截；dragenter 与 dragover 都要
// preventDefault 激活放置目标，避免依赖事件穿过子元素冒泡才被允许放置。
const countMatches = (src, re) => (src.match(re) || []).length;
const dropListeners = countMatches(page, /addEventListener\(['"]drop['"]/g);
const dragoverListeners = countMatches(page, /addEventListener\(['"]dragover['"]/g);
const dragenterListeners = countMatches(page, /addEventListener\(['"]dragenter['"]/g);
ok(dropListeners === 2,
  `W10UI-27 drop 监听只挂在两个放置容器（人物轨 body / 拼接视图 actionsDiv），动作块子元素不另挂 drop（实际 ${dropListeners} 处）`);
ok(dragoverListeners === 2,
  `W10UI-28 dragover 监听只挂在两个放置容器（实际 ${dragoverListeners} 处）`);
ok(dragenterListeners === 2,
  `W10UI-29 dragenter 在两个放置容器注册以激活放置目标（实际 ${dragenterListeners} 处）`);
// 两个 dragover 回调都必须 preventDefault；两个 dragenter 回调也必须 preventDefault。
const dragOverBlocks = page.split(/addEventListener\(['"]dragover['"]/).slice(1);
const dragEnterBlocks = page.split(/addEventListener\(['"]dragenter['"]/).slice(1);
ok(dragOverBlocks.length === 2 && dragOverBlocks.every(b => b.slice(0, 220).includes('preventDefault()')),
  'W10UI-30 两条放置链的 dragover 回调均 preventDefault 允许放置');
ok(dragEnterBlocks.length === 2 && dragEnterBlocks.every(b => b.slice(0, 220).includes('preventDefault()')),
  'W10UI-31 两条放置链的 dragenter 回调均 preventDefault 允许放置');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
