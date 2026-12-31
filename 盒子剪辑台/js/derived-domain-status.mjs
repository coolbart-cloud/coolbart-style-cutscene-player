/**
 * WP14-A：派生域状态模型（浏览器/Node 共用，只读纯函数）。
 *
 * 目的：把 WP13-A 的派生依赖图事实表从“拓扑登记”推进到“可回答每个域当前是否一致”：
 *   - 持久化派生快照（当前仅 w10-bake）：基于既有 W10 诊断报告 current / stale / blocked；
 *   - live projection（camera-coverage / camera-schedule）：在没有持久化快照指纹的前提下，
 *     做结构与源引用一致性检查，输出 current / stale / blocked / not-applicable；
 *   - 作者数据 / 命令真源 / 实时编译：明确 not-applicable，不伪装成过期快照；
 *   - 不写 host、不执行修复或重算、不新增第二份派生事实表。
 *
 * 复用：
 *   - DEFAULT_DERIVED_DEPENDENCY_GRAPH / DERIVED_NODE_KINDS（依赖图事实表）
 *   - inspectW10DerivedArtifacts（W10 现存诊断）
 *
 * 约束：浏览器安全，不 import node:* / ../lib/ / DOM。
 */

import {
  DEFAULT_DERIVED_DEPENDENCY_GRAPH,
  DERIVED_NODE_KINDS,
} from './derived-dependency-graph.mjs?v=202612292140';
import { inspectW10DerivedArtifacts } from './w10-derived-status.mjs?v=202612292140';

export const DERIVED_DOMAIN_STATUS_SCHEMA = 'voxel.derived-domain-status/v1';
export const DERIVED_DOMAIN_STATUS_VALUES = Object.freeze([
  'current',
  'stale',
  'not-applicable',
  'blocked',
]);

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function cameraNodesOf(host) {
  if (Array.isArray(host?.cameraTrack?.nodes)) return host.cameraTrack.nodes;
  if (Array.isArray(host?.cameraNodes)) return host.cameraNodes;
  return [];
}

function collectActionNodes(host) {
  const out = [];
  for (const track of asList(host?.tracks)) {
    for (const node of asList(track?.nodes)) out.push(node);
  }
  return out;
}

function collectActionIds(host) {
  return new Set(collectActionNodes(host).map((node) => String(node?.id ?? '')).filter(Boolean));
}

function collectCameraIds(host) {
  return new Set(cameraNodesOf(host).map((node) => String(node?.id ?? '')).filter(Boolean));
}

function collectGroupConvergeIds(host) {
  const ids = new Set();
  for (const node of cameraNodesOf(host)) {
    if (!node || node.type !== 'group') continue;
    const id = node.convergeId ?? node.id ?? null;
    if (id != null && String(id)) ids.add(String(id));
  }
  return ids;
}

function makeIssue(cameraId, code, status, detail = null) {
  return {
    objectId: cameraId == null ? null : String(cameraId),
    code,
    status,
    ...(detail ? { detail } : {}),
  };
}

function statusFromIssues(issues, consistentCount, currentReason) {
  const blocked = issues.filter((item) => item.status === 'blocked').length;
  const stale = issues.filter((item) => item.status === 'stale').length;
  const status = blocked > 0 ? 'blocked' : (stale > 0 ? 'stale' : 'current');
  const firstIssue = issues[0] || null;
  return {
    status,
    reason: status === 'current' ? currentReason : (firstIssue?.code || status),
    counts: {
      consistent: consistentCount,
      stale,
      blocked,
    },
    issues,
  };
}

function inspectCoverageDomain(host) {
  const owned = cameraNodesOf(host).filter((node) => node && (node.w9CoverageKey || node.w9Coverage));
  if (!owned.length) {
    return {
      status: 'not-applicable',
      reason: 'no-coverage-cameras',
      freshness: 'live-consistency',
      checked: true,
      counts: { owned: 0, consistent: 0, stale: 0, blocked: 0 },
      issues: [],
    };
  }
  const actionIds = collectActionIds(host);
  const issues = [];
  let consistent = 0;
  for (const node of owned) {
    const cameraId = node.id != null ? String(node.id) : null;
    const payload = node.w9Coverage && typeof node.w9Coverage === 'object' ? node.w9Coverage : null;
    const key = node.w9CoverageKey || payload?.key || payload?.coverageKey || null;
    if (!key) {
      issues.push(makeIssue(cameraId, 'coverage-key-missing', 'blocked'));
      continue;
    }
    if (payload && payload.key && node.w9CoverageKey && String(payload.key) !== String(node.w9CoverageKey)) {
      issues.push(makeIssue(cameraId, 'coverage-key-mismatch', 'blocked', {
        storedKey: String(node.w9CoverageKey),
        payloadKey: String(payload.key),
      }));
      continue;
    }
    const anchorId = payload?.actionId ?? payload?.anchorActionId ?? node.copyOf ?? null;
    if (anchorId == null || anchorId === '') {
      issues.push(makeIssue(cameraId, 'coverage-anchor-unresolved', 'blocked'));
      continue;
    }
    if (!actionIds.has(String(anchorId))) {
      issues.push(makeIssue(cameraId, 'coverage-anchor-missing', 'stale', { anchorId: String(anchorId) }));
      continue;
    }
    if (node.copyOf && payload?.actionId && String(node.copyOf) !== String(payload.actionId)) {
      issues.push(makeIssue(cameraId, 'coverage-anchor-mismatch', 'stale', {
        copyOf: String(node.copyOf),
        payloadActionId: String(payload.actionId),
      }));
      continue;
    }
    const payloadConverge = payload?.convergeId ?? null;
    if (payloadConverge != null && node.convergeId != null
      && String(payloadConverge) !== String(node.convergeId)) {
      issues.push(makeIssue(cameraId, 'coverage-converge-mismatch', 'stale', {
        payloadConvergeId: String(payloadConverge),
        nodeConvergeId: String(node.convergeId),
      }));
      continue;
    }
    consistent += 1;
  }
  const checked = statusFromIssues(issues, consistent, 'coverage-live-consistency-ok');
  return {
    ...checked,
    freshness: 'live-consistency',
    checked: true,
    counts: { owned: owned.length, ...checked.counts },
  };
}

