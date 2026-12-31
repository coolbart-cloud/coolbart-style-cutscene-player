/**
 * macro-change-set.mjs — 剪辑台“本次更改”纯函数引擎。
 *
 * 定位：
 *   - 只在宏语言可表达的范围内工作：解析基线/当前宏文本 → 按实体匹配 → 产出
 *     可逐条勾选的更改项；勾选=导出当前修改，不勾=保留基线（预设/打开时原样）。
 *   - 合并结果仍交给 parseMacroLanguage / macroToLanguage 这对唯一真源，不在字符串上打补丁。
 *   - 不依赖 DOM、存储或 CutPlayer，可被 Node 判据直接引用。
 *
 * 稳定身份口径：
 *   - 动作：人物 id + 动作行 nid=（CutPlayer 规范化导出会为节点写出）；
 *   - 镜头：cid=；字幕：sid=；没有稳定 id 的手写宏才退化为行序/内容兜底；
 *   - 姿态关键帧序列按同一 seqGroup / 连续 pose 段合并为一个实体，不拆散单个关键帧。
 */

import { parseMacroLanguage, macroToLanguage } from './macro-system.js?v=202612292140';
import { getActionMeta } from './node-registry.js?v=202612292140';

export const MACRO_CHANGE_SET_SCHEMA = 'voxel.macro-change-set/v1';
export const MACRO_CHANGE_MERGE_SCHEMA = 'voxel.macro-change-merge/v1';

const ACTION_TYPE_LABELS = Object.freeze({
  draw_sword: '拔剑', sword_parry: '剑格挡', deflect_side: '侧挂', sword_sweep: '横斩',
  rising_swing: '反撩', dodge_weapon: '闪避武器', step_thrust: '踏步刺', feint_lash: '虚点变撩',
});
const CAMERA_TYPE_LABELS = Object.freeze({
  cut: '切换镜头', shot: '取景镜头', move: '运动镜头', orbit: '环绕镜头',
  follow: '跟随镜头', rig: '运镜镜头', group: '汇流组镜头', converge: '汇流镜头',
});
const SHOT_LABELS = Object.freeze({
  EXTREME_WIDE: '远景', WIDE: '全景', MEDIUM_WIDE: '中远景', MEDIUM: '中景',
  MEDIUM_CLOSE_UP: '中近景', CLOSE_UP: '特写', CHEST_CLOSE: '胸顶超近景',
  EXTREME_CLOSE_UP: '大特写', OVER_SHOULDER: '过肩', OTS_CLOSE: '过肩近景',
  OTS_WIDE: '过肩远景', LOW_ANGLE: '仰角', HIGH_ANGLE: '俯角', BIRD_EYE: '鸟瞰',
  POV: '主观视角', MACRO: '微距', PROFILE: '侧面', INSERT: '插入镜头',
});
const LENS_LABELS = Object.freeze({
  wide_spatial: '广角空间感', natural_35mm: '自然 35mm', portrait_compression: '人像压缩',
  macro_detail: '微距细节', telephoto: '长焦',
});
const SUPPORT_LABELS = Object.freeze({ locked_off: '锁定', handheld: '手持', gimbal: '稳定器' });
const RELATION_LABELS = Object.freeze({
  follows: '跟随', leads: '引导', discovers: '发现', holds: '保持', observes: '观察', blocks: '阻挡',
});
const VIEW_LABELS = Object.freeze({ low: '低机位', high: '高机位', level: '平视' });
const VARIANT_LABELS = Object.freeze({ left: '左侧', right: '右侧', neutral: '中性' });
const GARMENT_LABELS = Object.freeze({ none: '占位方块', soldier: '盔甲', xbot: 'Xbot 服装', mc: 'MC 方块外观' });
const BODY_LABELS = Object.freeze({ auto: '自动', male: '男', female: '女' });
const OUTFIT_LABELS = Object.freeze({ 0: '全装', 1: '半装', 2: '无装' });
const SCENE_TYPE_LABELS = Object.freeze({
  plains: '草原', castle: '城堡', village: '村庄', forest: '森林', mountain: '山脉',
  interior: '室内厅堂', desert: '沙漠', snow: '雪地', ruins: '遗迹', beach: '海滩',
  swamp: '沼泽', cave: '洞穴',
});
const DEP_ON_LABELS = Object.freeze({ onStart: '起点触发', onComplete: '结束时触发', onEnd: '结束时触发' });

