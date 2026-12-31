/**
 * cli-patch.mjs — `doc patch` 批量写入的三阶段处理。纯函数，不做 I/O。
 *
 * 设计依据：11-工作项-批量层.md
 *   · 一次提交多处修改。全部成功则写盘。任一处失败则全文不变。
 *   · 三阶段：预检（逐项检查）→ 应用（内存中逐项改）→ 验证（真解析器验整体）。
 *   · 不支持相对变更（+1、*=2）。只接受绝对赋值。
 *   · 同一地址不得重复出现（DUPLICATE_ADDR），从根上消除顺序依赖。
 *
 * 复用 lib/cli-doc.mjs 的全部能力。不得重写。
 * ★ 阶段三必须使用真解析器 parseMacroLanguage，不得自写简化检查。
 */

import {
  scanLines, parseAddr, locate, valueToText, replaceParamInLine,
  removeParamFromLine, normalizeField, checkFieldForKind,
} from './cli-doc.mjs?v=202612292140';
// ★ 第13轮修正：原为动态 import，导致阶段三只在 async 版存在。
//   CLI 走的是同步版，于是线上命令没有阶段三，而判据测的 async 版有。
//   静态导入使两条路共用同一套验证。cli-core.mjs 已静态导入同一模块，导入安全性有先例。
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';

// ── 错误码 ─────────────────────────────────────────────────
export const PATCH_ERR = Object.freeze({
  BAD_INPUT: 'BAD_INPUT',           // 输入格式错误
  BAD_ADDR: 'BAD_ADDR',             // 地址语法错误
  NO_NODE: 'NO_NODE',               // 节点不存在
  AMBIGUOUS: 'AMBIGUOUS',           // 地址歧义
  REJECTED: 'REJECTED',             // 字段被护栏拒绝
  BAD_VALUE: 'BAD_VALUE',           // 值格式不合法
  DUPLICATE_ADDR: 'DUPLICATE_ADDR', // 同一地址重复出现
  VERIFY_FAILED: 'VERIFY_FAILED',   // 阶段三验证失败
});

/**
 * 预检一项修改。不修改任何内容。返回 {ok:true, ...} 或 {ok:false, code, reason}。
 * @param {string} text 当前全文
 * @param {{addr:string, value?:string, unset?:string}} edit
 * @returns {{ok:true, kind:string, key:string, targetLine:number, nodeAddr:string, action:'set'|'unset', valueText?:string} | {ok:false, code:string, reason:string}}
 */
function precheckOne(text, edit) {
  // 地址
  const p = parseAddr(edit.addr);
  if (!p.ok) return { ok: false, code: PATCH_ERR.BAD_ADDR, reason: p.reason };

  // value 与 unset 二选一
  const hasValue = edit.value !== undefined && edit.value !== null;
  const hasUnset = edit.unset !== undefined && edit.unset !== null;
  if (hasValue && hasUnset) {
    return { ok: false, code: PATCH_ERR.BAD_INPUT, reason: 'value 与 unset 只能二选一' };
  }
  if (!hasValue && !hasUnset) {
    return { ok: false, code: PATCH_ERR.BAD_INPUT, reason: '缺少 value 或 unset' };
  }

  // unset 时字段名来自 edit.unset，地址可以是节点级（无 .field 后缀）
  // value 时字段名必须在地址中
  let fieldName;
  if (hasUnset) {
    fieldName = edit.unset;
    if (!fieldName || typeof fieldName !== 'string') {
      return { ok: false, code: PATCH_ERR.BAD_INPUT, reason: 'unset 必须是非空字符串' };
    }
  } else {
    if (!p.field) return { ok: false, code: PATCH_ERR.BAD_ADDR, reason: `地址「${edit.addr}」缺少字段名` };
    fieldName = p.field;
  }

  // 节点定位
  const nodes = scanLines(text);
  const hit = locate(nodes, p);
  if (!hit.length) return { ok: false, code: PATCH_ERR.NO_NODE, reason: `找不到节点 ${edit.addr}` };
  if (hit.length > 1) return { ok: false, code: PATCH_ERR.AMBIGUOUS, reason: `${edit.addr} 命中 ${hit.length} 个节点` };
  const n = hit[0];

  // 字段归一
  const nf = normalizeField(n.kind, fieldName);
  if (!nf.ok) {
    const code = /原型污染/.test(nf.reason) ? PATCH_ERR.REJECTED : PATCH_ERR.BAD_ADDR;
    return { ok: false, code, reason: nf.reason };
  }

  // 五层判定
  const guardR = checkFieldForKind(n.kind, nf.key);
  if (!guardR.ok) return { ok: false, code: PATCH_ERR.REJECTED, reason: guardR.reason };

  const targetLine = (n.fieldLines && n.fieldLines[nf.key] !== undefined) ? n.fieldLines[nf.key] : n.lineIndex;

  if (hasUnset) {
    return {
      ok: true, kind: n.kind, key: nf.key, targetLine,
      nodeAddr: n.addr, action: 'unset',
    };
  }

  // 值格式
  const v = valueToText(nf.key, String(edit.value));
  if (!v.ok) return { ok: false, code: PATCH_ERR.BAD_VALUE, reason: v.reason };

  return {
    ok: true, kind: n.kind, key: nf.key, targetLine,
    nodeAddr: n.addr, action: 'set', valueText: v.text,
    oldValue: n.params[nf.key],
  };
}

