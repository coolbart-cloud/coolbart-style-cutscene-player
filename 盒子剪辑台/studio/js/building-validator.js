/**
 * building-validator.js — 建筑语义校验与定向修正模块（阶段3：校验层）
 *
 * 设计铁律：
 * - 纯算法：不调用 LLM、不依赖浏览器、不 import voxel.js / building-schema.js，
 *   只操作 {x,y,z,type} 数字方块；programme 为可选参数，直接读字段。
 * - 校验与修正分离：先跑全部 6 项校验收集 issues/warnings，再统一修正；
 *   修正后重新校验，最多 3 轮。
 * - 分级处理：error 级自动修正，warning 级只报告不修正。
 * - 定向修正：只改问题区域（开门洞 / 删漂浮块 / 补地面 / 加柱子），不重新生成全部。
 *
 * 方块格式：{x, y, z, type}，type=0 为 AIR（空气）。数组中通常只存非空气方块，
 * 但本模块兼容数组里出现 type=0 的条目（按空气处理）。
 */

import { simulateWalkability } from './walkability-sim.js';

/* ================ 常量（与 voxel.js BlockType 对齐，硬编码以保持零依赖） ================ */

const AIR = 0;
const GLASS = 42;
const DOOR = 12;
const STONE = 3; // 修正时用于补地面 / 支撑柱

/* ================ 通用工具 ================ */

function key(x, y, z) {
  return `${x},${y},${z}`;
}

/** 由 blocks 数组构建"固体方块"映射（跳过空气），key -> type */
function buildSolidMap(blocks) {
  const map = new Map();
  for (const b of blocks) {
    if (b.type === AIR) continue;
    map.set(key(b.x, b.y, b.z), b.type);
  }
  return map;
}

/** 计算所有方块的包围盒；空数组返回 null */
function computeBounds(blocks) {
  if (!blocks || blocks.length === 0) return null;
  let xmin = Infinity, xmax = -Infinity;
  let ymin = Infinity, ymax = -Infinity;
  let zmin = Infinity, zmax = -Infinity;
  for (const b of blocks) {
    if (b.x < xmin) xmin = b.x;
    if (b.x > xmax) xmax = b.x;
    if (b.y < ymin) ymin = b.y;
    if (b.y > ymax) ymax = b.y;
    if (b.z < zmin) zmin = b.z;
    if (b.z > zmax) zmax = b.z;
  }
  return { xmin, xmax, ymin, ymax, zmin, zmax };
}

/** 判断某坐标是否"可通行"（玩家视角：该格及其上方一格都不是固体） */
function isPassable(solid, x, y, z) {
  return !solid.has(key(x, y, z)) && !solid.has(key(x, y + 1, z));
}

/**
 * buildStairSet — 从 programme 提取所有楼梯占据的方块坐标，构建 Set。
 * 楼梯是实心方块，但玩家需要沿楼梯上下层；BFS 应把楼梯位置视为可通行。
 * 几何与 building-components.js 的 buildStairs 对齐：从 (x, wallY1, z) 起，
 * 沿 direction 每格升高，第 i 级占据 (x+dx*i, wallY1..wallY1+i, z+dz*i)。
 * @param {object} programme
 * @returns {Set<string>} 坐标 key 集合
 */
function buildStairSet(programme) {
  const set = new Set();
  if (!programme || !Array.isArray(programme.floors)) return set;
  const dirs = { 'x+': [1, 0], 'x-': [-1, 0], 'z+': [0, 1], 'z-': [0, -1] };
  for (const fl of programme.floors) {
    if (!fl.stairs) continue;
    const wallY1 = fl.y_base + 1;
    const h = fl.stairs.height || fl.height || 4;
    const [dx, dz] = dirs[fl.stairs.direction] || [1, 0];
    for (let i = 0; i < h; i++) {
      const sx = fl.stairs.x + dx * i;
      const sz = fl.stairs.z + dz * i;
      for (let yy = wallY1; yy <= wallY1 + i; yy++) {
        set.add(key(sx, yy, sz));
      }
    }
  }
  return set;
}

