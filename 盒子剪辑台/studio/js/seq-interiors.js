/**
 * seq-interiors.js — 顺序构建管线 · 第 6 阶段：室内建筑结构
 *
 * 本文件属于顺序构建管线的第 6 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义：建筑外壳（地基/墙/楼板/屋顶/洞口）完成后，按房间类型
 * 加装室内建筑结构（实心方块，区别于第 7 阶段的装饰与第三层家具）：
 *   - 客厅 (living)：壁炉基座 + 烟囱 + 电视装饰墙
 *   - 厨房 (kitchen)：L 型操作台 + 灶台
 *   - 卧室 (bedroom)：衣柜 + 床头柜
 *   - 浴室 (bathroom)：洗手台 + 马桶基座
 *
 * 设计约束：
 *   1. 所有结构靠墙放置，不阻挡房间中心通道；
 *   2. 不建在楼梯井位置（检查 context.floors.stairwells）；
 *   3. 不与已有内墙/横梁重叠（检查 context.walls.interior / beams）；
 *   4. rooms 为空时创建默认主房间覆盖整个内部区域。
 */

// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';

/**
 * buildInteriors — 按房间类型加装室内建筑结构。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，含 rooms / boundary / walls / floors 等
 * @returns {{blocks: Array, context: object}}
 */
