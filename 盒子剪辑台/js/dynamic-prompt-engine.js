/**
 * dynamic-prompt-engine.js
 * 动态提示词组装引擎
 *
 * 核心思想：
 *   1. 从 prompt-kb/*.json 读取结构化知识库（动作/场景/镜头/规则/模板）
 *   2. 根据输入故事 detectScene → 只注入该场景 allowedActions 的动作（从根本上
 *      避免 combat 采样先验偏高——greeting 场景根本看不到 attack/kick 的描述）
 *   3. 按 direction / stepIndex 动态组装 systemPrompt
 *
 * 与 server.mjs 旧硬编码 FIXED_LAYER / RULE_LAYER / SCENE_TEMPLATES 的区别：
 *   - 动作白名单不再固定注入全部 22 个，而是按场景裁剪
 *   - 场景模板直接来自 templates.json 的 beats，保留 time/note/camera
 */

// ─── 知识库导入（ES Module JSON import attribute，Node 22+ 用 with 语法）───
import actionsData from './prompt-kb/actions.json' with { type: 'json' };
import scenesData from './prompt-kb/scenes.json' with { type: 'json' };
import cameraData from './prompt-kb/camera.json' with { type: 'json' };
import rulesData from './prompt-kb/rules.json' with { type: 'json' };
import templatesData from './prompt-kb/templates.json' with { type: 'json' };
// [M2-M3] 子任务E1/F1 | 原因: 导入fewshot/errorcases知识库供buildFewShotLayer/buildErrorWarningLayer注入
//   | 风险: 新增两个KB依赖，旧部署缺文件会import报错；errorcases仅引擎读，validator已用fetch容错
//   | 盲点: fewshot按场景过滤，boundary示例只在输入过短时相关
//   日期:2026-09-15
import fewshotData from './prompt-kb/fewshot.json' with { type: 'json' };
import errorcasesData from './prompt-kb/errorcases.json' with { type: 'json' };
// 【第184轮·方向D】node-registry 单一真值：用于给 actions.json 缺定义的动作兜底
import { getActionMeta, ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20 } from './node-registry.js?v=202612292140';
// ★ 第36轮·工单L2-d：锚点值域（30 键）单一真值，提示词现算不手抄
import { ANCHOR_GROUPS } from './cinematic-grammar.js?v=202612292140';
const ANCHOR_GROUPS_KEYS = Object.keys(ANCHOR_GROUPS);

// 剥离 _meta 字段，只取真实数据
const ACTIONS = actionsData;
const SCENES = scenesData;
const CAMERA = cameraData;
const RULES = rulesData;
const TEMPLATES = templatesData;

// 场景检测优先级（来自 scenes.json._meta.detectionPriority）
const DETECT_PRIORITY = scenesData._meta?.detectionPriority
  || ['fight', 'celebration', 'greeting', 'conversation', 'explore', 'narrative'];

// 辅助命令：始终注入，不参与 allowedActions 过滤
const AUX_ACTIONS = ['face', 'stop'];

// ============================================================
// 1. detectScene(input)
// ============================================================
/**
 * 根据故事文本检测场景类型。
 * 按 DETECT_PRIORITY 顺序匹配（fight > celebration > greeting > conversation > explore > narrative）。
 * 所有 keywords 均为多字词（>=2 字），直接用 String.includes 做多子串包含匹配，
 * 避免单字（如"打"）误命中。
 *
 * [M4.2] sceneConfidence | 修改原因: detectScene 返回值由字符串改为 {sceneType, confidence}，
 *   置信度(0-1)表征"系统对识别结果的确定程度"，供 server.mjs 透传 validateAndFix → calculateQualityScore 扣分 | 风险: 旧调用点若仍按字符串取值会拿到对象；已同步更新 server.mjs 全部3处调用，
 *   但 js/test-dynamic-engine.mjs 等历史测试脚本仍按字符串比较，需在统一回归时同步 | 盲点: 置信度=命中关键词数量的简单映射，非识别正确率；兜底narrative=0.3也可能是正确场景
 *   日期:2026-09-15
 * 置信度计算规则：
 *   - type= 字段显式指定且命中 SCENES 表 → confidence = 1.0
 *   - 命中该场景关键词 ≥3 个 → 0.9；命中 2 个 → 0.7；命中 1 个 → 0.5
 *   - 无任何关键词命中，兜底 narrative → 0.3
 *
 * @param {string} input 故事文本
 * @returns {{sceneType: 'fight'|'celebration'|'greeting'|'conversation'|'explore'|'narrative', confidence: number}}
 */
// [M4.6-WEIGHTED-VOTE] 场景检测权重化 | 原因: 简单命中数投票导致通用动作词(如"挥手")压过场景专属词(如"游行")，TC-21类边界翻转 | 方案: 场景专属氛围词权重=2，普通动作词权重=1 | 风险: 高权重词选择不当可能导致误匹配；缓解: 仅选择多字场景专属词，不选通用动作词 | 盲点: 权重值2是经验值，可根据A/B测试调整 | 日期:2026-09-16
const HIGH_WEIGHT_KEYWORDS = {
  celebration: ['游行', '节日', '庆典', '狂欢', '气氛热烈', '人山人海', '盛大', '隆重', '仪式感'],
  fight:       ['战斗', '决斗', '厮杀', '交锋', '剑拔弩张', '激战', '搏杀', '对峙'],
  greeting:    ['问候', '打招呼', '欢迎', '迎接', '寒暄', '致意', '久别重逢'],
  conversation:['对话', '交谈', '商谈', '讨论', '商议', '磋商', '议事', '密谈'],
  explore:     ['探索', '探查', '考察', '探险', '勘探', '勘察', '搜寻'],
  narrative:   ['讲述', '叙述', '回忆', '独白', '旁白', '追忆', '回想']
};
const HIGH_WEIGHT = 2;

