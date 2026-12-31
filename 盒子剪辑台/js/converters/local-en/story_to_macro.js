/**
 * local-en/story_to_macro.js — 平行英文算法：故事 → 宏（本地非 API，1→2 串 2→3）
 */
import { story_to_storyboard } from './story_to_storyboard.js';
import { storyboard_to_macro } from './storyboard_to_macro.js';

export function story_to_macro(input) {
  const r1 = story_to_storyboard(input);
  if (!r1.ok || !(r1.output || '').trim()) {
    return {
      output: '', intermediate: r1.output || '', ok: false,
      errors: r1.errors || ['[local-en] Story-to-storyboard stage failed.'],
      reasoning: {
        mode: 'local-en-1to3-stage1-failed',
        procedure: { label: 'Parallel English local 1→3' },
        trace: r1.reasoning?.trace || [],
        output: '', degradedReason: (r1.errors || []).join('\n'),
      },
    };
  }
  const r2 = storyboard_to_macro(r1.output);
  return {
    ...r2,
    intermediate: r1.output,
    reasoning: {
      ...r2.reasoning,
      mode: r2.ok ? 'local-en-1to3' : 'local-en-1to3-error',
      procedure: { label: 'Parallel English local 1→3 (story→English storyboard→macro)' },
      trace: [...(r1.reasoning?.trace || []), ...(r2.reasoning?.trace || [])],
    },
  };
}
