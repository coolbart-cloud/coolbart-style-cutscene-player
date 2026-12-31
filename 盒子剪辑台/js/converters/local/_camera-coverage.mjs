/**
 * local/_camera-coverage.mjs — 动作→机位覆盖反查（Wave11 补漏后处理）
 *
 * 【要解决的问题】
 *   双人汇流组（group + F1~F4 副本）的机位副本是按组时长 D 的固定分数
 *   （0 / 0.25D / 0.5D / 0.75D）同尾叠层铺出来的，根本不看动作实际发生在第几秒。
 *   结果：某角色的动作起点落在「副本正对着另一个角色」的窗口里时，观众根本看不到
 *   这个动作——机位数学（combo-presets.applyRecipe）已经调好，不能改；
 *   本模块只做**纯文本补漏**：扫描所有动作节点，发现「动作起点没有任何相机对着本角色」
 *   时，在动作起点补一条 cut。
 *
 * 【覆盖时间线怎么建】
 *   相机事件（含 copyOf 副本行）按时间排序后，「后发生的事件覆盖先前」——这与播放期
 *   _orderCameraEvents 的 rank=100+lane（同尾叠层、后起镜压先起镜）一致：
 *     cut subject=X            → 覆盖 {X}
 *     cut subject=center / 无 subject → 全景 'all'（覆盖所有人，不补 cut）
 *     follow target=X           → 覆盖 {X}
 *     group/converge subjects=A,B → 覆盖 {A,B}（副本随后会逐条覆盖掉它）
 *     orbit center=...          → 环绕固定圆心，不当作覆盖任何角色 → 覆盖空集
 *     fade_in / fade_out        → 过渡，不改覆盖状态
 *     move / 未知类型            → 自由机位移动，不锁定角色 → 覆盖空集
 *   副本行（带 copyOf=）本身就是 cut/follow/orbit，按其 type 读 subject/target 即可，
 *   不需要从 group/lane 反推（copySpecToMacroLine 已把 subject= 写进行里）。
 *
 * 【补漏判定（对每个动作节点 [time, time+duration]）】
 *   取动作起点 time 处的 active coverage：
 *     · coverage='all' 或含本角色 id   → 已覆盖，跳过
 *     · 不含本角色：
 *         - 若 time 附近（±0.01s）**已经存在相机事件** → 这是导演已定的切点
 *           （哪怕切到了别人），不插竞争 cut（否则两个同刻 cut 互相顶，重跑震荡）；
 *           记 warning。
 *         - 否则 → 在 time 补一行 `cut shot=medium subject=<角色id>`。
 *
 * 【幂等 / 不动点】
 *   补的 cut 本身就是一条相机事件。重跑时：动作起点处的 coverage 已含本角色
 *   （由自己补的 cut 提供），且 time 附近已有事件 → 跳过。
 *   但补 cut 会把「原本覆盖别人的段」截断，可能让更晚的动作临时露出来；
 *   故本函数内部循环到不动点（最多 5 轮）：每轮只给仍未覆盖的动作补 cut，
 *   动作总数有限 ⇒ 必收敛。
 *
 * 【纪律】
 *   · 不硬编码任何预设名 / 角色名 / 动作类型——角色 id 全部来自 AST（characters[].id）。
 *   · 缺数据（解析失败 / 无镜头块）原样返回，不猜。
 *   · 不改 applyRecipe 的数学，只补漏。
 */

import { parseMacroLanguage } from '../../macro-system.js?v=202612292140';

/** 时间相等容差：动作时刻与相机事件时刻差在此内视为「同一切点」。 */
const SAME_TIME_EPS = 0.01;

/**
 * 把 group=/subjects= 的 "A,B" 串拆成 id 数组。
 * 解析失败/空 → null（调用方按「不改覆盖」处理，不猜）。
 */
function splitSubjects(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const arr = raw.split(',').map(s => s.trim()).filter(Boolean);
  return arr.length ? arr : null;
}

/**
 * 由一条相机事件 AST 推出它把 active coverage 改成什么。
 *
 * @param {object} ev parseCameraLine 产出的相机节点
 * @returns {Set<string>|'all'|null}
 *   'all'      = 全景（覆盖所有人）
 *   Set<id>    = 覆盖这几个角色
 *   null       = 过渡/不改变当前覆盖（fade_in/fade_out）
 */
