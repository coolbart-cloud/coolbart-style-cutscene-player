/**
 * room-graph.js — 基于房间连通图的开口工程
 *
 * 项目背景：
 *   seq-openings.js 旧逻辑只按"内墙段中点"开门，不区分房间归属，
 *   导致 8 个房间只有 2 个门、房间之间不连通。
 *
 * 本模块职责：
 *   1. 构建房间邻接图（复用 spatial-plan.js 的 areRoomsAdjacent）；
 *   2. 用 BFS 在邻接图上求生成树，确保所有房间连通；
 *   3. 在已建内墙方块中为每条树边定位门洞；
 *   4. 规划外部门与外窗位置。
 *
 * 纯函数风格，Node ESM，方块格式 {x,y,z,type}。
 * 房间格式兼容：{id?, x, y, z, width|dx, height|dy, depth|dz, label?|type?}。
 */

import { areRoomsAdjacent } from './spatial-plan.js?v=202612292140';
// [H1] 二楼阈值统一：别名导入避免与本文件局部变量 hasSecondFloor 冲突（追加）
import { hasSecondFloor as buildingHasSecondFloor } from './building-constants.js?v=202612292140';

/* ================ 房间字段归一化 ================ */

/**
 * 归一化房间对象：补 id、把 dx/dy/dz 映射到 width/height/depth。
 * 不修改原对象，返回新对象。
 * @param {object} r
 * @param {number} i - 房间在数组中的下标（用于兜底 id）
 */
function normalizeRoom(r, i) {
  const width = r.width != null ? r.width : r.dx;
  const height = r.height != null ? r.height : r.dy;
  const depth = r.depth != null ? r.depth : r.dz;
  return {
    ...r,
    id: r.id != null ? r.id : `room_${i}`,
    x: r.x,
    y: r.y,
    z: r.z,
    width,
    height,
    depth,
  };
}

/* ================ 邻接图构建 ================ */

/**
 * 构建房间邻接图。
 * @param {Array<object>} rooms - 房间列表（兼容 width/height/depth 与 dx/dy/dz）
 * @returns {Map<string, Set<string>>} roomId -> 相邻 roomId 集合
 */
export function buildRoomAdjacencyGraph(rooms) {
  const norm = (rooms || []).map(normalizeRoom);
  const graph = new Map();
  for (const r of norm) graph.set(r.id, new Set());

  for (let i = 0; i < norm.length; i++) {
    for (let j = i + 1; j < norm.length; j++) {
      if (areRoomsAdjacent(norm[i], norm[j])) {
        graph.get(norm[i].id).add(norm[j].id);
        graph.get(norm[j].id).add(norm[i].id);
      }
    }
  }
  return graph;
}

/* ================ 隔墙几何推断 ================ */

/**
 * 根据两个相邻房间的盒子坐标，推断隔墙的朝向与坐标。
 * @param {object} A - 归一化房间
 * @param {object} B - 归一化房间
 * @returns {{wallOrientation:'x'|'z', wallX:number, wallZ:number}|null}
 *   wallOrientation='x' 表示隔墙在 x=常数平面、沿 z 方向延伸；
 *   wallOrientation='z' 表示隔墙在 z=常数平面、沿 x 方向延伸。
 */
