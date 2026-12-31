/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/01-故事转分镜-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/story_to_storyboard.js — 故事→分镜（本地确定性算法）
 * 桥接现有 translationEngine.convert（translation-engine.js v2 多步推理）。
 *
 * ★ 第214轮·补 ok/errors 门禁：原实现只返回 {output, reasoning}，不设 ok 字段，
 *   registry 的 `ok !== false` 会把 undefined 判成 true ⇒ 空产物被当成成功、静默写空窗口。
 *   纪律：不允许静默失败。
 *
 * ★ 第P0轮（本轮）· 补调度(relation)/器械(support) 字段产出：
 *   原桥接直接返回 translationEngine 的产物，而 _storyToStoryboardCinematic
 *   （translation-agent.js:1064）的渲染模板（:1192）只产出「景别·视角 | 距离N | 描述 → 轨迹」，
 *   **完全不写器械词/调度词** ⇒ 下游 parseShotLine（:1660-1662）的 matchSupportFromText /
 *   matchRelationFromText 在 desc 段永远落空 ⇒ 宏的 support=/relation= 永远为空。
 *
 *   修法（只做加法，不改 translation-agent.js 渲染模板本身）：
 *   对引擎产出的分镜文本做**确定性后处理**——根据故事原文的情绪基调关键词，
 *   在每个镜头行的 desc 段（第二个 | 之后、→ 之前）注入一对「器械词·调度词」中文短语。
 *   注入的词全部取自 cinematic-grammar.js 冻结表的 label 中文（SUPPORT_LEXICON /
 *   RELATION_LEXICON 可直接正则命中），不发明新键。
 *
 *   下游契约验证：parseShotLine 的 dimSrc = inlineView + angleStr + distanceStr + desc
 *   （:1659），**明确排除 trajectory 段** ⇒ 注入到 desc 段的词会被正确识别为
 *   support=/relation=，不会与轨迹段的「跟移/推近」等 rig 词混淆。
 */
import { translationEngine } from '../../translation-engine.js?v=202612292140';
import {
  CAMERA_SUPPORT, SUBJECT_RELATION,
  matchSupportFromText, matchRelationFromText,
  ACTION_LEXICON,
} from '../../cinematic-grammar.js?v=202612292140';
import { getActionMeta } from '../../node-registry.js?v=202612292140';
import { annotateStoryboardWithNids } from './_nid-group.mjs?v=202612292140';
import { annotateLocalLooks } from './_cast-wardrobe.mjs?v=202612292140';

/**
 * ★ 第87轮·攻守分档数据源（现算，不写死名单）。
 * registry 里 stance=attack/defense 的动作 id × cinematic-grammar ACTION_LEXICON
 * 的中文 pattern。两张表都是冻结权威表。本文件只做查表与计数。
 * 动作扩编后两张表更新，本文件无需再改。
 */
const _stancePatterns = { attack: [], defense: [] };
for (const entry of ACTION_LEXICON) {
  const meta = getActionMeta(entry.anchor);
  if (meta && meta.stance === 'attack') _stancePatterns.attack.push(entry.pattern);
  if (meta && meta.stance === 'defense') _stancePatterns.defense.push(entry.pattern);
}

function _countHits(text, patterns) {
  let n = 0;
  for (const re of patterns) {
    if (re.test(text)) n += 1;
  }
  return n;
}

/** 攻守倾向：攻命中多于守 → 'attack'；守多于攻 → 'defense'；其余 → null（无明确倾向）。 */
function _detectStanceLean(text) {
  const atk = _countHits(text, _stancePatterns.attack);
  const def = _countHits(text, _stancePatterns.defense);
  if (atk > def) return 'attack';
  if (def > atk) return 'defense';
  return null;
}

