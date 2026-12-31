/**
 * interior-planner.js — 室内空间规划算法（别墅 / loft 式）
 *
 * 设计意图：
 *   生成「一层公共大开间 + 局部叠加最多三层小房间」的空间布局（spatialPlan），
 *   与 building-sequencer.js 的 buildWithSequencerV2 完全兼容。
 *
 * 核心约束：
 *   1. 公共房间（living/kitchen/dining/foyer/hallway/great_hall/nave）强制一层：
 *      floorLevel=0、height(dy)=3。
 *   2. 小房间（bedroom/bathroom/study/closet/library/office）可叠加在 0/1/2 层，
 *      每层 height=3，总高度不超过 9 格（3 层）。
 *   3. 楼梯至少 1 组，位置贴近 loft 区，不阻挡公共空间主通道（楼梯本身不算房间）。
 *   4. 同一楼层的房间在 XY 平面内不重叠。
 *   5. 外墙内缩 1 格：房间 x 从 1 开始、最大 width-2；z 从 1 开始、最大 depth-2。
 *
 * 纯 ESM 模块，自包含（仅依赖内部 mulberry32，不 import 任何其他模块）。
 */

// 单层楼高（格）。一层 = y:0..2，二层 = y:3..5，三层 = y:6..8。
const FLOOR_HEIGHT = 3;

/** 公共房间类型集合（强制一层） */
export const PUBLIC_TYPES = new Set([
  'living', 'kitchen', 'dining', 'foyer', 'hallway', 'great_hall', 'nave',
]);

/** 小房间类型集合（可叠加最多三层） */
export const SMALL_TYPES = new Set([
  'bedroom', 'bathroom', 'study', 'closet', 'library', 'office',
]);

/**
 * mulberry32 — 可复现随机数生成器（自包含，不依赖外部模块）。
 * @param {number} seed 整数种子
 * @returns {() => number} 返回 [0,1) 随机数的函数
 */
