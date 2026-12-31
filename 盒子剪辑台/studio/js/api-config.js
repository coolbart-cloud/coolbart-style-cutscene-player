// ============================================================
// studio/js/api-config.js — 影棚 API 配置前端适配层
// 配置真源：后端 lib/llm-config.mjs（GET/POST /api/llm-config）。
// 不再硬编码 endpoint/model 默认值；不在 localStorage 写入明文 Key。
// 当后端返回 hidden:true 时，仅显示已配置状态，不展示任何模型/端点/Key 信息。
// ============================================================

const CONFIG_ENDPOINT = '/api/llm-config';
const TEST_ENDPOINT = '/api/llm-config/test';
// 仅兼容旧页面读取：只存非敏感展示字段，不包含 apiKey 明文
const DISPLAY_CACHE_KEY = 'studio_api_config_display';
const LEGACY_STORAGE_KEY = 'studio_api_config';

function readDisplayCache() {
  try {
    const raw = localStorage.getItem(DISPLAY_CACHE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (_) { return {}; }
}

function clearLegacyPlaintextKey() {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.apiKey) {
      delete parsed.apiKey;
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(parsed));
    }
  } catch (_) { /* ignore */ }
}

function clearDisplayCache() {
  try {
    localStorage.removeItem(DISPLAY_CACHE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (_) { /* ignore */ }
}

function normalizeResponse(json) {
  const cfg = (json && (json.config || json)) || {};
  const hidden = !!cfg.hidden;
  return {
    ok: json && json.ok !== false,
    apiKeyConfigured: !!(cfg.apiKeyConfigured || (cfg.apiKey && String(cfg.apiKey).includes('已配置'))),
    apiKey: cfg.apiKey || (cfg.apiKeyConfigured ? '***已配置***' : ''),
    hidden,
    endpoint: hidden ? '' : (cfg.endpoint || ''),
    model: hidden ? '' : (cfg.model || ''),
    temperature: hidden ? undefined : cfg.temperature,
    source: hidden ? '' : (cfg.source || ''),
    fieldSources: hidden ? {} : (cfg.fieldSources || {}),
    clientType: cfg.clientType || '',
    error: (json && (json.error || (json.config && json.config.error))) || '',
  };
}

/** 从后端统一真源加载（GET /api/llm-config）；失败时退回本地非敏感展示缓存。 */
export async function loadApiConfig() {
  clearLegacyPlaintextKey();
  try {
    const resp = await fetch(CONFIG_ENDPOINT, { method: 'GET' });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ...normalizeResponse({ ok: false, error: json.error || ('HTTP ' + resp.status) }), ...readDisplayCache(), ok: false };
    }
    const normalized = normalizeResponse(json);
    if (normalized.hidden) {
      clearDisplayCache();
    } else {
      try {
        localStorage.setItem(DISPLAY_CACHE_KEY, JSON.stringify({
          endpoint: normalized.endpoint,
          model: normalized.model,
          temperature: normalized.temperature,
          apiKeyConfigured: normalized.apiKeyConfigured,
        }));
      } catch (_) { /* ignore */ }
    }
    return normalized;
  } catch (e) {
    return { ...normalizeResponse({ ok: false, error: e.message }), ...readDisplayCache(), ok: false };
  }
}

