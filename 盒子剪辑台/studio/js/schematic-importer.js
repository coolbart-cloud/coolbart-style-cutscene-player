/**
 * Minecraft .schematic 蓝图导入器
 * 功能：方块ID映射 + .schematic解析 + 写入World
 * 依赖：nbt-parser.js, voxel.js
 */
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612292140';
import { parseNBT } from './nbt-parser.js?v=202612292140';
import { mapMinecraftBlock, mapBlockWithOrientation } from './block-mapper.js?v=202612292140';
// P2架构改造：扩展方块ID映射（算法外置到 schematic-block-map.js），只做加法
import { mapBlockIdExtended, getMappingStats } from './schematic-block-map.js?v=202612292140';
import { applyWorldBatch } from './world-batch.js?v=202612292140';

/* ============================================
   方块ID映射表（Minecraft 1.12 数字ID → 本引擎18种）
   ============================================ */
const ID_MAP = {
  0:BlockType.AIR, 1:BlockType.STONE, 2:BlockType.GRASS, 3:BlockType.DIRT,
  4:BlockType.STONE, 5:BlockType.WOOD, 6:BlockType.LEAVES, 7:BlockType.STONE,
  8:BlockType.WATER, 9:BlockType.WATER, 10:BlockType.FIRE, 11:BlockType.FIRE,
  12:BlockType.SAND, 13:BlockType.STONE, 14:BlockType.STONE, 15:BlockType.STONE,
  16:BlockType.STONE, 17:BlockType.WOOD, 18:BlockType.LEAVES, 19:BlockType.STONE,
  20:BlockType.WINDOW, 21:BlockType.STONE, 22:BlockType.STONE, 23:BlockType.STONE,
  24:BlockType.SAND, 25:BlockType.STONE, 26:BlockType.WOOD, 27:BlockType.STONE,
  28:BlockType.STONE, 29:BlockType.STONE, 30:BlockType.LEAVES, 31:BlockType.FLOWER,
  32:BlockType.FLOWER, 33:BlockType.STONE, 34:BlockType.STONE, 35:BlockType.WOOD,
  37:BlockType.FLOWER, 38:BlockType.FLOWER, 39:BlockType.FLOWER, 40:BlockType.FLOWER,
  41:BlockType.STONE, 42:BlockType.STONE, 43:BlockType.PATH, 44:BlockType.PATH,
  45:BlockType.BRICK, 46:BlockType.STONE, 47:BlockType.WOOD, 48:BlockType.STONE,
  49:BlockType.STONE, 50:BlockType.STONE, 51:BlockType.FIRE, 52:BlockType.STONE,
  53:BlockType.WOOD, 54:BlockType.WOOD, 55:BlockType.STONE, 56:BlockType.STONE,
  57:BlockType.STONE, 58:BlockType.WOOD, 59:BlockType.WHEAT, 60:BlockType.DIRT,
  61:BlockType.STONE, 62:BlockType.STONE, 63:BlockType.WOOD, 64:BlockType.DOOR,
  65:BlockType.WOOD, 66:BlockType.STONE, 67:BlockType.PATH, 68:BlockType.WOOD,
  69:BlockType.STONE, 70:BlockType.STONE, 71:BlockType.DOOR, 72:BlockType.WOOD,
  73:BlockType.STONE, 74:BlockType.STONE, 75:BlockType.STONE, 76:BlockType.STONE,
  77:BlockType.STONE, 78:BlockType.PATH, 79:BlockType.WATER, 80:BlockType.STONE,
  81:BlockType.FLOWER, 82:BlockType.STONE, 83:BlockType.FLOWER, 84:BlockType.STONE,
  85:BlockType.WOOD, 86:BlockType.WOOD, 87:BlockType.STONE, 88:BlockType.STONE,
  89:BlockType.STONE, 90:BlockType.STONE, 91:BlockType.STONE, 92:BlockType.WOOD,
  93:BlockType.WOOD, 94:BlockType.WOOD, 95:BlockType.WINDOW, 96:BlockType.DOOR,
  97:BlockType.STONE, 98:BlockType.STONE, 99:BlockType.STONE, 100:BlockType.STONE,
  101:BlockType.STONE, 102:BlockType.WINDOW, 103:BlockType.STONE, 104:BlockType.FLOWER,
  105:BlockType.FLOWER, 106:BlockType.FLOWER, 107:BlockType.WOOD, 108:BlockType.BRICK,
  109:BlockType.PATH, 110:BlockType.DIRT, 111:BlockType.FLOWER, 112:BlockType.BRICK,
  113:BlockType.BRICK, 114:BlockType.BRICK, 115:BlockType.WHEAT, 116:BlockType.STONE,
  117:BlockType.STONE, 118:BlockType.STONE, 119:BlockType.STONE, 120:BlockType.STONE,
  121:BlockType.STONE, 122:BlockType.STONE, 123:BlockType.STONE, 124:BlockType.STONE,
  125:BlockType.WOOD, 126:BlockType.WOOD, 127:BlockType.WHEAT, 128:BlockType.SAND,
  129:BlockType.STONE, 130:BlockType.STONE, 131:BlockType.STONE, 132:BlockType.STONE,
  133:BlockType.STONE, 134:BlockType.WOOD, 135:BlockType.WOOD, 136:BlockType.WOOD,
  137:BlockType.STONE, 138:BlockType.STONE, 139:BlockType.STONE, 140:BlockType.STONE,
  141:BlockType.WHEAT, 142:BlockType.WHEAT, 143:BlockType.WOOD, 144:BlockType.STONE,
  145:BlockType.STONE, 146:BlockType.STONE, 147:BlockType.STONE, 148:BlockType.STONE,
  149:BlockType.STONE, 150:BlockType.STONE, 151:BlockType.STONE, 152:BlockType.STONE,
  153:BlockType.STONE, 154:BlockType.STONE, 155:BlockType.STONE, 156:BlockType.PATH,
  157:BlockType.STONE, 158:BlockType.STONE, 159:BlockType.STONE, 160:BlockType.WINDOW,
  161:BlockType.LEAVES, 162:BlockType.WOOD, 163:BlockType.WOOD, 164:BlockType.WOOD,
  165:BlockType.STONE, 166:BlockType.STONE, 167:BlockType.DOOR, 168:BlockType.STONE,
  169:BlockType.STONE,
};

export function mapBlockId(mcId) {
  const u = mcId & 0xff;
  return ID_MAP[u] !== undefined ? ID_MAP[u] : BlockType.STONE;
}

/* ============================================
   P2 扩展映射（V2）：算法外置，旧 ID_MAP / mapBlockId 保留不动
   - 优先使用 schematic-block-map.js 的 EXTENDED_ID_MAP（方块多样性）
   - 双重保险：新映射回退到 STONE 时，若旧 ID_MAP 有非 STONE 映射则采用旧映射
   ============================================ */
export function mapBlockIdV2(mcId) {
  const extended = mapBlockIdExtended(mcId);
  if (extended === BlockType.STONE) {
    const legacy = ID_MAP[mcId & 0xff];
    if (legacy !== undefined && legacy !== BlockType.STONE) return legacy;
  }
  return extended;
}

// 透出扩展映射统计，便于调试与测试
export { getMappingStats };

/* ============================================
   .schematic 解析
   ============================================ */

/**
 * 解析 .schematic 文件（旧版WorldEdit格式，NBT）
 * @param {Uint8Array} data - 文件原始字节（可能gzip压缩）
 * @returns {Promise<{width,height,length,blocks:Int8Array,data:Int8Array,materials:string}>}
 */
export async function parseSchematic(data) {
  const nbt = await parseNBT(data);
  const v = nbt.value;
  if (!v.Width || !v.Height || !v.Length || !v.Blocks) {
    throw new Error('无效的.schematic文件：缺少 Width/Height/Length/Blocks 字段');
  }
  return {
    width: v.Width,
    height: v.Height,
    length: v.Length,
    blocks: v.Blocks,       // Int8Array，有符号
    data: v.Data || new Int8Array(v.Width * v.Height * v.Length),
    materials: v.Materials || 'Alpha',
    tileEntities: v.TileEntities?.value || [],
  };
}

/**
 * 计算蓝图中非空气方块的实际边界（用于智能定位导入原点）
 * @param {object} schematic - parseSchematic返回值
 * @returns {{minX,maxX,minY,maxY,minZ,maxZ,nonAirCount}}
 */
export function getSchematicBounds(schematic) {
  const { width, height, length, blocks } = schematic;
  let minX = width, maxX = -1, minY = height, maxY = -1, minZ = length, maxZ = -1;
  let nonAirCount = 0;
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = x + z * width + y * width * length;
        if ((blocks[idx] & 0xff) !== 0) {
          nonAirCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
    }
  }
  if (nonAirCount === 0) {
    return { minX:0, maxX:0, minY:0, maxY:0, minZ:0, maxZ:0, nonAirCount:0 };
  }
  return { minX, maxX, minY, maxY, minZ, maxZ, nonAirCount };
}

/* ============================================
   导入到 World
   ============================================ */

/**
 * 将解析后的schematic导入到World
 * @param {object} schematic - parseSchematic返回值
 * @param {object} world - World实例
 * @param {object} options - 导入选项
 * @param {number} options.originX - 导入原点X（世界坐标）
 * @param {number} options.originY - 导入原点Y（世界坐标，底部）
 * @param {number} options.originZ - 导入原点Z（世界坐标）
 * @param {boolean} options.skipAir - 是否跳过空气方块（默认true）
 * @param {number} options.maxHeight - 最大高度限制（默认CHUNK_HEIGHT）
 * @param {boolean} options.useExtendedMap - 是否使用P2扩展映射（默认true，false回退旧映射）
 * @returns {object} 导入统计 {total, placed, skipped, clipped}
 */
