/**
 * skin-resolver.mjs — 第111轮 W4/W5：角色外观 → 皮肤库 id 的确定性裁决（纯函数）。
 *
 * 不依赖 three / DOM / fetch，浏览器与 Node 判据共用。
 * 设计：LLM 只负责产出性别/年龄/职业/风格等封闭标签（looks），不直接生成 200 个 id；
 *      本模块按优先级在 manifest 索引上打分选皮，同片角色去重，兜底永远给可解析 id。
 */

export const GENDER_ALIASES = Object.freeze({
  m: 'm', male: 'm', man: 'm', boy: 'm', 男: 'm', 男性: 'm',
  f: 'f', female: 'f', woman: 'f', girl: 'f', 女: 'f', 女性: 'f',
});

export const AGE_ALIASES = Object.freeze({
  young: 'young', child: 'young', teen: 'young', 青年: 'young', 少年: 'young', 儿童: 'young',
  adult: 'adult', middle: 'adult', 成年: 'adult', 中年: 'adult',
  elder: 'elder', old: 'elder', senior: 'elder', 老年: 'elder', 老者: 'elder',
});

/** 中文职业/风格关键词 → manifest.style（生成器 role_mod）。命中任一关键词即归一。 */
export const ROLE_KEYWORDS = Object.freeze([
  ['hero',        ['勇者', '英雄', '主角', 'hero', '冒险者']],
  ['guard',       ['卫兵', '守卫', '士兵', '卫士', '老兵', '巡逻兵', '保安', 'guard']],
  ['knight',      ['骑士', 'knight']],
  ['villager',    ['村民', '平民', '农民之外的居民', 'villager']],
  ['wizard',      ['巫师', '法师', '魔法师', 'wizard', 'mage']],
  ['king',        ['国王', '王者', '君主', 'king']],
  ['merchant',    ['商人', '商贩', '掌柜', 'merchant']],
  ['doctor',      ['医生', '大夫', '医师', '护士', '医疗', 'doctor', 'nurse']],
  ['chef',        ['厨师', '厨子', 'chef', 'cook']],
  ['farmer',      ['农夫', '农民', '农场', 'farmer']],
  ['student',     ['学生', '学员', 'student']],
  ['detective',   ['侦探', '警探', 'detective']],
  ['pirate',      ['海盗', 'pirate']],
  ['ninja',       ['忍者', '刺客', 'ninja', 'assassin']],
  ['ranger',      ['游侠', '猎人', '弓手', 'ranger']],
  ['bard',        ['吟游诗人', '诗人', 'bard']],
  ['blacksmith',  ['铁匠', '锻造', 'blacksmith']],
  ['priest',      ['牧师', '神父', '祭司', 'priest']],
  ['engineer',    ['工程师', '工匠', '机械', 'engineer']],
  ['bartender',   ['酒保', '调酒师', '吧台', 'bartender']],
  ['gunslinger',  ['枪手', '神枪手', 'gunslinger']],
  ['cowboy',      ['牛仔', 'cowboy']],
  ['scholar',     ['学者', '书生', '教授', 'scholar']],
]);

export function normalizeGender(v) {
  if (v == null) return null;
  const k = String(v).trim().toLowerCase();
  return GENDER_ALIASES[k] || GENDER_ALIASES[String(v).trim()] || null;
}

export function normalizeAge(v) {
  if (v == null) return null;
  const k = String(v).trim().toLowerCase();
  return AGE_ALIASES[k] || AGE_ALIASES[String(v).trim()] || null;
}

/** 把自由文本职业/风格归一到生成器 style 键；无法归一返回 null。 */
export function normalizeRole(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  for (const [mod, words] of ROLE_KEYWORDS) {
    if (s === mod) return mod;
    if (words.some((w) => s.includes(w.toLowerCase()))) return mod;
  }
  return null;
}

/**
 * 由 manifest 建索引。manifest 形如 { skins: [...] }。
 * 别名包含 id 自身与 aliases 字段。
 */
