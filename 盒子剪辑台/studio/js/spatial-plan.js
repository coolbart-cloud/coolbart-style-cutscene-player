/**
 * spatial-plan.js — 标准空间规划数据结构与转换层
 *
 * 项目背景：
 *   Box-Split Grammars（building-grammar.js）做空间规划时，`room` 是【非终结符】，
 *   会被规则展开为 floor_slab（终端 floor）+ room_void（终端 air）。
 *   因此 grammar 输出的 terminals 数组里只有 wall/floor/air/door/window/stairs/roof 系列/fill/pillar/ceiling
 *   等结构终端，没有 room 终端。
 *
 *   房间的空间划分信息记录在 gen.trace 数组中：每当一个非终结符 label 被展开，
 *   trace 就会推入一条 { label, ruleName, depth, boxOrigin, boxSize }。
 *   label === 'room' 的 trace 条目，就是一个房间的空间盒子。
 *
 * 本模块职责：
 *   1. 从 trace 中可靠提取房间盒子（而不是从 terminals 中误提）；
 *   2. 输出标准化空间规划结构 building / rooms / walls / stairs；
 *   3. 计算房间之间的邻接关系。
 *
 * 纯函数风格，Node ESM，方块格式 {x,y,z,type}，零项目依赖。
 */

// [H1] 二楼阈值统一：从 building-constants.js 引入（追加）
import { SECOND_FLOOR_HEIGHT_THRESHOLD } from './building-constants.js?v=202612292140';

/* ================ 区间重叠工具 ================ */

/**
 * 两个等长区间是否重叠（半开区间 [start, start+len)）。
 * @param {number} aStart
 * @param {number} aLen
 * @param {number} bStart
 * @param {number} bLen
 * @returns {boolean}
 */
function intervalsOverlap(aStart, aLen, bStart, bLen) {
  const aEnd = aStart + aLen;
  const bEnd = bStart + bLen;
  return aStart < bEnd && bStart < aEnd;
}

/* ================ trace 盒子提取 ================ */

/**
 * 从trace中提取所有label匹配指定集合的非终结符盒子。
 *
 * trace条目格式：{ label, ruleName, depth, boxOrigin:{x,y,z}, boxSize:{dx,dy,dz} }
 * 同一房间可能因 rename / split 路径被多次记录，按 (x,y,z,dx,dy,dz) 组合去重。
 *
 * @param {Array} trace - gen.trace
 * @param {Set<string>} labels - 要提取的标签集合，如 new Set(['room'])
 * @returns {Array<{x:number,y:number,z:number,dx:number,dy:number,dz:number,label:string}>}
 */
