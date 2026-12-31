/**
 * W11 WP08-C2：W10 combat 变更操作的 Node/CLI/serve 适配层。
 *
 * 与 lib/cli-combat.mjs 的查询/显式对齐互补：本模块只承接建对、追加攻击、
 * 换轴、烘焙/清烘焙和撤销。所有时间反推、节点重叠、bridge、bake 采样、
 * 历史快照与相机主体同步仍在 js/combat-pair-service.mjs，禁止在命令端复制。
 *
 * project serve 调用 *ForHost()；一次性 CLI 调用 *Command()。两者共享同一组
 * host 操作和可序列化摘要，CLI 写后再走统一重导入门。
 */

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  applyCombatPair,
  applyCombatAttackToDefense,
  moveCombatEndpointTrack,
  bakeCombatEdgeOffsets,
  clearCombatEdgeBake,
  undoLastCombatPair,
  redoLastCombatPair,
  getCombatState,
  readCombatPairCurve,
  setCombatEdgeSpeedCurve,
  setCombatEdgeDualAxisCurve,
  setCombatEdgeDefenseShare,
  restoreCombatEdgeCurveDefault,
} from '../js/combat-pair-service.mjs?v=202612292140';

export const COMBAT_MUTATION_SCHEMA = 'voxel.cli-w11-combat-mutation/v1';
export const COMBAT_MUTATION_CLI_SCHEMA = 'voxel.cli-w11-combat-mutation-result/v1';

const NUMERIC_OPTION_KEYS = [
  'contactAt',
  'attackTime',
  'defenseTime',
  'distance',
  'attackDuration',
  'defenseDuration',
  'sampleHz',
  'warpIn',
  'warpOut',
  'defenseShare',
];

function toFiniteNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}

function normalizeOptions(options = {}) {
  const normalized = { ...options };
  for (const key of NUMERIC_OPTION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(normalized, key)) {
      normalized[key] = toFiniteNumber(normalized[key]);
    }
  }
  return normalized;
}

function edgeSummary(edge) {
  if (!edge) return null;
  const meta = edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {};
  const rawShare = Number(meta.defenseShare);
  const keys = Array.isArray(edge.distanceKeys)
    ? edge.distanceKeys.map((k) => ({ dt: Number(k.dt), distance: Number(k.distance) })).filter((k) => Number.isFinite(k.dt) && Number.isFinite(k.distance))
    : [];
  return {
    id: edge.id,
    bridgeId: edge.bridgeId || null,
    attackNodeId: edge.attackNodeId,
    defenseNodeId: edge.defenseNodeId,
    attackContactAt: edge.attackContactAt ?? null,
    defenseContactAt: edge.defenseContactAt ?? null,
    hasBake: Boolean(edge.bake),
    // WP39-D：摘要直接透出 defenseShare / 多段距离曲线键 / 互动模式，避免 CLI 侧只能看到“有没有烘焙”。
    share: Number.isFinite(rawShare) ? Math.max(0, Math.min(1, rawShare)) : null,
    keys,
    keyCount: keys.length,
    mode: edge.engagementMode || null,
    distance: Number.isFinite(Number(edge.distance)) ? Number(edge.distance) : null,
    distancePreset: edge.distancePreset || null,
  };
}

function bakeKeyCount(bake) {
  const curves = bake?.curves || {};
  return (curves.attack?.length || 0) + (curves.defense?.length || 0);
}

function failure(action, code, message, extra = {}) {
  return {
    ok: false,
    applied: false,
    schema: COMBAT_MUTATION_SCHEMA,
    action,
    code: code || 'COMBAT_MUTATION_FAILED',
    message: message || code || 'W10 combat 操作失败',
    ...extra,
  };
}

function fromPairResult(action, result) {
  if (!result?.ok) {
    return failure(action, result?.code, result?.message, {
      errors: result?.errors || null,
      warnings: result?.warnings || null,
      conflicts: result?.conflicts || null,
    });
  }

  const edges = Array.isArray(result.edges) ? result.edges : [];
  const primaryEdge = edges[0] || null;
  return {
    ok: true,
    applied: true,
    schema: COMBAT_MUTATION_SCHEMA,
    action,
    bridgeId: result.bridge?.id || primaryEdge?.bridgeId || null,
    edgeId: primaryEdge?.id || null,
    edgeIds: edges.map((edge) => edge.id),
    attackNodeId: result.attack?.id || primaryEdge?.attackNodeId || null,
    defenseNodeId: result.defense?.id || primaryEdge?.defenseNodeId || null,
    attackTime: result.attack?.time ?? null,
    defenseTime: result.defense?.time ?? null,
    warnings: result.warnings || [],
    edges: edges.map(edgeSummary),
  };
}

