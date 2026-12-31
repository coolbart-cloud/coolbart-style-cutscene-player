/**
 * W8-9a1：真实配方大按钮到 W8 调度事务的页面编排控制器。
 *
 * 本模块不碰 DOM、不直接创建相机节点；相机参数和 createCopy 仍由 cut-player.html
 * 既有配方生成闭包完成。这里只决定走哪条已实现路径，并把 ripple 确认、直接生成、
 * 组合事务和旧模式边界显式化，避免 HTML 内联分支再次静默双写。
 *
 * sequence 多时间窗由 HTML 序列分支展开为 mutation 步骤并提交批次事务；
 * 未声明单 mover 强制策略的双侧 OTS 仍保留 legacy 路由与显式边界提示。
 */

import { runScheduledRecipeFlow } from './recipe-schedule-flow.mjs?v=202612292140';

export const RECIPE_BUTTON_CONTROLLER_SCHEMA = 'voxel.w8-recipe-button-controller/v1';

/**
 * @param {object} input
 * @param {object} input.recipe 配方 DTO/运行时配方。
 * @param {boolean} input.wantsTightOts 是否含 OTS_CLOSE 等需要走位裁决的镜头。
 * @param {boolean} [input.singleMoverSupported] 当前配方/宿主是否限定单 mover。
 * @param {boolean} [input.batchMoverSupported] 当前请求是否已具备同窗口多 mover 事务计划。
 * @param {object} [input.classification] buildPageScheduleRequest().classification。
 */
export function resolveRecipeButtonRoute(input = {}) {
  const {
    recipe = null,
    wantsTightOts = false,
    singleMoverSupported = false,
    batchMoverSupported = false,
    classification = null,
  } = input;

  if (recipe?.kind === 'sequence') {
    // 实际编排位于 cut-player.html 的 sequence 专用分支：子配方预加载后，
    // 每个时间窗作为 mutation 步骤进入 applyScheduleBatchTransaction。
    return {
      route: 'html-sequence-batch',
      w8Transactional: true,
      reason: 'sequence-mutation-batch',
      notice: null,
    };
  }

  if (!wantsTightOts) {
    return {
      route: 'legacy-standard',
      w8Transactional: false,
      reason: 'recipe-does-not-request-ots-walk',
      notice: null,
    };
  }

  const code = classification?.primaryCode || null;
  const directWithoutWalk = code === 'direct-ready';

  if (!singleMoverSupported && !batchMoverSupported && !directWithoutWalk) {
    return {
      route: 'legacy-composite',
      w8Transactional: false,
      reason: classification?.primaryCode === 'unsupported-multi-mover'
        ? 'multi-mover-transaction-unsupported'
        : 'composite-transaction-unsupported',
      notice: '该近景配方可能产生双侧走位；当前缺少可验证的批量 walkPlans，保留旧直接生成，不宣称 W8 整组撤销。',
    };
  }

  if (code === 'blocked') {
    return {
      route: 'blocked',
      w8Transactional: false,
      reason: classification.reportCode || classification.reasons?.[0] || 'schedule-blocked',
      notice: '调度报告为 blocked：本次不生成相机副本。',
    };
  }

  if (code === 'unsupported-sequence' || code === 'unsupported-multi-mover') {
    return {
      route: 'legacy-composite',
      w8Transactional: false,
      reason: code,
      notice: '当前配方需要 W8-7b 组合调度事务；暂走旧直接生成模式，不提供 W8 整组撤销保证。',
    };
  }

  if (code === 'need-ripple') {
    return {
      route: 'w8-ripple-confirmation',
      w8Transactional: true,
      reason: 'need-ripple',
      notice: null,
      rippleDelta: classification.rippleDelta ?? null,
    };
  }

  if (code === 'direct-ready') {
    return {
      route: 'w8-direct',
      w8Transactional: false,
      reason: 'already-close',
      notice: null,
    };
  }

  if (code === 'walk-transaction-ready' || code === 'ready') {
    return {
      route: 'w8-transaction',
      w8Transactional: true,
      reason: code,
      notice: null,
    };
  }

  return {
    route: 'legacy-composite',
    w8Transactional: false,
    reason: code || 'schedule-classification-unavailable',
    notice: 'W8 调度分类不可用；为避免卡住现有配方流程，保留旧直接生成模式。',
  };
}

