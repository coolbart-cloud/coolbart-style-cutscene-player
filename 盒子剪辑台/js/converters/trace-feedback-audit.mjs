/**
 * trace-feedback-audit.mjs — 第84轮 E4 · W84-3 跨段上下文 / W84-4 决策追溯与节奏回检 / W84-5 非语法缺陷反馈组装
 * ============================================================================
 * 存在理由（工单-第84轮 F5/F6/F7）：
 *   · 长文本切段后前段角色/场景/最近动作丢失；
 *   · 镜头选择理由只进 trace 散文，无结构化 trigger/映射键/备选机位/时长依据；
 *   · 连续性、覆盖、节奏缺陷不进 repair_loop 反馈，LLM 收不到定向修正。
 *
 * 【纪律】
 *   · 纯代码、零 IO、零 LLM：本模块只观测既有 IR 字段并报项/组包，不替 LLM 猜值、
 *     不补镜头、不回写修改入参 IR；不新增宏 Node 键、不造宏字段。
 *   · 决策四段是追溯记录：无依据字段留空（''），不填默认词；不用理由反推编造镜头。
 *   · 节奏区间数值不手抄：区间由调用方从 rules.json rhythm 段传入（rhythmIntervalFromRules）；
 *     区间缺省时不做越界判定，不臆造默认上下界。
 *   · 反馈条目只指明镜头下标与缺失项，不给整段重写指令；反馈不强制 LLM 接受，
 *     最终仍以 conformance / lint / continuity 门禁为准。
 *
 * 两条链路各自的视图：
 *   · 分镜 IR（A 链 storyboard-ir）：shots[].at/beatIndex/shotType/subject/dur/note/extras；
 *     actions[]._charIndex/at/actionType/target；subtitles[].at/speaker；beats[].emotion/note。
 *   · 宏 IR（C 链 macro-ir）：camera[].time/shotType/subject/duration；characters[].actions[].
 *     time/type/target；subtitles[].time/speaker。
 */

import { charIdOf } from './state-coverage-audit.mjs?v=202612292140';

// ──────────────────────────────────────────────────────────────────────────
// W84-3 跨段上下文常量（可配置；口径写在注释里，判据从此处导入，不另列清单）
// ──────────────────────────────────────────────────────────────────────────

/**
 * 摘要回看窗口：每段摘要携带前 N 镜的角色 / 场景 / 最近动作。
 * 摘要只取已产出镜头的状态键，不推断未出现角色。
 */
export const CONTEXT_WINDOW_SHOTS = 3;

/**
 * 窗口重叠镜数：摘要在回看窗口内保留前段末尾 overlap 镜，
 * 避免边界处角色在分段交界处被丢掉。
 */
export const CONTEXT_OVERLAP_SHOTS = 1;

/** 单段字符阈值：故事文本超过该长度才切段；阈值内按单段处理（短文本零摘要段）。 */
export const CONTEXT_SEGMENT_CHARS = 1200;

/** 段间字符重叠：相邻段在文本上保留的重叠字符数，衔接处动作/角色不被切断。 */
export const CONTEXT_OVERLAP_CHARS = 120;

