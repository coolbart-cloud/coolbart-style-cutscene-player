/**
 * seq-walls.js — 顺序构建管线 · 第 2 阶段：墙体框架
 *
 * 本文件属于顺序构建管线的第 2 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义（深化版）：地基完成后砌起完整实心墙体框架，包括：
 *   1. 外墙     1 格厚，沿建筑边界，y: 1..height-1（y=0 是防潮层/楼板）；
 *               材料按 buildingType：house→planks，castle/church→stone；
 *   2. 角柱     建筑四个角，y: 1..height-1，更结实的材料
 *               （house→oak_log，castle/church→stone_bricks），角柱覆盖角点位置；
 *   3. 内墙隔断 相邻房间（x 或 z 方向边界重合）之间砌 1 格厚内墙（planks），
 *               高度 y: 1..wallTopY（有二楼时到 y=3，否则到 height-2）；
 *   4. 横梁     内墙顶部（y = wallTopY+1）加一层 oak_log 横梁，增强结构感。
 *
 * 关键设计：本阶段建【完整实心墙】，门窗洞口不在此预留——
 * 而是在第 5 阶段（seq-openings）建成后再清除。
 * 去重：角柱覆盖角点（不与外墙重复）；本阶段跳过上一阶段已占用的位置。
 */

// [H1] 二楼阈值统一：从 building-constants.js 引入（追加）
import { hasSecondFloor } from './building-constants.js?v=202612292140';
// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';

/**
 * 按建筑类型取外墙材料。
 * @param {string} buildingType
 * @returns {{wallMaterial: string, cornerMaterial: string}}
 */
function pickMaterials(buildingType, overrides) {
  const t = String(buildingType || '').toLowerCase();
  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  let wallMaterial = null;
  let cornerMaterial = null;
  if (t === 'castle' || t === 'church') {
    wallMaterial = MATERIALS.common.stone; cornerMaterial = MATERIALS.common.stoneBricks; // [H6] 原 'stone'/'stone_bricks'
  } else {
    // house 及其它默认
    wallMaterial = MATERIALS.common.planks; cornerMaterial = MATERIALS.common.oakLog; // [H6] 原 'planks'/'oak_log'
  }
  // [WO-03B] 风格材质覆盖：style -> materialOverrides.wall 生效；corner 未单独指定时保持原角柱材料
  if (typeof ov.wall === 'string' && ov.wall) wallMaterial = ov.wall;
  if (typeof ov.corner === 'string' && ov.corner) cornerMaterial = ov.corner;
  return { wallMaterial, cornerMaterial };
}

/**
 * buildWalls — 沿建筑边界建外墙框架 + 角柱 + 内墙隔断 + 横梁。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary: { width, height, depth }、rooms: []
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildWallsV3 替代（V3比例锚定管线）。仅作兼容保留，将于未来版本移除。
 */
