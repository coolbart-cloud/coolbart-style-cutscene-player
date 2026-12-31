/**
 * lang-en/lexicon-en.mjs — 算法层英中对照词表（WO-1）
 *
 * 只负责「自然语言（英文/中文）↔ 规范 key」双向识别与英文可读标签。
 * 所有规范 key 均直接派生自 node-registry / shot-lexicon / cinematic-grammar 的既有枚举，
 * 不新造宏动作、镜头、景别、运镜或场景标识符。
 */
import {
  ACTIONS, SCENE_TYPES_12, SCENE_TYPE_LABELS,
  SUPPORT_3, LENS_5, RELATION_6, VIEW_3, RIG_MOVES_20,
  deriveActionKeywordsEN, isRigMove,
} from '../../node-registry.js';
import { SHOT_LEXICON } from '../../shot-lexicon.js';
import { SHOT_KEY_TO_MACRO as SHOT_MACRO_SHOT, macroShotToShotKey, shotKeyToMacro } from '../shot-key.js';
import { LENS_FEEL } from '../../cinematic-grammar.js';

function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const EXTRA_ACTION_SYNONYMS = {
  walk: ['walk over', 'walks over', 'walk towards', 'walks toward', 'approach', 'approaches', 'stroll', 'strolls', 'march', 'marches', 'stride'],
  run: ['sprint', 'sprints', 'dash', 'dashes', 'rush', 'rushes', 'run over', 'runs over'],
  fly: ['flies', 'flying'],
  jump: ['jumps', 'jumping', 'hop', 'hops'],
  leap_fwd: ['leap', 'leaps', 'leaps forward', 'jumps forward'],
  leap_back: ['leaps back', 'jumps back'],
  wave: ['waves', 'waving', 'greet', 'greets', 'greeting', 'beckon', 'beckons', 'say hello', 'says hello'],
  bow: ['bows', 'bowing', 'bows to'],
  nod: ['nods', 'nodding', 'agree', 'agrees'],
  shake_head: ['shakes head', 'shakes his head', 'shakes her head', 'shake his head', 'shake her head', 'disagree', 'refuse', 'refuses'],
  point: ['points', 'pointing', 'point at', 'points at', 'points to', 'point to'],
  look_around: ['looks around', 'looking around', 'glance around', 'glances around', 'look back', 'looks back'],
  look_at: ['looks at', 'looking at', 'stare at', 'stares at', 'staring at', 'gaze at', 'gazes at', 'watch', 'watches'],
  shrug: ['shrugs', 'shrugging'],
  stretch: ['stretches', 'stretching', 'stretch arms'],
  sit: ['sits down', 'sit down', 'sitting down', 'sits', 'seated', 'take a seat', 'takes a seat'],
  stand: ['stands up', 'stand up', 'standing up', 'stands', 'rises', 'get up', 'gets up'],
  face: ['faces', 'facing', 'turn to', 'turns to', 'turns around', 'turn toward', 'turns toward'],
  stop: ['stops', 'stopping', 'halt', 'halts', 'come to a stop'],
  remove: ['leaves', 'leave the scene', 'walks away', 'walk away', 'exits', 'exit'],
  cheer: ['cheers', 'cheering', 'celebrate', 'celebrates', 'celebrating'],
  attack: ['attacks', 'attacking', 'punch', 'punches', 'punching', 'strike', 'strikes', 'hit'],
  kick: ['kicks', 'kicking'],
  uppercut: ['uppercut punch'],
  cast: ['casts', 'casting', 'cast spell', 'casts a spell', 'magic'],
  dodge: ['dodges', 'dodging', 'evade', 'evades', 'evading'],
  backstep: ['steps back', 'step back', 'retreat step'],
  hit: ['is hit', 'gets hit', 'knocked back', 'takes a hit', 'recoils'],
  parry_kick: ['block', 'blocks', 'blocking', 'parry', 'parries', 'parrying', 'defend', 'defends', 'guard', 'guards'],
  draw_sword: ['draws sword', 'draw his sword', 'draws his sword', 'draw her sword', 'unsheathe sword', 'pull out sword', 'pulls out his sword'],
  sheathe_sword: ['sheathes sword', 'sheathes his sword', 'put away sword', 'puts sword away'],
  sword_parry: ['sword block', 'blocks with sword', 'raise sword to block'],
  talk: ['speak', 'speaks', 'speaking', 'say', 'says', 'said', 'speaking to', 'talks', 'talk to', 'talks to', 'converse', 'converses', 'chat', 'chats'],
  lie_down: ['lies down', 'lying down on the ground', 'lies on the ground', 'lie on ground', 'falls asleep'],
  pose: ['poses', 'strikes a pose'],
};

