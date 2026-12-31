/**
 * local-en/storyboard_to_macro.js — 平行英文算法：分镜 → 宏（本地非 API）
 *
 * 平行边界：输入英文分镜（含 `::` 规范尾注或纯英文自由行）→ 英文桥回正为规范五区块 →
 * 同一 CLI storyboardToMacro + lint 门禁 + 共享 runMacroExitPostProcess / W10 战斗后处理。
 * 中文版 local/storyboard_to_macro.js 保持零改动。
 */
import { storyboardToMacroText, lintMacro } from '../../../lib/cli-core.mjs';
import { isStructuredStoryboard, isFreeformStoryboard } from '../reverse-parse.js';
import { runMacroExitPostProcess } from '../macro-exit-contract.mjs';
import { applyCombatExitPostProcess, extractCombatFactsFromStoryboard } from '../../narrative/combat-facts.mjs';
import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20 } from '../../node-registry.js';
import { parseMacroLanguage } from '../../macro-system.js';
import { applyLocalWardrobe } from '../local/_cast-wardrobe.mjs';
import { englishStoryboardToStructured, looksLikeEnglishStoryboard } from '../lang-en/storyboard-bridge.mjs';
import { actionCnLabel, shotMacroToEnLabel } from '../lang-en/lexicon-en.mjs';

/** 从规范分镜构造中文动作注解辅助文本，使既有中文格斗事实抽取器识别英文输入的攻守动作 */
function buildCombatAuxText(structured) {
  const macro = parseMacroLanguage(structured);
  const items = [];
  for (const ch of (macro.characters || [])) {
    for (const a of (ch.actions || [])) items.push({ t: Number(a.time) || 0, id: ch.id, type: a.type });
  }
  items.sort((a, b) => a.t - b.t);
  if (!items.length) return '';
  const lines = [];
  let bucket = [];
  let bucketStart = items[0].t;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (bucket.length && it.t - bucketStart > 2.5) {
      lines.push(`镜头${lines.length + 1} (${bucketStart.toFixed(1)}-${it.t.toFixed(1)}s)：中景 | 距离5 | ${bucket.join('，')}`);
      bucket = []; bucketStart = it.t;
    }
    bucket.push(`${it.id}${actionCnLabel(it.type)}`);
  }
  if (bucket.length) lines.push(`镜头${lines.length + 1} (${bucketStart.toFixed(1)}-59.0s)：中景 | 距离5 | ${bucket.join('，')}`);
  return lines.join('\n');
}

export function storyboard_to_macro(input) {
  const text = String(input || '');
  const enLike = looksLikeEnglishStoryboard(text);
  const structLike = isStructuredStoryboard(text) || isFreeformStoryboard(text) || /^\s*镜头\s*\d+/m.test(text);
  if (!enLike && !structLike) {
    return {
      output: '', ok: false,
      errors: ['[local-en] Input does not look like a storyboard: expected English lines such as "Shot 1 (0-3s): ..." or structured [场景]/[镜头] blocks.'],
      reasoning: {
        mode: 'cli-reject',
        procedure: { label: 'English storyboard input gate (parallel local-en)' },
        trace: [{ name: 'Input format check', goal: 'English storyboard lines or structured storyboard blocks', summary: 'Rejected: not a recognized storyboard format' }],
        output: '', degradedReason: '',
      },
    };
  }

  const structured = englishStoryboardToStructured(text);
  const result = storyboardToMacroText(structured);
  const ok = result.code === 0;
  let output = ok ? result.stdout : '';
  let errors = ok ? [] : (result.stderr || '').split('\n').map(s => s.trim()).filter(Boolean).map(e => `[lint] ${e}`);

  const auxCombatText = buildCombatAuxText(structured);
  let coverageIdentity = null;
  let wardrobeTrace = null;
  let wardrobeWarnings = [];
  let carrierNotes = [];
  let exitContract = null;
  let combatDiag = null;

  if (ok) {
    const exit = runMacroExitPostProcess(output, {
      profile: 'local-storyboard',
      anchorSource: structured,
      // 规范镜头行已内联携带 anchor=；此适配器负责确认并回执（合同要求该步骤必须有适配器）
      anchorInject: (mText) => ({ text: mText, injected: 0, anchor: null, warnings: [], unknownLabels: [] }),
      wardrobeApply: (t) => applyLocalWardrobe(t, { storyboardText: structured }),
    });
    output = exit.text;
    carrierNotes = exit.notes.dialogue || [];
    wardrobeTrace = exit.wardrobeTrace;
    wardrobeWarnings = exit.warnings.wardrobe || [];
    exitContract = {
      schema: exit.schema, profile: exit.profile, ok: exit.ok, failedStage: exit.failedStage,
      violations: exit.violations,
      steps: (exit.steps || []).map((s) => ({ name: s.name, status: s.status })),
    };
    if (!exit.ok) {
      const postErrs = exit.lintErrors.length ? exit.lintErrors : exit.violations.map((v) => v.message);
      return {
        output: '', ok: false,
        errors: ['[local-en] Post-processing lint failed (nid/group/wardrobe):', ...postErrs],
        exitContract,
        reasoning: {
          mode: 'post-lint-error', procedure: { label: 'Parallel English post-processing' },
          trace: [{ name: 'Post-processing gate', goal: 'Exit contract lint', summary: 'Failed: lint errors remain' }],
          output: '', degradedReason: postErrs.join('\n'),
        },
      };
    }
    try {
      const cOut = applyCombatExitPostProcess(output, {
        storyboardText: auxCombatText || structured,
        factsResult: extractCombatFactsFromStoryboard(auxCombatText || structured),
        lintFn: lintMacro,
      });
      output = cOut.text;
      combatDiag = cOut;
    } catch (e) {
      combatDiag = { combatFacts: null, combatRelations: [], combatWarnings: [{ code: 'combat-diagnostics-failed', message: String(e?.message || e) }], combatDiagnostics: {} };
    }
  }

  return {
    output,
    ok,
    errors,
    warnings: wardrobeWarnings,
    ...(exitContract ? { exitContract } : {}),
    ...(combatDiag ? {
      combatFacts: combatDiag.combatFacts, combatRelations: combatDiag.combatRelations,
      combatWarnings: combatDiag.combatWarnings, combatDiagnostics: combatDiag.combatDiagnostics,
    } : {}),
    ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
    reasoning: {
      mode: ok ? 'cli-local-en' : 'cli-error-local-en',
      procedure: { label: 'Parallel English local engine (bridge → storyboardToMacro → lint → shared exit contract)' },
      trace: [
        { name: 'English storyboard mapping', goal: 'englishStoryboardToStructured', summary: 'Canonical 5-block storyboard reconstructed (English labels + canonical macro lines)' },
        { name: 'Storyboard-to-macro synthesis', goal: 'storyboardToMacro + lintMacro', summary: ok ? 'Passed' : `Failed (${errors.length} errors)` },
        ...(wardrobeTrace ? [{ name: 'Character wardrobe', goal: 'Skin & garment assignment', summary: `Updated ${wardrobeTrace.changed.length} character identity line(s)` }] : []),
        { name: 'Dialogue carrier calibration', goal: 'Action carrier duration / talk completion', summary: carrierNotes.length ? 'Adjusted carrier actions where needed' : 'No adjustment needed' },
      ],
      output,
      ...(wardrobeTrace ? { wardrobe: wardrobeTrace } : {}),
      degradedReason: ok ? '' : errors.join('\n'),
    },
  };
}
