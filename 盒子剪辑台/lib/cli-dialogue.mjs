/**
 * cli-dialogue.mjs — W8CLI-03 对白镜头规划只读命令内核。
 *
 * 边界：
 *   · 不写工程、不插入相机、不提交调度事务、不做 ripple。
 *   · 复用 timeline-project-host 的只读时间线、w8-page-adapter 的工程 cue 解析，
 *     以及 dialogue-shot-plan 的纯规划结果。
 *   · planId/inputFingerprint 只用于 AI/CLI 结果去重与 artifact 标识；
 *     不把 ShotPlan 伪装成已经落库的相机批次。
 */

import crypto from 'node:crypto';

import { parseProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import {
  projectTimeline,
  resolveGroupWindow,
} from '../js/interchange/timeline-projection.mjs?v=202612292140';
import {
  resolveProjectDialogueInput,
} from '../js/w8-page-adapter.mjs?v=202612292140';
import { buildDialogueShotPlan } from '../js/dialogue-shot-plan.mjs?v=202612292140';
import { normalizeSpeakerMap } from '../js/w8-cue-importer.mjs?v=202612292140';
import { loadRecipe } from '../js/combo-presets.mjs?v=202612292140';
import { createTimelineHostFromDocument } from './timeline-project-host.mjs?v=202612292140';
import { resolveSpeakerScope } from './cli-srt.mjs?v=202612292140';

export const DIALOGUE_CLI_SCHEMA = 'voxel.cli-dialogue-plan/v1';

const TIME_EPSILON = 1e-6;
const CAPACITY_POLICIES = new Set(['error', 'cycle', 'merge']);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((out, key) => {
        if (value[key] !== undefined) out[key] = stableValue(value[key]);
        return out;
      }, {});
  }
  return value ?? null;
}

function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}

function fingerprintOf(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function round3(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 1000) / 1000
    : null;
}

function overlap(startA, endA, startB, endB) {
  return startA < endB - TIME_EPSILON && startB < endA - TIME_EPSILON;
}

function summarizeCueSelection(cues, window) {
  const selection = {
    total: cues.length,
    valid: 0,
    invalidTime: 0,
    inWindow: 0,
    outside: 0,
    clipped: 0,
    consideredCueIds: [],
    outsideCueIds: [],
    clippedCueIds: [],
    invalidCueIds: [],
  };

  if (!window) return selection;

  for (const cue of cues) {
    const start = Number(cue.start);
    const end = Number(cue.end);
    const cueId = cue.cueId ?? cue.sourceCueIds?.[0] ?? cue.id ?? null;

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      selection.invalidTime += 1;
      selection.invalidCueIds.push(cueId);
      continue;
    }
    selection.valid += 1;

    if (!overlap(start, end, window.start, window.end)) {
      selection.outside += 1;
      selection.outsideCueIds.push(cueId);
      continue;
    }

    selection.inWindow += 1;
    selection.consideredCueIds.push(cueId);
    if (start < window.start - TIME_EPSILON || end > window.end + TIME_EPSILON) {
      selection.clipped += 1;
      selection.clippedCueIds.push(cueId);
    }
  }

  return selection;
}

function summarizeUnmapped(plan) {
  const bySpeaker = new Map();
  for (const warning of plan?.warnings || []) {
    if (warning?.code !== 'unmapped-speaker' || !warning.speaker) continue;
    const speaker = String(warning.speaker);
    if (!bySpeaker.has(speaker)) {
      bySpeaker.set(speaker, { speaker, cueIds: [] });
    }
    if (warning.cueId != null) bySpeaker.get(speaker).cueIds.push(warning.cueId);
  }
  return Array.from(bySpeaker.values());
}

function summarizeSequence(plan) {
  const shots = Array.isArray(plan?.shots) ? plan.shots : [];
  const usedCueIds = Array.from(new Set(shots.flatMap((shot) => shot.sourceCueIds || [])));
  const rounds = shots.reduce((max, shot) => {
    const cycle = Number(shot.templateCycle);
    return Number.isFinite(cycle) ? Math.max(max, cycle + 1) : max;
  }, shots.length ? 1 : 0);

  return {
    shotCount: shots.length,
    dialogueShotCount: plan?.dialogueShotCount ?? shots.filter((s) => (s.sourceCueIds || []).length).length,
    usedCueIds,
    roundCount: rounds,
    shots: shots.map((shot) => ({
      shotId: shot.shotId,
      start: round3(shot.start),
      end: round3(shot.end),
      durationSource: shot.durationSource || null,
      speakerRole: shot.speakerRole ?? null,
      shotIntent: shot.shotIntent || null,
      sourceCueIds: Array.isArray(shot.sourceCueIds) ? shot.sourceCueIds : [],
      reactionToCueId: shot.reactionToCueId ?? null,
      laneHint: shot.laneHint ?? null,
      templateCycle: shot.templateCycle ?? 0,
    })),
  };
}

