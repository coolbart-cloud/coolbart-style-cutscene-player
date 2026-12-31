/**
 * headless-cut-player.mjs — CLI 专用的无渲染 CutPlayer 数据宿主。
 *
 * 只关闭浏览器渲染初始化；工程导入、宏解析、调度事务、sidecar 合并和导出仍走
 * 与工作台相同的 CutPlayer 方法，避免 CLI 另写一套节点序列化/事务模型。
 */

import { CutPlayer } from '../js/cut-player.js?v=202612292140';

let patched = false;

export function createHeadlessCutPlayer(projectText = null) {
  if (!patched) {
    // 与 P-w8-project-persistence / P-w8-timeline-transaction 的 Node 宿主做法一致。
    CutPlayer.prototype._init = function initHeadlessDataOnly() {};
    patched = true;
  }

  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  let imported = null;

  if (projectText != null) {
    imported = player.importProjectDocument(projectText);
    if (!imported?.ok) {
      const error = new Error(imported?.error || 'PROJECT_IMPORT_FAILED');
      error.code = imported?.code || 'PROJECT_IMPORT_FAILED';
      error.importResult = imported;
      throw error;
    }
  }

  return { player, imported, CutPlayer };
}
