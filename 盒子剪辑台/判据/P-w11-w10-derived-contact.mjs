/**
 * P-w11-w10-derived-contact.mjs — W11 WP-04 接触派生与冻结窗判据（B-04/B-05）
 *
 * 运行：node 判据/P-w11-w10-derived-contact.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const registry = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href));
const interaction = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href));
const playback = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href));

const { getActionMeta } = registry;
const {
  deriveCombatContact,
  createCombatEdge,
  buildCombatEdgeBake,
  W10_COMBAT_SCHEMA,
} = interaction;
const {
  resolveNodeCombatTiming,
  syncCombatContacts,
  combatEnvelopeAtTime,
  collectCombatOffsetsAtTime,
} = playback;

let pass = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) pass++;
  else fails.push(`${name}${extra !== undefined ? ` :: ${extra}` : ''}`);
}
function approx(a, b, eps = 1e-5) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

const C = 1.400033;
const PHI = 0.64;

function attackNode(over = {}) {
  return {
    id: 'a1', type: 'thrust_step', animState: 'thrust_step', characterId: 'A',
    time: 0, duration: 5, position: [2, 0, 0], ...over,
  };
}
function defenseNode(over = {}) {
  return {
    id: 'd1', type: 'overhead_block', animState: 'overhead_block', characterId: 'B',
    time: 0, duration: 5, position: [-2, 0, 0], ...over,
  };
}

// ── 1. 纯派生：时长/平移/策略 ───────────────────────────────────
{
  const d5 = deriveCombatContact({
    time: 0, duration: 5, clipDuration: C, phase: PHI,
    meta: getActionMeta('thrust_step'), role: 'attack',
  });
  const attackFreeze5 = PHI * 5 + (0.06 / C) * 5;
  ok(approx(d5.contactAt, 3.2), `D=5 legacy contact=3.2（实 ${d5.contactAt}）`);
  ok(approx(d5.freezeEnd, attackFreeze5, 1e-4),
    `D=5 thrust H4 攻击 freezeEnd≈${attackFreeze5.toFixed(4)}（实 ${d5.freezeEnd}）`);

  const d2 = deriveCombatContact({ time: 0, duration: 2, clipDuration: C, phase: PHI });
  ok(approx(d2.contactAt, 1.28), `D=2 contact=1.28（实 ${d2.contactAt}）`);

  const shifted = deriveCombatContact({ time: 1, duration: 2, clipDuration: C, phase: PHI });
  ok(approx(shifted.contactAt, 2.28), `time+1 后 contact=2.28（实 ${shifted.contactAt}）`);

  const ht = deriveCombatContact({
    time: 0, duration: 5, clipDuration: C, phase: PHI,
    playback: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.10 },
  });
  ok(approx(ht.contactAt, PHI * C, 1e-4), `hold-tail rate1 contact≈0.896（实 ${ht.contactAt}）`);
  ok(approx(ht.freezeEnd, PHI * C + 0.1, 1e-4), `hold-tail freezeEnd≈0.996（实 ${ht.freezeEnd}）`);

  const ht2 = deriveCombatContact({
    time: 0, duration: 5, clipDuration: C, phase: PHI,
    playback: { mode: 'hold-tail', rate: 2, hitstopSeconds: 0.10 },
  });
  ok(approx(ht2.contactAt, PHI * C / 2, 1e-4), `rate2 contact≈0.448（实 ${ht2.contactAt}）`);

  const none = deriveCombatContact({ time: 0, duration: 2, phase: null, meta: null });
  ok(none.contactAt === null && none.freezeEnd === null, '无相位时返回 null 不抛错');
}

// ── 2. syncCombatContacts：模拟 setNodeDuration 后统一失效同步 ────
{
  const attack = attackNode();
  const defense = defenseNode();
  const edge = {
    id: 'e1', attackNodeId: 'a1', defenseNodeId: 'd1',
    attackContactAt: 3.2, defenseContactAt: 3.2,
  };
  const host = {
    tracks: [
      { id: 'A', nodes: [attack] },
      { id: 'B', nodes: [defense] },
    ],
    _w10Combat: { schema: W10_COMBAT_SCHEMA, edges: [edge] },
  };

  let r = syncCombatContacts(host);
  ok(r.ok && r.updated === 1 && approx(edge.attackContactAt, 3.2), 'sync D=5 写入当前接触');
  ok(approx(edge.attackFreezeEnd, 3.2 + (0.06 / C) * 5, 1e-4),
    `sync 附带 H4 攻击 freezeEnd 派生值（实 ${edge.attackFreezeEnd}）`);

  attack.duration = 2;
  r = syncCombatContacts(host);
  ok(r.updated === 1 && approx(edge.attackContactAt, 1.28),
    `B-04：D 5→2 后 edge 缓存同步为 1.28（实 ${edge.attackContactAt}）`);

  attack.time = 1;
  syncCombatContacts(host);
  ok(approx(edge.attackContactAt, 2.28), `time 平移后同步为 2.28（实 ${edge.attackContactAt}）`);
}

// ── 3. 冻结窗包络 B-05 ─────────────────────────────────────────
{
  const node = attackNode({ duration: 5 });
  const opt = { freezeEnd: 3.3, warpOut: 0.45, warpIn: 0.35 };
  ok(approx(combatEnvelopeAtTime(node, 3.2, 3.2, opt), 1), 'freeze start 包络=1');
  ok(approx(combatEnvelopeAtTime(node, 3.2, 3.25, opt), 1), '冻结中段保持 1（修复前已衰减）');
  ok(approx(combatEnvelopeAtTime(node, 3.2, 3.3, opt), 1), 'freeze end 仍为 1');
  ok(approx(combatEnvelopeAtTime(node, 3.2, 3.75, opt), 0, 1e-4), 'freezeEnd+warpOut 归零');

  const legacyFreeze = PHI * 5 + (0.10 / C) * 5; // 3.55713
  ok(approx(combatEnvelopeAtTime(node, 3.2, legacyFreeze, { warpOut: 0.45, freezeEnd: legacyFreeze }), 1),
    'legacy 冻结结束点包络=1（探针旧值约 0.11）');

  // 不传 freezeEnd：旧调用方/无冻结动作曲线不变。
  ok(approx(combatEnvelopeAtTime(node, 3.2, 3.65, { warpOut: 0.45 }), 0, 1e-4),
    '无 freeze 参数时仍从 contact 衰减（旧契约）');
}

// ── 4. 过期 edge 不影响播放采样：D=2 全窗最大包络非 0 ─────────────
{
  const attack = attackNode({ time: 0, duration: 2, position: [2, 0, 0] });
  const defense = defenseNode({ time: 0, duration: 2, position: [-2, 0, 0] });
  const staleEdge = {
    id: 'stale', attackNodeId: 'a1', defenseNodeId: 'd1',
    attackContactAt: 3.2, defenseContactAt: 3.2, distance: 1.6,
  };
  const host = {
    tracks: [{ id: 'A', nodes: [attack] }, { id: 'B', nodes: [defense] }],
    _w10Combat: { schema: W10_COMBAT_SCHEMA, edges: [staleEdge] },
  };

  const atContact = collectCombatOffsetsAtTime(host, 1.28);
  const off = atContact.get('A');
  ok(off && approx(off.x, -2.4, 1e-3), `D=2 真实接触 1.28 产生补偿（实 ${off?.x}）`);

  let maxAbs = 0;
  for (let t = 0; t <= 2.0001; t += 0.05) {
    const m = collectCombatOffsetsAtTime(host, t).get('A');
    if (m) maxAbs = Math.max(maxAbs, Math.abs(m.x));
  }
  ok(maxAbs > 1, `D=2 窗口内最大补偿 >1（实 ${maxAbs.toFixed(3)}；旧 stale 3.2 采样为 0）`);
}

// ── 5. 烘焙曲线冻结平台 + 策略指纹失效 ───────────────────────────
{
  const attack = attackNode();
  const defense = defenseNode();
  const aMeta = getActionMeta('thrust_step');
  const dMeta = getActionMeta('overhead_block');
  const created = createCombatEdge({ attack, defense, attackMeta: aMeta, defenseMeta: dMeta });
  ok(created.ok, '烘焙夹具建边成功');
  const edge = { ...created.edge, attackFreezeEnd: 3.55713, defenseFreezeEnd: created.edge.defenseContactAt };

  const baked = buildCombatEdgeBake({
    edge, attack, defense, attackTrackId: 'A', defenseTrackId: 'B',
  });
  ok(baked.ok, `冻结窗烘焙成功（${baked.code || ''}）`);
  const keys = baked.bake.curves.attack || [];
  const frozen = keys.filter((k) => k.t >= 3.2 - 1e-3 && k.t <= 3.55713 + 1e-3);
  ok(frozen.length >= 2 && frozen.every((k) => k.e >= 0.999),
    `烘焙在 [3.2,3.557] 保持峰值（${frozen.length} 个采样点）`);

  const fp0 = baked.bake.fingerprint;
  const attackWithPolicy = { ...attack, playback: { mode: 'fill', hitstopSeconds: 0.1 } };
  const baked2 = buildCombatEdgeBake({
    edge, attack: attackWithPolicy, defense, attackTrackId: 'A', defenseTrackId: 'B',
  });
  ok(baked2.ok && baked2.bake.fingerprint !== fp0, '节点 playback 策略进入烘焙指纹，策略变化失效旧烘焙');
}

// ── 6. 静态接线 ────────────────────────────────────────────────
{
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const cp = read('js/cut-player.js');
  ok(/_syncW10Contacts\(\)[\s\S]{0,300}syncCombatContacts\(this\)/.test(cp)
    && /invalidatePlaybackCache\(\)[\s\S]{0,300}this\._syncW10Contacts\(\)/.test(cp),
    'S1 invalidatePlaybackCache 经 _syncW10Contacts 同步 W10 接触');
  ok(/\n\s*_setNodeDurationRaw\(nodeId, dur\) \{[\s\S]{0,700}this\._syncW10Contacts\(\)/.test(cp),
    'S2 setNodeDuration 同步 W10 派生但不越权清理 W9 播放缓存');

  const pb = read('js/combat-playback.mjs');
  ok(/deriveCombatContact/.test(pb) && /freezeEnd: attackFreezeEnd/.test(pb),
    'S3 播放采样按当前节点派生并传冻结窗');

  const pair = read('js/combat-pair-service.mjs');
  ok(/resolveNodeCombatTiming\(updated, 'attack'\)/.test(pair),
    'S4 换轴/改时重算复用同一派生');

  const ci = read('js/combat-interaction.mjs');
  ok(/export function deriveCombatContact/.test(ci) && /freezeEnd/.test(ci),
    'S5 领域内核导出 deriveCombatContact');
}

const total = pass + fails.length;
if (fails.length) {
  console.error(`\nP-w11-w10-derived-contact 失败 ${fails.length}/${total}：`);
  for (const f of fails) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`\nALL PASS: ${pass}/${total}`);
