/**
 * 影棚系统 (Studio System)
 * Minecraft 风格的建造模式，用于搭建拍摄布景
 * 
 * 功能：
 * - 方块放置/破坏（第一人称操控）
 * - 种子系统（生成不同地形）
 * - 预制布景道具（城堡/房屋/森林/桥梁等）
 * - 服装/装备系统（角色换装）
 * - 有限世界范围（64×32×64 = 导演影棚尺寸）
 * - 数据持久化（localStorage）
 */

import * as THREE from 'three';
import { BlockType, BlockNames, World, Chunk, CHUNK_SIZE, CHUNK_HEIGHT, isSolid } from './voxel.js?v=202612302610';
import { generateStructure, STRUCTURE_GENERATORS } from './structures.js?v=202612292140';
import { importSchematicFile, parseBlueprint, getSchematicBounds } from './schematic-importer.js?v=202612302610';
import { generateBuilding, parseBuildingJSON, getBuildingStats, writeBuildingToWorld, suggestBuildingName } from './ai-builder.js?v=202612292140';
import { clearRegionBatch, fillGroundBatch, applyWorldBatch } from './world-batch.js?v=202612302610';
import { bindBlueprintPartialUI } from './blueprint-partial-ui.js?v=202612310930';
import { shouldUsePartialImport, STUDIO_MAX_BOUNDS } from './blueprint-partial.js?v=202612302610';
import { STUDIO_PLOT_SIZE, STUDIO_PLOT_BOUNDS, GROUND_EXPAND_FACTOR, clampBoundsToPlot, computeDynamicPlotBounds, fixedPlotBounds, boundsEqual, boundsContainPoint, boundsSize } from './studio-plot.js?v=202612302610';
import { encodeStudioWorldData, decodeStudioBlocks } from '../../js/studio-world-codec.js?v=202612302340';
// v4 角色 / 动作运行时 / v4 世界 / 体量口径：统一引用根目录正式 v4 模块。
// 本文件位于 /studio/js/，根 v4 模块在 /js/，相对深度为 ../../js/（不可用 ../js/，那会解析到影棚旧副本）。
import { VoxelCharacter, CHARACTER_SKINS } from '../../js/characters.js?v=202612292140';
import { World as V4World, isBlockColorMapped } from '../../js/voxel.js?v=202612292140';
import {
  enterAction, tickAction, startLocomotion, stopLocomotion, getState,
} from '../../js/actions/action-runtime.js?v=202612292140';
import { V4_BODY } from '../../js/cinematic-grammar.js?v=202612292140';

/* ============================================
   常量与配置
   ============================================ */

// 影棚世界范围
export const STUDIO_CHUNKS_X = 4;   // 4×4 区块 = 64×64 方块
export const STUDIO_CHUNKS_Z = 4;
export const STUDIO_SIZE_X = STUDIO_CHUNKS_X * CHUNK_SIZE;  // 64
export const STUDIO_SIZE_Z = STUDIO_CHUNKS_Z * CHUNK_SIZE;  // 64
export const STUDIO_GROUND_Y = 14;   // 地面Y（方块层；顶面 Y=15，脚底站立位）

// v4 Q 版体量口径（脚底 = 地表顶面 15）：眼高 / 全身中心距脚底，与根 cinematic-grammar V4_BODY 同源。
const V4_EYE_ABOVE_FEET = V4_BODY.EYE_ABOVE_FEET;   // 1.68（第一人称机位）
const V4_MID_ABOVE_FEET = V4_BODY.MID_ABOVE_FEET;  // 0.97（第三人称注视点）

// 皮肤选择持久化键：影棚内切换的皮肤写入 localStorage，下次进棚自动恢复；非法/空值回退 hero。
const STUDIO_SKIN_KEY = 'tailorrig.studio.skin';

// 布景道具分类（导演视角）
export const SEED_PRESETS = {
  plains:        { name: '草原平原', desc: '平坦草地，适合简单场景', color: '#4ade80' },
  platform:      { name: '空平台',   desc: '纯净地基平台，从零开始建造', color: '#e2e8f0' },
  castle_grounds:{ name: '城堡广场', desc: '石砖地面，中央预置城堡', color: '#94a3b8' },
  village:       { name: '村庄',     desc: '多栋房屋、路径、水井',   color: '#f59e0b' },
  mountain:      { name: '山脉',     desc: '高低起伏地形，适合史诗场景', color: '#78716c' },
  arena:         { name: '竞技场',   desc: '圆形竞技场，适合战斗场景', color: '#ef4444' },
};

export const SET_PIECE_CATEGORIES = {
  buildings: { name: '建筑', items: {
    castle:  { name: '城堡', desc: '大型城堡建筑' },
    house:   { name: '房屋', desc: '小木屋' },
    village: { name: '村庄', desc: '多栋房屋组合' },
    tower:   { name: '塔楼', desc: '瞭望塔' },
    bridge:  { name: '桥梁', desc: '石桥' },
    camp:    { name: '营地', desc: '篝火营地' },
  }},
  nature: { name: '自然', items: {
    forest:   { name: '森林', desc: '密集树林' },
    rocks:    { name: '岩石群', desc: '自然岩石' },
    flowers:  { name: '花田', desc: '各色花朵' },
    pond:     { name: '水塘', desc: '小型水域' },
  }},
  props: { name: '道具', items: {
    bonfire:  { name: '篝火', desc: '燃烧的篝火' },
    flag:     { name: '旗帜', desc: '旗帜标记' },
    chest:    { name: '宝箱', desc: '宝物箱' },
    throne:   { name: '王座', desc: '国王座椅' },
    signpost: { name: '路标', desc: '方向指示' },
  }},
};

export const EQUIPMENT_ITEMS = {
  // 头盔
  helmet_iron:   { slot: 'head',   name: '铁头盔', color: 0xA0A0A0, overrides: { hair: 0xA0A0A0 } },
  helmet_gold:   { slot: 'head',   name: '金皇冠', color: 0xFFD700, overrides: { hair: 0xFFD700 } },
  helmet_wizard: { slot: 'head',   name: '法师帽', color: 0x7C3AED, overrides: { hair: 0x7C3AED } },
  helmet_hood:   { slot: 'head',   name: '兜帽',   color: 0x374151, overrides: { hair: 0x374151 } },
  // 胸甲
  chest_iron:    { slot: 'body',   name: '铁胸甲', color: 0xA0A0A0, overrides: { torso: 0xA0A0A0 } },
  chest_leather: { slot: 'body',   name: '皮甲',   color: 0x8B4513, overrides: { torso: 0x8B4513 } },
  chest_robe:    { slot: 'body',   name: '法师袍', color: 0x7C3AED, overrides: { torso: 0x7C3AED } },
  // 武器
  sword_iron:    { slot: 'weapon', name: '铁剑',   color: 0xC0C0C0, overrides: { weapon: 0xC0C0C0 } },
  staff_magic:   { slot: 'weapon', name: '法杖',   color: 0x7C3AED, overrides: { weapon: 0x7C3AED } },
  bow_wood:      { slot: 'weapon', name: '弓',     color: 0x8B4513, overrides: { weapon: 0x8B4513 } },
  // 靴子
  boots_iron:    { slot: 'boots',  name: '铁靴',   color: 0xA0A0A0, overrides: { boots: 0xA0A0A0 } },
  boots_leather: { slot: 'boots',  name: '皮靴',   color: 0x8B4513, overrides: { boots: 0x8B4513 } },
};

// 方块调色板（影棚可放置的方块，按类别分组，共75种）
export const STUDIO_BLOCKS = [
  // 自然
  { type: BlockType.GRASS, name: '草方块', color: '#4ade80', cat: '自然' },
  { type: BlockType.DIRT, name: '泥土', color: '#866043', cat: '自然' },
  { type: BlockType.STONE, name: '石头', color: '#808080', cat: '自然' },
  { type: BlockType.SAND, name: '沙子', color: '#dccc82', cat: '自然' },
  { type: BlockType.GRAVEL, name: '沙砾', color: '#807060', cat: '自然' },
  { type: BlockType.CLAY, name: '粘土', color: '#a0a0b0', cat: '自然' },
  { type: BlockType.LEAVES, name: '树叶', color: '#2d6e1e', cat: '自然' },
  { type: BlockType.WATER, name: '水', color: '#3388dd', cat: '自然' },
  { type: BlockType.MOSS_BLOCK, name: '苔藓', color: '#508040', cat: '自然' },
  // 石头类
  { type: BlockType.COBBLESTONE, name: '圆石', color: '#7a7a7a', cat: '石头' },
  { type: BlockType.STONE_BRICKS, name: '石砖', color: '#9a9a9a', cat: '石头' },
  { type: BlockType.MOSSY_COBBLESTONE, name: '苔石', color: '#6a7a6a', cat: '石头' },
  { type: BlockType.MOSSY_STONE_BRICKS, name: '苔石砖', color: '#8a9a8a', cat: '石头' },
  { type: BlockType.DEEPSLATE, name: '深板岩', color: '#3a3a3a', cat: '石头' },
  { type: BlockType.DEEPSLATE_BRICKS, name: '深板岩砖', color: '#454545', cat: '石头' },
  { type: BlockType.BLACKSTONE, name: '黑石', color: '#2a2a2a', cat: '石头' },
  { type: BlockType.BASALT, name: '玄武岩', color: '#505050', cat: '石头' },
  { type: BlockType.ANDESITE, name: '安山岩', color: '#a0a0a0', cat: '石头' },
  { type: BlockType.DIORITE, name: '闪长岩', color: '#d0d0d0', cat: '石头' },
  { type: BlockType.GRANITE, name: '花岗岩', color: '#b08070', cat: '石头' },
  { type: BlockType.CALCITE, name: '方解石', color: '#e8e4d8', cat: '石头' },
  { type: BlockType.TUFF, name: '凝灰岩', color: '#707078', cat: '石头' },
  // 木材
  { type: BlockType.WOOD, name: '原木', color: '#78503a', cat: '木材' },
  { type: BlockType.OAK_PLANKS, name: '橡木板', color: '#b08850', cat: '木材' },
  { type: BlockType.SPRUCE_PLANKS, name: '云杉板', color: '#705030', cat: '木材' },
  { type: BlockType.BIRCH_PLANKS, name: '白桦板', color: '#d8c898', cat: '木材' },
  { type: BlockType.JUNGLE_PLANKS, name: '丛林木板', color: '#a07040', cat: '木材' },
  { type: BlockType.ACACIA_PLANKS, name: '金合欢板', color: '#c07040', cat: '木材' },
  { type: BlockType.DARK_OAK_PLANKS, name: '深色橡木板', color: '#503820', cat: '木材' },
  { type: BlockType.MANGROVE_PLANKS, name: '红树木板', color: '#804030', cat: '木材' },
  { type: BlockType.CHERRY_PLANKS, name: '樱桃木板', color: '#d8a0a8', cat: '木材' },
  { type: BlockType.BAMBOO_PLANKS, name: '竹板', color: '#c8b860', cat: '木材' },
  { type: BlockType.CRIMSON_PLANKS, name: '绯红木板', color: '#802040', cat: '木材' },
  { type: BlockType.WARPED_PLANKS, name: '诡异木板', color: '#306080', cat: '木材' },
  // 建筑
  { type: BlockType.BRICK, name: '砖块', color: '#964b3c', cat: '建筑' },
  { type: BlockType.ROOF, name: '屋顶', color: '#a53c28', cat: '建筑' },
  { type: BlockType.GLASS, name: '玻璃', color: '#a0d8f0', cat: '建筑' },
  { type: BlockType.WINDOW, name: '窗户', color: '#8cc8e6', cat: '建筑' },
  { type: BlockType.DOOR, name: '门', color: '#96693c', cat: '建筑' },
  { type: BlockType.OBSIDIAN, name: '黑曜石', color: '#1a0a2a', cat: '建筑' },
  { type: BlockType.CRAFTING_TABLE, name: '工作台', color: '#8a6030', cat: '建筑' },
  { type: BlockType.BOOKSHELF, name: '书架', color: '#8a6030', cat: '建筑' },
  { type: BlockType.TNT, name: 'TNT', color: '#c03030', cat: '建筑' },
  { type: BlockType.FURNACE, name: '熔炉', color: '#606060', cat: '建筑' },
  { type: BlockType.CHEST, name: '箱子', color: '#8a6030', cat: '建筑' },
  { type: BlockType.PATH, name: '石板路', color: '#9b968e', cat: '建筑' },
  { type: BlockType.QUARTZ_BLOCK, name: '石英块', color: '#e8e0d0', cat: '建筑' },
  { type: BlockType.PRISMARINE, name: '海晶石', color: '#408080', cat: '建筑' },
  { type: BlockType.TERRACOTTA, name: '陶瓦', color: '#a06040', cat: '建筑' },
  { type: BlockType.MUD_BRICKS, name: '泥砖', color: '#706058', cat: '建筑' },
  { type: BlockType.BONE_BLOCK, name: '骨块', color: '#e0d8c0', cat: '建筑' },
  { type: BlockType.SPONGE, name: '海绵', color: '#c8b050', cat: '建筑' },
  // 矿物块
  { type: BlockType.IRON_BLOCK, name: '铁块', color: '#d8d8d8', cat: '矿物' },
  { type: BlockType.GOLD_BLOCK, name: '金块', color: '#f0d040', cat: '矿物' },
  { type: BlockType.DIAMOND_BLOCK, name: '钻石块', color: '#50e0d0', cat: '矿物' },
  { type: BlockType.EMERALD_BLOCK, name: '绿宝石块', color: '#30d060', cat: '矿物' },
  { type: BlockType.LAPIS_BLOCK, name: '青金石块', color: '#2040a0', cat: '矿物' },
  { type: BlockType.REDSTONE_BLOCK, name: '红石块', color: '#c02020', cat: '矿物' },
  { type: BlockType.COAL_BLOCK, name: '煤块', color: '#202020', cat: '矿物' },
  { type: BlockType.COPPER_BLOCK, name: '铜块', color: '#b87040', cat: '矿物' },
  { type: BlockType.AMETHYST_BLOCK, name: '紫水晶块', color: '#9060c0', cat: '矿物' },
  { type: BlockType.GLOWSTONE, name: '荧石', color: '#e0c040', cat: '矿物' },
  // 羊毛
  { type: BlockType.WHITE_WOOL, name: '白羊毛', color: '#e8e8e8', cat: '羊毛' },
  { type: BlockType.RED_WOOL, name: '红羊毛', color: '#c03030', cat: '羊毛' },
  { type: BlockType.BLUE_WOOL, name: '蓝羊毛', color: '#3040c0', cat: '羊毛' },
  { type: BlockType.GREEN_WOOL, name: '绿羊毛', color: '#30a030', cat: '羊毛' },
  { type: BlockType.YELLOW_WOOL, name: '黄羊毛', color: '#e0d030', cat: '羊毛' },
  { type: BlockType.BLACK_WOOL, name: '黑羊毛', color: '#202020', cat: '羊毛' },
  // 特殊
  { type: BlockType.NETHERRACK, name: '下界岩', color: '#803020', cat: '特殊' },
  { type: BlockType.END_STONE, name: '末地石', color: '#d8d090', cat: '特殊' },
  { type: BlockType.SOUL_SAND, name: '灵魂沙', color: '#605040', cat: '特殊' },
  { type: BlockType.FIRE, name: '篝火', color: '#ff6a1a', cat: '特殊' },
  { type: BlockType.FLOWER, name: '花', color: '#6ac84a', cat: '特殊' },
  { type: BlockType.WHEAT, name: '小麦', color: '#e0c060', cat: '特殊' },
  { type: BlockType.TENT, name: '帐篷', color: '#d2c3a0', cat: '特殊' },
  { type: BlockType.COZE_CYAN, name: '青色', color: '#F46B95', cat: '特殊' },
];

/* ============================================
   StudioEngine 类
   ============================================ */

export class StudioEngine {
  constructor(world, scene, camera) {
    this.world = world;
    this.scene = scene;
    this.camera = camera;

    // 状态
    this.active = false;
    this.buildMode = 'place';   // 'place'=建造 'break'=破坏 'off'=非建造（禁止鼠标建造/破坏）
    this.selectedBlockType = BlockType.BRICK;
    this.hotbarSlot = 6;        // 当前快捷栏槽位 (0-8)
    // 独立快捷栏槽位：每个槽可放任意方块类型或 null（空槽）
    this._hotbarSlots = STUDIO_BLOCKS.slice(0, 9).map(b => b.type);
    // 补齐到 9 格（若 STUDIO_BLOCKS 不足 9 种）
    while (this._hotbarSlots.length < 9) this._hotbarSlots.push(null);
    this.placingSetpiece = null;
    this.ghostMesh = null;
    this._undoStack = [];       // 撤销历史
    // 当前地皮范围与规则：fixed=外部地图固定 400×400 干净地皮；dynamic=自建建筑按 9 倍动态确定。
    // 初始为影棚默认64×64范围（-32到+31）
    this._plotMode = 'dynamic';
    this._currentGroundBounds = { minX: -32, maxX: 31, minZ: -32, maxZ: 31 };

    // 第一人称控制（_fpPos 代表建造工人脚部位置）
    this._fpYaw = 0;
    this._fpPitch = 0;
    this._fpPos = new THREE.Vector3(0, STUDIO_GROUND_Y + 1, 4);
    this._fpVelocity = new THREE.Vector3();
    this._fpOnGround = true;
    this._fpLocked = false;
    // 拖拽环视降级：指针锁定被浏览器拒绝/不可用时，按住画布拖动旋转视角（复用 _fpYaw/_fpPitch）。
    this._dragLook = false;
    this._dragPrevX = 0;
    this._dragPrevY = 0;
    this._fpMoveSpeed = 6;
    this._fpJumpSpeed = 9;
    this._fpGravity = 24;
    this._verticalVel = 0;
    this._keys = {};

    // 建造工人角色（第三人称，根 v4 VoxelCharacter）
    this._worker = null;
    this._camMode = 'third';   // 'third'=第三人称 'first'=第一人称
    // 第三人称取景按 v4 Q 版体量（高 1.94 格）校准：旧 7 / 4.5 对应旧 5.0 骨架，收近到 4.2 / 1.9。
    this._camDistance = 4.2;
    this._camHeight = 1.9;
    // v4 World（方块状态真值 + 工人贴地 / 碰撞 / 台阶爬升）与写入适配器统计。
    this._v4World = null;
    this._v4Bridge = null;
    this._workerSkin = this._loadPersistedSkin();
    this._flyMode = false;     // 地面行走模式（Space跳跃），false；飞行模式（Space/Shift升降），true
    this._escGrace = false;    // Esc 宽限期：刚释放指针锁定时阻止 Esc 退出影棚

    // 射线检测
    this._raycaster = new THREE.Raycaster();
    this._raycaster.far = 10;

    // 高亮
    this._highlightMesh = null;
    this._createHighlightMesh();

    // 世界快照（进入影棚前保存，用于恢复）
    this._worldSnapshot = null;

    // 装备状态
    this.equipment = { head: null, body: null, weapon: null, boots: null };

    // 碰撞检测用的临时变量
    this._tempVec = new THREE.Vector3();

    // DOM 引用（由 game.js 设置）
    this._overlay = null;
    this._crosshair = null;
    this._coordEl = null;
    this._placePreview = null;
    this._minimapStaticCanvas = null;
    this._minimapStaticKey = '';
  }