/* ================ 1. checkAirRatio ================ */

/**
 * 计算包围盒内空气比例。
 * @returns {{ratio:number, issue?:object}}
 */
export function checkAirRatio(blocks, programme = null) {
  const bounds = computeBounds(blocks);
  if (!bounds) return { ratio: 1, issue: null };

  const solid = buildSolidMap(blocks);
  const total =
    (bounds.xmax - bounds.xmin + 1) *
    (bounds.ymax - bounds.ymin + 1) *
    (bounds.zmax - bounds.zmin + 1);
  const solidCount = solid.size;
  const airCells = total - solidCount;
  const ratio = total === 0 ? 1 : airCells / total;

  let issue = null;
  if (ratio < 0.3 && !(programme && programme.type === 'sculpture')) {
    issue = {
      level: 'warning',
      check: 'air_ratio',
      message: `空气比例 ${ratio.toFixed(2)} < 0.3（实心盒子，可能是雕塑/用户有意为之，不自动修正）`,
      ratio,
      total,
      solidCount,
    };
  }
  return { ratio, issue };
}

/* ================ 2. checkWallOpenings ================ */

/**
 * 检查 4 面垂直外墙是否有开口（门/窗/玻璃）。
 * 完全实心的墙 → error。
 * @returns {object[]} issues
 */
export function checkWallOpenings(blocks, programme = null) {
  const bounds = computeBounds(blocks);
  if (!bounds) return [];
  const solid = buildSolidMap(blocks);
  const issues = [];

  // 4 面垂直墙：定义每面墙的固定坐标 + 两个方向范围
  const faces = [
    { name: 'x-', fixed: 'x', val: bounds.xmin, yRange: [bounds.ymin, bounds.ymax], aRange: [bounds.zmin, bounds.zmax] },
    { name: 'x+', fixed: 'x', val: bounds.xmax, yRange: [bounds.ymin, bounds.ymax], aRange: [bounds.zmin, bounds.zmax] },
    { name: 'z-', fixed: 'z', val: bounds.zmin, yRange: [bounds.ymin, bounds.ymax], aRange: [bounds.xmin, bounds.xmax] },
    { name: 'z+', fixed: 'z', val: bounds.zmax, yRange: [bounds.ymin, bounds.ymax], aRange: [bounds.xmin, bounds.xmax] },
  ];

  for (const face of faces) {
    let hasOpening = false;
    for (let y = face.yRange[0]; y <= face.yRange[1] && !hasOpening; y++) {
      for (let a = face.aRange[0]; a <= face.aRange[1] && !hasOpening; a++) {
        let x, z;
        if (face.fixed === 'x') { x = face.val; z = a; }
        else { x = a; z = face.val; }
        const t = solid.get(key(x, y, z));
        // 空气(0)/玻璃(42)/门(12) 都算开口
        if (t === undefined || t === GLASS || t === DOOR) hasOpening = true;
      }
    }
    if (!hasOpening) {
      issues.push({
        level: 'error',
        check: 'wall_openings',
        message: `外墙 ${face.name} 完全实心，没有门/窗/玻璃开口`,
        wall: face.name,
        face,
      });
    }
  }
  return issues;
}

/* ================ 3. checkGravity ================ */

/**
 * BFS 从地面（ymin 的固体方块）开始，6 邻域扩散所有相连固体方块。
 * 未到达的固体方块 = 漂浮方块。
 * @returns {{floating_blocks:Array, reachable:Set, issue?:object}}
 */
