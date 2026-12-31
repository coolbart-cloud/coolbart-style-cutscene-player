/**
 * W8-8a/W8-8b：剪辑台工程文档与调度 sidecar。
 *
 * 设计边界（第114轮工单）：
 * - 宏文本仍是作者时间线的人类可读真源；本模块只在其外增加版本化工程容器。
 * - W8-7 落在动作节点/字幕上、但宏序列化白名单尚未覆盖的调度字段，按稳定 id 进 sidecar。
 * - 不搬运整份 Three.js 场景，不复制 buildMacro 已持久化的节点字段（time/position/copyOf...）。
 * - 字幕宏行不持久化 id，因此字幕用「时间+时长+说话人+文本」指纹匹配；匹配不上只报告，不造幽灵节点。
 */

import { createProjectFormat } from './format-document.mjs?v=202612292140';
import {
  W9_TIMING_OVERRIDES_SCHEMA,
  normalizeTimingOverrides,
  applyCueLockMarkers,
} from '../timing-overrides.mjs?v=202612292140';
import {
  W10_COMBAT_SCHEMA,
  normalizeCombatState,
} from '../combat-interaction.mjs?v=202612292140';
import { sanitizeStoredPlayback } from '../playback-time-map.mjs?v=202612292140';
import {
  W11_COMMAND_JOURNAL_SCHEMA,
  hydrateCommandJournal,
  serializeCommandJournal,
} from '../durable-command-journal.mjs?v=202612292140';
import {
  W9_TIMING_BATCH_HISTORY_SCHEMA,
  hydrateTimingBatchHistory,
  serializeTimingBatchHistory,
} from '../timing-batch-transaction.mjs?v=202612292140';

export const PROJECT_DOCUMENT_SCHEMA = 'voxel.project/v1';
export const PROJECT_SIDECAR_SCHEMA = 'voxel.project-sidecar/v1';
export const PROJECT_FILE_EXT = '.voxel.json';

/** WP14-E：宏重应用字段级三方合并策略。drop-sidecar 保留 WP09-D 语义。 */
export const MACRO_MERGE_STRATEGIES = Object.freeze([
  'report-only',
  'ours',
  'theirs',
  'drop-sidecar',
]);
export const MACRO_MERGE_SCHEMA = 'voxel.macro-three-way-merge/v1';

export function normalizeMacroMergeStrategy(value) {
  return MACRO_MERGE_STRATEGIES.includes(value) ? value : 'report-only';
}

/** W8-7 事务写在动作节点上、但宏文本当前不往返的扩展字段。 */
export const SCHED_NODE_FIELDS = Object.freeze([
  'convergeId',
  'walkRole',
  'walkConvergeId',
  'walkTargetCutId',
  'walkTargetKey',
  'walkIdemKey',
  // W9-07：时长锁状态；duration 数值本身仍由宏 dur 往返。
  'durationLock',
  'timingLockedFields',
  // W11 WP-05：播放消费策略仅走 sidecar，不进宏文本；legacy/缺省不落盘。
  'playback',
]);

/**
 * W8-7b-seq / W8CLI-05 写在相机节点上的稳定身份与配方派生指纹。
 * 宏相机行当前不往返这些字段，由 sidecar 稀疏保存；time/lane/copyOf/recipe 仍走宏真源。
 */
export const SCHED_CAMERA_FIELDS = Object.freeze([
  'seqStepKey',
  'recipePlacementKey',
  'recipeSourceKey',
  'recipeStepIndex',
  'windowStartOriginal',
  'shotIntent',
  'manualOverride',
  'recipeSpecFingerprint',
  // W9-06：宏相机行不承载对白覆盖来源/幂等键，由工程 sidecar 稀疏保存。
  'w9CoverageKey',
  'w9Coverage',
  'sourceCueIds',
  'reactionToCueId',
]);

/** W8-3/W8-5 可能写在字幕上的对白扩展；speaker/text/time/duration 已由宏往返，不重复列入。 */
export const SCHED_CAPTION_FIELDS = Object.freeze([
  'dialogueId',
  'speakerId',
  'sourceCueIds',
  'shotPlanId',
  // W8-FIX1：时长来源与 SRT 序号也是对白调度语义的一部分；宏行只往返时长数值，
  // 不往返“显式 SRT / 解析默认 / 组窗口”等来源，缺了会让时间投影在重开后误判。
  'durationSource',
  'cueIndex',
  // W9-07：显式字幕时间锁；集合级人工值/绑定另存 sidecar.w9Timing。
  'manualLock',
  'lockedFields',
]);

function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

function timingNumbersEqual(a, b) {
  if (a == null || b == null) return true;
  return Math.abs(Number(a) - Number(b)) <= 1e-6;
}

/**
 * WP14-E：动作节点 time/duration 的字段级三方合并。
 *   base   = 上次宏投影留存签名（host._macroMergeBase / 显式 baseSidecar）
 *   ours   = 当前宿主（宏重应用前）人工状态，来自本次抽取的 sidecar 记录 timingSig
 *   theirs = 新宏投影（宏重建后的节点时序）
 *
 * 规则：
 *   - 仅 ours 改动、theirs 未动 → 自动保留 ours（人工时序不被无关宏重应用覆盖）；
 *   - theirs 改动（ours 未动）→ 是宏作者意图，仍按 WP09-D 进入冲突清单，由策略裁决；
 *   - ours 与 theirs 改成同一值 → 无冲突；
 *   - 两者改成不同值 → 字段级冲突，由 strategy 裁决（ours 才回写 ours 时序）。
 */
