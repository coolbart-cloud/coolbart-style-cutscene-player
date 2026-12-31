/**
 * js/derived-invalidation-runtime.mjs — WP14-C：派生失效运行时与自动重算接线内核。
 *
 * 职责边界（不改写任何既有算法）：
 *   1. 复用 WP13-A `buildDerivedInvalidationPlan` 把真实事件产生的 changedNodeIds /
 *      changedDomainIds / globalScope 变成失效传播计划（含拓扑 providerOrder）；
 *   2. 按 providerOrder 把有限几个“已有编排入口”串起来执行：
 *      - w10-bake               → js/w10-derived-repair-service.mjs（默认按 W10_DEFAULT_REPAIR_POLICIES 全开：stale 重烘、invalid/缺失端点清除，均可撤销）
 *      - w9-coverage-cuts       → js/playback-stage-session.mjs coverage 阶段（复用 coverage-auto-orchestration）
 *      - w8-convergence-schedule→ js/playback-stage-session.mjs schedule 阶段（复用 schedule-auto-orchestration + hostScheduleApplyAdapter）
 *   3. 共享层清理 `invalidateTimelineCaches`；浏览器适配层通过 options.invalidateFrameCache 注入
 *      `js/frame-render.js#invalidateFrameCache`，另兼容 host.invalidatePlaybackCache 钩子；
 *   4. 用主机级 WeakSet 做重入保护：coverage 写入内部会再次走 W9 批次，若上层再次调用本模块，
 *      嵌套调用直接返回 `derived-runtime-reentrant`，避免“重算回写 → 再次失效 → 无限循环”；
 *   5. 用 WP14-A `deriveDerivedDomainStatuses` 在重算前后各取一次派生域状态，输出可诊断的
 *      transitions/providerResults；不伪造 coverage/schedule 的持久化指纹。
 *
 * 这不是新的优化器：所有计划/写入/修复都走既有模块；本模块只负责“事件 → 计划 → 顺序执行 →
 * 缓存清理 → 状态复诊”的编排与诊断。
 *
 * 浏览器安全：不 import node:* / ../lib/ / DOM 全局。
 *
 * schema: voxel.derived-invalidation-runtime/v1
 */

import {
  DEFAULT_DERIVED_DEPENDENCY_GRAPH,
  buildDerivedInvalidationPlan,
} from './derived-dependency-graph.mjs?v=202612292140';
import {
  deriveDerivedDomainStatuses,
  findDerivedDomainStatus,
} from './derived-domain-status.mjs?v=202612292140';
import { repairW10DerivedArtifactsForHost } from './w10-derived-repair-service.mjs?v=202612292140';
import { W10_DEFAULT_REPAIR_POLICIES } from './w10-derived-repair-plan.mjs?v=202612292140';
import { createPlaybackStageSession } from './playback-stage-session.mjs?v=202612292140';
import {
  hostScheduleApplyAdapter,
  SCHEDULE_NO_WALK_CODE,
} from './schedule-auto-orchestration.mjs?v=202612292140';
import { invalidateTimelineCaches } from './timeline-transaction.mjs?v=202612292140';

export const DERIVED_INVALIDATION_RUNTIME_SCHEMA = 'voxel.derived-invalidation-runtime/v1';

/** 运行时实际可执行的 provider（与 derived-dependency-graph 中 providerReady 节点一一对应）。 */
export const DERIVED_RUNTIME_PROVIDER_IDS = Object.freeze([
  'w10-bake',
  'w9-coverage-cuts',
  'w8-convergence-schedule',
]);

/** 已知事件触发名（仅用于诊断/判据；未知 trigger 仍按 changed* 正常传播）。 */
export const DERIVED_RUNTIME_TRIGGERS = Object.freeze([
  'w9-batch',
  'w9-undo',
  'w9-redo',
  'coverage-write',
  'schedule-write',
  'subtitle-change',
  'macro-apply',
  'manual',
]);

const ACTIVE_HOSTS = new WeakSet();

export function isDerivedInvalidationRunning(host) {
  return Boolean(host && typeof host === 'object' && ACTIVE_HOSTS.has(host));
}

function asString(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
}

function idList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(asString).filter(Boolean))];
}

