/**
 * local/_storyboard-source-annotate.mjs — 3→2「来源还原」后处理（宏 copyOf/lane → 分镜镜头行）
 * ============================================================
 * 背景（第48轮·A05）：
 *   宏是「角色×时间」二维 + 镜头轨；分镜是一维镜头序列。摊平不可免，
 *   但 `cut ... copyOf=n001 lane=2` 这一层的**来源归属**在摊平后被彻底丢掉
 *   ——`translation-agent.js` 的 isCombo 展开段只写 `镜头N/F<lane> (a-bs)：<景别><subject>`，
 *   copyOf / lane 不进文本（实测：输出含 `镜头1/F1..F4`，不含 `copyOf`，也不含原动作 nid）。
 *
 * 本模块定位：**纯后处理**，只读不写。
 *   · 输入：宏原文 + 引擎已产出的分镜文本
 *   · 输出：结构化 sources（不碰分镜文本一个字节）
 *   ⇒ 于是「输出与改前逐字节一致」是构造上成立的，不是靠断言保出来的。
 *
 * 为什么不直接把来源写进分镜行：
 *   `CLI手册/13-分镜格式契约.md` 没有定义来源槽。行尾自加标记（如 `〔copyOf=…〕`）
 *   会落进 `parseShotLine` 的末槽 —— fmt=4 的 match[8]（轨迹）、fmt=3 的 match[7]（轨迹）、
 *   fmt=2 的 match[6]（轨迹），被当成运镜词吞掉（同 `_nid-group.mjs` nid 标注的既有处境）。
 *   那是契约外自加语义。⇒ 契约加槽之前，来源信息只能停在返回值层。
 *
 * 颗粒度（硬约束）：
 *   三帧（首/中/尾）是同一颗粒（一张卡 × 一个 ts/te）的 3 个取样点，不是 3 条来源。
 *   ⇒ sources 的元素粒度是**镜头行**，每条带 copyOf + lane + srcTime，**无任何帧位字段**。
 *   角色 id / lane 数量一律从解析结果取，不写死（`A`/`B`/`1..4` 都不出现在本文件里）。
 */

import { parseMacroLanguage } from '../../macro-system.js?v=202612292140';

/**
 * 组合镜行的形状（唯一耦合点，来自 translation-agent.js `macroToStoryboard` 的 isCombo 展开段）：
 *   `镜头N/F<lane> (<start>-<end>s)：…`
 * 只取「镜头号 + lane + 窗口起点」三样：shotIndex 是下游的锚，lane 是配对键，
 * 窗口起点是区分「同 lane 不同 time」的配对键（否则 F2 会配到别的组）。
 */
const COMBO_ROW_RE = /^镜头(\d+)\s*[/／]\s*F(\d+)\s*[（(](\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\s*s?\s*[)）]/;

/**
 * 时间配对容差。行内时间由 `time.toFixed(1)` 写出（1 位小数），
 * 对回宏里的原时刻最大误差 0.05 ⇒ 容差取 0.05（+浮点余量），不放宽到「同段就算对上」。
 */
const TIME_EPS = 0.05 + 1e-9;

/** 从宏文本抽出「副本镜头」事件（lane>0 的 cut/shot）——与引擎的收编条件同构，不另立口径。 */
function collectCopyEvents(macroText) {
  const bd = parseMacroLanguage(macroText) || {};
  const cams = Array.isArray(bd.camera) ? bd.camera : [];
  const out = [];
  for (const cm of cams) {
    if (!cm || (cm.type !== 'cut' && cm.type !== 'shot')) continue;
    const lane = Number(cm.lane);
    if (!Number.isFinite(lane) || lane <= 0) continue;
    if (typeof cm.time !== 'number' || !Number.isFinite(cm.time)) continue;
    out.push({
      lane,
      copyOf: cm.copyOf != null ? cm.copyOf : null,   // 副本没写 copyOf 时如实为 null，不臆造
      srcTime: cm.time,
    });
  }
  return out;
}

/** 从分镜文本抽出组合镜行（按文档顺序，= 引擎的镜头号顺序）。 */
function collectComboRows(storyboardText) {
  const rows = [];
  const lines = String(storyboardText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(COMBO_ROW_RE);
    if (!m) continue;
    rows.push({ lineIndex: i, shotIndex: Number(m[1]), lane: Number(m[2]), start: parseFloat(m[3]) });
  }
  return rows;
}

/**
 * 宏 + 引擎分镜 → 每个组合镜镜头行的来源（copyOf / lane / srcTime）。
 *
 * 配对规则（确定性，逐行贪心）：
 *   ① 按分镜行文档顺序走；
 *   ② 候选 = 同 lane 且 |宏时刻 − 行内窗口起点| ≤ TIME_EPS 的、尚未被消费的副本事件；
 *   ③ 多个候选时取时间差最小者，仍并列取宏中先出现者。
 *   ⇒ 「同 lane 不同 time」的两条副本各自对上各自那一行，不会串行错位。
 *
 * 不做兜底：宏里有副本、分镜里没对上行的，不进 sources，也不静默——
 * 记进 diagnostics.unmatched，由调用方在 reasoning 里可见。
 *
 * @param {string} macroText 宏原文（与喂给引擎的是同一份）
 * @param {string} storyboardText 引擎产出的分镜文本
 * @returns {{sources: Array<{shotIndex:number,copyOf:(string|null),lane:number,srcTime:number}>,
 *            diagnostics: {macroCopies:number, comboRows:number, matched:number,
 *                          unmatched:Array<{lane:number,copyOf:(string|null),srcTime:number}>}}}
 */
export function annotateStoryboardSources(macroText, storyboardText) {
  const copies = collectCopyEvents(macroText);
  const rows = collectComboRows(storyboardText);
  const used = new Array(copies.length).fill(false);
  const sources = [];

  for (const row of rows) {
    let best = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < copies.length; i++) {
      if (used[i]) continue;
      const c = copies[i];
      if (c.lane !== row.lane) continue;
      const diff = Math.abs(c.srcTime - row.start);
      if (diff > TIME_EPS) continue;
      if (diff < bestDiff) { best = i; bestDiff = diff; }
    }
    if (best < 0) continue;
    used[best] = true;
    sources.push({
      shotIndex: row.shotIndex,
      copyOf: copies[best].copyOf,
      lane: copies[best].lane,
      srcTime: copies[best].srcTime,
    });
  }

  const unmatched = copies
    .map((c, i) => (used[i] ? null : c))
    .filter(Boolean)
    .map(c => ({ lane: c.lane, copyOf: c.copyOf, srcTime: c.srcTime }));

  return {
    sources,
    diagnostics: {
      macroCopies: copies.length,
      comboRows: rows.length,
      matched: sources.length,
      unmatched,
    },
  };
}
