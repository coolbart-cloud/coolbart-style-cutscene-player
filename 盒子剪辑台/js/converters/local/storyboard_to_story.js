/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/05-分镜转故事-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/storyboard_to_story.js — 分镜→故事（本地确定性算法）
 * 桥接现有 translationEngine.convert。
 *
 * ★ 第223轮 · P0-B 契约分裂修复（原「已知边界」已解除）：
 *   此前本文件自述「只吃全角冒号自由文本分镜，喂结构化五区块返回空串」，
 *   而 api 2→1 只吃「区块头」⇒ **同一份窗口 2 内容，在两种模式下必然有一端失败/降级**。
 *   现在按输入格式自适应（见下方两个分支），两侧契约统一为「**两者都吃**」。
 *
 * ★ 第227轮（A1）分支 1 升级为「事实层 + 确定性渲染」：
 *   旧 `blockDataToStory` 是字段直接拼句子（场景中文名丢失、氛围不读、动作不按时间排序）。
 *   现为 `blockDataToFacts` → `renderStoryFromFacts`（reverse-parse.js）。
 *
 * ★ 诚实边界（两种输入的**信息量不同**，故渲染策略不同，不是双口径）：
 *   · 分支 1（区块头）有结构化事实 ⇒ 走 facts 层，产出含场景/氛围/角色/时序动作/台词；
 *   · 分支 2（自由文本）**没有结构化事实**（只有一句描述文本）⇒ 只能做文本抽取
 *     （沿用 translationEngine 的 storyboardToStory），信息量上限低于分支 1。
 *   要两条都富叙事，需 LLM（api 模式）。
 *
 * ★ 第214轮 · 补 ok/errors 门禁（原实现不设 ok ⇒ 空产物被 registry 判成功 → 静默写空窗口）。
 *
 * ★ 第P0轮 · 补器械(support) 字段反向白描：
 *   reverse-parse.js 的 `_cameraPhrase` 已处理 relation（RELATION_CN_PHRASE），
 *   但 **support（器械）没有白描** ⇒ 宏/分镜里的 support=handheld 在反向翻译成故事时被整条丢弃。
 *   本文件在两个分支的产出末尾追加一句器械白描括注（relation 白描已由 _cameraPhrase 负责，
 *   此处不重复）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ★ 第48轮 · A07 · 2→1「折叠」的颗粒化（nid 优先）
 * ══════════════════════════════════════════════════════════════════════════
 * 【问题】2→1 是折叠：分镜有精确时间与镜头切分，故事是一句一句的叙述。
 *   旧路径（translationAgent.storyboardToStory）的折叠单位是**行**——一行一句。
 *   一张动作卡在分镜里可能被两个镜头各拍一次（跨镜），于是同一件事被写成两句：
 *   句数随「镜头数」膨胀，而不是随「动作卡数」。
 *
 * 【改法】折叠前先建**颗粒清单**（grain manifest），以动作卡的 nid 为颗粒身份：
 *   R1 颗粒识别：逐行扫描 `〔nid=…〕`，括号内按 `+` 切分，每个 id = 一个颗粒；
 *      去重、保持**首次出现顺序**；一行可以列任意多张卡（不假设上限）。
 *      两种形态 `〔nid=n001〕` / `〔nid=n001+n003〕` 走**同一条**解析路径，
 *      不依赖另一种形态何时上线。
 *   R2 一句话一颗粒：一张卡 = 一句。跨镜复拍的卡合并为一句，句数 = 颗粒数。
 *   R3 合并规则（确定，不随镜头顺序漂移）：
 *       · 句子正文 = 该卡**首次出现行**的原子在前，其后各取样行的原子按序补入，
 *         **逐原子去重**（完全相同的原子只保留一次，避免「挥手，挥手」）；
 *       · 时间窗 = 所有取样行的**并集** [min(起), max(止)]，只写进颗粒清单
 *         （`reasoning.grains[].window`），**不写进句子**——与无标注路径的散文口径一致
 *         （旧渲染器从不往故事里写秒数）；
 *       · 一张卡被多个镜头拍过时，各镜的**画面白描**都保留在同一句里：
 *         那不是两件事，是同一件事的两次取样。
 *   R4 不保底、不静默：
 *       · 全篇无 nid ⇒ 走原文路径，产出**逐字节不变**（红线），
 *         但 `reasoning.grainMode` 显式标为 `legacy-line-per-sentence`、`grains: []`，
 *         让上层看得见「这一份是行→句语义，不是卡→句语义」；
 *       · 有 nid 但另有未标注镜头行（混合）⇒ 照常产出，但把未标注行号写进 `errors`
 *         与 `reasoning.annotation.unlabeledRows`，并**不**把它们伪装成颗粒；
 *       · 某张卡的取样行全无正文 ⇒ 该卡不产出句子，写进 `errors`（不静默吞卡）。
 *
 * 【实现取径】不重写渲染器：把「每颗粒一行的合并分镜」交回同一个
 *   `translationEngine.convert('storyboard','story', …)`，因此
 *   景别/视角/运镜/距离的白描词表、角色代号映射、连接词轮转、场景前缀、
 *   字幕抽取、器械尾注全部沿用既有单一实现，本文件只负责「折叠单位」这一层。
 *   ⇒ 本文件零新增中文词表、零角色名硬编码、零动作词匹配。
 * ══════════════════════════════════════════════════════════════════════════
 */
