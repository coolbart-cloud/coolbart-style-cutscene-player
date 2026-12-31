/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/09-宏转故事-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/macro_to_story.js — 宏→故事（本地确定性算法）
 *
 * ★ 第227轮（A1 受益 + B2 一步）重构：
 *   旧实现 = `convert('macro','storyboard')` 再 `convert('storyboard','story', 中间分镜)`，
 *   即**两段都过文本**：宏 → 自由文本分镜 → 故事。第二段只能吃到被拍平成文本的分镜，
 *   且 `storyboardToStory` 是「剥字符串」式 ⇒ 实测只剩 35 字、还把「推拉」当叙事词混进句子。
 *
 *   新实现：
 *   · **中间分镜**仍由既有链路产出（`translationEngine`，供窗口2 回填，行为不变）；
 *   · **故事**改为 `parseBlocks(宏) → blockDataToStory`（事实层 + 确定性渲染），
 *     不再经自由文本分镜往返 ⇒ 3→1 与 2→1 **同源**，信息保真一致。
 *
 * ★ 第214轮·补 ok/errors 门禁：任一步空产物即显式失败，不静默写空窗口。
 *
 * ★ 第P0轮（本轮）· 补器械(support) 字段反向白描：
 *   reverse-parse.js 的 `_cameraPhrase` 已处理 relation（RELATION_CN_PHRASE），
 *   但 **support（器械）没有白描** ⇒ 宏文本里的 support=handheld 在反向翻译成故事时被整条丢弃。
 *   本文件在 blockDataToStory 产出末尾追加一句器械白描括注。
 *
 * ★★ 第48轮·A11（3→1 local）· 颗粒归属 + 双产物一致性核对
 * ============================================================
 * 逆问题：3→1 是「抽象」——宏里有「角色×时间」的动作参数和镜头轨，故事只有叙述。
 *   抽象时最容易丢的是「这一镜拍的是哪张卡、是第几机位」；一丢，四镜头组就退化成
 *   「有人做了几个动作」，读者再也看不出四镜共用两张卡这件事。
 *
 * 本轮做两件事（都在本文件内，不改引擎、不改 reverse-parse）：
 *   ① **故事侧补颗粒段**：把 `cut ... copyOf=<动作卡 nid> lane=<轨位>` 的归属关系
 *      用叙述说出来——这一组拆成几个镜头、共几张动作卡、哪几条轨拍的是同一张。
 *      颗粒身份只有「动作卡」这一种（三帧是同一张卡的 3 个取样点，本文件不出现任何帧位）；
 *      一个卡片段一行，绝不把「四机位」写成「四人各拍一次」。
 *   ② **双产物一致性核对**：故事（颗粒段）与中间分镜（引擎产出的 `镜头N/Fk` 行）
 *      说的是不是同一件事，产出 `{storyCards, boardCards, consistent, diff}`。
 *      不一致时进 reasoning 的 ⚠ 步（game.js 会高亮并自动展开推理面板），**不静默**。
 *
 * 为什么中间分镜侧只能改「校验」而不能改「内容」：
 *   分镜文本由 translation-agent.js 的 isCombo 展开段产出，该文件禁改；
 *   且 `CLI手册/13-分镜格式契约.md` 没有来源槽，行尾自加 `copyOf=` 会被 `parseShotLine`
 *   末槽（轨迹段）当运镜词吞掉——属契约外自加（同 `_storyboard-source-annotate.mjs` 结论）。
 *   ⇒ 分镜行只能提供「组号 + 轨位 + 窗口 + 主体」，**没有 copyOf 槽**。
 *   所以核对的可比量是「每组有几条轨、轨号是哪些」，卡片归属由故事侧单方面给出；
 *   这个结构性缺口不藏着，落在 `consistency.boardCannotExpress` 里。
 *
 * 为什么核对不比「镜头号」：
 *   引擎的镜头号按 mergedCamShots 编（同刻 cut+shot 合并成一条、move/orbit/follow 不单独成镜），
 *   故事的 `[镜头N]` 由 reverse-parse 的 `_buildShotLabels` 按相机事件编 ⇒ 两套编号口径本就不同
 *   （FULL_MACRO 那份宏实测就差号：`3.1: cut` 与 `3.1: move` 引擎合一条、故事算两条）。
 *   比编号只会制造假不一致 ⇒ 按**窗口起点配对**（行内时间 toFixed(1)，容差同
 *   `_storyboard-source-annotate.mjs` 的 TIME_EPS=0.05），只比轨号集合。
 */
