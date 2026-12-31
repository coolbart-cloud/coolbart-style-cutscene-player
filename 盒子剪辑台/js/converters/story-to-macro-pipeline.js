/**
 * story-to-macro-pipeline.js — 「故事 → 分镜 → 宏」跳级组合管线（第218轮）
 * ============================================================
 * 对应按钮 1→3（故事→宏，跳过分镜）。这是「跳级」路径。
 *
 * 存在理由：
 *   「故事→宏」不是新算法，而是**两条已验证正向管线的串联**：
 *       ① 故事 → 分镜   （runStoryboardIrPipeline：beat_analysis → shot_planning → …）
 *       ② 分镜 → 宏     （runMacroIrPipeline：extract_fields → constrain_enums → …）
 *   ⇒ 复用而非重造。本模块只负责**编排与中间产物透出**，不含任何新算法。
 *
 * ★ 中间产物：阶段① 的分镜文本经 `intermediate` 透出，供前端回填窗口2（分镜）。
 *   这是跳级路径与两条主干路径的语义差别，也是 game.js `_convertWindow` 依赖的字段。
 *
 * ★ 纯代码、零 IO：llmInvoke 与 systemBackground 由 server 注入（单测传 mock）。
 *
 * ★ 第48轮·A10：交接处**颗粒一致性断言**（covers ⊇ copyOf）。
 *   存在理由（实读取证）：两段 pipeline 各自 push 自己的 trace，交接处**没有任何校验**——
 *   第一段切镜头、第二段分机位，若两段对「同一张动作卡」的切分对不上，此前**全静默**。
 *   更糟的是 covers 只在 IR 对象里（渲染层无来源槽，13 契约不许表达），copyOf 只在第二段 IR 里，
 *   二者**不在同一个数据结构里**、也不经过同一条文本通道 ⇒ 只能由本模块在交接口亲自比对。
 */

import { runStoryboardIrPipeline } from './storyboard-ir-pipeline.js?v=202612292140';
import { runMacroIrPipeline, buildStoryboardHandoffFacts } from './macro-ir-pipeline.js?v=202612292140';
import { identityFromIRs } from './local/_coverage-identity.mjs?v=202612292140';
import { extractCombatFacts, alignDefenseTimingToContactInMacro, ensureCombatApproachWalkInMacro } from '../narrative/combat-facts.mjs?v=202612292140';

/**
 * 交接处颗粒一致性断言（确定性，零 IO）。
 *
 * 口径（颗粒纪律）：
 *   · 颗粒身份**只有动作卡 id 一种**。首/中/尾三帧是同一颗粒（一张卡 × 一个 ts/te）的 3 个取样点，
 *     本函数只做 id 集合运算，任何帧位/帧序号都不参与比较（也不可能参与：covers/copyOf 只装卡 id）。
 *   · B = 第一段产物 shots[].covers 的并集；A = 第二段产物 camera[] 中 **type=cut 且带 copyOf**
 *     的 copyOf 集合；断言 A ⊆ B。
 *   · **只判 cut**：与 macro-ir.js 的 copyOf 硬校验（validateMacroIR、「带 copyOf 的 cut 必须有
 *     subject」）同口径 —— 镜头身份 (copyOf, lane) 描述的是 cut 副本，其它类型上的 copyOf 不在本断言范围。
 *   · **只做集合比较，不比数量**：一张卡可被多镜覆盖 / 多机位引用，数量天然不等，数量相等不蕴含覆盖。
 *   · **不保底**：差集非空即失败，不 warn、不降级、不「按比例忽略」。
 *
 * @param {object|null} sbIr 第一段产物（storyboard-ir 的 IR 对象，含 shots[].covers）
 * @param {object|null} macIr 第二段产物（macro-ir 的 IR 对象，含 camera[].copyOf）
 * @returns {{ok:boolean, covered:string[], referenced:string[], missing:string[], message:string}}
 *   covered=B / referenced=A / missing=A\B（都保序去重）
 */
