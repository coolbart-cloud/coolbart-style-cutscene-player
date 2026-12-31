/**
 * lighting-system.js — 独立照明规划与放置系统
 *
 * 项目背景：
 *   原 seq-details.js 的照明逻辑只在建筑四个内角放荧石，8 个房间共享 4 个光源，
 *   房间内部严重黑暗。本模块把照明抽成独立的确定性阶段：
 *     - 每个房间至少 1 个光源；
 *     - 大房间（XZ 面积 > 25 格）放 2 个光源；
 *     - 楼梯井旁补 1 个火把（torch）；
 *     - 光源类型：默认荧石（glowstone，亮度 15，悬浮于天花板下）。
 *
 * 纯函数风格，Node ESM，方块格式 {x, y, z, type}，零项目依赖。
 * 房间格式同时兼容：
 *   - 新格式：{id, type, x, y, z, width, height, depth, floor, adjacency}
 *   - 旧格式：{x, y, z, dx, dy, dz, type, label}
 */

/* ================ 房间几何工具 ================ */

/**
 * 取房间 XZ 尺寸（兼容 width/dx、depth/dz）。
 * @param {object} room
 * @returns {{w:number, d:number, h:number, x:number, y:number, z:number}}
 */
function roomDims(room) {
  const x = Math.round(room.x);
  const y = Math.round(room.y);
  const z = Math.round(room.z);
  const w = Math.round(room.width != null ? room.width : room.dx);
  const h = Math.round(room.height != null ? room.height : room.dy);
  const d = Math.round(room.depth != null ? room.depth : room.dz);
  return { x, y, z, w, h, d };
}

/**
 * 计算房间面积（XZ 平面的格子数）。
 * @param {object} room
 * @returns {number}
 */
export function roomArea(room) {
  const { w, d } = roomDims(room);
  return w * d;
}

/* ================ 位置偏移（避开楼梯井/内墙） ================ */

/**
 * 在房间 XZ 范围内寻找最近的空位（螺旋偏移搜索）。
 * 候选点若落在 blocked 集合内，则向外扩 1 格继续找。
 *
 * @param {number} cx - 期望中心 x
 * @param {number} cz - 期望中心 z
 * @param {object} bounds - {xMin, xMax, zMin, zMax} 房间内部 XZ 范围
 * @param {Set<string>} blocked - 已占用位置集合（key: "x,z"，只看 XZ）
 * @returns {{x:number, z:number}}
 */
function findFreeXZ(cx, cz, bounds, blocked) {
  const startX = Math.round(cx);
  const startZ = Math.round(cz);
  if (!blocked.has(`${startX},${startZ}`)) return { x: startX, z: startZ };

  // 螺旋搜索：半径 1,2,3...
  for (let r = 1; r <= Math.max(8, Math.max(bounds.xMax - bounds.xMin, bounds.zMax - bounds.zMin)); r++) {
    // 遍历正方形边框
    for (let dx = -r; dx <= r; dx++) {
      const candidates = [
        { x: startX + dx, z: startZ - r },
        { x: startX + dx, z: startZ + r },
        { x: startX - r, z: startZ + dx },
        { x: startX + r, z: startZ + dx },
      ];
      for (const c of candidates) {
        if (c.x < bounds.xMin || c.x > bounds.xMax) continue;
        if (c.z < bounds.zMin || c.z > bounds.zMax) continue;
        if (!blocked.has(`${c.x},${c.z}`)) return c;
      }
    }
  }
  // 兜底：返回原位置（由 placeLights 最终判断是否真的被占用）
  return { x: startX, z: startZ };
}

/* ================ 单房间照明规划 ================ */

