/**
 * outdoor-floor-classifier.js — 室外楼板（缘侧/阳台）分类器（算法外置模块）
 *
 * 背景：
 *   日式木屋的缘侧（engawa）、欧式外廊、上层阳台等室外楼板，其几何位置
 *   与室内楼板同处一个 y 层（floor level），但建筑力学上属于室外挑出结构，
 *   容许的悬挑长度远大于室内楼板（室内楼板 maxOverhang=2，缘侧可挑 3-4 格）。
 *   原 annotateLayerSemantics 仅按 y 层判断 floor，导致室外楼板被误报为
 *   floor 悬挑超限。本模块基于 context.boundary 几何边界，将室外楼板
 *   从 floor 中分流为 veranda / balcony，使结构校验可按不同阈值处理。
 *
 * 设计铁律：
 * - 纯函数：零项目依赖，不 import 任何其他模块；不修改入参。
 * - 几何驱动：分类基于 context.boundary.width/depth 的室内 footprint 判断，
 *   不依赖建筑类型名称或风格关键词，适用于所有建筑类型。
 * - 容错降级：context 为 null、boundary 缺失、floors 缺失、levels 为空时，
 *   安全返回 null（调用方按室内 floor 处理，不误判）。
 * - 预留扩展：context.floors.verandaBlocks / balconyBlocks 显式标记优先级最高，
 *   供后续阶段（如 grammar/intent 模式）精确指定室外楼板位置。
 *
 * 建筑力学依据：
 *   外廊/缘侧（veranda）：沿建筑外墙外侧挑出的有顶走廊，通常从基础直接立柱
 *     或从墙体挑出梁架，容许悬挑 3-4 格（对应 LAYER_RULES.veranda.maxOverhang=4）。
 *   阳台（balcony）：上层室外平台，从楼板层挑出，通常挑出 1-3 格
 *     （对应 LAYER_RULES.balcony.maxOverhang=3）。
 *   室内楼板（floor）：四周有墙体支撑，悬挑受限（maxOverhang=2）。
 *
 * 室内 footprint 定义（与 seq-walls.js 外墙位置一致）：
 *   外墙位于 x=0, x=width-1, z=0, z=depth-1
 *   室内楼板位于 x: [1, width-2], z: [1, depth-2]
 *   室外楼板位于 x < 1 或 x >= width-1 或 z < 1 或 z >= depth-1
 */

/**
 * 判断坐标是否在建筑室内 footprint 之外。
 * 室内范围：x ∈ [1, width-2]，z ∈ [1, depth-2]（外墙位于 x=0/width-1, z=0/depth-1）。
 *
 * @param {number} x
 * @param {number} z
 * @param {{width:number, depth:number}|null|undefined} boundary
 * @returns {boolean} true = 室外 footprint 之外；false = 室内或边界无效
 */
export function isOutdoorFootprint(x, z, boundary) {
  if (!boundary || !Number.isFinite(boundary.width) || !Number.isFinite(boundary.depth)) {
    return false;
  }
  const width = boundary.width;
  const depth = boundary.depth;
  // 室内范围：x: 1..width-2, z: 1..depth-2
  // 室外：x < 1 或 x >= width-1 或 z < 1 或 z >= depth-1
  if (x < 1 || x >= width - 1) return true;
  if (z < 1 || z >= depth - 1) return true;
  return false;
}

/**
 * 判断坐标是否命中某个显式标记数组（verandaBlocks / balconyBlocks）。
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {Array<{x:number,y:number,z:number}>|null|undefined} blocks
 * @returns {boolean}
 */
function matchesBlockList(x, y, z, blocks) {
  if (!Array.isArray(blocks)) return false;
  for (const b of blocks) {
    if (b && b.x === x && b.y === y && b.z === z) return true;
  }
  return false;
}

/**
 * 判断 y 是否命中 context.floors.levels[].y。
 * @param {number} y
 * @param {object|null} context
 * @returns {boolean}
 */
function isFloorLevel(y, context) {
  if (!context || !context.floors || !Array.isArray(context.floors.levels)) return false;
  for (const lv of context.floors.levels) {
    if (lv && lv.y === y) return true;
  }
  return false;
}

