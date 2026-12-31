/**
 * W8-4 有效时间投影 IR（只读）。
 *
 * 输入：
 * - parseMacroLanguage() 得到的宏对象；或
 * - 类 CutPlayer 状态：{ tracks, cameraTrack, subtitles, dependencies, tailDuration }。
 *
 * 输出保留作者静态时间，并在 effective 中给出硬切闭合、移动时长、字幕时长和组窗口。
 * 本模块不修改输入、不解析依赖后继、不执行 ripple；那些属于 W8-6/W8-7。
 */

import {
  DEFAULT_INTERCHANGE_FPS,
  projectFrameInterval,
} from './time-code.mjs?v=202612292140';
import { normalizePlaybackPolicy, compilePlaybackTimeMap } from '../playback-time-map.mjs?v=202612292140';
import { resolvePlaybackCompileArgs } from '../playback-compile-context.mjs?v=202612292140';
import {
  LEGACY_IMPORT_DEFAULT_DURATION,
  measurePathLengthXZ,
} from '../duration-contract.mjs?v=202612292140';

export const PROJECTION_SCHEMA = 'voxel.timeline-projection/v1';
export const DEFAULT_FILM_ASPECT = 1.45;
const TIME_EPSILON = 1e-6;

const CAMERA_SELECTOR_TYPES = new Set(['cut', 'shot']);
const GROUP_TYPES = new Set(['group', 'converge']);
// WP18-2：fade_in/fade_out 是时间线转场事件而非硬切镜头（与 macro-ir.TIMELINE_TRANSITIONS 同口径）。
// 不混入 cuts 选择器，只作为独立 transitions 投影，供 timing ripple 闭包联动。
const TIMELINE_TRANSITION_TYPES = new Set(['fade_in', 'fade_out']);
const MOVE_TYPES = new Set(['walk', 'run']);
const PATH_MOVE_TYPES = new Set(['walk', 'run', 'fly', 'leap_fwd', 'leap_back', 'slide']);
const POINT_CUE_TYPES = new Set([
  'face', 'look_at', 'stop', 'idle', 'remove', 'character_stop', 'character_face',
]);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function finiteNonNegative(value) {
  return isFiniteNumber(value) && value >= 0;
}

function approxEqual(a, b) {
  return isFiniteNumber(a) && isFiniteNumber(b) && Math.abs(a - b) <= TIME_EPSILON;
}

function splitMembers(value) {
  if (Array.isArray(value)) {
    return value.map(v => String(v).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/[,，]/).map(v => v.trim()).filter(Boolean);
  }
  return [];
}

function cameraMembers(cam) {
  const direct = splitMembers(cam.subjects ?? cam.group);
  if (direct.length) return direct;
  const members = [];
  if (cam.subject && cam.subject !== 'center') members.push(String(cam.subject));
  if (cam.over) members.push(String(cam.over));
  return [...new Set(members)];
}

function pathLengthXZ(path) {
  return measurePathLengthXZ(path);
}

function baseInterval(fields) {
  return {
    id: fields.id,
    start: fields.start ?? null,
    end: fields.end ?? null,
    duration: fields.duration ?? null,
    durationSource: fields.durationSource,
    type: fields.type,
    role: fields.role,
    sourceNodeId: fields.sourceNodeId ?? null,
    copyOf: fields.copyOf ?? null,
    attachTo: fields.attachTo ?? null,
    lane: fields.lane ?? null,
    convergeId: fields.convergeId ?? null,
    recipe: fields.recipe ?? null,
    playback: fields.playback ?? null,
    // WP10-A：只读携带 W11 编译后的有效播放窗口；相对节点起点（W=0..duration），不回写节点。
    playbackCompiled: fields.playbackCompiled ?? null,
    metadata: fields.metadata ?? {},
  };
}

/**
 * WP10-A：把节点显式非 legacy 的 playback 交给 W11 统一编译入口，投影只读携带结果。
 * 默认 legacy 不编译，保持历史线性投影与既有消费者完全不变。
 */
