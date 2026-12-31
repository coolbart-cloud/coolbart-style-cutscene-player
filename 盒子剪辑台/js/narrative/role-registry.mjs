/**
 * role-registry.mjs — WP18-5-3 角色注册表（角色名 ↔ 角色 id ↔ 字幕 speaker 标签 单一真源）
 *
 * 现状问题（追溯所得，不是推测）：
 *   · cinematic-analyzer._buildSpeakerMap 只认 DEFAULT_ROLE_ALIASES（A/B 各 3~6 个词）；
 *   · cinematic-analyzer._extractSubtitles 兜底又硬编码了一套 `/英雄|守卫|村民|商人|法师|国王/`；
 *   · actor-attribution.normalizeSpeaker / alignSubtitleSpeakers 已导出但主链从未调用；
 *   · 于是「商人说：…」能出字幕但角色注册表不认商人，speaker 一会儿写 `商人`、一会儿写 `A`，
 *     镜头过肩方向 resolveShotSubject 也不认。
 *
 * 本表把三者收成一份：`buildRoleRegistry(text, options)` 扫全文得到角色注册表；
 *   - describe 只读接口：getRoles / mentionedRoles / normalizeSpeaker / speakerLabel / resolveRoleLabel / warnings；
 *   - 未登记的说话实体（如“商人”“老板”）保留其原文称谓，不强行映射到 B（不伪造角色）；
 *   - 字幕规约：已登记角色 speaker 统一写角色 id（'A' / 'B'），旁白写 '旁白'，未登记实体写原称谓；
 *   - 角色展示名 labelForRole('A') 走 registry.roles.A.display（取最先出现的别名，缺省 '人物A'）。
 */
import { DEFAULT_ROLE_ALIASES, normalizeSpeaker as baseNormalizeSpeaker } from './actor-attribution.mjs?v=202612292140';

/** 旧 _extractSubtitles 的兜底词表：现在收编为「可识别说话人」，不再单独硬编码在 analyzer 里 */
export const KNOWN_SPEAKER_EXTRA = Object.freeze(['商人', '法师', '国王', '老人', '老板', '店主', '路人', '队长', '首领']);

const SPEECH_WORDS = '说|问|喊|叫|答|道|吼|嚷|低语|笑道|喝道|回应|回答|问道|说道|喊道|答道|低声说|冷笑道';
const SPEECH_VERB = `(?:${SPEECH_WORDS})`;
// 中文候选：1~4 个汉字 + 说话动词；英文候选：大写开头的专名 + 可选空格 + 说话动词
const SPEAKER_SCAN_RE = new RegExp(`([\\u4e00-\\u9fa5]{1,4})${SPEECH_VERB}|([A-Z][A-Za-z]{1,})\\s*${SPEECH_VERB}`, 'g');
// 中文句子首词里的常见非人名停用词（避免「这个时候说」类被当人名）
const CN_NAME_STOP = new Set(['这时', '此时', '随后', '只见', '只听', '然后', '于是', '他便', '她又', '大家', '众人', '有人', '旁白', '自己', '对方', '那人', '这人', '一个', '两个', '两人', '三人', '他们', '她们', '它们', '我们', '你们', '同时', '片刻', '片刻后', '很快', '终于', '最后']);
const EN_NAME_STOP = new Set(['The', 'A', 'An', 'He', 'She', 'It', 'They', 'We', 'You', 'I', 'This', 'That', 'Then', 'And', 'But', 'So', 'When', 'While', 'After', 'Before', 'Suddenly']);
// WP20-2：说话方式/语气副词不是说话实体（「低声说」的「低声」曾被 SPEAKER_SCAN_RE 抽成未知说话人）
const SPEECH_MANNER_WORDS = Object.freeze(['压低声音', '低声', '轻声', '小声', '大声', '沉声', '高声', '厉声', '柔声', '冷声', '冷冷', '缓缓', '慢慢', '轻轻', '淡淡', '默默', '笑着', '微笑', '皱眉', '蹙眉', '急忙', '连忙', '赶紧', '随口', '开口', '接着', '继续']);
const SPEECH_MANNER_ALT = SPEECH_MANNER_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const SPEECH_MANNER_TAIL_RE = new RegExp(`(?:${SPEECH_MANNER_ALT})(?:地|的)?$`);
const SPEECH_MANNER_ONLY_RE = new RegExp(`^(?:${SPEECH_MANNER_ALT})(?:地|的)?$`);
// 分句首专名发现：候选名后必须紧跟动作/说话谓语，避免把场景短语（「风暴后的码头上」）当成人名
const CLAUSE_ACTION_PREFIX_RE = /^(?:站|坐|走|跑|冲|跳|躺|靠|蹲|跪|俯|弯|直|抬|举|伸|缩|握|推|拉|开|关|拿|放|捡|扔|递|接|指|挥|拍|踢|打|抓|抱|扶|按|摸|碰|转|回|进|出|停|跟|退|躲|看|望|盯|瞪|瞥|环顾|扫|注视|凝视|听|说|问|答|喊|叫|道|笑|哭|叹|皱|蹙|沉默|点头|摇头|微笑|皱眉|发现|注意|意识|想起|记得)/;
// 地名/方位/时间短语常见词尾，避免「墙头/门口/院子里/身后」进入人名候选
const PLACE_TAIL_RE = /(?:上|下|里|外|中|旁|边|前|后|间|处|面|口|头|内)$/;
const LEAD_IN_RE = /^(?:(?:这时|此时|随后|只见|只听|然后|于是|同时|最后|片刻后|很快|终于)|(?:他|她|它|我|你|两人|众人|大家|有人|对方|自己)(?:便|又|也|就|都|却|正|才|先|已|还)?)/;
const STOP_GENERIC_SPEAKER = new Set(['旁白', '众人', '大家', '有人', '他', '她', '它', '我', '你']);

