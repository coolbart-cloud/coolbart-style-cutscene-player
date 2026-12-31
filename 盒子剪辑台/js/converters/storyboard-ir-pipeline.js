/**
 * storyboard-ir-pipeline.js — 「故事 → 分镜」多节点管线（第210轮·主线一升级）
 * ============================================================
 * 存在理由（GitHub 共识印证 + 本轮实读审计）：
 *   原实现 = 单次 LLM 直接产五区块结构化分镜。问题：「情感节拍分析」和
 *   「镜头规划」被压在同一次生成里，镜头缺情绪动机（RainLib/Tesseract 共识是分层的）。
 *
 * 本模块 = 共识结构的纯代码实现（零 IO、可单测，llmInvoke 注入依赖）：
 *   节点1 parse_story      故事文本 → 结构化要素（角色/场景线索）【LLM#1 前半】
 *   节点2 beat_analysis    ★情感节拍分析 → beats[]（叙事时刻 + 情感价值）
 *   节点3 shot_planning    ★镜头规划 → shots[]/actions[]/subtitles[]（**输入含 beats**）
 *   节点4 visual_contract  视觉契约（跨镜头统一）
 *   节点5 motion_annotate  运镜标注：rig 缺口**显式化**（确定性；第227轮落地，见 motionAnnotate）
 *   节点5b build_ir         归一化 + conformance 硬门禁（确定性）
 *   节点6 render_storyboard IR → 五区块结构化分镜（确定性）
 *   节点7 continuity_check 连续性校验（确定性：镜头时序/动作归属/节拍覆盖）
 *   节点8 repair_loop      校验错误回注 LLM 定向 patch
 *
 * ★ 第218轮说明（消歧）：节点1 parse_story 与节点4 visual_contract **折叠**进 LLM#1/#2 的
 *   单次调用（beat prompt 已含场景/角色/视觉契约），因此 trace 里**不单独 push** 这两个名字——
 *   实际 trace 为 beat_analysis → shot_planning → build_ir → render_storyboard → continuity_check
 *   （+ repair_loop#N）。这不是遗漏，是设计折叠。
 *
 * ★ 第227轮：节点5 motion_annotate **已落地**（原为全项目 0 命中的空位）。
 *   它只做「rig 缺口显式化」（rig 型镜头缺 rig / 移动主体无机位），**不猜 rig**：
 *   按情绪臆测 rig 无既有声明规则可依据；把静态镜头提升为 follow/orbit/move 会改变
 *   坐标系语义（CAMERA_TYPES_8 中三类均为 coord:'absolute'）而 IR 里没有绝对坐标数据。
 *
 * ★ 关键顺序：beat_analysis 必须先于 shot_planning（RainLib Beat Breakdown → Beat Board
 *   的因果顺序：先有情绪结构，才有镜头选择）。shot_planning 的 prompt 里带入 beats，
 *   镜头因此有情绪动机，而不是自由堆砌。
 */

import {
  normalizeStoryboardIR, validateStoryboardIR, irToStoryboardText, autoRepairTimeline,
  SB_IR_HARD_RULES, SB_IR_ENUMS,
} from './storyboard-ir.js?v=202612292140';
import { isMovementAction, CAMERA_TYPES_8, isRigMove } from '../node-registry.js?v=202612292140';
import { serializeLooks } from '../cast-looks.mjs?v=202612292140';
import { DEFENSE_MOVABLE_TYPES, DEFENSE_FIXED_TYPES } from '../defense-mobility.mjs?v=202612292140';
// ★ 第94轮 W2-A：时间预算账本（确定性，从 time-cost.js 单一真源派生，只进 prompt 不进 IR）。
import { speechSeconds, spokenCharCount, ACTION_COST_TABLE } from '../time-cost.js?v=202612292140';
// ★ 第96轮 W3：覆盖切片（共享件唯一真源；对照表文本与本地预设逐字同源，禁手抄第二份）。
import { planActionCoverage, coveragePromptTable, isSliceable as coverageSliceable } from '../action-coverage.js?v=202612292140';
import { matchActionFromText } from '../cinematic-grammar.js?v=202612292140';
import { ROLE_KEYWORDS } from '../skin-resolver.mjs?v=202612292140';
// ★ 第84轮 E3 · W84-1/W84-2：跨镜状态快照 + 主体覆盖对账 + 过肩配对（只读报项，不回写 IR）。
import { auditStoryboardIr } from './state-coverage-audit.mjs?v=202612292140';
import { SHOT_ARC_GUIDANCE, validateShotScaleArc } from './shot-arc-policy.mjs?v=202612292140';
// ★ 第84轮 E4 · W84-3 跨段上下文 / W84-4 决策追溯与节奏回检 / W84-5 非语法缺陷反馈组装。
import {
  CONTEXT_WINDOW_SHOTS, CONTEXT_OVERLAP_SHOTS,
  segmentStory, summarizeSegmentStates, buildSummaryPromptBlock,
  storyboardActionsForSummary,
  auditRhythmStoryboard, rhythmIntervalFromRules,
  buildRepairFeedback,
} from './trace-feedback-audit.mjs?v=202612292140';

/** 从 LLM 响应提取 JSON（容错：去 markdown 围栏、截取首尾花括号） */
export function parseLlmJson(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```[a-z]*\n?/im, '').replace(/\n?```$/im, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
}

// ★ 第97轮 W4：空响应 / 截断的诚实诊断——LLM 返回 0 字符（含纯空白）是独立错误模态
//   （第96轮实测：deepseek-flash 在 33.8k prompt 下 finish_reason=length、8192 tokens 全耗在
//   reasoning、content=''），旧实现与「格式坏」共用一句「未返回可解析 JSON」，观测误导。
//   与 W5（macro-ir-pipeline）文案逐字同源；trim 后判定，纯空白也视作空。
const _rawDiag = (raw) => {
  const s = String(raw ?? '');
  return { len: s.trim().length, empty: s.trim().length === 0 };
};

const ENUM_BLOCK = [
  '【可用枚举】',
  `SCENE_TYPES = ${JSON.stringify(SB_IR_ENUMS.sceneTypes)}`,
  `CAMERA_TYPES = ${JSON.stringify(SB_IR_ENUMS.cameraTypes)}`,
  `ACTION_TYPES = ${JSON.stringify(SB_IR_ENUMS.actionTypes)}`,
  `SHOT_TYPES = ${JSON.stringify(SB_IR_ENUMS.shotTypes)}`,
  `RIG_MOVES = ${JSON.stringify(SB_IR_ENUMS.rigMoves)}`,
  `LENS = ${JSON.stringify(SB_IR_ENUMS.lens)}`,
  `SUPPORT = ${JSON.stringify(SB_IR_ENUMS.support)}`,
  `RELATION = ${JSON.stringify(SB_IR_ENUMS.relation)}`,
  `VIEW = ${JSON.stringify(SB_IR_ENUMS.view)}`,
  `MOVEMENT_ACTIONS = ${JSON.stringify(SB_IR_ENUMS.movementActions)}（必须给 path）`,
  '【景别中文别名表（中英双向）】',
  JSON.stringify(SB_IR_ENUMS.shotAlias),
].join('\n');

