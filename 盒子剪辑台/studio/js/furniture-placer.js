// ============================================================
// furniture-placer.js — 影棚家具放置引擎（核心算法）
// 纯 ESM 模块，零浏览器依赖，零 three 依赖。
//
// 职责：
//   1. 从语法 trace / 方块列表中识别房间边界
//   2. 按建筑类型为通用房间分配房间类型
//   3. 在单个房间内按 wall/center/corner/wall_opposite 策略放置家具
//   4. 整栋建筑的家具布置与方块合并（建筑实心块优先）
// ============================================================

import { getFurniture, reorientFurniture } from './furniture-catalog.js?v=202612292140';
import { getFurnitureList, sortByPriority } from './furniture-rules.js?v=202612292140';
import { BlockType } from './block-types.js?v=202612292140';

/* ============================================================
 * 内部工具函数（不导出）
 * ============================================================ */

/** 三维坐标键 */
function key(x, y, z) {
  return x + ',' + y + ',' + z;
}

/** 地面二维坐标键（仅 x,z） */
function key2(x, z) {
  return x + ',' + z;
}

/** 四面墙枚举 */
const ALL_WALLS = ['north', 'south', 'west', 'east'];

/**
 * 根据墙面返回家具旋转角度。
 *  - 北墙 z=z1：家具朝南（+z），rotation=0
 *  - 南墙 z=z2：家具朝北（-z），rotation=180
 *  - 西墙 x=x1：家具朝东（+x），rotation=90
 *  - 东墙 x=x2：家具朝西（-x），rotation=270
 */
function getWallRotation(wall) {
  switch (wall) {
    case 'north': return 0;
    case 'south': return 180;
    case 'west': return 90;
    case 'east': return 270;
    default: return 0;
  }
}

/** 返回对面墙 */
function oppositeWall(wall) {
  switch (wall) {
    case 'north': return 'south';
    case 'south': return 'north';
    case 'west': return 'east';
    case 'east': return 'west';
    default: return null;
  }
}

/**
 * 尝试在指定位置放置家具（碰撞检测 + 边界检测）。
 * 不检查通道（adjacency），由上层选择器处理。
 * @returns {{success:boolean, blocks?:Array, footprint?:Array<[number,number]>}}
 */
function tryPlaceAt(template, room, absX, absZ, rotation, occupied) {
  const rt = reorientFurniture(template, rotation);
  const blocks = [];
  const footprint = [];
  for (const b of rt.blocks) {
    const ax = absX + b.dx;
    const ay = room.floorY + b.dy;
    const az = absZ + b.dz;
    // 房间边界检测
    if (ax < room.x1 || ax > room.x2) return { success: false };
    if (az < room.z1 || az > room.z2) return { success: false };
    if (ay < room.floorY || ay > room.y2) return { success: false };
    // 碰撞检测
    if (occupied.has(key(ax, ay, az))) return { success: false };
    blocks.push({ x: ax, y: ay, z: az, type: b.type });
    if (b.dy === 0) footprint.push([ax, az]);
  }
  return { success: true, blocks, footprint };
}

/**
 * 地面 footprint 是否与已占用 footprint 边相邻（允许对角相邻）。
 * 仅检查四邻（上下左右），不检查对角。
 */
function isAdjacent(footprint, occupiedFootprint) {
  for (const [cx, cz] of footprint) {
    if (occupiedFootprint.has(key2(cx + 1, cz))) return true;
    if (occupiedFootprint.has(key2(cx - 1, cz))) return true;
    if (occupiedFootprint.has(key2(cx, cz + 1))) return true;
    if (occupiedFootprint.has(key2(cx, cz - 1))) return true;
  }
  return false;
}

/** 将放置结果提交到占用集合 */
function commitPlacement(blocks, footprint, occupied, occupiedFootprint) {
  for (const b of blocks) occupied.add(key(b.x, b.y, b.z));
  for (const [fx, fz] of footprint) occupiedFootprint.add(key2(fx, fz));
}

/**
 * 生成沿墙放置的候选位置列表。
 * 居中锚定后沿墙轴偏移 ±1/±2，便于在被遮挡时寻找空位。
 */