function inspectScheduleDomain(host) {
  const cameras = cameraNodesOf(host).filter((node) => node
    && (node.seqStepKey || node.recipePlacementKey || node.recipeSourceKey));
  const actions = collectActionNodes(host);
  const walks = actions.filter((node) => node
    && node.type === 'walk'
    && (node.walkConvergeId || node.walkTargetCutId || node.walkTargetKey || node.walkIdemKey));
  const owned = [...cameras, ...walks];
  if (!owned.length) {
    return {
      status: 'not-applicable',
      reason: 'no-schedule-cameras',
      freshness: 'live-consistency',
      checked: true,
      counts: { owned: 0, consistent: 0, stale: 0, blocked: 0 },
      issues: [],
    };
  }
  const actionIds = collectActionIds(host);
  const cameraIds = collectCameraIds(host);
  const groupConvergeIds = collectGroupConvergeIds(host);
  const issues = [];
  let consistent = 0;

  for (const node of cameras) {
    const cameraId = node.id != null ? String(node.id) : null;
    const key = node.seqStepKey || node.recipePlacementKey || node.recipeSourceKey || null;
    if (!key) {
      issues.push(makeIssue(cameraId, 'schedule-key-missing', 'blocked'));
      continue;
    }
    if (node.copyOf != null && node.copyOf !== '' && !actionIds.has(String(node.copyOf))) {
      issues.push(makeIssue(cameraId, 'schedule-anchor-missing', 'stale', { anchorId: String(node.copyOf) }));
      continue;
    }
    if (node.convergeId != null && node.convergeId !== ''
      && !groupConvergeIds.has(String(node.convergeId))) {
      issues.push(makeIssue(cameraId, 'schedule-converge-missing', 'stale', {
        convergeId: String(node.convergeId),
      }));
      continue;
    }
    consistent += 1;
  }

  for (const walk of walks) {
    const objectId = walk.id != null ? String(walk.id) : null;
    const convergeId = walk.walkConvergeId ?? walk.convergeId ?? null;
    if (convergeId == null || convergeId === '') {
      issues.push(makeIssue(objectId, 'schedule-walk-converge-missing', 'blocked'));
      continue;
    }
    if (!groupConvergeIds.has(String(convergeId))) {
      issues.push(makeIssue(objectId, 'schedule-converge-missing', 'stale', {
        convergeId: String(convergeId),
      }));
      continue;
    }
    if (walk.walkTargetCutId != null && walk.walkTargetCutId !== ''
      && !cameraIds.has(String(walk.walkTargetCutId))) {
      issues.push(makeIssue(objectId, 'schedule-walk-target-missing', 'stale', {
        targetCutId: String(walk.walkTargetCutId),
      }));
      continue;
    }
    consistent += 1;
  }

  const checked = statusFromIssues(issues, consistent, 'schedule-live-consistency-ok');
  return {
    ...checked,
    freshness: 'live-consistency',
    checked: true,
    counts: { owned: owned.length, ...checked.counts },
  };
}