function coverageAfterEvent(ev) {
  switch (ev.type) {
    case 'cut':
    case 'shot': {
      // subject=center 或缺 subject → 全景；否则只覆盖 subject 这一个角色。
      // over=X（过肩）只是机位站位，X 的肩在画里但脸不拍，不算覆盖 X 的动作。
      if (ev.subject && ev.subject !== 'center') return new Set([ev.subject]);
      return 'all';
    }
    case 'follow':
      // follow target=X：动态跟拍 X。无 target 不猜，保持现状。
      return ev.target ? new Set([ev.target]) : null;
    case 'group':
    case 'converge': {
      // 组主镜头：覆盖所有成员。副本行随后逐条覆盖掉它。
      const subs = splitSubjects(ev.subjects) || splitSubjects(ev.group);
      return subs ? new Set(subs) : null;
    }
    case 'orbit':
      // 环绕固定圆心，不拍某个角色的动作 → 谁都不覆盖。
      return new Set();
    case 'fade_in':
    case 'fade_out':
      // 淡入淡出是过渡，不改变「当前在拍谁」。
      return null;
    default:
      // move / 未知：自由机位移动，不锁定角色 → 谁都不覆盖。
      return new Set();
  }
}

/**
 * 由全部相机事件 AST 构建「覆盖时间线」分段表。
 *
 * 分段 contiguous：[{start, end, coverage}]，coverage 为 'all' 或 Set<id>。
 * 同刻事件排序：非副本（无 copyOf）先处理，副本后处理——这样副本在同刻压过组主行，
 * 与播放期 rank=100+lane 的叠层一致。
 *
 * @param {Array<object>} cameraEvents macro.camera
 * @returns {Array<{start:number,end:number,coverage:(Set<string>|'all')}>}
 */
function buildCoverageSegments(cameraEvents) {
  const evs = cameraEvents.slice().sort((a, b) => {
    const ta = Number.isFinite(a.time) ? a.time : 0;
    const tb = Number.isFinite(b.time) ? b.time : 0;
    if (Math.abs(ta - tb) > 1e-6) return ta - tb;
    // 同刻：非副本（0）排在副本（1）前，副本后处理 ⇒ 副本赢。
    const aCopy = a.copyOf ? 1 : 0;
    const bCopy = b.copyOf ? 1 : 0;
    return aCopy - bCopy;
  });

  let coverage = new Set(); // 开场前：谁都没在拍
  let curStart = -Infinity;
  const segs = [];
  for (const ev of evs) {
    const t = Number.isFinite(ev.time) ? ev.time : 0;
    const next = coverageAfterEvent(ev);
    // 关闭上一段（从 curStart 到 t），用旧 coverage。
    if (t > curStart) segs.push({ start: curStart, end: t, coverage });
    if (next !== null) coverage = next; // null = 过渡，保持现状
    curStart = t;
  }
  segs.push({ start: curStart, end: Infinity, coverage });
  return segs;
}

/** 取时刻 t 落在哪个覆盖段。分段按时间连续递增，线性扫描即可（事件数很小）。 */
function coverageAt(segs, t) {
  let cov = segs.length ? segs[0].coverage : new Set();
  for (const s of segs) {
    if (t >= s.start && t < s.end) return s.coverage;
    if (t >= s.end) cov = s.coverage; // 越过本段，记住本段 coverage（兜底尾段）
  }
  return cov;
}

/** 判断 coverage 是否覆盖角色 id：'all' 算覆盖所有人；Set 需含该 id。 */
function covers(coverage, charId) {
  if (coverage === 'all') return true;
  return coverage instanceof Set && coverage.has(charId);
}