function compileIntervalPlayback(action, interval, policy, diagnostics) {
  if (!policy || policy.mode === 'legacy') return null;
  if (!isFiniteNumber(interval.duration) || interval.duration <= 0) return null;
  const args = resolvePlaybackCompileArgs({
    ...action,
    id: interval.sourceNodeId || interval.id,
    time: interval.start,
    duration: interval.duration,
    playback: policy,
  });
  const compiled = compilePlaybackTimeMap({
    ...args,
    windowDuration: interval.duration,
    policy: policy || { mode: 'legacy' },
  });
  // compilePlaybackTimeMap 不搬运编译上下文 warning；与 timeline-describe 同口径显式合并。
  const compileWarnings = [
    ...(Array.isArray(args.warnings) ? args.warnings : []),
    ...(Array.isArray(compiled.warnings) ? compiled.warnings : []),
  ];
  if (!compiled.ok) {
    diagnostics.push({
      code: compiled.code || 'playback-compile-failed',
      severity: 'warning',
      ref: interval.id,
      message: '动作显式 playback 无法编译为有效播放窗口；规划器不得把它当作已生效策略',
    });
    return {
      available: false,
      ok: false,
      code: compiled.code || null,
      mode: policy.mode,
      policyMode: policy.mode,
      windowDuration: interval.duration,
      warnings: compileWarnings,
    };
  }
  return {
    available: true,
    ok: true,
    code: null,
    mode: compiled.mode,
    policyMode: policy.mode,
    rate: compiled.rate,
    hitstopSeconds: compiled.hitstopSeconds,
    tail: compiled.tail,
    windowDuration: compiled.windowDuration,
    clipDuration: compiled.clipDuration,
    contactPhase: compiled.contactPhase,
    contactWindow: compiled.contactWindow,
    freezeWindow: compiled.freezeWindow ? { ...compiled.freezeWindow } : null,
    endW: compiled.endW,
    tailStartW: compiled.tailStartW,
    playEndW: compiled.tailStartW ?? compiled.endW,
    clipSource: args.clipSource,
    phaseSource: args.phaseSource,
    warnings: compileWarnings,
  };
}

function withFrames(interval, fps) {
  if (!finiteNonNegative(interval.start) || !finiteNonNegative(interval.end) || interval.end <= interval.start) {
    return interval;
  }
  const projected = projectFrameInterval(interval.start, interval.end, fps, interval.id);
  if (projected.ok) {
    interval.startFrame = projected.startFrame;
    interval.endFrameExclusive = projected.endFrame;
    interval.durationFrames = projected.durationFrames;
  }
  return interval;
}

function normalizePlayerState(input) {
  if (Array.isArray(input.characters) || Array.isArray(input.camera)) {
    return {
      duration: input.duration,
      scene: input.scene,
      characters: input.characters || [],
      camera: input.camera || [],
      subtitles: input.subtitles || [],
      dependencies: input.dependencies || [],
      resolvedTimes: input._resolvedTimes || input.resolvedTimes || {},
    };
  }

  if (Array.isArray(input.tracks) || input.cameraTrack || input.subtitles) {
    const characters = (input.tracks || []).map(track => ({
      id: track.id ?? track.characterId ?? track.name,
      actions: (track.nodes || track.actions || []).map(node => ({
        ...node,
        time: node.time ?? node.startTime,
        nodeId: node.nodeId ?? node.id,
        // W11 WP-05：只读投影显式给规范策略；旧节点缺省归一为 legacy，不回写源节点。
        playback: normalizePlaybackPolicy(node.playback).policy,
      })),
    }));
    const cameraNodes = input.cameraTrack?.nodes
      || input.cameraTrack?.clips
      || input.cameras
      || [];
    return {
      duration: input.duration ?? input.totalDuration,
      scene: input.sceneParams || input.scene,
      characters,
      camera: cameraNodes.map(node => ({
        ...node,
        time: node.time ?? node.startTime,
        nodeId: node.nodeId ?? node.id,
      })),
      subtitles: (input.subtitles || []).map(node => ({
        ...node,
        time: node.time ?? node.startTime,
        nodeId: node.nodeId ?? node.id,
      })),
      dependencies: input.dependencies || [],
      resolvedTimes: input._resolvedTimes || input.resolvedTimes || {},
      tailDuration: input.tailDuration ?? null,
    };
  }

  throw new TypeError('projectTimeline 需要 parseMacroLanguage 结果或类 CutPlayer 状态');
}

