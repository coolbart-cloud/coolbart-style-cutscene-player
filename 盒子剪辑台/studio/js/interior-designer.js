/**
 * interior-designer.js — 室内设计强化算法（独立、自包含）
 *
 * 目的：在结构外壳（墙/楼板/屋顶/门窗/室内建筑结构）完成后、家具放置前，
 *       为房间追加"建筑结构细节"：天花板横梁、墙裙、顶角线、半高隔断、
 *       地板材质区分、室内角柱、厨房岛台、内嵌壁龛/书架。
 *
 * 设计约束（只做加法）：
 *   1. 本文件是全新模块，不修改任何既有文件；interior-builder.js 仅追加一行调用。
 *   2. 所有"新增"方块前先查 occupied Set，跳过已占用位置（壁炉/烟囱/楼梯井/既有家具）。
 *   3. "替换"操作（墙裙/地板材质）只改已有方块的 type 字段，不新增方块。
 *   4. 不破坏门窗、楼梯、壁炉、既有室内结构；不阻挡房间通行。
 *   5. 按 buildingType 选材料风格：
 *        house / modern / tower → 木构（oak_log / planks / oak_slab）
 *        castle / church         → 石构（stone_bricks / stone / stone_slab）
 *
 * 坐标约定（基于实际管线几何，见探查结论）：
 *   - 一层公共房间 room.y=0：楼板 y=0，内部空气 y=1,2,3，天花板/上层楼板 y=4。
 *   - tower / 二层小房间常为 2 格空气（楼板 y，空气 y+1,y+2，天花板 y+3）。
 *   - 横梁/顶角线的高度不硬编码，而是动态扫描每个房间找到天花板实心块 ceilingY，
 *     放在顶部空气格 topAirY = ceilingY-1；仅当内部空气格 >=3（ceilingY-room.y>=4）
 *     时才放置，从而不占用玩家通行净高（room.y+1 脚、room.y+2 头）。
 *   - 房间内部范围 x:[room.x .. room.x+width-1]，z:[room.z .. room.z+depth-1]；
 *     围合墙面在内部边界向外 1 格（外墙 x=0 / x=width-1，或相邻房间之间的内墙）。
 *
 * 注意：插入点处 blocks 的 type 为数字 BlockType（sequencer-adapter 已做映射）。
 *       本模块通过 STRING_ID_MAP 把材料名转为同一数字 ID，保持下游一致。
 *
 * 纯 ESM 模块。方块格式统一为 { x, y, z, type }。
 */

import { MATERIALS } from './material-profiles.js?v=202612292140';
import { STRING_ID_MAP } from './block-mapper.js?v=202612292140';

const key = (x, y, z) => `${x},${y},${z}`;

/** 把材料名转为管线统一的数字 BlockType；查不到时回退到 stone。 */
function id(name) {
  const v = STRING_ID_MAP[name];
  return v == null ? STRING_ID_MAP.stone : v;
}

/** 判定某 type 是否为"可替换墙块"（非空气/玻璃/门）。 */
function isSolidWallType(t) {
  // t 为数字 ID；列出需要跳过的非墙材料
  const SKIP = new Set([
    id(MATERIALS.common.glass),
    id(MATERIALS.common.oakDoor),
    id(MATERIALS.common.glowstone),
    id(MATERIALS.common.torch),
  ]);
  return !SKIP.has(t);
}

/**
 * 动态检测房间天花板高度：从 room.y+1 向上扫描。
 * 在房间内部采多个点，各点首次遇到的实心方块 y 的中位数作为 ceilingY
 * （取中位数可避开烟囱/楼梯井等局部结构突起造成的误判）。
 * 返回天花板实心方块的 y 坐标；紧贴其下方的顶部空气格 = ceilingY - 1。
 */
function detectCeilingY(room, occupied) {
  const cx0 = room.x + 1, cx1 = room.x + room.width - 2;
  const cz0 = room.z + 1, cz1 = room.z + room.depth - 2;
  if (cx0 > cx1 || cz0 > cz1) return room.y + 3; // 房间过小，给个保守值
  const samples = [
    [Math.round((cx0 + cx1) / 2), Math.round((cz0 + cz1) / 2)],
    [cx0, cz0], [cx1, cz1], [cx0, cz1], [cx1, cz0],
  ];
  const firstSolid = [];
  for (const [sx, sz] of samples) {
    for (let y = room.y + 1; y <= room.y + 8; y++) {
      if (occupied.has(key(sx, y, sz))) { firstSolid.push(y); break; }
    }
  }
  if (firstSolid.length === 0) return room.y + 4;
  firstSolid.sort((a, b) => a - b);
  return firstSolid[Math.floor(firstSolid.length / 2)];
}

