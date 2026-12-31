/**
 * action-grounding.mjs — WP21-API-1 动作语义接地与可枚举候选提示（纯代码，无 IO）
 *
 * 存在理由：
 *   API 路径由 LLM 产出字段级 IR，但 LLM 会把方式/状态词（如“喘着气说”的 pant）或英文变体
 *   写成 action.type；若出口只有硬拒绝、没有同义归一/候选/可删除提示，repair_loop 会原地打转。
 *   本模块把“动作真源”收敛到 js/node-registry.js，为 API 与本地转换提供同一套：
 *     - canonical / alias 归一（中英词条、大小写/空格/下划线变体）
 *     - 非法动作的最近候选与可删除/并回宿主提示
 *     - 其他枚举（镜头 type 等）的最近候选提示
 *   禁止在源码里为单个样例写 if 分支；规则均从注册表与通用字符串相似度派生。
 */

import {
  ACTION_TYPE_KEYS,
  CAMERA_TYPE_KEYS,
  isActionType,
  getActionMeta,
} from '../node-registry.js?v=202612292140';

const EXTRA_TEXT_ALIASES = Object.freeze({
  '等待': 'idle',
});

function normalizeToken(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^[`'"“”‘’]+|[`'"“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function compactToken(raw) {
  return normalizeToken(raw).replace(/[\s_-]+/g, '');
}

/** 中文/英文词条 tokens：英文按空格/下划线分词，中文按连续串（不拆字）保留整体 + 2 字滑窗。 */
function tokenize(raw) {
  const s = normalizeToken(raw);
  if (!s) return [];
  const parts = s.split(/[\s_\-/、,，;；]+/).filter(Boolean);
  const out = new Set(parts);
  for (const p of parts) {
    if (/[\u4e00-\u9fff]/.test(p) && p.length > 2) {
      for (let i = 0; i < p.length - 1; i += 1) out.add(p.slice(i, i + 2));
    }
  }
  return [...out];
}

function actionLabels(actionType) {
  const meta = getActionMeta(actionType);
  if (!meta) return [];
  const labels = new Set();
  for (const s of [actionType, String(actionType).replace(/_/g, ' '), meta.name, ...(meta.cn || []), ...(meta.en || [])]) {
    if (s != null && String(s).trim()) labels.add(String(s).trim());
  }
  return [...labels];
}

/** 构建别名 → actionType（registry 单一真源派生；key 与 cn/en 词条均参与）。 */
const ALIAS_MAP = (() => {
  const map = new Map();
  const put = (alias, id) => {
    const k = compactToken(alias);
    if (!k) return;
    // key 与先出现的 registry 词条优先；重复词条不覆盖，避免后登记动作偷走既有语义。
    if (!map.has(k)) map.set(k, { actionType: id, alias: String(alias) });
  };
  for (const id of ACTION_TYPE_KEYS) {
    put(id, id);
    put(String(id).replace(/_/g, ' '), id);
    const meta = getActionMeta(id);
    for (const s of [...(meta.cn || []), ...(meta.en || [])]) put(s, id);
  }
  for (const [alias, id] of Object.entries(EXTRA_TEXT_ALIASES)) {
    if (isActionType(id)) put(alias, id);
  }
  return map;
})();

/** 精确/规范化词条查询（不做模糊映射，避免把方式词错改成不相近动作）。 */
export function resolveActionTypeAlias(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (isActionType(s)) return { actionType: s, matchedBy: 'canonical', original: s };
  const hit = ALIAS_MAP.get(compactToken(s));
  if (hit) return { actionType: hit.actionType, matchedBy: 'alias', matchedAlias: hit.alias, original: s };
  return null;
}

/** 兼容旧本地/结构化清单入口：中文/英文词条 → actionType（精确归一，不做模糊匹配）。 */
export function resolveActionIdByText(raw) {
  return resolveActionTypeAlias(raw)?.actionType || null;
}

function candidatePoolForAction() {
  const pool = [];
  for (const id of ACTION_TYPE_KEYS) {
    const labels = actionLabels(id);
    const meta = getActionMeta(id) || {};
    pool.push({
      value: id,
      label: `${id}（${(meta.cn && meta.cn[0]) || id}）`,
      labels,
      tokens: [...new Set(labels.flatMap(tokenize))],
      compact: labels.map(compactToken),
    });
  }
  return pool;
}

const ACTION_CANDIDATE_POOL = candidatePoolForAction();

/** 通用字符串候选评分（用于动作 type / 镜头 type 等受控枚举的修复提示）。 */
export function nearestStringCandidates(raw, values, limit = 5) {
  const s = normalizeToken(raw);
  const cs = compactToken(raw);
  if (!s) return [];
  const tokens = tokenize(raw);
  const arr = Array.isArray(values) ? values : [];
  const scored = [];
  for (const value of arr) {
    const v = normalizeToken(value);
    const cv = compactToken(value);
    if (!cv) continue;
    let score = 0;
    if (cv === cs) score += 100;
    if (cv.includes(cs) && cs.length >= 2) score += 12 + cs.length * 1.5;
    if (cs.includes(cv) && cv.length >= 2) score += 8 + cv.length * 1.2;
    // token 重合（pant vs pant on knee / pant_on_knee）
    const vTokens = value === String(value) ? tokenize(String(value).replace(/_/g, ' ')) : [];
    for (const t of tokens) {
      if (t.length < 2) continue;
      if (vTokens.includes(t) || v.includes(t)) score += 7 + Math.min(t.length, 8);
    }
    // 首两个字符相同（仅作弱提示，不主导）
    if (s.length >= 2 && v.startsWith(s.slice(0, 2))) score += 2;
    if (score > 0) scored.push({ value: String(value), score });
  }
  scored.sort((a, b) => b.score - a.score || String(a.value).localeCompare(String(b.value)));
  return scored.slice(0, limit).map((x) => x.value);
}

function nearestActionCandidates(raw, limit = 5) {
  const s = normalizeToken(raw);
  const cs = compactToken(raw);
  if (!s) return [];
  const tokens = tokenize(raw);
  const scored = [];
  for (const entry of ACTION_CANDIDATE_POOL) {
    let score = 0;
    if (entry.compact.includes(cs) && cs.length >= 2) score += 14 + cs.length * 1.5;
    if (entry.compact.some((c) => c.startsWith(cs) && cs.length >= 3)) score += 8;
    if (entry.compact.some((c) => cs.startsWith(c) && c.length >= 3)) score += 4;
    for (const t of tokens) {
      if (t.length < 2) continue;
      if (entry.tokens.includes(t)) score += 8 + Math.min(t.length, 8);
    }
    if (score > 0) scored.push({ type: entry.value, label: entry.label, score });
  }
  scored.sort((a, b) => b.score - a.score || a.type.localeCompare(b.type));
  return scored.slice(0, limit);
}

function makeOmitHint() {
  return '优先判断它是否只是方式/状态/程度描述（如“喘着气说”“皱眉说”）：若只是修饰，删除该 action 或把它并入同角色相邻的 talk，保留原宿主 talk 动作；不要把方式词硬改成不相近的动作，也不要发明新动作 key。';
}

/**
 * 动作 type 接地。
 * @returns {{status:'canonical'|'alias'|'invalid', actionType:string|null, original:string, matchedBy?:string, candidates?:Array<{type:string,label:string,score:number}>, canOmit?:boolean, repairHint?:string}}
 */
export function groundActionType(raw) {
  const original = raw == null ? '' : String(raw);
  const hit = resolveActionTypeAlias(raw);
  if (hit) {
    return {
      status: hit.matchedBy === 'canonical' ? 'canonical' : 'alias',
      actionType: hit.actionType,
      original,
      matchedBy: hit.matchedBy,
      matchedAlias: hit.matchedAlias,
    };
  }
  const candidates = nearestActionCandidates(original, 5);
  const candText = candidates.length
    ? `候选合法动作（仅当它确实是独立动作时才选）：${candidates.map((c) => c.type).join(' / ')}（中文释义：${candidates.map((c) => c.label).join('；')}）。`
    : '没有相近的合法动作候选。';
  return {
    status: 'invalid',
    actionType: null,
    original,
    candidates,
    canOmit: true,
    repairHint: `“${original}”不是合法动作 key。${makeOmitHint()} ${candText}若确为动作，请从 ${ACTION_TYPE_KEYS.length} 个合法动作中选一个替换；若只是方式/状态，直接删除这个 action（必要时保留/补同角色 talk），不要再输出 "${original}"。`,
  };
}

/** 动作中文/英文显示名（违规信息用）。 */
export function actionDisplayLabel(actionType) {
  const meta = getActionMeta(actionType);
  return meta?.cn?.[0] ? `${actionType}（${meta.cn[0]}）` : String(actionType || '');
}

/** 镜头 type 候选（8 个 + 转场豁免由调用方判定）。 */
export function nearestCameraTypeCandidates(raw, limit = 4) {
  return nearestStringCandidates(raw, CAMERA_TYPE_KEYS, limit);
}

export function buildCameraTypeViolationMetadata(raw) {
  const nearest = nearestCameraTypeCandidates(raw, 4);
  // 8 个合法类型本身很少；没有字面相近候选时直接给出全量合法集合，避免“无候选”让 repair 仍无从下手。
  const candidates = nearest.length ? nearest : [...CAMERA_TYPE_KEYS];
  return {
    current: raw,
    allowedCandidates: candidates,
    repairHint: `camera.type 只有合法 8 个：${CAMERA_TYPE_KEYS.join('/')}；当前 "${raw}" 非法。请改为其中一种（${nearest.length ? `相近候选：${nearest.join(' / ')}` : `合法集合：${CAMERA_TYPE_KEYS.join('/')}`}）；若原意是推拉镜头，用 move/cut/shot 对应参数表达，不要发明 "${raw}"。`,
  };
}

export const ACTION_GROUNDING_STATS = Object.freeze({
  actionCount: ACTION_TYPE_KEYS.length,
  aliasCount: ALIAS_MAP.size,
  cameraTypeCount: CAMERA_TYPE_KEYS.length,
  registryActionKeys: Object.freeze([...ACTION_TYPE_KEYS]),
});

export { normalizeToken as normalizeGroundingToken, compactToken as compactGroundingToken };