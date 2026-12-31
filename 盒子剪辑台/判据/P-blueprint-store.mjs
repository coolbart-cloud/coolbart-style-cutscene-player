// P-blueprint-store.mjs — WP36-5 分层存储：按量级选层、元数据索引与两层库合并
import {
  chooseStorageTier, sanitizeMeta, computeBlueprintKey, upsertMetaIndex, readMetaIndex, removeMetaIndex,
  mergeStoredLibraries, SERVER_STORE_THRESHOLD, STORE_META_LS_KEY, sanitizeAtlasSummary, STORE_IDB_VERSION, STORE_IDB_METAS, STORE_IDB_SOURCES,
} from '../studio/js/blueprint/blueprint-store.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
function mockStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

check('小文件选择浏览器 IndexedDB 层', chooseStorageTier(1024) === 'idb');
check('阈值边界选择浏览器层', chooseStorageTier(SERVER_STORE_THRESHOLD) === 'idb');
check('超过阈值选择服务端硬盘层', chooseStorageTier(SERVER_STORE_THRESHOLD + 1) === 'server');

const meta = sanitizeMeta({ key: 'bp_test_0001', name: '大城堡.schematic', size: '123456', width: '120', height: '80', length: '90', cols: 1, rows: 1, tier: 'idb', extraHuge: 'x'.repeat(100000) });
check('元数据规整数值字段', meta.width === 120 && meta.height === 80 && meta.length === 90 && meta.cols === 1);
check('元数据不携带大字段', !('extraHuge' in meta) && JSON.stringify(meta).length < 500);

const ls = mockStorage();
upsertMetaIndex(meta, ls);
check('localStorage 索引写入成功且可读回', readMetaIndex(ls).length === 1 && readMetaIndex(ls)[0].key === 'bp_test_0001');
for (let i = 0; i < 70; i++) upsertMetaIndex({ ...meta, key: 'bp_' + i, name: 'n' + i }, ls);
check('索引上限 60 条且仅存元数据', readMetaIndex(ls).length === 60 && ls.getItem(STORE_META_LS_KEY).length < 60000);
removeMetaIndex('bp_69', ls);
check('索引可删除指定项', !readMetaIndex(ls).some((x) => x.key === 'bp_69'));

const keyA = await computeBlueprintKey(new TextEncoder().encode('blueprint-A').buffer, 'a.schematic');
const keyA2 = await computeBlueprintKey(new TextEncoder().encode('blueprint-A').buffer, 'other-name');
const keyB = await computeBlueprintKey(new TextEncoder().encode('blueprint-B').buffer, 'a.schematic');
check('内容哈希 key 稳定且同内容去重', keyA === keyA2 && /^bp_[0-9a-f]{24}$/.test(keyA), keyA);
check('不同内容生成不同 key', keyA !== keyB);

const merged = mergeStoredLibraries(
  [{ key: 'bp_i1', name: 'idb1', size: 10, savedAt: '2026-12-30T10:00:00Z' }],
  [{ key: 'bp_s1', name: 'srv1', size: 20, savedAt: '2026-12-30T11:00:00Z' }],
);
check('两层库合并后按保存时间倒序', merged.length === 2 && merged[0].key === 'bp_s1' && merged[0].tier === 'server' && merged[1].tier === 'idb');

const atlasSummary = sanitizeAtlasSummary({ version: 1, source: { width: 235, height: 76, length: 1228 }, tileSize: 128, cols: 2, rows: 10, tiles: [{ tileX: 0, tileZ: 0, nonAir: 16 }], totals: { nonAir: 16 }, indexMs: 42, preview: { width: 256, height: 256, pixels: new Array(65536).fill('#000000') } });
check('Atlas 摘要保留分区信息且剔除预览像素', atlasSummary && atlasSummary.cols === 2 && atlasSummary.tiles.length === 1 && !('preview' in atlasSummary));
check('IndexedDB 采用 v2 的 metas 与 sources 分仓', STORE_IDB_VERSION === 2 && STORE_IDB_METAS === 'metas' && STORE_IDB_SOURCES === 'sources');

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