export function checkGravity(blocks) {
  const bounds = computeBounds(blocks);
  if (!bounds) return { floating_blocks: [], reachable: new Set(), issue: null };
  const solid = buildSolidMap(blocks);

  // 种子：所有位于 y==ymin 的固体方块
  const queue = [];
  const reachable = new Set();
  for (const [k] of solid) {
    const [x, y, z] = k.split(',').map(Number);
    if (y === bounds.ymin) {
      reachable.add(k);
      queue.push([x, y, z]);
    }
  }

  // 若连 ymin 的方块都没有（空），直接返回
  if (queue.length === 0) {
    return { floating_blocks: [], reachable, issue: null };
  }

  // 6 邻域 BFS
  const DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  while (queue.length) {
    const [x, y, z] = queue.shift();
    for (const [dx, dy, dz] of DIRS) {
      const nk = key(x + dx, y + dy, z + dz);
      if (solid.has(nk) && !reachable.has(nk)) {
        reachable.add(nk);
        queue.push([x + dx, y + dy, z + dz]);
      }
    }
  }

  const floating_blocks = [];
  for (const [k] of solid) {
    if (!reachable.has(k)) {
      const [x, y, z] = k.split(',').map(Number).map(Number);
      floating_blocks.push({ x, y, z });
    }
  }

  let issue = null;
  if (floating_blocks.length > 0) {
    issue = {
      level: 'error',
      check: 'gravity',
      message: `发现 ${floating_blocks.length} 个漂浮方块（无地面支撑）`,
      floating_blocks,
    };
  }
  return { floating_blocks, reachable, issue };
}

/* ================ 4. checkConnectivity ================ */

/**
 * 定位入口：优先取 programme 首层 type='door' 的开口；
 * 否则自动检测外墙最低层的空气洞口。
 * @returns {{x,y,z}|null} 入口内侧（建筑内部）的可通行格
 */
function findEntrance(blocks, solid, bounds, programme) {
  // 1) programme 里的门
  if (programme && Array.isArray(programme.floors)) {
    const groundFloor = programme.floors.find(f => f.y_base === Math.min(...programme.floors.map(f => f.y_base)));
    if (groundFloor && Array.isArray(groundFloor.openings)) {
      for (const o of groundFloor.openings) {
        if (o.type !== 'door') continue;
        const doorY = groundFloor.y_base + (o.y || 0);
        // 门在墙上，往建筑内部走一格作为入口
        let ix = o.x, iz = o.z;
        if (o.direction === 'z+') iz = o.z - 1;
        else if (o.direction === 'z-') iz = o.z + 1;
        else if (o.direction === 'x-') ix = o.x + 1;
        else if (o.direction === 'x+') ix = o.x - 1;
        // 内侧那一格应该是可通行的
        if (isPassable(solid, ix, doorY + 1, iz)) {
          return { x: ix, y: doorY + 1, z: iz };
        }
      }
    }
  }

  // 2) 自动检测：在 4 面墙的 ymin+1 高度找空气格，取内侧
  for (let y = bounds.ymin + 1; y <= bounds.ymin + 2; y++) {
    // xmin 墙
    for (let z = bounds.zmin; z <= bounds.zmax; z++) {
      if (!solid.has(key(bounds.xmin, y, z))) {
        if (isPassable(solid, bounds.xmin + 1, y, z)) return { x: bounds.xmin + 1, y, z };
      }
    }
    // xmax 墙
    for (let z = bounds.zmin; z <= bounds.zmax; z++) {
      if (!solid.has(key(bounds.xmax, y, z))) {
        if (isPassable(solid, bounds.xmax - 1, y, z)) return { x: bounds.xmax - 1, y, z };
      }
    }
    // zmin 墙
    for (let x = bounds.xmin; x <= bounds.xmax; x++) {
      if (!solid.has(key(x, y, bounds.zmin))) {
        if (isPassable(solid, x, y, bounds.zmin + 1)) return { x, y, z: bounds.zmin + 1 };
      }
    }
    // zmax 墙
    for (let x = bounds.xmin; x <= bounds.xmax; x++) {
      if (!solid.has(key(x, y, bounds.zmax))) {
        if (isPassable(solid, x, y, bounds.zmax - 1)) return { x, y, z: bounds.zmax - 1 };
      }
    }
  }
  return null;
}

