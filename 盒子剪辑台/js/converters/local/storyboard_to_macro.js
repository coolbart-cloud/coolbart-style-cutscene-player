/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/07-分镜转宏-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/storyboard_to_macro.js — 分镜→宏（本地确定性算法 + CLI lint 门禁）
 *
 * 说明：与其它 local 文件不同，此方向历史上走 CLI 完整工作流
 * （lib/cli-core.mjs 的 storyboardToMacroText = storyboardToMacro + lintMacro 硬门禁），
 * 保证主页产出与 CLI 一致。这里保留该链路，输出带 ok/errors 供门禁判定。
 */
import { storyboardToMacroText, lintMacro } from '../../../lib/cli-core.mjs?v=202612292140';
import { isStructuredStoryboard, isFreeformStoryboard } from '../reverse-parse.js?v=202612292140';
// WP16-D：文本出口后处理（nid/group/覆盖/孤lane/走位随行/重定时/极远景/锚点/衣橱/复检）统一走共享合同执行器。
import { runMacroExitPostProcess } from '../macro-exit-contract.mjs?v=202612292140';
import { applyCombatExitPostProcess, extractCombatFactsFromStoryboard } from '../../narrative/combat-facts.mjs?v=202612292140';
import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20 } from '../../node-registry.js?v=202612292140';
import { matchSupportFromText, matchRelationFromText, ANCHOR_GROUPS, defaultAnchorForShot } from '../../cinematic-grammar.js?v=202612292140';
import { CLOSE_SHOT_RE } from './story_to_macro.js?v=202612292140';
import { parseShotLine } from '../../translation-agent.js?v=202612292140';
import { parseMacroLanguage } from '../../macro-system.js?v=202612292140';
import {
  buildCoverageIdentity,
  flattenMacroActions,
  flattenMacroCameras,
} from './_coverage-identity.mjs?v=202612292140';
import { applyLocalWardrobe } from './_cast-wardrobe.mjs?v=202612292140';