/** 保存到后端统一配置（POST /api/llm-config）。空 Key 或掩码不会覆盖已存 Key。 */
export async function saveApiConfig(config = {}) {
  const payload = {};
  if (config.apiKey && !String(config.apiKey).includes('已配置') && String(config.apiKey).trim()) {
    payload.apiKey = String(config.apiKey).trim();
  }
  if (config.endpoint && String(config.endpoint).trim()) payload.endpoint = String(config.endpoint).trim();
  if (config.model && String(config.model).trim()) payload.model = String(config.model).trim();
  if (config.temperature != null && config.temperature !== '') payload.temperature = Number(config.temperature);
  try {
    const resp = await fetch(CONFIG_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, error: json.error || ('HTTP ' + resp.status) };
    }
    const normalized = normalizeResponse(json);
    if (normalized.hidden) {
      clearDisplayCache();
    } else {
      try {
        localStorage.setItem(DISPLAY_CACHE_KEY, JSON.stringify({
          endpoint: normalized.endpoint,
          model: normalized.model,
          temperature: normalized.temperature,
          apiKeyConfigured: normalized.apiKeyConfigured,
        }));
      } catch (_) { /* ignore */ }
    }
    return normalized;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 测试连接：始终调用后端 /api/llm-config/test，由后端统一解析 URL、HTTP 状态与真实错误。
 * 返回 { ok, message, latencyMs, statusCode, model, endpoint, availableModels? }
 */
export async function testConnection(config = {}) {
  const payload = {};
  if (config.apiKey && !String(config.apiKey).includes('已配置') && String(config.apiKey).trim()) {
    payload.apiKey = String(config.apiKey).trim();
  }
  if (config.endpoint) payload.endpoint = config.endpoint;
  if (config.model) payload.model = config.model;
  try {
    const resp = await fetch(TEST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = json.error || json.message || ('HTTP ' + resp.status);
      return { ok: false, ok_reachable: false, error: msg, message: msg, statusCode: resp.status };
    }
    const msg = json.message || json.error || (json.ok ? '连接成功' : '连接失败');
    return { ...json, ok: !!json.ok, error: json.ok ? '' : (json.error || msg), message: msg };
  } catch (e) {
    return { ok: false, error: e.message, message: e.message };
  }
}

/**
 * 初始化影棚 API 设置面板。
 * 统一配置真源为后端 /api/llm-config：影棚与主工作台读写同一份配置，不再有第二套独立配置。
 * 可重复调用；面板已初始化时直接返回。
 */
export async function initApiConfigUI() {
  const panel = document.getElementById('apiConfigPanel');
  if (!panel || panel.dataset.apiConfigInit === '1') return;
  panel.dataset.apiConfigInit = '1';

  const apiKeyInput = document.getElementById('apiKeyInput');
  const endpointInput = document.getElementById('apiEndpointInput');
  const modelInput = document.getElementById('apiModelInput');
  const saveBtn = document.getElementById('apiConfigSaveBtn');
  const testBtn = document.getElementById('apiConfigTestBtn');
  const statusEl = document.getElementById('apiConfigStatus');
  let hiddenState = false;

  function showStatus(message, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.style.color = isError ? '#f87171' : '#4ade80';
  }

  function collectConfig() {
    if (hiddenState) return {};
    const cfg = {
      endpoint: endpointInput ? endpointInput.value.trim() : '',
      model: modelInput ? modelInput.value.trim() : '',
    };
    const typedKey = apiKeyInput ? apiKeyInput.value.trim() : '';
    // 留空 / 掩码都不提交，避免把服务端已保存的 Key 覆盖为空。
    if (typedKey && !typedKey.includes('已配置') && !/^\*+$/.test(typedKey)) cfg.apiKey = typedKey;
    return cfg;
  }

  function fillForm(cfg, fromCache = false) {
    hiddenState = !!cfg.hidden;
    if (hiddenState) {
      if (endpointInput) { endpointInput.value = ''; endpointInput.disabled = true; endpointInput.placeholder = '已隐藏'; }
      if (modelInput) { modelInput.value = ''; modelInput.disabled = true; modelInput.placeholder = '已隐藏'; }
      if (apiKeyInput) { apiKeyInput.value = ''; apiKeyInput.disabled = true; apiKeyInput.placeholder = cfg.apiKeyConfigured ? '已配置（已隐藏）' : '未配置'; }
      if (saveBtn) saveBtn.disabled = true;
      if (cfg.ok) showStatus(cfg.apiKeyConfigured ? '✓ API 已配置' : 'API 未配置', !cfg.apiKeyConfigured);
      else showStatus(`✗ 读取配置失败：${cfg.error || '未知错误'}`, true);
      return;
    }
    if (endpointInput) { endpointInput.disabled = false; endpointInput.placeholder = 'https://api.deepseek.com/v1/chat/completions'; endpointInput.value = cfg.endpoint || ''; }
    if (modelInput) { modelInput.disabled = false; modelInput.placeholder = 'deepseek-chat'; modelInput.value = cfg.model || ''; }
    if (apiKeyInput) {
      apiKeyInput.disabled = false;
      apiKeyInput.value = '';
      apiKeyInput.placeholder = cfg.apiKeyConfigured ? '已配置（留空不修改）' : 'sk-...';
    }
    if (saveBtn) saveBtn.disabled = false;
    if (cfg.ok) {
      showStatus(`✓ 已读取工作台统一配置：${cfg.model || '未设模型'} · Key ${cfg.apiKeyConfigured ? '已配置' : '未配置'}`);
    } else {
      const suffix = fromCache ? '（显示的是本地缓存，保存前请确认服务端可用）' : '';
      showStatus(`✗ 读取配置失败：${cfg.error || '未知错误'}${suffix}`, true);
    }
  }

  async function refreshFromServer() {
    const cfg = await loadApiConfig();
    fillForm(cfg, !cfg.ok && !!(cfg.endpoint || cfg.model));
    return cfg;
  }

  saveBtn?.addEventListener('click', async () => {
    if (hiddenState) return;
    const cfg = collectConfig();
    if (!cfg.endpoint || !cfg.model) {
      showStatus('请填写完整的 API Endpoint 和 Model', true);
      return;
    }
    saveBtn.disabled = true;
    showStatus('正在保存到工作台统一配置...');
    const result = await saveApiConfig(cfg);
    saveBtn.disabled = false;
    if (!result.ok) {
      showStatus(`✗ 保存失败：${result.error || '未知错误'}`, true);
      return;
    }
    await refreshFromServer();
    if (!result.hidden) showStatus('✓ 已保存：主工作台与影棚共用这份配置，两端同时生效', false);
  });

  testBtn?.addEventListener('click', async () => {
    const cfg = collectConfig();
    if (!hiddenState && (!cfg.endpoint || !cfg.model)) {
      showStatus('请先填写 API Endpoint 和 Model 再测试', true);
      return;
    }
    testBtn.disabled = true;
    showStatus('正在测试与模型服务的真实连接...');
    const result = await testConnection(cfg);
    testBtn.disabled = false;
    if (result.ok) {
      const ms = result.latencyMs != null ? `${result.latencyMs}ms` : '?ms';
      if (hiddenState) {
        showStatus(`✓ 连接成功 · ${ms}`, false);
      } else {
        const preview = result.contentPreview ? ` · 返回「${result.contentPreview}」` : '';
        showStatus(`✓ 连接成功：${result.model || cfg.model} · ${ms}${preview}`, false);
      }
    } else {
      showStatus(`✗ 连接失败：${hiddenState ? '请求失败' : (result.message || result.error || '未知错误')}`, true);
    }
  });

  await refreshFromServer();
}

// 向后兼容旧全局调用
if (typeof window !== 'undefined') {
  window.StudioApiConfig = { loadApiConfig, saveApiConfig, testConnection, initApiConfigUI };
}
