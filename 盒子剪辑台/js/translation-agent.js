/**
 * 三窗口翻译Agent
 * 故事(1) ↔ 分镜(2) ↔ 宏语言(3) 双向转换
 * 基于规则引擎，不依赖外部AI
 */

import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, isActionType, getActionMeta, sceneTypeLabel, SCENE_TIME_LABELS, SCENE_WEATHER_LABELS, SCENE_PARTICLE_LABELS } from './node-registry.js?v=202612292140';
// WP32-5/3：本地模板的移动防守闭环——对照表识别出移动防守后只写语义动作行，路径统一由 defense-mobility 按真实站位规划补齐。
import { isMovableDefense, completeDefensePathsInMacroText, defenseMobilityOf } from './defense-mobility.mjs?v=202612292140';
import { matchActionFromText, SHOT_ALIAS, SHOT_DISTANCE, normalizeShotKeyByTables, findEmotionBeatAtTime, matchLensFromText, matchSupportFromText, matchRelationFromText, matchAnchorFromText, ANCHOR_GROUPS, isOverShoulderKey, defaultAnchorForShot } from './cinematic-grammar.js?v=202612292140';
import { matchRigByText, RIG_EXECUTOR, SHOT_LEXICON, lookupLexicon, resolveMoveExpression, matchRigAliasInText, RIG_LEXICON, NO_MOVE_WORDS, NO_MOVE_TRAJECTORY_CN, matchNoMoveIntentInText } from './shot-lexicon.js?v=202612292140';
import { CAMERA_MOVES } from './shot-system.js?v=202612292140'; // ★ 第253轮 L2：MOVE_TYPE 权威源（14 项带 type/direction）
import { parseMacroLanguage } from './macro-system.js?v=202612292140';
// ★ 第81轮 D3：镜头质检出闸（工单-第81轮）。critiqueShots 只读，本模块只喂记录与存最近结果。
// ★ 第88轮：consumeExecutedLookHeights 为执行层回喂消费口（refreshShotCritiqueFromExecution 用）。
import { critiqueShots, consumeExecutedLookHeights } from './shot-critic.js?v=202612292140';
import { isStructuredStoryboard, SHOT_PHRASE, stripInlineMachineLabels } from './converters/reverse-parse.js?v=202612292140';
// WP18-5-2/8：战斗节拍 id 单一真源（与 analyzer 的 COMBAT_BEATS 同表，不在此手抄第二份）
import { COMBAT_BEAT_IDS } from './narrative/action-choreo-policy.mjs?v=202612292140';
import { normalizeAnchorKeyStrict } from './converters/anchor-key.js?v=202612292140';
// WP21-API-1：动作中文/英文词条 → 注册表合法 key 的共享单一入口（API normalize 同源）
import { resolveActionIdByText } from './converters/action-grounding.mjs?v=202612292140';
import { extractCombatFacts, injectCombatCuesIntoShotDesc, summarizeCombatFacts, buildCombatCueTokens } from './narrative/combat-facts.mjs?v=202612292140';
import { getDuration as getActionClipDuration } from './actions/action-registry.js?v=202612292140';
import { isEngagementActionEligible } from './w10-engagement-profile.mjs?v=202612292140';
import { contactTime } from './combat-interaction.mjs?v=202612292140';
import { actionNaturalCost, speechSeconds } from './time-cost.js?v=202612292140';
import { canonicalizeSceneType, isSceneType } from './converters/scene-types.js?v=202612292140';
// W7a：汇流配方间距域、近景 OTS 走位阈值与强收敛判定的共享内核。
import {
  NEAR_OTS_WALK,
  isStrongConvergenceRecipe,
} from './combo-spacing.mjs?v=202612292140';
// ★ 第94轮 W3-A：单链窗口拟合器外提到共享模块 window-fit.js（入场/战斗/社交规划器共用；
//   2→3 API 的 W4-D 回压与判据也 import 同一份，禁第二份实现）。本地别名保持原调用点零改动。
import { fitBeatEventsToWindow as _fitBeatEventsToWindow, fitBeatLinesToWindow as _fitBeatLinesToWindow, fitBeatChainsToWindow, clampEventsToWindow, chainSpanSeconds } from './window-fit.js?v=202612292140';
// 皮肤取值域真源：characters.js 的 CHARACTER_SKINS（批次6：取代旧 5 皮肤硬编码）。
import { CHARACTER_SKINS } from './characters.js?v=202612292140';
// 第111轮 W5e：200 套 MC 皮肤的同步生成索引（manifest fetch 是异步，校验器必须同步）。
import { MC_SKIN_IDS, MC_SKIN_INDEX } from './mc-skin-catalog.generated.mjs?v=202612292140';

// ============================================================
// [场景] 区块已知字段集 —— 单一真源（第7轮 rule 9）
//   原为 storyboardToMacro 里的局部 const，与 判据/r210-extract-contract.mjs
//   各写一份。现导出，判据侧 import 本表，新增场景字段只改一处。
// ============================================================
export const SCENE_KNOWN_FIELDS = Object.freeze(
  ['type', 'time', 'weather', 'fog', 'particles', 'duration', 'rate']);

// ============================================================
// ★ 第92轮·05-U1：动作词 → 注册表标准用语（cn[0]）映射，63 类型全量派生（零手抄）。
//   分支 2 剥取器（storyboardToStory）的叙述词经此统一，根治「走路 vs 行走」失配
//   （05 指导文件 §6 K2）。键 = 注册表 cn 词全集，值 = cn[0]（第210轮标准语言表首位）；
//   同键首见优先（多类型共享词罕见，按注册表序取先）。导出供判据消费。
// ============================================================
export const ACTION_CN_MAP = (() => {
  const m = new Map();
  for (const k of ACTION_TYPE_KEYS) {
    const meta = getActionMeta(k);
    const label = (meta && meta.cn && meta.cn[0]) || '';
    if (!label) continue;
    if (!m.has(label)) m.set(label, label);
    for (const w of (meta.cn || [])) if (!m.has(w)) m.set(w, label);
  }
  return m;
})();


// ============================================================
// 20261228：旧 IDEAL_EXAMPLES（原 js/presets/basic 三件套）已随旧预设退役，
// 主页默认示例改由 game.js 直接取新场景预设（cliff-duel-25），翻译代理不再承载预设示例。
// ============================================================


// ============================================================
// 速度语义推断 — 根据分镜描述中的关键词推断行走速度
// 用于 1D 移动混合空间：speed=1→慢速(更多idle), speed=2→中速, speed=3→快速(完全walking)
// ============================================================

/**
 * 根据上下文描述推断行走速度
 * @param {string} context - 分镜描述或动作上下文
 * @returns {number} 速度值 1~3
 */
export function inferWalkSpeed(context) {
  if (!context) return 2;
  const text = context.toLowerCase();

  // 快速：冲、跑、飞奔、疾驰、快步、小跑、匆匆
  if (/冲|跑|飞奔|疾驰|快步|小跑|匆匆|迅速|快速|猛冲/.test(text)) {
    return 3;
  }
  // 慢速：缓缓、慢慢、缓步、踱步、缓慢、慢悠悠、轻步
  if (/缓缓|慢慢|缓步|踱步|缓慢|慢悠悠|轻步|悄悄|蹑手|慢慢走/.test(text)) {
    return 1;
  }
  // 中速（默认）
  return 2;
}

/**
 * P11: 根据分镜语义推断2D移动混合坐标
 * @param {string} context - 分镜描述或动作上下文
 * @returns {{x: number, y: number, mode: 'walk'|'run', speed: number}}
 *   x,y 为2D混合空间坐标；mode 决定用 walk 还是 run 宏命令；speed 为移动速度
 */
export function inferMoveBlend2D(context) {
  if (!context) return { x: 0.7, y: 0, mode: 'walk', speed: 2 };
  const text = context.toLowerCase();

  // 飞奔/疾驰/狂奔 → running 顶点
  if (/飞奔|疾驰|狂奔|拼命跑|全速/.test(text)) {
    return { x: 0.5, y: 1, mode: 'run', speed: 6 };
  }
  // 快跑/快速跑/跑起来 → 接近 running 顶点
  if (/快跑|快速跑|跑起来|奔跑|冲过去|冲过来|冲向/.test(text)) {
    return { x: 0.5, y: 0.85, mode: 'run', speed: 5 };
  }
  // 小跑/快步走/匆匆走 → walking-running 中间偏上
  if (/小跑|快步|匆匆|迅速走|快速走/.test(text)) {
    return { x: 0.6, y: 0.4, mode: 'walk', speed: 3.5 };
  }
  // 慢走/缓缓走/踱步 → idle-walking 中间
  if (/缓缓|慢慢|缓步|踱步|缓慢|慢悠悠|轻步|悄悄|蹑手/.test(text)) {
    return { x: 0.4, y: 0, mode: 'walk', speed: 1.2 };
  }
  // 正常走/走来/走去/走进 → walking 顶点附近
  if (/走|步|行|移动|靠近|接近|离开|离去|入场|登场/.test(text)) {
    return { x: 0.85, y: 0, mode: 'walk', speed: 2.5 };
  }
  // 默认：中速行走
  return { x: 0.7, y: 0, mode: 'walk', speed: 2 };
}

// ============================================================
// 动作分类决策框架 v1 — 基于5大分类的三级决策
// 分类：locomotion(移动) / pose(姿态) / social(社交) / emotion(情绪) / combat(战斗)
// 三级决策：类别判断 → 候选动作 → 选择规则（含连贯性/上下文/参数）
// 联动：P0 at_end模式（一次性动作退出）、P1 移动混合（locomotion类自动speed）
// ============================================================

/** 动作分类关键词映射 — 用于从分镜描述判断动作类别 */
const CATEGORY_KEYWORDS = {
  locomotion: {
    // FIX-P2-22: 将'跳跃'/'跳'从combat移到locomotion，跳跃本质是位移动作而非战斗动作
    // 风险：战斗语境中的"跳跃攻击"可能被误判为locomotion，导致不生成attack
    // 盲点："跳劈""跳跃斩"等复合词仍含攻击关键词，会被combat同时命中，combat权重1.2更高所以仍判为combat
    // 缓解：保留combat中的'跃起攻击'语义通过'攻击'等词触发；纯'跳跃'归locomotion
    keywords: ['走', '步', '行', '移动', '靠近', '接近', '离开', '离去', '退', '撤', '跑', '冲', '奔', '入场', '登场', '走来', '走入', '走近', '从远处', '跳跃', '跳', '跃起'],
    weight: 1.0,
  },
  pose: {
    keywords: ['坐', '站', '蹲', '跪', '躺', '倒下', '起身', '站起', '姿态', '姿势'],
    weight: 0.9,
  },
  social: {
    keywords: ['挥手', '招手', '点头', '摇头', '鞠躬', '行礼', '指向', '指着', '示意', '指引', '交谈', '对话', '说道', '说起', '商量', '讨论', '聊天', '诉说', '寒暄', '欢迎', '打招呼', '问候', '道别', '告别', '拥抱', '拍肩', '环顾', '张望', '观察', '看'],
    weight: 1.0,
  },
  emotion: {
    keywords: ['欢呼', '胜利', '庆祝', '高兴', '兴奋', '激动', '伸展', '伸懒腰', '放松', '疲惫', '叹气', '耸肩', '无奈', '困惑', '疑惑'],
    weight: 0.8,
  },
  combat: {
    // FIX-P2-22: 移除'跳跃'/'跳'，已移到locomotion
    keywords: ['攻击', '交战', '交锋', '战斗', '打斗', '殴打', '砍', '劈', '刺', '拳', '脚', '踢', '上勾', '连击', '连续', '闪避', '躲', '受击', '被打', '命中', '反击', '回击', '对峙', '僵持', '蓄势', '施法', '魔法', '法术', '念咒', '后撤', '后退', 'backstep'],
    weight: 1.2,  // 战斗类权重更高，避免被社交类误判
  },
};

/** 动作分类 → 候选动作映射（含默认参数）
 *  [SSOT-ALIGN] 本块全部数值以 SINGLE_SOURCE_OF_TRUTH.md §1.1 / characters.js 为准（2026-09-15 对齐） */
