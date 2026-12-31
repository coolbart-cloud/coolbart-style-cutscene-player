/**
 * combat-facts.mjs — WP21-W10-4 故事层显式攻守事实抽取（纯模块，零副作用）
 *
 * 职责边界：
 * - 从故事散文中识别「谁用什么招式攻击谁」「谁用什么招式防守」的显式武器攻防子句；
 * - 角色归属复用 role-registry（先 buildRoleRegistry，再按需补专名 roleAliases），
 *   事件流复用 story-events.extractStoryEvents 作为诊断底账；
 * - 动作选择只从 node-registry 的 stance/weapon 元数据派生候选目录，再用 action-grounding 做精确 alias 归一；
 * - 只在存在明确招式时产出 W10 关系提案；「两人交锋/打斗」这类无主客无招式的文本只标 ambiguous，
 *   不伪造武器攻守对，把兜底交给旧 planCombatBeats；
 * - 从最终宏文本反推 combatRelations（同时间窗、角色互指、W10 eligible、接触时差在容忍内），
 *   不满足就跳过并给 warning，不胡乱配对。
 */

import { buildRoleRegistry } from './role-registry.mjs?v=202612292140';
import { DEFAULT_ROLE_ALIASES } from './actor-attribution.mjs?v=202612292140';
import { extractStoryEvents } from './story-events.mjs?v=202612292140';
import { ACTION_TYPE_KEYS, getActionMeta } from '../node-registry.js?v=202612292140';
import { resolveActionIdByText } from '../converters/action-grounding.mjs?v=202612292140';
import { resolvePairEngagement, isEngagementActionEligible } from '../w10-engagement-profile.mjs?v=202612292140';
import { contactTime, W10_DEFAULT_CONTACT_TOLERANCE } from '../combat-interaction.mjs?v=202612292140';
import { trackActorPositionAt, completeDefensePathsInMacroText } from '../defense-mobility.mjs?v=202612292140';

export const COMBAT_FACTS_SCHEMA = 'voxel.combat-facts/v1';
export const COMBAT_FACTS_DEFAULT_SPAWN_SEPARATION = 8;
export const COMBAT_APPROACH_WALK_ALIASES = Object.freeze({ walk: '行走' });
export const COMBAT_AMBIGUOUS_RE = /(交锋|打斗|交战|搏斗|厮杀|扭打|过招|对战|开打|混战|动起手|拳脚相向)/;
export const COMBAT_ATTACK_VERB_RE = /(刺向|刺出|刺去|直刺|一刺|踏步刺|连刺|劈向|砍向|斩向|挥向|扫向|戳向|捅向|冲向|攻向|击向|劈去|砍去|斩去|刺往|捅去|重劈|猛劈|劈下|劈落|砍下)/;
export const COMBAT_DEFENSE_VERB_RE = /(格挡|挡开|招架|架开|挡住|拦截|闪避|躲开|侧闪|后撤|退开|撤步闪|踢挡|踢开|踢飞|滚地躲|侧身闪|上挑格挡|上架格挡|头顶格挡|下截|横剑拦截|架住|架剑|侧身闪过|侧闪而过|闪身躲过)/;
const GENERIC_ACTOR_RE = /^(?:两人|二人|双方|两人一|他们|她们|他|她|众人|大家|对手|敌人)$/;

function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ''); }

function allMeta() {
  return ACTION_TYPE_KEYS.map((id) => ({ id, meta: getActionMeta(id) || {} }));
}

/** 从 node-registry 元数据派生武器攻/防动作目录（不写死单例） */
export function buildWeaponAttackCatalog() {
  return allMeta().filter(({ id, meta }) => meta.stance === 'attack' && meta.weapon === 'held' && id !== 'draw_sword' && id !== 'sheathe_sword' && id !== 'plant_staff');
}
export function buildWeaponDefenseCatalog() {
  return allMeta().filter(({ meta }) => meta.stance === 'defense' && meta.weapon === 'incoming');
}
function labelsOf(entry) {
  const m = entry.meta || {};
  return [...(m.cn || []), ...(m.en || []), entry.id].map((s) => String(s).toLowerCase()).filter(Boolean);
}
function directAlias(text) {
  try { return resolveActionIdByText(String(text || '')) || null; } catch (_) { return null; }
}
function isCatalogId(catalog, id) { return !!id && catalog.some((e) => e.id === id); }

export const W10_THROWN_CONTACT_TOLERANCE = 0.25;

/** 攻击动词 → 从元数据目录按中文/英文 alias 打分选动作（同分按目录顺序） */
export function resolveAttackActionFromText(text) {
  const src = norm(text);
  if (!src) return null;
  const catalog = buildWeaponAttackCatalog();
  const stripWrap = (s) => s
    .replace(/[（(][^（）()]*[）)]/g, '')
    .replace(/^[AB](?![A-Za-z])/, '')
    .replace(/(?:[>→][AB])$/, '')
    .replace(/[AB](?![A-Za-z])$/, '');
  const core = stripWrap(src);
  const direct = directAlias(src) || (core !== src ? directAlias(core) : null);
  if (isCatalogId(catalog, direct)) return { actionId: direct, source: 'alias-exact', score: 99 };
  if (core && core !== src) {
    const cCore = directAlias(stripWrap(core));
    if (isCatalogId(catalog, cCore)) return { actionId: cCore, source: 'alias-after-wrap-strip', score: 95 };
  }

  // WP28：先按目录中文/英文标签的最长子串精确匹配（覆盖「踏步刺、抡劈、点腕、云劈、绞卸」等全部卡名，含 A<卡名>B 包裹）
  const probeText = core || src;
  let labelBest = null;
  for (const e of catalog) {
    for (const l of labelsOf(e)) {
      if (!l || l.length < 2) continue;
      const hitIdx = probeText.indexOf(l);
      if (hitIdx < 0) continue;
      // 主标签（cn[0] / id）加权，避免短别名抢走更贴切的主名
      const isPrimary = l === String(e.meta.cn?.[0] || '').toLowerCase() || l === e.id.toLowerCase();
      const score = l.length * 10 + (isPrimary ? 5 : 0) + (probeText === l ? 20 : 0);
      if (!labelBest || score > labelBest.score) labelBest = { actionId: e.id, source: 'catalog-label-substring', score };
    }
  }
  if (labelBest) return labelBest;

  const rules = [
    { re: /(刺向|刺出|刺去|刺往|戳向|捅向|捅去|直刺|一刺|踏步刺|连刺|挂刺|坠刺|出刺)/, probes: ['刺', 'thrust', 'stab', 'lung'] },
    { re: /(劈向|劈去|砍向|砍去|斩向|斩去|力劈|重劈|猛劈|劈下|劈落|抡劈|云劈)/, probes: ['劈', '砍', '斩', 'cleave', 'slash', 'chop'] },
    { re: /(横扫|横斩|扫向|扫去|一扫)/, probes: ['横斩', '横扫', '水平斩', 'slash'] },
    { re: /(撩向|撩去|上撩|反撩|上挑|变撩)/, probes: ['撩', 'rising'] },
    { re: /(掷向|扔向|投掷|掷出|重掷|回掷|还掷)/, probes: ['掷', 'throw'] },
    { re: /(挥向|挥去|挥砍|挥剑|挥鞭)/, probes: ['劈', '斩', '挥鞭', 'slash', 'cleave'] },
    { re: /(点腕|拂点|刺腕)/, probes: ['点腕', '拂', 'flick'] },
    { re: /(掠|贴地)/, probes: ['掠', 'skim', 'low'] },
    { re: /(威慑|悬停)/, probes: ['威慑', '悬停', 'threat'] },
  ];
  const hit = rules.find((r) => r.re.test(src));
  if (!hit) return null;
  let best = null;
  for (const e of catalog) {
    const labels = labelsOf(e);
    let score = 0;
    for (const p of hit.probes) {
      if (labels.some((l) => l.includes(p))) score += 2;
      if (labels.some((l) => l.startsWith(p))) score += 1;
    }
    if (!best || score > best.score) best = { actionId: e.id, source: 'catalog-probe', score };
  }
  if (!best || best.score <= 0) {
    const first = catalog.find((e) => /thrust|slash|cleave|swing|cut/.test(e.id)) || catalog[0];
    return first ? { actionId: first.id, source: 'catalog-fallback', score: 0 } : null;
  }
  return best;
}

/** 防守招式归一：精确 alias → 去修饰词（横/举/挥/…）→ 目录 alias 子串最长匹配 */
export function resolveDefenseActionFromText(text) {
  const raw = norm(text);
  const catalog = buildWeaponDefenseCatalog();
  if (!raw) return null;
  const direct = directAlias(raw);
  if (isCatalogId(catalog, direct)) return { actionId: direct, source: 'alias-exact', score: 99 };
  // 受控去前缀修饰（只剥单个兵器/动作修饰字，不做模糊编辑距离）
  let stripped = raw;
  for (let i = 0; i < 3; i++) {
    const next = stripped.replace(/^[横竖举挥持执握用抬起侧身急忙迅速立刻猛地稳稳]+/, '');
    if (next === stripped) break;
    stripped = next;
    const id = directAlias(stripped);
    if (isCatalogId(catalog, id)) return { actionId: id, source: 'alias-after-modifier-strip', score: 90 - i };
  }
  // 规则族：按元数据 alias 覆盖匹配，取最长 alias；文本含剑/刀且候选含剑时加权
  const rules = [
    { re: /(架住|架剑|托住剑|举剑架)/, probes: ['剑格挡', '举剑格挡', 'sword parry', '横剑挡'] },
    { re: /(侧身闪过|侧身躲开|侧闪而过|闪身躲过)/, probes: ['侧闪', '闪避武器', 'dodge weapon', '避剑'] },
    { re: /(闪避|躲开|侧闪|后撤|退开|滚地|撤步)/, probes: ['闪避', '闪', 'dodge', 'roll', 'retreat'] },
    { re: /(踢挡|踢开|踢飞)/, probes: ['踢', 'parry'] },
    { re: /(拦截|横剑拦)/, probes: ['拦截', 'sweep', 'block'] },
    { re: /(上挑|上挑格挡)/, probes: ['上挑', 'brush'] },
    { re: /(头顶|上架)/, probes: ['头顶', '上架', 'overhead'] },
    { re: /(下截)/, probes: ['下截', 'low'] },
    { re: /(扣压|压剑)/, probes: ['扣压', '压剑', 'pin'] },
  ];
  const rule = rules.find((r) => r.re.test(raw));
  const hasSwordWord = /[剑刀]/.test(raw);
  let best = null;
  for (const e of catalog) {
    const labels = labelsOf(e);
    let score = 0;
    if (rule) {
      for (const p of rule.probes) {
        if (labels.some((l) => l.includes(p) || l === p)) score += 3;
      }
    }
    for (const l of labels) {
      if (l.length >= 2 && raw.includes(l)) score += l.length;
      if (l.length >= 2 && hasSwordWord && /[剑刀]/.test(l) && raw.includes(l)) score += 2;
    }
    if (score > 0 && (!best || score > best.score)) best = { actionId: e.id, source: rule ? 'rule+catalog' : 'catalog-alias-substring', score };
  }
  if (best) return best;
  // 通用「格挡」且无更具体匹配：按元数据优先取含剑 alias 的防御动作（sword_parry/parry_kick 由目录顺序+alias决定）
  if (/格挡|挡|招架|架/.test(raw)) {
    const swordParry = catalog.find((e) => labelsOf(e).some((l) => l.includes('剑格挡') || l.includes('sword')));
    if (swordParry) return { actionId: swordParry.id, source: 'catalog-generic-block', score: 1 };
  }
  return null;
}