function resolveActionDuration(action, type) {
  // WP19-6：旧宏导入时播放器会给缺失 dur 的动作补 2s 兜底，并标 durationSource=legacy-import-default-duration。
  // 投影不能把这 2s 当成作者显式声明，否则 CLI/生成出口会把兜底值写成真时长，来源和告警一起丢失。
  if (action.durationSource === 'legacy-import-default-duration'
    || action.durationSource === 'implicit-compiler-default') {
    return {
      duration: null,
      end: null,
      source: 'implicit-compiler-default',
      compatibilityDuration: finiteNonNegative(action.duration)
        ? action.duration
        : LEGACY_IMPORT_DEFAULT_DURATION,
      compatibilitySource: 'legacy-import-default-duration',
    };
  }
  if (finiteNonNegative(action.duration)) {
    return {
      duration: action.duration,
      end: action.time + action.duration,
      source: 'explicit-action-duration',
    };
  }

  if (PATH_MOVE_TYPES.has(type) && action.path != null) {
    const length = pathLengthXZ(action.path);
    let speed = Number(action.speed);
    let source = 'path-speed-estimate';
    if (!(speed > 0) && MOVE_TYPES.has(type)) {
      speed = type === 'run' ? 5 : 2;
      source = 'path-default-speed-estimate';
    }
    if (length > 0 && speed > 0) {
      const duration = length / speed;
      return { duration, end: action.time + duration, source, pathLength: length, speed };
    }
    return { duration: null, end: null, source: 'invalid-path-speed' };
  }

  if (POINT_CUE_TYPES.has(type)) {
    return { duration: 0, end: action.time, source: 'point-cue' };
  }

  return {
    duration: null,
    end: null,
    source: 'implicit-compiler-default',
    compatibilityDuration: LEGACY_IMPORT_DEFAULT_DURATION,
    compatibilitySource: 'legacy-import-default-duration',
  };
}

function shiftIntervalToResolvedTime(item, resolvedStart, fps) {
  const next = {
    ...item,
    metadata: { ...item.metadata, timeSource: 'resolved-times' },
  };
  next.start = resolvedStart;
  if (isFiniteNumber(item.duration)) {
    next.end = resolvedStart + item.duration;
  } else if (item.duration === 0) {
    next.end = resolvedStart;
  } else {
    next.end = null;
  }
  next.startFrame = undefined;
  next.endFrameExclusive = undefined;
  next.durationFrames = undefined;
  return withFrames(next, fps);
}

function cloneInterval(item) {
  return { ...item, metadata: { ...item.metadata } };
}

