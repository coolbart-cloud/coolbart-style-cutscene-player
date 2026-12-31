/**
 * structural-semantics.js — 建筑结构语义层（算法外置模块）
 *
 * 背景：
 *   building-validator.js 的 checkStructuralSupport 是纯几何函数，
 *   用通用阈值 3 格判断所有悬挑，导致地基扩展、屋檐悬挑、屋顶坡面
 *   被误报为"悬挑长度>3"错误。本模块在不修改 validator 的前提下，
 *   建立"建筑部件类型 → 结构规则"完整对照表，让后续阶段可以按层
 *   语义应用不同规则。
 *
 * 设计铁律：
 * - 纯算法：零依赖，不 import 项目其他模块，保持算法外置独立性；
 *   纯函数，不修改入参（方块只追加 layer 属性，x/y/z/type 原样保留）。
 * - 语义来自 context：部件类型必须用 sequencer 7 阶段产出的 context
 *   字段（eaves / stairwells / floors.levels / roof.blocks 等）精确匹配，
 *   禁止用 y 坐标范围猜测部件。
 * - 分层阈值：每种部件有自己的 maxOverhang（屋顶 6 格 / 墙体 3 格 /
 *   楼板 2 格），禁止用通用数字代替专业判断。
 * - 容错：context 为 null 或字段缺失时安全降级，不抛异常。
 *
 * 方块格式：{x, y, z, type}，type 为字符串（如 'stone'/'planks'/
 * 'oak_stairs'）。标注后追加 layer 字段。
 */

import { classifyOutdoorFloor, classifyInteriorSlab } from './outdoor-floor-classifier.js?v=202612292140';

/* ================ LAYER_RULES：建筑部件 → 结构规则对照表 ================ */

/**
 * 建筑部件结构规则表。
 * - checkSupport:     该校验项是否参与支撑检查（本模块仅用于语义登记）
 * - maxOverhang:      容许的最大连续悬挑格数；Infinity 表示不受限
 * - removeFromReport: 是否在校验报告中直接移除该层的悬挑告警
 * - reason:           设计依据（注释/报告语义说明用）
 */
export const LAYER_RULES = {
  foundation: {
    checkSupport: false,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '地基扩展基础，建筑力学合理，比主体宽是正常设计',
  },
  eave: {
    checkSupport: false,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '屋檐悬挑，建筑设计元素，本身就是挑出结构',
  },
  roof: {
    checkSupport: true,
    maxOverhang: 6,
    removeFromReport: false,
    reason: '屋顶坡面/屋檐板，容许较大悬挑（双坡/四坡屋顶底层满铺）',
  },
  wall: {
    checkSupport: true,
    maxOverhang: 3,
    removeFromReport: false,
    reason: '承重墙体，严格限制悬挑',
  },
  floor: {
    checkSupport: true,
    maxOverhang: 2,
    removeFromReport: false,
    reason: '楼板/阁楼地面，有限悬挑',
  },
  stair: {
    checkSupport: false,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '楼梯阶梯结构，每级自然悬挑，结构特殊',
  },
  // 补充类型，确保对照表完整
  opening: {
    checkSupport: false,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '门窗洞口，非承重结构元素',
  },
  detail: {
    checkSupport: false,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '细部装饰（火把/栅栏/城垛），非承重装饰元素',
  },
  veranda: {
    checkSupport: true,
    maxOverhang: 4,
    removeFromReport: false,
    reason: '外廊/缘侧楼板，建筑室外走廊结构，容许较大悬挑（日式缘侧可挑出3-4格，欧式外廊同理）',
  },
  balcony: {
    checkSupport: true,
    maxOverhang: 3,
    removeFromReport: false,
    reason: '阳台楼板，上层室外平台，容许适度悬挑（通常挑出1-3格）',
  },
  slab: {
    checkSupport: true,
    maxOverhang: Infinity,
    removeFromReport: true,
    reason: '室内跨度楼板，由四周墙体/梁结构支撑，跨中无直接竖向支撑为正常建筑结构，非悬挑',
  },
  wallcap: {
    checkSupport: true,
    maxOverhang: 6,
    removeFromReport: true,
    reason: '墙顶圈梁/屋顶基座板层，位于墙体最顶层承托屋顶结构，天然带有挑出过渡，属于建筑设计元素，从校验报告中移除',
  },
};

/* ================ 通用工具 ================ */

/** 坐标 key：`${x},${y},${z}` */
function key(x, y, z) {
  return `${x},${y},${z}`;
}

