/**
 * validator-worker.js — 校验器工作线程（供 validator-guard.js 的 validateWithTimeout 使用）
 *
 * 在独立 Worker 线程中运行 building-validator.js 的 validateAndFix，
 * 主线程可通过终止 Worker 实现真正的超时保护，避免校验器因异常输入
 * （如 NaN 坐标导致的 while 死循环）挂死整个服务。
 *
 * 纯 ESM 模块。通过 parentPort 接收 {blocks, programme}，postMessage 返回结果。
 */
import { parentPort, workerData } from 'node:worker_threads';
import { validateAndFix } from './building-validator.js?v=202612292140';

try {
  const { blocks, programme } = workerData || {};
  const result = validateAndFix(blocks || [], programme || null);
  parentPort.postMessage({ ok: true, ...result });
} catch (e) {
  parentPort.postMessage({ ok: false, error: e?.message || String(e), blocks: [], report: null });
}