const CATEGORY_ACTIONS = {
  locomotion: [
    { action: 'walk', defaultDuration: null, defaultIntensity: 1.0 },
    { action: 'idle', defaultDuration: null, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: 补充 run 动作，此前 CATEGORY_ACTIONS 遗漏 run（SSOT §8.1.3 已记录该遗漏）
    // 风险: inferWalkSpeed 仍只对 walk 生效，run 的 speed 由 P11 blend2d 速查覆盖
    // 盲点: 若后续有按 category 遍历候选动作的逻辑，run 首次进入候选池可能改变动作选择概率
    // 日期: 2026-09-15
    // run: 循环动作 duration=null，intensity 默认 1.0，范围 [0.3,1.5]，isOneShot=false（SSOT §1.1）
    { action: 'run', defaultDuration: null, defaultIntensity: 1.0 },
  ],
  pose: [
    // [SSOT-ALIGN] 修改原因: sit=2.5 / stand=2.0 为借用值（SSOT §1.1 注、§8.3.1：characters.js 无 duration 形参），数值与原值一致，确认保留
    // 风险: characters.js 若后续为 sit/stand 增加 duration 形参，此借用值可能被覆盖
    // 盲点: 无
    // 日期: 2026-09-15
    { action: 'sit', defaultDuration: 2.5, defaultIntensity: 1.0 },
    { action: 'stand', defaultDuration: 2.0, defaultIntensity: 1.0 },
  ],
  social: [
    // [SSOT-ALIGN] 修改原因: wave defaultDuration 2.5→2.0、defaultIntensity 0.9→1.0（SSOT §1.1；wave 混合空间顶点即 intensity=1.0）
    // 风险: 模板/示例中 wave dur=2.5 的旧时序会被新默认值压缩 0.5s
    // 盲点: wave 混合空间下限 0.4，intensity<0.4 时 blendValue=0 不挥手（SSOT §2.4 推断值）
    // 日期: 2026-09-15
    { action: 'wave', defaultDuration: 2.0, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: nod defaultDuration 1.5→1.0（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'nod', defaultDuration: 1.0, defaultIntensity: 0.7 },
    // [SSOT-ALIGN] 修改原因: shake_head defaultDuration 2.0→1.0（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'shake_head', defaultDuration: 1.0, defaultIntensity: 0.8 },
    // [SSOT-ALIGN] 修改原因: bow defaultDuration 3.0→1.5（SSOT §1.1）
    // 风险: 提示词正文 line 2937 仍写 bow(鞠躬,2.0)，与本值不一致（KB 层待清理项，未改）
    // 盲点: 无；日期: 2026-09-15
    { action: 'bow', defaultDuration: 1.5, defaultIntensity: 0.8 },
    // [SSOT-ALIGN] 修改原因: point defaultDuration 2.5→2.0（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'point', defaultDuration: 2.0, defaultIntensity: 0.8 },
    // [SSOT-ALIGN] 修改原因: look_around defaultDuration 2.0→3.0（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'look_around', defaultDuration: 3.0, defaultIntensity: 0.6 },
    // [SSOT-ALIGN] 修改原因: shrug 从 emotion 移到 social（characters.js 内部状态 shrugging 列在 social 分类，SSOT §1.1/§8.1.2 裁定）；defaultDuration 1.5→1.0
    // 风险: 按 category 选候选动作时，情绪类语境可能不再选到 shrug
    // 盲点: 若后续 characters.js 把 shrugging 改归 emotion，此处需同步移回
    // 日期: 2026-09-15
    { action: 'shrug', defaultDuration: 1.0, defaultIntensity: 0.6 },
  ],
  emotion: [
    // [SSOT-ALIGN] 修改原因: cheer defaultDuration 2.5→2.0、defaultIntensity 0.9→1.0（SSOT §1.1；cheer 混合空间顶点即 1.0）
    // 风险: 双人 cheer 同步编排示例（_A cheer dur=2.5）未在本块，时序示例仍为旧值
    // 盲点: cheer 混合空间下限 0.3，<0.3 时 blendValue=0（SSOT §2.4 推断值）
    // 日期: 2026-09-15
    { action: 'cheer', defaultDuration: 2.0, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: stretch 原值 dur=2.0/int=0.7 与 SSOT §1.1 一致，确认保留
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'stretch', defaultDuration: 2.0, defaultIntensity: 0.7 },
  ],
  combat: [
    // [SSOT-ALIGN] 修改原因: attack defaultDuration 1.2→1.0（SSOT §1.1）
    // 风险: 战斗连招间隔模板（attack→间隔1.0s）节奏可能变紧
    // 盲点: attack 混合空间顶点 1.3，intensity>1.3 渲染层会被 clamp（SSOT §2.3）
    // 日期: 2026-09-15
    { action: 'attack', defaultDuration: 1.0, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: kick defaultDuration 1.2→0.8（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'kick', defaultDuration: 0.8, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: uppercut 原值 dur=1.0/int=1.1 与 SSOT §1.1 一致，确认保留
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'uppercut', defaultDuration: 1.0, defaultIntensity: 1.1 },
    // [SSOT-ALIGN] 修改原因: cast defaultDuration 3.0→2.0（SSOT §1.1）
    // 风险: 提示词正文 line 2939 仍写 cast(施法,2.5)，与本值不一致（KB 层待清理项，未改）
    // 盲点: 无；日期: 2026-09-15
    { action: 'cast', defaultDuration: 2.0, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: jump 在 characters.js 内部状态为 jumping，归 combat 分类（SSOT §1.1/§8.1.1 裁定）；从 locomotion 移回 combat，dur=1.0/int=1.0 与原值一致
    // 风险: 本文件原 FIX-P2-22 注释曾"有意"把 jump 移到 locomotion，此修改回退该意图；按 category=locomotion 选候选的逻辑将不再选到 jump
    // 盲点: 后续若 characters.js 决定把 jump 改归 locomotion（需同步改 ACTION_CATEGORY_MAP 与过渡矩阵），此处需同步移回
    // 日期: 2026-09-15
    { action: 'jump', defaultDuration: 1.0, defaultIntensity: 1.0 },
    // [SSOT-ALIGN] 修改原因: hit defaultDuration 1.4→0.5（SSOT §1.1）；hit 是唯一允许被抢拍的一次性动作，短时长与其"即时响应"定位一致
    // 风险: few-shot/模板中 hit dur=1.4/1.5/1.8 的旧示例未改，时序口径不一
    // 盲点: 无；日期: 2026-09-15
    { action: 'hit', defaultDuration: 0.5, defaultIntensity: 1.1 },
    // [SSOT-ALIGN] 修改原因: dodge defaultDuration 1.5→0.6（SSOT §1.1）
    // 风险: few-shot 中 dodge dur=1.5/1.0/1.1 的旧示例未改
    // 盲点: 无；日期: 2026-09-15
    { action: 'dodge', defaultDuration: 0.6, defaultIntensity: 0.9 },
    // [SSOT-ALIGN] 修改原因: backstep defaultDuration 1.0→0.7（SSOT §1.1）
    // 风险: 无；盲点: 无；日期: 2026-09-15
    { action: 'backstep', defaultDuration: 0.7, defaultIntensity: 1.0 },
  ],
};

/** 动作连贯性规则 — 哪些动作之间过渡更自然 */
const COHERENCE_RULES = {
  // 高连贯性（同一类别内）
  highCoherence: [
    ['attack', 'kick'], ['kick', 'uppercut'], ['uppercut', 'attack'],  // 战斗连招
    ['nod', 'shake_head'], ['wave', 'nod'], ['bow', 'nod'],  // 社交组合
    ['walk', 'idle'], ['idle', 'walk'],  // 移动基础
    ['sit', 'stand'], ['stand', 'sit'],  // 姿态转换
  ],
  // 低连贯性（需要中间过渡或避免直接切换）
  lowCoherence: [
    ['wave', 'attack'], ['attack', 'wave'],  // 社交→战斗突兀
    ['cheer', 'attack'], ['attack', 'cheer'],  // 情绪→战斗突兀
    ['sit', 'attack'], ['attack', 'sit'],  // 坐姿→战斗需要先站起
    ['walk', 'sit'], ['walk', 'attack'],  // 行走中需要先停下
  ],
  // 一次性动作（退出时应使用 at_end 模式，等动作完成）
  oneShotActions: ['wave', 'attack', 'kick', 'uppercut', 'cast', 'jump', 'bow', 'nod', 'shake_head', 'look_around', 'point', 'cheer', 'hit', 'dodge', 'shrug', 'backstep', 'stretch'],
};

/**
 * 动作上下文 — 跟踪前一个动作、当前情绪、场景，用于连贯性判断
 */
export class ActionContext {
  constructor() {
    this.lastAction = null;       // 上一个动作
    this.lastCategory = null;     // 上一个动作类别
    this.lastTime = 0;            // 上一个动作时间
    this.currentEmotion = 'neutral';  // 当前情绪（neutral/happy/angry/tired）
    this.sceneType = 'plains';    // 场景类型
    this.actionHistory = [];      // 动作历史（最近5个）
  }

  /** 记录一个动作 */
  recordAction(action, category, time) {
    this.lastAction = action;
    this.lastCategory = category;
    this.lastTime = time;
    this.actionHistory.push({ action, category, time });
    if (this.actionHistory.length > 5) this.actionHistory.shift();
  }

  /** 判断两个动作之间的连贯性等级 */
  getCoherence(actionA, actionB) {
    if (!actionA || !actionB) return 'normal';
    const pair = [actionA, actionB].sort().join('->');
    for (const [a, b] of COHERENCE_RULES.highCoherence) {
      if ([a, b].sort().join('->') === pair) return 'high';
    }
    for (const [a, b] of COHERENCE_RULES.lowCoherence) {
      if ([a, b].sort().join('->') === pair) return 'low';
    }
    return 'normal';
  }

  /** 判断是否是一次性动作 */
  isOneShot(action) {
    return COHERENCE_RULES.oneShotActions.includes(action);
  }
}

/**
 * 动作分类器 — 从分镜描述判断动作类别
 */
export class ActionClassifier {
  /**
   * 从分镜描述判断动作类别
   * @param {string} desc - 分镜描述文本
   * @returns {{category: string, confidence: number, matchedKeywords: string[]}}
   */
  classify(desc) {
    if (!desc) return { category: 'social', confidence: 0.3, matchedKeywords: [] };

    const scores = {};
    const allMatched = [];

    for (const [category, config] of Object.entries(CATEGORY_KEYWORDS)) {
      let score = 0;
      const matched = [];
      for (const kw of config.keywords) {
        if (desc.includes(kw)) {
          score += 1;
          matched.push(kw);
        }
      }
      scores[category] = score * config.weight;
      if (matched.length > 0) allMatched.push(...matched);
    }

    // 找出最高分的类别
    let bestCategory = 'social';  // 默认社交类
    let bestScore = 0;
    let totalScore = 0;
    for (const [cat, score] of Object.entries(scores)) {
      totalScore += score;
      if (score > bestScore) {
        bestScore = score;
        bestCategory = cat;
      }
    }

    const confidence = totalScore > 0 ? bestScore / totalScore : 0.3;
    return { category: bestCategory, confidence, matchedKeywords: allMatched };
  }
}

/**
 * 动作选择器 — 在确定类别后，选择具体动作和参数
 */
export class ActionSelector {
  constructor() {
    this.classifier = new ActionClassifier();
  }

  /**
   * 从分镜描述选择动作（完整流程：分类→选择→参数）
   * @param {string} desc - 分镜描述
   * @param {ActionContext} context - 动作上下文
   * @returns {{category: string, action: string, params: {intensity: number, duration: number, speed: number}, confidence: number}}
   */
  select(desc, context = null) {
    // 1. 分类
    const { category, confidence, matchedKeywords } = this.classifier.classify(desc);

    // 2. 在类别内选择具体动作
    const action = this._selectActionInCategory(category, desc, matchedKeywords, context);

    // 3. 计算参数
    const params = this._calculateParams(category, action, desc, context);

    return { category, action, params, confidence };
  }

  /**
   * 在类别内选择具体动作
   */
  _selectActionInCategory(category, desc, matchedKeywords, context) {
    const candidates = CATEGORY_ACTIONS[category] || CATEGORY_ACTIONS.social;

    // 关键词精确匹配优先
    const keywordActionMap = {
      // locomotion
      '走': 'walk', '步': 'walk', '行': 'walk', '移动': 'walk', '靠近': 'walk', '接近': 'walk',
      '离开': 'walk', '离去': 'walk', '退': 'backstep', '撤': 'backstep',
      '跑': 'walk', '冲': 'walk', '奔': 'walk',
      // pose
      '坐': 'sit', '蹲': 'sit', '跪': 'sit', '倒下': 'sit',
      '站': 'stand', '起身': 'stand', '站起': 'stand',
      // social
      '挥手': 'wave', '招手': 'wave',
      '点头': 'nod',
      '摇头': 'shake_head',
      '鞠躬': 'bow', '行礼': 'bow',
      '指向': 'point', '指着': 'point', '示意': 'point', '指引': 'point',
      '交谈': 'nod', '对话': 'nod', '说道': 'nod', '说起': 'nod', '商量': 'nod', '讨论': 'nod', '聊天': 'nod', '诉说': 'nod',
      '寒暄': 'wave', '欢迎': 'wave', '打招呼': 'wave', '问候': 'wave',
      '道别': 'wave', '告别': 'wave',
      '环顾': 'look_around', '张望': 'look_around', '观察': 'look_around',
      // emotion
      '欢呼': 'cheer', '胜利': 'cheer', '庆祝': 'cheer', '高兴': 'cheer', '兴奋': 'cheer', '激动': 'cheer',
      '伸展': 'stretch', '伸懒腰': 'stretch', '放松': 'stretch', '疲惫': 'stretch',
      '耸肩': 'shrug', '无奈': 'shrug', '困惑': 'shrug', '疑惑': 'shrug',
      // combat
      '攻击': 'attack', '交战': 'attack', '交锋': 'attack', '战斗': 'attack', '打': 'attack', '砍': 'attack', '劈': 'attack', '刺': 'attack',
      '踢': 'kick', '脚': 'kick',
      '上勾': 'uppercut',
      '连击': 'attack', '连续': 'attack',
      '闪避': 'dodge', '躲': 'dodge',
      '受击': 'hit', '被打': 'hit', '命中': 'hit',
      '反击': 'attack', '回击': 'attack',
      '对峙': 'idle', '僵持': 'idle', '蓄势': 'idle',
      '施法': 'cast', '魔法': 'cast', '法术': 'cast', '念咒': 'cast',
      '跳跃': 'jump', '跳': 'jump',
      '后撤': 'backstep', '后退': 'backstep',
    };

    for (const kw of matchedKeywords) {
      if (keywordActionMap[kw]) {
        // 检查候选动作中是否有这个动作
        if (candidates.some(c => c.action === keywordActionMap[kw])) {
          return keywordActionMap[kw];
        }
      }
    }

    // 上下文连贯性：如果上一个动作和某个候选动作连贯性高，优先选择
    if (context && context.lastAction) {
      for (const cand of candidates) {
        if (context.getCoherence(context.lastAction, cand.action) === 'high') {
          return cand.action;
        }
      }
    }

    // 默认返回候选列表第一个
    return candidates[0].action;
  }

  /**
   * 计算动作参数（intensity/duration/speed）
   */
  _calculateParams(category, action, desc, context) {
    const candidates = CATEGORY_ACTIONS[category] || CATEGORY_ACTIONS.social;
    const cand = candidates.find(c => c.action === action) || candidates[0];

    let intensity = cand.defaultIntensity;
    let duration = cand.defaultDuration;
    let speed = null;

    // 强度修饰词
    // [SSOT-ALIGN] 修改原因: 语义推断上限 1.3→1.5，与 characters.js 全局 intensity clamp 1.5 一致（SSOT §2.1/§8.5）
    // 风险: "猛/狠/全力"修饰的动作可能输出 1.5，combat 混合空间顶点仅 1.3，>1.3 部分靠播放速度/幅度次级运动体现
    // 盲点: 渲染层最终仍由 characters.js clamp 到 1.5，此处放宽不会越界
    // 日期: 2026-09-15
    if (/猛|狠|用力|全力|重重|强烈/.test(desc)) intensity = Math.min(1.5, intensity + 0.3);
    if (/轻|微|稍|缓缓|慢慢|克制/.test(desc)) intensity = Math.max(0.4, intensity - 0.2);

    // 社交类 intensity 克制在 0.6-1.0（影视原则）
    // [SSOT-ALIGN] 修改原因: social 上限 0.9→1.0，与 characters.js wave 混合空间顶点 1.0 一致（SSOT §2.2：social≤1.0 为建议上限，渲染层无硬截断）
    // 风险: 原"social≤0.9"是翻译层更严建议，放宽后社交动作观感可能更夸张
    // 盲点: 提示词正文已同步把 social 天花板改为 1.0；wave 混合空间下限 0.4 仍未变
    // 日期: 2026-09-15
    if (category === 'social') {
      intensity = Math.max(0.6, Math.min(1.0, intensity));
    }

    // 战斗类 intensity 可以更高
    // [SSOT-ALIGN] 修改原因: combat 推断上限 1.3→1.5，与全局 clamp 1.5 一致（SSOT §2.1）
    // 风险: attack 混合空间顶点 1.3，intensity>1.3 时混合插值饱和，视觉不再线性增长
    // 盲点: 无；日期: 2026-09-15
    if (category === 'combat' && /猛|全力|重击/.test(desc)) {
      intensity = Math.min(1.5, intensity + 0.1);
    }

    // locomotion 类：自动计算 speed（和 P1 移动混合联动）
    if (category === 'locomotion' && action === 'walk') {
      speed = inferWalkSpeed(desc);
    }

    // 上下文：如果上一个动作是战斗类，当前社交类动作的 intensity 稍低（收势感）
    if (context && context.lastCategory === 'combat' && category === 'social') {
      intensity = Math.max(0.5, intensity - 0.1);
    }

    return { intensity: Math.round(intensity * 10) / 10, duration, speed };
  }
}

/**
 * 动作连贯性检查器 — 检查生成的动作序列是否连贯，给出优化建议
 */
export class CoherenceChecker {
  /**
   * 检查动作序列的连贯性
   * @param {Array<{time: number, action: string, char: string}>} actions - 动作列表
   * @returns {{issues: Array, suggestions: Array, score: number}}
   */
  check(actions) {
    const issues = [];
    const suggestions = [];
    let score = 100;

    // 按角色分组
    const byChar = {};
    for (const a of actions) {
      if (!byChar[a.char]) byChar[a.char] = [];
      byChar[a.char].push(a);
    }

    for (const [char, charActions] of Object.entries(byChar)) {
      charActions.sort((a, b) => a.time - b.time);

      for (let i = 1; i < charActions.length; i++) {
        const prev = charActions[i - 1];
        const curr = charActions[i];
        const timeGap = curr.time - prev.time;

        // 检查 1：低连贯性动作直接切换
        const ctx = new ActionContext();
        const coherence = ctx.getCoherence(prev.action, curr.action);
        if (coherence === 'low' && timeGap < 1.0) {
          issues.push({
            char, time: curr.time,
            type: 'low_coherence',
            detail: `${prev.action} → ${curr.action} 连贯性低，间隔仅 ${timeGap.toFixed(1)}s`,
          });
          suggestions.push({
            char, time: curr.time,
            suggestion: `在 ${prev.action} 和 ${curr.action} 之间插入 idle 或 face 过渡`,
          });
          score -= 10;
        }

        // 检查 2：一次性动作未完成就切换（和 P0 at_end 联动）
        if (ctx.isOneShot(prev.action) && timeGap < 0.5) {
          issues.push({
            char, time: curr.time,
            type: 'oneshot_interrupted',
            detail: `${prev.action}（一次性动作）仅 ${timeGap.toFixed(1)}s 后就切换到 ${curr.action}`,
          });
          suggestions.push({
            char, time: curr.time,
            suggestion: `延长 ${prev.action} 的持续时间，或使用 at_end 过渡模式等动作完成`,
          });
          score -= 8;
        }

        // 检查 3：行走中直接执行需要静止的动作
        if (prev.action === 'walk' && ['sit', 'attack', 'wave', 'bow'].includes(curr.action) && timeGap < 0.3) {
          issues.push({
            char, time: curr.time,
            type: 'walk_without_stop',
            detail: `行走中直接切换到 ${curr.action}，缺少 stop 过渡`,
          });
          suggestions.push({
            char, time: curr.time,
            suggestion: `在 ${curr.action} 之前插入 stop 动作`,
          });
          score -= 5;
        }
      }

      // 检查 4：同一时间点多个矛盾动作
      const byTime = {};
      for (const a of charActions) {
        const key = a.time.toFixed(1);
        if (!byTime[key]) byTime[key] = [];
        byTime[key].push(a.action);
      }
      for (const [time, acts] of Object.entries(byTime)) {
        if (acts.length > 1) {
          const hasConflict = acts.some(a => ['attack', 'wave', 'bow', 'sit'].includes(a)) &&
                              acts.some(a => ['walk', 'idle'].includes(a));
          if (hasConflict) {
            issues.push({
              char, time: parseFloat(time),
              type: 'conflicting_actions',
              detail: `同一时间点 ${time}s 存在矛盾动作: ${acts.join(', ')}`,
            });
            score -= 15;
          }
        }
      }
    }

    return { issues, suggestions, score: Math.max(0, score) };
  }

  /**
   * 自动修复动作序列的连贯性问题
   * P8: 诊断+自动修复 — 检测问题后自动插入过渡动作或调整时间
   * @param {Array<{time: number, action: string, char: string}>} actions - 动作列表
   * @returns {{fixedActions: Array, fixes: Array, beforeScore: number, afterScore: number}}
   */
  autoFix(actions) {
    // 先诊断
    const beforeResult = this.check(actions);
    const fixes = [];

    // 复制动作列表，避免修改原数据
    let fixedActions = actions.map(a => ({ ...a }));

    // 按角色分组处理
    const byChar = {};
    for (const a of fixedActions) {
      if (!byChar[a.char]) byChar[a.char] = [];
      byChar[a.char].push(a);
    }

    const newActions = [];

    for (const [char, charActions] of Object.entries(byChar)) {
      charActions.sort((a, b) => a.time - b.time);
      const charFixed = [];

      for (let i = 0; i < charActions.length; i++) {
        const curr = charActions[i];
        const prev = i > 0 ? charActions[i - 1] : null;

        // 修复 1：行走中未停直接执行动作 → 插入 stop
        if (prev && prev.action === 'walk' &&
            ['sit', 'attack', 'wave', 'bow'].includes(curr.action) &&
            (curr.time - prev.time) < 0.5) {
          const stopTime = Math.max(prev.time + 0.1, curr.time - 0.2);
          charFixed.push({ time: stopTime, action: 'stop', char, _autoInserted: true });
          fixes.push({
            char, type: 'walk_without_stop',
            detail: `在 walk→${curr.action} 之间插入 stop @${stopTime.toFixed(1)}s`,
          });
        }

        // 修复 2：低连贯性动作直接切换（间隔<0.5s）→ 插入 face 过渡
        if (prev) {
          const ctx = new ActionContext();
          const coherence = ctx.getCoherence(prev.action, curr.action);
          const timeGap = curr.time - prev.time;
          if (coherence === 'low' && timeGap < 0.5 &&
              !curr._autoInserted && !prev._autoInserted) {
            const faceTime = (prev.time + curr.time) / 2;
            // 检查是否已经有 face 动作在附近
            const hasNearbyFace = charFixed.some(a =>
              a.action === 'face' && Math.abs(a.time - faceTime) < 0.2
            );
            if (!hasNearbyFace) {
              charFixed.push({ time: faceTime, action: 'face', char, _autoInserted: true });
              fixes.push({
                char, type: 'low_coherence',
                detail: `在 ${prev.action}→${curr.action} 之间插入 face 过渡 @${faceTime.toFixed(1)}s`,
              });
            }
          }
        }

        // 修复 3：一次性动作被打断（间隔<0.3s）→ 推迟后一个动作
        if (prev) {
          const ctx = new ActionContext();
          const timeGap = curr.time - prev.time;
          if (ctx.isOneShot(prev.action) && timeGap < 0.3 &&
              !curr._autoInserted && !prev._autoInserted) {
            const newTime = prev.time + 0.4;
            curr.time = newTime;
            fixes.push({
              char, type: 'oneshot_interrupted',
              detail: `推迟 ${curr.action} 从 ${(prev.time + timeGap).toFixed(1)}s 到 ${newTime.toFixed(1)}s（等 ${prev.action} 完成）`,
            });
          }
        }

        charFixed.push(curr);
      }

      // 修复 4：同时间点矛盾动作 → 推迟后一个动作
      charFixed.sort((a, b) => a.time - b.time);
      for (let i = 1; i < charFixed.length; i++) {
        if (Math.abs(charFixed[i].time - charFixed[i - 1].time) < 0.05 &&
            !charFixed[i]._autoInserted) {
          const a1 = charFixed[i - 1].action;
          const a2 = charFixed[i].action;
          const hasConflict = (['attack', 'wave', 'bow', 'sit'].includes(a1) && ['walk', 'idle'].includes(a2)) ||
                              (['walk', 'idle'].includes(a1) && ['attack', 'wave', 'bow', 'sit'].includes(a2));
          if (hasConflict) {
            charFixed[i].time = charFixed[i].time + 0.3;
            fixes.push({
              char, type: 'conflicting_actions',
              detail: `推迟 ${a2} 0.3s，避免与 ${a1} 冲突`,
            });
          }
        }
      }

      charFixed.sort((a, b) => a.time - b.time);
      newActions.push(...charFixed);
    }

    // 移除内部标记
    const finalActions = newActions.map(({ _autoInserted, ...rest }) => rest);

    // 修复后重新诊断
    const afterResult = this.check(finalActions);

    return {
      fixedActions: finalActions,
      fixes,
      beforeScore: beforeResult.score,
      afterScore: afterResult.score,
    };
  }
}

// ============================================================
// 可用动作清单（用于验证宏语言完整性）
// ============================================================

// ★ 第184轮：本地 24 动作副本已废弃 —— 与核心引擎 31 动作脱节，
//   LLM / CLI 产出 fly/leap_fwd/leap_back/slide/pose/look_at/remove 会被判「未知动作」。
//   改为从 node-registry.js 单一真值派生，值 = 核心引擎 ACTION_EVENT_MAP 的 31 个 key。
//   保留导出名 AVAILABLE_ACTIONS，避免破坏既有引用点（值由 registry 派生，不再手写维护）。
export const AVAILABLE_ACTIONS = [...ACTION_TYPE_KEYS];

// 镜头动作（在 [镜头] 区块中使用）
// ★ 第184轮：原 4 个（move/orbit/fade_in/fade_out）与核心引擎 8 镜头 type 脱节。
//   改为 node-registry 的 CAMERA_TYPE_KEYS（8 个）。fade_in/fade_out 不是镜头 node type
//   （它们是播放器转场效果，不是 cameraTrack 节点），故不再列入镜头动作白名单。
export const CAMERA_ACTIONS = [...CAMERA_TYPE_KEYS];

// 皮肤列表：取值域从 characters.js 的 CHARACTER_SKINS 读取，不再硬编码旧 5 皮肤。
// 【待对齐】v4 皮肤体系（none/soldier/xbot，见 outfit-panel）尚未与旧 CHARACTER_SKINS
// 分区着色打通；此处以兼容表为准，皮肤分区着色待皮肤批次对齐。
export const AVAILABLE_SKINS = Object.freeze(Object.keys(CHARACTER_SKINS));

// 第111轮 W5e：旧六皮肤 + 200 套 MC 库 id 都是合法宏值；服装白名单与 macro-system 对齐。
const MC_SKIN_ID_SET = new Set(MC_SKIN_IDS);
const KNOWN_MACRO_SKINS = new Set([...AVAILABLE_SKINS, ...MC_SKIN_IDS]);
const MACRO_GARMENT_KINDS = new Set(['none', 'soldier', 'xbot', 'mc']);

function levenshteinDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

function suggestMacroSkins(input, limit = 3) {
  const q = String(input || '').toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const s of MC_SKIN_INDEX) {
    const words = [s.id, s.name, s.role, s.style, ...(s.aliases || [])];
    let score = Infinity;
    for (const w0 of words) {
      const w = String(w0).toLowerCase();
      if (!w) continue;
      if (w === q) score = Math.min(score, 0);
      else if (w.includes(q) || q.includes(w)) score = Math.min(score, 1);
      else if (w.length <= 24 && q.length <= 24) score = Math.min(score, levenshteinDistance(q, w));
    }
    if (score <= 3) scored.push({ id: s.id, score });
  }
  for (const id of AVAILABLE_SKINS) {
    if (id.includes(q) || q.includes(id)) scored.push({ id, score: 1 });
  }
  return [...new Map(scored.sort((a, b) => a.score - b.score).map((x) => [x.id, x.id])).values()].slice(0, limit);
}

// 场景类型
export const AVAILABLE_SCENES = ['plains', 'castle', 'village', 'forest', 'palace', 'bridge', 'camp', 'tower'];

// ============================================================
// 电影级分析引擎集成
// ============================================================

import { CinematicAnalyzer, cleanSentenceForDesc } from './cinematic-analyzer.js?v=202612292140';

let _cinematicAnalyzer = new CinematicAnalyzer();
// ============================================================
// 1 → 2：故事描述 → 分镜脚本（电影级增强版）
// ============================================================

/**
 * Grounded content filter: remove/replace unachievable visual elements
 * Ensures story and storyboard text only contains what the engine can render
 */
export function filterUnachievableElements(text) {
  if (!text) return text;
  // [REFACTOR-GROUNDED] 统一接地过滤规则 | 原因: 本文件内有三处内联实现(996/1014/1579)内容不一致易漂移，translation-rules.js还有声明式GROUNDED_FILTER_RULES | 方案: 以本函数为唯一活实现，合并三处所有词条(共21个)，另外两处改为调用本函数 | 风险: 实现2(storyToStoryboard)之前缺少6个词条，统一后会多过滤6个词(模糊背景/变焦/移轴/手持晃动/嘴角上扬/面露/面带/剪影效果)，可能改变story→storyboard输出 | 盲点: translation-rules.js的GROUNDED_FILTER_RULES仍是声明式数据，未被本函数使用，后续可进一步统一为从translation-rules.js导入 | 日期:2026-09-20
  // WP20-3：不可渲染元素接地只做“删除/中性化”，不再把一种动作语义替换成另一种动作：
  //   旧表「微笑→点头、蹙眉/皱眉→摇头、击掌→欢呼、握手→鞠躬」会在分析前伪造动作
  //   （如「皱眉环顾四周」变成「摇头环顾四周」）。表情/手势词保留给镜头策略作反应线索，
  //   若没有对应动作卡则不生成替代动作；真正写出的点头/摇头/挥手仍走正常动作识别。
  const GROUNDED_REPLACEMENTS = {
    '慢动作': '', '景深': '', '虚化': '',
    '模糊背景': '', '变焦': '', '移轴': '', '手持晃动': '',
    '嘴角上扬': '', '面露': '', '面带': '',
    '剪影效果': '', '侧逆光': '', '轮廓光': '',
    // 以下来自storyboardToMacro内联实现(原1579行)，之前独有的直接移除词
    '补光': '', '呼吸声': '', '内心独白': '', '画外音': '',
  };
  let result = text;
  for (const [term, replacement] of Object.entries(GROUNDED_REPLACEMENTS)) {
    result = result.replace(new RegExp(term, 'g'), replacement);
  }
  return result;
}

export function storyToStoryboard(story, rigSink, opts = {}) {
  if (!story || !story.trim()) return '';

  // [REFACTOR-GROUNDED] 统一接地过滤：调用公共函数filterUnachievableElements，替代原内联11词条实现
  story = filterUnachievableElements(story);

  // 使用电影级分析器（_cinematicAnalyzer 恒真，basic 降级分支为死代码，已删除）
  let result = _storyToStoryboardCinematic(story, _cinematicAnalyzer, rigSink, opts);

  // === 场景氛围注入（思考锚点）：把故事中的环境氛围显式写入分镜首行 ===
  // 根因修复：此前 story→storyboard 丢失了"萤火虫/薄雾"等氛围词，
  // 导致后续 storyboard→macro 无法检测 particles/fog，场景配置残缺。
  const atmosphere = _extractAtmosphereLabels(story);
  if (atmosphere.length > 0) {
    // r244·方向2：场景键写中文标签（sceneTypeLabel 单一真值），使二级 storyboard→macro
    // 的 _detectSceneType 中文正则（森林/城堡/村庄…）能再次命中；此前写英文键 forest
    // 导致 leg2 漏检回退 plains，场景类型在 1→3 断链。
    const sceneType = _detectSceneType(story);
    const sceneLabel = sceneTypeLabel(sceneType) || sceneType;
    const sceneLine = `[场景] ${sceneLabel} | ${atmosphere.join(' | ')}`;
    result = sceneLine + '\n' + result;
  }

  return result;
}

// ★ 第186轮·缺陷③：镜头类型映射表。
//   name 从 SHOT_LEXICON.cn 派生（单一真值，消除重复 + 补全 15 景别）。
//   angle（俯视/平视/仰视）是「分镜渲染默认视角」—— shot-lexicon 69 颗粒不含视角语义，
//   属 cinematic-analyzer 本地取景渲染决策，故保留本地映射（补全 15 项，禁止残缺）。
export const SHOT_VIEW_ANGLE = Object.freeze({
  EXTREME_WIDE: '俯视', WIDE: '俯视', MEDIUM_WIDE: '俯视',
  MEDIUM: '平视', MEDIUM_CLOSE_UP: '平视', CLOSE_UP: '平视',
  EXTREME_CLOSE_UP: '平视', OVER_SHOULDER: '平视',
  LOW_ANGLE: '仰视', HIGH_ANGLE: '俯视', BIRD_EYE: '俯视',
  POV: '平视', MACRO: '平视', PROFILE: '平视', INSERT: '平视',
});
export const SHOT_TYPE_MAP = Object.freeze(
  Object.fromEntries(
    Object.entries(SHOT_LEXICON).map(([key, entry]) => [key, {
      name: entry.cn,
      angle: SHOT_VIEW_ANGLE[key] || '平视',
    }])
  )
);

/**
 * WP33：把显式武器攻守事实映射到 analyzer cameraPlan 镜头索引（纯函数，不改镜头切分）。
 * - 每个完整 fact 指定一个主镜头（primary）承载攻防配对结构化清单（同一镜时间窗对齐接触）；
 * - 同一攻守子句被 analyzer 拆出的后续 phase/slice 镜头标为 primary:false（只保留面向小反应，不重复产 attack/dodge，
 *   也不让 analyzer 错把乙/沈砚的防守相位写成 A闪避）。
 */
export function buildCombatPhaseFactAssignment(cameraPlan = [], choreography = null, facts = []) {
  const byIndex = new Map();
  const list = (facts || []).filter((f) => f && f.attackAction && f.defenseAction);
  if (!list.length || !Array.isArray(cameraPlan) || !cameraPlan.length) return byIndex;
  const usedPrimary = new Set();
  const clean = (s) => String(s || '').replace(/[，,。]+$/g, '').trim();
  let lastIdx = -1;
  for (const fact of list) {
    let idx = cameraPlan.findIndex((cam, i) => {
      if (usedPrimary.has(i)) return false;
      const pt = String(cam?.phaseText || '');
      const desc = String(cam?.desc || '');
      return (fact.attackClause && (pt.includes(fact.attackClause) || desc.includes(fact.attackClause)))
        || (fact.defenseClause && (pt.includes(fact.defenseClause) || desc.includes(fact.defenseClause)));
    });
    if (idx < 0) {
      idx = cameraPlan.findIndex((cam, i) => i > lastIdx && !usedPrimary.has(i));
      if (idx < 0) idx = cameraPlan.findIndex((cam, i) => !usedPrimary.has(i));
      if (idx < 0) idx = 0;
    }
    usedPrimary.add(idx);
    byIndex.set(idx, { fact, primary: true });
    lastIdx = Math.max(lastIdx, idx);
    // 同子句的后续相位/切片镜头归并到该 fact 的非主镜头（不重复生成攻/守卡）
    for (let k = 0; k < cameraPlan.length; k++) {
      if (usedPrimary.has(k) || byIndex.has(k)) continue;
      const pt = clean(cameraPlan[k]?.phaseText);
      if (!pt) continue;
      if ((fact.attackClause && pt.includes(clean(fact.attackClause))) || (fact.defenseClause && pt.includes(clean(fact.defenseClause)))) {
        byIndex.set(k, { fact, primary: false });
      }
    }
  }
  return byIndex;
}

function _storyToStoryboardCinematic(story, analyzer, rigSink, opts = {}) {
  // WP21-W10-4：显式武器攻守事实先于 analyzer 抽取——把故事里的专名（阿梨/沈砚等）绑定到 A/B，
  // 供 analyzer 使用同一套角色别名，避免未注册专名把动作归到错误人物轨。
  let combatFactsResult = null;
  try {
    combatFactsResult = extractCombatFacts(story);
  } catch (e) {
    combatFactsResult = null;
  }
  // WP18-5-5/7：反应策略默认 explicit-only（只拍文本写了的动作）；planner-augmented 需显式传参
  const analyzeOpts = {
    reactionPolicy: opts && opts.reactionPolicy === 'planner-augmented' ? 'planner-augmented' : 'explicit-only',
  };
  // 注意：不把 combat-facts 发现的新专名注入 analyzer 的 roleAliases。
  // 原因：analyzer 会据此把「攻击句/防守句」再拆成两个顺序镜头，而 W10 攻防接触需要在同一时间窗内对齐接触帧；
  // 上游结构事实通过分镜 desc 的结构化动作清单（parseStructuredActionCues 优先消费）一次性落到同一镜时间窗，
  // 保持镜头规划与原底座一致，避免为了修动作归属反而改动镜头切分。
  const analysis = analyzer.analyzeStory(story, analyzeOpts);
  if (rigSink && typeof rigSink === 'object') {
    rigSink.diagnostics = rigSink.diagnostics || {};
    rigSink.diagnostics.combatFacts = combatFactsResult ? summarizeCombatFacts(combatFactsResult) : null;
  }
  const combatCueState = { injected: new Set() };
  const cameraPlanRefForAssign = analysis.cameraPlan || [];
  const phaseFactAssignment = buildCombatPhaseFactAssignment(cameraPlanRefForAssign, analysis.choreography || null, combatFactsResult?.facts || []);
  // WP18-5-7：诊断走显式 sink 侧信道（rigSink.diagnostics），不进分镜产物字节、不挂单例缓存
  if (rigSink && typeof rigSink === 'object') {
    rigSink.diagnostics = rigSink.diagnostics || {};
    rigSink.diagnostics.story = {
      reactionPolicy: analysis.reactionPolicy,
      storyEvents: analysis.storyEvents || [],
      unmappedActions: analysis.unmappedActions || [],
      actorWarnings: analysis.actorWarnings || [],
      roleRegistry: analysis.roleRegistry ? {
        roles: analysis.roleRegistry.roles,
        unknownEntities: analysis.roleRegistry.unknownEntities,
        warnings: analysis.roleRegistry.warnings,
      } : null,
      shotScaleArc: analysis.shotScaleArc || { ok: true, warnings: [], diagnostics: [] },
    };
  }
  const shots = [];
  const cameraPlan = analysis.cameraPlan || [];
  const choreography = analysis.choreography;

  // 动作名称映射
  const ACTION_NAMES = {
    'idle': '站立', 'walk': '行走', 'wave': '挥手', 'bow': '鞠躬',
    'nod': '点头', 'shake_head': '摇头', 'look_around': '环顾',
    'attack': '攻击', 'hit': '受击', 'dodge': '闪避', 'kick': '踢腿',
    'uppercut': '上勾拳', 'backstep': '后撤步', 'cast': '施法',
    'cheer': '欢呼', 'jump': '跳跃', 'point': '指向', 'stretch': '伸展',
    'shrug': '耸肩', 'sit': '坐下', 'stand': '站起',
  };

  // ★ 第253轮 L2 · 废除「降级手抄副本」，改为从权威表 CAMERA_MOVES 派生。
  //
  // 旧代码（10 项）是什么问题——它不是「简写」，是**抄漏**：
  //   · PAN_LEFT/PAN_RIGHT → 一个 'PAN'（方向丢）
  //   · TILT_UP/TILT_DOWN  → 一个 'TILT'（方向丢）
  //   · ZOOM_IN/ZOOM_OUT   → **整项没有**（RIG 表本可表达，白丢）
  //   · 每项的 type/direction 全丢，只剩一个自造中文字符串
  //   后果：上游给 PAN_LEFT 时旧代码查不到 MOVE_MAP 键 ⇒ 回落「固定机位」，语义在上游就被丢弃。
  //   （这正是「例子当方法论」：拿早期几个碰巧够用的键当全集。）
  //
  // 派生后：MOVE_TYPE 与 CAMERA_MOVES 键**严格一对一**，中文串 = CAMERA_MOVES[k].name，
  //   而 name 已被登记进 resolveMoveExpression 的识别域（RIG_LEXICON.alias / MOVE_NONRIG_ALIAS）
  //   ⇒ 14 项里有 13 项能拿到执行表达，唯一例外 CRANE_DOWN 显式 warn 而不是静默丢。
  const MOVE_MAP = Object.fromEntries(
    Object.entries(CAMERA_MOVES).map(([k, v]) => [k, v.name])
  );

  // 计算每个镜头的持续时间
  // ★ r243 方向1 · 情绪→视角派生规则（键取自现有 EMOTION_BEATS，不新增情绪词）：
  //   力量/对抗/胜利节拍（CLIMAX/CONFRONTATION/VICTORY）→ 仰视（低角度强化力量）；
  //   其余节拍回落景别静态视角（SHOT_VIEW_ANGLE），不强行改写。
  const POWER_VIEW_EMOTIONS = { CLIMAX: 1, CONFRONTATION: 1, VICTORY: 1 };
  // ★ r243 方向1 · 动作位移→轨迹：步行/奔跑属位移类，机位由固定改为跟移（TRACKING）。
  const LOCOMOTION_TYPES = { walk: 1, run: 1 };

  // ★ r248·方向1 · 散文显式距离优先：故事里「距离N米 / N米外 / N米处 / N米远」是用户给的机位距离，
  //   分镜自由文本有「距离N」槽位（见下方渲染行），此前被景别模板派生距离（SHOT_DISTANCE）
  //   覆盖 ⇒ 散文数值被折叠丢弃。此处先抽显式距离，有则覆盖全部镜头的距离槽，无则回落模板。
  //   （俯拍度数/动作秒数/力度状语在分镜自由文本无对应槽位，属载体不承载，不在此伪造。）
  const proseDistMatch = String(story).match(/(?:距离\s*(\d+(?:\.\d+)?)\s*米|(\d+(?:\.\d+)?)\s*米(?:开外|外|处|远))/);
  const proseDistance = proseDistMatch ? parseFloat(proseDistMatch[1] ?? proseDistMatch[2]) : null;

  for (let i = 0; i < cameraPlan.length; i++) {
    const cam = cameraPlan[i];
    const nextTime = (i < cameraPlan.length - 1) ? cameraPlan[i + 1].time : analysis.totalDuration;
    const duration = Math.max(0.5, nextTime - cam.time);
    // ★ 第37轮·工单L1：显式取景指令优先于模板景别。
    //   analyzer 把散文里的「镜头特写/大特写/近景…」解析成 cam.framingShot（SHOT_TYPE_MAP 键），
    //   存在时用它查景别；不存在 ⇒ 与旧版逐字节一致（零回归）。
    //   只改景别与锚点标注，**不代配运镜**：凭空补「推近」会造出原文没有的运动事件。
    // ★ 第82轮·D1：本镜最终景别的字典键。改前只留 shotInfo（name/angle），
    //   丢了键 ⇒ 下游无法判断「这一镜是不是过肩」，只能写死归属。
    //   取值优先级与改前 shotInfo 的表达式逐项一致，仅额外保留键名 ⇒ 取值不变。
    const framingKey = (cam.framingShot && SHOT_TYPE_MAP[cam.framingShot]) ? cam.framingShot
      : (cam.shotType && SHOT_TYPE_MAP[cam.shotType]) ? cam.shotType
        : 'MEDIUM';
    const shotInfo = SHOT_TYPE_MAP[framingKey];

    const shotNum = i + 1;
    const startT = cam.time;
    const endT = cam.time + duration;

    // 提取动作描述
    let actionDesc = cam.desc || '';
    let phaseHasLocomotion = false;
    // ★ 第68轮（02号工单）：用户明写运镜接管。userRigHit 只在句子驱动 phase 上检测
    //   （activePhase.sentence 是模板隔离闸——非句子 phase 一律不检测 ⇒ 模板故事零回归）。
    let userRigHit = null;

    // 从编舞数据中提取当前时间段的动作
    if (choreography && choreography.phases) {
      // ★ 第39轮：`cameraPlan` 与 `phases` **一一对应**时（`_phaseAlignedCameraPlan` 的产物：
      //   每个 phase 恒定产一个 shot）直接按**索引**取，不再按时间查找。
      //   原因——按时间查会踩浮点累加：句子驱动 phase 的时长由字数算出（3.2/3.2/3.2），
      //   `3.2+3.2+3.2 = 9.600000000000001` ⇒ 前一 phase 的上界把后一镜的起点吞进去
      //   （`9.6 < 9.600000000000001` 为真），「老人坐在台阶上晒太阳」被渲染成「孩子们追逐嬉戏」
      //   且与前一镜重复（实测踩到）。模板时长是整数，所以旧实现从没暴露。
      let activePhase = null;
      if (choreography.phases.length === cameraPlan.length) {
        activePhase = choreography.phases[i] || null;
      } else {
        // 兜底：非一一对应时仍按时间查（`_emotionDrivenCameraPlan` 会多出 establish/closing 两镜）
        let cumTime = 0;
        const phasesWithTime = choreography.phases.map(p => {
          const phase = { ...p, startTime: cumTime };
          cumTime = Math.round((cumTime + (p.duration || 1)) * 1000) / 1000;  // 取整消浮点误差
          return phase;
        });
        activePhase = phasesWithTime.find(p =>
          startT >= p.startTime - 0.1 && startT < p.startTime + p.duration
        ) || null;
      }
      if (activePhase) {
        if (activePhase.sentence) {
          // ★ 第68轮（02号工单）：显式运镜词定位（matchRigAliasInText，只认别名层）。
          //   命中即接管本镜轨迹槽（§6-5 一镜一运镜取用户的）。desc 摘词在下方赋值链之后统一执行。
          // ★ 第69轮：显式「机位不动」优先于运镜别名——用户说不动，轨迹槽必须是固定机位，
          //   不许落到规划器节拍（第69轮实测「镜头固定不动」等 5 句全拿推镜头，语义反转）。
          const noMoveHit = matchNoMoveIntentInText(activePhase.name);
          userRigHit = noMoveHit
            ? { key: '_no_move', word: noMoveHit.word }
            : matchRigAliasInText(activePhase.name);
          // ★ 第39轮·工单L5：句子驱动 phase 的 desc = 该句原文（analyzer 已清洗一次）。
          //   消费端再守一次：`|` `→` 是分镜行的**结构分隔符**，原句自带就会把行切碎；
          //   `cleanSentenceForDesc` 幂等，不改变已清洗过的结果。非句子 phase 完全不走这里 ⇒ 零回归。
          actionDesc = cleanSentenceForDesc(activePhase.name) || actionDesc;
        } else if (activePhase.actions && activePhase.actions.length > 0) {
          const actionParts = activePhase.actions
            // R2：setup（如 look_at 前置 face）不混入主叙事动作标签；planner-augmented 规则反应保留供渲染验收
            .filter(a => a.origin !== 'setup')
            .map(a => {
              // r244·方向1遗留1：HAND 表缺 face（及其余31型未列项）时回落到
              // ACTIONS 单一真值 cn[0]，禁止把原始英文类型名（Aface）泄漏进分镜描述。
              const name = ACTION_NAMES[a.type]
                || (getActionMeta(a.type) && getActionMeta(a.type).cn[0])
                || a.type;
              const charLabel = a.char === 'A' ? 'A' : (a.char === 'B' ? 'B' : '');
              if (LOCOMOTION_TYPES[a.type]) phaseHasLocomotion = true;
              // WP18-5-7/8：结构化动作清单带目标「A注视>B」，2→3 才能还原 target（旧清单丢目标 ⇒ 全落 B）
              const targetPart = (a.target && charLabel) ? '>' + a.target : '';
              return charLabel ? charLabel + name + targetPart : name;
            })
            .filter(Boolean);
          actionDesc = activePhase.name + '（' + actionParts.join('、') + '）';
        } else {
          actionDesc = activePhase.name || actionDesc;
        }
      }
    }

    // ★ 第68轮（02号工单）：desc 摘词——必须在 actionDesc 赋值链（cam.desc / 句子原文 /
    //   动作清单三分支）全部走完之后执行。摘词后只剩镜头名词+程度副词的「纯运镜句」⇒
    //   desc 置空（结构白名单：只放行镜头名词与程度副词的组合，不吃任何其它正文）。
    if (userRigHit && actionDesc.includes(userRigHit.word)) {
      // ★ 第69轮：no-move 命中把「主体词+连续命中词」整段摘掉（只摘一词会残留「不动·…」），
      //   交替序长词在前保证「固定机位」不被拆成「固定」；开头孤立「·/，」一并清。
      //   运镜词摘法保持第68轮原样。
      const residual = userRigHit.key === '_no_move'
        ? actionDesc.replace(new RegExp('(镜头|机位|画面|摄影机)?(?:固定机位|锁死机位|静止机位|固定|静止|不动)+', 'g'), '').replace(/^[、，,·\s]+/, '').trim()
        : actionDesc.split(userRigHit.word).join('').trim();
      actionDesc = /^(镜头|画面|机位)?[缓慢轻渐地优约、，,\s]*$/.test(residual) ? '' : residual;
    }
    // WP21-W10-4 / WP33：显式武器攻守句 → 结构化清单。
    // 主镜头：直接写入配对清单 + 原文攻守分句，避免 analyzer 把 desc 改写成「攻击（A攻击）/闪避（A闪避）」后匹配不到子句；
    // 同子句的切片/相位副镜头：写面向 cue 承接镜头，避免重复生成泛化 attack 或错轨 A dodge。
    const assign = phaseFactAssignment.get(i);
    if (assign && assign.primary) {
      const cueTokens = buildCombatCueTokens(assign.fact, { approach: false });
      const prose = [assign.fact.attackClause, assign.fact.defenseClause].filter(Boolean).join('，');
      actionDesc = `（${cueTokens.join('、')}）${prose || actionDesc}`;
      combatCueState.injected.add(assign.fact.id);
      if (rigSink && rigSink.diagnostics && rigSink.diagnostics.combatFacts) {
        rigSink.diagnostics.combatFacts.injectedFactIds = [...combatCueState.injected];
      }
    } else if (assign && !assign.primary) {
      const prose = String(cam.phaseText || '').replace(/[，,。]+$/g, '').trim() || actionDesc.replace(/[（(][^）)]*[）)]/g, '').trim();
      actionDesc = `（${assign.fact.defender}面向>${assign.fact.attacker}）${prose}`;
    } else if (!assign && combatFactsResult && Array.isArray(combatFactsResult.facts)) {
      // WP33：事实的攻守动作已通过主镜头结构化清单落轨后，若后续镜头 desc 只是重印同一子句原文，
      // 不能让 2→3 再走非结构化关键词兜底重复排一次防守/进攻；沿用副镜头承接合同（只写面向，不重复招式）。
      const pureProse = actionDesc.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s，,。]+/g, '');
      const dupFact = combatFactsResult.facts.find((f) => {
        if (!f || !f.id || !combatCueState.injected.has(f.id)) return false;
        const aP = String(f.attackClause || '').replace(/[\s，,。]+/g, '');
        const dP = String(f.defenseClause || '').replace(/[\s，,。]+/g, '');
        if (!dP && !aP) return false;
        return (dP && pureProse === dP) || (aP && pureProse === aP) || (aP && dP && pureProse === aP + dP);
      });
      if (dupFact) {
        const prose = String(actionDesc).replace(/[（(][^）)]*[）)]/g, '').trim();
        actionDesc = `（${dupFact.defender}面向>${dupFact.attacker}）${prose}`;
      }
    }
    if (combatFactsResult && Array.isArray(combatFactsResult.facts) && combatFactsResult.facts.length) {
      const inj = injectCombatCuesIntoShotDesc(actionDesc, combatFactsResult.facts, combatCueState);
      if (inj.injectedIds.length) {
        actionDesc = inj.desc;
        if (rigSink && rigSink.diagnostics && rigSink.diagnostics.combatFacts) {
          rigSink.diagnostics.combatFacts.injectedFactIds = [...combatCueState.injected];
        }
      }
    }
    // ★ r243 方向1 · 动作位移→轨迹：原 plan 为 STATIC/空 但本段含步行/奔跑 → 改跟移
    // ★ 第84轮：过肩取景不自动改跟移。实测故事 B 镜头4「过肩镜头…A行走」：自动跟移 ⇒
    //   分镜轨迹「跟踪镜头」⇒ 2→3 follow 通道整条替换 cut ⇒ over= 与过肩取景全丢
    //   （18s 行从 cut shot=ots subject=A over=B 变成 follow target=A offset=12,10,12）。
    //   过肩是已定的取景决策，自动跟移只是规划器派生缺省 ⇒ 过肩时不提升。
    let effMove = cam.move;
    const isStaticMove = !effMove || effMove === 'STATIC';
    if (isStaticMove && phaseHasLocomotion && !isOverShoulderKey(framingKey)) effMove = 'TRACKING';
    // ★ 第68轮（02号工单）：轨迹槽取值顺序——用户明写运镜 > 规划器节拍 > 固定机位。
    //   写 RIG_LEXICON[key].cn（词典真源中文名），2→3 经 resolveMoveExpression→matchRigByText
    //   能解析回同一键 ⇒ 2→3 的 rig 事件随之打通。未命中 userRigHit 时与旧版逐字节一致。
    const trajectory = userRigHit && userRigHit.key === '_no_move'
      ? NO_MOVE_TRAJECTORY_CN
      : (userRigHit && RIG_LEXICON[userRigHit.key] ? RIG_LEXICON[userRigHit.key].cn : (MOVE_MAP[effMove] || '固定机位'));

    // ★ r243 方向1 · 情绪→视角：取镜头中点所属情绪节拍，力量节拍抬为仰视
    let viewAngle = shotInfo.angle;
    const beat = findEmotionBeatAtTime(analysis.emotionArc, startT + duration / 2, analysis.totalDuration);
    if (beat && POWER_VIEW_EMOTIONS[beat.emotion]) viewAngle = '仰视';

    // ★ r243 方向1 · 场景规模/景别→距离：距离真值取自 SHOT_DISTANCE（cinematic-grammar.js:95），
    //   不在此新建距离表；缺键回落 5。
    // ★ r248·方向1：散文显式距离（proseDistance）优先于模板派生距离。
    // ★ 第41轮：**显式取景指令也要带距离**。改前只有景别走 `cam.framingShot`（见 shotInfo），
    //   距离仍按 `cam.shotType` 取值 ⇒ 「镜头特写他的眼睛」产出 `特写·距离5`
    //   （或继承前一个动作镜的距离 8），宏层 `cut shot=close dist=8` —— **执行层按 dist 站位**，
    //   于是"特写"从未真的拍成特写，只是换了个标签。属第37轮取景通道的漏配，本轮补齐。
    const distKey = cam.framingShot && Object.hasOwn(SHOT_DISTANCE, cam.framingShot)
      ? cam.framingShot : cam.shotType;
    const shotDist = proseDistance != null ? proseDistance : (SHOT_DISTANCE[distKey] ?? 5);

    // ★ r249 框架7：散文显式俯仰度数/动作时长/力度状语（由 analyzer._extractProseCameraParams
    //   写入 cam.elevationDegrees / actionDuration / actionIntensity）在此渲染进自由文本行：
    //   · 视角槽：有显式度数时写「俯N度 / 仰N度」（替代模板定性俯视/仰视，数值为单一真值）；
    //   · 动作行：力度状语前缀（用力地/轻轻地），时长后缀「（持续N秒）」。
    let viewSlot = viewAngle;
    if (typeof cam.elevationDegrees === 'number') {
      const deg = Math.abs(Math.round(cam.elevationDegrees));
      viewSlot = cam.elevationDegrees > 0 ? `俯${deg}度`
        : cam.elevationDegrees < 0 ? `仰${deg}度` : viewAngle;
    }
    let actionSlot = actionDesc;
    if (typeof cam.actionIntensity === 'number') {
      const adv = cam.actionIntensity >= 0.75 ? '用力地' : cam.actionIntensity <= 0.45 ? '轻轻地' : '';
      if (adv) actionSlot = adv + actionSlot;
    }
    // ★ 第96轮 W1-D：切片片长优先于散文显式时长；切片镜追加覆盖标记「，覆盖i/k」
    //   （2→3 的 parseShotLine 用「持续N秒」子串照旧可读，并新增 sliceIndex/Total 读回）。
    //   无切片 cam（sliceDur/sliceTotal 均缺）⇒ 走原格式逐字节不变（零回归锚）。
    const durShown = (typeof cam.sliceDur === 'number') ? cam.sliceDur : cam.actionDuration;
    if (typeof durShown === 'number') {
      actionSlot += (cam.sliceTotal >= 2 && cam.sliceIndex != null)
        ? `（持续${durShown}秒，覆盖${cam.sliceIndex}/${cam.sliceTotal}）`
        : `（持续${durShown}秒）`;
    }

    // ★ 第37轮·工单L1：取景锚点回写。写中文 label（`锚点=头部`）而不是宏键：
    //   ① 分镜是给人看的中间语言，与 3→2 的 `器械=手持` 同格式；
    //   ② 2→3 的 parseShotLine 认中文 label（ANCHOR_GROUPS 反查），英文键反而不该出现在分镜里。
    //   位置放在 desc 段末尾：story_to_storyboard 的 injectCinematicVocab 会把「（器械·调度）」
    //   追加在 desc 之后 ⇒ 必须在解析端（parseShotLine）把「（」当 label 终止符，已同步修。
    //   无 framingAnchor ⇒ 不加一字（零回归）。
    const anchorLabel = cam.framingAnchor && ANCHOR_GROUPS[cam.framingAnchor]
      ? ` 锚点=${ANCHOR_GROUPS[cam.framingAnchor].label}` : '';

    // R2：subject= 优先读结构化 primaryActor（非 setup 执行者/phase.actor），不再从 actionSlot 反扫
    // （旧扫描会把目标 `>B` 当执行者，导致 `英雄注视村民` 丢 subject）。
    // 无 primaryActor 时退回旧集合统计，但先剥掉动作标签里的 `>目标` 片段再统计。
    const subjSet = new Set();
    if (cam.primaryActor === 'A' || cam.primaryActor === 'B') {
      subjSet.add(cam.primaryActor);
    } else {
      const scanSrc = actionSlot.replace(/>[A-D]\b/g, '');
      const SUBJ_RE = /(?:^|[^A-Za-z])([A-D])(?![A-Za-z])/g;
      let sm;
      while ((sm = SUBJ_RE.exec(scanSrc)) !== null) subjSet.add(sm[1]);
    }
    const subjectTag = subjSet.size === 1 ? `（subject=${[...subjSet][0]}）` : '';

    // ★ 第82轮·D1：过肩行写**权威双键**括注，归属取自分析器 cam.type。
    //   为什么必须写：2→3（storyboard→macro）是独立管线，只看分镜文本。
    //   分镜若不写归属，2→3 只能落到缺省 B/A ⇒ 4 个过肩同向、越轴（本轮实测）。
    //   为什么写双键：2→3 只采信 subject= 与 over= 同时出现的括注（见 planCameraEvents
    //   的 subjectHint 注释）。单键 `（subject=A）` 来自动作短语代号猜测，语义不等价。
    //   为什么替代而非追加：过肩行的主体由 cam.type 决定，动作短语里的代号是动作执行者，
    //   两者可能相反。同时写两个 subject= 会靠 DK_RE 的覆盖顺序定胜负，太脆。
    const otsTag = isOverShoulderKey(framingKey)
      ? (() => {
        const own = resolveShotSubject(framingKey, cam.type);
        return `（subject=${own.subject} over=${own.over}）`;
      })()
      : '';
    const deepTag = otsTag || subjectTag;

    shots.push(`镜头${shotNum} (${startT.toFixed(1)}-${endT.toFixed(1)}s)：${shotInfo.name}·${viewSlot} | 距离${shotDist} | ${actionSlot}${anchorLabel} → ${trajectory}${deepTag}`);
    // ★ 第69轮（02号工单遗留症状·第二层）：轨迹来源登记（不进产物字节，走 reasoning 通道）。
    //   借 Protobuf field presence 与 OpenTimelineIO metadata 两条先例的共同做法：值不改，
    //   「这个值是用户给的还是系统默认」作为可查询的一等信息。三态：
    //   user（用户写运镜词）/ user-no-move（用户写机位不动）/ planner（规划器按节拍兜底）。
    if (rigSink && Array.isArray(rigSink.trace)) {
      rigSink.trace.push({
        shot: shotNum,
        trajectory,
        source: userRigHit ? (userRigHit.key === '_no_move' ? 'user-no-move' : 'user') : 'planner',
        word: userRigHit ? userRigHit.word : '',
        plannerBeat: userRigHit ? '' : (cam.type || ''),
        plannerNote: userRigHit ? '' : (cam.desc || ''),
      });
    }
  }

  // 添加情感弧线注释
  if (analysis.emotionArc && analysis.emotionArc.length > 0) {
    shots.push('');
    shots.push(`[情感弧线] ${analysis.emotionArc.map(e => e.name).join(' → ')}`);
    shots.push(`[节奏] ${analysis.pacing}`);
    // ★ 第43轮：总时长按 0.1s 归一。改前直接插值，累加多个一位小数会漂成
    //   `6.699999999999999s`（新增插入镜后 2.6+4.1 就撞上）。镜头边界本身已是 toFixed(1)，
    //   总时长却是裸浮点 = 同一行里两种精度，属于既有格式漏洞，被新时长组合暴露。
    shots.push(`[总时长] ${Math.round(analysis.totalDuration * 10) / 10}s`);
  }

  // 提取字幕
  // ★ 第75轮·T1：改用 analysis.subtitles（analyzer 已抽好的结构化字幕）渲染 parseSubtitleLine
  //   可读形态。旧 regex `/[「」""].+?[」"""]/g` 只有 ASCII 引号，弯引号台词从未命中
  //   ⇒ local 1→2 产物字幕段恒空（E7 的另一半：台词切断之外，台词整体无家）。
  if (Array.isArray(analysis.subtitles) && analysis.subtitles.length > 0) {
    shots.push('');
    analysis.subtitles.forEach((sub, i) => {
      // ★ 第94轮 W1-D：字幕行加镜头括注（与 W3-E 的 parseSubtitleLine 同批上线——
      //   2→3 按括注把字幕落进说话所在镜，替代旧的「按序号落第 subIdx 镜 30%」猜测）。
      //   WP20-4：shotNo 缺失时用字幕时间在 cameraPlan 中反查镜头号，避免无括注行退回旧猜测。
      let shotNo = sub.shotNo;
      if (!shotNo && Array.isArray(analysis.cameraPlan) && typeof sub.time === 'number') {
        const ci = analysis.cameraPlan.findIndex(c => c && typeof c.time === 'number'
          && sub.time >= c.time - 0.05 && sub.time < c.time + (Number(c.duration) || 3) + 0.05);
        if (ci >= 0) shotNo = ci + 1;
      }
      const shotTag = shotNo ? `（镜头${shotNo}）` : '';
      shots.push(`字幕${i + 1}${shotTag}：${sub.speaker || '旁白'}，"${sub.text}"`);
    });
  }

  return shots.join('\n');
}

// ============================================================
// 2 → 1：分镜脚本 → 故事描述
// ============================================================

