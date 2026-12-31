/**
 * W9-00：节点时长语义静态分类。
 *
 * 本模块只做浏览器/Node 共用的只读分类与审计，不修改节点、不播放、不访问 DOM。
 * 分类依据是 2026-12-20 工作区中的真实消费者；无法静态证明“拉长后保持末帧/循环/变速”
 * 时，不把它标记为可自动应用策略。
 */

import { actionNaturalCost } from './time-cost.js?v=202612292140';

export const DURATION_SEMANTICS_SCHEMA = 'voxel.w9-duration-semantics/v1';

const EPS = 1e-6;

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * 与 cut-player.html 中 hasDurationSemantics(cam) 同构的纯函数版本。
 *
 * 注意：这里判断的是“相机节点自身的过渡/运动 duration 是否被执行层读取”，
 * 不是该镜头在时间投影中的有效覆盖长度。硬切镜头的有效区间由下一切点、
 * 组窗口和 tailDuration 决定，见 timeline-projection.projectTimeline()。
 */
export function cameraDurationConsumed(node = {}) {
  if (!node || typeof node !== 'object') return false;

  const isMove = node.isMovement === true;
  const hasEnd = node.azimuthEnd != null
    || node.distanceEnd != null
    || node.elevationEnd != null;
  const hasRig = !!node.rig;

  if (node.type === 'cut' || node.type === 'shot') {
    return ((isMove && (hasEnd || hasRig))
      || hasRig
      || node.relation === 'follows'
      || node.relation === 'leads');
  }

  // 与现有页面函数保持一致：move/follow/orbit/rig/converge 等非 cut/shot 类型
  // 默认存在运动/过渡 duration 消费者。
  return true;
}

function inferConsumerKind(node = {}, options = {}) {
  if (options.consumerKind) return String(options.consumerKind);
  if (node.consumerKind) return String(node.consumerKind);
  if (options.isSubtitle === true) return 'subtitle';
  if (options.isCamera === true || node.cameraNode === true) return 'camera';

  // 真实字幕节点没有 type='subtitle'，由 time/speaker/text/duration 组成。
  if (typeof node.text === 'string'
    && ('speaker' in node || 'cueId' in node || 'sourceCueIds' in node)) {
    return 'subtitle';
  }

  if (node.kind === 'camera' || node.trackKind === 'camera') return 'camera';
  if (node.kind === 'group' || node.convergeId && node.isGroupWindow === true) return 'group';
  if (node.kind === 'dependency') return 'dependency';

  return 'action';
}

function pathLength(path) {
  const points = asArray(path);
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    const dx = Number(b[0]) - Number(a[0]);
    const dz = Number(b[2] ?? b[1]) - Number(a[2] ?? a[1]);
    if (Number.isFinite(dx) && Number.isFinite(dz)) total += Math.hypot(dx, dz);
  }
  return total;
}

function propScriptHorizon(propScript) {
  const steps = asArray(propScript);
  let maxEnd = null;
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const at = finiteNumber(step.at) ?? 0;
    const ownDuration = finiteNumber(step.duration);
    const end = at + (ownDuration && ownDuration > 0 ? ownDuration : 0);
    if (maxEnd === null || end > maxEnd) maxEnd = end;
  }
  return {
    eventCount: steps.length,
    maxAuthoredOffsetSec: maxEnd,
    timingModel: 'authored-offset-phase-bound-at-playback-compile',
    consumer: 'js/macro-system.js:expandPropSteps → js/cut-player.js:_attachPlaybackPolicies → js/prop-timing-compile.mjs',
    note: 'step.at 仍是相对动作起点的作者偏移秒（宏展开产物为静态绝对时间）；播放前宿主按所属动作节点的 playbackTimeMap 把作者源相位重编译进当前窗口（WP12-H）。无预设定轨的自定义 prop 键保持绝对偏移。',
  };
}

/**
 * 分类一个时长消费者。
 *
 * 兼容工单签名：classifyDurationConsumer(nodeType, registryMeta, options)。
 * 对字幕/相机等非注册表动作，可通过 options.consumerKind 或 registryMeta.consumerKind 指定。
 */
