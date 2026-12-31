/**
 * WP13-B：跨聚合阶段事务检查点（浏览器/Node 共用内存模块）。
 *
 * 背景：W9 时间批次、coverage W9 批次、W8 调度事务、W10 bake 修复各自有撤销栈，
 * 但一次覆盖多个阶段的提交没有共同的“失败即回到开始前”边界。本模块只做一件事：
 * 在阶段链开始前捕获所有已知聚合的可恢复状态，失败时整组恢复：
 *   - 时间线快照：复用 timeline-transaction.captureTimelineState/restoreTimelineState；
 *   - W9 批次历史：复用 serializeTimingBatchHistory/hydrateTimingBatchHistory；
 *   - W8 调度历史栈：浅拷贝 undoStack/redoStack 数组引用（事务对象本身不改）；
 *   - W10 配对历史：拷贝 host._w10PairHistory 数组；
 *   - W11 命令账本：复用 serializeCommandJournal/hydrateCommandJournal。
 *
 * 边界：
 *   - 不是两阶段提交/分布式事务，只覆盖本进程内存宿主；
 *   - 不负责决定何时回滚（由 playback-stage-session 的 atomic run 模式调用）；
 *   - 不自动删 W10 edge/bake 等数据，只恢复到检查点；恢复后 token 由会话重投影。
 */

import {
  captureTimelineState,
  restoreTimelineState,
  invalidateTimelineCaches,
} from './timeline-transaction.mjs?v=202612292140';
import {
  getW9BatchHistory,
  serializeTimingBatchHistory,
  hydrateTimingBatchHistory,
} from './timing-batch-transaction.mjs?v=202612292140';
import {
  serializeCommandJournal,
  hydrateCommandJournal,
} from './durable-command-journal.mjs?v=202612292140';

export const STAGE_TRANSACTION_CHECKPOINT_SCHEMA = 'voxel.stage-transaction-checkpoint/v1';

function copyArray(value) {
  return Array.isArray(value) ? [...value] : null;
}

/**
 * 捕获跨聚合检查点。只读：不创建任何历史对象（getW9BatchHistory 未初始化时会挂空历史，
 * 恢复时也会写回等价的空历史；对未初始化宿主 capture 后可安全 restore）。
 */
export function captureStageCheckpoint(host) {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'stage-checkpoint-host-required' };
  }
  const scheduleHistory = host._scheduleHistory && typeof host._scheduleHistory === 'object'
    ? {
      undoStack: copyArray(host._scheduleHistory.undoStack) || [],
      redoStack: copyArray(host._scheduleHistory.redoStack) || [],
    }
    : null;

  const w9History = serializeTimingBatchHistory(getW9BatchHistory(host));
  const journal = serializeCommandJournal(host._w11CommandJournal);

  return {
    ok: true,
    schema: STAGE_TRANSACTION_CHECKPOINT_SCHEMA,
    capturedAt: new Date().toISOString(),
    timeline: captureTimelineState(host),
    w9History,
    hadScheduleHistory: Boolean(scheduleHistory),
    scheduleHistory,
    hadW10PairHistory: Array.isArray(host._w10PairHistory),
    w10PairHistory: copyArray(host._w10PairHistory),
    w11Journal: journal,
  };
}

/**
 * 把宿主恢复到检查点。返回被失效的缓存清单；不改投影/会话对象本身。
 */
export function restoreStageCheckpoint(host, checkpoint) {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'stage-checkpoint-host-required' };
  }
  if (!checkpoint || checkpoint.schema !== STAGE_TRANSACTION_CHECKPOINT_SCHEMA || !checkpoint.timeline) {
    return { ok: false, code: 'stage-checkpoint-invalid' };
  }

  restoreTimelineState(host, checkpoint.timeline);

  // W9 批次历史：反序列化为新历史实例（undoStack 即已应用批次幂等表来源）。
  host._w9TimingBatchHistory = hydrateTimingBatchHistory(checkpoint.w9History || null);

  // W8 调度历史：捕获时不存在则删掉本阶段新建的实例。
  if (checkpoint.hadScheduleHistory && checkpoint.scheduleHistory && host._scheduleHistory) {
    host._scheduleHistory.undoStack = [...(checkpoint.scheduleHistory.undoStack || [])];
    host._scheduleHistory.redoStack = [...(checkpoint.scheduleHistory.redoStack || [])];
  } else if (!checkpoint.hadScheduleHistory) {
    delete host._scheduleHistory;
  }

  // W10 配对历史。
  if (checkpoint.hadW10PairHistory) {
    host._w10PairHistory = [...(checkpoint.w10PairHistory || [])];
  } else {
    delete host._w10PairHistory;
  }

  // W11 统一命令账本。
  host._w11CommandJournal = hydrateCommandJournal(checkpoint.w11Journal || null);

  const cleared = invalidateTimelineCaches(host);
  return { ok: true, restored: true, cleared };
}

/** 轻量差异摘要：给 atomic run 报告“哪些东西被恢复了”。 */
export function summarizeCheckpointRestore(checkpoint, restoreResult) {
  return {
    schema: STAGE_TRANSACTION_CHECKPOINT_SCHEMA,
    restored: restoreResult?.restored === true,
    hadW9History: Boolean(checkpoint?.w9History?.undoStack?.length || checkpoint?.w9History?.appliedCommandIds?.length),
    hadScheduleHistory: checkpoint?.hadScheduleHistory === true,
    hadW10PairHistory: checkpoint?.hadW10PairHistory === true,
    hadW11Journal: Boolean(checkpoint?.w11Journal),
    clearedCaches: restoreResult?.cleared || [],
  };
}