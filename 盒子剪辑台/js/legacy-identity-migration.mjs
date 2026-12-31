/**
 * W8DATA-01：旧工程稳定身份迁移规划。
 *
 * 边界：
 * - 只根据宏重建后的语义指纹、已有 convergeId、sidecar 记录和显式引用做只读诊断。
 * - 不使用易变运行时 id 作为跨保存主键；运行时 id 只用于定位当前内存节点。
 * - 多候选指纹、缺失父子证据、未匹配 sidecar 都只报告，不猜配、不删记录。
 * - 唯一组的 legacy-<hash> 提升可在 sidecar 合并后写入内存；只有用户显式保存后才落盘。
 */

import {
  actionFingerprint,
  cameraFingerprint,
  captionFingerprint,
} from './interchange/project-document.mjs?v=202612292140';

export const LEGACY_IDENTITY_MIGRATION_SCHEMA = 'voxel.legacy-identity-migration/v1';
export const LEGACY_CONVERGE_ID_PREFIX = 'legacy-';

const GROUP_TYPES = new Set(['group', 'converge']);
const DEFAULT_SPEAKER_SCOPES = new Set(['*', 'global']);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function isGroupNode(node) {
  return GROUP_TYPES.has(String(node?.type || '').toLowerCase());
}

function hasStableConvergeId(node) {
  return node?.convergeId !== undefined
    && node?.convergeId !== null
    && String(node.convergeId).trim() !== '';
}

