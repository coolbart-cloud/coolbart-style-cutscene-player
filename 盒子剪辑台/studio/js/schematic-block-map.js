/**
 * schematic-block-map.js — P2 架构改造：Minecraft 1.12 方块ID → 本地 BlockType 独立映射模块
 *
 * 背景：schematic-importer.js 旧 ID_MAP（170条）绝大多数ID被映射为 STONE，
 *       导致导入的建筑被"消解"，失去方块多样性。
 * 架构：本文件为纯数据+算法模块，映射表与映射逻辑全部外置于此，
 *       schematic-importer.js 只做调用，不打补丁。
 *
 * 覆盖范围：Minecraft 1.12 数字ID 0-255；未列出的ID默认回退 STONE。
 * 依赖：block-types.js（纯数据，零依赖，Node/浏览器双端可运行）。
 */

import { BlockType } from './block-types.js?v=202612292140';

/* ============================================
   扩展映射表（Minecraft 1.12 数字ID → 本地 BlockType）
   注释格式：mcId: BlockType.XXX,  // 中文名（近似说明）
   ============================================ */
export const EXTENDED_ID_MAP = {
  // ---- 0-15：基础方块 ----
  0: BlockType.AIR,                  // 空气
  1: BlockType.STONE,                // 石头
  2: BlockType.GRASS,                // 草方块
  3: BlockType.DIRT,                 // 泥土
  4: BlockType.COBBLESTONE,          // 圆石
  5: BlockType.OAK_PLANKS,           // 橡木木板
  6: BlockType.LEAVES,               // 橡木树苗（近似树叶）
  7: BlockType.STONE,                // 基岩
  8: BlockType.WATER,                // 流动水
  9: BlockType.WATER,                // 静止水
  10: BlockType.FIRE,                // 流动岩浆（近似火焰）
  11: BlockType.FIRE,                // 静止岩浆（近似火焰）
  12: BlockType.SAND,                 // 沙子
  13: BlockType.GRAVEL,              // 沙砾
  14: BlockType.GOLD_BLOCK,          // 金矿石（近似金块）
  15: BlockType.IRON_BLOCK,          // 铁矿石（近似铁块）
  // ---- 16-31 ----
  16: BlockType.COAL_BLOCK,          // 煤矿石（近似煤块）
  17: BlockType.WOOD,                // 橡木原木
  18: BlockType.LEAVES,              // 橡木树叶
  19: BlockType.SPONGE,              // 海绵
  20: BlockType.GLASS,               // 玻璃
  21: BlockType.LAPIS_BLOCK,         // 青金石矿石（近似青金石块）
  22: BlockType.LAPIS_BLOCK,         // 青金石块
  23: BlockType.STONE,                // 发射器
  24: BlockType.SAND,                 // 沙石（近似沙子）
  25: BlockType.WOOD,                // 音符盒（近似木头）
  26: BlockType.WOOD,                // 床（近似木头）
  27: BlockType.STONE,                // 动力铁轨
  28: BlockType.STONE,                // 探测铁轨
  29: BlockType.STONE,                // 粘性活塞
  30: BlockType.LEAVES,              // 蜘蛛网（近似树叶）
  31: BlockType.FLOWER,              // 草丛
  // ---- 32-47 ----
  32: BlockType.FLOWER,              // 枯萎的灌木
  33: BlockType.STONE,                // 活塞
  34: BlockType.STONE,                // 活塞头部
  35: BlockType.WHITE_WOOL,           // 羊毛（默认白色）
  36: BlockType.AIR,                  // 移动的方块（无实体）
  37: BlockType.FLOWER,              // 蒲公英
  38: BlockType.FLOWER,              // 罂粟
  39: BlockType.FLOWER,              // 棕色蘑菇
  40: BlockType.FLOWER,              // 红色蘑菇
  41: BlockType.GOLD_BLOCK,          // 金块
  42: BlockType.IRON_BLOCK,          // 铁块
  43: BlockType.STONE_SLAB,          // 双层石台阶
  44: BlockType.STONE_SLAB,          // 石台阶
  45: BlockType.BRICK,                // 砖块
  46: BlockType.TNT,                 // TNT
  47: BlockType.BOOKSHELF,           // 书架
  // ---- 48-63 ----
  48: BlockType.MOSSY_COBBLESTONE,   // 苔石
  49: BlockType.OBSIDIAN,            // 黑曜石
  50: BlockType.FIRE,                 // 火把（近似火焰）
  51: BlockType.FIRE,                 // 火焰
  52: BlockType.STONE,                // 刷怪笼
  53: BlockType.OAK_STAIRS,          // 橡木楼梯
  54: BlockType.CHEST,                // 箱子
  55: BlockType.REDSTONE_BLOCK,      // 红石线（近似红石块）
  56: BlockType.DIAMOND_BLOCK,       // 钻石矿石（近似钻石块）
  57: BlockType.DIAMOND_BLOCK,       // 钻石块
  58: BlockType.CRAFTING_TABLE,      // 工作台
  59: BlockType.WHEAT,                // 小麦
  60: BlockType.DIRT,                 // 农田
  61: BlockType.FURNACE,             // 熔炉
  62: BlockType.FURNACE,             // 燃烧中的熔炉
  63: BlockType.WOOD,                 // 告示牌（近似木头）
  // ---- 64-79 ----
  64: BlockType.DOOR,                 // 木门
  65: BlockType.LADDER,              // 梯子
  66: BlockType.STONE,                // 铁轨
  67: BlockType.STONE_STAIRS,        // 圆石楼梯
  68: BlockType.WOOD,                // 墙上的告示牌（近似木头）
  69: BlockType.STONE,                // 拉杆
  70: BlockType.STONE_SLAB,          // 石质压力板（近似石台阶）
  71: BlockType.DOOR,                 // 铁门
  72: BlockType.OAK_SLAB,            // 木压力板（近似橡木台阶）
  73: BlockType.REDSTONE_BLOCK,      // 红石矿石（近似红石块）
  74: BlockType.REDSTONE_BLOCK,      // 发光的红石矿石
  75: BlockType.FIRE,                 // 红石火把（未激活，近似火焰）
  76: BlockType.FIRE,                 // 红石火把（激活）
  77: BlockType.STONE,                // 石按钮
  78: BlockType.AIR,                  // 雪层（近似空气）
  79: BlockType.WATER,                // 冰（近似水）
  // ---- 80-95 ----
  80: BlockType.STONE,                // 雪块
  81: BlockType.FLOWER,              // 仙人掌（近似植物）
  82: BlockType.CLAY,                 // 粘土块
  83: BlockType.WHEAT,                // 甘蔗（近似作物）
  84: BlockType.WOOD,                 // 音符盒（重复，近似木头）
  85: BlockType.OAK_FENCE,           // 橡木栅栏
  86: BlockType.FLOWER,              // 南瓜（近似植物）
  87: BlockType.NETHERRACK,         // 地狱岩
  88: BlockType.SOUL_SAND,           // 灵魂沙
  89: BlockType.GLOWSTONE,           // 萤石
  90: BlockType.OBSIDIAN,            // 传送门（近似黑曜石）
  91: BlockType.STONE,                // 发射器（重复）
  92: BlockType.FLOWER,              // 蛋糕（近似植物）
  93: BlockType.STONE,                // 红石中继器（未激活）
  94: BlockType.STONE,                // 红石中继器（激活）
  95: BlockType.CHEST,                // 上锁的箱子
  // ---- 96-111 ----
  96: BlockType.CHEST,                // 陷阱箱
  97: BlockType.STONE_BRICKS,        // 石砖
  98: BlockType.MOSSY_STONE_BRICKS,  // 苔藓石砖
  99: BlockType.STONE_BRICKS,        // 裂石砖
  100: BlockType.STONE_BRICKS,       // 雕纹石砖
  101: BlockType.MOSS_BLOCK,         // 蘑菇方块（棕色，近似苔藓块）
  102: BlockType.MOSS_BLOCK,         // 蘑菇方块（红色）
  103: BlockType.END_STONE,          // 末地石（按P2验收口径映射）
  104: BlockType.STONE_BRICK_WALL,   // 铁栏杆（近似石砖墙）
  105: BlockType.GLASS,              // 玻璃板
  106: BlockType.FLOWER,             // 西瓜（近似植物）
  107: BlockType.LEAVES,             // 藤蔓（近似树叶）
  108: BlockType.STONE_STAIRS,       // 石砖楼梯
  109: BlockType.OAK_FENCE_GATE,     // 橡木栅栏门
  110: BlockType.DIRT,               // 菌丝（近似泥土）
  111: BlockType.FLOWER,             // 睡莲（近似植物）
  // ---- 112-127 ----
  112: BlockType.BRICK,              // 地狱砖块（近似砖块）
  113: BlockType.STONE_BRICK_WALL,   // 地狱砖栅栏（近似石砖墙）
  114: BlockType.BRICK_STAIRS,       // 地狱砖楼梯
  115: BlockType.WHEAT,              // 地狱疣（近似作物）
  116: BlockType.STONE,              // 附魔台
  117: BlockType.STONE,              // 酿造台
  118: BlockType.END_STONE,          // 末地传送门框架（近似末地石）
  119: BlockType.END_STONE,          // 末地石
  120: BlockType.GLOWSTONE,         // 末地烛（近似萤石）
  121: BlockType.GLASS,              // 紫色染色玻璃
  122: BlockType.STONE,              // 龙蛋
  123: BlockType.STONE,              // 红石比较器（未激活）
  124: BlockType.STONE,              // 红石比较器（激活）
  125: BlockType.OAK_STAIRS,         // 白桦木楼梯（近似橡木楼梯）
  126: BlockType.SPRUCE_STAIRS,      // 红杉木楼梯
  127: BlockType.STONE,              // 紫珀块
  // ---- 128-143 ----
  128: BlockType.STONE,              // 紫珀柱
  129: BlockType.STONE_STAIRS,       // 紫珀楼梯（近似石楼梯）
  130: BlockType.STONE_SLAB,         // 紫珀台阶（近似石台阶）
  131: BlockType.END_STONE,          // 末地砖（近似末地石）
  132: BlockType.WHEAT,              // 甜菜根（近似作物）
  133: BlockType.DIRT,               // 泥土（重复）
  134: BlockType.DOOR,               // 云杉木活板门（近似门）
  135: BlockType.DOOR,               // 白桦木门
  136: BlockType.DOOR,               // 从林木门
  137: BlockType.DOOR,               // 金合欢门
  138: BlockType.DOOR,               // 深色橡木门
  139: BlockType.OAK_TRAPDOOR,       // 云杉木活板门（近似橡木活板门）
  140: BlockType.OAK_TRAPDOOR,       // 白桦木活板门
  141: BlockType.OAK_TRAPDOOR,       // 从林木活板门
  142: BlockType.OAK_TRAPDOOR,       // 金合欢活板门
  143: BlockType.OAK_TRAPDOOR,       // 深色橡木活板门
  // ---- 144-159 ----
  144: BlockType.SPRUCE_FENCE,       // 云杉木栅栏
  145: BlockType.OAK_FENCE,          // 白桦木栅栏（近似橡木栅栏）
  146: BlockType.OAK_FENCE,          // 从林木栅栏
  147: BlockType.OAK_FENCE,          // 金合欢栅栏
  148: BlockType.SPRUCE_FENCE,       // 深色橡木栅栏（近似云杉栅栏）
  149: BlockType.OAK_FENCE_GATE,     // 云杉木栅栏门（近似橡木栅栏门）
  150: BlockType.OAK_FENCE_GATE,     // 白桦木栅栏门
  151: BlockType.OAK_FENCE_GATE,     // 从林木栅栏门
  152: BlockType.OAK_FENCE_GATE,     // 金合欢栅栏门
  153: BlockType.OAK_FENCE_GATE,     // 深色橡木栅栏门
  154: BlockType.OAK_SLAB,           // 云杉木压力板（近似橡木台阶）
  155: BlockType.OAK_SLAB,           // 白桦木压力板
  156: BlockType.OAK_SLAB,           // 从林木压力板
  157: BlockType.OAK_SLAB,           // 金合欢压力板
  158: BlockType.OAK_SLAB,           // 深色橡木压力板
  159: BlockType.WOOD,               // 彩色床（近似木头）
  // ---- 160-169：带釉陶瓦 ----
  160: BlockType.TERRACOTTA,         // 带釉陶瓦（白色）
  161: BlockType.TERRACOTTA,         // 带釉陶瓦（橙色）
  162: BlockType.TERRACOTTA,         // 带釉陶瓦（品红）
  163: BlockType.TERRACOTTA,         // 带釉陶瓦（浅蓝）
  164: BlockType.TERRACOTTA,         // 带釉陶瓦（黄色）
  165: BlockType.TERRACOTTA,         // 带釉陶瓦（黄绿）
  166: BlockType.TERRACOTTA,         // 带釉陶瓦（粉色）
  167: BlockType.TERRACOTTA,         // 带釉陶瓦（灰色）
  168: BlockType.TERRACOTTA,         // 带釉陶瓦（浅灰）
  169: BlockType.TERRACOTTA,         // 带釉陶瓦（青色）
  // ---- 170-255：1.8-1.12 追加方块（只做加法：依据 Burger 1.12 权威ID表补充） ----
  171: BlockType.WHITE_WOOL,         // 地毯（近似羊毛）
  172: BlockType.TERRACOTTA,         // 硬化粘土（红陶）
  174: BlockType.WATER,              // 浮冰（近似水）
  175: BlockType.FLOWER,             // 双层植物（近似花）
  176: BlockType.WOOD,               // 站立横幅（近似木头）
  177: BlockType.WOOD,               // 墙上横幅（近似木头）
  182: BlockType.STONE_SLAB,         // 红砂岩台阶（近似石台阶）
  183: BlockType.OAK_FENCE_GATE,     // 云杉木栅栏门
  184: BlockType.OAK_FENCE_GATE,     // 白桦木栅栏门
  185: BlockType.OAK_FENCE_GATE,     // 丛林木栅栏门
  186: BlockType.OAK_FENCE_GATE,     // 深色橡木栅栏门
  187: BlockType.OAK_FENCE_GATE,     // 金合欢木栅栏门
  189: BlockType.OAK_FENCE,          // 白桦木栅栏
  190: BlockType.OAK_FENCE,         // 丛林木栅栏
  191: BlockType.SPRUCE_FENCE,       // 深色橡木栅栏（近似云杉栅栏）
  192: BlockType.OAK_FENCE,          // 金合欢木栅栏
  193: BlockType.DOOR,               // 云杉木活板门/门
  194: BlockType.DOOR,               // 白桦木门
  195: BlockType.DOOR,               // 丛林木门
  196: BlockType.DOOR,               // 金合欢门
  198: BlockType.FIRE,               // 末地烛（近似火焰，发光）
  199: BlockType.LEAVES,             // 紫颂植物（近似树叶）
  200: BlockType.FLOWER,             // 紫颂花（近似植物）
  201: BlockType.QUARTZ_BLOCK,      // 紫珀块（近似石英块）
  202: BlockType.QUARTZ_BLOCK,      // 紫珀柱（近似石英块）
  203: BlockType.STONE_STAIRS,       // 紫珀楼梯（近似石楼梯）
  204: BlockType.STONE_SLAB,         // 紫珀双层台阶（近似石台阶）
  205: BlockType.STONE_SLAB,         // 紫珀台阶
  207: BlockType.WHEAT,              // 甜菜根（近似作物）
  208: BlockType.PATH,               // 草径（路径）
  209: BlockType.AIR,                // 末地折跃门（无实体）
  212: BlockType.WATER,              // 霜冰（近似水）
  213: BlockType.NETHERRACK,         // 岩浆块（近似下界岩）
  214: BlockType.MOSS_BLOCK,         // 地狱疣块（近似苔藓块）
  215: BlockType.BRICK,              // 红色地狱砖（近似砖块）
  216: BlockType.BONE_BLOCK,         // 骨块
  217: BlockType.AIR,                // 结构空位（无实体）
  219: BlockType.CHEST,              // 白色潜影盒
  220: BlockType.CHEST,              // 橙色潜影盒
  221: BlockType.CHEST,              // 品红潜影盒
  222: BlockType.CHEST,              // 浅蓝潜影盒
  223: BlockType.CHEST,              // 黄色潜影盒
  224: BlockType.CHEST,              // 黄绿色潜影盒
  225: BlockType.CHEST,              // 粉色潜影盒
  226: BlockType.CHEST,              // 灰色潜影盒
  227: BlockType.CHEST,              // 银色潜影盒
  228: BlockType.CHEST,              // 青色潜影盒
  229: BlockType.CHEST,              // 紫色潜影盒
  230: BlockType.CHEST,              // 蓝色潜影盒
  231: BlockType.CHEST,              // 棕色潜影盒
  232: BlockType.CHEST,              // 绿色潜影盒
  233: BlockType.CHEST,              // 红色潜影盒
  234: BlockType.CHEST,              // 黑色潜影盒
  235: BlockType.TERRACOTTA,         // 白色带釉陶瓦
  236: BlockType.TERRACOTTA,         // 橙色带釉陶瓦
  237: BlockType.TERRACOTTA,         // 品红带釉陶瓦
  238: BlockType.TERRACOTTA,         // 浅蓝带釉陶瓦
  239: BlockType.TERRACOTTA,         // 黄色带釉陶瓦
  240: BlockType.TERRACOTTA,         // 黄绿色带釉陶瓦
  241: BlockType.TERRACOTTA,         // 粉色带釉陶瓦
  242: BlockType.TERRACOTTA,         // 灰色带釉陶瓦
  243: BlockType.TERRACOTTA,         // 银色带釉陶瓦
  244: BlockType.TERRACOTTA,         // 青色带釉陶瓦
  245: BlockType.TERRACOTTA,         // 紫色带釉陶瓦
  246: BlockType.TERRACOTTA,         // 蓝色带釉陶瓦
  247: BlockType.TERRACOTTA,         // 棕色带釉陶瓦
  248: BlockType.TERRACOTTA,         // 绿色带釉陶瓦
  249: BlockType.TERRACOTTA,         // 红色带釉陶瓦
  250: BlockType.TERRACOTTA,         // 黑色带釉陶瓦
  251: BlockType.WHITE_WOOL,         // 混凝土（近似羊毛）
  252: BlockType.SAND,               // 混凝土粉末（近似沙子）
  255: BlockType.AIR,                // 结构方块（编辑器用，无实体）
  // 注：170/173/178-181/188/197/206/210-211/218 等红石/技术方块未列出，
  //     mapBlockIdExtended 统一回退 BlockType.STONE（与原有行为一致）
};

