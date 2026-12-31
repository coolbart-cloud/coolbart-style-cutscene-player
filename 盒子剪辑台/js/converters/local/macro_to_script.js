/**
 * local/macro_to_script.js — 宏语言→剧本项（S3 逆向回推链的整链包装，17 §4.5）
 * ============================================================
 * 链：宏语言 ──macro_to_storyboard──▶ 分镜 ──storyboard_to_script──▶ 剧本项
 *
 * 本文件把两段串成一键（registry 第 8 条键），供 3→1 按钮指向。
 * facts 从宏原文直接取（blockDataToFacts 比中间分镜更精确：at/强度/时长是宏的一手数据）。
 */
import { macro_to_storyboard } from './macro_to_storyboard.js?v=202612292140';
import { storyboard_to_script } from './storyboard_to_script.js?v=202612292140';

export function macro_to_script(input, opts) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：宏语言不能为空'], reasoning: {} };
  }
  const sb = macro_to_storyboard(input);
  if (!sb.ok) {
    return {
      output: '',
      ok: false,
      errors: sb.errors && sb.errors.length ? sb.errors : ['[local] 宏→分镜（链第一段）未产出'],
      reasoning: sb.reasoning || {},
    };
  }
  // 链第二段：分镜 → 剧本项；factsText 传宏原文（一手事实）；seqMap 透传（服务端并发路径）
  const r = storyboard_to_script(sb.output, {
    factsText: input,
    seqMap: opts && 'seqMap' in opts ? opts.seqMap : undefined,
  });
  return {
    ...r,
    // ★ 第26轮流向核对：整链跨级（3→1）与 story_to_macro 对称，中间分镜必须透出，
    //   _convertWindow 的 intermediate 回填才会更新窗口2（用户约定：分镜在正向与逆向都被更新）。
    intermediate: sb.output || '',
    reasoning: {
      ...(r.reasoning || {}),
      chain: 'macro_to_storyboard → storyboard_to_script',
    },
  };
}