function collectMutationIds(result) {
  if (!result) return [];
  if (Array.isArray(result.createdIds)) return result.createdIds;
  if (Array.isArray(result.created)) return result.created.map(item => (typeof item === 'string' ? item : item?.id)).filter(Boolean);
  if (Array.isArray(result.plan)) return result.plan.map(item => item?.id || item?.copyOf).filter(Boolean);
  return [];
}

/**
 * 执行 W8 单 mover 路由。legacy 路由不在此执行，由 HTML 保留原链路。
 *
 * @param {object} deps
 * @param {object} deps.request buildPageScheduleRequest 返回值。
 * @param {object} deps.recipe 运行时配方。
 * @param {Function} deps.generateCopies (cutTime,duration,scheduleWindow) => 生成结果
 * @param {Function} [deps.confirmRipple] async ({delta,report}) => boolean
 * @param {boolean} [deps.allowRipple] 已由外部确认时可直接传 true。
 * @param {string} [deps.targetKey]
 * @param {object} [deps.recipeContext]
 */
export async function executeW8RecipeRoute(deps = {}) {
  const {
    request,
    recipe,
    generateCopies,
    confirmRipple = null,
    allowRipple = false,
    targetKey = null,
    recipeContext = {},
  } = deps;

  if (!request?.report) {
    return { ok: false, route: 'invalid-request', code: 'schedule-report-required' };
  }
  if (typeof generateCopies !== 'function') {
    return { ok: false, route: 'invalid-host', code: 'recipe-copy-generator-required' };
  }

  const batchMoverSupported = deps.batchMoverSupported
    ?? (Array.isArray(request.walkPlans) && request.walkPlans.length > 1);
  const route = resolveRecipeButtonRoute({
    recipe,
    wantsTightOts: true,
    singleMoverSupported: !batchMoverSupported,
    batchMoverSupported,
    classification: request.classification,
  });

  if (route.route === 'blocked') {
    return { ok: false, route: route.route, code: route.reason, report: request.report };
  }

  let confirmedRipple = allowRipple === true;
  if (route.route === 'w8-ripple-confirmation' && !confirmedRipple) {
    if (typeof confirmRipple !== 'function') {
      return { ok: false, route: route.route, code: 'ripple-confirmation-handler-missing' };
    }
    confirmedRipple = await confirmRipple({
      delta: route.rippleDelta,
      report: request.report,
      classification: request.classification,
    });
    if (!confirmedRipple) {
      return { ok: false, route: 'cancelled', code: 'ripple-confirmation-cancelled' };
    }
  }

  const duration = request.report.endTime - request.report.cutTime;

  if (route.route === 'w8-direct') {
    const mutation = generateCopies(request.report.cutTime, duration, {
      cutTime: request.report.cutTime,
      endTime: request.report.endTime,
      delta: 0,
      walkNodeId: null,
      targetKey,
    });
    return {
      ok: true,
      route: route.route,
      mode: 'direct',
      transaction: null,
      mutation,
      createdIds: collectMutationIds(mutation),
    };
  }

  const flowResult = runScheduledRecipeFlow({
    player: deps.player,
    report: request.report,
    recipe,
    recipeContext,
    allowRipple: confirmedRipple,
    targetCutId: request.targetCutId,
    targetKey: targetKey || request.targetKey,
    targetKeys: deps.targetKeys || request.targetKeys || null,
    targetCutIds: deps.targetCutIds || request.targetCutIds || null,
    applyRecipe: (_recipe, context) => {
      const group = context.group || {};
      return generateCopies(group.time, group.duration, context.scheduleWindow || null);
    },
  });

  return {
    ...flowResult,
    route: route.route,
    createdIds: flowResult.createdIds || collectMutationIds(flowResult.mutation),
  };
}

export default {
  RECIPE_BUTTON_CONTROLLER_SCHEMA,
  resolveRecipeButtonRoute,
  executeW8RecipeRoute,
};