export function buildWalls(blocks, context) {
  const { width, height, depth } = context.boundary;
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];
  const { wallMaterial, cornerMaterial } = pickMaterials(context.buildingType, context.materialOverrides);

  // 上一阶段已占用的位置（防潮层 y=0 等），本阶段不重复铺
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  // stage 内的方块表：key "x,y,z" -> block（后写覆盖，角柱覆盖角点外墙）
  const placed = new Map();
  const perimeter = [];
  const cornersList = [];
  const interiorList = [];
  const beamsList = [];

  const yMin = 1;
  const yMax = height - 1;
  // 内墙顶高：有二楼（height>=THRESHOLD，二楼楼板在 y=4）时内墙砌到 y=3，否则到 height-2
  const wallTopY = hasSecondFloor(height) ? 3 : height - 2; // [H1] 统一阈值
  const beamY = wallTopY + 1;

  const tryPlace = (x, y, z, type) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type };
    placed.set(key, block);
    return block;
  };

  /* ---------- 1. 外墙（1 格厚，完整实心墙，不留洞口） ---------- */
  // 西墙 x=0、东墙 x=width-1：z:0..depth-1
  for (let y = yMin; y <= yMax; y++) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(0, y, z, wallMaterial);
      if (b1) perimeter.push(b1);
      const b2 = tryPlace(width - 1, y, z, wallMaterial);
      if (b2) perimeter.push(b2);
    }
  }
  // 南墙 z=0、北墙 z=depth-1：x:1..width-2（角点由西/东墙覆盖，去重）
  for (let y = yMin; y <= yMax; y++) {
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, y, 0, wallMaterial);
      if (b1) perimeter.push(b1);
      const b2 = tryPlace(x, y, depth - 1, wallMaterial);
      if (b2) perimeter.push(b2);
    }
  }

  /* ---------- 2. 角柱（覆盖角点，材料更结实） ---------- */
  const cornerPoints = [
    { x: 0, z: 0 },
    { x: width - 1, z: 0 },
    { x: 0, z: depth - 1 },
    { x: width - 1, z: depth - 1 },
  ];
  for (const c of cornerPoints) {
    for (let y = yMin; y <= yMax; y++) {
      const key = `${c.x},${y},${c.z}`;
      // 角柱直接覆盖角点位置（Map 后写生效），不与外墙重复记录
      const block = { x: c.x, y, z: c.z, type: cornerMaterial };
      placed.set(key, block);
      cornersList.push(block);
      // 从 perimeter 中移除角点记录（角柱不与外墙重复计算）
      for (let i = perimeter.length - 1; i >= 0; i--) {
        const p = perimeter[i];
        if (p.x === c.x && p.z === c.z && p.y === y) perimeter.splice(i, 1);
      }
    }
  }

  /* ---------- 3. 内墙隔断（相邻房间之间） ---------- */
  const roomName = (r) => r.label || r.type || 'room';
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i];
      const B = rooms[j];
      // 只处理同一楼层平面上的房间（y 范围重叠才砌墙）
      const aTop = (A.y || 0) + (A.dy || 0) - 1;
      const bTop = (B.y || 0) + (B.dy || 0) - 1;
      if (Math.max(A.y || 0, B.y || 0) > Math.min(aTop, bTop)) continue;

      // x 方向相邻：A 紧贴 B 左侧（A.x+A.dx === B.x），或反之
      if (A.x + A.dx === B.x || B.x + B.dx === A.x) {
        const wallX = A.x + A.dx === B.x ? B.x : A.x;
        const zMin = Math.max(A.z, B.z);
        const zMax = Math.min(A.z + A.dz - 1, B.z + B.dz - 1);
        if (zMin <= zMax) {
          for (let y = yMin; y <= wallTopY; y++) {
            for (let z = zMin; z <= zMax; z++) {
              const key = `${wallX},${y},${z}`;
              if (occupied.has(key)) continue;
              if (placed.has(key)) continue;
              const block = { x: wallX, y, z, type: MATERIALS.common.planks, roomA: roomName(A), roomB: roomName(B) };
              placed.set(key, block);
              interiorList.push(block);
            }
          }
          // 横梁：内墙顶部
          for (let z = zMin; z <= zMax; z++) {
            const key = `${wallX},${beamY},${z}`;
            if (occupied.has(key)) continue;
            if (placed.has(key)) continue;
            const block = { x: wallX, y: beamY, z, type: MATERIALS.common.oakLog };
            placed.set(key, block);
            beamsList.push(block);
          }
        }
      }
      // z 方向相邻：A 紧贴 B 南侧（A.z+A.dz === B.z），或反之
      else if (A.z + A.dz === B.z || B.z + B.dz === A.z) {
        const wallZ = A.z + A.dz === B.z ? B.z : A.z;
        const xMin = Math.max(A.x, B.x);
        const xMax = Math.min(A.x + A.dx - 1, B.x + B.dx - 1);
        if (xMin <= xMax) {
          for (let y = yMin; y <= wallTopY; y++) {
            for (let x = xMin; x <= xMax; x++) {
              const key = `${x},${y},${wallZ}`;
              if (occupied.has(key)) continue;
              if (placed.has(key)) continue;
              const block = { x, y, z: wallZ, type: MATERIALS.common.planks, roomA: roomName(A), roomB: roomName(B) };
              placed.set(key, block);
              interiorList.push(block);
            }
          }
          // 横梁：内墙顶部
          for (let x = xMin; x <= xMax; x++) {
            const key = `${x},${beamY},${wallZ}`;
            if (occupied.has(key)) continue;
            if (placed.has(key)) continue;
            const block = { x, y: beamY, z: wallZ, type: MATERIALS.common.oakLog };
            placed.set(key, block);
            beamsList.push(block);
          }
        }
      }
    }
  }

  const nextContext = {
    ...context,
    walls: {
      material: wallMaterial,
      cornerMaterial,
      yMin,
      yMax,
      wallHeight: yMax, // 墙体顶部 y 坐标
      wallTopY,
      beamY,
      perimeter, // 外墙所有方块位置
      interior: interiorList, // 内墙位置（含 roomA/roomB）
      corners: cornersList, // 角柱位置
      beams: beamsList, // 横梁位置
    },
  };

  return { blocks: [...blocks, ...Array.from(placed.values())], context: nextContext };
}

