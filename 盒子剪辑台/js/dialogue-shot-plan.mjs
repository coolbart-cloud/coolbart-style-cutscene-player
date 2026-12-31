/**
 * W8-5 对白镜头单纯规划层（只读）。
 *
 * ShotPlan 与具体配方的 F1–F4 lane 解耦。本模块不写宏、不插入镜头、不做 ripple；
 * 超过模板容量且未声明 cycle/merge 时返回 unsupported-shot-count，由页面决定策略。
 */

import { resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import {
  normalizeSpeakerMap,
  resolveCueSpeaker,
} from './w8-cue-importer.mjs?v=202612292140';

export const SHOT_PLAN_SCHEMA = 'voxel.shot-plan/v1';
const TIME_EPSILON = 1e-6;

function approx(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= TIME_EPSILON;
}

function overlap(startA, endA, startB, endB) {
  return startA < endB - TIME_EPSILON && startB < endA - TIME_EPSILON;
}

function captionToCue(caption) {
  const metadata = caption.metadata || {};
  return {
    cueId: String(caption.sourceNodeId || caption.id || metadata.captionId || caption.id),
    start: caption.start,
    end: caption.end,
    speaker: metadata.speaker ?? caption.speaker ?? '',
    text: metadata.text ?? caption.text ?? '',
    durationSource: caption.durationSource || metadata.durationSource || 'explicit',
  };
}

function resolveSpeaker(rawSpeaker, speakerMap, convergeId) {
  const key = String(rawSpeaker || '').trim();
  if (!key) return { role: null, mapped: false, narrator: false };

  // 与 SRT 导入共用同一份作用域归一和读取顺序：
  // 精确 root:<id> → 默认 * → global；旧扁平映射由 normalizeSpeakerMap 迁入 global。
  const resolved = resolveCueSpeaker(
    { speaker: key },
    { speakerMap, convergeId: convergeId || '*' }
  );
  const role = resolved.role === 'narrator' ? 'narrator' : resolved.role;

  return {
    role,
    mapped: resolved.mapped,
    narrator: role === 'narrator',
  };
}

function mergeAdjacentTurns(cues, options) {
  const mergeGap = Number.isFinite(options.mergeGap) ? options.mergeGap : 0;
  const turns = [];

  for (const cue of cues) {
    const previous = turns[turns.length - 1];
    const sameSpeaker = previous && previous.speakerKey === cue.speakerKey;
    const withinGap = previous && cue.start <= previous.end + mergeGap + TIME_EPSILON;
    if (sameSpeaker && withinGap) {
      previous.end = Math.max(previous.end, cue.end);
      previous.text = `${previous.text} ${cue.text}`.trim();
      previous.cueIds.push(cue.cueId);
      previous.durationSources.push(cue.durationSource);
      previous.merged = true;
      previous.overlap = previous.overlap || cue.start < previous.originalEnd - TIME_EPSILON;
      previous.originalEnd = Math.max(previous.originalEnd, cue.end);
      continue;
    }

    turns.push({
      turnId: `turn:${cue.cueId}`,
      speakerKey: cue.speakerKey,
      speaker: cue.speaker,
      role: cue.role,
      narrator: cue.narrator,
      start: cue.start,
      end: cue.end,
      originalEnd: cue.end,
      text: cue.text,
      cueIds: [cue.cueId],
      durationSources: [cue.durationSource],
      merged: false,
      overlap: false,
    });
  }

  for (let i = 0; i < turns.length - 1; i++) {
    if (turns[i + 1].start < turns[i].originalEnd - TIME_EPSILON) {
      turns[i].overlap = true;
      turns[i + 1].overlap = true;
    }
  }
  return turns;
}

function resolveWindow(input, options) {
  if (options.groupWindow && Number.isFinite(options.groupWindow.start) && Number.isFinite(options.groupWindow.end)) {
    return { ...options.groupWindow, source: options.groupWindow.source || 'explicit-option' };
  }
  if (input?.schema === 'voxel.timeline-projection/v1' && options.convergeId) {
    const group = resolveGroupWindow(options.convergeId, input);
    if (group && Number.isFinite(group.start) && Number.isFinite(group.end)) {
      return { start: group.start, end: group.end, source: group.durationSource, groupId: group.id };
    }
  }
  if (Number.isFinite(options.start) && Number.isFinite(options.end)) {
    return { start: options.start, end: options.end, source: 'explicit-range' };
  }
  return null;
}

/**
 * 生成对白 ShotPlan。
 * @returns {object} 成功时 ok=true；容量不足等可预期失败时 ok=false 且保留 plan。
 */
export function buildDialogueShotPlan(input = {}, options = {}) {
  const convergeId = options.convergeId || input.convergeId || null;
  const warnings = [];
  const speakerMap = normalizeSpeakerMap(options.speakerMap || input.speakerMap || null);
  const groupWindow = resolveWindow(input, options);

  let rawCues;
  if (Array.isArray(input.cues)) rawCues = input.cues;
  else if (Array.isArray(input.segments)) rawCues = input.segments;
  else if (input?.effective?.captions || input?.authoring?.captions) {
    const captions = options.timeTrack === 'authoring'
      ? input.authoring.captions
      : (input.effective?.captions || input.authoring.captions);
    rawCues = captions.map(captionToCue);
  } else if (Array.isArray(input.captions)) rawCues = input.captions.map(captionToCue);
  else rawCues = [];

  if (!groupWindow || groupWindow.end <= groupWindow.start) {
    return {
      ok: false,
      code: 'group-window-unresolved',
      convergeId,
      groupWindow: groupWindow || null,
      warnings,
    };
  }

  const inWindow = [];
  let outsideCount = 0;
  for (const cue of rawCues) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) {
      warnings.push({ code: 'invalid-cue-time', cueId: cue.cueId ?? null });
      continue;
    }
    if (!overlap(cue.start, cue.end, groupWindow.start, groupWindow.end)) {
      outsideCount++;
      continue;
    }

    const start = Math.max(cue.start, groupWindow.start);
    const end = Math.min(cue.end, groupWindow.end);
    if (cue.start < groupWindow.start - TIME_EPSILON || cue.end > groupWindow.end + TIME_EPSILON) {
      warnings.push({ code: 'cue-clipped-to-group-window', cueId: cue.cueId, start, end });
    }

    const speakerInfo = resolveSpeaker(cue.speaker, speakerMap, convergeId);
    if (!speakerInfo.mapped && cue.speaker) {
      warnings.push({
        code: 'unmapped-speaker',
        cueId: cue.cueId,
        speaker: cue.speaker,
        message: '未确认 speaker 到 lead/support/narrator 的映射；不自动指派角色。',
      });
    }

    inWindow.push({
      ...cue,
      start,
      end,
      speakerKey: cue.speaker || `unmapped:${cue.cueId}`,
      role: speakerInfo.role,
      narrator: speakerInfo.narrator,
    });
  }

  if (outsideCount > 0) {
    warnings.push({ code: 'cues-outside-group-filtered', count: outsideCount });
  }

  inWindow.sort((a, b) => a.start - b.start || a.end - b.end || String(a.cueId).localeCompare(String(b.cueId)));

  if (!inWindow.length) {
    return {
      ok: false,
      code: 'no-dialogue-cues',
      source: 'recipe-fallback',
      schema: SHOT_PLAN_SCHEMA,
      convergeId,
      groupWindow,
      shots: [],
      warnings,
    };
  }

  const turns = mergeAdjacentTurns(inWindow, options);
  const shots = [];
  let boundary = groupWindow.start;

  if (turns[0].start > groupWindow.start + TIME_EPSILON) {
    shots.push({
      shotId: `${convergeId || 'group'}:wide:0`,
      start: groupWindow.start,
      end: turns[0].start,
      speakerRole: 'wide',
      shotIntent: 'WIDE',
      sourceCueIds: [],
      reactionToCueId: null,
      durationSource: 'group-window-open',
      laneHint: null,
      templateCycle: 0,
    });
    boundary = turns[0].start;
  }

  turns.forEach((turn, index) => {
    const nextStart = turns[index + 1]?.start ?? groupWindow.end;
    const end = Math.max(turn.start, Math.min(nextStart, groupWindow.end));
    const durationSource = turn.overlap ? 'overlap-cut' : 'group-window-close';

    if (turn.overlap) {
      warnings.push({
        code: 'overlapping-dialogue',
        turnId: turn.turnId,
        cueIds: turn.cueIds,
        message: '检测到插话或语音重叠；镜头按后一说话人起点硬切，未删除原 cue。',
      });
    }

    const minimum = Number(options.minimumShotDuration);
    if (Number.isFinite(minimum) && minimum > 0 && end - turn.start < minimum - TIME_EPSILON) {
      warnings.push({
        code: 'minimum-shot-shortfall',
        turnId: turn.turnId,
        start: turn.start,
        availableEnd: end,
        requestedMinimum: minimum,
        message: '可用硬切窗口短于最短镜头时长；纯规划层不拉伸语音或移动后续组，需合并/循环或进入 ripple 事务。',
      });
    }

    shots.push({
      shotId: `${convergeId || 'group'}:dialogue:${index}`,
      start: turn.start,
      end,
      speakerRole: turn.narrator ? 'wide' : turn.role,
      shotIntent: turn.narrator ? 'WIDE' : 'OTS_CLOSE',
      sourceCueIds: turn.cueIds,
      reactionToCueId: null,
      durationSource,
      laneHint: null,
      templateCycle: 0,
      metadata: {
        speaker: turn.speaker,
        text: turn.text,
        merged: turn.merged,
        overlap: turn.overlap,
        durationSources: turn.durationSources,
      },
    });
    boundary = end;
  });

  const last = shots[shots.length - 1];
  if (last && last.end < groupWindow.end - TIME_EPSILON) {
    last.end = groupWindow.end;
    last.durationSource = 'group-window-close';
  }

  const dialogueShots = shots.filter(shot => shot.speakerRole !== 'wide' || shot.sourceCueIds.length > 0);
  const template = options.template || null;
  const templateLanes = Number(template?.lanes ?? options.templateLanes);
  const capacityPolicy = template?.capacityPolicy || options.capacityPolicy || 'error';

  if (Number.isFinite(templateLanes) && templateLanes > 0) {
    if (dialogueShots.length > templateLanes) {
      if (capacityPolicy === 'cycle') {
        dialogueShots.forEach((shot, index) => {
          shot.laneHint = index % templateLanes;
          shot.templateCycle = Math.floor(index / templateLanes);
        });
      } else if (capacityPolicy === 'merge') {
        warnings.push({
          code: 'merge-policy-requires-caller-reduction',
          required: dialogueShots.length,
          templateLanes,
        });
        const plan = {
          schema: SHOT_PLAN_SCHEMA,
          ok: false,
          code: 'unsupported-shot-count',
          convergeId,
          source: 'subtitles',
          groupWindow,
          shots,
          warnings,
          required: dialogueShots.length,
          templateLanes,
        };
        return plan;
      } else {
        const plan = {
          schema: SHOT_PLAN_SCHEMA,
          ok: false,
          code: 'unsupported-shot-count',
          convergeId,
          source: 'subtitles',
          groupWindow,
          shots,
          warnings,
          required: dialogueShots.length,
          templateLanes,
        };
        return plan;
      }
    } else {
      dialogueShots.forEach((shot, index) => {
        shot.laneHint = index;
        shot.templateCycle = 0;
      });
    }
  }

  const contiguous = shots.every((shot, index) => {
    if (shot.end <= shot.start + TIME_EPSILON) return false;
    if (index === 0) return approx(shot.start, groupWindow.start);
    return approx(shot.start, shots[index - 1].end);
  }) && approx(shots[shots.length - 1]?.end, groupWindow.end);

  if (!contiguous) {
    warnings.push({ code: 'shot-window-not-contiguous', groupWindow });
  }

  return {
    schema: SHOT_PLAN_SCHEMA,
    ok: true,
    code: 'ready',
    convergeId,
    source: options.source || 'subtitles',
    groupWindow,
    shots,
    dialogueShotCount: dialogueShots.length,
    warnings,
  };
}
