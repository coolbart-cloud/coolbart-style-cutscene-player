/**
 * storyboard-text-ir.js — 分镜文本 ↔ 结构化 IR（第233轮新增）
 *
 * 存在理由（实测，不是设计想象）：
 *   `parseBlocks`（reverse-parse.js）只认**区块头**格式（`[场景]` / `[人物A]` / `[镜头]`），
 *   而生成器产出的分镜是**自由文本**格式：
 *     ```
 *     [场景] castle | 夜晚
 *     镜头1 (0.0-3.0s)：远景·俯视 | 攻击（A攻击、B受击） → 固定机位
 *     镜头2 (3.0-6.0s)：大远景·俯视 | 闪避（A闪避） → 拉镜
 *     <空行>
 *     [情感弧线] 冲突/对抗 → 紧张升级
 *     [节奏] standard
 *     [总时长] 6s
 *     ```
 *   实测 `parseBlocks(该文本).ok = false` ⇒ 自由文本分镜**无法结构化**，
 *   这是「story→macro / macro→story 只能靠文本往返」的根因（B2 前置）。
 *
 * ★ 行形态不是猜的：`Q233-storyboard-shapes.mjs` 对 6 段故事的真实产出做了全量普查，
 *   得到 4 类行（段头带值 / 镜头行 / 空行 / 元信息行），本文件的 block 种类与之一一对应。
 *   `raw` 是**兜底但不是垃圾桶**：真实产出必须 0 个 raw，由守卫断言。
 *
 * ★ 逐字节保真边界（**声明**，不是"尽量"）：
 *   · 生成器产出的文本：`render(parse(x)) === x` **逐字节**（守卫 G1 断言）；
 *   · 手写旧格式的时间写法（`0-3s` vs `0.0-3.0s`）：会**归一成一位小数** ——
 *     因为解析后只保留数值，渲染统一用 `toFixed(1)`。语义等价，写法归一（守卫 G3 断言语义）。
 *   除此之外不丢任何字段（含 fmt3/fmt4 的 angle/distance 段）。
 */

import { parseShotLine, parseSubtitleLine } from '../translation-agent.js?v=202612292140';

export const STORYBOARD_IR_VERSION = 1;

/** 段头：`[场景] castle | 夜晚` / `[情感弧线] 冲突/对抗 → 紧张升级`（**单行**，带可选值） */
const SECTION_RE = /^\[([^\]]+)\]\s*(.*)$/;

const num = (v) => (typeof v === 'number' ? v : Number(v));

/**
 * 分镜文本 → IR。**不抛异常**：任何无法识别的行原样进 `raw` 块（保留内容，不静默丢弃）。
 * @param {string} text
 * @returns {{version:number, blocks:Array}}
 */
export function storyboardTextToIR(text) {
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const blocks = [];
  const shotTimes = [];

  for (const rawLine of src.split('\n')) {
    const line = rawLine.replace(/\s+$/, '');

    if (line.trim() === '') { blocks.push({ kind: 'blank' }); continue; }

    // 1) 镜头行（复用单一真值解析器，不另写正则）
    const shot = parseShotLine(line.trim());
    if (shot) {
      shotTimes.push({ start: shot.startT, end: shot.endT });
      blocks.push({
        kind: 'shot',
        no: num(shot.shotNo),
        start: num(shot.startT),
        end: num(shot.endT),
        fmt: shot.fmt,
        shotType: shot.shotType,
        view: shot.inlineView || '',
        angleStr: shot.angleStr || '',
        distanceStr: shot.distanceStr || '',
        desc: shot.desc || '',
        trajectory: shot.trajectory || '',
      });
      continue;
    }

    // 2) 字幕行：两种形态必须分开，否则往返会把**推导值**当成**事实**。
    //    ① `字幕："你好"，"再见"` —— 原文**没有时间**，时间是 parseSubtitleLine 依镜头时段
    //       推导出来的（实测 0.8999999999999999）⇒ 若按"事实"存，往返后会写出这个浮点。
    //       故存成 `subtitle-group`（只留文本数组 + timeDerived 标记），渲染回原形态。
    //    ② `3.0: 英雄 "你好"` —— 显式时间，按事实存。
    if (/^字幕\s*[:：]/.test(line.trim())) {
      const texts = [];
      for (const m of line.matchAll(/[""「]([^""」]+)[""」]/g)) texts.push(m[1]);
      if (texts.length) { blocks.push({ kind: 'subtitle-group', texts, timeDerived: true }); continue; }
    }
    const subs = parseSubtitleLine(line.trim(), shotTimes);
    if (subs && subs.length) {
      for (const s of subs) {
        blocks.push({ kind: 'subtitle', time: num(s.time), speaker: s.speaker || '', text: s.text || '' });
      }
      continue;
    }

    // 3) 段头（单行带值）
    const sec = line.trim().match(SECTION_RE);
    if (sec) { blocks.push({ kind: 'section', name: sec[1].trim(), value: (sec[2] || '').trim() }); continue; }

    // 4) 其余原样保留（不丢、不猜）
    blocks.push({ kind: 'raw', text: line });
  }

  return { version: STORYBOARD_IR_VERSION, blocks };
}

