/**
 * scale-anchor.js — 比例锚定算法模块
 *
 * 核心思想：以【门高】为比例锚点（Scale Anchor），推导建筑中所有其他尺寸。
 * 解决"生成的建筑是微缩模型、虚拟人物进不去"的根本问题——
 * 当前所有尺寸都是硬编码（门高2格、层高3格），没有比例锚定概念。
 *
 * 推导链（门高 → 一切）：
 *   门高(doorHeight)
 *     ├─ 层高(floorHeight)     = 门高 + 门上方净空
 *     ├─ 房间最小宽/深         = 门宽 × 房间系数
 *     ├─ 窗户高/宽             = 门高 × 窗高比 / 门宽 × 窗宽系数
 *     ├─ 楼梯级数              = 层高（每级升1格）
 *     ├─ 楼层数                = round(建筑总高 / 层高)
 *     └─ 各楼层Y坐标 / 门窗Y坐标范围
 *
 * 设计约束：
 *   1. 纯函数、零项目依赖、可独立测试（不 import 任何其他项目模块）
 *   2. 所有推导必须有明确的比例关系，禁止新的硬编码魔法数字
 *   3. 通用框架：门高改为其他值（如6、10）也能正确推导，不绑定门高=8
 *   4. 只做加法：本模块为全新文件，不修改任何现有代码
 *
 * 使用方式：
 *   import { computeScale } from './scale-anchor.js?v=202612292140';
 *   const scale = computeScale({ doorHeight: 8 }, 10);
 *   // scale.floorHeight === 11, scale.totalFloors === 1, scale.adjustedHeight === 11
 */

/* ================ 默认比例系数表 ================ */

/**
 * 默认比例系数。所有数值均可通过 computeScale 的 options 覆盖。
 * 系数命名遵循"被推导量_关系词"格式，便于阅读推导链。
 */
export const DEFAULT_SCALE_CONFIG = {
  // —— 锚点（Anchor）——
  doorHeight: 8,            // 门高（格）：比例锚点，默认8格（人物5-6格+上方余量）
  doorWidth: 2,             // 门宽（格）

  // —— 层高推导 ——
  doorTopClearance: 3,      // 门上方到天花板的净空（格）：层高 = 门高 + 此值

  // —— 房间尺寸推导 ——
  roomWidthMultiplier: 3,   // 房间最小宽度 = 门宽 × 此系数
  roomDepthMultiplier: 3,   // 房间最小深度 = 门宽 × 此系数

  // —— 窗户推导 ——
  windowHeightRatio: 0.6,   // 窗户高度 = 门高 × 此比例
  windowWidthMultiplier: 1.5, // 窗户宽度 = 门宽 × 此系数
  windowSillRatio: 0.25,    // 窗台高度 = 层高 × 此比例（窗户底部Y偏移）

  // —— 结构常量 ——
  thresholdHeight: 1,       // 门槛高度（格）：门底部距楼板的高度，与现有系统一致
  wallThickness: 1,         // 墙厚（格）
  eaveOverhang: 1,          // 屋檐悬挑（格）
  stairStepHeight: 1,       // 每级楼梯升高（格）

  // —— 楼层推导 ——
  minFloors: 1,             // 最少楼层数
  maxFloors: 4,             // 最多楼层数（安全上限）
};

/* ================ 核心推导函数 ================ */

/**
 * clamp — 将值限制在 [min, max] 区间内。
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/**
 * computeScale — 以门高为基准计算完整的比例参数集。
 *
 * 这是比例锚定算法的主入口。给定门高（及可选覆盖系数）和建筑总高度，
 * 推导出层高、房间最小尺寸、窗户尺寸、楼层数、各楼层Y坐标、门窗Y范围等。
 *
 * 关键行为：
 *   - 若建筑总高度不足以容纳至少1层（层高 > 总高），自动将总高上调至层高，
 *     并在 adjustedHeight 中反映实际使用的高度。
 *   - 楼层数使用 round()：总高接近2层时按2层算，避免浪费空间。
 *   - 所有Y坐标基于"楼板在y=0"的约定，与现有 sequencer 一致。
 *
 * @param {object} [options] - 覆盖 DEFAULT_SCALE_CONFIG 中的任意系数
 * @param {number} [buildingHeight=10] - 用户指定的建筑总高度（boundary.height）
 * @returns {object} scale 参数对象，字段如下：
 *   {
 *     // 锚点
 *     doorHeight, doorWidth,
 *     // 推导尺寸
 *     floorHeight, roomMinWidth, roomMinDepth,
 *     windowHeight, windowWidth,
 *     thresholdHeight, wallThickness, eaveOverhang,
 *     stairStepHeight, stairStepsPerFloor,
 *     // 楼层
 *     totalFloors, floorLevels, adjustedHeight, hasSecondFloor,
 *     // 门窗Y坐标（一楼）
 *     doorYStart, doorYEnd,
 *     windowYStart, windowYEnd,
 *     // 门窗Y坐标（二楼，仅 totalFloors>=2 时有意义）
 *     secondFloorDoorYStart, secondFloorWindowYStart,
 *     // 内墙
 *     interiorWallTopY, interiorBeamY,
 *   }
 */
