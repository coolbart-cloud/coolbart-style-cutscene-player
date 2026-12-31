/**
 * cast-looks.mjs — 第111轮 W5b：中文剧情/分镜文本的角色外观确定性识别。
 *
 * 边界：
 * - 只产出封闭标签 {gender,age,role,name,evidence,confidence}，不直接选皮肤 id；
 * - 不依赖 DOM/LLM，供本地非 API 算法与判据共用；
 * - 不复活已被守卫判据锁定的旧故事解析器孤岛模块。
 *
 * 设计是“高精确率对照表 + 保守合并”：识别不到就留 null，由 planner 兜底，
 * 不把代词/群体名词误建成新角色。
 */

import { ROLE_KEYWORDS, normalizeRole } from './skin-resolver.mjs?v=202612292140';

export const TITLE_GENDER = Object.freeze({
  先生: 'm', 男士: 'm', 男孩: 'm', 少年: 'm', 父亲: 'm', 爸爸: 'm', 爸: 'm',
  叔叔: 'm', 大叔: 'm', 伯父: 'm', 爷爷: 'm', 外公: 'm', 老兵: 'm',
  女士: 'f', 小姐: 'f', 女孩: 'f', 少女: 'f', 母亲: 'f', 妈妈: 'f', 妈: 'f',
  婶婶: 'f', 阿姨: 'f', 奶奶: 'f', 外婆: 'f',
});

const AGE_WORDS = Object.freeze([
  ['elder', ['老年', '老人', '老爷爷', '老奶奶', '白发', '苍老', '年迈', '老者', '大爷', '大妈', '老']],
  ['young', ['年轻', '青年', '少年', '少女', '女孩', '男孩', '小伙', '姑娘', '儿童', '小孩']],
]);

const GENDER_DIRECT = Object.freeze([
  ['f', ['女', '她', '女士', '姑娘', '少女', '女孩', '妈妈', '母亲', '奶奶', '阿姨', '大妈']],
  ['m', ['男', '他', '先生', '少年', '男孩', '爸爸', '父亲', '爷爷', '大叔', '大爷']],
]);

const NAME_STOP_CHARS = new Set('的了是在和与对向从把被让给就都也很个名位叫');
const CALLED_RE = /(?:名字(?:叫|是)|名叫|名为|叫|叫做)\s*([\u4e00-\u9fa5A-Za-z0-9_]{1,8})/g;
const REMOVE_PREFIX_WORDS = [
  ...new Set([
    ...ROLE_KEYWORDS.flatMap(([, words]) => words.filter((w) => /[\u4e00-\u9fa5]/.test(w))),
    ...GENDER_DIRECT.flatMap(([, words]) => words),
    ...AGE_WORDS.flatMap(([, words]) => words),
    ...Object.keys(TITLE_GENDER),
    '这个', '那个', '一位', '一名', '一个',
  ]),
].sort((a, b) => b.length - a.length);