export function indexSkins(manifest) {
  const list = Array.isArray(manifest) ? manifest : (manifest?.skins || []);
  const byId = new Map();
  const byAlias = new Map();
  list.forEach((s, i) => {
    if (!s || !s.id) return;
    const entry = { ...s, _order: i };
    byId.set(s.id, entry);
    // W5a：显式命中词覆盖 id、中文显示名、职业/大类、aliases 与 tags。
    const words = [
      s.id,
      s.name,
      s.role,
      s.category,
      s.profession,
      s.style,
      ...(Array.isArray(s.aliases) ? s.aliases : []),
      ...(Array.isArray(s.tags) ? s.tags : []),
    ];
    words.forEach((a) => {
      if (a == null) return;
      const key = String(a).trim().toLowerCase();
      // 通用职业词会在多套皮肤间重复；保留第一条确定性映射，精细选择仍由打分完成。
      if (key && !byAlias.has(key)) byAlias.set(key, entry);
    });
  });
  return { list, byId, byAlias };
}

const AGE_ORDER = Object.freeze({ young: 0, adult: 1, elder: 2 });

function scoreCandidate(s, q) {
  let score = 0;
  const reasons = [];
  if (q.role) {
    const hitStyle = s.style === q.role;
    const hitRole = s.role && String(s.role).includes(q.role);
    if (hitStyle) { score += 100; reasons.push('role-style'); }
    else if (hitRole) { score += 60; reasons.push('role-category'); }
  }
  if (q.gender && s.gender === q.gender) { score += 20; reasons.push('gender'); }
  if (q.age && s.age) {
    if (s.age === q.age) {
      score += 10;
      reasons.push('age');
    } else if (q.age in AGE_ORDER && s.age in AGE_ORDER) {
      // 该职业没有精确年龄配额时，优先就近年龄（elder 缺则 adult，而非 young）。
      const distance = Math.abs(AGE_ORDER[q.age] - AGE_ORDER[s.age]);
      if (distance === 1) { score += 4; reasons.push('age-nearest'); }
    }
  }
  if (q.style && s.style === q.style) { score += 15; reasons.push('style'); }
  return { score, reasons };
}

/**
 * 单角色选皮。
 * @param {object} query { explicitSkin, skin, gender, age, role, style, name }
 * @param {object|ReturnType<indexSkins>} indexOrManifest
 * @param {Set<string>} [used] 同片已用 id（去重软约束）
 * @returns {{id:string, score:number, reasons:string[], fallback:boolean}}
 */
export function resolveSkin(query = {}, indexOrManifest, used) {
  const idx = indexOrManifest?.byId ? indexOrManifest : indexSkins(indexOrManifest);
  const q = {
    explicit: query.explicitSkin || query.skin || query.id || null,
    gender: normalizeGender(query.gender),
    age: normalizeAge(query.age),
    role: normalizeRole(query.role ?? query.job ?? query.profession),
    style: normalizeRole(query.style) || (typeof query.style === 'string' ? query.style : null),
  };

  // 1) 显式 id / 别名最高优先；非法时不猜成同名，落到打分（由调用方决定是否报错）。
  if (q.explicit) {
    const exact = idx.byAlias.get(String(q.explicit).toLowerCase());
    if (exact) {
      return { id: exact.id, score: 1000, reasons: ['explicit'], fallback: false };
    }
  }

  // 2) 标签打分。
  let best = null;
  let bestScore = -1;
  let bestReasons = [];
  const ranked = [];
  for (const s of idx.list) {
    const { score, reasons } = scoreCandidate(s, q);
    ranked.push({ s, score, reasons });
    if (score > bestScore || (score === bestScore && s._order < (best?._order ?? Infinity))) {
      best = s; bestScore = score; bestReasons = reasons;
    }
  }

  // 3) 去重：若最高分已被同片占用，尝试同分/次优且未占用者（仅在有实质标签时）。
  if (used && best && used.has(best.id) && bestScore > 0) {
    const alt = ranked
      .filter((r) => !used.has(r.s.id))
      .sort((a, b) => b.score - a.score || a.s._order - b.s._order)[0];
    if (alt && alt.score >= bestScore - 25) {
      return { id: alt.s.id, score: alt.score, reasons: [...alt.reasons, 'dedup'], fallback: false };
    }
  }

  if (best && bestScore > 0) {
    return { id: best.id, score: bestScore, reasons: bestReasons, fallback: false };
  }

  // 4) 兜底：性别匹配的第一个；否则库内第一个；保证可解析。
  const fb = (q.gender && idx.list.find((s) => s.gender === q.gender)) || idx.list[0];
  return { id: fb ? fb.id : 'hero', score: 0, reasons: ['fallback'], fallback: true };
}

