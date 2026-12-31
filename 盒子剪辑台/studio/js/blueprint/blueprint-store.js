/**
 * blueprint-store.js — WP36-5 分层存储适配层（结构化版）。
 * 存储结构：
 *   1) localStorage：轻量目录索引（最多 60 条元数据，不放蓝图字节与 Atlas 像素）。
 *   2) IndexedDB v2：metas（元数据 + Atlas 摘要）与 sources（原始压缩字节）分仓，按 key 关联。
 *   3) 5010 本地服务端：蓝图暂存库/index.json + items/<key>/{meta.json,source.bin,atlas.json}。
 * 路由规则：默认 ≤32MB → IndexedDB；超过阈值 → 服务端硬盘。该模块不依赖 Three.js。
 */
export const STORE_IDB_NAME = 'tailorrig_blueprint_store';
export const STORE_IDB_VERSION = 2;
export const STORE_IDB_ITEMS = 'items';
export const STORE_IDB_METAS = 'metas';
export const STORE_IDB_SOURCES = 'sources';
export const STORE_META_LS_KEY = 'tailorrig.blueprint.store.index';
export const SERVER_STORE_THRESHOLD = 32 * 1024 * 1024;

export function chooseStorageTier(size) {
  return Number(size) > SERVER_STORE_THRESHOLD ? 'server' : 'idb';
}

export function sanitizeMeta(meta = {}) {
  return {
    key: String(meta.key || ''),
    name: String(meta.name || 'unnamed').slice(0, 160),
    size: Number(meta.size) || 0,
    format: String(meta.format || ''),
    width: Number(meta.width) || 0,
    height: Number(meta.height) || 0,
    length: Number(meta.length) || 0,
    tileSize: Number(meta.tileSize) || 128,
    cols: Number(meta.cols) || 0,
    rows: Number(meta.rows) || 0,
    tier: meta.tier || 'idb',
    savedAt: String(meta.savedAt || new Date().toISOString()),
  };
}

/** 抽取可落盘的 Atlas 摘要（去掉 256×256 预览像素数组，避免元数据膨胀）。 */
export function sanitizeAtlasSummary(atlas) {
  if (!atlas || typeof atlas !== 'object') return null;
  return {
    version: Number(atlas.version) || 1,
    source: atlas.source || {},
    tileSize: Number(atlas.tileSize) || 128,
    cols: Number(atlas.cols) || 0,
    rows: Number(atlas.rows) || 0,
    tiles: Array.isArray(atlas.tiles) ? atlas.tiles : [],
    totals: atlas.totals || {},
    indexMs: Number(atlas.indexMs) || 0,
  };
}

function toHex(buf) {
  const a = new Uint8Array(buf); let s = '';
  for (let i = 0; i < a.length; i++) s += a[i].toString(16).padStart(2, '0');
  return s;
}

export async function computeBlueprintKey(buffer, name = 'bp') {
  try {
    if (globalThis.crypto && globalThis.crypto.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
      return 'bp_' + toHex(digest).slice(0, 24);
    }
  } catch (e) { /* 非安全上下文回退 */ }
  const base = String(name).replace(/[^A-Za-z0-9]/g, '_').slice(0, 16) || 'bp';
  return ('bp_' + base + '_' + Date.now()).slice(0, 48);
}

