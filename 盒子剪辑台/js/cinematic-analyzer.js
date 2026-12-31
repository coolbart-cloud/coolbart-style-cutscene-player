/**
 * 电影级分析引擎 - Cinematic Analyzer Engine
 * 
 * 核心使命：将自然语言剧情 → 电影级精细分镜 + 宏命令的中间分析层
 * 
 * 设计理念：
 * - 导演视角：根据叙事意图选择镜头语法（景别、运动、角度）
 * - 分镜师视角：将每个场景拆解为精确的时间线片段
 * - 编程视角：将分析结果转化为可执行的宏命令序列
 * 
 * 分析流程：
 * 1. 情感弧线分析 → 识别情感节拍（紧张/释放/高潮/解决）
 * 2. 空间布局分析 → 角色走位（blocking）与环境关系
 * 3. 镜头语法选择 → 基于叙事意图的镜头编排
 * 4. 动作编排细化 → 从粗粒度动作到精细动作序列
 * 5. 节奏控制 → 镜头时长、切换频率、运动速度
 */

import { SHOT_TYPES, CAMERA_MOVES } from './shot-system.js?v=202612292140';
import { matchShotByEmotion, decidePhaseShot, classifySentence, isFilmableResidual, hasDisplacement, ACTION_FRAMING, DISPLACEMENT_BEATS } from './shot-lexicon.js?v=202612292140';
import { getActionMeta } from './node-registry.js?v=202612292140';
import { sentenceShotDuration, speechSeconds, spokenCharCount, actionNaturalCost } from './time-cost.js?v=202612292140';
// ★ 第96轮 W1-A：动作覆盖切片（共享件唯一真源；本文件只 import，不复制表）。
import { planActionCoverage, COVERAGE_POLICY } from './action-coverage.js?v=202612292140';
import {
  V4_BODY,
  SHOT_LOOK_HEIGHT,
  v4EyeLevel,
  computeCameraPose,
  findEmotionBeatAtTime,
  distributeBeats,
  matchActionFromText,
  ACTION_LEXICON,
  FRAMING_CUE_RE,
  resolveAnchorsInFramingCue,
} from './cinematic-grammar.js?v=202612292140';
// WP18-5-1：引号掩码 + 分句/子句切分单一底座（等长掩码保证偏移 1:1 可回原文）
import { maskDialogue, segmentNarrative } from './narrative/narrative-segmentation.mjs?v=202612292140';
import { buildRoleRegistry } from './narrative/role-registry.mjs?v=202612292140';
import { extractStoryEvents } from './narrative/story-events.mjs?v=202612292140';
import { inferFunctionTag, validateShotScaleArc } from './converters/shot-arc-policy.mjs?v=202612292140';

// ★ 第99轮 W2：长对话本地降级「景别去饱和守卫」阈值（导出供判据锚定）。
//   仅当分镜镜数 ≥ minShots 且过肩占比 > maxRatio 时触发；短样本（≤11 镜）不触发 ⇒ 既有判据零回归。
export const OTS_GUARD = Object.freeze({ minShots: 12, maxRatio: 0.5 });

// ============================================================================
// 情感分析 - 识别故事中的情感节拍
// ============================================================================

export const EMOTION_BEATS = {
  // 情感节拍类型 → 镜头语法映射。
  // ★ 收敛：节拍不再自带 shotType；景别由 emotionTag 经 shot-lexicon 的
  //   matchShotByEmotion 反查派生（单一真值 SHOT_LEXICON.emotion），
  //   消除「EMOTION_BEATS 说 X，SHOT_LEXICON 说 Y」的分裂。
  //   emotionTag 必须取自已存在于 SHOT_LEXICON 的情绪标签（不得新增词）。
  // ★ 第186轮·缺陷②「对峙双表歧义」收敛：keywords 是「关键词→节拍」的编译期真值，
  //   每个关键词必须只归一个节拍（首匹配胜出，同词入双表会造成词级分裂）。
  //   已消除四处双表歧义：对峙/威胁 → CONFRONTATION，离开/告别 → DEPARTURE。
  TENSION_BUILD: {
    name: '紧张升级',
    keywords: ['紧张', '危险', '逼近', '沉默', '准备', '蓄力', '凝视'],
    emotionTag: '紧张情绪',
    cameraGrammar: {
      cameraMove: 'DOLLY_IN',
      speed: 'slow',
      duration: 3.0,
    },
    characterStyle: 'subtle', // 微妙动作
  },
  TENSION_RELEASE: {
    name: '紧张释放',
    keywords: ['松口气', '安心', '安全', '撤退', '逃避', '和解'],
    emotionTag: '松弛',
    cameraGrammar: {
      cameraMove: 'DOLLY_OUT',
      speed: 'medium',
      duration: 2.5,
    },
    characterStyle: 'relaxed',
  },
  CLIMAX: {
    name: '高潮爆发',
    keywords: ['爆发', '决战', '最终', '全力', '必杀', '冲击', '对决', '顶点'],
    emotionTag: '紧张情绪',
    cameraGrammar: {
      cameraMove: 'DOLLY_IN',
      speed: 'fast',
      duration: 4.0,
    },
    characterStyle: 'intense',
  },
  REVELATION: {
    name: '揭示/转折',
    keywords: ['发现', '惊讶', '转折', '揭示', '突然', '意外', '震惊', '真相'],
    emotionTag: '紧张情绪',
    cameraGrammar: {
      cameraMove: 'DOLLY_IN',
      speed: 'fast',
      duration: 5.0,
    },
    characterStyle: 'reactive',
  },
  EMOTIONAL_PEAK: {
    name: '情感高峰',
    keywords: ['感动', '拥抱', '眼泪', '重逢', '牺牲', '承诺', '誓言', '珍惜'],
    emotionTag: '内心世界',
    cameraGrammar: {
      cameraMove: 'DOLLY_IN',
      speed: 'slow',
      duration: 4.0,
    },
    characterStyle: 'emotional',
  },
  CALM: {
    name: '平静/日常',
    keywords: ['日常', '平静', '聊天', '闲谈', '等待', '休息', '宁静', '悠闲'],
    emotionTag: '平和',
    cameraGrammar: {
      cameraMove: null,
      speed: 'slow',
      duration: 4.0,
    },
    characterStyle: 'natural',
  },
  INTRODUCTION: {
    name: '角色登场',
    keywords: ['出现', '登场', '到来', '走近', '现身', '从远处', '走来'],
    emotionTag: '环境交代',
    cameraGrammar: {
      cameraMove: 'CRANE_DOWN',
      speed: 'slow',
      duration: 4.0,
    },
    characterStyle: 'entrance',
  },
  DEPARTURE: {
    name: '角色离去',
    keywords: ['离开', '离去', '消失', '远去', '告别', '背影', '转身走'],
    emotionTag: '走动交代',
    cameraGrammar: {
      cameraMove: 'DOLLY_OUT',
      speed: 'slow',
      duration: 3.5,
    },
    characterStyle: 'exit',
  },
  CONFRONTATION: {
    name: '冲突/对抗',
    keywords: ['对抗', '冲突', '争吵', '争论', '对峙', '交锋', '挑战', '威胁'],
    emotionTag: '对峙',
    cameraGrammar: {
      cameraMove: 'DOLLY_IN',
      speed: 'medium',
      duration: 2.5,
    },
    characterStyle: 'aggressive',
  },
  VICTORY: {
    name: '胜利/庆祝',
    keywords: ['胜利', '庆祝', '欢呼', '凯旋', '成功', '打败', '获胜', '喜悦'],
    emotionTag: '动作场面',
    cameraGrammar: {
      cameraMove: 'CRANE_UP',
      speed: 'medium',
      duration: 3.5,
    },
    characterStyle: 'celebration',
  },
  DEFEAT: {
    name: '失败/悲伤',
    keywords: ['失败', '倒下', '受伤', '痛苦', '悲伤', '绝望', '崩溃', '失落'],
    emotionTag: '挫败',
    cameraGrammar: {
      cameraMove: 'DOLLY_OUT',
      speed: 'slow',
      duration: 3.5,
    },
    characterStyle: 'defeated',
  },
};

/**
 * 情绪节拍 → 景别：由 emotionTag 反查 shot-lexicon 的「景别→情绪标签」单一真值。
 * EMOTION_BEATS 不再自带 shotType；景别统一经 matchShotByEmotion(emotionTag) 派生。
 * emotionTag 是编译期常量（取自 SHOT_LEXICON.emotion），反查失败即数据错误，
 * 直接抛错，禁止静默回落（这是收敛正确性的硬约束）。
 */
function resolveBeatShotType(beat) {
  const shotType = matchShotByEmotion(beat.emotionTag);
  if (!shotType) {
    throw new Error(
      `[情绪→景别] EMOTION_BEATS 节拍「${beat.name || beat.type}」的 emotionTag「${beat.emotionTag}」` +
      `未收录于 SHOT_LEXICON（单一真值），无法反查景别`
    );
  }
  return shotType;
}

/** 由节拍拼装完整镜头语法：景别来自 shot-lexicon，运镜/速度/时长来自节拍本身（更高层语法）。 */
function buildBeatCameraGrammar(beat) {
  return {
    shotType: resolveBeatShotType(beat),
    cameraMove: beat.cameraGrammar.cameraMove,
    speed: beat.cameraGrammar.speed,
    duration: beat.cameraGrammar.duration,
  };
}

// ============================================================================
// 角色走位分析 - Character Blocking
// ============================================================================

export const BLOCKING_TEMPLATES = {
  // 角色走位模板
  FACE_TO_FACE: {
    name: '面对面',
    positions: { A: [-2, 15, 0], B: [2, 15, 0] },
    facing: { A: 'B', B: 'A' },
    distance: 4,
    purpose: '对话、对峙、对抗场景',
  },
  SIDE_BY_SIDE: {
    name: '并肩',
    positions: { A: [-1, 15, 0], B: [1, 15, -1] },
    facing: { A: 'forward', B: 'forward' },
    distance: 2,
    purpose: '同行、观察、并肩作战',
  },
  STAGGERED: {
    name: '前后错开',
    positions: { A: [-3, 15, 0], B: [1, 15, 2] },
    facing: { A: 'B', B: 'forward' },
    distance: 5,
    purpose: '追击、埋伏、观察',
  },
  FAR_APART: {
    name: '远距离',
    positions: { A: [-5, 15, 0], B: [5, 15, 0] },
    facing: { A: 'B', B: 'A' },
    distance: 10,
    purpose: '建立镜头、决斗对峙',
  },
  CIRCLE: {
    name: '环绕',
    positions: { A: [-2, 15, 0], B: [2, 15, 0] },
    facing: { A: 'B', B: 'A' },
    distance: 4,
    orbitRadius: 3,
    purpose: '环绕战斗、试探',
  },
};

// ============================================================================
// 动作编排库 - Action Choreography
// ============================================================================

export const ACTION_CHOREOGRAPHY = {
  // 打招呼序列
  greeting: {
    phases: [
      { name: '走近', duration: 5.0, actions: [
        { char: 'A', type: 'walk', path: [[-5,15,0], [-1,15,0]], speed: 2 },
        { char: 'B', type: 'walk', path: [[5,15,0], [1,15,0]], speed: 2 },
      ]},
      { name: '驻足相视', duration: 0.5, actions: [
        { char: 'A', type: 'stop' },
        { char: 'B', type: 'stop' },
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
      ]},
      { name: '挥手致意', duration: 5.0, actions: [
        { char: 'A', type: 'wave', duration: 2 },
      ]},
      { name: '鞠躬回礼', duration: 4.0, actions: [
        { char: 'B', type: 'bow', duration: 4.0 },
      ]},
      { name: '点头确认', duration: 2.5, actions: [
        { char: 'A', type: 'nod', duration: 2.5 },
      ]},
    ],
    totalDuration: 20,
  },

  // 对话序列
  conversation: {
    phases: [
      { name: '走近站位', duration: 4.0, actions: [
        { char: 'A', type: 'walk', path: [[-4,15,0], [-1,15,0]], speed: 2 },
        { char: 'B', type: 'walk', path: [[4,15,0], [1,15,0]], speed: 2 },
      ]},
      { name: '面对面', duration: 0.3, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
      ]},
      { name: 'A发言', duration: 5.0, actions: [
        { char: 'A', type: 'point', duration: 4.0 },
        { char: 'A', type: 'nod', duration: 0.5 },
      ]},
      { name: 'B反应', duration: 4.0, actions: [
        { char: 'B', type: 'shake_head', duration: 2.5 },
        { char: 'B', type: 'look_around', duration: 1 },
      ]},
      { name: 'A强调', duration: 4.0, actions: [
        { char: 'A', type: 'point', duration: 1 },
      ]},
      { name: 'B接受', duration: 3.0, actions: [
        { char: 'B', type: 'nod', duration: 2.5 },
      ]},
    ],
    totalDuration: 30,
  },

  // 战斗序列 - 轻量级
  fight_light: {
    phases: [
      { name: '对峙试探', duration: 5.0, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
        { char: 'A', type: 'stretch', duration: 4.0 },
        { char: 'B', type: 'look_around', duration: 1 },
      ]},
      { name: '第一轮交锋', duration: 3.0, actions: [
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'dodge', duration: 0.5 },
        { char: 'B', type: 'attack', duration: 2.5 },
        { char: 'A', type: 'dodge', duration: 0.5 },
        { char: 'A', type: 'kick', duration: 2.5 },
        { char: 'B', type: 'hit', duration: 0.5 },
      ]},
      { name: '短暂对峙', duration: 4.0, actions: [
        { char: 'B', type: 'backstep', duration: 0.7 },
        { char: 'A', type: 'face', target: 'B' },
      ]},
      { name: '第二轮交锋', duration: 3.0, actions: [
        { char: 'B', type: 'attack', duration: 2.5 },
        { char: 'A', type: 'hit', duration: 0.5 },
        { char: 'A', type: 'backstep', duration: 0.7 },
        { char: 'A', type: 'uppercut', duration: 1 },
        { char: 'B', type: 'hit', duration: 0.5 },
      ]},
    ],
    totalDuration: 25,
  },

  // 战斗序列 - 中量级
  fight_medium: {
    phases: [
      { name: '远距离对峙', duration: 5.0, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
        { char: 'A', type: 'stretch', duration: 4.0 },
        { char: 'B', type: 'look_around', duration: 1 },
      ]},
      { name: '接近', duration: 4.0, actions: [
        { char: 'A', type: 'walk', path: [[-5,15,0], [-2,15,0]], speed: 2 },
        { char: 'B', type: 'walk', path: [[5,15,0], [2,15,0]], speed: 2 },
      ]},
      { name: '第一轮交锋', duration: 3.0, actions: [
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'dodge', duration: 0.5 },
        { char: 'B', type: 'kick', duration: 2.5 },
        { char: 'A', type: 'dodge', duration: 0.5 },
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'hit', duration: 0.5 },
      ]},
      { name: 'B反击', duration: 2.5, actions: [
        { char: 'B', type: 'backstep', duration: 0.7 },
        { char: 'B', type: 'attack', duration: 2.5 },
        { char: 'A', type: 'hit', duration: 0.5 },
        { char: 'A', type: 'backstep', duration: 0.7 },
      ]},
      { name: 'A蓄力重击', duration: 2.5, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'A', type: 'uppercut', duration: 1 },
        { char: 'B', type: 'hit', duration: 0.5 },
        { char: 'B', type: 'shake_head', duration: 0.5 },
      ]},
      { name: 'B最后的反击', duration: 2.5, actions: [
        { char: 'B', type: 'dodge', duration: 0.5 },
        { char: 'B', type: 'kick', duration: 2.5 },
        { char: 'A', type: 'hit', duration: 0.5 },
        { char: 'A', type: 'backstep', duration: 0.7 },
      ]},
      { name: '对峙收场', duration: 4.0, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
      ]},
    ],
    totalDuration: 45,
  },

  // 战斗序列 - 重量级
  fight_heavy: {
    phases: [
      { name: '建立对峙', duration: 2.5, actions: [
        { char: 'A', type: 'walk', path: [[-6,15,0], [-3,15,0]], speed: 2 },
        { char: 'B', type: 'walk', path: [[6,15,0], [3,15,0]], speed: 2 },
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
        { char: 'A', type: 'stretch', duration: 4.0 },
      ]},
      { name: '试探', duration: 5.0, actions: [
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'dodge', duration: 0.5 },
        { char: 'B', type: 'attack', duration: 2.5 },
        { char: 'A', type: 'dodge', duration: 0.5 },
      ]},
      { name: '第一轮交锋', duration: 3.5, actions: [
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'hit', duration: 0.5 },
        { char: 'A', type: 'kick', duration: 2.5 },
        { char: 'B', type: 'dodge', duration: 0.5 },
        { char: 'B', type: 'attack', duration: 2.5 },
        { char: 'A', type: 'hit', duration: 0.5 },
        { char: 'A', type: 'backstep', duration: 0.7 },
      ]},
      { name: '短暂喘息', duration: 4.0, actions: [
        { char: 'A', type: 'shrug', duration: 1 },
        { char: 'B', type: 'shake_head', duration: 0.5 },
      ]},
      { name: '第二轮交锋', duration: 3.5, actions: [
        { char: 'A', type: 'uppercut', duration: 1 },
        { char: 'B', type: 'hit', duration: 0.5 },
        { char: 'B', type: 'backstep', duration: 0.7 },
        { char: 'B', type: 'kick', duration: 2.5 },
        { char: 'A', type: 'dodge', duration: 0.5 },
        { char: 'A', type: 'attack', duration: 2.5 },
        { char: 'B', type: 'hit', duration: 0.5 },
      ]},
      { name: '高潮蓄力', duration: 5.0, actions: [
        { char: 'B', type: 'backstep', duration: 0.7 },
        { char: 'A', type: 'face', target: 'B' },
        { char: 'A', type: 'jump', duration: 2.5 },
      ]},
      { name: '终极一击', duration: 5.0, actions: [
        { char: 'A', type: 'attack', duration: 1 },
        { char: 'B', type: 'hit', duration: 0.5 },
        { char: 'B', type: 'hit', duration: 0.5 },
      ]},
      { name: '战后', duration: 5.0, actions: [
        { char: 'B', type: 'sit', duration: 4.0 },
        { char: 'A', type: 'cheer', duration: 4.0 },
      ]},
    ],
    totalDuration: 60,
  },

  // 庆祝序列
  celebration: {
    phases: [
      { name: '对视确认', duration: 3.0, actions: [
        { char: 'A', type: 'face', target: 'B' },
        { char: 'B', type: 'face', target: 'A' },
      ]},
      { name: '喜悦跳跃', duration: 4.0, actions: [
        { char: 'A', type: 'jump', duration: 2.5 },
        { char: 'B', type: 'jump', duration: 2.5 },
      ]},
      { name: '欢呼庆祝', duration: 5.0, actions: [
        { char: 'A', type: 'cheer', duration: 2 },
        { char: 'B', type: 'cheer', duration: 2 },
      ]},
      { name: '互相致意', duration: 5.0, actions: [
        { char: 'A', type: 'wave', duration: 4.0 },
        { char: 'B', type: 'bow', duration: 4.0 },
      ]},
      { name: '伸展放松', duration: 4.0, actions: [
        { char: 'A', type: 'stretch', duration: 4.0 },
        { char: 'B', type: 'nod', duration: 2.5 },
      ]},
    ],
    totalDuration: 25,
  },
};

