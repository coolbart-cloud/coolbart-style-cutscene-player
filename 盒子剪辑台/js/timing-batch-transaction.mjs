/**
 * W9-03：W9 命名操作整批事务与独立批次历史。
 *
 * - before/after 复用 W8 timeline-transaction 的快照域和缓存失效；
 * - 不进入 W8 走位调度报告事务，因此不为 duration 操作伪造调度报告；
 * - 与 W8UI 普通 trim 历史、W8 schedule 历史分栈，历史类型显式标为 w9-batch。
 */

import {
  captureTimelineState,
  restoreTimelineState,
  invalidateTimelineCaches,
} from './timeline-transaction.mjs?v=202612292140';
import {
  captureTimelineEntityDelta,
  applyTimelineEntityDelta,
  checkTimelineEntityDelta,
} from './timeline-entity-delta.mjs?v=202612292140';
import {
  W9_EDIT_OP_SCHEMA,
  executeTimelineEditOp,
  validateTimelineEditOp,
} from './timeline-edit-ops.mjs?v=202612292140';
import {
  W9_BATCH_AGGREGATE,
  recordJournalEvent,
} from './durable-command-journal.mjs?v=202612292140';

export const W9_TIMING_BATCH_SCHEMA = 'voxel.w9-timing-batch-transaction/v1';
export const W9_TIMING_BATCH_HISTORY_SCHEMA = 'voxel.w9-timing-batch-history/v1';
export const W9_BATCH_HISTORY_KIND = 'w9-batch';

function deepFindFunction(value, path = '$') {
  if (typeof value === 'function') return path;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = deepFindFunction(value[i], `${path}[${i}]`);
      if (found) return found;
    }
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const found = deepFindFunction(child, `${path}.${key}`);
      if (found) return found;
    }
  }
  return null;
}