/** 创建攻击/防守动作对。 */
export function createCombatPairForHost(host, options = {}) {
  if (!host) return failure('create', 'host-required', '缺少工程 host');
  const normalized = normalizeOptions(options);
  if (Number.isNaN(normalized.contactAt)
    || Number.isNaN(normalized.attackTime)
    || Number.isNaN(normalized.defenseTime)) {
    return failure('create', 'invalid-time', '接触时间必须是有限数字');
  }
  return fromPairResult('create', applyCombatPair(host, normalized));
}

/** 向已有防守节点追加一次攻击。 */
export function appendCombatAttackForHost(host, options = {}) {
  if (!host) return failure('appendAttack', 'host-required', '缺少工程 host');
  const normalized = normalizeOptions(options);
  if (!normalized.defenseNodeId) {
    return failure('appendAttack', 'defense-node-required', '缺少防守节点 id');
  }
  if (Number.isNaN(normalized.contactAt)) {
    return failure('appendAttack', 'invalid-time', '接触时间必须是有限数字');
  }
  return fromPairResult('appendAttack', applyCombatAttackToDefense(host, normalized));
}

/** 迁移 W10 端点所在轨道；edge/node id 与时间保持不变。 */
export function moveCombatEndpointForHost(host, options = {}) {
  if (!host) return failure('moveEndpoint', 'host-required', '缺少工程 host');

  const edgeId = options.edgeId ? String(options.edgeId) : null;
  const role = options.role === 'defense' ? 'defense' : 'attack';
  const targetTrackId = options.targetTrackId ? String(options.targetTrackId) : null;
  if (!edgeId) return failure('moveEndpoint', 'edge-id-required', '缺少 W10 edge id');
  if (!targetTrackId) return failure('moveEndpoint', 'target-track-required', '缺少目标轨道 id');

  const edge = (getCombatState(host).edges || []).find((item) => String(item.id) === edgeId);
  if (!edge) return failure('moveEndpoint', 'w10-edge-not-found', 'W10 edge 不存在', { edgeId });

  const nodeId = role === 'defense' ? edge.defenseNodeId : edge.attackNodeId;
  const result = moveCombatEndpointTrack(host, nodeId, targetTrackId, {
    syncCamera: options.syncCamera !== false,
  });
  if (!result?.ok) {
    return failure('moveEndpoint', result?.code, result?.message, {
      edgeId,
      role,
      nodeId,
      targetTrackId,
      conflicts: result?.conflicts || null,
    });
  }

  return {
    ok: true,
    applied: true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'moveEndpoint',
    edgeId,
    role,
    nodeId,
    fromTrackId: result.fromTrackId || null,
    targetTrackId: result.toTrackId || targetTrackId,
    updatedCameraNodeIds: result.updatedCameraNodeIds || [],
  };
}

/** 把当前接触求解采样为 edge.bake 派生曲线。 */
export function bakeCombatEdgeForHost(host, options = {}) {
  if (!host) return failure('bake', 'host-required', '缺少工程 host');
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return failure('bake', 'edge-id-required', '缺少 W10 edge id');

  const result = bakeCombatEdgeOffsets(host, edgeId, {
    sampleHz: options.sampleHz,
    warpIn: options.warpIn,
    warpOut: options.warpOut,
    weights: options.weights,
  });
  if (!result?.ok) {
    return failure('bake', result?.code, result?.message, { edgeId });
  }

  return {
    ok: true,
    applied: true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'bake',
    edgeId,
    bakeKeys: bakeKeyCount(result.bake),
    bake: result.bake || null,
    edge: edgeSummary(result.edge),
  };
}

/** 清除显式 bake；无 bake 时 changed=false 且不新增历史。 */
export function clearCombatBakeForHost(host, options = {}) {
  if (!host) return failure('clearBake', 'host-required', '缺少工程 host');
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return failure('clearBake', 'edge-id-required', '缺少 W10 edge id');

  const result = clearCombatEdgeBake(host, edgeId);
  if (!result?.ok) {
    return failure('clearBake', result?.code, result?.message, { edgeId });
  }

  return {
    ok: true,
    applied: result.changed === true,
    changed: result.changed === true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'clearBake',
    edgeId,
    edge: edgeSummary(result.edge),
  };
}

