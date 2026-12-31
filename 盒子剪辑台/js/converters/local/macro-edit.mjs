/**
 * local/macro-edit.mjs — 宏增量编辑（第68轮·03号工单落地）
 * ============================================================
 * 为什么存在：用户改一镜的时长，只希望那一镜之后的时间轴平移。全量重算整段宏
 *   也能得到同一产物（实测：改第2镜+2秒，32行里行体变0行、仅首列变），但产物
 *   越长，用户核对「除了那镜还有没有别的变化」的成本越高。本模块把「改一镜」
 *   的代价限制在那一段。
 *
 * 三条硬约束（工单 §3 / §7）：
 *   ① 定位用**行体**（首列冒号之后的全部字节），不用行号、不用镜号——行体是从
 *      产物里读出来的，与产物天然同步，v2 §7 担心的「定位依据漂移」不存在。
 *   ② 行体命中必须**恰一次**；0 次或多次都报定位失败，绝不猜（改错镜比慢更坏）。
 *   ③ 只改首列，行体一个字节不动——下游（nid、anchor、lane）读的都是行体。
 *
 * 口径：首列数字格式与 storyboard-ir.js 的 fmtNum 同口径（整数不带小数点，
 *   非整数四舍五入到两位、不补零），平移后旧行能被 parseCameraLine/parseActionLine
 *   原样读回。空行、注释行、非「数字:」行原样保留。
 */

/**
 * 从锚行起，把每一宏行的首列时间平移 deltaSec 秒。
 *
 * @param {string} macroText 宏文本（2→3 或 1→3 产物）
 * @param {string} anchorLineBody 锚行**行体**（首列冒号之后的全部内容，前后空白不敏感）
 * @param {number} deltaSec 平移秒数（可为负，但平移后出现负首列时整体拒绝）
 * @returns {{ok:boolean, output?:string, shifted?:number, anchorLine?:number,
 *            reason?:string, hits?:number}}
 */
export function shiftMacroFrom(macroText, anchorLineBody, deltaSec) {
  const text = String(macroText ?? '');
  const anchor = String(anchorLineBody ?? '').trim();
  const delta = Number(deltaSec);
  if (!text.trim()) return { ok: false, reason: 'empty-input' };
  if (!anchor) return { ok: false, reason: 'empty-anchor' };
  if (!Number.isFinite(delta) || delta === 0) return { ok: false, reason: 'bad-delta' };

  const lines = text.split('\n');
  const colRe = /^(\d+(?:\.\d+)?)\s*:\s*(.*)$/;

  // ① 行体定位：必须恰一次
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(colRe);
    if (m && m[2].trim() === anchor) hits.push(i);
  }
  if (hits.length === 0) return { ok: false, reason: 'anchor-not-found', hits: 0 };
  if (hits.length > 1) return { ok: false, reason: 'anchor-ambiguous', hits: hits.length };
  const startIdx = hits[0];

  // ② 从锚行起平移首列；行体逐字节保留
  const out = lines.slice();
  let shifted = 0;
  for (let i = startIdx; i < lines.length; i++) {
    const m = out[i].match(colRe);
    if (!m) continue; // 空行/注释/非宏行原样
    const t = parseFloat(m[1]) + delta;
    if (t < 0) return { ok: false, reason: 'negative-time', hits: 1 };
    const body = m[2];
    // 只在平移确实改变首列写法时计数；「3 → 3.0」这类格式等价情形不算位移
    const next = `${fmtNum(t)}: ${body}`;
    if (next !== out[i]) shifted++;
    out[i] = next;
  }

  return { ok: true, output: out.join('\n'), shifted, anchorLine: startIdx + 1 };
}

/** 与 storyboard-ir.js fmtNum 同口径（同一概念一张表：此处禁止另写第二种格式） */
function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