function inferWallGeometry(A, B) {
  const aXEnd = A.x + A.width;
  const bXEnd = B.x + B.width;
  const gapX = Math.max(A.x, B.x) - Math.min(aXEnd, bXEnd);
  const zOverlap = A.z < B.z + B.depth && B.z < A.z + A.depth;
  if (zOverlap && gapX >= 0 && gapX <= 1) {
    // 隔墙在两房间之间：取"右房间的左边界"
    const wallX = aXEnd <= bXEnd ? aXEnd : bXEnd;
    const zMin = Math.max(A.z, B.z);
    const zMax = Math.min(A.z + A.depth - 1, B.z + B.depth - 1);
    return { wallOrientation: 'x', wallX, wallZ: Math.floor((zMin + zMax) / 2) };
  }

  const aZEnd = A.z + A.depth;
  const bZEnd = B.z + B.depth;
  const gapZ = Math.max(A.z, B.z) - Math.min(aZEnd, bZEnd);
  const xOverlap = A.x < B.x + B.width && B.x < A.x + A.width;
  if (xOverlap && gapZ >= 0 && gapZ <= 1) {
    const wallZ = aZEnd <= bZEnd ? aZEnd : bZEnd;
    const xMin = Math.max(A.x, B.x);
    const xMax = Math.min(A.x + A.width - 1, B.x + B.width - 1);
    return { wallOrientation: 'z', wallX: Math.floor((xMin + xMax) / 2), wallZ };
  }
  return null;
}

/* ================ 生成树边（需要开门的房间对） ================ */

/**
 * 用 BFS 在邻接图上求生成树，返回需要开门的房间对列表。
 * @param {Array<object>} rooms - 房间列表
 * @param {Map<string,Set<string>>} adjacencyGraph - buildRoomAdjacencyGraph 的返回值
 * @returns {Array<{roomA:string,roomB:string,wallOrientation:'x'|'z',wallX:number,wallZ:number}>}
 */
export function findRequiredOpenings(rooms, adjacencyGraph) {
  const norm = (rooms || []).map(normalizeRoom);
  if (norm.length === 0) return [];

  const idToRoom = new Map(norm.map((r) => [r.id, r]));
  const visited = new Set();
  const required = [];

  // BFS 从第一个房间开始
  const queue = [norm[0].id];
  visited.add(norm[0].id);

  while (queue.length > 0) {
    const cur = queue.shift();
    const neighbors = adjacencyGraph.get(cur) || new Set();
    for (const nxt of neighbors) {
      if (visited.has(nxt)) continue;
      visited.add(nxt);
      queue.push(nxt);

      const geom = inferWallGeometry(idToRoom.get(cur), idToRoom.get(nxt));
      required.push({
        roomA: cur,
        roomB: nxt,
        wallOrientation: geom ? geom.wallOrientation : 'x',
        wallX: geom ? geom.wallX : 0,
        wallZ: geom ? geom.wallZ : 0,
      });
    }
  }

  // 若有未访问到的孤岛房间（邻接图不连通），仍尝试把它们接上去（边可能找不到墙，会被下游跳过）
  for (const r of norm) {
    if (visited.has(r.id)) continue;
    // 找一个已访问的邻居；没有就挂在第一个房间上（几何推断会返回 null，门位置下游也会 null）
    const geom = inferWallGeometry(idToRoom.get(r.id), norm[0]);
    required.push({
      roomA: r.id,
      roomB: norm[0].id,
      wallOrientation: geom ? geom.wallOrientation : 'x',
      wallX: geom ? geom.wallX : 0,
      wallZ: geom ? geom.wallZ : 0,
    });
  }

  return required;
}

/* ================ 在已建内墙上定位门洞 ================ */

/**
 * 在已建内墙方块中，为指定房间对找合适的开门位置。
 * @param {Array<{x:number,y:number,z:number,type:string,roomA?:string,roomB?:string}>} interiorWalls
 *        context.walls.interior，带 roomA/roomB 属性
 * @param {{roomA:string,roomB:string,wallOrientation:'x'|'z',wallX:number,wallZ:number}} roomPair
 * @returns {{x:number,z:number}|null} 门洞所在的 (x,z)，找不到返回 null
 */