/**
 * 为单个房间计算光源位置。
 *
 * 规则：
 *   - 小房间（XZ 面积 <= 25）：1 个光源，位于房间中心天花板下方 1 格；
 *   - 大房间（XZ 面积 > 25）：2 个光源，位于两个对角四分之一点；
 *   - y 坐标 = 房间顶部 - 2（天花板下方 1 格），不低于房间底部；
 *   - 若候选点落在楼梯井/内墙（occupiedSet），螺旋偏移到最近空位。
 *
 * @param {object} room - 房间对象（兼容新旧格式）
 * @param {number} wallHeight - 墙体顶部 y 坐标（用作 y 上限参考）
 * @param {Set<string>} occupiedSet - 已占用位置集合（key: "x,y,z"），用于避让
 * @returns {Array<{x:number,y:number,z:number,type:string,roomId:string,category:string}>}
 */
export function planRoomLights(room, wallHeight, occupiedSet) {
  const { x, y, z, w, h, d } = roomDims(room);
  const roomId = room.id != null ? room.id : (room.label != null ? room.label : `room_${x}_${z}`);

  // 房间 XZ 内部范围（不含墙体本身）：x .. x+w-1，z .. z+d-1
  // 房间盒子从 trace 提取时已扣除墙体，这里直接用盒子范围
  const xMin = x;
  const xMax = x + w - 1;
  const zMin = z;
  const zMax = z + d - 1;

  // 光源 y：天花板下方 1 格
  // 房间盒子顶部 = y + h - 1；光源 = y + h - 2；不低于房间底部 y
  let lightY = y + h - 2;
  if (lightY < y) lightY = y;
  // 不超过墙顶 - 1（确保在室内）
  if (wallHeight != null && lightY > wallHeight - 1) lightY = wallHeight - 1;

  // 把 occupiedSet 简化为 XZ 占用（同 y 层冲突由 placeLights 最终判定）
  const blockedXZ = new Set();
  for (const key of occupiedSet) {
    const parts = key.split(',');
    if (parts.length >= 2) blockedXZ.add(`${parts[0]},${parts[1]}`);
  }

  const area = w * d;
  const pts = [];
  if (area > 25) {
    // 大房间：两个对角四分之一点
    pts.push({ cx: x + Math.round(w * 0.25), cz: z + Math.round(d * 0.25) });
    pts.push({ cx: x + Math.round(w * 0.75), cz: z + Math.round(d * 0.75) });
  } else {
    // 小房间：中心
    pts.push({ cx: x + Math.floor(w / 2), cz: z + Math.floor(d / 2) });
  }

  const out = [];
  const seen = new Set();
  for (const p of pts) {
    const free = findFreeXZ(p.cx, p.cz, { xMin, xMax, zMin, zMax }, blockedXZ);
    const key = `${free.x},${lightY},${free.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      x: free.x,
      y: lightY,
      z: free.z,
      type: 'glowstone',
      roomId,
      category: 'light',
    });
  }
  return out;
}

/* ================ 总照明计划 ================ */

/**
 * 计算照明计划：每个房间至少 1 个光源，大房间 2 个；楼梯井旁补火把。
 *
 * @param {Array<object>} rooms - 房间列表（兼容新旧格式）
 * @param {object} boundary - {width, height, depth}
 * @param {object} wallsInfo - {wallHeight, perimeter, interior}
 * @param {Array<object>} stairwells - 楼梯井列表，格式 {x1,z1,x2,z2,stepX1,stepX2,stepZ1,stepZ2,fromY,toY}
 * @returns {Array<{x,y,z,type,roomId,category}>} 光源位置计划
 * @deprecated 过期：被 calculateLightingV3 替代（门窗避让+室外火把）。仅作参考，将于未来版本移除。
 */
export function calculateLighting(rooms, boundary, wallsInfo, stairwells) {
  const wInfo = wallsInfo || {};
  const b = boundary || {};
  const wallHeight = wInfo.wallHeight != null ? wInfo.wallHeight : (b.height != null ? b.height - 1 : 7);
  const swList = stairwells || [];

  // 构建楼梯井占用集合（XZ 层）：光源不能掉进楼梯井洞口
  const blocked = new Set();
  for (const sw of swList) {
    for (let x = sw.x1; x <= sw.x2; x++) {
      for (let z = sw.z1; z <= sw.z2; z++) {
        blocked.add(`${x},${z}`);
      }
    }
  }
  // 内墙位置也加入避让集
  const interior = wInfo.interior || [];
  for (const ib of interior) {
    blocked.add(`${ib.x},${ib.z}`);
  }

  const plan = [];

  // 1. 每个房间的光源
  for (const room of rooms || []) {
    const lights = planRoomLights(room, wallHeight, blocked);
    plan.push(...lights);
  }

  // 2. 楼梯井旁补火把（torch）：在楼梯井东侧或南侧紧贴的空位
  for (const sw of swList) {
    // 火把高度：二楼楼板上方 1 格（y = 5，与 seq-details 楼梯围栏同层）
    const torchY = (sw.toY != null ? sw.toY : 4) + 1;
    // 候选位置：楼梯井东侧 (x2+1, z 中点) 和南侧 (x 中点, z1-1)
    const midZ = Math.floor((sw.z1 + sw.z2) / 2);
    const midX = Math.floor((sw.x1 + sw.x2) / 2);
    const candidates = [
      { x: sw.x2 + 1, z: midZ },
      { x: midX, z: sw.z1 - 1 },
    ];
    for (const c of candidates) {
      const key = `${c.x},${torchY},${c.z}`;
      if (blocked.has(`${c.x},${c.z}`)) continue;
      plan.push({
        x: c.x,
        y: torchY,
        z: c.z,
        type: 'torch',
        roomId: 'stairwell',
        category: 'light_stair',
      });
      break; // 每个楼梯井只放 1 个火把
    }
  }

  return plan;
}

/* ================ 光源放置 ================ */

/**
 * 在方块数组中放置光源。跳过已占用位置，返回新增的光源方块。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks - 现有方块数组（不修改）
 * @param {Array<{x,y,z,type,roomId,category}>} lightingPlan - calculateLighting 的输出
 * @returns {{added: Array<{x,y,z,type,category}>, skipped: number}}
 */
export function placeLights(blocks, lightingPlan) {
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  let skipped = 0;
  const seen = new Set();
  for (const light of lightingPlan || []) {
    const key = `${light.x},${light.y},${light.z}`;
    if (occupied.has(key) || seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    occupied.add(key);
    added.push({
      x: light.x,
      y: light.y,
      z: light.z,
      type: light.type,
      category: light.category || 'light',
    });
  }
  return { added, skipped };
}

/* ================ V2 照明规划：楼板避让 + 火把边界修正（追加，不修改上方任何函数） ================ */

/**
 * calculateLightingV2 — V2 版照明规划：在 calculateLighting 基础上做后处理修正。
 *
 * 与 calculateLighting 的区别（只做加法，不修改原函数）：
 *   - 新增第5个参数 floorLevels：楼板 y 坐标数组（如 [0, 4]）；
 *   - 对每个光源计划做【楼板避让】：如果 lightY 落在某个楼板 y 上，
 *     则向下偏移直到不在楼板上且不低于房间底部 y；
 *   - 对火把位置做【边界修正】：候选 x 必须在 [1, width-2] 范围内，
 *     z 必须在 [1, depth-2] 范围内，不能落在外墙上；
 *     若 sw.x2+1 越界则改用 sw.x1-1；两侧都越界则跳过该火把。
 *
 * 实现策略：先调用现有 calculateLighting 得到基础计划，再遍历修正。
 *
 * @param {Array<object>} rooms - 房间列表
 * @param {object} boundary - {width, height, depth}
 * @param {object} wallsInfo - {wallHeight, perimeter, interior}
 * @param {Array<object>} stairwells - 楼梯井列表
 * @param {Array<number>} floorLevels - 楼板 y 坐标数组，如 [0, 4]
 * @returns {Array<{x,y,z,type,roomId,category}>} 修正后的光源计划
 * @deprecated 过期：被 calculateLightingV3 替代（门窗避让+室外火把）。仅作参考，将于未来版本移除。
 */
export function calculateLightingV2(rooms, boundary, wallsInfo, stairwells, floorLevels) {
  const basePlan = calculateLighting(rooms, boundary, wallsInfo, stairwells);
  const flSet = new Set(floorLevels || []);
  const b = boundary || {};
  const width = b.width != null ? b.width : 10;
  const depth = b.depth != null ? b.depth : 10;

  // 房间 y 下限查找表（按 roomId 查 room.y）
  const roomYMap = new Map();
  for (const r of rooms || []) {
    const { y } = roomDims(r);
    const rid = r.id != null ? r.id : (r.label != null ? r.label : `room_${r.x}_${r.z}`);
    roomYMap.set(rid, y);
  }

  const corrected = [];
  const seenKeys = new Set();

  for (const light of basePlan) {
    let { x, y, z, type, roomId, category } = light;

    /* --- 楼板避让：如果 y 落在楼板上，向下偏移 --- */
    if (category === 'light' || category === 'light_stair') {
      if (flSet.has(y)) {
        const roomBottom = roomYMap.get(roomId);
        // 向下找最近的非楼板层
        while (flSet.has(y) && (roomBottom == null || y > roomBottom)) {
          y--;
        }
      }
    }

    /* --- 火把边界修正：不能落在外墙上 --- */
    if (category === 'light_stair') {
      // 检查 x/z 是否落在外墙位置（x=0, x=width-1, z=0, z=depth-1）
      const onExteriorX = x <= 0 || x >= width - 1;
      const onExteriorZ = z <= 0 || z >= depth - 1;
      if (onExteriorX || onExteriorZ) {
        // 尝试从楼梯井另一侧找位置
        const swList = stairwells || [];
        let replaced = false;
        for (const sw of swList) {
          const midZ = Math.floor((sw.z1 + sw.z2) / 2);
          const midX = Math.floor((sw.x1 + sw.x2) / 2);
          // 候选1：楼梯井西侧 (x = sw.x1 - 1, z = midZ)
          // 候选2：楼梯井南侧 (x = midX, z = sw.z1 - 1)
          const candidates = [
            { x: sw.x1 - 1, z: midZ },
            { x: midX, z: sw.z1 - 1 },
          ];
          for (const c of candidates) {
            if (c.x <= 0 || c.x >= width - 1) continue;
            if (c.z <= 0 || c.z >= depth - 1) continue;
            x = c.x;
            z = c.z;
            replaced = true;
            break;
          }
          if (replaced) break;
        }
        if (!replaced) continue; // 两侧都越界，跳过该火把
      }
    }

    const key = `${x},${y},${z}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    corrected.push({ x, y, z, type, roomId, category });
  }

  return corrected;
}

