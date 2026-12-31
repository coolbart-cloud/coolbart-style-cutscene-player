/**
 * W9-07：人工时长/字幕锁与 SRT 重导合并层。
 *
 * 本模块只做可序列化状态和纯合并决策，不直接解析 SRT、不操作 DOM。
 * 优先级（W9-FIX/W9-07）：
 *   显式锁定人工字段 > 未锁定人工修改（冲突或 force）> SRT 新值 > W9 自动计划 > 预设默认。
 */

export const W9_TIMING_OVERRIDES_SCHEMA = 'voxel.w9-timing-overrides/v1';
export const W9_CUE_TIME_LOCK = 'cue-time';
export const W9_NODE_DURATION_LOCK = 'node-duration';

const TIME_EPSILON = 0.001;

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round3(value) {
  const n = asNumber(value);
  return n === null ? null : Math.round(n * 1000) / 1000;
}

function sameTime(a, b) {
  const x = asNumber(a);
  const y = asNumber(b);
  return x !== null && y !== null && Math.abs(x - y) <= TIME_EPSILON;
}

function copyTimeRange(source = {}) {
  const start = round3(source.start ?? source.time);
  const end = round3(source.end ?? (start !== null && source.duration != null ? start + Number(source.duration) : null));
  const duration = round3(source.duration ?? (start !== null && end !== null ? end - start : null));
  return { start, end, duration };
}

/**
 * 字幕稳定身份：优先 SRT 序号 / 已持久化 cueIndex，其次 W8 sourceCueIds，最后节点 id。
 * 宏重建会改变随机字幕 id，因此不能只依赖 id。
 */
export function cueIdentity(cue = {}) {
  const metadata = asObject(cue.metadata);
  const cueIndex = cue.cueIndex ?? metadata.cueIndex ?? cue.index;
  if (cueIndex !== undefined && cueIndex !== null && cueIndex !== '') {
    return `cue-index:${String(cueIndex)}`;
  }
  const sourceIds = Array.isArray(cue.sourceCueIds)
    ? cue.sourceCueIds
    : (Array.isArray(metadata.sourceCueIds) ? metadata.sourceCueIds : []);
  if (sourceIds[0]) return `source-cue:${String(sourceIds[0])}`;
  const dialogueId = cue.dialogueId || metadata.dialogueId;
  if (dialogueId) return `dialogue:${String(dialogueId)}`;
  if (cue.id != null) return `caption:${String(cue.id)}`;
  return null;
}

export function nodeIdentity(node = {}) {
  return node?.id != null ? String(node.id) : null;
}

function normalizeLockMap(raw, allowedFields, defaultFields = allowedFields) {
  const out = {};
  for (const [id, lock] of Object.entries(asObject(raw))) {
    if (!id || !lock || typeof lock !== 'object') continue;
    const fields = Array.isArray(lock.fields)
      ? [...new Set(lock.fields.filter((field) => allowedFields.has(String(field))))].map(String)
      : [];
    if (!fields.length && lock.locked !== true) continue;
    out[String(id)] = {
      locked: lock.locked !== false,
      fields: fields.length ? fields : [...defaultFields],
      source: lock.source ? String(lock.source) : 'manual',
      lockedAt: lock.lockedAt || null,
      planId: lock.planId || null,
    };
  }
  return out;
}

function normalizeValueMap(raw, kind) {
  const out = {};
  for (const [id, value] of Object.entries(asObject(raw))) {
    if (!id || !value || typeof value !== 'object') continue;
    if (kind === 'duration') {
      const duration = round3(value.duration ?? value.value);
      if (duration === null || duration <= 0) continue;
      out[String(id)] = {
        duration,
        source: value.source ? String(value.source) : 'manual',
        updatedAt: value.updatedAt || null,
        planId: value.planId || null,
      };
    } else {
      const range = copyTimeRange(value);
      if (range.start === null || range.duration === null || range.duration <= 0) continue;
      out[String(id)] = {
        ...range,
        source: value.source ? String(value.source) : 'manual',
        updatedAt: value.updatedAt || null,
        planId: value.planId || null,
      };
    }
  }
  return out;
}

