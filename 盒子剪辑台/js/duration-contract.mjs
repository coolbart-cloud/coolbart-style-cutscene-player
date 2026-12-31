/**
 * WP19 播放态卡片时长合同（Node / CLI / 浏览器共用）。
 *
 * 这里不重新发明动作时长，只把已有真源聚合为一份可执行决策：
 * - node-registry：动作是否移动、是否有命中/道具脚本、默认作者窗口；
 * - time-cost：对白语速、自然动作成本、移动速度估算；
 * - duration-semantics：该时长在播放端究竟被谁消费、能否安全延长。
 *
 * API prompt、本地对照表、timing planner 与 CLI 描述都应从本模块取同一口径，
 * 避免提示词写 2s、注册表写 3s、播放器导入再兜底 2s 的分叉。
 */

import {
  ACTION_TYPE_KEYS,
  getActionMeta,
} from './node-registry.js?v=202612292140';
import {
  ACTION_COST_TABLE,
  SPEECH_PAD,
  SPEECH_RATE,
  actionNaturalCost,
  speechSeconds,
  walkSeconds,
} from './time-cost.js?v=202612292140';
import { classifyDurationConsumer } from './duration-semantics.mjs?v=202612292140';
import { engagementRoleOfAction } from './w10-engagement-profile.mjs?v=202612292140';

export const DURATION_CONTRACT_SCHEMA = 'voxel.wp19-duration-contract/v1';
export const DURATION_CONTRACT_VERSION = '20261225-wp19';

// 对白承载补齐/归一的结构常量。它们描述“字幕与承载卡如何对齐”，
// 不是某个故事的特例；数值仍由本地承载算法与宏 IR 共用。
export const DIALOGUE_CARRIER_NEAR_START = 0.1;
export const DIALOGUE_CARRIER_COVER_EPS = 0.05;
export const DIALOGUE_CARRIER_MIN_GAP = 0.25;

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** talk 的默认承载窗口以 node-registry 为唯一注册表真源。 */
export const TALK_NATURAL_SEGMENT = positiveNumber(getActionMeta('talk')?.duration);

export const PATH_SPEED_DURATION_TYPES = new Set(['walk', 'run']);
export const PATH_GEOMETRY_TYPES = new Set([
  'walk', 'run', 'fly', 'leap_fwd', 'leap_back', 'slide',
]);
export const POINT_CUE_DURATION_TYPES = new Set([
  'face', 'look_at', 'stop', 'idle', 'remove', 'character_stop', 'character_face',
]);

export function speechDurationSeconds(text) {
  return speechSeconds(text);
}

export function pathDurationSeconds(path, speed) {
  return walkSeconds(path, speed);
}

/**
 * 旧宏导入的历史兼容时长。
 *
 * 注意：这不是新生成宏的推荐时长，也不替代注册表/语速/path-speed；
 * 仅用于没有任何可推导时长的旧宏，保持播放器历史行为可预测、可诊断。
 */
export const LEGACY_IMPORT_DEFAULT_DURATION = 2;

function finiteNonNegativeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 计算 XZ 平面路径长度；兼容字符串宏路径、[x,z] 与 [x,y,z] 点。 */
export function measurePathLengthXZ(path) {
  let points = [];
  if (typeof path === 'string') {
    points = path.split(';').map((segment) => {
      const parts = segment.trim().split(',').map(Number);
      if (!Number.isFinite(parts[0])) return null;
      const z = Number.isFinite(parts[2]) ? parts[2] : parts[1];
      return [parts[0], z];
    }).filter(Boolean);
  } else if (Array.isArray(path)) {
    points = path.map((point) => {
      if (!Array.isArray(point) || !Number.isFinite(Number(point[0]))) return null;
      const x = Number(point[0]);
      const z = Number.isFinite(Number(point[2])) ? Number(point[2]) : Number(point[1]);
      return Number.isFinite(z) ? [x, z] : null;
    }).filter(Boolean);
  }
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return length;
}