export function storyboardToStory(storyboard) {
  if (!storyboard || !storyboard.trim()) return '';

  const lines = storyboard.split('\n').filter(l => l.trim());
  const storyLines = [];

  // 将分镜描述转为自然叙事
  // ★ 第63轮（05号工单）：连接词池 8→16。原 8 词取模 ⇒ 第 9 句起句头复用，
  //   长分镜（>8 镜）产物读感机械。扩池后复用起点推迟到第 17 句；轮转顺序仍按数组
  //   顺序取模（确定性不变，同输入同产物）。新增词与原 8 词同为叙事承接语，
  //   不引入新概念，不影响任何判据（无判据断言连接词字面，实测确认）。
  const narrativeConnectors = ['此时', '接着', '随后', '与此同时', '就在这时', '片刻后', '不久', '转眼间',
    '紧接着', '稍后', '少顷', '继而', '其后', '半晌后', '转瞬', '再后来'];
  let connectorIdx = 0;
  // ★ 第65轮（§6-4）：景别白描取用计数器。每次 convert 重置 ⇒ 同输入同产物（确定性）。
  const shotPhraseSeen = new Map();

  // ★ 第217轮·剥离逻辑（r243 方向3 升级：不再丢弃景别/视角/运镜，转为白描短语回显）
  //   原实现按 `|` 和 `→` 切原子后直接丢弃「景别·视角」「运镜/机位」片段 ⇒ 镜头参数零回显。
  //   现把可识别的景别/视角/运镜/距离译成「画面/视角」白描（不搬技术词、不出现 · → |），
  //   与内容句并入同一句；固定机位/正反打等无可白描项回落为空（不发声）。
  // ★ r245 方向3：补全 SHOT_VIEW_RE 景别枚举（原缺 中远景/仰角/俯角/鸟瞰/主观视点，
  //   命中失败时整词落入 contentParts ⇒ 技术词原样泄漏进散文）。白描措辞与事实层
  //   reverse-parse.js SHOT_PHRASE 同源（第66轮两表合一，唯一真源在 reverse-parse.js）。
  const SHOT_VIEW_RE = /^(大远景|极远景|远景|全景|中远景|中近景|中景|近景|大特写|极特写|特写|过肩镜头|过肩|仰角|俯角|鸟瞰|主观视点|微距|插入|侧面)([·•.]?(微仰|微俯|平视|俯视|仰视))?$/;
  const CAMERA_MOVE_RE = /^(固定机位|拉镜|推镜|推近|缓慢推进|缓推|慢推|快速跟拍|缓慢环绕|环绕|弧线环绕|微摇|仰摇|俯摇|快速横移|左移|右移|升降|上升|下降|跟随|跟移|正反打|推进|拉远|螺旋升|变焦推|变焦拉|甩摇|移焦)$/;
  const DIST_RE = /^距离\s*(\d+(?:\.\d+)?)$/;
  // ★ 第65轮（05号工单 §6-4）：白描尾一对一 ⇒ 一对多。原来 19 个景别各绑定一句白描，
  //   同景别在多句里必然同尾巴（工单 §2：16 句里 8 句共用「画面展现人物周身，停在近处
  //   （距人物5米）」）。现每个景别给 2-3 个同义变体，取用按该景别在本轮转换里的出现
  //   次序取模轮换（shotPhraseSeen 计数器，每次 convert 重置）⇒ 确定性不变：同输入同产物。
  //   变体语义等价，不引入新概念；首位恒为原句，只出现一次该景别时产物与改前逐字一致。
  // ★ 第66轮（两表合一）：SHOT_PHRASE 真源移至 converters/reverse-parse.js（22 键一对多，
  //   含 lexicon cn 拼写别名），本文件改 import，不再持有本地副本。第65轮的「已知分叉」登记
  //   （reverse-parse SHOT_CN_PHRASE 仍一对一）就此收敛：两路自由文本/区块头共用一张表、
  //   同一套「按该景别本轮第 n 次出现取模轮换」取用口径（计数器 shotPhraseSeen 见下）。
  // 自带视角语义的景别：命中后跳过 VIEW_PHRASE，避免「自下而上仰望人物，自下而上仰望」重复
  const SHOT_SELF_VIEW = new Set(['仰角', '俯角', '鸟瞰', '主观视点']);
  const VIEW_PHRASE = { '俯视': '从高处俯瞰', '仰视': '自下而上仰望', '平视': '', '微仰': '略向上仰望', '微俯': '略向下俯瞰' };
  const MOVE_PHRASE = {
    '推镜': '画面渐渐靠近', '推近': '画面渐渐靠近', '缓慢推进': '画面缓缓靠近', '缓推': '画面缓缓靠近',
    '慢推': '画面缓缓靠近', '推进': '画面渐渐靠近',
    '拉镜': '画面渐渐拉开', '拉远': '画面渐渐拉开',
    '缓慢环绕': '画面绕着人物缓缓转动', '环绕': '画面绕着人物缓缓转动', '弧线环绕': '画面绕着人物缓缓转动',
    '微摇': '画面轻轻扫视', '仰摇': '镜头自下而上轻摇', '俯摇': '镜头自上而下轻落',
    '快速横移': '画面横向掠过', '左移': '画面向左平移', '右移': '画面向右平移',
    '快速跟拍': '画面跟在人物身后移动', '跟随': '画面跟在人物身后移动', '跟移': '画面跟在人物身后移动',
    '升降': '画面随之升降', '上升': '画面缓缓升高', '下降': '画面缓缓降低',
    '螺旋升': '画面螺旋向上升起', '变焦推': '画面突然放大', '变焦拉': '画面缩小拉开',
    '甩摇': '画面快速横扫', '移焦': '焦点转向另一处',
    '固定机位': '', '正反打': '',
  };
  const DIST_PHRASE = (d) => d <= 3 ? '贴近人物' : d <= 6 ? '停在近处' : d <= 12 ? '保持适中距离' : '退到远处';

  for (const line of lines) {
    // 跳过字幕行和场景行
    if (line.startsWith('字幕') || line.startsWith('场景')) continue;

    // 提取描述部分（冒号后面的内容）
    const colonIdx = line.indexOf('：');
    if (colonIdx === -1) continue;

    let desc = line.substring(colonIdx + 1).trim();
    // 去掉时间范围残留（形如 (0.0-4.0s)）
    desc = desc.replace(/^\(\d+(?:\.\d+)?-\d+(?:\.\d+)?s\)\s*/, '');
    // 切成原子片段（| 与 → 都是分隔符）：内容原子保留；景别/视角/运镜/距离转白描从句
    const atoms = desc.split(/[|→]/).map(s => s.trim()).filter(Boolean);
    const contentParts = [];
    const camClauses = [];
    for (const atom of atoms) {
      const compact = atom.replace(/\s/g, '');
      let m;
      // 距离：先在「保留数字」的 compact 上匹配，避免度数剥离把距离数字一起剥掉。
      if ((m = compact.match(DIST_RE))) {
        const d = parseFloat(m[1]);
        // 保留显式距离数值（白描档位 + 距人物N米），不再只折叠成定性档
        camClauses.push(`${DIST_PHRASE(d)}（距人物${d}米）`);
        continue;
      }
      // ★ r248·方向3：剥度数（兼容 30° / 30度）、俯拍→俯视/仰拍→仰视 后，按 · 拆「景别」「视角」
      //   两段分别匹配。原实现整词匹配 SHOT_VIEW_RE，「中景·俯拍30度」复合段匹配失败 ⇒
      //   整词落入 contentParts ⇒ 景别名/分隔符·/未识别视角泄漏进散文。
      const norm = compact
        .replace(/[-+]?\d+(?:\.\d+)?\s*°?\s*度?/g, '')
        .replace(/俯拍/g, '俯视')
        .replace(/仰拍/g, '仰视');
      let consumed = false;
      for (const piece of norm.split(/[·•.]/)) {
        if (!piece) continue;
        if ((m = piece.match(SHOT_VIEW_RE))) {
          // ★ 第65轮（§6-4）：一对多取用。按该景别本轮第 n 次出现取模轮换变体。
          if (SHOT_PHRASE[m[1]]) {
            const variants = SHOT_PHRASE[m[1]];
            const n = shotPhraseSeen.get(m[1]) || 0;
            shotPhraseSeen.set(m[1], n + 1);
            camClauses.push(variants[n % variants.length]);
          }
          // r245：自带视角语义的景别（仰角/俯角/鸟瞰/主观视点）不再叠加重复的 VIEW_PHRASE 从句
          const view = (m[2] && !SHOT_SELF_VIEW.has(m[1])) ? m[2].replace(/^[·•.]/, '') : '';
          if (view && VIEW_PHRASE[view]) camClauses.push(VIEW_PHRASE[view]);
          consumed = true;
          continue;
        }
        // 独立视角词（俯视/仰视/平视/微仰/微俯）：不在 SHOT_VIEW_RE 的景别名枚举里，单独匹配
        const vm = piece.match(/^(微仰|微俯|平视|俯视|仰视)$/);
        if (vm) {
          if (VIEW_PHRASE[piece]) camClauses.push(VIEW_PHRASE[piece]);
          consumed = true;
          continue;
        }
        if (CAMERA_MOVE_RE.test(piece)) {
          const ph = MOVE_PHRASE[piece];
          if (ph) camClauses.push(ph);
          consumed = true;
        }
      }
      if (consumed) continue;
      // ★ 第92轮·05-U1：动作名与注册表标准用语统一（05 §7.1 U1，根治「走路 vs 行走」失配）。
      // 只做「整原子括号剥离后精确全等」替换（ACTION_CN_MAP 全等查表 → cn[0]）：
      // 「走路」→「行走」。复合叙述不动——子串替换会把散文改坏（「走向城门」若子串替换
      // 成「行走城门」），指导文件已按此改判留档。查表落空 → 原文回落（词表外叙述保留）。
      {
        const bare = atom.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
        const lab = bare && ACTION_CN_MAP.get(bare);
        // ★ 第65轮（05号工单 §6-3）：动作叙述里的「·」是分镜行内并列分隔符，不是散文标点。
        //   1→2 产物「他停下来·抬手挥了挥」原样进句子 ⇒ 正文残留标签符号（工单 §6-3：
        //   正文搜不到 · 等技术符号）。换成逗号，语义不变。括号细节（「（无人机·发现）」）
        //   随后整体剥除，先替换无副作用。
        // ★ 第68轮（01号工单·B闸）：机器标签出口闸门（拼句侧）。共用 reverse-parse 的
        //   stripInlineMachineLabels（同一份判断，不许各写一份）：
        //   · 整原子全是「键=值」（3→2 回写链的「器械=locked_off，关系=holds，锚点=头」）⇒ 剥后为空，不进散文；
        //   · 散文尾随标签（直连「镜头特写他攥紧的手 锚点=手」）⇒ 只剥标签，正文保留。
        const gated = stripInlineMachineLabels(lab || atom);
        if (gated) contentParts.push(gated.replace(/[·•]/g, '，'));
      }
    }
    desc = contentParts.join('，');
    const camClause = [...new Set(camClauses.filter(Boolean))].join('，');
    // 去掉动作后的括号细节（「挥手（A挥手、B挥手）」→「挥手」）
    desc = desc.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
    // 角色代号 → 叙事称谓
    desc = desc.replace(/人物A/g, '英雄').replace(/人物B/g, '对手');

    const body = desc + (camClause ? (desc ? '，' : '') + camClause : '');
    if (body) {
      // 添加叙事连接词
      if (storyLines.length > 0) {
        const connector = narrativeConnectors[connectorIdx % narrativeConnectors.length];
        storyLines.push(`${connector}，${body}。`);
        connectorIdx++;
      } else {
        storyLines.push(`${body}。`);
      }
    }
  }

  // 提取字幕中的对话
  const subtitleLine = lines.find(l => l.startsWith('字幕'));
  let dialogue = '';
  if (subtitleLine) {
    const matches = subtitleLine.match(/[""「].+?[""」]/g) || [];
    if (matches.length > 0) {
      dialogue = '\n\n对话片段：' + matches.map(m => m.replace(/[""「」]/g, '')).join('；');
    }
  }

  // 提取场景信息
  const sceneLine = lines.find(l => l.startsWith('场景'));
  let sceneDesc = '';
  if (sceneLine) {
    // ★ 两处修正（本轮）：
    //   ① 原正则 `^场景[：:]` 不认「场景1：」这种带编号的写法 ⇒ replace 整条不生效，
    //      整行（含「场景1：」和后半段所有内容）一起成了场景名。
    //   ② 拼接时无条件补「。」，而场景名本身常以「。」结尾 ⇒ 输出末尾出现「。。」。
    const sceneName = sceneLine.replace(/^场景\s*\d*\s*[：:]\s*/, '').trim();
    const endMark = /[。！？!?.]$/.test(sceneName) ? '' : '。';
    sceneDesc = `故事发生在${sceneName}${endMark}`;
  }

  let result = sceneDesc + storyLines.join('\n');
  if (dialogue) result += dialogue;
  return result;
}

// ============================================================
// 2 → 3：分镜脚本 → 宏语言
// ============================================================

/**
 * FIX-P0-7: 结构化分镜解析器 — 解析 [场景]/[人物A]/[人物B]/[镜头]/[字幕] 块格式
 * 与自由文本格式（"镜头N(时间)：景别|描述"）互斥，检测到块标记时优先使用
 * @param {string} text - 结构化分镜文本
 * @returns {object|null} 解析结果 {scene, charA, charB, camera, subtitles}，非结构化格式返回null
 *
 * 风险：结构化格式与自由文本格式的边界判断可能误判（如自由文本中恰好出现"[场景]"字样）
 * 盲点：块名变体（如[角色A]、[人物1]）未覆盖
 * 缓解：要求同时存在[场景]和[人物A]两个标记才判定为结构化；单标记不触发
 */
function _parseStructuredStoryboard(text) {
  if (typeof text !== 'string') return null;
  // ★ 第227轮（C-2）：判据改从 `converters/reverse-parse.js` 的单一真值源 import
  //   （原为本函数内联正则，与 translation-engine.js:319 /
  //     local/storyboard_to_macro.js:17-18 三份口径不一致 —— 本处原不认 `[scene]`/`[角色A]` 变体）。
  //   必须同时存在场景和人物A块才判定为结构化格式
  if (!isStructuredStoryboard(text)) return null;

  const result = { scene: [], charA: [], charB: [], camera: [], subtitles: [] };
  const sectionNames = ['场景', '人物A', '人物B', '镜头', '字幕'];
  const keyMap = { '场景': 'scene', '人物A': 'charA', '人物B': 'charB', '镜头': 'camera', '字幕': 'subtitles' };

  for (const name of sectionNames) {
    const regex = new RegExp(`\\[${name}\\]([\\s\\S]*?)(?=\\[(?:场景|人物A|人物B|镜头|字幕)\\]|$)`);
    const m = text.match(regex);
    if (m) {
      const lines = m[1].split('\n').map(l => l.trim()).filter(l => l.length > 0);
      result[keyMap[name]] = lines;
    }
  }
  return result;
}

/**
 * FIX-P0-7/P1-8/P1-9/P1-10: 结构化分镜 → 宏语言直接转换
 * 不走关键词推断，直接保留输入中的 skin/pos/动作参数/场景参数
 * 仅做：①字段验证 ②缺失字段补默认值 ③连贯性诊断注释
 * @param {string} text - 结构化分镜文本
 * @returns {string} 宏语言文本
 */
