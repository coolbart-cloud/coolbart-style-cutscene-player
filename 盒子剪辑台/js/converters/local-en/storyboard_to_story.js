/**
 * local-en/storyboard_to_story.js — 平行英文算法：分镜 → 故事（本地非 API）
 */
import { isStructuredStoryboard, isFreeformStoryboard } from '../reverse-parse.js';
import { structuredToEnglishStory } from '../lang-en/english-story-ops.mjs';
import { looksLikeEnglishStoryboard } from '../lang-en/storyboard-bridge.mjs';

export function storyboard_to_story(input) {
  const text = String(input || '').trim();
  if (!text) {
    return { output: '', ok: false, errors: ['[local-en] Storyboard input is empty.'], reasoning: { mode: 'empty-input', trace: [], output: '', procedure: { label: 'Parallel English local 2→1' } } };
  }
  if (!looksLikeEnglishStoryboard(text) && !isStructuredStoryboard(text) && !isFreeformStoryboard(text) && !/^\s*镜头\s*\d+/m.test(text)) {
    return {
      output: '', ok: false,
      errors: ['[local-en] Input is not a recognized storyboard (expected "Shot N (start-end s): ..." lines or structured storyboard blocks).'],
      reasoning: { mode: 'cli-reject', trace: [{ name: 'Input format check', goal: 'English storyboard or structured storyboard', summary: 'Rejected' }], output: '', procedure: { label: 'Parallel English local 2→1' }, degradedReason: '' },
    };
  }
  const out = structuredToEnglishStory(text);
  const ok = !!out;
  return {
    output: out,
    ok,
    errors: ok ? [] : ['[local-en] Failed to render a story from the storyboard.'],
    reasoning: {
      mode: ok ? 'local-en-2to1' : 'local-en-error',
      procedure: { label: 'Parallel English local 2→1 (canonical facts → chronological English prose)' },
      trace: [
        { name: 'Storyboard fact extraction', goal: 'Extract scene, cast, ordered action events, shot framing and dialogue', summary: 'Facts extracted' },
        { name: 'English narrative composition', goal: 'Compose natural English paragraphs without camera jargon leaks', summary: ok ? 'Rendered English story' : 'Render failed' },
      ],
      output: out,
      degradedReason: ok ? '' : 'Story render failed',
    },
  };
}
