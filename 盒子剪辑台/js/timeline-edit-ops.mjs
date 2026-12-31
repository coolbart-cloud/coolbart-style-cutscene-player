/**
 * W9-03：命名时间线编辑操作注册表。
 *
 * 这里只执行已经确认有宿主字段/方法消费者的操作；不保存文件、不发起网络请求。
 * coverage.* 在 W9-06 接入既有相机/副本创建内核前显式返回未实现，避免 JSON 计划里
 * 的操作名被静默忽略（静默成功比明确阻塞更危险）。
 */

import { buildClosure } from './convergence-schedule.mjs?v=202612292140';
import { projectTimeline } from './interchange/timeline-projection.mjs?v=202612292140';
import {
  validatePlaybackPolicyInput,
  playbackPolicySignature,
} from './playback-time-map.mjs?v=202612292140';
import { round3, shiftTimeValue } from './timing-state-reducer.mjs?v=202612292140';

export const W9_EDIT_OP_SCHEMA = 'voxel.w9-edit-operation/v1';

const EPS = 1e-6;
const ALLOWED_RISKS = new Set(['safe', 'ripple', 'overwrite-manual', 'identity-ambiguous']);
const OPS = new Map();

function finitePositive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > EPS ? n : null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** W9 时长锁：durationLock 可能是布尔或 {locked:true}；字段锁白名单在 timingLockedFields。 */
function isDurationLocked(node) {
  if (!node) return false;
  if (node.durationLock === true) return true;
  if (node.durationLock && typeof node.durationLock === 'object' && node.durationLock.locked === true) {
    return true;
  }
  return Array.isArray(node.timingLockedFields) && node.timingLockedFields.includes('duration');
}

/** W11 WP12-A：字幕的绑定别名（外部 SRT cue 身份 → 工程 caption 节点）。
 *  工程字幕 id 是稳定的 sid= 节点身份；外部 SRT cue 身份（W8 sourceCueIds 的
 *  `srt:<index>:<start>:<end>` 与 dialogueId `dialogue:<cueId>`）是字幕的**来源绑定**，
 *  不是节点 id。闭包可能携带任一种写法：二者都解析到同一 caption，才谈得上「稳定身份」。 */
function captionAliases(subtitle) {
  const aliases = [];
  if (!subtitle) return aliases;
  const cueIds = Array.isArray(subtitle.sourceCueIds) ? subtitle.sourceCueIds : [];
  for (const cueId of cueIds) if (cueId != null) aliases.push(String(cueId));
  if (subtitle.dialogueId != null) {
    const dialogueId = String(subtitle.dialogueId);
    aliases.push(dialogueId);
    const DIALOGUE_PREFIX = 'dialogue:';
    if (dialogueId.startsWith(DIALOGUE_PREFIX)) aliases.push(dialogueId.slice(DIALOGUE_PREFIX.length));
  }
  return aliases;
}

function findNode(host, id) {
  const targetId = String(id);
  for (const track of asArray(host.tracks)) {
    const node = asArray(track.nodes).find((item) => String(item.id) === targetId);
    if (node) return { node, kind: 'action', collection: track.nodes };
  }
  const cameraNodes = host.cameraTrack?.nodes || host.cameraNodes;
  const camera = asArray(cameraNodes).find((item) => String(item.id) === targetId);
  if (camera) return { node: camera, kind: 'camera', collection: cameraNodes };

  const subtitle = asArray(host.subtitles).find((item) => String(item.id) === targetId);
  if (subtitle) return { node: subtitle, kind: 'subtitle', collection: host.subtitles };
  // 外部 SRT cue 身份（sourceCueIds / dialogueId）→ 绑定的 caption 节点（WP12-A）。
  const boundByCue = asArray(host.subtitles).find((item) => captionAliases(item).includes(targetId));
  if (boundByCue) return { node: boundByCue, kind: 'subtitle', collection: host.subtitles };

  return null;
}