function _structuredStoryboardToMacro(text) {
  const parsed = _parseStructuredStoryboard(text);
  if (!parsed) return '';

  const diagnostics = [];
  // FIX-REVIEW-1: 结构化路径也需要连贯性检查器实例
  const coherenceChecker = new CoherenceChecker();

  // --- 场景块：直接保留，补全缺失字段 ---
  let sceneLines = [...parsed.scene];
  // 用包含检测，兼容"type=plains time=dusk"同行写法
  const hasType = sceneLines.some(l => /type=/.test(l));
  if (!hasType) {
    // WP15 降级修复：真实分镜场景块常用「interior | 情绪基调…」这种无 type= 的方言。
    // 旧实现一律补 plains ⇒ 室内戏被演成草原。改为按场景块首词走共享枚举归一；
    // 认不出时才保持旧默认 plains（不静默猜未知场景）。
    let detected = null;
    let detectedIndex = -1;
    for (let i = 0; i < sceneLines.length; i++) {
      const head = sceneLines[i].split('|')[0].trim();
      const cand = canonicalizeSceneType(head);
      if (isSceneType(cand)) { detected = cand; detectedIndex = i; break; }
    }
    if (detected) {
      const raw = sceneLines[detectedIndex];
      const pipe = raw.indexOf('|');
      if (pipe >= 0) {
        const desc = raw.slice(pipe + 1).trim();
        if (desc) sceneLines[detectedIndex] = desc; else sceneLines.splice(detectedIndex, 1);
      } else {
        sceneLines.splice(detectedIndex, 1);
      }
      sceneLines.unshift(`type=${detected}`);
      diagnostics.push(`场景缺少type=，按场景块首词归一为type=${detected}`);
    } else {
      const cand = canonicalizeSceneType(sceneLines.join(' '));
      if (isSceneType(cand)) {
        sceneLines.unshift(`type=${cand}`);
        diagnostics.push(`场景缺少type=，按场景块描述归一为type=${cand}`);
      } else {
        sceneLines.unshift('type=plains');
        diagnostics.push('场景缺少type=，已补默认type=plains');
      }
    }
  }

  // --- 人物A块：保留skin/pos和动作 ---
  let charALines = [...parsed.charA];
  // FIX: skin/pos可能在同一行（如"skin=hero pos=-4,15,0"），用包含检测而非行首检测
  const hasSkinA = charALines.some(l => /skin=/.test(l));
  const hasPosA = charALines.some(l => /pos=/.test(l));
  if (!hasSkinA) { charALines.unshift('skin=hero'); diagnostics.push('人物A缺少skin=，已补默认skin=hero'); }
  if (!hasPosA) { charALines.unshift(`pos=${SCENE_SPAWN.A.join(',')}`); diagnostics.push('人物A缺少pos=，已补默认pos=-4,15,0'); }

  // --- 人物B块：保留skin/pos和动作 ---
  let charBLines = [...parsed.charB];
  const hasSkinB = charBLines.some(l => /skin=/.test(l));
  const hasPosB = charBLines.some(l => /pos=/.test(l));
  if (!hasSkinB) { charBLines.unshift('skin=guard'); diagnostics.push('人物B缺少skin=，已补默认skin=guard'); }
  if (!hasPosB) { charBLines.unshift(`pos=${SCENE_SPAWN.B.join(',')}`); diagnostics.push('人物B缺少pos=，已补默认pos=4,15,0'); }

  // FIX-P2-12: 验证动作行参数完整性，缺少dur/intensity的补默认值
  const _ensureActionParams = (lines, label) => {
    return lines.map(line => {
      // 只处理时间线动作行（形如 "0.5: walk ..."）
      if (!/^\d+(\.\d+)?\s*:/.test(line)) return line;
      const m = line.match(/^(\d+(?:\.\d+)?)\s*:\s*(\w+)(.*)$/);
      if (!m) return line;
      const [, time, action, rest] = m;
      // walk/run 不需要dur，需要speed/intensity
      if (action === 'walk' || action === 'run') {
        let result = `${time}: ${action}${rest}`;
        if (!/speed=/.test(rest)) { result += ` speed=${action === 'run' ? 5 : 3}`; diagnostics.push(`${label} ${action}缺少speed=，已补默认`); }
        if (!/intensity=/.test(rest)) { result += ' intensity=1.0'; diagnostics.push(`${label} ${action}缺少intensity=，已补默认1.0`); }
        return result;
      }
      // idle 不需要参数
      if (action === 'idle') return line;
      // 其他一次性动作需要dur和intensity
      let result = `${time}: ${action}${rest}`;
      if (!/dur=/.test(rest)) { result += ' dur=2.0'; diagnostics.push(`${label} ${action}缺少dur=，已补默认2.0`); }
      if (!/intensity=/.test(rest)) { result += ' intensity=1.0'; diagnostics.push(`${label} ${action}缺少intensity=，已补默认1.0`); }
      return result;
    });
  };
  charALines = _ensureActionParams(charALines, '人物A');
  charBLines = _ensureActionParams(charBLines, '人物B');

  // FIX-REVIEW-1: 结构化路径连贯性检查与自动修复（之前完全跳过此步骤）
  // 复用自由文本路径已有的 CoherenceChecker，确保结构化输入也能检测和修复连贯性问题
  // 风险：自动修复可能插入额外的stop/face过渡动作，改变用户预期的动作序列
  // 盲点：修复后动作的参数（intensity/duration）使用默认值，可能不符合用户预期
  // 缓解：仅在检测到连贯性问题时才修复，修复日志写入诊断注释，用户可见可回滚
  const _parseActionForCoherence = (line, char) => {
    const m = line.match(/^(\d+(?:\.\d+)?)\s*:\s*(\w+)(.*)$/);
    if (!m) return null;
    return { time: parseFloat(m[1]), action: m[2], char, _original: line, _params: m[3].trim() };
  };
  const _allActionsForCoherence = [];
  for (const l of charALines) {
    const parsed = _parseActionForCoherence(l, 'A');
    if (parsed) _allActionsForCoherence.push(parsed);
  }
  for (const l of charBLines) {
    const parsed = _parseActionForCoherence(l, 'B');
    if (parsed) _allActionsForCoherence.push(parsed);
  }
  if (_allActionsForCoherence.length > 0) {
    const coherenceResult = coherenceChecker.check(_allActionsForCoherence);
    if (coherenceResult.issues.length > 0) {
      diagnostics.push(`连贯性评分: ${coherenceResult.score}/100, 发现 ${coherenceResult.issues.length} 个问题`);
      for (const issue of coherenceResult.issues) {
        diagnostics.push(`  [${issue.char}@${issue.time}s] ${issue.type}: ${issue.detail}`);
      }
      // 自动修复
      const originalMap = {};
      for (const a of _allActionsForCoherence) {
        const key = `${a.char}_${a.time.toFixed(2)}_${a.action}`;
        originalMap[key] = a;
      }
      const fixResult = coherenceChecker.autoFix(_allActionsForCoherence);
      // 转换修复后的动作回字符串
      const fixedA = [];
      const fixedB = [];
      for (const fa of fixResult.fixedActions) {
        const key = `${fa.char}_${fa.time.toFixed(2)}_${fa.action}`;
        let actionStr;
        if (originalMap[key]) {
          // 原有动作：更新时间前缀，保留参数
          const original = originalMap[key];
          actionStr = `${fa.time.toFixed(1)}: ${original.action}${original._params ? ' ' + original._params : ''}`;
        } else {
          // 自动插入的动作：生成带完整参数的字符串
          if (fa.action === 'stop') {
            actionStr = `${fa.time.toFixed(1)}: stop dur=0.3 intensity=1.0`;
          } else if (fa.action === 'face') {
            actionStr = `${fa.time.toFixed(1)}: face target=${fa.char === 'A' ? 'B' : 'A'} intensity=1.0`;
          } else {
            actionStr = `${fa.time.toFixed(1)}: ${fa.action} dur=2.0 intensity=1.0`;
          }
        }
        if (fa.char === 'A') fixedA.push(actionStr);
        else fixedB.push(actionStr);
      }
      charALines = fixedA;
      charBLines = fixedB;
      diagnostics.push(`自动修复完成: ${fixResult.fixes.length} 处修复，评分 ${fixResult.beforeScore}→${fixResult.afterScore}`);
      for (const fix of fixResult.fixes) {
        diagnostics.push(`  [${fix.char}] ${fix.type}: ${fix.detail}`);
      }
    } else {
      diagnostics.push(`连贯性检查通过: 评分 ${coherenceResult.score}/100`);
    }
  }

  // --- 镜头块：把结构化分镜的「起止范围景别行」转换为宏 cut 行 ---
  // WP15 降级修复：真实分镜 [镜头] 块常写 `0.0-5.0: medium subject=A`；旧实现原样透传，
  // parseMacroLanguage 只认 `时间: cut/shot ...`，这些行被静默忽略 ⇒ 宏里没有作者切点/景别，
  // 只剩注入的 F1-F4 副本。这里把范围行规范为 `起始: cut shot=… dur=长度`，已是宏行的原样保留。
  const SHOT_KEY_SET = new Set([
    'extreme_wide', 'extreme_close_up', 'extreme_close', 'wide', 'medium_wide', 'medium',
    'medium_close', 'close_up', 'close', 'chest_close', 'ots', 'over_shoulder', 'pov',
    'low', 'high', 'low_angle', 'high_angle', 'bird_eye', 'macro', 'profile', 'insert', 'full',
  ]);
  const CN_SHOT_KEY = {
    '大远景': 'extreme_wide', '极远景': 'extreme_wide', '远景': 'wide', '全景': 'medium_wide',
    '中远景': 'medium_wide', '中景': 'medium', '中近景': 'medium_close', '近景': 'medium_close',
    '特写': 'close_up', '大特写': 'extreme_close', '极特写': 'extreme_close',
    '过肩': 'over_shoulder', '过肩镜头': 'over_shoulder', '主观视点': 'pov',
    '仰角': 'low_angle', '俯角': 'high_angle', '鸟瞰': 'bird_eye', '微距': 'macro', '侧面': 'profile',
  };
  let rangeMaxEnd = 0;
  let cameraRangeConverted = 0;
  let cameraLines = parsed.camera.map((line) => {
    const range = line.match(/^(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\s*:\s*(.+)$/);
    if (!range) return line;
    const start = parseFloat(range[1]);
    const end = parseFloat(range[2]);
    const dur = Math.max(0.01, end - start);
    let body = range[3].trim();
    rangeMaxEnd = Math.max(rangeMaxEnd, end);
    // 描述段只取镜头参数部分（`medium subject=A | 描述` → `medium subject=A`）
    body = body.split('|')[0].trim();
    if (/^(cut|shot|fade_in|fade_out|group|converge|move|orbit|follow|rig)\b/.test(body)) {
      const out = `${start}: ${body}`;
      cameraRangeConverted += 1;
      return /\bdur=/.test(body) ? out : `${out} dur=${Number(dur.toFixed(2))}`;
    }
    const en = body.match(/^([A-Za-z_]+)(.*)$/);
    if (en && SHOT_KEY_SET.has(en[1].toLowerCase())) {
      const rest = en[2].trim();
      let out = `${start}: cut shot=${en[1].toLowerCase()}${rest ? ` ${rest}` : ''}`;
      if (!/\bdur=/.test(rest)) out += ` dur=${Number(dur.toFixed(2))}`;
      cameraRangeConverted += 1;
      return out;
    }
    const cn = body.match(/^(大远景|极远景|远景|全景|中远景|中景|中近景|近景|特写|大特写|极特写|过肩镜头|过肩|主观视点|仰角|俯角|鸟瞰|微距|侧面)(.*)$/);
    if (cn && CN_SHOT_KEY[cn[1]]) {
      const rest = cn[2].trim();
      let out = `${start}: cut shot=${CN_SHOT_KEY[cn[1]]}${rest ? ` ${rest}` : ''}`;
      if (!/\bdur=/.test(rest)) out += ` dur=${Number(dur.toFixed(2))}`;
      cameraRangeConverted += 1;
      return out;
    }
    return line;
  });
  if (cameraRangeConverted) diagnostics.push(`镜头范围行已转为 cut：${cameraRangeConverted} 条`);
  const hasFadeIn = cameraLines.some(l => /fade_in/.test(l));
  const hasFadeOut = cameraLines.some(l => /fade_out/.test(l));
  if (!hasFadeIn) { cameraLines.unshift('0.0: fade_in dur=1.0'); diagnostics.push('镜头缺少fade_in，已补默认'); }
  // 计算最大时间用于fade_out
  let maxTime = rangeMaxEnd;
  for (const l of [...charALines, ...charBLines, ...cameraLines]) {
    const tm = l.match(/^(\d+(?:\.\d+)?)\s*:/);
    if (tm) maxTime = Math.max(maxTime, parseFloat(tm[1]));
  }
  if (!hasFadeOut) { cameraLines.push(`${(maxTime + 1).toFixed(1)}: fade_out dur=1.5`); diagnostics.push('镜头缺少fade_out，已补默认'); }

  // --- 构建输出 ---
  const macro = [
    '[场景]',
    ...sceneLines,
    '',
    '[人物A]',
    ...charALines,
    '',
    '[人物B]',
    ...charBLines,
    '',
    '[镜头]',
    ...cameraLines,
  ];

  if (parsed.subtitles.length > 0) {
    macro.push('', '[字幕]');
    macro.push(...parsed.subtitles);
  }

  // FIX-P1-11: 连贯性诊断写入宏语言注释，用户可见
  if (diagnostics.length > 0) {
    macro.push('', '# === 翻译诊断 ===');
    for (const d of diagnostics) {
      macro.push(`# ${d}`);
    }
  }

  return macro.join('\n');
}

/**
 * 解析一条分镜镜头行 → 结构化字段（**纯函数** · 第227轮 A2 第一块外提）。
 *
 * 从 `storyboardToMacro`（约 680 行的单体函数）中抽出。原为循环内联的 4 级正则 +
 * 手工拆段，现为可独立单测的纯函数：**不读外部状态、不改外部状态、不抛异常**。
 *
 * 支持 3 种格式（按优先级，自上而下首个命中即止）：
 *   fmt=4 四段：`镜头1 (0-2.6s)：远景·俯视 | 角度 | 距离 | 描述 → 轨迹`
 *   fmt=3 三段：`镜头1 (0-2.6s)：远景·俯视 | 角度 | 描述 → 轨迹`
 *   fmt=2 二段：`镜头1 (0-2.6s)：远景·俯视 | 描述 → 轨迹`（分隔符 `|` 或 `，,`）
 * 「景别·视角」拆为 shotType + inlineView（间隔号 `·` 或 `•`）。
 *
 * ★ 第227轮删除的**死分支**（原 fmt=1「旧格式」：`(\S+)[，,]\s*(.+)$`）：
 *   它被 fmt=2 **严格包含** ⇒ 永远不可达。证明：fmt=2 的分隔符类 `[|，,]` 是 fmt=1 的
 *   `[，,]` 的超集，且 fmt=2 在分隔符前多了可选的 `\s*`、尾部多一个「可选 →轨迹」组，
 *   其余（`镜头N (a-bs)：` 前缀、`(\S+)` 景别、`(.+)` 描述、`$` 锚）完全一致
 *   ⇒ 任何能被 fmt=1 匹配的串必被 fmt=2 匹配，而 fmt=2 先试。
 *   实证：90 个分隔符/空白/轨迹组合穷举，fmt=1 命中 **0** 次。
 *   ⇒ 删除它不改变任何行为（基线 14 用例仍逐字节一致），但去掉了「声称支持 4 种格式」的假象。
 *   原注释里的「或旧格式：镜头1 (0-2s)：远景，描述内容」这句场景**仍然支持**，只是由 fmt=2 承担。
 *
 * @param {string} line 单行分镜文本
 * @returns {{shotNo:number,fmt:number,startT:number,endT:number,shotDur:number,
 *            shotType:string,inlineView:string,angleStr:string,distanceStr:string,
 *            desc:string,trajectory:string,elevDegrees:number|null,
 *            actionDuration:number|null,actionIntensity:number|null,
 *            lens:string|null,support:string|null,relation:string|null,
 *            anchor:string|null,anchorRaw:string|null,
 *            radius:number|null,height:number|null,startAngle:number|null}|null} 非镜头行返回 null（调用方 continue）
 */
export function parseShotLine(line) {
  let match = null;
  let fmt = 0; // 4=四段 3=三段 2=二段（原 1=旧格式 已证死分支并删除）
  // ★ 第59轮 P3：景别槽由 `\S+` 放宽为 `[^|]+?`（槽内不许有竖线，但允许空格）。
  //   原 `\S+` 遇到 `中景·俯视 30°` 时在空格处断开、三条正则全不命中 ⇒ 整行 null。
  if ((match = line.match(/镜头(\d+)\s*[（(]([\d.]+)[-~—]([\d.]+)\s*s?\s*[)）]\s*[：:]([^|]+?)\s*\|\s*([^|]*)\s*\|\s*([^|]*)\s*\|\s*(.+?)(?:\s*→\s*(.+))?$/))) fmt = 4;
  else if ((match = line.match(/镜头(\d+)\s*[（(]([\d.]+)[-~—]([\d.]+)\s*s?\s*[)）]\s*[：:]([^|]+?)\s*\|\s*([^|]*)\s*\|\s*(.+?)(?:\s*→\s*(.+))?$/))) fmt = 3;
  else if ((match = line.match(/镜头(\d+)\s*[（(]([\d.]+)[-~—]([\d.]+)\s*s?\s*[)）]\s*[：:]([^|]+?)\s*[|，,]\s*(.+?)(?:\s*→\s*(.+))?$/))) fmt = 2;
  else return null;

  const startT = parseFloat(match[2]);
  const endT = parseFloat(match[3]);
  const shotDur = endT - startT;
  // 新格式 "景别·视角"（如"远景·俯视"）需拆分为景别与视角；旧格式直接使用
  const rawShot = match[4];
  const dotIdx = rawShot.indexOf('·') >= 0 ? rawShot.indexOf('·') : rawShot.indexOf('•');
  const shotType = dotIdx >= 0 ? rawShot.slice(0, dotIdx).trim() : rawShot;
  const inlineView = dotIdx >= 0 ? rawShot.slice(dotIdx + 1).trim() : '';
  // 4段格式: match[5]=角度, match[6]=距离, match[7]=描述, match[8]=轨迹
  // 3段格式: match[5]=角度, match[6]=描述, match[7]=轨迹
  // 2段格式: match[5]=描述, match[6]=轨迹
  // 旧格式: match[5]=描述（无轨迹）
  const angleStr = (fmt >= 3) ? (match[5]?.trim() || '') : '';
  const distanceStr = (fmt === 4) ? (match[6]?.trim() || '') : '';
  // ★ 第68轮（02号工单）：desc 为空、整段只剩「→ 轨迹」的镜头行（1→2 纯运镜句摘词后的形态，
  //   如「… | 距离5 |  → 拉远」）。懒匹配的 desc 组会把 → 尾整个吞进描述 ⇒ 轨迹组空、运镜丢失。
  //   规整：desc 只剩 → 尾时，尾即轨迹、desc 置空。不动三条格式正则（全量判据守住零回归）。
  let descLine = (fmt === 4 ? match[7] : fmt === 3 ? match[6] : match[5])?.trim() || '';
  let trajectory = (fmt === 4 ? match[8] : fmt === 3 ? match[7] : fmt === 2 ? match[6] : '')?.trim() || '';
  if (!trajectory && /^→/.test(descLine)) {
    trajectory = descLine.replace(/^→\s*/, '').trim();
    descLine = '';
  }
  const desc = descLine;

  // ★ r249 框架8/10：从视角槽抽显式俯仰度数（俯30度/仰20°，正=俯负=仰），
  //   从动作描述抽显式动作时长（持续N秒）与力度状语（用力地/轻轻地→0.9/0.3）。
  //   这些是分镜自由文本自带的真实数值，非默认兜底；未命中为 null，由下游回落。
  const viewSrc = `${inlineView} ${angleStr}`;
  // ★ 第59轮 P3：视角段别名扩到 俯/仰 + 拍/视/角（原 `拍?` 只认「拍」，`俯视30度`/`俯角30度` 全落空）。
  //   单位 度/°，允许数字前后空格（含 `俯视 30°`）。四种写法必须同得 elevDegrees。
  const degM = viewSrc.match(/(俯|仰)(?:拍|视|角)?\s*(\d+(?:\.\d+)?)\s*(?:度|°)/);
  const elevDegrees = degM ? (degM[1] === '俯' ? parseFloat(degM[2]) : -parseFloat(degM[2])) : null;
  const durM = desc.match(/持续\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/);
  const actionDuration = durM ? parseFloat(durM[1]) : null;
  // ★ 第96轮 W2-A：覆盖切片标记（W1/W3 渲染端写入 `（持续N秒，覆盖i/k）`，1-based）。
  //   非法值（覆盖0/k、i>k、k<2）不臆造：按无标记处理（两字段恒 null）。无标记行两字段恒 null，
  //   其余字段解析与旧版逐字节等价（新增键不进宏文本，仅内部消费）。
  const covM = desc.match(/覆盖\s*(\d+)\s*\/\s*(\d+)/);
  let sliceIndex = null;
  let sliceTotal = null;
  if (covM) {
    const _ci = parseInt(covM[1], 10);
    const _ct = parseInt(covM[2], 10);
    if (_ct >= 2 && _ci >= 1 && _ci <= _ct) { sliceIndex = _ci; sliceTotal = _ct; }
  }
  let actionIntensity = null;
  if (/用力地|使劲地|猛烈地|奋力地|狠狠/.test(desc)) actionIntensity = 0.9;
  else if (/轻轻地|缓缓地|缓慢地|轻柔地|轻轻/.test(desc)) actionIntensity = 0.3;

  // ★ r252·问题3：自由文本镜头行补 lens/support/relation/radius/height/startAngle 解析。
  //   · lens/support/relation 复用 cinematic-grammar.js 冻结表的 match*FromText（枚举不硬编码）；
  //     只搜「视角/角度/距离/描述」段，**排除 trajectory 轨迹段**——轨迹词（如「固定机位」）
  //     由 matchRigByText 走运镜通道，避免被器械表误收为 support=locked_off。
  //   · radius/height/startAngle 是环绕几何，允许出现在描述/轨迹段；未命中为 null，下游不臆造。
  const dimSrc = `${inlineView} ${angleStr} ${distanceStr} ${desc}`;
  const lens = matchLensFromText(dimSrc);
  const support = matchSupportFromText(dimSrc);
  const relation = matchRelationFromText(dimSrc);

  const geoSrc = `${desc} ${trajectory}`;
  let radius = null, height = null, startAngle = null;
  const rEq = geoSrc.match(/radius\s*=\s*(\d+(?:\.\d+)?)/);
  const rCn = geoSrc.match(/(?:环绕)?半径\s*(\d+(?:\.\d+)?)/);
  if (rEq) radius = parseFloat(rEq[1]);
  else if (rCn) radius = parseFloat(rCn[1]);
  const hEq = geoSrc.match(/height\s*=\s*(\d+(?:\.\d+)?)/);
  const hCn = geoSrc.match(/环绕高度\s*(\d+(?:\.\d+)?)/);
  if (hEq) height = parseFloat(hEq[1]);
  else if (hCn) height = parseFloat(hCn[1]);
  const aEq = geoSrc.match(/angle\s*=\s*(\d+(?:\.\d+)?)/);
  const aCn = geoSrc.match(/起始角\s*(\d+(?:\.\d+)?)\s*°/);
  if (aEq) startAngle = parseFloat(aEq[1]);
  else if (aCn) startAngle = parseFloat(aCn[1]) * Math.PI / 180;

  // ★ 第36轮·工单L3：显式锚点解析（穷举对照的「读回」端）。
  //   为什么要有这一条：3→2 本地会把宏 anchor 回写成「锚点=头部」，上一版 parseShotLine
  //   只认 lens/support/relation/radius/height/startAngle，锚点整条读不回来 ⇒ 3→2→3 往返必丢。
  //   取值三态：`anchor=head`（宏键原样）/ `锚点=head` / `锚点=头部`（3→2 回写的中文 label）。
  //   非法值（既不是 30 个 id 也不是 30 个 label）不猜：anchor=null，原值进 anchorRaw 供调用方留痕。
  //   不在这里做文本匹配：desc 里的部位词仍由调用方 matchAnchorFromText 负责，职责不重叠。
  let anchor = null;
  let anchorRaw = null;
  const anchorSrc = `${desc} ${trajectory}`;
  const aIdEq = anchorSrc.match(/\banchor\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/);
  // ★ 第37轮·工单L1：中文 label 的终止符补 `（(`——1→2 会把器械/调度括注追加在同一 desc 段
  //   （`… 锚点=头部（手持·跟随）`），旧写法 `[^\s|,，]+` 会把括注一起吞进 label ⇒ 反查失败。
  const aCnEq = aIdEq ? null : anchorSrc.match(/锚点\s*=\s*([^\s|,，；;（(]+)/);
  if (aIdEq) anchorRaw = aIdEq[1];
  else if (aCnEq) anchorRaw = aCnEq[1];
  if (anchorRaw) {
    if (ANCHOR_GROUPS[anchorRaw]) anchor = anchorRaw;
    else {
      const byLabel = Object.keys(ANCHOR_GROUPS).find(k => ANCHOR_GROUPS[k].label === anchorRaw);
      if (byLabel) anchor = byLabel;
    }
  }

  // 第106轮 W1：镜内锚点迁移终点。合法值归一；非法值保留原文，交由宏 lint 报「未知终点锚点」。
  let anchorEnd = null;
  let anchorEndRaw = null;
  const aEndIdEq = anchorSrc.match(/\banchor_end\s*=\s*([A-Za-z_][A-Za-z0-9_\-]*)/);
  const aEndCnEq = aEndIdEq ? null : anchorSrc.match(/终点锚点\s*=\s*([^\s|,，；;（(]+)/);
  if (aEndIdEq) anchorEndRaw = aEndIdEq[1];
  else if (aEndCnEq) anchorEndRaw = aEndCnEq[1];
  if (anchorEndRaw) anchorEnd = normalizeAnchorKeyStrict(anchorEndRaw) || anchorEndRaw;

  // ★ 第74轮·T2：行尾深参括注读回（渲染器第74轮·T2 同批追加的 `（subject=A over=B …）`）。
  //   单一出口：1→2 产物（renderFreeformStoryboard）与 local 1→2 产物（第75轮·T3 subject 括注）
  //   共用本解析。值域全部是枚举 id/数字/单字符/逗号分隔 covers，无需转义。
  //   命中不了返回 null（调用方回落既有 desc 推断路径，不臆造）。
  const deepKeys = {};
  // ★ 第87轮 E5：多主体清单键 subjects/group、跟随目标 target 纳入深参读回（主体清单/站位槽位）；
  //   长名 subjects 排在 subject 之前，避免 `subjects=` 被 `subject` 前缀误匹配。
  const DK_RE = /\b(subjects|group|subject|target|over|anchor_end|anchor|lens|az|elev|az_end|dist_end|elev_end|covers)=([A-Za-z0-9_,.\-]+)/g;
  let dkM;
  while ((dkM = DK_RE.exec(trajectory || '')) !== null) deepKeys[dkM[1]] = dkM[2];

  return {
    shotNo: parseInt(match[1], 10), fmt,
    startT, endT, shotDur,
    shotType, inlineView,
    angleStr, distanceStr, desc, trajectory,
    elevDegrees, actionDuration, actionIntensity,
    sliceIndex, sliceTotal,
    lens, support, relation, anchor, anchorRaw, anchorEnd, anchorEndRaw, radius, height, startAngle,
    deepKeys,
  };
}

/**
 * 行尾深参括注解析（第74轮·T2 单一出口）。
 * 从轨迹段尾部的 `（key=value key=value …）` 抽 key=value 对。
 * @param {string} trajectory 镜头行轨迹段（parseShotLine 返回的 trajectory）
 * @returns {Object<string,string>} 键值表；无匹配返回空对象
 */
export function parseMacroKeyTail(trajectory) {
  const out = {};
  const RE = /\b(subjects|group|subject|target|over|anchor_end|anchor|lens|az|elev|az_end|dist_end|elev_end|covers)=([A-Za-z0-9_,.\-]+)/g;
  let m;
  while ((m = RE.exec(String(trajectory || ''))) !== null) out[m[1]] = m[2];
  return out;
}

/**
 * 解析一条字幕行 → 字幕对象数组（**纯函数 + 显式入参** · 第227轮 A2 第二块外提）。
 *
 * 从 `storyboardToMacro` 中抽出。与 `parseShotLine` 的区别：字幕的**时间点依赖**
 * 前面已解析的镜头时段（按字幕序号分摊到对应镜头内 30% 处），所以把 `shotTimes` 作为**显式入参**，
 * 而不是读外部变量 —— 这样函数仍可独立单测（传入任意 shotTimes 即可复现）。
 *
 * @param {string} line 单行文本
 * @param {Array<{start:number,end:number}>} shotTimes 已解析的镜头时段
 * @returns {Array<{text:string,time:number,speaker:string}>|null} 非字幕行返回 null
 */
export function parseSubtitleLine(line, shotTimes, shotSubCursor = null) {
  if (!line.startsWith('字幕')) return null;
  const body = line.substring(2).trim();
  // ★ 第94轮 W3-E：可选镜头括注 `字幕N（镜头K）：…`（W1-D 渲染端同批格式）。
  //   有括注 ⇒ 字幕落该镜起点（台词随镜起播），替代旧的「按序号落第 subIdx 镜 30%」猜测（E4 病灶）。
  const bracket = body.match(/^\d+\s*（镜头(\d+)）\s*[：:]?\s*/);
  const bracketShotIdx = bracket ? (parseInt(bracket[1], 10) - 1) : null;
  // 剥掉前导字幕序号（`1：` / `1（镜头2）：`），旧实现按逗号切块时序号混进说话人槽（E5 病灶之一）
  const rest = bracket
    ? body.slice(bracket[0].length)
    : body.replace(/^\d*\s*[：:]?\s*/, '').replace(/^[：:]\s*/, '');
  const out = [];
  let subIdx = 0;
  // WP20-4：无括注旧格式的兜底不能再按“本行内从 0 开始”的 subIdx 找镜——
  //   每条字幕行单独调用本函数，subIdx 恒为 0，会把所有无括注字幕都压到第1镜 30%。
  //   先读行首字幕序号（字幕N），按 N 定位对应镜头；无序号才退回行内序号。
  const seqMatch = body.match(/^(\d+)/);
  const seqNo = seqMatch ? parseInt(seqMatch[1], 10) : null;
  // 时间点（无括注回落，旧格式零回归）：按字幕序号分摊到对应镜头时段内 30% 处
  const subTime = () => {
    const shotIdx = seqNo != null
      ? Math.min(Math.max(seqNo - 1, 0), shotTimes.length - 1)
      : Math.min(subIdx, shotTimes.length - 1);
    const shot = shotTimes[shotIdx] || { start: 0, end: 5 };
    return shot.start + (shot.end - shot.start) * 0.3;
  };
  // ★ 文本提取：引号优先、**不按逗号切**——含中文逗号/句号的台词整条保留（修 E3/E5）。
  //   各引号对独立分支且内容类互斥同型引号，防止 `"A"，B"` 被首尾引号吞成一条。
  const quoteRe = /"([^"]*)"|“([^“”]*)”|「([^「」]*)」|『([^『』]*)』/g;
  let qm;
  let found = false;
  let prevEnd = 0;                                       // 上一引号段结束处：说话人前缀只取两段引号之间
  while ((qm = quoteRe.exec(rest)) !== null) {
    const text = (qm[1] ?? qm[2] ?? qm[3] ?? '').trim();
    if (!text) { prevEnd = qm.index + qm[0].length; continue; }
    found = true;
    // 说话人：本引号与上一引号之间的前缀（`A，` / `旁白，` / `A说`），旧「XX说」动词尾随兼容。
    // 旧正则要求「说/道/喊…」动词，`A，` 直接引语拿不到说话人（E5 病灶）。
    const prefix = rest.slice(prevEnd, qm.index)
      .replace(/^[，,：:\s]+/, '').replace(/[，,：:\s]+$/, '').trim();
    const verbM = prefix.match(/^(\S+?)(?:低声说|低语|回礼|说|道|喊|问|答)$/);
    const speaker = verbM ? verbM[1].trim() : prefix;
    out.push({ text, time: subTime(), speaker, duration: speechSeconds(text) });
    subIdx++;
    prevEnd = qm.index + qm[0].length;
  }
  if (found) {
    if (bracketShotIdx != null && shotTimes[bracketShotIdx]) {
      const shot = shotTimes[bracketShotIdx];
      // ★ 第95轮：同镜多条字幕按各自时长顺延（旧版全部落镜首，完全重叠）。
      //   游标由调用方跨行持有（shotSubCursor：镜下标 → 下一条可用时刻）；
      //   首条/未传游标时 = 镜首（旧路径零回归）。
      let t = (shotSubCursor && shotSubCursor.get(bracketShotIdx)) ?? shot.start;
      for (const s of out) {
        // 时间窗夹紧：台词须在镜尾前念完；装不下提前到「镜尾 − 台词秒」（再装不下交上游拆镜）
        if (t + s.duration > shot.end + 0.05) {
          t = Math.max(shot.start, Math.round((shot.end - s.duration) * 10) / 10);
        }
        s.time = Math.round(t * 10) / 10;
        t += s.duration;
      }
      if (shotSubCursor) shotSubCursor.set(bracketShotIdx, t);
    }
    return out;
  }
  // 无引号回退：旧「XX说YYY」路径（旧格式零回归）
  const parts = rest.split(/[，,]/);
  for (const part of parts) {
    const cleanPart = part.replace(/^[：:\s]+/, '');
    const noQuoteMatch = cleanPart.match(/^(\S+?)(?:说|回礼|道|喊|低声说|低语)(.+)/);
    if (noQuoteMatch) {
      const text = noQuoteMatch[2].trim();
      if (text) {
        out.push({ text, time: subTime(), speaker: noQuoteMatch[1].trim(), duration: speechSeconds(text) });
        subIdx++;
      }
    }
  }
  return out;
}

/**
 * 从分镜描述判断动作的角色归属（**纯函数** · 第227轮 A2 第三块外提）。
 *
 * 从 `storyboardToMacro` 循环内的 `_identifyRole` 闭包抽出（原为每轮迭代重建一次闭包）。
 * 判定顺序（首个命中即返回，顺序本身是语义的一部分，勿调整）：
 *   ① 显式 B 类（B/村民/守卫/商人 + 动作字）→ 'B'
 *   ② 显式 A 类（A/英雄/法师/国王 + 动作字，或描述含「英雄」）→ 'A'
 *   ③ 双人动作（两人/互相/彼此）→ 'both'
 *   ④ 默认 'A'（主角）
 *
 * @param {string} desc 分镜描述
 * @param {string} action 当前正在判定的动作词（如 '走来'）
 * @returns {'A'|'B'|'both'}
 */
export function resolveDescRole(desc, action) {
  // 明确指定了B/村民/守卫/商人 → B
  if (/乙|B[发做挥鞠点头说]|村民[发做挥鞠点头说]|守卫[发做挥鞠点头说]|商人[发做挥鞠点头说]/.test(desc)) return 'B';
  if (desc.includes('B' + action) || desc.includes('村民' + action) || desc.includes('守卫' + action)) return 'B';
  // 明确指定了A/英雄/法师/国王 → A
  if (/A[发做挥鞠点头说]|英雄[发做挥鞠点头说]|法师[发做挥鞠点头说]|国王[发做挥鞠点头说]/.test(desc)) return 'A';
  if (desc.includes('A' + action) || desc.includes('英雄' + action) || desc.includes('英雄')) return 'A';
  // 双人动作
  if (desc.includes('两人') || desc.includes('互相') || desc.includes('彼此')) return 'both';
  // 默认A为主角
  return 'A';
}

/**
 * 从分镜行的各段推出镜头参数（**纯函数** · 第228轮 A2 第四块外提）。
 *
 * 从 `storyboardToMacro` 循环内抽出（原「解析镜头参数」段，约 28 行）。
 * 三件事，全部只依赖入参：
 *   ① **视角** → `angle`：从 `inlineView || angleStr` 中先剥掉度数（兼容旧格式 `俯视-20°`）
 *      再取「俯视/仰视/平视」关系词 → 俯视 -15 / 仰视 +15 / 平视 0；无关系词则保持 0。
 *   ② **距离** → `distance`：旧格式带「距离N」，r243 方向1 起三段格式也带；无则默认 12。
 *      `explicit=true` 表示距离是分镜**显式给出**的（用于方向4决定是否把 dist= 写进宏，
 *      默认 12 不写，避免给每个镜头硬塞距离）。
 *   ③ **环绕轨迹** → `orbitInfo`：从 `desc + ' ' + trajectory` 中匹配
 *      `环绕轨迹：圆形 radius=N height=M D°`。
 *
 * @param {{inlineView?:string, angleStr?:string, distanceStr?:string, desc?:string, trajectory?:string}} seg
 * @returns {{angle:number, distance:number, explicit:boolean, orbitInfo:{radius:number,height:number,degrees:number}|null}}
 */
export function resolveShotCameraParams(seg) {
  const s = seg && typeof seg === 'object' ? seg : {};
  let angle = 0;
  let distance = 12;
  let explicit = false;
  let orbitInfo = null;
  // ★ r249 框架8/10：显式俯仰度数（parseShotLine.elevDegrees，正=俯负=仰，单位度）
  //   → 弧度 elev（引擎 Math.sin(elev) 直接消费；30°≈0.52rad）。无显式度数为 null。
  let elevRad = null;

  // 视角关系词：新格式无度数（如"俯视/仰视/平视"），旧格式带度数（如"俯视-20°"）
  // ★ r248·方向4：俯拍/仰拍是俯视/仰视的口语同义，此前未归一 ⇒ 自由文本「俯拍30度」
  //   匹配不到关系词 ⇒ angle=0 ⇒ view=high 丢失。剥度数后先做同义归一再匹配。
  const viewToken = String(s.inlineView || s.angleStr || '')
    .replace(/[-+]?\d+(\.\d+)?°?/g, '')
    .replace(/俯拍/g, '俯视')
    .replace(/仰拍/g, '仰视');
  const angleMatch = viewToken.match(/(俯视|仰视|平视)/);
  if (angleMatch) {
    if (angleMatch[1] === '俯视') angle = -15;
    else if (angleMatch[1] === '仰视') angle = 15;
    else angle = 0;
  }

  // ★ r249：显式度数 → 弧度；且当文本无定性关系词时，按度数符号补定性 angle
  //   （俯→view=high / 仰→view=low），避免「俯30度」只发 elev 而丢 view 定性。
  if (typeof s.elevDegrees === 'number' && Number.isFinite(s.elevDegrees)) {
    elevRad = s.elevDegrees * Math.PI / 180;
    if (!angleMatch) angle = s.elevDegrees > 0 ? -15 : s.elevDegrees < 0 ? 15 : 0;
  }

  // 距离：旧四段格式在独立 distanceStr；r243 方向1 起三段格式把「距离N」放在角度槽
  // （angleStr），此处两处都查，desc 兜底；都没有则默认 12。
  const distSrc = `${s.distanceStr || ''} ${s.angleStr || ''} ${s.desc || ''}`;
  const distMatch = distSrc.match(/距离\s*(\d+(?:\.\d+)?)/);
  if (distMatch) { distance = parseFloat(distMatch[1]); explicit = true; }

  const orbitMatch = `${s.desc || ''} ${s.trajectory || ''}`.match(/环绕轨迹[：:]\s*圆形\s*radius=(\d+)\s*height=(\d+\.?\d*)\s*(\d+)°/);
  if (orbitMatch) {
    orbitInfo = {
      radius: parseFloat(orbitMatch[1]),
      height: parseFloat(orbitMatch[2]),
      degrees: parseFloat(orbitMatch[3]),
    };
  }

  return { angle, distance, explicit, orbitInfo, elevRad };
}

/**
 * 社交意图节奏规划（**纯规划器 · 无副作用** · 第228轮 A2 第五块外提）。
 *
 * 从 `storyboardToMacro` 内「分镜动作编排 v3」整块（182 行）**逐字**外提。
 * 原实现是 if/else-if 优先级阶梯，直接 push 进两个外部数组；现改为**返回数据**：
 * 调用方拿到 `{a, b}` 后自行 push ⇒ 规划与写入分离，函数可独立单测。
 *
 * ★ 为什么逐字节一致：原 `_A`/`_B` 分别只写 `charA_actions`/`charB_actions` 两个**独立数组**，
 *   A/B 之间的交错顺序不影响最终产物；本函数保持各自数组内的写入顺序完全不变。
 *
 * v3 设计意图（原注释保留在下）：一个镜头只识别一个「首选社交意图」，用 if/else-if
 *   优先级阶梯互斥，生成「面向 → 蓄力微停顿 → 动作 → 反应错位 → 收束」的干净序列；
 *   社交动作 intensity 克制在 0.6-0.9。替代 v2 的 `if(desc.includes(...))` 独立触发堆叠。
 *
 * @param {string} desc 分镜描述
 * @param {number} startT 该镜头起始时间（秒）
 * @param {number} [shotDur] 该镜头时长（秒，可选；r243 修复：原函数体引用未传入的 shotDur 会 ReferenceError）
 * @returns {{a: string[], b: string[]}} a=人物A的动作行，b=人物B的动作行
 */
// ★ 第94轮 W3-A：原本地 `_fitBeatEventsToWindow` / `_fitBeatLinesToWindow`（第93轮外提版）
//   已**逐字节**迁往 `js/window-fit.js` 并经判据锚定零回归；此处仅保留顶部 import 别名，
//   三个规划器（planSocialBeats/planEntranceBeats/planCombatBeats）的调用点不变。

export function planSocialBeats(desc, startT, shotDur, opts = {}) {
  // ★ 第96轮 W2-B：非末切片抑制对手自动反应（opts.reaction === false 时不生成 B 链）。
  //   opts 缺省 ⇒ 恒生成 ⇒ 旧行为逐字节不变（零回归锚）。切片调用方由覆盖标记决定：
  //   const reaction = sliceIndex == null || sliceIndex === sliceTotal;
  const _withReaction = opts.reaction !== false;
  // ★ 第92轮：_A/_B 改为结构化事件收集。原来直接拼字符串 push，窗口拟合无从下手
  //   （第92轮 T3/T4 实证：3.0s 窗口里挥手+行走拖到 4.9s；只改 1→2 窗口动作行逐字不变）。
  //   先收结构化事件，函数尾部统一做窗口拟合再拼串 ⇒ 拟合前逻辑与原实现逐字一致。
  const evA = [];
  const evB = [];
      const _A = (t, s) => evA.push({ t: +(t), s });
      const _B = (t, s) => evB.push({ t: +(t), s });
      const _act = (r, t, s) => (r === 'B' ? _B : _A)(t, s);
      // 入场镜头后，社交动作应锚定在走完停下之后（避免边走边挥手）
      const socialAnchor = (/走入|走来|走近|从远处|登场/.test(desc)) ? startT + 2.4 : startT;
      // 角色归属（A/B/both）
      const _role = (d) => {
        if (/两人|互相|彼此|双方|一起/.test(d)) return 'both';
        if (/村民|守卫|商人|乙|\bB\b/.test(d)) return 'B';
        return 'A'; // 英雄/国王/法师/A/默认 → A
      };

      // ── 意图阶梯（高→低，命中即止）──
      // 1) 道别/离去（挥手 → 转身 → 离开）
      if (desc.includes('道别') || desc.includes('告别') || desc.includes('离去') || desc.includes('回家') || desc.includes('转身离开')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'wave dur=2.0 intensity=0.8');
        // P11: 道别离去也通过 inferMoveBlend2D 推断移动风格
        const leaveBlend = inferMoveBlend2D(desc);
        let leaveParams = `path=-1,15,0;-6,15,0 speed=${leaveBlend.speed}`;
        if (leaveBlend.y > 0.01) {
          leaveParams += ` blend2d=${leaveBlend.x.toFixed(2)},${leaveBlend.y.toFixed(2)}`;
        }
        _A(socialAnchor + 2.4, `${leaveBlend.mode === 'run' ? 'run' : 'walk'} ${leaveParams}`);
        _B(socialAnchor + 0.6, 'nod dur=1.5 intensity=0.6');
      }
      // 2) 拥抱/拍肩（明确亲密动作，排除"靠近"这类泛词）
      else if (desc.includes('拥抱') || desc.includes('拍肩')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor, 'walk path=-1,15,0;0,15,0 speed=3');
        _A(socialAnchor + 0.8, 'cheer dur=2.5 intensity=0.9');
        _B(socialAnchor + 1.0, 'cheer dur=2.5 intensity=0.8');
      }
      // 3) 寒暄/欢迎/打招呼/问候
      else if (desc.includes('寒暄') || desc.includes('欢迎') || desc.includes('打招呼') || desc.includes('问候')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'wave dur=2.5 intensity=0.9');
        _B(socialAnchor + 0.9, 'nod dur=1.5 intensity=0.7');
        if (desc.includes('鞠躬') || desc.includes('行礼')) {
          _A(socialAnchor + 3.2, 'bow dur=3.0 intensity=0.8');
          _B(socialAnchor + 3.7, 'bow dur=3.0 intensity=0.7');
        }
      }
      // 4) 鞠躬/行礼
      else if (desc.includes('鞠躬') || desc.includes('行礼')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'bow dur=3.0 intensity=0.8');
        _B(socialAnchor + 0.7, 'bow dur=3.0 intensity=0.7');
      }
      // 5) 挥手
      else if (desc.includes('挥手')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'wave dur=2.5 intensity=0.9');
        _B(socialAnchor + 0.9, 'wave dur=2.0 intensity=0.7');
      }
      // 6) 交谈/对话
      else if (desc.includes('交谈') || desc.includes('对话') || desc.includes('说道') || desc.includes('说起') || desc.includes('商量') || desc.includes('讨论') || desc.includes('聊天') || desc.includes('诉说')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.5, 'nod dur=1.5 intensity=0.8');
        _B(socialAnchor + 1.0, 'nod dur=1.5 intensity=0.6');
        if (typeof shotDur === 'number' && shotDur > 5) _A(socialAnchor + shotDur * 0.5, 'point dur=2.0 intensity=0.7');
      }
      // 7) 摇头
      else if (desc.includes('摇头')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'shake_head dur=2.0 intensity=0.8');
        _B(socialAnchor + 1.0, 'nod dur=1.5 intensity=0.6');
      }
      // 8) 点头
      else if (desc.includes('点头')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'nod dur=1.8 intensity=0.7');
        _B(socialAnchor + 0.9, 'nod dur=1.5 intensity=0.6');
      }
      // 9) 指向/示意
      else if (desc.includes('指向') || desc.includes('指着') || desc.includes('示意') || desc.includes('指引')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor + 0.4, 'point dur=2.5 intensity=0.8');
        _B(socialAnchor + 0.9, 'nod dur=1.5 intensity=0.6');
      }
      // 10) 施法
      else if (desc.includes('施法') || desc.includes('魔法')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor + 0.4, 'cast dur=3.0 intensity=1.0');
        _B(socialAnchor + 0.9, 'dodge dur=1.5 intensity=0.9');
      }
      // 11) 欢呼/胜利/庆祝
      else if (desc.includes('欢呼') || desc.includes('胜利') || desc.includes('庆祝')) {
        _A(socialAnchor, 'cheer dur=2.5 intensity=0.9');
        _B(socialAnchor + 0.4, 'cheer dur=2.5 intensity=0.8');
      }
      // 12) 单角色状态类（坐下/站起/跳跃/伸展/耸肩/环顾）
      else if (desc.includes('坐下') || desc.includes('倒下')) {
        _act(_role(desc), socialAnchor, 'sit dur=2.5');
      }
      else if (desc.includes('起身') || desc.includes('站起')) {
        const r = _role(desc);
        _act(r, socialAnchor, 'stand dur=2.0');
        _act(r, socialAnchor + 1.0, `face target=${r === 'B' ? 'A' : 'B'}`);
      }
      else if (desc.includes('跳跃') || (desc.includes('跳') && !desc.includes('闪避'))) {
        _act(_role(desc), socialAnchor, 'jump dur=2.5');
      }
      else if (desc.includes('伸展') || desc.includes('热身')) {
        _act(_role(desc), socialAnchor, 'stretch dur=2.5 intensity=0.7');
      }
      else if (desc.includes('耸肩') || desc.includes('无奈')) {
        _act(_role(desc), socialAnchor, 'shrug dur=2.0 intensity=0.7');
      }
      else if (desc.includes('环顾') || desc.includes('警惕')) {
        _act(_role(desc), socialAnchor, 'look_around dur=2.5 intensity=0.6');
      }
      // 13) 沉思/犹豫/思考（最弱，兜底；"凝视/注视"改走下方词典兜底 → look_at）
      else if (desc.includes('沉思') || desc.includes('犹豫') || desc.includes('思考')) {
        _A(socialAnchor, 'face target=B');
        _B(socialAnchor, 'face target=A');
        _A(socialAnchor + 0.4, 'look_around dur=2.5 intensity=0.5');
      }
      // ── 动作词典兜底（第184轮 ACTION_LEXICON）：覆盖 31 动作中未被上方意图阶梯覆盖的部分 ──
      // fly/leap_fwd/leap_back/slide/pose/look_at/remove 此前被静默丢弃；run/stop/attack/hit/dodge
      // 的词典规范词（奔跑/停止/猛击/被击倒/翻滚闪避）与阶梯硬编码词不重合而漏动作。
      // kick/uppercut/backstep 由下方「战斗单招」块处理，此处跳过避免重复生成。
      else {
        const _hit = matchActionFromText(desc);
        if (_hit && !['kick', 'uppercut', 'backstep'].includes(_hit.anchor)) {
          const r = _role(desc);
          const a = _hit.anchor;
          const meta = getActionMeta(a);
          if (a === 'look_at') {
            _act(r, socialAnchor, `look_at target=${r === 'B' ? 'A' : 'B'}`);
          } else if (isMovableDefense(a)) {
            // WP32：5 个移动防守进了 movement 组（needsPath:true），但绝不能落到下面通用 needsPath 分支的假坐标
            // （from=1,15,0→to=0,15,0 speed=3 是移动动作 6 枚举时代写死的模板）。这里只写动作+自然时长，
            // path 由输出端的 completeDefensePathsInMacroText 按双方真实站位与 planDefenseMotion 生成。
            const naturalDur = Number(meta && meta.duration) > 0 ? Number(meta.duration) : 1;
            const variant = (_hit.variant && _hit.variant !== 'neutral') ? ` variant=${_hit.variant}` : '';
            _act(r, socialAnchor, `${a} dur=${naturalDur}${variant}`);
          } else if (meta && meta.needsPath) {
            // 移动类：walk/run（循环）+ fly/leap_fwd/leap_back/slide（一次性）
            const toward = a !== 'leap_back';
            const from = r === 'B' ? '1,15,0' : '-1,15,0';
            const to = toward ? '0,15,0' : (r === 'B' ? '3,15,0' : '-3,15,0');
            const speed = a === 'run' ? 5 : 3;
            const variant = (_hit.variant && _hit.variant !== 'neutral') ? ` variant=${_hit.variant}` : '';
            _act(r, socialAnchor, `${a} path=${from};${to} speed=${speed}${variant}`);
          } else if (a === 'remove') {
            _act(r, socialAnchor, 'remove');
          } else if (a === 'pose') {
            _act(r, socialAnchor, 'pose dur=3.0');
          } else if (a === 'stop') {
            _act(r, socialAnchor, 'stop dur=0.5');
          } else {
            _act(r, socialAnchor, `${a} dur=2.0`);
          }
        }
      }

      // ── 战斗单招 / 威胁（未生成交战链时独立处理，保留错位编排）──
      if (desc.includes('踢') || desc.includes('踹')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor + 0.3, 'kick dur=1.4');
        _B(socialAnchor, 'face target=A');
        _B(socialAnchor + 0.9, 'hit dur=1.5');
      }
      if (desc.includes('上勾') || desc.includes('上击')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor + 0.3, 'uppercut dur=1.3');
        _B(socialAnchor, 'face target=A');
        _B(socialAnchor + 0.9, 'hit dur=1.8');
      }
      if (desc.includes('后撤') || desc.includes('退后')) {
        _act(_role(desc), socialAnchor, 'backstep dur=1.5');
      }
      if (desc.includes('威吓') || desc.includes('威胁') || desc.includes('恐吓') || desc.includes('怒视') || desc.includes('瞪')) {
        _A(socialAnchor, 'face target=B');
        _A(socialAnchor + 0.2, 'point dur=2.0');
        _A(socialAnchor + 1.0, 'attack dur=1.5');
        _B(socialAnchor, 'face target=A');
        _B(socialAnchor + 0.8, 'backstep dur=2.0');
      }
  // ★ 第93轮：拟合器外提到模块级 _fitBeatEventsToWindow（入场/战斗规划器共用同一份）。
  // ★ 第94轮 W3-B：A/B 两链改**共窗共 k**（fitBeatChainsToWindow）——修复 E6「两链各自 k，
  //   A 受击与 B 反击被压到同一时刻，跨角色相对时序漂移」。不超窗时逐字节原样（零回归）。
  // ★ 第96轮 W2-B：切片续片（reaction=false）整链抑制 B 反应——A 持续动作期间对手只回一次。
  const _fitted = fitBeatChainsToWindow([evA, _withReaction ? evB : []], startT, shotDur);
  return { a: _fitted[0], b: _fitted[1] };
}

/**
 * 走入画面（入场）编排（**纯规划器，无副作用**）—— 第230轮（A2 第七块外提）。
 *
 * ★ 入场是**独立事件**：一个角色只入场一次（原实现用 charA_walked/charB_walked 防重复）。
 *   因此本函数必须**同时返回更新后的两个标志**，由调用方回写 —— 否则后续镜头会重复入场。
 *
 * ★ 「被观察者转身」的判定依赖**两个标志的当前值**，且 A 分支先于 B 分支执行：
 *   若 A 先入场，A 分支内的 `if (!B_walked)` 看到的仍是旧值（A 分支不修改 B_walked）。
 *   搬运时**保持原有分支顺序**，不得重排。
 *
 * @param {string} desc 分镜描述
 * @param {number} startT 本镜头起始时间
 * @param {{A:boolean, B:boolean}} walked 上一个镜头结束时的入场状态
 * @returns {{a:string[], b:string[], A_walked:boolean, B_walked:boolean}}
 */
export function planEntranceBeats(desc, startT, walked, shotDur) {
  const A = [];
  const B = [];
  let A_walked = !!(walked && walked.A);
  let B_walked = !!(walked && walked.B);
  // --- Step 3: 走入画面（特殊处理：入场是独立事件） ---
  if (desc.includes('走入') || desc.includes('走来') || desc.includes('从远处') || desc.includes('走近') || desc.includes('走来')) {
    const who = resolveDescRole(desc, '走来');
    // P11: 根据分镜语义推断2D移动混合坐标（idle/walking/running连续混合）
    const moveBlend = inferMoveBlend2D(desc);
    const moveCmd = moveBlend.mode === 'run' ? 'run' : 'walk';
    let moveParams = `path=-6,15,0;-1,15,0 speed=${moveBlend.speed}`;
    // 当 y > 0.01 时（需要2D混合到running方向），添加 blend2d 参数
    if (moveBlend.y > 0.01) {
      moveParams += ` blend2d=${moveBlend.x.toFixed(2)},${moveBlend.y.toFixed(2)}`;
    }
    if (!A_walked && (who === 'A' || who === 'both')) {
      A.push(`${startT}: ${moveCmd} ${moveParams}`);
      A.push(`${startT + 2.0}: face target=B`);
      A.push(`${startT + 2.3}: stop dur=0.5`);
      A_walked = true;
      // B面对来人
      if (!B_walked) {
        B.push(`${startT + 0.5}: face target=A`);
      }
    }
    if (!B_walked && (who === 'B')) {
      let moveParamsB = `path=6,15,0;1,15,0 speed=${moveBlend.speed}`;
      if (moveBlend.y > 0.01) {
        moveParamsB += ` blend2d=${moveBlend.x.toFixed(2)},${moveBlend.y.toFixed(2)}`;
      }
      B.push(`${startT}: ${moveCmd} ${moveParamsB}`);
      B.push(`${startT + 2.0}: face target=A`);
      B.push(`${startT + 2.3}: stop dur=0.5`);
      B_walked = true;
      if (!A_walked) {
        A.push(`${startT + 0.5}: face target=B`);
      }
    }
  }
  // ★ 第93轮：入场走位同样受镜头窗口约束（原实现固定 startT+2.0/+2.3/+0.5，短镜即越窗）。
  // ★ 第94轮 W3-B：A/B 共窗共 k（同 planSocialBeats/planCombatBeats 口径）。
  const _fitted = fitBeatChainsToWindow([A, B], startT, shotDur);
  return {
    a: _fitted[0],
    b: _fitted[1],
    A_walked, B_walked,
  };
}

/**
 * 交战类动作编排（**纯规划器，无副作用**）—— 第230轮（A2 第六块外提）自 storyboardToMacro 逐字搬出。
 *
 * 返回数据而非直接写入：A/B 是两个独立数组，各自内部顺序不变 ⇒ 产物逐字节一致。
 *
 * ★ **两个标志位的语义不同，不可合并**（实测保留）：
 *   · `hasFight`  —— **跨镜头累积**（供 _inferCinematicCamera 判镜头运动强度）；
 *     「对峙/僵持」置 true，但**不**置 shotHasFight。
 *   · `shotHasFight` —— **仅当前镜头**（供 storyboardToMacro 决定是否跳过社交意图阶梯）。
 *     ⇒ 「对峙」镜头仍会走社交阶梯（这是现状行为，不是缺陷；改动会改变产物）。
 *   · 「闪避+反击」只置 shotHasFight、**不**置 hasFight（同样是现状行为）。
 *
 * @param {string} desc   分镜描述文本
 * @param {number} startT 本镜头起始时间（秒）
 * @returns {{a:string[], b:string[], hasFight:boolean, shotHasFight:boolean}}
 */
export function planCombatBeats(desc, startT, shotDur, opts = {}) {
  // ★ 第96轮 W2-B：非末切片抑制 B 反击链（同 planSocialBeats 口径；opts 缺省零回归）。
  const _withReaction = opts.reaction !== false;
  const A = [];
  const B = [];
  let hasFight = false;
  let shotHasFight = false;
  // --- Step 4: 交战类动作（电影级节奏：蓄势→一击→反应→喘息，张弛有度） ---
  // 影视原则：动作间保留 0.5s 以上的"呼吸感"，每次动作独立起止，避免肢体同时执行多个矛盾动作
  if (desc.includes('对峙') || desc.includes('僵持')) {
    // 对峙蓄势：只凝视+热身，不发起攻击（克制）
    hasFight = true;
    const t = startT;
    A.push(`${t}: face target=B`);
    A.push(`${t + 0.4}: stretch dur=2.0`);
    B.push(`${t + 0.2}: face target=A`);
    B.push(`${t + 0.9}: look_around dur=2.0 intensity=0.5`);
  } else if (desc.includes('攻击') || desc.includes('交战') || desc.includes('交锋')) {
    hasFight = true;
    shotHasFight = true;
    const t = startT;
    if (desc.includes('连击') || desc.includes('连续')) {
      // 连击：1.2s 间隔，每击独立起止（attack→kick→uppercut 各有蓄力与收回）
      A.push(`${t}: face target=B`);
      A.push(`${t + 0.3}: attack dur=1.2 intensity=1.0`);
      A.push(`${t + 1.5}: kick dur=1.2 intensity=1.0`);
      A.push(`${t + 2.7}: uppercut dur=1.0 intensity=1.1`);
      B.push(`${t + 0.9}: hit dur=1.4 intensity=1.1`);
      B.push(`${t + 2.1}: hit dur=1.4 intensity=1.1`);
      B.push(`${t + 3.3}: hit dur=2.0 intensity=1.2`);
    } else if (desc.includes('试探') || desc.includes('轻')) {
      // 试探性攻击：轻击→闪避→观察，不恋战
      A.push(`${t}: face target=B`);
      A.push(`${t + 0.4}: attack dur=1.2 intensity=0.8`);
      B.push(`${t + 0.2}: face target=A`);
      B.push(`${t + 0.9}: dodge dur=1.0 intensity=0.9`);
      A.push(`${t + 1.8}: backstep dur=1.2 intensity=0.8`);
    } else {
      // 单次交锋：攻击→闪避→反击→受击，每步间隔 0.8s 呼吸感
      A.push(`${t}: face target=B`);
      A.push(`${t + 0.3}: attack dur=1.4 intensity=1.0`);
      B.push(`${t + 0.2}: face target=A`);
      B.push(`${t + 0.9}: dodge dur=1.1 intensity=1.0`);
      B.push(`${t + 2.0}: attack dur=1.4 intensity=1.0`);
      A.push(`${t + 2.6}: hit dur=1.8 intensity=1.1`);
    }
  }

  // 重击/必杀
  if (desc.includes('重击') || desc.includes('必杀')) {
    hasFight = true;
    shotHasFight = true;
    const t = startT;
    A.push(`${t}: face target=B`);
    A.push(`${t + 0.3}: backstep dur=1.0`);
    A.push(`${t + 1.0}: jump dur=1.5`);
    A.push(`${t + 1.8}: attack dur=1.2`);
    B.push(`${t}: face target=A`);
    B.push(`${t + 2.1}: hit dur=3.0`);
    B.push(`${t + 2.8}: shake_head dur=2.0`);
  }

  // 闪避反击
  if (desc.includes('闪避') && desc.includes('反击')) {
    shotHasFight = true;
    const t = startT;
    B.push(`${t}: dodge dur=1.5`);
    B.push(`${t + 1.0}: attack dur=1.5`);
    A.push(`${t + 1.5}: hit dur=2.5`);
    A.push(`${t + 2.2}: backstep dur=2.0`);
  }
  // ★ 第93轮：战斗链同受镜头窗口约束（第92轮拟合只覆盖社交链 ⇒ 战斗/重击越窗实证）。
  // ★ 第94轮 W3-B：A/B 共窗共 k——修复 E6（两链各自 k ⇒ A 受击与 B 反击同刻）。
  // ★ 第96轮 W2-B：切片续片（reaction=false）抑制 B 反击链。
  const _fitted = fitBeatChainsToWindow([A, _withReaction ? B : []], startT, shotDur);
  return {
    a: _fitted[0],
    b: _fitted[1],
    hasFight, shotHasFight,
  };
}

/**
 * 动作连贯性检查 + 自动修复（**确定性，无全局副作用**）—— 第230轮（A2 第八块外提）。
 *
 * 职责边界：输入「动作串数组」与「检查器实例」，输出「可能被修复过的动作串数组 + 诊断行」。
 *   · 不读分镜、不读场景、不读镜头事件 —— 只处理动作层（已在脚本里做残留校验）。
 *   · `log` 默认 console ⇒ 生产行为不变；单测传录制器即可断言日志，无需读控制台。
 *
 * ★ 自动修复的**已知风险**（原文注释保留）：新插入的动作按类型给统一默认时长，
 *   与具体场景需求可能不符（如 stop 应更短）。这是既有设计选择，本次外提**不改行为**。
 *
 * @param {string[]} charA_actions A 角色动作串（可能被重建）
 * @param {string[]} charB_actions B 角色动作串（可能被重建）
 * @param {{check:Function, autoFix:Function}} checker CoherenceChecker 实例
 * @param {{warn:Function, info:Function}} [log] 日志出口，默认 console
 * @returns {{a:string[], b:string[], diagnostics:string[]}}
 */
