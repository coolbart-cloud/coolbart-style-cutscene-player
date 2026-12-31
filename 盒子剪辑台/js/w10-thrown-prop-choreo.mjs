/**
 * w10-thrown-prop-choreo.mjs — WP27 投掷类攻守配对的“单一武器实体”事件编译后处理。
 *
 * 纯数据变换：输入 play/seek 时刚编译好的事件数组（道具时间已编译）、W10 边与轨道节点；
 * 输出原地改写事件数组与诊断条目。不依赖 DOM / 播放器实例，便于判据直接验证。
 *
 * 规则来自 w10-engagement-profile：
 *   - evade 守方（dodge_weapon/retreat_dodge/roll_out/near_miss_wrap）：移除守方全部来袭道具事件；
 *   - clash 守方：移除守方 spawn/focus，其余 fly/pickup/drop 的键重映射到攻方 `_<攻方轨>_thrown`，
 *     守方接/挡锚点平移到攻方真实投掷物到达时刻；守方互动期间攻方自动回手事件让位，
 *     catch_return / hover_parley 把攻方 pickup 顺延到守方归还结束。
 * 守方自有键（bladeB、_broken 等）与攻方自身 `_thrown` 不在重映射范围。
 */
import {
  resolvePairEngagement,
  isIncomingWeaponPropKey,
  thrownDefensePropPolicy,
} from './w10-engagement-profile.mjs?v=202612292140';

const EPS = 1e-4;
const isPropEvent = (ev) => !!ev && !!ev.action && String(ev.action.type || '').startsWith('prop_');
const refOf = (ev) => ev?.action?.toAnchor?.ref || null;

/**
 * @param {Array} events 编译后的时间线事件（会被原地压缩/改写）
 * @param {Array} edges W10 配对边
 * @param {Array} tracks 轨道数组（含 nodes）
 * @returns {{events: Array, diagnostics: Array}}
 */
