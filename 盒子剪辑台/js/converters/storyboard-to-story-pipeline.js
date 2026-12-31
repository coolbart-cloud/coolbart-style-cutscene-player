/**
 * storyboard-to-story-pipeline.js — 「分镜 → 故事」多节点管线（第218轮）
 * ============================================================
 * 对应按钮 2→1（分镜→故事）。这是四条逆向路径中的「叙述生成」终端。
 *
 * 存在理由：
 *   分镜脚本是**镜头化**的（景别/机位/运镜 + 时间码），要还原成**故事**必须做
 *   「去镜头化」的叙述合成。local 路径用正则剥离技术信息（第217轮修），质量受限；
 *   API 路径用 LLM 做真正的叙述生成——这是 LLM 不可替代的价值所在。
 *
 * 本模块 = 该结构的纯代码实现（零 IO、可单测，llmInvoke 注入依赖）：
 *   runStoryboardToStoryPipeline({ storyboard, llmInvoke, maxRepairRounds })
 *     → parse_storyboard   （确定性：parseMacroLanguage，跳过 `#` 注释）
 *     → extract_facts      （确定性：describeBlocks 时间线 + 紧凑事实）
 *     → gen_story          （LLM：散文体叙述，禁技术术语）
 *     → verify_story       （确定性：非空 / 长度 / 无残留技术碎片 / 覆盖角色）
 *     → repair_loop        （校验错误回注 LLM 定向修正）
 *
 * ★ 校验判据「无残留技术碎片」直指 local 路径的历史缺陷
 *   （`·俯视 | 挥手（A挥手） → 固定机位。`），确保 API 产物不复现该问题。
 *
 * ★ 第48轮·A08（机位身份）：折叠前把「这一镜是第几机位」接进事实层，否则汇流组的
 *   多个机位会退化成一堆独立事件。见下方 §A08 段：`/Fk` → lane → facts.shots/combos，
 *   不可得项（copyOf / action）记进 facts.gaps，不静默。无 `/Fk` 的普通分镜产物零改动。
 */

import {
  parseBlocks, describeBlocks, blockDataToStoryFacts, normalizeStoryboardDialect,
  isFreeformStoryboard, isStructuredStoryboard,
} from './reverse-parse.js?v=202612292140';
import { parseLlmJson } from './storyboard-ir-pipeline.js?v=202612292140';
// ★ 第48轮·A08：/Fk 组合镜行的景别反查复用**既有单一真值表**（不新建第二张映射）：
//   中文景别 → 大写词典 key（resolveShotKeyByChinese）→ 宏小写 key（SHOT_MACRO_SHOT）。
//   与 translation-agent.js 的 1→2 渲染侧同源（那里用 toMacroShotKey 走的是同两个表）。
import { SHOT_MACRO_SHOT, resolveShotKeyByChinese, storyboardToMacro } from '../translation-agent.js?v=202612292140';

/**
 * 技术碎片模式（分镜的镜头化表达，故事里不该出现）。
 * ★ 第92轮·06-U1：裸词拦截面从 6 词扩到 49 词（缺口探针实测：SHOT_VIEW_RE×CAMERA_MOVE_RE
 *   全枚举 55 词漏拦 49）。排除 8 个常用散文词防误报：插入/侧面/升降/上升/下降/跟随/环绕/推进
 *   （排除依据与守卫样本见判据 P-s21api-tech：纯散文 0 误报、排除词 0 命中）。
 *   原 ·连接形态（·远景/远景·）与「俯视|」、6 词运镜清单被裸词模式完全覆盖，合并去重
 *   （避免 verify_story 对同一碎片双报错）。
 * @type {Array<{re:RegExp, desc:string}>}
 */
export const TECH_PATTERNS = [
  { re: /[（(]\s*\d+(?:\.\d+)?\s*[-–—~]\s*\d+(?:\.\d+)?\s*s\s*[)）]/, desc: '括号内时间码' },
  { re: /→/, desc: '箭头（运镜/机位连接符）' },
  { re: /[|｜]/, desc: '竖线分隔符' },
  { re: /机位/, desc: '「机位」制作词' },
  { re: /(微仰|微俯|平视|俯视|仰视)/, desc: '机位视角术语（裸词）' },
  { re: /(大远景|极远景|远景|全景|中远景|中近景|中景|近景|大特写|极特写|特写|过肩镜头|过肩|仰角|俯角|鸟瞰|主观视点|微距)/, desc: '景别术语（裸词，含 ·连接形态）' },
  { re: /(固定机位|拉镜|推镜|推近|缓慢推进|缓推|慢推|快速跟拍|缓慢环绕|快速横移|弧线环绕|微摇|仰摇|俯摇|左移|右移|跟移|正反打|拉远|螺旋升|变焦推|变焦拉|甩摇|移焦)/, desc: '运镜术语（裸词）' },
];