import { translationEngine } from '../../translation-engine.js?v=202612292140';
import { parseBlocks, blockDataToStory, supportPhrase, stripInlineMachineLabels, hasBlockHead } from '../../converters/reverse-parse.js?v=202612292140';
import { matchSupportFromText } from '../../cinematic-grammar.js?v=202612292140';

/**
 * ★ 第91轮·09-U3：_supportPhrase 已迁入 reverse-parse.js 单一真源（supportPhrase 导出），
 *   本文件（05）改 import。09 指导文件 §6 K3：两份手抄副本收敛，迁移前后产物逐字节一致。
 */

/**
 * 对故事产出追加器械白描括注。
 * 若输入文本无 support 词（自由文本分镜）或 support= 字段（宏文本），原样返回。
 * @param {string} storyOut 故事产出
 * @param {string} sourceText 输入的分镜/宏文本（用于检测 support）
 */
function _appendSupportPhrase(storyOut, sourceText) {
  if (!storyOut || !storyOut.trim()) return storyOut;
  // 先试宏格式 support=xxx
  const m = String(sourceText || '').match(/\bsupport\s*=\s*([a-z_]+)/i);
  if (m) {
    const phrase = supportPhrase(m[1]);
    if (phrase) return `${storyOut.trimEnd()}\n${phrase}`;
  }
  // 再试自由文本分镜里的中文器械词
  const sid = matchSupportFromText(sourceText || '');
  if (sid) {
    const phrase = supportPhrase(sid);
    if (phrase) return `${storyOut.trimEnd()}\n${phrase}`;
  }
  return storyOut;
}

// ══════════════════════════════════════════════════════════════════════════
// 颗粒层（R1–R4）：nid 标注 → 颗粒清单 → 每颗粒一行的合并分镜
// ══════════════════════════════════════════════════════════════════════════

/** nid 值域：与宏 nid= / shots[].covers 同一值域（字母数字下划线连字符），不解释语义 */
const NID_TOKEN_RE = /^[\w-]+$/;

/** 每行取一个新正则（带 g 的 RegExp 有 lastIndex 状态，跨行复用会产生漏匹配） */
function _nidTagRe() {
  return /〔\s*nid\s*=\s*([^〕]*?)\s*〕/g;
}

/** 该行是否带 nid 标注（只判有无，不做解析） */
function _hasNidTag(s) {
  return /〔\s*nid\s*=/.test(String(s));
}

/**
 * R1：取一行里列出的全部 nid，保持括号内书写顺序，行内去重。
 * 两种形态同一条路径：括号内按 `+`（含全角＋）切分。
 * @returns {string[]}
 */