function canonicalKey(value) {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * 64-bit 风格稳定字符串哈希（两个 32 位累加器）。
 * 不使用 node:crypto，保证浏览器、Node CLI 与测试得到同一个 id。
 */
function stableHash(text) {
  const input = String(text || '');
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part2}${part1}`;
}

export function legacyConvergeIdForFingerprint(fingerprintKey) {
  return `${LEGACY_CONVERGE_ID_PREFIX}${stableHash(fingerprintKey).slice(0, 16)}`;
}

function collectActionItems(host) {
  const items = [];
  for (const track of asArray(host?.tracks)) {
    for (const node of asArray(track?.nodes)) {
      if (!node || node.id == null) continue;
      items.push({
        channel: 'nodes',
        trackId: track.id,
        id: String(node.id),
        fingerprint: actionFingerprint(track.id, node),
        target: node,
      });
    }
  }
  return items;
}

function collectCameraItems(host) {
  return asArray(host?.cameraTrack?.nodes)
    .filter((node) => node && node.id != null)
    .map((node) => ({
      channel: 'cameraNodes',
      id: String(node.id),
      fingerprint: cameraFingerprint(node),
      target: node,
    }));
}

function collectCaptionItems(host) {
  return asArray(host?.subtitles)
    .filter((caption) => caption && (caption.id != null || captionFingerprint(caption)))
    .map((caption) => ({
      channel: 'captions',
      id: caption.id != null ? String(caption.id) : null,
      fingerprint: captionFingerprint(caption),
      target: caption,
    }));
}

function fingerprintKeyForItem(item) {
  return item.channel === 'captions'
    ? String(item.fingerprint || '')
    : canonicalKey(item.fingerprint);
}

function recordFingerprintKey(channel, record) {
  if (channel === 'captions') {
    return record?.fingerprint != null ? String(record.fingerprint) : '';
  }
  if (channel === 'cameraNodes') {
    return canonicalKey(cameraFingerprint(record?.fp || record || {}));
  }
  return canonicalKey(actionFingerprint(record?.fp?.trackId ?? record?.trackId, record?.fp || record || {}));
}

function recordId(channel, record) {
  if (!record || record.id == null) return null;
  return String(record.id);
}

function buildFingerprintIndex(items) {
  const byId = new Map();
  const byFp = new Map();
  for (const item of items) {
    if (item.id != null) byId.set(item.id, item);
    const key = fingerprintKeyForItem(item);
    if (!key) continue;
    if (!byFp.has(key)) byFp.set(key, []);
    byFp.get(key).push(item);
  }
  return { byId, byFp };
}

function matchSidecarChannel({ channel, records, items, fingerprintMatches, unmatchedSidecar, ambiguous }) {
  const { byId, byFp } = buildFingerprintIndex(items);
  const usedHostIds = new Set();
  const remaining = [];

  // 与 mergeSchedulingSidecar 相同：显式 id 是第一匹配线索；指纹冲突只报告，不在迁移规划里改配对。
  for (const record of records) {
    if (!record) continue;
    const id = recordId(channel, record);
    const idMatch = id != null ? byId.get(id) : null;
    if (idMatch) {
      usedHostIds.add(idMatch.id);
      const recordFpKey = recordFingerprintKey(channel, record);
      const hostFpKey = fingerprintKeyForItem(idMatch);
      const consistent = !recordFpKey || !hostFpKey || recordFpKey === hostFpKey;
      fingerprintMatches.push({
        channel,
        recordId: id,
        hostId: idMatch.id,
        matchBy: 'id',
        fingerprintConsistent: consistent,
      });
      if (!consistent) {
        ambiguous.push({
          code: 'SIDECAR_ID_FINGERPRINT_MISMATCH',
          channel,
          recordId: id,
          hostId: idMatch.id,
          message: 'sidecar id 命中但语义指纹不一致；保留 id 合并结果并标记人工复核。',
        });
      }
      continue;
    }
    remaining.push(record);
  }

  const recordsByFp = new Map();
  for (const record of remaining) {
    const key = recordFingerprintKey(channel, record);
    if (!key) {
      unmatchedSidecar.push({
        channel,
        recordId: recordId(channel, record),
        reason: 'missing-fingerprint',
      });
      continue;
    }
    if (!recordsByFp.has(key)) recordsByFp.set(key, []);
    recordsByFp.get(key).push(record);
  }

  for (const [fpKey, fpRecords] of recordsByFp) {
    const candidates = (byFp.get(fpKey) || []).filter((item) => !usedHostIds.has(item.id));
    if (candidates.length === 1 && fpRecords.length === 1) {
      const record = fpRecords[0];
      const host = candidates[0];
      usedHostIds.add(host.id);
      fingerprintMatches.push({
        channel,
        recordId: recordId(channel, record),
        hostId: host.id,
        matchBy: 'fingerprint',
        fingerprintKey: fpKey,
      });
      continue;
    }

    if (candidates.length > 1 || fpRecords.length > 1) {
      ambiguous.push({
        code: 'SIDECAR_FINGERPRINT_CARDINALITY_MISMATCH',
        channel,
        fingerprintKey: fpKey,
        recordIds: fpRecords.map((record) => recordId(channel, record)).filter(Boolean),
        hostIds: candidates.map((item) => item.id),
        message: '同一语义指纹存在多记录/多宿主候选；迁移规划不按数组顺序猜配。',
      });
    }

    for (const record of fpRecords) {
      unmatchedSidecar.push({
        channel,
        recordId: recordId(channel, record),
        fingerprintKey: fpKey,
        reason: candidates.length === 0 ? 'no-fingerprint-candidate' : 'ambiguous-fingerprint-cardinality',
      });
    }
  }
}

function collectParentRelationUnknown(host, doc, knownConvergeIds) {
  const references = new Map();

  const addReference = (scope, source) => {
    const id = String(scope || '').trim();
    if (!id || DEFAULT_SPEAKER_SCOPES.has(id) || knownConvergeIds.has(id)) return;
    if (!references.has(id)) {
      references.set(id, { convergeId: id, sources: [] });
    }
    references.get(id).sources.push(source);
  };

  for (const node of asArray(host?.cameraTrack?.nodes)) {
    if (node?.convergeId != null && String(node.convergeId).trim()) {
      addReference(node.convergeId, isGroupNode(node) ? 'camera-group' : 'camera-node');
    }
  }

  for (const track of asArray(host?.tracks)) {
    for (const node of asArray(track?.nodes)) {
      if (node?.convergeId != null) addReference(node.convergeId, 'action-node');
      if (node?.walkConvergeId != null) addReference(node.walkConvergeId, 'walk-converge');
    }
  }

  const speakerScopes = doc?.state?.speakerMaps?.byConvergence;
  if (speakerScopes && typeof speakerScopes === 'object') {
    for (const scope of Object.keys(speakerScopes)) addReference(scope, 'speaker-map');
  }

  return Array.from(references.values()).map((item) => ({
    code: 'PARENT_CONVERGE_RELATION_UNRESOLVED',
    convergeId: item.convergeId,
    sources: Array.from(new Set(item.sources)),
    message: '该 converge 引用没有命中当前已恢复的根组；证据不足时不自动建立父子关系。',
  }));
}

/**
 * 生成旧工程身份迁移计划。本函数不修改 host/doc。
 *
 * @returns {object} voxel.legacy-identity-migration/v1 报告
 */
export function planLegacyIdentityMigration(host = {}, doc = null) {
  const cameraNodes = asArray(host?.cameraTrack?.nodes);
  const groups = cameraNodes.filter(isGroupNode);
  const existingConvergeIds = new Set(
    groups.filter(hasStableConvergeId).map((node) => String(node.convergeId).trim())
  );

  const promotions = [];
  const ambiguous = [];
  const groupsByFp = new Map();
  const proposedIds = new Map();

  for (const node of groups) {
    if (hasStableConvergeId(node)) continue;
    const fingerprint = cameraFingerprint(node);
    const fingerprintKey = canonicalKey(fingerprint);
    if (!groupsByFp.has(fingerprintKey)) groupsByFp.set(fingerprintKey, []);
    groupsByFp.get(fingerprintKey).push(node);
  }

  for (const [fingerprintKey, nodes] of groupsByFp) {
    if (nodes.length !== 1) {
      ambiguous.push({
        code: 'DUPLICATE_GROUP_FINGERPRINT',
        channel: 'cameraNodes',
        fingerprintKey,
        hostIds: nodes.map((node) => String(node.id)),
        message: '多个汇流组具有相同语义指纹；不生成同一个 convergeId，需显式作用域或人工区分。',
      });
      continue;
    }

    const node = nodes[0];
    const proposedConvergeId = legacyConvergeIdForFingerprint(fingerprintKey);
    if (proposedIds.has(proposedConvergeId) && proposedIds.get(proposedConvergeId) !== fingerprintKey) {
      ambiguous.push({
        code: 'LEGACY_ID_HASH_COLLISION',
        channel: 'cameraNodes',
        hostId: String(node.id),
        proposedConvergeId,
        message: '不同语义指纹生成了相同 legacy id；保留报告，不自动提升。',
      });
      continue;
    }
    proposedIds.set(proposedConvergeId, fingerprintKey);
    promotions.push({
      status: 'ready',
      source: 'unique-semantic-fingerprint',
      channel: 'cameraNodes',
      hostId: String(node.id),
      runtimeId: String(node.id),
      fingerprintKey,
      proposedConvergeId,
    });
  }

  const sidecar = doc?.sidecar && typeof doc.sidecar === 'object' ? doc.sidecar : {};
  const fingerprintMatches = [];
  const unmatchedSidecar = [];

  matchSidecarChannel({
    channel: 'nodes',
    records: asArray(sidecar.nodes),
    items: collectActionItems(host),
    fingerprintMatches,
    unmatchedSidecar,
    ambiguous,
  });
  matchSidecarChannel({
    channel: 'cameraNodes',
    records: asArray(sidecar.cameraNodes),
    items: collectCameraItems(host),
    fingerprintMatches,
    unmatchedSidecar,
    ambiguous,
  });
  matchSidecarChannel({
    channel: 'captions',
    records: asArray(sidecar.captions),
    items: collectCaptionItems(host),
    fingerprintMatches,
    unmatchedSidecar,
    ambiguous,
  });

  const parentRelationsUnknown = collectParentRelationUnknown(host, doc, existingConvergeIds);

  return {
    schema: LEGACY_IDENTITY_MIGRATION_SCHEMA,
    // W8DATA-01/V2-04：当前不升级 voxel.project 主版本；这里只登记只读迁移链与命名空间。
    migrationChain: Object.freeze([
      Object.freeze({
        fromVersion: 1,
        toVersion: 1,
        id: 'W8DATA-01-legacy-converge-report',
        phase: 'plan-before-sidecar-merge',
        metadataNamespace: 'voxel',
      }),
    ]),
    documentVersion: Number.isInteger(doc?.version) ? doc.version : 1,
    counts: {
      groupNodes: groups.length,
      stableGroups: existingConvergeIds.size,
      convergePromotions: promotions.length,
      fingerprintMatches: fingerprintMatches.length,
      ambiguous: ambiguous.length,
      unmatchedSidecar: unmatchedSidecar.length,
      parentRelationsUnknown: parentRelationsUnknown.length,
    },
    convergePromotions: promotions,
    fingerprintMatches,
    ambiguous,
    unmatchedSidecar,
    parentRelationsUnknown,
  };
}

/**
 * 将唯一语义指纹的 legacy id 写入当前内存组节点。
 * 必须在 sidecar 合并之后调用，避免提升 convergeId 改变合并前相机指纹。
 * 不覆盖已有 id，不处理 ambiguous 项。
 */
export function applyLegacyIdentityPromotions(host = {}, plan = null) {
  const nodes = asArray(host?.cameraTrack?.nodes);
  const byRuntimeId = new Map(nodes.map((node) => [String(node.id), node]));
  const applied = [];

  for (const promotion of asArray(plan?.convergePromotions)) {
    if (promotion?.status !== 'ready' || !promotion.proposedConvergeId) continue;
    const node = byRuntimeId.get(String(promotion.hostId));
    if (!node || !isGroupNode(node) || hasStableConvergeId(node)) continue;
    node.convergeId = String(promotion.proposedConvergeId);
    applied.push({
      hostId: String(node.id),
      convergeId: node.convergeId,
      source: promotion.source || 'unique-semantic-fingerprint',
    });
  }

  if (plan && typeof plan === 'object') {
    plan.appliedPromotions = applied;
    plan.phase = 'applied-in-memory-after-sidecar-merge';
  }
  return applied;
}