// ════════════════════════════════════════════════════════════════════════════
// §A08 组合镜的「机位身份」（lane）
// ════════════════════════════════════════════════════════════════════════════
/**
 * 存在理由（第48轮·A08）：
 *   2→1 是**折叠**。分镜的镜头切分要压成叙述，折叠前若不知道「这一镜是第几机位」，
 *   一个汇流组（同一次拍摄的多个机位）就会退化成「有几个人做了几个动作 / 有几个镜头」。
 *   lane 是分镜文本**已经存在**的身份标签，本模块只是把它接进事实层，不新增语法。
 *
 * 数据来源（可复核，按符号名现查）：
 *   · 分镜侧：`镜头1/F1 (1.0-4.0s)：中景拍A（over=B）`
 *     —— translation-agent.js `macroToStoryboard` 的组D 展开分支产出
 *     （`镜头${shotNum}/F${lane.lane} ${win}：…`）。`/Fk` 的 k 即宏里的 `lane=`。
 *   · 宏侧：`1.0: cut subject=A over=B lane=1`
 *     —— macro-system.js `parseCameraLine` 解析 lane=（值域 1~4，越界不落字段）。
 *
 * ★ 三帧不是颗粒：`/F1 /F2 /F3` 不是三个事件、也不是三个颗粒、更不是首/中/尾帧。
 *   它们 = 同一汇流组的多个机位（四个机位就用 F1..F4，几个就用几个——不写死数量）。
 *   首帧/中段/尾帧是**同一张卡 × 一个 ts/te** 的 3 个取样点，属于抽帧层（另一个执行者），
 *   与 lane 不是同一维度：本模块的 lane 只回答「这是同一次拍摄的第几号机位」。
 */

/**
 * 组合镜行（`/Fk` 标签行）。窗口部分是 1→2 渲染出的实格式，
 * 但括注可能是全角（手写输入），故 ()（）都收；`/` 两侧允许空白。
 */
const LANE_ROW_RE = new RegExp(
  '^\\s*镜头\\s*(\\d+)\\s*/\\s*F\\s*(\\d+)\\s*'
  + '[（(]\\s*([0-9]+(?:\\.[0-9]+)?)\\s*[-~—–]\\s*([0-9]+(?:\\.[0-9]+)?)\\s*s?\\s*[)）]\\s*'
  + '[：:]\\s*(.*)$'
);

/** 行内是否**声称**自己是机位副本（用于「声称了但解析不出 ⇒ 记账，不静默」） */
const LANE_TAG_RE = /镜头\s*\d+\s*\/\s*F\s*\d+/;

/**
 * 扫描分镜文本里的 `/Fk` 行。
 * @param {string} storyboard
 * @returns {{rows:Array<object>, unparsed:Array<{lineNo:number,raw:string}>}}
 */
export function scanLaneRows(storyboard) {
  const rows = [];
  const unparsed = [];
  const lines = String(storyboard == null ? '' : storyboard).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = line.match(LANE_ROW_RE);
    if (m) {
      rows.push({
        lineNo: i + 1,
        shotNo: parseInt(m[1], 10),
        lane: parseInt(m[2], 10),
        start: parseFloat(m[3]),
        end: parseFloat(m[4]),
        startStr: m[3],
        body: (m[5] || '').trim(),
      });
      continue;
    }
    // 声称是 `/Fk` 行却解析不出 ⇒ 进 unparsed（由 facts.gaps 记账，不静默丢弃）
    if (LANE_TAG_RE.test(line)) unparsed.push({ lineNo: i + 1, raw: line });
  }
  return { rows, unparsed };
}

/**
 * `/Fk` 行的行体（`中景拍A（over=B）`）→ 宏镜头参数片段。
 *
 * 拆分规则（全部走既有单一真值表，不新建映射、不硬编码内容）：
 *   · `（over=X）` 括注 → over=X（宏 parseCameraLine 的 `over=` 槽）；
 *   · 余下头部的**最长可反查景别前缀** → shot=（resolveShotKeyByChinese → SHOT_MACRO_SHOT）；
 *     找不到可反查前缀 ⇒ **不写 shot=**（字段缺席，不猜）；
 *   · 景别之后的剩余（去掉一个「拍」）→ subject=；空则不出。
 * @param {string} body
 * @returns {{shotKey:string|null, subject:string|null, over:string|null}}
 */
function _parseLaneBody(body) {
  const overM = body.match(/[（(]\s*over\s*=\s*([^）)]*?)\s*[)）]\s*$/);
  const over = overM ? overM[1].trim() : '';
  const head = (overM ? body.slice(0, overM.index) : body).trim();

  let shotKey = null;
  let rest = head;
  for (let i = head.length; i >= 1; i--) {
    const prefix = head.slice(0, i);
    const upper = resolveShotKeyByChinese(prefix);
    if (upper && SHOT_MACRO_SHOT[upper]) { shotKey = SHOT_MACRO_SHOT[upper]; rest = head.slice(i); break; }
  }
  const subject = rest.replace(/^拍/, '').trim();
  // 值域按**解析器**的捕获类收敛（macro-system.js: `subject\s*=\s*(\w+)` / `over\s*=\s*(\w+)`）；
  // 不合规 ⇒ 不出该键（宁可字段缺席，也不写出解析器读不回的死值）。
  return {
    shotKey,
    subject: /^\w+$/.test(subject) ? subject : null,
    over: /^\w+$/.test(over) ? over : null,
  };
}

