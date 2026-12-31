/**
 * AI生成建筑 → .schematic 蓝图导出器
 * 功能：JSON指令(setblock/fill) → 3D方块数组 → Minecraft 1.12数字ID → NBT序列化 → gzip压缩
 * 依赖：Node.js内置zlib
 */
import zlib from 'zlib';

/* ============================================
   Minecraft 1.12 方块名 → 数字ID 反向映射
   （仅包含AI提示词中列出的方块）
   ============================================ */
const NAME_TO_ID = {
  // 石头类
  'stone': 1, 'cobblestone': 4, 'stone_bricks': 98, 'mossy_stone_bricks': 98,
  'deepslate': 1, 'blackstone': 1, 'basalt': 1, 'andesite': 1, 'diorite': 1,
  'granite': 1, 'calcite': 1, 'tuff': 1,
  // 木板类
  'oak_planks': 5, 'spruce_planks': 5, 'birch_planks': 5, 'jungle_planks': 5,
  'acacia_planks': 5, 'dark_oak_planks': 5, 'mangrove_planks': 5, 'cherry_planks': 5,
  'crimson_planks': 5, 'warped_planks': 5,
  // 木头
  'oak_log': 17, 'spruce_log': 17, 'birch_log': 17,
  // 木部件
  'oak_fence': 85, 'oak_door': 64, 'oak_trapdoor': 96, 'oak_stairs': 53, 'oak_slab': 126,
  // 建筑
  'glass': 20, 'obsidian': 49, 'crafting_table': 58, 'bookshelf': 47,
  'tnt': 46, 'furnace': 61, 'chest': 54,
  // 矿物块
  'iron_block': 42, 'gold_block': 41, 'diamond_block': 57, 'emerald_block': 133,
  'lapis_block': 22, 'redstone_block': 152, 'coal_block': 173, 'copper_block': 1,
  // 羊毛
  'white_wool': 35, 'red_wool': 35, 'blue_wool': 35, 'green_wool': 35,
  'yellow_wool': 35, 'black_wool': 35,
  // 自然
  'grass_block': 2, 'dirt': 3, 'sand': 12, 'gravel': 13, 'clay': 82,
  'terracotta': 159, 'glowstone': 89, 'netherrack': 87, 'end_stone': 121,
  'quartz_block': 155, 'prismarine': 1, 'amethyst_block': 1, 'mud_bricks': 1,
  'soul_sand': 88, 'bone_block': 1, 'moss_block': 1, 'sponge': 19,
  // 装饰
  'brick': 45, 'water': 8, 'leaves': 18, 'torch': 50, 'ladder': 65,
};

/**
 * 将minecraft:方块名转换为Minecraft 1.12数字ID
 */
export function blockNameToId(blockName) {
  if (!blockName || typeof blockName !== 'string') return 1; // 默认石头
  // 去掉namespace
  let name = blockName;
  const colonIdx = name.indexOf(':');
  if (colonIdx >= 0) name = name.substring(colonIdx + 1);
  // 去掉properties
  const bracketIdx = name.indexOf('[');
  if (bracketIdx >= 0) name = name.substring(0, bracketIdx);
  name = name.trim().toLowerCase();
  if (name === 'air' || name === 'cave_air' || name === 'void_air') return 0;
  const id = NAME_TO_ID[name];
  return id !== undefined ? id : 1; // 未映射的默认石头
}

/* ============================================
   NBT 序列化器（写入 .schematic 格式）
   ============================================ */

class NBTWriter {
  constructor() {
    this.buffer = Buffer.alloc(1024 * 1024); // 1MB初始缓冲
    this.offset = 0;
  }

  _ensure(size) {
    if (this.offset + size > this.buffer.length) {
      const newSize = Math.max(this.buffer.length * 2, this.offset + size);
      const newBuf = Buffer.alloc(newSize);
      this.buffer.copy(newBuf);
      this.buffer = newBuf;
    }
  }

  writeByte(val) {
    this._ensure(1);
    this.buffer.writeInt8(val & 0xff, this.offset);
    this.offset += 1;
  }

  writeShort(val) {
    this._ensure(2);
    this.buffer.writeInt16BE(val & 0xffff, this.offset);
    this.offset += 2;
  }

  writeInt(val) {
    this._ensure(4);
    this.buffer.writeInt32BE(val | 0, this.offset);
    this.offset += 4;
  }

  writeLong(val) {
    this._ensure(8);
    // 写入高32位和低32位
    const high = Math.floor(val / 0x100000000);
    const low = val & 0xffffffff;
    this.buffer.writeInt32BE(high, this.offset);
    this.buffer.writeInt32BE(low, this.offset + 4);
    this.offset += 8;
  }

  writeFloat(val) {
    this._ensure(4);
    this.buffer.writeFloatBE(val, this.offset);
    this.offset += 4;
  }

  writeDouble(val) {
    this._ensure(8);
    this.buffer.writeDoubleBE(val, this.offset);
    this.offset += 8;
  }

  writeString(str) {
    const buf = Buffer.from(str, 'utf8');
    this.writeShort(buf.length);
    this._ensure(buf.length);
    buf.copy(this.buffer, this.offset);
    this.offset += buf.length;
  }

  writeByteArray(arr) {
    this.writeInt(arr.length);
    this._ensure(arr.length);
    for (let i = 0; i < arr.length; i++) {
      this.buffer.writeInt8(arr[i] & 0xff, this.offset + i);
    }
    this.offset += arr.length;
  }