const FIELD_LABELS = Object.freeze({
  time: '起点', type: '类型', duration: '时长', path: '移动路径', speed: '移动速度',
  position: '位置', facing: '朝向', startFacing: '起始朝向', endFacing: '结束朝向',
  target: '目标角色', variant: '动作变体', intensity: '动作强度', blend: '过渡混合',
  blend2d: '二维混合', handProps: '手持物', propOverrides: '道具覆盖', joints: '关节姿态',
  transition: '姿态过渡', shotType: '景别', subject: '主体', over: '过肩对象',
  azimuth: '方位角', distance: '距离', elevation: '俯仰角', azimuthEnd: '终点方位角',
  distanceEnd: '终点距离', elevationEnd: '终点俯仰角', view: '视角', anchor: '取景锚点',
  anchorEnd: '终点锚点', lens: '焦段风格', support: '支撑方式', relation: '镜头关系',
  rig: '运镜', rigParams: '运镜幅度', group: '汇流组', subjects: '参与主体',
  side: '组半平面', heightBias: '高度偏移', framex: '构图横偏', fov: '视场角',
  launchAz: '发射角', launchAzEnd: '终点发射角', copyOf: '副本来源', lane: '副本轨位',
  recipe: '镜头配方', convergeId: '汇流标识', to: '终点机位', lookAt: '注视点',
  center: '环绕中心', radius: '半径', height: '高度', startAngle: '起始角',
  endAngle: '结束角', revolutions: '旋转圈数', offset: '偏移', easing: '缓动',
  trajectory: '轨迹词', attachTo: '挂载动作', isMovement: '移动镜头标记',
  shakeAmp: '抖动幅度', shakeFreq: '抖动频率', speaker: '说话人', text: '台词',
  speakerId: '角色身份', fromChar: '起始人物', fromTime: '起始时刻', toChar: '目标人物',
  toTime: '目标时刻', on: '触发方式', delay: '触发延迟', particleType: '粒子类型',
  count: '数量', size: '大小', spread: '扩散', life: '寿命', gravity: '重力', burst: '爆发',
  weather: '天气', fog: '雾浓度', particles: '粒子', rate: '播放倍率',
  skin: '皮肤', visible: '是否显示', garment: '服装', outfitState: '换装状态', body: '素体',
  actions: '姿态关键帧', timeOfDay: '时间',
});

const INTERNAL_FIELDS = Object.freeze({
  scene: new Set(['timeOfDay']),
  character: new Set(['id', 'skinExplicit', 'actions']),
  action: new Set(['nodeId', 'seqGroup']),
  camera: new Set(['nodeId']),
  subtitle: new Set(['id', 'durationSource']),
  effect: new Set(['id']),
  dependency: new Set(),
  poseSeq: new Set(),
});

const ANGLE_FIELDS = new Set([
  'facing', 'startFacing', 'endFacing', 'azimuth', 'elevation', 'azimuthEnd', 'elevationEnd',
  'launchAz', 'launchAzEnd', 'startAngle', 'endAngle',
]);
const POSITION_FIELDS = new Set(['position', 'to', 'lookAt', 'center', 'offset']);
const SECOND_FIELDS = new Set(['time', 'duration', 'fromTime', 'toTime', 'delay']);
const ENUM_FIELDS = Object.freeze({
  shotType: SHOT_LABELS, lens: LENS_LABELS, support: SUPPORT_LABELS, relation: RELATION_LABELS,
  view: VIEW_LABELS, variant: VARIANT_LABELS, garment: GARMENT_LABELS, body: BODY_LABELS,
  outfitState: OUTFIT_LABELS, on: DEP_ON_LABELS, time: null,
});

