/**
 * seq-openings.js — 顺序构建管线 · 第 5 阶段：门窗洞口
 *
 * 本文件属于顺序构建管线的第 5 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义（深化版）：第 2 阶段建的是【完整实心墙】，本阶段才在墙体上
 * 【清除】方块形成门 / 窗洞口（不是建墙时预留）。
 *
 *   1. 主入口门：南墙（z=0）中间位置，门洞 2 格高（y=1..2）、1 格宽；
 *      清除 (x,1,z)/(x,2,z) 两格墙体，底部 (x,1,z) 放 oak_door，
 *      上方 (x,2,z) 留空（门洞过梁空间）。建筑较大（width>=10）时北墙再加一个门。
 *   2. 窗：外墙 y=2 高度，1 格高 1 格宽，每隔 3 格一个；
 *      清除 (x,2,z) 墙体后放 glass。避开角柱与门位。
 *   3. 内部门：内墙（context.walls.interior）中段开门，保证相邻房间连通；
 *      门洞同为 2 格高 1 格宽，底部放 oak_door。
 *
 * 关键实现：用 Set 记录要清除的 "x,y,z" 位置，过滤 blocks 数组，
 * 再追加门窗方块。纯函数：不修改输入 blocks，返回新数组。
 *
 * 注意：角柱位置（x=0/x=width-1 且 z=0/z=depth-1）绝不开口。
 *
 * V2 追加（不修改旧 buildOpenings）：buildOpeningsV2 基于房间连通图生成树开内部门。
 */

import {
  buildRoomAdjacencyGraph,
  findRequiredOpenings,
  findDoorPositionOnWall,
  planExteriorDoors,
  planWindows,
  planWindowsV2,
  planWindowsV3,
  planSecondFloorDoors,
  planWindowsV4,
  planSecondFloorDoorsV2,
} from './room-graph.js?v=202612292140';
// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';

/**
 * buildOpenings — 在已建墙体上清除方块开门窗洞口。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，含 walls.perimeter/corners/interior、boundary
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildOpeningsV2_2 替代（房间连通图开口+二楼外门）。仅作参考，将于未来版本移除。
 */