/** 一条 `/Fk` 行 → 一行宏镜头行（供既有 parseMacroLanguage 承接，不另建解析器） */
function _laneRowToCameraLine(row) {
  const { shotKey, subject, over } = _parseLaneBody(row.body);
  let params = 'cut';
  if (shotKey) params += ` shot=${shotKey}`;
  if (subject) params += ` subject=${subject}`;
  if (over) params += ` over=${over}`;
  // lane= 原样写入，值域校验交给 parseCameraLine（越界它不落字段 ⇒ 下游字段缺席）
  params += ` lane=${row.lane}`;
  const dur = row.end - row.start;
  if (Number.isFinite(dur) && dur > 0) params += ` dur=${Number(dur.toFixed(3))}`;
  return { t: row.start, line: `${row.startStr}: ${params}` };
}

/**
 * 分镜文本 → 可供 `parseBlocks` 承接的文本（**只在含 `/Fk` 行时改动**）。
 *
 * 做法：把 `/Fk` 行改写成等价的宏镜头行（`lane=` / `subject=` / `over=` 全为既有键），
 * 按时间插入 `[镜头]` 段（无该段则新建）。原 `/Fk` 行降级为 `#` 注释保留原文。
 *
 * 为什么先过一遍 `normalizeStoryboardDialect`：`parseBlocks` 内部会再归一一次，
 * 而自由方言归一**会把所有非镜头行（含 `[镜头]` 段头与宏镜头行）整行注释掉**。
 * 混合输入（既有 `/Fk` 行又有普通 `镜头N (a-bs)：…` 行）若不同步归一，
 * 合成出来的 `[镜头]` 段会被那次归一抹掉。先归一再合成，内部那次就是幂等空转
 * （归一后的文本不再含 `镜头N (` 行，实测已验）。
 *
 * @param {string} storyboard 原始分镜文本
 * @param {Array<object>} rows scanLaneRows().rows
 * @returns {string} 可喂 parseBlocks 的文本
 */
export function prepareLaneStoryboard(storyboard, rows) {
  if (!Array.isArray(rows) || !rows.length) return storyboard;
  // 原 `/Fk` 行降级为注释（`#` 行在 parseMacroLanguage 里不参与解析，原文可回溯）。
  // ★ 按**内容**匹配而非按行号：归一可能把一行拆成多行（`[场景] castle | 夜晚` → 多行），
  //   原行号会漂；这里对归一后的文本重新认一遍 `/Fk` 行更稳。
  const lines = normalizeStoryboardDialect(storyboard).split('\n').map((raw) => {
    const line = raw.trim();
    if (line && LANE_ROW_RE.test(line)) return '# ' + line;
    return raw;
  });

  const camLines = rows.map(_laneRowToCameraLine).sort((a, b) => a.t - b.t);

  // 找既有 `[镜头]` 段头（归一后可能存在）；没有就新建在最前
  let headerIdx = lines.findIndex(l => /^\s*\[\s*镜头\s*\]\s*$/.test(l));
  if (headerIdx < 0) {
    lines.unshift('[镜头]');
    lines.splice(1, 0, '');
    headerIdx = 0;
  }

  // 按时间插入：同刻保持「机位行先于原镜头行」的稳定次序
  let cursor = headerIdx + 1;
  for (const cl of camLines) {
    let pos = cursor;
    while (pos < lines.length) {
      if (/^\s*\[[^\]]+\]\s*$/.test(lines[pos])) break;      // 到下一个段头为止
      const m = lines[pos].match(/^\s*([0-9]+(?:\.[0-9]+)?)\s*:/);
      if (m && parseFloat(m[1]) > cl.t) break;
      pos++;
    }
    lines.splice(pos, 0, cl.line);
    cursor = pos + 1;
  }
  return lines.join('\n');
}

/**
 * 把「同一次拍摄的多条带 lane 镜头」聚成组合镜组（一组 = 一次拍摄）。
 *
 * ★ 分组键的优先级（先有身份用身份，没有才用时刻，不猜）：
 *   ① `/Fk` 行里 `/` 前的**镜头号**：`镜头1/F1` 与 `镜头1/F2` 同组 —— 这是分镜文本
 *      显式给出的组身份。必须优先于时刻：1→2 渲染时同一组的各机位
 *      **起播时刻可以不同**（`lane.time` 各自独立，只有窗口尾 `comboEnd` 共享），
 *      若只按时刻分，会把同一次拍摄拆成两段。
 *   ② 没有镜头号（宏入口只写 `lane=`）时回落「同一时刻」。
 *
 * @param {Array<object>} shots facts.shots
 * @param {Array<object>} rows scanLaneRows().rows（提供 镜头号 ↔ (start,lane) 的对应）
 * @returns {Array<object>}
 */