export function runCoherencePipeline(charA_actions, charB_actions, checker, log = console) {
  // ====== 动作连贯性检查（动作分类决策框架 v1）======
  // 解析所有动作，检查连贯性，输出诊断信息
  // 检查项：低连贯性动作直接切换、一次性动作被打断、行走中未停直接执行动作、同时间点矛盾动作
  const _parseActionForCoherence = (actionStr, char) => {
    const m = actionStr.match(/^([\d.]+):\s*(\w+)/);
    if (!m) return null;
    return { time: parseFloat(m[1]), action: m[2], char };
  };
  const _allActionsForCoherence = [];
  for (const a of charA_actions) {
    const parsed = _parseActionForCoherence(a, 'A');
    if (parsed) _allActionsForCoherence.push(parsed);
  }
  for (const a of charB_actions) {
    const parsed = _parseActionForCoherence(a, 'B');
    if (parsed) _allActionsForCoherence.push(parsed);
  }
  // FIX-P1-11: 连贯性诊断收集器 — 将评分/问题/建议/修复记录到数组，最终写入宏语言注释
  const diagnostics = [];

  if (_allActionsForCoherence.length > 0) {
    const coherenceResult = checker.check(_allActionsForCoherence);
    if (coherenceResult.issues.length > 0) {
      diagnostics.push(`连贯性评分: ${coherenceResult.score}/100, 发现 ${coherenceResult.issues.length} 个问题`);
      log.warn(`[ActionCoherence] 连贯性评分: ${coherenceResult.score}/100, 发现 ${coherenceResult.issues.length} 个问题`);
      for (const issue of coherenceResult.issues) {
        diagnostics.push(`  [${issue.char}@${issue.time}s] ${issue.type}: ${issue.detail}`);
        log.warn(`  [${issue.char}@${issue.time}s] ${issue.type}: ${issue.detail}`);
      }
      for (const sug of coherenceResult.suggestions) {
        diagnostics.push(`  ↳ 建议: ${sug.suggestion}`);
        log.info(`  ↳ 建议: ${sug.suggestion}`);
      }

      // ====== P8: 连贯性自动修复 ======
      // 诊断后自动修复：插入过渡动作、调整时间，修复后重新验证
      log.info(`[ActionCoherence] 开始自动修复...`);

      // 1. 建立原始字符串映射表（用于修复后恢复参数）
      const originalMap = {};
      const _parseWithOriginal = (actionStr, char) => {
        const m = actionStr.match(/^([\d.]+):\s*(.+)$/);
        if (!m) return null;
        const time = parseFloat(m[1]);
        const actionPart = m[2];
        const actionName = actionPart.split(/\s/)[0];
        const key = `${char}_${time.toFixed(2)}_${actionName}`;
        originalMap[key] = actionStr;
        return { time, action: actionName, char, _original: actionStr };
      };

      const _allActionsForFix = [];
      for (const a of charA_actions) {
        const parsed = _parseWithOriginal(a, 'A');
        if (parsed) _allActionsForFix.push(parsed);
      }
      for (const a of charB_actions) {
        const parsed = _parseWithOriginal(a, 'B');
        if (parsed) _allActionsForFix.push(parsed);
      }

      // 2. 运行自动修复
      const fixResult = checker.autoFix(_allActionsForFix);

      // 3. 把修复后的动作转换回字符串
      const fixedA = [];
      const fixedB = [];
      for (const fa of fixResult.fixedActions) {
        const key = `${fa.char}_${fa.time.toFixed(2)}_${fa.action}`;
        let actionStr;
        if (originalMap[key]) {
          // 原有动作：更新时间前缀，保留参数
          const originalPart = originalMap[key].replace(/^[\d.]+:\s*/, '');
          actionStr = `${fa.time.toFixed(1)}: ${originalPart}`;
        } else {
          // FIX-P2-12: 自动插入的动作补全 intensity/duration 参数
          // 风险：默认参数可能不符合场景需要（如stop应该更短，face不需要dur）
          // 盲点：不同动作的合理默认时长不同，目前用统一值
          // 缓解：按动作类型设置差异化默认值，stop用0.3s，face用1.0s，其他一次性动作用2.0s
          if (fa.action === 'stop') {
            actionStr = `${fa.time.toFixed(1)}: stop dur=0.3 intensity=0.5`;
          } else if (fa.action === 'face') {
            actionStr = `${fa.time.toFixed(1)}: face target=${fa.char === 'A' ? 'B' : 'A'} dur=1.0 intensity=0.8`;
          } else if (fa.action === 'idle') {
            actionStr = `${fa.time.toFixed(1)}: idle`;
          } else if (fa.action === 'walk' || fa.action === 'run') {
            actionStr = `${fa.time.toFixed(1)}: ${fa.action} speed=${fa.action === 'run' ? 5 : 3} intensity=1.0`;
          } else {
            actionStr = `${fa.time.toFixed(1)}: ${fa.action} dur=2.0 intensity=1.0`;
          }
        }
        if (fa.char === 'A') {
          fixedA.push(actionStr);
        } else {
          fixedB.push(actionStr);
        }
      }

      // 4. 替换原动作
      charA_actions = fixedA;
      charB_actions = fixedB;

      // 5. 输出修复日志
      diagnostics.push(`自动修复完成: ${fixResult.fixes.length} 处修复，评分 ${fixResult.beforeScore}→${fixResult.afterScore}`);
      log.info(`[ActionCoherence] 自动修复完成: ${fixResult.fixes.length} 处修复，评分 ${fixResult.beforeScore}→${fixResult.afterScore}`);
      for (const fix of fixResult.fixes) {
        diagnostics.push(`  [${fix.char}] ${fix.type}: ${fix.detail}`);
        log.info(`  [${fix.char}] ${fix.type}: ${fix.detail}`);
      }
    }
  }
  return { a: charA_actions, b: charB_actions, diagnostics };
}

/**
 * 动作终检回压（**纯函数 · 第94轮 W3-D**）。
 *
 * 病灶（E8 实证）：`runCoherencePipeline` 的自动修复会推迟/插入动作（统一 `dur=2.0` 等），
 * 修复不看镜头窗口 ⇒ 终产物出现 `1.8: hit dur=2.0`（尾 3.8s > 3s 镜尾）。
 *
 * 做法：对每条动作行按其所在镜窗（shotTimes）分组，把**越窗的非移动动作**交给
 * `window-fit.clampEventsToWindow`（①压缩 dur 至窗内剩余、下限 自然×0.7；②仍越前移 t；
 * 镜太短装不下 ⇒ 不动，留待判据/上层暴露）。walk/run 移动类跨切点合法，豁免。
 * 无越窗 ⇒ 返回原数组内容不变、notes 为空（逐字节零回归）。
 *
 * @param {string[]} charA_actions A 动作行
 * @param {string[]} charB_actions B 动作行
 * @param {Array<{start:number,end:number}>} shotTimes 镜头时间窗
 * @param {Array<{start:number,end:number,dur:number}>} [sliceChecks=null]
 *   ★ 第96轮 W2-C：切片片长核对清单（分镜行带 `（持续N秒，覆盖i/k）` 时登记）。
 *   被回压改动且终值 ≠ 显式片长（±0.05）⇒ notes 增记「切片片长被回压：N 处」。
 *   缺省/空 ⇒ 不产生新 note（零回归）。
 * @returns {{a:string[], b:string[], notes:string[]}}
 */
export function clampActionsToShotWindows(charA_actions, charB_actions, shotTimes, sliceChecks = null) {
  const notes = [];
  const shots = Array.isArray(shotTimes) ? shotTimes : [];
  if (shots.length === 0) return { a: charA_actions, b: charB_actions, notes };
  const _parse = (line) => {
    const m = String(line).match(/^([\d.]+):\s*(.+)$/);
    if (!m) return null;
    const t = parseFloat(m[1]);
    const body = m[2];
    const type = body.split(/\s+/)[0];
    if (/^(walk|run|fly|leap_fwd|leap_back|slide)\b/.test(type)) return null;   // 移动类豁免
    // WP33：预设武器进攻（weapon=held，固定+二次修正）与武器防守（weapon=incoming，固定/移动）时长服从模块自然时长合同，
    // 跨切点合法（同 walk/run 豁免），不被切片/镜窗回压压短或拉负起点；通用 `attack` 等非武器卡仍走原窗口回压。
    const _wm = getActionMeta(type) || {};
    if (_wm.weapon === 'held' || _wm.weapon === 'incoming') return null;
    const dm = body.match(/\bdur=([\d.]+)/);
    const nat = actionNaturalCost(type);
    return {
      t,
      dur: dm ? parseFloat(dm[1]) : 0.3,                       // pose 类摆位成本 0.3（与拟合器同口径）
      minDur: (nat != null) ? Math.max(0.4, nat * 0.7) : 0.4,
      hasDurSlot: !!dm,
    };
  };
  const outA = charA_actions.slice();
  const outB = charB_actions.slice();
  const items = [];
  outA.forEach((line, idx) => { const p = _parse(line); if (p) items.push({ which: 'a', idx, line, ...p }); });
  outB.forEach((line, idx) => { const p = _parse(line); if (p) items.push({ which: 'b', idx, line, ...p }); });
  let clamped = 0;
  // ★ 第96轮 W2-C：切片片长被回压计数（仅切片行判定）
  let sliceClamped = 0;
  for (const shot of shots) {
    // ★ 第94轮：按**角色分别**夹（间隙下限 0.2s 只对同链有意义，A/B 混夹会互相误当"前一事件"）
    for (const which of ['a', 'b']) {
      const inWin = items.filter(it => it.which === which && it.t >= shot.start - 1e-6 && it.t < shot.end);
      if (inWin.length === 0) continue;
      const fitted = clampEventsToWindow(
        inWin.map(it => ({ t: it.t, dur: it.dur, kind: 'act', minDur: it.minDur })),
        shot.start, shot.end);
      fitted.forEach((f, i) => {
        const it = inWin[i];
        if (!f.changed) return;
        clamped++;
        // ★ 第96轮 W2-C：切片片长核对——该行属切片镜、带显式 dur 槽、终值与分镜所给片长不符 ⇒ 计数
        // ★ 第97轮 W2：核对范围放开到**全链**（删 `it.which === 'a'`），并加「该行**初值**片长
        //   ≈ 该镜声明的切片片长（±0.05）」这道门——sliceChecks 只按镜窗登记，未记角色/动作，
        //   同窗里 B 链的固定反应行（如末片 bow dur=3.0）也会命中同一窗；用初值比对区分：
        //   切片行初值=d_i（本地编舞或 LLM 照抄），反应行初值=3.0≠1.25 ⇒ 不误计。
        if (Array.isArray(sliceChecks) && it.hasDurSlot && f.dur != null) {
          const exp = sliceChecks.find(sc =>
            sc.start === shot.start && sc.end === shot.end
            && Math.abs(it.dur - sc.dur) <= 0.05);
          if (exp && Math.abs(f.dur - exp.dur) > 0.05) sliceClamped++;
        }
        let newLine = it.line.replace(/^[\d.]+:/, `${f.t.toFixed(1)}:`);
        if (it.hasDurSlot && f.dur != null) newLine = newLine.replace(/\bdur=([\d.]+)/, `dur=${f.dur}`);
        it.line = newLine;
        (it.which === 'a' ? outA : outB)[it.idx] = newLine;
      });
    }
  }
  if (clamped > 0) notes.push(`动作窗口回压：${clamped} 处越窗动作已压回所在镜头窗内`);
  if (sliceClamped > 0) notes.push(`切片片长被回压：${sliceClamped} 处`);
  return { a: outA, b: outB, notes };
}

/**
 * 宏文本合成（**纯函数**）—— 第230轮（A2 第九块外提）。
 *
 * 这是所有上游节点的**汇聚点**：场景行 / A 动作 / B 动作 / 镜头事件 / 字幕 / 连贯性诊断
 * 在此被拼成宏文本。外提后「上游数据有没有真的进入产物」变成一次纯函数断言。
 *
 * ★ 保留的既有设定（本次**不改**，改动会改产物）：
 *   · 角色皮肤与站位硬编码为 hero(-4,15,0) / guard(4,15,0)；
 *   · 镜头段固定以 fade_in 起、fade_out 收；
 *   · 字幕行格式为 `时间: 说话人, 文本, 3`（第三段是既有硬编码时长）。
 *
 * @param {object} p
 * @param {string[]} p.sceneLines [场景] 段首行之后的参数行（type=/time=/fog=/…）
 * @param {string[]} p.charA_actions A 角色动作串（已含时间前缀）
 * @param {string[]} p.charB_actions B 角色动作串
 * @param {string[]} p.camera_events 镜头事件串
 * @param {{time:number, speaker:string, text:string}[]} p.subtitles 字幕
 * @param {string[]} p.coherenceDiagnostics 诊断行（写入尾部 # 注释）
 * @param {number} p.endTime 时间轴终点（写 fade_out）
 * @returns {string} 宏文本
 */
export function composeMacroText({
  sceneLines, charA_actions, charB_actions, camera_events,
  subtitles, coherenceDiagnostics, shotCritiqueDiagnostics, endTime,
}) {
  // 构建宏语言
  const macro = [
    '[场景]',
    ...sceneLines,
    '',
    '[人物A]',
    `skin=hero pos=${SCENE_SPAWN.A.join(',')}`,   // 第87轮单源化（原字面量 -4,15,0）
    ...charA_actions,
    '',
    '[人物B]',
    `skin=guard pos=${SCENE_SPAWN.B.join(',')}`,  // 第87轮单源化（原字面量 4,15,0）
    ...charB_actions,
    '',
    '[镜头]',
    '0.0: fade_in dur=1.0',
    ...camera_events,
    `${endTime.toFixed(1)}: fade_out dur=1.5`,
  ];

  if (subtitles.length > 0) {
    macro.push('', '[字幕]');
    for (const sub of subtitles) {
      const speaker = sub.speaker || '旁白';
      // ★ 第94轮 W3-E：字幕行由逗号格式（`${time}: ${speaker}, ${text}, 3`）改为
      //   macro-system.parseSubtitleLine 已支持的**格式 1**（引号 + dur）：
      //   ① 第三段旧硬编码 3 改为台词成本 speechSeconds（语速口径单一真源）；
      //   ② 含中文逗号台词不再被下游格式 2 的裸切扯开（E3 病灶：整条字幕丢失）。
      const dur = (sub.duration != null) ? sub.duration : speechSeconds(sub.text);
      macro.push(`${sub.time.toFixed(1)}: ${speaker} "${sub.text}" dur=${dur}`);
    }
  }

  // FIX-P1-11: 连贯性诊断写入宏语言注释，用户可见（不再仅输出到控制台）
  if (coherenceDiagnostics.length > 0) {
    macro.push('', '# === 动作连贯性诊断 ===');
    for (const d of coherenceDiagnostics) {
      macro.push(`# ${d}`);
    }
  }

  // ★ 第81轮 D3.2：镜头质检写入宏尾部注释（与连贯性诊断同款先例）。
  //   只报问题不报合格；零问题 ⇒ 本块不存在 ⇒ 产物与改前逐字节相同。
  if (shotCritiqueDiagnostics && shotCritiqueDiagnostics.length > 0) {
    macro.push('', '# === 镜头质检 ===');
    for (const d of shotCritiqueDiagnostics) {
      macro.push(`# ${d}`);
    }
  }

  return macro.join('\n');
}

/**
 * 轨道数据后处理链（**确定性，无全局副作用**）—— 第230轮（A2 第十块外提）。
 *
 * 顺序**不可重排**（每一步都依赖上一步的产物）：
 *   ① 局部去重（同角色、同动作、时间差 < 0.5s 视为重复）
 *   ② 粒度增强（填补空白 / 加微动作 / 保证双角色持续互动）—— 会**新增**动作
 *   ③ 全局去重（增强可能再次引入重复）
 *   ④ 镜头事件净化（钳制负值 / 解重叠，避免镜头抖动瞬移）
 *   ⑤ 镜头多机位标注（给镜头事件加机位分配提示）
 *
 * ★ ①与③的区别：①是同名函数的内联副本（只在「增强前」跑一次），③是模块级 `_dedupActions`
 *   （可能有不同判据）。两者**不是重复实现**，合并会改变产物 —— 保留原样。
 *
 * @param {{charA_actions:string[], charB_actions:string[], camera_events:string[], endTime:number}} p
 * @returns {{a:string[], b:string[], camera:string[]}}
 */
export function postProcessTrackData({ charA_actions, charB_actions, camera_events, endTime, suppressDefault = null }) {
  // 原实现的 `currentTime` 在循环结束时等于**最后一个镜头的 endT**，此处以 endTime 显式传入
  // === 去重：移除时间过近的重复动作 ===
  const _dedupActionsLocal = (actions) => {
    const result = [];
    for (const act of actions) {
      const timeMatch = act.match(/^(\d+\.?\d*)/);
      const actType = act.replace(/^\d+\.?\d*:\s*/, '').split(' ')[0];
      if (!timeMatch) { result.push(act); continue; }
      const t = parseFloat(timeMatch[1]);
      const isDuplicate = result.some(prev => {
        const prevTime = prev.match(/^(\d+\.?\d*)/);
        const prevType = prev.replace(/^\d+\.?\d*:\s*/, '').split(' ')[0];
        if (!(prevTime && Math.abs(parseFloat(prevTime[1]) - t) < 0.5 && prevType === actType)) return false;
        // ★ 第96轮：切片连续性豁免（与 _dedupActions 同口径）——起点不早于前片终点的同型动作是续片。
        const dm = prev.match(/\bdur\s*=\s*([\d.]+)/);
        if (dm && t >= parseFloat(prevTime[1]) + parseFloat(dm[1]) - 0.15) return false;
        return true;
      });
      if (!isDuplicate) result.push(act);
    }
    return result;
  };
  charA_actions = _dedupActionsLocal(charA_actions);
  charB_actions = _dedupActionsLocal(charB_actions);
  // === 动作粒度增强：填补空白、添加微动作、确保双角色持续互动 ===
  if (!suppressDefault || !suppressDefault.has('A')) charA_actions = _enhanceActionGranularity(charA_actions, 'A', endTime);
  if (!suppressDefault || !suppressDefault.has('B')) charB_actions = _enhanceActionGranularity(charB_actions, 'B', endTime);

  // === 去重：粒度增强后再次去重 ===
  charA_actions = _dedupActions(charA_actions);
  charB_actions = _dedupActions(charB_actions);

  // === 镜头事件净化：钳制负值/重叠，避免镜头抖动瞬移 ===
  camera_events = _sanitizeCameraEvents(camera_events);

  // === 镜头多机位标注：为镜头事件添加机位分配提示 ===
  camera_events = _annotateCameraTracks(camera_events);

  return { a: charA_actions, b: charB_actions, camera: camera_events };
}

/**
 * 场景检测 → [场景] 段参数行（**纯函数**）—— 第230轮（A2 第十一块外提）。
 *
 * 输出顺序固定：type → time → fog → particles → weather（未检测到则跳过）。
 * ★ 顺序不可重排：宏文本逐字节一致依赖于该顺序。
 *
 * @param {string} storyboard 分镜原文（注意：是**原文**，不是净化后的文本 —— 与原实现一致）
 * @returns {string[]} 形如 ['type=forest','time=night','fog=0.3']
 */
export function buildSceneLines(storyboard) {
  // === 场景类型与参数自动检测（提问→参考→回答：场景配置真实落地） ===
  const sceneType = _detectSceneType(storyboard);
  const sceneParams = _detectSceneParams(storyboard);

  // 组合场景配置行，包含 time/fog/particles/weather（若检测到）
  const sceneLines = [`type=${sceneType}`];
  if (sceneParams.time) sceneLines.push(`time=${sceneParams.time}`);
  if (sceneParams.fog) sceneLines.push(`fog=${sceneParams.fog}`);
  if (sceneParams.particles) sceneLines.push(`particles=${sceneParams.particles}`);
  if (sceneParams.weather) sceneLines.push(`weather=${sceneParams.weather}`);
  return sceneLines;
}

/**
 * 镜头运动推断（**确定性**）—— 第230轮（A2 第十二块外提）。
 *
 * 两条互斥路径：
 *   · orbitInfo 存在 ⇒ 单个 `orbit` 事件（环绕轨迹，半径/高度/角度来自分镜文本）；
 *   · 否则 ⇒ 交给 `_inferCinematicCamera`（按景别/视角/距离/是否交战/轨迹词推断）。
 *
 * ★ 位姿基线：`camY = 17 + distance·sin(angle)`、`camDist = distance·cos(angle)`。
 *   17 是地面高度基准（与人物 pos 的 y=15 相差 2）；**这是既有设定，勿随手参数化**。
 *
 * @param {object} p
 * @param {string} p.shotType 景别（如 'wide'/'远景'，由 parseShotLine 原样带出）
 * @param {number} p.angle 视角度数（负数=俯视，正数=仰视）
 * @param {number} p.distance 机位距离（旧格式「距离N」，默认 12）
 * @param {{radius:number,height:number,degrees:number}|null} p.orbitInfo
 * @param {number} p.startT 镜头起始时间
 * @param {number} p.shotDur 镜头时长
 * @param {boolean} p.hasFight 是否**曾**进入交战（跨镜头累积）
 * @param {string} p.trajectory 轨迹词（如「降镜」「拉镜」，来自分镜行 → 之后）
 * @param {string|null} p.anchor ★ 第33轮·工单F：分镜描述文本命中的锚点 id（matchAnchorFromText(desc)）
 * @returns {string[]} 镜头事件串（形如 `0.5: cut shot=wide ...`）
 */
export function planCameraEvents({ shotType, angle, distance, explicit, orbitInfo, elevRad, startT, shotDur, hasFight, trajectory, lens, support, relation, anchor = null, anchorExplicit = false, orbitGeo, subjectHint = null }) {
  const out = [];
  // === 镜头运动推断（增强版：基于镜头类型和场景上下文） ===
  const angleRad = angle * Math.PI / 180;
  const camY = 17 + distance * Math.sin(angleRad);
  const camDist = distance * Math.cos(angleRad);

  // ★ r252·问题3：自由文本解析出的 lens/support/relation（冻结表命中才有值）拼成维度后缀，
  //   挂到本镜头主事件行；未命中为空串，不臆造默认。
  const dimSuffix = [
    lens ? ` lens=${lens}` : '',
    support ? ` support=${support}` : '',
    relation ? ` relation=${relation}` : '',
  ].join('');

  // ★ r252·问题3：view/elev/dist 后缀在 planCameraEvents 统一计算，使 orbit 分支
  //   （orbitInfo / 自由文本「环绕半径N」）与 _inferCinematicCamera 静态分支携带一致的
  //   view=high/low、elev= 弧度、显式 dist=，不再因走 orbit 而丢俯仰/距离。
  const viewSuffix = (typeof angle === 'number' && angle < 0) ? ' view=high'
    : (typeof angle === 'number' && angle > 0) ? ' view=low' : '';
  const elevSuffix = (typeof elevRad === 'number' && Number.isFinite(elevRad))
    ? ` elev=${elevRad.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}` : '';
  const distSuffix = explicit ? ` dist=${(+distance).toFixed(1).replace(/\.0$/, '')}` : '';
  const staticSuffix = viewSuffix + elevSuffix + distSuffix;

  if (orbitInfo) {
    out.push(`${startT}: orbit center=0,17,0 radius=${orbitInfo.radius} height=${orbitInfo.height} dur=${shotDur} angle=0${staticSuffix}${dimSuffix}`);
  } else if (orbitGeo && typeof orbitGeo.radius === 'number') {
    // ★ r252·问题3：自由文本「环绕半径N」给出半径但无「环绕轨迹：圆形」整段标记时，
    //   仍落成 orbit 事件；height/startAngle 未给则回落（height=camY、angle=0）。
    //   ★ 第93轮：orbit 起始角落笔用短名 angle=（解析器 :326 只认 angle=；写长名
    //   startAngle= 会被静默丢弃——P-cli-doc-io B3 钉死的规则，:403 attachTo 同族）。
    const geoH = typeof orbitGeo.height === 'number' ? orbitGeo.height : Math.round(camY);
    const geoSA = typeof orbitGeo.startAngle === 'number' ? orbitGeo.startAngle : 0;
    out.push(`${startT}: orbit center=0,17,0 radius=${orbitGeo.radius} height=${geoH} dur=${shotDur} angle=${geoSA}${staticSuffix}${dimSuffix}`);
  } else {
    // 根据镜头类型和场景推断更专业的镜头运动
    const camMove = _inferCinematicCamera(shotType, angle, distance, explicit, camY, camDist, startT, shotDur, hasFight, trajectory, elevRad, dimSuffix, anchor, anchorExplicit, subjectHint);
    out.push(...camMove);
  }
  return out;
}

/**
 * 分类预判诊断（**只输出诊断，不改变产物**）—— 第230轮（A2 第十三块外提）。
 *
 * ★ 实测结论（第230轮）：`ActionSelector.classifier.classify()` 的结果在本路径里
 *   **只被这两条诊断消费**，从不参与任何分支决策 ⇒ 对宏文本产物**零影响**。
 *   因此这里保持「只记日志」的现状，不擅自让它影响编排 —— 那属于新的产品决策，不是重构。
 *
 * 触发条件（两条互斥）：
 *   · 分类为 combat 且置信度 > 0.6、但实际没走到交战链 ⇒ info（可能是关键词漏配）
 *   · 分类非 combat 且置信度 > 0.6、但实际走到了交战链 ⇒ warn（可能是误判）
 *
 * @param {{desc:string, category:string, confidence:number, shotHasFight:boolean}} p
 * @param {{info:Function, warn:Function}} [log] 日志出口，默认 console
 */
export function reportClassificationMismatch({ desc, category, confidence, shotHasFight }, log = console) {
  if (category === 'combat' && !shotHasFight && confidence > 0.6) {
    log.info(`[ActionClassifier] 镜头分类为 combat(置信度${confidence.toFixed(2)})，但未匹配到战斗动作，描述: "${desc.substring(0, 30)}..."`);
  }
  if (category !== 'combat' && shotHasFight && confidence > 0.6) {
    log.warn(`[ActionClassifier] 镜头分类为 ${category}(置信度${confidence.toFixed(2)})，但匹配到了战斗动作，可能是误判。描述: "${desc.substring(0, 30)}..."`);
  }
}

// ★ 第79轮 D1（工单-第79轮 §2 D1）：第二张表（storyboardToMacro 的 else 回退分支，
//   「宏未写 [镜头] 区块时按人物动作生成镜头」）进入计数。本步骤只取证，不改逻辑：
//   calls = storyboardToMacro 被调用次数；entered = 走过第二张表的次数；
//   lastEntered = 最近一次调用是否进入第二张表（供逐段断言）。
export const fallbackShotTableStats = { calls: 0, entered: 0, lastEntered: false };

/**
 * 第96轮修复：分镜显式「持续N秒 / 用力地·轻轻地」覆盖规划器默认 dur/intensity。
 * 社交与战斗规划器共用（此前内联在社交分支，战斗段静默忽略显式时长）。
 * 作用于**首个实质动作行**（排除 face/stop/idle/walk/run），只改显式给出的维度。
 * 就地改写并返回 lines；无显式值时不触碰任何字节。
 */
function _applyExplicitActionOverride(lines, actionDuration, actionIntensity) {
  if (!Array.isArray(lines) || lines.length === 0) return lines;
  if (actionDuration == null && actionIntensity == null) return lines;
  const ti = lines.findIndex(l =>
    !/:\s*(face|stop|idle|walk|run)\b/.test(l) && /\w+\s+(dur|intensity|path|variant)\s*=/.test(l));
  const ai = ti >= 0 ? ti : lines.findIndex(l => !/:\s*face\b/.test(l));
  if (ai < 0) return lines;
  let line = lines[ai];
  if (actionDuration != null) {
    line = /dur\s*=/.test(line)
      ? line.replace(/dur\s*=\s*[\d.]+/, `dur=${actionDuration}`)
      : `${line} dur=${actionDuration}`;
  }
  if (actionIntensity != null) {
    line = /intensity\s*=/.test(line)
      ? line.replace(/intensity\s*=\s*[\d.]+/, `intensity=${actionIntensity}`)
      : `${line} intensity=${actionIntensity}`;
  }
  lines[ai] = line;
  return lines;
}

// ============================================================
// WP18-5-8：结构化动作清单（1→2 产出的 `动作（A挥手、B点头）`）→ 2→3 直接消费
// ------------------------------------------------------------
// 旧 2→3 把分镜里的动作清单当普通中文desc，交给 planSocialBeats/planCombatBeats 关键词阶梯重猜：
//   结构化的「B指向」被方案 `desc.includes('指向')` 重猜成 A、丢失次数与镜窗；
//   同一条信息在 1→2 已精确编码，2→3 又猜一遍 ⇒ 有损桥接。
// 现在：能解析出结构化清单的镜头，**只按清单生成动作行**，不再触发关键词阶梯/自动反应；
// 解析不出的自由文本分镜照旧走原规划器（零回归锚）。
// ============================================================
export function resolveActionIdByCn(cn) {
  // WP21-API-1：与 API macro-ir 归一共享同一套 node-registry 派生别名表（action-grounding.mjs）。
  return resolveActionIdByText(cn);
}

/**
 * 从分镜 desc 解析结构化动作清单：`指向（B指向）` / `挥手（A挥手）（持续…）` / `注视（A注视>B）`。
 * 返回 { cues:[{actor,actionId,cn,target}], raw } 或 null（自由文本分镜）。
 */
export function parseStructuredActionCues(desc) {
  const text = String(desc || '');
  const re = /[（(]([^（）()]*)[）)]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const inner = m[1];
    if (!/^[AB]/.test(inner) && !inner.includes('、')) continue;
    const parts = inner.split('、').map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    const cues = [];
    let allOk = true;
    for (const p of parts) {
      // WP31-S1：移动防守/移动动作可带 `{path=x,y,z;x,y,z}` 后缀（1→2 结构化清单写出，2→3 读回）
      const pm = p.match(/\{path=([^}]+)\}$/);
      const pathStr = pm ? pm[1].trim() : null;
      const body = pm ? p.slice(0, pm.index) : p;
      const tm = body.match(/^([AB])([^>→、{]+?)(?:[>→]([AB]))?$/);
      if (!tm) { allOk = false; break; }
      const actionId = resolveActionIdByCn(tm[2]);
      if (!actionId) { allOk = false; break; }
      const cue = { actor: tm[1], actionId, cn: tm[2], target: tm[3] || null };
      if (pathStr) {
        const segs = pathStr.split(';').map((s) => s.trim().split(',').map(Number));
        if (segs.length >= 2 && segs.every((a) => a.length >= 3 && a.every(Number.isFinite))) cue.path = pathStr.replace(/\s+/g, '');
      }
      cues.push(cue);
    }
    if (allOk) return { cues, raw: m[0] };
  }
  // WP28：兼容旧式无括号紧凑串（如自由文本分镜 desc `A拔剑B，A踏步刺B，B剑格挡A`）。
  // 防误伤门槛：每段都必须解出合法 actionId，且至少含一对明确 W10 攻/守动作，否则仍视为散文分镜。
  {
    const tail = text.includes('|') ? text.split('|').slice(1).join('|') : text;
    const segs = tail.split(/[，,、；;。]/).map((s) => s.split('|').pop().replace(/[（(][^）)]*[）)]/g, '').replace(/〔[^〕]*〕/g, '').trim()).filter(Boolean);
    if (segs.length >= 2) {
      const cues = [];
      let allOk = true;
      for (const seg of segs) {
        let tm = seg.match(/^([AB])([^>→]{1,12}?)[>→]([AB])$/);
        if (!tm) tm = seg.match(/^([AB])([^AB]{1,10}?)(?:向|朝)?([AB])$/);
        if (!tm) { allOk = false; break; }
        const actionId = resolveActionIdByCn(tm[2].trim());
        if (!actionId) { allOk = false; break; }
        cues.push({ actor: tm[1], actionId, cn: tm[2].trim(), target: tm[3] });
      }
      const hasAtk = cues.some((c) => isEngagementActionEligible(c.actionId, 'attack'));
      const hasDef = cues.some((c) => isEngagementActionEligible(c.actionId, 'defense'));
      if (allOk && hasAtk && hasDef) return { cues, raw: tail };
    }
  }
  return null;
}

/**
 * 结构化清单 → 宏动作行（A/B 两轨）。原则：
 *   · 归属只认清单里的 A/B 前缀与 `>目标`，不再按关键词猜；
 *   · 每个 cue 一条，次数 = 清单 token 数（不再由关键词阶梯去重/追加）；
 *   · 时长：优先显式 actionDuration（`持续N秒`），否则用 actionNaturalCost 地板与默认表；
 *   · 不凭空补对侧反应（反应只来自清单本身）。
 */
export function planStructuredActionCues(cues, opts = {}) {
  const { startT = 0, shotDur = null, desc = '', actionDuration = null, actionIntensity = null, coverageSliceDuration = null } = opts;
  const a = [], b = [];
  const isLeave = /告别|离去|离开|回家|转身离开|道别|远走/.test(desc);
  const isEnter = /走近|走来|走入|从远处|登场|入场/.test(desc);
  const COMBAT = new Set(COMBAT_BEAT_IDS);
  let hasFight = false;
  const cursor = { A: startT + 0.2, B: startT + 0.2 };
  // WP21-W10-4：同一镜内成对出现的 W10 攻/防动作，以攻击方接触帧为锚点对齐防守接触帧
  // （只调防守动作起点，不改动作时长、不新建运动引擎；接触帧真值走 combat-interaction.contactTime）。
  const plannedCombat = { A: null, B: null };
  cues.forEach((cue) => {
    const id = cue.actionId;
    const actor = cue.actor;
    const other = actor === 'A' ? 'B' : 'A';
    const target = cue.target || null;
    if (id === 'idle') return;
    const out = actor === 'A' ? a : b;
    const meta = getActionMeta(id) || {};
    const isEngAtk = isEngagementActionEligible(id, 'attack', { meta });
    const isEngDef = isEngagementActionEligible(id, 'defense', { meta });
    const isEngW10 = isEngAtk || isEngDef;
    const durDefault = (() => {
      // WP33：区分“用户显式 持续N秒”与“analyzer 覆盖切片派生时长（持续N秒，覆盖i/k）”。
      // 切片时长是把镜头窗等分后写给分镜渲染的标注，不是用户要求压短武器招式自然时长，W10 卡不得被它压短。
      const isSliceDerived = coverageSliceDuration != null && actionDuration === coverageSliceDuration;
      if (actionDuration != null && !(isEngW10 && isSliceDerived)) return actionDuration;
      // WP33：武器攻守动作自然时长优先用 action-registry 模块 clip 真源（与 addNode/W10 durationOf 同源），
      // 其次移动防守合同表 baseDuration（dodge_weapon 无 clip 时取 1.0），避免落入 2.0 默认或 registry 旧 5s 字段。
      if (isEngW10 || isMovableDefense(id)) {
        const clip = Number(getActionClipDuration(id));
        if (Number.isFinite(clip) && clip > 0) return clip;
        const dmBase = Number(defenseMobilityOf(id)?.baseDuration);
        if (Number.isFinite(dmBase) && dmBase > 0) return dmBase;
      }
      const base = actionNaturalCost(id);
      if (typeof base === 'number' && base > 0) return base;
      if (id === 'point') return 2.5;
      if (id === 'nod') return 1.5;
      if (id === 'shake_head') return 2.0;
      if (id === 'sit') return 2.5;
      return 2.0;
    })();
    const intensity = actionIntensity != null
      ? actionIntensity
      : (COMBAT.has(id) ? 0.9 : (actor === 'A' && !target ? 0.8 : 0.7));
    if (COMBAT.has(id)) hasFight = true;
    if (id === 'walk' || id === 'run') {
      let path;
      if (isLeave) path = actor === 'A' ? '-1,15,0;-6,15,0' : '1,15,0;6,15,0';
      else if (isEnter) path = actor === 'A' ? '-4,15,0;-1,15,0' : '4,15,0;1,15,0';
      else path = actor === 'A' ? '-4,15,0;-1,15,0' : '4,15,0;1,15,0';
      out.push(`${cursor[actor].toFixed(1)}: ${id} path=${path} speed=${id === 'run' ? 5 : 2}`);
      cursor[actor] += Math.min(2.5, shotDur != null ? Math.max(0.5, shotDur * 0.6) : 2.5);
      return;
    }
    let t = Math.max(startT + 0.1, cursor[actor]);
    if (id === 'face' || id === 'look_at') {
      const tg = target || other;
      out.push(`${t.toFixed(1)}: ${id} target=${tg}`);
      cursor[actor] += 0.25;
      return;
    }
    // WP33：W10 武器攻守时长由模块自然时长决定，不被分镜剩余时间窗压短（时长合同不可在出口静默截断）。
    const dur = isEngW10
      ? durDefault
      : Math.max(0.3, Math.min(durDefault, shotDur != null ? Math.max(0.5, shotDur - (t - startT)) : durDefault));
    let finalT = t;
    let finalDur = dur;
    const isAtkW10 = isEngAtk;
    const isDefW10 = isEngDef;
    if (isDefW10) {
      const atk = plannedCombat[other];
      if (atk && atk.target === actor) {
        const atkContact = contactTime({ time: atk.t, duration: atk.dur, type: atk.type }, getActionMeta(atk.type) || {});
        const defPhaseOffset = contactTime({ time: 0, duration: finalDur, type: id }, meta);
        const alignedT = Math.max(0, atkContact - defPhaseOffset);
        finalT = alignedT;
        // 保持整数/一位小数输出精度：四舍五入到 0.1s，后续关系推导仍按接触帧容忍校验
        const roundedT = Math.round(finalT * 10) / 10;
        finalT = roundedT;
      }
    }
    // WP33：W10 武器攻/守 cue 显式写 target（dodge/backstep 等 needsTarget=false 的移动防守也保留互指 target，供关系反推与对手寻址）。
    const cueTarget = target || other;
    const targetPart = (cueTarget && (meta.needsTarget || isEngW10)) ? ` target=${cueTarget}` : '';
    // WP31-S1：cue 自带 path（来自 1→2 结构化清单）时原样写入宏行；缺失的移动防守 path 由出口
    //   applyCombatExitPostProcess 的 completeDefensePathsInMacroText 按站位确定性补齐。
    const pathPart = cue.path ? ` path=${cue.path}` : '';
    out.push(`${finalT.toFixed(1)}: ${id} dur=${finalDur.toFixed(1)} intensity=${intensity.toFixed(1)}${targetPart}${pathPart}`);
    if (isAtkW10) plannedCombat[actor] = { t: finalT, dur: finalDur, type: id, target: cueTarget };
    cursor[actor] = finalT + Math.min(finalDur, shotDur != null ? Math.max(0.3, shotDur * 0.5) : finalDur) + 0.25;
  });
  return { a, b, hasFight };
}