export function importSchematicToWorld(schematic, world, options = {}) {
  const {
    originX = 0,
    originY = 14,
    originZ = 0,
    skipAir = true,
    maxHeight = CHUNK_HEIGHT,
    useExtendedMap = true,  // P2：默认启用扩展映射；传 false 回退旧 mapBlockId
  } = options;

  // P3新增：自动检测 .schem/.litematic 已映射格式，避免重复映射导致方块错乱（只做加法，不改原有逻辑）
  // .schem/.litematic 在 parse 阶段已将 palette 映射为 BlockType，直接使用即可
  const alreadyMapped = typeof schematic?.format === 'string' &&
    (schematic.format.indexOf('schem') === 0 || schematic.format === 'litematic');

  const { width, height, length, blocks } = schematic;
  let total = 0, placed = 0, skipped = 0, clipped = 0;

  // 确保目标区域有区块存在（动态扩展，不受影棚64×64限制）
  const chunkSize = 16;
  const minCx = Math.floor(originX / chunkSize);
  const maxCx = Math.floor((originX + width - 1) / chunkSize);
  const minCz = Math.floor(originZ / chunkSize);
  const maxCz = Math.floor((originZ + length - 1) / chunkSize);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      // ensureChunkAt 接收世界坐标，传入区块左下角坐标即可创建该区块
      if (world.ensureChunkAt) world.ensureChunkAt(cx * chunkSize, cz * chunkSize);
    }
  }

  // 逐方块映射并收集批量写入项；收尾一次 buildStructureInstant 写入并重建受影响区块
  // schematic索引: index = x + z * width + y * width * length
  const placeOps = [];
  const placedChunks = new Set();
  for (let y = 0; y < height; y++) {
    const worldY = originY + y;
    if (worldY < 0 || worldY >= maxHeight) {
      clipped += width * length;
      continue;
    }
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = x + z * width + y * width * length;
        const mcId = blocks[idx];
        total++;
        if (skipAir && (mcId & 0xff) === 0) { skipped++; continue; }
        // P2：默认走扩展映射 mapBlockIdV2；useExtendedMap=false 时回退旧 mapBlockId（只做加法）
        // P3新增：alreadyMapped=true 时直接使用已映射的 BlockType，不再重复映射（修复.schem/.litematic方块错乱）
        const blockType = alreadyMapped ? (blocks[idx] & 0xff) : (useExtendedMap ? mapBlockIdV2(mcId) : mapBlockId(mcId));
        if (blockType === BlockType.AIR) { skipped++; continue; }
        const wx = originX + x, wz = originZ + z;
        placeOps.push({ x: wx, y: worldY, z: wz, type: blockType });
        placed++;
        placedChunks.add(Math.floor(wx / chunkSize) + ',' + Math.floor(wz / chunkSize));
      }
    }
  }
  applyWorldBatch(world, placeOps);
  const rebuiltChunks = [...placedChunks];

  return { total, placed, skipped, clipped, width, height, length, rebuiltChunks: rebuiltChunks.length };
}

/**
 * 便捷函数：从File对象直接导入
 * @param {File} file - .schematic文件
 * @param {object} world - World实例
 * @param {object} options - 导入选项
 * @returns {Promise<object>} 导入统计
 */
export async function importSchematicFile(file, world, options = {}) {
  const buffer = await file.arrayBuffer();
  const data = new Uint8Array(buffer);
  const schematic = await parseSchematic(data);
  return importSchematicToWorld(schematic, world, options);
}


/* ============================================
   方块状态字符串映射（用于 .schem / .litematic 格式）
   Minecraft 1.13+ 使用 "minecraft:xxx[prop=val]" 格式
   ============================================ */