function evaluateActionTimingThreeWay({ baseTiming, ourTiming, theirTiming, target, strategy, nodeId, storedNodeId }) {
  const resolutions = [];
  const conflictFields = [];
  const autoMergedFields = [];
  for (const field of ['time', 'duration']) {
    const b = baseTiming?.[field];
    const o = ourTiming?.[field];
    const t = theirTiming?.[field];
    if (b == null || o == null || t == null) continue;
    const oursChanged = !timingNumbersEqual(o, b);
    const theirsChanged = !timingNumbersEqual(t, b);
    if (!oursChanged && !theirsChanged) continue;
    if (oursChanged && !theirsChanged) {
      if (strategy !== 'drop-sidecar') {
        target[field] = o;
        autoMergedFields.push(field);
        resolutions.push({
          schema: MACRO_MERGE_SCHEMA,
          kind: 'timing-field-auto-merge',
          nodeId,
          storedNodeId,
          field,
          base: b,
          ours: o,
          theirs: t,
          resolution: 'ours',
          auto: true,
          resolved: true,
        });
      }
      continue;
    }
    if (timingNumbersEqual(o, t)) {
      resolutions.push({
        schema: MACRO_MERGE_SCHEMA,
        kind: 'timing-field-same-change',
        nodeId,
        storedNodeId,
        field,
        base: b,
        ours: o,
        theirs: t,
        resolution: 'theirs',
        auto: true,
        resolved: true,
      });
      continue;
    }
    conflictFields.push(field);
    let resolution = 'unresolved';
    let resolved = false;
    let applied = false;
    if (strategy === 'ours') {
      target[field] = o;
      autoMergedFields.push(field);
      resolution = 'ours';
      resolved = true;
      applied = true;
    } else if (strategy === 'theirs') {
      resolution = 'theirs';
      resolved = true;
    } else if (strategy === 'drop-sidecar') {
      resolution = 'drop-sidecar';
      resolved = false;
    }
    resolutions.push({
      schema: MACRO_MERGE_SCHEMA,
      kind: 'timing-field-conflict',
      nodeId,
      storedNodeId,
      field,
      base: b,
      ours: o,
      theirs: t,
      resolution,
      auto: false,
      resolved,
      applied,
    });
  }
  return { resolutions, conflictFields, autoMergedFields };
}

function fingerprintValue(value) {
  if (Array.isArray(value)) return value.map(fingerprintValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = fingerprintValue(value[key]);
    return out;
  }
  if (typeof value === 'number') return round3(value);
  return value == null ? null : String(value);
}

function fingerprintKey(fp) {
  if (!fp || typeof fp !== 'object') return '';
  const normalized = fingerprintValue(fp);
  if (!normalized || Object.keys(normalized).length === 0) return '';
  return JSON.stringify(normalized);
}

/**
 * 动作节点在“无 nid 宏重建”后的语义指纹。
 * W8 自动 walk 的路径/时长/类型/所属轨在宏文本中往返；id 会重建，因此不能只靠 id。
 */
export function actionFingerprint(trackId, node = {}) {
  return fingerprintValue({
    trackId: trackId != null ? String(trackId) : (node.trackId ?? node.characterId ?? null),
    time: node.time,
    type: node.type,
    category: node.category,
    target: node.target,
    path: Array.isArray(node.path) ? node.path : null,
  });
}

/**
 * 相机节点语义指纹。序列步骤组的稳定业务身份是“根汇流组 + 起始时间窗 + 配对成员”，
 * 相机节点自身 id 不写宏，宏重建后必然变化；`lead/duration` 是可由成员顺序/默认时长推导的属性，
 * 不参与身份，避免序列化归一化后把同一步骤误判成新节点。
 */
/**
 * WP09-D：时序签名。身份指纹 actionFingerprint 刻意不含 duration（同一动作改时长
 * 仍是同一身份），但 playback 顿帧/W9 节奏/W10 接触都依赖窗口时长。sidecar 抽取时
 * 额外保存 time/duration，宏重应用后据此判断“宏时序是否被人类改动”。
 * 旧 sidecar 无此字段时不臆测，按“无漂移证据”处理（不误报）。
 */
export function timingSignature(node = {}) {
  const time = round3(node.time);
  const duration = round3(node.duration);
  if (time == null && duration == null) return null;
  return { time, duration };
}

export function cameraFingerprint(node = {}) {
  return fingerprintValue({
    time: node.time,
    type: node.type,
    lane: node.lane,
    subject: node.subject,
    over: node.over,
    group: node.group,
    recipe: node.recipe,
    convergeId: node.convergeId,
  });
}

function definedPick(source, fields) {
  const out = {};
  if (!source) return out;
  for (const key of fields) {
    if (source[key] !== undefined && source[key] !== null) out[key] = source[key];
  }
  return out;
}

/** 字幕指纹：宏往返后 id 会重建，但时间/时长/说话人/文本保持。 */
export function captionFingerprint(caption = {}) {
  return [
    round3(caption.time),
    round3(caption.duration),
    String(caption.speaker || ''),
    String(caption.text || ''),
  ].join('|');
}

function allCameraNodes(host) {
  return Array.isArray(host?.cameraTrack?.nodes) ? host.cameraTrack.nodes.filter(Boolean) : [];
}