function findWallCandidates(template, room, preferredWall) {
  const walls = preferredWall
    ? [preferredWall, ...ALL_WALLS.filter((w) => w !== preferredWall)]
    : [...ALL_WALLS];
  const candidates = [];
  for (const wall of walls) {
    const rot = getWallRotation(wall);
    const rt = reorientFurniture(template, rot);
    const rw = rt.size.w;
    const rd = rt.size.d;
    let baseX;
    let baseZ;
    if (wall === 'north') {
      baseZ = room.z1;
      baseX = room.x1 + Math.floor((room.w - rw) / 2);
    } else if (wall === 'south') {
      baseZ = room.z2 - rd + 1;
      baseX = room.x1 + Math.floor((room.w - rw) / 2);
    } else if (wall === 'west') {
      baseX = room.x1;
      baseZ = room.z1 + Math.floor((room.d - rd) / 2);
    } else {
      baseX = room.x2 - rw + 1;
      baseZ = room.z1 + Math.floor((room.d - rd) / 2);
    }
    // 沿墙轴偏移，寻找可放置位置
    if (wall === 'north' || wall === 'south') {
      for (let dx = -2; dx <= 2; dx++) {
        candidates.push({ absX: baseX + dx, absZ: baseZ, rotation: rot, wall });
      }
    } else {
      for (let dz = -2; dz <= 2; dz++) {
        candidates.push({ absX: baseX, absZ: baseZ + dz, rotation: rot, wall });
      }
    }
  }
  return candidates;
}

/** 生成房间中心放置的候选位置列表（中心 + 小偏移 + 两种朝向） */
function findCenterCandidates(template, room) {
  const candidates = [];
  for (const rot of [0, 90]) {
    const rt = reorientFurniture(template, rot);
    const rw = rt.size.w;
    const rd = rt.size.d;
    const cx = room.x1 + Math.floor((room.w - rw) / 2);
    const cz = room.z1 + Math.floor((room.d - rd) / 2);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        candidates.push({ absX: cx + dx, absZ: cz + dz, rotation: rot });
      }
    }
  }
  return candidates;
}

/** 生成角落放置的候选位置（4 个角依次尝试） */
function findCornerCandidates(template, room) {
  const rt = reorientFurniture(template, 0);
  const rw = rt.size.w;
  const rd = rt.size.d;
  return [
    { absX: room.x1, absZ: room.z1, rotation: 0 },
    { absX: room.x2 - rw + 1, absZ: room.z1, rotation: 0 },
    { absX: room.x1, absZ: room.z2 - rd + 1, rotation: 0 },
    { absX: room.x2 - rw + 1, absZ: room.z2 - rd + 1, rotation: 0 },
    // 90° 变体
    { absX: room.x1, absZ: room.z1, rotation: 90 },
    { absX: room.x2 - 1, absZ: room.z1, rotation: 90 },
  ];
}

/**
 * 从候选列表中选择最佳位置并提交。
 * 优先选择不与已有 footprint 边相邻的位置（保留通道）；
 * 若所有合法位置都相邻，则回退到第一个合法位置（不静默失败）。
 * @returns {{placed:boolean, wall?:string, absX?:number, absZ?:number, rotation?:number}}
 */
function selectAndPlace(template, room, candidates, occupied, occupiedFootprint, placedBlocks) {
  let fallback = null;
  for (const c of candidates) {
    const res = tryPlaceAt(template, room, c.absX, c.absZ, c.rotation, occupied);
    if (!res.success) continue;
    const adj = isAdjacent(res.footprint, occupiedFootprint);
    if (!adj) {
      commitPlacement(res.blocks, res.footprint, occupied, occupiedFootprint);
      placedBlocks.push(...res.blocks);
      return { placed: true, wall: c.wall, absX: c.absX, absZ: c.absZ, rotation: c.rotation };
    }
    if (!fallback) fallback = { res, c };
  }
  if (fallback) {
    commitPlacement(fallback.res.blocks, fallback.res.footprint, occupied, occupiedFootprint);
    placedBlocks.push(...fallback.res.blocks);
    return { placed: true, wall: fallback.c.wall, absX: fallback.c.absX, absZ: fallback.c.absZ, rotation: fallback.c.rotation };
  }
  return { placed: false };
}