// ★ 第65轮（07号工单 §6-4）：分镜「锚点=X」→ 宏特写族行 anchor=X 的回推。
//   一手数据在分镜里（1→2 写入「锚点=头」），2→3 回推时 parseShotLine 不认识这个槽位，
//   它随动作描述一起被丢 ⇒ 宏里特写行没有 anchor，1→3（从故事原文推断）却有 ⇒
//   两路产物锚点不对称（工单 §2 的 6 行差异）。修法：从输入分镜提取全部「锚点=」label，
//   经 ANCHOR_GROUPS 反查 id；恰好一个 id ⇒ 对全部特写族行补 anchor=（副本行同为特写族，
//   一起带上）⇒ 「特写行与副本行锚点要么都有要么都没有」。零个不动；多个（分镜里出现
//   两种部位）不猜，跳过注入 —— 与 1→3 的「歧义不注入」同口径。
function _anchorFromStoryboard(storyboardText) {
  const labels = [];
  for (const m of String(storyboardText || '').matchAll(/锚点\s*=\s*([^\s（(，,|→]+)/g)) {
    const label = m[1].trim();
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (!labels.length) return { ids: [], labels };
  const ids = [];
  for (const label of labels) {
    for (const [id, g] of Object.entries(ANCHOR_GROUPS)) {
      if (g.label === label && !ids.includes(id)) ids.push(id);
    }
  }
  return { ids, labels };
}

function _injectAnchorFromStoryboard(macro, storyboardText) {
  const { ids, labels } = _anchorFromStoryboard(storyboardText);
  if (!ids.length) {
    // 分镜写了「锚点=」但反查不到 ANCHOR_GROUPS 的 label ⇒ 值不认识，不猜，原样不动
    return { text: macro, injected: 0, anchor: null, unknownLabels: labels };
  }
  if (ids.length > 1) return { text: macro, injected: 0, anchor: null, unknownLabels: [] };
  const anchorId = ids[0];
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
  return { text: out.join('\n'), injected, anchor: injected ? anchorId : null, unknownLabels: [] };
}

// 第106轮 W2b：只读覆盖身份对账。任何异常都不能反向改变已通过 lint 的宏文本。
function _coverageIdentityFromConversion(storyboardText, macroText) {
  try {
    const windows = String(storyboardText || '')
      .split(/\r?\n/)
      .filter((line) => /^\s*镜头\s*\d+\s*[（(]/.test(line))
      .map((line) => parseShotLine(line))
      .filter((p) => p && p.sliceIndex != null && p.sliceTotal != null)
      .map((p) => ({
        shotNo: p.shotNo,
        startT: p.startT,
        endT: p.endT,
        actionDuration: p.actionDuration,
        sliceIndex: p.sliceIndex,
        sliceTotal: p.sliceTotal,
        covers: p.deepKeys?.covers || '',
        desc: p.desc || '',
      }));
    const parsed = parseMacroLanguage(macroText);
    return buildCoverageIdentity({
      windows,
      actions: flattenMacroActions(parsed),
      cameras: flattenMacroCameras(parsed),
    });
  } catch (e) {
    return {
      mode: 'identity-parse-error',
      groups: [],
      issues: [{ code: 'identity_parse_error', severity: 'warning', message: e.message }],
      counts: {},
    };
  }
}

export function storyboard_to_macro(input) {
  const text = String(input || '');
  // ★ 第223轮·输入格式门禁（E 类）：此前**无任何格式校验** ——
  //   实测「这不是分镜，随便一段文字」→ ok=true 且产出含 `0.5: walk path=…` 的默认宏
  //   （lint 只查语法、不查语义 ⇒ **静默产垃圾**，违反第214轮「不允许静默失败」纪律）。
  // ★ 第227轮（C-2）：判据改从 `reverse-parse.js` 的单一真值源 import
  //   （原为本文件内联正则，与 translation-engine.js:319 / translation-agent.js:1242 三份口径不一致）。
  const looksStructured = isStructuredStoryboard(text);
  const looksFreeform = isFreeformStoryboard(text);
  if (!looksStructured && !looksFreeform) {
    return {
      output: '',
      ok: false,
      errors: ['[local] 输入不像分镜脚本：既非结构化五区块（缺 [场景] + [人物A]），也无「镜头N (…)」行'],
      reasoning: {
        mode: 'cli-reject',
        procedure: { label: '输入格式门禁（第223轮新增）' },
        trace: [{ name: '输入格式门禁', goal: '结构化五区块 或 自由文本镜头行', summary: '⚠ 均不满足，拒绝转换' }],
        output: '',
        degradedReason: '',
      },
    };
  }
  const result = storyboardToMacroText(input);
  const ok = result.code === 0;
  let output = ok ? result.stdout : '';
  let coverageIdentity = null;
  let wardrobeTrace = null;
  let wardrobeWarnings = [];
  let carrierNotes = [];
  let exitContract = null;
  let combatDiag = null;
  let errors = ok
    ? []
    : (result.stderr || '').split('\n').map(s => s.trim()).filter(Boolean);

  // ★ WP16-D：文本出口后处理收口到共享合同执行器（profile=local-storyboard）。
  //   原先此处内联的 normalizeLocalDialogueCarriers → annotateMacroWithNids → injectGroupCopiesIntoMacro
  //   → ensureCameraCoverageForAllActions → normalizeOrphanLaneLines → autoFollowWalkCuts → retimeLaneDurations
  //   → normalizeExtremeWideFraming → _injectAnchorFromStoryboard → applyLocalWardrobe → 复检 lint 一整串，
  //   现由 MACRO_EXIT_PROFILES['local-storyboard'] 单一顺序真源驱动；入口只提供差异适配器（分镜锚点回推、本地衣橱）。
  if (ok) {
    const exit = runMacroExitPostProcess(output, {
      profile: 'local-storyboard',
      anchorSource: input,
      anchorInject: _injectAnchorFromStoryboard,
      wardrobeApply: (t) => applyLocalWardrobe(t, { storyboardText: text }),
    });
    output = exit.text;
    carrierNotes = exit.notes.dialogue || [];
    wardrobeTrace = exit.wardrobeTrace;
    wardrobeWarnings = exit.warnings.wardrobe || [];
    exitContract = {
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
        output: '',
        ok: false,
        errors: ['[local] 后处理（nid/group/衣橱注入）后 lint 未通过：', ...postErrs],
        exitContract,
        reasoning: {
          mode: 'post-lint-error',
          procedure: { label: '后处理 nid/group/衣橱注入' },
          trace: [],
          output: '',
          degradedReason: postErrs.join('\n'),
        },
      };
    }
    // WP28-3P：在 runMacroExitPostProcess（已补 nid）之后跑共享 W10 战斗出口（接触对齐/走位避让/关系反推），
    // 与本地 1→3、API 1→3、server 2→3 同一实现，不再让本地 2→3 静默 0 关系或跳过对齐。
    try {
      const cOut = applyCombatExitPostProcess(output, { storyboardText: text, factsResult: extractCombatFactsFromStoryboard(text), lintFn: lintMacro });
      output = cOut.text;
      combatDiag = cOut;
      if ((cOut.alignChanged?.length || cOut.walkAdded?.length)) {
        coverageIdentity = null; // 时间已按接触对齐更新，覆盖身份基于新文本重算
      }
    } catch (e) {
      combatDiag = { combatFacts: null, combatRelations: [], combatWarnings: [{ code: 'combat-diagnostics-failed', message: String(e?.message || e) }], combatDiagnostics: {} };
    }
    coverageIdentity = _coverageIdentityFromConversion(text, output);
  }

  // ★ 第89轮（07-K3）：器械·调度覆盖检测 —— lint 只查语法，不查器械/调度覆盖；
  //   上游 01 未注入或手写裸分镜时产出缺这两键（运行时相机不动），旧行为=静默。
  //   检测按两种官方行形分治（反思审查修正：单一正则对两种格式均失准）：
  //   ① 自由文本镜头行「镜头N (…)」——器械/调度是中文括注（（手持·跟随）），
  //     用 cinematic-grammar 的 matchSupport/matchRelation 真源函数判，非 support= 字面量；
  //   ② 结构化五区块动作行「0.0: cut …」——support=/relation= 键值字面量。
  const lines = text.split('\n');
  const freeShotLines = lines.filter(l => /^\s*镜头\s*\d+\s*[（(]/.test(l));
  const structShotLines = lines.filter(l => /^\s*[\d.]+\s*:\s*(cut|shot|move|orbit|follow|rig|group|converge)\b/.test(l));
  const coveredFree = freeShotLines.filter(l => matchSupportFromText(l) !== null || matchRelationFromText(l) !== null);
  const coveredStruct = structShotLines.filter(l => /support=/.test(l) || /relation=/.test(l));
  const totalShots = freeShotLines.length + structShotLines.length;
  const uncovered = totalShots - (coveredFree.length + coveredStruct.length);
  const vocabSummary = totalShots === 0
    ? '未识别到可检测的镜头行（既无「镜头N (…)」行，也无结构化动作行）——覆盖检测未运行，不视为通过'
    : (uncovered === 0
      ? `${totalShots}/${totalShots} 行全覆盖`
      : `⚠ ${uncovered}/${totalShots} 行未带器械·调度词，对应镜头运行时相机保持缺省（不动）`);

  return {
    output,
    ok,
    errors,
    warnings: wardrobeWarnings,
    coverageIdentity,
    ...(exitContract ? { exitContract } : {}),
    ...(combatDiag ? {
      combatFacts: combatDiag.combatFacts,
      combatRelations: combatDiag.combatRelations,
      combatWarnings: combatDiag.combatWarnings,
      combatDiagnostics: combatDiag.combatDiagnostics,
    } : {}),
    ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
    reasoning: {
      mode: ok ? 'cli' : 'cli-error',
      procedure: { label: 'CLI 规则引擎（storyboardToMacro + lint 门禁 + nid/group后处理 + W5d衣橱）' },
      trace: [
        { name: '分镜→宏合成', goal: '规则引擎 storyboardToMacro', summary: ok ? '通过' : '⚠ 转换失败' },
        { name: 'lint 门禁', goal: `${ACTION_TYPE_KEYS.length}动作 / ${CAMERA_TYPE_KEYS.length}镜头 / ${RIG_MOVES_20.length}rig / path 硬判据`, summary: ok ? '通过（0 错误）' : `⚠ ${errors.length} 项未通过` },
        ...(wardrobeTrace ? [{ name: '角色衣橱', goal: '性别/年龄/职业识别 → MC 皮肤与 garment 归属', summary: `写入 ${wardrobeTrace.changed.length} 个角色身份行` }] : []),
        { name: '对白承载校准', goal: '同角色承载动作自然时长 / 缺失补 talk', summary: carrierNotes.length ? carrierNotes.join('；') : '无需调整' },
        { name: '器械·调度覆盖', goal: '镜头行 support/relation 词覆盖检测', summary: vocabSummary },
      ],
      output,
      ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
      degradedReason: ok ? '' : (result.stderr || ''),
    },
  };
}