  // 写入命名标签（类型+名字+值）
  writeNamedTag(type, name) {
    this.writeByte(type);
    this.writeString(name);
  }

  // 写入Compound结束标记
  writeEnd() {
    this.writeByte(0);
  }

  getBuffer() {
    return this.buffer.subarray(0, this.offset);
  }
}

/* ============================================
   JSON指令 → .schematic 转换
   ============================================ */

/**
 * 将AI生成的JSON指令转换为.schematic文件（gzip压缩的NBT）
 * @param {Array} structures - [{block,type,x,y,z,toX,toY,toZ}]
 * @param {object} options - {description, scale}
 * @returns {Promise<Buffer>} gzip压缩的.schematic字节
 */
export async function structuresToSchematic(structures, options = {}) {
  if (!structures || !Array.isArray(structures) || structures.length === 0) {
    throw new Error('无有效建筑数据');
  }

  // 1. 计算边界
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  for (const s of structures) {
    if (!s || !s.block) continue;
    const x = Number(s.x) || 0, y = Number(s.y) || 0, z = Number(s.z) || 0;
    if (s.type === 'fill') {
      const tx = Number(s.toX) || x, ty = Number(s.toY) || y, tz = Number(s.toZ) || z;
      minX = Math.min(minX, x); maxX = Math.max(maxX, tx);
      minY = Math.min(minY, y); maxY = Math.max(maxY, ty);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, tz);
    } else {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }

  if (minX === Infinity) throw new Error('无法计算建筑边界');

  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const length = maxZ - minZ + 1;
  const volume = width * height * length;

  // 2. 展开为3D方块数组（数字ID）
  const blocks = new Int8Array(volume).fill(0); // 0=air
  const data = new Int8Array(volume).fill(0); // 元数据

  const idx = (x, y, z) => (y * length + z) * width + x;

  for (const s of structures) {
    if (!s || !s.block) continue;
    const blockId = blockNameToId(s.block);
    if (blockId === 0) continue; // 跳过空气
    const x = Math.max(0, Number(s.x) || 0) - minX;
    const y = Math.max(0, Number(s.y) || 0) - minY;
    const z = Math.max(0, Number(s.z) || 0) - minZ;

    if (s.type === 'fill') {
      const tx = Math.min(width - 1, (Number(s.toX) || x) - minX);
      const ty = Math.min(height - 1, (Number(s.toY) || y) - minY);
      const tz = Math.min(length - 1, (Number(s.toZ) || z) - minZ);
      for (let yy = y; yy <= ty; yy++) {
        for (let zz = z; zz <= tz; zz++) {
          for (let xx = x; xx <= tx; xx++) {
            blocks[idx(xx, yy, zz)] = blockId;
          }
        }
      }
    } else {
      if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < length) {
        blocks[idx(x, y, z)] = blockId;
      }
    }
  }

  // 3. 构建NBT结构（.schematic格式）
  const writer = new NBTWriter();

  // 根Compound（无类型标记，直接写名字+内容）
  writer.writeNamedTag(10, 'Schematic'); // TAG_Compound

  // 基本字段
  writer.writeNamedTag(2, 'Width'); writer.writeShort(width);
  writer.writeNamedTag(2, 'Height'); writer.writeShort(height);
  writer.writeNamedTag(2, 'Length'); writer.writeShort(length);

  // 方块数据
  writer.writeNamedTag(7, 'Blocks'); writer.writeByteArray(blocks);
  writer.writeNamedTag(7, 'Data'); writer.writeByteArray(data);

  // 元数据
  writer.writeNamedTag(8, 'Materials'); writer.writeString('Alpha');
  writer.writeNamedTag(4, 'TimeCreated'); writer.writeLong(Date.now());

  // 描述信息（存为字符串）
  if (options.description) {
    // .schematic没有标准描述字段，存在TileEntities中或省略
    // 这里不添加非标准字段，保持兼容性
  }

  // 空的TileEntities列表
  writer.writeNamedTag(9, 'TileEntities');
  writer.writeByte(10); // List类型: Compound
  writer.writeInt(0); // 空列表

  writer.writeEnd(); // 结束Schematic compound

  // 4. gzip压缩
  const rawBuffer = writer.getBuffer();
  const gzipped = zlib.gzipSync(rawBuffer);

  return {
    buffer: gzipped,
    width, height, length,
    blockCount: blocks.filter(b => b !== 0).length,
  };
}

/**
 * 计算建筑统计信息
 */
export function getStructureStats(structures) {
  if (!structures || !Array.isArray(structures)) return null;
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  let blockCount = 0, fillCount = 0, setblockCount = 0;
  for (const s of structures) {
    if (!s || !s.block) continue;
    const x = Number(s.x) || 0, y = Number(s.y) || 0, z = Number(s.z) || 0;
    if (s.type === 'fill') {
      fillCount++;
      const tx = Number(s.toX) || x, ty = Number(s.toY) || y, tz = Number(s.toZ) || z;
      blockCount += Math.max(0, tx - x + 1) * Math.max(0, ty - y + 1) * Math.max(0, tz - z + 1);
      minX = Math.min(minX, x); maxX = Math.max(maxX, tx);
      minY = Math.min(minY, y); maxY = Math.max(maxY, ty);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, tz);
    } else {
      setblockCount++;
      blockCount++;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  if (blockCount === 0) return null;
  return {
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    length: maxZ - minZ + 1,
    blockCount, fillCount, setblockCount,
  };
}
