/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/03-故事转宏-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * 本地转换器：故事(1) → 宏语言(3)（跳级）
 *
 * r243 方向2 · 拆两段复用 2→3 富规划器：
 *   第一段 story→storyboard（engine 分析，产出中间分镜，含动作描述/景别/视角/距离/轨迹）；
 *   第二段 storyboard→macro 不再走 engine.convert 的「关键词重建」通用动作行
 *   （该路径把 intensity 一律压成 1.0、丢失 face target/精细 intensity/走线路径），
 *   改为直接复用 2→3 的确定性规划器 storyboardToMacroText（cli-core，含 lint 硬门禁），
 *   使中间分镜里的社交/位移动作参数（face target、intensity、walk path）真正传递到宏。
 *
 * ★ 第P0轮（本轮）· 补调度(relation)/器械(support) 字段产出：
 *   第一段 translationEngine.convert 产出的中间分镜**不含器械词/调度词**
 *   （同 story_to_storyboard.js 的根因），直接喂给第二段 storyboardToMacroText ⇒
 *   parseShotLine 的 matchSupportFromText / matchRelationFromText 在 desc 段落空 ⇒
 *   宏的 support=/relation= 永远为空。
 *
 *   修法：在第一段产出的中间分镜上应用 injectCinematicVocab（与 story_to_storyboard.js
 *   同一注入函数、同一情绪基调规则），再传给第二段。这样宏产出就会带上
 *   support=xxx relation=xxx 字段。
 */

import { translationEngine } from '../../translation-engine.js?v=202612292140';
import { storyboardToMacroText } from '../../../lib/cli-core.mjs?v=202612292140';
import { injectCinematicVocab } from './story_to_storyboard.js?v=202612292140';
import { ANCHOR_GROUPS, resolveAnchorsInFramingCue, defaultAnchorForShot } from '../../cinematic-grammar.js?v=202612292140';
import { applyLocalWardrobe } from './_cast-wardrobe.mjs?v=202612292140';
// WP16-D：文本出口后处理（nid/group/覆盖/孤lane/走位随行/重定时/极远景/故事锚点/衣橱/复检）统一走共享合同执行器。
import { runMacroExitPostProcess } from '../macro-exit-contract.mjs?v=202612292140';
import { buildCombatConversionDiagnostics, applyCombatExitPostProcess } from '../../narrative/combat-facts.mjs?v=202612292140';

// ★ 第65轮（07号工单 §6-4）：特写族镜头行识别正则提为模块顶层 export。
//   消费方：本文件 _injectAnchorIntoMacro + storyboard_to_macro.js 的分镜锚点回推。
//   同一概念一份正则，不建第二份。景别大小写都要认：2→3 静态行写小写宏键（close_up），
//   汇流副本写大写规范名（CLOSE_UP）。
export const CLOSE_SHOT_RE = /\bshot=(extreme_close_up|extreme_closeup|extreme_close|close_up|closeup|close)\b/i;

/**
 * ★ 第36轮·工单L5：故事级锚点 → 宏特写行的 `anchor=`。
 *
 * 为什么做在宏产物边界，而不是分镜行（原方案在 1→2 分镜上注入，实测是死代码）：
 *   1→2 本地的景别规划只产出 远景/大远景/过肩，**特写族为 0**（三次实测，见工单 §6），
 *   所以「往特写行注入」永远不触发；而 1→3 的第二段（2→3 富规划器）会给交锋/反应
 *   生成 CLOSE_UP。锚点信号（故事里的部位词）在这一步还拿得到，是唯一真实落点。
 *
 * 三条约束（宁可少注入，不制造错配）：
 *   ① 故事**单一锚点**才注入；多个不同部位词 = 歧义，不猜。
 *   ② 只给特写族镜头（close/close_up/extreme_close）补；wide/medium 不补（整身已在画里，锚点无意义）。
 *   ③ 已有 anchor= 的行不动（显式优先）。
 *
 * @param {string} macro 宏语言文本
 * @param {string} story 原始故事
 * @returns {{text:string, injected:number, anchor:string|null, warnings:string[]}}
 */
