/**
 * actor-attribution.mjs — 句子/分句级施事归属（WP18-5）
 *
 * 职责边界：
 * - 只根据原文中的显式角色标签、角色名和分句主语延续判断“谁做的动作”；
 * - 不按动作词出现顺序在 A/B 间轮转；
 * - 无法确认施事时返回 null/unknown，由调用方走中性处理或 warning，不伪造角色。
 *
 * 该模块同时供本地动作识别与字幕 speaker 对齐复用，避免两套角色绑定表。
 */

export const DEFAULT_ROLE_ALIASES = Object.freeze({
  A: ['英雄', '男主', '少年'],
  B: ['村民', '守卫', '女人', '女孩', '对手', '敌人'],
});

// WP18-5-1：分句切分与引号掩码统一走 narrative-segmentation（同一把刀，不再各自写正则）
import { segmentNarrative, maskDialogue } from './narrative-segmentation.mjs?v=202612292140';

const ROLE_LABEL_RE = /(?:^|[^A-Za-z0-9_])([AB])(?=[\u4e00-\u9fa5\s:：、]|$)/g;

function normalizeAliases(roleAliases = {}) {
  const merged = { ...DEFAULT_ROLE_ALIASES };
  for (const [role, names] of Object.entries(roleAliases || {})) {
    if (!Array.isArray(names)) continue;
    merged[role] = [...new Set([...(merged[role] || []), ...names.filter(Boolean)])];
  }
  return merged;
}

function indexOfAny(text, words) {
  let best = -1;
  for (const word of words || []) {
    if (!word) continue;
    const idx = text.indexOf(word);
    if (idx >= 0 && (best < 0 || idx < best)) best = idx;
  }
  return best;
}

/**
 * 在一段前缀中寻找最近的显式施事。A/B 标签与角色名共用同一映射。
 * @returns {{role:string,start:number,end:number,matched:string}|null}
 */
export function findExplicitActor(prefix, roleAliases = DEFAULT_ROLE_ALIASES) {
  const text = String(prefix || '');
  const aliases = normalizeAliases(roleAliases);
  const candidates = [];

  for (const role of ['A', 'B']) {
    for (const name of aliases[role] || []) {
      let from = 0;
      while (name) {
        const idx = text.indexOf(name, from);
        if (idx < 0) break;
        candidates.push({ role, start: idx, end: idx + name.length, matched: name });
        from = idx + name.length;
      }
    }
  }

  ROLE_LABEL_RE.lastIndex = 0;
  let m;
  while ((m = ROLE_LABEL_RE.exec(text))) {
    const start = m.index + (m[0].length - m[1].length);
    candidates.push({ role: m[1], start, end: start + 1, matched: m[1] });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.start - a.start || b.end - a.end);
  return candidates[0];
}

/**
 * 切分分句并保留全局偏移。中文逗号/顿号后的无主语句继承上一显式主语；
 * 新分句出现新的显式角色时覆盖继承值。
 */
export function splitActorClauses(text) {
  const source = String(text || '');
  if (!source.trim()) return [];
  const out = [];
  // WP18-5-1：句子/子句边界由 segmentNarrative 提供（引号内标点不切）；
  // 旧实现在「点头、挥手」这类顿号并列上也会切分（各自带标点），这里保持兼容：
  // 在掩码文本上把引号外的 `、` 也当子句边界，再回切原文。
  const masked = maskDialogue(source).maskedText;
  for (const c of segmentNarrative(source).clauses) {
    const sub = [];
    let a = c.start;
    for (let i = c.start; i < c.end; i++) {
      if (masked[i] === '、') { sub.push([a, i + 1]); a = i + 1; }
    }
    if (a < c.end) sub.push([a, c.end]);
    for (const [sa, sb] of sub) {
      const text = source.slice(sa, sb);
      if (!text.trim()) continue;
      out.push({ start: sa, end: sb, text });
    }
  }
  return out;
}