import { translationEngine } from '../../translation-engine.js?v=202612292140';
import { parseBlocks, blockDataToFacts, renderStoryFromFacts, supportPhrase } from '../../converters/reverse-parse.js?v=202612292140';

/**
 * ★ 第91轮·09-U3：_supportPhrase 已迁入 reverse-parse.js 单一真源（supportPhrase 导出），
 *   本文件改 import。05/09 两份手抄副本收敛——迁移前后产物逐字节一致（判据 P-m31-granule G4 守）。
 */

/**
 * 对故事产出追加器械白描括注。
 * 从宏文本里 grep `support=xxx`，命中则追加；未命中原样返回。
 * @param {string} storyOut 故事产出
 * @param {string} macroText 输入的宏文本
 */
function _appendSupportPhrase(storyOut, macroText) {
  if (!storyOut || !storyOut.trim()) return storyOut;
  // 宏文本里可能有多条 support=（每个镜头事件一行），取第一个非空的
  const m = String(macroText || '').match(/\bsupport\s*=\s*([a-z_]+)/i);
  if (m) {
    const phrase = supportPhrase(m[1]);
    if (phrase) return `${storyOut.trimEnd()}\n${phrase}`;
  }
  return storyOut;
}

// ══════════════════════════════════════════════════════════════════════════
// 颗粒归属（copyOf / lane → 哪一镜拍哪张卡）
// ══════════════════════════════════════════════════════════════════════════

/**
 * 行内时间容差。分镜行窗口由 `time.toFixed(1)` 写出（1 位小数），
 * 对回宏里的原时刻最大误差 0.05 ⇒ 容差 0.05 + 浮点余量，不放宽到「同段就算对上」。
 * 与 `_storyboard-source-annotate.mjs` 的 TIME_EPS 同值同理由。
 */
const TIME_EPS = 0.05 + 1e-9;

/** 组主节点判据（与 translation-agent.js comboLanes 收集段的 type 判据一致）。 */
function _isGroupHost(cm) {
  return !!cm && (cm.type === 'group' || cm.type === 'converge');
}

/** 副本轨判据（与 translation-agent.js 同：cut/shot 且 lane>0）。 */
function _isLaneCopy(cm) {
  return !!cm && (cm.type === 'cut' || cm.type === 'shot') && Number(cm.lane) > 0;
}

/** 时刻格式化成 1 位小数（与分镜行窗口同精度，便于两窗口对照）。 */
function _t1(n) {
  return (Math.round(Number(n) * 10) / 10).toFixed(1);
}

/**
 * 卡片的一句话称呼：复用事实层已解析好的角色名/动词/宾语（不在这里重造命名规则）。
 * 介词分流与 reverse-parse `_actionPhrase` 同口径（face→转向 / 移动→至 / 其他→对着），
 * 这样卡片称呼与故事正文对同一张卡的说法一致，读者能把段落里的卡与正文句子对上号。
 */
function _cardPhrase(it) {
  const who = it.actorName || '';
  const verb = it.verb || it.actionType || '';
  if (it.actionType === 'face') return it.targetName ? `${who}转向${it.targetName}` : `${who}转过身来`;
  if (it.movement && it.targetName) return `${who}${verb}至${it.targetName}`;
  if (it.targetName) return `${who}对着${it.targetName}${verb}`;
  return `${who}${verb}`;
}