/* ================ V3：门窗避让照明（追加，不修改上方任何函数） ================ */

/**
 * calculateLightingV3 — V3 版照明规划：在 V2 基础上增加门窗位置避让。
 *
 * 与 calculateLightingV2 的区别（只做加法，不修改原函数）：
 *   - 新增第6个参数 openings：{ doors: [{x,y,z}], windows: [{x,y,z}] }；
 *   - 从 openings 构建门窗 XZ 占用集合；
 *   - 对每个光源计划做【门窗避让】：如果光源 XZ 位置落在门或窗的 XZ 上，
 *     则使用 findFreeXZ 螺旋搜索到最近的非门窗位置；
 *   - 室外门口两侧补火把（torch）：在每个门的外侧（z=-1 或 z=depth 等）
 *     放置火把，高度 y=1（与门同层）。
 *
 * 实现策略：先调用 calculateLightingV2 得到基础计划，再遍历修正 + 追加室外火把。
 *
 * @param {Array<object>} rooms - 房间列表
 * @param {object} boundary - {width, height, depth}
 * @param {object} wallsInfo - {wallHeight, perimeter, interior}
 * @param {Array<object>} stairwells - 楼梯井列表
 * @param {Array<number>} floorLevels - 楼板 y 坐标数组
 * @param {object} [openings] - 门窗位置 { doors: [{x,y,z}], windows: [{x,y,z}] }
 * @returns {Array<{x,y,z,type,roomId,category}>} 修正后的光源计划
 */