export function normalizeTimingOverrides(raw = null) {
  const source = asObject(raw);
  return {
    schema: W9_TIMING_OVERRIDES_SCHEMA,
    version: 1,
    cueLocks: normalizeLockMap(source.cueLocks, new Set(['time', 'text', 'speaker'])),
    // W11 WP-05：playback 可随手动锁覆盖记录携带，但它不是新的锁类型；
    // 无显式 fields 的旧 duration 锁默认字段仍只有 duration/tailDuration。
    nodeLocks: normalizeLockMap(
      source.nodeLocks,
      new Set(['duration', 'tailDuration', 'playback']),
      new Set(['duration', 'tailDuration']),
    ),
    manualCueTimes: normalizeValueMap(source.manualCueTimes, 'time'),
    manualNodeDurations: normalizeValueMap(source.manualNodeDurations, 'duration'),
  };
}

function nowIso(now) {
  if (typeof now === 'function') return now();
  if (now) return now;
  return new Date().toISOString();
}

export function lockCueTime(overrides, cueId, options = {}) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(cueId || '');
  if (!id) return next;
  const previous = next.cueLocks[id];
  const fields = new Set(previous?.fields || []);
  fields.add('time');
  next.cueLocks[id] = {
    locked: true,
    fields: [...fields],
    source: options.source || previous?.source || 'manual-lock',
    lockedAt: options.lockedAt || previous?.lockedAt || nowIso(options.now),
    planId: options.planId || previous?.planId || null,
  };
  return next;
}

export function unlockCueTime(overrides, cueId) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(cueId || '');
  if (!next.cueLocks[id]) return next;
  const fields = next.cueLocks[id].fields.filter((field) => field !== 'time');
  if (!fields.length) delete next.cueLocks[id];
  else next.cueLocks[id] = { ...next.cueLocks[id], fields, locked: true };
  return next;
}

export function lockNodeDuration(overrides, nodeId, options = {}) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(nodeId || '');
  if (!id) return next;
  const previous = next.nodeLocks[id];
  const fields = new Set(previous?.fields || []);
  fields.add('duration');
  next.nodeLocks[id] = {
    locked: true,
    fields: [...fields],
    source: options.source || previous?.source || 'manual-lock',
    lockedAt: options.lockedAt || previous?.lockedAt || nowIso(options.now),
    planId: options.planId || previous?.planId || null,
  };
  return next;
}

export function unlockNodeDuration(overrides, nodeId) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(nodeId || '');
  if (!next.nodeLocks[id]) return next;
  const fields = next.nodeLocks[id].fields.filter((field) => field !== 'duration');
  if (!fields.length) delete next.nodeLocks[id];
  else next.nodeLocks[id] = { ...next.nodeLocks[id], fields, locked: true };
  return next;
}

/**
 * 记录人工时长。默认只记录修改值，不自动加锁；显式 locked=true 才进入 nodeLocks。
 */
export function markDurationOverride(overrides, nodeId, value, source = 'manual-trim', planId = null, options = {}) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(nodeId || '');
  const duration = round3(value);
  if (!id || duration === null || duration <= 0) {
    const error = new Error('markDurationOverride 需要正数 duration');
    error.code = 'invalid-duration-override';
    throw error;
  }
  next.manualNodeDurations[id] = {
    duration,
    source: String(source || 'manual'),
    updatedAt: nowIso(options.now),
    planId,
  };
  if (options.locked === true) {
    const previous = next.nodeLocks[id];
    const fields = new Set(previous?.fields || []);
    fields.add('duration');
    next.nodeLocks[id] = {
      locked: true,
      fields: [...fields],
      source: 'manual-lock',
      lockedAt: previous?.lockedAt || nowIso(options.now),
      planId,
    };
  }
  return next;
}

export function markCueTimeOverride(overrides, cueId, range, source = 'manual-trim', planId = null, options = {}) {
  const next = normalizeTimingOverrides(overrides);
  const id = String(cueId || '');
  const time = copyTimeRange(range);
  if (!id || time.start === null || time.duration === null || time.duration <= 0) {
    const error = new Error('markCueTimeOverride 需要合法 start/end 或 start/duration');
    error.code = 'invalid-cue-time-override';
    throw error;
  }
  next.manualCueTimes[id] = {
    ...time,
    source: String(source || 'manual'),
    updatedAt: nowIso(options.now),
    planId,
  };
  if (options.locked === true) return lockCueTime(next, id, { planId, now: options.now });
  return next;
}