  /* ---- 进入/退出 ---- */

  enter() {
    console.log('[Studio] Entering studio mode...');
    this.active = true;
    this._saveWorldSnapshot();

    // 获取DOM引用
    this._overlay = document.getElementById('studioOverlay');
    this._crosshair = document.getElementById('studioCrosshair');
    this._coordEl = document.getElementById('studioCoords');
    this._placePreview = document.getElementById('studioPlacePreview');

    // 设置建造工人位置（脚部站在地面顶部），第三人称视角
    this._fpPos.set(0, STUDIO_GROUND_Y + 1, 4);
    this._fpYaw = 0;    // yaw=0 → 朝-Z方向（朝向地形中心）
    this._fpPitch = 0;
    this._verticalVel = 0;
    this._fpOnGround = true;

    // 初始化 v4 World（方块状态真值 + 工人贴地/碰撞），工人随后挂接。
    this._ensureV4World();

    // 更新摄像机（第三人称跟随）
    this._updateCameraFromFP();

    // 显示UI
    if (this._overlay) this._overlay.style.display = 'flex';
    const hotbar = document.getElementById('studioHotbar');
    if (hotbar) hotbar.style.display = 'flex';
    const toolInd = document.getElementById('studioToolIndicator');
    if (toolInd) toolInd.style.display = 'flex';
    const blockPanel = document.getElementById('studioBlockPanel');
    if (blockPanel) blockPanel.style.display = 'none';
    const blockToggle = document.getElementById('studioBlockPanelToggle');
    if (blockToggle) { blockToggle.style.display = 'flex'; blockToggle.textContent = '▶'; }
    const minimapPanel = document.getElementById('studioMinimapPanel');
    if (minimapPanel) minimapPanel.style.display = 'block';
    this._minimapAcc = 0;
    this._minimapLastKey = '';

    // 填充方块调色板
    this._populateBlockSelect();

    // 创建快捷栏 + 左侧方块面板
    this._initHotbar();
    this._initBlockPanel();

    // 绑定事件
    this.bindEvents();

    // 检查世界是否有地形，如果没有则生成默认地形
    // 优先恢复持久化存档（大场景动态区块也能恢复），无存档时才生成默认地形
    const hasSavedData = !!localStorage.getItem('voxel_studio_data');
    if (hasSavedData) {
      console.log('[Studio] Restoring saved studio data...');
      this.loadData();
    } else {
      const testBlock = this.world.getBlock(0, STUDIO_GROUND_Y, 0);
      if (!testBlock || testBlock === BlockType.AIR) {
        console.log('[Studio] No terrain detected, generating default plains...');
        this.applySeed('plains');
      }
    }

    // 存档加载路径已由 loadData 批量重建网格，避免再次全量重建
    if (!hasSavedData) this._rebuildAllChunks();

    // 地形恢复/生成后，把旧渲染层已有方块一次性读入 v4 真值世界（仅进棚时一次性同步，
    // 后续建造写入经统一适配器直落 v4 真值，不再走逐块镜像桥），再创建 v4 工人。
    this._syncOldTerrainToV4Once();
    this._spawnWorker();
    this._initEquipPanel();
    this._attachWorkerHandle();

    // 显示坐标
    if (this._coordEl) this._coordEl.style.display = 'block';

    // 显示模式指示器
    this._updateModeIndicator();

    // 显示"点击进入操作模式"提示（指针锁定由用户点击触发）
    this._showLockPrompt();
    // 进入即刷新准心：未锁定的拖拽环视降级下也保留屏幕中心瞄准点。
    if (this._crosshair) {
      this._crosshair.style.display = this.active ? 'block' : 'none';
    }

    console.log('[Studio] Studio mode entered successfully');
  }

  _showLockPrompt() {
    const controls = document.getElementById('studioControls');
    if (!controls) return;
    if (document.pointerLockElement) {
      controls.style.display = 'none';
    } else {
      controls.style.display = 'flex';
    }
  }

  _toast(msg) {
    const el = document.getElementById('studioToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
  }

  exit() {
    console.log('[Studio] Exiting studio mode...');
    this.active = false;

    // 保存数据
    this._saveStudioData();

    // 释放鼠标锁定
    if (document.pointerLockElement) document.exitPointerLock();

    // 移除幽灵
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      this.ghostMesh = null;
    }

    // 移除建造工人角色
    this._despawnWorker();

    // 移除高亮
    if (this._highlightMesh) this._highlightMesh.visible = false;
    if (this._placePreviewMesh) this._placePreviewMesh.visible = false;
    if (this._crosshair) this._crosshair.style.display = 'none';

    // 隐藏UI
    if (this._overlay) this._overlay.style.display = 'none';
    if (this._coordEl) this._coordEl.style.display = 'none';
    const hotbar = document.getElementById('studioHotbar');
    if (hotbar) hotbar.style.display = 'none';
    const toolInd = document.getElementById('studioToolIndicator');
    if (toolInd) toolInd.style.display = 'none';
    const controls = document.getElementById('studioControls');
    if (controls) controls.style.display = 'none';
    const blockPanel = document.getElementById('studioBlockPanel');
    if (blockPanel) blockPanel.style.display = 'none';
    const blockToggle = document.getElementById('studioBlockPanelToggle');
    if (blockToggle) blockToggle.style.display = 'none';
    const minimapPanel = document.getElementById('studioMinimapPanel');
    if (minimapPanel) minimapPanel.style.display = 'none';
    // 关闭所有侧面板
    document.querySelectorAll('.studio-side-panel').forEach(p => p.style.display = 'none');

    // 取消事件
    this._unbindEvents();

    // 清除模式指示器
    this._updateModeIndicator();

    // 恢复主引擎世界快照
    this._restoreWorldSnapshot();

    console.log('[Studio] Studio mode exited');
  }

  /* ---- v4 World 写入适配器（v4 为方块状态真值；旧世界仅作渲染/读取层） ---- */

  /**
   * 创建 v4 真值世界并挂统一写入适配器。
   * 职责口径（第 24 步收口）：
   *  - v4 World = 方块状态真值：建造/破坏/撤销/结构/导入/布景的写入首先落 v4，
   *    工人贴地、碰撞、台阶爬升与 v4 网格渲染都以 v4 数据为准。
   *  - 旧 World 保留渲染/读取层职责：纹理图集网格、射线拾取/虚影/高亮、存档序列化与快照恢复；
   *    其区块数据由适配器在写入后同步，作为派生显示副本，不再是独立写入路径。
   * 任一 v4 写入抛错都被适配器捕获，不阻断旧影棚交互。
   */
  _ensureV4World() {
    if (this._v4World) return;
    try {
      this._v4World = new V4World(this.scene);
      this._v4World.renderDistance = 0; // 仅原点区块；演示区压平后按需自动扩展相邻区块
      this._v4World.init();
      // 演示区压平到旧地面顶面高度 15（grass 块在 y=14），与旧影棚地面齐平。
      this._v4World.flattenArea(0, 0, 8, STUDIO_GROUND_Y + 1);
      // 网格去重（第 25 步收口）：影棚画面只保留旧渲染层一套方块网格显示。
      // v4 World group 内仅为地形区块网格（工人角色直接挂 this.scene，不在此 group 内），
      // 隐藏其显示；v4 仍承担真值/碰撞/适配器写入目标。射线拾取为纯 DDA 读旧层数据，
      // 虚影/高亮/放置预览均为独立网格，不依赖区块实体 mesh。
      if (this._v4World.group) this._v4World.group.visible = false;
      // v4 在影棚仅作真值/碰撞，不参与画面显示：跳过 v4 的区块网格重建（省掉大场景隐藏网格构建）。
      this._v4World.skipMeshRebuild = true;
      this._v4Bridge = this._attachWriteAdapter(this.world, this._v4World);
    } catch (e) {
      this._v4World = null;
      this._v4Bridge = { bridged: false, error: e && e.message };
      console.warn('[Studio] v4 World 创建失败，工人回退本地兜底贴地（无世界碰撞）：', e && e.message);
    }
  }

  /**
   * 统一写入适配器：包装旧世界写方法，写入顺序为「v4 真值先落 → 旧渲染层同步」。
   * 旧建造链路（含 ai-builder / building-pipeline / schematic-importer 等外部模块
   * 经 this.world 调用的写入）无需改动，全部经此单一入口落 v4 真值，避免两套写入并行。
   */
  _attachWriteAdapter(oldWorld, v4World) {
    const unmappedTypes = new Set();
    const noteType = (type) => {
      if (type !== BlockType.AIR && !isBlockColorMapped(type)) unmappedTypes.add(type);
    };
    const bridgedMethods = [];
    const guard = (label, fn) => (...args) => {
      try { fn(...args); } catch (e) { console.warn(`[Studio] 写入适配器 ${label} 失败：`, e && e.message); }
    };
    const noteBlocks = (blocks) => {
      if (!Array.isArray(blocks)) return;
      for (const b of blocks) if (b && typeof b.type === 'number') noteType(b.type);
    };

    // 批量搭建期间挂起逐块 v4 写入：旧 buildStructureInstant 内部逐块回调 setBlock，
    // 若逐块走 v4World.setBlock（每块重建一次区块网格），大场景恢复会触发重建风暴卡死；
    // 批量路径收尾一次性走 v4World.buildStructureInstant（直写区块数据，按区块重建一次）。
    let bulkSync = false;

    // 区块级对账（第 25 步收口）：新区块以旧层平原地形数据为单一基准整块覆盖 v4，
    // 避免 v4 按需生成 FBM 丘陵/水面与旧层平原分叉（旧有山/树、v4 平 或反之）。
    const rawOldEnsure = typeof oldWorld.ensureChunkAt === 'function'
      ? oldWorld.ensureChunkAt.bind(oldWorld) : null;
    const rawV4Ensure = v4World.ensureChunkAt.bind(v4World);
    const reconcileChunk = (wx, wz) => {
      const cx = Math.floor(wx / CHUNK_SIZE);
      const cz = Math.floor(wz / CHUNK_SIZE);
      const key = `${cx},${cz}`;
      if (!oldWorld.chunks.has(key) && rawOldEnsure) rawOldEnsure(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
      const oldChunk = oldWorld.chunks.get(key);
      if (!oldChunk) return;
      rawV4Ensure(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
      const v4Chunk = v4World.chunks.get(key);
      if (!v4Chunk) return;
      v4Chunk.blocks.set(oldChunk.blocks);
      v4Chunk.dirty = true;
      v4World._rebuildChunk(key);
      v4World.revision++;
    };

    // 旧层按需建区块后，整块对账到 v4（旧层地形为基准）。
    if (rawOldEnsure) {
      oldWorld.ensureChunkAt = guard('ensureChunkAt', (wx, wz) => {
        const key = rawOldEnsure(wx, wz);
        reconcileChunk(wx, wz);
        return key;
      });
      bridgedMethods.push('ensureChunkAt');
    }

    const origSet = oldWorld.setBlock.bind(oldWorld);
    oldWorld.setBlock = guard('setBlock', (wx, wy, wz, type) => {
      // v4 真值先写；旧世界区块数据作为渲染/读取副本随后同步。
      if (!bulkSync) v4World.setBlock(wx, wy, wz, type);
      origSet(wx, wy, wz, type);
      noteType(type);
    });
    bridgedMethods.push('setBlock');

    if (typeof oldWorld.buildStructureInstant === 'function') {
      const origInst = oldWorld.buildStructureInstant.bind(oldWorld);
      oldWorld.buildStructureInstant = guard('buildStructureInstant', (blocks) => {
        bulkSync = true;
        origInst(blocks);
        bulkSync = false;
        v4World.buildStructureInstant(blocks);
        noteBlocks(blocks);
      });
      bridgedMethods.push('buildStructureInstant');
    }
    if (typeof oldWorld.buildStructureAnimated === 'function') {
      const origAnim = oldWorld.buildStructureAnimated.bind(oldWorld);
      oldWorld.buildStructureAnimated = guard('buildStructureAnimated', (blocks, speed) => {
        bulkSync = true;
        origAnim(blocks, speed);
        bulkSync = false;
        v4World.buildStructureAnimated(blocks, speed);
        noteBlocks(blocks);
      });
      bridgedMethods.push('buildStructureAnimated');
    }
    if (typeof oldWorld.clearAll === 'function') {
      const origClear = oldWorld.clearAll.bind(oldWorld);
      oldWorld.clearAll = guard('clearAll', () => {
        origClear();
        v4World.clearAll();
      });
      bridgedMethods.push('clearAll');
    }
    return { mirrored: 0, bridged: true, methods: bridgedMethods, unmappedTypes: [...unmappedTypes].sort((a, b) => a - b) };
  }

  /**
   * 进棚时一次性把旧渲染层已有方块（地形 + 已保存建造）对账到 v4 真值世界；后续写入走适配器直落 v4。
   * 口径：以旧渲染层区块数据为基准做区块级精确对账（整体覆盖，而非向 v4 噪声地形上叠加），
   * 避免 v4 按需生成的 FBM 地形/树木在旧层无方块处残留分叉；v4 中旧层已无的区块一并移除。
   */
  _syncOldTerrainToV4Once() {
    if (!this._v4World || !this.world) return;
    try { this._v4World.clearAll(); } catch (e) { /* 不阻断旧影棚 */ }
    const dirty = new Set();
    const oldKeys = new Set();
    const unmapped = new Set();
    let mirrored = 0;
    if (this.world.chunks && this.world.chunks.forEach) {
      this.world.chunks.forEach((oldChunk, key) => {
        oldKeys.add(key);
        // ensure 会先按需填噪声地形，随后整块覆盖为旧层数据，噪声即被抹除。
        this._v4World.ensureChunkAt(oldChunk.cx * CHUNK_SIZE, oldChunk.cz * CHUNK_SIZE);
        const v4Chunk = this._v4World.chunks.get(key);
        if (!v4Chunk) return;
        v4Chunk.blocks.set(oldChunk.blocks);
        v4Chunk.dirty = true;
        dirty.add(key);
        for (let i = 0; i < oldChunk.blocks.length; i++) {
          const t = oldChunk.blocks[i];
          if (t && t !== BlockType.AIR) {
            mirrored++;
            if (!isBlockColorMapped(t)) unmapped.add(t);
          }
        }
      });
    }
    // v4 中旧渲染层已无对应区块的，删除区块与可视网格，避免噪声残留。
    for (const key of [...this._v4World.chunks.keys()]) {
      if (!oldKeys.has(key)) {
        this._v4World.chunks.delete(key);
        if (typeof this._v4World._disposeChunkMesh === 'function') this._v4World._disposeChunkMesh(key);
      }
    }
    dirty.forEach((k) => this._v4World._rebuildChunk(k));
    this._v4World.revision++;
    if (this._v4Bridge) {
      this._v4Bridge.mirrored = mirrored;
      this._v4Bridge.unmappedTypes = [...unmapped].sort((a, b) => a - b);
    }
  }

  /* ---- 建造工人角色（根 v4 VoxelCharacter） ---- */

  _spawnWorker() {
    this._despawnWorker();
    let char;
    try {
      char = new VoxelCharacter(this.scene);
    } catch (e) {
      console.warn('[Studio] v4 工人创建失败，影棚保持旧建造引擎运行：', e && e.message);
      return;
    }
    char.group.position.set(this._fpPos.x, this._fpPos.y, this._fpPos.z);
    if (this._v4World) {
      char.attachWorld(this._v4World);
      char.refreshGround();
    } else {
      // 无 v4 World 兜底：本地兜底贴地钉 15，避免 refreshGround 把 y 钳到 0 下沉。
      const fallbackY = STUDIO_GROUND_Y + 1;
      char.refreshGround = () => { char.groundY = fallbackY; };
      char.groundY = fallbackY;
      char.group.position.y = fallbackY;
    }
    char.setSkin(this._workerSkin || 'hero');
    if (char.showName) char.showName(false);
    // 建造工人不持道具：隐藏左右占位武器网格（v4 锚点 garmentMesh）。
    ['leftProp', 'rightProp'].forEach((id) => {
      const anchor = char.anchorPivots && char.anchorPivots[id];
      if (anchor && anchor.garmentMesh) anchor.garmentMesh.visible = false;
    });
    // 位置由旧建造链路（_fpPos）外部驱动；动作运行时直线位移让位，避免双向打架。
    char.__bridgeState = { move: true };
    this._worker = char;
    enterAction(char, 'idle');
  }

  _despawnWorker() {
    if (this._worker) {
      this.scene.remove(this._worker.group);
      this._worker = null;
    }
  }

  /* ---- 主循环更新 ---- */

  update(dt) {
    if (!this.active) return;
    this._updateMovement(dt);
    this._updateWorker(dt);
    if (this._v4World && typeof this._v4World.update === 'function') this._v4World.update(dt);
    this._updateRaycast();
    this._updateGhostMesh();
    this._updateMinimap(dt);
  }

  /* ---- 右下角地图总览（小地图）---- */
  _updateMinimap(dt) {
    const panel = document.getElementById('studioMinimapPanel');
    if (!panel || panel.style.display === 'none') return;
    this._minimapAcc = (this._minimapAcc || 0) + (dt || 0);
    const now = performance.now();
    const interval = 600;
    if (this._minimapNext && now < this._minimapNext) return;
    this._minimapNext = now + interval;
    const canvas = document.getElementById('studioMinimapCanvas');
    if (!canvas || !this.world || !this.world.chunks) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const chunks = this.world.chunks;
    if (chunks.size === 0) {
      ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, W, H);
      this._minimapStaticKey = '';
      return;
    }
    // 总览外框按当前地皮规则显示，而不是按底层区块向外对齐后的 16 格边界，
    // 这样外部导入 400×400 地皮不会显示成 416×416，也能立即看出旧地皮是否被清掉。
    const gb = this._getStudioBounds();
    const minX = gb.minX, maxX = gb.maxX + 1, minZ = gb.minZ, maxZ = gb.maxZ + 1;
    const spanX = Math.max(1, maxX - minX), spanZ = Math.max(1, maxZ - minZ);
    const span = Math.max(spanX, spanZ);
    const pad = 4;
    const drawSize = Math.min(W, H) - pad * 2;
    const scale = drawSize / span;
    const ox = pad + (drawSize - spanX * scale) / 2;
    const oz = pad + (drawSize - spanZ * scale) / 2;

    // 静态底图缓存：世界修订号不变时不再每 600ms 重扫整张体素地面，只叠画玩家标记。
    const rev = this.world.revision || 0;
    const cacheKey = `${minX},${maxX},${minZ},${maxZ},${rev},${chunks.size},${W}x${H}`;
    let staticCanvas = this._minimapStaticCanvas;
    if (!staticCanvas || staticCanvas.width !== W || staticCanvas.height !== H) {
      staticCanvas = document.createElement('canvas');
      staticCanvas.width = W; staticCanvas.height = H;
      this._minimapStaticCanvas = staticCanvas;
      this._minimapStaticKey = '';
    }
    if (this._minimapStaticKey !== cacheKey) {
      const sctx = staticCanvas.getContext('2d');
      sctx.fillStyle = '#0b1220';
      sctx.fillRect(0, 0, W, H);
      const colorCache = new Map();
      const colorOf = (type) => {
        if (colorCache.has(type)) return colorCache.get(type);
        const info = (typeof STUDIO_BLOCKS !== 'undefined' && Array.isArray(STUDIO_BLOCKS)) ? STUDIO_BLOCKS.find(b => b.type === type) : null;
        const c = info && info.color ? info.color : '#64748b';
        colorCache.set(type, c);
        return c;
      };
      // 采样步长：最宽方向最多约 96 列
      const step = Math.max(1, Math.ceil(span / 96));
      const cell = Math.max(1, Math.ceil(scale * step));
      const AREA = CHUNK_SIZE * CHUNK_SIZE;
      for (let x = minX; x < maxX; x += step) {
        const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        for (let z = minZ; z < maxZ; z += step) {
          let top = null;
          const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
          const chunk = chunks.get(cx + ',' + cz);
          if (!chunk || !chunk.blocks) continue;
          const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const base = lx + lz * CHUNK_SIZE;
          for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
            const b = chunk.blocks[base + y * AREA];
            if (b !== 0) { top = { y, b }; break; }
          }
          if (!top) continue;
          const px = Math.floor(ox + (x - minX) * scale);
          const pz = Math.floor(oz + (z - minZ) * scale);
          sctx.fillStyle = colorOf(top.b);
          sctx.fillRect(px, pz, cell, cell);
          const shade = Math.min(0.45, Math.max(0, (top.y - 4) / 90));
          if (shade > 0.02) {
            sctx.fillStyle = `rgba(255,255,255,${shade})`;
            sctx.fillRect(px, pz, cell, cell);
          }
        }
      }
      // 外框
      sctx.strokeStyle = 'rgba(148,163,184,0.55)';
      sctx.lineWidth = 1;
      sctx.strokeRect(ox + 0.5, oz + 0.5, spanX * scale - 1, spanZ * scale - 1);
      this._minimapStaticKey = cacheKey;
    }
    ctx.drawImage(staticCanvas, 0, 0);
    // 玩家位置
    const pxw = ox + (this._fpPos.x - minX) * scale;
    const pzw = oz + (this._fpPos.z - minZ) * scale;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pxw - 3, pzw - 3, 6, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(pxw - 0.5, pzw - 0.5, 1.5, 1.5);
    const scaleEl = document.getElementById('studioMinimapScale');
    const stepLabel = Math.max(1, Math.ceil(span / 96));
    if (scaleEl) scaleEl.textContent = `${Math.round(spanX)}×${Math.round(spanZ)} · 1px≈${stepLabel}格`;
  }