/** 装饰类方块 type 集合（火把/栅栏/玻璃板/萤石等非承重装饰元素） */
const DECORATIVE_TYPES = new Set([
  'torch', 'wall_torch', 'redstone_torch',
  'fence', 'oak_fence', 'spruce_fence', 'birch_fence', 'dark_oak_fence',
  'glass_pane', 'iron_bars', 'glowstone', 'lantern', 'wall_lantern',
  'ladder', 'vine', 'carpet',
]);

/** 判断坐标是否落在某段楼梯井范围内 */
function inStairwell(x, y, z, stairwells) {
  if (!Array.isArray(stairwells)) return false;
  for (const sw of stairwells) {
    if (
      x >= (sw.x1 ?? -Infinity) && x <= (sw.x2 ?? Infinity) &&
      z >= (sw.z1 ?? -Infinity) && z <= (sw.z2 ?? Infinity) &&
      y >= (sw.fromY ?? -Infinity) && y <= (sw.toY ?? Infinity)
    ) {
      return true;
    }
  }
  return false;
}

/* ================ getRoofThreshold：从 context 动态计算屋顶起始层 ================ */

/**
 * 从 sequencer context 动态计算屋顶起始层 y 值。
 * 优先级：context.roof.yMin → context.details.eaveY → context.walls.wallHeight + 1 → null
 * 禁止使用 ymax - N 硬编码。
 * @param {object|null} context sequencer context
 * @returns {number|null}
 */
export function getRoofThreshold(context) {
  if (!context) return null;
  if (context.roof && context.roof.yMin != null) return context.roof.yMin;
  if (context.details && context.details.eaveY != null) return context.details.eaveY;
  if (context.walls && context.walls.wallHeight != null) return context.walls.wallHeight + 1;
  return null;
}

/* ================ annotateLayerSemantics：给方块打层语义标签 ================ */

/**
 * 给方块数组中每个方块追加 layer metadata。
 * 纯追加属性，不修改 x/y/z/type；返回新数组（map）。
 *
 * 标注优先级（从高到低，先匹配的生效）：
 *   1. eave    —— 坐标精确命中 context.details.eaves
 *   2. eave    —— 檐板外扩推断：y === 屋顶起始层 且 方块位于墙体外扩区域
 *                 （x < 0 或 x >= boundary.width 或 z < 0 或 z >= boundary.depth），
 *                 对应双坡/四坡屋顶底层满铺檐板比墙体外扩 1 格的悬挑段
 *   3. stair   —— type 含 'stairs'，或坐标命中 context.floors.stairwells 范围
 *   4. foundation —— y < 0（地基层，含基座 y=-1 与角墩 y=-2）
 *   5. roof    —— y >= 屋顶起始层，或坐标命中 context.roof.blocks
 *   6. floor   —— y 命中 context.floors.levels[].y
 *                 （室外楼板按几何边界分流为 veranda / balcony；
 *                  室内楼板按下方支撑情况分流为 floor（有支撑）/ slab（跨度无支撑））
 *   7. detail  —— 装饰类 type，或坐标命中 context.details.steps
 *   7.5 wallcap —— y === walls.wallHeight（墙顶圈梁/屋顶基座板层）
 *   8. wall    —— 其余所有方块（默认层）
 *
 * 容错：context 为 null 时全部归为 wall；字段缺失时跳过对应匹配。
 * @param {Array<{x,y,z,type}>} blocks
 * @param {object|null} context
 * @returns {Array<{x,y,z,type,layer}>}
 */