/**
 * BFS 从入口开始，在空气空间中（玩家高 2 格可通行）扩散。
 * 检查 programme 中每个房间内部是否可达。
 * @returns {{all_rooms_reachable:boolean, unreachable_rooms:Array, entrance:{x,y,z}|null, reachable:Set, issue?:object}}
 */
export function checkConnectivity(blocks, programme = null) {
  // 升级为“模拟玩家行走”（walkability-sim）：
  // 旧实现允许 BFS 沿 dy=±1 竖向扩散（等于可以凭空升层），且只查房间中心格/中心在墙里时
  // 只取第一个可通行格，容易把楼梯不通、上层房间不可达的楼判成可达。
  // 新实现要求：两格净空、正下方有实体支撑、水平四向移动、最多跨上 1 格、下落不超过 maxFall；
  // 从实际门方块两侧可站立格出发，按房间内任意可达落脚格判定房间可达。
  const sim = simulateWalkability(blocks, programme, { maxFall: 3 });
  return {
    all_rooms_reachable: sim.ok,
    unreachable_rooms: sim.unreachableRooms,
    entrance: sim.entrance,
    reachable: sim.reachable,
    unreachable_floors: sim.unreachableFloors,
    door_issues: sim.doorIssues,
    walkability: {
      ok: sim.ok,
      entrance: sim.entrance,
      entrances: sim.entrances,
      reachableLevels: sim.reachableLevels,
      stats: sim.stats,
    },
    issue: sim.issue,
  };
}

/* ================ 5. checkOpeningPositions ================ */

/**
 * 检查 programme 中门的位置：门下方必须有地面方块（避免悬空门）。
 * @returns {object[]} issues
 */
export function checkOpeningPositions(blocks, programme = null) {
  if (!programme || !Array.isArray(programme.floors)) return [];
  const solid = buildSolidMap(blocks);
  const issues = [];

  for (const fl of programme.floors) {
    if (!Array.isArray(fl.openings)) continue;
    for (const o of fl.openings) {
      if (o.type !== 'door') continue;
      const doorBottomY = fl.y_base + (o.y || 0);
      const w = o.w || 1;
      let hasGround = false;
      for (let i = 0; i < w; i++) {
        if (solid.has(key(o.x + i, doorBottomY - 1, o.z))) { hasGround = true; break; }
      }
      if (!hasGround) {
        issues.push({
          level: 'error',
          check: 'opening_positions',
          message: `门 (${o.x},${doorBottomY},${o.z}) 悬空：下方无地面方块`,
          opening: o,
          floor: fl,
          doorBottomY,
        });
      }
    }
  }
  return issues;
}

/* ================ 6. checkStructuralSupport ================ */

/**
 * 检查悬挑结构：找到"下方无支撑且上方还有方块"的中层方块，
 * 沿水平方向追踪连续无支撑段，超过 3 格返回 error。
 * @returns {object[]} issues
 */
