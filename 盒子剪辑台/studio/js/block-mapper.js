/**
 * block-mapper.js
 * 独立的 Minecraft 方块映射算法模块。
 *
 * 设计目标：
 *   - 纯函数，零依赖（仅 import BlockType from './block-types.js?v=202612292140'），不依赖 three.js。
 *   - 同时支持旧版数字 ID（Minecraft 1.12 及以前，.schematic）与新版字符串 ID
 *     （Minecraft 1.13+，.schem / .litematic，形如 "minecraft:oak_stairs[facing=north]"）。
 *   - 精确映射优先：楼梯 / 台阶 / 栅栏 / 梯子 / 活板门 / 栅栏门 映射到阶段1新增的专用方块类型。
 *   - 未知方块按材质关键词回退分类，不再一律映射为 STONE。
 *
 * 该文件不修改 schematic-importer.js，也不被任何已有文件 import；
 * 后续由 schematic-importer 逐步迁移调用。
 */

import { BlockType } from './block-types.js?v=202612292140';

/* ============================================================
   1. 旧版数字 ID 映射表（Minecraft 1.12 及以前）
   ============================================================ */

/**
 * 数字 ID → BlockType。
 * 仅收录与建筑导入相关、且有明确对应关系的方块；其余走 mapMinecraftBlock 的兜底。
 * 参考：Minecraft 1.12 flattening 之前的方块 ID 表。
 */
export const NUMERIC_ID_MAP = {
  // 基础
  0: BlockType.AIR,
  1: BlockType.STONE,
  2: BlockType.GRASS,
  3: BlockType.DIRT,
  4: BlockType.COBBLESTONE,
  5: BlockType.OAK_PLANKS,          // planks（旧版单一ID，data值区分树种，统一按橡木处理）
  7: BlockType.BEDROCK,
  8: BlockType.WATER,               // flowing_water
  9: BlockType.WATER,               // water
  10: BlockType.FIRE,               // flowing_lava → 近似火
  11: BlockType.FIRE,               // lava
  12: BlockType.SAND,
  13: BlockType.GRAVEL,
  14: BlockType.STONE,              // gold_ore
  15: BlockType.STONE,              // iron_ore
  16: BlockType.STONE,              // coal_ore
  17: BlockType.WOOD,               // log（原木）
  18: BlockType.LEAVES,              // leaves
  20: BlockType.GLASS,               // glass
  24: BlockType.SAND,                // sandstone
  35: BlockType.WHITE_WOOL,          // wool（data值区分颜色，近似白羊毛）
  41: BlockType.IRON_BLOCK,          // gold_block 近似铁块
  42: BlockType.IRON_BLOCK,          // iron_block
  43: BlockType.PATH,                // double_stone_slab → 近似石板路
  44: BlockType.STONE_SLAB,          // stone_slab（含石/砂岩/木/圆石/砖/石砖/地狱砖/石英）
  45: BlockType.BRICK,               // brick_block
  46: BlockType.TNT,                 // tnt
  47: BlockType.BOOKSHELF,           // bookshelf
  48: BlockType.COBBLESTONE,         // mossy_cobblestone
  49: BlockType.OBSIDIAN,            // obsidian
  50: BlockType.FIRE,                // torch
  53: BlockType.OAK_STAIRS,          // oak_stairs ★
  54: BlockType.CHEST,               // chest
  56: BlockType.STONE,                // diamond_ore
  57: BlockType.DIAMOND_BLOCK,       // diamond_block
  58: BlockType.CRAFTING_TABLE,      // crafting_table
  59: BlockType.WHEAT,               // wheat
  60: BlockType.DIRT,                // farmland
  61: BlockType.FURNACE,             // furnace
  62: BlockType.FURNACE,             // lit_furnace
  64: BlockType.DOOR,                // oak_door
  65: BlockType.LADDER,              // ladder ★
  67: BlockType.STONE_STAIRS,        // cobblestone_stairs ★
  71: BlockType.DOOR,                // iron_door
  73: BlockType.STONE,               // redstone_ore
  74: BlockType.STONE,               // lit_redstone_ore
  78: BlockType.SAND,                // snow
  79: BlockType.GLASS,              // ice
  80: BlockType.SAND,                // snow_block
  82: BlockType.WHEAT,               // sugar_cane
  85: BlockType.OAK_FENCE,           // oak_fence ★
  87: BlockType.SAND,                // soul_sand
  88: BlockType.GLOWSTONE,           // glowstone
  96: BlockType.OAK_TRAPDOOR,        // oak_trapdoor（旧版96含木门/活板门，按活板门近似）
  98: BlockType.STONE_BRICKS,        // stone_bricks
  101: BlockType.GLASS,              // iron_bars
  102: BlockType.GLASS,              // glass_pane
  107: BlockType.OAK_FENCE_GATE,     // oak_fence_gate ★
  108: BlockType.BRICK_STAIRS,       // brick_stairs ★
  109: BlockType.STONE_STAIRS,       // stone_brick_stairs ★
  110: BlockType.DIRT,               // mycelium
  111: BlockType.FLOWER,             // lily_pad
  112: BlockType.BRICK,              // nether_brick
  113: BlockType.BRICK,              // nether_brick_fence → 近似砖
  114: BlockType.BRICK,              // nether_brick_stairs → 近似砖楼梯
  116: BlockType.FURNACE,            // enchantment_table → 近似熔炉
  121: BlockType.SAND,                // end_stone
  122: BlockType.GLOWSTONE,          // redstone_lamp → 近似荧石
  126: BlockType.OAK_SLAB,            // wooden_slab（橡木/云杉/白桦/丛林/金合欢/深色橡木）★
  128: BlockType.STONE_SLAB,          // stone_slab2（红砂岩台阶）★
  139: BlockType.STONE_BRICK_WALL,   // cobblestone_wall（含石砖墙/圆石墙等多种）★
  155: BlockType.QUARTZ_BLOCK,       // quartz_block
  156: BlockType.IRON_TRAPDOOR,      // iron_trapdoor ★
  159: BlockType.WHITE_WOOL,         // stained_hardened_clay → 近似羊毛
  166: BlockType.GLASS,              // iron_trapdoor 之后的 nether_fence → 近似
};