function validateEnvelope(operation = {}) {
  if (!operation || typeof operation !== 'object' || Array.isArray(operation)) {
    return { ok: false, code: 'operation-object-required' };
  }
  if (typeof operation.op !== 'string' || !operation.op.trim()) {
    return { ok: false, code: 'operation-name-required' };
  }
  if (typeof operation.idempotencyKey !== 'string' || !operation.idempotencyKey.trim()) {
    return { ok: false, code: 'operation-idempotency-key-required', op: operation.op };
  }
  if (!operation.target || typeof operation.target !== 'object') {
    return { ok: false, code: 'operation-target-required', op: operation.op };
  }
  if (!operation.args || typeof operation.args !== 'object' || Array.isArray(operation.args)) {
    return { ok: false, code: 'operation-args-object-required', op: operation.op };
  }
  if (operation.risk !== undefined && !ALLOWED_RISKS.has(operation.risk)) {
    return { ok: false, code: 'operation-risk-invalid', op: operation.op, risk: operation.risk };
  }
  return { ok: true };
}

function ensureAuthorized(operation, context = {}) {
  if (operation.risk === 'ripple' && context.allowRipple !== true) {
    return { ok: false, code: 'ripple-confirmation-required', op: operation.op };
  }
  if (operation.risk === 'overwrite-manual' && context.allowOverwriteManual !== true) {
    return { ok: false, code: 'manual-overwrite-confirmation-required', op: operation.op };
  }
  if (operation.risk === 'identity-ambiguous' && context.allowAmbiguousIdentity !== true) {
    return { ok: false, code: 'identity-confirmation-required', op: operation.op };
  }
  return { ok: true };
}

function closureIdSet(closure = {}) {
  return new Set([
    ...asArray(closure.nodeIds),
    ...asArray(closure.cameraCopyIds),
    ...asArray(closure.captionIds),
    ...asArray(closure.groupIds),
    // WP18-2：fade_in/fade_out 等转场是相机轨真实节点，随 ripple 闭包一起平移。
    ...asArray(closure.transitionIds),
  ].map(String));
}

function resolveShiftIds(host, args) {
  const explicit = args.closure && typeof args.closure === 'object'
    ? closureIdSet(args.closure)
    : new Set(asArray(args.ids).map(String));

  if (explicit.size) {
    const missing = [];
    const exists = new Set();
    for (const id of explicit) {
      const found = findNode(host, id);
      if (!found) missing.push(id);
      else exists.add(id);
    }
    if (missing.length) {
      return { ok: false, code: 'closure-ids-unresolved', missingIds: missing };
    }

    // WP10：W9 ripple 闭包会为影响分析包含绑定节点/当前组（seed/same-convergence）；
    // 真正执行平移时只移动不早于 rangeStart 的成员，避免把正在延长的动作与其容器组一起右移。
    // 只有显式提供 rangeStart 才过滤；历史 closure 调用（无 rangeStart）保持原样。
    const rangeStart = Number(args.rangeStart);
    if (args.closure && Number.isFinite(rangeStart)) {
      const downstream = new Set();
      for (const id of exists) {
        const found = findNode(host, id);
        const time = Number(found?.node?.time);
        if (Number.isFinite(time) && time >= rangeStart - EPS) downstream.add(id);
      }
      return { ok: true, ids: downstream, mode: 'closure-range-filtered' };
    }

    return { ok: true, ids: explicit, mode: 'closure' };
  }

  const start = Number(args.start);
  if (!Number.isFinite(start)) {
    return { ok: false, code: 'shift-range-start-required' };
  }

  const ids = new Set();
  for (const track of asArray(host.tracks)) {
    for (const node of asArray(track.nodes)) {
      if (Number.isFinite(Number(node.time)) && Number(node.time) >= start - EPS) ids.add(String(node.id));
    }
  }
  for (const node of asArray(host.cameraTrack?.nodes || host.cameraNodes)) {
    if (Number.isFinite(Number(node.time)) && Number(node.time) >= start - EPS) ids.add(String(node.id));
  }
  for (const subtitle of asArray(host.subtitles)) {
    if (Number.isFinite(Number(subtitle.time)) && Number(subtitle.time) >= start - EPS) ids.add(String(subtitle.id));
  }
  return { ok: true, ids, mode: 'range-start-inclusive', start };
}

function coverageCameraNodes(host) {
  const nodes = host.cameraTrack?.nodes || host.cameraNodes;
  return Array.isArray(nodes) ? nodes : null;
}

