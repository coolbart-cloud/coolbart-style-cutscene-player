/**
 * W11 WP08-C：W10 combat 的 Node/CLI 适配层。
 *
 * 职责边界：
 * - 工程导入/导出/重导入校验、CLI JSON envelope；
 * - edge 寻址（edgeId 或 attack/defense 节点对）；
 * - 真正的接触派生、时间反推、重叠校验、历史与缓存失效全部复用
 *   js/combat-pair-service.mjs，禁止在 CLI 再写一套对齐公式。
 *
 * project serve 长会话直接调用 *ForHost()，一次性 CLI 调用 *Command()，
 * 两条入口共享同一 host 操作结果。
 */

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  alignCombatEdgeContact,
  getCombatState,
  preflightCombatEdge,
} from '../js/combat-pair-service.mjs?v=202612292140';
import { collectCombatOffsetsAtTime } from '../js/combat-playback.mjs?v=202612292140';

export const COMBAT_EDGES_SCHEMA = 'voxel.cli-w11-combat-edges/v1';
export const COMBAT_ALIGN_SCHEMA = 'voxel.cli-w11-combat-align/v1';
export const COMBAT_CLI_SCHEMA = 'voxel.cli-w11-combat-result/v1';

function okResult(command, data = {}, human = '') {
  const result = {
    ok: true,
    schema: COMBAT_CLI_SCHEMA,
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

function errorResult(command, code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: COMBAT_CLI_SCHEMA,
    command,
    applied: false,
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

function summarizeEdge(edge) {
  if (!edge) return null;
  const meta = edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {};
  const rawShare = Number(meta.defenseShare);
  const keys = Array.isArray(edge.distanceKeys)
    ? edge.distanceKeys.map((k) => ({ dt: Number(k.dt), distance: Number(k.distance) })).filter((k) => Number.isFinite(k.dt) && Number.isFinite(k.distance))
    : [];
  return {
    id: edge.id,
    attackNodeId: edge.attackNodeId,
    defenseNodeId: edge.defenseNodeId,
    attackContactAt: edge.attackContactAt ?? null,
    defenseContactAt: edge.defenseContactAt ?? null,
    hasBake: Boolean(edge.bake),
    // WP39-D：CLI edges 摘要与变更收据同口径透出 share / keys / mode。
    share: Number.isFinite(rawShare) ? Math.max(0, Math.min(1, rawShare)) : null,
    keys,
    keyCount: keys.length,
    mode: edge.engagementMode || null,
    distance: Number.isFinite(Number(edge.distance)) ? Number(edge.distance) : null,
    distancePreset: edge.distancePreset || null,
  };
}

function importProject(projectText, command) {
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      return {
        error: errorResult(
          command,
          imported.imported?.code || 'PROJECT_IMPORT_FAILED',
          imported.imported?.error || '工程导入失败',
          { importResult: imported.imported },
        ),
      };
    }
    return { player: imported.player };
  } catch (error) {
    return {
      error: errorResult(command, error.code || 'PROJECT_IMPORT_FAILED', error.message, {
        importResult: error.importResult || null,
      }),
    };
  }
}

export function listCombatEdgesForHost(host) {
  const state = getCombatState(host);
  return {
    schema: COMBAT_EDGES_SCHEMA,
    edges: (state.edges || []).map(summarizeEdge),
  };
}

function resolveEdgeId(host, options = {}) {
  if (options.edgeId) return { edgeId: String(options.edgeId) };

  const attackNodeId = options.attackNodeId ? String(options.attackNodeId) : null;
  const defenseNodeId = options.defenseNodeId ? String(options.defenseNodeId) : null;
  if (!attackNodeId || !defenseNodeId) {
    return { error: 'edge-id-or-node-pair-required' };
  }

  const edges = getCombatState(host).edges || [];
  const matches = edges.filter((edge) =>
    edge.attackNodeId === attackNodeId && edge.defenseNodeId === defenseNodeId);
  if (matches.length === 0) return { error: 'w10-edge-not-found' };
  if (matches.length > 1) return { error: 'ambiguous-w10-edge', count: matches.length };
  return { edgeId: matches[0].id };
}

/**
 * 在已打开 host 上执行显式对齐。不负责导出文本/落盘；serve 由会话层统一导出。
 */
export function alignCombatForHost(host, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };

  const role = options.role === 'attack' ? 'attack' : 'defense';
  if (options.role && options.role !== 'attack' && options.role !== 'defense') {
    return { ok: false, code: 'unsupported-align-role', role: options.role };
  }

  const resolved = resolveEdgeId(host, options);
  if (resolved.error) {
    return {
      ok: false,
      code: resolved.error,
      ...(resolved.count ? { count: resolved.count } : {}),
    };
  }

  const result = alignCombatEdgeContact(host, resolved.edgeId, { role });
  if (!result?.ok) {
    return {
      ok: false,
      code: result?.code || 'COMBAT_ALIGN_FAILED',
      role,
      edgeId: resolved.edgeId,
      detail: result || null,
    };
  }

  return {
    ok: true,
    applied: true,
    schema: COMBAT_ALIGN_SCHEMA,
    edgeId: resolved.edgeId,
    role: result.role || role,
    nodeId: result.movingNodeId || result.node?.id || null,
    previousTime: result.previousTime ?? null,
    nextTime: result.nextTime ?? result.node?.time ?? null,
    targetContactAt: result.targetContactAt ?? null,
    invalidatedBake: result.invalidatedBake === true,
    edge: summarizeEdge(result.edge),
  };
}

