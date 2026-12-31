/**
 * material-profiles.js — 建筑材料配置表（H6 / 复盘 P2 材料集中化）
 *
 * 目的：把原本散落在 seq-foundation / seq-walls / seq-floors / seq-roof /
 *       seq-openings / seq-interiors / seq-details 七个文件里的材料字符串字面量
 *       集中到这一处单一来源，便于统一维护与未来按建筑主题换肤。
 *
 * 设计约束（只做加法，不改变生成结果）：
 *   1. 下方每个常量的【字符串值】与原 seq-*.js 中的字面量【逐字符一致】；
 *      seq-*.js 仅把 `'stone'` 这类字面量替换为 `MATERIALS.common.stone` 等引用，
 *      替换后方块 type 字段的值不变，生成结果逐块一致。
 *   2. 不改变任何“按 buildingType 选材料”的分支逻辑（pickMaterials /
 *      pickDetailMaterials / pickRoofStyle 的 if/else 结构保持原样）；
 *      本文件只把分支里用到的字面量抽成命名常量。
 *   3. ESM 纯模块，无副作用，无运行时状态。
 *
 * 注意：本配置表【不】覆盖 lighting-system.js（torch/glowstone 室外火把等），
 *       该文件不属于本次集中化范围（复盘 B3-1 仅列 7 个 seq-*.js）。
 */

// ---- 原始材料常量（单一来源；值与原字面量逐字符一致） ----
const STONE = 'stone';
const COBBLESTONE = 'cobblestone';
const PLANKS = 'planks';
const OAK_LOG = 'oak_log';
const STONE_BRICKS = 'stone_bricks';
const OAK_STAIRS = 'oak_stairs';
const OAK_SLAB = 'oak_slab';
const OAK_FENCE = 'oak_fence';
const STONE_STAIRS = 'stone_stairs';
const STONE_SLAB = 'stone_slab';
const STONE_BRICK_WALL = 'stone_brick_wall';
const OAK_DOOR = 'oak_door';
const GLASS = 'glass';
const GLOWSTONE = 'glowstone';
const WHITE_CONCRETE = 'white_concrete';
const TORCH = 'torch';
// [H7] 室内结构扩展：餐厅/书房/教堂/庭院 新增材料（只做加法）
const DIRT = 'dirt';
const FLOWER = 'flower';
const WATER = 'water';
const BOOKSHELF = 'bookshelf';
// [P3-ARCH] modern 露台专用材料（只做加法，不修改上方任何常量）
const QUARTZ_SLAB = 'quartz_slab';
const GLASS_PANE = 'glass_pane';

/**
 * MATERIALS — 集中材料表。
 *
 * common：不区分建筑类型、无条件使用的材料（地基/楼板/楼梯/门窗/室内结构/照明等）。
 * <type>：按建筑类型的材料配置（外墙/角柱/屋顶/屋檐/台阶/栅栏）。
 *         这些字段是对现有 pick* 分支结果的【文档化镜像】，方便未来按主题换肤；
 *         当前 seq-*.js 仍直接引用 common.*，以保证选择逻辑零改动。
 */
