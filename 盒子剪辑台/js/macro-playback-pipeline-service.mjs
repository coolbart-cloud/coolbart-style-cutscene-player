/**
 * js/macro-playback-pipeline-service.mjs — WP14-B：宏播放态全阶段流水线的共享操作端服务。
 *
 * 定位：
 *   - 真正的阶段编排、投影令牌屏障、确认门与跨阶段 atomic 检查点仍在浏览器安全的
 *     js/macro-apply-stage-bridge.mjs（它本身不触 DOM / node:*），本模块不复制任何阶段算法。
 *   - 浏览器端桥接器需要一对一的“点击 → 挂起 → 再点击确认”交互；CLI / serve 需要的是
 *     “给定宏文本与授权参数，把可确认的闸门按同一语义推进完，返回与浏览器同形的结果”。
 *     本模块把这层程序化驱动抽出来，供 CLI `project reapply-macro`、serve `macro.reapply`
 *     与后续自动脚本共用；这样三端的阶段结果、确认语义、atomic 回滚字段来自同一实现。
 *
 * 约束：浏览器 / Node 通用，不 import node:* / ../lib/，不触 DOM。
 */

import {
  createMacroApplyStageBridge,
  MACRO_APPLY_PIPELINE_SCHEMA,
  MACRO_APPLY_PIPELINE_STAGES,
  DEFAULT_W10_REPAIR_POLICIES,
} from './macro-apply-stage-bridge.mjs?v=202612292140';
import { runDerivedInvalidation } from './derived-invalidation-runtime.mjs?v=202612292140';
// WP16-C2：阶段上下文键单一真源（session/service 共用；含 targetId / autoMoverFromMemberOrder 等）。
import { STAGE_SESSION_DEFAULT_KEYS } from './stage-context-keys.mjs?v=202612292140';

export {
  MACRO_APPLY_PIPELINE_SCHEMA,
  MACRO_APPLY_PIPELINE_STAGES,
  DEFAULT_W10_REPAIR_POLICIES,
} from './macro-apply-stage-bridge.mjs?v=202612292140';

export {
  classifyMacroApplyStageEnvelope,
  classifyCoverageStageEnvelope,
  classifyScheduleStageEnvelope,
  classifyW10StageEnvelope,
  classifyPipelineStageEnvelope,
} from './macro-apply-stage-bridge.mjs?v=202612292140';

export const MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA = 'voxel.macro-playback-pipeline-service/v1';

// WP16-C2：与 stage-context-keys 同源（session 构造期白名单 = 本清单 = STAGE_OPTION_KEYS 前缀）。
const SESSION_DEFAULT_KEYS = [...STAGE_SESSION_DEFAULT_KEYS];

const STAGE_OPTION_KEYS = [
  ...SESSION_DEFAULT_KEYS,
  'start', 'end', 'minimumShotDuration', 'mergeGap', 'headPadding', 'tailPadding', 'extendAction',
  'ripple', 'usePlaybackPolicies', 'bindings', 'binding', 'overrides', 'lockedNodeIds',
  'allowOverwriteManual', 'includeReactions', 'reactionMinGap', 'shotPlan', 'allowW10Repair',
  'performanceWindowCarrier',
];

function pickKeys(source, keys) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

function makeBridgeOptions(host, options) {
  const defaults = {
    ...pickKeys(options, SESSION_DEFAULT_KEYS),
    ...(options.defaults && typeof options.defaults === 'object' ? options.defaults : {}),
  };
  const bridgeOptions = {
    defaults,
    atomic: options.atomic === true,
    w10RepairGate: options.w10RepairGate === true,
  };
  if (typeof options.scheduleApply === 'function') bridgeOptions.scheduleApply = options.scheduleApply;
  if (typeof options.createSession === 'function') bridgeOptions.createSession = options.createSession;
  if (options.sessionOptions && typeof options.sessionOptions === 'object') {
    bridgeOptions.sessionOptions = options.sessionOptions;
  }
  if (typeof options.w10Repair === 'function') bridgeOptions.w10Repair = options.w10Repair;
  if (options.w10Policies && typeof options.w10Policies === 'object') {
    bridgeOptions.w10Policies = options.w10Policies;
  }
  return { bridgeOptions, defaults };
}

function makeStageOptions(options, defaults) {
  return {
    ...defaults,
    ...pickKeys(options, STAGE_OPTION_KEYS),
    ...(options.stageOptions && typeof options.stageOptions === 'object' ? options.stageOptions : {}),
  };
}

