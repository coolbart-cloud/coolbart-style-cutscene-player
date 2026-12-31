/**
 * voxel.js — Q 版体素人偶几何构建辅助（头大身小）
 *
 * 本批次说明（反思）：
 *   原项目 js/voxel.js（56KB）是 Minecraft 区块 / 世界生成引擎
 *   （CHUNK_SIZE=16、SimplexNoise、doze 文字墙），与人偶体素身体无关，
 *   prototype.html 也从未 import 它。直接照搬会拖入 noise.js / navigator / 区块逻辑，
 *   让 index.html 跑不起来。因此这里按 prototype.html 的 mkBox / 配色 / Q 版比例
 *   抽离为人偶专用的体素辅助模块。
 */
import * as THREE from 'three';
import { SimplexNoise } from './noise.js?v=202612292140';

/** 体素格边长（与 skeleton-manifest 里 localOffset 的单位 s 一致） */
export const VOXEL_SIZE = 0.3;

/** Q 版人偶配色（贴身内层层，真实服装在外再扩一层） */
export const PALETTE = Object.freeze({
  SKIN:   0xF0C8A0,   // 肤色（脸/下巴）
  SHIRT:  0x5B7A9D,   // 贴身内衣（胸/腰）哑光蓝灰
  PANTS:  0x4A5568,   // 贴身裤
  HAIR:   0x2C2C2C,
  HAND_L: 0xff4444,   // 左手=红（手性标记）
  HAND_R: 0x4488ff,   // 右手=蓝（手性标记）
  BOOT:   0x3A3A3A,
  EYE:    0x1A1A1A,   // 眼睛（深色小块）
});

/**
 * 生成一个体素方块 Mesh。
 * @param {number} w,h,d  以体素格 s 为单位的尺寸
 * @param {number} color  颜色
 * @param {number} x,y,z  以体素格 s 为单位的局部位置（默认 0）
 * @returns {THREE.Mesh}
 */
export function makeVoxelBox(w, h, d, color, x = 0, y = 0, z = 0) {
  const s = VOXEL_SIZE;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w * s, h * s, d * s),
    new THREE.MeshLambertMaterial({ color }),
  );
  mesh.position.set(x * s, y * s, z * s);
  return mesh;
}

/**
 * 收分柱体（路线甲身体细化专用）：上下截面可不同宽厚，顶点数与方块一致（4 角），
 * 保持体素低面感；轴向沿局部 -Y（与肢体 pivot 下垂方向一致）。
 * wTop/dTop 为上端截面宽厚（体素格），wBot/dBot 为下端；h 为段长；centerY 为段在 pivot 下的中心偏移。
 * 仅几何形状变化，不改动 pivot 挂点、层级与分区着色。
 */
