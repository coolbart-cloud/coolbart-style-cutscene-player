/**
 * lang-en/storyboard-bridge.mjs — 英文分镜 ⇄ 规范分镜/宏 双向无损对照桥（WO-1）
 *
 * 对外展示方言（英文分镜，写入窗口2）：
 *   Scene: open plains, day, clear sky :: type=plains time=day weather=clear
 *   Character A setup: hero, at (-4, 15, 0) :: skin=hero pos=-4,15,0
 *   Shot 1 (0.0-4.0s): Wide shot, eye level, locked-off, push in :: 0.0: cut shot=wide subject=A rig=dolly_in dur=4.0
 *   Action A (0.2s): waves :: 0.2: wave dur=2.0 intensity=1.0
 *   Transition (0.0s): fade in :: 0.0: fade_in dur=1.0
 *   Subtitle (1.0s, speaker=A): "Hello" :: 1.0: A "Hello" dur=2
 *
 * 设计要点：
 *   - `::` 左侧为纯自然英文说明；右侧为规范宏行，回正时直接装入 `[场景]/[人物X]/[镜头]/[字幕]`，
 *     因此回链零猜测、参数不丢、区块头仍是 macro-system 要求的固定中文语法头。
 *   - 用户若删去 `::` 右侧或手写纯英文 `Shot N (a-bs): ...` 行，回正走英文词表识别兜底。
 */
import { parseSubtitleLine, serializeSubtitleLine } from '../../macro-system.js';
import { shotKeyToMacro } from '../shot-key.js';
import { getActionMeta, isActionType, isRigMove } from '../../node-registry.js';
import {
  sceneEnLabel, isValidSceneType, findSceneType, findEnvInText,
  shotMacroToEnLabel, findShotMacroEn, findRigEn, rigEnLabel,
  findViewEn, findSupportEn, findLensEn, findRelationEn, lensEnLabel,
  findActionMatches, actionEnLabel,
} from './lexicon-en.mjs';

const VIEW_EN_LABEL = { level: 'eye level', high: 'high angle / looking down', low: 'low angle / looking up' };
const SUPPORT_EN_LABEL = { locked_off: 'locked-off / tripod', handheld: 'handheld', gimbal: 'gimbal stabilized' };