function _groupCombos(shots, rows) {
  // 键 = `${起播}|${lane}`。用**队列**而不是单值：不同镜头号可能在同一时刻、
  // 用同一 lane 号各拍一次（`镜头1/F1` 与 `镜头2/F1` 同刻起步），单值 map 会让
  // 后者覆盖前者、把两次拍摄并成一组。队列按文档序一一取用。
  const byStartLane = new Map();
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const k = `${r.start}|${r.lane}`;
    if (!byStartLane.has(k)) byStartLane.set(k, []);
    byStartLane.get(k).push(r.shotNo);
  }

  const buckets = new Map();   // key → { shot:number|null, members:[] }
  for (const s of shots) {
    if (typeof s.lane !== 'number') continue;
    const q = byStartLane.get(`${s.at}|${s.lane}`);
    const shotNo = (q && q.length) ? q.shift() : null;
    const key = shotNo != null ? `shot:${shotNo}` : `at:${s.at}`;
    if (!buckets.has(key)) buckets.set(key, { shot: shotNo, members: [] });
    buckets.get(key).members.push(s);
  }

  const out = [];
  for (const { shot, members } of buckets.values()) {
    const cameras = members
      .slice()
      .sort((a, b) => a.lane - b.lane)
      .map(m => {
        const c = { lane: m.lane };
        if (m.shotType) c.shotType = m.shotType;
        if (m.subject) c.subject = m.subject;
        if (m.over) c.over = m.over;
        return c;
      });
    let at = null;
    let end = null;
    for (const m of members) {
      if (typeof m.at === 'number') {
        if (at == null || m.at < at) at = m.at;
        if (typeof m.duration === 'number') {
          const e = m.at + m.duration;
          if (end == null || e > end) end = e;
        }
      }
    }
    const g = { at, end, lanes: cameras.map(c => c.lane), cameras };
    if (shot != null) g.shot = shot;      // 有镜头号才写（缺席即未知，不填占位）
    out.push(g);
  }
  // 组序按起始时刻（排序稳定，同刻保持原扫描顺序）
  return out.sort((a, b) => (a.at == null ? Infinity : a.at) - (b.at == null ? Infinity : b.at));
}

/**
 * 区块结构 + 车道扫描 → 事实层（extract_facts 的实现）。
 *
 * ★ 零漂移：输入没有任何机位身份（既无 `/Fk` 行、`bd.camera` 里也没有 `lane`）时
 *   **原样返回** `blockDataToStoryFacts(bd)` —— 键集合、键序、值全部与改前一致
 *   （逐字节由验证脚本对基线副本 diff 断言）。
 * ★ 一旦输入声明了机位身份，增补四个键：
 *   · `shots`   —— 每个镜头一条，`lane` 只在解析得出时出现（不填 0 / -1 占位）；
 *   · `combos`  —— 同一时刻的多个机位聚成一组：这是**一次拍摄**，不是多次事件；
 *   · `gaps`    —— 不可得项清单（可读：`copyOf` = 动作卡来源）；
 *   · `gapNotes`—— 每个 gap 的一句人话解释。
 *
 * ★ 关于 copyOf：分镜文本**没有**来源槽（`CLI手册/13-分镜格式契约.md` 无该字段；
 *   1→2 渲染 `镜头N/Fk` 行时也只写 景别/主体/over，`copyOf` 在
 *   `macroToStoryboard` 里被读进 comboLanes 后**刻意不回显**）。
 *   ⇒ 分镜入口只能拿到机位号（lane），拿不到「这个机位取自哪张动作卡」。
 *   宏入口若真写了 `copyOf=`，parser 会落到 `cm.copyOf`，这里照样采进 facts 并**不报缺口**
 *   —— 缺口清单只报「真的有洞」的项，不做固定台词。
 *
 * @param {object} bd parseMacroLanguage 的返回
 * @param {{rows:Array<object>, unparsed:Array<object>}} [laneScan]
 * @returns {object} facts
 */
export function buildStoryFacts(bd, laneScan = { rows: [], unparsed: [] }) {
  const base = blockDataToStoryFacts(bd);
  const rows = Array.isArray(laneScan.rows) ? laneScan.rows : [];
  const unparsed = Array.isArray(laneScan.unparsed) ? laneScan.unparsed : [];

  const camera = (Array.isArray(bd && bd.camera) ? bd.camera : []).filter(cm => cm && typeof cm === 'object');
  const hasLaneInModel = camera.some(cm => typeof cm.lane === 'number' && cm.lane >= 1);
  if (!rows.length && !unparsed.length && !hasLaneInModel) return base;

  const shots = camera.map(cm => {
    const s = { at: typeof cm.time === 'number' ? cm.time : null };
    if (cm.shotType) s.shotType = String(cm.shotType);
    if (cm.subject) s.subject = String(cm.subject);
    if (cm.over) s.over = String(cm.over);
    if (typeof cm.duration === 'number') s.duration = cm.duration;
    // 解析不出机位号 ⇒ 该键**缺席**（不写 0 / -1 之类占位值）
    if (typeof cm.lane === 'number' && cm.lane >= 1) s.lane = cm.lane;
    if (cm.copyOf) s.copyOf = String(cm.copyOf);
    return s;
  });
  const combos = _groupCombos(shots, rows);

  const gaps = [];
  const gapNotes = {};
  // 有 lane 身份却没有来源卡 ⇒ 这是本路径**真实**的洞（不是猜的）
  const laneShots = shots.filter(s => typeof s.lane === 'number');
  const noCopyOf = laneShots.filter(s => !s.copyOf);
  if (noCopyOf.length) {
    gaps.push('copyOf');
    gapNotes.copyOf = `动作卡来源：${noCopyOf.length} 个机位没有 copyOf（分镜文本无来源槽、`
      + '1→2 渲染不回显），故只能拿到机位号 lane，拿不到各机位取自哪张动作卡';
  }
  if (unparsed.length) {
    gaps.push('laneRow');
    gapNotes.laneRow = `有 ${unparsed.length} 行声称是 /Fk 机位行但窗口/格式解析不出`
      + `（行号 ${unparsed.map(u => u.lineNo).join(',')}），未参与机位分组`;
  }
  // 机位行解析成功了，但机位号被 parser 拒收（值域 1~4 之外）⇒ 该机位没有身份，必须记账
  if (rows.length && laneShots.length < rows.length) {
    gaps.push('laneRange');
    gapNotes.laneRange = `有 ${rows.length - laneShots.length} 个机位行没有落成带 lane 的镜头`
      + `（机位号不在解析器值域内），不能算作已识别的机位`;
  }
  // 组合镜行只带 景别/主体/over，动作文本不在其中（1→2 的 `macroToStoryboard` 只把动作并进
  // **非组合**镜头的描述段）。若整份分镜又没有人物区块，动作内容在本路径上确实不可达 ——
  // 折叠出来的会是一组「只有机位、没有人」的空镜，必须记账，不能装作故事完整。
  if (combos.length && base.characterCount === 0) {
    gaps.push('action');
    gapNotes.action = '动作内容：组合镜行不携带动作文本，且该分镜无人物区块，'
      + '本路径拿不到「这几台机位拍到了谁做了什么」';
  }

  return { ...base, shots, combos, gaps, gapNotes };
}

