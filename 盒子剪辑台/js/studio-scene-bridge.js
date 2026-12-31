/**
 * 影棚 → 主页/剪辑台 的单一场景桥接模块
 *
 * 背景（20261231）：
 *   影棚已经升级为「固定 400×400 干净地皮 / 动态 9 倍地皮」+ v3 紧凑存档，
 *   但主页算法界面的「场景配置」还在用旧的场景类型/参数/物件面板，且影棚注入仍是
 *   「展开全部 32 万方块 + 重建 625 个区块网格 + 原坐标直接叠加」：
 *     1) 主页勾选默认开，但宏里没有 studio=1，点播放剪辑台不会注入（两套开关各说各话）；
 *     2) 影棚里用户站在自己建筑前看过并保存，但播放原点固定在 (0,0)，
 *        建筑在 (-100,-100) 时播放里只能看到空地（坐标没有对位）；
 *     3) 全量注入 400×400 要 13 秒，且主页 _chunkAt 参数传错只清 z=0 一排。
 *
 * 本模块是影棚存档 → 预览代码/面板摘要 → 注入世界 的唯一真相：
 *   - inspectStudioScene(raw)        只读解析：地皮、方块数、布景方块、视角锚点
 *   - buildStudioSceneCode(info, …)  生成主页「场景配置」折叠页展示的预读代码
 *   - collectStudioSceneBlocks(data) 把影棚保存视角对齐到播放原点，只取播放世界当前
 *                                    可见的 (2r+1)² 区块（默认 r=3，与 World.init 一致）
 *   - injectStudioSceneIntoWorld()   清掉这部分区块后按影棚快照写入，并只重建这些区块网格
 *
 * 说明：这里只做「静态布景」的单向消费；不读写 equipment（影棚工人穿戴属于影棚内部语义）。
 */

import { decodeStudioBlocks } from './studio-world-codec.js?v=202612302230';

export const STUDIO_BRIDGE_VERSION = '202612311730';
export const STUDIO_STORAGE_KEY = 'voxel_studio_data';
export const STUDIO_TRUNCATED_KEY = 'voxel_studio_truncated';
export const STUDIO_ENABLED_KEY = 'voxel_studio_scene_enabled';

// 与 studio/js/studio.js 的 STUDIO_GROUND_Y 和 _resetFixedPlot 的干净地皮口径一致：
// Y=13 泥土层（DIRT=2）、Y=14 表层面（GRASS=1）。仅用于从「地皮方块」里剥离出真正的布景方块。
const STUDIO_GROUND_Y = 14;
const BASE_DIRT_Y = STUDIO_GROUND_Y - 1;
const DIRT_TYPE = 2;
const GRASS_TYPE = 1;
const CHUNK_SIZE = 16;
const CHUNK_HEIGHT = 256;

/** 读取影棚存档原始串（隐私模式/配额异常都返回 null，不抛）。 */
export function readStudioSceneRaw() {
  try { return localStorage.getItem(STUDIO_STORAGE_KEY); } catch (e) { return null; }
}

/** 当前影棚最新一次保存是否曾超限未落盘（旧存档仍可用，但界面需要提示）。 */
export function isStudioSceneTruncated() {
  try { return localStorage.getItem(STUDIO_TRUNCATED_KEY) === '1'; } catch (e) { return false; }
}

/**
 * 用户对「影棚布景是否介入播放」的显式偏好。
 * 返回 true/false；从未设置过返回 null（由调用方按「有存档 → 默认启用」推导）。
 */