// @deprecated 被 buildOpeningsV2_2 替代，V1原始版本未接入生产管线
export function buildOpenings(blocks, context) {
  const walls = context.walls || {};
  const interior = Array.isArray(walls.interior) ? walls.interior : [];
  const { width, depth } = context.boundary;

  // 要清除的墙体位置（"x,y,z"）
  const toClear = new Set();
  const doors = [];        // 外门
  const windows = [];      // 外窗
  const interiorDoors = [];// 内门

  /* ---------- 1. 外门：南墙中间（主入口），可选北墙（大建筑） ---------- */
  const doorPositions = []; // {x,z,wall}

  // 主入口：南墙 z=0，x 取中间（避开角柱 x=0 / x=width-1）
  const mainDoorX = Math.floor(width / 2);
  const mainDoorZ = 0;
  doorPositions.push({ x: mainDoorX, z: mainDoorZ });

  // 大建筑（width>=10）北墙 z=depth-1 加一个门
  if (width >= 10) {
    doorPositions.push({ x: Math.floor(width / 2), z: depth - 1 });
  }

  for (const d of doorPositions) {
    // 门洞 2 格高：清除 y=1 与 y=2 的墙体
    toClear.add(`${d.x},1,${d.z}`);
    toClear.add(`${d.x},2,${d.z}`);
    // 底部放门方块，上方 y=2 留空（门洞）
    doors.push({ x: d.x, y: 1, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 记录门所在的 (x,z)，开窗时避开
  const doorKeys = new Set(doorPositions.map((d) => `${d.x},${d.z}`));

  /* ---------- 2. 外窗：y=2，每隔 3 格一个，避开角柱与门位 ---------- */
  const windowEvery = 3;

  const tryAddWindow = (x, z) => {
    // 避开角柱
    const isCorner = (x === 0 || x === width - 1) && (z === 0 || z === depth - 1);
    if (isCorner) return;
    // 避开门位
    if (doorKeys.has(`${x},${z}`)) return;
    toClear.add(`${x},2,${z}`);
    windows.push({ x, y: 2, z, type: MATERIALS.common.glass });
  };

  // 南墙 z=0：x:1..width-2
  for (let x = 1; x <= width - 2; x++) {
    if (x % windowEvery === 0) tryAddWindow(x, 0);
  }
  // 北墙 z=depth-1：x:1..width-2（错开相位）
  for (let x = 1; x <= width - 2; x++) {
    if (x % windowEvery === 1) tryAddWindow(x, depth - 1);
  }
  // 西墙 x=0：z:1..depth-2
  for (let z = 1; z <= depth - 2; z++) {
    if (z % windowEvery === 0) tryAddWindow(0, z);
  }
  // 东墙 x=width-1：z:1..depth-2（错开相位）
  for (let z = 1; z <= depth - 2; z++) {
    if (z % windowEvery === 1) tryAddWindow(width - 1, z);
  }

  /* ---------- 3. 内部门：内墙中段开门，连通相邻房间 ---------- */
  // 取内墙 y=1 层方块，按所在平面分组：
  //   - 竖直内墙（x 恒定，z 变化）：按 x 分组收集 z
  //   - 水平内墙（z 恒定，x 变化）：按 z 分组收集 x
  const interiorY1 = interior.filter((b) => b.y === 1);
  const byX = new Map(); // x -> [z]
  const byZ = new Map(); // z -> [x]
  for (const b of interiorY1) {
    if (!byX.has(b.x)) byX.set(b.x, []);
    byX.get(b.x).push(b.z);
    if (!byZ.has(b.z)) byZ.set(b.z, []);
    byZ.get(b.z).push(b.x);
  }

  // 竖直内墙：x 固定，z 有 >=2 个连续格 → 在中间 z 开门
  for (const [x, zs] of byX) {
    if (zs.length < 2) continue;
    const sorted = [...zs].sort((a, b) => a - b);
    const midZ = sorted[Math.floor(sorted.length / 2)];
    toClear.add(`${x},1,${midZ}`);
    toClear.add(`${x},2,${midZ}`);
    interiorDoors.push({ x, y: 1, z: midZ, type: MATERIALS.common.oakDoor });
  }
  // 水平内墙：z 固定，x 有 >=2 个连续格 → 在中间 x 开门
  for (const [z, xs] of byZ) {
    if (xs.length < 2) continue;
    const sorted = [...xs].sort((a, b) => a - b);
    const midX = sorted[Math.floor(sorted.length / 2)];
    toClear.add(`${midX},1,${z}`);
    toClear.add(`${midX},2,${z}`);
    interiorDoors.push({ x: midX, y: 1, z, type: MATERIALS.common.oakDoor });
  }

  /* ---------- 4. 过滤掉被清除的墙体方块，追加门窗 ---------- */
  const cleared = blocks.filter((b) => !toClear.has(`${b.x},${b.y},${b.z}`));
  const newBlocks = [...cleared, ...doors, ...windows, ...interiorDoors];

  const nextContext = {
    ...context,
    openings: {
      doors,
      windows,
      interiorDoors,
      clearedCount: toClear.size,
    },
  };

  return { blocks: newBlocks, context: nextContext };
}

/* ================================================================
 * V2：基于房间连通图的开口工程（追加，不修改上方 buildOpenings）
 * ================================================================ */

/**
 * buildOpeningsV2 — 基于房间连通图生成树的门窗洞口规划。
 *
 * 与旧 buildOpenings 的区别：
 *   - 旧逻辑遍历内墙段按 x/z 分组找中点，不区分房间归属，门数偏少；
 *   - V2 先在 context.rooms 上建邻接图，BFS 求生成树，确保每条树边都开门。
 *
 * 回退策略：若 context.rooms 为空（旧路径），直接复用旧 buildOpenings 的结果。
 *
 * @param {Array} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 walls.interior、boundary、rooms
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildOpeningsV2_2 替代（二楼外门）。仅作参考，将于未来版本移除。
 */
// @deprecated 被 buildOpeningsV2_2 替代，V2中间版本未接入生产管线
export function buildOpeningsV2(blocks, context) {
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];

  // 回退：没有房间数据时复用旧逻辑
  if (rooms.length === 0) {
    return buildOpenings(blocks, context);
  }

  const walls = context.walls || {};
  const interior = Array.isArray(walls.interior) ? walls.interior : [];
  const { width, depth } = context.boundary;

  const toClear = new Set();
  const doors = [];         // 外门
  const windows = [];       // 外窗
  const interiorDoors = []; // 内门

  /* ---------- 1. 外部门：南墙中间 + 可选北墙 ---------- */
  const extDoorPositions = planExteriorDoors(context.boundary, rooms);
  for (const d of extDoorPositions) {
    toClear.add(`${d.x},1,${d.z}`);
    toClear.add(`${d.x},2,${d.z}`);
    doors.push({ x: d.x, y: 1, z: d.z, type: MATERIALS.common.oakDoor });
  }

  /* ---------- 2. 外窗：每个房间至少 1 个，避开角柱与门位 ---------- */
  const wallHeight = (walls && walls.wallHeight) || (context.boundary.height - 1);
  const plannedWindows = planWindows(context.boundary, rooms, wallHeight, extDoorPositions);
  for (const w of plannedWindows) {
    toClear.add(`${w.x},${w.y},${w.z}`);
    windows.push({ x: w.x, y: w.y, z: w.z, type: MATERIALS.common.glass });
  }

  /* ---------- 3. 内部门：房间连通图生成树，每条边开一个门 ---------- */
  const graph = buildRoomAdjacencyGraph(rooms);
  const required = findRequiredOpenings(rooms, graph);
  const usedDoorKeys = new Set(); // 避免在同一位置重复开门

  for (const pair of required) {
    const pos = findDoorPositionOnWall(interior, pair);
    if (!pos) continue;
    const key = `${pos.x},${pos.z}`;
    if (usedDoorKeys.has(key)) continue;
    usedDoorKeys.add(key);
    // 门洞 2 格高：清除 y=1 与 y=2，底部放门方块
    toClear.add(`${pos.x},1,${pos.z}`);
    toClear.add(`${pos.x},2,${pos.z}`);
    interiorDoors.push({ x: pos.x, y: 1, z: pos.z, type: MATERIALS.common.oakDoor });
  }

  /* ---------- 4. 兜底：若生成树边在已建内墙上找不到门位（房间有邻接但墙未砌），
     则对所有内墙段再补一次中点开门，保证至少旧逻辑的连通性。 ---------- */
  if (interiorDoors.length < rooms.length - 1 && interior.length > 0) {
    const interiorY1 = interior.filter((b) => b.y === 1);
    const byX = new Map();
    const byZ = new Map();
    for (const b of interiorY1) {
      if (!byX.has(b.x)) byX.set(b.x, []);
      byX.get(b.x).push(b.z);
      if (!byZ.has(b.z)) byZ.set(b.z, []);
      byZ.get(b.z).push(b.x);
    }
    for (const [x, zs] of byX) {
      if (zs.length < 2) continue;
      const sorted = [...zs].sort((a, b) => a - b);
      const midZ = sorted[Math.floor(sorted.length / 2)];
      const key = `${x},${midZ}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${x},1,${midZ}`);
      toClear.add(`${x},2,${midZ}`);
      interiorDoors.push({ x, y: 1, z: midZ, type: MATERIALS.common.oakDoor });
    }
    for (const [z, xs] of byZ) {
      if (xs.length < 2) continue;
      const sorted = [...xs].sort((a, b) => a - b);
      const midX = sorted[Math.floor(sorted.length / 2)];
      const key = `${midX},${z}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${midX},1,${z}`);
      toClear.add(`${midX},2,${z}`);
      interiorDoors.push({ x: midX, y: 1, z, type: MATERIALS.common.oakDoor });
    }
  }

  /* ---------- 5. 过滤被清除的墙体，追加门窗 ---------- */
  const cleared = blocks.filter((b) => !toClear.has(`${b.x},${b.y},${b.z}`));
  const newBlocks = [...cleared, ...doors, ...windows, ...interiorDoors];

  const nextContext = {
    ...context,
    openings: {
      doors,
      windows,
      interiorDoors,
      clearedCount: toClear.size,
    },
  };

  return { blocks: newBlocks, context: nextContext };
}