export function detectScene(input) {
  if (!input || typeof input !== 'string') return { sceneType: 'narrative', confidence: 0.3 };
  const text = input;

  // [BUGFIX-SCENE-DETECT] 优先识别显式 type= 字段，避免英文场景名不在中文关键词列表中导致兜底为narrative
  //   风险: 用户输入中偶然出现 type=xxx 但不是场景声明时会误判；缓解: 只匹配行首/[场景]块内的 type=
  //   盲点: type 值可能带引号或空格，已用 [\"']?\\s* 兼容
  const typeMatch = text.match(/(?:^|[\[\n]\s*场景[^\n]*\n)[^\n]*?type\s*[=:]\s*[\"']?\s*([a-zA-Z_]+)/i)
    || text.match(/type\s*[=:]\s*[\"']?\s*(greeting|fight|conversation|celebration|explore|narrative)/i);
  if (typeMatch && typeMatch[1]) {
    const explicitType = typeMatch[1].toLowerCase();
    if (SCENES[explicitType]) {
      // [M4.2] sceneConfidence | type=显式指定视为最高置信度1.0 | 风险: 无 | 盲点: 无 | 日期:2026-09-15
      return { sceneType: explicitType, confidence: 1.0 };
    }
  }

  // [P0-FIX 2026-09-15] 场景判定改为"命中数投票"而非"优先级短路"
  //   旧逻辑: 按DETECT_PRIORITY顺序首个命中即返回 → narrative兜底时conversation零命中被误判为narrative
  //   新逻辑: 统计每个场景(含narrative)的关键词命中数，选命中数最多者；命中数相同按DETECT_PRIORITY先后(tie-breaker)
  //   仅调整conversation↔narrative关系: narrative现也计入投票，但其优先级最低，与conversation同命中数时conversation胜
  //   其他场景优先级(fight>celebration>greeting>conversation>explore>narrative)保持不变
  //   风险: 若某文本同时命中fight=2/conversation=2，按优先级仍返回fight(tie-breaker)；若conversation=3/narrative=2则conversation胜
  //   盲点: narrative关键词"讲述"与conversation"讲述"重叠，双计后任一命中即两场景各+1，等价无偏
  const hitCounts = {};
  for (const sceneType of DETECT_PRIORITY) {
    const scene = SCENES[sceneType];
    if (!scene || !Array.isArray(scene.keywords)) { hitCounts[sceneType] = 0; continue; }
    // 普通关键词权重=1
    let score = scene.keywords.filter(
      kw => typeof kw === 'string' && kw.length >= 2 && text.includes(kw)
    ).length;
    // [M4.6-WEIGHTED-VOTE] 高权重场景专属词额外+1分（已在普通计数中算过1，总权重=2）
    const highWeightKws = HIGH_WEIGHT_KEYWORDS[sceneType] || [];
    const highWeightHits = highWeightKws.filter(kw => typeof kw === 'string' && text.includes(kw)).length;
    score += highWeightHits * (HIGH_WEIGHT - 1);
    hitCounts[sceneType] = score;
  }
  // 选命中数最多的场景；同命中数按DETECT_PRIORITY先后决定(靠前的优先)
  let bestScene = null;
  let bestCount = 0;
  for (const sceneType of DETECT_PRIORITY) {
    const c = hitCounts[sceneType] || 0;
    if (c > bestCount) { bestCount = c; bestScene = sceneType; }
  }
  if (bestScene && bestCount > 0) {
    const confidence = bestCount >= 3 ? 0.9 : bestCount === 2 ? 0.7 : 0.5;
    return { sceneType: bestScene, confidence };
  }
  // [M4.2] sceneConfidence | 无任何关键词匹配兜底 narrative，置信度0.3(最低档) | 风险: 纯叙事输入本就该是narrative，低置信度会被质量评分扣3分，可能误伤合理兜底 | 盲点: 扣分为参考指标 | 日期:2026-09-15
  return { sceneType: 'narrative', confidence: 0.3 };
}

// ============================================================
// 工具：从动作定义里抽出时长/强度范围字符串
// ============================================================
function extractRange(params, key) {
  if (!params || typeof params !== 'object') return '';
  const v = params[key];
  if (v == null || v === '') return '';
  return String(v);
}

/**
 * 把单个动作定义格式化成一行：
 *   动作名(分类, 时长范围, 强度范围): 触发词1/触发词2 — 描述
 */
function formatActionLine(actionName, def) {
  const cat = def.category || 'unknown';
  const dur = extractRange(def.params, 'duration') || 'varies';
  const intensity = extractRange(def.params, 'intensity');
  const trigger = Array.isArray(def.trigger) ? def.trigger.join('/') : '';
  const desc = def.description || '';
  const rangePart = intensity ? `${dur}, ${intensity}` : dur;
  return `${actionName}(${cat}, ${rangePart}): ${trigger} — ${desc}`;
}

// ============================================================
// 【第184轮·方向D】registry 补全层 —— 消除「动作在引擎合法但提示词不告诉 LLM」
// ------------------------------------------------------------
// 【为什么需要】
//   【第87轮更新】prompt-kb/actions.json 已补齐 63 动作定义（对齐注册表）。
//   本兜底层保留作守卫：若未来 actions.json 再缺定义，仍不静默跳过。
//   原 buildActionRules 的逻辑是 `const def = ACTIONS[name]; if (!def) continue;`
//   ⇒ 这 7 个动作即使进了场景的 allowedActions，也会被**静默跳过**，
//     LLM 根本看不到它们 ⇒ 预设在提示词层「逻辑不足」。
//
// 【做法】actions.json 缺定义的动作，用 node-registry 的元数据生成一行兜底，
//   让 LLM 知道「这些动作合法可用」。actions.json 已有定义的仍优先用它
//   （那里的 trigger 词表比 registry 丰富）。
//
// 【分类映射】registry 的元数据字段 → 提示词的 category 名
// ============================================================
const REGISTRY_CAT_MAP = {
  movement: 'locomotion',
  oneshot: 'locomotion',
  isPose: 'pose',
  hasVariant: 'locomotion',
};

function registryFallbackLine(actionName) {
  const meta = getActionMeta(actionName);
  if (!meta) return null;
  // 分类：一次性移动/移动类 → locomotion；pose → pose；其余 → social
  let cat = 'social';
  if (meta.isPose) cat = 'pose';
  else if (meta.movement) cat = 'locomotion';
  // 参数提示：一次性移动带 variant，移动类需要 path，pose 带 joints
  const notes = [];
  if (meta.needsPath) notes.push('需 path');
  if (meta.hasVariant) notes.push('变体 left/right/neutral');
  if (meta.isPose) notes.push('18 关节 joints');
  if (meta.needsTarget) notes.push('需 target');
  const note = notes.length ? ` [${notes.join('；')}]` : '';
  return `${actionName}(${cat}, varies): ${actionName} — 引擎合法动作（registry 元数据）${note}`;
}

// ============================================================
// 2. buildActionRules(sceneType)
// ============================================================
/**
 * 生成动作规则文本：只注入该场景 allowedActions 对应的动作定义。
 * 辅助命令 face/stop 始终包含（即便不在 allowedActions 列表里）。
 * 不注入 forbiddenActions 的具体描述（减少干扰）。
 *
 * ★ 第184轮·方向D：actions.json 缺定义但 registry 合法的动作，用 registry 元数据兜底，
 *   不再静默跳过。确保 LLM 看到全部 63 个合法动作。
 *
 * @param {string} sceneType
 * @returns {string}
 */
export function buildActionRules(sceneType) {
  const scene = SCENES[sceneType] || SCENES.narrative;
  const allowed = new Set(scene.allowedActions || []);

  // 强制注入辅助命令
  for (const aux of AUX_ACTIONS) allowed.add(aux);

  // 按分类分组输出，便于模型阅读
  const byCategory = {};
  const registryFilled = [];
  for (const actionName of allowed) {
    const def = ACTIONS[actionName];
    if (!def) {
      // —— 第184轮·方向D：actions.json 缺定义，用 registry 元数据兜底 ——
      const fb = registryFallbackLine(actionName);
      if (fb) {
        const meta = getActionMeta(actionName);
        const cat = meta && meta.isPose ? 'pose' : (meta && meta.movement ? 'locomotion' : 'social');
        if (!byCategory[cat]) byCategory[cat] = [];
        byCategory[cat].push(fb);
        registryFilled.push(actionName);
      }
      continue;
    }
    const cat = def.category || 'other';
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(formatActionLine(actionName, def));
  }

  const catOrder = ['auxiliary', 'locomotion', 'pose', 'social', 'emotion', 'combat'];
  const lines = ['【动作白名单（仅当前场景可用，禁止编造其他动作名）】'];
  for (const cat of catOrder) {
    if (!byCategory[cat]) continue;
    lines.push(`-- ${cat} --`);
    lines.push(...byCategory[cat]);
  }
  // 兜底：未在 catOrder 里的分类
  for (const [cat, list] of Object.entries(byCategory)) {
    if (catOrder.includes(cat)) continue;
    lines.push(`-- ${cat} --`);
    lines.push(...list);
  }
  // 【第87轮更新】引擎合法动作全集（参照段）
  //   第87轮起六场景 allowedActions 并集已覆盖注册表 63 动作（守卫判据
  //   P-scene-whitelist 在判据目录）。本段保留作参照兜底：
  //   若某场景白名单未列某合法动作，LLM 至少知道它存在。
  //   ★ 边界：本段是**参照**，不是授权。上面白名单仍是本场景唯一可用的动作集。
  const notAllowed = ACTION_TYPE_KEYS.filter(a => !allowed.has(a));
  if (notAllowed.length) {
    lines.push('');
    lines.push(`【引擎合法动作全集（${ACTION_TYPE_KEYS.length}个，仅供认知，本场景仍只能用上方白名单）】`);
    lines.push(`未列入本场景的合法动作：${notAllowed.join('/')}`);
  }
  return lines.join('\n');
}

// ============================================================
// 3. buildSceneConstraints(sceneType)
// ============================================================
/**
 * 生成场景约束文本：允许动作 / 禁止动作 / 节奏参数。
 *
 * @param {string} sceneType
 * @returns {string}
 */
export function buildSceneConstraints(sceneType) {
  const scene = SCENES[sceneType] || SCENES.narrative;
  const rhythm = scene.rhythm || {};

  const allowed = (scene.allowedActions || []).join('/');
  const forbidden = (scene.forbiddenActions || []).join('/');
  const exceptions = scene.forbiddenExceptions
    ? Object.entries(scene.forbiddenExceptions).map(([k, v]) => `${k}(${v})`).join('; ')
    : '';

  const lines = [
    `【场景约束：${sceneType}】`,
    `描述：${scene.description || ''}`,
    `允许动作：${allowed}`,
    `禁止动作：${forbidden}${exceptions ? `；例外：${exceptions}` : ''}`,
    `节奏：avgShotDuration=${rhythm.avgShotDuration ?? 'n/a'}s, pace=${rhythm.pace ?? 'standard'}, turnOffset=${rhythm.turnOffset ?? 'n/a'}s`,
  ];
  return lines.join('\n');
}

// ============================================================
// 4. buildTemplateLayer(sceneType)
// ============================================================
/**
 * 从 templates.json 取该场景 defaultTemplate 对应的 beats，
 * 生成节拍骨架 + turnPairs + forbiddenInBeats。
 *
 * @param {string} sceneType
 * @returns {string}
 */
export function buildTemplateLayer(sceneType) {
  const scene = SCENES[sceneType] || SCENES.narrative;
  const tplName = scene.defaultTemplate || 'narrative_standard';
  const tpl = TEMPLATES[tplName] || TEMPLATES.narrative_standard;

  const lines = [
    `【场景模板：${tplName}】`,
    `说明：${tpl.description || ''}`,
    '',
    '⚠️ 强制约束：必须严格按照下方节拍骨架的【顺序】和【功能】来编排动作与镜头。',
    '  - 每个节拍必须有对应的镜头和角色动作，不允许跳过节拍',
    '  - 可以微调每个节拍的时长（±30%），但不能改变节拍的功能和先后顺序',
    '  - 节拍内的动作必须从该节拍【动作池】中选择，并在建议时长/强度范围内取值',
    '  - 如果故事内容与某个节拍不匹配，用最接近的允许动作填充，不要留空',
  ];

  // 节拍骨架：时间 + 功能 + 动作池 + 建议参数 + note + camera
  if (Array.isArray(tpl.beats)) {
    lines.push('');
    lines.push('节拍骨架（按此顺序填充，功能不可变，时长可微调）：');
    tpl.beats.forEach((b, i) => {
      // [SSOT-INJECT] 注入每beat允许动作池与建议参数
      //   | 风险: 动作池为人工枚举，可能漏掉故事需要的合理动作
      //   | 盲点: 允许动作池未与 scenes.json allowedActions 做交叉校验
      const pool = Array.isArray(b.allowedActions) && b.allowedActions.length
        ? ` | 动作池[${b.allowedActions.join('/')}]` : '';
      const sug = (b.suggestedDuration || b.suggestedIntensity)
        ? ` | 建议(时长${b.suggestedDuration ?? '-'}, 强度${b.suggestedIntensity ?? '-'})` : '';
      const func = b.function ? `${b.function}：` : '';
      lines.push(
        `  ${i + 1}. [${b.time ?? ''}] ${b.action ?? ''} — ${func}${b.note ?? ''}${pool}${sug} | 镜头：${b.camera ?? ''}`
      );
    });
    lines.push('');
    lines.push(`总节拍数：${tpl.beats.length}（输出的镜头数应与节拍数对应，允许1-2个额外过渡镜头）`);
  }

  // [SSOT-INJECT] 注入与当前场景相关的预制动作链（triggerScenes 匹配）
  //   | 风险: 动作链含 combat/social 动作，需服从场景 allowedActions 与 forbiddenInBeats
  //   | 盲点: 动作链未校验每步是否落在各 beat 动作池内，由模型自行匹配
  if (TEMPLATES.actionChains) {
    const matched = Object.values(TEMPLATES.actionChains).filter(c =>
      Array.isArray(c.triggerScenes) && c.triggerScenes.includes(sceneType)
    );
    if (matched.length) {
      lines.push('');
      lines.push(`预制动作链（${sceneType}场景可直接套用，链内动作须落在对应节拍动作池内）：`);
      for (const c of matched) {
        lines.push(`  - ${c.name}：${c.sequence.join(' → ')}（${c.description || ''}）`);
      }
    }
  }

  if (tpl.turnPairs) lines.push(`回合制配对：${tpl.turnPairs}`);
  if (Array.isArray(tpl.forbiddenInBeats) && tpl.forbiddenInBeats.length) {
    lines.push(`节拍内禁止：${tpl.forbiddenInBeats.join('；')}`);
  }
  if (tpl.recoveryRule) lines.push(`恢复规则：${tpl.recoveryRule}`);
  if (tpl.speakerRule) lines.push(`说话人规则：${tpl.speakerRule}`);
  if (tpl.exception) lines.push(`例外：${tpl.exception}`);

  return lines.join('\n');
}

// ============================================================
// 5. buildCoherenceRules()
// ============================================================
/**
 * 从 rules.json 读取 coherence / turnTaking / intensityRules / rhythm，
 * 生成简洁规则列表（不是自然语言铁律，而是结构化条目）。
 *
 * @returns {string}
 */
export function buildCoherenceRules() {
  const c = RULES.coherence || {};
  const t = RULES.turnTaking || {};
  const i = RULES.intensityRules || {};
  const r = RULES.rhythm || {};

  const lines = ['【连贯性规则】'];

  // 动作衔接
  if (c.walkToActionRequiresStop) lines.push('- walk/run 后接其他动作前必须先 stop（约0.3-0.5s）');
  if (c.sitToNonPoseRequiresStand) lines.push('- sit 后接非 pose 动作必须先 stand（约1.5s）');
  if (Array.isArray(c.oneShotActions)) lines.push(`- 一次性动作必须演完再切：${c.oneShotActions.join('/')}`);
  if (c.minIntervalBetweenActions != null) lines.push(`- 相邻动作最小间隔 ${c.minIntervalBetweenActions}s`);
  if (c.combatToLocomotionMustAtEnd) lines.push('- combat→locomotion 必须 at_end（一次性动作末尾切）');
  if (c.hitCanInterrupt) lines.push('- 唯一可抢拍：hit（受击反应可中断前序动作）');

  // 回合制
  if (t.enabled) {
    lines.push('【回合制编排】');
    lines.push(`- A行动→B反应，双人动作错位 ${t.offsetRange ? t.offsetRange.join('-') + 's' : (t.defaultOffset + 's')}`);
    if (t.celebrationException) lines.push(`- 例外：${t.celebrationException}`);
    if (t.responseMap) {
      const pairs = Object.entries(t.responseMap).map(([a, b]) => `${a}→${b}`).join('；');
      lines.push(`- 配对参考：${pairs}`);
    }
  }

  // 强度
  lines.push('【强度约束】');
  if (i.socialMaxIntensity != null) lines.push(`- social 类 intensity ≤ ${i.socialMaxIntensity}`);
  if (i.combatMinIntensity != null) lines.push(`- combat 类 intensity ≥ ${i.combatMinIntensity}`);
  if (Array.isArray(i.emotionPeakIntensity)) lines.push(`- emotion 峰值 intensity ${i.emotionPeakIntensity.join('-')}`);
  if (Array.isArray(i.idleIntensity)) lines.push(`- idle intensity ${i.idleIntensity.join('-')}`);

  // 节奏
  lines.push('【节奏控制】');
  lines.push(`- 单镜头时长 ${r.minShotDuration}-${r.maxShotDuration}s`);
  if (Array.isArray(r.breathingPause)) lines.push(`- 动作间呼吸停顿 ${r.breathingPause.join('-')}s（战斗可压到 ${(r.combatBreathingPause || []).join('-')}s）`);
  if (r.comboInterval != null) lines.push(`- 连招间隔约 ${r.comboInterval}s`);
  if (r.highIntensityRecoveryRequired) {
    lines.push(`- 高强度动作后必须跟恢复拍：${(r.recoveryActions || []).join('/')}`);
  }
  if (r.forbidden) lines.push(`- 禁止：${r.forbidden}`);

  return lines.join('\n');
}

// ============================================================
// 6. buildCameraGrammar(direction)
// ============================================================
/**
 * 从 camera.json 生成镜头语法文本。
 * story_to_storyboard：详细（景别+视角+轨迹+映射+禁忌）
 * storyboard_to_macro：精简（只输出宏镜头可用的关键映射与禁忌）
 */
function buildCameraGrammar(direction) {
  const shotTypes = CAMERA.shotTypes || {};
  const angles = CAMERA.angles || {};
  const movements = CAMERA.movements || {};
  const forbidden = CAMERA.forbidden || {};

  const lines = ['【镜头语法】'];

  if (direction === 'storyboard_to_macro') {
    // 转宏阶段：只需知道景别/视角/轨迹词表与禁忌，不需要详细映射
    lines.push('景别：' + Object.values(shotTypes).map(s => s.chinese).join('/'));
    lines.push('视角：' + Object.values(angles).map(a => a.chinese).join('/'));
    lines.push('轨迹：' + Object.values(movements).map(m => m.chinese).join('/'));
    // 【第184轮·方向D】宏语言镜头 type 全集 + rig 运镜全集
    //   camera.json 的 movements 是「运动描述」（推镜/拉镜/环绕…），
    //   不是宏语言 [镜头] 区块的 type。LLM 转宏时必须知道**合法的 type 名**，
    //   否则会编造 `push_in` 这类不存在的 type（引擎只认 8 个）。
    lines.push('宏镜头type（[镜头]区块只能写这8种）：' + CAMERA_TYPE_KEYS.join('/'));
    lines.push('宏运镜rig（type=rig 时只能写这20种）：' + RIG_MOVES_20.join('/'));
    // ★ 第36轮·工单L2-d：锚点词表 + 8 类语义一句话 + subject 约束。
    //   值域现算，不手抄（与 server.mjs buildAnchorBrief、CLI fieldsText 同源）。
    lines.push('宏锚点anchor（30种，镜头要对准具体部位时写）：' + ANCHOR_GROUPS_KEYS.join('/')
      + '；语义：cut/shot=取景对准，rig=运镜中心，follow=每帧看向；orbit/move 必须同时写 subject=角色；'
      + '只在特写族或明确「对准某部位」时写，wide/medium 不要硬塞。');
    lines.push('宏动作type（[人物]区块只能写这' + ACTION_TYPE_KEYS.length + '种）：' + ACTION_TYPE_KEYS.join('/'));
    // 【第184轮·遗留#1】移动动作必须带 path 坐标
    //   移动类动作（walk/run/fly/leap_fwd/leap_back/slide）必须有 path=x1,y1,z1;x2,y2,z2，
    //   至少两个点（起点;终点）。否则引擎无法执行位移，会被 lint 拦下。
    //   路径要基于角色实际走位推算（如「从远处走来」→ 从远处坐标走到近处坐标），
    //   不要省略 path。
    lines.push('★ 移动动作必须带 path：walk/run/fly/leap_fwd/leap_back/slide 这6种动作，必须写 path=起点x,y,z;终点x,y,z（至少两个点，坐标基于角色实际走位推算，禁止省略）');
  } else {
    // story_to_storyboard：详细版
    lines.push('景别（动作大小决定景别，不是景别决定动作）：');
    for (const [key, s] of Object.entries(shotTypes)) {
      lines.push(`  - ${s.chinese}(${key}): ${s.use}；适配：${s.actionFit}`);
    }
    lines.push('视角：');
    for (const [, a] of Object.entries(angles)) {
      lines.push(`  - ${a.chinese}: ${a.use}`);
    }
    lines.push('轨迹：');
    for (const [, m] of Object.entries(movements)) {
      lines.push(`  - ${m.chinese}: ${m.use}`);
    }
    if (CAMERA.actionToShotMapping) {
      lines.push('动作→景别映射：');
      for (const [k, v] of Object.entries(CAMERA.actionToShotMapping)) {
        lines.push(`  - ${k}: ${v.join('/')}`);
      }
    }
    // ★ 第36轮·工单L2-d：1→2 的镜头 JSON 也要能写锚点（分镜 IR schema 已加 anchor 属性）。
    //   只给特写族/明确对准的镜头写——整身景别写锚点等于没写，还会把镜头推离构图。
    lines.push('锚点anchor（镜头要对准具体部位时写，30种）：' + ANCHOR_GROUPS_KEYS.join('/')
      + '；只在特写族（close_up/extreme_close）或故事明确说「对准/看向某部位」时写，wide/medium 不写。');
  }

  if (forbidden.cameraEffects) {
    lines.push(`禁止镜头特效：${forbidden.cameraEffects.join('/')}`);
  }
  if (forbidden.closeupActions) lines.push(`- ${forbidden.closeupActions}`);
  if (forbidden.keyActionInCloseup) lines.push(`- ${forbidden.keyActionInCloseup}`);

  return lines.join('\n');
}

// ============================================================
// 6.5 buildMechanismSummary()  [SSOT-INJECT 机制摘要]
// ============================================================
/**
 * 注入引擎机制摘要：过渡规则 / intensity视觉阈值 / 混合空间 / 状态名映射 / autoFix契约。
 * 数据来源：SINGLE_SOURCE_OF_TRUTH.md v1.0（characters.js 真实实现）。
 * 目的：让模型理解机械性衔接由引擎与 autoFix 自动处理，专注语义序列，避免手动补缝。
 *
 * [SSOT-INJECT] 机制摘要注入 buildSystemPrompt
 *   | 风险: 视觉阈值均为推断值(混合空间 blendValue=0 临界点)，非 characters.js 显式常量
 *   | 盲点: 无混合空间的16个动作(nod/kick/cast/hit/dodge等)无视觉阈值；动作间直接切换(非idle对)走分类fallback，摘要未列
 *   日期:2026-09-15
 * [M2-M3] 子任务A2/B2/C2/D2 | 原因: 从_extracted_mechanisms/examples.json 注入阈值表/过渡规则/混合空间/分类规则
 *   | 风险: 注入文本变长，机制摘要总token需控制<500；阈值normalRange为halfVisible→maxEffective推断
 *   | 盲点: at_end状态对列表取extracted数据17对，未与characters.js实时同步；分类建议为social/locomotion口径
 *   日期:2026-09-15
 */
export function buildMechanismSummary() {
  const lines = [
    '【引擎机制摘要】（机械性衔接引擎自动处理，勿手动补缝）',
    '▶过渡：全局默认0.22s；循环间(idle↔walk↔run)0.20-0.35s；进一次性动作0.08-0.25s；17对一次性动作→idle(wave/attack/kick/cast/cheer/bow/hit/dodge/nod/shrug等)走at_end，引擎自动对齐旧动作剩余时间，勿手动加缝；姿态(sit/stand)0.40s；combat↔locomotion默认at_end',
    '▶intensity阈值：wave<0.4/cheer<0.3=idle；sit<0.5仍站立；attack<0.5仅戒备。建议范围：social/emotion/pose 0.6-1.0，locomotion/combat 0.8-1.3。关键正常档：wave0.7-1.0、sit0.75-1.0、cheer0.65-1.0、attack0.9-1.3(满幅须≥1.3)。注意：walk/run永远不会完全不可见(6%/30%残留)，别为"看不出来"而加intensity。',
    '▶混合空间(视觉效果)：wave的intensity控挥手幅度(<0.4不挥)、sit控坐下深度(<0.5站着)、cheer控欢呼(<0.3不欢呼)、attack控蓄力(<0.5戒备)；bow/kick幅度固定由顶点决定。walk/run幅度由speed主导。',
    '▶分类决定参数：locomotion(走/跑/idle)支持speed且intensity可达1.5；pose(坐/站)intensity≤1.0；social(挥/点/鞠/点头)intensity≤1.0；emotion(欢呼/伸展)cheer≤1.0；combat(攻击/踢/施法)attack≤1.3。歧义：jump按combat、shrug按social。',
    '▶名→状态(参考)：walk→walking,run→running,sit→sitting,stand→standing,wave→waving,nod→nodding,shake_head→shaking_head,bow→bowing,point→pointing,attack→attacking,kick→kicking,cast→casting,jump→jumping,cheer→cheering；idle/face/stop直用',
    '▶autoFix：输出后系统自动补stop/face/idle、补缺失参数、调时间重叠。你只需保证动作序列与语义正确。',
    // [M3-H] JSON Schema | 注入宏语言输出结构约束（约50token），让LLM知道输出格式的硬约束 | 风险: 与buildActionRules的动作白名单略有重复，但这里是格式层约束而非动作选择 | 盲点: 只约束格式，不强制LLM输出JSON；当前仍输出文本宏语言 | 日期:2026-09-15
    // [P2-SPEED 2026-09-15] speed合法档位由6档→7档{1.2,2,2.5,3,3.5,5,6}，对齐characters.js默认speed=3
    //   | 风险: 老用例脚本若硬校验"六档"字符串需同步；视觉上3.0介于2.5与3.5之间属合理中速
    //   | 盲点: 仅本处注入档位枚举；characters.js默认值由其他Agent维护
    '▶格式硬约束：必须含[场景]+[人物A]+[人物B]块；动作行`时间:动作 参数=值`；时间递增；动作限白名单；intensity≤1.5；speed仅1.2/2.0/2.5/3.0/3.5/5.0/6.0七档。',
  ];
  return lines.join('\n');
}

// ============================================================
// 6.6 buildFewShotLayer(sceneType)  [M2-M3 子任务E2]
// ============================================================
/**
 * 按检测到的场景动态注入2个相关few-shot示例。
 * 每个示例压缩：场景名+关键技巧+macroSnippet（≤8行）。
 * 总增量≤300token。boundary示例仅作为兜底参考注入1条。
 * [M2-M3] 子任务E2 | 原因: 从prompt-kb/fewshot.json按场景抽2例，降低LLM自由发挥偏差
 *   | 风险: macroSnippet含具体时间戳/参数，模型可能机械照抄而非理解；示例参数可能与最新阈值表略差
 *   | 盲点: 每场景≤2例，celebration/explore/narrative各仅1例；boundary不随剧情场景注入
 *   日期:2026-09-15
 */
export function buildFewShotLayer(sceneType) {
  const all = (fewshotData && fewshotData.examples) || [];
  if (!all.length) return '';
  // 主场景示例优先，最多取2条
  let picked = all.filter((e) => e.scene === sceneType).slice(0, 2);
  // 主场景不足2条时，用boundary兜底示例补1条（越界/幻觉防护通用）
  if (picked.length < 2) {
    const extra = all.filter((e) => e.scene === 'boundary' && !picked.includes(e)).slice(0, 2 - picked.length);
    picked = picked.concat(extra);
  }
  if (!picked.length) return '';

  const lines = ['【参考示例（按本场景挑选2例，理解技巧而非照抄时间戳）】'];
  for (const ex of picked) {
    lines.push(`◆ ${ex.scene}·${ex.name}`);
    if (Array.isArray(ex.keyTechniques) && ex.keyTechniques.length) {
      lines.push(`  技巧: ${ex.keyTechniques.join('；')}`);
    }
    // macroSnippet压缩：逐行，每行截断控制行数
    const snip = String(ex.macroSnippet || '').split('\n').slice(0, 8);
    lines.push(`  参考宏:`);
    for (const s of snip) lines.push(`    ${s}`);
  }
  return lines.join('\n');
}

// ============================================================
// 6.7 buildErrorWarningLayer()  [M2-M3 子任务F2]
// ============================================================
/**
 * 注入Top5高频且严重的错误预防规则（按severity+frequency排序）。
 * 每条：错误类型+预防方法。总增量≤150token。
 * [M2-M3] 子任务F2 | 原因: 从prompt-kb/errorcases.json抽Top5高频高危错误，事前预防优于事后autoFix
 *   | 风险: 规则过简可能被模型忽略；与buildCoherenceRules有重叠（时间重叠/缺stop），属"事前提醒"非重复校验
 *   | 盲点: 只列Top5，其余11类错误靠validator checkCommonErrors事后兜底
 *   日期:2026-09-15
 */
export function buildErrorWarningLayer() {
  const all = (errorcasesData && errorcasesData.errors) || [];
  if (!all.length) return '';
  const sevRank = { high: 3, medium: 2, low: 1 };
  const freqRank = { high: 3, medium: 2, low: 1 };
  const top5 = all.slice().sort((a, b) => {
    const sa = (sevRank[a.severity] || 0) * 10 + (freqRank[a.frequency] || 0);
    const sb = (sevRank[b.severity] || 0) * 10 + (freqRank[b.frequency] || 0);
    return sb - sa;
  }).slice(0, 5);

  const lines = ['【高频错误预防（务必规避）】'];
  for (const e of top5) {
    lines.push(`- ${e.errorType}：${e.preventionRule}`);
  }
  return lines.join('\n');
}

// ============================================================
// 7. buildSystemPrompt(direction, sceneType, options)
// ============================================================
/**
 * 组装完整动态 systemPrompt。
 *
 * @param {'story_to_storyboard'|'storyboard_to_macro'} direction
 * @param {string} sceneType
 * @param {{stepIndex?: number}} [options] stepIndex 0-3 用于四步链不同步骤
 * @returns {string}
 */
export function buildSystemPrompt(direction, sceneType, options = {}) {
  const stepIndex = options.stepIndex ?? -1;

  const parts = [];

  // ① 基础角色定义（固定，简短）
  parts.push(
    `你是像素方块世界短片的分镜与动作编译器。任务：把故事/中间结果翻译为下游可渲染格式。` +
    `严格使用下方动作白名单与镜头词表，禁止编造动作名或镜头术语。`
  );

  // ② 场景约束（动态）
  parts.push(buildSceneConstraints(sceneType));

  // ③ 动作规则（动态：只注入场景 allowedActions）
  parts.push(buildActionRules(sceneType));

  // ③.5 引擎机制摘要 [SSOT-INJECT] 过渡/阈值/混合空间/映射/autoFix，约+450token
  // [M4.2-AB] A/B配置开关 | ab-configs.json 的 mechanismSummary=false 时跳过本层 | 风险: 无(默认undefined!=false仍注入) | 盲点: 关闭后few-shot/错误层仍可能引用机制术语 | 日期:2026-09-15
  if (options.abMechanismSummary !== false) parts.push(buildMechanismSummary());

  // ③.6 few-shot示例层 [M2-E2] 按场景注入2例，约+300token
  // [M4.2-AB] A/B配置开关 | ab-configs.json 的 fewShot=false 时跳过本层 | 风险: 无(默认仍注入) | 盲点: 无 | 日期:2026-09-15
  if (options.abFewShot !== false) parts.push(buildFewShotLayer(sceneType));

  // ③.7 高频错误警示层 [M2-F2] Top5预防规则，约+150token
  // [M4.2-AB] A/B配置开关 | ab-configs.json 的 errorWarning=false 时跳过本层 | 风险: 无(默认仍注入) | 盲点: 无 | 日期:2026-09-15
  if (options.abErrorWarning !== false) parts.push(buildErrorWarningLayer());

  // ④ 镜头语法（根据 direction 决定详细程度）
  parts.push(buildCameraGrammar(direction));

  // ⑤ 模板层（告诉 API 按节拍骨架填充）
  // [M4.2-AB] A/B配置开关 | ab-configs.json 的 templateLayer=false 时跳过本层 | 风险: 无(默认仍注入) | 盲点: 关闭后LLM节拍骨架可能发散 | 日期:2026-09-15
  if (options.abTemplateLayer !== false) parts.push(buildTemplateLayer(sceneType));

  // ⑥ 连贯性规则
  parts.push(buildCoherenceRules());

  // ⑦ 输出格式约束（固定）
  const outputFmt = [
    '【输出格式约束】',
    `- 分镜行格式：${CAMERA.outputFormat || '镜头N (起-止s)：景别·视角 | 描述 → 轨迹'}`,
    '- 同一角色同一时间戳只挂一个动作；唯一允许主动作+face(target)',
    '- 互动前先 face 面向对方；双人动作错位 0.2-0.4s，不要同一秒做同一动作',
    '- 描述中若涉及氛围（时间/天气/雾/粒子），必须显式使用中文词（如"黄昏"、"薄雾"、"萤火虫"）',
    '- 镜头数量和顺序必须与【场景模板】的节拍骨架对应，每个节拍至少有1个镜头',
    '- 不要解释、不要寒暄、不要 markdown 代码块包裹，只输出要求格式本身',
  ];
  parts.push(outputFmt.join('\n'));

  // 步骤专属指令（可选，根据 stepIndex）
  if (stepIndex >= 0) {
    parts.push(buildStepInstruction(stepIndex, direction));
  }

  return parts.join('\n\n');
}

/**
 * 四步链的步骤专属指令。
 * stepIndex: 0=情感节拍 1=镜头叙事 2=表演潜台词 3=节奏合成
 */
function buildStepInstruction(stepIndex, direction) {
  const steps = [
    // 0: 情感节拍
    [
      '【本步任务：情感节拍语义分析】',
      '把故事拆解为带功能/电荷/强度/潜台词的情感节拍序列。',
      '一个"节拍"是情感电荷从正翻到负（或反之）的时刻，不是"某件事发生"。',
      '每个节拍标注：function(建立/推进/冲突/转折/释放/收束)、valence(+/-)、intensity(0~1)、subtext(一句话潜台词)。',
      '输出严格 JSON 数组：[{"beat":1,"function":"建立","valence":"+","intensity":0.3,"subtext":"..."}]',
    ].join('\n'),
    // 1: 镜头叙事
    [
      '【本步任务：镜头叙事语义规划】',
      '基于情感节拍序列，规划每个节拍对应的镜头。镜头本身就在叙事，不是轮换景别。',
      '每个镜头标注：shot(编号)、shotType(景别)、angle(俯仰角)、motion(镜头运动)、duration(秒)、intent(情感功能一句话)。',
      '输出严格 JSON 数组。不要输出 JSON 以外的任何文字。',
    ].join('\n'),
    // 2: 表演潜台词
    [
      '【本步任务：表演潜台词与动作编排】',
      '基于情感节拍与镜头规划，为每个角色标注表演动作。',
      '角色动作是"有动机的表演"，严格使用上方动作白名单。',
      '回合制：A行动→B反应，双人动作错位0.2-0.4s。',
      '输出严格 JSON：{"charA":[{"time":0,"action":"walk","intensity":1.0,"speed":2,"subtext":"..."}],"charB":[...]}',
    ].join('\n'),
    // 3: 节奏合成
    [
      '【本步任务：节奏规划与分镜合成】',
      '基于以上情感节拍、镜头规划、表演动作，产出最终分镜脚本。',
      '节奏的张弛来自对比：预备→动作→停顿。情感高潮前留呼吸停顿。',
      '按场景模板的镜头骨架编排，动作大小决定景别。',
      '输出严格按以下格式，每行一个镜头，禁止任何额外文字或 JSON 标记：',
      '镜头N (起始-结束s)：景别·视角 | 描述内容 → 轨迹',
    ].join('\n'),
  ];
  return steps[stepIndex] || '';
}

// ============================================================
// 8. getSceneInfo(sceneType)
// ============================================================
/**
 * 返回场景完整信息对象（allowedActions, forbiddenActions, rhythm 等）。
 * @param {string} sceneType
 * @returns {object}
 */
export function getSceneInfo(sceneType) {
  const scene = SCENES[sceneType] || SCENES.narrative;
  // 返回一份浅拷贝，避免外部修改污染知识库
  return { ...scene };
}
