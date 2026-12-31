/**
 * W8UI-02：普通时间轴编辑手势的有限撤销/重做栈。
 *
 * 与 ScheduleHistory 分开：这里的一条命令对应一次用户拖拽手势（连续 preview 合并为
 * 一次 commit），不是 W8 schedule report / ripple / walk 调度事务。命令快照域复用
 * timeline-transaction 的 capture/restore，避免两套时间线恢复字段漂移。
 */

export const TIMELINE_EDIT_COMMAND_SCHEMA = 'voxel.timeline-edit-command/v1';
export const TIMELINE_EDIT_HISTORY_SCHEMA = 'voxel.timeline-edit-history/v1';

export class TimelineEditHistory {
  constructor({ limit = 50 } = {}) {
    this.schema = TIMELINE_EDIT_HISTORY_SCHEMA;
    this.limit = Number.isInteger(limit) && limit > 0 ? limit : 50;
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

  commit(command) {
    if (!command || typeof command.undo !== 'function'
      || typeof command.redo !== 'function'
      || command.status !== 'committed') {
      return { ok: false, code: 'timeline-edit-commit-invalid' };
    }
    this.undoStack.push(command);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    return { ok: true, depth: this.depth };
  }

  undo() {
    const command = this.undoStack.pop();
    if (!command) return { ok: false, code: 'no-timeline-edit-undo' };
    const result = command.undo();
    if (result && result.ok) {
      this.redoStack.push(command);
      return result;
    }
    this.undoStack.push(command);
    return result || { ok: false, code: 'timeline-edit-undo-failed' };
  }

  redo() {
    const command = this.redoStack.pop();
    if (!command) return { ok: false, code: 'no-timeline-edit-redo' };
    const result = command.redo();
    if (result && result.ok) {
      this.undoStack.push(command);
      return result;
    }
    this.redoStack.push(command);
    return result || { ok: false, code: 'timeline-edit-redo-failed' };
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }
}

export default TimelineEditHistory;