function allCaptions(host) {
  return Array.isArray(host?.subtitles) ? host.subtitles.filter(Boolean) : [];
}

function findActionNode(host, nodeId) {
  const id = String(nodeId);
  for (const track of host?.tracks || []) {
    const node = (track.nodes || []).find((n) => n && String(n.id) === id);
    if (node) return { track, node };
  }
  return null;
}

function collectActionItems(host) {
  const items = [];
  for (const track of host?.tracks || []) {
    for (const node of track.nodes || []) {
      if (node && node.id != null) {
        items.push({ id: String(node.id), fp: actionFingerprint(track.id, node), target: node });
      }
    }
  }
  return items;
}

/**
 * W10 edge 引用的是动作节点 id。宏重建可能换 id，因此为每个被引用节点额外保存语义指纹。
 * 指纹只进 w10Combat 命名空间，不把所有动作节点膨胀成 sidecar 记录。
 */
function extractCombatSidecar(host, source) {
  const combat = normalizeCombatState(source || host?._w10Combat || {});
  if (!combat.edges.length && !combat.bridges.length) return null;

  const nodeFingerprints = {};
  const referencedIds = new Set();
  for (const edge of combat.edges) {
    referencedIds.add(edge.attackNodeId);
    referencedIds.add(edge.defenseNodeId);
  }
  for (const bridge of combat.bridges) {
    referencedIds.add(bridge.defenseNodeId);
    for (const id of bridge.attackNodeIds || []) referencedIds.add(id);
  }
  for (const id of referencedIds) {
    const found = findActionNode(host, id);
    if (found) nodeFingerprints[id] = actionFingerprint(found.track.id, found.node);
  }

  return {
    schema: W10_COMBAT_SCHEMA,
    bridges: combat.bridges,
    edges: combat.edges,
    nodeFingerprints,
  };
}

/**
 * 建立旧 W10 节点 id → 宏重建后节点 id 的映射。
 * 优先稳定 id；id 不存在时仅在指纹候选唯一时映射，避免把配对挂到同时间同动作的相邻节点。
 */
function resolveCombatNodeIds(combat, fingerprints, actionItems) {
  const byId = new Map(actionItems.map((item) => [item.id, item]));
  const byFp = new Map();
  for (const item of actionItems) {
    const key = fingerprintKey(item.fp);
    if (!key) continue;
    if (!byFp.has(key)) byFp.set(key, []);
    byFp.get(key).push(item);
  }

  const mapping = new Map();
  const missing = [];
  const ambiguous = [];
  const referencedIds = new Set();
  for (const edge of combat.edges) {
    referencedIds.add(edge.attackNodeId);
    referencedIds.add(edge.defenseNodeId);
  }
  for (const bridge of combat.bridges) {
    referencedIds.add(bridge.defenseNodeId);
    for (const id of bridge.attackNodeIds || []) referencedIds.add(id);
  }

  for (const oldId of referencedIds) {
    const id = String(oldId);
    if (byId.has(id)) {
      mapping.set(id, byId.get(id).id);
      continue;
    }
    const fp = fingerprints?.[id];
    const key = fp ? fingerprintKey(fp) : '';
    const candidates = key ? byFp.get(key) || [] : [];
    if (candidates.length === 1) {
      mapping.set(id, candidates[0].id);
    } else if (candidates.length > 1) {
      ambiguous.push(id);
    } else {
      missing.push(id);
    }
  }
  return { mapping, missing, ambiguous };
}

function remapCombatState(combat, mapping) {
  const remapId = (id) => mapping.get(String(id)) || null;
  const edges = [];
  for (const edge of combat.edges) {
    const attackNodeId = remapId(edge.attackNodeId);
    const defenseNodeId = remapId(edge.defenseNodeId);
    if (!attackNodeId || !defenseNodeId) continue;
    edges.push({
      ...edge,
      id: `w10-edge:${attackNodeId}:${defenseNodeId}`,
      bridgeId: edge.bridgeId ? `w10-bridge:${remapId(edge.defenseNodeId) || defenseNodeId}` : edge.bridgeId,
      attackNodeId,
      defenseNodeId,
    });
  }

  const bridges = [];
  for (const bridge of combat.bridges) {
    const defenseNodeId = remapId(bridge.defenseNodeId);
    const attackNodeIds = (bridge.attackNodeIds || []).map(remapId).filter(Boolean);
    if (!defenseNodeId || !attackNodeIds.length) continue;
    bridges.push({
      ...bridge,
      id: `w10-bridge:${defenseNodeId}`,
      defenseNodeId,
      attackNodeIds: [...new Set(attackNodeIds)],
    });
  }
  return normalizeCombatState({ bridges, edges });
}

/**
 * 从 CutPlayer/类 CutPlayer 状态抽取 sidecar。
 * 只抽非宏字段；没有任何扩展字段的节点不产生记录，保持 sidecar 稀疏。
 */
