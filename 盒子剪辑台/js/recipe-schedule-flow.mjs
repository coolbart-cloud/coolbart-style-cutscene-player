/**
 * W8-9a：配方按钮与 W8-6 报告 / W8-7 事务之间的纯编排层。
 *
 * 唯一时间写入顺序（第114轮工单定稿）：
 * 1. blocked / unsupported-shot-count / 未解决依赖 / 移位后冲突：不生成、不平移。
 * 2. need-ripple 且未确认：返回 ripple-confirmation-required，不写状态。
 * 3. 需要走位事务时，在同一个 TimelineTransaction 内先 ripple/walk/migrate，
 *    再用后移后的组窗口调用 applyRecipe 生成镜头副本；新节点进入同一 after 快照，
 *    撤销事务时连同配方副本一起回滚。
 * 4. ready 且无走位计划的静态配方，允许直接生成（delta 必须为 0）；不伪造 walk 事务。
 *
 * 本模块不碰 DOM；cut-player.html 只负责取上下文、确认框、toast 和按钮状态。
 */

import { SCHEDULE_REPORT_SCHEMA } from './convergence-schedule.mjs?v=202612292140';

export const RECIPE_FLOW_SCHEMA = 'voxel.recipe-schedule-flow/v1';

function durationOfWindow(start, end, fallback) {
  const d = Number(end) - Number(start);
  return Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : fallback;
}

const ID_ARRAY_KEYS = new Set(['createdIds', 'ids', 'createdNodeIds', 'cameraIds', 'created', 'createdNodes', 'nodes', 'copies']);

function collectCreatedIds(mutationResult) {
  const ids = [];
  const visit = (value, depth, key = '') => {
    if (value == null || depth > 4) return;
    if (typeof value === 'string') {
      if (key === 'id' || key === 'nodeId' || key === 'cameraId'
        || (ID_ARRAY_KEYS.has(key) && /^(n|cam|new-)/.test(value))) {
        ids.push(value);
      }
      return;
    }
    if (typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1, key);
      return;
    }
    for (const [childKey, child] of Object.entries(value)) {
      visit(child, depth + 1, childKey);
    }
  };
  visit(mutationResult, 0);
  return [...new Set(ids)];
}

/**
 * @param {object} deps
 * @param {object} deps.player CutPlayer（applyScheduleTransaction）
 * @param {object} deps.report W8-6 报告
 * @param {object} deps.recipe 配方定义
 * @param {object} deps.recipeContext applyRecipe 的既有上下文（leadPos/supportPos/sourceNodeId...）
 * @param {Function} deps.applyRecipe 同步配方生成函数
 * @param {boolean} [deps.allowRipple=false] 用户是否已确认 ripple
 * @param {string} [deps.targetCutId]
 * @param {string} [deps.targetKey] 配方步骤级稳定逻辑目标键，优先于易重建的相机副本 id
 */