/**
 * ★ 第94轮 W2-A：时间预算账本（纯函数，确定性，零 LLM）。
 *
 * 存在理由：API 1→2 的时长由 LLM 在开放提问里自填——代码不能替它排镜头，但可以把
 * 「这句台词要几秒、这个动作自然成本几秒」作为**参考材料**给 LLM。账本只调
 * time-cost.js 的 speechSeconds/spokenCharCount/ACTION_COST_TABLE，不写第二份时长表。
 *
 * 台词抽取口径：与 cinematic-analyzer._extractSubtitles 同型的引号区间（“”「」『』），
 * 逐条独立计秒（每条各自 +1s 起收，不合并成一条算）。
 *
 * 注入策略：**无台词时整段不注入**（返回空串）——无台词样例的两级 prompt 与改前
 * 逐字节相同（判据锚点）。动作成本对照表随台词段一起注入（动作时长只在有台词需要
 * 排布时才有排布意义；无台词故事的 prompt 保持零扰动）。
 *
 * @param {string} story 故事原文
 * @returns {string} 账本文本（空串 = 不注入）
 */
const _QUOTE_SPAN_RE = /[“”「」『』"][^“”「」『』"]*[“”「」『』"]/g;

/**
 * ★ 第96轮 W3-A/W3-C 共用：扫描故事里的显式「持续N秒」并关联动作类型。
 * 关联口径：取该匹配前后各 16 字的上下文（剥引号台词），经 matchActionFromText
 * 回指动作；命中且可切片（coverageSliceable）才登记。返回 [{type, N}]（按出现序去重）。
 */
function _scanExplicitDurations(text) {
  const src = String(text || '');
  const out = [];
  const seen = new Set();
  const re = /持续\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const ctx = src.slice(Math.max(0, m.index - 16), m.index + m[0].length + 16)
      .replace(/[“”「」『』"][^“”「」『』"]*[“”「」『』"]/g, '');
    const hit = matchActionFromText(ctx);
    const type = hit && hit.anchor;
    if (!type || !coverageSliceable(type)) continue;
    const key = `${type}:${m[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, N: parseFloat(m[1]) });
  }
  return out;
}

/** ★ 第96轮 W3-A：覆盖建议段（仅显式「持续N秒」时出现；无匹配返回 []，账本零扰动）。 */
function _coverageAdviceLines(text) {
  const found = _scanExplicitDurations(text);
  if (found.length === 0) return [];
  const lines = ['覆盖建议（检测到显式时长；与 js/action-coverage.js 对照表同源）：'];
  const seen = new Set();
  for (const { type, N } of found) {
    const key = `${type}:${N}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cov = planActionCoverage(type, N);
    if (cov.k >= 2) {
      const durs = cov.slices.map(s => s.dur).join('+');
      const shots = cov.slices.map(s => s.shot).join('→');
      lines.push(`  「持续${N}秒」→ ${type} k=${cov.k}（${durs}s，Σ=${cov.total}s；景别 ${shots}；每片一镜、动作落本镜窗、对手反应只留末片）`);
    } else {
      lines.push(`  「持续${N}秒」→ ${type} k=1（D<2×每片下限，照普通拍法，dur 照抄 ${N}s）`);
    }
  }
  return lines;
}

export function buildTimeBudgetSheet(story) {
  const text = String(story || '');
  const spans = text.match(_QUOTE_SPAN_RE) || [];
  const lines = [];
  let total = 0;
  let idx = 0;
  for (const raw of spans) {
    const inner = raw.slice(1, -1);                    // 剥引号，只留台词内容
    const chars = spokenCharCount(inner);
    if (chars <= 0) continue;
    const sec = speechSeconds(inner);
    total += sec;
    lines.push(`  台词${idx}：可念 ${chars} 字 → 需 ${sec}s${sec > 8 ? '（>8s：单镜装不下，需拆 ≥2 镜 / ≥2 条字幕）' : ''}`);
    idx++;
  }
  // ★ 第96轮 W3-A：覆盖建议段（仅显式「持续N秒」时出现）。三态零回归锚：
  //   无台词且无显式时长 ⇒ ''（原样）；有台词无显式时长 ⇒ 追加段不出现（原样）；
  //   有显式时长 ⇒ 账本尾部出现「覆盖建议」（新能力：无台词故事从此也有账本可用）。
  const covLines = _coverageAdviceLines(text);
  if (lines.length === 0 && covLines.length === 0) return '';
  const costPairs = Object.entries(ACTION_COST_TABLE)
    .filter(([, v]) => typeof v === 'number')
    .map(([k, v]) => `${k} ${Math.round(v * 100) / 100}s`);
  return [
    '【时间预算参考（由 time-cost.js 确定性派生；镜头可自由安排，但成片须自洽）】',
    ...((lines.length > 0) ? [
      '台词清单（按出现顺序）：',
      ...lines,
      `台词合计：${total}s`,
    ] : []),
    `动作自然成本：${costPairs.join(' / ')}；walk/run=路径长÷速度（移动类，允许跨切点）`,
    ...(covLines.length > 0 ? ['', ...covLines] : []),
  ].join('\n');
}

const ROLE_PROMPT_VALUES = ROLE_KEYWORDS.map(([style, words]) => `${style}(${words.filter((w) => /[\u4e00-\u9fa5]/.test(w)).slice(0, 3).join('/')})`).join('、');

/**
 * 节点1+2：故事 → 场景/角色/情感节拍
 * @param {string} story 故事描述
 * @param {string} [systemBackground=''] 额外背景知识
 * @param {string} [summaryBlock=''] 前段摘要块（W84-3）；空串时不追加任何字符（零回归）
 * @param {string} [budgetSheet=''] 时间预算账本（W2-A）；空串时不追加任何字符（零回归）
 */
export function buildBeatPrompt(story, systemBackground = '', summaryBlock = '', budgetSheet = '') {
  return [
    '你是「故事 → 情感节拍」分析器（导演思维第一阶段）。',
    '读用户给的故事描述，产出**场景、角色、情感节拍**三部分 JSON。',
    '**不要**规划镜头——镜头是下一阶段基于节拍做的。',
    '禁止输出解释文字，只输出一个 JSON 对象：',
    '',
    '{',
    '  "scene": { "type": <SCENE_TYPES 之一>, "mood": "情绪基调", "time": "时间/光线", "lighting": "灯光" },',
    '  "characters": [ { "name": "角色名或称谓", "pos": [x,y,z], "skin": "仅原文明确指定皮肤/点名 id 时填写，否则省略", "looks": { "gender": "m|f|unknown", "age": "young|adult|elder|unknown", "role": "封闭职业键或 unknown", "evidence": "原文短证据" }, "appearance": "外形自由描述" } ],',
    '  "beats": [ { "at": 秒, "emotion": "情感价值", "intensity": 0~1, "note": "叙事说明" } ],',
    '  "visualContract": { "palette": "色调", "lighting": "灯光", "atmosphere": "氛围", "props": ["道具"] }',
    '}',
    '',
    '【硬规则】',
    ...SB_IR_HARD_RULES.slice(0, 3).map((r, i) => `${i + 1}. ${r}`),
    // WP31：SB_IR_HARD_RULES[3] 含「beats 至少 1 个；shots 至少 1 个」，直接 slice(0,4) 会让
    // 节拍阶段误以为要产 shots（违背「不要规划镜头」）；只把 beats 侧约束明确注入。
    '4. beats 至少 1 个情感节拍（每个节拍含非负 at 与 emotion）；shots 由下一阶段规划，本阶段禁止输出 shots',
    '',
    ENUM_BLOCK,
    '',
    '【角色外观标签 · W5c】',
    `role 只能取：${ROLE_PROMPT_VALUES}；不确定填 unknown，禁止自造英文职业 id。`,
    'gender/age 不确定时填 unknown；不得因职业刻板印象强行指定性别或年龄。',
    '最多输出 3 个有动作或台词的人物，按戏份/首次登场排序；群体名词不要拆成多个角色。',
    '只有原文明确出现皮肤名、角色点名 id（如 jules/vincent）或 skin=xxx 时才填 skin；不要猜 200 个皮肤编号。',
    systemBackground ? `\n${systemBackground}` : '',
    summaryBlock ? summaryBlock : '',
    // ★ 第94轮 W2-A：账本只加参考段；节拍 at 仍由 LLM 自定（不改开放生成权）。
    ...(budgetSheet ? [
      budgetSheet,
      '节拍 at 由你定；但请让每个节拍的时间跨度足以容纳它覆盖的台词秒数与动作成本之和，不要先等分时长再硬塞。',
      '',
    ] : []),
    `【故事】\n${story}`,
  ].join('\n');
}

/** 节点3：故事 + 情感节拍 → 镜头规划/动作/字幕
 *  ★ 第94轮 W2-A/W2-B：budgetSheet=时间预算账本（空串不注入，零回归）；规则 13 扩写到 6 条。 */
export function buildShotPrompt(story, beats, systemBackground = '', budgetSheet = '', charSheet = '') {
  const beatLines = (beats || []).map((b, i) =>
    `节拍${i}: ${b.at}s 起「${b.emotion}」${b.intensity != null ? `强度${b.intensity}` : ''}${b.note ? ' · ' + b.note : ''}`).join('\n');
  return [
    '你是「情感节拍 → 镜头规划」生成器（导演思维第二阶段）。',
    '下面已给出**情感节拍**（第一阶段产物）。你的任务：为每个节拍规划镜头、动作、字幕。',
    '**每个镜头必须挂到某个节拍**（beatIndex），让镜头选择有情绪动机——',
    '例如「紧张」节拍适合 close_up/手持感，「释然」节拍适合 wide/拉远。',
    '禁止输出解释文字，只输出一个 JSON 对象：',
    '',
    '{',
    '  "shots": [ { "at": 秒, "beatIndex": 节拍下标, "cameraType": <CAMERA_TYPES>, "shotType": <SHOT_TYPES 或中文别名>, "subject": "A", "rig": <RIG_MOVES>, "dur": 秒, "relation": <RELATION>, "lens": <LENS>, "view": <VIEW>, "support": <SUPPORT>, "distance": 格数(正数，仅故事显式给距离才填), "azimuth": 弧度(水平方位角，仅故事显式给方位才填), "elevation": 弧度(俯仰角，仅故事显式给角度才填), "azEnd": 弧度(终点方位，仅 move/首尾机位渐变且故事给终点位置才填), "distEnd": 格数(终点距离，正数), "elevEnd": 弧度(终点俯仰), "anchor": 起始注视锚点id, "anchorEnd": 同一静态镜头内注视迁移终点锚点id(仅明确镜内从一处移到另一处才填), "note": "导演意图" } ],',
    '  "actions": [ { "charIndex": 0, "at": 秒, "actionType": <ACTION_TYPES>, "dur": 秒(=动作时长，故事显式给持续时长才填), "actionDuration": 秒(别名，等价dur), "target": "B", "path": [[x,y,z],...], "speed": 3, "intensity": 0~2(=动作幅度系数，1=标准幅度，>1=夸张放大，1.8=热情挥手级，0.8=用力地，0.5=轻柔，明显强弱才给，否则省略), "actionIntensity": 0~2(别名，等价intensity), "note": "表演说明" } ],',
    '  "subtitles": [ { "at": 秒, "speaker": "A", "text": "台词", "dur": 秒 } ]',
    '}',
    '',
    '【硬规则】',
    ...SB_IR_HARD_RULES.slice(3).map((r, i) => `${i + 4}. ${r}`),
    // ★ 第248轮·数值保留（根因修复）：故事显式给出的距离/方位/俯仰数值必须作为
    //   distance/azimuth/elevation 数值字段保留，禁止折叠成 view/high 等定性词后丢掉数字。
    '8. 数值保留：故事原文显式给出的机位数值必须照抄到对应字段，不得只写定性词而丢数字：',
    '   · 距离「6米/距离6/相隔6格」→ distance=6（正数格，米与格按 1:1 取值）；',
    '   · 水平方位「侧面/正侧」→ azimuth=1.57，「正对/正面」→ azimuth=0，「背面/身后」→ azimuth=3.14，故事给具体角度时换算为弧度；',
    '   · 俯仰「俯拍30度/俯视30°」→ elevation=+0.52（俯拍为正，弧度=度数×0.01745，30°≈0.52），「仰拍」为负；',
    '   · 故事没有显式给数值时这三个字段一律省略，禁止臆造默认距离/角度。',
    // ★ 第249轮·框架1：动作时长/力度从故事散文提取（原动作行只产 actionType，dur/intensity 丢失）。
    '9. 动作时长/力度提取：故事显式给出的动作持续时长与用力程度必须落到 actions 对应字段，不得只写 actionType：',
    '   · 「持续5秒/长达5秒/挥了5秒」→ 该动作 dur=5（actionDuration 等价）；',
    '   · 「用力地/使劲/奋力/狠狠」→ intensity≈0.8（actionIntensity 等价），「轻柔地/轻轻」→ ≈0.4，正常力度省略；',
    '   · 故事没给时长/力度时 dur/intensity 省略，禁止臆造。',
    // ★ 第249轮·框架1/2（az=0 设计决策）：正面 az=0 是合法显式值，不是缺省，必须写出，不得省略。
    '10. 正面方位必须显式写 azimuth=0：故事说「正面/迎面/正对/迎面拍摄」时 azimuth=0 必须照填并在分镜行写出 az=0，',
    '    不得因为 0 看似默认而省略（0=正对前侧是合法值，省略会让下游退回景别默认朝向，丢失正面语义）。',
    // ★ 第249轮·框架2：move/首尾机位渐变的终点三元组，故事给终点位置必须填，不得省略。
    //   原缺口：阶段①把「终点距离8米」只写进动作 note 注释，镜头槽 distEnd 空置，阶段②无数可抽。
    // ★ 第250轮：补「镜头类型裁决」——故事给了明确终点位置时禁止用 follow 一跟到底省略终点三元组
    //   （r249 实测 2/3：LLM 把「镜头跟着A一起平移过去」误判为 follow，终点8米只进动作note）。
    '11. 终点机位三元组（必须落到镜头槽，禁止只写进动作 note）：机位/镜头自身从起点移动到终点（move 类型）',
    '    或首尾机位渐变时，故事给出终点位置必须填到该镜头的 azEnd/distEnd/elevEnd：',
    '    · 「走到/移动到/到达 N米 / 终点距离N米 / 停在N米外」→ distEnd=N（正数格，米与格1:1）；',
    '    · 「终点在正面/迎面正对终点」→ azEnd=0；「终点在侧面」→azEnd=1.57；「终点在身后」→azEnd=3.14；',
    '    · 「从高处俯看终点 / 终点在高处」→ elevEnd 正弧度；「仰看终点」→负弧度；',
    '    · 与起始 azimuth/distance/elevation 成对，不得只写起点丢终点；',
    '    · 示例（move 终点三元组，写到镜头槽而非动作note）：{"at":4,"cameraType":"move","distEnd":8,"azEnd":0,"elevEnd":0.2,"dur":2}，',
    '      渲染镜头行必须写出 move ... dist_end=8 az_end=0 elev_end=0.2（是 dist_end=，不是起点 dist=）。',
    '12. 镜头类型裁决（故事给了明确终点位置时，禁止用 follow 省略终点三元组）：',
    '    · 故事出现「走到/走到X面前/跑到/平移到 + 明确终点位置（N米外/终点距离N米/停在N米）」，且镜头随主体',
    '      一起移到终点（「镜头跟着A一起平移过去/跟到终点/推到终点/镜头随A走到」）时，到达终点那一镜的',
    '      cameraType 必须选 move（或首尾机位渐变），并按规则11填齐 azEnd/distEnd/elevEnd；不得改用 follow',
    '      一跟到底而把终点距离丢进动作 note、镜头槽空置。',
    '    · follow 只用于故事只说「跟随/跟拍主体走动」而**未给任何终点位置/终点距离**的情形；一旦故事给了',
    '      终点距离/终点方位，跟随段可保留，但必须另起一镜 move 承载终点三元组，不得整段全写 follow。',
    '    · 内联示例：故事「英雄A走到B面前，终点距离8米，镜头跟着A一起平移过去」→ 必须规划一镜',
    '      {"at":4,"cameraType":"move","distEnd":8,"azEnd":0,"elevEnd":0,"dur":2}（正对B ⇒ azEnd=0），',
    '      不得把全部镜头写成 follow target=A 而不填 distEnd。',
    // ★ 第92轮：时间成本口径注入（与 time-cost.js / validateStoryboardIR 两项硬门禁同源）。
    //   ★ 第94轮 W2-B：保留原三条要点，扩写到 6 条（拆镜/字幕起点余量/dur 来源/节奏进修复）。
    '13. 时间成本口径：',
    '    · 台词秒数 = ceil(可念字数/8) + 1s（可念字数=去引号、标点、空白；硬门禁逐条回检，越界直接打回）；',
    '    · >8s（可念 >56 字）的单条台词必须拆到 ≥2 个镜头（每镜 dur ≤ 8），字幕按镜拆成多条、',
    '      at 各落其所在镜内，文本是原句连续切片、不丢字不改字。',
    '      正例：64 字台词（需 9s）→ shots:[{at:0,dur:4.5},{at:4.5,dur:4.5}]，',
    '      subtitles:[{at:0,…,dur:4.5},{at:4.5,…,dur:4.5}]（拆镜 + 拆字幕 + at 落各镜首）；',
    '    · 字幕起点余量：字幕 at 到所在镜尾的剩余时长须 ≥ 该条台词秒数',
    '      （硬门禁：(at − 镜at) + 台词秒 ≤ 镜dur + 0.05s），因此字幕 at 尽量落所在镜首；',
    '    · 表演型动作（wave/nod/bow 等一次性动作）的 at+dur 必须 ≤ 所在镜头的 at+dur（硬门禁回检，含 0.05s 容差）；',
    '      walk/run/fly 等移动类动作允许跨切点延续到下一镜，不受此限；',
    '    · 动作/镜头 dur 取故事显式给出的时长，否则参照【时间预算参考】里的动作自然成本对照表，不得臆造；',
    '    · 镜头 dur 建议落在 [2.5, 8] 秒（软约束；越界会进入修复回注——本轮起为修复触发器；',
    '      更短的插入镜允许，不是门禁）。',
    // ★ 第96轮 W3-B：规则14 覆盖式拍法（对照表由 coveragePromptTable() 生成，与本地预设逐字同源）。
    '14. 覆盖式拍法（一个动作被多镜覆盖；与 js/action-coverage.js 对照表同源，必须遵守）：',
    '    · 动作真实时长 D = 故事显式给出的「持续N秒」；未给则取该动作自然成本（此时 k=1，不切）。',
    '    · 仅当 D ≥ 2×sliceMin(type) 时拆分：k = min(4, floor(D / sliceMin(type)))；否则 k=1 照普通拍法。',
    '    · 拆 k 片：每片由相邻一镜承担，actions[j] = { charIndex 同, at 落本镜窗内, actionType 同,',
    '      dur = d_j（Σd_j = D，等分、末片收余数）、"coverIndex": j, "coverTotal": k }（coverIndex/coverTotal 为 1-based，写在动作对象顶层）；',
    '      每片 at+dur ≤ 本镜结束时刻（硬门禁会回检）；相邻两片首尾相接（下一片 at ≥ 上一片 at+dur−0.1）。',
    '    · 景别按对照表递进（首片放宽、逐片收紧，见下表）；对手反应只在最后一片给。',
    '    · k=1 不写 coverIndex/coverTotal。',
    '    · 对照表（由 time-cost.js + shot-lexicon.js 派生，勿改数）：',
    coveragePromptTable(),
    '',
    '15. 景别组织（软策略，不是固定镜数公式；动作可执行性、显式景别和时间硬规则优先）：',
    SHOT_ARC_GUIDANCE,
    '',
    // WP32-4：移动防守/固定动作二分（与 defense-mobility.mjs 单一真源同表，prompt 由表派生不手抄）
    '16. 防守位移二分（移动动作 vs 固定动作；写错会被门禁打回）：',
    `    · 移动防守 = ${DEFENSE_MOVABLE_TYPES.join(' / ')}：动作本体就离开原地（后撤/侧滚/侧让），属移动类，必须给 path`,
    '      （≥2 个 [x,y,z]：起点=防守者当时站位，终点=沿「远离攻击者」方向后撤/侧移 defaultDist 后的落点；retreat_dodge/backstep 基本正后撤，roll_out/dodge 侧后，dodge_weapon 侧让），',
    '      并且可用 startFacing/endFacing 锁「面向攻击者」，不要用 facing；',
    `    · 固定防守 = ${DEFENSE_FIXED_TYPES.join(' / ')}：原地格挡/卸力/接返，禁止给 path；`,
    '    · 武器进攻动作（swing/thrust/shoot/throw_weapon 等）全部是固定位置动作：禁止为了「够得着」给它写 path 或把它改成 walk；',
    '      进攻方与防守方之间的距离，由防守方是否位移 + 下游 W10 动态二次修正负责，不靠改进攻动作的位移类型。',
    '',
    ENUM_BLOCK,
    systemBackground ? `\n${systemBackground}` : '',
    // ★ 第94轮 W2-A：账本进 shot 提问（已由 beats 给定时序，此处只补台词秒数与余量指引）。
    ...(budgetSheet ? [
      '',
      budgetSheet,
      '每条台词所需秒数见上表；字幕/镜长的余量须满足规则 13。',
    ] : []),
    // ★ 第95轮：角色表进 shot 提问（第一阶段 characters 原先不传给第二阶段，
    //   actions[].charIndex / subtitles[].speaker 的下标语义无锚可对）。空角色表
    //   不注入任何字符（零回归锚）。
    ...(charSheet ? ['', charSheet] : []),
    '',
    `【情感节拍（第一阶段产物 · 必须遵守）】\n${beatLines || '（无）'}`,
    '',
    `【故事原文（参考）】\n${story}`,
  ].join('\n');
}

/**
 * 连续性校验（确定性，节点7）。
 * 查：镜头时间非降序、beatIndex 越界、动作 charIndex 越界、节拍未被任何镜头覆盖。
 * @returns {string[]} 错误列表（空 = 通过）
 */
export function continuityCheck(ir) {
  const errs = [];
  if (!ir || typeof ir !== 'object') return ['IR 不是对象'];
  // 镜头时间非降序
  let lastAt = -Infinity;
  (ir.shots || []).forEach((s, i) => {
    if (typeof s.at !== 'number') { errs.push(`shots[${i}].at 非有限数`); return; }
    if (s.at < lastAt) errs.push(`shots[${i}].at=${s.at} 早于前一镜头 at=${lastAt}（镜头时间必须非降序）`);
    lastAt = s.at;
  });
  // beatIndex 越界
  (ir.shots || []).forEach((s, i) => {
    if (s.beatIndex != null && (s.beatIndex < 0 || s.beatIndex >= (ir.beats || []).length)) {
      errs.push(`shots[${i}].beatIndex=${s.beatIndex} 越界（beats 长度 ${(ir.beats || []).length}）`);
    }
  });
  // 动作 charIndex 越界
  (ir.actions || []).forEach((a, i) => {
    if (a._charIndex != null && (a._charIndex < 0 || a._charIndex >= (ir.characters || []).length)) {
      errs.push(`actions[${i}] 归属角色下标 ${a._charIndex} 越界（characters 长度 ${(ir.characters || []).length}）`);
    }
  });
  (ir.characters || []).forEach((c, ci) => {
    (c.actions || []).forEach((a, ai) => {
      if (typeof a.at !== 'number') errs.push(`characters[${ci}].actions[${ai}].at 非有限数`);
    });
  });
  // 节拍覆盖：每个 beat 至少被一个镜头引用
  const covered = new Set((ir.shots || []).map(s => s.beatIndex).filter(v => v != null));
  (ir.beats || []).forEach((b, i) => {
    if (!covered.has(i)) errs.push(`beats[${i}]「${b.emotion}」未被任何镜头引用（shot.beatIndex 缺失）`);
  });
  return errs;
}

/**
 * 运镜标注（确定性，第210轮节点5 · 第227轮落地）。
 *
 * 存在理由：`validateStoryboardIR` 只查 rig 的**合法性**（`isRigMove`），漏了两类**真实缺口**：
 *   ① `cameraType === 'rig'` 却没给 rig —— 该镜头的运镜**不生效**（CAMERA_TYPES_8 标了 needsRig）；
 *   ② 镜头窗口内存在带 `path` 的移动动作，镜头却既无 rig 也不是移动类镜头 ——
 *      「主体在动、机位不动」是明确的运镜缺口，此前**静默 rig-less**。
 *
 * ★ 本节点**只做显式登记，不猜、不兜底、不编造**：
 *   · 刻意**不**按情绪/景别臆测 rig（无既有声明规则可依据 ⇒ 猜就是编造）；
 *   · 刻意**不**把静态镜头提升为 follow/orbit/move ——
 *     `CAMERA_TYPES_8` 中这三类均为 `coord:'absolute'`，提升会**改变坐标系语义**，
 *     而绝对坐标数据不在 IR 里 ⇒ 无据提升 = 造数据。
 *   · 中文运镜别名的确定性归一已由 `normalizeStoryboardIR` 的 resolveRigKey 承担，此处不重复。
 *
 * @param {object} ir 已归一化+校验的 IR
 * @returns {{notes:string[], stats:object}} notes = 软提示（不阻断）；stats 供 trace 观测
 */
export function motionAnnotate(ir) {
  const notes = [];
  const stats = {
    shots: 0, withRig: 0, rigTypeMissingRig: 0, movingSubjectNoRig: 0, absoluteCamera: 0,
  };
  if (!ir || typeof ir !== 'object') return { notes: ['IR 不是对象'], stats };

  const shots = Array.isArray(ir.shots) ? ir.shots : [];
  stats.shots = shots.length;

  // 动作按「镜头窗口」归属：窗口 = [shot.at, 下一镜头 at)（与 macroToStoryboard 的窗口口径一致）
  const windowOf = (i) => {
    const s = shots[i];
    const start = typeof s.at === 'number' ? s.at : 0;
    const next = shots[i + 1];
    const end = (next && typeof next.at === 'number') ? next.at : Infinity;
    return { start, end };
  };
  const actionsInWindow = (i) => {
    const { start, end } = windowOf(i);
    return (ir.actions || []).filter(a =>
      typeof a.at === 'number' && a.at >= start && a.at < end);
  };

  shots.forEach((s, i) => {
    const tag = `shots[${i}]（${s.at}s）`;
    const meta = CAMERA_TYPES_8[s.cameraType];
    if (meta && meta.coord === 'absolute') stats.absoluteCamera++;

    if (s.rig != null && s.rig !== '') {
      if (!isRigMove(s.rig)) notes.push(`${tag}.rig "${s.rig}" 非法（应在 normalize 阶段已丢弃，此处复核）`);
      else stats.withRig++;
      return;
    }

    // 缺口 ①：rig 型镜头却没给 rig ⇒ 运镜不生效
    if (s.cameraType === 'rig' || (meta && meta.needsRig)) {
      stats.rigTypeMissingRig++;
      notes.push(`${tag} cameraType=rig 但未给 rig ⇒ 该镜头运镜不生效（CAMERA_TYPES_8 标记 needsRig）`);
      return;
    }

    // 缺口 ②：窗口内有带 path 的移动动作，机位却不动
    const moving = actionsInWindow(i).filter(a =>
      isMovementAction(a.actionType) && Array.isArray(a.path) && a.path.length > 0);
    if (moving.length > 0 && !(meta && meta.coord === 'absolute')) {
      stats.movingSubjectNoRig++;
      notes.push(`${tag} 窗口内有 ${moving.length} 个带 path 的移动动作，但镜头无 rig 也非移动类 ⇒ 建议补 rig 或改 cameraType（需绝对坐标，故不自动提升）`);
    }
  });

  return { notes, stats };
}

/**
 * ★ 第96轮 W3-C：覆盖切片一致性软反馈（非门禁——只报不拦，`ok` 语义不变）。
 *
 * 检查三类不一致（工单 §3 W3-C）：
 *   ① coverTotal>1 的动作组：声明 total 与实际片数不符（漏片/多片）；
 *   ② 同角色同组相邻两片 at 间隔 > 1.5s（切片应首尾相接）；
 *   ③ Σ片 dur 与故事显式 D 相差 > 0.6s（D 来自 `_scanExplicitDurations(story)`，IR 内无 D）。
 * 无 cover 标记的 IR ⇒ 返回 []（零回归锚）。命中时提示「补齐或改为普通拍法」，
 * 由修复轮自行收敛；不进 conformanceErrors。
 *
 * @param {object} ir 归一化后的 IR
 * @param {string} [story=''] 故事原文（显式时长比对源；缺省跳过 ③）
 * @returns {string[]} 反馈行（空 = 无覆盖或不一致）
 */
export function coverageConsistencyFeedback(ir, story = '') {
  const lines = [];
  if (!ir || typeof ir !== 'object') return lines;
  const groups = new Map();   // key: ci|type|coverTotal → [{at, dur, index}]
  const collect = (list, ci) => {
    for (const a of (list || [])) {
      const ex = a && a.extras;
      if (!ex || !(Number.isFinite(ex.coverTotal) && ex.coverTotal >= 2)) continue;
      const key = `${ci}|${a.actionType}|${ex.coverTotal}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ at: a.at, dur: a.dur, index: ex.coverIndex });
    }
  };
  (ir.characters || []).forEach((c, ci) => collect(c.actions, ci));
  (ir.actions || []).forEach(a => collect([a], a._charIndex != null ? a._charIndex : '?'));
  const expl = _scanExplicitDurations(story);
  for (const [key, slices] of groups) {
    const [ci, type, kStr] = key.split('|');
    const k = Number(kStr);
    const tag = `${type}（${ci}）`;
    // ① 片数对账
    const indices = new Set(slices.map(s => s.index));
    if (indices.size !== k || slices.length !== k) {
      lines.push(`覆盖切片不完整：${tag} 声明 ${k} 片只出现 ${slices.length} 片，请补齐或改为普通拍法`);
      continue;
    }
    // ② 相邻两片间隔（按 index 排序后逐对检查）
    const ordered = slices.slice().sort((a, b) => a.index - b.index);
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1];
      const cur = ordered[i];
      if (typeof prev.at === 'number' && typeof cur.at === 'number'
        && typeof prev.dur === 'number' && cur.at > prev.at + prev.dur + 1.5) {
        lines.push(`覆盖切片不连续：${tag} 第 ${prev.index}/${cur.index} 片之间空隙超过 1.5s（切片应首尾相接），请补齐或改为普通拍法`);
        break;
      }
    }
    // ③ 总时长对账（故事显式 D 可得时才查）
    const d = expl.find(e => e.type === type);
    if (d && ordered.every(s => typeof s.dur === 'number')) {
      const sum = ordered.reduce((n, s) => n + s.dur, 0);
      if (Math.abs(sum - d.N) > 0.6) {
        lines.push(`覆盖切片总时长偏差：${tag} Σ片长 ${Math.round(sum * 100) / 100}s 与显式「持续${d.N}秒」相差超过 0.6s，请补齐或改为普通拍法`);
      }
    }
  }
  return lines;
}

/**
 * 多节点管线主入口。
 * @param {object} opts
 * @param {string} opts.story 故事描述
 * @param {(system:string, user:string)=>Promise<string>} opts.llmInvoke 注入的 LLM 调用
 * @param {number} [opts.maxRepairRounds=2]
 * @param {string} [opts.systemBackground=''] 额外背景知识（标准 Node 用语契约 / few-shot），
 *   ★ 第218轮补：原实现**计算了背景却不注入**（server 算了 contractBrief/nodeLangBrief/fewshotBlock
 *   却从未传入本函数，trace 却称「已注入」= 表面实现）。现在真正注入到 beat/shot 两个 prompt。
 * @returns {Promise<{ok:boolean, ir:object|null, storyboardText:string,
 *   conformanceErrors:string[], continuityErrors:string[], rounds:number,
 *   notes:string[], trace:Array<{name:string,summary:string}>, llmError:string|null}>}
 */
export async function runStoryboardIrPipeline(opts) {
  const { story, llmInvoke, maxRepairRounds = 2, systemBackground = '',
    // ★ 第84轮 E4：priorSummary=前段摘要（W84-3，多段衔接用）；rhythmRules=rules.json rhythm 段（节奏区间真源）。
    priorSummary = null, rhythmRules = null } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });

  let beatPart = null;    // 节点1+2 产物（scene/characters/beats/visualContract）
  let planPart = null;    // 节点3 产物（shots/actions/subtitles）
  let mergedIR = null;
  let conformanceErrors = [];
  let continuityErrors = [];
  let shotArcWarnings = [];
  let notes = [];
  let llmError = null;
  let rounds = 0;
  let storyboardText = '';
  // ★ 第84轮 E3：状态/覆盖/过肩报项快照（只读入参 IR；随产物输出供 trace 回看）。
  let auditSnapshot = null;
  // ★ 第84轮 E4：节奏回检结果 / 非语法缺陷反馈 / 本段摘要（只读观测，不进门禁阻断）。
  let rhythmResult = null;
  let nonGateFeedback = { lines: [] };
  // ★ 第96轮 W3-C：覆盖切片软反馈（随产物输出供观测；不进门禁）。
  let coverageFeedbackLines = [];
  // ★ 第99轮 W1：时间轴确定性自动修复记录（build_ir 后、validate 前）。
  const timelineFixes = [];
  let segmentSummary = null;

  // ── W84-3：长文本分段口径记录（短文本单段，不产生摘要段）─────────────────
  const segments = segmentStory(story);
  const rhythmInterval = rhythmIntervalFromRules(rhythmRules);
  // ★ 第95轮：trace 如实化——分段摘要通道（priorSummary/buildSummaryPromptBlock）
  //   已具备但主循环尚未按段循环，本管线当前**整篇一次**进出 LLM。
  //   旧文案「长文本 N 段」会让读 trace 的人误以为已经分段调用，属观测失真。
  push('context_window', segments.isSegmented
    ? `长文本 ${String(story ?? '').length} 字符，达分段阈值（建议 ${segments.segments.length} 段 / 回看窗口 ${CONTEXT_WINDOW_SHOTS} 镜 / 重叠 ${CONTEXT_OVERLAP_SHOTS} 镜）——当前整篇一次进出 LLM，未按段循环（分段摘要通道已就绪未接线）`
    : `单段输入（${String(story ?? '').length} 字符）/ 回看窗口 ${CONTEXT_WINDOW_SHOTS} 镜 / 重叠 ${CONTEXT_OVERLAP_SHOTS} 镜`);

  // ── 节点1+2：parse_story + beat_analysis（LLM#1）──────────────────
  // ★ 第94轮 W2-A：时间预算账本只算一次，两级提问共用（无台词时为空串 → prompt 零扰动）。
  const budgetSheet = buildTimeBudgetSheet(story);
  try {
    const raw = await llmInvoke('你是故事分析器，只输出 JSON。',
      buildBeatPrompt(story, systemBackground, buildSummaryPromptBlock(priorSummary), budgetSheet));
    // ★ 第97轮 W4：空响应（0 字符）与非空解析失败分开报，长度入 trace/conformanceErrors/llmError
    const _d = _rawDiag(raw);
    beatPart = parseLlmJson(raw);
    if (!beatPart) {
      const msg = _d.empty
        ? 'LLM 返回空内容（0 字符；疑似输出预算被 reasoning / max_tokens 耗尽）'
        : `LLM 返回内容无法解析为 JSON（响应 ${_d.len} 字符）`;
      push('beat_analysis', `⚠ ${_d.empty ? '返回空内容' : `无法解析 JSON（${_d.len} 字符）`}`);
      return {
        ok: false, ir: null, storyboardText, conformanceErrors: [`beat_analysis ${msg}`],
        continuityErrors, rounds, notes, trace, llmError: msg, timelineFixes,
      };
    }
    push('beat_analysis',
      `场景 ${beatPart.scene?.type || '?'} / 角色 ${(beatPart.characters || []).length} / 节拍 ${(beatPart.beats || []).length}`);
  } catch (e) {
    llmError = (e?.error?.code || e?.message || 'llm error').slice(0, 160);
    push('beat_analysis', '⚠ 失败：' + llmError);
    return {
      ok: false, ir: null, storyboardText, conformanceErrors: ['beat_analysis LLM 调用失败'],
      continuityErrors, rounds, notes, trace, llmError, timelineFixes,
    };
  }

  // ── 节点3+4：shot_planning + visual_contract（LLM#2，可带修复反馈重试）──
  for (let round = 0; round <= maxRepairRounds; round++) {
    const isRepair = round > 0;
    if (isRepair) rounds = round;
    try {
      // ★ 第95轮：第一阶段 characters 渲染成角色表传给第二阶段——charIndex/speaker
      //   的下标语义有锚可对；门禁（第95轮 speaker 白名单）按同一张表回检。
      const _chars = beatPart?.characters || [];
      const charSheet = _chars.length
        ? `【角色表（第一阶段产物 · actions[].charIndex 与 subtitles[].speaker 按此下标/顺序）】\n`
          + _chars.map((c, i) => {
            const looks = c.looks
              ? [c.looks.gender, c.looks.age, c.looks.role].filter(Boolean).join('/')
              : '';
            return `${i}: ${c.skin || '?'}${looks ? ` [${looks}]` : ''}${c.name ? ` 「${c.name}」` : ''}${Array.isArray(c.pos) ? ` pos=${c.pos.join(',')}` : ''}`;
          }).join('\n')
          + `\nsubtitles[].speaker 必须是上表某行的下标 id（${_chars.map((_, i) => String.fromCharCode(65 + i)).join('/')}）或角色名，不得发明其他说话人。`
        : '';
      let user = buildShotPrompt(story, beatPart?.beats || [], systemBackground, budgetSheet, charSheet);
      if (isRepair) {
        // ★ 第94轮 W2-D：修复引导语按「有门禁错误 / 只有节奏等非门禁项」分两种措辞——
        //   节奏触发轮门禁未红，不谎称"未通过校验"。
        const gateN = conformanceErrors.length + continuityErrors.length;
        user += [
          '',
          gateN > 0
            ? '【上一轮产物未通过校验 · 定向修正】'
            : '【上一轮产物门禁未红 · 节奏/排布定向优化】',
          gateN > 0
            ? '下面是校验给出的**真实错误**（这是最好的 prompt，请逐条修正）：'
            : '门禁校验未报错；下面是节奏/排布观测项（请尽量优化，且不得违反硬规则）：',
          ...conformanceErrors.map((e, i) => `conformance ${i + 1}. ${e}`),
          ...continuityErrors.map((e, i) => `continuity ${i + 1}. ${e}`),
          // ★ 第84轮 E4 · W84-5：连续性/覆盖/过肩/节奏等非语法缺陷按镜头归组回注；
          //   不强制 LLM 接受，最终仍以 conformance / continuity 门禁为准。
          ...nonGateFeedback.lines,
          '',
          // WP31：原实现只给错误列表、不附上一轮 shots/actions/subtitles 原文，模型只能凭故事盲写一版新的，
          // 导致修好了 path 又弄丢旧动作/镜头参数（按下葫芦浮起瓢）。附上完整上一轮计划原文供定点修改。
          '【上一轮你的产物原文（在此基础上逐条修正报错项；未报错的动作、镜头与机位参数必须原样保留，不得删动作或丢参数）】',
          JSON.stringify(planPart || { shots: [], actions: [], subtitles: [] }),
          '',
          '请输出**完整的**修正后 JSON（shots/actions/subtitles 全量，不要 diff，不要解释）：',
        ].join('\n');
      }
      const raw = await llmInvoke('你是镜头规划器，只输出 JSON。', user);
      // ★ 第97轮 W4：空响应/非空失败分开报；llmError 每轮更新为最新原因（旧实现恒 null）
      const _d = _rawDiag(raw);
      planPart = parseLlmJson(raw);
      if (!planPart) {
        const msg = _d.empty
          ? 'LLM 返回空内容（0 字符；疑似输出预算被 reasoning / max_tokens 耗尽）'
          : `LLM 返回内容无法解析为 JSON（响应 ${_d.len} 字符）`;
        conformanceErrors = [`shot_planning ${msg}`];
        llmError = msg;
        push(isRepair ? `repair_loop#${round}` : 'shot_planning',
          `⚠ ${_d.empty ? '返回空内容' : `无法解析 JSON（${_d.len} 字符）`}`);
        continue; // 第97轮 W4：重试语义不变（仍按 maxRepairRounds 轮）
      }
      push(isRepair ? `repair_loop#${round}` : 'shot_planning',
        `镜头 ${(planPart.shots || []).length} / 动作 ${(planPart.actions || []).length} / 字幕 ${(planPart.subtitles || []).length}`);
    } catch (e) {
      llmError = (e?.error?.code || e?.message || 'llm error').slice(0, 160);
      push(isRepair ? `repair_loop#${round}` : 'shot_planning', '⚠ 失败：' + llmError);
      break;
    }

    // ── 节点5：build_ir（合并两阶段产物 → 归一化 → conformance）────────
    mergedIR = { ...beatPart, ...planPart };
    const norm = normalizeStoryboardIR(mergedIR);
    notes = norm.notes || [];
    mergedIR = norm.ir;
    // ★ 第99轮 W1：时间门禁确定性自动修复（字幕余量不足/一次性动作越界 → 延长宿主镜并平移后续）。
    //   在 validateStoryboardIR 之前执行；不改门禁本身（直接调用仍报错）。
    const _repTimeline = autoRepairTimeline(mergedIR);
    if (_repTimeline.fixes.length > 0) {
      mergedIR = _repTimeline.ir;
      for (const f of _repTimeline.fixes) timelineFixes.push(f);
      push('timeline_repair', `确定性时间轴修补 ${_repTimeline.fixes.length} 项：${_repTimeline.fixes.join('；')}`);
    }
    conformanceErrors = validateStoryboardIR(mergedIR);
    push('build_ir',
      `归一化 ${notes.length} 处` + (conformanceErrors.length === 0
        ? ' / conformance 通过' : ` / ⚠ conformance ${conformanceErrors.length} 项未过`));
    if (conformanceErrors.length > 0) continue;

    // ── 节点5b：motion_annotate（运镜缺口显式化，确定性 · 第227轮落地）────
    //   第210轮设计的节点5 一直未落地（全项目 0 命中）。此处补上，但**只登记缺口、
    //   不猜 rig**：rig 型镜头缺 rig、窗口内有移动动作却无机位运动，均记入 notes 软提示。
    const motion = motionAnnotate(mergedIR);
    notes = notes.concat(motion.notes);
    push('motion_annotate',
      `rig ${motion.stats.withRig}/${motion.stats.shots}`
      + (motion.stats.rigTypeMissingRig ? ` / rig型缺rig ${motion.stats.rigTypeMissingRig}` : '')
      + (motion.stats.movingSubjectNoRig ? ` / 移动主体无机位 ${motion.stats.movingSubjectNoRig}` : '')
      + (motion.notes.length ? ` / ⚠ ${motion.notes.length} 项提示` : ' / 无缺口'));

    // ── 第84轮 E3：跨镜状态快照 + 覆盖对账 + 过肩配对（确定性，只读报项）─────────
    //   只观测既有字段：缺覆盖/突变/未反向均记报项，不补镜头、不猜值、不回写 IR。
    auditSnapshot = auditStoryboardIr(mergedIR);
    const stateN = auditSnapshot.stateIssues.length;
    const covN = auditSnapshot.coverageIssues.length;
    const otsN = auditSnapshot.otsIssues.length;
    push('state_coverage_audit',
      `状态快照 ${auditSnapshot.characterStates.shots.length} 镜`
      + (stateN ? ` / 连续性 ⚠ ${stateN}` : ' / 连续性 0')
      + (covN ? ` / 覆盖 ⚠ ${covN}` : ' / 覆盖 0')
      + (otsN ? ` / 过肩 ⚠ ${otsN}` : ' / 过肩 0'));

    // ── 第84轮 E4 · W84-4：决策四段结构化 + 节奏回检（只读观测，不阻断门禁）─────────
    //   镜长分布 / 动作镜占比 / 对话镜占比进 trace；越界项对照 W83-1 规则区间报项；
    //   决策四段是追溯记录，无依据字段留空，不用理由反推编造镜头。
    rhythmResult = auditRhythmStoryboard(mergedIR, rhythmInterval);
    const rhythmN = rhythmResult.issues.length;
    const rs = rhythmResult.stats;
    push('decision_trace',
      `决策追溯 ${rhythmResult.decisions.length} 镜（trigger/shotTypeBasis/alternatives/durationBasis）`);
    push('rhythm_check',
      `镜长 ${rs.duration.min ?? '-'}~${rs.duration.max ?? '-'}s（均值 ${rs.duration.mean ?? '-'}）`
      + ` / 动作镜 ${rs.actionShotRatio}（${rs.actionShots}）/ 对话镜 ${rs.dialogueShotRatio}（${rs.dialogueShots}）`
      + (rhythmN ? ` / ⚠ 节奏越界 ${rhythmN}` : ' / 节奏越界 0'));

    // ── 第84轮 E4 · W84-5：非语法缺陷按镜头归组，供下一轮 repair 反馈回注 ──────────
    nonGateFeedback = buildRepairFeedback([
      ...auditSnapshot.stateIssues,
      ...auditSnapshot.coverageIssues,
      ...auditSnapshot.otsIssues,
      ...rhythmResult.issues,
    ]);
    // ★ 第96轮 W3-C/E：覆盖切片一致性软反馈并入 nonGateFeedback（与节奏/连贯性同通道）。
    //   只报不拦：不进 conformanceErrors、不触发修复轮（`ok` 语义与修复触发面不变）。
    const covFeedback = coverageConsistencyFeedback(mergedIR, story);
    if (covFeedback.length > 0) {
      nonGateFeedback = { lines: [...nonGateFeedback.lines, ...covFeedback] };
    }
    coverageFeedbackLines = covFeedback;

    // ── ★ 第94轮 W2-D：节奏越界进修复闭环、不否决 ──────────────────────
    //   门禁（conformance/continuity/render）没红时，节奏越界只是"值得修"——
    //   变成下一轮的理由（nonGateFeedback 已含节奏项），不写 conformanceErrors，
    //   最终 ok 仍可为 true。最后一轮仍有节奏项 ⇒ 照常放行，note 如实记录未修尽。
    //   终止性：循环以 round <= maxRepairRounds 封顶，节奏触发只提前消耗一轮。
    //   零回归锚：rhythmRules=null ⇒ auditRhythm 无区间 ⇒ issues 恒空 ⇒ 不触发。
    if (rhythmResult.issues.length > 0) {
      if (round < maxRepairRounds) {
        push('repair_trigger', `节奏/排布问题 ${rhythmN} 项 → 进入修复（门禁未红，不进 conformanceErrors）`);
        continue;
      }
      notes = notes.concat(`节奏项 ${rhythmN} 未修尽（不否决，详见 rhythmIssues）`);
    }
    // 本段摘要：只引用已产出快照的状态键与动作，供后续段 beat_analysis 衔接（W84-3）。
    segmentSummary = summarizeSegmentStates(auditSnapshot.characterStates, {
      actions: storyboardActionsForSummary(mergedIR),
      scene: beatPart?.scene?.type || '',
    });

    // ── 节点6：render_storyboard（确定性渲染）──────────────────────
    const r = irToStoryboardText(mergedIR);
    if (!r.ok) {
      conformanceErrors = r.errors;
      push('render_storyboard', '⚠ ' + r.errors[0]);
      continue;
    }
    // 第49轮：API 1→2 与本地 1→2 同口径在分镜文本头携带 cast-looks 注释。
    // irToStoryboardText 输出的是自由文本行（不含 [人物X] 块），此前 API 生成的
    // 性别/年龄/职业标签只活在 IR 里：直接 1→3 靠 castCharacters 传得过去，
    // 但把这份分镜文本单独交给 API/本地 2→3 时会丢失 → 宏不写 body=female。
    // 只要 IR 任一角色有非 unknown looks，就写一行 `# cast-looks: A gender=...`。
    const looksSegs = (mergedIR.characters || []).map((c, i) => {
      const lk = c && c.looks;
      if (!lk) return '';
      const hasSignal = ['gender', 'age', 'role', 'style', 'name'].some((k) => lk[k] && lk[k] !== 'unknown');
      return hasSignal ? `${String.fromCharCode(65 + i)} ${serializeLooks(lk)}` : '';
    }).filter(Boolean);
    storyboardText = looksSegs.length ? `# cast-looks: ${looksSegs.join(' | ')}\n${r.output}` : r.output;
    push('render_storyboard', `分镜文本长度 ${storyboardText.length}（第71轮起=自由文本行${looksSegs.length ? ' + cast-looks 头' : ''}）`);

    // ── 节点7：continuity_check（连续性校验）──────────────────────
    continuityErrors = continuityCheck(mergedIR);
    // WP18-5：景别弧线只作为软诊断，不进入 continuityErrors，也不触发时长/字幕硬门禁修复。
    shotArcWarnings = validateShotScaleArc(mergedIR).warnings;
    push('shot_scale_arc',
      shotArcWarnings.length === 0 ? '景别组织无软警告' : `景别组织软提示 ${shotArcWarnings.length} 项`);
    push('continuity_check',
      continuityErrors.length === 0 ? '通过（0 错误）' : `⚠ ${continuityErrors.length} 项未过`);
    if (continuityErrors.length === 0) {
      return {
        ok: true, ir: mergedIR, storyboardText, conformanceErrors: [], continuityErrors: [],
        shotArcWarnings,
        rounds, notes, trace, llmError: null,
        characterStates: auditSnapshot?.characterStates || null,
        stateIssues: auditSnapshot?.stateIssues || [],
        coverageIssues: auditSnapshot?.coverageIssues || [],
        otsIssues: auditSnapshot?.otsIssues || [],
        rhythmStats: rhythmResult?.stats || null,
        rhythmIssues: rhythmResult?.issues || [],
        decisionTraces: rhythmResult?.decisions || [],
        contextSummary: segmentSummary,
        coverageFeedback: coverageFeedbackLines,
        timelineFixes,
      };
    }
    // 未过 → 进 repair_loop
  }

  return {
    ok: false, ir: mergedIR, storyboardText, conformanceErrors, continuityErrors,
    shotArcWarnings,
    rounds, notes, trace, llmError,
    characterStates: auditSnapshot?.characterStates || null,
    stateIssues: auditSnapshot?.stateIssues || [],
    coverageIssues: auditSnapshot?.coverageIssues || [],
    otsIssues: auditSnapshot?.otsIssues || [],
    rhythmStats: rhythmResult?.stats || null,
    rhythmIssues: rhythmResult?.issues || [],
    decisionTraces: rhythmResult?.decisions || [],
    contextSummary: segmentSummary,
    coverageFeedback: coverageFeedbackLines,
    timelineFixes,
  };
}
