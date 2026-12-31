/**
 * _dialogue-carrier.mjs — 本地宏产物的对白承载动作补齐 + 自然表演时长校准（WP15 同源契约）。
 *
 * 为什么需要这一层：
 *   API 成功路径在宏 IR 上跑 ensureSpeechActions + normalizeDialogueCarrierDurations；
 *   本地/降级路径（local storyboard_to_macro / story_to_macro）直接由规则引擎产出宏文本，
 *   既不补说话承载卡，也不把承载动作的整镜跨度压回自然表演时长，还会因为连贯性修复把
 *   动作起点挪离字幕起点（如 bow@5.3 vs 字幕@5.0）⇒ 播放器 W9 规划要么找不到承载卡，
 *   要么没有时长缺口，自动延长与 ripple 永远不会触发。
 *
 * 本模块不重写转换器，只在宏文本的「生成后、nid/group 注入前」边界做确定性收口：
 *   1. 每条字幕必须有同角色非移动动作卡承载；只有位移卡或承载起点空档时，在字幕起点补 talk。
 *   2. 承载动作只保留自然表演时长（talk 用基准 2s）；刚补的 talk 直接按自然时长封顶，
 *      对白缺口留给播放态 W9 自动延长 + ripple（与 API 路径完全同一契约）。
 *   3. 幂等：已有合格承载卡时不重复补卡、不重复缩短；重复调用文本逐字节不变。
 *
 * 纯函数，零 IO；只改 [人物X] 动作行与必要的补行，其余块逐字节保留。
 */
import { parseMacroLanguage } from '../../macro-system.js?v=202612292140';
import { resolveMacroSubtitleSpeakerIndex, MOVEMENT_ACTIONS } from '../macro-ir.js?v=202612292140';
import { actionNaturalCost } from '../../time-cost.js?v=202612292140';
import {
  TALK_NATURAL_SEGMENT,
  DIALOGUE_CARRIER_NEAR_START as NEAR_START,
  DIALOGUE_CARRIER_COVER_EPS as COVER_EPS,
  DIALOGUE_CARRIER_MIN_GAP as MIN_GAP,
} from '../../duration-contract.mjs?v=202612292140';

const DURATION_TOL = 1e-6;

const fmtNum = (n) => String(Math.round(Number(n) * 100) / 100);

function isoDuration(type) {
  const natural = actionNaturalCost(type);
  if (natural != null && Number.isFinite(natural) && natural > 0) return natural;
  return type === 'talk' ? TALK_NATURAL_SEGMENT : null;
}

function parseActionLine(line) {
  const m = String(line).match(/^(\d+(?:\.\d+)?)\s*:\s*(\w+)(.*)$/);
  if (!m) return null;
  const params = m[3] || '';
  const dm = params.match(/\bdur\s*=\s*([+]?\d*\.?\d+)/);
  return {
    kind: 'action',
    line,
    time: parseFloat(m[1]),
    type: m[2],
    params,
    duration: dm ? parseFloat(dm[1]) : null,
    isMovement: MOVEMENT_ACTIONS.has(m[2]),
  };
}

function setActionDuration(entry, seconds) {
  const val = fmtNum(seconds);
  if (/\bdur\s*=\s*[+]?\d*\.?\d+/.test(entry.line)) {
    entry.line = entry.line.replace(/\bdur\s*=\s*[+]?\d*\.?\d+/, `dur=${val}`);
  } else {
    entry.line = `${entry.line.replace(/\s+$/, '')} dur=${val}`;
  }
  entry.duration = Number(val);
}

/**
 * @param {string} macroText 本地规则引擎产出的宏文本（尚未标注 nid / 注入 group）
 * @returns {{text:string, added:number, adjusted:number, notes:string[]}}
 */