export function classifyDurationConsumer(nodeType, registryMeta = {}, options = {}) {
  const meta = registryMeta && typeof registryMeta === 'object' ? registryMeta : {};
  const consumerKind = inferConsumerKind(
    options.node && typeof options.node === 'object' ? options.node : {},
    { ...options, consumerKind: options.consumerKind || meta.consumerKind },
  );
  const type = String(nodeType ?? meta.type ?? 'unknown');

  const movement = meta.movement === true;
  const oneshot = meta.oneshot === true;
  const semanticNode = options.node && typeof options.node === 'object' ? options.node : {};
  const hasHitAt = Number.isFinite(Number(semanticNode.hitAt ?? meta.hitAt));
  const hasPropScript = asArray(semanticNode.propScript ?? meta.propScript).length > 0;

  const base = {
    schema: DURATION_SEMANTICS_SCHEMA,
    nodeType: type,
    consumerKind,
    movement,
    oneshot,
    hasHitAt,
    hasPropScript,
    durationRole: 'unknown-duration-consumer',
    automationStatus: 'blocked',
    // 只有已确认“该字段在当前消费者中表示显示/过渡窗口”的类别才给 window-only。
    // 它仍不代表 ripple、路径速度、命中事件或末帧保持已安全。
    safeStrategies: [],
    candidateStrategies: [],
    candidateOperations: [],
    risks: [],
    evidence: [],
  };

  if (consumerKind === 'subtitle') {
    return {
      ...base,
      durationRole: 'subtitle-display-window',
      automationStatus: 'window-semantics-known',
      safeStrategies: ['window-only'],
      candidateOperations: ['timing.alignSubtitleRange'],
      risks: [
        'subtitle-duration-is-display-window-not-speech-duration',
        'speech-required-window-must-come-from-cue-text-audio-or-srt-boundaries',
      ],
      evidence: [
        'js/cut-player.js:subtitles',
        'js/macro-system.js:parseSubtitleLine',
        'js/interchange/timeline-projection.mjs:buildCaptionIntervals',
      ],
    };
  }

  if (consumerKind === 'camera') {
    const consumed = options.durationConsumed !== undefined
      ? options.durationConsumed === true
      : cameraDurationConsumed(options.node || { type });

    if (consumed) {
      return {
        ...base,
        durationRole: 'camera-transition-duration',
        automationStatus: 'transition-duration-consumer-known',
        safeStrategies: ['window-only'],
        candidateOperations: ['timing.setNodeDuration'],
        risks: [
          'camera-transition-duration-is-not-effective-shot-coverage',
          'effective-cut-end-uses-next-cut-group-window-and-tail-duration',
        ],
        evidence: [
          'cut-player.html:hasDurationSemantics',
          'js/interchange/timeline-projection.mjs:projectTimeline',
        ],
      };
    }

    return {
      ...base,
      durationRole: 'camera-coverage-boundary',
      automationStatus: 'coverage-boundary-required',
      safeStrategies: [],
      candidateStrategies: [],
      candidateOperations: [
        'timing.shiftTimelineRange',
        'coverage.upsertCameraShot',
        'coverage.cutOnTurn',
      ],
      risks: [
        'camera-duration-not-consumed-by-hard-cut',
        'shot-coverage-is-next-cut-or-group-boundary',
      ],
      evidence: [
        'cut-player.html:hasDurationSemantics',
        'js/interchange/timeline-projection.mjs:buildCameraIntervals',
      ],
    };
  }

  if (consumerKind === 'group') {
    return {
      ...base,
      durationRole: 'derived-group-window',
      automationStatus: 'derived-boundary',
      safeStrategies: [],
      candidateOperations: ['timing.shiftTimelineRange'],
      risks: ['group-window-is-derived-from-members-and-camera-boundaries'],
      evidence: ['js/interchange/timeline-projection.mjs:resolveGroupWindow'],
    };
  }

  if (consumerKind === 'dependency') {
    return {
      ...base,
      durationRole: 'dependency-edge',
      automationStatus: 'no-direct-duration-field',
      safeStrategies: [],
      candidateOperations: ['timing.shiftTimelineRange'],
      risks: ['dependency-time-is-resolved-from-source-and-target-nodes'],
      evidence: ['js/interchange/timeline-projection.mjs:buildDependencyIntervals'],
    };
  }

  if (type === 'unknown' || (!movement && !oneshot && !hasHitAt && !hasPropScript && !meta.animState && !meta.eventType)) {
    return {
      ...base,
      durationRole: 'unknown-action-consumer',
      automationStatus: 'verification-required',
      safeStrategies: ['unknown'],
      candidateStrategies: [],
      risks: ['registry-meta-missing-or-unrecognized-action', 'no-automatic-duration-policy'],
      evidence: ['js/node-registry.js:ACTIONS'],
    };
  }

  if (hasHitAt || hasPropScript) {
    return {
      ...base,
      durationRole: 'keyed-performance-window',
      automationStatus: 'w11-playback-policy-available',
      holdTailStatus: 'implemented',
      holdTailConsumer: 'js/playback-time-map.mjs compilePlaybackTimeMap + js/actions/data-action.js update',
      safeStrategies: [],
      candidateStrategies: ['hold-tail', 'fill', 'legacy'],
      candidateOperations: [
        'timing.setNodeDuration',
        'timing.shiftTimelineRange',
        'timing.setPlaybackPolicy',
        'timing.holdNodeTail',
      ],
      risks: [
        'hitAt-is-normalized-progress-in-data-action-path',
        'propScript-at-is-authored-offset-mapped-by-playback-map-at-runtime',
        'duration-change-does-not-uniformly-rescale-all-event-models',
        'compressing-key-events-is-not-safe-default',
        'hold-tail-node-consumer-implemented-real-browser-acceptance-pending-wp06',
      ],
      evidence: [
        'js/node-registry.js:ACTIONS',
        'js/actions/data-action.js:sampleSourcePose',
        'js/macro-system.js:expandPropSteps',
        'js/playback-time-map.mjs:compilePlaybackTimeMap',
        'js/timeline-edit-ops.mjs:timing.setPlaybackPolicy',
        'js/timeline-edit-ops.mjs:timing.holdNodeTail',
      ],
    };
  }

  if (movement && !oneshot) {
    return {
      ...base,
      durationRole: 'locomotion-path-window',
      automationStatus: 'path-speed-and-gait-verification-required',
      safeStrategies: [],
      candidateStrategies: ['speed-scale', 'loop'],
      candidateOperations: ['timing.setNodeDuration', 'timing.shiftTimelineRange'],
      risks: [
        'walk-run-speed-is-derived-from-polyline-length-and-duration-at-macro-compile',
        'gait-phase-is-driven-by-walkSpeed-and-delta-time',
        'manual-duration-edit-after-compile-must-recheck-path-speed-and-playback-cache',
      ],
      evidence: [
        'js/node-registry.js:ACTIONS',
        'js/cut-player.js:buildMacro',
        'js/actions/walking.js:update',
      ],
    };
  }

  if (movement && oneshot) {
    return {
      ...base,
      durationRole: 'oneshot-path-window',
      automationStatus: 'path-displacement-verification-required',
      safeStrategies: [],
      candidateStrategies: ['speed-scale'],
      candidateOperations: ['timing.setNodeDuration', 'timing.shiftTimelineRange'],
      risks: [
        'oneshot-movement-duration-drives-displacement-or-action-window',
        'endpoint-events-and-pose-finish-may-not-be-a-tail-hold',
      ],
      evidence: [
        'js/node-registry.js:ACTIONS',
        'js/cut-player.js:buildMacro',
      ],
    };
  }

  // talk 是对白承载表演窗口：延长的是角色保持说话/反应的时间窗，而不是
  // 移动、命中事件或道具相位。它与可由自然成本归一的循环表演共用 window-only。
  if (type === 'talk' || meta.dialogueCarrier === true) {
    return {
      ...base,
      durationRole: 'dialogue-carrier-window',
      automationStatus: 'dialogue-carrier-window-known',
      safeStrategies: ['window-only'],
      candidateStrategies: ['window-only'],
      candidateOperations: ['timing.setNodeDuration', 'timing.alignSubtitleRange'],
      risks: [
        '窗口用于承载对白；字幕仍需按实际语音区间对齐，不能把字幕 duration 当作动作动画时长。',
      ],
      evidence: [
        'js/node-registry.js: talk eventType=character_talk 且 duration 为默认承载段',
        'js/converters/macro-ir-pipeline.js / local/_dialogue-carrier.mjs: 对白承载补齐与压时长',
      ],
    };
  }

  // 有动作模块自然成本、且不是位移/一次性关键帧的表演动作，可作为普通表演窗口。
  // keyed 动作已在前面按 hitAt/propScript 分流，不会因为存在自然成本而被均匀拉伸。
  const naturalCost = actionNaturalCost(type);
  if (!movement && !oneshot && Number.isFinite(naturalCost) && naturalCost > 0) {
    return {
      ...base,
      durationRole: 'natural-performance-window',
      automationStatus: 'natural-performance-window-known',
      safeStrategies: ['window-only'],
      candidateStrategies: ['window-only'],
      candidateOperations: ['timing.setNodeDuration'],
      naturalDurationSec: naturalCost,
      risks: ['若动作模块本身是一次性编排，仍应通过播放策略/末帧保持消费延长窗口。'],
      evidence: ['js/time-cost.js: actionNaturalCost()', 'js/dialogue-timing-plan.mjs: carrier normalization'],
    };
  }

  return {
    ...base,
    durationRole: 'performance-window',
    automationStatus: 'playback-consumer-verification-required',
    safeStrategies: [],
    candidateStrategies: [],
    candidateOperations: ['timing.setNodeDuration'],
    risks: [
      'duration-is-written-to-node-but-hold-loop-finish-and-blend-behavior-depends-on-runtime',
    ],
    evidence: [
      'js/cut-player.js:setNodeDuration',
      'js/actions/data-action.js:update',
    ],
  };
}