// WP14-F：把 coverage/schedule 的 blocked/no-change 明确分类，区分良性不适用与缺输入/冲突/需确认。
export function classifyDerivedSkipDisposition(stage, code, status = null) {
  const c = String(code || '');
  if (status === 'needs-confirmation' || c.endsWith('-needs-confirmation')) return 'confirmation-required';
  if (c === 'coverage-applied' || c === 'schedule-applied') return 'applied';
  if (c === 'coverage-already-applied' || c === 'schedule-report-only' || c.endsWith('-no-write')) return 'applied-no-change';
  const benign = new Set([
    'no-dialogue-cues',
    'schedule-no-walk-needed',
    'coverage-no-change',
    'no-coverage-change',
  ]);
  if (benign.has(c)) return 'not-applicable';
  const missing = new Set([
    'converge-id-required',
    'auto-role-binding-unresolved',
    'role-binding-unresolved',
    'schedule-intent-unresolved',
    'coverage-binding-incomplete',
    'schedule-report-required',
    'schedule-apply-adapter-required',
  ]);
  if (missing.has(c)) return 'missing-input';
  const conflict = new Set([
    'schedule-intent-ambiguous',
    'coverage-conflict',
    'schedule-conflict',
    'role-ambiguous-in-speaker-map',
    'schedule-not-executable',
  ]);
  if (conflict.has(c)) return 'conflict';
  if (c === 'coverage-plan-blocked' || c === 'schedule-blocked' || c.endsWith('-blocked')) return 'blocked';
  if (c.endsWith('-apply-failed') || c.endsWith('-repair-failed') || c.endsWith('-failed')) return 'failed';
  return stage === 'coverage' || stage === 'schedule' ? 'unknown' : status || 'unknown';
}

function summarizeW10Repair(result) {
  if (!result || typeof result !== 'object') return null;
  const plan = result.plan || null;
  return {
    ok: result.ok === true,
    applied: result.applied === true,
    changed: result.changed === true,
    code: result.code || null,
    action: result.action || null,
    actionableCount: Array.isArray(plan?.actionable) ? plan.actionable.length : 0,
    actions: Array.isArray(plan?.actionable)
      ? plan.actionable.slice(0, 12).map((item) => ({
        edgeId: item.edgeId,
        action: item.action,
        status: item.status,
        reason: item.reason ?? null,
      }))
      : [],
    resultCount: Array.isArray(result.results) ? result.results.length : 0,
    failedEdgeId: result.failedEdgeId || null,
    message: result.message || null,
  };
}

function summarizeStageOutcome(outcome, extra = {}) {
  return {
    ok: outcome?.ok === true,
    applied: outcome?.applied === true,
    alreadyApplied: outcome?.alreadyApplied === true,
    code: outcome?.code || null,
    ...extra,
  };
}

/**
 * 从显式 options / context / 变更节点自身 convergeId / 唯一 group 推断 convergeId。
 * 不伪造：多组且无显式来源时返回 null，让 coverage/schedule 计划按既有代码返回 blocked 诊断。
 */
function resolveConvergeId(host, context, options) {
  const explicit = asString(options.convergeId)
    || asString(options.group)
    || asString(context.convergeId)
    || asString(context.group);
  if (explicit) return explicit;

  const changedIds = new Set(idList(context.changedNodeIds));
  if (changedIds.size) {
    for (const track of host.tracks || []) {
      for (const node of track?.nodes || []) {
        if (node && changedIds.has(String(node.id))) {
          const id = asString(node.convergeId);
          if (id) return id;
        }
      }
    }
    for (const node of host.cameraTrack?.nodes || []) {
      if (node && changedIds.has(String(node.id))) {
        const id = asString(node.convergeId);
        if (id) return id;
      }
    }
  }

  const groups = new Set();
  for (const node of host.cameraTrack?.nodes || []) {
    if (node?.type === 'group') {
      const id = asString(node.convergeId);
      if (id) groups.add(id);
    }
  }
  if (groups.size === 1) return [...groups][0];
  return null;
}

function buildStageConfig(host, context, options) {
  const config = {
    ...(options.defaults && typeof options.defaults === 'object' ? options.defaults : {}),
    ...(options.stageDefaults && typeof options.stageDefaults === 'object' ? options.stageDefaults : {}),
  };
  const convergeId = resolveConvergeId(host, context, options);
  if (convergeId) config.convergeId = convergeId;
  const moverId = asString(options.moverId) || asString(context.moverId);
  if (moverId) config.moverId = moverId;
  for (const key of [
    'group', 'cues', 'speakerMap', 'roleTracks', 'roleLanes', 'roleMap',
    'memberIds', 'autoRoleBinding', 'roleBindingPolicy', 'reconcileObsolete',
  ]) {
    if (options[key] !== undefined) config[key] = options[key];
  }
  if (options.coverageOptions && typeof options.coverageOptions === 'object') {
    Object.assign(config, options.coverageOptions);
  }
  return config;
}

