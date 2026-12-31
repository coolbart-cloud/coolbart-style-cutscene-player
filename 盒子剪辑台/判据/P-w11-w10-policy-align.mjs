#!/usr/bin/env node
/**
 * P-w11-w10-policy-align.mjs — W11 WP08-A
 *
 * WP07 显式对齐在非 legacy 播放策略下的口径修复：
 * 对齐目标接触帧与移动端反推偏移都必须走 resolveNodeCombatTiming（含 playback），
 * 旧 contactTime 只能在策略派生缺相位/缺时长时兜底。
 *
 * 复现探针：docs/w11-evidence/probes/probe-w11-cli-boundary.mjs C 段。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const pairService = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const combatTiming = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href));

CutPlayer.prototype._init = function initW11PolicyAlign() {};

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
const approx = (a, b, eps = 2e-3) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const ATTACK_CLIP_CONTACT = 0.64 * 1.400033; // thrust_step hitAt * clipDuration

function findNode(player, id) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((item) => item.id === id);
    if (node) return { track, node };
  }
  return null;
}

function createFixture({ attackPolicy = null, attackDuration = 5, defenseDuration = 2, defenseTime = 1, defenseType = 'parry_kick' } = {}) {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  const pair = pairService.applyCombatPair(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType,
    contactAt: 3.2,
    distance: 1.6,
    attackDuration: 5,
    defenseDuration: 2,
  });
  if (!pair.ok) throw new Error(`fixture failed: ${JSON.stringify(pair.errors || pair.code)}`);
  const attackId = pair.attack.id;
  const defenseId = pair.defense.id;
  const edgeId = pair.edges[0].id;
  player.setNodeTime(attackId, 0);
  player.setNodeDuration(attackId, attackDuration);
  player.setNodeTime(defenseId, defenseTime);
  player.setNodeDuration(defenseId, defenseDuration);
  if (attackPolicy) player.setPlaybackPolicy(attackId, attackPolicy);
  combatTiming.syncCombatContacts(player);
  return { player, attackId, defenseId, edgeId };
}

function edgeOf(player, edgeId) {
  return player._w10Combat.edges.find((item) => item.id === edgeId);
}

// WP08A-01：静止攻击端为 hold-tail 时，防守对齐目标必须是策略接触 0.896s，
// 而不是旧线性 φ×D（D=5 时为 3.2s）。防守 D=1 使反推起点为正。
{
  const { player, defenseId, edgeId } = createFixture({
    attackPolicy: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' },
    attackDuration: 5,
    defenseDuration: 1,
  });
  const before = edgeOf(player, edgeId);
  ok(approx(before.attackContactAt, ATTACK_CLIP_CONTACT),
    'WP08A-01a 前置：hold-tail 攻击接触按 clip 自然时长派生',
    JSON.stringify({ ac: before.attackContactAt, expected: ATTACK_CLIP_CONTACT }));

  const result = pairService.alignCombatEdgeContact(player, edgeId, { role: 'defense' });
  const edge = edgeOf(player, edgeId);
  const defenseNode = findNode(player, defenseId).node;
  ok(result.ok, 'WP08A-01b 短防守窗可到达策略接触点，对齐成功', JSON.stringify(result.code || ''));
  ok(approx(edge.attackContactAt, ATTACK_CLIP_CONTACT)
    && approx(edge.defenseContactAt, ATTACK_CLIP_CONTACT),
    'WP08A-01c 对齐后两侧接触均为 hold-tail 派生值 0.896s',
    JSON.stringify({ ac: edge.attackContactAt, dc: edge.defenseContactAt }));
  const phase = combatTiming.resolveNodeCombatTiming({ ...defenseNode, time: 0 }, 'defense').phase;
  ok(approx(defenseNode.time, ATTACK_CLIP_CONTACT - phase * defenseNode.duration),
    'WP08A-01d 防守起点按自身相位反推，而非复制攻击时间或使用攻击旧线性接触',
    JSON.stringify({ time: defenseNode.time, phase, duration: defenseNode.duration }));
}

// WP08A-02：目标接触早于防守相位所需时长（负起点）时必须拒绝移动并给角色化错误，
// 不能像旧口径那样返回 ok:true 却留下数秒 drift。
{
  const { player, defenseId, edgeId } = createFixture({
    attackPolicy: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' },
    attackDuration: 2,
    defenseDuration: 2,
  });
  const timeBefore = findNode(player, defenseId).node.time;
  const edgeBefore = edgeOf(player, edgeId);
  const result = pairService.alignCombatEdgeContact(player, edgeId, { role: 'defense' });
  const edgeAfter = edgeOf(player, edgeId);
  ok(!result.ok && /negative|before-zero|time-range|overlap/i.test(String(result.code || '')),
    'WP08A-02a 不可达对齐被校验拒绝', JSON.stringify(result));
  ok(approx(findNode(player, defenseId).node.time, timeBefore)
    && approx(edgeAfter.defenseContactAt, edgeBefore.defenseContactAt),
    'WP08A-02b 拒绝时防守时间与 edge 缓存保持不变');
}

// WP08A-03：移动端自身是 hold-tail 时，反推必须使用该策略的“窗口接触偏移”，
// 不能用 φ×windowDuration。防守静止在 2.0s，攻击 D=5/hold-tail 的接触偏移为 0.896s。
{
  const { player, attackId, edgeId } = createFixture({
    attackPolicy: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' },
    attackDuration: 5,
    defenseDuration: 2,
    defenseTime: 1,
  });
  const result = pairService.alignCombatEdgeContact(player, edgeId, { role: 'attack' });
  const edge = edgeOf(player, edgeId);
  const attackNode = findNode(player, attackId).node;
  ok(result.ok, 'WP08A-03a 攻击对齐防守成功', JSON.stringify(result.code || ''));
  ok(approx(attackNode.time, 2.0 - ATTACK_CLIP_CONTACT),
    'WP08A-03b 攻击起点 = 防守接触 2.0 - hold-tail 接触偏移 0.896 = 1.104',
    JSON.stringify({ time: attackNode.time }));
  ok(approx(edge.attackContactAt, 2.0) && approx(edge.defenseContactAt, 2.0),
    'WP08A-03c 对齐后攻击/防守接触均为 2.0s',
    JSON.stringify({ ac: edge.attackContactAt, dc: edge.defenseContactAt }));
}

// WP08A-04：fill 策略接触仍为线性 φ×D，修复不得改变 WP07 已验收行为。
{
  const { player, defenseId, edgeId } = createFixture({
    attackPolicy: { mode: 'fill', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' },
    attackDuration: 2,
    defenseDuration: 2,
  });
  const result = pairService.alignCombatEdgeContact(player, edgeId, { role: 'defense' });
  const edge = edgeOf(player, edgeId);
  const defenseNode = findNode(player, defenseId).node;
  ok(result.ok && approx(edge.attackContactAt, 1.28) && approx(edge.defenseContactAt, 1.28),
    'WP08A-04 fill 攻击 D=2 对齐后两侧接触 1.28s（WP07 不回归）',
    JSON.stringify({ code: result.code, ac: edge?.attackContactAt, dc: edge?.defenseContactAt }));
  ok(approx(defenseNode.time, 0.28), 'WP08A-04b 防守起点 0.28s', JSON.stringify({ time: defenseNode.time }));
}

// WP08A-05：向“已带 hold-tail 策略的防守节点”追加攻击时，
// applyCombatAttackToDefense 的目标防守接触也必须走策略派生（L337 旧口径清理）。
{
  const { player, defenseId } = createFixture({
    defenseType: 'overhead_block',
    defenseDuration: 5,
    defenseTime: 1,
  });
  player.addTrack('hero', [3, 0, 0]);
  const extraAttackTrackId = player.tracks[2].id;
  player.setPlaybackPolicy(defenseId, { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' });
  combatTiming.syncCombatContacts(player);
  const defenseNode = findNode(player, defenseId).node;
  const expectedDefenseContact = combatTiming.resolveNodeCombatTiming(defenseNode, 'defense').contactAt;

  const added = pairService.applyCombatAttackToDefense(player, {
    attackTrackId: extraAttackTrackId,
    defenseNodeId: defenseId,
    attackType: 'thrust_step',
    attackDuration: 1.400033,
  });
  ok(added.ok, 'WP08A-05a 追加攻击成功', JSON.stringify(added.code || added.errors || ''));
  const newAttackId = added.attack?.id || added.node?.id || added.attackNodeId;
  const attackNode = newAttackId ? findNode(player, newAttackId)?.node : null;
  ok(attackNode && approx(attackNode.time + ATTACK_CLIP_CONTACT, expectedDefenseContact),
    'WP08A-05b 新攻击按策略防守接触反推起点',
    JSON.stringify({ attackTime: attackNode?.time, expectedDefenseContact }));
}

// WP08A-06：align 函数静止端目标不得再直接使用 legacy contactTime 调用。
{
  const src = fs.readFileSync(path.join(ROOT, 'js/combat-pair-service.mjs'), 'utf8');
  const start = src.indexOf('export function alignCombatEdgeContact');
  const end = src.indexOf('\n}\n', start);
  const body = start >= 0 && end > start ? src.slice(start, end) : '';
  ok(body.length > 0 && !/targetContactAt\s*=\s*contactTime\(/.test(body),
    'WP08A-06 alignCombatEdgeContact 目标接触已改为策略感知解析（旧直接调用移除）');
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