export function runScheduledRecipeFlow({
  player,
  report,
  recipe,
  recipeContext = {},
  applyRecipe,
  allowRipple = false,
  targetCutId = null,
  targetKey = null,
  targetKeys = null,
  targetCutIds = null,
} = {}) {
  const fail = (code, detail = {}) => ({
    ok: false,
    schema: RECIPE_FLOW_SCHEMA,
    mode: 'rejected',
    code,
    ...detail,
  });

  if (!player || typeof player.applyScheduleTransaction !== 'function') {
    return fail('player-transaction-unavailable');
  }
  if (!report || report.schema !== SCHEDULE_REPORT_SCHEMA) {
    return fail('schedule-report-required');
  }
  if (typeof applyRecipe !== 'function') return fail('recipe-applier-required');
  if (!recipe || !recipe.id) return fail('recipe-required');

  if (report.status === 'blocked') {
    return fail('schedule-blocked', { reportCode: report.code || null });
  }
  if (report.status === 'unsupported-shot-count') {
    return fail('unsupported-shot-count', { reportCode: report.code || null });
  }

  const delta = Number.isFinite(report.ripple?.delta) ? report.ripple.delta : 0;
  const normalizedWalkPlans = Array.isArray(report.walkPlans) && report.walkPlans.length
    ? report.walkPlans
    : [report.walkPlan].filter(Boolean);
  const hasWalkPlan = normalizedWalkPlans.length > 0
    && normalizedWalkPlans.every(plan => plan
      && plan.ok !== false
      && (plan.moverId || report.moverId)
      && Number.isFinite(plan.startTime)
      && Number.isFinite(plan.arrival));
  const hasGroupWindow = report.convergeId
    && Number.isFinite(report.cutTime)
    && Number.isFinite(report.endTime);

  if (report.status === 'need-ripple' && allowRipple !== true) {
    return fail('ripple-confirmation-required', {
      delta,
      cutTime: report.cutTime,
      affected: report.ripple?.closure
        ? {
            actions: report.ripple.closure.nodeIds?.length || 0,
            cameras: report.ripple.closure.cameraCopyIds?.length || 0,
            captions: report.ripple.closure.captionIds?.length || 0,
          }
        : null,
    });
  }

  // 静态/无需走位：不创建 walk，也不允许借“直接生成”绕过非零 ripple。
  if (!hasWalkPlan) {
    if (Math.abs(delta) > 1e-3 || (report.status !== 'ready' && report.status !== 'need-ripple')) {
      return fail('walk-plan-required', { reportStatus: report.status || null, delta });
    }
    const group = {
      ...(recipeContext.group || {}),
      time: Number.isFinite(report.cutTime) ? report.cutTime : recipeContext.group?.time,
      duration: hasGroupWindow
        ? durationOfWindow(report.cutTime, report.endTime, recipeContext.group?.duration)
        : recipeContext.group?.duration,
    };
    const mutation = applyRecipe(recipe, { ...recipeContext, group });
    return {
      ok: true,
      schema: RECIPE_FLOW_SCHEMA,
      mode: 'direct',
      transaction: null,
      mutation,
      createdIds: collectCreatedIds(mutation),
    };
  }

  if (!hasGroupWindow) return fail('group-window-required');

  let mutationResult = null;
  const txResult = player.applyScheduleTransaction(report, {
    allowRipple,
    targetCutId,
    targetKey,
    targetKeys,
    targetCutIds,
    mutate: (window) => {
      const duration = durationOfWindow(window.cutTime, window.endTime, recipeContext.group?.duration);
      const context = {
        ...recipeContext,
        group: {
          ...(recipeContext.group || {}),
          time: window.cutTime,
          duration,
        },
        scheduleWindow: {
          cutTime: window.cutTime,
          endTime: window.endTime,
          delta: window.delta,
          walkNodeId: window.walkNodeId,
          walkNodeIds: window.walkNodeIds || (window.walkNodeId ? [window.walkNodeId] : []),
          walks: window.walks || [],
          targetCutId: window.targetCutId,
          targetKey: window.targetKey || targetKey,
        },
      };
      mutationResult = applyRecipe(recipe, context);
      return {
        recipeId: recipe.id,
        groupTime: window.cutTime,
        groupDuration: duration,
        createdIds: collectCreatedIds(mutationResult),
      };
    },
  });

  if (!txResult || txResult.ok !== true) {
    return {
      ok: false,
      schema: RECIPE_FLOW_SCHEMA,
      mode: 'transaction',
      code: txResult?.code || 'transaction-failed',
      transaction: txResult || null,
      mutation: null,
    };
  }

  return {
    ok: true,
    schema: RECIPE_FLOW_SCHEMA,
    mode: 'transaction',
    transaction: txResult,
    mutation: mutationResult,
    createdIds: txResult.mutationResult?.createdIds || collectCreatedIds(mutationResult),
  };
}

export default runScheduledRecipeFlow;