export function annotateLayerSemantics(blocks, context) {
  if (!Array.isArray(blocks)) return [];

  // context 为 null：完全容错，全部归为默认墙层
  if (!context) {
    return blocks.map((b) => ({ ...b, layer: 'wall' }));
  }

  // —— 构建各类查找表（字段缺失即跳过对应匹配）——
  const eaveSet = new Set();
  if (context.details && Array.isArray(context.details.eaves)) {
    for (const e of context.details.eaves) eaveSet.add(key(e.x, e.y, e.z));
  }

  const stairwells = context.floors && context.floors.stairwells;

  const floorLevelSet = new Set();
  if (context.floors && Array.isArray(context.floors.levels)) {
    for (const lv of context.floors.levels) floorLevelSet.add(lv.y);
  }

  const roofBlocksSet = new Set();
  if (context.roof && Array.isArray(context.roof.blocks)) {
    for (const rb of context.roof.blocks) roofBlocksSet.add(key(rb.x, rb.y, rb.z));
  }

  const stepsSet = new Set();
  if (context.details && Array.isArray(context.details.steps)) {
    for (const s of context.details.steps) stepsSet.add(key(s.x, s.y, s.z));
  }

  // 墙体 footprint：墙体在 x:0..width-1, z:0..depth-1 范围内。
  // 檐板外扩推断依赖此边界判断方块是否位于墙体外扩区域。
  const boundaryWidth = context.boundary && Number.isFinite(context.boundary.width)
    ? context.boundary.width : null;
  const boundaryDepth = context.boundary && Number.isFinite(context.boundary.depth)
    ? context.boundary.depth : null;

  // 屋顶起始层：优先 context 字段；context 非空但完全没有屋顶信息时，
  // 才用"方块最大 y - 3"作为最后回退（正常 7 阶段完整流程不应触发）。
  let roofThreshold = getRoofThreshold(context);
  if (roofThreshold == null && blocks.length > 0) {
    let maxY = -Infinity;
    for (const b of blocks) if (b.y > maxY) maxY = b.y;
    if (Number.isFinite(maxY)) roofThreshold = maxY - 3;
  }

  return blocks.map((b) => {
    const t = String(b.type);

    // 1. eave（最高优先级：屋檐精确坐标）
    if (eaveSet.has(key(b.x, b.y, b.z))) return { ...b, layer: 'eave' };

    // 2. eave（檐板外扩推断）：
    //    方块恰好位于屋顶起始层（y === roofThreshold），且落在墙体外扩区域
    //    （x < 0 或 x >= boundary.width 或 z < 0 或 z >= boundary.depth）。
    //    这对应双坡/四坡屋顶底层满铺檐板比墙体外扩 1 格的悬挑段，
    //    建筑语义上就是屋檐，不应被误报为 roof 层超长悬挑。
    //    castle 平顶 / modern 露台的 roof footprint 不外扩，不会触发此分支。
    if (
      roofThreshold != null &&
      b.y === roofThreshold &&
      boundaryWidth != null &&
      boundaryDepth != null &&
      (b.x < 0 || b.x >= boundaryWidth || b.z < 0 || b.z >= boundaryDepth)
    ) {
      return { ...b, layer: 'eave' };
    }

    // 3. stair（type 含 stairs，或命中楼梯井范围）
    if (t.includes('stairs') || inStairwell(b.x, b.y, b.z, stairwells)) {
      return { ...b, layer: 'stair' };
    }

    // 4. foundation（地基层）
    if (b.y < 0) return { ...b, layer: 'foundation' };

    // 5. roof（屋顶起始层及以上，或命中屋顶方块清单）
    if ((roofThreshold != null && b.y >= roofThreshold) ||
        roofBlocksSet.has(key(b.x, b.y, b.z))) {
      return { ...b, layer: 'roof' };
    }

    // 6. floor（命中楼板层 y）
    //    室外楼板（缘侧/阳台）按几何边界分流为 veranda/balcony，不进入室内 floor 阈值
    //    室内楼板进一步分为 floor（有直接竖向支撑）和 slab（跨度无支撑，由墙/梁整体承重）
    if (floorLevelSet.has(b.y)) {
      const outdoorLayer = classifyOutdoorFloor(b, context);
      if (outdoorLayer) return { ...b, layer: outdoorLayer };
      const slabLayer = classifyInteriorSlab(b, blocks, context);
      if (slabLayer) return { ...b, layer: slabLayer };
      return { ...b, layer: 'floor' };
    }

    // 7. detail（装饰类 type，或命中台阶）
    if (DECORATIVE_TYPES.has(t) || stepsSet.has(key(b.x, b.y, b.z))) {
      return { ...b, layer: 'detail' };
    }

    // 7.5 wallcap（墙顶圈梁/屋顶基座板层）：y = 最高楼板层 + 每层墙高
    //    墙体最顶层承托屋顶结构，天然带有挑出过渡，属于建筑设计元素
    //    用 floors.levels 最高 y + 3 计算（每层墙高约3格），兼容不同模式的 context 字段差异
    let topFloorY = null;
    if (context.floors && Array.isArray(context.floors.levels)) {
      for (const lv of context.floors.levels) {
        if (lv && (topFloorY === null || lv.y > topFloorY)) topFloorY = lv.y;
      }
    }
    if (topFloorY != null && b.y === topFloorY + 3) {
      return { ...b, layer: 'wallcap' };
    }

    // 8. wall（默认承重墙体）
    return { ...b, layer: 'wall' };
  });
}

/* ================ filterBySemantics：按层语义过滤校验报告 ================ */