function validateCoverageArgs(args = {}) {
  const at = Number(args.at ?? args.time);
  if (!Number.isFinite(at) || at < -EPS) {
    return { ok: false, code: 'coverage-cut-time-invalid' };
  }
  const actionId = String(args.actionId || args.copyOf || '');
  if (!actionId) return { ok: false, code: 'coverage-action-id-required' };
  const lane = Number(args.lane);
  if (!Number.isInteger(lane) || lane < 1 || lane > 4) {
    return { ok: false, code: 'coverage-lane-invalid' };
  }
  if (!args.convergeId && !args.coverageScopeId) {
    return { ok: false, code: 'coverage-converge-id-or-scope-required' };
  }
  if (args.duration !== null && args.duration !== undefined) {
    const duration = Number(args.duration);
    if (!Number.isFinite(duration) || duration <= EPS) {
      return { ok: false, code: 'coverage-duration-invalid' };
    }
  }
  return { ok: true };
}

function findCoverageCamera(host, args, key) {
  const cameras = coverageCameraNodes(host) || [];
  if (args.existingCameraId) {
    const byId = cameras.find((node) => String(node.id) === String(args.existingCameraId));
    if (byId) return byId;
  }
  const exactKey = cameras.find((node) => node.w9CoverageKey === key);
  if (exactKey) return exactKey;

  const at = Number(args.at ?? args.time);
  const actionId = String(args.actionId || args.copyOf);
  return cameras.find((node) => {
    const time = Number(node.time);
    if (!Number.isFinite(time) || Math.abs(time - at) > 0.016) return false;
    if (String(node.copyOf || '') !== actionId) return false;
    if (Number(node.lane) !== Number(args.lane)) return false;
    if (args.convergeId && node.convergeId && String(node.convergeId) !== String(args.convergeId)) return false;
    return true;
  }) || null;
}

function executeCoverageUpsert(host, operation) {
  const args = operation.args || {};
  const invalid = validateCoverageArgs(args);
  if (!invalid.ok) return invalid;

  const cameras = coverageCameraNodes(host);
  if (!cameras) return { ok: false, code: 'coverage-camera-track-unavailable' };
  if (typeof host.addCameraNode !== 'function') {
    return { ok: false, code: 'coverage-add-camera-node-unavailable' };
  }

  const at = round3(Number(args.at ?? args.time));
  const actionId = String(args.actionId || args.copyOf);
  const lane = Math.round(Number(args.lane));
  const convergeId = args.convergeId == null ? null : String(args.convergeId);
  const coverageScopeId = args.coverageScopeId == null ? null : String(args.coverageScopeId);
  const memberIds = asArray(args.groupMemberIds).map(String);

  if (typeof host.validateConvergeStance === 'function' && memberIds.length >= 2) {
    const stance = host.validateConvergeStance(memberIds, at);
    if (stance && stance.ok === false) {
      return {
        ok: false,
        code: 'coverage-converge-stance-invalid',
        conflicts: stance.conflicts || [],
      };
    }
  }

  const key = operation.idempotencyKey;
  const existing = findCoverageCamera(host, args, key);
  const coveragePayload = {
    schema: 'voxel.w9-coverage-event/v1',
    key,
    convergeId,
    role: args.role || null,
    listenerRole: args.listenerRole || null,
    trackId: args.trackId || null,
    actionId,
    coverageKind: args.coverageKind || 'speaker-cut',
    turnId: args.turnId || null,
    shotId: args.shotId || null,
    sourceCueIds: asArray(args.sourceCueIds).map(String),
    reactionToCueId: args.reactionToCueId || null,
    scopeId: coverageScopeId,
  };

  if (existing) {
    const before = {
      time: existing.time,
      duration: existing.duration,
      subject: existing.subject,
      shotType: existing.shotType,
      convergeId: existing.convergeId,
    };
    existing.time = at;
    if (args.duration !== null && args.duration !== undefined) {
      existing.duration = round3(Number(args.duration));
    }
    if (args.subject) existing.subject = String(args.subject);
    if (args.shotType) existing.shotType = String(args.shotType);
    existing.convergeId = convergeId;
    existing.w9CoverageScopeId = coverageScopeId;
    existing.w9CoverageKey = key;
    existing.w9Coverage = coveragePayload;
    if (coveragePayload.sourceCueIds.length) existing.sourceCueIds = coveragePayload.sourceCueIds;
    if (coveragePayload.reactionToCueId) existing.reactionToCueId = coveragePayload.reactionToCueId;
    return {
      ok: true,
      changed: true,
      created: false,
      nodeId: existing.id,
      before,
      after: { time: existing.time, duration: existing.duration, copyOf: actionId, lane },
    };
  }

  const camera = host.addCameraNode({
    type: 'cut',
    duration: args.duration === null || args.duration === undefined ? 0.8 : Number(args.duration),
    copyOf: actionId,
    lane,
    subject: args.subject || args.trackId || actionId,
    shotType: args.shotType || 'MEDIUM',
    anchor: args.anchor || 'upper',
  }, at);

  if (!camera) return { ok: false, code: 'coverage-camera-rejected-by-host', at, actionId, lane };

  // addCameraNode 白名单不搬运 convergeId/W9 元数据；创建后显式赋值。
  camera.convergeId = convergeId;
  camera.w9CoverageScopeId = coverageScopeId;
  camera.w9CoverageKey = key;
  camera.w9Coverage = coveragePayload;
  if (coveragePayload.sourceCueIds.length) camera.sourceCueIds = coveragePayload.sourceCueIds;
  if (coveragePayload.reactionToCueId) camera.reactionToCueId = coveragePayload.reactionToCueId;

  return {
    ok: true,
    changed: true,
    created: true,
    nodeId: camera.id,
    after: { time: camera.time, duration: camera.duration, copyOf: actionId, lane },
  };
}

