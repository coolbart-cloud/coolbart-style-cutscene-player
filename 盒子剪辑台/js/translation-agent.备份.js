/**
 * 三窗口翻译Agent
 * 故事(1) ↔ 分镜(2) ↔ 宏语言(3) 双向转换
 * 基于规则引擎，不依赖外部AI
 */

import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, isActionType, getActionMeta, sceneTypeLabel, SCENE_TIME_LABELS, SCENE_WEATHER_LABELS, SCENE_PARTICLE_LABELS } from './node-registry.js?v=202612131909';
import { matchActionFromText, SHOT_ALIAS, SHOT_DISTANCE, findEmotionBeatAtTime, matchLensFromText, matchSupportFromText, matchRelationFromText, matchAnchorFromText, ANCHOR_GROUPS } from './cinematic-grammar.js?v=202612131909';
import { matchRigByText, RIG_EXECUTOR, SHOT_LEXICON, lookupLexicon, resolveMoveExpression } from './shot-lexicon.js?v=202612131909';
import { CAMERA_MOVES } from './shot-system.js?v=202612131909'; // ★ 第253轮 L2：MOVE_TYPE 权威源（14 项带 type/direction）
import { parseMacroLanguage } from './macro-system.js?v=202612131909';
import { isStructuredStoryboard } from './converters/reverse-parse.js?v=202612131909';
import { greeting as basicGreeting } from './presets/basic/greeting.mjs?v=202612131909';
import { conversation as basicConversation } from './presets/basic/conversation.mjs?v=202612131909';
import { celebration as basicCelebration } from './presets/basic/celebration.mjs?v=202612131909';
import { fightText as basicFight } from './presets/basic/fight-text.mjs?v=202612131909';
// 皮肤取值域真源：characters.js 的 CHARACTER_SKINS（批次6：取代旧 5 皮肤硬编码）。
import { CHARACTER_SKINS } from './characters.js?v=202612131909';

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
// 理想预设示例（三个窗口的标准样本）
// 内容已拆至 js/presets/basic/ 下，此处仅做组装桥接
// ============================================================

export const IDEAL_EXAMPLES = {
  greeting: basicGreeting,
  conversation: basicConversation,
  celebration: basicCelebration,
  fight: basicFight,
};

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

// 场景类型
export const AVAILABLE_SCENES = ['plains', 'castle', 'village', 'forest', 'palace', 'bridge', 'camp', 'tower'];

// ============================================================
// 电影级分析引擎集成
// ============================================================