export function checkGrainAlignment(sbIr, macIr) {
  // —— B：第一段 shots[].covers 并集 ——
  //   covers 已由 normalizeStoryboardIR 归一（trim+去重+保序）并经 validateStoryboardIR 校验；
  //   此处再 trim/去重只为「比较键」口径统一（不修改产物、不影响零漂移）。
  const covered = [];
  const seenB = new Set();
  for (const s of (Array.isArray(sbIr?.shots) ? sbIr.shots : [])) {
    if (!Array.isArray(s?.covers)) continue;
    for (const v of s.covers) {
      if (typeof v !== 'string') continue;
      const id = v.trim();
      if (!id || seenB.has(id)) continue;
      seenB.add(id);
      covered.push(id);
    }
  }

  // —— A：第二段 camera[] 里 type=cut 且带 copyOf 的复制来源集合 ——
  const referenced = [];
  const seenA = new Set();
  for (const c of (Array.isArray(macIr?.camera) ? macIr.camera : [])) {
    if (!c || c.type !== 'cut') continue;
    if (typeof c.copyOf !== 'string') continue;
    const id = c.copyOf.trim();
    if (!id || seenA.has(id)) continue;
    seenA.add(id);
    referenced.push(id);
  }

  const missing = referenced.filter(id => !seenB.has(id));
  // 第106轮 W2b：在不改变既有集合门禁的前提下，额外区分顺序时间切片与同刻 copy/lane 副本。
  // 无 coverIndex 时返回 mode=no-slice-windows，调用方可忽略；不把来源身份对账升级为新硬失败。
  const coverageIdentity = identityFromIRs(sbIr, macIr);
  if (missing.length > 0) {
    return {
      ok: false, covered, referenced, missing, coverageIdentity,
      message: `交接颗粒不一致：宏 camera[] 的 copyOf 引用了分镜 shots[].covers 未覆盖的动作卡 [${missing.join(', ')}]`
        + `（宏引用 ${referenced.length} 张：${referenced.join(', ')}；分镜覆盖 ${covered.length} 张：${covered.join(', ') || '无'}）。`
        + '含义：这些卡在第二段被当作机位来源（cut 副本自该动作节点），第一段却没有把它声明进任何镜头的 covers'
        + ' ⇒ 两段对同一颗粒的切分对不上，宏引用的节点在分镜侧没有归属。',
    };
  }

  return {
    ok: true, covered, referenced, missing, coverageIdentity,
    message: referenced.length === 0
      ? `宏 camera[] 无 cut 副本（copyOf 0 张）⇒ 断言空成立（分镜 covers 覆盖 ${covered.length} 张卡）`
      : `宏引用的 ${referenced.length} 张动作卡（${referenced.join(', ')}）全部在分镜覆盖集合内（covers ${covered.length} 张）`,
  };
}

/**
 * @param {object} opts
 * @param {string} opts.story 故事描述
 * @param {(system:string,user:string)=>Promise<string>} opts.llmInvoke
 * @param {number} [opts.maxSbRepairRounds=2]
 * @param {number} [opts.maxMacroRepairRounds=3]
 * @param {string} [opts.systemBackground=''] 阶段②（分镜→宏）的契约/few-shot 背景
 * @param {string} [opts.sbSystemBackground=''] 阶段①（故事→分镜）的标准用语/few-shot 背景
 *   ★ 第218轮补：阶段①原样不注入背景（与 1→2 端点修复同源）。
 * @returns {Promise<{ok:boolean, macroText:string, intermediate:string,
 *   errors:string[], trace:Array<{name:string,summary:string}>, llmError:string|null}>}
 */