export function checkStructuralSupport(blocks, programme = null) {
  const bounds = computeBounds(blocks);
  if (!bounds) return [];
  const solid = buildSolidMap(blocks);
  const issues = [];
  const flagged = new Set();

  // 屋顶区域起始 y：该高度以上的悬挑视为"屋檐"（合理建筑元素，降为 warning，不自动加柱）
  let roofZoneY = null;
  if (programme && Array.isArray(programme.floors) && programme.floors.length) {
    let maxTop = -Infinity;
    for (const fl of programme.floors) {
      const top = (fl.y_base || 0) + (fl.height || 0);
      if (top > maxTop) maxTop = top;
    }
    roofZoneY = maxTop;
  } else {
    // 无 programme：用包围盒顶往下估 3 层作为屋顶区
    roofZoneY = bounds.ymax - 3;
  }

  // 收集"无下方支撑但上方有方块"的固体格
  const unsupportedMid = [];
  for (const [k, t] of solid) {
    const [x, y, z] = k.split(',').map(Number);
    if (y === bounds.ymin) continue; // 地面层天然接地
    if (solid.has(key(x, y - 1, z))) continue; // 有支撑
    if (!solid.has(key(x, y + 1, z))) continue; // 上方没东西 → 屋顶/帽檐，不算悬挑
    unsupportedMid.push([x, y, z]);
  }

  // 沿 x 方向追踪连续 unsupported 段
  for (const [sx, sy, sz] of unsupportedMid) {
    // 已经报过的跳过
    if (flagged.has(key(sx, sy, sz))) continue;
    // 向右延伸
    let runR = 0;
    while (solid.has(key(sx + runR, sy, sz)) &&
           !solid.has(key(sx + runR, sy - 1, sz)) &&
           solid.has(key(sx + runR, sy + 1, sz))) {
      runR++;
    }
    // 向左延伸
    let runL = 0;
    while (solid.has(key(sx - runL, sy, sz)) &&
           !solid.has(key(sx - runL, sy - 1, sz)) &&
           solid.has(key(sx - runL, sy + 1, sz))) {
      runL++;
    }
    const runLen = runL + runR - 1; // 含起点
    if (runLen > 3) {
      // 在悬挑远端（更远离支撑的一侧）加柱子
      // 找支撑方向：哪一侧 run 更长说明支撑在另一侧
      const tipX = runR > runL ? sx + runR - 1 : sx - runL + 1;
      for (let i = 0; i < runLen; i++) flagged.add(key(sx - runL + 1 + i, sy, sz));
      const inRoof = roofZoneY !== null && sy >= roofZoneY;
      issues.push({
        level: inRoof ? 'warning' : 'error',
        check: 'structural_support',
        message: inRoof
          ? `屋檐悬挑（y=${sy}, z=${sz}, runLen=${runLen}），合理建筑元素，不自动修正`
          : `悬挑长度 ${runLen} > 3（在 y=${sy}, z=${sz} 附近）`,
        tip: { x: tipX, y: sy, z: sz },
        runLen,
      });
    }
  }

  // 沿 z 方向同样做一遍（避免漏检）
  const flaggedZ = new Set();
  for (const [sx, sy, sz] of unsupportedMid) {
    if (flaggedZ.has(key(sx, sy, sz))) continue;
    let runF = 0;
    while (solid.has(key(sx, sy, sz + runF)) &&
           !solid.has(key(sx, sy - 1, sz + runF)) &&
           solid.has(key(sx, sy + 1, sz + runF))) {
      runF++;
    }
    let runB = 0;
    while (solid.has(key(sx, sy, sz - runB)) &&
           !solid.has(key(sx, sy - 1, sz - runB)) &&
           solid.has(key(sx, sy + 1, sz - runB))) {
      runB++;
    }
    const runLen = runF + runB - 1;
    if (runLen > 3) {
      const tipZ = runF > runB ? sz + runF - 1 : sz - runB + 1;
      for (let i = 0; i < runLen; i++) flaggedZ.add(key(sx, sy, sz - runB + 1 + i));
      const inRoof = roofZoneY !== null && sy >= roofZoneY;
      issues.push({
        level: inRoof ? 'warning' : 'error',
        check: 'structural_support',
        message: inRoof
          ? `屋檐悬挑（y=${sy}, x=${sx}, runLen=${runLen}），合理建筑元素，不自动修正`
          : `悬挑长度 ${runLen} > 3（在 y=${sy}, x=${sx} 附近，沿 z 方向）`,
        tip: { x: sx, y: sy, z: tipZ },
        runLen,
      });
    }
  }

  return issues;
}

