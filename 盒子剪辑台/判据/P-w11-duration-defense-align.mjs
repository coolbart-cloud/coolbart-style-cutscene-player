#!/usr/bin/env node
/**
 * P-w11-duration-defense-align.mjs — W11 WP07
 *
 * 攻击 duration/time 变化后，W10 派生层仍只更新接触时间并报告 drift；
 * 防守节点只能通过显式、可撤销的“防守对齐攻击”事务移动。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const pairService = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const combatTiming = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href));
const ui = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-combat-ui.mjs')).href));

CutPlayer.prototype._init = function initW11DurationDefenseAlign() {};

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

function findNode(player, id) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((item) => item.id === id);
    if (node) return { track, node };
  }
  return null;
}

const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
player.tailDuration = 30;
player.addTrack('hero', [-3, 0, 0]);
player.addTrack('hero', [0, 0, 0]);

const pair = pairService.applyCombatPair(player, {
  attackTrackId: 'A',
  defenseTrackId: 'B',
  attackType: 'thrust_step',
  defenseType: 'parry_kick',
  contactAt: 3.2,
  distance: 1.6,
  attackDuration: 5,
  defenseDuration: 2,
});
ok(pair.ok, 'WP07-01 攻防配对夹具创建成功', JSON.stringify(pair.errors || pair.code));

const attackId = pair.attack.id;
const defenseId = pair.defense.id;
const edgeId = pair.edges[0].id;

// 复刻 WP06 E5 页面实测布局：攻击 0s/D5，防守 1s/D2；初始 drift=1.2s。
player.setNodeTime(attackId, 0);
player.setNodeDuration(attackId, 5);
player.setNodeTime(defenseId, 1);
combatTiming.syncCombatContacts(player);
let edge = player._w10Combat.edges.find((item) => item.id === edgeId);
ok(approx(edge.attackContactAt, 3.2) && approx(edge.defenseContactAt, 2.0),
  'WP07-02 初始接触为攻击 3.20s / 防守 2.00s',
  JSON.stringify({ ac: edge.attackContactAt, dc: edge.defenseContactAt }));

// 攻击时长压缩到 2s：派生接触变为 1.28s，但不能自动移动防守。
const durationChanged = player.setNodeDuration(attackId, 2);
combatTiming.syncCombatContacts(player);
edge = player._w10Combat.edges.find((item) => item.id === edgeId);
ok(Boolean(durationChanged) && approx(findNode(player, defenseId).node.time, 1),
  'WP07-03 duration 编辑只改攻击节点，防守开始时间不被派生内核自动移动');
ok(approx(edge.attackContactAt, 1.28) && approx(edge.defenseContactAt, 2.0),
  'WP07-04 压缩后攻击接触派生为 1.28s，防守接触仍为 2.00s（drift=-0.72s）',
  JSON.stringify({ ac: edge.attackContactAt, dc: edge.defenseContactAt }));

const beforeDefenseTime = findNode(player, defenseId).node.time;
const aligned = pairService.alignCombatEdgeContact(player, edgeId, { role: 'defense' });
edge = player._w10Combat.edges.find((item) => item.id === edgeId);
const defenseNode = findNode(player, defenseId).node;
const defenseTiming = combatTiming.resolveNodeCombatTiming(defenseNode, 'defense');
ok(aligned.ok && aligned.role === 'defense' && aligned.movingNodeId === defenseId,
  'WP07-06 显式防守对齐事务返回防守角色与移动节点',
  JSON.stringify(aligned.code || aligned));
ok(approx(edge.attackContactAt, 1.28) && approx(edge.defenseContactAt, 1.28),
  'WP07-07 对齐后 edge 两侧接触均为 1.28s',
  JSON.stringify({ ac: edge.attackContactAt, dc: edge.defenseContactAt }));
ok(approx(defenseNode.time + defenseTiming.phase * defenseNode.duration, 1.28),
  'WP07-08 防守开始时间按自身 blockAt 相位反推，而不是复制攻击时间',
  JSON.stringify({ time: defenseNode.time, phase: defenseTiming.phase, duration: defenseNode.duration }));
ok(defenseNode.time < beforeDefenseTime,
  'WP07-09 本例防守起点由 1.00s 前移，证明不是无变化空事务');

if (aligned.ok) {
  const undo = pairService.undoLastCombatPair(player);
  edge = player._w10Combat.edges.find((item) => item.id === edgeId);
  ok(undo.ok && approx(findNode(player, defenseId).node.time, 1)
    && approx(edge.defenseContactAt, 2.0),
    'WP07-10 W10 历史撤销恢复防守时间与对齐前 edge 派生缓存',
    JSON.stringify(undo.code || { defenseTime: findNode(player, defenseId)?.node.time, dc: edge?.defenseContactAt }));

  // 撤销后再次显式执行，不依赖第一次调用的临时状态。
  const redone = pairService.alignCombatEdgeContact(player, edgeId, { role: 'defense' });
  ok(redone.ok && Number.isFinite(redone.nextTime)
    && approx(player._w10Combat.edges.find((item) => item.id === edgeId).defenseContactAt, 1.28),
    'WP07-11 撤销后可重新执行防守对齐并收敛到同一接触帧');
} else {
  ok(false, 'WP07-10 W10 历史撤销恢复防守时间（因对齐未成功跳过）');
  ok(false, 'WP07-11 撤销后可重新执行防守对齐（因对齐未成功跳过）');
}

// UI 必须暴露独立的反向对齐入口，不能让用户只能调用未文档化 API。
const html = ui.renderPanelHtml(player, { attacks: [], defenses: [] }, {});
ok(html.includes('data-w10-edge-action="align-defense"')
  && html.includes('防守对齐攻击'),
  'WP07-12 W10 面板提供“防守对齐攻击”独立按钮');

const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(/alignDefenseEdgeContact/.test(uiSource)
  && /action === 'align-defense'/.test(uiSource)
  && /role:\s*'defense'/.test(uiSource),
  'WP07-13 UI 事件显式以 defense 角色调用对齐服务');

const serviceSource = fs.readFileSync(path.join(ROOT, 'js/combat-pair-service.mjs'), 'utf8');
ok(/options\.role === 'defense'/.test(serviceSource)
  && serviceSource.includes("'w10-contact-align-defense'")
  && serviceSource.includes("'w10-contact-align'"),
  'WP07-14 服务按角色选择移动端并记录可区分的 W10 历史类型');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