export function findDoorPositionOnWall(interiorWalls, roomPair) {
  if (!Array.isArray(interiorWalls) || interiorWalls.length === 0) return null;

  // 先按 wallX/wallZ 坐标筛 y=1 的内墙方块（门洞底排）
  const candidates = [];
  for (const b of interiorWalls) {
    if (b.y !== 1) continue;
    if (roomPair.wallOrientation === 'x') {
      if (b.x !== roomPair.wallX) continue;
    } else {
      if (b.z !== roomPair.wallZ) continue;
    }
    candidates.push(b);
  }
  if (candidates.length === 0) return null;

  // 取自由方向（x 墙沿 z 变化；z 墙沿 x 变化）的中点
  if (roomPair.wallOrientation === 'x') {
    const zs = candidates.map((b) => b.z).sort((a, b) => a - b);
    const midZ = zs[Math.floor(zs.length / 2)];
    return { x: roomPair.wallX, z: midZ };
  } else {
    const xs = candidates.map((b) => b.x).sort((a, b) => a - b);
    const midX = xs[Math.floor(xs.length / 2)];
    return { x: midX, z: roomPair.wallZ };
  }
}

/* ================ 外部门规划 ================ */

/**
 * 外部门规划：南墙 z=0 中间 1 个主入口；width>=10 时北墙 z=depth-1 加 1 个。
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表（预留扩展用）
 * @returns {Array<{x:number,z:number}>}
 */
export function planExteriorDoors(boundary, rooms) {
  const { width, depth } = boundary;
  const doors = [{ x: Math.floor(width / 2), z: 0 }];
  if (width >= 10) {
    doors.push({ x: Math.floor(width / 2), z: depth - 1 });
  }
  return doors;
}

/* ================ 外窗规划 ================ */

/**
 * 外窗规划：每个房间至少 1 个外窗，在房间接触的外墙上取中点，y=2 高度。
 * 避开角柱与门位。
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表
 * @param {number} wallHeight - 墙顶 y（预留扩展）
 * @param {Array<{x:number,z:number}>} [doorPositions] - 已规划的外门位置，开窗时避开
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function planWindows(boundary, rooms, wallHeight, doorPositions) {
  const { width, depth } = boundary;
  const doors = doorPositions || [];
  const doorKeys = new Set(doors.map((d) => `${d.x},${d.z}`));
  const windows = [];
  const usedKeys = new Set(doorKeys);

  const norm = (rooms || []).map(normalizeRoom);
  const isCorner = (x, z) => (x === 0 || x === width - 1) && (z === 0 || z === depth - 1);

  for (const r of norm) {
    // 收集该房间接触的外墙候选点（取房间在该墙上的中点）
    const candidates = [];
    const xMid = Math.floor(r.x + r.width / 2);
    const zMid = Math.floor(r.z + r.depth / 2);
    if (r.z === 0) candidates.push({ x: xMid, z: 0 });                 // 南墙
    if (r.z + r.depth === depth) candidates.push({ x: xMid, z: depth - 1 }); // 北墙
    if (r.x === 0) candidates.push({ x: 0, z: zMid });                 // 西墙
    if (r.x + r.width === width) candidates.push({ x: width - 1, z: zMid });  // 东墙

    // 选第一个可用候选：不角柱、不门位、不重复
    let placed = false;
    for (const c of candidates) {
      if (isCorner(c.x, c.z)) continue;
      const key = `${c.x},${c.z}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      windows.push({ x: c.x, y: 2, z: c.z });
      placed = true;
      break;
    }
    // 若所有外墙候选都被占用/角柱，兜底在南墙 x=1 开窗（不抛异常）
    if (!placed) {
      const fallback = { x: 1, y: 2, z: 0 };
      const key = `${fallback.x},${fallback.z}`;
      if (!usedKeys.has(key) && !isCorner(fallback.x, fallback.z)) {
        usedKeys.add(key);
        windows.push(fallback);
      }
    }
  }

  return windows;
}

/* ================ V2 外窗规划：贴墙匹配 + 楼层感知（追加，不修改上方 planWindows） ================ */

