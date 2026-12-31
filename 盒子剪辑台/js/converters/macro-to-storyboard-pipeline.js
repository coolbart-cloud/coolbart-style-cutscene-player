/**
 * macro-to-storyboard-pipeline.js — 「宏 → 分镜 IR → 分镜」多节点管线（第218轮）
 * ============================================================
 * 对应按钮 3→2（宏→分镜）。这是四条逆向路径中的「宏侧入口」。
 *
 * 存在理由：
 *   宏文本与分镜文本**区块同构**（[场景]/[人物X]/[镜头]/[字幕]），差别只在
 *   分镜多了 `#` 叙述注释（情绪基调 / 情感节拍 / 导演意图 / 中文别名）。
 *   ⇒ 解析与渲染是**确定性**的（复用 parseMacroLanguage + irToStoryboardText），
 *     LLM 只承担**叙述推断**：场景氛围、情感节拍、视觉契约、逐镜头导演意图。
 *
 * 本模块 = 该结构的纯代码实现（零 IO、可单测，llmInvoke 注入依赖）：
 *   runMacroToStoryboardPipeline({ macro, llmInvoke, maxRepairRounds })
 *     → parse_macro        （确定性：parseMacroLanguage）
 *     → infer_narrative    （LLM：氛围/节拍/视觉契约/逐镜头意图，节拍对齐镜头时刻）
 *     → build_ir           （确定性：blockDataToStoryboardIR + beatIndex 归并）
 *     → render_storyboard  （确定性：irToStoryboardText）
 *     → continuity_check   （确定性：复用 storyboard-ir-pipeline 的 continuityCheck）
 *     → tone_check         （确定性：叙事-动作一致性，第90轮·12-U2，复用 COMBAT_ACTIONS × registry stance）
 *     → repair_loop        （校验错误回注 LLM 定向修正，最多 maxRepairRounds 轮）
 *
 * ★ llmInvoke 是注入依赖：server.mjs 传真实 LLM，单测传 mock。
 *   llmInvoke(systemPrompt, userPrompt) => Promise<string>
 */

import {
  parseBlocks, blockDataToStoryboardIR, describeBlocks,
} from './reverse-parse.js?v=202612292140';
import { irToStoryboardText } from './storyboard-ir.js?v=202612292140';
import { continuityCheck, parseLlmJson } from './storyboard-ir-pipeline.js?v=202612292140';
// ★ 第90轮·12-U2：叙事-动作一致性检查的两个真源。
//   · COMBAT_ACTIONS（经典 8 战斗动作，output-validator 导出）；
//   · node-registry ACTIONS 的 stance 字段（武器攻守族）。
//   两源并集 = 战斗动作判定，不在本文件手抄第三份名单（R32 清单纪律）。
import { COMBAT_ACTIONS } from '../output-validator.js?v=202612292140';
import { ACTIONS } from '../node-registry.js?v=202612292140';

/** 战斗动作判定：经典 8 ∪ 注册表 stance 攻/守族（派生，不手抄） */
const _isCombatAction = (type) => COMBAT_ACTIONS.has(type)
  || !!(ACTIONS[type] && (ACTIONS[type].stance === 'attack' || ACTIONS[type].stance === 'defense'));

/** 宁静词黑名单（12 §7.1 U2 指定的黑名单式检查；只查冲突，不做「必须含激烈词」的反向清单） */
const TONE_CONFLICT_WORDS = ['宁静', '悠闲', '祥和', '温馨', '安逸', '静谧'];

/**
 * 叙事-动作一致性检查（第90轮·12-U2）。
 * 宏含战斗动作而叙事层（氛围/节拍/镜头意图/视觉契约）出现宁静词 ⇒ 冲突。
 * @param {object} ir build_ir 产物（scene/beats/shots/visualContract）
 * @param {object} bd parseBlocks 产物（characters[].actions[].type）
 * @returns {string[]} 可读冲突清单，0 项 = 通过
 */
