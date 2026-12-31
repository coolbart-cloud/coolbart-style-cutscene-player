/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/11-宏转分镜-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/macro_to_storyboard.js — 宏→分镜（本地确定性算法）
 * 桥接现有 translationEngine.convert。
 *
 * ★ 第214轮·补 ok/errors 门禁（原实现不设 ok，空产物会被 registry 判成功 → 静默写空窗口）。
 * ★ 第48轮·A05：在引擎输出之后追加**确定性来源还原**（不改引擎、不改分镜文本）。
 *   3→2 是摊平：宏的 `cut ... copyOf=n001 lane=k` 在分镜里只剩 `镜头N/Fk`，
 *   来源归属全丢（引擎只输出标签，不输出 copyOf / 原动作 nid）。
 *   本层把 (copyOf, lane, srcTime) 按行内窗口起点对回每个组合镜行，以**结构化 sources** 给出。
 *   ⇒ output 仍逐字节等于引擎产物（红线：无副本的宏 output 与改前一致）。
 *   ⇒ 来源进文本需先改 `CLI手册/13-分镜格式契约.md` 加槽位：行尾自加标记会被
 *     parseShotLine 末槽（fmt=4 match[8] / fmt=3 match[7] / fmt=2 match[6]，均为轨迹）
 *     当运镜词吞掉，属契约外自加。详见 `_storyboard-source-annotate.mjs` 头注释。
 */
import { translationEngine } from '../../translation-engine.js?v=202612292140';
import { annotateStoryboardSources } from './_storyboard-source-annotate.mjs?v=202612292140';

export function macro_to_storyboard(input) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：宏语言不能为空'], reasoning: {}, sources: [] };
  }
  const result = translationEngine.convert('macro', 'storyboard', input);
  const out = result.output || '';
  if (!out.trim()) {
    return {
      output: '', ok: false,
      errors: ['[local] 本地规则引擎未产出分镜（macro→storyboard 结果为空）'],
      reasoning: result.reasoning,
      sources: [],
    };
  }
  const ann = annotateStoryboardSources(input, out);
  return {
    output: out,
    ok: true,
    errors: [],
    sources: ann.sources,
    reasoning: ann.diagnostics.macroCopies > 0
      // 只在真有副本时留痕，普通宏的 reasoning 与改前一致
      ? { ...(result.reasoning || {}), sourceAnnotate: ann.diagnostics }
      : result.reasoning,
  };
}