export function macroFingerprint(text) {
  const s = String(text ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `mcf_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function stable(value) {
  return JSON.stringify(value ?? null);
}

function round(value, digits = 3) {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? round(n) : value;
}

function charLabel(id) {
  return `人物${id || '?'}`;
}

function actionTypeLabel(type) {
  const meta = getActionMeta(type);
  if (meta && Array.isArray(meta.cn) && meta.cn[0]) return meta.cn[0];
  if (ACTION_TYPE_LABELS[type]) return ACTION_TYPE_LABELS[type];
  return String(type || '动作');
}

function enumLabel(field, value) {
  if (value === undefined || value === null || value === '') return '无';
  const map = ENUM_FIELDS[field];
  if (field === 'outfitState' || field === 'garment' || field === 'body') {
    if (map && Object.prototype.hasOwnProperty.call(map, String(value))) return map[String(value)];
  } else if (map && Object.prototype.hasOwnProperty.call(map, value)) return map[value];
  return String(value);
}

function coordText(value) {
  const vals = Array.isArray(value) ? value : String(value ?? '').split(',').map(Number);
  const nums = vals.map((v) => (Number.isFinite(Number(v)) ? num(Number(v)) : v));
  return `(${nums.join(', ')})`;
}

function formatValue(field, value, kind, snapshot) {
  if (value === undefined || value === null || value === '') return '无';
  if (field === 'type') {
    if (kind === 'action') return `「${actionTypeLabel(value)}」`;
    if (kind === 'camera') return CAMERA_TYPE_LABELS[value] || value;
    if (kind === 'scene') return SCENE_TYPE_LABELS[value] || value;
    return String(value);
  }
  if (ENUM_FIELDS[field]) return enumLabel(field, value);
  if (field === 'path') {
    if (typeof value === 'string') {
      return value.split(';').map((p) => coordText(p)).join(' → ');
    }
    if (Array.isArray(value)) return value.map((p) => coordText(p)).join(' → ');
    return String(value);
  }
  if (POSITION_FIELDS.has(field) && (Array.isArray(value) || typeof value === 'string')) {
    if (Array.isArray(value) && value.length && typeof value[0] === 'string' && value[0].includes(',')) {
      return value.map((p) => coordText(p)).join(' → ');
    }
    return coordText(value);
  }
  if (typeof value === 'number') {
    if (ANGLE_FIELDS.has(field)) return `${round((value * 180) / Math.PI, 1)}°`;
    if (SECOND_FIELDS.has(field)) return `${round(value)}s`;
    if (field === 'fov') return `${round(value, 1)}°`;
    return String(num(value));
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (field === 'actions' && Array.isArray(value)) {
    const n = value.length;
    const times = value.map((a) => round(Number(a?.time ?? 0))).join(', ');
    return `${n} 个关键帧（${times}s）`;
  }
  if (typeof value === 'object') {
    try {
      const text = JSON.stringify(value);
      return text.length > 48 ? text.slice(0, 45) + '…' : text;
    } catch (_) { return '已修改'; }
  }
  const text = String(value);
  return text.length > 44 ? text.slice(0, 41) + '…' : text;
}

function formatField(field, before, after, kind, beforeSnap, afterSnap) {
  return `${FIELD_LABELS[field] || field}：${formatValue(field, before, kind, beforeSnap)} → ${formatValue(field, after, kind, afterSnap)}`;
}

function truncate(text, n = 14) {
  const s = String(text ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function snapshotName(kind, snap) {
  if (kind === 'action') return actionTypeLabel(snap?.type);
  if (kind === 'camera') return CAMERA_TYPE_LABELS[snap?.type] || String(snap?.type || '镜头');
  return kind;
}

function entityTitle(kind, key, snap, charId) {
  if (kind === 'action') {
    return `${charLabel(charId || '?')} · ${actionTypeLabel(snap?.type)}`;
  }
  if (kind === 'poseSeq') {
    const acts = Array.isArray(snap?.actions) ? snap.actions : [];
    const t = acts.length ? round(Number(acts[0]?.time ?? 0)) : 0;
    return `${charLabel(charId || '?')} · 姿态序列 @ ${t}s`;
  }
  if (kind === 'camera') {
    const type = CAMERA_TYPE_LABELS[snap?.type] || snap?.type || '镜头';
    const shot = snap?.shotType ? ` · ${SHOT_LABELS[snap.shotType] || snap.shotType}` : '';
    return `镜头 · ${type}${shot}`;
  }
  if (kind === 'subtitle') {
    return `字幕 · ${snap?.speaker || '旁白'}：「${truncate(snap?.text, 16)}」`;
  }
  if (kind === 'dependency') {
    return `依赖 · ${snap?.fromChar || '?'} → ${snap?.toChar || '?'}`;
  }
  if (kind === 'effect') return `特效 · ${snap?.type || '粒子'}`;
  if (kind === 'character') return `${charLabel(snap?.id || key.split(':')[1])} 属性`;
  if (kind === 'scene') return '场景设置';
  return kind;
}

function summarizeEntity(kind, key, snap, charId) {
  const s = snap || {};
  if (kind === 'action') {
    const bits = [`${charLabel(charId || '?')} 的「${actionTypeLabel(s.type)}」`, `起点 ${round(Number(s.time ?? 0))}s`];
    if (s.duration !== undefined && s.duration !== null) bits.push(`时长 ${round(Number(s.duration))}s`);
    if (s.target) bits.push(`目标 ${s.target}`);
    if (s.position) bits.push(`位置 ${coordText(s.position)}`);
    return bits.join('，');
  }
  if (kind === 'poseSeq') {
    const acts = Array.isArray(s.actions) ? s.actions : [];
    return `${charLabel(charId || '?')} 的姿态序列（${acts.length} 个关键帧，起点 ${round(Number(acts[0]?.time ?? 0))}s）`;
  }
  if (kind === 'camera') {
    const bits = [`${CAMERA_TYPE_LABELS[s.type] || s.type || '镜头'}`, `起点 ${round(Number(s.time ?? 0))}s`];
    if (s.shotType) bits.push(`景别 ${SHOT_LABELS[s.shotType] || s.shotType}`);
    if (s.subject) bits.push(`主体 ${s.subject}`);
    return bits.join('，');
  }
  if (kind === 'subtitle') {
    return `台词「${truncate(s.text, 16)}」（${s.speaker || '旁白'}，${round(Number(s.time ?? 0))}s，时长 ${round(Number(s.duration ?? 2))}s）`;
  }
  if (kind === 'dependency') {
    return `${s.fromChar || '?'}@${round(Number(s.fromTime ?? 0))}s → ${s.toChar || '?'}@${round(Number(s.toTime ?? 0))}s（${DEP_ON_LABELS[s.on] || s.on || '触发'}，延迟 ${round(Number(s.delay ?? 0))}s）`;
  }
  if (kind === 'effect') {
    return `特效「${s.type || '粒子'}」@ ${round(Number(s.time ?? 0))}s`;
  }
  if (kind === 'character') {
    const bits = [`${charLabel(s.id || '?')} 属性`];
    if (s.skin) bits.push(`皮肤 ${s.skin}`);
    if (s.garment) bits.push(`服装 ${GARMENT_LABELS[s.garment] || s.garment}`);
    if (s.position) bits.push(`出生位置 ${coordText(s.position)}`);
    return bits.join('，');
  }
  if (kind === 'scene') {
    const bits = [`${SCENE_TYPE_LABELS[s.type] || s.type || '平原'}`];
    if (s.time) bits.push(`时间 ${s.time}`);
    if (s.weather) bits.push(`天气 ${s.weather}`);
    return `场景：${bits.join(' · ')}`;
  }
  return kind;
}

function diffFields(kind, before, after, beforeSnap, afterSnap) {
  const skip = INTERNAL_FIELDS[kind] || new Set();
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const fields = [];
  for (const key of keys) {
    if (skip.has(key)) continue;
    const b = before ? before[key] : undefined;
    const a = after ? after[key] : undefined;
    if (stable(b) === stable(a)) continue;
    fields.push({
      key,
      label: FIELD_LABELS[key] || key,
      before: clone(b),
      after: clone(a),
      text: formatField(key, b, a, kind, beforeSnap, afterSnap),
    });
  }
  return fields;
}

/* ============================ 实体抽取 ============================ */

function extractActionEntities(char) {
  const out = [];
  const actions = Array.isArray(char?.actions) ? char.actions : [];
  const MOVE_TYPES = new Set(['walk', 'run', 'jump']);
  let i = 0;
  while (i < actions.length) {
    const a = actions[i];
    // CutPlayer 导出 pose 序列时：关键帧没有 nodeId，仅首个关键帧带 seqGroup；
    // poseMoves 展开的 walk/run/jump 也没有 nodeId，且会按时间与关键帧交错。
    // 不能只把“连续 pose 行”当一组——否则交错 move 会把同一姿态序列切成多段，且后段退化为行号 key。
    let poseSeqStart = -1;
    let poseAnchor = null;
    if (a && a.type === 'pose' && !a.nodeId) {
      poseSeqStart = i;
      poseAnchor = a;
    } else if (a && !a.nodeId && MOVE_TYPES.has(a.type)) {
      // 只有紧跟在同一串无 nodeId 动作里、后面确实遇到 pose 关键帧时，才归入该姿态序列（前导 poseMove）。
      let k = i + 1;
      while (k < actions.length && actions[k] && !actions[k].nodeId && MOVE_TYPES.has(actions[k].type)) k += 1;
      if (k < actions.length && actions[k] && !actions[k].nodeId && actions[k].type === 'pose') {
        poseSeqStart = i;
        poseAnchor = actions[k];
      }
    }
    if (poseSeqStart >= 0 && poseAnchor) {
      const seqTag = poseAnchor.seqGroup || null;
      const group = [];
      let j = poseSeqStart;
      while (j < actions.length) {
        const b = actions[j];
        if (!b || b.nodeId) break;
        if (b.type === 'pose' && b.seqGroup && seqTag && b.seqGroup !== seqTag) break;
        if (b.type === 'pose' && b.seqGroup && !seqTag && j > poseSeqStart) break;
        if (b.type !== 'pose' && !MOVE_TYPES.has(b.type)) break;
        group.push(b);
        j += 1;
      }
      const key = `pose:${char.id}:${seqTag || ('idx:' + poseSeqStart)}`;
      out.push({ key, kind: 'poseSeq', charId: char.id, snapshot: { actions: group }, start: poseSeqStart, count: j - poseSeqStart });
      i = j;
      continue;
    }
    const key = a && a.nodeId
      ? `action:${char.id}:${a.nodeId}`
      : `action:${char.id}:idx:${i}:${a?.type || '?'}`;
    out.push({ key, kind: 'action', charId: char.id, snapshot: a, start: i, count: 1 });
    i += 1;
  }
  return out;
}

function extractCameras(cams) {
  return (Array.isArray(cams) ? cams : []).map((cam, idx) => ({
    key: cam && cam.nodeId ? `camera:${cam.nodeId}` : `camera:idx:${idx}:${cam?.type || '?'}`,
    kind: 'camera',
    snapshot: cam,
    start: idx,
    count: 1,
  }));
}

function extractSubtitles(subs) {
  return (Array.isArray(subs) ? subs : []).map((sub, idx) => ({
    key: sub && sub.id ? `subtitle:${sub.id}` : `subtitle:idx:${idx}:${sub?.speaker || ''}:${sub?.time ?? 0}`,
    kind: 'subtitle',
    snapshot: sub,
    start: idx,
    count: 1,
  }));
}

function extractEffects(effects) {
  return (Array.isArray(effects) ? effects : []).map((eff, idx) => ({
    key: eff && eff.id ? `effect:${eff.id}` : `effect:idx:${idx}:${eff?.type || '?'}`,
    kind: 'effect',
    snapshot: eff,
    start: idx,
    count: 1,
  }));
}

function extractDependencies(deps) {
  const counts = new Map();
  return (Array.isArray(deps) ? deps : []).map((dep, idx) => {
    const pair = `${dep?.fromChar || ''}->${dep?.toChar || ''}`;
    const n = counts.get(pair) || 0;
    counts.set(pair, n + 1);
    return {
      key: `dependency:${pair}#${n}`,
      kind: 'dependency',
      snapshot: dep,
      start: idx,
      count: 1,
    };
  });
}

