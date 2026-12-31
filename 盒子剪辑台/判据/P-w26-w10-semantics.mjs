#!/usr/bin/env node
/**
 * P-w26-w10-semantics.mjs — WP26 武器攻防语义与交互修正
 *
 * A 朝向与局部根位移（局部 yaw 旋转 + setFacing 同步 + generic 自动面向 target）
 * B 攻防语义分型：clash 接触锁 / evade 闪避脱开位移（守方侧让+后撤，不拉攻击方）
 * C 配对态武器单一实体：守方假来袭道具过滤（blade/_incoming），单放保留
 * D 配对级距离档案：evade 模式读取/拒绝速度曲线，edge.metadata.w10EngagementOverride 生效
 * E 平均速度曲线：吃满可用动作重叠窗、峰值不越过档案 maxRange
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
const rootMotion = await imp('js/root-motion.mjs');

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) { passed += 1; console.log(`PASS ${label}`); }
  else { failed += 1; console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
}
const approx = (a, b, eps = 1e-3) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function createHost(distanceX = 2.4) {
  let seq = 0;
  return {
    tracks: [
      { id: 'A', label: 'A', position: [0, 0, 0], nodes: [] },
      { id: 'B', label: 'B', position: [distanceX, 0, 0], nodes: [] },
    ],
    cameraTrack: { nodes: [] },
    timeline: { currentTime: 2 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
    addNode(trackId, data, time) {
      const track = this.tracks.find((item) => item.id === trackId);
      if (!track) return null;
      const node = { id: `n${++seq}`, time: Number(time) || 0, ...data, characterId: trackId };
      track.nodes.push(node);
      return node;
    },
    invalidatePlaybackCache() {},
  };
}

function setupPair(options = {}) {
  const host = createHost(options.distanceX ?? 2.4);
  const pair = svc.applyCombatPair(host, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: options.attackType || 'thrust_step',
    defenseType: options.defenseType || 'sword_parry',
    contactAt: options.contactAt ?? 2,
    distance: options.distance ?? 1.6,
    distancePreset: 'single',
  });
  const edge = pair.edges?.[0];
  const nodes = host.tracks.flatMap((t) => t.nodes);
  return {
    host,
    pair,
    edge,
    attack: nodes.find((n) => n.id === edge?.attackNodeId),
    defense: nodes.find((n) => n.id === edge?.defenseNodeId),
  };
}

// A. 朝向 + 局部根位移
const rmLocal = rootMotion.addRootOffset({ x: 0, z: 0, yaw: 0 }, { x: 1, z: 0 }, { space: 'local', yaw: Math.PI / 2 });
const rmWorld = rootMotion.addRootOffset({ x: 0, z: 0, yaw: 0 }, { x: 1, z: 0 }, { space: 'world' });
const charsSrc = read('js/characters.js');
const actionSrc = read('js/actions/data-action.js');
const cineSrc = read('js/cinematic.js');
ok(approx(rmLocal.x, 0) && approx(rmLocal.z, -1) && approx(rmWorld.x, 1) && approx(rmWorld.z, 0)
  && /addRootOffset\([^)]*space:\s*'local',\s*yaw:/.test(charsSrc)
  && /applyRootToGroup\([^)]*space:\s*'local',\s*yaw:\s*Number\(ctx\.group\.rotation\.y\)/.test(actionSrc)
  && /char\.setFacing\(yaw\)|setFacing\(yaw\)/.test(charsSrc)
  && /lookAt\(action\.target|lookAt\(act\.target|characterMgr\.lookAt/.test(cineSrc),
  'W26-01 朝向与根位移：根位移按角色局部 yaw 旋转，setFacing/lookAt 同步朝向，generic 武器动作入 playWeaponAction 前自动面向 target',
  JSON.stringify({ rmLocal, rmWorld }));

// B. 攻防语义分型
const clash = prof.resolvePairEngagement('thrust_step', 'sword_parry');
const evade = prof.resolvePairEngagement('thrust_step', 'dodge_weapon');
const retreat = prof.resolvePairEngagement('thrust_step', 'retreat_dodge');
ok(clash.ok && clash.mode === 'melee_weapon' && clash.defenseIntent === 'clash'
  && clash.supportsContactLock === true && clash.weights.attack === 1 && clash.weights.defense === 0
  && evade.ok && evade.mode === 'evade_weapon' && evade.defenseIntent === 'evade'
  && evade.supportsContactLock === false && evade.evadeOffset?.lateral === 0.65 && evade.evadeOffset?.back === 0.1
  && evade.weights.attack === 0 && evade.weights.defense === 1
  && retreat.ok && retreat.mode === 'evade_weapon' && retreat.evadeOffset?.back === 0.65,
  'W26-02 分型真源：剑格挡/剑对剑=clash（接触锁、拉攻击方），闪避/退步/翻滚=evade（不锁接触、守方偏移）',
  JSON.stringify({ clash: { mode: clash.mode, intent: clash.defenseIntent, lock: clash.supportsContactLock }, evade }));

const evadePair = setupPair({ defenseType: 'dodge_weapon' });
const evadeContact = Number(evadePair.edge?.defenseContactAt ?? 2);
const diagEvade = [];
const offEvade = cp.collectCombatOffsetsAtTime(evadePair.host, evadeContact, { diagnostics: diagEvade });
const offA = offEvade.get('A');
const offB = offEvade.get('B');
const hasEvadeDiag = diagEvade.some((d) => d.code === 'w10-evade-displacement');
ok(evadePair.pair.ok && (!offA || (approx(offA.x, 0) && approx(offA.z, 0)))
  && offB && Math.abs(offB.z) > 0.4 && offB.x > 0.04 && hasEvadeDiag,
  'W26-03 播放态闪避：攻击方不被拉向中心，防守方按侧向 0.65m+后撤 0.1m 脱开，并输出 w10-evade-displacement 诊断',
  JSON.stringify({ offA, offB, diagEvade }));

// 对照：clash 仍走中心接触锁
const clashPair = setupPair({ defenseType: 'sword_parry' });
const clashContact = Number(clashPair.edge?.defenseContactAt ?? 2);
const offClash = cp.collectCombatOffsetsAtTime(clashPair.host, clashContact);
const clashA = offClash.get('A');
const clashB = offClash.get('B');
ok(clashPair.pair.ok && clashA && clashA.x > 0.7 && (!clashB || Math.abs(clashB.x) < 0.02),
  'W26-04 播放态对峙：仍按原权重只拉攻击方到接触距离（2.4→1.6，攻击方 +0.8m），防守方保持原位',
  JSON.stringify({ clashA, clashB }));

// C. 配对态单一武器实体
const cOk = prof.shouldSuppressPairedDefenseProp('blade', 'melee_weapon')
  && prof.shouldSuppressPairedDefenseProp('_incoming', 'melee_weapon')
  && prof.shouldSuppressPairedDefenseProp('_B_incoming', 'evade_weapon')
  && !prof.shouldSuppressPairedDefenseProp('blade', 'thrown')
  && !prof.shouldSuppressPairedDefenseProp('_B_sword', 'melee_weapon')
  && /isPairedDefensePropSuppressed/.test(read('js/cut-player.js'))
  && /isPairedDefensePropSuppressed\(action\.id, action\.key/.test(cineSrc);
ok(cOk,
  'W26-05 配对道具单一实体：近战/闪避配对抑制守方 blade/_incoming 假来袭道具（含 seek 重放时刻），投掷与守方自身武器 ensure 不误伤',
  JSON.stringify({ cOk }));

// D. 配对距离档案 + 闪避模式曲线（WP37-04：evade 同样允许相近/相离速度曲线，仍不锁接触点）
const dEvade = svc.getCombatEdgeInteraction(evadePair.host, evadePair.edge.id, evadeContact);
const dSet = svc.setCombatEdgeSpeedCurve(evadePair.host, evadePair.edge.id, { direction: 'approach', speed: 1.0 });
const pairOverride = prof.resolvePairEngagement('thrust_step', 'dodge_weapon', {
  metadata: { w10EngagementOverride: { contactDistance: 2.2, evadeOffset: { lateral: 0.9, back: 0.3 } } },
});
ok(dEvade.ok && dEvade.mode === 'evade_weapon' && dEvade.supportsContactLock === false
  && dEvade.evadeOffset?.lateral === 0.65
  && dSet.ok && dSet.active && dSet.direction === 'approach' && dSet.keys?.length === 2
  && dSet.supportsContactLock === false && dSet.mode === 'evade_weapon'
  && pairOverride.ok && pairOverride.contactDistance === 2.2
  && pairOverride.evadeOffset.lateral === 0.9 && pairOverride.patternId === 'thrust_step::dodge_weapon'
  && /metadata:\s*edge\.metadata/.test(read('js/combat-playback.mjs')),
  'W26-06 配对档案：getCombatEdgeInteraction 透出 mode/evadeOffset；WP37-04 起 evade 也可写相近/相离速度曲线且仍 supportsContactLock:false；edge 级覆盖档优先并进入播放',
  JSON.stringify({ dEvade, dSet, pairOverride: { contactDistance: pairOverride.contactDistance, evadeOffset: pairOverride.evadeOffset } }));

// E. 平均速度曲线语义：完整窗口 + maxRange 限幅
const ePair = setupPair({ defenseType: 'sword_parry' });
const eSet = svc.setCombatEdgeSpeedCurve(ePair.host, ePair.edge.id, { direction: 'approach', speed: 1.0 });
const ePeak = eSet.ok ? Math.max(...eSet.keys.map((k) => k.distance)) : 0;
const eBefore = eSet.window?.before ?? 0;
ok(eSet.ok && eSet.active && eBefore > 0.6
  && approx(eSet.peakDelta, eBefore, 1e-3)
  && ePeak <= 3.0 + 1e-4,
  'W26-07 速度曲线语义：相近使用完整可用重叠窗（不再固定 0.6s），峰值距离不超过近战档案 maxRange 3.0m',
  JSON.stringify({ eSet, ePeak, available: eSet.available }));

console.log(`\n${failed ? 'HAS FAILURE' : 'ALL PASS'}: ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);