export function readStudioEnabledPreference() {
  try {
    const v = localStorage.getItem(STUDIO_ENABLED_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch (e) { /* 隐私模式 */ }
  return null;
}

export function writeStudioEnabledPreference(on) {
  try { localStorage.setItem(STUDIO_ENABLED_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
}

function isBaseGroundBlock(y, t) {
  return (y === BASE_DIRT_Y && t === DIRT_TYPE) || (y === STUDIO_GROUND_Y && t === GRASS_TYPE);
}

function normalizePlotBounds(data, fallback) {
  const gb = data && data.groundBounds;
  if (gb && ['minX', 'maxX', 'minZ', 'maxZ'].every((k) => Number.isFinite(gb[k]))
      && gb.minX <= gb.maxX && gb.minZ <= gb.maxZ) {
    return { minX: gb.minX, maxX: gb.maxX, minZ: gb.minZ, maxZ: gb.maxZ };
  }
  return fallback;
}

/**
 * 计算「影棚视角 → 播放原点」的对位锚点（影棚原始坐标）。
 *
 * 为什么用影棚保存的相机位置：用户在影棚里通常走到建筑前、看着自己的布景才保存；
 * 播放端人物/镜头围绕 (0,0) 组织。把影棚相机脚下的水平位置对齐到播放原点，
 * 用户在影棚里看到的布景关系就能直接出现在播放里，而不是留在 (-100,-100) 的空地上。
 *
 * 同时把锚点夹到地皮内，保证播放端 7×7 区块窗口完全落在地皮上，不出现边缘空洞。
 */
export function resolveStudioAnchor(data, bounds, radiusChunks = 3) {
  let ax = 0, az = 0;
  const cam = data && data.camera;
  const hasCam = cam && Number.isFinite(Number(cam.x)) && Number.isFinite(Number(cam.z));
  if (hasCam) {
    ax = Math.round(Number(cam.x));
    az = Math.round(Number(cam.z));
  }
  if (!bounds) return { x: ax, z: az, source: hasCam ? 'camera' : 'origin' };

  const r = Math.max(1, Math.floor(radiusChunks));
  const lo = r * CHUNK_SIZE;                 // 世界坐标 -lo .. +hi 对应原始坐标 anchor-lo .. anchor+hi
  const hi = (r + 1) * CHUNK_SIZE - 1;
  const width = bounds.maxX - bounds.minX + 1;
  const depth = bounds.maxZ - bounds.minZ + 1;
  if (width >= lo + hi + 1) {
    ax = Math.min(bounds.maxX - hi, Math.max(bounds.minX + lo, ax));
  } else {
    // 地皮比播放窗口还小（早期小存档）：以地皮中心对位，仍夹到最接近的可行值
    ax = Math.round((bounds.minX + bounds.maxX) / 2 - (hi - lo) / 2);
  }
  if (depth >= lo + hi + 1) {
    az = Math.min(bounds.maxZ - hi, Math.max(bounds.minZ + lo, az));
  } else {
    az = Math.round((bounds.minZ + bounds.maxZ) / 2 - (hi - lo) / 2);
  }
  return { x: ax, z: az, source: hasCam ? 'camera' : 'origin' };
}

/**
 * 只读解析影棚存档，产出「场景配置」面板与预读代码需要的全部摘要。
 * 不抛异常：解析失败返回 { ok:false, error }。
 */
export function inspectStudioScene(raw, options = {}) {
  if (!raw) return { ok: false, error: 'empty', hasData: false };
  let data;
  try { data = JSON.parse(raw); } catch (e) {
    return { ok: false, error: 'parse-error', detail: String(e && e.message || e), hasData: true };
  }
  let runs;
  try { runs = decodeStudioBlocks(data); } catch (e) {
    return { ok: false, error: 'decode-error', detail: String(e && e.message || e), hasData: true };
  }
  if (!Array.isArray(runs) || !runs.length) {
    return { ok: false, error: 'no-blocks', hasData: true, data };
  }
  const radiusChunks = Number.isFinite(options.radiusChunks) ? options.radiusChunks : 3;
  let totalBlocks = 0;
  let structureBlocks = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let sMinX = Infinity, sMaxX = -Infinity, sMinZ = Infinity, sMaxZ = -Infinity;
  let sMinY = Infinity, sMaxY = -Infinity;
  const isV2 = Array.isArray(runs[0]);
  for (const run of runs) {
    let x, z, y0, y1, t;
    if (isV2) { [x, z, y0, y1, t] = run; }
    else { x = run.x; z = run.z; y0 = run.y; y1 = run.y; t = run.t; }
    t = Number(t || 0);
    if (!t) continue;
    y0 = Math.max(0, Math.floor(Number(y0)));
    y1 = Math.min(CHUNK_HEIGHT - 1, Math.floor(Number(y1)));
    if (!Number.isFinite(x) || !Number.isFinite(z) || y1 < y0) continue;
    const n = y1 - y0 + 1;
    totalBlocks += n;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    if (y0 < minY) minY = y0; if (y1 > maxY) maxY = y1;
    if (!(isBaseGroundBlock(y0, t) && y1 === y0)) {
      // 一段可能横跨基座层与建筑层（极少见），逐层判断，保证布景统计准确
      let sCount = 0;
      let sy0 = null, sy1 = null;
      for (let y = y0; y <= y1; y++) {
        if (!isBaseGroundBlock(y, t)) {
          sCount++;
          if (sy0 === null) sy0 = y;
          sy1 = y;
        }
      }
      if (sCount > 0) {
        structureBlocks += sCount;
        if (x < sMinX) sMinX = x; if (x > sMaxX) sMaxX = x;
        if (z < sMinZ) sMinZ = z; if (z > sMaxZ) sMaxZ = z;
        if (sy0 < sMinY) sMinY = sy0; if (sy1 > sMaxY) sMaxY = sy1;
      }
    }
  }
  if (!totalBlocks) return { ok: false, error: 'no-blocks', hasData: true, data };

  const fallbackBounds = { minX, maxX, minZ, maxZ };
  const bounds = normalizePlotBounds(data, fallbackBounds);
  const width = bounds.maxX - bounds.minX + 1;
  const depth = bounds.maxZ - bounds.minZ + 1;
  const anchor = resolveStudioAnchor(data, bounds, radiusChunks);
  const plotMode = data.plotMode === 'fixed' || data.plotMode === 'dynamic'
    ? data.plotMode
    : ((width === 400 && depth === 400) ? 'fixed' : 'dynamic');
  const savedCamera = (data.camera && ['x', 'y', 'z'].every((k) => Number.isFinite(Number(data.camera[k]))))
    ? { x: Number(data.camera.x), y: Number(data.camera.y), z: Number(data.camera.z) }
    : null;

  return {
    ok: true,
    hasData: true,
    version: data.v != null ? data.v : 1,
    plotMode,
    bounds,
    width,
    depth,
    blockCount: totalBlocks,
    structureBlocks,
    structureBounds: structureBlocks > 0
      ? { minX: sMinX, maxX: sMaxX, minZ: sMinZ, maxZ: sMaxZ, minY: sMinY, maxY: sMaxY }
      : null,
    minX, maxX, minZ, maxZ, minY, maxY,
    anchor,
    savedCamera,
    radiusChunks,
    viewWidth: (radiusChunks * 2 + 1) * CHUNK_SIZE,
    viewDepth: (radiusChunks * 2 + 1) * CHUNK_SIZE,
  };
}

/**
 * 生成「场景配置」折叠页里展示的预读代码。
 * 这不是装饰文本：enabled 时它就是播放端实际消费的 [场景] 片段（studio=1 + weather）。
 */
export function buildStudioSceneCode(info, { enabled = false, weather = '', weatherState = '', truncated = false } = {}) {
  const lines = ['[场景]'];
  if (!info || !info.ok) {
    lines.push('# 未找到可用的影棚存档');
    if (weatherState === 'disabled') lines.push('# 天气：禁用（不写入 weather=）');
    else if (weather) lines.push('weather=' + weather);
    else lines.push('# 天气：未选择（默认不启用）');
    return lines.join('\n');
  }
  if (enabled) lines.push('studio=1');
  else lines.push('# studio 未启用（不介入播放）');
  if (weather) lines.push('weather=' + weather);
  if (weatherState === 'disabled') lines.push('# 天气：禁用（不写入 weather=）');
  else if (!weather) lines.push('# 天气：未选择（默认不启用）');
  const plot = `${info.plotMode === 'fixed' ? '固定地皮' : '动态地皮'} ${info.width}×${info.depth}`;
  lines.push(`# 影棚：${plot} · ${info.blockCount.toLocaleString('en-US')} 方块 · 布景 ${info.structureBlocks.toLocaleString('en-US')} 方块`);
  lines.push(`# 对位：影棚视角 (${info.anchor.x}, ${info.anchor.z}) → 播放原点 · 播放入镜 ${info.radiusChunks * 2 + 1}×${info.radiusChunks * 2 + 1} 区块`);
  if (truncated) lines.push('# ⚠ 最近一次影棚保存超限未写入，这里读的是上一次成功存档');
  return lines.join('\n');
}

/**
 * 收集要注入播放世界的方块（把影棚保存视角对齐到原点，只取可见窗口内的区块）。
 * 返回的 blocks 已平移为播放世界坐标。
 */
export function collectStudioSceneBlocks(data, options = {}) {
  const rawRuns = options.runs || decodeStudioBlocks(data);
  if (!Array.isArray(rawRuns) || !rawRuns.length) {
    return { ok: false, error: 'no-blocks', blocks: [], count: 0, anchor: { x: 0, z: 0 }, maxY: 0 };
  }
  const radiusChunks = Math.max(1, Math.min(8, Math.floor(Number(options.radiusChunks) || 3)));
  const isV2 = Array.isArray(rawRuns[0]);

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const run of rawRuns) {
    const x = isV2 ? run[0] : run.x;
    const z = isV2 ? run[1] : run.z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const bounds = normalizePlotBounds(data, { minX, maxX, minZ, maxZ });
  const anchor = resolveStudioAnchor(data, bounds, radiusChunks);

  const worldMinX = -radiusChunks * CHUNK_SIZE;
  const worldMaxX = (radiusChunks + 1) * CHUNK_SIZE - 1;
  const worldMinZ = -radiusChunks * CHUNK_SIZE;
  const worldMaxZ = (radiusChunks + 1) * CHUNK_SIZE - 1;

  const blocks = [];
  let maxY = 0;
  for (const run of rawRuns) {
    let x, z, y0, y1, t;
    if (isV2) { [x, z, y0, y1, t] = run; }
    else { x = run.x; z = run.z; y0 = run.y; y1 = run.y; t = run.t; }
    t = Number(t || 0);
    if (!t) continue;
    const tx = x - anchor.x;
    const tz = z - anchor.z;
    if (tx < worldMinX || tx > worldMaxX || tz < worldMinZ || tz > worldMaxZ) continue;
    let from = Math.max(0, Math.floor(Number(y0)));
    let to = Math.min(CHUNK_HEIGHT - 1, Math.floor(Number(y1)));
    if (to < from) continue;
    for (let y = from; y <= to; y++) {
      blocks.push({ x: tx, y, z: tz, type: t });
      if (y > maxY) maxY = y;
    }
  }
  return {
    ok: blocks.length > 0,
    blocks,
    count: blocks.length,
    anchor,
    radiusChunks,
    maxY,
    worldBounds: { minX: worldMinX, maxX: worldMaxX, minZ: worldMinZ, maxZ: worldMaxZ },
    sourceBounds: bounds,
  };
}

/**
 * 把影棚布景注入 World（主页 game.js 与剪辑台 cut-player.js 共用）。
 *
 * 与旧实现差异：
 *   - 不再展开整个 400×400 地皮；只对齐到原点取可见窗口 7×7 区块（约 5 万方块）；
 *   - 不再调用 world.setBlock / buildStructureInstant 反复重建区块网格；
 *     先整块清空这 49 个区块的方块字节，再直写影棚快照，最后每区块只重建一次网格。
 *   - 修正主页旧代码 `_chunkAt(x, 0, z, true)` 参数错位导致只清 z=0 一排的 bug。
 */
export function injectStudioSceneIntoWorld(world, data, options = {}) {
  if (!world || typeof world._rebuildChunk !== 'function' || !world.chunks) {
    return { ok: false, error: 'invalid-world', injected: 0 };
  }
  const radiusChunks = Math.max(1, Math.min(8, Math.floor(Number(options.radiusChunks) || 3)));
  const collected = collectStudioSceneBlocks(data, { ...options, radiusChunks });
  if (!collected.ok) return { ok: false, injected: 0, ...collected };

  const chunkArea = CHUNK_SIZE * CHUNK_SIZE;
  const clearMaxY = Math.min(CHUNK_HEIGHT - 1, Math.max(40, collected.maxY + 2));
  const activeKeys = [];
  for (let cz = -radiusChunks; cz <= radiusChunks; cz++) {
    for (let cx = -radiusChunks; cx <= radiusChunks; cx++) {
      activeKeys.push(world.chunkKey(cx, cz));
    }
  }
  // 1) 确保窗口内区块存在，并整块清零（y=0..clearMaxY，保留更高层空气）
  for (let cz = -radiusChunks; cz <= radiusChunks; cz++) {
    for (let cx = -radiusChunks; cx <= radiusChunks; cx++) {
      const key = world.chunkKey(cx, cz);
      let chunk = world.chunks.get(key);
      if (!chunk) {
        world._chunkAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE, true);
        chunk = world.chunks.get(key);
      }
      if (!chunk || !chunk.blocks) continue;
      chunk.blocks.fill(0, 0, (clearMaxY + 1) * chunkArea);
    }
  }
  // 2) 直写影棚快照（已平移、已限制在窗口内）
  let written = 0;
  for (const b of collected.blocks) {
    if (b.y < 0 || b.y >= CHUNK_HEIGHT) continue;
    const cx = Math.floor(b.x / CHUNK_SIZE);
    const cz = Math.floor(b.z / CHUNK_SIZE);
    const chunk = world.chunks.get(world.chunkKey(cx, cz));
    if (!chunk) continue;
    const lx = ((b.x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((b.z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    chunk.blocks[lx + lz * CHUNK_SIZE + b.y * chunkArea] = b.type;
    written++;
  }
  // 3) 每个窗口区块只重建一次可视网格
  world.revision = (world.revision || 0) + 1;
  for (const key of activeKeys) world._rebuildChunk(key);

  return {
    ok: true,
    injected: written,
    clearMaxY,
    activeChunks: activeKeys.length,
    anchor: collected.anchor,
    radiusChunks,
    sourceBounds: collected.sourceBounds,
  };
}