/* ============================================================
   2. 新版字符串 ID 精确映射表（Minecraft 1.13+）
   ============================================================ */

/**
 * 去掉 namespace 与 properties 后的小写方块名 → BlockType。
 * 这里只放"精确"条目：即能映射到阶段1新增专用类型的方块，
 * 以及少量关键基础方块。其余常见方块在下方的后缀规则中处理。
 */
export const STRING_ID_MAP = {
  // --- 空气 ---
  air: BlockType.AIR,
  cave_air: BlockType.AIR,
  void_air: BlockType.AIR,

  // --- 基础自然方块 ---
  stone: BlockType.STONE,
  cobblestone: BlockType.COBBLESTONE,
  stone_bricks: BlockType.STONE_BRICKS,
  mossy_stone_bricks: BlockType.MOSSY_STONE_BRICKS,
  cracked_stone_bricks: BlockType.STONE_BRICKS,
  chiseled_stone_bricks: BlockType.STONE_BRICKS,
  granite: BlockType.GRANITE,
  polished_granite: BlockType.GRANITE,
  diorite: BlockType.DIORITE,
  polished_diorite: BlockType.DIORITE,
  andesite: BlockType.ANDESITE,
  polished_andesite: BlockType.ANDESITE,
  bedrock: BlockType.STONE,
  obsidian: BlockType.OBSIDIAN,
  crying_obsidian: BlockType.OBSIDIAN,

  grass_block: BlockType.GRASS,
  grass: BlockType.GRASS,
  dirt: BlockType.DIRT,
  coarse_dirt: BlockType.DIRT,
  rooted_dirt: BlockType.DIRT,
  podzol: BlockType.DIRT,
  mycelium: BlockType.DIRT,
  farmland: BlockType.DIRT,
  grass_path: BlockType.PATH,
  dirt_path: BlockType.PATH,
  sand: BlockType.SAND,
  red_sand: BlockType.SAND,
  gravel: BlockType.GRAVEL,
  clay: BlockType.CLAY,

  // --- 木头/木板 ---
  oak_planks: BlockType.OAK_PLANKS,
  spruce_planks: BlockType.SPRUCE_PLANKS,
  birch_planks: BlockType.BIRCH_PLANKS,
  jungle_planks: BlockType.JUNGLE_PLANKS,
  acacia_planks: BlockType.ACACIA_PLANKS,
  dark_oak_planks: BlockType.DARK_OAK_PLANKS,
  mangrove_planks: BlockType.MANGROVE_PLANKS,
  cherry_planks: BlockType.CHERRY_PLANKS,
  bamboo_planks: BlockType.BAMBOO_PLANKS,
  crimson_planks: BlockType.CRIMSON_PLANKS,
  warped_planks: BlockType.WARPED_PLANKS,
  planks: BlockType.OAK_PLANKS,

  oak_log: BlockType.WOOD,
  spruce_log: BlockType.WOOD,
  birch_log: BlockType.WOOD,
  jungle_log: BlockType.WOOD,
  acacia_log: BlockType.WOOD,
  dark_oak_log: BlockType.WOOD,
  mangrove_log: BlockType.WOOD,
  cherry_log: BlockType.WOOD,
  crimson_stem: BlockType.WOOD,
  warped_stem: BlockType.WOOD,
  log: BlockType.WOOD,

  oak_leaves: BlockType.LEAVES,
  spruce_leaves: BlockType.LEAVES,
  birch_leaves: BlockType.LEAVES,
  jungle_leaves: BlockType.LEAVES,
  acacia_leaves: BlockType.LEAVES,
  dark_oak_leaves: BlockType.LEAVES,
  mangrove_leaves: BlockType.LEAVES,
  cherry_leaves: BlockType.LEAVES,
  leaves: BlockType.LEAVES,
  vine: BlockType.LEAVES,

  // --- 楼梯（阶段1新增类型）★ ---
  oak_stairs: BlockType.OAK_STAIRS,
  spruce_stairs: BlockType.SPRUCE_STAIRS,
  birch_stairs: BlockType.OAK_STAIRS,       // 其他木楼梯近似橡木
  jungle_stairs: BlockType.OAK_STAIRS,
  acacia_stairs: BlockType.OAK_STAIRS,
  dark_oak_stairs: BlockType.OAK_STAIRS,
  mangrove_stairs: BlockType.OAK_STAIRS,
  cherry_stairs: BlockType.OAK_STAIRS,
  crimson_stairs: BlockType.OAK_STAIRS,
  warped_stairs: BlockType.OAK_STAIRS,
  wooden_stairs: BlockType.OAK_STAIRS,
  stairs: BlockType.OAK_STAIRS,

  brick_stairs: BlockType.BRICK_STAIRS,
  stone_stairs: BlockType.STONE_STAIRS,
  cobblestone_stairs: BlockType.STONE_STAIRS,
  stone_brick_stairs: BlockType.STONE_STAIRS,
  mossy_stone_brick_stairs: BlockType.STONE_STAIRS,
  mossy_cobblestone_stairs: BlockType.STONE_STAIRS,
  andesite_stairs: BlockType.STONE_STAIRS,
  diorite_stairs: BlockType.STONE_STAIRS,
  granite_stairs: BlockType.STONE_STAIRS,
  polished_andesite_stairs: BlockType.STONE_STAIRS,
  polished_diorite_stairs: BlockType.STONE_STAIRS,
  polished_granite_stairs: BlockType.STONE_STAIRS,
  blackstone_stairs: BlockType.STONE_STAIRS,
  polished_blackstone_stairs: BlockType.STONE_STAIRS,
  polished_blackstone_brick_stairs: BlockType.STONE_STAIRS,
  deepslate_brick_stairs: BlockType.STONE_STAIRS,
  deepslate_tile_stairs: BlockType.STONE_STAIRS,
  cobbled_deepslate_stairs: BlockType.STONE_STAIRS,
  polished_deepslate_stairs: BlockType.STONE_STAIRS,
  end_stone_brick_stairs: BlockType.STONE_STAIRS,
  quartz_stairs: BlockType.STONE_STAIRS,
  smooth_quartz_stairs: BlockType.STONE_STAIRS,
  prismarine_stairs: BlockType.STONE_STAIRS,
  prismarine_brick_stairs: BlockType.STONE_STAIRS,
  dark_prismarine_stairs: BlockType.STONE_STAIRS,
  sandstone_stairs: BlockType.STONE_STAIRS,
  red_sandstone_stairs: BlockType.STONE_STAIRS,
  smooth_sandstone_stairs: BlockType.STONE_STAIRS,
  smooth_red_sandstone_stairs: BlockType.STONE_STAIRS,
  nether_brick_stairs: BlockType.BRICK_STAIRS,
  red_nether_brick_stairs: BlockType.BRICK_STAIRS,
  purpur_stairs: BlockType.BRICK_STAIRS,
  bamboo_mosaic_stairs: BlockType.OAK_STAIRS,

  // --- 台阶/半砖（阶段1新增类型）★ ---
  oak_slab: BlockType.OAK_SLAB,
  spruce_slab: BlockType.OAK_SLAB,
  birch_slab: BlockType.OAK_SLAB,
  jungle_slab: BlockType.OAK_SLAB,
  acacia_slab: BlockType.OAK_SLAB,
  dark_oak_slab: BlockType.OAK_SLAB,
  mangrove_slab: BlockType.OAK_SLAB,
  cherry_slab: BlockType.OAK_SLAB,
  crimson_slab: BlockType.OAK_SLAB,
  warped_slab: BlockType.OAK_SLAB,
  wooden_slab: BlockType.OAK_SLAB,
  slab: BlockType.OAK_SLAB,
  petrified_oak_slab: BlockType.OAK_SLAB,
  bamboo_mosaic_slab: BlockType.OAK_SLAB,

  stone_slab: BlockType.STONE_SLAB,
  cobblestone_slab: BlockType.STONE_SLAB,
  stone_brick_slab: BlockType.STONE_SLAB,
  mossy_stone_brick_slab: BlockType.STONE_SLAB,
  mossy_cobblestone_slab: BlockType.STONE_SLAB,
  andesite_slab: BlockType.STONE_SLAB,
  diorite_slab: BlockType.STONE_SLAB,
  granite_slab: BlockType.STONE_SLAB,
  polished_andesite_slab: BlockType.STONE_SLAB,
  polished_diorite_slab: BlockType.STONE_SLAB,
  polished_granite_slab: BlockType.STONE_SLAB,
  blackstone_slab: BlockType.STONE_SLAB,
  polished_blackstone_slab: BlockType.STONE_SLAB,
  polished_blackstone_brick_slab: BlockType.STONE_SLAB,
  deepslate_brick_slab: BlockType.STONE_SLAB,
  deepslate_tile_slab: BlockType.STONE_SLAB,
  cobbled_deepslate_slab: BlockType.STONE_SLAB,
  polished_deepslate_slab: BlockType.STONE_SLAB,
  end_stone_brick_slab: BlockType.STONE_SLAB,
  quartz_slab: BlockType.STONE_SLAB,
  smooth_quartz_slab: BlockType.STONE_SLAB,
  prismarine_slab: BlockType.STONE_SLAB,
  prismarine_brick_slab: BlockType.STONE_SLAB,
  dark_prismarine_slab: BlockType.STONE_SLAB,
  sandstone_slab: BlockType.STONE_SLAB,
  red_sandstone_slab: BlockType.STONE_SLAB,
    smooth_sandstone_slab: BlockType.STONE_SLAB,
  smooth_red_sandstone_slab: BlockType.STONE_SLAB,
  cut_sandstone_slab: BlockType.STONE_SLAB,
  cut_red_sandstone_slab: BlockType.STONE_SLAB,

  brick_slab: BlockType.BRICK_SLAB,
  nether_brick_slab: BlockType.BRICK_SLAB,
  red_nether_brick_slab: BlockType.BRICK_SLAB,
  purpur_slab: BlockType.BRICK_SLAB,

  // --- 栅栏/墙（阶段1新增类型）★ ---
  oak_fence: BlockType.OAK_FENCE,
  spruce_fence: BlockType.SPRUCE_FENCE,
  birch_fence: BlockType.OAK_FENCE,
  jungle_fence: BlockType.OAK_FENCE,
  acacia_fence: BlockType.OAK_FENCE,
  dark_oak_fence: BlockType.OAK_FENCE,
  mangrove_fence: BlockType.OAK_FENCE,
  cherry_fence: BlockType.OAK_FENCE,
  crimson_fence: BlockType.OAK_FENCE,
  warped_fence: BlockType.OAK_FENCE,
  fence: BlockType.OAK_FENCE,
  nether_brick_fence: BlockType.STONE_BRICK_WALL,

  stone_brick_wall: BlockType.STONE_BRICK_WALL,
  cobblestone_wall: BlockType.STONE_BRICK_WALL,
  mossy_cobblestone_wall: BlockType.STONE_BRICK_WALL,
  mossy_stone_brick_wall: BlockType.STONE_BRICK_WALL,
  granite_wall: BlockType.STONE_BRICK_WALL,
  diorite_wall: BlockType.STONE_BRICK_WALL,
  andesite_wall: BlockType.STONE_BRICK_WALL,
  sandstone_wall: BlockType.STONE_BRICK_WALL,
  red_sandstone_wall: BlockType.STONE_BRICK_WALL,
  nether_brick_wall: BlockType.STONE_BRICK_WALL,
  red_nether_brick_wall: BlockType.STONE_BRICK_WALL,
  end_stone_brick_wall: BlockType.STONE_BRICK_WALL,
  prismarine_wall: BlockType.STONE_BRICK_WALL,
  blackstone_wall: BlockType.STONE_BRICK_WALL,
  polished_blackstone_wall: BlockType.STONE_BRICK_WALL,
  polished_blackstone_brick_wall: BlockType.STONE_BRICK_WALL,
  cobbled_deepslate_wall: BlockType.STONE_BRICK_WALL,
  polished_deepslate_wall: BlockType.STONE_BRICK_WALL,
  deepslate_brick_wall: BlockType.STONE_BRICK_WALL,
  deepslate_tile_wall: BlockType.STONE_BRICK_WALL,

  // --- 梯子 ★ ---
  ladder: BlockType.LADDER,
  scaffolding: BlockType.LADDER,

  // --- 活板门（阶段1新增类型）★ ---
  oak_trapdoor: BlockType.OAK_TRAPDOOR,
  spruce_trapdoor: BlockType.OAK_TRAPDOOR,
  birch_trapdoor: BlockType.OAK_TRAPDOOR,
  jungle_trapdoor: BlockType.OAK_TRAPDOOR,
  acacia_trapdoor: BlockType.OAK_TRAPDOOR,
  dark_oak_trapdoor: BlockType.OAK_TRAPDOOR,
  mangrove_trapdoor: BlockType.OAK_TRAPDOOR,
  cherry_trapdoor: BlockType.OAK_TRAPDOOR,
  crimson_trapdoor: BlockType.OAK_TRAPDOOR,
  warped_trapdoor: BlockType.OAK_TRAPDOOR,
  trapdoor: BlockType.OAK_TRAPDOOR,
  iron_trapdoor: BlockType.IRON_TRAPDOOR,

  // --- 栅栏门（阶段1新增类型）★ ---
  oak_fence_gate: BlockType.OAK_FENCE_GATE,
  spruce_fence_gate: BlockType.OAK_FENCE_GATE,
  birch_fence_gate: BlockType.OAK_FENCE_GATE,
  jungle_fence_gate: BlockType.OAK_FENCE_GATE,
  acacia_fence_gate: BlockType.OAK_FENCE_GATE,
  dark_oak_fence_gate: BlockType.OAK_FENCE_GATE,
  mangrove_fence_gate: BlockType.OAK_FENCE_GATE,
  cherry_fence_gate: BlockType.OAK_FENCE_GATE,
  crimson_fence_gate: BlockType.OAK_FENCE_GATE,
  warped_fence_gate: BlockType.OAK_FENCE_GATE,
  fence_gate: BlockType.OAK_FENCE_GATE,

  // --- 门 ---
  oak_door: BlockType.DOOR,
  spruce_door: BlockType.DOOR,
  birch_door: BlockType.DOOR,
  jungle_door: BlockType.DOOR,
  acacia_door: BlockType.DOOR,
  dark_oak_door: BlockType.DOOR,
  mangrove_door: BlockType.DOOR,
  cherry_door: BlockType.DOOR,
  crimson_door: BlockType.DOOR,
  warped_door: BlockType.DOOR,
  wooden_door: BlockType.DOOR,
  door: BlockType.DOOR,
  iron_door: BlockType.DOOR,

  // --- 玻璃 ---
  glass: BlockType.GLASS,
  glass_pane: BlockType.GLASS,
  tinted_glass: BlockType.GLASS,
  white_stained_glass: BlockType.GLASS,
  orange_stained_glass: BlockType.GLASS,
  magenta_stained_glass: BlockType.GLASS,
  light_blue_stained_glass: BlockType.GLASS,
  yellow_stained_glass: BlockType.GLASS,
  lime_stained_glass: BlockType.GLASS,
  pink_stained_glass: BlockType.GLASS,
  gray_stained_glass: BlockType.GLASS,
  light_gray_stained_glass: BlockType.GLASS,
  cyan_stained_glass: BlockType.GLASS,
  purple_stained_glass: BlockType.GLASS,
  blue_stained_glass: BlockType.GLASS,
  brown_stained_glass: BlockType.GLASS,
  green_stained_glass: BlockType.GLASS,
  red_stained_glass: BlockType.GLASS,
  black_stained_glass: BlockType.GLASS,
  iron_bars: BlockType.GLASS,

  // --- 砖块/建筑材料 ---
  bricks: BlockType.BRICK,
  brick_block: BlockType.BRICK,
  nether_bricks: BlockType.BRICK,
  red_nether_bricks: BlockType.BRICK,
  terracotta: BlockType.TERRACOTTA,
  sandstone: BlockType.SAND,
  red_sandstone: BlockType.SAND,
  smooth_sandstone: BlockType.SAND,
  smooth_red_sandstone: BlockType.SAND,
  chiseled_sandstone: BlockType.SAND,
  chiseled_red_sandstone: BlockType.SAND,
  cut_sandstone: BlockType.SAND,
  cut_red_sandstone: BlockType.SAND,
  quartz_block: BlockType.QUARTZ_BLOCK,
  prismarine: BlockType.PRISMARINE,
  prismarine_bricks: BlockType.PRISMARINE,
  dark_prismarine: BlockType.PRISMARINE,
  purpur_block: BlockType.BRICK,
  purpur_pillar: BlockType.BRICK,
  mud_bricks: BlockType.BRICK,

  // --- 矿物块 ---
  iron_block: BlockType.IRON_BLOCK,
  gold_block: BlockType.GOLD_BLOCK,
  diamond_block: BlockType.DIAMOND_BLOCK,
  emerald_block: BlockType.EMERALD_BLOCK,
  lapis_block: BlockType.LAPIS_BLOCK,
  redstone_block: BlockType.REDSTONE_BLOCK,
  coal_block: BlockType.COAL_BLOCK,
  copper_block: BlockType.COPPER_BLOCK,
  amethyst_block: BlockType.AMETHYST_BLOCK,

  // --- 光/火 ---
  glowstone: BlockType.GLOWSTONE,
  sea_lantern: BlockType.GLOWSTONE,
  shroomlight: BlockType.GLOWSTONE,
  jack_o_lantern: BlockType.GLOWSTONE,
  lantern: BlockType.GLOWSTONE,
  soul_lantern: BlockType.GLOWSTONE,
  redstone_lamp: BlockType.GLOWSTONE,
  torch: BlockType.FIRE,
  wall_torch: BlockType.FIRE,
  soul_torch: BlockType.FIRE,
  soul_wall_torch: BlockType.FIRE,
  fire: BlockType.FIRE,
  soul_fire: BlockType.FIRE,
  lava: BlockType.FIRE,
  flowing_lava: BlockType.FIRE,
  magma_block: BlockType.FIRE,
  campfire: BlockType.FIRE,
  soul_campfire: BlockType.FIRE,

  // --- 水 ---
  water: BlockType.WATER,
  flowing_water: BlockType.WATER,
  ice: BlockType.WATER,
  packed_ice: BlockType.WATER,
  blue_ice: BlockType.WATER,
  frosted_ice: BlockType.WATER,

  // --- 羊毛 ---
  white_wool: BlockType.WHITE_WOOL,
  orange_wool: BlockType.BRICK,
  magenta_wool: BlockType.BRICK,
  light_blue_wool: BlockType.BLUE_WOOL,
  yellow_wool: BlockType.YELLOW_WOOL,
  lime_wool: BlockType.GREEN_WOOL,
  pink_wool: BlockType.BRICK,
  gray_wool: BlockType.BLACK_WOOL,
  light_gray_wool: BlockType.WHITE_WOOL,
  cyan_wool: BlockType.BRICK,
  purple_wool: BlockType.BRICK,
  blue_wool: BlockType.BLUE_WOOL,
  brown_wool: BlockType.BRICK,
  green_wool: BlockType.GREEN_WOOL,
  red_wool: BlockType.RED_WOOL,
  black_wool: BlockType.BLACK_WOOL,
  wool: BlockType.WHITE_WOOL,

  // --- 自然/特殊 ---
  netherrack: BlockType.NETHERRACK,
  end_stone: BlockType.END_STONE,
  end_stone_bricks: BlockType.END_STONE,
  soul_sand: BlockType.SOUL_SAND,
  soul_soil: BlockType.SOUL_SAND,
  moss_block: BlockType.MOSS_BLOCK,
  sponge: BlockType.SPONGE,
  wet_sponge: BlockType.SPONGE,
  tnt: BlockType.TNT,
  crafting_table: BlockType.CRAFTING_TABLE,
  bookshelf: BlockType.BOOKSHELF,
  chest: BlockType.CHEST,
  trapped_chest: BlockType.CHEST,
  furnace: BlockType.FURNACE,
  smoker: BlockType.FURNACE,
  blast_furnace: BlockType.FURNACE,
  bone_block: BlockType.BONE_BLOCK,
  deepslate: BlockType.DEEPSLATE,
  cobbled_deepslate: BlockType.DEEPSLATE,
  polished_deepslate: BlockType.DEEPSLATE,
  deepslate_bricks: BlockType.DEEPSLATE_BRICKS,
  deepslate_tiles: BlockType.DEEPSLATE_BRICKS,
  blackstone: BlockType.BLACKSTONE,
  polished_blackstone: BlockType.BLACKSTONE,
  basalt: BlockType.BASALT,
  calcite: BlockType.CALCITE,
  tuff: BlockType.TUFF,

  // --- 植物/作物（近似） ---
  wheat: BlockType.WHEAT,
  crops: BlockType.WHEAT,
  carrots: BlockType.WHEAT,
  potatoes: BlockType.WHEAT,
  beetroots: BlockType.WHEAT,
  sugar_cane: BlockType.WHEAT,
  reeds: BlockType.WHEAT,
  dandelion: BlockType.FLOWER,
  poppy: BlockType.FLOWER,
  blue_orchid: BlockType.FLOWER,
  allium: BlockType.FLOWER,
  azure_bluet: BlockType.FLOWER,
  red_tulip: BlockType.FLOWER,
  orange_tulip: BlockType.FLOWER,
  white_tulip: BlockType.FLOWER,
  pink_tulip: BlockType.FLOWER,
  oxeye_daisy: BlockType.FLOWER,
  cornflower: BlockType.FLOWER,
  lily_of_the_valley: BlockType.FLOWER,
  wither_rose: BlockType.FLOWER,
  sunflower: BlockType.FLOWER,
  lilac: BlockType.FLOWER,
  rose_bush: BlockType.FLOWER,
  peony: BlockType.FLOWER,
  flower: BlockType.FLOWER,
  tall_grass: BlockType.GRASS,
  fern: BlockType.GRASS,
  large_fern: BlockType.GRASS,
  dead_bush: BlockType.GRASS,
  cactus: BlockType.GRASS,
  bamboo: BlockType.WOOD,
};

