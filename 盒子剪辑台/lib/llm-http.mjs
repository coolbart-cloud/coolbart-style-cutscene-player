/**
 * lib/llm-http.mjs — 统一 OpenAI 兼容 HTTP 客户端
 *
 * 覆盖：普通非流式请求、SSE 流式请求、连接测试、/models 查询、真实错误解析。
 * 规则：
 *   1. 非 2xx 先判 HTTP 状态码，再解析 error.message/code/status；不把 401/404/模型不存在说成 empty_stream。
 *   2. SSE 按行缓冲 + StringDecoder 处理 UTF-8 半包/空 chunk；正文只累积 delta.content，
 *      reasoning_content 单独保存，绝不混入正文。
 *   3. 连接超时与流空闲超时分开报错；流式每收到一块重置空闲计时。
 *   4. 所有错误对象带 status/code/partialContent/partialReasoning/reasoningChars/finishReason（可用时）。
 *   5. 永不记录或返回请求头中的明文 API Key。
 */
import http from 'node:http';
import https from 'node:https';
import { StringDecoder } from 'node:string_decoder';
import { getModelsEndpoint, normalizeEndpoint } from './llm-config.mjs?v=202612292140';

function makeError(message, extra = {}) {
  const err = new Error(message);
  Object.assign(err, extra);
  return err;
}

function extractErrorDetail(text) {
  let parsed = null;
  try { parsed = JSON.parse(String(text || '')); } catch { /* 不是 JSON 时保留文本摘要 */ }
  if (parsed && typeof parsed === 'object') {
    const e = parsed.error;
    if (typeof e === 'string') return { detail: e, code: parsed.code || null, bodyStatus: parsed.status ?? null };
    if (e && typeof e === 'object') {
      return {
        detail: e.message || e.code || e.type || JSON.stringify(e).slice(0, 500),
        code: e.code || e.type || null,
        bodyStatus: e.status ?? parsed.status ?? null,
      };
    }
    if (parsed.message) return { detail: parsed.message, code: parsed.code || null, bodyStatus: parsed.status ?? null };
  }
  return { detail: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500), code: null, bodyStatus: null };
}

export function formatHTTPError(statusCode, bodyText, endpoint = '') {
  const { detail, code, bodyStatus } = extractErrorDetail(bodyText);
  const parts = [`HTTP ${statusCode}`];
  if (code) parts.push(`[${code}]`);
  if (bodyStatus && String(bodyStatus) !== String(statusCode)) parts.push(`(body.status=${bodyStatus})`);
  const msg = `LLM 请求失败 ${parts.join(' ')}${detail ? ': ' + detail : ''}${endpoint ? ' · ' + endpoint : ''}`;
  return makeError(msg, {
    code: code || `http_${statusCode}`,
    statusCode,
    apiStatus: bodyStatus,
    bodySnippet: String(bodyText || '').slice(0, 800),
    endpoint,
  });
}

function extractText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') return part.text || part.content || '';
      return '';
    }).join('');
  }
  return '';
}

function emptyContentError(reasoning, finishReason, partialContent = '', partialReasoning = '') {
  const r = String(reasoning || '');
  const rc = r.length;
  const fr = finishReason || 'unknown';
  return makeError(`LLM 响应正文为空（已收到推理 ${rc} 字，finish_reason=${fr}）`, {
    code: 'empty_content',
    reasoningChars: rc,
    finishReason: fr,
    partialContent,
    partialReasoning,
  });
}

