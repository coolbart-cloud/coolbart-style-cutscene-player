#!/usr/bin/env node
/**
 * P-w21-w10-distance-curve.mjs — WP21-W10-3 动态接触距离曲线与互动窗口
 *
 * 覆盖：
 * A 预设表与距离键归一（single/hold/recoil；显式 keys 优先；线性插值/clamp；窗口）
 * B edge 持久化、指纹与旧 edge 兼容
 * C 播放态逐时距离、包络窗口扩展、烘焙曲线/指纹与重烘焙
 * D 预设切换服务（清旧烘焙、可撤销）、sidecar 抽取与 W10 命令增量往返
 * E UI 预设选择/行展示/form 创建/错误提示
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const prof = await imp('js/w10-engagement-profile.mjs');
const ci = await imp('js/combat-interaction.mjs');
const cp = await imp('js/combat-playback.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const ui = await imp('js/w10-combat-ui.mjs');
const docMod = await imp('js/interchange/project-document.mjs');
const deltaMod = await imp('js/w10-command-delta.mjs');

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
const approx = (a, b, eps = 1e-4) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const clone = (v) => JSON.parse(JSON.stringify(v));

function createHost(x = 2.4) {
  let seq = 0;
  return {
    tracks: [
      { id: 'A', position: [0, 0, 0], nodes: [] },
      { id: 'B', position: [x, 0, 0], nodes: [] },
    ],
    addNode(trackId, data, time) {
      const tr = this.tracks.find((t) => t.id === trackId);
      if (!tr) return null;
      const node = { id: `n${++seq}`, time, ...data };
      tr.nodes.push(node);
      return node;
    },
  };
}
const resolverFor = (host) => ({ trackId }) => {
  const tr = host.tracks.find((t) => String(t.id) === String(trackId));
  return tr?.position || { x: 0, y: 0, z: 0 };
};
function setupPair(x, extra = {}) {
  const host = createHost(x);
  const pair = svc.applyCombatPair(host, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'sword_parry',
    contactAt: 2,
    ...extra,
  });
  const edge = pair.edges?.[0];
  const attack = host.tracks[0].nodes.find((n) => n.id === edge.attackNodeId);
  const attackContact = cp.resolveNodeCombatTiming(attack, 'attack').contactAt;
  return { host, pair, edge, attackContact };
}

// A. 预设表 / 距离键归一
const singleResolved = prof.resolveDistanceKeysForEdge({ distance: 1.6, distancePreset: 'single' });
const holdResolved = prof.resolveDistanceKeysForEdge({ distance: 1.6, distancePreset: 'hold' });
const recoilResolved = prof.resolveDistanceKeysForEdge({ distance: 1.6, distancePreset: 'recoil' });
ok(prof.W10_DISTANCE_PRESET_TABLE.single && prof.W10_DISTANCE_PRESET_TABLE.hold && prof.W10_DISTANCE_PRESET_TABLE.recoil
  && prof.normalizeDistancePreset('recoil') === 'recoil' && prof.normalizeDistancePreset('nope') === null,
  'W21W10D-01 距离预设表 single/hold/recoil 数据驱动，非法预设归一为 null');

ok(singleResolved.keys.length === 0 && holdResolved.source === 'preset' && holdResolved.keys.length === 4
  && recoilResolved.source === 'preset' && recoilResolved.keys.length === 4
  && approx(holdResolved.keys[3].distance, 2.0) && approx(recoilResolved.keys[2].distance, 2.15),
  'W21W10D-02 hold/recoil 预设由 base 1.6 展开为绝对距离键（hold 末点 2.0、recoil 峰值 2.15）',
  JSON.stringify({ hold: holdResolved.keys, recoil: recoilResolved.keys }));

const rawKeys = prof.normalizeDistanceKeys([
  { dt: 0.4, distance: 1.9 },
  { dt: -0.4, distance: 2.0 },
  { dt: 0, distance: 1.2 },
  { dt: 0, distance: 1.25 },
  { dt: 0.2, distance: 0 },
  { dt: 'x', distance: 1 },
]);
ok(rawKeys.length === 3 && approx(rawKeys[0].dt, -0.4) && approx(rawKeys[1].distance, 1.25)
  && approx(rawKeys[2].dt, 0.4),
  'W21W10D-03 normalizeDistanceKeys 过滤非法项、按 dt 排序、同 dt 后者覆盖并保持有限距离',
  JSON.stringify(rawKeys));

const explicitKeys = [{ dt: -0.4, distance: 2.0 }, { dt: 0, distance: 1.2 }, { dt: 0.4, distance: 1.9 }];
const explicitEdge = { distance: 1.6, distancePreset: 'recoil', distanceKeys: explicitKeys };
ok(approx(prof.desiredDistanceAt(explicitEdge, 2, { contactAt: 2 }), 1.2)
  && approx(prof.desiredDistanceAt(explicitEdge, 1.8, { contactAt: 2 }), 1.6, 1e-3)
  && approx(prof.desiredDistanceAt(explicitEdge, 2.4, { contactAt: 2 }), 1.9)
  && approx(prof.desiredDistanceAt(explicitEdge, 5, { contactAt: 2 }), 1.9)
  && approx(prof.desiredDistanceAt(explicitEdge, 0, { contactAt: 2 }), 2.0),
  'W21W10D-04 显式 distanceKeys 覆盖预设：接触 1.2m、线性插值、曲线外 clamp 到端点');

const winExplicit = prof.distanceCurveWindow(explicitEdge);
const winRecoil = prof.distanceCurveWindow({ distance: 1.6, distancePreset: 'recoil' });
ok(approx(winExplicit.before, 0.4) && approx(winExplicit.after, 0.4)
  && approx(winRecoil.before, 0.3) && approx(winRecoil.after, 0.6)
  && prof.distanceCurveWindow({ distance: 1.6 }).after === 0,
  'W21W10D-05 distanceCurveWindow 给出曲线 dt 覆盖窗口（旧 edge 为 0）', JSON.stringify({ winExplicit, winRecoil }));

// B. edge 持久化 / 指纹
const normEdge = ci.normalizeCombatState({
  edges: [{
    id: 'e1', bridgeId: 'b1', attackNodeId: 'a', defenseNodeId: 'd', distance: 1.6,
    distancePreset: 'hold', distanceKeys: rawKeys,
  }],
}).edges[0];
ok(normEdge.distancePreset === 'hold' && normEdge.distanceKeys?.length === 3,
  'W21W10D-06 normalizeCombatState 保留 distancePreset 与 distanceKeys',
  JSON.stringify(normEdge));

const baseEdge = { id: 'e', attackNodeId: 'a', defenseNodeId: 'd', distance: 1.6 };
const fpBase = ci.combatBakeFingerprint({ edge: baseEdge, attack: { id: 'a', type: 'thrust_step', time: 1, duration: 5 }, defense: { id: 'd', type: 'sword_parry', time: 0.95, duration: 5 }, attackTrackId: 'A', defenseTrackId: 'B' });
const fpRecoil = ci.combatBakeFingerprint({ edge: { ...baseEdge, distancePreset: 'recoil' }, attack: { id: 'a', type: 'thrust_step', time: 1, duration: 5 }, defense: { id: 'd', type: 'sword_parry', time: 0.95, duration: 5 }, attackTrackId: 'A', defenseTrackId: 'B' });
const fpHold = ci.combatBakeFingerprint({ edge: { ...baseEdge, distancePreset: 'hold' }, attack: { id: 'a', type: 'thrust_step', time: 1, duration: 5 }, defense: { id: 'd', type: 'sword_parry', time: 0.95, duration: 5 }, attackTrackId: 'A', defenseTrackId: 'B' });
ok(fpBase !== fpRecoil && fpRecoil !== fpHold && /^w10bake:/.test(fpRecoil),
  'W21W10D-07 指纹纳入 distancePreset：旧 edge 指纹仍保留历史形状，新增/变更预设即变化');

// C. 播放态逐时距离与窗口扩展
const dyn = setupPair(2.4, { distance: 1.6, distancePreset: 'recoil' });
ok(dyn.pair.ok && dyn.edge.distancePreset === 'recoil' && approx(dyn.attackContact, 2, 1e-3),
  'W21W10D-08 服务层创建配对写入 distancePreset 且共同接触帧=2', JSON.stringify({ ok: dyn.pair.ok, contact: dyn.attackContact, edge: dyn.edge }));
const cDyn = dyn.edge.defenseContactAt ?? dyn.attackContact;
const offContact = cp.collectCombatOffsetsAtTime(dyn.host, cDyn).get('A');
const offPeak = cp.collectCombatOffsetsAtTime(dyn.host, cDyn + 0.25).get('A');
const offTail = cp.collectCombatOffsetsAtTime(dyn.host, cDyn + 0.5).get('A');
const offGone = cp.collectCombatOffsetsAtTime(dyn.host, cDyn + 0.65).get('A');
ok(offContact && approx(offContact.x, 0.8, 1e-3)
  && offPeak && offPeak.x > 0 && offPeak.x < 0.8
  && offTail && offTail.x > 0 && offTail.x < 0.05
  && !offGone,
  'W21W10D-09 播放态 recoil 逐时距离：接触 +0.8，随后随目标距离与包络衰减，0.65s 归零',
  JSON.stringify({ contact: offContact, peak: offPeak, tail: offTail, gone: offGone }));

const single = setupPair(2.4, { distance: 1.6, distancePreset: 'single' });
const hold = setupPair(2.4, { distance: 1.6, distancePreset: 'hold' });
// 防守节点时长足够观察包络扩展：默认 warpOut=0.45，hold 把防守侧窗口拉到 0.7s。
const lateT = (setup) => ((setup.edge.defenseContactAt ?? 2) + 0.7);
const singleLate = cp.collectCombatOffsetsAtTime(single.host, lateT(single), { weights: { attack: 0, defense: 1 } }).get('B');
const holdLate = cp.collectCombatOffsetsAtTime(hold.host, lateT(hold), { weights: { attack: 0, defense: 1 } }).get('B');
ok(!singleLate && holdLate && Math.abs(holdLate.x) > 0.005,
  'W21W10D-10 single 在默认 0.45s 窗口后防守侧已归零；hold 预设有 0.7s 窗口，0.7s 处防守侧仍有接触补偿',
  JSON.stringify({ singleLate, holdLate }));

const keysSetup = setupPair(2.4, { distance: 1.6, distancePreset: 'recoil', distanceKeys: explicitKeys });
const cKeys = keysSetup.edge.defenseContactAt ?? keysSetup.attackContact;
const keyContact = cp.collectCombatOffsetsAtTime(keysSetup.host, cKeys).get('A');
const keyEnd = cp.collectCombatOffsetsAtTime(keysSetup.host, cKeys + 0.4).get('A');
const keyLate = cp.collectCombatOffsetsAtTime(keysSetup.host, cKeys + 0.45).get('A');
const keyGone = cp.collectCombatOffsetsAtTime(keysSetup.host, cKeys + 0.52).get('A');
ok(keyContact && approx(keyContact.x, 1.2, 1e-3)
  && keyEnd && keyEnd.x > 0 && keyEnd.x < 0.2
  && keyLate && keyLate.x > 0 && keyEnd.x > keyLate.x
  && !keyGone,
  'W21W10D-11 显式 distanceKeys 驱动播放态：接触 1.2m 精确 +1.2，0.45s 仍有余量，0.52s 归零',
  JSON.stringify({ keyContact, keyEnd, keyLate, keyGone }));

// C2. 烘焙曲线与窗口
const bakeHost = createHost(2.4);
const bakePair = svc.applyCombatPair(bakeHost, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'sword_parry',
  contactAt: 2, distance: 1.6, distancePreset: 'recoil',
});
const bakeEdge = bakePair.edges[0];
const baked = svc.bakeCombatEdgeOffsets(bakeHost, bakeEdge.id, { positionResolver: resolverFor(bakeHost) });
const cBake = bakeEdge.defenseContactAt ?? cp.resolveNodeCombatTiming(bakeHost.tracks[0].nodes[0], 'attack').contactAt;
const bakedContact = ci.sampleCombatBakeCurve(baked.bake?.curves?.attack, cBake);
const bakedPeak = ci.sampleCombatBakeCurve(baked.bake?.curves?.attack, cBake + 0.25);
ok(baked.ok && approx(baked.bake.warp.out, 0.6, 1e-6)
  && approx(bakedContact.x, 0.8, 0.06)
  && bakedPeak.x > 0 && bakedPeak.x < bakedContact.x,
  'W21W10D-12 烘焙窗口随 recoil 扩展到 0.6s，曲线按逐时距离采样（接触≈+0.8、+0.25s 已有回弹衰减）',
  JSON.stringify({ warp: baked.bake?.warp, bakedContact, bakedPeak }));
const bakedSample = cp.collectCombatOffsetsAtTime(bakeHost, cBake + 0.25, { positionResolver: resolverFor(bakeHost) }).get('A');
ok(bakedSample && approx(bakedSample.x, bakedPeak.x, 1e-3),
  'W21W10D-13 播放态优先使用当前指纹烘焙曲线（与烘焙采样一致）',
  JSON.stringify({ bakedSample, bakedPeak }));

// D. 预设切换 / 撤销 / sidecar / 命令增量
const sw = svc.setCombatEdgeDistancePreset(bakeHost, bakeEdge.id, 'hold');
const swEdge = bakeHost._w10Combat.edges.find((e) => e.id === bakeEdge.id);
ok(sw.ok && sw.changed && swEdge.distancePreset === 'hold' && !swEdge.bake
  && approx(sw.window.after, 0.7),
  'W21W10D-14 setCombatEdgeDistancePreset 切换 hold、清掉旧烘焙并返回 0.7s 窗口',
  JSON.stringify({ ok: sw.ok, edge: swEdge, window: sw.window }));
const swBad = svc.setCombatEdgeDistancePreset(bakeHost, bakeEdge.id, 'bogus');
ok(!swBad.ok && swBad.code === 'w10-distance-preset-invalid',
  'W21W10D-15 非法预设被拒绝并返回 w10-distance-preset-invalid');
const undone = svc.undoLastCombatPair(bakeHost);
const afterUndo = bakeHost._w10Combat.edges.find((e) => e.id === bakeEdge.id);
ok(undone.ok && afterUndo?.distancePreset === 'recoil' && Boolean(afterUndo?.bake),
  'W21W10D-16 预设切换进入 W10 既有撤销历史，撤销后恢复 recoil 与原烘焙',
  JSON.stringify({ undone, preset: afterUndo?.distancePreset, bake: Boolean(afterUndo?.bake) }));

const sidecar = docMod.extractSchedulingSidecar(keysSetup.host);
const sideEdge = sidecar.w10Combat?.edges?.[0];
ok(sideEdge?.distancePreset === 'recoil' && sideEdge?.distanceKeys?.length === 3,
  'W21W10D-17 sidecar 抽取保留 distancePreset/distanceKeys');
const docSrc = fs.readFileSync(path.join(ROOT, 'js/interchange/project-document.mjs'), 'utf8');
ok(/edges\.push\(\{\s*\.\.\.edge,/.test(docSrc)
  && docSrc.includes('normalizeCombatState(sidecar.w10Combat)')
  && docSrc.includes('normalizeCombatState({ bridges, edges })'),
  'W21W10D-18 工程 sidecar 重映射按 ...edge 展开并经 normalizeCombatState 往返，新增距离字段不丢');

const beforeState = clone(svc.getCombatState(keysSetup.host));
beforeState.edges[0].distancePreset = 'single';
delete beforeState.edges[0].distanceKeys;
const delta = deltaMod.captureW10EntityDelta(
  { tracks: clone(keysSetup.host.tracks), combat: beforeState },
  { tracks: clone(keysSetup.host.tracks), combat: clone(svc.getCombatState(keysSetup.host)) },
);
const deltaEdge = delta.combat?.after?.edges?.[0];
ok(delta.combat && deltaEdge?.distancePreset === 'recoil' && deltaEdge?.distanceKeys?.length === 3,
  'W21W10D-19 W10 命令增量捕获动态距离字段（撤销/重做可恢复）', JSON.stringify(deltaEdge));
const applyHost = { tracks: clone(keysSetup.host.tracks), _w10Combat: clone(beforeState) };
const applied = deltaMod.applyW10EntityDelta(applyHost, delta, 'after');
ok(applied.ok && applyHost._w10Combat.edges[0].distancePreset === 'recoil'
  && applyHost._w10Combat.edges[0].distanceKeys?.length === 3,
  'W21W10D-20 applyW10EntityDelta 应用后 edge 恢复预设与距离键');
const moved = svc.moveCombatEndpointTrack(keysSetup.host, keysSetup.edge.defenseNodeId, 'C');
// 简化 host 没有 C 轨，这里只验证拒绝时无副作用；真实移动由既有换轴判据覆盖。
const movedEdge = svc.getCombatState(keysSetup.host).edges[0];
ok(!moved.ok && movedEdge.distancePreset === 'recoil' && movedEdge.distanceKeys?.length === 3,
  'W21W10D-21 换轴失败/拒绝时动态距离字段保持原样（换轴本身不改 edge 字段）',
  JSON.stringify({ moved, preset: movedEdge.distancePreset }));

// E. UI
const panelHtml = ui.renderPanelHtml(keysSetup.host, {
  attacks: [{ type: 'thrust_step', label: '突刺', duration: 1.4 }],
  defenses: [{ type: 'sword_parry', label: '剑格挡', duration: 2.5 }],
}, { distancePreset: 'hold' });
ok(!panelHtml.includes('id="w10DistancePreset"')
  && panelHtml.includes('data-w10-edge-preset') && panelHtml.includes('自定义距离键 3 点'),
  'W21W10D-22 旧创建预设下拉已下线，选中配对行仍渲染行内预设下拉与自定义距离键摘要');
const presetMod = await imp('js/w10-pair-presets.mjs');
const presetControls = ui.renderPresetCardControlsHtml(presetMod.resolveCardPreset('thrust_step'));
const menuHtml = ui.renderCardMenuHtml(keysSetup.host, {
  attacks: [{ type: 'thrust_step', label: '突刺', duration: 1.4 }],
  defenses: [{ type: 'sword_parry', label: '剑格挡', duration: 2.5 }],
}, 'thrust_step', 'attack');
ok(menuHtml.includes('旧二级菜单已下线') && presetControls.includes('data-w10-card-preset="1"'),
  'W21W10D-23 旧二级菜单已退役，武器攻/防卡改由后台预设卡直拖双块；互动距离预设保留在配对行内');
const formHost = createHost(2.4);
const created = ui.createPairFromForm(formHost, {
  attackType: 'thrust_step', defenseType: 'sword_parry', attackTrackId: 'A', defenseTrackId: 'B',
  contactAt: 2, distancePreset: 'hold',
});
ok(created.ok && created.edges[0].distancePreset === 'hold'
  && ui.collectBridgeRows(formHost)[0]?.distancePreset === 'hold',
  'W21W10D-24 表单创建链传递 distancePreset，行模型透出 hold');
ok(ui.describeW10Failure({ ok: false, code: 'w10-distance-preset-invalid' }).includes('预设'),
  'W21W10D-25 UI 对非法距离预设给出可读中文提示');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);