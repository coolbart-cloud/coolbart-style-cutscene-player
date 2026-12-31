/**
 * W8-8d：SRT cue → CutPlayer 字幕的幂等导入与说话人映射。
 *
 * 边界：
 * - 不做语音识别，不猜正文冒号；未映射 speaker 保留原文并产生 warning。
 * - 同一 cueId 重复导入走 update；旧工程宏重导后 sourceCueIds 由 sidecar 回填，
 *   若扩展尚未回填，则用时间/时长/说话人/文本指纹兜底匹配。
 * - 本模块只处理数据计划，不直接依赖 DOM/Three.js。
 */

import { buildSrtCueId } from './interchange/srt-adapter.mjs?v=202612292140';

export const CUE_IMPORT_SCHEMA = 'voxel.w8-cue-import/v1';
export const SPEAKER_MAP_SCHEMA = 'voxel.w8-speaker-map/v1';
const DEFAULT_SCOPE = '*';

function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

export function normalizeSpeakerMap(input = null) {
  const validInput = input && typeof input === 'object' ? input : {};

  // 兼容早期扁平 {A:'lead'} 结构；但规范化后统一放到 global，避免三种真源。
  const hasNamespaced = validInput.global || validInput.byConvergence;
  const globalMap = {};
  const byConvergence = {};

  if (hasNamespaced) {
    for (const [speaker, role] of Object.entries(validInput.global || {})) {
      if (role) globalMap[String(speaker)] = String(role);
    }
    for (const [scope, mapping] of Object.entries(validInput.byConvergence || {})) {
      if (!mapping || typeof mapping !== 'object') continue;
      byConvergence[String(scope)] = {};
      for (const [speaker, role] of Object.entries(mapping)) {
        if (role) byConvergence[String(scope)][String(speaker)] = String(role);
      }
    }
  } else {
    for (const [speaker, role] of Object.entries(validInput)) {
      if (role) globalMap[String(speaker)] = String(role);
    }
  }

  if (!byConvergence[DEFAULT_SCOPE]) byConvergence[DEFAULT_SCOPE] = {};
  return { schema: SPEAKER_MAP_SCHEMA, global: globalMap, byConvergence };
}

export function rememberSpeakerMapping(speakerMap, speaker, role, convergeId = DEFAULT_SCOPE) {
  const normalized = normalizeSpeakerMap(speakerMap);
  const key = String(speaker || '').trim();
  const value = String(role || '').trim();
  if (!key || !value) return normalized;
  const scope = convergeId ? String(convergeId) : DEFAULT_SCOPE;
  if (!normalized.byConvergence[scope]) normalized.byConvergence[scope] = {};
  normalized.byConvergence[scope][key] = value;
  return normalized;
}

export function resolveCueSpeaker(cue = {}, options = {}) {
  const rawSpeaker = String(cue.speaker ?? '').trim();
  if (!rawSpeaker) {
    return { speaker: '', role: null, speakerId: null, mapped: false, warning: null };
  }

  const mapping = normalizeSpeakerMap(options.speakerMap);
  const convergeId = options.convergeId ? String(options.convergeId) : DEFAULT_SCOPE;
  const scoped = mapping.byConvergence[convergeId] || {};
  const fallbackScope = mapping.byConvergence[DEFAULT_SCOPE] || {};
  const role = scoped[rawSpeaker]
    ?? fallbackScope[rawSpeaker]
    ?? mapping.global[rawSpeaker]
    ?? null;

  return {
    speaker: rawSpeaker,
    role,
    // 已映射时 speakerId 存项目角色；未映射时保留原始 speaker 作为稳定但未确认的 id。
    speakerId: role || rawSpeaker,
    mapped: Boolean(role),
    warning: role ? null : {
      code: 'unmapped-speaker',
      speaker: rawSpeaker,
      cueId: cue.cueId || null,
    },
  };
}

export function captionImportFingerprint(caption = {}) {
  return [
    round3(caption.time ?? caption.start),
    round3(caption.duration ?? ((caption.end ?? 0) - (caption.start ?? caption.time ?? 0))),
    String(caption.speaker || ''),
    String(caption.text || ''),
  ].join('|');
}

function sourceCueIdsOf(caption) {
  if (!caption) return [];
  if (Array.isArray(caption.sourceCueIds)) return caption.sourceCueIds.map(String);
  return [];
}

