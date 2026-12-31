/**
 * combat-playback.mjs — W10 播放态空间后对齐采样器
 *
 * 这里不修改宏节点位置，也不生成 path；只在某一播放时刻计算应叠加到角色 root 的
 * 水平补偿。实时播放、seek 和离线取帧共用同一套包络与距离求解，避免三条播放路径不一致。
 *
 * 补偿是临时的：调用方负责在动作运行时重写绝对位置前撤销上一帧偏移，或在新 seek 世代
 * 直接以 seek 后的位置为基线。
 */

import {
  W10_COMBAT_SCHEMA,
  normalizeCombatState,
  solveContactAlignment,
  sampleCombatBakeCurve,
  isCombatBakeCurrent,
  deriveCombatContact,
  contactPhase,
  computeSecondaryMotionSample,
  releaseSecondarySample,
  usesLegacyCurveSemantics,
  resolveSecondarySpeedCap,
  W10_DEFAULT_WARP_IN_SECONDS,
  W10_DEFAULT_WARP_OUT_SECONDS,
  W10_DEFAULT_CONTACT_DISTANCE,
} from './combat-interaction.mjs?v=202612292140';
// WP09-E：clip/相位/hitstop 统一由 playback-compile-context 解析（role 敏感：防守 blockAt 优先）。
import { resolvePlaybackCompileArgs } from './playback-compile-context.mjs?v=202612292140';
// WP21-W10-1：有效距离档案（武器/徒手/thrown）与修正限幅。
import {
  resolvePairEngagement,
  limitAlignmentCorrection,
  callPositionResolver,
  desiredDistanceAt,
  distanceCurveWindow,
} from './w10-engagement-profile.mjs?v=202612292140';
// WP32-3：无实时位置解析器时的站位回退——按轨道节点（walk/run + 移动防守一次性位移）求 time 时刻站位
import { trackActorPositionAt } from './defense-mobility.mjs?v=202612292140';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function num(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function smoothstep01(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function vector3(value, fallback = { x: 0, y: 0, z: 0 }) {
  if (Array.isArray(value)) {
    return { x: num(value[0], fallback.x), y: num(value[1], fallback.y), z: num(value[2], fallback.z) };
  }
  if (value && typeof value === 'object') {
    return { x: num(value.x, fallback.x), y: num(value.y, fallback.y), z: num(value.z, fallback.z) };
  }
  return { ...fallback };
}

export function findTrackAndNode(host, nodeId) {
  const id = String(nodeId);
  for (const track of asArray(host?.tracks)) {
    const node = asArray(track.nodes).find((item) => String(item.id) === id);
    if (node) return { track, node, trackId: String(track.id) };
  }
  return null;
}

/** 与 cut-player.frameActionKey 同源：播放/动作注册表优先 animState。 */
export function actionKeyOfCombatNode(node) {
  return node?.animState || node?.type || null;
}

/**
 * W11 WP-04：单个战斗节点当前的接触/冻结派生时间。
 * clip 时长与 combat-pair-service.durationOf 同优先级：注册表 clip → meta.duration → 窗口时长。
 */
export function resolveNodeCombatTiming(node, role) {
  if (!node) return null;
  // WP09-E：clip 优先级（注册表 clip → meta.duration → 窗口）与相位（防守 blockAt 优先）
  // 统一走 resolvePlaybackCompileArgs；meta 缺失时保留旧口径的 0.5 回退相位。
  const ctx = resolvePlaybackCompileArgs(node, { role });
  const meta = ctx.meta;
  const phase = ctx.contactPhase ?? contactPhase(role, meta, { fallback: true });
  const clipDuration = ctx.clipDuration;
  return deriveCombatContact({
    time: node.time,
    duration: node.duration,
    clipDuration,
    playback: node.playback,
    phase,
    meta,
    role,
  });
}

/** 按当前节点字段重算一条 edge 的攻击/防守接触与冻结窗；缺端点返回 null。 */
export function deriveEdgeTiming(edge, attackNode, defenseNode) {
  const attack = attackNode ? resolveNodeCombatTiming(attackNode, 'attack') : null;
  const defense = defenseNode ? resolveNodeCombatTiming(defenseNode, 'defense') : null;
  if (!attack?.contactAt || !defense?.contactAt) return null;
  return {
    attackAt: attack.contactAt,
    defenseAt: defense.contactAt,
    attackFreezeStart: attack.freezeStart,
    attackFreezeEnd: attack.freezeEnd,
    defenseFreezeStart: defense.freezeStart,
    defenseFreezeEnd: defense.freezeEnd,
    attackPhase: attack.phase,
    defensePhase: defense.phase,
    attackPolicySig: attack.policySig,
    defensePolicySig: defense.policySig,
  };
}

/** 把播放态接触/冻结窗写回单条 edge 的派生缓存；不修改 bake。 */
export function applyDerivedEdgeTiming(edge, timing) {
  if (!edge || !timing) return false;
  edge.attackContactAt = Number(timing.attackAt.toFixed(4));
  edge.defenseContactAt = Number(timing.defenseAt.toFixed(4));
  edge.attackFreezeStart = timing.attackFreezeStart == null ? null : Number(timing.attackFreezeStart.toFixed(4));
  edge.attackFreezeEnd = timing.attackFreezeEnd == null ? null : Number(timing.attackFreezeEnd.toFixed(4));
  edge.defenseFreezeStart = timing.defenseFreezeStart == null ? null : Number(timing.defenseFreezeStart.toFixed(4));
  edge.defenseFreezeEnd = timing.defenseFreezeEnd == null ? null : Number(timing.defenseFreezeEnd.toFixed(4));
  edge.attackPhase = timing.attackPhase;
  edge.defensePhase = timing.defensePhase;
  edge.contactDerivedAt = {
    syncedAt: Date.now ? Date.now() : 0,
    attackPolicySig: timing.attackPolicySig,
    defensePolicySig: timing.defensePolicySig,
  };
  return true;
}

/** 重算并写回单条 edge；端点缺失或接触无法派生时返回 null。 */
export function syncCombatEdgeTiming(edge, attackNode, defenseNode) {
  if (!edge) return null;
  const timing = deriveEdgeTiming(edge, attackNode, defenseNode);
  if (!timing) return null;
  applyDerivedEdgeTiming(edge, timing);
  return timing;
}

/**
 * 全量同步 host._w10Combat.edges 的接触派生缓存（B-04）。
 * 只新增/刷新派生字段，不改 edge.id/bake/距离等既有语义。
 */
export function syncCombatContacts(host) {
  const state = host?._w10Combat;
  if (!state || !Array.isArray(state.edges)) return { ok: false, updated: 0 };
  let updated = 0;
  for (const edge of state.edges) {
    if (!edge) continue;
    const attackRef = findTrackAndNode(host, edge.attackNodeId);
    const defenseRef = findTrackAndNode(host, edge.defenseNodeId);
    if (!attackRef || !defenseRef) continue;
    if (syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node)) updated += 1;
  }
  return { ok: true, updated };
}

function nodeEnd(node) {
  return num(node?.time, 0) + Math.max(0, num(node?.duration, 0));
}

/**
 * 接触窗口包络：
 * [contact-warpIn, contact] 从 0 平滑到 1；
 * [contact, contact+warpOut] 从 1 平滑回 0；
 * 窗口外为 0。若动作本身短于默认窗口，自动夹到动作起止范围。
 */
export function combatEnvelopeAtTime(node, contactAt, time, options = {}) {
  const start = num(node?.time, null);
  const duration = num(node?.duration, null);
  const contact = num(contactAt, null);
  const t = num(time, null);
  if (start === null || duration === null || contact === null || t === null || duration <= 0) return 0;
  const end = start + duration;
  if (t < start || t > end) return 0;

  const warpIn = Math.min(
    num(options.warpIn, W10_DEFAULT_WARP_IN_SECONDS),
    Math.max(0, contact - start),
  );
  // W11 WP-04 / B-05：冻结窗内峰值不衰减，warpOut 从 freezeEnd 起算。
  // 未提供 freezeEnd 时等于 contact，旧曲线逐点不变。
  const freezeEnd = Math.min(
    end,
    Math.max(contact, num(options.freezeEnd, contact) ?? contact),
  );
  const warpOut = Math.min(
    num(options.warpOut, W10_DEFAULT_WARP_OUT_SECONDS),
    Math.max(0, end - freezeEnd),
  );

  if (t < contact) {
    if (warpIn <= 0) return t >= contact - 1e-6 ? 1 : 0;
    return smoothstep01((t - (contact - warpIn)) / warpIn);
  }
  if (t <= freezeEnd) return 1;
  if (t > freezeEnd) {
    if (warpOut <= 0) return t <= freezeEnd + 1e-6 ? 1 : 0;
    return 1 - smoothstep01((t - freezeEnd) / warpOut);
  }
  return 1;
}

function positionFor(host, ref, time, positionResolver, role = null) {
  if (typeof positionResolver === 'function') {
    const resolved = callPositionResolver(positionResolver, {
      role, trackId: ref.trackId, node: ref.node, time,
    });
    if (resolved) return vector3(resolved);
  }
  // WP32-3：无实时解析器（离线取帧/单测）时按轨道节点推 time 时刻站位：
  //   防守方走到移动防守 path 的中段/末段后，位置随之变化 → 固定位进攻的二次修正按新距离求解。
  const tr = ref.track;
  const spawnArr = Array.isArray(tr?.position) ? tr.position : (Array.isArray(ref.node?.position) ? ref.node.position : null);
  if (tr && Array.isArray(tr.nodes) && tr.nodes.length && spawnArr && Number.isFinite(Number(time))) {
    const p = trackActorPositionAt({ spawn: spawnArr, nodes: tr.nodes, atTime: Number(time) });
    if (Array.isArray(p)) return vector3(p);
  }
  return vector3(ref.node.position || ref.track.position || [0, 0, 0]);
}

function hasDefensePathNode(node) {
  const raw = node?.path;
  return (Array.isArray(raw) && raw.length >= 2) || (typeof raw === 'string' && raw.split(';').length >= 2);
}

/**
 * WP34 二次修正生命周期闸门：
 * 求解器 computeSecondaryMotionSample 的「窗后保持不回弹」只在本次配对动作有效期内成立，
 * 不能跨到后续动作仍持续追着对手叠加偏移（否则同轨多连击会把历次修正累加，角色被拖离作者路径）。
 * 返回 [激活结束时刻, 之后平滑释放到 0 的尾窗]；t 超出释放尾窗即不再贡献偏移。
 */
function secondaryCorrectionWindow(attackRef, defenseRef, options) {
  const aStart = num(attackRef.node?.time, 0);
  const dStart = num(defenseRef.node?.time, aStart);
  const aEnd = aStart + Math.max(0, num(attackRef.node?.duration, 0));
  const dEnd = dStart + Math.max(0, num(defenseRef.node?.duration, 0));
  const activeEnd = Math.max(aEnd, dEnd);
  const fade = Math.max(0, num(options.warpOut, W10_DEFAULT_WARP_OUT_SECONDS));
  return { activeEnd, fade };
}

/**
 * WP37-03：动作窗结束后按 speedCap 限速释放，不再用固定时长 smoothstep 乘法把偏移硬拉回。
 * solverAt(time) 为原始二次修正采样；t ≤ activeEnd 直接用 solverAt(t)；
 * 窗后以 activeEnd 的偏移为起点，按 speedCap 线性衰减，确保相邻帧位移不超过 speedCap×dt。
 */
function sampleWithSecondaryRelease(solverAt, t, activeEnd, speedCap) {
  if (t <= activeEnd + 1e-9) return solverAt(t);
  return releaseSecondarySample(solverAt(activeEnd), t, activeEnd, speedCap);
}

/**
 * 计算某一时刻每条人物轴上的 W10 水平偏移。
 *
 * @returns {Map<string,{x:number,z:number,edges:string[]}>}
 */
export function collectCombatOffsetsAtTime(host = {}, time, options = {}) {
  const t = num(time, null);
  const result = new Map();
  if (t === null || !host?._w10Combat && !options.state) return result;

  const state = normalizeCombatState(options.state || host._w10Combat || {});
  if (state.schema !== W10_COMBAT_SCHEMA || !state.edges.length) return result;
  const diagnostics = Array.isArray(options.diagnostics) ? options.diagnostics : null;
  // WP48（可选）：2v1 权重——options.offsetWeights 为 { [trackId 或 edgeId]: 权重数 }。
  // 未传时完全走原“向量和+超上限等比压缩”；传入且同轨多边时先按权重求加权平均方向与模长，
  // 再套原有 cap 上限，避免同轨多个方向互相抵消或某一路权重把主角推偏。
  const rawWeights = (options.offsetWeights && typeof options.offsetWeights === 'object') ? options.offsetWeights : null;
  const hasWeightProfile = Boolean(rawWeights && Object.keys(rawWeights).length > 0);

  // WP39-E1：同一角色轴同刻被多条边命中（如 2v1 夹击）时，不允许各边偏移无上限纯累加。
  // 记录每条边贡献的模长，收尾时把合成位移钳制到“最大单边模长”（可被 options.maxTrackOffset 再压上限），
  // 方向取各边向量和，保持连续、可诊断，又不会把同一个角色推出去两份身位。
  const addOffset = (trackId, x, z, edgeId) => {
    if (!trackId || (Math.abs(x) < 1e-5 && Math.abs(z) < 1e-5)) return;
    const key = String(trackId);
    const current = result.get(key) || { x: 0, z: 0, edges: [], _cap: 0 };
    current.x += x;
    current.z += z;
    current._cap = Math.max(current._cap || 0, Math.hypot(x, z));
    if (!current.edges.includes(edgeId)) current.edges.push(edgeId);
    if (hasWeightProfile) {
      const keyW = Object.prototype.hasOwnProperty.call(rawWeights, key)
        ? rawWeights[key]
        : (edgeId != null ? rawWeights[String(edgeId)] : undefined);
      const w = Number.isFinite(Number(keyW)) ? Math.max(0, Number(keyW)) : 1;
      current._wX = (current._wX || 0) + x * w;
      current._wZ = (current._wZ || 0) + z * w;
      current._wSum = (current._wSum || 0) + w;
    }
    result.set(key, current);
  };

  for (const edge of state.edges) {
    const attackRef = findTrackAndNode(host, edge.attackNodeId);
    const defenseRef = findTrackAndNode(host, edge.defenseNodeId);
    if (!attackRef || !defenseRef) continue;

    // WP21-W10-1：按动作档案判定交战模式；thrown/飞行类不参与近战根位移 warp（含旧 bake）。
    // 后审计修正：节点当前 type 是真身（metadata 只是缓存）；metadata 与节点 type 不一致时
    // 不用旧 engagementMode 强覆盖，防止把已改成非交战动作的节点继续按旧配对推走。
    const nodeAttackType = attackRef.node.type || edge.metadata?.attackType;
    const nodeDefenseType = defenseRef.node.type || edge.metadata?.defenseType;
    const metaMatchesNodes = edge.metadata?.attackType === nodeAttackType
      && edge.metadata?.defenseType === nodeDefenseType;
    const pair = resolvePairEngagement(
      nodeAttackType,
      nodeDefenseType,
      { ...(metaMatchesNodes && edge.engagementMode ? { engagementMode: edge.engagementMode } : {}), metadata: edge.metadata },
    );
    // 后审计修正：任一端不再是合法交战动作时（如改成 walk），旧配对不得再按默认近战参数施加空间偏移。
    if (!pair.ok) {
      if (diagnostics) diagnostics.push({ code: 'w10-pair-type-ineligible', edgeId: edge.id });
      continue;
    }
    if (pair.ok && (!pair.supportsRootWarp || pair.mode === 'thrown')) {
      if (diagnostics) diagnostics.push({ code: 'w10-thrown-no-root-warp', edgeId: edge.id, mode: pair.mode });
      continue;
    }
    // WP26-B：闪避/脱出模式——不做中心接触锁，也不拉攻击方；只在接触窗口给防守方侧让/后撤位移。
    // 攻击方继续按自身动作局部前移轨迹表演，武器从原方向掠过，不追着防守方吸附。
    if (pair.ok && pair.mode === 'evade_weapon' && pair.supportsRootWarp) {
      // WP32-3：移动防守节点自带 path（defense-mobility 规划）时，位移由角色沿 path 执行 →
      //   不再叠加 evade 偏移（否则同一段后撤/侧移被算两遍）；旧无 path 节点保留 legacy 偏移。
      if (hasDefensePathNode(defenseRef.node)) {
        // WP37-03：防守自带 path 时不给 B 叠加 evade 偏移（避免双倍位移），攻方按当前攻守连线
        //   限速追击并消费 desiredDistanceAt（相近/相离曲线）；窗后按 speedCap 限速释放。
        const attackTimingP = resolveNodeCombatTiming(attackRef.node, 'attack');
        const defenseTimingP = resolveNodeCombatTiming(defenseRef.node, 'defense');
        const defenseContactP = defenseTimingP?.contactAt ?? num(edge.defenseContactAt, null);
        const baseDesiredEv = num(edge.distance, num(pair.contactDistance, W10_DEFAULT_CONTACT_DISTANCE));
        const desiredEvAt = (tt) => desiredDistanceAt(edge, tt, {
          contactAt: defenseContactP,
          baseDistance: baseDesiredEv,
          fallbackDistance: W10_DEFAULT_CONTACT_DISTANCE,
        }) ?? baseDesiredEv;
        const t0Ev = num(attackRef.node?.time, null);
        // WP38 修正：配对修正必须等攻守双方动作都开始后才介入；否则前一对收尾时，
        // 后一对会在防守动作尚未开始时提前叠加偏移（双人分担下两轨都会被重复推离）。
        const tPairStartEv = Math.max(t0Ev ?? 0, num(defenseRef.node?.time, t0Ev ?? 0));
        const speedCapEv = num(options.speedCap, resolveSecondarySpeedCap(edge, attackRef.node));
        const bakedEv = edge.bake;
        const useBakedEv = options.useBaked !== false && bakedEv && isCombatBakeCurrent(bakedEv, {
          edge, attack: attackRef.node, defense: defenseRef.node,
          attackTrackId: attackRef.trackId, defenseTrackId: defenseRef.trackId,
          weights: bakedEv.weights, warpIn: bakedEv.warp?.in, warpOut: bakedEv.warp?.out,
        });
        if (t0Ev !== null && t > tPairStartEv + 1e-6) {
          const winEv = secondaryCorrectionWindow(attackRef, defenseRef, options);
          let sampleEv = null;
          if (useBakedEv) {
            const sB = sampleCombatBakeCurve(bakedEv.curves?.attack, t);
            sampleEv = { active: Math.hypot(sB.x || 0, sB.z || 0) > 1e-6, x: sB.x || 0, z: sB.z || 0, outcome: 'baked' };
          } else {
            const solverEvAt = (tt) => computeSecondaryMotionSample({
              edge, attack: attackRef.node, defense: defenseRef.node,
              mode: pair.mode, intent: 'evade',
              desiredDistance: baseDesiredEv,
              desiredDistanceAt: desiredEvAt,
              maxCorrection: num(edge.maxCorrection, pair.maxCorrection),
              minRange: pair.minRange, maxRange: pair.maxRange,
              speedCap: speedCapEv,
              t0: tPairStartEv, time: tt,
              sampleBasePos: (r, tt2) => positionFor(host, r === 'attack' ? attackRef : defenseRef, tt2, options.positionResolver, r),
            });
            sampleEv = sampleWithSecondaryRelease(solverEvAt, t, winEv.activeEnd, speedCapEv);
          }
          const ox = sampleEv?.x || 0;
          const oz = sampleEv?.z || 0;
          const outcome = sampleEv?.outcome || 'pursuit-adjusted';
          if (!sampleEv?.active || Math.hypot(ox, oz) < 1e-5) {
            if (diagnostics) diagnostics.push({ code: 'w10-evade-displacement-on-path', edgeId: edge.id, mode: pair.mode, outcome: sampleEv?.released ? 'window-expired' : outcome });
            continue;
          }
          addOffset(attackRef.trackId, ox, oz, edge.id);
          if (diagnostics) diagnostics.push({
            code: 'w10-evade-displacement-on-path', edgeId: edge.id, mode: pair.mode,
            outcome, released: Boolean(sampleEv?.released),
            attackerOffset: { x: Number(ox.toFixed(4)), z: Number(oz.toFixed(4)) },
          });
        } else if (diagnostics) {
          diagnostics.push({ code: 'w10-evade-displacement-on-path', edgeId: edge.id, mode: pair.mode, outcome: 'pre-pursuit' });
        }
        continue;
      }
      const attackTimingEv = resolveNodeCombatTiming(attackRef.node, 'attack');
      const defenseTimingEv = resolveNodeCombatTiming(defenseRef.node, 'defense');
      const defenseContactEv = defenseTimingEv?.contactAt ?? num(edge.defenseContactAt, null);
      const defenseFreezeEndEv = defenseTimingEv?.freezeEnd ?? num(edge.defenseFreezeEnd, defenseContactEv);
      if (defenseContactEv === null) continue;
      const evadeEnvelope = combatEnvelopeAtTime(defenseRef.node, defenseContactEv, t, {
        ...options,
        freezeEnd: defenseFreezeEndEv,
      });
      if (evadeEnvelope <= 0) continue;
      const attackPosEv = positionFor(host, attackRef, t, options.positionResolver, 'attack');
      const defensePosEv = positionFor(host, defenseRef, t, options.positionResolver, 'defense');
      if (!attackPosEv || !defensePosEv) continue;
      const dxEv = Number(attackPosEv.x) - Number(defensePosEv.x);
      const dzEv = Number(attackPosEv.z) - Number(defensePosEv.z);
      const lenEv = Math.hypot(dxEv, dzEv);
      if (!(lenEv > 1e-6)) continue;
      const profileEv = pair.evadeOffset || { lateral: 0, back: 0.35 };
      const lateral = num(profileEv.lateral, 0);
      const back = num(profileEv.back, 0);
      // 单位向量：dir = 防守→攻击；lateral = dir 的右侧法向；back = 防守→远离攻击（-dir）。
      const dirX = dxEv / lenEv;
      const dirZ = dzEv / lenEv;
      const latX = -dirZ;
      const latZ = dirX;
      let offX = latX * lateral - dirX * back;
      let offZ = latZ * lateral - dirZ * back;
      const mag = Math.hypot(offX, offZ);
      const cap = Math.max(0, num(edge.maxCorrection, pair.maxCorrection));
      if (mag > cap + 1e-9 && cap > 0) { offX *= cap / mag; offZ *= cap / mag; }
      addOffset(defenseRef.trackId, offX * evadeEnvelope, offZ * evadeEnvelope, edge.id);
      if (diagnostics) diagnostics.push({
        code: 'w10-evade-displacement', edgeId: edge.id,
        mode: pair.mode, lateral, back, envelope: Number(evadeEnvelope.toFixed(4)),
      });
      continue;
    }
    const limitProfile = pair.ok ? {
      supportsRootWarp: pair.supportsRootWarp,
      maxCorrection: num(edge.maxCorrection, pair.maxCorrection),
      mode: pair.mode,
    } : null;

    // B-04：播放态不信任可能过期的存储 contactAt；按节点当前 time/duration/playback 现算。
    // syncCombatContacts 负责把同一结果刷回 edge 供 UI/持久化，这里保证漏调同步也不播错。
    const attackTiming = resolveNodeCombatTiming(attackRef.node, 'attack');
    const defenseTiming = resolveNodeCombatTiming(defenseRef.node, 'defense');
    const attackContact = attackTiming?.contactAt ?? num(edge.attackContactAt, null);
    const defenseContact = defenseTiming?.contactAt ?? num(edge.defenseContactAt, null);
    if (attackContact === null || defenseContact === null) continue;
    const attackFreezeEnd = attackTiming?.freezeEnd
      ?? num(edge.attackFreezeEnd, attackContact);
    const defenseFreezeEnd = defenseTiming?.freezeEnd
      ?? num(edge.defenseFreezeEnd, defenseContact);

    const baked = edge.bake;
    const useBaked = options.useBaked !== false
      && baked
      && isCombatBakeCurrent(baked, {
        edge,
        attack: attackRef.node,
        defense: defenseRef.node,
        attackTrackId: attackRef.trackId,
        defenseTrackId: defenseRef.trackId,
        weights: baked.weights,
        warpIn: baked.warp?.in,
        warpOut: baked.warp?.out,
      });

    if (useBaked) {
      const attackOffset = sampleCombatBakeCurve(baked.curves?.attack, t);
      const defenseOffset = sampleCombatBakeCurve(baked.curves?.defense, t);
      addOffset(attackRef.trackId, attackOffset.x, attackOffset.z, edge.id);
      addOffset(defenseRef.trackId, defenseOffset.x, defenseOffset.z, edge.id);
      continue;
    }

    // WP33/WP37：默认对峙/近战配对与 WP25 相近相离速度曲线统一走二次修正模型；
    // 仅 recoil 回弹预设或显式 weights.defense>0 保留旧包络曲线合同（见 usesLegacyCurveSemantics）。
    const explicitWeights = options.weights && Number(options.weights.defense || 0) > 1e-6 ? options.weights : null;
    if (!explicitWeights && !usesLegacyCurveSemantics(edge)) {
      const t0Sec = num(attackRef.node?.time, null);
      // WP38 修正：双方动作都开始后才介入二次修正，避免下一对在防守动作开始前
      // 与上一对收尾窗口重叠、把同一条轨道叠加两次偏移。
      const tPairStartSec = Math.max(t0Sec ?? 0, num(defenseRef.node?.time, t0Sec ?? 0));
      if (t0Sec === null || t <= tPairStartSec + 1e-6) continue;
      // WP37-03：动作结束后按 speedCap 限速释放，避免固定尾窗乘法硬回弹，也不跨后续动作拖拽。
      const winSec = secondaryCorrectionWindow(attackRef, defenseRef, options);
      const baseDesiredSec = num(edge.distance, num(pair.ok ? pair.contactDistance : null, W10_DEFAULT_CONTACT_DISTANCE));
      const desiredSecAt = (tt) => desiredDistanceAt(edge, tt, {
        contactAt: defenseContact,
        baseDistance: baseDesiredSec,
        fallbackDistance: W10_DEFAULT_CONTACT_DISTANCE,
      }) ?? baseDesiredSec;
      const speedCapSec = num(options.speedCap, resolveSecondarySpeedCap(edge, attackRef.node));
      // WP38：clash 可按 edge.metadata.defenseShare opt-in 双人分担（默认 0 保持只动攻方）；
      // 防守方自带 path（移动防守）时恒为 0，避免与 path 叠加双倍位移。
      const defenseShareSec = hasDefensePathNode(defenseRef.node)
        ? 0
        : Math.max(0, Math.min(1, num(options.defenseShare, num(edge.metadata?.defenseShare, 0))));
      const solverSecAt = (tt) => computeSecondaryMotionSample({
        edge, attack: attackRef.node, defense: defenseRef.node,
        mode: pair.ok ? pair.mode : 'melee_weapon',
        intent: 'clash',
        desiredDistance: baseDesiredSec,
        desiredDistanceAt: desiredSecAt,
        maxCorrection: limitProfile ? limitProfile.maxCorrection : num(edge.maxCorrection, 3.0),
        minRange: pair.ok ? pair.minRange : 0.7,
        maxRange: pair.ok ? pair.maxRange : 3.0,
        speedCap: speedCapSec,
        defenseShare: defenseShareSec,
        t0: tPairStartSec, time: tt,
        sampleBasePos: (r, tt2) => positionFor(host, r === 'attack' ? attackRef : defenseRef, tt2, options.positionResolver, r),
      });
      const sSec = sampleWithSecondaryRelease(solverSecAt, t, winSec.activeEnd, speedCapSec);
      const atkSecMag = Math.hypot(sSec.x || 0, sSec.z || 0);
      const defSecMag = Math.hypot(sSec.defenseX || 0, sSec.defenseZ || 0);
      if (!sSec.active || (atkSecMag < 1e-5 && defSecMag < 1e-5)) continue;
      addOffset(attackRef.trackId, sSec.x || 0, sSec.z || 0, edge.id);
      if (defenseShareSec > 0 && defSecMag >= 1e-5) {
        addOffset(defenseRef.trackId, sSec.defenseX || 0, sSec.defenseZ || 0, edge.id);
      }
      if (diagnostics && sSec.outOfRange) {
        diagnostics.push({
          code: 'w10-out-of-range',
          edgeId: edge.id,
          baseDistance: Number((sSec.currentDistance ?? 0).toFixed(4)),
          desiredDistance: Number((sSec.desiredDistance ?? baseDesiredSec).toFixed(4)),
          requestedCorrection: (sSec.desiredDistance ?? baseDesiredSec) - (sSec.currentDistance ?? 0),
          appliedCorrection: Number((sSec.appliedCorrection || 0).toFixed(4)),
          maxCorrection: limitProfile?.maxCorrection ?? num(edge.maxCorrection, 3.0),
          range: pair.ok ? { min: pair.minRange, max: pair.maxRange } : null,
          released: Boolean(sSec.released),
        });
      }
      continue;
    }

    // 双方都不在自己的动作窗口时，这条 edge 对当前帧无贡献（旧显式曲线分支）。
    const baseDesired = num(edge.distance, num(pair.ok ? pair.contactDistance : null, W10_DEFAULT_CONTACT_DISTANCE));
    // WP21-W10-3：动态距离曲线 dt 范围扩展包络窗口；旧 edge 无曲线时窗口仍为默认 0.35s。
    const curveWindow = distanceCurveWindow(edge, { baseDistance: baseDesired });
    const warpIn = Math.max(num(options.warpIn, W10_DEFAULT_WARP_IN_SECONDS), curveWindow.before);
    const warpOut = Math.max(num(options.warpOut, W10_DEFAULT_WARP_OUT_SECONDS), curveWindow.after);
    const attackEnvelope = combatEnvelopeAtTime(attackRef.node, attackContact, t, {
      ...options,
      warpIn,
      warpOut,
      freezeEnd: attackFreezeEnd,
    });
    const defenseEnvelope = combatEnvelopeAtTime(defenseRef.node, defenseContact, t, {
      ...options,
      warpIn,
      warpOut,
      freezeEnd: defenseFreezeEnd,
    });
    if (attackEnvelope <= 0 && defenseEnvelope <= 0) continue;

    const attackPosition = positionFor(host, attackRef, t, options.positionResolver, 'attack');
    const defensePosition = positionFor(host, defenseRef, t, options.positionResolver, 'defense');
    const desiredDistance = desiredDistanceAt(edge, t, {
      contactAt: defenseContact,
      baseDistance: baseDesired,
      fallbackDistance: W10_DEFAULT_CONTACT_DISTANCE,
    }) ?? baseDesired;

    const rawSolved = solveContactAlignment({
      attackPosition,
      defensePosition,
      desiredDistance,
      weights: options.weights || (pair.ok && pair.weights ? pair.weights : { attack: 1, defense: 0 }),
    });
    if (!rawSolved.ok) continue;
    // WP21-W10-1：全量修正按 profile.maxCorrection 限幅，超出有效范围也绝不做 6.4 格瞬移。
    const solved = limitProfile ? limitAlignmentCorrection(rawSolved, limitProfile) : rawSolved;
    if (diagnostics && (solved.correctionLimited
      || (pair.ok && (rawSolved.currentDistance < pair.minRange - 1e-6 || rawSolved.currentDistance > pair.maxRange + 1e-6)))) {
      diagnostics.push({
        code: 'w10-out-of-range',
        edgeId: edge.id,
        baseDistance: Number(rawSolved.currentDistance.toFixed(4)),
        desiredDistance,
        requestedCorrection: rawSolved.error,
        appliedCorrection: solved.appliedCorrection,
        maxCorrection: limitProfile?.maxCorrection ?? 0,
        range: pair.ok ? { min: pair.minRange, max: pair.maxRange } : null,
      });
    }

    if (attackEnvelope > 0) {
      addOffset(
        attackRef.trackId,
        solved.attackDelta.x * attackEnvelope,
        solved.attackDelta.z * attackEnvelope,
        edge.id,
      );
    }
    if (defenseEnvelope > 0) {
      addOffset(
        defenseRef.trackId,
        solved.defenseDelta.x * defenseEnvelope,
        solved.defenseDelta.z * defenseEnvelope,
        edge.id,
      );
    }
  }

  const capOverride = num(options.maxTrackOffset, null);
  for (const [trackKey, value] of [...result.entries()]) {
    const weightedApplied = hasWeightProfile && Array.isArray(value.edges) && value.edges.length > 1 && (value._wSum || 0) > 1e-9;
    if (weightedApplied) {
      value.x = value._wX / value._wSum;
      value.z = value._wZ / value._wSum;
    }
    // WP39-E1：同轨多边重合时的仲裁——合成量超过单边最大模长（或显式上限）就等比缩放，不纯累加。
    const rawMag = Math.hypot(value.x, value.z);
    const edgeCap = Number(value._cap) || 0;
    const cap = capOverride !== null && capOverride >= 0 ? Math.min(edgeCap, capOverride) : edgeCap;
    if (Array.isArray(value.edges) && value.edges.length > 1 && cap > 0 && rawMag > cap + 1e-6) {
      const scale = cap / rawMag;
      const rawX = value.x;
      const rawZ = value.z;
      value.x *= scale;
      value.z *= scale;
      value.arbitrated = true;
      value.arbitration = {
        edgeCount: value.edges.length,
        ...(weightedApplied ? { weighted: true } : {}),
        rawOffset: { x: Number(rawX.toFixed(5)), z: Number(rawZ.toFixed(5)) },
        rawMagnitude: Number(rawMag.toFixed(5)),
        cap: Number(cap.toFixed(5)),
        scale: Number(scale.toFixed(5)),
      };
      if (diagnostics) {
        diagnostics.push({
          code: 'w10-overlap-offset-arbitrated',
          trackId: trackKey,
          edges: [...value.edges],
          rawMagnitude: value.arbitration.rawMagnitude,
          cappedMagnitude: value.arbitration.cap,
          scale: value.arbitration.scale,
        });
      }
    }
    if (weightedApplied && !value.arbitrated && diagnostics) {
      diagnostics.push({
        code: 'w10-overlap-offset-weighted',
        trackId: trackKey,
        edges: [...value.edges],
        weightedOffset: { x: value.x, z: value.z },
      });
    }
    delete value._cap;
    delete value._wX;
    delete value._wZ;
    delete value._wSum;
    value.x = Number(value.x.toFixed(5));
    value.z = Number(value.z.toFixed(5));
  }
  return result;
}

function characterPosition(character) {
  return character?.group?.position || character?.position || null;
}

/** 撤销上一帧 W10 叠加量，避免动作运行时基于已补偿位置继续写绝对/增量位移。 */
export function restoreCombatOffsets(characterManager, applied) {
  if (!applied || !(applied instanceof Map)) return;
  for (const [trackId, offset] of applied) {
    const character = typeof characterManager?.get === 'function' ? characterManager.get(trackId) : null;
    const position = characterPosition(character);
    if (!position) continue;
    position.x -= Number(offset.x) || 0;
    position.z -= Number(offset.z) || 0;
  }
  applied.clear();
}

/**
 * 在动作系统完成本帧位置写入后叠加 W10 偏移。
 * seekGen 变化表示 Timeline.seek 已重设基线，不能再撤销上一世代的偏移。
 */
export function applyCombatOffsetsToCharacters(options = {}) {
  const {
    host,
    time,
    characterManager,
    previous = new Map(),
    seekGen = null,
    lastSeekGen = { value: null },
    positionResolver,
  } = options;

  if (lastSeekGen && lastSeekGen.value !== seekGen) {
    previous.clear();
    lastSeekGen.value = seekGen;
  } else {
    restoreCombatOffsets(characterManager, previous);
  }

  const offsets = collectCombatOffsetsAtTime(host, time, {
    positionResolver: options.positionResolver || ((trackId, node, t, role) => {
      const character = typeof characterManager?.get === 'function' ? characterManager.get(trackId) : null;
      const position = characterPosition(character);
      return position ? { x: position.x, y: position.y, z: position.z } : null;
    }),
    diagnostics: options.diagnostics,
  });
  for (const [trackId, offset] of offsets) {
    const character = typeof characterManager?.get === 'function' ? characterManager.get(trackId) : null;
    const position = characterPosition(character);
    if (!position) continue;
    position.x += offset.x;
    position.z += offset.z;
    previous.set(trackId, { x: offset.x, z: offset.z, edges: offset.edges });
  }
  return offsets;
}
