/**
 * WP18-3：coverage 对白作用域解析（纯函数、浏览器/Node 通用）。
 *
 * 设计边界：
 * - `group/convergeId` 仍然只表示机位副本/汇流编排窗，不要求它与对白窗重合；
 * - 本模块只从字幕/cue 推导 coverage 的对白作用域，不伪造 group 相机，也不改变 F1–F4 副本体系；
 * - 多段相邻对白可合并为一个 scope；间隔过大或显式分段时保持独立，供多窗 coverage 编排逐窗规划。
 */

const EPS = 1e-6;
const DEFAULT_MERGE_GAP = 1.5;

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableText(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableText(value[key])}`).join(',')}}`;
}

function hash(value) {
  const text = stableText(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export function normalizeDialogueCue(cue, index = 0) {
  if (!cue || typeof cue !== 'object') return null;
  const start = num(cue.start ?? cue.time);
  let end = num(cue.end);
  if (end === null) {
    const duration = num(cue.duration);
    if (start !== null && duration !== null) end = start + duration;
  }
  if (start === null || end === null || end <= start + EPS) return null;
  const speaker = String(
    cue.speaker ?? cue.speakerName ?? cue.roleId ?? cue.characterId
      ?? cue.metadata?.speaker ?? cue.metadata?.roleId ?? '',
  ).trim();
  return {
    cueId: String(cue.cueId ?? cue.id ?? cue.sourceNodeId ?? `cue:${index}`),
    start,
    end,
    speaker,
    text: String(cue.text ?? cue.metadata?.text ?? ''),
  };
}

/** 从显式 cues、timeline projection 或 headless host 中按优先级取对白 cue。 */
export function collectDialogueCues(host = null, projection = null, options = {}) {
  if (Array.isArray(options.cues)) {
    return options.cues.map((cue, index) => normalizeDialogueCue(cue, index)).filter(Boolean);
  }
  const captions = projection?.effective?.captions || projection?.authoring?.captions;
  if (Array.isArray(captions) && captions.length) {
    return captions.map((caption, index) => normalizeDialogueCue({
      cueId: caption.sourceNodeId || caption.id || `caption:${index}`,
      start: caption.start,
      end: caption.end,
      duration: caption.duration,
      speaker: caption.metadata?.speaker ?? caption.speaker ?? caption.roleId,
      text: caption.metadata?.text ?? caption.text,
    }, index)).filter(Boolean);
  }
  return asArray(host?.subtitles)
    .map((cue, index) => normalizeDialogueCue(cue, index))
    .filter(Boolean);
}

/**
 * 将 cue 合并为对白作用域。
 *
 * @param {Array} cues 原始/标准 cue
 * @param {object} options
 * @param {number} options.mergeGap 相邻 cue 最大允许间隔，默认 1.5s
 * @param {Array<string>} options.memberIds 显式候选成员；未传时 scope 仅包含说话人
 * @returns {Array<{scopeId,start,end,speakers,memberIds,cueIds,cueCount}>}
 */
export function resolveDialogueCoverageScopes(cues = [], options = {}) {
  const mergeGap = num(options.mergeGap) ?? DEFAULT_MERGE_GAP;
  const explicitMembers = asArray(options.memberIds).map(String).filter(Boolean);
  const valid = asArray(cues)
    .map((cue, index) => normalizeDialogueCue(cue, index))
    .filter(Boolean)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const ranges = [];
  for (const cue of valid) {
    const current = ranges[ranges.length - 1];
    const gap = current ? cue.start - current.end : Number.POSITIVE_INFINITY;
    if (current && gap <= mergeGap + EPS) {
      current.end = Math.max(current.end, cue.end);
      current.cues.push(cue);
      if (cue.speaker && !current.speakers.includes(cue.speaker)) current.speakers.push(cue.speaker);
    } else {
      ranges.push({
        start: cue.start,
        end: cue.end,
        speakers: cue.speaker ? [cue.speaker] : [],
        cues: [cue],
      });
    }
  }

  return ranges.map((range, index) => {
    const cueIds = range.cues.map((cue) => cue.cueId);
    const speakers = [...new Set(range.speakers.filter(Boolean))];
    const memberIds = explicitMembers.length
      ? [...new Set(explicitMembers)]
      : speakers;
    const fingerprint = {
      start: Number(range.start.toFixed(6)),
      end: Number(range.end.toFixed(6)),
      speakers,
      cueIds,
    };
    return {
      scopeId: `dlg:${hash(fingerprint)}`,
      index,
      start: range.start,
      end: range.end,
      speakers,
      memberIds,
      cueIds,
      cueCount: cueIds.length,
      source: 'dialogue-cues',
    };
  });
}

/** 规范化调用方显式传入的 coverageScope / coverageWindow / start-end。 */
export function normalizeExplicitCoverageScope(options = {}) {
  const rawScope = options.coverageScope && typeof options.coverageScope === 'object'
    ? options.coverageScope
    : null;
  const rawWindow = options.coverageWindow && typeof options.coverageWindow === 'object'
    ? options.coverageWindow
    : options.groupWindow && typeof options.groupWindow === 'object'
      ? options.groupWindow
      : null;
  const start = num(rawScope?.start ?? rawWindow?.start ?? options.start ?? options.cutTime);
  const end = num(rawScope?.end ?? rawWindow?.end ?? options.end ?? options.endTime);
  if (start === null || end === null || end <= start + EPS) return null;
  const speakers = asArray(rawScope?.speakers).map(String).filter(Boolean);
  const memberIds = [
    ...asArray(options.memberIds),
    ...asArray(rawScope?.memberIds),
  ].map(String).filter(Boolean);
  return {
    scopeId: String(rawScope?.scopeId || rawWindow?.scopeId || `dlg-explicit:${hash([start, end, speakers])}`),
    start,
    end,
    speakers,
    memberIds: [...new Set(memberIds)],
    cueIds: asArray(rawScope?.cueIds).map(String),
    source: rawScope ? 'coverageScope' : rawWindow ? 'coverageWindow' : 'explicit-range',
  };
}
