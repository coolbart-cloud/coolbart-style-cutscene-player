/**
 * storyboard-quality-audit.mjs — 2→3 输入分镜退化审计（第99轮 W3）
 *
 * 职责单一：对输入「分镜脚本文本」做确定性退化检测，只告警不阻断、不改任何文本。
 * 存在的理由：上游 1→2 降级本地规则引擎时，产物会退化为「长对话逐句固定过肩」
 * （857 字样本 39 镜中 36 镜过肩 = 92%）；2→3 仍会忠实翻译成满屏 `shot=ots` 的宏，
 * 并在前端以 mode=llm 成功覆盖上游降级痕迹。本模块让 2→3 明确报告输入质量告警。
 *
 * 口径（纯函数，零 IO，可单测）：
 *   · 镜头行：以 `镜头N` 开头的行（本地/LLM 分镜共用渲染形态）。
 *   · 过肩行：镜头行含 `过肩镜头`。
 *   · 触发：shots >= 10 且 otsRatio >= 0.6 → OTS_SATURATION 告警。
 *   · 空串/无镜头行：shots=0、ots=0、degraded=false（不抛错）。
 */

/** 告警码常量（单一真源，判据与消费方共用）。 */
export const STORYBOARD_QUALITY_CODES = Object.freeze({
  OTS_SATURATION: 'OTS_SATURATION',
});

/** 阈值（导出供判据锚定）。 */
export const STORYBOARD_QUALITY_THRESHOLDS = Object.freeze({
  minShots: 10,
  maxOtsRatio: 0.6,
});

/**
 * @param {string} storyboardText 分镜脚本原文
 * @returns {{shots:number, ots:number, otsRatio:number, degraded:boolean,
 *   warnings:Array<{code:string, detail:string}>}}
 */
export function auditStoryboardInput(storyboardText) {
  const lines = String(storyboardText == null ? '' : storyboardText).split(/\r?\n/);
  const shotLines = lines.filter(l => /^\s*镜头\s*\d+/.test(l));
  const shots = shotLines.length;
  const ots = shotLines.filter(l => /过肩镜头/.test(l)).length;
  const otsRatio = shots ? Math.round((ots / shots) * 100) / 100 : 0;
  const warnings = [];
  if (shots >= STORYBOARD_QUALITY_THRESHOLDS.minShots
    && otsRatio >= STORYBOARD_QUALITY_THRESHOLDS.maxOtsRatio) {
    warnings.push({
      code: STORYBOARD_QUALITY_CODES.OTS_SATURATION,
      detail: `${shots} 镜中过肩 ${ots}（${Math.round(otsRatio * 100)}%），景别高度单一，疑似上游本地降级产物`,
    });
  }
  return { shots, ots, otsRatio, degraded: warnings.length > 0, warnings };
}