/**
 * 组合镜 → prompt 段（喂 LLM 的「同拍多机位」口径）。
 * 无组合镜时返回空串（`buildStoryPrompt` 据此零改动拼接，保证普通分镜零漂移）。
 * @param {Array<object>} combos
 * @returns {string}
 */
export function formatComboBrief(combos) {
  if (!Array.isArray(combos) || !combos.length) return '';
  const L = [
    '【组合同拍 · 同一时刻的多个机位 = 同一件事】',
    '★ 下面每一组是**同一次拍摄**在同一时刻的多个机位，说的是同一件事，只是观看角度不同。',
    '  必须写成**一个**事件（可在同一段里换角度描写），',
    '  禁止写成「先…然后…接着…」的多次独立发生；也禁止把它们当成三个取样点或三个颗粒。',
    '  机位号只用于让你理解同拍关系，正文不得出现 F1/F2、机位、景别等制作术语。',
    '· 缺项（本路径拿不到）：动作卡来源（copyOf）——不要编造每个机位取自哪张卡。',
  ];
  combos.forEach((c, i) => {
    const win = (typeof c.at === 'number')
      ? `${c.at.toFixed(1)}${typeof c.end === 'number' ? '-' + c.end.toFixed(1) : ''}s`
      : '同一时刻';
    const head = c.shot != null ? `组${i + 1}（镜头${c.shot}）` : `组${i + 1}`;
    L.push(`· ${head}（${win}，${c.cameras.length} 个机位，同一次拍摄）：`);
    for (const cam of c.cameras) {
      const bits = [];
      if (cam.shotType) bits.push(`景别=${cam.shotType}`);
      if (cam.subject) bits.push(`对着=${cam.subject}`);
      if (cam.over) bits.push(`从${cam.over}肩后`);
      L.push(`   - 机位F${cam.lane}${bits.length ? '：' + bits.join('，') : ''}`);
    }
  });
  return L.join('\n');
}


/**
 * 构造「分镜 → 故事」的 SYSTEM prompt。
 * ★ 第247轮（P2）：硬规则原在 USER 段（buildStoryPrompt 内），现**上移到 SYSTEM 段** ——
 *   硬约束属于角色设定而非本轮素材，放 SYSTEM 使 repair_loop 的 USER 只携带时间线与错误，
 *   避免每轮重复搬运；系统字符串必须保留「故事改写器」字样（r218 mock 据此路由）。
 *
 * ★ 第48轮·A08：唯一的行为扩展 = 可选第 5 条「组合同拍」硬规则。
 *   combos 为空时（无 `/Fk` 的普通分镜）返回的字符串与改前**逐字节一致** —— 由
 *   `s48-a08-verify.mjs` 对基线副本做 diff 断言（红线：零漂移）。
 *
 * @param {Array<object>} [combos=[]] 组合镜组（facts.combos，见 buildStoryFacts）
 */
export function buildStorySystemPrompt(combos = []) {
  const rules = [
    '你是故事改写器（逆向：把镜头化脚本还原成叙事散文）。',
    '只输出一个 JSON 对象，禁止输出任何解释文字。',
    '',
    '【硬规则 · 违反即失败】',
    '1. 按时间顺序叙述「谁、在哪、做了什么、发生了什么」。',
    '2. 用文学化的自然语言，**禁止**出现景别（远景/中景/特写…）、机位（俯视/平视…）、',
    '   运镜（推进/环绕/跟拍…）、时间码（0.0-2.6s）等制作术语，禁止出现英文 skin key，',
    '   也禁止照搬 lens/support 的英文键名（wide_spatial/handheld 等）。',
    '3. 必须覆盖全部动作与字幕内容，不要遗漏情节。',
    '4. 段落 2~5 段，总字数 80 字以上。',
  ];
  if (Array.isArray(combos) && combos.length) {
    // 折叠时的语义纠偏：多个机位 ≠ 多件事。缺了这条，四机位会被写成「他做了四遍」。
    rules.push('5. 素材里标为「组合同拍」的每一组，是**同一时刻同一次发生**的多角度观看，'
      + '必须写成同一件事（可在同一段里换角度描写），禁止拆成先后多次发生。');
  }
  return rules.join('\n');
}