function mulberry32(seed) {
  let a = seed | 0 || 1;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 各建筑类型的小房间配置（'?' 结尾表示可选，按概率取舍）。
 * 公共房间在主布局中按类型单独切分（见下方 layoutGroundFloor）。
 */
const SMALL_PLAN = {
  house:  ['bedroom', 'bedroom?', 'bathroom'],
  castle: ['bedroom', 'bedroom', 'bedroom?', 'bathroom'],
  tower:  ['bedroom', 'study', 'bedroom?'],
  church: ['study', 'closet'],
  modern: ['bedroom', 'bedroom?', 'bathroom'],
};

/**
 * 主入口：生成室内空间规划。
 *
 * @param {object} opts
 * @param {string} [opts.buildingType='house'] house|castle|tower|church|modern
 * @param {number} [opts.width=12]  建筑宽度（X 方向格数）
 * @param {number} [opts.depth=10]  建筑深度（Z 方向格数）
 * @param {number} [opts.seed=0]    随机种子（可复现）
 * @param {string} [opts.description=''] 描述字符串（预留，用于未来影响房间选择）
 * @returns {object} spatialPlan（与 buildWithSequencerV2 兼容）
 */
export function planInteriorSpace({
  buildingType = 'house',
  width = 12,
  depth = 10,
  seed = 0,
  description = '',
  maxFloors = 2,
  floorHeight = 3, // [V3 追加] 单层楼高（格），默认3保持旧行为
} = {}) {
  const rng = mulberry32(seed);
  const type = buildingType;
  // [V3] 本地别名：函数体内全部用 fh，默认值来自模块级 FLOOR_HEIGHT
  const fh = floorHeight || FLOOR_HEIGHT;
  // 用户选择的小房间最大叠加层数（1=全一层，2=一层+二层，3=一层+二三层，极限）
  const userMaxFloors = Math.max(1, Math.min(3, maxFloors));

  // ---- 外墙内缩 1 格后的内部可用矩形 ----
  // x:[1, width-2], z:[1, depth-2]（两端各留 1 格墙厚）
  const iX0 = 1;
  const iX1 = width - 2;
  const iZ0 = 1;
  const iZ1 = depth - 2;
  const innerW = iX1 - iX0 + 1;
  const innerD = iZ1 - iZ0 + 1;

  /** @type {Array<object>} */
  const rooms = [];
  let roomSeq = 0;
  const nextId = () => `room_${roomSeq++}`;

  /**
   * 构造一个房间对象（公共 / 小房间统一入口）。
   * 同时给出 width/height/depth 与 dx/dy/dz（sequencer 两者都读）。
   */
  function makeRoom({ type: rtype, label, x0, x1, z0, z1, floorLevel, isPublic }) {
    const w = x1 - x0 + 1;
    const d = z1 - z0 + 1;
    const h = fh;
    return {
      id: nextId(),
      type: rtype,
      label: label || rtype,
      x: x0,
      y: floorLevel * fh, // 一层=0，二层=fh，三层=2*fh
      z: z0,
      width: w,
      height: h,
      depth: d,
      dx: w,
      dy: h,
      dz: d,
      floor: floorLevel,
      floorLevel,
      isPublic: !!isPublic,
      adjacency: [],
    };
  }

  /* =====================================================================
   * 一层公共空间布局（floorLevel=0，height 恒为 3）
   * 按建筑类型切分内部矩形，保证同层 XY 不重叠。
   * ===================================================================== */
  if (type === 'house' || type === 'modern') {
    // 客厅占左侧 ~60% 宽、全深（大开间）；右侧窄条分前厨后餐厅
    const sx = iX0 + Math.max(2, Math.round(innerW * (0.55 + rng() * 0.1)));
    const sz = iZ0 + Math.max(1, Math.round(innerD * 0.5));
    rooms.push(makeRoom({ type: 'living', x0: iX0, x1: Math.min(sx, iX1), z0: iZ0, z1: iZ1, floorLevel: 0, isPublic: true }));
    rooms.push(makeRoom({ type: 'kitchen', x0: sx + 1, x1: iX1, z0: iZ0, z1: sz, floorLevel: 0, isPublic: true }));
    rooms.push(makeRoom({ type: 'dining', x0: sx + 1, x1: iX1, z0: sz + 1, z1: iZ1, floorLevel: 0, isPublic: true }));
  } else if (type === 'castle') {
    // 大厅占前 ~60% 深；厨房占后窄条
    const sz = iZ0 + Math.max(1, Math.round(innerD * (0.55 + rng() * 0.1)));
    rooms.push(makeRoom({ type: 'great_hall', x0: iX0, x1: iX1, z0: iZ0, z1: sz, floorLevel: 0, isPublic: true }));
    rooms.push(makeRoom({ type: 'kitchen', x0: iX0, x1: iX1, z0: sz + 1, z1: iZ1, floorLevel: 0, isPublic: true }));
  } else if (type === 'tower') {
    // 塔楼：一层整间大厅
    rooms.push(makeRoom({ type: 'great_hall', x0: iX0, x1: iX1, z0: iZ0, z1: iZ1, floorLevel: 0, isPublic: true }));
  } else if (type === 'church') {
    // 教堂：一层整间中殿（nave）
    rooms.push(makeRoom({ type: 'nave', x0: iX0, x1: iX1, z0: iZ0, z1: iZ1, floorLevel: 0, isPublic: true }));
  }

  /* =====================================================================
   * loft 区 footprint：小房间在上方叠加的矩形。
   *   - 宽度横跨整个内部可用宽（上层小房间可跨整宽，保证每间 >=3 格）；
   *   - 深度取后段，并硬性保证 >=3 格（家具放置所需最小 3x3 空间）。
   * 一层此处为公共空间的一部分（开放布局），二层/三层在此叠加小房间。
   * ===================================================================== */
  const loftX0 = iX0;
  const loftX1 = iX1; // 上层小房间横跨整个内部宽度
  let loftZ0 = Math.max(iZ0 + 1, Math.round(iZ0 + innerD * 0.5));
  const loftZ1 = iZ1;
  if (loftZ1 - loftZ0 + 1 < 3) {
    // 深度不足 3 格时，向前（公共大开间方向）扩展到 3 格
    loftZ0 = Math.max(iZ0, loftZ1 - 2);
  }

  /* =====================================================================
   * 小房间叠加（floorLevel=1 二层，可选 2 三层；height 恒为 3）
   * 由用户选择的 maxFloors 决定：
   *   maxFloors=1：不叠加小房间，全部公共空间一层
   *   maxFloors=2：公共空间一层 + 小房间二层
   *   maxFloors=3：公共空间一层 + 小房间二层 + 三层（极限）
   * ===================================================================== */
  // maxFloors=1 时不叠加小房间（全一层平层）
  let smallTypes = [];
  let allowLevel2 = false;
  if (userMaxFloors >= 2) {
    // 展开小房间清单，处理可选项（'?'）
    smallTypes = (SMALL_PLAN[type] || SMALL_PLAN.house)
      .filter((t) => !t.endsWith('?') || rng() < 0.6)
      .map((t) => t.replace('?', ''));
    if (smallTypes.length === 0) smallTypes = ['bedroom'];
    // 是否启用三层小房间：仅当用户选择 maxFloors=3 时
    allowLevel2 = userMaxFloors >= 3;
  }

  // 分配楼层：前一半放二层，后一半在允许时放三层
  const level1 = [];
  const level2 = [];
  smallTypes.forEach((t, i) => {
    if (allowLevel2 && i >= 1 && i % 2 === 1) level2.push(t);
    else level1.push(t);
  });
  if (level1.length === 0 && level2.length > 0) level1.push(level2.shift());

  /**
   * 把某一层的 loft 矩形沿 X 方向切列生成小房间（保证同层不重叠）。
   * 约束：
   *   - 每个小房间宽 >=3、深 >=3（家具放置所需最小 3x3 空间）；
   *   - 若房间数超过宽度可容纳的数量（每间 >=3），从末尾智能裁剪到能放下的数量。
   */
  function tileSmallRooms(floorLevel, types) {
    const loftW = loftX1 - loftX0 + 1;
    // 每层最多能容纳几间「宽 >=3」的小房间（至少 1 间）
    const maxRooms = Math.max(1, Math.floor(loftW / 3));
    // 智能裁剪：从末尾砍到可容纳数量
    const fit = types.slice(0, Math.min(types.length, maxRooms));
    const n = fit.length;
    if (n === 0) return;
    let cursor = loftX0;
    fit.forEach((t, idx) => {
      let x1;
      if (idx === n - 1) {
        x1 = loftX1; // 末列吃掉剩余宽度
      } else {
        x1 = Math.min(cursor + 3 - 1, loftX1); // 前面每列固定 3 格宽
      }
      rooms.push(makeRoom({
        type: t, x0: cursor, x1, z0: loftZ0, z1: loftZ1,
        floorLevel, isPublic: false,
      }));
      cursor = x1 + 1;
    });
  }

  tileSmallRooms(1, level1);
  tileSmallRooms(2, level2);

  // 最高叠加楼层 → 决定总高度
  const maxFloorLevel = (rooms.some((r) => r.floorLevel === 2)) ? 2
    : (rooms.some((r) => r.floorLevel === 1) ? 1 : 0);
  const totalHeight = fh * (maxFloorLevel + 1); // fh / 2*fh / 3*fh

  /* =====================================================================
   * 楼梯：1 组，贴近 loft 前角，沿 +z 上升（不阻挡公共主通道）。
   * ===================================================================== */
  const stairs = [{
    x: loftX0,
    y: 0,
    z: Math.max(iZ0, loftZ0 - 1),
    direction: '+z',
    height: totalHeight - 1,
  }];

  /* =====================================================================
   * 组装 spatialPlan
   * ===================================================================== */
  const building = {
    xMin: 0,
    yMin: 0,
    zMin: 0,
    xMax: width - 1,
    yMax: totalHeight - 1,
    zMax: depth - 1,
    type,
    floors: maxFloorLevel + 1,
  };

  return {
    building,
    rooms,
    walls: [], // sequencer 会自动建内墙
    stairs,
    boundary: { width, height: totalHeight, depth },
    buildingType: type,
    seed,
    description,
  };
}

export default { planInteriorSpace, PUBLIC_TYPES, SMALL_TYPES };