export function extractSchedulingSidecar(host, extra = {}) {
  const nodes = [];
  for (const track of host?.tracks || []) {
    for (const node of track.nodes || []) {
      const fields = definedPick(node, SCHED_NODE_FIELDS);
      if (fields.playback !== undefined) {
        // 落盘只保留非 legacy 的规范策略；非法值不写盘（读盘侧另有 warning 兜底）。
        const { policy, warning } = sanitizeStoredPlayback(fields.playback);
        if (warning || !policy || policy.mode === 'legacy') delete fields.playback;
        else fields.playback = policy;
      }
      if (Object.keys(fields).length > 0) {
        nodes.push({
          id: String(node.id),
          fp: actionFingerprint(track.id, node),
          timingSig: timingSignature(node),
          ...fields,
        });
      }
    }
  }

  const cameraNodes = [];
  for (const node of allCameraNodes(host)) {
    const fields = definedPick(node, SCHED_CAMERA_FIELDS);
    if (Object.keys(fields).length > 0) {
      cameraNodes.push({
        id: String(node.id),
        fp: cameraFingerprint(node),
        ...fields,
      });
    }
  }

  const captions = [];
  for (const caption of allCaptions(host)) {
    const fields = definedPick(caption, SCHED_CAPTION_FIELDS);
    if (Object.keys(fields).length > 0) {
      captions.push({
        id: caption.id != null ? String(caption.id) : null,
        fingerprint: captionFingerprint(caption),
        time: round3(caption.time),
        speaker: caption.speaker || '',
        text: caption.text || '',
        ...fields,
      });
    }
  }

  const w9TimingSource = extra.w9Timing || host?._w9TimingOverrides || null;
  const w9Timing = w9TimingSource ? normalizeTimingOverrides(w9TimingSource) : null;
  const hasW9Timing = Boolean(w9Timing && (
    Object.keys(w9Timing.cueLocks).length
    || Object.keys(w9Timing.nodeLocks).length
    || Object.keys(w9Timing.manualCueTimes).length
    || Object.keys(w9Timing.manualNodeDurations).length
  ));

  const w10Combat = extractCombatSidecar(host, extra.w10Combat);
  let w11CommandJournal = extra.w11CommandJournal !== undefined
    ? serializeCommandJournal(extra.w11CommandJournal)
    : serializeCommandJournal(host?._w11CommandJournal);

  const w9BatchJournal = extra.w9BatchJournal !== undefined
    ? serializeTimingBatchHistory(extra.w9BatchJournal)
    : serializeTimingBatchHistory(host?._w9TimingBatchHistory);
  if (w9BatchJournal) {
    w11CommandJournal = w11CommandJournal || {
      schema: W11_COMMAND_JOURNAL_SCHEMA,
      version: 1,
      aggregates: {},
    };
    w11CommandJournal.aggregates = {
      ...(w11CommandJournal.aggregates || {}),
      w9Batch: w9BatchJournal,
    };
  }

  return {
    schema: PROJECT_SIDECAR_SCHEMA,
    version: 1,
    nodes,
    ...(cameraNodes.length ? { cameraNodes } : {}),
    captions,
    ...(hasW9Timing ? { w9Timing } : {}),
    ...(w10Combat ? { w10Combat } : {}),
    ...(w11CommandJournal ? { w11CommandJournal } : {}),
    ...(extra.artifacts ? { artifacts: extra.artifacts } : {}),
  };
}

/**
 * W11 WP08-C2：宏抽屉重应用当前工程文本时，只保留节点播放策略。
 *
 * 不直接复用完整 extractSchedulingSidecar()：宏重解析本身已经重建宏内字段，
 * 且 W9 锁、W10 edge、字幕等领域状态是否跨“手动改宏”保留需要各自的冲突语义；
 * 本入口只承诺 playback 这一“宏语法不承载的播放消费 sidecar”按 id/指纹合并。
 */
export function extractPlaybackSidecar(host) {
  const full = extractSchedulingSidecar(host);
  return {
    schema: PROJECT_SIDECAR_SCHEMA,
    version: 1,
    nodes: (full.nodes || [])
      .filter((record) => record.playback !== undefined)
      .map((record) => ({
        id: record.id,
        fp: record.fp,
        timingSig: record.timingSig || null,
        playback: record.playback,
      })),
  };
}

function assignDefined(target, record, fields) {
  let changed = 0;
  for (const key of fields) {
    if (record[key] !== undefined && record[key] !== null) {
      target[key] = Array.isArray(record[key])
        ? JSON.parse(JSON.stringify(record[key]))
        : record[key];
      changed++;
    }
  }
  return changed;
}

/**
 * 先按稳定 id 合并；宏重建导致 id 全变时，再按语义指纹分组顺序配对。
 * 同指纹候选数与剩余记录数不一致时不猜测，全部记为缺失/歧义，避免把调度键挂到相邻镜头。
 */