/**
 * planWindowsV2 — V2 版外窗规划。
 *
 * 与 planWindows 的区别（只做加法，不修改原函数）：
 *   1. 外墙匹配改为"贴墙匹配"（容差1格）：
 *      - 南墙：r.z <= 1（替代 r.z === 0）
 *      - 北墙：r.z + r.depth >= depth - 1（替代 r.z + r.depth === depth）
 *      - 西墙：r.x <= 1（替代 r.x === 0）
 *      - 东墙：r.x + r.width >= width - 1（替代 r.x + r.width === width）
 *   2. 窗户 y 坐标楼层感知：
 *      - 一楼房间（floor===0 或 y < height/2）：y = 2
 *      - 二楼房间（floor===1 或 y >= height/2）：y = 6
 *   3. 其余逻辑（避开角柱、避开门位、不重复、fallback）与 planWindows 一致。
 *
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表
 * @param {number} wallHeight - 墙顶 y（预留）
 * @param {Array<{x:number,z:number}>} [doorPositions] - 外门位置
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function planWindowsV2(boundary, rooms, wallHeight, doorPositions) {
  const { width, height, depth } = boundary;
  const doors = doorPositions || [];
  const doorKeys = new Set(doors.map((d) => `${d.x},${d.z}`));
  const windows = [];
  const usedKeys = new Set(doorKeys);

  const norm = (rooms || []).map(normalizeRoom);
  const isCorner = (x, z) => (x === 0 || x === width - 1) && (z === 0 || z === depth - 1);

  for (const r of norm) {
    // 判断楼层：优先用 floor 属性，否则用 y < height/2 推断
    const isSecondFloor = (r.floor != null) ? (r.floor === 1) : (r.y >= height / 2);
    const winY = isSecondFloor ? 6 : 2;

    // 贴墙匹配（容差1格）
    const candidates = [];
    const xMid = Math.floor(r.x + r.width / 2);
    const zMid = Math.floor(r.z + r.depth / 2);
    if (r.z <= 1) candidates.push({ x: xMid, z: 0 });                        // 南墙
    if (r.z + r.depth >= depth - 1) candidates.push({ x: xMid, z: depth - 1 }); // 北墙
    if (r.x <= 1) candidates.push({ x: 0, z: zMid });                          // 西墙
    if (r.x + r.width >= width - 1) candidates.push({ x: width - 1, z: zMid }); // 东墙

    // 选第一个可用候选
    let placed = false;
    for (const c of candidates) {
      if (isCorner(c.x, c.z)) continue;
      const key = `${c.x},${c.z}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      windows.push({ x: c.x, y: winY, z: c.z });
      placed = true;
      break;
    }
    // fallback：南墙 x=1, y=2
    if (!placed) {
      const fallback = { x: 1, y: 2, z: 0 };
      const key = `${fallback.x},${fallback.z}`;
      if (!usedKeys.has(key) && !isCorner(fallback.x, fallback.z)) {
        usedKeys.add(key);
        windows.push(fallback);
      }
    }
  }

  return windows;
}

/* ================ 二楼外门规划（追加） ================ */

/**
 * planSecondFloorDoors — 二楼外门规划。
 * 仅当建筑有二楼（height>=THRESHOLD）且存在 floor=1 的房间时返回门位。
 * 南墙主入口 y=5；width>=10 时北墙也加一个。
 */
export function planSecondFloorDoors(boundary, rooms) {
  const { width, height, depth } = boundary;
  if (!buildingHasSecondFloor(height)) return []; // [H1] 统一阈值
  const hasSecondFloor = (rooms || []).some(r => (r.floor != null ? r.floor === 1 : r.y >= height / 2));
  if (!hasSecondFloor) return [];
  const doors = [];
  const mainX = Math.floor(width / 2);
  if (mainX > 0 && mainX < width - 1) doors.push({ x: mainX, z: 0, y: 5 });
  if (width >= 10 && mainX > 0 && mainX < width - 1) doors.push({ x: mainX, z: depth - 1, y: 5 });
  return doors;
}

/* ================ V3 外窗规划：多墙多窗 + 均匀分布（追加，不修改上方 planWindowsV2） ================ */

