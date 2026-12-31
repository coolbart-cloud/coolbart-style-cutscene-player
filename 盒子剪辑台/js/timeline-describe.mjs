/**
 * timeline-describe.mjs — WP09-B：AI 只读时间线描述面（纯函数）。
 *
 * 目标：在不修改 host、不依赖 DOM/fs/注册表的前提下，给出整台工程的逐节点
 * 窗口时间（W）与播放策略，供 CLI `timeline describe` 与 project serve
 * `timeline.describe` 复用同一输出。它不替代 combat edges / timing plan 等
 * 领域读模型，只回答“有哪些节点、id 是什么、在什么窗口、什么播放策略”。
 *
 * 设计约束：
 *  - 只读：不删除/回写 node.playback；sanitizeStoredPlayback 本身不修改入参。
 *  - 时间仍是 W 窗口语义（start/duration/end）；源进度映射只在注入
 *    resolveCompileArgs 时尽力编译概要，不在本模块重写映射公式。
 *  - 排序确定：轨道按 host 顺序，节点按 (start, id) 排序，不改变 host 数组。
 */

import {
  compilePlaybackTimeMap,
  sanitizeStoredPlayback,
} from './playback-time-map.mjs?v=202612292140';
import { resolvePlaybackCompileArgs } from './playback-compile-context.mjs?v=202612292140';
import { getActionDurationContract } from './duration-contract.mjs?v=202612292140';