function mergeFieldRecords({ records, items, fields, result, counters }) {
  const byId = new Map();
  const usedIds = new Set();
  const itemsByFp = new Map();
  for (const item of items) {
    byId.set(item.id, item);
    const key = fingerprintKey(item.fp);
    if (key) {
      if (!itemsByFp.has(key)) itemsByFp.set(key, []);
      itemsByFp.get(key).push(item);
    }
  }

  let assignedFields = 0;
  const unresolved = [];
  for (const record of records) {
    if (!record || record.id == null) continue;
    const id = String(record.id);
    const item = byId.get(id);
    if (item) {
      usedIds.add(id);
      const decision = counters.beforeAssign
        ? counters.beforeAssign({ record, item, matchBy: 'id' })
        : { skip: false };
      result[counters.total]++;
      result[counters.byId]++;
      if (decision?.skip) {
        counters.onSkipped?.({ record, item, matchBy: 'id', decision });
      } else {
        assignedFields += assignDefined(item.target, record, fields);
      }
      continue;
    }
    unresolved.push(record);
  }

  const recordsByFp = new Map();
  for (const record of unresolved) {
    // 旧版本 sidecar 可能存过后来被移出身份的字段（如 lead/duration）；
    // 统一过当前指纹选择器，避免新增/忽略身份字段造成旧工程无法重映射。
    const normalizedFp = counters.normalizeFingerprint && record.fp
      ? counters.normalizeFingerprint(record.fp)
      : record.fp;
    const key = fingerprintKey(normalizedFp);
    if (!key) {
      result[counters.missingIds].push(String(record.id));
      continue;
    }
    if (!recordsByFp.has(key)) recordsByFp.set(key, []);
    recordsByFp.get(key).push(record);
  }

  for (const [key, fpRecords] of recordsByFp) {
    const fpItems = (itemsByFp.get(key) || []).filter(item => !usedIds.has(item.id));
    if (fpItems.length === fpRecords.length) {
      fpRecords.forEach((record, index) => {
        const item = fpItems[index];
        usedIds.add(item.id);
        const decision = counters.beforeAssign
          ? counters.beforeAssign({ record, item, matchBy: 'fingerprint' })
          : { skip: false };
        result[counters.total]++;
        result[counters.byFp]++;
        if (decision?.skip) {
          counters.onSkipped?.({ record, item, matchBy: 'fingerprint', decision });
        } else {
          assignedFields += assignDefined(item.target, record, fields);
        }
      });
      continue;
    }

    result.warnings.push(counters.mismatchWarning);
    for (const record of fpRecords) {
      result[counters.missingIds].push(String(record.id));
      result[counters.missingFps].push(record.fp);
    }
  }

  return assignedFields;
}

/**
 * WP09-D：判断一个已匹配的动作节点，其宏时序/身份相对 sidecar 记录是否漂移。
 * 注意：身份指纹不含 duration，因此时长变化只体现在 timingChanges；
 * time/type/target/path 等变化会同时体现为身份指纹变化。旧记录缺 timingSig 时
 * 不根据 duration 臆测（宏文本始终往返 duration，旧 sidecar 本就不存该值）。
 */
function detectActionSchedulingDrift(record, item) {
  const timingChanges = [];
  const currentTiming = timingSignature(item.target);
  const storedTiming = record.timingSig && typeof record.timingSig === 'object'
    ? {
      time: round3(record.timingSig.time),
      duration: round3(record.timingSig.duration),
    }
    : null;

  if (storedTiming && currentTiming) {
    for (const field of ['time', 'duration']) {
      const a = storedTiming[field];
      const b = currentTiming[field];
      if (a != null && b != null && Math.abs(a - b) > 1e-6) timingChanges.push(field);
    }
  }

  let identityFingerprintChanged = false;
  if (record.fp) {
    const normalizedStored = actionFingerprint(record.fp.trackId, record.fp);
    identityFingerprintChanged = fingerprintKey(normalizedStored) !== fingerprintKey(item.fp);
  }

  return {
    timingChanges,
    identityFingerprintChanged,
    storedTiming,
    currentTiming,
    storedFingerprint: record.fp || null,
    currentFingerprint: item.fp || null,
  };
}

/**
 * 宏导入后按稳定 id / 字幕指纹合并 sidecar。
 * 返回诊断；缺失 id 不创建节点，避免与解析器生成的新 id 撞车。
 */
