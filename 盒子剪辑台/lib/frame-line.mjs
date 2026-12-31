/**
 * frame-line.mjs — 从剧本项抽帧位行（契约 14 §4.5.1，格式 17 §4.4）
 * ==========================================================
 * 本模块是三个消费者的唯一实现：
 *   1. 服务端 lib/shot-store.mjs（saveShot 内生成 .txt 与 iTXt.Description）
 *   2. js/converters/local/storyboard_to_script.js（造标注，marksFor）
 *   3. 判据与单测（可离线跑）
 *
 * 定位有两条通道，先精确后名字。精确通道按 nodeId，名字通道按三元组。
 *
 * 为什么需要精确通道（第 30 轮 N-32）。名字通道的三个分量（角色位、动作名、kind+序号）
 * 都是名字，都不唯一。同一角色在同一镜头对同一动作做两次时，两行同名不同文本，
 * 名字通道只能返空。nodeId 是时间轴节点的稳定标识，一个 node 对应一个动作，
 * 对应剧本里的一行。按 nodeId 找行必然唯一。
 *
 * 精确通道失配时不回退名字通道。nodeId 有值却找不到行，只可能是节点已删或
 * 宏文本与截图不同源。此时回退按名字找，会把这张截图挂到同名的另一个动作上，
 * 把「抽不到」换成「抽错」，危害更大。
 *
 * 为什么不猜名字通道的候选。多个候选同时命中时返回空串。抽不到比抽错安全：
 * 抽不到时用户看到空文件加状态提示，抽错时用户看到别人的文字挂在自己的截图上。
 *
 * 零依赖。不 import 转换核，避免 Node 侧拉起浏览器模块。
 */

/** kind 的封闭取值。与契约 14 §4.2 一致。 */
export const KINDS = ['首帧', '中段', '尾帧'];

/** kind 到符号的映射。U-08 裁决取符号形。 */
export const SYMBOLS = { 首帧: '▲', 中段: '●', 尾帧: '■' };

/**
 * 抽行结果的封闭取值（14 §4.3 的 autoReverse）。
 *
 * 一个空文件曾同时表示四种原因。四种原因的下游处置不同：缺宏要去补宏，
 * 宏有语法错要去改宏，节点被删要去核对时间轴，名字对不上要去核对动作名。
 * 值分开，读方不必猜。第 30 轮 N-34 裁决。
 */
export const REVERSE_STATUS = Object.freeze({
  OK: 'ok',
  MANUAL: 'manual',
  NO_MACRO: 'no-macro',
  MACRO_INVALID: 'macro-invalid',
  SCRIPT_FAIL: 'script-fail',
  NO_LINE: 'no-line',
  NODE_GONE: 'node-gone',
  ERROR: 'error',
});

/** 帧位标注的正则：符号后跟三位序号。一行内可出现多次（同 kind 多张截图）。 */
const MARK_RE = /[▲●■]\d{3}/g;

/** 把序号规范成三位。 */
function pad3(v) {
  return String(v).padStart(3, '0');
}

/**
 * 角色位归一。登记表与查询都走这里，两边必须用同一个函数。
 *
 * 为什么不区分大小写。角色位来自 sidecar.characterId，来源有三处：URL 参数、
 * 时间轴节点、模型库。三处的大小写写法不统一。实测同一角色曾落进 `A` 与 `a`
 * 两个桶，抽行时按 `A` 查不到 `a` 的截图。身份比较必须先归一。
 */
function normScope(v) {
  return String(v == null ? '' : v).trim().toUpperCase();
}

/** 序号列表归一：去重、升序、全部整数。非法值丢弃。 */
function normSeqList(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) continue;
    if (!out.includes(n)) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out;
}