function buildActionIntervals(macro, diagnostics, fps) {
  const intervals = [];
  const byId = new Map();
  const byCharTime = new Map();

  for (const character of macro.characters || []) {
    const characterId = String(character.id ?? '');
    (character.actions || []).forEach((action, index) => {
      if (!finiteNonNegative(action.time)) {
        diagnostics.push({
          code: 'invalid-action-time',
          severity: 'error',
          ref: `${characterId}:${index}`,
          message: '动作缺少非负有限开始时间',
        });
      }

      const id = action.nodeId || action.id || `action:${characterId}:${index}`;
      const timing = resolveActionDuration(action, action.type);
      const playbackPolicy = normalizePlaybackPolicy(action.playback).policy;
      const interval = withFrames(baseInterval({
        id,
        start: action.time,
        end: timing.end,
        duration: timing.duration,
        durationSource: timing.source,
        type: action.type,
        role: 'character-action',
        sourceNodeId: action.nodeId || action.id || null,
        lane: action.lane ?? null,
        convergeId: action.convergeId ?? null,
        recipe: action.recipe ?? null,
        playback: playbackPolicy,
        metadata: {
          characterId,
          authorStart: action.time,
          target: action.target ?? null,
          pathLength: timing.pathLength ?? null,
          speed: timing.speed ?? (isFiniteNumber(action.speed) ? action.speed : null),
          path: action.path ?? null,
          position: action.position ?? null,
          seqGroup: action.seqGroup ?? null,
          timeSource: 'authoring',
          durationInferred: timing.source !== 'explicit-action-duration',
          compatibilityDuration: timing.compatibilityDuration ?? null,
          compatibilitySource: timing.compatibilitySource ?? null,
        },
      }), fps);

      if (timing.source === 'implicit-compiler-default') {
        diagnostics.push({
          code: 'action-duration-uses-compiler-default',
          severity: 'warning',
          ref: id,
          message: `${action.type} 未显式声明 duration；投影不复制 macroToTimeline 的类型默认值，结束时间保持未闭合`,
        });
      }
      if (timing.source === 'invalid-path-speed') {
        diagnostics.push({
          code: 'invalid-move-duration',
          severity: 'warning',
          ref: id,
          message: '移动动作缺少有效 path 长度或 speed，无法估算时长',
        });
      }

      const playbackCompiled = compileIntervalPlayback(action, interval, playbackPolicy, diagnostics);
      if (playbackCompiled) interval.playbackCompiled = playbackCompiled;

      intervals.push(interval);
      if (action.nodeId || action.id) byId.set(String(action.nodeId || action.id), interval);
      if (characterId && finiteNonNegative(action.time)) {
        byCharTime.set(`${characterId}@${action.time}`, interval);
      }
    });
  }

  return { intervals, byId, byCharTime };
}

function buildCaptionIntervals(macro, fps) {
  return (macro.subtitles || []).map((sub, index) => {
    const id = sub.nodeId || sub.id || `caption:${index}`;
    const start = sub.time;
    const parserMarkedDefault = sub.durationSource === 'parser-default';
    const hasExplicitDuration = finiteNonNegative(sub.duration) && !parserMarkedDefault;
    const duration = finiteNonNegative(sub.duration) ? sub.duration : 2;
    return withFrames(baseInterval({
      id,
      start,
      end: start + duration,
      duration,
      durationSource: hasExplicitDuration ? 'explicit-subtitle-duration' : 'default-subtitle-duration',
      type: 'subtitle',
      role: 'caption',
      sourceNodeId: sub.nodeId || sub.id || null,
      metadata: {
        speaker: sub.speaker ?? '',
        // WP39-A2：显示名与角色身份分离；只有显式声明了 speakerId 才透出，旧字幕 metadata 形状不变。
        ...(sub.speakerId ? { speakerId: String(sub.speakerId) } : {}),
        text: sub.text ?? '',
        authorStart: sub.time,
        timeSource: 'authoring',
      },
    }), fps);
  });
}