/**
 * 扩展方块ID映射：优先查 EXTENDED_ID_MAP，找不到回退 STONE
 * @param {number} mcId - Minecraft 数字ID（Int8Array有符号，需 & 0xff 归一化到0-255）
 * @returns {number} 本地 BlockType
 */
export function mapBlockIdExtended(mcId) {
  const u = mcId & 0xff;
  return EXTENDED_ID_MAP[u] !== undefined ? EXTENDED_ID_MAP[u] : BlockType.STONE;
}

/**
 * 映射统计
 * @returns {{totalIds:number, stoneCount:number, nonStoneCount:number, airCount:number, distribution:Object.<string,number>}}
 */
export function getMappingStats() {
  const distribution = {};
  let stoneCount = 0, airCount = 0;
  for (const key of Object.keys(EXTENDED_ID_MAP)) {
    const bt = EXTENDED_ID_MAP[key];
    if (bt === BlockType.STONE) stoneCount++;
    if (bt === BlockType.AIR) airCount++;
    // 反查 BlockType 名字，便于阅读
    const name = Object.keys(BlockType).find((n) => BlockType[n] === bt) || ('BT_' + bt);
    distribution[name] = (distribution[name] || 0) + 1;
  }
  const totalIds = Object.keys(EXTENDED_ID_MAP).length;
  return {
    totalIds,
    stoneCount,
    airCount,
    nonStoneCount: totalIds - stoneCount,
    distribution,
  };
}
