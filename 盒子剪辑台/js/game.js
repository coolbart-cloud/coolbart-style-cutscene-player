/**
 * 像素方块过场动画引擎 - 主入口
 * 三窗口界面：故事 → 分镜 → 宏语言
 */

import * as THREE from 'three';
import { World, BlockType, CHUNK_SIZE, CHUNK_HEIGHT } from './voxel.js?v=202612292140';
import { inspectStudioScene, buildStudioSceneCode, injectStudioSceneIntoWorld, readStudioSceneRaw, isStudioSceneTruncated, readStudioEnabledPreference, writeStudioEnabledPreference, STUDIO_BRIDGE_VERSION } from './studio-scene-bridge.js?v=202612311730';
import { generateStructure } from './structures.js?v=202612292140';
import { CharacterManager, CHARACTER_SKINS } from './characters.js?v=202612292140';
import { OutfitPanel } from './outfit-panel.js?v=202612292140';
import { bindMixamoToVoxel } from './bind-pipeline.js?v=202612292140';
import { normalizeObjectToSolid } from './material-normalize.js?v=202612292140';
import { buildMcOutfit, isMcOutfit } from './mc-outfit.js?v=202612292140';
// v4 动作运行时：主界面姿态三按钮（待机/走路/挥手）直接驱动主角色状态机。
import { enterAction, startLocomotion, stopAction, stopLocomotion } from './actions/action-runtime.js?v=202612292140';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { CameraController, FadeEffect, SubtitleSystem, Timeline } from './cinematic.js?v=202612292140';
import { ParticleSystem } from './particles.js?v=202612311730';
import { normalizeWeather, normalizeWeatherState, weatherValueFromState, weatherLabel, readSceneWeatherState, writeSceneWeatherState, WEATHER_OPTIONS, applyWeatherEnvironment, spawnWeatherParticles } from './weather-presets.js?v=202612311730';
import { MacroSystem, macroToTimeline, parseMacroLanguage } from './macro-system.js?v=202612292140';
// WP39-E2：主页预设加载改走通用注册表（story/storyboard/macro/combatRelations 统一消费，新增预设不必再改 _loadPreset）。
import { PRESET_REGISTRY, loadPreset as loadRegistryPreset } from './presets/index.mjs?v=202612292140';
// 20261228：旧 12 预设已退役，主页默认示例改取首个保留场景预设（断崖试剑）。
import { cliffDuel25 as defaultScenePreset } from './presets/scenes/cliff-duel-25.mjs?v=202612292140';
import { validateMacro, getLastShotCritique, refreshShotCritiqueFromExecution, injectOtsTightWalkIntoMacro } from './translation-agent.js?v=202612292140';
// ★ 第88轮真机补正：接收嵌入播放器转发的 lookHeight 回喂记录并重算质检（跨 realm 桥的父页端）。
import { recordExecutedLookHeight, resetExecutedLookHeights } from './shot-critic.js?v=202612292140';
// WP16-D：game.js 不再直连 cli-core 的 storyboardToMacroText（死代码 _convertStoryboardToMacro 已删除）。
import { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines, applyDefaultAnchors, autoFollowWalkCuts, retimeLaneDurations, normalizeExtremeWideFraming } from './converters/local/_nid-group.mjs?v=202612292140';   // 【第121轮】投递侧孤 lane 规范化（与转换生成侧同源）·【第123轮】升格为完整三步管线（annotate→inject→normalize）：预设/手写宏绕过全部转换链，group 指令在投递侧必须补出 F1-F4 源副本，否则汇流图机位轴恒空
import { convert as convertViaRegistry, setConvertMode, getConvertMode, isApiMode } from './converters/registry.js?v=202612292140';
import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20 } from './node-registry.js?v=202612292140';
import { storeMacroText } from './shot-autoreverse.js?v=202612292140';
import { createMacroDocumentSession } from './macro-document-session.mjs?v=202612292140';
// ★ 第71轮：setShotSeqMap / buildSeqMap 两条 import 随 _injectShotSeqMap 一并删除
//   （唯一消费者）。宏→故事走散文体 macro_to_story，页面不再消费帧位标注。
import { storyboardTextToIR } from './converters/storyboard-text-ir.js?v=202612292140';
import { parseBlocks, blockDataToFacts } from './converters/reverse-parse.js?v=202612292140';
import { CameraMacroSystem, parseCameraMacro, generateCameraMacro, generateCameraMacroGuide } from './camera-macro.js?v=202612292140';
import { CameraMotionController, CharacterMotionController, MotionSequenceManager, EasingFunctions } from './motion-curves.js?v=202612292140';
import { SHOT_TYPES, CAMERA_MOVES, SHOT_SEQUENCES, PACING, generateCinematicScene } from './shot-system.js?v=202612292140';
import { shotToCameraEvent, sequenceToEvents, enhanceMacroToCinematic, getAllShotTypes, getAllCameraMoves, getAllSequences } from './shot-bridge.js?v=202612292140';
import { MultiCameraTimeline, DEFAULT_CAMERA_TRACKS } from './multi-camera.js?v=202612292140';
import { StudioEngine, SEED_PRESETS, SET_PIECE_CATEGORIES, EQUIPMENT_ITEMS, STUDIO_SIZE_X, STUDIO_SIZE_Z, STUDIO_GROUND_Y, STUDIO_BLOCKS } from './studio.js?v=202612292140';
import { buildCutPlayerImportMessage } from './cut-player-bridge-protocol.mjs?v=202612292140';

// v4 Q 版体素角色体量（世界格；脚底 = 地表 surfaceY）。与 cinematic-grammar.js V4_BODY 同源口径：
// 旧骨架高约 5 格，v4 人偶高约 1.94 格；相机预设距离/高度按此重校准，避免沿用旧大尺度把人物压成远景小点。
const V4_MID_ABOVE_FEET = 0.97;  // 全身中心距脚底（第三人称注视点）
const V4_EYE_ABOVE_FEET = 1.68; // 眼高距脚底（第一人称机位）

// ============================================================
// 三窗口转换提示词策略（悬停可见，说明每个方向的推理方式）
// ============================================================
const CONVERT_HINTS_API = {
  '1-2': '故事→分镜（API）：两阶段 IR 提问（①场景/角色/情感节拍 → ②镜头/动作/字幕）+ 归一化与时间/连续性硬门禁修复循环 + 本地分镜转宏复核出口',
  '1-3': '故事→宏（API）：1→2 两阶段分镜 IR 管线产出分镜 → 2→3 字段抽取 IR（结构化交接与事实校验）→ 共享确定性后处理 + lint 门禁出口',
  '2-1': '分镜→文学剧本：散文体倒推（storyboard_to_story，无 ▲●■ 技术标注），写进剧本折叠页，storyInput 不动',
  '2-3': '分镜→宏（API）：宏 IR 字段抽取与定向修复（每话轮承载/机位参数/事实一致性门禁）+ 本地同源确定性后处理与战斗出口 + lint 门禁',
  '3-2': '宏→分镜：对照表反向展开（分镜窗口更新）',
  '3-1': '宏→故事：散文体倒推（macro_to_story，LLM 叙述层），中间分镜回填窗口2，产物写折叠页；工程台账线 macro_to_script 保留注册表旁路',
};
const CONVERT_HINTS_LOCAL = {
  '1-2': '故事→分镜（本地）：规则引擎事件抽取 + 场景/角色/动作接地 + 覆盖编排 + 渲染分镜（不经 LLM）',
  '1-3': '故事→宏（本地）：本地 1→2 规则分镜 → 本地 2→3 规则解析与分类器 + 统一确定性后处理/战斗出口 + lint 门禁',
  '2-1': CONVERT_HINTS_API['2-1'],
  '2-3': `分镜→宏（本地）：本地规则解析 storyboardToMacro（${ACTION_TYPE_KEYS.length}动作/${CAMERA_TYPE_KEYS.length}镜头/${RIG_MOVES_20.length}rig）+ 统一确定性后处理/战斗出口 + lint 门禁`,
  '3-2': CONVERT_HINTS_API['3-2'],
  '3-1': CONVERT_HINTS_API['3-1'],
};

// ============================================================
// 动画引擎
// ============================================================

// ★ Wave8-B：场景默认氛围单一事实来源（sceneType → 环境参数）
//   背景：Wave7 临时在 _applyEnvironment 末尾手写了一串 if/else 兜底压暗
//   throne_room / underground_bridge / snowy_yard / dojo，game.js 与
//   cut-player.js 两处各一份散代码。每加一个新场景就要同时改这两个文件
//   的 if/else 链，漏一处就会默认亮蓝天 0x87ceeb，违反开闭。
//   现统一为查表：加新场景 = 往本表加一行，不动逻辑代码。
//   仅当用户未显式传 time / weather 时才应用；显式 time/weather 走上面的
//   时间/天气分支（保持原优先级）。查不到的 sceneType（含 temple 等刻意
//   保持默认蓝天的场景）直接沿用上面分支结果。
//
//   ★ 同步约束：cut-player.js 是独立运行入口，本表在该文件类前有一份
//     完全等价的副本。任一侧增删/改值必须同步另一侧，否则两个入口对同一
//     场景会渲染出不同氛围（同源不同形 = 隐性 bug）。
//
//   字段：
//     background       背景色（HEX，直接喂 new THREE.Color(...)）
//     fogNear/fogFar   THREE.Fog 线性雾的近/远裁剪距离（与原 if/else 完全一致）
//     ambientIntensity this.ambientLight.intensity 覆盖值
const SCENE_ENV_MAP = {
  throne_room:       { background: 0x1a0a14, ambientIntensity: 0.35, fogNear: 18, fogFar: 55 }, // 暗紫红，王座厅篝火
  underground_bridge:{ background: 0x0a0f1a, ambientIntensity: 0.25, fogNear: 12, fogFar: 45 }, // 极暗蓝黑，地底
  snowy_yard:        { background: 0xdde4ee, ambientIntensity: 0.8,  fogNear: 30, fogFar: 80 }, // 冷灰白，落雪
  dojo:              { background: 0xe8dcc0, ambientIntensity: 0.9,  fogNear: 40, fogFar: 100 }, // 暖米黄，木构
  // temple 刻意不进表：寺庙本就该明亮庄重，沿用默认 day 蓝天 0x87ceeb。
};

class AnimationEngine {
  constructor() {
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.clock = null;
    
    // 子系统
    this.world = null;
    this.characterMgr = null;
    this.cameraCtrl = null;
    this.fadeEffect = null;
    this.subtitleSystem = null;
    this.timeline = null;
    this.particleSystem = null;
    this.macroSystem = null;
    this.cameraMacroSystem = null;
    
    // 状态
    this.isPlaying = false;
    this.isPaused = false;
    this.currentMacro = null;
    this.surfaceY = 0; // 默认地表高度：世界未生成时取 v4 世界根基准 0（地表真值由世界地表回填）
    this.cameraRecording = []; // 录制的镜头宏命令
    this.isCameraRecording = false; // 是否正在录制镜头

    // v4 主角换装 / 换肤状态（主界面 'A' 角色；换装与换肤相互独立）。
    this._mainCharId = 'A';
    this._skinName = 'hero';
    // W-10：取值口径与宏一致（none|soldier|xbot），不再用空字符串当"无"。
    this._armorChoice = 'none';
    this._armorWrapper = null;
    this._outfitPanel = null;
    this._armorLoading = false;
    
    // 多机位系统
    this.multiCamTimeline = new MultiCameraTimeline(30);
    this.prevPlaybackTime = 0;
    this.switchMode = 'cut'; // 'cut' | 'fade' | 'smooth'
    this._currentActiveCamId = null;
    
    // 视角模式
    this.viewMode = 'third-person'; // 'third-person' | 'top-down' | 'side-view'
    
    // 影棚系统
    this.studioMode = false;
    this.studioEngine = null;
    this._isRecordingCamera = false;
    this._cameraRecordData = [];
    this._cameraRecordStartTime = 0;
  }

