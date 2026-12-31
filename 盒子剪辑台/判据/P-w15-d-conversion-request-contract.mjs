#!/usr/bin/env node
/**
 * P-w15-d-conversion-request-contract.mjs — WP15-D 转换请求级 RunContext 与错误契约。
 *
 * 验证：
 * 1. 401/403/404/429/400/5xx 分类与“只有网络不可达允许显式降级”；
 * 2. 结构化失败结果保留 errorClass/httpStatus/code，不伪装成 fallback 成功；
 * 3. 8 个浏览器转换 API 包装器全部接入失败契约，HTTP 错误透传、网络错误才降级；
 * 4. server.mjs 请求参数不再写全局 LLM_MODEL/LLM_TEMPERATURE，转换主链路改用请求级 runCtx；
 * 5. handleConvert 对鉴权/权限/模型不存在/限流显式返回错误而非本地降级。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyConversionApiError,
  conversionApiFailureResult,
  errorFromResponseData,
  API_FAILURE_CATEGORY,
} from '../js/converters/api/api-failure-contract.js?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

console.log('A. 错误分类与降级边界');
{
  const httpErr = (status, code = '') => {
    const e = new Error(`HTTP ${status}${code ? ' [' + code + ']' : ''}`);
    e.isHttpError = true; e.httpStatus = status; e.statusCode = status; e.code = code;
    return e;
  };
  const c401 = classifyConversionApiError(httpErr(401, 'invalid_api_key'));
  ok('A1 401 归类 auth 且不可降级', c401.category === 'auth' && c401.degradable === false && c401.httpStatus === 401, JSON.stringify(c401));
  const c403 = classifyConversionApiError(httpErr(403, 'permission_denied'));
  ok('A2 403 归类 forbidden 且不可降级', c403.category === 'forbidden' && c403.degradable === false, JSON.stringify(c403));
  const c404 = classifyConversionApiError(httpErr(404, 'model_not_found'));
  ok('A3 404 归类 not-found 且不可降级', c404.category === 'not-found' && c404.degradable === false && c404.code === 'model_not_found', JSON.stringify(c404));
  const c429 = classifyConversionApiError(httpErr(429, 'rate_limit_exceeded'));
  ok('A4 429 归类 rate-limit、可重试且不可静默降级', c429.category === 'rate-limit' && c429.retryable === true && c429.degradable === false, JSON.stringify(c429));
  const c400 = classifyConversionApiError(httpErr(400));
  ok('A5 400/422 归类 bad-request 不可降级', c400.category === 'bad-request' && c400.degradable === false, JSON.stringify(c400));
  const c500 = classifyConversionApiError(httpErr(503));
  ok('A6 5xx 归类 server 不可静默降级', c500.category === 'server' && c500.degradable === false && c500.retryable === true, JSON.stringify(c500));
  const net = classifyConversionApiError(new TypeError('fetch failed'));
  ok('A7 fetch reject（无 HTTP 状态）归类 network 且允许显式降级', net.category === 'network' && net.degradable === true && net.httpStatus === null, JSON.stringify(net));
  const to = new Error('request timed out');
  to.name = 'AbortError';
  const cto = classifyConversionApiError(to);
  ok('A8 超时归类 timeout 不可静默降级', cto.category === 'timeout' && cto.degradable === false, JSON.stringify(cto));
  const unknownCode = classifyConversionApiError(httpErr(401));
  ok('A9 401 用户提示指向 API Key 检查', /API Key/.test(unknownCode.userMessage), unknownCode.userMessage);
}

console.log('B. 结构化失败结果');
{
  const err = errorFromResponseData({ error: '令牌无效', code: 'invalid_api_key', status: 401 });
  const r = conversionApiFailureResult(err, { path: '/api/storyboard-to-macro' });
  ok('B1 结果 ok=false / degraded=false / errorClass=auth',
    r.ok === false && r.degraded === false && r.errorClass === 'auth' && r.httpStatus === 401 && r.apiErrorCode === 'invalid_api_key', JSON.stringify(r));
  ok('B2 errors 同时含用户提示与原始错误', Array.isArray(r.errors) && r.errors.length === 2 && r.errors.some(s => s.includes('令牌无效')), JSON.stringify(r.errors));
  ok('B3 reasoning.mode=api-error 且不标 fallback', r.reasoning.mode === 'api-error' && r.reasoning.failure.degradable === false, JSON.stringify(r.reasoning));
  const dataErr = errorFromResponseData({ error: 'bad gateway without status' });
  const r2 = conversionApiFailureResult(dataErr, { path: '/api/x' });
  ok('B4 无 HTTP 状态的后端 data.error 仍按结构化失败透传', r2.ok === false && r2.degraded === false && r2.errorClass === API_FAILURE_CATEGORY.SERVER, JSON.stringify(r2));
}

console.log('C. 8 个 API 包装器接入失败契约');
{
  const dir = path.join(ROOT, 'js', 'converters', 'api');
  const files = ['story_to_storyboard.js', 'story_to_macro.js', 'storyboard_to_story.js', 'storyboard_to_macro.js',
    'macro_to_storyboard.js', 'macro_to_story.js', 'storyboard_to_script.js', 'macro_to_script.js'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    ok(`C-${f} 导入失败契约`, /api-failure-contract\.js\?v=\d+/.test(src) && src.includes('classifyConversionApiError'), f);
    ok(`C-${f} 非降级失败直接返回 conversionApiFailureResult`, src.includes('!apiFailure.degradable') && src.includes('conversionApiFailureResult(apiFailure'), f);
    ok(`C-${f} 后端 data.error 用 errorFromResponseData 保留状态`, src.includes('throw errorFromResponseData(data)'), f);
    ok(`C-${f} catch 清空 data 防止错误继续走成功分支`, /apiFailure = classifyConversionApiError\(e\);\s*\n\s*data = null;/.test(src), f);
  }
}

console.log('D. server.mjs 请求级 RunContext 与全局写点收口');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
  ok('D1 存在 createRunContext 且走 resolveLLMConfig 唯一真源', server.includes('function createRunContext(source = {})') && server.includes('const cfg = resolveLLMConfig(overrides)'));
  ok('D2 请求处理器不再写全局 LLM_MODEL/LLM_TEMPERATURE', !/LLM_MODEL\s*=\s*model|LLM_TEMPERATURE\s*=\s*\+temperature/.test(server));
  ok('D3 applyLLMConfigUpdate 仍是唯一运行期写盘点（写盘配置同步镜像）', /function applyLLMConfigUpdate[\s\S]{0,400}LLM_MODEL = saved\.model;[\s\S]{0,100}LLM_TEMPERATURE = saved\.temperature;/.test(server));
  ok('D4 runLLMChain 使用请求级 runCtx', /async function runLLMChain\(story, config = \{\}\)[\s\S]{0,400}const runCtx = config\.runCtx \|\| createRunContext\(config\);/.test(server) && /async function runLLMChain\(story, config = \{\}\)[\s\S]{0,2500}runCtx\.invokeOptions\(\{ thinking: 'disabled' \}\)/.test(server));
  ok('D5 runLLMChainMacro 使用请求级 runCtx', /async function runLLMChainMacro\(storyboard, config = \{\}\)[\s\S]{0,300}const runCtx = config\.runCtx \|\| createRunContext\(config\);/.test(server));
  ok('D6 handleConvert 构造 runCtx 并注入两条 LLM 链', /async function handleConvert[\s\S]{0,700}const runCtx = createRunContext\(\{ model, temperature \}\);[\s\S]{0,1200}runLLMChain\(text, \{ runCtx \}\)[\s\S]{0,200}runLLMChainMacro\(text, \{ abConfig, runCtx \}\)/.test(server));
  ok('D7 makePipelineLlmInvoke 接收 runCtx 并走 invokeOptions', /function makePipelineLlmInvoke\(runCtx = createRunContext\(\)(?:, signal = null)?\)/.test(server) && /runCtx\.invokeOptions\(\{ max_tokens: 8192, thinking: 'disabled'/.test(server));
  ok('D8 专用转换端点均使用请求级 invokeOptions', (server.match(/const runCtx = createRunContext\(\{ model, temperature \}\);/g) || []).length >= 7
    && (server.match(/runCtx\.invokeOptions\(/g) || []).length >= 5);
  ok('D9 handleConvert 对 401/403/404/429 显式透传而非降级', /\[401, 402, 403, 404, 429\]\.includes\(_httpStatus\)/.test(server) && /degraded: false,[\s\S]{0,120}runContext: \{ model: runCtx\.model/.test(server));
  ok('D10 普通网络/5xx 降级标注 errorClass', server.includes("result.errorClass = _httpStatus ? (_httpStatus === 408 || _httpStatus === 504 ? 'timeout' : 'server') : 'network';"));
}

console.log('E. 行为：mock fetch 验证包装器 HTTP 错误透传 / 网络降级');
{
  const { storyboard_to_macro } = await import('../js/converters/api/storyboard_to_macro.js?v=202612292140');
  const { macro_to_script } = await import('../js/converters/api/macro_to_script.js?v=202612292140');
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'quota exceeded', code: 'rate_limit_exceeded' } }) });
    const r429 = await storyboard_to_macro('【场景】室内\n[00:00] 甲 站立');
    ok('E1 429 包装器 ok=false / degraded=false / errorClass=rate-limit',
      r429.ok === false && r429.degraded === false && r429.errorClass === 'rate-limit' && r429.httpStatus === 429 && r429.apiErrorCode === 'rate_limit_exceeded',
      JSON.stringify({ ok: r429.ok, degraded: r429.degraded, errorClass: r429.errorClass, httpStatus: r429.httpStatus, code: r429.apiErrorCode }));

    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'invalid key' }) });
    const r401 = await macro_to_script('【场景】室内', {});
    ok('E2 401 包装器 ok=false / degraded=false / errorClass=auth',
      r401.ok === false && r401.degraded === false && r401.errorClass === 'auth' && r401.httpStatus === 401,
      JSON.stringify({ ok: r401.ok, degraded: r401.degraded, errorClass: r401.errorClass, httpStatus: r401.httpStatus }));

    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    const rNet = await storyboard_to_macro('【场景】室内\n[00:00] 甲 站立');
    ok('E3 网络不可达仍允许显式降级 local（degraded=true）',
      rNet.degraded === true && typeof rNet.degradedReason === 'string' && rNet.degradedReason.includes('不可达'),
      JSON.stringify({ degraded: rNet.degraded, reason: rNet.degradedReason }));
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log(`\nPASS ${passed} / FAIL 0`);