export function findCaptionMatch(existingCaptions = [], incoming = {}) {
  const cueId = incoming.sourceCueIds?.[0] ? String(incoming.sourceCueIds[0]) : null;
  const dialogueId = incoming.dialogueId ? String(incoming.dialogueId) : null;
  const fingerprint = captionImportFingerprint(incoming);

  if (cueId) {
    const byCue = existingCaptions.find(caption =>
      sourceCueIdsOf(caption).includes(cueId)
      || (dialogueId && String(caption.dialogueId || '') === dialogueId));
    if (byCue) return { caption: byCue, matchBy: 'source-cue-id' };
  }

  // 宏重导后、sidecar 尚未合并的瞬间，或旧字幕没有 cueId 时的幂等兜底。
  const byFingerprint = existingCaptions.find(caption =>
    captionImportFingerprint(caption) === fingerprint);
  if (byFingerprint) return { caption: byFingerprint, matchBy: 'fingerprint' };

  return { caption: null, matchBy: null };
}

/**
 * 生成导入计划；不修改 existingCaptions。
 * cue 可以是 parseSrt() 输出，也可以是已转换的 subtitle input。
 */
export function planCueImport(existingCaptions = [], cues = [], options = {}) {
  const existing = Array.isArray(existingCaptions) ? existingCaptions : [];
  const incomingCues = Array.isArray(cues) ? cues : [];
  const operations = [];
  const warnings = [];
  const speakerCandidates = new Map();

  incomingCues.forEach((rawCue, index) => {
    const start = Number(rawCue.start ?? rawCue.time);
    const end = Number(rawCue.end ?? rawCue.endTime ?? (start + Number(rawCue.duration ?? rawCue.dur ?? 0)));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      warnings.push({ code: 'invalid-cue-interval', index, start, end });
      return;
    }

    const cueId = rawCue.cueId || buildSrtCueId({ ...rawCue, start, end }, { index: rawCue.index ?? index + 1 });
    const speakerInfo = resolveCueSpeaker({ ...rawCue, cueId }, options);
    if (speakerInfo.warning) warnings.push(speakerInfo.warning);
    if (speakerInfo.speaker && !speakerInfo.mapped) {
      speakerCandidates.set(speakerInfo.speaker, {
        speaker: speakerInfo.speaker,
        mapped: false,
        occurrences: (speakerCandidates.get(speakerInfo.speaker)?.occurrences || 0) + 1,
      });
    }

    const incoming = {
      time: start,
      duration: round3(end - start),
      speaker: speakerInfo.speaker,
      text: String(rawCue.text ?? '').trim(),
      durationSource: rawCue.durationSource || 'explicit-srt',
      cueIndex: rawCue.index ?? index + 1,
      cueId,
      dialogueId: rawCue.dialogueId || `dialogue:${cueId}`,
      speakerId: speakerInfo.speakerId,
      sourceCueIds: [cueId],
    };

    const match = findCaptionMatch(existing, incoming);
    operations.push({
      op: match.caption ? 'update' : 'add',
      matchBy: match.matchBy,
      existingId: match.caption?.id ?? null,
      incoming,
    });
  });

  const added = operations.filter(op => op.op === 'add').length;
  const updated = operations.filter(op => op.op === 'update').length;
  return {
    schema: CUE_IMPORT_SCHEMA,
    ok: true,
    total: incomingCues.length,
    added,
    updated,
    operations,
    warnings,
    speakerCandidates: Array.from(speakerCandidates.values()),
  };
}

/**
 * 直接应用到字幕数组（供轻量宿主/测试使用）。CutPlayer 有尾帧约束时应在其方法内
 * 先调用 planCueImport，再通过 addSubtitle 插入。
 */
export function mergeCuesIntoCaptionList(captions = [], cues = [], options = {}) {
  const list = Array.isArray(captions) ? captions : [];
  const plan = planCueImport(list, cues, options);
  let seq = 0;

  for (const operation of plan.operations) {
    const data = operation.incoming;
    if (operation.op === 'update' && operation.existingId) {
      const target = list.find(item => String(item.id) === String(operation.existingId));
      if (target) {
        const mergedCueIds = Array.from(new Set([
          ...sourceCueIdsOf(target),
          ...data.sourceCueIds,
        ]));
        Object.assign(target, {
          time: data.time,
          duration: data.duration,
          speaker: data.speaker,
          text: data.text,
          durationSource: data.durationSource,
          cueIndex: data.cueIndex,
          dialogueId: target.dialogueId || data.dialogueId,
          speakerId: data.speakerId,
          sourceCueIds: mergedCueIds,
        });
        continue;
      }
    }

    list.push({
      id: `cue-${Date.now()}-${seq++}-${Math.random().toString(36).slice(2, 6)}`,
      ...data,
    });
  }

  list.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
  return { ...plan, subtitles: list };
}
