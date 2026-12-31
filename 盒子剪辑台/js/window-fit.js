// ============================================================================
// window-fit.js（第94轮 W3-A）—— 镜头窗口拟合的共享模块（单一实现，禁第二份副本）。
//
// 职责（一句一事）：
//   1. fitBeatEventsToWindow / fitBeatLinesToWindow：
//      第93轮从 translation-agent.js **逐字节**外提的单链拟合器（规则①~⑤原样）。
//   2. fitTimelineEvents：结构化事件（{t,dur,kind,minDur}）窗口拟合核心，
//      供 2→3 本地终检回压（W3-D）与 2→3 API 确定性回压（W4-D）共用。
//   3. chainSpanSeconds：未缩放链尾相对时长（= 拟合器算 k 的分子），判据与审计用。
//
// 单一真源声明：
//   · 动作自然时长下限 = actionNaturalCost(type) × 0.7（floor ≤ 0.4 保底）——
//     与第93轮拟合器同口径，数据只来自 js/time-cost.js，本模块不写字面量时长表。
//   · 窗口留白 0.3s、链尾回压保底 0.2s、walk/run 提速不缩时——全部沿用第93轮规则。
//
// ★ 第94轮说明：W1-A 战斗段预算原计划读本模块的 combatBeatBudget——实施时为避免
//   在规划器外再写一张「节拍偏移表」（会形成第二份时长真源），战斗段 3.0 字面量
//   **保持现状**，战斗链预算导出留待规划器自身声明表化的那一轮再做（见工单 W1-A.2）。
// ============================================================================

import { actionNaturalCost } from './time-cost.js?v=202612292140';

/**
 * 单链事件窗口拟合（第93轮实现**逐字节**外提，规则①~⑤不变）。
 * 规则①：不超窗（链尾 ≤ shotDur−0.3）逐字原样；
 * 规则②：超窗整体乘 k = avail / 链尾；
 * 规则③：动作缩时，下限 = 自然时长×0.7（且 min(d, …) 只托底不抬高）；
 * 规则④：walk/run 提速不缩时；
 * 规则⑤：下限仍装不下 ⇒ 从链尾回压偏移（间隔 ≥0.2s，≤20 轮）。
 * @param {Array<{t:number,s:string,raw?:string}>} events
 * @param {number} startT 镜头起始（秒）
 * @param {number} shotDur 镜头时长（秒）
 * @returns {string[]} 拟合后的动作行（e.raw 优先则逐字节原样）
 */
export function fitBeatEventsToWindow(events, startT, shotDur) {
    if (!Array.isArray(events) || events.length === 0) return [];
    const _emit = (e) => (e.raw != null ? e.raw : `${e.t.toFixed(1)}: ${e.s}`);
    if (typeof shotDur !== 'number' || !(shotDur > 0) || !(startT >= 0)) return events.map(_emit);
    const _durOf = (s) => {
      const dm = s.match(/\bdur=([\d.]+)/);
      if (dm) return parseFloat(dm[1]);
      if (/^(walk|run)\b/.test(s)) {
        const pm = s.match(/path=([-\d.,;]+)/);
        const sm = s.match(/speed=([\d.]+)/);
        if (pm && sm) {
          const pts = pm[1].split(';').map(p => p.split(',').map(Number));
          let len = 0;
          for (let i = 1; i < pts.length; i++) {
            len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
          }
          return len / (parseFloat(sm[1]) || 1);
        }
        return 2.0;                                          // path/speed 残缺时的保守兜底
      }
      return 0.3;                                            // face/remove 等位姿类摆位成本
    };
    const avail = Math.max(1.0, shotDur - 0.3);
    const _chainEnd = (rel, durs) => {
      let bi = 0;
      for (let i = 1; i < rel.length; i++) if (rel[i] + durs[i] > rel[bi] + durs[bi]) bi = i;
      return bi;
    };
    const rel0 = events.map(e => Math.max(0, e.t - startT));
    const dur0 = events.map(e => _durOf(e.s));
    const bi0 = _chainEnd(rel0, dur0);
    if (rel0[bi0] + dur0[bi0] <= avail) return events.map(_emit);   // 规则①
    const k = avail / (rel0[bi0] + dur0[bi0]);                       // 规则②
    const out = events.map((e, i) => {
      let s = e.s;
      if (/^(walk|run)\b/.test(s) && /speed=/.test(s) && /path=/.test(s)) {
        // 规则④：位移类提速不缩时
        s = s.replace(/speed=([\d.]+)/, (_, sp) =>
          `speed=${Math.max(1, Math.round((parseFloat(sp) / k) * 100) / 100)}`);
      } else if (/\bdur=([\d.]+)/.test(s)) {
        // 规则③：动作缩时，下限=自然时长×0.7
        const d = parseFloat(s.match(/\bdur=([\d.]+)/)[1]);
        const nat = actionNaturalCost(s.split(/\s+/)[0]);
        const floor = (nat != null) ? Math.max(0.4, nat * 0.7) : 0.4;
        // ★ 第93轮修正：下限只托底、不许把原 dur 抬高（Math.min(d, …)）——否则规划器默认
        //   短于自然下限×0.7 的动作（jump 1.5 < 2.0）在拟合时反被加长，越窗更重。
        const fitted = Math.min(d, Math.max(floor, d * k));
        s = s.replace(/\bdur=([\d.]+)/, `dur=${Math.round(fitted * 100) / 100}`);
      }
      return { t: startT + rel0[i] * k, s };
    });
    // 规则⑤：下限仍装不下 ⇒ 从链尾回压偏移
    let rel = out.map(e => e.t - startT);
    let durs = out.map(e => _durOf(e.s));
    let bi = _chainEnd(rel, durs);
    let overflow = (rel[bi] + durs[bi]) - avail;
    let guard = 0;
    while (overflow > 0.01 && guard++ < 20) {
      const minRel = bi > 0 ? rel[bi - 1] + 0.2 : 0;
      const cut = Math.min(overflow, Math.max(0, rel[bi] - minRel));
      if (cut < 0.005) break;
      rel[bi] -= cut;
      bi = _chainEnd(rel, durs);
      overflow = (rel[bi] + durs[bi]) - avail;
    }
    out.forEach((e, i) => { e.t = startT + rel[i]; });
    return out.map(_emit);
}

