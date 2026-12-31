/**
 * W11 WP08-C3：可持久化的聚合命令日志。
 *
 * 设计边界：
 * - 这里只负责有序 undo/redo 栈、命令幂等 id 与工程序列化；不理解 W9/W10 领域。
 * - 各聚合（w10Combat / 后续 w9Batch）自己产生可 JSON 化的逆操作载荷，禁止把
 *   undo()/redo() 闭包放进工程文档。
 * - 栈保留上限是工程文件体积保护，不是业务审计；需要审计时应另接 append-only 事件流。
 */

export const W11_COMMAND_JOURNAL_SCHEMA = 'voxel.w11-command-journal/v1';
export const W11_COMMAND_EVENT_SCHEMA = 'voxel.w11-command-event/v1';
export const W10_COMBAT_AGGREGATE = 'w10Combat';
export const W9_BATCH_AGGREGATE = 'w9Batch';
export const DEFAULT_COMMAND_HISTORY_LIMIT = 20;
export const DEFAULT_COMMAND_EVENT_LIMIT = 200;

function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function normalizeStack(raw, limit) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.kind === 'string')
    .slice(-limit)
    .map((entry) => cloneJson(entry));
}

function normalizeEvents(raw, limit) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((event) => event && typeof event === 'object' && typeof event.type === 'string')
    .slice(-limit)
    .map((event) => cloneJson(event));
}