function buildGroupWindows(cameras, actionById, diagnostics) {
  const explicit = [];
  const selectorByConverge = new Map();

  cameras.forEach((cam, index) => {
    if (GROUP_TYPES.has(cam.type)) {
      const members = cameraMembers(cam);
      const start = cam.time;
      const hasDuration = finiteNonNegative(cam.duration) && cam.duration > 0;
      const group = {
        id: cam.nodeId || cam.id || cam.convergeId || `group:${index}`,
        start,
        end: hasDuration ? start + cam.duration : null,
        duration: hasDuration ? cam.duration : null,
        durationSource: hasDuration ? 'explicit-group-window' : 'group-duration-missing',
        type: cam.type,
        role: 'group-window',
        sourceNodeId: cam.nodeId || cam.id || null,
        convergeId: cam.convergeId || null,
        recipe: cam.recipe ?? null,
        metadata: {
          members,
          radius: cam.radius ?? null,
          authorDuration: cam.duration ?? null,
        },
      };
      explicit.push(group);
      if (!hasDuration) {
        diagnostics.push({
          code: 'group-duration-missing',
          severity: 'warning',
          ref: group.id,
          message: '组节点缺少正 duration，尝试由同组镜头或 copyOf 源动作闭合',
        });
      }
    }

    if (CAMERA_SELECTOR_TYPES.has(cam.type) && cam.convergeId) {
      const key = String(cam.convergeId);
      if (!selectorByConverge.has(key)) selectorByConverge.set(key, []);
      selectorByConverge.get(key).push({ cam, index });
    }
  });

  for (const group of explicit) {
    const convergeIds = new Set();
    for (const entries of selectorByConverge.values()) {
      for (const { cam } of entries) {
        if (!cam.convergeId || !approxEqual(group.start, cam.time)) continue;
        const members = cameraMembers(cam);
        if (group.metadata.members.some(member => members.includes(member))) {
          convergeIds.add(String(cam.convergeId));
        }
      }
    }
    group.metadata.convergeIds = [...convergeIds];
    if (!group.convergeId && convergeIds.size === 1) {
      group.convergeId = [...convergeIds][0];
    }
  }

  const derived = [];
  for (const [convergeId, entries] of selectorByConverge) {
    const exactExplicit = explicit.find(g => g.convergeId === convergeId || g.id === convergeId);
    if (exactExplicit) continue;

    const sameTimeExplicit = explicit.find(g => {
      const first = entries[0]?.cam;
      return first && approxEqual(g.start, first.time)
        && g.metadata.members.some(m => cameraMembers(first).includes(m));
    });
    if (sameTimeExplicit) continue;

    const starts = entries.map(e => e.cam.time).filter(finiteNonNegative);
    const declaredEnds = entries
      .map(e => finiteNonNegative(e.cam.duration) && e.cam.duration > 0 ? e.cam.time + e.cam.duration : null)
      .filter(finiteNonNegative);

    if (starts.length && declaredEnds.length === entries.length) {
      const start = Math.min(...starts);
      const end = Math.max(...declaredEnds);
      derived.push({
        id: `group-window:${convergeId}`,
        start,
        end,
        duration: end - start,
        durationSource: 'convergence-camera-min-max',
        type: 'group-window',
        role: 'derived-group-window',
        sourceNodeId: null,
        convergeId,
        recipe: entries.find(e => e.cam.recipe)?.cam.recipe ?? null,
        metadata: { cameraCount: entries.length },
      });
      continue;
    }

    const sourceActions = entries
      .map(e => e.cam.copyOf ? actionById.get(String(e.cam.copyOf)) : null)
      .filter(Boolean);
    const sourceEnds = sourceActions.map(a => a.end).filter(finiteNonNegative);
    const sourceStarts = sourceActions.map(a => a.start).filter(finiteNonNegative);
    if (sourceStarts.length && sourceEnds.length === sourceActions.length) {
      const start = Math.min(...sourceStarts);
      const end = Math.max(...sourceEnds);
      derived.push({
        id: `group-window:${convergeId}`,
        start,
        end,
        duration: end - start,
        durationSource: 'copy-of-source-window',
        type: 'group-window',
        role: 'derived-group-window',
        sourceNodeId: null,
        convergeId,
        recipe: entries.find(e => e.cam.recipe)?.cam.recipe ?? null,
        metadata: { sourceActionIds: sourceActions.map(a => a.sourceNodeId) },
      });
      continue;
    }

    diagnostics.push({
      code: 'group-window-unresolved',
      severity: 'warning',
      ref: convergeId,
      message: '无法由显式组时长、同组镜头区间或 copyOf 源动作得到组窗口',
    });
  }

  return [...explicit, ...derived];
}

function findGroupForCamera(cam, groups) {
  if (cam.convergeId) {
    const exact = groups.find(g => g.convergeId === cam.convergeId || g.id === cam.convergeId);
    if (exact) return exact;
  }
  const members = cameraMembers(cam);
  return groups.find(g => approxEqual(g.start, cam.time)
    && g.metadata.members?.some(m => members.includes(m))) || null;
}