/* ============================================================
   3. 未知方块回退：按材质关键词分类
   ============================================================ */

/**
 * 回退规则按顺序匹配，命中即返回。
 * 顺序很重要：更"具体"的关键词排在前面。
 * 注意：任务规格要求"名字含 XX"，即子串匹配，而非后缀匹配。
 * @param {string} name - 已规范化的小写方块名（无namespace/properties）
 * @returns {number|null} 命中的 BlockType，未命中返回 null
 */
function fallbackByMaterial(name) {
  // 光/火/萤石类（含 glow 要优先于 stone，避免 glowstone 被 stone 规则吞掉——
  // 但 glowstone 已在精确表中，这里主要兜底 torch/lantern 等新词）
  if (/fire|torch|lantern|glow|shroomlight|jack_o_lantern|sea_lantern/.test(name)) {
    return BlockType.GLOWSTONE;
  }

  // 水/冰/熔岩
  if (/water|lava|ice|snow/.test(name)) {
    if (/lava/.test(name)) return BlockType.FIRE;
    return BlockType.WATER;
  }

  // 羊毛/地毯/混凝土/陶瓦 → BRICK（近似材质）
  if (/wool|carpet|concrete|terracotta/.test(name)) {
    return BlockType.BRICK;
  }

  // 植物/树叶/藤蔓/作物/树苗/花（子串匹配 leaf/vine/plant/crop/sapling/flower）
  if (/leaf|vine|plant|crop|sapling|flower|tulip|daisy|orchid|allium|cornflower|rose|bush|fern|cactus|kelp|seagrass/.test(name)) {
    if (/leaf|vine/.test(name)) return BlockType.LEAVES;
    return BlockType.FLOWER;
  }

  // 泥土/草/沙砾/沙子/粘土/耕地
  if (/dirt|grass|podzol|mycelium|farmland|gravel|sand|clay|silt|mud/.test(name)) {
    if (/sand|gravel/.test(name)) return BlockType.SAND;
    return BlockType.DIRT;
  }

  // 木头/原木/木板/栅栏/木材
  if (/wood|log|plank|timber|stem|hyphae|fence|bamboo|mushroom_stem/.test(name)) {
    return BlockType.OAK_PLANKS;
  }

  // 石头/圆石/岩石/矿石/矿物
  if (/stone|cobble|rock|ore|mineral|granite|diorite|andesite|basalt|blackstone|deepslate|quartz|prismarine|sandstone|limestone/.test(name)) {
    return BlockType.STONE;
  }

  return null; // 完全无法识别 → 最后兜底 STONE
}