/**
 * ★ 第48轮·A06：文本侧**结构上承载不了**、必须上报而不是静默丢的 IR 字段。
 *
 * 判准引 `CLI手册/13-分镜格式契约.md`（不是"另一个实现怎么写"）：
 *   · §2.1 自然语言分镜行只有 4 个槽：`镜头N` / `(起-止s)` / `景别·角度` / `| 描述` / `→ 运镜`
 *     —— 行级没有"任意元数据"位置；
 *   · §2.2 结构化分镜 = 区块 + 键值对 + 人物动作行，镜头行是 `时间: 类型 键=值…`，
 *     键集由 9-宏语言完整语法规范 定死，同样没有 covers 的位置；
 *   · §2.3 的机读载体是 `<!-- shot: {json} -->`，但本仓库解析链不读 HTML 注释
 *     （`parseShotLine` 只认 `镜头N (...)`，`_parseStructuredStoryboard` 只认区块+键值对）
 *     ⇒ 写进注释是"有格式、无消费者"，等于换一种方式丢。
 * ⇒ 结论：`covers` 在两种形态里都没有槽位。不许静默丢，改为随返回值上报。
 */
const TEXT_UNEXPRESSIBLE_KEYS = Object.freeze(['covers']);

/**
 * 递归扫描 IR 里"文本侧承载不了的字段"。
 * 返回 `{ names, detail }`：names 是去重后的字段名（如 `['covers']`），
 * detail 是逐处路径（如 `shots[0].covers`），供人定位。
 * @param {*} ir
 * @returns {{names:string[], detail:string[]}}
 */
function scanUnrenderable(ir) {
  const names = [];
  const detail = [];
  const seen = new Set();
  const push = (name, pathStr) => {
    detail.push(pathStr);
    if (!seen.has(name)) { seen.add(name); names.push(name); }
  };
  const walk = (node, pathStr, depth) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], `${pathStr}[${i}]`, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const p = pathStr ? `${pathStr}.${k}` : k;
      if (TEXT_UNEXPRESSIBLE_KEYS.includes(k)) push(k, p);
      if (v && typeof v === 'object') walk(v, p, depth + 1);
    }
  };
  walk(ir, '', 0);
  return { names, detail };
}

/**
 * 统一返回信封。形状与 storyboard-ir.js 的同名渲染器 `{ok,output,errors,notes}` **同构**
 * （多两键 `unexpressible` / `unexpressibleDetail`），调用方换实现不用改读法。
 */
function envelope(ok, output, errors, scanned) {
  const names = scanned.names.slice();
  const notes = names.map(n => n === 'covers'
    ? 'covers：本镜覆盖的动作卡 id 列表，13 契约的自由文本/结构化分镜均无槽位，未写入分镜文本'
    : `${n}：13 契约无对应槽位，未写入分镜文本`);
  return {
    ok, output, errors, notes,
    unexpressible: names,
    unexpressibleDetail: scanned.detail.slice(),
  };
}

/** 未知 kind 的上报登记（只登记，不改 blocks；同一 kind 只记一次名字，路径逐处记）。 */
function collectUnknownKind(scanned, b, idx) {
  const name = `unknown-kind:${b.kind}`;
  if (!scanned.names.includes(name)) scanned.names.push(name);
  scanned.detail.push(`blocks[${idx}].kind=${b.kind}`);
}

/**
 * IR → 分镜文本。按 blocks 顺序还原，空行也来自 blocks（否则逐字节对不上）。
 *
 * ★ 第48轮·A06 两处行为（其余路径逐字节不变）：
 *   ① **lane 保真**：组合镜行的形态是 `镜头N/Fk (起-止s)：…`（真源：translation-agent.js
 *      `macroToStoryboard` 的汇流组展开）。IR 的 shot 块若带 `lane`，本渲染器写 `/F{lane}`；
 *      不带就不写 —— lane 只从 IR 来，不从镜头号/序号推导，绝不凭空造。
 *      （13 §2.1 未定义 `/F` 槽位，故这是"IR 给了才写"，不是新增语法。）
 *   ② **不可表达量显式上报**：IR 里出现 `covers` 时不再静默丢，返回信封带
 *      `unexpressible:['covers']`。为了不破坏既有 string 契约：
 *        · 无不可表达量 → 仍返回 **string**（Q233 G1/R1/R4 的逐字节与 === 断言不变）；
 *        · 有不可表达量 → 返回**信封**（output 仍是同一段文本，另有清单）；
 *        · `options.report === true` → 强制返回信封（即使清单为空，便于探针/自检）。
 *
 * @param {object} ir IR（`{version, blocks}`）
 * @param {{report?:boolean}} [options]
 * @returns {string|{ok:boolean, output:string, errors:string[], notes:string[],
 *                   unexpressible:string[], unexpressibleDetail:string[]}}
 */