/** 动作行数组 → 事件列表 → 窗口拟合（第93轮：入场/战斗规划器共用同一拟合器，禁第二份实现）。
 *  不超窗时返回原始行字符串（逐字节零回归）；非时间行不拟合不吞。 */
export function fitBeatLinesToWindow(lines, startT, shotDur) {
  const arr = Array.isArray(lines) ? lines : [];
  const events = [];
  for (const l of arr) {
    const m = String(l).match(/^([\d.]+):\s*(.+)$/);
    if (!m) return arr;
    events.push({ t: parseFloat(m[1]), s: m[2], raw: l });
  }
  return fitBeatEventsToWindow(events, startT, shotDur);
}

/**
 * 结构化事件窗口拟合核心（第94轮 W3-A 新增；W3-D / W4-D 共用）。
 *
 * 与 fitBeatEventsToWindow 同一套规则（①不超窗原样 ②整体乘 k ③缩时下限
 * `minDur` ④移动类不缩时 ⑤链尾回压），但操作对象是结构化事件而非文本行：
 *   events: [{ t: 绝对秒, dur: number|null, kind: 'move'|'act'|'pose', minDur?: number }]
 *     · kind='move'（walk/run 等移动类）：不缩 dur（跨切点合法），t 参与 k 缩放；
 *     · dur=null 的 pose 类按 0.3s 摆位成本计；
 *     · minDur 缺省时取 0.4（调用方应传 `max(0.4, 自然×0.7)`）。
 *
 * 不修改入参；返回新数组（元素含调整后的 t/dur）。窗口外/无窗不拟合。
 *
 * @param {Array} events
 * @param {number} winStart 窗口起点（绝对秒）
 * @param {number} winEnd 窗口终点（绝对秒）
 * @returns {Array<{t:number,dur:number|null,kind:string,changed:boolean}>}
 */
