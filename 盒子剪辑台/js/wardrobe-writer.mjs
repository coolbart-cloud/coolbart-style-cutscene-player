/**
 * wardrobe-writer.mjs — 第111轮 W5b：把衣橱决策幂等写入宏文本的 [人物X] 身份行。
 *
 * 只改身份属性 token（skin/garment/outfit/body），不重建整行，
 * 以保留 pos/visible/path/facing/nid 等其他字段与注释。
 */

const CHAR_HEADER_RE = /^\s*\[\s*(?:人物|角色)\s*([A-Za-z0-9]+)\s*\]\s*$/;
const ANY_SECTION_RE = /^\s*\[[^\]]+\]\s*$/;
const ACTION_LINE_RE = /^\s*\d+(?:\.\d+)?\s*:/;

function eolOf(text) {
  return String(text).includes('\r\n') ? '\r\n' : '\n';
}

function setToken(line, key, value) {
  if (value === null || value === undefined || value === '') return { line, changed: false };
  const val = String(value);
  const tokenRe = new RegExp(`(^|\\s)${key}=[^\\s#]+`);
  if (tokenRe.test(line)) {
    const next = line.replace(tokenRe, `$1${key}=${val}`);
    return { line: next, changed: next !== line };
  }

  // skin 习惯位于 pos 前；其余新 token 追加到行尾，避免破坏位置向量。
  if (key === 'skin' && /(^|\s)pos=/.test(line)) {
    const next = line.replace(/(\s)pos=/, ` ${key}=${val}$1pos=`);
    return { line: next, changed: true };
  }
  const trimmed = line.replace(/\s+$/, '');
  return { line: `${trimmed} ${key}=${val}`, changed: true };
}

function findIdentityLine(lines, start, end) {
  let firstProperty = -1;
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (ACTION_LINE_RE.test(line)) continue;
    if (/(^|\s)skin=/.test(line)) return i;
    if (firstProperty < 0 && /(^|\s)pos=/.test(line)) firstProperty = i;
  }
  return firstProperty;
}

function findCharBlocks(lines) {
  const blocks = [];
  let current = null;
  lines.forEach((line, i) => {
    const h = line.match(CHAR_HEADER_RE);
    if (h) {
      if (current) current.end = i;
      current = { id: h[1].toUpperCase(), header: i, start: i + 1, end: lines.length };
      blocks.push(current);
      return;
    }
    if (current && ANY_SECTION_RE.test(line)) {
      current.end = i;
      current = null;
    }
  });
  return blocks;
}

function decisionCharId(decision, index) {
  const id = decision.charId || decision.ref;
  if (id) return String(id).toUpperCase();
  return String.fromCharCode(65 + index);
}

/**
 * @param {string} macroText 宏 DSL 文本
 * @param {Array<{charId?:string,ref?:string,skinId?:string|null,garment?:string|null,outfitState?:number|null}>} decisions
 * @returns {{text:string,changed:Array<{charId:string,fields:string[]}>,skipped:Array<{charId:string,reason:string}>}}
 */
export function applyWardrobeToMacro(macroText, decisions) {
  const eol = eolOf(macroText);
  const lines = String(macroText || '').split(/\r?\n/);
  const blocks = findCharBlocks(lines);
  // 与 macro-system “重复 [人物X] 首段身份为准、后续段仅并动作”的合并语义一致。
  const byId = new Map();
  for (const b of blocks) {
    if (!byId.has(b.id)) byId.set(b.id, b);
  }
  const changed = [];
  const skipped = [];
  const inserts = [];

  (Array.isArray(decisions) ? decisions : []).forEach((raw, order) => {
    const d = raw || {};
    const charId = decisionCharId(d, order);
    const block = byId.get(charId);
    if (!block) {
      skipped.push({ charId, reason: 'character-block-not-found' });
      return;
    }

    let lineIndex = findIdentityLine(lines, block.start, block.end);
    const fields = [];

    if (lineIndex < 0) {
      if (!d.skinId) {
        skipped.push({ charId, reason: 'no-identity-line-and-no-skin' });
        return;
      }
      inserts.push({
        at: block.start,
        charId,
        text: `skin=${d.skinId}${d.garment ? ` garment=${d.garment}` : ''}${Number.isInteger(d.outfitState) ? ` outfit=${d.outfitState}` : ''}${d.body ? ` body=${d.body}` : ''}`,
      });
      changed.push({ charId, fields: ['skin', ...(d.garment ? ['garment'] : []), ...(Number.isInteger(d.outfitState) ? ['outfit'] : []), ...(d.body ? ['body'] : [])] });
      return;
    }

    let line = lines[lineIndex];
    for (const [key, value] of [
      ['skin', d.skinId],
      ['garment', d.garment],
      ['outfit', d.outfitState],
      ['body', d.body],
    ]) {
      if (value === null || value === undefined || value === '') continue;
      const r = setToken(line, key, key === 'outfit' ? Number(value) : value);
      if (r.changed) {
        line = r.line;
        fields.push(key);
      }
    }
    if (fields.length) {
      lines[lineIndex] = line;
      changed.push({ charId, fields: [...new Set(fields)] });
    } else {
      skipped.push({ charId, reason: 'already-up-to-date' });
    }
  });

  // 倒序插入缺失身份行，避免索引位移。
  inserts.sort((a, b) => b.at - a.at).forEach((ins) => {
    lines.splice(ins.at, 0, ins.text);
  });

  return { text: lines.join(eol), changed, skipped };
}

/** planner 结果的语义化别名。 */
export function applyWardrobePlan(macroText, plan) {
  return applyWardrobeToMacro(macroText, plan);
}