// ============================================================================
// 镜头编排模板 - Camera Choreography Templates
// ============================================================================

export const CAMERA_CHOREOGRAPHY = {
  // 镜头编排模板 - 基于场景类型（专业电影级节奏：每镜头5-8秒）
  greeting: [
    { time: 0, type: 'establish', shotType: 'EXTREME_WIDE', desc: '建立镜头：展示整个场景' },
    { time: 6, type: 'approach', shotType: 'MEDIUM_WIDE', move: 'TRACKING', desc: '跟随角色走近' },
    { time: 12, type: 'shot_reverse', shotType: 'OVER_SHOULDER', desc: '正反打：A视角' },
    { time: 17, type: 'reaction', shotType: 'CLOSE_UP', desc: 'B反应特写' },
    { time: 20, type: 'closing', shotType: 'MEDIUM', move: 'DOLLY_OUT', desc: '收镜：两人互动全景' },
  ],
  conversation: [
    { time: 0, type: 'establish', shotType: 'WIDE', desc: '建立镜头' },
    { time: 6, type: 'shot_reverse_A', shotType: 'OVER_SHOULDER', desc: '正反打：A说话（过B肩）' },
    { time: 12, type: 'shot_reverse_B', shotType: 'OVER_SHOULDER', desc: '正反打：B反应（过A肩）' },
    { time: 18, type: 'reaction', shotType: 'CLOSE_UP', desc: 'A强调观点特写' },
    { time: 23, type: 'two_shot', shotType: 'MEDIUM', desc: '双人镜头：对话总结' },
    { time: 28, type: 'closing', shotType: 'MEDIUM_WIDE', move: 'DOLLY_OUT', desc: '收镜' },
  ],
  fight_light: [
    { time: 0, type: 'establish', shotType: 'WIDE', desc: '建立对峙' },
    { time: 6, type: 'action', shotType: 'MEDIUM', move: 'TRACKING', desc: '跟随A进攻' },
    { time: 14, type: 'action', shotType: 'CLOSE_UP', move: 'DOLLY_IN', desc: 'A蓄力重击特写' },
    { time: 22, type: 'action', shotType: 'MEDIUM', desc: 'B反击中景' },
    { time: 30, type: 'closing', shotType: 'MEDIUM_WIDE', desc: '对峙收场' },
  ],
  fight_medium: [
    { time: 0, type: 'establish', shotType: 'EXTREME_WIDE', desc: '远景建立' },
    { time: 6, type: 'approach', shotType: 'MEDIUM_WIDE', move: 'CRANE_DOWN', desc: '降镜聚焦对峙' },
    { time: 12, type: 'action', shotType: 'MEDIUM', move: 'TRACKING', desc: '跟随交锋' },
    { time: 22, type: 'reaction', shotType: 'CLOSE_UP', desc: '受击反应特写' },
    { time: 28, type: 'action', shotType: 'MEDIUM', desc: '蓄力重击中景' },
    { time: 36, type: 'dynamic', shotType: 'LOW_ANGLE', move: 'ORBIT_CW', desc: '环绕仰角：高潮蓄力' },
    { time: 46, type: 'climax', shotType: 'CLOSE_UP', move: 'DOLLY_IN', desc: '终极一击特写' },
    { time: 52, type: 'closing', shotType: 'WIDE', move: 'CRANE_UP', desc: '升镜收场' },
  ],
  fight_heavy: [
    { time: 0, type: 'establish', shotType: 'EXTREME_WIDE', move: 'CRANE_DOWN', desc: '远景建立+降镜' },
    { time: 8, type: 'tension', shotType: 'MEDIUM_CLOSE_UP', move: 'DOLLY_IN', desc: '对峙紧张推镜' },
    { time: 16, type: 'action', shotType: 'MEDIUM', desc: '试探交锋中景' },
    { time: 28, type: 'dynamic', shotType: 'LOW_ANGLE', desc: '仰角第一轮交锋' },
    { time: 40, type: 'reaction', shotType: 'CLOSE_UP', desc: '喘息反应特写' },
    { time: 48, type: 'action', shotType: 'MEDIUM', move: 'TRACKING', desc: '第二轮交锋跟随' },
    { time: 60, type: 'climax_build', shotType: 'MEDIUM_CLOSE_UP', move: 'DOLLY_IN', desc: '高潮蓄力推镜' },
    { time: 70, type: 'climax', shotType: 'EXTREME_CLOSE_UP', move: 'DOLLY_IN', desc: '终极一击大特写' },
    { time: 78, type: 'aftermath', shotType: 'HIGH_ANGLE', desc: '战后俯角' },
    { time: 85, type: 'closing', shotType: 'WIDE', move: 'CRANE_UP', desc: '升镜收场' },
  ],
  celebration: [
    { time: 0, type: 'establish', shotType: 'MEDIUM', desc: '建立双人镜头' },
    { time: 5, type: 'reaction', shotType: 'CLOSE_UP', desc: 'A喜悦特写' },
    { time: 10, type: 'dynamic', shotType: 'MEDIUM_WIDE', move: 'ORBIT_CW', desc: '环绕庆祝' },
    { time: 18, type: 'reaction', shotType: 'CLOSE_UP', desc: 'B欢呼特写' },
    { time: 23, type: 'two_shot', shotType: 'MEDIUM', desc: '双人互动' },
    { time: 28, type: 'closing', shotType: 'WIDE', move: 'CRANE_UP', desc: '升镜结束' },
  ],
};

// ============================================================================
// 编排层动作识别（第38轮 · 工单 L1）
// ============================================================================

/** 战斗类动作：需要「攻防错位配对」（A 出手 + B 受击/闪避），社交类只加克制反应。 */
const COMBAT_BEATS = Object.freeze(new Set([
  'attack', 'kick', 'uppercut', 'combo', 'cast', 'dodge', 'backstep', 'hit', 'stagger',
]));

/**
 * 模板阶段 → 动作语义（只登记「整段就是那个动作」的阶段）。
 *
 * ★ 为什么不直接读 `phase.actions[0].type`：模板里的动作是**怎么演**，不是**拍什么**。
 *   `A发言` 用 point 演、`B反应` 用 shake_head 演，若据此定景别，对话模板的正反打
 *   会被打散成中远景/中近景（实测踩到：镜头3「A发言」变中远景·距离8）。
 * ★ 对话模板（走近站位/面对面/A发言/B反应/A强调/B接受）刻意**不登记** ——
 *   那两个人在对话，景别语法是正反打，与"用什么手势说话"无关。
 * ★ 闭合：判据断言 ①每个 key 都是 ACTION_CHOREOGRAPHY 里真实存在的 phase 名
 *   ②每个 value ∈ ACTION_FRAMING。改名会让判据变红，而不是静默失效。
 */
export const PHASE_ACTION_TYPE = Object.freeze({
  '试探': 'attack',
  '第一轮交锋': 'attack',
  '第二轮交锋': 'attack',
  'B反击': 'attack',
  'A蓄力重击': 'uppercut',
  'B最后的反击': 'kick',
  '高潮蓄力': 'jump',
  '终极一击': 'attack',
  '战后': 'sit',
});

/** 动作中文名：取 node-registry 的 `cn[0]`（与 translation-agent「ACTIONS 单一真值」同口径） */
function _actionLabel(type) {
  const meta = getActionMeta(type);
  return (meta && Array.isArray(meta.cn) && meta.cn[0]) || type;
}

/**
 * 编排层动作识别：只在「可取景子域」里扫 `ACTION_LEXICON`。
 *
 * 为什么不直接用 `matchActionFromText`（全量首匹配）：
 * 该表把 50 余个武器招式排在表头，一句「他侧身格挡后点头」会先命中 `turn_deflect`，
 * 而 `turn_deflect ∉ ACTION_FRAMING` ⇒ 整句被丢弃，「点头」永远轮不到
 * ——与第36轮锚点「matchAnchorFromText 只返表序第一个命中」是同一类陷阱。
 * 这里按"能取景"过滤后再取表序第一个，语义 = 「这句里第一个能拍的动作」。
 *
 * @param {string} text 一句话
 * @returns {string|null} 引擎动作 type（∈ ACTION_FRAMING）或 null
 */