/**
 * 程序化推进宏播放态全阶段流水线（timing → coverage → schedule → w10-refresh）。
 *
 * 与浏览器桥接器的关系：
 *   - 本函数内部创建 createMacroApplyStageBridge，先调 previewPipelineAfterMacroApply；
 *   - 只要结果仍 needsConfirm 且调用方授权确认（options.confirm===true 或 confirm(result, pass) 返回 true），
 *     就按浏览器的同一确认参数（allowRipple/allowConfirmation）调用 confirmPending，直到完成、
 *     失败被拒、或遇到未授权的确认门；
 *   - 返回体保留 bridge 的全部字段，并附加 serviceSchema / confirmationPasses / confirmations /
 *     pendingAtEnd，便于 CLI/serve 与自动化脚本诊断。
 *
 * options:
 *   text            宏文本（与写入 host 的文本一致，供 pending 文本一致性校验）
 *   defaults        阶段会话默认参数（convergeId/cues/speakerMap/...）
 *   stageOptions    传给各阶段 planner 的覆盖参数
 *   stages          只跑指定阶段子集（默认全阶段）
 *   atomic          是否启用跨阶段检查点回滚（默认 false，浏览器真实入口与 CLI pipeline 会显式开启）
 *   confirm         true 或 (result, pass) => boolean；未授权时停在第一个待确认门
 *   w10RepairGate   是否把 W10 待修复边作为确认门（默认 false，report-only；true 时需 confirm）
 *   allowW10Repair  显式授权 W10 修复（否则 W10 只报告）
 *   w10Repair       可选 W10 修复适配器（判据注入失败用）
 *   createSession / scheduleApply / sessionOptions 透传给桥接器
 */
function makePipelineRunnerContext(host, options = {}) {
  const { bridgeOptions, defaults } = makeBridgeOptions(host, options);
  const stageOptions = makeStageOptions(options, defaults);
  const stages = Array.isArray(options.stages) && options.stages.length
    ? options.stages.filter((stage) => MACRO_APPLY_PIPELINE_STAGES.includes(stage))
    : undefined;
  const pipelineOptions = {
    atomic: options.atomic === true,
    ...(stages ? { stages } : {}),
  };
  const bridge = createMacroApplyStageBridge(host, bridgeOptions);
  return { bridge, defaults, stageOptions, pipelineOptions };
}

function authorizePipelineConfirm(options, current, pass) {
  if (typeof options.confirm === 'function') {
    try {
      return options.confirm(current, pass) === true;
    } catch {
      return false;
    }
  }
  return options.confirm === true;
}

function drivePipelineConfirmations(bridge, text, options, initialResult) {
  const confirmations = [];
  const maxConfirmPasses = Number.isFinite(options.maxConfirmPasses) && options.maxConfirmPasses > 0
    ? Math.floor(options.maxConfirmPasses)
    : MACRO_APPLY_PIPELINE_STAGES.length + 4;
  let result = initialResult;
  let pass = 0;
  while (result && result.needsConfirm === true && result.mode === 'needs-confirm' && pass < maxConfirmPasses) {
    if (!authorizePipelineConfirm(options, result, pass)) break;
    const pendingStage = result.pending?.stage || null;
    const pendingStatusText = result.pending?.statusText || null;
    const confirmOptions = {
      allowRipple: true,
      allowConfirmation: true,
      allowOverwriteManual: options.allowOverwriteManual === true,
      allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
      allowW10Repair: true,
      ...(options.batchIdempotencyKey ? { batchIdempotencyKey: options.batchIdempotencyKey } : {}),
    };
    let next;
    try {
      next = bridge.confirmPending(text, confirmOptions);
    } catch (error) {
      confirmations.push({
        pass,
        stage: pendingStage,
        handled: true,
        ok: false,
        code: error?.code || 'PIPELINE_CONFIRM_EXCEPTION',
        rolledBack: false,
      });
      result = {
        ...result,
        ok: false,
        applied: false,
        handled: true,
        needsConfirm: false,
        mode: 'completed',
        code: error?.code || 'PIPELINE_CONFIRM_EXCEPTION',
        statusText: `流水线确认异常（${error?.message || error}）`,
      };
      break;
    }
    const entry = {
      pass,
      stage: pendingStage,
      pendingStatusText,
      handled: next?.handled === true,
      ok: next?.ok !== false,
      mode: next?.mode || null,
      code: next?.code || null,
      rolledBack: next?.rolledBack === true,
    };
    confirmations.push(entry);
    pass += 1;
    if (!next) {
      result = {
        ...result,
        ok: false,
        applied: false,
        handled: true,
        needsConfirm: false,
        mode: 'completed',
        code: 'PIPELINE_CONFIRM_EMPTY',
        statusText: '流水线确认未返回结果',
      };
      break;
    }
    if (next.handled !== true) {
      result = next;
      break;
    }
    result = next;
  }
  return { result, confirmations };
}