function isCueTimeLocked(overrides, key, cue) {
  if (cue?.manualLock === true || cue?.timeLocked === true) return true;
  const lock = overrides.cueLocks[key];
  return Boolean(lock?.locked && lock.fields.includes('time'));
}

function hasManualCueTime(overrides, key, existing) {
  if (overrides.manualCueTimes[key]) return true;
  const source = String(existing?.durationSource || existing?.metadata?.durationSource || '');
  return /manual|w9|trim|timing|override/i.test(source);
}

/**
 * 合并 SRT 重导。
 *
 * @returns {{
 *   schema:string, cues:object[], conflicts:object[], preservedCueIds:string[],
 *   updatedCueIds:string[], lockedCueIds:string[], conflictCueIds:string[],
 *   addedCueIds:string[], unchangedCueIds:string[], forceSrtTimes:boolean
 * }}
 */
export function planSrtReimport(existingCues = [], incomingCues = [], overrides = null, options = {}) {
  const state = normalizeTimingOverrides(overrides);
  const forceSrtTimes = options.forceSrtTimes === true;
  const matchBy = options.matchBy || 'identity';
  const existingList = Array.isArray(existingCues) ? existingCues : [];
  const incomingList = Array.isArray(incomingCues) ? incomingCues : [];

  const existingByKey = new Map();
  for (const cue of existingList) {
    const key = matchBy === 'cueIndex'
      ? (cue.cueIndex ?? cue.index ?? null)
      : cueIdentity(cue);
    if (key != null && key !== '' && !existingByKey.has(String(key))) {
      existingByKey.set(String(key), cue);
    }
  }

  const cues = [];
  const conflicts = [];
  const preservedCueIds = [];
  const updatedCueIds = [];
  const lockedCueIds = [];
  const conflictCueIds = [];
  const addedCueIds = [];
  const unchangedCueIds = [];

  for (let index = 0; index < incomingList.length; index += 1) {
    const incoming = incomingList[index];
    const incomingKey = matchBy === 'cueIndex'
      ? (incoming.cueIndex ?? incoming.index ?? index + 1)
      : (cueIdentity(incoming) || `incoming:${index + 1}`);
    const key = String(incomingKey);
    const existing = existingByKey.get(key) || null;
    const incomingTime = copyTimeRange({
      ...incoming,
      duration: incoming.duration ?? (asNumber(incoming.end) - asNumber(incoming.start)),
    });

    // 文本/说话人默认始终跟随新 SRT；时间决策不阻止文本更新。
    const merged = {
      ...(existing || {}),
      ...incoming,
      cueIndex: incoming.cueIndex ?? incoming.index ?? existing?.cueIndex ?? index + 1,
      text: incoming.text ?? existing?.text ?? '',
      speaker: incoming.speaker ?? existing?.speaker ?? null,
    };

    if (!existing || incomingTime.start === null) {
      cues.push({ ...merged, ...(incomingTime.start !== null ? incomingTime : {}), mergeStatus: existing ? 'updated' : 'added' });
      if (!existing) addedCueIds.push(key);
      else updatedCueIds.push(key);
      continue;
    }

    const existingTime = copyTimeRange(existing);
    const different = !sameTime(existingTime.start, incomingTime.start)
      || !sameTime(existingTime.duration, incomingTime.duration);
    const locked = isCueTimeLocked(state, key, existing);
    const manual = hasManualCueTime(state, key, existing);
    const manualOverride = state.manualCueTimes[key] || null;

    if (locked) {
      const preserved = manualOverride || existingTime;
      Object.assign(merged, preserved, {
        durationSource: existing.durationSource || 'manual-lock',
        manualLock: true,
      });
      merged.mergeStatus = 'locked-preserved';
      preservedCueIds.push(key);
      lockedCueIds.push(key);
      conflicts.push({
        code: 'locked-cue-preserved',
        cueId: key,
        cueIndex: merged.cueIndex,
        existing: existingTime,
        incoming: incomingTime,
        preserved,
        textUpdated: !sameText(existing.text, incoming.text),
      });
      cues.push(merged);
      continue;
    }

    if (different && manual && !forceSrtTimes) {
      const preserved = manualOverride || existingTime;
      Object.assign(merged, preserved, {
        durationSource: existing.durationSource || manualOverride?.source || 'manual-conflict',
      });
      merged.mergeStatus = 'manual-time-conflict';
      preservedCueIds.push(key);
      conflictCueIds.push(key);
      conflicts.push({
        code: 'manual-time-conflict',
        cueId: key,
        cueIndex: merged.cueIndex,
        existing: existingTime,
        incoming: incomingTime,
        preserved,
        resolution: 'requires-choice',
        forceOption: 'forceSrtTimes',
        textUpdated: !sameText(existing.text, incoming.text),
      });
      cues.push(merged);
      continue;
    }

    Object.assign(merged, incomingTime, {
      durationSource: forceSrtTimes && different && manual ? 'srt-force-override' : (incoming.durationSource || 'srt'),
    });
    merged.mergeStatus = different ? 'updated' : 'unchanged';
    if (different) updatedCueIds.push(key);
    else unchangedCueIds.push(key);
    if (forceSrtTimes && different && manual) {
      conflicts.push({
        code: 'manual-time-overwritten-by-force',
        cueId: key,
        previous: existingTime,
        incoming: incomingTime,
      });
    }
    cues.push(merged);
  }

  return {
    schema: 'voxel.w9-srt-reimport-plan/v1',
    ok: conflictCueIds.length === 0,
    cues,
    conflicts,
    preservedCueIds: [...new Set(preservedCueIds)],
    updatedCueIds: [...new Set(updatedCueIds)],
    lockedCueIds: [...new Set(lockedCueIds)],
    conflictCueIds: [...new Set(conflictCueIds)],
    addedCueIds: [...new Set(addedCueIds)],
    unchangedCueIds: [...new Set(unchangedCueIds)],
    forceSrtTimes,
  };
}