/**
 * 构造「分镜 → 故事」的 USER prompt（素材 + 镜头参数→叙事转述口径）。
 * @param {string} timeline describeBlocks 产出的时间线
 * @param {object} facts blockDataToStoryFacts 事实
 * @param {string} [systemBackground=''] 第243轮：额外标准化背景（契约枚举等），server 注入
 * @param {Array<object>} [combos=[]] 第48轮·A08：组合镜组（facts.combos）。
 *   空 ⇒ 拼出的字符串与改前**逐字节一致**（普通分镜零漂移红线）。
 */
export function buildStoryPrompt(timeline, facts, systemBackground = '', combos = []) {
  // ★ 第243轮：角色提示只给角色位（人物A/B），不再把 skin 英文 key（hero/guard）写进提示，
  //   避免英文标识漏进散文（原 `人物A(hero)` 会被 LLM 原样带进故事）。
  const charHint = facts.characters.map(c => `人物${c.id}`).join('、') || '（无）';
  const lines = [
    '下面是从分镜解析出的镜头/动作/字幕时间线，请按 SYSTEM 硬规则还原成一段自然语言的**故事**，',
    '只输出 JSON：',
    '',
    '{',
    '  "title": "短标题（≤12 字）",',
    '  "paragraphs": [ "第一段", "第二段", "..." ]',
    '}',
    '',
    // ★ 第243轮补「零标准化语言注入」：原 prompt 只有禁令、没有「镜头参数如何转成叙事」的映射，
    //   LLM 只见动作时间线，景别/视角/运镜/节奏被整条丢弃。下面给四槽位的转述口径，
    //   要求**用散文把画面感写出来**，而不是复述术语。
    // ★ 第247轮（P2）：补 lens（焦段）/support（器械承托）→ 叙事白描映射。
    //   合法值与口径从 cinematic-grammar.js 的 LENS_FEEL / CAMERA_SUPPORT 的 note 实读派生，
    //   describeBlocks 已把原始键写成「镜头=lens / 机位=support」进入时间线，LLM 只见键名无释义。
    '【镜头参数 → 叙事转述口径（把技术参数化成画面感，不要照搬术语/英文键）】',
    '★ 硬性：镜头时间线里出现的距离/方位/俯仰，每一项都必须在正文化成画面写出，不得整项略过不提。',
    '· 景别 shotType → 画面范围：大远景/远景=开阔环境、人物渺小全貌；中景=人物半身与周围活动范围；',
    '  特写/大特写=面部或局部细节被放大、仿佛逼到眼前；过肩=从一个人的肩后望向对方。',
    '· 视角 view → 观察角度：high=从高处俯瞰下来；low=从低处仰看、人物显得高大；level=平视、与人物视线齐平。',
    // ★ 第248轮：显式距离/方位/俯仰数值 → 散文转述（原时间线不携带，数值被整条丢弃）。
    //   硬性要求：时间线给出数值时必须化成远近/朝向/高低的画面，不得省略不提；只禁照搬技术键与弧度。
    '· 距离 distance（格，数值，必须转述，不得略过）：6=「在六米外/停在近处」；≤3=贴近人物；7~12=保持一段适中距离；更大=退到远处。用自然远近感写出即可，不要照搬 dist= 技术键。',
    // ★ 第249轮·框架3/5：原口径「给出才转述」让 az=0 被当成默认值略过，正面语义丢失。
    //   改为强制：时间线给出的每一个方位值（含 0）都必须化成朝向画面写出，0 不得省略。
    '· 方位 azimuth（弧度，**每一个给出的值都必须转述，含 0，不得当成默认略过**）：0=迎面正对（写成「迎面/正面朝向人物」）；',
    '  1.57=从侧面勾勒轮廓；3.14=从背后；介于其间=斜侧方。化成「迎面/正面/从侧面/斜侧/身后」即可，不要写弧度与 az=。',
    '· 俯仰 elevation（弧度，必须转述，不得略过）：正=从稍高处/高处往下俯看（如「从稍高处望去/从高处俯瞰」）；负=从低处仰看；0=平视。与 view 同义时并入一句即可，不要重复堆叠，也不要写 elev=。',
    '· 运镜 rig → 画面运动：dolly_in=画面缓缓向人物/细节靠近；dolly_out=画面缓缓拉开、露出更多环境；',
    '  arc/环绕=镜头绕着人物缓缓转一圈；pan/tilt=目光缓缓扫过环境；fade_in=画面从朦胧中渐显；fade_out=画面渐渐隐去。',
    '· 焦段 lens → 视野质感：wide_spatial=广角，空间开阔、纵深舒展，适合大场面环境；',
    '  natural_35mm=接近人眼的自然视角，叙事默认，不必特别形容；portrait_compression=长焦压缩，背景被压平、人物从环境中突显，带肖像感；',
    '  macro_detail=微距极窄视野，贴近拍材质、道具或手部细节；telephoto=远摄长焦，隔着远距离压缩空间，带窥视、望远感。',
    '· 器械 support → 运动质感：locked_off=画面锁死不动，稳定克制；handheld=手持，带轻微晃动、临场紧张；',
    '  slider=滑轨上直线平滑平移；dolly=轨道缓缓推进或后拉，靠近或揭开主体；crane=升降机垂直大幅升降，交代尺度与登场；',
    '  drone=从高空俯瞰，展现环境规模；gimbal=稳定器超平滑地长镜头跟拍；fpv=贴身的主观第一视角，沉浸探索。',
    '· 时间/时长 → 节奏：时长较长=动作从容舒展；时长短促=节奏紧张急促；相邻动作衔接自然即可。',
    '· relation（follows/leads/observes…）→ 人物关系：跟随=一方跟在另一方身后；注视=一方在旁静静看着。',
    '· 落地要求：时间线里每个镜头的景别画面范围、观察角度、焦段视野与器械运动质感，都要化成上面的白描写进对应段落，不要只叙述动作而漏掉画面感。',
    '',
    systemBackground ? `【标准化背景】\n${systemBackground}\n` : '',
    `【出场角色】${charHint}`,
    '',
    `【时间线】\n${timeline}`,
  ];
  // ★ 第48轮·A08：组合镜口径只在真有组合镜时追加（空 ⇒ 不 push，字符串保持原样）
  const comboBrief = formatComboBrief(combos);
  if (comboBrief) lines.push('', comboBrief);
  return lines.join('\n');
}