export function toneConsistencyCheck(ir, bd) {
  const combatTypes = [];
  for (const c of (Array.isArray(bd?.characters) ? bd.characters : [])) {
    for (const a of (Array.isArray(c?.actions) ? c.actions : [])) {
      if (a && a.type && _isCombatAction(a.type) && !combatTypes.includes(a.type)) combatTypes.push(a.type);
    }
  }
  if (combatTypes.length === 0) return [];   // 非战斗宏不检查（正向锚在 prompt 硬规则，不做反向清单）
  const hits = [];
  const scan = (where, text) => {
    if (!text) return;
    const s = String(text);
    for (const w of TONE_CONFLICT_WORDS) {
      if (s.includes(w)) hits.push(`${where}出现「${w}」`);
    }
  };
  scan('场景氛围', ir?.scene?.mood);
  for (const b of (Array.isArray(ir?.beats) ? ir.beats : [])) {
    scan(`节拍@${b?.at ?? '?'}s情感`, b?.emotion);
    scan(`节拍@${b?.at ?? '?'}s说明`, b?.note);
  }
  for (const s of (Array.isArray(ir?.shots) ? ir.shots : [])) {
    scan(`镜头@${s?.at ?? '?'}s意图`, s?.note);
  }
  scan('视觉契约氛围', ir?.visualContract?.atmosphere);
  if (hits.length === 0) return [];
  return [
    `叙事-动作一致性：宏含战斗动作（${combatTypes.join('、')}），但叙事层与战斗情绪冲突 → ${hits.join('；')}。`
    + '战斗类叙事必须使用紧张/激烈/对峙类词。',
  ];
}

/**
 * 故事正文版叙事-动作一致性检查（第91轮·10-U1）。
 *
 * 为什么要有第二个入口：3→1 串联管线（macro-to-story-pipeline.js）在阶段② 产出的
 * 是 **LLM 散文正文**，不是 IR 字段。阶段① 的 toneConsistencyCheck 只守 IR 叙事层；
 * 阶段② 的 verifyStory 只查技术碎片/长度——正文出现宁静词没人拦（10 §6 K2 实证）。
 * 本函数与 toneConsistencyCheck 用**同一套真源**（_isCombatAction × TONE_CONFLICT_WORDS，
 * 不手抄第二份名单），但战斗判定直接从宏文本现取、扫描对象是成品正文。
 *
 * @param {string} macroText 宏原文（战斗判定来源）
 * @param {string} text 故事正文（扫描对象）
 * @returns {string[]} 冲突清单，0 项 = 通过（非战斗宏恒 0 项：只查冲突不做反向清单）
 */
export function storyToneConflict(macroText, text) {
  const pr = parseBlocks(macroText);
  if (!pr.ok || !pr.blockData) return [];
  const combatTypes = [];
  for (const c of (Array.isArray(pr.blockData.characters) ? pr.blockData.characters : [])) {
    for (const a of (Array.isArray(c?.actions) ? c.actions : [])) {
      if (a && a.type && _isCombatAction(a.type) && !combatTypes.includes(a.type)) combatTypes.push(a.type);
    }
  }
  if (combatTypes.length === 0) return [];
  const s = String(text || '');
  const hits = [];
  for (const w of TONE_CONFLICT_WORDS) {
    if (s.includes(w)) hits.push(`故事正文出现「${w}」`);
  }
  if (hits.length === 0) return [];
  return [
    `叙事-动作一致性：宏含战斗动作（${combatTypes.join('、')}），但故事正文与战斗情绪冲突 → ${hits.join('；')}。`
    + '战斗类叙事必须使用紧张/激烈/对峙类词。',
  ];
}

/**
 * 构造「镜头序列 → 叙述」的 prompt（含必须对齐的镜头时刻）。
 * @param {string} timeline describeBlocks 时间线
 * @param {number[]} shotTimes 镜头时刻列表（beats.at 必须取自此）
 * @param {string} [systemBackground=''] 第243轮：标准化语言/契约背景（合法枚举+分镜契约），
 *   由 server 经 buildContractBrief 注入；空串时不附加。
 */
