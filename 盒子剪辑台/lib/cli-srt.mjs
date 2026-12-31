/**
 * cli-srt.mjs — SRT 只读解析/导入计划与说话人映射 CLI 内核。
 *
 * 命令边界：
 *   · srt parse / srt plan / speaker list 不写文件。
 *   · speaker map 只改工程 JSON 的 state.speakerMaps，不碰 macroText。
 *   · srt import 只做字幕段行级 upsert、speakerMaps 与 caption sidecar 更新。
 */

import { parseSrt } from '../js/interchange/srt-adapter.mjs?v=202612292140';
import { parseProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import { createTimelineHostFromDocument } from './timeline-project-host.mjs?v=202612292140';
import {
  normalizeSpeakerMap,
  rememberSpeakerMapping,
  planCueImport,
} from '../js/w8-cue-importer.mjs?v=202612292140';
import {
  listSpeakerScopeCandidates,
  resolveSpeakerScope,
} from '../js/w8-speaker-scope.mjs?v=202612292140';
import {
  applyCuePlanToMacroText,
  buildUpdatedProjectSidecar,
} from './macro-subtitle-writer.mjs?v=202612292140';
import {
  normalizeTimingOverrides,
  planSrtReimport,
  applyCueTimeDecisions,
} from '../js/timing-overrides.mjs?v=202612292140';

export { resolveSpeakerScope } from '../js/w8-speaker-scope.mjs?v=202612292140';

export const SRT_CLI_SCHEMA = 'voxel.cli-srt-result/v1';

const rootCandidates = listSpeakerScopeCandidates;

function okResult(command, data, human) {
  const result = { ok: true, schema: SRT_CLI_SCHEMA, command, ...data };
  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human,
  };
}

