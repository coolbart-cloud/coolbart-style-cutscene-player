/**
 * local/_cast-wardrobe.mjs — 第111轮 W5d：本地转换链的角色外观识别与衣橱写入适配层。
 *
 * 决策源优先级：
 *   1. 分镜结构化人物块中的 looks=/skin=/garment=/outfit=；
 *   2. 本地 1→2 写入的 `# cast-looks:` 头；
 *   3. 原始故事文本；
 *   4. 分镜全文确定性识别；
 *   5. 宏已有的 skin/garment/outfit 作为最后兜底。
 *
 * 本模块只做文本身份层后处理，不生成第三角色动作轨，也不改变镜头/时间线。
 */

import { detectCastLooks, serializeLooks, parseLooksLine } from '../../cast-looks.mjs?v=202612292140';
import { planCastWardrobe } from '../../wardrobe-planner.mjs?v=202612292140';
import { applyWardrobeToMacro } from '../../wardrobe-writer.mjs?v=202612292140';
import { indexSkins } from '../../skin-resolver.mjs?v=202612292140';
import { MC_SKIN_INDEX } from '../../mc-skin-catalog.generated.mjs?v=202612292140';

const CHAR_HEADER_RE = /^\s*\[\s*(?:人物|角色)\s*([A-Za-z0-9]+)\s*\]\s*$/;
const ANY_SECTION_RE = /^\s*\[[^\]]+\]\s*$/;
const ACTION_LINE_RE = /^\s*\d+(?:\.\d+)?\s*:/;
const TOKEN_RE = /(?:^|\s)(skin|garment|outfit|body)=([^\s#]+)/g;
const CAST_HEADER_RE = /^[ \t]*#[ \t]*cast-looks[ \t]*[:：][ \t]*(.+)$/m;

const DEFAULT_INDEX = indexSkins(MC_SKIN_INDEX);

function upperId(id) {
  return String(id || '').toUpperCase();
}

function findBlocks(lines) {
  const blocks = [];
  let current = null;
  lines.forEach((line, i) => {
    const h = line.match(CHAR_HEADER_RE);
    if (h) {
      if (current) current.end = i;
      current = { id: upperId(h[1]), start: i + 1, end: lines.length };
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

function firstIdentityLine(lines, block) {
  let firstProperty = -1;
  for (let i = block.start; i < block.end; i++) {
    const line = lines[i];
    if (ACTION_LINE_RE.test(line)) continue;
    if (/(^|\s)skin=/.test(line)) return i;
    if (firstProperty < 0 && /(^|\s)pos=/.test(line)) firstProperty = i;
  }
  return firstProperty;
}

function tokensFromLine(line) {
  const out = {};
  if (!line) return out;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(line)) !== null) {
    const key = m[1];
    let value = m[2];
    if (key === 'outfit') {
      const n = Number.parseInt(value, 10);
      if (Number.isInteger(n)) out.outfit = n;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function looksFromLine(line) {
  const m = String(line || '').match(/(?:^|\s)looks=(\S+)/);
  return m ? parseLooksLine(`looks=${m[1]}`) : null;
}

/** 提取宏中每个角色“首个身份行”的当前 token；重复段以首段为准。 */
export function extractMacroCastState(macroText) {
  const lines = String(macroText || '').split(/\r?\n/);
  const blocks = findBlocks(lines);
  const byId = new Map();
  for (const b of blocks) {
    if (byId.has(b.id)) continue;
    const lineIndex = firstIdentityLine(lines, b);
    byId.set(b.id, {
      charId: b.id,
      ...(lineIndex >= 0 ? tokensFromLine(lines[lineIndex]) : {}),
    });
  }
  return byId;
}

/** 提取结构化分镜 [人物X] 块中的显式 skin/garment/outfit/looks。 */
export function extractStoryboardCastHints(storyboardText) {
  const lines = String(storyboardText || '').split(/\r?\n/);
  const blocks = findBlocks(lines);
  const byId = new Map();
  for (const b of blocks) {
    if (byId.has(b.id)) continue;
    const hint = { charId: b.id, looks: null, skin: null, garment: null, outfit: null };
    for (let i = b.start; i < b.end; i++) {
      const line = lines[i];
      const looks = looksFromLine(line);
      if (looks && !hint.looks) hint.looks = looks;
      if (ACTION_LINE_RE.test(line)) continue;
      const tokens = tokensFromLine(line);
      if (!hint.skin && tokens.skin) hint.skin = tokens.skin;
      if (!hint.garment && tokens.garment) hint.garment = tokens.garment;
      if (hint.outfit === null && Number.isInteger(tokens.outfit)) hint.outfit = tokens.outfit;
    }
    byId.set(b.id, hint);
  }
  return byId;
}

/**
 * 解析本地 1→2 写入的 cast-looks 注释头。
 * 格式：`# cast-looks: A gender=f;age=adult;role=doctor | B ...`
 * 角色之间用 `|`，避免与 looks 内部的 `;` 冲突。
 */
export function parseCastLooksHeader(text) {
  const m = String(text || '').match(CAST_HEADER_RE);
  if (!m) return new Map();
  const byId = new Map();
  for (const segment of m[1].split('|')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const head = trimmed.match(/^([A-Za-z0-9]+)\s+(.+)$/);
    if (!head) continue;
    const id = upperId(head[1]);
    const looks = parseLooksLine(`looks=${head[2].trim()}`);
    if (looks) byId.set(id, { charId: id, looks });
  }
  return byId;
}

/** 把确定性识别结果写成分镜头注释；无角色信号时原样返回。 */
export function annotateLocalLooks(storyboardText, sourceText = storyboardText) {
  const original = String(storyboardText || '');
  const detected = detectCastLooks(String(sourceText || original));
  if (!detected.length) return original;

  const header = [
    '# cast-looks:',
    detected.slice(0, 3).map((p, i) => `${String.fromCharCode(65 + i)} ${serializeLooks(p)}`).join(' | '),
  ].join(' ');

  const withoutOld = original.replace(/^[ \t]*#[ \t]*cast-looks[ \t]*[:：].*(?:\r?\n|$)/m, '');
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  return `${header}${eol}${withoutOld.replace(/^\r?\n/, '')}`;
}

function mergeLooks(...parts) {
  const out = { gender: null, age: null, role: null, name: null };
  for (const p of parts) {
    if (!p) continue;
    for (const key of ['gender', 'age', 'role', 'name']) {
      if (!out[key] && p[key] && p[key] !== 'unknown') out[key] = p[key];
    }
  }
  return out;
}

/**
 * 为宏中实际存在的人物块生成衣橱决策。
 * @returns {{decisions:Array, macroIds:string[], detectedCount:number, warnings:string[]}}
 */
export function buildLocalWardrobeDecisions(macroText, source = {}, index = DEFAULT_INDEX) {
  const macroState = extractMacroCastState(macroText);
  const macroIds = [...macroState.keys()];
  const blockHints = extractStoryboardCastHints(source.storyboardText || '');
  const headerHints = parseCastLooksHeader(source.storyboardText || '');

  // 原始故事是身份信息最高优先级的自由文本源；只有 2→3 没有故事原文时才扫分镜，
  // 避免分镜后处理生成的镜头描述/职业近义词反向制造额外角色。
  const detectionText = String(source.storyText || '').trim()
    ? source.storyText
    : String(source.storyboardText || '');
  const detected = source.characters?.length
    ? source.characters
    : detectCastLooks(detectionText);

  const warnings = [];
  if (detected.length > macroIds.length) {
    warnings.push(
      `检测到 ${detected.length} 个角色，但本地动作宏只有 ${macroIds.length} 个人物轨；额外角色未自动生成动作块`,
    );
  }

  const decisions = macroIds.map((charId, i) => {
    const current = macroState.get(charId) || {};
    const block = blockHints.get(charId);
    const header = headerHints.get(charId);
    const detectedLook = detected[i] || null;
    const characterLook = source.characters?.find((c) => upperId(c.charId || c.ref || '') === charId)
      || (i < (source.characters?.length || 0) ? source.characters[i] : null);

    const looks = mergeLooks(
      characterLook?.looks || characterLook,
      block?.looks,
      header?.looks,
      detectedLook,
    );

    const rawSourceSkin = characterLook?.skin || block?.skin || null;
    const sourceGarment = characterLook?.garment || block?.garment || null;
    const sourceOutfit = Number.isInteger(characterLook?.outfitState)
      ? characterLook.outfitState
      : block?.outfit;

    // 本地规则引擎/IR 缺省都会先填 hero/guard；当已有更强的性别年龄职业标签时，
    // 这两个通用默认 id 不应挡住选皮。jules/vincent 等点名 id 不受影响。
    const DEFAULT_GENERATED_SKINS = new Set(['hero', 'guard']);
    const strongLooks = Boolean(looks.gender || looks.age || looks.role);
    const sourceSkinIsDefault = rawSourceSkin
      && DEFAULT_GENERATED_SKINS.has(rawSourceSkin);
    // hero/guard 是引擎/LLM 共用的通用占位 id；只要有强 looks 标签，就允许标签覆盖。
    // 点名 id（jules/vincent/生成职业 id）不在此集合，仍按显式皮肤保留。
    const sourceSkin = strongLooks && sourceSkinIsDefault ? null : rawSourceSkin;

    // 本地规则引擎在身份识别前固定生成 hero/guard；只有这两个默认 id 允许被新标签覆盖。
    // 其他已有 id（点名角色、结构化分镜显式皮肤、已成衣宏）按显式值保留，保证幂等。
    const preserveCurrentSkin = Boolean(current.skin) && (
      Boolean(sourceSkin)
      || !strongLooks
      || !DEFAULT_GENERATED_SKINS.has(current.skin)
    );
    const explicitSkin = sourceSkin || (preserveCurrentSkin ? current.skin : null);

    return {
      charId,
      ...looks,
      explicitSkin,
      // 非 MC 服装下 planner 用 legacySkin 保留原 token，避免把 MC id 写入其他服装域。
      legacySkin: current.skin || null,
      garment: sourceGarment || current.garment || null,
      outfitState: Number.isInteger(sourceOutfit)
        ? sourceOutfit
        : (Number.isInteger(current.outfit) ? current.outfit : null),
      // 宏里已显式指定男/女素体时作为人工选择保留；auto/缺省不传给 planner，
      // 由性别标签决定是否升级为 female（男/未知保持 auto=方头男步态）。
      body: (current.body === 'male' || current.body === 'female') ? current.body : null,
      name: looks.name || detectedLook?.name || null,
    };
  });

  const planned = planCastWardrobe(decisions, index, {
    forceMc: source.forceMc !== false,
    legacyIds: new Set(index.list.map((s) => s.id)),
  });

  for (const d of planned) {
    if (d.explicitMissing) {
      warnings.push(`[人物${d.charId}] 指定皮肤未在 MC 目录命中，已按标签/兜底重新选择`);
    }
  }

  return { decisions: planned, macroIds, detectedCount: detected.length, warnings };
}

/**
 * 本地衣橱统一出口。任何异常由调用方决定是否保留原宏；本函数自身不吞异常，
 * 以便判据明确覆盖失败回退。
 */
export function applyLocalWardrobe(macroText, source = {}, index = DEFAULT_INDEX) {
  const original = String(macroText || '');
  const { decisions, macroIds, detectedCount, warnings } = buildLocalWardrobeDecisions(original, source, index);
  const writeResult = applyWardrobeToMacro(original, decisions);

  for (const skipped of writeResult.skipped || []) {
    if (skipped.reason !== 'already-up-to-date') {
      warnings.push(`[人物${skipped.charId}] 衣橱写入跳过：${skipped.reason}`);
    }
  }

  return {
    output: writeResult.text,
    changed: writeResult.changed,
    skipped: writeResult.skipped,
    trace: decisions,
    macroIds,
    detectedCount,
    warnings: [...new Set(warnings)],
  };
}