/* ============================================================
 * 导出函数
 * ============================================================ */

/**
 * 按建筑类型为排序后的房间挑选房间类型。
 * @param {string} buildingType house/castle/tower/church/modern
 * @param {number} i 面积降序后的索引（0 = 最大）
 * @param {number} n 房间总数
 * @returns {string} 房间类型 id
 */
function pickRoomType(buildingType, i, n) {
  switch (buildingType) {
    case 'house':
      if (i === 0) return 'living_room';
      if (i === 1) return 'bedroom';
      if (i === 2) return 'kitchen';
      if (i === n - 1) return 'hallway';
      return i % 2 === 0 ? 'bathroom' : 'storage';
    case 'castle':
      if (i === 0) return 'great_hall';
      if (i === 1) return 'throne_room';
      return i % 2 === 0 ? 'storage' : 'bedroom';
    case 'tower':
      if (i === 0) return 'study';
      return i % 2 === 0 ? 'bedroom' : 'storage';
    case 'church':
      if (i === 0) return 'living_room';
      return 'storage';
    case 'modern':
      if (i === 0) return 'living_room';
      if (i === 1) return 'bedroom';
      if (i === 2) return 'kitchen';
      return 'storage';
    default:
      return 'living_room';
  }
}

/**
 * 为通用房间分配类型。按面积降序，最大房间配主要功能。
 * 不修改原数组，返回新数组。
 * @param {Array<object>} rooms 房间数组（不含 type）
 * @param {string} buildingType 建筑类型
 * @param {Array<string>} [intentRooms] 意图房间名数组，优先按顺序匹配
 * @returns {Array<object>} 带 type 的房间数组（新数组）
 */
export function assignRoomTypes(rooms, buildingType, intentRooms) {
  const sorted = [...rooms].sort((a, b) => b.w * b.d - a.w * a.d);
  return sorted.map((room, i) => {
    let type;
    if (intentRooms && intentRooms.length > 0) {
      type = intentRooms[i] || 'storage';
    } else {
      type = pickRoomType(buildingType, i, sorted.length);
    }
    return { ...room, type };
  });
}

/**
 * 从语法 trace 提取房间边界。
 * trace 每项形如 {label, ruleName, depth, boxOrigin:{x,y,z}, boxSize:{dx,dy,dz}}。
 * @param {Array<object>} trace building-grammar.js generate() 返回的 trace
 * @param {string} [buildingType] 提供后自动分配房间类型
 * @param {Array<string>} [intentRooms] 意图房间名（透传给 assignRoomTypes）
 * @returns {Array<object>} 房间数组
 */
export function extractRoomsFromTrace(trace, buildingType, intentRooms) {
  if (!trace || !Array.isArray(trace)) return [];
  const seen = new Set();
  const rooms = [];
  for (const entry of trace) {
    if (!entry || entry.label !== 'room') continue;
    const ox = entry.boxOrigin.x;
    const oy = entry.boxOrigin.y;
    const oz = entry.boxOrigin.z;
    const dx = entry.boxSize.dx;
    const dy = entry.boxSize.dy;
    const dz = entry.boxSize.dz;
    const x1 = ox;
    const y1 = oy;
    const z1 = oz;
    const x2 = ox + dx - 1;
    const y2 = oy + dy - 1;
    const z2 = oz + dz - 1;
    const floorY = y1 + 1; // 楼板在 y1，家具放在楼板上方
    const rkey = x1 + ',' + y1 + ',' + z1 + ',' + x2 + ',' + y2 + ',' + z2;
    if (seen.has(rkey)) continue; // 去重
    seen.add(rkey);
    rooms.push({ x1, y1, z1, x2, y2, z2, floorY, w: dx, d: dz, h: dy, type: 'living_room' });
  }
  if (buildingType) {
    return assignRoomTypes(rooms, buildingType, intentRooms);
  }
  return rooms;
}