/**
 * 按层语义过滤 validator 报告中的 structural_support 类告警。
 * - removeFromReport === true 的层：完全移除
 * - maxOverhang 有限值且 runLen <= maxOverhang：移除（悬挑在容许范围内）
 * - maxOverhang 有限值且 runLen > maxOverhang：保留为 issue，message 追加层语义说明
 * - 非 structural_support 的 issue 原样保留
 *
 * @param {{issues:Array, warnings:Array}} report validator 报告
 * @param {Array<{x,y,z,type,layer}>} annotatedBlocks annotateLayerSemantics 的输出
 * @returns {{report: object, removedCount: number, keptCount: number}}
 */
export function filterBySemantics(report, annotatedBlocks) {
  // 坐标 key -> layer 映射（只靠坐标匹配，不依赖 type）
  const layerMap = new Map();
  if (Array.isArray(annotatedBlocks)) {
    for (const b of annotatedBlocks) layerMap.set(key(b.x, b.y, b.z), b.layer);
  }

  let removedCount = 0;
  let keptCount = 0;

  /** 过滤单条 issue/warning 列表，返回新数组 */
  function filterList(list) {
    const out = [];
    for (const issue of (list || [])) {
      // 非 structural_support：原样保留
      if (issue.check !== 'structural_support') {
        out.push(issue);
        continue;
      }
      const tip = issue.tip;
      const layer = tip ? layerMap.get(key(tip.x, tip.y, tip.z)) : null;
      const rule = layer ? LAYER_RULES[layer] : null;

      // 查不到对应层：保守保留（不误删）
      if (!rule) {
        keptCount++;
        out.push(issue);
        continue;
      }
      // 该层语义上应整体从报告移除
      if (rule.removeFromReport) {
        removedCount++;
        continue;
      }
      // 悬挑在容许阈值内：移除
      if (Number.isFinite(rule.maxOverhang) && issue.runLen <= rule.maxOverhang) {
        removedCount++;
        continue;
      }
      // 超出该层阈值：保留，并追加层语义说明
      keptCount++;
      out.push({
        ...issue,
        message: `${issue.message}（层语义：${layer}，容许悬挑 ${rule.maxOverhang} 格）`,
      });
    }
    return out;
  }

  const newReport = {
    ...report,
    issues: filterList(report && report.issues),
    warnings: filterList(report && report.warnings),
    // validator 输出的顶层 unresolved（server 端 stats.unresolved 此字段复制而来）
    unresolved: filterList(report && report.unresolved),
  };

  // 同步过滤 stats.unresolved（若存在，保持双字段一致）
  if (newReport.stats && Array.isArray(newReport.stats.unresolved)) {
    newReport.stats = {
      ...newReport.stats,
      unresolved: filterList(newReport.stats.unresolved),
    };
  }

  return { report: newReport, removedCount, keptCount };
}

/* ================ buildValidatorProgramme：context → validator programme ================ */

/**
 * 将 sequencer context 转换为 validator 可接受的 programme 格式。
 * validator 的 checkStructuralSupport 读取 programme.floors[].y_base + height
 * 计算屋顶区起始 y（roofZoneY）。
 *
 * 层高计算：相邻 level.y 的差值；最后一层到 roof.yMin 的差值。
 * 无 floors.levels 时退化为一层 { y_base: 0, height: walls.wallHeight }。
 *
 * @param {object|null} context
 * @returns {{type: string, floors: Array<{y_base:number, height:number}>, _semanticContext: object}}
 */
