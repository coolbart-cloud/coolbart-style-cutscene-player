/**
 * lib/llm-config.mjs — LLM API 配置唯一真源
 *
 * 解析优先级固定：
 *   当前界面输入(overrides) → 已持久化配置(api-config.json)
 *   → 备份配置(备份/api-config.backup.json) → 环境变量/内置默认值
 *
 * 所有调用点（普通对话、流式调用、连接测试、各转换/子模块生成器、影棚 AI、姿态顾问）
 * 都必须通过本文件读取配置；默认 endpoint / model 只在本文件出现一次。
 * 日志与接口响应永远不输出明文 API Key。
 *
 * 可选的“隐藏配置模式”（环境变量 WB_HIDE_LLM_INFO=1）：
 *   由外部启动方式注入运行参数时启用；此时环境变量优先级最高，界面/接口/日志
 *   只返回“已配置”状态，不输出模型、端点、来源或 Key。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

export const LLM_CONFIG_PATHS = Object.freeze({
  persisted: join(ROOT, 'api-config.json'),
  backupDir: join(ROOT, '备份'),
  backup: join(ROOT, '备份', 'api-config.backup.json'),
});

export function isLLMHiddenMode(env = process.env) {
  const v = String(env.WB_HIDE_LLM_INFO || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/** 唯一默认值表：其它文件禁止再写死 endpoint / model / max_tokens 默认。 */
export const DEFAULT_LLM_CONFIG = Object.freeze({
  endpoint: 'https://api.deepseek.com/v1/chat/completions',
  model: 'deepseek-flash',
  apiKey: '',
  temperature: 0.3,
  maxTokens: 4096,
  // WP29：中转站/API 响应耗时差异大，等待模型回复不设时间上限（0=无限等待）。
  // connectTimeoutMs 只约束 TCP/TLS 建连，不约束模型思考/生成；保留它用于发现不可达中转站。
  timeoutMs: 0,
  connectTimeoutMs: 15000,
  streamIdleTimeoutMs: 0,
});

export function normalizeEndpoint(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return DEFAULT_LLM_CONFIG.endpoint;
  let u;
  try { u = new URL(s); } catch { return s; }
  let p = u.pathname.replace(/\/+$/, '');
  // 中转站/官方常把 base 写成 .../v1；OpenAI 兼容对话补全需要完整 /v1/chat/completions。
  if (/\/v1$/i.test(p)) p += '/chat/completions';
  if (!p) p = '/';
  u.pathname = p;
  return u.toString();
}