/**
 * 登记表的形状：{ [角色位]: { [动作名]: { [kind]: [序号...] } } }。
 *
 * 角色位取 sidecar.characterId，经 normScope 归一，缺省为空串 ''（无角色的桶）。
 * kind 层是数组，不是单值：同一角色对同一动作在同一帧位重截多次时，
 * 每个序号都要留着，否则先前那张的标注无从生成（第 30 轮 R4）。
 *
 * 为什么登记表必须分角色。同一部剧本里两个角色都做「点头」时，只按动作名记一份，
 * 会让两个角色的人物行盖上同一个标注。没有截图的角色因此凭空显示「有第 2 张」，
 * 而抽行时两行同标注、无法分辨，只能返空。分角色后每个角色只看得见自己的截图。
 *
 * @param {Array<object>} entries 元素需有 actionName / actionType / kind / seq / characterId
 * @returns {object} 登记表
 */
export function buildSeqMap(entries) {
  const map = Object.create(null);
  map[''] = Object.create(null);
  const put = (scope, name, kind, seq) => {
    if (!map[scope]) map[scope] = Object.create(null);
    if (!map[scope][name]) map[scope][name] = Object.create(null);
    if (!map[scope][name][kind]) map[scope][name][kind] = [];
    const arr = map[scope][name][kind];
    const n = Number(seq);
    if (!Number.isInteger(n) || n <= 0) return;
    if (!arr.includes(n)) arr.push(n);
  };
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || !e.kind) continue;
    if (e.seq == null) continue;
    // 【第42轮·复盘修正】用户导入的前后帧图（subjectKind='imported'）不进登记表。
    //   它们与截图共用 allocateSeq(actionName, kind) 的编号空间（lib/shot-store.mjs），
    //   于是同一目录里「截图_001 / 导入_002 / 截图_003」交错编号。不过滤的话，
    //   帧行会把导入图当成一张截图：`▲001▲003` 变成 `▲001▲002▲003`，
    //   而 `▲002` 指向一张用户磁盘上来的图。实测见 _方块世界-过程归集/第42轮-复盘审计/probe-seqmap-imported2.mjs。
    //   缺字段按 'action' 处理：历史条目没有 subjectKind，与 js/shot-frames.js 的 isImported 同口径。
    if (String(e.subjectKind || 'action') === 'imported') continue;
    const scope = normScope(e.characterId);
    for (const raw of [e.actionType, e.actionName]) {
      const name = String(raw == null ? '' : raw).trim();
      if (name) put(scope, name, e.kind, e.seq);
    }
  }
  for (const scope of Object.keys(map)) {
    for (const name of Object.keys(map[scope])) {
      for (const kind of Object.keys(map[scope][name])) {
        map[scope][name][kind] = normSeqList(map[scope][name][kind]);
      }
    }
  }
  return map;
}