// 基础方块名 → BlockType 映射（去掉namespace和properties后匹配）
const BLOCK_STATE_MAP = {
  // 石头类
  'stone': BlockType.STONE, 'cobblestone': BlockType.COBBLESTONE, 'stone_bricks': BlockType.STONE_BRICKS,
  'mossy_stone_bricks': BlockType.MOSSY_STONE_BRICKS, 'cracked_stone_bricks': BlockType.STONE,
  'chiseled_stone_bricks': BlockType.STONE, 'granite': BlockType.STONE, 'diorite': BlockType.STONE,
  'andesite': BlockType.STONE, 'polished_granite': BlockType.STONE, 'polished_diorite': BlockType.STONE,
  'polished_andesite': BlockType.STONE, 'obsidian': BlockType.OBSIDIAN, 'bedrock': BlockType.STONE,
  'end_stone': BlockType.SAND, 'end_stone_bricks': BlockType.STONE, 'purpur_block': BlockType.BRICK,
  'purpur_pillar': BlockType.BRICK, 'prismarine': BlockType.PRISMARINE, 'prismarine_bricks': BlockType.STONE,
  'dark_prismarine': BlockType.STONE, 'netherrack': BlockType.NETHERRACK, 'nether_bricks': BlockType.BRICK,
  'red_nether_bricks': BlockType.BRICK, 'soul_sand': BlockType.SAND, 'soul_soil': BlockType.SAND,
  'basalt': BlockType.STONE, 'blackstone': BlockType.STONE, 'gilded_blackstone': BlockType.STONE,
  'quartz_block': BlockType.QUARTZ_BLOCK, 'quartz_pillar': BlockType.STONE, 'chiseled_quartz_block': BlockType.STONE,
  'quartz_bricks': BlockType.STONE, 'bone_block': BlockType.SAND, 'magma_block': BlockType.FIRE,
  'glowstone': BlockType.GLOWSTONE, 'sea_lantern': BlockType.WINDOW, 'shroomlight': BlockType.FIRE,
  'jack_o_lantern': BlockType.FIRE, 'pumpkin': BlockType.WOOD, 'carved_pumpkin': BlockType.WOOD,
  'melon': BlockType.WOOD, 'hay_block': BlockType.WOOD, 'sponge': BlockType.SAND,
  'wet_sponge': BlockType.SAND, 'slime_block': BlockType.WATER, 'honey_block': BlockType.WATER,
  'beehive': BlockType.WOOD, 'bee_nest': BlockType.WOOD, 'lodestone': BlockType.STONE,
  'respawn_anchor': BlockType.STONE, 'crying_obsidian': BlockType.STONE, 'ancient_debris': BlockType.STONE,
  'netherite_block': BlockType.STONE, 'target': BlockType.WOOD, 'bell': BlockType.STONE,
  'lantern': BlockType.FIRE, 'soul_lantern': BlockType.FIRE, 'campfire': BlockType.FIRE,
  'soul_campfire': BlockType.FIRE, 'smoker': BlockType.STONE, 'blast_furnace': BlockType.STONE,
  'furnace': BlockType.STONE, 'crafting_table': BlockType.WOOD, 'cartography_table': BlockType.WOOD,
  'fletching_table': BlockType.WOOD, 'smithing_table': BlockType.WOOD, 'grindstone': BlockType.STONE,
  'loom': BlockType.WOOD, 'stonecutter': BlockType.STONE, 'anvil': BlockType.STONE,
  'chipped_anvil': BlockType.STONE, 'damaged_anvil': BlockType.STONE, 'enchanting_table': BlockType.STONE,
  'bookshelf': BlockType.WOOD, 'lectern': BlockType.WOOD, 'jukebox': BlockType.WOOD,
  'note_block': BlockType.WOOD, 'chest': BlockType.WOOD, 'trapped_chest': BlockType.WOOD,
  'ender_chest': BlockType.STONE, 'barrel': BlockType.WOOD, 'shulker_box': BlockType.WOOD,
  'white_shulker_box': BlockType.WOOD, 'orange_shulker_box': BlockType.WOOD,
  'magenta_shulker_box': BlockType.WOOD, 'light_blue_shulker_box': BlockType.WOOD,
  'yellow_shulker_box': BlockType.WOOD, 'lime_shulker_box': BlockType.WOOD,
  'pink_shulker_box': BlockType.WOOD, 'gray_shulker_box': BlockType.WOOD,
  'light_gray_shulker_box': BlockType.WOOD, 'cyan_shulker_box': BlockType.WOOD,
  'purple_shulker_box': BlockType.WOOD, 'blue_shulker_box': BlockType.WOOD,
  'brown_shulker_box': BlockType.WOOD, 'green_shulker_box': BlockType.WOOD,
  'red_shulker_box': BlockType.WOOD, 'black_shulker_box': BlockType.WOOD,
  'dispenser': BlockType.STONE, 'dropper': BlockType.STONE, 'hopper': BlockType.STONE,
  'observer': BlockType.STONE, 'piston': BlockType.WOOD, 'sticky_piston': BlockType.WOOD,
  'piston_head': BlockType.AIR, 'moving_piston': BlockType.AIR, 'slime_block': BlockType.WATER,
  'tnt': BlockType.FIRE, 'end_portal_frame': BlockType.STONE, 'end_portal': BlockType.AIR,
  'nether_portal': BlockType.AIR, 'structure_block': BlockType.STONE, 'jigsaw': BlockType.STONE,
  'barrier': BlockType.AIR, 'command_block': BlockType.STONE, 'chain_command_block': BlockType.STONE,
  'repeating_command_block': BlockType.STONE, 'comparator': BlockType.STONE, 'repeater': BlockType.STONE,
  'redstone_wire': BlockType.AIR, 'redstone_torch': BlockType.FIRE, 'redstone_lamp': BlockType.WINDOW,
  'lever': BlockType.WOOD, 'stone_button': BlockType.STONE, 'oak_button': BlockType.WOOD,
  'spruce_button': BlockType.WOOD, 'birch_button': BlockType.WOOD, 'jungle_button': BlockType.WOOD,
  'acacia_button': BlockType.WOOD, 'dark_oak_button': BlockType.WOOD, 'tripwire_hook': BlockType.WOOD,
  'tripwire': BlockType.AIR, 'detector_rail': BlockType.STONE, 'powered_rail': BlockType.STONE,
  'rail': BlockType.STONE, 'activator_rail': BlockType.STONE, 'daylight_detector': BlockType.WOOD,
  'scaffolding': BlockType.WOOD, 'ladder': BlockType.WOOD, 'vine': BlockType.LEAVES,
  'iron_bars': BlockType.WINDOW, 'chain': BlockType.STONE, 'cobweb': BlockType.LEAVES,

  // 草地/泥土/沙子
  'grass_block': BlockType.GRASS, 'grass': BlockType.GRASS, 'dirt': BlockType.DIRT,
  'coarse_dirt': BlockType.DIRT, 'podzol': BlockType.DIRT, 'mycelium': BlockType.DIRT,
  'farmland': BlockType.DIRT, 'grass_path': BlockType.PATH, 'dirt_path': BlockType.PATH,
  'sand': BlockType.SAND, 'red_sand': BlockType.SAND, 'gravel': BlockType.GRAVEL,
  'clay': BlockType.CLAY, 'terracotta': BlockType.TERRACOTTA, 'white_terracotta': BlockType.STONE,
  'orange_terracotta': BlockType.STONE, 'magenta_terracotta': BlockType.STONE,
  'light_blue_terracotta': BlockType.STONE, 'yellow_terracotta': BlockType.STONE,
  'lime_terracotta': BlockType.STONE, 'pink_terracotta': BlockType.STONE,
  'gray_terracotta': BlockType.STONE, 'light_gray_terracotta': BlockType.STONE,
  'cyan_terracotta': BlockType.STONE, 'purple_terracotta': BlockType.STONE,
  'blue_terracotta': BlockType.STONE, 'brown_terracotta': BlockType.STONE,
  'green_terracotta': BlockType.STONE, 'red_terracotta': BlockType.STONE,
  'black_terracotta': BlockType.STONE, 'concrete': BlockType.STONE,
  'white_concrete': BlockType.STONE, 'orange_concrete': BlockType.STONE,
  'magenta_concrete': BlockType.STONE, 'light_blue_concrete': BlockType.STONE,
  'yellow_concrete': BlockType.STONE, 'lime_concrete': BlockType.STONE,
  'pink_concrete': BlockType.STONE, 'gray_concrete': BlockType.STONE,
  'light_gray_concrete': BlockType.STONE, 'cyan_concrete': BlockType.STONE,
  'purple_concrete': BlockType.STONE, 'blue_concrete': BlockType.STONE,
  'brown_concrete': BlockType.STONE, 'green_concrete': BlockType.STONE,
  'red_concrete': BlockType.STONE, 'black_concrete': BlockType.STONE,
  'concrete_powder': BlockType.SAND, 'white_concrete_powder': BlockType.SAND,
  'orange_concrete_powder': BlockType.SAND, 'magenta_concrete_powder': BlockType.SAND,
  'light_blue_concrete_powder': BlockType.SAND, 'yellow_concrete_powder': BlockType.SAND,
  'lime_concrete_powder': BlockType.SAND, 'pink_concrete_powder': BlockType.SAND,
  'gray_concrete_powder': BlockType.SAND, 'light_gray_concrete_powder': BlockType.SAND,
  'cyan_concrete_powder': BlockType.SAND, 'purple_concrete_powder': BlockType.SAND,
  'blue_concrete_powder': BlockType.SAND, 'brown_concrete_powder': BlockType.SAND,
  'green_concrete_powder': BlockType.SAND, 'red_concrete_powder': BlockType.SAND,
  'black_concrete_powder': BlockType.SAND, 'snow_block': BlockType.SAND, 'snow': BlockType.SAND,
  'ice': BlockType.WATER, 'packed_ice': BlockType.WATER, 'blue_ice': BlockType.WATER,
  'frosted_ice': BlockType.WATER, 'powder_snow': BlockType.SAND, 'calcite': BlockType.STONE,
  'tuff': BlockType.STONE, 'dripstone_block': BlockType.STONE, 'pointed_dripstone': BlockType.STONE,
  'moss_block': BlockType.GRASS, 'moss_carpet': BlockType.PATH, 'azalea': BlockType.LEAVES,
  'flowering_azalea': BlockType.LEAVES, 'azalea_leaves': BlockType.LEAVES,
  'flowering_azalea_leaves': BlockType.LEAVES, 'rooted_dirt': BlockType.DIRT,
  'hanging_roots': BlockType.LEAVES, 'big_dripleaf': BlockType.LEAVES,
  'small_dripleaf': BlockType.LEAVES, 'spore_blossom': BlockType.FLOWER,
  'sculk': BlockType.STONE, 'sculk_catalyst': BlockType.STONE, 'sculk_sensor': BlockType.STONE,
  'sculk_shrieker': BlockType.STONE, 'sculk_vein': BlockType.LEAVES,

  // 木头/树叶
  'oak_planks': BlockType.OAK_PLANKS, 'spruce_planks': BlockType.SPRUCE_PLANKS, 'birch_planks': BlockType.BIRCH_PLANKS,
  'jungle_planks': BlockType.JUNGLE_PLANKS, 'acacia_planks': BlockType.ACACIA_PLANKS, 'dark_oak_planks': BlockType.DARK_OAK_PLANKS,
  'crimson_planks': BlockType.CRIMSON_PLANKS, 'warped_planks': BlockType.WARPED_PLANKS, 'mangrove_planks': BlockType.MANGROVE_PLANKS,
  'bamboo_planks': BlockType.BAMBOO_PLANKS, 'cherry_planks': BlockType.CHERRY_PLANKS, 'planks': BlockType.WOOD,
  'oak_log': BlockType.WOOD, 'spruce_log': BlockType.WOOD, 'birch_log': BlockType.WOOD,
  'jungle_log': BlockType.WOOD, 'acacia_log': BlockType.WOOD, 'dark_oak_log': BlockType.WOOD,
  'crimson_stem': BlockType.WOOD, 'warped_stem': BlockType.WOOD, 'mangrove_log': BlockType.WOOD,
  'cherry_log': BlockType.WOOD, 'log': BlockType.WOOD, 'oak_wood': BlockType.WOOD,
  'spruce_wood': BlockType.WOOD, 'birch_wood': BlockType.WOOD, 'jungle_wood': BlockType.WOOD,
  'acacia_wood': BlockType.WOOD, 'dark_oak_wood': BlockType.WOOD, 'stripped_oak_log': BlockType.WOOD,
  'stripped_spruce_log': BlockType.WOOD, 'stripped_birch_log': BlockType.WOOD,
  'stripped_jungle_log': BlockType.WOOD, 'stripped_acacia_log': BlockType.WOOD,
  'stripped_dark_oak_log': BlockType.WOOD, 'stripped_crimson_stem': BlockType.WOOD,
  'stripped_warped_stem': BlockType.WOOD, 'stripped_oak_wood': BlockType.WOOD,
  'stripped_spruce_wood': BlockType.WOOD, 'stripped_birch_wood': BlockType.WOOD,
  'stripped_jungle_wood': BlockType.WOOD, 'stripped_acacia_wood': BlockType.WOOD,
  'stripped_dark_oak_wood': BlockType.WOOD, 'oak_leaves': BlockType.LEAVES,
  'spruce_leaves': BlockType.LEAVES, 'birch_leaves': BlockType.LEAVES,
  'jungle_leaves': BlockType.LEAVES, 'acacia_leaves': BlockType.LEAVES,
  'dark_oak_leaves': BlockType.LEAVES, 'mangrove_leaves': BlockType.LEAVES,
  'cherry_leaves': BlockType.LEAVES, 'leaves': BlockType.LEAVES, 'leaves2': BlockType.LEAVES,
  'oak_sapling': BlockType.FLOWER, 'spruce_sapling': BlockType.FLOWER,
  'birch_sapling': BlockType.FLOWER, 'jungle_sapling': BlockType.FLOWER,
  'acacia_sapling': BlockType.FLOWER, 'dark_oak_sapling': BlockType.FLOWER,
  'sapling': BlockType.FLOWER, 'oak_fence': BlockType.WOOD, 'spruce_fence': BlockType.WOOD,
  'birch_fence': BlockType.WOOD, 'jungle_fence': BlockType.WOOD, 'acacia_fence': BlockType.WOOD,
  'dark_oak_fence': BlockType.WOOD, 'crimson_fence': BlockType.WOOD, 'warped_fence': BlockType.WOOD,
  'mangrove_fence': BlockType.WOOD, 'cherry_fence': BlockType.WOOD, 'fence': BlockType.WOOD,
  'nether_brick_fence': BlockType.BRICK, 'oak_fence_gate': BlockType.WOOD,
  'spruce_fence_gate': BlockType.WOOD, 'birch_fence_gate': BlockType.WOOD,
  'jungle_fence_gate': BlockType.WOOD, 'acacia_fence_gate': BlockType.WOOD,
  'dark_oak_fence_gate': BlockType.WOOD, 'crimson_fence_gate': BlockType.WOOD,
  'warped_fence_gate': BlockType.WOOD, 'mangrove_fence_gate': BlockType.WOOD,
  'cherry_fence_gate': BlockType.WOOD, 'fence_gate': BlockType.WOOD,
  'oak_door': BlockType.DOOR, 'spruce_door': BlockType.DOOR, 'birch_door': BlockType.DOOR,
  'jungle_door': BlockType.DOOR, 'acacia_door': BlockType.DOOR, 'dark_oak_door': BlockType.DOOR,
  'crimson_door': BlockType.DOOR, 'warped_door': BlockType.DOOR, 'mangrove_door': BlockType.DOOR,
  'cherry_door': BlockType.DOOR, 'wooden_door': BlockType.DOOR, 'door': BlockType.DOOR,
  'iron_door': BlockType.WINDOW, 'oak_trapdoor': BlockType.DOOR, 'spruce_trapdoor': BlockType.DOOR,
  'birch_trapdoor': BlockType.DOOR, 'jungle_trapdoor': BlockType.DOOR,
  'acacia_trapdoor': BlockType.DOOR, 'dark_oak_trapdoor': BlockType.DOOR,
  'crimson_trapdoor': BlockType.DOOR, 'warped_trapdoor': BlockType.DOOR,
  'mangrove_trapdoor': BlockType.DOOR, 'cherry_trapdoor': BlockType.DOOR,
  'trapdoor': BlockType.DOOR, 'iron_trapdoor': BlockType.WINDOW,
  'oak_stairs': BlockType.WOOD, 'spruce_stairs': BlockType.WOOD, 'birch_stairs': BlockType.WOOD,
  'jungle_stairs': BlockType.WOOD, 'acacia_stairs': BlockType.WOOD, 'dark_oak_stairs': BlockType.WOOD,
  'crimson_stairs': BlockType.WOOD, 'warped_stairs': BlockType.WOOD,
  'mangrove_stairs': BlockType.WOOD, 'cherry_stairs': BlockType.WOOD, 'wooden_stairs': BlockType.WOOD,
  'stairs': BlockType.WOOD, 'stone_stairs': BlockType.STONE, 'cobblestone_stairs': BlockType.STONE,
  'brick_stairs': BlockType.BRICK, 'stone_brick_stairs': BlockType.STONE,
  'nether_brick_stairs': BlockType.BRICK, 'sandstone_stairs': BlockType.SAND,
  'red_sandstone_stairs': BlockType.SAND, 'quartz_stairs': BlockType.STONE,
  'purpur_stairs': BlockType.BRICK, 'prismarine_stairs': BlockType.STONE,
  'prismarine_brick_stairs': BlockType.STONE, 'dark_prismarine_stairs': BlockType.STONE,
  'mossy_stone_brick_stairs': BlockType.STONE, 'mossy_cobblestone_stairs': BlockType.STONE,
  'end_stone_brick_stairs': BlockType.STONE, 'smooth_quartz_stairs': BlockType.STONE,
  'smooth_sandstone_stairs': BlockType.SAND, 'smooth_red_sandstone_stairs': BlockType.SAND,
  'polished_granite_stairs': BlockType.STONE, 'polished_diorite_stairs': BlockType.STONE,
  'polished_andesite_stairs': BlockType.STONE, 'diorite_stairs': BlockType.STONE,
  'granite_stairs': BlockType.STONE, 'andesite_stairs': BlockType.STONE,
  'red_nether_brick_stairs': BlockType.BRICK, 'blackstone_stairs': BlockType.STONE,
  'polished_blackstone_stairs': BlockType.STONE, 'polished_blackstone_brick_stairs': BlockType.STONE,
  'crimson_double_slab': BlockType.WOOD, 'warped_double_slab': BlockType.WOOD,
  'oak_slab': BlockType.WOOD, 'spruce_slab': BlockType.WOOD, 'birch_slab': BlockType.WOOD,
  'jungle_slab': BlockType.WOOD, 'acacia_slab': BlockType.WOOD, 'dark_oak_slab': BlockType.WOOD,
  'crimson_slab': BlockType.WOOD, 'warped_slab': BlockType.WOOD, 'mangrove_slab': BlockType.WOOD,
  'cherry_slab': BlockType.WOOD, 'wooden_slab': BlockType.WOOD, 'slab': BlockType.WOOD,
  'stone_slab': BlockType.STONE, 'cobblestone_slab': BlockType.STONE, 'brick_slab': BlockType.BRICK,
  'stone_brick_slab': BlockType.STONE, 'nether_brick_slab': BlockType.BRICK,
  'sandstone_slab': BlockType.SAND, 'red_sandstone_slab': BlockType.SAND,
  'quartz_slab': BlockType.STONE, 'purpur_slab': BlockType.BRICK, 'prismarine_slab': BlockType.STONE,
  'prismarine_brick_slab': BlockType.STONE, 'dark_prismarine_slab': BlockType.STONE,
  'mossy_stone_brick_slab': BlockType.STONE, 'mossy_cobblestone_slab': BlockType.STONE,
  'end_stone_brick_slab': BlockType.STONE, 'smooth_quartz_slab': BlockType.STONE,
  'smooth_sandstone_slab': BlockType.SAND, 'smooth_red_sandstone_slab': BlockType.SAND,
  'polished_granite_slab': BlockType.STONE, 'polished_diorite_slab': BlockType.STONE,
  'polished_andesite_slab': BlockType.STONE, 'diorite_slab': BlockType.STONE,
  'granite_slab': BlockType.STONE, 'andesite_slab': BlockType.STONE,
  'red_nether_brick_slab': BlockType.BRICK, 'blackstone_slab': BlockType.STONE,
  'polished_blackstone_slab': BlockType.STONE, 'polished_blackstone_brick_slab': BlockType.STONE,
  'cut_sandstone_slab': BlockType.SAND, 'cut_red_sandstone_slab': BlockType.SAND,
  'petrified_oak_slab': BlockType.STONE,

  // 砖块/玻璃
  'brick_block': BlockType.BRICK, 'bricks': BlockType.BRICK, 'glass': BlockType.GLASS,
  'white_stained_glass': BlockType.WINDOW, 'orange_stained_glass': BlockType.WINDOW,
  'magenta_stained_glass': BlockType.WINDOW, 'light_blue_stained_glass': BlockType.WINDOW,
  'yellow_stained_glass': BlockType.WINDOW, 'lime_stained_glass': BlockType.WINDOW,
  'pink_stained_glass': BlockType.WINDOW, 'gray_stained_glass': BlockType.WINDOW,
  'light_gray_stained_glass': BlockType.WINDOW, 'cyan_stained_glass': BlockType.WINDOW,
  'purple_stained_glass': BlockType.WINDOW, 'blue_stained_glass': BlockType.WINDOW,
  'brown_stained_glass': BlockType.WINDOW, 'green_stained_glass': BlockType.WINDOW,
  'red_stained_glass': BlockType.WINDOW, 'black_stained_glass': BlockType.WINDOW,
  'glass_pane': BlockType.WINDOW, 'white_stained_glass_pane': BlockType.WINDOW,
  'orange_stained_glass_pane': BlockType.WINDOW, 'magenta_stained_glass_pane': BlockType.WINDOW,
  'light_blue_stained_glass_pane': BlockType.WINDOW, 'yellow_stained_glass_pane': BlockType.WINDOW,
  'lime_stained_glass_pane': BlockType.WINDOW, 'pink_stained_glass_pane': BlockType.WINDOW,
  'gray_stained_glass_pane': BlockType.WINDOW, 'light_gray_stained_glass_pane': BlockType.WINDOW,
  'cyan_stained_glass_pane': BlockType.WINDOW, 'purple_stained_glass_pane': BlockType.WINDOW,
  'blue_stained_glass_pane': BlockType.WINDOW, 'brown_stained_glass_pane': BlockType.WINDOW,
  'green_stained_glass_pane': BlockType.WINDOW, 'red_stained_glass_pane': BlockType.WINDOW,
  'black_stained_glass_pane': BlockType.WINDOW, 'tinted_glass': BlockType.WINDOW,

  // 水/岩浆/火
  'water': BlockType.WATER, 'flowing_water': BlockType.WATER, 'lava': BlockType.FIRE,
  'flowing_lava': BlockType.FIRE, 'fire': BlockType.FIRE, 'soul_fire': BlockType.FIRE,
  'torch': BlockType.FIRE, 'wall_torch': BlockType.FIRE, 'soul_torch': BlockType.FIRE,
  'soul_wall_torch': BlockType.FIRE, 'end_rod': BlockType.FIRE,

  // 植物/农作物
  'wheat': BlockType.WHEAT, 'crops': BlockType.WHEAT, 'carrots': BlockType.WHEAT,
  'potatoes': BlockType.WHEAT, 'beetroots': BlockType.WHEAT, 'nether_wart': BlockType.FLOWER,
  'sweet_berry_bush': BlockType.FLOWER, 'cave_vines': BlockType.LEAVES,
  'cave_vines_plant': BlockType.LEAVES, 'twisting_vines': BlockType.LEAVES,
  'twisting_vines_plant': BlockType.LEAVES, 'weeping_vines': BlockType.LEAVES,
  'weeping_vines_plant': BlockType.LEAVES, 'kelp': BlockType.LEAVES, 'kelp_plant': BlockType.LEAVES,
  'seagrass': BlockType.LEAVES, 'tall_seagrass': BlockType.LEAVES, 'sea_pickle': BlockType.FLOWER,
  'dandelion': BlockType.FLOWER, 'poppy': BlockType.FLOWER, 'blue_orchid': BlockType.FLOWER,
  'allium': BlockType.FLOWER, 'azure_bluet': BlockType.FLOWER, 'red_tulip': BlockType.FLOWER,
  'orange_tulip': BlockType.FLOWER, 'white_tulip': BlockType.FLOWER, 'pink_tulip': BlockType.FLOWER,
  'oxeye_daisy': BlockType.FLOWER, 'cornflower': BlockType.FLOWER, 'lily_of_the_valley': BlockType.FLOWER,
  'wither_rose': BlockType.FLOWER, 'sunflower': BlockType.FLOWER, 'lilac': BlockType.FLOWER,
  'rose_bush': BlockType.FLOWER, 'peony': BlockType.FLOWER, 'flower': BlockType.FLOWER,
  'yellow_flower': BlockType.FLOWER, 'red_flower': BlockType.FLOWER, 'double_plant': BlockType.FLOWER,
  'tall_grass': BlockType.GRASS, 'grass_plant': BlockType.GRASS, 'fern': BlockType.GRASS,
  'large_fern': BlockType.GRASS, 'dead_bush': BlockType.GRASS, 'bamboo': BlockType.WOOD,
  'bamboo_sapling': BlockType.FLOWER, 'sugar_cane': BlockType.WHEAT, 'reeds': BlockType.WHEAT,
  'cactus': BlockType.GRASS, 'melon_stem': BlockType.WHEAT, 'pumpkin_stem': BlockType.WHEAT,
  'attached_melon_stem': BlockType.WHEAT, 'attached_pumpkin_stem': BlockType.WHEAT,
  'chorus_plant': BlockType.LEAVES, 'chorus_flower': BlockType.LEAVES,
  'cocoa': BlockType.FLOWER, 'cocoa_bean': BlockType.FLOWER, 'lily_pad': BlockType.PATH,
  'waterlily': BlockType.PATH, 'mushroom_stem': BlockType.WOOD, 'red_mushroom': BlockType.FLOWER,
  'brown_mushroom': BlockType.FLOWER, 'red_mushroom_block': BlockType.WOOD,
  'brown_mushroom_block': BlockType.WOOD, 'mycelium': BlockType.DIRT,
  'dead_bush': BlockType.GRASS, 'rooted_dirt': BlockType.DIRT,

  // 矿石/矿物块（近似为石头）
  'coal_ore': BlockType.STONE, 'iron_ore': BlockType.STONE, 'gold_ore': BlockType.STONE,
  'diamond_ore': BlockType.STONE, 'emerald_ore': BlockType.STONE, 'lapis_ore': BlockType.STONE,
  'redstone_ore': BlockType.STONE, 'lit_redstone_ore': BlockType.STONE,
  'copper_ore': BlockType.STONE, 'deepslate_coal_ore': BlockType.STONE,
  'deepslate_iron_ore': BlockType.STONE, 'deepslate_gold_ore': BlockType.STONE,
  'deepslate_diamond_ore': BlockType.STONE, 'deepslate_emerald_ore': BlockType.STONE,
  'deepslate_lapis_ore': BlockType.STONE, 'deepslate_redstone_ore': BlockType.STONE,
  'deepslate_copper_ore': BlockType.STONE, 'nether_gold_ore': BlockType.STONE,
  'nether_quartz_ore': BlockType.STONE, 'gilded_blackstone': BlockType.STONE,
  'coal_block': BlockType.COAL_BLOCK, 'iron_block': BlockType.IRON_BLOCK, 'gold_block': BlockType.GOLD_BLOCK,
  'diamond_block': BlockType.DIAMOND_BLOCK, 'emerald_block': BlockType.STONE, 'lapis_block': BlockType.STONE,
  'redstone_block': BlockType.STONE, 'copper_block': BlockType.STONE, 'raw_copper_block': BlockType.STONE,
  'raw_iron_block': BlockType.STONE, 'raw_gold_block': BlockType.STONE, 'amethyst_block': BlockType.WINDOW,
  'budding_amethyst': BlockType.WINDOW, 'small_amethyst_bud': BlockType.FLOWER,
  'medium_amethyst_bud': BlockType.FLOWER, 'large_amethyst_bud': BlockType.FLOWER,
  'amethyst_cluster': BlockType.WINDOW, 'tuff': BlockType.STONE, 'calcite': BlockType.STONE,

  // 羊毛/地毯（近似）
  'white_wool': BlockType.WHITE_WOOL, 'orange_wool': BlockType.WOOD, 'magenta_wool': BlockType.WOOD,
  'light_blue_wool': BlockType.WOOD, 'yellow_wool': BlockType.YELLOW_WOOL, 'lime_wool': BlockType.WOOD,
  'pink_wool': BlockType.WOOD, 'gray_wool': BlockType.WOOD, 'light_gray_wool': BlockType.WOOD,
  'cyan_wool': BlockType.WOOD, 'purple_wool': BlockType.WOOD, 'blue_wool': BlockType.BLUE_WOOL,
  'brown_wool': BlockType.WOOD, 'green_wool': BlockType.GREEN_WOOL, 'red_wool': BlockType.RED_WOOL,
  'black_wool': BlockType.BLACK_WOOL, 'wool': BlockType.WOOD, 'white_carpet': BlockType.PATH,
  'orange_carpet': BlockType.PATH, 'magenta_carpet': BlockType.PATH,
  'light_blue_carpet': BlockType.PATH, 'yellow_carpet': BlockType.PATH,
  'lime_carpet': BlockType.PATH, 'pink_carpet': BlockType.PATH, 'gray_carpet': BlockType.PATH,
  'light_gray_carpet': BlockType.PATH, 'cyan_carpet': BlockType.PATH,
  'purple_carpet': BlockType.PATH, 'blue_carpet': BlockType.PATH, 'brown_carpet': BlockType.PATH,
  'green_carpet': BlockType.PATH, 'red_carpet': BlockType.PATH, 'black_carpet': BlockType.PATH,
  'carpet': BlockType.PATH, 'moss_carpet': BlockType.PATH,

  // 压力板/测重压力板
  'oak_pressure_plate': BlockType.PATH, 'spruce_pressure_plate': BlockType.PATH,
  'birch_pressure_plate': BlockType.PATH, 'jungle_pressure_plate': BlockType.PATH,
  'acacia_pressure_plate': BlockType.PATH, 'dark_oak_pressure_plate': BlockType.PATH,
  'crimson_pressure_plate': BlockType.PATH, 'warped_pressure_plate': BlockType.PATH,
  'mangrove_pressure_plate': BlockType.PATH, 'cherry_pressure_plate': BlockType.PATH,
  'wooden_pressure_plate': BlockType.PATH, 'stone_pressure_plate': BlockType.PATH,
  'light_weighted_pressure_plate': BlockType.PATH, 'heavy_weighted_pressure_plate': BlockType.PATH,
  'polished_blackstone_pressure_plate': BlockType.PATH,

  // 告示牌/床
  'oak_sign': BlockType.WOOD, 'spruce_sign': BlockType.WOOD, 'birch_sign': BlockType.WOOD,
  'jungle_sign': BlockType.WOOD, 'acacia_sign': BlockType.WOOD, 'dark_oak_sign': BlockType.WOOD,
  'crimson_sign': BlockType.WOOD, 'warped_sign': BlockType.WOOD, 'mangrove_sign': BlockType.WOOD,
  'cherry_sign': BlockType.WOOD, 'sign': BlockType.WOOD, 'wall_sign': BlockType.WOOD,
  'oak_wall_sign': BlockType.WOOD, 'spruce_wall_sign': BlockType.WOOD,
  'birch_wall_sign': BlockType.WOOD, 'jungle_wall_sign': BlockType.WOOD,
  'acacia_wall_sign': BlockType.WOOD, 'dark_oak_wall_sign': BlockType.WOOD,
  'crimson_wall_sign': BlockType.WOOD, 'warped_wall_sign': BlockType.WOOD,
  'mangrove_wall_sign': BlockType.WOOD, 'cherry_wall_sign': BlockType.WOOD,
  'standing_sign': BlockType.WOOD, 'white_bed': BlockType.WOOD, 'orange_bed': BlockType.WOOD,
  'magenta_bed': BlockType.WOOD, 'light_blue_bed': BlockType.WOOD, 'yellow_bed': BlockType.WOOD,
  'lime_bed': BlockType.WOOD, 'pink_bed': BlockType.WOOD, 'gray_bed': BlockType.WOOD,
  'light_gray_bed': BlockType.WOOD, 'cyan_bed': BlockType.WOOD, 'purple_bed': BlockType.WOOD,
  'blue_bed': BlockType.WOOD, 'brown_bed': BlockType.WOOD, 'green_bed': BlockType.WOOD,
  'red_bed': BlockType.WOOD, 'black_bed': BlockType.WOOD, 'bed': BlockType.WOOD,

  // 砂岩/红砂岩
  'sandstone': BlockType.SAND, 'red_sandstone': BlockType.SAND, 'smooth_sandstone': BlockType.SAND,
  'smooth_red_sandstone': BlockType.SAND, 'chiseled_sandstone': BlockType.SAND,
  'chiseled_red_sandstone': BlockType.SAND, 'cut_sandstone': BlockType.SAND,
  'cut_red_sandstone': BlockType.SAND, 'sandstone_slab': BlockType.SAND,

  // 其他
  'mob_spawner': BlockType.STONE, 'spawner': BlockType.STONE, 'brewing_stand': BlockType.STONE,
  'cauldron': BlockType.STONE, 'water_cauldron': BlockType.STONE, 'lava_cauldron': BlockType.STONE,
  'powder_snow_cauldron': BlockType.STONE, 'item_frame': BlockType.AIR, 'glow_item_frame': BlockType.AIR,
  'painting': BlockType.AIR, 'armor_stand': BlockType.AIR, 'end_crystal': BlockType.AIR,
  'flower_pot': BlockType.WOOD, 'potted_oak_sapling': BlockType.WOOD,
  'potted_spruce_sapling': BlockType.WOOD, 'potted_birch_sapling': BlockType.WOOD,
  'potted_jungle_sapling': BlockType.WOOD, 'potted_acacia_sapling': BlockType.WOOD,
  'potted_dark_oak_sapling': BlockType.WOOD, 'potted_fern': BlockType.WOOD,
  'potted_dandelion': BlockType.WOOD, 'potted_poppy': BlockType.WOOD,
  'potted_blue_orchid': BlockType.WOOD, 'potted_allium': BlockType.WOOD,
  'potted_azure_bluet': BlockType.WOOD, 'potted_red_tulip': BlockType.WOOD,
  'potted_orange_tulip': BlockType.WOOD, 'potted_white_tulip': BlockType.WOOD,
  'potted_pink_tulip': BlockType.WOOD, 'potted_oxeye_daisy': BlockType.WOOD,
  'potted_cornflower': BlockType.WOOD, 'potted_lily_of_the_valley': BlockType.WOOD,
  'potted_wither_rose': BlockType.WOOD, 'potted_red_mushroom': BlockType.WOOD,
  'potted_brown_mushroom': BlockType.WOOD, 'potted_dead_bush': BlockType.WOOD,
  'potted_cactus': BlockType.WOOD, 'banner': BlockType.WOOD, 'white_banner': BlockType.WOOD,
  'orange_banner': BlockType.WOOD, 'magenta_banner': BlockType.WOOD,
  'light_blue_banner': BlockType.WOOD, 'yellow_banner': BlockType.WOOD,
  'lime_banner': BlockType.WOOD, 'pink_banner': BlockType.WOOD, 'gray_banner': BlockType.WOOD,
  'light_gray_banner': BlockType.WOOD, 'cyan_banner': BlockType.WOOD,
  'purple_banner': BlockType.WOOD, 'blue_banner': BlockType.WOOD, 'brown_banner': BlockType.WOOD,
  'green_banner': BlockType.WOOD, 'red_banner': BlockType.WOOD, 'black_banner': BlockType.WOOD,
  'wall_banner': BlockType.WOOD, 'white_wall_banner': BlockType.WOOD,
  'orange_wall_banner': BlockType.WOOD, 'magenta_wall_banner': BlockType.WOOD,
  'light_blue_wall_banner': BlockType.WOOD, 'yellow_wall_banner': BlockType.WOOD,
  'lime_wall_banner': BlockType.WOOD, 'pink_wall_banner': BlockType.WOOD,
  'gray_wall_banner': BlockType.WOOD, 'light_gray_wall_banner': BlockType.WOOD,
  'cyan_wall_banner': BlockType.WOOD, 'purple_wall_banner': BlockType.WOOD,
  'blue_wall_banner': BlockType.WOOD, 'brown_wall_banner': BlockType.WOOD,
  'green_wall_banner': BlockType.WOOD, 'red_wall_banner': BlockType.WOOD,
  'black_wall_banner': BlockType.WOOD, 'skull': BlockType.STONE, 'skeleton_skull': BlockType.STONE,
  'wither_skeleton_skull': BlockType.STONE, 'zombie_head': BlockType.STONE,
  'player_head': BlockType.STONE, 'creeper_head': BlockType.STONE, 'dragon_head': BlockType.STONE,
  'skeleton_wall_skull': BlockType.STONE, 'wither_skeleton_wall_skull': BlockType.STONE,
  'zombie_wall_head': BlockType.STONE, 'player_wall_head': BlockType.STONE,
  'creeper_wall_head': BlockType.STONE, 'dragon_wall_head': BlockType.STONE,
  'piglin_head': BlockType.STONE, 'piglin_wall_head': BlockType.STONE,
  'conduit': BlockType.WINDOW, 'beacon': BlockType.WINDOW, 'dragon_egg': BlockType.STONE,
  'elytra': BlockType.AIR, 'trident': BlockType.AIR, 'totem_of_undying': BlockType.AIR,
  'shulker_shell': BlockType.AIR, 'nautilus_shell': BlockType.AIR, 'heart_of_the_sea': BlockType.AIR,
};