function failure(command, code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: DIALOGUE_CLI_SCHEMA,
    command,
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

/**
 * 只读生成对白镜头计划。
 *
 * @param {string} projectText .voxel.json 文本
 * @param {object} options
 * @param {string} [options.converge] root:<id> / <id> / * / auto
 * @param {number} [options.start]
 * @param {number} [options.end]
 * @param {string} [options.recipe]
 * @param {string} [options.capacityPolicy] error|cycle|merge
 * @param {number} [options.mergeGap]
 * @param {number} [options.minimumShotDuration]
 */
export async function planDialogueCommand(projectText, options = {}) {
  let doc;
  let timeline;
  try {
    doc = parseProjectDocument(projectText);
    timeline = createTimelineHostFromDocument(doc);
  } catch (error) {
    return failure('dialogue.plan', error.code || 'PROJECT_PARSE_FAILED', error.message || String(error));
  }

  const rawScope = options.converge || options.scope || null;
  const requestedScope = rawScope && !['*', 'auto', 'global'].includes(rawScope)
    && !String(rawScope).startsWith('root:')
    ? `root:${rawScope}`
    : rawScope;
  const scope = resolveSpeakerScope({
    requested: requestedScope,
    host: timeline.host,
    speakerMaps: timeline.speakerMaps,
  });
  if (!scope.ok) {
    return failure('dialogue.plan', scope.code, scope.message, {
      candidates: scope.candidates || [],
    }, scope.code === 'AMBIGUOUS_CONVERGE' ? 2 : 1);
  }

  let explicitWindow = null;
  if (options.start != null || options.end != null) {
    const start = Number(options.start);
    const end = Number(options.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      return failure(
        'dialogue.plan',
        'INVALID_TIME_RANGE',
        '显式窗口需要同时提供有限的 --start 与 --end，且 end > start。',
        { start: options.start ?? null, end: options.end ?? null },
        2
      );
    }
    explicitWindow = { start, end, source: 'cli-range' };
  }

  const fps = Number(doc.format?.fps) || 30;
  const projection = projectTimeline(timeline.macro, {
    fps,
    tailDuration: timeline.host.tailDuration,
  });

  let groupWindow = explicitWindow;
  let group = null;
  if (!groupWindow && scope.kind === 'root') {
    group = resolveGroupWindow(scope.resolveConvergeId, projection);
    if (!group || !Number.isFinite(group.start) || !Number.isFinite(group.end) || group.end <= group.start) {
      return failure('dialogue.plan', 'GROUP_WINDOW_UNRESOLVED', '找不到有效汇流组时间窗；可用 --start/--end 显式指定。', {
        convergeId: scope.resolveConvergeId,
      });
    }
    groupWindow = {
      id: group.id || null,
      start: group.start,
      end: group.end,
      source: group.durationSource || group.source || 'projection-group',
    };
  }

  if (!groupWindow) {
    return failure(
      'dialogue.plan',
      'GROUP_WINDOW_REQUIRED',
      '工程没有唯一稳定汇流组时间窗；请指定 --converge <id> 或显式 --start/--end。',
      { candidates: scope.candidates || [] }
    );
  }

  let recipe = null;
  let template = null;
  if (options.recipe) {
    try {
      recipe = await loadRecipe(String(options.recipe));
    } catch (error) {
      const code = error?.code === 'ERR_MODULE_NOT_FOUND' ? 'RECIPE_NOT_FOUND' : 'RECIPE_LOAD_FAILED';
      return failure('dialogue.plan', code, `无法加载配方 ${options.recipe}：${error.message || String(error)}`);
    }
    if (!Array.isArray(recipe.lanes) || !recipe.lanes.length) {
      return failure('dialogue.plan', 'RECIPE_WITHOUT_LANES', `配方 ${recipe.id || options.recipe} 未声明 lanes。`);
    }
    const capacityPolicy = options.capacityPolicy || 'error';
    if (!CAPACITY_POLICIES.has(capacityPolicy)) {
      return failure('dialogue.plan', 'INVALID_CAPACITY_POLICY', `不支持的容量策略：${capacityPolicy}。`, {
        allowed: Array.from(CAPACITY_POLICIES),
      }, 2);
    }
    template = {
      lanes: recipe.lanes.length,
      capacityPolicy,
    };
  } else if (options.capacityPolicy) {
    return failure('dialogue.plan', 'CAPACITY_POLICY_REQUIRES_RECIPE', '--capacity-policy 只能与 --recipe 一起使用。', {}, 2);
  }

  const speakerMaps = normalizeSpeakerMap(timeline.speakerMaps);
  const dialogueInput = resolveProjectDialogueInput({
    player: {
      subtitles: timeline.host.subtitles,
      w8SpeakerMaps: speakerMaps,
      tracks: timeline.host.tracks,
      cameraTrack: timeline.host.cameraTrack,
      dependencies: timeline.host.dependencies,
      tailDuration: timeline.host.tailDuration,
    },
    speakerMap: speakerMaps,
    includeProjectCues: true,
  });
  const cues = dialogueInput.cues || [];

  const plannerOptions = {
    convergeId: scope.kind === 'root' ? scope.resolveConvergeId : (options.convergeId || null),
    groupWindow,
    speakerMap: speakerMaps,
    source: 'cli',
  };
  if (template) plannerOptions.template = template;
  if (Number.isFinite(Number(options.mergeGap))) plannerOptions.mergeGap = Number(options.mergeGap);
  if (Number.isFinite(Number(options.minimumShotDuration))) {
    plannerOptions.minimumShotDuration = Number(options.minimumShotDuration);
  }

  const shotPlan = buildDialogueShotPlan({ cues }, plannerOptions);
  const selection = summarizeCueSelection(cues, groupWindow);
  const sequence = summarizeSequence(shotPlan);
  const unmappedSpeakers = summarizeUnmapped(shotPlan);

  const fingerprintInput = {
    schema: DIALOGUE_CLI_SCHEMA,
    convergeId: plannerOptions.convergeId,
    window: groupWindow,
    recipeId: recipe?.id || options.recipe || null,
    template,
    mergeGap: plannerOptions.mergeGap ?? null,
    minimumShotDuration: plannerOptions.minimumShotDuration ?? null,
    fps,
    cues: cues.map((cue) => ({
      cueId: cue.cueId ?? null,
      start: round3(cue.start),
      end: round3(cue.end),
      speaker: cue.speaker || '',
      text: cue.text || '',
      sourceCueIds: Array.isArray(cue.sourceCueIds) ? cue.sourceCueIds : [],
      durationSource: cue.durationSource || null,
    })),
    speakerMaps,
  };
  const inputFingerprint = fingerprintOf(fingerprintInput);
  const planId = `dialogue-plan:${inputFingerprint.slice(0, 16)}`;

  const data = {
    planId,
    inputFingerprint,
    timebase: { fps, fpsSource: doc.format?.fpsSource || 'exchange-default' },
    scope: {
      requested: requestedScope || 'auto',
      resolveConvergeId: scope.resolveConvergeId,
      kind: scope.kind,
      candidates: scope.candidates || [],
    },
    window: groupWindow,
    recipe: recipe ? {
      id: recipe.id || String(options.recipe),
      name: recipe.name || null,
      laneCount: recipe.lanes.length,
      capacityPolicy: template?.capacityPolicy || null,
    } : null,
    cueSelection: selection,
    unmappedSpeakers,
    sequence,
    shotPlan: {
      ...shotPlan,
      planId,
      inputFingerprint,
    },
  };

  if (!shotPlan.ok) {
    const result = {
      ok: false,
      schema: DIALOGUE_CLI_SCHEMA,
      command: 'dialogue.plan',
      ...data,
      error: {
        code: shotPlan.code || 'DIALOGUE_PLAN_NOT_READY',
        message: `对白镜头规划未就绪：${shotPlan.code || 'unknown'}`,
      },
    };
    return {
      code: 1,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: `${result.error.code}: ${result.error.message}`,
    };
  }

  const result = {
    ok: true,
    schema: DIALOGUE_CLI_SCHEMA,
    command: 'dialogue.plan',
    ...data,
  };

  const humanLines = [
    `planId：${planId}`,
    `窗口：${groupWindow.start.toFixed(3)}-${groupWindow.end.toFixed(3)}（${groupWindow.source}）`,
    `cue：${selection.inWindow}/${selection.total} 入窗，组外 ${selection.outside}，裁剪 ${selection.clipped}`,
    `镜头：${sequence.dialogueShotCount} 个对白镜 / ${sequence.shotCount} 个总区间，轮次 ${sequence.roundCount}`,
  ];
  if (unmappedSpeakers.length) {
    humanLines.push(`未映射：${unmappedSpeakers.map((item) => item.speaker).join(', ')}`);
  }
  if (shotPlan.warnings?.length) {
    humanLines.push(`警告：${shotPlan.warnings.map((w) => w.code).join(', ')}`);
  }

  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: humanLines.join('\n'),
  };
}

export function dialogueCommandHelp() {
  return [
    'dialogue plan <project.voxel.json> [--converge <id|root:id|*|auto>]',
    '  [--start <seconds> --end <seconds>] [--recipe <recipeId>]',
    '  [--capacity-policy error|cycle|merge] [--merge-gap <seconds>]',
    '  [--min-shot <seconds>] [--json]',
  ].join('\n');
}