export function buildInteriors(blocks, context) {
  const boundary = context.boundary;
  const { width, height, depth } = boundary;

  // 上一阶段已占用位置（墙体、楼板、楼梯等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  // 楼梯井位置（不能在上面建结构）
  const stairwells = (context.floors && context.floors.stairwells) || [];
  const inStairwell = (x, y, z) => {
    for (const sw of stairwells) {
      if (x >= sw.x1 && x <= sw.x2 && z >= sw.z1 && z <= sw.z2 && y >= sw.fromY && y <= sw.toY) {
        return true;
      }
    }
    return false;
  };

  // 已有内墙/横梁位置（不能重叠）
  const interiorWalls = (context.walls && context.walls.interior) || [];
  const beams = (context.walls && context.walls.beams) || [];
  const wallBlockSet = new Set();
  for (const w of interiorWalls) wallBlockSet.add(`${w.x},${w.y},${w.z}`);
  for (const b of beams) wallBlockSet.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const fireplaces = [];
  const counters = [];
  const wardrobes = [];
  const fixtures = []; // 浴室洁具等
  // [H7] 室内结构扩展：餐厅/书房/教堂中殿/侧廊/庭院（只做加法）
  const diningTables = [];
  const bookshelves = [];
  const pews = [];
  const altars = [];
  const aisleColumns = [];
  const courtyardDecor = [];

  /**
   * 尝试放置一个方块：跳过已占用位置、楼梯井、内墙/横梁位置。
   */
  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    if (wallBlockSet.has(key)) return null;
    if (inStairwell(x, y, z)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 房间列表：为空时创建默认主房间 ---------- */
  let rooms = Array.isArray(context.rooms) ? context.rooms : [];
  let createdDefaultRoom = false;
  if (rooms.length === 0) {
    // 默认主房间：覆盖整个内部区域
    rooms = [{
      x: 1, y: 0, z: 1,
      dx: width - 2, dy: height - 2, dz: depth - 2,
      type: 'living', label: 'default_main',
    }];
    createdDefaultRoom = true;
  }

  /* ---------- 按房间类型生成结构 ---------- */
  for (const room of rooms) {
    const rType = String(room.type || '').toLowerCase();
    const rx = room.x;
    const rz = room.z;
    const rdx = room.dx;
    const rdz = room.dz;

    // 房间内部可用范围（靠墙留 1 格空间给结构，中心留通道）
    // 结构靠墙放置，不阻挡中心区域

    if (rType === 'living' || rType === 'main' || rType === 'default_main') {
      buildLivingRoom(room, rx, rz, rdx, rdz, height, tryPlace, fireplaces, counters);
    } else if (rType === 'kitchen') {
      buildKitchen(room, rx, rz, rdx, rdz, tryPlace, counters);
    } else if (rType === 'bedroom') {
      buildBedroom(room, rx, rz, rdx, rdz, tryPlace, wardrobes);
    } else if (rType === 'bathroom' || rType === 'bath') {
      buildBathroom(room, rx, rz, rdx, rdz, tryPlace, fixtures);
    } else if (rType === 'dining' || rType === 'dining_room') {
      // [H7] 餐厅：餐桌 + 椅子
      // 注：std.rooms 用 depth 字段，compatRooms 的 dz 可能为 undefined，做回退
      buildDiningRoom(room, rx, rz, rdx, room.depth || rdz, tryPlace, diningTables);
    } else if (rType === 'study' || rType === 'office' || rType === 'library') {
      // [H7] 书房：书桌 + 书架
      buildStudy(room, rx, rz, rdx, room.depth || rdz, tryPlace, bookshelves);
    } else if (rType === 'nave') {
      // [H7] 教堂中殿：长椅 + 祭坛
      buildNave(room, rx, rz, rdx, room.depth || rdz, tryPlace, pews, altars);
    } else if (rType === 'aisle' || rType === 'transept' || rType === 'chapel') {
      // [H7] 侧廊/耳堂/小圣堂：立柱列
      buildAisle(room, rx, rz, rdx, room.depth || rdz, tryPlace, aisleColumns);
    } else if (rType === 'courtyard' || rType === 'patio' || rType === 'garden') {
      // [H7] 庭院：石板地面 + 花坛 + 喷泉
      buildCourtyard(room, rx, rz, rdx, room.depth || rdz, tryPlace, courtyardDecor);
    }
    // 其他类型（dining/study/room 等）不加特殊结构
  }
  const nextContext = {
    ...context,
    interiors: {
      fireplaces,
      counters,
      wardrobes,
      fixtures,
      diningTables,   // [H7]
      bookshelves,    // [H7]
      pews,           // [H7]
      altars,         // [H7]
      aisleColumns,   // [H7]
      courtyardDecor, // [H7]
      createdDefaultRoom,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================================================================
 * 各房间类型的结构生成函数
 * ================================================================ */

/**
 * 客厅：壁炉（靠墙，3 宽 2 高基座 + 火箱 + 烟囱）+ 电视装饰墙（对面墙）
 */
function buildLivingRoom(room, rx, rz, rdx, rdz, buildingHeight, tryPlace, fireplaces, counters) {
  // 壁炉靠北墙（房间 z 最大的一侧），水平居中
  const fireZ = rz + rdz - 2; // 距北墙向内 1 格
  const fireX = Math.round(rx + rdx / 2); // 水平居中

  // 壁炉基座：3 宽，y=1 一整排 stone（炉床）
  const fpBase = [];
  for (let dx = -1; dx <= 1; dx++) {
    const b = tryPlace(fireX + dx, 1, fireZ, MATERIALS.common.stone, 'fireplace');
    if (b) fpBase.push(b);
  }
  // 壁炉立柱：y=2 左右两侧 stone，中间留空（火箱）
  const leftCol = tryPlace(fireX - 1, 2, fireZ, MATERIALS.common.stone, 'fireplace');
  const rightCol = tryPlace(fireX + 1, 2, fireZ, MATERIALS.common.stone, 'fireplace');
  // 壁炉横梁：y=3 顶部 stone_bricks（火箱过梁）
  const lintel = tryPlace(fireX, 3, fireZ, MATERIALS.common.stoneBricks, 'fireplace');
  const lintelL = tryPlace(fireX - 1, 3, fireZ, MATERIALS.common.stoneBricks, 'fireplace');
  const lintelR = tryPlace(fireX + 1, 3, fireZ, MATERIALS.common.stoneBricks, 'fireplace');

  // 烟囱：从 y=4 向上延伸到屋顶下方（stone_bricks），1 宽居中
  const chimneyBlocks = [];
  const roofY = buildingHeight; // 屋顶在 y=height 处
  for (let cy = 4; cy < roofY; cy++) {
    const b = tryPlace(fireX, cy, fireZ, MATERIALS.common.stoneBricks, 'chimney');
    if (b) chimneyBlocks.push(b);
  }

  // 记录壁炉信息
  fireplaces.push({
    x: fireX, z: fireZ,
    base: fpBase,
    leftColumn: leftCol,
    rightColumn: rightCol,
    lintel,
    chimney: chimneyBlocks,
  });

  // 电视装饰墙：对面墙（南墙），1 格厚 stone_bricks，2 格高
  const tvZ = rz + 1; // 距南墙向内 1 格
  const tvX = fireX; // 与壁炉水平对齐
  for (let dx = -1; dx <= 1; dx++) {
    tryPlace(tvX + dx, 1, tvZ, MATERIALS.common.stoneBricks, 'tv_wall');
    tryPlace(tvX + dx, 2, tvZ, MATERIALS.common.stoneBricks, 'tv_wall');
  }
}

/**
 * 厨房：L 型操作台（沿两面墙，1 格高）+ 灶台（操作台一角）
 */
function buildKitchen(room, rx, rz, rdx, rdz, tryPlace, counters) {
  // 操作台沿南墙（z=rz+1）和西墙（x=rx+1）建 L 型
  // 南墙台面：沿 x 方向，从 rx+2 到 rx+rdx-2，y=1
  const southCounter = [];
  const southZ = rz + 1;
  for (let x = rx + 2; x <= rx + rdx - 2; x++) {
    const b = tryPlace(x, 1, southZ, MATERIALS.common.stone, 'counter');
    if (b) southCounter.push(b);
  }
  // 西墙台面：沿 z 方向，从 rz+2 到 rz+rdz-2，y=1（L 型转角）
  const westCounter = [];
  const westX = rx + 1;
  for (let z = rz + 2; z <= rz + rdz - 2; z++) {
    const b = tryPlace(westX, 1, z, MATERIALS.common.stone, 'counter');
    if (b) westCounter.push(b);
  }

  // 灶台：在南墙操作台的东端，y=1 stone（上方留空排烟）
  const stoveX = rx + rdx - 2;
  const stove = tryPlace(stoveX, 1, southZ, MATERIALS.common.stone, 'stove');

  counters.push({
    south: southCounter,
    west: westCounter,
    stove,
    shape: 'L',
  });
}

/**
 * 卧室：衣柜（靠墙 2 格高 1 格深，3-4 宽）+ 床头柜
 */
function buildBedroom(room, rx, rz, rdx, rdz, tryPlace, wardrobes) {
  // 衣柜靠东墙（x=rx+rdx-2），2 格高，3-4 格宽（沿 z 方向）
  const wardX = rx + rdx - 2;
  const wardStartZ = rz + 2;
  const wardEndZ = Math.min(rz + rdz - 2, wardStartZ + 3); // 最多 4 格宽

  const wardrobeBlocks = [];
  for (let z = wardStartZ; z <= wardEndZ; z++) {
    const b1 = tryPlace(wardX, 1, z, MATERIALS.common.planks, 'wardrobe');
    const b2 = tryPlace(wardX, 2, z, MATERIALS.common.planks, 'wardrobe');
    if (b1) wardrobeBlocks.push(b1);
    if (b2) wardrobeBlocks.push(b2);
  }

  // 床头柜：衣柜南侧，1 格高小台
  const nightZ = wardStartZ - 1;
  const nightstand = tryPlace(wardX, 1, nightZ, MATERIALS.common.oakLog, 'nightstand');

  wardrobes.push({
    x: wardX,
    zStart: wardStartZ,
    zEnd: wardEndZ,
    blocks: wardrobeBlocks,
    nightstand,
  });
}

/**
 * 浴室：洗手台（靠墙 1 格高 2 宽）+ 马桶基座（角落 1 格高）
 */
function buildBathroom(room, rx, rz, rdx, rdz, tryPlace, fixtures) {
  // 洗手台靠北墙（z=rz+rdz-2），2 格宽，1 格高
  const sinkZ = rz + rdz - 2;
  const sinkX = Math.round(rx + rdx / 2);
  const sink1 = tryPlace(sinkX - 1, 1, sinkZ, MATERIALS.common.stone, 'sink');
  const sink2 = tryPlace(sinkX, 1, sinkZ, MATERIALS.common.stone, 'sink');

  // 马桶基座：西南角（x=rx+1, z=rz+1），1 格高
  const toilet = tryPlace(rx + 1, 1, rz + 1, MATERIALS.common.whiteConcrete, 'toilet');

  fixtures.push({
    sink: [sink1, sink2].filter(Boolean),
    toilet,
  });
}

/* ================================================================
 * [H7] 室内结构扩展（追加，不修改上方任何函数）
 *   - 餐厅 (dining)：居中餐桌 + 4 椅
 *   - 书房 (study)：书桌 + 沿墙书架
 *   - 中殿 (nave)：两侧长椅 + 东端祭坛
 *   - 侧廊 (aisle/transept/chapel)：立柱列
 *   - 庭院 (courtyard/patio/garden)：石板地面 + 花坛 + 喷泉
 * 约定：楼板在 y=0，结构从 y=1 起摆；tryPlace 自动跳过已占用/楼梯井/内墙。
 * ================================================================ */

/**
 * 餐厅：居中 2(x)×3(z) planks 桌面（y=1）+ 南北两侧各 2 把 oak_slab 椅。
 */
function buildDiningRoom(room, rx, rz, rdx, rdz, tryPlace, diningTables) {
  if (rdx < 4 || rdz < 4) return; // 房间太小不摆餐桌
  const cx = Math.round(rx + rdx / 2);
  const cz = Math.round(rz + rdz / 2);

  // 桌面：2(x) × 3(z) planks，y=1
  const top = [];
  for (let dx = -1; dx <= 0; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const b = tryPlace(cx + dx, 1, cz + dz, MATERIALS.common.planks, 'dining_table');
      if (b) top.push(b);
    }
  }

  // 4 把椅子：桌子南北两侧各 2 把（oak_slab 椅面）
  const chairs = [];
  for (let dx = -1; dx <= 0; dx++) {
    const s = tryPlace(cx + dx, 1, cz - 2, MATERIALS.common.oakSlab, 'chair');
    const n = tryPlace(cx + dx, 1, cz + 2, MATERIALS.common.oakSlab, 'chair');
    if (s) chairs.push(s);
    if (n) chairs.push(n);
  }

  diningTables.push({ x: cx, z: cz, top, chairs });
}

/**
 * 书房：北墙书桌（3 宽 planks 桌面，y=1）+ 西墙书架列（bookshelf 2 格高，oak_log 端柱）。
 */
function buildStudy(room, rx, rz, rdx, rdz, tryPlace, bookshelves) {
  if (rdx < 4 || rdz < 4) return;

  // 书桌靠北墙（z=rz+rdz-2），水平居中 3 宽 planks，y=1
  const deskZ = rz + rdz - 2;
  const deskX = Math.round(rx + rdx / 2);
  const desk = [];
  for (let dx = -1; dx <= 1; dx++) {
    const b = tryPlace(deskX + dx, 1, deskZ, MATERIALS.common.planks, 'desk');
    if (b) desk.push(b);
  }

  // 书架沿西墙（x=rx+1），2 格高（y=1,2），沿 z 排列
  const shelfX = rx + 1;
  const shelfBlocks = [];
  for (let z = rz + 2; z <= rz + rdz - 2; z++) {
    const b1 = tryPlace(shelfX, 1, z, MATERIALS.common.bookshelf, 'bookshelf');
    const b2 = tryPlace(shelfX, 2, z, MATERIALS.common.bookshelf, 'bookshelf');
    if (b1) shelfBlocks.push(b1);
    if (b2) shelfBlocks.push(b2);
  }
  // 书架列两端 oak_log 立柱
  tryPlace(shelfX, 1, rz + 1, MATERIALS.common.oakLog, 'bookshelf_pillar');
  tryPlace(shelfX, 2, rz + 1, MATERIALS.common.oakLog, 'bookshelf_pillar');
  tryPlace(shelfX, 1, rz + rdz - 1, MATERIALS.common.oakLog, 'bookshelf_pillar');
  tryPlace(shelfX, 2, rz + rdz - 1, MATERIALS.common.oakLog, 'bookshelf_pillar');

  bookshelves.push({ desk, shelfX, shelf: shelfBlocks });
}

/**
 * 教堂中殿(nave)：两侧长椅（planks 座 y=1 + oak_log 靠背 y=2，留中央过道）
 *   + 东端祭坛（stone 基座 y=1 + stone_bricks 十字架 y=2,3）。
 */
function buildNave(room, rx, rz, rdx, rdz, tryPlace, pews, altars) {
  if (rdx < 5 || rdz < 5) return; // 需容纳中央过道 + 两侧长椅 + 祭坛

  const leftSeatX = rx + 2;          // 左侧长椅座位
  const leftBackX = rx + 1;          // 左侧靠背（外侧）
  const rightSeatX = rx + rdx - 3;   // 右侧长椅座位
  const rightBackX = rx + rdx - 2;   // 右侧靠背（外侧）

  // 长椅行：沿 z 排列，东端留空给祭坛
  const pewRows = [];
  const zStart = rz + 2;
  const zEnd = rz + rdz - 4;
  for (let z = zStart; z <= zEnd; z++) {
    const lSeat = tryPlace(leftSeatX, 1, z, MATERIALS.common.planks, 'pew');
    const lBack = tryPlace(leftBackX, 2, z, MATERIALS.common.oakLog, 'pew_back');
    const rSeat = tryPlace(rightSeatX, 1, z, MATERIALS.common.planks, 'pew');
    const rBack = tryPlace(rightBackX, 2, z, MATERIALS.common.oakLog, 'pew_back');
    if (lSeat || lBack || rSeat || rBack) {
      pewRows.push({ z, lSeat, lBack, rSeat, rBack });
    }
  }
  pews.push({ leftSeatX, rightSeatX, rows: pewRows });

  // 祭坛：东端（z=rz+rdz-2）居中，stone 基座 + stone_bricks 十字架
  const altarZ = rz + rdz - 2;
  const altarX = Math.round(rx + rdx / 2);
  const base = [];
  const b1 = tryPlace(altarX - 1, 1, altarZ, MATERIALS.common.stone, 'altar');
  const b2 = tryPlace(altarX, 1, altarZ, MATERIALS.common.stone, 'altar');
  if (b1) base.push(b1);
  if (b2) base.push(b2);
  // 十字架：竖杆 y=2,3 + 横臂 y=2
  const v1 = tryPlace(altarX, 2, altarZ, MATERIALS.common.stoneBricks, 'altar_cross');
  const v2 = tryPlace(altarX, 3, altarZ, MATERIALS.common.stoneBricks, 'altar_cross');
  const armL = tryPlace(altarX - 1, 2, altarZ, MATERIALS.common.stoneBricks, 'altar_cross');
  const armR = tryPlace(altarX + 1, 2, altarZ, MATERIALS.common.stoneBricks, 'altar_cross');
  altars.push({ x: altarX, z: altarZ, base, v1, v2, armL, armR });
}

/**
 * 侧廊(aisle/transept/chapel)：沿靠中殿一侧（x=rx+1）每隔 2 格立石柱，
 *   从 y=1 到接近天花板（高度取 room.dy，封顶 8）。
 */
function buildAisle(room, rx, rz, rdx, rdz, tryPlace, aisleColumns) {
  if (rdz < 3) return;
  const colX = rx + 1; // 靠中殿一侧
  const roomH = Math.max(4, Math.min(room.dy || room.height || 6, 8)); // 柱高封顶 8

  // 沿 z 每隔 2 格立一根柱
  for (let z = rz + 1; z <= rz + rdz - 1; z += 2) {
    const colBlocks = [];
    for (let y = 1; y <= roomH - 1; y++) {
      const b = tryPlace(colX, y, z, MATERIALS.common.stoneBricks, 'column');
      if (b) colBlocks.push(b);
    }
    if (colBlocks.length > 0) {
      aisleColumns.push({ x: colX, z, blocks: colBlocks });
    }
  }
}

/**
 * 庭院(courtyard/patio/garden)：四角花坛(dirt y=1 + flower y=2) +
 *   中心喷泉(stone 基座 y=1 + water y=2) + 其余内部铺 cobblestone 石板地面(y=1)。
 *   注意：先占住花坛/喷泉位置，再铺石板，避免石板盖住装饰基座。
 */
function buildCourtyard(room, rx, rz, rdx, rdz, tryPlace, courtyardDecor) {
  // 1) 四角花坛泥土（先占 y=1 位置）
  const corners = [
    [rx + 1, rz + 1],
    [rx + rdx - 2, rz + 1],
    [rx + 1, rz + rdz - 2],
    [rx + rdx - 2, rz + rdz - 2],
  ];
  const beds = [];
  for (const [bx, bz] of corners) {
    const dirt = tryPlace(bx, 1, bz, MATERIALS.common.dirt, 'flower_bed');
    if (dirt) beds.push({ x: bx, z: bz, dirt });
  }

  // 2) 中心喷泉 stone 基座（先占 y=1 位置）
  const fx = Math.round(rx + rdx / 2);
  const fz = Math.round(rz + rdz / 2);
  const fountainBase = tryPlace(fx, 1, fz, MATERIALS.common.stone, 'fountain');

  // 3) 石板地面 cobblestone（覆盖内部 y=1，自动跳过已占用的花坛/喷泉）
  const paving = [];
  for (let x = rx + 1; x <= rx + rdx - 2; x++) {
    for (let z = rz + 1; z <= rz + rdz - 2; z++) {
      const b = tryPlace(x, 1, z, MATERIALS.common.cobblestone, 'courtyard_paving');
      if (b) paving.push(b);
    }
  }

  // 4) 花坛花（y=2）+ 喷泉水（y=2）
  for (const bed of beds) {
    bed.flower = tryPlace(bed.x, 2, bed.z, MATERIALS.common.flower, 'flower');
  }
  const fountainWater = tryPlace(fx, 2, fz, MATERIALS.common.water, 'fountain_water');

  courtyardDecor.push({
    paving,
    beds,
    fountain: { x: fx, z: fz, base: fountainBase, water: fountainWater },
  });
}