/** nodeId（动作卡 nid）→ 卡片称呼。未来动作卡出现在事实层时间线里，直接按 nodeId 查。 */
function _cardLabelIndex(facts) {
  const m = new Map();
  const tl = facts && Array.isArray(facts.timeline) ? facts.timeline : [];
  for (const it of tl) {
    if (!it || it.kind !== 'action' || !it.nodeId) continue;
    m.set(String(it.nodeId), _cardPhrase(it));
  }
  return m;
}

/**
 * 从 blockData.camera 抽「多机位组」的颗粒归属。
 *
 * 分桶规则**逐条对齐引擎**（translation-agent.js 组合镜展开段，禁改文件，故此处复述口径）：
 *   · 组主节点 = type=group|converge（只记窗口，不单独成镜）；
 *   · 副本 = (cut|shot) && lane>0；
 *   · 副本归到「宏顺序上第一个满足 `lane.time >= 组.time` 且（组无时长 或 `lane.time <= 组.time+组时长`）」的组；
 *     一个都配不上 ⇒ 自成一组（引擎同样给孤儿副本一个独立镜头号）。
 *   ⇒ 两边同规则，「两份产物说的是同一件事」才有可比性。
 *
 * @param {object} bd parseMacroLanguage 的返回
 * @param {object} facts blockDataToFacts 的返回（只用来查卡片称呼）
 * @returns {Array<object>} 组列表；无副本轨时返回 []
 */
export function buildGrainPlan(bd, facts) {
  const cams = Array.isArray(bd && bd.camera) ? bd.camera : [];
  const hosts = [];
  const lanes = [];
  for (const cm of cams) {
    if (!cm || typeof cm.time !== 'number' || !cm.type) continue;
    if (_isGroupHost(cm)) {
      const dur = typeof cm.duration === 'number' && cm.duration > 0 ? cm.duration : null;
      hosts.push({ at: cm.time, end: dur == null ? null : cm.time + dur, group: cm.group || null });
      continue;
    }
    if (_isLaneCopy(cm)) {
      lanes.push({
        at: cm.time,
        lane: Number(cm.lane),
        copyOf: cm.copyOf != null && cm.copyOf !== '' ? String(cm.copyOf) : null,
        duration: typeof cm.duration === 'number' && cm.duration > 0 ? cm.duration : null,
        subject: cm.subject != null && cm.subject !== '' ? String(cm.subject) : null,
        over: cm.over != null && cm.over !== '' ? String(cm.over) : null,
      });
    }
  }
  if (!lanes.length) return [];

  // 分桶（宏顺序取第一个命中的组，与引擎一致）
  const buckets = [];
  const orphan = { host: null, lanes: [] };
  for (const ln of lanes) {
    let hit = null;
    for (const h of hosts) {
      if (ln.at >= h.at && (h.end == null || ln.at <= h.end)) { hit = h; break; }
    }
    if (!hit) { orphan.lanes.push(ln); continue; }
    let b = buckets.find(x => x.host === hit);
    if (!b) { b = { host: hit, lanes: [] }; buckets.push(b); }
    b.lanes.push(ln);
  }
  if (orphan.lanes.length) buckets.push(orphan);

  const labelOf = _cardLabelIndex(facts);

  const plan = buckets.map(b => {
    const sorted = b.lanes.slice().sort((x, y) => x.lane - y.lane);
    const starts = sorted.map(l => l.at);
    const ends = sorted.map(l => l.at + (l.duration == null ? 0 : l.duration));
    // 组窗口：起点取「副本起播时刻」（= 分镜行左括号里的时刻）；尾优先组主节点 time+duration，
    // 无时长时取各副本起播+时长的最大值——与引擎 comboEnd 的取法同序。
    const laneStart = Math.min(...starts);
    const at = b.host ? b.host.at : laneStart;
    const end = b.host && b.host.end != null ? b.host.end : Math.max(...ends);

    const cards = [];
    const byCard = new Map();
    const unresolved = [];
    for (const l of sorted) {
      if (!l.copyOf) {
        unresolved.push({ lane: l.lane, reason: 'noCopyOf', card: null, subject: l.subject, over: l.over });
        continue;
      }
      const label = labelOf.get(l.copyOf) || null;
      if (!label) {
        // copyOf 指向的卡在宏动作里不存在（悬空引用）：如实记，不猜是哪张
        unresolved.push({ lane: l.lane, reason: 'dangling', card: l.copyOf, subject: l.subject, over: l.over });
        continue;
      }
      if (!byCard.has(l.copyOf)) {
        const card = { card: l.copyOf, label, lanes: [] };
        byCard.set(l.copyOf, card);
        cards.push(card);
      }
      byCard.get(l.copyOf).lanes.push(l.lane);
    }

    return {
      at,
      laneStart,
      end,
      group: b.host ? b.host.group : null,
      lanes: sorted.map(l => ({
        lane: l.lane, copyOf: l.copyOf, subject: l.subject, over: l.over,
        cardLabel: l.copyOf ? (labelOf.get(l.copyOf) || null) : null,
      })),
      cards,
      unresolved,
    };
  });

  // 排序纯数值 + 字典序比较（不用 localeCompare：它随运行环境 locale 变，转换器必须同输入同输出）
  plan.sort((x, y) => {
    if (x.laneStart !== y.laneStart) return x.laneStart - y.laneStart;
    const gx = String(x.group || '');
    const gy = String(y.group || '');
    if (gx === gy) return 0;
    return gx < gy ? -1 : 1;
  });
  return plan;
}