/**
 * 三阶段批量处理。返回 {ok, text, report, errors}。
 *   ok:true  ⇒ text 是修改后的全文，report 是逐项报告
 *   ok:false ⇒ text 是原文（未修改），errors 指出失败项
 *
 * @param {string} text 原文
 * @param {Array<{addr:string, value?:string, unset?:string, note?:string}>} edits
 * @returns {{ok:boolean, text:string, report:string[], errors:Array<{index:number, code:string, reason:string}>}}
 */
export async function applyPatch(text, edits, opts = {}) {
  // ── 输入格式检查 ──────────────────────────────────────
  if (!Array.isArray(edits) || edits.length === 0) {
    return {
      ok: false, text, report: [],
      errors: [{ index: -1, code: PATCH_ERR.BAD_INPUT, reason: 'edits 为空或不是数组' }],
    };
  }

  // ── 阶段一：预检 ──────────────────────────────────────
  const pre = [];
  const errors = [];
  const seenAddrs = new Map(); // 归一后地址 → 下标

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i];
    if (!edit || typeof edit !== 'object' || !edit.addr) {
      errors.push({ index: i, code: PATCH_ERR.BAD_INPUT, reason: '缺少 addr 字段' });
      continue;
    }

    // 重复地址检查（用 addr 原文作键，因为不同写法可指向同一节点）
    const addrKey = String(edit.addr).trim();
    if (seenAddrs.has(addrKey)) {
      errors.push({
        index: i, code: PATCH_ERR.DUPLICATE_ADDR,
        reason: `地址「${addrKey}」已在第 ${seenAddrs.get(addrKey) + 1} 项出现`,
      });
      continue;
    }

    const r = precheckOne(text, edit);
    if (!r.ok) {
      errors.push({ index: i, code: r.code, reason: r.reason });
      continue;
    }

    seenAddrs.set(addrKey, i);
    pre.push({ index: i, edit, ...r });
  }

  // 任一失败，返回全部错误，不修改
  if (errors.length > 0) {
    return { ok: false, text, report: [], errors };
  }

  // ── 阶段二：应用（内存中）────────────────────────────────
  // ★ 按行号分组：同一行的多个修改合并为一次行替换
  const lineEdits = new Map(); // targetLine → [{key, action, valueText}]
  for (const item of pre) {
    if (!lineEdits.has(item.targetLine)) lineEdits.set(item.targetLine, []);
    lineEdits.get(item.targetLine).push(item);
  }

  const parts = text.split(/(\r?\n)/);
  const report = [];

  for (const [lineIdx, items] of lineEdits) {
    let line = parts[lineIdx * 2];
    const originalLine = line;
    for (const item of items) {
      if (item.action === 'set') {
        line = replaceParamInLine(line, item.key, item.valueText);
        const aliasNote = item.key !== item.edit.addr.split('.').pop() ? `（${item.edit.addr.split('.').pop()} → ${item.key}）` : '';
        report.push(`第 ${lineIdx + 1} 行 ${item.nodeAddr}  ${item.key}${aliasNote}: `
          + `${item.oldValue === undefined ? '(缺省)' : item.oldValue} → ${item.valueText}`);
      } else {
        const rm = removeParamFromLine(line, item.key);
        if (rm.ok) {
          line = rm.line;
          report.push(`第 ${lineIdx + 1} 行 ${item.nodeAddr}  删除 ${item.key}: ${item.oldValue ?? '(缺省)'} → (缺省)`);
        }
      }
    }
    parts[lineIdx * 2] = line;
    if (line === originalLine && items.every((it) => it.action === 'unset')) {
      // unset 对不存在的字段：无修改，但报告
    }
  }

  const newText = parts.join('');

  // ── 阶段三：验证（真解析器）────────────────────────────────
  const verifyResult = verifyWithParser(newText, pre, opts.parser);
  if (!verifyResult.ok) {
    return {
      ok: false, text, report: [],
      errors: [{ index: -1, code: PATCH_ERR.VERIFY_FAILED, reason: verifyResult.reason }],
    };
  }

  return { ok: true, text: newText, report, errors: [] };
}

/**
 * 阶段三验证。用真解析器 parseMacroLanguage 解析结果文本。
 * ★ 不得使用自写的简化检查。这是 11 §5.4 的硬规则。
 */