export function makeVoxelTaper(wTop, dTop, wBot, dBot, h, color, centerY = 0, x = 0, z = 0) {
  const s = VOXEL_SIZE;
  const topY = centerY * s + (h * s) / 2;
  const botY = centerY * s - (h * s) / 2;
  const wt = (wTop * s) / 2, dt = (dTop * s) / 2;
  const wb = (wBot * s) / 2, db = (dBot * s) / 2;
  const verts = new Float32Array([
    // 顶截面 4 角（宽=X，厚=Z）
    -wt, topY, -dt,  wt, topY, -dt,  wt, topY, dt,  -wt, topY, dt,
    // 底截面 4 角
    -wb, botY, -db,  wb, botY, -db,  wb, botY, db,  -wb, botY, db,
  ]);
  const idx = [
    0, 2, 1, 0, 3, 2,       // 顶（绕序翻正：法线朝外）
    4, 5, 6, 4, 6, 7,       // 底（绕序翻正）
    0, 5, 4, 0, 1, 5,       // 前
    1, 6, 5, 1, 2, 6,       // 右
    2, 7, 6, 2, 3, 7,       // 后
    3, 4, 7, 3, 0, 4,       // 左
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
  mesh.position.set(x * s, 0, z * s);
  return mesh;
}

/**
 * 生成一个体素平板（用于披风这类双面片）。
 */
export function makeVoxelPlane(w, h, color, opts = {}) {
  const s = VOXEL_SIZE;
  const mat = new THREE.MeshLambertMaterial({
    color,
    transparent: opts.opacity !== undefined,
    opacity: opts.opacity !== undefined ? opts.opacity : 1.0,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w * s, h * s), mat);
}

/**
 * 低面关节球（路线甲身体细化专用）：八面体（4 面锥合成），顶点数与方块同量级，
 * 保持体素低面感；半径 r 为体素格。贴在肘/膝/腕/踝/肩 pivot 上填缝，替代方块关节。
 * 仅几何形状变化，不改动 pivot 挂点、层级与分区着色。
 */
export function makeVoxelJoint(r, color, x = 0, y = 0, z = 0) {
  const s = VOXEL_SIZE;
  const v = r * s;
  const verts = new Float32Array([
    0, v, 0,   0, 0, v,   -v, 0, 0,   0, 0, -v,   v, 0, 0,   0, -v, 0,
  ]);
  const idx = [
    0, 2, 1,  0, 3, 2,  0, 4, 3,  0, 1, 4,   // 上四棱（绕序翻正：法线朝外）
    5, 1, 2,  5, 2, 3,  5, 3, 4,  5, 4, 1,   // 下四棱
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
  mesh.position.set(x * s, y * s, z * s);
  return mesh;
}

/**
 * 三段截面台体（肌肉肚专用）：顶 / 中 / 底三截面宽厚独立，轴向沿局部 -Y。
 * 中截面可大于两端，形成上臂、大腿、小腿中段的肌肉隆起，替代两段 taper 的直筒收分。
 * 顶点 12（3 截面 × 4 角），低面数；仅几何形状变化，不改动 pivot 挂点、层级与分区着色。
 * wTop/dTop 上端、wMid/dMid 中段、wBot/dBot 下端截面（格）；h 段长；centerY 段中心偏移。
 */
export function makeVoxelLoft(wTop, dTop, wMid, dMid, wBot, dBot, h, color, centerY = 0, x = 0, z = 0) {
  const s = VOXEL_SIZE;
  const topY = centerY * s + (h * s) / 2;
  const midY = centerY * s;
  const botY = centerY * s - (h * s) / 2;
  const ring = (w, d, y) => {
    const hw = (w * s) / 2, hd = (d * s) / 2;
    return [-hw, y, -hd,  hw, y, -hd,  hw, y, hd,  -hw, y, hd];
  };
  const verts = new Float32Array([
    ...ring(wTop, dTop, topY),  // 0..3
    ...ring(wMid, dMid, midY),  // 4..7
    ...ring(wBot, dBot, botY),  // 8..11
  ]);
  const idx = [
    0, 2, 1, 0, 3, 2,       // 顶（法线朝外，同 taper 顶）
    8, 9, 10, 8, 10, 11,    // 底（绕序翻正）
  ];
  // 四侧边，每边分「顶→中」「中→底」两段，每段 2 三角。
  for (let k = 0; k < 4; k++) {
    const a = k, b = (k + 1) % 4;
    const ma = 4 + k, mb = 4 + b;
    const ba = 8 + k, bb = 8 + b;
    idx.push(a, mb, ma,  a, b, mb);       // 上段
    idx.push(ma, mb, bb,  ma, bb, ba);    // 下段
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
  mesh.position.set(x * s, 0, z * s);
  return mesh;
}

/**
 * 八角截面棱柱（圆角矩形截面）：把直角方柱的四个角各切去一小段，截面成八边形，
 * 轮廓比 Box 更柔、仍保持低面多边形感；轴向沿局部 -Y。用于掌 / 头 / 四肢等需要微弧的体块。
 * w/d 为外接宽厚（格），h 段长，centerY 段中心偏移，cut 角切比例（0~0.35）。
 * 仅几何形状变化，不改动 pivot 挂点、层级与分区着色。
 */
export function makeVoxelPrism(w, d, h, color, centerY = 0, x = 0, z = 0, cut = 0.18) {
  const s = VOXEL_SIZE;
  const topY = centerY * s + (h * s) / 2;
  const botY = centerY * s - (h * s) / 2;
  const hw = (w * s) / 2, hd = (d * s) / 2;
  const c = Math.min(hw, hd) * Math.min(cut, 0.35);
  const ring = [
    [-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c],
    [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c],
  ];
  const verts = new Float32Array([
    ...ring.flatMap(([px, pz]) => [px, topY, pz]),   // 0..7
    ...ring.flatMap(([px, pz]) => [px, botY, pz]),  // 8..15
    0, topY, 0,                                       // 16 顶心
    0, botY, 0,                                       // 17 底心
  ]);
  const idx = [];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    idx.push(16, j, i);            // 顶面扇心
    idx.push(17, 8 + i, 8 + j);    // 底面扇心
    idx.push(i, j, 8 + j, i, 8 + j, 8 + i);  // 侧面
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
  mesh.position.set(x * s, 0, z * s);
  return mesh;
}

/* ============================================================
 * 世界引擎层：区块存储 / 噪声地形 / 碰撞判定 / BFS 寻路（C2 最小可行版）
 * ------------------------------------------------------------
 * 原项目 voxel.js（56KB）是完整 Minecraft 区块引擎（纹理图集、树木/水网格、
 * 逐帧流式重建）。本 tailorrig 工作台按手册 14 重写为数据层 MVP：
 *   - 区块 16×16×256，Uint8Array 存方块类型 id，按需懒加载；
 *   - noise.js FBM 高度图，地面 0~30 起伏，SEA_LEVEL=20 为水面；
 *   - isSolid：AIR/WATER 非固体，1~76 固体；findPath 局部受限 BFS；
 *   - 可视网格/材质、动画搭建、树木装饰、流式保区块属后置批次，对应方法保留占位 warn。
 * 兼容旧链路调用面：BlockType / BlockNames / World / CHUNK_* / isSolid / findPath。
 * ============================================================ */

/** 区块 XZ 尺寸（源旧值，兼容常量；v4 人偶场景不切区块） */
export const CHUNK_SIZE = 16;
/** 区块高度（源旧值，兼容常量） */
export const CHUNK_HEIGHT = 256;
/** 海平面高度（源旧值，兼容常量） */
export const SEA_LEVEL = 20;

/** 一次性占位 warn 标记集：key = 类名.方法名，避免每帧刷屏。 */
const _placeholderWarned = new Set();

/**
 * 兼容层边界标红：首次调用某占位方法时输出一条 warn。
 * @param {string} owner  占位类名或模块名
 * @param {string} method 方法名
 * @param {string} [hint] 补充说明
 */
function warnPlaceholder(owner, method, hint = '') {
  const key = `${owner}.${method}`;
  if (_placeholderWarned.has(key)) return;
  _placeholderWarned.add(key);
  console.warn(`[tailorrig 兼容层] ${owner}.${method}() 是占位实现，待 v4 重写。${hint}`);
}

/** BlockType 枚举（编号对齐源旧 voxel.js 真值表 0-76）。 */
export const BlockType = Object.freeze({
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  WOOD: 5,
  LEAVES: 6,
  WATER: 7,
  COZE_CYAN: 8,
  BRICK: 9,
  ROOF: 10,
  WINDOW: 11,
  DOOR: 12,
  FIRE: 13,
  FLOWER: 14,
  WHEAT: 15,
  PATH: 16,
  TENT: 17,
  // 石头类 (18-30)
  COBBLESTONE: 18,
  STONE_BRICKS: 19,
  MOSSY_COBBLESTONE: 20,
  MOSSY_STONE_BRICKS: 21,
  DEEPSLATE: 22,
  DEEPSLATE_BRICKS: 23,
  BLACKSTONE: 24,
  BASALT: 25,
  ANDESITE: 26,
  DIORITE: 27,
  GRANITE: 28,
  CALCITE: 29,
  TUFF: 30,
  // 木板 (31-41)
  OAK_PLANKS: 31,
  SPRUCE_PLANKS: 32,
  BIRCH_PLANKS: 33,
  JUNGLE_PLANKS: 34,
  ACACIA_PLANKS: 35,
  DARK_OAK_PLANKS: 36,
  MANGROVE_PLANKS: 37,
  CHERRY_PLANKS: 38,
  BAMBOO_PLANKS: 39,
  CRIMSON_PLANKS: 40,
  WARPED_PLANKS: 41,
  // 建筑类 (42-54)
  GLASS: 42,
  OBSIDIAN: 43,
  CRAFTING_TABLE: 44,
  BOOKSHELF: 45,
  TNT: 46,
  FURNACE: 47,
  CHEST: 48,
  QUARTZ_BLOCK: 49,
  PRISMARINE: 50,
  TERRACOTTA: 51,
  MUD_BRICKS: 52,
  BONE_BLOCK: 53,
  SPONGE: 54,
  // 矿物块 (55-64)
  IRON_BLOCK: 55,
  GOLD_BLOCK: 56,
  DIAMOND_BLOCK: 57,
  EMERALD_BLOCK: 58,
  LAPIS_BLOCK: 59,
  REDSTONE_BLOCK: 60,
  COAL_BLOCK: 61,
  COPPER_BLOCK: 62,
  AMETHYST_BLOCK: 63,
  GLOWSTONE: 64,
  // 羊毛 (65-70)
  WHITE_WOOL: 65,
  RED_WOOL: 66,
  BLUE_WOOL: 67,
  GREEN_WOOL: 68,
  YELLOW_WOOL: 69,
  BLACK_WOOL: 70,
  // 自然/特殊 (71-76)
  GRAVEL: 71,
  CLAY: 72,
  NETHERRACK: 73,
  END_STONE: 74,
  SOUL_SAND: 75,
  MOSS_BLOCK: 76,
  // 楼梯/台阶/栅栏/门饰 (77-90)：旧影棚表编号，v4 按家族归并到已登记分区色
  OAK_STAIRS: 77,
  SPRUCE_STAIRS: 78,
  BRICK_STAIRS: 79,
  STONE_STAIRS: 80,
  OAK_SLAB: 81,
  STONE_SLAB: 82,
  BRICK_SLAB: 83,
  OAK_FENCE: 84,
  SPRUCE_FENCE: 85,
  STONE_BRICK_WALL: 86,
  LADDER: 87,
  OAK_TRAPDOOR: 88,
  IRON_TRAPDOOR: 89,
  OAK_FENCE_GATE: 90,
});

/** 方块类型 → 中文名（对齐源旧表）。 */
export const BlockNames = Object.freeze({
  [BlockType.GRASS]: '草地', [BlockType.DIRT]: '泥土', [BlockType.STONE]: '石头', [BlockType.SAND]: '沙子',
  [BlockType.WOOD]: '原木', [BlockType.LEAVES]: '树叶', [BlockType.WATER]: '水', [BlockType.COZE_CYAN]: '青色',
  [BlockType.BRICK]: '砖块', [BlockType.ROOF]: '屋顶', [BlockType.WINDOW]: '玻璃', [BlockType.DOOR]: '门',
  [BlockType.FIRE]: '火焰', [BlockType.FLOWER]: '花', [BlockType.WHEAT]: '小麦', [BlockType.PATH]: '石板路',
  [BlockType.TENT]: '帐篷',
  [BlockType.COBBLESTONE]: '圆石', [BlockType.STONE_BRICKS]: '石砖', [BlockType.MOSSY_COBBLESTONE]: '苔石',
  [BlockType.MOSSY_STONE_BRICKS]: '苔石砖', [BlockType.DEEPSLATE]: '深板岩', [BlockType.DEEPSLATE_BRICKS]: '深板岩砖',
  [BlockType.BLACKSTONE]: '黑石', [BlockType.BASALT]: '玄武岩', [BlockType.ANDESITE]: '安山岩',
  [BlockType.DIORITE]: '闪长岩', [BlockType.GRANITE]: '花岗岩', [BlockType.CALCITE]: '方解石', [BlockType.TUFF]: '凝灰岩',
  [BlockType.OAK_PLANKS]: '橡木板', [BlockType.SPRUCE_PLANKS]: '云杉板', [BlockType.BIRCH_PLANKS]: '白桦板',
  [BlockType.JUNGLE_PLANKS]: '丛林木板', [BlockType.ACACIA_PLANKS]: '金合欢板', [BlockType.DARK_OAK_PLANKS]: '深色橡木板',
  [BlockType.MANGROVE_PLANKS]: '红树木板', [BlockType.CHERRY_PLANKS]: '樱桃木板', [BlockType.BAMBOO_PLANKS]: '竹板',
  [BlockType.CRIMSON_PLANKS]: '绯红木板', [BlockType.WARPED_PLANKS]: '诡异木板',
  [BlockType.GLASS]: '玻璃', [BlockType.OBSIDIAN]: '黑曜石', [BlockType.CRAFTING_TABLE]: '工作台',
  [BlockType.BOOKSHELF]: '书架', [BlockType.TNT]: 'TNT', [BlockType.FURNACE]: '熔炉', [BlockType.CHEST]: '箱子',
  [BlockType.QUARTZ_BLOCK]: '石英块', [BlockType.PRISMARINE]: '海晶石', [BlockType.TERRACOTTA]: '陶瓦',
  [BlockType.MUD_BRICKS]: '泥砖', [BlockType.BONE_BLOCK]: '骨块', [BlockType.SPONGE]: '海绵',
  [BlockType.IRON_BLOCK]: '铁块', [BlockType.GOLD_BLOCK]: '金块', [BlockType.DIAMOND_BLOCK]: '钻石块',
  [BlockType.EMERALD_BLOCK]: '绿宝石块', [BlockType.LAPIS_BLOCK]: '青金石块', [BlockType.REDSTONE_BLOCK]: '红石块',
  [BlockType.COAL_BLOCK]: '煤块', [BlockType.COPPER_BLOCK]: '铜块', [BlockType.AMETHYST_BLOCK]: '紫水晶块',
  [BlockType.GLOWSTONE]: '荧石',
  [BlockType.WHITE_WOOL]: '白羊毛', [BlockType.RED_WOOL]: '红羊毛', [BlockType.BLUE_WOOL]: '蓝羊毛',
  [BlockType.GREEN_WOOL]: '绿羊毛', [BlockType.YELLOW_WOOL]: '黄羊毛', [BlockType.BLACK_WOOL]: '黑羊毛',
  [BlockType.GRAVEL]: '沙砾', [BlockType.CLAY]: '粘土', [BlockType.NETHERRACK]: '下界岩',
  [BlockType.END_STONE]: '末地石', [BlockType.SOUL_SAND]: '灵魂沙', [BlockType.MOSS_BLOCK]: '苔藓块',
  [BlockType.OAK_STAIRS]: '橡木楼梯', [BlockType.SPRUCE_STAIRS]: '云杉楼梯', [BlockType.BRICK_STAIRS]: '砖楼梯',
  [BlockType.STONE_STAIRS]: '石楼梯', [BlockType.OAK_SLAB]: '橡木台阶', [BlockType.STONE_SLAB]: '石台阶',
  [BlockType.BRICK_SLAB]: '砖台阶', [BlockType.OAK_FENCE]: '橡木栅栏', [BlockType.SPRUCE_FENCE]: '云杉栅栏',
  [BlockType.STONE_BRICK_WALL]: '石砖墙', [BlockType.LADDER]: '梯子', [BlockType.OAK_TRAPDOOR]: '橡木活板门',
  [BlockType.IRON_TRAPDOOR]: '铁活板门', [BlockType.OAK_FENCE_GATE]: '橡木栅栏门',
});

/** 非固体方块（可穿过、不能站）：与源旧表一致，仅 AIR / WATER。 */
const NON_SOLID = new Set([BlockType.AIR, BlockType.WATER]);

/**
 * 可视网格配色表（C2）：方块类型 → 体素颜色。
 * 地形表层草 / 上层泥 / 下层石，水面单独蓝色半透明；未登记类型回退中性灰。
 * 与角色体素材质口径一致：MeshLambertMaterial，不引入纹理图集。
 */
const BLOCK_COLORS = Object.freeze({
  [BlockType.GRASS]: 0x6fae4e,
  [BlockType.DIRT]: 0x8a6742,
  [BlockType.STONE]: 0x8d8d8d,
  [BlockType.SAND]: 0xd9c98a,
  [BlockType.WATER]: 0x3f76e0,
  [BlockType.COBBLESTONE]: 0x7d7d7d,
  [BlockType.STONE_BRICKS]: 0x9a9a9a,
  [BlockType.WOOD]: 0x9c7a4a,
  [BlockType.LEAVES]: 0x4e8f3a,
  [BlockType.BRICK]: 0xa85a44,
  [BlockType.PATH]: 0xb59a6a,
  // —— 旧影棚色表归并（studio/js/voxel.js getBlockColor 真值，hex 同源，不凭空造色）——
  [BlockType.COZE_CYAN]: 0xf46b95,
  [BlockType.ROOF]: 0xa53c28,
  [BlockType.WINDOW]: 0x8cc8e6,
  [BlockType.DOOR]: 0x96693c,
  [BlockType.FIRE]: 0xff6a1a,
  [BlockType.FLOWER]: 0x6ac84a,
  [BlockType.WHEAT]: 0xe0c060,
  [BlockType.TENT]: 0xd2c3a0,
  // 石/砖类 (18-30)
  [BlockType.MOSSY_COBBLESTONE]: 0x6a7a6a,
  [BlockType.MOSSY_STONE_BRICKS]: 0x8a9a8a,
  [BlockType.DEEPSLATE]: 0x3a3a3a,
  [BlockType.DEEPSLATE_BRICKS]: 0x454545,
  [BlockType.BLACKSTONE]: 0x2a2a2a,
  [BlockType.BASALT]: 0x505050,
  [BlockType.ANDESITE]: 0xa0a0a0,
  [BlockType.DIORITE]: 0xd0d0d0,
  [BlockType.GRANITE]: 0xb08070,
  [BlockType.CALCITE]: 0xe8e4d8,
  [BlockType.TUFF]: 0x707078,
  // 木板类 (31-41)
  [BlockType.OAK_PLANKS]: 0xb08850,
  [BlockType.SPRUCE_PLANKS]: 0x705030,
  [BlockType.BIRCH_PLANKS]: 0xd8c898,
  [BlockType.JUNGLE_PLANKS]: 0xa07040,
  [BlockType.ACACIA_PLANKS]: 0xc07040,
  [BlockType.DARK_OAK_PLANKS]: 0x503820,
  [BlockType.MANGROVE_PLANKS]: 0x804030,
  [BlockType.CHERRY_PLANKS]: 0xd8a0a8,
  [BlockType.BAMBOO_PLANKS]: 0xc8b860,
  [BlockType.CRIMSON_PLANKS]: 0x802040,
  [BlockType.WARPED_PLANKS]: 0x306080,
  // 建筑类 (42-54)
  [BlockType.GLASS]: 0xa0d8f0,
  [BlockType.OBSIDIAN]: 0x1a0a2a,
  [BlockType.CRAFTING_TABLE]: 0x8a6030,
  [BlockType.BOOKSHELF]: 0x8a6030,
  [BlockType.TNT]: 0xc03030,
  [BlockType.FURNACE]: 0x606060,
  [BlockType.CHEST]: 0x8a6030,
  [BlockType.QUARTZ_BLOCK]: 0xe8e0d0,
  [BlockType.PRISMARINE]: 0x408080,
  [BlockType.TERRACOTTA]: 0xa06040,
  [BlockType.MUD_BRICKS]: 0x706058,
  [BlockType.BONE_BLOCK]: 0xe0d8c0,
  [BlockType.SPONGE]: 0xc8b050,
  // 矿物块 (55-64)
  [BlockType.IRON_BLOCK]: 0xd8d8d8,
  [BlockType.GOLD_BLOCK]: 0xf0d040,
  [BlockType.DIAMOND_BLOCK]: 0x50e0d0,
  [BlockType.EMERALD_BLOCK]: 0x30d060,
  [BlockType.LAPIS_BLOCK]: 0x2040a0,
  [BlockType.REDSTONE_BLOCK]: 0xc02020,
  [BlockType.COAL_BLOCK]: 0x202020,
  [BlockType.COPPER_BLOCK]: 0xb87040,
  [BlockType.AMETHYST_BLOCK]: 0x9060c0,
  [BlockType.GLOWSTONE]: 0xe0c040,
  // 羊毛 (65-70)
  [BlockType.WHITE_WOOL]: 0xe8e8e8,
  [BlockType.RED_WOOL]: 0xc03030,
  [BlockType.BLUE_WOOL]: 0x3040c0,
  [BlockType.GREEN_WOOL]: 0x30a030,
  [BlockType.YELLOW_WOOL]: 0xe0d030,
  [BlockType.BLACK_WOOL]: 0x202020,
  // 自然/特殊 (71-76)
  [BlockType.GRAVEL]: 0x807060,
  [BlockType.CLAY]: 0xa0a0b0,
  [BlockType.NETHERRACK]: 0x803020,
  [BlockType.END_STONE]: 0xd8d090,
  [BlockType.SOUL_SAND]: 0x605040,
  [BlockType.MOSS_BLOCK]: 0x508040,
  // 楼梯/台阶/栅栏/门饰 (77-90)：按材质家族归并到上方已登记 v4 类型色
  [BlockType.OAK_STAIRS]: 0xb08850,
  [BlockType.SPRUCE_STAIRS]: 0x705030,
  [BlockType.BRICK_STAIRS]: 0xa85a44,
  [BlockType.STONE_STAIRS]: 0x8d8d8d,
  [BlockType.OAK_SLAB]: 0xb08850,
  [BlockType.STONE_SLAB]: 0x8d8d8d,
  [BlockType.BRICK_SLAB]: 0xa85a44,
  [BlockType.OAK_FENCE]: 0x9c7a4a,
  [BlockType.SPRUCE_FENCE]: 0x705030,
  [BlockType.STONE_BRICK_WALL]: 0x9a9a9a,
  [BlockType.LADDER]: 0x9c7a4a,
  [BlockType.OAK_TRAPDOOR]: 0xb08850,
  [BlockType.IRON_TRAPDOOR]: 0xd8d8d8,
  [BlockType.OAK_FENCE_GATE]: 0x9c7a4a,
});
/** 未登记方块的回退色。 */
const FALLBACK_COLOR = 0x999999;

/** 方块 6 个暴露面：方向偏移 + 四个角（局部格坐标，朝外 CCW）。 */
const FACE_DEFS = [
  { dx: 1,  dy: 0, dz: 0, corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },  // +X
  { dx: -1, dy: 0, dz: 0, corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },  // -X
  { dx: 0,  dy: 1, dz: 0, corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },  // +Y 顶
  { dx: 0,  dy: -1,dz: 0, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },  // -Y 底
  { dx: 0,  dy: 0, dz: 1, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },  // +Z
  { dx: 0,  dy: 0, dz: -1,corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },  // -Z
];

/** hex 颜色 → 线性 rgb（0~1），供顶点色使用。 */
function hexToRgb(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

/** 取方块类型配色（hex）。 */
function blockColor(type) {
  return BLOCK_COLORS[type] ?? FALLBACK_COLOR;
}

/** 该类型是否在配色表内显式登记（false = 走兜底灰，供桥接统计列出未映射编号）。 */
export function isBlockColorMapped(type) {
  return Object.prototype.hasOwnProperty.call(BLOCK_COLORS, type);
}

/**
 * 方块是否为固体（能站、能撞）。
 * 空气=0、水=7 非固体；固体方块 1~76 一律按固体处理（保守优先，避免穿墙）。
 */
export function isSolid(type) {
  return !NON_SOLID.has(type);
}

/** 是否为水：可穿过、不能站立。 */
export function isWater(type) { return type === BlockType.WATER; }

/** 是否可通行（脚位/头位检测复用）：空气或水。 */
export function isPassable(type) { return NON_SOLID.has(type); }

/**
 * 某格是否可站立：脚位可通行 + 脚下一格有固体支撑。
 * 寻路与实体阻挡复用同一判定，不在两处各写一套。
 */
export function canStandAt(world, x, z, yFeet) {
  const feet = world.getBlock(Math.floor(x), Math.floor(yFeet), Math.floor(z));
  if (!isPassable(feet)) return false;
  const below = world.getBlock(Math.floor(x), Math.floor(yFeet) - 1, Math.floor(z));
  return isSolid(below);
}

/** 区块体积：CHUNK_SIZE × CHUNK_HEIGHT × CHUNK_SIZE。 */
const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT;

/** 区块内局部索引：lx + lz*CHUNK_SIZE + ly*CHUNK_SIZE*CHUNK_SIZE（口径同源旧 Chunk）。 */
function chunkIndex(lx, ly, lz) {
  return lx + lz * CHUNK_SIZE + ly * CHUNK_SIZE * CHUNK_SIZE;
}

/** 单区块：Uint8Array 存方块类型 id；MVP 不持有可视网格（网格重建后置）。 */
class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_VOLUME);
    this.dirty = true;
  }

  getBlock(lx, ly, lz) {
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE ||
        ly < 0 || ly >= CHUNK_HEIGHT) return BlockType.AIR;
    return this.blocks[chunkIndex(lx, ly, lz)];
  }

  setBlock(lx, ly, lz, type) {
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE ||
        ly < 0 || ly >= CHUNK_HEIGHT) return;
    this.blocks[chunkIndex(lx, ly, lz)] = type;
    this.dirty = true;
  }
}

