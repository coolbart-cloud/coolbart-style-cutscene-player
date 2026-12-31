// ============================================================
// furniture-placer-v2.js — 增强版家具放置引擎
//
// 核心改进（修复评估报告中的缺陷）：
//   P0-2 / P1-3: 直接使用 programme.rooms 作为房间边界，不做 flood-fill，
//                不把公共房间切碎。房间类型经 getRoomTypeMapping 映射。
//   P1-4:        放置前检查结构方块占用（structureOcc），家具不覆盖岛台/角柱。
//   P0-1:        用 seed (mulberry32) 随机化家具选择与放置顺序。
//   套装驱动:     furniture-sets.json 模板整体 AABB 放置，失败降级到规则逐件放置。
//   spawner:     放置主家具后触发子道具（如书桌上的电脑、餐桌上的蜡烛）。
//   四叉树填充:   套装后在最大空节点补装饰件。
//   风格应用:     按 style-profiles.json 的 palette 替换家具材质。
//
// 纯 ESM 模块。
// ============================================================

import {
  getFurnitureV2,
  getSetsForRoomType,
  applyStylePalette,
  runSpawners,
  reorientFurniture,
  getStyle,
} from './furniture-catalog-v2.js?v=202612292140';
import { getFurnitureList, sortByPriority } from './furniture-rules.js?v=202612292140';
import { QuadTreeNode } from './quad-tree.js?v=202612292140';
// P1: 家具尺寸自适应算法（三级降级：标准→变体→缩放）
import {
  adaptivePlaceFurniture,
  getSmallerVariant,
  findBestScale,
  createScaledTemplate,
} from './furniture-adaptive.js?v=202612292140';

/* ============================================================
 * 内部工具
 * ============================================================ */

const key = (x, y, z) => `${x},${y},${z}`;