function failResult(command, code, message, details = {}, httpExit = 1) {
  const result = {
    ok: false,
    schema: SRT_CLI_SCHEMA,
    command,
    error: { code, message, ...details },
  };
  return {
    code: httpExit,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

export function applyCliMappings(speakerMaps, mappings, scope) {
  let next = normalizeSpeakerMap(speakerMaps);
  const applied = [];
  for (const item of mappings || []) {
    const speaker = String(item?.speaker || '').trim();
    const role = String(item?.role || '').trim();
    if (!speaker || !role) {
      throw Object.assign(new Error('映射必须是 A=role 形式，且角色不能为空'), {
        code: 'INVALID_SPEAKER_MAPPING',
      });
    }
    if (scope.writeScope === 'global') {
      next.global[speaker] = role;
    } else {
      next = rememberSpeakerMapping(next, speaker, role, scope.writeScope);
    }
    applied.push({ speaker, role, scope: scope.writeScope });
  }
  return { maps: next, applied };
}

function knownSpeakersFromTimeline(timeline, speakerMaps) {
  return [
    ...(timeline.host.tracks || []).map((track) => track.id).filter(Boolean),
    ...Object.keys(speakerMaps.global || {}),
    ...Object.values(speakerMaps.byConvergence || {}).flatMap((mapping) => Object.keys(mapping || {})),
  ];
}

/** 解析 SRT 文本；不依赖工程。 */
export function parseSrtCommand(srtText, options = {}) {
  const parsed = parseSrt(srtText, {
    preserveUnknownPrefix: options.preserveUnknownPrefix !== false,
    ...(options.knownSpeakers ? { knownSpeakers: options.knownSpeakers } : {}),
  });

  const data = {
    cueCount: parsed.cues.length,
    errorCount: parsed.errors.length,
    warningCount: parsed.warnings.length,
    cues: parsed.cues,
    errors: parsed.errors,
    warnings: parsed.warnings,
  };

  if (parsed.errors.length) {
    return failResult('srt.parse', 'SRT_PARSE_ERRORS', `${parsed.errors.length} 个 SRT 块无法解析`, data);
  }
  return okResult('srt.parse', data, formatParseHuman(data));
}

/**
 * 构造 SRT 导入计划及写回所需上下文。
 * plan 命令只读使用；import 命令在同一结果上执行字幕行级 upsert。
 */
export function buildSrtPlan(projectText, srtText, options = {}) {
  let doc;
  let timeline;
  try {
    doc = parseProjectDocument(projectText);
    timeline = createTimelineHostFromDocument(doc);
  } catch (error) {
    return {
      ok: false,
      code: error.code || 'PROJECT_PARSE_FAILED',
      message: error.message || String(error),
      details: {},
      exitCode: 1,
    };
  }

  const baseMaps = timeline.speakerMaps;
  const scope = resolveSpeakerScope({
    requested: options.scope,
    host: timeline.host,
    speakerMaps: baseMaps,
  });
  if (!scope.ok) {
    return {
      ok: false,
      code: scope.code,
      message: scope.message,
      details: {
        candidates: scope.candidates || [],
        requestedScope: options.scope || null,
      },
      exitCode: scope.code === 'AMBIGUOUS_CONVERGE' ? 2 : 1,
    };
  }

  let speakerMaps = baseMaps;
  let appliedMappings = [];
  try {
    const mapped = applyCliMappings(baseMaps, options.mappings, scope);
    speakerMaps = mapped.maps;
    appliedMappings = mapped.applied;
  } catch (error) {
    return {
      ok: false,
      code: error.code || 'INVALID_SPEAKER_MAPPING',
      message: error.message,
      details: {},
      exitCode: 1,
    };
  }

  const knownSpeakers = knownSpeakersFromTimeline(timeline, speakerMaps);
  const parsed = parseSrt(srtText, {
    knownSpeakers,
    preserveUnknownPrefix: true,
  });

  const plan = planCueImport(timeline.host.subtitles, parsed.cues, {
    speakerMap: speakerMaps,
    convergeId: scope.resolveConvergeId,
  });

  const data = {
    scope: {
      requested: options.scope || 'auto',
      writeScope: scope.writeScope,
      resolveConvergeId: scope.resolveConvergeId,
      kind: scope.kind,
      candidates: scope.candidates,
    },
    appliedMappings,
    parseErrors: parsed.errors,
    parseWarnings: parsed.warnings,
    total: plan.total,
    added: plan.added,
    updated: plan.updated,
    operations: plan.operations,
    warnings: plan.warnings,
    speakerCandidates: plan.speakerCandidates,
  };

  if (parsed.errors.length) {
    return {
      ok: false,
      code: 'SRT_PARSE_ERRORS',
      message: `${parsed.errors.length} 个 SRT 块无法解析`,
      details: data,
      exitCode: 1,
    };
  }

  return {
    ok: true,
    doc,
    timeline,
    scope,
    speakerMaps,
    appliedMappings,
    parsed,
    plan,
    data,
  };
}

/** 只读生成某个工程 + SRT 的导入计划。 */
export function planSrtCommand(projectText, srtText, options = {}) {
  const built = buildSrtPlan(projectText, srtText, options);
  if (!built.ok) {
    return failResult('srt.plan', built.code, built.message, built.details, built.exitCode);
  }
  return okResult('srt.plan', built.data, formatPlanHuman(built.data));
}

/**
 * 生成导入后的完整工程 JSON 文本。是否落盘由 CLI 层根据 -o/--in-place 决定。
 */
export function importSrtCommand(projectText, srtText, options = {}) {
  const built = buildSrtPlan(projectText, srtText, options);
  if (!built.ok) {
    return failResult('srt.import', built.code, built.message, built.details, built.exitCode);
  }

  const timingOverrides = normalizeTimingOverrides(
    built.doc.sidecar?.w9Timing || built.timeline.host._w9TimingOverrides || null
  );
  const timingReimport = planSrtReimport(
    built.timeline.host.subtitles,
    built.parsed.cues,
    timingOverrides,
    { forceSrtTimes: options.forceSrtTimes === true }
  );
  if (timingReimport.conflictCueIds.length && options.forceSrtTimes !== true) {
    return failResult(
      'srt.import',
      'SRT_MANUAL_TIME_CONFLICTS',
      '存在未锁定但已人工修改的字幕时间；需显式选择保留或使用 --force-srt-times 覆盖。',
      { timing: timingReimport },
      2
    );
  }

  const applied = applyCuePlanToMacroText(
    built.doc.macroText,
    built.timeline.host,
    built.plan
  );
  if (!applied.ok) {
    return failResult('srt.import', applied.code, '部分 cue 无法安全写入，未生成工程文本', {
      rejected: applied.rejected,
    });
  }

  const timingApplied = applyCueTimeDecisions(built.timeline.host.subtitles, timingReimport);
  built.timeline.host._w9TimingOverrides = timingOverrides;

  const sidecar = buildUpdatedProjectSidecar(built.doc, built.timeline.host);
  const raw = JSON.parse(projectText);
  raw.macroText = applied.macroText;
  raw.state = raw.state && typeof raw.state === 'object' ? raw.state : {};
  raw.state.speakerMaps = built.speakerMaps;
  raw.sidecar = sidecar;

  const documentText = JSON.stringify(raw, null, 2);

  try {
    const reparsed = parseProjectDocument(documentText);
    createTimelineHostFromDocument(reparsed);
  } catch (error) {
    return failResult('srt.import', 'IMPORTED_DOCUMENT_INVALID', error.message || String(error));
  }

  const data = {
    scope: built.data.scope,
    appliedMappings: built.appliedMappings,
    total: built.plan.total,
    added: applied.added,
    updated: applied.updated,
    warnings: built.plan.warnings,
    speakerCandidates: built.plan.speakerCandidates,
    captionRecords: sidecar.captions.length,
    timing: {
      preservedCueIds: timingReimport.preservedCueIds,
      lockedCueIds: timingReimport.lockedCueIds,
      conflictCueIds: timingReimport.conflictCueIds,
      updatedCueIds: timingReimport.updatedCueIds,
      addedCueIds: timingReimport.addedCueIds,
      conflicts: timingReimport.conflicts,
      restoredCount: timingApplied.changedCount,
      forceSrtTimes: timingReimport.forceSrtTimes,
    },
  };

  return {
    code: 0,
    result: { ok: true, schema: SRT_CLI_SCHEMA, command: 'srt.import', ...data },
    stdout: JSON.stringify({ ok: true, schema: SRT_CLI_SCHEMA, command: 'srt.import', ...data }, null, 2),
    documentText,
    human: `SRT 导入完成：新增 ${applied.added} / 更新 ${applied.updated}；caption sidecar ${sidecar.captions.length} 条。`,
  };
}

/** 列出工程已知角色和 speaker 映射作用域。 */
export function listSpeakersCommand(projectText) {
  let doc;
  let timeline;
  try {
    doc = parseProjectDocument(projectText);
    timeline = createTimelineHostFromDocument(doc);
  } catch (error) {
    return failResult('speaker.list', error.code || 'PROJECT_PARSE_FAILED', error.message || String(error));
  }

  const maps = timeline.speakerMaps;
  const data = {
    tracks: timeline.host.tracks.map((track) => track.id),
    global: maps.global,
    scopes: Object.entries(maps.byConvergence || {}).map(([scope, mapping]) => ({
      scope,
      mapping,
    })),
    rootCandidates: rootCandidates(timeline.host),
  };
  return okResult('speaker.list', data, formatSpeakerListHuman(data));
}

/**
 * 生成只改 state.speakerMaps 的工程文本。
 * 不修改 macroText、sidecar、format 或其他未知顶层字段。
 */
export function mapSpeakerCommand(projectText, speaker, role, requestedScope = null) {
  let doc;
  let timeline;
  try {
    doc = parseProjectDocument(projectText);
    timeline = createTimelineHostFromDocument(doc);
  } catch (error) {
    return failResult('speaker.map', error.code || 'PROJECT_PARSE_FAILED', error.message || String(error));
  }

  const scope = resolveSpeakerScope({
    requested: requestedScope,
    host: timeline.host,
    speakerMaps: timeline.speakerMaps,
  });
  if (!scope.ok) {
    return failResult('speaker.map', scope.code, scope.message, {
      candidates: scope.candidates || [],
    }, scope.code === 'AMBIGUOUS_CONVERGE' ? 2 : 1);
  }

  const raw = JSON.parse(projectText);
  const currentMaps = normalizeSpeakerMap(raw.state?.speakerMaps || timeline.speakerMaps);
  let nextMaps;
  try {
    const mapped = applyCliMappings(currentMaps, [{ speaker, role }], scope);
    nextMaps = mapped.maps;
  } catch (error) {
    return failResult('speaker.map', error.code || 'INVALID_SPEAKER_MAPPING', error.message);
  }

  raw.state = raw.state && typeof raw.state === 'object' ? raw.state : {};
  raw.state.speakerMaps = nextMaps;

  const data = {
    speaker: String(speaker).trim(),
    role: String(role).trim(),
    scope: scope.writeScope,
    speakerMaps: nextMaps,
  };
  return {
    code: 0,
    result: { ok: true, schema: SRT_CLI_SCHEMA, command: 'speaker.map', ...data },
    stdout: JSON.stringify({ ok: true, schema: SRT_CLI_SCHEMA, command: 'speaker.map', ...data }, null, 2),
    documentText: JSON.stringify(raw, null, 2),
    human: `已写入说话人映射：${data.speaker} → ${data.role}（scope=${data.scope}）`,
  };
}

export function parseMapAssignment(text) {
  const raw = String(text || '');
  const index = raw.indexOf('=');
  if (index <= 0) return null;
  return { speaker: raw.slice(0, index).trim(), role: raw.slice(index + 1).trim() };
}

function formatParseHuman(data) {
  const lines = [`SRT：${data.cueCount} 条 cue，错误 ${data.errorCount}，警告 ${data.warningCount}`];
  for (const cue of data.cues) {
    lines.push(`#${cue.index} ${cue.start.toFixed(3)}-${cue.end.toFixed(3)} ${cue.speaker ? `${cue.speaker}：` : ''}${cue.text.replace(/\s*\n\s*/g, ' / ')}`);
  }
  for (const error of data.errors) lines.push(`[ERROR] ${error.code} #${error.index ?? '?'}`);
  return lines.join('\n');
}

function formatPlanHuman(data) {
  const lines = [
    `作用域：${data.scope.writeScope}（解析 ${data.scope.resolveConvergeId}）`,
    `计划：新增 ${data.added} / 更新 ${data.updated} / 共 ${data.total}`,
  ];
  for (const op of data.operations) {
    lines.push(`- ${op.op.toUpperCase()} ${op.incoming.cueId} ${op.incoming.speakerId || op.incoming.speaker || ''} ${op.incoming.text.replace(/\s*\n\s*/g, ' / ')}`);
  }
  if (data.speakerCandidates.length) {
    lines.push(`未映射说话人：${data.speakerCandidates.map((item) => item.speaker).join(', ')}`);
  }
  return lines.join('\n');
}

function formatSpeakerListHuman(data) {
  const lines = [`角色轨：${data.tracks.join(', ') || '无'}`];
  lines.push(`global：${Object.keys(data.global).length ? JSON.stringify(data.global) : '无'}`);
  for (const scope of data.scopes) {
    lines.push(`${scope.scope}：${Object.keys(scope.mapping).length ? JSON.stringify(scope.mapping) : '无'}`);
  }
  return lines.join('\n');
}

export function srtCommandHelp() {
  return [
    'srt parse <dialogue.srt> [--json]',
    'srt plan <project.voxel.json> <dialogue.srt> [--scope global|*|root:<id>] [--map A=lead]... [--json]',
    'srt import <project.voxel.json> <dialogue.srt> [--scope ...] [--map ...] [--force-srt-times] (-o <out.voxel.json> | --in-place) [--json]',
    'speaker list <project.voxel.json> [--json]',
    'speaker map <project.voxel.json> <speaker> <role> [--scope global|*|root:<id>] (-o <out.voxel.json> | --in-place) [--json]',
  ].join('\n');
}