/* ================ 修正函数 ================ */

/** 移除某坐标方块（返回新数组） */
function removeCell(blocks, x, y, z) {
  return blocks.filter(b => !(b.x === x && b.y === y && b.z === z));
}

/** 设置某坐标方块：若已存在则改 type，否则 push */
function setCell(blocks, x, y, z, type) {
  for (const b of blocks) {
    if (b.x === x && b.y === y && b.z === z) { b.type = type; return blocks; }
  }
  blocks.push({ x, y, z, type });
  return blocks;
}

/**
 * fixWallOpening — 在实心墙中央偏下开一个 2 宽 × 3 高的门洞。
 */
function fixWallOpening(blocks, issue) {
  const face = issue.face;
  const [a1, a2] = face.aRange;
  const ac = Math.floor((a1 + a2) / 2);
  const [y1] = face.yRange;
  // 门洞：y1+1 .. y1+3（3 高），ac-1 .. ac（2 宽）
  for (let y = y1 + 1; y <= y1 + 3; y++) {
    for (let a = ac - 1; a <= ac; a++) {
      let x, z;
      if (face.fixed === 'x') { x = face.val; z = a; }
      else { x = a; z = face.val; }
      blocks = removeCell(blocks, x, y, z);
    }
  }
  return blocks;
}

/**
 * removeFloatingBlocks — 删除所有漂浮方块。
 */
function removeFloatingBlocks(blocks, floating) {
  const set = new Set(floating.map(f => key(f.x, f.y, f.z)));
  return blocks.filter(b => !set.has(key(b.x, b.y, b.z)));
}

/**
 * fixConnectivity — 在不可达房间与可达空间之间的隔墙上开一个 1 宽 × 2 高的门洞。
 * 方法：找到不可达房间的边界固体格，且该格另一侧是 reachable 空气。
 */
function fixConnectivity(blocks, connectivity) {
  const { unreachable_rooms, reachable, entrance } = connectivity;
  if (!unreachable_rooms || unreachable_rooms.length === 0) return blocks;
  const solid = buildSolidMap(blocks);

  for (const ur of unreachable_rooms) {
    const room = ur.room;
    const fl = ur.floor;
    const cy = fl.y_base + 1;
    // 扫描房间边界一圈
    let punched = false;
    // 4 条边：x=room.x（左）, x=room.x+room.w-1（右）, z=room.z, z=room.z+room.d-1
    const edges = [];
    for (let dz = 0; dz < room.d; dz++) edges.push([room.x, room.z + dz]);
    for (let dz = 0; dz < room.d; dz++) edges.push([room.x + room.w - 1, room.z + dz]);
    for (let dx = 1; dx < room.w - 1; dx++) edges.push([room.x + dx, room.z]);
    for (let dx = 1; dx < room.w - 1; dx++) edges.push([room.x + dx, room.z + room.d - 1]);

    for (const [ex, ez] of edges) {
      if (punched) break;
      // 这格必须是固体（隔墙）
      if (!solid.has(key(ex, cy, ez))) continue;
      if (!solid.has(key(ex, cy + 1, ez))) continue;
      // 找这格四周哪个方向是 reachable 空气
      const DIRS = [[1,0],[-1,0],[0,1],[0,-1]];
      for (const [dx, dz] of DIRS) {
        const nx = ex + dx, nz = ez + dz;
        if (reachable.has(key(nx, cy, nz)) && isPassable(solid, nx, cy, nz)) {
          // 开门洞：移除 (ex,cy,ez) 和 (ex,cy+1,ez)
          blocks = removeCell(blocks, ex, cy, ez);
          blocks = removeCell(blocks, ex, cy + 1, ez);
          punched = true;
          break;
        }
      }
    }
  }
  return blocks;
}

/**
 * fixOpeningPosition — 在悬空门下方补地面方块。
 */