function runCacheInvalidation(host, options) {
  let timeline = null;
  try {
    timeline = invalidateTimelineCaches(host);
  } catch (error) {
    timeline = { error: String(error?.message || error) };
  }

  let playbackCache = null;
  if (typeof host.invalidatePlaybackCache === 'function') {
    try {
      playbackCache = host.invalidatePlaybackCache();
    } catch (error) {
      playbackCache = { error: String(error?.message || error) };
    }
  }

  let browser = null;
  const frameInvalidator = typeof options.invalidateFrameCache === 'function'
    ? options.invalidateFrameCache
    : (typeof host.invalidateFrameCache === 'function' ? host.invalidateFrameCache : null);
  if (frameInvalidator) {
    try {
      browser = frameInvalidator();
    } catch (error) {
      browser = { error: String(error?.message || error) };
    }
  }

  return {
    timeline,
    playbackCache,
    browser,
  };
}

function executeW10(host, beforeStatus, options) {
  const status = beforeStatus?.status || 'not-applicable';
  if (status !== 'stale' && status !== 'blocked') {
    return {
      attempted: false,
      applied: false,
      code: status === 'current' ? 'w10-already-current' : 'w10-not-needed',
      statusBefore: status,
    };
  }
  if (options.repairW10 === false) {
    return {
      attempted: false,
      applied: false,
      code: 'w10-repair-disabled',
      statusBefore: status,
    };
  }

  // WP14-G 决策（按播放时长体系整体目标，不再留待确认陷阱）：W10 bake 是派生快照，
  // 目标是与上游动作保持同帧一致且可撤销，因此默认全开默认策略：
  // stale→重烘焙、invalid→清除坏快照、missing endpoints→清除失联曲线；
  // 不触碰动作节点/手工编排，每次修改进入既有 W10 历史可逐条撤销。
  const policies = options.w10Policies && typeof options.w10Policies === 'object'
    ? { ...options.w10Policies }
    : { ...W10_DEFAULT_REPAIR_POLICIES };
  const repairOptions = { ...policies };
  if (options.edgeId) repairOptions.edgeId = options.edgeId;
  if (Array.isArray(options.edgeIds)) repairOptions.edgeIds = options.edgeIds;

  const repaired = repairW10DerivedArtifactsForHost(host, repairOptions);
  return {
    attempted: true,
    applied: repaired?.applied === true,
    changed: repaired?.changed === true,
    code: repaired?.ok === true
      ? (repaired.applied === true ? 'w10-repaired' : 'w10-no-actionable-repair')
      : (repaired?.code || 'w10-repair-failed'),
    statusBefore: status,
    detail: summarizeW10Repair(repaired),
  };
}

function executeCoverage(session, stageConfig, options) {
  const stageOptions = {
    ...stageConfig,
    ...(options.coverageOptions && typeof options.coverageOptions === 'object' ? options.coverageOptions : {}),
  };
  const envelope = session.planStage('coverage', stageOptions);
  const status = envelope.status;
  const base = {
    envelopeStatus: status,
    operationCount: Array.isArray(envelope.plan?.operations) ? envelope.plan.operations.length : 0,
    planCode: envelope.plan?.code || null,
  };

  const coverageCode = envelope.plan?.code || null;
  const blockedCode = coverageCode || 'coverage-plan-blocked';
  if (status === 'blocked') {
    return { attempted: false, applied: false, code: blockedCode, disposition: classifyDerivedSkipDisposition('coverage', blockedCode, status), ...base };
  }
  if (status === 'no-change') {
    const code = envelope.plan?.code || 'coverage-no-change';
    return { attempted: false, applied: false, code, disposition: classifyDerivedSkipDisposition('coverage', code, status), ...base };
  }
  if (status === 'needs-confirmation' && options.allowConfirmation !== true) {
    return { attempted: false, applied: false, code: 'coverage-needs-confirmation', disposition: 'confirmation-required', ...base };
  }

  const outcome = session.applyStage('coverage', envelope, {
    includeReactions: options.allowConfirmation === true,
    includeUnconfirmedReactions: options.allowConfirmation === true,
    allowCoverageRipple: options.allowConfirmation === true && options.allowRipple !== false,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    batchIdempotencyKey: options.coverageBatchIdempotencyKey || options.batchIdempotencyKey,
    registry: session.registry,
  });

  const coverageOutcomeCode = outcome.ok === false
    ? (outcome.code || 'coverage-apply-failed')
    : (outcome.applied === true
      ? 'coverage-applied'
      : (outcome.alreadyApplied === true ? 'coverage-already-applied' : 'coverage-no-write'));
  return {
    attempted: true,
    ...summarizeStageOutcome(outcome, base),
    operationCount: outcome.operationCount ?? base.operationCount,
    code: coverageOutcomeCode,
    disposition: classifyDerivedSkipDisposition('coverage', coverageOutcomeCode, status),
  };
}