/* ============================================================
   4. 主映射函数
   ============================================================ */

/**
 * 将 Minecraft 方块标识映射为本引擎 BlockType 数字值。
 *
 * @param {number|string} input
 *   - 数字：旧版 .schematic 的方块 ID（Minecraft 1.12 及以前）
 *   - 字符串：新版 "minecraft:oak_stairs" 或 "oak_stairs[facing=north]"
 * @returns {number} BlockType 枚举值
 */
export function mapMinecraftBlock(input) {
  // 情况1：数字 ID（旧版 schematic）
  if (typeof input === 'number' && Number.isFinite(input)) {
    const id = input & 0xff;
    if (id === 0) return BlockType.AIR;
    if (NUMERIC_ID_MAP[id] !== undefined) return NUMERIC_ID_MAP[id];
    // 数字 ID 未知 → 兜底 STONE
    return BlockType.STONE;
  }

  // 情况2：字符串 ID（新版 schem/litematic）
  if (typeof input === 'string') {
    if (!input) return BlockType.STONE;

    // 去掉 namespace（"minecraft:"）
    let name = input;
    const colonIdx = name.indexOf(':');
    if (colonIdx >= 0) name = name.substring(colonIdx + 1);

    // 去掉 properties（"[facing=north,half=bottom]"）
    const bracketIdx = name.indexOf('[');
    if (bracketIdx >= 0) name = name.substring(0, bracketIdx);

    name = name.trim().toLowerCase();
    if (!name) return BlockType.STONE;

    // 空气
    if (name === 'air' || name === 'cave_air' || name === 'void_air') return BlockType.AIR;

    // 精确映射
    if (STRING_ID_MAP[name] !== undefined) return STRING_ID_MAP[name];

    // 后缀规则：处理带 properties 已剥离后仍未命中的常见后缀
    // （如 *_stairs / *_slab / *_fence / *_wall / *_trapdoor / *_fence_gate / *_door）
    // 这些在 STRING_ID_MAP 中已逐条收录，这里仅做一层保险，避免漏网。
    const suffixType = matchBySuffix(name);
    if (suffixType !== null) return suffixType;

    // 材质关键词回退
    const fb = fallbackByMaterial(name);
    if (fb !== null) return fb;

    // 最后兜底
    return BlockType.STONE;
  }

  // 其他类型（null/undefined/对象等）→ 兜底
  return BlockType.STONE;
}