export function getModelsEndpoint(endpoint) {
  const chat = normalizeEndpoint(endpoint);
  try {
    const u = new URL(chat);
    let p = u.pathname.replace(/\/chat\/completions\/?$/i, '');
    if (!p) p = '/v1';
    u.pathname = p.replace(/\/+$/, '') + '/models';
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

function toNumber(v, min, max) {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  return n;
}

/** 只接受已知字段，防止请求里的杂项覆盖配置；空 Key / 掩码 Key 不覆盖已有 Key。 */
export function sanitizeLLMConfig(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const model = raw.model ?? raw.llmModel;
  const endpoint = raw.endpoint ?? raw.llmEndpoint;
  const apiKey = raw.apiKey ?? raw.llmApiKey;
  const temperature = raw.temperature ?? raw.llmTemperature;
  const maxTokens = raw.maxTokens ?? raw.max_tokens;
  const timeoutMs = raw.timeoutMs;
  const connectTimeoutMs = raw.connectTimeoutMs;
  const streamIdleTimeoutMs = raw.streamIdleTimeoutMs;
  if (typeof model === 'string' && model.trim() && model.trim().length < 128) out.model = model.trim();
  if (typeof endpoint === 'string' && endpoint.trim().startsWith('http')) out.endpoint = normalizeEndpoint(endpoint);
  if (typeof apiKey === 'string' && apiKey.trim() && !apiKey.includes('***')) out.apiKey = apiKey.trim();
  const t = toNumber(temperature, 0, 2); if (t !== undefined) out.temperature = t;
  const mt = toNumber(maxTokens, 1, 200000); if (mt !== undefined) out.maxTokens = Math.floor(mt);
  // 0 是合法值 = 不设响应/空闲上限；正值仅在调用方显式要求诊断封顶时生效。
  const to = toNumber(timeoutMs, 0, 3600000); if (to !== undefined) out.timeoutMs = Math.floor(to);
  const ct = toNumber(connectTimeoutMs, 500, 120000); if (ct !== undefined) out.connectTimeoutMs = Math.floor(ct);
  const st = toNumber(streamIdleTimeoutMs, 0, 3600000); if (st !== undefined) out.streamIdleTimeoutMs = Math.floor(st);
  return out;
}

function readJsonConfig(file) {
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeLLMConfig(parsed);
  } catch {
    return null;
  }
}

function envDefaults(env = process.env) {
  const cfg = { ...DEFAULT_LLM_CONFIG };
  if (env.LLM_API_KEY) cfg.apiKey = String(env.LLM_API_KEY);
  if (env.LLM_API_ENDPOINT) cfg.endpoint = String(env.LLM_API_ENDPOINT);
  if (env.LLM_MODEL) cfg.model = String(env.LLM_MODEL);
  return cfg;
}

function mergeLayer(target, layer, name, fieldSources) {
  if (!layer) return;
  for (const [k, v] of Object.entries(layer)) {
    if (v === undefined || v === null || v === '') continue;
    target[k] = v;
    fieldSources[k] = name;
  }
}

/**
 * 唯一解析入口。overrides 是当前界面/请求输入；不会写盘。
 * @returns {{endpoint:string, model:string, apiKey:string, temperature:number, maxTokens:number,
 *   timeoutMs:number, connectTimeoutMs:number, streamIdleTimeoutMs:number, source:string, fieldSources:object}}
 */
export function resolveLLMConfig(overrides = {}, options = {}) {
  const env = options.env || process.env;
  const hidden = options.hidden !== undefined ? options.hidden === true : isLLMHiddenMode(env);
  const cfg = { ...DEFAULT_LLM_CONFIG };
  const fieldSources = {};
  for (const k of Object.keys(cfg)) fieldSources[k] = 'default';
  // 环境变量作为默认层的一部分（保留 .env 现有部署方式，仍低于备份/持久化/界面输入）
  const envCfg = envDefaults(env);
  const envLayer = {};
  for (const k of Object.keys(envCfg)) if (envCfg[k] !== DEFAULT_LLM_CONFIG[k]) envLayer[k] = envCfg[k];
  if (!hidden) mergeLayer(cfg, envLayer, 'env', fieldSources);
  mergeLayer(cfg, readJsonConfig(LLM_CONFIG_PATHS.backup), 'backup', fieldSources);
  mergeLayer(cfg, readJsonConfig(LLM_CONFIG_PATHS.persisted), 'persisted', fieldSources);
  mergeLayer(cfg, sanitizeLLMConfig(overrides), 'interface', fieldSources);
  // 隐藏配置模式下，启动参数注入的环境变量优先级最高，工作台本地配置不会覆盖它
  if (hidden) mergeLayer(cfg, envLayer, 'env', fieldSources);
  cfg.endpoint = normalizeEndpoint(cfg.endpoint);
  cfg.temperature = Number(cfg.temperature);
  cfg.maxTokens = Number(cfg.maxTokens) || DEFAULT_LLM_CONFIG.maxTokens;
  // 0 必须保留（不能用 `|| default` 把 0 变回默认上限），否则「无限等待」会被悄悄改回 180s。
  const keepTimeout = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  cfg.timeoutMs = keepTimeout(cfg.timeoutMs, DEFAULT_LLM_CONFIG.timeoutMs);
  cfg.connectTimeoutMs = keepTimeout(cfg.connectTimeoutMs, DEFAULT_LLM_CONFIG.connectTimeoutMs);
  cfg.streamIdleTimeoutMs = keepTimeout(cfg.streamIdleTimeoutMs, DEFAULT_LLM_CONFIG.streamIdleTimeoutMs);
  const order = hidden
    ? ['env', 'interface', 'persisted', 'backup', 'default']
    : ['interface', 'persisted', 'backup', 'env', 'default'];
  const source = order.find((name) => Object.values(fieldSources).includes(name)) || 'default';
  return { ...cfg, source, fieldSources };
}

/** 返回给界面/日志的脱敏配置（不含明文 Key）。隐藏配置模式下只返回已配置状态。 */
export function getPublicLLMConfig(overrides = {}, options = {}) {
  const cfg = resolveLLMConfig(overrides, options);
  const { apiKey, ...rest } = cfg;
  if (isLLMHiddenMode(options.env || process.env)) {
    return {
      hidden: true,
      apiKey: apiKey ? '***已配置***' : '',
      apiKeyConfigured: !!apiKey,
      clientType: apiKey ? 'direct-http' : 'none',
    };
  }
  return {
    ...rest,
    apiKey: apiKey ? '***已配置***' : '',
    apiKeyConfigured: !!apiKey,
  };
}

export function redactLLMConfigForLog(cfg = resolveLLMConfig()) {
  if (isLLMHiddenMode()) {
    return {
      apiKeyConfigured: !!cfg.apiKey,
      source: 'hidden',
    };
  }
  return {
    endpoint: cfg.endpoint,
    model: cfg.model,
    temperature: cfg.temperature,
    apiKeyConfigured: !!cfg.apiKey,
    source: cfg.source,
  };
}

/**
 * 持久化界面保存值：只写已持久化文件+更新备份，不把 env 默认值落盘。
 * 首次保存同时写备份；已有持久化文件时先把旧文件复制为备份配置。
 */
export function savePersistedLLMConfig(partial = {}) {
  const prev = readJsonConfig(LLM_CONFIG_PATHS.persisted) || {};
  const clean = sanitizeLLMConfig(partial);
  const next = { ...prev, ...clean };
  if (next.endpoint) next.endpoint = normalizeEndpoint(next.endpoint);
  mkdirSync(LLM_CONFIG_PATHS.backupDir, { recursive: true });
  if (existsSync(LLM_CONFIG_PATHS.persisted)) {
    try { copyFileSync(LLM_CONFIG_PATHS.persisted, LLM_CONFIG_PATHS.backup); } catch { /* 备份失败不阻断保存 */ }
  }
  writeFileSync(LLM_CONFIG_PATHS.persisted, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  if (!existsSync(LLM_CONFIG_PATHS.backup)) {
    try { writeFileSync(LLM_CONFIG_PATHS.backup, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 }); } catch { /* 非阻断 */ }
  }
  return resolveLLMConfig();
}