export function looksLikeEnglishStoryboard(text) {
  const s = String(text || '');
  if (s.includes('[场景]')) return false;
  return /^\s*(?:Shot\s+\d+\s*\(|Scene:|Character\s+[A-Z]\s+setup:|Action\s+[A-Z]\s*\()/im.test(s);
}

function fmtNum(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Number(v.toFixed(3)).toString() : '0';
}

function normCameraMacroLine(rawLine, fallbackTime = 0) {
  let s = String(rawLine || '').trim();
  if (!s) return '';
  const tm = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(.+)$/);
  if (tm) s = `${fmtNum(parseFloat(tm[1]))}: ${tm[2].trim()}`;
  else {
    // 范围行 `0.0-4.0: medium ...` 或纯参数行
    const rg = s.match(/^(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\s*:\s*(.+)$/);
    if (rg) {
      const a = parseFloat(rg[1]), b = parseFloat(rg[2]);
      let body = rg[3].split('|')[0].trim();
      if (!/^(cut|shot|move|orbit|follow|rig|group|converge|fade_in|fade_out)\b/.test(body)) body = `cut shot=${body}`;
      return `${fmtNum(a)}: ${/\bdur=/.test(body) ? body : `${body} dur=${fmtNum(Math.max(0.5, b - a))}`}`;
    }
    s = `${fmtNum(fallbackTime)}: ${s}`;
  }
  return s;
}

/** 从动作参数尾部确保 needsPath 动作带合法 path（默认按 speed/dur 向前或向右移动） */
export function ensureActionPathLine(actionLine, charId = 'A', posHint = null) {
  const m = String(actionLine).match(/^([\d.]+):\s*(\S+)(.*)$/);
  if (!m) return actionLine;
  const [, t, type, restRaw] = m;
  if (!isActionType(type)) return actionLine;
  const meta = getActionMeta(type);
  let rest = restRaw || '';
  if (!/\bdur=/.test(rest)) rest += ' dur=2.0';
  if (meta && meta.needsPath && !/\bpath=\S+/.test(rest)) {
    const baseX = posHint ? Number(posHint[0]) || 0 : 0;
    const baseY = posHint ? Number(posHint[1]) || 15 : 15;
    const baseZ = posHint ? Number(posHint[2]) || 0 : 0;
    const dx = charId === 'B' ? -2 : 2;
    rest += ` path=${baseX},${baseY},${baseZ};${baseX + dx},${baseY},${baseZ}`;
  }
  return `${fmtNum(parseFloat(t))}: ${type}${rest.trim() ? ' ' + rest.trim().replace(/^\s+/, '') : ''}`;
}

/** 由规范分镜或宏文本渲染英文分镜（无损携带 `::` 右侧宏行） */
export function canonicalToEnglishStoryboard(text) {
  const src = String(text || '');
  const sceneLines = [];
  const charAttrs = new Map();
  const charActs = new Map();
  const camLines = [];
  const subLines = [];
  const castLooks = src.match(/^\s*#\s*cast-looks:.*$/m)?.[0] || null;

  let sec = null;
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      const h = line.slice(1, -1).trim();
      if (h === '场景') sec = 'scene';
      else if (h === '镜头') sec = 'camera';
      else if (h.startsWith('人物')) {
        const id = h.replace(/^人物/, '') || 'A';
        sec = `char:${id}`;
        if (!charAttrs.has(id)) { charAttrs.set(id, []); charActs.set(id, []); }
      } else if (h === '字幕') sec = 'subtitle';
      else sec = null;
      continue;
    }
    if (sec === 'scene') sceneLines.push(line);
    else if (sec === 'camera' && /^[\d.]+\s*:/.test(line)) camLines.push(line);
    else if (sec && sec.startsWith('char:')) {
      const id = sec.slice(5);
      if (/^[\d.]+\s*:/.test(line)) charActs.get(id).push(line);
      else charAttrs.get(id).push(line);
    } else if (sec === 'subtitle') {
      const p = parseSubtitleLine(line);
      if (p) subLines.push(serializeSubtitleLine(p));
    }
  }

  const out = [];
  const sceneParams = sceneLines.join(' ') || 'type=plains';
  const st = sceneParams.match(/\btype=([a-z_0-9]+)/i)?.[1] || 'plains';
  const timeM = sceneParams.match(/\btime=([a-z_]+)/i)?.[1] || '';
  const weatherM = sceneParams.match(/\bweather=([a-z_]+)/i)?.[1] || '';
  const timeLabel = { day: 'daytime', night: 'nighttime', sunset: 'at sunset', sunrise: 'at dawn' }[timeM] || (timeM ? `time ${timeM}` : '');
  const weatherLabel = { clear: 'clear sky', rain: 'rainy weather', snow: 'snowfall', fog: 'foggy' }[weatherM] || (weatherM ? `weather ${weatherM}` : '');
  const sceneDesc = [sceneEnLabel(st), timeLabel, weatherLabel].filter(Boolean).join(', ');
  out.push(`Scene: ${sceneDesc} :: ${sceneParams}`);
  out.push('');

  const allCharIds = [...new Set([...charAttrs.keys(), ...charActs.keys()])].sort();
  const posByChar = {};
  for (const id of allCharIds) {
    const attrs = charAttrs.get(id) || [];
    const joined = attrs.join(' ');
    const skin = joined.match(/\bskin=([^\s,]+)/)?.[1] || 'hero';
    const pos = joined.match(/\bpos=([-0-9.,]+)/)?.[1] || '0,15,0';
    const coords = pos.split(',').map(Number);
    const normPos = coords.length >= 3 ? coords : [coords[0] || 0, 15, coords.length === 2 ? (coords[1] || 0) : 0];
    posByChar[id] = normPos;
    out.push(`Character ${id} setup: skin ${skin}, position ${normPos.join(', ')} :: ${joined || `skin=${skin} pos=${pos}`}`);
  }
  if (allCharIds.length) out.push('');

  // 计算镜头时间窗（忽略 fade_in/fade_out 作为 Shot 序号，但保留为 Transition 行）
  const sortedCam = camLines.slice().sort((a, b) => parseFloat(a) - parseFloat(b));
  let shotNo = 0;
  for (let i = 0; i < sortedCam.length; i++) {
    const line = normCameraMacroLine(sortedCam[i]);
    if (!line) continue;
    const m = line.match(/^([\d.]+):\s*(\S+)(.*)$/);
    if (!m) continue;
    const t = parseFloat(m[1]), type = m[2];
    const rest = m[3] || '';
    const nextCam = sortedCam[i + 1] ? normCameraMacroLine(sortedCam[i + 1]).match(/^([\d.]+):/) : null;
    const nextT = nextCam ? parseFloat(nextCam[1]) : t + 3.5;
    const durM = rest.match(/\bdur=([\d.]+)/);
    const dur = durM ? parseFloat(durM[1]) : Math.max(1.0, +(nextT - t).toFixed(2));
    const end = +(t + dur).toFixed(2);
    let fullLine = line;
    if (!durM && type !== 'fade_in' && type !== 'fade_out') fullLine = `${line} dur=${dur}`;
    if (type === 'fade_in' || type === 'fade_out') {
      out.push(`Transition (${fmtNum(t)}s): ${type === 'fade_in' ? 'fade in' : 'fade out'} :: ${fullLine}`);
      continue;
    }
    shotNo++;
    const shotM = rest.match(/\bshot=([a-z_]+)/i)?.[1] || (type === 'cut' || type === 'shot' ? 'wide' : '');
    const rigM = rest.match(/\brig=([a-z_]+)/i)?.[1] || '';
    const supM = rest.match(/\bsupport=([a-z_]+)/i)?.[1] || '';
    const viewM = rest.match(/\bview=([a-z_]+)/i)?.[1] || '';
    const subjM = rest.match(/\b(?:subject|target)=([A-Z]+)/)?.[1] || '';
    const camDesc = [
      shotM ? shotMacroToEnLabel(shotM) : `${type} camera`,
      viewM ? VIEW_EN_LABEL[viewM] : null,
      supM ? SUPPORT_EN_LABEL[supM] || supM : null,
      subjM ? `framing ${subjM}` : null,
      rigM ? `movement: ${rigEnLabel(rigM)}` : (type === 'follow' ? 'following the subject' : 'steady framing'),
    ].filter(Boolean).join(', ');
    out.push(`Shot ${shotNo} (${fmtNum(t)}-${fmtNum(end)}s): ${camDesc} :: ${fullLine}`);
  }
  out.push('');

  for (const id of allCharIds) {
    for (const aLine of (charActs.get(id) || [])) {
      const norm = ensureActionPathLine(aLine, id, posByChar[id]);
      const m = norm.match(/^([\d.]+):\s*(\S+)(.*)$/);
      if (!m) continue;
      const rest = m[3] || '';
      const tgt = rest.match(/\btarget=([A-Z]+)/)?.[1];
      const desc = actionEnLabel(m[2]) + (tgt ? ` toward ${tgt}` : '');
      out.push(`Action ${id} (${fmtNum(parseFloat(m[1]))}s): ${desc} :: ${norm}`);
    }
  }

  if (subLines.length) out.push('');
  for (const s of subLines) {
    const p = parseSubtitleLine(s);
    if (!p) continue;
    const spk = p.speaker ? `, speaker=${p.speaker}` : '';
    out.push(`Subtitle (${fmtNum(p.time)}s${spk}): ${JSON.stringify(p.text)} :: ${s}`);
  }
  return (castLooks ? `${castLooks}\n` : '') + out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 英文分镜 → 规范五区块结构化分镜（区块头为引擎要求的 [场景]/[人物X]/[镜头]/[字幕]） */
export function englishStoryboardToStructured(text, opts = {}) {
  const src = String(text || '').trim();
  if (!src) return '';
  // 已是中文规范五区块：原样直通，避免二次加工
  if (src.includes('[场景]') && src.includes('[镜头]')) return src;

  const sceneLines = [];
  const charAttrs = new Map();
  const charActs = new Map();
  const camLines = [];
  const subLines = [];
  let defaultPosIdx = 0;

  const ensureChar = (id) => {
    if (!charAttrs.has(id)) { charAttrs.set(id, []); charActs.set(id, []); }
  };
  const posHintFor = (id) => {
    const joined = (charAttrs.get(id) || []).join(' ');
    const posM = joined.match(/\bpos=([-0-9.,]+)/);
    if (posM) {
      const c = posM[1].split(',').map(Number);
      if (c.length >= 3) return c;
    }
    const base = id === 'A' ? -4 : id === 'B' ? 4 : 0;
    return [base, 15, 0];
  };

  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('::');
    const left = parts[0].trim();
    const right = parts.length > 1 ? parts.slice(1).join('::').trim() : '';

    let m;
    if ((m = left.match(/^Scene\s*:/i))) {
      const kv = (right || left).match(/\b(?:type|time|weather|fog|rate|duration|studio)=[^\s,]+/g) || [];
      const typeM = left.match(/\btype=([a-z_0-9]+)/i);
      let sceneType = typeM ? typeM[1] : (sceneLines.join(' ').match(/\btype=([a-z_0-9]+)/)?.[1] || findSceneType(left));
      if (!sceneType || !isValidSceneType(sceneType)) sceneType = sceneType || 'plains';
      const env = findEnvInText(left);
      const merged = [...kv];
      const has = (k) => merged.some(x => x.startsWith(k + '='));
      if (!has('type')) merged.unshift(`type=${sceneType}`);
      if (env.time && !has('time')) merged.push(`time=${env.time}`);
      if (env.weather && !has('weather')) merged.push(`weather=${env.weather}`);
      if (!has('time')) merged.push('time=day');
      if (!has('weather')) merged.push('weather=clear');
      sceneLines.length = 0;
      sceneLines.push(merged.join(' '));
    } else if ((m = left.match(/^Character\s+([A-Z])\s+setup\s*:/i))) {
      const id = m[1];
      ensureChar(id);
      const srcTxt = right || left;
      const tokens = srcTxt.match(/\b(?:skin|pos|looks|body|garment|outfit)=[^\s,]+/g) || [];
      const row = tokens.join(' ');
      if (row && !charAttrs.get(id).includes(row)) charAttrs.get(id).push(row);
    } else if ((m = left.match(/^Transition\s*\(([\d.]+)s\)\s*:\s*(.+)$/i))) {
      camLines.push(right ? normCameraMacroLine(right, parseFloat(m[1])) : `${fmtNum(parseFloat(m[1]))}: ${/fade out/i.test(m[2]) ? 'fade_out dur=1.5' : 'fade_in dur=1.0'}`);
    } else if ((m = left.match(/^Shot\s+(\d+)\s*\(([\d.]+)(?:\s*[-–]\s*([\d.]+))?s?\)\s*:\s*(.+)$/i))) {
      const startT = parseFloat(m[2]);
      const endT = m[3] ? parseFloat(m[3]) : startT + 3.5;
      const dur = Math.max(0.5, +(endT - startT).toFixed(2));
      if (right) {
        const norm = normCameraMacroLine(right, startT);
        camLines.push(/\bdur=/.test(norm) || /\b(fade_in|fade_out)\b/.test(norm) ? norm : `${norm} dur=${fmtNum(dur)}`);
      } else {
        const prose = m[4];
        const shotM = findShotMacroEn(prose) || 'wide';
        const rigM = findRigEn(prose);
        const sup = findSupportEn(prose);
        const view = findViewEn(prose);
        const lens = findLensEn(prose);
        const rel = findRelationEn(prose);
        const subj = (prose.match(/\b(?:subject|target)\s*=\s*([A-Z])\b/i)?.[1])
          || (/\bB\b/.test(prose) && !/\bA\b/.test(prose) ? 'B' : 'A');
        const typeMatch = prose.match(/\b(follow|orbit|move|converge|group)\b/i);
        const camType = typeMatch ? typeMatch[1].toLowerCase() : (rigM ? 'rig' : 'cut');
        const kv = [`shot=${shotM}`];
        if (camType === 'follow') kv.push(`target=${subj}`);
        else kv.push(`subject=${subj}`);
        if (rigM) kv.push(`rig=${rigM}`);
        kv.push(`support=${sup}`, `view=${view}`);
        if (lens) kv.push(`lens=${lens}`);
        if (rel) kv.push(`relation=${rel}`);
        kv.push(`dur=${fmtNum(dur)}`);
        camLines.push(`${fmtNum(startT)}: ${camType} ${kv.join(' ')}`);
      }
    } else if ((m = left.match(/^Action\s+([A-Z])\s*\(([\d.]+)s\)\s*:\s*(.+)$/i))) {
      const id = m[1], t = parseFloat(m[2]);
      ensureChar(id);
      const built = right ? normActionSimple(right, t) : null;
      if (built) {
        charActs.get(id).push(ensureActionPathLine(built, id, posHintFor(id)));
      } else {
        const hit = findActionMatches(m[3])[0];
        if (hit) {
          const rawA = `${fmtNum(t)}: ${hit.type} dur=2.0`;
          charActs.get(id).push(ensureActionPathLine(rawA, id, posHintFor(id)));
        }
      }
    } else if ((m = left.match(/^Subtitle\s*\(([\d.]+)s(?:,\s*speaker=([^)]+))?\)\s*:\s*(.+)$/i))) {
      const t = parseFloat(m[1]);
      const spk = (m[2] || '').trim();
      let txt = m[3].trim();
      const dm = right.match(/\bdur=([\d.]+)/);
      let textVal = txt;
      try { textVal = JSON.parse(txt); } catch (_) { textVal = txt.replace(/^"|"$/g, ''); }
      if (right) {
        const rp = parseSubtitleLine(right);
        if (rp) { subLines.push(serializeSubtitleLine({ ...rp, time: t, speaker: rp.speaker || spk })); continue; }
      }
      subLines.push(serializeSubtitleLine({ time: t, speaker: spk, text: String(textVal), duration: dm ? parseFloat(dm[1]) : 2 }));
    } else if (opts.allowFreeform !== false) {
      // 兼容手写自然英文分镜段落/自由镜头句（无固定前缀）
      const hit = findActionMatches(line);
      if (hit.length) {
        const id = /\b([ABC])\b/.exec(line)?.[1] || 'A';
        ensureChar(id);
        charActs.get(id).push(ensureActionPathLine(`0.0: ${hit[0].type} dur=2.0`, id, posHintFor(id)));
      }
    }
  }

  // 若镜头行为空但动作非空，为每个动作窗补一个默认中景，保证分镜可成片
  if (!camLines.some(l => /:\s*(cut|shot|rig|follow|move|orbit)\b/.test(l)) && charActs.size) {
    let earliest = Infinity, latest = 0;
    for (const arr of charActs.values()) {
      for (const l of arr) {
        const t = parseFloat(l);
        if (t < earliest) earliest = t;
        const dm = l.match(/\bdur=([\d.]+)/);
        latest = Math.max(latest, t + (dm ? parseFloat(dm[1]) : 2));
      }
    }
    if (Number.isFinite(earliest)) camLines.push(`${fmtNum(Math.max(0, earliest))}: cut shot=wide subject=A support=locked_off view=level dur=${fmtNum(Math.max(2, latest - earliest))}`);
  }

  const ids = [...charAttrs.keys()].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0));
  while (ids.length < 2) ids.push(String.fromCharCode(65 + ids.length));

  const out = ['[场景]', ...(sceneLines.length ? sceneLines : ['type=plains time=day weather=clear']), ''];
  for (const id of ids) {
    out.push(`[人物${id}]`, ...(charAttrs.get(id) || []), ...(charActs.get(id) || []), '');
  }
  out.push('[镜头]');
  if (!camLines.some(l => /fade_in/.test(l))) out.push('0.0: fade_in dur=1.0');
  out.push(...camLines);
  if (!camLines.some(l => /fade_out/.test(l))) {
    let maxT = 0;
    for (const l of [...camLines, ...[...charActs.values()].flat()]) {
      const tm = l.match(/^([\d.]+)/); if (tm) maxT = Math.max(maxT, parseFloat(tm[1]));
      const dm = l.match(/\bdur=([\d.]+)/); if (tm && dm) maxT = Math.max(maxT, parseFloat(tm[1]) + parseFloat(dm[1]));
    }
    out.push(`${fmtNum(maxT + 1)}: fade_out dur=1.5`);
  }
  if (subLines.length) out.push('', '[字幕]', ...subLines);
  return out.join('\n');
}

