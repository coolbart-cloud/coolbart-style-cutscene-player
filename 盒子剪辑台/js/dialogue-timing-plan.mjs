/**
 * W9-02：对白节奏只读 Plan。
 *
 * 本模块只计算“台词所需窗口 vs 有效动作/组/镜头/字幕窗口”的缺口和候选命名操作，
 * 不修改 host、不移动节点、不执行 ripple、不创建反应镜头。
 *
 * 有效镜头/组/字幕/依赖区间来自 timeline-projection；ripple 闭包复用 W8
 * convergence-schedule.buildClosure()，避免在 W9 复制第二套依赖传播算法。
 */

import { resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import { buildClosure } from './convergence-schedule.mjs?v=202612292140';
import { classifyDurationConsumer } from './duration-semantics.mjs?v=202612292140';
import { resolveDurationExtensionDecision } from './duration-contract.mjs?v=202612292140';
import { buildDurationLedger } from './duration-ledger.mjs?v=202612292140';
import { getActionMeta } from './node-registry.js?v=202612292140';
import { LEGACY_POLICY_UNCONSUMED_WARNING } from './playback-compile-context.mjs?v=202612292140';
import { applyTimingOperationToDraft } from './timing-state-reducer.mjs?v=202612292140';

export const W9_TIMING_PLAN_SCHEMA = 'voxel.w9-timing-plan/v1';

const EPS = 1e-6;
const DEFAULT_MERGE_GAP = 0;

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableValue(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
}

function fingerprint(value) {
  const text = stableValue(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function overlap(startA, endA, startB, endB) {
  return startA < endB - EPS && startB < endA - EPS;
}

function intervalEnd(item) {
  if (!item) return null;
  const end = finiteNumber(item.end);
  if (end !== null) return end;
  const start = finiteNumber(item.start);
  const duration = finiteNumber(item.duration);
  return start !== null && duration !== null ? start + duration : null;
}

// WP19-6：组窗延长只看成员自己声明的末端；硬切镜头的 effective end 会被下一硬切/
// 组窗/尾帧闭合（如 tail-duration-close=28s），若拿它算组窗，会把当前组一路撑到片尾。
function authoredIntervalEnd(item) {
  if (!item) return null;
  const start = finiteNumber(item.start);
  if (start === null) return intervalEnd(item);
  const declared = finiteNumber(item.metadata?.declaredDuration);
  if (declared !== null) return start + declared;
  const duration = finiteNumber(item.duration);
  if (duration !== null) return start + duration;
  return intervalEnd(item);
}

function cueFromCaption(caption) {
  const metadata = caption.metadata || {};
  const start = finiteNumber(caption.start);
  const end = intervalEnd(caption);
  if (start === null || end === null) return null;
  return {
    cueId: String(caption.sourceNodeId || caption.id || metadata.captionId || caption.id),
    captionId: String(caption.sourceNodeId || caption.id || ''),
    start,
    end,
    // WP39-A2：字幕显示名（speaker，屏幕前缀用）与承载身份（speakerId，角色轨 ID）分离。
    //   绑定/归属只认身份：有 speakerId 时用 speakerId，没有时退回 speaker（旧字幕零变化）。
    speaker: metadata.speaker ?? caption.speaker ?? '',
    speakerId: metadata.speakerId ?? caption.speakerId ?? '',
    text: metadata.text ?? caption.text ?? '',
    durationSource: caption.durationSource || metadata.durationSource || 'projected-caption',
  };
}

/** 对白说话人身份：优先显式 speakerId（如 B），缺省退回 speaker（旧行为，可能是显示名）。 */
function speakerIdentityOf(item = {}) {
  const id = String(item?.speakerId ?? '').trim();
  return id || String(item?.speaker ?? '').trim();
}

function normalizeCues(input = {}) {
  const raw = input.cues
    || input.dialogue?.cues
    || input.segments
    || (input.effective?.captions || input.authoring?.captions)
    || input.captions
    || [];

  return raw.map((item, index) => {
    if (!item || typeof item !== 'object') return null;
    const start = finiteNumber(item.start ?? item.time);
    let end = finiteNumber(item.end);
    const duration = finiteNumber(item.duration);
    if (end === null && start !== null && duration !== null) end = start + duration;
    if (start === null || end === null || end <= start + EPS) return null;

    const cueId = String(item.cueId ?? item.id ?? item.sourceNodeId ?? `cue:${index}`);
    return {
      cueId,
      captionId: item.captionId ? String(item.captionId) : (item.sourceNodeId ? String(item.sourceNodeId) : cueId),
      start,
      end,
      speaker: item.speaker ?? item.speakerName ?? '',
      speakerId: item.speakerId ?? item.metadata?.speakerId ?? '',
      text: item.text ?? '',
      manualLock: item.manualLock === true || item.locked === true,
      durationSource: item.durationSource || null,
      sourceCueIds: Array.isArray(item.sourceCueIds) ? item.sourceCueIds.map(String) : [cueId],
    };
  }).filter(Boolean);
}

function mergeCueTurns(cues, mergeGap) {
  const sorted = [...cues].sort((a, b) => a.start - b.start || a.end - b.end || a.cueId.localeCompare(b.cueId));
  const turns = [];

  for (const cue of sorted) {
    const previous = turns[turns.length - 1];
    const cueIdentity = speakerIdentityOf(cue) || `unmapped:${cue.cueId}`;
    const sameSpeaker = previous && previous.speakerKey === cueIdentity;
    const withinGap = previous && cue.start <= previous.end + mergeGap + EPS;
    if (sameSpeaker && withinGap) {
      previous.end = Math.max(previous.end, cue.end);
      previous.cueIds.push(cue.cueId);
      previous.sourceCueIds.push(...cue.sourceCueIds);
      previous.merged = true;
      previous.overlap = previous.overlap || cue.start < previous.originalEnd - EPS;
      previous.originalEnd = Math.max(previous.originalEnd, cue.end);
      previous.manualLock = previous.manualLock || cue.manualLock;
      continue;
    }

    turns.push({
      turnId: `turn:${cue.cueId}`,
      cueIds: [cue.cueId],
      sourceCueIds: [...cue.sourceCueIds],
      speaker: cue.speaker,
      speakerId: cue.speakerId || '',
      speakerKey: cueIdentity,
      start: cue.start,
      end: cue.end,
      originalEnd: cue.end,
      merged: false,
      overlap: false,
      manualLock: cue.manualLock,
    });
  }

  for (let i = 0; i < turns.length - 1; i += 1) {
    if (turns[i + 1].start < turns[i].originalEnd - EPS) {
      turns[i].overlap = true;
      turns[i + 1].overlap = true;
    }
  }
  return turns;
}

function turnsFromShotPlan(shotPlan, cueById) {
  if (!shotPlan || !Array.isArray(shotPlan.shots)) return null;
  const turns = [];
  for (const shot of shotPlan.shots) {
    const ids = Array.isArray(shot.sourceCueIds) ? shot.sourceCueIds.map(String) : [];
    if (!ids.length) continue;

    let start = finiteNumber(shot.start);
    let end = intervalEnd(shot);
    const linked = ids.map((id) => cueById.get(id)).filter(Boolean);
    if (linked.length) {
      start = Math.min(...linked.map((cue) => cue.start));
      end = Math.max(...linked.map((cue) => cue.end));
    }
    if (start === null || end === null || end <= start + EPS) continue;

    turns.push({
      turnId: String(shot.shotId || `turn:${ids.join('+')}`),
      shotId: String(shot.shotId || ''),
      cueIds: ids,
      sourceCueIds: ids,
      speaker: shot.metadata?.speaker || shot.speakerRole || '',
      speakerId: (linked.find((cue) => cue.speakerId)?.speakerId) || '',
      speakerKey: shot.speakerRole || ids[0],
      start,
      end,
      originalEnd: end,
      merged: ids.length > 1,
      overlap: shot.metadata?.overlap === true,
      manualLock: ids.some((id) => cueById.get(id)?.manualLock),
    });
  }
  return turns.length ? turns : null;
}

function buildRawNodeMap(input = {}) {
  const map = new Map();
  const remember = (node, collection) => {
    if (!node || typeof node !== 'object') return;
    const id = node.id ?? node.nodeId;
    if (id === undefined || id === null) return;
    map.set(String(id), { ...node, __collection: collection });
  };

  for (const track of input.tracks || []) {
    for (const node of track.nodes || []) remember(node, 'track');
  }
  for (const node of input.cameraNodes || []) remember(node, 'cameraNode');
  for (const node of input.cameraTrack?.nodes || []) remember(node, 'cameraNode');
  for (const node of input.subtitles || []) remember(node, 'subtitle');
  for (const node of input.nodes || []) remember(node, node.__collection || 'unknown');
  return map;
}

function projectionCollections(projection) {
  const effective = projection?.effective || {};
  return {
    track: effective.tracks || [],
    cameraNode: effective.cuts || [],
    transition: effective.transitions || [],
    group: effective.groups || [],
    subtitle: effective.captions || [],
    dependency: effective.dependencies || [],
  };
}

// WP18-2：角色轨身份在投影区间上的兼容取值（trackId / characterId / metadata）。
function trackKeyOf(item) {
  if (!item) return null;
  const direct = item.trackId ?? item.characterId ?? item.roleId ?? null;
  if (direct !== null && direct !== undefined && String(direct) !== '') return String(direct);
  const meta = item.metadata || {};
  const nested = meta.trackId ?? meta.characterId ?? meta.roleId ?? meta.subject ?? null;
  return nested !== null && nested !== undefined && String(nested) !== '' ? String(nested) : null;
}

// WP18-2：下一话轮的说话承载卡（如 B 在 A 话轮尾部提前起势的 talk）不是“听者反应”，
// 即使起点落在当前 cue 窗内也必须参与话轮衔接 ripple；只有无自身 cue 归属的反应/伴随卡才保留。
const DIALOGUE_CARRIER_TYPES = new Set(['talk', 'speak', 'dialogue', 'say', 'line']);

function itemTypeOf(item) {
  return String(item?.type || item?.actionType || item?.metadata?.type || '').toLowerCase();
}

function intervalRangeOf(item) {
  const start = finiteNumber(item?.start);
  if (start === null) return null;
  let end = finiteNumber(item?.end);
  if (end === null) {
    const duration = finiteNumber(item?.duration);
    end = duration === null ? null : start + duration;
  }
  return end === null ? null : { start, end };
}

function isDialogueCarrierItem(item) {
  return DIALOGUE_CARRIER_TYPES.has(itemTypeOf(item));
}

function cueOwnsInterval(item, cues = []) {
  const key = trackKeyOf(item);
  const range = intervalRangeOf(item);
  if (!key || !range) return false;
  return (cues || []).some((cue) => {
    const speaker = String(cue?.speaker ?? cue?.roleId ?? cue?.characterId ?? cue?.trackId ?? '');
    if (!speaker || speaker !== key) return false;
    const cueStart = finiteNumber(cue.start);
    const cueEnd = finiteNumber(cue.end ?? (cueStart !== null && finiteNumber(cue.duration) !== null
      ? cueStart + Number(cue.duration)
      : null));
    if (cueStart === null || cueEnd === null) return false;
    return range.start < cueEnd - EPS && range.end > cueStart + EPS;
  });
}

function isProtectedParallelReaction(item, { seedTrackKey, dialogueStart, dialogueEnd, cues }) {
  if (!item || !seedTrackKey || trackKeyOf(item) === seedTrackKey) return false;
  const start = finiteNumber(item.start);
  if (start === null || dialogueStart === null || dialogueEnd === null) return false;
  const insideDialogueWindow = start >= dialogueStart - EPS && start < dialogueEnd - EPS;
  if (!insideDialogueWindow) return false;
  if (isDialogueCarrierItem(item) || cueOwnsInterval(item, cues)) return false;
  return true;
}

function matchIntervalId(item, id) {
  if (!item || id === null || id === undefined) return false;
  const target = String(id);
  return String(item.sourceNodeId || '') === target
    || String(item.id || '') === target
    || String(item.id || '').replace(/^effective:/, '') === target;
}

function findInterval(collections, targetType, nodeId) {
  const preferred = collections[targetType] || [];
  const found = preferred.find((item) => matchIntervalId(item, nodeId));
  if (found) return { interval: found, targetType };

  for (const [type, list] of Object.entries(collections)) {
    if (type === 'dependency') continue;
    const hit = list.find((item) => matchIntervalId(item, nodeId));
    if (hit) return { interval: hit, targetType: type };
  }
  return { interval: null, targetType };
}

function inferTargetType(interval, fallback) {
  if (fallback) return fallback;
  if (!interval) return 'track';
  if (interval.role === 'caption' || interval.type === 'subtitle') return 'subtitle';
  if (interval.role === 'group-window' || interval.role === 'derived-group-window') return 'group';
  if (interval.role === 'effective-cut' || interval.role === 'camera-authoring-point'
    || ['cut', 'shot', 'move', 'follow', 'orbit', 'rig'].includes(interval.type)) return 'cameraNode';
  return 'track';
}

function resolveExplicitBinding(bindings, turn) {
  const unscoped = bindings.find((binding) => binding
    && binding.nodeId
    && !binding.turnId
    && !binding.shotId
    && !(binding.cueIds || binding.sourceCueIds || []).length);

  for (const binding of bindings) {
    if (!binding) continue;
    if (binding.turnId && binding.turnId === turn.turnId) return binding;
    if (binding.shotId && binding.shotId === turn.shotId) return binding;
    const ids = new Set([...(binding.cueIds || []), ...(binding.sourceCueIds || [])].map(String));
    if (turn.cueIds.some((id) => ids.has(id))) return binding;
  }
  return unscoped || null;
}

// WP14-M：自动绑定在同组多张动作卡都与 cue 窗口重叠时，先做两步“不猜”的收窄：
//   ① 说话人能对上轨道角色（metadata.characterId / speaker）且唯一；
//   ② cue 起点落在唯一一张卡的区间内（真正的“这句话说在谁的动作上”）。
// 仍不唯一才返回歧义，交回显式绑定。
function preferAutoCandidate(turn, type, candidates) {
  const cueStart = finiteNumber(turn.start);
  const pickContaining = (pool, sourcePrefix) => {
    if (cueStart === null || !pool.length) return null;
    const containing = pool.filter((item) => {
      const start = finiteNumber(item.start);
      const end = intervalEnd(item);
      return start !== null && end !== null && start <= cueStart + EPS && cueStart < end - EPS;
    });
    if (containing.length === 1) {
      return {
        nodeId: containing[0].sourceNodeId || containing[0].id,
        targetType: type,
        interval: containing[0],
        bindingSource: `${sourcePrefix}-containing-start-${type}-overlap`,
      };
    }
    if (containing.length > 1) {
      // 同说话人多张卡（如 face 与紧跟其后的 nod）都覆盖 cue 起点时，
      // 取“起点最晚且不晚于 cue 起点”的那张——说话瞬间刚开始的动作才是这句话的承载卡。
      const starts = containing.map((item) => finiteNumber(item.start)).filter((v) => v !== null);
      if (starts.length) {
        const latest = Math.max(...starts);
        const latestItems = containing.filter((item) => {
          const s = finiteNumber(item.start);
          return s !== null && Math.abs(s - latest) <= EPS;
        });
        if (latestItems.length === 1) {
          return {
            nodeId: latestItems[0].sourceNodeId || latestItems[0].id,
            targetType: type,
            interval: latestItems[0],
            bindingSource: `${sourcePrefix}-latest-starting-${type}`,
          };
        }
        if (latestItems.length > 1) {
          // WP15-真实API：同一说话人同一刻常同时有“表演动作 + 位移动作”（如 shake_head@0 与 walk@0）。
          // 说话承载卡优先顺序：talk > 非移动表演动作 > 移动动作；位移时长是物理真值，不作为对白延长承载卡。
          const actionTypeOf = (item) => String(item.type || item.metadata?.type || '');
          const talkItems = latestItems.filter((item) => actionTypeOf(item) === 'talk');
          if (talkItems.length === 1) {
            return {
              nodeId: talkItems[0].sourceNodeId || talkItems[0].id,
              targetType: type,
              interval: talkItems[0],
              bindingSource: `${sourcePrefix}-talk-at-latest-start-${type}`,
            };
          }
          const nonMovement = latestItems.filter((item) => {
            const meta = getActionMeta(actionTypeOf(item));
            return meta && meta.movement !== true;
          });
          if (nonMovement.length === 1) {
            return {
              nodeId: nonMovement[0].sourceNodeId || nonMovement[0].id,
              targetType: type,
              interval: nonMovement[0],
              bindingSource: `${sourcePrefix}-non-movement-at-latest-start-${type}`,
            };
          }
          return {
            ambiguous: true,
            code: 'binding-ambiguous',
            candidateIds: latestItems.map((item) => item.sourceNodeId || item.id),
            targetType: type,
          };
        }
      }
    }
    return null;
  };
  if (type === 'track') {
    const speaker = speakerIdentityOf(turn);
    let bySpeaker = [];
    if (speaker) {
      bySpeaker = candidates.filter((item) => {
        const metadata = item.metadata || {};
        const owner = metadata.characterId ?? metadata.speaker ?? item.characterId ?? '';
        return String(owner) === speaker;
      });
      if (bySpeaker.length === 1) {
        return {
          nodeId: bySpeaker[0].sourceNodeId || bySpeaker[0].id,
          targetType: type,
          interval: bySpeaker[0],
          bindingSource: 'unique-speaker-track-overlap',
        };
      }
    }
    if (bySpeaker.length > 1) {
      const narrowed = pickContaining(bySpeaker, 'speaker');
      if (narrowed) return narrowed;
      return null;
    }
    // WP15-B：说话人有明确映射但没有任何他自己的重叠动作时，不落到别人的动作上。
    // 仅当所有候选都未声明说话人且全局只剩唯一一张重叠卡时，才视为“未映射但无歧义”。
    if (speaker) {
      const mappedOthers = candidates.filter((item) => {
        const metadata = item.metadata || {};
        const owner = metadata.characterId ?? metadata.speaker ?? item.characterId ?? '';
        return String(owner) !== '';
      });
      if (mappedOthers.length > 0 || candidates.length !== 1) {
        return {
          unresolved: true,
          code: 'speaker-action-not-found',
          speaker,
          candidateIds: candidates.map((item) => item.sourceNodeId || item.id),
        };
      }
    }
  }
  return pickContaining(candidates, 'unique');
}

function autoBindTurn(turn, collections, convergeId, targetType) {
  const requiredStart = turn.start;
  const requiredEnd = turn.end;
  const searchTypes = targetType ? [targetType] : ['track', 'group', 'cameraNode'];

  for (const type of searchTypes) {
    const candidates = (collections[type] || []).filter((item) => {
      const start = finiteNumber(item.start);
      const end = intervalEnd(item);
      if (start === null || end === null) return false;
      if (convergeId && item.convergeId && String(item.convergeId) !== String(convergeId)) return false;
      return overlap(requiredStart, requiredEnd, start, end);
    });
    if (!candidates.length) continue;
    if (candidates.length === 1) {
      if (type === 'track') {
        const speaker = speakerIdentityOf(turn);
        const metadata = candidates[0].metadata || {};
        const owner = String(metadata.characterId ?? metadata.speaker ?? candidates[0].characterId ?? '');
        if (speaker && owner && owner !== speaker) {
          return {
            unresolved: true,
            code: 'speaker-action-not-found',
            speaker,
            candidateIds: [candidates[0].sourceNodeId || candidates[0].id],
          };
        }
      }
      return {
        nodeId: candidates[0].sourceNodeId || candidates[0].id,
        targetType: type,
        interval: candidates[0],
        bindingSource: `unique-effective-${type}-overlap`,
      };
    }
    const preferred = preferAutoCandidate(turn, type, candidates);
    if (preferred) return preferred;
    return {
      ambiguous: true,
      code: 'binding-ambiguous',
      candidateIds: candidates.map((item) => item.sourceNodeId || item.id),
      targetType: type,
    };
  }
  return null;
}

function classifyBoundNode({ nodeId, targetType, interval, rawNode, convergeId }) {
  const type = rawNode?.type || interval?.type || (targetType === 'subtitle' ? 'subtitle' : 'unknown');
  if (targetType === 'subtitle') {
    return classifyDurationConsumer('subtitle', { consumerKind: 'subtitle' });
  }
  if (targetType === 'group') {
    return classifyDurationConsumer(type || 'group', { consumerKind: 'group' });
  }
  if (targetType === 'cameraNode') {
    const consumed = rawNode
      ? undefined
      : interval?.durationSource !== 'cut-boundary'
        && interval?.durationSource !== 'group-window-close'
        && interval?.durationSource !== 'tail-duration-close';
    return classifyDurationConsumer(type, {
      consumerKind: 'camera',
      durationConsumed: rawNode ? undefined : consumed,
      node: rawNode || { type, ...(interval?.metadata || {}) },
    });
  }

  const meta = rawNode?.type ? getActionMeta(rawNode.type) : {};
  return classifyDurationConsumer(type, meta);
}

function findNextDownstreamStart(collections, nodeId, boundEnd, excludeIds = [], ignoredTrackIds = null) {
  const excluded = new Set([String(nodeId), ...[...(excludeIds || [])].map(String)]);
  const ignored = ignoredTrackIds instanceof Set ? ignoredTrackIds : new Set();
  let next = null;
  for (const list of [collections.track, collections.cameraNode, collections.subtitle, collections.group]) {
    for (const item of list || []) {
      const id = item.sourceNodeId || item.id;
      if (!id || excluded.has(String(id))) continue;
      const start = finiteNumber(item.start);
      if (start === null || start < boundEnd - EPS) continue;
      // 仅对真实可移动节点求“最近下游”；派生的 group-window 无 sourceNodeId 不参与。
      if (!item.sourceNodeId) continue;
      // WP18-2：被判定为“对白窗内并行反应”的他轨卡不是本编辑点的碰撞边界；
      // 但下一话轮承载卡/窗后节点不在此集合中，仍参与全局下游判定。
      if (list === collections.track && ignored.has(String(id))) continue;
      if (next === null || start < next) next = start;
    }
  }
  return next;
}

function itemBelongsToGroup(item, group) {
  if (!item || !group) return false;
  const groupConvergeId = group.convergeId ?? null;
  if (groupConvergeId !== null && item.convergeId !== undefined && item.convergeId !== null
    && String(item.convergeId) === String(groupConvergeId)) return true;
  const members = group.metadata?.members;
  if (Array.isArray(members)) {
    const itemId = String(item.sourceNodeId || item.id || ''); const itemChar = String(item.metadata?.characterId ?? item.metadata?.subject ?? item.characterId ?? '');
    return members.some((member) => {
      const memberId = typeof member === 'string' ? member : (member?.nodeId ?? member?.id ?? member?.sourceNodeId ?? '');
      return memberId !== '' && (String(memberId) === itemId || String(memberId) === itemChar);
    });
  }
  return false;
}

function resolveTurnGroup(collections, { cueStart, boundStart, boundEnd, interval } = {}) {
  const groups = collections.group || [];
  if (!groups.length) return null;
  const cue = finiteNumber(cueStart);
  const start = finiteNumber(boundStart) ?? cue;
  const end = finiteNumber(boundEnd);
  if (start === null || end === null) return null;

  const overlapLength = (group) => {
    const gs = finiteNumber(group.start);
    const ge = intervalEnd(group);
    if (gs === null || ge === null) return 0;
    return Math.max(0, Math.min(end, ge) - Math.max(start, gs));
  };

  // WP15-B：优先使用稳定身份（动作 convergeId / 组 members），不再靠重叠面积猜组。
  const boundCid = interval?.convergeId;
  if (boundCid !== null && boundCid !== undefined && String(boundCid) !== '') {
    const byCid = groups.filter((g) => String(g.convergeId || g.sourceNodeId || g.id) === String(boundCid));
    if (byCid.length === 1) return byCid[0];
    if (byCid.length > 1) {
      return { ambiguous: true, code: 'group-identity-ambiguous', candidateIds: byCid.map((g) => g.sourceNodeId || g.id) };
    }
  }
  // 成员身份只在“组窗口确实覆盖当前绑定区间”时成立。多组共享同一批角色成员时，
  // 如果只看 members 会把动作/对白误判成同时属于所有组（例如开场组 0–2s 与片尾组 16–18s 都写 group=A,B）。
  // 先按窗口重叠收窄；无重叠时继续走下面的确定性窗口回退，最终无组覆盖则返回 null。
  const byMembership = groups.filter((g) => itemBelongsToGroup(interval, g) && overlapLength(g) > EPS);
  if (byMembership.length === 1) return byMembership[0];
  if (byMembership.length > 1) {
    return { ambiguous: true, code: 'group-identity-ambiguous', candidateIds: byMembership.map((g) => g.sourceNodeId || g.id) };
  }

  const containingStart = groups.filter((group) => {
    const gs = finiteNumber(group.start);
    const ge = intervalEnd(group);
    return gs !== null && ge !== null && start >= gs - EPS && start < ge - EPS;
  });
  if (containingStart.length === 1) return containingStart[0];
  if (containingStart.length > 1) {
    return { ambiguous: true, code: 'group-identity-ambiguous', candidateIds: containingStart.map((g) => g.sourceNodeId || g.id) };
  }

  const overlapping = groups
    .map((group) => ({ group, overlap: overlapLength(group) }))
    .filter((item) => item.overlap > EPS);
  if (overlapping.length === 1) return overlapping[0].group;
  if (overlapping.length > 1) {
    return { ambiguous: true, code: 'group-identity-ambiguous', candidateIds: overlapping.map((item) => item.group.sourceNodeId || item.group.id) };
  }
  return null;
}

/**
 * WP14-M：ripple 策略由 options/mode 决定：
 *   - 'minimal-collision'（默认）：先看最近下游起点；空档吸收则不产生 ripple；
 *     会碰撞时只推“刚好不重叠”（shiftDelta = 延长后终点 - 最近下游起点），下游整体随移。
 *   - 'rigid'（保留的显式策略）：所有起点 >= 原结束时间的下游整体右移完整缺口。
 */
function buildRipplePreview({
  projection, collections, convergeId, group, boundStart, boundEnd, nodeId, delta, shotPlan, mode = 'minimal-collision', excludeIds = [], cues = [],
}) {
  if (!projection || delta <= EPS || boundEnd === null) return null;

  const excludedIds = new Set([String(nodeId), ...excludeIds.map(String)]);
  const rigid = mode === 'rigid';
  const extendedEnd = boundEnd + delta;
  // WP18-2：对白场景窗左缘=被延长动作起点，右缘=延长后期望终点（通常即字幕 cue 右缘）。
  const dialogueStart = finiteNumber(boundStart);
  const dialogueEnd = extendedEnd;
  const seedInterval = (collections.track || []).find((item) => matchIntervalId(item, nodeId)) || null;
  const seedTrackKey = trackKeyOf(seedInterval);

  // 先识别对白窗内、无自身 cue 归属的他轨反应/伴随卡；它们既不做碰撞边界，也不进平移闭包。
  const keptInDialogueWindow = [];
  const keptParallelIds = new Set();
  for (const item of collections.track || []) {
    const id = item.sourceNodeId || item.id;
    if (!id || excludedIds.has(String(id))) continue;
    if (!isProtectedParallelReaction(item, { seedTrackKey, dialogueStart, dialogueEnd, cues })) continue;
    keptParallelIds.add(String(id));
    keptInDialogueWindow.push({
      id: String(id),
      start: finiteNumber(item.start),
      end: intervalEnd(item),
      trackKey: trackKeyOf(item),
      reason: 'parallel-reaction-inside-dialogue-window',
    });
  }

  let boundary = boundEnd;
  let shiftDelta = delta;
  if (!rigid) {
    const nextStart = findNextDownstreamStart(
      collections, nodeId, boundEnd, excludedIds, keptParallelIds,
    );
    if (nextStart === null) return null;
    if (nextStart >= extendedEnd - EPS) return null;
    boundary = nextStart;
    shiftDelta = Number((extendedEnd - nextStart).toFixed(6));
  }

  const closure = buildClosure({
    convergeId: convergeId || group?.convergeId || null,
    group,
    cutTime: boundStart,
    endTime: boundEnd,
    seedIds: [nodeId],
    members: group?.metadata?.members || [],
    tracks: collections.track,
    cameras: [...collections.group, ...collections.cameraNode],
    captions: collections.subtitle,
    dependencies: collections.dependency,
    shotPlan,
  });
  if (!Array.isArray(closure.transitionIds)) closure.transitionIds = [];

  const appendUnique = (list, id) => {
    const value = String(id);
    if (value && !list.includes(value)) list.push(value);
  };

  for (const item of collections.track) {
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    if (start !== null && start >= boundary - EPS && !excludedIds.has(String(id))) {
      appendUnique(closure.nodeIds, id);
    }
  }
  for (const item of collections.cameraNode) {
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    if (start !== null && start >= boundary - EPS && !excludedIds.has(String(id))) {
      appendUnique(closure.cameraCopyIds, id);
    }
  }
  // WP15-ripple：同一开始时刻可能有多个镜头作者节点（主镜头 cid + 同刻机位副本）。
  // 有效投影只保留同刻 tie-break 的胜者（通常是 lane 副本），但宏文档里主镜头节点仍真实存在；
  // 若只平移 effective 胜者，主镜头会留在旧时刻并在重放/重导入时重新切出一刀（动作与镜头重新错位）。
  // 因此下游平移闭包必须同时覆盖所有起点不早于 boundary 的镜头作者节点。
  const authoringCuts = projection?.authoring?.cuts || [];
  for (const item of authoringCuts) {
    if (!['cut', 'shot'].includes(item.type)) continue;
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    if (start !== null && start >= boundary - EPS && id && !excludedIds.has(String(id))) {
      appendUnique(closure.cameraCopyIds, id);
    }
  }
  // WP18-2：fade_in/fade_out 等转场不在 cuts 选择器里，但属于相机轨真实节点，
  // 必须随 ripple 右移，否则片尾淡出会停在旧时刻、出现转场早于最后动作结束的倒挂。
  for (const item of collections.transition || []) {
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    if (start !== null && start >= boundary - EPS && id && !excludedIds.has(String(id))) {
      appendUnique(closure.transitionIds, id);
    }
  }
  // 多汇流组顺序 ripple：下游汇流组窗口必须和它内部的镜头/动作一起右移，否则窗口留在旧时间会与后续卡片错位。
  for (const item of collections.group || []) {
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    const currentGroupId = group ? (group.sourceNodeId || group.id) : null;
    if (start !== null && start >= boundary - EPS && id && String(id) !== String(currentGroupId) && !excludedIds.has(String(id))) {
      appendUnique(closure.groupIds, id);
    }
  }
  for (const item of collections.subtitle) {
    const start = finiteNumber(item.start);
    const id = item.sourceNodeId || item.id;
    if (start !== null && start >= boundary - EPS && !excludedIds.has(String(id))) {
      appendUnique(closure.captionIds, id);
    }
  }
  for (const dep of collections.dependency) {
    const toId = dep.metadata?.toNodeId;
    if (toId) appendUnique(closure.nodeIds, toId);
  }

  // WP11：closure 生成时包含 seed/当前组/窗内字幕用于影响分析；真正会随 ripple 右移的
  // 只有起点不早于平移分界（rigid=boundEnd / minimal=最近下游起点）的成员。
  const startOfId = (id) => {
    for (const list of [collections.track, collections.cameraNode, collections.transition, collections.subtitle, collections.group, authoringCuts]) {
      const hit = (list || []).find((item) => matchIntervalId(item, id));
      if (hit) return finiteNumber(hit.start);
    }
    return null;
  };
  const onlyDownstream = (ids, exclude = null) => [...new Set((ids || []).map(String))]
    .filter((id) => id && id !== exclude && !excludedIds.has(id))
    .filter((id) => {
      const start = startOfId(id);
      return start !== null && start >= boundary - EPS;
    });
  // WP18-2：对白窗内的并行轨反应卡即使被 buildClosure/依赖边带入，也不进入实际平移集合。
  const nodeIds = onlyDownstream(closure.nodeIds, String(nodeId))
    .filter((id) => !keptParallelIds.has(id));
  const cameraCopyIds = onlyDownstream(closure.cameraCopyIds, String(nodeId));
  const captionIds = onlyDownstream(closure.captionIds, String(nodeId));
  const groupIds = onlyDownstream(closure.groupIds, String(nodeId));
  const transitionIds = onlyDownstream(closure.transitionIds, String(nodeId));
  const dependencyEdgeIds = (closure.dependencyEdgeIds || []).filter((edgeId) => {
    const dep = collections.dependency.find((item) => String(item.id || '') === String(edgeId));
    if (!dep) return false;
    const fromId = dep.sourceNodeId || dep.metadata?.fromNodeId || dep.from;
    const toId = dep.metadata?.toNodeId || dep.toNodeId || dep.to;
    return nodeIds.includes(String(toId)) || (fromId && nodeIds.includes(String(fromId)));
  });

  // WP14-M4：被右移的成员若属于当前组，且右移后的结束时间越过当前组窗口 end，
  // 在同一条 shiftTimelineRange 里带上 groupExtension，由执行器原子延长组窗口。
  let groupExtension = null;
  if (group && shiftDelta > EPS) {
    const groupNodeId = group.sourceNodeId || (group.id && !String(group.id).startsWith('group-window:') ? group.id : null);
    const groupEnd = intervalEnd(group);
    if (groupNodeId && groupEnd !== null) {
      const moved = new Set([...nodeIds, ...cameraCopyIds, ...captionIds].map(String));
      let requiredEnd = null;
      const groupStart = finiteNumber(group.start);
      // 种子动作本身不在右移集合里（它只被延长）：若它属于当前组窗口，组尾至少要包住延长后的终点。
      if (groupStart !== null && groupEnd !== null && boundStart !== null
        && boundStart >= groupStart - EPS && boundStart < groupEnd + EPS) {
        requiredEnd = boundEnd + delta;
      }
      for (const list of [collections.track, collections.cameraNode, collections.subtitle]) {
        for (const item of list || []) {
          const id = String(item.sourceNodeId || item.id || '');
          if (!moved.has(id)) continue;
          // WP15-B：只有真正属于当前组的对象才能把当前组窗口撑大。
          // 若仅按“起点落在当前组窗口”判断，前一组的窗口延长后会把后一组的动作吞进来，
          // 造成组窗连锁膨胀并与后组重叠；这里先按 convergeId/members 校验归属。
          if (!itemBelongsToGroup(item, group)) continue;
          // 只把“原本就在当前组窗口内”的成员算作本组需要包住的对象；
          // 后续组的动作/镜头由 shiftTimelineRange 随闭包整体右移，不能把本组窗口一路拉到片尾（会盖住后续汇流卡片）。
          const itemStart = finiteNumber(item.start);
          const inCurrentWindow = groupStart !== null && groupEnd !== null
            && itemStart !== null && itemStart >= groupStart - EPS && itemStart < groupEnd - EPS;
          if (!inCurrentWindow) continue;
          const end = authoredIntervalEnd(item);
          if (end === null) continue;
          const shiftedEnd = end + shiftDelta;
          if (requiredEnd === null || shiftedEnd > requiredEnd) requiredEnd = shiftedEnd;
        }
      }
      if (requiredEnd !== null && requiredEnd > groupEnd + EPS) {
        groupExtension = {
          nodeId: String(groupNodeId),
          start: Number(group.start),
          fromEnd: Number(groupEnd.toFixed(6)),
          toEnd: Number(requiredEnd.toFixed(6)),
          duration: Number((requiredEnd - group.start).toFixed(6)),
        };
      }
    }
  }

  // WP15-ripple：动作延长后若下游镜头切点被推后，包含该动作的前一镜（boundary 前最后一个有效切点）
  // 的声明 duration 也必须同步拉长到新切点，否则宏文本里镜头 dur 与动作终点不一致，重导入后容易被误判越镜。
  let shotExtension = null;
  const effectiveCuts = collections.cameraNode || [];
  const hasCutAtBoundary = effectiveCuts.some((item) => {
    const s = finiteNumber(item.start);
    return s !== null && Math.abs(s - boundary) <= EPS;
  });
  if (hasCutAtBoundary) {
    const prior = effectiveCuts
      .filter((item) => {
        const s = finiteNumber(item.start);
        const e = intervalEnd(item);
        return s !== null && e !== null && s < boundary - EPS && Math.abs(e - boundary) <= 0.05;
      })
      .sort((a, b) => finiteNumber(b.start) - finiteNumber(a.start))[0];
    const priorId = prior ? (prior.sourceNodeId || prior.id) : null;
    const priorStart = prior ? finiteNumber(prior.start) : null;
    const priorEnd = prior ? intervalEnd(prior) : null;
    if (priorId && priorStart !== null && priorEnd !== null) {
      const targetEnd = boundary + shiftDelta;
      if (targetEnd > priorEnd + EPS) {
        shotExtension = {
          nodeId: String(priorId),
          start: Number(priorStart.toFixed(6)),
          fromDuration: Number((priorEnd - priorStart).toFixed(6)),
          toDuration: Number((targetEnd - priorStart).toFixed(6)),
        };
      }
    }
  }

  return {
    delta: Number(shiftDelta.toFixed(6)),
    requiredDelta: Number(delta.toFixed(6)),
    rippleMode: rigid ? 'rigid' : 'minimal-collision',
    rangeStart: Number(boundary.toFixed(6)),
    start: Number(boundary.toFixed(6)),
    shiftMode: 'after-range-start-inclusive',
    closure: {
      nodeIds,
      cameraCopyIds,
      captionIds,
      groupIds,
      transitionIds,
      dependencyEdgeIds,
    },
    ...(keptInDialogueWindow.length ? { keptInDialogueWindow } : {}),
    ...(groupExtension ? { groupExtension } : {}),
    ...(shotExtension ? { shotExtension } : {}),
    unresolvedDependencies: closure.unresolvedDependencies,
    postShiftConflicts: [],
    note: '只读影响预览；W9-03 执行 shiftTimelineRange 前仍需运行实际冲突校验与统一事务。',
  };
}

function makeOp({ op, target, args, reason, risk, idempotencyKey, requiresConfirmation = false, companionKeys = null }) {
  return {
    op,
    idempotencyKey,
    target,
    args,
    reason,
    risk,
    requiresConfirmation,
    ...(Array.isArray(companionKeys) && companionKeys.length ? { companionKeys: companionKeys.map(String) } : {}),
  };
}

function cloneIntervalList(list) {
  return Array.isArray(list) ? list.map((item) => (item && typeof item === 'object' ? { ...item } : item)) : [];
}

function foldOperationsIntoWorkingTimeline({ operations, startIndex, collections, rawNodes, cuesById, workingCues }) {
  // WP15-A：预演折叠与真实事务共用 timing-state-reducer 的时间字段迁移规则。
  // 这里传入的是规划器工作副本中的 collections / workingCues / rawNodes，不改宿主。
  const state = { collections, rawNodes, cues: workingCues || cuesById };
  const folded = [];
  for (const op of operations.slice(startIndex)) {
    const result = applyTimingOperationToDraft(state, op);
    if (result && result.ok === false) {
      folded.push({ op: op?.op || null, ok: false, code: result.code || 'fold-failed' });
    }
  }
  return { folded };
}

/**
 * @param {object} input cues/dialogue/projection/shotPlan/bindings/nodes
 * @param {object} options convergeId、padding、policies、锁集合和显式授权
 */
export function buildDialogueTimingPlan(input = {}, options = {}) {
  const request = {
    schema: 'voxel.w9-timing-request/v1',
    convergeId: options.convergeId || input.convergeId || null,
    scope: options.scope || input.scope || {},
    dialogue: {
      source: input.shotPlan ? 'shotPlan' : (input.projection ? 'projection' : 'cues'),
      cues: normalizeCues(input),
    },
    policies: {
      extendAction: options.extendAction || input.policies?.extendAction || 'ask',
      ripple: options.ripple || input.policies?.ripple || 'ask',
      reactionShots: options.reactionShots || input.policies?.reactionShots || 'ask',
      overlapDialogue: options.overlapDialogue || input.policies?.overlapDialogue || 'ask',
      minShotDuration: finiteNumber(options.minShotDuration ?? input.policies?.minShotDuration),
      tailPadding: finiteNumber(options.tailPadding ?? input.policies?.tailPadding) ?? 0,
      headPadding: finiteNumber(options.headPadding ?? input.policies?.headPadding) ?? 0,
      // WP10-B：开启后，动作延长改用 W11 已注册 op（保留显式策略 / 关键表演改 hold-tail），默认关闭保持历史 setNodeDuration。
      usePlaybackPolicies: options.usePlaybackPolicies === true || input.policies?.usePlaybackPolicies === true,
      // WP14-M3：ripple 移动策略；默认最小碰撞后移，rigid 为显式保留的整段右移。
      rippleShift: (options.rippleShift || input.policies?.rippleShift) === 'rigid' ? 'rigid' : 'minimal-collision',
    },
  };

  // WP48：可选策略（不进 request 指纹，默认 'auto' 完全不影响手动 W9/显式确认路径）：
  // 'keep-authored' 用于外部宏导入自动流水线——未证明播放消费方式的 idle 等 performance-window
  // 不生成拉长+涟漪候选，避免导入桥随后整批 confirmPending 把开场 idle 拉长顶走第一刀。
  const keepUnprovenWindowCarrier = (options.performanceWindowCarrier || input.policies?.performanceWindowCarrier || 'auto') === 'keep-authored';

  const requestFingerprint = fingerprint(request);
  const planId = `w9timing_${requestFingerprint}`;
  const projection = input.projection?.schema === 'voxel.timeline-projection/v1' ? input.projection : null;
  const convergeId = request.convergeId;
  // 顺序规划会把已生成候选虚拟折叠进工作副本；不能直接改 projection/input 中的原对象。
  const collections = (() => {
    const source = projectionCollections(projection);
    return {
      track: cloneIntervalList(source.track),
      cameraNode: cloneIntervalList(source.cameraNode),
      transition: cloneIntervalList(source.transition),
      group: cloneIntervalList(source.group),
      subtitle: cloneIntervalList(source.subtitle),
      dependency: cloneIntervalList(source.dependency),
    };
  })();
  const rawNodes = new Map([...buildRawNodeMap(input)].map(([id, node]) => [
    id,
    node && typeof node === 'object' ? { ...node } : node,
  ]));
  const group = convergeId && projection ? resolveGroupWindow(convergeId, projection) : null;
  const cues = request.dialogue.cues;
  const cueById = new Map(cues.map((cue) => [cue.cueId, cue]));
  const workingCues = cues.map((cue) => ({ ...cue }));
  const workingCueById = new Map(workingCues.map((cue) => [cue.cueId, cue]));
  const turns = turnsFromShotPlan(input.shotPlan, cueById) || mergeCueTurns(cues, options.mergeGap ?? DEFAULT_MERGE_GAP);
  const bindings = [
    ...(Array.isArray(input.bindings) ? input.bindings : []),
    ...(Array.isArray(options.bindings) ? options.bindings : []),
    ...(input.binding || options.binding ? [input.binding || options.binding] : []),
  ];
  const lockedNodeIds = new Set([
    ...(options.lockedNodeIds || []),
    ...(input.overrides?.lockedNodeIds || []),
  ].map(String));
  const lockedCueIds = new Set([
    ...(options.lockedCueIds || []),
    ...(input.overrides?.lockedCueIds || []),
    ...cues.filter((cue) => cue.manualLock).map((cue) => cue.cueId),
  ].map(String));

  const gaps = [];
  const operations = [];
  const conflicts = [];
  const warnings = [];
  let blocked = false;
  let needsConfirmation = false;

  if (input.shotPlan && Array.isArray(input.shotPlan.warnings)) {
    for (const warning of input.shotPlan.warnings) {
      warnings.push(`${warning.code || 'shot-plan-warning'}: ${warning.message || warning.turnId || ''}`.trim());
    }
  }

  for (const originalTurn of turns) {
    const turnCues = originalTurn.cueIds
      .map((cueId) => workingCueById.get(cueId))
      .filter(Boolean);
    const turnStartValues = turnCues.map((cue) => finiteNumber(cue.start)).filter(Number.isFinite);
    const turnEndValues = turnCues.map((cue) => finiteNumber(cue.end)).filter(Number.isFinite);
    const turnStart = turnStartValues.length ? Math.min(...turnStartValues) : finiteNumber(originalTurn.start);
    const turnEnd = turnEndValues.length ? Math.max(...turnEndValues) : finiteNumber(originalTurn.end);
    const turn = {
      ...originalTurn,
      ...(turnStart !== null ? { start: turnStart } : {}),
      ...(turnEnd !== null ? { end: turnEnd } : {}),
    };
    const currentCueObjectIds = turnCues
      .flatMap((cue) => [cue.cueId, cue.captionId])
      .filter((id) => id !== null && id !== undefined)
      .map(String);
    const operationStartIndex = operations.length;

    if (turn.overlap && request.policies.overlapDialogue === 'ask') {
      needsConfirmation = true;
      conflicts.push({
        code: 'overlapping-dialogue',
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        message: '检测到重叠对白；W9-02 不删除、不合并 cue，需要保留/拆分策略。',
        choices: ['keep', 'split', 'ask'],
      });
    }

    const requiredStart = turn.start - request.policies.headPadding;
    const requiredEnd = turn.end + request.policies.tailPadding;
    const requiredSpeechDuration = turn.end - turn.start;
    const requiredDuration = requiredEnd - requiredStart;

    let binding = resolveExplicitBinding(bindings, turn);
    let interval = null;
    let targetType = binding?.targetType || options.targetType || null;
    let bindingSource = binding ? 'explicit-binding' : null;
    let ambiguous = null;

    if (binding?.nodeId) {
      const resolved = findInterval(collections, targetType, binding.nodeId);
      interval = resolved.interval;
      targetType = resolved.targetType;
    } else if (binding && (binding.groupId || binding.cameraId || binding.trackId || binding.subtitleId)) {
      const nodeId = binding.nodeId || binding.groupId || binding.cameraId || binding.trackId || binding.subtitleId;
      targetType = binding.targetType
        || (binding.subtitleId ? 'subtitle' : binding.cameraId ? 'cameraNode' : binding.groupId ? 'group' : 'track');
      binding = { ...binding, nodeId };
      const resolved = findInterval(collections, targetType, nodeId);
      interval = resolved.interval;
    } else if (projection) {
      const auto = autoBindTurn(turn, collections, convergeId, targetType);
      if (auto?.ambiguous || auto?.unresolved) {
        ambiguous = auto;
      } else if (auto) {
        binding = { nodeId: auto.nodeId, targetType: auto.targetType };
        interval = auto.interval;
        targetType = auto.targetType;
        bindingSource = auto.bindingSource;
      }
    }

    if (!binding?.nodeId || !interval) {
      needsConfirmation = true;
      const bindingConflictCode = ambiguous ? (ambiguous.code || 'binding-ambiguous') : 'binding-unresolved';
      const gap = {
        gapId: `gap:${turn.turnId}`,
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        speaker: turn.speaker || '',
        groupId: group?.sourceNodeId || group?.id || null,
        trackId: null,
        cameraId: null,
        subtitleId: null,
        requiredSpeechDuration,
        requiredDuration,
        availableDuration: null,
        deficit: null,
        reasons: [bindingConflictCode],
      };
      gaps.push(gap);
      conflicts.push({
        code: bindingConflictCode,
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        speaker: turn.speaker || '',
        groupId: gap.groupId,
        candidateIds: ambiguous?.candidateIds || [],
        message: bindingConflictCode === 'speaker-action-not-found'
          ? '说话人有明确角色映射，但该说话人没有覆盖此对白的动作卡；不借用其他角色的动作。'
          : 'cue/turn 与动作、组或相机区间没有唯一稳定绑定；不猜测目标节点。',
        choices: bindingConflictCode === 'speaker-action-not-found'
          ? ['add-speaker-action', 'explicit-binding', 'select-track']
          : ['select-track', 'select-group', 'select-camera'],
      });
      continue;
    }

    const nodeId = String(binding.nodeId);
    targetType = inferTargetType(interval, targetType);
    const start = intervalEnd({ start: interval.start, end: null, duration: 0 }) === null ? null : finiteNumber(interval.start);
    const end = intervalEnd(interval);
    const rawNode = rawNodes.get(nodeId) || null;
    const semantic = classifyBoundNode({ nodeId, targetType, interval, rawNode, convergeId });
    // WP10-B：投影已携带 W11 编译窗口；规划器显式消费，避免仍只看线性 start/end。
    const playbackCompiled = interval?.playbackCompiled || null;
    const playbackPolicy = interval?.playback && interval.playback.mode !== 'legacy'
      ? interval.playback
      : null;
    const playbackSummary = playbackCompiled ? {
      available: playbackCompiled.available === true,
      code: playbackCompiled.code ?? null,
      mode: playbackCompiled.mode ?? null,
      policyMode: playbackCompiled.policyMode ?? playbackPolicy?.mode ?? null,
      windowDuration: playbackCompiled.windowDuration ?? null,
      clipDuration: playbackCompiled.clipDuration ?? null,
      contactWindow: playbackCompiled.contactWindow ?? null,
      freezeWindow: playbackCompiled.freezeWindow ?? null,
      tailStartW: playbackCompiled.tailStartW ?? null,
      playEndW: playbackCompiled.playEndW ?? null,
      warnings: playbackCompiled.warnings || [],
    } : null;
    const availableDuration = start !== null && end !== null ? end - start : null;
    // 只有“尾端不足”才由延长 duration 解决；动作起点晚于 cue 起点是头部偏移（head gap），
    // 不能用加长 duration 补，否则每次重算都会把同一段 head gap 再次叠加到时长上（2.6→3.0→3.4…）。
    const deficit = availableDuration === null
      ? null
      : Math.max(0, requiredEnd - end);
    // 全局时间线模式没有单一 convergeId；按当前动作/对白实际重叠的汇流窗解析本组，
    // 用于延长组窗和构造 ripple 闭包，避免多组场景只移动下游而漏掉当前组。
    const resolvedTurnGroup = group || resolveTurnGroup(collections, {
      cueStart: turn.start,
      boundStart: start,
      boundEnd: end,
      interval,
    });
    let turnGroup = resolvedTurnGroup;
    if (resolvedTurnGroup?.ambiguous) {
      turnGroup = null;
      needsConfirmation = true;
      conflicts.push({
        code: 'group-identity-ambiguous',
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        targetIds: [nodeId],
        candidateIds: resolvedTurnGroup.candidateIds || [],
        message: '动作/对白可能属于多个汇流组且缺少稳定 convergeId/members 归属；不按窗口重叠面积猜测当前组。',
        choices: ['bind-converge-id', 'select-group'],
      });
    }
    const turnGroupId = turnGroup?.sourceNodeId || turnGroup?.id
      || (targetType === 'group' ? nodeId : null);

    const gap = {
      gapId: `gap:${turn.turnId}:${nodeId}`,
      turnId: turn.turnId,
      cueIds: turn.cueIds,
      groupId: turnGroupId,
      trackId: targetType === 'track' ? nodeId : null,
      cameraId: targetType === 'cameraNode' ? nodeId : null,
      subtitleId: targetType === 'subtitle' ? nodeId : null,
      bindingSource: binding.bindingSource || bindingSource,
      durationRole: semantic.durationRole,
      automationStatus: semantic.automationStatus,
      requiredSpeechDuration: Number(requiredSpeechDuration.toFixed(6)),
      requiredDuration: Number(requiredDuration.toFixed(6)),
      availableDuration,
      deficit,
      ...(playbackSummary ? { playback: playbackSummary } : {}),
      reasons: [],
    };

    // WP39-A2：战斗表演动作（武器/格斗）不充当对白承载卡。必须在任何 available-window-unclosed /
    //   needsConfirmation / 手动锁 / ripple 分支之前判定并跳过；它是作者有意的画面字幕，不是错误。
    // 后审计修正：原代码引用未定义变量 node（interval.type 为空或 rawNode 为空时会抛 ReferenceError），
    //   统一改为本作用域真实存在的 interval/rawNode；且放到 deficit 与窗口闭合判定之前统一跳过。
    let preTrackDecision = null;
    if (targetType === 'track') {
      preTrackDecision = resolveDurationExtensionDecision({
        targetType,
        type: interval?.type || rawNode?.type || '',
        node: rawNode || {},
        asDialogueCarrier: true,
      });
      if (preTrackDecision.blocked && preTrackDecision.code === 'combat-action-not-dialogue-carrier') {
        if (!gap.reasons.includes(preTrackDecision.code)) gap.reasons.push(preTrackDecision.code);
        gap.skippedAsDialogueCarrier = true;
        gap.carrierSkipReason = preTrackDecision.reason || '';
        warnings.push(`${preTrackDecision.code}: cue ${turn.cueIds.join(',')} 绑定的 ${nodeId} 属战斗表演动作，字幕作画面提示，不延长动作时长`);
        gaps.push(gap);
        continue;
      }
    }

    if (availableDuration === null) {
      blocked = true;
      gap.reasons.push('available-window-unclosed');
      conflicts.push({
        code: 'available-window-unclosed',
        targetIds: [nodeId],
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        message: '绑定区间缺少可闭合结束时间；不能生成精确延长量。',
      });
      gaps.push(gap);
      continue;
    }

    const manuallyLocked = lockedNodeIds.has(nodeId)
      || rawNode?.manualOverride === true
      || rawNode?.durationLock === true
      || rawNode?.durationLocked === true;

    if (deficit > EPS) {
      if (manuallyLocked && options.allowOverwriteManual !== true) {
        blocked = true;
        gap.reasons.push('manual-override-conflict');
        conflicts.push({
          code: 'manual-override-conflict',
          targetIds: [nodeId],
          turnId: turn.turnId,
          cueIds: turn.cueIds,
          deficit: Number(deficit.toFixed(6)),
          message: '目标 duration 已手动锁定；未显式授权覆盖时不生成写入操作。',
          choices: ['keep-manual-duration', 'allow-overwrite-manual', 'move-downstream-range'],
        });
      } else if (request.policies.extendAction === 'never') {
        blocked = true;
        gap.reasons.push('extension-policy-denied');
        conflicts.push({
          code: 'extension-policy-denied',
          targetIds: [nodeId],
          turnId: turn.turnId,
          cueIds: turn.cueIds,
        });
      } else if (targetType === 'cameraNode' && semantic.durationRole === 'camera-coverage-boundary') {
        needsConfirmation = true;
        gap.reasons.push('camera-coverage-requires-range-or-cut-op');
        conflicts.push({
          code: 'camera-coverage-boundary',
          targetIds: [nodeId],
          turnId: turn.turnId,
          cueIds: turn.cueIds,
          deficit: Number(deficit.toFixed(6)),
          message: '硬切镜头不消费自身 duration；应移动切点/组区间或生成镜头覆盖操作，而不是写短相机 duration。',
          choices: ['shift-timeline-range', 'upsert-camera-shot', 'extend-group-window'],
        });
      } else if (preTrackDecision?.blocked && preTrackDecision.code === 'gesture-not-dialogue-carrier') {
        // WP47：look_around 环顾扫视不充当对白时长承载。只跳过时长延长与下游涟漪构造，
        //   不 continue——继续执行下方字幕区间对齐循环和统一 gaps 汇总（hasDeficit 已排除 skippedAsDialogueCarrier）。
        if (!gap.reasons.includes(preTrackDecision.code)) gap.reasons.push(preTrackDecision.code);
        gap.skippedAsDialogueCarrier = true;
        gap.carrierSkipReason = preTrackDecision.reason || '';
        warnings.push(`${preTrackDecision.code}: cue ${turn.cueIds.join(',')} 绑定的 ${nodeId} 为环顾扫视动作，字幕作画面提示，不延长动作时长`);
      } else if (keepUnprovenWindowCarrier && targetType === 'track' && preTrackDecision?.code === 'duration-consumer-needs-policy-or-confirmation') {
        const skipCode = 'performance-window-auto-carrier-skipped';
        if (!gap.reasons.includes(skipCode)) gap.reasons.push(skipCode);
        gap.skippedAsDialogueCarrier = true;
        gap.carrierSkipReason = preTrackDecision.reason || '';
        warnings.push(`${skipCode}: cue ${turn.cueIds.join(',')} 绑定的 ${nodeId}(${interval?.type || rawNode?.type || ''}) 播放消费方式未证明，外部自动导入保持原动作时长，字幕作画面提示`);
      } else {
        const ripple = buildRipplePreview({
          projection,
          collections,
          convergeId,
          group: turnGroup,
          boundStart: start,
          boundEnd: end,
          nodeId,
          delta: deficit,
          shotPlan: input.shotPlan,
          mode: request.policies.rippleShift,
          excludeIds: currentCueObjectIds,
          cues,
        });
        const hasRipple = ripple && (
          ripple.closure.nodeIds.length
          || ripple.closure.cameraCopyIds.length
          || ripple.closure.captionIds.length
          || ripple.closure.groupIds.length
          || ripple.closure.transitionIds.length
          || ripple.closure.dependencyEdgeIds.length
          || ripple.unresolvedDependencies.length
        );

        // WP19 只改变“用什么操作写”，不擅自改变既有 W9 确认门；是否自动批准
        // 由播放态事务/CLI --confirm 等显式调用策略决定，避免默认规划器越过旧安全边界。
        // WP19-6：WP19 新增的对白承载/普通表演窗口合同状态本身就是“窗口语义已知”，
        // 无 ripple、无人工锁时允许 safeAuto（否则 talk 2→5.2 会被旧状态字符串误判成必须确认）。
        const safeWindowStatuses = new Set([
          'window-semantics-known',
          'dialogue-carrier-window-known',
          'natural-performance-window-known',
        ]);
        if (semantic.safeStrategies.length === 0
          || hasRipple
          || !safeWindowStatuses.has(semantic.automationStatus)) {
          needsConfirmation = true;
        }
        if (manuallyLocked && options.allowOverwriteManual === true) {
          needsConfirmation = true;
          conflicts.push({
            code: 'manual-override-will-overwrite',
            targetIds: [nodeId],
            turnId: turn.turnId,
            cueIds: turn.cueIds,
            allowedByOption: true,
          });
        }
        if (ripple?.unresolvedDependencies?.length) {
          needsConfirmation = true;
          conflicts.push({
            code: 'unresolved-dependency-endpoints',
            targetIds: ripple.unresolvedDependencies.map((item) => item.edgeId).filter(Boolean),
            turnId: turn.turnId,
            cueIds: turn.cueIds,
          });
        }

        const baseDuration = finiteNumber(rawNode?.duration)
          ?? finiteNumber(interval.duration)
          ?? availableDuration;
        const nextDuration = Number((baseDuration + deficit).toFixed(6));
        const deltaArgs = {
          duration: nextDuration,
          delta: Number(deficit.toFixed(6)),
          fromDuration: Number(baseDuration.toFixed(6)),
          requiredEnd: Number(requiredEnd.toFixed(6)),
        };

        // WP19-3：写入操作由时长合同按消费者角色决定。keyed 动作默认 hold-tail，
        // 位移不充当对白承载卡；只有已验证播放策略或普通表演窗口才直接写 duration。
        const policyConsumable = request.policies.usePlaybackPolicies === true
          && playbackCompiled?.ok === true
          && !!playbackPolicy
          && !(playbackCompiled.warnings || []).includes(LEGACY_POLICY_UNCONSUMED_WARNING);
        const durationDecision = targetType === 'track'
          ? resolveDurationExtensionDecision({
              targetType,
              type: interval?.type || rawNode?.type || '',
              node: rawNode || {},
              playbackPolicy,
              playbackCompiled,
              policyCompiles: policyConsumable,
              usePlaybackPolicies: request.policies.usePlaybackPolicies === true,
              asDialogueCarrier: true,
            })
          : { op: 'timing.setNodeDuration', reason: '非人物轨时长写入。' };

        if (durationDecision.requiresConfirmation) {
          needsConfirmation = true;
        }

        if (durationDecision.blocked) {
          // WP39-A2：战斗表演动作（武器/格斗）不充当对白时长承载卡，但它是作者有意的画面字幕，
          //   不是错误：记入 gap.reasons + warnings 并跳过本 turn，不产出 conflics/操作，
          //   不让 timing 把整条后续阶段（w10-refresh）一票否决，也绝不写武器动作时长。
          if (durationDecision.code === 'combat-action-not-dialogue-carrier') {
            gap.reasons.push(durationDecision.code);
            gap.skippedAsDialogueCarrier = true;
            gap.carrierSkipReason = durationDecision.reason || '';
            warnings.push(`${durationDecision.code}: cue ${turn.cueIds.join(',')} 绑定的 ${nodeId} 属战斗表演动作，字幕作画面提示，不延长动作时长`);
            gaps.push(gap);
            continue;
          }
          conflicts.push({
            code: durationDecision.code,
            targetIds: [nodeId],
            turnId: turn.turnId,
            cueIds: turn.cueIds,
            deficit: Number(deficit.toFixed(6)),
            message: durationDecision.reason,
            choices: durationDecision.code === 'locomotion-not-dialogue-carrier'
              ? ['adjust-dialogue-window', 'adjust-schedule-or-path', 'choose-another-carrier']
              : ['set-playback-policy', 'hold-node-tail', 'choose-another-carrier'],
          });
          continue;
        }

        let durationOp = durationDecision.op;
        let durationArgs = { ...deltaArgs };
        let playbackReason = null;
        if (durationOp === 'timing.setPlaybackPolicy') {
          durationArgs = {
            ...deltaArgs,
            playback: playbackPolicy?.mode
              ? { ...playbackPolicy }
              : { mode: durationDecision.mode || 'fill' },
          };
          playbackReason = {
            mode: durationArgs.playback.mode,
            contactWindow: playbackCompiled?.contactWindow,
            freezeWindow: playbackCompiled?.freezeWindow,
            tailStartW: playbackCompiled?.tailStartW,
            reason: durationDecision.reason,
          };
        } else if (durationOp === 'timing.holdNodeTail') {
          playbackReason = {
            mode: 'hold-tail',
            reason: durationDecision.reason,
          };
        }

        // 注意：hold-tail 只决定“用哪种写入消费窗口”，不自动绕过 W9 确认门。
        // ripple、手动锁、未解析依赖以及 keyed 运行时策略仍按原条件要求确认；
        // 调用方显式 confirm / 播放态自动事务策略可在执行层批准该候选。

        const keySeed = durationOp === 'timing.setNodeDuration'
          ? `${planId}:set-duration:${nodeId}:${deficit.toFixed(3)}`
          : `${planId}:${durationOp}:${nodeId}:${playbackPolicy?.mode || 'hold-tail'}:${deficit.toFixed(3)}`;
        // WP14-M1：会推后下游的时长 op 必须与同计划的 shift 操作同批提交（伴随键在批次层校验）。
        const shiftOpKey = hasRipple && request.policies.ripple !== 'never'
          ? fingerprint(`${planId}:shift-range:${nodeId}:${deficit.toFixed(3)}`)
          : null;
        operations.push(makeOp({
          op: durationOp,
          idempotencyKey: fingerprint(keySeed),
          target: { type: targetType, id: nodeId },
          args: durationArgs,
          reason: {
            code: 'speech-window-exceeds-available-duration',
            cueIds: turn.cueIds,
            turnId: turn.turnId,
            gapId: gap.gapId,
            durationRole: semantic.durationRole,
            automationStatus: semantic.automationStatus,
            consumerDecisionCode: durationDecision.code || null,
            consumerDecisionReason: durationDecision.reason || null,
            ...(playbackReason ? { playback: playbackReason } : {}),
          },
          risk: manuallyLocked ? 'overwrite-manual' : (hasRipple ? 'ripple' : 'safe'),
          requiresConfirmation: needsConfirmation,
          companionKeys: shiftOpKey ? [shiftOpKey] : null,
        }));

        if (hasRipple && request.policies.ripple !== 'never') {
          operations.push(makeOp({
            op: 'timing.shiftTimelineRange',
            idempotencyKey: shiftOpKey,
            target: { type: 'timeline-range' },
            args: ripple,
            reason: {
              code: 'duration-extension-requires-downstream-ripple',
              cueIds: turn.cueIds,
              turnId: turn.turnId,
              gapId: gap.gapId,
            },
            risk: 'ripple',
            requiresConfirmation: true,
          }));
        } else if (hasRipple && request.policies.ripple === 'never') {
          blocked = true;
          conflicts.push({
            code: 'ripple-policy-denied',
            targetIds: [nodeId],
            turnId: turn.turnId,
            cueIds: turn.cueIds,
          });
        }

        gap.ripple = ripple;
      }
    }

    // 字幕显示区间对齐：只针对有稳定 caption 映射且未锁的 cue。
    for (const cueId of turn.cueIds) {
      const cue = workingCueById.get(cueId);
      if (!cue) continue;
      const captionId = cue.captionId || cueId;
      const captionItem = collections.subtitle.find((item) => matchIntervalId(item, captionId));
      if (!captionItem) continue;

      const captionStart = finiteNumber(captionItem.start);
      const captionEnd = intervalEnd(captionItem);
      if (captionStart === null || captionEnd === null) continue;
      if (Math.abs(captionStart - cue.start) <= EPS && Math.abs(captionEnd - cue.end) <= EPS) continue;

      if (lockedCueIds.has(cueId)) {
        blocked = true;
        conflicts.push({
          code: 'subtitle-cue-locked',
          targetIds: [captionId],
          cueIds: [cueId],
          turnId: turn.turnId,
          message: '字幕/cue 已手动锁定；不自动改写显示区间。',
        });
        continue;
      }

      needsConfirmation = true;
      operations.push(makeOp({
        op: 'timing.alignSubtitleRange',
        idempotencyKey: fingerprint(`${planId}:align-subtitle:${captionId}:${cue.start}:${cue.end}`),
        target: { type: 'subtitle', id: String(captionItem.sourceNodeId || captionItem.id) },
        args: {
          start: cue.start,
          end: cue.end,
          duration: Number((cue.end - cue.start).toFixed(6)),
        },
        reason: {
          code: 'subtitle-window-differs-from-cue-boundaries',
          cueIds: [cueId],
          turnId: turn.turnId,
          gapId: gap.gapId,
        },
        risk: 'safe',
        requiresConfirmation: true,
      }));
    }

    gaps.push(gap);

    // 本 turn 的候选坐标效应折叠后再处理下一句；未生成写入操作的 blocked/locked 分支无可折叠内容。
    foldOperationsIntoWorkingTimeline({
      operations,
      startIndex: operationStartIndex,
      collections,
      rawNodes,
      cuesById: workingCueById,
      workingCues,
    });
  }

  // WP39-A2：被判定为“战斗动作不承载对白”的 gap 仍保留实测 deficit 供诊断，
  //   但不算待调整缺口——否则零操作会被 hasDeficit 误标成 ready。
  const hasDeficit = gaps.some((gap) => Number.isFinite(gap.deficit) && gap.deficit > EPS
    && gap.skippedAsDialogueCarrier !== true);
  let status;
  if (blocked) status = 'blocked';
  else if (needsConfirmation || operations.some((op) => op.requiresConfirmation)) status = 'needs-confirmation';
  else if (operations.length || hasDeficit) status = 'ready';
  else status = 'no-change';

  const durationLedger = buildDurationLedger({
    nodes: [...rawNodes.values()],
    intervals: collections,
    operations,
    conflicts,
  });

  return {
    schema: W9_TIMING_PLAN_SCHEMA,
    planId,
    requestFingerprint,
    convergeId,
    status,
    policies: request.policies,
    groupWindow: group ? {
      id: group.sourceNodeId || group.id,
      start: group.start,
      end: group.end,
      durationSource: group.durationSource,
    } : null,
    gaps,
    operations,
    durationLedger,
    conflicts,
    warnings: [...new Set(warnings)],
    cueCount: cues.length,
    turnCount: turns.length,
    readOnly: true,
  };
}

export default buildDialogueTimingPlan;