/**
 * WP28-7（浏览器 E2E 实证补）：目录招式名子串命中（不依赖「刺向/劈向」介词搭配，
 * 覆盖「阿梨虚点变撩」「沈砚侧挂拨开」这类直接以招式卡名叙述的自然句）。
 */
function _longestCatalogLabelHit(text, catalog) {
  const t = String(text || '');
  let best = null;
  for (const e of catalog) {
    for (const l of labelsOf(e)) {
      if (!l || l.length < 2) continue;
      const idx = t.indexOf(l);
      if (idx < 0) continue;
      if (!best || idx < best.index || (idx === best.index && l.length > best.label.length)) {
        best = { actionId: e.id, label: l, index: idx, end: idx + l.length };
      }
    }
  }
  return best;
}

export function findAttackSpanInClause(text) {
  const t = String(text || '');
  const m = t.match(COMBAT_ATTACK_VERB_RE);
  const lh = _longestCatalogLabelHit(t, buildWeaponAttackCatalog());
  if (m && lh) {
    const useLabel = lh.index < m.index || (lh.index === m.index && lh.label.length >= m[0].length);
    return useLabel ? { index: lh.index, end: lh.end, label: lh.label, via: 'label' } : { index: m.index, end: m.index + m[0].length, label: m[0], via: 'regex' };
  }
  if (lh) return { index: lh.index, end: lh.end, label: lh.label, via: 'label' };
  if (m) return { index: m.index, end: m.index + m[0].length, label: m[0], via: 'regex' };
  return null;
}

export function findDefenseSpanInClause(text) {
  const t = String(text || '');
  const m = t.match(COMBAT_DEFENSE_VERB_RE);
  const lh = _longestCatalogLabelHit(t, buildWeaponDefenseCatalog());
  if (m && lh) {
    const useLabel = lh.index < m.index || (lh.index === m.index && lh.label.length >= m[0].length);
    return useLabel ? { index: lh.index, end: lh.end, label: lh.label, via: 'label' } : { index: m.index, end: m.index + m[0].length, label: m[0], via: 'regex' };
  }
  if (lh) return { index: lh.index, end: lh.end, label: lh.label, via: 'label' };
  if (m) return { index: m.index, end: m.index + m[0].length, label: m[0], via: 'regex' };
  return null;
}