  /* ---- 第一人称移动 ---- */

  _updateMovement(dt) {
    // 指针锁定成功走锁定模式；锁定被浏览器拒绝/不可用时，拖拽环视降级下同样响应键盘移动/跳跃/飞行，
    // 避免锁定一失败就进入既不能走也不能建的死状态。
    if (!this.active) return;

    const speed = this._fpMoveSpeed;
    const dir = new THREE.Vector3();
    const forward = new THREE.Vector3(-Math.sin(this._fpYaw), 0, -Math.cos(this._fpYaw));
    const right = new THREE.Vector3(Math.cos(this._fpYaw), 0, -Math.sin(this._fpYaw));

    if (this._keys['KeyW'] || this._keys['ArrowUp'])    dir.add(forward);
    if (this._keys['KeyS'] || this._keys['ArrowDown'])  dir.sub(forward);
    if (this._keys['KeyA'] || this._keys['ArrowLeft'])  dir.sub(right);
    if (this._keys['KeyD'] || this._keys['ArrowRight']) dir.add(right);

    const isMoving = dir.length() > 0;
    if (isMoving) dir.normalize();

    // 水平移动
    this._fpPos.x += dir.x * speed * dt;
    this._fpPos.z += dir.z * speed * dt;

    const groundY = STUDIO_GROUND_Y + 1; // 地面方块顶部 Y=15，角色脚部站立位
    if (this._flyMode) {
      // 飞行模式：Space=上升，Shift+Space=下降（Shift留给上下视角控制）
      const shiftHeld = this._keys['ShiftLeft'] || this._keys['ShiftRight'];
      if (this._keys['Space'] && !shiftHeld) this._fpPos.y += speed * dt;
      if (this._keys['Space'] && shiftHeld) this._fpPos.y -= speed * dt;
      this._fpOnGround = false;
    } else {
      // 地面行走模式：重力 + 跳跃（像 Minecraft）
      if (this._keys['Space'] && this._fpOnGround) {
        this._verticalVel = this._fpJumpSpeed;
        this._fpOnGround = false;
      }
      this._verticalVel -= this._fpGravity * dt;
      this._fpPos.y += this._verticalVel * dt;
      if (this._fpPos.y <= groundY) {
        this._fpPos.y = groundY;
        this._verticalVel = 0;
        this._fpOnGround = true;
      }
    }

    // 世界边界：跟随动态地基范围（影棚导入大地图后地基会扩展，不能再用固定 ±32 把工人锁死）
    const gb = this._getStudioBounds();
    this._fpPos.x = Math.max(gb.minX + 1, Math.min(gb.maxX, this._fpPos.x));
    this._fpPos.z = Math.max(gb.minZ + 1, Math.min(gb.maxZ, this._fpPos.z));
    this._fpPos.y = Math.max(1, Math.min(CHUNK_HEIGHT - 2, this._fpPos.y));

    // 更新摄像机（第三人称/第一人称）
    this._updateCameraFromFP();
  }

  _updateWorker(dt) {
    const char = this._worker;
    if (!char) return;
    // 脚部跟随建造链路位置（旧建造引擎位置口径保留；位置由外部驱动，运行时位移已让位）。
    char.group.position.set(this._fpPos.x, this._fpPos.y, this._fpPos.z);
    // v4 朝向口径：group.rotation.y = facingAngle；旧 forward=(-sin yaw,-cos yaw) 对应 θ=yaw+π。
    const facing = this._fpYaw + Math.PI;
    char.facingAngle = facing;
    char.group.rotation.y = facing;

    // 根据按键判断是否在移动：移动走 walking 基础层 + 位移驱动；静止回 idle 基础层并停位移。
    const isMoving = this._keys['KeyW'] || this._keys['KeyS'] ||
                     this._keys['KeyA'] || this._keys['KeyD'] ||
                     this._keys['ArrowUp'] || this._keys['ArrowDown'] ||
                     this._keys['ArrowLeft'] || this._keys['ArrowRight'];
    if (isMoving) {
      if (char._sm.base !== 'walking') enterAction(char, 'walking');
      startLocomotion(char, { speed: 1.6, heading: facing });
    } else {
      stopLocomotion(char);
      if (char._sm.base !== 'idle') enterAction(char, 'idle');
    }
    tickAction(char, dt);
  }

  _updateCameraFromFP() {
    const forward = new THREE.Vector3(-Math.sin(this._fpYaw), 0, -Math.cos(this._fpYaw));
    // v4 体量口径：第一人称眼高 = 脚底 + 1.68；第三人称注视点 = 脚底 + 0.97（全身中心）。
    const eyeHeight = V4_EYE_ABOVE_FEET;

    if (this._camMode === 'first') {
      // 第一人称：眼睛位置
      const eye = this._fpPos.clone().add(new THREE.Vector3(0, eyeHeight, 0));
      this.camera.position.copy(eye);
      const lookDir = new THREE.Vector3(
        -Math.sin(this._fpYaw) * Math.cos(this._fpPitch),
        Math.sin(this._fpPitch),
        -Math.cos(this._fpYaw) * Math.cos(this._fpPitch)
      );
      this.camera.lookAt(eye.clone().add(lookDir));
    } else {
      // 第三人称：摄像机在角色后上方，支持pitch上下视角（按住Shift鼠标控制）
      const backDist = this._camDistance;
      const camHeight = this._camHeight;
      const pitch = this._fpPitch;
      // 相机位置：绕目标点在垂直面上旋转（pitch=0时与原行为一致）
      const camPos = this._fpPos.clone()
        .addScaledVector(forward, -backDist * Math.cos(pitch))
        .add(new THREE.Vector3(0, camHeight + backDist * Math.sin(pitch), 0));
      camPos.y = Math.max(camPos.y, STUDIO_GROUND_Y + 1 + 0.4);
      this.camera.position.copy(camPos);
      // lookAt目标：全身中心高度，按pitch上下偏移
      const target = this._fpPos.clone()
        .add(new THREE.Vector3(0, V4_MID_ABOVE_FEET, 0))
        .addScaledVector(forward, 2)
        .add(new THREE.Vector3(0, 2 * Math.sin(pitch), 0));
      this.camera.lookAt(target);
    }
    this.camera.fov = 70;
    this.camera.updateProjectionMatrix();
  }

  /* ---- 射线检测 ---- */

  _updateRaycast() {
    if (!this._highlightMesh) return;

    // 从摄像机中心发射射线
    const center = new THREE.Vector2(0, 0);
    this._raycaster.setFromCamera(center, this.camera);

    // 遍历世界中的方块面
    let hit = this._raycastWorld();
    // 未锁定降级：中心射线落空时用前方地面落点兜底，保证准心朝向可建造。
    if (!hit && !this._fpLocked) hit = this._fallbackGroundHit();
    if (hit) {
      const editable = this.buildMode !== 'off';
      if (this._highlightMesh) {
        this._highlightMesh.visible = editable;
        if (editable) this._highlightMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      }
      this._currentHit = hit;

      // 放置预览：建造模式下显示半透明方块；破坏/非建造模式隐藏
      if (editable && this.buildMode === 'place' && hit.placeX !== undefined) {
        this._placePreviewMesh.position.set(hit.placeX + 0.5, hit.placeY + 0.5, hit.placeZ + 0.5);
        this._placePreviewMesh.visible = true;
      } else {
        this._placePreviewMesh.visible = false;
      }

      // 坐标显示
      if (this._coordEl) {
        this._coordEl.textContent = `XYZ: ${hit.x} / ${hit.y} / ${hit.z}`;
      }
    } else {
      this._highlightMesh.visible = false;
      this._placePreviewMesh.visible = false;
      this._currentHit = null;
      if (this._coordEl) {
        const p = this.camera.position;
        this._coordEl.textContent = `XYZ: ${Math.floor(p.x)} / ${Math.floor(p.y)} / ${Math.floor(p.z)}`;
      }
    }
  }

  _raycastWorld() {
    // DDA 射线步进算法
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);

    const step = 0.1;
    const maxDist = 10;
    let prevX = null, prevY = null, prevZ = null;