/**
 * planWindowsV3 — V3 版外窗规划。
 *
 * 与 planWindowsV2 的区别（只做加法，不修改 V2）：
 *   1. 每个朝外房间在它接触的【每面外墙上】都尝试放窗，而非只选第一个候选 break；
 *   2. 小房间（面积<12）至少1窗；大房间（面积>=12）至少2窗，分布在不同墙面；
 *   3. 沿墙均匀分布：间距3格生成候选位置，优先选靠近房间中心的位置；
 *   4. 避开角柱、门位、已用位置（全局 usedKeys 去重）；
 *   5. 楼层感知：一楼 y=2，二楼 y=6（与 V2 一致）；
 *   6. fallback：如果一个窗都没放上，南墙 x=1 兜底。
 *
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表
 * @param {number} wallHeight - 墙顶 y（预留）
 * @param {Array<{x:number,z:number}>} [doorPositions] - 外门位置
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function planWindowsV3(boundary, rooms, wallHeight, doorPositions) {
  const { width, height, depth } = boundary;
  const doors = doorPositions || [];
  const doorKeys = new Set(doors.map((d) => `${d.x},${d.z}`));
  const windows = [];
  const usedKeys = new Set(doorKeys);

  const norm = (rooms || []).map(normalizeRoom);
  const isCorner = (x, z) => (x === 0 || x === width - 1) && (z === 0 || z === depth - 1);

  /**
   * 沿某面外墙生成候选开窗位置（均匀分布，间距3格）。
   * wall: 'south'(z=0) | 'north'(z=depth-1) | 'west'(x=0) | 'east'(x=width-1)
   * 候选位置落在房间在该墙上的投影范围内，且避开角柱（x=1..width-2 / z=1..depth-2）。
   */
  function candidatesOnWall(wall, r) {
    const out = [];
    if (wall === 'south' || wall === 'north') {
      const z = wall === 'south' ? 0 : depth - 1;
      const xStart = Math.max(1, Math.floor(r.x));
      const xEnd = Math.min(width - 2, Math.floor(r.x + r.width - 1));
      for (let x = xStart; x <= xEnd; x += 3) out.push({ x, z });
    } else {
      const x = wall === 'west' ? 0 : width - 1;
      const zStart = Math.max(1, Math.floor(r.z));
      const zEnd = Math.min(depth - 2, Math.floor(r.z + r.depth - 1));
      for (let z = zStart; z <= zEnd; z += 3) out.push({ x, z });
    }
    return out;
  }

  /** 按候选位置到房间中心的距离排序（越近越优先） */
  function sortByCenterProximity(cands, r, wall) {
    const cx = r.x + r.width / 2;
    const cz = r.z + r.depth / 2;
    return cands.slice().sort((a, b) => {
      const ax = wall === 'south' || wall === 'north' ? a.x : cx;
      const az = wall === 'south' || wall === 'north' ? cz : a.z;
      const bx = wall === 'south' || wall === 'north' ? b.x : cx;
      const bz = wall === 'south' || wall === 'north' ? cz : b.z;
      const da = Math.abs(ax - cx) + Math.abs(az - cz);
      const db = Math.abs(bx - cx) + Math.abs(bz - cz);
      return da - db;
    });
  }

  for (const r of norm) {
    // 楼层判定（与 V2 一致）
    const isSecondFloor = (r.floor != null) ? (r.floor === 1) : (r.y >= height / 2);
    const winY = isSecondFloor ? 6 : 2;

    // 贴墙匹配（容差1格），找出房间接触的所有外墙
    const touchingWalls = [];
    if (r.z <= 1) touchingWalls.push('south');
    if (r.z + r.depth >= depth - 1) touchingWalls.push('north');
    if (r.x <= 1) touchingWalls.push('west');
    if (r.x + r.width >= width - 1) touchingWalls.push('east');

    if (touchingWalls.length === 0) continue;

    // 房间面积 → 决定最少窗数
    const area = r.width * r.depth;
    const minWindows = area >= 12 ? 2 : 1;
    let placed = 0;

    // 第一轮：对每面接触的墙，放1个窗（优先靠近房间中心的位置）
    for (const wall of touchingWalls) {
      const cands = sortByCenterProximity(candidatesOnWall(wall, r), r, wall);
      for (const c of cands) {
        if (isCorner(c.x, c.z)) continue;
        const key = `${c.x},${c.z}`;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        windows.push({ x: c.x, y: winY, z: c.z });
        placed++;
        break; // 每面墙先放1个
      }
    }

    // 第二轮：如果还没达到 minWindows，在已有墙上再加第二个
    let retry = 0;
    const maxRetry = touchingWalls.length * 4;
    while (placed < minWindows && retry < maxRetry) {
      const wall = touchingWalls[retry % touchingWalls.length];
      const cands = candidatesOnWall(wall, r);
      let added = false;
      for (const c of cands) {
        if (isCorner(c.x, c.z)) continue;
        const key = `${c.x},${c.z}`;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        windows.push({ x: c.x, y: winY, z: c.z });
        placed++;
        added = true;
        break;
      }
      retry++;
      // 如果连续一整轮都没加上任何窗，说明候选位置都被占满，退出
      if (!added && retry > touchingWalls.length) break;
    }
  }

  // 全局外墙兜底补充：如果房间贴墙开窗后总数仍 < 4，
  // 在建筑四面外墙上均匀补充窗（不依赖房间是否贴外墙）。
  // 适用于房间提取后不贴外墙的场景（如 church 的房间在建筑内部）。
  const MIN_TOTAL = 4;
  if (windows.length < MIN_TOTAL) {
    const gap = 4; // 外墙开窗间距
    const extCandidates = [];
    // 南墙 z=0，x 从 1 到 width-2
    for (let x = 1; x <= width - 2; x += gap) extCandidates.push({ x, z: 0 });
    // 北墙 z=depth-1，x 从 1 到 width-2
    for (let x = 1; x <= width - 2; x += gap) extCandidates.push({ x, z: depth - 1 });
    // 西墙 x=0，z 从 1 到 depth-2
    for (let z = 1; z <= depth - 2; z += gap) extCandidates.push({ x: 0, z });
    // 东墙 x=width-1，z 从 1 到 depth-2
    for (let z = 1; z <= depth - 2; z += gap) extCandidates.push({ x: width - 1, z });

    // 一楼 y=2
    for (const c of extCandidates) {
      if (windows.length >= MIN_TOTAL) break;
      if (isCorner(c.x, c.z)) continue;
      const key = `${c.x},${c.z}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      windows.push({ x: c.x, y: 2, z: c.z });
    }
  }

  // fallback：南墙 x=1 兜底
  if (windows.length === 0) {
    const fallback = { x: 1, y: 2, z: 0 };
    const key = `${fallback.x},${fallback.z}`;
    if (!usedKeys.has(key) && !isCorner(fallback.x, fallback.z)) {
      usedKeys.add(key);
      windows.push(fallback);
    }
  }

  return windows;
}

/* ================ V4 外窗规划：比例感知（追加，不修改上方 planWindowsV3） ================ */

/**
 * planWindowsV4 — V4 版外窗规划（比例感知）。
 *
 * 与 planWindowsV3 的区别（只做加法，不修改 V3）：
 *   - 一楼窗户 y = scale.windowYStart（不再硬编码 2）
 *   - 二楼窗户 y = scale.secondFloorWindowYStart（不再硬编码 6）
 *   - 楼层判定逻辑不变（floor 属性或 y >= height/2）
 *   - 全局兜底补充与最终 fallback 的 y 也改用 scale.windowYStart
 *
 * 参数 scale 为必传；若 scale 为 null/undefined，内部降级用 y=2/y=6（与 V3 一致）。
 *
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表
 * @param {object|null} scale - scale-anchor.js computeScale 产出的比例参数集
 * @param {Array<{x:number,z:number}>} [doorPositions] - 外门位置
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function planWindowsV4(boundary, rooms, scale, doorPositions) {
  const { width, height, depth } = boundary;
  const doors = doorPositions || [];
  const doorKeys = new Set(doors.map((d) => `${d.x},${d.z}`));
  const windows = [];
  const usedKeys = new Set(doorKeys);

  const norm = (rooms || []).map(normalizeRoom);
  const isCorner = (x, z) => (x === 0 || x === width - 1) && (z === 0 || z === depth - 1);

  // 比例感知：scale 存在时用 scale 推导的 Y 坐标，否则降级 V3 硬编码值
  const firstFloorWinY = scale ? scale.windowYStart : 2;
  const secondFloorWinY = scale ? scale.secondFloorWindowYStart : 6;

  /**
   * 沿某面外墙生成候选开窗位置（均匀分布，间距3格）。
   * wall: 'south'(z=0) | 'north'(z=depth-1) | 'west'(x=0) | 'east'(x=width-1)
   */
  function candidatesOnWall(wall, r) {
    const out = [];
    if (wall === 'south' || wall === 'north') {
      const z = wall === 'south' ? 0 : depth - 1;
      const xStart = Math.max(1, Math.floor(r.x));
      const xEnd = Math.min(width - 2, Math.floor(r.x + r.width - 1));
      for (let x = xStart; x <= xEnd; x += 3) out.push({ x, z });
    } else {
      const x = wall === 'west' ? 0 : width - 1;
      const zStart = Math.max(1, Math.floor(r.z));
      const zEnd = Math.min(depth - 2, Math.floor(r.z + r.depth - 1));
      for (let z = zStart; z <= zEnd; z += 3) out.push({ x, z });
    }
    return out;
  }

  /** 按候选位置到房间中心的距离排序（越近越优先） */
  function sortByCenterProximity(cands, r, wall) {
    const cx = r.x + r.width / 2;
    const cz = r.z + r.depth / 2;
    return cands.slice().sort((a, b) => {
      const ax = wall === 'south' || wall === 'north' ? a.x : cx;
      const az = wall === 'south' || wall === 'north' ? cz : a.z;
      const bx = wall === 'south' || wall === 'north' ? b.x : cx;
      const bz = wall === 'south' || wall === 'north' ? cz : b.z;
      const da = Math.abs(ax - cx) + Math.abs(az - cz);
      const db = Math.abs(bx - cx) + Math.abs(bz - cz);
      return da - db;
    });
  }

  for (const r of norm) {
    // 楼层判定（与 V3 一致）
    const isSecondFloor = (r.floor != null) ? (r.floor === 1) : (r.y >= height / 2);
    const winY = isSecondFloor ? secondFloorWinY : firstFloorWinY;

    // 贴墙匹配（容差1格），找出房间接触的所有外墙
    const touchingWalls = [];
    if (r.z <= 1) touchingWalls.push('south');
    if (r.z + r.depth >= depth - 1) touchingWalls.push('north');
    if (r.x <= 1) touchingWalls.push('west');
    if (r.x + r.width >= width - 1) touchingWalls.push('east');

    if (touchingWalls.length === 0) continue;

    // 房间面积 → 决定最少窗数
    const area = r.width * r.depth;
    const minWindows = area >= 12 ? 2 : 1;
    let placed = 0;

    // 第一轮：对每面接触的墙，放1个窗（优先靠近房间中心的位置）
    for (const wall of touchingWalls) {
      const cands = sortByCenterProximity(candidatesOnWall(wall, r), r, wall);
      for (const c of cands) {
        if (isCorner(c.x, c.z)) continue;
        const key = `${c.x},${c.z}`;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        windows.push({ x: c.x, y: winY, z: c.z });
        placed++;
        break; // 每面墙先放1个
      }
    }

    // 第二轮：如果还没达到 minWindows，在已有墙上再加第二个
    let retry = 0;
    const maxRetry = touchingWalls.length * 4;
    while (placed < minWindows && retry < maxRetry) {
      const wall = touchingWalls[retry % touchingWalls.length];
      const cands = candidatesOnWall(wall, r);
      let added = false;
      for (const c of cands) {
        if (isCorner(c.x, c.z)) continue;
        const key = `${c.x},${c.z}`;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        windows.push({ x: c.x, y: winY, z: c.z });
        placed++;
        added = true;
        break;
      }
      retry++;
      // 如果连续一整轮都没加上任何窗，说明候选位置都被占满，退出
      if (!added && retry > touchingWalls.length) break;
    }
  }

  // 全局外墙兜底补充：如果房间贴墙开窗后总数仍 < 4，
  // 在建筑四面外墙上均匀补充窗（不依赖房间是否贴外墙）。
  const MIN_TOTAL = 4;
  if (windows.length < MIN_TOTAL) {
    const gap = 4; // 外墙开窗间距
    const extCandidates = [];
    // 南墙 z=0，x 从 1 到 width-2
    for (let x = 1; x <= width - 2; x += gap) extCandidates.push({ x, z: 0 });
    // 北墙 z=depth-1，x 从 1 到 width-2
    for (let x = 1; x <= width - 2; x += gap) extCandidates.push({ x, z: depth - 1 });
    // 西墙 x=0，z 从 1 到 depth-2
    for (let z = 1; z <= depth - 2; z += gap) extCandidates.push({ x: 0, z });
    // 东墙 x=width-1，z 从 1 到 depth-2
    for (let z = 1; z <= depth - 2; z += gap) extCandidates.push({ x: width - 1, z });

    // 一楼窗户 y（比例感知）
    for (const c of extCandidates) {
      if (windows.length >= MIN_TOTAL) break;
      if (isCorner(c.x, c.z)) continue;
      const key = `${c.x},${c.z}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      windows.push({ x: c.x, y: firstFloorWinY, z: c.z });
    }
  }

  // fallback：南墙 x=1 兜底
  if (windows.length === 0) {
    const fallback = { x: 1, y: firstFloorWinY, z: 0 };
    const key = `${fallback.x},${fallback.z}`;
    if (!usedKeys.has(key) && !isCorner(fallback.x, fallback.z)) {
      usedKeys.add(key);
      windows.push(fallback);
    }
  }

  return windows;
}