const ACTION_LABEL_EN = {
  walk: 'walks', run: 'runs', fly: 'flies', leap_fwd: 'leaps forward', leap_back: 'leaps backward',
  slide: 'slides in', idle: 'stands idle', wave: 'waves', bow: 'bows', nod: 'nods', shake_head: 'shakes head',
  point: 'points', look_around: 'looks around', shrug: 'shrugs', stretch: 'stretches', sit: 'sits down',
  stand: 'stands up', jump: 'jumps', face: 'turns to face', stop: 'stops', look_at: 'looks at',
  remove: 'leaves', cheer: 'cheers', attack: 'attacks', kick: 'kicks', uppercut: 'uppercuts', cast: 'casts a spell',
  dodge: 'dodges', backstep: 'steps back', hit: 'recoils from a hit', throw_light: 'throws', throw_heavy: 'throws heavily',
  parry_kick: 'parries / blocks', draw_sword: 'draws sword', sheathe_sword: 'sheathes sword', sword_parry: 'parries with sword',
  talk: 'speaks', pose: 'poses', lie_down: 'lies down', stagger: 'staggers back',
};

export const ACTION_KEYWORDS_EN = (() => {
  const base = deriveActionKeywordsEN();
  const out = {};
  for (const type of Object.keys(ACTIONS)) {
    const set = new Set();
    const push = (w) => { const s = String(w || '').trim().toLowerCase(); if (s && s.length >= 2) set.add(s); };
    push(type.replace(/_/g, ' '));
    for (const w of (base[type] || [])) push(w);
    for (const w of (EXTRA_ACTION_SYNONYMS[type] || [])) push(w);
    out[type] = [...set].sort((a, b) => b.length - a.length || a.localeCompare(b));
  }
  return out;
})();

function buildTermEntries() {
  const rows = [];
  for (const [type, terms] of Object.entries(ACTION_KEYWORDS_EN)) {
    for (const term of terms) rows.push({ type, term });
  }
  rows.sort((a, b) => b.term.length - a.term.length);
  const patterns = rows.map(({ term }) => {
    const base = term.split(' ').map(esc).join('\\s+');
    return `${base}(?:s|es|ed|d)?`;
  });
  // 用非重叠全局扫描器按最长优先匹配
  const re = new RegExp(`(?<![A-Za-z])(${patterns.join('|')})(?![A-Za-z])`, 'gi');
  return { rows, re };
}
const ACTION_MATCHER = buildTermEntries();