// WP12-F：coverage 旧切点对账（下线）。只允许下线覆盖层自己生成的 w9cov:* 镜头，
// 手工相机 / group / 旧式 cov: 键覆盖相机一律拒绝，避免自动路径删到人的镜头。
function validateCoverageRetireArgs(args = {}) {
  const cameraId = String(args.cameraId || '').trim();
  if (!cameraId) return { ok: false, code: 'coverage-retire-camera-id-required' };
  return { ok: true };
}

function executeCoverageRetire(host, operation) {
  const args = operation.args || {};
  const invalid = validateCoverageRetireArgs(args);
  if (!invalid.ok) return invalid;
  const cameras = coverageCameraNodes(host);
  if (!cameras) return { ok: false, code: 'coverage-camera-track-unavailable' };

  const cameraId = String(args.cameraId).trim();
  const index = cameras.findIndex((node) => String(node?.id) === cameraId);
  if (index < 0) return { ok: false, code: 'coverage-camera-not-found', cameraId };
  const camera = cameras[index];
  const coverageKey = String(camera.w9CoverageKey || '');
  if (!coverageKey.startsWith('w9cov:') || coverageKey.startsWith('w9cov:retire:')) {
    return { ok: false, code: 'coverage-retire-not-coverage-owned', cameraId, coverageKey: coverageKey || null };
  }
  if (args.coverageKey && String(args.coverageKey) !== coverageKey) {
    return {
      ok: false,
      code: 'coverage-retire-key-mismatch',
      cameraId,
      expectedKey: String(args.coverageKey),
      actualKey: coverageKey,
    };
  }
  if (args.convergeId && camera.convergeId && String(camera.convergeId) !== String(args.convergeId)) {
    return {
      ok: false,
      code: 'coverage-retire-converge-mismatch',
      cameraId,
      expectedConvergeId: String(args.convergeId),
      actualConvergeId: String(camera.convergeId),
    };
  }
  const expectedAt = Number(args.expectedAt);
  if (args.expectedAt !== null && args.expectedAt !== undefined && Number.isFinite(expectedAt)
    && Number.isFinite(Number(camera.time)) && Math.abs(Number(camera.time) - expectedAt) > 0.016) {
    return {
      ok: false,
      code: 'coverage-retire-time-mismatch',
      cameraId,
      expectedAt,
      actualAt: Number(camera.time),
    };
  }

  const before = {
    id: camera.id,
    time: camera.time,
    duration: camera.duration,
    copyOf: camera.copyOf ?? null,
    lane: camera.lane ?? null,
    convergeId: camera.convergeId ?? null,
    w9CoverageKey: coverageKey,
  };
  const removed = typeof host.removeCameraNode === 'function'
    ? host.removeCameraNode(camera.id)
    : (cameras.splice(index, 1), true);
  if (!removed) return { ok: false, code: 'coverage-retire-remove-failed', cameraId };
  return { ok: true, changed: true, removed: true, nodeId: cameraId, before, after: null };
}