/**
 * 确定性校验（节点 verify_story）。
 * ★ 只做**可确定性判定**的检查：非空 / 长度 / 无残留技术碎片。
 *   不做「角色是否被提到」这类无法从中文散文可靠判定的检查（那会变成假检查）。
 * ★ 第92轮·06-U1：对拍前剥离 05 本地侧的两种**注册输出结构**——
 *   组A镜头标签 `[镜头N …]`（第227轮组A）与器械尾注 `（采用…拍摄）`（第P0轮白描）。
 *   它们是 Q231 逐字节基线锁定的注册形态，不算技术碎片；剥离后裸词模式不误伤。
 *   LLM 产出按提示词禁令本不该含这两种结构，剥离在实践中是空操作；
 *   同时 05 侧判据（P-s21-tech-leak / P-s21-blocks-evidence）复用本函数当对拍器，
 *   两键 verify 口径同源（05 §8 边界）。
 * @param {string} storyText
 * @returns {string[]} 错误列表（空 = 通过）
 */
export function verifyStory(storyText) {
  const errs = [];
  const t = String(storyText || '')
    .replace(/\[镜头[^\]]*\]/g, ' ')
    .replace(/（采用[^）]*拍摄）/g, ' ')
    .trim();
  if (!t) { errs.push('故事产物为空'); return errs; }
  if (t.length < 40) errs.push(`故事过短（${t.length} 字，要求 ≥40）`);
  for (const { re, desc } of TECH_PATTERNS) {
    const m = t.match(re);
    if (m) errs.push(`残留技术碎片「${desc}」：${m[0]}`);
  }
  return errs;
}

/**
 * 多节点管线主入口。
 * @param {object} opts
 * @param {string} opts.storyboard 分镜文本（或宏文本，同构）
 * @param {(system:string, user:string)=>Promise<string>} opts.llmInvoke
 * @param {number} [opts.maxRepairRounds=2]
 * @returns {Promise<{ok:boolean, story:string, facts:object|null,
 *   errors:string[], rounds:number, trace:Array<{name:string,summary:string}>, llmError:string|null,
 *   parseRejected?:boolean}>}
 *   parseRejected：第92轮·06-U2 —— 输入为纯自由文本分镜被入口门禁拒绝时为 true，
 *   server 据此给出「格式未过解析门禁」而非「LLM 产物未过校验」的降级文案（如实归因）。
 */