/**
 * 多角色分配：按顺序 resolve，并把已选 id 传入去重集合。
 * @returns {Array<{name?:string,id:string,score:number,reasons:string[],fallback:boolean}>}
 */
export function resolveCast(characters, indexOrManifest) {
  const idx = indexOrManifest?.byId ? indexOrManifest : indexSkins(indexOrManifest);
  const used = new Set();
  return (Array.isArray(characters) ? characters : []).map((c) => {
    const r = resolveSkin(c, idx, used);
    used.add(r.id);
    return { name: c.name, ...r };
  });
}

/* ============================================
   服装归属门控（第111轮用户口径）
   200 套皮肤是 garment=mc 的下属皮肤库；soldier/xbot/默认素体
   各走自己的 GLB 染色 / CHARACTER_SKINS 分区配色，不共用 MC 贴图。
   ============================================ */

export function isMcGarment(garment) {
  return String(garment || 'none').toLowerCase() === 'mc';
}

/**
 * 生成皮肤下拉的纯视图模型（不碰 DOM，Node 可测）。
 * @param {string} garment 当前服装 kind（none/mc/soldier/xbot）
 * @param {string|null} current 当前 track.skin / char.skinName
 * @param {object} deps
 * @param {object} [deps.manifest] MC manifest（含 skins）
 * @param {Record<string,{name?:string}>} [deps.legacySkins] 旧 CHARACTER_SKINS
 * @returns {{mode:'mc'|'legacy', groups?:Array, options?:Array, hiddenMcId?:string|null, missingId?:string|null}}
 */
export function skinOptionModel(garment, current, deps = {}) {
  const legacy = deps.legacySkins || {};
  const cur = current && current !== 'default' ? String(current) : null;

  if (isMcGarment(garment)) {
    const skins = deps.manifest?.skins || [];
    const known = new Set(skins.map((s) => s.id));
    // 旧六 id 与预设 id 已全部纳入 manifest；未知 id 仍给一个临时项，避免下拉丢值。
    const missingId = cur && !known.has(cur) ? cur : null;
    const groupMap = new Map();
    for (const s of skins) {
      const label = s.role ? `${s.role}` : '其他';
      if (!groupMap.has(label)) groupMap.set(label, []);
      groupMap.get(label).push({ id: s.id, name: s.name || s.id, meta: s });
    }
    return {
      mode: 'mc',
      groups: [...groupMap.entries()].map(([label, options]) => ({ label, options })),
      missingId,
    };
  }

  // 非 MC 服装：只暴露各自的旧分区皮肤。MC 库专属 id 不混进选项，
  // 但也不删除 track.skin（切回 mc 时要恢复），仅作为禁用占位提示。
  const legacyIds = new Set(Object.keys(legacy));
  const hiddenMcId = cur && !legacyIds.has(cur) ? cur : null;
  return {
    mode: 'legacy',
    options: [
      { id: 'default', name: 'default（基线配色）' },
      ...Object.entries(legacy).map(([id, def]) => ({ id, name: (def && def.name) || id })),
    ],
    hiddenMcId,
  };
}