/**
 * 将Minecraft方块状态字符串映射为本引擎BlockType
 * @param {string} stateString - 如 "minecraft:stone" 或 "minecraft:oak_log[axis=y]"
 * @returns {number} BlockType
 */
export function mapBlockState(stateString) {
  if (!stateString || typeof stateString !== 'string') return BlockType.STONE;
  // 去掉namespace (minecraft:)
  let name = stateString;
  const colonIdx = name.indexOf(':');
  if (colonIdx >= 0) name = name.substring(colonIdx + 1);
  // 去掉properties ([axis=y])
  const bracketIdx = name.indexOf('[');
  if (bracketIdx >= 0) name = name.substring(0, bracketIdx);
  name = name.trim().toLowerCase();
  if (name === 'air' || name === 'cave_air' || name === 'void_air') return BlockType.AIR;
  const mapped = BLOCK_STATE_MAP[name];
  if (mapped !== undefined) return mapped;

  // ===== 智能回退映射：基于后缀/前缀匹配现代方块 =====
  if (/^(oak|spruce|birch|jungle|acacia|dark_oak|crimson|warped|mangrove|cherry|bamboo)_(planks|log|wood|hyphae|stem|fence|fence_gate|door|trapdoor|stairs|slab|button)$/.test(name)) return BlockType.WOOD;
  if (/_leaves$/.test(name) || name === 'leaves') return BlockType.LEAVES;
  if (/glass(_pane)?$/.test(name) || /_stained_glass/.test(name)) return BlockType.GLASS;
  if (/^(stone|cobblestone|mossy_cobblestone|stone_brick|mossy_stone_brick|brick|nether_brick|red_nether_brick|quartz|sandstone|red_sandstone|prismarine|dark_prismarine|prismarine_brick|deepslate|blackstone|basalt|andesite|diorite|granite|calcite|tuff|dripstone_block|end_stone_brick|deepslate_brick|deepslate_tile)_(stairs|slab|wall)$/.test(name)) {
    if (/cobblestone/.test(name)) return BlockType.COBBLESTONE;
    if (/brick/.test(name)) return BlockType.BRICK;
    return BlockType.STONE;
  }
  if (/_bricks?$/.test(name)) return BlockType.BRICK;
  if (/^(brick|nether_brick|red_nether_brick|prismarine_brick|end_stone_brick|deepslate_brick|polished_deepslate)$/.test(name)) return BlockType.BRICK;
  if (/deepslate|blackstone|basalt/.test(name)) return BlockType.STONE;
  if (/andesite/.test(name)) return BlockType.COBBLESTONE;
  if (/diorite/.test(name)) return BlockType.STONE;
  if (/granite/.test(name)) return BlockType.BRICK;
  if (/quartz/.test(name)) return BlockType.SAND;
  if (/_wool$/.test(name) || /_carpet$/.test(name) || /_concrete(_powder)?$/.test(name) || /_terracotta$/.test(name) || name === 'terracotta') return BlockType.BRICK;
  if (/_ore$/.test(name) || /^(iron|gold|diamond|emerald|lapis|redstone|coal|copper|netherite|quartz)_block$/.test(name)) return BlockType.STONE;
  if (/torch$|_wall_torch$|lantern$/.test(name) || name === 'glowstone' || name === 'shroomlight' || name === 'jack_o_lantern' || name === 'sea_lantern' || name === 'redstone_lamp' || name === 'soul_lantern') return BlockType.STONE;
  if (/chest$|barrel$/.test(name)) return BlockType.WOOD;
  if (/_table$/.test(name)) return BlockType.WOOD;
  if (/furnace$|smoker$|blast_furnace$/.test(name)) return BlockType.STONE;
  if (/_sapling$|_flower$|_tulip$|_daisy$|_orchid$|_allium$|_cornflower$|_lily$|_rose$|_bush$|_fern$|grass$|tall_grass$|_mushroom$|_vine$|_hanging_roots$|_roots$/.test(name)) return BlockType.AIR;
  if (/_button$|^lever$/.test(name)) return BlockType.AIR;
  if (/rail$|redstone_wire$|repeater$|comparator$/.test(name)) return BlockType.AIR;
  if (name === 'water' || name === 'lava') return BlockType.WATER;
  if (/ice$|snow_block$|powder_snow$/.test(name)) return BlockType.GLASS;
  if (/obsidian/.test(name)) return BlockType.OBSIDIAN;
  if (name === 'bedrock') return BlockType.STONE;
  if (name === 'clay') return BlockType.STONE;
  if (/pumpkin|melon/.test(name)) return BlockType.BRICK;
  if (name === 'cake' || name === 'honey_block') return BlockType.BRICK;
  if (/soul_sand|soul_soil/.test(name)) return BlockType.SAND;
  if (/end_stone/.test(name)) return BlockType.SAND;
  if (name === 'netherrack') return BlockType.STONE;
  if (name === 'iron_bars' || name === 'chain') return BlockType.STONE;
  if (name === 'ladder' || name === 'scaffolding') return BlockType.WOOD;
  if (/item_frame|painting|armor_stand/.test(name)) return BlockType.AIR;
  if (name === 'flower_pot' || /^potted_/.test(name)) return BlockType.WOOD;
  if (/banner/.test(name)) return BlockType.WOOD;
  if (/skull|_head$|_wall_head$/.test(name)) return BlockType.STONE;
  if (name === 'jukebox' || name === 'note_block') return BlockType.WOOD;
  if (name === 'enchanting_table') return BlockType.STONE;
  if (/end_portal|end_gateway|nether_portal/.test(name)) return BlockType.STONE;
  if (name === 'fire' || name === 'soul_fire') return BlockType.AIR;
  if (/^vine$|twisting_vines|weeping_vines/.test(name)) return BlockType.AIR;
  if (/coral|sea_pickle|kelp|sugar_cane/.test(name)) return BlockType.AIR;
  if (/moss_block|moss_carpet/.test(name)) return BlockType.COBBLESTONE;
  if (/^crimson_|^warped_/.test(name)) {
    if (/fungi|roots|sprout|wart/.test(name)) return BlockType.AIR;
    return BlockType.WOOD;
  }
  if (name === 'tuff' || name === 'calcite' || name === 'dripstone_block' || name === 'pointed_dripstone') return BlockType.STONE;
  if (/amethyst/.test(name)) return BlockType.GLASS;
  if (/copper|lightning_rod/.test(name)) return BlockType.STONE;
  if (/sculk/.test(name)) return BlockType.STONE;
  if (/mud_brick|^mud$/.test(name)) return BlockType.STONE;
  if (/decorated_pot/.test(name)) return BlockType.BRICK;
  if (/suspicious_sand|suspicious_gravel/.test(name)) return BlockType.SAND;
  if (/vault|trial_spawner/.test(name)) return BlockType.STONE;
  if (/stone|cobble|rock|ore|mineral/.test(name)) return BlockType.STONE;
  if (/wood|log|plank|timber/.test(name)) return BlockType.WOOD;
  if (/dirt|grass|podzol|mycelium|farmland|gravel|sand|clay/.test(name)) return BlockType.DIRT;
  if (/leaf|vine|plant|crop|seed|sapling/.test(name)) return BlockType.AIR;

  return BlockType.STONE;
}

