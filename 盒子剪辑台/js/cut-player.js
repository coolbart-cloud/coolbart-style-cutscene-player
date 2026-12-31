/**
 * cut-player.js — 剪映式过场动画播放器（核心引擎）
 *
 * 设计理念：动作 = 画面（节点），节点间过渡 = 自动补全算法（姿态快照混合）
 * 复用现有内核：cinematic.js 的 Timeline / CharacterManager / VoxelCharacter / macroToTimeline
 *
 * 布局：
 *   ┌──────────────────────────┬──────────────┐
 *   │ 中央 3D 预览视口          │ 右侧模块化编程栏│
 *   ├──────────────────────────┴──────────────┤
 *   │ 底部多轨时间线（每角色一轨，动作节点=片段）│
 *   └─────────────────────────────────────────┘
 */

import * as THREE from 'three';
// 【第128轮】voxel.js 引入带版本戳：新增 World.revision（世界修订号），
//   不递增会被浏览器复用旧副本 → 小地图地形缓存永远用不到新字段。
import { World, isSolid, BlockType, findPath, CHUNK_HEIGHT, CHUNK_SIZE } from './voxel.js?v=202612292140';
import { injectStudioSceneIntoWorld, readStudioSceneRaw, isStudioSceneTruncated, STUDIO_BRIDGE_VERSION } from './studio-scene-bridge.js?v=202612311730';
import { CharacterManager, VoxelCharacter } from './characters.js?v=202612292140';
import { Timeline, CameraController, FadeEffect, SubtitleSystem } from './cinematic.js?v=202612292140';
import { generateStructure } from './structures.js?v=202612292140';
import { macroToTimeline, macroToLanguage, parseMacroLanguage } from './macro-system.js?v=202612292140';
// W11 WP-02：播放事件按 node.playback 编译窗口→源时间映射（runtime-only，不进宏文本）。
import { compilePlaybackTimeMap } from './playback-time-map.mjs?v=202612292140';
// WP09-E：节点→编译参数（clip/相位/hitstop）的唯一解析入口；运行时不再各算各的。
import { resolvePlaybackCompileArgs } from './playback-compile-context.mjs?v=202612292140';
// WP19：旧宏导入时长与 CLI/projection 共用同一解析函数和来源标记。
import { resolveImportedActionDuration } from './duration-contract.mjs?v=202612292140';
// WP21-W10-4：上游显式攻守事实 → 已有节点绑定为 W10 edge（复用服务底座，不另建一套）。
import {
  bindCombatNodes,
  syncCombatEdgeNodeTypes,
  autoBindCombatPairs,
  setCombatNodeTimeWithPairFollow,
  setCombatNodeDurationWithPairFollow,
} from './combat-pair-service.mjs?v=202612292140';
// WP12-H：道具 propScript 时间编译层——按动作节点的 playbackTimeMap 把作者偏移绑到源相位（runtime-only）。
import {
  compilePropTiming,
  mapPropOffsetToWindow,
  resolvePropAuthoredWindow,
} from './prop-timing-compile.mjs?v=202612292140';
// W6e：导入边界补强力正反打预设距离收敛（reverse_close 标 recipe= 时显式 dist/fov 也触发）。
import { injectOtsTightWalkIntoMacro } from './translation-agent.js?v=202612292140';
// W8-7：调度事务（快照 / 幂等 approach walk / 几何迁移 / 静态时间 ripple / 撤销）。纯模块，不依赖 DOM。
import {
  TimelineTransaction,
  captureTimelineState,
  restoreTimelineState,
  invalidateTimelineCaches,
} from './timeline-transaction.mjs?v=202612292140';
// W8UI-02：普通时间拖拽手势合并为一条编辑命令；与 W8 调度事务历史分栈。
import {
  TimelineEditHistory,
  TIMELINE_EDIT_COMMAND_SCHEMA,
} from './timeline-edit-history.mjs?v=202612292140';
import { executeTimelineEditOp } from './timeline-edit-ops.mjs?v=202612292140';
// W8-7b-seq：sequence 多时间窗调度批次（外层一个快照/撤销边界）。
import { applyScheduleBatch } from './schedule-batch-transaction.mjs?v=202612292140';
// W8-8：工程文档容器、调度 sidecar 往返与有限撤销栈；W8-11 format 真源。
import {
  serializeProjectDocument,
  parseProjectDocument,
  extractSchedulingSidecar,
  extractPlaybackSidecar,
  mergeSchedulingSidecar,
  normalizeMacroMergeStrategy,
} from './interchange/project-document.mjs?v=202612292140';
import {
  restoreCombatOffsets,
  applyCombatOffsetsToCharacters,
  syncCombatContacts,
} from './combat-playback.mjs?v=202612292140';
import { resolvePairEngagement, shouldSuppressPairedDefenseProp } from './w10-engagement-profile.mjs?v=202612292140';
import { applyPairedThrownPropChoreography } from './w10-thrown-prop-choreo.mjs?v=202612292140';
import { ScheduleHistory } from './schedule-history.mjs?v=202612292140';
import { createProjectFormat, computeContainRect } from './interchange/format-document.mjs?v=202612292140';
// W8DATA-01：旧宏重建工程的稳定 converge 身份只做确定性迁移规划与内存提升。
import {
  planLegacyIdentityMigration,
  applyLegacyIdentityPromotions,
} from './legacy-identity-migration.mjs?v=202612292140';
// W8-8d：SRT cue 稳定身份、幂等导入与按工程记忆的说话人映射。
import { parseSrt } from './interchange/srt-adapter.mjs?v=202612292140';
import {
  normalizeSpeakerMap,
  rememberSpeakerMapping,
  planCueImport,
} from './w8-cue-importer.mjs?v=202612292140';
// ★ 第88轮真机补正：lookHeight 回喂跨 realm 桥（嵌入 index 播放时，camera_cut 后把执行层
//   已记录的高度转发父页；父页 realm 的 translation-agent.refreshShotCritiqueFromExecution 消费）。
import { getExecutedLookHeights } from './shot-critic.js?v=202612292140';
// 第139轮：grammar 新增 resolveViewHeightBias（view→heightBias 唯一事实源）。
//   ★ 版本戳必须与 cut-player.html / cinematic.js 同步递增到 v112 ——
//     漏改此处会让本模块复用旧 grammar 副本 ⇒「看起来改了其实没改」= 假绿（第71轮踩坑）。
// 【T8·枚举归一化】写入口（setCameraParam）需把 shotType/lens/rig 的中文名/大写/近义词
//   归一化成正式键。正式键与执行层同源：SHOT_DISTANCE/SHOT_ALIAS（景别大写键）、
//   LENS_FEEL + matchLensFromText（焦段）、RIG_V2 + matchCameraRigFromText（运镜）。
//   ★ 只加读字典/纯函数 import，不改 resolveShotKey/resolveLensFov/rigTrajectoryV2 的回落逻辑。
import { resolveLaunchAzimuth, SHOT_DISTANCE, SHOT_ALIAS,
  LENS_FEEL, matchLensFromText, RIG_V2, matchCameraRigFromText,
  resolveSemanticField, computeGroupBounds, resolveConvergeRadius, resolveHalfNormal,
  V4_BODY, defaultAnchorForShot, FRAME_ASPECT_DEFAULT } from './cinematic-grammar.js?v=202612292140';
import { PoseSnapshot, applyEase } from './animation-engine.js?v=202612292140';
import { ParticleSystem } from './particles.js?v=202612311730';
import { normalizeWeather, applyWeatherEnvironment, spawnWeatherParticles } from './weather-presets.js?v=202612311730';
// 【第F04 轮】动作节点写入门（白名单 / 拒绝表 / 近似提示）。纯函数零依赖模块，
//   单独成文件是为了能被 Node 直接 require 做单元测试（cut-player.js 本身 import three，跑不动）。
//   ★ cut-player.html 引用本文件的版本戳已同步递增，漏改会复用旧副本 ⇒ 门禁假绿。
import { checkCamParamForNode, CAM_NODE_FIELD_WHITELIST, stripRigDeadKeys, stripDeadCameraKeys } from './cam-param-guard.js?v=202612292140';   // 【第274轮·F04c】v4→v5：表 E「字段×节点类型」矩阵新增导出 stripDeadCameraKeys；版本戳同步递增防浏览器复用旧副本
import { getActionMeta, isMovementAction, isOneshotAction } from './node-registry.js?v=202612292140'; import { getDuration } from './actions/action-registry.js?v=202612292140';   // 第61轮：stance/needsTarget 派生（category/target 缺省不再硬编码 type 枚举）· 第80轮 L62：面板动作时长改取 getDuration（单一真源）
// WP32：防守位移规划（纯函数）：移动防守默认后撤/侧移 path 由站位+攻击者方向算出，不朝原点乱走
import { isMovableDefense, planDefenseMotion, defenseMobilityOf, parseActionPath as _dmParsePath, pathLengthXZ as _dmPathLen } from './defense-mobility.mjs?v=202612292140';

// ============================================================
// 动作库（节点目录）：标准动作 / 夸张动作 / pose 静态姿态
// ============================================================
export const ACTION_LIBRARY = {
  // —— 移动动作（第4分类，放最前）：从一点移动到另一点，有起止两点 + 寻路绕建筑 ——
  // needsPath = 移动动作标记：这类动作在小地图上拖「起止两点」，自动 findPath 绕开建筑。
  // 固定动作（下面三类）只有「发生点」（position），小地图上拖「一个点」。
  movement: [
    { type: 'walk',      label: '行走',     icon: '🚶', duration: 3,   desc: '沿路径行走', needsPath: true },
    { type: 'run',       label: '奔跑',     icon: '🏃', duration: 2,   desc: '快速奔跑', needsPath: true },
    // 第91轮：一次性移动动作（动画播放一次，位移同步完成，非 walk/run 的左右腿循环）
    // oneshot: true = 单独动作循环标记；variant 区分肢体（left/right/neutral）
    { type: 'fly',       label: '飞行',     icon: '🦸', duration: 1.6, desc: '超人式横向飞行(手臂并身)', needsPath: true, oneshot: true, animState: 'flying', variant: 'neutral' },
    { type: 'fly',       label: '左手前飞', icon: '🫲', duration: 1.6, desc: '左手向前飞行', needsPath: true, oneshot: true, animState: 'flying', variant: 'left' },
    { type: 'fly',       label: '右手前飞', icon: '🫱', duration: 1.6, desc: '右手向前飞行', needsPath: true, oneshot: true, animState: 'flying', variant: 'right' },
    { type: 'leap_fwd',  label: '前跃',     icon: '🤸', duration: 1.0, desc: '向前跃出', needsPath: true, oneshot: true, animState: 'leap_forward', variant: 'neutral' },
    { type: 'leap_fwd',  label: '左腿前跃', icon: '🦿', duration: 1.0, desc: '左腿主导前跃', needsPath: true, oneshot: true, animState: 'leap_forward', variant: 'left' },
    { type: 'leap_fwd',  label: '右腿前跃', icon: '🦵', duration: 1.0, desc: '右腿主导前跃', needsPath: true, oneshot: true, animState: 'leap_forward', variant: 'right' },
    { type: 'leap_back', label: '后跃',     icon: '↩️', duration: 1.0, desc: '向后跃退', needsPath: true, oneshot: true, animState: 'leap_backward', variant: 'neutral' },
    { type: 'leap_back', label: '左腿后跃', icon: '🦿', duration: 1.0, desc: '左腿主导后跃', needsPath: true, oneshot: true, animState: 'leap_backward', variant: 'left' },
    { type: 'leap_back', label: '右腿后跃', icon: '🦵', duration: 1.0, desc: '右腿主导后跃', needsPath: true, oneshot: true, animState: 'leap_backward', variant: 'right' },
    { type: 'slide',     label: '落地滑行', icon: '🛬', duration: 1.2, desc: '落地后滑行减速', needsPath: true, oneshot: true, animState: 'slide_landing', variant: 'neutral' },
    { type: 'slide',     label: '左腿滑行', icon: '🦿', duration: 1.2, desc: '左腿伸直滑行', needsPath: true, oneshot: true, animState: 'slide_landing', variant: 'left' },
    { type: 'slide',     label: '右腿滑行', icon: '🦵', duration: 1.2, desc: '右腿伸直滑行', needsPath: true, oneshot: true, animState: 'slide_landing', variant: 'right' },
    // —— WP32：移动防守（5）—— 动作本体就离开原地（后撤/侧滚/侧闪），一次性位移（动画与位移同 duration 同步）
    //   needsPath/oneshot/animState 与 node-registry / defense-mobility.mjs 同源；拖入时默认 path 由
    //   planDefenseMotion 按「当前站位 + 远离攻击者方向 + defaultDist」生成（不再朝原点走）。
    { type: 'retreat_dodge', label: '撤步闪',   icon: '💨', duration: getDuration('retreat_dodge'), desc: '整身后撤让剑贴胸掠过（移动防守·远离攻击者）', needsTarget: true, needsPath: true, oneshot: true, animState: 'retreat_dodge', variant: 'neutral' },
    { type: 'roll_out',      label: '滚地脱出', icon: '🌀', duration: getDuration('roll_out'), desc: '团身侧滚脱出弹道（移动防守·侧后滚出）', needsTarget: true, needsPath: true, oneshot: true, animState: 'roll_out', variant: 'neutral' },
    { type: 'dodge_weapon',  label: '闪避武器（武器落地消失）', icon: '💨', duration: (getDuration('dodge_weapon') ?? getActionMeta('dodge_weapon').duration), desc: '侧身躲过飞来的武器（移动防守·侧让）', needsTarget: true, needsPath: true, oneshot: true, animState: 'dodging_weapon', variant: 'neutral' },
    { type: 'dodge',         label: '翻滚闪避', icon: '🌀', duration: getDuration('dodge'), intensity: 1.5, desc: '夸张翻滚闪开（移动防守·侧后翻滚）', needsPath: true, oneshot: true, animState: 'dodge', variant: 'neutral' },
    { type: 'backstep',      label: '后撤步',   icon: '↩️', duration: getDuration('backstep'), intensity: 1.4, desc: '快速后撤（移动防守·正面后撤）', needsPath: true, oneshot: true, animState: 'backstepping', variant: 'neutral' },
  ],

  // —— 标准动作（intensity 默认 1.0）——
  // duration = 动作内在预设时长（秒）：贴合每个动作的真实表演节奏，避免「小鸡啄米」式过短。
  // 未来要调单个动作，改这里对应条目的 duration 即可（单一事实来源）。
  standard: [
    { type: 'idle',      label: '待机',     icon: '🧍', duration: 2,   desc: '自然站立呼吸' },
    { type: 'wave',      label: '挥手',     icon: '👋', duration: getDuration('wave'),     desc: '打招呼挥手' },
    { type: 'bow',       label: '鞠躬',     icon: '🙇', duration: getDuration('bow'),      desc: '弯腰致意' },
    { type: 'nod',       label: '点头',     icon: '🙂', duration: getDuration('nod'),      desc: '点头同意' },
    { type: 'shake_head',label: '摇头',     icon: '🙅', duration: getDuration('shake_head'), desc: '摇头否认' },
    { type: 'talk',      label: '对话',     icon: '🗣️', duration: getDuration('talk'),      desc: '说话时的体态：轻点头、偶尔比划' },
    { type: 'point',     label: '指向',     icon: '👉', duration: getDuration('point'),    desc: '指向方向' },
    { type: 'look_around',label:'环顾',     icon: '👀', duration: getDuration('look_around'), desc: '环顾四周' },
    { type: 'shrug',     label: '耸肩',     icon: '🤷', duration: getDuration('shrug'),    desc: '耸肩无奈' },
    { type: 'stretch',   label: '伸展',     icon: '🙆', duration: getDuration('stretch'),  desc: '伸展身体' },
    { type: 'sit',       label: '坐下',     icon: '🪑', duration: 2,   desc: '坐下休息' },
    { type: 'stand',     label: '站起',     icon: '🧍', duration: getDuration('stand'),    desc: '从坐姿站起' },
    { type: 'jump',      label: '跳跃',     icon: '🦘', duration: getDuration('jump'),     desc: '原地跳跃' },
    { type: 'face',      label: '面向',     icon: '🎯', duration: 1,   desc: '转向面向目标角色', needsTarget: true },
    { type: 'stop',      label: '停止',     icon: '⏹️', duration: getDuration('stop'),     desc: '停止移动/当前动作' },
    { type: 'look_at',   label: '注视',     icon: '👀', duration: 1.5, desc: '持续注视目标角色', needsTarget: true },
    { type: 'remove',    label: '移除',     icon: '💨', duration: 0.6, desc: '角色离场移除' },
    // Wave5·UI打通：Wave4-B D11 复合动作补注册（摔桌/举拳停半空/握拳振臂/仰头长啸/连击）
    { type: 'slam_desk',           label: '摔桌',       icon: '😤', duration: getDuration('slam_desk'), desc: '双手猛拍桌面' },
    { type: 'raise_fist_half',     label: '举拳停半空', icon: '✊', duration: getDuration('raise_fist_half'), desc: '拳举到一半蓄力停住' },
    { type: 'pump_fist',           label: '握拳振臂',   icon: '💪', duration: getDuration('pump_fist'), desc: '握拳上下振臂鼓劲' },
    { type: 'throw_head_back_yell',label: '仰头长啸',   icon: '🗣️', duration: getDuration('throw_head_back_yell'), desc: '仰头向天大声呼喊' },
    { type: 'combo',               label: '连击',       icon: '🥊', duration: getDuration('combo'), desc: '连续攻击组合拳' },
    { type: 'lie_down',            label: '躺下',       icon: '🛌', duration: getDuration('lie_down'), desc: '被击倒后仰面躺地不起：前 0.85s 倒向平躺，其后保持仰卧微弱呼吸（标准动作组，由节点时长决定躺多久）' },
  ],

  // —— 夸张动作（intensity > 1，复用同一动作引擎，幅度更大）——
  exaggerated: [
    { type: 'wave',      label: '热情挥手', icon: '🙌', duration: getDuration('wave'),     intensity: 1.8, desc: '大幅挥手' },
    { type: 'cheer',     label: '欢呼',     icon: '🎉', duration: getDuration('cheer'),    intensity: 1.6, desc: '欢呼雀跃' },
    { type: 'attack',    label: '猛击',     icon: '👊', duration: getDuration('attack'),   intensity: 1.8, desc: '重拳出击' },
    { type: 'kick',      label: '飞踢',     icon: '🦵', duration: getDuration('kick'),     intensity: 1.7, desc: '强力踢击' },
    { type: 'uppercut',  label: '上勾拳',   icon: '🥊', duration: getDuration('uppercut'), intensity: 2.0, desc: '致命上勾拳' },
    { type: 'cast',      label: '施法',     icon: '✨', duration: getDuration('cast'),     intensity: 1.6, desc: '强力施法' },
        { type: 'hit',       label: '被击倒',   icon: '💥', duration: getDuration('hit'),      intensity: 1.5, desc: '受击倒地' },
    { type: 'bow',       label: '深鞠躬',   icon: '🫡', duration: getDuration('bow'),      intensity: 1.6, desc: '90度深鞠躬' },
    { type: 'jump',      label: '腾空跳',   icon: '🚀', duration: getDuration('jump'),     intensity: 1.8, desc: '高高跳起' },
    { type: 'stretch',   label: '大幅伸展', icon: '🙌', duration: getDuration('stretch'),  intensity: 1.6, desc: '夸张伸展' },
    // D15 四档倒地体态（运行时由另一并行 agent 实现，此处仅加 GUI 条目使其可拖入时间线）
    { type: 'stagger',   label: '受击踉跄', icon: '😵', duration: getDuration('stagger'), intensity: 1.5, desc: '受击后踉跄后退几步' },
  ],

  // —— pose 静态姿态（18 关节定格，来自 pose-studio 识别）——
  pose: [
    { type: 'pose', label: 'T字站立', icon: '🧍', duration: 2, joints: {
      leftArm:{x:0,y:0,z:1.5}, rightArm:{x:0,y:0,z:-1.5},
      leftForearm:{x:0,y:0,z:0}, rightForearm:{x:0,y:0,z:0}
    }, desc: '双臂平举 T 字' },
    { type: 'pose', label: '举手', icon: '🙋', duration: 2, joints: {
      leftArm:{x:-2.9,y:0,z:0}, rightArm:{x:-2.9,y:0,z:0},
      leftForearm:{x:0,y:0,z:0}, rightForearm:{x:0,y:0,z:0}
    }, desc: '双臂高举过头' },
    { type: 'pose', label: '单手指点', icon: '☝️', duration: 2, joints: {
      leftArm:{x:-1.2,y:0,z:0.3}, leftForearm:{x:-0.8,y:0,z:0}
    }, desc: '左臂前伸指向' },
    { type: 'pose', label: '思考者', icon: '🤔', duration: 2, joints: {
      leftArm:{x:-1.1,y:0.2,z:0.4}, leftForearm:{x:-2.4,y:0,z:0},
      head:{x:0.2,y:0,z:0}, neck:{x:0.2,y:0,z:0}
    }, desc: '托腮思考' },
    { type: 'pose', label: '马步', icon: '🧘', duration: 2, joints: {
      leftLeg:{x:-0.4,y:0,z:0.4}, rightLeg:{x:-0.4,y:0,z:-0.4},
      leftShin:{x:0.8,y:0,z:0}, rightShin:{x:0.8,y:0,z:0}
    }, desc: '马步下蹲' },
    { type: 'pose', label: '胜利', icon: '✌️', duration: 2, joints: {
      leftArm:{x:0,y:0,z:2.5}, rightArm:{x:0,y:0,z:-2.5},
      leftForearm:{x:0,y:0,z:0.3}, rightForearm:{x:0,y:0,z:-0.3}
    }, desc: '双臂 V 字胜利' },
    // D15 四档倒地体态（运行时由另一并行 agent 实现，此处仅加 GUI 条目；
    //   type 即动作 id，不带 joints——由运行时动画驱动，不是静态 18 关节定格）
    { type: 'kneel_cough',     label: '跪撑咳嗽', icon: '🤧', duration: getDuration('kneel_cough'), desc: '跪地撑身咳嗽' },
    { type: 'pant_on_knee',     label: '撑膝喘气', icon: '😮‍💨', duration: getDuration('pant_on_knee'), desc: '战后弯腰双手撑膝大口喘气' },
    { type: 'fall_back_stiff', label: '僵直后倒', icon: '🫠', duration: getDuration('fall_back_stiff'), desc: '僵直向后倒地' },
    { type: 'hang_off_edge',   label: '扒沿悬垂', icon: '🪢', duration: getDuration('hang_off_edge'), desc: '扒住边缘身体悬垂' },
  ],

  // —— 第61轮·武器动作（攻/守两大类）——
  //   stance/weapon/propScript 的单一真值源在 node-registry.js ACTIONS 表
  //   （weapon:'held'|'incoming' 是第66轮 L37-A 对死字段 needsProp 的语义改造）；
  //   本表只放 UI 展示字段（label/icon/duration/desc/needsTarget —— 与 face/look_at 同模式）。
  weapon_attack: [
    { type: 'throw_light',  label: '掷剑（武器落地消失）', icon: '🗡️', duration: 1.2, desc: '把武器掷向目标', needsTarget: true },
    { type: 'throw_heavy',  label: '重掷（武器落地消失）', icon: '🔨', duration: 1.6, desc: '奋力掷出重型武器', needsTarget: true },
    // 第68轮扩编 A1~A14（43 号文档 §3）
    { type: 'thrust_step',       label: '踏步刺',   icon: '🗡️', duration: getDuration('thrust_step'), desc: '垫步前冲直线刺取胸口', needsTarget: true },
    { type: 'overhead_swing',    label: '抡劈',     icon: '🪓', duration: getDuration('overhead_swing'), desc: '抡臂立圆一周由上而下劈落', needsTarget: true },
    { type: 'rising_swing',      label: '反撩',     icon: '⚔️', duration: getDuration('rising_swing'), desc: '沉身贴身由下向上撩起', needsTarget: true },
    { type: 'sweep_cut',         label: '横斩',     icon: '⚔️', duration: getDuration('sweep_cut'), desc: '平剑水平横扫过肩线', needsTarget: true },
    { type: 'wrist_flick',       label: '点腕',     icon: '⚡', duration: getDuration('wrist_flick'), desc: '提腕短促下点的试探技', needsTarget: true },
    { type: 'cloud_hew',         label: '云劈',     icon: '☁️', duration: getDuration('cloud_hew'), desc: '头顶绕环一周接下劈', needsTarget: true },
    { type: 'flower_thrust',     label: '腕花连刺', icon: '🌸', duration: getDuration('flower_thrust'), desc: '绕腕两周接前后双刺', needsTarget: true },
    { type: 'spin_parry_thrust', label: '转身挂刺', icon: '🌀', duration: getDuration('spin_parry_thrust'), desc: '转身半周挂开来势顺势直刺', needsTarget: true },
    { type: 'feint_lash',        label: '虚点变撩', icon: '💫', duration: getDuration('feint_lash'), desc: '假点面门中途变撩下盘', needsTarget: true },
    { type: 'boomerang_throw',   label: '回旋掷',   icon: '🪃', duration: getDuration('boomerang_throw'), desc: '掷出回旋飞回手中接住', needsTarget: true },
    { type: 'lob_dive',          label: '高抛坠刺', icon: '🗡️', duration: getDuration('lob_dive'), desc: '高抛悬停半拍垂直坠刺', needsTarget: true },
    { type: 'ground_skimmer',    label: '贴地掠',   icon: '🗡️', duration: getDuration('ground_skimmer'), desc: '贴地滑行弹起削其小腿', needsTarget: true },
    { type: 'hover_threat',      label: '悬停威慑', icon: '👁️', duration: getDuration('hover_threat'), desc: '剑悬停目标脸前自转召回', needsTarget: true },
    { type: 'throw_reclaim',     label: '掷而复夺', icon: '🤸', duration: getDuration('throw_reclaim'), desc: '掷出弹空跃起半空接回', needsTarget: true },
    // Wave5·UI打通：Wave4-B D9 武器类补注册（拔剑/收刀/拄杖/挥鞭）
    { type: 'draw_sword',      label: '拔剑',     icon: '🗡️', duration: getDuration('draw_sword'),      desc: '从鞘中拔出剑' },
    { type: 'sheathe_sword',   label: '收刀',     icon: '⚔️', duration: getDuration('sheathe_sword'),   desc: '将剑归入鞘中' },
    { type: 'plant_staff',     label: '拄杖',     icon: '🪄', duration: getDuration('plant_staff'),     desc: '法杖拄地撑身' },
    { type: 'whip_lash',       label: '挥鞭',     icon: '⚡', duration: getDuration('whip_lash'),       desc: '挥鞭抽击目标', needsTarget: true },
  ],
  weapon_defense: [
    { type: 'parry_kick',   label: '踢挡（武器落地消失）', icon: '🦵', duration: 1.4, desc: '踢开来袭的武器', needsTarget: true },
    // 第68轮扩编 D1~D14（43 号文档 §4）
    { type: 'overhead_block',  label: '头顶格挡', icon: '🛡️', duration: getDuration('overhead_block'), desc: '剑横过头架上托硬架来袭', needsTarget: true },
    { type: 'deflect_side',    label: '侧挂',     icon: '🛡️', duration: getDuration('deflect_side'), desc: '剑尖贴身挂开来袭导向侧翼', needsTarget: true },
    { type: 'low_stop',        label: '下截',     icon: '🛡️', duration: getDuration('low_stop'), desc: '斜剑下截断来袭线', needsTarget: true },
    { type: 'sweep_block',     label: '扫格',     icon: '🛡️', duration: getDuration('sweep_block'), desc: '低位平剑横拦顶停来袭', needsTarget: true },
    { type: 'spiral_unload',   label: '绞卸',     icon: '🌀', duration: getDuration('spiral_unload'), desc: '立圆绞转把来力旋偏', needsTarget: true },
    { type: 'catch_return',    label: '接剑还掷', icon: '🤺', duration: getDuration('catch_return'), desc: '半空接住来袭原路掷回', needsTarget: true },
    { type: 'pin_press',       label: '扣压',     icon: '🛡️', duration: getDuration('pin_press'), desc: '左手助按把来袭压死身前', needsTarget: true },
    { type: 'near_miss_wrap',  label: '贴险缠臂', icon: '⚔️', duration: getDuration('near_miss_wrap'), desc: '肩颈后仰腕外翻缠开来剑', needsTarget: true },
    { type: 'brush_up',        label: '拂撩上挑', icon: '🗡️', duration: getDuration('brush_up'), desc: '低位腕花把贴地来袭挑向上方', needsTarget: true },
    { type: 'turn_deflect',    label: '转身卸掷', icon: '🌀', duration: getDuration('turn_deflect'), desc: '转身让锋擦背反手引向第三方向', needsTarget: true },
    { type: 'hover_parley',    label: '悬停对峙', icon: '⚔️', duration: getDuration('hover_parley'), desc: '剑脊轻拨悬停来剑改变朝向', needsTarget: true },
    { type: 'cast_counter',    label: '弃械迎击', icon: '⚔️', duration: getDuration('cast_counter'), desc: '掷出己剑迎撞来袭空手收势', needsTarget: true },
    // Wave5·UI打通：Wave4-B D9 武器类补注册（剑格挡/剑碎裂）
    { type: 'sword_parry',     label: '剑格挡',   icon: '🛡️', duration: getDuration('sword_parry'),     desc: '举剑横挡来袭武器', needsTarget: true },
    { type: 'blade_shatter',   label: '剑碎裂',   icon: '💥', duration: getDuration('blade_shatter'),   desc: '格挡失败剑被打飞碎裂', needsTarget: true },
  ],
};

// 动作类型 → Timeline 事件类型映射（character_* 事件）
const ACTION_EVENT_MAP = {
  idle: 'character_idle',
  walk: 'character_walk',
  run: 'character_run',
  stop: 'character_stop',
  wave: 'character_wave',
  attack: 'character_attack',
  cast: 'character_cast',
  sit: 'character_sit',
  stand: 'character_stand',
  jump: 'character_jump',
  bow: 'character_bow',
  nod: 'character_nod',
  shake_head: 'character_shake_head',
  look_around: 'character_look_around',
  point: 'character_point',
  cheer: 'character_cheer',
  hit: 'character_hit',
  dodge: 'character_dodge',
  shrug: 'character_shrug',
  kick: 'character_kick',
  uppercut: 'character_uppercut',
  backstep: 'character_backstep',
  stretch: 'character_stretch',
  // 第91轮：一次性移动动作
  fly: 'character_fly',
  leap_fwd: 'character_leap_fwd',
  leap_back: 'character_leap_back',
  slide: 'character_slide',
  pose: 'character_pose',
  face: 'character_face',
  look_at: 'character_look_at',
  remove: 'character_remove',
  // 第61轮：武器动作（攻/守两大类）
  throw_light: 'character_throw_light',
  throw_heavy: 'character_throw_heavy',
  parry_kick: 'character_parry_kick',
  dodge_weapon: 'character_dodge_weapon',
  // 第68轮扩编：28 个新动作（genericDispatch 泛化分发，cinematic 读 animState）
  thrust_step: 'character_thrust_step',
  overhead_swing: 'character_overhead_swing',
  rising_swing: 'character_rising_swing',
  sweep_cut: 'character_sweep_cut',
  wrist_flick: 'character_wrist_flick',
  cloud_hew: 'character_cloud_hew',
  flower_thrust: 'character_flower_thrust',
  spin_parry_thrust: 'character_spin_parry_thrust',
  feint_lash: 'character_feint_lash',
  boomerang_throw: 'character_boomerang_throw',
  lob_dive: 'character_lob_dive',
  ground_skimmer: 'character_ground_skimmer',
  hover_threat: 'character_hover_threat',
  throw_reclaim: 'character_throw_reclaim',
  overhead_block: 'character_overhead_block',
  deflect_side: 'character_deflect_side',
  low_stop: 'character_low_stop',
  retreat_dodge: 'character_retreat_dodge',
  roll_out: 'character_roll_out',
  sweep_block: 'character_sweep_block',
  spiral_unload: 'character_spiral_unload',
  catch_return: 'character_catch_return',
  pin_press: 'character_pin_press',
  near_miss_wrap: 'character_near_miss_wrap',
  brush_up: 'character_brush_up',
  turn_deflect: 'character_turn_deflect',
  hover_parley: 'character_hover_parley',
  cast_counter: 'character_cast_counter',
  // Wave1B·D15 体态反应四档 + Wave4B·D9 武器六 + Wave4B·D11 复合五
  stagger: 'character_stagger',
  kneel_cough: 'character_kneel_cough',
  talk: 'character_talk',
  pant_on_knee: 'character_pant_on_knee',
  lie_down: 'character_lie_down',
  fall_back_stiff: 'character_fall_back_stiff',
  hang_off_edge: 'character_hang_off_edge',
  draw_sword: 'character_draw_sword',
  sheathe_sword: 'character_sheathe_sword',
  sword_parry: 'character_sword_parry',
  blade_shatter: 'character_blade_shatter',
  plant_staff: 'character_plant_staff',
  whip_lash: 'character_whip_lash',
  slam_desk: 'character_slam_desk',
  raise_fist_half: 'character_raise_fist_half',
  pump_fist: 'character_pump_fist',
  throw_head_back_yell: 'character_throw_head_back_yell',
  combo: 'character_combo',
};

/**
 * 第91轮：判断动作类型是否为「移动类」（有起止两点、寻路绕建筑）。
 * walk/run 是循环移动；fly/leap_fwd/leap_back/slide 是一次性移动（oneshot）。
 * @param {string} type - 动作类型
 * @returns {boolean}
 */
export function isMovementType(type) {
  // WP32：单源 = node-registry.isMovementAction（读 ACTIONS.movement；5 个移动防守经 defense-mobility 真源注入）
  return isMovementAction(type);
}

/**
 * 第91轮：判断动作类型是否为「一次性移动动作」（动画播放一次，位移同步完成）。
 * WP32：单源 = node-registry.isOneshotAction（含 fly/leap_fwd/leap_back/slide 与 5 个移动防守）。
 * @param {string} type - 动作类型
 * @returns {boolean}
 */
export function isOneShotMoveType(type) {
  return isOneshotAction(type);
}

/**
 * 【第16轮】取帧用的动作名 —— 与**播放**同一口径。
 *
 * 为什么必须是单独一个函数：播放走 `oneShotMoveAlong(node.animState, ...)` → `_changeState('flying')`，
 * 而取帧此前走 `node.type`（`'fly'`）。两个名字只有第一个能被 action-registry 解析到模块，
 * 第二个落空 ⇒ `getPoseSnapshot` 返回 null ⇒ `_jointsForApply(null)` 铺满全零 ⇒
 * 12 种一次性移动动作（fly/leap_fwd/leap_back/slide 各 3 个变体）的三格画面是「笔直站着」，
 * 而卡片形态、文字、拖动、像素计数全部正常。
 *
 * 口径：`animState` 优先（一次性动作的引擎状态名），缺省回退 `type`（walk/run 与定点动作同形）。
 * params 可传节点（node）或动作库定义（ACTION_LIBRARY 条目），两者这三键同形。
 * @param {{type?:string, animState?:string}} x
 * @returns {string|null}
 */
export function frameActionKey(x) {
  if (!x || typeof x !== 'object') return null;
  return x.animState || x.type || null;
}

/**
 * 第61轮：动作 type → 节点 category。
 * 单一派生源 = node-registry 的 stance 元数据（不另立 type 枚举表——另立必与 ACTIONS 表分叉）。
 * movement 类在上面调用方先行判定，这里只管定点类。
 */
function _categoryOf(type) {
  const meta = getActionMeta(type);
  if (meta && meta.stance === 'attack') return 'weapon_attack';
  if (meta && meta.stance === 'defense') return 'weapon_defense';
  return 'standard';
}

// 【P15·互斥告警】launchAz/launchAzEnd（发射相对角）与 azimuth/azimuthEnd（绝对方位角）
//   语义互斥：buildMacro 里 launchAz 折算后**覆盖** azimuth（cut-player.js:1634 覆盖 :1620）。
//   CLI 先写 azimuth 再写 launchAz 时，前者被静默吞掉——这是「写了无效」的变种，护栏该兜。
//   本表是「写入一方 ⇒ 检测另一方是否已有值」的配对；胜方是 launchAz 族（buildMacro 优先）。
const CAM_MUTEX_PAIRS = Object.freeze({
  launchAz: 'azimuth',
  azimuth: 'launchAz',
  launchAzEnd: 'azimuthEnd',
  azimuthEnd: 'launchAzEnd',
});
const CAM_MUTEX_WINNERS = new Set(['launchAz', 'launchAzEnd']);

// ============================================================
// 【T8·枚举归一化】写入口专用的值归一化（纯函数，可随浏览器探针验证）
// ============================================================
/**
 * 把 shotType / lens / rig 三种枚举值归一化成「正式键」。
 *
 * ★ 为什么放写入口（setCameraParam）而不是 guard / 消费端：
 *   1. 消费端 resolveShotKey（→MEDIUM）/ resolveLensFov（→55°）/ rigTrajectoryV2（→原地不动）
 *      的静默回落是**兜底**，不是写入端该有的行为——CLI 拼中文/大写/近义词时不该被静默吞掉。
 *      铁律：不动这三个消费端函数（回归 832/0 依赖它们的回落语义逐位不变）。
 *   2. guard（cam-param-guard.js）的契约是「零依赖纯函数 + 只管字段名」，塞值归一化会破坏
 *      它的零依赖性质并引入 cinematic-grammar 依赖。故归一化落在已 import 本字典的 cut-player.js。
 *
 * 正式键定义（与执行层同源，不另造映射表）：
 *   - shotType：SHOT_DISTANCE 的大写枚举 key（即 resolveShotKey 的返回值，如 WIDE / CLOSE_UP）
 *   - lens    ：LENS_FEEL 的小写 key（如 wide_spatial / natural_35mm）
 *   - rig     ：RIG_V2 的小写 key（如 dutch_tilt / pan_left）
 *
 * 归一化语义：
 *   - 已是正式键 → 原样返回
 *   - 大写/大小写混合 → 小写正式键（lens/rig）或大写正式键（shotType）
 *   - 中文/近义词 → 用既有词典（SHOT_ALIAS / matchLensFromText / matchCameraRigFromText）映射
 *   - 识别失败 → 返回 null（调用方据此**拒绝写入并告警**，绝不静默回落）
 *
 * ★ 第184轮·方向A：shotType/lens/rig 三分支改调统一入口 `resolveSemanticField`，
 *   行为逐位不变（内部就是同一批词典），但收敛了「调用方自己记哪个字段调哪个函数」的散落。
 *   ★ 扩展：新增 support/relation/anchor 三分支（此前这 3 个词典零调用，未接任何入口）。
 *
 * @param {string} key  字段名：shotType | lens | rig | support | relation | anchor
 * @param {*} value     待归一化的原始值
 * @returns {string|null} 正式键；识别失败返回 null
 */
function normalizeCamEnumValue(key, value) {
  if (typeof value !== 'string' || value === '') return null;

  // —— shotType：特殊在「大小写混合别名」也要接受（正式键是大写）——
  if (key === 'shotType') {
    if (SHOT_DISTANCE[value]) return value;              // 已是正式大写键
    if (SHOT_ALIAS[value]) return SHOT_ALIAS[value];     // 小写/中文别名 → 大写正式键
    const lv = value.toLowerCase();
    if (SHOT_ALIAS[lv]) return SHOT_ALIAS[lv];           // 大小写混合别名 → 大写正式键
    return null;
  }

  // —— lens / rig：小写正式键，接受大写输入 ——
  if (key === 'lens' || key === 'rig') {
    const table = key === 'lens' ? LENS_FEEL : RIG_V2;
    if (table[value]) return value;                      // 已是正式键
    const lv = value.toLowerCase();
    if (table[lv]) return lv;                            // 大写 → 小写正式键
    // 中文/近义词 → 统一入口（内部按 key 分发到对应词典）
    const r = resolveSemanticField(key, value);
    return r ? r.value : null;
  }

  // —— 第184轮新增：support / relation / anchor 接统一入口 ——
  // 第104轮 W2：anchorEnd 与 anchor 同一值域/归一器（语义词典只有 anchor 一份）。
  if (key === 'support' || key === 'relation' || key === 'anchor' || key === 'anchorEnd') {
    const r = resolveSemanticField(key === 'anchorEnd' ? 'anchor' : key, value);
    return r ? r.value : null;
  }

  return null;
}

// ============================================================
// 剪映式播放器引擎
// ============================================================

// ★ Wave8-B：场景默认氛围单一事实来源（sceneType → 环境参数）
//   背景：本文件原在 _applyEnvironment 末尾手写了一串 if/else 兜底压暗
//   throne_room / underground_bridge / snowy_yard / dojo，与 game.js
//   那份是两套等价散代码。每加一个新场景要同时改两处 if/else 链，
//   漏一处就会默认亮蓝天 0x87ceeb，违反开闭。
//   现统一为查表：加新场景 = 往本表加一行，不动逻辑代码。
//   仅当用户未显式传 time / weather 时才应用；显式 time/weather 走上面
//   的时间/天气分支（保持原优先级）。查不到的 sceneType（含 temple）
//   直接沿用上面分支结果。
//
//   ★ 同步约束：本文件与 js/game.js 是两个独立运行入口，本表在 game.js
//     顶部有一份完全等价的副本。任一侧增删/改值必须同步另一侧，否则两个
//     入口对同一场景会渲染出不同氛围（同源不同形 = 隐性 bug）。
//
//   字段与 game.js 完全一致：
//     background       背景色（HEX）
//     fogNear/fogFar   THREE.Fog 线性雾的近/远裁剪距离
//     ambientIntensity this.ambientLight.intensity 覆盖值
const SCENE_ENV_MAP = {
  throne_room:       { background: 0x1a0a14, ambientIntensity: 0.35, fogNear: 18, fogFar: 55 }, // 暗紫红，王座厅篝火
  underground_bridge:{ background: 0x0a0f1a, ambientIntensity: 0.25, fogNear: 12, fogFar: 45 }, // 极暗蓝黑，地底
  snowy_yard:        { background: 0xdde4ee, ambientIntensity: 0.8,  fogNear: 30, fogFar: 80 }, // 冷灰白，落雪
  dojo:              { background: 0xe8dcc0, ambientIntensity: 0.9,  fogNear: 40, fogFar: 100 }, // 暖米黄，木构
  // temple 刻意不进表：寺庙本就该明亮庄重，沿用默认 day 蓝天 0x87ceeb。
};

export class CutPlayer {
  constructor(container, options = {}) {
    this.container = container;
    this.width = options.width || container.clientWidth || 800;
    this.height = options.height || container.clientHeight || 500;

    // 场景
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.clock = null;
    this.world = null;
    this.characterMgr = null;
    this.cameraCtrl = null;
    this.fadeEffect = null;
    // 播放结束收尾黑场的淡出时长（秒）。可由外部按需覆盖：player.endFadeDuration = 1.5
    this.endFadeDuration = 0.8;
    this.subtitleSystem = null;
    this.timeline = null;
    this.particleSystem = null;
    this.ambientLight = null;

    // 场景环境参数（type/time/fog/weather/particles），默认草原日间
    this.sceneParams = { type: 'plains', time: 'day' };
    this._lastSceneSig = null;

    // 尾帧：手动指定的「总时长锚点」（秒）。null = 未设尾帧（时长由内容自动推算）。
    // 设了尾帧后，总时长 = tailDuration，尾帧必须位于轨道条最后，其后禁止再插入内容。
    this.tailDuration = null;
    // 全局播放倍率（1.0 = 原速；0.9 = 0.9 倍速）。作用于播放主循环 delta。
    this.rate = 1.0;

    // 播放状态
    this.isPlaying = false;
    this.isPaused = false;
    // 20261231 纯播放态（主页「开始播放」）：关闭工程画幅 letterbox，按当前网页视口全宽铺满（顶到左右两端）。
    // 剪辑台编辑态/使用场景去剪辑台保持原有 filmAspect 居中 letterbox。
    this.fullBleedPlayback = false;
    // 【2026-12-29 小地图节点循环】区间循环播放：{start,end,anchorNodeId,charId} | null
    this._clipLoop = null;
    this._inClipLoopWrap = false;
    this.surfaceY = 0;
    // 镜头接管标志：播放中触发过 camera_* 事件后由镜头系统接管相机
    this._cameraDriven = false;

    // 时间线数据模型：多人物 = 平行泳道（每角色一条独立时间轴 = 剪映的"不同轴/图层"）
    // tracks = [{ id: 'A', skin: 'hero', position: [-3,15,0], nodes: [{id, type, category, time, duration, intensity, joints, transition, triggers}] }]
    // 第79轮：镜头字段已铺平到动作节点（shotType/anchor/lens/support/relation/azimuth/distance/elevation/view/over）。
    this.tracks = [];
    // 主界面 postMessage 下发的默认皮肤：回放生成、宏未显式写 skin= 的角色沿用它；
    // 显式 skin=（skinExplicit=true）不被覆盖。未下发时为 null，保持原有 hero 基线。
    this._defaultSkin = null;
    // 自由镜头轨：仅存「无 attachTo 的独立时间事件」（汇流/运镜/镜头运动/硬切）。
    // 挂载镜头不再单独成对象——它就是动作节点上的一撮字段。
    this.cameraTrack = { id: 'camera', nodes: [] };
    // subtitles = [{id, time, speaker, text, duration, dialogueId, speakerId, sourceCueIds, shotPlanId}]
    this.subtitles = [];
    // W8-8d：SRT 原始说话人到项目角色（lead/support/narrator 等）的工程级映射。
    this.w8SpeakerMaps = normalizeSpeakerMap();
    // —— 跨角色依赖边（汇流程图的"触发"连线）——
    // dependencies = [{ id, from: nodeId, to: nodeId, on: 'onComplete'|'onStart', delay: 0 }]
    // 语义：from 节点触发 on 事件后，延迟 delay 秒，把 to 节点的 start 时间对齐到该时刻。
    // 这是"依赖/触发"底层模型：跨角色动作不再只靠固定 time 对齐，而能表达 A 挥手→B 鞠躬 的因果。
    this.dependencies = [];

    // —— 动作颗粒级「相机原始设置」快照缓存（第63轮）——
    // _camOriginalParams[nodeId] = 该动作首次获得挂载镜头时的相机参数快照
    // （shotType/anchor/lens/support/relation/azimuth/distance/elevation）。
    // 用途：解锁摆位或卫星微调落盘后，可用「恢复原设置」按钮一键还原到这份基线，
    // 避免摆位污染景别语义后无法回退。每个动作独立缓存（动作颗粒度），删除动作时清理。
    this._camOriginalParams = {};

    // 相机控制（拖拽旋转/缩放）
    this.camYaw = 0.6;      // 方位角
    this.camPitch = 0.45;   // 俯仰角
    // v4 Q 版小体素（高约 1.94 格）：自由环绕默认距离/注视点按体量重校准；
    // 旧大尺度默认 22 格 / 注视点 16 会把人物压成远景小点。距离下限允许推到特写。
    this.camDist = 4.6;
    this.camTarget = new THREE.Vector3(0, this.surfaceY + V4_BODY.MID_ABOVE_FEET, 0);

    // 回调
    this.onStateChange = null;   // 播放状态变化
    this.onTimeUpdate = null;    // 时间更新（用于 UI 播放头）

    this._init();
  }

  _init() {
    // 渲染器
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x87ceeb);
    this.renderer.shadowMap.enabled = false;
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    // 场景
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x87ceeb, 50, 130);

    // 相机
    this.camera = new THREE.PerspectiveCamera(55, this.width / this.height, 0.1, 500);

    // 光照
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
    this.scene.add(this.ambientLight);
    const sun = new THREE.DirectionalLight(0xffffff, 0.85);
    sun.position.set(50, 80, 30);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffeecc, 0.3);
    fill.position.set(-30, 40, -20);
    this.scene.add(fill);

    // 世界
    this.world = new World(this.scene);
    this.world.init();

    // 子系统
    this.characterMgr = new CharacterManager(this.scene);
    this.cameraCtrl = new CameraController(this.camera);
    this.cameraCtrl.groundHeightProvider = (x, z, refY) => this.world.getSupportHeightBelow(x, z, refY);
    this.fadeEffect = new FadeEffect();
    this.subtitleSystem = new SubtitleSystem();
    this.timeline = new Timeline(this);
    this.particleSystem = new ParticleSystem(this.scene);

    // 注入世界引用（建筑躲避：角色移动时查询体素碰撞）
    this.characterMgr.setWorld(this.world);

    // 包装 spawn：回放生成的非显式皮肤角色套用主界面下发的默认皮肤；显式 skin= 保留。
    const _cpSpawn = this.characterMgr.spawn.bind(this.characterMgr);
    this.characterMgr.spawn = (id, skin, position, name, opts = {}) => {
      const ch = _cpSpawn(id, skin, position, name, opts);
      if (ch && typeof ch.setSkin === 'function' && this._defaultSkin && !opts.skinExplicit) {
        ch.setSkin(this._defaultSkin);
      }
      return ch;
    };

    // 时钟
    this.clock = new THREE.Clock();

    // 生成默认场景（草原）
    this._generateScene('plains');

    // 相机控制
    this._initCameraControl();

    // 渲染循环
    this._animate();
  }

  // ---- 场景生成（复用 game.js 的策略：固定区域地形 + 建筑 + 环境效果）----
  _generateScene(sceneType = 'plains', sceneParams = {}) {
    if (!sceneType || sceneType === 'plain') sceneType = 'plains';
    this.sceneType = sceneType;  // 记住当前场景类型（buildMacro 播放时用，避免重建场景丢失建筑）
    this.world.clearAll();
    const radius = 3;
    for (let cx = -radius; cx <= radius; cx++) {
      for (let cz = -radius; cz <= radius; cz++) {
        this.world.ensureChunkAt(cx * 16, cz * 16);
      }
    }
    this.surfaceY = this.world.getSurfaceHeight(0, 0);

    // —— 地形修饰：山地造山丘 / 荒漠铺沙 ——
    const isMountain = sceneType === 'mountain' || sceneType === '山脉';
    const isDesert = sceneType === 'desert' || sceneType === '荒漠';
    // 工作台平地口径：可走区压平到原点地表高度，避免 v4 FBM 坡坎挡住宏路径。
    // WP34：山地保留外围 FBM 丘陵与四座峰（±20m），但原点半径 10m 的决斗舞台同样压平——
    //   实测未压平时原点 ±0.8m 两侧地表高差可达 7m（A=9 / B=16），移动防守与剑斗接触全被坡坎破坏。
    if (typeof this.world.flattenArea === 'function') {
      this.world.flattenArea(0, 0, isMountain ? 10 : 24, this.surfaceY);
      this.surfaceY = this.world.getSurfaceHeight(0, 0);
    }
    // 地表高度确定后同步自由环绕注视点高度（脚面 + 全身中心），避免沿用初始化时的兜底 15。
    if (this.camTarget) this.camTarget.y = this.surfaceY + V4_BODY.MID_ABOVE_FEET;
    if (isMountain) {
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
    // ★ Wave4B：落雪庭院地表铺白羊毛（与 game.js 同口径）
    if (sceneType === 'snowy_yard') {
      for (let x = -40; x <= 40; x += 1) {
        for (let z = -40; z <= 40; z += 1) {
          const sy = this.world.getSurfaceHeight(x, z);
          if (sy > 0) this.world.setBlock(x, sy, z, 65); // 65=WHITE_WOOL（积雪层）
        }
      }
    }
    if (isDesert) {
      // 荒漠：地表铺沙子（与 game.js 同口径）
      for (let x = -40; x <= 40; x += 2) {
        for (let z = -40; z <= 40; z += 2) {
          const sy = this.world.getSurfaceHeight(x, z);
          if (sy > 0) this.world.setBlock(x, sy, z, 5); // 5=沙子
        }
      }
    }

    // —— 建筑 ——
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
      case 'mountain':
      case '山脉': {
        // 山地场景：在山脚放营地
        const blocks = generateStructure('camp', -8, this.surfaceY - 1, 8);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
      case 'desert':
      case '荒漠': {
        // 荒漠场景：远处放岩石和小帐篷（对齐主页面 game.js）
        const blocks = generateStructure('camp', 8, this.surfaceY - 1, -8);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        break;
      }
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
      case 'studio': {
        // 影棚场景：从 localStorage 注入影棚建造/生产的世界（含建筑+地表）
        this._injectStudioScene();
        break;
      }
      // ★ Wave4B（2026-11-09）：5 个新场景 case，与 game.js 同口径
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
        // 地底石桥：先把地表草皮换成 DEEPSLATE(22) 深板岩营造洞壁感，再放 bridge 石拱；
        //   零星 GLOWSTONE(64) 当地底荧光。背景压暗在 _applyEnvironment 末尾的场景氛围块处理。
        for (let x = -20; x <= 20; x += 1) {
          for (let z = -20; z <= 20; z += 1) {
            const sy = this.world.getSurfaceHeight(x, z);
            if (sy > 0) this.world.setBlock(x, sy, z, BlockType.DEEPSLATE); // 22 深板岩
          }
        }
        const blocks = generateStructure('bridge', 0, this.surfaceY - 1, 0);
        if (this.world.buildStructureInstant) this.world.buildStructureInstant(blocks);
        for (const [gx, gz] of [[-6, -4], [6, -4], [-6, 4], [6, 4]]) {
          this.world.setBlock(gx, this.surfaceY + 1, gz, BlockType.GLOWSTONE); // 64
        }
        break;
      }
      case 'throne_room': {
        // 王座厅：castle 石墙围合当大厅围墙；throne 放在大厅内部北端（z=-3，背北朝南）；
        //   两侧对称 bonfire 当壁火把。原 throne 在 z=-8 落在城堡北墙外。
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
        break;
    }

    // 影棚背景叠加：studio=1 是独立开关，不覆盖所选场景（与主页面复选框语义一致）
    if (sceneType !== 'studio' && sceneParams.studio === true) {
      this._injectStudioScene();
    }

    // 20261231 修复：影棚注入会用地皮覆盖原地形（原点地面 y14，表面 y15），
    // 旧代码只在注入前取过 surfaceY（可能是旧丘陵高度），导致 camera target / 角色
    // 悬在半空俯视地面。注入后必须按影棚真实地表重算，再进入环境与后续 spawn。
    if (sceneType === 'studio' || sceneParams.studio === true) {
      this.surfaceY = this.world.getSurfaceHeight(0, 0);
      if (this.camTarget) this.camTarget.y = this.surfaceY + V4_BODY.MID_ABOVE_FEET;
    }

    // —— 环境效果：时间 / 雾 / 天气 / 粒子 ——
    this._applyEnvironment(sceneParams);
  }

  // ---- 影棚场景注入：读同源 localStorage 的影棚世界，注入为过场动画场景 ----
  // 数据源：studio/js/studio.js 的 _saveStudioData 写入的 voxel_studio_data，
  //   格式 { v:2, blocks:[[x,z,yStart,yEnd,t],…], equipment }（绝对世界坐标 + 垂直 RLE）。
  // ★ equipment 字段：影棚内部角色（建造工人）的穿戴状态，属影棚内部语义，
  //   不注入剪辑台（剪辑台角色由每条 track 的 skin 独立声明）——此处有意忽略。
  // ★ 设计边界（与 cut-player 既有的"时间线只在内存、不持久化"不冲突）：
  //   影棚地图是静态场景数据，这里现读直消费，不缓存、不写回，只做单向注入。
  _injectStudioScene() {
    try {
      const raw = readStudioSceneRaw();
      if (!raw) return; // 影棚从未保存 → 等同 plains，不报错
      const data = JSON.parse(raw);

      // ★第209轮 P1 治本：截断标志改为独立 key voxel_studio_truncated（影棚超限时
      //   不再覆盖旧存档，只写此标志）。读到标志 → 用户可见提示，而非静默空场景。
      if (isStudioSceneTruncated()) this._showStudioTruncatedHint();

      // 20261231 桥接收敛：与主页面共用 studio-scene-bridge：
      //   影棚保存视角→播放原点对位；只注入播放世界当前 7×7 区块窗口；
      //   每区块只重建一次网格（旧实现全量注入 400×400 要 13 秒）。
      const stats = injectStudioSceneIntoWorld(this.world, data, { radiusChunks: 3 });
      if (!stats.ok) return;
      this._studioBridgeStats = stats;
      console.log('[CutPlayer] 影棚场景注入 ' + stats.injected + ' 方块（对齐锚点 ' + stats.anchor.x + ',' + stats.anchor.z + '，窗口区块 ' + stats.activeChunks + '，bridge ' + STUDIO_BRIDGE_VERSION + '）');
    } catch (e) {
      // 不吞错误：影棚数据解析/注入失败必须可见，否则用户看到空场景却不知原因
      console.error('[CutPlayer] 影棚场景注入失败:', e && e.stack ? e.stack : e);
    }
  }

  // ★第209轮 P1 治本：影棚存档超 5MB 被截断时，给用户可见提示（非 console）。
  //   复用 viewportHint 临时显示警告，5 秒后恢复原文案。
  _showStudioTruncatedHint() {
    try {
      if (typeof document === 'undefined') return;
      const hint = document.getElementById('viewportHint');
      if (!hint) return;
      const orig = hint.textContent;
      hint.textContent = '⚠️ 影棚建筑过大，保存时被截断，部分内容未进入场景。请回影棚缩小或分块重建。';
      hint.style.color = '#fbbf24';
      hint.style.fontWeight = 'bold';
      setTimeout(() => {
        hint.textContent = orig;
        hint.style.color = '';
        hint.style.fontWeight = '';
      }, 5000);
    } catch (e) { /* 提示失败不影响注入 */ }
  }

  // ---- 场景签名（play 与 seek 共用，消除重复）----
  // 签名决定"是否重建场景"。除 type/time/fog/weather/particles 外，
  // type==='studio' 时并入影棚数据指纹 → 影棚改动后，即使 type 仍是 'studio'，
  // 签名变化也会触发重建（实现"影棚改动→剪辑台地图联动"）。
  _sceneSig(scene) {
    const type = scene.type === 'plain' ? 'plains' : (scene.type || 'plains');
    const useStudio = scene.studio === true || type === 'studio';
    const sig = {
      type,
      studio: useStudio,
      time: scene.time || 'day',
      fog: scene.fog,
      weather: scene.weather,
      particles: scene.particles,
    };
    if (useStudio) {
      try {
        const raw = localStorage.getItem('voxel_studio_data');
        // 用长度 + 末尾 64 字符采样做轻量指纹，避免对 ≤5MB 全文反复 stringify
        sig.studioStamp = raw ? (raw.length + ':' + raw.slice(-64)) : null;
      } catch (e) { sig.studioStamp = null; }
    }
    return JSON.stringify(sig);
  }

  // ---- 环境效果（时间/雾/天气/粒子），从主工程 game.js 移植 ----
  _applyEnvironment(sceneParams = {}) {
    const surfaceY = this.surfaceY ?? 0;

    // 时间：day(默认)/dusk/night/dawn → 背景色 + 雾 + 环境光
    const timeOfDay = sceneParams.time || 'day';
    if (timeOfDay === 'night' || timeOfDay === '深夜') {
      this.scene.background = new THREE.Color(0x0a0a1a);
      this.scene.fog = new THREE.Fog(0x0a0a1a, 30, 80);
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
      this.scene.background = new THREE.Color(0x87ceeb);
      this.scene.fog = new THREE.Fog(0x87ceeb, 50, 120);
      if (this.ambientLight) this.ambientLight.intensity = 1.0;
    }

    // 雾密度：覆盖默认雾
    if (sceneParams.fog !== undefined) {
      const fogDensity = parseFloat(sceneParams.fog) || 0;
      if (fogDensity > 0) {
        const fogColor = this.scene.background || new THREE.Color(0x87ceeb);
        const near = Math.max(5, 30 * (1 - fogDensity));
        const far = Math.max(20, 80 * (1 - fogDensity * 0.7));
        this.scene.fog = new THREE.Fog(fogColor, near, far);
      }
    }

    // 天气：rain/snow/fog/overcast/storm/clear → 与主页共用 weather-presets（真实天空/雾/光照）
    const weatherRaw = sceneParams.weather;
    const weather = applyWeatherEnvironment(THREE, this.scene, this.ambientLight, weatherRaw);

    // ★ Wave8-B 重构：场景专属默认氛围查表（取代 Wave7 末尾那串 if/else）
    //   历史：与 game.js 同口径。原本这里 if/else 压暗 4 个场景，game.js 也
    //   有一份等价散代码，每加新场景要同步两处。现统一改查表：加新场景 =
    //   往文件顶部 SCENE_ENV_MAP 加一行，不动本函数逻辑。
    //   仅当用户未显式指定 time/weather 时生效；查不到 sceneType（含 temple）
    //   直接沿用上面 time/weather 分支结果。
    if (!sceneParams.time && !sceneParams.weather) {
      const _sceneEnv = SCENE_ENV_MAP[this.sceneType];
      if (_sceneEnv) {
        this.scene.background = new THREE.Color(_sceneEnv.background);
        this.scene.fog = new THREE.Fog(_sceneEnv.background, _sceneEnv.fogNear, _sceneEnv.fogFar);
        if (this.ambientLight) this.ambientLight.intensity = _sceneEnv.ambientIntensity;
      }
      // temple 等未列入 SCENE_ENV_MAP 的场景：保留上面 day 分支的亮蓝天，刻意不覆盖
    }

    // 粒子效果：fireflies/dust/embers + 天气粒子（20261231：取消顶层禁用开关依赖；
    // 天气是否启用由场景配置/宏 weather 决定，颗粒改为细线雨丝/小雪点，不再用大方块遮挡画面）
    if (this.particleSystem) {
      this.particleSystem.clear();
      const particlePos = new THREE.Vector3(0, surfaceY + 2, 0);
      const particles = sceneParams.particles;
      if (particles === 'fireflies' || particles === '萤火虫') {
        this.particleSystem.create('sceneFireflies', 'magic', particlePos, { count: 30, spread: 15 });
      } else if (particles === 'dust' || particles === '尘埃') {
        this.particleSystem.create('sceneDust', 'smoke', particlePos, { count: 20, spread: 20 });
      } else if (particles === 'embers' || particles === '火星') {
        this.particleSystem.create('sceneEmbers', 'spark', particlePos, { count: 20, spread: 10 });
      }
      spawnWeatherParticles(this.particleSystem, weather, surfaceY, THREE);
    }
  }

// ---- 相机控制（拖拽旋转 + 滚轮缩放）----
    /**
     * 【第144轮·G2 修复】光标提示：镜头接管期间显示"禁止"光标。
     *
     * 【原缺陷·UI 骗人】`_updateCamera` 在播放期被门控挡住（:495-497：
     *   isPlaying && (activeAction || followTarget || _cameraDriven) ⇒ return），
     *   手动相机完全失效。但此前光标始终是 'grab'、参数滑杆也照常响应，
     *   用户看得到"能拖"、看得到"数值在变"，画面却**一位不动**。
     *   全页搜「接管/让位/驱动中」零命中 ⇒ 没有任何提示说明为什么拖不动。
     *
     * 【为什么只改光标不加"接管中"横幅】用户第144轮拍板：保持接管+加提示。
     *   光标是**零行为变更**的提示手段（不碰相机数学、不碰门控），
     *   对第10 轮已修好的硬切效果零回归。横幅属UI 增强，可后续单独做。
     *
     * 【为什么不能靠 _cameraDriven 单条件】它在 play() 时被清零、事件触发才置位
     *   （:1789/1792），"即将接管但还没接管"的窗口会漏判。
     *   ⇒ 复用与 _updateCamera 完全相同的三条件，判据同源，不会与实际行为不一致。
     */
    _cameraGripCursor() {
      const driven = this.isPlaying && this.cameraCtrl &&
        (this.cameraCtrl.activeAction || this.cameraCtrl.followTarget || this._cameraDriven);
      return driven ? 'not-allowed' : 'grab';
    }

    _initCameraControl() {
    const el = this.renderer.domElement;
    let dragging = false;
    let px = 0, py = 0;
    // 第144轮：初始光标也走同一判据（播放中进场时直接显示禁止光标）
    el.style.cursor = this._cameraGripCursor();
    // 第144轮：镜头接管状态变化时刷新光标（onStateChange 统一收口，见 play/stop/seek）
    if (this.onStateChange) {
      const prevHook = this.onStateChange;
      this.onStateChange = (state) => {
        try { el.style.cursor = this._cameraGripCursor(); } catch (e) {}
        if (typeof prevHook === 'function') prevHook.call(this, state);
      };
    }

    el.addEventListener('mousedown', (e) => {
      dragging = true; px = e.clientX; py = e.clientY;
      el.style.cursor = 'grabbing';
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - px;
      const dy = e.clientY - py;
      this.camYaw -= dx * 0.005;
      this.camPitch += dy * 0.005;
      this.camPitch = Math.max(0.1, Math.min(1.4, this.camPitch));
      px = e.clientX; py = e.clientY;
    });
window.addEventListener('mouseup', () => { dragging = false; el.style.cursor = this._cameraGripCursor(); });
    el.addEventListener('wheel', (e) => {
    e.preventDefault();
    this.camDist += e.deltaY * 0.02;
    this.camDist = Math.max(1.2, Math.min(20, this.camDist));
    }, { passive: false });

    // 触摸
    let t0 = 0;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) { dragging = true; px = e.touches[0].clientX; py = e.touches[0].clientY; }
      else if (e.touches.length === 2) { t0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); }
    });
    el.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && dragging) {
        const dx = e.touches[0].clientX - px; const dy = e.touches[0].clientY - py;
        this.camYaw -= dx * 0.005; this.camPitch += dy * 0.005;
        this.camPitch = Math.max(0.1, Math.min(1.4, this.camPitch));
        px = e.touches[0].clientX; py = e.touches[0].clientY;
      } else if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        this.camDist += (t0 - d) * 0.05; this.camDist = Math.max(1.2, Math.min(20, this.camDist)); t0 = d;
      }
    }, { passive: false });
    el.addEventListener('touchend', () => { dragging = false; });
  }

  /**
   * W8-11：播放成片框统一从工程 format 派生；停止态仍使用容器全视口。
   * 返回 Three scissor/viewport 使用的整数矩形与相机宽高比，避免渲染处再维护第二份 1.45 数学。
   */
  resolveFilmViewport(width, height, filmMode) {
    const W = Math.max(0, Math.round(Number(width) || 0));
    const H = Math.max(0, Math.round(Number(height) || 0));
    const fallbackAspect = W > 0 && H > 0 ? W / H : FRAME_ASPECT_DEFAULT;
    if (!filmMode || W <= 0 || H <= 0) {
      return { x: 0, y: 0, width: W, height: H, film: false, aspect: fallbackAspect };
    }
    const aspect = this.getProjectFormat().filmAspect;
    return { ...computeContainRect(W, H, aspect), film: true, aspect };
  }

  /**
   * W6d-2b：成片画幅 letterbox 渲染。
   * filmMode=true 时把工程 format.filmAspect 画幅居中铺进当前画布，上下/左右用黑边补齐；画幅之外仍走原全视口。
   * 三条状态：scissor 只允许在成片框内自动 clear，避免把黑边又盖回天空色。
   */
  _renderFilmFrame(filmMode) {
    const r = this.renderer;
    const W = this.width | 0, H = this.height | 0;
    const view = this.resolveFilmViewport(W, H, filmMode);
    if (!filmMode || view.width <= 0 || view.height <= 0) {
      r.setScissorTest(false);
      r.setViewport(0, 0, W, H);
      r.render(this.scene, this.camera);
      return;
    }
    const vx = view.x, vy = view.y, fw = view.width, fh = view.height;
    const prevColor = new THREE.Color();
    r.getClearColor(prevColor);
    const prevAlpha = r.getClearAlpha();
    r.setScissorTest(false);
    r.setViewport(0, 0, W, H);
    r.setClearColor(0x000000, 1);
    r.clear(true, true, true);
    r.setClearColor(prevColor, prevAlpha);
    r.setScissorTest(true);
    r.setScissor(vx, vy, fw, fh);
    r.setViewport(vx, vy, fw, fh);
    r.render(this.scene, this.camera);
    r.setScissorTest(false);
    r.setViewport(0, 0, W, H);
  }

  _updateCamera() {
    // 播放中若存在镜头事件驱动（cameraCtrl 有 activeAction / followTarget，
    // 或已触发过 camera_* 事件如 hardCut），由镜头系统接管相机，手动轨道相机让位。
    if (this.isPlaying && this.cameraCtrl &&
        (this.cameraCtrl.activeAction || this.cameraCtrl.followTarget || this._cameraDriven)) {
      return;
    }
    const yaw = this.camYaw, pitch = this.camPitch, dist = this.camDist;
    const x = this.camTarget.x + dist * Math.cos(pitch) * Math.sin(yaw);
    const y = this.camTarget.y + dist * Math.sin(pitch);
    const z = this.camTarget.z + dist * Math.cos(pitch) * Math.cos(yaw);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.camTarget);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    let delta = this.clock.getDelta();
    if (delta <= 0 || delta > 0.1) delta = 0.016;
    delta = Math.min(delta, 0.05);
    // 全局播放倍率：rate=0.9 即 0.9 倍速（时间流速缩放，作用于所有时间驱动系统）
    if (this.rate != null && this.rate > 0) delta = delta * this.rate;

    // W6d-2b / W8-11：播放态使用工程 format.filmAspect + 居中 letterbox；停止时还原自由视口。
    // 20261231 纯播放态例外：fullBleedPlayback=true 时不做 letterbox，画面随网页视口顶到左右两端。
    const filmMode = !!this.isPlaying && !this.fullBleedPlayback;
    const filmViewport = this.resolveFilmViewport(this.width, this.height, filmMode);
    const wantAspect = filmViewport.aspect;
    if (Math.abs(this.camera.aspect - wantAspect) > 1e-6) {
      this.camera.aspect = wantAspect;
      this.camera.updateProjectionMatrix();
    }

    if (this.isPlaying && !this.isPaused) {
      // W10：动作运行时可能按绝对基线重写 group.position；更新前先撤掉上一帧叠加量，
      // 避免在已补偿位置上重复累计。seek 世代变化时由 apply 侧直接丢弃旧偏移。
      if (this.timeline?._seekGen === this._w10LastSeekGen?.value) {
        restoreCombatOffsets(this.characterMgr, this._w10AppliedOffsets);
      }
      this.timeline.update(delta);
      // 【2026-12-29 小地图节点循环】循环区间到达末端即回卷到区间起点，保持播放态不触发完成黑场。
      if (this._clipLoop && this.timeline.currentTime >= this._clipLoop.end) {
        this._wrapClipLoop();
      }
      this.characterMgr.updateAll(delta);
      this.cameraCtrl.update(delta);
      if (this.world && typeof this.world.update === 'function') this.world.update(delta);
      if (this.onTimeUpdate) this.onTimeUpdate(this.timeline.currentTime, this.timeline.totalDuration);
    }

    this._applyW10CombatFrame();

    // 手持物应用：角色由 timeline 事件（spawn_character）在播放中创建，
    // 此处每帧检查「track 声明了 handProps 但角色还没带上」的情况并补挂
    //（幂等：已应用则跳过；handProps 变化时 _handPropsApplied 标记被清除会重新应用）。
    this._applyHandProps();

    // 【第61轮】世界道具飞行轨道推进（纯时间驱动，暂停/seek 天然正确）
    this._updateWorldProps();

    // 粒子系统始终更新（环境粒子如萤火虫/雨/雪在非播放态也应存在）
    if (this.particleSystem) this.particleSystem.update(delta);

    this._updateCamera();
    this._renderFilmFrame(filmMode);

    // 【第128轮】小地图/超小地图「协同主画面地图变化」心跳。
    //   主画面的地形是动态的（_generateScene 换场景、setBlock 编辑地形、区块异步装卸），
    //   而两个地图是它的派生视图。若没有这条心跳，主画面换了地图而小地图仍显示旧地形
    //   （表现为「地图是定死的」）。检测方式 = 比较 world.revision（任何体素写入都自增），
    //   检测到变化才让小地图重算重绘，**未变化时每帧只读一个整数，零开销**。
    if (typeof window !== 'undefined' && window._minimapSyncHeartbeat) {
      window._minimapSyncHeartbeat();
    }
  }

  /**
   * WP21-W10-2：采样当前 characterMgr 中所有角色的运行时位置（不含 W10 叠加）。
   * 只读取 group.position 快照，不新建第二套位置采样函数或运动引擎。
   */
  _snapshotW10CharacterPositions() {
    const snap = new Map();
    const characters = this.characterMgr?.characters;
    if (!characters || typeof characters[Symbol.iterator] !== 'function') return snap;
    for (const [id, character] of characters) {
      const position = character?.group?.position;
      if (!position) continue;
      snap.set(String(id), { x: position.x, y: position.y, z: position.z });
    }
    return snap;
  }

  /**
   * WP21-W10-2：回放式位置采样器，供预检与烘焙消费实时位置。
   * 复用现有 seek 重放当前时间线，再撤销 W10 叠加得到 base 位置；结束后恢复到采样前时间。
   * 不直接改节点，也不使用静态 node.position / track.position 代替运行时位置。
   */
  createW10ReplayPositionSampler() {
    if (!this.characterMgr || typeof this.seek !== 'function') return null;
    const savedTime = Number.isFinite(this.timeline?.currentTime) ? this.timeline.currentTime : 0;
    const cache = new Map();
    let restored = false;
    let seekCount = 0;
    const sampleAt = (time) => {
      const t = Number(time);
      if (!Number.isFinite(t)) return new Map();
      const key = Math.round(Math.max(0, t) * 1e6) / 1e6;
      if (cache.has(key)) return cache.get(key);
      this.seek(key);
      seekCount += 1;
      if (this._w10AppliedOffsets instanceof Map) {
        restoreCombatOffsets(this.characterMgr, this._w10AppliedOffsets);
      }
      const snap = this._snapshotW10CharacterPositions();
      cache.set(key, snap);
      return snap;
    };
    const resolver = (trackId, node, time) => {
      const snap = sampleAt(time);
      return snap.get(String(trackId)) || null;
    };
    const restore = () => {
      if (restored) return;
      restored = true;
      this.seek(Math.max(0, savedTime));
    };
    return {
      resolver,
      sampleAt,
      restore,
      savedTime,
      get seekCount() { return seekCount; },
    };
  }

  /**
   * W10：按当前播放/暂停/seek 时间叠加格斗交互距离补偿。
   * 只改运行时角色 group 的 x/z，不写 node.position，不生成宏移动节点。
   */
  _applyW10CombatFrame(timeOverride) {
    if (!this.characterMgr || !this._w10Combat) return new Map();
    const time = Number.isFinite(timeOverride)
      ? timeOverride
      : (this.timeline && Number.isFinite(this.timeline.currentTime) ? this.timeline.currentTime : 0);
    if (!(this._w10AppliedOffsets instanceof Map)) this._w10AppliedOffsets = new Map();
    if (!this._w10LastSeekGen) this._w10LastSeekGen = { value: null };
    return applyCombatOffsetsToCharacters({
      host: this,
      time,
      characterManager: this.characterMgr,
      previous: this._w10AppliedOffsets,
      seekGen: this.timeline?._seekGen ?? null,
      lastSeekGen: this._w10LastSeekGen,
    });
  }

  /**
   * 解析某 track 在指定时间点「继承后」的手持物（动作级手持物，独立声明 + 自动继承）。
   * 规则：向前扫描（时间 ≤ time 的节点，按时间升序），取最后一个显式声明了 handProps
   * 的动作节点；若某个动作声明了单侧（如只右手），另一侧沿用更早动作的声明。
   * 返回 { left, right }（均可能为 null），以及来源节点 id（供调试/UI 提示）。
   */
  resolveHandPropsFor(track, time) {
    const nodes = (track.nodes || []).slice().sort((a, b) => a.time - b.time);
    let left = null, right = null, srcNodeId = null;
    for (const n of nodes) {
      if (n.time > time) break;
      if (!n.handProps) continue;
      // 单侧声明：只覆盖声明了的那一侧，未声明的沿用之前的值（继承）
      if (n.handProps.left !== undefined && n.handProps.left !== null) left = n.handProps.left;
      if (n.handProps.right !== undefined && n.handProps.right !== null) right = n.handProps.right;
      // 支持显式「空手」覆盖（handProps 里 left/right 为 null 表示有意清空）
      if (n.handProps.left === null) left = null;
      if (n.handProps.right === null) right = null;
      srcNodeId = n.id;
    }
    return { left, right, srcNodeId };
  }

  /**
   * 把各 track 的动作级手持物应用到场景中的 VoxelCharacter。
   * 角色在播放中由 spawn_character 事件创建，创建后下一帧即被此处补挂手持物。
   * 每帧按 timeline.currentTime 解析「当前动作」的继承后手持物，动作切换时自动拔/收武器。
   * 幂等设计：track._handPropsApplied 记录上次应用的「节点id+快照」，相同则跳过。
   */
  _applyHandProps() {
    const t = this.timeline ? this.timeline.currentTime : 0;
    // 【第30轮·W14-1】编辑态占用表（每帧取一次）：占用轨道的真身 group.visible
    //   写权让渡给小地图编辑模块——syncEditCharacters 设 false、_restoreLiveVisibility
    //   设回。此前这里每帧写 visible=true，把编辑态隐藏撑不过一帧（第30轮实测
    //   开图 +0ms false → +100ms true，3 人场景 6 个模型全可见）。
    const _EDIT_IDS = (typeof window !== 'undefined' && typeof window._editCharIds === 'function')
      ? window._editCharIds() : null;
    for (const track of this.tracks) {
      // 第84轮：轨道显隐同步（visible=false 时角色本体+名字隐藏）。
      // 每帧幂等应用，角色 spawn 后下一帧即生效；与手持物应用共用同一遍历。
      const char = this.characterMgr.get(track.id);
      if (char) {
        const editHeld = !!(_EDIT_IDS && _EDIT_IDS.includes(track.id));
        if (!editHeld) {
          if (track.visible === false) {
            if (char.group) char.group.visible = false;
            if (char.showName) char.showName(false);
          } else {
            if (char.group) char.group.visible = true;
            // 名字默认由 show_name 事件控制显隐，此处不强行开启，避免干扰名字显示逻辑
          }
        }
      }
      const resolved = this.resolveHandPropsFor(track, t);
      const sig = JSON.stringify({ n: resolved.srcNodeId, left: resolved.left, right: resolved.right });
      if (track._handPropsApplied === sig) continue;
      if (!char || typeof char.setHandProp !== 'function') continue;   // 角色未 spawn，等下一帧
      char.setHandProp('left', resolved.left);
      char.setHandProp('right', resolved.right);
      track._handPropsApplied = sig;
    }
  }

  // ============================================================
  // 【第59轮】世界道具（离体肢体）—— 道具锚点系统
  //
  // 语义：道具 = 可离体的肢体。同一份 HAND_PROP_SHAPES 数据，挂在腕 pivot
  //   就是手持物，挂在世界就是离体道具；pickup/drop 是锚点转移（reparent），
  //   几何与身份（userData.propId）全程不销毁重建。
  // 锚点两种：世界锚 {x,y,z,facing} ｜ 手腕锚 {characterId, side}。
  // 执行层入口：cinematic.js 的 prop_spawn / prop_pickup / prop_drop 三事件。
  // ============================================================

  // WP26-C：配对态武器单一实体过滤。守方单独播放时保留 propScript 的自造来袭剑；
  // 一旦该守方节点处于活动 W10 近战/闪避配对中，抑制它的假来袭道具事件（key=blade / _incoming），
  // 让防守只使用自己的手持武器演动作，避免画面里同时出现两把剑。
  isPairedDefensePropSuppressed(charId, key, time) {
    if (!charId || !key) return false;
    if (!shouldSuppressPairedDefenseProp(key, 'melee_weapon')) {
      // 非来袭武器 key（守方自己的 ensure/hand 道具等）始终放行。
      if (!(String(key) === 'blade' || String(key) === '_incoming' || String(key).endsWith('_incoming'))) return false;
    }
    const edges = Array.isArray(this._w10Combat?.edges) ? this._w10Combat.edges : [];
    if (!edges.length) return false;
    const t = Number.isFinite(Number(time)) ? Number(time) : (Number(this.timeline?.currentTime) || 0);
    const tracks = Array.isArray(this.tracks) ? this.tracks : [];
    for (const edge of edges) {
      let dNode = null;
      let dTrack = null;
      let aNode = null;
      for (const tr of tracks) {
        for (const nd of (tr.nodes || [])) {
          if (String(nd.id) === String(edge.defenseNodeId)) { dNode = nd; dTrack = tr; }
          if (String(nd.id) === String(edge.attackNodeId)) aNode = nd;
        }
      }
      if (!dNode || !dTrack || String(dTrack.id) !== String(charId)) continue;
      const start = Number(dNode.time) || 0;
      const end = start + (Number(dNode.duration) || 0);
      if (t < start - 0.05 || t > end + 0.05) continue;
      const pair = resolvePairEngagement(
        aNode?.type || edge.metadata?.attackType,
        dNode.type || edge.metadata?.defenseType,
        { engagementMode: edge.engagementMode, metadata: edge.metadata },
      );
      if (pair.ok && shouldSuppressPairedDefenseProp(key, pair.mode)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 在世界里生成一件离体道具。
   * @param {string} propId - HAND_PROP_SHAPES 键（sword/staff/bow/hammer/shield/torch/dagger）
   * @param {number[]} pos - [x,y,z] 世界坐标
   * @param {{facing?:number, color?:number, key?:string}} [opts]
   * @returns {string|null} 道具键；词表外 propId 返回 null（不静默造空组）
   */
  spawnWorldProp(propId, pos, opts = {}) {
    if (!VoxelCharacter.HAND_PROP_SHAPES[propId]) return null;
    if (!Array.isArray(pos) || pos.some(v => !Number.isFinite(v))) return null;
    const key = opts.key || ('wp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
    // 已有同键道具先移除（幂等重生）
    if (this.worldProps && this.worldProps.has(key)) this.removeWorldProp(key);
    const mesh = VoxelCharacter.buildPropGroup(propId, opts.color != null ? opts.color : 0xC0C0C0, 0.42);
    if (!mesh) return null;
    // 【第68轮扩编·扩口①】世界道具接地补偿。HAND_PROP_SHAPES 是腕部坐标系（几何相对
    //   原点向下延伸），世界锚定态直接把原点钉在锚点会让整件道具沉到地表之下
    //   （第68轮实测：剑埋地 1.69 格、一像素不露）。补偿 = 记录包围盒最低点到原点
    //   的距离 lift，只作用于「落地贴地」两处（land 终态与 drop 缺省贴地）；
    //   飞行/悬停以原点为参考点（脱手瞬间原点 = 腕部位置，连续不跳变）。
    //   几何一字不改：同一份 mesh 在腕/世界锚点间转移，pickup 位置归零不受影响。
    mesh.updateMatrixWorld(true);
    const _wbox = new THREE.Box3().setFromObject(mesh);
    const lift = Number.isFinite(_wbox.min.y) ? -_wbox.min.y : 0;
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (opts.facing != null) mesh.rotation.y = opts.facing;
    mesh.userData.propKey = key;
    this.scene.add(mesh);
    this.worldProps = this.worldProps || new Map();
    this.worldProps.set(key, { key, propId, mesh, lift });
    return key;
  }

  /**
   * 拿起：世界锚 → 手腕锚。道具 mesh 从场景收编进角色腕 pivot
   * （adoptHandProp），位置/旋转归零对齐腕空间 —— 与 setHandProp 产出的
   * 手持物外观逐位一致。若该手已有手持物，先落地到腕部世界位置（锚点对换）。
   * @param {string} key - 世界道具键
   * @param {string} characterId - 角色轨 id
   * @param {'left'|'right'} side
   * @returns {boolean} 是否生效
   */
  pickupWorldProp(key, characterId, side) {
    if (!this.worldProps || !this.worldProps.has(key)) return false;
    const char = this.characterMgr.get(characterId);
    if (!char || typeof char.adoptHandProp !== 'function') return false;
    if (side !== 'left' && side !== 'right') return false;
    const entry = this.worldProps.get(key);
    const mesh = entry.mesh;
    entry.motion = null;   // 抓住飞行中的武器 = 轨道立即终止（锚点接管）
    // 该手已有手持物 → 先交出并留在原地（不静默吞掉旧道具）
    const held = char.releaseHandProp ? char.releaseHandProp(side) : null;
    if (held) {
      const wp = new THREE.Vector3();
      const wrist = char[`${side}WristPivot`];
      if (wrist) wrist.getWorldPosition(wp);
      held.position.copy(wp);
      held.rotation.set(0, char.facingAngle || 0, 0);
      const k2 = 'wp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      held.userData.propKey = k2;
      this.scene.add(held);
      this.worldProps.set(k2, { key: k2, propId: held.userData.propId, mesh: held });
    }
    this.scene.remove(mesh);
    if (!char.adoptHandProp(side, mesh)) {
      this.scene.add(mesh);   // 收编失败原样放回，不丢道具
      return false;
    }
    this.worldProps.delete(key);
    return true;
  }

  /**
   * 放下：手腕锚 → 世界锚。道具 mesh 从腕 pivot 交出（releaseHandProp），
   * 落到腕部世界位置（y 取 0 贴地），朝向随角色。
   * @param {string} characterId
   * @param {'left'|'right'} side
   * @returns {string|null} 新世界道具键；空手返回 null
   */
  dropWorldProp(characterId, side, opts = {}) {
    const char = this.characterMgr.get(characterId);
    if (!char || typeof char.releaseHandProp !== 'function') return null;
    if (side !== 'left' && side !== 'right') return null;
    const mesh = char.releaseHandProp(side);
    if (!mesh) return null;
    const wp = new THREE.Vector3();
    const wrist = char[`${side}WristPivot`];
    if (wrist) wrist.getWorldPosition(wp);
    // 【第68轮扩编·扩口①②】
    //   lift：世界道具接地补偿（见 spawnWorldProp）——缺省贴地态原点须抬高包围盒
    //   最低点距离，否则整件道具沉入地下（第68轮实测剑埋 1.69 格）。
    //   off：保高释放（脱手瞬间保持腕部高度，供 propScript 编排掷出轨迹）——
    //   给 off 时原点 = 腕部世界位 + off，不贴地；缺省行为（贴地）不变。
    mesh.updateMatrixWorld(true);
    const _wbox = new THREE.Box3().setFromObject(mesh);
    const lift = Number.isFinite(_wbox.min.y) ? -_wbox.min.y : 0;
    const off = (opts && Array.isArray(opts.off) && opts.off.length >= 3) ? opts.off : null;
    if (off) {
      mesh.position.set(wp.x + off[0], wp.y + off[1], wp.z + off[2]);
    } else {
      // 贴地 y 用 surfaceY 真值（第61轮修正：原写死 0，道具会沉到地表下方 15 格）
      mesh.position.set(wp.x, (this.surfaceY !== undefined ? this.surfaceY : 0) + lift, wp.z);
    }
    mesh.rotation.set(0, char.facingAngle || 0, 0);
    const key = (opts && typeof opts.key === 'string' && opts.key) ||
      'wp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    mesh.userData.propKey = key;
    this.scene.add(mesh);
    this.worldProps = this.worldProps || new Map();
    this.worldProps.set(key, { key, propId: mesh.userData.propId, mesh, lift });
    return key;
  }

  /** 移除一件世界道具（几何销毁）。返回是否移除。 */
  removeWorldProp(key) {
    if (!this.worldProps || !this.worldProps.has(key)) return false;
    const entry = this.worldProps.get(key);
    this.scene.remove(entry.mesh);
    entry.mesh.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.worldProps.delete(key);
    return true;
  }

  // ============================================================
  // 【第61轮】武器飞行（prop_fly）—— 道具的第三种锚点态：轨道锚
  //
  // 语义：飞行 = 一条时间驱动的插值轨道（from → to），不是动画状态。
  //   位置是 timeline.currentTime 的**纯函数**：暂停自然冻结、seek 自然正确、
  //   播放结束自然停在 resolve 终态 —— 与 wall-clock 累加式推进相比，
  //   这是从根上消除「seek 后武器位置漂移」的唯一写法。
  // spin：飞行中绕自身竖轴自转圈数（武侠飞剑语义），rotation.y = 朝向 + 2π·spin·p。
  // resolve 终态：'land'（落地贴地，缺省）。
  // ============================================================

  /**
   * 让一件世界道具沿直线轨道飞向终点。
   * @param {string} key - 世界道具键
   * @param {number[]} to - [x,y,z] 世界坐标终点（锚点解析已在此前完成）
   * @param {{duration?:number, spin?:number, resolve?:'land', t0?:number}} [opts]
   *   duration 飞行秒数（缺省 0.6）；spin 自转圈数（缺省 0=定向平飞）；
   *   t0 轨道起点时间（缺省 = 当前 timeline.currentTime）。
   * @returns {boolean} 是否生效（道具不存在或正在被抓取态返回 false）
   */
  flyWorldProp(key, to, opts = {}) {
    if (!this.worldProps || !this.worldProps.has(key)) return false;
    if (!Array.isArray(to) || to.length < 3 || to.some(v => !Number.isFinite(v))) return false;
    const entry = this.worldProps.get(key);
    const p = entry.mesh.position;
    const t0 = Number.isFinite(opts.t0) ? opts.t0
      : (this.timeline && Number.isFinite(this.timeline.currentTime) ? this.timeline.currentTime : 0);
    // L37-B（第66轮·诚实收窄）：resolve 值域只声明 {land}。原写法是 no-op 三元
    //   `opts.resolve === 'land' ? 'land' : 'land'`——归一结果与输入无关，任何未知值
    //   （如未来 return/deflect）都被静默吞成 land，等于宣称三态已实现。三态从未实现
    //   也从未被用户要求；现在改为：缺省/合法值归 'land'，未知值 warn 后仍按 land
    //   执行（不静默、不崩）。
    // 【第68轮扩编·扩口③】值域正式扩为 {land, hold}：hold = 停在终点不贴地不吸附
    //   （悬停终态，R3 回流终止式）。这是 43 号文档 §9 的显式扩员，非静默扩。
    const resolveVal = (opts.resolve === undefined || opts.resolve === null) ? 'land' : opts.resolve;
    if (resolveVal !== 'land' && resolveVal !== 'hold') {
      console.warn(`[flyWorldProp] resolve="${resolveVal}" 不在值域 {land, hold}，按 land 执行`);
    }
    const resolvedMotion = resolveVal === 'hold' ? 'hold' : 'land';
    entry.motion = {
      from: [p.x, p.y, p.z],
      to: [to[0], to[1], to[2]],
      t0,
      duration: Number.isFinite(opts.duration) && opts.duration > 0 ? opts.duration : 0.6,
      spin: Number.isFinite(opts.spin) ? opts.spin : 0,
      // 【第72轮·H6】飞行三字段：ease 时间曲线（缺省 linear）、arc 弧高格数（缺省 0 直线）、
      //   spinAxis 自转轴（缺省 y）。缺省值下行为与旧轨道逐位一致。
      ease: typeof opts.ease === 'string' && opts.ease ? opts.ease : 'linear',
      arc: Number.isFinite(opts.arc) && opts.arc > 0 ? opts.arc : 0,
      spinAxis: (opts.spinAxis === 'x' || opts.spinAxis === 'z') ? opts.spinAxis : 'y',
      resolve: resolvedMotion,
      facing0: entry.mesh.rotation.y,
    };
    // 扩口①：land 终态的终点锚按「道具最低点贴地」语义抬高 lift —— 飞行终点一次到位，
    //   落地不跳变。hold（悬停）不抬：悬停点 = 编排者授权的原点位置。
    if (resolvedMotion === 'land' && Number.isFinite(entry.lift)) {
      entry.motion.to[1] += entry.lift;
    }
    return true;
  }

  /**
   * 逐帧推进世界道具的飞行轨道（_animate 每帧调用）。
   * 纯时间驱动：位置 = f(timeline.currentTime)，无累计状态。
   */
  _updateWorldProps() {
    if (!this.worldProps || this.worldProps.size === 0) return;
    const t = this.timeline && Number.isFinite(this.timeline.currentTime) ? this.timeline.currentTime : 0;
    for (const entry of this.worldProps.values()) {
      const m = entry.motion;
      if (!m) continue;
      const p = m.duration > 0 ? Math.min(1, Math.max(0, (t - m.t0) / m.duration)) : 1;
      // 【第72轮·H6】ease 作用于时间参数；arc 给 y 加抛物线 −4h·p(1−p)；spinAxis 选自转轴。
      const pe = m.ease && m.ease !== 'linear' ? applyEase(p, m.ease) : p;
      const mesh = entry.mesh;
      mesh.position.set(
        m.from[0] + (m.to[0] - m.from[0]) * pe,
        m.from[1] + (m.to[1] - m.from[1]) * pe - (m.arc ? 4 * m.arc * pe * (1 - pe) : 0),
        m.from[2] + (m.to[2] - m.from[2]) * pe,
      );
      const spinAngle = m.facing0 + m.spin * Math.PI * 2 * pe;
      if (m.spinAxis === 'x') mesh.rotation.x = spinAngle;
      else if (m.spinAxis === 'z') mesh.rotation.z = spinAngle;
      else mesh.rotation.y = spinAngle;
      if (p >= 1) {
        // 扩口①：land 贴地按「最低点贴地」语义 + lift；hold 悬停不动（停在终点）
        if (m.resolve === 'land') {
          mesh.position.y = (this.surfaceY !== undefined ? this.surfaceY : 0) + (entry.lift || 0);
        }
        entry.motion = null;
      }
    }
  }

  /**
   * 解析武器动作预设（propScript）里的锚点引用为世界坐标。
   * 引用五种：
   *   {ref:'self'} 动作执行角色 ｜ {ref:'target'} 动作的目标角色 ｜
   *   {ref:'hand', side} 执行角色的腕部 ｜ {ref:'away'} 远离 target 方向 2.5 格 ｜
   *   {ref:'toward'} 朝向 target 方向 2.5 格（away/toward 以执行角色为基准）。
   * 都支持 off:[dx,dy,dz] 世界系偏移。解析失败返回 null（不猜、不静默造位）。
   * @param {{ref:string, side?:string, off?:number[]}} a - 锚点声明
   * @param {string} charId - 动作执行角色轨 id
   * @param {string} [targetId] - 动作节点 target（缺省回落执行角色自身）
   * @returns {number[]|null} [x,y,z]
   */
  _resolvePropAnchor(anchorDef, charId, targetId) {
    // 形参名刻意不用 `a`：field-extract.cjs 的 ALIAS 含 'a'，撞名会让 Q162 快照
    // 把 anchorDef.ref/off 误计进「节点字段全集」（两份交叉实现口径分裂）。
    if (!anchorDef || typeof anchorDef.ref !== 'string') return null;
    const off = Array.isArray(anchorDef.off) && anchorDef.off.length >= 3 && anchorDef.off.every(Number.isFinite) ? anchorDef.off : [0, 0, 0];
    const gy = this.surfaceY !== undefined ? this.surfaceY : 0;
    if (anchorDef.ref === 'away' || anchorDef.ref === 'toward') {
      const self = this.characterMgr.get(charId);
      const tgt = this.characterMgr.get(targetId || charId);
      if (!self || !self.group || !tgt || !tgt.group) return null;
      const s = self.group.position, t = tgt.group.position;
      const dx = s.x - t.x, dz = s.z - t.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.001) return null;   // 两者重合：无「远离/朝向」方向，不猜
      const ux = dx / len, uz = dz / len;
      const sgn = anchorDef.ref === 'away' ? 1 : -1;
      return [s.x + sgn * ux * 2.5 + off[0], gy + off[1], s.z + sgn * uz * 2.5 + off[2]];
    }
    if (anchorDef.ref === 'hand') {
      const char = this.characterMgr.get(charId);
      if (!char) return null;
      const side = anchorDef.side === 'left' ? 'left' : 'right';
      const wrist = char[`${side}WristPivot`];
      if (!wrist) return null;
      const wp = new THREE.Vector3();
      wrist.getWorldPosition(wp);
      return [wp.x + off[0], wp.y + off[1], wp.z + off[2]];
    }
    const id = anchorDef.ref === 'target' ? (targetId || charId) : charId;
    const char = this.characterMgr.get(id);
    if (!char || !char.group) return null;
    const gp = char.group.position;
    return [gp.x + off[0], gp.y + off[1], gp.z + off[2]];
  }

  /**
   * 「默认带武器」的原始状态（prop_ensure 事件入口）：该手空则补挂，有则原样保留（幂等）。
   * @param {string} characterId
   * @param {'left'|'right'} side
   * @param {string} propId - HAND_PROP_SHAPES 键
   * @returns {boolean} 最终该手是否有武器
   */
  ensureHandProp(characterId, side, propId) {
    const char = this.characterMgr.get(characterId);
    if (!char || typeof char.getHandProp !== 'function' || typeof char.setHandProp !== 'function') return false;
    if (side !== 'left' && side !== 'right') return false;
    if (char.getHandProp(side)) return true;
    return char.setHandProp(side, propId);
  }

  /**
   * 【第61轮·用户裁决第4项】汇流组两源动作的武器态势校验。
   *
   * 规则（只限制在「汇流图生成的两个源动作」这一个点，自由时间线不拦）：
   *   每个武器动作自持完整武器轨道预设 —— 攻 = 我的武器掷出；守 = 来袭武器 + 我的反应。
   *   一攻一守 = 同一条武器的命运被两份预设声明两次（攻方预设「命中对方」、守方预设「被踢开」）
   *   ⇒ 轨道冲突，武器的逻辑说不通。两攻（对掷）/两守（各自来袭）各自轨道独立，说得通。
   *   非武器动作（stance undefined）不参与判定，与武器动作混编不受限。
   *
   * @param {string[]} trackIds - 汇流组成员轨 id 列表
   * @param {number} t - 汇流组时间点（检查各成员在该时刻正在表演的动作）
   * @returns {{ok: boolean, conflicts: Array<{characterId:string,type:string,stance:string}>}}
   *   ok=false 时 conflicts 列出攻守混编的成对成员（两端都列出，供 UI 提示对读）。
   */
  validateConvergeStance(trackIds, t) {
    const stances = [];
    for (const id of trackIds) {
      const track = this.tracks.find(tr => tr.id === id);
      if (!track) continue;
      // 接管窗语义与 _groupHalfNormal 一致：n.time <= t < n.time + duration
      const node = (track.nodes || [])
        .slice().sort((a, b) => a.time - b.time)
        .find(n => n.time <= t + 1e-6 && t < n.time + (n.duration ?? 2)
          && n.type !== 'pose' && !n.poseKeyframes);
      if (!node) continue;
      const meta = getActionMeta(node.type);
      if (meta && (meta.stance === 'attack' || meta.stance === 'defense')) {
        stances.push({ characterId: id, type: node.type, stance: meta.stance });
      }
    }
    const hasAttack = stances.some(s => s.stance === 'attack');
    const hasDefense = stances.some(s => s.stance === 'defense');
    return { ok: !(hasAttack && hasDefense), conflicts: (hasAttack && hasDefense) ? stances : [] };
  }

  resize(w, h) {
    this.width = w; this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ============================================================
  // 时间线数据模型操作（剪映式编辑核心）
  // ============================================================

  /** 添加角色轨道 */
  addTrack(skin = 'hero', position = [0, 0, 0]) {
    // 【第29轮·F2】id 改用「首个未占用字母」推导，不再用 tracks.length：
    //   纯长度推导在删轨后再加必撞已有 id（A,B,C 删 A → [B,C] 长度 2 → 新轨又得 'C'），
    //   双轨同 id ⇒ 小地图双套图标 / EDIT_CHARS 同键双轨 / 播放 spawn 替换跳位（第29轮盘查）。
    //   正常顺序（无删轨）行为不变：A, B, C…；26 轨以上走时间戳兜底。
    const _used = new Set(this.tracks.map(t => t.id));
    let id = null;
    for (let i = 0; i < 26; i++) {
      const c = String.fromCharCode(65 + i);
      if (!_used.has(c)) { id = c; break; }
    }
    if (!id) id = 'T' + Date.now().toString(36);
    // visible = 轨道头颜色方块上的隐藏勾选（第84轮）：false 时角色本体+名字+该轨动作都不显示
    const track = { id, skin, position, nodes: [], visible: true, body: 'auto' };
    this.tracks.push(track);
    return track;
  }

  /** 切换轨道显隐：false 隐藏角色本体+名字，true 恢复（勾选态语义） */
  setTrackVisible(trackId, visible) {
    const track = this.tracks.find(t => t.id === trackId);
    if (!track) return false;
    track.visible = visible;
    // 【第30轮·W14-1】编辑态占用时让渡 group.visible 写权（同 _applyHandProps）：
    //   track.visible 数据照常更新——恢复函数 _restoreLiveVisibility 读它算恢复值。
    const _editHeld = (typeof window !== 'undefined' && typeof window._editCharIds === 'function')
      && window._editCharIds().includes(trackId);
    // 引擎层：切换角色 group 本体 + 名字精灵显隐
    const char = this.characterMgr && this.characterMgr.get ? this.characterMgr.get(trackId) : null;
    if (char && !_editHeld) {
      if (char.group) char.group.visible = !!visible;
      if (char.showName) char.showName(!!visible);
    }
    return true;
  }

  removeTrack(trackId) {
    const idx = this.tracks.findIndex(t => t.id === trackId);
    if (idx < 0) return;
    this.tracks.splice(idx, 1);
    // 【第29轮·F5】同步清播放态真身：removeTrack 此前只 splice 轨道数组，
    //   seek/暂停态下 scene 里已有该 id 的真身 ⇒ 删轨后真身成孤儿永久留场
    //   （又一个「同一人物多模型」入口）。characterMgr.remove 内部含
    //   disposeAttachments + scene.remove（characters.js:1679-1697），全链清干净。
    //   编辑态替身（EDIT_CHARS）不在此清：它由小地图模块 syncEditCharacters
    //   按 want-集合自理（track 消失 ⇒ 下次 sync 自动回收），本类不反向依赖。
    if (this.characterMgr && typeof this.characterMgr.remove === 'function') {
      this.characterMgr.remove(trackId);
    }
  }

  /** 设置角色 spawn 位置（position = [x, y, z]） */
  setTrackPosition(trackId, position) {
    const track = this.tracks.find(t => t.id === trackId);
    if (!track) return false;
    track.position = position;
    return true;
  }

  /** 在指定轨道的指定时间插入一个动作节点 */
  addNode(trackId, actionDef, time = 0) {
    const track = this.tracks.find(t => t.id === trackId);
    if (!track) return null;
    // 尾帧约束：设了尾帧后，动作的结束时间（time+duration）不得越过尾帧。
    // 越过 = 拒绝插入（尾帧是「总时长锚点」，其后禁止再放内容）。
    if (this.tailDuration != null && this.tailDuration > 0) {
      const endTime = time + (actionDef.duration ?? 2);
      if (endTime > this.tailDuration + 1e-6) {
        console.warn(`[CutPlayer] 尾帧约束：动作「${actionDef.label || actionDef.type}」结束于 ${endTime.toFixed(1)}s，越过尾帧 ${this.tailDuration.toFixed(1)}s，已拒绝插入`);
        return null;
      }
    }
    const node = {
      id: 'n' + Date.now() + Math.random().toString(36).slice(2, 6),
      characterId: trackId,
      type: actionDef.type,
      // 第61轮：category 派生走 node-registry stance（单一源）——武器动作落
      // weapon_attack/weapon_defense，不再全部挤进 standard（挤进 = 配色/汇流校验全失效）。
      category: actionDef.category || (isMovementType(actionDef.type) ? 'movement'
        : (_categoryOf(actionDef.type))),
      time,
      duration: actionDef.duration ?? 2,
      intensity: actionDef.intensity !== undefined ? actionDef.intensity : 1.0,
      joints: actionDef.joints || null,
      transition: 0.35,
      transitionEasing: 'easeInOutCubic',
      // blend = 手动覆盖"接上一个动作时的过渡时长"(秒)。undefined=用底层 TransitionConfig 自动规则。
      blend: actionDef.blend,
      label: actionDef.label || actionDef.type,
      triggers: [],   // 跨角色依赖边：[{ to: nodeId, on: 'onComplete', delay: 0 }]
      // 第87轮：预设朝向（弧度）。undefined=未设置（引擎按移动方向/默认朝向自行决定）。
      // 固定动作默认 12 向（30°间隔），移动动作默认 4 向（90°间隔，与移动线平行/垂直）。
      facing: actionDef.facing !== undefined ? actionDef.facing : undefined,
      // 第90轮：移动动作「起止双朝向」——起点朝向(startFacing)与终点朝向(endFacing)分别设定。
      // 移动中角色朝向由 start→end 平滑插值（替代旧的"每帧转向路径切线"），
      // 这样能精确控制"从哪个方向出发、从哪个方向到达"。固定动作保持单值 facing 不变。
      startFacing: actionDef.startFacing !== undefined ? actionDef.startFacing : undefined,
      endFacing: actionDef.endFacing !== undefined ? actionDef.endFacing : undefined,
      // 第91轮：一次性移动动作标记（单独动作循环，动画播放一次、位移同步完成）
      oneshot: actionDef.oneshot === true ? true : undefined,
      // 引擎动画状态 + 肢体变体（左/右/中性），供播放执行时映射到动作模块
      animState: actionDef.animState,
      variant: actionDef.variant !== undefined ? actionDef.variant : 'neutral',
    };
    // 第79轮：镜头字段归位——镜头是动作的「字段」，不是独立实体。
    // 挂载镜头的取景字段（shotType/anchor/lens/support/relation/azimuth/distance/elevation/view/over）
    // 直接铺平到动作节点上，随动作走、随动作删、随动作序列化。
    // 这样「第三个轴上的卡片」不再存在：镜头设置就是动作卡片上的一撮字段。
    this._applyCamFieldsToNode(node, actionDef);
    // 移动类节点的默认路径（WP32 拆两类）：
    //   · 普通移动（walk/run/fly/leap/slide）：默认路径 = 从角色出生点朝原点方向走 4 格（旧行为不变）；
    //   · 移动防守（5 个）：由 defense-mobility.planDefenseMotion 计算 ——
    //     起点=角色当前站位（前序移动终点/出生点），方向=相对「防守者→攻击者(target)」的后撤/侧移权重，
    //     长度=defaultDist，朝向锁定面向攻击者；不再使用「朝原点走 4 格」的旧默认（方向是反的）。
    if (isMovementType(node.type) && !actionDef.path) {
      if (isMovableDefense(node.type)) {
        // 起点：回溯本轨前序移动动作终点，否则轨道出生点
        const prior = track.nodes.filter(n => Number.isFinite(n.time) && n.time <= time).sort((a, b) => a.time - b.time);
        let startPos = null;
        for (let i = prior.length - 1; i >= 0; i--) {
          const prev = prior[i];
          if (isMovementType(prev.type) && Array.isArray(prev.path) && prev.path.length) { startPos = prev.path[prev.path.length - 1]; break; }
        }
        if (!startPos) startPos = track.position;
        // 攻击者：显式 target 或同场景另一角色；位置取该轨 time 时刻占位（未设目标时为空）
        const targetTrack = actionDef.target
          ? this.tracks.find(t => t.id === actionDef.target)
          : this.tracks.find(t => t.id !== trackId);
        let attackerPos = null;
        if (targetTrack) {
          attackerPos = (typeof this._trackPosAt === 'function' ? this._trackPosAt(targetTrack, time) : null) || targetTrack.position || null;
        }
        const plan = attackerPos
          ? planDefenseMotion({ actionType: node.type, defenderPos: startPos, attackerPos, duration: node.duration })
          : null;
        if (plan && plan.ok) {
          node.path = plan.path;
          node.pathSource = 'defense-motion-plan';
          if (node.startFacing === undefined) node.startFacing = plan.startFacing;
          if (node.endFacing === undefined) node.endFacing = plan.endFacing;
        } else if (plan && plan.code === 'defense-motion-degenerate-line') {
          // 两人位置重合：无法确定「远离攻击者」方向 → 显式诊断，不伪造坐标
          node.path = null;
          node.pathSource = 'defense-motion-degenerate';
          console.warn('[CutPlayer] 移动防守默认路径无法生成（两人位置重合）:', node.type, plan.code);
        } else {
          // 无对手角色/位置缺失：不能算「远离攻击者」→ 退化为沿 +Z 后撤 defaultDist，并显式标记来源
          const entry = defenseMobilityOf(node.type);
          const dist = entry ? Number(entry.defaultDist) : 1.0;
          const [sx, sy, sz] = startPos;
          node.path = [[Number(sx.toFixed(2)), sy, Number(sz.toFixed(2))], [Number(sx.toFixed(2)), sy, Number((sz + dist).toFixed(2))]];
          node.pathSource = 'fallback-no-attacker';
          console.warn('[CutPlayer] 无对手角色，移动防守默认路径退化为 +Z 后撤:', node.type, plan && plan.code);
        }
      } else {
        const [sx, , sz] = track.position;
        const len = Math.sqrt(sx * sx + sz * sz) || 1;
        const ex = sx - (sx / len) * Math.min(4, len);
        const ez = sz - (sz / len) * Math.min(4, len);
        node.path = this._buildWalkPath(sx, sz, ex, ez);
      }
    } else if (actionDef.path) {
      node.path = actionDef.path;
    }
    // face/look_at 节点：target = 面向/注视的目标角色 id（缺省时指向同一场景中第一个其他角色）
    // 第61轮：needsTarget 是 node-registry 元数据 —— 武器动作（throw/parry/dodge）同走此缺省，
    // 拖入即有目标，锚点解析（prop_fly to={ref:'target'}）不落空。
    const _metaNT = getActionMeta(node.type);
    if (_metaNT && _metaNT.needsTarget) {
      if (actionDef.target) {
        node.target = actionDef.target;
      } else {
        const other = this.tracks.find(t => t.id !== trackId);
        node.target = other ? other.id : trackId;
      }
    }
    track.nodes.push(node);
    track.nodes.sort((a, b) => a.time - b.time);
    // 第86轮：固定动作（非移动类）显式持有「发生点」position。
    // 必须在 push + sort 之后解析（resolveNodePosition 内部 findNode 依赖节点已入轨）。
    // 小地图上拖「一个点」；移动动作拖「起止两点」（node.path）。
    // 第104轮 D1 接线修正：显式 position 优先（与 _trackPosAt:3609「显式优先」注释、
    //   setNodePosition:1414、importMacroLanguage:3315 同口径——四条写入通道此前只有本条
    //   不尊重显式值，显式输入被静默丢弃）；缺失才派生（回溯前序移动终点/出生点）。
    if (!isMovementType(node.type)) {
      const explicit = (Array.isArray(actionDef.position) && actionDef.position.length === 3)
        ? actionDef.position.map(Number) : null;
      if (explicit && explicit.every(Number.isFinite)) {
        node.position = [...explicit];
      } else {
        const resolved = this.resolveNodePosition(node.id, track);
        if (resolved) node.position = [...resolved];
      }
    }
    return node;
  }

  /**
   * 第86轮：解析某动作节点的「发生位置」[x,y,z]。
   * 规则：固定动作 = 回溯同一 track 上前一个移动动作（walk/run）的路径终点；
   *      移动动作 = 其 path 起点；无前序移动则回退到 track 出生点。
   * 这是「固定动作发生在哪」的单一事实来源，供小地图轨迹显示 + position 字段默认值使用。
   */
  resolveNodePosition(nodeId, trackOverride = null) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    const track = trackOverride || this.tracks.find(t => t.nodes.some(n => n.id === nodeId));
    if (!track) return null;
    const y = this.surfaceY !== undefined ? this.surfaceY : 0;
    const idx = track.nodes.findIndex(n => n.id === nodeId);
    if (idx < 0) return [track.position[0], y, track.position[2]];
    // 移动动作：返回其 path 起点（无 path 则退化出生点）
    if (isMovementType(node.type)) {
      if (node.path && node.path.length) return [...node.path[0]];
      return [track.position[0], y, track.position[2]];
    }
    // 固定动作：向前回溯最近的移动动作终点
    for (let i = idx - 1; i >= 0; i--) {
      const prev = track.nodes[i];
      if (isMovementType(prev.type) && prev.path && prev.path.length) {
        return [...prev.path[prev.path.length - 1]];
      }
    }
    return [track.position[0], y, track.position[2]];
  }

  /**
   * 第86轮：设置固定动作的「发生点」（小地图拖点写回）。
   * 只对固定动作生效；移动动作请用 setNodePath。
   */
  setNodePosition(nodeId, position) {
    const node = this.findNode(nodeId);
    if (!node) return false;
    // 排除自由镜头：它没有 position 语义，且该字段在
    // addCameraNode/buildMacro/importMacroLanguage 全链路都不被搬运（写入即静默丢失）。
    if (this._isFreeCamNode(node)) return false;
    if (isMovementType(node.type)) return false;
    node.position = [position[0], position[1], position[2]];
    return true;
  }

  /**
   * 第87轮：设置动作的「预设朝向」（弧度）。小地图朝向箭头拖拽写回。
   * 固定动作与移动动作都支持。undefined/NaN 表示清除预设（回退引擎默认）。
   * 第90轮扩展：移动动作支持「起止双朝向」——传第二个参数 endFacing 时，
   * 第一个参数作为 startFacing（起点朝向）、第二个作为 endFacing（终点朝向）。
   * 移动动作只传一个参数时，视为「起点朝向」，终点沿用引擎默认。
   */
  setNodeFacing(nodeId, facing, endFacing) {
    const node = this.findNode(nodeId);
    if (!node) return false;
    // 排除自由镜头：与 setNodePosition 同因——facing 不在自由镜头字段集内，写入即孤儿字段。
    // 【第 11 轮】此处曾被 P246C-mutate M3 变异注入且未恢复（脚本超时被杀），
    //   产品代码卡在「朝向对副本/自由镜头不拒绝、ret:true 假成功」的变异态——
    //   E9 连轮红、账本误记「产品缺陷」的真正根因。恢复守卫：
    if (this._isFreeCamNode(node)) return false;
    const isMove = isMovementType(node.type);
    if (isMove) {
      // 移动动作：起止双朝向
      if (facing === undefined || facing === null || Number.isNaN(facing)) {
        node.startFacing = undefined;
      } else {
        node.startFacing = facing;
      }
      if (arguments.length >= 3) {
        if (endFacing === undefined || endFacing === null || Number.isNaN(endFacing)) {
          node.endFacing = undefined;
        } else {
          node.endFacing = endFacing;
        }
      }
    } else {
      // 固定动作：单值 facing
      if (facing === undefined || facing === null || Number.isNaN(facing)) {
        node.facing = undefined;
      } else {
        node.facing = facing;
      }
    }
    return true;
  }

  /**
   * 第86轮：设置移动动作的「路径」（小地图拖终点写回）。
   * 拖动终点时：保留 path 起点，用 findPath 从起点重新寻路到新终点（绕开建筑）。
   * 传入完整 path 数组则直接覆盖。
   */
  setNodePath(nodeId, pathOrEndPoint) {
    const node = this.findNode(nodeId);
    if (!node) return false;
    // 排除自由镜头：正常镜头 type 与 isMovementType 白名单零交集，下面的守卫本就挡得住；
    // 但宏解析parseCameraLine 的 type 是无校验 \w+（无 CAMERA_TYPES 白名单），
    // 畸形宏能造出 type:'walk' 的自由镜头 ⇒ 补此防御。
    if (this._isFreeCamNode(node)) return false;
    if (!isMovementType(node.type)) return false;
    // 传入完整路径数组（[[x,y,z],...]）
    if (Array.isArray(pathOrEndPoint) && pathOrEndPoint.length && Array.isArray(pathOrEndPoint[0])) {
      node.path = pathOrEndPoint.map(p => [...p]);
      return true;
    }
    // 传入单点 [x,y,z]：作为新终点，从当前起点重新寻路
    const endPoint = pathOrEndPoint;
    const start = node.path && node.path.length ? node.path[0] : this.resolveNodePosition(nodeId);
    if (!start) return false;
    const [sx, , sz] = start;
    const [ex, ey, ez] = endPoint;
    node.path = this._buildWalkPath(sx, sz, ex, ez);
    // 终点 Y 保持调用方给定（若提供），否则走寻路默认 surfaceY
    if (node.path && node.path.length) {
      node.path[node.path.length - 1] = [+ex.toFixed(1), ey !== undefined ? ey : node.path[node.path.length - 1][1], +ez.toFixed(1)];
    }
    return true;
  }

  /**
   * 生成行走路径：有 world 时用体素寻路绕开建筑，无 world 时退化为直线。
   * 返回 [[x,y,z],...] 折线（y 用 surfaceY，与角色脚部对齐）。
   */
  _buildWalkPath(sx, sz, ex, ez) {
    const y = this.surfaceY !== undefined ? this.surfaceY : 0;
    if (this.world) {
      try {
        const gridPath = findPath(this.world, sx, sz, ex, ez, Math.floor(y));
        if (gridPath && gridPath.length >= 2) {
          // 终点补到精确目标坐标（寻路是整数格，末尾用原始目标避免停在格边）
          const pts = gridPath.map(([x, z]) => [x, y, z]);
          pts[pts.length - 1] = [+ex.toFixed(1), y, +ez.toFixed(1)];
          return pts;
        }
        // BFS 不可达（被墙占 / 超步数 / 起终点不通）：标注后退回直线路径，
        // 直线段遇墙由 moveWithCollision 轴分离滑动，可能贴墙卡住——属已知边界。
        console.warn('[CutPlayer] BFS 寻路不可达，退回直线路径:', { sx, sz, ex, ez });
      } catch (e) {
        console.warn('[CutPlayer] 寻路异常，退回直线路径:', e.message);
      }
    }
    // 退化：直线（原有行为）
    return [[sx, y, sz], [+ex.toFixed(1), y, +ez.toFixed(1)]];
  }

  removeNode(nodeId) {
    for (const track of this.tracks) {
      const idx = track.nodes.findIndex(n => n.id === nodeId);
      if (idx >= 0) {
        track.nodes.splice(idx, 1);
        this._removeDependenciesOf(nodeId);   // 清理关联依赖边
        delete this._camOriginalParams[nodeId]; // 清理动作颗粒级原始快照（第63轮）
        return true;
      }
    }
    return false;
  }

  /**
   * 【第123轮】汇流图「动作二次编辑」核心接口：把任意动作节点「局部替换」为移动动作。
   *
   * 语义（用户冻结）：汇流图 = 轨道的另一种拓扑视图，同一份 tracks[] 数据。
   * 在汇流图界面做的二次编辑，就是把当前动作替换成「符合移动动作规范」的移动动作
   * （不管原动作是固定动作还是移动动作，替换目标都是移动动作）。
   *
   * 接口边界（关键，宏语言层面 = 代码局部替换）：
   *   - 只替换「动作本体字段」：type / duration / intensity / oneshot / animState / variant /
   *     以及移动朝向（startFacing/endFacing 保留原值，若 movementDef 显式给出则覆盖）。
   *   - **继承保留**（不在本界面改的字段，全部原样继承）：
   *       · time（时间点不动，仍是这个动作在轨道上的位置）
   *       · triggers（跨角色依赖边不动）
   *       · 全部镜头字段（shotType/anchor/lens/support/relation/rig/rigParams/
   *         azimuth/distance/elevation/azimuthEnd/distanceEnd/elevationEnd/view/over/subject）
   *       · path（移动路径沿用原节点 path；原节点是固定动作无 path 时，用其发生点 position
   *         反推一条「原地→原发生点」的退化路径，保证仍是合法移动动作）
   *   - 不新增、不删除节点，只原地改字段 → 依赖边 / 时间线 / 宏序列化全部无感继承。
   *
   * @param {string} nodeId 目标动作节点 id
   * @param {object} movementDef 移动动作定义（来自 ACTION_LIBRARY.movement 的条目，
   *        至少含 type；可选 label/duration/intensity/oneshot/animState/variant/startFacing/endFacing）
   * @returns {object|null} 替换后的节点；节点不存在或 movementDef 非法时返回 null
   */
  replaceNodeWithMovement(nodeId, movementDef) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    // 排除自由镜头：本函数无任何 type/身份守门，不排除则会把自由镜头的 type 就地改成
    // 'walk'（镜头语义被动作语义顶替），且其path 全链路不被 buildMacro 搬运 ⇒ 宏里出现
    // 一条无法编译的 type:'walk' 镜头，播放期彻底失声。
    if (this._isFreeCamNode(node)) return null;
    if (!movementDef || !movementDef.type || !isMovementType(movementDef.type)) return null;

    // —— 1. 动作本体字段替换 ——
    node.type = movementDef.type;
    node.category = 'movement';   // 固定→移动替换后，分类必须改为 movement（节点配色/小地图拖两点语义）
    node.label = movementDef.label || node.label;
    if (movementDef.duration != null) node.duration = movementDef.duration;
    if (movementDef.intensity != null) node.intensity = movementDef.intensity;
    node.oneshot = movementDef.oneshot === true ? true : undefined;
    if (movementDef.animState != null) node.animState = movementDef.animState;
    if (movementDef.variant != null) node.variant = movementDef.variant;
    // 移动朝向：movementDef 显式给则覆盖，否则保留原节点（startFacing/endFacing 是移动动作字段，
    // 固定动作原无此字段 → 保持 undefined，交给引擎按移动方向默认 4 向）。
    if (movementDef.startFacing !== undefined) node.startFacing = movementDef.startFacing;
    if (movementDef.endFacing !== undefined) node.endFacing = movementDef.endFacing;

    // —— 2. path 继承（移动动作必须合法持 path）——
    // 原节点是移动动作 → 沿用其 path；原节点是固定动作 → 用发生点反推「原地路径」。
    if (!(Array.isArray(node.path) && node.path.length >= 2)) {
      const y = this.surfaceY !== undefined ? this.surfaceY : 0;
      let anchor = node.position;
      if (!anchor) anchor = this.resolveNodePosition(node.id);
      const [ax, , az] = anchor || (this.tracks.find(t => t.nodes.some(n => n.id === node.id))?.position || [0, y, 0]);
      // 退化路径：起止同点（移动动作占位，交给小地图后续拖终点调整）。
      node.path = [[ax, y, az], [ax, y, az]];
    }

    // —— 3. 固定动作的 position 字段清理（移动动作用 path，不再需要独立 position）——
    delete node.position;

    // —— 3b.【第60轮】替换收口：清 pose 来源残留。播放（cut-player.js:2310 附近）与宏导出
    // （buildMacro pose 门控）都有 type==='pose' 守卫，行为安全；但 cardStatusOf 按
    // poseKeyframes 非空判绿，残留会让卡片在替换成移动动作后仍显示绿「已替换」。
    // 对齐下方显式清空风格（intensity/animState/variant 同法）。
    node.poseKeyframes = undefined;
    node.previewStart = undefined;
    node.previewEnd = undefined;

    // —— 4. 继承字段（time / triggers / 镜头字段）原样保留，不做任何改动 ——
    // 此处显式注释继承边界：time、triggers、shotType/anchor/lens/support/relation/rig/rigParams/
    // azimuth/distance/elevation/azimuthEnd/distanceEnd/elevationEnd/view/over/subject 全部保留。

    return node;
  }

  /**
   * 【第42轮·批9】汇流图「动作二次编辑」：把动作节点替换为「定点动作」。
   *
   * 与 `replaceNodeWithMovement`（同文件）逐字对偶，与 `replaceNodeWithPose` 同构：
   * 只换动作本体，继承 time / triggers / 全部镜头字段。不新增、不删除节点。
   *
   * **为什么不放开 `replaceNodeWithMovement` 的 `isMovementType` 守门，而是新建函数。**
   * 守门后面还有三行为移动动作量身定做的处理，照做会把定点动作弄坏：
   *   · `node.category = 'movement'` —— 节点配色与「小地图拖两点」语义全变；
   *   · 反推原地路径 `node.path = [[ax,y,az],[ax,y,az]]` —— 数据层出现语义假的 path，
   *     `buildMacro` 会按移动动作编译它。这是硬绑定；
   *   · `delete node.position` —— 定点动作失去发生点。
   * 给那个函数加分支会让函数名开始说谎：它叫 `replaceNodeWithMovement`。
   *
   * **path / position / startFacing / endFacing 一律不碰。**
   * 定点动作持 position、不持 path。原节点若曾是移动动作，其 path 留着不删 ——
   * `buildMacro` 只在 `isMovementType(node.type)` 为真时搬 path，type 已改，移动语义自然消失。
   * 朝向同理：`buildMacro` 只在移动类型时写 startFacing/endFacing，定点动作不读它们。
   *
   * @param {string} nodeId 目标动作节点 id
   * @param {object} fixedDef 定点动作定义（`ACTION_LIBRARY.standard` 或 `.exaggerated` 的条目，
   *        至少含 type；可选 label/duration/intensity/oneshot/animState/variant）
   * @returns {object|null} 替换后的节点；节点不存在、是自由镜头、或 fixedDef 是移动类型时返回 null
   */
  replaceNodeWithFixed(nodeId, fixedDef) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    // 排除自由镜头：与 replaceNodeWithMovement / replaceNodeWithPose 同款守门。
    // 不排除就会把自由镜头的 type 就地改成 'wave'（镜头语义被动作语义顶替），
    // 且其 path 全链路不被 buildMacro 搬运 ⇒ 宏里出现一条无法编译的 type:'wave' 镜头。
    if (this._isFreeCamNode(node)) return null;
    // 反向守门：移动类型不走本函数（它走 replaceNodeWithMovement，那里才有 path 处理）。
    if (!fixedDef || !fixedDef.type || isMovementType(fixedDef.type)) return null;

    // —— 1. 动作本体字段替换 ——
    node.type = fixedDef.type;
    // 分类判定顺序（第61轮改）：武器组按 node-registry stance 派生（单一源），
    // 其余按 intensity 判（不写死 'standard'：`ACTION_LIBRARY.exaggerated` 组 12 条全部带
    // intensity > 1，standard 组都不带。用数据判，不另立分组表 —— 另立必然分叉）。
    // 漏 stance 分支的后果：替换成「掷剑」后 category 落 standard ⇒ 配色错 + 汇流 stance 校验失效。
    const _fixedStance = getActionMeta(fixedDef.type)?.stance;
    node.category = _fixedStance === 'attack' ? 'weapon_attack'
      : _fixedStance === 'defense' ? 'weapon_defense'
      : Number(fixedDef.intensity) > 1 ? 'exaggerated' : 'standard';
    node.label = fixedDef.label || node.label;
    if (fixedDef.duration != null) node.duration = fixedDef.duration;
    // 第61轮：武器动作替换上来时 target 必须有着落（needsTarget 元数据）——
    // 原节点无 target（如 wave 换成 throw_light）则缺省指向第一个其他角色，
    // 与 addNode 的 needsTarget 缺省同口径；有 target（face 换过来）原样继承。
    const _fixedNT = getActionMeta(fixedDef.type);
    if (_fixedNT && _fixedNT.needsTarget && !node.target) {
      const other = (this.tracks || []).find(t => t.id !== node.characterId);
      node.target = other ? other.id : node.characterId;
    }
    // intensity / animState / variant **显式清空**（定义没给就写 undefined），不用 `!= null` 守卫。
    // 理由：同一个函数要同时承载 standard 与 exaggerated 两组，也要接住「从移动动作换过来」的节点。
    // 守卫写法会把上一组的残留带进新动作 —— 原节点 intensity=1.8 换成「点头」后仍按 1.8 演，
    // 原节点 animState='flying' 换成「挥手」后仍带飞行姿态。buildMacro 对 undefined 不序列化，
    // 清空是安全的（`node.intensity !== undefined && node.intensity !== 1` 才写 intensity）。
    node.intensity = fixedDef.intensity != null ? fixedDef.intensity : undefined;
    node.animState = fixedDef.animState != null ? fixedDef.animState : undefined;
    node.variant = fixedDef.variant != null ? fixedDef.variant : undefined;
    node.oneshot = fixedDef.oneshot === true ? true : undefined;
    // —— 2b.【第60轮】替换收口：清 pose 来源残留（pose→fixed 场景）。理由同
    // replaceNodeWithMovement 的 3b 注释：播放/宏有 type 守卫，cardStatusOf 无。
    node.poseKeyframes = undefined;
    node.previewStart = undefined;
    node.previewEnd = undefined;

    // —— 2. path / position / 朝向 一律不碰（见上方函数注释）——
    //
    // —— 3. 继承字段（time / triggers / 全部镜头字段）原样保留，不做任何改动 ——

    return node;
  }

  /**
   * 【动作捕捉与对齐】汇流图「动作二次编辑」：把任意动作节点「局部替换」为 pose 序列动作。
   *
   * 语义（与 replaceNodeWithMovement 对偶，用户冻结）：在「动作捕捉与对齐」页面产出一段
   * pose 序列（5010 宏语言文本）后，用它替换汇流图里某个动作节点——只换动作本体（含时长），
   * 继承该节点的镜头/锚点/时间/依赖。
   *
   * 接口边界（关键，宏语言层面 = 代码局部替换；继承边界与 replaceNodeWithMovement:1000-1010 逐字对偶）：
   *   - 只替换「动作本体字段」：type / category / poseKeyframes / joints / duration / label / transition / transitionEasing。
   *   - **继承保留**（不在本界面改的字段，全部原样继承）：
   *       · time（时间点不动，仍是这个动作在轨道上的位置）
   *       · triggers（跨角色依赖边不动）
   *       · 全部镜头字段（shotType/anchor/lens/support/relation/rig/rigParams/
   *         azimuth/distance/elevation/azimuthEnd/distanceEnd/elevationEnd/view/over/subject）
   *   - 与 replaceNodeWithMovement 的差异：pose 是固定姿态序列，没有移动路径 ⇒ 清理 path/position
   *     （pose 用 joints 表达姿态，不用 path/position，与 importMacroLanguage:2254-2268 的 pose 节点模型一致）。
   *   - 不新增、不删除节点，只原地改字段 → 依赖边 / 时间线 / 宏序列化全部无感继承。
   *
   * poseDef 输入契约（由调用方——「动作捕捉与对齐」页面——传入）：
   *   - type === 'pose'（其余一律拒绝）
   *   - macroText：一段标准 5010 宏语言文本（cleanFramesTo5010Macro 产出），
   *     每个关键帧输出一行 `t: pose dur=... joints={...}`（位移段会被额外输出成 walk/jump 行，只取 pose 行；
   *     多条 pose 行 = 完整序列，全部落入 node.poseKeyframes）
   *   - duration：总时长（秒），由调用方算好传入
   *   - label：可选，动作标签（不传则保留原节点 label）
   *   - previewStart / previewEnd：可选，压缩后的缩略图 dataURL（功能2 用，本函数仅落字段不渲染）
   *
   * 序列落地方式（引擎级支持，cinematic.js / macro-system.js 零改动）：
   *   - 全部 pose 行解析为关键帧序列，落 node.poseKeyframes = [{ time, dur, joints }]
   *     （time 为相对序列起点的偏移秒数）；node.joints 仍落首帧快照，供旧链路
   *     （buildMacro:1904 单 action 路径 / macroToTimeline:1777 / characters.applyPose）向后兼容。
   *   - 播放时 buildMacro 把每个关键帧展开为一个独立 action（不携带 nodeId），
   *     macroToTimeline:1774 每个 pose action 产一个 character_pose 事件、cinematic.js:1582
   *     每个事件 applyPose 一次 ⇒ 多 action 依次触发 = 完整序列逐关键帧播放
   *     （含全部中间关键帧），节点时长 = 序列总时长。
   *   - round-trip 语义（既有行为，非 bug）：exportMacroLanguage → macroToLanguage 会写多行
   *     pose，importMacroLanguage 每行重建一个节点 ⇒ 序列往返后变成多个 pose 节点
   *     （各自单快照），播放效果不变；poseKeyframes 只存在于内存节点模型，不进宏文本。
   *
   * @param {string} nodeId 目标动作节点 id
   * @param {object} poseDef pose 序列定义（见上方输入契约）
   * @returns {object|null} 替换后的节点；节点不存在 / 自由镜头 / poseDef 非法 / 解析不出关键帧序列时返回 null
   */
  replaceNodeWithPose(nodeId, poseDef) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    // 排除自由镜头：与 replaceNodeWithMovement:1020-1023 同款守门。不排除则会把自由镜头的 type
    // 就地改成 'pose'（镜头语义被动作语义顶替），且其 path 全链路不被 buildMacro 搬运 ⇒ 宏里出现
    // 一条无法编译的 type:'pose' 镜头，播放期彻底失声。
    if (this._isFreeCamNode(node)) return null;
    if (!poseDef || poseDef.type !== 'pose' || !poseDef.macroText) return null;

    // —— 宏行解析：复用 parseMacroLanguage（本文件 :22 import），不自己写第二套宏解析 ——
    // macroText 是标准 5010 宏语言（[场景]/[人物A]/`t: pose dur=... joints={...}` 行）。
    // 断点①修复（根因）：除 pose 行外，还需解析 walk/run/jump 等位移行（cleanFramesTo5010Macro
    //   把 root 位移转成 walk/jump 行的产出），否则位移行在此被静默丢弃，导入后角色「原地做姿态、不移动」。
    const macro = parseMacroLanguage(poseDef.macroText);
    const poseRows = [];
    const moveRows = [];   // 位移行：walk/run（带 path/speed）与 jump（带 dur）
    for (const char of (macro && macro.characters) || []) {
      for (const act of char.actions || []) {
        if (!act) continue;
        if (act.type === 'pose') poseRows.push(act);
        else if (act.type === 'walk' || act.type === 'run' || act.type === 'jump') moveRows.push(act);
      }
    }
    // 关键帧序列：每条 pose 行 → { time, dur, joints }。joints 必须是「非空关节快照对象」；
    // 解析不出（无 pose 行 / joints JSON 坏 / joints 缺失）的行被过滤；全部过滤光 → 返回 null，
    // 不用空数组或默认关节兜底（兜底会静默产出无姿态的 pose 节点）。
    // time = 相对序列起点的偏移（parseMacroLanguage 给的 act.time 是绝对时间，减统一基准 baseTime）；
    // baseTime = 所有 pose/位移行的最小绝对时间（序列真正起点，含位移行；非仅首条 pose 行）。
    // dur = 该行动作时长（undefined = 宏行无 dur=，交由消费方按各自默认值处理）。
    if (poseRows.length === 0) return null;   // 无 pose 行 → null（不兜底）
    const allTimes = [...poseRows, ...moveRows].map(a => a.time);
    const baseTime = allTimes.length ? Math.min(...allTimes) : 0;
    const keyframes = poseRows
      .filter(a => a.joints && typeof a.joints === 'object' && !Array.isArray(a.joints))
      .map(a => ({ time: a.time - baseTime, dur: a.duration, joints: a.joints }));
    if (keyframes.length === 0) return null;

    // 位移轨迹：每条 walk/run/jump 行 → { time, type, path?, speed?, dur? }（time 相对 baseTime）。
    // walk/run 的 path 在宏语言里是 "x,y,z;x,y,z" 字符串，归一化为 [[x,y,z],...] 数组
    // （与 importMacroLanguage:2429-2435 的移动路径归一化同款，供 buildMacro 原样搬运）。
    const moves = moveRows.map(a => {
      const m = { time: a.time - baseTime, type: a.type };
      if (a.path) {
        const parsed = (typeof a.path === 'string')
          ? a.path.split(';').map(p => p.trim().split(',').map(Number))
          : (Array.isArray(a.path) ? a.path.map(p => Array.isArray(p) ? [...p] : p) : null);
        if (parsed && parsed.length > 0) m.path = parsed;
      }
      if (a.speed != null) m.speed = a.speed;
      if (a.duration != null) m.duration = a.duration;
      return m;
    });

    // —— 1. 动作本体字段替换（与 replaceNodeWithMovement:1026-1038 对偶）——
    node.type = 'pose';
    node.category = 'pose';   // 分类必须改为 pose（importMacroLanguage:2250 确认 pose 是合法 category）
    // 完整关键帧序列（核心新字段）：buildMacro 把它展开为多个独立 action 依次播放
    // （见 buildMacro 循环内展开处注释）；播放链路 macroToTimeline:1774 / cinematic.js:1582
    // 对「多 pose action」天生支持，两处零改动。
    node.poseKeyframes = keyframes;
    // 断点①：位移轨迹落新字段 poseMoves（buildMacro 展开为 walk/jump action，驱动角色真实移动）。
    // 无位移行时不落该字段（保持纯姿态节点形状与旧行为一致）。
    if (moves.length > 0) node.poseMoves = moves; else delete node.poseMoves;
    // 首帧快照（向后兼容）：buildMacro:1904 单 action 路径 / macroToTimeline:1777 /
    // characters.applyPose / UI 预览都读 node.joints，无 poseKeyframes 的消费方仍能工作。
    node.joints = keyframes[0].joints;
    // 序列总时长：关键帧末尾与位移末尾取较大者（位移也是序列时长的一部分）。
    // 调用方传入 duration 优先，但不允许小于实际序列跨度——否则 walk/jump 占用的时间被吞掉，
    // 时间轴块短于真实播放、依赖 onComplete 提前触发（静默降级，禁止）。
    const last = keyframes[keyframes.length - 1];
    let sequenceEnd = last.time + (last.dur || 0);
    for (const mv of moves) {
      let mvDur = mv.duration;
      if (!mvDur && mv.path && mv.speed) {
        let len = 0;
        for (let k = 1; k < mv.path.length; k++) len += Math.hypot(mv.path[k][0] - mv.path[k - 1][0], mv.path[k][2] - mv.path[k - 1][2]);
        mvDur = mv.speed > 0 ? len / mv.speed : 0;
      }
      sequenceEnd = Math.max(sequenceEnd, mv.time + (mvDur || 0));
    }
    node.duration = poseDef.duration != null
      ? Math.max(poseDef.duration, sequenceEnd)
      : sequenceEnd;
    if (poseDef.label) node.label = poseDef.label;
    // transition：取序列首条 pose 行的解析值（宏行 transition=），否则默认 0.35（importMacroLanguage:2263 同款）；
    // transitionEasing 在宏语言里无序列化位，按 importMacroLanguage:2264 固定 'easeInOutCubic'。
    node.transition = poseRows[0].transition != null ? poseRows[0].transition : 0.35;
    node.transitionEasing = 'easeInOutCubic';

    // —— 2. 位置字段保留策略（第47轮根因修复，旧行为见下方注释）——
    // 旧行为：无条件 delete node.path; delete node.position。根因后果链：
    //   静态站位 pose（无 poseMoves）本就该站在原地，删掉 position 后，
    //   resolveTrackPosAt（converge-detect.mjs）在该节点上取不到 position、
    //   又因 type==='pose' 不是移动类型，只能回溯同轨最近 walk；显式站位场景
    //   前面没有 walk → 落到出生点 [100,15,100] → 汇流扫描把站在 [-3] 的角色
    //   误判在出生点，与 [0] 处的 B 相距约 100 格、超出半径 → 汇流组丢失。
    //   （行走抵达场景不受影响：回溯仍能命中之前 walk 的 path 终点。）
    // 新行为按是否带 poseMoves 分两类：
    //   a) 无 poseMoves（纯静态站位 pose）：node.position / node.path 原样保留——
    //      静态 pose 没有任何位移信息，站在哪完全由原节点决定，不删。
    //   b) 有 poseMoves（带动作轨迹的 pose）：锚点取「第一条带 path 位移的起点」
    //      （不是终点、不是出生点；与 setField 跨 isMovementType 边界时「移动→定点」
    //      回溯锚点的思路同款）；旧 node.path 删除（已被 poseMoves 取代，
    //      buildMacro 的 poseMoves 展开块把它展开为 walk action 驱动真实移动）；
    //      位移全无 path（纯 jump）时保留原 position（原地起跳）。
    if (moves.length > 0) {
      delete node.path;
      const firstMove = moves.find(m => Array.isArray(m.path) && m.path.length > 0);
      if (firstMove) node.position = [...firstMove.path[0]];
      // 纯 jump 无 path：保留原 node.position（原地），不 delete
    }
    // 无 poseMoves 分支：position / path 一律原样不动（不 delete）

    // —— 3. 继承字段（time / triggers / 镜头字段）原样保留，不做任何改动 ——
    // 此处显式注释继承边界：time、triggers、shotType/anchor/lens/support/relation/rig/rigParams/
    // azimuth/distance/elevation/azimuthEnd/distanceEnd/elevationEnd/view/over/subject 全部保留。

    // —— 4. 缩略图数据（功能2 用）：调用方给了就落节点字段，本函数不负责渲染 ——
    // 【第60轮】无条件写（不再 if 守卫）：poseDef 不带缩略图时清掉上次替换的旧 dataURL，
    // 与上方 poseKeyframes = keyframes 的覆盖写同风格 —— pose 节点的 preview 只反映本次替换。
    node.previewStart = poseDef.previewStart;
    node.previewEnd = poseDef.previewEnd;

    return node;
  }

  /** 当前是否有任一动作节点被选中（供 UI 判断「＋视角」按钮可用性） */
  getSelectedActionNode(nodeId) {
    // 排除自由镜头：函数名与上方注释双重承诺「动作节点」，属语义契约。
    // 返回自由镜头会把 selectNode → autoAttachCamera 全链路带偏（见 autoAttachCamera 处的排除）。
    if (!nodeId) return null;
    const node = this.findNode(nodeId);
    if (this._isFreeCamNode(node)) return null;
    return node || null;
  }

  /**
   * 自动挂载镜头：点动作即挂载，无需再点「附加视角」按钮。
   * 第79轮：镜头字段铺平到动作节点，直接读写动作节点的 shotType/anchor/lens/... 字段，
   * 不再创建独立镜头对象。同一动作重复设置景别 = 原地覆盖字段（单镜头语义）。
   * @param {string} nodeId - 目标动作节点 id
   * @param {object} camDef - 镜头参数（shotType/anchor/lens/support/relation 等）
   * @returns {object|null} 动作节点
   */
  autoAttachCamera(nodeId, camDef = {}) {
    const act = this.findNode(nodeId);
    if (!act) return null;
    // 排除自由镜头：本函数语义是「把镜头**挂载到动作**」（见 :972注释与第79轮设计），
    // 自由镜头不需要挂载——它本身就是镜头。若不排除：
    //   ① :998 nodeCharacterId(nodeId)||'A' 对自由镜头取不到角色 ⇒ charId 兜底成 'A'
    //   ② :1023 act.subject = charId 会**覆盖自由镜头真实的主体**；
    //   ③ :1017 _clearCamFields(act) 分支抹掉它的 17 个镜头字段；
    //   ④ :1034 给自由镜头建 _camOriginalParams 快照占位。
    // ★ 判据仍用 _isFreeCamNode（身份），**不用**「不属于任何 track」：
    //   findNode 已在上一行把bogus id 挡掉（返回 null 早退），所以「不属于任何 track」
    //   在本函数内是恒真条件，写出来等于没写；而它与 _isFreeCamNode 的唯一差异
    //   （id 双命中）在本函数里两者都放行 ⇒ 两种写法实际等价，身份判据更可读。
    if (this._isFreeCamNode(act)) return null;
    const charId = this.nodeCharacterId(nodeId) || 'A';
    const shotType = camDef.shotType || null;
    // 「空景别」= 不插入镜头，代表原生播放的基础形态（不施加任何取景）。
    // 选中「空」后点动作，应清除该动作的镜头字段，回到无景别状态；而不是生成镜头。
    // 但保留「解锁摆位落盘」的机位参数（azimuth/distance/elevation），那是定人物挪相机的成果。
    if (!shotType) {
      const hasPose = act.azimuth != null || act.distance != null || act.elevation != null ||
        act.azimuthEnd != null || act.distanceEnd != null || act.elevationEnd != null;
      if (hasPose) {
        // 摆位成果保留，仅清景别语义字段
        delete act.shotType;
        delete act.anchor;
        delete act.anchorEnd;   // 第104轮 W2：清景别时终点锚点同清
        delete act.lens;
        delete act.support;
        delete act.relation;
        delete act.view;
        delete act.over;
      } else {
        // 无摆位成果：清空动作上的全部镜头字段（回到原生播放）
        this._clearCamFields(act);
      }
      return act;
    }
    // 第79轮：镜头字段铺平到动作节点——直接写动作节点的字段，不再创建独立镜头对象。
    act.shotType = shotType;
    act.subject = charId;
    if (camDef.anchor !== undefined) act.anchor = camDef.anchor;
    // 第104轮 W2：同镜滑动终点（显式 undefined 不写；null 由调用方清空语义处理）。
    if (camDef.anchorEnd !== undefined) act.anchorEnd = camDef.anchorEnd;
    if (camDef.lens !== undefined) act.lens = camDef.lens;
    if (camDef.support !== undefined) act.support = camDef.support;
    if (camDef.relation !== undefined) act.relation = camDef.relation;
    // 第100轮：rig（函数镜头 id）。显式 undefined 不写（保持稀疏），
    // 传入 null 则视为「显式清空」——与其它字段的 undefined 语义区分。
    if (camDef.rig !== undefined) act.rig = camDef.rig;
    // 动作颗粒级原始快照：动作首次获得镜头字段时快照一次基线（第63轮语义保留）
    if (!this._camOriginalParams[nodeId]) {
      this._camOriginalParams[nodeId] = this._snapshotCamFields(act);
    }
    return act;
  }

  /**
   * 确保某动作节点承载镜头字段（供建模参数 anchor/lens/support/relation 写入）。
   * 第79轮：镜头字段已铺平，动作节点天然承载这些字段，此方法仅需返回动作节点本身。
   * @param {string} nodeId - 动作节点 id
   * @returns {object|null} 动作节点
   */
  ensureCameraForNode(nodeId) {
    return this.findNode(nodeId);
  }

  /**
   * 设置动作节点的镜头字段（**唯一通用写入口**）。第 F04 轮起带字段护栏。
   *
   * 改前是裸的 `act[key] = value` —— 任意 key 都「写成功」。CLI 批量下发指令时：
   *   · 拼错字段名（distanc）⇒ 静默成功、什么都不发生，用户不知道错了
   *   · 写 id⇒ 旧 id 立即失效、6 处引用悬空，但不报错
   *   · 写 triggers ⇒ 静默无效（播放只读 dependencies）
   * 改后：表 A 拒写、表 B 警告、表 C 白名单外拒写 + 编辑距离 1 的近似提示。
   * 门禁判定见 cam-param-guard.js（纯函数，可单测）。
   *
   * @param {string} nodeId - 动作节点 id
   * @param {string} key - 参数名
   * @param {string|null} value - 参数值；null / '' / undefined 表示清除该字段
   * @returns {object|null} 动作节点；**被拒绝时返回 null**（与「节点不存在」不可区分，
   *   原因一律走 console.warn，CLI 侧应抓取控制台或改用 checkCamParamKey 预判）
   */
  setCameraParam(nodeId, key, value) {
    const act = this.findNode(nodeId);
    if (!act) return null;
    // —— 第F04 轮：字段护栏（在读写 act 之前，不满足即返回 null，绝不落任何副作用）——
    const verdict = checkCamParamForNode(key, act, { movement: isMovementType(act.type) || act.isMovement === true });   // 【第274轮·F04c】第三参 = 分类上下文（movement 决定终点机位三键死活：walk/run 等移动类活、pose 等定点死）；有效类型由护栏按 node.type 自证（相机类型取其 type、动作节点恒 cut）；省略第三参 = 旧行为（仅 rig 表 D）
    if (!verdict.ok) {
      console.warn(`[CutPlayer] setCameraParam 拒绝写入节点「${nodeId}」：${verdict.reason}`);
      return null;
    }
    if (verdict.warning) {
      console.warn(`[CutPlayer] setCameraParam 警告：写入节点「${nodeId}」的字段「${key}」—— ${verdict.warning}`);
    }
    // delete 分支同样受护栏约束：白名单外的 key 不许「删」——
    // 删一个不存在的 key 本身无害，但放行它会让 CLI 误以为该字段受支持（且打不开护栏的诊断口径）。
    if (value === null || value === '' || value === undefined) {
      delete act[key];
    } else {
      // 【P15·互斥告警】launchAz 族与 azimuth 族同节点并存时，buildMacro 必以 launchAz 折算
      //   覆盖 azimuth（cut-player.js:1632-1634 / 1636-1638）。此处「写入一方 ⇒ 检测另一方
      //   是否已有非空值」给 CLI 明确提示；但**不拒绝、不自动互清**——折算本身是对的，缺的只是提示。
      //   判据用 !== undefined && !== null（0 是合法角度，不能 truthy 吞掉），与 buildMacro 同款。
      const mutexPartner = CAM_MUTEX_PAIRS[key];
      if (mutexPartner && act[mutexPartner] !== undefined && act[mutexPartner] !== null) {
        const isWinner = CAM_MUTEX_WINNERS.has(key);
        console.warn(`[CutPlayer] setCameraParam 互斥告警：写入节点「${nodeId}」的「${key}」时，`
          + `「${mutexPartner}」已有值 ${JSON.stringify(act[mutexPartner])}。`
          + (isWinner
            ? `buildMacro 会用 ${key} 折算覆盖 ${mutexPartner}（${mutexPartner} 将被忽略）。`
            : `buildMacro 会用已有的 ${mutexPartner} 折算覆盖本次写入的 ${key}（本次写入可能无效）。`));
      }
      // 【T7·P21】type 翻转级联纠正。category 是 UI 实时读的派生量（配色 cat- class 直接读
      //   node.category，buildMacro 导出方向不碰 category、只有 importMacroLanguage:2129 才重算），
      //   path 是移动动作必需字段（buildMacro:1702 只在 isMovementType 时序列化 path）。
      //   仅警告不纠正时，「定点→移动」会造出无 path 的无效移动节点、「移动→定点」残留孤儿 path
      //   且定点缺发生点 position。故此处跨越 isMovementType 边界时同步纠正三者。
      //   公式与 importMacroLanguage:2129、path 兜底与 replaceNodeWithMovement:970-979 保持同款。
      if (key === 'type' && value !== act.type && !this._isFreeCamNode(act)) {
        const wasMove = isMovementType(act.type);
        const isMove = isMovementType(value);
        // 第67轮·L45实测：category 派生提为无条件。原写法在 wasMove!==isMove 分支内，
        //   weapon_attack→weapon_defense（或 weapon→standard）不跨 movement 边界 ⇒
        //   category 残留旧态势（实测 setCameraParam('type','parry_kick') 后仍 weapon_attack，
        //   UI 配色按攻显示守动作）。category 是 UI 配色直接读的派生量（_categoryOf 单一源），
        //   任何 type 翻转都必须重算；path/position 的补齐与清理仍只对 movement 边界有意义。
        act.category = isMove ? 'movement'
          : value === 'pose' ? 'pose'
          : (_categoryOf(value) !== 'standard' ? _categoryOf(value)
            : (act.intensity > 1 ? 'exaggerated' : 'standard'));
        if (wasMove !== isMove) {
          if (isMove) {
            // 定点→移动：补退化 path（缺 path 的移动动作播放期无效）
            if (!(Array.isArray(act.path) && act.path.length >= 2)) {
              const y = this.surfaceY !== undefined ? this.surfaceY : 0;
              let anchor = act.position;
              if (!anchor) anchor = this.resolveNodePosition(act.id);
              const trk = this.tracks.find(t => t.nodes.some(n => n.id === act.id));
              const [ax, , az] = anchor || (trk ? trk.position : [0, y, 0]);
              act.path = [[ax, y, az], [ax, y, az]];
            }
            delete act.position;   // 移动动作用 path，不再需要独立 position
          } else {
            // 移动→定点：清理残留 path（孤儿），补发生点 position
            delete act.path;
            if (act.position === undefined || act.position === null) {
              const resolved = this.resolveNodePosition(act.id);
              if (resolved) act.position = [...resolved];
            }
          }
        }
      }
      // 【T8·枚举归一化】写入口把 shotType/lens/rig 的中文名/大写/近义词归一化成正式键；
      //   识别失败（如 lens='广角' 之外的非法词 / shotType='广角' 这类跨字段词）则拒绝写入，
      //   绝不静默回落——静默回落是消费端兜底（resolveShotKey→MEDIUM / resolveLensFov→55° /
      //   rigTrajectoryV2→原地不动），不是 CLI 写入该有的行为。
      if (key === 'shotType' || key === 'lens' || key === 'rig' || key === 'support' || key === 'relation' || key === 'anchor' || key === 'anchorEnd') {   // 第104轮 W2：anchorEnd 走同一枚举归一/非法拒绝。★ B5-D3（第246轮）：补后三键——normalizeCamEnumValue 的 support/relation/anchor 分支（:255-259）早已存在，但本条件只列 3 键 ⇒ 那三键的中文归一与非法值拒绝**从未接线**（support='tripod' 被原样存进节点，执行层随后落 default 空实现）。加三键安全：null/''/undefined 早在 :1439 走 delete 分支；合法值经 resolveSemanticField 原样返回；中文别名（手持→handheld）反而从"存中文"变"存正式键"。
        const canon = normalizeCamEnumValue(key, value);
        if (canon == null) {
          console.warn(`[CutPlayer] setCameraParam 拒绝写入节点「${nodeId}」的「${key}」：`
            + `值「${JSON.stringify(value)}」不是合法枚举，已拒绝（不静默回落）。`
            + (key === 'shotType'
              ? '提示：「广角」属 lens 焦段语义（请写 lens=广角）；景别请用中文（远景/中景/特写…）或小写/大写英文别名。'
              : ''));
          return null;
        }
        value = canon;
      }
      act[key] = value;
      // ★ Wave6·修复：单人配方出片断链——recipe 落位时把静态 cut 副本转成 follow/orbit 机位。
      //   背景：HTML「按配方出片」循环恒调 createCopy 建 cut 节点，再逐键 setCameraParam；
      //   它从不读 spec.movement，导致 steadicam_follow（follow）/ hero_orbit_360（orbit）
      //   产出的副本 type 永远停在 cut——相机既不跟随也不环绕。
      //   此处在 recipe 落位（循环里最后一个 setCameraParam）时拦截：subject/time/duration
      //   已在前面写好，此时改 type + 补 follow/orbit 专属字段，与 copySpecToMacroLine
      //   序列化出的宏行字段一一对应。双人配方（movement=null）recipe 不是这两个 id ⇒ 逐字不变。
      if (key === 'recipe' && act.type === 'cut') {
        if (value === 'steadicam_follow') {
          // follow 事件：target=被跟角色 id（=subject），duration 已落位。
          act.type = 'follow';
          act.target = act.subject || null;
        } else if (value === 'hero_orbit_360') {
          // orbit 事件：圆心=主角在 orbit 起点的世界 X/Z，半径8/高2/一圈（与配方 lane 声明一致）。
          //   Y=1.0 与 combo-presets.mjs:421 copySpecToMacroLine 的 center 口径一致（躯干中心）。
          act.type = 'orbit';
          act.radius = 8;
          act.height = 2;
          act.revolutions = 1;
          let cx = 0, cz = 0;
          if (act.subject) {
            const tr = this.tracks.find(t => t.id === act.subject);
            if (tr) {
              const p = (typeof this._trackPosAt === 'function')
                ? this._trackPosAt(tr, act.time) : null;
              if (p) { cx = p[0]; cz = p[2]; }
              else { cx = tr.position[0]; cz = tr.position[2]; }
            }
          }
          act.center = [cx, 1.0, cz];
        }
      }
    }
    // 【第25轮】动作颗粒级基线补快照：本节点首次获得镜头字段时快照一次基线（第63轮语义
    // 在 setCameraParam 路径的补线）。此前基线只在挂载镜头路径快照（:2159，attachCameraNode）——
    // 纯「解锁拖拽→重新锁定」落盘的动作（未经镜头面板挂载）永远没有基线，建模卡「↩恢复」恒 disabled。
    // 快照时点 = 首次写入镜头字段那一刻，与「首次挂载时的基线」语义对齐。
    if (!this._camOriginalParams[nodeId]) {
      this._camOriginalParams[nodeId] = this._snapshotCamFields(act);
    }
    return act;
  }

  // ============================================================
  // 跨角色依赖边（汇流程图的"触发"连线）—— 底层模型
  // ============================================================

  /** 查找节点（跨所有泳道 + 自由镜头轨） */
  findNode(nodeId) {
    if (!nodeId) return null;
    for (const track of this.tracks) {
      const n = track.nodes.find(n => n.id === nodeId);
      if (n) return n;
    }
    // P0：补扫自由镜头轨。cameraTrack.nodes 是与 tracks[].nodes **物理互斥**的独立数组
    //（落盘点仅 :1245 与 :2173 两处 push 进 cameraTrack，无任何代码把节点在两者间搬运），
    // 不扫它 ⇒ setCameraParam 等镜头 API 对自由镜头恒返回 null（CLI 写自由镜头恒失败）。
    // 遍历顺序刻意保持「先 tracks 后 cameraTrack」：id 双命中时仍返回动作节点，
    // 行为与扩扫前逐位一致（失效方向安全）。
    if (this.cameraTrack) {
      const cam = this.cameraTrack.nodes.find(n => n.id === nodeId);
      if (cam) return cam;
    }
    return null;
  }

  /**
   * 判据：这个**节点对象**是否就是自由镜头轨（cameraTrack.nodes）里的那个节点。
   *
   * ★ 为什么不用 `id` 前缀（`id.startsWith('c')`）：宏文本可击穿前缀判据——
   *   `js/macro-system.js:397` 的 `nid=([\w-]+)` 允许把**动作节点** 的 id 写成
   *   `c` 开头（`js/cut-player.js:2046` 的 `oldId ||` 原样沿用），前缀判据会误拒
   *   合法动作节点 ⇒ setNodePosition 静默 return false ⇒ 小地图拖点「没反应」且无日志。
   *
   * ★ 为什么不用 `cameraTrack.nodes.some(n => n.id === nodeId)`（按 id 查身份）：
   *   它在「动作节点与自由镜头节点 id 双命中」时会返回 true，而此时 findNode 因
   *   「先 tracks 后 cameraTrack」的顺序**返回的是动作节点** ⇒ 误拒一个合法动作节点。
   *   这与前缀判据是同一类失效方向（用户可见功能静默损坏），只是概率极低。
   *   本函数按**对象身份**判定，双命中时返回 false ⇒ 行为与扩扫前逐位一致。
   *
   * 参数用 findNode 的返回值（节点对象）而非 id，使判据与 findNode 的遍历顺序**天然自洽**：
   * 只要 findNode 交给调用方的节点是动作节点，本判据就一定放行。
   */
  _isFreeCamNode(node) {
    return !!node && !!this.cameraTrack && this.cameraTrack.nodes.includes(node);
  }

  /** 查找节点所属角色 id */
  nodeCharacterId(nodeId) {
    for (const track of this.tracks) {
      if (track.nodes.some(n => n.id === nodeId)) return track.id;
    }
    return null;
  }

  /**
   * 添加依赖边：from 节点触发 on 事件后，延迟 delay 秒激活 to 节点。
   * 同一对 from→to 只保留一条（后加覆盖），避免重复边。
   */
  addDependency(fromNodeId, toNodeId, on = 'onComplete', delay = 0) {
    if (fromNodeId === toNodeId) return null;
    // 去重：同 from+to 覆盖
    const existing = this.dependencies.find(d => d.from === fromNodeId && d.to === toNodeId);
    if (existing) {
      existing.on = on; existing.delay = delay;
      return existing;
    }
    const dep = {
      id: 'dep' + Date.now() + Math.random().toString(36).slice(2, 6),
      from: fromNodeId, to: toNodeId, on, delay,
    };
    this.dependencies.push(dep);
    // 同时在 from 节点的 triggers 上记录（保持节点自身可自描述）
    const fromNode = this.findNode(fromNodeId);
    if (fromNode) {
      fromNode.triggers = fromNode.triggers || [];
      fromNode.triggers.push({ to: toNodeId, on, delay });
    }
    return dep;
  }

  removeDependency(depId) {
    const idx = this.dependencies.findIndex(d => d.id === depId);
    if (idx >= 0) {
      const dep = this.dependencies[idx];
      // 同步清理 from 节点上的 triggers 记录
      const fromNode = this.findNode(dep.from);
      if (fromNode && fromNode.triggers) {
        fromNode.triggers = fromNode.triggers.filter(t => t.to !== dep.to || t.on !== dep.on);
      }
      this.dependencies.splice(idx, 1);
      return true;
    }
    return false;
  }

  /** 更新依赖边的触发类型/延迟，并同步 from 节点的 triggers 记录 */
  updateDependency(depId, { on, delay }) {
    const dep = this.dependencies.find(d => d.id === depId);
    if (!dep) return false;
    const fromNode = this.findNode(dep.from);
    // 先清掉旧的 triggers 记录（按 to 匹配）
    if (fromNode && fromNode.triggers) {
      fromNode.triggers = fromNode.triggers.filter(t => t.to !== dep.to);
    }
    // 更新依赖边
    if (on !== undefined) dep.on = on;
    if (delay !== undefined) dep.delay = delay;
    // 回写新的 triggers
    if (fromNode) {
      fromNode.triggers = fromNode.triggers || [];
      fromNode.triggers.push({ to: dep.to, on: dep.on, delay: dep.delay });
    }
    return true;
  }

  /** 移除所有指向/来自某节点的依赖边（删除节点时调用） */
  _removeDependenciesOf(nodeId) {
    this.dependencies = this.dependencies.filter(d => d.from !== nodeId && d.to !== nodeId);
    for (const track of this.tracks) {
      for (const n of track.nodes) {
        if (n.triggers) n.triggers = n.triggers.filter(t => t.to !== nodeId);
      }
    }
  }

  // ============================================================
  // 镜头轨操作（镜头节点 = 宏语言 [镜头] 段落的可视化）
  // ============================================================

  /**
   * 添加镜头节点。type ∈ { cut, move, orbit, follow, shot }
   * 第79轮：本方法只创建「自由镜头」（无 attachTo 的独立时间事件：汇流/运镜/镜头运动/硬切）。
   * 「挂载镜头」（attachTo 有值）已改为铺平到动作节点字段（见 autoAttachCamera），
   * 不再创建独立镜头对象——避免在第三个轴上长出多余的镜头卡片。
   * 参数与 macro-system.js parseCameraLine 产出的 cam 对象字段一致，
   * 因此能无损序列化为宏语言 [镜头] 段落，再经 macroToTimeline 生成 camera_* 事件。
   */
  addCameraNode(camDef, time = 0) {
    // 第79轮：若带 attachTo，说明是「挂载镜头」→ 归位到动作节点字段，而非独立对象。
    if (camDef.attachTo) {
      const act = this.findNode(camDef.attachTo);
      if (act) {
        this._applyCamFieldsToNode(act, camDef);
        if (!this._camOriginalParams[camDef.attachTo]) {
          this._camOriginalParams[camDef.attachTo] = this._snapshotCamFields(act);
        }
      }
      return act;
    }
    // 尾帧约束：自由镜头的结束时间（time+duration）不得越过尾帧。
    if (this.tailDuration != null && this.tailDuration > 0) {
      const endTime = time + camDefaultDuration(camDef);
      if (endTime > this.tailDuration + 1e-6) {
        console.warn(`[CutPlayer] 尾帧约束：镜头「${camDef.type}」结束于 ${endTime.toFixed(1)}s，越过尾帧 ${this.tailDuration.toFixed(1)}s，已拒绝插入`);
        return null;
      }
    }
    const node = {
      id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6),
      type: camDef.type || 'cut',
      time,
      duration: camDefaultDuration(camDef),
      label: camDef.label || camDef.type,
    };
    // 电影取景语义（shot/cut）
    if (camDef.shotType) node.shotType = camDef.shotType;
    if (camDef.subject) node.subject = camDef.subject;
    if (camDef.over) node.over = camDef.over;
    if (camDef.azimuth !== undefined && camDef.azimuth !== null) node.azimuth = camDef.azimuth;
    if (camDef.distance !== undefined && camDef.distance !== null) node.distance = camDef.distance;
    if (camDef.elevation !== undefined && camDef.elevation !== null) node.elevation = camDef.elevation;
    // 第94轮：终点机位三值（移动动作首尾双机位）
    if (camDef.azimuthEnd !== undefined && camDef.azimuthEnd !== null) node.azimuthEnd = camDef.azimuthEnd;
    if (camDef.distanceEnd !== undefined && camDef.distanceEnd !== null) node.distanceEnd = camDef.distanceEnd;
    if (camDef.elevationEnd !== undefined && camDef.elevationEnd !== null) node.elevationEnd = camDef.elevationEnd;
    // 【第133轮】发射角（相对人物朝向），与 azimuth 绝对角语义并列。
    if (camDef.launchAz !== undefined && camDef.launchAz !== null) node.launchAz = camDef.launchAz;
    if (camDef.launchAzEnd !== undefined && camDef.launchAzEnd !== null) node.launchAzEnd = camDef.launchAzEnd;
    if (camDef.view) node.view = camDef.view;
    // 镜头锚点（bodyPart）：full/upper/lower/head/neck/shoulder/left_hand/right_hand/...
    if (camDef.anchor) node.anchor = camDef.anchor;
    // 第104轮 W2：同镜滑动终点（仅 cut/shot 消费；守卫表 E 已登记为相机族活字段）。
    if (camDef.anchorEnd) node.anchorEnd = camDef.anchorEnd;
    // 增补镜头维度：焦段 lens / 器械 support / 主体关系 relation
    if (camDef.lens) node.lens = camDef.lens;
    if (camDef.support) node.support = camDef.support;
    if (camDef.relation) node.relation = camDef.relation;
    // 汇流镜头（group/converge）：参与主体 + 汇流半径（统一用 radius 字段，见 macro-system.js）
    if (camDef.group) node.group = camDef.group;
    if (camDef.subjects) node.subjects = camDef.subjects;
    if (camDef.radius !== undefined) node.radius = camDef.radius;
    if (camDef.heightBias !== undefined) node.heightBias = camDef.heightBias;
    // 运镜动作（rig）：仅存 rig id，执行器由 cinematic.js 按 rig id 分发（无需 method 字段）
    if (camDef.rig) node.rig = camDef.rig; stripDeadCameraKeys(node, { movement: isMovementType(node.type) || node.isMovement === true });   // 【第274轮·F04c】schema 入口也过表 E 全矩阵（第248轮只摘 rig 表 D 八键）：自由相机无 movement ⇒ 终点机位三键/easing/他族几何量等死字段一律不落节点
    // 【第107轮·遗留一】运镜幅度覆盖参数（UI 幅度滑杆写入）。
    //   消费者两处：cinematic.js 的 rigPath（主画面）、cut-player 的 computeTrajectoryPoints（小地图）。
    //   两者必须读**同一个** node.rigParams，否则「画的 ≠ 播的」= 假支持。
    //   仅在 UI 拖离默认值时才写（见 cut-player.html 的落盘逻辑），故绝大多数节点无此字段。
    if (camDef.rigParams) node.rigParams = JSON.parse(JSON.stringify(camDef.rigParams));
    // 坐标参数（move/orbit）
    if (camDef.to) node.to = camDef.to;
    if (camDef.lookAt) node.lookAt = camDef.lookAt;
    if (camDef.center) node.center = camDef.center;
    // 任务09·①②：height/startAngle 是数值字段，0 是合法值（相机贴地 / 环绕默认起始角），
    // 不能用 truthy 判定。同函数 :1206-1208的机位三值已是`!== undefined && !== null` 口径。
    if (camDef.height !== undefined && camDef.height !== null) node.height = camDef.height;
    if (camDef.startAngle !== undefined && camDef.startAngle !== null) node.startAngle = camDef.startAngle;
    if (camDef.target) node.target = camDef.target;
    if (camDef.offset) node.offset = camDef.offset;
    // ——— 第243轮·组合机位：副本归属与轨位（第246轮 B2 → B3 分批施行）———
    // copyOf 指向来源**动作节点** id（tracks[] 内，不是相机轨节点）；
    // lane 0~4，0 与缺省等价（camOrder 用 ?? 0 兜底）。
    // isMovement：B2 时按 D-15 刻意不同批，B3 与 createCopy 生产者同批补入（下方）。
    if (camDef.copyOf) node.copyOf = camDef.copyOf;
    if (camDef.lane !== undefined && camDef.lane !== null) node.lane = Math.min(4, Math.max(0, camDef.lane | 0));   // 【第292轮】lane 越界夹取到 0~4
    // 移动动作标记：仅 true 时落（与 ② buildMacro / ⑤ import 的 `=== true` 口径逐字一致）。
    //   D-15：与 createCopy 生产者同批进 schema，不允许先落无生产者的死分支。
    if (camDef.isMovement === true) node.isMovement = true;
    this.cameraTrack.nodes.push(node);
    this.cameraTrack.nodes.sort(camOrder);
    return node;
  }

  /**
   * 第79轮：从动作节点收录取景字段快照（字段已铺平到动作节点）。
   */
  _snapshotCamFields(node) {
    const snap = {};
    if (node.shotType != null) snap.shotType = node.shotType;
    if (node.anchor != null) snap.anchor = node.anchor;
    // 第104轮 W2：终点锚点进快照（挂载镜头 buildMacro 经此对象写 entry）。
    if (node.anchorEnd != null) snap.anchorEnd = node.anchorEnd;
    if (node.lens != null) snap.lens = node.lens;
    if (node.support != null) snap.support = node.support;
    if (node.relation != null) snap.relation = node.relation;
    // 第100轮：rig 进快照——否则 buildMacro 序列化时函数镜头 id 被丢弃（闸门3 数据链路断点）。
    if (node.rig != null) snap.rig = node.rig;
    if (node.azimuth != null) snap.azimuth = node.azimuth;
    if (node.distance != null) snap.distance = node.distance;
    if (node.elevation != null) snap.elevation = node.elevation;
    // 第94轮：终点机位三值进快照（移动动作首尾双机位）
    if (node.azimuthEnd != null) snap.azimuthEnd = node.azimuthEnd;
    if (node.distanceEnd != null) snap.distanceEnd = node.distanceEnd;
    if (node.elevationEnd != null) snap.elevationEnd = node.elevationEnd;
    // 【第133轮·发射角源头换算】launchAz/launchAzEnd = 相机相对人物朝向的发射相对角。
    //   在数据源头（buildMacro 快照）就把 launchAz 换算成绝对 azimuth。
    //   【第134轮·符号修正】关系是 azimuth = −launchAz − facing：
    //     人物正面 θ_face = 90°−f，机位 θ_cam = az+90°，而 sAng 正方向 = 人物右手侧
    //     ⇒ rel = −(az) − f，两个负号都由「极角参数化方向相反」带来。
    //     f=0 且 L∈{0,180} 时多种写法同值，所以第133轮验证（全用 startFacing:0）没发现。
    //   这样下游所有 consumer（hardCut / orbitalFollow / 小地图 / 建模卡）自动拿到
    //   正确的绝对方位角，无需在下游各处打换算补丁（避免「漏一处即假支持」）。
    //   未设 launchAz 时保持原 azimuth 绝对角语义不变（零回归）。
    const launchStart = resolveLaunchAzimuth(
      node.startFacing != null ? node.startFacing : node.facing,
      node.launchAz != null ? node.launchAz : null);
    if (launchStart != null) snap.azimuth = launchStart;
    const launchEnd = resolveLaunchAzimuth(
      node.endFacing != null ? node.endFacing : node.startFacing,
      node.launchAzEnd != null ? node.launchAzEnd : null);
    if (launchEnd != null) snap.azimuthEnd = launchEnd;
    // 【任务07·P31 修复】发射角**本体**也进快照（此前只写换算后的绝对角，原字段被丢）。
    //   为何必须写本体：node.launchAz 是「相对人物朝向」的语义源，node.azimuth 只是它的
    //   **派生缓存**（= resolveLaunchAzimuth(facing, launchAz)）。存盘只存派生值 ⇒ 重载后
    //   launchAz 消失、只剩一个绝对角 ⇒ 用户回到「绝对方位角」模式，主体再转身时机位不再跟随，
    //   观感上就是「发射角重载后彻底消失」。
    //   写本体后二者**自洽而非冲突**：下次 buildMacro 会用同一个 resolveLaunchAzimuth 重算，
    //   写回同一个 azimuth（幂等）。launchAz 是唯一语义源，azimuth 是它的缓存；
    //   launchAz 缺省时（resolveLaunchAzimuth 返 null）才回退读显式 azimuth。
    //   缺省不写，保持字段稀疏。
    if (node.launchAz != null) snap.launchAz = node.launchAz;
    if (node.launchAzEnd != null) snap.launchAzEnd = node.launchAzEnd;
    if (node.view != null) snap.view = node.view;
    if (node.over != null) snap.over = node.over;
    // 【第113轮·修复】rigParams 进快照——否则 buildMacro 序列化时运镜幅度覆盖参数被丢弃，
    //   执行层/小地图/右侧三方读到 undefined ⇒ 用户拖了幅度滑杆却「画的≠播的」= 假支持。
    //   与 addCameraNode 的 rigParams 落盘字段保持对称（第107轮「全链路透传」漏了此处）。
    if (node.rigParams != null) snap.rigParams = node.rigParams;
    // ★ 第51轮·构图两量进快照。不进快照的后果与 rigParams 那次完全相同：
    //   buildMacro 只搬快照里的键，快照漏一个键 ⇒ 该字段存盘即丢、重载即消失。
    if (node.framex != null) snap.framex = node.framex;
    if (node.fov != null) snap.fov = node.fov;
    return snap;
  }

  /**
   * 恢复某动作的镜头字段到「原始快照」（第63轮语义保留）。
   * 第79轮：直接读写动作节点字段，不再经过独立镜头对象。
   * @param {string} nodeId - 动作节点 id
   * @returns {object|null} 动作节点（无则 null）
   */
  restoreCameraOriginal(nodeId) {
    const act = this.findNode(nodeId);
    if (!act) return null;
    // 排除自由镜头（本组排除中**破坏性最强**的一处）：下一行 _clearCamFields(act)
    // 无条件删 17 个镜头键，而它们正是自由镜头的主字段；自由镜头通常没有
    // _camOriginalParams 条目 ⇒ snap 为 {} ⇒ 无回填 ⇒ 净删除，镜头字段全丢。
    // UI 有两条可达路径：cut-player.html 的 restoreShotBtn 与建模卡恢复按钮（均传 selectedNodeId）。
    if (this._isFreeCamNode(act)) return null;
    const snap = this._camOriginalParams[nodeId] || {};
    this._clearCamFields(act);
    for (const [k, v] of Object.entries(snap)) {
      if (v != null) act[k] = v;
    }
    return act;
  }

  /**
   * 查询某动作是否存在「可恢复的原始快照」（用于 UI 决定恢复按钮是否可用）。
   * @param {string} nodeId - 动作节点 id
   * @returns {boolean}
   */
  hasCameraOriginal(nodeId) {
    return !!this._camOriginalParams[nodeId];
  }

  /**
   * 第79轮：把镜头字段（取景语义 + 机位参数）从 camDef 铺平写到动作节点上。
   * 字段清单与 addCameraNode 支持的取景字段一致，保证宏语言往返无损。
   */
  _applyCamFieldsToNode(node, camDef) {
    if (!camDef) return node;
    if (camDef.shotType !== undefined && camDef.shotType !== null) node.shotType = camDef.shotType;
    if (camDef.subject !== undefined && camDef.subject !== null) node.subject = camDef.subject;
    if (camDef.over !== undefined && camDef.over !== null) node.over = camDef.over;
    if (camDef.azimuth !== undefined && camDef.azimuth !== null) node.azimuth = camDef.azimuth;
    if (camDef.distance !== undefined && camDef.distance !== null) node.distance = camDef.distance;
    if (camDef.elevation !== undefined && camDef.elevation !== null) node.elevation = camDef.elevation;
    // ★ 第51轮·构图两量（缺省不写，保持字段稀疏；0 是合法偏心量，不能按真值吞）
    if (camDef.framex !== undefined && camDef.framex !== null) node.framex = camDef.framex;
    if (camDef.fov !== undefined && camDef.fov !== null) node.fov = camDef.fov;
    // 第94轮：移动动作首尾双机位——终点机位字段（azimuthEnd/distanceEnd/elevationEnd）。
    // 机位三值首尾分离，其余镜头字段（shotType/anchor/lens/support/relation/view/over）首尾共享。
    if (camDef.azimuthEnd !== undefined && camDef.azimuthEnd !== null) node.azimuthEnd = camDef.azimuthEnd;
    if (camDef.distanceEnd !== undefined && camDef.distanceEnd !== null) node.distanceEnd = camDef.distanceEnd;
    if (camDef.elevationEnd !== undefined && camDef.elevationEnd !== null) node.elevationEnd = camDef.elevationEnd;
    // 【第133轮】发射角（相机相对人物朝向的发射相对角），与 azimuth 的绝对角语义并列。
    //   launchAz 有值时优先于 azimuth 生效（第134轮修正：azimuth = −launchAz − facing）。
    if (camDef.launchAz !== undefined && camDef.launchAz !== null) node.launchAz = camDef.launchAz;
    if (camDef.launchAzEnd !== undefined && camDef.launchAzEnd !== null) node.launchAzEnd = camDef.launchAzEnd;
    if (camDef.view !== undefined && camDef.view !== null) node.view = camDef.view;
    if (camDef.anchor !== undefined && camDef.anchor !== null) node.anchor = camDef.anchor;
    // 第104轮 W2：终点锚点同口径铺平（null=显式清空）。
    if (camDef.anchorEnd !== undefined && camDef.anchorEnd !== null) node.anchorEnd = camDef.anchorEnd;
    if (camDef.lens !== undefined && camDef.lens !== null) node.lens = camDef.lens;
    if (camDef.support !== undefined && camDef.support !== null) node.support = camDef.support;
    if (camDef.relation !== undefined && camDef.relation !== null) node.relation = camDef.relation;
    // 第100轮：rig（函数镜头 id）——闸门3 的数据入口。缺省不写（保持字段稀疏）。
    if (camDef.rig !== undefined && camDef.rig !== null) node.rig = camDef.rig;
    // 【第113轮·修复】rigParams（运镜幅度覆盖）——与 addCameraNode（自由镜头）字段清单对齐。
    //   此前 _applyCamFieldsToNode 漏铺平 rigParams，导致「挂载镜头带 rig + 幅度参数」时
    //   幅度被静默丢弃。与 rig 同理：缺省不写，保持字段稀疏。
    if (camDef.rigParams !== undefined && camDef.rigParams !== null) node.rigParams = JSON.parse(JSON.stringify(camDef.rigParams));
    // 【第274轮·F04c】挂载路径净化：动作节点上的死写镜头字段不落节点。
    //   有效类型恒 'cut'（buildMacro:1957 挂载 entry 的 type 恒为 'cut'）；movement 决定
    //   终点机位三键死活——walk/run/fly/leap/slide 的挂载镜头终态机位是活字段
    //   （cinematic.js:1827/1971 orbitalFollow 消费），pose 等定点动作恒死（F04c 原型实例）。
    //   挂载专属死写（copyOf/lane/isMovement：buildMacro 挂载 entry 不搬、且 isMovement 按
    //   isMovementType 重算覆盖）也在此一并摘除。
    stripDeadCameraKeys(node, { movement: isMovementType(node.type) || node.isMovement === true });
    return node;
  }

  /**
   * 第79轮：清空动作节点上的全部镜头字段（取景语义 + 机位参数）。
   */
  _clearCamFields(node) {
    // 第100轮：补 rig，与 _applyCamFieldsToNode 的写入字段保持对称。
    // 第113轮：补 rigParams，与 _applyCamFieldsToNode / _snapshotCamFields 保持对称。
    // 第51轮：补 framex/fov（构图两量），三处字段清单必须同集，否则清理后残留。
    for (const k of ['shotType', 'anchor', 'anchorEnd', 'lens', 'support', 'relation', 'rig', 'rigParams', 'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd', 'launchAz', 'launchAzEnd', 'view', 'over', 'framex', 'fov']) {
      delete node[k];
    }
    return node;
  }

  removeCameraNode(nodeId) {
    const idx = this.cameraTrack.nodes.findIndex(n => n.id === nodeId);
    if (idx >= 0) { this.cameraTrack.nodes.splice(idx, 1); return true; }
    return false;
  }

  /** 添加字幕 */
  addSubtitle(time, speaker, text, duration = 2) {
    // 尾帧约束：字幕结束时间不得越过尾帧。
    if (this.tailDuration != null && this.tailDuration > 0) {
      const endTime = time + duration;
      if (endTime > this.tailDuration + 1e-6) {
        console.warn(`[CutPlayer] 尾帧约束：字幕结束于 ${endTime.toFixed(1)}s，越过尾帧 ${this.tailDuration.toFixed(1)}s，已拒绝插入`);
        return null;
      }
    }
    const sub = {
      id: 's' + Date.now() + Math.random().toString(36).slice(2, 6),
      time, speaker, text, duration,
    };
    this.subtitles.push(sub);
    this.subtitles.sort((a, b) => a.time - b.time);
    return sub;
  }

  removeSubtitle(subId) {
    const idx = this.subtitles.findIndex(s => s.id === subId);
    if (idx >= 0) { this.subtitles.splice(idx, 1); return true; }
    return false;
  }

  /** W8-8d：记忆某个 converge 作用域下的 SRT 原始说话人映射。 */
  setW8SpeakerMapping(rawSpeaker, role, convergeId = '*') {
    this.w8SpeakerMaps = rememberSpeakerMapping(this.w8SpeakerMaps, rawSpeaker, role, convergeId);
    return this.w8SpeakerMaps;
  }

  /** W8-8d：只解析和预览 SRT，不写入字幕；供 UI 先收集未知说话人映射。 */
  previewSrtText(text, options = {}) {
    const speakerMap = options.speakerMap || this.w8SpeakerMaps;
    const knownSpeakers = new Set([
      ...Object.keys(speakerMap.global || {}),
      ...Object.values(speakerMap.byConvergence || {}).flatMap(m => Object.keys(m || {})),
      ...(this.tracks || []).map(track => track.id).filter(Boolean),
      ...(options.knownSpeakers || []),
    ]);
    const parsed = parseSrt(text, { knownSpeakers: Array.from(knownSpeakers), preserveUnknownPrefix: true });
    const plan = planCueImport([], parsed.cues, {
      speakerMap,
      convergeId: options.convergeId || '*',
    });
    return {
      ...parsed,
      speakerCandidates: plan.speakerCandidates,
      warnings: [...(parsed.warnings || []), ...plan.warnings],
    };
  }

  /** W8-8d：导入 SRT 文本；同 cueId/指纹重复导入为更新，不产生重复字幕。 */
  importSrtText(text, options = {}) {
    const parsed = parseSrt(text, {
      knownSpeakers: options.knownSpeakers,
      preserveUnknownPrefix: options.preserveUnknownPrefix !== false,
    });
    const result = this.importSubtitleCues(parsed.cues, options);
    return {
      ...result,
      parseErrors: parsed.errors,
      parseWarnings: parsed.warnings,
    };
  }

  /** W8-8d：把已解析 cue 幂等写入 player.subtitles。 */
  importSubtitleCues(cues, options = {}) {
    if (options.speakerMap && options.rememberSpeakerMap === true) {
      this.w8SpeakerMaps = normalizeSpeakerMap(options.speakerMap);
    }
    const speakerMap = options.speakerMap || this.w8SpeakerMaps;
    const convergeId = options.convergeId || '*';
    const plan = planCueImport(this.subtitles, cues, { speakerMap, convergeId });
    const rejected = [];
    let added = 0;
    let updated = 0;

    for (const operation of plan.operations) {
      const data = operation.incoming;
      const endTime = data.time + data.duration;
      if (this.tailDuration != null && this.tailDuration > 0 && endTime > this.tailDuration + 1e-6) {
        rejected.push({ cueId: data.cueId, time: data.time, endTime, reason: 'beyond-tail-duration' });
        continue;
      }

      if (operation.op === 'update' && operation.existingId) {
        const target = this.subtitles.find(item => String(item.id) === String(operation.existingId));
        if (!target) {
          rejected.push({ cueId: data.cueId, reason: 'update-target-missing' });
          continue;
        }
        const oldCueIds = Array.isArray(target.sourceCueIds) ? target.sourceCueIds : [];
        target.time = data.time;
        target.duration = data.duration;
        target.speaker = data.speaker;
        target.text = data.text;
        target.durationSource = data.durationSource;
        target.cueIndex = data.cueIndex;
        target.dialogueId = target.dialogueId || data.dialogueId;
        target.speakerId = data.speakerId;
        target.sourceCueIds = Array.from(new Set([...oldCueIds, ...data.sourceCueIds]));
        updated += 1;
        continue;
      }

      const created = this.addSubtitle(data.time, data.speaker, data.text, data.duration);
      if (!created) {
        rejected.push({ cueId: data.cueId, time: data.time, endTime, reason: 'addSubtitle-rejected' });
        continue;
      }
      created.durationSource = data.durationSource;
      created.cueIndex = data.cueIndex;
      created.dialogueId = data.dialogueId;
      created.speakerId = data.speakerId;
      created.sourceCueIds = [...data.sourceCueIds];
      added += 1;
    }

    this.subtitles.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
    return {
      schema: 'voxel.w8-cue-import-result/v1',
      ok: rejected.length === 0,
      total: plan.total,
      added,
      updated,
      rejected,
      warnings: plan.warnings,
      speakerCandidates: plan.speakerCandidates,
      convergeId,
    };
  }

  /** 计算总时长（尾帧优先，否则取所有节点 end 的最大值） */
  getTotalDuration() {
    // 尾帧优先：手动指定了总时长锚点，则直接采用（尾帧之后禁止再插入内容）
    if (this.tailDuration != null && this.tailDuration > 0) {
      return this.tailDuration;
    }
    let maxT = 0;
    for (const track of this.tracks) {
      for (const n of track.nodes) {
        maxT = Math.max(maxT, n.time + n.duration);
      }
    }
    for (const cam of this.cameraTrack.nodes) {
      maxT = Math.max(maxT, cam.time + (cam.duration || 0));
    }
    for (const sub of this.subtitles) {
      maxT = Math.max(maxT, sub.time + (sub.duration ?? 2));
    }
    return Math.max(5, maxT + 2);
  }

  // ============================================================
  // 时间线 → 宏 → 事件 → 播放
  // ============================================================

  /** 把多轨时间线转成宏数据结构（含镜头轨 + 字幕） */
  buildMacro() {
    const sceneParams = this.sceneParams || {};
    const macro = {
      id: 'cutplayer',
      name: '剪映式序列',
      duration: this.getTotalDuration(),
      scene: {
        type: sceneParams.type || this.sceneType || 'plains',
        ...(sceneParams.studio === true ? { studio: true } : {}),
        time: sceneParams.time || 'day',
        ...(sceneParams.fog !== undefined ? { fog: sceneParams.fog } : {}),
        ...(sceneParams.weather ? { weather: sceneParams.weather } : {}),
        ...(sceneParams.particles ? { particles: sceneParams.particles } : {}),
        // 尾帧：手动总时长锚点（秒）。null 不序列化（保持「无尾帧」语义）。
        ...(this.tailDuration != null ? { duration: this.tailDuration } : {}),
        // 全局播放倍率（1.0 默认不序列化，避免宏文本冗余）
        ...(this.rate != null && this.rate !== 1.0 ? { rate: this.rate } : {}),
      },
      characters: [],
      camera: [],
      subtitles: [],
      dependencies: [],   // 跨角色依赖边（trigger 触发），宏语言 [依赖] 段落
      effects: [],        // 动作级粒子特效（spawn_particle/stop_particle），宏语言 [特效] 段落
    };

    // —— 镜头 → macro.camera ——
    // 第79轮：镜头来源有两类，合并产出宏语言 [镜头] 段落：
    //   1. 挂载镜头：铺平在动作节点字段上（shotType/anchor/lens/...），随动作序列化。
    //      每个带镜头字段的动作，合成一个「attachTo=动作id」的镜头 entry。
    //   2. 自由镜头：仍存于 cameraTrack.nodes（汇流/运镜/镜头运动/硬切），独立时间事件。
    // 两者都进入 macro.camera，格式与 macro-system.js parseCameraLine 一致，往返无损。
    // 第100轮：补 rig —— 动作节点可携带「函数镜头」id（闸门3 闭环的数据入口）。
    // 此前 camFieldKeys 无 rig，导致动作节点上的 rig 在 buildMacro 阶段被静默丢弃，
    // 函数镜头永远无法抵达执行层/小地图。type 仍为 'cut'（挂载镜头语义），
    // rig 只描述「首尾机位从哪来」，不改变挂载语义本身。
    const camFieldKeys = ['shotType', 'anchor', 'anchorEnd', 'lens', 'support', 'relation', 'rig', 'rigParams',
      'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
      // 【任务07·P31 修复】补发射角两字段。
      //   此前漏 launchAz/launchAzEnd ⇒「只设了发射角、没设任何其他镜头字段」的节点
      //   被 hasCamFields 判为「无镜头字段」⇒ 整条 attachTo 镜头 entry 被跳过
      //   ⇒ 用户设的发射角在 buildMacro 阶段就丢，当次播放不生效。
      //   （注意：本数组只当谓词用，真正写 entry 的是 _snapshotCamFields 的返回值。）
      'launchAz', 'launchAzEnd', 'view', 'over',
      // ★ 第83轮：构图两量补进谓词。第51轮注释宣称「三处字段清单必须同集」，
      //   但本清单当时就没加 framex/fov ⇒ 只带 fx=/fov= 的挂载镜头被 hasCamFields
      //   判「无镜头字段」整条跳过。与 :2716 清理清单同集。
      'framex', 'fov'];
    const hasCamFields = (n) => camFieldKeys.some(k => n[k] !== undefined && n[k] !== null);
    // 1) 挂载镜头：遍历所有动作节点，带镜头字段的合成 attachTo entry
    for (const track of this.tracks) {
      for (const act of track.nodes) {
        if (!hasCamFields(act)) continue;
        const entry = { time: act.time, type: 'cut', attachTo: act.id };
        const snap = this._snapshotCamFields(act);
        for (const [k, v] of Object.entries(snap)) entry[k] = v;
        // 镜头主体：显式 subject 优先；缺省回退为该动作所属的 track（人物 id）。
        // 修复（第97轮发现的既有缺陷）：此前缺省会编译成 subject='center'，
        // 执行层 _subjectPosition('center') 返回 null → `if(!sp) break` 静默丢弃整个取景，
        // 表现为「挂了镜头但完全没反应」。镜头既然挂在某人物的动作上，主体本就该是那个人物。
        entry.subject = act.subject || track.id;
        // 第97轮：标记「主体是移动动作」——执行层据此决定是否走「首尾机位插值」分支。
        // 这里打标（而不是执行层反查类型）：buildMacro 手里有完整动作节点 act，
        // isMovementType 是同模块已导出的事实源，执行层无需硬编码类型名。
        if (isMovementType(act.type)) {
          entry.isMovement = true;
          // 镜头过渡时长 = 人物移动实际时长（否则镜头与人物脱节）。
          // 【第116轮·修复】此前 walk/run 走「路径长/speed」反推 duration，但 walk/run 的
          //   speed 是 buildMacro 动作序列化阶段（第1419行 action.speed=plen/dur）**临时反推**的，
          //   从不写回动作节点 act —— 于是这里读 act.speed 恒 undefined ⇒ 反推静默失效 ⇒
          //   entry.duration 落空 ⇒ macroToTimeline 编译 `cam.duration ?? 1.2` 兜底 1.2。
          //   结果：人物走 3 秒（path 6 格 / speed 2），镜头却只插值 1.2 秒就锁死终点机位，
          //   主画面方位角在 t≈1.2s 瞬跳冻结，与右侧/小地图（时间进度走满 duration）严重不同源。
          //   修复原则（对齐第89轮「duration 是主、speed 反推」约定）：
          //   - one-shot 移动（fly/leap/slide）：自带 duration 即真实时长。
          //   - walk/run：duration 是主字段（节点必存），直接用它（speed 反推正是 plen/duration）。
          //   - 仅当显式给了 speed 且无 duration 时才回退 plen/speed（历史兼容）。
          const ONESHOT = isOneShotMoveType(act.type);
          const durNum = Number(act.duration);
          if (ONESHOT && durNum > 0) {
            entry.duration = durNum;
          } else if (durNum > 0) {
            // walk/run（及任何带 duration 的移动）：duration 是事实源，speed 是它的派生物。
            entry.duration = durNum;
          } else if (Array.isArray(act.path) && act.path.length >= 2 && Number(act.speed) > 0) {
            let len = 0;
            for (let i = 1; i < act.path.length; i++) {
              len += Math.hypot(act.path[i][0] - act.path[i - 1][0], act.path[i][2] - act.path[i - 1][2]);
            }
            if (len > 0) entry.duration = Math.round((len / Number(act.speed)) * 1000) / 1000;
          }
        }
        macro.camera.push(entry);
      }
    }
    // 2) 自由镜头：cameraTrack.nodes（无 attachTo 的独立镜头）
    for (const cam of this.cameraTrack.nodes) {
      const entry = { time: cam.time, type: cam.type };
      // W11 WP12-A：自由镜头节点 id 进宏 entry（macroToLanguage 写 cid=，导入 claimId 认领）。
      //   动机：convergeId/copyOf 引用、project sidecar 按 id 合并、W9 closure.cameraCopyIds
      //   都指向「节点 id」；此前每次导入重新 genId('c') ⇒ 跨一次宏往返这些引用全部悬空。
      //   稀疏：cam.id 必有（addCameraNode/导入都分配），仅写进 entry 不改变文本格式以外任何几何。
      if (cam.id) entry.nodeId = cam.id;
      if (cam.shotType) entry.shotType = cam.shotType;
      if (cam.subject) entry.subject = cam.subject;
      if (cam.over) entry.over = cam.over;
      if (cam.azimuth !== undefined && cam.azimuth !== null) entry.azimuth = cam.azimuth;
      if (cam.distance !== undefined && cam.distance !== null) entry.distance = cam.distance;
      if (cam.elevation !== undefined && cam.elevation !== null) entry.elevation = cam.elevation;
      // 第94轮：终点机位三值（移动动作首尾双机位，自由镜头亦保留往返）
      if (cam.azimuthEnd !== undefined && cam.azimuthEnd !== null) entry.azimuthEnd = cam.azimuthEnd;
      if (cam.distanceEnd !== undefined && cam.distanceEnd !== null) entry.distanceEnd = cam.distanceEnd;
      if (cam.elevationEnd !== undefined && cam.elevationEnd !== null) entry.elevationEnd = cam.elevationEnd;
      // 【任务07·P31 修复】自由镜头发射角也要往返（此前 addCameraNode:1214 存了 launchAz，
      //   但此处 buildMacro 不搬 ⇒ 自由镜头发射角同样在存盘阶段丢失）。
      //   自由镜头没有动作节点可依傍，故 facing 取 0（与 resolveLaunchAzimuth 的缺省一致），
      //   换算出的绝对角与挂载镜头走**同一个函数**，不引入第二套数学。
      //   幂等：重载后 launchAz 在 ⇒ 再次换算得同一 azimuth。
      if (cam.launchAz !== undefined && cam.launchAz !== null) {
        entry.launchAz = cam.launchAz;
        entry.azimuth = resolveLaunchAzimuth(0, cam.launchAz);
      }
      if (cam.launchAzEnd !== undefined && cam.launchAzEnd !== null) {
        entry.launchAzEnd = cam.launchAzEnd;
        entry.azimuthEnd = resolveLaunchAzimuth(0, cam.launchAzEnd);
      }
      if (cam.view) entry.view = cam.view;
      if (cam.anchor) entry.anchor = cam.anchor;
      // 第104轮 W2：自由镜头终点锚点进宏 entry（稀疏，缺省不写）。
      if (cam.anchorEnd) entry.anchorEnd = cam.anchorEnd;
      // ★ 第83轮：构图两量（framex/fov）进自由镜头 entry。第51轮加「构图两量」时
      //   只补了 _snapshotCamFields（挂载链）与执行层，本白名单漏补 ⇒ 节点上有
      //   framex/fov、导出宏语言时被丢、播放编译出的 camera_cut 事件拿不到
      //   ⇒ 执行层 fov 回落 DEFAULT_FOV=55、过肩走共线/缺省摆位。
      //   实测（2026-12-14）：预设 reverse 的 fov=32.29 导入后节点有、播放无，fov=55。
      //   framex=0 合法必须透传；fov 由执行层判 >0 消费。
      if (cam.framex !== undefined && cam.framex !== null) entry.framex = cam.framex;
      if (cam.fov !== undefined && cam.fov !== null) entry.fov = cam.fov;
      if (cam.lens) entry.lens = cam.lens;
      if (cam.support) entry.support = cam.support;
      if (cam.relation) entry.relation = cam.relation;
      if (cam.group) entry.group = cam.group;
      if (cam.subjects) entry.subjects = cam.subjects;
      if (cam.heightBias !== undefined) entry.heightBias = cam.heightBias;
      // ★ 第51轮：组级半平面进宏文本。它是「按配方出片」的唯一几何输入，
      //   不进文本就等于「重载后每场正反打都退回默认左半平面」，用户改过的方向丢失。
      if ((cam.type === 'converge' || cam.type === 'group') && cam.side) entry.side = cam.side;
      // 【r253·项4】easing 往返搬运：仅 converge/group 汇流族消费（macroToTimeline:1662 →
      //   cinematic.js:2050 cameraCtrl.moveTo(...,action.easing)）；move 通道不透传 easing（r247
      //   已确认），故按类型门控，不给 move 镜头写 easing。此前漏搬 ⇒ 导入后再导出 easing 静默丢失，
      //   converge 退回默认 easeInOutCubic。
      if ((cam.type === 'converge' || cam.type === 'group') && cam.easing) entry.easing = cam.easing;
      if (cam.rig) entry.rig = cam.rig;
      // 【第113轮·修复】rigParams 进 buildMacro 序列化——自由镜头（rig 类型）的幅度覆盖参数。
      //   此前漏拷贝 ⇒ macroToTimeline 的 rig 分支读 cam.rigParams 永远 undefined ⇒
      //   执行层/小地图/右侧三方都拿不到幅度 =「画的≠播的」。深拷贝防外部引用污染。
      if (cam.rigParams != null) entry.rigParams = JSON.parse(JSON.stringify(cam.rigParams));
      if (cam.to) entry.to = cam.to;
      if (cam.lookAt) entry.lookAt = cam.lookAt;
      if (cam.center) entry.center = cam.center;
      if (cam.radius !== undefined) entry.radius = cam.radius;
      if (cam.height !== undefined) entry.height = cam.height;      // 0 是合法值（相机贴地），不能 truthy 吞掉
      if (cam.startAngle !== undefined) entry.startAngle = cam.startAngle;  // 0 是合法起始角
      // ★ Wave6·补透传：orbit 有限角 sweep + handheld 抖动参数（与 macroToTimeline 读取键对齐）。
      //   此前 buildMacro 白名单独漏 ⇒ orbit 节点上的 revolutions/endAngle 与抖动三参
      //   在节点→macro 阶段被丢弃，hero_orbit_360 虽建成 orbit 节点却永远无限转。
      if (cam.endAngle !== undefined && cam.endAngle !== null) entry.endAngle = cam.endAngle;
      if (cam.revolutions !== undefined && cam.revolutions !== null) entry.revolutions = cam.revolutions;
      if (cam.shakeAmp !== undefined && cam.shakeAmp !== null) entry.shakeAmp = cam.shakeAmp;
      if (cam.shakeFreq !== undefined && cam.shakeFreq !== null) entry.shakeFreq = cam.shakeFreq;
      if (cam.duration !== undefined) entry.duration = cam.duration;
      if (cam.target) entry.target = cam.target;
      if (cam.offset) entry.offset = cam.offset;
      // 第242轮·B1-1：自由镜头 entry 透传 isMovement。
      //   缺此行 ⇒ 移动动作 + *End 的首尾机位插值恒不生效（cinematic.js:1960 的 orbital 门要求 isMovement===true）。
    if (cam.isMovement === true) entry.isMovement = true;
    // 第243轮·组合机位（第246轮 B2 施行）：副本归属与轨位进宏 entry。
    //   lane > 0 才写：0 与缺省等价 ⇒ 无 lane 的老工程往返逐字节不变。
    if (cam.copyOf) entry.copyOf = cam.copyOf;
    if (cam.lane !== undefined && cam.lane !== null && cam.lane > 0) entry.lane = cam.lane;
    // ★ Wave1A·B-P0 修复：配方识别元数据随自由镜头 entry 往返（与 copyOf/lane 同级）。
    //   此前 buildMacro 逐键白名单搬运，独漏这两键 ⇒ 节点上写了 recipe/convergeId，导出宏语言
    //   时被丢掉，导入后再导出恒 undefined，批量导出命名永远退化成 __unknownF1。
    //   稀疏风格：有才写，无则不输出（老工程往返逐字节不变）。
    if (cam.recipe) entry.recipe = cam.recipe;
    if (cam.convergeId) entry.convergeId = cam.convergeId;
    macro.camera.push(entry);
    }
    macro.camera.sort(camOrder);

    // —— 字幕（this.subtitles）→ macro.subtitles ——
    for (const sub of (this.subtitles || [])) {
      macro.subtitles.push({ ...sub });
    }

    // —— 特效（this.effects）→ macro.effects（动作级粒子事件）——
    for (const eff of (this.effects || [])) {
      macro.effects.push({
        ...(eff.id ? { id: eff.id } : {}),
        time: eff.time,
        type: eff.type,
        particleType: eff.particleType,
        position: eff.position,
        duration: eff.duration,
        count: eff.count,
        ...(eff.size !== undefined ? { size: eff.size } : {}),
        ...(eff.speed !== undefined ? { speed: eff.speed } : {}),
        ...(eff.spread !== undefined ? { spread: eff.spread } : {}),
        ...(eff.life !== undefined ? { life: eff.life } : {}),
        ...(eff.gravity !== undefined ? { gravity: eff.gravity } : {}),
        ...(eff.burst ? { burst: true } : {}),
      });
    }
    for (const track of this.tracks) {
      const char = {
        id: track.id,
        skin: track.skin,
        skinExplicit: !!track.skinExplicit,
        // 【v4 换装】服装来源与三态进宏对象：缺省 none / 0，序列化侧稀疏不写 ⇒
        //   没有换装的轨道导出的宏文本与本改动前逐字节相同。
        garment: track.garment || 'none',
        outfitState: typeof track.outfitState === 'number' ? track.outfitState : 2,
        // 【素体三型 · 第36轮】轨道素体选择进宏对象；缺省 auto，序列化侧稀疏不写。
        body: track.body || 'auto',
        position: track.position,
        visible: track.visible !== false,   // 第84轮：隐藏勾选状态进入宏对象往返
        actions: [],
      };
      for (const node of track.nodes) {
        // pose 序列节点（replaceNodeWithPose 落的完整关键帧序列）：每个关键帧展开为一个
        // 独立 action —— macroToTimeline:1774 每个 pose action 产一个 character_pose 事件、
        // cinematic.js:1582 每个事件 applyPose 一次 + setTimeout 到 duration 清除 ⇒
        // 多 action 依次触发 = 完整序列逐关键帧播放（含全部中间关键帧）。
        // 断点①：同步把 node.poseMoves（位移轨迹）展开为 walk/run/jump action，与 pose action
        //   按时间交错——macroToTimeline 据此产出 character_walk/character_jump 事件，
        //   cinematic.js 驱动 group.position 真实移动（位移不再静默丢失）。
        // 严格门控：无 poseKeyframes 的 pose 节点走下方原有单 action 路径，行为零变化。
        if (node.type === 'pose' && Array.isArray(node.poseKeyframes) && node.poseKeyframes.length > 0) {
          const seqActions = [];
          for (let ki = 0; ki < node.poseKeyframes.length; ki++) {
            const kf = node.poseKeyframes[ki];
            const kfAction = {
              time: node.time + kf.time,   // 节点起始时间 + 关键帧偏移 = 绝对时间
              type: 'pose',
              duration: kf.dur,
              joints: kf.joints,
            };
            // transition 与单 action 路径（下方 :1943 同款语义）：有值才带
            if (node.transition) kfAction.transition = node.transition;
            // ★ 绝不携带 nodeId：多个 action 共享同一 nodeId 会让 _applyResolvedTimes:2036 的
            //   macro._resolvedTimes[nodeId] 把全部关键帧覆盖成同一时间（序列塌缩），
            //   且同一 nodeId 的多个 action 会干扰依赖编译（:1983 actionIndex 后者覆盖前者）。
            //   无 nodeId 时 _resolvedTimes[undefined] → undefined → `?? a.time` 保留原时间；
            //   依赖编译块对无 nodeId action 的守卫见下方 :1984 附近注释。
            //
            // ★ 序列组标记 seqGroup（与 nodeId 解耦，仅首个关键帧携带）：
            //   挂载镜头 attachTo 在 buildMacro 合成阶段指向「原节点 id」（见 :1839 附近
            //   entry.attachTo = act.id）。若展开的 N 个关键帧行一个稳定标识都不写，宏文本
            //   往返后 nodeIdMap 里没有原节点 id ⇒ importMacroLanguage 的 attachTo 重映射失败
            //   ⇒ 镜头被静默丢弃（本 bug 根因）。seqGroup 只进宏文本、不进 actionIndex/resolved
            //   （依赖编译块只按 action.nodeId 索引，见 :1989 守卫），故不引入塌缩、也不干扰
            //   nodeIndex 兜底（onComplete 仍按整段序列时长算）。反序列化侧用
            //   oldId = act.seqGroup || act.nodeId 让代表节点保持原 id，attachTo 得以重映射。
            if (ki === 0) kfAction.seqGroup = node.id;
            seqActions.push(kfAction);
          }
          // 位移动作：walk/run 带 path/speed，jump 带 duration；与 pose action 按时间合并排序。
          if (Array.isArray(node.poseMoves)) {
            for (const mv of node.poseMoves) {
              const mvAction = { time: node.time + mv.time, type: mv.type };
              if (mv.path) mvAction.path = mv.path;
              if (mv.speed != null) mvAction.speed = mv.speed;
              if (mv.duration != null) mvAction.duration = mv.duration;
              seqActions.push(mvAction);
            }
          }
          seqActions.sort((a, b) => a.time - b.time);
          for (const a of seqActions) char.actions.push(a);
          continue;
        }
        const action = {
          time: node.time,
          type: node.type,
          nodeId: node.id,   // 携带 nodeId，供依赖边编译期时间解析定位
        };
        if (node.duration !== undefined && node['durationSource'] !== 'legacy-import-default-duration' && node['durationSource'] !== 'implicit-compiler-default') action.duration = node.duration;
        if (node.intensity !== undefined && node.intensity !== 1) action.intensity = node.intensity;
        if (node.type === 'pose' && node.joints) action.joints = node.joints;
        // blend = 手动覆盖过渡时长（秒），序列化进宏语言，使 UI 画布与文本入口行为一致
        if (node.blend !== undefined && node.blend !== null) action.blend = node.blend;
        // r253·项3：blend2d（2D移动混合坐标{x,y}）节点→宏动作对象对称回搬。
        // 与 importMacroLanguage 的 node 落点成对；缺省（undefined）不写，保持字段稀疏。
        if (node.blend2d !== undefined && node.blend2d !== null) action.blend2d = node.blend2d;
        // 移动类节点的移动路径（[[x,y,z],...]）
        if (isMovementType(node.type) && node.path) {
          action.path = node.path;
          // 第89轮：显式 walk/run 按「折线总长 / duration」反推 speed，
          // 使时间轴块时长 = 实际移动时长（与自动补足移动的 speed 反推逻辑一致）。
          // 否则默认 speed=2/5 会让 32 格路径走 16 秒，与 duration=3 块严重脱节，
          // 时间轴视觉与播放实际错位，且自动补足移动的时间衔接也会错乱。
          // 注意：必须用折线累加长度（寻路绕建筑有多折点），不能用起终点直线距离。
          // 第91轮：一次性移动动作（fly/leap/slide）不需要 speed——它们用 duration 直接驱动
          // 位移（引擎内 moveSpeed = 总长/duration 自动反推），这里只对 walk/run 反推 speed。
          if (node.type === 'walk' || node.type === 'run') {
            let plen = 0;
            for (let k = 1; k < node.path.length; k++) {
              plen += Math.hypot(node.path[k][0] - node.path[k - 1][0], node.path[k][2] - node.path[k - 1][2]);
            }
            const dur = node.duration ?? 2;
            if (plen > 0 && dur > 0) action.speed = plen / dur;
          }
        }
        // 第86轮：固定动作的「发生点」position（小地图拖点后落盘，进宏语言往返）
        if (node.position) action.position = node.position;
        // 第87轮：预设朝向 facing（弧度，小地图朝向箭头落盘，进宏语言往返）
        // 第90轮：移动动作改「起止双朝向」startFacing/endFacing，固定动作保持单值 facing。
        const isMoveNode = isMovementType(node.type);
        if (isMoveNode) {
          if (node.startFacing !== undefined && node.startFacing !== null) action.startFacing = node.startFacing;
          if (node.endFacing !== undefined && node.endFacing !== null) action.endFacing = node.endFacing;
        } else if (node.facing !== undefined && node.facing !== null) {
          action.facing = node.facing;
        }
        // 第91轮：一次性移动动作的变体（variant=left/right）进宏语言往返。
        // oneshot/animState 是派生字段（由 type 唯一确定），不序列化（单一事实来源=type）。
        if (isOneShotMoveType(node.type)) {
          if (node.variant !== undefined && node.variant !== 'neutral') action.variant = node.variant;
        }
        // transition 作为 pose 的过渡参数
        // 【r253·项1 同类】transition=0（硬切）是合法值，truthy 判定会把 0 丢弃 ⇒ 往返丢字段；
        //   改用 !== undefined && !== null，与导入层 ?? 兜底对称（缺省不落，保持稀疏）。
        if (node.type === 'pose' && node.transition !== undefined && node.transition !== null) action.transition = node.transition;
        // face（面向目标角色）的 target —— 打通"多人物空间定位区分"链路
        if (node.target) action.target = node.target;
        // 动作级手持物（左右手）：建模卡「器械·手持物」随动作序列化，进入宏语言往返
        // 判空必须用 !== undefined（而非 truthy）：显式 null（空手覆盖）也是有效声明，不能丢
        if (node.handProps && (node.handProps.left !== undefined || node.handProps.right !== undefined)) {
          action.handProps = {
            left: node.handProps.left,
            right: node.handProps.right,
          };
        }
        // 【L36-B】显式 prop 覆盖键（五键）随节点往返：buildMacro 出口腿。
        //   与 importMacroLanguage 落点成对；缺省（null/undefined）不写，保持字段稀疏。
        if (node.propOverrides) action.propOverrides = node.propOverrides;
        char.actions.push(action);
      }
      macro.characters.push(char);
    }

    // —— 跨角色依赖边序列化 ——
    // 依赖边（dependencies）是汇流程图的"触发"连线，必须真实进入宏语言并影响播放。
    // 关键设计：action.time 永远是用户摆的"静态时间"（不因依赖解析而改变，保证宏语言
    // 往返 stable）；依赖解析结果单独存放在 macro._resolvedTimes = { nodeId: 解析后时间 }，
    // 由 play() 在生成事件前应用。这样"依赖/触发"是真实可执行语义，而非改坏静态时间轴。
    if (this.dependencies.length > 0) {
      // 序列化依赖边到 macro.dependencies（供宏语言 [依赖] 段落输出，引用静态时间）
      for (const dep of this.dependencies) {
        const fromCharId = this.nodeCharacterId(dep.from);
        const toCharId = this.nodeCharacterId(dep.to);
        const fromNode = this.findNode(dep.from);
        const toNode = this.findNode(dep.to);
        macro.dependencies.push({
          from: dep.from, to: dep.to,
          fromChar: fromCharId, toChar: toCharId,
          fromTime: fromNode ? fromNode.time : 0,   // 原始静态时间（解析前）
          toTime: toNode ? toNode.time : 0,
          on: dep.on, delay: dep.delay,
        });
      }
      // 编译期时间解析：产出 nodeId → 解析后时间 映射（不修改 action.time）
      const actionIndex = new Map();   // nodeId -> { action, char }
      for (const char of macro.characters) {
        for (const action of char.actions) {
          // pose 序列展开的关键帧 action 不携带 nodeId（见上方展开处注释）⇒ 不进本索引。
          // 否则 Map 键 undefined 会把 resolved['undefined'] 污染成「最后一个关键帧的时间」，
          // _applyResolvedTimes:2036 应用期全部关键帧经 macro._resolvedTimes[undefined] 取同一值
          // ⇒ 整段序列塌缩（实证：._verify/pose-seq-probe-resolvedtimes.mjs，改造前输出 [3,3,3]）。
          // 普通节点的 action 全部携带 nodeId，本守卫对既有流程零影响。
          if (action.nodeId === undefined || action.nodeId === null) continue;
          actionIndex.set(action.nodeId, { action, char });
        }
      }
      // 节点级静态索引 nodeId → { time, duration }：pose 序列节点的关键帧 action 不带 nodeId，
      // 依赖边从它触发时用节点记录兜底（onStart=节点起始、onComplete=节点起始+整段序列时长），
      // 否则该触发边被静默跳过。仅对 actionIndex 未覆盖的节点生效，普通节点行为零变化。
      const nodeIndex = new Map();
      for (const track of this.tracks) {
        for (const n of track.nodes) nodeIndex.set(n.id, { time: n.time, duration: n.duration });
      }
      const resolved = {};
      // 先以静态时间为基准初始化
      for (const [nodeId, rec] of actionIndex) resolved[nodeId] = rec.action.time;
      // 拓扑式解析（按依赖链顺序，允许链式触发）
      let changed = true;
      let guard = 0;
      while (changed && guard++ < 100) {
        changed = false;
        for (const dep of this.dependencies) {
          let fromRec = actionIndex.get(dep.from);
          const toRec = actionIndex.get(dep.to);
          // pose 序列节点（关键帧 action 无 nodeId）作为依赖边起点：用节点级静态记录兜底，
          // 保证触发边照常编译（onComplete 按整段序列时长算），不被静默跳过。
          if (!fromRec) {
            const fn = nodeIndex.get(dep.from);
            if (fn) {
              fromRec = { action: fn };
              if (resolved[dep.from] === undefined) resolved[dep.from] = fn.time;
            }
          }
          if (!fromRec || !toRec) continue;
          const fromResolved = resolved[dep.from];
          const fromTriggerTime = dep.on === 'onStart'
            ? fromResolved
            : fromResolved + (fromRec.action.duration || 0);
          const newTime = fromTriggerTime + (dep.delay || 0);
          if (newTime > resolved[dep.to]) {
            resolved[dep.to] = newTime;
            changed = true;
          }
        }
      }
      macro._resolvedTimes = resolved;
      // 重算总时长（含解析后可能后移的动作）
      let depMax = macro.duration;
      for (const char of macro.characters) {
        for (const action of char.actions) {
          const t = resolved[action.nodeId] ?? action.time;
          depMax = Math.max(depMax, t + (action.duration ?? 2));
        }
      }
      macro.duration = depMax;
    }

    return macro;
  }

  /**
   * 应用依赖时间解析：返回一份「应用了依赖触发」的 macro 副本（action.time 替换为解析值）。
   * play() 用它在编译期把"依赖/触发"展开为确定时间线，运行时不改静态模型。
   */
  _applyResolvedTimes(macro) {
    if (!macro._resolvedTimes) return macro;
    const clone = {
      ...macro,
      characters: macro.characters.map(char => ({
        ...char,
        actions: char.actions.map(a => ({
          ...a,
          time: macro._resolvedTimes[a.nodeId] ?? a.time,
        })),
      })),
    };
    return clone;
  }

  /**
   * 第86轮：构建「播放用」macro = 依赖时间解析 + 自动补足移动。
   * 与 exportMacroLanguage 用纯 buildMacro 区分：自动补足的 walk 只在播放时注入，
   * 不污染宏语言文本（宏语言只含用户显式放的动作）。
   */
  _buildPlayMacro() {
    const macro = this._applyResolvedTimes(this.buildMacro());
    return this._orderCameraEvents(this._injectAutoMove(this._filterInvalidCopies(macro)));
  }

  /**
   * W11 WP-02：按 action.nodeId（缺失时按 角色+时间 唯一匹配）找轨道节点，
   * 为 macroToTimeline 产物编译 runtime-only 的 action.playbackTimeMap / playbackPolicy。
   * 不回写 buildMacro、不进宏语言文本；找不到节点或有效 clip 时不挂 map，由动作模块回退路径处理。
   * WP08-D3：node.playback 缺省不是跳过条件，而以 null 进入内核并归一化为 legacy。
   */
  _attachPlaybackPolicies(events) {
    if (!Array.isArray(events)) return events;
    const byNodeId = new Map();
    for (const tr of (this.tracks || [])) {
      for (const n of (tr.nodes || [])) {
        if (n && n.id != null) byNodeId.set(String(n.id), n);
      }
    }
    for (const ev of events) {
      const a = ev && ev.action;
      if (!a || a.generic !== true || !a.animState) continue;
      let node = null;
      if (a.nodeId != null) node = byNodeId.get(String(a.nodeId)) || null;
      if (!node && a.id != null && Number.isFinite(ev.time)) {
        node = this._findNodeByCharTime(a.id, ev.time);
      }
      if (!node) continue;
      const D = Number(a.duration) > 0 ? Number(a.duration) : 4;
      // WP09-E：clip/相位/hitstop 统一由 playback-compile-context 解析（与 timeline describe、
      // combat-playback、data-action 同一口径）；window 仍以事件时长 D 为准。
      const ctx = resolvePlaybackCompileArgs(node);
      // WP08-D3：缺省 node.playback 也显式传 null，让时间内核归一化为 legacy；
      // 不再让默认 generic 播放长期绕开统一 map。null 是 runtime-only 透传，不写入工程 sidecar。
      const playbackPolicy = node.playback || null;
      a.playbackPolicy = playbackPolicy;
      if (ctx.clipDuration > 0 && ctx.clipSource !== 'missing') {
        const map = compilePlaybackTimeMap({
          clipDuration: ctx.clipDuration,
          windowDuration: D,
          contactPhase: ctx.contactPhase,
          policy: playbackPolicy,
          meta: ctx.meta || { hitstopSeconds: ctx.hitstopSeconds ?? undefined },
        });
        if (map && map.ok) a.playbackTimeMap = map;
      }
    }
    // WP12-H：道具 propScript 时间编译层。宏展开产出的 prop_* 事件带 runtime-only 的
    // ev.propTiming = { ownerIndex, kind:'offset'|'follow', at, delta }；这里在宿主侧按
    // 所属动作节点的规格（节点 duration + node.playback + 注册表 meta）把作者偏移重编译为
    // 当前窗口内的相位对齐时刻（offset：源相位落点；follow：锚点落点 + 墙钟增量）。
    // 不回写宏文本、不写工程字段；无节点/无元数据/默认 legacy 同窗时保持宏展开原时刻。
    const propCompiled = new Map();
    for (const ev of events) {
      const pt = ev && ev.propTiming;
      if (!pt || pt.ownerIndex == null) continue;
      let c = propCompiled.get(pt.ownerIndex);
      if (c === undefined) {
        c = this._compilePropTimingForOwner(events, pt.ownerIndex, byNodeId);
        propCompiled.set(pt.ownerIndex, c);
      }
      if (!c || !c.ok) continue;
      const r = mapPropOffsetToWindow(c, pt.at);
      if (!r || !r.ok || r.outOfRange) continue;
      const ownerTime = Number(events[pt.ownerIndex] && events[pt.ownerIndex].time);
      if (!Number.isFinite(ownerTime)) continue;
      const delta = pt.kind === 'follow' && Number.isFinite(pt.delta) ? pt.delta : 0;
      ev.time = ownerTime + r.offsetW + delta;
      pt.compiled = true;
      pt.mode = c.mode;
      pt.offsetW = r.offsetW;
      pt.phase = r.phase;
      pt.clamped = r.clamped;
      pt.warning = r.warning || null;
    }
    // WP27：投掷类配对共享攻方真实投掷物（在道具时间编译之后、timeline.load 之前做事件级改写）。
    return this._applyPairedThrownPropChoreography(events);
  }

  /**
   * WP27：投掷类（thrown）攻守配对的“单一武器实体”事件编译后处理。
   *
   * 目标：守方不再自造第二把来袭剑（blade/_incoming），而是使用攻方真实掷出的 `_<攻方轨>_thrown`。
   * 规则（数据来自 w10-engagement-profile 的守方意图分型）：
   *   - evade（闪避/撤步/滚地）：移除守方全部来袭道具事件；攻方真实飞行物保持自己的弹道落地；
   *   - clash（格挡/卸掷/接返/弃械迎击/悬停对峙等）：移除守方 spawn/focus，其余 fly/pickup/drop 键重映射到
   *     攻方 `_<攻方轨>_thrown`，并把守方“接住/挡到”的锚点相位平移到攻方真实投掷物到达时刻；
   *     守方互动期间攻方自己的自动回手/回旋事件让位（接返/悬停对峙时把攻方 pickup 顺延到守方归还结束）。
   * 只改本轮 play/seek 新编译的事件副本，不回写宏文本/节点数据；无 W10 边或非 thrown 配对逐位不变。
   */
  _applyPairedThrownPropChoreography(events) {
    // WP27：纯数据变换在 js/w10-thrown-prop-choreo.mjs（判据可直接单测）；这里只接边/轨与诊断面。
    this._w10ThrownPropChoreo = [];
    if (!Array.isArray(events)) return events;
    const edges = Array.isArray(this._w10Combat?.edges) ? this._w10Combat.edges : [];
    if (!edges.length) return events;
    const { diagnostics } = applyPairedThrownPropChoreography(events, edges, this.tracks);
    this._w10ThrownPropChoreo = diagnostics;
    // 真机验收诊断面：每次事件编译把“哪一对、哪种处置、到达时刻、平移量、改写/移除条目”写到根节点 dataset。
    if (typeof document !== 'undefined' && document.documentElement) {
      try { document.documentElement.dataset.w10ThrownChoreo = JSON.stringify(diagnostics); } catch (_) {}
    }
    return events;
  }

  /**
   * WP12-H：为某个动作事件（events[ownerIndex]）编译道具时间上下文。
   * 节点口径与 _attachPlaybackPolicies 对动作事件本身完全一致：
   *   nodeId 优先，缺失时按 角色+时间 唯一匹配；window = action.duration（缺失退回 node/4）；
   *   clip/相位/hitstop 由 resolvePlaybackCompileArgs 统一解析；作者窗口 = meta.duration（无则 clip）。
   */
  _compilePropTimingForOwner(events, ownerIndex, byNodeId) {
    const ownerEv = events && events[ownerIndex];
    const a = ownerEv && ownerEv.action;
    if (!a) return { ok: false, code: 'prop-owner-missing' };
    const map = byNodeId instanceof Map ? byNodeId : new Map();
    let node = null;
    if (a.nodeId != null) node = map.get(String(a.nodeId)) || null;
    if (!node && a.id != null && Number.isFinite(ownerEv.time)) {
      node = this._findNodeByCharTime ? this._findNodeByCharTime(a.id, ownerEv.time) : null;
    }
    if (!node) return { ok: false, code: 'prop-owner-node-missing' };
    const ctx = resolvePlaybackCompileArgs(node);
    if (!ctx || !ctx.meta) return { ok: false, code: 'prop-owner-meta-missing' };
    const D = Number(a.duration) > 0
      ? Number(a.duration)
      : (Number(node.duration) > 0 ? Number(node.duration) : 4);
    // 作者窗口解析：meta.duration（武器规范窗口）优先；否则取素材 clip 时长。
    // 注意 ctx.clipDuration 在 clipSource='window' 时是「按当前窗口兜底」的假 clip（旧四动作的
    // node.type 走不到短名表时会这样），不能拿来当作者基准——改按 meta.animState 查注册表。
    const realClipFromCtx = ctx.clipSource && ctx.clipSource !== 'window' && Number(ctx.clipDuration) > 0
      ? Number(ctx.clipDuration)
      : null;
    let animClip = null;
    if (realClipFromCtx == null && ctx.meta.animState) {
      const g = getDuration(ctx.meta.animState);
      if (Number.isFinite(g) && g > 0) animClip = g;
    }
    const clipDuration = realClipFromCtx != null ? realClipFromCtx : animClip;
    return compilePropTiming({
      actionType: ctx.key || a.type || null,
      authoredWindow: resolvePropAuthoredWindow(ctx.meta, clipDuration),
      windowDuration: D,
      clipDuration,
      contactPhase: ctx.contactPhase,
      hitstopSeconds: ctx.hitstopSeconds,
      playbackPolicy: node.playback || null,
    });
  }

  /** W11 WP-04：只同步 W10 接触派生缓存；不 bump 播放修订号、不清播放缓存。 */
  _syncW10Contacts() {
    if (!this._w10Combat) return;
    try {
      syncCombatContacts(this);
    } catch (err) {
      console.warn('[W11] syncCombatContacts 失败，播放端将惰性重算：', err);
    }
  }

  /** W8-7：失效播放期缓存（解析时间/播放宏/修订号），供调度事务和任何静态时间写入后调用。 */
  invalidatePlaybackCache() {
    // W11 WP-04 / B-04：所有走统一失效口的静态时间写入都同步 W10 接触派生缓存。
    this._syncW10Contacts();
    this._playbackRevision = (this._playbackRevision || 0) + 1;
    this._playMacroCache = null;
    if (this._resolvedTimes) this._resolvedTimes = null;
    return this._playbackRevision;
  }

  /**
   * W8-7：以 W8-6 调度报告为前置，原子应用 approach walk、几何位置迁移和静态时间 ripple。
   * 返回事务回执 {ok, walkMode, shifted, migratedNodeIds, cleared, verification...}；
   * 失败时整组恢复并返回 rolled-back 回执。页面按钮 / API 接入属 W8-9，本方法只做数据层落盘。
   */
  applyScheduleTransaction(scheduleReport, options = {}) {
    const tx = new TimelineTransaction(this);
    const res = tx.apply(scheduleReport, options);
    if (res && res.ok) {
      this._lastTimelineTransaction = tx;
      this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
      this._scheduleHistory.commit(tx);
    }
    return res;
  }

  /**
   * W8-7b-seq：多时间窗 sequence 批次事务。
   * 每步可提供静态 report，或用 resolveReport 在前置 ripple 后按当前宿主重算；
   * 整批只写一条调度历史，任一步失败恢复到批次开始前。
   */
  applyScheduleBatchTransaction(steps, options = {}) {
    const result = applyScheduleBatch(this, steps, options);
    if (result.ok && result.transaction) {
      this._lastTimelineTransaction = result.transaction;
      this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
      this._scheduleHistory.commit(result.transaction);
      return result.receipt;
    }
    return result;
  }

  /** W8-8c：调度事务历史栈（仅 W8-7 事务，不是全局命令栈）。 */
  getScheduleHistory() {
    this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
    return this._scheduleHistory.depth;
  }

  /**
   * W8-9d：清空调度 undo/redo 栈并断开最后事务引用。
   * 打开/导入另一个工程或整体替换时间线后必须调用，避免旧工程快照被撤销回新工程。
   */
  clearScheduleHistory(reason = 'manual-clear') {
    this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
    this._scheduleHistory.clear();
    this._lastTimelineTransaction = null;
    // 宏整体替换 / 工程切换同样使普通拖拽快照失效；只清栈和打开中的手势，不恢复旧文档。
    this.clearTimelineEditHistory(reason);
    return { ok: true, code: 'schedule-history-cleared', reason, depth: this._scheduleHistory.depth };
  }

  /** W8-7/W8-8c：撤销最近一次已提交的调度事务；多笔事务按栈逆序撤销。 */
  undoScheduleTransaction() {
    this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
    const identityOf = (transaction) => {
      const receipt = transaction && transaction.receipt ? transaction.receipt : null;
      if (!receipt) return null;
      return {
        convergeId: receipt.convergeId || null,
        moverId: receipt.moverId || null,
        walkKey: receipt.walkKey || null,
      };
    };
    if (this._scheduleHistory.canUndo) {
      // 保留 _lastTimelineTransaction 指向刚撤销的事务：历史栈空后旧判据/调试入口仍能拿到
      // TimelineTransaction 自身的 no-undo-snapshot 状态，而不是退化成 no-transaction。
      const top = this._scheduleHistory.undoStack[this._scheduleHistory.undoStack.length - 1] || null;
      const result = this._scheduleHistory.undo();
      if (result && result.ok) result.receiptIdentity = identityOf(top);
      return result;
    }
    const tx = this._lastTimelineTransaction;
    if (!tx) return { ok: false, code: 'no-transaction' };
    const result = tx.undo();
    if (result && result.ok) {
      result.receiptIdentity = identityOf(tx);
      this._lastTimelineTransaction = null;
    }
    return result;
  }

  /** W8-7/W8-8c：重做最近一次撤销的调度事务。 */
  redoScheduleTransaction() {
    this._scheduleHistory = this._scheduleHistory || new ScheduleHistory();
    if (this._scheduleHistory.canRedo) {
      const result = this._scheduleHistory.redo();
      if (result && result.ok) {
        const top = this._scheduleHistory.undoStack[this._scheduleHistory.undoStack.length - 1];
        if (top) this._lastTimelineTransaction = top;
      }
      return result;
    }
    const tx = this._lastTimelineTransaction;
    if (!tx) return { ok: false, code: 'no-transaction' };
    return tx.redo();
  }

  // ===== W8UI-02：普通时间拖拽编辑会话（一次手势一条 undo） =====

  _timelineEditSessionMap() {
    if (!(this._timelineEditSessions instanceof Map)) this._timelineEditSessions = new Map();
    return this._timelineEditSessions;
  }

  _timelineEditHistoryStack() {
    if (!(this._timelineEditHistory instanceof TimelineEditHistory)) {
      this._timelineEditHistory = new TimelineEditHistory();
    }
    return this._timelineEditHistory;
  }

  /**
   * 开始一次合并编辑手势。editKey 必须由 UI 按“一次按下→松手/取消”生成且在拖拽重渲染间稳定。
   * 开始时只保存 before 快照；pointermove 高频调用 previewTimelineEdit，不逐条入历史。
   */
  beginTimelineEdit(editKey, options = {}) {
    const key = String(editKey || '');
    if (!key) return { ok: false, code: 'TIMELINE_EDIT_KEY_REQUIRED' };
    const sessions = this._timelineEditSessionMap();
    if (sessions.has(key)) return { ok: false, code: 'TIMELINE_EDIT_ALREADY_OPEN', editKey: key };
    const session = {
      editKey: key,
      kind: options.kind || 'node-time-move',
      label: options.label || '时间轴移动',
      status: 'open',
      before: captureTimelineState(this),
      after: null,
      dirty: false,
      previewCount: 0,
      startedAt: Date.now(),
    };
    sessions.set(key, session);
    return { ok: true, code: 'timeline-edit-begun', editKey: key, kind: session.kind };
  }

  /** 在同一手势内执行一次高频预览 mutation；只改当前时间线，不提交历史。 */
  previewTimelineEdit(editKey, mutateFn) {
    const key = String(editKey || '');
    const session = this._timelineEditSessionMap().get(key);
    if (!session || session.status !== 'open') {
      return { ok: false, code: 'TIMELINE_EDIT_NOT_OPEN', editKey: key };
    }
    if (typeof mutateFn !== 'function') {
      return { ok: false, code: 'TIMELINE_EDIT_MUTATION_REQUIRED', editKey: key };
    }
    try {
      const result = mutateFn();
      session.dirty = true;
      session.previewCount += 1;
      return { ok: true, editKey: key, previewCount: session.previewCount, result };
    } catch (error) {
      this.cancelTimelineEdit(key, { reason: 'preview-failed' });
      return {
        ok: false,
        code: 'TIMELINE_EDIT_PREVIEW_FAILED',
        editKey: key,
        error: String((error && error.message) || error),
      };
    }
  }

  /** 手势正常结束：有实际状态变化才生成一条可撤销命令；吸附回原值时不入栈。 */
  commitTimelineEdit(editKey, options = {}) {
    const key = String(editKey || '');
    const sessions = this._timelineEditSessionMap();
    const session = sessions.get(key);
    if (!session || session.status !== 'open') {
      return { ok: false, code: 'TIMELINE_EDIT_NOT_OPEN', editKey: key };
    }

    session.after = captureTimelineState(this);
    const changed = session.dirty
      && JSON.stringify(session.before) !== JSON.stringify(session.after);
    if (!changed) {
      sessions.delete(key);
      return { ok: true, committed: false, code: 'timeline-edit-no-change', editKey: key };
    }

    const before = session.before;
    const after = session.after;
    const host = this;
    const command = {
      schema: TIMELINE_EDIT_COMMAND_SCHEMA,
      kind: session.kind,
      label: options.label || session.label,
      editKey: key,
      previewCount: session.previewCount,
      status: 'committed',
      snapshotBefore: before,
      snapshotAfter: after,
      undo() {
        restoreTimelineState(host, before);
        const cleared = invalidateTimelineCaches(host);
        this.status = 'undone';
        return {
          ok: true,
          schema: TIMELINE_EDIT_COMMAND_SCHEMA,
          status: 'undone',
          editKey: key,
          cleared,
        };
      },
      redo() {
        restoreTimelineState(host, after);
        const cleared = invalidateTimelineCaches(host);
        this.status = 'committed';
        return {
          ok: true,
          schema: TIMELINE_EDIT_COMMAND_SCHEMA,
          status: 'committed',
          editKey: key,
          cleared,
        };
      },
    };

    const history = this._timelineEditHistoryStack();
    const commitResult = history.commit(command);
    sessions.delete(key);
    if (!commitResult.ok) return commitResult;
    // W9-01：拖动过程只做高频节点写入，提交成功后统一失效投影/播放缓存；
    // 与 undo/redo/cancel 分支保持同一缓存口径，避免时间线已提交但播放仍读旧宏缓存。
    const cleared = invalidateTimelineCaches(this);
    return {
      ok: true,
      committed: true,
      code: 'timeline-edit-committed',
      editKey: key,
      previewCount: session.previewCount,
      depth: history.depth,
      cleared,
    };
  }

  /** Esc / pointercancel：恢复 begin 前快照并丢弃手势，不产生历史。 */
  cancelTimelineEdit(editKey, options = {}) {
    const key = String(editKey || '');
    const sessions = this._timelineEditSessionMap();
    const session = sessions.get(key);
    if (!session) return { ok: true, cancelled: false, code: 'timeline-edit-not-open', editKey: key };
    let restored = false;
    if (session.dirty) {
      restoreTimelineState(this, session.before);
      invalidateTimelineCaches(this);
      restored = true;
    }
    sessions.delete(key);
    return {
      ok: true,
      cancelled: true,
      restored,
      reason: options.reason || 'user-cancel',
      editKey: key,
    };
  }

  getTimelineEditHistory() {
    return this._timelineEditHistoryStack().depth;
  }

  undoTimelineEdit() {
    const history = this._timelineEditHistoryStack();
    if (!history.canUndo) return { ok: false, code: 'no-timeline-edit-undo' };
    return history.undo();
  }

  redoTimelineEdit() {
    const history = this._timelineEditHistoryStack();
    if (!history.canRedo) return { ok: false, code: 'no-timeline-edit-redo' };
    return history.redo();
  }

  clearTimelineEditHistory(reason = 'timeline-replaced') {
    if (this._timelineEditSessions instanceof Map) this._timelineEditSessions.clear();
    const history = this._timelineEditHistoryStack();
    history.clear();
    return { ok: true, code: 'timeline-edit-history-cleared', reason, depth: history.depth };
  }

  /** W8-11：读取工程 format（缺省 1.45 / 交换 30fps / 导出像素未配置）。 */
  getProjectFormat() {
    this.projectFormat = createProjectFormat(this.projectFormat || {});
    return this.projectFormat;
  }

  setProjectFormat(format) {
    this.projectFormat = createProjectFormat(format || {});
    return this.projectFormat;
  }

  /**
   * W8-8a/b：导出工程文档。宏文本为作者时间线真源，sidecar 保存当前宏白名单未覆盖的调度键。
   * artifacts 可携带最近 shotPlan/schedule 等只读产物；不参与自动回放。
   */
  exportProjectDocument(options = {}) {
    const macroText = options.macroText || this.exportMacroLanguage();
    const sidecar = options.sidecar || extractSchedulingSidecar(this, options.sidecarExtra || {});
    return serializeProjectDocument({
      macroText,
      format: this.getProjectFormat(),
      state: {
        speakerMaps: this.w8SpeakerMaps,
        ...(options.state || {}),
      },
      artifacts: options.artifacts || {},
      name: options.name,
      sidecar,
    });
  }

  /**
   * W8-8a/b：导入工程文档：先走既有宏解析/场景重建，再按稳定 id/字幕指纹合并 sidecar。
   * 注意：本方法只负责数据层；页面调用后仍需执行与 importMacroLanguage 相同的场景重建和 refreshAll。
   */
  /**
   * WP21-W10-4：把上游 combatRelations 提案落到当前时间线已有的攻/防节点上。
   * - 只按 角色轨 + canonical 动作类型 + target 互指 + 时间就近 匹配；
   * - 匹配不唯一/缺失/时间偏差过大 → 跳过并记诊断，不静默错配；
   * - 绑定走 combat-pair-service.bindCombatNodes（自动进入撤销栈 / sidecar / UI / 烘焙底座）。
   */
  applyCombatRelationsFromProposal(relations, options = {}) {
    const result = { applied: [], skipped: [], warnings: [], advisories: [], total: 0 };
    const list = Array.isArray(relations) ? relations : [];
    result.total = list.length;
    if (!list.length) return result;
    const timeTolerance = Number.isFinite(Number(options.timeTolerance)) ? Number(options.timeTolerance) : 0.35;
    const tracks = Array.isArray(this.tracks) ? this.tracks : [];
    const findTrack = (role) => tracks.find((t) => String(t.id) === String(role)) || null;
    const pickNode = (track, nodeId, actionType, targetRole, expectedTime) => {
      const nodes = (track && Array.isArray(track.nodes)) ? track.nodes : [];
      if (nodeId != null) {
        const byId = nodes.find((n) => n && (String(n.id) === String(nodeId) || String(n['nid'] || '') === String(nodeId) || String(n['macroNid'] || '') === String(nodeId)));
        // WP39-B3：nid 锚定优先于动作类型/时间——作者保留 nid 换了招式（feint_lash→wrist_flick）时
        //   稳定身份仍指向同一节点；类型是否变化进入诊断，W10 边元数据由 syncCombatEdgeNodeTypes 同步。
        if (byId) return { node: byId, basis: 'node-id', ...(byId.type !== actionType ? { typeChanged: true, expectedType: actionType } : {}) };
      }
      let candidates = nodes.filter((n) => n && n.type === actionType && String(n.target || '') === String(targetRole));
      let basis = 'type+target+time';
      if (!candidates.length) {
        // WP28-5：导入宏动作未写 target= 时按同 type+时间窗口兜底（角色轨本身已限定攻击者/防守者）
        candidates = nodes.filter((n) => n && n.type === actionType);
        basis = 'type+time';
      }
      if (!candidates.length) return { node: null, reason: 'no-candidate' };
      let best = null;
      for (const n of candidates) {
        const t = Number(n.time ?? 0);
        const gap = Math.abs(t - Number(expectedTime ?? 0));
        if (!best || gap < best.gap) best = { node: n, gap };
      }
      const tol = basis === 'type+time' ? Math.max(timeTolerance, 0.75) : timeTolerance;
      if (!best || best.gap > tol) return { node: null, reason: best ? `time-gap:${best.gap.toFixed(3)}` : 'no-candidate' };
      return { node: best.node, basis };
    };
    for (const rel of list) {
      if (!rel || !rel.attacker || !rel.defender) { result.skipped.push({ relation: rel, code: 'combat-relation-invalid' }); continue; }
      const atkTrack = findTrack(rel.attacker);
      const defTrack = findTrack(rel.defender);
      if (!atkTrack || !defTrack) {
        const code = 'combat-relation-track-missing';
        result.skipped.push({ relationId: rel.id || null, code, attacker: rel.attacker, defender: rel.defender });
        result.warnings.push({ code, message: `找不到角色轨 ${rel.attacker}/${rel.defender}，跳过 W10 提案` });
        continue;
      }
      const atkPick = pickNode(atkTrack, rel.attackNid ?? rel.attackNodeId, rel.attackAction, rel.defender, rel.attackTime);
      const defPick = pickNode(defTrack, rel.defenseNid ?? rel.defenseNodeId, rel.defenseAction, rel.attacker, rel.defenseTime);
      if (!atkPick.node || !defPick.node) {
        const code = 'combat-relation-node-unmatched';
        const msg = `攻防节点未唯一匹配（攻:${atkPick.node ? 'ok' : atkPick.reason} / 防:${defPick.node ? 'ok' : defPick.reason}），跳过 W10 提案`;
        result.skipped.push({ relationId: rel.id || null, code, attack: atkPick.reason || 'ok', defense: defPick.reason || 'ok' });
        result.warnings.push({ code, message: msg });
        continue;
      }
      const bound = bindCombatNodes(this, {
        attackNodeId: atkPick.node.id,
        defenseNodeId: defPick.node.id,
        distance: Number.isFinite(Number(rel.contactDistance)) ? Number(rel.contactDistance) : undefined,
        // 后审计修正：未显式给 distancePreset 时不默认塞 'single' 覆盖已有边的非默认距离档案；
        // 新建边时 createCombatBridge 内部会自行兜底默认 preset。
        distancePreset: (options.distancePreset || rel.distancePreset) || undefined,
        distanceKeys: rel.distanceKeys,
        label: rel.id || rel.factId || 'story-combat',
        metadata: { source: rel.source || 'story-combat-facts', factId: rel.factId || null, relationId: rel.id || null, mode: rel.mode || null, ...(Number.isFinite(Number(rel.defenseShare)) ? { defenseShare: Math.max(0, Math.min(1, Number(rel.defenseShare))) } : {}) },
        useReplaySampler: options.useReplaySampler !== false,
        positionResolver: options.positionResolver,
      });
      if (!bound.ok) {
        result.skipped.push({ relationId: rel.id || null, code: bound.code || 'combat-binding-failed', errors: bound.errors || null });
        result.warnings.push({ code: bound.code || 'combat-binding-failed', message: `W10 绑定失败（${bound.code || 'unknown'}）` });
        continue;
      }
      const boundCardPreset = bound.feasibility?.cardPreset || null;
      result.applied.push({
        relationId: rel.id || null,
        alreadyBound: !!bound.alreadyBound,
        updated: !!bound.updated,
        changedFields: bound.changedFields || null,
        attackNodeId: atkPick.node.id,
        defenseNodeId: defPick.node.id,
        attackTypeChanged: atkPick.typeChanged === true,
        defenseTypeChanged: defPick.typeChanged === true,
        attackBasis: atkPick.basis || 'node-id',
        defenseBasis: defPick.basis || 'node-id',
        edgeId: bound.edge ? bound.edge.id : null,
        feasibility: bound.feasibility ? { status: bound.feasibility.status, message: bound.feasibility.warning?.message || bound.feasibility.message || '' } : null,
        ...(boundCardPreset ? { cardPreset: boundCardPreset } : {}),
      });
      // WP47：显式关系按原合同放行，但若偏离卡片预设表推荐组合，给出旁路诊断而非静默全绿。
      if (boundCardPreset && boundCardPreset.applies && boundCardPreset.match === false) {
        result.advisories.push({
          code: 'weapon-pair-outside-card-preset',
          relationId: rel.id || null,
          attackNodeId: atkPick.node.id,
          defenseNodeId: defPick.node.id,
          attackType: atkPick.node.type,
          defenseType: defPick.node.type,
          recommendedDefenses: boundCardPreset.recommendedDefenses || [],
          message: `显式关系 ${rel.id || ''}（${atkPick.node.type} → ${defPick.node.type}）不在卡片预设推荐组合内，已按显式指定绑定；请确认不是“各挑各的”误配`,
        });
      }
    }
    // WP28-5：显式提案部分未匹配（如 nid 漂移或 target 缺失）时，对未绑节点做幂等自动配对兜底
    // WP39-B4：兜底会“替换”显式关系的意图，必须在结果与告警里报告补绑了几对、哪些显式条目落空，
    //   不能只留下 skipped 让调用方误以为 10/10 显式关系全部落成。
    if (result.skipped.length > 0 && options.autoPairFallback !== false && typeof this.autoBindCombatPairsFromTimeline === 'function') {
      try {
        const fallback = this.autoBindCombatPairsFromTimeline({ source: 'proposal-fallback', timeTolerance: 0.85 });
        result.autoPairFallback = fallback;
        result.fallbackUsed = true;
        const fallbackApplied = Array.isArray(fallback?.applied) ? fallback.applied.length : 0;
        result.fallbackSummary = {
          explicitSkipped: result.skipped.length,
          explicitSkippedIds: result.skipped.map((item) => item.relationId || item.code || 'unknown'),
          autoPaired: fallbackApplied,
          autoPairEdgeIds: Array.isArray(fallback?.edgeIds) ? fallback.edgeIds : [],
        };
        result.warnings.push({
          code: 'explicit-relations-auto-pair-fallback',
          message: `显式攻守关系有 ${result.skipped.length} 条未匹配（${result.fallbackSummary.explicitSkippedIds.join('、')}），已用自动配对兜底补绑 ${fallbackApplied} 对；显式关系未全部按原意落成`,
        });
      } catch (_) { /* 兜底失败保留原诊断 */ }
    }
    this._lastCombatRelationApply = result;
    return result;
  }

  /**
   * WP22-5：宏/算法只排出攻防动作、未给显式 combatRelations 时，按唯一最近接触时刻默认配对。
   * 复用 combat-pair-service.autoBindCombatPairs（同一 W10 底座、撤销栈、sidecar 与预检）。
   */
  autoBindCombatPairsFromTimeline(options = {}) {
    const result = autoBindCombatPairs(this, options);
    this._lastCombatAutoPair = result;
    return result;
  }

  importProjectDocument(input) {
    const doc = parseProjectDocument(input);
    // 历史栈由本方法在工程级清理一次并保留明确 reason；importMacroLanguage 内的通用清理先关闭，
    // 避免“宏替换”和“工程打开”两条语义各清一次、诊断 reason 被覆盖。
    this.importMacroLanguage(doc.macroText, { clearScheduleHistory: false });
    // W8-9d：宏时间线已整体替换，旧工程事务快照不能再撤销到当前节点集合。
    this.clearScheduleHistory('project-document-imported');
    this._w10PairHistory = [];
    this._w11CommandJournal = null;
    this._w9TimingBatchHistory = null;
    if (doc.format) this.setProjectFormat(doc.format);
    // W8-FIX2：旧/简工程可能完全没有 state.speakerMaps。此时必须归一化为空映射，
    // 不能沿用上一工程内存里的说话人映射，否则会把 A→lead 错误带进新打开的工程。
    this.w8SpeakerMaps = normalizeSpeakerMap(doc.state?.speakerMaps || null);
    // W8DATA-01：先按宏重建指纹出迁移规划，再合并 sidecar；legacy id 提升放在合并后，
    // 避免新增 convergeId 改变 sidecar 合并前的相机指纹。提升只改内存，保存后才进入工程文件。
    const identityMigration = planLegacyIdentityMigration(this, doc);
    let merge = { ok: false, warnings: ['sidecar-missing'] };
    if (doc.sidecar) merge = mergeSchedulingSidecar(this, doc.sidecar);
    // WP39-B1：工程 sidecar 保留的 W10 边可能对应宏里已改类型的同 nid 节点，合并后把类型/模式同步回节点真身。
    const w10TypeSync = merge?.w10Combat ? syncCombatEdgeNodeTypes(this) : [];
    applyLegacyIdentityPromotions(this, identityMigration);
    // WP14-E：本工程打开后的状态就是下一次宏重应用的 merge base（宏投影时序 + 已合并 sidecar 字段）。
    this._macroMergeBase = extractSchedulingSidecar(this);
    this._lastIdentityMigration = identityMigration;
    this._lastProjectDocument = {
      schema: doc.schema,
      version: doc.version,
      name: doc.name,
      importedAt: new Date().toISOString(),
    };
    this.invalidatePlaybackCache();
    return {
      ok: true,
      document: this._lastProjectDocument,
      macroWarnings: this.macroWarnings || [],
      sidecarMerge: merge,
      identityMigration,
      speakerMaps: this.w8SpeakerMaps,
      w10TypeSync,
    };
  }

  /**
   * W11 WP08-C2：宏编辑器“应用到当前工程”的命令端入口。
   *
   * 与外部宏导入区分：调用方编辑的是当前工程的宏投影。宏文本承载动作、时间、
   * 镜头和字幕主体，但不承载 node.playback / W9 锁 / W10 edge 等调度扩展；
   * 因此先抽取完整调度 sidecar，宏重建后复用工程打开时的同一合并内核，按稳定 id/指纹恢复。
   * 被用户从宏中删除的节点不会由 sidecar 重建，只进入 missing 诊断。
   */
  applyMacroTextPreservingScheduling(text, options = {}) {
    const schedulingSidecar = extractSchedulingSidecar(this);
    const playbackSidecar = extractPlaybackSidecar(this);
    // WP14-E：三方合并 base 取“上次宏投影/打开后留存”；首次无 base 时退化为旧二方行为。
    const mergeBase = this._macroMergeBase || schedulingSidecar;
    const mergeStrategy = normalizeMacroMergeStrategy(options.mergeStrategy || options.strategy || options.onConflict);
    // 宏整体重建会更换节点 id；旧实体增量/W10 快照不能跨 id 集合撤销。
    // W10 领域 sidecar 仍按指纹合并，但命令日志必须在新事务边界重新开始。
    delete schedulingSidecar.w11CommandJournal;
    this._w11CommandJournal = null;
    this._w10PairHistory = [];
    this._w9TimingBatchHistory = null;
    this._macroMergeBase = null;

    this.importMacroLanguage(text, { clearScheduleHistory: false });
    // 宏整体替换后，旧 W8 节点事务不能撤销到新 id 集合；与工程打开路径一致，在工程级清一次。
    this.clearScheduleHistory(options.scheduleHistoryReason || 'macro-reapplied-scheduling-merge');

    const mergeOptions = {
      onConflict: mergeStrategy === 'drop-sidecar' ? 'drop-sidecar' : 'report-only',
      mergeStrategy,
      baseSidecar: mergeBase,
    };
    const sidecarMerge = mergeSchedulingSidecar(this, schedulingSidecar, mergeOptions);
    // 稀疏 playback 再合并一次是幂等的，但能给 UI/CLI 提供只针对播放策略的精确匹配/未匹配计数，
    // 避免把 W9/W10/字幕记录的缺失混报成“播放策略丢失”。
    // WP09-D：冲突只在完整合并中报告一次；drop-sidecar 必须同样作用于 playback 稀疏合并，
    // 否则被跳过的 playback 会被第二次合并幂等补回。
    const playbackMerge = mergeSchedulingSidecar(this, playbackSidecar, {
      onConflict: mergeOptions.onConflict,
      mergeStrategy,
      reportConflicts: false,
    });
    // WP39-B1：sidecar 合并按 nid/指纹复用了旧 W10 边；若宏里同 nid 节点已换招式类型，
    //   先把边的 attackType/defenseType/engagementMode 与节点类型同步、作废旧烘焙，再走显式关系与补齐。
    let w10TypeSync = [];
    try { w10TypeSync = syncCombatEdgeNodeTypes(this); } catch (_) { w10TypeSync = []; }
    if (w10TypeSync.length) {
      this.macroWarnings = [...(Array.isArray(this.macroWarnings) ? this.macroWarnings : []),
        `W10 配对元数据已随节点类型同步 ${w10TypeSync.length} 条`];
    }
    // WP28-5：三条宏导入路径统一在此落 W10 配对边（显式 combatRelations 优先，未配对余量走 autoBind 幂等补齐）。
    let combatProposal = null;
    let combatAutoPair = null;
    try {
      if (Array.isArray(options.combatRelations) && options.combatRelations.length) {
        combatProposal = this.applyCombatRelationsFromProposal(options.combatRelations, { timeTolerance: 0.75 });
      }
      if (options.autoPairCombat !== false && typeof this.autoBindCombatPairsFromTimeline === 'function') {
        combatAutoPair = this.autoBindCombatPairsFromTimeline({ source: options.autoPairSource || 'macro-apply', timeTolerance: 0.85 });
      }
      if ((combatProposal?.warnings?.length || combatAutoPair?.warnings?.length)) {
        const extra = [
          ...(combatProposal?.warnings || []).map((w) => w.message || w.code),
          ...(combatAutoPair?.warnings || []).map((w) => w.message || w.code),
        ];
        this.macroWarnings = [...(Array.isArray(this.macroWarnings) ? this.macroWarnings : []), ...extra];
      }
    } catch (combatErr) {
      this.macroWarnings = [...(Array.isArray(this.macroWarnings) ? this.macroWarnings : []), 'W10 自动配对异常：' + String(combatErr?.message || combatErr)];
    }
    // WP14-E：本次宏应用完成后的宿主状态成为下一次宏重应用的 merge base。
    this._macroMergeBase = extractSchedulingSidecar(this);
    this._syncW10Contacts?.();
    this.invalidatePlaybackCache?.();

    return {
      ok: true,
      tracks: this.tracks,
      macroWarnings: this.macroWarnings || [],
      sidecarMerge,
      playbackMerge,
      combatProposal,
      combatAutoPair,
      w10TypeSync,
    };
  }

  /** 第289轮：播放宏相机事件的覆盖优先级——**唯一裁决点**。
   *  为什么必须在这里补：执行层 camera_cut 每命中就 hardCut，而 hardCut 首行会清空
   *  activeAction / followTarget（js/cinematic.js:503），所以「后执行的彻底获胜」，
   *  持续通道（orbitalFollow / follows）抢不回画面 ⇒ 谁排在数组后面谁赢。
   *  现状（实测）：优先级 = tracks[] 顺序的副作用，人物是 C>B>A（与期望相反），
   *  且增删/重排角色会静默换镜头。这里把它变成显式规则：
   *    · 副本 / 自由机位副本（copyOf 或 lane>0）→ 100+lane ⇒ F4 最高、F1~F4 全压过人物
   *    · 人物挂载镜头（attachTo）→ 10+(人物轨数-idx) ⇒ 轨道靠前者最后执行 ⇒ A>B>C（旧行为恰好相反：最后添加的那条赢）
   *    · 其余（lane0 自由镜头）→ 50 ⇒ 仍高于全部人物挂载
   *  只改**播放宏**，不动 buildMacro / exportMacroLanguage（与 _filterInvalidCopies 同一边界，
   *  否则「排序」会变成「改写用户数据」）。零新字段、零执行层改动。 */
  _orderCameraEvents(macro) {
    if (!macro || !Array.isArray(macro.camera) || !macro.camera.length) return macro;
    const tracks = Array.isArray(this.tracks) ? this.tracks : [];
    const n = tracks.length;
    const rankOf = (c) => {
      if (!c) return 50;
      const lane = Number(c.lane);
      if (c.copyOf || (Number.isFinite(lane) && lane > 0)) return 100 + (Number.isFinite(lane) ? lane : 0);
      if (c.attachTo) {
        // attachTo 指的是**动作节点 id**，不是轨 id：要在各轨 nodes 里找它归属哪条人物轨
        const idx = tracks.findIndex(t => (t.nodes || []).some(nd => nd && nd.id === c.attachTo));
        if (idx < 0) return 50;   // 【第292轮】悬空 attachTo 回落默认 rank（原 Math.max(idx,0) 误归首轨最高权）
        return 10 + (n - idx);
      }
      return 50;
    };
    macro.camera = macro.camera
      .map((c, i) => {
        const t = Number(c && c.time);
        return { c: c, i: i, t: Number.isFinite(t) ? t : 0, r: rankOf(c) };
      })
      .sort((a, b) => (a.t - b.t) || (a.r - b.r) || (a.i - b.i))
      .map(x => x.c);
    return macro;
  }

  /** 1-2（第247轮 B7）：播放前剔除失效副本（orphan / out_of_range）。
   *  只过滤**播放宏**——buildMacro / exportMacroLanguage 必须原样保留，
   *  否则「停播」就变成「删用户数据」，与 5-4（宏文本只标记不改字节）直接冲突。
   *  判据复用 evaluateCopyValidity（G-07 唯一判据），不另写一套。 */
  _filterInvalidCopies(macro) {
    if (!macro || !Array.isArray(macro.camera)) return macro;
    const before = macro.camera.length;
    macro.camera = macro.camera.filter((c) => {
      if (!c.copyOf) return true;
      // WP20-7b：coverage 切镜的 nodeId 归属回查收口到 evaluateCopyValidity 单一判据。
      return this.evaluateCopyValidity(c).ok;
    });
    const removed = before - macro.camera.length;
    if (removed > 0) {
      console.warn(`[CutPlayer] 播放跳过 ${removed} 条失效机位副本（宏文本与编辑态数据保留）`);
    }
    return macro;
  }

  /** 1-1（第247轮 B7）：界面读「现在第几层、源自谁」的唯一入口。
   *  由执行层在 camera_cut 分支写入（js/cinematic.js 的 camera_cut 分支）；
   *  返回 null 表示当前镜头不是副本（基准层或普通硬切）。 */
  getActiveCamIdentity() {
    return this.activeCamIdentity || null;
  }

  /**
   * 第86轮：自动补足移动。
   * 第89轮重构：不再只对「两个固定动作」补足，而是对「任意相邻动作」做空间衔接——
   * 每个动作有「发生位置」与「结束位置」：
   *   移动动作(walk/run)：发生=path起点，结束=path终点；
   *   固定动作：发生=结束=position（角色原地做动作）。
   * 按时间顺序，若「上一个动作的结束位置」与「下一个动作的发生位置」有距离(>0.6)，
   * 且时间有间隙(>0.3s)，则插入自动 walk（findPath 绕建筑），把角色真实送过去。
   * 这样无论「移动→固定」「固定→移动」「固定→固定」「移动→移动」，位置链都闭环，
   * 角色永远在正确的空间位置做动作，而不是瞬移/在错误位置做动作。
   * 注入的 walk 带 _autoMove 标记，不进宏语言文本（不进 buildMacro 原始输出）。
   */
  _injectAutoMove(macro) {
    if (!macro || !macro.characters) return macro;
    const y = this.surfaceY !== undefined ? this.surfaceY : 0;
    for (const char of macro.characters) {
      const acts = [...(char.actions || [])].sort((a, b) => a.time - b.time);
      if (!acts.length) continue;
      const isMove = a => isMovementType(a.type);
      // 计算某个动作的「发生位置」[x,y,z]（角色在动作开始时应处的位置）
      const startPosOf = (a) => {
        if (isMove(a) && a.path && a.path.length) return a.path[0];
        if (a.position) return a.position;
        return null;
      };
      // 计算某个动作的「结束位置」[x,y,z]（角色在动作结束后所处的位置）
      const endPosOf = (a) => {
        if (isMove(a) && a.path && a.path.length) return a.path[a.path.length - 1];
        if (a.position) return a.position;
        return null;
      };
      // 上一动作的结束位置（若无，则用角色出生点作为「当前位置」起点）
      const charSpawn = char.position || [0, y, 0];
      let curEnd = charSpawn;
      const out = [];
      for (let i = 0; i < acts.length; i++) {
        const a = acts[i];
        const sp = startPosOf(a);
        // 若当前动作的发生位置与「上一结束位置」有距离，且有时间间隙 → 补足 walk
        if (sp && curEnd) {
          const dx = sp[0] - curEnd[0], dz = sp[2] - curEnd[2];
          const dist = Math.sqrt(dx * dx + dz * dz);
          if (dist > 0.6) {
            const gap = a.time - (i === 0 ? 0 : (acts[i - 1].time + (acts[i - 1].duration ?? 2)));
            // 时间间隙 = 本动作开始时间 - 上一动作结束时间；首个动作 = 从 0 开始
            if (gap > 0.3) {
              const path = this._buildWalkPath(curEnd[0], curEnd[2], sp[0], sp[2]);
              // 第89轮：用折线累加长度反推 speed（寻路绕建筑多折点，不能用直线距离）
              let pathLen = 0;
              for (let k = 1; k < path.length; k++) {
                pathLen += Math.hypot(path[k][0] - path[k - 1][0], path[k][2] - path[k - 1][2]);
              }
              const speed = pathLen > 0 ? pathLen / gap : 3;
              // 第43轮 走/跑判定（工单-第43轮 D5）：自动补足的移动按距离分档——
              //   距离超过 AUTO_RUN_DIST(8 格) ⇒ 跑（walk 舒适 3 格/s，8 格需 2.7s+，
              //   一般镜头间隙装不下，跑更自然且 speed 钳到跑速上限 5）；
              //   其余 ⇒ 走（speed 钳到步速上限 3，避免为赶时间出现竞走滑步）。
              //   显式 walk/run 事件不受此判定影响（用户显式选择优先）。
              const AUTO_RUN_DIST = 8;
              const isAutoRun = dist > AUTO_RUN_DIST;
              // 【第50轮·P0 修 R7】删除假钳制：speed 字段在播放期被 characters.js _startPath
              //   用「总长/duration」反推覆盖（effSpeed），原来的 Math.min 从未生效（死值）。
              //   按工单 §5.7 / D1=A（只提示）：写真实速度，超限时 console.warn 告警，
              //   让"瞬移感"可被探针抓取。超限的真解在预算提示（P2），不在此静默改数据。
              //   【第51轮·P2 修正 L6】上一轮这里写「半径约束保证位移动作自身距离不变 ⇒ 速度不变」
              //   —— 这句是**错的**，已实测推翻：半径锁锁的是**直线距离**，播放走的是**BFS 折线**。
              //   实测 R=7.21 直线 → 绕墙后折线 7.9 → 2.5s ⇒ 3.2 格/s（超步速上限 3）。
              //   正确口径：直线距离不变；折线长度可能变长，超预算由状态条提示，绝不静默。
              //   结构性根因在 characters.js 的 effSpeed = 总长/duration（速度是从属量），
              //   真解见工单 §4.3 INV-2：duration × V_MAX ≥ 折线长（拉时长，不是提速度）。
              const speedCap = isAutoRun ? 5 : 3;
              if (speed > speedCap) {
                console.warn(`[位移] 补走超速：路径 ${pathLen.toFixed(1)}格 / 间隙 ${gap.toFixed(1)}s = ${speed.toFixed(1)}格/s，超${isAutoRun ? '跑' : '步'}速上限 ${speedCap}（播放期由时长反推，视觉近似瞬移）`);
              }
              out.push({
                time: i === 0 ? 0 : (acts[i - 1].time + (acts[i - 1].duration ?? 2)),
                type: isAutoRun ? 'run' : 'walk',
                nodeId: null,
                duration: gap,
                path: path,
                speed,
                intensity: 1.0,
                _autoMove: true,
              });
            }
          }
        }
        out.push(a);
        curEnd = endPosOf(a) || sp || curEnd;
      }
      char.actions = out.sort((a, b) => a.time - b.time);
    }
    return macro;
  }

  /** 播放时间线 */
  play() {
    this.stop();
    const macro = this._buildPlayMacro();
    const events = macroToTimeline(macro);
    this._attachPlaybackPolicies(events);

    // 重置状态
    this.characterMgr.clear();
    // 【第129轮】清理「编辑态替身」——小地图编辑期间会在 player.scene 里挂 __editChar_* 替身，
    //   它们不属于 characterMgr（否则会被上面的 clear() 顺手清掉，无法跨播放存活）。
    //   不清理则播放态真身与替身重影（同一位置两个人）。用 window 钩子解耦：
    //   cut-player.js 不反向依赖 cut-player.html 的模块作用域。
    if (typeof window !== 'undefined' && typeof window._clearEditCharacters === 'function') {
      window._clearEditCharacters();
    }
    this.cameraCtrl.stop();
    this.subtitleSystem.hide();

    // 场景签名变了才重建（含 type/time/fog/weather/particles + 影棚数据指纹）
    const scene = macro.scene || {};
    const sceneSig = this._sceneSig(scene);
    if (this._lastSceneSig !== sceneSig) {
      this._generateScene(scene.type || 'plains', scene);
      this._lastSceneSig = sceneSig;
    }
    this.camTarget.set(0, this.surfaceY + V4_BODY.MID_ABOVE_FEET, 0);

    this.timeline.load(events);
    this.timeline.onComplete = () => {
      this.isPlaying = false;
      this.isPaused = false;
      // 播放结束 → 画面淡出到黑屏（收尾黑场）
      this.fadeToBlackOnComplete();
      if (this.onStateChange) this.onStateChange('complete');
    };
    // 镜头事件接管标志：camera_* 事件触发后，手动轨道相机让位直到播放结束。
    // 关键：camera_cut/hardCut 不设 activeAction（一次性设置相机），若无此标志，
    // 下一帧 _updateCamera 会用手动相机覆盖硬切结果。
    this._cameraDriven = false;
    this.timeline.onEvent = (event) => {
      if (event?.action?.type && String(event.action.type).startsWith('camera_')) {
        this._cameraDriven = true;
      }
      // ★ 第88轮真机补正：lookHeight 回喂跨 realm 桥——嵌入 index 时，camera_cut 已由执行层
      //   记入本 realm 的 shot-critic；把最新记录按事件时刻转发父页（父页消费重算 __shotCritic）。
      if (event?.action?.type === 'camera_cut' && typeof window !== 'undefined'
          && window.parent && window.parent !== window) {
        const recs = getExecutedLookHeights();
        const last = recs.length ? recs[recs.length - 1] : null;
        if (last) {
          try {
            window.parent.postMessage(
              { type: 'cut-player:look-height', time: event.time, h: last.h },
              window.location.origin
            );
          } catch (e) {}
        }
      }
    };
    this.timeline.play();

    this.isPlaying = true;
    this.isPaused = false;
    this.clock.start();
    if (this.onStateChange) this.onStateChange('playing');
    console.log('[CutPlayer] 播放开始，事件数:', events.length);
    return events;
  }

  pause() {
    if (this.isPlaying && !this.isPaused) {
      // 正常暂停 = 打断节点循环（小地图循环预览不跨暂停存活）
      this.clearClipLoop();
      this.isPaused = true;
      this.timeline.pause();
      if (this.onStateChange) this.onStateChange('paused');
    }
  }

  resume() {
    if (this.isPlaying && this.isPaused) {
      this.isPaused = false;
      this.timeline.resume();
      if (this.onStateChange) this.onStateChange('playing');
    }
  }

  /** 【2026-12-29 小地图节点循环】设置区间循环 [start,end]；播放中到 end 自动回卷到 start。 */
  setClipLoop(start, end, meta) {
    const a = Number(start), b = Number(end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b - a < 0.05) return null;
    const s = Math.max(0, a);
    this._clipLoop = Object.assign({ start: s, end: Math.max(s + 0.05, b) }, meta || {});
    if (this.timeline) this.timeline.holdCompleteUntil = Infinity;
    return Object.assign({}, this._clipLoop);
  }

  /** 清除区间循环；默认恢复时间线原有的“事件放完即完成”判定。 */
  clearClipLoop() {
    this._clipLoop = null;
    if (this.timeline) this.timeline.holdCompleteUntil = null;
  }

  getClipLoop() {
    return this._clipLoop ? Object.assign({}, this._clipLoop) : null;
  }

  /** 循环回卷：重建到区间起点并保持播放态（不触发 paused/complete，不落黑场）。 */
  _wrapClipLoop() {
    const lp = this._clipLoop;
    if (!lp || this._inClipLoopWrap) return;
    this._inClipLoopWrap = true;
    try {
      this.seek(lp.start);
      this.isPlaying = true;
      this.isPaused = false;
      this.timeline.holdCompleteUntil = Infinity;
      this.timeline.play();
      this.clock.start();
    } finally {
      this._inClipLoopWrap = false;
    }
  }

  stop() {
    this.clearClipLoop();
    this.isPlaying = false;
    this.isPaused = false;
    this.timeline.stop();
    this.characterMgr.clear();
    // WP35-03：停止/重播时清理动态特效粒子（保留环境粒子），避免上一轮未消散火星残留到下一次播放
    if (this.particleSystem) {
      if (typeof this.particleSystem.clearDynamic === 'function') this.particleSystem.clearDynamic();
      else this.particleSystem.clear();
    }
    this.cameraCtrl.stop();       // 清除镜头动作，交还手动轨道相机
    this._cameraDriven = false;   // 清除镜头接管标志
    this.subtitleSystem.hide();
    // 回到编辑态：清除播放结束的黑屏遮罩，恢复画面可视化
    // （play() 首行会调用 stop()，故重播时无需额外清除）
    this.clearEndFade();
    if (this.onStateChange) this.onStateChange('stopped');
  }

  /**
   * 播放结束淡出到黑屏（电影式收尾）。
   * 若编排中已含 fade_out 事件使画面此刻本就是黑的，则跳过，避免重复淡出。
   * @param {number} duration - 淡出时长（秒）
   */
  fadeToBlackOnComplete(duration = this.endFadeDuration) {
    if (!this.fadeEffect) return;
    if (this.fadeEffect.state === 'faded') return;
    this.fadeEffect.fadeOut(duration);
  }

  /** 立即清除黑屏遮罩，恢复画面可见（编辑/重播/seek 回看时用） */
  clearEndFade() {
    if (!this.fadeEffect) return;
    this.fadeEffect.hide();
  }

  /**
   * 跳转到指定时间点（seek）—— 补齐「时间线只能顺序播放、无法回看/快进」的缺口。
   * 复用 play() 的场景构建 + 事件加载，再调用 timeline.seek(t) 定位，
   * 使场景状态与正常播放到 t 时一致。之后 resume() 从该点继续。
   * @param {number} time - 目标时间（秒）
   */
  seek(time) {
    // 用户主动 seek = 打断循环；循环内部回卷（_inClipLoopWrap）保留区间。
    if (!this._inClipLoopWrap) this.clearClipLoop();
    const macro = this._buildPlayMacro();
    const events = macroToTimeline(macro);
    this._attachPlaybackPolicies(events);

    // 重置状态（同 play()，但不自动开始播放）
    this.characterMgr.clear();
    // WP35-03：seek 清场动态粒子（保留环境粒子），后续 timeline.seek 仅按寿命恢复仍存活余烬
    if (this.particleSystem) {
      if (typeof this.particleSystem.clearDynamic === 'function') this.particleSystem.clearDynamic();
      else this.particleSystem.clear();
    }
    this.cameraCtrl.stop();
    // 【第280轮】seek 是「重新定位」：身份必须归零，再由执行层按新时间重写。
    //   原缺陷（P279 A5/A6 实测）：seek 到没有任何 camera_cut 的区间（如 t=0.5），执行层无事件可跑，
    //   activeCamIdentity 保留上一次的值 ⇒ 时间轴高亮着上一层，界面显示的层号与画面不一致。
    //   B7 只在「普通 cut」分支写了显式 null，管不到「这一段压根没有镜头事件」。
    this.activeCamIdentity = null;
    this.subtitleSystem.hide();
    // 拖动进度条回看时必须看到画面：清除上一次播放结束残留的黑屏
    this.clearEndFade();

    const scene = macro.scene || {};
    const sceneSig = this._sceneSig(scene);
    if (this._lastSceneSig !== sceneSig) {
      this._generateScene(scene.type || 'plains', scene);
      this._lastSceneSig = sceneSig;
    }
    this.camTarget.set(0, this.surfaceY + V4_BODY.MID_ABOVE_FEET, 0);

    this.timeline.load(events);
    this.timeline.onComplete = () => {
      this.isPlaying = false;
      this.isPaused = false;
      // 播放结束 → 画面淡出到黑屏（收尾黑场）
      this.fadeToBlackOnComplete();
      if (this.onStateChange) this.onStateChange('complete');
    };
    this._cameraDriven = false;
    this.timeline.onEvent = (event) => {
      if (event?.action?.type && String(event.action.type).startsWith('camera_')) {
        this._cameraDriven = true;
      }
      // ★ 第88轮真机补正：lookHeight 回喂跨 realm 桥——嵌入 index 时，camera_cut 已由执行层
      //   记入本 realm 的 shot-critic；把最新记录按事件时刻转发父页（父页消费重算 __shotCritic）。
      if (event?.action?.type === 'camera_cut' && typeof window !== 'undefined'
          && window.parent && window.parent !== window) {
        const recs = getExecutedLookHeights();
        const last = recs.length ? recs[recs.length - 1] : null;
        if (last) {
          try {
            window.parent.postMessage(
              { type: 'cut-player:look-height', time: event.time, h: last.h },
              window.location.origin
            );
          } catch (e) {}
        }
      }
    };

    // 定位到目标时间（重放 t 前事件 + 快进持续动作）
    this.timeline.seek(time);
    // W10：seek 同步落一次接触补偿；rAF 暂停态也会幂等刷新，但 headless/取帧不依赖 rAF。
    this._applyW10CombatFrame(time);

    // seek 后若 t 前有 camera 事件，接管相机，避免手动轨道相机覆盖 seek 结果
    const hasCameraBefore = events.some(e => e.time <= time && String(e.action?.type).startsWith('camera_'));
    if (hasCameraBefore) this._cameraDriven = true;

    // seek 后处于「时间线已加载、暂停在 t 点」状态。
    // 注意：isPlaying 必须为 true，否则 resume() 的前置条件（isPlaying && isPaused）不满足，
    // 导致 seek 后无法续播（这是一个已修复的 bug：此前误设为 isPlaying=false）。
    this.isPlaying = true;
    this.isPaused = true;
    if (this.onStateChange && !this._inClipLoopWrap) this.onStateChange('paused');
    console.log('[CutPlayer] seek 到', time.toFixed(2) + 's，事件数:', events.length);
    return events;
  }

  /** 导出当前时间线为宏语言文本 */
  exportMacroLanguage() {
    const macro = this.buildMacro();
    return macroToLanguage(macro);
  }

  /**
   * 从宏语言文本导入（解析为时间线）。
   * W8-FIX2：可选第二参 { clearScheduleHistory, scheduleHistoryReason } 控制调度历史清理；
   * 仍保留单参方法签名，兼容静态判据按方法名与首参文本截取函数体。
   */
  importMacroLanguage(text) {
    // W6e：宏导入边界强制补走位（幂等；无 reverse_close 标记的旧宏逐字节不变）。
    const otsWalk = injectOtsTightWalkIntoMacro(text);
    this._lastOtsWalkInserted = (otsWalk && otsWalk.changed) ? otsWalk.inserted.length : 0;
    if (otsWalk && otsWalk.changed) text = otsWalk.text;
    this.macroWarnings = []; const macro = parseMacroLanguage(text); this.macroWarnings = macro.warnings || [];   // 【L4/L19】入口先清（解析抛异常时不留上一工程的告警），解析后透传。本行刻意不拆：拆行会推漂 8 条 P247 锚点
    // 保存场景参数（type/time/fog/weather/particles/duration/rate），供播放时应用环境效果
    if (macro.scene) {
      this.sceneType = macro.scene.type || 'plains';
      this.sceneParams = {
        type: macro.scene.type || 'plains',
        ...(macro.scene.studio === true ? { studio: true } : {}),
        time: macro.scene.time || 'day',
        fog: macro.scene.fog,
        weather: macro.scene.weather,
        particles: macro.scene.particles,
      };
      // 尾帧：场景段 duration= 还原为 tailDuration（手动总时长锚点）
      this.tailDuration = (macro.scene.duration != null && macro.scene.duration > 0) ? macro.scene.duration : null;
      // 全局播放倍率：场景段 rate= 还原（缺省 1.0）
      this.rate = (macro.scene.rate != null) ? macro.scene.rate : 1.0;
    }
    // 【路径 D · 第275轮 L4fix】跨工程清表：_camOriginalParams 是「动作首次获镜头时的快照」侧表，
    //   导入 = 换工程，旧工程快照不得顶替新节点（E1-7：双方同 nid 时下方「缺失才写」被跳过
    //   ⇒ restoreCameraOriginal 用旧工程参数回填新节点）。与 tracks/cameraTrack 同权重建。
    this._camOriginalParams = {};
    // W9 时间锁/手工覆盖属于上一工程；导入宏=换工程，先清空，随后由工程 sidecar 按稳定 id 恢复。
    this._w9TimingOverrides = null;
    // WP39-A1：W10 攻守边/桥也属于上一工程；导入宏=换工程，旧边挂在新节点 id 上就是幽灵边。
    //   先清空，随后由工程 sidecar.w10Combat 或本轮显式 combatRelations 重新落边（autoBind 只在不声明关系时兜底）。
    this._w10Combat = null;
    this._w10PairHistory = [];
    // 【第30轮·W14-2】换工程清播放态真身：导入此前只清 tracks/cameraTrack/_camOriginalParams，
    //   characterMgr 里旧内容播放/seek 残留的真身不被清 ⇒ 旧人物幽灵模型永久留场
    //   （第30轮实测：3 人→2 人导入后场景仍 3 模型，幽灵 C 与轨道集合不一致）。
    //   编辑态替身不在本类清：由小地图 syncEditCharacters 的 want-集合自理（refreshAll 触发）。
    if (this.characterMgr && typeof this.characterMgr.clear === 'function') {
      this.characterMgr.clear();
    }
    this.tracks = [];
    // 动作节点 id 重映射：旧 nodeId → 新 nodeId（导入时重建节点会重新生成 id，
    // 但镜头段 attachTo / 依赖边 from/to 引用的是旧 id，必须重映射，否则往返后挂载镜头/依赖边变成孤儿）。
    // 【路径 C · 第275轮 L4fix】Map（非裸对象）：`{}` 带原型链，attachTo=constructor / copyOf=__proto__
    //   等原型键（nid= 正则 [\w-]+ 放行）会读出 Object.prototype 成员（truthy）⇒ 映射被污染
    //   （E1-6：挂载镜头静默丢弃 / Object.prototype 写进 node.copyOf）。Map.get 只命中显式
    //   写入的键，且 has() 能区分「命中」与「兜底」——这是 E1-5 误绑防线的前提。
    const nodeIdMap = new Map();
    // 【路径 A/B · 第275轮 L4fix】id 占用表 + 引用保留集：
    //   · usedIds：本批已分配的节点 id；重复 oldId ⇒ 后者改名 oldId+'-d'+n（保数据+点名，X-2 姿态）；
    //   · reserved：镜头段 attachTo/copyOf 引用的旧 id，新生 id 一律不得占用（堵 E1-5 撞车的根）；
    //   · genId 带单调序号 ⇒ 同毫秒+同随机也不会自撞、do-while 必然终止（E1-4 生日撞车归零）。
    const usedIds = new Set();
    const reserved = new Set();
    for (const cam of (macro.camera || [])) {
      if (cam.attachTo) reserved.add(cam.attachTo);
      if (cam.copyOf) reserved.add(cam.copyOf);
    }
    let genSeq = 0;
    const genId = (prefix) => {
      let id;
      do {
        id = prefix + Date.now().toString(36) + '_' + (genSeq++).toString(36) + Math.random().toString(36).slice(2, 6);
      } while (usedIds.has(id) || reserved.has(id));
      usedIds.add(id);
      return id;
    };
    /** 认领旧 id：先声明者得名；撞已有 ⇒ 返回 oldId+'-d'+n（n 递增至未占用），保数据不覆盖 */
    const claimId = (oldId) => {
      if (!usedIds.has(oldId)) { usedIds.add(oldId); return oldId; }
      let n = 1, cand;
      do { cand = oldId + '-d' + n; n++; } while (usedIds.has(cand) || reserved.has(cand));
      usedIds.add(cand);
      return cand;
    };
    for (const char of macro.characters) {
      const track = {
        id: char.id,
        skin: char.skin || 'hero',
        skinExplicit: char.skinExplicit === true,
        // 【v4 换装】宏 → 轨道：没有该字段的旧宏解析后拿默认值（none / 0），
        //   与旧版行为一致（旧版也没有这个概念）。
        garment: char.garment || 'none',
        outfitState: typeof char.outfitState === 'number' ? char.outfitState : 2,
        // 【素体三型 · 第36轮】宏 → 轨道：body 缺省 auto（旧宏无该键 → 原有素体）。
        body: char.body || 'auto',
        position: char.position || [0, 0, 0],
        visible: char.visible !== false,   // 第84轮：隐藏勾选状态往返还原
        nodes: [],
      };
      for (const act of char.actions) {
        // 第86轮：移动类归 movement；pose 归 pose；intensity>1 归 exaggerated；否则 standard
        // 第61轮：武器动作按 node-registry stance 归 weapon_attack/weapon_defense（漏了则
        // 宏导入的武器节点落 standard ⇒ 配色错 + 汇流 stance 校验失效）
        const category = isMovementType(act.type) ? 'movement'
          : act.type === 'pose' ? 'pose'
          : (_categoryOf(act.type) !== 'standard' ? _categoryOf(act.type)
            : (act.intensity > 1 ? 'exaggerated' : 'standard'));
        // 保留 act.nodeId（若有）作为稳定 id，否则生成新 id；并记录旧→新映射供 attachTo/依赖重映射
        // 序列组标记 seqGroup 优先于 nodeId：pose 序列展开的首个关键帧带 seq=原节点id，
        // 用它作为代表节点的稳定 id，使挂载镜头 attachTo=原节点id 能重映射到该节点
        // （普通动作无 seqGroup，仍走 nodeId，行为零变化）。
        // 【路径 A · 第275轮 L4fix】重复 oldId 不再同 id 双节点（findNode first-match 幽灵）：
        //   先声明者得名，后来者改名 oldId+'-d'+n 并点名 warn（宏文本重复 nid= 是输入侧病，
        //   导入侧保全两份数据、可诊断，与 X-2「保数据+点名」同姿态）。
        const oldId = act.seqGroup || act.nodeId || null;
        let id;
        if (oldId) {
          id = claimId(oldId);
          if (id !== oldId) {
            console.warn(`[CutPlayer] 导入告警：动作节点 nid=${oldId} 在本批内重复声明，本节点已改名 ${id}（保数据；attachTo/copyOf=${oldId} 仍映射到先声明者）`);
            this.macroWarnings.push({ line: `（人物${char.id}）${act.time ?? 0}s ${act.type || '动作'} nid=${oldId}`, time: act.time ?? 0, type: act.type || 'action', key: 'nid', reason: 'duplicate-nid', detail: `动作节点 nid=${oldId} 在本批内重复声明，本节点已改名 ${id}（保数据；attachTo/copyOf=${oldId} 仍映射到先声明者）` });
          }
        } else {
          id = genId('n');
        }
        // WP19：显式时长、walk/run path-speed 与旧宏 2s 兼容兜底统一走
        // duration-contract，避免导入器、projection/CLI 和生成出口各算一份。
        const durationResolution = resolveImportedActionDuration(act.type, act);
        const importDur = durationResolution.duration;
        const node = {
          id,
          characterId: char.id,
          type: act.type,
          category,
          time: act.time || 0,
          duration: importDur,
          durationSource: durationResolution.source,
          // 【r253·项1】显式 0 是合法值（intensity 0=不用力/冷淡；pose transition 0=硬切），
          //   必须用空值合并 ?? 而非 truthy ||：后者把显式 0 兜底成默认（0→1.0 / 0→0.35）。
          //   undefined（宏行未写）仍走默认，行为与改前一致。
          intensity: act.intensity ?? 1.0,
          joints: act.joints || null,
          transition: act.transition ?? 0.35,
          transitionEasing: 'easeInOutCubic',
          blend: act.blend,
          // r253·项3：blend2d（2D移动混合坐标{x,y}）此前只在宏动作对象层存在，
          // 导入重建节点时被丢弃 ⇒ buildMacro 再导出时拿不到 ⇒ 执行层 setMoveBlend2D
          // 永不被调用。此处补落点，与 buildMacro 出口腿对称，打通 宏文本→节点→宏对象→执行。
          blend2d: act.blend2d ?? null,
          // 【L36-B】显式 prop 覆盖键（五键）导入落点：与 buildMacro 出口腿对称。
          //   macroToTimeline 从宏动作对象读（本分支 act.propOverrides 原样在），
          //   编辑态节点重导出/重播走 node.propOverrides → buildMacro 回搬 → 同一展开。
          propOverrides: act.propOverrides ?? null,
          // 【W10 实测修复 20261222】宏文本不序列化节点 label，旧导入恒写英文 type，
          // 重开后时间线与 W10 面板从「掷剑/踢挡」退化为 throw_light/parry_kick。
          // 与 addNode 的 actionDef.label || 注册表中文名 || type 同口径兜底。
          label: act.label || getActionMeta(act.type)?.cn?.[0] || act.type,
          triggers: [],
        };
        // 移动类的移动路径（归一化为数组：宏语言里 path 是 "x,y,z;x,y,z" 字符串，
        // 导入后统一转回 [[x,y,z],...] 数组，与小地图/寻路/播放链路一致）
        if (act.path) {
          if (typeof act.path === 'string') {
            node.path = act.path.split(';').map(p => p.trim().split(',').map(Number));
          } else if (Array.isArray(act.path)) {
            node.path = act.path.map(p => Array.isArray(p) ? [...p] : p);
          }
        }
        // 第91轮：一次性移动动作标记回写（导入不丢 oneshot/animState/variant）
        // oneshot/animState 是「派生字段」（由 type 唯一确定），导入时从 type 自动推导，
        // 无需在宏语言里显式序列化（避免冗余、保证单一事实来源=type）。
        if (isOneShotMoveType(node.type)) {
          node.oneshot = true;
          const ANIM_STATE = { fly: 'flying', leap_fwd: 'leap_forward', leap_back: 'leap_backward', slide: 'slide_landing' };
          node.animState = ANIM_STATE[node.type] || null;
        }
        if (act.variant !== undefined) node.variant = act.variant;
        // 第86轮：固定动作的「发生点」position 回写（导入不丢位置）
        if (act.position) node.position = act.position;
        // 第87轮：预设朝向 facing 回写（导入不丢朝向）
        // 第90轮：移动动作起止双朝向 startFacing/endFacing 回写，固定动作单值 facing 回写
        const isMoveImport = isMovementType(node.type);
        if (isMoveImport) {
          if (act.startFacing !== undefined && act.startFacing !== null) node.startFacing = act.startFacing;
          if (act.endFacing !== undefined && act.endFacing !== null) node.endFacing = act.endFacing;
        } else if (act.facing !== undefined && act.facing !== null) {
          node.facing = act.facing;
        }
        // face 的 target（面向目标角色）
        if (act.target) node.target = act.target;
        // 第61轮：武器动作 needsTarget —— 宏文本没写 target= 时缺省指向第一个其他角色
        //（与 addNode / replaceNodeWithFixed 同口径；不补则 prop_fly to={ref:'target'} 落回自身）
        const _impMeta = getActionMeta(node.type);
        if (_impMeta && _impMeta.needsTarget && !node.target) {
          const other = this.tracks.find(t => t.id !== track.id);
          node.target = other ? other.id : track.id;
        }
        // 动作级手持物（左右手）回写，供播放时 _applyHandProps 落地
        // 必须保留三态：undefined=继承(向前扫描)、null=显式空手、武器名=持有
        if (act.handProps) {
          node.handProps = {
            left: act.handProps.left,
            right: act.handProps.right,
          };
        }
        track.nodes.push(node);
        // 【路径 A · first-wins】重复 oldId 时映射指向先声明者（与 findNode first-match 同向），
        //   后来者虽改名但保数据可达（warn 点名其新 id）。
        if (oldId && !nodeIdMap.has(oldId)) nodeIdMap.set(oldId, node.id);
      }
      track.nodes.sort((a, b) => a.time - b.time);
      this.tracks.push(track);
    }

    // —— 镜头反序列化 ——
    // 第79轮：挂载镜头（attachTo 有值）→ 字段铺平回动作节点；自由镜头 → cameraTrack。
    // 这样往返后镜头字段仍附着在动作卡片上，不再长出独立的镜头对象。
    this.cameraTrack = { id: 'camera', nodes: [] };
    for (const cam of (macro.camera || [])) {
      // attachTo 引用动作节点旧 id → 重映射到新 id（否则往返后挂载镜头变成孤儿）
      // 【路径 C】Map.get + ??：原型键读不到东西（undefined）⇒ 走「兜底保留旧 id」的诚实路径；
      //   ?? 而非 || 与恒等映射同行为，但不再有 truthy 吞值面。
      const mappedAttach = cam.attachTo ? (nodeIdMap.get(cam.attachTo) ?? cam.attachTo) : null;
      // 副本归属重映射（第243轮·组合机位，第246轮 B2 施行）：与 attachTo 同款——
      // copyOf 指向动作节点旧 id，过 nodeIdMap 兜底；动作 id 若走「新生」分支，副本不变孤儿。
      // 【E1-5 · 第275轮 L4fix】copyDeclared =「命中」（宏内声明的 oldId 拥有者）vs「兜底」的判别：
      //   兜底保留的旧 id 若恰撞上生成 id 的冒名节点，绝不静默绑错来源（L4 报告 E1-5）。
      const copyDeclared = cam.copyOf ? nodeIdMap.has(cam.copyOf) : false;
      const mappedCopyOf = cam.copyOf ? (nodeIdMap.get(cam.copyOf) ?? cam.copyOf) : null;
      if (mappedAttach) {
        // 挂载镜头：铺平到动作节点字段
        const act = this.findNode(mappedAttach);
        if (act) {
          this._applyCamFieldsToNode(act, cam);
          if (!this._camOriginalParams[mappedAttach]) {
            this._camOriginalParams[mappedAttach] = this._snapshotCamFields(act);
          }
          continue;
        }
        // 【路径 C/J1-C · 第275轮 L4fix】挂载目标解析不到（死引用 / 原型键构造）：
        //   旧实现 continue 静默丢整条镜头（用户数据无声消失）。改为保数据降级为
        //   自由镜头（落入下方 cameraTrack 构造）+ 点名 warn，与 X-2 孤儿同姿态。
        console.warn(`[CutPlayer] 导入告警：镜头 attachTo=${cam.attachTo} 指向不存在的动作，已降级为自由镜头保留`);
      }
      // 自由镜头：进 cameraTrack
      // 【路径 B】id 走 genId（查重 + 单调序号）：与动作新生 id 同一防撞机制（E1-4）。
      // W11 WP12-A：宏文本带 cid= 时走 claimId 认领稳定身份（与动作 nid= 同先例）——
      //   否则每次导入重新 genId('c')，convergeId/copyOf 引用、sidecar 按 id 合并、
      //   W9 closure.cameraCopyIds 全部在宏往返后失配。重复 cid 由 claimId 保数据改名（oldId-dN）。
      const node = {
        id: (cam.nodeId && /^[\w-]+$/.test(String(cam.nodeId))) ? claimId(String(cam.nodeId)) : genId('c'),
        type: cam.type,
        time: cam.time || 0,
        // 【F09d】收敛到镜头时长单一事实源 camDefaultDuration（本文件 :3103）：
        //   旧写法 `cam.duration || (cam.type === 'cut' ? 0 : 2)` 正是该函数文档里
        //   点名的错误形态（`||` 把显式 0 当缺失 ⇒ cut 瞬时硬切被放大成 2s）。
        duration: camDefaultDuration(cam),
        label: cam.type,
      };
      if (cam.shotType) node.shotType = cam.shotType;
      if (cam.subject) node.subject = cam.subject;
      if (cam.over) node.over = cam.over;
      if (cam.azimuth !== undefined && cam.azimuth !== null) node.azimuth = cam.azimuth;
      if (cam.distance !== undefined && cam.distance !== null) node.distance = cam.distance;
      if (cam.elevation !== undefined && cam.elevation !== null) node.elevation = cam.elevation;
      // 第94轮：终点机位三值（移动动作首尾双机位，自由镜头亦保留往返）
      if (cam.azimuthEnd !== undefined && cam.azimuthEnd !== null) node.azimuthEnd = cam.azimuthEnd;
      if (cam.distanceEnd !== undefined && cam.distanceEnd !== null) node.distanceEnd = cam.distanceEnd;
      if (cam.elevationEnd !== undefined && cam.elevationEnd !== null) node.elevationEnd = cam.elevationEnd;
      // ★ 第83轮：构图两量（framex/fov）导入落点。第51轮加「构图两量」时只补了三处
      //   字段清单（:2716 清单、:2677 _applyCamFieldsToNode、执行层 cinematic.js），
      //   本落点是第四处，当时漏补 ⇒ 宏文本里的 fx=/fov= 解析回 cam.framex/cam.fov 后
      //   在这里被丢弃。实测（2026-12-14）：预设配方 reverse 的 fx=0.2 fov=32.29
      //   导入后节点无此二字段，播放 fov 回落 55，主体占屏比 32.29→55 变小近一半。
      //   framex=0 是合法值（居中），必须落；fov 由执行层判 >0 消费，0 落下无害。
      if (cam.framex !== undefined && cam.framex !== null) node.framex = cam.framex;
      if (cam.fov !== undefined && cam.fov !== null) node.fov = cam.fov;
      // 【任务07·P31 修复】自由镜头发射角回挂——与上方 rigParams 同类缺口（rigParams 有
      //   buildMacro 搬 + 此处搬的对称实现，launchAz 此前两头都缺）。
      //   ★ 有了它，存盘前设的发射角在重载后仍是「相对角」模式（UI 显 rel），
      //   而不是一个来源不明的绝对角。缺省不写，保持字段稀疏。
      if (cam.launchAz !== undefined && cam.launchAz !== null) node.launchAz = cam.launchAz;
      if (cam.launchAzEnd !== undefined && cam.launchAzEnd !== null) node.launchAzEnd = cam.launchAzEnd;
      if (cam.view) node.view = cam.view;
      if (cam.anchor) node.anchor = cam.anchor;
      // 第104轮 W2：导入/部署链保留终点锚点。
      if (cam.anchorEnd) node.anchorEnd = cam.anchorEnd;
      if (cam.lens) node.lens = cam.lens;
      if (cam.support) node.support = cam.support;
      if (cam.relation) node.relation = cam.relation;
      if (cam.group) node.group = cam.group;
      if (cam.subjects) node.subjects = cam.subjects;
      if (cam.heightBias !== undefined) node.heightBias = cam.heightBias;
      // ★ 第51轮：组级半平面导入落点（与 buildMacro 出口腿对称）。
      if ((cam.type === 'converge' || cam.type === 'group') && cam.side) node.side = cam.side;
      // 【r253·项4】easing 导入落点：仅 converge/group 汇流族（与 buildMacro 出口腿对称；
      //   move 通道不透传 easing，r247 已确认，故按类型门控）。此前不落 ⇒ 重载后 easing 丢失，
      //   buildMacro 再导出拿不到 ⇒ converge 退回默认 easeInOutCubic。
      if ((cam.type === 'converge' || cam.type === 'group') && cam.easing) node.easing = cam.easing;
      if (cam.rig) node.rig = cam.rig;
      // 【第165轮·任务F02】rigParams（运镜幅度覆盖）——自由镜头导入时补齐。
      //   ★ 为何必须在这里补：任务书判定「内存链路全通、唯一断点在宏文本层」，
      //   实测**不成立** —— 本行只搬 cam.rig 不搬 cam.rigParams，于是即便文本层往返
      //   完好（macroToLanguage 写出 rigParams、parseCameraLine 读回 1.5），
      //   节点重建时幅度仍被丢弃 ⇒ 用户「存盘重载后幅度退回默认」的观照依旧存在。
      //   挂载镜头路径（_applyCamFieldsToNode:1327）早有对称实现，此处是唯一缺口。
      //   深拷贝防外部引用污染（与 buildMacro:1512 同一约定）。
      if (cam.rigParams != null) node.rigParams = JSON.parse(JSON.stringify(cam.rigParams));
      if (cam.to) node.to = cam.to;
      if (cam.lookAt) node.lookAt = cam.lookAt;
      if (cam.center) node.center = cam.center;
      if (cam.radius !== undefined) node.radius = cam.radius;
      if (cam.height !== undefined) node.height = cam.height;      // 0 合法
      if (cam.startAngle !== undefined) node.startAngle = cam.startAngle;  // 0 合法
      // ★ Wave6·对称补：orbit 有限角 sweep + handheld 抖动参数导入落点（与 buildMacro 出口腿对称）。
      if (cam.endAngle !== undefined && cam.endAngle !== null) node.endAngle = cam.endAngle;
      if (cam.revolutions !== undefined && cam.revolutions !== null) node.revolutions = cam.revolutions;
      if (cam.shakeAmp !== undefined && cam.shakeAmp !== null) node.shakeAmp = cam.shakeAmp;
      if (cam.shakeFreq !== undefined && cam.shakeFreq !== null) node.shakeFreq = cam.shakeFreq;
      if (cam.target) node.target = cam.target;
      if (cam.offset) node.offset = cam.offset;
      // 第242轮·B1-1：isMovement 由宏文本 moves=1 落到节点（B1b 实测 span 7.925 vs 0）。
      //   注意 addCameraNode 的 schema 段按 D-13 延期到 B3（当前无生产者，写了是死分支）。
      if (cam.isMovement === true) node.isMovement = true;
      // 第243轮·组合机位（第246轮 B2 施行）：副本归属与轨位落节点。
      //   lane 如实落（含 0）：0 与缺省等价（C-15，不落文本），但内存里显式 0
      //   可与「从未设过」区分；buildMacro 出口仍按 >0 门控 ⇒ 往返语义不变。
      if (mappedCopyOf) {
        // 【E1-5 防线 · 第275轮 L4fix】兜底（非 nodeIdMap 命中）保留的旧 id 若撞上生成 id 的
        //   冒名节点，按可疑误绑处理：改名冒名者（生成 id 无任何引用方，改名安全），
        //   使该引用回到「解析不到」，落入下方 X-2 老实孤儿路径（保数据+点名+标黄）。
        //   绝不把「兜底」当「命中」静默绑到无关动作上——那会击穿 X-2 成静默误绑
        //   （evaluateCopyValidity 判 ok、播放期照常抢画面）。
        if (!copyDeclared) {
          const imposter = this.findNode(mappedCopyOf);
          if (imposter) {
            const base = imposter.id;
            const renamed = claimId(base);   // usedIds 已含 base ⇒ 必得 base+'-d'+n
            imposter.id = renamed;
            console.warn(`[CutPlayer] 导入告警：镜头副本 copyOf=${cam.copyOf} 保留旧 id 撞上新生节点 ${base}，冒名节点已改名 ${renamed}，副本已按孤儿处理`);
          }
        }
        // X-2（第247轮 B7）：copyOf 指向不存在的节点 ⇒ 孤儿副本。
        //   保留用户数据（不改写 id、不删除），但必须点名告警：
        //   否则它能播能存、界面只在局部状态栏给一句提示，用户无从判断（D-19）。
        if (!this.findNode(mappedCopyOf)) {
          console.warn(`[CutPlayer] 导入告警：镜头副本 copyOf=${mappedCopyOf} 指向不存在的动作，已按孤儿保留（播放自动跳过，编辑态标黄）`); this.macroWarnings.push({ line: `（副本行）${cam.time}s ${cam.type} copyOf=${cam.copyOf}${cam.lane != null ? ' lane=' + cam.lane : ''}`, time: cam.time, type: cam.type, key: 'copyOf', reason: 'unresolved', detail: '`copyOf=` 引用的动作在本宏中不存在，已按孤儿保留（三格空、来源标「来源动作已删除」）' });   // 【第110轮】X-2 告警接 L4/L19 界面通道：此前只进 console 用户看不见；macroWarnings 三出口（#macroStatus/导入弹窗/主页回传 _reportCutPlayerWarnings）自动带出。单行内追加保行号零漂移（Q237 锚 cut-player.js:3595）
        }
        node.copyOf = mappedCopyOf;
      }
      if (cam.lane !== undefined && cam.lane !== null) node.lane = Math.min(4, Math.max(0, cam.lane | 0));   // 【第292轮】lane 越界夹取到 0~4
      // ★ Wave1A·B-P0 修复：配方识别元数据导入落点（与 buildMacro 出口腿对称）。
      //   recipe= / convergeId= 由 macro-system.parseCameraLine 读回 cam.recipe / cam.convergeId，
      //   此处落回 node，再经 buildMacro 重新序列化即完成宏语言往返。二者不在 TYPE_DEAD_LISTS，
      //   下方 stripDeadCameraKeys(:3507) 不会剥掉。稀疏：有才落，老工程无此键不产生字段。
      if (cam.recipe) node.recipe = cam.recipe;
      if (cam.convergeId) node.convergeId = cam.convergeId;
      // 【第118轮·F0 收紧】copyOf 副本必须带 lane=1~4（33 §6.1：F1~F4 只能由 createCopy 产生；用户三分拍板：镜头卡片只能待在 F1~F4）。
      //   解析侧 lane∈1..4 之外不落字段 ⇒ 「有 copyOf 无 lane」=格式不完整（手写宏）；不自动归 1（不发明数据），拒绝落库 + X-2 同通道告警。
      //   序列化侧 lane>0 才写 ⇒ 存量工程副本必带 lane，此守卫零影响往返。
      if (node.copyOf && !(node.lane >= 1 && node.lane <= 4)) {
        console.warn(`[CutPlayer] 导入拦截：镜头副本 copyOf=${node.copyOf} 缺 lane=1~4（无 lane 的副本会落进相机指令轴，违反轴归属），该行已拒绝`);
        this.macroWarnings.push({ line: `（副本行）${cam.time}s ${cam.type} copyOf=${cam.copyOf}`, time: cam.time, type: cam.type, key: 'copyOf', reason: 'lane_missing', detail: 'copyOf 副本必须带 lane=1~4；缺 lane 的副本行已拒绝导入（不自动归位，避免发明数据）' });
        continue;
      }
      // 【第120轮】指令卡轨位警示：无 copyOf 的相机事件应住 lane0（31 §2.6）。
      //   落在 lane1~4 = 占了机位轨却不参与成片取景（机位卡的使命位）。数据本身合法（lane 是
      //   白名单活键）⇒ 告警不拒收（第110轮裁决二口径），琥珀+⚠why 由 flowCameraTexts 呈现。
      if (!node.copyOf && node.lane >= 1) {
        console.warn(`[CutPlayer] 导入告警：无 copyOf 的${cam.type}指令带 lane=${node.lane}（指令卡应放相机轴 lane0），已按原样保留`);
        this.macroWarnings.push({ line: `（镜头行）${cam.time}s ${cam.type} lane=${node.lane}`, time: cam.time, type: cam.type, key: 'lane', reason: 'instr_on_copy_lane', detail: '指令卡（无 copyOf）应放相机轴 lane0；当前占机位轨不参与成片取景，已按原样保留并标警示' });
      }
      // 【第292轮】副本 ≤4 导入侧强制（与 createCopy 同口径；第 5 份起拒绝并告警）
      if (node.copyOf) {
        const existing = this.cameraTrack.nodes.filter(n => n.copyOf === node.copyOf).length;
        if (existing >= 4) {
          console.warn(`[CutPlayer] 导入拦截：动作 ${node.copyOf} 已有 ${existing} 份副本（上限 4），本次副本已拒绝`);
          continue;
        }
      }
      stripDeadCameraKeys(node, { movement: isMovementType(node.type) || node.isMovement === true });   // 【第274轮·F04c】宏导入是第三条写路径：表 E 全矩阵净化（第248轮的 rig 表 D 八键 + 本批其余类型死字段）；导入文本带 isMovement=1 的自由 cut（上方 :2766）保留终态机位（矩阵条件格）
      this.cameraTrack.nodes.push(node);
    }
    this.cameraTrack.nodes.sort(camOrder);

    // —— 字幕反序列化 ——
    // W11 WP12-A：宏文本带 sid= 时走 claimId 认领稳定身份（与动作 nid=/镜头 cid= 同先例）；
    //   无 sid 的手写字幕仍走 genId('s')。宏往返后字幕 id 不变 ⇒ sidecar 按 id 合并、
    //   W9 cueLocks/captionIds closure 不再因每次导入重新随机 id 而失配。
    this.subtitles = (macro.subtitles || []).map((sub, i) => ({
      id: (sub.id && /^[\w-]+$/.test(String(sub.id))) ? claimId(String(sub.id)) : genId('s'),
      time: sub.time || 0,
      speaker: sub.speaker || '',
      // WP39-A2：角色身份稀疏保留；显示名 speaker 不动，屏幕前缀仍显示中文名。
      ...(sub.speakerId ? { speakerId: String(sub.speakerId) } : {}),
      text: sub.text || '',
      duration: sub.duration ?? 2,
    }));
    this.subtitles.sort((a, b) => a.time - b.time);

    // —— 特效反序列化（[特效] 段落，动作级粒子事件）——
    // WP35-07：优先保留作者显式 id（stop id= 与导出幂等的前提），仅在缺省或同文件重复时才生成唯一 id。
    {
      const seenFxIds = new Set();
      this.effects = (macro.effects || []).map((eff, i) => {
        let fxId = (eff.id && !seenFxIds.has(eff.id)) ? eff.id : ('fx' + Date.now() + i + Math.random().toString(36).slice(2, 6));
        seenFxIds.add(fxId);
        return {
          id: fxId,
          time: eff.time || 0,
          type: eff.type,
          particleType: eff.particleType,
          position: eff.position,
          duration: eff.duration,
          count: eff.count,
          ...(eff.size !== undefined ? { size: eff.size } : {}),
          ...(eff.speed !== undefined ? { speed: eff.speed } : {}),
          ...(eff.spread !== undefined ? { spread: eff.spread } : {}),
          ...(eff.life !== undefined ? { life: eff.life } : {}),
          ...(eff.gravity !== undefined ? { gravity: eff.gravity } : {}),
          ...(eff.burst ? { burst: true } : {}),
        };
      });
    }
    this.effects.sort((a, b) => a.time - b.time);

    // —— 依赖边反序列化（[依赖] 段落）——
    // 依赖边用「角色ID@时间」定位动作节点，此处反查回 nodeId。
    this.dependencies = [];
    for (const dep of (macro.dependencies || [])) {
      const fromNode = this._findNodeByCharTime(dep.fromChar, dep.fromTime);
      const toNode = this._findNodeByCharTime(dep.toChar, dep.toTime);
      if (!fromNode || !toNode) continue;
      const d = {
        id: 'dep' + Date.now() + Math.random().toString(36).slice(2, 6),
        from: fromNode.id, to: toNode.id,
        on: dep.on || 'onComplete', delay: dep.delay || 0,
      };
      this.dependencies.push(d);
      // 同步回填 from 节点的 triggers
      fromNode.triggers = fromNode.triggers || [];
      fromNode.triggers.push({ to: toNode.id, on: d.on, delay: d.delay });
    }

    const macroImportOptions = arguments[1] || {};
    if (macroImportOptions.clearScheduleHistory !== false) {
      this.clearScheduleHistory(macroImportOptions.scheduleHistoryReason || 'macro-replaced');
    }

    return this.tracks;
  }

  /** 按「角色ID + 时间」定位节点（依赖边反序列化用） */
  _findNodeByCharTime(charId, time) {
    const track = this.tracks.find(t => t.id === charId);
    if (!track) return null;
    return track.nodes.find(n => Math.abs(n.time - time) < 0.001) || null;
  }

  // ════════════════════════════════════════════════════════════════
  // 第246轮·B3 · 组合机位 F1~F4 —— 汇流判定 / 副本创建 / 副本删除
  //
  // 【B3-D1 · 数据源口径，关键决策】成员位置一律取**编辑态静态 track.position**，
  //   与两个既有用户可见渲染器逐字同源：
  //     · cut-player.html:10630 drawConvergeZone（小地图上的汇流范围圈）
  //     · cut-player.html:5538-5542 group 预览轨迹的 gpts 构造
  //   **刻意不实现**策略 §8.1.1 草案的「自己按 trackPositionAt 算动态、别人用静态」：
  //     ① 混合口径自相矛盾——自己动过就判在范围内、别人动过不算；
  //     ② 会与小地图上画出来的圈用两套几何 ⇒ 用户看见圈覆盖了，却被提示
  //        「该动作不在汇流范围内」。**判据与所见不一致比判得粗更糟**，因为用户无法自证。
  //   编辑态 vs 播放态的数据源差异是既有遗留（drawConvergeZone :10630-10650 注释已登记：
  //   执行层要「运行时在场角色」、小地图要「编辑态轨道」），此处沿袭同一口径。
  //   连带结论：§8.1.1 的 trackPositionAt / pointOnPathByArcLength 两个纯函数
  //   **本批不实现**（存在前提已被推翻）。将来若要动，必须连 drawConvergeZone 一起改，
  //   否则三处数据源分叉。
  //
  // 【B3-D3 · group/subjects 优先级】与策略 §8.1.1 草案相反，采 **group 优先**：
  //   执行层 cinematic.js:2067 是 `action.group || action.subjects || 'all'`，
  //   六方 html:5538 是 `cam.group != null ? cam.group : cam.subjects` ⇒ 两个既有消费者
  //   都是 group 优先。按草案（subjects 优先）会让判定与播放/预览用两套成员集。
  // ════════════════════════════════════════════════════════════════

  /** group/subjects → 成员轨 id 数组。'all' / 空 / 不可解析 → 全部轨。
   *  归一化语义与 cut-player.html:5213 `_f05GroupIds`、js/cinematic.js:1344
   *  `_groupPositions` 同源（group 优先见 B3-D3）。
   *  【NG-01】返回前**过滤掉 tracks 里不存在的 id**：宏正则
   *  `group\s*=\s*([\w,]+)`（macro-system.js:317）不校验合法性，工程可写
   *  `group=A,C` 而只有 A/B；不过滤则下游取 `.position` 时 TypeError，
   *  让 B3/B5/B6 三批同时崩。 */
  _convergeMemberIds(C) {
    if (!C) return [];
    const all = this.tracks.map(t => t.id);
    const raw = (C.group != null && C.group !== '') ? C.group : C.subjects;
    let ids;
    if (Array.isArray(raw)) ids = raw.map(x => String(x).trim()).filter(Boolean);
    else if (raw == null) ids = all;
    else {
      const s = String(raw);
      ids = (s === 'all' || s === '') ? all : s.split(',').map(x => x.trim()).filter(Boolean);
    }
    if (!ids.length) ids = all;
    // NG-01：只保留真实存在的轨
    const present = new Set(all);
    return ids.filter(id => present.has(id));
  }

  /** 【FA-03】汇流半径单源薄委托（缺省 CONVERGE_RADIUS_DEFAULT=8）。
   *  判定 / 小地图画圈 / 小地图标签 / 范围带 / 事件构造 / 执行层全部经此取值
   *  （事件构造与执行层在独立模块里，直接调 resolveConvergeRadius 纯函数——
   *   同一事实源，但不让 macro-system/cinematic 反向依赖 CutPlayer 实例）。
   *  显式给出（含 0）即尊重；null/undefined → 8。不许再内联 `?: 8` / `?: 6`。 */
  convergeRadius(cam) {
    return resolveConvergeRadius(cam);
  }

  /** 汇流节点 C 的成员包围盒半径（格）。解析不出任何成员位置 → null。
   *  【B 口径·第288轮】`atTime` 缺省 ⇒ 只读出生点 `track.position`（与改前逐位一致）；
   *  给定 `atTime` ⇒ 每成员优先取「该时刻及之前最近动作」的位置（判定与画面同源），
   *  该轨此前无动作才回落出生点。**唯一消费方是 isConvergeAction**；范围带/小地图标签/
   *  画圈走的是声明半径 `convergeRadius(C)`，不经本函数 ⇒ 它们不受本参数影响。 */
  _convergeGroupRadius(C, atTime = null) {
    const at = Number.isFinite(atTime) ? atTime : null;
    const positions = [];
    for (const id of this._convergeMemberIds(C)) {
      const tr = this.tracks.find(t => t.id === id);
      if (!tr) continue;
      const live = (at == null) ? null : this._trackPosAt(tr, at);
      const p = live || tr.position;
      if (p) positions.push({ x: p[0], y: p[1], z: p[2] });
    }
    if (!positions.length) return null;
    // hypot(size.x,size.z)/2（cinematic-grammar.js:1488-1506）；单点时返 0 ⇒「单人在场即在范围内」
    return computeGroupBounds(positions).radius;
  }

  /** 【B 口径】某轨在 atTime 时刻所处位置的单一来源：取 `time <= atTime` 的最近一个动作，
   *  其显式 `position` 优先，缺失才委托 `resolveNodePosition`（回溯前序移动终点）；
   *  该轨在 atTime 前没有任何动作 → null（由调用方回落出生点）。
   *  不新建「位置」概念：动作位置仍是 `node.position` / `resolveNodePosition` 两个既有源。 */
  /** 【第104轮 D3一期】某轨在 atTime 时刻「占位」的动作节点（B 口径单源）：
   *  time<=atTime 最近动作胜出；首动作之前 → null。
   *  _trackPosAt 与小地图 currentActionNodeAt（薄壳）同源调用，字面级单源——
   *  消灭第102轮锁定的「三套当前动作口径」中的执行层/小地图分叉。 */
  occupyingNodeAt(tr, atTime) {
    let best = null;
    for (const n of ((tr && tr.nodes) || [])) {
      if (!Number.isFinite(n.time) || n.time > atTime) continue;
      if (best === null || n.time >= best.time) best = n;
    }
    return best;
  }

  _trackPosAt(tr, atTime) {
    const best = this.occupyingNodeAt(tr, atTime);
    if (!best) return null;
    if (Array.isArray(best.position)) return best.position;
    return this.resolveNodePosition(best.id, tr);
  }
  // 注：原 `if (tr && tr.position)` 守卫已取消（第288轮）——B 口径下位置可能来自动作节点，
  // 出生点缺失不再等于「无位置」；改为 `if (!tr) continue` + `if (p)` 两处就地守卫，
  // 不依赖 12 行外的 NG-01 过滤（本文件 2900+ 行的耦合成本）。

  /** 时间上离 actionNode 最近的汇流镜头；无（超出接管窗）→ null。
   *  接管窗 D-09：`max(C.duration || 1.5, 3.0)`——缺省 3.0s（duration 缺省/≤3 时），
   *  显式 duration 尊重值（≥3 时窗=duration，如 6 ⇒ 6）。
   *  【FA-05 订正】原注释写「⇒ 实际恒为 3.0s」，是从缺省 1.5 推出的通则错——
   *  与 §11.7 7-1 判据（duration=1/3/6/缺省 ⇒ 3/3/6/3）矛盾，勿再写「恒 3.0」。 */
  _nearestConvergeNode(actionNode) {
    if (!actionNode) return null;
    let best = null, bestErr = Infinity;
    for (const c of (this.cameraTrack.nodes || [])) {
      if (c.type !== 'converge' && c.type !== 'group') continue;
      const win = Math.max((c.duration || 1.5), 3.0);
      const err = Math.abs(c.time - actionNode.time);
      if (err > win) continue;
      if (err < bestErr) { bestErr = err; best = c; }
    }
    return best;
  }

  /**
   * 取某动作所属汇流组的「半平面世界法向」（第51轮）。
   *
   * 为什么必须在播放端现算，而不是存在副本上：
   *   半平面是组级不变量，它的世界方向依赖两个角色当下的站位。角色一移动，
   *   同一个「left」对应的世界向量就变了。把它存进副本会立刻过期。
   *
   * 为什么播放端需要它：
   *   过肩镜的「两点屏幕横坐标之差」有两个镜像解，两者构图相同、只差相机落在
   *   轴线的哪一侧。不指定半平面就只能按视线随手挑一个 —— 两台过肩机位会分居
   *   两侧（第51轮实测 F1 在 z=−0.76、F2 在 z=+0.76），即越轴。
   *
   * @param {{id:string,time:number}|null} node 动作节点或副本节点
   * @returns {{x:number,z:number}|null} 单位法向；取不到真实双人站位时 null
   */
  _groupHalfNormal(node) {
    if (!node) return null;
    // 副本用 copyOf 回溯到源动作；普通动作直接用自己。不假设调用方传的是节点还是事件。
    const act = (node.copyOf && typeof this.findNode === 'function')
      ? (this.findNode(node.copyOf) || node)
      : node;
    if (!act) return null;
    // 【第59轮】组查找：优先「接管窗」—— 参考时刻落在 [C.time, C.time+C.duration)
    //   内的那场对话。参考时刻取节点自身 time（副本 = 出片落位 absTime；源动作 =
    //   自己的 time）。为什么不用 _nearestConvergeNode：多组时间线（三人序列、
    //   同线多场对话）里 win=max(duration,3.0) 的窗口会互相重叠，「最近」会把段尾
    //   副本解析进下一段的组，过肩镜就拿着别段的轴选镜像解 —— 几何不一致。
    //   单组时间线两者等价（唯一候选），零回归。注意这与 convergeSetOf 的 t_s 规则
    //   （三帧显示跟着源动作走）有意不同：三帧是显示语义，这里是取景语义。
    // W6f：播放事件的 action 载荷不一定携带 time（camera_cut 只带 time 在外层事件）；
    // 此时回退到时间线当前时刻，否则无 copyOf 的手写 recipe=reverse_close 宏拿不到汇流组半平面，
    // 正偏心（fx=+0.3）会被求解器判不可达并推到侧后远景。copyOf 节点仍优先走 act.time，零回归。
    const tRef = Number.isFinite(node.time) ? node.time
      : (Number.isFinite(act.time) ? act.time
        : (this.timeline && Number.isFinite(this.timeline.currentTime) ? this.timeline.currentTime : NaN));
    let C = null;
    for (const n of (this.cameraTrack.nodes || [])) {
      if (!n || (n.type !== 'group' && n.type !== 'converge')) continue;
      if (!Number.isFinite(n.time)) continue;
      if (!(tRef >= n.time && tRef < n.time + Math.max(n.duration || 0, 0.01))) continue;
      const gids = String(n.group || '').split(',').map(s => s.trim()).filter(Boolean);
      if (gids.length < 2) continue;
      // 嵌套组取最特异：起点更晚者优先；同起点取窗更短者。三人序列里主组与
      //   首段组同刻（主组窗覆盖全程）—— 取首命中会把所有副本解析回主组，
      //   过肩/正对就拿着别段的轴选解（第59轮首跑 G7b 实测 v=3 不贴轴即此）。
      if (!C || n.time > C.time + 1e-9
        || (Math.abs(n.time - C.time) <= 1e-9 && (n.duration || 0) < (C.duration || 0))) {
        C = n;
      }
    }
    if (!C) C = this._nearestConvergeNode(act);
    if (!C) return null;
    const ids = String(C.group || '').split(',').map(s => s.trim()).filter(Boolean);
    if (ids.length < 2) return null;
    // lead 优先取组上记录的（出片时写），否则按成员顺序取第一个。
    const leadId = (C.lead && ids.indexOf(C.lead) >= 0) ? C.lead : ids[0];
    const supportId = ids.find(id => id !== leadId) || null;
    if (!supportId) return null;
    const posOf = (tid) => {
      const tr = (this.tracks || []).find(t => t.id === tid);
      if (!tr || !tr.position) return null;
      const p = (typeof this._trackPosAt === 'function')
        ? this._trackPosAt(tr, (node.time != null ? node.time : C.time))
        : tr.position;
      return p ? { x: p[0], z: p[2] } : null;
    };
    const A = posOf(leadId), B = posOf(supportId);
    if (!A || !B) return null;
    const dx = B.x - A.x, dz = B.z - A.z;
    const len = Math.hypot(dx, dz);
    if (!(len > 1e-6)) return null;
    const half = resolveHalfNormal({ x: dx / len, z: dz / len }, C.side === 'right' ? 'right' : 'left');
    return { x: half.x, z: half.z };
  }

  /**
   * 合并集合：一张机位卡的三帧区间与子块层共用这一个返回值。
   * 返回 { t_s, M, ts, te, rows }：
   *   t_s  = copyOf 指向的动作节点的 time（合并时刻，一个点）
   *   M    = 每条汇流成员轨上 time ≤ t_s < time + duration 的动作（合并集合）
   *   ts   = min(M 的 time)      te = max(M 的 time + duration)
   *   rows = ceil(M.length / 2)（子块层行数，与 M 同一个来源）
   * C 取不到时退化为 { copyOf 动作 }。
   *
   * 为什么必须是 public 方法，不让显示层直连两个下划线函数。
   * `_convergeMemberIds` 与 `_nearestConvergeNode` 各承担一半判定。显示层分别调它们，
   * 就要自己拼「接管窗」与「成员集合」的逻辑，而这段逻辑与播放层的 isConvergeAction
   * 必须是同一套。拼两份必然分叉。
   *
   * 为什么 M 与子块层必须共用。子块层写「合并时刻在场的动作」，三帧覆盖「同一个 M 的并集区间」。
   * 两处各算一次，就会出现「卡上显示两个子块、时窗只含其中一个」。
   *
   * t_s 取 copyOf 的 time，不取副本自己的 time。副本可以被拖走；拖走之后它拍的还是原来那个动作。
   * 用副本自己的 time，一拖卡三帧就变，与「拖动不改取景」直接矛盾。
   *
   * 【L18·第42轮】本方法原先只认副本（`!copyNode.copyOf ⇒ null`），于是「🎥 自由镜头」泳道上的
   *   converge/group 节点拿不到 M：子块层 0 块、三帧 0 格。实测 162×96 的三格全 0 像素。
   *   无 copyOf 且 `_isFreeCamNode` 为真时改为「以它自己为 C」——成员集合与时间窗都不新造口径，
   *   仍走 `_convergeMemberIds` 与同一条 `n.time <= t_s < n.time+dur`。
   *   注意 `_nearestConvergeNode` 对普通 cut/rig 事件不适用（那是按时间接近猜的），
   *   自由镜头必须用自己，不能用「最近的汇流事件」。
   */
  convergeSetOf(node) {
    if (!node) return null;
    let src = null, t_s, C;
    if (node.copyOf) {
      src = this.findNode(node.copyOf);
      if (!src) return null;
      t_s = src.time;
      C = this._nearestConvergeNode(src);
    } else {
      // 【L18】无 copyOf ⇒ 这是「🎥 自由镜头」泳道上的相机事件（converge/group/cut/rig）。
      //   它没有副本可借，取景走主相机（frame-render 的 cameraOfFree，31 §316）。
      //   三帧区间仍必须从数据推：t_s 取它自己的 time；成员集合用它自己——group/subjects 有值
      //   按声明成员，无值（普通 cut/rig 事件）由 _convergeMemberIds 退化为全体轨，
      //   于是 M = 「该时刻在场的动作」，与机位卡「子块由时刻现算」同一条规则。
      if (!this._isFreeCamNode(node)) return null;
      t_s = Number.isFinite(node.time) ? node.time : 0;
      C = node;
    }
    let M;
    if (!C) {
      M = [src];
    } else {
      const memberIds = this._convergeMemberIds(C);
      M = [];
      // 第111轮：契约 31 §2.4「对每条人物轨：取 time ≤ 取景时刻 < time+duration 的那个节点；
      //   找不到 → 该轨不产子块」。同轨多动作同时覆盖 t_s 时取 start 最晚者（当前动作）。
      //   旧实现把同轨每个覆盖动作都推进 M ⇒ 子块 3~4 块、rows 虚高、ts/te 被同轨重叠拉宽，
      //   三者全部越契（子块层/时序层/三帧区间同源于 M，故在此单点收敛）。
      for (const id of memberIds) {
        const tr = this.tracks.find(t => t.id === id);
        if (!tr) continue;
        let pick = null;
        for (const n of (tr.nodes || [])) {
          if (!Number.isFinite(n.time)) continue;
          const dur = Number.isFinite(n.duration) ? n.duration : 1;
          if (n.time <= t_s && t_s < n.time + dur && (!pick || n.time > pick.time)) pick = n;
        }
        if (pick) M.push(pick);
      }
      if (!M.length && src) M = [src];
    }
    // 自由镜头窗口内没有任何动作 ⇒ 不编造区间，交给调用方「不取帧、三格留空」
    if (!M.length) return null;
    let ts = Infinity, te = -Infinity;
    for (const n of M) {
      const dur = Number.isFinite(n.duration) ? n.duration : 1;
      if (n.time < ts) ts = n.time;
      if (n.time + dur > te) te = n.time + dur;
    }
    const rows = Math.ceil(M.length / 2);
    return { t_s, M, ts, te, rows };
  }

  // ═══ 第124轮 · 机位卡取景成员集（画面口径，≤2 块）═══
  // 用户口径（第124轮）：F1~F4 机位卡是「这一机位拍到的画面」，子块提示与三格画面
  // 必须同源——过肩镜画面里只有 subject 与 over 两个人，第三人（同窗在场但不在本
  // 机位取景声明里）不该出现在卡上。此前子块走 convergeSetOf（按汇流组声明成员逐轨
  // 现查），三人组（group=A,B,C）时卡上 3 块，与三格画面（过肩 A/B）不符——这就是
  // 「卡上为什么出现三个动作」的根源。
  // 口径：subject 轨 + over 轨（无 over 的特写 = 1 块）在取景时刻的在场动作；取景
  // 时刻与 convergeSetOf 同源（copyOf 源动作的 time）。找不到 subject/over 声明或
  // 对应轨不存在 ⇒ 返回 null，调用方回落 convergeSetOf（兼容手写宏/subject=center
  // 的远景/旧数据）。指令卡（无 copyOf）不适用——声明卡成员 chips 仍走 convergeSetOf
  // 全体成员（「汇流组里有谁」与「这一机位拍到谁」是两个问题，前者不改）。
  framingSetOf(node) {
    if (!node || !node.copyOf) return null;
    const src = this.findNode(node.copyOf);
    if (!src) return null;
    const t_s = src.time;
    const roles = [];
    if (node.subject) roles.push(node.subject);
    if (node.over && node.over !== node.subject) roles.push(node.over);
    if (!roles.length) return null;
    const M = [];
    for (const id of roles) {
      const tr = this.tracks.find(t => t.id === id);
      if (!tr) return null;   // 声明的角色轨不存在（subject=center 等）⇒ 数据不可信，整体回落
      let pick = null;
      for (const n of (tr.nodes || [])) {
        if (!Number.isFinite(n.time)) continue;
        const dur = Number.isFinite(n.duration) ? n.duration : 1;
        if (n.time <= t_s && t_s < n.time + dur && (!pick || n.time > pick.time)) pick = n;
      }
      if (pick) M.push(pick);   // 某轨 t_s 无覆盖动作（镜头先于动作）⇒ 该轨不产子块（31 §2.3 同规则）
    }
    if (!M.length) return null;
    let ts = Infinity, te = -Infinity;
    for (const n of M) {
      const dur = Number.isFinite(n.duration) ? n.duration : 1;
      if (n.time < ts) ts = n.time;
      if (n.time + dur > te) te = n.time + dur;
    }
    const rows = Math.ceil(M.length / 2);
    return { t_s, M, ts, te, rows };
  }

  // ════════════════════════════════════════════════════════════════
  // 第291轮 · ③ 磁力拉近（magnetize）
  //
  // 为什么必须有：isConvergeAction 要求全体成员**包围盒半径 ≤ 声明半径**，
  //   而手摆走位很难让两人同时落进 16 格内（半径 8 实容 2×8）⇒ 副本建不出来，
  //   界面只报 out_of_range，用户只能反复拖小地图碰运气。
  //
  // ★ 写值口径 = B 口径的直接推论（P291 D 组已钉）：判定与画面同源，
  //   都读 `_trackPosAt`＝「该轨 time<=at 最近节点的 position」
  //   ⇒ **只写那一个节点的 position**，同时改判定与画面；
  //   **不需要动 track.position**（第288轮实测已推翻「出生点+动作位置同改」的旧结论）。
  //
  // ★ 不发明内容（用户硬原则）：不建节点、不改 radius、不改 track.position。
  //   · 被拉轨 at 前没有任何动作 ⇒ 拒（no_action），不替用户造动作；
  //   · 最近节点是移动动作 ⇒ 拒（moving_action）：移动动作位置由 path 决定，
  //     setNodePosition 明确拒写（:990），绕过去＝造第二套写入口。
  //
  // ★ 尾帧时间对齐（第50轮）：被拉方**不止位置被拉，结束时刻也要对齐释放方**——
  //   时长不变，起点 = 释放尾 − 被拉时长：pull.time = rel.time + rel.dur − pull.dur。
  //   写时间只走既有 setNodeTime 单源（副本 D-12 跟随由它负责，不另造写入口）；
  //   对齐后起点 < 0 或与同轨他动作时间重叠 ⇒ 如实拒（time_negative / time_overlap），不硬塞。
  //   释放方 at 前无动作（位置已回落出生点）⇒ 无尾可对齐，维持只拉位置的老行为。
  // ════════════════════════════════════════════════════════════════

  /** 磁力一对：把 `pullTrackId` 拉到 `releaseTrackId` 的目标距离内。
   *  **只检查与写值，不做任何别的副作用**（不 refreshAll、不选中、不落盘暂存）。
   *
   *  @param {object}  C              汇流镜头节点（type 'converge'|'group'）
   *  @param {string}  releaseTrackId 释放方（不动）
   *  @param {string}  pullTrackId    被拉方
   *  @param {number}  atTime         判定时刻；非有限值 ⇒ 取 `C.time`
   *  @param {number}  [targetDist]   目标间距；缺省 `1.1 × convergeRadius(C)`
   *                                  （1.1 是余量系数，第288轮实测 8.8 对半径 8 成立）
   *  @param {boolean} [dryRun]       true=只预检不写（UI 渲染按钮态用，不静默置灰）
   *  @returns {{ok:boolean, reason:?string, dist?:number, target?:number,
   *             nodeId?:string, from?:number[], to?:number[],
   *             fromTime?:?number, toTime?:?number,
   *             before?:?number, after?:?number}}
   *    reason ∈ null | 'no_converge' | 'not_member' | 'same_track' | 'no_position'
   *           | 'no_action' | 'moving_action' | 'already'（ok:true 的既有满足态）
   *           | 'time_negative'（尾帧对齐后起点 < 0，拒写不硬塞）
   *           | 'time_overlap'（尾帧对齐后与同轨他动作时间重叠，拒写不硬塞）
   *    fromTime/toTime：释放方 at 前有动作时给出的「被拉方原起点 / 尾帧对齐后起点」；
   *    无释放动作（位置回落出生点）⇒ 两者皆 null，时间不动。
   */
  magnetizePair(C, releaseTrackId, pullTrackId, atTime, targetDist, dryRun) {
    if (!C) return { ok: false, reason: 'no_converge' };
    const members = this._convergeMemberIds(C);
    if (members.indexOf(releaseTrackId) < 0) return { ok: false, reason: 'not_member' };
    if (members.indexOf(pullTrackId) < 0) return { ok: false, reason: 'not_member' };
    if (releaseTrackId === pullTrackId) return { ok: false, reason: 'same_track' };
    const trR = this.tracks.find(t => t.id === releaseTrackId);
    const trP = this.tracks.find(t => t.id === pullTrackId);
    if (!trR || !trP) return { ok: false, reason: 'not_member' };

    const at = Number.isFinite(atTime) ? atTime : C.time;
    const pR = this._trackPosAt(trR, at) || trR.position;
    if (!pR) return { ok: false, reason: 'no_position' };

    // 被拉方拉哪个节点：必须是「time<=at 的最近动作」——判定读的就是它（同源，不许另选）
    let pullNode = null;
    for (const n of (trP.nodes || [])) {
      if (!Number.isFinite(n.time) || n.time > at) continue;
      if (pullNode === null || n.time >= pullNode.time) pullNode = n;
    }
    if (!pullNode) return { ok: false, reason: 'no_action' };
    if (isMovementType(pullNode.type)) {
      return { ok: false, reason: 'moving_action', nodeId: pullNode.id };
    }
    const pP = Array.isArray(pullNode.position)
      ? pullNode.position
      : this.resolveNodePosition(pullNode.id, trP);
    if (!pP) return { ok: false, reason: 'no_position', nodeId: pullNode.id };

    const target = Number.isFinite(targetDist) ? targetDist : this.convergeRadius(C) * 1.1;
    const dx = pP[0] - pR[0];
    const dz = pP[2] - pR[2];
    const dist = Math.hypot(dx, dz);
    const before = this._convergeGroupRadius(C, at);
    if (dist <= target) {
      // 已在目标距离内：不写值（幂等），但仍返回 ok 让 UI 能说「已满足」而不是静默
      // （尾帧对齐只随「真拉」发生；已满足态位置时间都不动，保持幂等）
      return { ok: true, reason: 'already', dist, target, nodeId: pullNode.id, before, after: before };
    }

    // 方向守恒：只沿「释放方 → 被拉方」连线缩短，绝不另选方向（不发明朝向）
    const nx = dist > 1e-6 ? dx / dist : 0;
    const nz = dist > 1e-6 ? dz / dist : 1;
    const to = [pR[0] + nx * target, pP[1], pR[2] + nz * target];

    // ── 尾帧时间对齐（第50轮）────────────────────────────────────────
    // 释放方节点取法与 pullNode 同源：该轨 time<=at 的最近节点。at 前无动作 ⇒ 释放方位置
    // 已回落出生点，没有尾可对齐 ⇒ fromTime/toTime 保持 null，只拉位置（老行为逐位保留）。
    const r3 = x => Math.round(x * 1000) / 1000;
    let releaseNode = null;
    for (const n of (trR.nodes || [])) {
      if (!Number.isFinite(n.time) || n.time > at) continue;
      if (releaseNode === null || n.time >= releaseNode.time) releaseNode = n;
    }
    const pullDur = Number.isFinite(pullNode.duration) ? pullNode.duration : 2;
    let fromTime = null, toTime = null;
    if (releaseNode) {
      const relDur = Number.isFinite(releaseNode.duration) ? releaseNode.duration : 2;
      fromTime = pullNode.time;
      toTime = r3(releaseNode.time + relDur - pullDur);   // 时长不变 ⇒ 被拉尾 = 释放尾
    }

    // 边界：对齐后会时间越界 / 重叠 ⇒ 如实拒，不硬塞。dryRun 预检与真实写走同一份判定。
    if (toTime !== null) {
      if (toTime < 0) {
        return { ok: false, reason: 'time_negative', dist, target, nodeId: pullNode.id,
                 to, fromTime, toTime };
      }
      const newEnd = toTime + pullDur;
      for (const n of (trP.nodes || [])) {
        if (n.id === pullNode.id || !Number.isFinite(n.time)) continue;
        const nEnd = n.time + (Number.isFinite(n.duration) ? n.duration : 2);
        // 半开区间 [toTime, newEnd) 与 [n.time, nEnd) 真相交才拒（端点相切不算重叠）
        if (toTime < nEnd - 1e-9 && n.time < newEnd - 1e-9) {
          return { ok: false, reason: 'time_overlap', dist, target, nodeId: pullNode.id,
                   to, fromTime, toTime };
        }
      }
    }

    if (dryRun) {
      return { ok: true, reason: null, dist, target, nodeId: pullNode.id,
               from: [pP[0], pP[1], pP[2]], to, fromTime, toTime, before, after: null };
    }
    if (!this.setNodePosition(pullNode.id, to)) {
      // setNodePosition 只在「非固定动作 / 自由镜头」时拒写；上面已排掉移动动作 ⇒ 走到这里属异常
      return { ok: false, reason: 'no_position', nodeId: pullNode.id };
    }
    if (toTime !== null) this.setNodeTime(pullNode.id, toTime);   // 单源写时间；副本 D-12 跟随由它负责
    const after = this._convergeGroupRadius(C, at);
    return { ok: true, reason: null, dist, target, nodeId: pullNode.id,
             from: [pP[0], pP[1], pP[2]], to, fromTime, toTime, before, after };
  }

  /** 磁力候选：C 的成员两两组合（i<j，不重复），每对定好方向并附预检。
   *  方向规则（沿裁决②「选中者为释放方」）：
   *    · `preferredReleaseId` 恰是这对里的某一方 ⇒ 它作释放方、另一方被拉（用户选中的那个不动）；
   *    · 否则**靠前的成员作释放方**（与覆盖优先级 A>B>C 同向，行序可解释）。
   *  n 个成员 ⇒ C(n,2) 对：2 人 1 对、3 人 3 对、4 人 6 对。 */
  magnetizeCandidates(C, atTime, targetDist, preferredReleaseId) {
    const ids = this._convergeMemberIds(C);
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        let release = ids[i], pull = ids[j];
        if (preferredReleaseId && preferredReleaseId === ids[j]) { release = ids[j]; pull = ids[i]; }
        out.push({
          release, pull,
          info: this.magnetizePair(C, release, pull, atTime, targetDist, true),
        });
      }
    }
    return out;
  }

  /** G-02 唯一判据：该动作此刻是否落在某个汇流镜头的范围内。 */
  isConvergeAction(trackId, actionNode) {
    if (!trackId || !actionNode) return false;
    const C = this._nearestConvergeNode(actionNode);
    if (!C) return false;                                              // 组外 / 超出接管窗 → false（关联窗已在 _nearestConvergeNode 限定）
    // 条件①【第59轮·汇流区间重叠】：旧判「动作起点 < C.time 即 false」太硬——
    //   尾帧对齐（第50轮）后长动作起点早于汇流时刻 C.time，只要它在 C.time 仍在演（区间与汇流窗重叠），
    //   就不该被误判为非汇流（表现为长动作仍只显示三帧）。改为：动作在 C.time 之前就已结束（nEnd<=C.time）才拒。
    //   晚起点一侧**不加**「越过组窗尾」新判：那一侧由 _nearestConvergeNode 的接管窗
    //   win=max(duration||1.5,3.0) 对称限定（t=C.time+win 边界仍判 true，P242B3 S2-③ 钉死）；
    //   且手建汇流节点常无 duration，若用 cEnd=C.time+duration，会把所有起点≥C.time 的动作误杀。
    const aDur = Number.isFinite(actionNode.duration) ? actionNode.duration : 0;
    const nEnd = actionNode.time + aDur;
    if (nEnd <= C.time) return false;                                    // 动作在汇流时刻前已结束 → 非汇流
    const overlapStart = Math.max(actionNode.time, C.time);            // 两区间相交的最早时刻
    if (this._convergeMemberIds(C).indexOf(trackId) < 0) return false; // 条件②（成员轨不动）
    // 条件③：半径判定时刻取 overlapStart——长动作早开始那段不该用它自己起点站位判。
    //   动作起点≥C.time 时 overlapStart==actionNode.time，与改前逐位一致；仅早开始长动作改用汇流时刻站位。
    const r = this._convergeGroupRadius(C, overlapStart);
    if (r === null) return false;                                      // 一个成员位置都取不到
    return r <= this.convergeRadius(C);                                // 半径阈值走 convergeRadius 单源
  }

  /** G-07 判据：副本是否仍然有效。返回 {ok, reason}，reason ∈ null/'orphan'/'out_of_range'。 */
  evaluateCopyValidity(copyNode) {
    if (!copyNode || !copyNode.copyOf) return { ok: false, reason: 'orphan' };
    // WP20-7：coverage 切镜带 copyOf 只是为了把镜头锚到说话动作；
    // 它不是 F1–F4 汇流组副本，不应被“来源不在汇流范围”判成失效并在播放前剔除。
    if (copyNode.w9CoverageKey || copyNode.w9Coverage) return { ok: true, reason: null };
    // WP20-7b：执行层 camera_cut 只拿到 macroToTimeline 产出的 action（含 nodeId/copyOf/lane，
    // 不携带 w9Coverage 载荷）。按 nodeId 回查运行时 cameraTrack 的 coverage 归属，
    // 否则演出到 11s 时仍会以 {copyOf:'n003'} 判 out_of_range 而静默跳过覆盖切镜。
    const runtimeId = copyNode.nodeId != null ? String(copyNode.nodeId) : '';
    if (runtimeId && (this.cameraTrack?.nodes || []).some(
      (node) => node && String(node.id) === runtimeId && (node.w9CoverageKey || node.w9Coverage)
    )) return { ok: true, reason: null };
    const source = this.findNode(copyNode.copyOf);        // 先 tracks 后 cameraTrack（findNode :1303）
    if (!source || this._isFreeCamNode(source)) return { ok: false, reason: 'orphan' };
    const trackId = this.nodeCharacterId(source.id);
    if (!trackId) return { ok: false, reason: 'orphan' };
    if (!this.isConvergeAction(trackId, source)) return { ok: false, reason: 'out_of_range' };
    return { ok: true, reason: null };
  }

  /** 在动作节点上创建一条机位副本（F0~F4）。
   *  返回 {ok, reason, node}；reason 供 UI 生成提示（呈现形态属 B5，N-03）。
   *  reason ∈ 'not_action' / 'out_of_range' / 'bad_lane' / 'lane_busy' / 'too_many' / 'no_subject' / 'create_failed'。
   *  校验顺序即策略 §8.4 的 ①→⑤，先便宜后昂贵。 */
  createCopy(actionNodeId, lane) {
    // ① 节点存在且是动作节点
    const src = this.findNode(actionNodeId);
    if (!src || this._isFreeCamNode(src)) return { ok: false, reason: 'not_action' };
    const trackId = this.nodeCharacterId(src.id);
    if (!trackId) return { ok: false, reason: 'not_action' };
    // ② 必须在汇流范围内
    if (!this.isConvergeAction(trackId, src)) return { ok: false, reason: 'out_of_range' };
    // ③ lane ∈ 1~4 且未被本动作占用（【第118轮·F0 收紧】原 0~4：lane0 是相机指令轴专属，副本无资格进——UI 三处调用本就只传 1~4，此处是 API 层对契约语义的收窄）
    const l = lane | 0;
    if (!(l >= 1 && l <= 4)) return { ok: false, reason: 'bad_lane' };
    const cams = this.cameraTrack.nodes || [];
    if (cams.some(n => n.copyOf === src.id && (n.lane ?? 0) === l)) {
      return { ok: false, reason: 'lane_busy', lane: l };
    }
    // ④ 同一动作最多 4 个副本
    const total = cams.filter(n => n.copyOf === src.id).length;
    if (total >= 4) return { ok: false, reason: 'too_many', count: total };
    // ⑤ subject = 副本的「被拍主体」（B3-D7 修正）。原实现 `subject = nodeCharacterId(src.id)`
    //   与 ① 的 trackId 是同一调用同一参数 ⇒ `no_subject` 恒不可达（死分支），且语义反了：
    //   A 轨上「拍 B」的动作，副本主体应是 B 而非 A（正反打的 A 侧/B 侧就是两个 subject）。
    //   故优先取动作节点自身 subject；'center' 不是具体主体 ⇒ 回落到动作所属轨。
    const subject = (src.subject && src.subject !== 'center') ? src.subject : trackId;
    if (!subject) return { ok: false, reason: 'no_subject' };
    // ⑥ 建副本：默认 type:'cut'——camera_converge 分支不读 azimuth/distance/elevation
    //    （实测），而副本的核心诉求正是「同动作不同机位」。
    // 第103轮 P1：手工建副本也写默认锚点（与生成链 W2 / 投递链 W6 同口径）。
    //   改前只写六个字段、无 anchor ⇒ 副本走 resolveShotPose 时 lookAt 回落固定眼高/身高中点，
    //   不变量「每个角色镜头指向一个锚点」在手工路径上不成立。副本默认景别 MEDIUM ⇒ upper。
    const copyShot = 'MEDIUM';
    const copyAnchor = defaultAnchorForShot(copyShot);
    if (!copyAnchor) return { ok: false, reason: 'create_failed' };
    const node = this.addCameraNode({
      type: 'cut',
      copyOf: src.id,
      lane: l,
      subject,
      shotType: copyShot,
      anchor: copyAnchor,
      isMovement: isMovementType(src.type),
    }, src.time);
    if (!node) return { ok: false, reason: 'create_failed' };
    return { ok: true, reason: null, node };
  }

  /** 删除一条副本（N-04：换来源 = removeCopy + createCopy，不允许改写 copyOf）。
   *  只接受带 copyOf 的相机轨节点；传入动作节点/非副本自由镜头 → false（不误删）。
   *  注：下面 `if (!id) return false;` 已由 P242B3-equiv.cjs 的 E-03 实证为冗余
   *  （findIndex 对 null id 返 -1，下一行 idx<0 同样拒）；保留是为空入参早退、少走一次遍历。 */
  removeCopy(copyNodeOrId) {
    const id = typeof copyNodeOrId === 'string' ? copyNodeOrId : (copyNodeOrId && copyNodeOrId.id);
    if (!id) return false;
    const cams = this.cameraTrack.nodes || [];
    const idx = cams.findIndex(n => n.id === id);
    if (idx < 0) return false;
    if (!cams[idx].copyOf) return false;   // 不是副本 ⇒ 拒绝（本函数只管副本生命周期）
    cams.splice(idx, 1);
    return true;
  }

  /** X-4：删除动作时级联清理指向它的机位副本。
   *  副本没有独立存在意义：copyOf 指向已删动作 = 孤儿，宏里仍会编译出 camera_cut 抢画面（D-2），
   *  而界面只有局部判定（_camStatusInfo 只判 orphan）能提示，用户无从知道该删哪一条。
   *  只删 copyOf === nodeId 的相机节点；倒序 splice 保持 cameraTrack.nodes 的数组引用不变
   *  （渲染闭包/小地图遍历持有该引用，重新赋值会让它们短暂指向旧数组）。
   *  第79轮注释迁移至此：镜头字段已铺平到动作节点，删动作即自然删镜头字段，无需找独立镜头对象。 */
  _removeCopiesOf(nodeId) {
    if (!this.cameraTrack || !Array.isArray(this.cameraTrack.nodes)) return 0;
    const nodes = this.cameraTrack.nodes;
    let removed = 0;
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (nodes[i].copyOf === nodeId) { nodes.splice(i, 1); removed++; }
    }
    if (removed > 0) console.warn(`[CutPlayer] 删除动作「${nodeId}」级联删除 ${removed} 条机位副本`);
    return removed;
  }

  /** X-3：动作时间的单一写入入口（第247轮 B6；第277轮 R7 裁决改为「偏移守恒」）。
   *  为什么必须单源：时间写入散落在汇流图动作拖拽 cut-player.html:8403、机位节点拖拽 :8570、时间轴排序回填 :7331。
   *  副本时刻语义（三条证据必须一起读，单读任一条都会得出相反结论）：① 规格书13-…-第242轮.md
   *  G-03/D-03「副本可拖到任意时刻、不回写来源」② 同书 §8.2「有效性只取决于来源（与 lane/time 无关）」
   *  ③ D-12（B6 关闭）「来源移动必须带动副本」⇒ 唯一同时成立的写法是位移守恒：副本=来源+偏移，
   *  拖副本改偏移（只写自己）、拖来源按 delta 平移整族。反例（改前）：绝对吸附 ⇒ 来源一动偏移被静默清零，
   *  且判定不读副本 time（3020-3028）⇒ 清零后无任何判据/界面能发现。
   *  返回更新后的节点；节点不存在/入参非法（NaN、负数）返回 null，不静默写 0。 */
  /** WP25：横向拖拽传入 { followPairs:true } 时，同一 W10 绑定组件整组平移；
   *  普通单点写入（宏导入/恢复/调度事务）仍保持原语义，避免无关迁移。 */
  setNodeTime(nodeId, t, options = {}) {
    if (options && options.followPairs === true) {
      return setCombatNodeTimeWithPairFollow(this, nodeId, t, {
        writeNode: (id, time) => this._setNodeTimeRaw(id, time),
      });
    }
    return this._setNodeTimeRaw(nodeId, t);
  }

  _setNodeTimeRaw(nodeId, t) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    const v = Number(t);
    if (!Number.isFinite(v) || v < 0) return null;
    const prevT = node.time, r3 = x => Math.round(x * 1000) / 1000;              // 偏移基准=旧时刻，不是新时刻
    node.time = r3(v);
    if (!this._isFreeCamNode(node) && this.cameraTrack && Array.isArray(this.cameraTrack.nodes)) {
      const d = r3(node.time - prevT); let n = 0, cpt = 0;
      if (d !== 0) for (const c of this.cameraTrack.nodes) { if (c.copyOf !== nodeId) continue; const w = r3(c.time + d), nx = w < 0 ? 0 : w; if (nx === c.time) continue; c.time = nx; n++; if (nx !== w) cpt++; }
      if (n > 0) console.warn(`[CutPlayer] 动作「${nodeId}」时间 ${prevT}s → ${node.time}s，${n} 条副本同步位移 ${d}s（各自偏移保留）`); if (cpt > 0) console.warn(`[CutPlayer] 副本偏移压到 0：${cpt} 条（来源左移越过时间域下限，该条偏移已缩短）`);
    }
    return node;
  }

  /** D-22：节点时长的单一写入入口（第247轮 B9b）。
   *  WP25：拉伸动作块时长传入 { followPairs:true } 时，按接触差同步移动对端，保持接触帧对齐；
   *  其他批量/宏工单仍走原单点写入。 */
  setNodeDuration(nodeId, dur, options = {}) {
    if (options && options.followPairs === true) {
      return setCombatNodeDurationWithPairFollow(this, nodeId, dur, {
        writeDuration: (id, d) => this._setNodeDurationRaw(id, d),
        writeNode: (id, time) => this._setNodeTimeRaw(id, time),
      });
    }
    return this._setNodeDurationRaw(nodeId, dur);
  }

  _setNodeDurationRaw(nodeId, dur) {
    const node = this.findNode(nodeId);
    if (!node) return null;
    const v = Number(dur);
    if (!Number.isFinite(v) || v <= 0) {
      console.warn(`[CutPlayer] 拒绝写入非法时长：节点「${nodeId}」duration=${dur}`);
      return null;
    }
    node.duration = Math.round(v * 1000) / 1000; if (node['durationSource'] === 'legacy-import-default-duration' || node['durationSource'] === 'implicit-compiler-default') node['durationSource'] = 'explicit-action-duration';
    // W11 WP-04：时长是 W10 接触派生输入。这里只刷新 W10 派生缓存；
    // 播放宏/resolvedTimes/修订号仍由 W9 事务提交统一 invalidate，避免预览期破坏批量清理契约。
    this._syncW10Contacts();
    return node;
  }

  /**
   * W11 WP-05：设置节点播放策略（legacy/fill/hold-tail/loop）。
   * UI/CLI 统一走 timing.setPlaybackPolicy；撤销边界由 W9 timeline edit 事务包裹。
   * @param {string} nodeId
   * @param {object|null} playback null/legacy = 清除 sidecar 策略
   * @param {object} [extraArgs] 可选 duration/tail/hitstopSeconds/rate
   */
  setPlaybackPolicy(nodeId, playback, extraArgs = {}) {
    const operation = {
      op: 'timing.setPlaybackPolicy',
      target: { id: nodeId },
      args: { playback, ...extraArgs },
      idempotencyKey: `playback-policy:${nodeId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      risk: 'safe',
    };
    return executeTimelineEditOp(this, operation);
  }

  dispose() {
    this.stop();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}

// 导出工具供 UI 使用
export { ACTION_EVENT_MAP, PoseSnapshot, applyEase };

/**
 * 镜头排序唯一比较器（第242轮·B1-2 / C-02 · 单一事实源）。
 *
 * 时间优先；同刻按 lane 升序 ⇒ F4 排最后 ⇒ 在稳定排序中最后执行 ⇒ 最后写入 ⇒ 生效
 * （执行层只有一个相机槽，`moveTo` 直接赋值 `activeAction`，见 js/cinematic.js:200-212）。
 *
 * 调用点必须全部收敛到本函数，各写一遍 ⇒ 渲染顺序与播放顺序分叉：
 *   js/cut-player.js   3 处（已改）—— addCameraNode / buildMacro / importMacroLanguage
 *   cut-player.html    2 处（已改）—— 汇流图时序边渲染 / 镜头节点渲染
 *   cut-player.html    1 处（待 B4 实施）—— 镜头节点拖拽 move 内的重排
 *
 * lane 缺省按 0（用 ?? 不用 ||）：与 azimuth=0 同类坑，0 是合法值，不能用 truthy 吞掉。
 * 注意：lane 目前没有任何生产者（copyOf/lane 的写入属 B2/B3），所以本比较器当前
 *   退化为「纯按 time 排」，与改动前行为等价——这是刻意的零回归，不是失效。
 */
export function camOrder(a, b) {
  return (a.time - b.time) || ((a.lane ?? 0) - (b.lane ?? 0));
}

/**
 * 镜头时长口径（X-5·单一事实源，第247轮 B6）。
 *
 * 为什么必须单源：addCameraNode 里「尾帧校验」与「节点落盘」原本各写一份
 *   `camDef.duration || 2` / `camDef.duration || (cut ? 0 : 2)`：
 *   · `||` 把显式 0 当缺失 ⇒ cut 的瞬时硬切（duration=0）在校验时被放大成 2 秒，
 *     `time + 2 > tail` 就把一个合法的尾帧硬切拒掉（P247-integrity D1/D3 实证）；
 *   · 两处口径一旦分叉，就会出现「校验按 2 拒绝、落盘按 0 存」的不可诊断状态。
 * 语义：duration 显式给出（含 0）即尊重；缺省才按类型（cut=0，其余=2）。
 * 空串/NaN/Infinity 视为缺失，避免 `time + ''` 拼成字符串。
 */
function camDefaultDuration(camDef) {
  const d = camDef ? camDef.duration : undefined;
  if (d !== undefined && d !== null && d !== '') {
    const n = Number(d);
    if (Number.isFinite(n)) return n;
  }
  return (camDef && camDef.type === 'cut') ? 0 : 2;
}
