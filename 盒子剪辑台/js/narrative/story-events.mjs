/**
 * story-events.mjs — WP18-5-4 故事事件流（StoryEvent 单一中间表示）
 *
 * 输入：原文 + 掩码文本 + 角色注册表。输出：按原文出现顺序的事件数组。
 *
 * 为什么不用旧做法：
 *   旧 `_buildContentChoreography` 直接按动作类型遍历 clauses、全局 `some(b=>b.type===type)` 去重、
 *   一律 `char:'A'`、无条件补 B 反应——没有「谁对谁做、做了几次、在哪一句哪一子句」的身份。
 *   本模块把「动作词命中」先过构词边界约束（WP18-5-2），再按 角色注册表 + 子句主语延续 + 被动句 +
 *   代词规则 归因，产出带 occurrenceId/clauseId/绝对偏移/施事来源/目标 的事件流：
 *     StoryEvent {
 *       occurrenceId, actionType, kw, dispatch, actor: 'A'|'B'|null, actorSource, target: 'A'|'B'|null,
 *       clauseId: 'si:ci', sentenceIndex, clauseIndex, start, end, sourceText, duration, explicitDur
 *     }
 *
 * 施事优先级（与设计取舍一致）：
 *   1. 显式角色：**子句内最早出现的角色**优先（“村民看着英雄点头”归村民，不归离动作最近的英雄）；
 *   2. 被动：`被/遭/挨` + 施事角色。固有受事动作（hit/stagger/…）的施事=受事主语（被打的人）；
 *      其余动作的施事=‘被’后施事角色（“村民被英雄推倒”→ 施事是英雄）；
 *   3. 同句连动继承：本子句无角色，前一同句子句有已定施事 ⇒ 继承；
 *   4. 代词（他/她/它/他们/她们，且子句无角色）：仅当此前全文已提及角色数=1 时绑定该角色，
 *      =0 时按默认主角 A（pronoun），≥2 时 actor=null（ambiguous-pronoun，不猜）；
 *   5. 全文唯一角色兜底（single-role-fallback）；
 *   6. 仍无法确定 ⇒ actor=null，由调用方留残句并写 warning；**绝不按出现顺序轮流分 A/B**。
 *
 * 本模块零副作用，不 import cinematic-analyzer（避免环）。
 */
import { segmentNarrative, maskDialogue } from './narrative-segmentation.mjs?v=202612292140';
import { matchActionOccurrences, ACTION_VOCABULARY } from '../translation-rules.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';
import { ACTION_CHOREO_POLICY, choreoDispatch } from './action-choreo-policy.mjs?v=202612292140';

/** 固有受事动作：语法主语就是“被作用”的一方（actor=受事主语） */
export const INHERENT_PASSIVE_ACTIONS = Object.freeze(['hit', 'stagger', 'fall_back_stiff', 'kneel_cough', 'blade_shatter']);
const INHERENT_PASSIVE_SET = new Set(INHERENT_PASSIVE_ACTIONS);

const PRONOUN_RE = /^(?:他们|她们|它们|他|她|它)/;
const PASSIVE_RE = /(?:被|遭|挨|让|给)/;
const DUR_SUFFIX_RE = /^\s*(?:持续|长达|整整)(\d+(?:\.\d+)?)\s*秒/;

/** 动作名 → id 反查表（同时支持中文动作名与 kw） */
const NAME_TO_ID = new Map();
for (const a of ACTION_VOCABULARY) {
  NAME_TO_ID.set(a.id, a.id);
  if (a.name) NAME_TO_ID.set(a.name, a.id);
  for (const kw of a.keywords || []) if (!NAME_TO_ID.has(kw)) NAME_TO_ID.set(kw, a.id);
}
export function resolveActionIdByName(text) {
  const s = String(text || '').trim();
  return NAME_TO_ID.get(s) || null;
}

function roleMentionsInRange(source, registry, absStart, absEnd) {
  const out = [];
  for (const role of ['A', 'B']) {
    for (const name of registry.aliases[role] || []) {
      if (!name) continue;
      let from = absStart;
      for (;;) {
        const i = source.indexOf(name, from);
        if (i < 0 || i >= absEnd) break;
        out.push({ role, name, start: i, end: i + name.length });
        from = i + name.length;
      }
    }
  }
  out.sort((x, y) => x.start - y.start || (y.end - y.start) - (x.end - x.start));
  // 同名区域去重（短别名落在长别名里）
  const dedup = [];
  for (const m of out) {
    if (dedup.some(d => m.start < d.end && m.end > d.start)) continue;
    dedup.push(m);
  }
  return dedup;
}

/**
 * @param {string} storyText 原文
 * @param {object} registry buildRoleRegistry(...) 返回值
 * @param {object} [options]
 * @param {boolean} [options.explicitDurationFromText=true] 是否从“持续N秒”读显式时长
 * @returns {{events:Array<object>, unmappedActions:Array<object>, warnings:Array<object>, sentences:Array<object>}}
 */