/* ============================================
   .schem 格式解析（Sponge Schematic Format）
   v1: 根 = Schematic 字段 + Palette(Compound) + BlockData(VarInt 流)
   v2: 根 = Schematic 字段 + Palette(Compound) + BlockData(VarInt 流) + PaletteMax
   v3: 根.Schematic = { Width/Height/Length, Blocks: { Palette(Compound), Data(VarInt 流) } }
   参考: SpongePowered/Schematic-Specification versions/schematic-2.md / schematic-3.md
   ============================================ */

function _unwrapValue(x) {
  return (x && typeof x === 'object' && 'value' in x && !Array.isArray(x) && !(x instanceof Int8Array) && !(x instanceof Uint8Array)) ? x.value : x;
}

function _decodeSpongeVarInts(bytes, total, version) {
  const indices = new Int32Array(total);
  let bi = 0, oi = 0;
  while (bi < bytes.length && oi < total) {
    let value = 0, shift = 0, done = false;
    while (!done) {
      if (bi >= bytes.length) break;
      const b = bytes[bi++] & 0xff;
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) done = true;
      else {
        shift += 7;
        if (shift > 35) throw new Error('无效的 .schem：BlockData VarInt 过长');
      }
    }
    if (!done) break;
    indices[oi++] = value >>> 0;
  }
  // v1 兼容：若文件是每格 1 字节且长度恰好等于体积，按定长字节读取
  if (oi < total && version === 1 && bytes.length === total) {
    for (let i = 0; i < total; i++) indices[i] = bytes[i] & 0xff;
    return indices;
  }
  if (oi < total) {
    console.warn(`[Schematic] BlockData 解码得到 ${oi} 项，少于体积 ${total}，剩余按空气处理`);
  }
  return indices;
}