function parseDoc(text) {
  const source = String(text ?? '');
  let macro;
  try {
    macro = parseMacroLanguage(source);
  } catch (error) {
    return { ok: false, error: `宏解析失败：${error.message || error}` };
  }
  if (!macro || typeof macro !== 'object') return { ok: false, error: '宏解析没有返回对象' };
  if (!Array.isArray(macro.characters)) macro.characters = [];
  if (!Array.isArray(macro.camera)) macro.camera = [];
  if (!Array.isArray(macro.subtitles)) macro.subtitles = [];
  if (!Array.isArray(macro.dependencies)) macro.dependencies = [];
  if (!Array.isArray(macro.effects)) macro.effects = [];
  return { ok: true, macro };
}

/* ============================ 生成更改集 ============================ */

/**
 * 对比基线与当前宏，返回逐条更改项。
 * 每条项：key/kind/changeType/title/explanation/fields/before/after（actions/charId 视情况附加）。
 */
export function buildMacroChangeSet(baselineText, currentText) {
  const baseDoc = parseDoc(baselineText);
  const curDoc = parseDoc(currentText);
  if (!baseDoc.ok) return { ok: false, error: baseDoc.error, items: [], identical: false };
  if (!curDoc.ok) return { ok: false, error: curDoc.error, items: [], identical: false };
  const bm = baseDoc.macro;
  const cm = curDoc.macro;
  const items = [];
  const pushChange = ({
    key, kind, changeType, title, explanation, fields = [], before, after, charId = null,
  }) => {
    items.push({
      key, kind, changeType, title, explanation, fields,
      ...(charId ? { charId } : {}),
      before: before === undefined ? null : clone(before),
      after: after === undefined ? null : clone(after),
    });
  };

  // 场景：按字段变化合成一条场景项
  const bScene = bm.scene || null;
  const cScene = cm.scene || null;
  if (stable(bScene) !== stable(cScene)) {
    if (bScene && !cScene) {
      pushChange({
        key: 'scene', kind: 'scene', changeType: 'removed', title: '场景设置',
        explanation: `预设场景：${summarizeEntity('scene', 'scene', bScene)}（勾选=保持删除场景设置，不勾=恢复）`,
        before: bScene, after: null,
      });
    } else if (!bScene && cScene) {
      pushChange({
        key: 'scene', kind: 'scene', changeType: 'added', title: '场景设置',
        explanation: `新增：${summarizeEntity('scene', 'scene', cScene)}`,
        before: null, after: cScene,
      });
    } else {
      const fields = diffFields('scene', bScene, cScene, bScene, cScene);
      if (fields.length) {
        pushChange({
          key: 'scene', kind: 'scene', changeType: 'modified', title: '场景设置',
          explanation: fields.map((f) => f.text).join('；'),
          fields, before: bScene, after: cScene,
        });
      }
    }
  }

  // 人物属性与动作
  const bChars = new Map((bm.characters || []).map((c) => [String(c.id), c]));
  const cChars = new Map((cm.characters || []).map((c) => [String(c.id), c]));
  const charIds = new Set([...bChars.keys(), ...cChars.keys()]);
  const bActionKeys = new Set();
  const cActionKeys = new Set();

  // 先按基线/当前父顺序整理动作 key，确保变化项顺序稳定
  const actionOrder = [];
  const seenAction = new Set();
  for (const ch of bm.characters || []) {
    for (const e of extractActionEntities(ch)) {
      bActionKeys.add(e.key);
      if (!seenAction.has(e.key)) { seenAction.add(e.key); actionOrder.push(e.key); }
    }
  }
  for (const ch of cm.characters || []) {
    for (const e of extractActionEntities(ch)) {
      cActionKeys.add(e.key);
      if (!seenAction.has(e.key)) { seenAction.add(e.key); actionOrder.push(e.key); }
    }
  }

  const charOrder = [];
  const seenChar = new Set();
  for (const c of [...(bm.characters || []), ...(cm.characters || [])]) {
    const id = String(c.id);
    if (!seenChar.has(id)) { seenChar.add(id); charOrder.push(id); }
  }

  for (const id of charOrder) {
    const bChar = bChars.get(id) || null;
    const cChar = cChars.get(id) || null;
    const charKey = `character:${id}`;
    if (!bChar && cChar) {
      pushChange({
        key: charKey, kind: 'character', changeType: 'added', charId: id,
        title: `${charLabel(id)} 属性`,
        explanation: `新增：${summarizeEntity('character', charKey, cChar, id)}`,
        before: null, after: cChar,
      });
    } else if (bChar && !cChar) {
      pushChange({
        key: charKey, kind: 'character', changeType: 'removed', charId: id,
        title: `${charLabel(id)} 属性`,
        explanation: `预设原项：${summarizeEntity('character', charKey, bChar, id)}（勾选=保持删除，不勾=恢复）`,
        before: bChar, after: null,
      });
    } else if (bChar && cChar) {
      const fields = diffFields('character', bChar, cChar, bChar, cChar);
      if (fields.length) {
        pushChange({
          key: charKey, kind: 'character', changeType: 'modified', charId: id,
          title: `${charLabel(id)} 属性`,
          explanation: fields.map((f) => f.text).join('；'),
          fields, before: bChar, after: cChar,
        });
      }
    }
  }

  // 动作（含姿态序列）
  for (const key of actionOrder) {
    let bEnt = null;
    let cEnt = null;
    const bCharId = String(key.split(':')[1] || '');
    for (const ch of bm.characters || []) {
      const found = extractActionEntities(ch).find((e) => e.key === key);
      if (found) { bEnt = found; break; }
    }
    for (const ch of cm.characters || []) {
      const found = extractActionEntities(ch).find((e) => e.key === key);
      if (found) { cEnt = found; break; }
    }
    const charId = (bEnt && bEnt.charId) || (cEnt && cEnt.charId) || bCharId;
    if (!bEnt && cEnt) {
      pushChange({
        key, kind: cEnt.kind, changeType: 'added', charId,
        title: entityTitle(cEnt.kind, key, cEnt.snapshot, charId),
        explanation: `新增：${summarizeEntity(cEnt.kind, key, cEnt.snapshot, charId)}`,
        before: null, after: cEnt.snapshot,
      });
    } else if (bEnt && !cEnt) {
      pushChange({
        key, kind: bEnt.kind, changeType: 'removed', charId,
        title: entityTitle(bEnt.kind, key, bEnt.snapshot, charId),
        explanation: `预设原项：${summarizeEntity(bEnt.kind, key, bEnt.snapshot, charId)}（勾选=保持删除，不勾=恢复）`,
        before: bEnt.snapshot, after: null,
      });
    } else if (bEnt && cEnt) {
      let fields;
      if (bEnt.kind === 'poseSeq' || cEnt.kind === 'poseSeq') {
        fields = [];
        if (stable(bEnt.snapshot) !== stable(cEnt.snapshot)) {
          fields.push({
            key: 'actions', label: FIELD_LABELS.actions,
            before: clone(bEnt.snapshot), after: clone(cEnt.snapshot),
            text: formatField('actions', bEnt.snapshot, cEnt.snapshot, 'poseSeq', bEnt.snapshot, cEnt.snapshot),
          });
        }
      } else {
        fields = diffFields('action', bEnt.snapshot, cEnt.snapshot, bEnt.snapshot, cEnt.snapshot);
      }
      if (fields.length) {
        pushChange({
          key, kind: cEnt.kind, changeType: 'modified', charId,
          title: entityTitle(cEnt.kind, key, cEnt.snapshot, charId),
          explanation: fields.map((f) => f.text).join('；'),
          fields, before: bEnt.snapshot, after: cEnt.snapshot,
        });
      }
    }
  }

  // 通用 keyed 数组：镜头/字幕/特效/依赖
  const diffKeyed = (kind, bArr, cArr, extractor) => {
    const bMap = new Map(extractor(bArr).map((e) => [e.key, e]));
    const cMap = new Map(extractor(cArr).map((e) => [e.key, e]));
    const order = [];
    const seen = new Set();
    for (const e of [...bMap.values(), ...cMap.values()]) {
      if (!seen.has(e.key)) { seen.add(e.key); order.push(e.key); }
    }
    for (const key of order) {
      const be = bMap.get(key) || null;
      const ce = cMap.get(key) || null;
      if (!be && ce) {
        pushChange({
          key, kind, changeType: 'added',
          title: entityTitle(kind, key, ce.snapshot),
          explanation: `新增：${summarizeEntity(kind, key, ce.snapshot)}`,
          before: null, after: ce.snapshot,
        });
      } else if (be && !ce) {
        pushChange({
          key, kind, changeType: 'removed',
          title: entityTitle(kind, key, be.snapshot),
          explanation: `预设原项：${summarizeEntity(kind, key, be.snapshot)}（勾选=保持删除，不勾=恢复）`,
          before: be.snapshot, after: null,
        });
      } else if (be && ce) {
        const fields = diffFields(kind, be.snapshot, ce.snapshot, be.snapshot, ce.snapshot);
        if (fields.length) {
          pushChange({
            key, kind, changeType: 'modified',
            title: entityTitle(kind, key, ce.snapshot),
            explanation: fields.map((f) => f.text).join('；'),
            fields, before: be.snapshot, after: ce.snapshot,
          });
        }
      }
    }
  };
  diffKeyed('camera', bm.camera, cm.camera, extractCameras);
  diffKeyed('subtitle', bm.subtitles, cm.subtitles, extractSubtitles);
  diffKeyed('dependency', bm.dependencies, cm.dependencies, extractDependencies);
  diffKeyed('effect', bm.effects, cm.effects, extractEffects);

  const baseText = String(baselineText ?? '');
  const curText = String(currentText ?? '');
  return {
    ok: true,
    schema: MACRO_CHANGE_SET_SCHEMA,
    scope: 'macro',
    baselineFingerprint: macroFingerprint(baseText),
    currentFingerprint: macroFingerprint(curText),
    identical: items.length === 0,
    items,
    summary: {
      total: items.length,
      modified: items.filter((i) => i.changeType === 'modified').length,
      added: items.filter((i) => i.changeType === 'added').length,
      removed: items.filter((i) => i.changeType === 'removed').length,
    },
  };
}

