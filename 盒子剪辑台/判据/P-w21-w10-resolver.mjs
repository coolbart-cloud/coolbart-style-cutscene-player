#!/usr/bin/env node
/**
 * P-w21-w10-resolver.mjs — WP21-W10-2 实时位置同源接入
 *
 * 覆盖：
 * A 统一 resolver 调用约定（单参对象 / 多参位置）
 * B 实时播放 applyCombatOffsetsToCharacters 读取 characterMgr 运行时 base 位置（不再用静态 node.position）
 * C seek 世代切换不撤销上一世代偏移，且仍以当前实时位置为基线
 * D cut-player 回放式采样器 createW10ReplayPositionSampler：seek 后撤 W10 叠加取 base、缓存、恢复原时间
 * E 预检 useReplaySampler 使用回放位置（与静态 node.position 结论不同）
 * F 烘焙在没有显式 resolver 时自动使用 host 回放采样器并恢复现场
 * G frame-render / cut-player / UI 接线守卫
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const prof = await imp('js/w10-engagement-profile.mjs');
const cp = await imp('js/combat-playback.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const ui = await imp('js/w10-combat-ui.mjs');
const { CutPlayer } = await imp('js/cut-player.js');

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
const approx = (a, b, eps = 1e-5) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

// A. resolver 约定
const objCalls = [];
const objResolver = ({ role, trackId, time }) => {
  objCalls.push([role, trackId, time]);
  return { x: 1, y: 0, z: 0 };
};
const posCalls = [];
const posResolver = (trackId, node, time, role) => {
  posCalls.push([trackId, node?.id, time, role]);
  return { x: 2, y: 0, z: 0 };
};
const rObj = prof.callPositionResolver(objResolver, { role: 'attack', trackId: 'A', node: { id: 'n1' }, time: 3 });
const rPos = prof.callPositionResolver(posResolver, { role: 'attack', trackId: 'A', node: { id: 'n1' }, time: 3 });
ok(rObj?.x === 1 && objCalls.length === 1 && JSON.stringify(objCalls[0]) === JSON.stringify(['attack', 'A', 3])
  && rPos?.x === 2 && posCalls.length === 1 && JSON.stringify(posCalls[0]) === JSON.stringify(['A', 'n1', 3, 'attack']),
  'W21W10R-01 callPositionResolver 同时支持历史对象式与位置式 resolver', JSON.stringify({ objCalls, posCalls }));

// B. 实时播放从 characterMgr 读取 base 位置
function makePlaybackHost() {
  return {
    tracks: [
      { id: 'A', nodes: [{ id: 'a', type: 'thrust_step', characterId: 'A', time: 1, duration: 5, position: [0, 0, 0] }] },
      { id: 'B', nodes: [{ id: 'd', type: 'overhead_block', characterId: 'B', time: 0.95, duration: 5, position: [0, 0, 0] }] },
    ],
    _w10Combat: {
      schema: 'voxel.w10-combat-interaction/v1',
      bridges: [{ id: 'w10-bridge:d', defenseNodeId: 'd', attackNodeIds: ['a'] }],
      edges: [{ id: 'w10-edge:a:d', bridgeId: 'w10-bridge:d', attackNodeId: 'a', defenseNodeId: 'd', distance: 1.6 }],
    },
  };
}
const hostB = makePlaybackHost();
const chars = new Map([
  ['A', { group: { position: { x: 2, y: 0, z: 0 } } }],
  ['B', { group: { position: { x: -2, y: 0, z: 0 } } }],
]);
const characterManager = { get: (id) => chars.get(id) || null };
const previous = new Map();
const seekState = { value: null };
const applied = cp.applyCombatOffsetsToCharacters({
  host: hostB,
  time: 4.2,
  characterManager,
  previous,
  seekGen: 1,
  lastSeekGen: seekState,
});
ok(applied.get('A') && approx(applied.get('A').x, -2.4, 1e-3)
  && approx(chars.get('A').group.position.x, -0.4, 1e-3)
  && approx(chars.get('B').group.position.x, -2, 1e-3)
  && hostB.tracks[0].nodes[0].position[0] === 0 && hostB.tracks[1].nodes[0].position[0] === 0,
  'W21W10R-02 实时播放读 characterMgr 位置完成 4m→1.6m 对齐，且不回写 node.position',
  JSON.stringify({ applied: applied.get('A'), charA: chars.get('A').group.position.x }));

cp.restoreCombatOffsets(characterManager, previous);
ok(approx(chars.get('A').group.position.x, 2, 1e-3),
  'W21W10R-03 帧前撤销恢复到 characterMgr 的实时动作基线 2');

// C. seek 世代切换不撤旧偏移
chars.get('A').group.position.x = 2;
previous.set('A', { x: -2.4, z: 0 });
cp.applyCombatOffsetsToCharacters({
  host: hostB,
  time: 4.2,
  characterManager,
  previous,
  seekGen: 2,
  lastSeekGen: seekState,
});
ok(approx(chars.get('A').group.position.x, -0.4, 1e-3),
  'W21W10R-04 seek 世代变化时不撤上一世代偏移，直接以当前 base 2 重新求解');

// D. cut-player 回放采样器（真实 CutPlayer 方法 + 桩 seek）
CutPlayer.prototype._init = function () {};
const player = new CutPlayer({ clientWidth: 800, clientHeight: 600 });
player.timeline = { currentTime: 5 };
player._w10AppliedOffsets = new Map();
player.characterMgr = {
  characters: new Map([
    ['A', { group: { position: { x: 0, y: 0, z: 0 } } }],
    ['B', { group: { position: { x: 0, y: 0, z: 0 } } }],
  ]),
  get(id) { return this.characters.get(id) || null; },
};
const seekLog = [];
player.seek = function fakeSeek(time) {
  seekLog.push(time);
  this.timeline.currentTime = time;
  // 模拟真实 seek：先在 base 位置，再落一次 W10 叠加（A 需要 -2.4）
  const a = this.characterMgr.characters.get('A').group.position;
  const b = this.characterMgr.characters.get('B').group.position;
  a.x = time; a.z = 0;
  b.x = time + 4; b.z = 0;
  this._w10AppliedOffsets = new Map([['A', { x: -2.4, z: 0 }]]);
  a.x += -2.4;
};
const sampler = player.createW10ReplayPositionSampler();
ok(sampler && typeof sampler.resolver === 'function' && sampler.savedTime === 5,
  'W21W10R-05 CutPlayer.createW10ReplayPositionSampler 可创建并记录原时间');
const snap2 = sampler.sampleAt(2);
const snap2Again = sampler.sampleAt(2);
ok(seekLog.length === 1 && seekLog[0] === 2
  && approx(snap2.get('A').x, 2, 1e-6) && approx(snap2.get('B').x, 6, 1e-6)
  && snap2Again === snap2
  && sampler.seekCount === 1,
  'W21W10R-06 采样 seek 后撤销 W10 叠加得到 base 位置，同一时间点命中缓存不重复 seek',
  JSON.stringify({ seekLog, A: snap2.get('A'), B: snap2.get('B') }));
const resolvedA = prof.callPositionResolver(sampler.resolver, { role: 'attack', trackId: 'A', node: null, time: 2 });
ok(resolvedA && approx(resolvedA.x, 2, 1e-6),
  'W21W10R-07 位置式 resolver 可直接被内核按 trackId 读取回放位置', JSON.stringify(resolvedA));
sampler.restore();
ok(resolvedA && player.timeline.currentTime === 5 && seekLog[seekLog.length - 1] === 5,
  'W21W10R-08 采样结束恢复原时间 5s 并重新落位',
  JSON.stringify({ currentTime: player.timeline.currentTime, seekLog }));

// E. 预检使用回放采样器
const probeHost = {
  tracks: [
    { id: 'A', position: [0, 0, 0], nodes: [{ id: 'a', type: 'thrust_step', time: 1, duration: 5 }] },
    { id: 'B', position: [2.4, 0, 0], nodes: [{ id: 'd', type: 'sword_parry', time: 1, duration: 2.5 }] },
  ],
  _w10Combat: {
    schema: 'voxel.w10-combat-interaction/v1',
    bridges: [{ id: 'w10-bridge:d', defenseNodeId: 'd', attackNodeIds: ['a'] }],
    edges: [{
      id: 'w10-edge:a:d', bridgeId: 'w10-bridge:d', attackNodeId: 'a', defenseNodeId: 'd',
      distance: 1.6, attackContactAt: 2, defenseContactAt: 2,
      engagementMode: 'melee_weapon', profileId: 'melee_weapon',
    }],
  },
  timeline: { currentTime: 5 },
  _w10AppliedOffsets: new Map(),
  characterMgr: {
    characters: new Map([
      ['A', { group: { position: { x: 0, y: 0, z: 0 } } }],
      ['B', { group: { position: { x: 0, y: 0, z: 0 } } }],
    ]),
    get(id) { return this.characters.get(id) || null; },
  },
};
probeHost.seek = function probeSeek(time) {
  this.timeline.currentTime = time;
  // 模拟运行时回放：A 在 x=0，B 在 x=8（与静态 track.position 2.4 不同）
  this.characterMgr.characters.get('A').group.position.x = 0;
  this.characterMgr.characters.get('B').group.position.x = 8;
  this._w10AppliedOffsets = new Map();
};
probeHost._snapshotW10CharacterPositions = player._snapshotW10CharacterPositions;
probeHost.createW10ReplayPositionSampler = player.createW10ReplayPositionSampler.bind(probeHost);
const staticPre = svc.preflightCombatEdge(probeHost, 'w10-edge:a:d');
const replayPre = svc.preflightCombatEdge(probeHost, 'w10-edge:a:d', { useReplaySampler: true });
ok(staticPre.positionBasis === 'static' && approx(staticPre.baseDistance, 2.4, 1e-3) && staticPre.status === 'ok'
  && replayPre.positionBasis === 'replay' && approx(replayPre.baseDistance, 8, 1e-3)
  && replayPre.status === 'out-of-range' && replayPre.warning?.code === 'w10-out-of-range'
  && probeHost.timeline.currentTime === 5,
  'W21W10R-09 预检 useReplaySampler 读取实时回放位置（8m out-of-range），静态 fallback 仍可用并恢复时间',
  JSON.stringify({ staticPre: { basis: staticPre.positionBasis, base: staticPre.baseDistance, status: staticPre.status }, replayPre: { basis: replayPre.positionBasis, base: replayPre.baseDistance, status: replayPre.status } }));

// F. 烘焙自动使用 host 采样器并恢复
let bakeRestoreCalled = false;
let bakeSampleCount = 0;
const bakeHost = {
  tracks: probeHost.tracks,
  _w10Combat: JSON.parse(JSON.stringify(probeHost._w10Combat)),
  timeline: { currentTime: 5 },
  createW10ReplayPositionSampler() {
    return {
      resolver: (trackId, node, time) => {
        bakeSampleCount += 1;
        // 接触时 base 距离 8：A=0，B=8（烘焙窗内恒定）
        return trackId === 'A' ? { x: 0, y: 0, z: 0 } : { x: 8, y: 0, z: 0 };
      },
      restore() { bakeRestoreCalled = true; },
    };
  },
};
const bakeRes = svc.bakeCombatEdgeOffsets(bakeHost, 'w10-edge:a:d');
const maxBakeOffset = Math.max(...(bakeRes.bake?.curves?.attack || []).map((k) => Math.hypot(k.x, k.z)));
ok(bakeRes.ok && bakeSampleCount > 0 && bakeRestoreCalled
  && maxBakeOffset <= prof.W10_ENGAGEMENT_BASE.melee_weapon.maxCorrection + 1e-3
  && bakeRes.diagnostics?.limitedSampleCount > 0,
  'W21W10R-10 烘焙默认走 host 回放采样器，结束后恢复现场并限幅',
  JSON.stringify({ ok: bakeRes.ok, bakeSampleCount, bakeRestoreCalled, maxBakeOffset, diagnostics: bakeRes.diagnostics }));

// G. 接线守卫
const cutSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
const frameSrc = fs.readFileSync(path.join(ROOT, 'js/frame-render.js'), 'utf8');
const playbackSrc = fs.readFileSync(path.join(ROOT, 'js/combat-playback.mjs'), 'utf8');
const uiSrc = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(cutSrc.includes('createW10ReplayPositionSampler()') && cutSrc.includes('_snapshotW10CharacterPositions()')
  && frameSrc.includes('w10PositionResolver') && frameSrc.includes('collectCombatOffsetsAtTime(player, t, { positionResolver: w10PositionResolver })')
  && playbackSrc.includes("characterManager.get(trackId)")
  && uiSrc.includes('bakeCombatEdgeOffsets(host, edgeId, options)')
  && !/\btrackPositionAt\s*\([^)]*\)\s*\{/.test(cutSrc)
  && !fs.existsSync(path.join(ROOT, 'js/combat-position.js')),
  'W21W10R-11 实时播放/离线取帧/烘焙/UI 均已接入同一运行时位置源，未新建位置采样引擎');

// H. 面板桥表预检必须走回放同源采样（否则导入时在有 walk 走位的情况下仍按静态出生点误报超范围）
const uiRows = ui.collectBridgeRows(probeHost);
const uiRow = uiRows.find((r) => r.edgeId === 'w10-edge:a:d');
ok(uiRow && uiRow.feasibility?.positionBasis === 'replay' && approx(uiRow.feasibility.baseDistance, 8, 1e-3)
  && uiRow.feasibility.status === 'out-of-range' && probeHost.timeline.currentTime === 5,
  'W21W10R-12 collectBridgeRows 面板预检走回放采样器（positionBasis=replay）并恢复现场时间',
  JSON.stringify({ row: uiRow && { basis: uiRow.feasibility?.positionBasis, base: uiRow.feasibility?.baseDistance, status: uiRow.feasibility?.status }, currentTime: probeHost.timeline.currentTime }));

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);