/**
 * 解析旧宏导入播放器时实际写到节点上的时长。
 *
 * explicit 0 是合法值；walk/run 有 path+speed 时按 XZ 长度/speed；
 * 其余缺失值使用历史 2s 兼容默认，并通过 source 标明这是导入兜底而非作者时长。
 */
export function resolveImportedActionDuration(type, node = {}) {
  const source = node && typeof node === 'object' ? node : {};
  const explicit = finiteNonNegativeNumber(source.duration ?? source.dur);
  if (explicit !== null) {
    return {
      duration: explicit,
      source: 'explicit-action-duration',
      inferred: false,
    };
  }

  const speed = Number(source.speed);
  if (PATH_SPEED_DURATION_TYPES.has(type)
    && source.path != null
    && Number.isFinite(speed)
    && speed > 0) {
    const pathLength = measurePathLengthXZ(source.path);
    if (pathLength > 0) {
      return {
        duration: Math.round((pathLength / speed) * 1000) / 1000,
        source: 'path-speed-estimate',
        inferred: true,
        pathLength,
        speed,
      };
    }
  }

  return {
    duration: LEGACY_IMPORT_DEFAULT_DURATION,
    source: 'legacy-import-default-duration',
    inferred: true,
  };
}

/**
 * 返回单个动作类型的时长合同。
 *
 * @param {string} type 动作类型
 * @param {object} [node] 可选动作实例；存在 path/speed/hitAt/propScript 时优先实例事实
 * @param {object} [options] 透传给 duration-semantics
 */
export function getActionDurationContract(type, node = {}, options = {}) {
  const meta = getActionMeta(type) || {};
  const source = node && typeof node === 'object' ? node : {};
  const semantic = classifyDurationConsumer(type, meta, { ...options, node: source });
  const registryDuration = positiveNumber(source.duration)
    ?? positiveNumber(meta.duration);
  const naturalDuration = positiveNumber(actionNaturalCost(type));
  const hasPath = Array.isArray(source.path) && source.path.length >= 2;
  const hasSpeed = positiveNumber(source.speed) !== null;
  const pathSpeedDuration = hasPath && hasSpeed && PATH_SPEED_DURATION_TYPES.has(type)
    ? pathDurationSeconds(source.path, source.speed)
    : null;

  const isKeyed = semantic.durationRole === 'keyed-performance-window';
  const isLocomotion = semantic.durationRole === 'locomotion-path-window'
    || semantic.durationRole === 'oneshot-path-window'
    || meta.movement === true;
  const isDialogueCarrier = semantic.durationRole === 'dialogue-carrier-window';
  const isNaturalPerformance = semantic.durationRole === 'natural-performance-window';

  let authorDurationForm = 'explicit-duration';
  if (PATH_SPEED_DURATION_TYPES.has(type) && hasPath && hasSpeed) {
    authorDurationForm = 'path-speed-or-explicit-duration';
  } else if (PATH_GEOMETRY_TYPES.has(type) && hasPath) {
    authorDurationForm = 'path-geometry-or-explicit-duration';
  } else if (POINT_CUE_DURATION_TYPES.has(type)) {
    authorDurationForm = 'point-cue-fixed-or-explicit-duration';
  }

  return {
    schema: DURATION_CONTRACT_SCHEMA,
    type,
    registered: Object.keys(meta).length > 0,
    registryDuration,
    naturalDuration,
    pathSpeedDuration,
    authorDurationForm,
    durationRole: semantic.durationRole,
    automationStatus: semantic.automationStatus,
    safeStrategies: [...(semantic.safeStrategies || [])],
    candidateOperations: [...(semantic.candidateOperations || [])],
    dialogueCarrierEligible: isDialogueCarrier
      || (!isLocomotion && !isKeyed && type !== 'remove' && !!meta.eventType),
    dialogueCarrierAutoNormalize: isDialogueCarrier || isNaturalPerformance,
    keyed: isKeyed,
    locomotion: isLocomotion,
    genericDispatch: meta.genericDispatch === true,
    hitAt: positiveNumber(source.hitAt) ?? positiveNumber(meta.hitAt),
    hasPropScript: Array.isArray(source.propScript ?? meta.propScript)
      && (source.propScript ?? meta.propScript).length > 0,
    risks: [...(semantic.risks || [])],
    semantic,
  };
}

