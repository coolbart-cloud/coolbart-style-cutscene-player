/**
 * W8-5 外部转写片段归一化。
 * 第一阶段只接受 WhisperX 风格 segments、SRT 适配器输出或通用 cue 数组；
 * 不调用外部模型，也不把转写时间伪装成宏作者时间。
 */

export const TRANSCRIPT_SCHEMA = 'voxel.transcript-cues/v1';

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeTranscript(input, options = {}) {
  const errors = [];
  const rawSegments = Array.isArray(input)
    ? input
    : input?.segments || input?.cues || input?.words || [];

  if (!Array.isArray(rawSegments)) {
    return {
      schema: TRANSCRIPT_SCHEMA,
      source: options.source || 'unknown',
      cues: [],
      errors: [{ code: 'invalid-transcript-container', message: '转写输入不是片段数组或包含 segments/cues 的对象' }],
    };
  }

  const cues = [];
  rawSegments.forEach((segment, index) => {
    if (!segment || typeof segment !== 'object') {
      errors.push({ code: 'invalid-segment', index, message: '片段不是对象' });
      return;
    }

    const start = Number(segment.start ?? segment.startTime ?? segment.begin);
    const end = Number(segment.end ?? segment.endTime ?? segment.finish);
    const text = String(segment.text ?? segment.content ?? '').trim();
    const speaker = segment.speaker ?? segment.speakerId ?? segment.who ?? '';

    if (!finiteNumber(start) || start < 0 || !finiteNumber(end) || end <= start) {
      errors.push({
        code: 'invalid-time-range',
        index,
        start: Number.isFinite(start) ? start : null,
        end: Number.isFinite(end) ? end : null,
      });
      return;
    }
    if (!text) {
      errors.push({ code: 'empty-text', index });
      return;
    }

    cues.push({
      cueId: segment.id != null ? String(segment.id) : `transcript:${index}`,
      start,
      end,
      duration: end - start,
      speaker: String(speaker || ''),
      text,
      source: options.source || input?.source || 'external-transcript',
    });
  });

  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    schema: TRANSCRIPT_SCHEMA,
    source: options.source || input?.source || 'external-transcript',
    cues,
    errors,
  };
}