/**
 * 审计单个节点的静态时长信息。不修改入参。
 *
 * @param {object} node tracks/camera/subtitle 节点
 * @param {object} registryMeta node-registry 动作元数据；相机/字幕可省略
 * @param {object} options consumerKind、durationConsumed 等显式上下文
 */
export function auditNodeDuration(node = {}, registryMeta = {}, options = {}) {
  const source = node && typeof node === 'object' ? node : {};
  const nodeType = source.type
    || source.action
    || source.actionType
    || registryMeta.type
    || 'unknown';

  const consumerKind = inferConsumerKind(source, {
    ...options,
    consumerKind: options.consumerKind || registryMeta.consumerKind,
  });

  const duration = finiteNumber(source.duration);
  const classification = classifyDurationConsumer(nodeType, registryMeta, {
    ...options,
    node: source,
    consumerKind,
  });

  const propScript = asArray(registryMeta.propScript ?? source.propScript);
  const hitAt = finiteNumber(registryMeta.hitAt ?? source.hitAt);
  const path = asArray(source.path ?? registryMeta.path);
  const pathLen = pathLength(path);

  let derivedWalkSpeed = null;
  if ((nodeType === 'walk' || nodeType === 'run') && pathLen > EPS && duration && duration > EPS) {
    derivedWalkSpeed = pathLen / duration;
  }

  return {
    ...classification,
    nodeId: source.id ?? null,
    duration,
    durationValid: duration !== null && duration > EPS,
    authoredDuration: finiteNumber(registryMeta.duration),
    hitAt: hitAt !== null && hitAt >= 0 && hitAt <= 1 ? hitAt : null,
    hitTimingModel: classification.hasHitAt
      ? {
          unit: 'normalized-progress',
          consumer: 'js/actions/data-action.js:hitRemap',
          hitstopSec: 0.1,
        }
      : null,
    propScript: propScript.length ? propScriptHorizon(propScript) : null,
    path: {
      pointCount: path.length,
      polylineLength: pathLen > EPS ? pathLen : null,
      explicitSpeed: finiteNumber(source.speed ?? registryMeta.speed),
      derivedWalkSpeed,
    },
    subtitle: consumerKind === 'subtitle'
      ? {
          start: finiteNumber(source.time),
          end: finiteNumber(source.time) !== null && duration !== null
            ? finiteNumber(source.time) + duration
            : null,
          durationSource: source.durationSource || null,
        }
      : null,
  };
}