/**
 * timing 自动适配“需要延长一个动作窗口”时的写入决策。
 *
 * 关键边界：
 * - talk/普通自然表演：写节点 duration，这是对白承载窗口；
 * - keyed 动作：优先播放策略，其次 hold-tail；不能靠均匀缩放命中/道具相位；
 * - 位移/path-speed：不能为了承载对白而拉长，应由调度/速度/移动时长解决；
 * - 未证明消费方式的动作：保留确认/阻断，不伪装成可自动拉伸。
 *
 * @returns {{op?:string, mode?:string, blocked?:boolean, code?:string, reason:string}}
 */
export function resolveDurationExtensionDecision(input = {}) {
  const {
    targetType = 'track',
    type = '',
    node = {},
    playbackPolicy = null,
    playbackCompiled = null,
    policyCompiles = null,
    usePlaybackPolicies = false,
  } = input;

  if (targetType === 'subtitle') {
    return {
      op: 'timing.alignSubtitleRange',
      reason: '字幕只对齐语音区间，不反写动作动画时长。',
    };
  }

  if (targetType === 'cameraBoundary' || targetType === 'group') {
    return {
      blocked: true,
      code: 'camera-boundary-not-node-duration',
      reason: '硬切/组窗的有效长度由下一剪点、coverage 或 tail 决定，不写相机自身 duration。',
    };
  }

  const contract = input.contract || getActionDurationContract(type, node);

  // WP39-A2：武器/格斗类表演动作（持械/迎械、徒手攻防，含拔剑/收剑等武器关键帧动作）
  //   的时长锁在接触相位、道具关键帧与 W10 配对调度上；对白自动时长不得为承载台词去延长或
  //   保持尾帧（会推后下游动作、打散接触时刻）。这类字幕只作画面提示，不能当对白承载卡。
  const actionMeta = getActionMeta(type) || {};
  // WP39-A2 更正：仅在“为承载对白而申请延长/保持尾帧”（asDialogueCarrier: true，由对白时长计划传入）
  //   时拦截战斗表演动作；WP19 通用时长合同里 keyed 动作的 hold-tail/播放策略分类保持不变。
  const combatPerformance = input.asDialogueCarrier === true && (actionMeta.weapon === 'held'
    || actionMeta.weapon === 'incoming'
    || !!engagementRoleOfAction(type, actionMeta));
  if (combatPerformance) {
    return {
      blocked: true,
      code: 'combat-action-not-dialogue-carrier',
      reason: '武器/格斗动作的时长由接触相位、武器关键帧与 W10 配对调度决定，不能为承载对白延长或保持尾帧；字幕应作画面提示或改用 talk 承载。',
    };
  }

  // WP47：环顾四周（look_around）是扫视环境的手势，不是说话伴随动作；它常因起点/时长与开场旁白字幕重叠
  //   被绑为对白轮次后拉长到字幕结束并触发下游后移（#08 首动作 2.75→3.25、后移 0.42s）。
  //   注意 face/nod 等说话伴随动作在 W15 有既定对白伴随载体合同，不在此拦截。
  //   仅在“为承载对白而申请延长”(asDialogueCarrier===true) 且节点未显式声明 dialogueCarrier/asDialogueCarrier 时阻断。
  const explicitDialogueCarrier = node?.dialogueCarrier === true
    || node?.asDialogueCarrier === true
    || actionMeta.dialogueCarrier === true;
  if (input.asDialogueCarrier === true
      && String(type || '') === 'look_around'
      && !explicitDialogueCarrier) {
    return {
      blocked: true,
      code: 'gesture-not-dialogue-carrier',
      reason: '环顾扫视（look_around）不是说话对白承载窗口；字幕作画面提示即可，不为凑字幕结束时间拉长动作并后移下游。确需该动作承载对白时请显式声明 dialogueCarrier。',
    };
  }
  const policyMode = playbackPolicy?.mode || node?.playbackPolicy?.mode || null;
  const policyConsumable = policyCompiles !== null
    ? policyCompiles === true
    : usePlaybackPolicies === true
      && playbackCompiled?.ok === true
      && !!policyMode;

  if (contract.keyed) {
    if (policyConsumable) {
      return {
        op: 'timing.setPlaybackPolicy',
        mode: policyMode,
        reason: 'keyed 动作使用已编译通过的播放策略消费延长窗口。',
      };
    }
    if (contract.genericDispatch || contract.hasPropScript || contract.hitAt !== null) {
      return {
        op: 'timing.holdNodeTail',
        mode: 'hold-tail',
        reason: 'keyed/道具动作保持作者事件相位，仅在尾部保持末帧，不压缩或均匀缩放关键事件。',
      };
    }
    return {
      blocked: true,
      code: 'keyed-duration-requires-playback-policy',
      reason: '该动作有关键事件但未证明可 hold-tail/播放策略消费，需显式策略或人工确认。',
    };
  }

  if (contract.locomotion) {
    return {
      blocked: true,
      code: 'locomotion-not-dialogue-carrier',
      reason: '位移时长由路径、速度或显式移动窗口决定，不能为承载对白直接拉长；应调整走位/镜头/对白窗。',
    };
  }

  if (contract.dialogueCarrierAutoNormalize) {
    if (policyConsumable) {
      return {
        op: 'timing.setPlaybackPolicy',
        mode: policyMode,
        reason: '对白/自然表演窗口可使用已验证播放策略。',
      };
    }
    return {
      op: 'timing.setNodeDuration',
      reason: '对白承载或自然表演窗口可直接设置节点时长。',
    };
  }

  if (policyConsumable) {
    return {
      op: 'timing.setPlaybackPolicy',
      mode: policyMode,
      reason: '播放策略已编译通过，可由运行时消费目标窗口。',
    };
  }

  if (contract.safeStrategies.includes('window-only')) {
    return {
      op: 'timing.setNodeDuration',
      reason: '时长语义分类为可写表演窗口。',
    };
  }

  return {
    op: 'timing.setNodeDuration',
    requiresConfirmation: true,
    code: 'duration-consumer-needs-policy-or-confirmation',
    reason: '当前动作的播放消费方式未被静态证明；可生成待确认时长候选，但不得在无确认/事务策略时自动均匀拉伸。',
  };
}