/* ================================================================
 * V2.1：贴墙匹配窗户 + 楼层感知（追加，不修改上方 buildOpeningsV2）
 * @deprecated 过期：被 buildOpeningsV2_2 替代（二楼外门）。仅作参考，将于未来版本移除。
 * ================================================================ */

/**
 * buildOpeningsV2_1 — 贴墙匹配窗户 + 楼层感知的门窗洞口规划。
 *
 * @param {Array} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 walls.interior、boundary、rooms
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildOpeningsV2_2 替代（二楼外门）。仅作兼容保留，将于未来版本移除。
 */
// @deprecated 零调用，未接入生产管线（STAGES_V2 使用 buildOpeningsV2_2）
export function buildOpeningsV2_1(blocks, context) {
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];
  if (rooms.length === 0) return buildOpenings(blocks, context);

  const walls = context.walls || {};
  const interior = Array.isArray(walls.interior) ? walls.interior : [];

  const toClear = new Set();
  const doors = [];
  const windows = [];
  const interiorDoors = [];

  // 1. 外部门
  const extDoorPositions = planExteriorDoors(context.boundary, rooms);
  for (const d of extDoorPositions) {
    toClear.add(`${d.x},1,${d.z}`);
    toClear.add(`${d.x},2,${d.z}`);
    doors.push({ x: d.x, y: 1, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 2. 外窗：V2.1 贴墙匹配 + 楼层感知
  const wallHeight = (walls && walls.wallHeight) || (context.boundary.height - 1);
  const plannedWindows = planWindowsV2(context.boundary, rooms, wallHeight, extDoorPositions);
  for (const w of plannedWindows) {
    toClear.add(`${w.x},${w.y},${w.z}`);
    windows.push({ x: w.x, y: w.y, z: w.z, type: MATERIALS.common.glass });
  }

  // 3. 内部门：房间连通图生成树
  const graph = buildRoomAdjacencyGraph(rooms);
  const required = findRequiredOpenings(rooms, graph);
  const usedDoorKeys = new Set();
  for (const pair of required) {
    const pos = findDoorPositionOnWall(interior, pair);
    if (!pos) continue;
    const key = `${pos.x},${pos.z}`;
    if (usedDoorKeys.has(key)) continue;
    usedDoorKeys.add(key);
    toClear.add(`${pos.x},1,${pos.z}`);
    toClear.add(`${pos.x},2,${pos.z}`);
    interiorDoors.push({ x: pos.x, y: 1, z: pos.z, type: MATERIALS.common.oakDoor });
  }

  // 4. 兜底
  if (interiorDoors.length < rooms.length - 1 && interior.length > 0) {
    const interiorY1 = interior.filter((b) => b.y === 1);
    const byX = new Map();
    const byZ = new Map();
    for (const b of interiorY1) {
      if (!byX.has(b.x)) byX.set(b.x, []);
      byX.get(b.x).push(b.z);
      if (!byZ.has(b.z)) byZ.set(b.z, []);
      byZ.get(b.z).push(b.x);
    }
    for (const [x, zs] of byX) {
      if (zs.length < 2) continue;
      const sorted = [...zs].sort((a, b) => a - b);
      const midZ = sorted[Math.floor(sorted.length / 2)];
      const key = `${x},${midZ}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${x},1,${midZ}`);
      toClear.add(`${x},2,${midZ}`);
      interiorDoors.push({ x, y: 1, z: midZ, type: MATERIALS.common.oakDoor });
    }
    for (const [z, xs] of byZ) {
      if (xs.length < 2) continue;
      const sorted = [...xs].sort((a, b) => a - b);
      const midX = sorted[Math.floor(sorted.length / 2)];
      const key = `${midX},${z}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${midX},1,${z}`);
      toClear.add(`${midX},2,${z}`);
      interiorDoors.push({ x: midX, y: 1, z, type: MATERIALS.common.oakDoor });
    }
  }

  // 5. 过滤 + 追加
  const cleared = blocks.filter((b) => !toClear.has(`${b.x},${b.y},${b.z}`));
  const newBlocks = [...cleared, ...doors, ...windows, ...interiorDoors];
  const nextCtx = {
    ...context,
    openings: { doors, windows, interiorDoors, clearedCount: toClear.size },
  };
  return { blocks: newBlocks, context: nextCtx };
}