export function computeScale(options = {}, buildingHeight = 10) {
  const cfg = { ...DEFAULT_SCALE_CONFIG, ...options };

  // —— 锚点校验 ——
  const doorHeight = Math.max(2, Math.floor(cfg.doorHeight));
  const doorWidth = Math.max(1, Math.floor(cfg.doorWidth));

  // —— 层高推导 ——
  // 层高 = 门高 + 门上方净空。门上方净空保证人物进门后头顶有空间，
  // 也为窗户、横梁提供位置。
  const floorHeight = doorHeight + Math.max(1, Math.floor(cfg.doorTopClearance));

  // —— 房间尺寸推导 ——
  const roomMinWidth = Math.max(doorWidth + 2, Math.round(doorWidth * cfg.roomWidthMultiplier));
  const roomMinDepth = Math.max(doorWidth + 2, Math.round(doorWidth * cfg.roomDepthMultiplier));

  // —— 窗户推导 ——
  const windowHeight = Math.max(1, Math.round(doorHeight * cfg.windowHeightRatio));
  const windowWidth = Math.max(1, Math.round(doorWidth * cfg.windowWidthMultiplier));

  // —— 结构常量 ——
  const thresholdHeight = Math.max(0, Math.floor(cfg.thresholdHeight));
  const wallThickness = Math.max(1, Math.floor(cfg.wallThickness));
  const eaveOverhang = Math.max(0, Math.floor(cfg.eaveOverhang));
  const stairStepHeight = Math.max(1, Math.floor(cfg.stairStepHeight));
  const stairStepsPerFloor = Math.ceil(floorHeight / stairStepHeight);

  // —— 楼层推导 ——
  // 楼层数 = round(总高 / 层高)，限制在 [minFloors, maxFloors]
  const rawFloors = buildingHeight > 0
    ? Math.round(buildingHeight / floorHeight)
    : cfg.minFloors;
  const totalFloors = clamp(rawFloors, cfg.minFloors, cfg.maxFloors);

  // 实际建筑高度 = 楼层数 × 层高（可能与用户输入不同，需在 sequencer 中使用此值）
  const adjustedHeight = totalFloors * floorHeight;

  // 各楼层楼板Y坐标：[0, floorHeight, 2*floorHeight, ...]
  const floorLevels = [];
  for (let i = 0; i < totalFloors; i++) {
    floorLevels.push(i * floorHeight);
  }

  const hasSecondFloor = totalFloors >= 2;

  // —— 一楼门窗Y坐标 ——
  // 门：从门槛上方开始，高 doorHeight 格
  const doorYStart = thresholdHeight;
  const doorYEnd = thresholdHeight + doorHeight - 1;

  // 窗户：窗台高度 = 层高 × 窗台比，窗户高 windowHeight
  const windowYStart = thresholdHeight + Math.round(floorHeight * cfg.windowSillRatio);
  const windowYEnd = windowYStart + windowHeight - 1;

  // —— 二楼门窗Y坐标（二楼楼板在 y=floorHeight）——
  const secondFloorDoorYStart = hasSecondFloor ? floorHeight + thresholdHeight : null;
  const secondFloorWindowYStart = hasSecondFloor ? floorHeight + windowYStart : null;

  // —— 内墙顶高与横梁Y ——
  // 有二楼时：内墙砌到二楼楼板下方一格（floorHeight - 1），横梁在二楼楼板处（floorHeight）
  // 无二楼时：内墙砌到建筑顶部下方一格（adjustedHeight - 2），横梁在 adjustedHeight - 1
  const interiorWallTopY = hasSecondFloor ? floorHeight - 1 : adjustedHeight - 2;
  const interiorBeamY = interiorWallTopY + 1;

  // —— 外墙顶高 ——
  const exteriorWallTopY = adjustedHeight - 1;

  return {
    // 锚点
    doorHeight,
    doorWidth,
    // 推导尺寸
    floorHeight,
    roomMinWidth,
    roomMinDepth,
    windowHeight,
    windowWidth,
    // 结构常量
    thresholdHeight,
    wallThickness,
    eaveOverhang,
    stairStepHeight,
    stairStepsPerFloor,
    // 楼层
    totalFloors,
    floorLevels,
    adjustedHeight,
    hasSecondFloor,
    // 一楼门窗Y坐标
    doorYStart,
    doorYEnd,
    windowYStart,
    windowYEnd,
    // 二楼门窗Y坐标
    secondFloorDoorYStart,
    secondFloorWindowYStart,
    // 墙体
    interiorWallTopY,
    interiorBeamY,
    exteriorWallTopY,
    // 元信息
    _inputHeight: buildingHeight,
    _heightAdjusted: adjustedHeight !== buildingHeight,
  };
}