function executeSchedule(host, session, stageConfig, options) {
  const stageOptions = {
    ...stageConfig,
    ...(options.scheduleOptions && typeof options.scheduleOptions === 'object' ? options.scheduleOptions : {}),
  };
  const envelope = session.planStage('schedule', stageOptions);
  const status = envelope.status;
  const base = {
    envelopeStatus: status,
    reportStatus: envelope.plan?.status || null,
    reportCode: envelope.plan?.code || null,
  };
  if (status === 'blocked') {
    const blockedCode = envelope.plan?.code || 'schedule-blocked';
    return { attempted: false, applied: false, code: blockedCode, disposition: classifyDerivedSkipDisposition('schedule', blockedCode, status), ...base };
  }
  if (status === 'no-change') {
    const code = envelope.plan?.code || SCHEDULE_NO_WALK_CODE;
    return { attempted: false, applied: false, code, disposition: classifyDerivedSkipDisposition('schedule', code, status), ...base };
  }
  if (status === 'needs-confirmation' && options.allowConfirmation !== true) {
    return { attempted: false, applied: false, code: 'schedule-needs-confirmation', disposition: 'confirmation-required', ...base };
  }

  const adapter = typeof options.scheduleApply === 'function'
    ? options.scheduleApply
    : (typeof host.applyScheduleTransaction === 'function' ? hostScheduleApplyAdapter : null);
  if (!adapter) {
    return { attempted: false, applied: false, code: 'schedule-apply-adapter-required', ...base };
  }

  const outcome = session.applyStage('schedule', envelope, {
    scheduleApply: adapter,
    allowRipple: options.allowConfirmation === true && options.allowRipple !== false,
    targetCutId: options.targetCutId,
    targetKey: options.targetKey,
    targetKeys: options.targetKeys,
  });
  const walkNodeId = outcome?.result?.walkNodeId || outcome?.result?.receipt?.walkNodeId || null;
  const walkKey = outcome?.result?.walkKey || outcome?.result?.receipt?.walkKey || null;
  const scheduleOutcomeCode = outcome.ok === false
    ? (outcome.code || 'schedule-apply-failed')
    : (outcome.applied === true
      ? 'schedule-applied'
      : (outcome.reportOnly === true ? 'schedule-report-only' : 'schedule-no-write'));
  return {
    attempted: true,
    ...summarizeStageOutcome(outcome, base),
    walkNodeId,
    walkKey,
    code: scheduleOutcomeCode,
    disposition: classifyDerivedSkipDisposition('schedule', scheduleOutcomeCode, status),
  };
}

function summarizeProvider(result, order) {
  const { detail, ...rest } = result;
  return {
    order,
    ...rest,
    ...(detail ? { detail } : {}),
  };
}

/**
 * 入口：根据真实事件上下文执行失效传播与可自动化的派生重算。
 *
 * context:
 *   - trigger?: 事件名（见 DERIVED_RUNTIME_TRIGGERS，自由字符串仅作诊断）
 *   - changedNodeIds?: W9/动作/字幕/相机节点 id（由 WP13-A classifyChangedNodeIdsToDomains 映射到域）
 *   - changedDomainIds?: 显式种子域（优先于 changedNodeIds）
 *   - globalScope?: true = 全部派生域作为种子（导入/重建/未知变更时使用）
 *   - convergeId/group/moverId?: 透传计划上下文
 *
 * options:
 *   - autoRecompute?: 默认 true；false 时只出计划/状态/缓存清理，不写任何派生域
 *   - repairW10?: 默认 true；false 时只诊断不修 W10
 *   - w10Policies?: 覆盖 W10 修复策略（默认 W10_DEFAULT_REPAIR_POLICIES 全开）
 *   - autoCoverage?: 默认 true
 *   - autoSchedule?: 默认 true
 *   - allowConfirmation?: 默认 false；true 时才提交 requiresConfirmation 的 coverage/schedule 计划
 *   - allowRipple?: 默认 true（仅当 allowConfirmation=true 时生效）；false 禁止 schedule ripple
 *   - allowOverwriteManual?: 默认 false（保持手改保护）
 *   - allowAmbiguousIdentity?: 默认 false
 *   - convergeId/group/moverId/cues/speakerMap/roleTracks/roleLanes/memberIds/...: 透传阶段编排
 *   - scheduleApply?: 自定义 W8 写回适配器（默认 host.applyScheduleTransaction）
 *   - invalidateFrameCache?: 浏览器适配层注入；共享层始终已经调用 invalidateTimelineCaches
 */