function _matchChoreoAction(text) {
  if (!text) return null;
  for (const entry of ACTION_LEXICON) {
    if (!Object.hasOwn(ACTION_FRAMING, entry.anchor)) continue;   // 不可取景 ⇒ 不编排
    if (DISPLACEMENT_BEATS.has(entry.anchor)) continue;           // walk/run 由入场/退场 phase 编排（需 path）
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
}

/**
 * 句子原文 → 分镜 desc 的安全形式（第39轮·工单L2）。
 *
 * 为什么必须清洗：分镜行是 `景别·视角 | 距离N | desc → 运镜` 的**竖线/箭头分隔结构**，
 * 原句一旦自带 `|` `→` 就会把行结构切碎；`（）` 是「器械·调度」括注的语法位，原句带括号会混淆。
 * 另外项目内部惯例用 `·` 做同级分隔（`特写·平视`、`（手持·跟随）`），逗号改 `·` 与之一致。
 *
 * 台词处理：引号内是**字幕**的载体，不是画面描述。电影语法里"他说话"时画面是"他在说话"，
 * 所以引号内容整体剥掉；整句只有台词时（「你去哪？」）才保留台词文字作画面描述（否则 desc 为空）。
 *
 * @param {string} raw 原句（不含句末标点也可）
 * @returns {string} 清洗后的 desc；全为标点时返回 ''（调用方跳过该句）
 */
export function cleanSentenceForDesc(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const DIALOGUE = /[「」『』“”][^」』“”]*[」』“”]/g;
  const outside = s.replace(DIALOGUE, ' ').trim();
  if (outside) s = outside;              // 有画面描述 ⇒ 台词交给字幕，不重复
  s = s
    .replace(/[|→]/g, '·')               // 行结构分隔符
    .replace(/[（）()〔〕\[\]【】]/g, '')  // 括注语法位
    .replace(/[，。！？；：、,.!?;:]/g, '·')
    .replace(/[「」『』""'']/g, '')
    .replace(/\s+/g, ' ')
    // 台词被剥掉后留下占位空格 ⇒「他放下酒杯·低声说道· 她沉默了很久」中间多一个空格。
    // 分隔符两侧的空白一律吃掉（只做归一化，不改变任何文字）。
    .replace(/\s*·\s*/g, '·')
    .replace(/^·+|·+$/g, '')
    .trim();
  if (s.length > 28) s = s.slice(0, 28).replace(/·+$/, '');   // 分镜行长度预算
  return s;
}

/**
 * 句子驱动编舞（第39轮·工单L2）：零可取景动作时的**最低保真**回退。
 *
 * 设计取舍（工单 §3 方案对照）：
 *   · `actions` **故意为空** —— 故事里本来就没有引擎能执行的动作。编一套出来就是回到老问题
 *     （实测旧模板给「他握紧拳头，指节发白」演了 nod/shake_head/point 共 14 条动作）。
 *     人物站着不动，是诚实；编造动作，是错误。
 *   · 一句一镜，`name` = 该句原文（清洗后）⇒ desc 直接就是故事内容。
 *   · 景别来源 = 该句的情绪节拍（`sentenceIndex` **精确匹配**，不按时间折），
 *     因为 `_analyzeEmotionArc` 只在命中情绪词时才产生节拍，按时间均分会错位。
 *   · `sentence: true` 让景别表关闭结构位（建立/收束）——那是模板的位置语法，不该压内容。
 *
 * @param {string} storyText 故事散文
 * @param {Array} emotionArc `analyzeStory` 第 1 步的产物（可缺省）
 * @returns {{phases:Array, totalDuration:number, sentenceDriven:true}|null}
 */
function _buildSentenceChoreography(storyText, emotionArc) {
  const sentences = _splitStorySentences(storyText);
  if (sentences.length === 0) return null;

  const phases = [];
  let total = 0;
  // R7-D：句子回退镜也要带事件流已识别出的语义动作（如 look_at 抬眼），
  //   否则它只走情绪兜底 MEDIUM，动作取景族永远接不住「已识别但未成 beat」的残句。
  let sentenceEvents = [];
  try {
    sentenceEvents = extractStoryEvents(storyText, buildRoleRegistry(storyText), { explicitDurationFromText: true }).events || [];
  } catch { sentenceEvents = []; }
  for (let i = 0; i < sentences.length; i++) {
    const ev = sentenceEvents.find(e => e && e.sentenceIndex === i && e.actionType);
    // ★ 第94轮 W1-B：>8s 台词句在此拆片（每片一 phase，一 phase 一镜不变）；≤8s 原样单 phase。
    for (const phase of _sentencePhasesFor(sentences[i], emotionArc, i, { eventActionType: ev ? ev.actionType : null })) {
      phases.push(phase);
      total += phase.duration;
    }
  }
  if (phases.length === 0) return null;
  return { phases, totalDuration: Math.round(total * 10) / 10, sentenceDriven: true };
}

/**
 * 切句（第41轮·单一真源）。
 *
 * ★ 为什么必须只有一把刀：第41轮要给「内容驱动的 beat」标 `sentenceIndex`，好把未覆盖的句子
 *   按序号插回去。改前内容驱动用 `[。！？；，,\n]` 一刀切（逗号也是边界），句子驱动用
 *   `[。！？；\n]` —— 两把刀切出的句数不同，索引必然错位。
 *
 * ★ 引号内的句号不是句子边界：「他低声说道：「你好。」」直接按 `。` 切会得到
 *   `他低声说道：「你好` + `」` 两段：前半引号没闭合 ⇒ 台词剥不掉，后半只剩一个引号（实测踩到）。
 *   先给引号内标点打保护符，切完再还原。
 *
 * @param {string} storyText
 * @returns {string[]} 去空去首尾空白后的句子数组
 */
/** 引号内标点的保护符（第42轮）：每一种标点各占一个不可见字符，还原时不得互相顶替 */
const SENTENCE_GUARD = { '。': '\u0001', '！': '\u0004', '？': '\u0005', '；': '\u0006', '\n': '\u0007' };
const SENTENCE_GUARD_BACK = { '\u0001': '。', '\u0004': '！', '\u0005': '？', '\u0006': '；', '\u0007': '\n' };

function _splitStorySentences(storyText) {
  // WP18-5-1：唯一真源改调 narrative-segmentation（等长引号掩码 + 原文连续切片）。
  // 旧实现的保护符方案保留在 git 历史/备份里；此处只做薄包装，保持返回 string[] 兼容。
  const text = String(storyText == null ? '' : storyText);
  if (!text.trim()) return [];
  return segmentNarrative(text).sentences.map(x => x.text);
}

// ============================================================================
// 第77轮 · 角色名映射（说话者归属的前置条件）
// ----------------------------------------------------------------------------
// 为什么必须有这一层：本类全程只用 'A' 与 'B' 两个机位归属。故事里的人名从未映射
// 到 A/B。没有映射，`phase.sourceText` 里的「文森特说」无法变成 `target='A'`，
// 对话层就拿不到输入。
//
// 提取规则（中文，不靠词表）：收集每句句首 2 字与 3 字，按出现次数排序，取前两名。
// 出现次数必须 >= 2 才算候选。本规则依靠「人名会重复出现」这个事实成立。
// 候选少于两个时返回空对象。空对象使对话层不生效，行为与改前逐字节一致。
// ============================================================================

const SPEAKER_STOP = new Set([
  '他抬', '她抬', '他点', '她点', '他们', '她们', '两人', '众人', '所有', '这时',
  '然后', '接着', '突然', '忽然', '于是', '但是', '可是', '不过', '同时', '随后',
  '此时', '整个', '远处', '一阵', '片刻', '片刻', '空气', '四周', '周围',
]);

/** 从整篇故事提取人名到 A/B 的映射。只读，不改任何既有字段。 */
export function _buildSpeakerMap(storyText, registry = null) {
  const text = String(storyText == null ? '' : storyText);
  if (!text.trim()) return {};
  // ★ WP18-5-3：角色注册表（role-registry.mjs）派生 speakerMap —— 登记别名（英雄/村民/…）统一映射；
  //   再叠加「句首 2/3 字出现 ≥2 次」的自定义人名检测（文森特/安娜这类未登记真名）。
  const reg = registry || buildRoleRegistry(text);
  const map = {};
  // 只把**本文实际出现或显式标注**的登记别名写进 speakerMap：全文无角色的文本仍返回空映射（旧契约 D8），
  // 避免把没出场的「英雄/村民」塞进对话层导致误判对话场景。
  // R1：专名发现（中文/英文）统一在 role-registry 完成并并入 roles[role].aliases，
  // 这里只做「本文出现的别名 → 角色 id」映射；未出现别名不写入（P-77 D8 空映射契约保留）。
  for (const role of ['A', 'B']) {
    const r = reg.roles && reg.roles[role];
    const explicit = r && r.explicitLabel;
    for (const name of (r && r.aliases) || reg.aliases[role] || []) {
      if (!name) continue;
      if (text.includes(name) || explicit) map[name] = role;
    }
  }
  return map;
}

/** 在句子里找已知人名。先找句首，再找「人名 + 说话动词」。找不到返回 null。 */
export function _matchSpeakerInText(text, speakerMap) {
  const names = Object.keys(speakerMap || {}).filter(Boolean).sort((a, b) => b.length - a.length);
  const s = String(text == null ? '' : text);
  if (!names.length || !s) return null;
  for (const n of names) {
    if (s.startsWith(n)) return n;
  }
  const esc = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // WP20-2：先按“说话动词前的作用域”做分句主语回溯：
  //   「苏晴抬手指向远处的灯塔，低声说：」→ 说话分句「低声说」无主语，回退上一分句首「苏晴」。
  //   避免只认“人名+标点+说话动词”而把动作分句里的主语漏掉。
  const verbRe = /低声说|冷笑道|回应|回答|问道|说道|喊道|答道|说|道|问|答|喊|叫|低语|低声|嘟囔|咕哝|谈起|说起/g;
  let lastVerb = -1, vm;
  while ((vm = verbRe.exec(s)) !== null) lastVerb = vm.index;
  const scope = lastVerb >= 0 ? s.slice(0, lastVerb) : s;
  const clauses = scope.split(/[，,；;：:。！？!?\n]+/).map((c) => c.trim()).filter(Boolean);
  for (let i = clauses.length - 1; i >= 0; i--) {
    const clause = clauses[i].replace(/^[\s「」『』“”"'’]+/, '');
    for (const n of names) {
      if (clause.startsWith(n)) return n;
      if (new RegExp(esc(n) + '[\\s:：，,]*' + '(?:低声说|冷笑道|回答|说道|问道|答道|喊道|回应|说|道|问|答|喊|叫|低语|低声|嘟囔|咕哝|谈起|说起)$').test(clause)) return n;
    }
  }
  for (const n of names) {
    if (new RegExp(esc(n) + '[\\s:：，,]*' + '(?:低声说|冷笑道|回答|说道|问道|答道|喊道|回应|说|道|问|答|喊|叫|低语|低声|嘟囔|咕哝|谈起|说起)').test(s)) return n;
  }
  return null;
}

const DIALOGUE_VERB_RE = /说|道|问|答|喊|低语|低声|嘟囔|咕哝|谈起|说起|商量|聊|叹|开口|回应|回答/;

/**
 * 判断一个 phase 是否属于对话，并给出说话者归属。
 * @returns {null|{role:'speaker'|'listener', who:'A'|'B'|null, known:boolean, name:string|null}}
 *   null 表示不是对话句。
 */
export function _dialogueOfPhase(phase, speakerMap) {
  // ★ 插入镜（残句补拍）不进对话层。语义就是看细节，不许被过肩压掉。
  if (phase && phase.insert) return null;
  const text = String((phase && (phase.sourceText || phase.name)) || '');
  if (!text) return null;
  if (!Object.keys(speakerMap || {}).length) return null;
  const explicit = phase && typeof phase.speaker === 'string' ? phase.speaker : '';
  const name = (explicit && speakerMap[explicit]) ? explicit : _matchSpeakerInText(text, speakerMap);
  const hasQuote = /[「」『』“”]/.test(text);
  const hasVerb = DIALOGUE_VERB_RE.test(text);
  // R1：仅出现人名不算对话（「文森特沿长廊向前」是叙述）；必须同时有台词引号/说话动词/显式 speaker。
  // 叙述里常见的“谈论/说起/交谈”也算言语行为（无引号对白样本）。
  const hasSpeechAct = hasQuote || hasVerb || /说起|谈起|谈论|聊起|讲起|开口|回应|低声|交谈/.test(text);
  if (name && (explicit || hasSpeechAct)) return { role: 'speaker', who: speakerMap[name], known: true, name };
  // 有引号即视为台词。中文直角引号与弯引号在本项目只用于台词。
  // 不要求同时出现说话动词：「「好。」」这类连排台词没有动词，仍是对话。
  if (hasQuote) return { role: 'listener', who: null, known: false, name: null };
  // 有说话动词但没人名、没引号 ⇒ 仍是叙述句，不算对话。
  if (hasVerb) return null;
  return null;
}

/**
 * 子句切分（第42轮·单一真源）。
 *
 * ★ 为什么必须认台词边界：「他低声说道：「你好。」她点了点头」里**没有逗号**，
 *   旧的 `split(/[，,]/)` 把它当成一个子句 ⇒ 说话与点头无法分开 ⇒ 说话的人被派去点头。
 *   反过来 `「你好，好久不见。」` 会被逗号切开，前半引号不闭合。
 *
 * 两条规则：
 *   ① 引号内逗号**不是**子句边界（打保护符，切完还原）；
 *   ② 闭合引号后紧跟文字 ⇒ 台词结束，后面是新子句（插分隔符）。
 *
 * @param {string} sentence 一句话（不含句末标点也可）
 * @returns {{text:string,start:number,end:number}[]} 子句 + 它在**原文中的位置**
 *   （位置是给「残句拼接」用的：残句必须取原文的**连续切片**，否则 `sourceText` 不再能在
 *   原文里找到 —— 取景指令落点 `sourceText.includes(cue)` 与判据 B1 都依赖这条不变量）
 */
function _splitClauses(sentence) {
  const s = String(sentence == null ? '' : sentence).trim();
  if (!s) return [];
  // WP18-5-1：子句切分改调 narrative-segmentation（与句子切分同一把刀）。
  // 原 `_splitClauses` 的 `？`/`。` 不明感，仅切逗号与闭引号边界；segmentNarrative 的行为与此兼容，
  // 且返回的 start/end 仍是**原文连续切片**（残句拼接依赖这条不变量）。
  const segs = segmentNarrative(s);
  // 单句输入时 clause 是本句内的子句；segmentNarrative 若把输入切成多句（输入本身含句号），
  // 仍按原语义把全部子句合并返回（调用方传的是句子，正常只有一句）。
  return segs.clauses.map(c => ({ text: c.text, start: c.start, end: c.end }));
}

/**
 * ★ 第94轮 W1-B：长台词生成期拆片（>8s 必拆，总秒数不缩水）。
 *
 * 触发口径：整句含引号台词 **且** `speechSeconds(整句) > SHOT_MAX(=8)`（可念 >56 字）。
 * 纯叙述长句**不拆**——叙述没有说话时间，维持「一句一镜」既有口径（拆了会无谓改变产物）。
 *
 * 切片规则（工单 W1-B.2）：
 *   ① 优先按 `_splitClauses` 的子句边界贪心聚合：连续子句累积到本片可念 ≤56 字即切一刀；
 *   ② 单个子句自身可念 >56（引号内的逗号被 `_splitClauses` 保护不切）→ 在子句内按
 *      `，、；：` 再切；仍超则按 56 字硬切；
 *   ③ 每片是原句的**连续切片**（记录 start/end），不丢字、不改字、不跨片重排。
 */
const _HAS_DIALOGUE_RE = /[“”「」『』"][^“”「」『』"]*[“”「」『』"]/;
const _DIALOGUE_MAX_SPOKEN = 56;   // speechSeconds ≤ 8 ⇔ 可念 ≤ 56（ceil(n/8)+1 ≤ 8）

function splitDialogueChunks(sentence) {
  const s = String(sentence == null ? '' : sentence);
  if (!s) return [];
  const clauses = _splitClauses(s);
  if (clauses.length === 0) return [{ text: s, start: 0, end: s.length }];
  const pieces = [];
  for (const c of clauses) {
    if (spokenCharCount(c.text) <= _DIALOGUE_MAX_SPOKEN) { pieces.push(c); continue; }
    // 子句内再切：引号内的逗号也切（台词太长必须断句）；无标点段按 56 字硬切
    let last = 0;
    for (let i = 0; i < c.text.length; i++) {
      const isCut = /[，、；：]/.test(c.text[i]);
      const atLimit = (i - last) >= _DIALOGUE_MAX_SPOKEN;
      if (!isCut && !atLimit) continue;
      const cutAt = isCut ? i + 1 : i;
      if (cutAt > last) pieces.push({ text: c.text.slice(last, cutAt), start: c.start + last, end: c.start + cutAt });
      last = cutAt;
    }
    if (last < c.text.length) pieces.push({ text: c.text.slice(last), start: c.start + last, end: c.start + c.text.length });
  }
  // 贪心聚合：连续片累积到可念 ≤56 即切一刀
  const chunks = [];
  let run = null;
  for (const p of pieces) {
    if (!run) { run = { text: p.text, start: p.start, end: p.end }; continue; }
    const merged = s.slice(run.start, p.end);
    if (spokenCharCount(merged) <= _DIALOGUE_MAX_SPOKEN) run = { text: merged, start: run.start, end: p.end };
    else { chunks.push(run); run = { text: p.text, start: p.start, end: p.end }; }
  }
  if (run) chunks.push(run);
  return chunks;
}

/**
 * 长台词拆片的镜长预算（工单 W1-B.3）：
 * 总预算 = `speechSeconds(整句)`（**不按片各自 +1s** 重复加起收）；按各片可念字占比分，
 * round1、夹 [2.5, 8]；舍入余数补到最后一镜（不越过 [2.5, 8]）。
 * @returns {{chunks:Array<{text,start,end}>, budgets:number[]}|null} 非长台词返回 null
 */
function _dialogueChunkBudgets(sentence) {
  if (!_HAS_DIALOGUE_RE.test(String(sentence || ''))) return null;
  if (speechSeconds(sentence) <= 8) return null;
  const chunks = splitDialogueChunks(sentence);
  if (chunks.length <= 1) return null;
  const total = speechSeconds(sentence);
  const weights = chunks.map(c => Math.max(1, spokenCharCount(c.text)));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const r1 = (v) => Math.round(v * 10) / 10;
  const budgets = chunks.map((c, i) => r1(Math.min(8, Math.max(2.5, total * weights[i] / wsum))));
  const diff = r1(total - budgets.reduce((a, b) => a + b, 0));
  if (diff !== 0) {
    const last = budgets.length - 1;
    budgets[last] = r1(Math.min(8, Math.max(2.5, budgets[last] + diff)));
  }
  return { chunks, budgets };
}

/**
 * 句子 → phase 列表（W1-B 共用入口）：
 * ≤8s（或无台词）⇒ 原样单 phase（逐字节零回归）；>8s 台词句 ⇒ 拆片，每片一 phase，
 * 片 phase 复用 `_buildSentencePhase` 产基础字段，再换 `duration`（预算）与 `sourceText`（片切片）。
 */
function _sentencePhasesFor(sentence, emotionArc, si, opts = {}) {
  const plan = _dialogueChunkBudgets(sentence);
  if (!plan) {
    const phase = _buildSentencePhase(sentence, emotionArc, si, opts);
    return phase ? [phase] : [];
  }
  const phases = [];
  plan.chunks.forEach((c, i) => {
    const phase = _buildSentencePhase(c.text, emotionArc, si, opts);
    if (!phase) return;
    phase.duration = plan.budgets[i];
    phase.sourceText = c.text;
    phases.push(phase);
  });
  return phases;
}

/**
 * 单句 → 句子 phase（第39轮立契、第40轮补景别、第41轮抽成共用件）。
 *
 * 抽出来的理由：句子驱动全篇用它，内容驱动「补未覆盖句」也要用它。
 * 两处各写一份必然漂移（第40轮就踩过「同一概念两张表」）。
 *
 * @param {string} sentence 原句
 * @param {Array} emotionArc 情绪弧
 * @param {number} i 句子索引（用于精确取情绪节拍）
 * @returns {object|null} 纯标点句返回 null
 */
function _buildSentencePhase(sentence, emotionArc, i, opts = {}) {
  // 台词句（整句只有「」内容）剥完为空 ⇒ 退回"去引号原文"，画面是"人在说话"而不是没有镜头。
  const name = cleanSentenceForDesc(sentence)
    || cleanSentenceForDesc(sentence.replace(/[「」『』""'']/g, ''));
  if (!name) return null;                                 // 纯标点句不产镜头
  const arc = Array.isArray(emotionArc) ? emotionArc : [];
  const beat = arc.find(b => b && b.sentenceIndex === i) || null;
  const gram = (beat && beat.cameraGrammar) || null;
  // ★ 第40轮：句子类型 → 景别（「夜很黑」该远景 / 「指节发白」该特写）。
  //   只写 `contentShot`，**不动 `emotionShot`**：
  //   ① 后者是 `PERSON` 类句子的兜底（也是过肩防线，见下方注释）；
  //   ② 层序里 `contentShot` 排在 `emotionShot` 之前，能压掉"情绪词压语义"的那一半，
  //      `PERSON`（shot=null）则原样放行，行为与改前一致。
  const sentType = classifySentence(sentence);
  // ★ 第43轮·插入镜：可拍残句（拔剑/握拳/脱外套…）不按句子类型定景别，固定给 CLOSE_UP。
  //   理由：插入镜的语法就是「看细节」——手、器物、面部动作。
  //   若走 classifySentence，一句「他举起长剑」会先被 SENTENCE_ACTOR_RE 判成 PERSON（中景），
  //   插入镜的意图就丢了。注意此处**只影响补出来的插入镜**，正文句子镜不受影响。
  const insert = !!opts.insert;
  // 时长按原句字数（信息量），不按清洗后长度（台词被剥掉会低估）
  // ★ 第92轮：台词句成本下限接入时间成本表（time-cost.js 单一真源）。
  //   旧公式只看字数；台词句的说话时间（字数/8+1s）可能超过字数口径 ⇒ 镜头
  //   切走时话没说完。sentenceShotDuration = max(旧字数口径, 台词秒数)，夹 [2.5,8]。
  const duration = sentenceShotDuration(sentence);
  return {
    name,
    duration,
    actions: [],                                          // 故意为空：见上方取舍
    actionType: null,                                     // 句子 phase 不用"整段=动作"口径；语义动作走 eventActionType
    eventActionType: opts.eventActionType || null,        // R7-D：事件流已识别但未成 beat 的动作（如抬眼 look_at）
    sentence: true,
    insert,                                               // 排障用：true = 插入镜（残句补出来的）
    sourceText: sentence,                                 // 原句留痕（排障用，不渲染）
    contentShot: insert ? 'CLOSE_UP' : ((sentType && sentType.shot) || null), // 第40轮：句子类型景别（null=不干预）
    contentType: insert ? 'INSERT' : (sentType ? sentType.type : null),       // 排障用：INSERT/ENV/CROWD/MICRO/PERSON
    // 无情绪节拍 ⇒ 中景，**不用过肩**：过肩（2.6 距离、越过某人肩后拍）是正反打语法，
    // 暗示"两人对话关系"；句子回退常是单人物氛围句（「远处有一盏灯」），套过肩会凭空造关系。
    emotionShot: (gram && gram.shotType) || 'MEDIUM',
    emotionMove: (gram && gram.cameraMove) || null,
    // 单元素查询 ⇒ findEmotionBeatAtTime 直接返回 intensityForEmotion(emotion)
    intensity: beat ? findEmotionBeatAtTime([beat], 0).intensity : 0.5,
  };
}

// ============================================================================
// 核心分析器类 - CinematicAnalyzer
// ============================================================================

export class CinematicAnalyzer {
  constructor() {
    this.emotionBeats = EMOTION_BEATS;
    this.blockingTemplates = BLOCKING_TEMPLATES;
    this.actionChoreography = ACTION_CHOREOGRAPHY;
    this.cameraChoreography = CAMERA_CHOREOGRAPHY;
  }

  /**
   * 分析故事文本 → 生成电影级分析报告
   * @param {string} storyText - 自然语言故事
   * @returns {object} 分析报告
   */
  analyzeStory(storyText, options = {}) {
    if (!storyText || !storyText.trim()) return null;

    const sentences = storyText.split(/[。！？；\n]/).filter(s => s.trim());

    // ★ 第77轮：人名映射必须从完整故事文本建，不能从 phases 拼。
    // ★ WP18-5-3：角色注册表（角色名 ↔ 角色 id ↔ 字幕 speaker 标签）单一真源；speakerMap 由它派生，不再各写一套词表。
    const roleRegistry = options.roleRegistry || buildRoleRegistry(storyText, { roleAliases: options.roleAliases });
    this._roleRegistry = roleRegistry;
    this._speakerMap = _buildSpeakerMap(storyText, roleRegistry);
    
    // 1. 情感弧线分析
    const emotionArc = this._analyzeEmotionArc(sentences);
    
    // 2. 场景类型识别
    const sceneType = this._identifySceneType(storyText);
    
    // 3. 角色走位分析
    const blocking = this._analyzeBlocking(storyText, sceneType);
    
    // 4. 动作编排选择（内容驱动：优先从故事文本提取有序动作，其次句子驱动，最后才回退模板）
    // WP18-5-4/5：编排诊断（storyEvents / unmappedActions / actorWarnings）走显式 diagOut，不挂共享单例诊断缓存。
    const choreoDiag = {};
    const choreography = this._selectChoreography(
      sceneType, storyText, emotionArc,
      { ...options, roleRegistry },
      choreoDiag,
    );
    
    // 5. 镜头编排（对齐编舞阶段：每个节拍一个镜头）
    const cameraPlan = this._planCameraWork(sceneType, emotionArc, choreography);

    // ★ r249 框架7：散文显式「俯/仰N度 · 持续N秒 · 力度状语」此前被模板 cameraPlan 折叠丢弃。
    //   在 analyzeStory 数据结构层抽取并挂到每个镜头（散文是全局声明，与 r248 显式距离同处理）：
    //   · elevationDegrees：俯拍/俯N度 → 正数（抬机俯拍），仰拍/仰N度 → 负数；
    //   · actionDuration：持续N秒/N秒钟 → 动作时长（秒）；
    //   · actionIntensity：用力地/猛烈地 → 0.9，轻轻地/缓缓地 → 0.3（0-1 数值，供宏层透传）。
    // ★ 第97轮 W1：actionDuration 从「全局盖到每一镜」降为**兜底**——内容驱动编舞的 beat
    //   phase 已把子句级显式值经 explicitDur → shotRec.actionDuration 逐镜登记（W1 三处同源）；
    //   只要有任何一镜带显式，就不再让全文抽取值盖掉无显式的镜（实测：『英雄挥手。守卫持续5秒点头。』
    //   的挥手镜曾被盖上「持续5秒」）。无 beat 命中（模板/句子回退/显式只在残句）⇒ 无任何镜带
    //   actionDuration ⇒ 全局兜底照旧，r249 契约不变。elevationDegrees/actionIntensity 保持全局。
    const proseCam = this._extractProseCameraParams(storyText);
    if (Array.isArray(cameraPlan)) {
      const _hasScopedDur = cameraPlan.some(c => c && typeof c.actionDuration === 'number');
      for (const cam of cameraPlan) {
        if (!cam) continue;
        if (proseCam.elevationDegrees != null) cam.elevationDegrees = proseCam.elevationDegrees;
        if (!_hasScopedDur && proseCam.actionDuration != null) cam.actionDuration = proseCam.actionDuration;
        if (proseCam.actionIntensity != null) cam.actionIntensity = proseCam.actionIntensity;
      }
    }

    // ★ 第37轮·工单L1：散文显式「取景指令」优先。
    //   第36轮曾把 1→2 判为「不承载锚点」，理由是「特写族恒 0」。复测推翻：特写由**情绪强度**
    //   驱动（intensity ≥ 0.9 才推特写），「镜头特写他的眼睛」这类**显式指令**一条都不看 ——
    //   实测「镜头特写他的眼睛」→ 远景/过肩×4/大远景，0 特写。
    //   这里与 r248「散文显式距离优先」同构：指令说了就按指令取景，没说不改（零回归）。
    const proseFrame = this._extractProseFraming(storyText);
    if (proseFrame && Array.isArray(cameraPlan) && cameraPlan.length) {
      let target = null;
      // ★ 第39轮：句子驱动编舞时按**句子索引**定位，不按字符比例折时间轴。
      //   一句一镜时两种映射会错位：「他站在门口。镜头对准他的右手。」总长 6.6s，
      //   指令字符位置 6/14 ≈ 43% ⇒ t = 2.8s 落在镜头1（0~3.0s）⇒ 把「他站在门口」
      //   改写成「特写·锚点=右手」（实测踩到）。句子 phase 天然带 sourceText，按句定位是精确的。
      // ★ 第41轮：门槛从「整篇句子驱动」放宽为「任何一个 phase 带 sourceText」。
      //   原因是内容驱动现在也会补句子镜（同一句原文留痕），指令理应落在**含指令的那一句**上，
      //   而不是按字符比例折到前一个动作镜上。实测反例：
      //   「骑士拔出长剑。国王站起身。镜头对准他的右手。全场安静下来。」
      //   比例落点 5.6s 命中「站起」，把国王起身拍成特写·右手，而指令句自己只是一张中景。
      //   纯内容驱动（无 sourceText phase）时 findIndex 恒 -1 ⇒ 原样走比例路径（零回归）。
      if (choreography && Array.isArray(choreography.phases)) {
        const idx = choreography.phases.findIndex(
          p => p && p.sourceText && p.sourceText.includes(proseFrame.cue));
        if (idx >= 0 && cameraPlan[idx]) target = cameraPlan[idx];
      }
      if (!target) {
        // 落点：按指令在全文的位置比例折到时间轴，取覆盖该时刻的镜头（不猜第几镜）。
        const totalDur = choreography ? choreography.totalDuration : 30;
        const t = Math.max(0, Math.min(totalDur - 0.01,
          totalDur * (proseFrame.cueIndex / Math.max(1, String(storyText).length))));
        // ★ 只在「中间段」里找落点：建立镜头（establish/WIDE，交代空间）与收镜（closing）
        //   是语法固定位，取景指令指的是**主体表演时的取景**，套在建立镜头上会得到
        //   「特写：两人走近站位」这种自相矛盾的镜头（实测「镜头对准他的右手」整句即指令时，
        //   字符比例落在 0 秒 ⇒ 建立镜头被抓成特写+右手）。中间段为空才退回全表。
        const middles = cameraPlan.filter(cam => cam && cam.type !== 'establish' && cam.type !== 'closing');
        const pool = middles.length ? middles : cameraPlan;
        for (const cam of pool) {
          if (!cam || typeof cam.time !== 'number') continue;
          const d = Number.isFinite(cam.duration) ? cam.duration : 2;
          if (cam.time <= t && t < cam.time + d) { target = cam; break; }
        }
        // 区间取不到（时间轴有缝）时取「离 t 最近的镜头」，仍不猜景深语义。
        if (!target) {
          target = pool.reduce((best, cam) => (
            Math.abs(cam.time - t) < Math.abs(best.time - t) ? cam : best), pool[0]);
        }
      }
      if (target) {
        target.framingShot = proseFrame.shotKey;
        if (proseFrame.anchorId) target.framingAnchor = proseFrame.anchorId;
      }
    }

    // 6. 节奏控制
    const pacing = this._determinePacing(sceneType, emotionArc);
    // 7. 字幕编排
    // ★ 第94轮 W1-C：字幕跟镜头绑定 —— 把编舞 phases 与 cameraPlan 传进去，
    //   字幕按「台词句/片」产出并挂所属镜头号（shotNo），不再按全文正则 + 固定 3s 步进猜时间。
    const subtitles = this._extractSubtitles(storyText, emotionArc, choreography, cameraPlan);
    // R3：景别弧线只读软诊断（不改镜头顺序/景别），供 sink.diagnostics.story.shotScaleArc 消费
    const shotScaleArc = validateShotScaleArc(cameraPlan);

    return {
      sceneType,
      emotionArc,
      blocking,
      choreography,
      cameraPlan,
      pacing,
      subtitles,
      totalDuration: choreography ? choreography.totalDuration : 30,
      // WP18-5-3/4：显式返回角色注册表与事件流诊断（供 1→2 渲染与 sink 诊断消费；不写单例缓存）
      roleRegistry,
      storyEvents: choreoDiag.storyEvents || [],
      unmappedActions: choreoDiag.unmappedActions || [],
      actorWarnings: choreoDiag.actorWarnings || [],
      reactionPolicy: options.reactionPolicy === 'planner-augmented' ? 'planner-augmented' : 'explicit-only',
      shotScaleArc,
    };
  }

  /**
   * ★ 第37轮·工单L1：从故事散文抽取**显式取景指令**（镜头特写/大特写/近景/对准/聚焦/推向）。
   *
   * 为什么单独抽：景别一直由情绪强度决定（CLIMAX 才推特写），散文里明写的
   * 「镜头特写他的眼睛」在分析阶段被折叠丢弃。取景指令是导演的**显式**意图，
   * 优先级必须高于模板派生（与 r248 显式距离同口径）。
   *
   * 只取第一条指令：多机位指令的位置映射会互相覆盖，且分镜行也只有一个景别槽。
   * 部位锚点交给 `resolveAnchorsInFramingCue`（作用域=指令宾语窗口 + 泛称让位具体）；
   * 多锚点=歧义 ⇒ anchorId 为 null，但**景别指令本身仍然生效**（「特写」不等于「特写谁」）。
   *
   * @param {string} storyText 故事散文
   * @returns {{shotKey:string, anchorId:string|null, cueIndex:number, cue:string}|null}
   *   shotKey ∈ SHOT_TYPE_MAP 键（EXTREME_CLOSE_UP / CLOSE_UP / MEDIUM_CLOSE_UP）；
   *   无取景指令返回 null（调用方零回归）。
   */
  _extractProseFraming(storyText) {
    const text = String(storyText || '');
    if (!text) return null;
    FRAMING_CUE_RE.lastIndex = 0; // 全局正则：复用前必须重置，否则跨故事漏检
    const m = FRAMING_CUE_RE.exec(text);
    if (!m) return null;
    let shotKey = 'CLOSE_UP';
    if (/^(大特写|极特写)$/.test(m[0])) shotKey = 'EXTREME_CLOSE_UP';
    else if (/^(中近景|近景)$/.test(m[0])) shotKey = 'MEDIUM_CLOSE_UP';
    // 「对准/聚焦/推向」等泛指令词没有自带景别语义 ⇒ 按特写处理（推近到某部位=特写语法）
    const ids = resolveAnchorsInFramingCue(text);
    return {
      shotKey,
      anchorId: ids.length === 1 ? ids[0] : null,
      cueIndex: m.index,
      cue: m[0],
    };
  }

  /**
   * ★ r249 框架7：从故事散文抽取显式机位/动作参数（度数/时长/力度）。
   * 纯文本解析，不回退模板默认值；未命中的字段返回 null（由渲染层回落）。
   * @param {string} storyText 故事散文
   * @returns {{elevationDegrees:number|null, actionDuration:number|null, actionIntensity:number|null}}
   *   elevationDegrees 正数=俯拍（抬机向下），负数=仰拍；单位「度」，下游 2→3 转弧度。
   */
  _extractProseCameraParams(storyText) {
    const text = String(storyText || '');
    let elevationDegrees = null;
    let actionDuration = null;
    let actionIntensity = null;

    // 俯仰度数：俯拍30度 / 俯30° / 仰拍20度（兼容有无「拍」、度/°）
    const degMatch = text.match(/(俯|仰)拍?\s*(\d+(?:\.\d+)?)\s*(?:度|°)/);
    if (degMatch) {
      const d = parseFloat(degMatch[2]);
      elevationDegrees = degMatch[1] === '俯' ? d : -d;
    }

    // 动作时长：持续5秒 / 持续5秒钟
    const durMatch = text.match(/持续\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/);
    if (durMatch) actionDuration = parseFloat(durMatch[1]);

    // 力度状语：强 / 弱 两档定性映射为 0-1 数值（中等/无状语 → null，回落规划器默认）
    if (/用力地|使劲地|猛烈地|奋力地|狠狠/.test(text)) actionIntensity = 0.9;
    else if (/轻轻地|缓缓地|缓慢地|轻柔地|轻轻/.test(text)) actionIntensity = 0.3;

    return { elevationDegrees, actionDuration, actionIntensity };
  }

  /**
   * 将分析报告转化为精细分镜脚本
   */
  analysisToStoryboard(analysis) {
    if (!analysis) return '';

    const lines = [];
    const { sceneType, emotionArc, cameraPlan, choreography, pacing, subtitles } = analysis;

    lines.push(`# 场景类型：${sceneType}`);
    lines.push(`# 节奏：${pacing}`);
    lines.push('');

    // 生成每个镜头的分镜
    let shotNum = 1;
    let currentTime = 0;

    if (choreography) {
      for (const phase of choreography.phases) {
        const phaseStart = currentTime;
        const phaseEnd = currentTime + phase.duration;

        // 找到对应的镜头计划
        const cameraShots = cameraPlan.filter(c => c.time >= phaseStart - 0.5 && c.time < phaseEnd + 0.5);
        
        for (const cam of cameraShots) {
          const shotType = SHOT_TYPES[cam.shotType] ? SHOT_TYPES[cam.shotType].name : '中景';
          const moveStr = cam.move ? CAMERA_MOVES[cam.move]?.name || '' : '';
          const emotionBeat = this._findEmotionBeatAtTime(emotionArc, cam.time);

          lines.push(`镜头${shotNum} (${cam.time.toFixed(1)}-${(cam.time + (SHOT_TYPES[cam.shotType]?.duration || 3)).toFixed(1)}s)：${shotType} | ${moveStr} | ${emotionBeat || ''} | ${cam.desc}`);
          shotNum++;
        }

        // 添加角色动作描述
        const charActions = phase.actions.map(a => {
          const charLabel = a.char === 'A' ? '人物A' : '人物B';
          return `${charLabel}:${a.type}`;
        }).join(', ');
        lines.push(`  → 动作：${charActions} (${phase.name})`);

        currentTime = phaseEnd;
      }
    }

    // 字幕
    if (subtitles && subtitles.length > 0) {
      lines.push('');
      lines.push('# 字幕');
      for (const sub of subtitles) {
        lines.push(`${sub.time.toFixed(1)}s: ${sub.speaker}, "${sub.text}"`);
      }
    }

    return lines.join('\n');
  }

  /**
   * 将分析报告转化为精细宏命令
   */
  analysisToMacro(analysis) {
    if (!analysis) return '';

    const { sceneType, blocking, choreography, cameraPlan, subtitles } = analysis;
    const lines = [];

    // [场景]
    lines.push('[场景]');
    lines.push(`type=${sceneType === 'fight' ? 'arena' : 'plains'}`);
    // 【2026-11-06】用户要求：天气效果冗余（雪花点烦人），打斗场景自动注入 cloudy 禁用。
    // 保留原行作注释追溯；渲染层另有 #disableWeatherChk 开关兜底。
    // if (sceneType === 'fight') lines.push('weather=cloudy');
    lines.push('');

    // 全片时长（用于把情绪节拍均匀铺到时间轴）
    const totalDur = choreography.phases.reduce((s, p) => s + (p.duration || 0), 0) || 20;

    // [人物A]
    lines.push('[人物A]');
    lines.push(`skin=hero pos=${blocking.positions.A.join(',')}`);
    let aTime = 0;
    for (const phase of choreography.phases) {
      // 情绪驱动强度：取该阶段中心时刻的情绪节拍强度
      const beat = this._findEmotionBeatAtTime(analysis.emotionArc, aTime + phase.duration / 2, totalDur);
      const aActions = phase.actions.filter(a => a.char === 'A');
      // 同角色多动作按"动作短语"在阶段内错峰展开（蓄力→动作→反应→收束），避免同帧堆叠——这是"生硬"的主因
      const aStarts = distributeBeats(phase.duration, aActions.length, (beat?.intensity ?? 0.7) >= 1.0 ? 'accelerate' : 'linear');
      aActions.forEach((action, i) => {
        const enriched = { ...action };
        if (enriched.intensity == null) enriched.intensity = beat?.intensity ?? 0.7;
        if (enriched.blend == null) enriched.blend = 0.25;
        const actionLine = this._formatActionLine(aTime + aStarts[i], enriched);
        if (actionLine) lines.push(actionLine);
      });
      aTime += phase.duration;
    }
    lines.push('');

    // [人物B]
    lines.push('[人物B]');
    lines.push(`skin=guard pos=${blocking.positions.B.join(',')}`);
    let bTime = 0;
    for (const phase of choreography.phases) {
      const beat = this._findEmotionBeatAtTime(analysis.emotionArc, bTime + phase.duration / 2, totalDur);
      const bActions = phase.actions.filter(a => a.char === 'B');
      const bStarts = distributeBeats(phase.duration, bActions.length, (beat?.intensity ?? 0.7) >= 1.0 ? 'accelerate' : 'linear');
      bActions.forEach((action, i) => {
        // 反应错位：闪避/受击等反应动作相对 A 的攻击错位 0.6s，避免同帧触发（"同帧"是僵硬主因）
        const isReaction = action.type === 'dodge' || action.type === 'hit' || action.react === true;
        const reactOffset = isReaction ? 0.6 : 0;
        const enriched = { ...action };
        if (enriched.intensity == null) enriched.intensity = beat?.intensity ?? 0.7;
        if (enriched.blend == null) enriched.blend = 0.25;
        const actionLine = this._formatActionLine(bTime + bStarts[i] + reactOffset, enriched);
        if (actionLine) lines.push(actionLine);
      });
      bTime += phase.duration;
    }
    lines.push('');

    // [镜头]
    lines.push('[镜头]');
    for (const cam of cameraPlan) {
      const shotConfig = SHOT_TYPES[cam.shotType];
      if (!shotConfig) continue;
      
      // 计算摄像机位置
      const camPos = this._calculateCameraPosition(cam, blocking);
      const lookAtPos = this._calculateLookAtPosition(cam, blocking);
      
      if (cam.move === 'ORBIT_CW' || cam.move === 'ORBIT_CCW') {
        lines.push(`${cam.time.toFixed(1)}: orbit center=${lookAtPos.join(',')} radius=${shotConfig.distance} height=${Math.round(camPos[1])} dur=${shotConfig.duration} angle=0`);
      } else {
        const dur = cam.move ? 5.0 : 3.0;
        lines.push(`${cam.time.toFixed(1)}: move to=${camPos.join(',')} lookAt=${lookAtPos.join(',')} dur=${dur}`);
      }
    }
    lines.push('');

    // [字幕]
    if (subtitles && subtitles.length > 0) {
      lines.push('[字幕]');
      for (const sub of subtitles) {
        lines.push(`${sub.time.toFixed(1)}: ${sub.speaker}, ${sub.text}, ${sub.duration || 2}`);
      }
    }

    return lines.join('\n');
  }

  // ---- 内部分析方法 ----

  _analyzeEmotionArc(sentences) {
    const arc = [];
    for (let i = 0; i < sentences.length; i++) {
      const text = sentences[i];
      let bestBeat = null;
      let bestScore = 0;

      for (const [key, beat] of Object.entries(EMOTION_BEATS)) {
        let score = 0;
        for (const kw of beat.keywords) {
          if (text.includes(kw)) score++;
        }
        if (score > bestScore) {
          bestScore = score;
          bestBeat = { type: key, ...beat, score };
        }
      }

      if (bestBeat && bestScore > 0) {
        arc.push({
          sentenceIndex: i,
          text: text.trim(),
          emotion: bestBeat.type,
          name: bestBeat.name,
          cameraGrammar: buildBeatCameraGrammar(bestBeat),
        });
      }
    }

    // 如果没检测到情感，添加默认的平静节拍
    if (arc.length === 0) {
      arc.push({
        sentenceIndex: 0,
        text: sentences[0]?.trim() || '',
        emotion: 'CALM',
        name: '平静',
        cameraGrammar: buildBeatCameraGrammar(EMOTION_BEATS.CALM),
      });
    }

    return arc;
  }

  _identifySceneType(text) {
    // ★ 第38轮·工单L2：删掉裸单字 `打` `击` `刺` `拳` `劈` `斩` `踢`。
    //   它们是实测五例误判的根因（全部产出完整打斗编舞：攻击/闪避/踢腿/受击）：
    //     他走过来**打**招呼 / 他目**击**了那一幕 / 这句话**刺**激了他 /
    //     他攥紧**拳**头 / 他握紧拳头，**指**节发白
    //   与第36轮锚点词典同一个病：举例式词表 + 单字裸匹配 + 无负向断言。
    //   规范：只收双字以上；同义补齐（出拳/挥拳/重拳/拳击/踢腿/飞踢/斩击/刺杀…）。
    //   仍保留裸「踢」之外的语义覆盖由 `matchActionFromText`（动作层）负责，场景判定不再越权。
    const fightKeywords = ['战斗', '打斗', '开打', '攻击', '决斗', '交锋', '交手', '格斗', '对战', '比武',
      '挥砍', '劈砍', '劈斩', '反击', '闪避', '冲刺', '猛攻', '连击', '受击', '上勾拳', '勾拳', '后撤',
      '出拳', '挥拳', '重拳', '拳击', '拳脚', '击中', '重击', '一击', '出击', '击倒', '踢腿', '飞踢', '踢击',
      '刺杀', '刺出', '斩击', '斩杀', '拔剑'];
    const greetKeywords = ['你好', '见面', '打招呼', '问候', '久仰', '初次', '认识', '迎上', '走来', '走近', '致意', '鞠躬', '挥手告别', '告别', '转身离去', '相视', '目光交汇', '回礼', '寒暄', '欢迎', '来访'];
    const talkKeywords = ['对话', '交谈', '讨论', '商量', '告诉', '谈判', '说话', '说道', '说道', '回应', '询问', '回答', '感慨', '叹', '摇头', '认为', '主张', '表示'];
    const celebrateKeywords = ['庆祝', '胜利', '欢呼', '成功', '凯旋', '喜', '跃起', '高兴', '雀跃', '击掌', '振臂', '庆贺', '喜讯', '振奋', '大笑'];

    let scores = { greeting: 0, conversation: 0, fight: 0, celebration: 0 };
    
    for (const kw of fightKeywords) if (text.includes(kw)) scores.fight++;
    for (const kw of greetKeywords) if (text.includes(kw)) scores.greeting++;
    for (const kw of talkKeywords) if (text.includes(kw)) scores.conversation++;
    for (const kw of celebrateKeywords) if (text.includes(kw)) scores.celebration++;

    const max = Math.max(...Object.values(scores));
    if (max === 0) return 'conversation'; // 默认

    // 并列裁决：战斗优先（**刻意保留**，不是笔误）——战斗编舞最"具体"，含攻防配对与受击反应，
    // 并列时若让 greeting/conversation 胜出，「他走来攻击我」会被拍成寒暄。
    // 第38轮之前这条并列裁决被裸单字滥用（打招呼→打斗），修的是词表而不是裁决。
    if (scores.fight === max) {
      // 根据战斗描述的激烈程度选择轻中重
      const heavyKw = ['最终', '决战', '全力', '必杀', '史诗'];
      const mediumKw = ['进阶', '多次', '连击', '激烈'];
      let heavyScore = heavyKw.filter(k => text.includes(k)).length;
      let mediumScore = mediumKw.filter(k => text.includes(k)).length;
      if (heavyScore > 0) return 'fight_heavy';
      if (mediumScore > 0) return 'fight_medium';
      return 'fight_light';
    }
    
    return Object.keys(scores).find(k => scores[k] === max);
  }

  _analyzeBlocking(text, sceneType) {
    // 根据场景类型选择走位模板
    if (sceneType.includes('fight')) {
      if (sceneType === 'fight_heavy') return BLOCKING_TEMPLATES.FAR_APART;
      return BLOCKING_TEMPLATES.FACE_TO_FACE;
    }
    if (sceneType === 'celebration') return BLOCKING_TEMPLATES.FACE_TO_FACE;
    if (sceneType === 'greeting') return BLOCKING_TEMPLATES.FAR_APART;
    return BLOCKING_TEMPLATES.FACE_TO_FACE;
  }

  _selectChoreography(sceneType, storyText, emotionArc, options = {}, diagOut = null) {
    // 内容驱动：从故事文本提取有序动作，构建专属编舞（解决"模板化生硬"）
    if (storyText) {
      const content = this._buildContentChoreography(storyText, sceneType, emotionArc, options, diagOut);
      if (content) return content;
      // ★ 第39轮·工单L3：句子驱动回退（在模板之前）。
      //   实测：无可取景动作的故事占 64%（11 类输入里 7 例），此前一律掉进
      //   `ACTION_CHOREOGRAPHY` 六段模板 ⇒ desc 与故事 2-gram 重合 **0%**，
      //   且「房间里很安静。」(6字) 与「黄昏的草原上…」(33字) 产物**完全相同**。
      //   句子驱动把"一句一镜 + 该句原文"作为最低保真契约：没有动作可拍，就如实拍那一句。
      const sent = _buildSentenceChoreography(storyText, emotionArc);
      if (sent) return sent;
    }
    const choreoMap = {
      greeting: 'greeting',
      conversation: 'conversation',
      fight_light: 'fight_light',
      fight_medium: 'fight_medium',
      fight_heavy: 'fight_heavy',
      celebration: 'celebration',
    };
    const key = choreoMap[sceneType] || 'conversation';
    return ACTION_CHOREOGRAPHY[key];
  }

  // WP18-5-4/5：内容编排入口改为 StoryEvent 事件流（story-events.mjs + role-registry.mjs）。
  //   · 施事：按角色注册表 + 子句主语 + 被动/代词规则归因（不再一律 char:'A'、不再按下标奇偶）；
  //   · 去重：旧实现 `if (!beats.some(b=>b.type===type))` 把第二次点头/第二拳吞掉，
  //     改为**每次出现一个节拍**（occurrenceId 唯一），同句异型按子句序保留；
  //   · 反应：默认 reactionPolicy='explicit-only' —— 文本没写的受击/回应不补（旧行为无条件补 B 反应，
  //     已在 P-96 审计，见 WP18-5-5 文档）；options.reactionPolicy='planner-augmented' 时才按旧表补反应，
  //     且仍受「对侧角色在注册表出现」约束；
  //   · 出入场：只在登场/退场句有**已登记角色**时生成对应走位（单人故事不再塞 B）；
  //   · 残句：按绝对偏移从原文连续切片（sourceText 必须是原文子串的不变量不变）。
  _buildContentChoreography(storyText, sceneType, emotionArc, options = {}, diagOut = null) {
    const sentences = _splitStorySentences(storyText);
    if (sentences.length === 0) return null;
    const diag = diagOut || {};
    const seg = segmentNarrative(storyText);
    const registry = options.roleRegistry || buildRoleRegistry(storyText);
    const reactionPolicy = options.reactionPolicy === 'planner-augmented' ? 'planner-augmented' : 'explicit-only';

    // ★ 第93轮：动作/入场/退场关键词只在「叙述」里判（等长掩码：引号内台词全掩，偏移不变）。
    const _narr = (t) => maskDialogue(t || '').maskedText;
    const _lineSeconds = (t) => (/[「『][^」』]*[」』]|[""][^""]*[""]/.test(String(t || '')) ? speechSeconds(t) : 0);
    const _explicitSeconds = (t) => {
      const m = String(t || '').match(/持续\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/);
      return m ? Math.min(8, parseFloat(m[1]) + 0.5) : 0;
    };
    const _lineBudget = (t) => Math.max(_lineSeconds(t), _explicitSeconds(t));
    const _explicitDurOf = (t) => {
      const m = String(t || '').match(/持续\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/);
      return m ? parseFloat(m[1]) : null;
    };
    const enterKw = /走[来近]|走近|从远处|登场|迎上|出现|来到|赶来/;
    const leaveKw = /告别|离去|离开|退场|道别|挥手告别|回家|远走/; // WP18-5-5：「转身」是独立动作，不等于离场
    const maskedSentences = seg.sentences.map(s => _narr(s.text));
    const enterIdx = maskedSentences[0] && enterKw.test(maskedSentences[0]) ? 0
      : (maskedSentences[1] && enterKw.test(maskedSentences[1]) ? 1 : -1);
    const lastIdx = maskedSentences.length - 1;
    const leaveIdx = lastIdx >= 0 && leaveKw.test(maskedSentences[lastIdx]) ? lastIdx
      : (lastIdx >= 1 && leaveKw.test(maskedSentences[lastIdx - 1]) ? lastIdx - 1 : -1);

    const clauseByKey = new Map();
    const clausesBySi = new Map();
    for (const c of seg.clauses) {
      const key = `${c.sentenceIndex}:${c.clauseIndex}`;
      clauseByKey.set(key, c);
      if (!clausesBySi.has(c.sentenceIndex)) clausesBySi.set(c.sentenceIndex, []);
      clausesBySi.get(c.sentenceIndex).push(c);
    }

    const extracted = extractStoryEvents(storyText, registry, { explicitDurationFromText: true });
    const events = extracted.events;
    const warnings = [...extracted.warnings];
    diag.storyEvents = events;
    diag.unmappedActions = extracted.unmappedActions;
    diag.actorWarnings = warnings;
    diag.roleRegistry = registry;

    // —— 事件 → 内容节拍（每次动作出现一个 beat；不按类型去重） ——
    const beats = [];
    for (const ev of events) {
      if (ev.dispatch !== 'beat') continue;
      const clause = clauseByKey.get(ev.clauseId);
      if (!clause) continue;
      const clauseMasked = _narr(clause.text);
      // 退场 phase 只承接位移/起身/挥手这些被离场编排吸收的动作；
      // 同子句的其它独立节拍（如「小石点头转身离开」里的点头）必须继续成 beat，
      // 不能因同一子句出现「离开」就整句吞掉（WP20-8）。
      if (leaveKw.test(clauseMasked)
        && (DISPLACEMENT_BEATS.has(ev.actionType) || ev.actionType === 'stand' || ev.actionType === 'wave')) continue;
      if (!ev.actor) continue;                           // 施事不明 → 留给残句，不伪造角色
      if (ev.needsTarget && !ev.target) {
        warnings.push({ code: 'target-missing', occurrenceId: ev.occurrenceId, actionType: ev.actionType, clauseId: ev.clauseId });
        continue;
      }
      if (ev.explicitDur == null) {
        const localDur = _explicitDurOf(clause.text);
        if (localDur != null) ev.explicitDur = localDur;
      }
      beats.push({
        type: ev.actionType,
        name: _actionLabel(ev.actionType),
        text: clause.text,
        sentenceIndex: ev.sentenceIndex,
        clauseIndex: ev.clauseIndex,
        clauseId: ev.clauseId,
        actor: ev.actor,
        actorSource: ev.actorSource,
        coActor: ev.coActor || null,
        target: ev.target,
        needsTarget: ev.needsTarget,
        explicitDur: ev.explicitDur,
        occurrenceId: ev.occurrenceId,
      });
    }
    if (beats.length === 0) return null; // 无动作 → 回退句子/模板

    const isFight = /fight|战斗|打/.test(sceneType);
    const items = [];
    let ord = 0;
    const push = (phase, si, ci = 0) => { items.push({ si, ci, ord: ord++, phase }); };

    const walkA = { char: 'A', type: 'walk', path: [[-5, 15, 0], [-1, 15, 0]], speed: 2 };
    const walkB = { char: 'B', type: 'walk', path: [[5, 15, 0], [1, 15, 0]], speed: 2 };
    const mentioned = registry.mentionedRoles && registry.mentionedRoles.length ? registry.mentionedRoles : ['A'];
    const hasA = mentioned.includes('A');
    const hasB = mentioned.includes('B');

    // 入场（只给已登记角色走位；单人故事不再平白塞 B）
    if (enterIdx >= 0 && !isFight) {
      const enterActions = [];
      if (hasA) enterActions.push(walkA);
      if (hasB) enterActions.push(walkB);
      // R7-C：入场 phase 记 actionType=walk、text=入场子句原文，代表该子句已接走的 walk occurrence
      //   （事件流侧同子句 walk beat 被跳过，G4 不漏事件仍能看到 walk 落到 phase 上；text 保原文子串给 G3）。
      const enterClause = (clausesBySi.get(enterIdx) || []).find(c => enterKw.test(_narr(c.text)));
      push({ name: '走近', text: enterClause?.text || '走近', duration: 5.0, actions: enterActions, actionType: 'walk' }, enterIdx, enterClause?.clauseIndex ?? 0);
    }

    // 主体：每个事件 beat 一个 phase
    for (const b of beats) {
      // R7-B/R7-C：入场 phase 已经承接该子句的位移（walkA/walkB），事件流对同一子句的
      //   walk/run 不再重复出一镜（「两人走近」不再 WIDE+行走两镜）。
      if (enterIdx >= 0 && !isFight && b.sentenceIndex === enterIdx
        && (b.type === 'walk' || b.type === 'run')) {
        const entClause = (clausesBySi.get(enterIdx) || []).find(c => enterKw.test(_narr(c.text)));
        if (entClause && `${enterIdx}:${entClause.clauseIndex}` === b.clauseId) continue;
      }
      const actor = b.actor;
      const other = actor === 'A' ? 'B' : 'A';
      const allowSynthReact = reactionPolicy === 'planner-augmented' && registry.mentionedRoles.includes(other);
      const base = {
        actor,
        target: b.target || null,
        text: b.text,
        eventIds: [b.occurrenceId],
      };
      if (COMBAT_BEATS.has(b.type)) {
        const _cbActDur = Math.min(2.5, b.type === 'backstep' ? 0.7 : b.type === 'uppercut' ? 1 : 2.5);
        const _cbExplicit = b.explicitDur;
        const _cbD = _cbExplicit != null ? _cbExplicit : _cbActDur;
        const _cbCov = _lineSeconds(b.text) > 0 ? null : planActionCoverage(b.type, _cbD);
        if (_cbCov && _cbCov.k >= 2) {
          const react = allowSynthReact ? this._reactionFor(b.type, reactionPolicy) : null;
          _cbCov.slices.forEach((sl, i) => {
            const isFirstSlice = i === 0;
            const isLastSlice = i === _cbCov.k - 1;
            const sliceAct = { char: actor, type: b.type, duration: sl.dur, origin: 'text', rootOccurrenceId: b.occurrenceId };
            if (b.needsTarget && b.target) sliceAct.target = b.target;
            const sliceActions = [sliceAct];
            if (isLastSlice && react) sliceActions.push({ char: other, type: react, duration: Math.min(0.5, sl.dur), react: true, origin: 'rule-reaction', ruleId: `combat-${b.type}-react` });
            const ph = {
              name: b.name,
              duration: Math.round((sl.dur + COVERAGE_POLICY.shotOverhead) * 10) / 10,
              actions: sliceActions,
              actionType: b.type,
              slice: { index: i + 1, total: _cbCov.k },
              coverageSlice: { i: i + 1, k: _cbCov.k },
              rootOccurrenceId: b.occurrenceId,
              sliceDur: sl.dur,
              slicePlan: _cbCov.slices,
              ...base,
            };
            if (_cbExplicit != null) ph.explicitDur = _cbExplicit;
            if (isFirstSlice) ph.sourceText = b.text;
            push(ph, b.sentenceIndex, b.clauseIndex);
          });
        } else {
          const act = { char: actor, type: b.type, duration: _cbActDur, origin: 'text', rootOccurrenceId: b.occurrenceId };
          if (b.needsTarget && b.target) act.target = b.target;
          const react = allowSynthReact ? this._reactionFor(b.type, reactionPolicy) : null;
          const actions = [act];
          if (react) actions.push({ char: other, type: react, duration: 0.5, react: true, origin: 'rule-reaction', ruleId: `combat-${b.type}-react` });
          const beatPlan = _dialogueChunkBudgets(sentences[b.sentenceIndex]);
          const lineSec = beatPlan ? Math.min(8, beatPlan.budgets[0]) : Math.min(8, _lineBudget(b.text));
          const phK1 = { name: b.name, duration: Math.max(3.0, lineSec), actions, actionType: b.type, ...base };
          if (_cbExplicit != null) phK1.explicitDur = _cbExplicit;
          push(phK1, b.sentenceIndex, b.clauseIndex);
          if (beatPlan) {
            for (let k = 1; k < beatPlan.chunks.length; k++) {
              const ph = _buildSentencePhase(beatPlan.chunks[k].text, emotionArc, b.sentenceIndex);
              if (!ph) continue;
              ph.duration = beatPlan.budgets[k];
              ph.sourceText = beatPlan.chunks[k].text;
              push(ph, b.sentenceIndex, b.clauseIndex);
            }
          }
        }
      } else {
        // 社交/体态动作
        const dur = b.type === 'wave' ? 2.0 : b.type === 'bow' ? 3.0 : b.type === 'sit' ? 2.5 : 2.0;
        const primary = Math.max(dur, actionNaturalCost(b.type) ?? 0);
        const _covExplicit = b.explicitDur;
        const _covD = _covExplicit != null ? _covExplicit : primary;
        const cov = _lineSeconds(b.text) > 0 ? null : planActionCoverage(b.type, _covD);
        if (cov && cov.k >= 2) {
          const intensity = b.type === 'cheer' || b.type === 'jump' ? 0.9 : 0.7;
          cov.slices.forEach((sl, i) => {
            const isFirstSlice = i === 0;
            const isLastSlice = i === cov.k - 1;
            const sliceAct = { char: actor, type: b.type, duration: sl.dur, intensity, origin: 'text', rootOccurrenceId: b.occurrenceId };
            if (b.needsTarget && b.target) sliceAct.target = b.target;
            const sliceActions = [sliceAct];
            if (b.coActor) sliceActions.push({ char: b.coActor, type: b.type, duration: sl.dur, intensity, origin: 'text', rootOccurrenceId: b.occurrenceId });
            if (b.type === 'look_at' && isFirstSlice) sliceActions.unshift({ char: actor, type: 'face', target: b.target, origin: 'setup' });
            if (isLastSlice && allowSynthReact) {
              const ra = this._socialReactionFor(b.type, other, sl.dur);
              if (ra) sliceActions.push(ra);
            }
            const ph = {
              name: b.name,
              duration: Math.round((sl.dur + COVERAGE_POLICY.shotOverhead) * 10) / 10,
              actions: sliceActions,
              actionType: b.type,
              slice: { index: i + 1, total: cov.k },
              coverageSlice: { i: i + 1, k: cov.k },
              rootOccurrenceId: b.occurrenceId,
              sliceDur: sl.dur,
              slicePlan: cov.slices,
              ...base,
            };
            if (_covExplicit != null) ph.explicitDur = _covExplicit;
            if (isFirstSlice) ph.sourceText = b.text;
            push(ph, b.sentenceIndex, b.clauseIndex);
          });
        } else {
          const intensity = b.type === 'cheer' || b.type === 'jump' ? 0.9 : 0.7;
          const act = { char: actor, type: b.type, duration: dur, intensity, origin: 'text', rootOccurrenceId: b.occurrenceId };
          if (b.needsTarget && b.target) act.target = b.target;
          const actions = [act];
          if (b.coActor) actions.push({ char: b.coActor, type: b.type, duration: dur, intensity, origin: 'text', rootOccurrenceId: b.occurrenceId });
          if (b.type === 'look_at') actions.unshift({ char: actor, type: 'face', target: b.target, origin: 'setup' });
          if (allowSynthReact) {
            const ra = this._socialReactionFor(b.type, other, null);
            if (ra) actions.push(ra);
          }
          const beatPlan = _dialogueChunkBudgets(sentences[b.sentenceIndex]);
          const lineSec = beatPlan ? Math.min(8, beatPlan.budgets[0]) : Math.min(8, _lineBudget(b.text));
          const phK1 = { name: b.name, duration: Math.max(Math.max(2.5, primary + 0.6), lineSec), actions, actionType: b.type, ...base };
          if (_covExplicit != null) phK1.explicitDur = _covExplicit;
          push(phK1, b.sentenceIndex, b.clauseIndex);
          if (beatPlan) {
            for (let k = 1; k < beatPlan.chunks.length; k++) {
              const ph = _buildSentencePhase(beatPlan.chunks[k].text, emotionArc, b.sentenceIndex);
              if (!ph) continue;
              ph.duration = beatPlan.budgets[k];
              ph.sourceText = beatPlan.chunks[k].text;
              push(ph, b.sentenceIndex, b.clauseIndex);
            }
          }
        }
      }
    }

    // 退场（WP20-8：离场者必须取自文本主语，不再默认把 A/B 两人都写成挥手+行走；
    // 只有原文真有挥手/告别语义时才补挥手，单句其余独立节拍由 beat 正常成镜）
    if (leaveIdx >= 0 && !isFight) {
      const leaveClauses = clausesBySi.get(leaveIdx) || [];
      const leaveCi = Math.max(0, leaveClauses.findIndex(c => leaveKw.test(_narr(c.text))));
      const leaveClause = leaveClauses[leaveCi] || null;
      const leaveText = _narr(leaveClause?.text || '');
      const rolesInText = (t) => {
        const masked = _narr(t || '');
        const out = [];
        for (const role of ['A', 'B']) {
          if ((registry.aliases[role] || []).some(n => n && masked.includes(n))) out.push(role);
        }
        return out;
      };
      let leavers = rolesInText(leaveText);
      // 集合/复数主语（两人/双方/他们…）且双方都已登记 ⇒ 两人一起离场
      if (leavers.length === 0 && /(?:两人|二人|双人|双方|彼此|互相|一起|众人|大家|他们|她们|它们)/.test(leaveText)) {
        leavers = ['A', 'B'].filter(r => (r === 'A' ? hasA : hasB));
      }
      // 同句前文主语承接（「小石点头，转身离开」）
      if (leavers.length === 0) {
        const priorClauses = leaveClauses.filter(c => c.clauseIndex < leaveCi).reverse();
        for (const c of priorClauses) {
          const rr = rolesInText(c.text);
          if (rr.length) { leavers = rr; break; }
        }
      }
      // 跨句最近已发生事件的施事承接（「小石点头。他转身离开」）
      if (leavers.length === 0) {
        const leaveStart = leaveClause?.start ?? Infinity;
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i];
          if (e.actor && e.clauseId !== `${leaveIdx}:${leaveCi}` && (e.end ?? 0) <= leaveStart) {
            leavers = [e.actor];
            break;
          }
        }
      }
      if (leavers.length === 0) leavers = hasA ? ['A'] : ['B'];
      leavers = leavers.sort();
      const hasFarewellWord = /挥手|告别|道别|送别|再见|拜别|挥别/.test(leaveText);
      const actions = [];
      if (hasFarewellWord) {
        for (const r of ['A', 'B']) {
          if (!leavers.includes(r)) continue;
          if (r === 'B') actions.push({ char: 'B', type: 'wave', duration: 2.0, intensity: leavers.includes('A') ? 0.7 : 0.8, ...(leavers.includes('A') ? { react: true } : {}) });
          else actions.push({ char: 'A', type: 'wave', duration: 2.0, intensity: 0.8 });
        }
      }
      for (const r of ['A', 'B']) {
        if (!leavers.includes(r)) continue;
        actions.push(r === 'A'
          ? { char: 'A', type: 'walk', path: [[-1, 15, 0], [-5, 15, 0]], speed: 2 }
          : { char: 'B', type: 'walk', path: [[1, 15, 0], [5, 15, 0]], speed: 2 });
      }
      const leaveActor = leavers.length === 1 ? leavers[0] : (leavers.includes('A') ? 'A' : leavers[0]);
      push({ name: '告别离去', duration: 5.0, actions, actor: leaveActor }, leaveIdx, leaveCi);
    }

    // 残句补镜（子句级；绝对偏移切片，sourceText 必为原文子串）
    const beatSentences = new Set(beats.map(b => b.sentenceIndex));
    const hasDialogue = t => /[「」『』“”][^」』“”]*[」』“”]/.test(t);
    const covered = new Set(beats.map(b => b.clauseId));
    if (enterIdx >= 0 && !isFight) {
      // WP20-5：入场 phase 只承接真正命中入场词的那个子句；同句其余子句（对白/其他动作）
      // 不能被整句标记 covered，否则残句补镜会把对白镜头吞掉，字幕只能落 fallback，出口门禁失败。
      for (const c of clausesBySi.get(enterIdx) || []) {
        if (enterKw.test(_narr(c.text))) covered.add(`${enterIdx}:${c.clauseIndex}`);
      }
    }
    if (leaveIdx >= 0 && !isFight) {
      const leaveClauses = clausesBySi.get(leaveIdx) || [];
      const leaveCi = Math.max(0, leaveClauses.findIndex(c => leaveKw.test(_narr(c.text))));
      covered.add(`${leaveIdx}:${leaveCi}`);
    }
    for (let si = 0; si < sentences.length; si++) {
      const partial = beatSentences.has(si);
      let run = [];
      const flush = () => {
        if (run.length === 0) return;
        const text = storyText.slice(run[0].start, run[run.length - 1].end);
        const dlg = hasDialogue(text);
        if (partial && !dlg && !run.some(r => isFilmableResidual(r.text).ok)) { run = []; return; }
        // R7-B：位移双来源——残句自身文本含位移，或**残段覆盖的子句**里仍有未接走的位移事件
      //   （例如缺 target 被跳过），任一成立都不标插入镜/特写。
      //   注意：若位移已被事件流单独接走（如「冲向敌人」成 run beat），剩余「拔出长剑」只按
      //   自身文本判定，无位移 ⇒ 允许作为 CLOSE_UP 细节插入；不因同句别处有位移而连坐。
        const runClauseIds = new Set(run.map(r => `${si}:${r.clauseIndex}`));
        const runHasDispEvent = events.some(e => e && runClauseIds.has(e.clauseId) && DISPLACEMENT_BEATS.has(e.actionType));
        const isInsert = partial && !dlg && !hasDisplacement(text) && !runHasDispEvent;
        const runEv = isInsert ? null : events.find(e => e && runClauseIds.has(e.clauseId) && e.actionType);
        for (const phase of _sentencePhasesFor(text, emotionArc, si, { insert: isInsert, eventActionType: runEv ? runEv.actionType : null })) {
          push(phase, si, run[0].clauseIndex);
        }
        run = [];
      };
      for (const c of clausesBySi.get(si) || []) {
        if (covered.has(`${si}:${c.clauseIndex}`)) flush();
        else run.push(c);
      }
      flush();
    }

    if (items.length === 0) return null;
    items.sort((a, b) => (a.si - b.si) || (a.ci - b.ci) || (a.ord - b.ord));
    const phases = items.map(it => it.phase);
    const total = phases.reduce((sum, p) => sum + (p.duration || 0), 0);
    return { phases, totalDuration: Math.max(total, 4), reactionPolicy };
  }

  _reactionFor(actionType, reactionPolicy = 'explicit-only') {
    // WP18-5-5：默认 explicit-only —— 文本未写的受击反应不补（补了会把「A 指向」写成「B 受击」/「B 点头」）；
    // planner-augmented 才恢复旧映射（供演示/回退用，需显式传参）。
    if (reactionPolicy !== 'planner-augmented') return null;
    const map = { attack: 'hit', kick: 'hit', uppercut: 'hit', dodge: null, backstep: null };
    return map[actionType] ?? null;
  }

  /** 社交动作的合成反应（仅 planner-augmented 策略调用；sliceDur=null 表示整镜路径） */
  _socialReactionFor(actionType, char, sliceDur) {
    const spec = {
      wave: ['wave', 1.8, 0.7],
      bow: ['bow', 3.0, 0.7],
      nod: ['nod', 1.5, 0.6],
      point: ['nod', 1.5, 0.6],
      cheer: ['cheer', 1.8, 0.8],
      jump: ['jump', 1.8, 0.8],
    }[actionType];
    if (!spec) return null;
    const [type, baseDur, intensity] = spec;
    return { char, type, duration: sliceDur != null ? Math.min(baseDur, sliceDur) : baseDur, intensity, react: true, origin: 'rule-reaction', ruleId: `social-${actionType}-${char}-react` };
  }

  _planCameraWork(sceneType, emotionArc, choreography) {
    const totalDur = choreography?.totalDuration || 20;
    // 优先对齐编舞阶段：每个阶段一格镜头（专业递进：建立→正反打→特写→收束）
    const phases = choreography?.phases;
    if (phases && phases.length > 0) {
      return this._phaseAlignedCameraPlan(phases, emotionArc, totalDur);
    }
    if (emotionArc && emotionArc.length > 0) {
      return this._emotionDrivenCameraPlan(emotionArc, totalDur);
    }
    const choreoMap = {
      greeting: 'greeting',
      conversation: 'conversation',
      fight_light: 'fight_light',
      fight_medium: 'fight_medium',
      fight_heavy: 'fight_heavy',
      celebration: 'celebration',
    };
    const key = choreoMap[sceneType] || 'conversation';
    return CAMERA_CHOREOGRAPHY[key] || CAMERA_CHOREOGRAPHY.conversation;
  }

  // 编舞阶段 → 镜头：建立(远景) → 动作/情绪取景 → 收束(拉镜)
  // ★ 第38轮·工单L3/L4：景别决策全部外提到 `shot-lexicon.decidePhaseShot`（纯函数，判据可单测）。
  //   改前这里是内联 if-链，且有两个实测缺陷：
  //   ① `isFirst` 排最前 ⇒ n===1 时首末同镜、结构位独占，「鞠躬/指向/上勾拳」三句不同的话
  //      产出完全相同的 4 秒远景（动作与情绪根本没执行）；
  //   ② `intensity>=0.9` 排在 `fullBody` 之前 ⇒ CLIMAX 打斗 6 个连排特写，拳脚全丢。
  //   动作 type 优先取 phase.actionType（内容驱动编舞时由 L1 写入），模板 phase 没有则
  //   用 `matchActionFromText(phase.name)` 从中文阶段名回指（如「伸展放松」→stretch）。
  _phaseAlignedCameraPlan(phases, emotionArc, totalDur) {
    const shots = [];
    // ★ 第99轮 W2：每镜的「无对话层备选景别」（内容/情绪景别层），供去饱和守卫替换用。
    const altShots = [];
    let t = 0;
    const n = phases.length;
    // ★ 第77轮：人名映射只建一次，来源是 analyzeStory 存下的全文映射。
    const speakerMap = this._speakerMap || _buildSpeakerMap(phases.map(p => (p && p.sourceText) || '').join('。'));
    // ★ 第77轮：段落级对话判定。命中人名的句数 >= 2 ⇒ 本段是对话段。
    //   为什么不用逐句 role：主路径走内容驱动 choreography，phase 的动作就是 nod/shrug/talk，
    //   逐句方案在真实输入上过肩恒为 0（实测）。
    const dialogueSentenceCount = phases.filter(p => _dialogueOfPhase(p, speakerMap)).length;
    // R1：单句多引号对话也算对话段——统计各引号前缀能归到几个不同说话角色；
    // 旧口径只数 phase 数 ≥2，英文/长句把多轮引号并进一个句子 phase 时恒为 1 ⇒ 过肩永远不触发（V1）。
    const quoteSpeakers = new Set();
    let quoteTurns = 0;
    for (const p of phases) {
      const txt = String((p && (p.sourceText || p.name)) || '');
      if (!/[「」『』“”]/.test(txt)) continue;
      const qr2 = /[“”「」『』"]([^“”「」『』"]*)[“”「」『』"]/g;
      let prevEnd = 0, qm;
      while ((qm = qr2.exec(txt)) !== null) {
        quoteTurns++;
        const pre = txt.slice(prevEnd, qm.index);
        const nm = _matchSpeakerInText(pre, speakerMap);
        const role = nm ? speakerMap[nm] : null;
        if (role) quoteSpeakers.add(role);
        prevEnd = qm.index + qm[0].length;
      }
      // 引号间存在上一说话人到下一说话人的交替，按 2 轮计
    }
    const isDialogueScene = dialogueSentenceCount >= 2
      || (dialogueSentenceCount >= 1 && (quoteSpeakers.size >= 2 || quoteTurns >= 2));
    // 排障开关（第77轮）：WB_DEBUG_DIALOGUE=1 时打印人名映射与段落判定。生产默认静默。
    if (typeof process !== 'undefined' && process.env && process.env.WB_DEBUG_DIALOGUE) {
      console.error('[dialogue] speakerMap=', JSON.stringify(speakerMap),
        'hits=', dialogueSentenceCount, 'scene=', isDialogueScene,
        'phases=', phases.map(p => (p && (p.sourceText || p.name)) || '').slice(0, 4));
    }
    // ★ 第77轮：上一镜的过肩归属。用于「不许连出两个同向过肩」的交替规则。
    let lastOtsTarget = null;
    // ★ 第77轮：最近一次明确说话者的归属。供「说不出是谁」的镜继承反应方向。
    //   实测原因：内容驱动的子句 phase 常丢主语（只留「抬手打断他，说起昨晚做的梦」），
    //   `_dialogueOfPhase` 拿不到人名。此时拍「上一个说话者的对手」比默认拍 A 正确。
    let lastSpokenTarget = null;
    phases.forEach((phase, i) => {
      const isFirst = i === 0;
      const isLast = i === n - 1;
      const beat = this._findEmotionBeatAtTime(emotionArc || [], Math.min(t + phase.duration * 0.5, totalDur - 0.1), totalDur);
      // ★ 第39轮：句子 phase 自带 intensity（按 sentenceIndex 精确取的情绪节拍强度）。
      //   必须优先于 `_findEmotionBeatAtTime`——后者按 `totalDur / 情绪弧长度` 均分时间轴，
      //   而句子 phase 的时长由字数决定、情绪弧又只覆盖命中句 ⇒ 两者会错位。
      const intensity = (typeof phase.intensity === 'number') ? phase.intensity : (beat?.intensity ?? 0.6);
      //   action type 三级回指：内容驱动 phase 显式写入 → 模板阶段登记表（PHASE_ACTION_TYPE，
      //   只登记"整段就是那个动作"的战斗段）→ 阶段名回指（「伸展放松」→stretch）。
      //   ★ 句子 phase **不做阶段名回指**：它的 name 是故事原句，拿原句回指动作会重新引入
      //     "从散文里猜动作"，而这正是走到句子回退的前提（有可取景动作就不会回退）。
      const actionType = phase.sentence
        ? (isDialogueScene ? null : (phase.eventActionType || null))
        : (phase.actionType
          || PHASE_ACTION_TYPE[phase.name]
          || matchActionFromText(phase.name)?.anchor
          || null);

      // ★ 第77轮：交替规则（工单 D3）。首末镜与位移/战斗镜不参与。
      //   ★ 只对「紧邻的上一镜也是过肩」才强制换向。中间隔着别的镜头时允许同向——
      //     同一人连说两句、中间插一个反应镜，是正常剪法；强行换向会拍成"没人说话的那个人"。
      //   ★ 归属只输出 'A' 或 'B'。**不输出 `reverse_B`**：它与 'B' 在
      //     `_calculateCameraPosition` 里走同一分支（`type.includes('B')`），
      //     留着两个写法会让「相邻是否同向」的字符串比较失真（实测踩到）。
      let dlgTarget = null;
      if (isDialogueScene && !isFirst && !isLast) {
        const dlg = _dialogueOfPhase(phase, speakerMap);
        const who = (dlg && dlg.who) ? dlg.who : null;
        if (who) lastSpokenTarget = who;
        // 有明确说话者 ⇒ 拍他。没有 ⇒ 拍「上一个说话者的对手」（标准反应镜）。
        let want = who || (lastSpokenTarget ? ((lastSpokenTarget === 'A') ? 'B' : 'A') : 'A');
        // 紧邻上一镜同向 ⇒ 翻。这一条只管「连着两个过肩不许同向」。
        if (lastOtsTarget && want === lastOtsTarget) want = (want === 'A') ? 'B' : 'A';
        dlgTarget = want;
      }

      // ★ 第96轮 W1-C：切片 phase 的景别上下文（取 planActionCoverage 产物中本片那片）。
      //   sliceCtx 为 null（无切片）时 decidePhaseShot 行为逐字节不变（零回归锚）。
      const slicePlan = (phase.slice && Array.isArray(phase.slicePlan))
        ? (phase.slicePlan[phase.slice.index - 1] || null) : null;
      // R7-D：句子 phase 的结构位/建立标签只认场景或群像句（classifySentence ENV/CROWD）；
      //   人物/对白句即使排第一或最后也不抢 WIDE / EXTREME_WIDE。
      const sentCls = phase.sentence
        ? classifySentence(phase.text || phase.sourceText || phase.name || '') : null;
      const sceneEstablish = !!(sentCls && (sentCls.type === 'ENV' || sentCls.type === 'CROWD'));
      const { shotType, move, dialogueTarget } = decidePhaseShot({
        actionType, intensity, isFirst, isLast, phaseCount: n,
        // R3：叙事功能标签由 analyzer 统一喂入（不再让 decidePhaseShot 只拿到截断文本自猜）
        narrativeTagInput: inferFunctionTag({
          text: phase.text || phase.name || '', actionType,
          isEstablish: phase.sentence ? (isFirst && sceneEstablish) : (isFirst && n > 1),
          isClosing: phase.sentence ? false : (isLast && n > 1),
        }),
        sentencePhase: !!phase.sentence,
        // 第40轮：句子类型景别。模板/内容驱动 phase 无该字段 ⇒ undefined ⇒ null ⇒ 原行为。
        contentShot: phase.contentShot || null,
        emotionShot: phase.emotionShot || null,
        emotionMove: phase.emotionMove || null,
        // R7-D：结构位只给真正的场景建立句（ENV/CROWD 场景/群像句）；
        // PERSON/DIALOGUE 句即使排第一也不抢远景（避免「老师沉默良久」被推成 WIDE）。
        allowStructural: phase.sentence
          ? (isFirst && phase.sentenceIndex === 0 && sceneEstablish)
          : true,
        phaseText: phase.text || phase.name || '',
        // 第77轮：对话关系。段落级开关，target 已按交替规则算好。
        dialogue: isDialogueScene ? { scene: true, target: dlgTarget } : null,
        // 第96轮 W1-C：覆盖切片景别（无切片恒 null）。
        sliceCtx: slicePlan ? { shot: slicePlan.shot, move: slicePlan.move, anchor: slicePlan.anchor } : null,
      });
      // ★ 第99轮 W2：同参数去掉对话层，取内容/情绪景别作为去饱和替换候选（仍为过肩则回落 MEDIUM）。
      const _alt = decidePhaseShot({
        actionType, intensity, isFirst, isLast, phaseCount: n,
        contentShot: phase.contentShot || null,
        emotionShot: phase.emotionShot || null,
        emotionMove: phase.emotionMove || null,
        allowStructural: !phase.sentence,
        phaseText: phase.text || phase.name || '',
        dialogue: null,
        sliceCtx: slicePlan ? { shot: slicePlan.shot, move: slicePlan.move, anchor: slicePlan.anchor } : null,
      });
      altShots.push({
        shotType: _alt.shotType === 'OVER_SHOULDER' ? 'MEDIUM' : _alt.shotType,
        move: _alt.move || 'STATIC',
      });
      // 每镜重置：非过肩镜清空，使「紧邻同向」只对连续过肩生效。
      lastOtsTarget = dialogueTarget || null;

      // 机位归属（正反打用）：首/末镜仍是 establish/closing，其余奇偶交替对准 B/A。
      // 与景别解耦——`type` 只决定"拍谁、机位在哪侧"，不决定"看多大"。
      // ★ 句子 phase 不用结构位标记：它就是内容镜，标成 establish/closing 会让
      //   `_extractProseFraming` 的落点池（排除 establish/closing）把它整体排除，
      //   取景指令就落不到句子镜上。
      // ★ 第77轮：过肩镜的归属由对话层给出（拍说话者或拍对方），它高过奇偶交替。
      //   非对话镜与首末镜仍走原奇偶规则 ⇒ 零回归。
      // ★ WP18-5-6：内容 phase 带施事（phase.actor ∈ {'A','B'}）时，机位方向跟施事走——
      //   旧实现只按镜号奇偶交替对准 B/A，B 说话/点头的镜会被机位拍成 A。
      //   与对话层同一个取向约定：A → 'A'，B → 'reverse_B'（_calculateCameraPosition 按 'B' 子串同分支）。
      const actorType = phase.actor === 'A' ? 'A' : (phase.actor === 'B' ? 'reverse_B' : null);
      const type = dialogueTarget || actorType || (phase.sentence
        ? ((i % 2 === 1) ? 'A' : 'reverse_B')
        : (isFirst ? 'establish' : isLast ? 'closing' : ((i % 2 === 1) ? 'A' : 'reverse_B')));
      // ★ 第96轮 W1-D：切片 phase 镜长 = d_i + 0.5（不套 max(2.0,…) 下限——
      //   切片镜本来就短，2.0 下限会把时间账撑爆）。无切片路径逐字节不变。
      const isSlicePhase = !!(phase.slice && slicePlan);
      const dur = isSlicePhase
        ? Math.round(phase.duration * 10) / 10
        : Math.max(2.0, Math.round(phase.duration * 10) / 10);
      const shotRec = {
        time: Math.round(t * 10) / 10,
        type,
        shotType,
        move,
        duration: dur,
        desc: phase.name,
      };
      // ★ 第96轮 W1-D：切片片长/序号透传给渲染端（translation-agent 写「（持续d_i秒，覆盖i/k）」）。
      //   仅切片镜携带；无切片 cam 不新增任何键（下游消费与产物零回归）。
      if (isSlicePhase) {
        shotRec.sliceDur = phase.sliceDur;
        shotRec.sliceIndex = phase.slice.index;
        shotRec.sliceTotal = phase.slice.total;
      }
      // ★ 第97轮 W1：子句显式「持续N秒」挂到**本镜**的 actionDuration（作用域化）。
      //   analyzeStory 的 proseCam.actionDuration 全局兜底只在「无任何镜带显式」时生效；
      //   有显式的镜各自携带、无显式的镜不带键 ⇒ 不会被别句的显式时长盖到。
      //   切片镜渲染仍由 sliceDur 优先（explicitDur 只是登记，不改变渲染）。
      if (typeof phase.explicitDur === 'number') shotRec.actionDuration = phase.explicitDur;
      // WP18-5-6：相机归属与语境透传（无 actor 的模板/句子 phase 不写键，保持旧产物）
      if (phase.actor) shotRec.actor = phase.actor;
      if (phase.text) shotRec.phaseText = phase.text;
      // R2：结构化主体（render 层 subject= 直接读它，不再从中文串反扫；setup 不参与统计）
      {
        let pa = phase.actor || null;
        if (!pa && Array.isArray(phase.actions) && phase.actions.length) {
          const exec = new Set(phase.actions.filter(a => a.origin !== 'setup' && a.origin !== 'rule-reaction').map(a => a.char));
          if (exec.size === 1) pa = [...exec][0];
        }
        if (pa === 'A' || pa === 'B') shotRec.primaryActor = pa;
      }
      shots.push(shotRec);
      t += phase.duration;
    });
    // ★ 第99轮 W2：长对话本地降级景别去饱和守卫。
    //   触发：镜数 ≥ 12 且过肩占比 > 0.5（长对话故事几乎逐句中段全过肩，播放呈全程固定后脑勺）。
    //   做法：首末镜不动；中段连续过肩不超 1 个 ⇒ 过肩与非过肩交替；
    //         被替换镜用该句内容/情绪景别（decidePhaseShot 去掉 dialogue 层）。镜数/时长/文本不变。
    const _otsN = shots.filter(s => s.shotType === 'OVER_SHOULDER').length;
    if (shots.length >= OTS_GUARD.minShots && _otsN / shots.length > OTS_GUARD.maxRatio) {
      let _prevKeptOts = false;
      let _otsKept = 0;
      for (let i = 1; i < shots.length - 1; i++) {
        const s = shots[i];
        if (s.shotType !== 'OVER_SHOULDER') { _prevKeptOts = false; continue; }
        if (!_prevKeptOts) {
          _prevKeptOts = true;
          // 相邻保留过肩必须换向：原序列逐镜交替时「隔一取一」会让保留镜全部同向（越轴）。
          s.type = (_otsKept % 2 === 0) ? 'A' : 'B';
          _otsKept++;
          continue;
        }
        const alt = altShots[i];
        s.shotType = (alt && alt.shotType && alt.shotType !== 'OVER_SHOULDER') ? alt.shotType : 'MEDIUM';
        s.move = (alt && alt.move) || 'STATIC';
        _prevKeptOts = false;
      }
    }
    return shots;
  }

  // 情绪节拍 → 镜头编排：开场定位 + 正反打/情绪特写（随情绪推进）+ 收束释放
  _emotionDrivenCameraPlan(emotionArc, totalDur) {
    const beats = emotionArc;
    const n = beats.length;
    const segDur = totalDur / n;
    const shots = [];
    // 开场定位镜头（建立空间与人物关系）
    shots.push({
      time: 0,
      type: 'establish',
      shotType: 'WIDE',
      move: 'STATIC',
      duration: Math.max(2.5, segDur * 0.8),
      desc: '建立镜头·交代空间与人物关系',
    });
    for (let i = 0; i < n; i++) {
      const beat = beats[i];
      const gram = beat.cameraGrammar || {};
      const shotType = gram.shotType || 'MEDIUM';
      const move = gram.cameraMove || 'STATIC';
      const dur = Math.max(2, gram.duration || segDur);
      // 正反打交替：偶数节拍对准 A，奇数节拍过肩对准 B（外反打）
      const type = (i % 2 === 0) ? 'A' : 'reverse_B';
      const t = Math.min(totalDur - 2, segDur * 0.8 + i * segDur);
      shots.push({
        time: Math.round(t * 10) / 10,
        type,
        shotType,
        move,
        duration: Math.round(dur * 10) / 10,
        desc: beat.name || beat.emotion || '情绪节拍',
      });
    }
    // 收尾释放镜头
    shots.push({
      time: Math.max(0, totalDur - 2.5),
      type: 'closing',
      shotType: 'EXTREME_WIDE',
      move: 'DOLLY_OUT',
      duration: 2.5,
      desc: '收束·情绪释放',
    });
    return shots;
  }

  _determinePacing(sceneType, emotionArc) {
    if (sceneType.includes('fight')) {
      const hasClimax = emotionArc.some(e => e.emotion === 'CLIMAX');
      return hasClimax ? 'fast' : 'standard';
    }
    if (sceneType === 'celebration') return 'standard';
    return 'slow';
  }

  /**
   * ★ 第94轮 W1-C：字幕重写 —— 按「台词句/片」产出，跟镜头绑定。
   *
   * 旧实现（第75轮·T1 前身）：全文引号正则 + time 从 2 起每 3s + speaker 恒「旁白」+ duration 恒 2。
   * 缺口（第94轮 E4/E5 实证）：字幕与说话所在镜无关；说话人全丢；长台词拆片后条数对不上。
   *
   * 新口径（工单 W1-C）：
   *   · 来源 = 台词句（`_splitStorySentences`）；句台词 >8s 时按 `splitDialogueChunks` 拆片，
   *     每片一条字幕（条数与拆镜子镜一一对应）；
   *   · speaker = `this._speakerMap` + `_matchSpeakerInText` → A/B；无映射回落「旁白」（兼容旧行为）；
   *   · duration = 台词成本（拆片时为该片分配预算，合计 ≈ speechSeconds(整句)）；
   *   · shotNo = 该片 `sourceText` 命中的 phase 下标 +1（仅当 phases 与 cameraPlan 一一对应，
   *     即 `_phaseAlignedCameraPlan` 产物；对不上时不写，渲染端不加括注）；
   *   · time = 所绑镜头的起始时刻（旧 3s 步进仅作未绑定时回落，兼容旧消费方）。
   *
   * @param {string} text 故事原文
   * @param {Array} emotionArc 情绪弧（保留签名兼容）
   * @param {object|null} choreography 编舞（phases[].sourceText 用于绑定）
   * @param {Array|null} cameraPlan 镜头计划（取镜头起始时刻）
   */
  _extractSubtitles(text, emotionArc, choreography = null, cameraPlan = null) {
    const subtitles = [];
    // ★ WP18-5-3：speaker 解析走角色注册表（单一真源）；不再在此硬编码 英雄|守卫|村民|商人|法师|国王。
    const roleRegistry = this._roleRegistry || buildRoleRegistry(text);
    const speakerMap = this._speakerMap || _buildSpeakerMap(text, roleRegistry);
    const sentences = _splitStorySentences(text);
    const phases = (choreography && Array.isArray(choreography.phases)) ? choreography.phases : [];
    const aligned = phases.length > 0 && Array.isArray(cameraPlan) && cameraPlan.length === phases.length;
    const usedPhase = new Set();
    const phaseOfChunk = (chunkText) => {
      for (let i = 0; i < phases.length; i++) {
        if (usedPhase.has(i)) continue;
        if (phases[i] && phases[i].sourceText === chunkText) { usedPhase.add(i); return i; }
      }
      return -1;
    };
    let fallbackTime = 2;
    // WP20-4：跨句保持窗口游标与 phase 扫描位置，保证字幕按原文顺序绑定到对应镜头。
    const cursor = new Map();
    const phaseQuoteOffset = new Map();
    let phaseScan = 0;
    const phaseTextOf = (idx) => String(phases[idx]?.sourceText || phases[idx]?.text || '');
    const phaseForSpan = (span) => {
      if (!aligned) return -1;
      const needle = String(span.text || '').trim();
      if (!needle) return -1;
      for (let p = phaseScan; p < phases.length; p++) {
        const txt = phaseTextOf(p);
        if (!txt) continue;
        const from = p === phaseScan ? (phaseQuoteOffset.get(p) || 0) : 0;
        const at = txt.indexOf(needle, from);
        if (at < 0) continue;
        phaseQuoteOffset.set(p, at + needle.length);
        phaseScan = p;
        return p;
      }
      return -1;
    };
    for (const sentence of sentences) {
      if (!_HAS_DIALOGUE_RE.test(sentence)) continue;
      // 先收集本句全部引号内容区间（offset 基于原句），再按片取交集——
      // 拆片可能把一对引号切成两半，每片取它覆盖到的那段台词内容。
      // ★ 第95轮：每段引号独立说话人——取「上一引号结束到本引号开始」的前缀做匹配
      //   （旧版整句一个说话人，多引号句第二段起全归第一人/旁白）。
      const quoteSpans = [];
      const qr = /[“”「」『』"]([^“”「」『』"]*)[“”「」『』"]/g;
      let mm;
      let prevQuoteEnd = 0;
      let prevQuoteSpeaker = null;
      while ((mm = qr.exec(sentence)) !== null) {
        const prefix = sentence.slice(prevQuoteEnd, mm.index);
        const spk = _matchSpeakerInText(prefix, speakerMap);
        // ★ 第95轮 / WP18-5-3：已登记角色统一写角色 id（A/B）；未登记说话实体保留原称谓；无主语才写旁白。
        let speakerLabel = null;
        if (spk) {
          speakerLabel = speakerMap[spk] || roleRegistry.speakerLabel(spk);
        } else {
          // WP20-2：未命中 speakerMap 时统一走注册表的单入口说话人解析（分句主语回溯 + 未知实体，
          //   方式副词「低声」已在该层排除）；不再用 unknownEntities.includes 的顺序匹配把副词当说话人。
          const resolved = typeof roleRegistry.resolveSpeakerInText === 'function'
            ? roleRegistry.resolveSpeakerInText(prefix)
            : null;
          if (resolved) speakerLabel = speakerMap[resolved] || roleRegistry.speakerLabel(resolved);
        }
        // 承接连词（「接着说」「随后又说」）无显式主语时继承上一段引号说话人，不能把「接着」当成人名
        if (!speakerLabel && prevQuoteSpeaker && /^[\s，,：:;；]*(?:接着|然后|随后|又|继续说|再说|补充)/.test(prefix)) {
          speakerLabel = prevQuoteSpeaker;
        }
        if (speakerLabel) prevQuoteSpeaker = speakerLabel;
        quoteSpans.push({
          text: mm[1], contentStart: mm.index + 1, contentEnd: mm.index + 1 + mm[1].length,
          speaker: speakerLabel || '旁白',
        });
        prevQuoteEnd = mm.index + mm[0].length;
      }
      const longPlan = _dialogueChunkBudgets(sentence);
      const chunks = longPlan ? longPlan.chunks : [{ text: sentence, start: 0, end: sentence.length }];
      const budgets = longPlan ? longPlan.budgets : [speechSeconds(sentence)];
      // ★ 第95轮：同镜内字幕按各自时长顺延（旧版同一片的多条字幕同刻起播，完全重叠）。
      //   游标按落点分键：绑定 phase 的用镜起始，未绑定的用 fallbackTime。
      // WP20-4：当句子被切句底座粘成多子句、phase.sourceText 只覆盖其中一段时，
      //   整句精确匹配必然失败；改为按引号内容在后续 phase.sourceText 中顺序定位，
      //   让字幕直接绑定到真正包含该句台词的说话镜头，而不是落回 fallbackTime。
      chunks.forEach((c, i) => {
        const piExact = aligned ? phaseOfChunk(c.text) : -1;
        const dur = Math.round(budgets[i] * 10) / 10;
        for (const span of quoteSpans) {
          const from = Math.max(0, c.start - span.contentStart);
          const to = Math.min(span.text.length, c.end - span.contentStart);
          if (to <= from) continue;                       // 本片不覆盖该引号内容
          const subText = span.text.slice(from, to).trim();
          if (!subText) continue;
          const pi = piExact >= 0 ? piExact : phaseForSpan(span);
          const key = pi >= 0 ? 'p' + pi : 'fb';
          if (!cursor.has(key)) {
            cursor.set(key, (pi >= 0 && cameraPlan[pi] && typeof cameraPlan[pi].time === 'number')
              ? Math.round(cameraPlan[pi].time * 10) / 10
              : fallbackTime);
          }
          const t = cursor.get(key);
          subtitles.push({
            text: subText,
            speaker: span.speaker,
            duration: dur,
            shotNo: (pi >= 0) ? pi + 1 : null,
            time: Math.round(t * 10) / 10,
          });
          cursor.set(key, t + dur);                       // 下一条顺延本条时长
        }
        if (piExact < 0) fallbackTime = Math.max(fallbackTime + 3, cursor.get('fb') != null ? cursor.get('fb') + 0.5 : fallbackTime + 3);
      });
    }
    return subtitles;
  }

  _findEmotionBeatAtTime(emotionArc, time, totalDuration = null) {
    return findEmotionBeatAtTime(emotionArc, time, totalDuration);
  }

  _formatActionLine(timeOffset, action) {
    const t = timeOffset.toFixed(1);
    // 强度后缀：驱动弹簧/微动作强度，让动作有"轻重"而非平均用力
    const intensitySuffix = (action.intensity != null && action.intensity !== 1)
      ? ` intensity=${action.intensity.toFixed ? action.intensity.toFixed(2) : action.intensity}` : '';
    const blendSuffix = (action.blend != null && action.blend !== 0.22)
      ? ` blend=${action.blend.toFixed ? action.blend.toFixed(2) : action.blend}` : '';
    switch (action.type) {
      case 'walk':
        if (action.path) {
          const pathStr = action.path.map(p => p.join(',')).join(';');
          return `${t}: walk path=${pathStr} speed=${action.speed || 2}${blendSuffix}`;
        }
        return null;
      case 'face':
        return `${t}: face target=${action.target}${blendSuffix}`;
      // ★ 第38轮·工单L5：look_at 是 needsTarget 动作，落 default 分支会把 target 丢掉 ⇒
      //   宏层拿到 `character_look_at` + undefined 目标（= 看向原点）。与 face 同格式输出。
      case 'look_at':
        return `${t}: look_at target=${action.target}${blendSuffix}`;
      case 'stop':
        return `${t}: stop`;
      default:
        if (action.duration) {
          return `${t}: ${action.type} dur=${action.duration}${intensitySuffix}${blendSuffix}`;
        }
        return `${t}: ${action.type}${intensitySuffix}${blendSuffix}`;
    }
  }

  _calculateCameraPosition(cam, blocking) {
    const shotConfig = SHOT_TYPES[cam.shotType];
    if (!shotConfig) return [0, 20, 18];

    const A = blocking.positions.A;
    const B = blocking.positions.B;
    const centerZ = (A[2] + B[2]) / 2;

    // 过肩（外反打）：机位越到「相对角色」身后，朝主体拍，保持 180° 轴线同侧（+Z 前侧）
    if (cam.shotType === 'OVER_SHOULDER') {
      const filmingB = cam.type?.includes('B') || cam.type?.includes('reverse_B');
      const behind = filmingB ? A : B;              // 机位所在侧的角色（越过其肩）
      // 越过肩的横向偏移：拍 B 时机位在 A 身后（A 左侧再左），拍 A 时机位在 B 身后
      const shoulderX = behind[0] + (filmingB ? -1.3 : 1.3);
      const camY = v4EyeLevel(Number.isFinite(behind[1]) ? behind[1] : 0);
      const camZ = Math.round(centerZ + 1.9);       // 前侧 +Z，与轴线保持同侧
      return [Math.round(shoulderX), Math.round(camY * 100) / 100, camZ];
    }

    // 常规镜头：由语法库计算（正确眼高 + 轻微方位变化，避免呆板正前）
    let subject;
    if (cam.type?.includes('B') || cam.type?.includes('reverse_B')) {
      subject = { x: B[0], y: Number.isFinite(B[1]) ? B[1] : 0, z: B[2] };
    } else if (cam.type?.includes('A')) {
      subject = { x: A[0], y: Number.isFinite(A[1]) ? A[1] : 0, z: A[2] };
    } else {
      subject = { x: (A[0] + B[0]) / 2, y: ((Number.isFinite(A[1]) ? A[1] : 0) + (Number.isFinite(B[1]) ? B[1] : 0)) / 2, z: (A[2] + B[2]) / 2 };
    }
    // 轻微视差（±约 9°），始终留在前侧，不越轴
    const angle = Math.sin((cam.time || 0) * 0.83) * 0.16;
    const pose = computeCameraPose(cam.shotType, subject, null, angle);
    return [Math.round(pose.pos[0]), Math.round(pose.pos[1]), Math.round(pose.pos[2])];
  }

  _calculateLookAtPosition(cam, blocking) {
    const A = blocking.positions.A;
    const B = blocking.positions.B;

    // ★ 第78轮：注视高度按景别取，不再一律看身高中点。
    //   病灶：改前四处分支全部返回 `subject.y + V4_BODY.MID_ABOVE_FEET`（0.97），
    //   于是特写看腰、过肩看对手的身子而不是脸。用户报的「镜头只冲身子」有一半出自这里。
    //   取值来自 SHOT_LOOK_HEIGHT（cinematic-grammar.js），未知景别回落身高中点。
    const lookH = Object.hasOwn(SHOT_LOOK_HEIGHT, cam.shotType)
      ? SHOT_LOOK_HEIGHT[cam.shotType]
      : V4_BODY.MID_ABOVE_FEET;
    const feetY = (p) => (Number.isFinite(p[1]) ? p[1] : 0);
    const at = (y) => Math.round((y + lookH) * 100) / 100;

    const filmingB = cam.type?.includes('B') || cam.type?.includes('reverse_B');
    if (cam.shotType === 'OVER_SHOULDER') {
      const subject = filmingB ? B : A;
      return [subject[0], at(feetY(subject)), subject[2]];
    }
    if (filmingB) {
      return [B[0], at(feetY(B)), B[2]];
    }
    if (cam.type?.includes('A')) {
      return [A[0], at(feetY(A)), A[2]];
    }
    const midFeetY = (feetY(A) + feetY(B)) / 2;
    return [Math.round((A[0] + B[0]) / 2), at(midFeetY), Math.round((A[2] + B[2]) / 2)];
  }

  /**
   * 增强已有宏为电影级宏
   * 在不破坏已有宏的基础上，添加更细致的镜头控制
   */
  enhanceMacro(macroText) {
    if (!macroText || !macroText.trim()) return macroText;

    // 解析现有宏
    const sections = this._parseMacroSections(macroText);
    
    // 分析动作序列识别场景类型
    const allActions = [...(sections.charA || []), ...(sections.charB || [])];
    const sceneType = this._identifySceneTypeFromActions(allActions);
    
    // 生成电影级镜头编排
    const cameraPlan = CAMERA_CHOREOGRAPHY[sceneType] || CAMERA_CHOREOGRAPHY.conversation;
    const blocking = this._analyzeBlockingFromPositions(sections);
    
    // 替换镜头部分
    const enhancedCamera = [];
    for (const cam of cameraPlan) {
      const shotConfig = SHOT_TYPES[cam.shotType];
      if (!shotConfig) continue;
      
      const camPos = this._calculateCameraPosition(cam, blocking);
      const lookAtPos = this._calculateLookAtPosition(cam, blocking);
      
      if (cam.move === 'ORBIT_CW' || cam.move === 'ORBIT_CCW') {
        enhancedCamera.push(`${cam.time.toFixed(1)}: orbit center=${lookAtPos.join(',')} radius=${shotConfig.distance} height=${Math.round(camPos[1])} dur=${shotConfig.duration} angle=0`);
      } else {
        const dur = cam.move ? 5.0 : 3.0;
        enhancedCamera.push(`${cam.time.toFixed(1)}: move to=${camPos.join(',')} lookAt=${lookAtPos.join(',')} dur=${dur}`);
      }
    }

    // 重建宏文本 - 保留原有场景/人物/字幕，替换镜头
    const result = [];
    result.push('[场景]');
    result.push(sections.scene || 'type=plains');
    result.push('');
    result.push('[人物A]');
    result.push(sections.charAHeader || 'skin=hero pos=-5,15,0');
    result.push(...(sections.charA || []));
    result.push('');
    result.push('[人物B]');
    result.push(sections.charBHeader || 'skin=guard pos=5,15,0');
    result.push(...(sections.charB || []));
    result.push('');
    result.push('[镜头]');
    result.push(...enhancedCamera);
    
    if (sections.subtitle && sections.subtitle.length > 0) {
      result.push('');
      result.push('[字幕]');
      result.push(...sections.subtitle);
    }

    return result.join('\n');
  }

  _parseMacroSections(macroText) {
    const sections = { scene: '', charAHeader: '', charA: [], charBHeader: '', charB: [], camera: [], subtitle: [] };
    let currentSection = null;
    let isFirstLine = true;

    for (const line of macroText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        const section = trimmed.slice(1, -1).toLowerCase();
        if (section.includes('场景') || section === 'scene') currentSection = 'scene';
        else if (section.includes('人物a') || section.includes('角色a')) { currentSection = 'charA'; isFirstLine = true; }
        else if (section.includes('人物b') || section.includes('角色b')) { currentSection = 'charB'; isFirstLine = true; }
        else if (section.includes('镜头') || section === 'camera') currentSection = 'camera';
        else if (section.includes('字幕') || section === 'subtitle') currentSection = 'subtitle';
        continue;
      }

      if (currentSection === 'scene') {
        sections.scene = trimmed;
      } else if (currentSection === 'charA') {
        if (isFirstLine && trimmed.startsWith('skin=')) {
          sections.charAHeader = trimmed;
          isFirstLine = false;
        } else {
          sections.charA.push(trimmed);
          isFirstLine = false;
        }
      } else if (currentSection === 'charB') {
        if (isFirstLine && trimmed.startsWith('skin=')) {
          sections.charBHeader = trimmed;
          isFirstLine = false;
        } else {
          sections.charB.push(trimmed);
          isFirstLine = false;
        }
      } else if (currentSection === 'camera') {
        sections.camera.push(trimmed);
      } else if (currentSection === 'subtitle') {
        sections.subtitle.push(trimmed);
      }
    }

    return sections;
  }

  _identifySceneTypeFromActions(actions) {
    const actionStr = actions.join(' ');
    if (actionStr.includes('attack') || actionStr.includes('kick') || actionStr.includes('uppercut')) {
      if (actionStr.split('attack').length > 4 || actionStr.includes('uppercut')) return 'fight_heavy';
      if (actionStr.split('attack').length > 2) return 'fight_medium';
      return 'fight_light';
    }
    if (actionStr.includes('cheer') || actionStr.includes('jump')) return 'celebration';
    if (actionStr.includes('wave') || actionStr.includes('bow')) return 'greeting';
    return 'conversation';
  }

  _analyzeBlockingFromPositions(sections) {
    const posAPattern = sections.charAHeader?.match(/pos=(-?\d+),(-?\d+),(-?\d+)/);
    const posBPattern = sections.charBHeader?.match(/pos=(-?\d+),(-?\d+),(-?\d+)/);
    
    return {
      positions: {
        A: posAPattern ? [parseInt(posAPattern[1]), parseInt(posAPattern[2]), parseInt(posAPattern[3])] : [-3, 15, 0],
        B: posBPattern ? [parseInt(posBPattern[1]), parseInt(posBPattern[2]), parseInt(posBPattern[3])] : [3, 15, 0],
      }
    };
  }
}