export async function runStoryToMacroPipeline(opts) {
  const {
    story, llmInvoke,
    maxSbRepairRounds = 2, maxMacroRepairRounds = 3,
    systemBackground = '', sbSystemBackground = '',
    // ★ 第84轮 E4：rules.json rhythm 段，透传给两段做节奏区间回检（缺省不判定）。
    rhythmRules = null,
  } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });

  // ── 阶段①：故事 → 分镜（复用正向主线一管线）─────────────────────
  const sb = await runStoryboardIrPipeline({
    story, llmInvoke, maxRepairRounds: maxSbRepairRounds,
    systemBackground: sbSystemBackground, rhythmRules,
  });
  for (const t of sb.trace) push('① 故事→分镜 · ' + t.name, t.summary);
  const intermediate = sb.storyboardText || '';

  // ★ 第84轮 E4：两段审计/节奏/追溯字段透出（E3 遗留 #3；只读观测，不进门禁）。
  const pickSbAudit = (p) => ({
    characterStates: p?.characterStates || null,
    stateIssues: p?.stateIssues || [],
    coverageIssues: p?.coverageIssues || [],
    otsIssues: p?.otsIssues || [],
    rhythmStats: p?.rhythmStats || null,
    rhythmIssues: p?.rhythmIssues || [],
    decisionTraces: p?.decisionTraces || [],
    contextSummary: p?.contextSummary || null,
  });
  const pickMacAudit = (p) => ({
    characterStates: p?.characterStates || null,
    coverageIssues: p?.coverageIssues || [],
    otsIssues: p?.otsIssues || [],
    rhythmStats: p?.rhythmStats || null,
    rhythmIssues: p?.rhythmIssues || [],
    decisionTraces: p?.decisionTraces || [],
  });

  if (!sb.ok) {
    const errors = [...(sb.conformanceErrors || []), ...(sb.continuityErrors || [])];
    push('① 结论', `⚠ 阶段①未通过（${errors[0] || '未知'}）`);
    return { ok: false, macroText: '', intermediate, errors, trace, llmError: sb.llmError || null,
      failedStage: 'stage1', stageError: errors[0] || '阶段①未通过',
      repairRounds: Number.isFinite(Number(sb.rounds)) ? Number(sb.rounds) : 0,
      sbAudit: pickSbAudit(sb) };
  }
  push('① 结论', `分镜已生成（${intermediate.length} 字），透出为中间产物`);

  // WP21-API-2：阶段①归一后的结构化事实（角色/动作归属/字幕/镜头）作为权威 handoff 传给阶段②，
  //   不再只靠中文分镜文本中转；阶段②会注入 prompt 并做确定性事实核对。
  const handoffFacts = buildStoryboardHandoffFacts(sb.ir);
  push('① 交接', `结构化事实 handoff：角色 ${handoffFacts.characters.length} / 动作 ${handoffFacts.actions.length} / 字幕 ${handoffFacts.subtitles.length} / 镜头 ${handoffFacts.shots.length}`);

  // ── 阶段②：分镜 → 宏（复用正向主线二管线）───────────────────────
  const mac = await runMacroIrPipeline({
    storyboard: intermediate, llmInvoke,
    maxRepairRounds: maxMacroRepairRounds, systemBackground, rhythmRules,
    handoffFacts,
    // WP33：把用户原始故事文本一并交给阶段②战斗出口（防守位移识别/evade 词依赖原句主语，不只靠分镜渲染散文）
    storyText: story,
    // W5c：直接复用第一段 IR 的 looks，避免只依赖分镜文本反解析。
    castCharacters: Array.isArray(sb.ir?.characters) ? sb.ir.characters : null,
  });
  for (const t of mac.trace) push('② 分镜→宏 · ' + t.name, t.summary);
  const macroText = mac.macroText || '';
  const macRounds = Number.isFinite(Number(mac.rounds)) ? Number(mac.rounds) : 0;
  if (!mac.ok) {
    const errors = [...(mac.conformanceErrors || []), ...(mac.lintErrors || [])];
    push('② 结论', `⚠ 阶段②未通过（${errors[0] || '未知'}）`);
    return { ok: false, macroText, intermediate, errors, trace, llmError: mac.llmError || null,
      failedStage: 'stage2', stageError: errors[0] || '阶段②未通过', repairRounds: macRounds,
      handoffFactsSummary: {
        characters: handoffFacts.characters.length, actions: handoffFacts.actions.length,
        subtitles: handoffFacts.subtitles.length, shots: handoffFacts.shots.length,
      },
      handoffFactSummary: mac.handoffFactSummary || '',
      sbAudit: pickSbAudit(sb), macAudit: pickMacAudit(mac) };
  }
  push('② 结论', `宏语言已生成（${macroText.length} 字）`);

  // ── 交接处：颗粒一致性断言（第48轮·A10）────────────────────────────
  //   两段 pipeline 各自只对自己的 IR 负责，交接过去的是**文本**（intermediate），
  //   而 covers 不在文本里（渲染层无来源槽）、copyOf 只在第二段 IR 里 ⇒ 只能在两个 IR 对象上交接口比对。
  //   零漂移：只在通过时多一条 trace；macroText / intermediate 一个字节都不动。
  const grain = checkGrainAlignment(sb.ir, mac.ir);
  if (!grain.ok) {
    push('交接断言（covers ⊇ copyOf）', `⚠ ${grain.missing.length} 张卡越界：${grain.missing.join(', ')}`);
    // 显式失败：不 warn、不忽略、不降级返回 ok:true（红线 3）。
    return { ok: false, macroText, intermediate, errors: [grain.message], trace, llmError: null,
      failedStage: 'handoff', stageError: grain.message, repairRounds: macRounds,
      handoffFactsSummary: {
        characters: handoffFacts.characters.length, actions: handoffFacts.actions.length,
        subtitles: handoffFacts.subtitles.length, shots: handoffFacts.shots.length,
      },
      handoffFactSummary: mac.handoffFactSummary || '',
      sbAudit: pickSbAudit(sb), macAudit: pickMacAudit(mac) };
  }
  push('交接断言（covers ⊇ copyOf）', grain.message);

  // WP33：战斗出口后处理已在 runMacroIrPipeline 内部以同一 factsResult/storyText/lintFn 单次完成，
  // 此处直接复用 mac 的结果（旧实现串联跑第 2 遍，且再回 server 跑第 3 遍，多遍之间 factsResult 不同源导致关系漂移）。

  return { ok: true, macroText, intermediate, errors: [], trace, llmError: null, handoffFacts,
    ...(mac.combatRelations !== undefined ? {
      combatFacts: mac.combatFacts || null,
      combatRelations: mac.combatRelations || [],
      combatWarnings: mac.combatWarnings || [],
      combatDiagnostics: mac.combatDiagnostics || null,
    } : {}),
    failedStage: null, stageError: '', repairRounds: macRounds,
    handoffFactsSummary: {
      characters: handoffFacts.characters.length, actions: handoffFacts.actions.length,
      subtitles: handoffFacts.subtitles.length, shots: handoffFacts.shots.length,
    },
    handoffFactSummary: mac.handoffFactSummary || '',
    wardrobe: mac.wardrobe || null,
    sbAudit: pickSbAudit(sb), macAudit: pickMacAudit(mac) };
}
