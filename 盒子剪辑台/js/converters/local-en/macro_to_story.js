/**
 * local-en/macro_to_story.js — 平行英文算法：宏 → 故事（本地非 API，3→2 串 2→1）
 */
import { macro_to_storyboard } from './macro_to_storyboard.js';
import { storyboard_to_story } from './storyboard_to_story.js';

export function macro_to_story(input) {
  const r1 = macro_to_storyboard(input);
  if (!r1.ok || !(r1.output || '').trim()) {
    return {
      output: '', intermediate: r1.output || '', ok: false,
      errors: r1.errors || ['[local-en] Macro-to-storyboard stage failed.'],
      reasoning: {
        mode: 'local-en-3to1-stage1-failed',
        procedure: { label: 'Parallel English local 3→1' },
        trace: r1.reasoning?.trace || [], output: '', degradedReason: (r1.errors || []).join('\n'),
      },
    };
  }
  const r2 = storyboard_to_story(r1.output);
  return {
    ...r2,
    intermediate: r1.output,
    reasoning: {
      ...r2.reasoning,
      mode: r2.ok ? 'local-en-3to1' : 'local-en-3to1-error',
      procedure: { label: 'Parallel English local 3→1 (macro→English storyboard→English story)' },
      trace: [...(r1.reasoning?.trace || []), ...(r2.reasoning?.trace || [])],
    },
  };
}