/**
 * 后缀规则：对未在 STRING_ID_MAP 中精确列出的方块名做后缀推断。
 * 例如未来新增的 "mangrove_trapdoor" 漏写时，仍能按 *_trapdoor → OAK_TRAPDOOR。
 * @param {string} name - 已规范化小写名
 * @returns {number|null}
 */
function matchBySuffix(name) {
  // 活板门
  if (name === 'iron_trapdoor') return BlockType.IRON_TRAPDOOR;
  if (/_trapdoor$/.test(name)) return BlockType.OAK_TRAPDOOR;

  // 栅栏门
  if (/_fence_gate$/.test(name)) return BlockType.OAK_FENCE_GATE;

  // 木栅栏（spruce 单独识别）
  if (name === 'spruce_fence') return BlockType.SPRUCE_FENCE;
  if (/_fence$/.test(name)) return BlockType.OAK_FENCE;

  // 石墙
  if (/_wall$/.test(name)) return BlockType.STONE_BRICK_WALL;

  // 梯子
  if (name === 'ladder') return BlockType.LADDER;

  // 楼梯：按材质分
  if (/_stairs$/.test(name)) {
    if (/^spruce_/.test(name)) return BlockType.SPRUCE_STAIRS;
    if (/^(brick|nether_brick|red_nether_brick|purpur)_/.test(name)) return BlockType.BRICK_STAIRS;
    if (/^oak_/.test(name)) return BlockType.OAK_STAIRS;
    // 其他（stone/cobblestone/andesite/...）→ 石楼梯
    return BlockType.STONE_STAIRS;
  }

  // 台阶：按材质分
  if (/_slab$/.test(name)) {
    if (/^(brick|nether_brick|red_nether_brick|purpur)_/.test(name)) return BlockType.BRICK_SLAB;
    if (/^oak_/.test(name)) return BlockType.OAK_SLAB;
    // 其他木台阶近似橡木
    if (/(spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|crimson|warped|wooden)_/.test(name)) return BlockType.OAK_SLAB;
    return BlockType.STONE_SLAB;
  }

  // 门
  if (/_door$/.test(name)) return BlockType.DOOR;

  // 玻璃
  if (/glass/.test(name)) return BlockType.GLASS;

  // 木板
  if (/_planks$/.test(name)) return BlockType.OAK_PLANKS;

  return null;
}

