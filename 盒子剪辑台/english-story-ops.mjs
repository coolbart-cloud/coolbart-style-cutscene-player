/**
 * lang-en/english-story-ops.mjs — 英文本地算法的语言解析与散文渲染核
 *
 * 输出内部的规范分镜仍使用 macro-system 要求的五区块中文头（[场景]/[人物A]/[镜头]/[字幕]），
 * 区块内全部为规范英文 key 与宏参数；展示层再经 storyboard-bridge 渲染为英文分镜。
 */
import { parseMacroLanguage, parseSubtitleLine, serializeSubtitleLine } from '../../macro-system.js';
import { ACTIONS, getActionMeta, isActionType } from '../../node-registry.js';
import {
  findActionMatches, actionEnLabel, actionCnLabel,
  findSceneType, sceneEnLabel, findEnvInText,
  findShotMacroEn, findRigEn, findSupportEn, findViewEn,
  shotMacroToEnLabel, rigEnLabel,
} from './lexicon-en.mjs';
import { englishStoryboardToStructured, canonicalToEnglishStoryboard, ensureActionPathLine } from './storyboard-bridge.mjs';

const SCENE_EN_PROSE = {
  plains: 'an open grassland', castle: 'a stone castle courtyard', village: 'a quiet village street',
  forest: 'a sunlit forest clearing', desert: 'rolling desert dunes', mountain: 'a narrow mountain pass',
  arena: 'a packed fighting arena', ruins: 'the ruins of an ancient hall', palace: 'a grand palace hall',
  bridge: 'an old stone bridge', camp: 'a woodland campsite', tower: 'the top of a stone tower',
  dojo: 'a wooden training dojo', snowy_yard: 'a snow-covered courtyard', underground_bridge: 'an underground stone bridge',
  throne_room: 'a solemn throne room', temple: 'an ancient temple', interior: 'an interior room',
};
const TIME_EN_PROSE = { day: 'under clear daylight', night: 'under moonlight and stars', sunset: 'in warm sunset light', sunrise: 'in the pale light of dawn' };
const WEATHER_EN_PROSE = { clear: '', rain: ', with rain falling steadily', snow: ', with snow drifting down', fog: ', with thick fog hanging in the air' };

function splitStoryClauses(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?。！？])\s*|;\s*|\s+(?:and then|then|after that|meanwhile|while|before)\s+/i)
    .map(s => s.trim())
    .filter(Boolean);
}

/** 识别子句中的主语角色（返回规范轨 id A/B/C 或 null） */
function inferTrackForClause(clause, prevTrack = 'A') {
  const s = clause.toLowerCase();
  // 显式 A/B/C 标记或甲乙丙
  const mId = clause.match(/\b(?:character\s+)?([ABC])\b/);
  if (mId) return mId[1];
  if (/[甲乙]/.test(clause)) return clause.includes('乙') && !clause.includes('甲') ? 'B' : 'A';
  // 显式动作括号主语如 (B) 或 B: ...
  const lead = s.slice(0, 36);
  if (/\b(b|second man|other man|guard|villager|old man|elder|woman|she|her|another)\b/.test(lead)) {
    if (!/\b(a|hero|first man)\b/.test(lead.slice(0, 10))) return 'B';
  }
  return prevTrack;
}