/**
 * WP16-C2：可复用的多步流水线运行器（命令端/服务适配面用）。
 * 与 runMacroPlaybackPipeline 共用同一条确认循环；额外暴露 resume(contextPatch)，
 * 让“已预览/已应用后换上下文重规划”也能从 Node/CLI 走通，而不只是浏览器内部能力。
 */
export function createMacroPlaybackPipelineRunner(host, options = {}) {
  if (!host || typeof host !== 'object') return null;
  const { bridge, defaults, stageOptions, pipelineOptions } = makePipelineRunnerContext(host, options);
  const defaultText = typeof options.text === 'string' ? options.text : '';
  return {
    bridge,
    defaults,
    stageOptions,
    pipelineOptions,
    run(text = defaultText) {
      const initial = bridge.previewPipelineAfterMacroApply(text, stageOptions, pipelineOptions);
      const driven = drivePipelineConfirmations(bridge, text, options, initial);
      return { ...driven, text };
    },
    resume(contextPatch = {}, text = defaultText) {
      const initial = bridge.resumePipelineWithContext(text, contextPatch, { atomic: pipelineOptions.atomic });
      const driven = drivePipelineConfirmations(bridge, text, options, initial);
      return { ...driven, text, contextPatch };
    },
    snapshot: () => bridge.stageSnapshot(),
    status: () => bridge.status(),
  };
}

export function runMacroPlaybackPipeline(host, options = {}) {
  const text = typeof options.text === 'string' ? options.text : '';
  if (!host || typeof host !== 'object') {
    return {
      schema: MACRO_APPLY_PIPELINE_SCHEMA,
      serviceSchema: MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA,
      ok: false,
      applied: false,
      pipeline: true,
      code: 'PIPELINE_HOST_REQUIRED',
      message: 'runMacroPlaybackPipeline: host required',
      stages: [],
      failures: [],
      confirmations: [],
      confirmationPasses: 0,
      pendingAtEnd: false,
      durationLedger: null,
      durationLedgerSummary: null,
    };
  }

  const { bridge, defaults, stageOptions, pipelineOptions } = makePipelineRunnerContext(host, options);
  let result;
  let confirmations = [];
  try {
    const initial = bridge.previewPipelineAfterMacroApply(text, stageOptions, pipelineOptions);
    const driven = drivePipelineConfirmations(bridge, text, options, initial);
    result = driven.result;
    confirmations = driven.confirmations;
  } catch (error) {
    return {
      schema: MACRO_APPLY_PIPELINE_SCHEMA,
      serviceSchema: MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA,
      ok: false,
      applied: false,
      pipeline: true,
      code: error?.code || 'PIPELINE_RUN_EXCEPTION',
      message: String(error?.message || error),
      stages: [],
      failures: [],
      confirmations,
      confirmationPasses: 0,
      pendingAtEnd: false,
      durationLedger: null,
      durationLedgerSummary: null,
    };
  }

  const finalSnapshot = bridge.stageSnapshot();
  const finalAdaptationStatus = bridge.adaptationStatus();
  const finalResult = {
    ...result,
    serviceSchema: MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA,
    confirmations,
    confirmationPasses: confirmations.length,
    pendingAtEnd: result?.needsConfirm === true,
    bridgeStatus: bridge.status(),
    durationLedger: finalSnapshot.durationLedger || null,
    durationLedgerSummary: finalAdaptationStatus.durationLedgerSummary || null,
  };

  if (options.derivedRuntime === true) {
    // WP14-C：宏重应用后的真实事件入口；只做最终一致性复诊/补算，不替代桥接器阶段推进。
    finalResult.derivedRuntime = runDerivedInvalidation(host, {
      trigger: 'macro-apply',
      globalScope: true,
      convergeId: options.convergeId ?? defaults.convergeId ?? options.group ?? null,
    }, {
      convergeId: options.convergeId ?? defaults.convergeId ?? options.group ?? null,
      allowConfirmation: options.confirm === true,
      allowRipple: true,
      allowOverwriteManual: options.allowOverwriteManual === true,
      allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
      autoRecompute: finalResult.needsConfirm !== true,
      ...(options.w10Policies ? { w10Policies: options.w10Policies } : {}),
    });
  }

  return finalResult;
}