  init() {
    this.canvas = document.getElementById('gameCanvas');
    this.clock = new THREE.Clock();
    
    this._initRenderer();
    this._initScene();
    this._initLights();
    this._initWorld();
    this._initSubsystems();
    this._initUI();
    this._initStudioEntry();
    this._animate();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x87CEEB);
    this.renderer.shadowMap.enabled = false;

    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      500
    );
    // 默认第三人称视角：v4 小体素体量，斜上方近距离俯视角色互动区域
    this.camera.position.set(0, this.surfaceY + 3.2, 7.5);
    this.camera.lookAt(0, this.surfaceY + V4_MID_ABOVE_FEET, 0);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x87CEEB, 60, 150);
  }

  _initLights() {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xffffff, 0.8);
    this.sunLight.position.set(50, 80, 30);
    this.scene.add(this.sunLight);

    const fillLight = new THREE.DirectionalLight(0xffeecc, 0.3);
    fillLight.position.set(-30, 40, -20);
    this.scene.add(fillLight);
  }

  _initWorld() {
    this.world = new World(this.scene);
    this.world.init();
    console.log('[AnimationEngine] 世界已初始化');
  }

  _initSubsystems() {
    this.characterMgr = new CharacterManager(this.scene);
    // v4 世界引用注入角色管理器（贴地 / 碰撞 / 台阶爬升复用 voxel.js canStandAt / getSurfaceHeight）。
    this.characterMgr.setWorld(this.world);
    // 主角色被重建/换角后，把当前选择的皮肤回灌到 'A'；其余角色仍按宏数据皮肤生成。
    const _origSpawn = this.characterMgr.spawn.bind(this.characterMgr);
    this.characterMgr.spawn = (id, skin, pos, label, opts = {}) => {
      // 主角被重建前先摘掉旧盔甲：spawn 内部会 remove(id)，而盔甲 wrapper 挂在 scene 上，
      // 不属于 char.group，不清就会在重建后留下指向已销毁骨骼的孤儿网格，
      // 同时 _armorWrapper 还非空 → 界面显示「已穿盔甲」，实际新角色是裸体素（假结果）。
      if (id === this._mainCharId) {
        const _hadArmor = !!this._armorWrapper;
        this._clearArmorWrapperOnly();
        // 盔甲被卸下了，下拉框却还停在 xbot 上就是「看到的 ≠ 存着的」，必须一起回位。
        if (_hadArmor) this._resetArmorUIAfterRebuild();
      }
      const ch = _origSpawn(id, skin, pos, label, opts);
      if (!ch || typeof ch.setSkin !== 'function') return ch;
      // 主角色 'A' 始终回灌当前主皮肤；其余回放/宏生成角色仅在宏未显式写 skin= 时沿用当前主皮肤，
      // 显式 skin=（skinExplicit=true）不被覆盖。
      if (id === this._mainCharId || !opts.skinExplicit) {
        ch.setSkin(this._skinName);
      }
      return ch;
    };
    this.cameraCtrl = new CameraController(this.camera);
    if (this.world) {
      this.cameraCtrl.groundHeightProvider = (x, z, refY) => this.world.getSupportHeightBelow(x, z, refY);
    }
    this.fadeEffect = new FadeEffect();
    this.subtitleSystem = new SubtitleSystem();
    this.timeline = new Timeline(this);
    this.particleSystem = new ParticleSystem(this.scene);
    this.macroSystem = new MacroSystem();
    this.cameraMacroSystem = new CameraMacroSystem();

    // v4 主界面默认落地一个 Q 版体素角色（76 关节 + 11 锚点），静止态跑 idle 呼吸；
    // 后续播放 / 宏投递由 timeline spawn_character 事件再追加角色。
    this.characterMgr.spawn(this._mainCharId, this._skinName, [0, undefined, 0], '主角');
    const mainChar = this.characterMgr.get(this._mainCharId);
    if (mainChar) mainChar.setSkin(this._skinName);
    this._buildOutfitControls();
  }

  _initUI() {
    // 预设按钮
    document.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const presetId = btn.dataset.preset;
        // ★ 第210轮：12 预设触发 = 非 API（本地）模式，切模式标记 + 更新按钮文案。
        // ★ 第28轮修正：切 local 只为用本地算法把预设内容铺开。铺完恢复原模式。
        //   原实现只切不回切，点过一次预设后界面会永久停在 local，
        //   与「正常情况下都走 API」相反。恢复原模式也不覆盖用户手动的选择。
        // WP39 后审计修正：_loadPreset 改 async 后必须 await 再恢复 convert mode（try/finally 兜底），
        //   避免宏文本尚未写入就先恢复 API/local 模式，或用户紧接着点播放时投递旧宏。
        const prevMode = getConvertMode();
        this._applyConvertMode('local');
        try {
          await this._loadPreset(presetId);
        } catch (e) {
          console.warn('[AnimationEngine] 预设加载异常:', presetId, e && e.message);
        } finally {
          this._applyConvertMode(prevMode);
        }
      });
    });

    // 生成按钮（★ 第185轮·内核桥接）：改为把「宏语言窗口」桥接到剪辑台内核播放，
    //   复用 _openCutPlayerAndImport（postMessage → cut-player 的 3D 视口 = 剪辑台中间区域复现）。
    //   不再走主页自己的 gameCanvas 简单播放器 _onGenerate。
    document.getElementById('generateBtn').addEventListener('click', () => {
      const macroEl = document.getElementById('macroInput');
      const text = macroEl ? macroEl.value : '';
      if (!text || !text.trim()) {
        alert('宏语言为空，无法播放。\n请先在窗口3填写宏语言，或先完成「故事/分镜 → 宏语言」转换，或选择一个预设。');
        return;
      }
      // 入口分流：开始播放读取场景配置（影棚布景勾选 + 天气勾选），并进入纯播放态（只保留画面/进度条/右上角跳转）
      this._openCutPlayerAndImport(text.trim(), document.getElementById('generateBtn'), null, { applySceneConfig: true, purePlayback: true });
    });

    // S1（W8-S §4.6）：仅用户真实输入期间阻止剪辑台回写；程序归一化/转换产物走同步入口。
    const _macroEl = document.getElementById('macroInput');
    // WP15-C：宏文档会话为唯一裁决源；sessionStorage 仅作为 persist 适配器。
    this._macroDocument = createMacroDocumentSession(_macroEl?.value || '', {
      persist: (state) => storeMacroText(state.text),
    });
    this._macroWriteback = this._macroDocument; // 兼容旧诊断引用
    if (_macroEl) {
      _macroEl.addEventListener('input', () => {
        this._macroDocument.userInput(_macroEl.value);
      });
      _macroEl.addEventListener('blur', () => {
        this._macroDocument.commitUser(_macroEl.value);
      });
    }

    // 停止按钮
    document.getElementById('stopBtn').addEventListener('click', () => {
      this._onStop();
    });

    // 暂停/继续按钮
    document.getElementById('pauseBtn').addEventListener('click', () => {
      this._onPause();
    });

    document.getElementById('resumeBtn').addEventListener('click', () => {
      this._onResume();
    });

    // 返回按钮
    document.getElementById('backBtn').addEventListener('click', () => {
      this._onBack();
    });

    // 视角切换按钮
    const viewToggleBtn = document.getElementById('viewToggleBtn');
    if (viewToggleBtn) {
      viewToggleBtn.addEventListener('click', () => {
        this._toggleViewMode();
      });
    }

    // 镜头控制面板
    this._initCameraPanel();

    // 场景选择器
    this._initSceneSelector();

    // S2（W8-S §4.1）：剧本折叠页
    this._initScriptSlots();

    // ★ 第99轮 W3：窗口2 降级状态持久告警条初始化（编辑窗口2 即清除）
    this._initQualityNotices();

    // 三窗口互转按钮（含跨级快捷按钮）
    // ★ 第214轮·修复双绑 click：跨级按钮（.convert-skip）同时带有 convert-btn class
    //   （index.html:64/154），原先「.convert-btn 绑定」+「.convert-skip 绑定」两段都会选中它，
    //   导致点 1 次触发 2 次 _convertWindow（重复 fetch / 目标窗口竞态）。
    //   修法：删掉冗余的 .convert-skip 绑定块——.convert-btn 绑定已覆盖全部 6 个按钮，
    //   .convert-skip 仅作样式标记（convert-btn convert-skip）使用，不再单独绑事件。
    document.querySelectorAll('.convert-btn').forEach(btn => {
      const from = parseInt(btn.dataset.from);
      const to = parseInt(btn.dataset.to);
      btn.title = (isApiMode() ? CONVERT_HINTS_API : CONVERT_HINTS_LOCAL)[`${from}-${to}`] || '';
      btn.addEventListener('click', () => {
        this._convertWindow(from, to);
      });
    });

    // ★ 第210轮·API 算法模式开关：勾选走 API（LLM），取消走本地算法
    const apiToggle = document.getElementById('apiModeToggle');
    if (apiToggle) {
      apiToggle.addEventListener('change', () => {
        this._applyConvertMode(apiToggle.checked ? 'api' : 'local');
      });
    }

    // ★ 第26轮流向核对：默认走 API 线（用户口径「正常情况下都是 API 的触发」）。
    //   12 预设点击时强制切 local（见预设处理器 _applyConvertMode('local')）；toggle 可随时手动切。
    //   api 线各转换器在网络/后端不可达时降级 local 核（降级可见），离线场景行为正确。
    this._applyConvertMode('api');

    // 「🎬 播放」按钮：宏语言 → 剪映式播放器（postMessage 桥接）
    this._initMacroPlayBridge();

    // 浮动面板拖拽（推理面板 + API设置面板）
    this._initFloatingPanels();

    // API 设置面板
    this._initAPISettings();

    // 天气/时间下拉框联动
    this._initWeatherSelects();

    // 预填默认示例
    this._prefillExamples();

    // ★ 第210轮：初始化按钮文案为「本地算法」态（默认非 API）
    this._syncConvertButtons();
  }

  /**
   * 「🎬 播放」按钮：把窗口3（宏语言）文本一键投递到剪映式播放器（cut-player.html）播放。
   *
   * 通信方式选 postMessage（而非 iframe.contentWindow._cutPlayer.importMacroLanguage 直接调用）：
   *  1) 解耦——主页不依赖 cut-player 的内部全局名 _cutPlayer / 方法签名，只认一个消息协议；
   *  2) 可回执——cut-player 收到后回 ack，主页据此区分「成功 / 失败 / 超时」，杜绝静默失败；
   *  3) 时序稳健——cut-player 模块执行完向父页发 ready，父页在 ready 后才投递，避免消息早发丢失。
   * 同源（localhost:5010），postMessage 的 targetOrigin 用 window.location.origin 收紧，防误发。
   */
  _initMacroPlayBridge() {
    const btn = document.getElementById('playMacroBtn');
    if (!btn) return;

    // 惰性状态：iframe/覆盖层首次点击才创建，避免主页加载即拖慢（cut-player 是重页面）
    this._cutPlayerFrame = null;
    this._cutPlayerOverlay = null;
    this._cutPlayerReady = false;
    this._cutPlayerPending = null;     // 待投递的宏文本（等 ready 后 flush）
    this._cutPlayerPendingProjectDocument = null; // W8UI-01：与待投递文本对应的可选完整工程文档
    this._cutPlayerPendingCombatRelations = null; // WP21-W10-4：与待投递宏同源的显式攻守关系提案
    this._cutPlayerWatchdog = null;    // 点击→ack 超时兜底（不静默）
    this._cutPlayerPurePlayback = false; // 开始播放=纯播放态；🎬播放/使用场景去剪辑台=剪辑台编辑态（同一个 iframe 可切换）
    // 20261231：iframe 首帧/切模式防闪——首次导入 ack 或跨模式切换期间先隐藏 iframe，
    // 等 cut-player 应用目标模式并完成导入回执后再显示，避免先露出剪辑台 UI 再切纯播放。
    this._cutPlayerFrameRevealed = false;
    this._cutPlayerFramePure = null;
    this._cutPlayerAwaitingReveal = false;

    // 接收 cut-player 的 ready / ack 回执
    window.addEventListener('message', (e) => {
      if (e.origin !== window.location.origin) return;   // 只认同源
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      const fromFrame = this._cutPlayerFrame && e.source === this._cutPlayerFrame.contentWindow;
      if (!fromFrame) return;

      if (d.type === 'cut-player:close') {
        // 【第96轮】播放器在嵌入模式（?embedded=1）下点「🏠 主页 / 🏠」发来的关闭请求。
        //   原覆盖层自带「✕ 关闭」条已删（与播放器顶栏重复成两行），关闭权交给页面内既有按钮。
        if (this._cutPlayerOverlay) this._cutPlayerOverlay.style.display = 'none';
      } else if (d.type === 'cut-player:ready') {
        this._cutPlayerReady = true;
        this._flushCutPlayerQueue();
      } else if (d.type === 'cut-player:import-macro:ack') {
        this._onCutPlayerAck(d);
      } else if (d.type === 'cut-player:macro-changed') {
        const macroEl = document.getElementById('macroInput');
        if (macroEl && typeof d.text === 'string') {
          // 20261231：场景入口投递时临时叠加了 studio/weather；剪辑台导出回写时会把它一并带回。
          // 回写父页窗口3前必须还原为原宏的 [场景] 影棚/天气值，否则场景配置会“泄漏”进宏，
          // 导致「剪辑台」「🎬 播放」下一局意外读取上次的场景配置。剪辑台的时长/nid 等编辑照常回写。
          let incomingText = d.text;
          const ov = this._cutPlayerSceneOverlay;
          if (ov && ov.active) {
            incomingText = this._applySceneParamToText(incomingText, 'weather', ov.weather || '');
            incomingText = this._applySceneParamToText(incomingText, 'studio', ov.studio || '');
          }
          const decision = this._macroDocument
            ? this._macroDocument.incoming(incomingText, 'player-writeback', {
              focused: document.activeElement === macroEl,
              baseRevision: d.baseRevision,
              baseFingerprint: d.baseFingerprint,
            })
            : { accept: true, reason: 'legacy-accept' };

          if (decision.accept) {
            this._syncMacroInputText(incomingText, { source: 'player-writeback', applySession: false });
          } else {
            // 用户正在输入或有未 blur 的手编：保留 DOM 与已持久化的用户文本，
            // 不能一边不覆盖输入框、一边把剪辑台文本写进 sessionStorage 造成双源。
            storeMacroText(macroEl.value);
            this._notifyMacroWritebackSkipped(decision.reason, incomingText);
          }
          // WP15-C：把受控写入后的最新基线回执给播放器。否则播放器会一直拿导入时的旧 revision
          // 继续回写，第二次起全部被误判 stale-revision，时长/撤销等后续修改无法回主页。
          const ackState = decision.state || (this._macroDocument && typeof this._macroDocument.getState === 'function'
            ? this._macroDocument.getState()
            : null);
          try {
            const targetWin = this._cutPlayerFrame && this._cutPlayerFrame.contentWindow;
            if (targetWin) {
              targetWin.postMessage({
                type: 'cut-player:macro-changed:ack',
                ok: decision.accept === true,
                reason: decision.reason || '',
                revision: ackState ? (ackState.baselineRevision ?? ackState.revision ?? null) : null,
                fingerprint: ackState ? (ackState.baselineFingerprint ?? ackState.fingerprint ?? null) : null,
              }, '*');
            }
          } catch (_) { /* 跨域或播放器已关，忽略 */ }
        }
      } else if (d.type === 'cut-player:look-height') {
        // ★ 第88轮真机补正：嵌入播放器 camera_cut 后转发的回喂记录 → 父页 realm 的 shot-critic
        //   记一条并重算最近一次 2→3 的质检（window.__shotCritic() 立即可读）。
        recordExecutedLookHeight(d.time, d.h);
        refreshShotCritiqueFromExecution();
      }
    });

    btn.addEventListener('click', () => {
      const macroEl = document.getElementById('macroInput');
      const text = macroEl ? macroEl.value : '';
      if (!text || !text.trim()) {
        alert('宏语言为空，无法播放。\n请先在窗口3填写宏语言，或先完成「故事/分镜 → 宏语言」转换。');
        return;
      }
      this._openCutPlayerAndImport(text.trim());
    });

    // 【第96轮】Esc 兜底关闭覆盖层（关闭权已交给播放器内既有的 🏠 按钮，见上）。
    //   前提说明：本监听挂在父页 document 上，只在焦点位于父页时收到 —— 它守的是
    //   「iframe 没加载出来 / 加载失败」这种场景（那时焦点不在 iframe 内）。
    //   焦点在 iframe 内时 Esc 归播放器自己的语义（收小地图、关对照表等），此处不抢。
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this._cutPlayerOverlay && this._cutPlayerOverlay.style.display !== 'none') {
        this._cutPlayerOverlay.style.display = 'none';
      }
    });
  }

  /**
   * 打开（或复用）剪映式播放器 iframe，并把宏投递过去。
   * @param {string} text 宏语言文本
   * @param {HTMLElement} [triggerBtn] 触发按钮（开始播放 generateBtn 或 🎬播放 playMacroBtn），
   *   用于显示加载态并在 ack 后复位。缺省时回退到 playMacroBtn。
   * @param {object|string|null} [projectDocument] 可选完整 .voxel.json 工程文档；
   *   不传时由播放桥协议层用最终宏文本生成最小合法文档。
   */
  /**
   * 程序化写回窗口3：转换产物、播放前补全、剪辑台回传都必须更新 baseline，
   * 不能伪装成用户手编，否则后续 macro-changed 会被自己设置的脏标记丢弃。
   */
  _syncMacroInputText(text, { persist = true, source = 'preplay-normalize', baseRevision, baseFingerprint, applySession = true, allowOverwriteUserEdit = false } = {}) {
    const macroEl = document.getElementById('macroInput');
    if (!macroEl || typeof text !== 'string') return false;
    // 20261231 解耦：场景配置（影棚勾选 / 天气勾选）是独立图层，不再自动改写窗口3宏文本；
    // 只有「开始播放」「使用场景去剪辑台」在投递前临时叠加场景配置，窗口3保留作者原稿。
    if (applySession && this._macroDocument) {
      const decision = this._macroDocument.incoming(text, source, {
        // 显式加载预设（按钮命令）允许覆盖用户未提交手编与焦点态；播放回写默认仍受保护与焦点拦截。
        focused: allowOverwriteUserEdit ? false : document.activeElement === macroEl,
        baseRevision,
        baseFingerprint,
        allowOverwriteUserEdit,
      });
      if (!decision.accept) return false;
    }
    macroEl.value = text;
    this._macroDirty = false;
    if (persist) storeMacroText(text);
    return true;
  }

  _notifyMacroWritebackSkipped(reason, incomingText) {
    const signature = `${reason}:${String(incomingText || '').slice(0, 1200)}`;
    if (this._lastSkippedMacroWritebackSignature === signature) return;
    this._lastSkippedMacroWritebackSignature = signature;
    const message = reason === 'macro-input-focused'
      ? '正在编辑宏文本，剪辑台本次回写未覆盖输入框'
      : '窗口3有尚未提交的手编内容，剪辑台时长调整未回写；提交/清空手编后可重新同步';
    console.info('[AnimationEngine] 跳过剪辑台宏回写：', reason);
    this._showStudioToast?.(message);
  }

  /**
   * WP39-E2：handoff 的攻守关系是否仍与当前宏文本对应。
   * 1) 首次点击：文本逐字相等直接命中；
   * 2) 投递侧管线会补 nid/副本/走位/重定时：按每条 relation 的“动作名 + 起始时间 + target 角色”锚点行核对，
   *    全部仍在即视为同一份宏（用户若改动了关系相关的动作行，锚点消失，旧关系不会错投）。
   */
  _combatHandoffAnchorsMatch(text, relations) {
    const rels = Array.isArray(relations) ? relations : [];
    const raw = typeof text === 'string' ? text : '';
    if (!rels.length || !raw) return false;
    const actionLines = [];
    for (const line of raw.split('\n')) {
      const m = String(line).match(/^\s*(-?\d+(?:\.\d+)?)\s*:\s*([A-Za-z_][\w-]*)\b(.*)$/);
      if (m) actionLines.push({ time: Number(m[1]), action: m[2], rest: m[3] || '' });
    }
    const hasAnchor = (time, action, target) => {
      const t = Number(time);
      return actionLines.some((item) => item.action === action
        && (!Number.isFinite(t) || Math.abs(item.time - t) <= 0.002)
        && (!target || new RegExp(`\\btarget=${String(target).replace(/[^\w-]/g, '')}\\b`).test(item.rest)));
    };
    return rels.every((rel) => hasAnchor(rel.attackTime ?? rel.attackStart, rel.attackAction, rel.defender)
      && hasAnchor(rel.defenseTime ?? rel.defenseStart, rel.defenseAction, rel.attacker));
  }

  _openCutPlayerAndImport(text, triggerBtn, projectDocument = null, options = {}) {
    // 20261231 入口分流：只有「开始播放」(generateBtn) 与「使用场景去剪辑台」(studioSceneBtn)
    // 传入 { applySceneConfig:true }，在投递前把「场景配置」的影棚勾选与天气临时叠加到本次文本；
    // 「🎬 播放」(playMacroBtn) 与独立「剪辑台」不读场景配置，窗口3的宏原样使用。
    const applySceneConfig = options && options.applySceneConfig === true;
    const purePlayback = options && options.purePlayback === true;
    this._cutPlayerPurePlayback = purePlayback;
    // WP21-W10-4：先按投递前的宏文本核对最近一次转换的攻守关系提案；用户手改宏后文本不等 ⇒ 不投递陈旧关系。
    const combatHandoff = this._lastCombatHandoff || null;
    const combatRawText = typeof text === 'string' ? text.trim() : '';
    // WP39-A1：显式空数组（handoff 命中且 relations=[]）代表上游有意声明“无攻守关系”，
    //   必须原样投递 []（让播放器不再自动配对）；无 handoff 时给 null，保留旧“未声明可自动配对”路径。
    // WP39-E2：投递侧管线会改写文本（补 nid/副本/走位/重定时），除逐字相等外再用关系锚点行兜底核对，
    //   避免同一份宏第二次播放时丢掉预设伴随的 combatRelations。
    const handoffMatched = Boolean(combatHandoff && Array.isArray(combatHandoff.relations)
      && (combatHandoff.text === combatRawText || this._combatHandoffAnchorsMatch(combatRawText, combatHandoff.relations)));
    const pendingCombatRelations = handoffMatched
      ? combatHandoff.relations.slice() : null;
    // ★ 第121轮：投递侧孤 lane 规范化。生成侧已接 server api 分支与 story_to_macro 本地链，
    //   此处兜底旧宏/手写宏/粘贴宏——「lane= 无 copyOf=」的镜头行剥离 lane 降级为相机轴指令，
    //   播放器导入不再触发 instr_on_copy_lane 阻断弹窗（此前窗口3里的旧宏每次播放都会被它卡住）。
    // ★ 第123轮：升格为与转换生成侧同源的三步管线 annotate→inject→normalize（server.mjs:728 口径）。
    //   根因：12 预设（如「电影级对话」）把成品宏直接写进窗口3，🎬播放这条路**不经过任何转换链**，
    //   宏里只有 `group group=A,B` 指令而没有 F1-F4 源副本行 ⇒ 汇流图机位轴恒空（F1-F4 0 节点）。
    //   注入依赖动作行 nid=（activeNidOn 取不到就跳过），所以 annotate 必须先行——三步都是幂等的
    //   （annotate 跳过已有 nid= 的行；inject 窗口内 ≥2 条 copyOf 才算齐全、只补缺不重插；normalize
    //   只剥离孤 lane），重复播放不会翻倍注入。
    //   剥离只动 [镜头] 段这一种键，其余内容逐字节保留；窗口3 同步清洗（治本：导出/保存/再播放都干净）。
    //   失败不阻断播放（原样投递，播放器第120轮守卫仍兜底）。

    // ★ W-10：主页选的服装写进宏。放在三步管线之前，让下游看到的是最终文本；
    //   三步只管 [镜头] 段，不会碰到这一行。稀疏 + 不覆盖手写，见 _injectGarmentIntoMacro。
    try {
      const g = this._injectGarmentIntoMacro(text);
      if (g.changed) {
        text = g.text;
        const gEl = document.getElementById('macroInput');
        if (gEl) {
          this._syncMacroInputText(text);
        }
        console.warn('[AnimationEngine] 已把主页服装写入宏：garment=' + g.kind);
      } else if (g.reason === 'already-has-garment') {
        console.warn('[AnimationEngine] 宏里已有 garment=，未覆盖主页选择（' + this._armorChoice + '）—— 以宏文本为准');
      } else if (g.reason === 'no-char-a' || g.reason === 'no-attr-line') {
        console.warn('[AnimationEngine] 宏里没有可写的 [人物A] 属性行，主页服装未写入（' + g.reason + '）');
      }
    } catch (e) {
      // 用 error 级：注入失败意味着「用户选的服装没进宏」，是静默丢失，不是无害告警。
      console.error('[AnimationEngine] 服装注入失败（原样投递）:', e && e.message);
    }

    try {
      const nidBefore = (text.match(/\bnid=/g) || []).length;
      const copyBefore = (text.match(/\bcopyOf=/g) || []).length;
      let piped = annotateMacroWithNids(text);
      piped = injectGroupCopiesIntoMacro(piped);
      const norm = normalizeOrphanLaneLines(piped);
      // ★ 第90轮：正反打宏层走位（工单-第90轮 §2.1）。第87轮走位只在生成层对 OTS_CLOSE
      //   触发，预设/手写宏不经生成层 ⇒ 部署缺口。本步对归一后的宏文本插入收敛 walk；
      //   纯函数且幂等（插后 gap=2.5≤GAP_MAX），无 ots_close 镜的宏逐字节不变。
      const walked = injectOtsTightWalkIntoMacro(norm.text);
      // ★ 第101轮 W6：与三条主生成链（macro-ir-pipeline / local storyboard_to_macro / story_to_macro）
      //   同源补接确定性四步：缺省锚点 → walk 镜随行 → 副本驻留重定时 → 极远景取景。
      //   预设/手写宏不经生成器，此前这三步在此处全缺。
      const anchorsRes = applyDefaultAnchors(walked.text);
      const followRes = autoFollowWalkCuts(anchorsRes.text);
      const retimeRes = retimeLaneDurations(followRes.text);
      const finalText = normalizeExtremeWideFraming(retimeRes.text).text;
      const nidAdded = ((finalText.match(/\bnid=/g) || []).length) - nidBefore;
      const copyAdded = ((finalText.match(/\bcopyOf=/g) || []).length) - copyBefore;
      if (finalText !== text) {
        text = finalText;
        const macroEl = document.getElementById('macroInput');
        if (macroEl) {
          this._syncMacroInputText(text); // 程序补全不是用户手编；更新 baseline，允许剪辑台后续时长回写
        }
        const parts = [];
        if (nidAdded > 0) parts.push(`补 nid 标注 ${nidAdded} 条`);
        if (copyAdded > 0) parts.push(`补 F1-F4 源副本 ${copyAdded} 条`);
        if (norm.warnings.length) parts.push(`剥离孤 lane ${norm.warnings.length} 条`);
        if (walked.inserted.length > 0) parts.push(`补正反打走位 ${walked.inserted.length} 条`);
        if (anchorsRes.changes.length > 0) parts.push(`补默认锚点 ${anchorsRes.changes.length} 条`);
        if (followRes.changes.length > 0) parts.push(`走镜随行 ${followRes.changes.length} 条`);
        if (retimeRes.changes.length > 0) parts.push(`驻留重定时 ${retimeRes.changes.length} 条`);
        if (finalText !== retimeRes.text) parts.push('极远景取景已归一');
        const hint = document.createElement('div');
        hint.style.cssText = 'position:fixed; top:20px; left:50%; transform:translateX(-50%); background:#b45309; color:#fff; padding:10px 20px; border-radius:8px; z-index:9999; font-size:14px; box-shadow:0 4px 12px rgba(0,0,0,0.3); max-width:80%;';
        hint.textContent = '⚠ 宏已自动补全（' + parts.join(' · ') + '）· 窗口3 已同步，详见控制台';
        document.body.appendChild(hint);
        setTimeout(() => hint.remove(), 6000);
        console.warn('[AnimationEngine] 投递侧同源管线（annotate→inject→normalize→walk→anchors→follow→retime→extreme）：', { nidAdded, copyAdded, orphanWarnings: norm.warnings, walkInserted: walked.inserted.length, walkSkipped: walked.skipped, anchors: anchorsRes.changes.length, follow: followRes.changes.length, retime: retimeRes.changes.length });
      }
    } catch (e) {
      console.error('[AnimationEngine] 投递侧同源管线失败（原样投递）：', e);
    }

    const btn = triggerBtn || document.getElementById('playMacroBtn');
    this._cutPlayerTriggerBtn = btn;

    // 首次点击：创建全屏覆盖层 + iframe（同源 cut-player.html）
    if (!this._cutPlayerFrame) {
      const overlay = document.createElement('div');
      overlay.id = 'cutPlayerOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#0f172a;display:flex;flex-direction:column;';

      // 【第96轮】删掉原来那条 36px「剪映式播放器 ✕ 关闭」条。
      //   它与播放器自己的顶栏（🏠 🎬剪映式过场动画播放器 BUILD…）是两行同一个标题，
      //   多占 36px 且把播放器顶栏整体下推。关闭能力不丢：播放器以 ?embedded=1 载入，
      //   其「🏠 主页 / 🏠」按钮在嵌入模式下改为向本页发 cut-player:close（见下方 message 分支），
      //   另加 Esc 兜底，故无需再摆一个专用关闭按钮。

      const frame = document.createElement('iframe');
      frame.id = 'cutPlayerFrame';
      frame.src = 'cut-player.html?embedded=1&rev=202612311200' + (purePlayback ? '&pure=1' : '');
      // 先隐藏 iframe：ack 前覆盖层只露深色底，避免模块加载/模式切换瞬间闪出编辑界面。
      frame.style.cssText = 'flex:1;width:100%;border:none;background:#0f172a;visibility:hidden;opacity:0;';
      frame.addEventListener('load', () => {
        // load 事件 = cut-player 模块已执行完毕，其 message 监听已挂载；
        // 仍以 ready 消息为准（见 _flushCutPlayerQueue），此处作为兜底刷新标记。
        this._cutPlayerReady = true;
        this._flushCutPlayerQueue();
      });

      overlay.appendChild(frame);
      // 20261231：黑屏等待阶段的假进度条，只在 iframe 被门闩隐藏（场景合成/加载）期间显示，回执后移除。
      const synthLoading = document.createElement('div');
      synthLoading.id = 'cutPlayerSynthLoading';
      synthLoading.className = 'cut-player-synth-loading';
      synthLoading.setAttribute('role', 'status');
      synthLoading.setAttribute('aria-live', 'polite');
      synthLoading.innerHTML = '<div class="cp-synth-card"><div class="cp-synth-title">场景合成中</div><div class="cp-synth-bar"><div class="cp-synth-fill"></div></div><div class="cp-synth-sub">正在布置场景、角色与镜头…</div></div>';
      overlay.appendChild(synthLoading);
      document.body.appendChild(overlay);
      this._cutPlayerOverlay = overlay;
      this._cutPlayerFrame = frame;
    }

    // 防闪门闩：首次显示或目标模式与 iframe 当前已显示模式不一致时，先隐藏 iframe 并等 ack 再显示。
    const frameEl = this._cutPlayerFrame;
    const needRevealGate = !this._cutPlayerFrameRevealed || this._cutPlayerFramePure !== purePlayback;
    if (needRevealGate && frameEl) {
      this._cutPlayerAwaitingReveal = true;
      frameEl.style.visibility = 'hidden';
      frameEl.style.opacity = '0';
    }
    const synthLoadingEl = this._cutPlayerOverlay && this._cutPlayerOverlay.querySelector('#cutPlayerSynthLoading');
    if (synthLoadingEl) {
      synthLoadingEl.style.display = needRevealGate ? 'flex' : 'none';
      if (needRevealGate) {
        const fill = synthLoadingEl.querySelector('.cp-synth-fill');
        if (fill) {
          fill.style.animation = 'none';
          void fill.offsetWidth;
          fill.style.animation = '';
        }
      }
    }
    this._cutPlayerOverlay.style.display = 'flex';
    if (btn) {
      // 保存原始 innerHTML，加载态只改文本、复位时还原（generateBtn 含 span 图标，不能直接 textContent）
      this._cutPlayerTriggerBtnOriginal = btn.innerHTML;
      btn.innerHTML = '⏳ 加载中…';
      btn.disabled = true;
      btn.classList.add('loading');
    }

    // 入队本次宏，等 ready 后投递（若已 ready，立即投递）
    // ★ 第88轮真机补正：新一局播放前清空父页 realm 的回喂记录（防上一局残留串入本次重算）。
    resetExecutedLookHeights();
    // 20261231 入口分流：场景配置只叠加在本次投递文本上，不回写窗口3；非场景入口完全不叠加。
    // 同时记录原宏 [场景] 的 studio/weather 原值，用于把剪辑台回写文本里的临时叠加还原掉。
    if (applySceneConfig) {
      try {
        const rawScene = (String(text).match(/\[场景\]([^\[]*)/) || [])[1] || '';
        const studioMatch = rawScene.match(/^\s*studio\s*=\s*([^\n]*)$/m);
        const weatherMatch = rawScene.match(/^\s*weather\s*=\s*([^\n]*)$/m);
        this._cutPlayerSceneOverlay = {
          active: true,
          studio: studioMatch ? studioMatch[1].trim() : '',
          weather: weatherMatch ? weatherMatch[1].trim() : '',
        };
        text = this._applySceneConfigToText(text);
      } catch (e) {
        this._cutPlayerSceneOverlay = null;
        console.warn('[AnimationEngine] 场景配置叠加失败（原样投递）:', e && e.message);
      }
    } else {
      this._cutPlayerSceneOverlay = null;
    }
    this._cutPlayerPending = text;
    this._cutPlayerPendingProjectDocument = projectDocument;
    this._cutPlayerPendingCombatRelations = pendingCombatRelations;
    this._flushCutPlayerQueue();

    // 点击→ack 超时兜底：加载失败 / 未回执都不能静默
    if (this._cutPlayerWatchdog) clearTimeout(this._cutPlayerWatchdog);
    this._cutPlayerWatchdog = setTimeout(() => {
      this._cutPlayerPending = null;
      this._cutPlayerPendingProjectDocument = null;
      this._cutPlayerPendingCombatRelations = null;
      this._resetPlayBtn();
      const loadingEl = this._cutPlayerOverlay && this._cutPlayerOverlay.querySelector('#cutPlayerSynthLoading');
      if (loadingEl) loadingEl.style.display = 'none';
      alert('播放器未能确认接收宏语言（加载超时或未回执）。\n请确认 cut-player.html 服务正常（localhost:5010）后重试。');
    }, 30000);
  }

  /** 若 cut-player 已就绪且有待投递宏，则发送 */
  _flushCutPlayerQueue() {
    if (!this._cutPlayerReady || !this._cutPlayerPending) return;
    const frame = this._cutPlayerFrame;
    if (!frame || !frame.contentWindow) return;
    const text = this._cutPlayerPending;
    const projectDocument = this._cutPlayerPendingProjectDocument;
    const pendingRelations = this._cutPlayerPendingCombatRelations;
    // WP39-A1：区分 null（未声明，允许播放器 autoBind 兜底）与 []（显式声明为空，必须透传）。
    const combatRelations = Array.isArray(pendingRelations) ? pendingRelations : null;
    this._cutPlayerPending = null;
    this._cutPlayerPendingProjectDocument = null;
    this._cutPlayerPendingCombatRelations = null;
    const { message } = buildCutPlayerImportMessage({
      text,
      projectDocument,
      combatRelations,
      play: true,
      defaultSkin: this._skinName,
      origin: window.location.origin,
    });
    // 保留旧消息字面结构与显式 text 字段：旧接收端和投递管线判据都以宏文本为兼容真源。
    const macroDocState = this._macroDocument?.getState?.() || null;
    frame.contentWindow.postMessage(
      {
        type: 'cut-player:import-macro',
        text,
        projectDocument: message.projectDocument,
        ...(Array.isArray(message.combatRelations) ? { combatRelations: message.combatRelations } : {}),
        play: true,
        purePlayback: this._cutPlayerPurePlayback === true,
        defaultSkin: this._skinName,
        ...(this._currentPresetId ? { presetId: this._currentPresetId } : {}),
        ...(macroDocState ? { macroRevision: macroDocState.revision, macroFingerprint: macroDocState.fingerprint } : {}),
      },
      window.location.origin
    );
  }

  /** 处理 cut-player 的导入回执 */
  _onCutPlayerAck(d) {
    if (this._cutPlayerWatchdog) { clearTimeout(this._cutPlayerWatchdog); this._cutPlayerWatchdog = null; }
    this._cutPlayerPending = null;
    this._cutPlayerPendingProjectDocument = null;
    this._cutPlayerPendingCombatRelations = null;
    this._resetPlayBtn();
    // 子页面已在回执前同步切换好 pure-playback 类并完成导入；此时再显示 iframe，画面直接是目标模式。
    const actualPure = (typeof d.purePlayback === 'boolean') ? d.purePlayback : (this._cutPlayerPurePlayback === true);
    if (this._cutPlayerAwaitingReveal && this._cutPlayerFrame) {
      this._cutPlayerFrame.style.visibility = 'visible';
      this._cutPlayerFrame.style.opacity = '1';
      this._cutPlayerFrameRevealed = true;
      this._cutPlayerFramePure = actualPure;
      this._cutPlayerAwaitingReveal = false;
      // 进入正常播放：假进度条在同一帧隐藏，此后不再出现。
      const loadingEl = this._cutPlayerOverlay && this._cutPlayerOverlay.querySelector('#cutPlayerSynthLoading');
      if (loadingEl) loadingEl.style.display = 'none';
    }
    if (!d.ok) {
      alert('播放器导入宏语言失败：' + (d.error || '未知错误'));
      return;
    }
    console.log('[AnimationEngine] 宏语言已投递到剪映式播放器（轨道数 ' + d.trackCount + '）');
    if (Array.isArray(d.warnings) && d.warnings.length) _reportCutPlayerWarnings(d.warnings);   // 【L4/L19】播放器解析告警回传
  }

  /** 播放按钮复位（还原触发按钮的原始 innerHTML，而非硬编码文本） */
  _resetPlayBtn() {
    const btn = this._cutPlayerTriggerBtn || document.getElementById('playMacroBtn');
    if (btn) {
      if (this._cutPlayerTriggerBtnOriginal) btn.innerHTML = this._cutPlayerTriggerBtnOriginal;
      else btn.textContent = '🎬 播放';
      btn.disabled = false;
      btn.classList.remove('loading');
    }
    this._cutPlayerTriggerBtn = null;
    this._cutPlayerTriggerBtnOriginal = null;
  }

  /** 浮动面板拖拽 / 关闭 / 收起初始化 */
  _initFloatingPanels() {
    ['reasoningPanel', 'apiSettingsPanel'].forEach(id => {
      const panel = document.getElementById(id);
      if (!panel) return;
      // ★ 第93轮：类名对不上是死按钮的根因。index.html 写 .floating-panel-header /
      //   .floating-panel-close，这里原来查 .floating-header / .floating-close ⇒ 查不到就 return，
      //   拖拽与关闭一条都没绑上。实测 #reasoningPanelClose 监听器 0 个，
      //   而 API 面板另有 id 直绑所以能关。两种类名都认，避免再靠命名巧合。
      const header = panel.querySelector('.floating-panel-header, .floating-header');
      if (!header) return;
      let dragging = false, ox = 0, oy = 0;
      header.addEventListener('mousedown', e => {
        // 按钮上按下不启动拖拽：拖拽期间浏览器可能不派发 click（R17 同型）
        if (e.target.closest('button')) return;
        dragging = true;
        ox = e.clientX - (parseInt(panel.style.left) || panel.offsetLeft);
        oy = e.clientY - (parseInt(panel.style.top) || panel.offsetTop);
        e.preventDefault();
      });
      document.addEventListener('mousemove', e => {
        if (!dragging) return;
        panel.style.left = (e.clientX - ox) + 'px';
        panel.style.top = (e.clientY - oy) + 'px';
      });
      document.addEventListener('mouseup', () => { dragging = false; });
      // 关闭按钮：整块隐藏
      const closeBtn = panel.querySelector('.floating-panel-close, .floating-close');
      if (closeBtn) closeBtn.addEventListener('click', () => {
        if (panel.id === 'reasoningPanel') this._cancelReasoningCountdown(panel);
        panel.style.display = 'none';
      });
      // 收起按钮：只隐藏正文，保留标题条，面板高度退到一行
      const collapseBtn = panel.querySelector('.floating-panel-collapse, .floating-collapse');
      if (collapseBtn) {
        const syncCollapseBtn = () => {
          const collapsed = panel.classList.contains('collapsed');
          collapseBtn.textContent = collapsed ? '▸' : '▾';
          collapseBtn.title = collapsed ? '展开' : '收起';
          collapseBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        };
        collapseBtn.addEventListener('click', () => {
          panel.classList.toggle('collapsed');
          syncCollapseBtn();
        });
        syncCollapseBtn();
      }
    });
  }

  /** API 设置面板初始化 */
  _initAPISettings() {
    const settingsBtn = document.getElementById('apiSettingsBtn');
    const panel = document.getElementById('apiSettingsPanel');
    if (!settingsBtn || !panel) return;
    try {
      localStorage.removeItem('studio_api_config_display');
      localStorage.removeItem('studio_api_config');
      const legacy = JSON.parse(localStorage.getItem('voxel_llm_config') || 'null');
      if (legacy && typeof legacy === 'object') {
        delete legacy.apiKey; delete legacy.endpoint; delete legacy.model;
        if (Object.keys(legacy).length) localStorage.setItem('voxel_llm_config', JSON.stringify(legacy));
        else localStorage.removeItem('voxel_llm_config');
      }
    } catch (_) { /* ignore */ }
    settingsBtn.addEventListener('click', () => {
      const vis = panel.style.display !== 'none';
      panel.style.display = vis ? 'none' : 'block';
      if (!vis) this._loadAPISettings();
    });
    // 关闭按钮统一由 _initFloatingPanels 绑定（第93轮合并，避免同一按钮两条监听）

    // 温度滑块实时显示
    const tempSlider = document.getElementById('llmTempSlider');
    const tempVal = document.getElementById('tempValue');
    if (tempSlider && tempVal) {
      tempSlider.addEventListener('input', () => { tempVal.textContent = tempSlider.value; });
    }

    // 保存按钮：保存到后端统一配置并实际测试连接
    const saveBtn = document.getElementById('apiSaveBtn');
    const collectForm = () => ({
      model: document.getElementById('llmModelSelect')?.value?.trim() || '',
      temperature: parseFloat(document.getElementById('llmTempSlider')?.value) || 0.3,
      apiKey: document.getElementById('apiKeyInput')?.value?.trim() || '',
      endpoint: document.getElementById('apiEndpointInput')?.value?.trim() || '',
    });
    const setBadge = (text, cls) => {
      const badge = document.getElementById('apiStatusBadge');
      if (!badge) return;
      badge.textContent = text;
      badge.className = 'api-status ' + cls;
    };
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      const cfg = collectForm();
      setBadge('保存中...', 'checking');
      try {
        const resp = await fetch('/api/llm-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cfg),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) {
          setBadge('保存失败: ' + (data.error || ('HTTP ' + resp.status)), 'error');
          return;
        }
        const saved = data.config || data;
        // 保存后同步刷新配置状态提示
        this._lastAPISettingsData = saved;
        this._renderAPISettingsSourceHint();
        if (saved.model) document.getElementById('llmModelSelect').value = saved.model;
        if (saved.endpoint) document.getElementById('apiEndpointInput').value = saved.endpoint;
        // 清理旧的明文 localStorage Key（配置真源在后端）
        try {
          const legacy = JSON.parse(localStorage.getItem('voxel_llm_config') || '{}') || {};
          delete legacy.apiKey;
          localStorage.setItem('voxel_llm_config', JSON.stringify(legacy));
        } catch (_) { /* ignore */ }
        setBadge('已保存，正在测试连接...', 'checking');
        const test = await this._testAPIConnection(cfg);
        if (test.ok) {
          setBadge(`连接成功 ✓ (${test.latencyMs != null ? test.latencyMs + 'ms' : 'ok'})`, 'ok');
          if (!saved.hidden) console.log('[api-config] 实际发送 model=' + (test.model || saved.model) + ' endpoint=' + (test.endpoint || saved.endpoint));
        } else {
          setBadge('连接失败: ' + (test.message || test.error || '未知错误'), 'error');
          if (!saved.hidden) console.warn('[api-config] 连接测试失败 model=' + (test.model || saved.model) + ' endpoint=' + (test.endpoint || saved.endpoint) + ' status=' + (test.statusCode || 'n/a') + ' error=' + (test.error || test.message || ''));
        }
      } catch (e) {
        setBadge('保存失败: ' + e.message, 'error');
      }
    });
    const testBtn = document.getElementById('apiTestBtn');
    if (testBtn) testBtn.addEventListener('click', async () => {
      const cfg = collectForm();
      setBadge('测试中...', 'checking');
      const test = await this._testAPIConnection(cfg);
      if (test.ok) {
        setBadge(`连接成功 ✓ (${test.latencyMs != null ? test.latencyMs + 'ms' : 'ok'})`, 'ok');
      } else {
        setBadge('连接失败: ' + (test.message || test.error || '未知错误'), 'error');
      }
    });
    const streamBtn = document.getElementById('apiStreamTestBtn');
    if (streamBtn) streamBtn.addEventListener('click', () => this._runAPIStreamTest());
    const stopBtn = document.getElementById('apiStopBtn');
    if (stopBtn) stopBtn.addEventListener('click', () => {
      if (this._apiAbort) {
        this._apiAbort.abort();
        this._apiMonitorSetPhase('已请求停止（终止在途请求）');
      }
    });
  }

  /** 调用后端统一连接测试；返回真实模型/URL/错误 */
  async _testAPIConnection(cfg = {}) {
    const payload = {};
    if (cfg.apiKey) payload.apiKey = cfg.apiKey;
    if (cfg.endpoint) payload.endpoint = cfg.endpoint;
    if (cfg.model) payload.model = cfg.model;
    try {
      const resp = await fetch('/api/llm-config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) return { ok: false, error: data.error || ('HTTP ' + resp.status), message: data.error || data.message || ('HTTP ' + resp.status), statusCode: resp.status, model: payload.model, endpoint: payload.endpoint };
      const message = data.message || data.error || (data.ok ? '连接成功' : '连接失败');
      return { ...data, ok: !!data.ok, message, error: data.ok ? '' : (data.error || message), model: data.model || payload.model, endpoint: data.endpoint || payload.endpoint };
    } catch (e) {
      return { ok: false, error: e.message, message: e.message, model: payload.model, endpoint: payload.endpoint };
    }
  }

  _apiMonitorReset() {
    const phase = document.getElementById('apiMonitorPhase');
    const content = document.getElementById('apiMonitorContent');
    const reasoning = document.getElementById('apiMonitorReasoning');
    const err = document.getElementById('apiMonitorError');
    if (phase) phase.textContent = '等待首包 → 连接中...';
    if (content) content.textContent = '';
    if (reasoning) { reasoning.textContent = ''; reasoning.style.display = 'none'; delete reasoning.dataset.raw; }
    if (err) { err.textContent = ''; err.style.display = 'none'; }
  }

  _apiMonitorSetPhase(text) {
    const phase = document.getElementById('apiMonitorPhase');
    if (phase) phase.textContent = text;
  }

  _apiMonitorAppend(kind, text) {
    if (!text) return;
    if (kind === 'reasoning') {
      const el = document.getElementById('apiMonitorReasoning');
      if (el) {
        el.style.display = 'block';
        el.textContent = '【推理内容 · 只用于显示，不参与识别】\n' + ((el.dataset.raw || '') + text);
        el.dataset.raw = (el.dataset.raw || '') + text;
      }
    } else {
      const el = document.getElementById('apiMonitorContent');
      if (el) el.textContent += text;
    }
  }

  _apiMonitorError(message) {
    const err = document.getElementById('apiMonitorError');
    if (err) { err.style.display = 'block'; err.textContent = '失败原因: ' + message; }
  }

  /** 流式测试：POST /api/llm/stream，实时更新监控面板 */
  async _runAPIStreamTest() {
    const cfg = {
      model: document.getElementById('llmModelSelect')?.value?.trim() || undefined,
      endpoint: document.getElementById('apiEndpointInput')?.value?.trim() || undefined,
      apiKey: document.getElementById('apiKeyInput')?.value?.trim() || undefined,
    };
    const prompt = '请用一句话回答：1+1等于几？';
    this._apiMonitorReset();
    const stopBtn = document.getElementById('apiStopBtn');
    if (stopBtn) stopBtn.disabled = false;
    if (this._apiAbort) { try { this._apiAbort.abort(); } catch (_) {} }
    this._apiAbort = new AbortController();
    let reasoningChars = 0;
    let contentChars = 0;
    let phaseSet = false;
    try {
      const resp = await fetch('/api/llm/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, ...cfg }),
        signal: this._apiAbort.signal,
      });
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        let msg = 'HTTP ' + resp.status;
        try { const j = JSON.parse(t); msg = j.error || j.message || msg; } catch (_) { if (t) msg += ': ' + t.slice(0, 200); }
        this._apiMonitorSetPhase('失败');
        this._apiMonitorError(msg);
        console.warn('[api-stream] http error status=' + resp.status + ' message=' + msg);
        return;
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      const handleLine = (line) => {
        if (!line.startsWith('data:')) return;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') return;
        let evt;
        try { evt = JSON.parse(raw); } catch (_) { return; }
        if (evt.type === 'meta') {
          if (evt.hidden) {
            this._apiMonitorSetPhase('等待首包...');
          } else {
            console.log('[api-stream] 实际发送 model=' + evt.model + ' endpoint=' + evt.endpoint + ' source=' + evt.source);
            this._apiMonitorSetPhase('等待首包...' + (evt.model ? ' (model=' + evt.model + ')' : ''));
          }
        } else if (evt.type === 'phase') {
          const p = evt.phase || '';
          if (p === 'waiting' || p === 'waiting_first') this._apiMonitorSetPhase('等待首包...');
          else if (p === 'thinking' || p === 'reasoning') this._apiMonitorSetPhase('思考中... ' + (evt.reasoningChars ?? reasoningChars) + ' 字');
          else if (p === 'generating' || p === 'content' || p === 'streaming') this._apiMonitorSetPhase('正在生成... ' + (evt.contentChars ?? contentChars) + ' 字');
          else if (p === 'done') this._apiMonitorSetPhase('完成 ✓ 正文 ' + (evt.contentChars ?? contentChars) + ' 字' + ((evt.reasoningChars ?? reasoningChars) ? '，推理 ' + (evt.reasoningChars ?? reasoningChars) + ' 字' : ''));
          phaseSet = true;
        } else if (evt.type === 'reasoning') {
          const delta = evt.delta || evt.content || '';
          reasoningChars += delta.length;
          this._apiMonitorAppend('reasoning', delta);
          if (!contentChars) this._apiMonitorSetPhase('思考中... ' + reasoningChars + ' 字');
        } else if (evt.type === 'delta') {
          const delta = evt.delta || evt.content || '';
          contentChars += delta.length;
          this._apiMonitorAppend('content', delta);
          this._apiMonitorSetPhase('正在生成... ' + contentChars + ' 字');
        } else if (evt.type === 'done') {
          this._apiMonitorSetPhase('完成 ✓ 正文 ' + (evt.contentChars ?? contentChars) + ' 字' + ((evt.reasoningChars ?? reasoningChars) ? '，推理 ' + (evt.reasoningChars ?? reasoningChars) + ' 字' : ''));
          phaseSet = true;
        } else if (evt.type === 'error') {
          this._apiMonitorSetPhase('失败');
          let msg = evt.message || evt.error || '未知错误';
          if (evt.statusCode) msg = 'HTTP ' + evt.statusCode + ' · ' + msg;
          if (evt.reasoningChars) msg += '（已收到推理 ' + evt.reasoningChars + ' 字）';
          if (evt.finishReason) msg += ' finish_reason=' + evt.finishReason;
          this._apiMonitorError(msg);
          if (evt.partialReasoning) this._apiMonitorAppend('reasoning', evt.partialReasoning);
          if (evt.partialContent) this._apiMonitorAppend('content', evt.partialContent);
          console.warn('[api-stream] error message=' + (evt.message || evt.error) + ' code=' + (evt.code || '') + ' status=' + (evt.statusCode || ''));
          phaseSet = true;
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          handleLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleLine(buffer.trim());
      if (!phaseSet) this._apiMonitorSetPhase(contentChars || reasoningChars ? '完成' : '连接已结束（未收到正文）');
    } catch (e) {
      if (e && e.name === 'AbortError') {
        this._apiMonitorSetPhase('已停止（请求已中止）');
      } else {
        this._apiMonitorSetPhase('失败');
        this._apiMonitorError(e.message || String(e));
        console.warn('[api-stream] fetch error: ' + (e.message || e));
      }
    } finally {
      if (stopBtn) stopBtn.disabled = true;
      this._apiAbort = null;
    }
  }

  /** 从后端统一真源加载 API 设置 */
  async _loadAPISettings() {
    try {
      let data = null;
      try {
        const resp = await fetch('/api/llm-config');
        if (resp.ok) {
          const json = await resp.json();
          data = json.config || json;
        }
      } catch (_) { /* fallback */ }
      if (!data) {
        const resp = await fetch('/api/settings');
        data = await resp.json();
      }
      const hidden = !!data.hidden;
      const isEn = !!(window.WBI18n && window.WBI18n.getLang && window.WBI18n.getLang() === 'en');
      const modelInput = document.getElementById('llmModelSelect');
      const endpointInput = document.getElementById('apiEndpointInput');
      const keyInput = document.getElementById('apiKeyInput');
      const tempSlider = document.getElementById('llmTempSlider');
      const tempVal = document.getElementById('tempValue');
      const saveBtn = document.getElementById('apiSaveBtn');
      if (hidden) {
        try {
          localStorage.removeItem('studio_api_config_display');
          localStorage.removeItem('studio_api_config');
          const legacy = JSON.parse(localStorage.getItem('voxel_llm_config') || 'null');
          if (legacy && typeof legacy === 'object') {
            delete legacy.apiKey; delete legacy.endpoint; delete legacy.model;
            if (Object.keys(legacy).length) localStorage.setItem('voxel_llm_config', JSON.stringify(legacy));
            else localStorage.removeItem('voxel_llm_config');
          }
        } catch (_) { /* ignore */ }
        if (modelInput) { modelInput.value = ''; modelInput.disabled = true; modelInput.placeholder = isEn ? 'Hidden' : '已隐藏'; }
        if (endpointInput) { endpointInput.value = ''; endpointInput.disabled = true; endpointInput.placeholder = '—'; }
        if (keyInput) { keyInput.value = ''; keyInput.disabled = true; keyInput.placeholder = isEn ? 'Configured (hidden)' : '已配置（已隐藏）'; }
        if (tempSlider) tempSlider.disabled = true;
        if (saveBtn) saveBtn.disabled = true;
      } else {
        if (modelInput) {
          modelInput.disabled = false;
          if (modelInput.placeholder === '已隐藏' || modelInput.placeholder === 'Hidden') modelInput.placeholder = '从后端配置读取模型名';
          if (data.model) modelInput.value = data.model;
        }
        if (endpointInput) {
          endpointInput.disabled = false;
          if (endpointInput.placeholder === '—') endpointInput.placeholder = 'https://.../v1/chat/completions';
          if (data.endpoint) endpointInput.value = data.endpoint;
        }
        if (tempSlider) {
          tempSlider.disabled = false;
          if (data.temperature != null) { tempSlider.value = data.temperature; if (tempVal) tempVal.textContent = data.temperature; }
        }
        if (keyInput) {
          keyInput.disabled = false;
          const configured = data.apiKeyConfigured || (data.apiKey && String(data.apiKey).includes('已配置'));
          keyInput.value = '';
          keyInput.placeholder = configured ? '已配置（留空保持不变）' : '请输入 API Key';
        }
        if (saveBtn) saveBtn.disabled = false;
        const badge = document.getElementById('apiStatusBadge');
        if (badge) {
          const ready = data.apiKeyConfigured || (data.apiKey && String(data.apiKey).includes('已配置'));
          badge.textContent = ready ? 'LLM 已配置（' + (data.model || '') + '）' : 'LLM 未配置';
          badge.className = 'api-status ' + (ready ? 'ok' : 'error');
        }
      }
      this._lastAPISettingsData = data;
      this._renderAPISettingsSourceHint();
      if (!this._apiSourceI18nBound) {
        this._apiSourceI18nBound = true;
        window.addEventListener('wb:i18n:change', () => this._renderAPISettingsSourceHint());
      }
    } catch (e) {
      console.warn('加载API设置失败', e);
    }
  }

  _renderAPISettingsSourceHint() {
    const data = this._lastAPISettingsData;
    if (!data) return;
    const sourceHint = document.getElementById('apiConfigSourceHint');
    const isEn = !!(window.WBI18n && window.WBI18n.getLang && window.WBI18n.getLang() === 'en');
    const ready = !!(data.apiKeyConfigured || (data.apiKey && String(data.apiKey).includes('已配置')));
    const badge = document.getElementById('apiStatusBadge');
    if (data.hidden) {
      if (badge) {
        badge.textContent = isEn ? 'LLM Configured' : 'LLM 已配置';
        badge.className = 'api-status ' + (ready ? 'ok' : 'error');
      }
      const modelInput = document.getElementById('llmModelSelect');
      if (modelInput) modelInput.placeholder = isEn ? 'Hidden' : '已隐藏';
      const keyInput = document.getElementById('apiKeyInput');
      if (keyInput) keyInput.placeholder = ready
        ? (isEn ? 'Configured (hidden)' : '已配置（已隐藏）')
        : (isEn ? 'Not configured' : '未配置');
      if (sourceHint) { sourceHint.textContent = ''; sourceHint.style.display = 'none'; }
      return;
    }
    if (sourceHint) sourceHint.style.display = '';
    if (badge) {
      badge.textContent = isEn
        ? (ready ? 'LLM Configured (' + (data.model || '') + ')' : 'LLM Not Configured')
        : (ready ? 'LLM 已配置（' + (data.model || '') + '）' : 'LLM 未配置');
      badge.className = 'api-status ' + (ready ? 'ok' : 'error');
    }
    const keyInput = document.getElementById('apiKeyInput');
    if (keyInput) {
      keyInput.placeholder = ready
        ? (isEn ? 'Configured (leave blank to keep unchanged)' : '已配置（留空保持不变）')
        : (isEn ? 'Enter API Key' : '请输入 API Key');
    }
    if (!sourceHint) return;
    const srcMap = isEn
      ? { interface: 'Interface input', persisted: 'Saved config', backup: 'Backup config', env: 'Env var', default: 'Default' }
      : { interface: '界面输入', persisted: '已持久化配置', backup: '备份配置', env: '环境变量', default: '默认值' };
    const fieldSrc = data.fieldSources || {};
    const parts = ['model', 'endpoint', 'apiKey'].map(k => k + '=' + (srcMap[fieldSrc[k]] || fieldSrc[k] || data.source || (isEn ? 'Unknown' : '未知')));
    sourceHint.textContent = (isEn ? 'Active sources: ' : '当前配置来源：') + parts.join(' · ');
  }

  /** 兼容旧调用：只读非敏感展示配置（配置真源在后端，不再存明文 Key） */
  _loadLLMConfig() {
    try {
      const cfg = JSON.parse(localStorage.getItem('voxel_llm_config')) || {};
      delete cfg.apiKey;
      return cfg;
    } catch { return {}; }
  }

  /** 天气/时间下拉框联动（HTML 实际 id 为 timeOfDaySelect，无 apply 按钮，改动即生效） */
  _initWeatherSelects() {
    const timeSelect = document.getElementById('timeOfDaySelect');
    const weatherSelect = document.getElementById('weatherSelect');
    if (!timeSelect || !weatherSelect) return;

    const applyOverride = () => {
      const timeVal = timeSelect.value;
      const weatherVal = weatherSelect.value;
      if (!this.currentMacro) return;
      if (!this.currentMacro.scene) this.currentMacro.scene = { type: 'plains' };
      // 空选项表示回到默认：清除覆盖字段
      if (timeVal) this.currentMacro.scene.time = timeVal; else delete this.currentMacro.scene.time;
      if (weatherVal) this.currentMacro.scene.weather = weatherVal; else delete this.currentMacro.scene.weather;
      // 重新生成当前场景以套用新的时间氛围/天气（_generateScene 内部同时更新 sceneLabel）
      this._generateScene(this.currentMacro.scene.type || 'plains', this.currentMacro.scene);
    };

    timeSelect.addEventListener('change', applyOverride);
    weatherSelect.addEventListener('change', applyOverride);
  }

  /** 从宏场景参数同步天气/时间下拉框 */
  _syncWeatherSelects(sceneParams) {
    const timeSelect = document.getElementById('timeOfDaySelect');
    const weatherSelect = document.getElementById('weatherSelect');
    const panelWeather = document.getElementById('sceneWeatherChecks');
    if (timeSelect) timeSelect.value = sceneParams?.time || '';
    if (weatherSelect) weatherSelect.value = sceneParams?.weather || '';
    if (panelWeather) this._renderStudioScenePanel();
  }

  /**
   * 预填三个窗口的理想示例
   */
  _prefillExamples() {
    const story = document.getElementById('storyInput');
    const storyboard = document.getElementById('storyboardInput');
    const macroInput = document.getElementById('macroInput');

    if (story && !story.value) {
      story.value = defaultScenePreset.story;
    }
    if (storyboard && !storyboard.value) {
      storyboard.value = defaultScenePreset.storyboard;
    }
    if (macroInput && !macroInput.value) {
      this._syncMacroInputText(defaultScenePreset.macro);
    }
  }

  /**
   * 三窗口互转（第26轮流向核对后口径：正向 story→storyboard→macro，逆向 macro→storyboard→剧本项）
   * 1→2: 故事→分镜（分镜窗口更新）
   * 1→3: 故事→宏语言（跨级，intermediate 回填分镜窗口）
   * 2→1: 分镜→剧本项（写剧本折叠页槽，storyInput 不动；旧键 storyboard_to_story 并存不指向）
   * 2→3: 分镜→宏语言
   * 3→2: 宏语言→分镜（分镜窗口更新）
   * 3→1: 宏语言→故事（散文体 macro_to_story，第71轮起；intermediate 回填分镜窗口；工程台账 macro_to_script 留旁路）
   */
  async _convertWindow(from, to) {
    console.log(`[AnimationEngine] 转换: 窗口${from} → 窗口${to}`);

    // 窗口编号 → 类型字符串（引擎统一入口）
    const WINDOW_TO_TYPE = { 1: 'story', 2: 'storyboard', 3: 'macro' };
    const fromType = WINDOW_TO_TYPE[from];
    const toType = WINDOW_TO_TYPE[to];
    const WINDOW_ELEMENT = { 1: 'storyInput', 2: 'storyboardInput', 3: 'macroInput' };

    if (!fromType || !toType) {
      console.warn('[AnimationEngine] 无效转换方向:', from, to);
      return;
    }

    const sourceEl = document.getElementById(WINDOW_ELEMENT[from]);
    const targetEl = document.getElementById(WINDOW_ELEMENT[to]);
    if (!sourceEl || !targetEl) return;

    const input = sourceEl.value;
    this._setConverting(true);

    let output = '';
    let reasoning = null;
    let cliError = null; // 「分镜→宏」走 CLI lint 门禁失败时的错误明细（非静默）
    let intermediate = ''; // 跨级转换（story↔macro）的中间分镜，用于回填窗口2
    // ★ 第99轮 W3 修正：result 是 try 块内 const，块外引用会抛 ReferenceError；
    //   降级标记显式提为块外变量，供写入窗口2 后设置持久告警条。
    let lastDegraded = false;
    let lastDegradedReason = '';
    let lastFailedStage = null;
    let lastRepairRounds = null;
    // WP21-W10-4：最近一次转换结果的显式攻守事实/关系提案（随宏导入投递给播放器）
    let lastCombatRelations = [];
    let lastCombatFacts = null;
    let lastCombatWarnings = [];

    try {
      // ★ 第210轮·转换节点算法外置：6 条路径统一经 registry 路由，
      //   按模式标记（local/api）调用对应算法文件，不再在页面内散落分支。
      //   registry.convert 为 async（api 路径需 fetch 后端 LLM），此处必须 await。
      // ★ W8-S S3（17 §4.5 §8）：to=1（逆向到剧本折叠页）两条路径——
      //   2→1 散文体 storyboard_to_story（P2-2）；3→1 散文体 macro_to_story（第71轮对称补全）。
      //   工程键 storyboard_to_script / macro_to_script 保留注册表旁路不删。
      // ★ P2-2（§P2-2 第3步）：2→1 倒推改产散文体文学剧本，路由到 storyboard_to_story。
      //   工程台账格式（每镜头四类行 + ▲●■ 帧位标注）storyboard_to_script.js 保留作旁路不删。
      // ★ 第71轮（P2-2 对称补全）：3→1 同步改产散文体 macro_to_story——12 算法的 6 个方向
      //   从此全部有页面入口（此前 3→1 指向工程台账 macro_to_script，macro_to_story 只能
      //   经 registry/端点到达，页面点不到）。工程台账键 macro_to_script 保留注册表旁路不删
      //   （17 §8：删键会连带红判据 P-text-entry 第 8 条键集断言）。
      let key = `${fromType}_to_${toType}`;
      // WP33：转换期间创建专属 AbortController（Esc 可取消），取消或断网取消绝不写入本地伪造降级产物。
      const convAc = new AbortController();
      this._convertAbort = convAc;
      const onEscCancel = (ev) => {
        if (ev && ev.key === 'Escape' && this._convertAbort === convAc) { try { convAc.abort(); } catch (_) {} }
      };
      if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', onEscCancel);
      const cleanupConvSignal = () => {
        if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('keydown', onEscCancel);
        if (this._convertAbort === convAc) this._convertAbort = null;
      };
      this._lastConvCleanup = cleanupConvSignal;
      let convOpts = { signal: convAc.signal };
      // 中英文算法语言状态透传：勾选 English 时 local 走平行英文算法、API 走英文引导与对照桥。
      convOpts.lang = (typeof window !== 'undefined' && window.WBI18n
        && typeof window.WBI18n.getLang === 'function' && window.WBI18n.getLang() === 'en') ? 'en' : 'zh';
      if (to === 1 && from !== 1) {
        key = from === 2 ? 'storyboard_to_story' : 'macro_to_story';
        const macroInputElForConv = document.getElementById('macroInput');
        if (from === 2 && macroInputElForConv && macroInputElForConv.value.trim()) convOpts.factsText = macroInputElForConv.value;
      }
      // WP33：分步 1→2 后若用户未手工修改分镜文本，继续 2→3 时把上次 1→2 的 handoffFacts 结构化事实一并交接；
      // 若分镜文本已被用户编辑则不带旧 handoff（避免拿过期事实去卡新文本）。
      if (from === 2 && to === 3 && this._lastHandoffFacts && this._lastHandoffSource === input) {
        convOpts.handoffFacts = this._lastHandoffFacts;
      }
      const result = await convertViaRegistry(key, input, convOpts);

      if (result.cancelled === true || result.reasoning?.mode === 'cancelled') {
        console.info('[AnimationEngine] 转换已取消（未写入任何降级伪产物）');
        this._renderReasoning(result.reasoning || { mode: 'cancelled', trace: [] });
        this._showConversionGateNotice('已取消本次转换，原窗口内容保持不变。');
        return;
      }

      if ((from === 1 && to === 2) && result.handoffFacts && (result.output || '').trim()) {
        this._lastHandoffFacts = result.handoffFacts;
        this._lastHandoffSource = result.output || '';
      } else if (from === 1 && to === 2 && !result.handoffFacts) {
        this._lastHandoffFacts = null;
        this._lastHandoffSource = null;
      }

      if (!result.ok) {
        // WP21-API-2：API 门禁未过但已产出本地降级产物（degraded:true + 非空 output）——
        //   允许写入并展示阶段诊断；真正的空产物/硬失败仍走 cliError 阻断。
        const degradedWritable = result.degraded === true
          && typeof result.output === 'string' && result.output.trim() !== '';
        if (!degradedWritable) {
          // 门禁未通过 / API 未实现：不静默忽略，不写入空产物，明确提示
          cliError = result.errors;
          output = result.output;
          reasoning = result.reasoning;
        } else {
          output = result.output;
          reasoning = result.reasoning || {};
          intermediate = result.intermediate || '';
          lastDegraded = true;
          lastDegradedReason = result.degradedReason || '';
          lastFailedStage = result.failedStage || null;
          lastRepairRounds = result.repairRounds ?? null;
          lastCombatRelations = Array.isArray(result.combatRelations) ? result.combatRelations : [];
          lastCombatFacts = result.combatFacts || null;
          lastCombatWarnings = Array.isArray(result.combatWarnings) ? result.combatWarnings : [];
          if (reasoning && typeof reasoning === 'object') {
            reasoning.degradedReason = result.degradedReason || reasoning.degradedReason || '';
            reasoning.failedStage = result.failedStage ?? null;
            reasoning.stageError = result.stageError || '';
            reasoning.repairRounds = result.repairRounds ?? null;
          }
        }
      } else {
        output = result.output;
        reasoning = result.reasoning;
        intermediate = result.intermediate || '';
        // ★ 第99轮 W3：降级标记提到块外（供写窗口2 后设置持久告警条）
        lastDegraded = result.degraded === true;
        lastDegradedReason = result.degradedReason || '';
        lastFailedStage = result.failedStage ?? null;
        lastRepairRounds = result.repairRounds ?? null;
        lastCombatRelations = Array.isArray(result.combatRelations) ? result.combatRelations : [];
        lastCombatFacts = result.combatFacts || null;
        lastCombatWarnings = Array.isArray(result.combatWarnings) ? result.combatWarnings : [];
        // 降级标记（LLM 运行时不可用 → 已降级 local）透传到推理面板
        if (result.degraded && reasoning) {
          reasoning.degradedReason = result.degradedReason || reasoning.degradedReason || '';
          reasoning.failedStage = result.failedStage ?? null;
          reasoning.stageError = result.stageError || '';
          reasoning.repairRounds = result.repairRounds ?? null;
        }
      }
    } catch (err) {
      // WP28-4：转换异常必须落到统一 cliError 门禁提示，不再形成未捕获 Promise 静默失败
      cliError = ['转换异常：' + String(err?.message || err)];
      if (!reasoning || typeof reasoning !== 'object') reasoning = { mode: 'error', trace: [], procedure: {} };
    } finally {
      if (this._lastConvCleanup) { try { this._lastConvCleanup(); } catch (_) {} this._lastConvCleanup = null; }
      this._setConverting(false);
    }

    // lint 门禁未通过：不静默忽略，不写入空产物，明确提示用户并展示失败轨迹
    if (cliError) {
      console.error('[AnimationEngine] 转换门禁未通过:\n' + cliError.join('\n'));
      this._renderReasoning(reasoning);
      // WP20-1：阻塞式 alert 会卡住自动化并中断用户操作；改为页面顶部非阻塞错误条。
      this._showConversionGateNotice('转换未通过门禁：\n' + cliError.join('\n'));
      return;
    }

    // S2（W8-S §4.2）：to=1（逆向到剧本项）的产物写剧本折叠页槽，不写 storyInput。
    // storyInput 只保留用户手写文本，只被 1→2 与 1→3 读取。
    // 两条逆向路径（storyboard_to_story 2→1 / macro_to_story 3→1，均散文体）同效。
    if (to === 1) {
      this._writeScriptSlot(output);
    } else if (to === 3 && targetEl?.id === 'macroInput') {
      this._syncMacroInputText(output, { source: 'conversion' });
    } else {
      targetEl.value = output;
    }

    // ★ 第210轮：跨级转换（story↔macro）回填中间分镜到窗口2
    if (intermediate) {
      const sbEl = document.getElementById('storyboardInput');
      if (sbEl) sbEl.value = intermediate;
    }

    // ★ 第99轮 W3：1→2 降级状态持久暴露在窗口2（不随后续 2→3 重绘推理面板而消失）。
    //   写入窗口2（to===2 或跨级中间分镜回填）时按本次结果设置/清除；2→3 不写窗口2，不动告警条。
    const wroteStoryboard = (to === 2) || !!intermediate;
    if (wroteStoryboard) {
      if (lastDegraded) {
        const why = lastDegradedReason || reasoning?.degradedReason || '';
        const stageLabels = {
          stage1: '阶段① 故事→分镜',
          stage2: '阶段② 分镜→宏',
          handoff: '交接断言（covers⊇copyOf）',
        };
        const flow = to === 2 ? '1→2 API' : to === 3 ? '1→3 API' : 'API';
        const stage = stageLabels[lastFailedStage] || '';
        const name = to === 3 ? '本产物' : '本分镜';
        const rounds = Number.isFinite(Number(lastRepairRounds)) && Number(lastRepairRounds) > 0
          ? `，修复轮次 ${Number(lastRepairRounds)}` : '';
        this._setWindow2Notice(`⚠ ${name}为降级产物（${flow}${stage ? ' ' + stage : ''} 未通过校验${rounds}，已降级本地规则引擎）${why ? '：' + why : ''}`);
      } else if (to === 2) {
        this._setWindow2Notice('');
      }
    }

    // WP28-4：宏窗口（2→3 或 1→3）降级持久提示——不随 5s 推理面板或 12s 顶部条自动消失；
    // 下次非降级生成宏或用户手动编辑宏窗口时清除。
    if (to === 3) {
      const macroInputEl = document.getElementById('macroInput');
      this._setMacroDegradedNotice(lastDegraded ? (lastDegradedReason || 'API 未通过校验，已降级本地规则引擎') : '');
      if (macroInputEl && macroInputEl.dataset.wp28NoticeBound !== '1') {
        macroInputEl.dataset.wp28NoticeBound = '1';
        macroInputEl.addEventListener('input', () => this._setMacroDegradedNotice(''));
      }
    }

    // 若目标是宏语言，补充合法性校验提示
    if (to === 3) {
      const validation = validateMacro(output);
      if (validation.errors.length > 0) {
        console.warn('[AnimationEngine] 宏语言验证错误:', validation.errors);
      }
      if (validation.warnings.length > 0) {
        console.warn('[AnimationEngine] 宏语言验证警告:', validation.warnings);
      }
      console.log('[AnimationEngine] 宏语言验证:', validation.valid ? '通过' : '有问题');
    }

    // 展示推理过程（LLM 多轮提问 / CLI 规则引擎 / 确定性对照表），附提示词可追溯
    this._renderReasoning(reasoning);

    // WP21-W10-4：仅当目标是宏语言时记录本次转换的攻守关系提案；用户手改宏后不再命中（由投递端文本比对拦截）。
    if (to === 3) {
      this._lastCombatHandoff = {
        text: String(output || '').trim(),
        relations: lastCombatRelations,
        facts: lastCombatFacts,
        warnings: lastCombatWarnings,
      };
    }

    console.log(`[AnimationEngine] 转换完成（${reasoning?.mode || 'unknown'}）`);
  }

  /**
   * W8-S S3（§4.4）：把截图 seq 注入剧本组装器。
   * 真源 = /api/shot-index 的 sidecar.seq（14 §4.2 三位递增）。网络失败不阻断转换（标注退化为裸符号）。
   *
   * ★ 第28轮：登记表改由 lib/frame-line.mjs 的 buildSeqMap 造，与服务端 buildFrameLine 同一实现。
   *   此前前端按 actionName 建、服务端按 actionType||actionName 建，同一张表两套口径。
   */
  /**
   * ★ 第71轮：_injectShotSeqMap 已删。唯一调用方是旧 3→1 工程台账路径（macro_to_script
   *   消费 seqMap）；该路径退场为注册表旁路后，页面再无人调用，方法成死代码。
   *   散文体两条逆向路径（storyboard_to_story / macro_to_story）都不读 seqMap。
   *   若工程台账线将来回场，从 macro_to_script 的调用方恢复本方法（git 历史可取）。
   *
   * W8-S：把逆向产物写入共用剧本折叠页。
   * 12 个算法（6 转换键 × local/api）共享三个窗口，逆向产物统一写到同一个折叠页。
   * 写入后按 §4.3 框选页视图结构化渲染（镜头分框 + 四类行）。
   */
  _writeScriptSlot(output) {
    const body = document.getElementById('scriptBody');
    if (!body) return;
    if (!output || !String(output).trim()) {
      body.innerHTML = '<span class="script-slot-empty">（空）</span>';
    } else {
      body.innerHTML = this._renderScriptFrames(output);
    }
    // 自动展开折叠页
    const content = document.getElementById('scriptOutputContent');
    if (content && content.style.display === 'none') {
      this._setCollapsibleExpanded('scriptOutputHeader', 'scriptOutputContent', true);
    }
  }

  /**
   * §4.3 框选页视图：以镜头/时段为单元，每单元含场景、机位、人物、台词四类行。
   * 两条渲染路径：
   *   A. 自由文本分镜（「镜头N (start-end)」）→ storyboardTextToIR 切镜头框
   *   B. 宏格式区块头 → blockDataToFacts 时间线按 5 秒切段
   * 无结构时降级为纯文本。
   */
  _renderScriptFrames(text) {
    if (!text || !String(text).trim()) return '';
    const src = String(text);
    const esc = (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inRange = (at, lo, hi) => at != null && at >= lo && at <= hi;

    // 第一段：镜头切分
    let shots = [];
    try {
      const ir = storyboardTextToIR(src);
      shots = (ir.blocks || []).filter(b => b.kind === 'shot');
    } catch (_) {}

    // ★ 路径 S（W8-S S3 产物 = 剧本项格式）：「镜头N」头 + 场景/机位/人物/台词 四类行（§4.3）。
    //   判据：文本里出现任一类型行前缀。此格式是 storyboard_to_script 的输出，
    //   直接按类型行分框渲染，不再二次解析。
    const typedLine = /^(场景|机位|人物|台词)：/m;
    if (typedLine.test(src)) {
      const escS = esc;
      let html = '';
      let open = false;
      const closeFrame = () => { if (open) { html += `</div>`; open = false; } };
      for (const raw of src.split('\n')) {
        const line = raw.replace(/\s+$/, '');
        const head = line.match(/^镜头(\d+)\s*[（(]([\d.]+)-([\d.]+)s?[)）]\s*(?:·\s*(.*))?$/);
        if (head) {
          closeFrame();
          html += `<div class="shot-frame">`;
          html += `<div class="shot-frame-header">镜头${head[1]} (${head[2]}-${head[3]}s)${head[4] ? ' · ' + escS(head[4]) : ''}</div>`;
          open = true;
          continue;
        }
        const typed = line.match(typedLine);
        if (typed && open) {
          html += `<div class="shot-frame-line">${escS(line)}</div>`;
          continue;
        }
        if (line.trim() === '') { closeFrame(); continue; }
        if (open) html += `<div class="shot-frame-line">${escS(line)}</div>`;
      }
      closeFrame();
      if (html) return html;
    }

    // 第二段：单元内事实
    let facts = null;
    try {
      const pr = parseBlocks(src);
      if (pr.ok && pr.blockData) facts = blockDataToFacts(pr.blockData);
    } catch (_) {}

    const renderFactLines = (facts, lo, hi) => {
      const lines = [];
      if (facts.scene && (facts.scene.label || facts.scene.time || facts.scene.atmosphere)) {
        const parts = [facts.scene.label, facts.scene.time, facts.scene.atmosphere].filter(Boolean);
        lines.push(`<div class="shot-frame-line">场景：${esc(parts.join(' · '))}</div>`);
      }
      for (const c of (facts.camera || [])) {
        if (!inRange(c.at, lo, hi)) continue;
        const camParts = [c.distance, c.azimuth, c.elevation, c.rig, c.lens, c.support]
          .filter(v => v != null && v !== '');
        if (camParts.length) lines.push(`<div class="shot-frame-line">机位：${esc(camParts.join('/'))}</div>`);
      }
      for (const t of (facts.timeline || [])) {
        if (t.kind !== 'action' || !inRange(t.at, lo, hi)) continue;
        const attrs = [];
        if (t.intensity != null) attrs.push(`强度${t.intensity}`);
        if (t.duration != null) attrs.push(`持续${t.duration}秒`);
        const attrStr = attrs.length ? `（${attrs.join('/')}）` : '';
        lines.push(`<div class="shot-frame-line">人物：${esc(t.actorName)} ${esc(t.verb)}${t.targetName ? ' → ' + esc(t.targetName) : ''}${attrStr}</div>`);
      }
      for (const t of (facts.timeline || [])) {
        if (t.kind !== 'line' || !inRange(t.at, lo, hi)) continue;
        lines.push(`<div class="shot-frame-line">台词：${esc(t.actorName)} 「${esc(t.text)}」</div>`);
      }
      return lines.join('');
    };

    // 路径 A：有镜头框 → 按镜头分框
    if (shots.length > 0) {
      let html = '';
      for (const shot of shots) {
        const lo = shot.start, hi = shot.end;
        html += `<div class="shot-frame">`;
        html += `<div class="shot-frame-header">镜头${shot.no} (${lo}-${hi}s) · ${esc(shot.shotType || '')}·${esc(shot.view || '')}${shot.trajectory ? ' → ' + esc(shot.trajectory) : ''}</div>`;
        if (facts) {
          html += renderFactLines(facts, lo, hi);
        } else if (shot.desc) {
          html += `<div class="shot-frame-line">${esc(shot.desc)}</div>`;
        }
        html += `</div>`;
      }
      return html;
    }

    // 路径 B：无镜头框（宏格式区块头）→ 用 facts 时间线按 5 秒切段
    if (facts && facts.timeline && facts.timeline.length > 0) {
      const times = facts.timeline.map(t => t.at).filter(v => v != null);
      const camTimes = (facts.camera || []).map(c => c.at).filter(v => v != null);
      const allTimes = times.concat(camTimes);
      const tMin = allTimes.length ? Math.min(...allTimes) : 0;
      const tMax = allTimes.length ? Math.max(...allTimes) : 10;
      const SEG = 5;
      let html = '';
      for (let lo = tMin; lo <= tMax; lo += SEG) {
        const hi = lo + SEG;
        html += `<div class="shot-frame">`;
        html += `<div class="shot-frame-header">时段 ${lo}-${hi}s</div>`;
        html += renderFactLines(facts, lo, hi);
        html += `</div>`;
      }
      return html;
    }

    // 降级：纯文本
    return `<div class="shot-frame"><div class="shot-frame-line">${esc(src)}</div></div>`;
  }

  /**
   * W8-S：剧本折叠页初始化。单折叠头展开/收起。
   */
  /**
   * ★ 第99轮 W3：窗口2 降级状态持久告警。
   *   1→2 API 降级（result.degraded=true）时在窗口2 顶部显示告警条并持久化，
   *   不再被后续 2→3 重绘推理面板冲掉；用户手动编辑窗口2 或下一次 1→2 正常成功时清除。
   */
  _initQualityNotices() {
    const sb = document.getElementById('storyboardInput');
    if (sb) sb.addEventListener('input', () => this._setWindow2Notice(''));
  }

  _setMacroDegradedNotice(text) {
    let el = document.getElementById('macroDegradedNotice');
    const macroEl = document.getElementById('macroInput');
    if (!el) {
      el = document.createElement('div');
      el.id = 'macroDegradedNotice';
      el.setAttribute('role', 'status');
      el.style.cssText = 'display:none;margin:6px 0;padding:8px 10px;border:1px solid #d97706;background:rgba(217,119,6,.16);color:#fcd34d;border-radius:6px;font-size:12px;line-height:1.5;white-space:pre-wrap;';
      if (macroEl && macroEl.parentNode) macroEl.parentNode.insertBefore(el, macroEl);
      else return;
    }
    if (text) {
      el.textContent = '⚠ 本次 2→3 / 1→3 宏产物为降级结果（已用本地规则引擎生成，非 LLM API 产物）：' + text;
      el.style.display = 'block';
    } else {
      el.textContent = '';
      el.style.display = 'none';
    }
  }

  _setWindow2Notice(text) {
    const el = document.getElementById('storyboardDegradedNotice');
    if (!el) return;
    if (text) {
      el.textContent = text;
      el.style.display = 'block';
    } else {
      el.textContent = '';
      el.style.display = 'none';
    }
  }

  /** WP20-1：转换门禁错误非阻塞提示（替代 native alert，避免自动化超时与交互中断） */
  _showConversionGateNotice(text) {
    let el = document.getElementById('conversionGateNotice');
    if (!el) {
      el = document.createElement('div');
      el.id = 'conversionGateNotice';
      el.setAttribute('role', 'alert');
      el.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);max-width:min(760px,92vw);max-height:42vh;overflow:auto;padding:10px 16px;background:rgba(127,29,29,.96);color:#fff;border-radius:10px;font-size:13px;line-height:1.55;z-index:10000;white-space:pre-wrap;box-shadow:0 8px 24px rgba(0,0,0,.35);';
      document.body.appendChild(el);
    }
    el.textContent = String(text || '');
    el.style.display = 'block';
    clearTimeout(this._conversionGateTimer);
    this._conversionGateTimer = setTimeout(() => { el.style.display = 'none'; }, 12000);
  }

  /** 统一设置可折叠横条的展开状态：同时改内容显隐与横条 aria-expanded。 */
  _setCollapsibleExpanded(headerId, contentId, expanded) {
    const header = document.getElementById(headerId);
    const content = document.getElementById(contentId);
    if (content) content.style.display = expanded ? 'block' : 'none';
    if (header) header.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  /** 20261231：整条横条本身可点击（及 Enter/Space）展开收起，不再依赖横条里的独立按钮。 */
  _bindCollapsibleHeader(headerId, contentId, onExpand) {
    const header = document.getElementById(headerId);
    const content = document.getElementById(contentId);
    if (!header || !content) return;
    const toggle = () => {
      const expand = content.style.display === 'none';
      this._setCollapsibleExpanded(headerId, contentId, expand);
      if (expand && typeof onExpand === 'function') onExpand();
    };
    header.addEventListener('click', toggle);
    header.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  }

  _initScriptSlots() {
    this._bindCollapsibleHeader('scriptOutputHeader', 'scriptOutputContent');
  }

  // ★ WP16-D：原 _convertStoryboardToMacro（直连 cli-core 裸 storyboardToMacroText，无出口后处理）已删除；
  //   全仓引用搜索确认零调用点。分镜→宏统一由 js/converters/local/storyboard_to_macro.js 出口门面产出。

  // ★ 第26轮流向核对：_apiConvert（旧统一转换入口，fetch /api/convert + from/to 三类型模型）
  //   已被 _convertWindow + registry 路由完全取代（全仓零引用）。
  //   旧模型无法表达 script 流向（from/to 只有 story/storyboard/macro），留着会误导接口口径 —— 已删。

  _modeLabel(mode) {
    if (mode === 'llm') return 'LLM 多轮推理（4次开放型提问）';
    if (mode === 'fallback') return 'LLM 不可用，确定性降级';
    if (mode === 'deterministic') return '颗粒度对照表';
    if (mode === 'cli') return 'CLI 规则引擎 + lint 门禁';
    if (mode === 'cli-error') return 'CLI 规则引擎（lint 未通过）';
    return '推理';
  }

  // 合并两步推理轨迹（跨级转换时展示全链路）
  _mergeReasoning(step1, step2) {
    const trace1 = (step1.trace || []).map(t => ({ ...t }));
    const trace2 = (step2.trace || []).map(t => ({ ...t, index: t.index + trace1.length }));
    const mode = step1.mode === 'llm' ? 'llm' : (step1.mode === 'fallback' ? 'fallback' : step2.mode);
    return {
      output: step2.output,
      trace: [...trace1, ...trace2],
      mode,
      degradedReason: step1.degradedReason || step2.degradedReason || '',
      // ★ 第99轮 W3：跨级转换透传 2→3 阶段输入分镜告警（推理面板可展示）。
      inputWarnings: step2.inputWarnings || [],
      promptCount: (step1.promptCount || 0) + (step2.promptCount || 0),
      analysis: step2.analysis || step1.analysis || {},
      procedure: { label: `跨级转换（${this._modeLabel(step1.mode)} + ${this._modeLabel(step2.mode)}）` },
    };
  }

  _setConverting(bool) {
    document.querySelectorAll('.convert-btn').forEach((b) => {
      if (bool) {
        b.dataset.label = b.textContent;
        b.textContent = '… 推理中 …';
        b.disabled = true;
        b.style.opacity = '0.5';
      } else {
        b.textContent = b.dataset.label || b.textContent;
        b.disabled = false;
        b.style.opacity = '1';
      }
    });
  }

  _esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * ★ 第210轮·应用转换模式标记：
   * 设置 registry 的 mode，同步勾选框状态，并刷新 6 个转换按钮的文案。
   * @param {'local'|'api'} mode
   */
  _applyConvertMode(mode) {
    setConvertMode(mode);
    const toggle = document.getElementById('apiModeToggle');
    if (toggle) toggle.checked = (mode === 'api');
    this._syncConvertButtons();
    console.log(`[AnimationEngine] 转换模式 = ${mode}（${mode === 'api' ? 'API/LLM' : '本地算法'}）`);
  }

  /**
   * ★ 第210轮·同步 6 个转换按钮文案：
   * local 模式 → 带「（本地算法）」备注；api 模式 → 不带备注。
   * 依据 data-from/to 定位，文案用 data-api-label / data-local-label 记录两态。
   */
  _syncConvertButtons() {
    const isApi = isApiMode();
    document.querySelectorAll('.convert-btn').forEach((btn) => {
      // 首次初始化：把当前 textContent 记为 local 文案（带备注），并推导 api 文案
      if (!btn.dataset.localLabel) {
        btn.dataset.localLabel = btn.textContent;
        btn.dataset.apiLabel = btn.textContent.replace(/（本地算法）/, '');
      }
      btn.textContent = isApi ? btn.dataset.apiLabel : btn.dataset.localLabel;
      btn.title = (isApi ? CONVERT_HINTS_API : CONVERT_HINTS_LOCAL)[`${btn.dataset.from}-${btn.dataset.to}`] || '';
    });
  }

  /**
   * 在 UI 中展示最近一次转换的"思考过程"（可解释性）
   * 通过一个可选的推理面板，让用户看到：场景类型 / 场景参数 / 角色 / 动作 / 情感弧线
   */
  _renderReasoning(reasoning) {
    if (!reasoning) return;

    const panel = document.getElementById('reasoningPanel');
    const body = document.getElementById('reasoningPanelBody');
    const titleEl = panel?.querySelector('.floating-panel-title');
    if (!panel || !body) return;

    const trace = reasoning.trace || [];
    const procedure = reasoning.procedure || {};
    const analysis = reasoning.analysis || {};

    // 模式标识 + 降级原因
    const modeBadge = reasoning.mode
      ? `<span class="reasoning-mode-badge reasoning-mode-${this._esc(reasoning.mode)}">${this._esc(reasoning.mode)}</span>`
      : '';
    const degradedHtml = reasoning.degradedReason
      ? `<div class="reasoning-degraded">降级原因：${this._esc(reasoning.degradedReason)}</div>`
      : '';
    // ★ 第99轮 W3：2→3 输入分镜退化审计告警（只告警不阻断）。
    const _inputWarnings = Array.isArray(reasoning.inputWarnings) ? reasoning.inputWarnings : [];
    const inputWarnHtml = _inputWarnings.length
      ? `<div class="reasoning-degraded">⚠ 输入分镜告警：${this._esc(_inputWarnings.map(w => (w && w.detail) || String(w)).join('；'))}</div>`
      : '';

    // 更新标题栏
    const procLabel = procedure.label || (reasoning.mode === 'llm' ? 'LLM 四步推理' : '多步分析');
    if (titleEl) titleEl.textContent = `推理过程（${procLabel}）`;

    if (trace.length > 0) {
      // ★ 第231轮：按契约标注每个步骤的**角色** —— 此前 UI 把 21 个步骤一视同仁地当"推理"展示，
      //   而实测其中 13 个（kind='analysis'）对产物零贡献 ⇒ 展示上必须能区分，否则等于用 UI 说谎。
      const KIND_LABEL = { analysis: '分析', transform: '转换', generation: '生成' };
      const KIND_HINT = {
        analysis: '仅用于展示，不参与产物生成',
        transform: '产出中间表示，被后续步骤消费',
        generation: '产出最终结果',
      };
      // ★ 第97轮验证发现：API 链路（server 侧 pipeline trace）只带 {name, goal, summary} 不带 index，
      //   原样渲染 step.index 会在推理面板每个步骤编号处显示 "undefined"。缺省回退为顺序号 1..N；
      //   本地链已自带 index 的不受影响。
      const traceHtml = trace.map((step, ti) => {
        const hasWarn = step.summary && step.summary.startsWith('⚠');
        const cls = hasWarn ? 'reasoning-step reasoning-step-warn' : 'reasoning-step';
        const goalHtml = step.goal ? `<span class="reasoning-step-goal">${this._esc(step.goal)}</span>` : '';
        const promptHtml = step.prompt ? `<div class="reasoning-step-prompt">${this._esc(step.prompt)}</div>` : '';
        const kindHtml = step.kind
          ? `<span class="reasoning-step-kind" title="${this._esc(KIND_HINT[step.kind] || '')}"`
            + ` style="font-size:10px;opacity:.65;border:1px solid currentColor;border-radius:3px;padding:0 3px;margin-left:4px">`
            + `${this._esc(KIND_LABEL[step.kind] || step.kind)}</span>`
          : '';
        return `<div class="${cls}">
          <span class="reasoning-step-num">${step.index != null ? step.index : ti + 1}</span>
          <span class="reasoning-step-name">${this._esc(step.name)}</span>${kindHtml}
          ${goalHtml}
          <span class="reasoning-step-arrow">→</span>
          <span class="reasoning-step-result">${this._esc(step.summary || '')}</span>
          ${promptHtml}
        </div>`;
      }).join('');

      // ★ 第88轮：1→2 器械·调度注入的逐行判定与输出自检显式呈现
      //   （此前 vocab/selfCheck 只活在返回值里，推理面板看不见 = 自检信号对用户断链）
      let vocabHtml = '';
      if (Array.isArray(reasoning.vocab) && reasoning.vocab.length > 0) {
        const vocabItems = reasoning.vocab.map(v =>
          `<span class="reasoning-item"><b>${this._esc(v.line.split(/[（(]/)[0])}</b>：${this._esc(v.tier || '')}</span>`
        ).join('');
        vocabHtml = `<div class="reasoning-summary"><b>基调逐行判定</b>${vocabItems}</div>`;
      }
      let selfCheckHtml = '';
      const sc = reasoning.selfCheck;
      if (sc && typeof sc === 'object') {
        const warnCount = Array.isArray(sc.warnings) ? sc.warnings.length : 0;
        const warnHtml = warnCount > 0
          ? `<div class="reasoning-degraded">注入自检警告（${warnCount}）：${this._esc(sc.warnings.join('；'))}</div>`
          : '';
        selfCheckHtml = `${warnHtml}<div class="reasoning-summary"><b>注入自检</b>：镜头行 ${this._esc(String(sc.shotLines))}，器械命中 ${this._esc(String(sc.supportOk))}，调度命中 ${this._esc(String(sc.relationOk))}${warnCount === 0 ? '，零警告' : ''}</div>`;
      }

      // ★ 第90轮：3→2 API 叙事层（氛围/节拍/镜头意图/视觉契约）显式呈现。
      //   P0-2 把对外文本统一为 local 方言后，LLM 叙事不进文本载体（分镜契约无 # 注释槽位），
      //   改由 reasoning.narrative 结构化回传——这里不显示 = 叙事层对用户整体丢失（第90轮实测）。
      let narrativeHtml = '';
      const nar = reasoning.narrative;
      if (nar && typeof nar === 'object') {
        const narParts = [];
        if (nar.scene && (nar.scene.mood || nar.scene.time || nar.scene.lighting)) {
          narParts.push(`氛围：${[nar.scene.mood, nar.scene.time, nar.scene.lighting].filter(Boolean).join('，')}`);
        }
        for (const b of (Array.isArray(nar.beats) ? nar.beats : [])) {
          narParts.push(`节拍@${b.at}s：「${b.emotion}」${b.intensity != null ? ` 强度=${b.intensity}` : ''}${b.note ? ' · ' + b.note : ''}`);
        }
        for (const sn of (Array.isArray(nar.shotNotes) ? nar.shotNotes : [])) {
          narParts.push(`镜头意图@${sn.at}s：${sn.note}`);
        }
        if (nar.visualContract && typeof nar.visualContract === 'object') {
          const vc = nar.visualContract;
          const vcBits = [
            vc.palette ? `色调：${vc.palette}` : '',
            vc.lighting ? `灯光：${vc.lighting}` : '',
            vc.atmosphere ? `氛围：${vc.atmosphere}` : '',
            Array.isArray(vc.props) && vc.props.length ? `道具：${vc.props.join('、')}` : '',
          ].filter(Boolean);
          if (vcBits.length) narParts.push(`视觉契约：${vcBits.join('，')}`);
        }
        if (narParts.length) {
          narrativeHtml = `<div class="reasoning-summary"><b>叙事反推（LLM）</b>${narParts.map(p => `<div>${this._esc(p)}</div>`).join('')}</div>`;
        }
      }

      const summaryParts = [];
      if (analysis.sceneType) summaryParts.push(`地形:${analysis.sceneType}`);
      if (analysis.sceneCategory) summaryParts.push(`类型:${analysis.sceneCategory}`);
      if (analysis.emotionArc && analysis.emotionArc.length > 0) summaryParts.push(`情感:${analysis.emotionArc.join('→')}`);
      if (analysis.shotPlan) summaryParts.push(`编排:${analysis.shotPlan}`);
      if (analysis.turnPairs && analysis.turnPairs.length > 0) summaryParts.push(`回合:${analysis.turnPairs.length}对`);

      const summaryHtml = summaryParts.length > 0
        ? `<div class="reasoning-summary">${summaryParts.join(' | ')}</div>`
        : '';

      // ★ 第69轮（02号工单遗留症状·第二层）：逐镜轨迹来源。
      //   用户抱怨「没写运镜却出现运镜，以为自己漏写了」——根因是分镜行只有值、没有来源。
      //   借 Protobuf field presence 的做法：值不动，「谁给的」作为可查询信息单独呈现。
      //   planner 来源必须带可操作出口（写「固定机位」即压掉），否则只是告知、不能解决。
      let rigSourceHtml = '';
      const rsrc = Array.isArray(analysis.trajectorySources) ? analysis.trajectorySources : [];
      if (rsrc.length > 0) {
        const items = rsrc.map(s => {
          if (s.source === 'user') {
            return `<span class="reasoning-item">第${this._esc(String(s.shot))}镜「${this._esc(s.trajectory)}」：你写的「${this._esc(s.word)}」</span>`;
          }
          if (s.source === 'user-no-move') {
            return `<span class="reasoning-item">第${this._esc(String(s.shot))}镜「${this._esc(s.trajectory)}」：你写的「${this._esc(s.word)}」（机位不动）</span>`;
          }
          // 只给用户能读的东西：该镜的原文片段。内部节拍代号（reverse_B 之类）留在数据层，
          // 不进界面——界面上出现机器代号等于让用户去猜。
          const note = s.plannerNote ? `（「${this._esc(s.plannerNote)}」这一镜）` : '';
          return `<span class="reasoning-item">第${this._esc(String(s.shot))}镜「${this._esc(s.trajectory)}」：系统按节拍给的${note}</span>`;
        }).join('');
        const hasPlanner = rsrc.some(s => s.source === 'planner');
        const hint = hasPlanner
          ? '<div style="font-size:11px;opacity:.75">不想要系统给的运镜：在对应那句写「镜头固定机位」（或「不动」「静止」），它就会改成固定机位。</div>'
          : '';
        rigSourceHtml = `<div class="reasoning-summary"><b>轨迹来源（逐镜）</b>${items}${hint}</div>`;
      }

      // ★ 第231轮：契约违规**显式呈现**（此前这类问题只活在返回值里，界面照常显示"完成"）
      const contractErrors = reasoning.contract?.errors || [];
      const contractHtml = contractErrors.length > 0
        ? `<div class="reasoning-degraded">契约问题（${contractErrors.length}）：${this._esc(contractErrors.join('；'))}</div>`
        : '';

      body.innerHTML = `${modeBadge}${degradedHtml}${inputWarnHtml}${contractHtml}<div class="reasoning-trace">${traceHtml}</div>${vocabHtml}${selfCheckHtml}${rigSourceHtml}${narrativeHtml}${summaryHtml}`;
      panel.style.display = 'flex';
      panel.dataset.degraded = (degradedHtml || reasoning.degradedReason) ? '1' : '0';
      this._armReasoningCountdown(panel);
    } else if (analysis && Object.keys(analysis).length > 0) {
      const labels = {
        sceneType: '场景类型', sceneCategory: '场景分类', sceneParams: '场景参数',
        characters: '角色', actions: '动作', emotionArc: '情感弧线',
        shotPlan: '镜头编排', turnPairs: '回合制',
      };
      const parts = [];
      for (const [key, label] of Object.entries(labels)) {
        const v = analysis[key];
        if (!v) continue;
        if (Array.isArray(v)) {
          if (v.length === 0) continue;
          parts.push(`<span class="reasoning-item"><b>${label}</b>：${v.map(x => typeof x === 'object' ? (x.label || x.skin || x.name || x.id || JSON.stringify(x)) : String(x)).join('、')}</span>`);
        } else if (typeof v === 'object') {
          const kv = Object.entries(v).filter(([, val]) => val).map(([k, val]) => `${k}=${val}`).join(' ');
          if (kv) parts.push(`<span class="reasoning-item"><b>${label}</b>：${kv}</span>`);
        } else if (String(v).trim()) {
          parts.push(`<span class="reasoning-item"><b>${label}</b>：${String(v)}</span>`);
        }
      }
      if (parts.length > 0) {
        body.innerHTML = `${modeBadge}${degradedHtml}${inputWarnHtml}${parts.join('')}`;
        panel.style.display = 'flex';
        panel.dataset.degraded = (degradedHtml || reasoning.degradedReason) ? '1' : '0';
        this._armReasoningCountdown(panel);
      }
    }
  }

  /**
   * 【2026-11-06】推理面板 5 秒倒计时自动关闭。
   * 背景：该面板每次转换都会弹出并遮住右侧算法窗口，用户不打算取消它，
   * 而是要求它在 5 秒后自动收起，并在标题栏显示剩余秒数。
   * 手动点 × 关闭时由 _cancelReasoningCountdown 清掉定时器。
   */
  _armReasoningCountdown(panel) {
    this._cancelReasoningCountdown(panel);
    if (panel && panel.dataset.degraded === '1') {
      const t = panel.querySelector('.floating-panel-title');
      if (t) t.textContent = '推理过程（含降级提示，需手动关闭）';
      return;
    }
    this._cancelReasoningCountdown(panel);
    const titleEl = panel.querySelector('.floating-panel-title');
    const originalTitle = '推理过程';
    let remain = 5;
    const render = () => {
      if (titleEl) titleEl.textContent = `${originalTitle} · ${remain}s 后自动关闭`;
    };
    render();
    this._reasoningCountdownTimer = setInterval(() => {
      remain--;
      if (remain <= 0) {
        this._cancelReasoningCountdown(panel);
        panel.style.display = 'none';
      } else {
        render();
      }
    }, 1000);
  }

  _cancelReasoningCountdown(panel) {
    if (this._reasoningCountdownTimer) {
      clearInterval(this._reasoningCountdownTimer);
      this._reasoningCountdownTimer = null;
    }
    const titleEl = panel && panel.querySelector ? panel.querySelector('.floating-panel-title') : null;
    if (titleEl) titleEl.textContent = '推理过程';
  }

  async _loadPreset(presetId) {
    // 加载序号：连点 A(注册表异步) → B(本地同步/另一预设) 时，晚到的旧 import 不得覆盖后点的 B。
    const loadToken = (this._presetLoadSeq = (this._presetLoadSeq || 0) + 1);
    let macro = null;
    let macroText = null;
    let storyText = '';
    let storyboardText = '';
    let presetRelations = null;
    let resolvedPresetId = presetId;
    // 20261228：主页 12 预设统一走 js/presets/index.mjs 注册表；旧 basic/cinematic 分支已退役删除。
    const normPresetKey = (value) => String(value || '').replace(/_/g, '').toLowerCase();
    const meta = PRESET_REGISTRY.find((p) => p.id === presetId || normPresetKey(p.id) === normPresetKey(presetId));
    if (!meta) {
      console.warn('[AnimationEngine] 未知预设 id（旧预设已退役归档）:', presetId);
      return false;
    }
    try {
      const reg = await loadRegistryPreset(meta.id);
      if (loadToken !== this._presetLoadSeq) return false; // 已被更新的点击取代，丢弃过期结果
      if (reg) {
        resolvedPresetId = reg.id || meta.id;
        presetRelations = Array.isArray(reg.combatRelations) ? reg.combatRelations : null;
        if (typeof reg.story === 'string') storyText = reg.story;
        if (typeof reg.storyboard === 'string') storyboardText = reg.storyboard;
        if (typeof reg.macro === 'string') macroText = reg.macro.trim();
      }
    } catch (e) {
      if (loadToken !== this._presetLoadSeq) return false;
      console.warn('[AnimationEngine] 预设注册表加载失败:', presetId, e && e.message);
      return false;
    }

    if (macroText !== null) {
      // 注册表路径：preset.macro 已是成品宏文本，直接灌入窗口3；先确认文本同步被接受，再原子提交其余状态。
      const synced = this._syncMacroInputText(macroText, { source: 'preset-load', allowOverwriteUserEdit: true });
      if (!synced) {
        console.warn('[AnimationEngine] 预设宏文本写入被会话保护拒绝，保持原状态:', presetId);
        this._showStudioToast?.('窗口3宏文本写入被拒绝，预设未切换');
        return false;
      }
      try { this.currentMacro = parseMacroLanguage(macroText); } catch (_) { this.currentMacro = null; }
      this._currentPresetId = resolvedPresetId;
      const relations = Array.isArray(presetRelations) ? presetRelations.map((r) => ({ ...r })) : [];
      // WP39-E2：handoff 同时带 presetId 与原文；投递侧按文本或关系锚点行核对（见 _combatHandoffAnchorsMatch）。
      this._lastCombatHandoff = relations.length > 0
        ? { presetId: resolvedPresetId, presetKey: presetId, text: macroText, relations }
        : null;
      if (storyText) document.getElementById('storyInput').value = storyText;
      if (storyboardText) document.getElementById('storyboardInput').value = storyboardText;
      console.log('[AnimationEngine] 预设已加载（注册表）:', presetId, '->', resolvedPresetId);
      return true;
    }

    return false;
  }

  _onGenerate() {
    console.log('[AnimationEngine] 开始生成动画');
    
    // 从宏语言窗口解析
    const macroText = document.getElementById('macroInput').value;
    console.log('[AnimationEngine] 宏语言文本长度:', macroText.length);
    
    if (!macroText.trim()) {
      alert('请先在宏语言窗口中输入内容，或选择一个预设！');
      return;
    }
    
    // 解析宏语言
    const macro = parseMacroLanguage(macroText);
    console.log('[AnimationEngine] 解析后的宏:', macro);
    this.currentMacro = macro;
    
    // 生成时间线
    const events = macroToTimeline(macro);
    console.log('[AnimationEngine] 时间线事件数:', events.length);
    console.log('[AnimationEngine] 时间线事件:', events);
    
    // 开始播放
    this._startPlayback(events, macro.duration);
  }

  _startPlayback(events, duration) {
    // 隐藏配置面板，显示控制栏
    document.getElementById('configPanel').style.display = 'none';
    document.getElementById('controlsBar').style.display = 'flex';
    document.getElementById('generateBtn').style.display = 'none';
    document.getElementById('stopBtn').style.display = 'inline-flex';

    // 重置状态
    this.characterMgr.clear();
    this._clearArmor();
    this.cameraCtrl.stop();
    this.subtitleSystem.hide();
    this.particleSystem.clear();

    // 生成场景（内部会设置 this.surfaceY 并重置相机）
    if (this.currentMacro && this.currentMacro.scene) {
      this._generateScene(this.currentMacro.scene.type, this.currentMacro.scene);
      this._syncWeatherSelects(this.currentMacro.scene);
    } else {
      this._generateScene('plains');
    }

    // 重置视角为第三人称
    this.viewMode = 'third-person';
    this._resetCamera();

    // 加载时间线
    this.timeline.load(events);
    this.timeline.onComplete = () => {
      console.log('[AnimationEngine] 时间线播放完成');
      // 显示返回提示
      const subtitleEl = document.getElementById('subtitleContainer');
      if (subtitleEl) {
        subtitleEl.innerHTML = '<span style="font-size:20px;">播放结束 - 点击返回按钮重新编辑</span>';
        subtitleEl.classList.add('visible');
      }
    };
    this.timeline.play();

    // 重置时钟，确保第一帧的delta正确
    this.clock.start();

    this.isPlaying = true;
    this.isPaused = false;
    this._updateProgress();
    
    // 初始化镜头控制面板时间线
    this._initCameraTimelineForPlayback(events, duration || 6);
    
    console.log('[AnimationEngine] 播放开始，事件数:', events.length);
  }

  // ★ 第 18 轮·场景配置↔影棚联动 ─────────────────────────────
  // 影棚注入开关：场景配置面板勾选「注入影棚场景」且存档存在才生效。
  // 勾选态默认值在 DOMContentLoaded 里按存档存在性初始化（有存档 → 默认勾上）。
  // 影棚注入开关：场景配置面板勾选「启用影棚布景介入播放」且存档存在才生效。
  // 默认值按用户上次显式选择（localStorage voxel_studio_scene_enabled），从未选过则有存档→勾上。
  _shouldInjectStudio() {
    const chk = document.getElementById('useStudioSceneChk');
    if (!chk || !chk.checked) return false;
    try { return !!localStorage.getItem('voxel_studio_data'); } catch (e) { return false; }
  }

  /** 纯字符串操作：在宏的 [场景] 段增/删 `studio=1`（不动 type / weather / 其他参数）。 */
  _applyStudioFlagToText(text, enable) {
    let macroText = typeof text === 'string' ? text : '';
    if (/\[场景\]/.test(macroText)) {
      macroText = macroText.replace(/\[场景\]([^\[]*)/, (m, body) => {
        const cleaned = body.split('\n')
          .filter(l => !/^\s*studio\s*=/.test(l))
          .join('\n');
        if (!enable) return '[场景]' + cleaned;
        if (/^\s*type\s*=/m.test(cleaned)) {
          return '[场景]' + cleaned.replace(/^(\s*type\s*=[^\n]*)/m, '$1\nstudio=1');
        }
        return '[场景]\nstudio=1' + (cleaned.startsWith('\n') ? '' : '\n') + cleaned;
      });
    } else if (enable) {
      macroText = `[场景]\ntype=plains\nstudio=1\n\n${macroText}`;
    }
    return macroText;
  }

  /** 纯字符串操作：在 [场景] 段写入/清除一个参数行（天气用；值为空则移除该行）。 */
  _applySceneParamToText(text, key, value) {
    let macroText = typeof text === 'string' ? text : '';
    const safeKey = String(key || '').replace(/[^a-zA-Z0-9_]/g, '');
    if (!safeKey) return macroText;
    const lineRe = new RegExp('^\\s*' + safeKey + '\\s*=');
    if (/\[场景\]/.test(macroText)) {
      macroText = macroText.replace(/\[场景\]([^\[]*)/, (m, body) => {
        const cleaned = body.split('\n').filter(l => !lineRe.test(l)).join('\n');
        if (value === '' || value == null) return '[场景]' + cleaned;
        const nextLine = safeKey + '=' + value;
        if (/^\s*type\s*=/m.test(cleaned)) {
          return '[场景]' + cleaned.replace(/^(\s*type\s*=[^\n]*)/m, '$1\n' + nextLine);
        }
        return '[场景]\n' + nextLine + (cleaned.startsWith('\n') ? '' : '\n') + cleaned;
      });
    } else {
      macroText = `[场景]\n${safeKey}=${value}\n\n${macroText}`;
    }
    return macroText;
  }

  /**
   * 读取影棚存档并生成面板摘要（按 raw 指纹缓存，避免每次开关/焦点都重复解码 32 万 runs）。
   */
  _getStudioPanelInfo() {
    const raw = readStudioSceneRaw();
    if (!raw) {
      this._studioPanelCache = null;
      return { raw: null, info: { ok: false, error: 'empty', hasData: false }, truncated: isStudioSceneTruncated() };
    }
    const sig = raw.length + ':' + raw.slice(-64);
    const truncated = isStudioSceneTruncated();
    if (this._studioPanelCache && this._studioPanelCache.sig === sig && this._studioPanelCache.truncated === truncated) {
      return this._studioPanelCache;
    }
    const info = inspectStudioScene(raw, { radiusChunks: 3 });
    this._studioPanelCache = { sig, raw, info, truncated };
    return this._studioPanelCache;
  }

  /** 当前宏的 [场景] 参数（优先 currentMacro，其次现场解析 textarea）。 */
  _getSceneParamsForPanel() {
    let m = this.currentMacro;
    if (!m || !m.scene) {
      try { m = parseMacroLanguage(document.getElementById('macroInput')?.value || ''); } catch (e) { m = null; }
    }
    return (m && m.scene) || {};
  }

  /** 读取场景配置里的天气勾选状态：'' 未选 / 'disabled' 显式禁用 / 天气值。 */
  _getSceneWeatherState() {
    return normalizeWeatherState(readSceneWeatherState());
  }

  /**
   * 把「场景配置」叠加到一次投递文本：影棚布景勾选 + 天气勾选。
   * 只给「开始播放」与「使用场景去剪辑台」用，不写回窗口3的宏；天气未选/禁用时移除 weather=。
   */
  _applySceneConfigToText(text) {
    let out = this._applyStudioFlagToText(text, this._shouldInjectStudio());
    const state = this._getSceneWeatherState();
    const weather = state === 'disabled' ? '' : weatherValueFromState(state);
    out = this._applySceneParamToText(out, 'weather', weather);
    return out;
  }

  /**
   * 刷新「场景配置」折叠页：影棚预读代码、摘要、影棚勾选、天气勾选状态与提示。
   * 只读刷新（不改窗口3宏）；勾选变化由 _setMacroStudioFlag / _setPanelWeather 持久化到独立配置。
   */
  _renderStudioScenePanel(statusMsg, statusKind) {
    const panel = document.getElementById('sceneEditorContent');
    const chk = document.getElementById('useStudioSceneChk');
    const codeEl = document.getElementById('studioSceneCode');
    const statusEl = document.getElementById('studioBridgeStatus');
    const weatherHint = document.getElementById('sceneWeatherHint');
    if (!panel || !chk) return;
    const cached = this._getStudioPanelInfo();
    const { info, truncated } = cached;
    const hasData = !!info.ok;
    if (!hasData) {
      chk.checked = false;
      chk.disabled = true;
    } else {
      chk.disabled = false;
    }
    const weatherState = this._getSceneWeatherState();
    const weather = weatherState === 'disabled' ? '' : weatherValueFromState(weatherState);
    const checks = panel.querySelectorAll('#sceneWeatherChecks input[type="checkbox"][data-weather]');
    checks.forEach((input) => {
      const val = input.getAttribute('data-weather');
      input.checked = val === 'disabled' ? weatherState === 'disabled' : (weatherState !== 'disabled' && val === weatherState);
    });
    const enabled = hasData && chk.checked;
    if (codeEl) codeEl.textContent = buildStudioSceneCode(info, { enabled, weather, weatherState, truncated });
    if (weatherHint) {
      if (weatherState === 'disabled') weatherHint.textContent = '已禁用天气（不叠加 weather=）';
      else if (!weather) weatherHint.textContent = '未选择天气（默认不启用）';
      else weatherHint.textContent = `将按「${weatherLabel(weather)}」渲染：仅「开始播放」「使用场景去剪辑台」读取`;
    }
    if (statusEl) {
      if (statusMsg) {
        statusEl.textContent = statusMsg;
        statusEl.className = 'studio-bridge-status' + (statusKind ? ' is-' + statusKind : '');
      } else if (!hasData) {
        statusEl.textContent = info.error && info.error !== 'empty'
          ? '⚠ 影棚存档解析失败，请回影棚重新保存'
          : '尚未保存影棚场景：去影棚布置并保存后，这里会自动预读';
        statusEl.className = 'studio-bridge-status is-warn';
      } else if (truncated) {
        statusEl.textContent = '⚠ 最近一次影棚保存超出浏览器缓存上限未写入，当前读取上一次成功存档';
        statusEl.className = 'studio-bridge-status is-warn';
      } else if (enabled) {
        statusEl.textContent = `✅ 影棚布景已勾选：使用场景播放时按视角 (${info.anchor.x}, ${info.anchor.z}) 对位落布（当前入镜 ${info.radiusChunks * 2 + 1}×${info.radiusChunks * 2 + 1} 区块）`;
        statusEl.className = 'studio-bridge-status is-ok';
      } else {
        statusEl.textContent = '⏸ 影棚布景未勾选：使用场景播放时不启用影棚布景';
        statusEl.className = 'studio-bridge-status';
      }
    }
  }

  /** 切换「启用影棚布景介入播放」：只写独立偏好与面板，不改写窗口3宏；投递时由场景入口叠加。 */
  _setMacroStudioFlag(enable, { status = true } = {}) {
    writeStudioEnabledPreference(!!enable);
    const chk = document.getElementById('useStudioSceneChk');
    if (chk) chk.checked = !!enable;
    if (status) {
      this._renderStudioScenePanel(
        enable ? '✅ 已勾选：使用「开始播放」或「使用场景去剪辑台」时会叠加影棚布景（窗口3宏保持不变）'
               : '⏸ 已取消：使用场景播放时不叠加影棚布景（窗口3宏保持不变）',
        enable ? 'ok' : ''
      );
    }
  }

  /** 场景配置天气勾选：单选互斥；点已选项或“禁用天气”=禁用；只写独立配置，不改窗口3宏。 */
  _setPanelWeather(value) {
    const next = normalizeWeatherState(value);
    const current = this._getSceneWeatherState();
    const resolved = next && next === current ? '' : next;
    writeSceneWeatherState(resolved);
    const legacyWeather = document.getElementById('weatherSelect');
    if (legacyWeather) legacyWeather.value = resolved === 'disabled' ? '' : resolved;
    if (resolved === 'disabled') {
      this._renderStudioScenePanel('🚫 已勾选「禁用天气」：使用场景播放时不叠加任何天气效果（窗口3宏保持不变）', '');
    } else if (!resolved) {
      this._renderStudioScenePanel('⏸ 天气已清空：默认不启用天气（窗口3宏保持不变）', '');
    } else {
      this._renderStudioScenePanel(`🌤 天气已勾选「${weatherLabel(resolved)}」：仅「开始播放」「使用场景去剪辑台」会叠加（窗口3宏保持不变）`, 'ok');
    }
  }

  // 影棚场景注入：读同源 localStorage 的影棚世界，注入为主引擎场景。
  // 数据源与消费口径与剪辑台 cut-player.js _injectStudioScene 完全一致：
  //   { v:2, blocks:[[x,z,yStart,yEnd,t],…] }（绝对世界坐标 + 垂直 RLE），
  //   STUDIO_GROUND_Y=14 草块/15 表面，与主引擎地表同高 → dy=0 原样注入。
  // equipment 字段是影棚内部角色穿戴语义，有意忽略（与剪辑台同边界）。
  // 返回注入方块数（0 = 未勾选/无存档/无方块，调用方据此判断）。
  _injectStudioScene() {
    try {
      const raw = readStudioSceneRaw();
      if (!raw) return 0;
      let data;
      try { data = JSON.parse(raw); } catch (e) {
        console.error('[Scene] 影棚存档解析失败:', e);
        return 0;
      }
      // 20261231：与剪辑台共用 studio-scene-bridge（视角对位 + 只注入 7×7 可见窗口 +
      // 每区块一次网格重建）。旧实现展开全图、误传 _chunkAt(x,0,z,true) 且重建 625 区块要十余秒。
      const stats = injectStudioSceneIntoWorld(this.world, data, { radiusChunks: 3 });
      if (!stats.ok) return 0;
      this._studioBridgeStats = stats;
      console.log('[Scene] 影棚场景注入 ' + stats.injected + ' 方块（对齐锚点 ' + stats.anchor.x + ',' + stats.anchor.z + '，窗口区块 ' + stats.activeChunks + '，bridge ' + STUDIO_BRIDGE_VERSION + '）');
      return stats.injected;
    } catch (e) {
      // 不吞错误：注入失败必须可见，否则用户看到纯算法场景却不知影棚为什么没生效
      console.error('[Scene] 影棚场景注入失败:', e && e.stack ? e.stack : e);
      return 0;
    }
  }

  _generateScene(sceneType, sceneParams = {}) {
    // 场景类型归一化：兼容旧宏里的 plain 拼写
    if (!sceneType || sceneType === 'plain') sceneType = 'plains';

    // 20261231 单一开关：主页以「场景配置」折叠页的勾选为准（勾选时 _syncMacroInputText
    // 20261231：主页面 3D 预览按场景配置的影棚勾选直接注入；窗口3的宏不再自动写入 studio=1，
    // 使用场景的两个入口在投递前叠加，剪辑台/宏播放原样使用宏。无 DOM 的旧调用回退到宏标志。
    const studioChkExists = !!document.getElementById('useStudioSceneChk');
    const wantStudio = studioChkExists ? this._shouldInjectStudio() : (sceneParams.studio === true || this._shouldInjectStudio());
    let studioSig = null;
    if (wantStudio) {
      try {
        const raw = localStorage.getItem('voxel_studio_data') || '';
        studioSig = raw ? (raw.length + ':' + raw.slice(-64)) : null;
      } catch (e) { studioSig = null; }
    }
    const reuseTerrain = this._lastSceneType === sceneType && this._lastStudioSceneSig === studioSig;
    this._lastSceneType = sceneType;
    this._lastStudioSceneSig = studioSig;
    if (!reuseTerrain) {
      this.world.clearAll();
    }

    // 更新播放控制栏场景标签（验证氛围闭环）
    const sceneLabel = document.getElementById('sceneLabel');
    if (sceneLabel) {
      const typeNames = { plains:'草原', castle:'城堡', village:'村庄', mountain:'山脉', desert:'荒漠', forest:'森林',
        arena:'竞技场', ruins:'废墟', palace:'宫殿', bridge:'桥', camp:'营地', tower:'塔',
        dojo:'日式道场', snowy_yard:'落雪庭院', underground_bridge:'地底石桥', throne_room:'王座厅', temple:'寺庙', studio:'影棚场景' };
      const timeNames = { dusk:'黄昏', dawn:'黎明', night:'夜晚', day:'白天' };
      let label = typeNames[sceneType] || sceneType;
      if (sceneParams.timeOfDay || sceneParams.time) label += '·' + (timeNames[sceneParams.timeOfDay || sceneParams.time] || sceneParams.timeOfDay || sceneParams.time);
      if (sceneParams.weather) label += '·' + sceneParams.weather;
      sceneLabel.textContent = label;
      sceneLabel.style.display = 'inline';
    }
    this.particleSystem.clear();
    
    if (!reuseTerrain) {
    // --- 1. 根据场景类型选择地形生成策略 ---
    // 地形修饰：沙漠用沙子，山地用高低起伏
    const isDesert = sceneType === 'desert' || sceneType === '荒漠';
    const isMountain = sceneType === 'mountain' || sceneType === '山脉';
    // ★ Wave4B：落雪庭院地表铺白羊毛（视觉上的积雪层）；地底石桥整体压暗背景留给环境段处理
    const isSnowyYard = sceneType === 'snowy_yard';
    
    // 生成地形 - 创建围绕原点的区块
    const radius = 3; // 生成 7x7 区块（-3 到 3）
    for (let cx = -radius; cx <= radius; cx++) {
      for (let cz = -radius; cz <= radius; cz++) {
        this.world.ensureChunkAt(cx * 16, cz * 16);
      }
    }
    
    // --- 2. 地形修饰：沙漠铺沙、山地造山 ---
    if (isDesert) {
      // 将地表方块替换为沙子
      for (let x = -40; x <= 40; x += 2) {
        for (let z = -40; z <= 40; z += 2) {
          const sy = this.world.getSurfaceHeight(x, z);
          if (sy > 0) this.world.setBlock(x, sy, z, 5); // 5=沙子
        }
      }
    }
    if (isMountain) {
      // 在远处堆石头山丘
      const peaks = [[-20, -20], [25, -15], [-15, 25], [20, 20]];
      for (const [px, pz] of peaks) {
        for (let dx = -4; dx <= 4; dx++) {
          for (let dz = -4; dz <= 4; dz++) {
            const dist = Math.sqrt(dx * dx + dz * dz);
            if (dist > 4) continue;
            const height = Math.floor((4 - dist) * 3);
            const baseY = this.world.getSurfaceHeight(px + dx, pz + dz);
            for (let dy = 1; dy <= height; dy++) {
              this.world.setBlock(px + dx, baseY + dy, pz + dz, 2); // 2=石头
            }
          }
        }
      }
    }
    if (isSnowyYard) {
      // ★ Wave4B：落雪庭院——把地表一层草皮替换为白羊毛(65)，模拟积雪覆盖
      for (let x = -40; x <= 40; x += 1) {
        for (let z = -40; z <= 40; z += 1) {
          const sy = this.world.getSurfaceHeight(x, z);
          if (sy > 0) this.world.setBlock(x, sy, z, 65); // 65=WHITE_WOOL（积雪层）
        }
      }
    }
    
    // 获取原点处的地表高度，用于摄像机定位
    this.surfaceY = this.world.getSurfaceHeight(0, 0);
    console.log('[AnimationEngine] 原点地表高度:', this.surfaceY);
    
    // --- 3. 根据场景类型生成建筑 ---
    switch (sceneType) {
      case 'castle': {
        const blocks = generateStructure('castle', 0, this.surfaceY - 1, -10);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'village': {
        const blocks = generateStructure('village', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'forest': {
        const blocks = generateStructure('forest', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'desert':
      case '荒漠': {
        // 沙漠场景：在远处放岩石和小帐篷
        const blocks = generateStructure('camp', 8, this.surfaceY - 1, -8);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'mountain':
      case '山脉': {
        // 山地场景：在山脚放营地
        const blocks = generateStructure('camp', -8, this.surfaceY - 1, 8);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      // ★ 第210轮·补接线：bridge/tower/camp 三个 UI 类型此前无 case，
      //   选中后静默落 default（只建地形无建筑）。structures.js 的
      //   STRUCTURE_GENERATORS 本就有这三个生成器，属「有零件没接线」。
      case 'bridge': {
        const blocks = generateStructure('bridge', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'tower': {
        const blocks = generateStructure('tower', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'camp': {
        const blocks = generateStructure('camp', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      // ★ Wave4B（2026-11-09）：5 个新场景 case。复用现有 STRUCTURE_GENERATORS 做变体，
      //   不新增 structure 生成器——新场景=「已有生成器 + 地形修饰 + 环境氛围」组合。
      case 'dojo': {
        // 日式道场：单栋大木构大殿（替代 village 的4栋散布民居+沙路+中心水井），
        //   殿前铺 OAK_PLANKS 木地板当广间；去掉水井/沙路等村落元素。
        for (let x = -6; x <= 6; x++) {
          for (let z = -6; z <= 6; z++) {
            this.world.setBlock(x, this.surfaceY, z, BlockType.OAK_PLANKS); // 31 木地板
          }
        }
        const hall = generateStructure('house', 0, this.surfaceY - 1, 0, { width: 7, depth: 9, wallH: 4 });
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(hall);
        break;
      }
      case 'snowy_yard': {
        // 落雪庭院：地表已铺白羊毛雪；两侧 rocks 当枯山水石组；
        //   左右对称加 2 棵矮松（树干2格+叶冠），避免雪地+乱石过于空荡。
        const rocks = generateStructure('rocks', -10, this.surfaceY - 1, -10);
        const rocks2 = generateStructure('rocks', 10, this.surfaceY - 1, 10);
        if (this.world.buildStructureInstant) {
          this.world.buildStructureInstant(rocks);
          this.world.buildStructureInstant(rocks2);
        }
        // 对称矮松：(-8, 8) 和 (8, 8)
        for (const [tx, tz] of [[-8, 8], [8, 8]]) {
          this.world.setBlock(tx, this.surfaceY + 1, tz, BlockType.WOOD);
          this.world.setBlock(tx, this.surfaceY + 2, tz, BlockType.WOOD);
          this.world.setBlock(tx - 1, this.surfaceY + 3, tz, BlockType.LEAVES);
          this.world.setBlock(tx, this.surfaceY + 3, tz, BlockType.LEAVES);
          this.world.setBlock(tx + 1, this.surfaceY + 3, tz, BlockType.LEAVES);
          this.world.setBlock(tx, this.surfaceY + 3, tz - 1, BlockType.LEAVES);
          this.world.setBlock(tx, this.surfaceY + 3, tz + 1, BlockType.LEAVES);
          this.world.setBlock(tx, this.surfaceY + 4, tz, BlockType.LEAVES);
        }
        break;
      }
      case 'underground_bridge': {
        // 地底石桥：先把地表草皮换成 DEEPSLATE(22) 深板岩营造洞壁感，再放 bridge 石拱
        //   （顺序不能反：否则桥的桥墩会被深板岩覆盖）；零星 GLOWSTONE(64) 当地底荧光。
        //   背景压暗在环境段末尾的场景氛围块处理。
        for (let x = -20; x <= 20; x += 1) {
          for (let z = -20; z <= 20; z += 1) {
            const sy = this.world.getSurfaceHeight(x, z);
            if (sy > 0) this.world.setBlock(x, sy, z, BlockType.DEEPSLATE); // 22 深板岩
          }
        }
        const blocks = generateStructure('bridge', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        // 零星荧石（桥两侧）
        for (const [gx, gz] of [[-6, -4], [6, -4], [-6, 4], [6, 4]]) {
          this.world.setBlock(gx, this.surfaceY + 1, gz, BlockType.GLOWSTONE); // 64
        }
        break;
      }
      case 'throne_room': {
        // 王座厅：castle 石墙围合当大厅围墙；throne 放在大厅内部北端（z=-3，背北朝南）；
        //   两侧对称 bonfire 当壁火把。原 throne 在 z=-8 落在城堡北墙外，像露天王座。
        const hall = generateStructure('castle', 0, this.surfaceY - 1, 0);
        const throne = generateStructure('throne', 0, this.surfaceY - 1, -3);
        const fireL = generateStructure('bonfire', -4, this.surfaceY - 1, -3);
        const fireR = generateStructure('bonfire', 4, this.surfaceY - 1, -3);
        if (this.world.buildStructureInstant) {
          this.world.buildStructureInstant(hall);
          this.world.buildStructureInstant(throne);
          this.world.buildStructureInstant(fireL);
          this.world.buildStructureInstant(fireR);
        }
        break;
      }
      case 'temple': {
        // 寺庙：house 大木构当正殿（替代 tower 的西方石圆柱瞭望塔）；
        //   殿前 bonfire 当香炉；两侧对称 flag 当幡幢。中轴对称。
        const hall = generateStructure('house', 0, this.surfaceY - 1, -2, { width: 7, depth: 9, wallH: 4 });
        const burner = generateStructure('bonfire', 0, this.surfaceY - 1, 5);
        const flagL = generateStructure('flag', -4, this.surfaceY - 1, 5);
        const flagR = generateStructure('flag', 4, this.surfaceY - 1, 5);
        if (this.world.buildStructureInstant) {
          this.world.buildStructureInstant(hall);
          this.world.buildStructureInstant(burner);
          this.world.buildStructureInstant(flagL);
          this.world.buildStructureInstant(flagR);
        }
        break;
      }
      case 'plains':
      default:
        // 只生成地形，不加建筑
        break;
    }

    // ★ 第 18 轮·场景配置↔影棚联动：注入影棚场景（仅勾选「注入影棚场景」时生效）。
    //   与剪辑台 _injectStudioScene 同一数据源同一口径（voxel_studio_data，v2 垂直 RLE）。
    //   放在 12 类算法场景生成之后：影棚方块覆盖算法建筑的 footprint 区，算法场景
    //   在 footprint 外的部分保留（如 castle 的外围装饰），回程换景时整体可复现。
    const injected = wantStudio ? this._injectStudioScene() : 0;
    this._studioInjectedCount = injected;
    } // end if (!reuseTerrain)
    // 即使复用地形，也刷新地表高度（影棚可能修改了地形）
    this.surfaceY = this.world.getSurfaceHeight(0, 0);
    // --- 4. 场景环境效果 ---
    // 时间：day(默认) / dusk / night / dawn
    const timeOfDay = sceneParams.time || 'day';
    if (timeOfDay === 'night' || timeOfDay === '深夜') {
      this.scene.background = new THREE.Color(0x0a0a1a);
      this.scene.fog = new THREE.Fog(0x0a0a1a, 30, 80);
      // 降低环境光
      if (this.ambientLight) this.ambientLight.intensity = 0.3;
    } else if (timeOfDay === 'dusk' || timeOfDay === '黄昏') {
      this.scene.background = new THREE.Color(0x2a1a0a);
      this.scene.fog = new THREE.Fog(0x2a1a0a, 40, 100);
      if (this.ambientLight) this.ambientLight.intensity = 0.6;
    } else if (timeOfDay === 'dawn' || timeOfDay === '黎明') {
      this.scene.background = new THREE.Color(0x1a2a3a);
      this.scene.fog = new THREE.Fog(0x1a2a3a, 40, 100);
      if (this.ambientLight) this.ambientLight.intensity = 0.5;
    } else {
      // 日间 - 恢复默认
      this.scene.background = new THREE.Color(0x87ceeb);
      this.scene.fog = new THREE.Fog(0x87ceeb, 50, 120);
      if (this.ambientLight) this.ambientLight.intensity = 1.0;
    }
    
    // 雾效：覆盖默认雾设置
    if (sceneParams.fog !== undefined) {
      const fogDensity = parseFloat(sceneParams.fog) || 0;
      if (fogDensity > 0) {
        const fogColor = this.scene.background || new THREE.Color(0x87ceeb);
        const near = Math.max(5, 30 * (1 - fogDensity));
        const far = Math.max(20, 80 * (1 - fogDensity * 0.7));
        this.scene.fog = new THREE.Fog(fogColor, near, far);
      }
    }
    
    // 20261231：天气总开关已下移到「场景配置」的勾选项（默认不选=禁用，另有显式禁用项）。
    // 这里不再读顶层 #disableWeatherChk；有 weather 参数就按 weather-presets 真实渲染天空/雾/粒子，
    // 颗粒为细线雨丝与微小雪点，不遮挡人物。
    const weather = applyWeatherEnvironment(THREE, this.scene, this.ambientLight, sceneParams.weather);

    // ★ Wave8-B 重构：场景专属默认氛围查表（取代 Wave7 末尾那串 if/else）
    //   历史：此前 5 个新 case 的注释都写"压暗交给环境段"，但环境段只看
    //   time/weather，导致 throne_room / underground_bridge 默认走亮蓝天，
    //   Wave7 临时在 weather 之后插了 if/else 兜底。现统一改查表：
    //   加新场景 = 往文件顶部 SCENE_ENV_MAP 加一行，不动本函数逻辑。
    //   仅当用户未显式指定 time/weather 时生效；查不到 sceneType（含 temple）
    //   直接沿用上面 time/weather 分支结果。
    if (!sceneParams.time && !sceneParams.weather) {
      const _sceneEnv = SCENE_ENV_MAP[sceneType];
      if (_sceneEnv) {
        this.scene.background = new THREE.Color(_sceneEnv.background);
        this.scene.fog = new THREE.Fog(_sceneEnv.background, _sceneEnv.fogNear, _sceneEnv.fogFar);
        if (this.ambientLight) this.ambientLight.intensity = _sceneEnv.ambientIntensity;
      }
      // temple 等未列入 SCENE_ENV_MAP 的场景：保留上面 day 分支的亮蓝天，刻意不覆盖
    }

    // 粒子效果：fireflies/dust/embers + 天气粒子（天气颗粒由 weather-presets 统一配置；
    // 不再受顶层禁用开关短路，未选择天气时宏里没有 weather= 自然不会生成降水）
    if (this.particleSystem) {
      const particlePos = new THREE.Vector3(0, this.surfaceY + 2, 0);
      const particles = sceneParams.particles;
      if (particles === 'fireflies' || particles === '萤火虫') {
        this.particleSystem.create('sceneFireflies', 'magic', particlePos, { count: 30, spread: 15 });
      } else if (particles === 'dust' || particles === '尘埃') {
        this.particleSystem.create('sceneDust', 'smoke', particlePos, { count: 20, spread: 20 });
      } else if (particles === 'embers' || particles === '火星') {
        this.particleSystem.create('sceneEmbers', 'spark', particlePos, { count: 20, spread: 10 });
      }
      spawnWeatherParticles(this.particleSystem, weather, this.surfaceY, THREE);
    }
    
    // 设置摄像机到地表高度
    this._resetCamera();
    
    console.log('[AnimationEngine] 场景生成完成:', sceneType, sceneParams);
  }

  _onStop() {
    this.timeline.stop();
    this.isPlaying = false;
    this._onBack();
  }

  _onPause() {
    this.timeline.pause();
    this.isPaused = true;
    document.getElementById('pauseBtn').style.display = 'none';
    document.getElementById('resumeBtn').style.display = 'inline-flex';
  }

  _onResume() {
    this.timeline.resume();
    this.isPaused = false;
    // 重置时钟，避免暂停期间积累的时间导致跳帧
    this.clock.start();
    document.getElementById('pauseBtn').style.display = 'inline-flex';
    document.getElementById('resumeBtn').style.display = 'none';
  }

  _onBack() {
    this.timeline.stop();
    this.isPlaying = false;
    this.isPaused = false;
    
    // 显示配置面板，隐藏控制栏
    document.getElementById('configPanel').style.display = 'flex';
    document.getElementById('controlsBar').style.display = 'none';
    const sl = document.getElementById('sceneLabel'); if (sl) sl.style.display = 'none';
    document.getElementById('generateBtn').style.display = 'inline-flex';
    document.getElementById('stopBtn').style.display = 'none';
    document.getElementById('pauseBtn').style.display = 'inline-flex';
    document.getElementById('resumeBtn').style.display = 'none';
    
    // 清理场景
    this.characterMgr.clear();
    this._clearArmor();
    this.subtitleSystem.hide();
    this.particleSystem.clear();
    
    // 重置视角
    this._resetCamera();
  }

  /**
   * 切换视角模式
   * 第三人称 -> 自由视角 -> 第三人称
   */
  _toggleViewMode() {
    const sy = this.surfaceY ?? 0;
    if (this.viewMode === 'third-person') {
      this.viewMode = 'top-down';
      // 俯视视角：从正上方看（v4 体量收窄高度，仍覆盖整片活动区）
      this.camera.position.set(0, sy + 14, 0.01);
      this.camera.lookAt(0, sy, 0);
      this.cameraCtrl.stop();
    } else if (this.viewMode === 'top-down') {
      this.viewMode = 'side-view';
      // 侧视角：平视，v4 小体素近距离侧拍
      this.camera.position.set(0, sy + 1.8, 9);
      this.camera.lookAt(0, sy + V4_MID_ABOVE_FEET, 0);
      this.cameraCtrl.stop();
    } else {
      this.viewMode = 'third-person';
      this._resetCamera();
    }
    
    // 更新按钮提示
    const viewToggleBtn = document.getElementById('viewToggleBtn');
    if (viewToggleBtn) {
      const labels = {
        'third-person': '第三人称',
        'top-down': '俯视',
        'side-view': '侧视',
      };
      viewToggleBtn.title = '当前：' + labels[this.viewMode];
      const span = viewToggleBtn.querySelector('span');
      if (span) span.textContent = labels[this.viewMode];
    }
    
    console.log('[AnimationEngine] 视角切换为:', this.viewMode);
  }

  /**
   * 重置相机到默认第三人称视角
   * 从斜上方45度俯视两个角色的互动区域
   */
  _resetCamera() {
    const sy = this.surfaceY ?? 0; // 地表高度
    // 第三人称视角：v4 小体素，距地面约 3.2 格高、距角色 7.5 格远，看向角色全身中心
    this.camera.position.set(0, sy + 3.2, 7.5);
    this.camera.lookAt(0, sy + V4_MID_ABOVE_FEET, 0);
    this.cameraCtrl.stop();
    this.cameraCtrl.currentLookAt.set(0, sy + V4_MID_ABOVE_FEET, 0);
  }

  /**
   * 初始化镜头控制面板
   */
  _initCameraPanel() {
    const cameraPanelBtn = document.getElementById('cameraPanelBtn');
    const cameraPanel = document.getElementById('cameraPanel');
    const closeCameraPanel = document.getElementById('closeCameraPanel');
    const applyCameraBtn = document.getElementById('applyCameraBtn');
    const generateCameraMacroBtn = document.getElementById('generateCameraMacroBtn');
    const applyCameraMacroBtn = document.getElementById('applyCameraMacroBtn');
    const cameraMacroEditor = document.getElementById('cameraMacroEditor');
    const cameraTimeline = document.getElementById('cameraTimeline');
    const cameraTimelineSlider = document.getElementById('cameraTimelineSlider');
    const cameraTimelineCurrent = document.getElementById('cameraTimelineCurrent');
    const cameraTimelineTotal = document.getElementById('cameraTimelineTotal');

    // 显示/隐藏面板
    if (cameraPanelBtn && cameraPanel) {
      cameraPanelBtn.addEventListener('click', () => {
        cameraPanel.style.display = cameraPanel.style.display === 'none' ? 'block' : 'none';
      });
    }

    if (closeCameraPanel && cameraPanel) {
      closeCameraPanel.addEventListener('click', () => {
        cameraPanel.style.display = 'none';
      });
    }

    // W-03：主角换装面板的主界面入口（与镜头面板并列，互不遮挡）。
    this._bindCharPanel();

    // 滑块实时更新数值显示
    const sliders = [
      { id: 'cameraDistance', valId: 'cameraDistanceVal', suffix: '' },
      { id: 'cameraElevation', valId: 'cameraElevationVal', suffix: '°' },
      { id: 'cameraAzimuth', valId: 'cameraAzimuthVal', suffix: '°' },
      { id: 'orbitRadiusX', valId: 'orbitRadiusXVal', suffix: '' },
      { id: 'orbitRadiusZ', valId: 'orbitRadiusZVal', suffix: '' },
      { id: 'orbitSpeed', valId: 'orbitSpeedVal', suffix: 's' },
      { id: 'cameraLookAtY', valId: 'cameraLookAtYVal', suffix: '' },
    ];

    sliders.forEach(({ id, valId, suffix }) => {
      const slider = document.getElementById(id);
      const valSpan = document.getElementById(valId);
      if (slider && valSpan) {
        slider.addEventListener('input', () => {
          valSpan.textContent = slider.value + suffix;
          // 播放中实时更新相机
          if (this.isPlaying && !this.isPaused) {
            this._applyCameraSettings();
          }
        });
      }
    });

    // 轨道类型切换
    const orbitTypeSelect = document.getElementById('cameraOrbitType');
    const orbitParamsGroup = document.getElementById('orbitParamsGroup');
    const orbitZParamsGroup = document.getElementById('orbitZParamsGroup');
    const orbitSpeedGroup = document.getElementById('orbitSpeedGroup');

    if (orbitTypeSelect) {
      orbitTypeSelect.addEventListener('change', () => {
        const showOrbitParams = orbitTypeSelect.value !== 'none';
        if (orbitParamsGroup) orbitParamsGroup.style.display = showOrbitParams ? 'block' : 'none';
        if (orbitSpeedGroup) orbitSpeedGroup.style.display = showOrbitParams ? 'block' : 'none';
        
        // 椭圆轨道显示Z半径
        const showZParams = orbitTypeSelect.value === 'elliptical';
        if (orbitZParamsGroup) orbitZParamsGroup.style.display = showZParams ? 'block' : 'none';
      });
    }

    // 应用按钮
    if (applyCameraBtn) {
      applyCameraBtn.addEventListener('click', () => {
        this._applyCameraSettings();
      });
    }

    // 录制按钮
    const cameraRecordBtn = document.getElementById('cameraRecordBtn');
    if (cameraRecordBtn) {
      cameraRecordBtn.addEventListener('click', () => {
        if (this._isRecordingCamera) {
          this._stopCameraRecording();
          cameraRecordBtn.textContent = '⏺ 录制';
          cameraRecordBtn.style.background = '#374151';
        } else {
          this._startCameraRecording();
          cameraRecordBtn.textContent = '⏹ 停止';
          cameraRecordBtn.style.background = '#991b1b';
        }
      });
    }

    // 生成镜头宏命令按钮
    if (generateCameraMacroBtn && cameraMacroEditor) {
      generateCameraMacroBtn.addEventListener('click', () => {
        this._generateCameraMacroFromSettings();
      });
    }

    // 应用镜头宏命令按钮
    if (applyCameraMacroBtn && cameraMacroEditor) {
      applyCameraMacroBtn.addEventListener('click', () => {
        this._applyCameraMacro();
      });
    }

    // 时间线滑块
    if (cameraTimelineSlider) {
      cameraTimelineSlider.addEventListener('input', () => {
        const time = parseFloat(cameraTimelineSlider.value);
        this._seekCameraTimeline(time);
      });
    }

    // 初始化时间线显示
    this._updateCameraTimelineDisplay();

    // 标签页切换
    const cameraTabs = document.querySelectorAll('.camera-tab');
    const cameraTabContents = document.querySelectorAll('.camera-tab-content');
    cameraTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        cameraTabs.forEach(t => t.classList.remove('active'));
        cameraTabContents.forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        const tabId = tab.dataset.tab + 'Tab';
        const content = document.getElementById(tabId);
        if (content) content.classList.add('active');
      });
    });

    // 视角模式按钮
    const viewModeBtns = document.querySelectorAll('.view-mode-btn');
    viewModeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        viewModeBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.viewMode = btn.dataset.mode;
        if (this.isPlaying) this._applyViewMode();
      });
    });

    // 自动生成镜头按钮
    const autoGenerateCameraBtn = document.getElementById('autoGenerateCameraBtn');
    if (autoGenerateCameraBtn) {
      autoGenerateCameraBtn.addEventListener('click', () => {
        this._autoGenerateCameraTimeline();
      });
    }

    // 解析镜头宏命令按钮
    const parseCameraMacroBtn = document.getElementById('parseCameraMacroBtn');
    if (parseCameraMacroBtn && cameraMacroEditor) {
      parseCameraMacroBtn.addEventListener('click', () => {
        this._parseAndApplyCameraMacro();
      });
    }

    // 初始化指南文本
    const guideText = document.getElementById('cameraGuideText');
    if (guideText && this.cameraMacroSystem) {
      guideText.textContent = this.cameraMacroSystem.getGuide();
    }
    
    // 初始化多机位面板
    this._initMultiCameraPanel();
  }

  /**
   * 初始化多机位面板
   */
  _initMultiCameraPanel() {
    // 机位启用/禁用复选框
    const enableCheckboxes = document.querySelectorAll('.mc-enable');
    enableCheckboxes.forEach(cb => {
      cb.addEventListener('change', () => {
        const trackId = cb.dataset.trackId;
        const trackEl = cb.closest('.mc-track');
        this.multiCamTimeline.setTrackEnabled(trackId, cb.checked);
        if (trackEl) {
          trackEl.classList.toggle('disabled', !cb.checked);
        }
        this._renderMultiCamTracks();
      });
    });

    // 切换模式按钮
    const modeBtns = document.querySelectorAll('.mc-mode-btn');
    modeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        modeBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.switchMode = btn.dataset.mode;
      });
    });

    // 自动分配按钮
    const autoAssignBtn = document.getElementById('autoAssignCamerasBtn');
    if (autoAssignBtn) {
      autoAssignBtn.addEventListener('click', () => {
        this._autoAssignMultiCam();
      });
    }
  }

  /**
   * 渲染多机位轨道
   */
  _renderMultiCamTracks() {
    const totalDur = this.multiCamTimeline.totalDuration || 30;
    
    // 更新标尺
    const rulerEnd = document.getElementById('mcRulerEnd');
    if (rulerEnd) rulerEnd.textContent = totalDur.toFixed(0) + 's';

    const tracks = this.multiCamTimeline.getAllTracks();
    for (const track of tracks) {
      const segsContainer = document.getElementById('mcSegs-' + track.id);
      const durEl = document.getElementById('mcDur-' + track.id);
      if (!segsContainer) continue;

      segsContainer.innerHTML = '';
      const segs = this.multiCamTimeline.segments[track.id] || [];
      let totalTrackDur = 0;

      for (const seg of segs) {
        const segEl = document.createElement('div');
        segEl.className = 'mc-segment';
        const leftPct = (seg.start / totalDur) * 100;
        const widthPct = Math.max(((seg.end - seg.start) / totalDur) * 100, 1);
        segEl.style.left = leftPct + '%';
        segEl.style.width = widthPct + '%';
        segEl.style.background = track.color;
        segEl.style.color = track.color;
        segEl.textContent = (seg.end - seg.start).toFixed(1) + 's';
        segEl.dataset.trackId = track.id;
        segEl.dataset.start = seg.start;
        segEl.dataset.end = seg.end;
        segEl.title = `${track.name}: ${seg.start.toFixed(1)}s - ${seg.end.toFixed(1)}s`;

        // 拖动调整边界
        segEl.addEventListener('mousedown', (e) => {
          this._startSegmentDrag(e, track.id, seg);
        });

        segsContainer.appendChild(segEl);
        totalTrackDur += (seg.end - seg.start);
      }

      if (durEl) {
        durEl.textContent = totalTrackDur.toFixed(1) + 's';
      }
    }
  }

  /**
   * 开始拖动段落边界
   */
  _startSegmentDrag(e, trackId, seg) {
    e.preventDefault();
    const segEl = e.currentTarget;
    segEl.classList.add('dragging');
    
    const barEl = document.getElementById('mcBar-' + trackId);
    if (!barEl) return;
    
    const barRect = barEl.getBoundingClientRect();
    const totalDur = this.multiCamTimeline.totalDuration;
    
    const onMove = (ev) => {
      const x = ev.clientX - barRect.left;
      const timeAtX = Math.max(0, Math.min(totalDur, (x / barRect.width) * totalDur));
      // 找到这个段落在该轨道中的索引
      const segs = this.multiCamTimeline.segments[trackId];
      const segIdx = segs.indexOf(seg);
      if (segIdx >= 0) {
        this.multiCamTimeline.adjustSegmentBoundary(trackId, segIdx, timeAtX);
        this._renderMultiCamTracks();
      }
    };
    
    const onUp = () => {
      segEl.classList.remove('dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  /**
   * 自动从时间线事件分配多机位
   */
  _autoAssignMultiCam() {
    if (!this.timeline || !this.timeline.events) {
      // 没有时间线，使用默认分配
      this.multiCamTimeline._createDefaultAllocation();
    } else {
      const camEvents = this.timeline.events.filter(e =>
        e.action.type === 'camera_move' || e.action.type === 'camera_orbit'
      );
      const totalDur = this.timeline.totalDuration || this.timeline.duration || 30;
      this.multiCamTimeline.loadFromCameraEvents(
        camEvents.map(e => ({ time: e.time, action: e.action })),
        totalDur
      );
    }
    this._renderMultiCamTracks();
  }

  /** 轨道拖拽重排序 */
  _initTrackReorder() {
    const container = document.querySelector('.mc-tracks-container');
    if (!container) return;
    let dragSrc = null;
    container.addEventListener('dragstart', e => {
      const bar = e.target.closest('.mc-track-bar');
      if (!bar) return;
      dragSrc = bar;
      bar.style.opacity = '0.4';
      e.dataTransfer.effectAllowed = 'move';
    });
    container.addEventListener('dragend', e => {
      if (dragSrc) dragSrc.style.opacity = '';
      dragSrc = null;
    });
    container.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    container.addEventListener('drop', e => {
      e.preventDefault();
      const target = e.target.closest('.mc-track-bar');
      if (!target || target === dragSrc || !dragSrc) return;
      const bars = [...container.querySelectorAll('.mc-track-bar')];
      const srcIdx = bars.indexOf(dragSrc);
      const tgtIdx = bars.indexOf(target);
      if (srcIdx < tgtIdx) target.after(dragSrc);
      else target.before(dragSrc);
      // 同步启用/禁用顺序到 multiCamTimeline
      this._renderMultiCamTracks();
    });
  }

  /**
   * 更新多机位播放状态
   * 在每帧调用，检测机位切换并执行硬切
   */
  _updateMultiCamDuringPlayback() {
    if (!this.timeline || !this.timeline.playing) return;
    
    const currentTime = this.timeline.currentTime;
    const prevTime = this.prevPlaybackTime;
    this.prevPlaybackTime = currentTime;

    // 检测机位切换
    const switchInfo = this.multiCamTimeline.detectSwitch(currentTime, prevTime);
    
    if (switchInfo.switched) {
      const params = switchInfo.params;
      const track = this.multiCamTimeline.getTrackConfig(switchInfo.toTrack);
      
      if (this.switchMode === 'cut') {
        // 硬切：立即跳转到新机位
        this.cameraCtrl.hardCut(params.pos, params.lookAt, params.fov || 50);
      } else if (this.switchMode === 'fade') {
        // 淡入淡出：短暂黑屏后切换
        if (this.fadeEffect) {
          this.fadeEffect.fadeOut(0.15).then(() => {
            this.cameraCtrl.hardCut(params.pos, params.lookAt, params.fov || 50);
            this.fadeEffect.fadeIn(0.15);
          });
        } else {
          this.cameraCtrl.hardCut(params.pos, params.lookAt, params.fov || 50);
        }
      } else {
        // 平滑过渡：0.3s快速过渡
        this.cameraCtrl.quickTransition(params.pos, params.lookAt, params.fov || 50, 0.3);
      }

      // 更新UI显示
      this._updateMultiCamActiveDisplay(switchInfo, track);
    }

    // 更新播放头位置
    const totalDur = this.multiCamTimeline.totalDuration;
    const playhead = document.getElementById('mcPlayhead');
    if (playhead && totalDur > 0) {
      playhead.style.left = ((currentTime / totalDur) * 100) + '%';
    }

    // 高亮当前活跃段落
    this._highlightActiveSegment(currentTime);
  }

  /**
   * 更新多机位活跃机位显示
   */
  _updateMultiCamActiveDisplay(switchInfo, track) {
    const badge = document.getElementById('mcActiveBadge');
    const detail = document.getElementById('mcActiveDetail');
    
    if (badge) {
      badge.textContent = switchInfo.toName;
      badge.style.background = track ? track.color : '#4ade80';
      badge.style.color = '#052e16';
    }
    
    if (detail) {
      const params = switchInfo.params;
      const posStr = Array.isArray(params.pos) ? 
        params.pos.map(v => v.toFixed(1)).join(', ') : '0, 0, 0';
      detail.textContent = `切换: ${switchInfo.fromName} → ${switchInfo.toName} | 位置: (${posStr})`;
    }
  }

  /**
   * 高亮当前活跃段落
   */
  _highlightActiveSegment(time) {
    const active = this.multiCamTimeline.getActiveCameraAtTime(time);
    
    // 移除所有active类
    document.querySelectorAll('.mc-segment').forEach(el => el.classList.remove('active'));
    
    // 添加到当前活跃段落
    if (active) {
      const segs = document.querySelectorAll(`.mc-segment[data-track-id="${active.trackId}"]`);
      for (const el of segs) {
        const start = parseFloat(el.dataset.start);
        const end = parseFloat(el.dataset.end);
        if (time >= start && time < end) {
          el.classList.add('active');
          break;
        }
      }
    }
  }

  /**
   * 应用镜头设置
   */
  _applyCameraSettings() {
    const sy = this.surfaceY ?? 0;
    
    // 读取参数
    const distance = parseFloat(document.getElementById('cameraDistance')?.value || 20);
    const elevationDeg = parseFloat(document.getElementById('cameraElevation')?.value || 30);
    const azimuthDeg = parseFloat(document.getElementById('cameraAzimuth')?.value || 45);
    const lookAtY = parseFloat(document.getElementById('cameraLookAtY')?.value) || ((this.surfaceY ?? 0) + V4_MID_ABOVE_FEET);
    const orbitType = document.getElementById('cameraOrbitType')?.value || 'none';
    
    // 转换为弧度
    const elevation = elevationDeg * Math.PI / 180;
    const azimuth = azimuthDeg * Math.PI / 180;
    
    // 注视点
    const lookAt = [0, lookAtY, 0];
    
    // 根据轨道类型设置镜头
    if (orbitType === 'none') {
      // 极坐标定位
      this.cameraCtrl.setPolar(lookAt, distance, azimuth, elevation, 1.5);
    } else if (orbitType === 'circular') {
      // 圆形环绕
      const radiusX = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      const height = lookAtY + distance * Math.sin(elevation);
      // Wave8·C：圆形环绕是"持续转盘检视"模式（滑块文案=环绕周期；与椭圆/螺旋分支同为无限转），
      // 显式传 revolutions=null 保住旧的持续旋转 UX。不回退全局默认 1（cinematic.js:316）。
      this.cameraCtrl.orbit(lookAt, radiusX, height, speed, azimuth, null);
    } else if (orbitType === 'elliptical') {
      // 椭圆环绕
      const radiusX = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const radiusZ = parseFloat(document.getElementById('orbitRadiusZ')?.value || 15);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      const height = lookAtY + distance * Math.sin(elevation);
      this.cameraCtrl.orbitEllipse(lookAt, radiusX, radiusZ, height, speed, azimuth, 0);
    } else if (orbitType === 'spiral') {
      // 螺旋升降
      const radius = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      const startHeight = sy + 5;
      const endHeight = sy + 30;
      this.cameraCtrl.spiral(lookAt, radius, startHeight, endHeight, speed, 2);
    }
    
    console.log('[Camera] 应用设置:', { distance, elevationDeg, azimuthDeg, orbitType, lookAtY });
    
    // 录制镜头命令
    if (this.isCameraRecording && this.timeline && this.timeline.playing) {
      const t = this.timeline.currentTime;
      let macroLine;
      if (orbitType === 'none') {
        const camX = lookAtY + distance * Math.cos(elevation) * Math.sin(azimuth);
        const camY = lookAtY + distance * Math.sin(elevation);
        const camZ = distance * Math.cos(elevation) * Math.cos(azimuth);
        macroLine = `${t.toFixed(1)}: move to=${camX.toFixed(1)},${camY.toFixed(1)},${camZ.toFixed(1)} lookAt=0,${lookAtY.toFixed(1)},0 dur=0.5`;
      } else {
        const radiusX = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
        const radiusZ = parseFloat(document.getElementById('orbitRadiusZ')?.value || radiusX);
        const height = lookAtY + distance * Math.sin(elevation);
        const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
        macroLine = `${t.toFixed(1)}: orbit center=0,${lookAtY.toFixed(1)},0 radiusX=${radiusX} radiusZ=${radiusZ} height=${height.toFixed(1)} speed=${speed}`;
      }
      this.cameraRecording.push(macroLine);
      this._updateRecordingDisplay();
    }
  }

  /**
   * 从当前设置生成镜头宏命令
   */
  _generateCameraMacroFromSettings() {
    const cameraMacroEditor = document.getElementById('cameraMacroEditor');
    if (!cameraMacroEditor) return;

    // 从当前滑块设置生成宏命令
    const distance = parseFloat(document.getElementById('cameraDistance')?.value || 20);
    const elevationDeg = parseFloat(document.getElementById('cameraElevation')?.value || 30);
    const azimuthDeg = parseFloat(document.getElementById('cameraAzimuth')?.value || 45);
    const lookAtY = parseFloat(document.getElementById('cameraLookAtY')?.value) || ((this.surfaceY ?? 0) + V4_MID_ABOVE_FEET);
    const orbitType = document.getElementById('cameraOrbitType')?.value || 'none';

    let macroText = '[镜头]\n';
    macroText += `0-2s: move to=(0,${lookAtY + distance},${distance}) lookAt=(0,${lookAtY},0)\n`;

    if (orbitType === 'circular') {
      const radiusX = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      macroText += `2-${2 + speed}s: orbit center=(0,${lookAtY},0) radius=${radiusX} height=${lookAtY + distance * Math.sin(elevationDeg * Math.PI / 180)} 360°\n`;
    } else if (orbitType === 'elliptical') {
      const radiusX = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const radiusZ = parseFloat(document.getElementById('orbitRadiusZ')?.value || 15);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      macroText += `2-${2 + speed}s: orbitEllipse center=(0,${lookAtY},0) radiusX=${radiusX} radiusZ=${radiusZ} height=${lookAtY + distance * Math.sin(elevationDeg * Math.PI / 180)} 360°\n`;
    } else if (orbitType === 'spiral') {
      const radius = parseFloat(document.getElementById('orbitRadiusX')?.value || 20);
      const speed = parseFloat(document.getElementById('orbitSpeed')?.value || 8);
      macroText += `2-${2 + speed}s: spiral center=(0,${lookAtY},0) radius=${radius} startHeight=${this.surfaceY + 5} endHeight=${this.surfaceY + 30}\n`;
    }

    cameraMacroEditor.value = macroText;
    console.log('[Camera] 生成宏命令:', macroText);
  }

  /**
   * 应用镜头宏命令
   */
  _applyCameraMacro() {
    const cameraMacroEditor = document.getElementById('cameraMacroEditor');
    if (!cameraMacroEditor) return;

    const macroText = cameraMacroEditor.value;
    try {
      const result = this.cameraMacroSystem.parseMacro(macroText);
      console.log('[Camera] 解析宏命令成功，事件数:', result.events.length);
      
      // 将镜头事件添加到时间线
      if (this.timeline && result.events.length > 0) {
        // 合并镜头事件到现有时间线
        const allEvents = [...this.timeline.events, ...result.events];
        allEvents.sort((a, b) => a.time - b.time);
        this.timeline.load(allEvents);
        console.log('[Camera] 镜头事件已添加到时间线');
      }
      
      // 更新时间线显示
      this._updateCameraTimelineDisplay();
    } catch (error) {
      console.error('[Camera] 解析宏命令失败:', error);
      alert('镜头宏命令格式错误: ' + error.message);
    }
  }

  /**
   * 跳转到时间线的指定时间点
   */
  _seekCameraTimeline(time) {
    const cameraTimelineCurrent = document.getElementById('cameraTimelineCurrent');
    if (cameraTimelineCurrent) {
      cameraTimelineCurrent.textContent = time.toFixed(1);
    }

    // 消灭遗留空架子：真正回溯到指定时间点的镜头/角色状态。
    // 复用 cinematic.js 的 Timeline.seek()——重放 ≤t 的状态型事件（spawn/face/pose/camera_cut）
    // + 快进持续型事件终点（walk 瞬移路径终点、camera_move 瞬移目标位）。
    if (!this.timeline || !this.timeline.events || this.timeline.events.length === 0) {
      console.warn('[Camera] 无时间线事件，无法 seek');
      return;
    }

    // 重建场景基线（清空角色/粒子/字幕），避免重放 spawn_character 时重复出场。
    // 地形（world）保留不清，避免闪屏与昂贵重建——seek 是播放中的回看，不是冷启动。
    this.characterMgr.clear();
    this._clearArmor();
    this.particleSystem.clear();
    this.subtitleSystem.hide();
    this.cameraCtrl.stop();

    // 回溯时间线到目标点
    this.timeline.seek(time);

    // seek 后处于「时间线已加载、暂停在 t 点」状态。
    // 语义与拖动进度条回看一致：画面定格在 t 时刻，等待用户 resume 续播。
    this.isPaused = true;
    const pauseBtn = document.getElementById('pauseBtn');
    const resumeBtn = document.getElementById('resumeBtn');
    if (pauseBtn) pauseBtn.style.display = 'none';
    if (resumeBtn) resumeBtn.style.display = 'inline-flex';
    console.log('[Camera] 跳转到时间点:', time.toFixed(2) + 's');
  }

  /**
   * 更新时间线显示
   */
  _updateCameraTimelineDisplay() {
    const cameraTimelineSlider = document.getElementById('cameraTimelineSlider');
    const cameraTimelineCurrent = document.getElementById('cameraTimelineCurrent');
    const cameraTimelineTotal = document.getElementById('cameraTimelineTotal');
    
    if (!cameraTimelineSlider) return;
    
    // 获取总时长
    const totalDuration = this.timeline ? this.timeline.totalDuration : 10;
    cameraTimelineSlider.max = totalDuration;
    cameraTimelineSlider.value = 0;
    
    if (cameraTimelineCurrent) {
      cameraTimelineCurrent.textContent = '0.0';
    }
    if (cameraTimelineTotal) {
      cameraTimelineTotal.textContent = totalDuration.toFixed(1);
    }
  }

  /**
   * 自动生成镜头时间线（基于当前宏的角色布局）
   */
  _autoGenerateCameraTimeline() {
    if (!this.currentMacro) {
      alert('请先加载或生成一个宏');
      return;
    }
    try {
      const events = [];
      const macro = this.currentMacro;
      const chars = macro.characters || [];
      const dur = macro.duration || 6;

      // 开场镜头：从远处推近
      events.push({ time: 0, action: { type: 'camera_move', to: { x: 0, y: 20, z: 18 }, lookAt: { x: 0, y: 16.5, z: 0 }, duration: 1.5 } });

      // 中景：轨道环绕
      const midTime = dur * 0.3;
      events.push({ time: midTime, action: { type: 'camera_orbit', center: { x: 0, y: 16.5, z: 0 }, height: 21, radius: 10, speed: 0.3, angle: 0 } });

      // 角色特写：推近到角色之间
      const closeUpTime = dur * 0.6;
      const char1Pos = chars[0]?.position || [-3, 0, 0];
      const char2Pos = chars[1]?.position || [3, 0, 0];
      const midX = ((char1Pos[0] + char2Pos[0]) / 2);
      events.push({ time: closeUpTime, action: { type: 'camera_move', to: { x: midX, y: 18, z: 8 }, lookAt: { x: midX, y: 16.5, z: 0 }, duration: 1.5 } });

      // 结束镜头：拉远
      events.push({ time: dur - 1.5, action: { type: 'camera_move', to: { x: 0, y: 22, z: 22 }, lookAt: { x: 0, y: 16.5, z: 0 }, duration: 1.5 } });

      // 将镜头事件添加到时间线
      if (this.timeline) {
        const allEvents = [...this.timeline.events, ...events];
        allEvents.sort((a, b) => a.time - b.time);
        this.timeline.load(allEvents);
      }

      // 更新镜头宏命令编辑器
      const cameraMacroEditor = document.getElementById('cameraMacroEditor');
      if (cameraMacroEditor && this.cameraMacroSystem) {
        const cameraActions = events.map(e => ({
          startTime: e.time,
          endTime: e.time + (e.action.duration || 2),
          type: e.action.type,
          params: e.action
        }));
        cameraMacroEditor.value = this.cameraMacroSystem.generateMacro(cameraActions);
      }

      this._updateCameraTimelineDisplay();
      console.log('[Camera] 自动生成镜头时间线，事件数:', events.length);
    } catch (error) {
      console.error('[Camera] 自动生成镜头失败:', error);
    }
  }

  /**
   * 解析并应用镜头宏命令
   */
  _parseAndApplyCameraMacro() {
    this._applyCameraMacro();
  }

  /**
   * 应用视角模式
   */
  _applyViewMode() {
    if (!this.camera) return;
    const surfaceY = this.surfaceY ?? 0;
    const chars = this.characterMgr ? [...this.characterMgr.characters.values()] : [];
    let centerX = 0, centerZ = 0;
    if (chars.length > 0) {
      chars.forEach(c => {
        centerX += c.group.position.x;
        centerZ += c.group.position.z;
      });
      centerX /= chars.length;
      centerZ /= chars.length;
    }

    switch (this.viewMode) {
      case 'third-person':
        this.camera.position.set(centerX, surfaceY + 3.2, centerZ + 7.5);
        this.camera.lookAt(centerX, surfaceY + V4_MID_ABOVE_FEET, centerZ);
        break;
      case 'top-down':
        this.camera.position.set(centerX, surfaceY + 14, centerZ + 0.1);
        this.camera.lookAt(centerX, surfaceY, centerZ);
        break;
      case 'side-view':
        this.camera.position.set(centerX + 9, surfaceY + 1.8, centerZ);
        this.camera.lookAt(centerX, surfaceY + V4_MID_ABOVE_FEET, centerZ);
        break;
      case 'first-person':
        if (chars.length > 0) {
          const firstChar = chars[0];
          const pos = firstChar.group.position;
          this.camera.position.set(pos.x, surfaceY + V4_EYE_ABOVE_FEET, pos.z);
          const lookTarget = chars.length > 1 ? chars[1].group.position : new THREE.Vector3(pos.x, surfaceY + V4_MID_ABOVE_FEET, pos.z - 5);
          this.camera.lookAt(lookTarget.x, surfaceY + V4_MID_ABOVE_FEET, lookTarget.z);
        }
        break;
    }
  }

  /**
   * 播放开始时初始化镜头时间线
   */
  _initCameraTimelineForPlayback(events, duration) {
    // 兼容旧调用：只传一个参数时，第一个参数视为 duration
    if (duration === undefined && typeof events === 'number') {
      duration = events;
    }
    const dur = Number(duration || 6);
    const slider = document.getElementById('cameraTimelineSlider');
    const total = document.getElementById('cameraTimelineTotal');
    if (slider) {
      slider.max = dur;
      slider.value = 0;
      slider.step = 0.1;
    }
    if (total) {
      total.textContent = dur.toFixed(1) + 's';
    }

    // 收集时间线中的镜头事件，生成宏命令文本
    if (this.timeline && this.cameraMacroSystem) {
      const cameraEvents = this.timeline.events.filter(
        e => e.action.type === 'camera_move' || e.action.type === 'camera_orbit'
      );
      const cameraActions = cameraEvents.map(e => ({
        startTime: e.time,
        endTime: e.time + (e.action.duration || 2),
        type: e.action.type,
        params: e.action
      }));

      const editor = document.getElementById('cameraMacroEditor');
      if (editor) {
        editor.value = this.cameraMacroSystem.generateMacro(cameraActions);
      }

      // 生成时间线可视化条
      this._renderCameraTimelineVisual(cameraEvents, duration);
    }
    
    // 初始化多机位系统
    if (this.timeline && this.timeline.events) {
      const camEvents = this.timeline.events.filter(e =>
        e.action.type === 'camera_move' || e.action.type === 'camera_orbit'
      );
      this.multiCamTimeline = new MultiCameraTimeline(duration);
      this.multiCamTimeline.loadFromCameraEvents(
        camEvents.map(e => ({ time: e.time, action: e.action })),
        duration
      );
      this.prevPlaybackTime = 0;
      this._currentActiveCamId = null;
      this._renderMultiCamTracks();
    }
  }

  /**
   * 渲染镜头时间线可视化条
   */
  _renderCameraTimelineVisual(cameraEvents, duration) {
    const container = document.getElementById('cameraTimelineVisual');
    if (!container) return;
    container.innerHTML = '';

    const colors = {
      'camera_move': '#4a9eff',
      'camera_orbit': '#ff6b6b'
    };

    cameraEvents.forEach((e, i) => {
      const bar = document.createElement('div');
      bar.className = 'timeline-bar';
      const dur = e.action.duration || 2;
      const left = (e.time / duration) * 100;
      const width = Math.max((dur / duration) * 100, 2);
      bar.style.left = left + '%';
      bar.style.width = width + '%';
      bar.style.backgroundColor = colors[e.action.type] || '#4a9eff';
      bar.title = `t=${e.time.toFixed(1)}s ${e.action.type} dur=${dur.toFixed(1)}s`;

      // 播放指针到达时高亮
      bar.dataset.startTime = e.time;
      bar.dataset.endTime = e.time + dur;
      bar.dataset.index = i;
      container.appendChild(bar);
    });
  }

  /**
   * 初始化场景选择器
   */
  _initSceneSelector() {
    const editorContent = document.getElementById('sceneEditorContent');

    // 20261231：整条「场景配置」横条本身点击（或 Enter/Space）展开/收起，不设独立按钮。
    this._bindCollapsibleHeader('sceneEditorHeader', 'sceneEditorContent', () => this._renderStudioScenePanel());

    // ★ 第210轮·一句话场景入口（故事描述 → 场景配置 → 影棚）
    this._initSceneIntent();

    // ── 20261231：场景配置折叠页 = 影棚预读代码 + 启用开关 + 天气 ──────────
    // 旧的「场景类型/参数/可选物件/应用场景」已移除：影棚布景以固定/动态地皮与真实
    // 建筑为真源，由本面板从影棚存档预读成 [场景] 代码，再用一个勾选决定是否介入播放。
    const studioChk = document.getElementById('useStudioSceneChk');
    if (studioChk) {
      const hasData = !!readStudioSceneRaw();
      const pref = readStudioEnabledPreference();
      const initialEnabled = hasData && (pref === null ? true : pref);
      studioChk.checked = initialEnabled;
      studioChk.disabled = !hasData;
      this._studioBridgeReady = true;
      this._renderStudioScenePanel();

      studioChk.addEventListener('change', () => {
        const hasStudioData = !!readStudioSceneRaw();
        if (studioChk.checked && !hasStudioData) {
          studioChk.checked = false;
          this._setMacroStudioFlag(false, { status: false });
          this._renderStudioScenePanel('⚠ 影棚还没有保存过场景，请先点「去影棚布置场景」并保存', 'warn');
          return;
        }
        this._setMacroStudioFlag(studioChk.checked);
      });
    }

    // 天气勾选组（20261231：替代下拉框；单选互斥、默认全不选、显式“禁用天气”；只写独立配置，不改窗口3宏）
    const weatherChecks = document.getElementById('sceneWeatherChecks');
    if (weatherChecks) {
      weatherChecks.querySelectorAll('input[type="checkbox"][data-weather]').forEach((input) => {
        input.addEventListener('change', () => {
          const val = input.getAttribute('data-weather');
          const cur = this._getSceneWeatherState();
          if (input.checked) this._setPanelWeather(val);
          else if (val === cur) this._setPanelWeather('');
          else this._renderStudioScenePanel();
        });
      });
    }

    // 重新预读（影棚在另一标签页保存后，点一下即可刷新摘要/代码，不必整页刷新）
    const studioRefreshBtn = document.getElementById('studioSceneRefreshBtn');
    if (studioRefreshBtn) {
      studioRefreshBtn.addEventListener('click', () => {
        this._studioPanelCache = null;
        if (readStudioSceneRaw()) {
          this._renderStudioScenePanel('↻ 已重新预读影棚存档，代码与布景摘要已更新（仅刷新预读，不改窗口3宏）', 'ok');
        } else {
          this._renderStudioScenePanel();
        }
      });
    }

    // 场景配置导向按钮：不再是“去影棚”，改为「使用场景去剪辑台」→ 读取本面板场景配置进剪辑台播放。
    const studioSceneBtn = document.getElementById('studioSceneBtn');
    if (studioSceneBtn) {
      studioSceneBtn.addEventListener('click', () => {
        const macroEl = document.getElementById('macroInput');
        const text = macroEl ? macroEl.value : '';
        if (!text || !text.trim()) {
          alert('宏语言为空：请先在窗口3填写宏语言或选择预设，再使用场景去剪辑台。');
          return;
        }
        this._openCutPlayerAndImport(text.trim(), studioSceneBtn, null, { applySceneConfig: true });
      });
    }

    // 面板展开时，从影棚切回本页 / 其他标签页保存存档 → 自动重读（缓存按 raw 指纹失效）
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        if (editorContent && editorContent.style.display !== 'none' && !this.isPlaying) this._renderStudioScenePanel();
      });
      window.addEventListener('storage', (e) => {
        if (e.key === 'voxel_studio_data' || e.key === 'voxel_studio_scene_enabled' || e.key === 'voxel_studio_truncated' || e.key === 'voxel_scene_weather_config') {
          this._studioPanelCache = null;
          this._renderStudioScenePanel();
        }
      });
    }
  }

  /**
   * 应用场景设置
   */
  _applySceneSettings() {
    // ★ 第210轮·修第一断点：原实现写 `@scene{}` 块，但全仓零解析器读它
    //   （macro-system.js 的 parseMacroLanguage 只认 `[场景]` 区块里的 `type=` 行，
    //     macroToLanguage 序列化也只输出 type=）⇒「应用场景」对播放链路完全无效。
    //   现改为写 `[场景] type=` 行（播放链路唯一消费的格式）。
    //   params/objects 转为注释行保留（不丢用户输入，也不造无消费者区块）。
    // ★ 顺带修拼写不一致：HTML option 已统一为 plains，这里再兼容旧值 plain。
    const rawType = (document.getElementById('sceneType')?.value || 'plains');
    const sceneType = rawType === 'plain' ? 'plains' : rawType;
    const sceneParamsText = document.getElementById('sceneParams')?.value || '{}';
    const statusEl = document.getElementById('sceneIntentStatus');

    // 解析场景参数
    let sceneParams = {};
    let paramsInvalid = false;
    try {
      const parsed = sceneParamsText.trim() ? JSON.parse(sceneParamsText) : {};
      sceneParams = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
      paramsInvalid = true;
      console.warn('[Scene] 场景参数解析失败:', e);
    }

    // 影棚注入开关：勾选且有影棚存档时，在 [场景] 追加 studio=1。
    // studio=1 是独立于 type 的叠加开关：剪辑台仍生成所选算法场景，再把影棚地图叠加进去，
    // 与主页面 _shouldInjectStudio()「用影棚布置的地图作背景」语义一致。
    const studioChk = document.getElementById('useStudioSceneChk');
    let hasStudioData = false;
    try { hasStudioData = !!localStorage.getItem('voxel_studio_data'); } catch (e) { /* 隐私模式 */ }
    const studioMissing = !!(studioChk && studioChk.checked && !hasStudioData);
    if (studioMissing) {
      // 无影棚存档时不让开关继续显示为「已开启」，否则宏里没有 studio=1 却显示勾选，语义矛盾
      studioChk.checked = false;
    }
    const useStudio = !!(studioChk && studioChk.checked && hasStudioData);
    const effectiveType = sceneType;

    // 获取选中的物件
    const objectCheckboxes = document.querySelectorAll('.scene-objects .scene-object-item input[type="checkbox"]');
    const selectedObjects = [];
    objectCheckboxes.forEach(cb => {
      if (cb.checked) {
        selectedObjects.push(cb.value);
      }
    });

    console.log('[Scene] 应用场景:', { sceneType, effectiveType, sceneParams, selectedObjects });

    // 更新宏语言中的场景配置（写 [场景] 区块，播放链路可消费）
    const macroInput = document.getElementById('macroInput');
    let macroText = macroInput ? macroInput.value : '';
    // 场景参数里 parseMacroLanguage 真正消费的标量键写成 [场景] 行；未知键仍留在注释里
    const sceneParamLines = [];
    const overwriteKeys = new Set();
    let appliedTime = null;
    if (!paramsInvalid) {
      const rawTime = sceneParams.timeOfDay ?? sceneParams.time;
      if (typeof rawTime === 'string' && rawTime.trim()) {
        appliedTime = rawTime.trim();
        sceneParamLines.push(`time=${appliedTime}`);
        overwriteKeys.add('time');
      }
      if (typeof sceneParams.weather === 'string' && sceneParams.weather.trim()) {
        sceneParamLines.push(`weather=${sceneParams.weather.trim()}`);
        overwriteKeys.add('weather');
      }
      if (typeof sceneParams.particles === 'string' && sceneParams.particles.trim()) {
        sceneParamLines.push(`particles=${sceneParams.particles.trim()}`);
        overwriteKeys.add('particles');
      }
      for (const numKey of ['fog', 'duration', 'rate']) {
        const v = sceneParams[numKey];
        if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) {
          sceneParamLines.push(`${numKey}=${Number(v)}`);
          overwriteKeys.add(numKey);
        }
      }
    }
    if (macroInput) {
      // 要写入的场景行（type/studio=1 与已知场景参数是播放链路消费的；其余 params/objects 作注释保留）
      const sceneLines = [`type=${effectiveType}`];
      if (useStudio) sceneLines.push('studio=1');
      sceneLines.push(...sceneParamLines);
      const sceneLine = sceneLines.join('\n');
      const noteLines = [];
      if (sceneParams && Object.keys(sceneParams).length > 0) {
        noteLines.push(`# scene.params=${JSON.stringify(sceneParams)}`);
      }
      if (selectedObjects.length > 0) {
        noteLines.push(`# scene.objects=${selectedObjects.join(',')}`);
      }
      const isReplacedSceneLine = (l) => {
        const m = l.match(/^\s*(type|studio|time|weather|fog|particles|duration|rate)\s*=/i);
        if (!m) return false;
        const k = m[1].toLowerCase();
        return k === 'type' || k === 'studio' || overwriteKeys.has(k);
      };

      // 情况1：已有 [场景] 区块 → 替换/插入 type= 行，并刷新注释行
      if (/\[场景\]/.test(macroText)) {
        macroText = macroText.replace(/\[场景\]([^\[]*)/, (m, body) => {
          // 去掉旧的 type/studio 行、本次被 JSON 覆盖的参数行与旧的 scene 注释行，再统一写入
          const kept = body.split('\n')
            .filter(l => !isReplacedSceneLine(l) && !/^\s*#\s*scene\./.test(l))
            .join('\n');
          return `[场景]\n${sceneLine}\n${noteLines.join('\n')}${noteLines.length ? '\n' : ''}${kept.replace(/^\n+/, '')}`;
        });
      } else {
        // 情况2：无 [场景] 区块 → 在开头新建
        macroText = `[场景]\n${sceneLine}\n${noteLines.join('\n')}${noteLines.length ? '\n' : ''}\n${macroText}`;
      }

      this._syncMacroInputText(macroText);
    }

    // 同步当前内存宏对象（原实现只改 textarea，播放中 _loadScene(this.currentMacro) 仍读旧场景）
    if (this.currentMacro) {
      if (!this.currentMacro.scene) this.currentMacro.scene = {};
      this.currentMacro.scene.type = effectiveType;
      if (useStudio) this.currentMacro.scene.studio = true;
      else delete this.currentMacro.scene.studio;
      if (paramsInvalid) {
        // 无效 JSON 不写入半截参数，只保留场景类型
      } else {
        for (const k of ['weather', 'fog', 'particles', 'duration', 'rate']) {
          if (sceneParams[k] !== undefined) this.currentMacro.scene[k] = sceneParams[k];
        }
        if (appliedTime) {
          this.currentMacro.scene.time = appliedTime;
          this.currentMacro.scene.timeOfDay = appliedTime;
        }
      }
    }

    // 用户可见反馈（原实现点按钮无任何反馈，也没有 JSON 错误提示）
    if (statusEl) {
      statusEl.className = 'scene-intent-status ' + ((paramsInvalid || studioMissing) ? 'is-err' : 'is-ok');
      if (paramsInvalid) {
        statusEl.textContent = '⚠️ 场景参数不是有效 JSON 对象，已忽略参数并仅写入场景类型';
      } else if (useStudio) {
        statusEl.textContent = `✅ 已写入场景配置：type=${effectiveType} + studio=1（播放器将叠加影棚地图）`;
      } else if (studioMissing) {
        statusEl.textContent = `⚠️ 未找到影棚存档，已仅写入 type=${effectiveType}（请先到影棚保存世界）`;
      } else {
        statusEl.textContent = `✅ 已写入场景配置：type=${effectiveType}`;
      }
    }

    // 如果正在播放，重新加载场景
    if (this.isPlaying && this.currentMacro) {
      this._loadScene(this.currentMacro);
    }
  }

  /**
   * ★ 第210轮·一句话场景入口（故事描述 → 场景配置 → 影棚）
   *
   * 打通方案（依据第210轮审计结论，采用「暂存 key + 影棚页导入」而非直覆盖存档）：
   *   1. fetch('/api/intent-build', {description}) → 拿 data.blocks（**局部坐标**，从 0 起）
   *   2. 局部 y + STUDIO_GROUND_Y(14) → 绝对世界坐标，压成 v2 垂直 RLE
   *      （格式与影棚存档一致：{v:2, blocks:[[x,z,yStart,yEnd,t]...], equipment}）
   *   3. 写入**暂存 key** `voxel_studio_pending`（不直覆盖 voxel_studio_data），
   *      让影棚页 onload 复用自己的 importBlocksToStudio（含 clearAreaAboveGround
   *      + expandGround 9倍地基 + 防抖自动保存），避免「旧建筑残留叠加」
   *      （影棚 loadData 不清空旧世界）
   *   4. localStorage 竞态防护：setItem → **读回校验** → setTimeout(200ms) 再导航
   *      （复刻 studio/js/main.js 的既有范式；第207轮实测立即导航会丢数据）
   */
  _initSceneIntent() {
    const btn = document.getElementById('sceneIntentBtn');
    const descEl = document.getElementById('sceneIntentDesc');
    const statusEl = document.getElementById('sceneIntentStatus');
    if (!btn || !descEl) return;

    const setStatus = (msg, cls) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.className = 'scene-intent-status' + (cls ? ' is-' + cls : '');
    };

    btn.addEventListener('click', async () => {
      const description = (descEl.value || '').trim();
      if (!description) {
        setStatus('请先描述你想要的建筑', 'err');
        return;
      }

      btn.disabled = true;
      setStatus('生成中…（LLM 意图解析 + 规则引擎构建，约 10-30 秒）');
      try {
        const resp = await fetch('/api/intent-build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.error) throw new Error(data.error || ('api ' + resp.status));
        if (!data.ok || !Array.isArray(data.blocks) || data.blocks.length === 0) {
          throw new Error('未获得有效方块数据');
        }

        // ── 坐标换算 + v2 RLE 压缩 ──────────────────────────────
        // ★ 第215轮·修常量遮蔽：原在此处重复定义 `const STUDIO_GROUND_Y = 14`，
        //   而本文件 :23 已从 './studio.js' import 了同名导出常量——局部定义会遮蔽 import，
        //   形成「两处各写 14」的漂移隐患。改为直接用 import 的单一真值。
        // 按 (x,z) 分组，收集该列的所有 (y,type)，再压成垂直 RLE
        const cols = new Map();
        let finiteOk = true;
        for (const b of data.blocks) {
          const x = b.x, y = b.y, z = b.z, t = b.type;
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) { finiteOk = false; break; }
          const wx = x, wz = z, wy = y + STUDIO_GROUND_Y;
          const key = wx + ',' + wz;
          if (!cols.has(key)) cols.set(key, []);
          cols.get(key).push([wy, t]);
        }
        // ★ 坐标必须是有限数（第207轮历史 bug：NaN 坐标 → setBlock 静默 no-op → 回写空存档摧毁数据）
        if (!finiteOk) throw new Error('方块坐标含非有限值，已阻止写入');

        const rleBlocks = [];
        for (const [key, cells] of cols) {
          const [wx, wz] = key.split(',').map(Number);
          cells.sort((a, b) => a[0] - b[0]);
          let runStart = cells[0][0], runEnd = cells[0][0], runType = cells[0][1];
          for (let i = 1; i < cells.length; i++) {
            const [y, t] = cells[i];
            if (y === runEnd + 1 && t === runType) {
              runEnd = y;                     // 同类型连续 → 延长段
            } else {
              rleBlocks.push([wx, wz, runStart, runEnd, runType]);
              runStart = runEnd = y; runType = t;
            }
          }
          rleBlocks.push([wx, wz, runStart, runEnd, runType]);
        }

        // ── 写暂存 key（不覆盖用户已有影棚存档）─────────────────
        const payload = { v: 2, blocks: rleBlocks, equipment: {} };
        const PENDING_KEY = 'voxel_studio_pending';
        localStorage.setItem(PENDING_KEY, JSON.stringify(payload));

        // ── 读回校验 + 延迟导航（localStorage 竞态防护）──────────
        const readBack = localStorage.getItem(PENDING_KEY);
        if (!readBack || readBack.length < 10) {
          throw new Error('写入校验失败（localStorage 读回为空），已阻止跳转');
        }
        const intentType = data.intent?.type || data.params?.ruleFile || '建筑';
        setStatus(`已生成 ${data.blockCount ?? data.blocks.length} 方块（${intentType}），正在跳转影棚…`, 'ok');

        setTimeout(() => {
          window.location.href = '/studio/index.html';
        }, 200);
      } catch (e) {
        console.error('[SceneIntent] 一句话生成失败:', e);
        setStatus('生成失败：' + (e.message || e), 'err');
        btn.disabled = false;
      }
    });
  }

  /** 重新加载当前宏的场景配置（场景设置变更时调用） */
  _loadScene(macro) {
    if (!macro || !macro.scene) return;
    const scene = macro.scene;
    // 重新生成地形0地形和场景建筑
    this._generateScene(scene.type || 'plains', scene);
    // 重新生成角色（保留现有角色位置）
    // 注意：不重置timeline，只是刷新视觉环境
  }

  /** 开始记录摄像机轨迹 */
  _startCameraRecording() {
    this._isRecordingCamera = true;
    this._cameraRecordData = [];
    this._cameraRecordStart = performance.now();
    const btn = document.getElementById('cameraRecordBtn');
    if (btn) { btn.textContent = '⏹ 停止记录'; btn.style.background = '#ef4444'; }
  }

  /** 停止记录并生成镜头宏文本 */
  _stopCameraRecording() {
    this._isRecordingCamera = false;
    const btn = document.getElementById('cameraRecordBtn');
    if (btn) { btn.textContent = '⏺ 记录镜头'; btn.style.background = ''; }
    // 生成镜头宏文本
    if (this._cameraRecordData && this._cameraRecordData.length > 0) {
      const lines = ['[镜头]'];
      for (const rec of this._cameraRecordData) {
        const p = rec.pos, l = rec.lookAt;
        lines.push(`${rec.time.toFixed(1)}: move to=${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)} lookAt=${l.x.toFixed(1)},${l.y.toFixed(1)},${l.z.toFixed(1)}`);
      }
      const macroText = lines.join('\n');
      const editor = document.getElementById('cameraMacroEditor');
      if (editor) editor.value = macroText;
    }
    this._cameraRecordData = [];
  }

  /** 每帧更新：记录摄像机位置 */
  _updateRecordingDisplay() {
    if (!this._isRecordingCamera || !this.camera) return;
    const t = ((performance.now() - this._cameraRecordStart) / 1000);
    // 每0.5秒采样一次
    if (!this._lastRecordTime || t - this._lastRecordTime >= 0.5) {
      this._lastRecordTime = t;
      const p = this.camera.position;
      const l = this.cameraCtrl?.currentLookAt || { x: 0, y: (this.surfaceY ?? 0) + V4_MID_ABOVE_FEET, z: 0 };
      this._cameraRecordData.push({
        time: t,
        pos: { x: p.x, y: p.y, z: p.z },
        lookAt: { x: l.x, y: l.y, z: l.z }
      });
    }
  }

  _updateProgress() {
    if (!this.isPlaying) return;

    // 摄像机记录更新
    this._updateRecordingDisplay();

    const progress = this.timeline.progress;
    const progressBar = document.getElementById('progressBar');
    const timeDisplay = document.getElementById('timeDisplay');
    
    if (progressBar) {
      progressBar.style.width = `${Math.min(progress * 100, 100)}%`;
    }
    
    if (timeDisplay && this.currentMacro) {
      const current = this.timeline.currentTime;
      const total = this.currentMacro.duration;
      const formatTime = (t) => {
        const mins = Math.floor(t / 60);
        const secs = Math.floor(t % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
      };
      timeDisplay.textContent = `${formatTime(current)} / ${formatTime(total)}`;
    }
    
    requestAnimationFrame(() => this._updateProgress());
  }

  // ============================================================
  // 影棚系统 (Studio System)
  // ============================================================

  _initStudioEntry() {
    const btn = document.getElementById('studioEntryBtn');
    if (btn) {
      // [第205轮·影棚整体迁移] 旧版页内影棚（StudioEngine 覆盖层）已被 studio-standalone
      // 最新版整体取代：入口改跳独立页 /studio/index.html（与 poseEntryBtn / cutPlayerEntryBtn 同模式）。
      // 旧 _enterStudio/_exitStudio/_bindStudioUI 及 index.html #studioOverlay DOM 保留但不再挂入口（@deprecated）。
      btn.addEventListener('click', () => {
        window.location.href = '/studio/index.html';
      });
    }
    // 动作模块入口（双帧动作识别：首帧+尾帧两张图）
    const poseBtn = document.getElementById('poseEntryBtn');
    if (poseBtn) {
      poseBtn.addEventListener('click', () => {
        window.location.href = '/pose-studio-dual.html';
      });
    }
    // 剪映式播放器（剪辑台）入口：跳转到 cut-player.html 独立页面
    const cutPlayerBtn = document.getElementById('cutPlayerEntryBtn');
    if (cutPlayerBtn) {
      cutPlayerBtn.addEventListener('click', () => {
        window.location.href = '/cut-player.html';
      });
    }
  }

  /**
   * @deprecated 第205轮·影棚整体迁移：旧版页内影棚入口已摘除，
   * 影棚功能由 /studio/index.html（studio-standalone 最新版，五条生产路径）承担。
   * 本方法及 _exitStudio/_bindStudioUI 暂留作参考，不再有任何调用方。
   */
  _enterStudio() {
    if (this.studioMode) return;

    // Pause any playing animation
    if (this.isPlaying) {
      this.isPlaying = false;
      this.isPaused = false;
      if (this.timeline) this.timeline.stop();
      if (this.cameraCtrl) this.cameraCtrl.stop();
    }

    // Create studio engine if not exists
    if (!this.studioEngine) {
      try {
        this.studioEngine = new StudioEngine(this.world, this.scene, this.camera);
      } catch (err) {
        console.error('[Studio] Failed to create StudioEngine:', err);
        this._showStudioToast('影棚初始化失败: ' + err.message);
        return;
      }
    }

    // Enter studio mode
    try {
      this.studioEngine.enter();
    } catch (err) {
      console.error('[Studio] Failed to enter studio:', err);
      this._showStudioToast('进入影棚失败: ' + err.message);
      return;
    }

    this.studioMode = true;

    // Show studio UI, hide main UI
    const overlay = document.getElementById('studioOverlay');
    if (overlay) overlay.style.display = 'flex';

    const configPanel = document.getElementById('configPanel');
    if (configPanel) configPanel.style.display = 'none';

    // Hide subtitle/fade overlay from playback mode
    const subtitleEl = document.getElementById('subtitle');
    if (subtitleEl) subtitleEl.style.display = 'none';
    const fadeOverlay = document.getElementById('fadeOverlay');
    if (fadeOverlay) fadeOverlay.style.display = 'none';

    // Bind studio UI events
    this._bindStudioUI();

    // 指针锁定由用户点击触发（studioControls 提示"点击画面锁定鼠标"）
  }

  _exitStudio() {
    if (!this.studioMode) return;

    // Exit pointer lock
    if (document.pointerLockElement) document.exitPointerLock();

    // Exit studio mode (saves data internally)
    if (this.studioEngine) {
      try {
        this.studioEngine.exit();
      } catch (err) {
        console.error('[Studio] Exit error:', err);
      }
    }

    this.studioMode = false;

    // Hide studio UI, show main UI
    const overlay = document.getElementById('studioOverlay');
    if (overlay) overlay.style.display = 'none';

    const configPanel = document.getElementById('configPanel');
    if (configPanel) configPanel.style.display = '';

    // Close any open panels
    ['studioSeedPanel', 'studioSetPiecePanel', 'studioEquipPanel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });

    // Reset camera to cinematic position（v4 小体素第三人称口径）
    this.camera.position.set(0, this.surfaceY + 3.2, 7.5);
    this.camera.lookAt(0, this.surfaceY + V4_MID_ABOVE_FEET, 0);
    this.camera.fov = 60;
    this.camera.updateProjectionMatrix();

    this._showStudioToast('已退出影棚');
  }

  _bindStudioUI() {
    if (this._studioUIBound) return;
    this._studioUIBound = true;

    // Exit button
    const exitBtn = document.getElementById('studioExitBtn');
    if (exitBtn) exitBtn.addEventListener('click', () => this._exitStudio());

    // Hotbar slots (1-9 keys handled in studio.js, click here)
    const hotbarSlots = document.querySelectorAll('.hotbar-slot');
    hotbarSlots.forEach((slot, idx) => {
      slot.addEventListener('click', () => {
        hotbarSlots.forEach(s => s.classList.remove('active'));
        slot.classList.add('active');
        if (this.studioEngine) this.studioEngine.selectHotbarSlot(idx);
      });
    });

    // Panel toggle: seeds
    const seedBtn = document.getElementById('studioSeedBtn');
    if (seedBtn) seedBtn.addEventListener('click', () => this._toggleStudioPanel('studioSeedPanel'));

    // Panel toggle: setpiece
    const setpieceBtn = document.getElementById('studioSetPieceBtn');
    if (setpieceBtn) setpieceBtn.addEventListener('click', () => this._toggleStudioPanel('studioSetPiecePanel'));

    // Panel toggle: equipment
    const equipBtn = document.getElementById('studioEquipBtn');
    if (equipBtn) equipBtn.addEventListener('click', () => this._toggleStudioPanel('studioEquipPanel'));

    // Confirm/cancel placement
    const confirmBtn = document.getElementById('studioPlaceConfirmBtn');
    if (confirmBtn) confirmBtn.addEventListener('click', () => {
      if (this.studioEngine) this.studioEngine.confirmPlacement();
    });

    const cancelBtn = document.getElementById('studioPlaceCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => {
      if (this.studioEngine) this.studioEngine.cancelPlacement();
    });

    // Save button
    const saveBtn = document.getElementById('studioSaveBtn');
    if (saveBtn) saveBtn.addEventListener('click', () => {
      if (this.studioEngine) {
        this.studioEngine._saveStudioData();
        this._showStudioToast('影棚数据已保存');
      }
    });
  }

  _toggleStudioPanel(panelId) {
    const panels = ['studioSeedPanel', 'studioSetPiecePanel', 'studioEquipPanel'];
    for (const id of panels) {
      const el = document.getElementById(id);
      if (el) {
        if (id === panelId && el.style.display !== 'flex') {
          el.style.display = 'flex';
          this._populateStudioPanel(id);
          // W-03：主界面的 #charPanel 与这里共用同一份换装控件。影棚入口被点开时把控件搬回来，
          // 否则会出现「面板打开了但里面是空的」这种假可用。
          if (id === 'studioEquipPanel') {
            const cp = document.getElementById('charPanel');
            if (cp && cp.style.display === 'block') cp.style.display = 'none';
            this._mountOutfitControls(null);
          }
        } else {
          el.style.display = 'none';
        }
      }
    }
  }

  _populateStudioPanel(panelId) {
    if (!this.studioEngine) return;
    if (panelId === 'studioSeedPanel') {
      const list = document.getElementById('studioSeedList');
      if (!list) return;
      list.innerHTML = '';
      const seeds = this.studioEngine.getSeedList();
      for (const seed of seeds) {
        const card = document.createElement('div');
        card.className = 'seed-card';
        card.innerHTML = `<div class="seed-card-icon">${seed.icon}</div><div class="seed-card-name">${seed.name}</div><div class="seed-card-desc">${seed.desc}</div>`;
        card.addEventListener('click', () => {
          if (confirm(`应用种子「${seed.name}」？这将重置当前地形。`)) {
            this.studioEngine.applySeed(seed.id);
            this._showStudioToast(`已应用种子: ${seed.name}`);
          }
        });
        list.appendChild(card);
      }
    } else if (panelId === 'studioSetPiecePanel') {
      const list = document.getElementById('studioSetPieceList');
      if (!list) return;
      list.innerHTML = '';
      const pieces = this.studioEngine.getSetPieceList();
      for (const cat of pieces) {
        const header = document.createElement('div');
        header.className = 'studio-category-header';
        header.textContent = cat.icon + ' ' + cat.name;
        header.style.cssText = 'font-size:13px;color:#fbbf24;margin:8px 0 4px;font-weight:600;';
        list.appendChild(header);
        const grid = document.createElement('div');
        grid.className = 'setpiece-grid';
        for (const item of cat.items) {
          const el = document.createElement('div');
          el.className = 'setpiece-item';
          el.innerHTML = `<div class="setpiece-item-icon">${item.icon}</div><div class="setpiece-item-name">${item.name}</div>`;
          el.addEventListener('click', () => {
            this.studioEngine.startPlaceSetpiece(item.id);
            const preview = document.getElementById('studioPlacePreview');
            if (preview) preview.style.display = 'flex';
            this._showStudioToast('点击地面放置，ESC取消');
          });
          grid.appendChild(el);
        }
        list.appendChild(grid);
      }
    } else if (panelId === 'studioEquipPanel') {
      const list = document.getElementById('studioEquipList');
      if (!list) return;
      list.innerHTML = '';
      const equips = this.studioEngine.getEquipmentList();
      for (const slot of equips) {
        const row = document.createElement('div');
        row.className = 'equip-row';
        const label = document.createElement('span');
        label.className = 'equip-row-label';
        label.textContent = slot.name;
        const select = document.createElement('select');
        select.className = 'equip-row-select';
        const noneOpt = document.createElement('option');
        noneOpt.value = '';
        noneOpt.textContent = '（无）';
        select.appendChild(noneOpt);
        for (const item of slot.items) {
          const opt = document.createElement('option');
          opt.value = item.id;
          opt.textContent = item.icon + ' ' + item.name;
          select.appendChild(opt);
        }
        select.addEventListener('change', () => {
          if (this.studioEngine) {
            this.studioEngine.equipItem(select.value || null);
            this._showStudioToast(`装备已更换: ${select.value || '无'}`);
          }
        });
        row.appendChild(label);
        row.appendChild(select);
        list.appendChild(row);
      }
    }
  }

  /* ============================================================
   * v4 主角换装 / 换肤（主界面 'A' 角色；换装=真盔甲网格，换肤=分区配色，二者独立）
   * 服装选项取值域对齐 models/ 实际文件：Soldier.glb / Xbot.glb；缺文件的选项不硬点。
   * 绑定失败诚实降级为裸体素并 warn，不伪造盔甲。
   * ============================================================ */

  _mainChar() { return this.characterMgr ? this.characterMgr.get(this._mainCharId) : null; }

  /* ============================================================
   * W-03 换装控件单实例「搬家」
   *
   * 背景：换装/换肤/姿态这三个控件此前只注入 #studioEquipPanel，用户必须先「进入影棚 →
   *   建造模式 → 👕 装备」才够得着——这是验收线 A（功能可见性）上的缺口。
   *
   * 为什么不是复制一份 DOM：#v4OutfitControls 里的 select/button 是靠固定 id 取到并绑事件的
   *   （OutfitPanel._bindArmorSelect 用 getElementById('armorSelect')），复制第二份就是重复 id，
   *   事件只会绑到第一份，第二份成为点不动的假控件。
   *
   * 所以做法是：全程只存在一个 #v4OutfitControls 节点，在两个宿主之间 appendChild 迁移
   *   （appendChild 自带「从原父节点摘除」语义）。任一时刻它只挂在一处。
   *
   * @param {Element|null} host 目标容器；传 null = 回到默认归宿（影棚装备面板，插在装备槽列表前）
   * @param {Element} [node] 要搬的节点。首次建库时该节点还没进文档，getElementById 取不到，
   *                     所以必须由调用方直接传入；只有「再次搬家」才按 id 取。
   * @returns {boolean} 是否成功落位
   * ============================================================ */
  _mountOutfitControls(host, node) {
    const wrap = node || document.getElementById('v4OutfitControls');
    if (!wrap) return false;

    if (host) {
      if (wrap.parentElement !== host) host.appendChild(wrap);
      return true;
    }

    // 默认归宿：影棚装备面板，位置保持原样——装备槽列表 #studioEquipList 之前。
    const studioPanel = document.getElementById('studioEquipPanel');
    if (!studioPanel) return false;
    const studioList = document.getElementById('studioEquipList');
    if (studioList && studioList.parentElement === studioPanel) {
      if (wrap.parentElement !== studioPanel || wrap.nextElementSibling !== studioList) {
        studioPanel.insertBefore(wrap, studioList);
      }
      return true;
    }
    if (wrap.parentElement !== studioPanel) studioPanel.appendChild(wrap);
    return true;
  }

  /* W-03：主界面「👕」入口。主界面能不进影棚直接换装，同时保留影棚内旧入口不删。 */
  _bindCharPanel() {
    const btn = document.getElementById('charPanelBtn');
    const panel = document.getElementById('charPanel');
    if (!btn || !panel) return;
    const closeBtn = document.getElementById('closeCharPanel');

    const open = () => {
      // 影棚那块与本面板共用控件，先收起影棚面板，避免留下一个空壳。
      const sp = document.getElementById('studioEquipPanel');
      if (sp && sp.style.display === 'flex') sp.style.display = 'none';
      panel.style.display = 'block';
      this._mountOutfitControls(document.getElementById('charPanelBody'));
      // 角色可能在面板关闭期间被重建（换角 / 回放重建 'A'）；控件回调走的是 _mainChar()，
      // 这里只把 OutfitPanel 自己持有的 char 引用同步一次，避免它指向已销毁的旧角色。
      if (this._outfitPanel) this._outfitPanel.char = this._mainChar();
    };
    const close = () => {
      panel.style.display = 'none';
      this._mountOutfitControls(null);
    };

    btn.addEventListener('click', () => {
      if (panel.style.display === 'block') close(); else open();
    });
    if (closeBtn) closeBtn.addEventListener('click', close);
  }

  _buildOutfitControls() {
    // 宿主只决定「挂在哪」，不决定「建不建」：控件是否有影棚面板无关。
    if (this._outfitPanel) { this._mountOutfitControls(null); return; }

    const wrap = document.createElement('div');
    wrap.id = 'v4OutfitControls';
    wrap.style.cssText = 'padding:0 0 12px;border-bottom:1px solid #334155;margin-bottom:10px;';

    const mkRow = (labelText) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0;';
      const lab = document.createElement('span');
      lab.style.cssText = 'font-size:12px;color:#cbd5e1;min-width:56px;';
      lab.textContent = labelText;
      row.appendChild(lab);
      wrap.appendChild(row);
      return row;
    };

    const selectCss = 'flex:1;background:#0f172a;color:#e2e8f0;border:1px solid #475569;border-radius:6px;padding:6px 8px;font-size:12px;';

    // 服装下拉：取值域与 models/ 实际 glb 一致。
    // ★ W-10：首项从空字符串改成 'none'，与宏口径（macro-system.js 的 garment=none|soldier|xbot）
    //   和剪辑台 #cpArmorSelect 对齐。空字符串写进宏会变成 `garment=`，而解析正则
    //   /garment\s*=\s*(\w+)/ 匹配不到空值 ⇒ 静默丢弃、不报错，正是最坏的那种桥接错配。
    const armorRow = mkRow('服装');
    const armorSel = document.createElement('select');
    armorSel.id = 'armorSelect';
    armorSel.style.cssText = selectCss;
    [['none', '占位方块（裸体素）'], ['mc', 'MC 方块外观'], ['soldier', 'Soldier 盔甲'], ['xbot', 'Xbot 服装']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; armorSel.appendChild(o);
    });
    armorRow.appendChild(armorSel);

    // 皮肤下拉：选项由 OutfitPanel 按 CHARACTER_SKINS 派生，不在此二次硬编码皮肤名。
    const skinRow = mkRow('皮肤');
    const skinSel = document.createElement('select');
    skinSel.id = 'skinSelect';
    skinSel.style.cssText = selectCss;
    skinRow.appendChild(skinSel);

    // 姿态三态按钮：待机 / 走路 / 挥手。按钮 id 与 outfit-panel.js _bindPoseButtons 口径一致，
    // 由 OutfitPanel 统一绑定点击 → onPoseChange 回调；高亮态由本引擎 _highlightPose 维护。
    const poseRow = mkRow('姿态');
    const poseBtnCss = 'flex:1;background:#0f172a;color:#e2e8f0;border:1px solid #475569;border-radius:6px;padding:6px 4px;font-size:12px;cursor:pointer;';
    [['pose-idle', 'idle', '待机'], ['pose-walk', 'walk', '走路'], ['pose-wave', 'wave', '挥手']].forEach(([id, pose, label]) => {
      const b = document.createElement('button');
      b.id = id;
      b.style.cssText = poseBtnCss;
      b.textContent = label;
      poseRow.appendChild(b);
    });
    const poseStat = document.createElement('div');
    poseStat.id = 'poseStat';
    poseStat.style.cssText = 'font-size:11px;color:#94a3b8;margin-top:4px;';
    wrap.appendChild(poseStat);

    // 真盔甲加载进度条（glb 加载 / 绑定期间显示）。
    const prog = document.createElement('div');
    prog.id = 'loadProgress';
    prog.style.cssText = 'display:none;margin:8px 0;';
    const progFill = document.createElement('div');
    progFill.id = 'loadProgressFill';
    progFill.style.cssText = 'height:8px;border-radius:4px;background:#4a9eff;width:0%;';
    prog.appendChild(progFill);
    wrap.appendChild(prog);

    const stat = document.createElement('div');
    stat.id = 'armorStat';
    stat.style.cssText = 'font-size:11px;color:#94a3b8;margin-top:6px;';
    wrap.appendChild(stat);

    // 先落位再绑定：OutfitPanel 在构造函数里靠 getElementById 取 #armorSelect / #skinSelect，
    // 节点不在文档里就取不到，绑不上事件且不报错（静默假可用）。
    if (!this._mountOutfitControls(null, wrap)) {
      console.warn('[game] 换装控件无宿主可挂，放弃初始化（不伪造可用）');
      return;
    }

    const mainChar = this._mainChar();
    try {
      this._outfitPanel = new OutfitPanel({
        char: mainChar,
        onArmorChange: (v) => this._applyArmor(v),
        onSkinChange: (v) => this._applySkin(v),
        onPoseChange: (pose) => this._driveMainPose(pose),
      });
      this._outfitPanel.setSkinSelect(this._skinName);
      this._highlightPose('idle');
    } catch (e) {
      console.warn('[game] 换装面板初始化失败:', e && e.message);
      this._outfitPanel = null;
    }
  }

  _setProgress(p) { if (this._outfitPanel) this._outfitPanel.setProgress(p); }

  _setArmorStat(text) { const el = document.getElementById('armorStat'); if (el) el.textContent = text; }

  /** 换肤：只改分区配色；记录当前皮肤名，主角色重建/换角后由生成链路回灌。 */
  _applySkin(name) {
    this._skinName = name || 'hero';
    const ch = this._mainChar();
    if (ch) ch.setSkin(this._skinName);
    if (this._outfitPanel) this._outfitPanel.setSkinSelect(this._skinName);
  }

  /**
   * 主界面姿态三按钮驱动主角色（'idle' | 'walk' | 'wave'）。
   * idle  → 回静止基础层并停位移；walk → 进入 walking 基础层并启动水平位移；
   * wave  → 进入 waving 社交叠层（上半身挥手，保留当前基础层下肢/髋部）。
   */
  _driveMainPose(pose) {
    const ch = this._mainChar();
    if (!ch) return;
    try {
      if (pose === 'idle') {
        stopAction(ch);
        stopLocomotion(ch);
      } else if (pose === 'walk') {
        enterAction(ch, 'walking');
        startLocomotion(ch, { speed: 1.6 });
      } else if (pose === 'wave') {
        // 叠层：不切基础层，上半身挥手；idle/walk 下肢保持。
        enterAction(ch, 'waving');
      }
      this._highlightPose(pose);
    } catch (e) {
      console.warn('[game] 姿态切换失败:', e && e.message);
    }
  }

  /** 高亮当前姿态按钮；缺省/未知态清除高亮。 */
  _highlightPose(pose) {
    this._activePose = pose || null;
    const map = { idle: 'pose-idle', walk: 'pose-walk', wave: 'pose-wave' };
    Object.entries(map).forEach(([key, id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      const active = key === this._activePose;
      el.style.background = active ? '#4a9eff' : '#0f172a';
      el.style.color = active ? '#0f172a' : '#e2e8f0';
      el.style.borderColor = active ? '#4a9eff' : '#475569';
      el.style.fontWeight = active ? '700' : '400';
    });
  }

  /** 换装：加载 glb → bindMixamoToVoxel 绑到主角色；失败降级裸体素并 warn。 */
  _applyArmor(choice) {
    // W-10：取值统一到宏口径 none|soldier|xbot。空值与 'none' 同义（旧调用方可能仍传 ''），
    // 离开这个函数时 _armorChoice 一定是一个能写进宏的合法值。
    const kind = (choice && choice !== 'none') ? choice : 'none';
    this._armorChoice = kind;
    // 第111轮：皮肤下拉按服装归属切换——只有 mc 显示 200 套 MC 库；其他服装显示旧分区皮肤。
    this._outfitPanel?.setGarmentKind?.(kind, this._skinName);
    if (kind === 'none') { this._clearArmor(); this._setArmorStat('占位方块（裸体素）'); return; }
    const ch = this._mainChar();
    if (!ch) { this._clearArmor(); return; }
    // MC 内置体素外壳：无骨骼、不加载 glb，直接按素体 pivot 分段构建。
    if (isMcOutfit(kind)) {
      const { wrapper } = buildMcOutfit(ch);
      this._attachArmorWrapper(ch, wrapper);
      this._setArmorStat('MC 方块外观');
      return;
    }
    const model = kind === 'soldier' ? 'models/Soldier.glb' : kind === 'xbot' ? 'models/Xbot.glb' : null;
    if (!model) { this._clearArmor(); return; }
    if (this._armorLoading) return;
    this._armorLoading = true;
    this._setProgress(0.05);
    this._setArmorStat(`加载 ${choice === 'soldier' ? 'Soldier' : 'Xbot'} …`);

    const loader = new GLTFLoader();
    loader.load(model, async (gltf) => {
      try {
        const label = choice === 'soldier' ? 'Soldier' : 'Xbot';
        const { wrapper, stats } = await bindMixamoToVoxel({ source: gltf.scene, label, char: ch, scene: this.scene });
        // 材质归一关卡：贴图型服装去贴图转纯色，纳入皮肤换色口径（几何/骨骼不动）。
        normalizeObjectToSolid(wrapper);
        this._attachArmorWrapper(ch, wrapper);
        const mapped = stats ? stats.mappedBoneCount : '?';
        const src = stats ? stats.srcBoneCount : '?';
        this._setArmorStat(`${label} 绑定完成（映射骨 ${mapped}/${src}）`);
      } catch (err) {
        console.warn('[game] 服装绑定失败，降级裸体素:', err && err.message);
        this._clearArmor();
        this._setArmorStat('绑定失败，已降级裸体素');
      } finally {
        this._setProgress(null);
        this._armorLoading = false;
      }
    }, (ev) => {
      if (ev && ev.total > 0) this._setProgress(ev.loaded / ev.total);
    }, (err) => {
      console.warn('[game] 服装模型加载失败:', err && err.message);
      this._clearArmor();
      this._setArmorStat('模型加载失败，已降级裸体素');
      this._setProgress(null);
      this._armorLoading = false;
    });
  }

  _attachArmorWrapper(ch, wrapper) {
    this._clearArmorWrapperOnly();
    this._armorWrapper = wrapper;
    // 归属登记：盔甲 wrapper 挂在 scene（靠骨骼世界矩阵跟随，不能塞进 char.group），
    // 但它属于这个角色。登记后 characterMgr.remove() 会顺手把它从 scene 摘掉，
    // 否则「重建主角」会把旧盔甲留成场景里的孤儿网格（第 7 轮实测：cut-player 侧同源缺陷）。
    if (ch && typeof ch.attachExternal === 'function') {
      this._armorUnregister = ch.attachExternal(wrapper);
    }
    ch.placeholderForcedHidden = true;
    // 【第111轮】MC 模式隐藏整个体素身体（含掌指/脚趾）；glb 盔甲仍只压四肢清单。
    if (wrapper && wrapper.userData && wrapper.userData.mc && typeof ch.setMcBaseHidden === 'function') {
      ch.setMcBaseHidden(true);
    }
    ch.setVoxelLimbsVisible(false);
    ch.applyOutfit();
  }

  /** 脱装：移除盔甲 wrapper，恢复体素手臂/腿与占位服装显隐。 */
  _clearArmor() {
    const ch = this._mainChar();
    this._clearArmorWrapperOnly();
    if (ch) {
      ch.placeholderForcedHidden = false;
      if (typeof ch.setMcBaseHidden === 'function') ch.setMcBaseHidden(false);
      ch.setVoxelLimbsVisible(true);
      ch.applyOutfit();
    }
  }

  _clearArmorWrapperOnly() {
    if (this._armorWrapper) {
      if (this.scene) this.scene.remove(this._armorWrapper);
      this._armorWrapper = null;
    }
    // 同步解登记：留着闭包会让已脱装的 wrapper 继续挂在 _externals 里，
    // 下次 remove() 时对一个早已离场的对象做空操作，掩盖真正的新孤儿。
    if (typeof this._armorUnregister === 'function') {
      try { this._armorUnregister(); } catch (e) { /* 角色可能已被销毁，忽略 */ }
      this._armorUnregister = null;
    }
  }

  /** 主角重建导致盔甲被动卸下时，把界面回位到「未穿」——不能让下拉框继续显示 xbot。 */
  _resetArmorUIAfterRebuild() {
    this._armorChoice = 'none';
    const sel = document.getElementById('armorSelect');
    // 下拉首项的值是 'none'（W-10 统一口径），置空会得到 selectedIndex=-1 的空显示。
    if (sel) sel.value = 'none';
    this._setArmorStat('角色已重建，盔甲已卸下 —— 请重新选择服装');
    this._setProgress(null);
  }

  /* ============================================================
   * W-10 主页换装 → 宏文本
   *
   * 背景：`_armorChoice` 此前是纯本地状态，投递到剪辑台就丢 —— 界面说穿了、场景里也真穿了，
   *   但宏里一个字都没有，到了剪辑台就是裸体素（验收线 B：结果可信性）。
   *   这里在投递前把选择补进 `[人物A]` 段，让"真相"落在唯一的持久载体上。
   *
   * 三条硬约束：
   *   1. **稀疏**：选「占位方块」时一个字节都不写。没碰过换装的用户，宏逐字节不变
   *      （与 macro-system.js:985「缺省不写」同口径）。
   *   2. **不覆盖手写**：段里已有 `garment=` 就跳过并如实告知，不静默改用户文字。
   *      否则用户手写的 xbot 会被界面上的 soldier 悄悄改掉，那是另一种"看到的≠存着的"。
   *   3. **只认合法值**：写入的必须是 none|soldier|xbot。解析正则 /garment\s*=\s*(\w+)/
   *      匹配不到空值 ⇒ 生成 `garment=` 会被静默丢弃，这正是 W-10 记录的潜伏桥接错配。
   *
   * @returns {{text:string, changed:boolean, reason:string, kind?:string}}
   * ============================================================ */
  _injectGarmentIntoMacro(text) {
    const kind = this._armorChoice || 'none';
    if (!text) return { text, changed: false, reason: 'empty-text' };
    if (kind === 'none') return { text, changed: false, reason: 'sparse' };
    if (kind !== 'soldier' && kind !== 'xbot' && kind !== 'mc') return { text, changed: false, reason: 'unknown-kind' };

    const lines = text.split('\n');
    const head = lines.findIndex((l) => /^\s*\[人物A\]\s*$/.test(l));
    if (head < 0) return { text, changed: false, reason: 'no-char-a' };

    // 段内第一条含 skin= 的行 = 角色属性行。macro-system 的生成侧也是把
    // skin= / pos= / garment= / outfit= 写在同一行（见 macro-system.js:990）。
    let attrIdx = -1;
    for (let i = head + 1; i < lines.length; i++) {
      if (/^\s*\[/.test(lines[i])) break;
      if (/\bskin\s*=/.test(lines[i])) { attrIdx = i; break; }
    }
    if (attrIdx < 0) return { text, changed: false, reason: 'no-attr-line' };
    if (/\bgarment\s*=/.test(lines[attrIdx])) return { text, changed: false, reason: 'already-has-garment' };

    lines[attrIdx] = lines[attrIdx].replace(/\s+$/, '') + ` garment=${kind}`;
    return { text: lines.join('\n'), changed: true, reason: 'injected', kind };
  }

  _showStudioToast(msg) {
    let toast = document.getElementById('studioToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'studioToast';
      toast.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);padding:8px 20px;background:rgba(0,0,0,0.8);color:#e2e8f0;border-radius:20px;font-size:13px;z-index:30;pointer-events:none;transition:opacity 0.3s;';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { toast.style.opacity = '0'; }, 2000);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    // 【第19轮·性能】播放器覆盖层打开时主页完全让位。
    //   覆盖层全屏遮挡主页，但主页此循环此前仍每帧无条件 renderer.render
    //   （实测 4s 内 409 次）+ 角色状态机推进 + 世界更新，与播放器 iframe 的
    //   渲染循环互抢 GPU/CPU：播放器实测掉到 ~10-20fps（avg 94.8ms，max 5.6s 顿挫）。
    //   对照实验（判据/_probe_dual_loop2.cjs）：仅停主页渲染 → 播放器恢复 ~60fps
    //   （avg 25.5ms），停整个主页循环（avg 24.5ms）几乎无额外收益 ⇒ 主页 render
    //   是卡顿的几乎全部来源。display 恢复后下一帧自动重渲，零视觉损失。
    if (this._cutPlayerOverlay && this._cutPlayerOverlay.style.display !== 'none') {
      return;
    }

    let delta = this.clock.getDelta();
    
    // 时钟保护：如果 delta 为 0 或异常值，使用默认值
    if (delta <= 0 || delta > 0.1) {
      delta = 0.016; // 默认 60fps
    }
    
    // 限制最大 delta，防止大跳跃
    delta = Math.min(delta, 0.05);

    // 影棚模式：委托给 studio engine
    if (this.studioMode && this.studioEngine) {
      this.studioEngine.update(delta);
      // 更新坐标显示
      const coordsEl = document.getElementById('studioCoords');
      if (coordsEl && this.camera) {
        const p = this.camera.position;
        coordsEl.textContent = `X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}`;
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.isPlaying && !this.isPaused) {
      // 调试日志：每 60 帧输出一次状态
      this._frameCount = (this._frameCount || 0) + 1;
      if (this._frameCount % 60 === 0) {
        console.log(`[AnimationEngine] 帧 ${this._frameCount}, delta=${delta.toFixed(4)}, ` +
          `timeline: ${this.timeline.currentTime.toFixed(2)}/${this.timeline.duration.toFixed(2)}, ` +
          `playing=${this.timeline.playing}, ` +
          `角色数=${this.characterMgr.characters.size}, ` +
          `pendingPromises=${this.timeline._pendingPromises ? this.timeline._pendingPromises.length : 0}`);
      }
      
      this.timeline.update(delta);
      this.characterMgr.updateAll(delta);
      this.cameraCtrl.update(delta);
      this.particleSystem.update(delta);
      
      // 更新镜头控制时间线显示
      this._updateCameraTimelineDuringPlayback();
      
      // 更新多机位系统
      this._updateMultiCamDuringPlayback();
    }

    // 静止态（未播放，且未暂停）也逐帧推进 v4 动作状态机：idle 呼吸 / 收尾复位由 tickAction 回写。
    if (!this.isPlaying && !this.isPaused && this.characterMgr) {
      this.characterMgr.updateAll(delta);
    }

    // 更新世界（动画搭建队列逐批落块；空队列时 update 内部直接返回）
    if (this.world && typeof this.world.update === 'function') {
      this.world.update(delta);
    }

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 播放期间实时更新镜头控制面板
   */
  _updateCameraTimelineDuringPlayback() {
    const slider = document.getElementById('cameraTimelineSlider');
    const currentEl = document.getElementById('cameraTimelineCurrent');
    const totalEl = document.getElementById('cameraTimelineTotal');
    const infoDisplay = document.getElementById('cameraInfoDisplay');
    const macroEditor = document.getElementById('cameraMacroEditor');

    if (!this.timeline || !this.timeline.playing) return;

    const currentTime = this.timeline.currentTime;
    const totalDuration = this.timeline.totalDuration;

    // 更新时间线滑块
    if (slider && totalDuration > 0) {
      slider.value = (currentTime / totalDuration) * 100;
    }

    // 更新时间显示
    if (currentEl) currentEl.textContent = currentTime.toFixed(1) + 's';
    if (totalEl) totalEl.textContent = totalDuration.toFixed(1) + 's';

    // 更新镜头信息显示
    if (infoDisplay) {
      // 找到当前时间对应的镜头事件
      const cameraEvents = this.timeline.events.filter(e =>
        e.action.type === 'camera_move' || e.action.type === 'camera_orbit'
      );
      let currentCamEvent = null;
      let nextCamEvent = null;
      for (let i = 0; i < cameraEvents.length; i++) {
        if (cameraEvents[i].time <= currentTime) {
          currentCamEvent = cameraEvents[i];
          nextCamEvent = cameraEvents[i + 1] || null;
        } else {
          break;
        }
      }

      // 获取相机实际位置
      const camPos = this.camera.position;
      const lookTarget = this.cameraCtrl._target || { x: 0, y: (this.surfaceY ?? 0) + V4_MID_ABOVE_FEET, z: 0 };

      // 更新各个信息字段
      const setInfoValue = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };

      setInfoValue('infoShotType', currentCamEvent ?
        this._describeCameraEventType(currentCamEvent.action) : '自由');
      setInfoValue('infoTime', currentTime.toFixed(1) + 's');
      setInfoValue('infoCamPos',
        camPos.x.toFixed(1) + ', ' + camPos.y.toFixed(1) + ', ' + camPos.z.toFixed(1));
      setInfoValue('infoLookAt',
        lookTarget.x.toFixed(1) + ', ' + lookTarget.y.toFixed(1) + ', ' + lookTarget.z.toFixed(1));

      // 计算镜头距离
      const dist = Math.sqrt(
        (camPos.x - lookTarget.x) ** 2 +
        (camPos.y - lookTarget.y) ** 2 +
        (camPos.z - lookTarget.z) ** 2
      );
      setInfoValue('infoDistance', dist.toFixed(1));

      // 计算俯仰角
      const pitch = Math.atan2(camPos.y - lookTarget.y, dist) * 180 / Math.PI;
      setInfoValue('infoAngle', pitch.toFixed(0) + '°');

      // 下一个镜头事件
      setInfoValue('infoNextShot', nextCamEvent ?
        't=' + nextCamEvent.time.toFixed(1) + 's ' + this._describeCameraEventType(nextCamEvent.action) : '无');

      // 更新镜头进度条
      if (currentCamEvent) {
        const shotDuration = (nextCamEvent ? nextCamEvent.time : totalDuration) - currentCamEvent.time;
        const shotProgress = currentTime - currentCamEvent.time;
        const shotPercent = shotDuration > 0 ? Math.min(100, (shotProgress / shotDuration) * 100) : 100;
        setInfoValue('infoShotProgress', shotPercent.toFixed(0) + '%');

        const progressBar = document.getElementById('infoShotProgressBar');
        if (progressBar) progressBar.style.width = shotPercent + '%';
      }
    }

    // 更新宏命令编辑器 - 高亮当前镜头行
    if (macroEditor) {
      const lines = macroEditor.value.split('\n');
      const currentLineIdx = lines.findIndex(line => {
        const match = line.match(/^(\d+(?:\.\d+)?):/);
        if (match) {
          const lineTime = parseFloat(match[1]);
          return lineTime <= currentTime && lineTime > currentTime - 2;
        }
        return false;
      });

      if (currentLineIdx >= 0 && !macroEditor.matches(':focus')) {
        // 不在用户编辑时滚动
        const lineHeight = 20; // approx
        const scrollTop = Math.max(0, currentLineIdx * lineHeight - macroEditor.clientHeight / 2);
        macroEditor.scrollTop = scrollTop;
      }
    }
  }

  /**
   * 描述镜头事件类型
   */
  _describeCameraEventType(action) {
    if (action.type === 'camera_orbit') {
      return '环绕镜头';
    }
    if (action.type === 'camera_move') {
      const to = action.to;
      const lookAt = action.lookAt;
      if (!to || !lookAt) return '移动镜头';

      // 判断镜头类型
      const dy = to[1] - lookAt[1];
      const dist = Math.sqrt((to[0]-lookAt[0])**2 + (to[2]-lookAt[2])**2);

      if (dist > 15) return '远景';
      if (dist > 10) return '全景';
      if (dist > 6) return '中景';
      if (dist > 3) return '近景';
      return '特写';
    }
    return '未知';
  }

  /**
   * 更新录制显示
   */
  _updateRecordDisplay() {
    const recordList = document.getElementById('cameraRecordList');
    if (!recordList) return;
    
    if (this._cameraRecords.length === 0) {
      recordList.innerHTML = '<div style="color:#666;font-size:11px;text-align:center;padding:8px;">暂无录制内容</div>';
      return;
    }
    
    recordList.innerHTML = this._cameraRecords.map((r, i) => 
      `<div class="record-entry" style="display:flex;justify-content:space-between;padding:2px 4px;font-size:10px;border-bottom:1px solid #2a2a3a;cursor:pointer;" 
            onclick="document.getElementById('cameraMacroEditor').value=document.getElementById('cameraMacroEditor').value+'\\n${r.macro}'">
        <span style="color:#f59e0b;">t=${r.time.toFixed(1)}s</span>
        <span style="color:#94a3b8;">${r.type}</span>
      </div>`
    ).join('');
  }

  /**
   * 切换录制状态
   */
  _toggleRecord() {
    this._isRecording = !this._isRecording;
    const btn = document.getElementById('cameraRecordBtn');
    if (btn) {
      btn.textContent = this._isRecording ? '⏹ 停止' : '⏺ 录制';
      btn.style.background = this._isRecording ? '#ef4444' : '#374151';
    }
    
    if (!this._isRecording && this._cameraRecords.length > 0) {
      // 将录制内容追加到宏命令编辑器
      const editor = document.getElementById('cameraMacroEditor');
      if (editor) {
        const macroLines = this._cameraRecords.map(r => r.macro);
        const currentText = editor.value.trim();
        editor.value = currentText + '\n' + macroLines.join('\n');
      }
    }
  }

  /**
   * 清空录制
   */
  _clearRecords() {
    this._cameraRecords = [];
    this._updateRecordDisplay();
  }
}

// ============================================================
// 启动
// ============================================================

const engine = new AnimationEngine();
window.__engine = engine; // 调试用：暴露到全局

// ★ 第81轮 D3.4（工单-第81轮）：镜头质检只读入口（5010 主页）。
//   返回最近一次 2→3（storyboardToMacro）的质检结果
//   { time, dialogue, shots, problems }；null = 本会话还没跑过分镜→宏。
//   只读、无 UI（工单 D3.5）；error 级不阻断生成（先观测再升级）。
window.__shotCritic = () => getLastShotCritique();

document.addEventListener('DOMContentLoaded', () => {
  engine.init();

  // ★ 20261231·场景配置↔影棚联动：面板初始化已在 engine._initSceneSelector 完成
  //   （读偏好、读影棚存档、渲染预读代码/摘要；场景配置在 20261231 已与窗口3宏解耦，
  //   只有两个使用场景入口在投递前临时叠加，这里不再自动改写宏）。
  //   这里处理两件事：① DOMContentLoaded 后让 currentMacro 与窗口3实际文本对齐；
  //   ② 从影棚「← 返回」(?from=studio) 时展开面板、默认启用并立即按影棚布景重建主页预览。
  try {
    const useStudioChk = document.getElementById('useStudioSceneChk');
    const editorContent = document.getElementById('sceneEditorContent');
    const getCurrentSceneFromMacro = () => {
      let m = engine.currentMacro;
      if (!m || !m.scene) {
        try { m = parseMacroLanguage(document.getElementById('macroInput')?.value || ''); } catch (e) { m = null; }
      }
      return (m && m.scene) || null;
    };
    try { engine.currentMacro = parseMacroLanguage(document.getElementById('macroInput')?.value || ''); } catch (e) { /* ignore */ }

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('from') === 'studio') {
      const savedOpen = sessionStorage.getItem('voxel_scene_editor_open');
      const wantOpen = savedOpen !== null ? savedOpen === '1' : true;
      if (editorContent && wantOpen && editorContent.style.display === 'none') {
        engine._setCollapsibleExpanded('sceneEditorHeader', 'sceneEditorContent', true);
      }
      const hasData = !!readStudioSceneRaw();
      const studioTruncated = isStudioSceneTruncated();
      // 回程默认启用并写入 studio=1（保留宏原有 type/weather/参数）
      if (useStudioChk && hasData) {
        useStudioChk.checked = true;
        useStudioChk.disabled = false;
        engine._setMacroStudioFlag(true, { status: false });
      }
      // 立刻按同一套 bridge 逻辑重建主页面背景，让用户马上看到影棚布置结果
      try {
        const curScene = getCurrentSceneFromMacro();
        if (curScene) engine._generateScene(curScene.type || 'plains', curScene);
        else engine._generateScene('plains');
      } catch (e) { console.warn('[Scene] 回程重建失败:', e); }
      const n = engine._studioInjectedCount || 0;
      if (studioTruncated) {
        engine._renderStudioScenePanel(
          n > 0 ? `⚠ 已回程并注入上一次成功存档（${n} 方块），但影棚最新改动超出浏览器本地存储上限未保存；请回影棚缩小范围或清理`
                : '⚠ 影棚最近一次保存超出浏览器本地存储上限未保存，当前没有可注入的最新场景',
          'warn');
      } else if (!hasData) {
        engine._renderStudioScenePanel('已从影棚返回，但影棚还没有保存过场景；布置后保存再返回即可预读', 'warn');
      } else {
        engine._renderStudioScenePanel(
          n > 0 ? `✅ 已回程并按影棚视角对位注入（入镜 ${n} 方块），已勾选场景配置的影棚布景（窗口3宏保持不变）`
                : '⚠ 已回程，但影棚存档在当前入镜窗口内没有可注入的方块',
          n > 0 ? 'ok' : 'warn');
      }
      console.log('[Scene] 影棚回程：注入方块数 =', n, 'truncated =', studioTruncated);
    } else {
      // 常规进入主页：刷新一次面板（天气值来自预填宏，预读代码按当前勾选态显示）
      engine._renderStudioScenePanel();
    }
  } catch (e) { console.warn('[Scene] 影棚预读面板初始化失败:', e); }

  // ★ 第7轮批5：按 /api/health 的 capabilities 置灰按钮。
  //   llm=false → AI 预设按钮置灰（确定性转换仍可用，只灰 LLM 增强入口）
  //   poseDetect=false → 姿态入口置灰 + title 提示原因
  //   convert 常真，不需要灰。
  fetch('/api/health').then(r => r.json()).then(h => {
    if (h && h.hidden) {
      try {
        localStorage.removeItem('studio_api_config_display');
        localStorage.removeItem('studio_api_config');
        const legacy = JSON.parse(localStorage.getItem('voxel_llm_config') || 'null');
        if (legacy && typeof legacy === 'object') {
          delete legacy.apiKey; delete legacy.endpoint; delete legacy.model;
          if (Object.keys(legacy).length) localStorage.setItem('voxel_llm_config', JSON.stringify(legacy));
          else localStorage.removeItem('voxel_llm_config');
        }
      } catch (_) { /* ignore */ }
    }
    const caps = (h && h.capabilities) || {};
    if (caps.llm === false) {
      document.querySelectorAll('.ai-preset-btn').forEach(b => {
        b.disabled = true;
        b.style.opacity = '0.35';
        b.style.cursor = 'not-allowed';
        b.title = 'LLM 未配置（LLM_API_KEY 为空）——AI 增强不可用，本地算法不受影响';
      });
    }
    if (caps.poseDetect === false) {
      const poseBtn = document.getElementById('poseEntryBtn');
      if (poseBtn) {
        poseBtn.style.opacity = '0.35';
        poseBtn.style.pointerEvents = 'none';
        poseBtn.title = '姿态检测不可用（Python 解释器未配置）——参见 posepython.txt';
      }
    }
  }).catch(() => { /* health 不可达时不置灰，保持原状 */ });

  // 处理从动作页面跳转过来的pose动作
  setTimeout(() => {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('pose') === 'apply') {
      const pendingData = sessionStorage.getItem('pendingPoseAction');
      if (pendingData) {
        try {
          const macro = JSON.parse(pendingData);
          // 转换为影棚结构化文本格式
          const lines = [];
          lines.push('[场景]');
          lines.push('type=plains time=day');
          lines.push('');
          const chars = macro.character ? [macro.character] : (macro.characters || []);
          chars.forEach((char, idx) => {
            const label = idx === 0 ? 'A' : (idx === 1 ? 'B' : String.fromCharCode(65 + idx));
            lines.push('[人物' + label + ']');
            lines.push('skin=hero pos=0,0,0');
            const actions = char.actions || [];
            actions.forEach(act => {
              const time = act.time || 0;
              const type = act.type || 'pose';
              if (type === 'character_pose' || type === 'pose') {
                const joints = act.joints || {};
                const jointsStr = JSON.stringify(joints);
                const dur = act.duration || 3;
                lines.push(time + ': pose dur=' + dur + ' joints=' + jointsStr);
              } else {
                const baseType = type.replace('character_', '');
                let line = time + ': ' + baseType;
                if (act.duration) line += ' dur=' + act.duration;
                lines.push(line);
              }
            });
            lines.push('');
          });
          const studioText = lines.join('\n');
          const macroInput = document.getElementById('macroInput');
          if (macroInput) {
            this._syncMacroInputText(studioText, { source: 'external-studio' });
            console.log('[pose-apply] 已自动填充pose动作到宏语言输入框');
            // 清除sessionStorage，避免重复应用
            sessionStorage.removeItem('pendingPoseAction');
            // 显示提示
            const hint = document.createElement('div');
            hint.style.cssText = 'position:fixed; top:20px; left:50%; transform:translateX(-50%); background:#059669; color:#fff; padding:10px 20px; border-radius:8px; z-index:9999; font-size:14px; box-shadow:0 4px 12px rgba(0,0,0,0.3);';
            hint.textContent = '✅ 已从动作工作室导入姿态，点击"开始播放"查看效果';
            document.body.appendChild(hint);
            setTimeout(() => hint.remove(), 4000);
          }
        } catch(e) {
          console.error('[pose-apply] 解析pose数据失败:', e);
        }
      }
    }
  }, 500);
});

/**
 * 【L4/L19】主页侧的宏解析告警出口。
 *
 * 为什么在主页也要有出口。用户在主页（窗口 3）点「开始播放」→ 宏文本投递进播放器 iframe
 * → 播放器解析 → ack 回来。此时他看的**不是**播放器里的宏编辑器状态行，而是主页。
 * 告警若只落在播放器内部（`player.macroWarnings` + `#macroStatus`），这条链路上等于没有。
 *
 * 为什么用 alert 而不是页内提示条。主页已有的提示样式是 `position:fixed` 的顶部条
 * （见本文件末尾「已从动作工作室导入姿态」那条），那类浮层会盖住舞台。告警是**阻断性**的
 * ——它意味着「你写的东西有一部分没生效」，用一次弹窗换取「必须看一眼」是合适的。
 * 无告警时不调用本函数，主页行为与改前逐字节相同。
 *
 * @param {Array<{time:number,type:string,key:string,reason:string,detail:string,line:string}>} ws
 */
function _reportCutPlayerWarnings(ws) {
  const lines = ws.map((w) => `${w.time}s ${w.type} · ${w.key}：${w.detail}\n    原文：${w.line}`);
  console.warn('[宏解析告警] ' + ws.length + ' 条（来自播放器）\n' + lines.join('\n'));
  alert('宏已投递到播放器，但有 ' + ws.length + ' 条解析告警（这些键写了、没生效）：\n\n'
    + lines.join('\n') + '\n\n改法：修正宏文本里对应的键值后重新播放。');
}