/* ============================================================
 * 追加（P1 修复 church/tower 家具=0）：
 *   原 extractRoomsFromTrace 只认 label==='room'。
 *   church/tower 的 grammar 在某些 seed/尺寸下不会选中
 *   "作为房间"产生式，trace 中无 'room' 标签 → rooms=0 → 家具=0。
 *   此处追加可识别标签表 + 增强提取函数，并在 furnishBuilding
 *   中追加空结果回退到 detectRoomsFromBlocks。
 *   原函数 extractRoomsFromTrace 内部零修改。
 * ============================================================ */

/**
 * 可识别为房间的 trace 标签白名单。
 * 除标准 'room' 外，补充 church(tower)/castle/modern 等
 * 非标准但语义上等价于"室内空间"的标签。
 * @type {string[]}
 */
export const ROOM_TRACE_LABELS = [
  'room',
  // church 中殿/侧廊
  'nave', 'nave_main', 'nave_space',
  'aisle', 'aisle_left', 'aisle_right', 'aisle_space',
  'transept', 'apse', 'chapel',
  // tower / 通用室内
  'chamber', 'tower_room', 'tower_floor', 'floor_core',
  'hall', 'interior', 'interior_air',
  // modern 开放空间
  'open_space',
];

/**
 * 增强版 trace 房间提取：在 extractRoomsFromTrace 基础上，
 * 将"只认 label==='room'"放宽为"label ∈ ROOM_TRACE_LABELS"。
 * 其余逻辑（坐标换算、去重、房间类型分配）与原函数一致。
 * 原 extractRoomsFromTrace 不做任何修改，仅追加此函数。
 * @param {Array<object>} trace building-grammar.js generate() 返回的 trace
 * @param {string} [buildingType] 提供后自动分配房间类型
 * @param {Array<string>} [intentRooms] 意图房间名（透传给 assignRoomTypes）
 * @returns {Array<object>} 房间数组
 */
export function extractRoomsFromTraceEnhanced(trace, buildingType, intentRooms) {
  if (!trace || !Array.isArray(trace)) return [];
  const seen = new Set();
  const rooms = [];
  for (const entry of trace) {
    if (!entry || !ROOM_TRACE_LABELS.includes(entry.label)) continue;
    const ox = entry.boxOrigin.x;
    const oy = entry.boxOrigin.y;
    const oz = entry.boxOrigin.z;
    const dx = entry.boxSize.dx;
    const dy = entry.boxSize.dy;
    const dz = entry.boxSize.dz;
    const x1 = ox;
    const y1 = oy;
    const z1 = oz;
    const x2 = ox + dx - 1;
    const y2 = oy + dy - 1;
    const z2 = oz + dz - 1;
    const floorY = y1 + 1; // 楼板在 y1，家具放在楼板上方
    const rkey = x1 + ',' + y1 + ',' + z1 + ',' + x2 + ',' + y2 + ',' + z2;
    if (seen.has(rkey)) continue; // 去重
    seen.add(rkey);
    rooms.push({ x1, y1, z1, x2, y2, z2, floorY, w: dx, d: dz, h: dy, type: 'living_room' });
  }
  if (buildingType) {
    return assignRoomTypes(rooms, buildingType, intentRooms);
  }
  return rooms;
}

/**
 * 启发式房间识别（fallback，无 trace 时用）。
 * 从方块列表中用 flood fill 识别被墙包围的空气区域。
 * @param {Array<{x,y,z,type}>} blocks 建筑方块列表
 * @returns {Array<object>} 房间数组（type 默认 living_room）
 */