/** 数值归一：非有限数返回 null（不猜、不补 0）。 */
function num(v) {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

// ──────────────────────────────────────────────────────────────────────────
// W84-3 长文本分段与前段摘要
// ──────────────────────────────────────────────────────────────────────────

/**
 * 长文本分段。短文本（≤ CONTEXT_SEGMENT_CHARS）返回单段、isSegmented=false，
 * 调用方据此不产生摘要段（负向控制）。
 * @param {string} story 故事原文
 * @returns {{segments:Array<{index:number,text:string}>, isSegmented:boolean}}
 */
export function segmentStory(story) {
  const text = String(story ?? '').trim();
  if (text.length <= CONTEXT_SEGMENT_CHARS) {
    return { segments: [{ index: 0, text }], isSegmented: false };
  }
  const segments = [];
  let pos = 0;
  let idx = 0;
  while (pos < text.length) {
    let end = Math.min(pos + CONTEXT_SEGMENT_CHARS, text.length);
    if (end < text.length) {
      // 在窗口后半段找换行/句读边界，避免把句子切断
      const tail = text.slice(pos, end);
      const brk = Math.max(
        tail.lastIndexOf('\n'), tail.lastIndexOf('。'), tail.lastIndexOf('！'),
        tail.lastIndexOf('？'), tail.lastIndexOf('!'), tail.lastIndexOf('?'));
      if (brk >= Math.floor(CONTEXT_SEGMENT_CHARS * 0.5)) end = pos + brk + 1;
    }
    segments.push({ index: idx++, text: text.slice(pos, end).trim() });
    if (end >= text.length) break;
    pos = Math.max(end - CONTEXT_OVERLAP_CHARS, pos + 1);
  }
  return { segments, isSegmented: segments.length > 1 };
}

/**
 * 从已产出状态快照构建前段摘要。
 * 角色键全部取自快照 states（已产出镜头）；动作取自已产出动作列表；
 * 快照/动作里都没有的角色不进入摘要。
 *
 * @param {object} snapshot characterStates { shots: [{index, at, states:{cid:entry}}] }
 * @param {object} view { actions: [{at, char, actionType, target}], scene: string }
 * @returns {object|null} 摘要 { characters, scene, recentActions, text }；无已产出镜头返回 null
 */
export function summarizeSegmentStates(snapshot, view = {}) {
  const shots = Array.isArray(snapshot?.shots) ? snapshot.shots : [];
  if (!shots.length) return null;
  const windowN = Math.max(CONTEXT_WINDOW_SHOTS - CONTEXT_OVERLAP_SHOTS, 1);
  const recent = shots.slice(-windowN);

  const characters = [];
  const charSeen = new Set();
  for (const slot of recent) {
    for (const cid of Object.keys(slot.states || {})) {
      if (!charSeen.has(cid)) { charSeen.add(cid); characters.push(cid); }
    }
  }
  const recentActions = (view.actions || [])
    .filter(a => a && typeof a.at === 'number')
    .slice(-CONTEXT_WINDOW_SHOTS)
    .map(a => ({
      at: a.at,
      char: a.char || '',
      actionType: a.actionType || '',
      target: a.target || '',
    }));
  const scene = typeof view.scene === 'string' ? view.scene : '';

  const summary = { characters, scene, recentActions };
  summary.text = formatSummaryText(summary);
  return summary;
}

/** 摘要 → prompt 段落文本；空摘要返回 ''（零回归：不追加任何字符）。 */
function formatSummaryText(s) {
  if (!s.characters.length && !s.scene && !s.recentActions.length) return '';
  const lines = ['【前段摘要（仅引用已产出镜头状态，不含未出现角色）】'];
  if (s.scene) lines.push(`- 场景：${s.scene}`);
  if (s.characters.length) lines.push(`- 在场角色：${s.characters.join('/')}`);
  if (s.recentActions.length) {
    lines.push('- 最近动作：' + s.recentActions.map(a =>
      `${a.char}${a.actionType ? ' ' + a.actionType : ''}${a.target ? ' → ' + a.target : ''}`).join('；'));
  }
  return lines.join('\n');
}

/** 摘要块接入 prompt；summary 为空时返回 ''。 */
export function buildSummaryPromptBlock(summary) {
  return summary && summary.text ? summary.text : '';
}

// ──────────────────────────────────────────────────────────────────────────
// 视图归一（A 链 / C 链各一份，之后共用同一套决策与节奏口径）
// ──────────────────────────────────────────────────────────────────────────

function storyboardView(ir) {
  const shots = (ir.shots || []).map((s, i) => ({
    index: i,
    at: num(s.at),
    dur: num(s.dur),
    subject: s.subject ? String(s.subject) : '',
    shotType: s.shotType ? String(s.shotType) : '',
    beatIndex: typeof s.beatIndex === 'number' ? s.beatIndex : null,
    note: typeof s.note === 'string' ? s.note : '',
    extras: s.extras && typeof s.extras === 'object' ? s.extras : {},
  }));
  const beats = (ir.beats || []).map(b => ({
    emotion: b?.emotion ? String(b.emotion) : '',
    note: b?.note ? String(b.note) : '',
  }));
  const actions = (ir.actions || []).map(a => ({
    at: num(a.at),
    char: typeof a._charIndex === 'number' ? charIdOf(a._charIndex) : '',
    actionType: a.actionType ? String(a.actionType) : '',
    target: a.target ? String(a.target) : '',
  }));
  const subtitles = (ir.subtitles || []).map(x => ({
    at: num(x.at),
    speaker: x.speaker ? String(x.speaker) : '',
  }));
  return { shots, beats, actions, subtitles, timeKey: 'at' };
}

function macroView(ir) {
  const shots = (ir.camera || []).map((c, i) => ({
    index: i,
    at: num(c.time),
    dur: num(c.duration),
    subject: c.subject ? String(c.subject) : '',
    shotType: c.shotType ? String(c.shotType) : '',
    beatIndex: null,
    note: '',
    extras: {},
  }));
  const actions = [];
  (ir.characters || []).forEach((ch, ci) => {
    for (const a of (ch.actions || [])) {
      actions.push({
        at: num(a.time),
        char: charIdOf(ci),
        actionType: a.type ? String(a.type) : '',
        target: a.target ? String(a.target) : '',
      });
    }
  });
  const subtitles = (ir.subtitles || []).map(x => ({
    at: num(x.time),
    speaker: x.speaker ? String(x.speaker) : '',
  }));
  return { shots, beats: [], actions, subtitles, timeKey: 'time' };
}

/** 半开窗口 [镜头起幅, 下一镜头起幅)，与 motionAnnotate / 状态审计同一口径。 */
function actionsInWindow(view, i) {
  const shot = view.shots[i];
  if (!shot || shot.at == null) return [];
  const next = view.shots[i + 1];
  const end = next && next.at != null ? next.at : Infinity;
  return view.actions.filter(a => a.at != null && a.at >= shot.at && a.at < end);
}

function subtitlesInWindow(view, i) {
  const shot = view.shots[i];
  if (!shot || shot.at == null) return [];
  const next = view.shots[i + 1];
  const end = next && next.at != null ? next.at : Infinity;
  return view.subtitles.filter(x => x.at != null && x.at >= shot.at && x.at < end);
}

// ──────────────────────────────────────────────────────────────────────────
// W84-4 决策四段结构化 + 节奏回检
// ──────────────────────────────────────────────────────────────────────────

/**
 * 节奏区间从 rules.json rhythm 段归一；缺任一边界返回 null（不臆造默认上下界）。
 * @param {object|null} rhythmRules rules.rhythm 段
 * @returns {{min:number, max:number}|null}
 */
export function rhythmIntervalFromRules(rhythmRules) {
  const min = num(rhythmRules?.minShotDuration);
  const max = num(rhythmRules?.maxShotDuration);
  if (min == null || max == null || min > max) return null;
  return { min, max };
}

/**
 * 单镜决策四段（追溯记录）。
 * trigger：动作词 → 句子（节拍 note/emotion）→ 骨架默认层；
 * shotTypeBasis：映射键/词典键（shotType 既有值）；
 * alternatives：被否机位（仅 IR 显式带 alternatives 槽，不臆造）；
 * durationBasis：规则表键（时长有值且区间已知才引用节奏规则键）。
 * 无依据字段留空 ''，不填默认词。
 */
export function buildShotDecision(view, i, interval) {
  const shot = view.shots[i];
  if (!shot) return { trigger: '', shotTypeBasis: '', alternatives: '', durationBasis: '' };

  const winActions = actionsInWindow(view, i);
  const beat = shot.beatIndex != null ? view.beats[shot.beatIndex] : null;

  // trigger：动作词优先；无动作词取句子（节拍 note/emotion）；再无则骨架默认层
  let trigger = winActions.map(a => a.actionType).filter(Boolean).join('/');
  if (!trigger && beat) trigger = beat.note || beat.emotion || '';
  if (!trigger) trigger = 'skeleton-default';

  // shotTypeBasis：景别映射键/词典键；无景别值留空
  const shotTypeBasis = shot.shotType || '';

  // alternatives：被否机位；仅当 IR 显式带 alternatives 槽
  const alt = shot.extras.alternatives;
  const alternatives = Array.isArray(alt) ? alt.join('/') : (typeof alt === 'string' ? alt : '');

  // durationBasis：规则表键；时长有值且区间已知才引用，否则留空
  const durationBasis = (num(shot.dur) != null && interval) ? 'rhythm.minShotDuration/maxShotDuration' : '';

  return { trigger, shotTypeBasis, alternatives, durationBasis };
}

function summarizeDurations(durations) {
  const sorted = durations.slice().sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const mean = +(sorted.reduce((s, d) => s + d, 0) / sorted.length).toFixed(3);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : +((sorted[mid - 1] + sorted[mid]) / 2).toFixed(3);
  return { min, max, mean, median };
}

/**
 * 节奏回检：镜长分布 + 动作镜/对话镜占比 + 镜长越界报项；逐镜决策四段。
 * 区间缺省（interval=null）时不做越界判定，统计照常。
 * @param {object} view 归一视图
 * @param {{min:number,max:number}|null} interval 节奏区间
 */
export function auditRhythm(view, interval) {
  const shots = view.shots;
  const total = shots.length;
  const durations = shots.map(s => num(s.dur)).filter(d => d != null);
  const stats = {
    totalShots: total,
    duration: durations.length ? summarizeDurations(durations) : { min: null, max: null, mean: null, median: null },
    actionShots: 0,
    dialogueShots: 0,
    actionShotRatio: 0,
    dialogueShotRatio: 0,
  };
  const issues = [];
  const decisions = shots.map((shot, i) => {
    if (actionsInWindow(view, i).length) stats.actionShots++;
    if (subtitlesInWindow(view, i).length) stats.dialogueShots++;
    if (interval && num(shot.dur) != null) {
      const d = shot.dur;
      if (d < interval.min || d > interval.max) {
        issues.push({
          level: 'rhythm',
          code: 'rhythm.duration.outOfRange',
          shotIndex: i,
          char: shot.subject || '',
          message: `shots[${i}] 镜长 ${d}s 越出节奏区间 [${interval.min}, ${interval.max}]s`,
        });
      }
    }
    return { index: i, ...buildShotDecision(view, i, interval) };
  });
  if (total > 0) {
    stats.actionShotRatio = +(stats.actionShots / total).toFixed(4);
    stats.dialogueShotRatio = +(stats.dialogueShots / total).toFixed(4);
  }
  return { stats, issues, decisions };
}

/** 分镜 IR 视图入口。 */
export function auditRhythmStoryboard(ir, interval) {
  return auditRhythm(storyboardView(ir), interval);
}

/** 宏 IR 视图入口。 */
export function auditRhythmMacro(ir, interval) {
  return auditRhythm(macroView(ir), interval);
}

/** 分镜 IR 动作列表（供前段摘要“最近动作”取用，只读既有字段）。 */
export function storyboardActionsForSummary(ir) {
  return storyboardView(ir).actions;
}

// ──────────────────────────────────────────────────────────────────────────
// W84-5 非语法缺陷反馈组装（按镜头归组，同格式回注 repair_loop）
// ──────────────────────────────────────────────────────────────────────────

/** 报项 code 前缀 → 反馈族名（与 conformance / lint 同格式回注）。 */
const FAMILY_BY_CODE = Object.freeze([
  ['state.', 'state'],
  ['coverage.', 'coverage'],
  ['ots.', 'ots'],
  ['rhythm.', 'rhythm'],
]);

function familyOf(code) {
  for (const [prefix, name] of FAMILY_BY_CODE) {
    if (String(code || '').startsWith(prefix)) return name;
  }
  return 'issue';
}

/**
 * 按镜头下标归组报项。shotIndex 缺省归到 -1 组；组内保序。
 * @param {Array<{level:string,code:string,shotIndex?:number,char?:string,message:string}>} issues
 * @returns {Array<{shotIndex:number, items:Array}>}
 */
export function groupIssuesByShot(issues) {
  const groups = new Map();
  for (const it of issues || []) {
    if (!it || !it.message) continue;
    const idx = typeof it.shotIndex === 'number' ? it.shotIndex : -1;
    if (!groups.has(idx)) groups.set(idx, []);
    groups.get(idx).push(it);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0])
    .map(([shotIndex, items]) => ({ shotIndex, items }));
}

/**
 * 组装 repair 反馈段。
 * 每条指明镜头下标与缺失项；不给整段重写指令；无报项时 lines 为空、block 为 ''。
 * 反馈不强制 LLM 接受，最终仍以 conformance / lint / continuity 门禁为准。
 * @returns {{lines:string[], block:string}}
 */
export function buildRepairFeedback(issues) {
  const groups = groupIssuesByShot(issues);
  const lines = [];
  let n = 0;
  for (const g of groups) {
    for (const it of g.items) {
      n++;
      lines.push(`${familyOf(it.code)} ${n}. ${it.message}`);
    }
  }
  const block = lines.length
    ? ['【连续性/覆盖/过肩/节奏等非语法缺陷 · 定向修正（最终仍以 conformance / lint / continuity 门禁为准）】',
      ...lines].join('\n')
    : '';
  return { lines, block };
}
