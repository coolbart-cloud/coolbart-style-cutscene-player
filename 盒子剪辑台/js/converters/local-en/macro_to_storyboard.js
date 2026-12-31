/**
 * local-en/macro_to_storyboard.js — 平行英文算法：宏 → 分镜（本地非 API）
 */
import { parseMacroLanguage } from '../../macro-system.js';
import { canonicalToEnglishStoryboard } from '../lang-en/storyboard-bridge.mjs';

export function macro_to_storyboard(input) {
  const macro = String(input || '').trim();
  if (!macro) {
    return { output: '', ok: false, errors: ['[local-en] Macro input is empty.'], reasoning: { mode: 'empty-input', trace: [], output: '', procedure: { label: 'Parallel English local 3→2' } } };
  }
  let ok = true;
  try {
    const m = parseMacroLanguage(macro);
    ok = !!(m && ((m.camera && m.camera.length) || (m.characters && m.characters.some(c => c.actions && c.actions.length)) || (m.scene && m.scene.type)));
  } catch (_) { ok = false; }
  if (!ok) {
    return {
      output: '', ok: false,
      errors: ['[local-en] Macro could not be parsed into any scene, character action or camera lines.'],
      reasoning: { mode: 'macro-parse-error', trace: [{ name: 'Macro parse', goal: 'parseMacroLanguage', summary: 'Failed: no valid macro content' }], output: '', procedure: { label: 'Parallel English local 3→2' } },
    };
  }
  const out = canonicalToEnglishStoryboard(macro);
  return {
    output: out,
    ok: true,
    errors: [],
    reasoning: {
      mode: 'local-en-3to2',
      procedure: { label: 'Parallel English local 3→2 (deterministic macro block extraction → English storyboard with canonical macro tails)' },
      trace: [
        { name: 'Macro block extraction', goal: 'Read scene, character, camera and subtitle blocks', summary: 'Macro blocks parsed' },
        { name: 'English storyboard rendering', goal: 'Render English shot/action labels with exact macro tails', summary: 'Rendered lossless English storyboard' },
      ],
      output: out,
      degradedReason: '',
    },
  };
}