function _nidsInLine(line) {
  const ids = [];
  for (const m of String(line).matchAll(_nidTagRe())) {
    for (const raw of String(m[1]).split(/[+＋]/)) {
      const id = raw.trim();
      if (id && NID_TOKEN_RE.test(id) && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

/** 去掉一行里的 nid 标注（标注不属于叙事，绝不允许进故事正文） */
function _stripNidTags(line) {
  return String(line).replace(_nidTagRe(), '').replace(/[ \t]+$/, '');
}

/** 去掉全篇的 nid 标注（分支 1 用：区块解析器不认识 〔nid=…〕，不去掉会泄进场景/动作描述） */
function _stripAllNidTags(text) {
  return String(text).replace(_nidTagRe(), '').replace(/[ \t]+$/gm, '');
}

/**
 * 该行的时间窗 (起-止s)。取不到返回 null——不是每一行都必须带时间窗，
 * 但**只要有一行带**，该颗粒的窗口就按并集计（R3）。
 * @returns {{start:number,end:number}|null}
 */
function _rowWindow(line) {
  const m = String(line).match(/[（(]\s*(\d+(?:\.\d+)?)\s*[-~—–]\s*(\d+(?:\.\d+)?)\s*s?\s*[)）]/);
  if (!m) return null;
  const start = parseFloat(m[1]);
  const end = parseFloat(m[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { start, end };
}

/**
 * 取一行冒号之后的内容原子（`|` 与 `→` 都是分隔符，与渲染器同口径）。
 * 冒号优先取靠前的那个（全角/半角都认：半角行的叙事同样是一张卡的内容）。
 * @returns {string[]} 原子序列，无冒号返回 []
 */
function _atomsOfLine(line) {
  const s = _stripNidTags(line);
  const fw = s.indexOf('：');
  const hw = s.indexOf(':');
  const idx = fw >= 0 && (hw < 0 || fw < hw) ? fw : hw;
  if (idx < 0) return [];
  // ★ 第68轮（01号工单·A闸）：机器标签出口闸门（切原子侧）。整原子都是「键=值」的片段
  //   （3→2 回写链把「器械=…，关系=…，锚点=…」写成独立槽位段）不进原子清单。
  //   判断共用 reverse-parse 的 stripInlineMachineLabels（同一份判断，不许各写一份）；
  //   混在散文里的尾随标签（「… 锚点=手」）此处不动——那时结构不清，留给拼句出口（B闸）。
  return s.slice(idx + 1)
    .split(/[|→]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .filter((t) => stripInlineMachineLabels(t) !== '');
}

/** 镜头行判据（只用于「未标注行」的报告，不参与颗粒识别） */
function _isShotRow(line) {
  return /^\s*镜头\s*\d+\s*[（(]/.test(String(line));
}

/**
 * R1：建颗粒清单 + 合并分镜。
 *
 * @param {string} text 分镜原文
 * @returns {{mergedDoc:string, grains:object[], unlabeledRows:number[], labeledRows:number[], forms:{single:number,plus:number}}}
 */
function _buildGrains(text) {
  const lines = String(text).split('\n');
  const grains = [];
  const byId = new Map();
  const rowByIndex = new Map();
  const labeledRows = [];
  let singleTagRows = 0;
  let plusTagRows = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const nids = _nidsInLine(line);
    const isShot = _isShotRow(line);
    // 无关行（场景/字幕/[情感弧线]…）不参与折叠，原样保留
    if (!nids.length && !isShot) continue;

    const info = {
      index: i,
      lineNo: i + 1,
      nids,
      isShotRow: isShot,
      window: _rowWindow(line),
      atoms: nids.length ? _atomsOfLine(line) : [],
    };
    rowByIndex.set(i, info);
    if (nids.length) {
      labeledRows.push(info.lineNo);
      if (nids.length === 1) singleTagRows++;
      else plusTagRows++;
    }

    for (const nid of nids) {
      let g = byId.get(nid);
      if (!g) {
        g = { nid, order: grains.length + 1, rows: [], lineNos: [], window: null, atoms: [] };
        byId.set(nid, g);
        grains.push(g);
      }
      g.rows.push(info);
      g.lineNos.push(info.lineNo);
      // R3·时间窗：并集（跨镜重叠行的窗口合并后覆盖两次取样）
      if (info.window) {
        g.window = g.window
          ? { start: Math.min(g.window.start, info.window.start), end: Math.max(g.window.end, info.window.end) }
          : { start: info.window.start, end: info.window.end };
      }
      // R3·原子：首现行在前，后续取样行按序补入，逐原子去重
      for (const a of info.atoms) if (!g.atoms.includes(a)) g.atoms.push(a);
    }
  }

  // 每颗粒一行：镜头号按颗粒序重排，时间窗写并集
  // （镜头号/秒数都在冒号之前，渲染器只吃冒号之后的内容 ⇒ 重排对散文零影响）
  const _mergedRow = (g) => {
    const w = g.window;
    const head = w && Number.isFinite(w.start) && Number.isFinite(w.end)
      ? `镜头${g.order} (${w.start.toFixed(1)}-${w.end.toFixed(1)}s)`
      : `镜头${g.order}`;
    return `${head}：${g.atoms.join(' | ')}`;
  };

  const emitAt = new Map(); // 首次出现行的行索引 → 在此处展开的颗粒（多卡行按 nid 书写顺序）
  for (const g of grains) {
    const first = g.rows[0].index;
    if (!emitAt.has(first)) emitAt.set(first, []);
    emitAt.get(first).push(g);
  }

  // ★ 第64轮（05号工单 §6-2）：一行挂多张卡、卡之间没有可区分字段时，这一行只产一句。
  //   判据：同一首现行展开的多张卡，atoms 逐原子全等 ⇒ 渲染必然同文
  //   （行内每卡拿到的都是同一行 _atomsOfLine 的拷贝），读者只会读到 N 句只差
  //   连接词的话（工单 §2 的第 3、4 句「点头」×2 与第 13-15 句三连）。合并规则：
  //     · mergedDoc 该行只产一行，用首卡的镜头号；
  //     · manifest 里被并卡标 mergedInto=首卡nid，首卡标 mergedFrom=[其余nid]；
  //     · atoms 不全等（未来卡带独立主体标注等形态）不合并，保持每卡一句。
  //   跨行复拍不受影响——那是 R3 已处理的「同卡多取样」，不属于本条。
  const _mergeSameRowGrains = (sameRowGrains) => {
    const head = sameRowGrains[0];
    const identical = sameRowGrains.slice(1).every((g) =>
      g.atoms.length === head.atoms.length && g.atoms.every((a, k) => a === head.atoms[k])
    );
    if (!identical) return { emit: sameRowGrains, absorbed: [] };
    const absorbed = sameRowGrains.slice(1);
    head.mergedFrom = absorbed.map((g) => g.nid);
    for (const g of absorbed) g.mergedInto = head.nid;
    return { emit: [head], absorbed };
  };

  const outLines = [];
  const unlabeledRows = [];
  for (let i = 0; i < lines.length; i++) {
    const emit = emitAt.get(i);
    if (emit) {
      const m = emit.length > 1 ? _mergeSameRowGrains(emit) : { emit, absorbed: [] };
      for (const g of m.emit) outLines.push(_mergedRow(g));
      continue;
    }
    const info = rowByIndex.get(i);
    if (info && info.nids.length) continue; // 已并入其颗粒的首现行，跳过（不重复成句）
    if (info && info.isShotRow) unlabeledRows.push(info.lineNo); // 未标注镜头行：原样保留 + 上报
    outLines.push(lines[i]);
  }

  // 颗粒清单（给上层核对的唯一凭证）
  // ★ 第64轮（§6-2）：被行内合并的卡带 mergedInto，首卡带 mergedFrom，便于核对句数
  const manifest = grains.map((g) => {
    const shared = new Set();
    for (const row of g.rows) for (const nid of row.nids) if (nid !== g.nid) shared.add(nid);
    return {
      nid: g.nid,
      order: g.order,
      firstRow: g.rows[0].lineNo,
      rows: g.lineNos,
      samples: g.rows.length,
      crossShot: g.rows.length > 1,
      ...(g.mergedInto ? { mergedInto: g.mergedInto } : {}),
      ...(g.mergedFrom ? { mergedFrom: g.mergedFrom } : {}),
      window: g.window ? { start: g.window.start, end: g.window.end } : null,
      windowRule: 'union-of-samples: [min(起), max(止)]；不进句子',
      sharedRowsWith: [...shared],
      atoms: g.atoms,
    };
  });

  return {
    mergedDoc: outLines.join('\n'),
    grains: manifest,
    unlabeledRows,
    labeledRows,
    forms: { single: singleTagRows, plus: plusTagRows },
  };
}

// ══════════════════════════════════════════════════════════════════════════

export function storyboard_to_story(input) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：分镜脚本不能为空'], reasoning: {} };
  }
  const text = String(input);

  // ── 分支 1：区块头输入（结构化五区块 / 宏文本）────────────────────
  //   判据取**行首** `[xxx]`：自由文本分镜尾部也有 `[情感弧线]`/`[节奏]` 这类方括号行，
  //   若不做「行首 + 白名单」双重限定，会把自由文本分镜误判成区块头。
  //   区块头正则唯一真源 = reverse-parse.js `hasBlockHead`（第87轮 E5 收口，本地副本删除）。
  if (hasBlockHead(text)) {
    // ★ 第48轮 A07：区块格式里若混进了 〔nid=…〕 标注，剥掉再交给区块解析器。
    //   实测（s48-a07-verify (g)）：现有的行尾标注本来就被 parseBlocks/blockDataToStory 忽略，
    //   剥与不剥产出逐字节相同——这一步是防标注落在**会被读取的槽位**（场景 type 行、动作行）
    //   时的泄漏，不是修一个已观测到的缺陷。无标注时 blockText === text，与原实现完全一致。
    const sg = _hasNidTag(text) ? _buildGrains(text) : null;
    const blockText = sg ? _stripAllNidTags(text) : text;
    const pr = parseBlocks(blockText);
    if (pr.ok && pr.blockData) {
      const out = blockDataToStory(pr.blockData);
      if (out.trim()) {
        // ★ 追加器械白描括注（relation 已在 _cameraPhrase 内处理）
        const withSupport = _appendSupportPhrase(out, text);
        // ★ 第48轮 A07：区块格式的动作卡在 [人物X] 动作行上（宏 nid=），不在 〔nid=〕 标注上；
        //   本路径不做颗粒折叠，显式声明，避免上层误以为「这里也按卡成句」。
        return {
          output: withSupport,
          ok: true,
          errors: [],
          reasoning: {
            mode: 'local-blocks',
            procedure: { label: '区块解析 → 叙事事实 → 确定性渲染（reverse-parse，与 api 2→1 同源解析器）' },
            grainMode: sg ? 'blocks-with-nid-tags-stripped' : 'not-applicable',
            grains: sg ? sg.grains : [],
            grainCount: sg ? sg.grains.length : 0,
          },
        };
      }
    }
    return {
      output: '',
      ok: false,
      errors: ['[local] 区块解析未产出可叙事内容（场景/人物/字幕均为空）', pr.error || ''].filter(Boolean),
      reasoning: {},
    };
  }

  // ── 分支 2a：带 nid 标注的分镜 → 先折叠成颗粒，再逐卡成句 ──────────
  if (_hasNidTag(text)) {
    const gs = _buildGrains(text);
    const result = translationEngine.convert('storyboard', 'story', gs.mergedDoc);
    const out = result.output || '';

    const errors = [];
    if (gs.unlabeledRows.length) {
      errors.push(
        `[local] 分镜有 ${gs.unlabeledRows.length} 行镜头未带 nid 标注（行号 ${gs.unlabeledRows.join('、')}）：`
        + '这些行按「一行一句」参与叙事，与已标注行的「一张卡一句」不是同一语义，'
        + '颗粒清单（reasoning.grains）里不含它们，故句数会多于颗粒数。',
      );
    }
    const atomless = gs.grains.filter((g) => g.atoms.length === 0);
    for (const g of atomless) {
      errors.push(`[local] 卡 ${g.nid} 的取样行（行号 ${g.rows.join('、')}）冒号后没有可叙事内容：该卡未产出句子。`);
    }

    const reasoning = {
      mode: 'local-grains',
      // 与另两条路径同键：让上层只读一个字段就能判断本次是「卡→句」还是「行→句」
      grainMode: 'grains-per-card',
      procedure: {
        label: '分镜行 → 颗粒清单（nid 去重保序）→ 每卡一句折叠 → 确定性渲染（reverse-parse 同源渲染器）',
      },
      // 引擎内部 trace 保留：渲染器自己的步骤仍可见
      trace: (result.reasoning && result.reasoning.trace) || [],
      contract: (result.reasoning && result.reasoning.contract) || undefined,
      grainCount: gs.grains.length,
      grains: gs.grains,
      annotation: {
        forms: gs.forms,
        labeledRows: gs.labeledRows,
        unlabeledRows: gs.unlabeledRows,
      },
      // 折叠后的中间分镜（一颗粒一行）——折叠过程本身可核对
      grainStoryboard: gs.mergedDoc,
    };

    if (!out.trim()) {
      return {
        output: '',
        ok: false,
        errors: [...errors, '[local] 颗粒折叠后渲染为空（每卡一行仍无可叙事内容）'],
        reasoning,
      };
    }
    return { output: _appendSupportPhrase(out, text), ok: true, errors, reasoning };
  }

  // ── 分支 2b：全角冒号自由文本分镜（无 nid 标注，原有路径，逻辑零改动）──────
  const result = translationEngine.convert('storyboard', 'story', input);
  const out = result.output || '';
  if (!out.trim()) {
    return {
      output: '',
      ok: false,
      errors: [
        '[local] 本地规则引擎未产出故事（storyboard→story 结果为空）',
        '提示：本地算法期望「全角冒号的自由文本分镜」格式；若输入确是结构化五区块，请检查区块头是否写在行首。',
      ],
      reasoning: result.reasoning,
    };
  }
  // 追加器械白描括注
  const withSupport = _appendSupportPhrase(out, input);
  return {
    output: withSupport,
    ok: true,
    errors: [],
    // ★ 第48轮 A07：无标注 = 行→句语义。显式声明并给空清单，
    //   免得上层把「句数=行数」误读成「句数=卡数」（R4：不保底、不静默）。
    reasoning: {
      ...(result.reasoning || {}),
      grainMode: 'legacy-line-per-sentence',
      grains: [],
      grainCount: 0,
    },
  };
}