/** 两个序号列表是否等价。用于「各桶说的不一样就不写号」的判定。 */
function sameSeqList(a, b) {
  const x = normSeqList(a);
  const y = normSeqList(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/**
 * 取某个角色能看见的动作登记表。
 *
 * 三种情形，三种取法：
 *   已知角色且有捕获 → 该角色的桶加无角色的桶，同名动作取角色桶（更具体的一方胜）
 *   已知角色但无捕获 → 只有无角色的桶。看不见别人的截图
 *   未知角色（角色位为空）→ 合成全部桶。同一动作各桶给的序号不一致时不写序号
 *
 * 第三种为什么不一律返空：desc 回退行没有角色位（分镜没走宏解析时没有 actor 信息）。
 * 一律返空等于让这类行的标注永远消失。但也不能随手取一个桶的号 —— 那是猜。
 * 判据与抽行同一条：各桶说的不一样就不写，由 marksFor 落裸符号。
 *
 * @param {object|null} map buildSeqMap 的产物
 * @param {string} actorId  角色位
 * @returns {object|null} 形如 { 动作名: { kind: 序号数组 } }，值为 null 表示「各桶不一致」
 */
export function scopedFor(map, actorId) {
  if (!map || typeof map !== 'object') return null;
  const key = normScope(actorId);
  const glob = map[''] || null;

  if (key) {
    const own = map[key] || null;
    if (!own) return glob;
    if (!glob) return own;
    const out = Object.create(null);
    for (const k of Object.keys(glob)) out[k] = glob[k];
    for (const k of Object.keys(own)) out[k] = own[k];
    return out;
  }

  const out = Object.create(null);
  for (const scope of Object.keys(map)) {
    for (const name of Object.keys(map[scope] || {})) {
      const cur = map[scope][name] || {};
      if (!out[name]) out[name] = Object.create(null);
      for (const kind of Object.keys(cur)) {
        const a = out[name][kind];
        const b = cur[kind];
        if (a === undefined) out[name][kind] = b;
        else if (a === null || !sameSeqList(a, b)) out[name][kind] = null;
      }
    }
  }
  return out;
}

/**
 * 判断一行里是否含某个标识。
 *
 * 拉丁字母与数字组成的标识按边界匹配，避免 `walk` 命中 `sidewalk`。
 * 含中文的标识用直接包含。中文没有词边界，包含是唯一可行的判定。
 */
function hasToken(line, token) {
  const t = String(token == null ? '' : token).trim();
  if (!t) return false;
  if (/^[A-Za-z0-9_-]+$/.test(t)) {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9_-])${esc}($|[^A-Za-z0-9_-])`).test(line);
  }
  return line.includes(t);
}

/** 取出一行的全部帧位标注，形如 ['▲001','▲002','●','■002']。 */
export function marksOfLine(line) {
  const found = String(line || '').match(MARK_RE) || [];
  return found.slice();
}

/**
 * 把一个 kind 的序号数组渲染成标注片段。序号数组为空返回裸符号。
 * 多个序号连写，符号重复，形如 ▲001▲002。连写而不是用分隔符，
 * 是为了让 MARK_RE（符号加三位数字）能原样解析，不引入第二种记号。
 */
export function marksString(kind, seqs) {
  const sym = SYMBOLS[kind] || '';
  if (!sym) return '';
  const list = normSeqList(seqs);
  if (!list.length) return sym;
  return list.map((n) => sym + pad3(n)).join('');
}

/**
 * 抽该动作的帧位行，并给出状态。
 *
 * 两条通道：
 *   精确通道（给了 nodeId 且给了 rows）→ 只按 nodeId 找。找不到记 node-gone，不回退。
 *   名字通道（没给 nodeId）→ 按三元组找。多候选时同一判定：文本一致则取，有差异返空。
 *
 * @param {string} scriptText 剧本项全文
 * @param {object} opts
 * @param {string} [opts.nodeId]     时间轴节点 id（精确通道）
 * @param {object} [opts.rows]       nodeId 到行文本的对照（精确通道）
 * @param {string} [opts.actionType] 动作类型（node.type，与宏文本的动作名同源）
 * @param {string} [opts.actionKey]  动作键（清洗后的 node.label，中文显示名）
 * @param {string} [opts.kind]       本次截图的 kind
 * @param {number|string} [opts.seq] 本次截图的序号
 * @returns {{line:string, status:string}} status 取 REVERSE_STATUS 的值
 */
export function resolveFrameLine(scriptText, opts = {}) {
  const { nodeId, rows, actionType, actionKey, kind, seq } = opts;

  // ── 精确通道 ──
  if (nodeId && rows && typeof rows === 'object') {
    const key = String(nodeId).trim();
    if (!key) return { line: '', status: REVERSE_STATUS.NO_LINE };
    if (!(key in rows)) return { line: '', status: REVERSE_STATUS.NODE_GONE };
    const hit = rows[key];
    const list = Array.isArray(hit) ? hit : [hit];
    const uniq = new Set(list.map((s) => String(s || '').trim()).filter(Boolean));
    if (!uniq.size) return { line: '', status: REVERSE_STATUS.NO_LINE };
    // 一个 node 只生成一个人物行。出现多行说明剧本里有两个同 id 的节点，
    // 这是数据错，不是定位歧义。内容一致仍可取，否则返空。
    if (uniq.size === 1) return { line: [...uniq][0], status: REVERSE_STATUS.OK };
    return { line: '', status: REVERSE_STATUS.NO_LINE };
  }

  // ── 名字通道 ──
  const line = extractFrameLine(scriptText, { actionType, actionKey, kind, seq });
  return { line, status: line ? REVERSE_STATUS.OK : REVERSE_STATUS.NO_LINE };
}

/**
 * 从剧本项抽该动作的帧位行（名字通道）。返回字符串，空串表示未命中。
 * 需要区分「未命中」与「节点已消失」时用 resolveFrameLine。
 *
 * @param {string} scriptText 剧本项全文
 * @param {object} opts 见 resolveFrameLine 的 actionType / actionKey / kind / seq
 * @returns {string} 帧位行（含标注）。未唯一命中返空串。
 */
export function extractFrameLine(scriptText, opts = {}) {
  const lines = String(scriptText || '')
    .split('\n')
    .filter((l) => /[▲●■]/.test(l));
  if (!lines.length) return '';

  const { actionType, actionKey, kind, seq } = opts;
  const sym = kind && SYMBOLS[kind] ? SYMBOLS[kind] : '';
  const seqText = seq != null && String(seq).trim() !== '' ? pad3(seq) : '';

  // 条件一：该 kind 的标注。给了序号时要求本行含该序号。
  // 一行内同 kind 可有多张（▲001▲002），包含即算命中。
  let pool = lines;
  if (sym) {
    const token = seqText ? sym + seqText : sym;
    const byKind = lines.filter((l) => l.includes(token));
    // 给了 kind 却一行都不含该标注时，说明剧本项里没有这个 kind 的记录。
    // 此时不回退全表：回退会把别的 kind 的行当成本次的行。
    if (!byKind.length) return '';
    pool = byKind;
  }

  // 条件二：动作标识。类型优先（与宏同源），显示名兜底。
  const byType = actionType ? pool.filter((l) => hasToken(l, actionType)) : [];
  const byKey = actionKey ? pool.filter((l) => hasToken(l, actionKey)) : [];

  let cands = [];
  if (byType.length === 1) cands = byType;
  else if (byType.length > 1) cands = byKey.length === 1 ? byKey : byType;
  else if (byKey.length === 1) cands = byKey;
  else if (byKey.length > 1) cands = byKey;

  if (cands.length === 1) return cands[0].trim();

  // 两个标识都没有提供时，只在候选唯一时返回。这是为了兼容「只给了 kind 与序号」的调用。
  if (!actionType && !actionKey) {
    if (pool.length === 1) return pool[0].trim();
    return '';
  }

  // 多候选且无法再分。按序号再筛一次。
  if (seqText && sym) {
    const strict = cands.filter((l) => l.includes(sym + seqText));
    if (strict.length === 1) return strict[0].trim();
    // 仍有多个候选。同一角色的同名动作出现在多个镜头里时必然如此：
    // 各行的人物行文本逐字相同，只有上方的镜头号不同，而镜头号不在这一行里。
    // 此时内容唯一，返回它不构成猜测 —— 我们不知道它属于哪个镜头，也不需要知道。
    // 文本有任何差异（强度、目标、标注）就仍然返空。
    const texts = new Set(strict.map((l) => l.trim()));
    if (texts.size === 1 && strict.length) return strict[0].trim();
  }
  return '';
}

/**
 * 判定一行是否与给定的 kind 与序号自洽。供 W9 的警告色与判据使用。
 * @returns {boolean}
 */
export function lineMatchesMark(line, kind, seq) {
  if (!kind || !SYMBOLS[kind] || seq == null) return false;
  return String(line || '').includes(SYMBOLS[kind] + pad3(seq));
}

// ═══════════════════════════════════════════════════════════════════════════
// 台词抽取（工作项15：批量导出卡片PNG与颗粒度分流）
// ═══════════════════════════════════════════════════════════════════════════

/** 台词行正则：`台词：人物A 「你好」` */
const DIALOGUE_LINE_RE = /^台词[：:]\s*(.+?)\s*「(.+?)」\s*$/;

/** 镜头框正则：`镜头3 (1.5-3.0s) · 中景` */
const SHOT_HEADER_RE = /^镜头(\d+)\s*[（(]([\d.]+)-([\d.]+)s?[)）]/;

/**
 * 从剧本项全文抽取指定时间范围内的所有台词行。
 *
 * 用途：批量导出卡片PNG时，把该镜头时段内的台词也植入 iTXt.Description，
 * 与动作行分区存放。
 *
 * @param {string} scriptText 剧本项全文（storyboard_to_script 的输出）
 * @param {object} opts
 * @param {number} [opts.time] 目标时间点（秒）。找包含该时间的镜头框，抽框内所有台词。
 * @param {number} [opts.start] 镜头起始时间（秒）。与 end 配对用，精确范围。
 * @param {number} [opts.end] 镜头结束时间（秒）。
 * @returns {Array<{speaker:string, text:string, at:number}>} 台词数组，空数组表示无台词
 */
export function extractDialogueLines(scriptText, opts = {}) {
  const lines = String(scriptText || '').split('\n');

  // 先按镜头框分段：找到所有镜头框的起止行号
  const shotRanges = []; // { startLine, endLine, start, end }
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(SHOT_HEADER_RE);
    if (m) {
      if (cur) shotRanges.push(cur);
      cur = { startLine: i, endLine: lines.length, start: parseFloat(m[2]), end: parseFloat(m[3]) };
    }
  }
  if (cur) shotRanges.push(cur);

  // 确定目标时间范围
  let targetStart, targetEnd;
  if (opts.start != null && opts.end != null) {
    targetStart = Number(opts.start);
    targetEnd = Number(opts.end);
  } else if (opts.time != null) {
    const t = Number(opts.time);
    const hit = shotRanges.find((r) => t >= r.start && t <= r.end);
    if (!hit) return [];
    targetStart = hit.start;
    targetEnd = hit.end;
  } else {
    // 不给时间范围时，返回全部台词
    targetStart = -Infinity;
    targetEnd = Infinity;
  }

  // 在目标范围内找台词行
  const out = [];
  for (const r of shotRanges) {
    // 时间范围重叠才算
    if (r.end < targetStart || r.start > targetEnd) continue;
    // 抽该镜头框内的台词行
    for (let i = r.startLine; i < r.endLine && i < lines.length; i++) {
      const dm = lines[i].match(DIALOGUE_LINE_RE);
      if (dm) {
        out.push({
          speaker: dm[1].trim(),
          text: dm[2].trim(),
          at: r.start, // 台词所属镜头的起始时间
        });
      }
    }
  }
  return out;
}

/**
 * 把台词数组格式化成 iTXt.Description 里的分区文本。
 *
 * 格式：
 *   【动作】人物A 点头（持续1.0秒） ▲001 ●001 ■001
 *   【台词】人物A：「你好」
 *          人物B：「欢迎」
 *
 * @param {string} actionLine 动作行文本（resolveFrameLine 的输出）
 * @param {Array<{speaker:string, text:string}>} dialogueLines 台词数组
 * @returns {string} 分区格式化文本
 */
export function formatFrameDescription(actionLine, dialogueLines) {
  const parts = [];
  if (actionLine && String(actionLine).trim()) {
    parts.push('【动作】' + String(actionLine).trim());
  }
  if (dialogueLines && dialogueLines.length) {
    const dl = dialogueLines.map((d) => `【台词】${d.speaker}：「${d.text}」`).join('\n       ');
    parts.push(dl);
  }
  return parts.join('\n');
}