function sameText(a, b) {
  return String(a || '').trim() === String(b || '').trim();
}

/** 工程宏重建并合并 cueIndex 后，把集合中的锁标记回写到字幕对象。 */
export function applyCueLockMarkers(captions = [], overrides = null) {
  const state = normalizeTimingOverrides(overrides);
  const list = Array.isArray(captions) ? captions : [];
  let changed = 0;
  for (const caption of list) {
    const key = cueIdentity(caption);
    const lock = key ? state.cueLocks[key] : null;
    if (lock?.locked && lock.fields.includes('time')) {
      caption.manualLock = true;
      caption.lockedFields = [...new Set([...(Array.isArray(caption.lockedFields) ? caption.lockedFields : []), 'time'])];
      changed += 1;
    }
  }
  return changed;
}

/**
 * 将 planSrtReimport 的时间决策应用到 SRT importer 已生成的字幕数组。
 * 文本已由 importer 更新；这里只按 cueIndex/稳定身份恢复锁定或冲突时间。
 */
export function applyCueTimeDecisions(captions = [], plan = {}) {
  const list = Array.isArray(captions) ? captions : [];
  const byIndex = new Map();
  const byIdentity = new Map();
  for (const caption of list) {
    const index = caption.cueIndex ?? caption.index;
    if (index != null) byIndex.set(String(index), caption);
    const id = cueIdentity(caption);
    if (id) byIdentity.set(id, caption);
  }

  const changedIds = [];
  for (const cue of plan.cues || []) {
    if (!['locked-preserved', 'manual-time-conflict'].includes(cue.mergeStatus)) continue;
    const target = (cue.cueIndex != null && byIndex.get(String(cue.cueIndex)))
      || byIdentity.get(cueIdentity(cue))
      || byIdentity.get(String(cue.cueId || ''));
    if (!target) continue;
    if (cue.start !== null && cue.start !== undefined) target.time = round3(cue.start);
    if (cue.duration !== null && cue.duration !== undefined) target.duration = round3(cue.duration);
    if (cue.durationSource) target.durationSource = cue.durationSource;
    if (cue.mergeStatus === 'locked-preserved') target.manualLock = true;
    changedIds.push(cue.cueId || cueIdentity(target));
  }
  return { changedCount: changedIds.length, changedIds };
}