/**
 * 情绪基调 → (器械中文词, 调度中文词) 映射。
 *
 * 设计依据（不发明新键，全部取自冻结表 label）：
 *   · 战斗/冲突/追逐 → 手持(handheld) + 跟随(follows)
 *     —— 高频抖动增强临场感，相机跟在主体身后（战斗纪实感）
 *   · 战斗·攻势（攻词命中多于守词）→ 手持 + 跟随
 *     —— 进攻方主导，跟拍进攻主体
 *   · 战斗·守势（守词命中多于攻词）→ 固定机位(locked_off) + 旁观(observes)
 *     —— 锁死零抖动稳住画面，客观旁观守方应对（守势重「看清应对动作」）
 *   · 登场/到达/出现/发现 → 无人机(drone) + 发现(discovers)
 *     —— 高空由远及近揭示主体（登场的经典拍法）
 *   · 庆祝/欢呼/胜利/高潮 → 手持 + 跟随
 *     —— 高潮用手持增强能量（与紧张同源，情绪烈度高）
 *   · 探索/寻找/漫步 → 稳定器(gimbal) + 跟随
 *     —— 超平滑跟随，长镜头跟拍（探索的沉浸感）
 *
 * ★ 第87轮·两处行为变更：
 *   1. 攻守分档：战斗基调内用 stance pattern 计数细分攻/守，词源现算（见上方数据源）。
 *   2. 无基调命中时返回 null，不再内部回落默认档。
 *      回落顺序由调用方决定：镜头行级 → 故事级 → 默认档。
 *      分层回落是显式设计并记录在 reasoning；不是静默兜底。
 *
 * 关键词识别只做「出现即命中」的粗筛（不做 NLP），命中优先级按上面顺序。
 * @param {string} text 参与判定的文本
 * @returns {{supportCn:string, relationCn:string, tier:string}|null} 基调档；无命中返回 null
 */
function _detectCinematicVocab(text) {
  const t = String(text || '');
  if (!t) return null;
  // ★ 第87轮反思修正：攻守倾向判定提到基调门之前。
  //   原实现 stance 计数被关在战斗基调门（/战|斗|攻击…/）内 ⇒
  //   「他拔剑格挡防御」这类只含守词的文本不进门、漏落守势档。
  //   攻/守 pattern 词（垫步刺/横斩/格挡/滚地…）是战斗语境专用词，
  //   命中即战斗语境，可独立成档（词源仍是冻结表，非发明）。
  //   已知毛边：pattern 按词典条目计数，泛词（如 /格挡/）会让多动作
  //   同时命中同一短语，一侧计数可能膨胀；方向性正确，登记为边界。
  const leanFirst = _detectStanceLean(t);
  if (leanFirst === 'defense') {
    return { supportCn: CAMERA_SUPPORT.locked_off.label, relationCn: SUBJECT_RELATION.observes.label, tier: '战斗·守势' };
  }
  if (leanFirst === 'attack') {
    return { supportCn: CAMERA_SUPPORT.handheld.label, relationCn: SUBJECT_RELATION.follows.label, tier: '战斗·攻势' };
  }
  // 顺序即优先级：先命中的情绪决定拍法
  // ★ 第39轮：裸「战」加负向断言 `(?![场区线况])`。
  //   根因——「远方援军到达战场」里的「战场」是**地点名词**不是战斗语境，
  //   却被裸「战」抢先判成「战斗」档（手持+跟随），把本该的「登场」档
  //   （无人机+发现，本函数上一条注释明确登记过）整条挤掉。
  //   第39轮之前看不出来：那时该句的 desc 是模板 phase 名（「走近站位」），命中「走近」走登场档；
  //   desc 换成故事原句后毛边才暴露（判据 `P-story-vocab-check` A4 红）。
  //   只排地点名词，不动「战斗/大战/战士/对战」这类真语境词。
  if (/战(?![场区线况])|斗|攻击|冲突|紧张|追逐|开打|肉搏|对抗/.test(t)) {
    return { supportCn: CAMERA_SUPPORT.handheld.label, relationCn: SUBJECT_RELATION.follows.label, tier: '战斗' };
  }
  if (/登场|到达|出现|走近|发现|现身|闯入/.test(t)) {
    return { supportCn: CAMERA_SUPPORT.drone.label, relationCn: SUBJECT_RELATION.discovers.label, tier: '登场' };
  }
  if (/欢呼|庆祝|胜利|高潮|爆发|猛攻/.test(t)) {
    return { supportCn: CAMERA_SUPPORT.handheld.label, relationCn: SUBJECT_RELATION.follows.label, tier: '庆祝' };
  }
  if (/探索|寻找|漫步|漫游|搜寻/.test(t)) {
    return { supportCn: CAMERA_SUPPORT.gimbal.label, relationCn: SUBJECT_RELATION.follows.label, tier: '探索' };
  }
  return null;
}

