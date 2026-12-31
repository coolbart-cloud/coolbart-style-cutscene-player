/**
 * shot-arc-policy.mjs — 镜头—句法组织策略（WP18-5）
 *
 * 定位：来自非虚构写作“抽象度张弛”的跨媒介启发，不是固定镜数公式。
 * 输出只做：
 *  1. 节拍功能 → 合法景别族候选；
 *  2. 软诊断 warnings；
 * 不产生硬 error、不改台词时长、不覆盖显式景别/动作硬映射。
 */

export const SHOT_ARC_GUIDANCE = [
  '景别组织遵循“建立空间/关系 → 情境展开 → 道具或动作细节 → 情绪/动作顶点 → 收束回环境”的张弛，而非固定镜数公式。',
  '开场或换场景优先 extreme_wide/wide/medium_wide；对白展开可用 medium/over_shoulder/ots_wide/ots_close，但不要把连续对白全部切成无空间关系的人脸特写。',
  '可验证道具、手部、文字线索优先 insert/macro；本引擎无细腻面部表演，躯干/手部动作不要盲目使用 chest_close/closeup。',
  '追逐、战斗、大位移等动作的可执行取景优先于景别弧线建议；显式用户景别优先于本策略。',
  '末段收束可回到 medium_wide/wide/extreme_wide，形成与开场的环境呼应。',
].join('\n');

const FAMILIES = Object.freeze({
  establish: ['extreme_wide', 'wide', 'bird_eye', 'medium_wide'],
  context: ['medium_wide', 'medium', 'over_shoulder', 'ots_wide', 'profile'],
  detail: ['insert', 'macro', 'extreme_close_up'],
  emphasis: ['medium_close', 'closeup', 'chest_close', 'ots_close'],
  closure: ['medium_wide', 'wide', 'extreme_wide', 'high_angle'],
});

const CN_SHOT_KEYS = Object.freeze({
  大远景: 'extreme_wide',
  远景: 'wide',
  全景: 'wide',
  中远景: 'medium_wide',
  中全景: 'medium_wide',
  中景: 'medium',
  中近景: 'medium_close',
  近景: 'medium_close',
  特写: 'closeup',
  胸顶超近景: 'chest_close',
  大特写: 'extreme_close_up',
  过肩镜头: 'over_shoulder',
  过肩近景: 'ots_close',
  过肩全景: 'ots_wide',
  插入镜头: 'insert',
  微距: 'macro',
  鸟瞰: 'bird_eye',
  侧面: 'profile',
  俯拍: 'high_angle',
});

const FUNCTION_KEYWORDS = Object.freeze({
  establish: ['场景', '环境', '清晨', '正午', '黄昏', '车站', '广场', '房间', '街道', '远处', '四周', '建立'],
  closure: ['离去', '远去', '走远', '消失', '落幕', '结束', '收尾', '背影', '归于', '安静下来', '驶向远方'],
  detail: ['道具', '信件', '纸条', '钥匙', '指针', '钟楼', '手指', '手中', '摘下', '擦汗', '螺丝', '锤子', '纹理', '细节'],
  reaction: ['点头', '摇头', '皱眉', '愣住', '沉默', '看向', '望向', '表情', '眼神'],
  dialogue: ['说', '问', '答', '喊道', '低声', '回应', '台词', '争论', '对话'],
  climax: ['冲', '跑', '追', '打', '踢', '挥', '砍', '爆炸', '摔倒', '战斗', '争吵', '爆发'],
});

const BODY_ACTION_RE = /(走|跑|追|踢|打|挥|砍|撞|摔|跳|冲|战斗|追逐|修理|敲|抬|指)/;
const CLOSE_FAMILIES = new Set(['detail', 'emphasis']);
const ESTABLISH_FAMILIES = new Set(['establish', 'closure']);

export function normalizeShotType(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (CN_SHOT_KEYS[raw]) return CN_SHOT_KEYS[raw];
  const lower = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.values(FAMILIES).flat().includes(lower)) return lower;
  for (const [cn, key] of Object.entries(CN_SHOT_KEYS)) {
    if (raw.includes(cn)) return key;
  }
  return lower || null;
}

export function shotScaleFamily(shotType) {
  const key = normalizeShotType(shotType);
  if (!key) return 'unknown';
  for (const [family, keys] of Object.entries(FAMILIES)) {
    if (keys.includes(key)) return family;
  }
  if (key === 'low_angle' || key === 'pov') return 'context';
  return 'unknown';
}

