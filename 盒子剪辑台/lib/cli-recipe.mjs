/**
 * cli-recipe.mjs — W8CLI-05 配方应用 CLI 内核。
 *
 * 命令面：
 *   recipe list
 *   recipe plan  <project.voxel.json> --request <recipe-request.json>
 *   recipe apply <project.voxel.json> --request <recipe-request.json> (-o out | --in-place)
 *
 * 边界：配方构图数学复用 combo-presets；节点创建复用 CutPlayer.createCopy；
 * 幂等放置/手改保护复用 recipe-application-service；写入走调度批次事务，
 * 不模拟 cut-player.html 的点击闭包。
 */

import { createHash } from 'node:crypto';
import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  KNOWN_RECIPE_IDS,
  loadRecipe,
  applyRecipe,
  copySpecToMacroLine,
} from '../js/combo-presets.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import {
  planRecipePlacements,
  createRecipePlacementStep,
} from '../js/recipe-application-service.mjs?v=202612292140';
import { verifyScheduleExportedDocument } from './cli-schedule.mjs?v=202612292140';

export const RECIPE_CLI_SCHEMA = 'voxel.cli-recipe-result/v1';
export const RECIPE_REQUEST_SCHEMA = 'voxel.cli-recipe-request/v1';
export const RECIPE_PLAN_SCHEMA = 'voxel.cli-recipe-plan/v1';

const CAMERA_IGNORE_KEYS = new Set(['id', 'nid', 'warnings', 'raw', 'lineNumber']);

function sha256(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function cloneJson(value) {
  return value == null ? null : JSON.parse(JSON.stringify(value));
}

function parseJsonText(text, label = 'JSON') {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return {
      error: {
        code: 'INVALID_JSON',
        message: `${label}解析失败：${error.message}`,
      },
    };
  }
}

function errorResult(command, code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: RECIPE_CLI_SCHEMA,
    command,
    applied: false,
    verified: false,
    error: { code, message, ...cloneJson(details) },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

function vectorFrom(value) {
  if (Array.isArray(value)) {
    const x = Number(value[0]);
    const z = Number(value[2] ?? value[1]);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, z };
    return null;
  }
  if (value && typeof value === 'object') {
    const x = Number(value.x);
    const z = Number(value.z);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, z };
  }
  return null;
}

function trackOf(player, memberId) {
  if (!memberId || !player?.tracks) return null;
  if (player.tracks instanceof Map) return player.tracks.get(memberId) || null;
  if (Array.isArray(player.tracks)) {
    return player.tracks.find((track) => track.id === memberId || track.name === memberId) || null;
  }
  return player.tracks[memberId] || null;
}

function trackPosition(track) {
  if (!track) return null;
  const direct = vectorFrom(track.position);
  if (direct) return direct;
  for (const node of track.nodes || []) {
    const p = vectorFrom(node.position);
    if (p) return p;
  }
  return null;
}

function nodeDuration(node) {
  return Number(node?.duration ?? node?.tailDuration ?? node?.actionDuration ?? 0);
}

function overlapScore(node, start, end) {
  const t = Number(node?.time);
  if (!Number.isFinite(t)) return -Infinity;
  const d = nodeDuration(node);
  const nodeEnd = t + (d > 0 ? d : 0);
  return Math.max(0, Math.min(end, nodeEnd) - Math.max(start, t));
}