/* ================================================================
 * V2.2：二楼外门（追加，不修改上方 buildOpeningsV2_1）
 * ================================================================ */

export function buildOpeningsV2_2(blocks, context) {
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];
  if (rooms.length === 0) return buildOpenings(blocks, context);

  const walls = context.walls || {};
  const interior = Array.isArray(walls.interior) ? walls.interior : [];

  const toClear = new Set();
  const doors = [];
  const windows = [];
  const interiorDoors = [];

  // 1. 一楼外部门
  const extDoorPositions = planExteriorDoors(context.boundary, rooms);
  for (const d of extDoorPositions) {
    toClear.add(`${d.x},1,${d.z}`);
    toClear.add(`${d.x},2,${d.z}`);
    doors.push({ x: d.x, y: 1, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 1.5 二楼外部门（新增）
  const secondFloorDoors = planSecondFloorDoors(context.boundary, rooms);
  for (const d of secondFloorDoors) {
    toClear.add(`${d.x},${d.y},${d.z}`);
    toClear.add(`${d.x},${d.y + 1},${d.z}`);
    doors.push({ x: d.x, y: d.y, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 2. 外窗：V3 多墙多窗 + 均匀分布（只做加法：V2_1 仍用 planWindowsV2，V2_2 升级为 planWindowsV3）
  const wallHeight = (walls && walls.wallHeight) || (context.boundary.height - 1);
  const plannedWindows = planWindowsV3(context.boundary, rooms, wallHeight, extDoorPositions);
  for (const w of plannedWindows) {
    toClear.add(`${w.x},${w.y},${w.z}`);
    windows.push({ x: w.x, y: w.y, z: w.z, type: MATERIALS.common.glass });
  }

  // 3. 内部门
  const graph = buildRoomAdjacencyGraph(rooms);
  const required = findRequiredOpenings(rooms, graph);
  const usedDoorKeys = new Set();
  for (const pair of required) {
    const pos = findDoorPositionOnWall(interior, pair);
    if (!pos) continue;
    const key = `${pos.x},${pos.z}`;
    if (usedDoorKeys.has(key)) continue;
    usedDoorKeys.add(key);
    toClear.add(`${pos.x},1,${pos.z}`);
    toClear.add(`${pos.x},2,${pos.z}`);
    interiorDoors.push({ x: pos.x, y: 1, z: pos.z, type: MATERIALS.common.oakDoor });
  }

  // 4. 兜底
  if (interiorDoors.length < rooms.length - 1 && interior.length > 0) {
    const interiorY1 = interior.filter((b) => b.y === 1);
    const byX = new Map();
    const byZ = new Map();
    for (const b of interiorY1) {
      if (!byX.has(b.x)) byX.set(b.x, []);
      byX.get(b.x).push(b.z);
      if (!byZ.has(b.z)) byZ.set(b.z, []);
      byZ.get(b.z).push(b.x);
    }
    for (const [x, zs] of byX) {
      if (zs.length < 2) continue;
      const sorted = [...zs].sort((a, b) => a - b);
      const midZ = sorted[Math.floor(sorted.length / 2)];
      const key = `${x},${midZ}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${x},1,${midZ}`);
      toClear.add(`${x},2,${midZ}`);
      interiorDoors.push({ x, y: 1, z: midZ, type: MATERIALS.common.oakDoor });
    }
    for (const [z, xs] of byZ) {
      if (xs.length < 2) continue;
      const sorted = [...xs].sort((a, b) => a - b);
      const midX = sorted[Math.floor(sorted.length / 2)];
      const key = `${midX},${z}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      toClear.add(`${midX},1,${z}`);
      toClear.add(`${midX},2,${z}`);
      interiorDoors.push({ x: midX, y: 1, z, type: MATERIALS.common.oakDoor });
    }
  }

  // 5. 过滤 + 追加
  const cleared = blocks.filter((b) => !toClear.has(`${b.x},${b.y},${b.z}`));
  const newBlocks = [...cleared, ...doors, ...windows, ...interiorDoors];
  const nextCtx = {
    ...context,
    openings: { doors, windows, interiorDoors, clearedCount: toClear.size },
  };
  return { blocks: newBlocks, context: nextCtx };
}

/* ================================================================
 * V3：比例感知门窗（追加，不修改上方 buildOpeningsV2_2）
 *
 * 核心变更：门洞与窗洞的 Y 坐标范围从 context.scale 读取，
 * 不再硬编码 y=1..2（门2格高）和 y=2（窗1格高）。
 * 无 context.scale 时自动降级委托 buildOpeningsV2_2。
 * ================================================================ */

/**
 * buildOpeningsV3 — 比例感知的门窗洞口规划。
 *
 * 与 buildOpeningsV2_2 的区别：
 *   - 门洞清除范围：scale.doorYStart..scale.doorYEnd（共 doorHeight 格），不再硬编码 y=1,y=2
 *   - 门方块放置在 scale.doorYStart（底部一格，上方为门洞空气）
 *   - 窗户为竖向玻璃列：从 w.y 到 w.y+scale.windowHeight-1，不再只放1格
 *   - 二楼外门调用 planSecondFloorDoorsV2（y 从 scale 读取）
 *   - 外窗调用 planWindowsV4（y 从 scale 读取）
 *   - 房间连通图、findDoorPositionOnWall、兜底逻辑与 V2_2 完全一致
 *
 * 降级：若 !context.scale，直接 return buildOpeningsV2_2(blocks, context)
 *
 * @param {Array} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 walls.interior、boundary、rooms、scale
 * @returns {{blocks: Array, context: object}}
 */
export function buildOpeningsV3(blocks, context) {
  // 降级：无比例参数时委托 V2_2
  if (!context.scale) return buildOpeningsV2_2(blocks, context);

  const scale = context.scale;
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];
  if (rooms.length === 0) return buildOpenings(blocks, context);

  const walls = context.walls || {};
  const interior = Array.isArray(walls.interior) ? walls.interior : [];

  const toClear = new Set();
  const doors = [];
  const windows = [];
  const interiorDoors = [];

  // 1. 一楼外部门（比例感知门洞）
  const extDoorPositions = planExteriorDoors(context.boundary, rooms);
  for (const d of extDoorPositions) {
    for (let dy = scale.doorYStart; dy <= scale.doorYEnd; dy++) {
      toClear.add(`${d.x},${dy},${d.z}`);
    }
    doors.push({ x: d.x, y: scale.doorYStart, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 1.5 二楼外部门（比例感知）
  const secondFloorDoors = planSecondFloorDoorsV2(context.boundary, rooms, context.scale);
  for (const d of secondFloorDoors) {
    for (let dy = d.y; dy <= d.y + scale.doorHeight - 1; dy++) {
      toClear.add(`${d.x},${dy},${d.z}`);
    }
    doors.push({ x: d.x, y: d.y, z: d.z, type: MATERIALS.common.oakDoor });
  }

  // 2. 外窗：V4 比例感知 + 竖向玻璃列
  const wallHeight = (walls && walls.wallHeight) || (context.boundary.height - 1);
  const plannedWindows = planWindowsV4(context.boundary, rooms, context.scale, extDoorPositions);
  for (const w of plannedWindows) {
    for (let wy = w.y; wy <= w.y + scale.windowHeight - 1; wy++) {
      toClear.add(`${w.x},${wy},${w.z}`);
      windows.push({ x: w.x, y: wy, z: w.z, type: MATERIALS.common.glass });
    }
  }

  // 3. 内部门：房间连通图生成树（比例感知门洞）
  const graph = buildRoomAdjacencyGraph(rooms);
  const required = findRequiredOpenings(rooms, graph);
  const usedDoorKeys = new Set();
  for (const pair of required) {
    const pos = findDoorPositionOnWall(interior, pair);
    if (!pos) continue;
    const key = `${pos.x},${pos.z}`;
    if (usedDoorKeys.has(key)) continue;
    usedDoorKeys.add(key);
    for (let dy = scale.doorYStart; dy <= scale.doorYEnd; dy++) {
      toClear.add(`${pos.x},${dy},${pos.z}`);
    }
    interiorDoors.push({ x: pos.x, y: scale.doorYStart, z: pos.z, type: MATERIALS.common.oakDoor });
  }

  // 4. 兜底（比例感知门洞）
  if (interiorDoors.length < rooms.length - 1 && interior.length > 0) {
    const interiorY1 = interior.filter((b) => b.y === 1);
    const byX = new Map();
    const byZ = new Map();
    for (const b of interiorY1) {
      if (!byX.has(b.x)) byX.set(b.x, []);
      byX.get(b.x).push(b.z);
      if (!byZ.has(b.z)) byZ.set(b.z, []);
      byZ.get(b.z).push(b.x);
    }
    for (const [x, zs] of byX) {
      if (zs.length < 2) continue;
      const sorted = [...zs].sort((a, b) => a - b);
      const midZ = sorted[Math.floor(sorted.length / 2)];
      const key = `${x},${midZ}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      for (let dy = scale.doorYStart; dy <= scale.doorYEnd; dy++) {
        toClear.add(`${x},${dy},${midZ}`);
      }
      interiorDoors.push({ x, y: scale.doorYStart, z: midZ, type: MATERIALS.common.oakDoor });
    }
    for (const [z, xs] of byZ) {
      if (xs.length < 2) continue;
      const sorted = [...xs].sort((a, b) => a - b);
      const midX = sorted[Math.floor(sorted.length / 2)];
      const key = `${midX},${z}`;
      if (usedDoorKeys.has(key)) continue;
      usedDoorKeys.add(key);
      for (let dy = scale.doorYStart; dy <= scale.doorYEnd; dy++) {
        toClear.add(`${midX},${dy},${z}`);
      }
      interiorDoors.push({ x: midX, y: scale.doorYStart, z, type: MATERIALS.common.oakDoor });
    }
  }

  // 5. 过滤 + 追加
  const cleared = blocks.filter((b) => !toClear.has(`${b.x},${b.y},${b.z}`));
  const newBlocks = [...cleared, ...doors, ...windows, ...interiorDoors];
  const nextCtx = {
    ...context,
    openings: { doors, windows, interiorDoors, clearedCount: toClear.size },
  };
  return { blocks: newBlocks, context: nextCtx };
}