function buildCameraIntervals(macro, actionById, groups, diagnostics, fps, tailDuration) {
  const cameras = macro.camera || [];
  const selectors = cameras
    .map((cam, index) => ({ cam, index }))
    .filter(({ cam }) => CAMERA_SELECTOR_TYPES.has(cam.type) && finiteNonNegative(cam.time))
    .sort((a, b) => (a.cam.time - b.cam.time)
      || ((a.cam.lane ?? -1) - (b.cam.lane ?? -1))
      || (a.index - b.index));

  const authoring = cameras.map((cam, index) => {
    const id = cam.nodeId || cam.id || `camera:${index}`;
    const hasDuration = finiteNonNegative(cam.duration) && cam.duration > 0;
    const sourceAction = cam.copyOf ? actionById.get(String(cam.copyOf)) : null;
    if (CAMERA_SELECTOR_TYPES.has(cam.type) && !hasDuration) {
      diagnostics.push({
        code: 'camera-duration-uses-compiler-default',
        severity: 'info',
        ref: id,
        message: '镜头缺少正 dur；硬切区间优先由下一镜头/组窗口闭合，显式运镜时长保留在 metadata',
      });
    }
    return withFrames(baseInterval({
      id,
      start: cam.time,
      end: hasDuration ? cam.time + cam.duration : null,
      duration: hasDuration ? cam.duration : null,
      durationSource: hasDuration ? 'explicit-camera-duration' : 'camera-duration-undeclared',
      type: cam.type,
      role: 'camera-authoring-point',
      sourceNodeId: cam.nodeId || cam.id || null,
      copyOf: cam.copyOf ?? null,
      attachTo: cam.attachTo ?? null,
      lane: cam.lane ?? null,
      convergeId: cam.convergeId ?? null,
      recipe: cam.recipe ?? null,
      metadata: {
        shotType: cam.shotType ?? null,
        subject: cam.subject ?? null,
        over: cam.over ?? null,
        anchor: cam.anchor ?? null,
        framex: cam.framex ?? null,
        fov: cam.fov ?? null,
        distance: cam.distance ?? null,
        azimuth: cam.azimuth ?? null,
        declaredDuration: finiteNonNegative(cam.duration) ? cam.duration : null,
        sourceActionStart: sourceAction?.start ?? null,
        offsetFromSource: sourceAction ? cam.time - sourceAction.start : null,
      },
    }), fps);
  });

  const boundaryTimes = [...new Set(selectors.map(({ cam }) => cam.time))].sort((a, b) => a - b);
  const effective = [];

  for (let boundaryIndex = 0; boundaryIndex < boundaryTimes.length; boundaryIndex++) {
    const time = boundaryTimes[boundaryIndex];
    const atTime = selectors.filter(({ cam }) => approxEqual(cam.time, time));
    const winnerEntry = atTime[atTime.length - 1];
    if (!winnerEntry) continue;
    const { cam, index } = winnerEntry;
    const id = cam.nodeId || cam.id || `camera:${index}`;
    const group = findGroupForCamera(cam, groups);
    const nextTime = boundaryTimes[boundaryIndex + 1];

    let end = null;
    let durationSource = 'unclosed-final-cut';

    if (finiteNonNegative(nextTime) && nextTime > time) {
      end = nextTime;
      durationSource = 'cut-boundary';
    } else if (group && finiteNonNegative(group.end) && group.end > time) {
      end = group.end;
      durationSource = 'group-window-close';
    } else if (finiteNonNegative(tailDuration) && tailDuration > time) {
      end = tailDuration;
      durationSource = 'tail-duration-close';
    } else if (finiteNonNegative(cam.duration) && cam.duration > 0) {
      end = time + cam.duration;
      durationSource = 'explicit-camera-duration';
    } else if (finiteNonNegative(macro.duration) && macro.duration > time) {
      end = macro.duration;
      durationSource = 'project-duration-close';
    }

    if (end == null) {
      diagnostics.push({
        code: 'unclosed-final-cut',
        severity: 'warning',
        ref: id,
        message: '末镜没有下一硬切、组窗口、尾帧、工程时长或正 dur 可闭合',
      });
    }

    const sourceAction = cam.copyOf ? actionById.get(String(cam.copyOf)) : null;
    const interval = withFrames(baseInterval({
      id: `effective:${id}`,
      start: time,
      end,
      duration: end == null ? null : end - time,
      durationSource,
      type: cam.type,
      role: 'effective-cut',
      sourceNodeId: cam.nodeId || cam.id || null,
      copyOf: cam.copyOf ?? null,
      attachTo: cam.attachTo ?? null,
      lane: cam.lane ?? null,
      convergeId: cam.convergeId ?? group?.convergeId ?? null,
      recipe: cam.recipe ?? null,
      metadata: {
        sourceCameraIndex: index,
        shotType: cam.shotType ?? null,
        subject: cam.subject ?? null,
        over: cam.over ?? null,
        anchor: cam.anchor ?? null,
        framex: cam.framex ?? null,
        fov: cam.fov ?? null,
        declaredDuration: finiteNonNegative(cam.duration) ? cam.duration : null,
        groupId: group?.id ?? null,
        groupDurationSource: group?.durationSource ?? null,
        sourceActionStart: sourceAction?.start ?? null,
        offsetFromSource: sourceAction ? time - sourceAction.start : null,
        sameTimeCandidateCount: atTime.length,
      },
    }), fps);
    effective.push(interval);

    if (atTime.length > 1) {
      diagnostics.push({
        code: 'same-time-cut-override',
        severity: 'info',
        ref: id,
        message: `同一开始时间存在 ${atTime.length} 个硬切；投影按 lane/宏顺序选择最后节点作为有效切点`,
      });
    }
  }

  return { authoring, effective };
}