export function runDerivedInvalidation(host, context = {}, options = {}) {
  const trigger = asString(context?.trigger) || 'manual';
  const safeContext = context && typeof context === 'object' ? context : {};
  const safeOptions = options && typeof options === 'object' ? options : {};

  if (!host || typeof host !== 'object') {
    return {
      ok: false,
      schema: DERIVED_INVALIDATION_RUNTIME_SCHEMA,
      code: 'host-required',
      trigger,
      plan: null,
      providerResults: [],
      transitions: [],
      statusesBefore: null,
      statusesAfter: null,
    };
  }

  if (ACTIVE_HOSTS.has(host)) {
    return {
      ok: true,
      skipped: true,
      reentrant: true,
      schema: DERIVED_INVALIDATION_RUNTIME_SCHEMA,
      code: 'derived-runtime-reentrant',
      trigger,
      plan: null,
      providerResults: [],
      transitions: [],
      cache: null,
      summary: {
        affectedNodes: 0,
        executedProviders: 0,
        appliedProviders: 0,
        writes: 0,
        reentrantSkips: 1,
      },
    };
  }

  ACTIVE_HOSTS.add(host);
  try {
    const changedDomainIds = Array.isArray(safeOptions.changedDomainIds)
      ? safeOptions.changedDomainIds
      : safeContext.changedDomainIds;
    const plan = buildDerivedInvalidationPlan(
      DEFAULT_DERIVED_DEPENDENCY_GRAPH,
      {
        changedNodeIds: safeContext.changedNodeIds,
        changedDomainIds,
        globalScope: safeContext.globalScope === true,
      },
      {
        host,
        changedDomainIds,
        registeredProviderIds: DERIVED_RUNTIME_PROVIDER_IDS,
      },
    );

    const statusesBefore = deriveDerivedDomainStatuses(host);
    const cacheBefore = runCacheInvalidation(host, {
      invalidateFrameCache: safeOptions.invalidateFrameCache,
    });

    const autoRecompute = safeOptions.autoRecompute !== false;
    const stageConfig = buildStageConfig(host, safeContext, safeOptions);
    let session = null;
    const providerResults = [];
    let writes = 0;
    let order = 0;

    // 执行顺序沿用既有阶段通道 timing → coverage → schedule → w10-refresh 的下游顺序：
    // coverage/schedule 的写回会改变最终时间线（例如新增 walk 节点），W10 快照指纹应以
    // 写回后的时间线为准，所以 W10 必须最后执行；三者都只依赖 action-timing，彼此无依赖，
    // 仍是合法拓扑序。只执行本次 plan 实际命中的 provider，不额外扩大失效范围。
    const plannedProviders = new Set(plan.providerOrder || []);
    const providersToRun = ['w9-coverage-cuts', 'w8-convergence-schedule', 'w10-bake']
      .filter((providerId) => plannedProviders.has(providerId));
    for (const providerId of providersToRun) {
      const nodeId = providerId === 'w10-bake'
        ? 'w10-bake'
        : (providerId === 'w9-coverage-cuts' ? 'camera-coverage' : 'camera-schedule');
      const beforeStatus = findDerivedDomainStatus(statusesBefore, nodeId);
      const record = {
        order,
        providerId,
        nodeId,
        attempted: false,
        applied: false,
        statusBefore: beforeStatus?.status || null,
      };

      if (!autoRecompute) {
        record.code = 'auto-recompute-disabled';
        providerResults.push(record);
        order += 1;
        continue;
      }

      try {
        if (providerId === 'w10-bake') {
          Object.assign(record, executeW10(host, beforeStatus, safeOptions));
        } else if (providerId === 'w9-coverage-cuts') {
          if (safeOptions.autoCoverage === false) {
            record.code = 'coverage-auto-disabled';
          } else {
            if (!session) {
              session = createPlaybackStageSession(host, {
                defaults: stageConfig,
                scheduleApply: typeof safeOptions.scheduleApply === 'function'
                  ? safeOptions.scheduleApply
                  : null,
              });
            }
            Object.assign(record, executeCoverage(session, stageConfig, safeOptions));
          }
        } else if (providerId === 'w8-convergence-schedule') {
          if (safeOptions.autoSchedule === false) {
            record.code = 'schedule-auto-disabled';
          } else {
            if (!session) {
              session = createPlaybackStageSession(host, {
                defaults: stageConfig,
                scheduleApply: typeof safeOptions.scheduleApply === 'function'
                  ? safeOptions.scheduleApply
                  : null,
              });
            }
            Object.assign(record, executeSchedule(host, session, stageConfig, safeOptions));
          }
        } else {
          record.code = 'provider-not-implemented';
        }
      } catch (error) {
        record.ok = false;
        record.attempted = true;
        record.applied = false;
        record.code = 'derived-provider-threw';
        record.error = String(error?.message || error);
      }

      if (record.applied === true) writes += 1;
      providerResults.push(record);
      order += 1;
    }

    // 重算可能改写时间线（coverage W9 批次 / schedule walk 写回），再次清缓存。
    const cacheAfter = writes > 0 ? runCacheInvalidation(host, {
      invalidateFrameCache: safeOptions.invalidateFrameCache,
    }) : null;

    const statusesAfter = deriveDerivedDomainStatuses(host);
    const transitions = [];
    for (const beforeDomain of statusesBefore.domains || []) {
      const afterDomain = findDerivedDomainStatus(statusesAfter, beforeDomain.nodeId);
      const before = beforeDomain.status;
      const after = afterDomain?.status || null;
      if (before !== after) {
        transitions.push({
          nodeId: beforeDomain.nodeId,
          title: beforeDomain.title,
          before,
          after,
          changed: true,
        });
      }
    }

    const appliedProviders = providerResults.filter((item) => item.applied === true).length;
    return {
      ok: true,
      schema: DERIVED_INVALIDATION_RUNTIME_SCHEMA,
      skipped: false,
      reentrant: false,
      trigger,
      plan,
      providerOrder: providersToRun,
      planProviderOrder: plan.providerOrder,
      providerResults,
      transitions,
      statusesBefore: {
        schema: statusesBefore.schema,
        summary: statusesBefore.summary,
      },
      statusesAfter: {
        schema: statusesAfter.schema,
        summary: statusesAfter.summary,
      },
      cache: {
        before: cacheBefore,
        after: cacheAfter,
      },
      summary: {
        affectedNodes: plan.affectedNodeIds.length,
        unresolvedChangedNodes: plan.unresolvedChangedNodeIds.length,
        providersPlanned: providersToRun.length,
        executedProviders: providerResults.filter((item) => item.attempted === true).length,
        appliedProviders,
        writes,
        transitions: transitions.length,
        staleToCurrent: transitions.filter((item) => item.before === 'stale' && item.after === 'current').length,
      },
    };
  } finally {
    ACTIVE_HOSTS.delete(host);
  }
}

