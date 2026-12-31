/**
 * W8-3 SRT 字幕交换适配器。
 *
 * SRT 原生只表达序号、绝对时间区间和正文，不表达稳定 speaker 身份。
 * 因此：
 * - 人读 SRT 可写 “speaker：text” 前缀；
 * - 权威 speaker/role 映射由同名 sidecar 或工程 JSON 保存；
 * - 未知前缀不擅自识别为角色，避免把正文中的冒号误判为说话人。
 */

import {
  secondsToSrtTime,
  srtTimeToSeconds,
  validateInterval,
} from './time-code.mjs?v=202612292140';

const SRT_TIME_LINE_RE = /^(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(?:\s+.*)?$/;
const SPEAKER_PREFIX_RE = /^([^\s:：]{1,40})\s*[:：]\s*([\s\S]+)$/;

function cueStart(cue) {
  if (cue.start != null) return Number(cue.start);
  if (cue.time != null) return Number(cue.time);
  return NaN;
}

function cueEnd(cue, start) {
  if (cue.end != null) return Number(cue.end);
  if (cue.endTime != null) return Number(cue.endTime);
  const duration = cue.duration ?? cue.dur ?? 2;
  return start + Number(duration);
}

function normalizeKnownSpeakers(knownSpeakers) {
  if (!knownSpeakers) return null;
  if (knownSpeakers instanceof Set) return knownSpeakers;
  if (Array.isArray(knownSpeakers)) return new Set(knownSpeakers.map(String));
  if (typeof knownSpeakers === 'object') return new Set(Object.keys(knownSpeakers));
  return null;
}

/** 仅在调用方提供角色名单时剥离 speaker 前缀；否则保留正文，speaker=null。 */
export function detectSpeakerPrefix(text, knownSpeakers = null, options = {}) {
  const raw = String(text ?? '');
  const firstLineEnd = raw.search(/\r?\n/);
  const firstLine = firstLineEnd >= 0 ? raw.slice(0, firstLineEnd) : raw;
  const rest = firstLineEnd >= 0 ? raw.slice(firstLineEnd) : '';
  const match = firstLine.match(SPEAKER_PREFIX_RE);
  if (!match) return { speaker: null, text: raw, recognized: false, confirmed: false };

  const candidate = match[1].trim();
  const bodyFirstLine = match[2];
  const body = bodyFirstLine + rest;
  const known = normalizeKnownSpeakers(knownSpeakers);

  if (known && known.has(candidate)) {
    return {
      speaker: candidate,
      text: body.trim(),
      recognized: true,
      confirmed: true,
      source: 'known-prefix',
    };
  }

  // SRT 文件常带“张三：”但工程角色表尚未建立。只有导入生产者显式要求时才把它
  // 作为“待映射前缀”剥离；默认解析仍保留正文，避免把普通冒号误判为说话人。
  if (options.preserveUnknownPrefix === true) {
    return {
      speaker: candidate,
      text: body.trim(),
      recognized: true,
      confirmed: false,
      source: 'unconfirmed-prefix',
    };
  }

  return { speaker: null, text: raw, recognized: false, confirmed: false };
}

function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

/**
 * 稳定 cue 身份：序号 + 时间区间。
 * 不把正文 hash 放进 id，这样用户修正同一条字幕文本后重复导入仍走 update，而不是新增。
 */
export function buildSrtCueId(cue = {}, options = {}) {
  const index = Number.isInteger(cue.index) ? cue.index : (Number.isInteger(options.index) ? options.index : 0);
  const start = round3(cue.start ?? cue.time ?? 0);
  const end = round3(cue.end ?? cue.endTime ?? ((cue.start ?? cue.time ?? 0) + (cue.duration ?? cue.dur ?? 0)));
  return `srt:${index}:${start}:${end}`;
}

/** 序列化单条 SRT。非法区间抛错，避免写出播放器无法定位的字幕。 */
export function formatSrtCue(cue, index, options = {}) {
  const start = cueStart(cue);
  const end = cueEnd(cue, start);
  const validation = validateInterval(start, end, `cue#${index}`);
  if (!validation.ok) {
    const error = new Error(`invalid SRT cue #${index}: ${validation.code}`);
    error.details = validation;
    throw error;
  }

  let text = String(cue.text ?? '');
  if (cue.speaker && options.prefixSpeaker !== false) {
    const alreadyPrefixed = detectSpeakerPrefix(text, [cue.speaker]).recognized;
    if (!alreadyPrefixed) text = `${cue.speaker}：${text}`;
  }
  text = text.trim();
  if (!text) text = ' ';

  return [
    String(index),
    `${secondsToSrtTime(start)} --> ${secondsToSrtTime(end)}`,
    text,
  ].join('\n');
}

/** 把宏/播放器字幕数组导出为 SRT 文本。 */
export function serializeSrt(cues, options = {}) {
  if (!Array.isArray(cues)) throw new TypeError('cues must be an array');
  const blocks = cues.map((cue, i) => formatSrtCue(cue, i + 1, options));
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

/**
 * 解析 SRT。
 * 返回 { cues, errors, warnings }；坏块进入 errors，不影响其他块继续解析。
 */
export function parseSrt(input, options = {}) {
  if (typeof input !== 'string') throw new TypeError('SRT input must be a string');
  const knownSpeakers = normalizeKnownSpeakers(options.knownSpeakers);
  const parseOptions = { preserveUnknownPrefix: options.preserveUnknownPrefix === true };
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const blocks = text ? text.split(/\n{2,}/) : [];
  const cues = [];
  const errors = [];
  const warnings = [];

  blocks.forEach((block, blockIndex) => {
    const lines = block.split('\n').map(line => line.replace(/\s+$/, ''));
    let cursor = 0;
    let index = blockIndex + 1;

    if (lines[cursor] && /^\d+$/.test(lines[cursor].trim())) {
      index = Number(lines[cursor].trim());
      cursor += 1;
    }

    const timeLine = lines[cursor];
    const timeMatch = timeLine && timeLine.match(SRT_TIME_LINE_RE);
    if (!timeMatch) {
      errors.push({ blockIndex, index, code: 'missing-time-range', raw: block });
      return;
    }

    let start;
    let end;
    try {
      start = srtTimeToSeconds(timeMatch[1]);
      end = srtTimeToSeconds(timeMatch[2]);
    } catch (error) {
      errors.push({ blockIndex, index, code: 'invalid-timestamp', message: error.message });
      return;
    }

    const validation = validateInterval(start, end, `cue#${index}`);
    if (!validation.ok) {
      errors.push({ blockIndex, index, code: validation.code, start, end });
      return;
    }

    const rawText = lines.slice(cursor + 1).join('\n').trim();
    if (!rawText) warnings.push({ blockIndex, index, code: 'empty-text' });

    const speakerInfo = detectSpeakerPrefix(rawText, knownSpeakers, parseOptions);
    const cue = {
      index,
      cueId: buildSrtCueId({ index, start, end }),
      start,
      end,
      duration: end - start,
      text: speakerInfo.text,
      speaker: speakerInfo.speaker,
      speakerConfirmed: speakerInfo.confirmed === true,
      speakerSource: speakerInfo.recognized ? speakerInfo.source : null,
      rawText,
    };

    if (!speakerInfo.recognized && speakerInfo.text !== rawText) {
      // detectSpeakerPrefix 当前不会在未知角色时改写文本；保留分支供未来推断策略。
      cue.text = rawText;
    }
    cues.push(cue);
  });

  for (let i = 1; i < cues.length; i++) {
    if (cues[i].start < cues[i - 1].start) {
      warnings.push({
        code: 'non-monotonic-start',
        previousIndex: cues[i - 1].index,
        currentIndex: cues[i].index,
      });
    }
  }

  return { schema: 'voxel.srt-parse/v1', cues, errors, warnings };
}

/** 转为 macro-system 的字幕结构。 */
export function srtCuesToSubtitles(cues) {
  if (!Array.isArray(cues)) throw new TypeError('cues must be an array');
  return cues.map((cue, i) => {
    const cueId = cue.cueId || buildSrtCueId(cue, { index: i + 1 });
    return {
      time: cue.start,
      duration: cue.end - cue.start,
      speaker: cue.speaker || '',
      text: cue.text,
      durationSource: 'explicit-srt',
      cueIndex: cue.index ?? i + 1,
      dialogueId: cue.dialogueId || `dialogue:${cueId}`,
      sourceCueIds: [cueId],
    };
  });
}

/**
 * 生成与 SRT 同名的权威 speaker sidecar。
 * speakerMap 可按 speaker 名映射到 lead/support/narrator 等项目角色。
 */
export function buildSrtSidecar(cues, options = {}) {
  const speakerMap = options.speakerMap && typeof options.speakerMap === 'object'
    ? options.speakerMap
    : {};
  return {
    schema: 'voxel.srt-speaker-sidecar/v1',
    sourceName: options.sourceName ?? null,
    speakerMap,
    cues: (Array.isArray(cues) ? cues : []).map((cue, i) => {
      const speaker = cue.speaker ?? null;
      return {
        index: cue.index ?? i + 1,
        start: cue.start,
        end: cue.end,
        speaker,
        role: speaker ? (speakerMap[speaker] ?? null) : null,
        text: cue.text,
      };
    }),
  };
}
