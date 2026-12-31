/**
 * cli-serve.mjs — `doc serve` 的会话状态机与消息分发。纯函数，不做 I/O。
 *
 * 设计依据：10-工作项-协议层.md
 *   · JSON-lines over stdio。零端口。
 *   · 修改只在内存。doc.save 是唯一落盘操作。
 *   · 保存必须原子（临时文件 → 回读校验 → 重命名覆盖）。
 *   · 全部方法幂等。
 *   · 畸形输入不中断会话（连续 100 行才退出）。
 *
 * 复用 lib/cli-doc.mjs 的地址解析、节点扫描、五层判定。不得重写。
 * ★ 本文件不 import node:fs。读写由调用方注入。
 */

import {
  scanLines, parseAddr, locate, valueToText, replaceParamInLine,
  removeParamFromLine, normalizeField, checkFieldForKind, cmdLs, cmdGet, cmdCheck,
} from './cli-doc.mjs?v=202612292140';

// ── 错误码 ─────────────────────────────────────────────────
export const ERR = Object.freeze({
  BAD_JSON: 'BAD_JSON',
  NO_METHOD: 'NO_METHOD',
  UNKNOWN_METHOD: 'UNKNOWN_METHOD',
  NOT_OPEN: 'NOT_OPEN',
  ALREADY_OPEN: 'ALREADY_OPEN',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  BAD_ADDR: 'BAD_ADDR',
  NO_NODE: 'NO_NODE',
  AMBIGUOUS: 'AMBIGUOUS',
  REJECTED: 'REJECTED',
  LINE_TOO_LONG: 'LINE_TOO_LONG',
  SAVE_FAILED: 'SAVE_FAILED',
  VERIFY_FAILED: 'VERIFY_FAILED',
});

// ── 大小限制 ───────────────────────────────────────────────
export const LIMITS = Object.freeze({
  MAX_REQUEST_BYTES: 1024 * 1024,   // 1 MiB
  MAX_RESPONSE_BYTES: 8 * 1024 * 1024, // 8 MiB
  MAX_BAD_LINES: 100,
});

/**
 * 会话初始状态。open=false。
 */
export function initState() {
  return {
    open: false,
    path: null,
    originalText: null,
    currentText: null,
    changes: 0,
    badLineStreak: 0,
  };
}

/**
 * 处理一行请求文本。返回 { response, state, exit }。
 *   response: JSON 对象（可直接序列化写出）
 *   state:    新的会话状态
 *   exit:     true 时调用方应退出进程
 *
 * ★ 这是唯一的入口。不做 I/O。文件读写通过 opts.readFile / opts.writeFile / opts.atomicWrite 注入。
 */
export function handleMessage(line, state, opts = {}) {
  // 1. 长度检查（按字节）
  const lineBytes = Buffer.byteLength(line, 'utf8');
  if (lineBytes > LIMITS.MAX_REQUEST_BYTES) {
    return {
      response: { id: null, ok: false, error: { code: ERR.LINE_TOO_LONG, message: `单行 ${lineBytes} 字节，超过 ${LIMITS.MAX_REQUEST_BYTES}` } },
      state: { ...state, badLineStreak: 0 },
      exit: false,
    };
  }

  // 2. JSON 解析
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    const streak = state.badLineStreak + 1;
    return {
      response: { id: null, ok: false, error: { code: ERR.BAD_JSON, message: '行不是合法 JSON' } },
      state: { ...state, badLineStreak: streak },
      exit: streak >= LIMITS.MAX_BAD_LINES,
    };
  }

  // 3. 方法检查
  if (!msg || typeof msg !== 'object' || !msg.method) {
    return {
      response: { id: msg?.id ?? null, ok: false, error: { code: ERR.NO_METHOD, message: '缺少 method 字段' } },
      state: { ...state, badLineStreak: 0 },
      exit: false,
    };
  }

  const id = msg.id ?? null;
  const method = msg.method;
  const params = msg.params || {};

  // 4. 分发
  const r = dispatch(method, params, state, opts);
  return {
    response: { id, ...r.response },
    state: { ...r.state, badLineStreak: 0 },
    exit: false,
  };
}

function ok(result, state) {
  return { response: { ok: true, result }, state };
}

function fail(code, message, state) {
  return { response: { ok: false, error: { code, message } }, state };
}

