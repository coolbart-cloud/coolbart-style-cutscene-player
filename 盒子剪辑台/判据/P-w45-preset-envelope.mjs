#!/usr/bin/env node
/**
 * P-w45-preset-envelope.mjs — WP45 四键“起-峰-落”距离包络与读回修复
 *
 * 校验：
 * 1) buildPairDualAxisCurve({approachEnvelope:true}) 生成四键包络，峰值按 speedCap×before×peakFrac 可达预算求值并可封顶；
 *    默认不开启时仍保持 WP43 双轴三键输出（不破坏既有调用）。
 * 2) 三预设固定防守关系为四键包络，移动防守保持三键分离。
 * 3) readCombatPairCurve 对四键包络正确读回 direction=approach+separate 与 axes.approach/separate 同时 active（修掉误读为 separate 的缺陷）。
 * 4) 真实 headless 播放态下，三预设固定防守接触前重叠窗内实测有效距离全程跟踪期望曲线（最大误差 <0.08m），
 *    不再出现 WP44 三键直线被 speedCap 预算拖慢导致的“前段爬升、收拢只占后半窗”。
 */
import { pathToFileURL } from 'node:url';
const R = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台/';
const { buildPairDualAxisCurve, desiredDistanceAt } = await import(pathToFileURL(R + 'js/w10-engagement-profile.mjs').href);
const { collectCombatOffsetsAtTime, resolveNodeCombatTiming } = await import(pathToFileURL(R + 'js/combat-playback.mjs').href);
const { trackActorPositionAt } = await import(pathToFileURL(R + 'js/defense-mobility.mjs').href);
const svc = await import(pathToFileURL(R + 'js/combat-pair-service.mjs').href);
const { createHeadlessCutPlayer } = await import(pathToFileURL(R + 'lib/headless-cut-player.mjs').href);

let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail); } };
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - Number(b)) <= eps;
const isMoveDef = (action) => /^(?:dodge_weapon|retreat_dodge|roll_out)$/.test(String(action || ''));

// 1) 构建器：四键包络 + 可达峰值 + 默认不变
{
  const env = buildPairDualAxisCurve({ baseDistance: 1.6, approachSpeed: 3, separateSpeed: 2, before: 0.8, after: 0.4, approachEnvelope: true, speedCap: 2.5, peakFrac: 0.5, maxPeakDelta: 1.1 });
  ok('WP45 构建器四键包络：起1.6→窗中峰(2.5×0.8×0.5=+1.0)→接触1.6→正窗分离',
    env.ok && env.active && env.keys.length === 4
      && approx(env.keys[0].dt, -0.8) && approx(env.keys[0].distance, 1.6)
      && approx(env.keys[1].dt, -0.4) && approx(env.keys[1].distance, 2.6)
      && approx(env.keys[2].dt, 0) && approx(env.keys[2].distance, 1.6)
      && approx(env.keys[3].dt, 0.4) && approx(env.keys[3].distance, 2.4),
    JSON.stringify(env.keys));
  const short = buildPairDualAxisCurve({ baseDistance: 1.6, approachSpeed: 3, before: 0.1, approachEnvelope: true, speedCap: 2.5, peakFrac: 0.5, maxPeakDelta: 1.1 });
  ok('WP45 构建器短窗不虚增峰值：单相近轴 3 键（起-峰-落），peakDelta=2.5×0.1×0.5=0.125', short.keys.length === 3 && approx(short.keys[1].distance, 1.725) && approx(short.keys[1].dt, -0.05) && approx(short.keys[2].dt, 0), JSON.stringify(short.keys));
  const cap = buildPairDualAxisCurve({ baseDistance: 1.6, approachSpeed: 3, before: 1.25, approachEnvelope: true, speedCap: 2.5, peakFrac: 0.5, maxPeakDelta: 1.1 });
  ok('WP45 构建器峰封顶：长窗峰值不超 maxPeakDelta=1.1（2.7m）', cap.keys.length === 3 && approx(cap.keys[1].distance, 2.7) && approx(cap.keys[1].dt, -0.625) && approx(cap.keys[2].dt, 0), JSON.stringify(cap.keys));
  const plain = buildPairDualAxisCurve({ baseDistance: 1.6, approachSpeed: 0.8, separateSpeed: 1.0, before: 1.2, after: 1.5 });
  ok('WP45 兼容：未开启 approachEnvelope 时默认双轴仍为三键（WP43 合同不变）', plain.keys.length === 3 && approx(plain.keys[0].distance, 2.56), JSON.stringify(plain.keys));
  const edge = { distance: 1.6, distancePreset: 'single', distanceKeys: env.keys };
  ok('WP45 desiredDistanceAt 可消费四键包络：负窗上升段/峰/接触/正窗分离段均线性插值',
    approx(desiredDistanceAt(edge, 1.4, { contactAt: 2 }), 2.1) && approx(desiredDistanceAt(edge, 1.6, { contactAt: 2 }), 2.6)
      && approx(desiredDistanceAt(edge, 2.0, { contactAt: 2 }), 1.6) && approx(desiredDistanceAt(edge, 2.2, { contactAt: 2 }), 2.0),
    JSON.stringify([desiredDistanceAt(edge, 1.4, { contactAt: 2 }), desiredDistanceAt(edge, 2.2, { contactAt: 2 })]));
}