export function listCombatEdgesCommand(projectText) {
  const imported = importProject(projectText, 'combat.edges');
  if (imported.error) return imported.error;
  const data = listCombatEdgesForHost(imported.player);
  return okResult('combat.edges', data, `W10 edges: ${data.edges.length}`);
}

export function alignCombatCommand(projectText, options = {}) {
  const imported = importProject(projectText, 'combat.align');
  if (imported.error) return imported.error;

  const aligned = alignCombatForHost(imported.player, options);
  if (!aligned.ok) {
    return errorResult(
      'combat.align',
      aligned.code || 'COMBAT_ALIGN_FAILED',
      aligned.detail?.message || aligned.code || 'W10 接触对齐失败',
      {
        role: aligned.role || null,
        edgeId: aligned.edgeId || null,
        detail: aligned.detail || null,
      },
    );
  }

  const documentObject = imported.player.exportProjectDocument({ name: options.projectName });
  const documentText = `${JSON.stringify(documentObject, null, 2)}\n`;

  try {
    const reimport = createHeadlessCutPlayer(documentText);
    if (!reimport.imported?.ok) {
      return errorResult(
        'combat.align',
        'APPLIED_DOCUMENT_REIMPORT_FAILED',
        reimport.imported?.error || '导出工程无法重新导入',
        { alignment: aligned },
      );
    }
  } catch (error) {
    return errorResult('combat.align', 'APPLIED_DOCUMENT_VERIFY_THREW', error.message, {
      alignment: aligned,
    });
  }

  return okResult('combat.align', {
    ...aligned,
    documentText,
  }, `combat aligned: ${aligned.edgeId} ${aligned.role} -> ${aligned.nextTime}`);
}

export function preflightCombatForHost(host, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edges = getCombatState(host).edges || [];
  let edgeId = options.edgeId || null;
  if (!edgeId && !options.attackNodeId && !options.defenseNodeId) {
    if (edges.length === 1) edgeId = edges[0].id;
  } else {
    const resolved = resolveEdgeId(host, options);
    if (resolved.error) {
      return { ok: false, code: resolved.error, ...(resolved.count ? { count: resolved.count } : {}) };
    }
    edgeId = resolved.edgeId;
  }
  if (!edgeId) return { ok: false, code: edges.length ? 'edge-id-or-node-pair-required' : 'w10-edge-not-found' };
  return preflightCombatEdge(host, edgeId, {
    ...(options.time != null && Number.isFinite(Number(options.time)) ? { time: Number(options.time) } : {}),
    ...(options.useReplaySampler ? { useReplaySampler: true } : {}),
    // WP39-C：调用方注入回放同源采样器时透传（此前 CLI 层丢掉了 positionResolver）。
    ...(typeof options.positionResolver === 'function' ? { positionResolver: options.positionResolver } : {}),
  });
}