import { CinematicAnalyzer, cleanSentenceForDesc } from './cinematic-analyzer.js?v=202612131909';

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
  const GROUNDED_REPLACEMENTS = {
    '微笑': '点头', '蹙眉': '摇头', '皱眉': '摇头',
    '击掌': '欢呼', '握手': '鞠躬', '慢动作': '', '景深': '', '虚化': '',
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

export function storyToStoryboard(story) {
  if (!story || !story.trim()) return '';

  // [REFACTOR-GROUNDED] 统一接地过滤：调用公共函数filterUnachievableElements，替代原内联11词条实现
  story = filterUnachievableElements(story);

  // 使用电影级分析器（_cinematicAnalyzer 恒真，basic 降级分支为死代码，已删除）
  let result = _storyToStoryboardCinematic(story, _cinematicAnalyzer);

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

function _storyToStoryboardCinematic(story, analyzer) {
  const analysis = analyzer.analyzeStory(story);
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
    const shotInfo = SHOT_TYPE_MAP[cam.framingShot] || SHOT_TYPE_MAP[cam.shotType] || SHOT_TYPE_MAP['MEDIUM'];

    const shotNum = i + 1;
    const startT = cam.time;
    const endT = cam.time + duration;

    // 提取动作描述
    let actionDesc = cam.desc || '';
    let phaseHasLocomotion = false;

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
          // ★ 第39轮·工单L5：句子驱动 phase 的 desc = 该句原文（analyzer 已清洗一次）。
          //   消费端再守一次：`|` `→` 是分镜行的**结构分隔符**，原句自带就会把行切碎；
          //   `cleanSentenceForDesc` 幂等，不改变已清洗过的结果。非句子 phase 完全不走这里 ⇒ 零回归。
          actionDesc = cleanSentenceForDesc(activePhase.name) || actionDesc;
        } else if (activePhase.actions && activePhase.actions.length > 0) {
          const actionParts = activePhase.actions
            .map(a => {
              // r244·方向1遗留1：HAND 表缺 face（及其余31型未列项）时回落到
              // ACTIONS 单一真值 cn[0]，禁止把原始英文类型名（Aface）泄漏进分镜描述。
              const name = ACTION_NAMES[a.type]
                || (getActionMeta(a.type) && getActionMeta(a.type).cn[0])
                || a.type;
              const charLabel = a.char === 'A' ? 'A' : (a.char === 'B' ? 'B' : '');
              if (LOCOMOTION_TYPES[a.type]) phaseHasLocomotion = true;
              return charLabel ? charLabel + name : name;
            })
            .filter(Boolean);
          actionDesc = activePhase.name + '（' + actionParts.join('、') + '）';
        } else {
          actionDesc = activePhase.name || actionDesc;
        }
      }
    }

    // ★ r243 方向1 · 动作位移→轨迹：原 plan 为 STATIC/空 但本段含步行/奔跑 → 改跟移
    let effMove = cam.move;
    const isStaticMove = !effMove || effMove === 'STATIC';
    if (isStaticMove && phaseHasLocomotion) effMove = 'TRACKING';
    const trajectory = MOVE_MAP[effMove] || '固定机位';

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
    if (typeof cam.actionDuration === 'number') actionSlot += `（持续${cam.actionDuration}秒）`;

    // ★ 第37轮·工单L1：取景锚点回写。写中文 label（`锚点=头部`）而不是宏键：
    //   ① 分镜是给人看的中间语言，与 3→2 的 `器械=手持` 同格式；
    //   ② 2→3 的 parseShotLine 认中文 label（ANCHOR_GROUPS 反查），英文键反而不该出现在分镜里。
    //   位置放在 desc 段末尾：story_to_storyboard 的 injectCinematicVocab 会把「（器械·调度）」
    //   追加在 desc 之后 ⇒ 必须在解析端（parseShotLine）把「（」当 label 终止符，已同步修。
    //   无 framingAnchor ⇒ 不加一字（零回归）。
    const anchorLabel = cam.framingAnchor && ANCHOR_GROUPS[cam.framingAnchor]
      ? ` 锚点=${ANCHOR_GROUPS[cam.framingAnchor].label}` : '';

    shots.push(`镜头${shotNum} (${startT.toFixed(1)}-${endT.toFixed(1)}s)：${shotInfo.name}·${viewSlot} | 距离${shotDist} | ${actionSlot}${anchorLabel} → ${trajectory}`);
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
  const dialogues = story.match(/[「」""].+?[」"""]/g) || [];
  if (dialogues.length > 0) {
    shots.push(`字幕：${dialogues.join('、')}`);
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
  const narrativeConnectors = ['此时', '接着', '随后', '与此同时', '就在这时', '片刻后', '不久', '转眼间'];
  let connectorIdx = 0;

  // ★ 第217轮·剥离逻辑（r243 方向3 升级：不再丢弃景别/视角/运镜，转为白描短语回显）
  //   原实现按 `|` 和 `→` 切原子后直接丢弃「景别·视角」「运镜/机位」片段 ⇒ 镜头参数零回显。
  //   现把可识别的景别/视角/运镜/距离译成「画面/视角」白描（不搬技术词、不出现 · → |），
  //   与内容句并入同一句；固定机位/正反打等无可白描项回落为空（不发声）。
  // ★ r245 方向3：补全 SHOT_VIEW_RE 景别枚举（原缺 中远景/仰角/俯角/鸟瞰/主观视点，
  //   命中失败时整词落入 contentParts ⇒ 技术词原样泄漏进散文）。白描措辞与事实层
  //   reverse-parse.js SHOT_CN_PHRASE 对齐（两套渲染共用同一套画面语义，不另造词）。
  const SHOT_VIEW_RE = /^(大远景|极远景|远景|全景|中远景|中近景|中景|近景|大特写|极特写|特写|过肩镜头|过肩|仰角|俯角|鸟瞰|主观视点|微距|插入|侧面)([·•.]?(微仰|微俯|平视|俯视|仰视))?$/;
  const CAMERA_MOVE_RE = /^(固定机位|拉镜|推镜|推近|缓慢推进|缓推|慢推|快速跟拍|缓慢环绕|环绕|弧线环绕|微摇|仰摇|俯摇|快速横移|左移|右移|升降|上升|下降|跟随|跟移|正反打|推进|拉远|螺旋升|变焦推|变焦拉|甩摇|移焦)$/;
  const DIST_RE = /^距离\s*(\d+(?:\.\d+)?)$/;
  const SHOT_PHRASE = {
    '大远景': '视野在天地间全面铺开', '极远景': '视野在天地间全面铺开',
    '远景': '画面拉开，展现开阔环境', '全景': '画面展开人物与周遭环境',
    '中远景': '画面带出人物与环境的关系', '中景': '画面展现人物周身',
    '中近景': '画面停在人物半身', '近景': '画面贴近人物',
    '特写': '画面聚焦人物面部', '大特写': '画面推到人物细微之处', '极特写': '画面推到人物细微之处',
    '过肩镜头': '从对方肩后望去', '过肩': '从对方肩后望去',
    // 仰角/俯角/鸟瞰 自身已含视角语义，命中时不再叠加 VIEW_PHRASE 的重复从句
    '仰角': '自下而上仰望人物', '俯角': '从高处俯瞰人物',
    '鸟瞰': '从高处俯瞰整片场地', '主观视点': '以人物的视角观看',
    '微距': '画面贴近细微之处', '插入': '画面切入一处细节', '侧面': '从侧面勾勒人物轮廓',
  };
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
          if (SHOT_PHRASE[m[1]]) camClauses.push(SHOT_PHRASE[m[1]]);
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
        contentParts.push(lab || atom);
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
    // FIX-P1-10: 不再从全文推断，直接用默认plains并在诊断中提示
    sceneLines.unshift('type=plains');
    diagnostics.push('场景缺少type=，已补默认type=plains');
  }

  // --- 人物A块：保留skin/pos和动作 ---
  let charALines = [...parsed.charA];
  // FIX: skin/pos可能在同一行（如"skin=hero pos=-4,15,0"），用包含检测而非行首检测
  const hasSkinA = charALines.some(l => /skin=/.test(l));
  const hasPosA = charALines.some(l => /pos=/.test(l));
  if (!hasSkinA) { charALines.unshift('skin=hero'); diagnostics.push('人物A缺少skin=，已补默认skin=hero'); }
  if (!hasPosA) { charALines.unshift('pos=-4,15,0'); diagnostics.push('人物A缺少pos=，已补默认pos=-4,15,0'); }

  // --- 人物B块：保留skin/pos和动作 ---
  let charBLines = [...parsed.charB];
  const hasSkinB = charBLines.some(l => /skin=/.test(l));
  const hasPosB = charBLines.some(l => /pos=/.test(l));
  if (!hasSkinB) { charBLines.unshift('skin=guard'); diagnostics.push('人物B缺少skin=，已补默认skin=guard'); }
  if (!hasPosB) { charBLines.unshift('pos=4,15,0'); diagnostics.push('人物B缺少pos=，已补默认pos=4,15,0'); }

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

  // --- 镜头块：直接保留 ---
  let cameraLines = [...parsed.camera];
  const hasFadeIn = cameraLines.some(l => /fade_in/.test(l));
  const hasFadeOut = cameraLines.some(l => /fade_out/.test(l));
  if (!hasFadeIn) { cameraLines.unshift('0.0: fade_in dur=1.0'); diagnostics.push('镜头缺少fade_in，已补默认'); }
  // 计算最大时间用于fade_out
  let maxTime = 0;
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
  const desc = (fmt === 4 ? match[7] : fmt === 3 ? match[6] : match[5])?.trim() || '';
  const trajectory = (fmt === 4 ? match[8] : fmt === 3 ? match[7] : fmt === 2 ? match[6] : '')?.trim() || '';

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

  return {
    shotNo: parseInt(match[1], 10), fmt,
    startT, endT, shotDur,
    shotType, inlineView,
    angleStr, distanceStr, desc, trajectory,
    elevDegrees, actionDuration, actionIntensity,
    lens, support, relation, anchor, anchorRaw, radius, height, startAngle,
  };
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
export function parseSubtitleLine(line, shotTimes) {
  if (!line.startsWith('字幕')) return null;
  const parts = line.substring(2).trim().split(/[，,]/);
  const out = [];
  let subIdx = 0;
  // 时间点：按字幕序号分摊到对应镜头时段内 30% 处（无镜头时回落 0~5s 的 30%）
  const subTime = () => {
    const shotIdx = Math.min(subIdx, shotTimes.length - 1);
    const shot = shotTimes[shotIdx] || { start: 0, end: 5 };
    return shot.start + (shot.end - shot.start) * 0.3;
  };
  for (const part of parts) {
    const match = part.match(/[""「](.+?)[""」]/);
    if (match) {
      // 有引号：文本在引号内；说话人从「XX说/回礼/道/喊/低声说/低语」前缀提取（可缺省）
      const cleanPart = part.replace(/^[：:\s]+/, '');
      const speakerMatch = cleanPart.match(/^(\S+?)(?:说|回礼|道|喊|低声说|低语)/);
      out.push({ text: match[1], time: subTime(), speaker: speakerMatch ? speakerMatch[1].trim() : '' });
      subIdx++;
    } else {
      // 无引号回退：从「XX说YYY」中提取说话人与文本
      const cleanPart = part.replace(/^[：:\s]+/, '');
      const noQuoteMatch = cleanPart.match(/^(\S+?)(?:说|回礼|道|喊|低声说|低语)(.+)/);
      if (noQuoteMatch) {
        const text = noQuoteMatch[2].trim();
        if (text) {
          out.push({ text, time: subTime(), speaker: noQuoteMatch[1].trim() });
          subIdx++;
        }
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
  if (/B[发做挥鞠点头说]|村民[发做挥鞠点头说]|守卫[发做挥鞠点头说]|商人[发做挥鞠点头说]/.test(desc)) return 'B';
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
export function planSocialBeats(desc, startT, shotDur) {
  const charA_actions = [];
  const charB_actions = [];
      const _A = (t, s) => charA_actions.push(`${(+(t)).toFixed(1)}: ${s}`);
      const _B = (t, s) => charB_actions.push(`${(+(t)).toFixed(1)}: ${s}`);
      const _act = (r, t, s) => (r === 'B' ? _B : _A)(t, s);
      // 入场镜头后，社交动作应锚定在走完停下之后（避免边走边挥手）
      const socialAnchor = (/走入|走来|走近|从远处|登场/.test(desc)) ? startT + 2.4 : startT;
      // 角色归属（A/B/both）
      const _role = (d) => {
        if (/两人|互相|彼此|双方|一起/.test(d)) return 'both';
        if (/村民|守卫|商人|\bB\b/.test(d)) return 'B';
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
  return { a: charA_actions, b: charB_actions };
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
export function planEntranceBeats(desc, startT, walked) {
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
  return { a: A, b: B, A_walked, B_walked };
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
export function planCombatBeats(desc, startT) {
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
  return { a: A, b: B, hasFight, shotHasFight };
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
  subtitles, coherenceDiagnostics, endTime,
}) {
  // 构建宏语言
  const macro = [
    '[场景]',
    ...sceneLines,
    '',
    '[人物A]',
    'skin=hero pos=-4,15,0',
    ...charA_actions,
    '',
    '[人物B]',
    'skin=guard pos=4,15,0',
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
      macro.push(`${sub.time.toFixed(1)}: ${speaker}, ${sub.text}, 3`);
    }
  }

  // FIX-P1-11: 连贯性诊断写入宏语言注释，用户可见（不再仅输出到控制台）
  if (coherenceDiagnostics.length > 0) {
    macro.push('', '# === 动作连贯性诊断 ===');
    for (const d of coherenceDiagnostics) {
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
export function postProcessTrackData({ charA_actions, charB_actions, camera_events, endTime }) {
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
        return prevTime && Math.abs(parseFloat(prevTime[1]) - t) < 0.5 && prevType === actType;
      });
      if (!isDuplicate) result.push(act);
    }
    return result;
  };
  charA_actions = _dedupActionsLocal(charA_actions);
  charB_actions = _dedupActionsLocal(charB_actions);
  // === 动作粒度增强：填补空白、添加微动作、确保双角色持续互动 ===
  charA_actions = _enhanceActionGranularity(charA_actions, 'A', endTime);
  charB_actions = _enhanceActionGranularity(charB_actions, 'B', endTime);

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
export function planCameraEvents({ shotType, angle, distance, explicit, orbitInfo, elevRad, startT, shotDur, hasFight, trajectory, lens, support, relation, anchor = null, anchorExplicit = false, orbitGeo }) {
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
    const camMove = _inferCinematicCamera(shotType, angle, distance, explicit, camY, camDist, startT, shotDur, hasFight, trajectory, elevRad, dimSuffix, anchor, anchorExplicit);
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

export function storyboardToMacro(storyboard) {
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
  let charA_actions = [];
  let charB_actions = [];
  let camera_events = [];
  let currentTime = 0;
  let hasFight = false;
  let charA_walked = false;  // 防止重复入场
  let charB_walked = false;
  const shotTimes = []; // 记录每个镜头的时间段，用于字幕分配

  // 动作分类决策框架 v1 — 基于5大分类的三级决策
  // ★ 第230轮：此处原有 `const actionContext = new ActionContext()` 与 `storyboardDesc`（逐行正则收集描述），
  //   实测**全函数零消费**（只声明不读）⇒ 已删。二者都不是 A2 外提的产物，是此前的死代码。
  const actionSelector = new ActionSelector();
  const coherenceChecker = new CoherenceChecker();

  // 角色位置：A在左侧(-4)，B在右侧(4)，间距8格
  // 行走后停在 -1 和 1，间距2格（攻击距离）

  for (const line of lines) {
    // ★ 第227轮（A2 第二块外提）：字幕行解析改为调用纯函数 parseSubtitleLine（显式传入 shotTimes）。
    //   原为此处内联的双分支（有引号/无引号）+ 时间分摊（约 42 行）；外提后可独立单测，行为不变。
    if (line.startsWith('字幕')) {
      const parsedSubs = parseSubtitleLine(line, shotTimes);
      for (const s of parsedSubs) subtitles.push(s);
      continue;
    }

    // ★ 第227轮（A2 第一块外提）：分镜行解析改为调用纯函数 parseShotLine。
    //   原为此处内联的 4 级正则 + 手工拆段（约 25 行）；外提后可独立单测，行为不变。
    const shot = parseShotLine(line);
    if (!shot) continue;
    const { startT, endT, shotDur, shotType, inlineView, angleStr, distanceStr, desc, trajectory, actionDuration, actionIntensity, lens, support, relation, radius, height, startAngle } = shot;

    currentTime = startT;
    shotTimes.push({ start: startT, end: endT });
    let shotHasFight = false; // 当前镜头是否已走交战链（用于避免 Step5 重复生成战斗动作）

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

    // ★ 第230轮（A2 第七块外提）：入场编排 → 纯规划器 planEntranceBeats（返回数据 + 两个入场标志）。
    //   原为此处 35 行内联；标志必须回写，否则后续镜头重复入场（已在函数头注明顺序依赖）。
    const entrance = planEntranceBeats(desc, startT, { A: charA_walked, B: charB_walked });
    for (const s of entrance.a) charA_actions.push(s);
    for (const s of entrance.b) charB_actions.push(s);
    charA_walked = entrance.A_walked;
    charB_walked = entrance.B_walked;
    // ★ 第230轮（A2 第六块外提）：交战编排 → 纯规划器 planCombatBeats（返回数据 + 两个标志）。
    //   原为此处 64 行内联 if/else 阶梯；两块标志语义不同（hasFight 累积 / shotHasFight 单镜），已在函数头注明。
    const combat = planCombatBeats(desc, startT);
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
      const planned = planSocialBeats(desc, startT, shotDur);
      // ★ r249 框架8：分镜显式「持续N秒 / 用力地·轻轻地」覆盖规划器默认 dur/intensity。
      //   作用于 A 首个实质动作行（排除 face/stop/idle/walk/run 等非表演动作）；
      //   只改显式给出的维度，未给的维度保留规划器默认，不臆造。
      if (actionDuration != null || actionIntensity != null) {
        const ti = planned.a.findIndex(l =>
          !/:\s*(face|stop|idle|walk|run)\b/.test(l) && /\w+\s+(dur|intensity|path|variant)\s*=/.test(l));
        const ai = ti >= 0 ? ti : planned.a.findIndex(l => !/:\s*face\b/.test(l));
        if (ai >= 0) {
          let line = planned.a[ai];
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
          planned.a[ai] = line;
        }
      }
      for (const s of planned.a) charA_actions.push(s);
      for (const s of planned.b) charB_actions.push(s);
    }

    // ★ 第230轮（A2 第十二块外提）：镜头运动推断 → planCameraEvents（纯函数，返回事件串数组）。
    // ★ 第33轮·工单F：desc 里的部位词 → 锚点（matchAnchorFromText 纯正则，零 LLM）。
    //   命中才传入；未命中 null ⇒ planCameraEvents 行为零变化（零回归）。
    // ★ 第36轮·工单L3：显式锚点（anchor=head / 锚点=头部）优先于文本猜测——显式是用户的意图，
    //   文本匹配只是兜底。两者都无 → null，行为与第35轮逐字节一致。
    camera_events.push(...planCameraEvents({
      shotType, angle, distance, explicit, orbitInfo, elevRad, startT, shotDur, hasFight, trajectory,
      lens, support, relation,
      anchor: shot.anchor || matchAnchorFromText(desc),
      // ★ 第37轮·工单L4：区分「显式锚点」与「desc 动作派生锚点」。
      //   过肩镜头对两者态度不同：显式（`锚点=头部`）是导演意图，该写；desc 派生是动作词
      //   （「耸肩/摇头」）顺带命中，写进过肩会把构图从「越过肩看对方」拉走，仍不写。
      anchorExplicit: !!shot.anchor,
      orbitGeo: { radius, height, startAngle },
    }));

    currentTime = endT;
  }

  // ★ 第230轮（A2 第十块外提）：后处理链 → postProcessTrackData（去重→粒度增强→再查重→镜头净化→机位标注）。
  //   原为 32 行内联；外提后这条**隐式管道**变成一次显式调用，可单独断言「输入多少条 → 输出剩多少条」。
  const post = postProcessTrackData({
    charA_actions, charB_actions, camera_events, endTime: currentTime,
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
  // ★ 第230轮（A2 第九块外提）：宏文本合成 → composeMacroText（纯函数，全部输入显式传入）。
  return composeMacroText({
    sceneLines, charA_actions, charB_actions, camera_events,
    subtitles, coherenceDiagnostics, endTime: currentTime,
  });
}

/**
 * 从分镜脚本内容自动检测最适合的场景类型
 */
function _detectSceneType(storyboard) {
  const text = storyboard;
  if (/城堡|宫殿|王座|皇室|王宫|要塞|堡垒/.test(text)) return 'castle';
  if (/村庄|市集|酒馆|城镇|小镇|集市|旅店/.test(text)) return 'village';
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
    return { raw: a, time, actionPart, actionName };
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
    
    // Rule 2: same action within 0.5s
    if (prev && p.actionName === prev.actionName && Math.abs(p.time - prev.time) < 0.5) {
      // Skip duplicate within 0.5s (unless it's walk which can have different paths)
      if (p.actionName !== 'walk') continue;
    }
    
    // Rule 3: consecutive same action (e.g., nod, nod)
    if (prev && p.actionName === prev.actionName && p.actionName !== 'walk' && p.actionName !== 'attack' && p.actionName !== 'face') {
      // Only keep if >2s apart (natural repetition)
      if (p.time - prev.time < 2) continue;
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

// 各景别的主体/取景语义（谁被拍、过肩对象、侧方位、是否需要推镜过渡）
// ★ r245：加 export 使其可被 mappings/2to3 独立引用（原私有 const，外部无法导入）
export const SHOT_FRAMING = Object.freeze({
  EXTREME_WIDE:     { subject: 'center' },
  WIDE:             { subject: 'center', pushIn: true },
  MEDIUM_WIDE:      { subject: 'center' },
  MEDIUM:           { subject: 'center' },
  MEDIUM_CLOSE_UP:  { subject: 'A' },
  CLOSE_UP:         { subject: 'A' },
  EXTREME_CLOSE_UP: { subject: 'A' },
  OVER_SHOULDER:    { subject: 'B', over: 'A' },
  LOW_ANGLE:        { subject: 'center' },
  HIGH_ANGLE:       { subject: 'center' },
  BIRD_EYE:         { subject: 'center' },
  POV:              { subject: 'A' },
  MACRO:            { subject: 'A' },
  PROFILE:          { subject: 'A', az: '1.57' },
  INSERT:           { subject: 'A' },
});

/**
 * 根据镜头类型推断专业的镜头运动
 * 增强版：支持正反打、推拉、环绕等电影级镜头
 */
function _inferCinematicCamera(shotType, angle, distance, explicit, camY, camDist, startT, shotDur, hasFight, trajectory, elevRad, dimSuffix = '', anchor = null, anchorExplicit = false) {
  const events = [];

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
    events.push(`${startT}: cut shot=low subject=center${distSuffix}`);
    events.push(`${(startT + shotDur * 0.5).toFixed(1)}: shot shot=high subject=center dur=${(shotDur * 0.5).toFixed(1)}${distSuffix}`);
  } else if (shotType === '动作覆盖') {
    // 动作场景：侧面机位（方位角 90°）展现动作幅度，辅以环绕
    events.push(`${startT}: cut shot=medium_wide subject=center az=1.57${viewSuffix}${elevSuffix}${distSuffix}`);
    if (shotDur > 2) {
      events.push(`${(startT + 1).toFixed(1)}: orbit center=0,17,0 radius=8 height=16 dur=${Math.min(shotDur - 1, 3).toFixed(1)} angle=1.57`);
    }
  } else {
    // 景别推断：中文景别名 → SHOT_LEXICON 大写 key → 宏英文小写 shot 值
    const shotKey = resolveShotKeyByChinese(shotType);
    if (shotKey) {
      const macroShot = SHOT_MACRO_SHOT[shotKey];
      const framing = SHOT_FRAMING[shotKey] || { subject: 'center' };
      // ★ 第33轮·工单F：分镜描述文本命中锚点（matchAnchorFromText(desc)）→ 追加 anchor=。
      //   【零回归】描述无部位词 ⇒ anchor 为 null ⇒ 后缀空串，行文本逐字节不变。
      //   【只挂静态取景行】orbit/move/升降/动作覆盖分支不挂（绝对世界机位，锚点无主或
      //   属运动语义）；OVER_SHOULDER 不挂——执行层 OTS 分支早退忽略锚点（工单D 同口径）。
      //   【启发式边界】「她看着他的眼睛」这类跨人物指代，锚点落在取景主体（SHOT_FRAMING
      //   的 subject）身上，可能是 A 也可能是 B——分镜未指明归属时按主体处理，注释留痕。
      //   ★ 第37轮·工单L4：条件补 `|| anchorExplicit`。第33轮曾一律不给过肩写 anchor，
      //   理由是「执行层 OTS 分支早退忽略锚点」——那是**执行层缺陷**，本轮已修
      //   （resolveShotPose 的 OTS 分支现在覆盖 lookAt）。但只放行**显式**锚点：
      //   desc 动作派生（耸肩/摇头）写进过肩会把构图从「越过肩看对方」拉走。
      const anchorSuffix = (anchor && (shotKey !== 'OVER_SHOULDER' || anchorExplicit)) ? ` anchor=${anchor}` : '';
      if (shotType === '反应' || shotType === '反应镜头') {
        // 反应镜头：特写档，但切向 B 的面部（区别于正打的 A）
        events.push(`${startT}: cut shot=${macroShot} subject=B${anchorSuffix}${viewSuffix}${elevSuffix}${distSuffix}`);
      } else if (shotKey === 'OVER_SHOULDER') {
        // 过肩：从 A 身后越过其肩拍 B（外反打）
        events.push(`${startT}: cut shot=${macroShot} subject=${framing.subject} over=${framing.over}${viewSuffix}${elevSuffix}${distSuffix}`);
      } else {
        const az = framing.az ? ` az=${framing.az}` : '';
        events.push(`${startT}: cut shot=${macroShot} subject=${framing.subject}${az}${anchorSuffix}${viewSuffix}${elevSuffix}${distSuffix}`);
        if (framing.pushIn && shotDur > 3) {
          // 建立镜头：硬切远景 → 缓慢推近（用「景别过渡」表达推镜，引擎平滑插值机位）
          events.push(`${(startT + 1.5).toFixed(1)}: shot shot=medium subject=center${anchorSuffix}${viewSuffix}${elevSuffix}${distSuffix} dur=${Math.max(2, shotDur - 1.5).toFixed(1)}`);
        }
      }
    } else {
      // 未识别景别：console.warn 留痕 + 回落 medium（禁止静默回落不留痕；
      // 注：不能写 # 注释行，因 _sanitizeCameraEvents 会把它当 0 时长事件滤掉，痕会被吞）
      console.warn(`[景别推断] 未识别景别「${shotType}」→ 回落 medium`);
      events.push(`${startT}: cut shot=medium subject=center${viewSuffix}${elevSuffix}${distSuffix}`);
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
  const NO_MOVE_WORDS = ['固定机位', '固定', '静止', '不动'];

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
    if (mv && mv.channel === 'rig') {
      // 命中 20 种 rig 运镜 → `rig rig=<key>`（引擎 rigTrajectoryV2 精确执行），
      //   保留 pan_left vs arc vs whip_pan 的语义差异（关键词 if-else 只能笼统 orbit）。
      events.length = 0;
      // ★ 第34轮·工单I：rig 是执行层已消费 anchor 的三类之一（另两类 cut/shot），
      //   但本处此前恒 `subject=center` 且不带 anchor ⇒ 「推近看他眼神」的 rig 行丢构图。
      //   部位锚点必然归属某个具体角色，`center`（双人中点）无法承载 ⇒ 有锚点时主体收敛到 A。
      //   无锚点 ⇒ 输出与旧版逐字节一致（subject 仍 center、无 anchor 段）。
      const rigSubject = anchor ? 'A' : 'center';
      const rigAnchor = anchor ? ` anchor=${anchor}` : '';
      events.push(`${startT}: rig rig=${mv.rig} subject=${rigSubject} dur=${shotDur.toFixed(1)}${rigAnchor}`);
    } else if (mv && mv.channel === 'follow') {
      // 第三人称跟随偏移（引擎锁定主体）—— 非 rig 运镜。
      events.length = 0;
      events.push(`${startT}: follow target=A offset=12,10,12`);
    } else if (mv && mv.channel === 'support') {
      // 运动质感（HANDHELD, type=shake）—— 非 rig ⇒ **不覆盖机位事件**，改作后缀追加。
      // 仅当 shot 未显式给 support 时追加，避免与 dimSuffix 里已有的 `support=` 打架。
      if (!/\bsupport=/.test(dimSuffix)) moveSuffix = ` support=${mv.support}`;
    } else if (PAN_SWEEP_WORDS.some(w => trajectory.includes(w))) {
      // 泛化横摇（无左右方向信息的必然结果）：机位固定，视线从左扫到右。
      events.length = 0;
      events.push(`${startT}: move to=0,${Math.round(camY)},${Math.round(camDist)} lookAt=-3,17,0 dur=${(shotDur * 0.5).toFixed(1)}`);
      events.push(`${(startT + shotDur * 0.5).toFixed(1)}: move to=0,${Math.round(camY)},${Math.round(camDist)} lookAt=3,17,0 dur=${(shotDur * 0.5).toFixed(1)}`);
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
    medium_close: '中近景', close: '特写', extreme_close: '大特写',
    ots: '过肩', pov: '主观视点', low: '仰角', high: '俯角', bird_eye: '鸟瞰',
    macro: '微距', profile: '侧面', insert: '插入镜头'
  };
  const camNames = { move: '推拉', orbit: '环绕', follow: '跟随', stop: '静止' };
  const viewMap = { wide: '俯视', extreme_wide: '俯视', bird_eye: '俯视', high: '俯视', low: '仰视' };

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
    // 回退：宏未写 [镜头] 区块时，按人物动作生成镜头
    for (let i = 0; i < allActions.length; i++) {
      const action = allActions[i];
      const nextTime = i < allActions.length - 1 ? allActions[i + 1].time : action.time + 3;
      const duration = Math.max(1, nextTime - action.time);
      const name = actionNames[action.type] || action.type;

      let shotType = '中景';
      let angle = '平视';
      let trajectory = '';
      if (i === 0) { shotType = '远景'; angle = '俯视'; trajectory = '缓慢推进'; }
      else if (action.type === 'attack' || action.type === 'kick' || action.type === 'uppercut') { shotType = '特写'; angle = '仰视'; trajectory = '快速跟拍'; }
      else if (action.type === 'cast') { shotType = '近景'; angle = '仰视'; trajectory = '环绕'; }
      else if (action.type === 'hit') { shotType = '近景'; angle = '俯视'; trajectory = '微摇'; }
      else if (action.type === 'dodge' || action.type === 'backstep') { shotType = '中景'; angle = '平视'; trajectory = '快速横移'; }
      else if (action.type === 'cheer' || action.type === 'jump') { shotType = '全景'; angle = '仰视'; trajectory = '升降'; }
      else if (action.type === 'wave' || action.type === 'point') { shotType = '近景'; angle = '平视'; trajectory = ''; }
      else if (action.type === 'bow') { shotType = '中景'; angle = '俯视'; trajectory = ''; }
      else if (action.type === 'look_around') { shotType = '中景'; angle = '平视'; trajectory = '缓慢环绕'; }
      else if (action.type === 'stretch' || action.type === 'shrug') { shotType = '中景'; angle = '平视'; trajectory = ''; }
      else if (action.type === 'walk') { shotType = '全景'; angle = '平视'; trajectory = '跟随'; }
      else if (action.type === 'nod' || action.type === 'shake_head') { shotType = '近景'; angle = '平视'; trajectory = ''; }
      else if (action.type === 'idle' || action.type === 'stop') { shotType = '中景'; angle = '平视'; trajectory = ''; }
      if (shotNum > 1 && shotNum % 2 === 0 && ['wave','nod','point','bow','shrug','idle'].includes(action.type)) {
        shotType = '近景'; trajectory = trajectory || '正反打';
      }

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

  // 检查皮肤是否合法
  const skinMatch = macroText.match(/skin=(\w+)/g);
  if (skinMatch) {
    for (const s of skinMatch) {
      const skinName = s.split('=')[1];
      if (!AVAILABLE_SKINS.includes(skinName)) {
        errors.push(`未知皮肤: "${skinName}" (可用: ${AVAILABLE_SKINS.join(', ')})`);
      }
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
