#!/usr/bin/env node
/**
 * P-w10-playback-alignment.mjs — W10 播放态后对齐采样与角色 root 叠加
 *
 * 不启动 WebGL：用最小 character/group 假对象验证实时播放、seek 世代和离线取帧共用的
 * 距离包络。节点 position 不允许被本模块改写；补偿只落在运行时 group.position.x/z。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const registry = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href));
const combat = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href));
const playback = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href));

const { getActionMeta } = registry;
const {
  createCombatEdge,
  buildCombatEdgeBake,
  W10_COMBAT_SCHEMA,
} = combat;
const {
  combatEnvelopeAtTime,
  collectCombatOffsetsAtTime,
  restoreCombatOffsets,
  applyCombatOffsetsToCharacters,
  resolveNodeCombatTiming,
} = playback;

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

function makeNode(id, type, trackId, time, duration, position) {
  return { id, type, characterId: trackId, time, duration, position };
}

const attack = makeNode('atk-play', 'thrust_step', 'A', 1, 5, [2, 0, 0]);
const defense = makeNode('def-play', 'overhead_block', 'B', 0.95, 5, [-2, 0, 0]);
const attackMeta = getActionMeta('thrust_step');
const defenseMeta = getActionMeta('overhead_block');
const edgeResult = createCombatEdge({ attack, defense, attackMeta, defenseMeta });
const edge = edgeResult.edge;

const host = {
  tracks: [
    { id: 'A', nodes: [attack] },
    { id: 'B', nodes: [defense] },
  ],
  _w10Combat: {
    schema: W10_COMBAT_SCHEMA,
    bridges: [],
    edges: [edge],
  },
};

ok(edgeResult.ok && approx(edge.attackContactAt, 4.2), 'W10-PLAY-01 测试夹具具备真实接触时间', JSON.stringify(edgeResult.errors || []));

ok(approx(combatEnvelopeAtTime(attack, edge.attackContactAt, attack.time), 0),
  'W10-PLAY-02 进入 warp 窗口前补偿包络为 0');
const midEnvelope = combatEnvelopeAtTime(attack, edge.attackContactAt, 4.025);
ok(midEnvelope > 0 && midEnvelope < 1, 'W10-PLAY-03 进入窗口使用平滑包络而不是接触帧瞬切', String(midEnvelope));
ok(approx(combatEnvelopeAtTime(attack, edge.attackContactAt, edge.attackContactAt), 1),
  'W10-PLAY-04 接触帧包络为 1');
ok(approx(combatEnvelopeAtTime(attack, edge.attackContactAt, edge.attackContactAt + 0.45), 0),
  'W10-PLAY-05 退出窗口后包络回到 0');

const before = collectCombatOffsetsAtTime(host, attack.time);
ok(before.size === 0, 'W10-PLAY-06 非接触窗口不产生水平位移');

const contactOffsets = collectCombatOffsetsAtTime(host, edge.attackContactAt);
ok(contactOffsets.size === 1, 'W10-PLAY-07 默认防守锚定时只有攻击轴需要补偿', JSON.stringify([...contactOffsets.keys()]));
const attackOffset = contactOffsets.get('A');
ok(attackOffset && approx(attackOffset.x, -2.4) && approx(attackOffset.z, 0),
  'W10-PLAY-08 接触帧把 x=2 的攻击方拉到距离 1.6（防守 x=-2）',
  JSON.stringify(attackOffset));
ok(!contactOffsets.has('B'), 'W10-PLAY-09 防守轴保持不动');
ok(attackOffset.edges.includes(edge.id), 'W10-PLAY-10 偏移保留来源 edge 以便排查与多接触合并');

const chars = new Map([
  ['A', { group: { position: { x: 2, y: 0, z: 0 } } }],
  ['B', { group: { position: { x: -2, y: 0, z: 0 } } }],
]);
const characterManager = { get: (id) => chars.get(id) || null };
const previous = new Map();
const seekState = { value: null };

const applied = applyCombatOffsetsToCharacters({
  host,
  time: edge.attackContactAt,
  characterManager,
  previous,
  seekGen: 7,
  lastSeekGen: seekState,
});
ok(applied.get('A') && approx(chars.get('A').group.position.x, -0.4),
  'W10-PLAY-11 应用器在运行时位置上叠加接触补偿',
  String(chars.get('A').group.position.x));

// 下一帧动作系统尚未重写位置时，CutPlayer 会先撤销上一帧补偿，得到动作系统基线 2。
restoreCombatOffsets(characterManager, previous);
ok(approx(chars.get('A').group.position.x, 2),
  'W10-PLAY-12 帧前撤销可恢复动作系统基线，避免逐帧累加');

// 模拟 seek 已把绝对位置重置，但旧 previous 仍在；新 seekGen 不允许再撤销旧偏移。
chars.get('A').group.position.x = 2;
previous.set('A', { x: -2.4, z: 0 });
applyCombatOffsetsToCharacters({
  host,
  time: edge.attackContactAt,
  characterManager,
  previous,
  seekGen: 8,
  lastSeekGen: seekState,
});
ok(approx(chars.get('A').group.position.x, -0.4),
  'W10-PLAY-13 seek 世代变化时以 seek 后位置为新基线，不撤销上一世代偏移');

// WP33 合同迁移（对应 WP32-3 原设计“窗后保持不回弹”）：默认对峙二次修正完成后，攻击方保持新的落点，
// 不在 warp 窗口退出后弹回出生点基线 2。动作基座仍由每帧 restoreCombatOffsets 恢复，偏移不污染宏节点 position。
const attackTimingNow = resolveNodeCombatTiming(attack, 'attack');
const warpExitTime = (attackTimingNow.freezeEnd ?? edge.attackContactAt) + 0.45 + 1e-3;
applyCombatOffsetsToCharacters({
  host,
  time: warpExitTime,
  characterManager,
  previous,
  seekGen: 8,
  lastSeekGen: seekState,
});
ok(approx(chars.get('A').group.position.x, -0.4),
  'W10-PLAY-14 二次修正退出 warp 窗后保持新落点不回弹（char.x=-0.4 而非拉回基线 2）');
ok(previous.size === 1, 'W10-PLAY-15 非回弹保持态仍记录已应用偏移供下一帧精确撤销');
ok(approx(attack.position[0], 2) && approx(defense.position[0], -2),
  'W10-PLAY-16 播放补偿不回写宏节点 position');

const bakedResult = buildCombatEdgeBake({
  edge,
  attack,
  defense,
  attackTrackId: 'A',
  defenseTrackId: 'B',
});
ok(bakedResult.ok, 'W10-PLAY-19 播放判据可生成 W10 烘焙曲线', JSON.stringify(bakedResult.code));
edge.bake = bakedResult.bake;
edge.bake.curves.attack = [
  { t: edge.attackContactAt - 0.1, x: 0, z: 0, e: 0 },
  { t: edge.attackContactAt, x: -1.23, z: 0, e: 1 },
  { t: edge.attackContactAt + 0.1, x: 0, z: 0, e: 0 },
];
const bakedOffsets = collectCombatOffsetsAtTime(host, edge.attackContactAt);
ok(bakedOffsets.get('A') && approx(bakedOffsets.get('A').x, -1.23),
  'W10-PLAY-20 有效烘焙曲线优先于实时求解');

attack.time = 1.01;
// W11 WP-04/B-04：节点平移后接触时刻必须派生为 4.21，不能继续用 edge 里的旧 4.2。
const shiftedContact = resolveNodeCombatTiming(attack, 'attack').contactAt;
const staleOffsets = collectCombatOffsetsAtTime(host, shiftedContact);
ok(approx(shiftedContact, 4.21, 1e-6)
  && staleOffsets.get('A') && approx(staleOffsets.get('A').x, -2.4, 1e-3),
  'W10-PLAY-21 指纹失效旧烘焙不采样，且接触时间随节点时间派生后回退实时求解',
  JSON.stringify({ shiftedContact, offset: staleOffsets.get('A')?.x }));
attack.time = 1;
delete edge.bake;

const cutPlayerSource = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
ok(cutPlayerSource.includes('this._applyW10CombatFrame(time)')
  && cutPlayerSource.includes('restoreCombatOffsets(this.characterMgr'),
  'W10-PLAY-17 CutPlayer 实时循环与 seek 均接入 W10 帧补偿');

const frameRenderSource = fs.readFileSync(path.join(ROOT, 'js/frame-render.js'), 'utf8');
ok(frameRenderSource.includes('collectCombatOffsetsAtTime(player, t')
  && frameRenderSource.includes('positionResolver'),
  'W10-PLAY-18 离线三格取帧复用同一 W10 采样器（WP21 起带实时位置 positionResolver）');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