export function storyboardToMacro(storyboard) {
  // ★ 第79轮 D1：逐次取证打点（见 fallbackShotTableStats 注释）。
  fallbackShotTableStats.calls += 1;
  fallbackShotTableStats.lastEntered = false;
  // FIX-P2-13: 输入类型检查，防止传入对象时报 storyboard.trim is not a function
  if (storyboard === null || storyboard === undefined) return '';
  if (typeof storyboard === 'object') {
    // 如果传入的是结构化对象，尝试提取input字段或转为JSON字符串
    if (storyboard.input) storyboard = storyboard.input;
    else if (storyboard.text) storyboard = storyboard.text;
    else {
      console.warn('[storyboardToMacro] 收到对象类型输入，已尝试JSON序列化');
      storyboard = JSON.stringify(storyboard);
    }
  }
  if (typeof storyboard !== 'string' || !storyboard.trim()) return '';

  // FIX-P0-7: 结构化分镜格式快速路径 — 检测到 [场景]+[人物A] 块时直接转换，不走关键词推断
  const structured = _parseStructuredStoryboard(storyboard);
  if (structured) {
    return _structuredStoryboardToMacro(storyboard);
  }

  // [REFACTOR-GROUNDED] 统一接地过滤：调用公共函数filterUnachievableElements，替代原内联UNACHIEVABLE_TERMS(22词)+GROUNDED_REPLACEMENTS(9替换)实现
  storyboard = filterUnachievableElements(storyboard);

  const lines = storyboard.split('\n').filter(l => l.trim());
  let subtitles = [];
  // ★ 第94轮 W3-E：字幕行先收集、镜头循环收完 shotTimes 后再解析（两遍）——
  //   手工分镜常把字幕段写在镜头段之前，旧「边循环边解析」会拿不到（镜头K）括注对应的镜窗。
  const pendingSubLines = [];
  let charA_actions = [];
  let charB_actions = [];
  let camera_events = [];
  let currentTime = 0;
  let hasFight = false;
  let charA_walked = false;  // 防止重复入场
  let charB_walked = false;
  let usedStructuredCues = false;
  let structuredSawB = false;
  // ★ 第87轮：人物位置追踪（保守口径）。初始=SCENE_SPAWN 单源；
  //   任一镜新增动作行含位移痕迹 ⇒ 该人物位置永久未知 ⇒ 后续 OTS_CLOSE 不走位。
  const charPos = { A: SCENE_SPAWN.A.slice(), B: SCENE_SPAWN.B.slice() };
  const posKnown = { A: true, B: true };
  const shotTimes = []; // 记录每个镜头的时间段，用于字幕分配
  // ★ 第96轮 W2-C：切片片长核对清单（镜窗 + 该行显式片长），供终检回压记「切片片长被回压」note。
  const sliceChecks = [];

  // 动作分类决策框架 v1 — 基于5大分类的三级决策
  // ★ 第230轮：此处原有 `const actionContext = new ActionContext()` 与 `storyboardDesc`（逐行正则收集描述），
  //   实测**全函数零消费**（只声明不读）⇒ 已删。二者都不是 A2 外提的产物，是此前的死代码。
  const actionSelector = new ActionSelector();
  const coherenceChecker = new CoherenceChecker();

  // 角色位置：A在左侧(-4)，B在右侧(4)，间距8格
  // 行走后停在 -1 和 1，间距2格（攻击距离）

  // ★ 第81轮 D3：质检记录容器 + 对话场景判定。dialogue 口径：字幕里出现 ≥2 个
  //   非旁白说话者（两人对白才构成对话场景；旁白不算）。本模块不猜景别、不猜对话。
  const shotCriticRecords = [];
  const _criticSpeakers = new Set();
  const _isDialogue = () => {
    for (const s of subtitles) {
      if (s && s.speaker && s.speaker !== '旁白') _criticSpeakers.add(s.speaker);
    }
    return _criticSpeakers.size >= 2;
  };

  for (const line of lines) {
    // ★ 第227轮（A2 第二块外提）：字幕行解析改为调用纯函数 parseSubtitleLine（显式传入 shotTimes）。
    //   原为此处内联的双分支（有引号/无引号）+ 时间分摊（约 42 行）；外提后可独立单测，行为不变。
    if (line.startsWith('字幕')) {
      pendingSubLines.push(line);
      continue;
    }

    // ★ 第227轮（A2 第一块外提）：分镜行解析改为调用纯函数 parseShotLine。
    //   原为此处内联的 4 级正则 + 手工拆段（约 25 行）；外提后可独立单测，行为不变。
    const shot = parseShotLine(line);
    if (!shot) continue;
    const { startT, endT, shotDur, shotType, inlineView, angleStr, distanceStr, desc, trajectory, actionDuration, actionIntensity, lens, support, relation, radius, height, startAngle } = shot;

    currentTime = startT;
    // ★ 第96轮 W2-C：带切片标记且有显式片长的镜头行登记核对项（W2-C note 的比对来源）
    if (shot.sliceIndex != null && typeof actionDuration === 'number') {
      sliceChecks.push({ start: startT, end: endT, dur: actionDuration });
    }
    // ★ 第87轮：记录本镜动作数组基址（走位的位置追踪只看本镜新增行）
    const _walkBase = { a: charA_actions.length, b: charB_actions.length };
    shotTimes.push({ start: startT, end: endT });
    let shotHasFight = false; // 当前镜头是否已走交战链（用于避免 Step5 重复生成战斗动作）
    // WP18-5-8：先尝试解析 1→2 产出的结构化动作清单；命中则只按清单排动作，不再触发关键词阶梯
    const structuredCues = parseStructuredActionCues(desc);

    // ★ 第228轮（A2 第四块外提）：镜头参数推断改为调用纯函数 resolveShotCameraParams。
    //   原为此处内联的「视角/距离/环绕轨迹」三段（约 28 行）；外提后可独立单测，行为不变。
    const { angle, distance, explicit, orbitInfo, elevRad } = resolveShotCameraParams({
      inlineView, angleStr, distanceStr, desc, trajectory, elevDegrees: shot.elevDegrees,
    });

    // === 回合制动作编排系统 v2 ===
    // 核心原则：每时刻只有一个"发言人"，另一个是"反应者"
    // 描述解析 → 角色识别 → 动作分配 → 反应生成

    // --- Step 1: 角色归属解析 ---
    // ★ 第230轮：原此处有 `const _identifyRole = resolveDescRole` 别名（第227轮为让 20+ 调用点零改动而留）。
    //   第230轮把入场/交战/社交三段搬进各自的规划器后，本函数内已**零调用** ⇒ 别名删除，直接调用 resolveDescRole。

    // --- Step 2: 动作分类预判（P3-2 分类决策框架）---
    // 用 ActionClassifier 对当前分镜描述分类，用于后续动作生成的优先级调整
    // 分类结果：locomotion / pose / social / emotion / combat
    const shotClassification = actionSelector.classifier.classify(desc);
    const shotCategory = shotClassification.category;
    const shotCategoryConfidence = shotClassification.confidence;

    if (structuredCues) {
      usedStructuredCues = true;
      if (structuredCues.cues.some(c => c.actor === 'B')) structuredSawB = true;
      // WP18-5-8：结构化清单路径 —— 归属/次数/时长只认清单（A/B 前缀、>目标），不跑入场/交战/社交关键词阶梯
      const planned = planStructuredActionCues(structuredCues.cues, {
        startT, shotDur, desc, actionDuration, actionIntensity,
        coverageSliceDuration: shot.sliceIndex != null ? actionDuration : null,
      });
      for (const s of planned.a) charA_actions.push(s);
      for (const s of planned.b) charB_actions.push(s);
      if (planned.hasFight) { hasFight = true; shotHasFight = true; }
    } else {
    // ★ 第230轮（A2 第七块外提）：入场编排 → 纯规划器 planEntranceBeats（返回数据 + 两个入场标志）。
    //   原为此处 35 行内联；标志必须回写，否则后续镜头重复入场（已在函数头注明顺序依赖）。
    const entrance = planEntranceBeats(desc, startT, { A: charA_walked, B: charB_walked }, shotDur);
    for (const s of entrance.a) charA_actions.push(s);
    for (const s of entrance.b) charB_actions.push(s);
    charA_walked = entrance.A_walked;
    charB_walked = entrance.B_walked;
    // ★ 第230轮（A2 第六块外提）：交战编排 → 纯规划器 planCombatBeats（返回数据 + 两个标志）。
    //   原为此处 64 行内联 if/else 阶梯；两块标志语义不同（hasFight 累积 / shotHasFight 单镜），已在函数头注明。
    // ★ 第96轮 W2-B：覆盖切片消费——非末片抑制对手反应（sliceIndex==null 恒 true ⇒ 旧行为）。
    const _sliceReaction = shot.sliceIndex == null || shot.sliceIndex === shot.sliceTotal;
    const combat = planCombatBeats(desc, startT, shotDur, { reaction: _sliceReaction });
    // ★ 第96轮修复：战斗段也吃分镜显式「持续N秒/力度」覆盖（此前只在社交分支生效，
    //   实测「发起攻击（持续2秒）」attack 仍 1.18s —— 与 r249 框架8 契约断裂）。
    _applyExplicitActionOverride(combat.a, shot.sliceIndex != null ? null : actionDuration, actionIntensity);
    for (const s of combat.a) charA_actions.push(s);
    for (const s of combat.b) charB_actions.push(s);
    if (combat.hasFight) hasFight = true;
    if (combat.shotHasFight) shotHasFight = true;
    // --- Step 4.5: 分类预判诊断（P3-2）---
    // ★ 第230轮（A2 第十三块外提）：诊断输出 → reportClassificationMismatch（log 可注入，便于单测）。
    reportClassificationMismatch({
      desc, category: shotCategory, confidence: shotCategoryConfidence, shotHasFight,
    });

    // === 分镜动作编排 v3：叙事意图 beat 检测（替代关键词堆砌） ===
    // v2 根因：大量 `if(desc.includes(...))` 独立触发 → 同帧堆叠（如 4.2s 同时
    // wave/bow/nod）、语义误判（"靠近"→拥抱欢呼）。v3 方案：一个镜头只识别一个
    // "首选社交意图"，用 if/else-if 优先级阶梯互斥，生成"面向 → 蓄力微停顿 →
    // 动作 → 反应错位 → 收束"的干净序列；社交动作 intensity 克制在 0.6-0.9。
    if (!shotHasFight) {
      // ★ 第228轮（A2 第五块外提）：182 行的社交意图阶梯 → 纯规划器 planSocialBeats（返回数据）。
      //   与写入分离：A/B 是两个独立数组，各自内部顺序不变 ⇒ 产物逐字节一致。
      // ★ 第96轮 W2-B：切片续片传 reaction:false（对手反应只留给末片）。
      const planned = planSocialBeats(desc, startT, shotDur, { reaction: _sliceReaction });
      // ★ r249 框架8：分镜显式「持续N秒 / 用力地·轻轻地」覆盖规划器默认 dur/intensity。
      //   作用于 A 首个实质动作行（排除 face/stop/idle/walk/run 等非表演动作）；
      //   只改显式给出的维度，未给的维度保留规划器默认，不臆造。
      //   （第96轮外提为 `_applyExplicitActionOverride`，战斗分支共用。）
      _applyExplicitActionOverride(planned.a, actionDuration, actionIntensity);
      for (const s of planned.a) charA_actions.push(s);
      for (const s of planned.b) charB_actions.push(s);
    }

    }
    // ★ 第230轮（A2 第十二块外提）：镜头运动推断 → planCameraEvents（纯函数，返回事件串数组）。
    // ★ 第33轮·工单F：desc 里的部位词 → 锚点（matchAnchorFromText 纯正则，零 LLM）。
    //   命中才传入；未命中 null ⇒ planCameraEvents 行为零变化（零回归）。
    // ★ 第36轮·工单L3：显式锚点（anchor=head / 锚点=头部）优先于文本猜测——显式是用户的意图，
    //   文本匹配只是兜底。两者都无 → null，行为与第35轮逐字节一致。
    const plannedCameraEvents = planCameraEvents({
      shotType, angle, distance, explicit, orbitInfo, elevRad, startT, shotDur, hasFight, trajectory,
      lens, support, relation,
      anchor: shot.anchor || matchAnchorFromText(desc),
      // ★ 第37轮·工单L4：区分「显式锚点」与「desc 动作派生锚点」。
      //   过肩镜头对两者态度不同：显式（`锚点=头部`）是导演意图，该写；desc 派生是动作词
      //   （「耸肩/摇头」）顺带命中，写进过肩会把构图从「越过肩看对方」拉走，仍不写。
      anchorExplicit: !!shot.anchor,
      orbitGeo: { radius, height, startAngle },
      // ★ 第82轮·D1：接通机位归属读回通道。
      //   通道早在第74轮就建好了（parseShotLine 的 deepKeys 从轨迹段读 subject=/over=），
      //   但一直零消费方 ⇒ 死字段。本轮接上，过肩/单人的归属得以跨 1→2 → 2→3 传递。
      //   只采信**双键齐备**的括注（subject= 且 over=）。理由：单键 `（subject=A）` 来自
      //   第75轮·T3 的动作短语代号猜测（actionSlot 里恰好一个角色代号），它表达的是
      //   动作执行者，不一定是被拍主体。采信单键会让既有产物不可预测地变化。
      //   双键是 1→2 依 cam.type 显式写入的权威值，语义无歧义。
      // WP18-5-8：单键 `（subject=B）` 现在来自 1→2 结构化动作清单的施事（不是旧的动作短语猜测），
      // 因此单键也作为机位归属依据；双键（过肩）仍优先给出 over。
      subjectHint: (shot.deepKeys && shot.deepKeys.subject) ? shot.deepKeys.subject : null,
    });
    // 第106轮 W1：自由文本分镜显式 anchor_end 只挂到本镜主 cut/shot 事件；
    // orbit/follow/rig 等专用通道不伪装成已支持（W5/W8 再定义动态语义）。
    if (shot.anchorEnd) {
      const mainCamIdx = plannedCameraEvents.findIndex(line =>
        /^\s*[\d.]+:\s*(?:cut|shot)\b/.test(line) && !/\banchor_end\s*=/.test(line));
      if (mainCamIdx >= 0) {
        plannedCameraEvents[mainCamIdx] =
          `${plannedCameraEvents[mainCamIdx]} anchor_end=${shot.anchorEnd}`;
      }
    }
    camera_events.push(...plannedCameraEvents);

    // ★ 第81轮 D3.1：镜头质检记录采集（只读，不进产物字节）。景别键走
    //   resolveShotKeyByChinese → SHOT_MACRO_SHOT 归一（与宏事件同词）；机位归属
    //   采信 deepKeys 双键（与第82轮 D1 同口径）；lookHeight 此阶段拿不到 ⇒ null
    //   （规则自动跳过，等执行层有注视高度后由接线工单补喂）。
    {
      const _ck = resolveShotKeyByChinese(shotType);
      shotCriticRecords.push({
        time: startT,
        shot: _ck ? (SHOT_MACRO_SHOT[_ck] || null) : null,
        subject: (shot.deepKeys && shot.deepKeys.subject) || null,
        over: (shot.deepKeys && shot.deepKeys.over) || null,
        lookHeight: null,
      });
    }

    // ★ 第87轮：过肩近景走位（工单-第87轮 §2）。三条件：显式 OTS_CLOSE + 双人位置已知
    //   + 间距超上限。walk 行插进两人物动作段（时间窗 [t0, cut 前]），执行层按实时位置
    //   取景 ⇒ cut 时角色已在目标间距。位置追踪保守：本镜新增行含位移 ⇒ 永久放弃。
    {
      const _wk = resolveShotKeyByChinese(shotType);
      const _newA = charA_actions.slice(_walkBase.a);
      const _newB = charB_actions.slice(_walkBase.b);
      if (_wk === 'OTS_CLOSE') {
        const w = planOtsCloseWalk({ startT, charPos, posKnown, newRowsA: _newA, newRowsB: _newB });
        if (w.walkA) charA_actions.push(w.walkA);
        if (w.walkB) charB_actions.push(w.walkB);
        if (w.posA) charPos.A = w.posA;
        if (w.posB) charPos.B = w.posB;
        posKnown.A = w.knownA;
        posKnown.B = w.knownB;
      } else {
        for (const l of _newA) if (_POS_CHANGE_RE.test(l)) posKnown.A = false;
        for (const l of _newB) if (_POS_CHANGE_RE.test(l)) posKnown.B = false;
      }
    }

    currentTime = endT;
  }

  // ★ 第94轮 W3-E：镜头窗收齐后统一解析字幕行（含（镜头K）括注定位与时间窗夹紧）。
  //   ★ 第95轮：跨行共享同镜字幕游标——同镜多条字幕按各自时长顺延，不再同刻重叠。
  const _shotSubCursor = new Map();
  for (const subLine of pendingSubLines) {
    const parsedSubs = parseSubtitleLine(subLine, shotTimes, _shotSubCursor);
    for (const s of parsedSubs) subtitles.push(s);
  }

  // ★ 第230轮（A2 第十块外提）：后处理链 → postProcessTrackData（去重→粒度增强→再查重→镜头净化→机位标注）。
  //   原为 32 行内联；外提后这条**隐式管道**变成一次显式调用，可单独断言「输入多少条 → 输出剩多少条」。
  // R6：结构化清单路径下，原文/清单都没有 B 时，后处理不得用“空轨补入场”给 B 造 walk/face。
  const suppressDefault = new Set();
  const bMentioned = structuredSawB || /人物B|（\s*B|\(\s*B|字幕[^\n]*\bB\b|\bB\s*[:：]/.test(storyboard);
  if (usedStructuredCues && !bMentioned && charB_actions.length === 0 && shotTimes.length <= 1) suppressDefault.add('B');
  const post = postProcessTrackData({
    charA_actions, charB_actions, camera_events, endTime: currentTime, suppressDefault,
  });
  charA_actions = post.a;
  charB_actions = post.b;
  camera_events = post.camera;

  // ★ 第230轮（A2 第十一块外提）：场景检测 → buildSceneLines（纯函数，输入分镜原文，输出 [场景] 参数行）。
  const sceneLines = buildSceneLines(storyboard);

  // ★ 第230轮（A2 第八块外提）：连贯性检查 + 自动修复 → runCoherencePipeline（原 110 行内联）。
  //   输入动作数组 + 检查器，输出（可能被修复的）动作 + 诊断；日志经 `log` 出口，默认 console。
  const coherence = runCoherencePipeline(charA_actions, charB_actions, coherenceChecker);
  charA_actions = coherence.a;
  charB_actions = coherence.b;
  const coherenceDiagnostics = coherence.diagnostics;

  // ★ 第94轮 W3-D：连贯性自动修复之后、合成之前的**终检回压**——
  //   autoFix 推迟/插入的动作不看镜窗（E8 实证：`1.8: hit dur=2.0` 尾 3.8s > 3s 镜尾）。
  //   只压「越出所在镜窗」的非移动动作（walk/run 跨切点豁免）；无越窗 ⇒ 逐字节零回归。
  const windowClamp = clampActionsToShotWindows(charA_actions, charB_actions, shotTimes, sliceChecks);
  charA_actions = windowClamp.a;
  charB_actions = windowClamp.b;
  if (windowClamp.notes.length > 0) coherenceDiagnostics.push(...windowClamp.notes);

  // ★ 第81轮 D3（镜头质检出闸，工单-第81轮）：生成链唯一出闸点。
  //   critiqueShots 只读（工单 §2 D1）；结果存模块级最近值（供 window.__shotCritic 只读入口，
  //   D3.4）并按 coherenceDiagnostics 同款先例写进宏尾部注释（D3.2）。不阻断生成、
  //   不抛异常（D3.3：先观测再升级）。零问题 ⇒ 注释块不存在 ⇒ 产物逐字节不变。
  const shotCritique = critiqueShots(shotCriticRecords, { dialogue: _isDialogue() });
  _lastShotCritique = {
    time: currentTime,
    dialogue: _isDialogue(),
    shots: shotCriticRecords,
    problems: shotCritique,
  };
  const shotCritiqueDiagnostics = shotCritique.map(p =>
    `[${p.severity}] ${p.code}（镜头${p.at != null ? p.at + 1 : '全局'}）${p.detail}`);

  // ★ 第230轮（A2 第九块外提）：宏文本合成 → composeMacroText（纯函数，全部输入显式传入）。
  const _composed = composeMacroText({
    sceneLines, charA_actions, charB_actions, camera_events,
    subtitles, coherenceDiagnostics, shotCritiqueDiagnostics, endTime: currentTime,
  });
  // WP32-5：本地模板出口统一补齐移动防守 path（缺 path 的 dodge/backstep 等按站位与对手位置规划；已有 path 不动）。
  // 只动移动防守行，其余字节不变；无移动防守缺路径的样本输出与改前逐字节一致。
  return completeDefensePathsInMacroText(_composed).text;
}

// ★ 第81轮 D3.4：最近一次镜头质检结果（模块级最近值；窗口只读入口经 game.js 的
//   window.__shotCritic() 透出）。null = 本会话还没跑过 2→3。
let _lastShotCritique = null;
export function getLastShotCritique() { return _lastShotCritique; }

// ★ 第88轮：执行层注视高度回喂重算入口（工单-第81轮 D3.1 预留通道，本轮接线）。
// 执行层（cinematic.js camera_cut）每镜 hardCut 后 recordExecutedLookHeight；
// 播放结束后调用本函数：把已记录高度回填进最近一次的 records（只补 null），
// 重跑 critiqueShots 并更新 _lastShotCritique。只改模块级最近值，**不改宏产物字节**
// （宏文本生成期已定稿；ALL_BODY_HEIGHT 是 warn 级观测项，不阻断、不回写）。
// 未跑过 2→3（_lastShotCritique=null）⇒ no-op 返回 0。
export function refreshShotCritiqueFromExecution() {
  if (!_lastShotCritique) return { fed: 0, problems: [] };
  const fed = consumeExecutedLookHeights(_lastShotCritique.shots);
  if (fed > 0) {
    _lastShotCritique.problems = critiqueShots(_lastShotCritique.shots, { dialogue: _lastShotCritique.dialogue });
  }
  return { fed, problems: _lastShotCritique.problems };
}

/**
 * 从分镜脚本内容自动检测最适合的场景类型
 */
function _detectSceneType(storyboard) {
  // ★ 第75轮·T2：先剥引号内文本再匹配。台词是角色的嘴，不是场景的描述——
  //   E8 实证「世界上有那么多酒馆」（台词）把咖啡馆场景错判成村庄。
  const text = String(storyboard || '').replace(/[“”"「」『』]([^“”"「」『』]*)[”"」』]/g, ' ');
  if (/城堡|宫殿|王座|皇室|王宫|要塞|堡垒/.test(text)) return 'castle';
  // 码头/渡口/桥岸必须先于通用室内与平原：双人在船上谈判不等于村庄，也不能回落 plains。
  if (/码头|渡口|河岸|江边|港口|港湾|栈桥|趸船|甲板|船舱|帆船|收帆|船帆|石桥|木桥|桥头|桥边/.test(text)) return 'bridge';
  // ★ 第76轮·D3：室内场景单列。此前室内词被塞进 village 组（第75轮·T2 的「只加不改」），
  //   结果是「深夜咖啡馆」真的建出一座村庄——错误叶子，不是模糊而是错景。
  //   口径变更：咖啡馆/咖啡店/餐馆/餐厅 从 village 组**移出**（不再是"就近归类"）；
  //   村庄/市集/酒馆/城镇/小镇/集市/旅店/客栈/酒楼 仍在 village（聚落与门脸口径）。
  //   顺序必须在 village 之前：先判室内，再判聚落。
  if (/咖啡馆|咖啡店|餐馆|餐厅|茶馆|客厅|卧室|书房|室内|房间里|屋内/.test(text)) return 'interior';
  // ★ 第75轮·T2：词表扩充（只加不改）。客栈/酒楼等聚落门脸仍归 village（既有键）。
  if (/村庄|市集|酒馆|城镇|小镇|集市|旅店|客栈|酒楼/.test(text)) return 'village';
  if (/寺庙|寺院|修道院|教堂|神殿|庙宇/.test(text)) return 'temple';
  if (/道场|武馆|练武场/.test(text)) return 'dojo';
  if (/沙漠|荒野|荒漠|戈壁|沙丘|干旱|绿洲/.test(text)) return 'desert';
  if (/山脉|山巅|峡谷|悬崖|雪峰|山峰|山脊|深渊/.test(text)) return 'mountain';
  if (/森林|树林|丛林|密林|古木/.test(text)) return 'forest';
  return 'plains';
}

/**
 * 场景参数检测器 — 从分镜/故事文本提取时间、天气、雾效、粒子
 * 这是"场景配置到底是不是真的"的关键修复：
 * 转换生成的宏此前只有 type=，现在会补全 time/fog/particles/weather
 */
function _detectSceneParams(text) {
  const params = { time: '', fog: '', particles: '', weather: '' };

  // 时间检测（按优先级，黄昏/夜晚等先于"光"）
  if (/黄昏|傍晚|暮色|暮光|夕阳|落日|日落|晚霞|橙金|金色天/.test(text)) params.time = 'dusk';
  else if (/深夜|午夜|夜色|夜幕|黑夜|夜晚|月光|星夜|星光|夜空/.test(text)) params.time = 'night';
  else if (/黎明|清晨|拂晓|晨曦|破晓|朝霞|日出/.test(text)) params.time = 'dawn';
  else if (/正午|白天|晌午|晴空|阳光|日光|日照|艳阳/.test(text)) params.time = 'day';

  // 天气检测
  if (/暴雪|大雪|飘雪|风雪|雪花|雪地|积雪/.test(text)) params.weather = 'snow';
  else if (/暴雨|大雨|细雨|冒雨|雨天|雨幕|雷雨/.test(text)) params.weather = 'rain';

  // 雾效检测
  if (/浓雾|重雾|大雾/.test(text)) params.fog = '0.35';
  else if (/薄雾|轻雾|晨雾|雾气|雾霭|雾中|迷雾|蒙蒙|朦胧/.test(text)) params.fog = '0.15';

  // 粒子检测
  if (/萤火虫|萤火|流萤/.test(text)) params.particles = 'fireflies';
  else if (/余烬|火星|火屑|火花飞溅/.test(text)) params.particles = 'embers';
  else if (/沙尘|尘埃|尘土|扬尘|飞尘|风沙|漫天沙/.test(text)) params.particles = 'dust';
  else if (/花瓣|落花|飞花/.test(text)) params.particles = 'petals';
  else if (/飘雪|落雪|飞雪|雪粒/.test(text)) params.particles = 'snow';

  return params;
}

/**
 * 场景氛围中文标签提取器 — 供 story→storyboard 把氛围词显式注入分镜
 * 返回中文标签数组，用于拼接到分镜首行 [场景] 中；
 * 这些中文词与 _detectSceneParams 的正则匹配一致，保证后级 storyboard→macro 能再次检测到。
 */
function _extractAtmosphereLabels(text) {
  const labels = [];
  const push = (v) => { if (v && !labels.includes(v)) labels.push(v); };

  // 时间
  if (/黄昏|傍晚|暮色|暮光|夕阳|落日|日落|晚霞|橙金/.test(text)) push('黄昏');
  else if (/深夜|午夜|夜色|夜幕|黑夜|夜晚|月光|星夜|星光/.test(text)) push('夜晚');
  else if (/黎明|清晨|拂晓|晨曦|破晓|朝霞|日出/.test(text)) push('黎明');
  else if (/正午|白天|晌午|晴空|阳光|日光|日照|艳阳/.test(text)) push('白天');

  // 天气
  if (/暴雪|大雪|飘雪|风雪|雪花|雪地|积雪/.test(text)) push('雪');
  else if (/暴雨|大雨|细雨|冒雨|雨天|雨幕|雷雨/.test(text)) push('雨');

  // 雾
  if (/浓雾|重雾|大雾/.test(text)) push('浓雾');
  else if (/薄雾|轻雾|晨雾|雾气|雾霭|雾中|迷雾|朦胧/.test(text)) push('薄雾');

  // 粒子
  if (/萤火虫|萤火|流萤/.test(text)) push('萤火虫');
  else if (/余烬|火星|火屑|火花飞溅/.test(text)) push('余烬');
  else if (/沙尘|尘埃|尘土|扬尘|飞尘/.test(text)) push('扬尘');
  else if (/花瓣|落花|飞花/.test(text)) push('花瓣');

  return labels;
}

// export 供引擎与宏系统复用
export { _detectSceneType, _detectSceneParams, _extractAtmosphereLabels };

/**
 * 动作粒度增强器 v2 — 上下文感知版
 * 核心原则：空白间隔用"等待中的自然行为"填充，不用社交动作
 * - 间隔<4s: 不填充(角色在做上一个动作的延续)
 * - 间隔4-7s: 插入1个idle微动作(nod/look_around, 不用shrug/cheer/bow)
 * - 间隔7-12s: 插入2个微动作
 * - 间隔>12s: 插入3个微动作
 * 微动作选择基于前后动作语境，不是随机循环
 */
function _enhanceActionGranularity(actions, charLabel, totalDuration) {
  // ============================================================
  // 影视级编排原则：少即是多、动机驱动、呼吸感
  // 不再"填补空白"——底层 idle 动作自带呼吸/重心/注视漂移等
  // 微动作，是最自然的待机状态。编排层只做"必要的转向修正"，
  // 把大量空白留给 idle，避免角色动个不停造成的"夸张+生硬"。
  // ============================================================
  if (actions.length === 0) {
    // 没有动作：仅添加入场 + 一次面向，之后自然 idle
    actions.push(`0.5: walk path=${charLabel === 'A' ? '-4,15,0;-1,15,0' : '4,15,0;1,15,0'} speed=2`);
    actions.push(`3.0: face target=${charLabel === 'A' ? 'B' : 'A'}`);
    return actions; // 不再填充任何微动作，让 idle 负担心跳呼吸感
  }

  // 解析所有动作的时间点
  const parsed = actions.map(a => {
    const m = a.match(/^([\d.]+):\s*(.+)$/);
    return m ? { time: parseFloat(m[1]), raw: a, action: m[2].trim() } : null;
  }).filter(Boolean).sort((a, b) => a.time - b.time);

  // 去重：同一时间点的相同动作类型只保留一个
  const deduped = [];
  const seenKeys = new Set();
  for (const p of parsed) {
    const actionType = p.action.split(/\s/)[0];
    const key = `${p.time.toFixed(1)}_${actionType}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      deduped.push(p);
    }
  }

  const enhanced = [];

  for (let i = 0; i < deduped.length; i++) {
    const curr = deduped[i];
    enhanced.push(curr.raw);

    // 唯一必要的修正：walk 到达后，若后续动作不是 face/stop，
    // 插入一次 face 转向（保证角色面向正确），仅此而已。
    if (curr.action.startsWith('walk') && i < deduped.length - 1) {
      const next = deduped[i + 1];
      const gap = next.time - curr.time;
      if (gap > 1.2 && !next.action.startsWith('face') && !next.action.startsWith('stop')) {
        const faceTime = curr.time + Math.min(gap * 0.5, 2);
        enhanced.push(`${faceTime.toFixed(1)}: face target=${charLabel === 'A' ? 'B' : 'A'}`);
      }
    }
    // 关键改动：不再填充间隔、不再自动退场。
    // 动作之间的空白交给 idle 的呼吸微动作，最符合真实影视的"克制"。
  }

  return enhanced;
}

/**
 * 动作去重与优化
 * 1. 连续相同动作只保留第一个
 * 2. face target只保留第一次出现
 * 3. 0.5s内的相同动作类型只保留一个
 * 4. 移除紧跟stop后的idle类动作(look_around/stretch/stand)
 */
function _dedupActions(actions) {
  if (actions.length <= 1) return actions;
  
  const parsed = actions.map(a => {
    const tMatch = a.match(/^(\d+\.?\d*)/);
    const time = tMatch ? parseFloat(tMatch[1]) : 0;
    const actionPart = a.replace(/^\d+\.?\d*:\s*/, '');
    const actionName = actionPart.split(' ')[0];
    // ★ 第96轮：带出显式 dur，供「切片连续性豁免」判断前片尾。
    const durMatch = actionPart.match(/\bdur\s*=\s*([\d.]+)/);
    return { raw: a, time, actionPart, actionName, dur: durMatch ? parseFloat(durMatch[1]) : null };
  });
  
  const result = [];
  const faceSeen = new Set(); // track 'A' and 'B' face targets
  
  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i];
    const prev = result.length > 0 ? result[result.length - 1] : null;
    
    // Rule 1: face target only once per direction
    if (p.actionName === 'face') {
      const targetMatch = p.actionPart.match(/target=([AB])/);
      if (targetMatch) {
        const target = targetMatch[1];
        if (faceSeen.has(target)) continue; // skip duplicate face
        faceSeen.add(target);
      }
    }
    
    // ★ 第96轮修复：切片连续性豁免——同型动作**时序不重叠**（前片有显式 dur 且本片起点
    //   不早于前片终点，容差 0.15s 覆盖切点/摆位留白）是「同一动作的下一个镜头截片」，
    //   不是重复。此前规则2/3 只看起点差，会把多镜覆盖同一动作的后续切片静默吞掉
    //   （探针实证：三镜三片只留首尾，中间片被吞）。
    const contiguous = !!(prev && prev.dur != null
      && p.time >= prev.time + prev.dur - 0.15);

    // Rule 2: same action within 0.5s
    if (prev && p.actionName === prev.actionName && Math.abs(p.time - prev.time) < 0.5) {
      // Skip duplicate within 0.5s (unless it's walk which can have different paths)
      if (p.actionName !== 'walk' && !contiguous) continue;
    }
    
    // Rule 3: consecutive same action (e.g., nod, nod)
    if (prev && p.actionName === prev.actionName && p.actionName !== 'walk' && p.actionName !== 'attack' && p.actionName !== 'face') {
      // Only keep if >2s apart (natural repetition)
      if (p.time - prev.time < 2 && !contiguous) continue;
    }
    
    // Rule 4: idle actions after stop
    if (prev && prev.actionName === 'stop') {
      if (['look_around', 'stretch', 'stand'].includes(p.actionName)) {
        // Skip idle filler right after stop
        continue;
      }
    }
    
    result.push(p);
  }
  
  return result.map(p => p.raw);
}

/**
 * 为镜头事件添加机位标注
 * 根据镜头位置推断应该使用哪个机位轨道
 */
function _annotateCameraTracks(cameraEvents) {
  return cameraEvents.map(evt => {
    // 解析镜头事件中的位置信息
    const toMatch = evt.match(/to=\[?([-\d.,\s]+)\]?/);
    if (toMatch) {
      const coords = toMatch[1].split(',').map(s => parseFloat(s.trim()));
      const x = coords[0] || 0;
      const y = coords[1] || 20;
      
      // 推断机位
      let track = 'cam1';
      if (evt.includes('orbit')) track = 'cam4';
      else if (y >= 22) track = 'cam1';
      else if (x <= -1) track = 'cam2';
      else if (x >= 1) track = 'cam3';
      
      // 在事件前添加机位注释（不影响解析）
      return `# ${track}\n${evt}`;
    }
    return evt;
  });
}

/**
 * 镜头事件净化：钳制负值/近零时长、解决时间重叠冲突、防御镜头运动过度堆叠
 * 影视原则：镜头运动应做到"一个镜头一个主要运动"，避免时间重叠导致镜头抖动/瞬移
 */
function _sanitizeCameraEvents(events) {
  if (!events || events.length < 2) return events;

  // 1. 解析每个事件的时间与时长
  const parsed = events
    .map(evt => {
      const tm = evt.match(/^(\d+\.?\d*):/);
      const dm = evt.match(/dur\s*=\s*([-\d.]+)/);
      return { start: tm ? parseFloat(tm[1]) : 0, dur: dm ? parseFloat(dm[1]) : 0, evt };
    })
    // 2. 丢弃负值/近零时长事件（如 dur=-0.5 这类畸变）；但「硬切 cut」「跟随 follow」
    //   「连续运动 move/orbit」「函数镜头 rig」属无 dur 或自驱运动事件，予以保留。
    //   r244·方向4：follow 原本无 dur ⇒ 被本过滤器误杀，跟移镜头整条消失。
    .filter(e => /^\s*[\d.]+\s*:\s*(cut|follow|move|orbit|rig)\s/.test(e.evt) || e.dur > 0.2);

  // 3. 按开始时间排序
  parsed.sort((a, b) => a.start - b.start);

  const MAX_DUR = 8; // 单镜头运动最长 8s，避免永无止境的运动
  const clamp = e => {
    if (e.dur > MAX_DUR) {
      e.dur = MAX_DUR;
      e.evt = e.evt.replace(/dur\s*=\s*[-\d.]+/, `dur=${e.dur.toFixed(1)}`);
    }
  };

  // 4. 解决时间重叠：后者 start 早于前者 end 时，缩短前者；几乎同时则丢弃前者
  const result = [];
  for (const e of parsed) {
    clamp(e);
    while (result.length > 0) {
      const prev = result[result.length - 1];
      const overlap = e.start < prev.start + prev.dur - 0.05;
      if (!overlap) break;
      const gap = e.start - prev.start;
      if (gap >= 0.4) {
        prev.dur = Math.round(gap * 10) / 10;
        prev.evt = prev.evt.replace(/dur\s*=\s*[-\d.]+/, `dur=${prev.dur.toFixed(1)}`);
        break;
      } else {
        result.pop(); // 丢弃前一个，重新检查更前面的
      }
    }
    result.push(e);
  }

  return result.map(e => e.evt);
}

// ============================================================
// 景别推断 · 技巧对照（第184轮 · 第十六段）
// 消除「残缺对照」：把 _inferCinematicCamera 里手写的中文 case 换成查 SHOT_LEXICON。
// 两层转换（对应 SHOT_LEXICON 大写 key 与宏 shot= 英文小写的差异）：
//   ① 中文景别名 → SHOT_LEXICON 大写 key（查 cn/alias，叠加历史遗留中文别名）
//   ② SHOT_LEXICON 大写 key → 宏 cut shot= 的英文小写值
// 宏解析器 resolveShotKey（cinematic-grammar.js）能同时归一这两档：大写 key 直通，
// 英文小写经 SHOT_ALIAS 归一；此处统一输出英文小写，与既有 _inferCinematicCamera
// 产物（wide/medium/medium_wide/medium_close/close/ots/pov）保持一致。
// ============================================================

// ② 大写 key → 宏英文小写 shot 值（15 景别全覆盖，无遗漏）
export const SHOT_MACRO_SHOT = Object.freeze({
  EXTREME_WIDE: 'extreme_wide',
  WIDE: 'wide',
  MEDIUM_WIDE: 'medium_wide',
  MEDIUM: 'medium',
  MEDIUM_CLOSE_UP: 'medium_close',
  CLOSE_UP: 'close',
  CHEST_CLOSE: 'chest_close',   // 第59轮 P1：与 cinematic-grammar 别名表、prompt-kb/camera.json 同词，补写出口
  EXTREME_CLOSE_UP: 'extreme_close',
  OVER_SHOULDER: 'ots',
  // ★ 第86轮过肩拆分：近景档（胸上）与全景档（全身），见 工单-第86轮。
  OTS_CLOSE: 'ots_close',
  OTS_WIDE: 'ots_wide',
  LOW_ANGLE: 'low_angle',
  HIGH_ANGLE: 'high_angle',
  BIRD_EYE: 'bird_eye',
  POV: 'pov',
  MACRO: 'macro',
  PROFILE: 'profile',
  INSERT: 'insert',
});