export function calculateLightingV3(rooms, boundary, wallsInfo, stairwells, floorLevels, openings) {
  // 先调用 V2 得到基础计划（含楼板避让 + 火把边界修正）
  const basePlan = calculateLightingV2(rooms, boundary, wallsInfo, stairwells, floorLevels);

  const b = boundary || {};
  const width = b.width != null ? b.width : 10;
  const depth = b.depth != null ? b.depth : 10;

  // 构建门窗 XZ 占用集合
  const doorWindowXZ = new Set();
  const op = openings || {};
  for (const d of op.doors || []) {
    doorWindowXZ.add(`${d.x},${d.z}`);
  }
  for (const w of op.windows || []) {
    doorWindowXZ.add(`${w.x},${w.z}`);
  }

  // 房间 XZ 范围查找表（按 roomId）
  const roomBounds = new Map();
  for (const r of rooms || []) {
    const { x, z, w, d } = roomDims(r);
    const rid = r.id != null ? r.id : (r.label != null ? r.label : `room_${x}_${z}`);
    roomBounds.set(rid, {
      xMin: x,
      xMax: x + w - 1,
      zMin: z,
      zMax: z + d - 1,
    });
  }

  const corrected = [];
  const seenKeys = new Set();

  for (const light of basePlan) {
    let { x, y, z, type, roomId, category } = light;

    /* --- 门窗避让：如果 XZ 落在门/窗上，螺旋偏移 --- */
    if ((category === 'light' || category === 'light_stair') && doorWindowXZ.has(`${x},${z}`)) {
      const bounds = roomBounds.get(roomId) || {
        xMin: 1, xMax: width - 2, zMin: 1, zMax: depth - 2,
      };
      const free = findFreeXZ(x, z, bounds, doorWindowXZ);
      x = free.x;
      z = free.z;
    }

    const key = `${x},${y},${z}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    corrected.push({ x, y, z, type, roomId, category });
  }

  /* --- 室外门口两侧火把 --- */
  for (const door of op.doors || []) {
    const torchY = door.y != null ? door.y : 1;
    // 判定门在哪个外墙上，决定火把放在哪一侧
    const candidates = [];
    if (door.z <= 0) {
      // 门在北墙(z=0)，火把放在 z=-1 两侧
      candidates.push({ x: door.x - 1, z: -1 });
      candidates.push({ x: door.x + 1, z: -1 });
    } else if (door.z >= depth - 1) {
      // 门在南墙(z=depth-1)，火把放在 z=depth 两侧
      candidates.push({ x: door.x - 1, z: depth });
      candidates.push({ x: door.x + 1, z: depth });
    } else if (door.x <= 0) {
      // 门在西墙(x=0)，火把放在 x=-1 两侧
      candidates.push({ x: -1, z: door.z - 1 });
      candidates.push({ x: -1, z: door.z + 1 });
    } else if (door.x >= width - 1) {
      // 门在东墙(x=width-1)，火把放在 x=width 两侧
      candidates.push({ x: width, z: door.z - 1 });
      candidates.push({ x: width, z: door.z + 1 });
    }
    for (const c of candidates) {
      const key = `${c.x},${torchY},${c.z}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      corrected.push({
        x: c.x,
        y: torchY,
        z: c.z,
        type: 'torch',
        roomId: 'exterior_door',
        category: 'light_exterior',
      });
    }
  }

  return corrected;
}

export default {
  calculateLighting,
  calculateLightingV2,
  calculateLightingV3,
  placeLights,
  roomArea,
  planRoomLights,
};