export function inferFunctionTag(input = {}) {
  if (input.functionTag && FAMILIES[input.functionTag] || input.functionTag === 'reaction' || input.functionTag === 'dialogue' || input.functionTag === 'climax') {
    return input.functionTag;
  }
  const text = [
    input.text, input.note, input.description, input.actionText,
    Array.isArray(input.actions) ? input.actions.map((a) => a?.actionType || a?.note || '').join(' ') : '',
  ].filter(Boolean).join(' ');

  // 显式结构位优先于情绪关键词，避免结尾“擦汗/点头”等动作把 closure 抢走。
  if (input.isClosing === true || input.phase === 'closing' || input.structureRole === 'closing') return 'closure';
  if (input.isEstablish === true || input.phase === 'establish' || input.structureRole === 'establish') return 'establish';

  let best = null;
  let bestScore = 0;
  for (const [tag, words] of Object.entries(FUNCTION_KEYWORDS)) {
    const score = words.reduce((n, w) => n + (text.includes(w) ? w.length : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      best = tag;
    }
  }
  return best || 'context';
}

export function suggestShotScales(beat = {}) {
  const tag = inferFunctionTag(beat);
  if (tag === 'establish') return { functionTag: tag, candidates: [...FAMILIES.establish] };
  if (tag === 'closure') return { functionTag: tag, candidates: [...FAMILIES.closure] };
  if (tag === 'detail') return { functionTag: tag, candidates: [...FAMILIES.detail, ...FAMILIES.emphasis] };
  if (tag === 'reaction') return { functionTag: tag, candidates: [...FAMILIES.emphasis, 'medium_close'] };
  if (tag === 'dialogue') return { functionTag: tag, candidates: ['medium', 'over_shoulder', 'ots_wide', 'ots_close'] };
  if (tag === 'climax') return { functionTag: tag, candidates: ['medium_wide', 'medium', 'wide'] };
  return { functionTag: tag, candidates: [...FAMILIES.context] };
}

function shotText(shot) {
  return [shot?.note, shot?.description, shot?.text, shot?.actionText, shot?.phase,
    Array.isArray(shot?.actions) ? shot.actions.map((a) => `${a.actionType || ''} ${a.note || ''}`).join(' ') : ''].join(' ');
}

/**
 * 景别弧线软校验。返回 warnings，不返回 errors。
 * 显式动作硬映射/用户指定景别由调用方在应用建议前保护；本函数只诊断。
 */
export function validateShotScaleArc(ir = {}) {
  const shots = Array.isArray(ir.shots) ? ir.shots : Array.isArray(ir) ? ir : [];
  const warnings = [];
  if (shots.length < 3) return { ok: true, warnings, diagnostics: [] };

  const normalized = shots.map((shot, index) => {
    const shotType = shot.shotType || shot.cameraType || shot.scale;
    const family = shotScaleFamily(shotType);
    const functionTag = inferFunctionTag({ ...shot, text: shotText(shot) });
    return { index, shotType: normalizeShotType(shotType), family, functionTag, text: shotText(shot), explicit: shot.explicit === true || shot.userSpecified === true };
  });

  const push = (code, indexes, message, suggestion = '') => {
    warnings.push({ code, indexes, message, suggestion, severity: 'soft' });
  };

  const openingWindow = normalized.slice(0, Math.min(3, normalized.length));
  if (normalized.length >= 4 && !openingWindow.some((s) => ESTABLISH_FAMILIES.has(s.family))) {
    push('missing-opening-establish', openingWindow.map((s) => s.index),
      '前几镜缺少空间/关系建立景别，观众可能无法建立方位。', '开场可考虑 extreme_wide/wide/medium_wide。');
  }

  const last = normalized[normalized.length - 1];
  if (normalized.length >= 5 && (last.functionTag === 'closure' || /远去|消失|落幕|背影|结束/.test(last.text)) && !ESTABLISH_FAMILIES.has(last.family)) {
    push('missing-closure-return', [last.index],
      '结尾语义是收束/离开，但景别仍停在近景或特写。', '收束可回到 medium_wide/wide/extreme_wide。');
  }

  let runStart = 0;
  for (let i = 1; i <= normalized.length; i += 1) {
    const same = i < normalized.length
      && normalized[i].family !== 'unknown'
      && normalized[i].family === normalized[runStart].family
      && CLOSE_FAMILIES.has(normalized[i].family);
    if (!same) {
      const runLen = i - runStart;
      if (runLen >= 4) {
        push('monotone-framing-run', normalized.slice(runStart, i).map((s) => s.index),
          `连续 ${runLen} 镜停留在同一近景/特写族，缺少空间或关系变化。`, '可插入中景、过肩或环境镜头形成呼吸。');
      }
      runStart = i;
    }
  }

  if (normalized.length >= 4 && CLOSE_FAMILIES.has(normalized[0].family) && !ESTABLISH_FAMILIES.has(normalized[0].family)) {
    push('detail-without-establish', [0],
      '首镜直接进入细节/特写，且全片已有足够长度；可能缺少环境锚点。', '若非刻意悬念，可先给建立镜头再切细节。');
  }

  normalized.forEach((s) => {
    if (CLOSE_FAMILIES.has(s.family) && BODY_ACTION_RE.test(s.text) && !s.explicit) {
      push('closeup-overuse-in-body-action', [s.index],
        '该镜包含较大的身体/手部动作，但景别过近，可能丢失动作方向与命中关系。', '动作承载可优先 medium_wide/medium；细节道具再用 insert/macro。');
    }
  });

  for (let i = 1; i < normalized.length; i += 1) {
    const prev = normalized[i - 1];
    const cur = normalized[i];
    if (ESTABLISH_FAMILIES.has(prev.family) && CLOSE_FAMILIES.has(cur.family)
      && cur.functionTag !== 'detail' && !/(道具|手|信|钥匙|指针|细节)/.test(cur.text)) {
      push('abrupt-wide-to-detail-without-bridge', [prev.index, cur.index],
        '从大环境直接跳到近景，且缺少明确细节对象或中景桥接。', '可先经过 medium_wide/medium 或让细节对象在原文中明确出现。');
    }
  }

  return { ok: true, warnings, diagnostics: warnings };
}