function verifyWithParser(newText, preItems, parser) {
  // 第13轮修正：解析器改为模块顶部静态导入，本函数不再 async。
  // 这样同步版与异步版调用的是同一份验证，不存在「判据有、CLI 没有」的分叉。
  // parser 参数仅供判据注入故障用；不传时用真解析器，CLI 从不传。
  const parse = parser || parseMacroLanguage;
  if (typeof parse !== 'function') {
    return { ok: false, reason: 'macro-system.js 未导出 parseMacroLanguage' };
  }

  let parsed;
  try {
    parsed = parse(newText);
  } catch (e) {
    return { ok: false, reason: `解析器抛异常：${e.message}` };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: '解析结果为空或不是对象' };
  }

  // 检查每项修改后的字段值等于提交值
  const nodes = scanLines(newText);
  for (const item of preItems) {
    if (item.action !== 'set') continue;
    const p = parseAddr(item.edit.addr);
    if (!p.ok) continue;
    const hit = locate(nodes, p);
    if (hit.length !== 1) {
      return { ok: false, reason: `验证失败：${item.edit.addr} 修改后命中 ${hit.length} 个节点` };
    }
    const n = hit[0];
    const actual = n.params[item.key];
    if (actual !== item.valueText) {
      return {
        ok: false,
        reason: `验证失败：${item.edit.addr} 的 ${item.key} 期望 ${item.valueText}，实际 ${actual}`,
      };
    }
  }

  return { ok: true };
}

  /**
   * 同步版本的三阶段处理。CLI 走这一条。
   *
   * ★ 第13轮修正：原文注释写「不含阶段三的真解析器验证」，且 CLI 真的没有阶段三。
   *   结果是 11-工作项-批量层.md §5.4 的硬规则（阶段三必须使用真解析器）
   *   只在 async 版成立，线上命令不成立。而 P-cli-patch 的 K 组测的是 async 版，
   *   于是判据全绿、命令缺一环。已补齐阶段三，两条路共用 verifyWithParser。
   */
export function applyPatchSync(text, edits, opts = {}) {
  if (!Array.isArray(edits) || edits.length === 0) {
    return {
      ok: false, text, report: [],
      errors: [{ index: -1, code: PATCH_ERR.BAD_INPUT, reason: 'edits 为空或不是数组' }],
    };
  }

  const pre = [];
  const errors = [];
  const seenAddrs = new Map();

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i];
    if (!edit || typeof edit !== 'object' || !edit.addr) {
      errors.push({ index: i, code: PATCH_ERR.BAD_INPUT, reason: '缺少 addr 字段' });
      continue;
    }
    const addrKey = String(edit.addr).trim();
    if (seenAddrs.has(addrKey)) {
      errors.push({
        index: i, code: PATCH_ERR.DUPLICATE_ADDR,
        reason: `地址「${addrKey}」已在第 ${seenAddrs.get(addrKey) + 1} 项出现`,
      });
      continue;
    }
    const r = precheckOne(text, edit);
    if (!r.ok) {
      errors.push({ index: i, code: r.code, reason: r.reason });
      continue;
    }
    seenAddrs.set(addrKey, i);
    pre.push({ index: i, edit, ...r });
  }

  if (errors.length > 0) {
    return { ok: false, text, report: [], errors };
  }

  const lineEdits = new Map();
  for (const item of pre) {
    if (!lineEdits.has(item.targetLine)) lineEdits.set(item.targetLine, []);
    lineEdits.get(item.targetLine).push(item);
  }

  const parts = text.split(/(\r?\n)/);
  const report = [];

  for (const [lineIdx, items] of lineEdits) {
    let line = parts[lineIdx * 2];
    for (const item of items) {
      if (item.action === 'set') {
        line = replaceParamInLine(line, item.key, item.valueText);
        const aliasNote = item.key !== item.edit.addr.split('.').pop() ? `（${item.edit.addr.split('.').pop()} → ${item.key}）` : '';
        report.push(`第 ${lineIdx + 1} 行 ${item.nodeAddr}  ${item.key}${aliasNote}: `
          + `${item.oldValue === undefined ? '(缺省)' : item.oldValue} → ${item.valueText}`);
      } else {
        const rm = removeParamFromLine(line, item.key);
        if (rm.ok) {
          line = rm.line;
          report.push(`第 ${lineIdx + 1} 行 ${item.nodeAddr}  删除 ${item.key}`);
        }
      }
    }
    parts[lineIdx * 2] = line;
  }

  const newText = parts.join('');

  // ── 阶段三：验证（真解析器）────────────────────────────────
  const verifyResult = verifyWithParser(newText, pre, opts.parser);
  if (!verifyResult.ok) {
    return {
      ok: false, text, report: [],
      errors: [{ index: -1, code: PATCH_ERR.VERIFY_FAILED, reason: verifyResult.reason }],
    };
  }

  return { ok: true, text: newText, report, errors: [] };
}