/**
 * 颗粒段：把「这一组几个镜头、共几张卡、哪几条轨拍同一张」写成叙述。
 *
 * 颗粒纪律（硬约束）：
 *   · 单元 = 动作卡（一张卡 × 一个 ts/te），一个卡片段**一行**；
 *   · 三帧（首/中/尾）是同一张卡的取样点，不是三个单元 ⇒ 本函数不产生任何帧位；
 *   · 同卡的几条轨合成一行（「F1、F3 拍的是第 1 张卡」），不写成「每条轨各拍一次」——
 *     那会把机位当人，正是这条路径最容易犯的错。
 *
 * 只在**真有 copyOf 归属**时才产出：无 copyOf 的宏一个字节都不动（改前产物红线）。
 * 有轨但一条都没指卡的，段落不写（避免把「缺归属」写成叙事事实），但缺口进 reasoning。
 *
 * @param {Array<object>} plan buildGrainPlan 的返回
 * @returns {string} 段落文本（无卡片归属时为空串）
 */
function _grainParagraph(plan) {
  const withCard = (plan || []).filter(b => b.cards.length > 0);
  if (!withCard.length) return '';
  const lines = [];
  for (const b of withCard) {
    const win = `${_t1(b.laneStart)}-${_t1(b.end)} 秒`;
    lines.push(`${win}这一段拆成 ${b.lanes.length} 个镜头，共拍 ${b.cards.length} 张动作卡。`);
    b.cards.forEach((c, i) => {
      const tags = c.lanes.map(l => `F${l}`).join('、');
      lines.push(`${tags} 拍的是第 ${i + 1} 张卡：${c.label}。`);
    });
    for (const u of b.unresolved) {
      lines.push(u.reason === 'noCopyOf'
        ? `F${u.lane} 没有指向任何一张卡（来源缺失）。`
        : `F${u.lane} 指向的卡 ${u.card} 在宏里找不到对应动作（来源缺失）。`);
    }
  }
  return lines.join('\n');
}

// ══════════════════════════════════════════════════════════════════════════
// 双产物一致性核对（故事颗粒段 ↔ 中间分镜镜头行）
// ══════════════════════════════════════════════════════════════════════════

/** 组合镜行：`镜头1/F1 (1.0-4.0s)：中景拍A（over=B）` */
const COMBO_ROW_RE = /^镜头\s*(\d+)\s*[/／]\s*F(\d+)\s*[（(]\s*([\d.]+)\s*-\s*([\d.]+)\s*s\s*[)）]\s*[：:]?\s*(.*)$/;

