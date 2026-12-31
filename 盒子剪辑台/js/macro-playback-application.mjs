/**
 * macro-playback-application.mjs — WP11-A：宏进入播放态后的自动时长应用编排（第一版）。
 *
 * 定位：不是新优化器，也不复制 W8/W9/W11 算法。它只把既有底座按固定顺序串起来：
 *   timeline-projection（W11 编译窗口）
 *     → dialogue-shot-plan（对白镜头窗口）
 *     → dialogue-timing-plan（W9 时长缺口 + W11 策略 op）
 *     → timing-batch-transaction（统一事务/回执/撤销/幂等）
 *
 * 边界：
 *   - 只处理“对白时长驱动动作窗口”的第一段自动链路；coverage/schedule/W10 接触派生
 *     不在 v1 内自动写，避免越权生成镜头或移动走位。
 *   - 默认按整条对白时间线规划；显式 convergeId 时保留单组作用域。跨组顺序 ripple
 *     由 W9 规划器闭包与 timing 批次事务执行，不再按“汇流组数量”一刀切拒绝。
 *   - requiresConfirmation / ripple 仍按显式授权执行，不偷偷越过确认。
 */

import { projectTimeline, resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import { buildDialogueShotPlan } from './dialogue-shot-plan.mjs?v=202612292140';
import { buildDialogueTimingPlan } from './dialogue-timing-plan.mjs?v=202612292140';
import { applyTimingBatch } from './timing-batch-transaction.mjs?v=202612292140';
import { withW9DerivedImpact } from './w9-derived-impact.mjs?v=202612292140';
import { extractDurationLedger } from './duration-ledger.mjs?v=202612292140';

export const MACRO_PLAYBACK_APPLICATION_SCHEMA = 'voxel.macro-playback-application/v1';
export const MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA = 'voxel.macro-playback-application-plan/v1';

const EPS = 1e-6;

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableValue(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
}

function fingerprint(value) {
  const text = stableValue(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `wp11_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function collectHostNodes(host) {
  const nodes = [];
  // WP19-6：规划器用 __collection 区分动作轨/相机/字幕；扁平收集时必须保留来源，
  // 否则 rawNode 全被标成 unknown，账本拿不到 durationRole/自动承载合同。
  for (const track of host?.tracks || []) {
    for (const node of track.nodes || []) {
      if (node && typeof node === 'object') nodes.push({ ...node, __collection: 'track' });
    }
  }
  for (const node of host?.cameraTrack?.nodes || host?.cameraNodes || []) {
    if (node && typeof node === 'object') nodes.push({ ...node, __collection: 'cameraNode' });
  }
  for (const node of host?.subtitles || []) {
    if (node && typeof node === 'object') nodes.push({ ...node, __collection: 'subtitle' });
  }
  return nodes;
}

function cuesFromProjection(projection) {
  const captions = projection?.effective?.captions || projection?.authoring?.captions || [];
  return captions.map((caption) => {
    const id = String(caption.sourceNodeId || caption.id || '');
    return {
      cueId: id,
      captionId: id,
      start: finiteNumber(caption.start),
      end: finiteNumber(caption.end),
      speaker: caption.metadata?.speaker ?? '',
      // WP39-A2：角色身份（角色轨 ID）透传给 timing 绑定；显示名仍留在 speaker。
      speakerId: caption.metadata?.speakerId ?? '',
      text: caption.metadata?.text ?? '',
      manualLock: caption.metadata?.manualLock === true,
      durationSource: caption.durationSource || null,
    };
  }).filter((cue) => cue.cueId && cue.start !== null && cue.end !== null && cue.end > cue.start + EPS);
}

function resolveGroupList(projection, options) {
  const selected = options.convergeId || options.converge || null;
  if (selected) {
    const group = resolveGroupWindow(String(selected), projection);
    if (group && finiteNumber(group.start) !== null && finiteNumber(group.end) !== null) {
      return [{ ...group, id: group.sourceNodeId || group.id || String(selected), convergeId: String(selected) }];
    }
    return [];
  }
  const groups = projection?.effective?.groups || [];
  return groups.map((group) => ({
    ...group,
    id: group.sourceNodeId || group.id,
    convergeId: group.convergeId || group.sourceNodeId || group.id,
  })).filter((group) => finiteNumber(group.start) !== null && finiteNumber(group.end) !== null);
}

function summarizeGroup(group, shotPlan, timingPlan) {
  return {
    convergeId: group.convergeId || group.id || null,
    groupId: group.sourceNodeId || group.id || null,
    window: {
      start: finiteNumber(group.start),
      end: finiteNumber(group.end),
      durationSource: group.durationSource || null,
    },
    shotPlan: shotPlan ? {
      ok: shotPlan.ok === true,
      code: shotPlan.code || null,
      schema: shotPlan.schema || null,
      shotCount: Array.isArray(shotPlan.shots) ? shotPlan.shots.length : 0,
      warnings: Array.isArray(shotPlan.warnings) ? shotPlan.warnings : [],
    } : null,
    timingPlan: timingPlan || null,
    status: timingPlan?.status || 'blocked',
    operationKeys: Array.isArray(timingPlan?.operations)
      ? timingPlan.operations.map((op) => op.idempotencyKey).filter(Boolean)
      : [],
  };
}

function summarizeGlobalScope(range, shotPlan, timingPlan) {
  return {
    scope: 'timeline-global',
    convergeId: null,
    groupId: null,
    window: range,
    shotPlan: shotPlan ? {
      ok: shotPlan.ok === true,
      code: shotPlan.code || null,
      schema: shotPlan.schema || null,
      shotCount: Array.isArray(shotPlan.shots) ? shotPlan.shots.length : 0,
      warnings: Array.isArray(shotPlan.warnings) ? shotPlan.warnings : [],
    } : null,
    timingPlan: timingPlan || null,
    status: timingPlan?.status || 'blocked',
    operationKeys: Array.isArray(timingPlan?.operations)
      ? timingPlan.operations.map((op) => op.idempotencyKey).filter(Boolean)
      : [],
  };
}

/**
 * 整条时间线作用域：对白属于台词时间/镜头/说话动作，不属于某个双人汇流窗口。
 * 不显式指定 convergeId 时，播放自动应用与 W9 面板一样只调用一次 W9 规划器，
 * 避免按汇流组裁剪跨组台词，也避免“组数 >1 就整段不自动应用”的旧门禁。
 */
function buildGlobalTimelinePlan(host, projection, cues, nodes, options) {
  const warnings = [];
  const conflicts = [];
  const range = cues.length
    ? {
      start: Math.min(...cues.map((cue) => cue.start)),
      end: Math.max(...cues.map((cue) => cue.end)),
      source: 'dialogue-cue-range',
    }
    : { start: null, end: null, source: 'no-cues' };

  let shotPlan = null;
  if (cues.length) {
    try {
      const shotInput = Array.isArray(options.cues) ? { ...projection, cues } : projection;
      const candidate = buildDialogueShotPlan(shotInput, {
        start: range.start,
        end: range.end,
        speakerMap: options.speakerMap,
        minimumShotDuration: options.minimumShotDuration,
        mergeGap: options.mergeGap,
      });
      if (candidate?.ok) shotPlan = candidate;
      else warnings.push({ code: candidate?.code || 'global-shot-plan-unavailable', detail: candidate?.warnings || [] });
    } catch (error) {
      warnings.push({ code: 'global-shot-plan-threw', message: error?.message || String(error) });
    }
  }

  const timingPlan = cues.length
    ? buildDialogueTimingPlan({
      projection,
      ...(shotPlan ? { shotPlan } : {}),
      cues,
      nodes,
      bindings: options.bindings,
      binding: options.binding,
      overrides: options.overrides,
    }, {
      start: range.start,
      end: range.end,
      ripple: options.ripple || 'ask',
      extendAction: options.extendAction || 'ask',
      tailPadding: options.tailPadding,
      headPadding: options.headPadding,
      mergeGap: options.mergeGap,
      lockedNodeIds: options.lockedNodeIds,
      allowOverwriteManual: options.allowOverwriteManual === true,
      usePlaybackPolicies: options.usePlaybackPolicies !== false,
      ...(options.rippleShift ? { rippleShift: options.rippleShift } : {}),
      ...(options.performanceWindowCarrier ? { performanceWindowCarrier: options.performanceWindowCarrier } : {}),
    })
    : { status: 'no-change', operations: [], conflicts: [], warnings: [], durationLedger: null };

  if (Array.isArray(timingPlan.warnings)) {
    for (const warning of timingPlan.warnings) {
      warnings.push({ code: 'timing-plan-warning', detail: warning });
    }
  }
  if (Array.isArray(timingPlan.conflicts)) conflicts.push(...timingPlan.conflicts);

  const operations = Array.isArray(timingPlan.operations) ? timingPlan.operations : [];
  const seenKeys = new Set();
  const duplicateKeys = [];
  for (const op of operations) {
    const key = String(op.idempotencyKey || '');
    if (!key) continue;
    if (seenKeys.has(key)) duplicateKeys.push(key);
    seenKeys.add(key);
  }
  if (duplicateKeys.length) {
    conflicts.push({
      code: 'duplicate-operation-key',
      keys: [...new Set(duplicateKeys)],
      message: '全局时序规划生成了重复幂等键；不自动应用。',
    });
  }

  const blocked = timingPlan.blocked === true
    || timingPlan.status === 'blocked'
    || duplicateKeys.length > 0;
  const needsConfirmation = timingPlan.status === 'needs-confirmation'
    || operations.some((op) => op.requiresConfirmation === true);
  const status = blocked
    ? 'blocked'
    : (needsConfirmation ? 'needs-confirmation' : (operations.length ? 'ready' : 'no-change'));
  const scopeResult = summarizeGlobalScope(range, shotPlan, timingPlan);

  return {
    schema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
    planId: fingerprint({
      host: hostFingerprint(host),
      scope: 'timeline-global',
      range,
      operations: operations.map((op) => [op.op, op.idempotencyKey, op.target?.id || null]),
    }),
    scope: 'timeline-global',
    status,
    readOnly: true,
    applyBlockedReason: blocked ? (conflicts[0]?.code || timingPlan.status || 'plan-blocked') : null,
    convergeId: null,
    cueCount: cues.length,
    groups: [scopeResult],
    groupResults: [scopeResult],
    operations,
    operationCount: operations.length,
    durationLedger: timingPlan.durationLedger || null,
    conflicts,
    warnings,
    policy: {
      usePlaybackPolicies: options.usePlaybackPolicies !== false,
      ripple: options.ripple || 'ask',
      extendAction: options.extendAction || 'ask',
    },
  };
}

/**
 * 只读组合计划：默认按整条时间线生成对白时长计划；显式 convergeId 时保留单组作用域。
 * 不修改 host；自动应用仍由 apply 阶段校验 ripple/确认授权与事务配对。
 */
export function buildMacroPlaybackAutoPlan(host, options = {}) {
  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);
  const cues = Array.isArray(options.cues) ? options.cues : cuesFromProjection(projection);
  const selectedConvergeId = options.convergeId || options.converge || null;
  const nodes = collectHostNodes(host);
  const warnings = [];
  const conflicts = [];

  if (!selectedConvergeId && options.scope !== 'group') {
    if (!cues.length) {
      warnings.push({ code: 'no-dialogue-cues', message: '工程没有可用的对白/字幕 cue；自动时长应用不产生操作。' });
    }
    return buildGlobalTimelinePlan(host, projection, cues, nodes, options);
  }

  const groups = resolveGroupList(projection, options);
  const groupResults = [];
  const operations = [];

  if (!groups.length) {
    conflicts.push({
      code: 'group-window-unresolved',
      message: '自动时长应用需要可解析的 group 窗口；请提供 convergeId 或先建立 group。',
    });
    return {
      schema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
      planId: fingerprint({ host: hostFingerprint(host), groups: [], options: options.convergeId || null }),
      status: 'blocked',
      readOnly: true,
      applyBlockedReason: 'group-window-unresolved',
      convergeId: options.convergeId || options.converge || null,
      cueCount: cues.length,
      groups: [],
      operations: [],
      operationCount: 0,
      durationLedger: null,
      conflicts,
      warnings,
    };
  }

  if (!cues.length) {
    warnings.push({ code: 'no-dialogue-cues', message: '工程没有可用的对白/字幕 cue；自动时长应用不产生操作。' });
  }

  for (const group of groups) {
    const groupId = String(group.convergeId || group.id);
    const shotInput = Array.isArray(options.cues) ? { ...projection, cues } : projection;
    const shotPlan = buildDialogueShotPlan(shotInput, {
      convergeId: groupId,
      speakerMap: options.speakerMap,
      minimumShotDuration: options.minimumShotDuration,
      mergeGap: options.mergeGap,
    });

    if (!shotPlan.ok) {
      const skipped = shotPlan.code === 'no-dialogue-cues';
      const groupResult = summarizeGroup(group, shotPlan, null);
      groupResult.status = skipped ? 'skipped' : 'blocked';
      groupResult.code = shotPlan.code || null;
      groupResult.reasons = [shotPlan.code || 'shot-plan-failed'];
      groupResults.push(groupResult);
      if (!skipped) {
        conflicts.push({
          code: shotPlan.code || 'shot-plan-failed',
          convergeId: groupId,
          message: '对白镜头窗口无法生成；不生成自动时长操作。',
        });
      }
      continue;
    }

    const timingPlan = buildDialogueTimingPlan({
      projection,
      shotPlan,
      cues,
      nodes,
      bindings: options.bindings,
      binding: options.binding,
      overrides: options.overrides,
    }, {
      convergeId: groupId,
      start: options.start,
      end: options.end,
      ripple: options.ripple || 'ask',
      extendAction: options.extendAction || 'ask',
      tailPadding: options.tailPadding,
      headPadding: options.headPadding,
      mergeGap: options.mergeGap,
      lockedNodeIds: options.lockedNodeIds,
      allowOverwriteManual: options.allowOverwriteManual === true,
      // 自动应用层默认让规划器输出 W11 策略 op；仍由 apply 阶段显式授权确认/ripple。
      usePlaybackPolicies: options.usePlaybackPolicies !== false,
      // WP14-M3：默认最小碰撞后移；显式 rippleShift:'rigid' 才整段右移。
      ...(options.rippleShift ? { rippleShift: options.rippleShift } : {}),
      ...(options.performanceWindowCarrier ? { performanceWindowCarrier: options.performanceWindowCarrier } : {}),
    });

    const groupResult = summarizeGroup(group, shotPlan, timingPlan);
    groupResults.push(groupResult);

    if (Array.isArray(timingPlan.warnings)) {
      for (const warning of timingPlan.warnings) {
        warnings.push({ code: 'timing-plan-warning', convergeId: groupId, detail: warning });
      }
    }
    if (Array.isArray(timingPlan.conflicts)) {
      for (const conflict of timingPlan.conflicts) {
        conflicts.push({ ...conflict, convergeId: groupId });
      }
    }
    if (Array.isArray(timingPlan.operations)) {
      for (const op of timingPlan.operations) operations.push(op);
    }
  }

  // 防重复：同一幂等键只允许出现一次，避免多组/多绑定把同一动作写两次。
  const seenKeys = new Set();
  const duplicateKeys = [];
  for (const op of operations) {
    const key = String(op.idempotencyKey || '');
    if (!key) continue;
    if (seenKeys.has(key)) duplicateKeys.push(key);
    seenKeys.add(key);
  }
  if (duplicateKeys.length) {
    conflicts.push({
      code: 'duplicate-operation-key',
      keys: [...new Set(duplicateKeys)],
      message: '多个 group/对白段生成了相同幂等键的操作；不自动应用。',
    });
  }

  const blocked = groupResults.some((group) => group.status === 'blocked')
    || conflicts.some((conflict) => conflict.code === 'duplicate-operation-key');
  const needsConfirmation = groupResults.some((group) => group.status === 'needs-confirmation')
    || operations.some((op) => op.requiresConfirmation === true);
  const status = blocked
    ? 'blocked'
    : (needsConfirmation ? 'needs-confirmation' : (operations.length ? 'ready' : 'no-change'));

  const applyBlockedReason = blocked
    ? (conflicts[0]?.code || 'plan-blocked')
    : null;

  return {
    schema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
    planId: fingerprint({
      host: hostFingerprint(host),
      convergeId: options.convergeId || options.converge || null,
      groups: groupResults.map((group) => ({
        id: group.convergeId,
        status: group.status,
        keys: group.operationKeys,
      })),
      operations: operations.map((op) => [op.op, op.idempotencyKey, op.target?.id || null]),
    }),
    status,
    readOnly: true,
    applyBlockedReason,
    convergeId: options.convergeId || options.converge || null,
    cueCount: cues.length,
    groups: groupResults,
    operations,
    operationCount: operations.length,
    durationLedger: extractDurationLedger({ groupResults }),
    conflicts,
    warnings,
    policy: {
      usePlaybackPolicies: options.usePlaybackPolicies !== false,
      ripple: options.ripple || 'ask',
      extendAction: options.extendAction || 'ask',
    },
  };
}

function hostFingerprint(host) {
  const tracks = (host?.tracks || []).map((track) => ({
    id: track.id ?? track.characterId ?? null,
    nodes: (track.nodes || []).map((node) => ({
      id: node.id ?? null,
      time: finiteNumber(node.time),
      duration: finiteNumber(node.duration),
      playback: node.playback || null,
    })),
  }));
  const cameras = (host?.cameraTrack?.nodes || []).map((node) => ({
    id: node.id ?? null,
    type: node.type || null,
    time: finiteNumber(node.time),
    duration: finiteNumber(node.duration),
    convergeId: node.convergeId || null,
  }));
  const subtitles = (host?.subtitles || []).map((node) => ({
    id: node.id ?? null,
    time: finiteNumber(node.time),
    duration: finiteNumber(node.duration),
  }));
  return { tracks, cameras, subtitles };
}

function failed(code, message, detail = {}) {
  return {
    ok: false,
    applied: false,
    schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
    code,
    message,
    ...detail,
  };
}

/**
 * 把只读组合计划落到同一 host 的 W9 批次事务。
 * 只允许单 group；多 group 返回 apply-unsupported，不在这里做未经证明的顺序重投影。
 */
export function applyMacroPlaybackAutoPlan(host, plan, options = {}) {
  if (!plan || plan.schema !== MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA) {
    return failed('INVALID_PLAN', '需要 buildMacroPlaybackAutoPlan 生成的计划');
  }
  if (plan.status === 'blocked' || plan.applyBlockedReason) {
    return failed(
      plan.applyBlockedReason || 'plan-blocked',
      '计划被阻塞或不支持自动应用；未写入 host。',
      { conflicts: plan.conflicts || [], status: plan.status },
    );
  }

  const operations = Array.isArray(plan.operations) ? plan.operations : [];
  const selected = Array.isArray(options.selectedKeys) && options.selectedKeys.length
    ? new Set(options.selectedKeys.map(String))
    : null;
  const chosen = selected ? operations.filter((op) => selected.has(String(op.idempotencyKey))) : operations;

  if (!chosen.length) {
    return failed('no-operations', '计划没有可应用的时长操作。', { planId: plan.planId || null });
  }

  // WP14-M1：半选时长 op 却漏掉伴随的联动后移 op → 明确拒绝，不写 host。
  {
    const chosenKeys = new Set(chosen.map((op) => String(op.idempotencyKey)));
    const incomplete = chosen.find((op) => Array.isArray(op.companionKeys)
      && op.companionKeys.some((key) => !chosenKeys.has(String(key))));
    if (incomplete) {
      return failed('ripple-companion-required', '所选时长操作必须与其联动后移操作同批提交；未写入 host。', {
        keys: incomplete.companionKeys.map(String),
        idempotencyKey: incomplete.idempotencyKey || null,
        planId: plan.planId || null,
      });
    }
  }

  const rippleOps = chosen.filter((op) => op.op === 'timing.shiftTimelineRange' || op.risk === 'ripple');
  if (rippleOps.length && options.allowRipple !== true) {
    return failed('ripple-confirmation-required', '计划包含 ripple 操作；需要显式 allowRipple。', {
      keys: rippleOps.map((op) => op.idempotencyKey).filter(Boolean),
      planId: plan.planId || null,
    });
  }

  const confirmOps = chosen.filter((op) => op.requiresConfirmation === true);
  if (confirmOps.length && options.allowConfirmation !== true) {
    return failed('confirmation-required', '计划操作仍要求确认（关键表演/策略变更）；需要显式 allowConfirmation。', {
      keys: confirmOps.map((op) => op.idempotencyKey).filter(Boolean),
      planId: plan.planId || null,
    });
  }

  const committedBatch = applyTimingBatch(host, chosen, {
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    batchIdempotencyKey: options.batchIdempotencyKey || `macro-auto:${plan.planId || 'plan'}`,
  });
  if (!committedBatch.ok) {
    return failed(committedBatch.code || 'TIMING_APPLY_FAILED', committedBatch.message || 'W9 批次执行失败', {
      batch: committedBatch,
      planId: plan.planId || null,
    });
  }

  // 与 timing.apply / coverage.apply 共用提交后只读派生影响面。
  // 这里只报告 W10 bake 等派生域失配与显式修复建议，不在自动时长编排里隐式 rebake。
  const batch = withW9DerivedImpact(host, committedBatch, {
    operations: chosen,
    ...(options.registry ? { registry: options.registry } : {}),
    ...(options.providers ? { providers: options.providers } : {}),
  });

  const afterProjection = projectTimeline(host);
  return {
    ok: true,
    applied: batch.alreadyApplied !== true,
    alreadyApplied: batch.alreadyApplied === true,
    schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
    planId: plan.planId || null,
    batchKey: batch.batchKey,
    operationCount: chosen.length,
    // WP19-6：账本对账需要本次实际提交的幂等键；不能拿“计划里全部操作”冒充已提交。
    operationKeys: chosen.map((op) => op.idempotencyKey).filter(Boolean),
    receipt: batch.receipt,
    derivedImpact: batch.derivedImpact || null,
    after: {
      groupCount: (afterProjection.effective?.groups || []).length,
      captionCount: (afterProjection.effective?.captions || []).length,
      trackCount: (afterProjection.effective?.tracks || []).length,
    },
  };
}

/**
 * 组合入口：默认只读；options.apply === true 时才尝试写入。
 * 便于播放态宿主/CLI/serve 用同一套函数：先看计划，再按确认与 ripple 授权应用。
 */
export function runMacroPlaybackAutoApplication(host, options = {}) {
  const plan = buildMacroPlaybackAutoPlan(host, options);
  if (options.apply !== true) {
    return {
      ok: plan.status !== 'blocked',
      applied: false,
      schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
      plan,
    };
  }
  const application = applyMacroPlaybackAutoPlan(host, plan, options);
  return {
    ok: application.ok === true,
    applied: application.ok === true && application.alreadyApplied !== true,
    schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
    plan,
    application,
  };
}