export function upsertMetaIndex(meta, storage = globalThis.localStorage) {
  const m = sanitizeMeta(meta);
  let list = [];
  try { list = JSON.parse(storage.getItem(STORE_META_LS_KEY) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  list = list.filter((x) => x && x.key !== m.key);
  list.unshift(m);
  if (list.length > 60) list = list.slice(0, 60);
  try { storage.setItem(STORE_META_LS_KEY, JSON.stringify(list)); } catch (e) { /* 配额不足不阻断 */ }
  return m;
}

export function readMetaIndex(storage = globalThis.localStorage) {
  try { const list = JSON.parse(storage.getItem(STORE_META_LS_KEY) || '[]'); return Array.isArray(list) ? list : []; } catch (e) { return []; }
}

export function removeMetaIndex(key, storage = globalThis.localStorage) {
  const list = readMetaIndex(storage).filter((x) => x && x.key !== key);
  try { storage.setItem(STORE_META_LS_KEY, JSON.stringify(list)); } catch (e) { /* 忽略 */ }
  return list;
}

/* ================= IndexedDB v2：metas + sources 分仓 ================= */
function openIdb() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('当前环境不支持 IndexedDB')); return; }
    const req = indexedDB.open(STORE_IDB_NAME, STORE_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_IDB_METAS)) db.createObjectStore(STORE_IDB_METAS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_IDB_SOURCES)) db.createObjectStore(STORE_IDB_SOURCES, { keyPath: 'key' });
      // v1 → v2 迁移：旧 items 同条含 meta+bytes，拆到 metas 与 sources
      if (db.objectStoreNames.contains(STORE_IDB_ITEMS)) {
        const tx = req.transaction;
        const oldStore = tx.objectStore(STORE_IDB_ITEMS);
        const metas = tx.objectStore(STORE_IDB_METAS);
        const sources = tx.objectStore(STORE_IDB_SOURCES);
        const cur = oldStore.openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) return;
          const old = c.value || {};
          if (old.key) {
            const { bytes, ...rest } = old;
            metas.put(sanitizeMeta({ ...rest, tier: 'idb' }));
            if (bytes) sources.put({ key: old.key, bytes });
          }
          c.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('IndexedDB 打开失败: ' + (req.error && req.error.message || '')));
  });
}

export async function saveToIdb(key, buffer, meta = {}, atlas = null) {
  const db = await openIdb();
  try {
    const m = sanitizeMeta({ ...meta, key, size: buffer.byteLength || buffer.length || meta.size, tier: 'idb', savedAt: new Date().toISOString() });
    const atlasSummary = sanitizeAtlasSummary(atlas || meta.atlas || null);
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_IDB_METAS, STORE_IDB_SOURCES], 'readwrite');
      tx.objectStore(STORE_IDB_METAS).put({ ...m, hasAtlas: !!atlasSummary, atlas: atlasSummary });
      tx.objectStore(STORE_IDB_SOURCES).put({ key, bytes: buffer.slice(0), size: buffer.byteLength || 0 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error('IndexedDB 写入失败: ' + (tx.error && tx.error.message || '')));
      tx.onabort = () => reject(new Error('IndexedDB 写入被中止（可能超出配额）'));
    });
    upsertMetaIndex(m);
    return m;
  } finally { db.close(); }
}

export async function loadFromIdb(key) {
  const db = await openIdb();
  try {
    const r = await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_IDB_METAS, STORE_IDB_SOURCES], 'readonly');
      const mreq = tx.objectStore(STORE_IDB_METAS).get(key);
      const sreq = tx.objectStore(STORE_IDB_SOURCES).get(key);
      tx.oncomplete = () => resolve({ meta: mreq.result || null, src: sreq.result || null });
      tx.onerror = () => reject(new Error('IndexedDB 读取失败: ' + (tx.error && tx.error.message || '')));
    });
    if (!r.meta || !r.src || !r.src.bytes) return null;
    return { ...sanitizeMeta(r.meta), bytes: r.src.bytes, atlas: r.meta.atlas || null };
  } finally { db.close(); }
}

export async function listIdb() {
  const db = await openIdb();
  try {
    const all = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_IDB_METAS, 'readonly');
      const req = tx.objectStore(STORE_IDB_METAS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(new Error('IndexedDB 列表失败: ' + (req.error && req.error.message || '')));
    });
    return all.map((x) => sanitizeMeta(x)).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  } finally { db.close(); }
}

export async function deleteFromIdb(key) {
  const db = await openIdb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_IDB_METAS, STORE_IDB_SOURCES], 'readwrite');
      tx.objectStore(STORE_IDB_METAS).delete(key);
      tx.objectStore(STORE_IDB_SOURCES).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error('IndexedDB 删除失败'));
    });
    removeMetaIndex(key);
  } finally { db.close(); }
}