/* ================ [V3] 比例感知墙体阶段（追加，不修改上方任何函数） ================ */

/**
 * buildWallsV3 — 比例锚定版墙体框架。
 *
 * 与 buildWalls 结构完全一致，唯一区别是竖向尺寸从 context.scale 读取：
 *   - yMax       = context.scale.exteriorWallTopY（外墙顶高）
 *   - wallTopY   = context.scale.interiorWallTopY（内墙顶高）
 *   - beamY      = context.scale.interiorBeamY（内墙横梁Y）
 *
 * 降级兼容：若 context.scale 不存在，直接委托给原 buildWalls，
 * 保证旧调用路径（未接入 scale-anchor 的 sequencer）行为不变。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary: { width, height, depth }、rooms: []、
 *                         可选 scale（由 scale-anchor.js computeScale 产出）
 * @returns {{blocks: Array, context: object}}
 */
export function buildWallsV3(blocks, context) {
  // 降级兼容：无 scale 时委托原 V2 实现
  if (!context || !context.scale) {
    return buildWalls(blocks, context);
  }

  const { width, depth } = context.boundary;
  const rooms = Array.isArray(context.rooms) ? context.rooms : [];
  const { wallMaterial, cornerMaterial } = pickMaterials(context.buildingType, context.materialOverrides);
  const scale = context.scale;

  // 上一阶段已占用的位置（防潮层 y=0 等），本阶段不重复铺
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  // stage 内的方块表：key "x,y,z" -> block（后写覆盖，角柱覆盖角点外墙）
  const placed = new Map();
  const perimeter = [];
  const cornersList = [];
  const interiorList = [];
  const beamsList = [];

  const yMin = 1;
  // [V3] 竖向尺寸全部从 scale 读取，不再硬编码 height-1 / hasSecondFloor(height) ? 3 : height-2
  const yMax = scale.exteriorWallTopY;
  const wallTopY = scale.interiorWallTopY;
  const beamY = scale.interiorBeamY;

  const tryPlace = (x, y, z, type) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type };
    placed.set(key, block);
    return block;
  };

  /* ---------- 1. 外墙（1 格厚，完整实心墙，不留洞口） ---------- */
  // 西墙 x=0、东墙 x=width-1：z:0..depth-1
  for (let y = yMin; y <= yMax; y++) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(0, y, z, wallMaterial);
      if (b1) perimeter.push(b1);
      const b2 = tryPlace(width - 1, y, z, wallMaterial);
      if (b2) perimeter.push(b2);
    }
  }
  // 南墙 z=0、北墙 z=depth-1：x:1..width-2（角点由西/东墙覆盖，去重）
  for (let y = yMin; y <= yMax; y++) {
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, y, 0, wallMaterial);
      if (b1) perimeter.push(b1);
      const b2 = tryPlace(x, y, depth - 1, wallMaterial);
      if (b2) perimeter.push(b2);
    }
  }

  /* ---------- 2. 角柱（覆盖角点，材料更结实） ---------- */
  const cornerPoints = [
    { x: 0, z: 0 },
    { x: width - 1, z: 0 },
    { x: 0, z: depth - 1 },
    { x: width - 1, z: depth - 1 },
  ];
  for (const c of cornerPoints) {
    for (let y = yMin; y <= yMax; y++) {
      const key = `${c.x},${y},${c.z}`;
      // 角柱直接覆盖角点位置（Map 后写生效），不与外墙重复记录
      const block = { x: c.x, y, z: c.z, type: cornerMaterial };
      placed.set(key, block);
      cornersList.push(block);
      // 从 perimeter 中移除角点记录（角柱不与外墙重复计算）
      for (let i = perimeter.length - 1; i >= 0; i--) {
        const p = perimeter[i];
        if (p.x === c.x && p.z === c.z && p.y === y) perimeter.splice(i, 1);
      }
    }
  }

  /* ---------- 3. 内墙隔断（相邻房间之间） ---------- */
  const roomName = (r) => r.label || r.type || 'room';
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i];
      const B = rooms[j];
      // 只处理同一楼层平面上的房间（y 范围重叠才砌墙）
      const aTop = (A.y || 0) + (A.dy || 0) - 1;
      const bTop = (B.y || 0) + (B.dy || 0) - 1;
      if (Math.max(A.y || 0, B.y || 0) > Math.min(aTop, bTop)) continue;

      // x 方向相邻：A 紧贴 B 左侧（A.x+A.dx === B.x），或反之
      if (A.x + A.dx === B.x || B.x + B.dx === A.x) {
        const wallX = A.x + A.dx === B.x ? B.x : A.x;
        const zMin = Math.max(A.z, B.z);
        const zMax = Math.min(A.z + A.dz - 1, B.z + B.dz - 1);
        if (zMin <= zMax) {
          for (let y = yMin; y <= wallTopY; y++) {
            for (let z = zMin; z <= zMax; z++) {
              const key = `${wallX},${y},${z}`;
              if (occupied.has(key)) continue;
              if (placed.has(key)) continue;
              const block = { x: wallX, y, z, type: MATERIALS.common.planks, roomA: roomName(A), roomB: roomName(B) };
              placed.set(key, block);
              interiorList.push(block);
            }
          }
          // 横梁：内墙顶部
          for (let z = zMin; z <= zMax; z++) {
            const key = `${wallX},${beamY},${z}`;
            if (occupied.has(key)) continue;
            if (placed.has(key)) continue;
            const block = { x: wallX, y: beamY, z, type: MATERIALS.common.oakLog };
            placed.set(key, block);
            beamsList.push(block);
          }
        }
      }
      // z 方向相邻：A 紧贴 B 南侧（A.z+A.dz === B.z），或反之
      else if (A.z + A.dz === B.z || B.z + B.dz === A.z) {
        const wallZ = A.z + A.dz === B.z ? B.z : A.z;
        const xMin = Math.max(A.x, B.x);
        const xMax = Math.min(A.x + A.dx - 1, B.x + B.dx - 1);
        if (xMin <= xMax) {
          for (let y = yMin; y <= wallTopY; y++) {
            for (let x = xMin; x <= xMax; x++) {
              const key = `${x},${y},${wallZ}`;
              if (occupied.has(key)) continue;
              if (placed.has(key)) continue;
              const block = { x, y, z: wallZ, type: MATERIALS.common.planks, roomA: roomName(A), roomB: roomName(B) };
              placed.set(key, block);
              interiorList.push(block);
            }
          }
          // 横梁：内墙顶部
          for (let x = xMin; x <= xMax; x++) {
            const key = `${x},${beamY},${wallZ}`;
            if (occupied.has(key)) continue;
            if (placed.has(key)) continue;
            const block = { x, y: beamY, z: wallZ, type: MATERIALS.common.oakLog };
            placed.set(key, block);
            beamsList.push(block);
          }
        }
      }
    }
  }

  const nextContext = {
    ...context,
    walls: {
      material: wallMaterial,
      cornerMaterial,
      yMin,
      yMax,
      wallHeight: yMax, // 墙体顶部 y 坐标
      wallTopY,
      beamY,
      perimeter, // 外墙所有方块位置
      interior: interiorList, // 内墙位置（含 roomA/roomB）
      corners: cornersList, // 角柱位置
      beams: beamsList, // 横梁位置
      scaleSource: 'V3', // [V3] 标记尺寸来源为 scale-anchor
    },
  };

  return { blocks: [...blocks, ...Array.from(placed.values())], context: nextContext };
}