/**
 * 生成出口的最小可执行性检查。输入应为已规范化的动作/字幕 IR，而不是故事原文。
 * 只检查“时间/承载”结构；语义是否选对动作属于 WP18-5。
 */
export function validateDurationRunnable(input = {}) {
  const actions = Array.isArray(input.actions) ? input.actions : [];
  const subtitles = Array.isArray(input.subtitles) ? input.subtitles : [];
  const errors = [];
  const warnings = [];

  for (const [index, action] of actions.entries()) {
    if (!action || typeof action !== 'object') continue;
    const type = String(action.type || action.action || '');
    const start = positiveNumber(action.time ?? action.start);
    const explicitDuration = positiveNumber(action.duration ?? action.dur);
    const contract = getActionDurationContract(type, action);
    const pathSpeedDuration = contract.pathSpeedDuration;
    const pointCue = POINT_CUE_DURATION_TYPES.has(type);

    if (!contract.registered) {
      errors.push({ code: 'unknown-action-type', index, type, start });
      continue;
    }

    if (explicitDuration === null && pathSpeedDuration === null && !pointCue) {
      errors.push({
        code: 'action-duration-missing',
        index,
        type,
        start,
        authorForm: contract.authorDurationForm,
        message: `${type} 缺少可解析 duration，且没有 path+speed 几何时长。`,
      });
    }

    if (contract.dialogueCarrierEligible && explicitDuration !== null && explicitDuration < 0.2) {
      warnings.push({
        code: 'dialogue-carrier-too-short',
        index,
        type,
        start,
        duration: explicitDuration,
      });
    }
  }

  for (const [index, cue] of subtitles.entries()) {
    if (!cue || typeof cue !== 'object') continue;
    const rawStart = Number(cue.time ?? cue.start);
    const rawDuration = Number(cue.duration);
    const start = Number.isFinite(rawStart) ? rawStart : null;
    const duration = Number.isFinite(rawDuration) ? rawDuration : null;
    const speaker = String(cue.speaker || cue.character || '').trim();
    if (start === null || duration === null) {
      errors.push({ code: 'subtitle-time-range-invalid', index, speaker, start, duration });
      continue;
    }
    if (duration <= 0) {
      errors.push({ code: 'subtitle-duration-non-positive', index, speaker, start, duration });
    }
    if (!speaker) {
      warnings.push({ code: 'subtitle-speaker-missing', index, start });
    }
  }

  return {
    ok: errors.length === 0,
    schema: DURATION_CONTRACT_SCHEMA,
    errors,
    warnings,
  };
}