const DEFINITIONS = {
  'timing.setNodeDuration': {
    summary: '设置单个动作/相机/字幕节点 duration；不推断末帧保持或变速语义。',
    validate(args) {
      const duration = finitePositive(args.duration);
      if (duration === null) return { ok: false, code: 'duration-positive-finite-required' };
      return { ok: true };
    },
    execute(host, operation) {
      const targetId = operation.target.id;
      const found = findNode(host, targetId);
      if (!found) return { ok: false, code: 'target-node-not-found', targetId };

      const duration = round3(finitePositive(operation.args.duration));
      const before = Number(found.node.duration);

      if (typeof host.setNodeDuration === 'function') {
        const result = host.setNodeDuration(targetId, duration);
        if (!result) return { ok: false, code: 'host-set-node-duration-rejected', targetId, duration };
      } else {
        found.node.duration = duration;
      }

      return {
        ok: true,
        changed: Math.abs((Number(found.node.duration) || 0) - before) > EPS,
        before: Number.isFinite(before) ? before : null,
        after: found.node.duration,
        targetKind: found.kind,
      };
    },
  },

  'timing.setPlaybackPolicy': {
    summary: '设置节点播放消费策略 node.playback（窗口时长如何映射表演源进度）；null/legacy 清除。',
    validate(args) {
      const checked = validatePlaybackPolicyInput(args.playback);
      if (!checked.ok) return checked;
      if (args.duration !== undefined && finitePositive(args.duration) === null) {
        return { ok: false, code: 'duration-positive-finite-required' };
      }
      return { ok: true };
    },
    execute(host, operation) {
      const targetId = operation.target.id;
      const found = findNode(host, targetId);
      if (!found) return { ok: false, code: 'target-node-not-found', targetId };
      const node = found.node;
      const args = operation.args || {};

      // 可选 duration 与 playback 同事务；时长锁只锁 duration，不锁 playback。
      let durationBefore;
      if (args.duration !== undefined) {
        if (isDurationLocked(node)) {
          return { ok: false, code: 'duration-locked', targetId, field: 'duration' };
        }
        const duration = round3(finitePositive(args.duration));
        durationBefore = Number(node.duration);
        if (typeof host.setNodeDuration === 'function') {
          const result = host.setNodeDuration(targetId, duration);
          if (!result) return { ok: false, code: 'host-set-node-duration-rejected', targetId, duration };
        } else {
          node.duration = duration;
        }
      }

      const checked = validatePlaybackPolicyInput(args.playback);
      if (!checked.ok) return checked; // validate 已拦；执行期防御，且此时 duration 尚未写。
      const before = cloneJson(node.playback ?? null);
      const beforeSig = playbackPolicySignature(before);
      const afterPolicy = checked.policy;

      if (afterPolicy === null) {
        delete node.playback;
      } else {
        node.playback = afterPolicy;
      }
      const after = cloneJson(node.playback ?? null);
      const changed = beforeSig !== playbackPolicySignature(after)
        || (durationBefore !== undefined
          && Math.abs((Number(node.duration) || 0) - durationBefore) > EPS);

      if (typeof host.invalidatePlaybackCache === 'function') {
        host.invalidatePlaybackCache();
      } else if (typeof host._syncW10Contacts === 'function') {
        host._syncW10Contacts();
      }

      return {
        ok: true,
        changed,
        nodeId: targetId,
        before: { playback: before, ...(durationBefore !== undefined ? { duration: durationBefore } : {}) },
        after: { playback: after, ...(durationBefore !== undefined ? { duration: node.duration } : {}) },
        targetKind: found.kind,
      };
    },
  },

  'timing.alignSubtitleRange': {
    summary: '按已确认 cue 边界设置字幕 time/duration。',
    validate(args) {
      const start = Number(args.start);
      const end = Number(args.end);
      if (!Number.isFinite(start) || start < -EPS) return { ok: false, code: 'subtitle-start-invalid' };
      if (!Number.isFinite(end) || end <= start + EPS) return { ok: false, code: 'subtitle-end-must-exceed-start' };
      return { ok: true };
    },
    execute(host, operation) {
      const found = findNode(host, operation.target.id);
      if (!found || found.kind !== 'subtitle') {
        return { ok: false, code: 'subtitle-target-not-found', targetId: operation.target.id };
      }
      const start = round3(Math.max(0, Number(operation.args.start)));
      const end = round3(Number(operation.args.end));
      const before = { time: found.node.time, duration: found.node.duration };
      found.node.time = start;
      found.node.duration = round3(end - start);
      if (operation.args.durationSource) found.node.durationSource = operation.args.durationSource;
      return { ok: true, before, after: { time: found.node.time, duration: found.node.duration } };
    },
  },

  'timing.setTailDuration': {
    summary: '设置工程尾帧时长；不是节点末帧保持。',
    validate(args) {
      const tail = Number(args.duration ?? args.tailDuration);
      if (!Number.isFinite(tail) || tail < 0) return { ok: false, code: 'tail-duration-invalid' };
      return { ok: true };
    },
    execute(host, operation) {
      const before = host.tailDuration ?? null;
      host.tailDuration = round3(Number(operation.args.duration ?? operation.args.tailDuration));
      return { ok: true, before, after: host.tailDuration };
    },
  },

  'timing.shiftTimelineRange': {
    summary: '按显式 W8 closure 或 range-start 平移动作、相机和字幕时间。',
    validate(args) {
      if (!Number.isFinite(Number(args.delta))) return { ok: false, code: 'shift-delta-required' };
      if (args.closure?.unresolvedDependencies?.length || args.unresolvedDependencies?.length) {
        return { ok: false, code: 'unresolved-dependencies' };
      }
      if (!args.closure && !Array.isArray(args.ids) && !Number.isFinite(Number(args.start))) {
        return { ok: false, code: 'shift-range-or-closure-required' };
      }
      if (args.groupExtension) {
        if (!args.groupExtension.nodeId || !Number.isFinite(Number(args.groupExtension.duration)) || Number(args.groupExtension.duration) <= 0) {
          return { ok: false, code: 'shift-group-extension-invalid' };
        }
      }
      return { ok: true };
    },
    execute(host, operation) {
      const args = operation.args;
      const delta = round3(Number(args.delta));
      if (Math.abs(delta) < EPS) return { ok: true, changed: false, shifted: [], delta: 0 };

      const resolved = resolveShiftIds(host, args);
      if (!resolved.ok) return resolved;

      const shifted = [];
      for (const id of resolved.ids) {
        const found = findNode(host, id);
        if (!found) return { ok: false, code: 'shift-node-missing-before-write', id };
        const before = Number(found.node.time);
        if (!Number.isFinite(before)) continue;
        found.node.time = shiftTimeValue(before, delta);
        shifted.push({ id, kind: found.kind, before: round3(before), after: found.node.time });
      }

      // WP15-ripple：若下游切点被推后，同步延长包含种子动作的前一镜 duration，保持宏文本镜头与动作终点一致。
      let shotExtension = null;
      if (args.shotExtension?.nodeId) {
        const found = findNode(host, args.shotExtension.nodeId);
        if (!found) return { ok: false, code: 'shift-shot-missing', id: args.shotExtension.nodeId };
        const target = Number(args.shotExtension.toDuration);
        if (!Number.isFinite(target) || target <= 0) return { ok: false, code: 'shift-shot-extension-invalid' };
        const before = Number(found.node.duration) || 0;
        if (target > before + EPS) {
          found.node.duration = round3(target);
          shotExtension = { id: String(args.shotExtension.nodeId), before: round3(before), after: round3(target) };
        }
      }

      // WP15-ripple：若平移后的内容终点越过工程尾帧/tailDuration（scene duration 真源），
      // 必须同步外扩总时长，否则播放器会在旧总时长处截断刚被推后的下游内容。
      let tailExtension = null;
      const tailBefore = Number(host.tailDuration);
      if (Number.isFinite(tailBefore) && tailBefore > 0) {
        let maxEnd = tailBefore;
        const consider = (node) => {
          const t = Number(node?.time);
          const d = Number(node?.duration);
          if (Number.isFinite(t) && Number.isFinite(d) && d >= 0) maxEnd = Math.max(maxEnd, t + d);
        };
        for (const track of asArray(host.tracks)) for (const node of asArray(track.nodes)) consider(node);
        for (const node of asArray(host.cameraTrack?.nodes || host.cameraNodes)) consider(node);
        for (const node of asArray(host.subtitles)) consider(node);
        if (maxEnd > tailBefore + EPS) {
          host.tailDuration = round3(maxEnd);
          tailExtension = { before: round3(tailBefore), after: host.tailDuration };
        }
      }

      // WP14-M4：下游被推过当前组窗口 end 时，同一条 shift op 原子延长组窗口。
      let groupExtension = null;
      if (args.groupExtension?.nodeId) {
        const found = findNode(host, args.groupExtension.nodeId);
        if (!found) return { ok: false, code: 'shift-group-missing', id: args.groupExtension.nodeId };
        const targetDuration = round3(Number(args.groupExtension.duration));
        if (!Number.isFinite(targetDuration) || targetDuration <= 0) {
          return { ok: false, code: 'shift-group-extension-invalid' };
        }
        const beforeDuration = Number(found.node.duration) || 0;
        if (targetDuration > beforeDuration + EPS) {
          found.node.duration = targetDuration;
          groupExtension = { id: String(args.groupExtension.nodeId), before: round3(beforeDuration), after: targetDuration };
        }
      }

      // 仅平移没有 from/to 节点引用的显式时间依赖；节点依赖由投影按端点重算。
      for (const dep of asArray(host.dependencies)) {
        if (dep.from || dep.to || dep.fromNodeId || dep.toNodeId) continue;
        if (Number.isFinite(Number(dep.fromTime)) && Number(dep.fromTime) >= Number(args.start ?? -Infinity) - EPS) {
          dep.fromTime = shiftTimeValue(dep.fromTime, delta);
        }
        if (Number.isFinite(Number(dep.toTime)) && Number(dep.toTime) >= Number(args.start ?? -Infinity) - EPS) {
          dep.toTime = shiftTimeValue(dep.toTime, delta);
        }
      }

      return {
        ok: true,
        changed: shifted.length > 0 || Boolean(groupExtension) || Boolean(shotExtension) || Boolean(tailExtension),
        mode: resolved.mode,
        delta,
        shifted,
        ...(groupExtension ? { groupExtension } : {}),
        ...(shotExtension ? { shotExtension } : {}),
        ...(tailExtension ? { tailExtension } : {}),
        closure: args.closure || null,
      };
    },
  },

  'timing.holdNodeTail': {
    summary: 'W11 WP-05：设置 hold-tail 自然时长+余窗策略；可选 duration 仍受时长锁约束。',
    validate(args = {}) {
      const playback = {
        mode: 'hold-tail',
        ...(args.tail !== undefined ? { tail: args.tail } : {}),
        ...(args.hitstopSeconds !== undefined ? { hitstopSeconds: args.hitstopSeconds } : {}),
        ...(args.rate !== undefined ? { rate: args.rate } : {}),
      };
      const checked = validatePlaybackPolicyInput(playback);
      if (!checked.ok) return checked;
      if (args.duration !== undefined && finitePositive(args.duration) === null) {
        return { ok: false, code: 'duration-positive-finite-required' };
      }
      return { ok: true };
    },
    execute(host, operation) {
      const args = operation.args || {};
      const playback = {
        mode: 'hold-tail',
        ...(args.tail !== undefined ? { tail: args.tail } : {}),
        ...(args.hitstopSeconds !== undefined ? { hitstopSeconds: args.hitstopSeconds } : {}),
        ...(args.rate !== undefined ? { rate: args.rate } : {}),
      };
      // 复用 setPlaybackPolicy 的锁、幂等、快照回执与缓存失效路径，避免第二份写入逻辑。
      return DEFINITIONS['timing.setPlaybackPolicy'].execute(host, {
        ...operation,
        args: { ...args, playback },
      });
    },
  },

  'coverage.upsertCameraShot': {
    summary: '在既有相机轨幂等写入一个对白覆盖切点事件；不新建角色动作。',
    validate: validateCoverageArgs,
    execute: executeCoverageUpsert,
  },
  'coverage.cutOnTurn': {
    summary: '按对白 turn 起点写入说话人镜头切换事件。',
    validate: validateCoverageArgs,
    execute: executeCoverageUpsert,
  },
  'coverage.insertReactionShot': {
    summary: '在听者反应窗口写入反应镜头事件；调用方负责候选确认和窗口长度。',
    validate: validateCoverageArgs,
    execute: executeCoverageUpsert,
  },
  'coverage.retireCameraShot': {
    summary: 'WP12-F：下线覆盖层自己生成（w9cov:* 键）、但新投影下不再被任何覆盖切点/反应引用的过期镜头。',
    validate: validateCoverageRetireArgs,
    execute: executeCoverageRetire,
  },
};

