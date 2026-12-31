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
import { BlockType, BlockNames, World, CHUNK_SIZE, CHUNK_HEIGHT, isSolid } from './voxel.js?v=202612292140';
import { generateStructure, STRUCTURE_GENERATORS } from './structures.js?v=202612292140';
import { CHARACTER_SKINS, VoxelCharacter } from './characters.js?v=202612292140';
import { importSchematicFile, parseBlueprint, getSchematicBounds } from './schematic-importer.js?v=202612292140';
import { generateBuilding, parseBuildingJSON, getBuildingStats, writeBuildingToWorld, suggestBuildingName } from './ai-builder.js?v=202612292140';
import { decodeStudioBlocks } from './studio-world-codec.js?v=202612302230';

/* ============================================
   常量与配置
   ============================================ */

// 影棚世界范围
export const STUDIO_CHUNKS_X = 4;   // 4×4 区块 = 64×64 方块
export const STUDIO_CHUNKS_Z = 4;
export const STUDIO_SIZE_X = STUDIO_CHUNKS_X * CHUNK_SIZE;  // 64
export const STUDIO_SIZE_Z = STUDIO_CHUNKS_Z * CHUNK_SIZE;  // 64
export const STUDIO_GROUND_Y = 14;   // 地面Y（与主引擎一致）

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
    this.buildMode = 'place';   // 'place'=建造 'break'=破坏
    this.selectedBlockType = BlockType.BRICK;
    this.hotbarSlot = 6;        // 当前快捷栏槽位 (0-8)
    // 独立快捷栏槽位：每个槽可放任意方块类型或 null（空槽）
    this._hotbarSlots = STUDIO_BLOCKS.slice(0, 9).map(b => b.type);
    // 补齐到 9 格（若 STUDIO_BLOCKS 不足 9 种）
    while (this._hotbarSlots.length < 9) this._hotbarSlots.push(null);
    this.placingSetpiece = null;
    this.ghostMesh = null;
    this._undoStack = [];       // 撤销历史
    // 当前地基范围（只扩不缩：导入建筑时仅当9倍地基超出此范围才扩展）
    // 初始为影棚默认64×64范围（-32到+31）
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

    // 建造工人角色（第三人称）
    this._worker = null;
    this._camMode = 'third';   // 'third'=第三人称 'first'=第一人称
    this._camDistance = 7;     // 第三人称摄像机距离
    this._camHeight = 4.5;     // 第三人称摄像机高度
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

    // 创建建造工人角色
    this._spawnWorker();

    // 更新摄像机（第三人称跟随）
    this._updateCameraFromFP();

    // 显示UI
    if (this._overlay) this._overlay.style.display = 'flex';
    const hotbar = document.getElementById('studioHotbar');
    if (hotbar) hotbar.style.display = 'flex';
    const toolInd = document.getElementById('studioToolIndicator');
    if (toolInd) toolInd.style.display = 'flex';
    const blockPanel = document.getElementById('studioBlockPanel');
    if (blockPanel) blockPanel.style.display = 'flex';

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

    // 重建所有区块确保渲染
    this._rebuildAllChunks();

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

  /* ---- 建造工人角色 ---- */

  _spawnWorker() {
    this._despawnWorker();
    if (typeof VoxelCharacter === 'undefined') return;
    const pos = new THREE.Vector3(this._fpPos.x, this._fpPos.y, this._fpPos.z);
    this._worker = new VoxelCharacter(this.scene, 'hero', pos);
    if (this._worker.showName) this._worker.showName(false);
    this._worker.group.rotation.y = this._fpYaw + Math.PI;
    // 隐藏武器：建造工人不持任何工具
    if (this._worker._materials) {
      const wm = this._worker._materials.weapon;
      if (wm) { wm.opacity = 0; wm.transparent = true; wm.needsUpdate = true; }
      const gm = this._worker._materials.weaponGuard;
      if (gm) { gm.opacity = 0; gm.transparent = true; gm.needsUpdate = true; }
    }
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
    this._updateRaycast();
    this._updateGhostMesh();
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

    // 世界边界
    const hw = STUDIO_SIZE_X / 2;
    const hd = STUDIO_SIZE_Z / 2;
    this._fpPos.x = Math.max(-hw + 1, Math.min(hw - 1, this._fpPos.x));
    this._fpPos.z = Math.max(-hd + 1, Math.min(hd - 1, this._fpPos.z));
    this._fpPos.y = Math.max(1, Math.min(CHUNK_HEIGHT - 2, this._fpPos.y));

    // 更新摄像机（第三人称/第一人称）
    this._updateCameraFromFP();
  }

  _updateWorker(dt) {
    if (!this._worker) return;
    // 角色脚部跟随玩家位置
    this._worker.group.position.set(this._fpPos.x, this._fpPos.y, this._fpPos.z);
    // 角色背对摄像机（+PI 使角色面向前进方向，玩家看到背影）
    this._worker.group.rotation.y = this._fpYaw + Math.PI;
    this._worker.facingAngle = this._fpYaw;

    // 根据按键判断是否在移动（用于选择行走/待机动画）
    const isMoving = this._keys['KeyW'] || this._keys['KeyS'] ||
                     this._keys['KeyA'] || this._keys['KeyD'] ||
                     this._keys['ArrowUp'] || this._keys['ArrowDown'] ||
                     this._keys['ArrowLeft'] || this._keys['ArrowRight'];
    // 移动时行走动画，静止时待机
    if (isMoving) {
      if (this._worker.state !== 'walking') this._worker.state = 'walking';
    } else {
      if (this._worker.state !== 'idle') this._worker.state = 'idle';
    }
    this._worker.update(dt);
  }

  _updateCameraFromFP() {
    const forward = new THREE.Vector3(-Math.sin(this._fpYaw), 0, -Math.cos(this._fpYaw));
    const eyeHeight = 1.6;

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
      // lookAt目标：根据pitch上下偏移
      const target = this._fpPos.clone()
        .add(new THREE.Vector3(0, eyeHeight, 0))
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
      this._highlightMesh.visible = true;
      this._highlightMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      this._currentHit = hit;

      // 放置预览：建造模式下显示半透明方块
      if (this.buildMode === 'place' && hit.placeX !== undefined) {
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

      // 边界检查
      if (x < -STUDIO_SIZE_X/2 || x >= STUDIO_SIZE_X/2 ||
          z < -STUDIO_SIZE_Z/2 || z >= STUDIO_SIZE_Z/2 ||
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
    for (let d = 1; d <= 8; d += 1) {
      const x = Math.round(this._fpPos.x + fx * d);
      const z = Math.round(this._fpPos.z + fz * d);
      if (x < -STUDIO_SIZE_X/2 || x >= STUDIO_SIZE_X/2 ||
          z < -STUDIO_SIZE_Z/2 || z >= STUDIO_SIZE_Z/2) continue;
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
      // 撤销布景放置 → 逐块恢复原值
      for (const b of action.blocks) {
        this.world.setBlock(b.x, b.y, b.z, b.prev);
      }
      this._rebuildAllChunks();
    } else if (action.type === 'schematic_import') {
      // 撤销蓝图导入 → 先清除导入区域所有方块，再恢复导入前的非空气方块
      if (action.bounds) {
        const { originX, originY, originZ, width, height, length } = action.bounds;
        for (let y = 0; y < height; y++) {
          const wy = originY + y;
          if (wy < 0 || wy >= CHUNK_HEIGHT) continue;
          for (let z = 0; z < length; z++) {
            for (let x = 0; x < width; x++) {
              this.world.setBlock(originX + x, wy, originZ + z, BlockType.AIR);
            }
          }
        }
      }
      // 恢复导入前的非空气方块
      for (const b of action.blocks) {
        this.world.setBlock(b.x, b.y, b.z, b.prev);
      }
      this._rebuildAllChunks();
    }
    this._updateModeIndicator();
  }

  /* ---- 方块操作 ---- */

  _placeBlock() {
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
  }

  _breakBlock() {
    const hit = this._currentHit;
    if (!hit) return;

    // 不能破坏地面层以下
    if (hit.y < STUDIO_GROUND_Y - 1) return;

    const prev = this.world.getBlock(hit.x, hit.y, hit.z);
    this.world.setBlock(hit.x, hit.y, hit.z, BlockType.AIR);
    this._pushUndo({ type: 'break', x: hit.x, y: hit.y, z: hit.z, prev });
    this._rebuildChunkAt(hit.x, hit.z);
    this._updateModeIndicator();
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

    // 根据摄像机射线与地面平面求交放置幽灵预览（已实现）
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
      // Q 切换建造/破坏模式
      if (e.code === 'KeyQ' && !e.ctrlKey && !e.metaKey) {
        this.buildMode = this.buildMode === 'place' ? 'break' : 'place';
        this._updateModeIndicator();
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

    // 工具栏模式按钮
    this._modeBtns = [];
    document.querySelectorAll('.studio-toolbar [data-mode]').forEach(btn => {
      const h = (e) => {
        e.stopPropagation();
        const mode = btn.dataset.mode;
        if (mode === 'place' || mode === 'break') {
          this.buildMode = mode;
          this._updateModeIndicator();
          this._updateHotbar();
        }
      };
      btn.addEventListener('click', h);
      this._modeBtns.push({ btn, h });
    });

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
    // AI 建筑生成功能
    this._bindAIBuilder();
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
          try {
            assetLibLoading.style.display = 'block';
            assetLibLoading.textContent = '加载中: ' + name;
            const resp = await fetch(url);
            const buffer = await resp.arrayBuffer();
            const data = new Uint8Array(buffer);
            const schematic = await parseBlueprint(data, name);
            self._schematicData = schematic;
            self._schematicFile = { name, size: data.length };
            // 智能originY
            const bounds = getSchematicBounds(schematic);
            self._schematicBounds = bounds;
            const buildHeight = bounds.nonAirCount > 0 ? (bounds.maxY - bounds.minY + 1) : 0;
            const maxImportHeight = CHUNK_HEIGHT - STUDIO_GROUND_Y;
            const smartOriginY = STUDIO_GROUND_Y - bounds.minY;
            const willClip = buildHeight > maxImportHeight;
            document.getElementById('importOriginY').value = smartOriginY;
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
      this._schematicFile = file;
      try {
        const buffer = await file.arrayBuffer();
        const data = new Uint8Array(buffer);
        const schematic = await parseBlueprint(data, file.name);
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
        if (fileInfo) fileInfo.style.display = 'block';
        if (fileNameEl) fileNameEl.textContent = '📄 ' + file.name;
        if (fileSizeEl) fileSizeEl.textContent = '📦 ' + (file.size / 1024).toFixed(1) + ' KB';
        const clipWarn = willClip ? ` ⚠️建筑高${buildHeight}层，超可导入${maxImportHeight}层，顶部将被裁剪` : '';
        if (fileDimsEl) fileDimsEl.textContent = `📐 ${schematic.width}×${schematic.height}×${schematic.length} 方块 | 实际建筑${bounds.nonAirCount}非空气 | 推荐Y=${smartOriginY}${clipWarn}`;
        importBtn.disabled = false;
        importBtn.textContent = '🚀 导入蓝图';
        importBtn.style.background = '#4a9eff';
        if (resultEl) { resultEl.style.display = 'none'; resultEl.textContent = ''; }
      } catch (err) {
        console.error('[Studio] Schematic parse error:', err);
        importBtn.disabled = true;
        importBtn.textContent = '❌ 解析失败';
        importBtn.style.background = '#6b7280';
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
        const originX = parseInt(document.getElementById('importOriginX')?.value) || 0;
        const originY = parseInt(document.getElementById('importOriginY')?.value) || 14;
        const originZ = parseInt(document.getElementById('importOriginZ')?.value) || 0;
        const skipAir = document.getElementById('importSkipAir')?.checked !== false;

        // 记录导入区域的原始方块，用于撤销
        const { width, height, length } = this._schematicData;
        const bounds = this._schematicBounds || { minX:0, maxX:width-1, minY:0, maxY:height-1, minZ:0, maxZ:length-1, nonAirCount:0 };
        // 只记录非空气方块的原值（大场景下避免内存爆炸），同时记录导入边界用于撤销时清除
        const undoBlocks = [];

        // 【动态扩展世界范围】：地基面积 = 建筑占地面积 × 9
        // 只扩不缩：仅当9倍地基超出当前地基范围才扩展，小建筑不触发
        const expansion = this._getGroundExpansionRange(width, length, originX, originZ);
        let groundMinX, groundMaxX, groundMinZ, groundMaxZ;
        let needsGroundExpand = false;
        if (expansion) {
          needsGroundExpand = true;
          groundMinX = expansion.minX;
          groundMaxX = expansion.maxX;
          groundMinZ = expansion.minZ;
          groundMaxZ = expansion.maxZ;
          // 动态创建区块到扩展范围（不受影棚固定64×64限制）
          const _chunkSize = 16;
          const _minCx = Math.floor(groundMinX / _chunkSize);
          const _maxCx = Math.floor(groundMaxX / _chunkSize);
          const _minCz = Math.floor(groundMinZ / _chunkSize);
          const _maxCz = Math.floor(groundMaxZ / _chunkSize);
          for (let _cx = _minCx; _cx <= _maxCx; _cx++) {
            for (let _cz = _minCz; _cz <= _maxCz; _cz++) {
              if (this.world.ensureChunkAt) this.world.ensureChunkAt(_cx * _chunkSize, _cz * _chunkSize);
            }
          }
          this._updateGroundBounds(expansion);
        } else {
          // 9倍地基在当前范围内，不扩展（使用建筑范围作为参考用于后续逻辑）
          groundMinX = originX;
          groundMaxX = originX + width - 1;
          groundMinZ = originZ;
          groundMaxZ = originZ + length - 1;
        }

        // 【导入前清除区域默认地形】：在蓝图实际建筑范围内，清除地面以上的所有默认地形方块
        // 避免默认地形的树木/草地方块残留在蓝图的空气区域，影响视觉效果
        let clearedTerrain = 0;
        const TERRAIN_CLEAR_PADDING = 8;
        const clearMinX = originX + bounds.minX - TERRAIN_CLEAR_PADDING;
        const clearMaxX = originX + bounds.maxX + TERRAIN_CLEAR_PADDING;
        const clearMinZ = originZ + bounds.minZ - TERRAIN_CLEAR_PADDING;
        const clearMaxZ = originZ + bounds.maxZ + TERRAIN_CLEAR_PADDING;
        const clearMinY = STUDIO_GROUND_Y + 1;
        const clearMaxY = Math.min(CHUNK_HEIGHT - 1, originY + bounds.maxY + 5);
        for (let wy = clearMinY; wy <= clearMaxY; wy++) {
          for (let wz = clearMinZ; wz <= clearMaxZ; wz++) {
            for (let wx = clearMinX; wx <= clearMaxX; wx++) {
              const prev = this.world.getBlock(wx, wy, wz);
              if (prev !== 0 && prev !== BlockType.AIR) {
                undoBlocks.push({ x: wx, y: wy, z: wz, prev });
                this.world.setBlock(wx, wy, wz, BlockType.AIR);
                clearedTerrain++;
              }
            }
          }
        }
        
        // 再记录蓝图外包盒范围内（超出建筑范围的部分）的原始方块
        for (let y = 0; y < height; y++) {
          const wy = originY + y;
          if (wy < 0 || wy >= CHUNK_HEIGHT) continue;
          for (let z = 0; z < length; z++) {
            for (let x = 0; x < width; x++) {
              const wx = originX + x, wz = originZ + z;
              // 跳过已在建筑范围内处理过的方块
              if (wx >= clearMinX && wx <= clearMaxX && wz >= clearMinZ && wz <= clearMaxZ && wy >= clearMinY && wy <= clearMaxY) continue;
              const prev = this.world.getBlock(wx, wy, wz);
              if (prev !== 0 && prev !== BlockType.AIR) {
                undoBlocks.push({ x: wx, y: wy, z: wz, prev });
              }
            }
          }
        }
        const importBounds = { originX, originY, originZ, width, height, length };

        // 确保区块存在
        this._ensureStudioChunks();

        // 执行导入
        const result = importSchematicFile
          ? await (async () => {
              // 直接用已解析的数据导入，避免重复解析
              const { importSchematicToWorld } = await import('./schematic-importer.js?v=202612292140');
              return importSchematicToWorld(this._schematicData, this.world, { originX, originY, originZ, skipAir });
            })()
          : null;

        // 自动扩展地基：仅在需要扩展时，在扩展范围内填充地面（只扩不缩）
        let groundExtended = 0;
        if (needsGroundExpand) {
          const groundY = STUDIO_GROUND_Y;
          for (let gx = groundMinX; gx <= groundMaxX; gx++) {
            for (let gz = groundMinZ; gz <= groundMaxZ; gz++) {
              if (this.world.getBlock(gx, groundY, gz) === BlockType.AIR) {
                this.world.setBlock(gx, groundY, gz, BlockType.GRASS);
                this.world.setBlock(gx, groundY - 1, gz, BlockType.DIRT);
                groundExtended++;
              }
            }
          }
        }

        // 重建所有区块
        this._rebuildAllChunks();

        // 记录撤销（含导入边界，撤销时先清除导入区域再恢复原值）
        this._pushUndo({ type: 'schematic_import', blocks: undoBlocks, bounds: importBounds });

        // 显示结果（含高度裁剪警告和地基扩展信息）
        if (resultEl) {
          resultEl.style.display = 'block';
          const hasClip = result.clipped > 0;
          const hasGroundExt = groundExtended > 0;
          resultEl.style.background = hasClip ? 'rgba(234,179,8,0.2)' : 'rgba(34,197,94,0.2)';
          resultEl.style.color = hasClip ? '#fde047' : '#86efac';
          let html = hasClip ? '⚠️ 导入完成（有裁剪）<br>' : '✅ 导入成功！<br>';
          html += '尺寸: ' + result.width + '×' + result.height + '×' + result.length + '<br>';
          html += '放置方块: ' + result.placed + '<br>';
          html += '跳过空气: ' + result.skipped + '<br>';
          if (hasClip) html += '<span style="color:#f87171">⚠️ 高度裁剪: ' + result.clipped + '（蓝图高度超过世界上限' + CHUNK_HEIGHT + '，部分方块未导入）</span><br>';
          if (hasGroundExt) html += '🏗️ 自动扩展地基: ' + groundExtended + '格<br>';
          html += '区块数: ' + this.world.chunks.size;
          resultEl.innerHTML = html;
        }
        this._toast(`✅ 导入成功！放置 ${result.placed} 个方块`);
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
    // 更新工具栏中的模式标签
    const modeLabel = document.getElementById('studioMode');
    if (modeLabel) {
      if (!this.active) { modeLabel.textContent = ''; }
      else {
        const lockInfo = this._fpLocked ? '🔨 ' : '🖱️ ';
        const undoInfo = this._undoStack ? ` (撤销:${this._undoStack.length})` : '';
        modeLabel.textContent = lockInfo + (this.buildMode === 'place' ? '建造' : '破坏') + undoInfo;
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
          if (icon) icon.textContent = '🖱️';
          if (label) label.textContent = '鼠标模式';
          indicator.style.borderColor = '#60a5fa';
        } else {
          if (icon) icon.textContent = this.buildMode === 'place' ? '🔨' : '💥';
          if (label) label.textContent = this.buildMode === 'place' ? '建造' : '破坏';
          indicator.style.borderColor = this.buildMode === 'place' ? '#4ade80' : '#f87171';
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
        const originX = parseInt(document.getElementById('importOriginX')?.value || '0', 10);
        const originY = parseInt(document.getElementById('importOriginY')?.value || '14', 10);
        const originZ = parseInt(document.getElementById('importOriginZ')?.value || '0', 10);

        try {
          // 计算建筑边界
          const bStats = getBuildingStats(self._aiStructures);
          const bWidth = bStats.width || 1;
          const bHeight = bStats.height || 1;
          const bDepth = bStats.depth || 1;

          // 【9倍地基动态扩展】：只扩不缩，仅当超出当前地基范围才扩展
          const aiExpansion = self._getGroundExpansionRange(bWidth, bDepth, originX, originZ);
          let groundMinX, groundMaxX, groundMinZ, groundMaxZ;
          let aiNeedsExpand = false;
          if (aiExpansion) {
            aiNeedsExpand = true;
            groundMinX = aiExpansion.minX;
            groundMaxX = aiExpansion.maxX;
            groundMinZ = aiExpansion.minZ;
            groundMaxZ = aiExpansion.maxZ;
            // 动态创建区块到扩展范围
            const _chunkSize = 16;
            const _minCx = Math.floor(groundMinX / _chunkSize);
            const _maxCx = Math.floor(groundMaxX / _chunkSize);
            const _minCz = Math.floor(groundMinZ / _chunkSize);
            const _maxCz = Math.floor(groundMaxZ / _chunkSize);
            for (let _cx = _minCx; _cx <= _maxCx; _cx++) {
              for (let _cz = _minCz; _cz <= _maxCz; _cz++) {
                if (self.world.ensureChunkAt) self.world.ensureChunkAt(_cx * _chunkSize, _cz * _chunkSize);
              }
            }
            self._updateGroundBounds(aiExpansion);
          } else {
            // 9倍地基在当前范围内，不扩展
            groundMinX = originX;
            groundMaxX = originX + bWidth - 1;
            groundMinZ = originZ;
            groundMaxZ = originZ + bDepth - 1;
          }

          // 【导入前清除区域默认地形】：建筑范围内清除地面以上的默认地形
          const TERRAIN_CLEAR_PADDING = 8;
          const clearMinX = originX + bStats.minX - TERRAIN_CLEAR_PADDING;
          const clearMaxX = originX + bStats.maxX + TERRAIN_CLEAR_PADDING;
          const clearMinZ = originZ + bStats.minZ - TERRAIN_CLEAR_PADDING;
          const clearMaxZ = originZ + bStats.maxZ + TERRAIN_CLEAR_PADDING;
          const clearMinY = STUDIO_GROUND_Y + 1;
          const clearMaxY = Math.min(CHUNK_HEIGHT - 1, originY + bStats.maxY + 5);
          for (let wy = clearMinY; wy <= clearMaxY; wy++) {
            for (let wz = clearMinZ; wz <= clearMaxZ; wz++) {
              for (let wx = clearMinX; wx <= clearMaxX; wx++) {
                const prev = self.world.getBlock(wx, wy, wz);
                if (prev !== 0 && prev !== BlockType.AIR) {
                  self.world.setBlock(wx, wy, wz, BlockType.AIR);
                }
              }
            }
          }

          // 放置建筑
          const result = writeBuildingToWorld(self._aiStructures, self.world, originX, originY, originZ);

          // 填充地基：仅在需要扩展时填充（只扩不缩）
          let groundExtended = 0;
          if (aiNeedsExpand) {
            const groundY = STUDIO_GROUND_Y;
            for (let gx = groundMinX; gx <= groundMaxX; gx++) {
              for (let gz = groundMinZ; gz <= groundMaxZ; gz++) {
                if (self.world.getBlock(gx, groundY, gz) === BlockType.AIR) {
                  self.world.setBlock(gx, groundY, gz, BlockType.GRASS);
                  self.world.setBlock(gx, groundY - 1, gz, BlockType.DIRT);
                  groundExtended++;
                }
              }
            }
          }

          // 重建所有区块
          if (typeof self._rebuildAllChunks === 'function') self._rebuildAllChunks();

          const name = suggestBuildingName(promptEl ? promptEl.value : 'building');
          let resultHtml = '<br><br><span style="color:#4ade80;">✅ 已导入影棚！</span><br>';
          resultHtml += '📐 建筑尺寸: ' + bWidth + '×' + bHeight + '×' + bDepth + '<br>';
          resultHtml += '🧱 放置方块: ' + result.placed;
          if (result.skipped > 0) resultHtml += '（跳过 ' + result.skipped + '）';
          resultHtml += '<br>🏗️ 9倍地基: ' + (groundMaxX - groundMinX + 1) + '×' + (groundMaxZ - groundMinZ + 1) + '（扩展' + groundExtended + '格）<br>';
          resultHtml += '📦 区块数: ' + self.world.chunks.size;
          statsEl.innerHTML += resultHtml;

          // 记录撤销
          if (self._undoStack) {
            self._undoStack.push({ type: 'ai-build', originX, originY, originZ, structures: JSON.parse(JSON.stringify(self._aiStructures)) });
          }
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
    if (this._hintToggleBtn) this._hintToggleBtn.removeEventListener('click', this._onHintToggle);
    this._modeBtns = [];
    this._hintToggleBtn = null;
    this._closeBtns = [];
    this._panelBtns = [];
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
        } else {
          this._breakBlock();
        }
      }
      if (e.button === 2) {
        this._breakBlock();
      }
      return;
    }

    // 如果正在放置布景
    if (this.placingSetpiece) {
      this.confirmPlacement();
      return;
    }

    // 左键=放置/破坏
    if (e.button === 0) {
      if (this.buildMode === 'place') {
        this._placeBlock();
      } else {
        this._breakBlock();
      }
    }
    // 右键=破坏（无论当前模式）
    if (e.button === 2) {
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
    this._clearWorld();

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
   * 计算建筑的9倍地基扩展范围（只扩不缩）
   * @param {number} buildingWidth - 建筑宽度
   * @param {number} buildingDepth - 建筑深度
   * @param {number} originX - 建筑原点X
   * @param {number} originZ - 建筑原点Z
   * @returns {{minX,maxX,minZ,maxZ}|null} 需要扩展的范围，不需要扩展返回null
   */
  _getGroundExpansionRange(buildingWidth, buildingDepth, originX, originZ) {
    const GROUND_EXPAND_FACTOR = 3; // 每边3倍 → 总面积9倍
    const _centerX = originX + buildingWidth / 2;
    const _centerZ = originZ + buildingDepth / 2;
    const _groundHalfW = (buildingWidth * GROUND_EXPAND_FACTOR) / 2;
    const _groundHalfD = (buildingDepth * GROUND_EXPAND_FACTOR) / 2;
    const newMinX = Math.floor(_centerX - _groundHalfW);
    const newMaxX = Math.ceil(_centerX + _groundHalfW);
    const newMinZ = Math.floor(_centerZ - _groundHalfD);
    const newMaxZ = Math.ceil(_centerZ + _groundHalfD);

    const cur = this._currentGroundBounds;
    // 只扩不缩：如果9倍地基完全在当前地基范围内，不扩展
    if (newMinX >= cur.minX && newMaxX <= cur.maxX &&
        newMinZ >= cur.minZ && newMaxZ <= cur.maxZ) {
      return null;
    }
    // 需要扩展：取并集（扩展到包含新旧范围）
    const expanded = {
      minX: Math.min(cur.minX, newMinX),
      maxX: Math.max(cur.maxX, newMaxX),
      minZ: Math.min(cur.minZ, newMinZ),
      maxZ: Math.max(cur.maxZ, newMaxZ),
    };
    return expanded;
  }

  /**
   * 更新当前地基范围（扩展后调用）
   */
  _updateGroundBounds(bounds) {
    if (bounds) {
      this._currentGroundBounds = { ...bounds };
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

    // 应用到建造工人角色的穿戴部位颜色覆盖
    if (this._worker && item.overrides) {
      this._worker.applyEquipmentOverrides(item.overrides);
    }

    console.log('[Studio] Equipped:', item.name, '→ slot:', item.slot);
    this._toast(`已装备：${item.name}`);
    this._saveStudioData();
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
    try {
      // 紧凑格式+垂直RLE压缩：[x, z, yStart, yEnd, blockType]
      // 比对象数组{ x,y,z,t }节省约50%空间，垂直连续方块进一步压缩
      const compressedBlocks = [];
      let totalBlocks = 0;
      if (this.world.chunks) {
        for (const [key, chunk] of this.world.chunks) {
          const commaIdx = key.indexOf(',');
          const cx = parseInt(key.substring(0, commaIdx));
          const cz = parseInt(key.substring(commaIdx + 1));
          const wx0 = cx * CHUNK_SIZE;
          const wz0 = cz * CHUNK_SIZE;
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
              // 垂直RLE：扫描Y方向，合并连续相同方块
              let runStart = -1;
              let runType = 0;
              for (let y = 0; y <= CHUNK_HEIGHT; y++) {
                const b = (y < CHUNK_HEIGHT) ? chunk.getBlock(lx, y, lz) : 0;
                if (b !== 0 && b !== BlockType.AIR) {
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
      const data = {
        v: 2, // 格式版本
        blocks: compressedBlocks,
        equipment: this.equipment,
      };
      const jsonStr = JSON.stringify(data);
      const sizeKB = (jsonStr.length / 1024).toFixed(1);
      try {
        localStorage.setItem('voxel_studio_data', jsonStr);
        console.log('[Studio] Data saved, runs:', compressedBlocks.length, 'blocks:', totalBlocks, 'size:', sizeKB + 'KB');
      } catch (quotaErr) {
        if (quotaErr.name === 'QuotaExceededError' || quotaErr.code === 22) {
          // 配额超限：降级只保存equipment（快捷栏设置），不保存方块
          console.warn('[Studio] 存储空间超限（' + sizeKB + 'KB > 5MB），仅保存快捷栏设置，不保存方块数据。大型建筑建议使用导出功能保存。');
          try {
            const minimalData = { v: 2, blocks: [], equipment: this.equipment, _truncated: true };
            localStorage.setItem('voxel_studio_data', JSON.stringify(minimalData));
          } catch (e2) {
            console.warn('[Studio] 最小化保存也失败:', e2.message);
          }
        } else {
          throw quotaErr;
        }
      }
    } catch (err) {
      console.warn('[Studio] Save failed:', err);
    }
  }

  loadData() {
    try {
      const raw = localStorage.getItem('voxel_studio_data');
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.equipment) {
        this.equipment = { ...this.equipment, ...data.equipment };
      }
      if (data._truncated) {
        console.log('[Studio] 上次保存因空间超限被截断，仅恢复快捷栏设置');
      }
      // 恢复方块（兼容 v1 对象数组、v2 RLE、v3 紧凑编码）
      const blockRuns = decodeStudioBlocks(data);
      if (blockRuns.length > 0) {
        const isV2 = Array.isArray(blockRuns[0]);
        const expanded = [];
        if (isV2) {
          for (const run of blockRuns) {
            const [x, z, yStart, yEnd, t] = run;
            for (let y = yStart; y <= yEnd; y++) expanded.push({ x, y, z, t });
          }
        } else {
          for (const c of blockRuns) expanded.push({ x: c.x, y: c.y, z: c.z, t: c.t });
        }
        const neededChunks = new Set();
        for (const c of expanded) neededChunks.add(Math.floor(c.x / CHUNK_SIZE) + ',' + Math.floor(c.z / CHUNK_SIZE));
        for (const key of neededChunks) {
          if (!this.world.chunks.has(key)) {
            const [cx, cz] = key.split(',').map(Number);
            if (this.world.ensureChunkAt) this.world.ensureChunkAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
          }
        }
        const blocks = [];
        for (const c of expanded) {
          if (c.t === 0 || c.t === BlockType.AIR) this.world.setBlock(c.x, c.y, c.z, 0);
          else blocks.push({ x: c.x, y: c.y, z: c.z, type: c.t });
        }
        if (blocks.length > 0) this.world.buildStructureInstant(blocks);
        this._rebuildAllChunks();
        console.log('[Studio] Restored', blockRuns.length, 'runs across', neededChunks.size, 'chunks');
      }
      console.log('[Studio] Data loaded');
    } catch (err) {
      console.warn('[Studio] Load failed:', err);
    }
  }

  saveData() {
    return this._saveStudioData();
  }
}