export function fitTimelineEvents(events, winStart, winEnd) {
  const arr = Array.isArray(events) ? events : [];
  const out = arr.map(e => ({
    t: e.t, dur: (e.dur == null ? null : e.dur), kind: e.kind || 'act',
    minDur: (e.minDur == null ? 0.4 : e.minDur), changed: false,
  }));
  if (!(winEnd > winStart) || out.length === 0) return out;

  const _durOf = (e) => (e.dur != null ? e.dur : 0.3);
  const _chainEnd = (rel, durs) => {
    let bi = 0;
    for (let i = 1; i < rel.length; i++) if (rel[i] + durs[i] > rel[bi] + durs[bi]) bi = i;
    return bi;
  };

  const avail = Math.max(1.0, (winEnd - winStart) - 0.3);
  const rel0 = out.map(e => Math.max(0, e.t - winStart));
  const dur0 = out.map(_durOf);
  const bi0 = _chainEnd(rel0, dur0);
  if (rel0[bi0] + dur0[bi0] <= avail) return out;                 // 规则①：不超窗原样

  const k = avail / (rel0[bi0] + dur0[bi0]);                       // 规则②
  for (let i = 0; i < out.length; i++) {
    const e = out[i];
    if (e.kind === 'move') {                                       // 规则④：移动类不缩时
      e.t = winStart + rel0[i] * k;
      e.changed = Math.abs(e.t - arr[i].t) > 1e-9;
      continue;
    }
    if (e.dur != null) {                                           // 规则③：缩时，minDur 托底
      const fitted = Math.min(e.dur, Math.max(e.minDur, e.dur * k));
      if (Math.abs(fitted - e.dur) > 1e-9) { e.dur = Math.round(fitted * 100) / 100; e.changed = true; }
    }
    e.t = winStart + rel0[i] * k;
    if (Math.abs(e.t - arr[i].t) > 1e-9) e.changed = true;
  }
  // 规则⑤：minDur 仍装不下 ⇒ 从链尾回压偏移
  let rel = out.map(e => Math.max(0, e.t - winStart));
  let durs = out.map(_durOf);
  let bi = _chainEnd(rel, durs);
  let overflow = (rel[bi] + durs[bi]) - avail;
  let guard = 0;
  while (overflow > 0.01 && guard++ < 20) {
    const minRel = bi > 0 ? rel[bi - 1] + 0.2 : 0;
    const cut = Math.min(overflow, Math.max(0, rel[bi] - minRel));
    if (cut < 0.005) break;
    rel[bi] -= cut;
    out[bi].t = winStart + rel[bi];
    out[bi].changed = true;
    bi = _chainEnd(rel, durs);
    overflow = (rel[bi] + durs[bi]) - avail;
  }
  return out;
}

/**
 * 同镜多链共窗拟合（第94轮 W3-B 新增）——修复 E6「A/B 两链各自 k，跨角色相对时序被破坏」。
 *
 * 与逐链各调一次 fitBeatLinesToWindow 的区别：**所有链合并求同一个 k**，
 * 链内相对偏移与跨链相对偏移（如「B 反击应晚于 A 受击 0.6s」）按同一比例缩放，不漂移。
 *
 * 规则与单链拟合器一致（①全局链尾 ≤ avail 时全部原样；②超窗整体乘一个 k；
 * ③dur 下限 自然×0.7；④walk/run 提速不缩时；⑤下限仍装不下从链尾回压）。
 * 任一链含非时间行 ⇒ 全部原样返回（保守，不猜）。
 *
 * @param {Array<string[]>} chains 每链动作行数组（绝对时刻）
 * @param {number} startT 镜头起始
 * @param {number} shotDur 镜头时长
 * @returns {Array<string[]>} 与入参同构（不超窗时逐字节原样）
 */