export function mergeSchedulingSidecar(host, sidecar, options = {}) {
  // WP14-E：策略显式四选一；report-only/drop-sidecar 保持 WP09-D 语义，
  // ours/theirs 只影响字段级冲突的裁决，不改变 sidecar 白名单结构与匹配规则。
  const strategy = normalizeMacroMergeStrategy(options.mergeStrategy || options.strategy || options.onConflict);
  const onConflict = strategy === 'drop-sidecar' ? 'drop-sidecar' : 'report-only';
  const reportConflicts = options.reportConflicts !== false;
  const result = {
    ok: true,
    schema: PROJECT_SIDECAR_SCHEMA,
    mergeStrategy: strategy,
    strategy,
    onConflict,
    conflicts: [],
    conflictCount: 0,
    fieldResolutions: [],
    droppedSidecarNodeIds: [],
    matchedNodes: 0,
    matchedNodesById: 0,
    matchedNodesByFingerprint: 0,
    matchedCameraNodes: 0,
    matchedCameraNodesById: 0,
    matchedCameraNodesByFingerprint: 0,
    matchedCaptions: 0,
    assignedFields: 0,
    missingNodeIds: [],
    missingNodeFingerprints: [],
    missingCameraNodeIds: [],
    missingCameraFingerprints: [],
    missingCaptionFingerprints: [],
    w9Timing: null,
    w9TimingCueLocksApplied: 0,
    w9BatchHistory: null,
    w10Combat: null,
    w10EdgesMatched: 0,
    w10BridgesMatched: 0,
    missingW10NodeIds: [],
    ambiguousW10NodeIds: [],
    w11CommandJournal: null,
    warnings: [],
  };
  if (!sidecar || typeof sidecar !== 'object') {
    result.ok = false;
    result.warnings.push('sidecar-missing');
    return result;
  }

  const actionItems = collectActionItems(host);

  // WP09-D：冲突附着索引（直接读原始 sidecar 命名空间的键，避免归一化把旧工程键丢弃）。
  const w9NodeIds = new Set();
  const rawW9 = sidecar.w9Timing && typeof sidecar.w9Timing === 'object' ? sidecar.w9Timing : null;
  for (const bagName of ['nodeLocks', 'manualNodeDurations']) {
    const bag = rawW9?.[bagName];
    if (bag && typeof bag === 'object') {
      for (const key of Object.keys(bag)) {
        if (bag[key] != null) w9NodeIds.add(String(key));
      }
    }
  }
  const rawW10Edges = sidecar.w10Combat && typeof sidecar.w10Combat === 'object'
    && Array.isArray(sidecar.w10Combat.edges) ? sidecar.w10Combat.edges : [];
  const w10EdgesByNode = new Map();
  const w10EdgeById = new Map();
  for (const edge of rawW10Edges) {
    if (!edge || edge.id == null) continue;
    const eid = String(edge.id);
    w10EdgeById.set(eid, edge);
    for (const nid of [edge.attackNodeId, edge.defenseNodeId]) {
      if (nid == null) continue;
      const key = String(nid);
      if (!w10EdgesByNode.has(key)) w10EdgesByNode.set(key, []);
      const list = w10EdgesByNode.get(key);
      if (!list.includes(eid)) list.push(eid);
    }
  }

  const baseSidecar = options.baseSidecar && typeof options.baseSidecar === 'object' ? options.baseSidecar : null;
  const baseActionById = new Map();
  const baseActionByFp = new Map();
  if (baseSidecar && Array.isArray(baseSidecar.nodes)) {
    for (const baseRecord of baseSidecar.nodes) {
      if (!baseRecord || baseRecord.id == null) continue;
      baseActionById.set(String(baseRecord.id), baseRecord);
      const baseKey = fingerprintKey(baseRecord.fp);
      if (baseKey && !baseActionByFp.has(baseKey)) baseActionByFp.set(baseKey, baseRecord);
    }
  }

  const evaluateActionPair = ({ record, item, matchBy }) => {
    const oldId = String(record.id);
    const trackId = item.fp?.trackId ?? item.target?.trackId ?? item.target?.characterId ?? null;
    const baseRecord = baseActionById.get(oldId)
      || baseActionByFp.get(fingerprintKey(record.fp))
      || null;
    const theirTiming = timingSignature(item.target);
    let threeWay = null;
    if (baseRecord && baseRecord.timingSig && record.timingSig && theirTiming) {
      threeWay = evaluateActionTimingThreeWay({
        baseTiming: baseRecord.timingSig,
        ourTiming: record.timingSig,
        theirTiming,
        target: item.target,
        strategy,
        nodeId: String(item.id),
        storedNodeId: oldId,
      });
      if (threeWay.resolutions.length) result.fieldResolutions.push(...threeWay.resolutions);
      if (threeWay.autoMergedFields.length) {
        item.fp = actionFingerprint(trackId, item.target);
      }
    }
    const drift = detectActionSchedulingDrift(record, item);
    const conflictFields = threeWay && threeWay.conflictFields.length
      ? threeWay.conflictFields
      : drift.timingChanges;
    const hasThreeWayConflict = Boolean(threeWay && threeWay.conflictFields.length);
    // 旧工程没有 base sidecar 时退化为二方冲突；但显式 strategy=ours 仍必须真正把 ours 写回，
    // 否则报告会声称 resolution=ours，宿主却仍是宏侧时序。
    const timingDriftNoBase = !threeWay && drift.timingChanges.length > 0;
    if (timingDriftNoBase && strategy === 'ours' && record.timingSig) {
      for (const field of drift.timingChanges) {
        if ((field === 'time' || field === 'duration') && record.timingSig[field] != null) {
          item.target[field] = record.timingSig[field];
        }
      }
      item.fp = actionFingerprint(trackId, item.target);
    }
    const timingNeedsAttention = hasThreeWayConflict || drift.timingChanges.length > 0;
    if (!timingNeedsAttention && !drift.identityFingerprintChanged) return { skip: false };

    const timingLocks = record.durationLock === true
      || (Array.isArray(record.timingLockedFields) && record.timingLockedFields.length > 0);
    const playbackAttached = record.playback !== undefined && record.playback !== null;
    const w9Attached = w9NodeIds.has(oldId) || timingLocks;
    const edgeIds = w10EdgesByNode.get(oldId) || [];
    const w10Attached = edgeIds.length > 0;

    const affected = [];
    if (playbackAttached) affected.push('playback');
    if (w9Attached) affected.push('w9Timing');
    if (w10Attached) affected.push('w10Combat');
    if (!affected.length) return { skip: false };

    const resolution = hasThreeWayConflict
      ? (strategy === 'ours' ? 'ours' : strategy === 'theirs' ? 'theirs' : strategy === 'drop-sidecar' ? 'drop-sidecar' : 'unresolved')
      : strategy === 'drop-sidecar'
        ? 'drop-sidecar'
        : timingDriftNoBase
          ? (strategy === 'ours' ? 'ours' : strategy === 'theirs' ? 'theirs' : 'unresolved')
          : (drift.identityFingerprintChanged ? 'unresolved' : 'theirs');
    const conflict = {
      kind: 'node-scheduling-drift',
      nodeId: String(item.id),
      storedNodeId: oldId,
      trackId,
      matchBy,
      timingChanges: drift.timingChanges,
      conflictFields: Array.isArray(conflictFields) ? conflictFields : [],
      mergeBase: baseRecord
        ? { timingSig: baseRecord.timingSig || null, fingerprint: baseRecord.fp || null }
        : null,
      ourTiming: record.timingSig || null,
      theirTiming,
      identityFingerprintChanged: drift.identityFingerprintChanged,
      storedTiming: drift.storedTiming,
      currentTiming: drift.currentTiming,
      storedFingerprint: drift.storedFingerprint,
      currentFingerprint: drift.currentFingerprint,
      attachedSidecar: {
        playback: playbackAttached,
        w9Timing: w9Attached,
        timingLocks,
        w10Edges: edgeIds,
        w10Bake: edgeIds.some((eid) => Boolean(w10EdgeById.get(eid)?.bake)),
      },
      affected,
      policy: onConflict,
      strategy,
      resolution,
      fieldResolutions: threeWay
        ? threeWay.resolutions.filter((entry) => conflictFields.includes(entry.field))
        : [],
    };

    if (reportConflicts) {
      result.conflicts.push(conflict);
      result.conflictCount = result.conflicts.length;
    }
    if (onConflict === 'drop-sidecar') {
      if (reportConflicts && !result.droppedSidecarNodeIds.includes(String(item.id))) {
        result.droppedSidecarNodeIds.push(String(item.id));
      }
      return { skip: true, conflict };
    }
    return { skip: false, conflict };
  };

  const cameraItems = allCameraNodes(host).map(node => ({
    id: String(node.id),
    fp: cameraFingerprint(node),
    target: node,
  }));

  result.assignedFields += mergeFieldRecords({
    records: Array.isArray(sidecar.nodes) ? sidecar.nodes : [],
    items: actionItems,
    fields: SCHED_NODE_FIELDS,
    result,
    counters: {
      total: 'matchedNodes',
      byId: 'matchedNodesById',
      byFp: 'matchedNodesByFingerprint',
      missingIds: 'missingNodeIds',
      missingFps: 'missingNodeFingerprints',
      mismatchWarning: 'action-fingerprint-count-mismatch',
      normalizeFingerprint: fp => actionFingerprint(fp.trackId, fp),
      beforeAssign: evaluateActionPair,
    },
  });

  // WP09-D 工单 §2.2：默认 report-only 时除结构化 conflicts 外，同时给一条聚合
  // warning，使只透传 warnings 的旧读面（project inspect）也能感知存在冲突。
  if (reportConflicts && result.conflictCount > 0) {
    result.warnings.push('node-scheduling-conflict');
  }

  // W11 WP-05：sidecar 合并是字段白名单直拷；载入后统一清洗 playback，
  // 非法策略回落 legacy 并告警，不阻断工程打开。
  let playbackFallback = 0;
  for (const track of host?.tracks || []) {
    for (const node of track.nodes || []) {
      if (node.playback === undefined || node.playback === null) continue;
      const { policy, warning } = sanitizeStoredPlayback(node.playback);
      if (warning) {
        delete node.playback;
        playbackFallback += 1;
      } else if (!policy || policy.mode === 'legacy') {
        delete node.playback;
      } else {
        node.playback = policy;
      }
    }
  }
  if (playbackFallback > 0) {
    result.playbackFallback = playbackFallback;
    result.warnings.push('playback-fallback');
  }

  result.assignedFields += mergeFieldRecords({
    records: Array.isArray(sidecar.cameraNodes) ? sidecar.cameraNodes : [],
    items: cameraItems,
    fields: SCHED_CAMERA_FIELDS,
    result,
    counters: {
      total: 'matchedCameraNodes',
      byId: 'matchedCameraNodesById',
      byFp: 'matchedCameraNodesByFingerprint',
      missingIds: 'missingCameraNodeIds',
      missingFps: 'missingCameraFingerprints',
      mismatchWarning: 'camera-fingerprint-count-mismatch',
      normalizeFingerprint: cameraFingerprint,
    },
  });

  const captions = allCaptions(host);
  const byFingerprint = new Map();
  const byId = new Map();
  for (const caption of captions) {
    byFingerprint.set(captionFingerprint(caption), caption);
    if (caption.id != null) byId.set(String(caption.id), caption);
  }

  for (const record of Array.isArray(sidecar.captions) ? sidecar.captions : []) {
    if (!record) continue;
    let caption = record.fingerprint ? byFingerprint.get(String(record.fingerprint)) : null;
    if (!caption && record.id != null) caption = byId.get(String(record.id));
    if (!caption) {
      result.missingCaptionFingerprints.push(record.fingerprint || record.id || 'unknown');
      continue;
    }
    result.assignedFields += assignDefined(caption, record, SCHED_CAPTION_FIELDS);
    result.matchedCaptions++;
  }

  if (sidecar.w9Timing && typeof sidecar.w9Timing === 'object') {
    const w9Timing = normalizeTimingOverrides(sidecar.w9Timing);
    host._w9TimingOverrides = w9Timing;
    result.w9Timing = {
      schema: W9_TIMING_OVERRIDES_SCHEMA,
      cueLocks: Object.keys(w9Timing.cueLocks).length,
      nodeLocks: Object.keys(w9Timing.nodeLocks).length,
      manualCueTimes: Object.keys(w9Timing.manualCueTimes).length,
      manualNodeDurations: Object.keys(w9Timing.manualNodeDurations).length,
    };
    result.w9TimingCueLocksApplied = applyCueLockMarkers(captions, w9Timing);
  }

  const w9BatchJournal = sidecar.w11CommandJournal?.aggregates?.w9Batch;
  if (w9BatchJournal && typeof w9BatchJournal === 'object') {
    if (w9BatchJournal.schema !== W9_TIMING_BATCH_HISTORY_SCHEMA) {
      result.warnings.push('w9-batch-journal-schema-ignored');
    } else {
      const history = hydrateTimingBatchHistory(w9BatchJournal);
      host._w9TimingBatchHistory = history;
      result.w9BatchHistory = history.depth;
    }
  }

  if (sidecar.w10Combat && typeof sidecar.w10Combat === 'object') {
    const rawCombat = normalizeCombatState(sidecar.w10Combat);
    const resolution = resolveCombatNodeIds(
      rawCombat,
      sidecar.w10Combat.nodeFingerprints || {},
      actionItems,
    );
    const remapped = remapCombatState(rawCombat, resolution.mapping);
    host._w10Combat = remapped;
    result.w10Combat = {
      schema: W10_COMBAT_SCHEMA,
      bridges: remapped.bridges.length,
      edges: remapped.edges.length,
    };
    result.w10EdgesMatched = remapped.edges.length;
    result.w10BridgesMatched = remapped.bridges.length;
    result.missingW10NodeIds = resolution.missing;
    result.ambiguousW10NodeIds = resolution.ambiguous;
    if (resolution.missing.length || resolution.ambiguous.length || remapped.edges.length !== rawCombat.edges.length) {
      result.warnings.push('some-w10-combat-records-unmatched');
    }
  }

  if (sidecar.w11CommandJournal && typeof sidecar.w11CommandJournal === 'object') {
    if (sidecar.w11CommandJournal.schema !== W11_COMMAND_JOURNAL_SCHEMA) {
      result.warnings.push('w11-command-journal-schema-ignored');
    } else {
      const journal = hydrateCommandJournal(sidecar.w11CommandJournal);
      host._w11CommandJournal = journal;
      const w10Depth = journal.depth('w10Combat');
      result.w11CommandJournal = {
        schema: W11_COMMAND_JOURNAL_SCHEMA,
        w10Combat: w10Depth,
      };
    }
  }

  if (result.missingNodeIds.length
    || result.missingCameraNodeIds.length
    || result.missingCaptionFingerprints.length
    || result.missingW10NodeIds.length
    || result.ambiguousW10NodeIds.length) {
    result.warnings.push('some-sidecar-records-unmatched');
  }
  return result;
}