export function applyPairedThrownPropChoreography(events, edges, tracks) {
  const diagnostics = [];
  if (!Array.isArray(events)) return { events, diagnostics };
  const edgeList = Array.isArray(edges) ? edges : [];
  const trackList = Array.isArray(tracks) ? tracks : [];
  if (!edgeList.length) return { events, diagnostics };

  const removed = new Set();
  for (const edge of edgeList) {
    let aNode = null;
    let aTrack = null;
    let dNode = null;
    let dTrack = null;
    for (const tr of trackList) {
      for (const nd of (tr.nodes || [])) {
        if (String(nd.id) === String(edge.attackNodeId)) { aNode = nd; aTrack = tr; }
        if (String(nd.id) === String(edge.defenseNodeId)) { dNode = nd; dTrack = tr; }
      }
    }
    if (!aNode || !aTrack || !dNode || !dTrack) continue;
    const pair = resolvePairEngagement(
      aNode.type || edge.metadata?.attackType,
      dNode.type || edge.metadata?.defenseType,
      { engagementMode: edge.engagementMode, metadata: edge.metadata },
    );
    if (!pair.ok || pair.mode !== 'thrown') continue;

    const attackKey = `_${aTrack.id}_thrown`;
    // WP46：同一攻方在同一条时间线上可多次投掷（同 key `_<轨>_thrown` 多组 drop/fly）。
    // 仅按 key 取首条 drop 会把第二拍之后的投掷错误绑定到第一拍；按“离本拍攻击节点起点最近的 drop”
    // 选定本拍投掷，并把攻方事件的归属限定到下一次投掷 drop 之前（不跨拍清理其他拍的飞行/回手事件）。
    const attackerEvents = events.filter((ev) => isPropEvent(ev)
      && String(ev.action.id) === String(aTrack.id)
      && ev.action.key === attackKey);
    const drops = attackerEvents.filter((ev) => ev.action.type === 'prop_drop' && Number.isFinite(Number(ev.time)));
    if (!drops.length) continue;
    const aStart = Number(aNode.time) || 0;
    let dropEv = drops[0];
    let bestGap = Math.abs(Number(dropEv.time) - aStart);
    for (const d of drops) {
      const gap = Math.abs(Number(d.time) - aStart);
      if (gap < bestGap) { bestGap = gap; dropEv = d; }
    }
    const releaseTime = Number(dropEv.time);
    if (!Number.isFinite(releaseTime)) continue;
    let nextDropTime = Infinity;
    for (const d of drops) {
      const t = Number(d.time);
      if (t > releaseTime + EPS && t < nextDropTime) nextDropTime = t;
    }
    const edgeAttackerEvents = attackerEvents.filter((ev) => {
      const t = Number(ev.time);
      return t >= releaseTime - EPS && t < nextDropTime - EPS;
    });
    const attackerFlies = edgeAttackerEvents.filter((ev) => ev.action.type === 'prop_fly' && Number(ev.time) >= releaseTime - EPS);
    const primary = attackerFlies.find((ev) => ['target', 'toward'].includes(refOf(ev))) || attackerFlies[0];
    if (!primary) continue;
    const arrivalTime = Number(primary.time) + (Number(primary.action.duration) > 0 ? Number(primary.action.duration) : 0.6);

    const dStart = Number(dNode.time) || 0;
    const dEnd = dStart + (Number(dNode.duration) || 0);
    const incoming = events.filter((ev) => isPropEvent(ev)
      && String(ev.action.id) === String(dTrack.id)
      && isIncomingWeaponPropKey(ev.action.key)
      && Number(ev.time) >= dStart - 0.2 && Number(ev.time) <= dEnd + 0.5);
    if (!incoming.length) continue;

    const defenseType = dNode.type || edge.metadata?.defenseType || '';
    const policy = thrownDefensePropPolicy(defenseType);
    const entry = {
      edgeId: edge.id || null,
      defenseType,
      policy,
      attackKey,
      releaseTime,
      arrivalTime,
      delta: 0,
      remapped: [],
      removed: 0,
      suppressedAttacker: 0,
      retimedPickups: 0,
    };

    if (policy === 'suppress') {
      for (const ev of incoming) removed.add(ev);
      entry.removed = incoming.length;
      diagnostics.push(entry);
      continue;
    }

    const pickupEv = incoming.find((ev) => ev.action.type === 'prop_pickup');
    const anchorEv = pickupEv
      || incoming.find((ev) => ev.action.type === 'prop_fly' && (refOf(ev) === 'away' || ev.action.resolve === 'hold'))
      || incoming.find((ev) => ev.action.type === 'prop_fly');
    if (!anchorEv) continue;

    const delta = arrivalTime - Number(anchorEv.time);
    entry.delta = delta;
    for (const ev of incoming) {
      const t = ev.action.type;
      if (t === 'prop_spawn' || t === 'prop_focus' || t === 'prop_focus_release') {
        removed.add(ev);
        entry.removed += 1;
        continue;
      }
      let nt = Number(ev.time) + delta;
      if (nt < releaseTime + 0.02 && ev !== anchorEv) nt = releaseTime + 0.02;
      const origKey = ev.action.key;
      ev.time = nt;
      ev.action = { ...ev.action, key: attackKey };
      ev._wp27ThrownShared = attackKey;
      entry.remapped.push({ type: t, fromKey: origKey, toKey: attackKey, time: nt });
    }

    let dLastEnd = arrivalTime;
    for (const ev of incoming) {
      if (removed.has(ev)) continue;
      const end = Number(ev.time) + (Number(ev.action.duration) || 0);
      if (Number.isFinite(end) && end > dLastEnd) dLastEnd = end;
    }
    const keepPickup = defenseType === 'catch_return' || defenseType === 'hover_parley';
    for (const ev of edgeAttackerEvents) {
      if (ev === dropEv || ev === primary || removed.has(ev)) continue;
      const t = ev.action.type;
      if (t !== 'prop_fly' && t !== 'prop_pickup') continue;
      if (Number(ev.time) < Number(primary.time) - EPS) continue;
      if (Number(ev.time) < dLastEnd + 0.02) {
        if (t === 'prop_pickup' && keepPickup) {
          ev.time = dLastEnd + 0.03;
          entry.retimedPickups += 1;
        } else {
          removed.add(ev);
          entry.suppressedAttacker += 1;
        }
      }
    }
    diagnostics.push(entry);
  }

  if (removed.size) {
    const kept = events.filter((ev) => !removed.has(ev));
    events.length = 0;
    events.push(...kept);
  }
  return { events, diagnostics };
}