function buildDependencyIntervals(macro, actionByCharTime, actionById, resolvedTimes, fps) {
  return (macro.dependencies || []).map((dep, index) => {
    const id = dep.id || `dependency:${index}`;
    let fromStart = dep.fromTime;
    let toStart = dep.toTime;
    let fromId = dep.fromNodeId || null;
    let toId = dep.toNodeId || null;

    if (dep.fromChar && finiteNonNegative(dep.fromTime)) {
      const fromAction = actionByCharTime.get(`${dep.fromChar}@${dep.fromTime}`);
      fromId = fromAction?.sourceNodeId || null;
    }
    if (dep.toChar && finiteNonNegative(dep.toTime)) {
      const toAction = actionByCharTime.get(`${dep.toChar}@${dep.toTime}`);
      toId = toAction?.sourceNodeId || null;
    }
    if (dep.from && actionById.has(String(dep.from))) {
      fromId = String(dep.from);
      fromStart = actionById.get(fromId).start;
    }
    if (dep.to && actionById.has(String(dep.to))) {
      toId = String(dep.to);
      toStart = actionById.get(toId).start;
    }

    return withFrames(baseInterval({
      id,
      start: fromStart ?? null,
      end: toStart ?? null,
      duration: finiteNonNegative(fromStart) && finiteNonNegative(toStart) ? toStart - fromStart : null,
      durationSource: 'dependency-author-time',
      type: 'dependency',
      role: 'dependency-edge',
      sourceNodeId: fromId,
      metadata: {
        toNodeId: toId,
        on: dep.on ?? 'onComplete',
        delay: dep.delay ?? 0,
        author: {
          fromChar: dep.fromChar ?? null,
          fromTime: dep.fromTime ?? null,
          toChar: dep.toChar ?? null,
          toTime: dep.toTime ?? null,
        },
      },
    }), fps);
  });
}

/**
 * 生成只读时间投影。
 * @param {object} input 宏对象或类 CutPlayer 状态
 * @param {object} [options]
 * @param {number|string|object} [options.fps=30] 交换帧率；不是播放 rate
 * @param {number} [options.filmAspect=1.45] 当前剪辑台成片框比例
 * @param {object} [options.resolvedTimes] 播放克隆期解析时间表
 */