/**
 * 主入口：对结构方块做室内设计强化。
 *
 * @param {Array<{x:number,y:number,z:number,type:number|string}>} blocks 结构阶段方块
 * @param {object} programme 空间规划（含 rooms / buildingType）
 * @returns {{blocks: Array, designStats: object}}
 */
export function enhanceInterior(blocks, programme) {
  const rooms = Array.isArray(programme && programme.rooms) ? programme.rooms : [];
  const buildingType = String((programme && programme.buildingType) || 'house').toLowerCase();
  const isStone = buildingType === 'castle' || buildingType === 'church';

  // ---- 材料（数字 ID） ----
  const MAT = {
    stone: id(MATERIALS.common.stone),
    cobblestone: id(MATERIALS.common.cobblestone),
    planks: id(MATERIALS.common.planks),
    oak_log: id(MATERIALS.common.oakLog),
    stone_bricks: id(MATERIALS.common.stoneBricks),
    oak_slab: id(MATERIALS.common.oakSlab),
    stone_slab: id(MATERIALS.common.stoneSlab),
    bookshelf: id(MATERIALS.common.bookshelf),
  };
  // 风格化材料
  const style = isStone
    ? { beam: MAT.stone_bricks, wainscot: MAT.stone_bricks, crown: MAT.stone_slab, partition: MAT.stone_bricks }
    : { beam: MAT.oak_log, wainscot: MAT.planks, crown: MAT.oak_slab, partition: MAT.planks };

  // ---- 占用表 + 方块引用表 ----
  const occupied = new Set();
  const blockMap = new Map();
  for (const b of blocks) {
    occupied.add(key(b.x, b.y, b.z));
    blockMap.set(key(b.x, b.y, b.z), b);
  }
  const added = [];

  // ---- 预检测每个房间天花板高度（基于原始结构方块，不受后续新增装饰影响）----
  // airHeight = ceilingY - room.y - 1（楼板 room.y 之上的空气格数）。
  // 玩家通行需 2 格净高（room.y+1 脚、room.y+2 头）。横梁/顶角线只能放在
  // topAirY = ceilingY - 1，且仅当 airHeight >= 3（即 ceilingY-room.y >= 4）时才放，
  // 否则会占用玩家头部高度、阻断通行。
  const roomCeiling = new Map();
  for (const room of rooms) {
    roomCeiling.set(room, detectCeilingY(room, occupied));
  }

  const stats = {
    beams: 0,
    wainscotingBlocks: 0,
    crownMolding: 0,
    partitions: 0,
    floorBlocks: 0,
    columns: 0,
    islands: 0,
    niches: 0,
  };

  /** 尝试新增一个方块：跳过已占用位置。 */
  const tryAdd = (x, y, z, type) => {
    const k = key(x, y, z);
    if (occupied.has(k)) return null;
    const b = { x, y, z, type };
    added.push(b);
    occupied.add(k);
    return b;
  };

  /** 尝试替换已有墙块的 type（只改 type，不新增）。 */
  const tryReplaceWall = (x, y, z, newType) => {
    const b = blockMap.get(key(x, y, z));
    if (!b) return false;
    if (!isSolidWallType(b.type)) return false;
    if (b.type === newType) return false; // 无变化不计
    b.type = newType;
    return true;
  };

  /* ================================================================
   * 1. 天花板横梁（Ceiling Beams）
   *    大空间（living/great_hall/nave/dining），宽或深 >=5。
   *    沿短轴横跨，间距 3-4 格。高度动态检测：仅当房间空气格 >=3
   *    （ceilingY - room.y >= 4）时，放在顶部空气格 topAirY=ceilingY-1，
   *    不占用玩家通行净高（room.y+1 脚、room.y+2 头）。
   * ================================================================ */
  const BEAM_ROOMS = new Set(['living', 'great_hall', 'nave', 'dining']);
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (!BEAM_ROOMS.has(rt)) continue;
    if (room.width < 5 && room.depth < 5) continue;

    const ceilingY = roomCeiling.get(room);
    const airHeight = ceilingY - room.y - 1;
    if (airHeight < 3) continue; // 仅 2 格空气（tower / 二层房间）会挡路，跳过横梁
    const by = ceilingY - 1; // 顶部空气格：紧贴天花板下方，非遮挡
    const x0 = room.x, x1 = room.x + room.width - 1;
    const z0 = room.z, z1 = room.z + room.depth - 1;
    const shortIsX = room.width <= room.depth; // 短轴为 X → 梁沿 X 向布置，沿 Z 排间距
    if (shortIsX) {
      for (let z = z0 + 2; z <= z1 - 1; z += 4) {
        for (let x = x0; x <= x1; x++) {
          if (tryAdd(x, by, z, style.beam)) stats.beams++;
        }
      }
    } else {
      for (let x = x0 + 2; x <= x1 - 1; x += 4) {
        for (let z = z0; z <= z1; z++) {
          if (tryAdd(x, by, z, style.beam)) stats.beams++;
        }
      }
    }
  }

  /* ================================================================
   * 2. 墙裙（Wainscoting）
   *    所有房间（除庭院），>=3x3。下半墙 y=room.y+1，把可见墙块替换为
   *    木构 planks / 石构 stone_bricks。只替换已有墙块，不新增。
   * ================================================================ */
  const COURTYARD = new Set(['courtyard', 'patio', 'garden']);
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (COURTYARD.has(rt)) continue;
    if (room.width < 3 || room.depth < 3) continue;

    const wy = room.y + 1;
    const x0 = room.x, x1 = room.x + room.width - 1;
    const z0 = room.z, z1 = room.z + room.depth - 1;
    // 围合墙面在内部边界向外 1 格
    for (let z = z0; z <= z1; z++) {
      if (tryReplaceWall(x0 - 1, wy, z, style.wainscot)) stats.wainscotingBlocks++;
      if (tryReplaceWall(x1 + 1, wy, z, style.wainscot)) stats.wainscotingBlocks++;
    }
    for (let x = x0; x <= x1; x++) {
      if (tryReplaceWall(x, wy, z0 - 1, style.wainscot)) stats.wainscotingBlocks++;
      if (tryReplaceWall(x, wy, z1 + 1, style.wainscot)) stats.wainscotingBlocks++;
    }
  }

  /* ================================================================
   * 3. 顶角线（Crown Molding）
   *    living/bedroom/study/dining/great_hall。沿内墙内侧边缘放 1 格宽顶角线。
   *    高度动态检测：仅当房间空气格 >=3 时放在顶部空气格 topAirY=ceilingY-1
   *    （紧贴天花板与墙交角）；2 格空气房间跳过（下半墙已由墙裙处理）。
   * ================================================================ */
  const CROWN_ROOMS = new Set(['living', 'bedroom', 'study', 'dining', 'great_hall']);
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (!CROWN_ROOMS.has(rt)) continue;

    const ceilingY = roomCeiling.get(room);
    const airHeight = ceilingY - room.y - 1;
    if (airHeight < 3) continue; // 2 格空气房间不放顶角线（墙裙已处理下半墙）
    const cy = ceilingY - 1; // 顶部空气格：天花板与墙交角，非遮挡
    const x0 = room.x, x1 = room.x + room.width - 1;
    const z0 = room.z, z1 = room.z + room.depth - 1;
    for (let z = z0; z <= z1; z++) {
      if (tryAdd(x0, cy, z, style.crown)) stats.crownMolding++;
      if (tryAdd(x1, cy, z, style.crown)) stats.crownMolding++;
    }
    for (let x = x0; x <= x1; x++) {
      if (tryAdd(x, cy, z0, style.crown)) stats.crownMolding++;
      if (tryAdd(x, cy, z1, style.crown)) stats.crownMolding++;
    }
  }

  /* ================================================================
   * 4. 半高隔断（Half-Wall Partition）
   *    living 且宽 >=7。从一面内墙延伸 2-3 格进入房间，1 格高（y=room.y+1），
   *    作为半高隔断/吧台。不阻挡通行（短墙，BFS 可绕开自由端）。
   * ================================================================ */
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (rt !== 'living') continue;
    if (room.width < 7) continue;

    const py = room.y + 1;
    const px = Math.round(room.x + room.width / 2);
    const pz = room.z + 1; // 从南内墙向内延伸
    let placed = 0;
    for (let i = 0; i < 3; i++) {
      if (tryAdd(px, py, pz + i, style.partition)) placed++;
    }
    if (placed > 0) stats.partitions++;
  }

  /* ================================================================
   * 5. 地板材质区分（Floor Material Differentiation）
   *    y=room.y（楼板层），按房间类型替换已有楼板材质，不新增。
   * ================================================================ */
  const floorTarget = (rt) => {
    if (['living', 'dining', 'bedroom', 'study', 'closet', 'library', 'office'].includes(rt)) return MAT.planks;
    if (['kitchen', 'bathroom', 'bath'].includes(rt)) return MAT.stone;
    if (['great_hall', 'nave'].includes(rt)) return isStone ? MAT.cobblestone : MAT.planks;
    if (['foyer', 'hallway'].includes(rt)) return MAT.stone;
    return MAT.planks;
  };
  const FLOOR_SOLID = new Set([MAT.planks, MAT.stone, MAT.cobblestone]);
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (COURTYARD.has(rt)) continue;
    const target = floorTarget(rt);
    const fy = room.y;
    for (let x = room.x; x <= room.x + room.width - 1; x++) {
      for (let z = room.z; z <= room.z + room.depth - 1; z++) {
        const b = blockMap.get(key(x, fy, z));
        if (!b) continue;
        if (!FLOOR_SOLID.has(b.type)) continue; // 只改原有楼板方块
        if (b.type === target) continue;
        b.type = target;
        stats.floorBlocks++;
      }
    }
  }

  /* ================================================================
   * 6. 室内角柱（Interior Corner Columns）
   *    great_hall/nave（石构大空间），>=5x5。内部四角内缩 1 格，
   *    从 y=room.y+1 到 y=room.y+2，stone_bricks。跳过已占用位置。
   * ================================================================ */
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (!['great_hall', 'nave'].includes(rt)) continue;
    if (room.width < 5 || room.depth < 5) continue;

    const x0 = room.x + 1, x1 = room.x + room.width - 2;
    const z0 = room.z + 1, z1 = room.z + room.depth - 2;
    const corners = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]];
    for (const [cx, cz] of corners) {
      for (let dy = 0; dy < 2; dy++) {
        if (tryAdd(cx, room.y + 1 + dy, cz, MAT.stone_bricks)) stats.columns++;
      }
    }
  }

  /* ================================================================
   * 7. 厨房岛台（Kitchen Island）
   *    kitchen 且 >=5x5。房间中心 2x1 stone 台面（y=room.y+1），上方留空。
   *    不与 L 型操作台重叠（occupied 检查自动避开）。
   * ================================================================ */
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (rt !== 'kitchen') continue;
    if (room.width < 5 || room.depth < 5) continue;

    const ix = Math.round(room.x + room.width / 2);
    const iz = Math.round(room.z + room.depth / 2);
    let placed = 0;
    for (let dx = 0; dx < 2; dx++) {
      if (tryAdd(ix + dx, room.y + 1, iz, MAT.stone)) placed++;
    }
    if (placed > 0) stats.islands++;
  }

  /* ================================================================
   * 8. 内嵌壁龛/书架（Built-in Niches）
   *    study/library/office：在墙面补充内嵌书架（y=room.y+1,+2，贴墙 bookshelf）。
   *    跳过 seq-interiors 已放置家具的位置（occupied 检查自动避开）。
   * ================================================================ */
  for (const room of rooms) {
    const rt = String(room.type || '').toLowerCase();
    if (!['study', 'library', 'office'].includes(rt)) continue;

    // 靠西墙补 2 格宽内嵌书架（避开既有书架列）
    const nx = room.x;
    for (let dz = 0; dz < 2; dz++) {
      const zz = room.z + 2 + dz;
      if (tryAdd(nx, room.y + 1, zz, MAT.bookshelf)) stats.niches++;
      if (tryAdd(nx, room.y + 2, zz, MAT.bookshelf)) stats.niches++;
    }
  }

  return {
    blocks: [...blocks, ...added],
    designStats: stats,
  };
}

export default { enhanceInterior };