export function extractBoxesFromTrace(trace, labels) {
  const seen = new Set();
  const boxes = [];
  for (const entry of trace || []) {
    if (!entry || !labels.has(entry.label)) continue;
    const o = entry.boxOrigin;
    const s = entry.boxSize;
    if (!o || !s) continue;
    const key = `${o.x},${o.y},${o.z},${s.dx},${s.dy},${s.dz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    boxes.push({
      x: o.x,
      y: o.y,
      z: o.z,
      dx: s.dx,
      dy: s.dy,
      dz: s.dz,
      label: entry.label,
    });
  }
  return boxes;
}

/* ================ 房间邻接 ================ */

/**
 * 计算两个房间是否相邻（共享一面墙或隔1格墙厚）。
 *
 * 判定条件：
 *   1. Y 范围有重叠（同一层 / 垂直方向相交）；
 *   2. 且满足以下其一：
 *      - X 方向上相邻（两盒子 X 区间间隙在 [0,1] 格）且 Z 范围有重叠；
 *      - Z 方向上相邻（两盒子 Z 区间间隙在 [0,1] 格）且 X 范围有重叠。
 *
 * @param {object} r1 - {x,y,z,width,height,depth}
 * @param {object} r2 - 同上
 * @returns {boolean}
 */
export function areRoomsAdjacent(r1, r2) {
  // Y 方向必须重叠（同层或垂直相交）
  if (!intervalsOverlap(r1.y, r1.height, r2.y, r2.height)) return false;

  // X 方向间隙：>0 表示分离，=0 表示面接触，<0 表示X区间重叠（嵌套，不算相邻）
  const r1xEnd = r1.x + r1.width;
  const r2xEnd = r2.x + r2.width;
  const gapX = Math.max(r1.x, r2.x) - Math.min(r1xEnd, r2xEnd);
  const zOverlap = intervalsOverlap(r1.z, r1.depth, r2.z, r2.depth);
  if (zOverlap && gapX >= 0 && gapX <= 1) return true;

  // Z 方向间隙
  const r1zEnd = r1.z + r1.depth;
  const r2zEnd = r2.z + r2.depth;
  const gapZ = Math.max(r1.z, r2.z) - Math.min(r1zEnd, r2zEnd);
  const xOverlap = intervalsOverlap(r1.x, r1.width, r2.x, r2.width);
  if (xOverlap && gapZ >= 0 && gapZ <= 1) return true;

  return false;
}

/**
 * 为房间列表计算邻接关系，填充每个room的adjacency数组（存房间id）。
 * @param {Array} rooms - 房间对象数组，每个需含 id / x / y / z / width / height / depth
 * @returns {Array} 填充了adjacency的rooms（原地修改后返回）
 */
export function computeRoomAdjacency(rooms) {
  for (const r of rooms) {
    r.adjacency = [];
  }
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      if (areRoomsAdjacent(rooms[i], rooms[j])) {
        rooms[i].adjacency.push(rooms[j].id);
        rooms[j].adjacency.push(rooms[i].id);
      }
    }
  }
  return rooms;
}

/* ================ 楼层推断 ================ */

/**
 * 根据房间 y 坐标和建筑总高度推断楼层号（0=一层/地面层，1=二层...）。
 * @param {number} roomY - 房间盒子最小 y
 * @param {number} buildingHeight - 建筑总高度（格）
 * @returns {number}
 */
function inferFloor(roomY, buildingHeight) {
  if (buildingHeight <= 0) return 0;
  // 简单二分：y 在下半段算 0 层，上半段算 1 层
  return roomY < buildingHeight / 2 ? 0 : 1;
}

/* ================ 主转换函数 ================ */

/**
 * 标准空间规划数据结构：
 * {
 *   building: { xMin, yMin, zMin, xMax, yMax, zMax, type, floors },
 *   rooms: [{ id, type, x, y, z, width, height, depth, floor, adjacency: [] }],
 *   walls: [{ orientation, x, y, z, length, thickness, isExternal }],
 *   stairs: [{ x, y, z, direction, height }]
 * }
 */

/**
 * 从grammar输出中可靠提取房间。
 * 关键：从trace中提取label='room'的条目（room是非终结符，不在terminals中）。
 *
 * @param {object} gen - grammar引擎generate()返回值 {terminals, trace, warnings}
 * @param {string} buildingType - 建筑类型 'house'/'castle'/'church'/'modern'/'tower'
 * @param {object} params - { width, height, depth, seed }
 * @returns {object} 标准空间规划对象
 * @deprecated 过期：被 grammarToSpatialPlanV2 替代（扩展房间标签，支持 castle/tower/church/modern）。仅作参考，将于未来版本移除。
 */
export function grammarToSpatialPlan(gen, buildingType, params) {
  const p = params || {};
  const width = p.width != null ? p.width : 10;
  const height = p.height != null ? p.height : 10;
  const depth = p.depth != null ? p.depth : 10;

  // 建筑边界：从 (0,0,0) 到 (width-1, height-1, depth-1)
  const building = {
    xMin: 0,
    yMin: 0,
    zMin: 0,
    xMax: width - 1,
    yMax: height - 1,
    zMax: depth - 1,
    type: buildingType || 'house',
    floors: height >= SECOND_FLOOR_HEIGHT_THRESHOLD ? 2 : 1, // [H1] 统一阈值
  };

  // 从 trace 提取 room 盒子
  const roomBoxes = extractBoxesFromTrace((gen && gen.trace) || [], new Set(['room']));

  // 构造房间列表
  const rooms = roomBoxes.map((b, i) => ({
    id: `room_${i}`,
    type: 'room',
    x: b.x,
    y: b.y,
    z: b.z,
    width: b.dx,
    height: b.dy,
    depth: b.dz,
    floor: inferFloor(b.y, height),
    adjacency: [],
  }));

  // 计算邻接
  computeRoomAdjacency(rooms);

  // walls / stairs：本阶段返回空数组，后续阶段深化
  const walls = [];
  const stairs = [];

  return {
    building,
    rooms,
    walls,
    stairs,
  };
}

/* ================ V2：扩展房间标签识别（追加，不修改上方任何函数） ================ */

/**
 * ROOM_LABELS — 所有建筑类型中代表"室内空间/房间"的非终结符标签集合。
 *
 * 背景：grammarToSpatialPlan 只提取 label='room'，但 castle/tower/church/modern
 * 的规则表使用 nave/aisle/courtyard/interior/open_space 等不同标签命名室内空间，
 * 导致这4种类型的 sequencer 输入房间数=0。
 *
 * 此集合覆盖全部5种规则表（house/castle/tower/church/modern）中的室内空间标签。
 * 提取后通过 filterContainedBoxes 去除被外层空间完全包含的子空间，
 * 保证输出的是"房间级"空间而非细分构件。
 */
const ROOM_LABELS = new Set([
  // —— 通用 ——
  'room',
  // —— castle ——
  'courtyard',       // 院落（露天室内空间）
  'round_tower_shaft', // 圆塔内部井道
  // —— church ——
  'nave',            // 中殿（主厅）
  'nave_interior',   // 中殿内部（被nave包含时自动过滤）
  'nave_space',      // 中殿空间
  'nave_main',       // 中殿主体
  'aisle_space',     // 侧廊空间
  'aisle_left',      // 左侧廊
  'aisle_right',     // 右侧廊
  'tower_core',      // 塔楼核心
  'tower_level',     // 塔楼楼层
  'entrance',        // 入口空间
  // 注意：不包含 floor_core/floor_interior/interior 等容器标签。
  // floor_core 在 house/modern 中是包含 room 的结构容器，会导致
  // filterContainedBoxes 误删真正的 room。tower 的楼层空间由
  // TOWER_ROOM_LABELS 单独处理（见 grammarToSpatialPlanV2）。
]);

/**
 * TOWER_ROOM_LABELS — tower 类型专用房间标签。
 * tower 规则表中没有独立的 'room' 非终结符，每层核心空间（floor_core/floor_interior）
 * 即代表一个房间。此集合仅在 buildingType === 'tower' 且 ROOM_LABELS 提取为空时使用。
 */
const TOWER_ROOM_LABELS = new Set([
  'floor_core',
  'floor_interior',
  'room',
]);

/**
 * normalizeRoomLabel — 将各种房间标签映射为标准房间类型字符串。
 *
 * 用于 room.type 字段，使下游（家具陈设、照明）能根据房间类型做差异化处理。
 * 映射规则：按关键词匹配，未命中则返回原 label。
 *
 * @param {string} label - 原始非终结符标签
 * @returns {string} 标准房间类型
 */
export function normalizeRoomLabel(label) {
  const l = String(label || '').toLowerCase();
  if (/nave|main_hall|great_hall/.test(l)) return 'nave';
  if (/aisle/.test(l)) return 'aisle';
  if (/courtyard|yard/.test(l)) return 'courtyard';
  if (/chamber|bedroom|bed/.test(l)) return 'bedroom';
  if (/kitchen/.test(l)) return 'kitchen';
  if (/living|lounge/.test(l)) return 'living';
  if (/dining/.test(l)) return 'dining';
  if (/bath|toilet|wash/.test(l)) return 'bathroom';
  if (/study|library|office/.test(l)) return 'study';
  if (/throne/.test(l)) return 'throne_room';
  if (/entrance|foyer|lobby/.test(l)) return 'entrance';
  if (/stair|stairs_well/.test(l)) return 'stairwell';
  if (/tower|spire|shaft/.test(l)) return 'tower_room';
  if (/open|pavilion|floor_space|floor_core|floor_interior/.test(l)) return 'open_space';
  if (/wing/.test(l)) return 'wing';
  if (/room|interior|rooms_area/.test(l)) return 'room';
  return l;
}

/**
 * filterContainedBoxes — 移除完全包含在另一个盒子中的盒子，保留最外层空间。
 *
 * 背景：grammar trace 中同时记录父空间（如 nave）和子空间（如 nave_interior），
 * 两者都命中 ROOM_LABELS 时会产生重叠房间。本函数保留体积更大的外层盒子，
 * 去除被完全包含的内层盒子，确保输出是"房间级"空间划分。
 *
 * 判定：盒子A被盒子B完全包含（A的min/max在6个方向上都不超出B），且A≠B。
 *
 * @param {Array<{x,y,z,dx,dy,dz,label}>} boxes
 * @returns {Array<{x,y,z,dx,dy,dz,label}>}
 */
export function filterContainedBoxes(boxes) {
  if (!boxes || boxes.length <= 1) return boxes || [];
  const result = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    let contained = false;
    for (let j = 0; j < boxes.length; j++) {
      if (i === j) continue;
      const b = boxes[j];
      // 跳过完全相同的盒子
      if (a.x === b.x && a.y === b.y && a.z === b.z &&
          a.dx === b.dx && a.dy === b.dy && a.dz === b.dz) continue;
      // a 是否完全包含在 b 中（半开区间比较）
      if (a.x >= b.x && a.x + a.dx <= b.x + b.dx &&
          a.y >= b.y && a.y + a.dy <= b.y + b.dy &&
          a.z >= b.z && a.z + a.dz <= b.z + b.dz) {
        contained = true;
        break;
      }
    }
    if (!contained) result.push(a);
  }
  return result;
}

/**
 * grammarToSpatialPlanV2 — 扩展房间标签识别的空间规划转换（V2）。
 *
 * 与 grammarToSpatialPlan 的区别（只做加法，不修改原函数）：
 *   1. 使用 ROOM_LABELS 扩展集合（覆盖 castle/tower/church/modern 的房间标签），
 *      而不是仅 label='room'；
 *   2. 提取后通过 filterContainedBoxes 去除被外层空间包含的子空间；
 *   3. room.type 使用 normalizeRoomLabel 映射为标准房间类型（而非固定 'room'）；
 *   4. room.label 保留原始非终结符标签，便于追溯。
 *
 * 当扩展标签提取结果为空时，回退到原 grammarToSpatialPlan 的 'room' 提取逻辑，
 * 保证向下兼容。
 *
 * @param {object} gen - grammar引擎generate()返回值 {terminals, trace, warnings}
 * @param {string} buildingType - 建筑类型 'house'/'castle'/'church'/'modern'/'tower'
 * @param {object} params - { width, height, depth, seed }
 * @returns {object} 标准空间规划对象（结构同 grammarToSpatialPlan）
 */
export function grammarToSpatialPlanV2(gen, buildingType, params) {
  const p = params || {};
  const width = p.width != null ? p.width : 10;
  const height = p.height != null ? p.height : 10;
  const depth = p.depth != null ? p.depth : 10;

  // 建筑边界（与原函数一致）
  const building = {
    xMin: 0,
    yMin: 0,
    zMin: 0,
    xMax: width - 1,
    yMax: height - 1,
    zMax: depth - 1,
    type: buildingType || 'house',
    floors: height >= SECOND_FLOOR_HEIGHT_THRESHOLD ? 2 : 1, // [H1] 统一阈值
  };

  // 从 trace 提取扩展标签集合的房间盒子
  // tower 类型特殊处理：tower 规则表无独立 'room' 非终结符，
  // 每层 floor_core/floor_interior 即代表一个房间。
  const useLabels = (buildingType === 'tower') ? TOWER_ROOM_LABELS : ROOM_LABELS;
  let roomBoxes = extractBoxesFromTrace((gen && gen.trace) || [], useLabels);

  // 去除被外层空间完全包含的子空间
  roomBoxes = filterContainedBoxes(roomBoxes);

  // 回退：如果扩展标签提取为空，使用原 'room' 标签（保证向下兼容）
  if (roomBoxes.length === 0) {
    roomBoxes = extractBoxesFromTrace((gen && gen.trace) || [], new Set(['room']));
  }

  // 构造房间列表（type 使用标准化房间类型，label 保留原始标签）
  const rooms = roomBoxes.map((b, i) => ({
    id: `room_${i}`,
    type: normalizeRoomLabel(b.label),
    label: b.label,
    x: b.x,
    y: b.y,
    z: b.z,
    width: b.dx,
    height: b.dy,
    depth: b.dz,
    floor: inferFloor(b.y, height),
    adjacency: [],
  }));

  // 计算邻接
  computeRoomAdjacency(rooms);

  // walls / stairs：本阶段返回空数组（与原函数一致）
  const walls = [];
  const stairs = [];

  return {
    building,
    rooms,
    walls,
    stairs,
  };
}

export default {
  grammarToSpatialPlan,
  grammarToSpatialPlanV2,
  extractBoxesFromTrace,
  areRoomsAdjacent,
  computeRoomAdjacency,
  normalizeRoomLabel,
  filterContainedBoxes,
};
