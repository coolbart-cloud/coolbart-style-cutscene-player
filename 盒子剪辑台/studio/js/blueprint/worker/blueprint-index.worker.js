/**
 * blueprint-index.worker.js — WP36-2 在 Web Worker 中执行分区索引，避免阻塞影棚主线程。
 * 消息: { buffer:ArrayBuffer, filename, tileSize?, previewSize? }
 * 回传: { type:'progress'|'done'|'error', ... }
 */
import { openBlueprint } from '../blueprint-readers.js';
import { buildAtlas } from '../atlas.js';

self.onmessage = async (ev) => {
  const { buffer, filename, tileSize, previewSize } = ev.data || {};
  try {
    const bp = await openBlueprint(new Uint8Array(buffer), filename || '');
    let lastPost = 0;
    const atlas = buildAtlas(bp, {
      tileSize, previewSize,
      onProgress: (p) => {
        const now = Date.now();
        if (now - lastPost > 120) { lastPost = now; self.postMessage({ type: 'progress', ...p }); }
      },
    });
    self.postMessage({ type: 'done', atlas });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e && e.message || e) });
  }
};