/**
 * 解析 .schem 文件（Sponge格式，NBT）
 * @param {Uint8Array} data - 文件原始字节（可能gzip压缩）
 * @returns {Promise<{width,height,length,blocks:Int8Array,format:string}>}
 */
export async function parseSchem(data) {
  const nbt = await parseNBT(data);
  const root = _unwrapValue(nbt.value ?? nbt);

  // v3 把实际载荷包在根级 Schematic 复合标签里；v1/v2 直接在根
  let v = root;
  if (root && root.Schematic && typeof root.Schematic === 'object') {
    v = _unwrapValue(root.Schematic);
  }

  const width = Number(_unwrapValue(v.Width));
  const height = Number(_unwrapValue(v.Height));
  const length = Number(_unwrapValue(v.Length));
  const blocksContainer = (v.Blocks && typeof v.Blocks === 'object')
    ? _unwrapValue(v.Blocks)
    : v;
  const blockDataRaw = blocksContainer.Data !== undefined ? blocksContainer.Data : blocksContainer.BlockData;
  const blockData = _unwrapValue(blockDataRaw);
  const paletteRaw = blocksContainer.Palette !== undefined ? blocksContainer.Palette : v.Palette;

  if (!width || !height || !length || !blockData || !paletteRaw) {
    throw new Error('无效的.schem文件：缺少 Width/Height/Length 或 Palette/Data(BlockData) 字段');
  }

  let version = parseInt(_unwrapValue(v.Version ?? root.Version ?? 0), 10) || 0;
  if (!version) {
    // 有 Blocks 容器 / 无 BlockData 字段的结构视为 Sponge v3
    version = (v.Blocks && blocksContainer.Data !== undefined) ? 3 : 1;
  }

  const total = width * height * length;
  if (!Number.isFinite(total) || total <= 0) throw new Error('无效的.schem文件：尺寸非法');

  // 构建 palette: 索引 → BlockType（Sponge v1-v3 Palette 均为 Compound：状态串 → 索引）
  const palette = [];
  const p = _unwrapValue(paletteRaw);
  if (Array.isArray(p)) {
    // 兼容旧实现/非标准文件：List of Compound {Name, Properties}
    for (let i = 0; i < p.length; i++) {
      const entry = _unwrapValue(p[i]);
      const name = _unwrapValue(entry?.Name) || 'minecraft:stone';
      palette[i] = mapBlockState(name);
    }
  } else if (p && typeof p === 'object') {
    for (const key in p) {
      const idx = Number(_unwrapValue(p[key]));
      if (!Number.isFinite(idx) || idx < 0) continue;
      palette[idx] = mapBlockState(key);
    }
  }

  // 将 BlockData（VarInt 编码的 palette 索引流）转换为 BlockType 数组
  const indices = _decodeSpongeVarInts(blockData, total, version);
  const blocks = new Int8Array(total);
  for (let i = 0; i < total; i++) {
    const paletteIdx = indices[i];
    blocks[i] = palette[paletteIdx] !== undefined ? palette[paletteIdx] : BlockType.STONE;
  }

  return { width, height, length, blocks, format: 'schem_v' + version, paletteSize: palette.length };
}