function dispatch(method, params, state, opts) {
  switch (method) {
    case 'ping':
      return ok({ pong: true }, state);

    // ── 会话管理 ─────────────────────────────────────
    case 'doc.open':
      return doOpen(params, state, opts);
    case 'doc.status':
      return doStatus(state);
    case 'doc.close':
      return doClose(state);
    case 'doc.revert':
      return doRevert(state);

    // ── 读写（需要 open）────────────────────────────────
    case 'doc.ls':
    case 'doc.get':
    case 'doc.set':
    case 'doc.unset':
    case 'doc.check':
    case 'doc.diff':
      if (!state.open) return fail(ERR.NOT_OPEN, '尚未打开文档。先调用 doc.open', state);
      switch (method) {
        case 'doc.ls': return doLs(params, state);
        case 'doc.get': return doGet(params, state);
        case 'doc.set': return doSet(params, state);
        case 'doc.unset': return doUnset(params, state);
        case 'doc.check': return doCheck(state);
        case 'doc.diff': return doDiff(state);
      }
      break;

    // ── 落盘 ─────────────────────────────────────────
    case 'doc.save':
      return doSave(params, state, opts);

    default:
      return fail(ERR.UNKNOWN_METHOD, `未知方法「${method}」`, state);
  }
}

// ── 方法实现 ──────────────────────────────────────────────

function doOpen(params, state, opts) {
  if (state.open) return fail(ERR.ALREADY_OPEN, '已有打开的文档。先 doc.close 或 doc.revert', state);
  const p = params.path;
  if (!p) return fail(ERR.NO_METHOD, 'doc.open 需要 params.path', state);
  if (!opts.readFile) return fail(ERR.SAVE_FAILED, '未注入 readFile', state);

  let text;
  try {
    text = opts.readFile(p);
  } catch {
    return fail(ERR.FILE_NOT_FOUND, `文件不存在或不可读：${p}`, state);
  }

  return ok({ path: p, lines: text.split(/\r?\n/).length }, {
    ...state,
    open: true,
    path: p,
    originalText: text,
    currentText: text,
    changes: 0,
  });
}

function doStatus(state) {
  return ok({
    open: state.open,
    path: state.path,
    lines: state.currentText ? state.currentText.split(/\r?\n/).length : 0,
    dirty: state.open ? state.currentText !== state.originalText : false,
    changes: state.changes,
  }, state);
}

function doClose(state) {
  return ok({ closed: true }, initState());
}

function doRevert(state) {
  if (!state.open) return fail(ERR.NOT_OPEN, '尚未打开文档', state);
  return ok({ reverted: true }, {
    ...state,
    currentText: state.originalText,
    changes: 0,
  });
}

function doLs(params, state) {
  const r = cmdLs(state.currentText, params.addr || null);
  if (r.code !== 0) {
    const msg = (r.stderr || r.stdout || '').trim();
    const code = msg.includes('命中') ? ERR.AMBIGUOUS : ERR.BAD_ADDR;
    return fail(code, msg, state);
  }
  return ok({ listing: r.stdout }, state);
}

function doGet(params, state) {
  const r = cmdGet(state.currentText, params.addr);
  if (r.code !== 0) {
    const msg = (r.stderr || r.stdout || '').trim();
    const code = msg.includes('找不到') ? ERR.NO_NODE
      : msg.includes('命中') ? ERR.AMBIGUOUS
        : msg.includes('地址') || msg.includes('缺少') ? ERR.BAD_ADDR : ERR.BAD_ADDR;
    return fail(code, msg, state);
  }
  return ok({ value: (r.stdout || '').trim() }, state);
}

function doSet(params, state) {
  const addr = params.addr;
  const value = params.value;
  if (!addr || value === undefined) return fail(ERR.NO_METHOD, 'doc.set 需要 params.addr 与 params.value', state);

  const p = parseAddr(addr);
  if (!p.ok) return fail(ERR.BAD_ADDR, p.reason, state);
  if (!p.field) return fail(ERR.BAD_ADDR, '缺少字段名', state);

  const nodes = scanLines(state.currentText);
  const hit = locate(nodes, p);
  if (!hit.length) return fail(ERR.NO_NODE, `找不到节点 ${addr}`, state);
  if (hit.length > 1) return fail(ERR.AMBIGUOUS, `${addr} 命中 ${hit.length} 个节点`, state);

  const n = hit[0];
  const nf = normalizeField(n.kind, p.field);
  if (!nf.ok) {
    // 原型污染键是安全拒绝，不是地址错误
    const code = /原型污染/.test(nf.reason) ? ERR.REJECTED : ERR.BAD_ADDR;
    return fail(code, nf.reason, state);
  }

  const guardR = checkFieldForKind(n.kind, nf.key);
  if (!guardR.ok) return fail(ERR.REJECTED, guardR.reason, state);

  const v = valueToText(nf.key, value);
  if (!v.ok) return fail(ERR.BAD_ADDR, v.reason, state);

  // 行级原地编辑
  const parts = state.currentText.split(/(\r?\n)/);
  const targetLine = (n.fieldLines && n.fieldLines[nf.key] !== undefined) ? n.fieldLines[nf.key] : n.lineIndex;
  const oldLine = parts[targetLine * 2];
  const newLine = replaceParamInLine(oldLine, nf.key, v.text);

  if (newLine === oldLine) {
    return ok({ changed: false, addr, field: nf.key }, state);
  }

  parts[targetLine * 2] = newLine;
  return ok({ changed: true, addr, field: nf.key, line: targetLine + 1 }, {
    ...state,
    currentText: parts.join(''),
    changes: state.changes + 1,
  });
}