// 历史遗留中文别名：既有 switch 里出现、但 SHOT_LEXICON 与 SHOT_ALIAS 都未收录的写法。
// ★ 第186轮·缺陷①「全景双标」收敛：
//   「全景」此前在此硬编码为 MEDIUM_WIDE，与执行层唯一事实源 SHOT_ALIAS 的「全景→WIDE」
//   相左。现已从本表移除，改由 resolveShotKeyByChinese 兜底查 SHOT_ALIAS（→ WIDE），
//   单一真值 = SHOT_ALIAS（执行层）。本表只保留 SHOT_LEXICON/SHOT_ALIAS 均无的遗留串。
//   '大全景'   → WIDE（既有 switch 与 '远景' 并列，均发 shot=wide）
//   '情感特写' → CLOSE_UP（既有 switch 与 '特写' 并列）
//   '反应'/'反应镜头' → CLOSE_UP（特写档，主体 B 由 _inferCinematicCamera 单独处理）
const LEGACY_SHOT_CN = Object.freeze({
  '大全景': 'WIDE',
  '情感特写': 'CLOSE_UP',
  '反应': 'CLOSE_UP',
  '反应镜头': 'CLOSE_UP',
});

// ① 中文景别名 → SHOT_LEXICON 大写 key；未命中返回 null（不静默回落，由调用方留痕）
export function resolveShotKeyByChinese(name) {
  if (!name) return null;
  const n = String(name).trim();
  if (LEGACY_SHOT_CN[n]) return LEGACY_SHOT_CN[n];
  for (const [key, entry] of Object.entries(SHOT_LEXICON)) {
    if (entry.cn === n) return key;
    if (Array.isArray(entry.alias) && entry.alias.includes(n)) return key;
  }
  // 执行层唯一事实源 SHOT_ALIAS 兜底（如「全景」→ WIDE），消除「全景双标」分裂
  if (SHOT_ALIAS[n]) return SHOT_ALIAS[n];
  return null;
}

// ============================================================
// 第87轮：过肩近景走位（工单-第87轮）
// ============================================================

/**
 * 对话场景双人物出生点——宏语言人物段 pos= 的单一真源（第87轮单源化）。
 * y=15 为宏语言人物平面基准。此前 -4,15,0 / 4,15,0 字面量散布 composeMacroText
 * 人物段与 normalize 补位两处（同一概念两张表），本常量收口。
 */
export const SCENE_SPAWN = Object.freeze({
  A: Object.freeze([-4, 15, 0]),
  B: Object.freeze([4, 15, 0]),
});

/**
 * 过肩近景走位参数。
 * W7a 起真源迁移到 combo-spacing.mjs；保留本导出以兼容既有判据和外部引用。
 */
export const OTS_TIGHT_WALK = NEAR_OTS_WALK;

/** 位移动作检测：动作行含这些类型或显式 pos= 都算「位置改变」（保守口径）。 */
const _POS_CHANGE_RE = /:\s*(walk|run|fly|leap_fwd|leap_back|slide|jump)\b|\bpos\s*=/;

/**
 * 过肩近景走位规划（纯函数，第87轮）。
 *
 * 三条件全过才产出 walk 行：双人物位置已知（自时间 0 起无位移动作痕迹）+
 * 间距 > GAP_MAX。两人物对称收敛到 GAP_TARGET（各沿连线走一半）；
 * 行时间 t0 = max(0, startT − walkDur)，保证 walk 结束于 cut 前——执行层按
 * 主体实时位置取景（:3206 取证），cut 时角色已在目标间距。
 *
 * 保守口径：任何位移动作痕迹 ⇒ 该人物位置永久未知 ⇒ 宁可不插，不插错路径（工单 §4）。
 *
 * @param {{startT:number, charPos:{A:number[],B:number[]}, posKnown:{A:boolean,B:boolean},
 *          newRowsA:string[], newRowsB:string[]}} args
 * @returns {{posA:number[]|null, posB:number[]|null, knownA:boolean, knownB:boolean,
 *            walkA:string|null, walkB:string|null}}
 */
export function planOtsCloseWalk({ startT, charPos, posKnown, newRowsA, newRowsB }) {
  const knownA = posKnown.A && !newRowsA.some(l => _POS_CHANGE_RE.test(l));
  const knownB = posKnown.B && !newRowsB.some(l => _POS_CHANGE_RE.test(l));
  const out = { posA: null, posB: null, knownA, knownB, walkA: null, walkB: null };
  if (!knownA || !knownB) return out;
  const a = charPos.A, b = charPos.B;
  const gap = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (gap <= OTS_TIGHT_WALK.GAP_MAX) return out;
  // 对称收敛：连线中点 ± GAP_TARGET/2
  const ux = (b[0] - a[0]) / gap, uz = (b[2] - a[2]) / gap;
  const cx = (a[0] + b[0]) / 2, cz = (a[2] + b[2]) / 2;
  const half = OTS_TIGHT_WALK.GAP_TARGET / 2;
  const ta = [+(cx - ux * half).toFixed(2), a[1], +(cz - uz * half).toFixed(2)];
  const tb = [+(cx + ux * half).toFixed(2), b[1], +(cz + uz * half).toFixed(2)];
  const durA = Math.hypot(ta[0] - a[0], ta[2] - a[2]) / OTS_TIGHT_WALK.SPEED;
  const durB = Math.hypot(tb[0] - b[0], tb[2] - b[2]) / OTS_TIGHT_WALK.SPEED;
  const t0 = (t) => Math.max(0, +t.toFixed(2));
  out.walkA = `${t0(startT - durA)}: walk path=${a.join(',')};${ta.join(',')} speed=${OTS_TIGHT_WALK.SPEED}`;
  out.walkB = `${t0(startT - durB)}: walk path=${b.join(',')};${tb.join(',')} speed=${OTS_TIGHT_WALK.SPEED}`;
  out.posA = ta;
  out.posB = tb;
  return out;
}

// ============================================================
// 第90轮：正反打宏层走位注入（工单-第90轮 §2.1）
//   第87轮走位只在生成层 composeMacroText 对 OTS_CLOSE 触发；预设是静态宏对象
//   直出、手写宏不经生成层 ⇒ 部署缺口。本函数在投递侧管线（game.js 第 4 步）
//   对宏文本做同样的事：解析人物段位置轨迹，对 shot=ots_close 且间距超上限的
//   cut 前置插入收敛 walk 行。纯函数、幂等（插后 gap=2.5≤GAP_MAX 自然不再插）、
//   无 OTS_CLOSE 镜的宏逐字节不变。
// ============================================================

/** 宏文本里的路径位移动词（带 path= 可算轨迹）。 */
const _MACRO_PATH_MOVE_VERBS = new Set(['walk', 'run', 'fly', 'slide']);
/** W6e/W7a：强收敛配方判定收口到 combo-spacing（当前为 reverse_close）。 */
/** 无 path 但真实位移的动词 ⇒ 自该时刻起位置未知（保守口径，同 _POS_CHANGE_RE 家族）。 */
const _MACRO_BLIND_MOVE_VERBS = new Set(['leap', 'leap_fwd', 'leap_back', 'jump']);
/** 缺省移动速度（macro-system.js:1936 同口径：run=5 其余 2）。 */
const _macroDefaultSpeed = (verb) => (verb === 'run' ? 5 : 2);

/**
 * 正反打宏层走位注入（纯函数，第90轮）。
 *
 * 对宏文本里每条归一为 OTS_CLOSE 的 cut/shot 行（SHOT_ALIAS 单一出口归一）：
 *   ① 追踪双人物在 cut 时刻的位置（pos= 初值 + path 位移动作区间 lerp）；
 *   ② 间距 > OTS_TIGHT_WALK.GAP_MAX 才插；
 *   ③ 可走位者（窗口内无 sit 锚定、无位移动作区间压窗）沿连线收敛到 GAP_TARGET
 *      ——双侧可达各走一半，单侧可达走全程（对方 sit 锚定场景）；
 *   ④ walk 行插进人物段末尾（macroToTimeline 全局按时间排序，段内位置无关）。
 * 显式 dist=/fov= 的镜头行是作者自己的距离/焦段裁决 ⇒ 跳过不插。
 *
 * @param {string} text 宏语言全文
 * @returns {{changed:boolean, text:string,
 *            inserted:Array<{char:string,time:number,line:string}>,
 *            skipped:Array<{time:number,shot:string,reason:string}>}}
 */
export function injectOtsTightWalkIntoMacro(text) {
  const out = { changed: false, text, inserted: [], skipped: [] };
  if (typeof text !== 'string' || !text) return out;
  const rawLines = text.split('\n');

  // —— 第一遍：收集人物段与镜头段 ——
  /** charId → { pos0, moves:[{t0,t1,from,to}], sits:[{t0,t1}], unknownFrom, lastLineIdx } */
  const chars = new Map();
  /** {time, shotKey, subject, over, raw, lineIdx, explicitDist} */
  const cuts = [];
  let curChar = null;
  let inCamera = false;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const t = line.trim();
    if (t.startsWith('[') && t.endsWith(']')) {
      const section = t.slice(1, -1).trim();
      if (section.startsWith('人物')) {
        const id = section.replace(/^人物/, '').trim();
        curChar = { pos0: null, moves: [], sits: [], unknownFrom: null, lastLineIdx: i };
        chars.set(id, curChar);
        inCamera = false;
      } else if (section === '镜头') {
        inCamera = true; curChar = null;
      } else { inCamera = false; curChar = null; }
      continue;
    }
    if (!t || t.startsWith('//')) continue;
    if (curChar) {
      curChar.lastLineIdx = i;
      const isAction = /^[\d.]+\s*:/.test(t);
      if (!isAction) {
        const pm = t.match(/pos\s*=\s*([-0-9.,]+)/);
        if (pm) {
          const v = pm[1].split(',').map(Number);
          if (v.length >= 2 && v.every(Number.isFinite)) curChar.pos0 = v.slice(0, 3);
        }
        continue;
      }
      const am = t.match(/^([\d.]+)\s*:\s*([A-Za-z_]+)/);
      if (!am) continue;
      const time = parseFloat(am[1]);
      const verb = am[2];
      const durM = t.match(/dur\s*=\s*([\d.]+)/);
      const dur = durM ? parseFloat(durM[1]) : 1;
      if (/\bpos\s*=/.test(t)) {
        curChar.unknownFrom = curChar.unknownFrom == null ? time : Math.min(curChar.unknownFrom, time);
        continue;
      }
      if (verb === 'sit') {
        curChar.sits.push({ t0: time, t1: time + dur });
        continue;
      }
      const pm = t.match(/path\s*=\s*([^;\s]+);([^;\s]+)/);
      if (pm && _MACRO_PATH_MOVE_VERBS.has(verb)) {
        const spM = t.match(/speed\s*=\s*([\d.]+)/);
        const speed = spM ? parseFloat(spM[1]) : _macroDefaultSpeed(verb);
        const pa = pm[1].split(',').map(Number);
        const pb = pm[2].split(',').map(Number);
        if (pa.length >= 2 && pb.length >= 2 && pa.every(Number.isFinite) && pb.every(Number.isFinite) && speed > 0) {
          const dist = Math.hypot(pb[0] - pa[0], pb[2] - pa[2]);
          curChar.moves.push({ t0: time, t1: time + dist / speed, from: pa.slice(0, 3), to: pb.slice(0, 3) });
        } else {
          curChar.unknownFrom = curChar.unknownFrom == null ? time : Math.min(curChar.unknownFrom, time);
        }
      } else if (_MACRO_BLIND_MOVE_VERBS.has(verb)) {
        curChar.unknownFrom = curChar.unknownFrom == null ? time : Math.min(curChar.unknownFrom, time);
      }
      continue;
    }
    if (inCamera) {
      const cm = t.match(/^([\d.]+)\s*:\s*(cut|shot)\b/);
      if (!cm) continue;
      const shotRawM = t.match(/shot\s*=\s*([^\s,;]+)/);
      if (!shotRawM) continue;
      // W7a 真机回放宏同时存在规范大写 OTS_CLOSE 与小写别名 ots_close；
      // 旧代码只查小写别名表，导致按钮导出的大写 recipe 副本在宏重导入时漏注入走位。
      const shotKey = normalizeShotKeyByTables(shotRawM[1]);
      if (shotKey !== 'OTS_CLOSE') continue;
      const suM = t.match(/subject\s*=\s*([^\s,;]+)/);
      const ovM = t.match(/over\s*=\s*([^\s,;]+)/);
      if (!suM || !ovM) continue;
      const recM = t.match(/\brecipe\s*=\s*([\w-]+)/);
      cuts.push({
        time: parseFloat(cm[1]), shotKey, subject: suM[1], over: ovM[1],
        explicitDist: /\bdist\s*=/.test(t) || /\bfov\s*=/.test(t),
        recipe: recM ? recM[1] : null,
        raw: t,
      });
    }
  }

  // 区间重叠 ⇒ 重叠起点起位置未知（保守）
  for (const c of chars.values()) {
    c.moves.sort((a, b) => a.t0 - b.t0);
    for (let k = 1; k < c.moves.length; k++) {
      if (c.moves[k].t0 < c.moves[k - 1].t1) {
        c.unknownFrom = c.unknownFrom == null ? c.moves[k].t0 : Math.min(c.unknownFrom, c.moves[k].t0);
      }
    }
  }

  /** 时刻 t 的位置；未知返回 null。 */
  const posAt = (c, time) => {
    if (!c || c.pos0 == null) return null;
    if (c.unknownFrom != null && time >= c.unknownFrom) return null;
    let p = c.pos0.slice();
    for (const m of c.moves) {
      if (time >= m.t1) { p = m.to.slice(); continue; }
      if (time >= m.t0) {
        const u = (time - m.t0) / (m.t1 - m.t0 || 1e-9);
        p = [m.from[0] + (m.to[0] - m.from[0]) * u, m.from[1], m.from[2] + (m.to[2] - m.from[2]) * u];
      }
      break;
    }
    return p;
  };
  const fmt = (n) => +Number(n).toFixed(2);
  /** 产出 walk 行文本。 */
  const walkLine = (t0, from, to) =>
    `${fmt(t0)}: walk path=${from.map(fmt).join(',')};${to.map(fmt).join(',')} speed=${OTS_TIGHT_WALK.SPEED}`;

  // —— 第二遍：逐 OTS_CLOSE cut 规划插入（按时间序，前一刀的插入进轨迹影响后一刀）——
  /** charId → 待插行列表 {t0, line} */
  const pending = new Map();
  cuts.sort((a, b) => a.time - b.time);
  for (const cut of cuts) {
    const cs = chars.get(cut.subject), co = chars.get(cut.over);
    if (!cs || !co) { out.skipped.push({ time: cut.time, shot: cut.shotKey, reason: 'char-missing' }); continue; }
    const strong = isStrongConvergenceRecipe(cut.recipe);
    // W6e：reverse_close 预设行带 recipe= 标记 ⇒ 即使行内有预设烘焙的 dist/fov，
    // 仍按“选择即强制”触发距离收敛；作者手写镜头（无 recipe=）仍尊重显式 dist/fov。
    if (cut.explicitDist && !strong) { out.skipped.push({ time: cut.time, shot: cut.shotKey, reason: 'explicit-dist-or-fov' }); continue; }
    const pS = posAt(cs, cut.time), pO = posAt(co, cut.time);
    if (!pS || !pO) { out.skipped.push({ time: cut.time, shot: cut.shotKey, reason: 'pos-unknown' }); continue; }
    const gap = Math.hypot(pO[0] - pS[0], pO[2] - pS[2]);
    if (!(gap > OTS_TIGHT_WALK.GAP_MAX)) { out.skipped.push({ time: cut.time, shot: cut.shotKey, reason: 'in-domain' }); continue; }

    // 需要消灭的间距 = gap − GAP_TARGET。双侧可达各走一半；单侧可达走全程。
    const need = gap - OTS_TIGHT_WALK.GAP_TARGET;
    const u = { x: (pO[0] - pS[0]) / gap, z: (pO[2] - pS[2]) / gap };
    /** 该角色能否在窗 (max(0,deadline−dist/SPEED), deadline) 内自由行走、并在
     *  deadline=cut−ARRIVE_MARGIN 前走完；可行返回 t0（第90轮：到位留提前余量，
     *  贴满 cut 会被帧调度抢跑 ⇒ camera_cut 读到未到位间距 ⇒ fov 落钳）。 */
    const feasible = (c, distMove) => {
      if (!(distMove > 1e-6)) return null;
      const deadline = cut.time - OTS_TIGHT_WALK.ARRIVE_MARGIN;
      if (!(deadline > 0)) return null;
      const t0 = Math.max(0, deadline - distMove / OTS_TIGHT_WALK.SPEED);
      if (t0 + distMove / OTS_TIGHT_WALK.SPEED > deadline + 1e-6) return null;
      const covered = (arr) => arr.some(iv => iv.t0 < deadline && iv.t1 > t0);
      if (covered(c.sits) || covered(c.moves)) return null;
      return t0;
    };
    const half = need / 2;
    let steps = null;
    if (strong) {
      // W6e 强力模式：优先让 subject 独走全程 need，其次让 over 独走全程；
      // 保证“其中一个人物多走一段”而不是两人各走一半；都不行再回落旧逻辑。
      const t0SFull = feasible(cs, need), t0OFull = feasible(co, need);
      if (t0SFull != null) {
        steps = [{ c: cs, id: cut.subject, from: pS, dir: 1, t0: t0SFull, distMove: need }];
      } else if (t0OFull != null) {
        steps = [{ c: co, id: cut.over, from: pO, dir: -1, t0: t0OFull, distMove: need }];
      }
    }
    if (!steps) {
      const t0S2 = feasible(cs, half), t0O2 = feasible(co, half);
      if (t0S2 != null && t0O2 != null) {
        steps = [
          { c: cs, id: cut.subject, from: pS, dir: 1, t0: t0S2, distMove: half },
          { c: co, id: cut.over, from: pO, dir: -1, t0: t0O2, distMove: half },
        ];
      } else {
        // 单侧回退：t0 必须按全程位移重算（复用半程 t0 会让 walk 拖过 cut，间距没到位）
        const t0S1 = feasible(cs, need);
        const t0O1 = t0S1 != null ? null : feasible(co, need);
        if (t0S1 != null) {
          steps = [{ c: cs, id: cut.subject, from: pS, dir: 1, t0: t0S1, distMove: need }];
        } else if (t0O1 != null) {
          steps = [{ c: co, id: cut.over, from: pO, dir: -1, t0: t0O1, distMove: need }];
        } else {
          out.skipped.push({ time: cut.time, shot: cut.shotKey, reason: 'no-mover' });
          continue;
        }
      }
    }

    for (const b of steps) {
      const to = [fmt(b.from[0] + u.x * b.dir * b.distMove), b.from[1], fmt(b.from[2] + u.z * b.dir * b.distMove)];
      const line = walkLine(b.t0, b.from, to);
      if (!pending.has(b.id)) pending.set(b.id, []);
      pending.get(b.id).push({ t0: b.t0, line });
      out.inserted.push({ char: b.id, time: b.t0, line });
      // 轨迹更新：后续 cut 的 posAt/冲突检查要看到这一刀的 walk
      b.c.moves.push({ t0: b.t0, t1: b.t0 + b.distMove / OTS_TIGHT_WALK.SPEED, from: b.from.slice(), to });
      b.c.moves.sort((a2, b2) => a2.t0 - b2.t0);
    }
  }

  if (!out.inserted.length) return out;

  // —— 第三遍：把待插行放进各自人物段末尾（解析侧按时间排序，段内位置无关）——
  // 第91轮：降序 lastLineIdx 插入——升序时先插前一段会让后一段的旧索引偏移，
  //   后插的行落到段内倒数位置（fight_30 实证：B 行插在 37.2/38.7 之间而非段尾），
  //   多行待插还会越段。降序保证前段尚未被后面的插入影响。
  const outLines = rawLines.slice();
  const targets = [...pending.entries()]
    .map(([id, rows]) => ({ idx: chars.get(id).lastLineIdx, rows }))
    .sort((a, b) => b.idx - a.idx);
  for (const tg of targets) {
    const rows = tg.rows.slice().sort((a, b) => a.t0 - b.t0);
    outLines.splice(tg.idx + 1, 0, ...rows.map(r => r.line));
  }
  out.changed = true;
  out.text = outLines.join('\n');
  return out;
}

// 各景别的**取景语义**（侧方位、是否需要推镜过渡）。本表不含机位归属。
// ★ r245：加 export 使其可被 mappings/2to3 独立引用（原私有 const，外部无法导入）
// ★ 第82轮·D1（2026-12-14）：删除本表的 subject 与 over 两个字段。
//   病灶：它们是第二份机位归属，与分析器算出的 cam.type 各说各话。
//   实测后果：4 个过肩全部 subject=B over=A ⇒ 越轴、主体恒为同一人。
//   铁律：同一概念不许两张表。归属改由 resolveShotSubject() 单一出口计算。
//   本表剩下的只有「看哪里」之外的取景维度：az（侧方位角）、pushIn（是否推镜过渡）。
export const SHOT_FRAMING = Object.freeze({
  EXTREME_WIDE:     {},
  WIDE:             { pushIn: true },
  MEDIUM_WIDE:      {},
  MEDIUM:           {},
  MEDIUM_CLOSE_UP:  {},
  CLOSE_UP:         {},
  EXTREME_CLOSE_UP: {},
  OVER_SHOULDER:    {},
  OTS_CLOSE:        {},   // 第86轮过肩拆分：取景语义同过肩（无侧方位、无推镜）
  OTS_WIDE:         {},
  LOW_ANGLE:        {},
  HIGH_ANGLE:       {},
  BIRD_EYE:         {},
  POV:              {},
  MACRO:            {},
  PROFILE:          { az: '1.57' },
  INSERT:           {},
});

// 单人景别的集合：这些景别只拍一个人，主体取值必须是 A 或 B，不能是 center。
// 用途：resolveShotSubject 判定「本景别是否需要单人归属」。
const SINGLE_SUBJECT_SHOTS = new Set([
  'MEDIUM_CLOSE_UP', 'CLOSE_UP', 'EXTREME_CLOSE_UP',
  'POV', 'MACRO', 'PROFILE', 'INSERT',
]);

/**
 * 机位归属单一出口（第82轮·D1）。
 *
 * 为什么需要它：改动前归属散在两处——`SHOT_FRAMING` 写死一份，分析器 `cam.type` 算一份。
 * 两者冲突时以写死的为准，于是过肩永远同一方向。本函数把归属收敛成唯一计算点。
 *
 * 取值来源优先级（由调用方合并后作为 hint 传入）：
 *   1. 分镜行 `（subject=A over=B）` 的 subject（用户或 1→2 显式给定）。
 *   2. 分析器 `cam.type`（1→2 生成分镜时算出的机位归属）。
 *   3. 本函数缺省值（过肩 B、单人 A）——保证与改前产物逐字节一致。
 *
 * @param {string} shotKey 大写景别键（如 'OVER_SHOULDER' / 'CLOSE_UP' / 'WIDE'）
 * @param {string|null} hint 归属提示。接受分析器 cam.type 的全部取值：
 *   `'A'` ⇒ 拍 A；`'B'` / `'reverse_B'` ⇒ 拍 B；`establish`/`closing`/`center`/空 ⇒ 无提示。
 * @returns {{subject: string, over: string|null}} subject 为 'A'/'B'/'center'；over 仅过肩有值
 */
export function resolveShotSubject(shotKey, hint) {
  // hint 归一化（与 cinematic-analyzer._calculateCameraPosition 的 filmingB 判定同口径：
  // `cam.type` 含 'B' 即拍 B）。值域封闭，取自 _phaseAlignedCameraPlan 的 type 赋值处：
  // 'A' / 'B' / 'reverse_B' / 'establish' / 'closing'。
  // reverse_B 也拍 B——它只表达「反向机位」，不改变拍谁。两个写法归一到一处，
  // 避免「同一概念两张表」（第77轮踩过：reverse_B 与 B 被当不同人）。
  const h = (hint === 'A') ? 'A'
    : (hint === 'B' || hint === 'reverse_B') ? 'B'
      : null;
  if (isOverShoulderKey(shotKey)) {
    // 过肩必有两人：subject 是主体（被拍者），over 是过肩者（背对镜头者）。
    // 只给 subject 一侧即可推出另一侧，因此 over 不独立成源。
    // ★ 第86轮：过肩三键（OVER_SHOULDER/OTS_CLOSE/OTS_WIDE）同走本分支。
    const subject = h || 'B';
    return { subject, over: subject === 'A' ? 'B' : 'A' };
  }
  if (SINGLE_SUBJECT_SHOTS.has(shotKey)) {
    return { subject: h || 'A', over: null };
  }
  // ★ 第101轮 W2：非单人/非过肩景别不再回 'center'。
  //   病灶：'center' 是 A/B 中点（cinematic.js:_subjectPosition），不是任何人物锚点——
  //   生成端每落一条 subject=center，镜头就指不到人物锚点（空镜根因之一）。
  //   修法：有 hint 用 hint，无 hint 落领衔主体 'A'（与单人或过肩缺省同口径）。
  //   手写宏/预设仍可显式写 subject=center（语法与执行层语义不动）。
  return { subject: h || 'A', over: null };
}

/**
 * 根据镜头类型推断专业的镜头运动
 * 增强版：支持正反打、推拉、环绕等电影级镜头
 */
function _inferCinematicCamera(shotType, angle, distance, explicit, camY, camDist, startT, shotDur, hasFight, trajectory, elevRad, dimSuffix = '', anchor = null, anchorExplicit = false, subjectHint = null) {
  const events = [];
  // ★ 第84轮：本镜落的景别字典键（'OVER_SHOULDER' 等），供下游运镜通道判断
  //   「该不该用运镜事件替换取景事件」。只在景别分支里赋值；环绕/升降/动作覆盖保持 null。
  let resolvedShotKey = null;

  // 视角语义：分镜的「俯视/仰视」显式传给宏 view=high/low，平视默认 level（引擎按视角覆盖机位高度）
  const viewSuffix = (typeof angle === 'number' && angle < 0) ? ' view=high' : (typeof angle === 'number' && angle > 0) ? ' view=low' : '';
  // ★ r243 方向4 · 距离槽位回写：仅当分镜显式给出「距离N」才写 dist=（默认 12 不写，
  //   避免给每个静态镜头硬塞距离；cut/shot 事件保留机位距离，cut-player 往返不丢）。
  const distSuffix = explicit ? ` dist=${(+distance).toFixed(1).replace(/\.0$/, '')}` : '';
  // ★ r249 框架8/10 · 显式俯仰弧度（正=俯负=仰，来自分镜「俯N度」）：写进取景事件 elev=，
  //   引擎 Math.sin(elev) 直接消费；无显式度数为 null（不臆造默认俯仰）。
  const elevSuffix = (typeof elevRad === 'number' && Number.isFinite(elevRad))
    ? ` elev=${elevRad.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}` : '';

  // 电影取景语义：静态景别用 cut shot=<景别> subject=<主体>（引擎按主体实时位置取景，
  // 不再吐出翻译层预先算好的死坐标）；连续运动（环绕/升降/推拉摇跟随）保留 orbit/move。
  // 景别判断改为查 shot-lexicon 技巧对照表（中文景别名 → 大写 key → 宏英文小写 shot 值），
  // 消除手写中文 case 的「残缺对照」。
  if (shotType === '环绕') {
    // 环绕镜头：围绕角色旋转（连续运动，保留 orbit）
    events.push(`${startT}: orbit center=0,17,0 radius=${Math.round(camDist)} height=${Math.round(camY)} dur=${shotDur.toFixed(1)} angle=0`);
  } else if (shotType === '升降') {
    // 升降镜头：从低角度过渡到高角度（低/高两个景别语义，引擎平滑插值）
    // ★ 第101轮 W2：subject 由 center（中点）改落真实主体 + 默认锚点（low/high → head）。
    const lead = subjectHint || 'A';
    const upAnchor = defaultAnchorForShot('low');
    events.push(`${startT}: cut shot=low subject=${lead}${upAnchor ? ` anchor=${upAnchor}` : ''}${distSuffix}`);
    events.push(`${(startT + shotDur * 0.5).toFixed(1)}: shot shot=high subject=${lead}${upAnchor ? ` anchor=${upAnchor}` : ''} dur=${(shotDur * 0.5).toFixed(1)}${distSuffix}`);
  } else if (shotType === '动作覆盖') {
    // 动作场景：侧面机位（方位角 90°）展现动作幅度，辅以环绕
    // ★ 第101轮 W2：subject=center → 真实主体 + medium_wide 默认锚点（upper）。
    const lead = subjectHint || 'A';
    const actAnchor = defaultAnchorForShot('medium_wide');
    events.push(`${startT}: cut shot=medium_wide subject=${lead}${actAnchor ? ` anchor=${actAnchor}` : ''} az=1.57${viewSuffix}${elevSuffix}${distSuffix}`);
    if (shotDur > 2) {
      events.push(`${(startT + 1).toFixed(1)}: orbit center=0,17,0 radius=8 height=16 dur=${Math.min(shotDur - 1, 3).toFixed(1)} angle=1.57`);
    }
  } else {
    // 景别推断：中文景别名 → SHOT_LEXICON 大写 key → 宏英文小写 shot 值
    const shotKey = resolveShotKeyByChinese(shotType);
    resolvedShotKey = shotKey;
    if (shotKey) {
      const macroShot = SHOT_MACRO_SHOT[shotKey];
      const framing = SHOT_FRAMING[shotKey] || {};
      // ★ 第82轮·D1：机位归属不再读 SHOT_FRAMING（该表已删 subject/over）。
      //   单一出口 resolveShotSubject(shotKey, subjectHint)，hint 由调用方合并
      //   「分镜行 subject= 」与「分析器 cam.type」后传入；无 hint 时取缺省值，
      //   与改前产物逐字节一致（过肩 B/A、单人 A、群像 center）。
      const _own = resolveShotSubject(shotKey, subjectHint);
      // ★ 第33轮·工单F：分镜描述文本命中锚点（matchAnchorFromText(desc)）→ 追加 anchor=。
      //   【零回归】描述无部位词 ⇒ anchor 为 null ⇒ 后缀空串，行文本逐字节不变。
      //   【只挂静态取景行】orbit/move/升降/动作覆盖分支不挂（绝对世界机位，锚点无主或
      //   属运动语义）；OVER_SHOULDER 不挂——执行层 OTS 分支早退忽略锚点（工单D 同口径）。
      //   【启发式边界】「她看着他的眼睛」这类跨人物指代，锚点落在取景主体（_own.subject）
      //   身上，可能是 A 也可能是 B——分镜未指明归属时按主体处理，注释留痕。
      //   ★ 第37轮·工单L4：条件补 `|| anchorExplicit`。第33轮曾一律不给过肩写 anchor，
      //   理由是「执行层 OTS 分支早退忽略锚点」——那是**执行层缺陷**，本轮已修
      //   （resolveShotPose 的 OTS 分支现在覆盖 lookAt）。但只放行**显式**锚点：
      //   desc 动作派生（耸肩/摇头）写进过肩会把构图从「越过肩看对方」拉走。
      // ★ 第101轮 W2：三级缺省锚点 —— 显式(分镜 锚点=) > 描述部位词(matchAnchorFromText，已合并在
      //   anchor 入参) > SHOT_DEFAULT_ANCHOR[shotKey]（W1 单一真源）。角色主体行一律带 anchor=，
      //   把「镜头指向人物哪个锚点」显式写进宏（数值与 SHOT_LOOK_HEIGHT 同义，构图零漂移）。
      //   过肩同样可带：OVER_SHOULDER/OTS_CLOSE 默认 head（1.68=LOOK_EYE）、OTS_WIDE 默认 full（0.97=LOOK_MID）。
      // ★ 第101轮 W2（Bug 修正）：过肩仍守第37轮 L4 口径——desc 派生（如「过肩」字面含「肩」
      //   命中 matchAnchorFromText→shoulder）不进过肩构图，只采信显式锚点 anchorExplicit；
      //   显式与派生都缺时再回落 SHOT_DEFAULT_ANCHOR（OTS→head）。非过肩保持 显式>派生>默认。
      const defAnchor = defaultAnchorForShot(shotKey);
      const allowedAnchor = anchor && (!isOverShoulderKey(shotKey) || anchorExplicit) ? anchor : null;
      const anchorUsed = allowedAnchor || defAnchor;
      const anchorSuffix = anchorUsed ? ` anchor=${anchorUsed}` : '';
      if (shotType === '反应' || shotType === '反应镜头') {
        // 反应镜头：特写档，但切向 B 的面部（区别于正打的 A）
        events.push(`${startT}: cut shot=${macroShot} subject=B${anchorSuffix}${viewSuffix}${elevSuffix}${distSuffix}`);
      } else if (isOverShoulderKey(shotKey)) {
        // 过肩：从 over 那人身后越过其肩拍 subject（外反打）
        // ★ 第86轮：过肩三键同走本分支（ots/ots_close/ots_wide 都发射 subject= over=）。
        // ★ 第82轮·D2.4：本行**不写 dist=**，后退量交给求解器按两人实际间距算。
        //   改前写 `dist=2.6`（SHOT_DISTANCE.OVER_SHOULDER 的系统默认值），
        //   与实测间距 4 相撞 ⇒ 求解器把后退量夹到下限 ⇒ 机位穿进过肩者躯干。
        //   这里是「系统默认值伪装成用户显式值」的典型，必须断根：
        //   分镜行的「距离」槽是给人看的提示，不是过肩构图的输入。
        //   需要显式控制距离的场合（出图探针、手工宏），直接在宏里写 dist=，
        //   求解器按 D2.2/D2.3 的两种解释处理。
        events.push(`${startT}: cut shot=${macroShot} subject=${_own.subject} over=${_own.over}${anchorSuffix}${viewSuffix}${elevSuffix}`);
      } else {
        const az = framing.az ? ` az=${framing.az}` : '';
        events.push(`${startT}: cut shot=${macroShot} subject=${_own.subject}${az}${anchorSuffix}${viewSuffix}${elevSuffix}${distSuffix}`);
        if (framing.pushIn && shotDur > 3) {
          // 建立镜头：硬切远景 → 缓慢推近（用「景别过渡」表达推镜，引擎平滑插值机位）
          const pushAnchor = anchor || defaultAnchorForShot('medium');
          events.push(`${(startT + 1.5).toFixed(1)}: shot shot=medium subject=${subjectHint || _own.subject}${pushAnchor ? ` anchor=${pushAnchor}` : ''}${viewSuffix}${elevSuffix}${distSuffix} dur=${Math.max(2, shotDur - 1.5).toFixed(1)}`);
        }
      }
    } else {
      // 未识别景别：console.warn 留痕 + 回落 medium（禁止静默回落不留痕；
      // 注：不能写 # 注释行，因 _sanitizeCameraEvents 会把它当 0 时长事件滤掉，痕会被吞）
      console.warn(`[景别推断] 未识别景别「${shotType}」→ 回落 medium`);
      const fbAnchor = defaultAnchorForShot('medium');
      events.push(`${startT}: cut shot=medium subject=${subjectHint || 'A'}${fbAnchor ? ` anchor=${fbAnchor}` : ''}${viewSuffix}${elevSuffix}${distSuffix}`);
    }
  }

  // 镜头克制原则：静态景别已用 cut/shot 定机位，到此为止——「到位→稳定→切下个镜头」。
  // 不再叠加次级 orbit/move 漂移，避免与取景语义抢 activeAction 造成抖动。

  // ★ 第253轮 L2 · 泛化横摇词集（**显式登记**，取代裸 `includes('摇')`）。
  //
  // 为什么不能用裸 `includes('摇')`：那是拿一个单字碰运气——「摇臂升起」含「摇」、
  //   只因 matchRigByText 排在前面才没误吞，属**顺序依赖**，改一下次序就爆。
  // 为什么不能直接删掉泛化摇：分镜文本常只写「摇镜 / 微摇」而不给左右方向，
  //   此时**无方向信息** ⇒ 泛化横摇（机位固定、lookAt 左扫到右）是「表达形式的必然结果」，
  //   比静默丢掉强。有方向时（「左摇」「右摇」「快速横摇」）由 RIG_LEXICON alias 精确命中，
  //   走上面的 rig 分支，不会退化。
  const PAN_SWEEP_WORDS = ['摇镜', '横摇', '微摇', '环视', '扫视', '摇动'];

  // ★ 第253轮 L2 · 「显式无运镜」词集。这些词**不是缺口**，是用户明确说「机位不动」，
  //   旧代码 `MOVE_MAP[effMove] || '固定机位'` 的兜底值也是它 ⇒ 不应 warn（否则每次
  //   静态镜头都刷一条告警，把真缺口淹掉）。
  // ★ 第69轮：词表上移到 shot-lexicon 单一真源（1→2 接管与这里共用），本行原私有定义删除。

  let moveSuffix = '';   // HANDHELD 通道的运动质感后缀（与 dimSuffix 拼接）
  if (trajectory) {
    // ★ 第253轮 L2 · **单一权威入口** resolveMoveExpression（按 CAMERA_MOVES[k].type 分三通道）。
    //
    // 被它取代的三段散判，病灶逐条（都是「例子当方法论」）：
    //   ① `includes('跟随') || includes('跟移')` —— 而权威表 CAMERA_MOVES.TRACKING.name 是
    //      **「跟踪镜头」**，两个词都不在 name 里 ⇒ 这条分支是靠历史偶然输入活着的补丁
    //      （第244轮为接住旧 MOVE_MAP 的「跟移」而加），与权威表脱节。
    //   ② `includes('摇')` 单字碰运气（见 PAN_SWEEP_WORDS 注释）。
    //   ③ **HANDHELD（type=shake）从来没有任何分支** ⇒ 「手持」语义 100% 静默丢失。
    //      这是投影缺口，本轮已补：运动质感走 support 维度，不覆盖机位事件。
    const mv = resolveMoveExpression(trajectory);
    // ★ 第84轮：过肩取景不可被运镜通道整条替换。rig / follow / 泛化横摇 三通道都是
    //   「清空 events 再换一条运镜事件」——对普通景别是换机位语法；对过肩会把
    //   over= 与 subject= 一起清掉（实测：过肩行「跟踪镜头」→ follow 行，过肩蒸发）。
    //   运镜事件不带 over= ⇒ 执行层 resolveShotPose 的过肩分支进不去 ⇒ 整镜退回非过肩。
    //   处置：过肩镜保留取景事件，丢弃运镜替换，并 warn 留痕（不静默）。
    const otsKeepsFraming = () => {
      if (!isOverShoulderKey(resolvedShotKey)) return false;
      console.warn(`[运镜推断] 过肩镜头携带轨迹词「${trajectory}」：保留过肩取景，丢弃运镜替换事件`);
      return true;
    };
    if (mv && mv.channel === 'rig') {
      // 命中 20 种 rig 运镜 → `rig rig=<key>`（引擎 rigTrajectoryV2 精确执行），
      //   保留 pan_left vs arc vs whip_pan 的语义差异（关键词 if-else 只能笼统 orbit）。
      if (otsKeepsFraming()) {
        // 过肩取景优先：见 otsKeepsFraming 注释。
      } else {
        events.length = 0;
        // ★ 第34轮·工单I：rig 是执行层已消费 anchor 的三类之一（另两类 cut/shot），
        //   但本处此前恒 `subject=center` 且不带 anchor ⇒ 「推近看他眼神」的 rig 行丢构图。
        //   部位锚点必然归属某个具体角色，`center`（双人中点）无法承载 ⇒ 有锚点时主体收敛到 A。
        //   无锚点 ⇒ 输出与旧版逐字节一致（subject 仍 center、无 anchor 段）。
        // ★ 第88轮：归属收口——'A' 是硬编码，锚点归属角色应采信 subjectHint（第82轮 D1
        //   双键齐备的权威归属）。subjectHint=null ⇒ 兜底 'A'，与旧版逐字节一致（零回归）。
        // ★ 第101轮 W2：主体一律落真实角色（不再 center），锚点 = 显式 > 默认。
        const rigSubject = subjectHint || 'A';
        const rigAnchorUsed = anchor || defaultAnchorForShot(resolvedShotKey);
        const rigAnchor = rigAnchorUsed ? ` anchor=${rigAnchorUsed}` : '';
        events.push(`${startT}: rig rig=${mv.rig} subject=${rigSubject} dur=${shotDur.toFixed(1)}${rigAnchor}`);
      }
    } else if (mv && mv.channel === 'follow') {
      // 第三人称跟随偏移（引擎锁定主体）—— 非 rig 运镜。
      // ★ 第88轮：target=A 是硬编码。跟随主体应采信 subjectHint（谁是被拍主体就跟谁）。
      //   subjectHint=null ⇒ 兜底 'A'，与旧版逐字节一致（零回归）。
      if (!otsKeepsFraming()) {
        events.length = 0;
        events.push(`${startT}: follow target=${subjectHint || 'A'} offset=12,10,12`);
      }
    } else if (mv && mv.channel === 'support') {
      // 运动质感（HANDHELD, type=shake）—— 非 rig ⇒ **不覆盖机位事件**，改作后缀追加。
      // 仅当 shot 未显式给 support 时追加，避免与 dimSuffix 里已有的 `support=` 打架。
      if (!/\bsupport=/.test(dimSuffix)) moveSuffix = ` support=${mv.support}`;
    } else if (PAN_SWEEP_WORDS.some(w => trajectory.includes(w))) {
      // 泛化横摇（无左右方向信息的必然结果）：机位固定，视线从左扫到右。
      if (!otsKeepsFraming()) {
        events.length = 0;
        events.push(`${startT}: move to=0,${Math.round(camY)},${Math.round(camDist)} lookAt=-3,17,0 dur=${(shotDur * 0.5).toFixed(1)}`);
        events.push(`${(startT + shotDur * 0.5).toFixed(1)}: move to=0,${Math.round(camY)},${Math.round(camDist)} lookAt=3,17,0 dur=${(shotDur * 0.5).toFixed(1)}`);
      }
    } else if (NO_MOVE_WORDS.some(w => trajectory.includes(w))) {
      // 显式「固定机位」= 合法无运镜表达，**不是缺口** ⇒ 不 warn、不改 events。
    } else {
      // ★ 未命中任何通道 ⇒ **warn 留痕**，不静默丢弃。
      // 已知未命中 = CRANE_DOWN「降镜头」（RIG_MOVES_20 无 crane_down 键，见 MOVE_TYPE_TO_EXPR 缺口①）
      //   与无别名支撑的自由文本词（「升降」「缓慢推进」「横移」等）。
      console.warn(`[运镜推断] 轨迹词「${trajectory}」未命中任何执行通道 ⇒ 本镜头不产运镜事件`);
    }
  }

  // ★ r252·问题3：lens/support/relation 维度后缀统一挂到本镜头全部事件行（含 rig/follow/move 替换分支）。
  return events.map(e => e + dimSuffix + moveSuffix);
}