function uniq(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function splitSentences(text) {
  return String(text || '')
    .split(/[。！？!?\n\r;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function detectGenderInWindow(window) {
  const text = String(window || '');
  for (const [g, words] of GENDER_DIRECT) {
    if (words.some((w) => text.includes(w))) return g;
  }
  for (const [title, g] of Object.entries(TITLE_GENDER)) {
    if (text.includes(title)) return g;
  }
  return null;
}

function detectAgeInWindow(window) {
  // “老兵/老板”中的“老”是词素，不代表老年；先遮罩职业词，再判年龄。
  let text = String(window || '');
  for (const [, words] of ROLE_KEYWORDS) {
    for (const w of words) {
      if (/[\u4e00-\u9fa5]/.test(w)) text = text.split(w).join('　'.repeat(w.length));
    }
  }
  for (const [age, words] of AGE_WORDS) {
    if (words.some((w) => text.includes(w))) return age;
  }
  return null;
}

function detectExplicitRoleGender(prefix, hitWord) {
  // 职业称谓本身的性别强于同句代词：例如“她对老兵点头”中“老兵”仍是男性称谓。
  if (TITLE_GENDER[hitWord]) return TITLE_GENDER[hitWord];
  const text = String(prefix || '');
  for (const [g, words] of GENDER_DIRECT) {
    // 他/她常是宾语或其他角色的代词，不能作为职业前缀的直接性别；只认男/女与称谓。
    if (words.some((w) => w !== '他' && w !== '她' && text.includes(w))) return g;
  }
  return null;
}

function roleMatchesInSentence(sentence) {
  const hits = [];
  for (const [style, words] of ROLE_KEYWORDS) {
    for (const word of words) {
      if (/^[a-z0-9_]+$/i.test(word)) continue; // 英文键不作为中文窗口抽取词
      let at = sentence.indexOf(word);
      while (at >= 0) {
        hits.push({ style, word, at, end: at + word.length });
        at = sentence.indexOf(word, at + word.length);
      }
    }
  }
  // 长词优先，避免“神枪手”被“枪手”重复建人；同位置只保留最长命中。
  hits.sort((a, b) => (b.end - b.at) - (a.end - a.at) || b.word.length - a.word.length);
  const kept = [];
  for (const h of hits) {
    const overlap = kept.some((k) => h.at < k.end && h.end > k.at);
    if (!overlap) kept.push(h);
  }
  return kept.sort((a, b) => a.at - b.at);
}

function extractPrefixName(sentence, hit) {
  // 职业词前最多取 4 个汉字；先在最近停顿/介词处截断，避免把上一分句的
  // “房间，她对”等名词、代词和标点当成姓氏。
  const rawPrefix = sentence.slice(Math.max(0, hit.at - 4), hit.at);
  const prefix = rawPrefix.split(/[，。！？、；：,.!?;:对向与和把被让给从]/).pop() || '';
  let cleaned = prefix;
  for (const w of REMOVE_PREFIX_WORDS) cleaned = cleaned.split(w).join('');
  const chars = [...cleaned].filter(
    (ch) => !NAME_STOP_CHARS.has(ch) && /[\u4e00-\u9fa5A-Za-z0-9]/.test(ch),
  );
  const tail = chars.slice(-2).join('');
  if (!tail) return null;
  if (/^(?:医生|大夫|护士|骑士|卫兵|守卫|老人|男人|女人|青年|少年|姑娘|小伙)$/.test(tail)) return null;
  return tail;
}

function extractCalledName(sentence) {
  CALLED_RE.lastIndex = 0;
  const m = CALLED_RE.exec(sentence);
  if (!m) return null;
  const name = m[1];
  if (!name || NAME_STOP_CHARS.has(name[0])) return null;
  if (/^(?:医生|护士|骑士|卫兵|守卫|商人|老板|老人|男人|女人)$/.test(name)) return null;
  return name;
}

function profileKey({ name, role, word }) {
  if (name) return `name:${name}`;
  if (role) return `role:${role}:${word || ''}`;
  return null;
}

function mergeProfile(map, key, patch) {
  let p = map.get(key);
  if (!p) {
    p = {
      ref: null,
      name: null,
      gender: null,
      age: null,
      role: null,
      style: null,
      explicitSkin: null,
      evidence: [],
      confidence: 'low',
      _mentions: 0,
    };
    map.set(key, p);
  }
  p._mentions += 1;
  if (!p.name && patch.name) p.name = patch.name;
  if (!p.gender && patch.gender) p.gender = patch.gender;
  if (!p.age && patch.age) p.age = patch.age;
  if (!p.role && patch.role) {
    p.role = patch.role;
    p.style = patch.style || patch.role;
  }
  if (!p.explicitSkin && patch.explicitSkin) p.explicitSkin = patch.explicitSkin;
  p.evidence = uniq([...p.evidence, ...(patch.evidence || [])]).slice(0, 8);
  return p;
}

/**
 * 从文本检测角色外观。按首次明确登场顺序返回，最多 3 个。
 * @param {string} text 故事或分镜文本
 * @param {object} [opts]
 * @param {string} [opts.refPrefix] 无法从文本确定 A/B 时不自动编号，由调用方按宏区块映射
 * @returns {Array<{ref:null,name:string|null,gender:string|null,age:string|null,role:string|null,evidence:string[],confidence:string}>}
 */
export function detectCastLooks(text, opts = {}) {
  const sentences = splitSentences(text);
  const map = new Map();
  const order = [];

  const ensure = (key, patch) => {
    if (!key) return null;
    if (!map.has(key)) order.push(key);
    return mergeProfile(map, key, patch);
  };

  for (const sentence of sentences) {
    const calledName = extractCalledName(sentence);
    const hits = roleMatchesInSentence(sentence);
    const sentenceGender = detectGenderInWindow(sentence);
    const sentenceAge = detectAgeInWindow(sentence);

    if (calledName && hits.length === 0) {
      ensure(`name:${calledName}`, {
        name: calledName,
        gender: sentenceGender,
        age: sentenceAge,
        evidence: [sentence.slice(0, 24)],
      });
    }

    const namedByStyle = new Map();
    for (const hit of hits) {
      const prefixName = extractPrefixName(sentence, hit);
      if (prefixName && !namedByStyle.has(hit.style)) namedByStyle.set(hit.style, prefixName);
    }

    for (const hit of hits) {
      // 同句同职业重复指代（“女医生……林医生”）共享一个姓名键，避免拆成两人。
      const surname = extractPrefixName(sentence, hit) || namedByStyle.get(hit.style) || null;
      const name = surname ? `${surname}${hit.word}` : hit.word;
      const key = surname ? `name:${surname}${hit.style}` : `role:${hit.style}:${hit.word}`;
      const localPrefix = sentence.slice(Math.max(0, hit.at - 8), hit.at);
      const localAge = detectAgeInWindow(`${localPrefix}${hit.word}`);
      const localGender = detectExplicitRoleGender(localPrefix, hit.word);
      ensure(key, {
        name,
        gender: localGender,
        age: localAge,
        role: hit.style,
        style: hit.style,
        evidence: [hit.word, sentence.slice(Math.max(0, hit.at - 6), Math.min(sentence.length, hit.end + 8))],
      });
    }
  }

  // 代词跨句补性别：对仍缺性别的命名/职业角色，在其名字或职业词附近 ±2 句找“他/她”。
  const profiles = order.map((k) => map.get(k));
  profiles.forEach((p, i) => {
    if (p.gender || !p.name) return;
    for (let si = 0; si < sentences.length; si++) {
      if (!sentences[si].includes(p.name) && !(p.role && sentences[si].includes(p.evidence.find((e) => e.length <= 4) || '___'))) continue;
      // 先看角色所在句，避免上一句另一性别的代词跨句覆盖本句的“他/她”。
      let g = detectGenderInWindow(sentences[si]);
      if (!g) {
        const neighborWindow = [sentences[si - 1], sentences[si + 1]].filter(Boolean).join(' ');
        g = detectGenderInWindow(neighborWindow);
      }
      if (g) {
        p.gender = g;
        p.evidence = uniq([...p.evidence, g === 'f' ? '她/女性称谓' : '他/男性称谓']).slice(0, 8);
        break;
      }
    }
    if (!p.gender && i === 0 && opts.balanceFirstGender) p.gender = opts.balanceFirstGender;
  });

  return profiles.slice(0, 3).map(({ _mentions, ...p }) => {
    const signals = [p.gender, p.age, p.role, p.name].filter(Boolean).length;
    p.confidence = signals >= 3 ? 'high' : signals >= 2 ? 'medium' : 'low';
    return p;
  });
}

/** 序列化为分镜机器行：looks=gender:f;age:adult;role:doctor;evidence=... */
export function serializeLooks(looks = {}) {
  const evidenceText = Array.isArray(looks.evidence)
    ? looks.evidence.join('/')
    : (looks.evidence || '');
  const ev = encodeURIComponent(String(evidenceText));
  return [
    `gender=${looks.gender || 'unknown'}`,
    `age=${looks.age || 'unknown'}`,
    `role=${looks.role || looks.style || 'unknown'}`,
    looks.name ? `name=${encodeURIComponent(looks.name)}` : null,
    ev ? `evidence=${ev}` : null,
  ].filter(Boolean).join(';');
}

export function parseLooksLine(line) {
  const m = String(line || '').match(/(?:^|\s)looks=([^\s]+)/);
  if (!m) return null;
  const out = { gender: null, age: null, role: null, name: null, evidence: [] };
  for (const part of m[1].split(';')) {
    const [k, raw] = part.split('=');
    if (!raw || raw === 'unknown') continue;
    let v = raw;
    try { v = decodeURIComponent(raw); } catch { /* 保留原文 */ }
    if (k === 'gender') out.gender = v;
    if (k === 'age') out.age = v;
    if (k === 'role') out.role = normalizeRole(v) || v;
    if (k === 'name') out.name = v;
    if (k === 'evidence') out.evidence = [v];
  }
  return out;
}