function _injectAnchorIntoMacro(macro, story) {
  const warnings = [];
  // ★ 第37轮·工单L2：作用域改为「取景指令的宾语窗口」+ 具体优先。
  //   旧实现（第36轮）是整句扫 ANCHOR_LEXICON：
  //     ·「镜头特写他的眼睛，握紧右拳」→ 命中 head/right_hand/hands ⇒ 歧义门 ⇒ 正确的 head 被丢掉；
  //     ·「镜头对准他的右手」→ right_hand + hands（泛称包含）⇒ 同样作废。
  //   改为 resolveAnchorsInFramingCue 后，窗口停在逗号（「他的眼睛」），并让泛称让位于具体。
  const ids = new Set(resolveAnchorsInFramingCue(story));
  if (ids.size === 0) return { text: macro, injected: 0, anchor: null, warnings };
  if (ids.size > 1) {
    warnings.push(`故事取景指令里含多个部位（${[...ids].join('、')}），锚点不自动注入（歧义不猜）`);
    return { text: macro, injected: 0, anchor: null, warnings };
  }
  const anchorId = [...ids][0];
  // 景别大小写都要认：2→3 静态行写小写宏键（close_up），汇流副本写大写规范名（CLOSE_UP）。
  // ★ 第65轮（07号工单 §6-4）：正则本体提为模块顶层 export（见本文件头部），函数内引用。
  let injected = 0;
  let inCamera = false;
  const out = String(macro).split('\n').map((line) => {
    const tl = line.trim();
    if (tl.startsWith('[') && tl.endsWith(']')) { inCamera = /镜头/.test(tl); return line; }
    if (!inCamera || !/^\d/.test(tl)) return line;
    if (!/^\d+(?:\.\d+)?:\s*(?:cut|shot)\b/.test(tl)) return line;
    if (!CLOSE_SHOT_RE.test(tl)) return line;
    // ★ 第101轮 W2：默认锚点兼容——行内已有 anchor=X 时，仅当 X 等于该景别的默认锚点
    //   （生成端 W2 写的 SHOT_DEFAULT_ANCHOR）才允许被本处显式部位词覆盖；其它已写锚点尊重原值。
    const curA = tl.match(/\banchor\s*=\s*([\w-]+)/);
    if (curA) {
      const shotTok = tl.match(/\bshot\s*=\s*([^\s,;]+)/);
      const defA = shotTok ? defaultAnchorForShot(shotTok[1]) : null;
      if (!defA || curA[1] !== defA) return line;
      injected += 1;
      return line.replace(/\s+anchor=[\w-]+/, ` anchor=${anchorId}`);
    }
    injected += 1;
    return `${line.replace(/\s+$/, '')} anchor=${anchorId}`;
  });
  if (injected === 0) warnings.push(`故事含部位词（${ANCHOR_GROUPS[anchorId].label}）但宏无特写族镜头，锚点未注入`);
  return { text: out.join('\n'), injected, anchor: injected ? anchorId : null, warnings };
}