/**
 * 对一条「镜头N (start-end s)：景别·视角 | 距离N | 描述 → 轨迹」行注入器械/调度词。
 *
 * 注入位置：desc 段（第二个 | 之后、→ 之前）。
 * 去重原则：用 matchSupportFromText / matchRelationFromText 探测 desc 段，
 *   若已有对应词则跳过该维度（不硬塞、不重复）。
 *
 * @param {string} line 原始镜头行
 * @param {{supportCn:string, relationCn:string}} vocab 要注入的中文词
 * @returns {string} 注入后的镜头行（若行格式不匹配则原样返回）
 */
function _injectIntoShotLine(line, vocab) {
  // 只处理「镜头N (…s)：…」行；非镜头行原样返回
  if (!/^\s*镜头\s*\d+\s*[（(]/.test(line)) return line;

  // 切出「→」之前的主体和之后的轨迹
  const arrowIdx = line.indexOf('→');
  const head = arrowIdx >= 0 ? line.slice(0, arrowIdx) : line;
  const tail = arrowIdx >= 0 ? line.slice(arrowIdx) : '';

  // 在 head 里找第二个 |（desc 段起点）
  // 行结构：镜头N (…s)：景别·视角 | 距离N | desc
  const pipeIndices = [];
  for (let i = 0; i < head.length; i++) {
    if (head[i] === '|') pipeIndices.push(i);
  }
  // 必须至少有 2 个 | 才算标准格式（景别段 | 距离段 | desc段）
  if (pipeIndices.length < 2) return line;

  const descStart = pipeIndices[1] + 1;
  const descRaw = head.slice(descStart).trim();

  // 去重探测：desc 段已有器械词 / 调度词则跳过对应维度
  const alreadySupport = !!matchSupportFromText(descRaw);
  const alreadyRelation = !!matchRelationFromText(descRaw);
  const toAdd = [];
  if (!alreadySupport) toAdd.push(vocab.supportCn);
  if (!alreadyRelation) toAdd.push(vocab.relationCn);
  if (toAdd.length === 0) return line;

  // 拼接：desc 原文 + （器械·调度）
  // 用「（…·…）」格式，中间的「·」与景别·视角的分隔符一致，阅读上不突兀
  const injection = `（${toAdd.join('·')}）`;
  const newDesc = descRaw + injection;

  // 重组行
  const headNew = head.slice(0, descStart) + ' ' + newDesc;
  return headNew + (tail ? ' ' + tail : '');
}

/**
 * 对整段分镜文本批量注入器械/调度词。
 * 导出供 story_to_macro.js 复用（第一段产出的中间分镜也需要同样注入）。
 *
 * ★ 第87轮·判定粒度变更：逐镜头行先判基调，无命中回落故事级基调，
 *   故事级也无命中才用默认档（固定机位+守候）。三层层级显式记录进 trace。
 *
 * @param {string} storyboardText 分镜文本
 * @param {string} storyInput 原始故事输入（故事级基调判定用）
 * @param {{trace?:Array, warnings?:Array}} [sink] 可选收集器。
 *   sink.trace 收 {line, tier}（每个被注入的镜头行）；sink.warnings 收格式异常行。
 *   不传则行为与旧版一致（只返回注入后文本）。
 * @returns {string} 注入后的分镜文本
 */
export function injectCinematicVocab(storyboardText, storyInput, sink) {
  if (!storyboardText || !String(storyboardText).trim()) return storyboardText;
  const storyVocab = _detectCinematicVocab(storyInput)
    || { supportCn: CAMERA_SUPPORT.locked_off.label, relationCn: SUBJECT_RELATION.holds.label, tier: '默认' };
  const lines = String(storyboardText).split('\n');
  const trace = sink && Array.isArray(sink.trace) ? sink.trace : null;
  const out = [];
  for (const l of lines) {
    // 非镜头行不判定基调，原样保留
    if (!/^\s*镜头\s*\d+\s*[（(]/.test(l)) { out.push(l); continue; }
    let lineVocab = _detectCinematicVocab(l) || storyVocab;
    // ★ 第87轮判据驱动修正：武器词（垫步刺/横斩/格挡…）只存在于故事原文，
    //   translationEngine 渲染的镜头行 desc 是抽象动作标签（攻击/闪避），
    //   行级 stance 检测探不到攻守倾向。故：行级落泛化「战斗」档而故事级
    //   有攻守倾向时，用故事级细分收窄。非战斗档（登场/庆祝/探索）不收窄。
    if (lineVocab.tier === '战斗'
      && (storyVocab.tier === '战斗·攻势' || storyVocab.tier === '战斗·守势')) {
      lineVocab = storyVocab;
    }
    const after = _injectIntoShotLine(l, lineVocab);
    if (trace && after !== l) trace.push({ line: l.slice(0, 24), tier: lineVocab.tier });
    out.push(after);
  }
  return out.join('\n');
}

/**
 * ★ 第87轮新增·输出自检：逐镜头行回验注入结果。
 * 下游 parseShotLine 靠 matchSupportFromText/matchRelationFromText 从 desc 段
 * 取 support=/relation=。本检查在写窗口前模拟同一取数路径：
 *   · 结构守卫：镜头行头、三段结构（| 不少于2个）、「→」段完整
 *   · 词表守卫：desc 段必须能命中器械词与调度词
 * 未命中不报错（历史行可能本来就非标准格式），逐条记 warnings 交给调用方。
 * @param {string} text 注入后的分镜全文
 * @returns {{shotLines:number, supportOk:number, relationOk:number, warnings:string[]}}
 */
function _selfCheckStoryboard(text) {
  const lines = String(text).split('\n');
  let shotLines = 0, supportOk = 0, relationOk = 0;
  const warnings = [];
  for (const l of lines) {
    if (!/^\s*镜头\s*\d+\s*[（(]/.test(l)) continue;
    shotLines += 1;
    const arrowIdx = l.indexOf('→');
    const head = arrowIdx >= 0 ? l.slice(0, arrowIdx) : l;
    const segs = head.split('|');
    if (segs.length < 3 || arrowIdx < 0) {
      warnings.push(`镜头行缺标准三段结构或轨迹段：${l.slice(0, 30)}`);
      continue;
    }
    const desc = segs[2].trim();
    if (matchSupportFromText(desc)) supportOk += 1;
    else warnings.push(`desc 段未命中器械词：${l.slice(0, 30)}`);
    if (matchRelationFromText(desc)) relationOk += 1;
    else warnings.push(`desc 段未命中调度词：${l.slice(0, 30)}`);
  }
  return { shotLines, supportOk, relationOk, warnings };
}

export function story_to_storyboard(input) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：故事描述不能为空'], reasoning: {} };
  }
  const result = translationEngine.convert('story', 'storyboard', input);
  let out = result.output || '';
  if (!out.trim()) {
    return {
      output: '', ok: false,
      errors: ['[local] 本地规则引擎未产出分镜（story→storyboard 结果为空）'],
      reasoning: result.reasoning,
    };
  }
  // ★ 第P0轮：确定性后处理，注入器械/调度词（注入后下游 parseShotLine 才能命中 support=/relation=）
  // ★ 第87轮：逐行判定基调（行级→故事级→默认档三级回落）；注入轨迹记进 reasoning.vocab
  const vocabSink = { trace: [], warnings: [] };
  out = injectCinematicVocab(out, input, vocabSink);
  // ★ 组C：给每个镜头行追加 nid 标注（n001/n002…，放在轨迹段尾部，不破坏 parseShotLine）
  out = annotateStoryboardWithNids(out);
  // 第111轮 W5d：把故事中可确定的性别/年龄/职业写成注释头，供 2→3 衣橱适配层继承。
  out = annotateLocalLooks(out, input);
  // ★ 第87轮：输出自检——模拟下游取数路径回验，未命中行记 warnings，不静默
  const selfCheck = _selfCheckStoryboard(out);
  return {
    output: out, ok: true, errors: [],
    reasoning: {
      ...result.reasoning,
      vocab: vocabSink.trace,
      selfCheck,
    },
  };
}