for (const [name, definition] of Object.entries(DEFINITIONS)) {
  OPS.set(name, definition);
}

export function registerTimelineEditOp(name, definition = {}) {
  if (typeof name !== 'string' || !name.startsWith('timing.') && !name.startsWith('coverage.')) {
    throw new Error('W9 edit op name must be timing.* or coverage.*');
  }
  if (typeof definition.execute !== 'function') {
    throw new Error(`W9 edit op ${name} requires execute(host, operation, context)`);
  }
  OPS.set(name, {
    validate: typeof definition.validate === 'function' ? definition.validate : () => ({ ok: true }),
    summary: definition.summary || '',
    execute: definition.execute,
  });
  return { ok: true, name, replaced: OPS.has(name) };
}

export function listTimelineEditOps() {
  return [...OPS.keys()].sort();
}

export function validateTimelineEditOp(operation, context = {}) {
  const envelope = validateEnvelope(operation);
  if (!envelope.ok) return envelope;

  const definition = OPS.get(operation.op);
  if (!definition) return { ok: false, code: 'unknown-edit-op', op: operation.op };

  const authorized = ensureAuthorized(operation, context);
  if (!authorized.ok) return authorized;

  const valid = definition.validate(operation.args || {}, operation);
  if (valid && valid.ok === false) return { ...valid, op: operation.op };

  return { ok: true };
}