/** mulberry32 可复现随机数生成器 */
function mulberry32(seed) {
  let a = (seed | 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * programme 房间类型 → 家具规则/套装类型名映射。
 * programme.rooms 的 type 是 living/kitchen/dining 等（不带 _room 后缀）。
 * @param {string} programmeType
 * @returns {string}
 */
export function getRoomTypeMapping(programmeType) {
  switch (programmeType) {
    case 'living': return 'living_room';
    case 'kitchen': return 'kitchen';
    case 'dining': return 'dining_room';
    case 'great_hall': return 'great_hall';
    case 'nave': return 'living_room';
    case 'bedroom': return 'bedroom';
    case 'bathroom': return 'bathroom';
    case 'study': return 'study';
    case 'closet':
    case 'library':
    case 'office':
    case 'foyer':
    case 'hallway': return 'storage';
    default: return 'living_room';
  }
}

/**
 * 把 programme 房间对象转换为内部放置用房间矩形。
 * 动态检测实际楼板位置（一楼楼板在room.y，二楼楼板在room.y+1），
 * 避免家具放在楼板上导致碰撞。
 * programme 房间: {x,y,z,width,height,depth,floorLevel,type,isPublic}
 * 内部房间: {x1,y1,z1,x2,y2,z2,floorY,w,d,h,type,isPublic}
 */
function programmeRoomToInternal(room, structureOcc) {
  const x1 = room.x;
  const z1 = room.z;
  const x2 = room.x + room.width - 1;
  const z2 = room.z + room.depth - 1;
  const y1 = room.y;
  const y2 = room.y + room.height - 1;

  // 动态检测实际楼板Y：从room.y向上扫描，找到第一个>=50%地面被实心块占据的层
  let actualFloorY = room.y;
  const footprintCount = room.width * room.depth;
  for (let scanY = room.y; scanY <= room.y + room.height; scanY++) {
    let solid = 0;
    for (let sx = x1; sx <= x2; sx++) {
      for (let sz = z1; sz <= z2; sz++) {
        if (structureOcc && structureOcc.has(sx + ',' + scanY + ',' + sz)) solid++;
      }
    }
    if (solid >= footprintCount * 0.5) {
      actualFloorY = scanY;
      break;
    }
  }

  // 动态检测天花板Y：从actualFloorY+1向上，找到第一个>=50%被实心块占据的层
  let actualCeilingY = y2;
  for (let scanY = actualFloorY + 2; scanY <= room.y + room.height + 2; scanY++) {
    let solid = 0;
    for (let sx = x1; sx <= x2; sx++) {
      for (let sz = z1; sz <= z2; sz++) {
        if (structureOcc && structureOcc.has(sx + ',' + scanY + ',' + sz)) solid++;
      }
    }
    if (solid >= footprintCount * 0.5) {
      actualCeilingY = scanY;
      break;
    }
  }

  return {
    x1, y1, z1, x2, z2, y2: actualCeilingY,
    floorY: actualFloorY + 1, // 家具放在实际楼板上方
    w: room.width,
    d: room.depth,
    h: actualCeilingY - actualFloorY,
    type: room.type,
    isPublic: !!room.isPublic,
    id: room.id,
  };
}

/* ============================================================
 * 放置核心
 * ============================================================ */

/**
 * 尝试在 (absX, absZ) 放置一件家具。
 * 检测：房间边界、结构方块占用(P1-4)、已占用硬方块。
 * soft 家具（地毯/窗帘）不占用硬碰撞，允许落在硬家具之下。
 */
function tryPlaceFurniture(template, room, absX, absZ, rotation, ctx) {
  const rt = reorientFurniture(template, rotation);
  const blocks = [];
  const footprint = [];
  const isSoft = !!template.soft;
  for (const b of rt.blocks) {
    const ax = absX + b.dx;
    const ay = room.floorY + b.dy;
    const az = absZ + b.dz;
    if (ax < room.x1 || ax > room.x2) return { success: false };
    if (az < room.z1 || az > room.z2) return { success: false };
    if (ay < room.floorY || ay > room.y2) return { success: false };
    const k = key(ax, ay, az);
    if (ctx.structureOcc.has(k)) return { success: false }; // P1-4
    if (!isSoft && ctx.occupied.has(k)) return { success: false };
    blocks.push({ x: ax, y: ay, z: az, type: b.type });
    if (b.dy === 0) footprint.push([ax, az]);
  }
  return { success: true, blocks, footprint, isSoft };
}

/** 提交放置结果到占用集合。 */
function commitPlacement(res, ctx) {
  if (!res.isSoft) {
    for (const b of res.blocks) ctx.occupied.add(key(b.x, b.y, b.z));
    ctx.hardBlocks.push(...res.blocks);
  } else {
    ctx.softBlocks.push(...res.blocks);
  }
  for (const [fx, fz] of res.footprint) ctx.footprint2D.add(fx + ',' + fz);
}

/**
 * 放置一件家具并处理其 spawner 子道具。
 * @returns {boolean} 是否放置成功
 */
function placeOne(template, room, absX, absZ, rotation, ctx) {
  const res = tryPlaceFurniture(template, room, absX, absZ, rotation, ctx);
  if (!res.success) return false;
  commitPlacement(res, ctx);
  ctx.placedCount += 1;
  // spawner 子道具
  const spawns = runSpawners(template.id, absX, room.floorY, absZ, rotation);
  for (const sp of spawns) {
    const child = getFurnitureV2(sp.furnitureId);
    if (!child) continue;
    // 子道具 y 已是绝对值（room.floorY + offset.dy）
    const subRes = tryPlaceChild(child, room, sp.x, sp.y, sp.z, sp.facing, ctx);
    if (subRes.success) {
      commitPlacement(subRes, ctx);
      ctx.placedCount += 1;
    }
  }
  return true;
}

/** spawner 子道具放置（y 为绝对值，不再加 floorY）。 */
function tryPlaceChild(template, room, absX, absY, absZ, rotation, ctx) {
  const rt = reorientFurniture(template, rotation);
  const blocks = [];
  const footprint = [];
  const isSoft = !!template.soft;
  for (const b of rt.blocks) {
    const ax = absX + b.dx;
    const ay = absY + b.dy;
    const az = absZ + b.dz;
    if (ax < room.x1 || ax > room.x2) return { success: false };
    if (az < room.z1 || az > room.z2) return { success: false };
    if (ay < room.floorY || ay > room.y2) return { success: false };
    const k = key(ax, ay, az);
    if (ctx.structureOcc.has(k)) return { success: false };
    if (!isSoft && ctx.occupied.has(k)) return { success: false };
    blocks.push({ x: ax, y: ay, z: az, type: b.type });
    if (b.dy === 0) footprint.push([ax, az]);
  }
  return { success: true, blocks, footprint, isSoft };
}

/* ============================================================
 * 套装放置
 * ============================================================ */

/**
 * 尝试放置一个家具套装。
 * @returns {boolean} 是否成功（全部 items 可放才算成功）
 */
function tryPlaceSet(set, room, ctx) {
  const b = set.bounds;
  // 房间尺寸需满足 minRoomSize（允许 w/d 互换）
  const mr = set.minRoomSize;
  const sizeOk =
    (room.w >= mr.w && room.d >= mr.d) || (room.w >= mr.d && room.d >= mr.w);
  if (!sizeOk) return false;

  const offX = Math.floor((room.w - b.w) / 2);
  const offZ = Math.floor((room.d - b.d) / 2);
  const wall = set.anchor && set.anchor.wall ? set.anchor.wall : 'north';
  let ox;
  let oz;
  if (wall === 'south') { ox = room.x1 + offX; oz = room.z2 - b.d + 1; }
  else if (wall === 'west') { ox = room.x1; oz = room.z1 + offZ; }
  else if (wall === 'east') { ox = room.x2 - b.w + 1; oz = room.z1 + offZ; }
  else if (wall === 'center') { ox = room.x1 + offX; oz = room.z1 + offZ; }
  else { ox = room.x1 + offX; oz = room.z1; } // north（默认）
  // 夹取到房间内
  ox = Math.max(room.x1, Math.min(ox, room.x2 - b.w + 1));
  oz = Math.max(room.z1, Math.min(oz, room.z2 - b.d + 1));

  // 预检全部 items
  const planned = [];
  for (const item of set.items) {
    const tpl = getFurnitureV2(item.furnitureId);
    if (!tpl) return false;
    const ax = ox + item.offset.dx;
    const az = oz + item.offset.dz;
    const res = tryPlaceFurniture(tpl, room, ax, az, item.facing, ctx);
    if (!res.success) return false;
    planned.push({ tpl, res, ax, az, facing: item.facing, item });
  }
  // 提交
  for (const p of planned) {
    commitPlacement(p.res, ctx);
    ctx.placedCount += 1;
    const spawns = runSpawners(p.tpl.id, p.ax, room.floorY + p.item.offset.dy, p.az, p.facing);
    for (const sp of spawns) {
      const child = getFurnitureV2(sp.furnitureId);
      if (!child) continue;
      const subRes = tryPlaceChild(child, room, sp.x, sp.y, sp.z, sp.facing, ctx);
      if (subRes.success) {
        commitPlacement(subRes, ctx);
        ctx.placedCount += 1;
      }
    }
  }
  ctx.warnings.push(`房间 ${room.type} 使用套装 ${set.id}`);
  return true;
}

/* ============================================================
 * v2 丰富降级家具列表（每房8-15件，含小装饰件）
 * ============================================================ */
const V2_FALLBACK = {
  living_room: [
    { id: 'sofa', placement: 'wall', count: 1 },
    { id: 'coffee_table', placement: 'center', count: 1 },
    { id: 'tv_stand', placement: 'wall', count: 1 },
    { id: 'bookshelf', placement: 'wall', count: 2 },
    { id: 'rug', placement: 'center', count: 1 },
    { id: 'lamp', placement: 'corner', count: 2 },
    { id: 'armchair', placement: 'wall', count: 1 },
    { id: 'side_table', placement: 'corner', count: 2 },
    { id: 'plant_pot', placement: 'corner', count: 2 },
    { id: 'painting', placement: 'wall', count: 2 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
    { id: 'candle', placement: 'wall', count: 2 },
  ],
  bedroom: [
    { id: 'bed', placement: 'wall', count: 1 },
    { id: 'nightstand', placement: 'wall', count: 2 },
    { id: 'wardrobe', placement: 'wall', count: 1 },
    { id: 'rug_small', placement: 'center', count: 1 },
    { id: 'table_lamp', placement: 'wall', count: 2 },
    { id: 'painting', placement: 'wall', count: 1 },
    { id: 'plant_pot', placement: 'corner', count: 1 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
    { id: 'candle', placement: 'wall', count: 1 },
    { id: 'chest', placement: 'wall', count: 1 },
  ],
  kitchen: [
    { id: 'kitchen_counter', placement: 'wall', count: 2 },
    { id: 'sink', placement: 'wall', count: 1 },
    { id: 'stove', placement: 'wall', count: 1 },
    { id: 'chest', placement: 'wall', count: 2 },
    { id: 'fridge', placement: 'corner', count: 1 },
    { id: 'table', placement: 'center', count: 1 },
    { id: 'stool', placement: 'center', count: 2 },
    { id: 'plant_pot', placement: 'corner', count: 1 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
  ],
  dining_room: [
    { id: 'dining_table', placement: 'center', count: 1 },
    { id: 'chair', placement: 'center', count: 4 },
    { id: 'chandelier', placement: 'center', count: 1 },
    { id: 'rug', placement: 'center', count: 1 },
    { id: 'side_table', placement: 'wall', count: 2 },
    { id: 'candle', placement: 'wall', count: 2 },
    { id: 'painting', placement: 'wall', count: 1 },
    { id: 'plant_pot', placement: 'corner', count: 1 },
  ],
  bathroom: [
    { id: 'toilet', placement: 'corner', count: 1 },
    { id: 'sink', placement: 'wall', count: 1 },
    { id: 'bathtub', placement: 'wall', count: 1 },
    { id: 'bathroom_cabinet', placement: 'wall', count: 1 },
    { id: 'mirror', placement: 'wall', count: 1 },
    { id: 'towel_rack', placement: 'wall', count: 1 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
    { id: 'plant_pot', placement: 'corner', count: 1 },
  ],
  study: [
    { id: 'desk', placement: 'wall', count: 1 },
    { id: 'chair_desk', placement: 'center', count: 1 },
    { id: 'bookshelf', placement: 'wall', count: 3 },
    { id: 'table_lamp', placement: 'wall', count: 1 },
    { id: 'computer', placement: 'wall', count: 1 },
    { id: 'filing_cabinet', placement: 'wall', count: 1 },
    { id: 'rug_small', placement: 'center', count: 1 },
    { id: 'painting', placement: 'wall', count: 1 },
    { id: 'plant_pot', placement: 'corner', count: 1 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
  ],
  great_hall: [
    { id: 'dining_table', placement: 'center', count: 1 },
    { id: 'bench', placement: 'center', count: 4 },
    { id: 'chandelier', placement: 'center', count: 2 },
    { id: 'rug', placement: 'center', count: 1 },
    { id: 'chest', placement: 'wall', count: 2 },
    { id: 'fireplace', placement: 'wall', count: 1 },
    { id: 'candle', placement: 'wall', count: 4 },
    { id: 'painting', placement: 'wall', count: 2 },
    { id: 'plant_pot', placement: 'corner', count: 2 },
  ],
  storage: [
    { id: 'chest', placement: 'wall', count: 4 },
    { id: 'shelf_unit', placement: 'wall', count: 2 },
    { id: 'cabinet', placement: 'wall', count: 1 },
    { id: 'ceiling_light', placement: 'center', count: 1 },
  ],
};

/** 生成沿墙候选位置（扫描整面墙，步长1，随机打乱） */
function wallCandidates(template, room, rng) {
  const candidates = [];
  const walls = ['north', 'south', 'west', 'east'];
  for (const w of walls) {
    const wr = w === 'north' ? 0 : w === 'south' ? 180 : w === 'west' ? 90 : 270;
    const rt2 = reorientFurniture(template, wr);
    const ww = rt2.size.w;
    const wd = rt2.size.d;
    if (w === 'north' || w === 'south') {
      const bz = w === 'north' ? room.z1 : room.z2 - wd + 1;
      for (let bx = room.x1; bx <= room.x2 - ww + 1; bx++) {
        candidates.push({ absX: bx, absZ: bz, rotation: wr });
      }
    } else {
      const bx = w === 'west' ? room.x1 : room.x2 - ww + 1;
      for (let bz = room.z1; bz <= room.z2 - wd + 1; bz++) {
        candidates.push({ absX: bx, absZ: bz, rotation: wr });
      }
    }
  }
  if (rng) {
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = candidates[i]; candidates[i] = candidates[j]; candidates[j] = tmp;
    }
  }
  return candidates;
}

/** 生成角落候选位置 */
function cornerCandidates(template, room) {
  const rt = reorientFurniture(template, 0);
  const rw = rt.size.w;
  const rd = rt.size.d;
  return [
    { absX: room.x1, absZ: room.z1, rotation: 0 },
    { absX: room.x2 - rw + 1, absZ: room.z1, rotation: 0 },
    { absX: room.x1, absZ: room.z2 - rd + 1, rotation: 0 },
    { absX: room.x2 - rw + 1, absZ: room.z2 - rd + 1, rotation: 0 },
  ];
}

/** 生成中心候选位置（扫描整个房间内部，随机打乱） */
function centerCandidates(template, room, rng) {
  const candidates = [];
  for (const rot of [0, 90]) {
    const rt = reorientFurniture(template, rot);
    const rw = rt.size.w;
    const rd = rt.size.d;
    for (let ax = room.x1; ax <= room.x2 - rw + 1; ax++) {
      for (let az = room.z1; az <= room.z2 - rd + 1; az++) {
        candidates.push({ absX: ax, absZ: az, rotation: rot });
      }
    }
  }
  if (rng) {
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = candidates[i]; candidates[i] = candidates[j]; candidates[j] = tmp;
    }
  }
  return candidates;
}

/** v2丰富降级逐件放置（套装失败时使用）。 */
function ruleDrivenPlace(room, ctx) {
  const mapped = getRoomTypeMapping(room.type);
  const list = V2_FALLBACK[mapped] || V2_FALLBACK.storage;
  for (const f of list) {
    const tpl = getFurnitureV2(f.id);
    if (!tpl) continue;
    if (tpl.size.w > room.w && tpl.size.d > room.d) continue;
    for (let i = 0; i < f.count; i++) {
      let candidates;
      if (f.placement === 'center') candidates = centerCandidates(tpl, room, ctx.rng);
      else if (f.placement === 'corner') candidates = cornerCandidates(tpl, room);
      else candidates = wallCandidates(tpl, room, ctx.rng);
      let done = false;
      for (const c of candidates) {
        if (placeOne(tpl, room, c.absX, c.absZ, c.rotation, ctx)) { done = true; break; }
      }
      if (!done) ctx.warnings.push('家具 ' + f.id + ' 在 ' + room.type + ' 空间不足');
    }
  }
}

/* ============================================================
 * 四叉树装饰填充
 * ============================================================ */

/** 在最大空节点填充装饰件。 */
function fillDecor(room, ctx) {
  const decoIds = ['plant_pot', 'candle', 'side_table', 'painting', 'rug_small'];
  const qt = new QuadTreeNode({ x: room.x1, z: room.z1, w: room.w, d: room.d }, 5);
  // 插入已占用 footprint
  for (const k2 of ctx.footprint2D) {
    const [fx, fz] = k2.split(',').map(Number);
    qt.insert({ x: fx, z: fz, w: 1, d: 1 });
  }
  const empties = qt.getLargestEmptyNodes();
  let placed = 0;
  const maxDeco = 8;
  for (const node of empties) {
    if (placed >= maxDeco) break;
    if (node.w < 1 || node.d < 1) continue;
    // 选一个适合小空间的装饰
    const id = decoIds[placed % decoIds.length];
    const tpl = getFurnitureV2(id);
    if (!tpl) continue;
    const ax = node.x;
    const az = node.z;
    if (placeOne(tpl, room, ax, az, 0, ctx)) placed += 1;
  }
}

/* ============================================================
 * 单房间放置入口
 * ============================================================ */

/**
 * 在单个 programme 房间内放置家具。
 * @param {object} programmeRoom programme.rooms 中的一个房间对象
 * @param {object} options {style, seed, useSets, structureOcc}
 * @returns {{hardBlocks, softBlocks, placedCount, warnings}}
 */
export function placeFurnitureInRoomV2(programmeRoom, options = {}) {
  const room = programmeRoomToInternal(programmeRoom, options.structureOcc);
  const rng = mulberry32((options.seed || 0) ^ (room.x1 * 73856093) ^ (room.z1 * 19349663));
  const ctx = {
    occupied: new Set(),
    footprint2D: new Set(),
    hardBlocks: [],
    softBlocks: [],
    warnings: [],
    placedCount: 0,
    structureOcc: options.structureOcc || new Set(),
    rng,
  };

  // 1. 尝试套装模板
  let setUsed = false;
  if (options.useSets !== false) {
    const mapped = getRoomTypeMapping(room.type);
    const sets = getSetsForRoomType(mapped);
    // seed 随机化套装顺序
    const shuffled = sets.map((s) => ({ s, r: rng() })).sort((a, b) => a.r - b.r).map((x) => x.s);
    for (const set of shuffled) {
      if (tryPlaceSet(set, room, ctx)) { setUsed = true; break; }
    }
  }

  // 2. 套装失败 → 规则驱动降级（P1: 默认启用自适应尺寸调整）
  if (!setUsed) {
    if (options.useAdaptive !== false) {
      ruleDrivenPlaceAdaptive(room, ctx);
    } else {
      ruleDrivenPlace(room, ctx);
    }
  }

  // 3. 四叉树填充装饰
  fillDecor(room, ctx);

  return {
    hardBlocks: ctx.hardBlocks,
    softBlocks: ctx.softBlocks,
    placedCount: ctx.placedCount,
    warnings: ctx.warnings,
  };
}

/* ============================================================
 * 整栋建筑放置入口
 * ============================================================ */

/**
 * 为整栋建筑放置家具（v2）。
 * 直接使用 programme.rooms 作为房间边界（不 flood-fill，修复 P0-2/P1-3）。
 *
 * @param {Array<{x,y,z,type}>} blocks 建筑方块列表
 * @param {object} options {trace?, buildingType?, programme?, style?, seed?, furnish=true}
 * @returns {{blocks, rooms, furnitureBlocks, hardBlocks, softBlocks, warnings, placedSummary, designStats}}
 */
export function furnishBuildingV2(blocks, options = {}) {
  const { programme, style, seed = 0, furnish = true, useAdaptive = true } = options;

  if (furnish === false || !programme || !Array.isArray(programme.rooms)) {
    return { blocks, rooms: [], furnitureBlocks: [], hardBlocks: [], softBlocks: [], warnings: [], placedSummary: [] };
  }

  // 结构方块占用集合（P1-4）：非空气方块坐标
  const structureOcc = new Set();
  for (const b of blocks) {
    if (b.type !== 0) structureOcc.add(key(b.x, b.y, b.z));
  }

  const allHard = [];
  const allSoft = [];
  const warnings = [];
  const placedSummary = [];

  for (const room of programme.rooms) {
    const res = placeFurnitureInRoomV2(room, {
      style,
      seed,
      useSets: true,
      structureOcc,
      useAdaptive,
    });
    allHard.push(...res.hardBlocks);
    allSoft.push(...res.softBlocks);
    warnings.push(...res.warnings);
    placedSummary.push({
      room: room.type,
      x: room.x,
      z: room.z,
      placed: res.placedCount,
    });
  }

  // 风格应用：对家具方块替换材质
  const styledHard = style ? applyStylePalette(allHard, style) : allHard;
  const styledSoft = style ? applyStylePalette(allSoft, style) : allSoft;

  // 合并：建筑方块 > 硬家具 > 软家具
  const map = new Map();
  for (const b of blocks) map.set(key(b.x, b.y, b.z), b);
  for (const b of styledHard) {
    const k = key(b.x, b.y, b.z);
    if (!map.has(k)) map.set(k, b);
  }
  for (const b of styledSoft) {
    const k = key(b.x, b.y, b.z);
    if (!map.has(k)) map.set(k, b);
  }
  const merged = [...map.values()];

  const furnitureBlocks = [...styledHard, ...styledSoft];

  // designStats（修复 P2-10）
  const designStats = {
    furnisher: 'v2',
    style: style || null,
    roomsProcessed: programme.rooms.length,
    totalFurniture: placedSummary.reduce((s, p) => s + p.placed, 0),
    avgPerRoom: programme.rooms.length ? +(placedSummary.reduce((s, p) => s + p.placed, 0) / programme.rooms.length).toFixed(2) : 0,
  };

  return {
    blocks: merged,
    rooms: programme.rooms,
    furnitureBlocks,
    hardBlocks: styledHard,
    softBlocks: styledSoft,
    warnings,
    placedSummary,
    designStats,
  };
}

/* ============================================================
 * P1: 自适应放置（三级降级：标准→变体→缩放）
 * 追加函数，不修改上方任何现有逻辑。
 * ============================================================ */

/**
 * 自适应放置一件家具并处理 spawner 子道具。
 * 与 placeOne 的区别：内部走 adaptivePlaceFurniture 三级降级。
 * 仅在 strategy='standard' 时运行原家具的 spawner（变体/缩放件不触发子道具）。
 * @returns {boolean} 是否放置成功
 */
function placeOneAdaptive(template, room, absX, absZ, rotation, ctx) {
  const res = adaptivePlaceFurniture(template, room, absX, absZ, rotation, ctx, tryPlaceFurniture);
  if (!res.success) return false;

  // 提交放置结果
  if (!res.isSoft) {
    for (const b of res.blocks) ctx.occupied.add(key(b.x, b.y, b.z));
    ctx.hardBlocks.push(...res.blocks);
  } else {
    ctx.softBlocks.push(...res.blocks);
  }
  for (const [fx, fz] of res.footprint) ctx.footprint2D.add(fx + ',' + fz);
  ctx.placedCount += 1;

  // 记录自适应策略统计
  if (!ctx.adaptiveStats) ctx.adaptiveStats = { standard: 0, variant: 0, scaled: 0, none: 0 };
  ctx.adaptiveStats[res.strategy] = (ctx.adaptiveStats[res.strategy] || 0) + 1;

  // 仅标准尺寸放置时运行 spawner 子道具
  if (res.strategy === 'standard') {
    const spawns = runSpawners(template.id, absX, room.floorY, absZ, rotation);
    for (const sp of spawns) {
      const child = getFurnitureV2(sp.furnitureId);
      if (!child) continue;
      const subRes = tryPlaceChild(child, room, sp.x, sp.y, sp.z, sp.facing, ctx);
      if (subRes.success) {
        commitPlacement(subRes, ctx);
        ctx.placedCount += 1;
      }
    }
  }
  return true;
}

/**
 * P1: 自适应规则驱动逐件放置。
 * 与 ruleDrivenPlace 的区别：
 *   1. 移除尺寸跳过检查（第 439 行）——自适应会处理大小适配
 *   2. 使用 placeOneAdaptive 替代 placeOne（三级降级）
 *   3. 警告消息标注自适应已尝试
 */
function ruleDrivenPlaceAdaptive(room, ctx) {
  const mapped = getRoomTypeMapping(room.type);
  const list = V2_FALLBACK[mapped] || V2_FALLBACK.storage;
  for (const f of list) {
    const tpl = getFurnitureV2(f.id);
    if (!tpl) continue;
    // P1: 移除尺寸跳过——自适应会缩放或换变体
    for (let i = 0; i < f.count; i++) {
      let candidates;
      if (f.placement === 'center') candidates = centerCandidates(tpl, room, ctx.rng);
      else if (f.placement === 'corner') candidates = cornerCandidates(tpl, room);
      else candidates = wallCandidates(tpl, room, ctx.rng);
      let done = false;
      for (const c of candidates) {
        if (placeOneAdaptive(tpl, room, c.absX, c.absZ, c.rotation, ctx)) { done = true; break; }
      }
      if (!done) ctx.warnings.push('家具 ' + f.id + ' 在 ' + room.type + ' 空间不足（自适应已尝试）');
    }
  }
}

export default {
  getRoomTypeMapping,
  placeFurnitureInRoomV2,
  furnishBuildingV2,
};