export function detectRoomsFromBlocks(blocks) {
  if (!blocks || blocks.length === 0) return [];
  const solid = new Set();
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const b of blocks) {
    if (b.type === BlockType.AIR) continue;
    solid.add(key(b.x, b.y, b.z));
    if (b.x < minX) minX = b.x;
    if (b.x > maxX) maxX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.y > maxY) maxY = b.y;
    if (b.z < minZ) minZ = b.z;
    if (b.z > maxZ) maxZ = b.z;
  }
  if (!isFinite(minX)) return [];

  const rooms = [];
  const seenRegions = new Set();
  // 逐层扫描空气连通区域
  for (let y = minY + 1; y <= maxY; y++) {
    const visited = new Set();
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        if (solid.has(key(x, y, z)) || visited.has(key2(x, z))) continue;
        // flood fill
        const region = [];
        const queue = [[x, z]];
        visited.add(key2(x, z));
        let touchesBorder = false;
        while (queue.length) {
          const [cx, cz] = queue.shift();
          region.push([cx, cz]);
          if (cx === minX || cx === maxX || cz === minZ || cz === maxZ) touchesBorder = true;
          const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          for (const [ddx, ddz] of neighbors) {
            const nx = cx + ddx;
            const nz = cz + ddz;
            if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
            if (solid.has(key(nx, y, nz)) || visited.has(key2(nx, nz))) continue;
            visited.add(key2(nx, nz));
            queue.push([nx, nz]);
          }
        }
        // 不触边界且面积足够 → 视为被墙包围的房间
        if (!touchesBorder && region.length >= 4) {
          let rx1 = Infinity, rx2 = -Infinity, rz1 = Infinity, rz2 = -Infinity;
          for (const [cx, cz] of region) {
            if (cx < rx1) rx1 = cx;
            if (cx > rx2) rx2 = cx;
            if (cz < rz1) rz1 = cz;
            if (cz > rz2) rz2 = cz;
          }
          const rkey = rx1 + ',' + y + ',' + rz1 + ',' + rx2 + ',' + rz2;
          if (seenRegions.has(rkey)) continue;
          seenRegions.add(rkey);
          rooms.push({
            x1: rx1, y1: y, z1: rz1,
            x2: rx2, y2: y, z2: rz2,
            floorY: y,
            w: rx2 - rx1 + 1,
            d: rz2 - rz1 + 1,
            h: 1,
            type: 'living_room',
          });
        }
      }
    }
  }
  return rooms;
}

/**
 * 在单个房间内放置家具。
 * @param {object} room {x1,y1,z1,x2,y2,z2,floorY,w,d,h,type}
 * @param {Array<{id,position?,rotation?}>} [explicitItems] 用户指定家具，优先于规则表
 * @returns {{blocks:Array, occupied:Set, warnings:Array<string>, placedItems:Array}}
 */
export function placeFurnitureInRoom(room, explicitItems = []) {
  const occupied = new Set();          // "x,y,z"
  const occupiedFootprint = new Set(); // "x,z" 地面 footprint
  const placedBlocks = [];
  const warnings = [];
  const placedItems = [];
  let lastWall = null;

  // 构建待放置清单
  let items;
  if (explicitItems && explicitItems.length > 0) {
    items = explicitItems.map((it) => ({
      id: it.id,
      placement: it.placement || 'center',
      explicit: true,
      position: it.position || null,
      rotation: typeof it.rotation === 'number' ? it.rotation : null,
    }));
  } else {
    let list = getFurnitureList(room.type, { w: room.w, d: room.d });
    list = sortByPriority(list);
    items = [];
    for (const f of list) {
      for (let i = 0; i < f.count; i++) {
        items.push({ id: f.id, placement: f.placement, explicit: false });
      }
    }
  }

  for (const item of items) {
    const template = getFurniture(item.id);
    if (!template) {
      warnings.push(`家具 ${item.id} 在房间 ${room.type} 放置失败：未找到家具模板`);
      continue;
    }

    // 用户显式指定位置
    if (item.explicit && item.position) {
      const rot = item.rotation ?? 0;
      const res = tryPlaceAt(template, room, item.position.x, item.position.z, rot, occupied);
      if (res.success) {
        commitPlacement(res.blocks, res.footprint, occupied, occupiedFootprint);
        placedBlocks.push(...res.blocks);
        placedItems.push({ id: item.id, x: item.position.x, z: item.position.z, rotation: rot });
      } else {
        warnings.push(`家具 ${item.id} 在房间 ${room.type} 放置失败：指定位置碰撞或越界`);
      }
      continue;
    }

    // 自动放置：按 placement 策略生成候选
    let candidates;
    if (item.placement === 'wall') {
      candidates = findWallCandidates(template, room, null);
    } else if (item.placement === 'wall_opposite') {
      const opp = lastWall ? oppositeWall(lastWall) : null;
      candidates = findWallCandidates(template, room, opp);
    } else if (item.placement === 'corner') {
      candidates = findCornerCandidates(template, room);
    } else {
      // center（默认）
      candidates = findCenterCandidates(template, room);
    }

    const result = selectAndPlace(template, room, candidates, occupied, occupiedFootprint, placedBlocks);
    if (result.placed) {
      if (result.wall) lastWall = result.wall;
      placedItems.push({ id: item.id, x: result.absX, z: result.absZ, rotation: result.rotation });
    } else {
      warnings.push(`家具 ${item.id} 在房间 ${room.type} 放置失败：空间不足`);
    }
  }

  return { blocks: placedBlocks, occupied, warnings, placedItems };
}