/* ============================================================
   5. 朝向信息提取（mapBlockWithOrientation）
   ============================================================ */

/**
 * 对于楼梯/台阶/门/栅栏门等有朝向的方块，从旧版 data 字节中提取朝向。
 *
 * Minecraft 1.12 data 字节约定（常见）：
 *   - 楼梯（53/67/108/109 等）：低 2 位 = 朝向
 *       0=east, 1=west, 2=south, 3=north；bit 2(=4) = 倒置(upside-down)
 *   - 栅栏门（107）：低 2 位 = 朝向
 *       0=south, 1=west, 2=north, 3=east
 *   - 门（64/71）：低 2 位 = 朝向
 *       0=south, 1=west, 2=north, 3=east
 *   - 台阶（44/126/128）：bit 3(=8) = 上半 slab；低 3 位 = 材质
 *   - 梯子（65）：低 2 位 = 贴附方向
 *       2=north, 3=south, 4=west, 5=east
 *
 * @param {number|string} input - 方块标识（同 mapMinecraftBlock）
 * @param {number} dataValue - 旧版 schematic 的 data 字节（0-15）
 * @returns {{type:number, orientation:string|null}}
 */
export function mapBlockWithOrientation(input, dataValue = 0) {
  const type = mapMinecraftBlock(input);
  const data = dataValue & 0x0f;

  let orientation = null;

  // 仅对有朝向意义的方块解析 data
  switch (type) {
    case BlockType.OAK_STAIRS:
    case BlockType.SPRUCE_STAIRS:
    case BlockType.BRICK_STAIRS:
    case BlockType.STONE_STAIRS: {
      // 楼梯：0=east, 1=west, 2=south, 3=north
      const f = data & 0x03;
      orientation = ['east', 'west', 'south', 'north'][f] || null;
      break;
    }
    case BlockType.OAK_FENCE_GATE: {
      // 栅栏门：0=south, 1=west, 2=north, 3=east
      const f = data & 0x03;
      orientation = ['south', 'west', 'north', 'east'][f] || null;
      break;
    }
    case BlockType.DOOR: {
      // 门：0=south, 1=west, 2=north, 3=east
      const f = data & 0x03;
      orientation = ['south', 'west', 'north', 'east'][f] || null;
      break;
    }
    case BlockType.LADDER: {
      // 梯子：2=north, 3=south, 4=west, 5=east
      const f = data & 0x07;
      if (f === 2) orientation = 'north';
      else if (f === 3) orientation = 'south';
      else if (f === 4) orientation = 'west';
      else if (f === 5) orientation = 'east';
      break;
    }
    case BlockType.OAK_SLAB:
    case BlockType.STONE_SLAB:
    case BlockType.BRICK_SLAB: {
      // 台阶：bit3(=8) = 上半
      orientation = (data & 0x08) ? 'up' : 'down';
      break;
    }
    default:
      orientation = null;
  }

  return { type, orientation };
}

