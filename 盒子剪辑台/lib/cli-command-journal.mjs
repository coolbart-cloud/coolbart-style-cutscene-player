/**
 * W11 WP08-C3d：统一命令日志只读检查命令。
 *
 * 不提供手工改栈/删事件能力：AI 与人类只能通过既有 apply/undo/redo 事务推进历史，
 * 避免命令面绕过冲突屏障和持久化归一化。
 */

import path from 'node:path';
import { importVersioned } from './asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');

// WP14-K：与浏览器/CLI 其它入口同带 asset-version.json 的 ?v= 戳，
// 避免同一份 durable-command-journal 被载成两个实例（instanceof 失配后聚合栈读成 0）。
const { createHeadlessCutPlayer } = await importVersioned(path.join(ROOT, 'lib/headless-cut-player.mjs'));
const {
  W11_COMMAND_JOURNAL_SCHEMA,
  W10_COMBAT_AGGREGATE,
  W9_BATCH_AGGREGATE,
  getCommandJournal,
} = await importVersioned(path.join(ROOT, 'js/durable-command-journal.mjs'));
const { getTimingBatchHistory } = await importVersioned(path.join(ROOT, 'js/timing-batch-transaction.mjs'));
const { inspectW10DerivedArtifacts } = await importVersioned(path.join(ROOT, 'js/w10-derived-status.mjs'));

export const COMMAND_JOURNAL_INSPECT_SCHEMA = 'voxel.cli-command-journal-inspect/v1';

function failure(code, message, details = {}) {
  return {
    code: 1,
    result: {
      ok: false,
      schema: COMMAND_JOURNAL_INSPECT_SCHEMA,
      error: { code, message, ...details },
    },
    stdout: JSON.stringify({ ok: false, schema: COMMAND_JOURNAL_INSPECT_SCHEMA, error: { code, message, ...details } }, null, 2),
    human: `journal inspect failed: ${message}`,
  };
}

export function inspectCommandJournal(projectText) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return failure('PROJECT_IMPORT_THREW', error.message);
  }
  if (!imported?.imported?.ok) {
    return failure(
      imported.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported.imported?.error || '工程导入失败',
    );
  }

  const host = imported.player;
  const journal = getCommandJournal(host);
  const w10Depth = journal.depth(W10_COMBAT_AGGREGATE);
  const w9JournalDepth = journal.depth(W9_BATCH_AGGREGATE);
  const w9RuntimeDepth = getTimingBatchHistory(host);
  const derived = inspectW10DerivedArtifacts(host);
  const events = journal.timeline();

  const result = {
    ok: true,
    schema: COMMAND_JOURNAL_INSPECT_SCHEMA,
    journalSchema: W11_COMMAND_JOURNAL_SCHEMA,
    eventSeq: journal.eventSeq || 0,
    aggregates: {
      w10Combat: w10Depth,
      // W9 栈真源仍是 W9 history 自身；journal aggregate 只在旧/直接序列化场景存在。
      w9Batch: w9RuntimeDepth?.undo || w9RuntimeDepth?.redo ? w9RuntimeDepth : w9JournalDepth,
    },
    appliedCommandCount: journal.appliedCommandIds.size,
    eventCount: events.length,
    events,
    derived: {
      w10Bakes: derived.summary,
      items: derived.bakes,
    },
  };

  const lines = [
    `journal eventSeq=${result.eventSeq} events=${result.eventCount}`,
    `w10 undo/redo=${w10Depth.undo}/${w10Depth.redo}; w9 undo/redo=${result.aggregates.w9Batch.undo}/${result.aggregates.w9Batch.redo}`,
    `w10 bake current/stale/invalid=${derived.summary.current}/${derived.summary.stale}/${derived.summary.invalid}`,
  ];
  if (derived.summary.stale || derived.summary.invalid || derived.summary.missingEndpoints) {
    lines.push('derived warnings: stale/invalid/missing endpoint bakes should be re-baked or cleared via explicit combat commands.');
  }

  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: lines.join('\n'),
  };
}

export function commandJournalHelp() {
  return [
    '命令日志只读检查：',
    '  node cli.mjs journal show <project.voxel.json> [--json]',
    '',
    '输出跨 W9/W10 生命周期事件顺序、各聚合 undo/redo 深度，以及 W10 bake 派生指纹状态。',
    '本命令不修改工程，也不提供手工改历史栈入口。',
  ].join('\n');
}