/**
 * 轻量适配器：调用方已有 W9 结果/阶段结果时，直接把变更 id / 域收集成 runtime context；
 * 不改变原结果对象，返回附加了 `derivedRuntime` 的新对象（便于 CLI/serve 统一输出）。
 */
export function attachDerivedRuntime(host, result, context = {}, options = {}) {
  const derivedRuntime = runDerivedInvalidation(host, context, options);
  if (!result || typeof result !== 'object') return derivedRuntime;
  return {
    ...result,
    derivedRuntime,
  };
}

/**
 * 从 W9 操作列表提取可能变更的节点 id，供 CLI/serve/浏览器 UI 统一构造 context。
 * 只做字段读取，不猜测不存在实体；未知目标交给 WP13-A unresolved 诊断。
 */
export function collectChangedNodeIdsFromOperations(operations = []) {
  const ids = new Set();
  for (const op of Array.isArray(operations) ? operations : []) {
    const target = op?.target || {};
    for (const key of ['id', 'nodeId', 'targetId', 'cameraId', 'cueId', 'subtitleId']) {
      const value = asString(target[key]);
      if (value) ids.add(value);
    }
    if (Array.isArray(target.ids)) {
      for (const value of idList(target.ids)) ids.add(value);
    }
    if (Array.isArray(target.nodeIds)) {
      for (const value of idList(target.nodeIds)) ids.add(value);
    }
  }
  return [...ids];
}