export const MATERIALS = {
  /* ---------------- 通用材料（不区分建筑类型） ---------------- */
  common: {
    // 地基 / 基座 / 角墩 / 防潮层
    stone: STONE,
    cobblestone: COBBLESTONE,
    // 楼板 / 内墙 / 衣柜
    planks: PLANKS,
    // 横梁 / 角柱(house) / 床头柜
    oakLog: OAK_LOG,
    // 石砖：角柱(castle/church) / 城垛 / 壁炉过梁·烟囱·电视墙
    stoneBricks: STONE_BRICKS,
    // 木楼梯 / 木屋檐 / 双坡屋顶坡面
    oakStairs: OAK_STAIRS,
    // 木台阶 / 双坡屋顶 slabs
    oakSlab: OAK_SLAB,
    // 木栅栏（house 系）
    oakFence: OAK_FENCE,
    // 石楼梯 / 石屋檐（castle/church）
    stoneStairs: STONE_STAIRS,
    // 石台阶 / 石屋顶 slabs
    stoneSlab: STONE_SLAB,
    // 石砖墙栅栏（castle/church）
    stoneBrickWall: STONE_BRICK_WALL,
    // 门 / 窗
    oakDoor: OAK_DOOR,
    glass: GLASS,
    // 照明
    glowstone: GLOWSTONE,
    torch: TORCH,
    // 浴室马桶基座
    whiteConcrete: WHITE_CONCRETE,
    // [H7] 庭院花坛泥土 / 花 / 喷泉水 / 书房书架
    dirt: DIRT,
    flower: FLOWER,
    water: WATER,
    bookshelf: BOOKSHELF,
    // [P3-ARCH] modern 露台材料（追加，不修改上方字段）
    quartzSlab: QUARTZ_SLAB,
    glassPane: GLASS_PANE,
  },

  /* ---------------- 按建筑类型：外墙 / 角柱 ---------------- */
  // house：木构外墙 + 橡木角柱
  house: {
    wall: PLANKS,
    corner: OAK_LOG,
    roofBlock: PLANKS,
    roofStair: OAK_STAIRS,
    roofSlab: OAK_SLAB,
    eave: OAK_STAIRS,
    step: OAK_SLAB,
    fence: OAK_FENCE,
  },
  // castle：石外墙 + 石砖角柱，平顶 stone + 石砖城垛
  castle: {
    wall: STONE,
    corner: STONE_BRICKS,
    roofBlock: STONE,
    roofSlab: STONE_SLAB,
    crenellation: STONE_BRICKS,
    eave: STONE_STAIRS,
    step: STONE_SLAB,
    fence: STONE_BRICK_WALL,
  },
  // church：石外墙 + 石砖角柱，四坡石屋顶
  church: {
    wall: STONE,
    corner: STONE_BRICKS,
    roofBlock: STONE_BRICKS,
    roofStair: STONE_STAIRS,
    roofSlab: STONE_SLAB,
    eave: STONE_STAIRS,
    step: STONE_SLAB,
    fence: STONE_BRICK_WALL,
  },
  // modern：与 house 同构（现有 pick* 分支里 modern 走 else 默认分支）
  modern: {
    wall: PLANKS,
    corner: OAK_LOG,
    roofBlock: PLANKS,
    roofStair: OAK_STAIRS,
    roofSlab: OAK_SLAB,
    eave: OAK_STAIRS,
    step: OAK_SLAB,
    fence: OAK_FENCE,
    // [P3-ARCH] modern 平顶露台专用材料（追加，不修改上方字段）
    terraceSlab: QUARTZ_SLAB,
    terraceRailing: GLASS_PANE,
    terraceDecor: GLOWSTONE,
  },
  // tower：外墙分支里 tower 走 else 默认（planks/oak_log），屋顶为 gable
  tower: {
    wall: PLANKS,
    corner: OAK_LOG,
    roofBlock: PLANKS,
    roofStair: OAK_STAIRS,
    roofSlab: OAK_SLAB,
    eave: OAK_STAIRS,
    step: OAK_SLAB,
    fence: OAK_FENCE,
  },
};

/**
 * getMaterial — 辅助函数：取指定建筑类型、指定部位的材料。
 *
 * 解析顺序：
 *   1. MATERIALS[buildingType][part]（按类型 profile）；
 *   2. MATERIALS.common[part]（通用材料）；
 *   3. fallback（默认 'stone'）。
 *
 * @param {string} buildingType 建筑类型（house/castle/church/modern/tower）
 * @param {string} part 部位名（wall/corner/roofBlock/eave/step/fence/...）
 * @param {string} [fallback='stone'] 三级回退
 * @returns {string} 材料字符串
 */
export function getMaterial(buildingType, part, fallback = STONE) {
  const t = String(buildingType || '').toLowerCase();
  const profile = MATERIALS[t] || MATERIALS.house;
  return profile[part] || MATERIALS.common[part] || fallback;
}