function doUnset(params, state) {
  const addr = params.addr;
  if (!addr) return fail(ERR.NO_METHOD, 'doc.unset 需要 params.addr', state);

  const p = parseAddr(addr);
  if (!p.ok) return fail(ERR.BAD_ADDR, p.reason, state);
  if (!p.field) return fail(ERR.BAD_ADDR, '缺少字段名', state);

  const nodes = scanLines(state.currentText);
  const hit = locate(nodes, p);
  if (!hit.length) return fail(ERR.NO_NODE, `找不到节点 ${addr}`, state);
  if (hit.length > 1) return fail(ERR.AMBIGUOUS, `${addr} 命中 ${hit.length} 个节点`, state);

  const n = hit[0];
  const nf = normalizeField(n.kind, p.field);
  if (!nf.ok) {
    const code = /原型污染/.test(nf.reason) ? ERR.REJECTED : ERR.BAD_ADDR;
    return fail(code, nf.reason, state);
  }

  const guardR = checkFieldForKind(n.kind, nf.key);
  if (!guardR.ok) return fail(ERR.REJECTED, guardR.reason, state);

  const parts = state.currentText.split(/(\r?\n)/);
  const targetLine = (n.fieldLines && n.fieldLines[nf.key] !== undefined) ? n.fieldLines[nf.key] : n.lineIndex;
  const oldLine = parts[targetLine * 2];
  const rm = removeParamFromLine(oldLine, nf.key);

  if (!rm.ok || rm.line === oldLine) return ok({ changed: false, addr, field: nf.key }, state);

  parts[targetLine * 2] = rm.line;
  return ok({ changed: true, addr, field: nf.key, line: targetLine + 1 }, {
    ...state,
    currentText: parts.join(''),
    changes: state.changes + 1,
  });
}

function doCheck(state) {
  const r = cmdCheck(state.currentText);
  return ok({ issues: (r.stdout || '').trim(), issueCount: r.issueCount ?? 0, exitCode: r.code }, state);
}

function doDiff(state) {
  const dirty = state.currentText !== state.originalText;
  const origLines = (state.originalText || '').split(/\r?\n/);
  const currLines = (state.currentText || '').split(/\r?\n/);
  const changedLines = [];
  const max = Math.max(origLines.length, currLines.length);
  for (let i = 0; i < max; i++) {
    if (origLines[i] !== currLines[i]) changedLines.push(i + 1);
  }
  return ok({
    dirty,
    changedLines: changedLines.slice(0, 100),
    changedCount: changedLines.length,
    changes: state.changes,
  }, state);
}

function doSave(params, state, opts) {
  if (!state.open) return fail(ERR.NOT_OPEN, '尚未打开文档', state);
  const target = params.path || state.path;
  if (!target) return fail(ERR.NO_METHOD, 'doc.save 需要 params.path', state);
  if (!opts.atomicWrite) return fail(ERR.SAVE_FAILED, '未注入 atomicWrite', state);

  try {
    opts.atomicWrite(target, state.currentText);
  } catch (e) {
    return fail(ERR.SAVE_FAILED, `写入失败：${e.message}`, state);
  }

  return ok({ saved: true, path: target }, {
    ...state,
    originalText: state.currentText,
    changes: 0,
    path: target,
  });
}

// ── 工具：不定义第二套 parseAddr / scanLines ─────────────────
// 本文件只 import cli-doc.mjs 的实现。判据断言此处不含重复定义。
export const _reusedFromCliDoc = Object.freeze([
  'scanLines', 'parseAddr', 'locate', 'valueToText',
  'replaceParamInLine', 'removeParamFromLine', 'normalizeField',
  'checkFieldForKind', 'cmdLs', 'cmdGet', 'cmdCheck',
]);