export function irToStoryboardText(ir, options) {
  const wantEnvelope = !!(options && options.report === true);
  const scanned = scanUnrenderable(ir);

  // ── 非行块 IR：不静默返回空串 ───────────────────────────────
  // 典型踩坑：api 侧（storyboard-ir.js）的 shots/characters 形态 IR 被喂进本渲染器，
  // 改前直接 `return ''` —— 整份分镜凭空消失、零告警。现在点名拒绝。
  if (!ir || !Array.isArray(ir.blocks)) {
    const foreign = !!ir && typeof ir === 'object'
      && (Array.isArray(ir.shots) || Array.isArray(ir.characters) || Array.isArray(ir.beats) || (ir.scene && typeof ir.scene === 'object'));
    // 空/无效输入仍按改前语义返回空串（Q233 R4）；但只要它"看起来是别的 IR"或带了
    // 不可表达量，就必须说明白，不能当作"没有分镜"。
    if (!foreign && scanned.names.length === 0 && !wantEnvelope) return '';
    const errors = ['IR 不是行块 IR（缺 blocks[]）：本渲染器只认 {version, blocks}（13 §2.1 自由文本），'
      + '未渲染任何内容'];
    return envelope(false, '', errors, scanned);
  }

  const out = [];
  for (let idx = 0; idx < ir.blocks.length; idx++) {
    const b = ir.blocks[idx];
    switch (b.kind) {
      case 'blank': out.push(''); break;
      case 'section': out.push(b.value ? `[${b.name}] ${b.value}` : `[${b.name}]`); break;
      case 'subtitle': out.push(`${b.time}: ${b.speaker} "${b.text}"`); break;
      // 原文无时间的字幕组：按原形态还原（时间本来就是推导值，写出来反而是编造）
      case 'subtitle-group': out.push(`字幕：${(b.texts || []).map(t => `"${t}"`).join('，')}`); break;
      case 'raw': out.push(b.text); break;
      case 'shot': {
        // ★ A06·lane：只认「正数 / 非空字符串」，其余（0、null、NaN、对象）一律不写，
        //   避免把"无车道"渲染成 `/F0`。不设上界（宏 lane 不写死数量）。
        const lane = b.lane;
        const laneTag = (typeof lane === 'number' && Number.isFinite(lane) && lane > 0) ? `/F${lane}`
          : (typeof lane === 'string' && lane.trim() !== '') ? `/F${lane.trim()}`
            : '';
        const head = `镜头${b.no}${laneTag} (${num(b.start).toFixed(1)}-${num(b.end).toFixed(1)}s)：`;
        const shotPart = b.view ? `${b.shotType}·${b.view}` : b.shotType;
        const traj = b.trajectory ? ` → ${b.trajectory}` : '';
        if (b.fmt === 4) out.push(`${head}${shotPart} | ${b.angleStr} | ${b.distanceStr} | ${b.desc}${traj}`);
        else if (b.fmt === 3) out.push(`${head}${shotPart} | ${b.angleStr} | ${b.desc}${traj}`);
        else if (b.fmt === 2) out.push(`${head}${shotPart} | ${b.desc}${traj}`);
        else out.push(`${head}${shotPart}，${b.desc}`);
        break;
      }
      default:
        // 未知 kind 改前直接跳过 = 同一类静默丢失，一并上报（不改 blocks 本身）。
        collectUnknownKind(scanned, b, idx);
        break;
    }
  }
  const output = out.join('\n');
  if (wantEnvelope || scanned.names.length) return envelope(true, output, [], scanned);
  return output;
}

/** 便捷统计（守卫/探针用）：块种类计数 + 镜头数 */
export function summarizeIR(ir) {
  const byKind = {};
  for (const b of (ir && ir.blocks) || []) byKind[b.kind] = (byKind[b.kind] || 0) + 1;
  return { total: (ir && ir.blocks || []).length, byKind, shots: byKind.shot || 0 };
}
