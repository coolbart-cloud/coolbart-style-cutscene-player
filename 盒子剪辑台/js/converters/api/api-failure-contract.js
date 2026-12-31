/**
 * api-failure-contract.js — WP15-D 浏览器转换 API 失败分类与显式降级契约。
 *
 * 目的：不再把 HTTP 401/403/404/429/5xx 与网络不可达统一包装成“降级本地规则引擎”。
 *   - 只有真正的网络不可达/请求未送达（fetch reject，无 HTTP status）允许显式降级；
 *   - 后端返回的 HTTP 错误按类别透传为 ok:false 的结构化结果，保留 status/code/category；
 *   - 未经调用方显式 opt-in，不以本地兜底掩盖鉴权、限流、路由/模型不存在或服务端错误。
 *
 * 浏览器/Node 通用：不 import node:*、不触碰 DOM。
 */

export const API_FAILURE_CATEGORY = Object.freeze({
  AUTH: 'auth',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not-found',
  RATE_LIMIT: 'rate-limit',
  BAD_REQUEST: 'bad-request',
  SERVER: 'server',
  NETWORK: 'network',
  TIMEOUT: 'timeout',
  UNKNOWN: 'unknown',
});

const CATEGORY_HINT = Object.freeze({
  auth: 'API Key 无效或未配置，请在 API 设置中检查 Key（已保留真实错误，未降级本地规则）',
  forbidden: '当前 API Key 无权访问该接口/模型，请检查账户权限或模型授权',
  'not-found': '接口路由或模型不存在，请检查 endpoint 与模型名',
  'rate-limit': '请求被限流（429），请稍后重试或检查账户配额',
  'bad-request': '请求参数被后端拒绝，请检查输入内容与请求格式',
  server: '后端服务返回错误，已保留真实状态码与错误信息',
  network: '无法连接后端转换接口（请求未送达）',
  timeout: '请求超时，后端未在时限内返回',
  unknown: '转换请求失败，已保留真实错误信息',
});

export function classifyConversionApiError(error) {
  const status = Number(error?.httpStatus ?? error?.statusCode ?? error?.status ?? NaN);
  const code = String(error?.code || '').trim() || null;
  const message = String(error?.message || error || 'unknown error');
  const hasHttp = Number.isFinite(status) && status > 0;
  let category = API_FAILURE_CATEGORY.UNKNOWN;

  if (hasHttp) {
    if (status === 401) category = API_FAILURE_CATEGORY.AUTH;
    else if (status === 403) category = API_FAILURE_CATEGORY.FORBIDDEN;
    else if (status === 404) category = API_FAILURE_CATEGORY.NOT_FOUND;
    else if (status === 429) category = API_FAILURE_CATEGORY.RATE_LIMIT;
    else if (status === 408 || status === 504) category = API_FAILURE_CATEGORY.TIMEOUT;
    else if (status >= 400 && status < 500) category = API_FAILURE_CATEGORY.BAD_REQUEST;
    else if (status >= 500) category = API_FAILURE_CATEGORY.SERVER;
  } else if (error?.name === 'AbortError' || /timeout|timed out|aborted/i.test(message)) {
    category = API_FAILURE_CATEGORY.TIMEOUT;
  } else {
    category = API_FAILURE_CATEGORY.NETWORK;
  }

  return {
    category,
    httpStatus: hasHttp ? status : null,
    code,
    message: message.slice(0, 800),
    retryable: category === 'rate-limit' || category === 'timeout' || category === 'server' || category === 'network',
    degradable: category === API_FAILURE_CATEGORY.NETWORK,
    userMessage: CATEGORY_HINT[category] || CATEGORY_HINT.unknown,
  };
}

/** 把后端 HTTP 错误转成结构化失败结果；不伪装成本地 fallback 成功。 */
export function conversionApiFailureResult(error, options = {}) {
  const failure = classifyConversionApiError(error);
  const path = options.path || null;
  const errors = [failure.userMessage, failure.message ? `原始错误：${failure.message}` : null]
    .filter(Boolean);
  return {
    output: '',
    ok: false,
    errors,
    degraded: false,
    degradedReason: '',
    failure,
    errorClass: failure.category,
    httpStatus: failure.httpStatus,
    apiErrorCode: failure.code,
    inputWarnings: options.inputWarnings || [],
    reasoning: {
      mode: 'api-error',
      procedure: { label: options.procedureLabel || (path ? `API 工作流（${path} 失败）` : 'API 工作流（失败）') },
      trace: [],
      output: '',
      degradedReason: '',
      failure,
      inputWarnings: options.inputWarnings || [],
    },
  };
}

/** 包装 data.error 字符串为保留状态/code 的错误（避免被 catch 误判成网络错误）。 */
export function errorFromResponseData(data, fallbackStatus = null) {
  const message = String(data?.error || data?.message || 'API returned error');
  const err = new Error(message);
  const status = Number(data?.httpStatus ?? data?.statusCode ?? data?.status ?? fallbackStatus ?? NaN);
  if (Number.isFinite(status) && status > 0) {
    err.isHttpError = true;
    err.httpStatus = status;
    err.statusCode = status;
  } else {
    // 后端明确返回 error 字段 ≠ 网络不可达；标记为不可降级，交结构化透传。
    err.isServerReportedError = true;
    err.httpStatus = 500;
    err.statusCode = 500;
  }
  if (data?.code) err.code = String(data.code);
  return err;
}

export default {
  API_FAILURE_CATEGORY,
  classifyConversionApiError,
  conversionApiFailureResult,
  errorFromResponseData,
};