/**
 * 从中间分镜文本抽出「组合镜组」（组号 → 轨行）。
 * 分镜行没有 copyOf 槽（见文件头），故 boardCards 的最细粒度只能是**镜头行**。
 *
 * @param {string} text 引擎产出的中间分镜全文
 * @returns {Array<{shot:number, laneCount:number, lanes:Array<{lane:number,start:number,end:number,subject:(string|null)}>,
 *                  start:number, end:number}>}
 */
function _boardGrains(text) {
  const groups = new Map();
  for (const raw of String(text || '').split('\n')) {
    const m = raw.trim().match(COMBO_ROW_RE);
    if (!m) continue;
    const shot = Number(m[1]);
    const lane = Number(m[2]);
    const start = Number(m[3]);
    const end = Number(m[4]);
    // 行尾「中景拍A（over=B）」里的主体：取「拍」后到「（」前/RTL 的一段，取不到就是 null（不猜）
    const tail = String(m[5] || '');
    const sm = tail.match(/拍\s*([^\s（(]+)/);
    if (!groups.has(shot)) groups.set(shot, []);
    groups.get(shot).push({ lane, start, end, subject: sm ? sm[1] : null });
  }
  return [...groups.entries()].map(([shot, rows]) => {
    const lanes = rows.slice().sort((a, b) => a.lane - b.lane);
    return {
      shot,
      laneCount: lanes.length,
      lanes,
      start: Math.min(...lanes.map(l => l.start)),
      end: Math.max(...lanes.map(l => l.end)),
    };
  }).sort((a, b) => (a.start - b.start) || (a.shot - b.shot));
}

/**
 * 一致性核对：故事侧的颗粒归属 vs 中间分镜的镜头行。
 *
 * 比对口径（只比**可比**的）：
 *   · 按窗口起点配对（容差 TIME_EPS），不比镜头号（两套编号口径本就不同，见文件头）；
 *   · 每条副本轨在分镜里必须**恰好一行**：缺行 / 多行 / 撞号都算不一致，逐条写进 diff；
 *   · 卡片归属（copyOf）分镜侧没有槽位 ⇒ 不参与比对，缺口写进 boardCannotExpress；
 *   · 宏自己缺归属（轨没写 copyOf / copyOf 悬空）不是「两份产物矛盾」，单列进 grainGaps。
 *
 * 不做兜底：配对不上就是 diff，不「忽略这一组」、不「取第一个凑上」。
 *
 * @param {Array<object>} plan buildGrainPlan 的返回
 * @param {string} boardText 中间分镜全文
 * @returns {{storyCards:Array<object>, boardCards:Array<object>, consistent:boolean, diff:string[],
 *            grainGaps:string[], boardCannotExpress:string[]}}
 */
export function checkStoryBoardConsistency(plan, boardText) {
  const storyGroups = Array.isArray(plan) ? plan : [];
  const boardGroups = _boardGrains(boardText);
  const diff = [];
  const usedBoard = new Array(boardGroups.length).fill(false);

  storyGroups.forEach((b, gi) => {
    let best = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < boardGroups.length; i++) {
      if (usedBoard[i]) continue;
      const d = Math.abs(boardGroups[i].start - b.laneStart);
      if (d > TIME_EPS) continue;
      if (d < bestDiff) { best = i; bestDiff = d; }
    }
    if (best < 0) {
      diff.push(`故事侧 ${_t1(b.laneStart)}-${_t1(b.end)} 这一组（${b.lanes.map(l => 'F' + l.lane).join('、')}）`
        + '在中间分镜里找不到对应的组合镜行');
      return;
    }
    usedBoard[best] = true;
    const bg = boardGroups[best];
    const storyLanes = b.lanes.map(l => l.lane);
    const boardLanes = bg.lanes.map(l => l.lane);
    // 按「每条轨出现几次」比，而不是按集合比：宏自己就有两条同号轨时（组合本身退化），
    // 分镜侧同号两行是**如实复述**，不该被当成两份产物互相矛盾。
    const countIn = (arr, l) => arr.filter(x => x === l).length;
    const allLanes = [...new Set([...storyLanes, ...boardLanes])].sort((x, y) => x - y);
    const missing = allLanes.filter(l => countIn(storyLanes, l) > countIn(boardLanes, l));
    const extra = allLanes.filter(l => countIn(boardLanes, l) > countIn(storyLanes, l));
    const dup = extra.filter(l => countIn(boardLanes, l) > 1);
    const where = `镜头${bg.shot}（故事侧第 ${gi + 1} 组，${_t1(b.laneStart)}-${_t1(b.end)} 秒）`;
    if (missing.length) {
      diff.push(`${where}：故事侧有 ${storyLanes.length} 条轨（${storyLanes.map(l => 'F' + l).join('、')}），`
        + `分镜侧只有 ${boardLanes.length} 条（${boardLanes.map(l => 'F' + l).join('、')}）——缺 ${missing.map(l => 'F' + l).join('、')}`);
    }
    const extraOnly = extra.filter(l => !dup.includes(l));
    if (extraOnly.length) {
      diff.push(`${where}：分镜侧多出 ${extraOnly.map(l => 'F' + l).join('、')}（故事侧没有这条轨）`);
    }
    if (dup.length) {
      diff.push(`${where}：分镜侧 ${dup.map(l => 'F' + l).join('、')} 各出现不止一行（同一轨重复成镜）`);
    }
    if (Math.abs(bg.end - b.end) > TIME_EPS) {
      diff.push(`${where}：窗口尾不一致（故事侧 ${_t1(b.end)} 秒 / 分镜侧 ${_t1(bg.end)} 秒）`);
    }
  });

  boardGroups.forEach((bg, i) => {
    if (usedBoard[i]) return;
    diff.push(`分镜侧 镜头${bg.shot}（${_t1(bg.start)}-${_t1(bg.end)} 秒，${bg.lanes.map(l => 'F' + l.lane).join('、')}）`
      + '在故事侧没有对应的组');
  });

  // 宏自身缺归属的轨（不是两份产物不一致，是数据本身就缺）：单列出来，
  // 免得 consistent=true 被误读成「卡片归属都齐了」。
  const grainGaps = [];
  for (const b of storyGroups) {
    for (const u of (b.unresolved || [])) {
      grainGaps.push(u.reason === 'noCopyOf'
        ? `${_t1(b.laneStart)} 秒这一组的 F${u.lane} 没有指向任何一张卡（copyOf 缺失）`
        : `${_t1(b.laneStart)} 秒这一组的 F${u.lane} 指向的卡 ${u.card} 在宏里找不到对应动作（悬空引用）`);
    }
  }

  return {
    storyCards: storyGroups.map(b => ({
      at: b.at,
      laneStart: b.laneStart,
      end: b.end,
      group: b.group,
      laneCount: b.lanes.length,
      cardCount: b.cards.length,
      lanes: b.lanes,
      cards: b.cards.map(c => ({ card: c.card, label: c.label, lanes: c.lanes })),
      unresolved: b.unresolved,
    })),
    boardCards: boardGroups.map(bg => ({
      shot: bg.shot,
      laneStart: bg.start,
      end: bg.end,
      laneCount: bg.laneCount,
      lanes: bg.lanes,
    })),
    consistent: diff.length === 0,
    diff,
    // 宏自带的数据缺口（与 diff 不同：diff 是两份产物互相矛盾，这里是一份产物缺料）
    grainGaps,
    // 分镜行契约没有来源槽 ⇒ 卡片归属这一维分镜侧说不了。写在这里，
    // 免得「核对通过」被误读成「分镜也确认了卡片归属」。
    boardCannotExpress: ['copyOf'],
  };
}