// ============================================================
// 3 → 2：宏语言 → 分镜脚本
// ============================================================

export function macroToStoryboard(macroText) {
  if (!macroText || !macroText.trim()) return '';

  // ★★★ 第227轮（A3）：解析段改走 `parseMacroLanguage`（唯一真值解析器）───────
  //   删除本函数自写的**第二套** section 解析（原 :2574-2601，与 `macro-system.js:54` 重复）。
  //   三项收益（均有实测依据）：
  //   ① 字段完整：原正则只取「时间: 类型」，duration/target/path/rig/relation/lens/view/support 全丢；
  //   ② shotType 归一：原 `shotNames` 只有小写键 ⇒ `shot=远景` / `shot=WIDE` **静默回落「中景」**
  //      （第227轮实测确证：parseMacroLanguage 原样返回 `wide`/`远景`/`WIDE` 三态，而 shotNames 只认小写）。
  //      现经 SHOT_MACRO_SHOT + resolveShotKeyByChinese 三态归一；
  //   ③ 场景参数不再从拼文本里正则抠 `type=`，直接用 bd.scene 结构化字段。
  let bd;
  try {
    bd = parseMacroLanguage(macroText);
  } catch (e) {
    return '';
  }
  bd = bd && typeof bd === 'object' ? bd : {};

  // 生成分镜
  const shots = [];
  let shotNum = 1;
  // ★ 第90轮·11-U2：动作中文名表由注册表单一真源动态派生（63/63），废除 22 项手抄表。
  //   label 取 getActionMeta(k).cn[0]（第210轮标准语言表首位 = 标准用语）；无 cn 的键回落 type 原文。
  //   22→63 全量对齐实测差异仅 4 键：idle 站立→待机、look_around 环顾四周→环顾、face 转向→面向、
  //   stretch 伸展身体→伸展（其余 18 键逐字一致）；判据基准无旧词断言（第90轮核实）。
  //   其余三处动作中文名表（reverse-parse 的 ACTION_CN / translation-engine 的 ACTION_VOCABULARY 等）
  //   收敛治理仍按第227轮登记另立工单，本键只治 3→2 方向的消费点（下方 :3232/:3272 两处）。
  const actionNames = Object.fromEntries(
    ACTION_TYPE_KEYS.map(k => [k, (getActionMeta(k) && getActionMeta(k).cn && getActionMeta(k).cn[0]) || k])
  );
  // ★ 第227轮登记（历史存档）：actionNames 曾是「≥4 处动作中文名表」之一，已于第90轮·11-U2
  //   收敛为注册表派生；其余表的收敛治理另立工单。

  // 电影取景语义（宏 shot=景别）→ 分镜景别中文
  // ★ 第186轮·缺陷①：medium_wide 的「全景」与 SHOT_ALIAS「全景→WIDE」相左，改回 SHOT_LEXICON 的 cn「中远景」
  // ★ r245·方向6：补 macro/profile/insert 三个宏小写值（原缺，toMacroShotKey 落空后统一回落「中景」，
  //   微距/侧面/插入镜头被错标成中景）。措辞取 SHOT_LEXICON.cn，不另造词。
  const shotNames = {
    wide: '远景', extreme_wide: '大远景', medium_wide: '中远景', medium: '中景',
    medium_close: '中近景', close: '特写', chest_close: '胸顶超近景', extreme_close: '大特写',
    ots: '过肩', pov: '主观视点', low: '仰角', high: '俯角', low_angle: '仰拍', high_angle: '俯拍',
    bird_eye: '鸟瞰',
    macro: '微距', profile: '侧面', insert: '插入镜头'
  };
  // ★ 第63轮（11号工单）：补 chest_close / low_angle / high_angle 三键。
  //   原表 15 键缺这 3 个（第59轮 P1 补登记 CHEST_CLOSE 时只改了 SHOT_MACRO_SHOT 出口，
  //   没改本表入口）⇒ 3→2 回推时 toMacroShotKey 命中 'chest_close'/'low_angle'/'high_angle'
  //   但本表查不到 → :3188 硬回落「中景」（注释宣称留痕，实际无痕）。16 个注册表景别
  //   13 个此前正确回显，唯这 3 个静默降级。措辞取 prompt-kb/camera.json 真源：
  //   chest_close=胸顶超近景、low_angle=仰拍、high_angle=俯拍。
  const camNames = { move: '推拉', orbit: '环绕', follow: '跟随', stop: '静止' };
  const viewMap = { wide: '俯视', extreme_wide: '俯视', bird_eye: '俯视', high: '俯视', low: '仰视',
    low_angle: '仰视', high_angle: '俯视' };

  /**
   * 景别原始值 → 小写宏 key。吃三态：中文别名 / 大写规范名 / 小写宏 key。
   * ★ 都不认时返回 null，由调用方回落 'medium' 并**留痕**（不静默显示成别的景别）。
   */
  const toMacroShotKey = (raw) => {
    if (raw == null || raw === '') return null;
    const s = String(raw).trim();
    if (SHOT_MACRO_SHOT[s]) return SHOT_MACRO_SHOT[s];          // 大写规范名（WIDE…）
    const up = resolveShotKeyByChinese(s);                       // 中文/别名（远景、全景、大全景…）
    if (up && SHOT_MACRO_SHOT[up]) return SHOT_MACRO_SHOT[up];
    return shotNames[s] ? s : null;                              // 已是小写宏 key
  };

  // ── 动作流：来自 bd.characters（带 duration/target，原实现全丢）───────────
  const allActions = [];
  for (const c of (Array.isArray(bd.characters) ? bd.characters : [])) {
    if (!c) continue;
    for (const a of (Array.isArray(c.actions) ? c.actions : [])) {
      if (!a || typeof a.time !== 'number' || !a.type) continue;
      allActions.push({
        time: a.time, type: a.type, who: c.id,
        duration: typeof a.duration === 'number' ? a.duration : null,
        intensity: typeof a.intensity === 'number' ? a.intensity : null,
        target: a.target != null ? a.target : null,
      });
    }
  }
  allActions.sort((a, b) => a.time - b.time);

  // ── 运镜名：宏里 move/orbit/follow 行的 `trajectory=` ────────────────────
  //   ★ 第232轮：改从 **解析结果**（bd.camera[].trajectory）取，不再用原始文本正则扫一遍。
  //     原注释称「parseCameraLine 刻意不解析 trajectory=（加了会被 Q5 判为死字段）」——
  //     那是因为当时只有解析、没有序列化与消费者。第232轮补齐另外两半后（序列化 + 此处消费），
  //     该键不再是死字段，Q5 也随之认可。少一套正则、字段有了真消费者。
  const trajByTime = new Map();
  for (const cam of (Array.isArray(bd.camera) ? bd.camera : [])) {
    if (cam && cam.trajectory && (cam.type === 'move' || cam.type === 'orbit' || cam.type === 'follow')) {
      trajByTime.set(cam.time, cam.trajectory);
    }
  }

  // ── 镜头流：来自 bd.camera ─────────────────────────────────────────────
  //   cut/shot 建立镜头骨架；move/orbit/follow/rig 作为运动附加挂到前一镜头。
  //   ★ r243 方向6：补采 distance/azimuth/elevation/lens/support/relation（原仅留 shotType/view），
  //     rig/orbit 事件原被整体忽略，现把运镜 cn / 环绕半径挂到前一镜头轨迹。
  //
  // ★ 组D·3→2 展开：汇流组主节点（type=group/converge）与 lane>0 副本镜头（F1-F4）
  //   不进普通 camShots——它们在循环结束后统一展开成「镜头N/F1..F4」独立子行
  //   （见下方 mergedCamShots 之后的 buildComboEntries 段）。
  const camShots = [];
  const comboGroups = [];   // {time, duration, group}
  const comboLanes = [];    // {time, lane, shotType, subject, over, duration, copyOf}
  for (const cm of (Array.isArray(bd.camera) ? bd.camera : [])) {
    if (!cm || typeof cm.time !== 'number' || !cm.type) continue;
    // ★ 组D：汇流组主节点 → 记录窗口，不单独成镜（其内容由 4 条 lane 副本展开）
    if (cm.type === 'group' || cm.type === 'converge') {
      comboGroups.push({
        time: cm.time,
        duration: typeof cm.duration === 'number' ? cm.duration : null,
        group: cm.group || null,
      });
      continue;
    }
    // ★ 组D：lane>0 副本镜头（F1-F4）→ 收进 comboLanes，稍后展开为带 F 标记的独立行
    //   subject/over 从宏字段原样提取，不硬编码镜头内容。
    if ((cm.type === 'cut' || cm.type === 'shot') && Number(cm.lane) > 0) {
      comboLanes.push({
        time: cm.time,
        lane: Number(cm.lane),
        shotType: cm.shotType || '',
        subject: cm.subject || null,
        over: cm.over || null,
        duration: typeof cm.duration === 'number' ? cm.duration : null,
        copyOf: cm.copyOf || null,
      });
      continue;
    }
    if (cm.type === 'cut' || cm.type === 'shot') {
      const shotKey = toMacroShotKey(cm.shotType);
      const shotName = shotKey ? (shotNames[shotKey] || '中景') : '中景';
      // ★ r252·问题4：宏 elev 语义为弧度（引擎 Math.sin(elev) 直接消费）。先归一化到
      //   [-π,π] 再判正负/换算度数；超出一圈（如 elev=12rad≈688°）直接 ×180/π 会出「俯688度」。
      //   elevPresent：显式给过 elev（含 0）；elevN：归一化后 ≈0 记 0，未给过记 null。
      let elevPresent = false;
      let elevN = null;
      if (typeof cm.elevation === 'number' && Number.isFinite(cm.elevation)) {
        elevPresent = true;
        let x = cm.elevation % (2 * Math.PI);
        if (x > Math.PI) x -= 2 * Math.PI;
        else if (x < -Math.PI) x += 2 * Math.PI;
        elevN = Math.abs(x) > 1e-3 ? x : 0;
      }
      // 视角：显式 view 优先；无 view 时由归一化 elev 正负推俯仰；都无则回落景别默认视角
      let viewDir = cm.view === 'low' ? '仰视'
        : cm.view === 'high' ? '俯视'
        : (elevPresent
          ? (elevN > 0 ? '俯视' : elevN < 0 ? '仰视' : '平视')
          : (viewMap[shotKey || 'medium'] || '平视'));
      // 方位角 ≈90°（π/2）→ 侧面观察，并入视角槽（不新开槽位）；
      // r245：景别名本身已是「侧面」(profile) 时不再重复前缀，避免「侧面·侧面平视」
      const isSide = typeof cm.azimuth === 'number' && Math.abs(Math.abs(cm.azimuth) - Math.PI / 2) < 0.2;
      if (shotName !== '侧面' && isSide) {
        viewDir = `侧面${viewDir}`;
      }
      // ★ r249 框架12：az/elev 数值回显（弧度→度，保留定性词，数值另挂 viewNum）。
      //   elev>0 俯 / elev<0 仰；az 仅在侧方位（≈90°）回显「侧N度」，其余方位不臆造定性词。
      //   ★ r252·问题4：用归一化后的 elevN 换算，不再用原始弧度直乘。
      const viewNumParts = [];
      if (elevN !== null && elevN !== 0) {
        const ed = Math.round(Math.abs(elevN) * 180 / Math.PI);
        viewNumParts.push(elevN > 0 ? `俯${ed}度` : `仰${ed}度`);
      }
      if (isSide) {
        const ad = Math.round(Math.abs(cm.azimuth) * 180 / Math.PI);
        viewNumParts.push(`侧${ad}度`);
      }
      camShots.push({
        time: cm.time,
        name: shotName,
        viewDir, viewNum: viewNumParts.join(' '), motion: '', dur: cm.duration,
        distance: typeof cm.distance === 'number' ? cm.distance : null,
        // lens/support/relation：分镜自由文本无独立槽位，括注保留（不丢弃，见输出行拼装）
        // ★ 第36轮·工单L4：anchor 同上——旧实现连读都不读 cm.anchor，宏里的锚点在 3→2 整条蒸发。
        extras: {
          lens: cm.lens || null, support: cm.support || null, relation: cm.relation || null,
          anchor: cm.anchor || null,
        },
        shotKeyResolved: shotKey,          // 供留痕（未解析出时调用方可观测）
      });
    } else if (cm.type === 'rig') {
      // 独立 rig 运镜事件：原被忽略 → 取 RIG_LEXICON cn 挂到前一镜头轨迹（累积不覆盖）
      const lex = cm.rig ? lookupLexicon(cm.rig) : null;
      const motionName = (lex && lex.cn) || cm.rig || '运镜';
      if (camShots.length > 0) {
        const last = camShots[camShots.length - 1];
        last.motion = last.motion ? `${last.motion}，${motionName}` : motionName;
        // ★ 第36轮·工单L4：rig 是执行层消费 anchor 的三类之一（推近对准头/环绕绕头），
        //   运镜中心同样要回写，否则「推近看他眼神」在往返后退化成「推向躯干」。
        if (cm.anchor && !last.extras.anchor) last.extras.anchor = cm.anchor;
      }
    } else if (cm.type === 'orbit') {
      // 环绕事件：原被忽略 → 挂前一镜头；带半径时写进轨迹（环绕(半径N)），累积不覆盖
      let motionName = trajByTime.get(cm.time) || '环绕';
      if (typeof cm.radius === 'number') motionName = `环绕(半径${cm.radius})`;
      if (camShots.length > 0) {
        const last = camShots[camShots.length - 1];
        last.motion = last.motion ? `${last.motion}，${motionName}` : motionName;
        if (cm.anchor && !last.extras.anchor) last.extras.anchor = cm.anchor;
      }
    } else if (cm.type === 'move' || cm.type === 'follow') {
      const motionName = trajByTime.get(cm.time) || cm.rig || camNames[cm.type] || cm.type;
      if (camShots.length > 0) {
        const last = camShots[camShots.length - 1];
        last.motion = last.motion ? `${last.motion}，${motionName}` : motionName;
        // follow 的锚点挂 target；move 的锚点必须有 subject（无主执行层忽略），回写后由 2→3 重新判。
        if (cm.anchor && !last.extras.anchor) last.extras.anchor = cm.anchor;
      } else {
        // r244·方向6：运动事件作为首条镜头（无前置 cut/shot 可挂）时，建中性中景锚点，
        // 否则跟移/推拉整条静默丢失（2→3 裸发 follow、3→2 回读即踩此坑）。
        camShots.push({
          time: cm.time, name: '中景', viewDir: '平视', motion: motionName,
          dur: cm.duration, distance: null,
          extras: { lens: null, support: null, relation: null, anchor: cm.anchor || null },
          shotKeyResolved: null,
        });
      }
    }
    // fade_in / fade_out 是过渡效果，不是镜头，跳过
  }
  camShots.sort((a, b) => a.time - b.time);

  // 合并同时间点的 cut + shot（hard cut 建立机位 → shot 平滑推/拉，如"远景推近到中景"）
  const mergedCamShots = [];
  for (const s of camShots) {
    const last = mergedCamShots[mergedCamShots.length - 1];
    if (last && Math.abs(last.time - s.time) < 0.01) {
      last.motion = `推近至${s.name}`;
      // ★ 第37轮·工单L3：同刻两条事件带不同锚点时，**取终态**（后一条 = 推近的落点）。
      //   旧实现只保留前一条（起态），实测：
      //     `0.0: cut shot=close_up anchor=head` + `0.0: shot rig=push_in anchor=right_hand`
      //     → 分镜只剩「锚点=头」，而语义是「推近到右手」⇒ 丢的恰好是想要的。
      //   分镜行只有一个锚点槽位（契约限制，见工单 §4），所以这里不新增槽位，只改取值。
      //   两条相同（12 预设 81 处全为 head）⇒ 不进本分支，产物逐字节不变。
      const aNew = s.extras && s.extras.anchor;
      const aOld = last.extras && last.extras.anchor;
      if (aNew && aNew !== aOld) last.extras.anchor = aNew;
    } else {
      mergedCamShots.push({ ...s });
    }
  }

  // ★ 组D：汇流组展开。把 group 主节点 + 其 lane 副本配对成一个「组合镜头」伪条目，
  //   插进 mergedCamShots 流（按 time 排序）。该组合镜头只占一个镜头号 N，
  //   内部按 lane=1..4 展开为 F1..F4 子行；subject/over 从宏字段提取，不硬编码内容。
  if (comboLanes.length) {
    // 组主节点框：[group.time, group.time+duration] 框住副本起播时刻
    const groups = comboGroups.map(g => ({
      time: g.time,
      end: (typeof g.duration === 'number' && g.duration > 0) ? g.time + g.duration : null,
      group: g.group,
    }));
    const buckets = new Map();  // `${time}|${group}` → {time, end, group, lanes:[]}
    const orphan = { time: null, end: null, group: null, lanes: [] };  // 无组主节点时副本自成一组
    for (const lane of comboLanes) {
      let g = null;
      for (const gr of groups) {
        if (lane.time >= gr.time && (gr.end == null || lane.time <= gr.end)) { g = gr; break; }
      }
      if (g) {
        const key = `${g.time}|${g.group || ''}`;
        if (!buckets.has(key)) buckets.set(key, { time: g.time, end: g.end, group: g.group, lanes: [] });
        buckets.get(key).lanes.push(lane);
      } else {
        orphan.lanes.push(lane);
      }
    }
    for (const b of [...buckets.values(), orphan].filter(x => x && x.lanes.length)) {
      const lanes = b.lanes.slice().sort((a, z) => a.lane - z.lane);
      // 组合窗口尾：优先组主节点 time+duration；否则取各 lane 起播+时长的最大尾
      let end = b.end;
      if (end == null) {
        end = Math.max(...lanes.map(l => (typeof l.duration === 'number' && l.duration > 0) ? l.time + l.duration : l.time));
      }
      mergedCamShots.push({
        time: b.time != null ? b.time : lanes[0].time,
        isCombo: true, comboEnd: end, group: b.group, lanes,
        // 占位字段：组合条目不参与普通动作合并/视角/运镜拼装
        name: '正反打组', viewDir: '', viewNum: '', motion: '', dur: null,
        distance: null, extras: {}, shotKeyResolved: null,
      });
    }
    mergedCamShots.sort((a, z) => a.time - z.time);
  }

  if (mergedCamShots.length > 0) {
    // 镜头骨架为主，人物动作并入最近镜头
    for (let i = 0; i < mergedCamShots.length; i++) {
      const cam = mergedCamShots[i];
      // ★ 组D：组合镜头（汇流组 F1-F4）→ 展开成 镜头N/F1..F4 子行，共用一个镜头号。
      //   有过肩(over)时写「<景别>拍<subject>（over=<over>）」；单人特写无 over，写「<景别><subject>」。
      if (cam.isCombo) {
        for (const lane of cam.lanes) {
          const sk = toMacroShotKey(lane.shotType);
          const base = sk ? (shotNames[sk] || '镜头') : '镜头';
          const subj = lane.subject || '';
          const win = `(${lane.time.toFixed(1)}-${cam.comboEnd.toFixed(1)}s)`;
          const row = lane.over
            ? `镜头${shotNum}/F${lane.lane} ${win}：${base}拍${subj}（over=${lane.over}）`
            : `镜头${shotNum}/F${lane.lane} ${win}：${base}${subj}`;
          shots.push(row);
        }
        shotNum++;
        continue;
      }
      // ★ 第227轮（A3）· duration 透传：最后一个镜头的窗口上界原写死 `cam.time + 3`，
      //   现在优先用该镜头**自己声明的** `dur=`（parseCameraLine 已解析到 cm.duration）。
      //   中间镜头的上界仍取下一镜头时刻（那更准），不受影响。
      const isLastShot = i === mergedCamShots.length - 1;
      const nextTime = (i < mergedCamShots.length - 1)
        ? mergedCamShots[i + 1].time
        : cam.time + (typeof cam.dur === 'number' && cam.dur > 0 ? cam.dur : 3);
      // ★ 第223轮·信息保真两处：
      //   ① 去掉 `slice(0, 2)` —— 原每镜最多取 2 个动作，超出即静默丢弃；
      //   ② 最后一个镜头改为**收尾其后所有动作** —— 原上界写死 `cam.time + 3`，
      //      落在 3 秒之后的动作（实测 `6.1: nod`）被右开区间 `a.time < nextTime` 丢掉。
      //      （第227轮 A3：末镜头改为优先用其自身 `dur=`，见上方 nextTime。）
      const inActions = allActions.filter(a => a.time >= cam.time && (isLastShot || a.time < nextTime));
      const whoDesc = inActions.map(a => {
        const nm = actionNames[a.type] || a.type;
        const who = a.who === 'A' ? '人物A' : '人物B';
        // ★ r249 框架12：动作显式 dur/intensity 回显为后缀「（持续N秒，用力地/轻轻地）」；
        //   中等力度（0.4<x<0.7）不发力度状语，避免强行贴标签。
        const tail = [];
        if (typeof a.duration === 'number' && a.duration > 0) tail.push(`持续${a.duration}秒`);
        if (typeof a.intensity === 'number') {
          if (a.intensity >= 0.7) tail.push('用力地');
          else if (a.intensity <= 0.4) tail.push('轻轻地');
        }
        return `${who}${nm}${tail.length ? `（${tail.join('，')}）` : ''}`;
      }).join('，');
      // ★ r249 框架12：az/elev 数值（弧度→度）并入视角槽，定性词保留在前
      const viewSlot = cam.viewNum ? `${cam.viewDir}·${cam.viewNum}` : cam.viewDir;
      let desc = `镜头${shotNum} (${cam.time}-${nextTime.toFixed(1)}s)：${cam.name}·${viewSlot}`;
      // ★ r243 方向6 · 距离槽位：宏 distance 显式给出时写入「距离N」（三段格式角度槽）
      if (cam.distance != null) desc += ` | 距离${cam.distance}`;
      // ★ r252·问题6：lens/support/relation 是**镜头级**维度（非动作级），从末条动作行末尾
      //   移到镜头行（距离槽之后、运镜箭头之前），不再挂在动作描述末尾。
      const ann = [
        cam.extras?.lens ? `镜头=${cam.extras.lens}` : null,
        cam.extras?.support ? `器械=${cam.extras.support}` : null,
        cam.extras?.relation ? `关系=${cam.extras.relation}` : null,
        // ★ 第36轮·工单L4：锚点回写。用中文 label（锚点=头部）而不是宏键原样（anchor=head）：
        //   ① 3→2 产物是给人看的分镜语言，与「器械=手持」同格式；
        //   ② 2→3 的识别点本来就是中文词典，label 天然可回读；写英文 id 反而读不到。
        //   label 由 ANCHOR_GROUPS 现算（不手抄第二份 30 项表）。无锚点时该位为 null，ann 逐字节不变。
        cam.extras?.anchor && ANCHOR_GROUPS[cam.extras.anchor]
          ? `锚点=${ANCHOR_GROUPS[cam.extras.anchor].label}` : null,
      ].filter(Boolean);
      if (ann.length) desc += ` | ${ann.join('，')}`;
      // ★ 第30轮 N-35：轨迹段永远在描述段之后。parseShotLine 的三种格式（fmt=2/3/4）
      //   都要求 `→ 轨迹` 落在行尾。轨迹写在描述之前时，`(\S+)` 之后紧跟的是 `→` 而不是
      //   `|`，整行解析失败，该镜头变成 raw 块、被下游丢弃。实测三镜头行只有最后一行的
      //   行内没有轨迹，因此只有它进 IR，另两镜头的动作全部消失。
      if (whoDesc) desc += ` | ${whoDesc}`;
      if (cam.motion) desc += ` → ${cam.motion}`;
      shots.push(desc);
      shotNum++;
    }
  } else {
    // ★ 第79轮 D1：进入第二张表打点（取证，不改逻辑）。
    fallbackShotTableStats.entered += 1;
    fallbackShotTableStats.lastEntered = true;
    // 回退：宏未写 [镜头] 区块时，按人物动作生成镜头
    for (let i = 0; i < allActions.length; i++) {
      const action = allActions[i];
      const nextTime = i < allActions.length - 1 ? allActions[i + 1].time : action.time + 3;
      const duration = Math.max(1, nextTime - action.time);
      const name = actionNames[action.type] || action.type;

      // ★ 第79轮 D2（工单-第79轮 §2 D2）：第二张 14 分支决策表已删除。
      //   D1 实测（2026-12-15）：13 预设 + 3 剧本经 storyboardToMacro，进入该表次数 = 0
      //   （strokeboardToMacro 的 camShots 主线全部命中），死代码。
      //   回退分支退化：首镜保留「远景·俯视·缓慢推进」结构位（与统一表 decidePhaseShot
      //   的 structure_establish 层同义），其余一律中景。中文景别字面量只从
      //   SHOT_LEXICON 取（工单 §2 D2.3：景别字面量只许出现在 SHOT_LEXICON）。
      //   原「隔镜注入 正反打 轨迹」同步删除：它只写轨迹字符串、不出过肩——
      //   假正反打比没有正反打更坏（工单 §2 D2.4）；真过肩走第 77 轮 decidePhaseShot 对话层。
      const shotType = i === 0 ? SHOT_LEXICON['WIDE'].cn : SHOT_LEXICON['MEDIUM'].cn;
      const angle = i === 0 ? '俯视' : '平视';
      let trajectory = i === 0 ? '缓慢推进' : '';

      // ★ 第227轮（A3）：who 直接取自动作归属角色（原为 `sections.charA.some(a => a.startsWith(time+':'))`
      //   的字符串反查，O(n) 且依赖行首格式）。
      const who = action.who === 'A' ? '人物A' : '人物B';
      let desc = `镜头${shotNum} (${action.time}-${(action.time + duration).toFixed(1)}s)：${shotType}·${angle}`;
      // ★ 第30轮 N-35：描述在前，轨迹在后。理由同上（parseShotLine 的格式要求）。
      desc += ` | ${who}${name}`;
      if (trajectory) desc += ` → ${trajectory}`;
      shots.push(desc);
      shotNum++;
    }
  }

  // 镜头事件已在 camShots 主线逻辑中处理完毕

  // 添加场景信息
  // ★ 第227轮（A3）：改用 bd.scene 结构化字段（原为「正则从拼文本里抠 type=」），
  //   同时**只扫 [场景] 区块**透传 normalize 不认识的自定义参数 —— 保持原有的原样带出能力，
  //   但不重建整套 section 解析器。
  if (bd.scene && bd.scene.type) {
    const sceneName = sceneTypeLabel(bd.scene.type);
    const KNOWN = SCENE_KNOWN_FIELDS;
    const extras = [];
    const t = bd.scene.time || bd.scene.timeOfDay;
    // ★ 问题3：场景 extras 复用 node-registry 单一真值词典中文化。原为直接拼 `time=${t}`
    //   英文原值（local 3→2 产出 `场景：城堡（time=night，fog=0.5）`，技术碎片漏进散文）。
    //   与 reverse-parse.js `_sceneAtmosphereCn` 同口径；词典未收录回落原值，不猜不造词。
    if (t) extras.push(SCENE_TIME_LABELS[t] || t);
    if (bd.scene.weather) extras.push(SCENE_WEATHER_LABELS[bd.scene.weather] || bd.scene.weather);
    // fog 数值浓度：按 node-registry `sceneAtmosphereLabels` 口径 truthy→「薄雾」（0=无雾不显示）。
    if (bd.scene.fog) extras.push('薄雾');
    if (bd.scene.particles) extras.push(SCENE_PARTICLE_LABELS[bd.scene.particles] || bd.scene.particles);
    if (bd.scene.duration != null) extras.push(`duration=${bd.scene.duration}`);
    if (bd.scene.rate != null && bd.scene.rate !== 1) extras.push(`rate=${bd.scene.rate}`);
    // 自定义/未来参数：原样透传（不新建中文映射表）
    let inScene = false;
    for (const line of String(macroText).split('\n')) {
      const tl = line.trim();
      if (tl.startsWith('[') && tl.endsWith(']')) {
        const s = tl.slice(1, -1).toLowerCase();
        inScene = s.includes('场景') || s === 'scene';
        continue;
      }
      if (!inScene || !tl || tl.startsWith('#')) continue;
      const key = (tl.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/) || [])[1];
      if (key && !KNOWN.includes(key)) extras.push(tl);
    }
    shots.unshift(extras.length ? `场景：${sceneName}（${extras.join('，')}）` : `场景：${sceneName}`);
  }

  // 添加字幕
  // ★ 第227轮（A3）：改用 bd.subtitles 结构化字段（原为逐行正则 + 引号提取，易受格式变体影响）。
  //   parseMacroLanguage 已把「时间: 说话人 "文本" dur=N」解析为 {time, speaker, text}，直接取 text。
  if (Array.isArray(bd.subtitles) && bd.subtitles.length > 0) {
    const subTexts = bd.subtitles
      .map(s => (s && s.text != null && String(s.text).trim()) ? `"${String(s.text).trim()}"` : '')
      .filter(s => s);
    if (subTexts.length > 0) {
      shots.push(`字幕：${subTexts.join('、')}`);
    }
  }

  // ★ 第223轮·堵「静默错误出口」：原在无有效动作时返回**非空占位串**
  //   「（宏语言中未检测到有效动作）」。该串被两道判空逻辑双双漏过 ——
  //   `local/macro_to_storyboard.js:15-21` 只判 `''`、`registry.js:139` 的空产物闸门也只判 `''`
  //   ⇒ 用户看到 `ok:true`，窗口 2 却被写进一句废话（实测：ok=true / output=14 字 / errors=[]）。
  //   纪律（第214轮）：**不允许静默失败**。⇒ 改为返回空串，让调用链显式判失败并给出原因。
  return shots.join('\n');
}

// ============================================================
// 宏语言验证器 - 检查宏语言是否完整可用
// ============================================================

export function validateMacro(macroText) {
  const errors = [];
  const warnings = [];

  if (!macroText || !macroText.trim()) {
    errors.push('宏语言为空');
    return { valid: false, errors, warnings };
  }

  // 检查必要的区块
  const hasScene = /\[场景\]|type=/.test(macroText);
  const hasCharA = /\[人物A\]/.test(macroText);
  const hasCharB = /\[人物B\]/.test(macroText);

  if (!hasCharA) errors.push('缺少 [人物A] 区块');
  if (!hasCharB) errors.push('缺少 [人物B] 区块');
  if (!hasScene) warnings.push('未指定场景类型，将使用默认草原');

  // 检查动作是否合法（区分角色动作和镜头动作）
  // ★ 第210轮·根因修复：原实现只对 [镜头] 区块特判，导致 [字幕]/[场景]/[依赖]/[特效]
  //   等区块里所有「数字: 单词」行被误判为角色动作。
  //   实测案例：字幕行 `1: A, 你好！, 2` 的说话人标签 A（单字母，与人物ID同名）
  //   被误报「未知动作: "A"」；换成中文标签「英雄」又不报——判定依赖标签拼写，是脆弱缺陷。
  //   正解：**按区块分流校验**——
  //     · [人物X] 区块 → 校验角色动作（isActionType）
  //     · [镜头]  区块 → 校验镜头动作（CAMERA_ACTIONS），fade_in/fade_out 豁免（与 lintMacro 口径一致）
  //     · 其余区块（字幕/场景/依赖/特效/粒子）→ 一律跳过（其「数字: 单词」行不是动作）
  const actionRegex = /(\d+\.?\d*):\s*(\w+)/g;
  let match;
  while ((match = actionRegex.exec(macroText)) !== null) {
    const actionType = match[2];
    // 判断当前行属于哪个区块（取 match 之前最近的一个 [xxx]）
    const lineStart = macroText.lastIndexOf('[', match.index);
    let sectionName = '';
    if (lineStart >= 0) {
      const sectionEnd = macroText.indexOf(']', lineStart);
      if (sectionEnd >= 0) sectionName = macroText.substring(lineStart + 1, sectionEnd).toLowerCase();
    }
    const isCharSection = /^人物/.test(sectionName);
    const isCameraSection = sectionName.includes('镜头') || sectionName === 'camera';
    if (!isCharSection && !isCameraSection) continue;   // 字幕/场景/依赖/特效/粒子 → 跳过

    if (isCameraSection) {
      // fade_in / fade_out 是独立 timeline 转场事件（非镜头 node type），与 lintMacro 口径一致豁免
      if (actionType === 'fade_in' || actionType === 'fade_out') continue;
      if (!CAMERA_ACTIONS.includes(actionType) && !isActionType(actionType)) {
        errors.push(`未知镜头动作: "${actionType}" (可用镜头: ${CAMERA_ACTIONS.join(', ')})`);
      }
      continue;
    }
    // [人物X] 区块 - 检查角色动作
    if (!isActionType(actionType) && !CAMERA_ACTIONS.includes(actionType)) {
      errors.push(`未知动作: "${actionType}" (可用: ${AVAILABLE_ACTIONS.join(', ')})`);
    }
  }

  // 检查皮肤与服装归属（按 [人物X] 区块，避免动作行/字幕中的 skin 文本误判）。
  const charBlockRe = /\[人物([A-Za-z0-9]+)\]([\s\S]*?)(?=\n\s*\[(?:人物|[^\]]+)\]|$)/g;
  let charBlockMatch;
  while ((charBlockMatch = charBlockRe.exec(macroText)) !== null) {
    const charId = charBlockMatch[1];
    const block = charBlockMatch[2] || '';
    const skinMatch = block.match(/(?:^|\s)skin=(\w+)/);
    const garmentMatch = block.match(/(?:^|\s)garment=(\w+)/);
    const skinName = skinMatch?.[1] || null;
    const garment = garmentMatch?.[1]?.toLowerCase() || null;

    if (skinName && !KNOWN_MACRO_SKINS.has(skinName)) {
      const suggestions = suggestMacroSkins(skinName);
      errors.push(
        `[人物${charId}] 未知皮肤: "${skinName}"` +
        (suggestions.length ? `，相近 id: ${suggestions.join(', ')}` : '，请从 MC 皮肤库或旧皮肤表选择'),
      );
    }

    if (garment && !MACRO_GARMENT_KINDS.has(garment)) {
      errors.push(`[人物${charId}] 非法服装 garment=${garment}（可用: ${[...MACRO_GARMENT_KINDS].join(', ')}）`);
    }

    // MC 库皮肤只在 garment=mc 下由 MC wrapper 渲染；其他服装保留 id 但不会使用该贴图。
    if (
      skinName && garment && garment !== 'mc' && garment !== 'none' &&
      MC_SKIN_ID_SET.has(skinName) && !AVAILABLE_SKINS.includes(skinName)
    ) {
      warnings.push(`[人物${charId}] ${skinName} 是 MC 专属皮肤；garment=${garment} 时不会显示该皮肤，需 garment=mc`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

// [OPT-3] 已删除旧提示词 PROMPT_GUIDANCE 对象（原 L2886-L3239）
// 原因: 主路径已由 dynamic-prompt-engine.js + prompt-kb/*.json 完全替代；
//       该对象（含 storyToStoryboard/storyboardToMacro 的 systemPrompt、fewShotExamples、actionReference）
//       未被任何线上代码 import，仅在 window.__actionFramework 调试块中引用。
// 日期: 2026-09-15

// ============================================================
// 调试导出 — 将动作分类决策框架类附加到 window，便于浏览器控制台测试
// ============================================================
if (typeof window !== 'undefined') {
  window.__actionFramework = {
    ActionContext,
    ActionClassifier,
    ActionSelector,
    CoherenceChecker,
    inferWalkSpeed,
    inferMoveBlend2D,
    storyboardToMacro,  // 便于直接测试分镜→宏语言转换
    // [OPT-3] PROMPT_GUIDANCE 引用已随旧提示词对象一并删除（2026-09-15）
  };
}
