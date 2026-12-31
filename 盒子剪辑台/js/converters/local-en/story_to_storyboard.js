/**
 * local-en/story_to_storyboard.js — 平行英文算法：故事 → 分镜（本地非 API）
 */
import { englishStoryToStructured } from '../lang-en/english-story-ops.mjs';
import { canonicalToEnglishStoryboard, englishStoryboardToStructured } from '../lang-en/storyboard-bridge.mjs';

export function story_to_storyboard(input) {
  const text = String(input || '').trim();
  if (!text) {
    return {
      output: '', ok: false,
      errors: ['[local-en] Story input is empty.'],
      reasoning: { mode: 'empty-input', trace: [], output: '', procedure: { label: 'Parallel English local 1→2' }, degradedReason: '' },
    };
  }
  const structured = englishStoryToStructured(text);
  const out = canonicalToEnglishStoryboard(structured);
  const ok = !!out && out.includes('Shot ');
  return {
    output: ok ? out : '',
    ok,
    errors: ok ? [] : ['[local-en] Failed to produce an English storyboard from the story.'],
    reasoning: {
      mode: ok ? 'local-en-1to2' : 'local-en-error',
      procedure: { label: 'Parallel English local 1→2 (lexicon clause parser → canonical IR lines → English storyboard)' },
      trace: [
        { name: 'Scene & cast analysis', goal: 'Recognize scene, lighting, weather and characters from story', summary: 'Scene and cast extracted' },
        { name: 'Action & subtitle planning', goal: 'Segment story clauses, resolve action keys, durations, movement paths and dialogue subtitles', summary: ok ? 'Planned story actions and subtitles' : 'No actions recognized' },
        { name: 'English storyboard render', goal: 'Render English storyboard lines with lossless canonical macro tails', summary: ok ? 'Rendered English storyboard' : 'Render failed' },
      ],
      output: ok ? out : '',
      degradedReason: ok ? '' : 'No storyboard lines produced',
    },
  };
}