/* ================ V2 二楼外门规划：比例感知（追加，不修改上方 planSecondFloorDoors） ================ */

/**
 * planSecondFloorDoorsV2 — V2 版二楼外门规划（比例感知）。
 *
 * 与 planSecondFloorDoors 的区别（只做加法，不修改 V1）：
 *   - 二楼门 y = scale.secondFloorDoorYStart（不再硬编码 5）
 *   - hasSecondFloor 判定用 scale.hasSecondFloor（不再用 buildingHasSecondFloor(height)）
 *
 * 参数 scale 为必传。
 *
 * @param {{width:number,height:number,depth:number}} boundary
 * @param {Array<object>} rooms - 房间列表
 * @param {object} scale - scale-anchor.js computeScale 产出的比例参数集
 * @returns {Array<{x:number,z:number,y:number}>}
 */
export function planSecondFloorDoorsV2(boundary, rooms, scale) {
  const { width, depth } = boundary;
  if (!scale || !scale.hasSecondFloor) return [];
  const hasSecondFloor = (rooms || []).some(r => (r.floor != null ? r.floor === 1 : r.y >= boundary.height / 2));
  if (!hasSecondFloor) return [];
  const doors = [];
  const mainX = Math.floor(width / 2);
  const doorY = scale.secondFloorDoorYStart;
  if (mainX > 0 && mainX < width - 1) doors.push({ x: mainX, z: 0, y: doorY });
  if (width >= 10 && mainX > 0 && mainX < width - 1) doors.push({ x: mainX, z: depth - 1, y: doorY });
  return doors;
}