/**
 * 体素世界（C2 最小可行版）：区块按需懒加载 + 噪声高度图地形 + 固体碰撞判定 + BFS 寻路。
 * 数据层已闭环；可视网格/材质、动画搭建、树木装饰、逐帧流式保区块属后置批次。
 */
export class World {
  constructor(scene, seed = 12345) {
    this.scene = scene;
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.chunks = new Map();
    this.material = null;
    this.pendingChunks = [];
    /** 可视区块半径（区块数）：init 时围绕原点生成 (2r+1)² 个区块；0 = 仅原点区块。 */
    this.renderDistance = 1;
    /** C2 可视网格：chunkKey → { group, solid: Mesh|null, water: Mesh|null, stats }。 */
    this.chunkMeshes = new Map();
    /** 世界网格根节点；scene 可空（Node 桩/无渲染环境），空时只做数据与几何构造不上屏。 */
    this.group = (typeof THREE !== 'undefined' && scene) ? new THREE.Group() : null;
    if (this.group && scene) scene.add(this.group);
    /** 共享材质：固体顶点色不透明；水面半透明蓝。 */
    this._solidMaterial = null;
    this._waterMaterial = null;
    /** 世界修订号（旧链路小地图缓存键会读取；任何落块/清块/新区块自增） */
    this.revision = 0;

    /** 动画搭建队列（逐批落块）：待落块 + 速率（块/秒）+ 本批脏区块集合。 */
    this._structureQueue = [];
    this._structureRate = 80;
    this._structureDirty = new Set();
  }