export function englishStoryToStructured(input) {
  const src = String(input || '').trim();
  const sceneType = findSceneType(src) || 'plains';
  const env = findEnvInText(src);
  const sceneRow = [`type=${sceneType}`, `time=${env.time || 'day'}`, `weather=${env.weather || 'clear'}`].join(' ');

  // 角色初始位
  const charPos = { A: [-4, 15, 0], B: [4, 15, 0], C: [0, 15, -4] };
  const initPos = { A: [...charPos.A], B: [...charPos.B], C: [...charPos.C] };
  const charSkin = { A: 'hero', B: 'villager', C: 'guard' };
  const usedChars = new Set(['A', 'B']);
  if (/\bthree\b/i.test(src)) usedChars.add('C');

  const actsByChar = { A: [], B: [], C: [] };
  const subs = [];
  let clock = 0.2;
  let cursor = { A: 0.2, B: 0.2, C: 0.2 };
  const clauses = splitStoryClauses(src);
  const totalChars = src.replace(/\s+/g, '').length || 1;
  let consumed = 0;

  for (const clause of clauses) {
    const matches = findActionMatches(clause);
    // 中文动作词回退（英文勾选但用户输入中文故事时同样可跑）
    if (!matches.length) {
      for (const [k, m] of Object.entries(ACTIONS)) {
        for (const cn of (m.cn || [])) {
          if (clause.includes(cn)) { matches.push({ type: k, start: clause.indexOf(cn), end: clause.indexOf(cn) + cn.length, term: cn }); break; }
        }
      }
    }
    let track = inferTrackForClause(clause);
    usedChars.add(track);

    // 提取引号对白 → 字幕（保留原文台词，不翻译用户内容；若是中文内容则保留原句）
    for (const q of clause.matchAll(/["“]([^"”]{1,140})["”]/g)) {
      const t = +(cursor[track] + 0.1).toFixed(2);
      subs.push({ time: t, speaker: track, text: q[1], duration: Math.max(2, Math.min(6, +(q[1].split(/\s+/).length * 0.38).toFixed(1))) });
      clock = Math.max(clock, t + 2);
    }

    const winStart = Math.max(clock, cursor[track] || 0);
    let localT = winStart;
    const ordered = matches.slice().sort((a, b) => a.start - b.start);
    let lastUsedTrack = track;
    let trackAlternated = false;
    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      if (!isActionType(m.type)) continue;
      if (i > 0) {
        const prevSame = ordered.slice(0, i).some(prev => prev.type === m.type && Math.abs(m.start - prev.start) < 24);
        if (prevSame) continue;
      }
      // 同句第二个动作若句中另有角色指向（如 "B nods"），切换执行轨
      const sliceBefore = clause.slice(Math.max(0, m.start - 28), m.start);
      const nearChar = sliceBefore.match(/\b([ABC])\s*$/i) || sliceBefore.match(/\b(B|he|she|guard|villager)\s*$/i);
      let actor = lastUsedTrack;
      if (i > 0 && nearChar && /^(B|he|she|guard|villager)$/i.test(nearChar[1])) actor = 'B';
      else if (i > 0 && !trackAlternated && /\band\s+(?:then\s+)?$/i.test(sliceBefore)) {
        actor = lastUsedTrack === 'A' ? 'B' : 'A'; trackAlternated = true;
      }
      lastUsedTrack = actor;
      usedChars.add(actor);
      const startT = Math.max(localT, cursor[actor] || 0);
      const meta = getActionMeta(m.type) || {};
      const dur = Number.isFinite(meta.defaultDuration) ? Math.max(0.8, Number(meta.defaultDuration)) : 2.0;
      let line = `${fmt(startT)}: ${m.type} dur=${fmt(dur)} intensity=1.0`;
      const after = clause.slice(m.end, m.end + 24);
      const tgtMatch = after.match(/^\s*(?:\w+\s+){0,2}?(?:to|at|toward|towards)\s+(A|B|C)\b/i);
      const TARGET_OK = new Set(['wave', 'point', 'look_at', 'face', 'nod', 'attack', 'cast', 'throw_light']);
      if (!meta.needsPath && TARGET_OK.has(m.type) && tgtMatch) line += ` target=${tgtMatch[1].toUpperCase()}`;
      line = ensureActionPathLine(line, actor, charPos[actor]);
      // 更新坐标估计（供后续动作起点参考）
      const pm = line.match(/\bpath=[^;]+;([-0-9.,]+)/);
      if (pm) {
        const dst = pm[1].split(',').map(Number);
        if (dst.length >= 3) charPos[actor] = dst;
      }
      actsByChar[actor].push(line);
      cursor[actor] = +(startT + Math.max(1.0, dur * 0.75)).toFixed(2);
      localT = Math.max(localT, cursor[actor] - 0.2);
    }

    // 为该子句生成镜头行
    if (ordered.length || consumed === 0) {
      const shotM = findShotMacroEn(clause) || (ordered.some(x => ['talk', 'nod', 'wave'].includes(x.type)) ? 'medium' : 'medium_wide');
      const rigM = findRigEn(clause);
      const sup = findSupportEn(clause);
      const view = findViewEn(clause);
      const winDur = Math.max(2.4, +(cursor[track] - winStart + 1.0).toFixed(2));
      const camKv = [`shot=${shotM}`, `subject=${track}`, `support=${sup}`, `view=${view}`];
      if (rigM) camKv.push(`rig=${rigM}`);
      camKv.push(`dur=${fmt(winDur)}`);
      clock = +(winStart + winDur).toFixed(2);
      subs._lastCamLine = subs._lastCamLine || [];
      subs._lastCamLine.push(`${fmt(winStart)}: cut ${camKv.join(' ')}`);
    }
    consumed += clause.length;
  }

  // 防止同轨同刻重叠：按时间排序并做最小间隔推开
  for (const k of Object.keys(actsByChar)) {
    actsByChar[k].sort((a, b) => parseFloat(a) - parseFloat(b));
    let prevEnd = -1;
    actsByChar[k] = actsByChar[k].map(l => {
      let t = parseFloat(l);
      if (t < prevEnd - 0.01) {
        const shift = +(prevEnd - t).toFixed(2);
        l = l.replace(/^[\d.]+/, fmt(t + shift));
        t += shift;
      }
      const dm = l.match(/\bdur=([\d.]+)/);
      prevEnd = +(t + (dm ? parseFloat(dm[1]) : 2) * 0.85).toFixed(2);
      return l;
    });
  }

  // 收集镜头并确保时间非降
  const camLines = (subs._lastCamLine || []).slice().sort((a, b) => parseFloat(a) - parseFloat(b));
  if (!camLines.length) camLines.push('0.0: cut shot=wide subject=A support=locked_off view=level dur=4.0');

  const ids = [...usedChars].sort();
  const out = ['[场景]', sceneRow, ''];
  for (const id of ids) {
    out.push(`[人物${id}]`, `skin=${charSkin[id] || 'hero'} pos=${(initPos[id] || [0, 15, 0]).join(',')}`, ...actsByChar[id], '');
  }
  out.push('[镜头]', '0.0: fade_in dur=1.0', ...camLines);
  let maxT = 0;
  for (const l of [...camLines, ...Object.values(actsByChar).flat()]) {
    const tm = l.match(/^([\d.]+)/); if (!tm) continue;
    const dm = l.match(/\bdur=([\d.]+)/);
    maxT = Math.max(maxT, parseFloat(tm[1]) + (dm ? parseFloat(dm[1]) : 1));
  }
  out.push(`${fmt(maxT + 0.5)}: fade_out dur=1.2`);
  if (subs.length) out.push('', '[字幕]', ...subs.map(s => serializeSubtitleLine(s)));
  return out.join('\n');
}