function findSourceAction(track, rootConvergeId, start, end) {
  const nodes = (track?.nodes || []).filter((node) => node && node.type !== 'group' && node.type !== 'converge');
  if (!nodes.length) return null;

  if (rootConvergeId) {
    const matched = nodes
      .filter((node) => node.convergeId === rootConvergeId)
      .sort((a, b) => overlapScore(b, start, end) - overlapScore(a, start, end) || Number(a.time) - Number(b.time));
    if (matched[0]) return matched[0];
  }

  const overlapping = nodes
    .map((node) => ({ node, score: overlapScore(node, start, end) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || Number(a.node.time) - Number(b.node.time));
  if (overlapping[0]) return overlapping[0].node;

  return [...nodes]
    .filter((node) => Number.isFinite(Number(node.time)) && Number(node.time) <= end)
    .sort((a, b) => Number(b.time) - Number(a.time))[0] || null;
}

function splitGroupMembers(groupNode, fallback) {
  const raw = groupNode?.group || groupNode?.memberIds || groupNode?.members;
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === 'string') return raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  return Array.isArray(fallback) ? fallback.map(String).filter(Boolean) : [];
}

function resolveRoleContext(player, request, role, memberId, group) {
  const explicitPos = request.positions?.[role]
    || request[`${role}Pos`]
    || request[`${role}Position`]
    || null;
  const track = trackOf(player, memberId);
  const requestedSourceId = request.sourceNodes?.[role]
    ?? (role === 'lead' ? request.sourceNodeId : undefined)
    ?? null;
  const source = requestedSourceId
    ? (track?.nodes || []).find((node) => node.id === requestedSourceId || node.nodeId === requestedSourceId || node.nid === requestedSourceId)
      || { id: requestedSourceId, nodeId: requestedSourceId }
    : findSourceAction(track, request.rootConvergeId || request.convergeId, group.time, group.time + group.duration);

  const position = vectorFrom(explicitPos)
    || vectorFrom(source?.position)
    || trackPosition(track)
    || { x: 0, z: 0 };

  const sourceId = source?.id || source?.nid || null;
  const sourceKey = request.sourceKeys?.[role]
    || source?.nodeId
    || source?.walkTargetKey
    || source?.walkTargetCutId
    || (sourceId && source ? `${memberId}@${Math.round(Number(source.time) * 1000) / 1000}:${source.type}` : null)
    || sourceId;

  return {
    id: memberId,
    position: { id: memberId, ...position },
    sourceId,
    sourceKey,
    duration: source ? nodeDuration(source) : null,
    facing: request.facings?.[role] ?? source?.facing ?? null,
  };
}

function parseSpecCamera(spec) {
  const line = copySpecToMacroLine(spec);
  const parsed = parseMacroLanguage(`[镜头]\n${line}\n`);
  const camera = parsed?.camera?.[0] || null;
  if (!camera) {
    const error = new Error(`RECIPE_SPEC_PARSE_FAILED:${spec.lane}`);
    error.code = 'RECIPE_SPEC_PARSE_FAILED';
    error.line = line;
    error.warnings = parsed?.warnings || [];
    throw error;
  }

  const fields = {};
  for (const [key, value] of Object.entries(camera)) {
    if (CAMERA_IGNORE_KEYS.has(key)) continue;
    if (value !== undefined) fields[key] = value;
  }
  fields.time = spec.absTime;
  fields.duration = spec.duration;
  return { line, fields };
}

async function buildRecipeApplicationPlan(player, request) {
  if (!request || typeof request !== 'object') {
    return { error: { code: 'RECIPE_REQUEST_REQUIRED', message: '配方请求必须是 JSON 对象。' } };
  }
  if (request.schema && request.schema !== RECIPE_REQUEST_SCHEMA) {
    return { error: { code: 'UNSUPPORTED_RECIPE_REQUEST_SCHEMA', message: request.schema } };
  }
  if (!request.recipeId) {
    return { error: { code: 'RECIPE_ID_REQUIRED', message: 'recipeId 必填。' } };
  }

  let recipe;
  try {
    recipe = await loadRecipe(request.recipeId, request.recipeFile || null);
  } catch (error) {
    return { error: { code: 'RECIPE_LOAD_FAILED', message: error.message } };
  }
  if (!recipe || !Array.isArray(recipe.lanes)) {
    return { error: { code: 'UNSUPPORTED_SEQUENCE_RECIPE', message: '当前 recipe apply 第一版只支持含 lanes 的单轴配方；sequence 请由调度批次逐步展开。' } };
  }

  const cameraNodes = player.cameraTrack?.nodes || [];
  const convergeId = request.convergeId || request.rootConvergeId || null;
  const groupNode = convergeId
    ? cameraNodes.find((node) => node.convergeId === convergeId && (node.group || node.type === 'group' || node.type === 'converge'))
    : null;

  const start = Number(request.start ?? request.window?.start ?? groupNode?.time);
  const end = Number(request.end ?? request.window?.end ?? request.windowEnd);
  if (!Number.isFinite(start)) {
    return { error: { code: 'RECIPE_WINDOW_START_REQUIRED', message: '需要 convergeId 对应组节点，或显式 start。' } };
  }

  let duration = Number(request.duration ?? request.groupDuration ?? groupNode?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = Number.isFinite(end) && end > start ? end - start : 2;
  }
  const windowEnd = Number.isFinite(end) ? end : start + duration;
  const originalWindowStart = Number(
    request.windowStartOriginal ?? request.originalWindowStart ?? start
  );

  const memberIds = request.memberIds?.length
    ? request.memberIds.map(String)
    : splitGroupMembers(groupNode, [request.leadId, request.supportId].filter(Boolean));
  const leadId = request.leadId || memberIds[0] || null;
  const supportId = request.supportId || memberIds[1] || (recipe.needsMembers === 1 ? null : null);

  if (!leadId) {
    return { error: { code: 'RECIPE_LEAD_REQUIRED', message: '无法解析 lead 成员；请提供 leadId 或 memberIds。' } };
  }
  if (recipe.needsMembers !== 1 && !supportId) {
    return { error: { code: 'RECIPE_SUPPORT_REQUIRED', message: '双人配方需要 supportId 或至少两个 memberIds。' } };
  }

  const lead = resolveRoleContext(player, request, 'lead', leadId, { time: start, duration });
  const support = supportId
    ? resolveRoleContext(player, request, 'support', supportId, { time: start, duration })
    : null;

  const context = {
    group: {
      time: start,
      duration,
      group: memberIds.join(','),
      ...(groupNode?.id ? { id: groupNode.id } : {}),
    },
    leadPos: lead.position,
    supportPos: support?.position || null,
    sourceNodes: { lead: lead.sourceId, support: support?.sourceId || null },
    sourceKeys: { lead: lead.sourceKey, support: support?.sourceKey || null },
    sourceDurations: [lead.duration, support?.duration].filter((x) => Number.isFinite(x) && x > 0),
    cuts: request.cuts,
    side: request.side,
    facings: {
      ...(lead.facing != null ? { lead: lead.facing } : {}),
      ...(support?.facing != null ? { support: support.facing } : {}),
      ...(request.facings || {}),
    },
    windowEnd,
  };

  let specs;
  try {
    specs = applyRecipe(recipe, context);
  } catch (error) {
    return { error: { code: error.code || 'RECIPE_PLAN_FAILED', message: error.message, context: cloneJson(context) } };
  }

  const managedFields = new Set(['time', 'duration']);
  const placements = [];
  const macroLines = [];
  for (const spec of specs) {
    let parsedCamera = null;
    if (!spec.sourceMissing && spec.copyOf) {
      try {
        parsedCamera = parseSpecCamera(spec);
        Object.keys(parsedCamera.fields).forEach((key) => managedFields.add(key));
      } catch (error) {
        return { error: { code: error.code, message: error.message, lane: spec.lane, line: error.line } };
      }
    }

    macroLines.push(parsedCamera?.line || null);
    const roleForSource = Object.entries(context.sourceNodes || {})
      .find(([, sourceId]) => sourceId && sourceId === spec.copyOf)?.[0] || null;
    placements.push({
      ...spec,
      time: spec.absTime,
      duration: spec.duration,
      sourceActionId: spec.copyOf || null,
      sourceKey: roleForSource ? context.sourceKeys[roleForSource] : null,
      shotIntent: request.shotIntent || spec.shotType || null,
      recipeStepIndex: Number.isInteger(request.recipeStepIndex) ? request.recipeStepIndex : 0,
      windowStartOriginal: originalWindowStart,
      fields: parsedCamera?.fields || {},
    });
  }

  const placementPlan = planRecipePlacements({
    cameraNodes,
    placements,
    rootConvergeId: convergeId,
    recipeId: request.recipeId,
    recipeStepIndex: request.recipeStepIndex ?? 0,
    windowStartOriginal: originalWindowStart,
    managedFields: Array.from(managedFields),
    legacyTimeTolerance: request.legacyTimeTolerance,
  });

  const planFingerprint = sha256(JSON.stringify({
    recipeId: request.recipeId,
    convergeId,
    originalWindowStart,
    placements,
  }));

  return {
    ok: placementPlan.ok,
    schema: RECIPE_PLAN_SCHEMA,
    recipe: {
      id: recipe.id || request.recipeId,
      name: recipe.name || null,
      kind: recipe.kind || 'single',
      needsMembers: recipe.needsMembers ?? 2,
      laneCount: Array.isArray(recipe.lanes) ? recipe.lanes.length : 0,
    },
    convergeId,
    window: { start, end: windowEnd, duration, originalStart: originalWindowStart },
    members: { lead, support, memberIds },
    context: cloneJson(context),
    macroLines,
    specs: cloneJson(specs),
    placementPlan: cloneJson(placementPlan),
    planFingerprint,
  };
}

export async function listRecipesCommand() {
  const recipes = [];
  for (const id of KNOWN_RECIPE_IDS) {
    try {
      const recipe = await loadRecipe(id);
      recipes.push({
        id: recipe.id || id,
        name: recipe.name || null,
        kind: recipe.kind || 'single',
        needsMembers: recipe.needsMembers ?? 2,
        laneCount: Array.isArray(recipe.lanes) ? recipe.lanes.length : 0,
      });
    } catch {
      recipes.push({ id, loadable: false });
    }
  }
  const result = {
    ok: true,
    schema: RECIPE_CLI_SCHEMA,
    command: 'recipe.list',
    recipes,
  };
  return { code: 0, result, stdout: JSON.stringify(result, null, 2), human: `${recipes.length} recipes` };
}

export async function planRecipeCommand(projectText, requestText) {
  const requestParsed = parseJsonText(requestText, '配方请求');
  if (requestParsed.error) return errorResult('recipe.plan', requestParsed.error.code, requestParsed.error.message, {}, 2);

  let player;
  try {
    ({ player } = createHeadlessCutPlayer(projectText));
  } catch (error) {
    return errorResult('recipe.plan', error.code || 'PROJECT_IMPORT_FAILED', error.message);
  }

  const plan = await buildRecipeApplicationPlan(player, requestParsed.value);
  if (plan.error) {
    return errorResult('recipe.plan', plan.error.code, plan.error.message, plan.error, 2);
  }

  const result = {
    ok: true,
    schema: RECIPE_CLI_SCHEMA,
    command: 'recipe.plan',
    phase: 'plan',
    applied: false,
    verified: false,
    inputFingerprint: sha256(projectText),
    requestFingerprint: sha256(requestText),
    plan,
  };
  return { code: 0, result, stdout: JSON.stringify(result, null, 2), human: `recipe plan: ${plan.placementPlan.summary.create} create / ${plan.placementPlan.summary.update} update` };
}

function verifyRecipeDocument(documentText, expectedKeys) {
  const scheduleVerification = verifyScheduleExportedDocument(documentText);
  if (!scheduleVerification.ok) return scheduleVerification;

  const { player } = createHeadlessCutPlayer(documentText);
  const nodes = player.cameraTrack?.nodes || [];
  const keys = new Set(nodes.map((node) => node.recipePlacementKey).filter(Boolean));
  const missingKeys = (expectedKeys || []).filter((key) => !keys.has(key));
  if (missingKeys.length) {
    return {
      ok: false,
      code: 'RECIPE_PLACEMENT_FIELDS_MISSING_AFTER_REIMPORT',
      missingKeys,
      sidecarMerge: scheduleVerification.sidecarMerge || null,
    };
  }
  return {
    ...scheduleVerification,
    recipePlacementCount: keys.size,
  };
}

export async function applyRecipeCommand(projectText, requestText, options = {}) {
  const requestParsed = parseJsonText(requestText, '配方请求');
  if (requestParsed.error) return errorResult('recipe.apply', requestParsed.error.code, requestParsed.error.message, {}, 2);
  const request = requestParsed.value;

  let player;
  try {
    player = options.player || createHeadlessCutPlayer(projectText).player;
  } catch (error) {
    return errorResult('recipe.apply', error.code || 'PROJECT_IMPORT_FAILED', error.message);
  }

  const plan = await buildRecipeApplicationPlan(player, request);
  if (plan.error) {
    return errorResult('recipe.apply', plan.error.code, plan.error.message, plan.error, 2);
  }
  if (!plan.placementPlan.ok) {
    return errorResult(
      'recipe.apply',
      'RECIPE_PLACEMENT_CONFLICT',
      '配方放置计划存在冲突，未执行写入。',
      { placementPlan: plan.placementPlan, planFingerprint: plan.planFingerprint },
      2
    );
  }

  const executableCount = plan.placementPlan.actions
    .filter((action) => action.op === 'create' || action.op === 'update').length;

  let batchReceipt = null;
  let mutationResult = null;
  if (executableCount > 0) {
    const step = createRecipePlacementStep({
      stepKey: request.stepKey || `recipe:${plan.convergeId || plan.window.start}:${plan.recipe.id}:${request.recipeStepIndex ?? 0}`,
      convergeId: plan.convergeId,
      plan: plan.placementPlan,
    });

    const batchResult = player.applyScheduleBatchTransaction([step], { allowRipple: false });
    if (!batchResult?.ok && batchResult?.status !== 'committed') {
      const result = {
        ok: false,
        schema: RECIPE_CLI_SCHEMA,
        command: 'recipe.apply',
        phase: 'apply',
        applied: false,
        verified: false,
        status: batchResult?.status || 'rejected',
        error: {
          code: batchResult?.code || 'RECIPE_BATCH_FAILED',
          message: '配方批次未提交，事务内核应已恢复。',
          failedStep: batchResult?.failedStep ?? null,
          restored: batchResult?.restored === true,
          receipt: cloneJson(batchResult),
        },
      };
      return { code: 1, result, stdout: JSON.stringify(result, null, 2), human: result.error.code };
    }
    batchReceipt = batchResult;
    mutationResult = batchResult.mutationResults?.[0] || null;
  }

  const documentObject = player.exportProjectDocument({
    name: options.projectName || undefined,
    artifacts: { lastRecipeReceipt: cloneJson({ plan, batchReceipt, mutationResult }) },
  });
  const documentText = JSON.stringify(documentObject, null, 2);
  const expectedKeys = plan.placementPlan.actions
    .map((action) => action.key)
    .filter(Boolean);
  const verification = verifyRecipeDocument(documentText, expectedKeys);
  if (!verification.ok) {
    const result = {
      ok: false,
      schema: RECIPE_CLI_SCHEMA,
      command: 'recipe.apply',
      phase: 'verify',
      applied: true,
      verified: false,
      error: verification,
      receipt: cloneJson(batchReceipt),
    };
    return { code: 1, result, stdout: JSON.stringify(result, null, 2), human: verification.code };
  }

  const result = {
    ok: true,
    schema: RECIPE_CLI_SCHEMA,
    command: 'recipe.apply',
    phase: executableCount ? 'apply-verify' : 'noop-verify',
    applied: executableCount > 0,
    changed: executableCount > 0,
    verified: true,
    inputFingerprint: sha256(projectText),
    planFingerprint: plan.planFingerprint,
    convergeId: plan.convergeId,
    recipeId: plan.recipe.id,
    window: plan.window,
    summary: plan.placementPlan.summary,
    warnings: plan.placementPlan.warnings,
    mutation: mutationResult,
    verification,
    receipt: cloneJson(batchReceipt),
  };

  return {
    code: 0,
    result,
    documentText,
    stdout: JSON.stringify(result, null, 2),
    human: `recipe apply: +${mutationResult?.createdIds?.length || 0} ~${mutationResult?.updatedIds?.length || 0}`,
  };
}

export function recipeCommandHelp() {
  return [
    '用法：',
    '  cutcli recipe list [--json]',
    '  cutcli recipe plan  <project.voxel.json> --request <recipe-request.json> [--json]',
    '  cutcli recipe apply <project.voxel.json> --request <recipe-request.json> (-o <out> | --in-place) [--json]',
    '',
    '请求关键字段：',
    '  recipeId, convergeId|start/end, memberIds|leadId/supportId,',
    '  windowStartOriginal（ripple 前原始窗口起点）, recipeStepIndex,',
    '  sourceNodes:{lead,support}, positions:{lead:{x,z},support:{x,z}},',
    '  cuts, side, facings, windowEnd, legacyTimeTolerance',
    '',
    '说明：同 placement key 默认幂等更新；检测到 recipeSpecFingerprint 被外部手改或',
    'manualOverride=true 时跳过并返回 warning，不覆盖手动镜头。',
  ].join('\n');
}