  /**
   * 地形高度图：FBM 噪声映射到 [0, 30]。
   * 可复现口径：同一 seed + 同一 (wx, wz) 高度一致；海平面 SEA_LEVEL=20 为水面参照。
   */
  heightAt(wx, wz) {
    const n = this.noise.fbm(wx * 0.08, wz * 0.08, 4, 2.0, 0.5); // [-1, 1]
    let h = Math.round(15 + n * 15);
    return Math.max(0, Math.min(30, h));
  }

  /**
   * 初始化可视世界：围绕原点按 renderDistance 生成区块数据并构建表面网格。
   * 无 scene（Node 桩）时仍完成区块数据与几何统计构造，仅不上屏。
   */
  init() {
    const r = this.renderDistance || 0;
    for (let cz = -r; cz <= r; cz++) {
      for (let cx = -r; cx <= r; cx++) {
        const key = this.chunkKey(cx, cz);
        this._chunkAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE, true);
        this._rebuildChunk(key);
      }
    }
  }

  chunkKey(cx, cz) { return `${cx},${cz}`; }

  /** 取（必要时按需创建）坐标所在区块。autoCreate=false 时未建区块返回 undefined。 */
  _chunkAt(wx, wz, autoCreate) {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const key = this.chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk && autoCreate) {
      chunk = new Chunk(cx, cz);
      this.generateChunkData(chunk);
      this.chunks.set(key, chunk);
      this.revision++;
      this._rebuildChunk(key);
    }
    return chunk;
  }

  /** 生成区块地形：高度以下固体（表层草/上层泥土/下层石头），水下/水层填水；只填数据不建网格。 */
  generateChunkData(chunk) {
    const wx0 = chunk.cx * CHUNK_SIZE;
    const wz0 = chunk.cz * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = wx0 + lx;
        const wz = wz0 + lz;
        const h = this.heightAt(wx, wz);
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          let type = BlockType.AIR;
          if (y <= h) {
            type = y === h ? BlockType.GRASS : (y >= h - 2 ? BlockType.DIRT : BlockType.STONE);
          } else if (h < SEA_LEVEL && y <= SEA_LEVEL) {
            type = BlockType.WATER;
          }
          chunk.setBlock(lx, y, lz, type);
        }
      }
    }
  }

  getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return BlockType.AIR;
    const chunk = this._chunkAt(wx, wz, false);
    if (!chunk) return BlockType.AIR;
    const lx = ((Math.floor(wx) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((Math.floor(wz) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return chunk.getBlock(lx, wy, lz);
  }

  setBlock(wx, wy, wz, type) {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return;
    const chunk = this._chunkAt(wx, wz, true);
    const lx = ((Math.floor(wx) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((Math.floor(wz) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    chunk.setBlock(lx, wy, lz, type);
    this.revision++;
    this._rebuildChunk(this.chunkKey(chunk.cx, chunk.cz));
  }

  /** 确保坐标所在区块已按需生成；返回区块键。 */
  ensureChunkAt(wx, wz) {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    this._chunkAt(wx, wz, true);
    return this.chunkKey(cx, cz);
  }

  /** 地表顶面高度：自上而下找第一格固体，返回其上方一格；水/空气不计支撑。 */
  getSurfaceHeight(wx, wz) {
    this._chunkAt(wx, wz, true);
    const fx = Math.floor(wx);
    const fz = Math.floor(wz);
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      if (isSolid(this.getBlock(fx, y, fz))) return y + 1;
    }
    return 0;
  }

  /**
   * WP48：参考高度以下的支撑面顶面（专供相机地表净空护栏）。
   * getSurfaceHeight 从世界最高格往下扫，屋檐下/树冠下会把屋顶或树叶顶面当“地表”，
   * 直接用它钳相机 Y 会把相机瞬间吸上房；本方法从 min(世界顶, floor(refY)) 往下找第一格固体，
   * refY 传相机注视点高度（主体眼高附近），只会找到角色站立的地面/地板顶面。找不到固体返回 0。
   */
  getSupportHeightBelow(wx, wz, refY) {
    this._chunkAt(wx, wz, true);
    const fx = Math.floor(wx);
    const fz = Math.floor(wz);
    const topY = Math.min(
      CHUNK_HEIGHT - 1,
      Math.max(0, Number.isFinite(Number(refY)) ? Math.floor(Number(refY)) : CHUNK_HEIGHT - 1),
    );
    for (let y = topY; y >= 0; y--) {
      if (isSolid(this.getBlock(fx, y, fz))) return y + 1;
    }
    return 0;
  }

  /** 清空全部区块与可视网格并自增修订号。 */
  clearAll() {
    this.chunks.clear();
    for (const key of [...this.chunkMeshes.keys()]) this._disposeChunkMesh(key);
    this.revision++;
  }

  /**
   * 把以 (cx,cz) 为中心、radius 格为半径的方形区域压平到指定地表高度 level。
   * 工作台场景（平原/村落/营地等）宏路径假设可走平地；v4 FBM 地形起伏超出台阶容限
   * 会把角色挡在坡前，落块前先整平可走区。level 为地面顶面高度（surfaceHeight 口径）。
   * @param {number} cx,cz 中心格
   * @param {number} radius 水平半径（格）
   * @param {number} level 目标地表高度（顶面在 level-1，surface=level）
   */
  flattenArea(cx = 0, cz = 0, radius = 24, level = 15) {
    const dirty = new Set();
    for (let x = Math.floor(cx - radius); x <= Math.floor(cx + radius); x++) {
      for (let z = Math.floor(cz - radius); z <= Math.floor(cz + radius); z++) {
        const chunk = this._chunkAt(x, z, true);
        const lx = ((Math.floor(x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const lz = ((Math.floor(z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          let type;
          if (y < level - 1) type = y >= level - 3 ? BlockType.DIRT : BlockType.STONE;
          else if (y === level - 1) type = BlockType.GRASS;
          else type = BlockType.AIR;
          chunk.setBlock(lx, y, lz, type);
        }
        dirty.add(this.chunkKey(chunk.cx, chunk.cz));
      }
    }
    dirty.forEach(key => this._rebuildChunk(key));
    this.revision++;
  }

  /** 瞬时搭建：确保落块区块存在后批量写块；写完按区块一次性增量重建可视网格。
   *  批量路径直写区块数据（不经 World.setBlock 的逐块重建），避免 N 块触发 N 次区块网格重建。 */
  buildStructureInstant(blocks) {
    if (!Array.isArray(blocks)) return;
    this._ensureChunksForBlocks(blocks);
    const dirty = new Set();
    for (const b of blocks) {
      const type = b.blockType ?? b.type;
      if (type === undefined) continue;
      const chunk = this._chunkAt(b.x, b.z, true);
      if (!chunk) continue;
      const lx = ((Math.floor(b.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((Math.floor(b.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      chunk.setBlock(lx, b.y, lz, type);
      dirty.add(this.chunkKey(chunk.cx, chunk.cz));
    }
    dirty.forEach(key => this._rebuildChunk(key));
    this.revision++;
  }

  /**
   * 动画搭建（最小可用版）：把方块入队，由 update(dt) 按速率分批落地。
   * 简化口径：按「块/秒」消费队列做逐批增量落块与区块重建；旧链路的逐块生长
   * 生长动画/粒子序列未复刻，队列清空即结构落地完成。
   * @param {Array} blocks [{x,y,z,type|blockType}]
   * @param {number} [speed=80] 落块速率（块/秒）；<=0 回退 80
   */
  buildStructureAnimated(blocks, speed = 80) {
    if (!Array.isArray(blocks) || !blocks.length) return;
    this._ensureChunksForBlocks(blocks);
    const rate = Number.isFinite(speed) && speed > 0 ? speed : 80;
    this._structureRate = Math.max(this._structureRate, rate);
    for (const b of blocks) {
      const type = b.blockType ?? b.type;
      if (type === undefined) continue;
      this._structureQueue.push({ x: b.x, y: b.y, z: b.z, type });
    }
  }

  /** 每帧消费搭建队列：按速率分批落块，落完一批增量重建受影响区块网格。 */
  update(dt) {
    if (!this._structureQueue.length) return;
    let budget = Math.max(1, Math.round(this._structureRate * (dt || 0.016)));
    const dirty = new Set();
    while (budget > 0 && this._structureQueue.length) {
      const b = this._structureQueue.shift();
      // 【第19轮·性能】廉价写 + 帧末一次批量重建。原实现走 World.setBlock——
      //   每格同步 _rebuildChunk（16×16×256 全区块扫描 + 网格重建，实测单次
      //   27~64ms），动画搭建期间播放实测掉到 ~8fps（判据/_probe_player_perf.cjs
      //   场景 B：avg 121ms/帧，CPU 热点 _buildChunkMesh 47%）。本路径与
      //   buildStructureInstant 同模式：chunk.setBlock 只写数据，本帧收尾时
      //   每个脏区块只重建一次（dirty 去重）。落块速率语义不变。
      if (b.y >= 0 && b.y < CHUNK_HEIGHT) {
        const chunk = this._chunkAt(b.x, b.z, true);
        const lx = ((Math.floor(b.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const lz = ((Math.floor(b.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        chunk.setBlock(lx, b.y, lz, b.type);
        this.revision++;
        dirty.add(this.chunkKey(chunk.cx, chunk.cz));
      }
      budget--;
    }
    dirty.forEach(key => this._rebuildChunk(key));
    if (!this._structureQueue.length) this._structureRate = 80;
  }

  /** 立即落地队列剩余块（离线渲染 / seek / 收尾），返回落地块数。 */
  flushStructureAnimated() {
    if (!this._structureQueue.length) return 0;
    const dirty = new Set();
    let n = 0;
    while (this._structureQueue.length) {
      const b = this._structureQueue.shift();
      // 【第19轮·性能】同 update()：廉价写 + 收尾一次批量重建（原逐格同步重建）。
      if (b.y >= 0 && b.y < CHUNK_HEIGHT) {
        const chunk = this._chunkAt(b.x, b.z, true);
        const lx = ((Math.floor(b.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const lz = ((Math.floor(b.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        chunk.setBlock(lx, b.y, lz, b.type);
        this.revision++;
        dirty.add(this.chunkKey(chunk.cx, chunk.cz));
      }
      n++;
    }
    dirty.forEach(key => this._rebuildChunk(key));
    this._structureRate = 80;
    return n;
  }

  /** 确保一批方块所在区块都已生成。 */
  _ensureChunksForBlocks(blocks) {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks) this.ensureChunkAt(b.x, b.z);
  }

  /**
   * 重建指定区块的可视网格（增量）：丢弃旧几何，按当前区块数据重新露面。
   * 落块/清块/新区块生成后由 setBlock / _chunkAt / 外部搭建链路调用。
   */
  _rebuildChunk(key) {
    // 影棚 v4 层只承担方块真值/碰撞（画面由旧渲染层唯一显示，group.visible=false）：
    // 设置 skipMeshRebuild 后跳过纯显示网格构造，避免大蓝图导入时对 200+ 隐藏区块重复构建网格。
    if (this.skipMeshRebuild) return;
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    this._buildChunkMesh(chunk);
  }

  /* ============================================================
   * C2 可视网格构造：表面方块露面 + 顶点色分组 + 区块级缓存/增量重建
   * ------------------------------------------------------------
   * 面优化：只对暴露给空气/水的邻格出面，完全埋在固体内部的方块不产生面；
   * 水面只出顶面。每区块合并为固体 / 水两个 Mesh（顶点色），避免逐方块 Mesh 开销。
   * ============================================================ */

  /** 固体/水面共享材质（懒构造；无 THREE 环境返回 null）。 */
  _getSolidMaterial() {
    if (this._solidMaterial === null && typeof THREE !== 'undefined') {
      this._solidMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    }
    return this._solidMaterial;
  }

  _getWaterMaterial() {
    if (this._waterMaterial === null && typeof THREE !== 'undefined') {
      this._waterMaterial = new THREE.MeshLambertMaterial({
        vertexColors: true, transparent: true, opacity: 0.72, side: THREE.DoubleSide,
      });
    }
    return this._waterMaterial;
  }

  /** 向一个面顶点数组推入四边形（2 三角形 × 3 顶点）。 */
  _pushFace(arr, x, y, z, face, rgb) {
    const [dx, dy, dz] = [face.dx, face.dy, face.dz];
    const tri = [0, 1, 2, 0, 2, 3];
    for (const ci of tri) {
      const c = face.corners[ci];
      arr.pos.push(x + c[0], y + c[1], z + c[2]);
      arr.norm.push(dx, dy, dz);
      arr.col.push(rgb[0], rgb[1], rgb[2]);
    }
    arr.faces++;
  }

  /** 由顶点数组构造 Mesh；无面返回 null。 */
  _meshFromArrays(arr, material) {
    if (arr.faces === 0 || typeof THREE === 'undefined') return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(arr.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(arr.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(arr.col, 3));
    return new THREE.Mesh(geo, material);
  }

  /** 构造（或重建）单区块可视网格；返回统计条目（表面方块数 / 面数 / 颜色分组）。 */
  _buildChunkMesh(chunk) {
    const key = this.chunkKey(chunk.cx, chunk.cz);
    this._disposeChunkMesh(key);

    const solid = { pos: [], norm: [], col: [], faces: 0, blocks: 0, colors: {} };
    const water = { pos: [], norm: [], col: [], faces: 0, blocks: 0 };
    const wx0 = chunk.cx * CHUNK_SIZE;
    const wz0 = chunk.cz * CHUNK_SIZE;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = wx0 + lx;
        const wz = wz0 + lz;
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          const type = chunk.getBlock(lx, y, lz);
          if (type === BlockType.AIR) continue;
          const waterBlock = isWater(type);
          const rgb = hexToRgb(blockColor(type));
          let emitted = false;
          for (const face of FACE_DEFS) {
            const n = this.getBlock(wx + face.dx, y + face.dy, wz + face.dz);
            // 固体：邻格非固体（空气/水）露面；水：仅顶面邻格为空气露面。
            const exposed = waterBlock
              ? (face.dy === 1 && n === BlockType.AIR)
              : !isSolid(n);
            if (!exposed) continue;
            this._pushFace(waterBlock ? water : solid, lx, y, lz, face, rgb);
            emitted = true;
          }
          if (emitted) {
            const arr = waterBlock ? water : solid;
            arr.blocks++;
            if (!waterBlock) {
              const hex = blockColor(type);
              solid.colors[hex] = (solid.colors[hex] || 0) + 1;
            }
          }
        }
      }
    }

    const entry = {
      group: null, solid: null, water: null,
      stats: {
        solidBlocks: solid.blocks, waterBlocks: water.blocks,
        solidFaces: solid.faces, waterFaces: water.faces,
        solidVertices: solid.pos.length / 3,
        waterVertices: water.pos.length / 3,
        colors: solid.colors,
      },
    };

    if (this.group) {
      entry.group = new THREE.Group();
      entry.group.position.set(wx0, 0, wz0);
      const sm = this._meshFromArrays(solid, this._getSolidMaterial());
      const wm = this._meshFromArrays(water, this._getWaterMaterial());
      if (sm) { entry.group.add(sm); entry.solid = sm; }
      if (wm) { entry.group.add(wm); entry.water = wm; }
      this.group.add(entry.group);
    }
    this.chunkMeshes.set(key, entry);
    return entry;
  }

  /** 丢弃区块旧网格几何并从场景移除（幂等）。 */
  _disposeChunkMesh(key) {
    const entry = this.chunkMeshes.get(key);
    if (!entry) return;
    if (this.group && entry.group) this.group.remove(entry.group);
    for (const mesh of [entry.solid, entry.water]) {
      if (mesh && mesh.geometry) mesh.geometry.dispose();
    }
    this.chunkMeshes.delete(key);
  }
}

/**
 * 体素网格寻路（BFS 最短路径）。
 *
 * 通行判定与实体阻挡复用同一套：脚位(yFeet)与头部(yFeet+1)都非固体，脚下一格有支撑；
 * 8 方向扩展，对角移动需两侧正交格都可通行，避免斜穿墙角。
 * 局部受限：maxSteps 上限防止膨胀；起点/终点被墙占、不可达或超步数返回 null。
 * 垂直台阶/跳跃寻路暂不支持（C2 后续），本版为同一脚层水平 BFS。
 *
 * @param {World} world 世界对象（提供 getBlock）
 * @param {number} sx,sz 起点（世界坐标，floor 到整数格）
 * @param {number} ex,ez 终点（世界坐标）
 * @param {number} yFeet 角色脚部所在 Y 层
 * @param {number} maxSteps BFS 最大扩展步数（默认 4000）
 * @returns {Array<[number,number]>|null} 路径折点（[x,z]，含起点与终点），不可达返回 null
 */
export function findPath(world, sx, sz, ex, ez, yFeet = null, maxSteps = 4000) {
  if (!world) return null;
  const start = [Math.floor(sx), Math.floor(sz)];
  const end = [Math.floor(ex), Math.floor(ez)];
  // yFeet 旧口径写死 15；v4 由世界地表高度推导（缺省取起点列地表顶面高度），
  // 不再沿用旧绝对 Y=15 基准。
  const feet = Math.floor(yFeet != null ? yFeet : world.getSurfaceHeight(sx, sz));

  // 起点/终点本身被墙占则直接不可达（支撑缺失容忍：只检脚/头不撞墙）
  if (isSolid(world.getBlock(start[0], feet, start[1])) ||
      isSolid(world.getBlock(start[0], feet + 1, start[1]))) return null;
  if (isSolid(world.getBlock(end[0], feet, end[1])) ||
      isSolid(world.getBlock(end[0], feet + 1, end[1]))) return null;
  if (start[0] === end[0] && start[1] === end[1]) return [start];

  // 8 方向（含对角）；对角移动需两侧格子都空，避免斜穿墙角
  const DIRS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  const key = (x, z) => x + ',' + z;
  const prev = new Map();
  const queue = [start];
  const visited = new Set([key(start[0], start[1])]);
  const endKey = key(end[0], end[1]);
  let expanded = 0;

  const canEnter = (x, z) =>
    isPassable(world.getBlock(x, feet, z)) &&
    isPassable(world.getBlock(x, feet + 1, z)) &&
    isSolid(world.getBlock(x, feet - 1, z));

  while (queue.length > 0 && expanded < maxSteps) {
    const cur = queue.shift();
    expanded++;
    if (key(cur[0], cur[1]) === endKey) break;
    for (const [dx, dz] of DIRS) {
      const nx = cur[0] + dx;
      const nz = cur[1] + dz;
      const nk = key(nx, nz);
      if (visited.has(nk)) continue;
      if (!canEnter(nx, nz)) continue;
      // 对角移动：两侧正交格必须也可通行，防止斜穿墙角
      if (dx !== 0 && dz !== 0) {
        if (!canEnter(cur[0] + dx, cur[1]) || !canEnter(cur[0], cur[1] + dz)) continue;
      }
      visited.add(nk);
      prev.set(nk, key(cur[0], cur[1]));
      queue.push([nx, nz]);
    }
  }

  if (!visited.has(endKey)) return null;   // 不可达 / 超步数

  // 回溯路径
  const path = [];
  let cur = endKey;
  while (cur) {
    const [cx, cz] = cur.split(',').map(Number);
    path.push([cx, cz]);
    cur = prev.get(cur) || null;
  }
  path.reverse();

  // 折线压缩：去除共线中间点，减少路径点数
  const compressed = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const a = compressed[compressed.length - 1];
    const b = path[i];
    const c = path[i + 1];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
    compressed.push(b);
  }
  compressed.push(path[path.length - 1]);
  return compressed;
}