function fixOpeningPosition(blocks, issue) {
  const o = issue.opening;
  const w = o.w || 1;
  for (let i = 0; i < w; i++) {
    setCell(blocks, o.x + i, issue.doorBottomY - 1, o.z, STONE);
  }
  return blocks;
}

/**
 * addSupportColumn — 在悬挑末端从地面补一根柱子到悬挑底部。
 */
function addSupportColumn(blocks, issue) {
  const tip = issue.tip;
  const bounds = computeBounds(blocks);
  if (!bounds) return blocks;
  for (let y = bounds.ymin; y < tip.y; y++) {
    setCell(blocks, tip.x, y, tip.z, STONE);
  }
  return blocks;
}

/* ================ 主入口 validateAndFix ================ */

/**
 * 跑全部 6 项校验，返回 {issues, warnings, air_ratio, connectivity}
 */
function runAllChecks(blocks, programme) {
  const air = checkAirRatio(blocks, programme);
  const wallIssues = checkWallOpenings(blocks, programme);
  const grav = checkGravity(blocks);
  const conn = checkConnectivity(blocks, programme);
  const openIssues = checkOpeningPositions(blocks, programme);
  const structIssues = checkStructuralSupport(blocks, programme);

  const allIssues = [...wallIssues, ...openIssues, ...structIssues];
  if (grav.issue) allIssues.push(grav.issue);
  if (conn.issue) allIssues.push(conn.issue);

  const issues = allIssues.filter(i => i.level === 'error');
  const warnings = allIssues.filter(i => i.level === 'warning');
  if (air.issue) warnings.push(air.issue);
  // warning 级别的其他问题也进 warnings（当前只有 air_ratio）

  return {
    issues,
    warnings,
    air_ratio: air.ratio,
    connectivity: conn,
    gravity: grav,
  };
}

/**
 * 对所有 error 级 issue 执行一次定向修正。
 */
function applyFixes(blocks, checkResult) {
  for (const issue of checkResult.issues) {
    switch (issue.check) {
      case 'wall_openings':
        blocks = fixWallOpening(blocks, issue);
        break;
      case 'gravity':
        blocks = removeFloatingBlocks(blocks, issue.floating_blocks);
        break;
      case 'connectivity':
        blocks = fixConnectivity(blocks, checkResult.connectivity);
        break;
      case 'opening_positions':
        blocks = fixOpeningPosition(blocks, issue);
        break;
      case 'structural_support':
        blocks = addSupportColumn(blocks, issue);
        break;
    }
  }
  return blocks;
}

/**
 * 主入口：校验 + 修正循环。
 * @param {Array} blocks  方块数组 [{x,y,z,type}]
 * @param {object|null} programme  可选建筑方案
 * @returns {{report:{issues:Array, warnings:Array, air_ratio:number, connectivity:object, rounds_used:number, unresolved:Array}, blocks:Array}}
 */
export function validateAndFix(blocks, programme = null) {
  // 不修改传入的原数组（浅拷贝）
  let working = blocks.slice();
  let checkResult = runAllChecks(working, programme);
  let rounds = 0;
  const MAX_ROUNDS = 3;

  while (rounds < MAX_ROUNDS && checkResult.issues.length > 0) {
    working = applyFixes(working, checkResult);
    rounds++;
    checkResult = runAllChecks(working, programme);
  }

  const unresolved = checkResult.issues;
  return {
    report: {
      issues: checkResult.issues,
      warnings: checkResult.warnings,
      air_ratio: checkResult.air_ratio,
      connectivity: checkResult.connectivity,
      rounds_used: rounds,
      unresolved,
    },
    blocks: working,
  };
}

/* ================ 默认导出（供测试 / 外部调用） ================ */

export default {
  validateAndFix,
  checkAirRatio,
  checkWallOpenings,
  checkGravity,
  checkConnectivity,
  checkOpeningPositions,
  checkStructuralSupport,
};
