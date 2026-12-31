/**
 * W8-8c：仅调度事务的有限撤销/重做栈。
 *
 * 不接管文本输入、拖拽、删除节点；入栈对象是 TimelineTransaction 实例，
 * 由其自身快照保证整组恢复。新事务提交会清空 redo 分支。
 */

export const SCHEDULE_HISTORY_SCHEMA = 'voxel.schedule-history/v1';

export class ScheduleHistory {
  constructor({ limit = 20 } = {}) {
    this.schema = SCHEDULE_HISTORY_SCHEMA;
    this.limit = Number.isInteger(limit) && limit > 0 ? limit : 20;
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  get depth() {
    return { undo: this.undoStack.length, redo: this.redoStack.length, limit: this.limit };
  }

  /** 只接收已提交且可 undo 的事务；超出容量丢弃最旧快照。 */
  commit(transaction) {
    if (!transaction || typeof transaction.undo !== 'function'
      || transaction.status !== 'committed') {
      return { ok: false, code: 'history-commit-invalid' };
    }
    this.undoStack.push(transaction);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    return { ok: true, depth: this.depth };
  }

  undo() {
    const tx = this.undoStack.pop();
    if (!tx) return { ok: false, code: 'no-undo' };
    const result = tx.undo();
    if (result && result.ok) {
      this.redoStack.push(tx);
      return result;
    }
    // undo 失败时放回栈顶，避免事务从历史中消失。
    this.undoStack.push(tx);
    return result || { ok: false, code: 'undo-failed' };
  }

  redo() {
    const tx = this.redoStack.pop();
    if (!tx) return { ok: false, code: 'no-redo' };
    const result = tx.redo();
    if (result && result.ok) {
      this.undoStack.push(tx);
      return result;
    }
    this.redoStack.push(tx);
    return result || { ok: false, code: 'redo-failed' };
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }
}

export default ScheduleHistory;