/**
 * 执行单个已命名操作。调用方负责批次快照/回滚；本函数不自行保存或撤销。
 */
export function executeTimelineEditOp(host, operation, context = {}) {
  const validation = validateTimelineEditOp(operation, context);
  if (!validation.ok) return validation;

  try {
    const result = OPS.get(operation.op).execute(host, operation, context);
    if (!result || result.ok === false) {
      return {
        ok: false,
        code: result?.code || 'edit-op-execution-failed',
        op: operation.op,
        target: operation.target,
        detail: result || null,
      };
    }
    return {
      ok: true,
      schema: W9_EDIT_OP_SCHEMA,
      op: operation.op,
      idempotencyKey: operation.idempotencyKey,
      target: operation.target,
      ...result,
    };
  } catch (error) {
    return {
      ok: false,
      code: 'edit-op-threw',
      op: operation.op,
      target: operation.target,
      message: error?.message || String(error),
    };
  }
}

/**
 * 只读影响分析适配：W9-04/UI 可在不构造 schedule report 的情况下复用 W8 闭包。
 */
export function analyzeTimingClosure(host, {
  convergeId = null,
  start = null,
  end = null,
  seedIds = [],
  delta = 0,
  shotPlan = null,
} = {}) {
  const projection = projectTimeline(host);
  const effective = projection.effective || {};
  const group = convergeId
    ? [...asArray(effective.groups)].find((g) => g.convergeId === convergeId || g.id === convergeId)
    : null;

  // W11 WP12-A：缺省参数是 null，不能用 Number(null)→0 判有限数——
  //   旧写法 `Number.isFinite(Number(start))` 在 start/end 省略时得 cutTime=endTime=0，
  //   group 回退分支永远进不去，只传 convergeId 的调用静默拿到空闭包（captionIds/nodeIds 全空）。
  const cutTime = (start !== null && start !== undefined && Number.isFinite(Number(start))) ? Number(start) : group?.start;
  const endTime = (end !== null && end !== undefined && Number.isFinite(Number(end))) ? Number(end) : group?.end;
  if (!Number.isFinite(cutTime) || !Number.isFinite(endTime)) {
    return { ok: false, code: 'closure-window-unresolved' };
  }

  const closure = buildClosure({
    convergeId,
    group,
    cutTime,
    endTime,
    seedIds,
    members: group?.metadata?.members || [],
    tracks: effective.tracks || [],
    cameras: [...(effective.groups || []), ...(effective.cuts || [])],
    captions: effective.captions || [],
    dependencies: effective.dependencies || [],
    shotPlan,
  });

  return {
    ok: true,
    delta: Number(delta) || 0,
    rangeStart: endTime,
    closure,
  };
}