export function extractStoryEvents(storyText, registry, options = {}) {
  const source = String(storyText || '');
  if (!source.trim()) return { events: [], unmappedActions: [], warnings: [], sentences: [] };
  const seg = segmentNarrative(source);
  const masked = maskDialogue(source).maskedText;
  const dropped = [];
  const rawHits = matchActionOccurrences(masked, { constrained: true, droppedOut: dropped });
  // 词典顺序按 start 升序（matchActionOccurrences 已排序）；过滤非 beat 的 dispatch=dialogue/setup/no-op 仍保留为事件（供残句落点判定）
  const accepted = rawHits;

  // 句 → 子句 的绝对坐标映射
  const clauseAbs = [];
  seg.clauses.forEach((c, ci) => clauseAbs.push({ ...c, sentenceIndex: c.sentenceIndex, clauseIndex: c.clauseIndex }));

  // 预先计算：每个角色在全文的出现，以及每句结束时已提及角色集合
  const mentionsByClause = clauseAbs.map(c => roleMentionsInRange(masked, registry, c.start, c.end));

  // 每句内上一已定施事（用于同句连动继承）
  const sentenceLastActor = new Map();
  const clauseByKey = new Map(clauseAbs.map((c, idx) => [`${c.sentenceIndex}:${c.clauseIndex}`, { ...c, idx, mentions: mentionsByClause[idx] }]));

  function rolesMentionedBefore(absPos) {
    const set = new Set();
    for (const role of ['A', 'B']) {
      for (const name of registry.aliases[role] || []) {
        if (name && masked.indexOf(name) >= 0 && masked.indexOf(name) < absPos) { set.add(role); break; }
      }
    }
    return set;
  }

  const events = [];
  const warnings = [];
  let occCounter = 0;
  let seenMalePronoun = false;
  const sentenceLastCoActor = new Map();
  const COLLECTIVE_RE = /两人|二人|双方|彼此|互相|一起|众人|大家/;

  for (const hit of accepted) {
    // 定位所属子句
    let clause = clauseAbs.find(c => hit.start >= c.start && hit.start < c.end);
    let clauseIndex = clause ? clause.clauseIndex : 0;
    let sentenceIndex = clause ? clause.sentenceIndex : 0;
    if (!clause) {
      // 动作词落在标点/空白上：挂到前一个子句，不静默丢
      clause = [...clauseAbs].reverse().find(c => c.start <= hit.start) || { start: hit.start, end: hit.end, sentenceIndex: 0, clauseIndex: 0, text: hit.kw };
    }
    const key = `${sentenceIndex}:${clauseIndex}`;
    const cinfo = clauseByKey.get(key);
    const mentions = cinfo ? cinfo.mentions : [];
    const dispatch = choreoDispatch(hit.id);
    const meta = getActionMeta(hit.id) || {};
    const needsTarget = !!meta.needsTarget;

    // —— 施事归因 ——
    let actor = null;
    let actorSource = 'unknown';
    const clauseMasked = masked.slice(clause.start, clause.end);
    const passiveAt = (() => { const i = clauseMasked.search(PASSIVE_RE); return i >= 0 ? clause.start + i : -1; })();

    if (passiveAt >= 0 && INHERENT_PASSIVE_SET.has(hit.id) && mentions.length) {
      // 固有受事：主语（被字前的角色）就是经历者
      const subj = mentions.find(m => m.end <= passiveAt) || mentions[0];
      if (subj) { actor = subj.role; actorSource = 'passive-experiencer'; }
    }
    if (!actor && passiveAt >= 0) {
      const agent = mentions.find(m => m.start >= passiveAt + 1 && m.start <= hit.start);
      if (agent) { actor = agent.role; actorSource = 'passive-rule'; }
    }
    if (!actor && mentions.length) {
      const before = mentions.filter(m => m.start < hit.start);
      // 子句内最早出现的角色优先（不是离动作最近的）
      const head = before.length ? before[0] : mentions[0];
      actor = head.role; actorSource = 'explicit';
    }
    let prevCoActor = null;
    if (!actor) {
      const prev = sentenceLastActor.get(sentenceIndex);
      if (prev) { actor = prev; actorSource = 'clause-inherit'; prevCoActor = sentenceLastCoActor.get(sentenceIndex) || null; }
    }
    if (!actor) {
      // 代词线索：子句以代词开头
      const clauseText = masked.slice(clause.start, clause.end).replace(/^[\s，,]+/, '');
      if (PRONOUN_RE.test(clauseText)) {
        const priorRoles = rolesMentionedBefore(clause.start);
        const female = /^她们?/.test(clauseText);
        const male = /^他们?/.test(clauseText);
        if (priorRoles.size === 1) { actor = [...priorRoles][0]; actorSource = 'pronoun-sole'; }
        else if (priorRoles.size === 0 && female && seenMalePronoun) { actor = 'B'; actorSource = 'pronoun'; }
        else if (priorRoles.size === 0) { actor = 'A'; actorSource = 'pronoun'; if (male) seenMalePronoun = true; }
        else { actor = null; actorSource = 'ambiguous-pronoun'; }
      }
    }
    // 集合主语（两人/互相/双方/大家）：没有单数主语时默认两人同做（actor=A, coActor=B），
    // 不按顺序轮转也不静默丢弃（旧 E3「两人走近，互相点头致意」会因此掉回句子回退）。
    if (!actor) {
      const clauseText = masked.slice(clause.start, clause.end).replace(/^[\s，,]+/, '');
      if (COLLECTIVE_RE.test(clauseText)) { actor = 'A'; actorSource = 'collective'; }
    }
    if (!actor && registry.mentionedRoles.length === 1) {
      actor = registry.mentionedRoles[0]; actorSource = 'single-role-fallback';
    }
    // 全文没有任何已登记角色（骑士/国王/妈妈这类未入表主语）且不是双角歧义代词 ⇒ 默认主角 A（旧行为：单人内容归 A）
    if (!actor && actorSource !== 'ambiguous-pronoun' && registry.mentionedRoles.length === 0) {
      actor = 'A'; actorSource = 'default-lead';
    }
    if (actor) sentenceLastActor.set(sentenceIndex, actor);
    const clausePlain = masked.slice(clause.start, clause.end).replace(/^[\s，,]+/, '');
    const coActor = !actor ? null
      : (actorSource === 'collective' || COLLECTIVE_RE.test(clausePlain))
        ? (actor === 'A' ? 'B' : 'A')
        : prevCoActor;
    if (actor) sentenceLastCoActor.set(sentenceIndex, coActor);

    // —— 目标 ——
    let target = null;
    if (needsTarget && actor) {
      const inClause = mentions.find(m => m.role !== actor);
      if (inClause) target = inClause.role;
      else {
        const sent = seg.sentences[sentenceIndex];
        if (sent) {
          const inSent = roleMentionsInRange(masked, registry, sent.start, sent.end).find(m => m.role !== actor);
          if (inSent) target = inSent.role;
        }
      }
    }

    // —— 显式时长（“持续N秒”紧跟动作词/子句） ——
    let explicitDur = null;
    if (options.explicitDurationFromText !== false) {
      const tail = masked.slice(hit.end, Math.min(clause.end, hit.end + 12));
      const dm = tail.match(DUR_SUFFIX_RE);
      if (dm) { const v = Number(dm[1]); if (Number.isFinite(v) && v > 0) explicitDur = v; }
    }

    const ev = {
      occurrenceId: `occ:${occCounter++}`,
      actionType: hit.id,
      name: hit.name || meta.name || hit.id,
      kw: hit.kw,
      dispatch,
      actor,
      actorSource,
      coActor,
      target,
      needsTarget,
      clauseId: `${sentenceIndex}:${clauseIndex}`,
      sentenceIndex,
      clauseIndex,
      start: hit.start,
      end: hit.end,
      sourceText: source.slice(hit.start, hit.end),
      explicitDur,
      duration: explicitDur,
    };
    events.push(ev);
    if (!actor) warnings.push({ code: 'actor-unknown', occurrenceId: ev.occurrenceId, actionType: ev.actionType, clauseId: ev.clauseId, sourceText: ev.sourceText });
    if (actorSource === 'ambiguous-pronoun') warnings.push({ code: 'ambiguous-pronoun', occurrenceId: ev.occurrenceId, clauseId: ev.clauseId });
  }

  // 同一子句内、紧邻（间隔 ≤1 字符）的同一动作多次词条命中合并为一次
  // （实测「挥手打招呼」同时命中 wave:挥手 与 wave:打招呼 ⇒ 合并后只产一个挥手节拍，
  //   而「点头，随后摇头」因动作类型不同仍保留两次）
  const mergedEvents = [];
  for (const ev of events) {
    const prev = mergedEvents[mergedEvents.length - 1];
    if (prev && prev.clauseId === ev.clauseId && prev.actionType === ev.actionType && ev.start - prev.end <= 1) {
      prev.end = ev.end;
      prev.sourceText = source.slice(prev.start, ev.end);
      if (prev.explicitDur == null && ev.explicitDur != null) { prev.explicitDur = ev.explicitDur; prev.duration = ev.explicitDur; }
      continue;
    }
    mergedEvents.push(ev);
  }

  // 未映射动作：显式废弃映射 + 被构词边界拦截且没有有效命中覆盖的位置
  const unmappedActions = [];
  for (const d of dropped || []) {
    if (d.reason !== 'keyword-skip') continue;
    const covered = events.some(e => d.start >= e.start && d.start < e.end);
    if (covered) continue;
    const id = resolveActionIdByName(d.kw) || d.id;
    unmappedActions.push({
      kw: d.kw, reason: d.reason, start: d.start,
      text: source.slice(Math.max(0, d.start - 4), Math.min(source.length, d.start + d.kw.length + 4)),
      mappedId: d.id, suggestedId: id !== d.id ? id : null,
    });
  }

  return { events: mergedEvents, unmappedActions, warnings, sentences: seg.sentences };
}

export default { extractStoryEvents, INHERENT_PASSIVE_ACTIONS, resolveActionIdByName };