/* ============================================
   .litematic 格式解析（Litematica mod格式）
   多Region，每个Region有BlockStatePalette(List) + BlockStates(LongArray，位压缩)
   ============================================ */

/**
 * 从位压缩的LongArray中提取指定索引的palette索引
 * ★ LitematicaBitArray 是「连续 64 位位流」：一个值可能跨两个 long 边界，
 *   且 bitsPerIndex 最小为 2（palette 只有 1~2 项时也按 2 位存，而非 1 位）。
 *   参考: maruohon/litematica LitematicaBitArray.getAt；
 *        froyln/schem-convert-lib lib/blockstates.js ParseLitematicaBitArray。
 */
function _extractPaletteIndex(longArray, index, bitsPerIndex) {
  if (bitsPerIndex <= 0) bitsPerIndex = 2;
  if (bitsPerIndex >= 64) return 0;
  const bits = BigInt(bitsPerIndex);
  const startOffset = BigInt(index) * bits;
  const startArrIndex = Number(startOffset >> 6n);
  const endArrIndex = Number((startOffset + bits - 1n) >> 6n);
  const startBitOffset = Number(startOffset & 63n);
  if (startArrIndex >= longArray.length) return 0;
  const uint64 = (v) => BigInt.asUintN(64, BigInt(v));
  const mask = (1n << bits) - 1n;
  const startVal = uint64(longArray[startArrIndex]);
  if (startArrIndex === endArrIndex) {
    return Number((startVal >> BigInt(startBitOffset)) & mask);
  }
  if (endArrIndex >= longArray.length) return 0;
  const endVal = uint64(longArray[endArrIndex]);
  const bitsInStart = 64 - startBitOffset;
  const combined = (startVal >> BigInt(startBitOffset)) | (endVal << BigInt(bitsInStart));
  return Number(combined & mask);
}

/**
 * 解析 .litematic 文件（Litematica格式，NBT）
 * 将所有Region合并为一个统一的blocks数组
 * @param {Uint8Array} data - 文件原始字节（可能gzip压缩）
 * @returns {Promise<{width,height,length,blocks:Int8Array,format:string,regions:Array}>}
 */
export async function parseLitematic(data) {
  const nbt = await parseNBT(data);
  const v = nbt.value;

  if (!v.Regions) {
    throw new Error('无效的.litematic文件：缺少 Regions 字段');
  }

  const regionsObj = v.Regions.value || v.Regions;
  const regionNames = Object.keys(regionsObj);

  if (regionNames.length === 0) {
    throw new Error('无效的.litematic文件：Regions为空');
  }

  // 计算所有Region的外包盒
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const regionInfos = [];

  // 辅助：从 Compound{x,y,z} 或 IntArray[x,y,z] 中提取坐标
  function extractXYZ(obj) {
    if (!obj) return [0, 0, 0];
    if (Array.isArray(obj)) return [obj[0] ?? 0, obj[1] ?? 0, obj[2] ?? 0];
    const x = obj.x?.value ?? obj.x ?? 0;
    const y = obj.y?.value ?? obj.y ?? 0;
    const z = obj.z?.value ?? obj.z ?? 0;
    return [x, y, z];
  }

  for (const name of regionNames) {
    const region = regionsObj[name]?.value || regionsObj[name];
    const sizeRaw = region.Size?.value || region.Size;
    const posRaw = region.Position?.value || region.Position;
    const [rawSx, rawSy, rawSz] = extractXYZ(sizeRaw);
    const [rawPx, rawPy, rawPz] = extractXYZ(posRaw);    // 【修复】Litematica中负数Size表示向负方向延伸，取绝对值并调整Position为最小角
    const sx = Math.abs(rawSx);
    const sy = Math.abs(rawSy);
    const sz = Math.abs(rawSz);
    const px = Math.min(rawPx, rawPx + rawSx);
    const py = Math.min(rawPy, rawPy + rawSy);
    const pz = Math.min(rawPz, rawPz + rawSz);

    regionInfos.push({ name, size: {x:sx,y:sy,z:sz}, pos: {x:px,y:py,z:pz}, region });
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    minZ = Math.min(minZ, pz);
    maxX = Math.max(maxX, px + sx);
    maxY = Math.max(maxY, py + sy);
    maxZ = Math.max(maxZ, pz + sz);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const length = maxZ - minZ;
  const total = width * height * length;
  const blocks = new Int8Array(total);

  // 逐个Region解析并写入合并数组
  for (const info of regionInfos) {
    const { region, size, pos } = info;
    const paletteList = region.BlockStatePalette?.value || region.BlockStatePalette || [];
    const blockStates = region.BlockStates?.value || region.BlockStates;

    // 构建palette
    const palette = [];
    for (let i = 0; i < paletteList.length; i++) {
      const entry = paletteList[i]?.value || paletteList[i];
      const name = entry?.Name?.value || entry?.Name || 'minecraft:stone';
      palette[i] = mapBlockState(name);
    }

    if (!blockStates || blockStates.length === 0 || palette.length === 0) continue;

    const bitsPerIndex = Math.max(2, Math.ceil(Math.log2(Math.max(2, palette.length))));
    const regionTotal = size.x * size.y * size.z;

    for (let i = 0; i < regionTotal; i++) {
      const lx = i % size.x;
      const ly = Math.floor(i / (size.x * size.z));
      const lz = Math.floor((i % (size.x * size.z)) / size.x);
      const paletteIdx = _extractPaletteIndex(blockStates, i, bitsPerIndex);
      const blockType = palette[paletteIdx] !== undefined ? palette[paletteIdx] : BlockType.STONE;
      if (blockType === BlockType.AIR) continue;

      const wx = pos.x - minX + lx;
      const wy = pos.y - minY + ly;
      const wz = pos.z - minZ + lz;
      if (wx < 0 || wx >= width || wy < 0 || wy >= height || wz < 0 || wz >= length) continue;
      const globalIdx = wx + wz * width + wy * width * length;
      blocks[globalIdx] = blockType;
    }
  }

  return {
    width, height, length, blocks,
    format: 'litematic',
    regions: regionInfos.map(r => ({ name: r.name, size: r.size, pos: r.pos })),
    regionCount: regionInfos.length,
  };
}

/* ============================================
   统一格式检测和解析入口
   ============================================ */

/**
 * 检测蓝图文件格式
 * @param {Uint8Array} data - 文件原始字节
 * @param {string} filename - 文件名（用于扩展名判断）
 * @returns {string} 'schematic' | 'schem' | 'litematic' | 'unknown'
 */
export function detectBlueprintFormat(data, filename = '') {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'schematic') return 'schematic';
  if (ext === 'schem') return 'schem';
  if (ext === 'litematic') return 'litematic';

  // 无法从扩展名判断时，解析NBT结构检测
  try {
    // 同步解析前几个字节判断gzip
    // 这里只能用parseNBT异步检测，调用方应优先用扩展名
    return 'schematic'; // 默认回退
  } catch (e) {
    return 'unknown';
  }
}

/**
 * 统一解析蓝图文件（自动检测格式）
 * @param {Uint8Array} data - 文件原始字节（可能gzip压缩）
 * @param {string} filename - 文件名（用于格式检测）
 * @returns {Promise<{width,height,length,blocks:Int8Array,format:string}>}
 */
