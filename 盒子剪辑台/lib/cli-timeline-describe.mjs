/**
 * WP09-B：timeline describe 的 Node/CLI 适配层。
 *
 * 纯描述构造在 js/timeline-describe.mjs；本模块只负责把工程文本导入为
 * headless host、组装 CLI/serve 统一回执。不写盘、不修改工程。
 */

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  buildTimelineDescription,
  formatTimelineDescription,
  TIMELINE_DESCRIBE_SCHEMA,
} from '../js/timeline-describe.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { projectionIntervalMap } from '../js/duration-ledger.mjs?v=202612292140';

export const TIMELINE_DESCRIBE_CLI_SCHEMA = 'voxel.cli-w09-timeline-describe/v1';

function projectionForHost(host) {
  try {
    return projectTimeline(host);
  } catch {
    return null;
  }
}

function effectiveIndexForHost(host) {
  const projection = projectionForHost(host);
  return projection ? projectionIntervalMap(projection) : new Map();
}

function okResult(description, human = '') {
  const { schema: domainSchema, ...payload } = description;
  const result = {
    ok: true,
    schema: TIMELINE_DESCRIBE_CLI_SCHEMA,
    descriptionSchema: domainSchema || TIMELINE_DESCRIBE_SCHEMA,
    command: 'timeline.describe',
    ...payload,
  };
  return {
    code: 0,
    result,
    stdout: `${JSON.stringify(result, null, 2)}\n`,
    human,
  };
}

function errorResult(code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: TIMELINE_DESCRIBE_CLI_SCHEMA,
    command: 'timeline.describe',
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: `${JSON.stringify(result, null, 2)}\n`,
    human: `${code}: ${message}`,
  };
}

/** 供 project serve 长会话复用：host 已由会话打开。 */
export function describeTimelineForHost(host, options = {}) {
  if (!host || typeof host !== 'object') {
    return { ok: false, code: 'HOST_REQUIRED', message: 'timeline.describe 需要已打开的工程 host。' };
  }
  const projection = projectionForHost(host);
  const description = buildTimelineDescription(host, {
    trackId: options.trackId,
    kind: options.kind,
    effectiveIndex: projection ? projectionIntervalMap(projection) : new Map(),
    warnings: projection?.diagnostics || [],
  });
  const { schema: domainSchema, ...payload } = description;
  return {
    ok: true,
    schema: TIMELINE_DESCRIBE_CLI_SCHEMA,
    descriptionSchema: domainSchema || TIMELINE_DESCRIBE_SCHEMA,
    command: 'timeline.describe',
    ...payload,
  };
}

/** 一次性 CLI：读取工程文本并输出描述。 */
export function describeTimelineCommand(projectText, options = {}) {
  let imported;
  try {
    imported = createHeadlessCutPlayer(projectText);
  } catch (error) {
    return errorResult('PROJECT_IMPORT_THREW', error.message);
  }
  if (!imported?.imported?.ok || !imported.player) {
    return errorResult(
      imported?.imported?.code || 'PROJECT_IMPORT_FAILED',
      imported?.imported?.error || '工程导入失败',
    );
  }

  const projection = projectionForHost(imported.player);
  const description = buildTimelineDescription(imported.player, {
    trackId: options.trackId,
    kind: options.kind,
    effectiveIndex: projection ? projectionIntervalMap(projection) : new Map(),
    warnings: projection?.diagnostics || [],
  });

  return okResult(description, formatTimelineDescription(description));
}

export function timelineDescribeHelp() {
  return [
    'node cli.mjs timeline describe <project.voxel.json> [--json]',
    '    [--track <trackId>] [--kind <action|camera|caption>]',
    '',
    '只读列出轨道/节点 id、窗口 start/duration/end、playback 策略、锁与身份字段；',
    '不修改工程，不写盘。--json 输出 voxel.timeline-description/v1。',
  ].join('\n');
}