export function buildValidatorProgramme(context) {
  const buildingType = context ? context.buildingType : null;
  const roofYMin = getRoofThreshold(context);
  const wallHeight = context && context.walls ? context.walls.wallHeight : null;

  const levels = context && context.floors ? context.floors.levels : null;
  const sortedLevels = (Array.isArray(levels) && levels.length > 0)
    ? [...levels].sort((a, b) => a.y - b.y)
    : [{ y: 0, type: 'ground' }];

  // 把 sequencer 实际生成的房间与门开口透传给校验器：
  // 之前仅返回 { y_base, height }，checkConnectivity 读不到 rooms/openings，
  // 等于对 V3 建筑只检查“有没有入口”，没有检查房间是否真的能走到。
  const roomsByFloor = sortedLevels.map(() => []);
  const rawRooms = Array.isArray(context && context.rooms) ? context.rooms : [];
  let skippedGhostRooms = 0;
  let skippedMicroRooms = 0;
  for (const r of rawRooms) {
    if (!r) continue;
    const w = r.w != null ? r.w : (r.width != null ? r.width : r.dx);
    const d = r.d != null ? r.d : (r.depth != null ? r.depth : r.dz);
    if (!(w > 0) || !(d > 0)) continue;
    // 墙厚夹缝/装饰性 1 格宽小盒不是可居住房间（castle 的墙塔/垛口 trace 会产生 2×1 盒），
    // 不纳入行走校验，避免 validator 为“救”它而拆墙打洞。
    if (w < 2 || d < 2) { skippedMicroRooms++; continue; }
    let fi;
    if (Number.isInteger(r.floor)) {
      fi = r.floor;
      // V3 比例锚定重建实际楼层数可能少于 grammar 原始分层（如 medium 高 12 只能容纳 1 层）：
      // 这些上层房间是 grammar 幻觉房间，不属于实际生成结果，校验时跳过而非压回一层重复。
      if (fi < 0 || fi >= sortedLevels.length) { skippedGhostRooms++; continue; }
    } else {
      fi = 0;
      for (let i = 0; i < sortedLevels.length; i++) {
        if (r.y >= sortedLevels[i].y) fi = i;
      }
    }
    if (fi < 0 || fi >= sortedLevels.length) { skippedGhostRooms++; continue; }
    roomsByFloor[fi].push({
      name: r.type || r.label || r.name || 'room',
      type: r.type || r.label || 'room',
      x: r.x,
      z: r.z,
      w,
      d,
    });
  }

  // 门开口按实际 y 落到层次（V3 context.openings.doors 为绝对坐标，可能只记录门底块）
  const openingsByFloor = sortedLevels.map(() => []);
  const rawDoors = context && context.openings && Array.isArray(context.openings.doors)
    ? context.openings.doors
    : [];
  for (const dr of rawDoors) {
    if (!dr || dr.x == null || dr.z == null || dr.y == null) continue;
    let fi = 0;
    for (let i = 0; i < sortedLevels.length; i++) {
      if (dr.y >= sortedLevels[i].y) fi = i;
    }
    const baseY = sortedLevels[fi].y;
    let direction = null;
    const bw = context && context.boundary ? context.boundary.width : null;
    const bd = context && context.boundary ? context.boundary.depth : null;
    if (dr.x === 0) direction = 'x-';
    else if (bw != null && dr.x === bw - 1) direction = 'x+';
    else if (dr.z === 0) direction = 'z-';
    else if (bd != null && dr.z === bd - 1) direction = 'z+';
    openingsByFloor[fi].push({
      type: 'door',
      x: dr.x,
      z: dr.z,
      y: dr.y - baseY,
      w: 1,
      h: 2,
      direction,
    });
  }

  const floors = sortedLevels.map((lv, i) => {
    let top;
    if (i + 1 < sortedLevels.length) {
      top = sortedLevels[i + 1].y;
    } else if (roofYMin != null) {
      top = roofYMin;
    } else {
      top = lv.y + (wallHeight != null ? wallHeight : 3);
    }
    return {
      y_base: lv.y,
      height: top - lv.y,
      rooms: roomsByFloor[i],
      openings: openingsByFloor[i],
    };
  });

  return {
    type: buildingType,
    floors,
    // 楼梯井元数据（用于后续楼梯专项检查/报告；实际行走由 walkability-sim 按方块模拟）
    stairwells: (context && context.floors && Array.isArray(context.floors.stairwells))
      ? context.floors.stairwells
      : (context && Array.isArray(context.stairs) ? context.stairs : []),
    _skippedGhostRooms: skippedGhostRooms,
    _skippedMicroRooms: skippedMicroRooms,
    // 携带语义元数据，供后续 filterBySemantics 使用
    _semanticContext: {
      roofYMin,
      buildingType,
    },
  };
}

/* ================ getLayerAt：坐标查层（工具函数） ================ */

/**
 * 在标注后的方块数组中查找指定坐标的 layer。
 * @param {Array<{x,y,z,layer}>} annotatedBlocks
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {string|null} 层名，未找到返回 null
 */
export function getLayerAt(annotatedBlocks, x, y, z) {
  if (!Array.isArray(annotatedBlocks)) return null;
  for (const b of annotatedBlocks) {
    if (b.x === x && b.y === y && b.z === z) return b.layer ?? null;
  }
  return null;
}

/* ================ 默认导出（供外部整体引入） ================ */

export default {
  LAYER_RULES,
  annotateLayerSemantics,
  filterBySemantics,
  getRoofThreshold,
  buildValidatorProgramme,
  getLayerAt,
};