/* ============================ 按选择合并 ============================ */

function pushEntity(out, kind, snapshot) {
  if (snapshot === null || snapshot === undefined) return;
  if (kind === 'poseSeq') {
    const acts = Array.isArray(snapshot.actions) ? snapshot.actions : (Array.isArray(snapshot) ? snapshot : []);
    for (const a of acts) out.push(clone(a));
  } else {
    out.push(clone(snapshot));
  }
}

function rebuildActions(bChar, cChar, changeByKey, selectedSet) {
  const out = [];
  const bEnts = bChar ? extractActionEntities(bChar) : [];
  const cEnts = cChar ? extractActionEntities(cChar) : [];
  const cMap = new Map(cEnts.map((e) => [e.key, e]));
  const bKeys = new Set(bEnts.map((e) => e.key));
  for (const be of bEnts) {
    const item = changeByKey.get(be.key);
    const selected = !!(item && selectedSet.has(be.key));
    if (selected) {
      if (item.changeType === 'removed') continue;
      if (item.changeType === 'modified') {
        const ce = cMap.get(be.key);
        pushEntity(out, (ce && ce.kind) || item.kind, (ce && ce.snapshot) || item.after);
        continue;
      }
    }
    pushEntity(out, be.kind, be.snapshot);
  }
  for (const ce of cEnts) {
    if (bKeys.has(ce.key)) continue;
    const item = changeByKey.get(ce.key);
    if (item && selectedSet.has(ce.key) && item.changeType === 'added') {
      pushEntity(out, ce.kind, ce.snapshot);
    }
  }
  return out;
}