/** WP39-D：单独设置配对防守方分担比例（0..1），复用 combat-pair-service 的 W10 历史/撤销底座。 */
export function setCombatShareForHost(host, options = {}) {
  if (!host) return failure('shareSet', 'host-required', '缺少工程 host');
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return failure('shareSet', 'edge-id-required', '缺少 W10 edge id');
  const share = toFiniteNumber(options.defenseShare);
  if (share === undefined || Number.isNaN(share)) {
    return failure('shareSet', 'invalid-defense-share', '防守方分担比例必须是 0 到 1 的有限数字（--defense-share）', { edgeId });
  }
  const result = setCombatEdgeDefenseShare(host, edgeId, share);
  if (!result?.ok) return failure('shareSet', result?.code, result?.message, { edgeId });
  return {
    ok: true,
    applied: result.changed !== false,
    changed: result.changed !== false,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'shareSet',
    edgeId: result.edgeId || edgeId,
    share: result.defenseShare,
    effectiveShare: result.effectiveDefenseShare,
    bypassedByPath: result.bypassedByPath === true,
    warnings: result.warnings || [],
    edge: edgeSummary(result.edge),
  };
}

/** WP37-05：设置配对距离曲线（相近/相离 + 速度；evade 也允许，仍不锁接触点）。 */
export function setCombatCurveForHost(host, options = {}) {
  if (!host) return failure('curveSet', 'host-required', '缺少工程 host');
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return failure('curveSet', 'edge-id-required', '缺少 W10 edge id');
  const direction = options.direction ? String(options.direction) : 'approach';
  const speed = toFiniteNumber(options.speed);
  if (Number.isNaN(speed)) return failure('curveSet', 'invalid-speed', '速度必须是有限数字', { edgeId });
  // WP47：四键包络参数与双轴速度在同一入口原样透传给 setCombatEdgeDualAxisCurve，不在适配层丢参。
  const approachEnvelope = options.approachEnvelope === true || options.approachEnvelope === 'true';
  const approachSpeedNum = toFiniteNumber(options.approachSpeed);
  const separateSpeedNum = toFiniteNumber(options.separateSpeed);
  const speedCap = toFiniteNumber(options.speedCap);
  const peakFrac = toFiniteNumber(options.peakFrac);
  const maxPeakDelta = toFiniteNumber(options.maxPeakDelta);
  if ([approachSpeedNum, separateSpeedNum, speedCap, peakFrac, maxPeakDelta].some((v) => Number.isNaN(v))) {
    return failure('curveSet', 'invalid-curve-envelope-option', '曲线速度/包络参数必须是有限数字（speedCap/peakFrac/maxPeakDelta）', { edgeId });
  }
  if (approachEnvelope && !(approachSpeedNum > 0)) {
    return failure('curveSet', 'approach-envelope-requires-speed', '四键相近包络（--approach-envelope）需同时提供 --approach-speed > 0，否则相近轴不激活会被误写成空曲线', { edgeId });
  }
  // WP39-D：显式多键（>2 键，如作者手写三段距离曲线）被速度曲线覆盖前先留档并明确警告，不静默吞掉。
  const beforeCurve = readCombatPairCurve(host, edgeId);
  const prevKeys = Array.isArray(beforeCurve?.keys) ? beforeCurve.keys.map((k) => ({ dt: Number(k.dt), distance: Number(k.distance) })) : [];
  const warnings = [];
  // WP43-4：同时给出相近/相离速度（或请求四键包络）时走双轴同曲线入口（两条调节轴共存），否则保持原单轴语义。
  const dualRequested = options.approachSpeed !== undefined || options.separateSpeed !== undefined || approachEnvelope;
  if (prevKeys.length > 2 && !dualRequested) {
    warnings.push({ code: 'overwrote-multikey-distance-curve', message: `原配对为 ${prevKeys.length} 键多段距离曲线，已被 ${direction} ${speed}m/s 速度曲线替换；原键见 previousKeys`, keyCount: prevKeys.length });
  }
  if (dualRequested && prevKeys.length > 2) {
    warnings.length = 0; // 双轴写入是有意同时保留两侧，不按“多键被覆盖”告警。
  }
  const result = dualRequested
    ? setCombatEdgeDualAxisCurve(host, edgeId, {
      approachSpeed: approachSpeedNum,
      separateSpeed: separateSpeedNum,
      before: options.before,
      after: options.after,
      ...(approachEnvelope ? { approachEnvelope: true } : {}),
      ...(speedCap !== undefined ? { speedCap } : {}),
      ...(peakFrac !== undefined ? { peakFrac } : {}),
      ...(maxPeakDelta !== undefined ? { maxPeakDelta } : {}),
    })
    : setCombatEdgeSpeedCurve(host, edgeId, {
      direction,
      speed,
      before: options.before,
      after: options.after,
    });
  if (!result?.ok) return failure('curveSet', result?.code, result?.message, { edgeId });
  let shareResult = null;
  if (options.defenseShare !== undefined && options.defenseShare !== null && !Number.isNaN(Number(options.defenseShare))) {
    shareResult = setCombatEdgeDefenseShare(host, edgeId, Number(options.defenseShare));
    if (shareResult?.ok && Array.isArray(shareResult.warnings)) warnings.push(...shareResult.warnings.map((code) => ({ code, message: '防守方带移动路径：分担比例已写入但播放时按 0 旁路' })));
  }
  return {
    ok: true,
    applied: result.changed !== false || Boolean(shareResult?.changed),
    changed: result.changed !== false || Boolean(shareResult?.changed),
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'curveSet',
    edgeId: result.edgeId || edgeId,
    direction: result.direction,
    speed: result.speed,
    before: result.before,
    after: result.after,
    keys: result.keys,
    active: result.active,
    peakDelta: result.peakDelta,
    axes: result.axes || null,
    mode: result.mode || null,
    supportsContactLock: result.supportsContactLock !== false,
    window: result.window || null,
    available: result.available || null,
    share: shareResult?.ok ? shareResult.defenseShare : (edgeSummary(result.edge)?.share ?? null),
    effectiveShare: shareResult?.ok ? shareResult.effectiveDefenseShare : null,
    bypassedByPath: shareResult?.bypassedByPath === true,
    warnings,
    previousKeys: prevKeys.length > 2 ? prevKeys : undefined,
    edge: edgeSummary(result.edge),
  };
}