/**
 * 构造工程文档。macroText 必填；format/sidecar/state/artifacts 均为可选命名空间。
 * state 只放已有真源的播放器标量（如 rate/tailDuration 已在宏内时无需重复），避免造第二节点模型。
 */
export function serializeProjectDocument({
  macroText,
  format,
  sidecar,
  state = {},
  artifacts = {},
  name = '方块世界剪辑工程',
} = {}) {
  if (typeof macroText !== 'string') {
    throw new TypeError('serializeProjectDocument: macroText 必须是字符串');
  }
  return {
    schema: PROJECT_DOCUMENT_SCHEMA,
    version: 1,
    name: String(name || '方块世界剪辑工程'),
    createdAt: new Date().toISOString(),
    macroText,
    format: createProjectFormat(format || {}),
    state: state && typeof state === 'object' ? JSON.parse(JSON.stringify(state)) : {},
    sidecar: sidecar && typeof sidecar === 'object'
      ? sidecar
      : { schema: PROJECT_SIDECAR_SCHEMA, version: 1, nodes: [], captions: [] },
    artifacts: artifacts && typeof artifacts === 'object' ? JSON.parse(JSON.stringify(artifacts)) : {},
  };
}

/** 解析并做最小版本门；不修改输入。坏 JSON / 错 schema / 未来主版本直接抛错。 */
export function parseProjectDocument(input) {
  let doc = input;
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input);
    } catch (error) {
      const e = new Error('工程文件不是合法 JSON：' + (error?.message || error));
      e.code = 'project-invalid-json';
      throw e;
    }
  }
  if (!doc || typeof doc !== 'object') {
    const e = new Error('工程文档为空或结构不是对象');
    e.code = 'project-invalid-shape';
    throw e;
  }
  if (doc.schema !== PROJECT_DOCUMENT_SCHEMA) {
    const e = new Error(`不支持的工程 schema：${String(doc.schema)}（期望 ${PROJECT_DOCUMENT_SCHEMA}）`);
    e.code = 'project-unsupported-schema';
    throw e;
  }
  if (!Number.isInteger(doc.version) || doc.version < 1) {
    const e = new Error(`不支持的工程版本：${String(doc.version)}`);
    e.code = 'project-unsupported-version';
    throw e;
  }
  if (typeof doc.macroText !== 'string') {
    const e = new Error('工程文档缺少 macroText 字符串');
    e.code = 'project-missing-macro';
    throw e;
  }
  return {
    ...doc,
    format: createProjectFormat(doc.format || {}),
    sidecar: doc.sidecar && typeof doc.sidecar === 'object' ? doc.sidecar : null,
    state: doc.state && typeof doc.state === 'object' ? doc.state : {},
    artifacts: doc.artifacts && typeof doc.artifacts === 'object' ? doc.artifacts : {},
  };
}

export function projectDocumentFileName(base = 'voxel-project') {
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  return `${base}-${stamp}${PROJECT_FILE_EXT}`;
}