/** WP33：只读预览指定时刻或一段窗口内播放端实际消费的 W10 二次修正偏移（与 collectCombatOffsetsAtTime 同源）。 */
export function previewCombatForHost(host, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const allEdges = getCombatState(host).edges || [];
  let edgeId = null;
  if (options.edgeId || options.attackNodeId || options.defenseNodeId) {
    const resolved = resolveEdgeId(host, options);
    if (resolved.error) return { ok: false, code: resolved.error };
    edgeId = resolved.edgeId;
  } else if (allEdges.length === 1) {
    edgeId = allEdges[0].id;
  } else if (!allEdges.length) {
    return { ok: false, code: 'w10-edge-not-found', message: '当前工程没有 W10 配对关系（edges 为空）' };
  }
  const pf = edgeId ? preflightCombatEdge(host, edgeId, {
    time: options.time,
    ...(options.useReplaySampler ? { useReplaySampler: true } : {}),
    ...(typeof options.positionResolver === 'function' ? { positionResolver: options.positionResolver } : {}),
  }) : null;
  const contactT = Number(pf?.probeTime ?? 0);
  const tStart = options.startTime != null && Number.isFinite(Number(options.startTime))
    ? Number(options.startTime)
    : (options.time != null && Number.isFinite(Number(options.time)) ? Number(options.time) : contactT - 0.5);
  const tEnd = options.endTime != null && Number.isFinite(Number(options.endTime))
    ? Number(options.endTime)
    : (options.time != null && Number.isFinite(Number(options.time)) ? Number(options.time) : contactT + 1.5);
  const hz = options.sampleHz != null && Number(options.sampleHz) > 0 ? Math.min(60, Number(options.sampleHz)) : 4;
  const samples = [];
  if (options.time != null && tStart === tEnd) {
    const offs = collectCombatOffsetsAtTime(host, tStart);
    samples.push({ time: Number(tStart.toFixed(3)), offsets: Object.fromEntries([...offs.entries()].map(([k, v]) => [k, { x: Number(v.x.toFixed(4)), z: Number(v.z.toFixed(4)), edgeIds: v.edges || [] }])) });
  } else {
    const count = Math.min(120, Math.max(2, Math.round(Math.max(0, tEnd - tStart) * hz) + 1));
    for (let i = 0; i < count; i++) {
      const t = tStart + ((tEnd - tStart) * i) / (count - 1);
      const offs = collectCombatOffsetsAtTime(host, t);
      samples.push({ time: Number(t.toFixed(3)), offsets: Object.fromEntries([...offs.entries()].map(([k, v]) => [k, { x: Number(v.x.toFixed(4)), z: Number(v.z.toFixed(4)), edgeIds: v.edges || [] }])) });
    }
  }
  return {
    ok: true,
    edgeId: edgeId || null,
    window: { start: Number(tStart.toFixed(3)), end: Number(tEnd.toFixed(3)), sampleCount: samples.length },
    preflight: pf ? { status: pf.status, baseDistance: pf.baseDistance, desiredDistance: pf.desiredDistance, range: pf.range, maxCorrection: pf.maxCorrection, positionBasis: pf.positionBasis, secondary: pf.secondary } : null,
    samples,
  };
}

export function preflightCombatCommand(projectText, options = {}) {
  const imported = importProject(projectText, 'combat.preflight');
  if (imported.error) return imported.error;
  const data = preflightCombatForHost(imported.player, options);
  if (data.ok === false && data.code) {
    return errorResult('combat.preflight', data.code, 'W10 预检无法执行：' + data.code, { edgeId: options.edgeId || null });
  }
  return okResult('combat.preflight', { preflight: data }, `W10 preflight: ${data.edgeId} status=${data.status} base=${data.baseDistance}m`);
}

export function previewCombatCommand(projectText, options = {}) {
  const imported = importProject(projectText, 'combat.preview');
  if (imported.error) return imported.error;
  const data = previewCombatForHost(imported.player, options);
  if (!data.ok) return errorResult('combat.preview', data.code || 'COMBAT_PREVIEW_FAILED', data.message || data.code || 'W10 预览失败');
  return okResult('combat.preview', data, `W10 preview: ${data.window.sampleCount} samples, edge=${data.edgeId || 'all'}`);
}

export function combatCommandHelp() {
  return [
    '用法：',
    '  node cli.mjs combat edges <project.voxel.json> [--json]',
    '  node cli.mjs combat align <project.voxel.json> --edge <w10-edge-id> --role <attack|defense>',
    '      [-o <out.voxel.json> | --in-place] [--json]',
    '  node cli.mjs combat preflight <project.voxel.json> [--edge <id> | --attack-node <id> --defense-node <id>] [--time <秒>] [--json]',
    '  node cli.mjs combat preview <project.voxel.json> [--edge <id>] [--time <秒> | --start <秒> --end <秒>] [--sample-hz <频率>] [--json]',
    '',
    '也可用 --attack-node <id> --defense-node <id> 替代 --edge 唯一定位 W10 edge。',
    '说明：align 是显式接触对齐写操作；preflight / preview 是只读诊断（预检接触时刻站位与二次修正可达性、采样播放端实际偏移），不改文件。',
  ].join('\n');
}