/** WP37-05：复原一条配对的默认距离曲线（清除自定义曲线）。 */
export function resetCombatCurveForHost(host, options = {}) {
  if (!host) return failure('curveReset', 'host-required', '缺少工程 host');
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return failure('curveReset', 'edge-id-required', '缺少 W10 edge id');
  const result = restoreCombatEdgeCurveDefault(host, edgeId);
  if (!result?.ok) return failure('curveReset', result?.code, result?.message, { edgeId });
  return {
    ok: true,
    applied: result.changed === true,
    changed: result.changed === true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'curveReset',
    edgeId: result.edgeId || edgeId,
    restoredDefault: result.restoredDefault === true,
    replayed: result.replayed === true,
    edge: edgeSummary(result.edge),
  };
}

/** 撤销最近一次 W10 成对事务。 */
export function undoCombatForHost(host) {
  if (!host) return failure('undo', 'host-required', '缺少工程 host');
  const result = undoLastCombatPair(host);
  if (!result?.ok) {
    return failure('undo', result?.code, result?.message || '没有可撤销的 W10 事务');
  }

  return {
    ok: true,
    applied: true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'undo',
    kind: result.entry?.kind || null,
    historyKind: result.entry?.kind || null,
    durable: result.durable === true,
    edgeIds: result.entry?.edgeIds || (result.entry?.edgeId ? [result.entry.edgeId] : []),
  };
}

/** 重做最近一次 W10 撤销；跨进程时使用工程内持久命令日志。 */
export function redoCombatForHost(host) {
  if (!host) return failure('redo', 'host-required', '缺少工程 host');
  const result = redoLastCombatPair(host);
  if (!result?.ok) {
    return failure('redo', result?.code, result?.message || '没有可重做的 W10 事务');
  }

  return {
    ok: true,
    applied: true,
    schema: COMBAT_MUTATION_SCHEMA,
    action: 'redo',
    kind: result.entry?.kind || null,
    historyKind: result.entry?.kind || null,
    durable: result.durable === true,
    edgeIds: result.entry?.edgeIds || (result.entry?.edgeId ? [result.entry.edgeId] : []),
  };
}