export function normalizeLocalDialogueCarriers(macroText) {
  const src = String(macroText || '');
  const empty = { text: src, added: 0, adjusted: 0, notes: [] };
  if (!src.trim()) return empty;

  let ast;
  try {
    ast = parseMacroLanguage(src);
  } catch {
    return empty;
  }
  if (!ast || !Array.isArray(ast.subtitles) || !ast.subtitles.length) return empty;

  const lines = src.split('\n');
  const blocks = new Map(); // charId -> { items:[{kind,line,...}], actions getter }
  let current = null;

  const isHeading = (line) => /^\[[^\]]+\]\s*$/.test(line.trim());
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (isHeading(rawLine)) {
      const cm = trimmed.match(/^\[(?:人物|角色)\s*([A-Za-z0-9_-]+)\]$/);
      if (cm) {
        current = { id: cm[1], items: [] };
        blocks.set(current.id, current);
      } else {
        current = null;
      }
      continue;
    }
    if (!current) continue;
    const parsed = parseActionLine(trimmed);
    current.items.push(parsed || { kind: 'other', line: rawLine });
  }
  if (!blocks.size) return empty;

  const actionsOf = (block) => block.items.filter((it) => it.kind === 'action');
  const isCarrier = (a) => a && !a.isMovement;
  const coverEnd = (a) => a.time + (Number.isFinite(a.duration) && a.duration > 0 ? a.duration : (isoDuration(a.type) ?? 1));

  const notes = [];
  let added = 0;
  let adjusted = 0;

  const subs = [...ast.subtitles].sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
  for (const sub of subs) {
    const cueStart = Number(sub.time);
    if (!Number.isFinite(cueStart)) continue;
    const idx = resolveMacroSubtitleSpeakerIndex(ast, sub.speaker);
    if (idx < 0) continue;
    const charId = ast.characters?.[idx]?.id;
    const block = charId != null ? blocks.get(String(charId)) : null;
    if (!block) continue;

    const acts = actionsOf(block);
    // 1. 找当前字幕起点的非移动承载卡（最新起点优先；同刻 talk 优先，与 W9 自动绑定口径一致）。
    const carriers = acts.filter((a) => isCarrier(a)
      && a.time <= cueStart + COVER_EPS
      && coverEnd(a) > cueStart + COVER_EPS)
      .sort((a, b) => {
        if (Math.abs(b.time - a.time) > 1e-6) return b.time - a.time;
        if (a.type === 'talk' && b.type !== 'talk') return -1;
        if (b.type === 'talk' && a.type !== 'talk') return 1;
        return 0;
      });

    let carrier = carriers[0] || null;

    // 2. 没有非移动承载卡（包括只有位移卡、或承载动作起点在后面）：在字幕起点补 talk。
    if (!carrier) {
      const nextStart = acts.reduce((nearest, a) => {
        if (a.time <= cueStart + COVER_EPS) return nearest;
        return nearest === null ? a.time : Math.min(nearest, a.time);
      }, null);
      if (nextStart !== null && nextStart - cueStart < MIN_GAP) {
        // WP28：cue 首动作距字幕起点 <0.25s 但 >=0.1s 时，用恰好填满空隙的短 talk 桥接（避免整句被判无承载动作）
        const bridgeDur = Number((nextStart - cueStart - 0.01).toFixed(2));
        if (bridgeDur >= 0.1) {
          const talk = { kind: 'action', line: `${fmtNum(cueStart)}: talk dur=${fmtNum(bridgeDur)} intensity=1.0`, time: cueStart, type: 'talk', params: ` dur=${fmtNum(bridgeDur)} intensity=1.0`, duration: bridgeDur, isMovement: false };
          let insertAt = block.items.findIndex((it) => it.kind === 'action' && it.time > cueStart + COVER_EPS);
          if (insertAt < 0) insertAt = block.items.length;
          block.items.splice(insertAt, 0, talk);
          added += 1;
          notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）下一动作过近，补桥接 talk dur=${fmtNum(bridgeDur)}`);
          continue;
        }
        notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）下一动作过近，未补 talk`);
        continue;
      }
      const speechDur = Number(sub.duration) > 0 ? Number(sub.duration) : null;
      const gapCap = nextStart !== null ? nextStart - cueStart : Infinity;
      const dur = Math.min(speechDur ?? TALK_NATURAL_SEGMENT, TALK_NATURAL_SEGMENT, gapCap);
      if (!(dur >= MIN_GAP)) continue;
      const talk = {
        kind: 'action',
        line: `${fmtNum(cueStart)}: talk dur=${fmtNum(dur)} intensity=1.0`,
        time: cueStart,
        type: 'talk',
        params: ` dur=${fmtNum(dur)} intensity=1.0`,
        duration: Number(fmtNum(dur)),
        isMovement: false,
      };
      // 插在第一条时间晚于字幕起点的动作之前；没有则追加到角色块末尾。
      let insertAt = block.items.findIndex((it) => it.kind === 'action' && it.time > cueStart + COVER_EPS);
      if (insertAt < 0) insertAt = block.items.length;
      block.items.splice(insertAt, 0, talk);
      added += 1;
      notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）补承载动作 talk dur=${fmtNum(dur)}`);
      // 刚补的 talk 已是自然时长封顶，不再走下面的“过长回落”。
      continue;
    }

    // 3. 承载动作自然时长收口：过长或缺失时归到自然成本（移动、已更短的不动）。
    // WP20-1：自然时长只是一条“表演上限”，不能把承载动作缩到不再覆盖字幕起点。
    // 典型病灶：nod 6.8 dur=1.5 覆盖 7.9 字幕，按自然成本压到 1.0 后止于 7.8，
    // 出口后处理 lint 随即报 subtitle-turn-uncarried。压缩前必须校验起点覆盖不变量。
    const natural = isoDuration(carrier.type);
    if (natural == null) continue;
    const requiredCover = Math.max(0, cueStart - carrier.time);
    const naturalStillCovers = natural >= requiredCover - COVER_EPS;
    if (!Number.isFinite(carrier.duration)) {
      if (Math.abs(carrier.time - cueStart) <= 0.3) {
        if (naturalStillCovers) {
          setActionDuration(carrier, natural);
          adjusted += 1;
          notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）承载动作 ${carrier.type} 缺 dur，补自然时长 ${fmtNum(natural)}`);
        } else {
          notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）承载动作 ${carrier.type} 自然时长 ${fmtNum(natural)} 不覆盖字幕起点，保留原状`);
        }
      }
      continue;
    }
    if (carrier.duration > natural + DURATION_TOL) {
      if (!naturalStillCovers) {
        notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）承载动作 ${carrier.type} 自然时长 ${fmtNum(natural)} 不覆盖字幕起点，保留 dur=${fmtNum(carrier.duration)}`);
        continue;
      }
      const prev = carrier.duration;
      setActionDuration(carrier, natural);
      adjusted += 1;
      notes.push(`字幕@${fmtNum(cueStart)}（${sub.speaker}）承载动作 ${carrier.type} dur ${fmtNum(prev)}→${fmtNum(natural)}`);
    }
  }

  if (!added && !adjusted) return empty;
  return { text: rebuildByBlocks(lines, blocks), added, adjusted, notes };
}

/**
 * 分段重建：把每个 [人物X] 块的正文替换为 blocks.get(id).items 的行序列；
 * 其它块/空行/注释逐行原样保留。
 */
function rebuildByBlocks(lines, blocks) {
  const out = [];
  let skippingCharId = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^\[[^\]]+\]\s*$/.test(trimmed)) {
      const cm = trimmed.match(/^\[(?:人物|角色)\s*([A-Za-z0-9_-]+)\]$/);
      if (cm && blocks.has(cm[1])) {
        out.push(line);
        for (const item of blocks.get(cm[1]).items) out.push(item.line);
        skippingCharId = cm[1];
        continue;
      }
      skippingCharId = null;
      out.push(line);
      continue;
    }
    if (skippingCharId) continue; // 已由 items 序列输出
    out.push(line);
  }
  return out.join('\n');
}