export class AggregateCommandJournal {
  constructor(raw = null, options = {}) {
    this.schema = W11_COMMAND_JOURNAL_SCHEMA;
    this.version = 1;
    this.limits = {
      [W10_COMBAT_AGGREGATE]: Number.isInteger(options.w10Limit) && options.w10Limit > 0
        ? options.w10Limit
        : DEFAULT_COMMAND_HISTORY_LIMIT,
      ...(options.limits || {}),
    };
    this.aggregates = new Map();
    this.appliedCommandIds = new Map();
    this.eventLimit = Number.isInteger(options.eventLimit) && options.eventLimit > 0
      ? options.eventLimit
      : DEFAULT_COMMAND_EVENT_LIMIT;
    this.eventSeq = 0;
    this.events = [];

    const source = raw && typeof raw === 'object' ? raw : {};
    const aggregates = source.aggregates && typeof source.aggregates === 'object'
      ? source.aggregates
      : {};
    for (const [name, bucket] of Object.entries(aggregates)) {
      this.ensure(name, bucket);
    }
    if (Array.isArray(source.appliedCommandIds)) {
      for (const item of source.appliedCommandIds) {
        if (item && typeof item.commandId === 'string') {
          this.appliedCommandIds.set(item.commandId, cloneJson(item));
        }
      }
    }
    this.events = normalizeEvents(source.events, this.eventLimit);
    this.eventSeq = Number.isInteger(source.eventSeq) && source.eventSeq > 0
      ? source.eventSeq
      : this.events.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0);
  }

  ensure(name, rawBucket = null) {
    let bucket = this.aggregates.get(name);
    if (!bucket) {
      const limit = this.limits[name] || DEFAULT_COMMAND_HISTORY_LIMIT;
      const source = rawBucket && typeof rawBucket === 'object' ? rawBucket : {};
      bucket = {
        undoStack: normalizeStack(source.undoStack, limit),
        redoStack: normalizeStack(source.redoStack, limit),
      };
      this.aggregates.set(name, bucket);
    }
    return bucket;
  }

  limitFor(name) {
    return this.limits[name] || DEFAULT_COMMAND_HISTORY_LIMIT;
  }

  append(name, entry = {}) {
    if (!name) throw new Error('command journal aggregate name required');
    if (!entry || typeof entry.kind !== 'string') {
      throw new Error('command journal entry.kind required');
    }
    const bucket = this.ensure(name);
    const limit = this.limitFor(name);
    const seq = bucket.undoStack.reduce((max, item) => Math.max(max, Number(item.seq) || 0), 0)
      + bucket.redoStack.reduce((max, item) => Math.max(max, Number(item.seq) || 0), 0)
      + 1;
    const record = {
      id: entry.id || `${name}-${Date.now().toString(36)}-${seq}`,
      seq,
      committedAt: entry.committedAt || new Date().toISOString(),
      ...cloneJson(entry),
    };
    bucket.undoStack.push(record);
    while (bucket.undoStack.length > limit) bucket.undoStack.shift();
    // 新命令会使既有 redo 分支失效，与标准 undo/redo 语义一致。
    bucket.redoStack = [];
    if (record.commandId) {
      this.appliedCommandIds.set(String(record.commandId), {
        commandId: String(record.commandId),
        aggregate: name,
        id: record.id,
        kind: record.kind,
        committedAt: record.committedAt,
      });
    }
    return record;
  }

  /** 同进程内存完整快照撤销后，只同步日志栈位置，避免重复应用逆操作。 */
  markUndone(name, recordId) {
    const bucket = this.ensure(name);
    const index = recordId
      ? bucket.undoStack.findIndex((item) => String(item.id) === String(recordId))
      : bucket.undoStack.length - 1;
    if (index < 0 || index !== bucket.undoStack.length - 1) return null;
    const record = bucket.undoStack.pop();
    bucket.redoStack.push(record);
    return record;
  }

  undo(name) {
    const bucket = this.ensure(name);
    const record = bucket.undoStack.pop();
    if (!record) return null;
    bucket.redoStack.push(record);
    return record;
  }

  redo(name) {
    const bucket = this.ensure(name);
    const record = bucket.redoStack.pop();
    if (!record) return null;
    bucket.undoStack.push(record);
    return record;
  }

  depth(name) {
    const bucket = this.ensure(name);
    return {
      undo: bucket.undoStack.length,
      redo: bucket.redoStack.length,
      limit: this.limitFor(name),
    };
  }

  findCommand(commandId) {
    return this.appliedCommandIds.get(String(commandId)) || null;
  }

  /**
   * 追加跨聚合生命周期事件。事件流只用于顺序审计/AI 读取，不参与 undo 栈恢复；
   * 因此 undo/redo 失败回滚也可由调用方显式记录 compensation 事件。
   */
  recordEvent(event = {}) {
    if (!event || typeof event !== 'object') {
      throw new Error('command event payload required');
    }
    if (!event.aggregate || typeof event.aggregate !== 'string') {
      throw new Error('command event.aggregate required');
    }
    if (!event.type || typeof event.type !== 'string') {
      throw new Error('command event.type required');
    }
    this.eventSeq += 1;
    const record = {
      ...cloneJson(event),
      schema: W11_COMMAND_EVENT_SCHEMA,
      seq: this.eventSeq,
      at: event.at || new Date().toISOString(),
      aggregate: event.aggregate,
      type: event.type,
    };
    this.events.push(record);
    while (this.events.length > this.eventLimit) this.events.shift();
    return record;
  }

  timeline() {
    return cloneJson(this.events);
  }

  serialize() {
    const aggregates = {};
    for (const [name, bucket] of this.aggregates.entries()) {
      if (!bucket.undoStack.length && !bucket.redoStack.length) continue;
      aggregates[name] = {
        undoStack: cloneJson(bucket.undoStack),
        redoStack: cloneJson(bucket.redoStack),
      };
    }
    const appliedCommandIds = [...this.appliedCommandIds.values()];
    const events = cloneJson(this.events);
    if (!Object.keys(aggregates).length && !appliedCommandIds.length && !events.length) {
      return null;
    }
    return {
      schema: W11_COMMAND_JOURNAL_SCHEMA,
      version: this.version,
      ...(this.eventSeq ? { eventSeq: this.eventSeq } : {}),
      ...(Object.keys(aggregates).length ? { aggregates } : {}),
      ...(appliedCommandIds.length ? { appliedCommandIds } : {}),
      ...(events.length ? { events } : {}),
    };
  }
}

export function getCommandJournal(host) {
  if (!host || typeof host !== 'object') return new AggregateCommandJournal();
  if (!(host._w11CommandJournal instanceof AggregateCommandJournal)) {
    host._w11CommandJournal = new AggregateCommandJournal(host._w11CommandJournal || null);
  }
  return host._w11CommandJournal;
}

export function hydrateCommandJournal(raw) {
  return new AggregateCommandJournal(raw || null);
}

export function serializeCommandJournal(journal) {
  if (journal instanceof AggregateCommandJournal) return journal.serialize();
  return new AggregateCommandJournal(journal || null).serialize();
}

/** 供 W9 等自有历史栈的聚合把生命周期事件写入统一顺序账本。 */
export function recordJournalEvent(host, event = {}) {
  if (!host) return null;
  return getCommandJournal(host).recordEvent(event);
}