function normActionSimple(right, t) {
  const s = String(right || '').trim();
  const m = s.match(/^([\d.]+):\s*(\S+)(.*)$/);
  if (m) return `${fmtNum(t)}: ${m[2]}${m[3]}`;
  const tm = s.match(/^([\d.]+):\s*(.+)$/);
  if (tm) return s;
  return `${fmtNum(t)}: ${s}`;
}

/** API 1→2 归一化 IR → 英文分镜文本（直接基于 IR 字段构造，不走中文自由文本） */
export function renderEnglishStoryboardFromIR(ir, opts = {}) {
  const L = [];
  if (opts.castLooksLine) L.push(opts.castLooksLine);
  const sceneType = (ir?.scene?.type && isValidSceneType(ir.scene.type)) ? ir.scene.type : 'plains';
  const env = ir?.scene?.env || {};
  const envParts = [`type=${sceneType}`, `time=${env.time || (ir.scene?.time === 'night' ? 'night' : 'day')}`, `weather=${env.weather || 'clear'}`];
  if (typeof env.fog === 'number') envParts.push(`fog=${env.fog}`);
  const moodNote = ir?.scene?.mood ? ` (${String(ir.scene.mood).replace(/\s+/g, ' ').slice(0, 60)})` : '';
  L.push(`Scene: ${sceneEnLabel(sceneType)}${moodNote} :: ${envParts.join(' ')}`);
  L.push('');

  const chars = Array.isArray(ir?.characters) ? ir.characters : [];
  const totalChars = Math.max(2, chars.length);
  const posById = {};
  for (let i = 0; i < totalChars; i++) {
    const id = String.fromCharCode(65 + i);
    const c = chars[i];
    if (!c) {
      L.push(`Character ${id} setup: default placement :: `);
      posById[id] = [id === 'A' ? -4 : 4, 15, 0];
      continue;
    }
    const skin = c.skin || 'hero';
    const pos = Array.isArray(c.pos) && c.pos.length >= 3 ? c.pos.map(v => Number(v) || 0) : [id === 'A' ? -4 : 4, 15, 0];
    posById[id] = pos;
    const tokens = [`skin=${skin}`, `pos=${pos.join(',')}`];
    if (c.garment) tokens.push(`garment=${c.garment}`);
    if (c.outfit != null) tokens.push(`outfit=${c.outfit}`);
    L.push(`Character ${id} setup: skin ${skin} at (${pos.join(', ')}) :: ${tokens.join(' ')}`);
  }
  L.push('');

  const shots = (Array.isArray(ir?.shots) ? ir.shots : []).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
  shots.forEach((s, i) => {
    const t = Number(s.at) || 0;
    const next = shots[i + 1] ? Number(shots[i + 1].at) : t + (Number(s.dur) || 3.5);
    const dur = Number(s.dur) > 0 ? Number(s.dur) : Math.max(1, +(next - t).toFixed(2));
    if (s.cameraType === 'fade_in' || s.cameraType === 'fade_out') {
      L.push(`Transition (${fmtNum(t)}s): ${s.cameraType === 'fade_in' ? 'fade in' : 'fade out'} :: ${fmtNum(t)}: ${s.cameraType} dur=${fmtNum(dur)}`);
      return;
    }
    const macroShot = s.shotType ? (shotKeyToMacro(s.shotType) || String(s.shotType).toLowerCase()) : '';
    const camType = s.cameraType || 'cut';
    const kv = [];
    if (macroShot && (camType === 'cut' || camType === 'shot' || camType === 'rig')) kv.push(`shot=${macroShot}`);
    if (s.subject) kv.push(camType === 'follow' ? `target=${s.subject}` : `subject=${s.subject}`);
    if (s.rig && isRigMove(s.rig)) kv.push(`rig=${s.rig}`);
    if (s.support) kv.push(`support=${s.support}`);
    if (s.view) kv.push(`view=${s.view}`);
    if (s.lens) kv.push(`lens=${s.lens}`);
    if (s.relation) kv.push(`relation=${s.relation}`);
    if (s.distance != null) kv.push(`dist=${fmtNum(s.distance)}`);
    if (s.azimuth != null) kv.push(`az=${fmtNum(s.azimuth)}`);
    if (s.elevation != null) kv.push(`elev=${fmtNum(s.elevation)}`);
    if (s.anchor) kv.push(`anchor=${s.anchor}`);
    if (s.anchorEnd) kv.push(`anchor_end=${s.anchorEnd}`);
    if (Array.isArray(s.covers) && s.covers.length) kv.push(`covers=${s.covers.join(',')}`);
    kv.push(`dur=${fmtNum(dur)}`);
    const note = s.note ? String(s.note).replace(/\s+/g, ' ').slice(0, 90) : '';
    const desc = [
      macroShot ? shotMacroToEnLabel(macroShot) : `${camType} camera`,
      s.view ? VIEW_EN_LABEL[s.view] || s.view : null,
      s.rig ? `movement: ${rigEnLabel(s.rig)}` : null,
      note || null,
    ].filter(Boolean).join(', ');
    L.push(`Shot ${L.filter(x => x.startsWith('Shot ')).length + 1} (${fmtNum(t)}-${fmtNum(t + dur)}s): ${desc} :: ${fmtNum(t)}: ${camType} ${kv.join(' ')}`);
  });
  L.push('');

  const flatActs = Array.isArray(ir?.actions) ? ir.actions : [];
  const byId = new Map();
  for (let i = 0; i < totalChars; i++) byId.set(String.fromCharCode(65 + i), []);
  chars.forEach((c, ci) => {
    const id = String.fromCharCode(65 + ci);
    for (const a of (c.actions || [])) byId.get(id).push({ ...a, _charIndex: ci });
  });
  for (const a of flatActs) {
    const ci = a._charIndex != null ? a._charIndex : (a.charIndex != null ? a.charIndex : 0);
    const id = String.fromCharCode(65 + Math.max(0, ci));
    if (!byId.has(id)) byId.set(id, []);
    const arr = byId.get(id);
    if (!arr.some(x => x.at === a.at && x.actionType === a.actionType)) arr.push(a);
  }
  for (const [id, arr] of [...byId.entries()].sort()) {
    arr.sort((a, b) => (a.at || 0) - (b.at || 0));
    for (const a of arr) {
      const type = a.actionType;
      if (!type || !isActionType(type)) continue;
      const t = Number(a.at) || 0;
      const kv = [];
      if (a.dur != null) kv.push(`dur=${a.dur}`);
      if (a.target) kv.push(`target=${a.target}`);
      if (a.speed != null) kv.push(`speed=${a.speed}`);
      if (a.intensity != null) kv.push(`intensity=${a.intensity}`);
      if (a.path) kv.push(`path=${a.path.map(p => Array.isArray(p) ? p.join(',') : String(p)).join(';')}`);
      if (a.extras && typeof a.extras === 'object') {
        for (const [k, v] of Object.entries(a.extras)) if (v != null && typeof v !== 'object') kv.push(`${k}=${v}`);
      }
      const line = ensureActionPathLine(`${fmtNum(t)}: ${type}${kv.length ? ' ' + kv.join(' ') : ''}`, id, posById[id]);
      const desc = actionEnLabel(type) + (a.target ? ` toward ${a.target}` : '') + (a.note ? ` (${String(a.note).slice(0, 70)})` : '');
      L.push(`Action ${id} (${fmtNum(t)}s): ${desc} :: ${line}`);
    }
  }

  const subs = Array.isArray(ir?.subtitles) ? ir.subtitles : [];
  if (subs.length) L.push('');
  for (const s of subs) {
    const spk = typeof s.speaker === 'number' ? String.fromCharCode(65 + s.speaker) : String(s.speaker || '');
    const subObj = { time: Number(s.at) || 0, speaker: spk, text: String(s.text || ''), duration: Number(s.dur) > 0 ? Number(s.dur) : 2 };
    const line = serializeSubtitleLine(subObj);
    L.push(`Subtitle (${fmtNum(subObj.time)}s${spk ? `, speaker=${spk}` : ''}): ${JSON.stringify(subObj.text)} :: ${line}`);
  }
  return L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