export function fitBeatChainsToWindow(chains, startT, shotDur) {
  const arrs = (Array.isArray(chains) ? chains : []).map(a => (Array.isArray(a) ? a : []));
  if (arrs.length === 0) return arrs;
  // 链元素两态兼容：字符串行（`1.4: wave dur=1.68`）或事件对象（{t,s}，planSocialBeats 内部态）。
  const _item = (l) => {
    if (typeof l === 'string') {
      const m = l.match(/^([\d.]+):\s*(.+)$/);
      return m ? { t: parseFloat(m[1]), s: m[2], raw: l } : null;
    }
    if (l && typeof l === 'object' && typeof l.t === 'number' && l.s != null) {
      return { t: l.t, s: l.s, raw: (l.raw != null ? l.raw : null) };
    }
    return null;
  };
  const _emit = (e) => (e.raw != null ? e.raw : `${e.t.toFixed(1)}: ${e.s}`);
  // 守卫（与旧 _fitBeatEventsToWindow 一致）：无窗参数 ⇒ 不拟合，只做字符串化
  if (typeof shotDur !== 'number' || !(shotDur > 0) || !(startT >= 0)) {
    return arrs.map((a, c) => (typeof a[0] === 'string' ? a.slice() : a.map(_emit)));
  }
  const events = [];
  for (let c = 0; c < arrs.length; c++) {
    for (const l of arrs[c]) {
      const it = _item(l);
      if (!it) return arrs.map(a => a.slice());       // 保守：无法解析的元素出现即整体不拟合
      it.chain = c;
      events.push(it);
    }
  }
  if (events.length === 0) {
    // 原样返回：字符串链原样切片；事件对象链按 _emit 字符串化（与旧 _fitBeatEventsToWindow 一致）
    return arrs.map((a, c) => (typeof a[0] === 'string' ? a.slice() : a.map(_emit)));
  }
  const _durOf = (s) => {
    const dm = s.match(/\bdur=([\d.]+)/);
    if (dm) return parseFloat(dm[1]);
    if (/^(walk|run)\b/.test(s)) {
      const pm = s.match(/path=([-\d.,;]+)/);
      const sm = s.match(/speed=([\d.]+)/);
      if (pm && sm) {
        const pts = pm[1].split(';').map(p => p.split(',').map(Number));
        let len = 0;
        for (let i = 1; i < pts.length; i++) {
          len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
        }
        return len / (parseFloat(sm[1]) || 1);
      }
      return 2.0;
    }
    return 0.3;
  };
  const _chainEnd = (rel, durs) => {
    let bi = 0;
    for (let i = 1; i < rel.length; i++) if (rel[i] + durs[i] > rel[bi] + durs[bi]) bi = i;
    return bi;
  };
  const avail = Math.max(1.0, shotDur - 0.3);
  const rel0 = events.map(e => Math.max(0, e.t - startT));
  const dur0 = events.map(e => _durOf(e.s));
  const bi0 = _chainEnd(rel0, dur0);
  if (rel0[bi0] + dur0[bi0] <= avail) {
    // 规则①：全局不超窗原样（字符串链保 raw 逐字节；事件对象链按旧口径字符串化）
    return arrs.map((a, c) => (typeof a[0] === 'string' ? a.slice() : a.map(_emit)));
  }
  const k = avail / (rel0[bi0] + dur0[bi0]);                              // 规则②：全链共用一个 k
  const out = events.map((e, i) => {
    let s = e.s;
    if (/^(walk|run)\b/.test(s) && /speed=/.test(s) && /path=/.test(s)) {
      s = s.replace(/speed=([\d.]+)/, (_, sp) =>
        `speed=${Math.max(1, Math.round((parseFloat(sp) / k) * 100) / 100)}`);
    } else if (/\bdur=([\d.]+)/.test(s)) {
      const d = parseFloat(s.match(/\bdur=([\d.]+)/)[1]);
      const nat = actionNaturalCost(s.split(/\s+/)[0]);
      const floor = (nat != null) ? Math.max(0.4, nat * 0.7) : 0.4;
      const fitted = Math.min(d, Math.max(floor, d * k));
      s = s.replace(/\bdur=([\d.]+)/, `dur=${Math.round(fitted * 100) / 100}`);
    }
    return { t: startT + rel0[i] * k, s, chain: e.chain };
  });
  // 规则⑤：链尾回压（跨链找最晚者）
  let rel = out.map(e => e.t - startT);
  let durs = out.map(e => _durOf(e.s));
  let bi = _chainEnd(rel, durs);
  let overflow = (rel[bi] + durs[bi]) - avail;
  let guard = 0;
  while (overflow > 0.01 && guard++ < 20) {
    const minRel = bi > 0 ? rel[bi - 1] + 0.2 : 0;
    const cut = Math.min(overflow, Math.max(0, rel[bi] - minRel));
    if (cut < 0.005) break;
    rel[bi] -= cut;
    bi = _chainEnd(rel, durs);
    overflow = (rel[bi] + durs[bi]) - avail;
  }
  out.forEach((e, i) => { e.t = startT + rel[i]; });
  // 按链还原（链内保持原事件顺序）
  const res = arrs.map(() => []);
  out.forEach(e => { res[e.chain].push(`${e.t.toFixed(1)}: ${e.s}`); });
  return res;
}

/**
 * 终检回压核心（第94轮 W3-D / W4-D 共用）——只修「越出窗口」的事件，不做整体 k 缩放。
 *
 * 与 fitTimelineEvents 的区别：那是规划期拟合（整链按窗口预算缩放）；本函数是
 * 生成链**末端**的确定性兜底（连贯性自动修复推迟/插入动作后可能越窗，E8 实证）。
 * 只对越窗的非移动事件做两步：①压缩 dur（下限 minDur，默认 0.4）到窗内；
 * ②仍越 ⇒ 前移 t（不低于窗口起点）；镜太短连下限都装不下 ⇒ 不动（交上层门禁/判据）。
 * 移动类（kind='move'，walk/run 跨切点合法）不回压。
 *
 * @param {Array<{t:number,dur:number|null,kind?:string,minDur?:number}>} events 绝对时刻
 * @param {number} winStart 窗口起点
 * @param {number} winEnd 窗口终点
 * @returns {Array} 新数组（元素含 changed 标记；未越窗时全部 changed=false、值不变）
 */