    for (let d = 0; d < maxDist; d += step) {
      const x = Math.floor(origin.x + dir.x * d);
      const y = Math.floor(origin.y + dir.y * d);
      const z = Math.floor(origin.z + dir.z * d);

      // 边界检查：跟随动态地基范围（否则大地图扩展到 ±32 外后无法选点/建造）
      const gb = this._getStudioBounds();
      if (x < gb.minX || x > gb.maxX ||
          z < gb.minZ || z > gb.maxZ ||
          y < 0 || y >= CHUNK_HEIGHT) continue;

      const block = this.world.getBlock(x, y, z);
      if (block !== BlockType.AIR && block !== 0) {
        // 返回命中方块和前一个空位
        return {
          x, y, z,
          placeX: prevX, placeY: prevY, placeZ: prevZ,
          blockType: block
        };
      }
      prevX = x; prevY = y; prevZ = z;
    }
    return null;
  }

  // 降级兜底：未锁定、屏幕中心射线扫不到方块（第三人称高机位/近水平视线）时，
  // 沿工人朝向在前方地面找最近固体方块作为瞄准落点；不改变锁定模式的原生 DDA 拾取。
  _fallbackGroundHit() {
    const fx = -Math.sin(this._fpYaw);
    const fz = -Math.cos(this._fpYaw);
    const groundY = STUDIO_GROUND_Y;
    const gb = this._getStudioBounds();
    for (let d = 1; d <= 8; d += 1) {
      const x = Math.round(this._fpPos.x + fx * d);
      const z = Math.round(this._fpPos.z + fz * d);
      if (x < gb.minX || x > gb.maxX || z < gb.minZ || z > gb.maxZ) continue;
      const block = this.world.getBlock(x, groundY, z);
      if (block !== BlockType.AIR && block !== 0) {
        return { x, y: groundY, z, placeX: x, placeY: groundY + 1, placeZ: z, blockType: block };
      }
    }
    return null;
  }

  /* ---- 撤销系统 ---- */

  _pushUndo(action) {
    if (!this._undoStack) this._undoStack = [];
    this._undoStack.push(action);
    if (this._undoStack.length > 200) this._undoStack.shift(); // 限制历史
    this._updateModeIndicator();
  }

  _undo() {
    if (!this._undoStack || this._undoStack.length === 0) {
      if (this.buildMode) this._toast('没有可撤销的操作');
      return;
    }
    const action = this._undoStack.pop();
    if (action.type === 'place' || action.type === 'break') {
      // 撤销放置/破坏 → 恢复为之前的方块
      this.world.setBlock(action.x, action.y, action.z, action.prev);
      this._rebuildChunkAt(action.x, action.z);
    } else if (action.type === 'structure') {
      // 撤销布景放置 → 批量恢复原值
      applyWorldBatch(this.world, action.blocks.map(b => ({ x: b.x, y: b.y, z: b.z, type: b.prev ?? BlockType.AIR })));
    } else if (action.type === 'schematic_import') {
      // 撤销蓝图导入：同一批按顺序先清空导入区域、再恢复导入前非空气方块，只重建一次受影响区块
      const undoOps = [];
      if (action.bounds) {
        const { originX, originY, originZ, width, height, length } = action.bounds;
        for (let y = 0; y < height; y++) {
          const wy = originY + y;
          if (wy < 0 || wy >= CHUNK_HEIGHT) continue;
          for (let z = 0; z < length; z++) {
            for (let x = 0; x < width; x++) {
              undoOps.push({ x: originX + x, y: wy, z: originZ + z, type: BlockType.AIR });
            }
          }
        }
      }
      // 恢复导入前的非空气方块
      for (const b of action.blocks) {
        undoOps.push({ x: b.x, y: b.y, z: b.z, type: b.prev });
      }
      applyWorldBatch(this.world, undoOps);
    } else if (action.type === 'scene_snapshot') {
      // 整场景重置（外部固定地皮导入 / 自建动态地皮导入）的撤销：恢复重置前完整存档快照。
      try {
        if (action.raw) {
          try { localStorage.setItem('voxel_studio_data', action.raw); } catch (_e) { /* 配额失败仍先恢复内存场景 */ }
          this.loadData(action.raw);
          this._toast('↩️ 已恢复导入前的完整场景');
        }
      } catch (err) {
        console.warn('[Studio] Scene snapshot undo failed:', err);
        this._toast('撤销失败: ' + (err.message || err));
      }
    }
    this._updateModeIndicator();
    this.scheduleAutoSave();
  }

  /* ---- 方块操作 ---- */

  _placeBlock() {
    if (this.buildMode !== 'place') return;
    const hit = this._currentHit;
    if (!hit || hit.placeX == null) return;
    // 当前选中方块必须有效（非空、非AIR）
    if (this.selectedBlockType == null || this.selectedBlockType === 0) {
      this._toast('请先选择方块');
      return;
    }

    // 不能在自己脚下放置
    const px = Math.floor(this._fpPos.x);
    const pz = Math.floor(this._fpPos.z);
    const py1 = Math.floor(this._fpPos.y - 0.5);
    const py2 = Math.floor(this._fpPos.y - 1.5);
    if (hit.placeX === px && hit.placeZ === pz && (hit.placeY === py1 || hit.placeY === py2)) return;

    const prev = this.world.getBlock(hit.placeX, hit.placeY, hit.placeZ);
    this.world.setBlock(hit.placeX, hit.placeY, hit.placeZ, this.selectedBlockType);
    this._pushUndo({ type: 'place', x: hit.placeX, y: hit.placeY, z: hit.placeZ, prev });
    this._rebuildChunkAt(hit.placeX, hit.placeZ);
    this._updateModeIndicator();
    this.scheduleAutoSave();
  }

  _breakBlock() {
    if (this.buildMode === 'off') return;
    const hit = this._currentHit;
    if (!hit) return;

    // 不能破坏地面层以下
    if (hit.y < STUDIO_GROUND_Y - 1) return;

    const prev = this.world.getBlock(hit.x, hit.y, hit.z);
    this.world.setBlock(hit.x, hit.y, hit.z, BlockType.AIR);
    this._pushUndo({ type: 'break', x: hit.x, y: hit.y, z: hit.z, prev });
    this._rebuildChunkAt(hit.x, hit.z);
    this._updateModeIndicator();
    this.scheduleAutoSave();
  }

  _rebuildChunkAt(worldX, worldZ) {
    const cx = Math.floor(worldX / CHUNK_SIZE);
    const cz = Math.floor(worldZ / CHUNK_SIZE);
    const key = cx + ',' + cz;
    if (this.world._rebuildChunk) this.world._rebuildChunk(key);

    // 也重建相邻区块
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nkey = (cx + dx) + ',' + (cz + dz);
      if (this.world._rebuildChunk) this.world._rebuildChunk(nkey);
    }
  }

  /* ---- 幽灵预览 ---- */

  _updateGhostMesh() {
    if (!this.placingSetpiece) {
      if (this.ghostMesh) this.ghostMesh.visible = false;
      return;
    }

    // TODO: 根据摄像机方向在地面放置幽灵
    if (!this.ghostMesh) {
      const geo = new THREE.BoxGeometry(3, 3, 3);
      const mat = new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.3 });
      this.ghostMesh = new THREE.Mesh(geo, mat);
      this.scene.add(this.ghostMesh);
    }

    const center = new THREE.Vector2(0, 0);
    this._raycaster.setFromCamera(center, this.camera);

    // 简单版：射线与地面平面求交
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(STUDIO_GROUND_Y + 1));
    const target = new THREE.Vector3();
    this._raycaster.ray.intersectPlane(plane, target);
    if (target) {
      this.ghostMesh.position.set(
        Math.round(target.x), STUDIO_GROUND_Y + 1.5, Math.round(target.z)
      );
      this.ghostMesh.visible = true;
    } else {
      this.ghostMesh.visible = false;
    }
  }

  /* ---- 高亮方块 ---- */

  _createHighlightMesh() {
    const geo = new THREE.BoxGeometry(1.005, 1.005, 1.005);
    const edges = new THREE.EdgesGeometry(geo);
    const mat = new THREE.LineBasicMaterial({ color: 0x000000, linewidth: 2 });
    this._highlightMesh = new THREE.LineSegments(edges, mat);
    this._highlightMesh.visible = false;
    this.scene.add(this._highlightMesh);

    // 放置预览：半透明绿色方块
    const pgeo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    const pmat = new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.35, depthWrite: false });
    this._placePreviewMesh = new THREE.Mesh(pgeo, pmat);
    this._placePreviewMesh.visible = false;
    this.scene.add(this._placePreviewMesh);
  }

  /* ---- 事件绑定 ---- */

  bindEvents() {
    this._onKeyDown = (e) => {
      this._keys[e.code] = true;
      // Escape：布景取消 → 释放指针锁定 → 退出影棚（三级优先）
      if (e.code === 'Escape') {
        if (this.placingSetpiece) {
          this.cancelPlacement();
        } else if (this._fpLocked) {
          // 指针锁定中：仅释放锁定，不退出
          document.exitPointerLock();
        } else if (this._escGrace) {
          // 刚释放锁定（宽限 400ms），忽略此次 Esc
          this._escGrace = false;
        } else if (this._dragLook) {
          // 拖拽环视降级中：Esc 仅松开拖拽环视，不直接退出影棚（避免误退）。
          this._dragLook = false;
        } else {
          // 完整退出影棚：调用game._exitStudio()（恢复主界面UI、重置相机）
          // 而非this.exit()（仅隐藏影棚内部UI，会导致主界面不显示→白屏）
          if (window.__engine && typeof window.__engine._exitStudio === 'function') {
            window.__engine._exitStudio();
          } else {
            this.exit();
          }
        }
        return;
      }
      // Q 切换建造/破坏工具（非建造模式下不自动开启，保持鼠标不可编辑）
      if (e.code === 'KeyQ' && !e.ctrlKey && !e.metaKey) {
        if (this.buildMode !== 'off') {
          this.buildMode = this.buildMode === 'place' ? 'break' : 'place';
          this._updateModeIndicator();
          this._updateHotbar();
        }
        return;
      }
      // Ctrl+Z 撤销
      if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this._undo();
        return;
      }
      // 1-9 选择快捷栏方块
      const digitMatch = e.code.match(/^Digit([1-9])$/);
      if (digitMatch) {
        e.preventDefault();
        const slot = parseInt(digitMatch[1]) - 1;
        if (slot < this._hotbarSlots.length && this._hotbarSlots[slot] != null) {
          this.selectHotbarSlot(slot);
        }
        return;
      }
      // V 切换第一/第三人称视角
      if (e.code === 'KeyV') {
        this._camMode = this._camMode === 'third' ? 'first' : 'third';
        this._updateCameraFromFP();
        return;
      }
      // F 切换飞行/地面模式
      if (e.code === 'KeyF') {
        this._flyMode = !this._flyMode;
        if (this._flyMode) this._verticalVel = 0;
        this._toast(this._flyMode ? '飞行模式：Space上升 Shift+Space下降 | 按住Shift鼠标控上下视角' : '地面模式：Space跳跃');
        return;
      }
      // G 触发挥手叠层动作（上半身；下肢/髋部保持当前基础层）
      if (e.code === 'KeyG') {
        if (this._worker) enterAction(this._worker, 'wave');
        return;
      }
      // PageUp/PageDown 切换快捷栏槽位
      if (e.code === 'PageUp' || e.code === 'PageDown') {
        e.preventDefault();
        const dir = e.code === 'PageUp' ? 1 : -1;
        let next = this.hotbarSlot;
        for (let attempt = 0; attempt < 9; attempt++) {
          next = (next + dir + 9) % 9;
          if (this._hotbarSlots[next] != null) break;
        }
        this.selectHotbarSlot(next);
        return;
      }
    };
    this._onKeyUp = (e) => { this._keys[e.code] = false; };
    this._onMouseDown = (e) => this._handleClick(e);
    this._onMouseMove = (e) => this._handleMouseMove(e);
    this._onMouseUp = () => { this._dragLook = false; };
    this._onPointerLockChange = () => this._handlePointerLockChange();
    this._onContextMenu = (e) => e.preventDefault();
    this._onWheel = (e) => this._handleWheel(e);

    document.addEventListener('keydown', this._onKeyDown);
    document.addEventListener('keyup', this._onKeyUp);
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
    document.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('wheel', this._onWheel);

    // 工具栏模式按钮：建造按钮为模式开关（再点一次退出到非建造/观察模式）；破坏按钮同样可再点退出。
    this._modeBtns = [];
    document.querySelectorAll('.studio-toolbar [data-mode]').forEach(btn => {
      const h = (e) => {
        e.stopPropagation();
        const mode = btn.dataset.mode;
        if (mode === 'place' || mode === 'break') {
          // 点击当前已激活的按钮 → 关闭编辑进入 off；点击未激活的模式 → 切到该模式。
          this.buildMode = (this.buildMode === mode) ? 'off' : mode;
          this._updateModeIndicator();
          this._updateHotbar();
          if (this.buildMode === 'off') {
            this._placePreviewMesh.visible = false;
            this._highlightMesh.visible = false;
            this._toast('非建造模式：鼠标不会放置或破坏方块');
          } else if (mode === 'break') {
            this._toast('破坏模式：左键/右键破坏（再点一次退出）');
          }
        }
      };
      btn.addEventListener('click', h);
      this._modeBtns.push({ btn, h });
    });

    // 撤销按钮：与 Ctrl+Z 共用 _undo 链路
    this._undoBtn = document.getElementById('studioUndoBtn');
    if (this._undoBtn) {
      this._onUndoBtnClick = (e) => {
        e.stopPropagation();
        this._undo();
        this._updateModeIndicator();
      };
      this._undoBtn.addEventListener('click', this._onUndoBtnClick);
    }

    // 方块选择面板：默认收起，左侧三角展开/收起
    this._blockToggleBtn = document.getElementById('studioBlockPanelToggle');
    if (this._blockToggleBtn) {
      this._onBlockToggleClick = (e) => {
        e.stopPropagation();
        const panel = document.getElementById('studioBlockPanel');
        if (!panel) return;
        const open = panel.style.display !== 'flex';
        panel.style.display = open ? 'flex' : 'none';
        this._blockToggleBtn.textContent = open ? '◀' : '▶';
      };
      this._blockToggleBtn.addEventListener('click', this._onBlockToggleClick);
    }

    // 右侧 ❗ 侧钮：展开/收起操作提示面板（保留当前折叠偏好，不影响锁定提示显示逻辑）
    this._hintToggleBtn = document.getElementById('studioHintToggle');
    if (this._hintToggleBtn) {
      this._onHintToggle = (e) => {
        e.stopPropagation();
        const panel = document.getElementById('studioControls');
        if (panel) panel.classList.toggle('studio-hint-collapsed');
      };
      this._hintToggleBtn.addEventListener('click', this._onHintToggle);
      this._hintToggleBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    }

    // 面板关闭按钮（data-close 属性值为面板自身ID）
    this._closeBtns = [];
    document.querySelectorAll('.studio-side-panel [data-close]').forEach(btn => {
      const h = (e) => {
        e.stopPropagation();
        const panel = btn.closest('.studio-side-panel');
        if (panel) panel.style.display = 'none';
      };
      btn.addEventListener('click', h);
      this._closeBtns.push({ btn, h });
    });

    // 种子/布景/装备面板按钮（toggle display）
    this._panelBtns = [];
    const bindPanelToggle = (id, panelId) => {
      const el = document.getElementById(id);
      if (!el) return;
      const h = (e) => {
        e.stopPropagation();
        const panel = document.getElementById(panelId);
        if (!panel) return;
        const isOpen = panel.style.display === 'block';
        // 先关闭所有面板
        document.querySelectorAll('.studio-side-panel').forEach(p => p.style.display = 'none');
        if (!isOpen) panel.style.display = 'block';
      };
      el.addEventListener('click', h);
      this._panelBtns.push({ el, h });
    };
    bindPanelToggle('studioSeedBtn', 'studioSeedPanel');
    bindPanelToggle('studioSetPieceBtn', 'studioSetPiecePanel');
    bindPanelToggle('studioEquipBtn', 'studioEquipPanel');
    bindPanelToggle('studioImportBtn', 'studioImportPanel');

    // 蓝图导入功能
    this._bindSchematicImport();
    // WP36-3/4：大蓝图分区预览与局部导入（独立面板，不影响小蓝图旧路径）
    this._blueprintPartialUI = bindBlueprintPartialUI(this);
    // AI 建筑生成功能
    this._bindAIBuilder();
    // 鼠标模式按钮：点击进入指针锁定
    const toolInd = document.getElementById('studioToolIndicator');
    if (toolInd) {
      this._onToolIndicatorClick = (e) => {
        e.stopPropagation();
        if (!this._fpLocked) {
          this._requestPointerLock();
        }
      };
      toolInd.addEventListener('click', this._onToolIndicatorClick);
    }
  }
  /* ---- 蓝图导入 ---- */

  _bindSchematicImport() {
    const self = this;
    const fileInput = document.getElementById('schematicFileInput');
    const fileInfo = document.getElementById('schematicFileInfo');
    const fileNameEl = document.getElementById('schematicFileName');
    const fileSizeEl = document.getElementById('schematicFileSize');
    const fileDimsEl = document.getElementById('schematicFileDims');
    const importBtn = document.getElementById('doImportBtn');
    const resultEl = document.getElementById('importResult');

    if (!fileInput || !importBtn) return;

    const clearSmallPreview = () => {
      const wrap = document.getElementById('blueprintPreviewWrap');
      if (wrap) wrap.style.display = 'none';
      const pv = document.getElementById('blueprintPreviewCanvas');
      if (pv) { const c = pv.getContext('2d'); if (c) c.clearRect(0, 0, pv.width, pv.height); }
    };
    const resetPartialPreview = (msg) => {
      try { self._blueprintPartialUI?.resetForNewFile?.(msg); } catch (_e) { /* 忽略 */ }
    };
    const showSelectedFile = (name, size, dimsText) => {
      if (fileInfo) fileInfo.style.display = 'block';
      if (fileNameEl) fileNameEl.textContent = '📄 ' + name;
      if (fileSizeEl) fileSizeEl.textContent = '📦 ' + (size / 1024).toFixed(1) + ' KB';
      if (fileDimsEl) fileDimsEl.textContent = dimsText;
    };
    // 快速连续选择文件时，只允许最后一次选择异步回写文件卡与预览（避免旧解析覆盖新文件）。
    let selectSeq = 0;

    this._schematicFile = null;
    this._schematicData = null;

    // ============ 资产库浏览绑定 ============
    const assetLibToggle = document.getElementById('assetLibToggle');
    const assetLibContent = document.getElementById('assetLibContent');
    const assetLibArrow = document.getElementById('assetLibArrow');
    const assetLibList = document.getElementById('assetLibList');
    const assetLibLoading = document.getElementById('assetLibLoading');
    const formatRadios = document.querySelectorAll('input[name="blueprintFormat"]');

    let _assetLibData = null;
    let _assetLibExpanded = false;

    async function loadAssetLib() {
      if (!_assetLibExpanded) return;
      assetLibLoading.style.display = 'block';
      assetLibList.innerHTML = '';
      try {
        const resp = await fetch('/api/blueprint-assets');
        _assetLibData = await resp.json();
        renderAssetLib();
      } catch (e) {
        assetLibLoading.textContent = '加载失败: ' + e.message;
      }
    }

    function getSelectedFormat() {
      const checked = document.querySelector('input[name="blueprintFormat"]:checked');
      return checked ? checked.value : 'schematic';
    }

    function renderAssetLib() {
      if (!_assetLibData) return;
      const fmt = getSelectedFormat();
      const files = _assetLibData.files[fmt] || {};
      const categories = _assetLibData.categories || [];
      let html = '';
      let totalCount = 0;
      for (const cat of categories) {
        const catFiles = files[cat.id] || [];
        totalCount += catFiles.length;
        if (catFiles.length === 0) continue;
        html += '<div style="margin-bottom:8px;">';
        html += '<div style="font-size:11px;color:#94a3b8;margin-bottom:4px;padding:2px 0;border-bottom:1px solid #334155;">' + cat.icon + ' ' + cat.name + ' (' + catFiles.length + ')</div>';
        for (const f of catFiles) {
          html += '<div class="asset-file-item" data-url="' + f.url + '" data-name="' + f.name + '" style="padding:4px 8px;margin:2px 0;background:#1e293b;border-radius:4px;cursor:pointer;font-size:11px;color:#cbd5e1;display:flex;justify-content:space-between;align-items:center;hover:background:#334155;">';
          html += '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">📄 ' + f.name + '</span>';
          html += '<span class="asset-meta" style="color:#64748b;margin-left:6px;flex-shrink:0;font-size:10px;">' + f.sizeKB + 'KB · <span class="asset-dims">解析中...</span></span>';
          html += '</div>';
        }
        html += '</div>';
      }
      if (totalCount === 0) {
        html = '<div style="text-align:center;padding:16px;color:#64748b;font-size:11px;">该格式暂无资产，请先下载蓝图到资产库</div>';
      }
      assetLibList.innerHTML = html;
      assetLibLoading.style.display = 'none';

      // 异步解析每个蓝图文件的尺寸和方块数，更新列表显示
      (async () => {
        const items = assetLibList.querySelectorAll('.asset-file-item');
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const url = item.dataset.url;
          const dimsSpan = item.querySelector('.asset-dims');
          if (!dimsSpan) continue;
          try {
            const resp = await fetch(url);
            const buffer = await resp.arrayBuffer();
            const data = new Uint8Array(buffer);
            const schematic = await parseBlueprint(data, item.dataset.name);
            const b = getSchematicBounds(schematic);
            const dims = schematic.width + '×' + schematic.height + '×' + schematic.length;
            const blocks = b.nonAirCount > 0 ? b.nonAirCount : '?';
            dimsSpan.textContent = blocks + '方块';
            dimsSpan.style.color = '#94a3b8';
          } catch (e) {
            dimsSpan.textContent = '解析失败';
            dimsSpan.style.color = '#ef4444';
          }
        }
      })();


      // 绑定文件点击事件
      assetLibList.querySelectorAll('.asset-file-item').forEach(item => {
        item.addEventListener('click', async () => {
          const url = item.dataset.url;
          const name = item.dataset.name;
          // 高亮选中
          assetLibList.querySelectorAll('.asset-file-item').forEach(i => i.style.background = '#1e293b');
          item.style.background = '#1e3a5f';
          const seq = ++selectSeq;
          try {
            resetPartialPreview('当前文件来自资产库小蓝图，使用上方整图预览与导入。');
            clearSmallPreview();
            showSelectedFile(name, 0, '📐 正在读取资产库文件并解析…');
            assetLibLoading.style.display = 'block';
            assetLibLoading.textContent = '加载中: ' + name;
            const resp = await fetch(url);
            const buffer = await resp.arrayBuffer();
            const data = new Uint8Array(buffer);
            const schematic = await parseBlueprint(data, name);
            if (seq !== selectSeq) return;
            self._schematicData = schematic;
            self._schematicFile = { name, size: data.length };
            // 智能originY
            const bounds = getSchematicBounds(schematic);
            self._schematicBounds = bounds;
            const buildHeight = bounds.nonAirCount > 0 ? (bounds.maxY - bounds.minY + 1) : 0;
            const maxImportHeight = CHUNK_HEIGHT - STUDIO_GROUND_Y;
            const smartOriginY = STUDIO_GROUND_Y - bounds.minY;
            const willClip = buildHeight > maxImportHeight;
            self._originYManuallyEdited = false;
            const originYInputEl0 = document.getElementById('importOriginY');
            if (originYInputEl0) originYInputEl0.value = smartOriginY;
            // 显示文件信息
            fileInfo.style.display = 'block';
            fileNameEl.textContent = '📄 ' + name + ' (资产库)';
            fileSizeEl.textContent = '大小: ' + (data.length / 1024).toFixed(1) + ' KB';
            let dimsText = '尺寸: ' + schematic.width + '×' + schematic.height + '×' + schematic.length + ' | 非空气: ' + bounds.nonAirCount;
            if (willClip) {
              dimsText += ' ⚠️建筑高' + buildHeight + '层，超可导入' + maxImportHeight + '层，顶部将被裁剪';
            }
            fileDimsEl.innerHTML = dimsText;
            fileDimsEl.style.color = willClip ? '#fbbf24' : '#94a3b8';
            importBtn.disabled = false;
            importBtn.textContent = '导入蓝图 (' + name + ')';
            assetLibLoading.style.display = 'none';
            // P1新增：渲染2D预览（只追加，不修改上方逻辑）
            try {
              const { tryRenderBlueprintPreview } = await import('./blueprint-preview.js?v=202612310930');
              if (seq !== selectSeq) return;
              const _wrap = document.getElementById('blueprintPreviewWrap');
              if (_wrap) _wrap.style.display = 'block';
              tryRenderBlueprintPreview('blueprintPreviewCanvas', schematic);
            } catch (_pe) { console.warn('[Studio] blueprint preview failed:', _pe); }
          } catch (e) {
            assetLibLoading.textContent = '加载失败: ' + e.message;
            setTimeout(() => { assetLibLoading.style.display = 'none'; }, 3000);
          }
        });
      });
    }

    // 展开/折叠资产库
    if (assetLibToggle) {
      assetLibToggle.addEventListener('click', () => {
        _assetLibExpanded = !_assetLibExpanded;
        assetLibContent.style.display = _assetLibExpanded ? 'block' : 'none';
        assetLibArrow.textContent = _assetLibExpanded ? '▲' : '▼';
        if (_assetLibExpanded && !_assetLibData) {
          loadAssetLib();
        }
      });
    }

    // 格式切换时刷新列表
    formatRadios.forEach(radio => {
      radio.addEventListener('change', () => {
        if (_assetLibData) renderAssetLib();
      });
    });

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const seq = ++selectSeq;
      if (shouldUsePartialImport(file.size)) {
        this._schematicFile = null;
        this._schematicData = null;
        this._schematicBounds = null;
        resetPartialPreview('大蓝图已选择：正在读取文件并建立分区索引…');
        clearSmallPreview();
        showSelectedFile(file.name, file.size, '📐 大蓝图：正在建立分区索引，稍后显示尺寸、非空气、顶层材质与俯视图…');
        importBtn.disabled = true;
        importBtn.textContent = '请使用下方分区预览导入';
        importBtn.style.background = '#475569';
        if (resultEl) { resultEl.style.display = 'none'; resultEl.textContent = ''; }
        return;
      }
      // 选中新的小文件时：先清掉上一个大蓝图预览与旧小预览，避免文件信息和预览图串台。
      resetPartialPreview('当前文件≤64KB，使用上方整图预览与导入；大蓝图请选择大于 64KB 的文件。');
      clearSmallPreview();
      this._schematicFile = null;
      this._schematicData = null;
      this._schematicBounds = null;
      showSelectedFile(file.name, file.size, '📐 正在解析尺寸与非空气数量…');
      importBtn.disabled = true;
      importBtn.textContent = '⏳ 解析中…';
      importBtn.style.background = '#6b7280';
      if (resultEl) { resultEl.style.display = 'none'; resultEl.textContent = ''; }
      this._schematicFile = file;
      // 新文件重新采用智能推荐 Y，不受上一次文件的「手动编辑」状态影响
      this._originYManuallyEdited = false;
      try {
        const buffer = await file.arrayBuffer();
        if (seq !== selectSeq) return;
        const data = new Uint8Array(buffer);
        const schematic = await parseBlueprint(data, file.name);
        if (seq !== selectSeq) return;
        this._schematicData = schematic;
        // 智能计算推荐originY：让蓝图最低非空气方块刚好落在地面
        const bounds = getSchematicBounds(schematic);
        this._schematicBounds = bounds;
        const buildHeight = bounds.nonAirCount > 0 ? (bounds.maxY - bounds.minY + 1) : 0;
        const maxImportHeight = CHUNK_HEIGHT - STUDIO_GROUND_Y; // 地面以上可导入的最大层数
        const smartOriginY = STUDIO_GROUND_Y - bounds.minY;
        const willClip = buildHeight > maxImportHeight;
        // 更新UI中的originY输入框（如果用户没有手动修改过）
        const originYInput = document.getElementById('importOriginY');
        if (originYInput && !this._originYManuallyEdited) {
          originYInput.value = smartOriginY;
        }
        const clipWarn = willClip ? ` ⚠️建筑高${buildHeight}层，超可导入${maxImportHeight}层，顶部将被裁剪` : '';
        showSelectedFile(file.name, file.size, `📐 ${schematic.width}×${schematic.height}×${schematic.length} 格 | 实际建筑 ${bounds.nonAirCount.toLocaleString()} 非空气 | 推荐Y=${smartOriginY}${clipWarn}`);
        importBtn.disabled = false;
        importBtn.textContent = '🚀 导入蓝图';
        importBtn.style.background = '#4a9eff';
        if (resultEl) { resultEl.style.display = 'none'; resultEl.textContent = ''; }
        // P1新增：渲染2D预览（只追加，不修改上方逻辑）
        try {
          const { tryRenderBlueprintPreview } = await import('./blueprint-preview.js?v=202612310930');
          const _wrap = document.getElementById('blueprintPreviewWrap');
          if (_wrap) _wrap.style.display = 'block';
          tryRenderBlueprintPreview('blueprintPreviewCanvas', schematic);
        } catch (_pe) { console.warn('[Studio] blueprint preview failed:', _pe); }
      } catch (err) {
        if (seq !== selectSeq) return;
        console.error('[Studio] Schematic parse error:', err);
        this._schematicFile = null;
        this._schematicData = null;
        importBtn.disabled = true;
        importBtn.textContent = '❌ 解析失败';
        importBtn.style.background = '#6b7280';
        if (fileDimsEl) fileDimsEl.textContent = '❌ 解析失败：' + (err.message || err);
        clearSmallPreview();
        if (resultEl) {
          resultEl.style.display = 'block';
          resultEl.style.background = 'rgba(220,38,38,0.2)';
          resultEl.style.color = '#fca5a5';
          resultEl.textContent = '❌ 解析失败: ' + err.message + '\n请确认是有效的 .schematic / .schem / .litematic 文件';
        }
      }
    });

    // 监听originY手动编辑
    const originYInputEl = document.getElementById('importOriginY');
    if (originYInputEl) {
      originYInputEl.addEventListener('input', () => { this._originYManuallyEdited = true; });
    }

    importBtn.addEventListener('click', async () => {
      if (!this._schematicFile || !this._schematicData) return;
      importBtn.disabled = true;
      importBtn.textContent = '⏳ 导入中...';
      importBtn.style.background = '#6b7280';

      try {
        // 空值才回退默认；显式输入 0 必须保留（原 `|| 14` 会把合法的 Y=0 改成 14）
        const readIntInput = (id, fallback) => {
          const raw = document.getElementById(id)?.value;
          if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : fallback;
        };
        let originX = readIntInput('importOriginX', 0);
        const originY = readIntInput('importOriginY', STUDIO_GROUND_Y);
        let originZ = readIntInput('importOriginZ', 0);
        const skipAir = document.getElementById('importSkipAir')?.checked !== false;

        const { width, height, length } = this._schematicData;
        const bounds = this._schematicBounds || { minX:0, maxX:width-1, minY:0, maxY:height-1, minZ:0, maxZ:length-1, nonAirCount:0 };
        const bMinX = Number.isFinite(bounds.minX) ? bounds.minX : 0;
        const bMaxX = Number.isFinite(bounds.maxX) ? bounds.maxX : width - 1;
        const bMinZ = Number.isFinite(bounds.minZ) ? bounds.minZ : 0;
        const bMaxZ = Number.isFinite(bounds.maxZ) ? bounds.maxZ : length - 1;

        // 外部地图导入：每次都重置为固定 400×400 干净地皮（清掉旧建筑/旧地形/旧边界外区块），
        // 再把蓝图放到固定地皮上；超出固定地皮的部分按 clipBounds 裁剪，不再按 9 倍扩地。
        const plotReset = this._resetFixedPlot();
        originX = Math.max(STUDIO_PLOT_BOUNDS.minX - bMinX, Math.min(STUDIO_PLOT_BOUNDS.maxX - bMaxX, originX));
        originZ = Math.max(STUDIO_PLOT_BOUNDS.minZ - bMinZ, Math.min(STUDIO_PLOT_BOUNDS.maxZ - bMaxZ, originZ));

        // 执行导入（裁剪在固定地皮内，避免 ensureChunkAt 在边界外生成默认地形）
        const { importSchematicAdvanced } = await import('./schematic-importer.js?v=202612302610');
        const result = importSchematicAdvanced(this._schematicData, this.world, {
          originX, originY, originZ, skipAir,
          clipBounds: STUDIO_PLOT_BOUNDS,
        });

        // 导入后取景：按裁剪后的实际落地范围取景
        const fMinX = Math.max(STUDIO_PLOT_BOUNDS.minX, originX + bMinX);
        const fMaxX = Math.min(STUDIO_PLOT_BOUNDS.maxX, originX + bMaxX);
        const fMinZ = Math.max(STUDIO_PLOT_BOUNDS.minZ, originZ + bMinZ);
        const fMaxZ = Math.min(STUDIO_PLOT_BOUNDS.maxZ, originZ + bMaxZ);
        this.frameImportedArea(fMinX, fMinZ, Math.max(1, fMaxX - fMinX + 1), Math.max(1, fMaxZ - fMinZ + 1));

        // 撤销由 _resetFixedPlot 保存的整场景快照负责，不再 push 局部 schematic_import undo。
        // 显示结果（含高度裁剪警告、固定地皮重置信息）
        if (resultEl) {
          resultEl.style.display = 'block';
          const hasClip = result.clipped > 0;
          resultEl.style.background = hasClip ? 'rgba(234,179,8,0.2)' : 'rgba(34,197,94,0.2)';
          resultEl.style.color = hasClip ? '#fde047' : '#86efac';
          let html = hasClip ? '⚠️ 导入完成（有裁剪）<br>' : '✅ 导入成功！<br>';
          html += '尺寸: ' + result.width + '×' + result.height + '×' + result.length + '<br>';
          html += '放置方块: ' + result.placed + '<br>';
          html += '跳过空气: ' + result.skipped + '<br>';
          if (hasClip) html += '<span style="color:#f87171">⚠️ 超出固定地皮/高度裁剪: ' + result.clipped + ' 个方块未放置</span><br>';
          html += `🧹 已重置 ${STUDIO_PLOT_SIZE}×${STUDIO_PLOT_SIZE} 干净地皮（旧场景已清除）<br>`;
          html += '区块数: ' + this.world.chunks.size;
          resultEl.innerHTML = html;
        }
        this._toast(`✅ 导入成功！放置 ${result.placed} 个方块`);
        // ★第209轮 P0：导入后自动保存
        this.scheduleAutoSave();
        importBtn.textContent = '✅ 导入完成';
        importBtn.style.background = '#22c55e';
        setTimeout(() => { importBtn.disabled = false; importBtn.textContent = '🚀 重新导入'; importBtn.style.background = '#4a9eff'; }, 2000);
      } catch (err) {
        console.error('[Studio] Import error:', err);
        if (resultEl) {
          resultEl.style.display = 'block';
          resultEl.style.background = 'rgba(220,38,38,0.2)';
          resultEl.style.color = '#fca5a5';
          resultEl.textContent = '❌ 导入失败: ' + err.message;
        }
        importBtn.textContent = '❌ 导入失败';
        importBtn.style.background = '#dc2626';
        setTimeout(() => { importBtn.disabled = false; importBtn.textContent = '🚀 重试导入'; importBtn.style.background = '#4a9eff'; }, 2000);
      }
    });
  }

  _updateModeIndicator() {
    const isOff = this.buildMode === 'off';
    const modeName = isOff ? '非建造' : (this.buildMode === 'place' ? '建造' : '破坏');
    const modeIcon = isOff ? '🚫' : (this.buildMode === 'place' ? '🔨' : '💥');
    const placeBtn = document.querySelector('.studio-toolbar [data-mode="place"]');
    const breakBtn = document.querySelector('.studio-toolbar [data-mode="break"]');
    if (placeBtn) {
      placeBtn.classList.toggle('active', !isOff && this.buildMode === 'place');
      placeBtn.setAttribute('aria-pressed', String(!isOff && this.buildMode === 'place'));
      placeBtn.textContent = `🔨 建造${!isOff && this.buildMode === 'place' ? ' ✓' : ''}`;
    }
    if (breakBtn) {
      breakBtn.classList.toggle('active', !isOff && this.buildMode === 'break');
      breakBtn.setAttribute('aria-pressed', String(!isOff && this.buildMode === 'break'));
    }
    // 更新工具栏中的模式标签
    const modeLabel = document.getElementById('studioMode');
    if (modeLabel) {
      if (!this.active) { modeLabel.textContent = ''; }
      else {
        const lockInfo = isOff ? '🚫' : (this._fpLocked ? '🔨' : '🖱️');
        const undoInfo = this._undoStack ? ` (撤销:${this._undoStack.length})` : '';
        modeLabel.textContent = `${lockInfo} ${modeName}` + undoInfo;
      }
    }
    // 更新右下角工具指示器
    const indicator = document.getElementById('studioToolIndicator');
    if (indicator) {
      if (!this.active) { indicator.style.display = 'none'; }
      else {
        indicator.style.display = 'flex';
        const icon = document.getElementById('studioToolIcon');
        const label = document.getElementById('studioToolLabel');
        if (this.placingSetpiece) {
          if (icon) icon.textContent = '🎬';
          if (label) label.textContent = `放置：${this._placingName||''}`;
          indicator.style.borderColor = '#fbbf24';
        } else if (!this._fpLocked) {
          if (icon) icon.textContent = isOff ? '🚫' : '🖱️';
          if (label) label.textContent = isOff ? '非建造' : '鼠标模式';
          indicator.style.borderColor = isOff ? '#94a3b8' : '#60a5fa';
        } else {
          if (icon) icon.textContent = modeIcon;
          if (label) label.textContent = modeName;
          indicator.style.borderColor = isOff ? '#94a3b8' : (this.buildMode === 'place' ? '#4ade80' : '#f87171');
        }
      }
    }
  }


  /* ---- AI 建筑生成 ---- */

  _bindAIBuilder() {
    const self = this;
    this._aiStructures = null;
    this._aiStats = null;

    const tabFile = document.getElementById('tabFileImport');
    const tabAi = document.getElementById('tabAiBuild');
    const fileTab = document.getElementById('blueprintFileTab');
    const aiTab = document.getElementById('blueprintAiTab');
    const promptEl = document.getElementById('aiBuildPrompt');
    const genBtn = document.getElementById('aiBuildBtn');
    const clearBtn = document.getElementById('aiBuildClearBtn');
    const progressEl = document.getElementById('aiBuildProgress');
    const resultEl = document.getElementById('aiBuildResult');
    const statsEl = document.getElementById('aiBuildStats');
    const importBtn = document.getElementById('aiBuildImportBtn');
    const regenBtn = document.getElementById('aiBuildRegenBtn');
    const errorEl = document.getElementById('aiBuildError');
    const scaleEl = document.getElementById('aiBuildScale');

    if (!tabFile || !tabAi || !genBtn) return;

    // 标签切换
    function switchTab(which) {
      const isAi = which === 'ai';
      tabFile.style.background = isAi ? 'transparent' : '#1e3a5f';
      tabFile.style.color = isAi ? '#94a3b8' : '#fff';
      tabFile.style.borderBottomColor = isAi ? 'transparent' : '#4a9eff';
      tabAi.style.background = isAi ? '#1e3a5f' : 'transparent';
      tabAi.style.color = isAi ? '#fff' : '#94a3b8';
      tabAi.style.borderBottomColor = isAi ? '#4a9eff' : 'transparent';
      fileTab.style.display = isAi ? 'none' : 'block';
      aiTab.style.display = isAi ? 'block' : 'none';
    }
    tabFile.addEventListener('click', () => switchTab('file'));
    tabAi.addEventListener('click', () => switchTab('ai'));

    // 快捷示例按钮
    document.querySelectorAll('.ai-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (promptEl) promptEl.value = btn.dataset.prompt || '';
      });
    });

    // 清空
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (promptEl) promptEl.value = '';
        resultEl.style.display = 'none';
        errorEl.style.display = 'none';
        self._aiStructures = null;
        self._aiStats = null;
      });
    }

    // 生成
    async function doGenerate() {
      const desc = promptEl ? promptEl.value.trim() : '';
      if (!desc) {
        showError('请先输入建筑描述');
        return;
      }
      resultEl.style.display = 'none';
      errorEl.style.display = 'none';
      progressEl.style.display = 'block';
      genBtn.disabled = true;
      genBtn.textContent = '生成中（自动修正中）...';

      try {
        const scale = scaleEl ? scaleEl.value : 'medium';
        const data = await generateBuilding(desc, scale);
        const parsed = parseBuildingJSON(JSON.stringify(data));
        self._aiStructures = parsed.structures;
        self._aiStats = getBuildingStats(parsed.structures);

        // 自动缓存到本地唯一文件（每次生成覆盖，不积累冗余）
        try {
          await fetch('/api/cache-building', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              structures: parsed.structures,
              description: desc,
              scale: scale,
              stats: self._aiStats,
            }),
          });
        } catch (e) { /* 缓存失败不影响主流程 */ }

        const s = self._aiStats;
        const attempts = data.attempts || (data.stats && data.stats.attempts) || 1;
        const attemptInfo = attempts > 1
          ? '<br>🔄 自动修正: 第1次失败后重试' + (attempts - 1) + '次成功'
          : '<br>✅ 一次生成成功';
        statsEl.innerHTML =
          '📐 尺寸: ' + s.width + ' × ' + s.height + ' × ' + s.depth + ' 方块<br>' +
          '🧱 总方块数: ' + s.blockCount + '<br>' +
          '📦 fill区域: ' + s.fillCount + ' 个 | 单方块: ' + s.setblockCount + ' 个<br>' +
          '📏 规模: ' + (data.stats && data.stats.scale ? data.stats.scale : scale) + '<br>' +
          '⏱️ 生成耗时: ' + (data.stats ? data.stats.elapsedSec + 's' : '?') +
          attemptInfo;
        resultEl.style.display = 'block';
      } catch (e) {
        showError(e.message || '生成失败');
      } finally {
        progressEl.style.display = 'none';
        genBtn.disabled = false;
        genBtn.textContent = '✨ 生成建筑';
      }
    }
    genBtn.addEventListener('click', doGenerate);
    if (regenBtn) regenBtn.addEventListener('click', doGenerate);

    function showError(msg) {
      errorEl.textContent = '❌ ' + msg;
      errorEl.style.display = 'block';
    }

    // 导入影棚（含9倍地基动态扩展）
    if (importBtn) {
      importBtn.addEventListener('click', () => {
        if (!self._aiStructures) {
          showError('请先生成建筑');
          return;
        }
        const _readAiInt = (id, fallback) => {
          const raw = document.getElementById(id)?.value;
          if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : fallback;
        };
        let originX = _readAiInt('importOriginX', 0);
        const originY = _readAiInt('importOriginY', STUDIO_GROUND_Y);
        let originZ = _readAiInt('importOriginZ', 0);

        try {
          // 计算建筑边界
          const bStats = getBuildingStats(self._aiStructures);
          const bWidth = bStats.width || 1;
          const bHeight = bStats.height || 1;
          const bDepth = bStats.depth || 1;

          // 自建/AI 建筑：按建筑实际占地重新确定 9 倍动态地皮（长宽各×3，建筑占中心 1/9），
          // 不沿用历史地皮；每次都先清空旧场景再铺这块干净动态地皮。
          if (bWidth <= STUDIO_PLOT_SIZE) {
            const minWorldX = originX + (bStats.minX || 0);
            if (minWorldX < STUDIO_PLOT_BOUNDS.minX) originX += STUDIO_PLOT_BOUNDS.minX - minWorldX;
            else if (minWorldX + bWidth - 1 > STUDIO_PLOT_BOUNDS.maxX) originX -= (minWorldX + bWidth - 1) - STUDIO_PLOT_BOUNDS.maxX;
          }
          if (bDepth <= STUDIO_PLOT_SIZE) {
            const minWorldZ = originZ + (bStats.minZ || 0);
            if (minWorldZ < STUDIO_PLOT_BOUNDS.minZ) originZ += STUDIO_PLOT_BOUNDS.minZ - minWorldZ;
            else if (minWorldZ + bDepth - 1 > STUDIO_PLOT_BOUNDS.maxZ) originZ -= (minWorldZ + bDepth - 1) - STUDIO_PLOT_BOUNDS.maxZ;
          }
          const aiPlot = computeDynamicPlotBounds(
            bWidth, bDepth,
            originX + (bStats.minX || 0), originZ + (bStats.minZ || 0),
            STUDIO_PLOT_BOUNDS
          );
          const aiReset = self._resetStudioPlot(aiPlot, 'dynamic');

          // 放置建筑（地皮已重置干净，无需再局部清地形/补地基）
          const result = writeBuildingToWorld(self._aiStructures, self.world, originX, originY, originZ);

          if (typeof self.frameImportedArea === 'function') {
            self.frameImportedArea(
              originX + (bStats.minX || 0),
              originZ + (bStats.minZ || 0),
              bWidth,
              bDepth
            );
          }

          const name = suggestBuildingName(promptEl ? promptEl.value : 'building');
          let resultHtml = '<br><br><span style="color:#4ade80;">✅ 已导入影棚！</span><br>';
          resultHtml += '📐 建筑尺寸: ' + bWidth + '×' + bHeight + '×' + bDepth + '<br>';
          resultHtml += '🧱 放置方块: ' + result.placed;
          if (result.skipped > 0) resultHtml += '（跳过 ' + result.skipped + '）';
          resultHtml += '<br>🏗️ 动态地皮（9倍，已清空旧场景）: ' + aiReset.width + '×' + aiReset.length + '<br>';
          resultHtml += '📦 区块数: ' + self.world.chunks.size;
          statsEl.innerHTML += resultHtml;

          // 撤销由 _resetStudioPlot 保存的整场景快照负责（Ctrl+Z 一步还原导入前场景）。
          // ★第209轮 P0：导入后自动保存
          self.scheduleAutoSave();
        } catch (e) {
          showError('导入失败: ' + e.message);
        }
      });
    }

    // 导出到蓝图库
    const exportBtn = document.getElementById('aiExportBtn');
    const exportResult = document.getElementById('aiExportResult');
    if (exportBtn) {
      exportBtn.addEventListener('click', async () => {
        if (!self._aiStructures) {
          showError('请先生成建筑');
          return;
        }
        const nameInput = document.getElementById('aiExportName');
        const catSelect = document.getElementById('aiExportCategory');
        const name = nameInput ? nameInput.value.trim() : '';
        if (!name) {
          if (exportResult) {
            exportResult.style.display = 'block';
            exportResult.style.color = '#f87171';
            exportResult.textContent = '❌ 请输入建筑名称';
          }
          return;
        }
        const category = catSelect ? catSelect.value : '01-建筑';
        exportBtn.disabled = true;
        exportBtn.textContent = '导出中...';
        if (exportResult) exportResult.style.display = 'none';

        try {
          const resp = await fetch('/api/export-building', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, category }),
          });
          const data = await resp.json();
          if (data.ok && data.exported) {
            const e = data.exported;
            if (exportResult) {
              exportResult.style.display = 'block';
              exportResult.style.color = '#4ade80';
              exportResult.innerHTML = '✅ 已导出到蓝图库！<br>' +
                '📁 路径: schematic/' + e.category + '/' + e.name + '.schematic<br>' +
                '📐 尺寸: ' + e.width + '×' + e.height + '×' + e.length + ' | 🧱 ' + e.blockCount + '方块';
            }
          } else {
            throw new Error(data.error || '导出失败');
          }
        } catch (e) {
          if (exportResult) {
            exportResult.style.display = 'block';
            exportResult.style.color = '#f87171';
            exportResult.textContent = '❌ ' + (e.message || '导出失败');
          }
        } finally {
          exportBtn.disabled = false;
          exportBtn.textContent = '📥 导出到蓝图库';
        }
      });
    }
  }

  _unbindEvents() {
    if (this._onKeyDown) document.removeEventListener('keydown', this._onKeyDown);
    if (this._onKeyUp) document.removeEventListener('keyup', this._onKeyUp);
    if (this._onClick) document.removeEventListener('click', this._onClick);
    if (this._onMouseDown) document.removeEventListener('mousedown', this._onMouseDown);
    if (this._onMouseMove) document.removeEventListener('mousemove', this._onMouseMove);
    if (this._onMouseUp) document.removeEventListener('mouseup', this._onMouseUp);
    if (this._onPointerLockChange) document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    if (this._onContextMenu) document.removeEventListener('contextmenu', this._onContextMenu);
    if (this._onWheel) document.removeEventListener('wheel', this._onWheel);
    this._closeBtns?.forEach(({ btn, h }) => btn.removeEventListener('click', h));
    this._panelBtns?.forEach(({ el, h }) => el.removeEventListener('click', h));
    this._modeBtns?.forEach(({ btn, h }) => btn.removeEventListener('click', h));
    if (this._undoBtn) this._undoBtn.removeEventListener('click', this._onUndoBtnClick);
    if (this._blockToggleBtn) this._blockToggleBtn.removeEventListener('click', this._onBlockToggleClick);
    this._undoBtn = null;
    this._blockToggleBtn = null;
    if (this._hintToggleBtn) this._hintToggleBtn.removeEventListener('click', this._onHintToggle);
    this._modeBtns = [];
    this._hintToggleBtn = null;
    this._closeBtns = [];
    this._panelBtns = [];
    // 移除鼠标模式按钮点击事件
    if (this._onToolIndicatorClick) {
      const toolInd = document.getElementById('studioToolIndicator');
      if (toolInd) toolInd.removeEventListener('click', this._onToolIndicatorClick);
      this._onToolIndicatorClick = null;
    }
  }

  _handleClick(e) {
    if (!this.active) return;

    // 忽略UI面板上的点击（不触发放置/破坏/锁定）
    if (e.target.closest('.studio-side-panel') ||
        e.target.closest('.studio-toolbar') ||
        e.target.closest('.studio-hotbar') ||
        e.target.closest('.studio-block-panel') ||
        e.target.closest('.studio-place-preview') ||
        e.target.closest('.studio-tool-indicator') ||
        e.target.closest('.studio-controls-hint') ||
        e.target.closest('.studio-toast')) return;

    // 如果没有锁定指针：先请求锁定；锁定被浏览器拒绝时降级为按住拖拽环视 + 准心建造。
    if (!document.pointerLockElement) {
      const canvas = document.getElementById('gameCanvas');
      if (canvas) {
        try {
          const p = canvas.requestPointerLock();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (err) {
          // 指针锁定不可用/被拒绝：不抛未捕获 promise，进入拖拽环视降级。
        }
      }
      // 启动拖拽环视（锁定成功后 pointerlockchange 会接管，拖拽状态停用）。
      this._dragLook = true;
      this._dragPrevX = e.clientX;
      this._dragPrevY = e.clientY;

      // 降级建造：锁定不可用时仍允许点击准心处放置/破坏（射线固定打向屏幕中心，不依赖鼠标指针）。
      if (this.placingSetpiece) {
        this.confirmPlacement();
        return;
      }
      if (e.button === 0) {
        if (this.buildMode === 'place') {
          this._placeBlock();
        } else if (this.buildMode === 'break') {
          this._breakBlock();
        }
      }
      if (e.button === 2) {
        if (this.buildMode !== 'off') this._breakBlock();
      }
      return;
    }

    // 如果正在放置布景
    if (this.placingSetpiece) {
      this.confirmPlacement();
      return;
    }

    // 左键=放置/破坏（非建造模式不响应）
    if (e.button === 0) {
      if (this.buildMode === 'place') {
        this._placeBlock();
      } else if (this.buildMode === 'break') {
        this._breakBlock();
      }
    }
    // 右键=破坏（建造/破坏模式均可用；非建造模式不响应）
    if (e.button === 2 && this.buildMode !== 'off') {
      this._breakBlock();
    }
  }

  _handleMouseMove(e) {
    if (!this.active) return;

    // 锁定模式：鼠标位移直接驱动 yaw/pitch（原有第一人称/第三人称锁定逻辑）
    if (this._fpLocked) {
      const sensitivity = 0.002;
      if (this._camMode === 'first') {
        this._fpYaw -= e.movementX * sensitivity;
        this._fpPitch += e.movementY * sensitivity;
      } else {
        const shiftHeld = this._keys['ShiftLeft'] || this._keys['ShiftRight'];
        if (shiftHeld) {
          this._fpPitch += e.movementY * sensitivity;
        } else {
          this._fpYaw -= e.movementX * sensitivity;
        }
      }
      this._fpPitch = Math.max(-Math.PI / 2 + 0.1, Math.min(Math.PI / 2 - 0.1, this._fpPitch));
      this._updateCameraFromFP();
      return;
    }

    // 拖拽环视降级：未锁定且按住画布拖动时，按客户坐标增量旋转（不依赖指针锁定）。
    if (this._dragLook) {
      const sensitivity = 0.005;
      const dx = e.clientX - this._dragPrevX;
      const dy = e.clientY - this._dragPrevY;
      this._dragPrevX = e.clientX;
      this._dragPrevY = e.clientY;
      this._fpYaw -= dx * sensitivity;
      const shiftHeld = this._keys['ShiftLeft'] || this._keys['ShiftRight'];
      if (shiftHeld || this._camMode === 'first') {
        this._fpPitch += dy * sensitivity;
      }
      this._fpPitch = Math.max(-Math.PI / 2 + 0.1, Math.min(Math.PI / 2 - 0.1, this._fpPitch));
      this._updateCameraFromFP();
    }
  }

  _handlePointerLockChange() {
    const wasLocked = this._fpLocked;
    this._fpLocked = !!document.pointerLockElement;
    // 锁定获得：停用拖拽环视，交回指针锁定模式；释放：回到可拖拽环视状态。
    if (this._fpLocked) this._dragLook = false;
    if (wasLocked && !this._fpLocked) {
      this._escGrace = true;
      clearTimeout(this._escGraceTimer);
      this._escGraceTimer = setTimeout(() => { this._escGrace = false; }, 400);
      // 清除按键状态，防止残留移动
      this._keys = {};
    }
    if (this._crosshair) {
      // 锁定中显示准心；降级（拖拽环视）模式下同样保留准心作为屏幕中心瞄准点。
      this._crosshair.style.display = this.active ? 'block' : 'none';
    }
    // 显示/隐藏锁定提示
    const controls = document.getElementById('studioControls');
    if (controls) {
      controls.style.display = this._fpLocked ? 'none' : 'flex';
    }
    this._updateModeIndicator();
  }

  _handleWheel(e) {
    if (!this.active) return;
    // 滚轮切换快捷栏槽位（鼠标模式/锁定模式均可）
    if (!this._fpLocked) {
      // 鼠标模式下仅在快捷栏区域滚动时生效
      if (!e.target.closest('.studio-hotbar')) return;
    }
    e.preventDefault();
    const cur = this.hotbarSlot;
    const dir = e.deltaY > 0 ? 1 : -1;
    // 找到下一个非空槽
    let next = cur;
    for (let attempt = 0; attempt < 9; attempt++) {
      next = (next + dir + 9) % 9;
      if (this._hotbarSlots[next] != null) break;
    }
    if (next !== cur) this.selectHotbarSlot(next);
  }

  /* ---- 种子系统 ---- */

  applySeed(seedId) {
    console.log('[Studio] Applying seed:', seedId);
    // 重落种子 = 替换为默认 64×64 干净动态地皮（清掉旧区块，避免旧演示世界残留）
    this._resetStudioPlot({ minX: -32, maxX: 31, minZ: -32, maxZ: 31 }, 'dynamic');

    const seed = SEED_PRESETS[seedId];
    if (!seed) { console.warn('[Studio] Unknown seed:', seedId); return; }

    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    const groundY = STUDIO_GROUND_Y;

    switch (seedId) {
      case 'plains':
        this._generateFlatTerrain(groundY, BlockType.GRASS);
        break;
      case 'platform':
        // 纯净平台：只有一层地基，无任何装饰
        this._generateFlatTerrain(groundY, BlockType.STONE);
        break;
      case 'castle_grounds':
        this._generateFlatTerrain(groundY, BlockType.BRICK);
        // 放置城堡在中心
        if (STRUCTURE_GENERATORS.castle) {
          this.world.buildStructureInstant(generateStructure('castle', 0, groundY + 1, 0));
        }
        break;
      case 'village':
        this._generateFlatTerrain(groundY, BlockType.GRASS);
        // 放置多栋小屋
        if (STRUCTURE_GENERATORS.house) {
          this.world.buildStructureInstant(generateStructure('house', -8, groundY + 1, -5));
          this.world.buildStructureInstant(generateStructure('house', 6, groundY + 1, -4));
          this.world.buildStructureInstant(generateStructure('house', -4, groundY + 1, 8));
        }
        // 路径
        for (let x = -hw + 2; x < hw - 2; x++) {
          this.world.setBlock(x, groundY, 0, BlockType.PATH);
        }
        break;
      case 'mountain':
        this._generateHillyTerrain(groundY, BlockType.GRASS);
        break;
      case 'arena':
        this._generateArenaTerrain(groundY);
        break;
    }

    // 重建所有区块
    this._rebuildAllChunks();
    this.scheduleAutoSave();
  }

  _generateFlatTerrain(groundY, blockType) {
    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    for (let x = -hw; x < hw; x++) {
      for (let z = -hd; z < hd; z++) {
        this.world.setBlock(x, groundY - 1, z, BlockType.DIRT);
        this.world.setBlock(x, groundY, z, blockType);
      }
    }
  }

  _generateHillyTerrain(groundY, blockType) {
    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    // 简单的伪随机丘陵
    for (let x = -hw; x < hw; x++) {
      for (let z = -hd; z < hd; z++) {
        const h = Math.floor(
          Math.sin(x * 0.3) * 2 + Math.cos(z * 0.25) * 3 +
          Math.sin((x + z) * 0.15) * 2
        );
        const y = groundY + h;
        for (let dy = groundY - 2; dy <= y; dy++) {
          this.world.setBlock(x, dy, z, dy === y ? blockType : BlockType.DIRT);
        }
      }
    }
  }

  _generateArenaTerrain(groundY) {
    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    // 圆形竞技场
    for (let x = -hw; x < hw; x++) {
      for (let z = -hd; z < hd; z++) {
        const dist = Math.sqrt(x * x + z * z);
        if (dist < 15) {
          this.world.setBlock(x, groundY, z, BlockType.SAND);
          this.world.setBlock(x, groundY - 1, z, BlockType.DIRT);
        } else if (dist < 17) {
          this.world.setBlock(x, groundY, z, BlockType.STONE);
          this.world.setBlock(x, groundY + 1, z, BlockType.STONE);
          this.world.setBlock(x, groundY - 1, z, BlockType.DIRT);
        } else {
          this.world.setBlock(x, groundY, z, BlockType.GRASS);
          this.world.setBlock(x, groundY - 1, z, BlockType.DIRT);
        }
      }
    }
  }

  /** 确保影棚范围内所有区块都已创建 */
  /**
   * 计算自建建筑应使用的 9 倍动态地皮范围（以建筑实际占地为中心，长宽各×3，面积9倍）。
   * 与旧逻辑不同：返回的是“当前建筑应确定的完整地皮”，可以扩大也可以缩小/移动，
   * 不再与历史地皮取并集；相同则返回 null。
   */
  _getGroundExpansionRange(buildingWidth, buildingDepth, originX, originZ) {
    const desired = computeDynamicPlotBounds(buildingWidth, buildingDepth, originX, originZ, STUDIO_PLOT_BOUNDS);
    const cur = this._getStudioBounds();
    if (boundsEqual(desired, cur)) return null;
    return desired;
  }

  /**
   * 更新当前地基范围（始终封顶在固定最大地皮 400×400 内）
   */
  _updateGroundBounds(bounds) {
    if (bounds) {
      this._currentGroundBounds = clampBoundsToPlot(bounds, STUDIO_PLOT_BOUNDS);
    }
  }

  /** 把当前完整场景压成一份存档字符串作为单步整场景撤销快照（先按当前地皮范围过滤）。 */
  _captureSceneUndoSnapshot() {
    try {
      const saved = this._saveStudioData();
      if (!saved || !saved.ok) return null;
      return localStorage.getItem('voxel_studio_data');
    } catch (err) {
      console.warn('[Studio] Scene snapshot failed:', err);
      return null;
    }
  }

  /**
   * 重置为一块干净地皮：清掉全部旧区块/旧建筑/旧地形，按给定 bounds 重建只有泥土底层+草地表的空场地。
   * - 外部地图导入：bounds=固定 400×400，mode='fixed'；
   * - 自建建筑：bounds=建筑占地×3 的动态范围，mode='dynamic'。
   * 默认先保存一份上一场景快照，Ctrl+Z 可整场景还原。
   */
  _resetStudioPlot(bounds, mode = 'fixed', options = {}) {
    const target = clampBoundsToPlot(bounds, STUDIO_PLOT_BOUNDS);
    const world = this.world;
    if (!world || !world.chunks) throw new Error('影棚世界尚未就绪');
    const captureUndo = options.captureUndo !== false;

    const undoRaw = captureUndo ? this._captureSceneUndoSnapshot() : null;

    // 1) 清空所有旧区块（包含历史遗留的边界外区块）；适配器会同步清空 v4 真值世界。
    if (typeof world.clearAll === 'function') world.clearAll();
    else {
      for (const [, chunk] of world.chunks) { chunk.blocks.fill(0); chunk.dirty = true; }
    }
    if (this._v4World && !this._v4Bridge) {
      try { this._v4World.clearAll(); } catch (e) { /* 不阻断旧影棚 */ }
    }

    // 2) 只创建新地皮覆盖到的空区块（绕开 generateChunkData，避免重新长出默认全高地形和树木）。
    const AREA = CHUNK_SIZE * CHUNK_SIZE;
    const minCx = Math.floor(target.minX / CHUNK_SIZE);
    const maxCx = Math.floor(target.maxX / CHUNK_SIZE);
    const minCz = Math.floor(target.minZ / CHUNK_SIZE);
    const maxCz = Math.floor(target.maxZ / CHUNK_SIZE);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const chunk = new Chunk(cx, cz);
        chunk.dirty = false;
        world.chunks.set(cx + ',' + cz, chunk);
      }
    }

    // 3) 直接写干净地皮：Y=13 泥土层，Y=14 表层面（草地）；上方全空气。
    const groundType = options.groundType != null ? options.groundType : BlockType.GRASS;
    const dirtBase = (STUDIO_GROUND_Y - 1) * AREA;
    const topBase = STUDIO_GROUND_Y * AREA;
    for (let x = target.minX; x <= target.maxX; x++) {
      const cx = Math.floor(x / CHUNK_SIZE);
      const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      for (let z = target.minZ; z <= target.maxZ; z++) {
        const cz = Math.floor(z / CHUNK_SIZE);
        const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const chunk = world.chunks.get(cx + ',' + cz);
        if (!chunk) continue;
        const base = lx + lz * CHUNK_SIZE;
        chunk.blocks[base + dirtBase] = BlockType.DIRT;
        chunk.blocks[base + topBase] = groundType;
      }
    }

    // 4) 重建旧渲染层网格，再把新地皮同步到 v4 真值世界（工人贴地/动作运行时也拿到同一份地皮）。
    for (const key of world.chunks.keys()) {
      if (world._rebuildChunk) world._rebuildChunk(key);
    }
    if (typeof this._syncOldTerrainToV4Once === 'function') this._syncOldTerrainToV4Once();
    world.revision = (world.revision || 0) + 1;

    this._currentGroundBounds = target;
    this._plotMode = mode;
    // 旧场景已被整块替换，旧方块级撤销不再适用；只保留这一份整场景快照。
    this._undoStack = undoRaw ? [{ type: 'scene_snapshot', raw: undoRaw }] : [];
    // 若工人当前位置已不在新地皮内，先钳回地皮内；具体取景由导入流程随后调用 frameImportedArea。
    if (this._fpPos) {
      this._fpPos.x = Math.max(target.minX + 1, Math.min(target.maxX, this._fpPos.x));
      this._fpPos.z = Math.max(target.minZ + 1, Math.min(target.maxZ, this._fpPos.z));
    }
    this._updateModeIndicator();
    return { bounds: target, mode, ...boundsSize(target), undo: !!undoRaw };
  }

  /** 外部地图导入：重置为固定 400×400 干净地皮。 */
  _resetFixedPlot(options = {}) {
    return this._resetStudioPlot(fixedPlotBounds(), 'fixed', options);
  }

  /** 当前可活动/可编辑的世界边界（默认 64×64，随大蓝图地基扩展） */
  _getStudioBounds() {
    const gb = this._currentGroundBounds;
    if (gb && Number.isFinite(gb.minX) && Number.isFinite(gb.maxX) && Number.isFinite(gb.minZ) && Number.isFinite(gb.maxZ)) {
      return gb;
    }
    return { minX: -32, maxX: 31, minZ: -32, maxZ: 31 };
  }

  /**
   * 蓝图/建筑导入后把工人移到建筑正面外侧并朝向建筑取景。
   * 修复：导入默认放在原点 (0,0)，工人出生点 (0,4) 朝 -Z 正好贴/卡在建筑南墙里，看不到建筑全貌。
   */
  frameImportedArea(originX = 0, originZ = 0, width = 1, length = 1) {
    const w = Math.max(1, Number(width) || 1);
    const d = Math.max(1, Number(length) || 1);
    const cx = Math.round(originX + w / 2);
    let z = Math.round(originZ + d + 5);
    const gb = this._getStudioBounds();
    // 若建筑南侧超出地基边界，退到建筑北侧（同样朝建筑看）
    let yaw = 0;
    if (z > gb.maxZ) {
      z = Math.round(originZ - 5);
      yaw = Math.PI;
    }
    z = Math.max(gb.minZ + 1, Math.min(gb.maxZ, z));
    const cxClamped = Math.max(gb.minX + 1, Math.min(gb.maxX, cx));
    this._fpPos.set(cxClamped, STUDIO_GROUND_Y + 1, z);
    this._fpYaw = yaw;
    this._fpPitch = 0;
    this._verticalVel = 0;
    this._fpOnGround = true;
    this._flyMode = false;
    this._updateCameraFromFP();
    if (this._worker) {
      const facing = this._fpYaw + Math.PI;
      this._worker.group.position.set(this._fpPos.x, this._fpPos.y, this._fpPos.z);
      this._worker.facingAngle = facing;
      this._worker.group.rotation.y = facing;
      if (typeof this._worker.refreshGround === 'function') {
        try { this._worker.refreshGround(); } catch (e) { /* 兼容旧工人 */ }
      }
    }
  }

  _ensureStudioChunks() {
    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    // 遍历影棚区域内的每个区块（步长=CHUNK_SIZE=16）
    for (let x = -hw; x < hw; x += 16) {
      for (let z = -hd; z < hd; z += 16) {
        if (this.world.ensureChunkAt) this.world.ensureChunkAt(x, z);
      }
    }
  }

  _clearWorld() {
    // 遍历所有动态区块（不限于64×64），直接填充空气，高效清除
    if (this.world.chunks) {
      for (const [key, chunk] of this.world.chunks) {
        chunk.blocks.fill(0);
        chunk.dirty = true;
      }
    }
    // v4 真值世界同步清空，随后种子地形经适配器重新落 v4。
    if (this._v4World) {
      try { this._v4World.clearAll(); } catch (e) { /* 不阻断旧影棚 */ }
    }
    this._rebuildAllChunks();
  }

  /* ---- 布景道具放置 ---- */

  startPlaceSetpiece(pieceId) {
    console.log('[Studio] Starting setpiece placement:', pieceId);
    this.placingSetpiece = pieceId;
    this._placingName = pieceId;

    // 通知UI
    const confirmBtn = document.getElementById('studioPlaceConfirmBtn');
    const cancelBtn = document.getElementById('studioPlaceCancelBtn');
    if (confirmBtn) confirmBtn.style.display = 'inline-block';
    if (cancelBtn) cancelBtn.style.display = 'inline-block';
  }

  confirmPlacement() {
    if (!this.placingSetpiece || !this.ghostMesh) return;

    const pos = this.ghostMesh ? this.ghostMesh.position : this.camera.position;
    console.log('[Studio] Placing setpiece:', this.placingSetpiece, 'at', pos.x, pos.y, pos.z);

    if (STRUCTURE_GENERATORS[this.placingSetpiece]) {
      // 布景从地面顶部（Y=15）开始建造，避免与地表方块重叠
      const blocks = generateStructure(this.placingSetpiece, Math.round(pos.x), STUDIO_GROUND_Y + 1, Math.round(pos.z));
      if (blocks && blocks.length) {
        // 记录每个待放置方块的原值，用于撤销
        const undoBlocks = blocks.map((b) => ({
          x: b.x, y: b.y, z: b.z,
          prev: this.world.getBlock(b.x, b.y, b.z),
          type: b.type,
        }));
        this.world.buildStructureInstant(blocks);
        this._pushUndo({ type: 'structure', blocks: undoBlocks });
        this._toast(`已放置：${this._placingName || this.placingSetpiece}`);
        this.scheduleAutoSave();
      } else {
        this._toast('该布景暂不可用');
      }
      this._rebuildAllChunks();
    }

    this._cancelPlacementUI();
  }

  cancelPlacement() {
    this._cancelPlacementUI();
  }

  _cancelPlacementUI() {
    this.placingSetpiece = null;
    this._placingName = null;
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      this.ghostMesh = null;
    }
    const confirmBtn = document.getElementById('studioPlaceConfirmBtn');
    const cancelBtn = document.getElementById('studioPlaceCancelBtn');
    if (confirmBtn) confirmBtn.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'none';
  }

  /* ---- 快捷栏 ---- */

  selectHotbarSlot(index) {
    if (index < 0 || index >= 9) return;
    this.hotbarSlot = index;
    const bt = this._hotbarSlots[index];
    if (bt != null) {
      this.selectedBlockType = bt;
    }
    this._syncBlockSelectionUI();
  }

  /** 将方块类型分配到快捷栏指定槽位 */
  assignHotbarSlot(slotIndex, blockType) {
    if (slotIndex < 0 || slotIndex >= 9) return;
    this._hotbarSlots[slotIndex] = blockType;
    if (slotIndex === this.hotbarSlot) {
      this.selectedBlockType = blockType || this._hotbarSlots.find(b => b != null) || BlockType.BRICK;
    }
    this._updateHotbar();
    this._syncBlockSelectionUI();
  }

  /** 清空快捷栏槽位 */
  clearHotbarSlot(slotIndex) {
    if (slotIndex < 0 || slotIndex >= 9) return;
    this._hotbarSlots[slotIndex] = null;
    if (slotIndex === this.hotbarSlot) {
      // 当前槽被清空，选到下一个非空槽
      const next = this._hotbarSlots.findIndex(b => b != null);
      if (next !== -1) {
        this.hotbarSlot = next;
        this.selectedBlockType = this._hotbarSlots[next];
      }
    }
    this._updateHotbar();
    this._syncBlockSelectionUI();
  }

  _syncBlockSelectionUI() {
    // 快捷栏高亮
    const hotbar = document.getElementById('studioHotbar');
    if (hotbar) {
      hotbar.querySelectorAll('.hotbar-slot').forEach((slot, i) => {
        slot.classList.toggle('active', i === this.hotbarSlot);
      });
    }
    // 左侧方块面板作为「方块库」独立展示，不与快捷栏选中态同步高亮；
    // 用户通过拖拽或点击来主动把方块放入快捷栏槽位。
    // 同步方块下拉框
    const sel = document.getElementById('studioBlockSelect');
    if (sel) sel.value = String(this.selectedBlockType);
    // 工具栏选中方块名称
    const nameEl = document.getElementById('studioSelectedBlock');
    if (nameEl) {
      const bInfo = STUDIO_BLOCKS.find(b => b.type === this.selectedBlockType);
      if (bInfo) {
        nameEl.textContent = '■ ' + bInfo.name;
        nameEl.style.display = '';
      } else {
        nameEl.style.display = 'none';
      }
    }
  }

  _requestPointerLock() {
    const canvas = this.renderer?.domElement || document.getElementById('gameCanvas');
    if (canvas && canvas.requestPointerLock) {
      try {
        const p = canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (err) {
        // 指针锁定被拒绝/不可用：静默降级到拖拽环视，不抛未捕获错误。
      }
    }
  }

  /* ---- 装备系统 ---- */

  equipItem(itemId) {
    const item = EQUIPMENT_ITEMS[itemId];
    if (!item) return;

    // 记录当前槽位装备
    this.equipment[item.slot] = itemId;

    // 应用到建造工人角色的穿戴部位颜色覆盖（v4 分区网格直写 hex）。
    if (this._worker && item.overrides) {
      this._applyWorkerOverrides(item.overrides);
    }

    console.log('[Studio] Equipped:', item.name, '→ slot:', item.slot);
    this._toast(`已装备：${item.name}`);
    // ★修复（第207轮 P1-2）：原 _saveStudioData() 会全量 RLE 扫所有 chunks + 整包 stringify，
    //   大场景下每次点装备都卡死 UI。装备只改 equipment 字段，这里只局部更新 localStorage，
    //   不重扫世界（blocks 保持不变）。
    this._saveEquipmentOnly();
  }

  /**
   * 装备配色覆盖落到 v4 角色分区网格（旧 applyEquipmentOverrides 的 v4 等价口径）。
   * 分区映射：hair→hair，torso→torso，boots→boot，weapon→左右道具锚点 garmentMesh。
   * 仅改材质颜色，不碰服装显隐与动作姿态。
   */
  _applyWorkerOverrides(overrides) {
    const char = this._worker;
    if (!char || !overrides) return;
    const partMap = { hair: 'hair', torso: 'torso', boots: 'boot', weapon: 'weapon' };
    Object.entries(overrides).forEach(([key, hex]) => {
      if (typeof hex !== 'number') return;
      const part = partMap[key] || key;
      const meshes = (char._skinParts && char._skinParts[part]) || [];
      meshes.forEach((m) => { m.material.color.setHex(hex); });
      if (part === 'weapon') {
        ['leftProp', 'rightProp'].forEach((id) => {
          const anchor = char.anchorPivots && char.anchorPivots[id];
          if (anchor && anchor.garmentMesh) anchor.garmentMesh.material.color.setHex(hex);
        });
      }
    });
  }

  /**
   * 装备面板内挂皮肤选择器（复用既有 👕 面板，不新增浮层）。
   * 取值域只取根 CHARACTER_SKINS；工人初始皮肤 hero，可经下拉或调试句柄切换。
   */
  _initEquipPanel() {
    const listEl = document.getElementById('studioEquipList');
    if (!listEl) return;
    listEl.innerHTML = '';

    const skinRow = document.createElement('div');
    skinRow.style.cssText = 'margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid #334155;';
    const skinLabel = document.createElement('div');
    skinLabel.style.cssText = 'color:#cbd5e1;font-size:12px;margin-bottom:6px;';
    skinLabel.textContent = '角色皮肤';
    const skinSel = document.createElement('select');
    skinSel.style.cssText = 'width:100%;padding:6px 8px;background:#1e293b;color:#e2e8f0;border:1px solid #475569;border-radius:4px;font-size:12px;';
    Object.entries(CHARACTER_SKINS).forEach(([key, skin]) => {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = skin.name || key;
      if (key === this._workerSkin) opt.selected = true;
      skinSel.appendChild(opt);
    });
    skinSel.addEventListener('change', () => {
      this._workerSkin = skinSel.value;
      this._savePersistedSkin(this._workerSkin);
      if (this._worker) this._worker.setSkin(this._workerSkin);
    });
    skinRow.appendChild(skinLabel);
    skinRow.appendChild(skinSel);
    listEl.appendChild(skinRow);

    // 装备项（头部/身体/武器/靴子）：点击落分区配色覆盖。
    const groups = this.getEquipmentList();
    groups.forEach((g) => {
      const groupEl = document.createElement('div');
      groupEl.style.cssText = 'margin-bottom:12px;';
      const title = document.createElement('div');
      title.style.cssText = 'color:#94a3b8;font-size:11px;margin-bottom:6px;';
      title.textContent = `${g.icon} ${g.name}`;
      groupEl.appendChild(title);
      g.items.forEach((item) => {
        const btn = document.createElement('button');
        btn.style.cssText = 'display:block;width:100%;text-align:left;padding:6px 8px;margin-bottom:4px;background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:4px;cursor:pointer;font-size:12px;';
        btn.textContent = `${item.icon} ${item.name}`;
        btn.addEventListener('click', () => this.equipItem(item.id));
        groupEl.appendChild(btn);
      });
      listEl.appendChild(groupEl);
    });
  }

  /** 调试/观测句柄：控制台可读状态机快照、切换皮肤、手动触发动作。 */
  _attachWorkerHandle() {
    window.__studioWorker = {
      char: () => this._worker,
      world: this._v4World,
      bridge: this._v4Bridge,
      setSkin: (name) => {
        if (name && Object.prototype.hasOwnProperty.call(CHARACTER_SKINS, name)) {
          this._workerSkin = name;
          this._savePersistedSkin(name);
        }
        if (this._worker) this._worker.setSkin(this._workerSkin);
      },
      getState: () => (this._worker ? getState(this._worker) : null),
      enterAction: (name, opts) => { if (this._worker) enterAction(this._worker, name, opts); },
    };
  }

  /** 读取持久化皮肤；非法/空值/无 localStorage 时回退 hero。取值域对齐根 CHARACTER_SKINS。 */
  _loadPersistedSkin() {
    try {
      const raw = localStorage.getItem(STUDIO_SKIN_KEY);
      if (raw && Object.prototype.hasOwnProperty.call(CHARACTER_SKINS, raw)) return raw;
    } catch (e) { /* localStorage 不可用（隐私模式等）时回退 hero */ }
    return 'hero';
  }

  /** 皮肤选择写 localStorage；写入失败静默，不阻断影棚交互。 */
  _savePersistedSkin(name) {
    try { localStorage.setItem(STUDIO_SKIN_KEY, name); } catch (e) { /* 忽略写入失败 */ }
  }

  // 只持久化 equipment 字段（不重扫世界方块），用于装备等轻量变更
  _saveEquipmentOnly() {
    try {
      let data = null;
      try {
        const raw = localStorage.getItem('voxel_studio_data');
        if (raw) data = JSON.parse(raw);
      } catch (e) { data = null; }
      if (!data) data = { v: 2, blocks: [], equipment: {} };
      data.equipment = this.equipment;
      localStorage.setItem('voxel_studio_data', JSON.stringify(data));
    } catch (e) {
      console.warn('[Studio] 装备保存失败:', e.message);
    }
  }

  /* ---- 数据访问器 ---- */

  getSeedList() {
    const icons = { plains: '🌿', platform: '🏗️', castle_grounds: '🏰', village: '🏘️', mountain: '⛰️', arena: '🏟️' };
    return Object.entries(SEED_PRESETS).map(([id, seed]) => ({ id, ...seed, icon: icons[id] || '🗺️' }));
  }

  getSetPieceList() {
    const catIcons = { buildings: '🏗️', nature: '🌳', props: '🎭' };
    const itemIcons = {
      castle: '🏰', house: '🏠', village: '🏘️', tower: '🗼', bridge: '🌉', camp: '⛺',
      forest: '🌲', rocks: '🪨', flowers: '🌸', pond: '💧',
      bonfire: '🔥', flag: '🚩', chest: '📦', throne: '👑', signpost: '🪧',
    };
    return Object.entries(SET_PIECE_CATEGORIES).map(([catId, cat]) => ({
      id: catId,
      name: cat.name,
      icon: catIcons[catId] || '🗂️',
      items: Object.entries(cat.items).map(([itemId, item]) => ({
        id: itemId,
        name: item.name,
        desc: item.desc,
        icon: itemIcons[itemId] || '📦',
      })),
    }));
  }

  getEquipmentList() {
    const slotOrder = [
      { slot: 'head', name: '头部', icon: '👒' },
      { slot: 'body', name: '身体', icon: '👕' },
      { slot: 'weapon', name: '武器', icon: '⚔️' },
      { slot: 'boots', name: '靴子', icon: '👢' },
    ];
    const itemIcons = {
      helmet_iron: '🪖', helmet_gold: '👑', helmet_wizard: '🎩', helmet_hood: '🥷',
      chest_iron: '🛡️', chest_leather: '🥋', chest_robe: '🧙',
      sword_iron: '🗡️', staff_magic: '🪄', bow_wood: '🏹',
      boots_iron: '👢', boots_leather: '🥾',
    };
    return slotOrder.map(s => ({
      slot: s.slot,
      name: s.name,
      icon: s.icon,
      items: Object.entries(EQUIPMENT_ITEMS)
        .filter(([, item]) => item.slot === s.slot)
        .map(([id, item]) => ({ id, name: item.name, icon: itemIcons[id] || '⭐' })),
    }));
  }

  /* ---- UI辅助 ---- */

  _populateBlockSelect() {
    const sel = document.getElementById('studioBlockSelect');
    if (!sel) return;
    sel.innerHTML = '';
    for (const block of STUDIO_BLOCKS) {
      const opt = document.createElement('option');
      opt.value = block.type;
      opt.textContent = block.name;
      if (block.type === this.selectedBlockType) opt.selected = true;
      sel.appendChild(opt);
    }
    // 只绑定一次 change 监听器，避免多次 enter 累积
    if (!this._blockSelectBound) {
      this._blockSelectBound = true;
      sel.addEventListener('change', () => {
        const type = parseInt(sel.value);
        if (!Number.isNaN(type)) {
          // 下拉框选择 = 把该方块放入「当前选中的快捷栏槽」，不跨槽跳转
          this.assignHotbarSlot(this.hotbarSlot, type);
        }
      });
    }
  }

  _initHotbar() {
    const hotbar = document.getElementById('studioHotbar');
    if (!hotbar) return;
    hotbar.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const bt = this._hotbarSlots[i];
      const bInfo = bt != null ? STUDIO_BLOCKS.find(b => b.type === bt) : null;
      const slot = document.createElement('div');
      slot.className = 'hotbar-slot' + (i === this.hotbarSlot ? ' active' : '');
      slot.dataset.slotIndex = i;
      slot.draggable = true;
      slot.title = bInfo ? ((i + 1) + '. ' + bInfo.name) : ((i + 1) + '. （空）');
      const swatch = document.createElement('div');
      swatch.className = 'hotbar-swatch';
      swatch.style.backgroundColor = bInfo ? (bInfo.color || '#888') : 'transparent';
      if (!bInfo) swatch.style.border = '1px dashed #555';
      const label = document.createElement('span');
      label.className = 'hotbar-label';
      label.textContent = (i + 1);
      slot.appendChild(swatch);
      slot.appendChild(label);
      slot.addEventListener('click', () => {
        if (bt != null) this.selectHotbarSlot(i);
      });
      // 拖拽：从快捷栏拖出 → 清空该槽
      slot.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', 'hotbar:' + i);
        e.dataTransfer.effectAllowed = 'move';
      });
      // 拖拽：从面板拖入快捷栏 → 分配方块到该槽
      slot.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        slot.classList.add('drag-over');
      });
      slot.addEventListener('dragleave', () => {
        slot.classList.remove('drag-over');
      });
      slot.addEventListener('drop', (e) => {
        e.preventDefault();
        slot.classList.remove('drag-over');
        const data = e.dataTransfer.getData('text/plain');
        if (data.startsWith('block:')) {
          // 从左侧面板拖入：分配方块到该槽
          const blockIdx = parseInt(data.split(':')[1]);
          const b = STUDIO_BLOCKS[blockIdx];
          if (b) this.assignHotbarSlot(i, b.type);
        } else if (data.startsWith('hotbar:')) {
          // 快捷栏内部拖拽：交换两槽
          const fromSlot = parseInt(data.split(':')[1]);
          if (fromSlot !== i) {
            const tmp = this._hotbarSlots[fromSlot];
            this._hotbarSlots[fromSlot] = this._hotbarSlots[i];
            this._hotbarSlots[i] = tmp;
            this._updateHotbar();
            this._syncBlockSelectionUI();
          }
        }
      });
      hotbar.appendChild(slot);
    }
  }

  _initBlockPanel() {
    const grid = document.getElementById('studioBlockPanelGrid');
    if (!grid) return;
    grid.innerHTML = '';
    for (let i = 0; i < STUDIO_BLOCKS.length; i++) {
      const b = STUDIO_BLOCKS[i];
      const item = document.createElement('div');
      item.className = 'studio-block-item';
      item.dataset.index = i;
      item.draggable = true;
      item.title = b.name + '（拖到快捷栏分配）';
      const swatch = document.createElement('div');
      swatch.className = 'studio-block-swatch';
      swatch.style.backgroundColor = b.color || '#888';
      const name = document.createElement('span');
      name.className = 'studio-block-name';
      name.textContent = b.name;
      item.appendChild(swatch);
      item.appendChild(name);
      item.addEventListener('click', () => {
        // 点击 = 把该方块放入「当前选中的快捷栏槽」（面板与快捷栏解耦，不自动跳转槽位）
        this.assignHotbarSlot(this.hotbarSlot, b.type);
        this._toast('已将「' + b.name + '」放入快捷栏槽 ' + (this.hotbarSlot + 1));
      });
      // 拖拽：从面板拖到快捷栏
      item.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', 'block:' + i);
        e.dataTransfer.effectAllowed = 'copy';
      });
      grid.appendChild(item);
    }

    // 面板容器也接受从快捷栏拖出的方块（拖出到面板 = 清空快捷栏槽）
    grid.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    grid.addEventListener('drop', (e) => {
      e.preventDefault();
      const data = e.dataTransfer.getData('text/plain');
      if (data.startsWith('hotbar:')) {
        const fromSlot = parseInt(data.split(':')[1]);
        this.clearHotbarSlot(fromSlot);
      }
    });
  }

  _updateHotbar() {
    const hotbar = document.getElementById('studioHotbar');
    if (!hotbar) { this._initHotbar(); return; }
    const slots = hotbar.querySelectorAll('.hotbar-slot');
    if (slots.length === 0) { this._initHotbar(); return; }
    slots.forEach((slot, i) => {
      slot.classList.toggle('active', i === this.hotbarSlot);
      // 同步方块色块
      const bt = this._hotbarSlots[i];
      const bInfo = bt != null ? STUDIO_BLOCKS.find(b => b.type === bt) : null;
      const swatch = slot.querySelector('.hotbar-swatch');
      if (swatch) {
        swatch.style.backgroundColor = bInfo ? (bInfo.color || '#888') : 'transparent';
        swatch.style.border = bInfo ? 'none' : '1px dashed #555';
      }
      slot.title = bInfo ? ((i + 1) + '. ' + bInfo.name) : ((i + 1) + '. （空）');
    });
  }

  _updateBlockSelect() {
    this._updateHotbar();
    const sel = document.getElementById('studioBlockSelect');
    if (sel) sel.value = this.selectedBlockType;
  }

  /* ---- 世界快照 ---- */

  _saveWorldSnapshot() {
    // 保存区块数据以便恢复
    try {
      this._worldSnapshot = {};
      if (!this.world.chunks) return;
      for (const [key, chunk] of this.world.chunks) {
        const data = [];
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            for (let lx = 0; lx < CHUNK_SIZE; lx++) {
              const b = chunk.getBlock(lx, y, lz);
              if (b !== 0 && b !== BlockType.AIR) {
                data.push({ lx, y, lz, t: b });
              }
            }
          }
        }
        this._worldSnapshot[key] = data;
      }
      console.log('[Studio] World snapshot saved, chunks:', Object.keys(this._worldSnapshot).length);
    } catch (err) {
      console.warn('[Studio] Snapshot save failed:', err);
    }
  }

  _restoreWorldSnapshot() {
    if (!this._worldSnapshot) return;
    try {
      this.world.clearAll();
      // 确保所有快照中的区块存在
      for (const key of Object.keys(this._worldSnapshot)) {
        const [cx, cz] = key.split(',').map(Number);
        const wx = cx * CHUNK_SIZE;
        const wz = cz * CHUNK_SIZE;
        if (this.world.ensureChunkAt) this.world.ensureChunkAt(wx, wz);
      }
      // 清空新生成区块的默认地形（因为clearAll会重新创建空chunk带默认地形）
      for (const key of Object.keys(this._worldSnapshot)) {
        const [cx, cz] = key.split(',').map(Number);
        const chunk = this.world.chunks.get(key);
        if (!chunk) continue;
        // 先清空chunk内所有方块
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            for (let lx = 0; lx < CHUNK_SIZE; lx++) {
              chunk.setBlock(lx, y, lz, BlockType.AIR);
            }
          }
        }
        // 恢复快照方块
        const data = this._worldSnapshot[key];
        for (const item of data) {
          chunk.setBlock(item.lx, item.y, item.lz, item.t);
        }
      }
      this._rebuildAllChunks();
      // 快照恢复直写旧渲染层区块；恢复后把快照内容一次性重建到 v4 真值，避免两套世界分叉。
      this._syncOldTerrainToV4Once();
      console.log('[Studio] World snapshot restored');
    } catch (err) {
      console.warn('[Studio] Snapshot restore failed:', err);
    }
  }

  _rebuildAllChunks() {
    if (!this.world.chunks) return;
    for (const key of this.world.chunks.keys()) {
      if (this.world._rebuildChunk) this.world._rebuildChunk(key);
    }
  }

  /* ---- 持久化 ---- */

  _saveStudioData() {
    let savedOk = false;
    let quotaExceeded = false;
    let savedBlocks = 0;
    let savedSizeKB = 0;
    try {
      // 紧凑格式+垂直RLE压缩：[x, z, yStart, yEnd, blockType]
      // 比对象数组{ x,y,z,t }节省约50%空间，垂直连续方块进一步压缩
      const compressedBlocks = [];
      let totalBlocks = 0;
      // 只保存当前规则下有效地皮范围内的列：地皮外旧区块/旧建筑/旧地形一律不进存档。
      const gb = this._getStudioBounds();
      if (this.world.chunks) {
        for (const [key, chunk] of this.world.chunks) {
          const commaIdx = key.indexOf(',');
          const cx = parseInt(key.substring(0, commaIdx));
          const cz = parseInt(key.substring(commaIdx + 1));
          const wx0 = cx * CHUNK_SIZE;
          const wz0 = cz * CHUNK_SIZE;
          const blocks = chunk.blocks;
          if (!blocks) continue;
          const CHUNK_AREA = CHUNK_SIZE * CHUNK_SIZE;
          // 直接读 typed array 并只扫到本块最高的非空气层，避免每列都从 y=0 扫到 256 / 调 getBlock。
          let topY = -1;
          for (let i = blocks.length - 1; i >= 0; i--) {
            if (blocks[i] !== 0) { topY = Math.floor(i / CHUNK_AREA); break; }
          }
          if (topY < 0) continue;
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const wx = wx0 + lx;
            if (wx < gb.minX || wx > gb.maxX) continue;
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
              const wz = wz0 + lz;
              if (wz < gb.minZ || wz > gb.maxZ) continue;
              const base = lx + lz * CHUNK_SIZE;
              let runStart = -1;
              let runType = 0;
              for (let y = 0; y <= topY + 1; y++) {
                const b = y <= topY ? blocks[base + y * CHUNK_AREA] : 0;
                if (b !== 0) {
                  if (runStart === -1) {
                    runStart = y;
                    runType = b;
                  } else if (b !== runType) {
                    compressedBlocks.push([wx0 + lx, wz0 + lz, runStart, y - 1, runType]);
                    totalBlocks += (y - runStart);
                    runStart = y;
                    runType = b;
                  }
                } else if (runStart !== -1) {
                  compressedBlocks.push([wx0 + lx, wz0 + lz, runStart, y - 1, runType]);
                  totalBlocks += (y - runStart);
                  runStart = -1;
                  runType = 0;
                }
              }
            }
          }
        }
      }
      // v3 紧凑编码：把垂直 RLE 列压成二进制+base64（仍放 blocks 字段），
      // 将 200×200 内大型导入后的存档从数 MB JSON 降到 localStorage 配额内；
      // 读端统一经 decodeStudioBlocks() 还原为 v2 五元组，旧 v1/v2 存档仍可读。
      const data = encodeStudioWorldData({
        equipment: this.equipment,
        // 持久化地皮规则与范围：fixed=外部导入固定 400×400 干净地皮；dynamic=自建建筑 9 倍动态地皮
        plotMode: this._plotMode,
        groundBounds: { minX: gb.minX, maxX: gb.maxX, minZ: gb.minZ, maxZ: gb.maxZ },
        // 持久化工人/相机位置：刷新后不回到默认出生点（否则可能卡在大型建筑墙体内部）
        camera: {
          x: this._fpPos.x, y: this._fpPos.y, z: this._fpPos.z,
          yaw: this._fpYaw, pitch: this._fpPitch,
        },
        blockCount: totalBlocks,
      }, compressedBlocks);
      const jsonStr = JSON.stringify(data);
      const sizeKB = (jsonStr.length / 1024).toFixed(1);
      savedBlocks = totalBlocks;
      savedSizeKB = Number(sizeKB);
      try {
        localStorage.setItem('voxel_studio_data', jsonStr);
        savedOk = true;
        // 成功写入即清除旧的超限标志，避免剪辑台/回程一直提示已失效的截断警告
        try { localStorage.removeItem('voxel_studio_truncated'); } catch (e3) { /* ignore */ }
        console.log('[Studio] Data saved, runs:', compressedBlocks.length, 'blocks:', totalBlocks, 'size:', sizeKB + 'KB');
      } catch (quotaErr) {
        if (quotaErr.name === 'QuotaExceededError' || quotaErr.code === 22) {
          // ★第209轮 P1 治本：原「配额超限」用 {blocks:[],_truncated:true} 覆盖旧存档，
          //   一次偶发超限就永久摧毁此前保存的完整建筑数据（阻断打通完整性）。
          //   现改为：不覆盖旧存档，只写一个独立的 _truncated 标志 key，
          //   保住上一份完整数据；剪辑台读到 _truncated 标志时提示用户回影棚缩小。
          quotaExceeded = true;
          console.warn('[Studio] 存储空间超限（' + sizeKB + 'KB > 5MB），已保留上一份完整存档，仅记录截断标志。大型建筑建议导出。');
          try {
            localStorage.setItem('voxel_studio_truncated', '1');
          } catch (e2) {
            console.warn('[Studio] 截断标志写入也失败:', e2.message);
          }
        } else {
          throw quotaErr;
        }
      }
    } catch (err) {
      console.warn('[Studio] Save failed:', err);
      return { ok: false, quota: false, blocks: savedBlocks, sizeKB: savedSizeKB, error: String(err && err.message || err) };
    }
    return { ok: savedOk, quota: quotaExceeded, blocks: savedBlocks, sizeKB: savedSizeKB };
  }

  loadData(rawOverride = null) {
    try {
      const raw = rawOverride != null ? rawOverride : localStorage.getItem('voxel_studio_data');
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.equipment) {
        this.equipment = { ...this.equipment, ...data.equipment };
      }
      if (data._truncated) {
        console.log('[Studio] 上次保存因空间超限被截断，仅恢复快捷栏设置');
      }
      // 恢复地皮范围：统一夹取到固定最大地皮 400×400；旧存档无此字段则从方块坐标推导。
      let restoredBounds = null;
      if (data.groundBounds && ['minX', 'maxX', 'minZ', 'maxZ'].every(k => Number.isFinite(data.groundBounds[k]))
          && data.groundBounds.minX <= data.groundBounds.maxX
          && data.groundBounds.minZ <= data.groundBounds.maxZ) {
        try {
          restoredBounds = clampBoundsToPlot(data.groundBounds, STUDIO_PLOT_BOUNDS);
        } catch (_clampErr) {
          restoredBounds = null;
        }
      }
      // 恢复方块（兼容 v1 对象数组、v2 垂直 RLE 五元组、v3 二进制紧凑编码）
      const decodedRuns = decodeStudioBlocks(data);
      const isV2 = decodedRuns.length > 0 && Array.isArray(decodedRuns[0]);
      // 没有 groundBounds 时从方块坐标推导（并至少扩到旧的 ±32 默认范围），再夹到 400 地皮内。
      if (!restoredBounds && decodedRuns.length > 0) {
        let mnX = Infinity, mxX = -Infinity, mnZ = Infinity, mxZ = -Infinity;
        for (const run of decodedRuns) {
          const x = isV2 ? run[0] : run.x;
          const z = isV2 ? run[1] : run.z;
          if (x < mnX) mnX = x; if (x > mxX) mxX = x;
          if (z < mnZ) mnZ = z; if (z > mxZ) mxZ = z;
        }
        const derived = (Number.isFinite(mnX) && Number.isFinite(mnZ))
          ? { minX: Math.min(-32, mnX), maxX: Math.max(31, mxX), minZ: Math.min(-32, mnZ), maxZ: Math.max(31, mxZ) }
          : { minX: -32, maxX: 31, minZ: -32, maxZ: 31 };
        restoredBounds = clampBoundsToPlot(derived, STUDIO_PLOT_BOUNDS);
      }
      if (!restoredBounds) restoredBounds = { minX: -32, maxX: 31, minZ: -32, maxZ: 31 };
      // 丢弃地皮外的旧 runs（旧存档遗留的 650 区块/旧演示世界不得随刷新恢复）。
      const blockRuns = decodedRuns.filter((run) => {
        const x = isV2 ? run[0] : run.x;
        const z = isV2 ? run[1] : run.z;
        return boundsContainPoint(restoredBounds, x, z);
      });
      const hasBlocks = blockRuns.length > 0;
      if (decodedRuns.length > 0 && !hasBlocks) {
        // 旧地皮范围完全失效但仍有旧数据：不恢复任何旧区块，只回到默认范围并清掉旧世界。
        restoredBounds = { minX: -32, maxX: 31, minZ: -32, maxZ: 31 };
        if (typeof this.world.clearAll === 'function') this.world.clearAll();
      }
      this._plotMode = (data.plotMode === 'fixed' || data.plotMode === 'dynamic')
        ? data.plotMode
        : (boundsEqual(restoredBounds, STUDIO_PLOT_BOUNDS) ? 'fixed' : 'dynamic');
      this._currentGroundBounds = restoredBounds;
      if (hasBlocks) {
        // 存档只保存非空气方块。若不清空默认地形直接叠加，已清空的区域会在刷新后重新长出默认丘陵，
        // 与存档里的建筑/地面穿插；这里改为从空世界精确恢复存档快照。
        if (typeof this.world.clearAll === 'function') this.world.clearAll();

        // 预创建覆盖当前地皮范围 + 存档方块的空白区块：避免 ensureChunkAt 再生成默认地形，
        // 同时保证移动到边缘全空气区域时也不会按需长出默认地形。
        const neededChunks = new Set();
        for (const run of blockRuns) {
          const x = isV2 ? run[0] : run.x;
          const z = isV2 ? run[1] : run.z;
          neededChunks.add(Math.floor(x / CHUNK_SIZE) + ',' + Math.floor(z / CHUNK_SIZE));
        }
        const minCx = Math.floor(restoredBounds.minX / CHUNK_SIZE);
        const maxCx = Math.floor(restoredBounds.maxX / CHUNK_SIZE);
        const minCz = Math.floor(restoredBounds.minZ / CHUNK_SIZE);
        const maxCz = Math.floor(restoredBounds.maxZ / CHUNK_SIZE);
        for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cz = minCz; cz <= maxCz; cz++) {
            neededChunks.add(cx + ',' + cz);
          }
        }
        for (const key of neededChunks) {
          if (!this.world.chunks.has(key)) {
            const [cx, cz] = key.split(',').map(Number);
            const chunk = new Chunk(cx, cz);
            chunk.dirty = false;
            this.world.chunks.set(key, chunk);
          }
        }

        // 直接按垂直 RLE 写入区块字节数组，最后按脏区块统一重建一次可视网格
        const dirtyChunks = new Set();
        const CHUNK_AREA = CHUNK_SIZE * CHUNK_SIZE;
        if (isV2) {
          for (const run of blockRuns) {
            const [x, z, yStart, yEnd, t] = run;
            if (!t || t === BlockType.AIR) continue;
            const cx = Math.floor(x / CHUNK_SIZE);
            const cz = Math.floor(z / CHUNK_SIZE);
            const key = cx + ',' + cz;
            const chunk = this.world.chunks.get(key);
            if (!chunk) continue;
            const lx = ((Math.floor(x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const lz = ((Math.floor(z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const colBase = lx + lz * CHUNK_SIZE;
            const y0 = Math.max(0, yStart);
            const y1 = Math.min(CHUNK_HEIGHT - 1, yEnd);
            for (let y = y0; y <= y1; y++) {
              chunk.blocks[colBase + y * CHUNK_AREA] = t;
            }
            chunk.dirty = true;
            dirtyChunks.add(key);
          }
        } else {
          for (const c of blockRuns) {
            const t = c.t;
            if (!t || t === BlockType.AIR || c.y < 0 || c.y >= CHUNK_HEIGHT) continue;
            const cx = Math.floor(c.x / CHUNK_SIZE);
            const cz = Math.floor(c.z / CHUNK_SIZE);
            const key = cx + ',' + cz;
            const chunk = this.world.chunks.get(key);
            if (!chunk) continue;
            const lx = ((Math.floor(c.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const lz = ((Math.floor(c.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            chunk.blocks[lx + lz * CHUNK_SIZE + c.y * CHUNK_AREA] = t;
            chunk.dirty = true;
            dirtyChunks.add(key);
          }
        }
        for (const key of dirtyChunks) {
          if (this.world._rebuildChunk) this.world._rebuildChunk(key);
        }
        // 刷新后把旧渲染层恢复出的同一份方块同步到 v4 真值世界，避免播放/工人贴地拿到另一套地形。
        if (typeof this._syncOldTerrainToV4Once === 'function') this._syncOldTerrainToV4Once();
        console.log('[Studio] Restored', blockRuns.length, 'runs (v' + (data.v || 1) + ') across', neededChunks.size, 'chunks');
      }
      this._updateModeIndicator();

      // 恢复相机/工人位置；无论存档有无 camera，都把位置钳到当前恢复后的有效边界内
      if (data.camera && ['x', 'y', 'z'].every(k => Number.isFinite(data.camera[k]))) {
        this._fpPos.set(data.camera.x, data.camera.y, data.camera.z);
        if (Number.isFinite(data.camera.yaw)) this._fpYaw = data.camera.yaw;
        if (Number.isFinite(data.camera.pitch)) this._fpPitch = data.camera.pitch;
        this._verticalVel = 0;
        this._fpOnGround = true;
      }
      {
        const b = restoredBounds;
        this._fpPos.x = Math.max(b.minX + 1, Math.min(b.maxX, this._fpPos.x));
        this._fpPos.z = Math.max(b.minZ + 1, Math.min(b.maxZ, this._fpPos.z));
      }
      this._updateCameraFromFP();
      this._updateModeIndicator();
      console.log('[Studio] Data loaded');
    } catch (err) {
      console.warn('[Studio] Load failed:', err);
    }
  }

  saveData() {
    return this._saveStudioData();
  }

  // ★第209轮 P0 治本：防抖自动保存。世界突变后调用，800ms 静默合并，
  //   避免每放置一个方块就全量 RLE 扫描（大场景会卡 UI）。
  //   这补上「用户建造后不点保存直接关页」的内容丢失断点。
  scheduleAutoSave() {
    if (this._autoSaveTimer) clearTimeout(this._autoSaveTimer);
    this._autoSaveTimer = setTimeout(() => {
      this._autoSaveTimer = null;
      this._saveStudioData();
    }, 800);
  }
}