/**
 * 分类室外楼板。
 *
 * 优先级（从高到低）：
 *   1. 显式上下文标记：context.floors.verandaBlocks / balconyBlocks 精确命中
 *   2. 楼层校验：block.y 必须命中 floors.levels[].y
 *   3. 室外几何判断：基于 boundary 判断是否在室内 footprint 之外
 *   4. veranda vs balcony：室外楼板统一归 veranda（maxOverhang=4 覆盖缘侧挑出）；
 *      balcony 仅由显式 context.floors.balconyBlocks 标记触发
 *   5. 室内 → null
 *
 * @param {{x:number,y:number,z:number,type?:string}} block
 * @param {object|null} context sequencer context
 * @returns {'veranda'|'balcony'|null} null = 室内楼板（调用方标记为 floor）
 */
export function classifyOutdoorFloor(block, context) {
  // 容错：block 无效 → null
  if (!block || !Number.isFinite(block.x) || !Number.isFinite(block.y) || !Number.isFinite(block.z)) {
    return null;
  }

  const { x, y, z } = block;

  // 优先级 1：显式上下文标记（预留扩展字段）
  if (context && context.floors) {
    if (matchesBlockList(x, y, z, context.floors.balconyBlocks)) return 'balcony';
    if (matchesBlockList(x, y, z, context.floors.verandaBlocks)) return 'veranda';
  }

  // 优先级 2：楼层校验 —— 不在楼板层 → null（可能是墙/屋顶/其他）
  if (!isFloorLevel(y, context)) return null;

  // 优先级 3：室外几何判断
  if (!isOutdoorFootprint(x, z, context ? context.boundary : null)) {
    return null; // 室内楼板
  }

  // 优先级 4：室外楼板统一归 veranda（maxOverhang=4 覆盖缘侧 3-4 格挑出）
  // balcony 仅由显式标记触发，避免上层室外平台被误分类为小阳台
  return 'veranda';
}

/**
 * 分类室内跨度楼板。
 *
 * 背景：validator 的 checkStructuralSupport 判定"悬挑"的条件是下方无方块且上方有方块。
 * 室内二层楼板（y=4）跨中位置下方 y=3 无直接竖向支撑（只有梁和部分楼板），
 * 但由四周墙体/梁整体支撑，属于正常跨度结构，不是真正的悬挑。
 * 含家具时家具放在 y=5 满足"上方有方块"条件，导致跨中楼板被误报为悬挑。
 *
 * 判断逻辑：
 *   1. block.y 必须命中 context.floors.levels[].y（楼板层）
 *   2. 必须在室内 footprint 内（非室外缘侧/阳台）
 *   3. 下方 (x, y-1, z) 位置无方块 → 跨度楼板 → 'slab'
 *   4. 下方有方块 → null（有直接支撑，归 floor）
 *
 * @param {{x:number,y:number,z:number,type?:string}} block
 * @param {Array<{x:number,y:number,z:number}>} allBlocks 完整方块数组
 * @param {object|null} context sequencer context
 * @returns {'slab'|null} null = 有直接支撑或不符合条件（调用方标记为 floor）
 */
export function classifyInteriorSlab(block, allBlocks, context) {
  // 容错
  if (!block || !Number.isFinite(block.x) || !Number.isFinite(block.y) || !Number.isFinite(block.z)) {
    return null;
  }
  if (!context || !Array.isArray(allBlocks)) return null;

  const { x, y, z } = block;

  // 条件 1：必须在楼板层
  if (!isFloorLevel(y, context)) return null;

  // 条件 1.5：首层（y=0）落于地基/基础，始终归 floor，不参与 slab 判断
  // 仅上层楼板（y>0）可能因跨中无竖向支撑而成为跨度 slab
  if (y === 0) return null;

  // 条件 2：必须在室内 footprint 内（室外已由 classifyOutdoorFloor 处理）
  if (isOutdoorFootprint(x, z, context.boundary)) return null;

  // 条件 3：检查下方 (x, y-1, z) 是否有方块
  const belowY = y - 1;
  for (const b of allBlocks) {
    if (b && b.x === x && b.y === belowY && b.z === z) {
      // 下方有方块 → 有直接支撑 → 归 floor
      return null;
    }
  }

  // 下方无方块 → 跨度楼板
  return 'slab';
}

export default { classifyOutdoorFloor, isOutdoorFootprint, classifyInteriorSlab };