/* ============================================================
   6. getBlockColor：返回本引擎方块类型的代表色 RGB
   ============================================================ */

/**
 * BlockType → {r,g,b}（0-255）。
 * 颜色参考 falcraft BlockMapper.java 的 LAB 调色板思路，按材质给近似色。
 * @param {number} type - BlockType 枚举值
 * @returns {{r:number, g:number, b:number}}
 */
export function getBlockColor(type) {
  // 默认：中灰
  const DEFAULT = { r: 128, g: 128, b: 128 };

  const COLOR_TABLE = {
    // 基础
    [BlockType.AIR]: { r: 0, g: 0, b: 0 },
    [BlockType.GRASS]: { r: 95, g: 159, b: 53 },
    [BlockType.DIRT]: { r: 134, g: 96, b: 67 },
    [BlockType.STONE]: { r: 128, g: 128, b: 128 },
    [BlockType.SAND]: { r: 219, g: 210, b: 159 },
    [BlockType.WOOD]: { r: 102, g: 81, b: 50 },
    [BlockType.LEAVES]: { r: 60, g: 120, b: 40 },
    [BlockType.WATER]: { r: 50, g: 80, b: 200 },
    [BlockType.COZE_CYAN]: { r: 0, g: 188, b: 212 },
    [BlockType.BRICK]: { r: 150, g: 80, b: 60 },
    [BlockType.ROOF]: { r: 120, g: 60, b: 50 },
    [BlockType.WINDOW]: { r: 180, g: 210, b: 220 },
    [BlockType.DOOR]: { r: 150, g: 100, b: 60 },
    [BlockType.FIRE]: { r: 255, g: 100, b: 0 },
    [BlockType.FLOWER]: { r: 255, g: 100, b: 150 },
    [BlockType.WHEAT]: { r: 220, g: 200, b: 80 },
    [BlockType.PATH]: { r: 160, g: 130, b: 90 },
    [BlockType.TENT]: { r: 200, g: 180, b: 140 },

    // 石头类
    [BlockType.COBBLESTONE]: { r: 127, g: 127, b: 127 },
    [BlockType.STONE_BRICKS]: { r: 122, g: 122, b: 122 },
    [BlockType.MOSSY_COBBLESTONE]: { r: 90, g: 110, b: 80 },
    [BlockType.MOSSY_STONE_BRICKS]: { r: 95, g: 115, b: 85 },
    [BlockType.DEEPSLATE]: { r: 79, g: 79, b: 81 },
    [BlockType.DEEPSLATE_BRICKS]: { r: 67, g: 67, b: 67 },
    [BlockType.BLACKSTONE]: { r: 42, g: 35, b: 51 },
    [BlockType.BASALT]: { r: 70, g: 65, b: 68 },
    [BlockType.ANDESITE]: { r: 135, g: 135, b: 135 },
    [BlockType.DIORITE]: { r: 228, g: 228, b: 228 },
    [BlockType.GRANITE]: { r: 154, g: 110, b: 83 },
    [BlockType.CALCITE]: { r: 227, g: 228, b: 220 },
    [BlockType.TUFF]: { r: 108, g: 108, b: 102 },

    // 木板
    [BlockType.OAK_PLANKS]: { r: 177, g: 137, b: 98 },
    [BlockType.SPRUCE_PLANKS]: { r: 115, g: 86, b: 58 },
    [BlockType.BIRCH_PLANKS]: { r: 210, g: 188, b: 124 },
    [BlockType.JUNGLE_PLANKS]: { r: 184, g: 136, b: 86 },
    [BlockType.ACACIA_PLANKS]: { r: 176, g: 94, b: 60 },
    [BlockType.DARK_OAK_PLANKS]: { r: 68, g: 51, b: 28 },
    [BlockType.MANGROVE_PLANKS]: { r: 119, g: 54, b: 54 },
    [BlockType.CHERRY_PLANKS]: { r: 228, g: 180, b: 168 },
    [BlockType.BAMBOO_PLANKS]: { r: 200, g: 180, b: 100 },
    [BlockType.CRIMSON_PLANKS]: { r: 108, g: 58, b: 74 },
    [BlockType.WARPED_PLANKS]: { r: 43, g: 109, b: 100 },

    // 建筑类
    [BlockType.GLASS]: { r: 180, g: 210, b: 220 },
    [BlockType.OBSIDIAN]: { r: 20, g: 15, b: 35 },
    [BlockType.CRAFTING_TABLE]: { r: 150, g: 110, b: 70 },
    [BlockType.BOOKSHELF]: { r: 180, g: 140, b: 90 },
    [BlockType.TNT]: { r: 200, g: 50, b: 50 },
    [BlockType.FURNACE]: { r: 110, g: 110, b: 110 },
    [BlockType.CHEST]: { r: 160, g: 120, b: 70 },
    [BlockType.QUARTZ_BLOCK]: { r: 232, g: 229, b: 221 },
    [BlockType.PRISMARINE]: { r: 99, g: 162, b: 147 },
    [BlockType.TERRACOTTA]: { r: 152, g: 98, b: 78 },
    [BlockType.MUD_BRICKS]: { r: 139, g: 107, b: 77 },
    [BlockType.BONE_BLOCK]: { r: 227, g: 220, b: 198 },
    [BlockType.SPONGE]: { r: 200, g: 190, b: 80 },

    // 矿物块
    [BlockType.IRON_BLOCK]: { r: 220, g: 220, b: 220 },
    [BlockType.GOLD_BLOCK]: { r: 245, g: 200, b: 60 },
    [BlockType.DIAMOND_BLOCK]: { r: 90, g: 220, b: 210 },
    [BlockType.EMERALD_BLOCK]: { r: 60, g: 200, b: 100 },
    [BlockType.LAPIS_BLOCK]: { r: 50, g: 80, b: 180 },
    [BlockType.REDSTONE_BLOCK]: { r: 200, g: 30, b: 30 },
    [BlockType.COAL_BLOCK]: { r: 26, g: 25, b: 25 },
    [BlockType.COPPER_BLOCK]: { r: 192, g: 106, b: 77 },
    [BlockType.AMETHYST_BLOCK]: { r: 139, g: 106, b: 166 },
    [BlockType.GLOWSTONE]: { r: 220, g: 190, b: 120 },

    // 羊毛
    [BlockType.WHITE_WOOL]: { r: 233, g: 236, b: 236 },
    [BlockType.RED_WOOL]: { r: 161, g: 39, b: 34 },
    [BlockType.BLUE_WOOL]: { r: 53, g: 58, b: 158 },
    [BlockType.GREEN_WOOL]: { r: 84, g: 109, b: 27 },
    [BlockType.YELLOW_WOOL]: { r: 248, g: 198, b: 39 },
    [BlockType.BLACK_WOOL]: { r: 20, g: 21, b: 25 },

    // 自然/特殊
    [BlockType.GRAVEL]: { r: 130, g: 130, b: 130 },
    [BlockType.CLAY]: { r: 150, g: 160, b: 180 },
    [BlockType.NETHERRACK]: { r: 109, g: 54, b: 54 },
    [BlockType.END_STONE]: { r: 219, g: 220, b: 166 },
    [BlockType.SOUL_SAND]: { r: 80, g: 65, b: 50 },
    [BlockType.MOSS_BLOCK]: { r: 79, g: 102, b: 51 },

    // === 阶段1新增：楼梯/台阶/栅栏/墙/梯子/活板门/栅栏门 ===
    [BlockType.OAK_STAIRS]: { r: 180, g: 140, b: 90 },
    [BlockType.SPRUCE_STAIRS]: { r: 115, g: 86, b: 58 },
    [BlockType.BRICK_STAIRS]: { r: 150, g: 80, b: 60 },
    [BlockType.STONE_STAIRS]: { r: 130, g: 130, b: 130 },
    [BlockType.OAK_SLAB]: { r: 180, g: 140, b: 90 },
    [BlockType.STONE_SLAB]: { r: 130, g: 130, b: 130 },
    [BlockType.BRICK_SLAB]: { r: 150, g: 80, b: 60 },
    [BlockType.OAK_FENCE]: { r: 180, g: 140, b: 90 },
    [BlockType.SPRUCE_FENCE]: { r: 115, g: 86, b: 58 },
    [BlockType.STONE_BRICK_WALL]: { r: 130, g: 130, b: 130 },
    [BlockType.LADDER]: { r: 180, g: 140, b: 90 },
    [BlockType.OAK_TRAPDOOR]: { r: 180, g: 140, b: 90 },
    [BlockType.IRON_TRAPDOOR]: { r: 180, g: 180, b: 190 },
    [BlockType.OAK_FENCE_GATE]: { r: 180, g: 140, b: 90 },
  };

  return COLOR_TABLE[type] || DEFAULT;
}