function okCliResult(command, data, human) {
  const result = {
    ok: true,
    schema: COMBAT_MUTATION_CLI_SCHEMA,
    command,
    ...data,
  };
  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human,
  };
}

function errorCliResult(command, mutation) {
  const result = {
    ok: false,
    schema: COMBAT_MUTATION_CLI_SCHEMA,
    command,
    applied: false,
    error: {
      code: mutation.code,
      message: mutation.message,
      ...(mutation.edgeId ? { edgeId: mutation.edgeId } : {}),
      ...(mutation.nodeId ? { nodeId: mutation.nodeId } : {}),
      ...(mutation.errors ? { errors: mutation.errors } : {}),
      ...(mutation.failedIndex !== undefined ? { failedIndex: mutation.failedIndex } : {}),
      ...(mutation.failedAction !== undefined ? { failedAction: mutation.failedAction } : {}),
      ...(mutation.completedCount !== undefined ? { completedCount: mutation.completedCount } : {}),
      ...(mutation.totalCount !== undefined ? { totalCount: mutation.totalCount } : {}),
      ...(mutation.atomicAborted !== undefined ? { atomicAborted: mutation.atomicAborted } : {}),
      ...(mutation.writtenToDisk !== undefined ? { writtenToDisk: mutation.writtenToDisk } : {}),
    },
  };
  return {
    code: 1,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${mutation.code}: ${mutation.message}`,
  };
}

/** 在同一内存 host 上执行单条 combat 变更（runMutationCommand 与 batch 共用同一分发表，不复制算法）。 */
export function applyMutationOnHost(player, action, options = {}) {
  if (action === 'create') return createCombatPairForHost(player, options);
  if (action === 'appendAttack') return appendCombatAttackForHost(player, options);
  if (action === 'moveEndpoint') return moveCombatEndpointForHost(player, options);
  if (action === 'bake') return bakeCombatEdgeForHost(player, options);
  if (action === 'clearBake') return clearCombatBakeForHost(player, options);
  if (action === 'curveSet') return setCombatCurveForHost(player, normalizeOptions(options));
  if (action === 'curveReset') return resetCombatCurveForHost(player, options);
  if (action === 'shareSet') return setCombatShareForHost(player, normalizeOptions(options));
  if (action === 'undo') return undoCombatForHost(player);
  if (action === 'redo') return redoCombatForHost(player);
  return failure(action, 'UNKNOWN_COMBAT_ACTION', `未知 combat 变更动作：${action}`);
}

function runMutationCommand(command, projectText, action, options = {}) {
  let player;
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      const code = imported.imported?.code || 'PROJECT_IMPORT_FAILED';
      return errorCliResult(command, failure(action, code, imported.imported?.error || '工程导入失败'));
    }
    player = imported.player;
  } catch (error) {
    return errorCliResult(
      command,
      failure(action, error.code || 'PROJECT_IMPORT_FAILED', error.message),
    );
  }

  const mutation = applyMutationOnHost(player, action, options);
  if (!mutation.ok) return errorCliResult(command, mutation);

  let documentText;
  try {
    const documentObject = player.exportProjectDocument({ name: options.projectName });
    documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  } catch (error) {
    return errorCliResult(command, failure(action, 'PROJECT_EXPORT_FAILED', error.message));
  }

  try {
    const verify = createHeadlessCutPlayer(documentText);
    if (!verify.imported?.ok) {
      return errorCliResult(
        command,
        failure(action, 'APPLIED_DOCUMENT_REIMPORT_FAILED', verify.imported?.error || '导出工程无法重新导入'),
      );
    }
  } catch (error) {
    return errorCliResult(command, failure(action, 'APPLIED_DOCUMENT_VERIFY_THREW', error.message));
  }

  const { bake, ...receipt } = mutation;
  return okCliResult(command, { ...receipt, documentText }, `${command} ok`);
}

export function createCombatPairCommand(projectText, options = {}) {
  return runMutationCommand('combat.create', projectText, 'create', options);
}

export function appendCombatAttackCommand(projectText, options = {}) {
  return runMutationCommand('combat.append', projectText, 'appendAttack', options);
}

export function moveCombatEndpointCommand(projectText, options = {}) {
  return runMutationCommand('combat.move-endpoint', projectText, 'moveEndpoint', options);
}

export function bakeCombatEdgeCommand(projectText, options = {}) {
  return runMutationCommand('combat.bake', projectText, 'bake', options);
}

export function clearCombatBakeCommand(projectText, options = {}) {
  return runMutationCommand('combat.clear-bake', projectText, 'clearBake', options);
}

/** WP37-05：只读读取单条配对的当前距离曲线（不写盘）。 */
export function getCombatCurveCommand(projectText, options = {}) {
  const command = 'combat.curve.get';
  const edgeId = options.edgeId ? String(options.edgeId) : null;
  if (!edgeId) return errorCliResult(command, failure('curveGet', 'edge-id-required', '缺少 W10 edge id'));
  let player;
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      return errorCliResult(command, failure('curveGet', imported.imported?.code || 'PROJECT_IMPORT_FAILED', imported.imported?.error || '工程导入失败'));
    }
    player = imported.player;
  } catch (error) {
    return errorCliResult(command, failure('curveGet', error.code || 'PROJECT_IMPORT_FAILED', error.message));
  }
  const curve = readCombatPairCurve(player, edgeId);
  if (!curve?.ok) return errorCliResult(command, failure('curveGet', curve?.code, curve?.message, { edgeId }));
  return okCliResult(command, { edgeId, curve }, `${command} ok`);
}

export function setCombatCurveCommand(projectText, options = {}) {
  return runMutationCommand('combat.curve.set', projectText, 'curveSet', options);
}

export function resetCombatCurveCommand(projectText, options = {}) {
  return runMutationCommand('combat.curve.reset', projectText, 'curveReset', options);
}

/** WP39-D：CLI 设置配对防守方分担比例。 */
export function setCombatShareCommand(projectText, options = {}) {
  return runMutationCommand('combat.share', projectText, 'shareSet', options);
}

export function undoCombatCommand(projectText, options = {}) {
  return runMutationCommand('combat.undo', projectText, 'undo', options);
}

export function redoCombatCommand(projectText, options = {}) {
  return runMutationCommand('combat.redo', projectText, 'redo', options);
}

const BATCH_ACTION_ALIASES = Object.freeze({
  create: 'create',
  append: 'appendAttack',
  appendAttack: 'appendAttack',
  'move-endpoint': 'moveEndpoint',
  moveEndpoint: 'moveEndpoint',
  bake: 'bake',
  'clear-bake': 'clearBake',
  clearBake: 'clearBake',
  'curve.set': 'curveSet',
  curveSet: 'curveSet',
  'curve.reset': 'curveReset',
  curveReset: 'curveReset',
  'share.set': 'shareSet',
  shareSet: 'shareSet',
  undo: 'undo',
  redo: 'redo',
});

/**
 * WP48：跨多条 combat 子命令的单次文件事务（一次导入、同一内存 host 顺序执行、全成功才导出并验重导入一次）。
 * 任意一步失败立即中止，绝不返回 documentText（CLI 层因此绝不写盘，输入文件保持原样）。
 * operations: Array<{ action: 'curve.set'|'curve.reset'|'share.set'|..., options?: {...}, ...params }>
 */
export function applyCombatBatchCommand(projectText, operations, options = {}) {
  const command = 'combat.batch';
  if (!Array.isArray(operations) || operations.length === 0) {
    return errorCliResult(command, failure('batch', 'BATCH_OPS_REQUIRED', 'batch 需要非空 operations 数组'));
  }
  let player;
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      const code = imported.imported?.code || 'PROJECT_IMPORT_FAILED';
      return errorCliResult(command, failure('batch', code, imported.imported?.error || '工程导入失败'));
    }
    player = imported.player;
  } catch (error) {
    return errorCliResult(command, failure('batch', error.code || 'PROJECT_IMPORT_FAILED', error.message));
  }

  const receipts = [];
  for (let index = 0; index < operations.length; index += 1) {
    const raw = operations[index];
    const spec = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawAction = String(spec.action || spec.op || '');
    const action = BATCH_ACTION_ALIASES[rawAction] || rawAction;
    const inlineOpts = { ...spec };
    delete inlineOpts.action;
    delete inlineOpts.op;
    const opOptions = { ...inlineOpts, ...(spec.options && typeof spec.options === 'object' ? spec.options : {}) };
    const mutation = applyMutationOnHost(player, action, opOptions);
    if (!mutation.ok) {
      const fail = failure('batch', mutation.code || 'BATCH_OP_FAILED', mutation.message || `第 ${index + 1} 步失败`, {
        failedIndex: index,
        failedAction: rawAction || null,
        completedCount: index,
        totalCount: operations.length,
        atomicAborted: true,
        writtenToDisk: false,
      });
      return errorCliResult(command, fail);
    }
    const { bake, ...summary } = mutation;
    receipts.push({ index, action: rawAction, ok: true, edgeId: summary.edgeId || opOptions.edgeId || null, receipt: summary });
  }

  let documentText;
  try {
    const documentObject = player.exportProjectDocument({ name: options.projectName });
    documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  } catch (error) {
    return errorCliResult(command, failure('batch', 'PROJECT_EXPORT_FAILED', error.message, { atomicAborted: true, writtenToDisk: false }));
  }
  try {
    const verify = createHeadlessCutPlayer(documentText);
    if (!verify.imported?.ok) {
      return errorCliResult(command, failure('batch', 'APPLIED_DOCUMENT_REIMPORT_FAILED', verify.imported?.error || '导出工程无法重新导入', { atomicAborted: true, writtenToDisk: false }));
    }
  } catch (error) {
    return errorCliResult(command, failure('batch', 'APPLIED_DOCUMENT_VERIFY_THREW', error.message, { atomicAborted: true, writtenToDisk: false }));
  }

  return okCliResult(command, {
    count: operations.length,
    appliedCount: receipts.length,
    atomic: true,
    results: receipts,
    documentText,
  }, `${command} ok`);
}

export function combatMutationHelp() {
  return [
    '变更命令（均需 -o <out.voxel.json> 或 --in-place，默认不覆盖输入）：',
    '  node cli.mjs combat create <project> --attack-track A --defense-track B',
    '      --attack-type thrust_step --defense-type parry_kick --contact 3.2',
    '      [--distance 1.6] [--attack-duration 5] [--defense-duration 8] [-o out.json] [--json]',
    '  node cli.mjs combat append <project> --defense-node <id> --attack-track A',
    '      --attack-type thrust_step [--contact 5.6] [-o out.json] [--json]',
    '  node cli.mjs combat move-endpoint <project> --edge <id> --role <attack|defense>',
    '      --to-track C [-o out.json] [--json]',
    '  node cli.mjs combat bake <project> --edge <id> [-o out.json] [--json]',
    '  node cli.mjs combat clear-bake <project> --edge <id> [-o out.json] [--json]',
    '  node cli.mjs combat curve get <project> --edge <id> [--json]',
    '  node cli.mjs combat curve set <project> --edge <id> --direction <approach|separate> --speed <m/s>',
    '      [--before <秒>] [--after <秒>] [--defense-share 0..1] [-o out.json] [--json]',
    '  node cli.mjs combat curve set <project> --edge <id> [--approach-speed <m/s>] [--separate-speed <m/s>]',
    '      （WP43-4 双轴：相近/相离同时写入同一条距离曲线，互不覆盖；[--before][--after] 可选）',
    '      [--approach-envelope --approach-speed <m/s> [--speed-cap <m/s>] [--peak-frac <0.25..0.75>] [--max-peak-delta <m>]]',
    '      （WP47 四键包络：须带 --approach-speed > 0；默认 speedCap=2.5、peakFrac=0.5、maxPeakDelta=1.1）',
    '  node cli.mjs combat curve reset <project> --edge <id> [-o out.json] [--json]',
    '  node cli.mjs combat share <project> --edge <id> --defense-share <0..1> [-o out.json] [--json]',
    '  node cli.mjs combat undo <project> [-o out.json] [--json]',
    '  node cli.mjs combat redo <project> [-o out.json] [--json]',
    '  node cli.mjs combat batch <project> <ops.json> [-o out.json] [--json]',
    '      （WP48 多步单事务：ops.json 为数组或 {operations:[...]}，元素形如 {"action":"curve.set","edge":"<id>","direction":"approach","approachSpeed":1.2,"approachEnvelope":true}；',
    '        一次导入同一内存 host 顺序执行，全部成功且重导入通过才一次写出 -o 文件；任一步失败立即中止，绝不写目标文件）',
    '',
    '撤销说明：W10 变更会把实体级逆操作日志写入工程 sidecar.w11CommandJournal；',
    '因此 undo/redo 可在不同一次性 CLI 进程或同一 project serve 长会话中执行。',
    '单条变更可在 undo/redo 中逐步回退；跨多条 combat 变更的单次文件原子提交用 combat batch（任一步失败零落盘）。',
  ].join('\n');
}