export async function runStoryboardToStoryPipeline(opts) {
  const { storyboard, llmInvoke, maxRepairRounds = 2, systemBackground = '' } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });

  // ── 节点0：输入格式门禁（第92轮·06-U2 建立；第71轮改为全信息转换承接）──
  // 第92轮裁决的前提：1→2 api 产五区块、行式只来自本地 ⇒ 行式喂本管线会经
  // normalizeStoryboardDialect 注释保底，desc/动作/字幕大量静默丢失 ⇒ 选「明示拒绝」。
  // ★ 第71轮（K2 载体漂移修复 · 权威文档 06-12算法指导/02 §7.1 U4 改法 a）：
  //   行式已是全项目唯一分镜载体（1→2 api 渲染器改产行式）⇒ 前提不成立，行式不再拒收。
  //   承接方式 = 门禁消息里自己指认的那条全信息通道：本地规则引擎 storyboardToMacro
  //   （desc 动作词→宏动作行、器械/关系括注→support/relation、轨迹→rig、字幕行→字幕块），
  //   产物是宏语法区块文本（与五区块同构）⇒ parseBlocks 全量结构化解析，facts 不丢内容。
  //   转换失败仍明示拒绝（如实归因，parseRejected 语义保留）。
  let sbText = storyboard;
  if (isFreeformStoryboard(sbText) && !isStructuredStoryboard(sbText)) {
    // storyboardToMacro 返回宏文本字符串（失败为空串），不是 {ok,output} 包装
    const macroText = String(storyboardToMacro(sbText) || '');
    if (!macroText.trim()) {
      const msg = '[api] 输入为自由文本分镜（镜头N (…)：… 行），且本地规则引擎全信息转换未产出：'
        + '已明示拒绝并交由降级链的本地规则引擎处理。';
      push('parse_storyboard', '⚠ ' + msg);
      return { ok: false, story: '', facts: null, errors: [msg], rounds: 0, trace, llmError: null, parseRejected: true };
    }
    push('parse_storyboard', `行式分镜 → 宏区块（本地规则引擎全信息抽取，第71轮 K2 后行式为唯一载体）：${macroText.length} 字`);
    sbText = macroText;
  }

  let facts = null;
  let story = '';
  let errors = [];
  let llmError = null;
  let rounds = 0;

  // ── 节点1：parse_storyboard（确定性）───────────────────────────
  // ★ 第48轮·A08：含 `/Fk` 组合镜行时，先把机位身份落到既有宏键（lane=/subject=/over=）
  //   再交给 parseBlocks；不含时 parseBlocks 收到的文本与改前完全一致（零漂移）。
  const laneScan = scanLaneRows(sbText);
  const parsed = parseBlocks(laneScan.rows.length
    ? prepareLaneStoryboard(sbText, laneScan.rows)
    : sbText);
  if (!parsed.ok) {
    push('parse_storyboard', '⚠ ' + parsed.error);
    return { ok: false, story: '', facts: null, errors: [parsed.error], rounds, trace, llmError: parsed.error };
  }
  const bd = parsed.blockData;
  push('parse_storyboard',
    `场景 ${bd.scene?.type || '?'} / 镜头 ${(bd.camera || []).length} / 人物 ${(bd.characters || []).length}`
    + (laneScan.rows.length ? ` / 机位行 ${laneScan.rows.length}` : ''));

  // ── 节点2：extract_facts（确定性）──────────────────────────────
  // ★ 第48轮·A08：facts 增补 shots（带 lane）/ combos（同拍多机位）/ gaps（不可得项）。
  //   输入完全没有机位身份（无 `/Fk` 行、模型里也没有 lane）时原样返回旧事实对象。
  facts = buildStoryFacts(bd, laneScan);
  const timeline = describeBlocks(bd);
  const combos = Array.isArray(facts.combos) ? facts.combos : [];
  push('extract_facts', `角色 ${facts.characterCount} / 镜头 ${facts.shotCount} / 字幕 ${facts.subtitleCount}`
    + (combos.length ? ` / 组合镜 ${combos.length} 组（同拍不是多事件）` : '')
    + (Array.isArray(facts.gaps) && facts.gaps.length ? ` / 缺口 ${facts.gaps.join(',')}` : ''));

  // ── 节点3+4+5：gen_story（LLM）→ verify → repair_loop ───────────
  for (let round = 0; round <= maxRepairRounds; round++) {
    const isRepair = round > 0;
    if (isRepair) rounds = round;
    try {
      let user = buildStoryPrompt(timeline, facts, systemBackground, combos);
      if (isRepair) {
        user += [
          '',
          '【上一轮产物未通过校验 · 定向修正】',
          '下面是校验给出的**真实错误**（请逐条修正）：',
          ...errors.map((e, i) => `${i + 1}. ${e}`),
          '',
          '请输出**完整的**修正后 JSON（title/paragraphs 全量，不要解释）：',
        ].join('\n');
      }
      const raw = await llmInvoke(buildStorySystemPrompt(combos), user);
      const obj = parseLlmJson(raw);
      if (!obj) {
        errors = ['gen_story 未返回可解析 JSON'];
        push(isRepair ? `repair_loop#${round}` : 'gen_story', '⚠ 无法解析 JSON');
        continue;
      }
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      const paras = Array.isArray(obj.paragraphs) ? obj.paragraphs.map(p => String(p).trim()).filter(Boolean) : [];
      story = [title, paras.join('\n\n')].filter(Boolean).join('\n\n');
      push(isRepair ? `repair_loop#${round}` : 'gen_story',
        `标题「${title || '—'}」/ 段落 ${paras.length} / 长度 ${story.length}`);

      errors = verifyStory(story);
      push(isRepair ? `verify_story#${round}` : 'verify_story',
        errors.length === 0 ? '通过（0 错误）' : `⚠ ${errors.length} 项未过`);
      if (errors.length === 0) {
        return { ok: true, story, facts, errors: [], rounds, trace, llmError: null };
      }
    } catch (e) {
      llmError = (e?.error?.code || e?.message || 'llm error').slice(0, 160);
      push(isRepair ? `repair_loop#${round}` : 'gen_story', '⚠ 失败：' + llmError);
      break;
    }
  }

  return { ok: false, story, facts, errors, rounds, trace, llmError };
}