/* ================= 服务端本地硬盘库 ================= */
export async function saveToServer(key, buffer, meta = {}, atlas = null, fetchImpl = fetch) {
  const m = sanitizeMeta({ ...meta, key, size: buffer.byteLength || buffer.length || meta.size, tier: 'server', savedAt: new Date().toISOString() });
  const headers = {
    'Content-Type': 'application/octet-stream',
    'X-Blueprint-Name': encodeURIComponent(m.name),
    'X-Blueprint-Format': encodeURIComponent(m.format),
    'X-Blueprint-Width': String(m.width),
    'X-Blueprint-Height': String(m.height),
    'X-Blueprint-Length': String(m.length),
    'X-Blueprint-TileSize': String(m.tileSize),
    'X-Blueprint-Cols': String(m.cols),
    'X-Blueprint-Rows': String(m.rows),
  };
  const resp = await fetchImpl('/api/blueprint-store/save?key=' + encodeURIComponent(key), { method: 'POST', headers, body: buffer });
  const j = await resp.json();
  if (!resp.ok || !j.ok) throw new Error(j.error || ('服务端保存失败 HTTP ' + resp.status));
  const audit = sanitizeAtlasSummary(atlas || meta.atlas || null);
  if (audit) {
    const aresp = await fetchImpl('/api/blueprint-store/atlas?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(audit),
    });
    const aj = await aresp.json();
    if (!aresp.ok || !aj.ok) throw new Error('源文件已保存，但 atlas.json 写入失败：' + (aj.error || aresp.status));
  }
  const saved = sanitizeMeta({ ...j.item, tier: 'server' });
  upsertMetaIndex(saved);
  return saved;
}

export async function listServer(fetchImpl = fetch) {
  const resp = await fetchImpl('/api/blueprint-store/list', { signal: AbortSignal.timeout(5000) });
  const j = await resp.json();
  if (!resp.ok || !j.ok) throw new Error(j.error || '服务端蓝图列表读取失败');
  return (j.items || []).map((x) => sanitizeMeta({ ...x, tier: 'server' }));
}

export async function loadFromServer(key, fetchImpl = fetch) {
  const resp = await fetchImpl('/api/blueprint-store/file?key=' + encodeURIComponent(key), { signal: AbortSignal.timeout(30000) });
  if (!resp.ok) throw new Error('服务端蓝图读取失败 HTTP ' + resp.status);
  const buffer = await resp.arrayBuffer();
  let meta = { key, name: key, tier: 'server' };
  try { meta = sanitizeMeta({ ...JSON.parse(decodeURIComponent(resp.headers.get('X-Blueprint-Meta') || '{}')), key, tier: 'server' }); } catch (e) { /* 回退 */ }
  return { buffer, meta };
}

export async function loadAtlasFromServer(key, fetchImpl = fetch) {
  const resp = await fetchImpl('/api/blueprint-store/atlas?key=' + encodeURIComponent(key), { signal: AbortSignal.timeout(10000) });
  const j = await resp.json();
  if (!resp.ok || !j.ok) throw new Error(j.error || '服务端 Atlas 读取失败');
  return j.atlas || null;
}

export async function deleteFromServer(key, fetchImpl = fetch) {
  const resp = await fetchImpl('/api/blueprint-store/delete?key=' + encodeURIComponent(key), { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  const j = await resp.json().catch(() => ({}));
  if (!resp.ok || j.ok === false) throw new Error(j.error || '服务端蓝图删除失败');
  removeMetaIndex(key);
  return true;
}

export function mergeStoredLibraries(idbList = [], serverList = []) {
  const out = [];
  for (const x of idbList) out.push({ ...sanitizeMeta(x), tier: 'idb' });
  for (const x of serverList) out.push({ ...sanitizeMeta(x), tier: 'server' });
  return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

export default {
  chooseStorageTier, sanitizeMeta, sanitizeAtlasSummary, computeBlueprintKey, upsertMetaIndex, readMetaIndex, removeMetaIndex,
  saveToIdb, loadFromIdb, listIdb, deleteFromIdb,
  saveToServer, listServer, loadFromServer, loadAtlasFromServer, deleteFromServer, mergeStoredLibraries,
};