export function clampEventsToWindow(events, winStart, winEnd) {
  const arr = (Array.isArray(events) ? events : []).map(e => ({ ...e }));
  if (!(winEnd > winStart) || arr.length === 0) return arr;
  const span = winEnd - winStart;
  const TOL = 0.05;
  const GAP = 0.2;                                       // 同链相邻事件最小间隔（与规则⑤同口径）
  const _durOf = (e) => (e.dur != null ? e.dur : 0.3);
  // 按时间序逐个修复（调用方应传**同一角色**的窗内事件——间隙下限才有意义）。
  // 每个越窗事件两步：①前移 t 保 dur（不早于「前一事件尾 + GAP」，保显式时长不被缩水）；
  // ②仍越 ⇒ 压缩 dur（下限 minDur），必要时再回压 t；镜太短连下限都装不下 ⇒ 放弃（交上层门禁）。
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (e.kind === 'move') continue;                     // 移动类跨切点合法，不回压
    if ((e.t - winStart) + _durOf(e) <= span + TOL) continue;
    const prevEnd = (() => {
      for (let j = i - 1; j >= 0; j--) {
        if (arr[j].kind === 'move') continue;
        return Math.max(0, (arr[j].t - winStart) + _durOf(arr[j]));
      }
      return 0;
    })();
    const floorRel = Math.min(prevEnd + GAP, Math.max(0, span - _durOf(e)));
    // ①前移优先（保 dur 原值）
    const wantRel = span - _durOf(e);
    if (wantRel < (e.t - winStart) - 1e-9 && wantRel >= floorRel - 1e-9) {
      e.t = winStart + wantRel;
      e.changed = true;
    }
    if ((e.t - winStart) + _durOf(e) <= span + TOL) continue;
    // ②压缩 dur（下限 minDur，只缩不抬）
    if (e.dur != null) {
      const target = Math.max(e.minDur != null ? e.minDur : 0.4, span - (e.t - winStart));
      const nd = Math.min(e.dur, Math.round(target * 100) / 100);
      if (nd < e.dur) { e.dur = nd; e.changed = true; }
    }
    // ③仍越 ⇒ 回压 t（同样不破间隙下限）
    if ((e.t - winStart) + _durOf(e) > span + TOL) {
      const newRel = Math.max(floorRel, span - _durOf(e));
      if (newRel < (e.t - winStart) - 1e-9) { e.t = winStart + newRel; e.changed = true; }
    }
  }
  return arr;
}

/**
 * 未缩放链尾相对时长（对已生成动作行求 `max(t_i + dur_i)`，t 以传入值为相对基准）。
 * 与拟合器的 `_durOf` 同口径（dur= 显式 / walk 由 path÷speed / 其余 0.3）。
 * 用途：判据与审计（核对「该镜在自然时长下需要多少秒」），不参与生成。
 * @param {string[]} lines 形如 `1.4: wave dur=1.68` 的动作行
 * @returns {number} 链尾相对秒（空数组/无时间行返回 0）
 */
export function chainSpanSeconds(lines) {
  const arr = Array.isArray(lines) ? lines : [];
  let span = 0;
  for (const l of arr) {
    const m = String(l).match(/^([\d.]+):\s*(.+)$/);
    if (!m) continue;
    const t = parseFloat(m[1]);
    const s = m[2];
    const dm = s.match(/\bdur=([\d.]+)/);
    let d;
    if (dm) d = parseFloat(dm[1]);
    else if (/^(walk|run)\b/.test(s)) {
      const pm = s.match(/path=([-\d.,;]+)/);
      const sm = s.match(/speed=([\d.]+)/);
      if (pm && sm) {
        const pts = pm[1].split(';').map(p => p.split(',').map(Number));
        let len = 0;
        for (let i = 1; i < pts.length; i++) {
          len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
        }
        d = len / (parseFloat(sm[1]) || 1);
      } else d = 2.0;
    } else d = 0.3;
    span = Math.max(span, t + d);
  }
  return span;
}