export async function parseBlueprint(data, filename = '') {
  const format = detectBlueprintFormat(data, filename);
  switch (format) {
    case 'schematic':
      return await parseSchematic(data);
    case 'schem':
      return await parseSchem(data);
    case 'litematic':
      return await parseLitematic(data);
    default:
      // 尝试依次解析
      try { return await parseSchematic(data); } catch (e1) {
        try { return await parseSchem(data); } catch (e2) {
          try { return await parseLitematic(data); } catch (e3) {
            throw new Error('无法识别的蓝图格式，请使用 .schematic / .schem / .litematic 文件');
          }
        }
      }
  }
}

/* ============================================
   高级导入（block-mapper 精确映射）—— 阶段3追加
   只做加法：不修改上面任何已有函数/变量。
   与旧 importSchematicToWorld 的唯一区别：
     方块映射改用 mapMinecraftBlock / mapBlockWithOrientation，
     使楼梯/台阶/栅栏/梯子/活板门/栅栏门落到阶段1新增的专用类型(77-90)，
     而不再一律回退为 WOOD(5) / STONE(3)。
   ============================================ */

/**
 * 判断 schematic 的 blocks 是否已经是本引擎 BlockType（而非 Minecraft 原始数字ID）。
 * .schem / .litematic 在 parse 阶段已通过 mapBlockState 把 palette 映射为 BlockType，
 * 其返回对象带 .format 字段；旧版 .schematic 返回原始 MC 数字ID（带 .materials/.data）。
 * @param {object} schematic
 * @returns {boolean}
 */
function _blocksAlreadyMapped(schematic) {
  return typeof schematic?.format === 'string' &&
    (schematic.format.indexOf('schem') === 0 || schematic.format === 'litematic');
}

/**
 * 高级导入：使用 block-mapper 精确映射方块。
 * 参数与返回值与 importSchematicToWorld 一致。
 * @param {object} schematic - parseSchematic / parseSchem / parseLitematic / parseBlueprint 的返回值
 * @param {object} world - World实例（需实现 setBlock / ensureChunkAt / chunks / chunkKey / _rebuildChunk）
 * @param {object} options - 导入选项
 * @param {number} options.originX - 导入原点X（默认0）
 * @param {number} options.originY - 导入原点Y（默认14）
 * @param {number} options.originZ - 导入原点Z（默认0）
 * @param {boolean} options.skipAir - 是否跳过空气（默认true）
 * @param {number} options.maxHeight - 最大高度限制（默认CHUNK_HEIGHT）
 * @param {object} [options.clipBounds] - 可选 X/Z 裁剪范围 {minX,maxX,minZ,maxZ}；超出范围方块计入 clipped，不创建范围外区块
 * @param {function} [options.onBlock] - 可选回调({x,y,z,type,orientation})，用于透出楼梯/台阶/门等朝向
 * @returns {{total,placed,skipped,clipped,width,height,length,rebuiltChunks}}
 */
export function importSchematicAdvanced(schematic, world, options = {}) {
  const {
    originX = 0,
    originY = 14,
    originZ = 0,
    skipAir = true,
    maxHeight = CHUNK_HEIGHT,
    clipBounds = null,
    onBlock = null,
  } = options;

  const { width, height, length, blocks } = schematic;
  const alreadyMapped = _blocksAlreadyMapped(schematic);
  const dataArr = schematic.data || null;   // 旧版 .schematic 的 data 字节（朝向）

  let total = 0, placed = 0, skipped = 0, clipped = 0;

  // 确保目标区域有区块存在（与 importSchematicToWorld 一致）；有裁剪范围时只创建裁剪内的区块，
  // 避免在影棚固定地皮外通过 ensureChunkAt 生成长出默认地形的区块。
  const chunkSize = 16;
  const worldMinX = clipBounds ? Math.max(originX, clipBounds.minX) : originX;
  const worldMaxX = clipBounds ? Math.min(originX + width - 1, clipBounds.maxX) : originX + width - 1;
  const worldMinZ = clipBounds ? Math.max(originZ, clipBounds.minZ) : originZ;
  const worldMaxZ = clipBounds ? Math.min(originZ + length - 1, clipBounds.maxZ) : originZ + length - 1;
  if (worldMinX <= worldMaxX && worldMinZ <= worldMaxZ) {
    const minCx = Math.floor(worldMinX / chunkSize);
    const maxCx = Math.floor(worldMaxX / chunkSize);
    const minCz = Math.floor(worldMinZ / chunkSize);
    const maxCz = Math.floor(worldMaxZ / chunkSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        if (world.ensureChunkAt) world.ensureChunkAt(cx * chunkSize, cz * chunkSize);
      }
    }
  }

  // 逐方块映射并收集批量写入项；收尾一次 buildStructureInstant 写入并重建受影响区块
  // schematic索引: index = x + z * width + y * width * length
  const placeOps = [];
  const placedChunks = new Set();
  for (let y = 0; y < height; y++) {
    const worldY = originY + y;
    if (worldY < 0 || worldY >= maxHeight) {
      clipped += width * length;
      continue;
    }
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = x + z * width + y * width * length;
        total++;

        let blockType;
        if (alreadyMapped) {
          // .schem/.litematic：parse 阶段已映射为 BlockType，直接使用
          blockType = blocks[idx];
          if (skipAir && blockType === BlockType.AIR) { skipped++; continue; }
        } else {
          // 旧版 .schematic：MC 数字ID → block-mapper 精确映射
          const mcId = blocks[idx] & 0xff;
          if (skipAir && mcId === 0) { skipped++; continue; }
          const dataByte = dataArr ? (dataArr[idx] & 0x0f) : 0;
          // mapBlockWithOrientation 同时返回 type 与朝向；
          // 当前引擎方块格式仅 {x,y,z,type}，朝向经 onBlock 回调透出（不写入 world.setBlock）
          const mapped = mapBlockWithOrientation(mcId, dataByte);
          blockType = mapped.type;
          if (blockType === BlockType.AIR) { skipped++; continue; }
          if (onBlock && mapped.orientation) {
            try { onBlock({ x: originX + x, y: worldY, z: originZ + z, type: blockType, orientation: mapped.orientation }); } catch (e) { /* 回调异常不阻断导入 */ }
          }
        }

        if (blockType === BlockType.AIR) { skipped++; continue; }
        const wx = originX + x, wz = originZ + z;
        if (clipBounds && (wx < clipBounds.minX || wx > clipBounds.maxX || wz < clipBounds.minZ || wz > clipBounds.maxZ)) {
          clipped++;
          continue;
        }
        placeOps.push({ x: wx, y: worldY, z: wz, type: blockType });
        placed++;
        placedChunks.add(Math.floor(wx / chunkSize) + ',' + Math.floor(wz / chunkSize));
      }
    }
  }
  applyWorldBatch(world, placeOps);
  const rebuiltChunks = [...placedChunks];

  return { total, placed, skipped, clipped, width, height, length, rebuiltChunks: rebuiltChunks.length };
}

/**
 * 便捷函数：自动检测格式 → 解析 → 高级导入。
 * @param {Uint8Array} data - 文件原始字节
 * @param {string} filename - 文件名（用于格式检测）
 * @param {object} world - World实例
 * @param {object} options - 导入选项（同 importSchematicAdvanced）
 * @returns {Promise<object>} 导入统计
 */
export async function parseAndImportAdvanced(data, filename, world, options = {}) {
  const parsed = await parseBlueprint(data, filename);
  return importSchematicAdvanced(parsed, world, options);
}

/**
 * 统计 schematic 中方块类型分布，报告有多少方块命中了新精确映射
 * （楼梯/台阶/栅栏/梯子/活板门/栅栏门，BlockType 77-90）。
 * 旧版 .schematic 会对每个方块调用 mapMinecraftBlock 得到 BlockType 后再分类；
 * .schem/.litematic 的 blocks 已是 BlockType，直接分类。
 *
 * @param {object} schematic - parseSchematic / parseBlueprint 的返回值
 * @returns {{totalNonAir:number, stairCount:number, slabCount:number, fenceCount:number,
 *            ladderCount:number, trapdoorCount:number, fenceGateCount:number,
 *            stoneCount:number, woodCount:number, otherCount:number}}
 */
export function getAdvancedMappingStats(schematic) {
  const { width, height, length, blocks } = schematic;
  const alreadyMapped = _blocksAlreadyMapped(schematic);

  const stats = {
    totalNonAir: 0,
    stairCount: 0,
    slabCount: 0,
    fenceCount: 0,
    ladderCount: 0,
    trapdoorCount: 0,
    fenceGateCount: 0,
    stoneCount: 0,
    woodCount: 0,
    otherCount: 0,
  };

  if (!blocks) return stats;

  for (let i = 0; i < blocks.length; i++) {
    const raw = blocks[i];
    let type;
    if (alreadyMapped) {
      type = raw;                       // 已是 BlockType
      if (type === BlockType.AIR) continue;
    } else {
      const mcId = raw & 0xff;          // MC 数字ID
      if (mcId === 0) continue;
      type = mapMinecraftBlock(mcId);
      if (type === BlockType.AIR) continue;
    }

    stats.totalNonAir++;

    switch (type) {
      case BlockType.OAK_STAIRS:
      case BlockType.SPRUCE_STAIRS:
      case BlockType.BRICK_STAIRS:
      case BlockType.STONE_STAIRS:
        stats.stairCount++; break;
      case BlockType.OAK_SLAB:
      case BlockType.STONE_SLAB:
      case BlockType.BRICK_SLAB:
        stats.slabCount++; break;
      case BlockType.OAK_FENCE:
      case BlockType.SPRUCE_FENCE:
      case BlockType.STONE_BRICK_WALL:
        stats.fenceCount++; break;
      case BlockType.LADDER:
        stats.ladderCount++; break;
      case BlockType.OAK_TRAPDOOR:
      case BlockType.IRON_TRAPDOOR:
        stats.trapdoorCount++; break;
      case BlockType.OAK_FENCE_GATE:
        stats.fenceGateCount++; break;
      case BlockType.STONE:
        stats.stoneCount++; break;
      case BlockType.WOOD:
        stats.woodCount++; break;
      default:
        stats.otherCount++; break;
    }
  }

  return stats;
}