/** 分句（仅按中文标点，保留不空子句） */
export function splitStoryClauses(storyText) {
  const src = String(storyText || '');
  const out = [];
  const re = /[^。！？!?；;，,\n]+/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const raw = m[0].trim();
    if (!raw) continue;
    out.push({ text: raw, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function roleRegistryWithFacts(storyText) {
  const base = buildRoleRegistry(storyText);
  return base;
}

function rolesMentionedIn(clause, registry) {
  const hits = [];
  for (const role of ['A', 'B']) {
    const aliases = (registry.aliases && registry.aliases[role]) || [];
    for (const a of aliases) {
      if (!a) continue;
      let idx = clause.indexOf(a);
      while (idx >= 0) {
        hits.push({ role, alias: a, index: idx });
        idx = clause.indexOf(a, idx + a.length);
      }
    }
  }
  hits.sort((x, y) => x.index - y.index || y.alias.length - x.alias.length);
  // 去重叠（同一位置只取更长 alias）
  const kept = [];
  for (const h of hits) {
    if (kept.some((k) => h.index < k.index + k.alias.length && k.index < h.index + h.alias.length)) continue;
    kept.push(h);
  }
  return kept;
}

/** 发现散文中未被注册表识别的专名（如单次出现的 阿梨），按首次出现顺序绑定 A/B */
function discoverCombatNames(storyText, registry) {
  const clauses = splitStoryClauses(storyText);
  const known = new Set([
    ...((registry.aliases && registry.aliases.A) || []),
    ...((registry.aliases && registry.aliases.B) || []),
  ]);
  const found = [];
  const add = (name) => {
    if (!name || name.length < 2 || name.length > 4) return;
    if (GENERIC_ACTOR_RE.test(name) || known.has(name)) return;
    if (!found.includes(name)) found.push(name);
  };
  const suffixOk = /^(?:猛地|迅速|立刻|急忙|抬手|侧身|踏步|几步|上前|持|举|横|竖|挥|拔|握|执|用|抬|手中的)?(?:剑|刀|棍|杖|枪|鞭)?(?:猛地|迅速|立刻|踏步|几步|上前|刺|劈|砍|斩|挥|扫|戳|捅|冲|格|挡|架|迎|急|向|前|去|来|一|与|和|跟)/;
  for (const c of clauses) {
    const t = c.text;
    // WP28：字母角色代号开头的分句不做汉字专名发现（m 正则本来也不匹配，显式跳过更清晰）
    if (/^[AB](?![A-Za-z])/.test(t)) continue;
    // WP33：单字天干角色代号（甲/乙/丙/丁）不是 2 字人名首字，防止把「甲挥」「甲冲」误当人名污染 roleAliases
    if (/^[甲乙丙丁]/.test(t)) continue;
    const atkSpan = findAttackSpanInClause(t);
    const defSpan = findDefenseSpanInClause(t);
    const isAtk = !!atkSpan;
    const isDef = !!defSpan;
    if (!isAtk && !isDef) continue;
    const m = t.match(/^([\u4e00-\u9fa5]{2,3})(.*)$/);
    if (!m) continue;
    const cand3 = m[1].length >= 2 ? t.slice(0, 3) : '';
    const cand2 = t.slice(0, 2);
    // 优先 3 字（若 3 字候选在全文出现≥2 且后续片段仍像动作修饰）；否则 2 字
    let pick = '';
    if (cand3 && /^[\u4e00-\u9fa5]{3}$/.test(cand3)) {
      const tail3 = t.slice(3);
      if (storyText.split(cand3).length - 1 >= 2 && suffixOk.test(tail3)) pick = cand3;
    }
    if (!pick) {
      const tail2 = t.slice(2);
      if (suffixOk.test(tail2)) pick = cand2;
    }
    if (!pick) {
      const firstSpan = (atkSpan && (!defSpan || atkSpan.index <= defSpan.index)) ? atkSpan : defSpan;
      const before = t.slice(0, firstSpan.index).replace(/^(?:猛地|迅速|立刻|急忙|突然|趁势|随即|随后|紧接着|抬手|侧身)+/, '');
      if (/^[\u4e00-\u9fa5]{2,3}$/.test(before) && !GENERIC_ACTOR_RE.test(before) && !COMBAT_ATTACK_VERB_RE.test(before) && !COMBAT_DEFENSE_VERB_RE.test(before)) {
        pick = before;
      }
    }
    add(pick);
  }
  // 若注册表已经发现了专名（roles[role].aliases 里非默认词），优先沿用；这里只补未识别的
  return found;
}

function ensureRoleAliases(storyText, registry) {
  const discovered = discoverCombatNames(storyText, registry)
    .slice()
    .sort((x, y) => storyText.indexOf(x) - storyText.indexOf(y));
  const roleAliases = { A: [], B: [] };
  // WP28-7：把 base registry 已识别的非默认专名计入槽位占用，避免「阿梨已在 A」却又把沈砚塞进 A 造成同角色对撞。
  const claimed = {
    A: ((registry.aliases && registry.aliases.A) || []).filter((a) => a && a !== 'A' && !DEFAULT_ROLE_ALIASES.A.includes(a)),
    B: ((registry.aliases && registry.aliases.B) || []).filter((a) => a && a !== 'B' && !DEFAULT_ROLE_ALIASES.B.includes(a)),
  };
  for (const name of discovered) {
    let slot = null;
    if (claimed.A.includes(name)) slot = 'A';
    else if (claimed.B.includes(name)) slot = 'B';
    if (!slot) {
      const idx = storyText.indexOf(name);
      const head = idx > 0 ? storyText.slice(0, idx) : '';
      const lm = head.match(/(?:^|[^A-Za-z])([AB])[^A-Za-z]*$/);
      if (lm && /刺|劈|砍|斩|撩|向|挥|掷|攻/.test(head.slice(lm.index))) {
        slot = lm[1] === 'A' ? 'B' : 'A';
      } else if (/[向朝对]$/.test(head.slice(-1)) && claimed.A.length > 0 && claimed.B.length === 0) {
        slot = 'B';
      } else {
        slot = claimed.A.length === 0 ? 'A' : (claimed.B.length === 0 ? 'B' : 'B');
      }
    }
    if (!claimed[slot].includes(name)) claimed[slot].push(name);
    if (registry.aliases && Array.isArray(registry.aliases[slot]) && !registry.aliases[slot].includes(name)) registry.aliases[slot].push(name);
    roleAliases[slot].push(name);
  }
  return roleAliases;
}

function pickSubjectBeforeVerb(clause, verbIndex, registry) {
  const before = clause.slice(0, verbIndex);
  const mentions = rolesMentionedIn(before, registry);
  if (mentions.length) {
    // 取最后一个主语提及（句首专名优先）
    return { role: mentions[0].role, name: mentions[0].alias, via: 'registry' };
  }
  return null;
}
function pickObjectAfterVerb(clause, verbEnd, registry) {
  const after = clause.slice(verbEnd);
  const mentions = rolesMentionedIn(after, registry);
  if (mentions.length) {
    // 取最靠前的对象提及
    const sorted = mentions.slice().sort((a, b) => a.index - b.index);
    return { role: sorted[0].role, name: sorted[0].alias, via: 'registry' };
  }
  return null;
}

/** 从规范结构化 cue 组（如 （A踏步刺>B、B剑格挡>A））解析攻守对（目标关系显式，优先级最高） */
export function extractStructuredCuePairs(text) {
  const src = String(text || '');
  const groups = [];
  for (const m of src.matchAll(/[（(]([^（）()]*)[）)]/g)) groups.push({ body: m[1], label: m[0], start: m.index });
  const facts = [];
  const seen = new Set();
  for (const g of groups) {
    if (!/[AB]/.test(g.body)) continue;
    const parsed = g.body.split(/[、，,；;]/).map((s) => s.trim()).filter(Boolean).map((tk, ti) => {
      const m = tk.match(/^([AB])([^>→、，,；;]+?)(?:[>→]([AB]))?$/);
      if (!m) return null;
      let actionId = null;
      try { actionId = resolveActionIdByText(m[2].trim()) || null; } catch (_) { actionId = null; }
      if (!actionId) return null;
      return { actor: m[1], actionId, target: m[3] || null, raw: tk, ti };
    }).filter(Boolean);
    const usedDef = new Set();
    for (const a of parsed) {
      if (!isEngagementActionEligible(a.actionId, 'attack')) continue;
      const target = a.target || (a.actor === 'A' ? 'B' : 'A');
      let bestDef = null;
      for (const d of parsed) {
        if (usedDef.has(d.ti)) continue;
        if (d.actor !== target || !isEngagementActionEligible(d.actionId, 'defense')) continue;
        const explicitTarget = d.target && d.target === a.actor;
        if (d.target && !explicitTarget) continue;
        if (!bestDef || (explicitTarget && !bestDef.explicitTarget)) bestDef = { d, explicitTarget };
      }
      if (!bestDef) continue;
      usedDef.add(bestDef.d.ti);
      const key = `${a.actor}:${a.actionId}->${target}:${bestDef.d.actionId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pair = resolvePairEngagement(a.actionId, bestDef.d.actionId) || {};
      facts.push({
        id: `cc${facts.length + 1}`,
        kind: 'attack',
        mode: pair.mode || 'explicit-weapon',
        attacker: a.actor, defender: target,
        attackAction: a.actionId, defenseAction: bestDef.d.actionId,
        attackClause: a.raw, defenseClause: bestDef.d.raw,
        attackTargetExplicit: a.target === target,
        defenseTargetExplicit: bestDef.d.target === a.actor,
        ambiguousContext: false, clauseIndex: null, start: g.start, end: g.start + g.label.length,
        source: 'structured-cue',
      });
    }
  }
  return facts;
}

/** 紧凑字母卡名分句（如 A踏步刺B，B剑格挡A / A反撩>B）：按角色代号+注册表别名抽取 */
export function extractCompactLetterPairs(text) {
  const clauses = splitStoryClauses(String(text || '').replace(/（([^（）]*)）/g, '$1'));
  const items = [];
  for (const c of clauses) {
    const seg = c.text.includes('|') ? c.text.split('|').pop().trim() : c.text.trim();
    // 形如 A踏步刺>B / B剑格挡>A（可带分镜行前缀或括号）
    const m = seg.match(/(?:^|[\s（(])([AB])([^>→、，,；;（）()]{1,12}?)(?:[>→]([AB]))[）)]?$/);
    if (m) {
      items.push({ actor: m[1], mid: m[2], target: m[3], clause: c.text });
      continue;
    }
    // 形如 A踏步刺B / B剑格挡A / A反撩向B
    const n = seg.match(/(?:^|[\s（(])([AB])([^AB>→]{1,10}?)(?:向|朝)?([AB])[）)]?$/);
    if (n) items.push({ actor: n[1], mid: n[2], target: n[3], clause: c.text });
  }
  const facts = [];
  const usedDef = new Set();
  for (const a of items) {
    const ra = resolveAttackActionFromText(a.mid);
    if (!ra || !isEngagementActionEligible(ra.actionId, 'attack')) continue;
    let defItem = null, defRes = null;
    for (let i = 0; i < items.length; i++) {
      if (usedDef.has(i)) continue;
      const d = items[i];
      if (d.actor !== a.target || (d.target && d.target !== a.actor)) continue;
      const rd = resolveDefenseActionFromText(d.mid);
      if (!rd || !isEngagementActionEligible(rd.actionId, 'defense')) continue;
      defItem = d; defRes = rd; break;
    }
    if (!defItem) continue;
    usedDef.add(items.indexOf(defItem));
    const pair = resolvePairEngagement(ra.actionId, defRes.actionId) || {};
    facts.push({
      id: `lc${facts.length + 1}`, kind: 'attack', mode: pair.mode || 'explicit-weapon',
      attacker: a.actor, defender: a.target,
      attackAction: ra.actionId, defenseAction: defRes.actionId,
      attackClause: a.clause, defenseClause: defItem.clause,
      ambiguousContext: false, clauseIndex: null, source: 'compact-letter-cue',
    });
  }
  return facts;
}

/**
 * 抽取故事层显式攻守事实。
 * @returns {{
 *   schema:string, facts:Array<object>, relations:Array<object>, ambiguous:boolean,
 *   warnings:Array<{code:string,message:string,clause?:string}>,
 *   roleAliases:{A:string[],B:string[]}, storyEventsCount:number, clauseFacts:Array<object>
 * }}
 */
export function extractCombatFacts(storyText, options = {}) {
  const src = String(storyText || '');
  const baseRegistry = options.registry || roleRegistryWithFacts(src);
  // 注册表对象/别名数组可能是只读的：复制出可写的 effectiveRegistry，避免修改调用方状态
  const registry = {
    ...baseRegistry,
    aliases: {
      A: [...(((baseRegistry.aliases && baseRegistry.aliases.A) || []))],
      B: [...(((baseRegistry.aliases && baseRegistry.aliases.B) || []))],
    },
  };
  // WP28：A/B 本身就是合法角色代号，必须进别名表供 rolesMentionedIn 命中
  if (!registry.aliases.A.includes('A')) registry.aliases.A.push('A');
  if (!registry.aliases.B.includes('B')) registry.aliases.B.push('B');
  // WP33：天干单字代号「甲/乙」显式注册为 A/B 别名，保证主宾解析能直接命中（而非只依赖兜底）
  const srcForRole = src.replace(/甲板/g, '');
  if (srcForRole.includes('甲') && !registry.aliases.A.includes('甲')) registry.aliases.A.push('甲');
  if (srcForRole.includes('乙') && !registry.aliases.B.includes('乙')) registry.aliases.B.push('乙');
  // 仅当调用方未传 registry 时，才把我们发现的专名写回 effectiveRegistry（避免覆盖上游已确认的 cast 映射）
  const discoveredRoleAliases = options.registry ? { A: [], B: [] } : ensureRoleAliases(src, registry);
  const clauses = splitStoryClauses(src);
  const warnings = [];
  let ambiguous = false;
  const events = (() => {
    try { return extractStoryEvents(src, registry).events || []; } catch (_) { return []; }
  })();

  const clauseFacts = [];
  let pendingAttack = null; // 同一句/相邻分句里等待防守的事实
  for (let idx = 0; idx < clauses.length; idx++) {
    const c = clauses[idx];
    const t = c.text;
    const atkSpan = findAttackSpanInClause(t);
    const defSpan = findDefenseSpanInClause(t);
    const atkIdx = atkSpan ? atkSpan.index : -1;
    const defIdx = defSpan ? defSpan.index : -1;
    const hasAtkVerb = atkIdx >= 0;
    const hasDefVerb = defIdx >= 0;
    if (!hasAtkVerb && !hasDefVerb) {
      if (COMBAT_AMBIGUOUS_RE.test(t)) {
        ambiguous = true;
        clauseFacts.push({ clause: t, kind: 'ambiguous', start: c.start, end: c.end });
      }
      continue;
    }
    if (COMBAT_AMBIGUOUS_RE.test(t) && !hasAtkVerb && !hasDefVerb) ambiguous = true;
    // —— 攻击子句 ——
    if (hasAtkVerb) {
      const verbStart = atkSpan ? atkSpan.index : atkIdx;
      const verbEnd = atkSpan ? Math.max(atkSpan.end, verbStart + 1) : verbStart + 2;
      const subj = pickSubjectBeforeVerb(t, verbStart, registry);
      const obj = pickObjectAfterVerb(t, verbEnd, registry);
      let attacker = subj && subj.role;
      let defender = obj && obj.role;
      if (!attacker && obj && obj.role) attacker = obj.role === 'A' ? 'B' : 'A';
      if (attacker && !defender) defender = attacker === 'A' ? 'B' : 'A';
      const attackRes = resolveAttackActionFromText(t);
      if (!attacker || !defender || attacker === defender) {
        warnings.push({ code: 'combat-facts-attacker-unresolved', message: '攻击子句未解析出明确主客，跳过 W10 提案', clause: t });
        clauseFacts.push({ clause: t, kind: 'attack', skipped: true, reason: 'actor-unresolved', start: c.start, end: c.end, ambiguous });
        continue;
      }
      if (!attackRes) {
        warnings.push({ code: 'combat-facts-attack-action-unmapped', message: '攻击动词未映射到武器攻击动作目录，跳过 W10 提案', clause: t });
        clauseFacts.push({ clause: t, kind: 'attack', skipped: true, reason: 'action-unmapped', start: c.start, end: c.end, ambiguous });
        continue;
      }
      const fact = {
        id: `cf${clauseFacts.length + 1}`,
        kind: 'attack',
        mode: 'explicit-weapon',
        attacker, defender,
        attackAction: attackRes.actionId,
        attackActionSource: attackRes.source,
        attackClause: t,
        defenseAction: null,
        defenseClause: null,
        ambiguousContext: ambiguous,
        clauseIndex: idx,
        start: c.start, end: c.end,
      };
      clauseFacts.push({ clause: t, kind: 'attack', factId: fact.id, attacker, defender, attackAction: fact.attackAction, start: c.start, end: c.end, ambiguous });
      pendingAttack = fact;
      // 同一个分句里若也出现防守词（如「阿梨刺向沈砚，沈砚横剑格挡」被按逗号分句，通常不会同句；保留同句支持）
      if (!hasDefVerb) continue;
    }
    // —— 防守子句（或同句攻防）——
    if (hasDefVerb || pendingAttack) {
      const verbStart = defSpan ? defSpan.index : Math.max(0, defIdx);
      const verbEnd = defSpan ? Math.max(defSpan.end, verbStart + 1) : verbStart + 2;
      let defender = null;
      if (hasDefVerb) {
        const subj = pickSubjectBeforeVerb(t, verbStart, registry);
        const obj = pickObjectAfterVerb(t, verbEnd, registry);
        defender = subj && subj.role;
        if (!defender && obj && obj.role) defender = obj.role;
      }
      if (!defender && pendingAttack) defender = pendingAttack.defender;
      const defRes = hasDefVerb ? resolveDefenseActionFromText(t) : null;
      if (!hasDefVerb) {
        // 无防守招式的「攻击后」子句不强行补防守（如「两人兵器相撞」）
        continue;
      }
      if (!defRes) {
        warnings.push({ code: 'combat-facts-defense-action-unmapped', message: '防守招式未映射到武器防守动作目录', clause: t });
        clauseFacts.push({ clause: t, kind: 'defense', skipped: true, reason: 'action-unmapped', start: c.start, end: c.end, ambiguous });
        continue;
      }
      if (!pendingAttack) {
        // 只有防守、前面没有攻击：不伪造攻击方
        warnings.push({ code: 'combat-facts-defense-without-attacker', message: '防守子句没有对应的显式攻击子句，跳过 W10 提案', clause: t });
        clauseFacts.push({ clause: t, kind: 'defense', skipped: true, reason: 'no-pending-attack', start: c.start, end: c.end, ambiguous });
        continue;
      }
      if (!defender) defender = pendingAttack.defender;
      if (defender !== pendingAttack.defender) {
        // 防守者不是攻击目标：不把无关防守硬配成对
        warnings.push({ code: 'combat-facts-defense-subject-mismatch', message: '防守子句主语不是被攻击对象，跳过配对', clause: t });
        clauseFacts.push({ clause: t, kind: 'defense', skipped: true, reason: 'subject-mismatch', start: c.start, end: c.end, ambiguous });
        continue;
      }
      pendingAttack.defenseAction = defRes.actionId;
      pendingAttack.defenseActionSource = defRes.source;
      pendingAttack.defenseClause = t;
      pendingAttack.ambiguousContext = pendingAttack.ambiguousContext || ambiguous || COMBAT_AMBIGUOUS_RE.test(t);
      // 补齐防守事实的 clause 记录
      clauseFacts.push({ clause: t, kind: 'defense', factId: pendingAttack.id, defender, defenseAction: defRes.actionId, start: c.start, end: c.end, ambiguous });
      pendingAttack = null;
    }
  }

  // 只有攻击、没有防守招式的：保留攻击事实用于诊断，但不作为完整 W10 关系提案（需攻防成对）
  const completeFacts = [];
  // 从 clauseFacts 中提取完整事实（攻击+防守成对）
  const factMap = new Map();
  for (const cf of clauseFacts) {
    if (!cf.factId) continue;
    let rec = factMap.get(cf.factId);
    if (!rec) { rec = { id: cf.factId, attacker: cf.attacker, defender: cf.defender, attackAction: cf.attackAction, attackClause: cf.clause, mode: 'explicit-weapon', clauseIndex: null }; factMap.set(cf.factId, rec); }
    if (cf.kind === 'defense') { rec.defenseAction = cf.defenseAction; rec.defenseClause = cf.clause; }
  }
  for (const rec of factMap.values()) {
    if (!rec.defenseAction) continue;
    // 找 attack clause 所在下标
    const atkClauseRec = clauseFacts.find((cf) => cf.factId === rec.id && cf.kind === 'attack');
    rec.clauseIndex = atkClauseRec ? clauses.findIndex((c) => c.text === rec.attackClause) : -1;
    rec.ambiguousContext = !!ambiguous;
    completeFacts.push(rec);
  }
  // 若全文只有「两人交锋/打斗」等无明确招式：ambiguous=true、facts=[]、固定诊断码
  if (!completeFacts.length && ambiguous) {
    warnings.push({ code: 'combat-facts-ambiguous', message: '文本只有笼统交锋/打斗描述，没有明确主客与招式；不生成 W10 武器对，保留通用兜底' });
  } else if (ambiguous && completeFacts.length) {
    warnings.push({ code: 'combat-facts-ambiguous-context', message: '文本含笼统交锋词，但存在明确招式子句；仅对明确子句生成 W10 提案' });
  }
  for (const w of warnings) if (!w.code) w.code = 'combat-facts-warning';

  // WP28：显式结构化 cue / 紧凑字母 cue 事实优先；散文路径若与之冲突（同对角色或同句被判反）以确定性 cue 为准
  const detFacts = [...extractStructuredCuePairs(src), ...extractCompactLetterPairs(src)];
  if (detFacts.length) {
    const detPairKeys = new Set(detFacts.map((f) => `${f.attacker}:${f.defender}:${f.attackAction}:${f.defenseAction}`));
    const detRolePairs = new Set(detFacts.map((f) => `${f.attacker}->${f.defender}`));
    const detClauses = new Set(detFacts.flatMap((f) => [f.attackClause, f.defenseClause].filter(Boolean)));
    const merged = detFacts.slice();
    for (const f of completeFacts) {
      if (detPairKeys.has(`${f.attacker}:${f.defender}:${f.attackAction}:${f.defenseAction}`)) continue;
      if (detRolePairs.has(`${f.attacker}->${f.defender}`) || detRolePairs.has(`${f.defender}->${f.attacker}`)) continue;
      if (detClauses.has(f.attackClause) || detClauses.has(f.defenseClause)) continue;
      merged.push(f);
    }
    for (const f of merged) f.factId = f.id;
    return {
      schema: COMBAT_FACTS_SCHEMA,
      facts: merged,
      relations: merged.map((f) => ({ attacker: f.attacker, defender: f.defender, attackAction: f.attackAction, defenseAction: f.defenseAction, mode: f.mode, factId: f.id })),
      ambiguous, ambiguousOnly: false, warnings, roleAliases: discoveredRoleAliases,
      roleAliasesEffective: { A: discoveredRoleAliases.A.slice(), B: discoveredRoleAliases.B.slice() },
      storyEventsCount: events.length, clauseFacts,
    };
  }

  return {
    schema: COMBAT_FACTS_SCHEMA,
    facts: completeFacts,
    relations: completeFacts.map((f) => ({
      attacker: f.attacker, defender: f.defender,
      attackAction: f.attackAction, defenseAction: f.defenseAction,
      mode: f.mode, factId: f.id,
    })),
    ambiguous,
    ambiguousOnly: ambiguous && completeFacts.length === 0,
    warnings,
    roleAliases: discoveredRoleAliases,
    // 只回传专名别名（不含默认词表），供 analyzer.buildRoleRegistry({roleAliases}) 合并且不破坏默认别名
    roleAliasesEffective: {
      A: discoveredRoleAliases.A.slice(),
      B: discoveredRoleAliases.B.slice(),
    },
    storyEventsCount: events.length,
    clauseFacts,
  };
}

/** 是否需要在攻击前插入接近走位：默认出生间距 8m 超出武器有效范围时，走位到 2m */
export function evaluateCombatApproach(fact, options = {}) {
  const pair = resolvePairEngagement(fact.attackAction, fact.defenseAction) || {};
  const maxRange = Number.isFinite(pair.maxRange) ? pair.maxRange : 3.0;
  const minRange = Number.isFinite(pair.minRange) ? pair.minRange : 0.7;
  const explicitDist = options.initialDistance != null ? Number(options.initialDistance) : null;
  const initial = Number.isFinite(explicitDist) && explicitDist > 0 ? explicitDist : COMBAT_FACTS_DEFAULT_SPAWN_SEPARATION;
  const needed = initial > maxRange + 1e-6 || initial < minRange - 1e-6;
  const targetSeparation = Math.max(minRange, Math.min(maxRange, 2.0));
  return { needed, initialDistance: initial, maxRange, minRange, targetSeparation, pairOk: pair.ok !== false };
}

/** 生成结构化动作清单里的攻守 token（供分镜 desc 注入，parseStructuredActionCues 消费） */
export function buildCombatCueTokens(fact, options = {}) {
  const tokens = [];
  // WP33/WP31-S4：接近 walk 清单默认关闭（insertWalkCard:false 默认），只有调用方显式 opt-in 才写 A行走、B行走。
  const approach = options.approach === true;
  if (approach) {
    tokens.push(`${fact.attacker}${COMBAT_APPROACH_WALK_ALIASES.walk}`);
    tokens.push(`${fact.defender}${COMBAT_APPROACH_WALK_ALIASES.walk}`);
  }
  const aMeta = getActionMeta(fact.attackAction) || {};
  const dMeta = getActionMeta(fact.defenseAction) || {};
  const aLabel = (aMeta.cn && aMeta.cn[0]) || fact.attackAction;
  const dLabel = (dMeta.cn && dMeta.cn[0]) || fact.defenseAction;
  tokens.push(`${fact.attacker}${aLabel}>${fact.defender}`);
  tokens.push(`${fact.defender}${dLabel}>${fact.attacker}`);
  return tokens;
}

/** 给分镜行追加结构化攻守清单（同一 fact 只注入一次；有明确招式才注入） */
export function injectCombatCuesIntoShotDesc(shotDesc, facts, state = { injected: new Set() }, options = {}) {
  const desc = String(shotDesc || '');
  if (!desc || !Array.isArray(facts) || !facts.length) return { desc, injectedIds: [] };
  const tokens = [];
  const injectedIds = [];
  for (const fact of facts) {
    if (!fact || !fact.attackAction || !fact.defenseAction) continue;
    if (state.injected.has(fact.id)) continue;
    const inAtk = fact.attackClause && desc.includes(fact.attackClause);
    const inDef = fact.defenseClause && desc.includes(fact.defenseClause);
    if (!inAtk && !inDef) continue;
    // 不再按默认 initialDistance=8m 恒真推断「需要接近 walk」；接近走卡必须由调用方显式声明 insertApproachWalk:true。
    const cue = buildCombatCueTokens(fact, { approach: options.insertApproachWalk === true });
    const marker = `（${cue.join('、')}）`;
    if (!desc.includes(marker)) tokens.push(...cue);
    state.injected.add(fact.id);
    injectedIds.push(fact.id);
  }
  if (!tokens.length) return { desc, injectedIds };
  const uniq = [...new Set(tokens)];
  // 必须放在 desc 最前：storyboardToMacro 的 parseStructuredActionCues 取扫描到的第一个全合法括号组，
  // 若该镜原本已有 analyzer 生成的结构化组（如（A拔剑）），追加在后会被忽略 ⇒ 前置保证攻守清单优先消费。
  return { desc: `（${uniq.join('、')}）` + desc, injectedIds };
}

/**
 * 解析宏文本中的人物动作节点（按 track 分组）。
 * WP28 F1：任何非 [人物X] 区块头都立即清空 track，杜绝 [镜头]/[特效]/[字幕] 泄漏到 B 轨。
 */
export function parseMacroActionNodes(macroText) {
  const nodes = [];
  let track = null;
  const lines = String(macroText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = line.match(/^\s*\[人物([A-D])\]\s*$/);
    if (sec) { track = sec[1]; continue; }
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) { track = null; continue; }
    if (!track) continue;
    const m = line.match(/^\s*(\d+(?:\.\d+)?)\s*:\s*([a-zA-Z0-9_]+)(.*)$/);
    if (!m) continue;
    const time = Number(m[1]);
    const type = m[2];
    const rest = m[3] || '';
    const durM = rest.match(/\bdur=(\d+(?:\.\d+)?)/);
    const targetM = rest.match(/\btarget=([A-D])\b/);
    const pathM = rest.match(/\bpath=([^\s]+)/);
    const nidM = rest.match(/\bnid=([A-Za-z0-9_-]+)/);
    const speedM = rest.match(/\bspeed=(\d+(?:\.\d+)?)/);
    nodes.push({
      track, time, type,
      duration: durM ? Number(durM[1]) : null,
      target: targetM ? targetM[1] : null,
      path: pathM ? pathM[1] : null,
      speed: speedM ? Number(speedM[1]) : null,
      nodeId: nidM ? nidM[1] : null, lineIndex: i, raw: line,
    });
  }
  return nodes;
}

/** WP28 F3：同轨避让/走位占用的有效时长（显式 dur > path/speed > face/look_at 0.2s > 默认 2.0s） */
export function macroNodeOccupancy(node) {
  if (!node || !node.type) return 2.0;
  if (node.type === 'face' || node.type === 'look_at') return 0.2;
  if (Number.isFinite(node.duration) && node.duration > 0) return node.duration;
  if (/^(walk|run|run_fast|sprint)$/.test(node.type) && node.path) {
    const pts = String(node.path).split(';').map((seg) => seg.split(',').map(Number)).filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (pts.length >= 2) {
      let dist = 0;
      for (let i = 1; i < pts.length; i++) dist += Math.hypot(pts[i][0] - pts[i - 1][0], (pts[i][2] ?? 0) - (pts[i - 1][2] ?? 0));
      const speed = Number.isFinite(node.speed) && node.speed > 0 ? node.speed : (/^(run|run_fast|sprint)$/.test(node.type) ? 4 : 2);
      if (dist > 0) return Math.max(0.4, Math.min(6, dist / speed));
    }
  }
  return 2.0;
}

function contactOfNode(node) {
  const meta = getActionMeta(node.type) || {};
  const dur = Number.isFinite(node.duration) ? node.duration : macroNodeOccupancy(node);
  return contactTime({ time: node.time, duration: dur, type: node.type }, meta);
}

/**
 * 从最终宏文本反推 combatRelations：只对显式 facts 匹配，要求：
 * 攻/防节点在各自角色轨、类型一致、target 互指对方、W10 eligible、接触时差 ≤ tolerance；
 * 任一项不满足 → 跳过并 warning，不胡乱配对。
 */
export function deriveCombatRelationsFromMacro(macroText, facts, options = {}) {
  const nodes = parseMacroActionNodes(macroText);
  const tolerance = Number.isFinite(options.tolerance) ? Number(options.tolerance) : W10_DEFAULT_CONTACT_TOLERANCE;
  const relations = [];
  const warnings = [];
  const debug = [];
  const factList = Array.isArray(facts) ? facts : [];
  for (const fact of factList) {
    if (!fact || !fact.attackAction || !fact.defenseAction) continue;
    const pair = resolvePairEngagement(fact.attackAction, fact.defenseAction) || {};
    if (pair.ok === false || !pair.attack?.eligible || !pair.defense?.eligible) {
      warnings.push({ code: 'combat-relation-not-w10-eligible', message: `动作对 ${fact.attackAction}/${fact.defenseAction} 不是 W10 武器近战对，跳过`, factId: fact.id });
      debug.push({ factId: fact.id, skipped: 'not-w10-eligible' });
      continue;
    }
    const attackCands = nodes.filter((n) => n.track === fact.attacker && n.type === fact.attackAction && n.target === fact.defender);
    const defenseCands = nodes.filter((n) => n.track === fact.defender && n.type === fact.defenseAction && n.target === fact.attacker);
    if (!attackCands.length || !defenseCands.length) {
      const miss = [];
      if (!attackCands.length) miss.push(`攻击节点缺口（${fact.attacker}:${fact.attackAction}>${fact.defender}）`);
      if (!defenseCands.length) miss.push(`防守节点缺口（${fact.defender}:${fact.defenseAction}>${fact.attacker}）`);
      warnings.push({ code: 'combat-relation-node-missing', message: miss.join('；') + '，跳过 W10 提案', factId: fact.id });
      debug.push({ factId: fact.id, skipped: 'node-missing', attackCount: attackCands.length, defenseCount: defenseCands.length });
      continue;
    }
    let best = null;
    for (const an of attackCands) {
      for (const dn of defenseCands) {
        const ac = contactOfNode(an);
        const dc = contactOfNode(dn);
        const gap = Number(Math.abs(ac - dc).toFixed(4));
        if (!best || gap < best.gap) best = { an, dn, ac, dc, gap };
      }
    }
    const pairTol = pair.mode === 'thrown'
      ? (Number.isFinite(options.thrownTolerance) ? Number(options.thrownTolerance) : W10_THROWN_CONTACT_TOLERANCE)
      : tolerance;
    if (!best || best.gap > pairTol + 1e-6) {
      warnings.push({ code: 'combat-relation-contact-mismatch', message: `攻防接触时差 ${best ? best.gap.toFixed(3) : '?'}s 超过容忍 ${pairTol}s（${pair.mode === 'thrown' ? 'thrown' : 'melee'} 口径），跳过 W10 提案`, factId: fact.id });
      debug.push({ factId: fact.id, skipped: 'contact-mismatch', gap: best ? best.gap : null });
      continue;
    }
    relations.push({
      schema: COMBAT_FACTS_SCHEMA,
      id: `${fact.id || 'cf'}:${fact.attacker}->${fact.defender}`,
      factId: fact.id || null,
      attacker: fact.attacker,
      defender: fact.defender,
      attackAction: fact.attackAction,
      defenseAction: fact.defenseAction,
      attackNodeId: best.an.nodeId || null,
      defenseNodeId: best.dn.nodeId || null,
      attackTime: best.an.time,
      defenseTime: best.dn.time,
      attackContactAt: Number(best.ac.toFixed(4)),
      defenseContactAt: Number(best.dc.toFixed(4)),
      contactGap: best.gap,
      mode: pair.mode || 'melee_weapon',
      profileId: pair.profileId || 'melee_weapon',
      contactDistance: pair.contactDistance ?? 1.6,
      maxCorrection: pair.maxCorrection ?? 0,
      maxRange: pair.maxRange ?? 3.0,
      ambiguousContext: !!fact.ambiguousContext,
      source: 'story-combat-facts',
    });
    debug.push({ factId: fact.id, ok: true, gap: best.gap, attackTime: best.an.time, defenseTime: best.dn.time });
  }
  return { relations, warnings, debug, nodes };
}

/**
 * API 宏出口的确定性接触对齐：LLM 独立排了攻/防动作起点，常出现接触错拍；
 * 这里按同一份接触相位真值，把防守动作起点移到攻击接触时刻（四舍五入 0.1s），
 * 与本地 planStructuredActionCues 的「只调防守起点、不改时长」口径一致。
 * 若目标起点为负、或会与同角色轨其它动作重叠，则保持原样并记入 skipped，绝不硬改。
 */
export function alignDefenseTimingToContactInMacro(macroText, facts, options = {}) {
  const tolerance = Number.isFinite(options.tolerance) ? Number(options.tolerance) : W10_DEFAULT_CONTACT_TOLERANCE;
  const text = String(macroText || '');
  const lines = text.split(/\r?\n/);
  const nodes = parseMacroActionNodes(text);
  const changed = [];
  const skipped = [];
  const factList = Array.isArray(facts) ? facts : [];
  for (const fact of factList) {
    if (!fact || !fact.attackAction || !fact.defenseAction) continue;
    const pair = resolvePairEngagement(fact.attackAction, fact.defenseAction) || {};
    if (pair.ok === false || !pair.attack?.eligible || !pair.defense?.eligible) continue;
    const pairTol = pair.mode === 'thrown'
      ? (Number.isFinite(options.thrownTolerance) ? Number(options.thrownTolerance) : W10_THROWN_CONTACT_TOLERANCE)
      : tolerance;
    const attackCands = nodes.filter((n) => n.track === fact.attacker && n.type === fact.attackAction && n.target === fact.defender);
    const defenseCands = nodes.filter((n) => n.track === fact.defender && n.type === fact.defenseAction && n.target === fact.attacker);
    if (!attackCands.length || !defenseCands.length) continue;
    let best = null;
    for (const an of attackCands) {
      for (const dn of defenseCands) {
        const ac = contactOfNode(an);
        const dc = contactOfNode(dn);
        const gap = Math.abs(ac - dc);
        if (!best || gap < best.gap) best = { an, dn, ac, dc, gap };
      }
    }
    if (!best || best.gap <= pairTol + 1e-6) continue;
    const dur = Number.isFinite(best.dn.duration) ? best.dn.duration : 2.0;
    const phaseOffset = contactOfNode({ ...best.dn, time: 0 });
    const phaseRatio = dur > 0 ? phaseOffset / dur : 0.5;
    const desiredRaw = best.ac - phaseOffset;
    if (!Number.isFinite(desiredRaw)) {
      skipped.push({ factId: fact.id || null, reason: 'desired-non-finite' });
      continue;
    }
    if (desiredRaw < 0) {
      // WP33：防守接触相位比进攻更靠后时，单独把防守截到 0 会把接触差硬拉开。
      // 改为「防守放 0s 起点、进攻起点顺延 deficit」同步平移（不改双方 dur），并同时校验两轨无重叠。
      const atkDur = Number.isFinite(best.an.duration) ? best.an.duration : 2.0;
      const atkPhaseOffset = contactOfNode({ ...best.an, time: 0 });
      const targetDefT = 0;
      const targetAtkT = Math.max(0, Math.round((phaseOffset - atkPhaseOffset) * 10) / 10);
      const mkIntervals = (tr, skipLine) => nodes.filter((n) => n.track === tr && n.lineIndex !== skipLine)
        .map((o) => ({ start: o.time, end: o.time + macroNodeOccupancy(o) }))
        .filter((iv) => iv.end - iv.start > 0.05);
      const freeOn = (ivs, t, d) => ivs.every((iv) => t >= iv.end - 1e-6 || t + d <= iv.start + 1e-6);
      const okDef = freeOn(mkIntervals(best.dn.track, best.dn.lineIndex), targetDefT, dur);
      const okAtk = freeOn(mkIntervals(best.an.track, best.an.lineIndex), targetAtkT, atkDur);
      if (!okDef || !okAtk) {
        skipped.push({ factId: fact.id || null, reason: 'overlap-shift-pair', desired: Number(desiredRaw.toFixed(3)) });
        continue;
      }
      const newAc = targetAtkT + atkPhaseOffset;
      const gapAfter = Math.abs(newAc - (targetDefT + phaseOffset));
      lines[best.an.lineIndex] = lines[best.an.lineIndex].replace(/^(\s*)\d+(?:\.\d+)?(\s*:)/, `$1${String(Number(targetAtkT.toFixed(2)))}$2`);
      lines[best.dn.lineIndex] = lines[best.dn.lineIndex].replace(/^(\s*)\d+(?:\.\d+)?(\s*:)/, `$1${String(Number(targetDefT.toFixed(2)))}$2`);
      changed.push({ factId: fact.id || null, track: best.an.track, type: best.an.type, from: best.an.time, to: targetAtkT, attackShiftForDefensePhase: true, attackContactAt: Number(newAc.toFixed(4)), defenseContactAt: Number((targetDefT + phaseOffset).toFixed(4)), gapBefore: Number(best.gap.toFixed(4)), gapAfter: Number(gapAfter.toFixed(4)) });
      changed.push({ factId: fact.id || null, track: best.dn.track, type: best.dn.type, from: best.dn.time, to: targetDefT, pairedShift: true, attackContactAt: Number(newAc.toFixed(4)), defenseContactAt: Number((targetDefT + phaseOffset).toFixed(4)), gapBefore: Number(best.gap.toFixed(4)), gapAfter: Number(gapAfter.toFixed(4)) });
      best.an.time = targetAtkT; best.dn.time = targetDefT;
      continue;
    }
    const newTime = Math.round(desiredRaw * 10) / 10;
    if (Math.abs(newTime - best.dn.time) <= 1e-9) continue;

    // WP28 F1/F3：用真实区间相交 + 有效占用时长判定同轨冲突（不再用「旧起点前后」切 prevEnd/nextStart）
    const others = nodes.filter((n) => n.track === best.dn.track && n.lineIndex !== best.dn.lineIndex);
    const intervals = others
      .map((o) => ({ start: o.time, end: o.time + macroNodeOccupancy(o) }))
      .filter((iv) => iv.end - iv.start > 0.05);
    const freeFor = (t, d) => intervals.every((iv) => t >= iv.end - 1e-6 || t + d <= iv.start + 1e-6);

    let finalTime = newTime;
    const finalDur = dur; // WP33：时长合同保护——对齐只调起点不改 dur，杜绝相位按比例压短动作时长
    if (!freeFor(finalTime, finalDur)) {
      // 只搜索「不改变 dur」的时间平移候选（保持接触相位比例，接触差在容忍内）
      let found = null;
      for (let step = 0; step <= 30; step++) {
        const dt = Math.round(step * 0.05 * 100) / 100;
        const baseT = best.ac - phaseRatio * dur;
        const cands = step === 0 ? [baseT] : [baseT + dt, baseT - dt];
        for (const cand of cands) {
          const ct = Math.round(cand * 10) / 10;
          if (ct < 0 || !freeFor(ct, finalDur)) continue;
          const gap = Math.abs(best.ac - (ct + phaseRatio * finalDur));
          if (gap <= pairTol + 1e-6 && (!found || gap < found.gap - 1e-6 || (Math.abs(gap - found.gap) <= 1e-6 && Math.abs(ct - newTime) < Math.abs(found.t - newTime)))) {
            found = { t: ct, d: finalDur, gap };
          }
        }
      }
      if (!found) {
        const prevEnd = intervals.filter((iv) => iv.end <= best.dn.time + 1e-6).reduce((m, iv) => Math.max(m, iv.end), 0);
        const nextStart = intervals.filter((iv) => iv.start > best.dn.time).reduce((m, iv) => Math.min(m, iv.start), Infinity);
        skipped.push({ factId: fact.id || null, reason: 'overlap', desired: newTime, prevEnd: Number(prevEnd.toFixed(3)), nextStart: Number.isFinite(nextStart) ? nextStart : null, duration: dur });
        continue;
      }
      finalTime = found.t;
    }

    const oldLine = lines[best.dn.lineIndex];
    const newTimeStr = String(Number(finalTime.toFixed(2)));
    let newLine = oldLine.replace(/^(\s*)\d+(?:\.\d+)?(\s*:)/, `$1${newTimeStr}$2`);
    lines[best.dn.lineIndex] = newLine;
    changed.push({
      factId: fact.id || null, track: best.dn.track, type: best.dn.type,
      from: best.dn.time, to: finalTime, ...(Math.abs(finalDur - dur) > 1e-6 ? { durFrom: dur, durTo: finalDur } : {}),
      attackContactAt: Number(best.ac.toFixed(4)),
      defenseContactAt: Number((finalTime + contactOfNode({ ...best.dn, time: finalTime, duration: finalDur }) - finalTime).toFixed(4)),
      gapBefore: Number(best.gap.toFixed(4)),
      gapAfter: Number(Math.abs(best.ac - (finalTime + contactOfNode({ ...best.dn, time: 0, duration: finalDur }))).toFixed(4)),
    });
    best.dn.time = finalTime;
    best.dn.duration = finalDur;
  }
  return { text: changed.length ? lines.join('\n') : text, changed, skipped };
}

/**
 * API 宏出口的接近走位补齐：LLM 可能让两人在 8m 出生点直接挥剑（超出武器有效范围）。
 * 这里按同一份距离档案/接触相位，在攻击前为攻击者插入一段走向对手的 walk（不改原有动作时长）；
 * 若时间窗太短需要不现实的超速（>6 格/s）才够得着，则跳过并由 diagnostics 保留 warning，绝不硬拉。
 */
export function ensureCombatApproachWalkInMacro(macroText, facts, options = {}) {
  const text = String(macroText || '');
  const lines = text.split(/\r?\n/);
  const meta = new Map();
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const sec = lines[i].match(/^\s*\[人物([A-D])\]\s*$/);
    if (sec) { cur = { id: sec[1], spawnLine: -1, spawn: null }; meta.set(cur.id, cur); continue; }
    if (/^\s*\[[^\]]+\]\s*$/.test(lines[i])) { cur = null; continue; }
    if (!cur) continue;
    const pm = lines[i].match(/\bpos=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (pm) { cur.spawn = [Number(pm[1]), Number(pm[2]), Number(pm[3])]; if (cur.spawnLine < 0) cur.spawnLine = i; }
  }
  let nodes = parseMacroActionNodes(text);
  const maxNid = nodes.reduce((mx, n) => {
    const m = String(n.nodeId || '').match(/(\d+)\s*$/);
    return m ? Math.max(mx, Number(m[1])) : mx;
  }, 0);
  let nextNid = maxNid;
  // WP32-3：站位求解改用 defense-mobility.trackActorPositionAt（与 WP32-5/W10 同源）——
  //   除 walk/run 外，移动防守（5 个一次性位移）的 path 也计入站位，后撤后的距离不再按原地算。
  const movedPosAt = (trackId, atTime) => {
    const m = meta.get(trackId);
    if (!m || !m.spawn) return null;
    return trackActorPositionAt({ spawn: m.spawn, nodes, trackId, atTime });
  };

  const added = [];
  const skipped = [];
  const fmt = (v) => String(Number(Number(v).toFixed(2)));
  for (const fact of (Array.isArray(facts) ? facts : [])) {
    if (!fact || !fact.attackAction || !fact.defenseAction) continue;
    const pair = resolvePairEngagement(fact.attackAction, fact.defenseAction) || {};
    if (pair.ok === false || !pair.attack?.eligible || !pair.defense?.eligible) continue;
    if (pair.supportsRootWarp === false || pair.mode === 'thrown') continue;
    const attackCands = nodes.filter((n) => n.track === fact.attacker && n.type === fact.attackAction && (!n.target || n.target === fact.defender));
    const defenseCands = nodes.filter((n) => n.track === fact.defender && n.type === fact.defenseAction && (!n.target || n.target === fact.attacker));
    if (!attackCands.length || !defenseCands.length) continue;
    let best = null;
    for (const an of attackCands) {
      for (const dn of defenseCands) {
        const gap = Math.abs(contactOfNode(an) - contactOfNode(dn));
        if (!best || gap < best.gap) best = { an, dn, gap };
      }
    }
    const an = best.an;
    const dn = best.dn;
    // WP32-3：防守方是「移动防守」（自带 path 的后撤/侧滚）时，不插接近 walk——
    //   位移由防守动作本身完成，固定位进攻的贴靠交给 W10 动态二次修正（见 combat-playback）；
    //   否则补进来的 walk 会把防守拖向攻击者，抵消后撤/侧移。
    {
      const mobileDef = nodes.some((n) => n.track === fact.defender && n.type === dn.type && /^(retreat_dodge|roll_out|dodge_weapon|dodge|backstep)$/.test(n.type));
      if (mobileDef) {
        skipped.push({ factId: fact.id || null, track: fact.defender, reason: 'defender-mobile-defense-no-approach-walk', defenseType: dn.type });
        continue;
      }
    }
    const contactAt = contactOfNode(an);
    const ap = movedPosAt(fact.attacker, contactAt);
    const dp = movedPosAt(fact.defender, contactAt);
    if (!ap || !dp) continue;
    const dx = dp[0] - ap[0], dz = dp[2] - ap[2];
    const dist = Math.hypot(dx, dz);
    const maxRange = Number(pair.maxRange ?? 3);
    if (dist <= maxRange + 1e-6) continue;
    const desiredDistance = Number(options.targetDistance ?? fact.contactDistance ?? pair.contactDistance ?? 1.6);
    const travel = Math.max(0, dist - desiredDistance);
    if (travel <= 1e-6) continue;
    const attackAt = contactAt;
    const defenseAt = contactOfNode(dn);
    const aHasWalk = nodes.some((n) => n.track === fact.attacker && /^(walk|run)$/.test(n.type) && n.time < an.time + 0.05);
    const bHasWalk = nodes.some((n) => n.track === fact.defender && /^(walk|run)$/.test(n.type) && n.time < dn.time + 0.05);
    const missing = [];
    // WP28 F5：walk 必须落在本角色攻/守动作开始之前的同轨空闲窗内，绝不插进攻守卡片区间里
    if (!aHasWalk) missing.push({ role: 'attack', track: fact.attacker, pos: ap, dirX: dx / dist, dirZ: dz / dist, contactAt: attackAt, actionStart: an.time });
    if (!bHasWalk) missing.push({ role: 'defense', track: fact.defender, pos: dp, dirX: -dx / dist, dirZ: -dz / dist, contactAt: defenseAt, actionStart: dn.time });
    if (!missing.length) continue;
    const moveEach = travel / missing.length;
    const maxSpeed = Number(options.maxSpeed ?? 6);
    const nominalSpeed = Number(options.speed ?? 3);
    for (const mover of missing) {
      const limitEnd = Math.max(0, Math.min(mover.contactAt - 0.05, mover.actionStart - 0.05));
      // 收集同轨已占用区间并合并，求 [0, limitEnd] 内的空闲空隙（从最晚空隙往前找）
      const occ = nodes
        .filter((n) => n.track === mover.track)
        .map((n) => ({ start: n.time, end: n.time + macroNodeOccupancy(n) }))
        .filter((iv) => iv.end > iv.start + 0.05)
        .sort((a, b) => a.start - b.start);
      const merged = [];
      for (const iv of occ) {
        const last = merged[merged.length - 1];
        if (last && iv.start <= last.end + 1e-6) last.end = Math.max(last.end, iv.end);
        else merged.push({ ...iv });
      }
      const gaps = [];
      let cursor = 0;
      for (const iv of merged) {
        if (iv.start > cursor + 1e-6) gaps.push({ g0: cursor, g1: Math.min(limitEnd, iv.start) });
        cursor = Math.max(cursor, iv.end);
        if (cursor >= limitEnd - 1e-6) break;
      }
      if (cursor < limitEnd - 1e-6) gaps.push({ g0: cursor, g1: limitEnd });
      const usable = gaps.filter((g) => g.g1 > g.g0 + 0.05).sort((a, b) => b.g1 - a.g1 || (b.g1 - b.g0) - (a.g1 - a.g0));

      let placed = null;
      for (const g of usable) {
        const avail = Math.min(g.g1 - g.g0, limitEnd - g.g0);
        if (avail < 0.4 - 1e-6) continue;
        let speed = Math.min(maxSpeed, nominalSpeed);
        if (moveEach / speed > avail) speed = Math.min(maxSpeed, moveEach / Math.max(0.25, avail - 0.05));
        if (!(speed > 0) || speed > maxSpeed + 1e-6) continue;
        const dur = Math.ceil((moveEach / speed) * 10) / 10;
        if (dur > avail + 1e-6 || dur < 0.4 - 1e-6) continue;
        const start = Math.max(0, Math.round((g.g1 - dur) * 10) / 10);
        if (start < g.g0 - 1e-6 || start + dur > limitEnd + 1e-6) continue;
        placed = { start, dur, speed: Number(speed.toFixed(2)) };
        break;
      }
      if (!placed) {
        skipped.push({ factId: fact.id || null, track: mover.track, reason: 'no-free-window', actionStart: mover.actionStart, limitEnd: Number(limitEnd.toFixed(3)), travel: moveEach });
        continue;
      }
      const tx = mover.pos[0] + mover.dirX * moveEach;
      const tz = mover.pos[2] + mover.dirZ * moveEach;
      nextNid += 1;
      const nid = `n${String(nextNid).padStart(3, '0')}`;
      const line = `${fmt(placed.start)}: walk path=${fmt(mover.pos[0])},${fmt(mover.pos[1])},${fmt(mover.pos[2])};${fmt(tx)},${fmt(mover.pos[1])},${fmt(tz)} speed=${fmt(placed.speed)} dur=${fmt(placed.dur)} nid=${nid}`;
      const spawnLine = meta.get(mover.track)?.spawnLine ?? -1;
      if (spawnLine < 0) { skipped.push({ factId: fact.id || null, track: mover.track, reason: 'spawn-line-missing' }); continue; }
      lines.splice(spawnLine + 1, 0, line);
      nodes = parseMacroActionNodes(lines.join('\n'));
      const rebuilt = new Map();
      let curSec = null;
      for (let i = 0; i < lines.length; i++) {
        const sec = lines[i].match(/^\s*\[人物([A-D])\]\s*$/);
        if (sec) { curSec = sec[1]; rebuilt.set(curSec, { id: curSec, spawnLine: -1, spawn: meta.get(curSec)?.spawn || null }); continue; }
        if (/^\s*\[[^\]]+\]\s*$/.test(lines[i])) { curSec = null; continue; }
        if (curSec && rebuilt.get(curSec).spawnLine < 0 && /\bpos=/.test(lines[i])) rebuilt.get(curSec).spawnLine = i;
      }
      for (const k of rebuilt.keys()) meta.set(k, rebuilt.get(k));
      added.push({
        factId: fact.id || null, track: mover.track, role: mover.role, nid, start: placed.start, dur: placed.dur, speed: placed.speed,
        from: mover.pos, to: [tx, mover.pos[1], tz], baseDistanceBefore: Number(dist.toFixed(2)), moveDistance: Number(moveEach.toFixed(2)),
      });
    }
  }
  return { text: added.length ? lines.join('\n') : text, added, skipped };
}

/** 检测宏中每个角色首次攻击/防守前是否已有走位（用于「初始超范围」诊断） */
export function inspectApproachWalkInMacro(macroText, relations) {
  const nodes = parseMacroActionNodes(macroText);
  const out = [];
  for (const rel of relations || []) {
    const aWalk = nodes.some((n) => n.track === rel.attacker && (n.type === 'walk' || n.type === 'run') && n.time <= rel.attackTime + 0.05);
    const bWalk = nodes.some((n) => n.track === rel.defender && (n.type === 'walk' || n.type === 'run') && n.time <= rel.defenseTime + 0.05);
    out.push({ relationId: rel.id, attackerWalk: aWalk, defenderWalk: bWalk, lacksWalk: !aWalk || !bWalk });
  }
  return out;
}

export function summarizeCombatFacts(result) {
  if (!result) return null;
  return {
    schema: COMBAT_FACTS_SCHEMA,
    factCount: Array.isArray(result.facts) ? result.facts.length : 0,
    relationCount: Array.isArray(result.relations) ? result.relations.length : 0,
    ambiguous: !!result.ambiguous,
    ambiguousOnly: !!result.ambiguousOnly,
    warnings: (result.warnings || []).map((w) => w.code),
    storyEventsCount: result.storyEventsCount || 0,
    roleAliases: result.roleAliases || null,
  };
}

/** 一次性的转换诊断聚合：故事层事实 + 宏节点关系反推 + 接近走位检查（本地/API 出口共用） */
/** 从分镜文本还原可读散文（去掉父分镜前缀/机读 cue 组/机器括注，· 视作分句标点） */
export function extractStoryTextFromStoryboard(storyboardText) {
  const clauses = [];
  for (const line of String(storyboardText || '').split(/\r?\n/)) {
    if (!/^\s*镜头\s*\d+/.test(line)) continue;
    const parts = line.split('|');
    if (parts.length < 3) continue;
    let desc = parts.slice(2).join('|');
    // 先剔含 > 或 → 的结构化 cue 括号组，再按镜头说明分隔符 → 截断，避免把 cue 里的 → 当分隔符
    desc = desc.replace(/[（(][^（）()]*[>→][^（）()]*[）)]/g, '');
    const arrow = desc.indexOf('→');
    if (arrow >= 0) desc = desc.slice(0, arrow);
    desc = desc.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').replace(/〔[^〕]*〕/g, '').replace(/[·•]/g, '，').trim();
    if (desc) clauses.push(desc);
  }
  return clauses.join('。');
}

function _factsResultFromList(facts, extra = {}) {
  return {
    schema: COMBAT_FACTS_SCHEMA,
    facts,
    relations: facts.map((f) => ({ attacker: f.attacker, defender: f.defender, attackAction: f.attackAction, defenseAction: f.defenseAction, mode: f.mode, factId: f.id })),
    ambiguous: false, ambiguousOnly: false, warnings: [], roleAliases: { A: [], B: [] }, roleAliasesEffective: { A: [], B: [] },
    storyEventsCount: 0, clauseFacts: [], ...extra,
  };
}

/** WP29：逐镜抽取散文紧凑 cue 的输入段，禁止把整篇分镜拼成一篇散文导致跨镜错配。 */
function extractShotCombatProse(storyboardText) {
  const out = [];
  for (const line of String(storyboardText || '').split(/\r?\n/)) {
    if (!/^\s*镜头\s*\d+/.test(line)) continue;
    const parts = line.split('|');
    if (parts.length < 3) continue;
    let desc = parts.slice(2).join('|');
    // 先剔含 > / → 的机器 cue 括注组（结构化清单另有 extractStructuredCuePairs 优先消费），
    // 再按镜头说明分隔符 → 截断，最后去机器括注/〔nid〕/· 分句标点（与 extractStoryTextFromStoryboard 同口径）。
    desc = desc.replace(/[（(][^（）()]*[>→][^（）()]*[）)]/g, '');
    const arrow = desc.indexOf('→');
    if (arrow >= 0) desc = desc.slice(0, arrow);
    desc = desc.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').replace(/〔[^〕]*〕/g, '').replace(/[·•]/g, '，').trim();
    if (desc) out.push(desc);
  }
  return out;
}

/** 从分镜文本提取攻守事实：结构化 cue 优先 → 逐镜紧凑字母 cue → 逐镜散文（禁止跨镜配对） */
export function extractCombatFactsFromStoryboard(storyboardText) {
  const sb = String(storyboardText || '');
  const cueFacts = extractStructuredCuePairs(sb);
  if (cueFacts.length) return _factsResultFromList(cueFacts, { source: 'storyboard-cue' });
  // WP29：逐镜独立配对（每个镜头重置 usedDef），不把镜头2的攻击句配到镜头4的防守句。
  const shotProses = extractShotCombatProse(sb);
  if (shotProses.length) {
    const compact = [];
    for (const desc of shotProses) {
      for (const f of extractCompactLetterPairs(desc)) {
        compact.push({ ...f, id: `lc${compact.length + 1}` });
      }
    }
    if (compact.length) return _factsResultFromList(compact, { source: 'storyboard-compact' });
    // 逐镜 prose 抽取（禁止整篇拼接 fallback 重新引入跨镜错配）。
    const facts = [];
    const warnings = [];
    let ambiguous = false;
    for (const desc of shotProses) {
      const r = extractCombatFacts(desc);
      for (const f of (r.facts || [])) facts.push({ ...f, id: `lc${facts.length + 1}` });
      warnings.push(...(r.warnings || []));
      if (r.ambiguous) ambiguous = true;
    }
    return _factsResultFromList(facts, { source: 'storyboard-prose', warnings, ambiguous });
  }
  const proseText = extractStoryTextFromStoryboard(sb);
  return extractCombatFacts(proseText || sb);
}

/** 检测同轨动作区间重叠（按有效占用时长），供出口诊断与判据使用 */
export function findSameTrackOverlaps(macroText) {
  const nodes = parseMacroActionNodes(macroText);
  const out = [];
  for (const tr of ['A', 'B', 'C', 'D']) {
    const ns = nodes.filter((n) => n.track === tr).sort((a, b) => a.time - b.time);
    for (let i = 1; i < ns.length; i++) {
      const prev = ns[i - 1];
      const prevEnd = prev.time + macroNodeOccupancy(prev);
      if (ns[i].time < prevEnd - 1e-6) {
        out.push({ track: tr, prevType: prev.type, prevStart: prev.time, prevEnd: Number(prevEnd.toFixed(3)), type: ns[i].type, time: ns[i].time });
      }
    }
  }
  return out;
}

export function buildCombatConversionDiagnostics(storyText, macroText, options = {}) {
  const factsResult = options.factsResult || extractCombatFacts(storyText, options);
  const derived = deriveCombatRelationsFromMacro(macroText, factsResult.facts, options);
  const approach = inspectApproachWalkInMacro(macroText, derived.relations);
  const warnings = [...(factsResult.warnings || []), ...derived.warnings];
  let approachWalkSatisfied = null;
  if (derived.relations.length) {
    const lackingRaw = approach.filter((a) => a.lacksWalk);
    // WP33：是否真需要接近 walk 由「接触时刻实际站位间距 − 二次修正上限后是否仍超武器 maxRange」决定，
    // 而不是只要有关系就要求双方都有 walk。已在二次修正可达范围内的配对不写接近 walk 告警。
    const allNodes = parseMacroActionNodes(macroText);
    const spawns = {};
    {
      let sec = null;
      for (const ln of String(macroText || '').split(/\r?\n/)) {
        const sm = ln.match(/^\s*\[人物([A-D])\]\s*$/);
        if (sm) { sec = sm[1]; continue; }
        if (/^\s*\[[^\]]+\]/.test(ln)) { sec = null; continue; }
        if (sec && !spawns[sec]) {
          const pm = ln.match(/\bpos=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/);
          if (pm) spawns[sec] = [Number(pm[1]), Number(pm[2]), Number(pm[3])];
        }
      }
    }
    const stillOutOfRange = [];
    for (const a of lackingRaw) {
      const rel = derived.relations.find((r) => r.id === a.relationId);
      if (!rel) { stillOutOfRange.push({ ...a, baseDistanceAtContact: null }); continue; }
      const pair = resolvePairEngagement(rel.attackAction, rel.defenseAction) || {};
      const tContact = Number(rel.attackContactAt || rel.defenseContactAt || 0);
      const posA = spawns[rel.attacker]
        ? trackActorPositionAt({ spawn: spawns[rel.attacker], nodes: allNodes.filter((n) => n.track === rel.attacker), atTime: tContact }) : null;
      const posB = spawns[rel.defender]
        ? trackActorPositionAt({ spawn: spawns[rel.defender], nodes: allNodes.filter((n) => n.track === rel.defender), atTime: tContact }) : null;
      const dist = posA && posB ? Math.hypot(posA[0] - posB[0], posA[2] - posB[2]) : COMBAT_FACTS_DEFAULT_SPAWN_SEPARATION;
      const maxCorr = pair.mode === 'evade_weapon' ? 0 : Number(pair.maxCorrection ?? 3.0);
      const contactDist = Number(pair.contactDistance || 1.6);
      const maxRange = Number(pair.maxRange || 3.0);
      const reachable = pair.mode === 'thrown' ? (dist <= maxRange + 1e-3) : (dist - maxCorr <= maxRange + 0.15 || dist <= contactDist + maxCorr + 0.15);
      if (!reachable) stillOutOfRange.push({ ...a, baseDistanceAtContact: Number(dist.toFixed(2)) });
    }
    approachWalkSatisfied = stillOutOfRange.length === 0;
    if (stillOutOfRange.length) {
      warnings.push({
        code: 'combat-approach-walk-missing',
        message: `显式攻守关系 ${stillOutOfRange.map((a) => a.relationId).join('、')} 接触时站位间距（${stillOutOfRange.map((a) => a.baseDistanceAtContact ?? '?').join('/')}m）超出二次修正可达范围且未声明接近走位（如需接近 walk 请显式开启 insertWalkCard）`,
      });
    }
  }
  // WP28：有显式事实但未全部落成关系时必给汇总原因码，禁止静默 0 条
  const unresolvedCount = Math.max(0, (factsResult.facts?.length || 0) - derived.relations.length);
  if (unresolvedCount > 0) {
    warnings.push({
      code: 'combat-relation-unresolved',
      message: `来源含 ${factsResult.facts.length} 条攻守事实，最终仅落成 ${derived.relations.length} 条 W10 关系（未落成 ${unresolvedCount} 条，详见 deriveDebug）`,
      unresolvedCount,
    });
  } else if (!factsResult.facts?.length) {
    // 宏里若已存在互指目标的 W10 攻/守卡却抽不到 facts，也不静默
    const nodes = parseMacroActionNodes(macroText);
    const hasAtk = nodes.some((n) => n.target && isEngagementActionEligible(n.type, 'attack'));
    const hasDef = nodes.some((n) => n.target && isEngagementActionEligible(n.type, 'defense'));
    if (hasAtk && hasDef) {
      warnings.push({ code: 'combat-relation-unresolved', reason: 'no-fact-source', message: '宏内存在带 target 的 W10 攻/守动作，但事实源为空，未生成关系提案' });
    }
  }
  return {
    combatFacts: summarizeCombatFacts(factsResult),
    combatRelations: derived.relations,
    combatWarnings: warnings,
    combatDiagnostics: {
      schema: COMBAT_FACTS_SCHEMA,
      factCount: factsResult.facts?.length || 0,
      relationCount: derived.relations.length,
      unresolvedCount,
      ambiguous: !!factsResult.ambiguous,
      ambiguousOnly: !!factsResult.ambiguousOnly,
      approachWalk: approach,
      approachWalkSatisfied,
      trackOverlaps: findSameTrackOverlaps(macroText),
      deriveDebug: derived.debug,
      roleAliases: factsResult.roleAliases,
    },
  };
}

/**
 * WP28-3P：W10 战斗出口共享后处理（在所有 runMacroExitPostProcess 之后调用，动作已带 nid）。
 * 顺序：facts（cue/故事优先）→ 接触对齐（F1/F3 已修）→ 接近走位（F5 空闲窗避让）→ 二次接触对齐复核 → 诊断反推。
 * 不可行项一律保留结构化 skipped/警告原因码，不硬拉、不静默。
 */
export function applyCombatExitPostProcess(macroText, options = {}) {
  const baseText = String(macroText || '');
  const runLint = typeof options.lintFn === 'function' ? options.lintFn : null;
  const baseLint = runLint ? runLint(baseText) : [];
  // WP32-5：移动防守（5 个）缺 path 时按轨道站位确定性补齐（远离对手方向 + defaultDist + 面向对手）。
  //   位置在 lint 基线之后、接触对齐之前：补齐后的 path 参与后续对齐/走位/诊断，且不会误触 lint 回退（错误只会减少）。
  const defPaths = completeDefensePathsInMacroText(baseText);
  let text = defPaths.text;
  let factsResult = options.factsResult || null;
  if (!factsResult && Array.isArray(options.facts)) factsResult = _factsResultFromList(options.facts);
  // 调用方显式传 storyText（如 1→3 原始故事）时优先用原文事实以保留 ambiguous-context 等诊断语义；
  // 2→3 调用方（local/storyboard_to_macro、server 2→3）直接传 storyboardText 或 factsResult（见下）以避免摘要散文重排首名颠倒 A/B。
  if (!factsResult && options.storyText) factsResult = extractCombatFacts(options.storyText, options.factOptions || {});
  if ((!factsResult || !factsResult.facts?.length) && options.storyboardText) {
    const sbFr = extractCombatFactsFromStoryboard(options.storyboardText);
    if (sbFr.facts.length || !factsResult) factsResult = sbFr;
  }
  if (!factsResult) factsResult = _factsResultFromList([]);

  // 1) 路径补齐阶段先独立守 lint：通过后才进入时间对齐，避免后续阶段回滚把已补齐的合法 path 一并丢掉
  if (runLint && runLint(text).length > baseLint.length) {
    text = baseText;
    defPaths.notes.length = 0;
    defPaths.notes.push({ code: 'combat-path-lint-rollback' });
  }
  const afterPathsText = text;

  // 2) 接近 walk 默认不插入（insertWalkCard:false 默认，WP31-S4 原设计）；显式 insertWalkCard:true 才插入
  const align1 = options.skipAlign ? { text, changed: [], skipped: [] } : alignDefenseTimingToContactInMacro(text, factsResult.facts, options);
  text = align1.text;
  const walk = options.insertWalkCard === true
    ? ensureCombatApproachWalkInMacro(text, factsResult.facts, options)
    : { text, added: [], skipped: [] };
  text = walk.text;
  const align2 = options.skipAlign ? { text, changed: [], skipped: [] } : alignDefenseTimingToContactInMacro(text, factsResult.facts, options);
  text = align2.text;

  const afterLint = runLint ? runLint(text) : baseLint;
  const afterPathsLint = runLint ? runLint(afterPathsText) : baseLint;
  const lintRollback = afterLint.length > afterPathsLint.length;
  if (lintRollback) {
    // 分阶段回滚到「已完成 path 补齐」的版本，而不是退回 path 补齐前的 baseText
    text = afterPathsText;
    const baseDiag = buildCombatConversionDiagnostics(options.storyText || options.storyboardText || '', text, { ...options, factsResult });
    baseDiag.combatWarnings.push({ code: 'combat-exit-lint-rollback', message: `战斗对齐/走位会新增 ${afterLint.length - afterPathsLint.length} 项 lint 错误，已回退到 path 补齐态`, lintErrors: afterLint.slice(0, 8) });
    return {
      text,
      defensePaths: defPaths.notes,
      alignChanged: [], alignSkipped: align1.skipped, walkAdded: [], walkSkipped: walk.skipped,
      lintRollback: true,
      ...baseDiag,
      combatWarnings: baseDiag.combatWarnings,
    };
  }
  const diag = buildCombatConversionDiagnostics(options.storyText || options.storyboardText || '', text, { ...options, factsResult });
  return {
    text,
    defensePaths: defPaths.notes,
    lintRollback: false,
    alignChanged: [...align1.changed, ...align2.changed],
    alignSkipped: [...align1.skipped.filter((s) => !align2.changed.some((c) => c.factId === s.factId)), ...align2.skipped],
    walkAdded: walk.added,
    walkSkipped: walk.skipped,
    ...diag,
  };
}

export default {
  COMBAT_FACTS_SCHEMA,
  buildCombatConversionDiagnostics,
  extractCombatFacts,
  evaluateCombatApproach,
  buildCombatCueTokens,
  injectCombatCuesIntoShotDesc,
  parseMacroActionNodes,
  deriveCombatRelationsFromMacro,
  alignDefenseTimingToContactInMacro,
  ensureCombatApproachWalkInMacro,
  inspectApproachWalkInMacro,
  summarizeCombatFacts,
  resolveAttackActionFromText,
  resolveDefenseActionFromText,
  buildWeaponAttackCatalog,
  buildWeaponDefenseCatalog,
};