function formatCostTable() {
  const entries = Object.entries(ACTION_COST_TABLE || {})
    .filter(([, value]) => Number.isFinite(Number(value)) && Number(value) > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return '（无）';
  return entries.map(([type, value]) => `${type}=${Number(value).toFixed(2)}s`).join('、');
}

/** 供 LLM system prompt 使用；所有数字均来自本模块聚合的 Node 真源。 */
export function formatDurationContractPromptBlock() {
  const keyedTypes = ACTION_TYPE_KEYS
    .filter((type) => {
      const meta = getActionMeta(type) || {};
      return meta.genericDispatch === true || meta.hitAt != null || Array.isArray(meta.propScript);
    })
    .slice(0, 24)
    .join('、');

  return [
    '【时长执行合同（必须遵守；由 Node/CLI duration-contract 生成）】',
    `1. 字幕语音估算为 ${SPEECH_RATE} 字/秒，另加 ${SPEECH_PAD.toFixed(1)}s 起收余量；每条说话字幕必须有同角色、时间覆盖该字幕的 talk 或其他可承载表演动作。`,
    `2. talk 默认承载段为 ${TALK_NATURAL_SEGMENT?.toFixed?.(1) ?? '2.0'}s；长台词应延长承载窗口或拆分话轮，不得让字幕落在没有说话动作的时间。`,
    `3. 普通动作自然成本：${formatCostTable()}。这些是生成预算/默认窗口，不代表关键帧动作可被均匀拉伸。`,
    '4. walk/run 可给 path 与 speed，由后端按几何估算时长；也可显式给 dur。位移不能为了承载对白而被拉长，应调整走位、镜头或对白窗。',
    `5. 含 hitAt/propScript/genericDispatch 的关键动作（如 ${keyedTypes || '战斗/道具动作'}）必须保留作者事件相位；需要覆盖更长对白窗时由播放策略或尾部保持消费，不能要求模型靠放大 dur 改变命中节奏。`,
    '6. 硬切镜头的有效长度由下一剪点、机位组窗口和尾部保持决定；不要为了匹配字幕而给 cut/shot 写入无意义的自身过渡 duration。',
    '7. 所有动作必须输出后端可解析的时间与时长：显式 dur，或合法 path+speed，或后端定义的定点姿态；禁止输出依赖未知默认值的模糊动作。',
  ].join('\n');
}

export function getDurationContractSummary() {
  const roles = {};
  for (const type of ACTION_TYPE_KEYS) {
    const contract = getActionDurationContract(type);
    roles[contract.durationRole] = (roles[contract.durationRole] || 0) + 1;
  }
  return {
    schema: DURATION_CONTRACT_SCHEMA,
    version: DURATION_CONTRACT_VERSION,
    speechRate: SPEECH_RATE,
    speechPad: SPEECH_PAD,
    talkNaturalSegment: TALK_NATURAL_SEGMENT,
    carrier: {
      nearStart: DIALOGUE_CARRIER_NEAR_START,
      coverEps: DIALOGUE_CARRIER_COVER_EPS,
      minGap: DIALOGUE_CARRIER_MIN_GAP,
    },
    pathSpeedTypes: [...PATH_SPEED_DURATION_TYPES],
    roles,
    naturalCostTable: { ...ACTION_COST_TABLE },
  };
}