function fmt(n) { return Number(Number(n).toFixed(2)).toString(); }

/** 从规范分镜 / 英文分镜 / 宏 提取按时间排序的事件，渲染自然英文故事散文 */
export function structuredToEnglishStory(text) {
  const struct = englishStoryboardToStructured(text, { allowFreeform: true });
  const macroObj = parseMacroLanguage(struct);
  const sceneType = macroObj.scene?.type || 'plains';
  const sceneRaw = struct.split(/^\[/m).find(s => s.startsWith('场景]')) || '';
  const timeM = sceneRaw.match(/\btime=([a-z_]+)/i)?.[1] || 'day';
  const weatherM = sceneRaw.match(/\bweather=([a-z_]+)/i)?.[1] || 'clear';

  const chars = (macroObj.characters || []).filter(c => c && c.id).map(c => ({ id: c.id, skin: c.skin || 'hero' }));
  const events = [];
  for (const c of (macroObj.characters || [])) {
    for (const a of (c.actions || [])) {
      if (!isActionType(a.type)) continue;
      const rest = actionLineRest(struct, a.time, c.id, a.type) || '';
      const tgt = rest.match(/\btarget=([A-Z]+)/)?.[1] || (/attack|punch|kick|slash|thrust|swing|parry|block|throw/i.test(a.type) ? (c.id === 'A' ? 'B' : 'A') : null);
      events.push({ time: Number(a.time) || 0, track: c.id, kind: 'action', type: a.type, target: tgt, dur: a.duration || a.dur || 2 });
    }
  }
  const shots = (macroObj.camera || []).filter(s => s && !['fade_in', 'fade_out'].includes(s.type)).sort((a, b) => a.time - b.time);
  const subs = [];
  for (const l of String(struct).split(/\r?\n/)) {
    // 字幕段行在 parseMacroLanguage 中已收进 macroObj.subtitles
  }
  for (const s of (macroObj.subtitles || [])) subs.push({ time: Number(s.time) || 0, speaker: s.speaker || '', text: s.text || '', dur: s.duration || 2 });

  events.sort((a, b) => a.time - b.time || (a.track < b.track ? -1 : 1));
  const paragraphs = [];
  const place = SCENE_EN_PROSE[sceneType] || sceneEnLabel(sceneType);
  const mood = (TIME_EN_PROSE[timeM] || 'in natural daylight') + (WEATHER_EN_PROSE[weatherM] || '');
  const castDesc = chars.map(c => `${c.id} (${c.skin})`).join(' and ') || 'A and B';
  const firstShot = shots[0];
  const openingCam = firstShot ? ` The camera opens on ${String(firstShot.shotType || 'a wide view').replace(/_/g, ' ')} framing ${firstShot.subject || firstShot.target || chars[0]?.id || 'the scene'}.` : '';
  let intro = `Set in ${place} ${mood}, the scene features ${castDesc}.${openingCam}`;
  paragraphs.push(intro);

  // 事件与台词合并为同一时间轴流，保证顺序正确且每句台词恰好出现一次
  const timeline = [
    ...events.map(e => ({ t: e.time, sortK: 0, ev: e })),
    ...subs.map(s => ({ t: s.time, sortK: 1, sub: s })),
  ].sort((a, b) => a.t - b.t || a.sortK - b.sortK);
  let paraBuf = [];
  let lastShotIdx = 0;
  for (let idx = 0; idx < timeline.length; idx++) {
    const item = timeline[idx];
    while (lastShotIdx < shots.length && shots[lastShotIdx].time <= item.t + 0.05) {
      const sh = shots[lastShotIdx++];
      if (!(sh === firstShot && sh.time === 0)) {
        const shotEn = sh.shotType ? shotMacroToEnLabel(sh.shotType) : 'the framing';
        const rigEn = sh.rig ? `, ${rigEnLabel(sh.rig)}` : '';
        paraBuf.push(`The camera cuts to a ${shotEn.toLowerCase()}${rigEn} on ${sh.subject || sh.target || 'the subjects'}.`);
      }
    }
    if (item.sub) {
      const s = item.sub;
      paraBuf.push(s.speaker ? `${s.speaker} says, "${s.text}".` : `A voice says, "${s.text}".`);
    } else {
      const ev = item.ev;
      const phrase = actionEnLabel(ev.type) + (ev.target ? ` toward ${ev.target}` : '');
      paraBuf.push(`${ev.track} ${phrase}.`);
    }
    if (paraBuf.length >= 4) { paragraphs.push(paraBuf.join(' ')); paraBuf = []; }
  }
  while (lastShotIdx < shots.length) {
    const sh = shots[lastShotIdx++];
    const shotEn = sh.shotType ? shotMacroToEnLabel(sh.shotType) : 'the framing';
    paraBuf.push(`The camera cuts to a ${shotEn.toLowerCase()} on ${sh.subject || sh.target || 'the subjects'}.`);
  }
  if (paraBuf.length) paragraphs.push(paraBuf.join(' '));
  if (!events.length && !subs.length) {
    paragraphs.push('The camera holds on the characters as the scene remains still for a moment before fading out.');
  } else {
    paragraphs.push('The camera lingers briefly, then fades out as the sequence ends.');
  }
  return paragraphs.filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function actionLineRest(struct, t, charId, type) {
  let inChar = false;
  for (const raw of struct.split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith('[')) { inChar = l === `[人物${charId}]`; continue; }
    if (inChar) {
      const m = l.match(/^([\d.]+):\s*(\S+)(.*)$/);
      if (m && Math.abs(parseFloat(m[1]) - t) < 1e-6 && m[2] === type) return m[3] || '';
    }
  }
  return '';
}

export { canonicalToEnglishStoryboard, actionCnLabel };