/* ================ 辅助函数 ================ */

/**
 * getFloorY — 获取指定楼层的楼板Y坐标。
 * @param {object} scale - computeScale 的返回值
 * @param {number} floorIndex - 楼层索引（0=一楼）
 * @returns {number|null} 楼板Y坐标，楼层不存在时返回 null
 */
export function getFloorY(scale, floorIndex) {
  if (!scale || !Array.isArray(scale.floorLevels)) return null;
  if (floorIndex < 0 || floorIndex >= scale.floorLevels.length) return null;
  return scale.floorLevels[floorIndex];
}

/**
 * getDoorYRange — 获取指定楼层的门洞Y坐标范围 [start, end]（含端点）。
 * @param {object} scale
 * @param {number} floorIndex
 * @returns {{start:number, end:number}|null}
 */
export function getDoorYRange(scale, floorIndex) {
  if (!scale) return null;
  const floorY = getFloorY(scale, floorIndex);
  if (floorY == null) return null;
  const start = floorY + scale.thresholdHeight;
  const end = start + scale.doorHeight - 1;
  return { start, end };
}

/**
 * getWindowYRange — 获取指定楼层的窗户Y坐标范围 [start, end]（含端点）。
 * @param {object} scale
 * @param {number} floorIndex
 * @returns {{start:number, end:number}|null}
 */
export function getWindowYRange(scale, floorIndex) {
  if (!scale) return null;
  const floorY = getFloorY(scale, floorIndex);
  if (floorY == null) return null;
  const start = floorY + scale.thresholdHeight + Math.round(scale.floorHeight * 0.25);
  const end = start + scale.windowHeight - 1;
  return { start, end };
}

/**
 * validateScale — 校验比例参数的合理性，返回问题列表（空数组表示通过）。
 * 用于 sequencer 集成时的自检。
 *
 * @param {object} scale - computeScale 的返回值
 * @returns {Array<string>} 问题描述列表
 */
export function validateScale(scale) {
  const issues = [];
  if (!scale) return ['scale is null or undefined'];

  if (scale.doorHeight < 2) issues.push(`doorHeight=${scale.doorHeight} 过小，最小2格`);
  if (scale.floorHeight <= scale.doorHeight) {
    issues.push(`floorHeight(${scale.floorHeight}) <= doorHeight(${scale.doorHeight})，门上方无净空`);
  }
  if (scale.doorYEnd >= scale.floorHeight) {
    issues.push(`doorYEnd(${scale.doorYEnd}) >= floorHeight(${scale.floorHeight})，门顶撞到二楼楼板`);
  }
  if (scale.windowYEnd >= scale.floorHeight) {
    issues.push(`windowYEnd(${scale.windowYEnd}) >= floorHeight(${scale.floorHeight})，窗顶撞到二楼楼板`);
  }
  if (scale.totalFloors < 1) issues.push(`totalFloors=${scale.totalFloors} 小于1`);
  if (scale.adjustedHeight < scale.floorHeight) {
    issues.push(`adjustedHeight(${scale.adjustedHeight}) < floorHeight(${scale.floorHeight})`);
  }
  if (scale.roomMinWidth < scale.doorWidth + 1) {
    issues.push(`roomMinWidth(${scale.roomMinWidth}) 过小，无法容纳门宽(${scale.doorWidth})`);
  }

  return issues;
}

/* ================ 人物高度便捷推导（可选锚点） ================ */

/**
 * deriveDoorHeightFromCharacter — 从人物高度推导门高。
 *
 * 用户核心洞察："人物标定为5-6的话，门高应该是8"。
 * 此函数提供从人物高度到门高的推导，作为可选的替代锚点。
 * 门高 = 人物高度 + 人物头顶余量（默认2格，保证5-6格人物进门不碰头）。
 *
 * @param {number} characterHeight - 人物高度（格），通常5-6
 * @param {number} [clearance=2] - 人物头顶到门顶的余量（格）
 * @returns {number} 推导出门高（格）
 */
export function deriveDoorHeightFromCharacter(characterHeight, clearance = 2) {
  const h = Math.max(1, Math.floor(characterHeight));
  const c = Math.max(0, Math.floor(clearance));
  return h + c;
}

export default {
  computeScale,
  getFloorY,
  getDoorYRange,
  getWindowYRange,
  validateScale,
  deriveDoorHeightFromCharacter,
  DEFAULT_SCALE_CONFIG,
};