function buildRequestOptions(url, apiKey, payload) {
  const u = new URL(url);
  const isHttps = u.protocol === 'https:';
  return {
    isHttps,
    options: {
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey || ''}`,
        'Content-Length': Buffer.byteLength(payload),
      },
    },
  };
}

function readResponseJsonForDebug(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// WP29：0/缺省/非法 = 不设响应等待上限；只有显式正数才启用计时（诊断/测试自设封顶用）。
// 中转站与模型耗时差异大，等待回复不能靠固定秒数截断，否则会把「还没回」误判成「不可达/降级」。
function positiveTimeoutMs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 普通非流式请求：返回 { content, reasoningContent, finishReason, raw }。
 * options: { endpoint, apiKey, payload, timeoutMs, connectTimeoutMs, signal, model }
 */
export function requestLLMOnce(options = {}) {
  const endpoint = normalizeEndpoint(options.endpoint);
  const apiKey = options.apiKey || '';
  const payload = options.payload || '{}';
  const connectTimeoutMs = positiveTimeoutMs(options.connectTimeoutMs) || 10000;
  const timeoutMs = positiveTimeoutMs(options.timeoutMs); // 0 = 等待响应头/响应块不设上限
  return new Promise((resolve, reject) => {
    let settled = false;
    let connectTimer = null;
    let headerTimer = null;
    let idleTimer = null;
    let req = null;
    const clearConnectTimer = () => {
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (connectTimer) clearTimeout(connectTimer);
      if (headerTimer) clearTimeout(headerTimer);
      if (idleTimer) clearTimeout(idleTimer);
      fn(value);
    };
    try {
      const { isHttps, options: reqOptions } = buildRequestOptions(endpoint, apiKey, payload);
      const lib = isHttps ? https : http;
      req = lib.request(reqOptions, (res) => {
        clearConnectTimer();
        if (headerTimer) { clearTimeout(headerTimer); headerTimer = null; }
        const status = res.statusCode || 0;
        const decoder = new StringDecoder('utf8');
        let body = '';
        const resetIdle = () => {
          if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
          if (timeoutMs <= 0) return; // 无限等待：不设响应块空闲上限
          idleTimer = setTimeout(() => {
            const err = makeError(`LLM 响应超时（${timeoutMs}ms 未收到新数据）`, { code: 'response_timeout', endpoint });
            req.destroy();
            finish(reject, err);
          }, timeoutMs);
        };
        resetIdle();
        res.on('data', (chunk) => {
          body += decoder.write(chunk);
          resetIdle();
        });
        res.on('end', () => {
          body += decoder.end();
          if (status < 200 || status >= 300) {
            finish(reject, formatHTTPError(status, body, endpoint));
            return;
          }
          const json = readResponseJsonForDebug(body);
          if (!json) {
            finish(reject, makeError(`LLM 响应不是合法 JSON（HTTP ${status}）: ${body.slice(0, 300)}`, {
              code: 'invalid_json', statusCode: status, endpoint,
            }));
            return;
          }
          if (json.error) {
            const { detail, code } = extractErrorDetail(JSON.stringify(json));
            finish(reject, makeError(`LLM API 返回错误: ${detail}`, { code: code || 'api_error', statusCode: status, endpoint }));
            return;
          }
          const choice = json.choices?.[0] || {};
          const message = choice.message || {};
          const content = extractText(message.content ?? json.content ?? '');
          const reasoning = extractText(message.reasoning_content ?? message.reasoning ?? json.reasoning_content ?? '');
          const finishReason = choice.finish_reason ?? json.finish_reason ?? null;
          if (!content.trim()) {
            finish(reject, emptyContentError(reasoning, finishReason));
            return;
          }
          finish(resolve, {
            content,
            reasoningContent: reasoning,
            reasoningChars: reasoning.length,
            finishReason,
            raw: json,
            model: json.model || options.model || '',
            endpoint,
          });
        });
        res.on('error', (e) => finish(reject, makeError(`LLM 响应流错误: ${e.message}`, { code: 'response_stream_error', endpoint })));
      });
      req.on('error', (e) => {
        if (settled) return;
        const isConnect = !req.socket || req.socket.connecting;
        finish(reject, makeError(isConnect ? `LLM 连接失败或连接超时（${connectTimeoutMs}ms）: ${e.message}` : `LLM 请求错误: ${e.message}`, {
          code: isConnect ? 'connect_timeout' : (e.code || 'request_error'),
          endpoint,
        }));
      });
      connectTimer = setTimeout(() => {
        req.destroy();
        finish(reject, makeError(`LLM 连接超时（${connectTimeoutMs}ms）`, { code: 'connect_timeout', endpoint }));
      }, connectTimeoutMs);
      // 连接超时只覆盖 TCP/TLS 建连；等待响应头默认不设上限（仅显式正数 timeoutMs 才计时）。
      req.on('socket', (socket) => {
        if (!socket.connecting) { clearConnectTimer(); return; }
        socket.once(isHttps ? 'secureConnect' : 'connect', clearConnectTimer);
      });
      if (timeoutMs > 0) {
        headerTimer = setTimeout(() => {
          req.destroy();
          finish(reject, makeError(`LLM 等待响应头超时（${timeoutMs}ms）`, { code: 'response_timeout', endpoint }));
        }, timeoutMs);
      }
      if (options.signal) {
        if (options.signal.aborted) {
          req.destroy();
          finish(reject, makeError('LLM 请求已停止', { code: 'aborted', endpoint }));
          return;
        }
        options.signal.addEventListener('abort', () => {
          req.destroy();
          finish(reject, makeError('LLM 请求已停止', { code: 'aborted', endpoint }));
        }, { once: true });
      }
      req.write(payload);
      req.end();
    } catch (e) {
      finish(reject, makeError(`LLM 请求构造失败: ${e.message}`, { code: 'request_build_error', endpoint }));
    }
  });
}

/**
 * 流式请求：回调全部可选；返回 { content, reasoningContent, finishReason, partialContent, partialReasoning }。
 * 注意：content 只累积 delta.content；reasoningContent 只累积 reasoning_content/reasoning。
 */
export function streamLLMRequest(options = {}) {
  const endpoint = normalizeEndpoint(options.endpoint);
  const apiKey = options.apiKey || '';
  const payload = options.payload || '{}';
  const connectTimeoutMs = positiveTimeoutMs(options.connectTimeoutMs) || 10000;
  const idleTimeoutMs = positiveTimeoutMs(options.streamIdleTimeoutMs) || positiveTimeoutMs(options.timeoutMs); // 0 = 流空闲不设上限
  const onPhase = typeof options.onPhase === 'function' ? options.onPhase : () => {};
  const onDelta = typeof options.onDelta === 'function' ? options.onDelta : () => {};
  const onReasoning = typeof options.onReasoning === 'function' ? options.onReasoning : () => {};

  return new Promise((resolve, reject) => {
    let settled = false;
    let connectTimer = null;
    let headerTimer = null;
    let idleTimer = null;
    let req = null;
    let phase = 'idle';
    let content = '';
    let reasoning = '';
    let finishReason = null;
    let sawDone = false;
    const clearConnectTimer = () => {
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    };
    const setPhase = (next, extra = {}) => {
      if (phase === next && !extra.force) return;
      phase = next;
      onPhase(next, extra);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (connectTimer) clearTimeout(connectTimer);
      if (headerTimer) clearTimeout(headerTimer);
      if (idleTimer) clearTimeout(idleTimer);
      fn(value);
    };
    const fail = (err) => {
      err.partialContent = content;
      err.partialReasoning = reasoning;
      err.reasoningChars = reasoning.length;
      err.finishReason = finishReason;
      finish(reject, err);
    };
    const handleDataJson = (data, model) => {
      if (!data || typeof data !== 'object') return;
      if (data.error) {
        const { detail, code } = extractErrorDetail(JSON.stringify(data));
        fail(makeError(`LLM 流式返回错误: ${detail}`, { code: code || 'api_error', endpoint }));
        return;
      }
      const choice = data.choices?.[0] || {};
      const delta = choice.delta || {};
      const reasoningDelta = extractText(delta.reasoning_content ?? delta.reasoning ?? choice.message?.reasoning_content ?? '');
      if (reasoningDelta) {
        reasoning += reasoningDelta;
        if (!content) setPhase('reasoning', { reasoningChars: reasoning.length });
        onReasoning(reasoningDelta, { reasoningContent: reasoning, reasoningChars: reasoning.length });
      }
      const contentDelta = extractText(delta.content ?? choice.message?.content ?? '');
      if (contentDelta) {
        content += contentDelta;
        setPhase('content', { contentChars: content.length, reasoningChars: reasoning.length });
        onDelta(contentDelta, { content, contentChars: content.length, reasoningChars: reasoning.length });
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
      if (data.usage && !finishReason) finishReason = data.usage.finish_reason || finishReason;
    };

    try {
      const { isHttps, options: reqOptions } = buildRequestOptions(endpoint, apiKey, payload);
      const lib = isHttps ? https : http;
      setPhase('waiting_first', { force: true });
      req = lib.request(reqOptions, (res) => {
        clearConnectTimer();
        if (headerTimer) { clearTimeout(headerTimer); headerTimer = null; }
        const status = res.statusCode || 0;
        const decoder = new StringDecoder('utf8');
        const contentType = String(res.headers['content-type'] || '').toLowerCase();
        // 非 2xx：先读完错误体再按真实状态报错，绝不进入 SSE 解析。
        if (status < 200 || status >= 300) {
          let errBody = '';
          res.on('data', (c) => { errBody += decoder.write(c); });
          res.on('end', () => { errBody += decoder.end(); fail(formatHTTPError(status, errBody, endpoint)); });
          return;
        }
        // 有些供应商忽略 stream:true 直接返回 JSON（含错误）；兼容处理，避免误报空流。
        if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
          let jsonBody = '';
          res.on('data', (c) => { jsonBody += decoder.write(c); });
          res.on('end', () => {
            jsonBody += decoder.end();
            const json = readResponseJsonForDebug(jsonBody);
            const errored = json && (json.error || !json.choices);
            if (errored) {
              const { detail, code } = extractErrorDetail(jsonBody);
              fail(makeError(`LLM 返回非流式错误（HTTP ${status}）: ${detail}`, { code: code || 'api_error', statusCode: status, endpoint }));
              return;
            }
            const choice = json?.choices?.[0] || {};
            const message = choice.message || {};
            content = extractText(message.content ?? '');
            reasoning = extractText(message.reasoning_content ?? '');
            finishReason = choice.finish_reason ?? null;
            if (!content.trim()) { fail(emptyContentError(reasoning, finishReason, content, reasoning)); return; }
            setPhase('done', { force: true, contentChars: content.length, reasoningChars: reasoning.length });
            finish(resolve, { content, reasoningContent: reasoning, reasoningChars: reasoning.length, finishReason, model: json?.model || model, endpoint });
          });
          return;
        }
        let buffer = '';
        const resetIdle = () => {
          if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
          if (idleTimeoutMs <= 0) return; // 无限等待：模型思考/慢速输出期间不因空闲截断
          idleTimer = setTimeout(() => {
            req.destroy();
            fail(makeError(`LLM 流空闲超时（${idleTimeoutMs}ms 未收到新块）`, { code: 'stream_idle_timeout', endpoint }));
          }, idleTimeoutMs);
        };
        const processLine = (rawLine) => {
          let line = rawLine;
          if (line.endsWith('\r')) line = line.slice(0, -1);
          if (!line || line.startsWith(':')) return;
          if (!line.startsWith('data:')) return;
          const dataLine = line.slice(5).trim();
          if (!dataLine) return;
          if (dataLine === '[DONE]') { sawDone = true; return; }
          let data;
          try { data = JSON.parse(dataLine); } catch { return; }
          handleDataJson(data, options.model || '');
        };
        const flushLines = () => {
          let idx;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            processLine(line);
          }
        };
        resetIdle();
        res.on('data', (chunk) => {
          resetIdle();
          buffer += decoder.write(chunk);
          flushLines();
        });
        res.on('end', () => {
          buffer += decoder.end();
          if (buffer) { processLine(buffer); buffer = ''; }
          if (!content.trim()) {
            fail(emptyContentError(reasoning, finishReason, content, reasoning));
            return;
          }
          setPhase('done', { force: true, contentChars: content.length, reasoningChars: reasoning.length });
          finish(resolve, {
            content,
            reasoningContent: reasoning,
            reasoningChars: reasoning.length,
            finishReason,
            sawDone,
            model: options.model || '',
            endpoint,
          });
        });
        res.on('error', (e) => fail(makeError(`LLM 响应流错误: ${e.message}`, { code: 'response_stream_error', endpoint })));
      });
      req.on('error', (e) => {
        if (settled) return;
        const isConnect = !req.socket || req.socket.connecting;
        fail(makeError(isConnect ? `LLM 连接失败或连接超时（${connectTimeoutMs}ms）: ${e.message}` : `LLM 请求错误: ${e.message}`, {
          code: isConnect ? 'connect_timeout' : (e.code || 'request_error'),
          endpoint,
        }));
      });
      connectTimer = setTimeout(() => {
        req.destroy();
        fail(makeError(`LLM 连接超时（${connectTimeoutMs}ms）`, { code: 'connect_timeout', endpoint }));
      }, connectTimeoutMs);
      // 连接超时只覆盖 TCP/TLS 建连；等待流式响应头默认不设上限（仅显式正数 timeoutMs 才计时）。
      req.on('socket', (socket) => {
        if (!socket.connecting) { clearConnectTimer(); return; }
        socket.once(isHttps ? 'secureConnect' : 'connect', clearConnectTimer);
      });
      const headerTimeoutMs = positiveTimeoutMs(options.timeoutMs);
      if (headerTimeoutMs > 0) {
        headerTimer = setTimeout(() => {
          req.destroy();
          fail(makeError(`LLM 等待流式响应超时（${headerTimeoutMs}ms 未收到响应头）`, { code: 'response_timeout', endpoint }));
        }, headerTimeoutMs);
      }
      if (options.signal) {
        if (options.signal.aborted) {
          req.destroy();
          fail(makeError('LLM 流式请求已停止（客户端主动中止）', { code: 'aborted', endpoint }));
          return;
        }
        options.signal.addEventListener('abort', () => {
          req.destroy();
          fail(makeError('LLM 流式请求已停止（客户端主动中止）', { code: 'aborted', endpoint }));
        }, { once: true });
      }
      req.write(payload);
      req.end();
    } catch (e) {
      fail(makeError(`LLM 流式请求构造失败: ${e.message}`, { code: 'request_build_error', endpoint }));
    }
  });
}

/** 查询中转站/官方 /models，用于模型名不存在时提示真实可用模型。 */
export async function listLLMModels(config = {}) {
  const endpoint = normalizeEndpoint(config.endpoint);
  const url = getModelsEndpoint(endpoint);
  if (!url) return { ok: false, models: [], error: '无法推导 /models 地址' };
  const apiKey = config.apiKey || '';
  const timeoutMs = Number(config.connectTimeoutMs) || 10000;
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const u = new URL(url);
      const isHttps = u.protocol === 'https:';
      const lib = isHttps ? https : http;
      const req = lib.request({
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers: { 'Authorization': `Bearer ${apiKey}` },
      }, (res) => {
        const decoder = new StringDecoder('utf8');
        let body = '';
        res.on('data', (c) => { body += decoder.write(c); });
        res.on('end', () => {
          body += decoder.end();
          if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
            const err = formatHTTPError(res.statusCode || 0, body, url);
            done({ ok: false, models: [], statusCode: res.statusCode, error: err.message });
            return;
          }
          try {
            const json = JSON.parse(body);
            const list = Array.isArray(json.data) ? json.data : (Array.isArray(json.models) ? json.models : []);
            const models = list.map((m) => (typeof m === 'string' ? m : (m.id || m.name || ''))).filter(Boolean);
            done({ ok: true, models, statusCode: res.statusCode, endpoint: url });
          } catch (e) {
            done({ ok: false, models: [], error: `解析 /models 响应失败: ${e.message}` });
          }
        });
      });
      req.on('error', (e) => done({ ok: false, models: [], error: e.message }));
      req.setTimeout(timeoutMs, () => { req.destroy(); done({ ok: false, models: [], error: `查询 /models 超时（${timeoutMs}ms）` }); });
      req.end();
    } catch (e) {
      done({ ok: false, models: [], error: e.message });
    }
  });
}

/**
 * 统一连接测试：使用与普通/流式调用相同的 URL 归一化和错误解析。
 * 返回 { ok, model, endpoint, latencyMs, statusCode?, error?, errorCode?, availableModels?, reachable? }
 */
export async function testLLMConnection(config = {}) {
  const endpoint = normalizeEndpoint(config.endpoint);
  const model = config.model || '';
  if (!config.apiKey) {
    return { ok: false, code: 'missing_api_key', error: 'API Key 为空', model, endpoint };
  }
  const t0 = Date.now();
  const payload = JSON.stringify({
    model,
    messages: [{ role: 'user', content: '只回复两个字：pong' }],
    max_tokens: 256,
    temperature: 0,
    stream: false,
  });
  try {
    const result = await requestLLMOnce({
      endpoint,
      apiKey: config.apiKey,
      payload,
      timeoutMs: Number.isFinite(Number(config.timeoutMs)) ? Number(config.timeoutMs) : 0,
      connectTimeoutMs: positiveTimeoutMs(config.connectTimeoutMs) || 10000,
      model,
    });
    return {
      ok: true,
      model: result.model || model,
      endpoint,
      latencyMs: Date.now() - t0,
      statusCode: 200,
      contentPreview: String(result.content || '').slice(0, 40),
      reasoningChars: result.reasoningChars || 0,
      finishReason: result.finishReason || null,
    };
  } catch (e) {
    const out = {
      ok: false,
      model,
      endpoint,
      latencyMs: Date.now() - t0,
      code: e.code || 'request_failed',
      errorCode: e.code || 'request_failed',
      statusCode: e.statusCode,
      error: e.message || String(e),
      reasoningChars: e.reasoningChars || 0,
      finishReason: e.finishReason || null,
    };
    if (e.code === 'empty_content') out.reachable = true;
    // 模型名不存在 / 404 时查询 /models，给出真实可用模型列表（不猜测模型可用）。
    if (e.statusCode === 404 || /model.*(not found|not exist|invalid|不存在)/i.test(String(e.message || ''))) {
      const models = await listLLMModels({ endpoint, apiKey: config.apiKey, connectTimeoutMs: config.connectTimeoutMs });
      if (models.ok) out.availableModels = models.models;
      else out.modelsLookupError = models.error;
    }
    return out;
  }
}