function stripLeadingLeadIn(text) {
  let s = String(text || '').replace(/^[\s「」『』“”"'’，,；;：:]+/, '');
  for (let i = 0; i < 3; i++) {
    const m = s.match(LEAD_IN_RE);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  return s;
}

function stripSpeechManner(name) {
  let n = String(name || '').trim();
  for (let i = 0; i < 2; i++) {
    if (!SPEECH_MANNER_TAIL_RE.test(n)) break;
    n = n.replace(SPEECH_MANNER_TAIL_RE, '');
  }
  return n;
}

function isUsableSpeakerName(name) {
  const n = String(name || '').trim();
  if (!n || n.length < 1) return false;
  if (STOP_GENERIC_SPEAKER.has(n) || CN_NAME_STOP.has(n)) return false;
  if (SPEECH_MANNER_ONLY_RE.test(n)) return false;
  return true;
}

function normalizeAliases(roleAliases = {}) {
  const merged = { A: [...DEFAULT_ROLE_ALIASES.A], B: [...DEFAULT_ROLE_ALIASES.B] };
  for (const [role, names] of Object.entries(roleAliases || {})) {
    if (!Array.isArray(names)) continue;
    merged[role] = [...new Set([...(merged[role] || []), ...names.filter(Boolean)])];
  }
  return merged;
}

function firstIndexOfAny(text, names) {
  let best = -1, bestName = '';
  for (const name of names) {
    if (!name) continue;
    const i = text.indexOf(name);
    if (i >= 0 && (best < 0 || i < best || (i === best && name.length > bestName.length))) { best = i; bestName = name; }
  }
  return { index: best, name: bestName };
}

/**
 * @param {string} text 故事/分镜原文
 * @param {object} [options]
 * @param {Record<string,string[]>} [options.roleAliases]
 * @param {string[]} [options.extraSpeakerNames] 追加的已知说话人（如 cast-looks 里的名字）
 */
export function buildRoleRegistry(text, options = {}) {
  const source = String(text || '');
  const aliases = normalizeAliases(options.roleAliases);
  const extraNames = [...new Set([...(options.extraSpeakerNames || []), ...KNOWN_SPEAKER_EXTRA].filter(Boolean))];

  // —— R1：专名发现（中文 2~3 字句首 + 英文大写专名），出现 ≥2 次绑定到空槽位 A/B ——
  // 旧实现只在 analyzer._buildSpeakerMap 里做中文 2/3 字切片，英文名被过滤 ⇒ 字幕全旁白、无 OTS（V1）。
  // 这里统一进注册表：发现的专名写回 aliases[role] / roles[role].aliases，speakerMap 自动同源。
  const knownAliasSet = new Set([...aliases.A, ...aliases.B, ...extraNames]);
  const nameStats = new Map(); // name → { count, firstIndex }
  const noteName = (name, idx) => {
    if (!name || knownAliasSet.has(name)) return;
    if (CN_NAME_STOP.has(name) || EN_NAME_STOP.has(name)) return;
    if (/^[A-Za-z]$/.test(name)) return;
    // WP20-2：剔除代词开头、方式副词与方位/场景短语，避免把叙述片段当人名
    if (/^[\u4e00-\u9fa5]+$/.test(name) && (/^(?:他|她|它|我|你|这|那|其|某)/.test(name) || SPEECH_MANNER_ONLY_RE.test(name) || PLACE_TAIL_RE.test(name))) return;
    const rec = nameStats.get(name) || { count: 0, firstIndex: idx };
    rec.count += 1;
    if (idx < rec.firstIndex) rec.firstIndex = idx;
    nameStats.set(name, rec);
  };
  // 1) 逐句句首中文 2/3 字（沿用旧真名检测口径，但统一进注册表）
  {
    const sents = source.split(/(?<=[。！？!?])|\n+/).map(s => s.trim()).filter(Boolean);
    for (const raw of sents) {
      // R1b：切句会把闭引号留在句首（「…。」朱尔斯点点头），剥掉前导引号再取句首专名
      const s = raw.replace(/^[」』”"’'\s]+/, '');
      if (s.length < 2) continue;
      if (/^[\u4e00-\u9fa5]/.test(s)) {
        const k2 = s.slice(0, 2);
        const k3 = s.length >= 3 ? s.slice(0, 3) : '';
        const idx = source.indexOf(s);
        noteName(k2, idx);
        if (k3 && /^[\u4e00-\u9fa5]+$/.test(k3)) noteName(k3, idx);
      }
    }
  }
  // 1b) WP20-2：分句首专名（逗号/分号/冒号后 + 动作或说话谓语）。
  //     旧口径只统计句首，导致「……，林伯俯身系紧缆绳。」这类常见叙述中的姓名永远缺席，
  //     进而在字幕说话人兜底时被「低声」这类副词抢占。这里只补“非句首分句”，不重复计数。
  {
    const clauseRe = /[^。！？!?；;，,：:\n]+/g;
    let cm;
    while ((cm = clauseRe.exec(source)) !== null) {
      const start = cm.index;
      const before = source.slice(0, start).replace(/\s+$/, '');
      if (!before || !/[，,；;：:]$/.test(before)) continue; // 只处理非句首分句
      const rawClause = cm[0];
      const leadWs = rawClause.match(/^\s*/)[0].length;
      const body = stripLeadingLeadIn(rawClause);
      const bodyStart = start + leadWs + (rawClause.length - leadWs - body.length);
      if (!/^[\u4e00-\u9fa5]{2,}/.test(body)) continue;
      for (const k of [3, 2]) {
        if (body.length < k) continue;
        const cand = body.slice(0, k);
        const after = body.slice(k);
        if (!CLAUSE_ACTION_PREFIX_RE.test(after)) continue;
        if (CN_NAME_STOP.has(cand) || SPEECH_MANNER_ONLY_RE.test(cand) || PLACE_TAIL_RE.test(cand)) continue;
        noteName(cand, bodyStart);
        break; // 3 字优先，命中后不再取 2 字前缀
      }
    }
  }
  // 2) 英文大写专名（全文词频，首字母大写、后续字母小写/大写混合均可）
  {
    const re = /\b([A-Z][a-z]{1,})\b/g;
    let mm;
    while ((mm = re.exec(source)) !== null) noteName(mm[1], mm.index);
  }
  // 3) 前缀压缩：中文取更长者（文森特压过文森），英文只留本身
  const allNames = [...nameStats.keys()];
  const discovered = allNames.filter(n => {
    const st = nameStats.get(n);
    if (st.count < 2) return false;
    if (/^[\u4e00-\u9fa5]+$/.test(n)) {
      return !allNames.some(o => o !== n && /^[\u4e00-\u9fa5]+$/.test(o) && o.startsWith(n) && nameStats.get(o).count >= 2);
    }
    return true;
  }).sort((a, b) => (nameStats.get(b).count - nameStats.get(a).count) || (nameStats.get(a).firstIndex - nameStats.get(b).firstIndex));
  // 绑定到尚未被默认别名占用的槽位（已有默认别名但本文未出现的槽位也可让给发现出的真名，保持 A/B 顺序按首次出现）
  {
    const takenSlots = new Set();
    for (const role of ['A', 'B']) {
      const mentionedDefault = (DEFAULT_ROLE_ALIASES[role] || []).find(n => source.includes(n));
      if (mentionedDefault) takenSlots.add(source.indexOf(mentionedDefault) <= firstIndexOfAny(source, DEFAULT_ROLE_ALIASES[role]).index ? role : role);
    }
    const usedNameForSlot = {};
    // 优先保持旧口径：若句中已提默认别名，先占对应槽
    for (const role of ['A', 'B']) if ((DEFAULT_ROLE_ALIASES[role] || []).some(n => source.includes(n))) takenSlots.add(role);
    const freeSlots = ['A', 'B'].filter(r => !takenSlots.has(r));
    const ordered = discovered.slice().sort((a, b) => nameStats.get(a).firstIndex - nameStats.get(b).firstIndex);
    const assignedNames = [];
    for (const slot of ['A', 'B']) {
      if (takenSlots.has(slot)) continue;
      const pick = ordered.find(n => !assignedNames.includes(n));
      if (!pick) continue;
      assignedNames.push(pick);
      aliases[slot] = [...new Set([...(aliases[slot] || []), pick])];
      usedNameForSlot[slot] = pick;
    }
    if (usedNameForSlot.A || usedNameForSlot.B) {
      // 保证角色表与别名单源同步：roles 构建下方读取 aliases
      knownAliasSet.add(usedNameForSlot.A || '');
      knownAliasSet.add(usedNameForSlot.B || '');
    }
    // 记录尚未绑定的重复/单次专名，供 unknownEntities 使用
    for (const n of ordered) {
      if (!assignedNames.includes(n) && !knownAliasSet.has(n)) {
        // 只有未绑定的才进未知实体（绑定后的由 aliases 覆盖）
      }
    }
  }

  // 通过说话句式发现的未登记实体（如“掌柜说”）：只做称谓保留，不映射到 A/B
  const unknownEntities = [];
  const seenUnknown = new Set();
  let m;
  SPEAKER_SCAN_RE.lastIndex = 0;
  while ((m = SPEAKER_SCAN_RE.exec(source))) {
    let name = m[1] || m[2] || '';
    if (m[1]) {
      // 剥离常见主语/副词前缀（“他”“只听”“这时”）
      name = name.replace(/^(?:这时|此时|随后|只见|只听|然后|于是|便|又|都|也|就|他|她|它|我|你)+/, '');
      // WP20-2：剥离“低声/轻声/笑着”等方式状语；“苏晴低声说”还原为“苏晴”
      name = stripSpeechManner(name).replace(/^(?:又|也|便|就|才|正|还|地|的)+/, '');
    }
    if (!isUsableSpeakerName(name)) continue;
    if (['旁白', '众人', '大家', '有人'].includes(name)) continue;
    const isKnown = ['A', 'B'].some(r => (aliases[r] || []).includes(name)) || extraNames.includes(name);
    if (isKnown) continue;
    if (!seenUnknown.has(name)) {
      seenUnknown.add(name);
      unknownEntities.push({ name, role: null, firstIndex: m.index, kind: 'speaker-entity' });
    }
  }

  const roles = {};
  for (const role of ['A', 'B']) {
    const names = aliases[role] || [];
    const hit = firstIndexOfAny(source, names);
    const explicitLabel = new RegExp(`(?:^|[^A-Za-z0-9_])${role}(?=[\\u4e00-\\u9fa5\\s:：、]|$)`).test(source);
    roles[role] = Object.freeze({
      id: role,
      aliases: Object.freeze([...names]),
      display: hit.name || `人物${role}`,
      mentioned: hit.index >= 0 || explicitLabel,
      firstIndex: hit.index,
      explicitLabel,
    });
  }

  const mentionedRoles = ['A', 'B'].filter(r => roles[r].mentioned);
  const warnings = [];
  if (mentionedRoles.length === 0 && source.trim()) warnings.push('no-role-mentioned');

  function normalizeSpeaker(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    if (/^(?:旁白|narrator)$/i.test(s)) return '旁白';
    if (/^[AB]$/.test(s)) return s;
    const byAlias = baseNormalizeSpeaker(s, aliases);
    if (byAlias) return byAlias;
    if (extraNames.includes(s) || unknownEntities.some(e => e.name === s)) return s; // 保留原称谓，不伪造 A/B
    return null;
  }

  /** label 输入（可能是 A / B / 中文名 / 未登记称谓 / 旁白）→ 规范 speaker 标签 */
  function speakerLabel(label) {
    return normalizeSpeaker(label) || (String(label || '').trim() || '旁白');
  }

  function labelForRole(role) {
    if (role === 'A' || role === 'B') return roles[role].display;
    if (!role) return '旁白';
    return String(role);
  }

  /** 把任意标签对回 role id（仅 A/B，未知返回 null） */
  function resolveRoleLabel(label) {
    const n = normalizeSpeaker(label);
    return n === 'A' || n === 'B' ? n : null;
  }

  function roleOfName(name) {
    const n = normalizeSpeaker(name);
    return (n === 'A' || n === 'B') ? n : null;
  }

  /**
   * WP20-2：单入口解析一段台词前缀里的说话人姓名。
   * 支持三种形态（优先级从高到低）：
   *   1. 已登记角色别名/分句首真名（“苏晴抬手指向远处，低声说” → 苏晴）
   *   2. 未登记但明确的说话实体（“掌柜说” → 掌柜；方式副词“低声”已被排除）
   *   3. 单个首次出现的分句主语（“王五抬手，低声说” → 王五，保留原称谓）
   * 返回原称谓或 null；由调用方经 speakerMap/speakerLabel 归一为 A/B/旁白。
   */
  function resolveSpeakerInText(text) {
    const s = String(text == null ? '' : text);
    if (!s.trim()) return null;
    // 取最后一个说话动词之前的内容作为“主语作用域”，避免把后文动作句的主语误认成说话人
    const verbRe = new RegExp(SPEECH_VERB, 'g');
    let lastVerb = -1, vm;
    while ((vm = verbRe.exec(s)) !== null) lastVerb = vm.index;
    const scope = lastVerb >= 0 ? s.slice(0, lastVerb) : s;
    const clauses = scope.split(/[，,；;：:。！？!?\n]+/).map((c) => c.trim()).filter(Boolean);
    const knownNames = [...new Set([...(aliases.A || []), ...(aliases.B || [])])]
      .filter((n) => n && !SPEECH_MANNER_ONLY_RE.test(n))
      .sort((a, b) => b.length - a.length);
    const entityNames = [...new Set([
      ...extraNames,
      ...unknownEntities.map((e) => e.name),
    ])].filter((n) => isUsableSpeakerName(n)).sort((a, b) => b.length - a.length);

    const verbNear = new RegExp(`(?:${SPEECH_VERB})\\s*[：:]?\\s*$`);
    const pickSubject = (clause, stripped, names) => {
      for (const n of names) {
        if (stripped.startsWith(n)) return n;
        if (clause.startsWith(n) && verbNear.test(clause.slice(n.length))) return n;
      }
      return null;
    };

    for (let i = clauses.length - 1; i >= 0; i--) {
      const clause = clauses[i];
      const stripped = stripLeadingLeadIn(clause);
      // 0) 显式角色标签 A/B（如「A低声说：」）优先，避免被方式副词兜底成旁白
      const roleLabel = stripped.match(/^([AB])(?![A-Za-z])/);
      if (roleLabel) return roleLabel[1];
      // 1) 已登记角色/专名（分句主语，或紧邻说话动词的主语；不把宾语当主语）
      const knownHit = pickSubject(clause, stripped, knownNames);
      if (knownHit) return knownHit;
      // 2) 未登记实体 / 内建说话人称谓
      const entityHit = pickSubject(clause, stripped, entityNames);
      if (entityHit) return entityHit;
      // 3) 首次出现的分句主语：2~3 字 + 动作/说话谓语；方式副词与方位短语排除
      for (const k of [3, 2]) {
        if (stripped.length < k) continue;
        const cand = stripped.slice(0, k);
        const after = stripped.slice(k).replace(/^[\s:：，,]+/, '');
        if (!isUsableSpeakerName(cand) || CN_NAME_STOP.has(cand) || PLACE_TAIL_RE.test(cand) || SPEECH_MANNER_ONLY_RE.test(cand)) continue;
        if (CLAUSE_ACTION_PREFIX_RE.test(after) || new RegExp(`^${SPEECH_VERB}`).test(after)) return cand;
      }
    }
    return null;
  }

  return Object.freeze({
    aliases, roles, unknownEntities, mentionedRoles, warnings, extraNames,
    normalizeSpeaker, speakerLabel, labelForRole, resolveRoleLabel, roleOfName,
    resolveSpeakerInText,
  });
}

export default { buildRoleRegistry, KNOWN_SPEAKER_EXTRA };