export function projectTimeline(input, options = {}) {
  const macro = normalizePlayerState(input);
  const fps = options.fps ?? DEFAULT_INTERCHANGE_FPS;
  const resolvedTimes = options.resolvedTimes || macro.resolvedTimes || {};
  const tailDuration = options.tailDuration ?? macro.tailDuration ?? null;
  const diagnostics = [];

  if (!options.fps && !macro.format?.fps) {
    diagnostics.push({
      code: 'fps-exchange-default-only',
      severity: 'info',
      message: '30fps 仅为 W8 交换缺省值；不是播放 rate，也不是已确认交付帧率',
    });
  }

  const actions = buildActionIntervals(macro, diagnostics, fps);
  const captions = buildCaptionIntervals(macro, fps);
  const groups = buildGroupWindows(macro.camera || [], actions.byId, diagnostics);
  const cuts = buildCameraIntervals(
    macro,
    actions.byId,
    groups,
    diagnostics,
    fps,
    tailDuration,
  );
  const dependencies = buildDependencyIntervals(
    macro,
    actions.byCharTime,
    actions.byId,
    fps,
  );

  const effectiveTracks = actions.intervals.map(item => {
    const resolvedStart = resolvedTimes?.[item.sourceNodeId];
    return finiteNonNegative(resolvedStart)
      ? shiftIntervalToResolvedTime(item, resolvedStart, fps)
      : cloneInterval(item);
  });
  const effectiveCaptions = captions.map(item => {
    const resolvedStart = resolvedTimes?.[item.sourceNodeId];
    return finiteNonNegative(resolvedStart)
      ? shiftIntervalToResolvedTime(item, resolvedStart, fps)
      : cloneInterval(item);
  });
  const effectiveDependencies = dependencies.map(item => {
    const next = cloneInterval(item);
    const fromStart = resolvedTimes?.[item.sourceNodeId];
    const toStart = resolvedTimes?.[item.metadata.toNodeId];
    let changed = false;
    if (finiteNonNegative(fromStart)) {
      next.start = fromStart;
      changed = true;
    }
    if (finiteNonNegative(toStart)) {
      next.end = toStart;
      changed = true;
    }
    if (changed && finiteNonNegative(next.start) && finiteNonNegative(next.end)) {
      next.duration = next.end - next.start;
      next.startFrame = undefined;
      next.endFrameExclusive = undefined;
      next.durationFrames = undefined;
      next.metadata.timeSource = 'resolved-times';
      return withFrames(next, fps);
    }
    next.metadata.timeSource = 'authoring';
    return next;
  });

  // WP18-2：转场（fade_in/fade_out）独立成集；authoring 保留原始时间，
  // effective 与 tracks/captions 一样消费 timing reducer 的 resolvedTimes。
  const authoringTransitions = cuts.authoring
    .filter(item => TIMELINE_TRANSITION_TYPES.has(String(item.type)))
    .map(cloneInterval);
  const effectiveTransitions = authoringTransitions.map(item => {
    const resolvedStart = resolvedTimes?.[item.sourceNodeId];
    return finiteNonNegative(resolvedStart)
      ? shiftIntervalToResolvedTime(item, resolvedStart, fps)
      : cloneInterval(item);
  });

  return {
    schema: PROJECTION_SCHEMA,
    format: {
      fps,
      filmAspect: options.filmAspect ?? DEFAULT_FILM_ASPECT,
      pixelAspect: 1,
      timeOrigin: 0,
      fpsSource: options.fpsSource || macro.format?.fpsSource || 'exchange-default',
    },
    authoring: {
      tracks: actions.intervals,
      captions,
      cuts: cuts.authoring,
      transitions: authoringTransitions,
      groups,
    },
    effective: {
      tracks: effectiveTracks,
      captions: effectiveCaptions,
      cuts: cuts.effective.map(cloneInterval),
      transitions: effectiveTransitions,
      groups: groups.map(cloneInterval),
      dependencies: effectiveDependencies,
    },
    dependencies,
    diagnostics,
  };
}

export function resolveGroupWindow(convergeId, projection) {
  if (!projection) return null;
  const groups = [
    ...(projection.effective?.groups || []),
    ...(projection.authoring?.groups || []),
  ];
  return groups.find(g => g.convergeId === convergeId || g.id === convergeId) || null;
}
