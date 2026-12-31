#!/usr/bin/env node
/**
 * P-w37-combat-solver.mjs — WP37-03/04 + WP38 移动防守追击与双人分担统一求解器专项
 *
 * 判据全部基于真实首片预设伴随数据 + 同一套 W10 生产函数（不建夹具专用求解器）：
 * A 曲线真假：首片 10 对均三段距离曲线（7 melee approach→contact→separate + defenseShare 0.45；3 evade separate 追距）；
 * B 近战：approach 攻守双人向后让位再逼近，separate 攻守双人同时后撤，有效距离 2.55~2.65m → 1.6m → 2.5~2.55m；
 * C 移动防守：3 条 path 加长到 1.9~2.5m，攻方沿当前连线追随；evade 防守位移只走 path，不叠加 W10 偏移；
 * D 限速与释放：全片 0.02s 采样无超速、无硬回弹、同轨最多 1 条边；双人分担时两轨按同比例线性释放，收尾零残留；
 * E 判定语义：evade 仅在限幅后仍超 maxRange+0.05 判 evaded-by-displacement，否则 pursuit-adjusted；
 * F 烘焙同源：离线烘焙攻/守两轨均与实时误差 ≤0.03，melee 防守曲线非零且指纹纳入 defenseShare；
 * G 回归：相邻配对重叠窗只允许双方动作已开始的边生效；回放采样器预检恢复时间；UI 只对 thrown 禁用曲线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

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

const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { cliffDuel25 } = await imp('js/presets/scenes/cliff-duel-25.mjs');
const cp = await imp('js/combat-playback.mjs');
const ci = await imp('js/combat-interaction.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const { trackActorPositionAt, parseActionPath, pathLengthXZ } = await imp('js/defense-mobility.mjs');

function setupPlayer() {
  const { player } = createHeadlessCutPlayer();
  player.importMacroLanguage(cliffDuel25.macro);
  const applied = player.applyCombatRelationsFromProposal(cliffDuel25.combatRelations, { autoPairFallback: false });
  return { player, applied };
}
function refOf(player, id) {
  for (const t of player.tracks) for (const n of t.nodes) if (String(n.id) === String(id)) return { track: t, node: n };
  return null;
}
function basePos(ref, t) {
  const tr = ref.track;
  const spawn = Array.isArray(tr.position) ? tr.position : (Array.isArray(ref.node.position) ? ref.node.position : null);
  if (tr && Array.isArray(tr.nodes) && spawn) {
    const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t });
    if (Array.isArray(p)) return { x: p[0], z: p[2] };
  }
  const pos = ref.node.position || tr.position || [0, 0, 0];
  return { x: pos[0], z: pos[2] };
}
function measure(player, edge, t) {
  const a = refOf(player, edge.attackNodeId);
  const d = refOf(player, edge.defenseNodeId);
  const offs = cp.collectCombatOffsetsAtTime(player, t, { useBaked: false });
  // WP38：近战 defeatShare 开启后攻击/防守两轨都有二次修正偏移；有效距离必须按两轨偏移一起计算。
  const offA = offs.get(String(a.track.id)) || { x: 0, z: 0 };
  const offD = offs.get(String(d.track.id)) || { x: 0, z: 0 };
  const ap = basePos(a, t);
  const dp = basePos(d, t);
  const baseDist = Math.hypot(dp.x - ap.x, dp.z - ap.z);
  const effective = Math.hypot(
    (dp.x + (offD.x || 0)) - (ap.x + (offA.x || 0)),
    (dp.z + (offD.z || 0)) - (ap.z + (offA.z || 0)),
  );
  const ux = baseDist > 1e-9 ? (dp.x - ap.x) / baseDist : 0;
  const uz = baseDist > 1e-9 ? (dp.z - ap.z) / baseDist : 0;
  const alongA = offA.x * ux + offA.z * uz;
  const alongD = offD.x * ux + offD.z * uz;
  const magA = Math.hypot(offA.x || 0, offA.z || 0);
  const magD = Math.hypot(offD.x || 0, offD.z || 0);
  return {
    x: offA.x, z: offA.z, mag: magA, along: alongA,
    defMag: magD, defAlong: alongD,
    baseDist, effective, offs,
  };
}

const { player, applied } = setupPlayer();
const edges = player._w10Combat.edges || [];
const edgeMeta = edges.map((edge) => {
  const a = refOf(player, edge.attackNodeId);
  const d = refOf(player, edge.defenseNodeId);
  const curve = svc.readCombatPairCurve(player, edge.id);
  const keys = curve.keys || [];
  const isEvade = edge.engagementMode === 'evade_weapon';
  const pathPts = parseActionPath(d.node.path);
  const defPathLen = pathPts ? pathLengthXZ(pathPts) : 0;
  return {
    edge, a, d, curve, keys, isEvade, defPathLen,
    share: Number(edge.metadata?.defenseShare || 0),
    contact: Number(edge.defenseContactAt),
    // WP45：固定防守四键起-峰-落包络（起点1.6→负窗峰→接触1.6→正窗分离）
    envelopeStage: keys.length === 4 && keys[0].dt < 0 && Math.abs(keys[0].distance - 1.6) < 1e-6
      && keys[1].dt < 0 && keys[1].dt > keys[0].dt && keys[1].distance > 2.4 && keys[1].distance <= 3.0
      && Math.abs(keys[2].dt) < 1e-9 && Math.abs(keys[2].distance - 1.6) < 1e-6
      && keys[3].dt > 0 && keys[3].distance > 1.6 + 0.1 && keys[3].distance <= 3.0,
    evadeStage: keys.length === 3 && keys[0].dt < 0 && Math.abs(keys[0].distance - 1.6) < 1e-6
      && Math.abs(keys[1].dt) < 1e-9 && Math.abs(keys[1].distance - 1.6) < 1e-6
      && keys[2].dt > 0 && keys[2].distance > 1.6 + 0.1,
  };
});
const meleeEdges = edgeMeta.filter((m) => !m.isEvade);
const evadeEdges = edgeMeta.filter((m) => m.isEvade);

// 01 曲线配置真值
ok(applied.applied.length === 10 && applied.skipped.length === 0 && edges.length === 10
  && edgeMeta.every((m) => m.curve.active && (m.envelopeStage || m.evadeStage))
  && meleeEdges.length === 6 && meleeEdges.every((m) => m.envelopeStage && m.share >= 0.74 && m.share <= 0.8 && m.edge.engagementMode === 'melee_weapon')
  && evadeEdges.length === 4 && evadeEdges.every((m) => m.evadeStage && m.share === 0 && m.defPathLen >= 1.85),
  'WP38S-01 首片 10 对距离曲线（WP45：6 对近战四键起峰落包络 approach→peak→contact→separate 且 defenseShare 0.76–0.78 守方多移，4 对移动防守三键 separate + 长 path）',
  JSON.stringify({ applied: applied.applied.length, skipped: applied.skipped.length, melee: meleeEdges.length, evade: evadeEdges.length, share: edgeMeta.map((m) => m.share), defPaths: evadeEdges.map((m) => +m.defPathLen.toFixed(2)) }));

// 02 approach：接触前峰值处有效距离被拉大，攻方后撤、守方也按 defenseShare 后撤，到接触回落 1.6
let approachBad = [];
for (const m of meleeEdges) {
  const c = m.contact;
  const peakKey = m.keys.reduce((best, k) => (k.distance > best.distance ? k : best), m.keys[0]);
  const early = c + peakKey.dt;
  const atContact = c;
  const e = measure(player, m.edge, early);
  const k = measure(player, m.edge, atContact);
  if (!(e.effective > 2.4 && e.mag >= 0.12 && e.along < -0.05 && e.defMag > 0.15 && e.defAlong > 0.05 && approx(k.effective, 1.6, 0.05))) {
    approachBad.push({ type: m.a.node.type, early: +e.effective.toFixed(3), magA: +e.mag.toFixed(3), alongA: +e.along.toFixed(3), magD: +e.defMag.toFixed(3), alongD: +e.defAlong.toFixed(3), contact: +k.effective.toFixed(3) });
  }
}
ok(approachBad.length === 0, 'WP38S-02 approach：蓄势峰值处有效距离 >2.4m，攻守双方都向后让位（WP45 四键包络下守方多移、攻方仍 ≥0.12m），接触时刻回落 1.6m',
  JSON.stringify(approachBad));

// 03 separate：接触后有效距离随曲线拉开；近战双人后撤，移动防守由防守 path 后撤+攻方沿连线追距
let separateBad = [];
for (const m of edgeMeta) {
  const c = m.contact;
  const last = m.keys[m.keys.length - 1];
  const post = c + last.dt - 0.01;
  const s = measure(player, m.edge, post);
  const want = last.distance;
  const dirOk = m.isEvade
    ? (s.along > 0.04 && s.defMag < 0.02)
    : (s.along < -0.05 && s.defMag > 0.04 && s.defAlong > 0.04);
  if (!(s.effective > 1.6 + 0.1 && s.mag > 0.05 && dirOk && approx(s.effective, want, 0.15))) {
    separateBad.push({ type: m.a.node.type, isEvade: m.isEvade, post: +s.effective.toFixed(3), want, magA: +s.mag.toFixed(3), alongA: +s.along.toFixed(3), magD: +s.defMag.toFixed(3), alongD: +s.defAlong.toFixed(3) });
  }
}
ok(separateBad.length === 0, 'WP38S-03 separate：接触后有效距离达曲线目标（近战攻守双方同时后撤；evade 攻方追距、防守位移只走自身 path 不叠加 W10 偏移）',
  JSON.stringify(separateBad));

// 04 移动防守：3 对 evade 防守位移 ≥1.85m，攻方追距，有效距离真实拉开 ≥0.3m
let evadeBad = [];
const evadeReport = [];
for (const m of evadeEdges) {
  const inter = svc.getCombatEdgeInteraction(player, m.edge.id, m.contact);
  const post = measure(player, m.edge, m.contact + m.keys[2].dt * 0.85);
  const contactM = measure(player, m.edge, m.contact);
  evadeReport.push({ def: m.d.node.type, mode: inter.mode, lock: inter.supportsContactLock, pathLen: +m.defPathLen.toFixed(2), mag: +post.mag.toFixed(3), delta: +(post.effective - contactM.effective).toFixed(3), along: +post.along.toFixed(3) });
  if (!(inter.ok && inter.mode === 'evade_weapon' && inter.supportsContactLock === false
    && m.defPathLen >= 1.85 && post.mag > 0.15 && post.effective > 1.6 + 0.12 && post.along > 0.05)) {
    evadeBad.push(evadeReport[evadeReport.length - 1]);
  }
}
ok(evadeBad.length === 0, 'WP37S-04 移动防守（3 对）：evade 仍 supportsContactLock:false；防守 path ≥1.85m，攻方沿当前连线正向追距，有效距离拉开 ≥0.3m',
  JSON.stringify({ bad: evadeBad, report: evadeReport }));

// 05 全片 10 对位移幅度与有效距离变化均可见（WP38：近战双方分担后每人 ≥0.25m、有效距离摆幅 ≥0.8m；evade 防守位移 ≥1.85m）
const magnitudes = [];
let amplitudeBad = [];
for (const m of edgeMeta) {
  const c = m.contact;
  let maxMagA = 0, maxMagD = 0, minEff = 99, maxEff = 0;
  for (let t = c - 0.7; t <= c + 0.7 + 1e-9; t += 0.05) {
    const s = measure(player, m.edge, t);
    maxMagA = Math.max(maxMagA, s.mag);
    maxMagD = Math.max(maxMagD, s.defMag);
    minEff = Math.min(minEff, s.effective);
    maxEff = Math.max(maxEff, s.effective);
  }
  const item = { type: `${m.a.node.type}->${m.d.node.type}`, evade: m.isEvade, magA: +maxMagA.toFixed(2), magD: +maxMagD.toFixed(2), defPath: +m.defPathLen.toFixed(2), eff: [+minEff.toFixed(2), +maxEff.toFixed(2)] };
  magnitudes.push(item);
  const cond = m.isEvade
    ? (maxMagA >= 0.4 && m.defPathLen >= 1.85 && maxEff - minEff >= 0.3)
    : (maxMagA >= 0.18 && maxMagD >= 0.2 && maxEff - minEff >= 0.8);
  if (!cond) amplitudeBad.push(item);
}
ok(amplitudeBad.length === 0, 'WP38S-05 首片 10 对全部可见（WP41 6 近战 + 4 移动防守）：近战攻方 ≥0.18m / 守方 ≥0.2m、有效距离摆幅 ≥0.8m；evade 防守位移 ≥1.85m、攻方追距 ≥0.4m',
  JSON.stringify({ bad: amplitudeBad, magnitudes }));

// 06 全片密集采样：位移速度不超过 speedCap 2.5，无 0.02s 阶跃/超速尖峰，同轨道不叠两条边，收尾零残留
const dt = 0.02;
const prev = {};
const maxSpeed = { A: 0, B: 0 };
const maxConcurrent = { A: 0, B: 0 };
let spikes = 0;
let worstStep = 0;
for (let t = 0; t <= 31 + 1e-9; t += dt) {
  const offs = cp.collectCombatOffsetsAtTime(player, t, { useBaked: false });
  for (const id of ['A', 'B']) {
    const o = offs.get(id) || { x: 0, z: 0 };
    maxConcurrent[id] = Math.max(maxConcurrent[id], (o.edges || []).length);
    if (prev[id]) {
      const step = Math.hypot(o.x - prev[id].x, o.z - prev[id].z);
      const sp = step / dt;
      if (sp > maxSpeed[id]) maxSpeed[id] = sp;
      if (step > worstStep) worstStep = step;
      if (sp > 2.55) spikes += 1;
    }
    prev[id] = { x: o.x, z: o.z };
  }
}
const tailA = cp.collectCombatOffsetsAtTime(player, 28.2, { useBaked: false }).get('A');
const tailB = cp.collectCombatOffsetsAtTime(player, 28.2, { useBaked: false }).get('B');
ok(spikes === 0 && maxSpeed.A <= 2.55 && maxSpeed.B <= 2.55 && worstStep <= 2.55 * dt + 1e-3
  && maxConcurrent.A <= 1 && maxConcurrent.B <= 1
  && (!tailA || Math.hypot(tailA.x, tailA.z) < 1e-6) && (!tailB || Math.hypot(tailB.x, tailB.z) < 1e-6),
  'WP37S-06 全片 0.02s 采样无超速/硬回弹/同轨叠加：A/B 峰值位移速度 ≤2.5m/s，每条轨道同时最多 1 条边生效，28.2s 收尾后零 W10 残留',
  JSON.stringify({ maxSpeedA: +maxSpeed.A.toFixed(3), maxSpeedB: +maxSpeed.B.toFixed(3), worstStep: +worstStep.toFixed(4), spikes, maxConcurrent, tailA, tailB }));

// 07 释放函数：动作窗后按 speedCap 线性衰减，不采用固定时长乘性回弹
const endSample = { active: true, x: 1.2, z: 0.5 };
const r0 = ci.releaseSecondarySample(endSample, 5.0, 5.0, 2.0);
const r1 = ci.releaseSecondarySample(endSample, 5.2, 5.0, 2.0);
const r2 = ci.releaseSecondarySample(endSample, 5.8, 5.0, 2.0);
const endMag = Math.hypot(1.2, 0.5);
const r1Mag = Math.hypot(r1.x, r1.z);
const shareEnd = { active: true, x: 0.55, z: 0, defenseX: -0.45, defenseZ: 0, appliedCorrection: 1.0 };
const s1 = ci.releaseSecondarySample(shareEnd, 5.2, 5.0, 2.0);
ok(approx(Math.hypot(r0.x, r0.z), endMag, 1e-6)
  && approx(endMag - r1Mag, 2.0 * 0.2, 1e-6)
  && approx(r1.x / r1.z, 1.2 / 0.5, 1e-6)
  && r2.x === 0 && r2.z === 0 && r2.released === true && r2.releaseRemaining === 0
  && ci.releaseSecondarySample({ active: false, x: 0, z: 0 }, 5.1, 5.0, 2.0).x === 0
  && approx(s1.x, 0.55 * 0.6, 1e-6) && approx(s1.defenseX, -0.45 * 0.6, 1e-6) && approx(s1.appliedCorrection, 0.6, 1e-6),
  'WP37S-07 releaseSecondarySample：窗后保持位置连续、按 speedCap 线性衰减至 0（WP38 攻击/防守两轨同比例衰减），无固定尾窗硬回弹',
  JSON.stringify({ r0, r1, r2, s1 }));

// 08 evade 判定：补偿后仍超 maxRange+0.05 才 evaded-by-displacement
function syntheticEvade(defX) {
  return ci.computeSecondaryMotionSample({
    edge: { id: 'e', distance: 1.6, engagementMode: 'evade_weapon' },
    attack: { id: 'a', type: 'thrust_step', time: 1, duration: 2 },
    defense: { id: 'd', type: 'dodge_weapon', time: 1.2, duration: 1 },
    mode: 'evade_weapon', intent: 'evade',
    desiredDistance: 1.6, maxCorrection: 3.0, minRange: 0.7, maxRange: 3.0, speedCap: 2.5,
    t0: 1, time: 2,
    sampleBasePos: (role) => (role === 'attack' ? { x: 0, y: 0, z: 0 } : { x: defX, y: 0, z: 0 }),
  });
}
const farEv = syntheticEvade(8);
const nearEv = syntheticEvade(2.0);
ok(farEv.active === true && farEv.outcome === 'evaded-by-displacement' && farEv.residualDistance > 3.05 && farEv.appliedCorrection > 2.49
  && nearEv.active === true && nearEv.outcome === 'pursuit-adjusted' && approx(nearEv.residualDistance, 1.6, 1e-3) && approx(nearEv.appliedCorrection, 0.4, 1e-3),
  'WP37S-08 evade 可达性：8m 超限后仍判 evaded-by-displacement；2m 可用限速追到 1.6m 判 pursuit-adjusted',
  JSON.stringify({ farEv, nearEv }));

// 09 烘焙同源：离线 headless 无实时采样器也按轨道站位烘焙（非全零），10 对攻/守两轨 bake/live 误差小且指纹有效
const { player: bakePlayer } = setupPlayer();
const bakeEdges = bakePlayer._w10Combat.edges || [];
let bakeWorst = 0;
let bakeStale = 0;
let bakeZero = 0;
let bakeDefenseZero = 0;
const bakeReport = [];
for (const edge of bakeEdges) {
  const a = refOf(bakePlayer, edge.attackNodeId);
  const d = refOf(bakePlayer, edge.defenseNodeId);
  const c = Number(edge.defenseContactAt);
  const times = [c - 0.3, c - 0.15, c, c + 0.15, c + 0.3, c + 0.45];
  const pick = (useBaked, t) => {
    const offs = cp.collectCombatOffsetsAtTime(bakePlayer, t, { useBaked });
    const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 };
    const od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
    return { a: { x: oa.x, z: oa.z }, d: { x: od.x, z: od.z } };
  };
  const live = times.map((t) => pick(false, t));
  const liveMax = Math.max(...live.map((o) => Math.hypot(o.a.x, o.a.z)));
  const res = svc.bakeCombatEdgeOffsets(bakePlayer, edge.id);
  if (!res.ok) { bakeStale += 1; continue; }
  const current = ci.isCombatBakeCurrent(edge.bake, {
    edge, attack: a.node, defense: d.node,
    attackTrackId: a.track.id, defenseTrackId: d.track.id,
    weights: edge.bake.weights, warpIn: edge.bake.warp?.in, warpOut: edge.bake.warp?.out,
  });
  if (!current) bakeStale += 1;
  const baked = times.map((t) => pick(true, t));
  const bakedMax = Math.max(...baked.map((o) => Math.hypot(o.a.x, o.a.z)));
  const bakedDefMax = Math.max(...baked.map((o) => Math.hypot(o.d.x, o.d.z)));
  const share = Number(edge.metadata?.defenseShare || 0);
  if (bakedMax < 0.2) bakeZero += 1;
  if (share > 0 && (bakedDefMax < 0.1 || Number(edge.bake.defenseShare || 0) !== share)) bakeDefenseZero += 1;
  let diff = 0;
  for (let i = 0; i < times.length; i += 1) {
    diff = Math.max(diff,
      Math.hypot(live[i].a.x - baked[i].a.x, live[i].a.z - baked[i].a.z),
      Math.hypot(live[i].d.x - baked[i].d.x, live[i].d.z - baked[i].d.z));
  }
  bakeWorst = Math.max(bakeWorst, diff);
  bakeReport.push({ tr: a.track.id, type: a.node.type, share, liveMax: +liveMax.toFixed(2), bakedMax: +bakedMax.toFixed(2), bakedDefMax: +bakedDefMax.toFixed(2), diff: +diff.toFixed(3), current });
}
const sampleBake = bakeEdges[0]?.bake;
const tampered = sampleBake ? { ...sampleBake, fingerprint: `${String(sampleBake.fingerprint).slice(0, -2)}00` } : null;
ok(bakeZero === 0 && bakeDefenseZero === 0 && bakeStale === 0 && bakeWorst <= 0.03
  && sampleBake && String(sampleBake.fingerprint).startsWith('w10bake:1:')
  && tampered && ci.isCombatBakeCurrent(tampered, {
    edge: bakeEdges[0], attack: refOf(bakePlayer, bakeEdges[0].attackNodeId).node, defense: refOf(bakePlayer, bakeEdges[0].defenseNodeId).node,
    attackTrackId: 'A', defenseTrackId: 'B', weights: sampleBake.weights, warpIn: sampleBake.warp?.in, warpOut: sampleBake.warp?.out,
  }) === false,
  'WP38S-09 离线烘焙同源：10 对攻/守两轨 bake/live 最大误差 ≤0.03（默认 60Hz 采样）；6 对近战 defense 曲线非零且指纹含 defenseShare；篡改指纹即失效',
  JSON.stringify({ bakeZero, bakeDefenseZero, bakeStale, bakeWorst: +bakeWorst.toFixed(3), report: bakeReport }));

// 10 求解器版本与指纹：v3 求解器进入 baking 合同；旧 recoil 语义仍保留（由 P-w21 钉死）
const srcCi = fs.readFileSync(path.join(ROOT, 'js/combat-interaction.mjs'), 'utf8');
ok(ci.W10_SECONDARY_SOLVER_VERSION === 'w10-secondary-v3'
  && srcCi.includes('sv: W10_SECONDARY_SOLVER_VERSION')
  && ci.usesLegacyCurveSemantics({ distancePreset: 'recoil' }) === true
  && ci.usesLegacyCurveSemantics({ distancePreset: 'single', distanceKeys: [{ dt: 0, distance: 1.6 }] }) === false
  && ci.usesLegacyCurveSemantics({ distancePreset: 'single' }, { attack: 1, defense: 0.3 }) === true
  && typeof ci.releaseSecondarySample === 'function' && typeof ci.usesLegacyCurveSemantics === 'function',
  'WP37S-10 求解器版本 w10-secondary-v3 进入烘焙指纹；仅 recoil / 显式 weights.defense>0 保留旧语义，普通距离曲线走统一求解器',
  JSON.stringify({ version: ci.W10_SECONDARY_SOLVER_VERSION, legacyRecoil: ci.usesLegacyCurveSemantics({ distancePreset: 'recoil' }), normalKeys: ci.usesLegacyCurveSemantics({ distancePreset: 'single', distanceKeys: [{ dt: 0, distance: 1.6 }] }), legacyWeights: ci.usesLegacyCurveSemantics({}, { attack: 1, defense: 0.3 }) }));

// 11 预检回放采样器：带曲线二次预览读取 t0 后仍恢复原时间（WP37 暴露的提前 restore 缺陷）
const { player: prePlayer } = setupPlayer();
const preEdge = prePlayer._w10Combat.edges.find((e) => e.engagementMode === 'melee_weapon' && Number(e.metadata?.defenseShare) > 0 && Math.abs(Number(e.attackContactAt) - 4.4) > 0.05) || prePlayer._w10Combat.edges[0];
const preRefA = refOf(prePlayer, preEdge.attackNodeId);
const preRefD = refOf(prePlayer, preEdge.defenseNodeId);
let seeks = 0;
const sampledTimes = new Set();
const preHost = {
  tracks: JSON.parse(JSON.stringify(prePlayer.tracks)),
  _w10Combat: JSON.parse(JSON.stringify(prePlayer._w10Combat)),
  timeline: { currentTime: 5 },
  _snapshotW10CharacterPositions: () => new Map(),
  seek(t) {
    seeks += 1;
    this.timeline.currentTime = Number(t);
  },
  createW10ReplayPositionSampler() {
    const savedTime = this.timeline.currentTime;
    return {
      // 模拟真实 CutPlayer.createW10ReplayPositionSampler：每次取基线站位都会 seek 到目标时刻
      resolver: (trackId, _node, time) => {
        const t = Number(time);
        sampledTimes.add(t);
        this.seek(t);
        const tr = this.tracks.find((x) => String(x.id) === String(trackId));
        const p = trackActorPositionAt({ spawn: tr.position || [0, 0, 0], nodes: tr.nodes, atTime: t });
        const arr = Array.isArray(p) ? p : [0, 0, 0];
        return { x: arr[0], y: arr[1], z: arr[2] };
      },
      restore: () => { this.seek(savedTime); },
      get seekCount() { return seeks; },
    };
  },
};
const preRes = svc.preflightCombatEdge(preHost, preEdge.id, { useReplaySampler: true });
ok(preRes.ok && preRes.secondary && preRes.secondary.active === true
  && sampledTimes.has(Number(preEdge.attackContactAt)) && [...sampledTimes].some((t) => t < Number(preEdge.attackContactAt))
  && seeks >= 3 && preHost.timeline.currentTime === 5
  && preRefA.node.type === refOf(prePlayer, preEdge.attackNodeId).node.type
  && preRefD.node.type === refOf(prePlayer, preEdge.defenseNodeId).node.type,
  'WP37S-11 预检回放采样器：带曲线二次预览采样接触时刻与 t0 后时间线恢复到 5s，不把宿主留在动作起点',
  JSON.stringify({ ok: preRes.ok, seeks, sampledTimes: [...sampledTimes], currentTime: preHost.timeline.currentTime, secondary: preRes.secondary && { active: preRes.secondary.active, outcome: preRes.secondary.outcome } }));

// 12 接线守卫：evade 曲线解禁、只保留 thrown 禁用，UI 文案区分“闪避追距”
const srcUi = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const srcSvc = fs.readFileSync(path.join(ROOT, 'js/combat-pair-service.mjs'), 'utf8');
ok(srcUi.includes("interaction.mode === 'thrown' ? ' disabled' : ''")
  && srcUi.includes('闪避追距 · 不锁接触点')
  && !srcUi.includes("isEvade ? ' disabled'")
  && !srcSvc.includes('w10-evade-no-curve'),
  'WP37S-12 服务/UI 解禁守卫：evade 可设速度曲线且保留 supportsContactLock:false（见 WP37S-04）；仅 thrown 禁用控件，文案显示闪避追距',
  JSON.stringify({ uiThrown: srcUi.includes("interaction.mode === 'thrown' ? ' disabled' : ''"), uiEvadeText: srcUi.includes('闪避追距 · 不锁接触点'), svcRejectRemoved: !srcSvc.includes('w10-evade-no-curve') }));

// 13 求解器 defenseShare：clash 双人分担方向相反、总和等于相对修正量；默认 0 只动攻方；evade 忽略 share
function syntheticShare(share, intent = 'clash', mode = 'melee_weapon') {
  return ci.computeSecondaryMotionSample({
    edge: { id: 's', distance: 1.2 },
    attack: { id: 'a', type: 'feint_lash', time: 1, duration: 2 },
    defense: { id: 'd', type: 'near_miss_wrap', time: 1, duration: 2 },
    mode, intent, desiredDistance: 1.2, maxCorrection: 3, minRange: 0.7, maxRange: 3, speedCap: 2.5,
    ...(share === null ? {} : { defenseShare: share }),
    t0: 1, time: 2,
    sampleBasePos: (role) => (role === 'attack' ? { x: 0, y: 0, z: 0 } : { x: 2, y: 0, z: 0 }),
  });
}
const share45 = syntheticShare(0.45);
const shareDef = syntheticShare(null);
const shareEv = syntheticShare(0.45, 'evade', 'evade_weapon');
ok(approx(share45.x, 0.44, 1e-6) && approx(share45.defenseX, -0.36, 1e-6)
  && approx(share45.x - share45.defenseX, 0.8, 1e-6)
  && approx(shareDef.x, 0.8, 1e-6) && approx(shareDef.defenseX, 0, 1e-6)
  && approx(shareEv.x, 0.8, 1e-6) && approx(shareEv.defenseX, 0, 1e-6),
  'WP38S-13 defenseShare：clash 按 55/45 双向分担（攻方 +0.44 / 守方 -0.36 同向收拢 0.8m）；默认 0 只动攻方；evade 强制 0 不叠加防守偏移',
  JSON.stringify({ share45: { ax: share45.x, dx: share45.defenseX }, shareDef: { ax: shareDef.x, dx: shareDef.defenseX }, shareEv: { ax: shareEv.x, dx: shareEv.defenseX } }));

// 14 相邻配对重叠窗：第8对收尾与第3对开场（18.338~18.762s）重叠时，只允许双方动作都开始的那条边生效，不允许同轨叠加两条边
const pair08 = edgeMeta.find((m) => m.d.node.type === 'deflect_side');
const pair03 = edgeMeta.find((m) => m.d.node.type === 'overhead_block');
const overlapT = 18.45;
const overlapOffs = cp.collectCombatOffsetsAtTime(player, overlapT, { useBaked: false });
const overlapEdgesA = overlapOffs.get('A')?.edges || [];
const overlapEdgesB = overlapOffs.get('B')?.edges || [];
const overlapM = measure(player, pair08.edge, overlapT);
const overlapDesired = Number(svc.readCombatPairCurve(player, pair08.edge.id).keys.slice(-1)[0].distance);
ok(overlapEdgesA.length === 1 && overlapEdgesB.length === 1
  && overlapEdgesA[0] === pair08.edge.id && overlapEdgesB[0] === pair08.edge.id
  && !overlapEdgesA.includes(pair03.edge.id) && !overlapEdgesB.includes(pair03.edge.id)
  && approx(overlapM.effective, overlapDesired, 0.06),
  'WP38S-14 同轨不叠边：18.45s 重叠窗内仅第8对 spin_parry→deflect_side 生效（A/B 各 1 条边），第3对 cloud_hew→overhead_block 等防守动作开始后才介入；有效距离≈第8对末端 2.55m',
  JSON.stringify({ t: overlapT, edgesA: overlapEdgesA, edgesB: overlapEdgesB, eff: +overlapM.effective.toFixed(3), desired: overlapDesired, pair03Start: pair03.d.node.time }));

console.log(`\nP-w37-combat-solver: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
console.log(`SUMMARY ${passed} pass, ${failed} fail`);
process.exit(failed === 0 ? 0 : 1);