/** 把秒数格式成宏行时间头：整数不带 .0，小数最多 2 位（与 combo-presets 的 r2 一致）。 */
function fmtTime(t) {
  const r = Math.round(t * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

/**
 * 把若干新镜头行按时间合并进现有 [镜头] 块，保持时间有序。
 * （与 _nid-group.insertCameraLines 同一模式：只动 [镜头] 块内部行序，
 *  其余块逐字节保留；独立一份避免从 _nid-group 导出造成耦合。）
 */
function insertCameraLines(macroText, newLines) {
  const lines = String(macroText).split('\n');
  let camStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\[镜头\]/.test(lines[i].trim())) { camStart = i; break; }
  }
  if (camStart < 0) return macroText; // 无镜头块（异常），原样返回

  let camEnd = lines.length;
  for (let i = camStart + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^\[[^\]]+\]/.test(t)) { camEnd = i; break; }
    if (/^#/.test(t)) { camEnd = i; break; } // 尾部诊断注释不属于镜头块
  }

  const existingCamLines = lines.slice(camStart + 1, camEnd).filter(l => l.trim());
  const allCamLines = [...existingCamLines, ...newLines];
  const timeOf = (line) => {
    const m = line.match(/^(\d+(?:\.\d+)?)\s*:/);
    return m ? parseFloat(m[1]) : 0;
  };
  allCamLines.sort((a, b) => timeOf(a) - timeOf(b));

  const head = lines.slice(0, camStart + 1);
  const tail = lines.slice(camEnd);
  return [...head, ...allCamLines, ...tail].join('\n');
}

/**
 * 单轮补漏：解析宏 → 建覆盖时间线 → 找出未被覆盖的动作 → 产出待插 cut 行。
 * 返回 { text, inserted, warnings, converged }。
 */
function onePass(macroText) {
  const warnings = [];
  if (!macroText || !String(macroText).trim()) {
    return { text: macroText, inserted: [], warnings };
  }
  let macro;
  try {
    macro = parseMacroLanguage(macroText);
  } catch {
    // 解析失败不破坏原产物（与 injectGroupCopiesIntoMacro 同口径）
    return { text: macroText, inserted: [], warnings };
  }

  const camEvents = macro.camera || [];
  const segs = buildCoverageSegments(camEvents);
  // 所有相机事件时刻，用于「动作起点是否落在已定切点上」判定。
  const eventTimes = camEvents
    .map(e => (Number.isFinite(e.time) ? e.time : null))
    .filter(x => x !== null);

  const inserted = [];
  for (const ch of (macro.characters || [])) {
    if (ch.visible === false) continue;
    const cid = ch.id;
    for (const a of (ch.actions || [])) {
      const t = a.time;
      if (!Number.isFinite(t)) continue;
      const cov = coverageAt(segs, t);
      if (covers(cov, cid)) continue; // 已覆盖，跳过

      // 动作起点附近已有相机事件 → 这是导演已定的切点，不插竞争 cut（防同刻双 cut 震荡）。
      const onExisting = eventTimes.some(et => Math.abs(et - t) <= SAME_TIME_EPS);
      if (onExisting) {
        warnings.push({
          time: t, char: cid, type: a.type, key: 'camera_coverage',
          reason: 'action_on_existing_cut_point',
          detail: `动作 ${cid}@${fmtTime(t)}（type=${a.type}）起点处 active camera 未拍本角色，`
            + `但该时刻已有相机事件（导演已定切点），不插入竞争 cut`,
        });
        continue;
      }
      inserted.push(`${fmtTime(t)}: cut shot=medium subject=${cid}`);
    }
  }

  if (!inserted.length) return { text: macroText, inserted: [], warnings };
  const text = insertCameraLines(macroText, inserted);
  return { text, inserted, warnings };
}

/**
 * 宏文本后处理入口：确保每个动作节点的起点都有相机对着本角色。
 *
 * 内部循环到不动点（最多 5 轮）：补 cut 会截断旧覆盖段，可能让更晚的动作临时露出；
 * 每轮只补仍未覆盖的动作，动作总数有限 ⇒ 必收敛。收敛不了（>5 轮）记 warning。
 *
 * @param {string} macroText 已标注 nid / 已注入 group+副本 的宏文本
 * @returns {{text:string, warnings:Array}}
 */
export function ensureCameraCoverageForAllActions(macroText) {
  const allWarnings = [];
  let text = macroText;
  let rounds = 0;
  for (;;) {
    const { text: next, inserted, warnings } = onePass(text);
    allWarnings.push(...warnings);
    if (!inserted.length) break;
    text = next;
    rounds++;
    if (rounds >= 5) {
      allWarnings.push({
        time: 0, char: '-', type: '-', key: 'camera_coverage',
        reason: 'not_converged',
        detail: `机位覆盖补漏 5 轮仍未收敛（最后一轮仍插了 ${inserted.length} 条 cut），`
          + `停止以防死循环；请人工检查`,
      });
      break;
    }
  }
  return { text, warnings: allWarnings };
}