export function macro_to_story(input) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：宏语言不能为空'], reasoning: {} };
  }

  // 第一段：宏 → 分镜（中间产物，供上层回填窗口2；沿用既有链路，行为不变）
  const r1 = translationEngine.convert('macro', 'storyboard', input);
  const intermediate = r1.output || '';

  // 第二段：宏 → 叙事事实 → 故事（确定性，与 2→1 的区块分支同源）
  const pr = parseBlocks(input);
  if (pr.ok && pr.blockData) {
    // 与 blockDataToStory 同一实现的两段（facts → render），拆开是为了让颗粒段能复用 facts
    // 已解析好的角色名/动词/宾语（不复制 reverse-parse 的命名表）。
    const facts = blockDataToFacts(pr.blockData);
    const story = facts ? renderStoryFromFacts(facts) : '';
    if (story.trim()) {
      // ★ 第48轮·A11：颗粒归属（哪一镜拍哪张卡）+ 双产物核对
      const plan = buildGrainPlan(pr.blockData, facts);
      const grain = _grainParagraph(plan);
      const consistency = checkStoryBoardConsistency(plan, intermediate);

      // ★ 本轮：追加器械白描括注（relation 已在 _cameraPhrase 内处理）
      const out = _appendSupportPhrase(grain ? `${story.trimEnd()}\n${grain}` : story, input);

      const trace = [
        ...(r1.reasoning.trace || []),
        { name: '解析区块', goal: 'parseBlocks（与 2→1 同一解析器）', summary: '通过' },
        { name: '事实抽取', goal: '场景/角色/事件流', summary: '通过' },
        { name: '确定性渲染', goal: 'facts → 故事文本', summary: '通过' },
      ];
      if (plan.length) {
        const laneN = plan.reduce((n, b) => n + b.lanes.length, 0);
        const cardN = plan.reduce((n, b) => n + b.cards.length, 0);
        const missN = plan.reduce((n, b) => n + b.unresolved.length, 0);
        trace.push({
          name: '颗粒归属',
          goal: 'copyOf/lane → 哪一镜拍哪张卡',
          summary: laneN === 0
            ? '无副本轨'
            : `${plan.length} 组 / ${laneN} 条轨 / ${cardN} 张卡`
              + (missN ? `｜⚠ ${missN} 条轨没有卡片归属（来源缺失）` : ''),
        });
        trace.push({
          name: '双产物一致性核对',
          goal: '故事颗粒 ↔ 中间分镜镜头行（按窗口起点配对，不比镜头号）',
          summary: consistency.consistent
            ? `一致（${consistency.storyCards.length} 组 / ${consistency.boardCards.length} 组镜头行）`
            : `⚠ ${consistency.diff.length} 处不一致：${consistency.diff.join('；')}`,
        });
      } else {
        // ★ 第91轮·09-U2：无副本宏的显式说明——此前 reasoning 在无轨时什么都不记，
        //   读者无法区分「宏本来就没写副本组」与「颗粒段漏了」（09 指导文件 §6 K1）。
        trace.push({
          name: '颗粒归属',
          goal: 'copyOf/lane → 哪一镜拍哪张卡',
          summary: '本宏无副本组（颗粒段为空属正常）',
        });
      }

      return {
        output: out,
        ok: true,
        errors: [],
        intermediate,
        // 双产物核对结果：不一致时在 diff 里逐条写清，不静默（registry 不透传此字段，
        // 故同时挂进 reasoning 的 ⚠ 步——推理面板会自动展开并高亮）
        consistency,
        reasoning: {
          mode: 'local-facts',
          procedure: { label: '宏 → 叙事事实 → 故事（reverse-parse，与 2→1 同源）' },
          trace,
          // 只在真有副本轨时把核对结果挂进 reasoning 顶层字段（trace 自第91轮·09-U2 起
          // 对无轨宏也记一行「本宏无副本组」——output 红线不变：故事文本逐字节不动）
          ...(plan.length ? { consistency } : {}),
        },
        analysis: r1.reasoning.analysis,
      };
    }
  }

  // 解析不出可叙事内容 ⇒ 显式失败（不退回剥字符串路径：那正是要消除的 10 字级产物）
  return {
    output: '',
    ok: false,
    errors: [
      '[local] 宏语言未解析出可叙事内容（场景/人物/字幕均为空）',
      pr.error || '',
      '提示：本地确定性叙事需要结构化区块（[场景]/[人物A]/[镜头]/[字幕]）；自由文本宏无法抽取事实。',
    ].filter(Boolean),
    intermediate,
    reasoning: r1.reasoning,
  };
}