/**
 * 为动作命中列表附加 actor。
 *
 * @param {string} text 原始故事/分镜文本
 * @param {Array<{start:number,end:number,id?:string,kw?:string}>} occurrences 最长匹配动作命中
 * @param {object} [options]
 * @param {Record<string,string[]>} [options.roleAliases] A/B 角色名
 * @param {boolean} [options.allowSingleRoleFallback=false]
 *        全文只出现一个已绑定角色且分句无主语时，是否允许归到该唯一角色。
 * @returns {Array<object>} 原 occurrence 浅拷贝 + actor / actorSource
 */
export function attributeActionOccurrences(text, occurrences = [], options = {}) {
  const source = String(text || '');
  const aliases = normalizeAliases(options.roleAliases);
  const clauses = splitActorClauses(source);
  let inherited = null;
  const clauseActors = clauses.map((clause) => {
    const explicit = findExplicitActor(clause.text, aliases);
    if (explicit) inherited = explicit.role;
    return { ...clause, explicit, actor: explicit?.role || inherited, actorSource: explicit ? 'explicit' : (inherited ? 'subject-continuation' : null) };
  });

  const mentionedRoles = new Set();
  for (const role of ['A', 'B']) {
    if (indexOfAny(source, aliases[role]) >= 0 || new RegExp(`(?:^|[^A-Za-z0-9_])${role}(?=[\u4e00-\u9fa5\\s:：、]|$)`).test(source)) {
      mentionedRoles.add(role);
    }
  }
  const singleRole = mentionedRoles.size === 1 ? [...mentionedRoles][0] : null;

  return (Array.isArray(occurrences) ? occurrences : []).map((occ) => {
    const start = Number.isFinite(occ?.start) ? occ.start : 0;
    const end = Number.isFinite(occ?.end) ? occ.end : start;
    const clause = clauseActors.find((c) => start >= c.start && start < c.end)
      || [...clauseActors].reverse().find((c) => c.start <= start)
      || null;

    // 动作词前的局部主语优先于整句继承，可处理“村民指向钟楼，英雄点头”这类同句转折。
    const localPrefix = clause ? source.slice(clause.start, start) : source.slice(0, start);
    const localActor = findExplicitActor(localPrefix, aliases);
    let actor = localActor?.role || clause?.actor || null;
    let actorSource = localActor ? 'local-subject' : (clause?.actorSource || null);

    if (!actor && options.allowSingleRoleFallback === true && singleRole) {
      actor = singleRole;
      actorSource = 'single-known-role-fallback';
    }

    return {
      ...occ,
      actor,
      actorSource: actor || 'unknown',
      clauseStart: clause?.start ?? null,
      clauseEnd: clause?.end ?? null,
    };
  });
}

/**
 * 把字幕 speaker（A/B、角色名、中文称谓）归一到角色 id。
 * 无法识别时返回 null，不按字幕序号猜 A/B。
 */
export function normalizeSpeaker(rawSpeaker, roleAliases = DEFAULT_ROLE_ALIASES) {
  const speaker = String(rawSpeaker || '').trim();
  if (!speaker) return null;
  if (/^[AB]$/.test(speaker)) return speaker;
  const aliases = normalizeAliases(roleAliases);
  for (const role of ['A', 'B']) {
    if ((aliases[role] || []).some((name) => speaker === name || speaker.includes(name))) return role;
  }
  return null;
}

/**
 * 从字幕行提取并对齐 speaker。支持 `A：台词`、`A: 台词`、`[A] 台词`。
 */
export function alignSubtitleSpeakers(text, options = {}) {
  const source = String(text || '');
  const aliases = normalizeAliases(options.roleAliases);
  const lines = source.split(/\r?\n/);
  const items = [];
  const re = /^\s*(?:\[([^\]]+)\]|([^:：\n]{1,20}))\s*[:：]\s*(.+?)\s*$/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const raw = (m[1] || m[2] || '').trim();
    const dialogue = m[3] || '';
    const speaker = normalizeSpeaker(raw, aliases);
    items.push({ rawSpeaker: raw, speaker, text: dialogue });
  }
  return items;
}
