// ============================================================
// js/llm-api-client.js — 前端统一 API 错误解析 helper
// 规则：非 2xx 必须先按 HTTP 状态读取响应体，解析 error.message/status/code，
// 禁止把 401/404/模型不存在误报为 empty_stream 或 fetch_error。
// ============================================================

export async function readApiError(resp) {
  let text = '';
  try { text = await resp.text(); } catch (_) { text = ''; }
  let detail = '';
  let code = '';
  let statusFromBody = null;
  if (text) {
    try {
      const json = JSON.parse(text);
      const err = json.error;
      if (typeof err === 'string') detail = err;
      else if (err && typeof err === 'object') {
        detail = err.message || err.msg || err.detail || '';
        code = err.code || err.type || '';
        statusFromBody = err.status ?? err.statusCode ?? null;
      }
      if (!detail) detail = json.message || json.msg || json.detail || json.degradedReason || '';
      if (!code) code = json.code || '';
    } catch (_) {
      detail = text.replace(/\s+/g, ' ').trim().slice(0, 300);
    }
  }
  const parts = ['HTTP ' + resp.status];
  if (code) parts.push('[' + code + ']');
  if (detail) parts.push(': ' + detail);
  const message = parts.join(' ');
  const err = new Error(message);
  err.isHttpError = true;
  err.httpStatus = resp.status;
  err.statusCode = resp.status;
  err.code = code;
  err.bodyStatus = statusFromBody;
  err.bodyText = text.slice(0, 2000);
  return err;
}

export function isHttpError(e) {
  return !!(e && e.isHttpError);
}

export function formatNetworkError(e) {
  if (!e) return 'unknown error';
  if (e.isHttpError) return e.message;
  return 'network error: ' + (e.message || String(e));
}