export function findActionMatches(text) {
  const s = String(text || '');
  if (!s) return [];
  ACTION_MATCHER.re.lastIndex = 0;
  const out = [];
  const occupied = [];
  for (const m of s.matchAll(ACTION_MATCHER.re)) {
    const a = m.index, b = a + m[0].length;
    if (occupied.some(([x, y]) => a < y && b > x)) continue;
    const phrase = m[1].toLowerCase();
    const hit = ACTION_MATCHER.rows.find(r => phrase === r.term || phrase === r.term + 's' || phrase === r.term + 'es' || phrase === r.term + 'ed' || phrase === r.term + 'd');
    let type = hit ? hit.type : null;
    if (!type) {
      // 回退：去词尾在词表中找
      type = ACTION_MATCHER.rows.find(r => phrase.startsWith(r.term) && phrase.length - r.term.length <= 3)?.type || null;
    }
    if (!type) continue;
    if (type === 'talk' && /^say$/i.test(m[1]) && /^\s+hello\b/i.test(s.slice(b))) continue;
    occupied.push([a, b]);
    out.push({ type, start: a, end: b, term: m[0] });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

export function findFirstAction(text) { return findActionMatches(text)[0]?.type || null; }

export function actionEnLabel(type) {
  if (ACTION_LABEL_EN[type]) return ACTION_LABEL_EN[type];
  return String(type || '').replace(/_/g, ' ');
}

export function actionCnLabel(type) {
  return (ACTIONS[type] && ACTIONS[type].cn && ACTIONS[type].cn[0]) || type;
}

// ── 场景 ──
export const SCENE_EN_LABEL = {
  plains: 'open plains', castle: 'castle courtyard', village: 'village street', forest: 'forest clearing',
  desert: 'desert dunes', mountain: 'mountain pass', arena: 'arena', ruins: 'ancient ruins',
  palace: 'palace hall', bridge: 'stone bridge', camp: 'camp', tower: 'stone tower',
  dojo: 'dojo', snowy_yard: 'snowy courtyard', underground_bridge: 'underground bridge',
  throne_room: 'throne room', temple: 'temple', interior: 'interior room',
};

const SCENE_EN_PATTERNS = [
  ['snowy_yard', /\b(snow|snowy)\b/i], ['throne_room', /\bthrone\b/i], ['dojo', /\b(dojo|martial arts)\b/i],
  ['temple', /\btemple\b/i], ['ruins', /\bruins?\b/i], ['castle', /\bcastle\b/i], ['palace', /\bpalace\b/i],
  ['village', /\b(village|inn|tavern|town|street)\b/i], ['forest', /\b(forest|woods|woodland)\b/i],
  ['desert', /\b(desert|dunes?)\b/i], ['arena', /\b(arena|colosseum|fighting ring)\b/i],
  ['underground_bridge', /\b(cave|cavern|underground)\b/i], ['bridge', /\bbridge\b/i],
  ['mountain', /\b(mountain|mountainside|cliff)\b/i], ['camp', /\b(camp|campfire|campsite)\b/i],
  ['tower', /\btower\b/i], ['interior', /\b(indoor|interior|inside|room|house|hall)\b/i],
  ['plains', /\b(plains?|grassland|meadow|field|open field|prairie)\b/i],
];

export function findSceneType(text) {
  const s = String(text || '');
  for (const [key, re] of SCENE_EN_PATTERNS) if (re.test(s)) return key;
  for (const [key, cn] of Object.entries(SCENE_TYPE_LABELS)) if (cn && s.includes(cn)) return key;
  return null;
}
export function sceneEnLabel(type) { return SCENE_EN_LABEL[type] || String(type || 'plains').replace(/_/g, ' '); }
export function isValidSceneType(type) { return SCENE_TYPES_12.includes(type); }

// ── 时间 / 天气 / 光线 ──
export function findEnvInText(text) {
  const s = String(text || '');
  const time = /\b(night|nighttime|midnight)\b/i.test(s) ? 'night'
    : /\b(dusk|sunset|evening|twilight)\b/i.test(s) ? 'sunset'
      : /\b(dawn|sunrise)\b/i.test(s) ? 'sunrise'
        : /\b(day|daytime|noon|morning|afternoon|daylight)\b/i.test(s) ? 'day' : null;
  const weather = /\b(rain|rainy|drizzle|storm)\b/i.test(s) ? 'rain'
    : /\b(snow|snowy|snowfall)\b/i.test(s) ? 'snow'
      : /\b(fog|foggy|mist|misty)\b/i.test(s) ? 'fog' : (/\bclear\b/i.test(s) ? 'clear' : null);
  return { time, weather };
}

// ── 景别（宏值 shot=...）──
const SHOT_EN_SPECS = [
  ['EXTREME_WIDE', ['extreme wide shot', 'extreme wide', 'establishing shot', 'establishing', 'very wide']],
  ['OTS_WIDE', ['over-the-shoulder wide', 'ots wide']],
  ['OTS_CLOSE', ['over-the-shoulder close-up', 'ots close-up', 'ots close']],
  ['OVER_SHOULDER', ['over-the-shoulder', 'over the shoulder', 'over shoulder', 'ots', 'reverse shot']],
  ['EXTREME_CLOSE_UP', ['extreme close-up', 'extreme close up', 'extreme closeup', 'extreme close']],
  ['CHEST_CLOSE', ['chest close-up', 'chest close up', 'chest close']],
  ['CLOSE_UP', ['close-up shot', 'close up shot', 'close-up', 'close up', 'closeup', 'close shot', 'close shot']],
  ['MEDIUM_CLOSE_UP', ['medium close-up', 'medium close up', 'medium closeup', 'medium close', 'medium-close']],
  ['MEDIUM_WIDE', ['medium wide shot', 'medium-wide', 'medium wide', 'full shot', 'full-body shot', 'wide full shot']],
  ['MEDIUM', ['medium shot', 'mid shot', 'mid-shot', 'medium']],
  ['WIDE', ['wide shot', 'wide-angle shot', 'wide angle', 'long shot', 'wide']],
  ['LOW_ANGLE', ['low-angle shot', 'low angle shot', 'low-angle', 'low angle']],
  ['HIGH_ANGLE', ['high-angle shot', 'high angle shot', 'high-angle', 'high angle']],
  ['BIRD_EYE', ["bird's-eye view", "bird's eye", 'bird eye', 'aerial view', 'top-down view', 'overhead shot']],
  ['POV', ['point of view', 'first-person view', 'pov shot', 'pov']],
  ['PROFILE', ['profile shot', 'side profile', 'side view']],
  ['INSERT', ['insert shot', 'insert']],
  ['MACRO', ['macro shot', 'macro']],
];
const SHOT_TERM_ROWS = [];
for (const [key, terms] of SHOT_EN_SPECS) {
  const macro = SHOT_MACRO_SHOT[key] || key.toLowerCase();
  for (const t of terms) SHOT_TERM_ROWS.push({ macro, term: t });
}
SHOT_TERM_ROWS.sort((a, b) => b.term.length - a.term.length);

const SHOT_LABEL_OVERRIDES = {
  wide: 'Wide shot', extreme_wide: 'Extreme wide shot', medium_wide: 'Medium wide shot',
  medium: 'Medium shot', medium_close: 'Medium close-up', close: 'Close-up',
  extreme_close: 'Extreme close-up', chest_close: 'Chest close-up', ots: 'Over-the-shoulder shot',
  ots_close: 'OTS close-up', ots_wide: 'OTS wide shot', low_angle: 'Low angle shot',
  high_angle: 'High angle shot', bird_eye: "Bird's-eye view", pov: 'POV shot',
  profile: 'Profile shot', insert: 'Insert shot', macro: 'Macro shot',
};
export function shotMacroToEnLabel(shotMacro) {
  if (SHOT_LABEL_OVERRIDES[shotMacro]) return SHOT_LABEL_OVERRIDES[shotMacro];
  const key = macroShotToShotKey(shotMacro);
  return key ? (SHOT_LEXICON[key]?.cn ? (SHOT_LABEL_OVERRIDES[shotMacro] || key.toLowerCase().replace(/_/g, ' ')) : shotMacro) : String(shotMacro || '').replace(/_/g, ' ');
}

export function findShotMacroEn(text) {
  const s = String(text || '');
  for (const r of SHOT_TERM_ROWS) {
    if (new RegExp(`(?<![A-Za-z])${esc(r.term)}(?![A-Za-z])`, 'i').test(s)) return r.macro;
  }
  // 中文回退
  for (const [key, meta] of Object.entries(SHOT_LEXICON)) {
    const words = [meta.cn, ...(meta.alias || [])].filter(Boolean).sort((a, b) => b.length - a.length);
    for (const w of words) if (s.includes(w)) return SHOT_MACRO_SHOT[key] || shotKeyToMacro(key);
  }
  const m = s.match(/\bshot\s*=\s*([a-z_]+)/i);
  if (m) return m[1].toLowerCase();
  return null;
}

// ── 运镜 rig（RIG_MOVES_20 合法值）──
const RIG_EN_SPECS = [
  ['whip_pan', ['whip pan', 'whip-pan']], ['dolly_zoom', ['dolly zoom', 'hitchcock zoom', 'vertigo shot']],
  ['rack_focus', ['rack focus']], ['dolly_in', ['push in', 'push-in', 'pushes in', 'dolly in', 'move in', 'moving in', 'approaches camera']],
  ['dolly_out', ['pull out', 'pull-out', 'pull back', 'pull-back', 'dolly out', 'pulls back', 'backs away', 'camera retreats']],
  ['zoom_in', ['zoom in', 'zooms in']], ['zoom_out', ['zoom out', 'zooms out']],
  ['pan_left', ['pan left', 'pans left', 'pan to the left']], ['pan_right', ['pan right', 'pans right', 'pan to the right']],
  ['tilt_up', ['tilt up', 'tilts up']], ['tilt_down', ['tilt down', 'tilts down']],
  ['pedestal_up', ['pedestal up', 'elevate camera', 'camera rises']], ['pedestal_down', ['pedestal down', 'lower camera', 'camera lowers']],
  ['truck_left', ['truck left', 'slide left', 'sideways left']], ['truck_right', ['truck right', 'slide right', 'sideways right']],
  ['spiral_up', ['spiral up', 'spiral upward']], ['crane_up', ['crane up', 'crane shot', 'rising crane', 'sweeping up']],
  ['arc', ['arc around', 'arcs around', 'circling shot', 'circle around', 'arc shot', 'semi-circle']],
  ['reveal', ['reveal shot', 'revealing move', 'reveal']],
  ['dutch_tilt', ['dutch tilt', 'dutch angle', 'canted angle']],
];
export function findRigEn(text) {
  const s = String(text || '');
  const m = s.match(/\brig\s*=\s*([a-z_]+)/i);
  if (m && isRigMove(m[1].toLowerCase())) return m[1].toLowerCase();
  for (const [rig, terms] of RIG_EN_SPECS) {
    if (!isRigMove(rig)) continue;
    for (const t of terms) if (new RegExp(`(?<![A-Za-z])${esc(t)}(?![A-Za-z])`, 'i').test(s)) return rig;
  }
  const cnRigs = [];
  for (const [key, meta] of Object.entries(SHOT_LEXICON)) { void key; void meta; }
  // 中文运镜别名回退（从 cinematic-grammar / shot-lexicon 真源解析）
  const words = cnRigs.sort((a, b) => b.length - a.length);
  for (const w of words) if (s.includes(w)) return w.key;
  return null;
}

// 填充中文运镜别名映射表（懒加载避免循环依赖）
let _cnRigPairs = null;
export async function initCnRigPairs() {
  if (_cnRigPairs) return _cnRigPairs;
  const sl = await import('../../shot-lexicon.js');
  const table = sl.RIG_LEXICON || {};
  _cnRigPairs = [];
  for (const [k, v] of Object.entries(table)) {
    if (!isRigMove(k)) continue;
    for (const w of [v.cn, ...(v.alias || [])].filter(Boolean)) _cnRigPairs.push({ key: k, word: w });
  }
  _cnRigPairs.sort((a, b) => b.word.length - a.word.length);
  return _cnRigPairs;
}
initCnRigPairs().catch(() => {});

export function findRigByCnOrEn(text) {
  const s = String(text || '');
  if (!s) return null;
  for (const w of s.matchAll(/[\u3400-\u9fff]{2,}/g)) {
    if (_cnRigPairs) {
      const hit = _cnRigPairs.find(p => s.slice(w.index).startsWith(p.word));
      if (hit) return hit.key;
    }
  }
  if (_cnRigPairs) {
    for (const p of _cnRigPairs) if (s.includes(p.word)) return p.key;
  }
  return findRigEn(s);
}

const RIG_LABEL_EN = {
  pan_left: 'pan left', pan_right: 'pan right', tilt_up: 'tilt up', tilt_down: 'tilt down',
  pedestal_up: 'pedestal up', pedestal_down: 'pedestal down', truck_left: 'truck left', truck_right: 'truck right',
  dolly_in: 'push in', dolly_out: 'pull out', zoom_in: 'zoom in', zoom_out: 'zoom out', arc: 'arc around',
  spiral_up: 'spiral up', dolly_zoom: 'dolly zoom', whip_pan: 'whip pan', rack_focus: 'rack focus',
  crane_up: 'crane up', reveal: 'reveal', dutch_tilt: 'dutch tilt',
};
export function rigEnLabel(rig) { return RIG_LABEL_EN[rig] || String(rig || 'static').replace(/_/g, ' '); }

// ── 视角 / 器械 / 镜头感 / 调度 ──
export function findViewEn(text) {
  const m = String(text).match(/\bview\s*=\s*(level|high|low)\b/i);
  if (m) return m[1].toLowerCase();
  if (/\b(bird's-eye|high angle|overhead|looking down|from above)\b/i.test(text)) return 'high';
  if (/\b(low angle|from below|looking up)\b/i.test(text)) return 'low';
  return 'level';
}
export function findSupportEn(text) {
  const m = String(text).match(/\bsupport\s*=\s*([a-z_]+)\b/i);
  if (m && SUPPORT_3.includes(m[1])) return m[1];
  if (/\b(handheld|hand-held|shaky camera)\b/i.test(text)) return 'handheld';
  if (/\b(gimbal|stabilized|steadicam|smooth glide)\b/i.test(text)) return 'gimbal';
  if (/\b(tripod|locked-off|locked off|static camera|fixed camera|camera stays still|no camera movement)\b/i.test(text)) return 'locked_off';
  return 'locked_off';
}
export function findLensEn(text) {
  const m = String(text).match(/\blens\s*=\s*([a-z_0-9]+)\b/i);
  if (m && LENS_5.includes(m[1])) return m[1];
  if (/\b(wide-angle lens|wide lens)\b/i.test(text)) return 'wide_spatial';
  if (/\b(telephoto|long lens)\b/i.test(text)) return 'telephoto';
  if (/\b(portrait lens|85mm|shallow depth)\b/i.test(text)) return 'portrait_compression';
  if (/\b(macro lens)\b/i.test(text)) return 'macro_detail';
  return null;
}
export function findRelationEn(text) {
  const m = String(text).match(/\brelation\s*=\s*([a-z_]+)\b/i);
  if (m && RELATION_6.includes(m[1])) return m[1];
  return null;
}
export function lensEnLabel(key) {
  const f = LENS_FEEL && LENS_FEEL[key];
  return (f && f.en) ? f.en : String(key || '').replace(/_/g, ' ');
}
export { SUPPORT_3, LENS_5, RELATION_6, VIEW_3, RIG_MOVES_20, isRigMove };