export function buildNarrativePrompt(timeline, shotTimes, systemBackground = '') {
  return [
    '你是「镜头序列 → 情感节拍」分析器（逆向：从已成型的镜头反推叙事结构）。',
    '下面是从宏语言解析出的镜头/动作时间线。请推断叙事层信息，**不要改动镜头与动作本身**。',
    systemBackground ? `\n【标准化语言 · 合法枚举与分镜契约（镜头/动作取值只能用这些）】\n${systemBackground}\n` : '',
    '禁止输出解释文字，只输出一个 JSON 对象：',
    '',
    '{',
    '  "scene": { "mood": "情绪基调", "time": "时间/光线", "lighting": "灯光" },',
    '  "beats": [ { "at": 秒, "emotion": "情感价值", "intensity": 0~1, "note": "叙事说明" } ],',
    '  "visualContract": { "palette": "色调", "lighting": "灯光", "atmosphere": "氛围", "props": ["道具"] },',
    '  "shotNotes": [ { "at": 秒, "note": "该镜头的导演意图" } ]',
    '}',
    '',
    '【硬规则】',
    `1. beats[].at **必须**取自下列镜头时刻（否则该节拍无法被任何镜头引用）：${JSON.stringify(shotTimes)}`,
    '2. 每个镜头时刻最多对应一个节拍；节拍数 1~6 个。',
    '3. shotNotes[].at 必须取自同样的镜头时刻。',
    '4. 只推断叙事，禁止修改镜头/动作的数值。',
    // ★ 第90轮·12-U2 正向锚：节拍/氛围必须与动作情绪一致（校验侧只查宁静词冲突，见 toneConsistencyCheck）
    '5. 节拍/氛围/镜头意图必须与宏动作的情绪一致：宏含战斗动作（攻击/受击/武器攻守）时，'
    + '禁用宁静/悠闲/祥和/温馨类词，必须使用紧张/激烈/对峙类叙事。',
    '',
    `【时间线】\n${timeline}`,
  ].join('\n');
}

/**
 * 确定性：把 beats 的 at 对齐到镜头，回填 shot.beatIndex。
 * 规则：shot.beatIndex = 满足 beats[i].at ≤ shot.at 的最大 i。
 * ★ 必须先把 beats 按 at 升序排列——normalizeStoryboardIR 内部会按 at 排序，
 *    若传入时已有序则下标稳定，否则回填的下标会被重排打乱。
 */
function assignBeatIndex(shots, beats) {
  const sorted = beats.map((b, i) => ({ at: b.at, i })).sort((a, b) => a.at - b.at);
  for (const s of shots) {
    let bi = -1;
    for (const { at, i } of sorted) {
      if (at <= s.at) bi = i; else break;
    }
    if (bi >= 0) s.beatIndex = bi;
  }
}

/**
 * 多节点管线主入口。
 * @param {object} opts
 * @param {string} opts.macro 宏语言文本（或分镜文本，同构）
 * @param {(system:string, user:string)=>Promise<string>} opts.llmInvoke
 * @param {number} [opts.maxRepairRounds=2]
 * @returns {Promise<{ok:boolean, ir:object|null, storyboardText:string,
 *   conformanceErrors:string[], continuityErrors:string[], toneErrors:string[], rounds:number,
 *   notes:string[], trace:Array<{name:string,summary:string}>, llmError:string|null}>}
 */