function stableBatchKey(operations, options = {}) {
  if (options.batchIdempotencyKey) return String(options.batchIdempotencyKey);
  const keys = operations.map((op) => op?.idempotencyKey).filter(Boolean);
  return `batch:${keys.join('|')}`;
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toSerializableRecord(command) {
  if (!command || typeof command !== 'object') return null;
  const record = {
    kind: command.kind || W9_BATCH_HISTORY_KIND,
    schema: command.schema || W9_TIMING_BATCH_SCHEMA,
    batchKey: command.batchKey || null,
    receipt: command.receipt ? cloneJson(command.receipt) : null,
    committedAt: command.committedAt || command.receipt?.committedAt || null,
  };
  if (command.delta?.schema) record.delta = cloneJson(command.delta);
  return record;
}

function normalizePersistedStack(rawStack) {
  if (!Array.isArray(rawStack)) return [];
  return rawStack
    .filter((entry) => entry && typeof entry === 'object' && entry.batchKey && entry.delta?.schema)
    .map((entry) => toSerializableRecord(entry));
}

export class W9TimingBatchHistory {
  constructor(options = {}) {
    const { limit = 50 } = options;
    this.schema = W9_TIMING_BATCH_HISTORY_SCHEMA;
    this.kind = W9_BATCH_HISTORY_KIND;
    this.limit = Number.isInteger(limit) && limit > 0 ? limit : 50;
    this.undoStack = options.hydrate ? normalizePersistedStack(options.undoStack) : [];
    this.redoStack = options.hydrate ? normalizePersistedStack(options.redoStack) : [];
    this.appliedBatches = new Map();

    if (options.hydrate) {
      const appliedSource = options.appliedBatches;
      if (Array.isArray(appliedSource)) {
        for (const item of appliedSource) {
          if (item?.batchKey) {
            this.appliedBatches.set(String(item.batchKey), {
              receipt: item.receipt || null,
              committedAt: item.committedAt || null,
            });
          }
        }
      } else if (appliedSource && typeof appliedSource === 'object') {
        for (const [batchKey, value] of Object.entries(appliedSource)) {
          this.appliedBatches.set(batchKey, {
            receipt: value?.receipt || null,
            committedAt: value?.committedAt || null,
          });
        }
      }
      // undoStack 中仍存在的批次就是当前已应用批次；以记录为准重建幂等表，
      // 避免旧版本/手工 sidecar 的 appliedBatches 与撤销栈不一致。
      for (const record of this.undoStack) {
        if (record.batchKey && record.receipt) {
          this.appliedBatches.set(record.batchKey, {
            receipt: record.receipt,
            committedAt: record.committedAt,
          });
        }
      }
    }
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  get depth() {
    return {
      undo: this.undoStack.length,
      redo: this.redoStack.length,
      limit: this.limit,
      kind: W9_BATCH_HISTORY_KIND,
    };
  }

  commit(command) {
    if (!command || typeof command.undo !== 'function' || typeof command.redo !== 'function') {
      return { ok: false, code: 'w9-batch-command-invalid' };
    }
    this.undoStack.push(command);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    if (command.batchKey && command.receipt) {
      this.appliedBatches.set(command.batchKey, {
        receipt: command.receipt,
        committedAt: command.committedAt || null,
      });
    }
    return { ok: true, depth: this.depth };
  }

  undo(host = null) {
    const candidate = this.undoStack[this.undoStack.length - 1];
    if (!candidate) return { ok: false, code: 'no-w9-batch-undo' };
    if (host && candidate.delta?.schema) {
      const conflict = checkTimelineEntityDelta(host, candidate.delta, 'before');
      if (!conflict.ok) return conflict;
    }

    const command = this.undoStack.pop();
    let result;
    if (typeof command.undo === 'function') {
      result = command.undo();
    } else if (host && command.delta?.schema) {
      const applied = applyTimelineEntityDelta(host, command.delta, 'before');
      if (applied.ok) invalidateTimelineCaches(host);
      result = applied;
    } else {
      this.undoStack.push(command);
      return { ok: false, code: 'w9-batch-undo-host-or-delta-required' };
    }

    if (result?.ok) {
      this.redoStack.push(command);
      if (command.batchKey) this.appliedBatches.delete(command.batchKey);
      return {
        ...result,
        batchKey: command.batchKey || result.batchKey || null,
        receipt: command.receipt || result.receipt || null,
      };
    }
    this.undoStack.push(command);
    return result || { ok: false, code: 'w9-batch-undo-failed' };
  }

  redo(host = null) {
    const candidate = this.redoStack[this.redoStack.length - 1];
    if (!candidate) return { ok: false, code: 'no-w9-batch-redo' };
    if (host && candidate.delta?.schema) {
      const conflict = checkTimelineEntityDelta(host, candidate.delta, 'after');
      if (!conflict.ok) return conflict;
    }

    const command = this.redoStack.pop();
    let result;
    if (typeof command.redo === 'function') {
      result = command.redo();
    } else if (host && command.delta?.schema) {
      const applied = applyTimelineEntityDelta(host, command.delta, 'after');
      if (applied.ok) invalidateTimelineCaches(host);
      result = applied;
    } else {
      this.redoStack.push(command);
      return { ok: false, code: 'w9-batch-redo-host-or-delta-required' };
    }

    if (result?.ok) {
      this.undoStack.push(command);
      if (command.batchKey && command.receipt) {
        this.appliedBatches.set(command.batchKey, {
          receipt: command.receipt,
          committedAt: command.committedAt || null,
        });
      }
      return {
        ...result,
        batchKey: command.batchKey || result.batchKey || null,
        receipt: command.receipt || result.receipt || null,
      };
    }
    this.redoStack.push(command);
    return result || { ok: false, code: 'w9-batch-redo-failed' };
  }

  serialize() {
    const undoStack = this.undoStack.map(toSerializableRecord).filter(Boolean);
    const redoStack = this.redoStack.map(toSerializableRecord).filter(Boolean);
    const appliedBatches = [...this.appliedBatches.entries()].map(([batchKey, value]) => ({
      batchKey,
      receipt: value?.receipt || null,
      committedAt: value?.committedAt || null,
    }));
    if (!undoStack.length && !redoStack.length && !appliedBatches.length) return null;
    return {
      schema: W9_TIMING_BATCH_HISTORY_SCHEMA,
      kind: W9_BATCH_HISTORY_KIND,
      limit: this.limit,
      undoStack,
      redoStack,
      appliedBatches,
    };
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.appliedBatches.clear();
    return { ok: true };
  }

  findAppliedBatch(batchKey) {
    return this.appliedBatches.get(String(batchKey)) || null;
  }
}

export function getW9BatchHistory(host) {
  if (!host) return new W9TimingBatchHistory();
  if (!(host._w9TimingBatchHistory instanceof W9TimingBatchHistory)) {
    host._w9TimingBatchHistory = hydrateTimingBatchHistory(host._w9TimingBatchHistory);
  }
  return host._w9TimingBatchHistory;
}

export function hydrateTimingBatchHistory(raw) {
  if (raw instanceof W9TimingBatchHistory) return raw;
  return new W9TimingBatchHistory({ ...(raw || {}), hydrate: true });
}

export function serializeTimingBatchHistory(history) {
  if (history instanceof W9TimingBatchHistory) return history.serialize();
  if (history && typeof history === 'object') {
    return hydrateTimingBatchHistory(history).serialize();
  }
  return null;
}

function w9EntityIds(command) {
  const delta = command?.delta;
  if (!delta || typeof delta !== 'object') return [];
  const ids = [
    ...(delta.actionNodes || []).map((op) => op.id),
    ...(delta.cameraNodes || []).map((op) => op.id),
    ...(delta.subtitles || []).map((op) => op.id),
  ];
  return [...new Set(ids.map((id) => String(id)).filter(Boolean))];
}

function recordW9BatchEvent(host, type, command, result = {}) {
  if (!host || !command) return null;
  return recordJournalEvent(host, {
    aggregate: W9_BATCH_AGGREGATE,
    type,
    kind: command.kind || W9_BATCH_HISTORY_KIND,
    recordId: command.id || command.batchKey || null,
    batchKey: command.batchKey || null,
    ...(command.commandId ? { commandId: command.commandId } : {}),
    entityIds: w9EntityIds(command),
    ...(result.direction ? { direction: result.direction } : {}),
  });
}

export function undoTimingBatch(host) {
  const history = getW9BatchHistory(host);
  const candidate = history.undoStack[history.undoStack.length - 1] || null;
  const result = history.undo(host);
  if (result?.ok) recordW9BatchEvent(host, 'undo', candidate, result);
  return result;
}

export function redoTimingBatch(host) {
  const history = getW9BatchHistory(host);
  const candidate = history.redoStack[history.redoStack.length - 1] || null;
  const result = history.redo(host);
  if (result?.ok) recordW9BatchEvent(host, 'redo', candidate, result);
  return result;
}

export function getTimingBatchHistory(host) {
  return getW9BatchHistory(host).depth;
}

export function resetTimingBatchHistory(host) {
  if (!host) return { ok: false, code: 'host-required' };
  if (host._w9TimingBatchHistory instanceof W9TimingBatchHistory) {
    host._w9TimingBatchHistory.clear();
  }
  delete host._w9TimingBatchHistory;
  return { ok: true, depth: getTimingBatchHistory(host) };
}

function validateBatch(operations, context) {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { ok: false, code: 'operations-array-required' };
  }

  const seenKeys = new Set();
  for (let index = 0; index < operations.length; index += 1) {
    const op = operations[index];
    const functionPath = deepFindFunction(op);
    if (functionPath) {
      return { ok: false, code: 'operation-must-be-json-serializable', index, functionPath };
    }

    const validation = validateTimelineEditOp(op, context);
    if (!validation.ok) return { ...validation, index };

    if (seenKeys.has(op.idempotencyKey)) {
      return {
        ok: false,
        code: 'duplicate-operation-idempotency-key-in-batch',
        index,
        idempotencyKey: op.idempotencyKey,
      };
    }
    seenKeys.add(op.idempotencyKey);
  }

  // WP14-M1：带伴随键的操作（如会推后下游的时长修改）必须与其伴随操作同批提交，
  // 不允许“只变长不后移”的半截批次。
  for (let index = 0; index < operations.length; index += 1) {
    const companions = operations[index]?.companionKeys;
    if (!Array.isArray(companions) || companions.length === 0) continue;
    const missing = companions.map(String).filter((key) => !seenKeys.has(key));
    if (missing.length) {
      return {
        ok: false,
        code: 'ripple-companion-required',
        index,
        idempotencyKey: operations[index].idempotencyKey,
        missingCompanionKeys: missing,
      };
    }
  }
  return { ok: true };
}

/**
 * 顺序执行 W9 JSON ops。任一失败时恢复整批 before 快照并失效缓存。
 * 成功后命令进入独立 w9-batch 历史；receipt 本身可 JSON 序列化。
 */
export function applyTimingBatch(host, operations, options = {}) {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'host-required' };
  }

  const context = {
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
  };

  const validation = validateBatch(operations, context);
  if (!validation.ok) return validation;

  const history = options.history || getW9BatchHistory(host);
  const batchKey = stableBatchKey(operations, options);
  if (!options.allowReapplyAfterUndo) {
    const existing = history.findAppliedBatch(batchKey);
    if (existing) {
      return {
        ok: true,
        alreadyApplied: true,
        code: 'already-applied',
        batchKey,
        receipt: existing.receipt,
      };
    }
  }

  const before = captureTimelineState(host);
  const executed = [];

  try {
    for (let index = 0; index < operations.length; index += 1) {
      const operation = operations[index];
      const result = executeTimelineEditOp(host, operation, context);
      if (!result.ok) {
        const error = new Error(result.message || result.code || 'timing-op-failed');
        error.result = result;
        error.index = index;
        throw error;
      }
      executed.push({
        index,
        op: operation.op,
        idempotencyKey: operation.idempotencyKey,
        target: operation.target,
        risk: operation.risk || 'safe',
        changed: result.changed !== false,
        before: result.before ?? null,
        after: result.after ?? null,
        shifted: result.shifted || null,
        // WP19-6：coverage 事务的真实相机节点 id/是否新建，供时长账本按已提交事实入账。
        nodeId: result.nodeId ?? null,
        created: result.created === true,
      });
    }
  } catch (error) {
    restoreTimelineState(host, before);
    const cleared = invalidateTimelineCaches(host);
    return {
      ok: false,
      code: error.result?.code || 'timing-batch-failed',
      failedIndex: error.index ?? null,
      failedOp: error.result?.op || operations[error.index]?.op || null,
      detail: error.result || { message: error.message },
      executedCount: executed.length,
      rolledBack: true,
      cleared,
    };
  }

  const after = captureTimelineState(host);
  const delta = captureTimelineEntityDelta(before, after);
  const cleared = invalidateTimelineCaches(host);
  const receipt = {
    schema: W9_TIMING_BATCH_SCHEMA,
    batchKey,
    operationCount: operations.length,
    executed,
    cleared,
    committedAt: options.now || new Date().toISOString(),
  };

  const command = {
    kind: W9_BATCH_HISTORY_KIND,
    schema: W9_TIMING_BATCH_SCHEMA,
    batchKey,
    receipt,
    delta,
    committedAt: receipt.committedAt,
    undo() {
      restoreTimelineState(host, before);
      invalidateTimelineCaches(host);
      return { ok: true, undone: true, batchKey };
    },
    redo() {
      restoreTimelineState(host, after);
      invalidateTimelineCaches(host);
      return { ok: true, redone: true, batchKey };
    },
  };

  const commit = history.commit(command);
  if (!commit.ok) {
    restoreTimelineState(host, before);
    invalidateTimelineCaches(host);
    return commit;
  }
  recordW9BatchEvent(host, 'commit', command, { direction: 'after' });

  return {
    ok: true,
    committed: true,
    code: 'timing-batch-committed',
    batchKey,
    receipt,
    history: history.depth,
    undo: command.undo,
    redo: command.redo,
  };
}

export { W9_EDIT_OP_SCHEMA };