function inspectW10Domain(host) {
  // inspectW10DerivedArtifacts 内部 getCombatState 会在缺省时挂空 _w10Combat；
  // 为了保持本模块“只读不改 host”的契约，没有既往状态时直接答 not-applicable。
  if (!host || !host._w10Combat || typeof host._w10Combat !== 'object') {
    return {
      status: 'not-applicable',
      reason: 'no-w10-combat-state',
      freshness: 'persisted-snapshot-check',
      checked: true,
      counts: { edges: 0, baked: 0, current: 0, stale: 0, invalid: 0, missingEndpoints: 0 },
      issues: [],
    };
  }
  const inspected = inspectW10DerivedArtifacts(host);
  const summary = inspected.summary || {};
  const counts = {
    edges: summary.edges || 0,
    baked: summary.baked || 0,
    current: summary.current || 0,
    stale: summary.stale || 0,
    invalid: summary.invalid || 0,
    missingEndpoints: summary.missingEndpoints || 0,
  };
  if (!counts.edges) {
    return {
      status: 'not-applicable',
      reason: 'no-w10-edges',
      freshness: 'persisted-snapshot-check',
      checked: true,
      counts,
      issues: [],
    };
  }
  const issues = [];
  for (const bake of inspected.edges || []) {
    if (bake.status === 'none') continue;
    if (bake.reason === 'bake-invalid') {
      issues.push(makeIssue(bake.edgeId, 'w10-bake-invalid', 'blocked'));
    } else if (bake.reason === 'endpoint-missing') {
      issues.push(makeIssue(bake.edgeId, 'w10-endpoints-missing', 'blocked'));
    } else if (bake.status === 'stale' || bake.reason === 'fingerprint-mismatch' || bake.reason === 'fingerprint-missing') {
      issues.push(makeIssue(bake.edgeId, 'w10-bake-stale', 'stale'));
    }
  }
  if (!counts.baked && !issues.length) {
    return {
      status: 'not-applicable',
      reason: 'w10-no-bake-snapshots',
      freshness: 'persisted-snapshot-check',
      checked: true,
      counts,
      issues: [],
    };
  }
  const checked = statusFromIssues(issues, counts.current, 'w10-bake-current');
  return {
    ...checked,
    freshness: 'persisted-snapshot-check',
    checked: true,
    counts: {
      ...counts,
      consistent: counts.current,
      stale: counts.stale,
      blocked: issues.filter((item) => item.status === 'blocked').length,
      owned: counts.baked,
    },
  };
}

function classifyNotApplicable(node) {
  const reason = node.notProviderReason || (() => {
    switch (node.kind) {
      case DERIVED_NODE_KINDS.SOURCE_AGGREGATE: return 'change-source';
      case DERIVED_NODE_KINDS.COMMAND_SOURCE: return 'command-source';
      case DERIVED_NODE_KINDS.LIVE_COMPUTATION:
      case DERIVED_NODE_KINDS.LIVE_PROJECTION: return 'live-computation';
      case DERIVED_NODE_KINDS.AUTHORING_DATA: return 'authoring-data';
      case DERIVED_NODE_KINDS.COMMAND_OUTPUT: return 'command-output';
      default: return 'no-provider';
    }
  })();
  return {
    status: 'not-applicable',
    reason,
    freshness: 'not-applicable',
    checked: false,
    counts: { owned: 0, consistent: 0, stale: 0, blocked: 0 },
    issues: [],
  };
}

function statusForNode(node, host) {
  if (node.id === 'camera-coverage') return inspectCoverageDomain(host);
  if (node.id === 'camera-schedule') return inspectScheduleDomain(host);
  if (node.id === 'w10-bake') return inspectW10Domain(host);
  return classifyNotApplicable(node);
}

/**
 * 派生域当前状态快照（只读）。host 可为 CutPlayer/headless 宿主或普通对象。
 * options.graph 可传入自定义图（须为 createDerivedDependencyGraph 产物或节点数组）。
 */
export function deriveDerivedDomainStatuses(host, options = {}) {
  const graph = options.graph && options.graph.schema === 'voxel.derived-dependency-graph/v1' && options.graph.byId
    ? options.graph
    : DEFAULT_DERIVED_DEPENDENCY_GRAPH;
  if (!host || typeof host !== 'object') {
    return {
      schema: DERIVED_DOMAIN_STATUS_SCHEMA,
      graphSchema: graph.schema,
      ok: false,
      code: 'host-required',
      domains: [],
      summary: {
        total: 0, current: 0, stale: 0, notApplicable: 0, blocked: 0, needsAttention: 0,
      },
    };
  }
  const domains = graph.order.map((nodeId) => {
    const node = graph.byId[nodeId];
    const detail = statusForNode(node, host);
    return {
      nodeId: node.id,
      title: node.title,
      kind: node.kind,
      aggregate: node.aggregate,
      providerId: node.providerId,
      providerMode: node.providerMode,
      ...detail,
    };
  });
  const count = (status) => domains.filter((item) => item.status === status).length;
  const summary = {
    total: domains.length,
    current: count('current'),
    stale: count('stale'),
    notApplicable: count('not-applicable'),
    blocked: count('blocked'),
    needsAttention: count('stale') + count('blocked'),
  };
  return {
    schema: DERIVED_DOMAIN_STATUS_SCHEMA,
    graphSchema: graph.schema,
    ok: true,
    domains,
    summary,
  };
}

export function findDerivedDomainStatus(statuses, nodeId) {
  if (!statuses || !Array.isArray(statuses.domains)) return null;
  return statuses.domains.find((item) => item.nodeId === nodeId) || null;
}