export async function runMacroToStoryboardPipeline(opts) {
  const { macro, llmInvoke, maxRepairRounds = 2, systemBackground = '' } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });

  let narrative = null;
  let mergedIR = null;
  let conformanceErrors = [];
  let continuityErrors = [];
  let toneErrors = [];          // ★ 第90轮·12-U2：叙事-动作一致性冲突
  let notes = [];
  let llmError = null;
  let rounds = 0;
  let storyboardText = '';

  // ── 节点1：parse_macro（确定性）────────────────────────────────
  const parsed = parseBlocks(macro);
  if (!parsed.ok) {
    push('parse_macro', '⚠ ' + parsed.error);
    return {
      ok: false, ir: null, storyboardText, conformanceErrors: [parsed.error],
      continuityErrors, toneErrors: [], rounds, notes, trace, llmError: parsed.error,
    };
  }
  const bd = parsed.blockData;
  const shotTimes = [...new Set((bd.camera || []).map(c => Number(c.time)))].sort((a, b) => a - b);
  push('parse_macro',
    `场景 ${bd.scene?.type || '?'} / 镜头 ${(bd.camera || []).length} / 人物 ${(bd.characters || []).length}`);

  // ── 节点2+3：infer_narrative（LLM）+ build_ir（确定性），可带修复反馈重试 ──
  const timeline = describeBlocks(bd);
  for (let round = 0; round <= maxRepairRounds; round++) {
    const isRepair = round > 0;
    if (isRepair) rounds = round;

    // ── 节点2：infer_narrative ──
    try {
      let user = buildNarrativePrompt(timeline, shotTimes, systemBackground);
      if (isRepair) {
        user += [
          '',
          '【上一轮产物未通过校验 · 定向修正】',
          '下面是校验给出的**真实错误**（这是最好的 prompt，请逐条修正）：',
          ...conformanceErrors.map((e, i) => `conformance ${i + 1}. ${e}`),
          ...continuityErrors.map((e, i) => `continuity ${i + 1}. ${e}`),
          ...toneErrors.map((e, i) => `tone ${i + 1}. ${e}`),
          '',
          '请输出**完整的**修正后 JSON（scene/beats/visualContract/shotNotes 全量，不要解释）：',
        ].join('\n');
      }
      const raw = await llmInvoke('你是情感节拍分析器，只输出 JSON。', user);
      narrative = parseLlmJson(raw);
      if (!narrative) {
        conformanceErrors = ['infer_narrative 未返回可解析 JSON'];
        continuityErrors = [];
        push(isRepair ? `repair_loop#${round}` : 'infer_narrative', '⚠ 无法解析 JSON');
        continue;
      }
      push(isRepair ? `repair_loop#${round}` : 'infer_narrative',
        `节拍 ${(narrative.beats || []).length} / 氛围 ${narrative.scene?.mood || '?'} / 镜头意图 ${(narrative.shotNotes || []).length}`);
    } catch (e) {
      llmError = (e?.error?.code || e?.message || 'llm error').slice(0, 160);
      push(isRepair ? `repair_loop#${round}` : 'infer_narrative', '⚠ 失败：' + llmError);
      break;
    }

    // ── 节点3：build_ir（确定性映射 + 节拍归并）──────────────────
    const rawIR = blockDataToStoryboardIR(bd, narrative);
    // beats 先按 at 升序，再回填 beatIndex（下标稳定性见 assignBeatIndex 注释）
    const beats = (Array.isArray(rawIR.beats) ? rawIR.beats : [])
      .filter(b => b && b.at != null)
      .map(b => ({ at: Number(b.at), emotion: b.emotion, intensity: b.intensity, note: b.note }))
      .sort((a, b) => a.at - b.at);
    rawIR.beats = beats;
    assignBeatIndex(rawIR.shots, beats);

    // ── 节点4：render_storyboard（确定性）────────────────────────
    const r = irToStoryboardText(rawIR);
    notes = r.notes || [];
    mergedIR = rawIR;
    if (!r.ok) {
      conformanceErrors = r.errors && r.errors.length ? r.errors : ['渲染失败（无错误明细）'];
      continuityErrors = [];
      push('render_storyboard', '⚠ ' + conformanceErrors[0]);
      continue;
    }
    storyboardText = r.output;
    conformanceErrors = [];
    push('build_ir', `归一化 ${notes.length} 处 / conformance 通过`);
    push('render_storyboard', `分镜文本长度 ${storyboardText.length}（第71轮起=自由文本行）`);

    // ── 节点5：continuity_check（确定性）────────────────────────
    continuityErrors = continuityCheck(mergedIR);
    push('continuity_check',
      continuityErrors.length === 0 ? '通过（0 错误）' : `⚠ ${continuityErrors.length} 项未过`);

    // ── 节点5b：tone_check（确定性，第90轮·12-U2）──────────────────
    //   宏含战斗动作而叙事层出现宁静词 ⇒ 冲突。冲突进 repair_loop 反馈；
    //   修复轮耗尽仍有冲突 ⇒ ok:false（server 侧降级本地引擎，动作行不受影响）。
    toneErrors = toneConsistencyCheck(mergedIR, bd);
    push('tone_check',
      toneErrors.length === 0 ? '通过（0 冲突）' : `⚠ ${toneErrors[0]}`);

    if (continuityErrors.length === 0 && toneErrors.length === 0) {
      return {
        ok: true, ir: mergedIR, storyboardText, conformanceErrors: [], continuityErrors: [],
        toneErrors: [], rounds, notes, trace, llmError: null,
      };
    }
    // 未过 → repair_loop
  }

  return {
    ok: false, ir: mergedIR, storyboardText, conformanceErrors, continuityErrors, toneErrors,
    rounds, notes, trace, llmError,
  };
}
