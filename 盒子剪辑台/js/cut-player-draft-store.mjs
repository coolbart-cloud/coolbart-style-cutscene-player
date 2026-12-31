/**
 * cut-player-draft-store.mjs — 剪辑台本地草稿存储适配器（IndexedDB 优先，localStorage 降级）。
 *
 * 只负责持久化，不决定“何时算脏/何时恢复”；项目键、基线/当前快照的语义由剪辑台会话层持有。
 * 记录结构（voxel.cut-player-draft/v1）：
 *   { schema, projectKey, projectLabel, source, updatedAt, baselineDoc, currentDoc,
 *     baseFingerprint, currentFingerprint, dirty }
 */

export const DRAFT_SCHEMA = 'voxel.cut-player-draft/v1';
export const DRAFT_DB_NAME = 'voxel-cut-player-drafts';
export const DRAFT_DB_VERSION = 1;
export const DRAFT_STORE_NAME = 'drafts';
export const DRAFT_LS_PREFIX = 'voxel-cut-player-draft:';

export function normalizeProjectKey(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 'blank:default';
  return s.replace(/\s+/g, ' ').slice(0, 180);
}

export function draftHash(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `drf_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * 工程快照指纹：exportProjectDocument() 每次都会刷新 createdAt，不能把时间戳当成用户改动。
 * 其余字段（宏文本、格式、state、sidecar、artifacts）原样参与，保证 W9/W10/W11 等非宏改动也能触发草稿缓存。
 */
export function draftDocFingerprint(doc) {
  if (!doc || typeof doc !== 'object') return draftHash(doc);
  const { createdAt, ...rest } = doc;
  return draftHash(rest);
}

function clone(value) {
  if (value === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
}

function normalizeRecord(record) {
  if (!record || typeof record !== 'object') return null;
  if (!record.projectKey) return null;
  return {
    schema: DRAFT_SCHEMA,
    projectKey: normalizeProjectKey(record.projectKey),
    projectLabel: String(record.projectLabel || record.projectKey || '未命名工程'),
    source: String(record.source || 'unknown'),
    updatedAt: Number(record.updatedAt) || Date.now(),
    baselineDoc: clone(record.baselineDoc ?? null),
    currentDoc: clone(record.currentDoc ?? null),
    baseFingerprint: String(record.baseFingerprint || ''),
    currentFingerprint: String(record.currentFingerprint || ''),
    docFingerprint: String(record.docFingerprint || ''),
    dirty: record.dirty === true,
  };
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexeddb-request-failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('indexeddb-tx-failed'));
    tx.onabort = () => reject(tx.error || new Error('indexeddb-tx-aborted'));
  });
}

export class CutPlayerDraftStore {
  constructor(options = {}) {
    this.dbName = options.dbName || DRAFT_DB_NAME;
    this.storeName = options.storeName || DRAFT_STORE_NAME;
    this.lsPrefix = options.lsPrefix || DRAFT_LS_PREFIX;
    this.idb = options.indexedDB !== undefined ? options.indexedDB : (typeof indexedDB !== 'undefined' ? indexedDB : null);
    this.ls = options.localStorage !== undefined ? options.localStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    this._db = null;
    this._idbFailed = false;
    this._mode = 'none';
  }

  get mode() { return this._mode; }

  async init() {
    if (this._db) return { ok: true, mode: 'indexeddb' };
    if (this._idbFailed) return { ok: false, mode: this._mode };
    if (!this.idb) {
      this._mode = this.ls ? 'localstorage' : 'none';
      this._idbFailed = true;
      return { ok: this._mode !== 'none', mode: this._mode };
    }
    try {
      const req = this.idb.open(this.dbName, DRAFT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'projectKey' });
        }
      };
      const db = await idbRequest(req);
      this._db = db;
      this._mode = 'indexeddb';
      return { ok: true, mode: 'indexeddb' };
    } catch (error) {
      this._idbFailed = true;
      this._mode = this.ls ? 'localstorage' : 'none';
      return { ok: this._mode !== 'none', mode: this._mode, error: String(error && error.message || error) };
    }
  }

  _lsGet(projectKey) {
    if (!this.ls) return null;
    try {
      const raw = this.ls.getItem(this.lsPrefix + normalizeProjectKey(projectKey));
      if (!raw) return null;
      return normalizeRecord(JSON.parse(raw));
    } catch (_) { return null; }
  }

  _lsSet(record) {
    if (!this.ls) return { ok: false, error: 'localstorage-unavailable' };
    try {
      this.ls.setItem(this.lsPrefix + record.projectKey, JSON.stringify(record));
      return { ok: true, mode: 'localstorage' };
    } catch (error) {
      return { ok: false, error: String(error && error.name || error && error.message || error), mode: 'localstorage' };
    }
  }

  _lsRemove(projectKey) {
    if (!this.ls) return;
    try { this.ls.removeItem(this.lsPrefix + normalizeProjectKey(projectKey)); } catch (_) { /* ignore */ }
  }

  _lsList() {
    if (!this.ls) return [];
    const out = [];
    try {
      for (let i = 0; i < this.ls.length; i += 1) {
        const key = this.ls.key(i);
        if (!key || !key.startsWith(this.lsPrefix)) continue;
        const rec = this._lsGet(key.slice(this.lsPrefix.length));
        if (rec) out.push(rec);
      }
    } catch (_) { /* ignore */ }
    return out;
  }

  async save(input) {
    const record = normalizeRecord(input);
    if (!record) return { ok: false, error: 'invalid-draft-record' };
    // 即使已有 IDB，也同步写一份极小的 localStorage 指针吗？不：大对象只进 IDB，避免重复占配额。
    if (this._db) {
      try {
        const tx = this._db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).put(record);
        await txDone(tx);
        return { ok: true, mode: 'indexeddb', record };
      } catch (error) {
        // IDB 写失败（如配额）时，降级到 localStorage；仍失败则把错误交回上层（不假装已缓存）。
        const fallback = this._lsSet(record);
        return fallback.ok
          ? { ok: true, mode: 'localstorage', fallback: true, record, warning: String(error && error.message || error) }
          : { ok: false, error: fallback.error || String(error && error.message || error) };
      }
    }
    if (this.ls) return this._lsSet(record);
    return { ok: false, error: 'storage-unavailable' };
  }

  async load(projectKey) {
    const key = normalizeProjectKey(projectKey);
    let fromIdb = null;
    if (this._db) {
      try {
        const tx = this._db.transaction(this.storeName, 'readonly');
        fromIdb = await idbRequest(tx.objectStore(this.storeName).get(key));
      } catch (_) { fromIdb = null; }
    }
    const fromLs = this._lsGet(key);
    const a = fromIdb ? normalizeRecord(fromIdb) : null;
    const b = fromLs || null;
    if (a && b) return (b.updatedAt > a.updatedAt ? b : a);
    return a || b || null;
  }

  async remove(projectKey) {
    const key = normalizeProjectKey(projectKey);
    this._lsRemove(key);
    if (this._db) {
      try {
        const tx = this._db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(key);
        await txDone(tx);
      } catch (_) { /* ignore */ }
    }
    return { ok: true };
  }

  async list() {
    const byKey = new Map();
    if (this._db) {
      try {
        const tx = this._db.transaction(this.storeName, 'readonly');
        const all = await idbRequest(tx.objectStore(this.storeName).getAll());
        for (const row of all || []) {
          const rec = normalizeRecord(row);
          if (rec) byKey.set(rec.projectKey, rec);
        }
      } catch (_) { /* ignore */ }
    }
    for (const rec of this._lsList()) {
      const prev = byKey.get(rec.projectKey);
      if (!prev || rec.updatedAt > prev.updatedAt) byKey.set(rec.projectKey, rec);
    }
    return [...byKey.values()];
  }
}

export default CutPlayerDraftStore;