/**
 * 为整栋建筑添加家具。
 * @param {Array<{x,y,z,type}>} blocks 建筑方块列表
 * @param {object} [options] {trace?, buildingType?, intentRooms?, explicitFurniture?, furnish=true}
 * @returns {{blocks:Array, rooms:Array, furnitureBlocks:Array, warnings:Array, placedSummary:Array}}
 */
export function furnishBuilding(blocks, options = {}) {
  const {
    trace,
    buildingType,
    intentRooms,
    explicitFurniture,
    furnish = true,
  } = options;

  if (furnish === false) {
    return { blocks, rooms: [], furnitureBlocks: [], warnings: [], placedSummary: [] };
  }

  // 1. 提取房间
  let rooms;
  if (trace && Array.isArray(trace) && trace.length > 0) {
    // P1 修复：改用增强版 trace 提取（识别 ROOM_TRACE_LABELS 白名单）
    rooms = extractRoomsFromTraceEnhanced(trace, buildingType, intentRooms);
    // 回退：若 enhanced 提取仍为空（trace 中所有标签都不在白名单内），
    // 说明 grammar 未产生任何房间语义标签，回退到方块启发式识别。
    if (rooms.length === 0) {
      rooms = detectRoomsFromBlocks(blocks);
      rooms = assignRoomTypes(rooms, buildingType, intentRooms);
    }
  } else {
    rooms = detectRoomsFromBlocks(blocks);
    rooms = assignRoomTypes(rooms, buildingType, intentRooms);
  }

  // 2. 逐房间放置
  const allFurnitureBlocks = [];
  const warnings = [];
  const placedSummary = [];
  rooms.forEach((room, idx) => {
    let explicitItems = [];
    if (explicitFurniture && Array.isArray(explicitFurniture)) {
      const match = explicitFurniture.find(
        (ef) => ef.room === room.type || ef.room === idx || ef.room === roomIndexKey(room, idx),
      );
      if (match && Array.isArray(match.items)) explicitItems = match.items;
    }
    const res = placeFurnitureInRoom(room, explicitItems);
    allFurnitureBlocks.push(...res.blocks);
    warnings.push(...res.warnings);
    placedSummary.push({
      room: room.type,
      x: room.x1,
      z: room.z1,
      placed: res.placedItems.length,
    });
  });

  // 3. 合并：建筑方块优先，家具方块只在该坐标无建筑方块时加入
  const map = new Map();
  for (const b of blocks) map.set(key(b.x, b.y, b.z), b);
  for (const b of allFurnitureBlocks) {
    const k = key(b.x, b.y, b.z);
    if (!map.has(k)) map.set(k, b);
  }
  const merged = [...map.values()];

  return {
    blocks: merged,
    rooms,
    furnitureBlocks: allFurnitureBlocks,
    warnings,
    placedSummary,
  };
}

/** 房间索引辅助键（用于 explicitFurniture 匹配，预留扩展） */
function roomIndexKey(room, idx) {
  return '#' + idx;
}