// 2) 三预设四键形态、读回修复、真实播放态跟踪误差
const PRESETS = [
  ['A', 'cliff-duel-25.mjs', 6, 4],
  ['B', 'arena-finale-30.mjs', 6, 4],
  ['C', 'corridor-ambush-35.mjs', 8, 4],
];
for (const [L, file, nMelee, nEvade] of PRESETS) {
  const preset = (await import(pathToFileURL(R + 'js/presets/scenes/' + file).href + '?t=' + Date.now())).default;
  const relations = preset.combatRelations || [];
  const meleeRel = relations.filter((r) => !isMoveDef(r.defenseAction));
  const evadeRel = relations.filter((r) => isMoveDef(r.defenseAction));
  ok(`WP45-${L} 关系形态：${nMelee} 条固定防守四键（起点1.6/窗中峰>2.4/接触1.6/正窗≤3.0），${nEvade} 条移动防守三键分离`,
    meleeRel.length === nMelee && evadeRel.length === nEvade
      && meleeRel.every((r) => { const k = r.distanceKeys || []; return k.length === 4 && Math.abs(k[0].distance - 1.6) < 1e-9 && k[1].dt < 0 && k[1].dt > k[0].dt && k[1].distance > 2.4 && k[1].distance <= 3.0 && k[2].dt === 0 && Math.abs(k[2].distance - 1.6) < 1e-9 && k[3].dt > 0 && k[3].distance > 1.7 && k[3].distance <= 3.0; })
      && evadeRel.every((r) => { const k = r.distanceKeys || []; return k.length === 3 && k[0].dt < 0 && k[1].dt === 0 && Math.abs(k[1].distance - 1.6) < 1e-9 && k[2].dt > 0 && k[2].distance > 1.7 && k[2].distance <= 3.0; }),
    JSON.stringify({ melee: meleeRel.length, evade: evadeRel.length, badMelee: meleeRel.filter((r) => (r.distanceKeys || []).length !== 4).map((r) => r.id) }));
  const { player } = createHeadlessCutPlayer();
  player.applyMacroTextPreservingScheduling(preset.macro, {});
  player.applyCombatRelationsFromProposal(relations, { autoPairFallback: false });
  const edges = player._w10Combat.edges || [];
  const refOf = (id) => { for (const t of player.tracks) for (const n of t.nodes || []) if (String(n.id) === String(id)) return { track: t, node: n }; return null; };
  const basePos = (ref, t) => {
    const tr = ref.track;
    const spawn = Array.isArray(tr.position) ? tr.position : (Array.isArray(ref.node.position) ? ref.node.position : [0, 0, 0]);
    const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: t });
    return { x: p[0], z: p[2] };
  };
  let readBad = 0, trackBad = 0, worstErr = 0;
  for (const e of edges) {
    const rel = relations.find((r) => r.id === (e.metadata?.relationId || e.id));
    const isEvade = isMoveDef(rel?.defenseAction);
    const curve = svc.readCombatPairCurve(player, e.id);
    if (isEvade) {
      if (!(curve.direction === 'separate' && curve.axes.approach.active === false && curve.axes.separate.active === true)) readBad++;
      continue;
    }
    if (!(curve.direction === 'approach+separate' && curve.axes.approach.active === true && curve.axes.separate.active === true && curve.axes.approach.before > 0.6)) readBad++;
    const a = refOf(e.attackNodeId), d = refOf(e.defenseNodeId);
    const c = resolveNodeCombatTiming(d.node, 'defense').contactAt;
    const t0 = Math.max(a.node.time, d.node.time);
    const state = { ...player._w10Combat, edges: [e] };
    let maxErr = 0;
    for (let i = 0; i <= 80; i++) {
      const t = t0 + 0.02 + (c - 0.01 - (t0 + 0.02)) * (i / 80);
      const offs = collectCombatOffsetsAtTime(player, t, { useBaked: false, state });
      const od = offs.get(String(d.track.id)) || { x: 0, z: 0 };
      const oa = offs.get(String(a.track.id)) || { x: 0, z: 0 };
      const ap = basePos(a, t), dp = basePos(d, t);
      const eff = Math.hypot((dp.x + od.x) - (ap.x + oa.x), (dp.z + od.z) - (ap.z + oa.z));
      const desired = desiredDistanceAt(e, t, { contactAt: c, baseDistance: e.distance });
      const err = Math.abs(eff - desired);
      if (err > maxErr) maxErr = err;
    }
    if (maxErr > worstErr) worstErr = maxErr;
    if (maxErr >= 0.08) trackBad++;
  }
  ok(`WP45-${L} 读回修复：固定防守 direction=approach+separate 且两轴 active，移动防守 direction=separate 且仅相离轴 active`, readBad === 0 && edges.length === nMelee + nEvade, `readBad=${readBad}/${edges.length}`);
  ok(`WP45-${L} 真实播放态跟踪：固定防守接触前重叠窗实测 eff 全程贴合期望包络（最大误差 ${worstErr.toFixed(4)}m < 0.08m）`, trackBad === 0, `trackBad=${trackBad} worstErr=${worstErr}`);
}

console.log(`\nP-w45-preset-envelope: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
process.exit(failed === 0 ? 0 : 1);