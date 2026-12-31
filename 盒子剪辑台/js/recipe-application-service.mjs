/**
 * recipe-application-service.mjs — W8CLI-05 配方机位放置的无 DOM 幂等服务。
 *
 * 只负责：
 *   1. 稳定 placement key（必须使用 ripple 前原始窗口起点）；
 *   2. 新节点 / 旧 copyOf+lane 节点匹配；
 *   3. 配方派生字段更新、手动修改保护；
 *   4. 把计划落到 CutPlayer cameraTrack。
 *
 * 配方数学仍在 combo-presets.applyRecipe；本模块不重新发明镜头构图。
 */

export const RECIPE_PLACEMENT_KEY_SCHEMA = 'voxel.recipe-camera-placement/v1';

const DEFAULT_LEGACY_TIME_TOLERANCE = 0.4;

function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

function slugPart(value) {
  return String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_\-.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80) || 'none';
}

function stableValue(value) {
  if (value == null) return null;
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === 'object') {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = stableValue(value[key]);
      return out;
    }, {});
  }
  if (typeof value === 'number') return round3(value);
  return String(value);
}

function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}

/** 非加密 FNV-1a；只用于判断同一配方派生值是否被手改，不承担身份安全。 */
export function hashRecipeSpec(value) {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildCameraPlacementKey(input = {}) {
  const rootConvergeId = input.rootConvergeId || input.convergeId;
  const recipeId = input.recipeId;
  const sourceActionId = input.sourceActionId || input.copyOf;
  const windowStartOriginal = input.windowStartOriginal ?? input.originalWindowStart;
  const lane = Number.isInteger(input.lane) ? input.lane : Number(input.lane);

  if (!rootConvergeId || !recipeId || !sourceActionId
    || !Number.isFinite(windowStartOriginal) || !Number.isInteger(lane)) {
    return null;
  }

  const stepIndex = Number.isInteger(input.recipeStepIndex) ? input.recipeStepIndex : 0;
  const shotIntent = input.shotIntent || input.shotType || 'shot';

  return [
    'recipe-place',
    slugPart(rootConvergeId),
    slugPart(recipeId),
    `step-${stepIndex}`,
    `w-${round3(windowStartOriginal)}`,
    slugPart(sourceActionId),
    `lane-${lane}`,
    slugPart(shotIntent),
  ].join(':');
}

function nodeMatchesLegacy(node, desired, context) {
  if (!node || node.type === 'group') return false;
  if (node.copyOf !== desired.sourceActionId) return false;
  if (Number(node.lane ?? 0) !== Number(desired.lane)) return false;
  if (context.rootConvergeId && node.convergeId && node.convergeId !== context.rootConvergeId) return false;
  if (context.recipeId && node.recipe && node.recipe !== context.recipeId) return false;

  const tolerance = Number.isFinite(context.legacyTimeTolerance)
    ? context.legacyTimeTolerance
    : DEFAULT_LEGACY_TIME_TOLERANCE;
  if (Number.isFinite(desired.time) && Number.isFinite(Number(node.time))) {
    return Math.abs(Number(node.time) - desired.time) <= tolerance;
  }
  return true;
}

function managedSnapshot(node, keys) {
  const out = {};
  for (const key of keys || []) {
    if (node?.[key] !== undefined) out[key] = node[key];
  }
  return stableValue(out);
}

function desiredManagedValues(desired) {
  return stableValue(desired.fields || {});
}

function sameManagedValues(node, desired, keys) {
  return stableStringify(managedSnapshot(node, keys)) === stableStringify(desiredManagedValues(desired));
}

/**
 * 纯规划：不修改 cameraNodes。
 *
 * @param {object} input
 * @param {Array} input.cameraNodes
 * @param {Array} input.placements 配方 spec + 原始窗口身份
 * @param {string} input.rootConvergeId
 * @param {string} input.recipeId
 * @param {number} [input.recipeStepIndex]
 * @param {number} input.windowStartOriginal ripple 前窗口起点
 * @param {string[]} [input.managedFields] 参与手动修改检测的字段
 */
export function planRecipePlacements(input = {}) {
  const cameraNodes = Array.isArray(input.cameraNodes) ? input.cameraNodes : [];
  const placements = Array.isArray(input.placements) ? input.placements : [];
  const managedFields = input.managedFields || [];
  const context = {
    rootConvergeId: input.rootConvergeId || null,
    recipeId: input.recipeId || null,
    legacyTimeTolerance: input.legacyTimeTolerance,
  };

  const actions = [];
  const warnings = [];

  placements.forEach((rawPlacement, index) => {
    const placement = {
      recipeStepIndex: input.recipeStepIndex ?? 0,
      windowStartOriginal: input.windowStartOriginal,
      shotIntent: rawPlacement.shotIntent || rawPlacement.shotType || null,
      ...rawPlacement,
    };
    const runtimeSourceId = placement.sourceActionId || placement.copyOf;
    const sourceKey = placement.sourceKey || runtimeSourceId;
    const desired = {
      ...placement,
      sourceActionId: runtimeSourceId,
      sourceKey,
      fields: placement.fields || {},
    };

    if (!runtimeSourceId || placement.sourceMissing === true) {
      actions.push({
        op: 'skip',
        reason: 'source-missing',
        index,
        lane: placement.lane ?? null,
        shotId: placement.shotId || null,
      });
      warnings.push({ code: 'source-missing', index, lane: placement.lane ?? null });
      return;
    }

    const key = placement.recipePlacementKey || buildCameraPlacementKey({
      rootConvergeId: context.rootConvergeId,
      recipeId: context.recipeId,
      recipeStepIndex: placement.recipeStepIndex,
      windowStartOriginal: placement.windowStartOriginal,
      sourceActionId: sourceKey,
      lane: placement.lane,
      shotIntent: placement.shotIntent,
    });

    if (!key) {
      actions.push({
        op: 'conflict',
        reason: 'placement-key-unresolved',
        index,
        sourceKey,
        lane: placement.lane ?? null,
      });
      return;
    }

    const exact = cameraNodes.filter((node) => node.recipePlacementKey === key);
    if (exact.length > 1) {
      actions.push({ op: 'conflict', reason: 'duplicate-placement-key', key, nodeIds: exact.map((n) => n.id) });
      return;
    }

    if (exact.length === 1) {
      const node = exact[0];
      if (node.manualOverride === true) {
        actions.push({ op: 'skip', reason: 'manual-override', key, nodeId: node.id });
        warnings.push({ code: 'manual-override', key, nodeId: node.id });
        return;
      }

      const currentFingerprint = hashRecipeSpec(managedSnapshot(node, managedFields));
      const desiredFingerprint = hashRecipeSpec(desiredManagedValues(desired));
      const manuallyChanged = node.recipeSpecFingerprint
        && currentFingerprint !== node.recipeSpecFingerprint
        && currentFingerprint !== desiredFingerprint;
      if (manuallyChanged) {
        // 存储指纹是上一次 CLI/配方写入值；当前受管字段与其不同，且也不等于新配方期望值，
        // 说明用户或其他工具手改过。若当前值等于新期望，则视为配方版本升级，允许更新。
        actions.push({ op: 'skip', reason: 'manual-drift', key, nodeId: node.id });
        warnings.push({ code: 'manual-drift', key, nodeId: node.id });
        return;
      }

      if (sameManagedValues(node, desired, managedFields)
        && node.recipePlacementKey === key
        && node.windowStartOriginal === placement.windowStartOriginal) {
        actions.push({ op: 'noop', reason: 'up-to-date', key, nodeId: node.id, desired });
      } else {
        actions.push({ op: 'update', reason: 'same-placement-key', key, nodeId: node.id, desired });
      }
      return;
    }

    const legacyCandidates = cameraNodes.filter((node) => nodeMatchesLegacy(node, desired, context));
    if (legacyCandidates.length > 1) {
      actions.push({
        op: 'conflict',
        reason: 'legacy-placement-ambiguous',
        key,
        nodeIds: legacyCandidates.map((n) => n.id),
      });
      return;
    }

    if (legacyCandidates.length === 1) {
      actions.push({
        op: 'update',
        reason: 'adopt-legacy-copy',
        key,
        nodeId: legacyCandidates[0].id,
        desired,
      });
      return;
    }

    actions.push({ op: 'create', reason: 'new-placement', key, desired });
  });

  const summary = actions.reduce((acc, action) => {
    acc[action.op] = (acc[action.op] || 0) + 1;
    return acc;
  }, { create: 0, update: 0, noop: 0, skip: 0, conflict: 0 });

  return {
    schema: 'voxel.recipe-placement-plan/v1',
    rootConvergeId: context.rootConvergeId,
    recipeId: context.recipeId,
    windowStartOriginal: input.windowStartOriginal ?? null,
    actions,
    summary,
    warnings,
    ok: !actions.some((action) => action.op === 'conflict'),
  };
}

function assignDesiredFields(node, action, context = {}) {
  const desired = action.desired || {};
  const fields = desired.fields || {};
  Object.assign(node, fields);

  node.convergeId = context.rootConvergeId || node.convergeId || null;
  node.recipe = context.recipeId || node.recipe || null;
  node.recipePlacementKey = action.key;
  if (desired.sourceKey) node.recipeSourceKey = desired.sourceKey;
  node.recipeStepIndex = desired.recipeStepIndex ?? context.recipeStepIndex ?? 0;
  node.windowStartOriginal = desired.windowStartOriginal ?? context.windowStartOriginal ?? null;
  if (desired.shotIntent) node.shotIntent = desired.shotIntent;
  node.recipeSpecFingerprint = hashRecipeSpec(desiredManagedValues(desired));
  if (context.clearManualOverride !== false && node.manualOverride !== true) {
    delete node.manualOverride;
  }
}

/**
 * 在事务 mutation 中执行计划。createCopy 由 CutPlayer 提供，并负责 lane/源动作校验。
 * conflict 默认抛错，使外层批次回滚；manual skip 只告警不覆盖。
 */
export function applyRecipePlacementPlan(host, plan, options = {}) {
  if (!host || !host.cameraTrack || !Array.isArray(host.cameraTrack.nodes)) {
    throw new Error('recipe-placement-host-invalid');
  }
  if (!plan || !Array.isArray(plan.actions)) throw new Error('recipe-placement-plan-invalid');

  const nodes = host.cameraTrack.nodes;
  const identityContext = {
    recipeId: options.recipeId || plan.recipeId || null,
    rootConvergeId: options.rootConvergeId || plan.rootConvergeId || null,
    recipeStepIndex: options.recipeStepIndex ?? plan.recipeStepIndex ?? 0,
    windowStartOriginal: options.windowStartOriginal ?? plan.windowStartOriginal ?? null,
  };
  const result = {
    createdIds: [],
    updatedIds: [],
    skipped: [],
    warnings: [...(plan.warnings || [])],
  };

  for (const action of plan.actions) {
    if (action.op === 'noop') continue;
    if (action.op === 'skip') {
      result.skipped.push({ key: action.key || null, nodeId: action.nodeId || null, reason: action.reason });
      continue;
    }
    if (action.op === 'conflict') {
      const error = new Error(`${action.reason}:${action.key || action.nodeIds?.join(',') || ''}`);
      error.code = action.reason;
      error.action = action;
      throw error;
    }

    if (action.op === 'update') {
      const node = nodes.find((item) => item.id === action.nodeId);
      if (!node) throw new Error(`recipe-placement-node-missing:${action.nodeId}`);
      if (node.manualOverride === true || action.reason === 'manual-drift') {
        result.skipped.push({ key: action.key, nodeId: node.id, reason: action.reason });
        continue;
      }
      assignDesiredFields(node, action, identityContext);
      result.updatedIds.push(node.id);
      continue;
    }

    if (action.op === 'create') {
      const desired = action.desired || {};
      if (typeof host.createCopy !== 'function') throw new Error('recipe-create-copy-unavailable');
      const copied = host.createCopy(desired.sourceActionId, Number(desired.lane));
      if (!copied?.ok || !copied.node) {
        const error = new Error(`recipe-create-copy-failed:${copied?.reason || 'unknown'}`);
        error.code = copied?.reason || 'create_failed';
        throw error;
      }
      assignDesiredFields(copied.node, action, identityContext);
      result.createdIds.push(copied.node.id);
      continue;
    }
  }

  return result;
}

export function createRecipePlacementStep(input = {}) {
  const {
    stepKey,
    convergeId,
    plan,
    planInput,
  } = input;

  return {
    kind: 'mutation',
    stepKey: stepKey || `recipe-placements:${convergeId || 'group'}:${input.recipeStepIndex ?? 0}`,
    convergeId: convergeId || null,
    mutate({ host }) {
      const activePlan = typeof plan === 'function'
        ? plan({ host })
        : plan || planRecipePlacements({
          ...planInput,
          cameraNodes: host.cameraTrack?.nodes || [],
        });
      return applyRecipePlacementPlan(host, activePlan, input.options || {});
    },
  };
}