export function story_to_macro(input) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：故事描述不能为空'], reasoning: {} };
  }

  // 第一段：故事 → 分镜（保留分析过程与中间产物）
  const r1 = translationEngine.convert('story', 'storyboard', input);
  if (!(r1.output || '').trim()) {
    return {
      output: '', ok: false,
      errors: ['[local] 第一段失败：故事→分镜未产出中间分镜，无法继续转宏'],
      intermediate: '', reasoning: r1.reasoning,
    };
  }

  // ★ 本轮新增：对中间分镜注入器械/调度词，使第二段 parseShotLine 能命中
  const enhancedShot = injectCinematicVocab(r1.output, input);

  // 第二段：分镜 → 宏（复用 2→3 富规划器 + lint 硬门禁，不做静默降级）
  const leg2 = storyboardToMacroText(enhancedShot);
  if (leg2.code !== 0) {
    return {
      output: '', ok: false,
      errors: [leg2.stderr || '[local] 第二段失败：分镜→macro 未通过 lint'],
      intermediate: enhancedShot,
      reasoning: r1.reasoning,
    };
  }

  // ★ WP16-D：文本出口后处理收口到共享合同执行器（profile=local-story）。
  //   原先前内联的 对白承载 → nid → group 副本 → 机位覆盖反查 → 孤 lane → 走位随行 → 副本驻留重定时
  //   → 极远景 → 故事锚点回推 → 本地衣橱 → 复检 lint 与 2→3 同序，由 MACRO_EXIT_PROFILES['local-story']
  //   单一顺序真源驱动；入口差异仅为适配器：故事锚点推断 _injectAnchorIntoMacro + 本地衣橱（带故事原文）。
  const exit = runMacroExitPostProcess(leg2.stdout || '', {
    profile: 'local-story',
    anchorSource: input,
    anchorInject: _injectAnchorIntoMacro,
    wardrobeApply: (t) => applyLocalWardrobe(t, { storyText: input, storyboardText: enhancedShot }),
  });
  let finalMacro = exit.text;
  const anchorInject = {
    anchor: exit.notes.anchor?.anchor || null,
    injected: exit.notes.anchor?.injected || 0,
    warnings: exit.warnings.anchor || [],
  };
  const wardrobeTrace = exit.wardrobeTrace;
  const wardrobeWarnings = exit.warnings.wardrobe || [];
  const exitContract = {
    schema: exit.schema,
    profile: exit.profile,
    ok: exit.ok,
    failedStage: exit.failedStage,
    violations: exit.violations,
    steps: (exit.steps || []).map((step) => ({ name: step.name, status: step.status })),
  };

  if (!exit.ok) {
    const postErrs = exit.lintErrors.length ? exit.lintErrors : exit.violations.map((v) => v.message);
    return {
      output: '', ok: false,
      errors: ['[local] 后处理（nid/group注入）后 lint 未通过：', ...postErrs],
      intermediate: enhancedShot,
      exitContract,
      reasoning: r1.reasoning,
    };
  }

  // WP21-W10-4：故事层攻守事实 + 最终宏节点反推的 W10 关系提案 + 接近走位诊断（随结果透出，供主页→播放器交接）
  let combatDiag = null;
  try {
    combatDiag = applyCombatExitPostProcess(finalMacro, { storyText: input, storyboardText: enhancedShot });
    if (combatDiag?.text) finalMacro = combatDiag.text;
  } catch (e) {
    combatDiag = {
      combatFacts: null, combatRelations: [], combatWarnings: [{ code: 'combat-diagnostics-failed', message: String((e && e.message) || e) }],
      combatDiagnostics: { error: String((e && e.message) || e) },
    };
  }
  const combatWarningTexts = (combatDiag.combatWarnings || []).map((w) => `[战斗关系] ${w.message || w.code}`);

  return {
    output: finalMacro,
    ok: true,
    errors: [],
    warnings: [...exit.warnings.orphan, ...exit.warnings.coverage, ...anchorInject.warnings, ...wardrobeWarnings, ...combatWarningTexts],
    intermediate: enhancedShot,
    exitContract,
    ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
    combatFacts: combatDiag.combatFacts,
    combatRelations: combatDiag.combatRelations,
    combatWarnings: combatDiag.combatWarnings,
    combatDiagnostics: combatDiag.combatDiagnostics,
    reasoning: {
      mode: r1.reasoning?.mode,
      procedure: { label: '故事 → 宏（经分镜中转，第二段复用 2→3 富规划器 + nid/group后处理 + W5d衣橱）' },
      trace: [
        ...(r1.reasoning?.trace || []),
        ...(wardrobeTrace ? [{ name: '角色衣橱', goal: '故事/分镜身份识别 → MC 皮肤与 garment 归属', summary: `写入 ${wardrobeTrace.changed.length} 个角色身份行` }] : []),
        ...(combatDiag.combatFacts ? [{ name: '攻守事实', goal: '显式武器攻防子句 → 角色/招式/目标事实', summary: `事实 ${combatDiag.combatFacts.factCount} 条 · 关系 ${(combatDiag.combatRelations || []).length} 条${combatDiag.combatFacts.ambiguous ? ' · ambiguous' : ''}` }] : []),
      ],
      analysis: r1.reasoning?.analysis || {},
      output: finalMacro,
      combatFacts: combatDiag.combatFacts,
      combatRelations: combatDiag.combatRelations,
      ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
      ...(anchorInject.anchor
        ? { anchor: { id: anchorInject.anchor, injected: anchorInject.injected } } : {}),
    },
  };
}