function rebuildKeyedArray(baseArr, curArr, extractor, changeByKey, selectedSet) {
  const out = [];
  const bEnts = extractor(baseArr);
  const cEnts = extractor(curArr);
  const cMap = new Map(cEnts.map((e) => [e.key, e]));
  const bKeys = new Set(bEnts.map((e) => e.key));
  for (const be of bEnts) {
    const item = changeByKey.get(be.key);
    const selected = !!(item && selectedSet.has(be.key));
    if (selected) {
      if (item.changeType === 'removed') continue;
      if (item.changeType === 'modified') {
        const ce = cMap.get(be.key);
        pushEntity(out, be.kind, (ce && ce.snapshot) || item.after);
        continue;
      }
    }
    pushEntity(out, be.kind, be.snapshot);
  }
  for (const ce of cEnts) {
    if (bKeys.has(ce.key)) continue;
    const item = changeByKey.get(ce.key);
    if (item && selectedSet.has(ce.key) && item.changeType === 'added') {
      pushEntity(out, ce.kind, ce.snapshot);
    }
  }
  return out;
}

/**
 * 按选择合并：selectedKeys 中的项采用当前修改，其余采用基线原样。
 * 返回的 text 可直接导出；同时附带 re-parsed macro 和告警。
 */
export function mergeMacroChanges(baselineText, currentText, selectedKeys, options = {}) {
  const changeSet = buildMacroChangeSet(baselineText, currentText);
  if (!changeSet.ok) return { ok: false, error: changeSet.error || 'change-set-failed' };
  const baseDoc = parseDoc(baselineText);
  const curDoc = parseDoc(currentText);
  if (!baseDoc.ok || !curDoc.ok) return { ok: false, error: baseDoc.error || curDoc.error };
  const bm = baseDoc.macro;
  const cm = curDoc.macro;
  const allKeys = changeSet.items.map((i) => i.key);
  let selectedSet;
  if (selectedKeys === undefined || selectedKeys === null) selectedSet = new Set(allKeys);
  else if (selectedKeys instanceof Set) selectedSet = new Set(selectedKeys);
  else if (Array.isArray(selectedKeys)) selectedSet = new Set(selectedKeys);
  else if (typeof selectedKeys === 'object') {
    selectedSet = new Set(Object.keys(selectedKeys).filter((k) => selectedKeys[k]));
  } else selectedSet = new Set(allKeys);
  const changeByKey = new Map(changeSet.items.map((i) => [i.key, i]));

  const merged = clone(bm);
  // 场景
  const sceneItem = changeByKey.get('scene');
  if (sceneItem && selectedSet.has('scene')) {
    if (sceneItem.changeType === 'removed') merged.scene = null;
    else merged.scene = clone(cm.scene || null);
  }

  // 人物 + 动作
  const bChars = new Map((bm.characters || []).map((c) => [String(c.id), c]));
  const cChars = new Map((cm.characters || []).map((c) => [String(c.id), c]));
  const outChars = [];
  for (const bChar of bm.characters || []) {
    const id = String(bChar.id);
    const cChar = cChars.get(id) || null;
    const charKey = `character:${id}`;
    const charItem = changeByKey.get(charKey);
    const selected = !!(charItem && selectedSet.has(charKey));
    if (charItem && selected && charItem.changeType === 'removed') continue;
    const attrs = (charItem && selected && cChar) ? clone(cChar) : clone(bChar);
    attrs.actions = rebuildActions(bChar, cChar, changeByKey, selectedSet);
    outChars.push(attrs);
  }
  for (const cChar of cm.characters || []) {
    const id = String(cChar.id);
    if (bChars.has(id)) continue;
    const charKey = `character:${id}`;
    const charItem = changeByKey.get(charKey);
    if (!charItem || !selectedSet.has(charKey)) continue;
    const attrs = clone(cChar);
    attrs.actions = rebuildActions(null, cChar, changeByKey, selectedSet);
    outChars.push(attrs);
  }
  merged.characters = outChars;

  merged.camera = rebuildKeyedArray(bm.camera, cm.camera, extractCameras, changeByKey, selectedSet);
  merged.subtitles = rebuildKeyedArray(bm.subtitles, cm.subtitles, extractSubtitles, changeByKey, selectedSet);
  merged.dependencies = rebuildKeyedArray(bm.dependencies, cm.dependencies, extractDependencies, changeByKey, selectedSet);
  merged.effects = rebuildKeyedArray(bm.effects, cm.effects, extractEffects, changeByKey, selectedSet);

  let text;
  try {
    text = macroToLanguage(merged);
  } catch (error) {
    return { ok: false, error: `宏合并序列化失败：${error.message || error}` };
  }
  const validate = parseDoc(text);
  if (!validate.ok) return { ok: false, error: validate.error || 'merged-macro-invalid', text };
  const appliedKeys = changeSet.items.filter((i) => selectedSet.has(i.key)).map((i) => i.key);
  const revertedKeys = changeSet.items.filter((i) => !selectedSet.has(i.key)).map((i) => i.key);
  return {
    schema: MACRO_CHANGE_MERGE_SCHEMA,
    ok: true,
    text,
    macro: validate.macro,
    baselineFingerprint: changeSet.baselineFingerprint,
    currentFingerprint: changeSet.currentFingerprint,
    mergedFingerprint: macroFingerprint(text),
    changeSet,
    selectedKeys: [...selectedSet],
    appliedKeys,
    revertedKeys,
    warnings: Array.isArray(validate.macro?.warnings) ? validate.macro.warnings.slice() : [],
  };
}

export const __test = {
  extractActionEntities, extractCameras, extractSubtitles, extractDependencies, extractEffects,
  formatValue, summarizeEntity,
};