export const TIMELINE_DESCRIBE_SCHEMA = 'voxel.timeline-description/v1';

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asArray(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function nodeName(node) {
  if (!node || typeof node !== 'object') return null;
  return node.action ?? node.actionType ?? node.type ?? node.name ?? null;
}

function effectiveWindow(id, effectiveIndex) {
  if (!(effectiveIndex instanceof Map) || id == null) return null;
  const interval = effectiveIndex.get(String(id));
  if (!interval) return null;
  const start = finiteNumber(interval.start);
  const duration = finiteNumber(interval.duration);
  const end = finiteNumber(interval.end)
    ?? (start != null && duration != null ? start + duration : null);
  return {
    start,
    duration,
    end,
    durationSource: interval.durationSource || null,
  };
}

function durationContractView(type, node, consumerKind) {
  if (!type) return null;
  const contract = getActionDurationContract(type, node || {}, { consumerKind });
  return {
    durationRole: contract.durationRole,
    automationStatus: contract.automationStatus,
    authorDurationForm: contract.authorDurationForm,
    registryDuration: contract.registryDuration,
    naturalDuration: contract.naturalDuration,
    safeStrategies: contract.safeStrategies,
    allowedOperations: contract.candidateOperations,
    dialogueCarrierEligible: contract.dialogueCarrierEligible,
    dialogueCarrierAutoNormalize: contract.dialogueCarrierAutoNormalize,
    keyed: contract.keyed,
    locomotion: contract.locomotion,
  };
}

function describePlayback(node, compileArgsOption) {
  const raw = node?.playback;
  const { policy, warning } = sanitizeStoredPlayback(raw);
  const mode = policy?.mode || 'legacy';
  const playback = {
    mode,
    ...(policy && mode !== 'legacy' ? policy : {}),
  };
  if (warning) playback.warning = warning;

  // 编译参数来源：
  //  - 显式注入函数（高级调用/判据）优先，保留 WP09-B 的可注入设计；
  //  - 否则仅对非 legacy 策略用共享解析器（注册表 clip/相位/hitstop）；
  //  - legacy 是整段线性播放，没有派生接触/冻结窗，不制造 compiled 噪声。
  let args = null;
  let contextInfo = null;
  let contextWarnings = [];
  if (typeof compileArgsOption === 'function') {
    try {
      args = compileArgsOption(node);
    } catch (error) {
      playback.compiled = { available: false, code: 'COMPILE_ARGS_THREW', message: error?.message || String(error) };
      return playback;
    }
  } else if (mode !== 'legacy') {
    const ctx = resolvePlaybackCompileArgs(node);
    contextInfo = { role: ctx.role, clipSource: ctx.clipSource, phaseSource: ctx.phaseSource };
    contextWarnings = Array.isArray(ctx.warnings) ? ctx.warnings : [];
    if (!ctx.ok) {
      playback.compiled = { available: false, reason: ctx.reason, ...contextInfo, warnings: contextWarnings };
      return playback;
    }
    args = {
      clipDuration: ctx.clipDuration,
      contactPhase: ctx.contactPhase,
      meta: ctx.meta || { hitstopSeconds: ctx.hitstopSeconds ?? undefined },
    };
  }

  if (args && typeof args === 'object') {
    try {
      const duration = finiteNumber(node?.duration);
      const map = compilePlaybackTimeMap({
        ...args,
        // 窗口时长以节点 duration 为准；节点缺失时才允许编译参数自带。
        windowDuration: duration ?? args.windowDuration,
        policy: policy || { mode: 'legacy' },
      });
      if (map?.ok) {
        playback.compiled = {
          available: true,
          ...(contextInfo || {}),
          warnings: contextWarnings,
          endW: finiteNumber(map.endW),
          contactWindow: map.contactWindow ?? null,
          freezeWindow: map.freezeWindow ?? null,
          tailStartW: finiteNumber(map.tailStartW),
        };
      } else {
        playback.compiled = { available: false, code: map?.code || 'COMPILE_FAILED', ...(contextInfo || {}) };
      }
    } catch (error) {
      playback.compiled = { available: false, code: 'COMPILE_THREW', message: error?.message || String(error) };
    }
  }

  return playback;
}

function describeActionNode(node, trackId, options) {
  const start = finiteNumber(node.time);
  const duration = finiteNumber(node.duration);
  const name = nodeName(node);
  const item = {
    id: node.id == null ? null : String(node.id),
    trackId: String(trackId),
    kind: node.kind || 'action',
    name,
    start,
    duration,
    end: start != null && duration != null ? start + duration : null,
    effective: effectiveWindow(node.id, options.effectiveIndex),
    durationContract: durationContractView(name, node, 'action'),
    tailDuration: finiteNumber(node.tailDuration),
    playback: describePlayback(node, options.resolveCompileArgs),
    convergeId: node.convergeId != null ? String(node.convergeId) : null,
    durationLock: node.durationLock === true,
    timingLockedFields: Array.isArray(node.timingLockedFields)
      ? node.timingLockedFields.map(String)
      : [],
  };
  return item;
}

function describeCameraNode(node, trackId, options) {
  const start = finiteNumber(node.time);
  const duration = finiteNumber(node.duration);
  const name = nodeName(node);
  return {
    id: node.id == null ? null : String(node.id),
    trackId: String(trackId),
    kind: 'camera',
    name,
    start,
    duration,
    end: start != null && duration != null ? start + duration : null,
    effective: effectiveWindow(node.id, options.effectiveIndex),
    durationContract: durationContractView(name || node.kind || 'camera', node, 'camera'),
    tailDuration: finiteNumber(node.tailDuration),
    playback: describePlayback(node, options.resolveCompileArgs),
    convergeId: node.convergeId != null ? String(node.convergeId) : null,
    seqStepKey: node.seqStepKey != null ? String(node.seqStepKey) : null,
    durationLock: node.durationLock === true,
    timingLockedFields: Array.isArray(node.timingLockedFields)
      ? node.timingLockedFields.map(String)
      : [],
  };
}

function sortNodes(items) {
  return [...items].sort((a, b) => {
    const sa = a.start == null ? Number.POSITIVE_INFINITY : a.start;
    const sb = b.start == null ? Number.POSITIVE_INFINITY : b.start;
    if (sa !== sb) return sa - sb;
    return String(a.id).localeCompare(String(b.id));
  });
}

function describeCaption(node, options = {}) {
  const start = finiteNumber(node.time ?? node.start);
  const duration = finiteNumber(node.duration);
  return {
    id: node.id == null ? null : String(node.id),
    kind: 'caption',
    start,
    duration,
    end: start != null && duration != null ? start + duration : (finiteNumber(node.end) ?? null),
    effective: effectiveWindow(node.id, options.effectiveIndex),
    durationContract: durationContractView('subtitle', node, 'subtitle'),
    text: typeof node.text === 'string' ? node.text : (typeof node.content === 'string' ? node.content : null),
    speakerId: node.speakerId != null ? String(node.speakerId) : null,
    dialogueId: node.dialogueId != null ? String(node.dialogueId) : null,
  };
}

/**
 * 从内存 host 构造时间线描述。纯读，不修改 host。
 *
 * @param {object} host CutPlayer 风格宿主（tracks / cameraTrack / subtitles）
 * @param {object} [options]
 * @param {string} [options.trackId] 只返回该轨道（相机轨 id 为 cameraTrack.id 或 '__camera__'）
 * @param {'action'|'camera'|'caption'} [options.kind] 只返回该类节点
 * @param {(node:object)=>object|null} [options.resolveCompileArgs]
 *        可选：为 playback 概要提供 clipDuration/contactPhase/meta 等编译参数。
 */
export function buildTimelineDescription(host, options = {}) {
  const trackFilter = options.trackId != null && options.trackId !== '' ? String(options.trackId) : null;
  const kindFilter = ['action', 'camera', 'caption'].includes(options.kind) ? options.kind : null;

  const includeActions = (!kindFilter || kindFilter === 'action');
  const includeCamera = (!kindFilter || kindFilter === 'camera');
  const includeCaptions = (!kindFilter || kindFilter === 'caption') && !trackFilter;

  const tracks = [];
  let nodeCount = 0;

  if (includeActions) {
    for (const track of asArray(host?.tracks)) {
      const trackId = track.id == null ? `track-${tracks.length}` : String(track.id);
      if (trackFilter && trackId !== trackFilter) continue;
      const nodes = sortNodes(asArray(track.nodes).map((n) => describeActionNode(n, trackId, options)));
      nodeCount += nodes.length;
      tracks.push({
        id: trackId,
        name: typeof track.name === 'string' ? track.name : null,
        kind: 'action-track',
        nodeCount: nodes.length,
        nodes,
      });
    }
  }

  let cameraNodeCount = 0;
  if (includeCamera && (!trackFilter || trackFilter === '__camera__'
    || (host?.cameraTrack?.id != null && trackFilter === String(host.cameraTrack.id)))) {
    const cameraNodes = sortNodes(
      asArray(host?.cameraTrack?.nodes).map((n) => describeCameraNode(n, '__camera__', options)),
    );
    cameraNodeCount = cameraNodes.length;
    if (cameraNodes.length || !trackFilter || trackFilter === '__camera__') {
      tracks.push({
        id: host?.cameraTrack?.id != null ? String(host.cameraTrack.id) : '__camera__',
        name: typeof host?.cameraTrack?.name === 'string' ? host.cameraTrack.name : 'camera',
        kind: 'camera-track',
        nodeCount: cameraNodes.length,
        nodes: cameraNodes,
      });
    }
  }

  let captions = [];
  if (includeCaptions) {
    captions = asArray(host?.subtitles).map((n) => describeCaption(n, options));
  }

  const description = {
    schema: TIMELINE_DESCRIBE_SCHEMA,
    fps: finiteNumber(host?.exchangeFps) ?? finiteNumber(host?.fps),
    filters: { trackId: trackFilter, kind: kindFilter },
    counts: {
      tracks: tracks.length,
      nodes: nodeCount,
      cameraNodes: cameraNodeCount,
      captions: captions.length,
    },
    tracks,
    captions,
  };
  // WP19-6：旧宏缺 dur 的兜底来源/默认值属于投影诊断，describe 必须带出，不能静默吞掉。
  if (Array.isArray(options.warnings) && options.warnings.length) {
    description.warnings = options.warnings;
  }
  return description;
}

/** 人类可读输出；CLI 默认（非 --json）使用。 */
export function formatTimelineDescription(description) {
  const lines = [];
  lines.push(`时间线描述：${description.counts.tracks} 轨 / ${description.counts.nodes} 动作节点 / ${description.counts.cameraNodes} 相机节点 / ${description.counts.captions} 字幕`);
  for (const track of description.tracks) {
    lines.push(`[${track.kind}] ${track.id}${track.name ? ` ${track.name}` : ''}（${track.nodeCount}）`);
    for (const n of track.nodes) {
      const win = n.start == null || n.duration == null
        ? '时间缺失'
        : `${n.start.toFixed(3)}-${n.end.toFixed(3)} (D=${n.duration.toFixed(3)})`;
      const name = n.name ? ` ${n.name}` : '';
      const lock = n.durationLock ? ' [locked]' : '';
      const role = n.durationContract?.durationRole ? ` role=${n.durationContract.durationRole}` : '';
      const effectiveSource = n.effective?.durationSource ? ` eff=${n.effective.durationSource}` : '';
      lines.push(`  ${n.id ?? '(无id)'} ${win}${name} playback=${n.playback.mode}${role}${effectiveSource}${lock}`);
    }
  }
  if (description.captions.length) {
    lines.push(`[captions] ${description.captions.length}`);
    for (const c of description.captions) {
      const win = c.start == null ? '时间缺失' : `${c.start.toFixed(3)}-${(c.end ?? c.start).toFixed(3)}`;
      const text = c.text ? ` ${c.text.slice(0, 24)}` : '';
      const role = c.durationContract?.durationRole ? ` role=${c.durationContract.durationRole}` : '';
      lines.push(`  ${c.id ?? '(无id)'} ${win}${role}${text}`);
    }
  }
  if (Array.isArray(description.warnings) && description.warnings.length) {
    lines.push(`[warnings] ${description.warnings.length}`);
    for (const warning of description.warnings) {
      lines.push(`  ${warning.code || 'warning'}${warning.ref ? ` (${warning.ref})` : ''}: ${warning.message || ''}`);
    }
  }
  return lines.join('\n');
}
