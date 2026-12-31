// LLM 客户端：优先 coze-coding-dev-sdk（沙箱环境），其次直接 HTTP 调用（本地环境，用户API Key）
import http from 'node:http';
import https from 'node:https';
import { readFile, writeFile, readdir, stat, unlink, rm } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
// 【第 18 轮·页面加载提速】gzip 压缩 + ETag 协商缓存（v4 闭包 159 文件/2MB 且原先 no-store
//   全量重下，换页一次 ~160 个请求；压缩后文本传输量降约 75%，304 复验让二次导航近零下载）。
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { structuresToSchematic, getStructureStats } from './building-exporter.mjs?v=202612292140';
import { askSequenceAdvisor, askAdvisorReview, validateAdvisorSlices } from './pose-advisor.mjs?v=202612292140';
// [第26轮] 截图打标与受控存储 | 三件套落盘 + PNG iTXt 注入 | 契约: 封装相关事项/14-工作项-截图打标与受控存储.md §4
import { saveShot, buildShotIndex, SHOT_DIR } from './lib/shot-store.mjs?v=202612292140';

// [第210轮] 分镜→宏 API 工作流：确定性渲染 + lint 硬门禁
import { storyboardToMacro, parseShotLine } from './js/translation-agent.js?v=202612292140';
// ★ 第71轮：轨迹来源登记（API 成功路径）。词表与判定函数取 shot-lexicon 单一真源，
//   与 1→2 本地渲染器、页面推理面板同一套口径，不另写第二份。
import { matchRigByText, matchRigAliasInText, matchNoMoveIntentInText } from './js/shot-lexicon.js?v=202612292140';
import { lintMacro } from './lib/cli-core.mjs?v=202612292140';
// ★ WP16-D：转换出口统一走共享合同执行器（LLM 成功链 profile=api-llm；确定性降级 profile=api-fallback），
//   不再在 server.mjs 内联维护 annotate → inject → coverage → orphan → follow → retime → wide → lint 顺序。
import { runMacroExitPostProcess } from './js/converters/macro-exit-contract.mjs?v=202612292140';
// [第210轮·主线二升级] macro IR 多节点管线（可单测模块，server 与单测同一份代码）
import { runMacroIrPipeline, buildStoryboardHandoffFacts } from './js/converters/macro-ir-pipeline.js?v=202612292140';
// [第210轮·主线一升级] storyboard IR 多节点管线（两阶段：情感节拍 → 镜头规划）
import { runStoryboardIrPipeline } from './js/converters/storyboard-ir-pipeline.js?v=202612292140';
// ★ 第99轮 W3：2→3 输入分镜退化审计（纯函数，只告警不阻断）。
import { auditStoryboardInput } from './js/converters/storyboard-quality-audit.mjs?v=202612292140';
import { MACRO_IR_HARD_RULES, MACRO_IR_ENUMS } from './js/converters/macro-ir.js?v=202612292140';
// [第218轮] 四条逆向路径管线（跳级/反向）：
//   1→3 故事→宏 = storyboard-ir-pipeline + macro-ir-pipeline 串联
//   2→1 分镜→故事 = storyboard-to-story-pipeline（LLM 叙述合成）
//   3→2 宏→分镜 = macro-to-storyboard-pipeline（LLM 叙事反推）
//   3→1 宏→故事 = macro-to-storyboard-pipeline + storyboard-to-story-pipeline 串联
import { runStoryToMacroPipeline } from './js/converters/story-to-macro-pipeline.js?v=202612292140';
import { buildCombatConversionDiagnostics, extractCombatFactsFromStoryboard, applyCombatExitPostProcess, extractStoryTextFromStoryboard } from './js/narrative/combat-facts.mjs?v=202612292140';
import { runStoryboardToStoryPipeline } from './js/converters/storyboard-to-story-pipeline.js?v=202612292140';
import { runMacroToStoryboardPipeline } from './js/converters/macro-to-storyboard-pipeline.js?v=202612292140';
import { runMacroToStoryPipeline } from './js/converters/macro-to-story-pipeline.js?v=202612292140';

// ============ [第205轮·影棚整体迁移] studio-standalone（5020）→ 沙箱 studio/ ============
// 五条生产路径后端全部并入本服务（5010 单服务原则，不再起 5020）：
//   文件导入/AI直连（已有路由保留）/室内模式/规则驱动/一句话意图
import { handleGenerateProgramme, handleRefineProgramme, handleConstructBuilding, handleValidateBuilding } from './studio/server-buildings.mjs?v=202612292140';
import { handleGrammarGenerateV3 } from './studio/server-grammar.mjs?v=202612292140';
import { handleIntentBuildV3, handleIntentBuildV1, handleSequencerBuild, handleSequencerBuildV3 } from './studio/server-intent.mjs?v=202612292140';
import { handleInteriorBuildV3 } from './studio/server-interior.mjs?v=202612292140';
// LLM 配置运行时更新需同步 ai-builder-server.js 内的配置（影棚 AI 直连路径）
import { updateLLMConfig as updateAIBuilderLLMConfig } from './studio/js/ai-builder-server.js?v=202612292140';
// 统一 API 配置唯一真源 + 统一 OpenAI 兼容 HTTP/SSE 客户端
import { resolveLLMConfig, savePersistedLLMConfig, getPublicLLMConfig, normalizeEndpoint, redactLLMConfigForLog, isLLMHiddenMode } from './lib/llm-config.mjs?v=202612292140';
import { requestLLMOnce, streamLLMRequest, testLLMConnection } from './lib/llm-http.mjs?v=202612292140';

// [M4.2-AB/M4.3-FB] 新增模块 | 反馈循环需写文件，A/B与反馈知识库定位到本文件同级 js/prompt-kb | 风险: 无 | 盲点: 无 | 日期:2026-09-15
const HERE = dirname(fileURLToPath(import.meta.url));
const PROMPT_KB_DIR = join(HERE, 'js', 'prompt-kb');
// AI生成建筑缓存目录（唯一缓存文件，每次生成覆盖）
const BLUEPRINT_CACHE_DIR = join(HERE, '..', '蓝图资产库', '_cache');
const BLUEPRINT_CACHE_FILE = join(BLUEPRINT_CACHE_DIR, 'latest.json');
// 蓝图资产库根目录
const BLUEPRINT_LIB_DIR = join(HERE, '..', '蓝图资产库');
// WP36-7：本地服务端大蓝图暂存库（原始压缩文件 + meta 分文件落盘，按量级与浏览器 IndexedDB 分层）
const BLUEPRINT_STORE_DIR = join(HERE, '..', '蓝图暂存库');

// ★ 第70轮：实现下方注释承诺的 .env 读取。
//   第64-65 行注释写「写 .env（不入库）即可恢复 LLM 功能」，但代码里从来没有加载 .env 的逻辑
//   ⇒ 换终端、重启服务、换机器后必须手工 export，否则整条 LLM 路径静默退回降级。
//   取证：本轮部署新 Key 时，只有启动命令前缀带环境变量才生效，重启后即失效。
//   纪律：不引第三方依赖，只解析 KEY=VALUE；已存在的真实环境变量优先，不被文件覆盖。
function loadDotEnvFile() {
  try {
    const p = join(HERE, '.env');
    if (!existsSync(p)) return;
    for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch { /* 读不到就按无配置处理，不吞掉后续真实报错 */ }
}
loadDotEnvFile();

// ============ LLM 配置（唯一真源：lib/llm-config.mjs）============
// 优先级：当前界面输入 → api-config.json → 备份/api-config.backup.json → env/默认值。
// 这里只保留运行时镜像变量供既有调用点读取；修改配置必须走 applyLLMConfigUpdate() 写盘并同步。
let _llmRuntimeConfig = resolveLLMConfig();
let LLM_API_KEY = _llmRuntimeConfig.apiKey;
let LLM_API_ENDPOINT = _llmRuntimeConfig.endpoint;

// ============ 姿态检测用的 Python 解释器 ============
// 为什么不能写死 'python'：PATH 上的 python 是 WorkBuddy 自带的 vendor python
// （D:/mac/WorkBuddy/resources/vendor/python），它是安装包的一部分，2026-10-15 与 10-17 两次升级
// 把它连同其中的 numpy/Pillow/onnxruntime/cv2 整体替换掉，姿态端点因此静默变 500。
// 依赖装在不会被升级覆盖的独立 venv 里，路径记在 posepython.txt。
//
// 解析优先级：POSEPYTHON 环境变量 > posepython.txt 第一条非注释行 > 'python'
// 这个三级顺序不是随便定的：如果只认环境变量，那么换个人重启服务、或者换个终端，
// 就会静默退回默认解释器 —— 那正是「上次能跑，这次 500」的复现方式。
// 判据 check 的 C6-8 用同一套解析规则，所以它问到的解释器和 server 用的是同一个。
function resolvePosePython() {
  if (process.env.POSEPYTHON) return process.env.POSEPYTHON;
  try {
    const cfg = join(HERE, 'posepython.txt');
    if (existsSync(cfg)) {
      const line = readFileSync(cfg, 'utf8').split(/\r?\n/)
        .map(s => s.trim()).find(s => s && !s.startsWith('#'));
      if (line) return line;
    }
  } catch { /* 读不到就回落，不吞掉后续的真实报错 */ }
  return 'python';
}
const PYTHON_BIN = resolvePosePython();

// ============ 直接 HTTP LLM 客户端（OpenAI 兼容接口）============
class DirectLLMClient {
  constructor() {
    this.name = 'direct-http';
  }

  async invoke(messages, options = {}) {
    const _cfg = options.config || resolveLLMConfig();
    const model = options.model || _cfg.model;
    const temperature = options.temperature ?? _cfg.temperature ?? 0.3;

    // thinking 归一透传：端点只接受对象形态（字符串 'disabled' 实测 422）；
    // 'disabled' / 'enabled'（忽略大小写与首尾空白）→ { type }；对象原样透传；其余不写该键。
    let _thinking;
    if (typeof options.thinking === 'string') {
      const _t = options.thinking.trim().toLowerCase();
      if (_t === 'disabled' || _t === 'enabled') _thinking = { type: _t };
    } else if (options.thinking && typeof options.thinking === 'object') {
      _thinking = options.thinking;
    }
    const _body = {
      model,
      messages,
      temperature,
      max_tokens: options.max_tokens || 4096,
    };
    if (_thinking) _body.thinking = _thinking;
    const payload = JSON.stringify(_body);
    const _requestCfg = {
      endpoint: options.endpoint || _cfg.endpoint,
      apiKey: options.apiKey || _cfg.apiKey,
      connectTimeoutMs: _cfg.connectTimeoutMs,
      timeoutMs: _cfg.timeoutMs,
      streamIdleTimeoutMs: _cfg.streamIdleTimeoutMs,
      model,
    };
    if (options.stream === true || typeof options.onDelta === 'function'
      || typeof options.onReasoning === 'function' || typeof options.onPhase === 'function') {
      return streamLLMRequest({
        ..._requestCfg,
        payload: JSON.stringify({ ..._body, stream: true }),
        onPhase: options.onPhase,
        onDelta: options.onDelta,
        onReasoning: options.onReasoning,
        signal: options.signal,
      });
    }
    return new Promise((resolve, reject) => {
      requestLLMOnce({ ..._requestCfg, payload, signal: options.signal }).then(resolve, reject);
    });
  }
}

let _LLMClient = null;
let _llmLoadTried = false;
async function getLLMClient() {
  if (_llmLoadTried) return _LLMClient;
  _llmLoadTried = true;

  // 1. 优先尝试 coze-coding-dev-sdk（沙箱环境）
  const candidates = [
    '/usr/lib/node_modules/coze-coding-dev-sdk/dist/esm/index.mjs',
    'coze-coding-dev-sdk',
  ];
  for (const spec of candidates) {
    try {
      const mod = await import(spec);
      const Client = mod.LLMClient || mod.default?.LLMClient;
      if (Client) { _LLMClient = Client; break; }
    } catch (_) { /* 尝试下一个候选 */ }
  }

  // 2. 降级到直接 HTTP 客户端（本地环境，用户 API Key）
  if (!_LLMClient && LLM_API_KEY) {
    _LLMClient = DirectLLMClient;
  }

  return _LLMClient;
}

/** 统一配置更新入口：/api/settings 与 /api/llm-config 都走这里（写盘 → 更新运行时镜像 → 重建客户端）。 */
function applyLLMConfigUpdate(partial = {}) {
  // 隐藏配置模式：由外部启动参数托管，忽略界面/接口写入，也不在项目目录落盘
  if (isLLMHiddenMode()) return resolveLLMConfig();
  const saved = savePersistedLLMConfig(partial);
  _llmRuntimeConfig = saved;
  LLM_API_KEY = saved.apiKey;
  LLM_API_ENDPOINT = saved.endpoint;
  LLM_MODEL = saved.model;
  LLM_TEMPERATURE = saved.temperature;
  _llmLoadTried = false;
  _LLMClient = null;
  try {
    updateAIBuilderLLMConfig({ apiKey: saved.apiKey, endpoint: saved.endpoint, model: saved.model });
  } catch (_) { /* 影棚 AI 模块会自行从统一真源读取，不影响主流程 */ }
  return saved;
}

/**
 * WP15-D 请求级 RunContext：模型/温度等请求参数只影响本次调用，不再写全局 LLM_MODEL/LLM_TEMPERATURE。
 * 优先级仍走唯一真源 resolveLLMConfig()：请求覆盖 → 已保存配置 → 备份 → env → 默认值。
 */
function createRunContext(source = {}) {
  const overrides = {};
  const src = source && typeof source === 'object' ? source : {};
  if (typeof src.model === 'string' && src.model.length < 64) overrides.model = src.model;
  if (src.temperature != null && +src.temperature > 0 && +src.temperature <= 2) {
    overrides.temperature = +src.temperature;
  }
  if (typeof src.endpoint === 'string' && src.endpoint) overrides.endpoint = src.endpoint;
  if (typeof src.apiKey === 'string' && src.apiKey) overrides.apiKey = src.apiKey;
  const cfg = resolveLLMConfig(overrides);
  return {
    config: cfg,
    model: cfg.model,
    temperature: cfg.temperature,
    endpoint: cfg.endpoint,
    source: Object.keys(overrides).length ? 'request' : 'persisted',
    invokeOptions(extra = {}) {
      return { config: cfg, model: cfg.model, temperature: cfg.temperature, ...extra };
    },
  };
}

/** 脱敏后的当前生效配置（供界面 /api/settings 与 /api/llm-config GET 使用，不含明文 Key）。 */
function getMaskedRuntimeLLMConfig() {
  const pub = getPublicLLMConfig();
  return {
    ...pub,
    clientType: pub.apiKeyConfigured ? 'direct-http' : 'none',
  };
}

// 导入确定性转换引擎作为 fallback
import translationEngine from './js/translation-engine.js?v=202612292140';

// 导入动态提示词引擎（4层架构：知识库+动态组装+模板+验证）
import { detectScene, buildSystemPrompt } from './js/dynamic-prompt-engine.js?v=202612292140';
// 第106轮 W4：锚点提示按转换方向分流；值域仍由 lib 内部从 cinematic-grammar 派生。
import { buildAnchorBrief } from './lib/anchor-brief.mjs?v=202612292140';
import { validateAndFix, validateStoryboard } from './js/output-validator.js?v=202612292140';

const PORT = Number(process.env.DEPLOY_RUN_PORT || 5000);
const ROOT = normalize(process.env.COD_WORKSPACE_PATH || process.cwd());
// 蓝图资产库根目录（与projects平行）
const ASSET_LIB_ROOT = normalize(join(ROOT, '..', '蓝图资产库'));

// ============ [M4.1] 性能监控中间件 | 按调用记录耗时/输入输出长度/token/降级/场景/质量分，按小时聚合，仅保留最近24h | 风险: 单小时调用量极大(>10000)时内存仍增长，后续可持久化到文件 | 盲点: token提取依赖LLM响应usage.total_tokens，缺失记null；P50/P95/P99仅在GET /api/performance时排序计算，不在每次请求计算 | 日期:2026-09-15
const PERF_RETENTION_MS = 24 * 60 * 60 * 1000;
const PERF_PATH = join(PROMPT_KB_DIR, 'performance.json');
const perfState = { records: [], _saveTimer: null }; // 元素: {ts, hour, durationMs, inputLen, outputLen, tokens, fallback, sceneType, qualityScore}

// [M4.5-PERSIST] 性能监控持久化 | 原因: 服务器重启后内存数据丢失，totalCalls归零，无法积累长期性能趋势 | 风险: 频繁写入磁盘影响性能，采用防抖(2s)批量写入 | 盲点: 24h保留策略下文件大小可控（约1万条记录<1MB），但极端高并发下可能增长 | 日期:2026-09-16
async function loadPerfState() {
  try {
    const raw = await readFile(PERF_PATH, 'utf8');
    const data = JSON.parse(raw);
    if (Array.isArray(data.records)) {
      const cutoff = Date.now() - PERF_RETENTION_MS;
      perfState.records = data.records.filter(r => r.ts >= cutoff);
      console.log(`[Perf] 加载 ${perfState.records.length} 条历史性能记录`);
    }
  } catch (e) {
    console.log(`[Perf] 无历史性能数据或加载失败，使用空态: ${e.message}`);
  }
}

function schedulePerfSave() {
  if (perfState._saveTimer) clearTimeout(perfState._saveTimer);
  perfState._saveTimer = setTimeout(async () => {
    try {
      await writeFile(PERF_PATH, JSON.stringify({ records: perfState.records, savedAt: new Date().toISOString() }, null, 2), 'utf8');
    } catch (e) {
      console.error(`[Perf] 持久化写入失败: ${e.message}`);
    }
  }, 2000); // 防抖2秒批量写入
}

function hourKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}`;
}

function recordPerf(rec) {
  const ts = Date.now();
  rec.ts = ts;
  rec.hour = hourKey(ts);
  perfState.records.push(rec);
  // 清理24h前记录（按时间顺序追加，从头剔除）
  const cutoff = ts - PERF_RETENTION_MS;
  while (perfState.records.length && perfState.records[0].ts < cutoff) perfState.records.shift();
  // [M4.5-PERSIST] 持久化：防抖2秒批量写入磁盘
  schedulePerfSave();
}

// 最近-rank 百分位
function percentile(sortedArr, p) {
  if (!sortedArr.length) return null;
  const rank = Math.ceil(p * sortedArr.length);
  const idx = Math.min(sortedArr.length - 1, Math.max(0, rank - 1));
  return sortedArr[idx];
}

function buildPerformanceReport() {
  const recs = perfState.records;
  const totalCalls = recs.length;
  const durations = recs.map(r => r.durationMs).sort((a, b) => a - b);
  const avg = (arr) => arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : null;
  const avgDuration = avg(durations);
  const tokensArr = recs.filter(r => typeof r.tokens === 'number').map(r => r.tokens);
  const qualityArr = recs.filter(r => typeof r.qualityScore === 'number').map(r => r.qualityScore);
  const fallbackCount = recs.filter(r => r.fallback).length;

  // 场景分桶
  const sceneMap = {};
  for (const r of recs) {
    const sc = r.sceneType || 'unknown';
    if (!sceneMap[sc]) sceneMap[sc] = { calls: 0, durSum: 0, qualSum: 0, qualN: 0 };
    sceneMap[sc].calls++;
    sceneMap[sc].durSum += r.durationMs;
    if (typeof r.qualityScore === 'number') { sceneMap[sc].qualSum += r.qualityScore; sceneMap[sc].qualN++; }
  }
  const sceneBreakdown = {};
  for (const [sc, m] of Object.entries(sceneMap)) {
    sceneBreakdown[sc] = {
      calls: m.calls,
      avgDuration: Math.round(m.durSum / m.calls),
      avgQuality: m.qualN ? Math.round(m.qualSum / m.qualN) : null,
    };
  }

  // 小时趋势
  const hourMap = {};
  for (const r of recs) {
    if (!hourMap[r.hour]) hourMap[r.hour] = { calls: 0, durSum: 0 };
    hourMap[r.hour].calls++;
    hourMap[r.hour].durSum += r.durationMs;
  }
  const hourlyTrend = Object.entries(hourMap).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([hour, m]) => ({
    hour, calls: m.calls, avgDuration: Math.round(m.durSum / m.calls),
  }));

  const insufficient = totalCalls < 10;
  return {
    totalCalls,
    avgDurationMs: avgDuration ? Math.round(avgDuration) : null,
    p50DurationMs: insufficient ? null : percentile(durations, 0.50),
    p95DurationMs: insufficient ? null : percentile(durations, 0.95),
    p99DurationMs: insufficient ? null : percentile(durations, 0.99),
    avgTokens: tokensArr.length ? Math.round(avg(tokensArr)) : null,
    fallbackRate: totalCalls ? Number((fallbackCount / totalCalls).toFixed(4)) : 0,
    avgQualityScore: qualityArr.length ? Math.round(avg(qualityArr)) : null,
    sceneBreakdown,
    hourlyTrend,
    dataRetention: '24h',
    ...(insufficient && totalCalls > 0 ? { note: '样本不足(<10)，分位数置null' } : {}),
  };
}

// ============ 静态文件服务 ============
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.schematic': 'application/octet-stream',
  '.schem': 'application/octet-stream',
  '.litematic': 'application/octet-stream',
};

// ============ 【第 18 轮】静态资源 gzip + ETag ============
// 可压缩的文本 MIME 前缀；二进制（图片/字体/模型/schematic）不压。
const GZIPPABLE = ['text/html', 'text/css', 'text/javascript', 'application/json', 'text/plain', 'image/svg+xml'];
// gzip 结果缓存：key = path:mtimeMs:size，进程内复用，避免每请求重压大文件。
const gzipCache = new Map();
const GZIP_CACHE_MAX = 512;

function wantsGzip(req, contentType) {
  if (!GZIPPABLE.some((p) => contentType.startsWith(p))) return false;
  const ae = req.headers['accept-encoding'] || '';
  return /\bgzip\b/.test(ae);
}

function gzipFor(filePath, statInfo, data) {
  const key = `${filePath}:${statInfo.mtimeMs}:${statInfo.size}`;
  const hit = gzipCache.get(key);
  if (hit) return hit;
  const gz = zlib.gzipSync(data, { level: 6 });
  if (gzipCache.size >= GZIP_CACHE_MAX) {
    gzipCache.delete(gzipCache.keys().next().value);
  }
  gzipCache.set(key, gz);
  return gz;
}

function etagFor(statInfo) {
  // 弱 ETag：mtime+size 足够判「文件没变」，无需读内容哈希
  return `W/"${statInfo.size.toString(16)}-${statInfo.mtimeMs.toString(16)}"`;
}

async function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  // 安全拦截：API 密钥配置文件与 .env 绝不作为静态资源外发
  if (/(?:^|\/)(?:api-config[^/]*\.json|\.env(?:\..*)?)$/i.test(urlPath.replace(/\\/g, '/'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';
  // [第205轮·影棚整体迁移] 目录路径补 index.html（/studio/ → /studio/index.html）
  else if (urlPath.endsWith('/')) urlPath += 'index.html';

  // 防目录穿越
  const safePath = normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(ROOT, safePath);

  try {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    // 【第 18 轮】no-store → no-cache + ETag：仍每次校验（开发期改动即时生效），
    //   但文件未变走 304——浏览器不发体、服务端不重读盘。
    const st = await stat(filePath);
    const etag = etagFor(st);
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ETag: etag,
    };
    let body = data;
    if (wantsGzip(req, contentType)) {
      body = gzipFor(filePath, st, data);
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(body);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

// ============ 蓝图资产库 ============
const ASSET_FORMATS = ['schematic', 'schem', 'litematic'];
const ASSET_CATEGORIES = [
  { id: '01-建筑', name: '建筑', icon: '🏰' },
  { id: '02-家具', name: '家具', icon: '🪑' },
  { id: '03-室外', name: '室外', icon: '⛲' },
  { id: '04-自然', name: '自然', icon: '🌳' },
];

async function listAssetFiles() {
  const result = {};
  for (const fmt of ASSET_FORMATS) {
    result[fmt] = {};
    for (const cat of ASSET_CATEGORIES) {
      const dirPath = join(ASSET_LIB_ROOT, fmt, cat.id);
      try {
        const files = await readdir(dirPath);
        const blueprintFiles = files.filter(f =>
          f.endsWith('.schematic') || f.endsWith('.schem') || f.endsWith('.litematic')
        );
        const fileInfos = [];
        for (const f of blueprintFiles) {
          try {
            const s = await stat(join(dirPath, f));
            fileInfos.push({
              name: f,
              size: s.size,
              sizeKB: Math.round(s.size / 1024 * 10) / 10,
              url: '/blueprint-assets/' + fmt + '/' + cat.id + '/' + encodeURIComponent(f),
            });
          } catch (e) { /* skip */ }
        }
        result[fmt][cat.id] = fileInfos;
      } catch (e) {
        result[fmt][cat.id] = [];
      }
    }
  }
  return { formats: ASSET_FORMATS, categories: ASSET_CATEGORIES, files: result };
}

async function serveAssetFile(req, res) {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const relPath = urlPath.replace('/blueprint-assets/', '');
  const safePath = normalize(relPath).replace(/^(\.\.(\/|\\))+/, '');
  const filePath = join(ASSET_LIB_ROOT, safePath);
  try {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Asset Not Found');
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => { chunks.push(c); });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw || '{}'));
      }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes = 512 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) { reject(new Error('文件超过上限 ' + maxBytes + ' 字节')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJSON(res, code, obj) {
  // 守卫：异步回调（如 open-folder 的子进程回调）晚到时响应可能已发出，避免 ERR_HTTP_HEADERS_SENT 未捕获崩溃。
  if (res.headersSent) return;
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// [CLEANUP] 已删除旧提示词三层体系注释头（Fixed+Template+Rule 旧说明）| 2026-09-15 | 被 js/dynamic-prompt-engine.js 的7层组装替代

// ★ 第70轮：模型名由 'deepseek-chat' 改为 'deepseek-flash'。
//   取证：用新 Key 请求 https://api.deepseek.com/v1/models 返回 200，模型只有
//   deepseek-flash 与 deepseek-v4-pro 两个 id，无 'deepseek-chat'。
//   旧名导致每次请求 400，被降级门禁判为「LLM 不可用」，六条 API 路径全部落到本地链路。
//   单次实测 deepseek-flash 在 max_tokens=2000 下正常返回正文（32 字，finish=stop）。
let LLM_MODEL = _llmRuntimeConfig.model;
let LLM_TEMPERATURE = Number(_llmRuntimeConfig.temperature) || 0.3;

// [CLEANUP] 已删除旧提示词系统代码块（FIXED_LAYER/RULE_LAYER/SCENE_TEMPLATES/detectSceneType/
//           buildTemplateLayer/buildStepSystemPrompt/buildSceneConstraints，约270行）| 2026-09-15
//           被 js/dynamic-prompt-engine.js 的 detectScene/buildSystemPrompt 替代


// ============ LLM 四步推理链（story → storyboard）============
// 每步 system prompt 由 dynamic-prompt-engine 的 buildSystemPrompt() 动态构建（7层组装：
// 基础角色→场景约束→动作规则→镜头语法→模板层→连贯性→输出格式）
// 这里只定义 name/goal/user，system 在运行时动态生成
const LLM_CHAIN = [
  {
    name: '情感节拍语义',
    goal: '把故事拆解为带功能/电荷/强度/潜台词的情感节拍序列',
    user: (story) => `请分析下面这个故事的情感节拍序列：\n\n${story}`,
  },
  {
    name: '镜头叙事语义',
    goal: '把情感节拍映射为带景别/角度/运动/意图的镜头',
    user: (story, prev) => `故事：\n${story}\n\n已分析的情感节拍序列：\n${prev}\n\n请据此规划镜头序列。`,
  },
  {
    name: '表演潜台词',
    goal: '为角色编排有潜台词动机的动作（仅用22个动作ID+2辅助命令）',
    user: (story, prev) => `故事：\n${story}\n\n已分析结果：\n${prev}\n\n请据此为两个角色编排表演动作。`,
  },
  {
    name: '节奏规划与分镜合成',
    goal: '用预备-动作-停顿的节奏对比合成最终分镜脚本',
    user: (story, prev) => `故事：\n${story}\n\n已分析结果：\n${prev}\n\n请据此合成最终分镜脚本。`,
  },
];

// 22个有效动作 + 2个辅助命令（用于第3步输出校验）
// ★ 第184轮：本地 24 动作副本已废弃 —— 与核心引擎 31 动作脱节，
//   导致 LLM 产出 fly/leap_fwd/leap_back/slide/pose/look_at/remove 被拒收。
//   改用 js/node-registry.js 单一真值。
import { isActionType } from './js/node-registry.js?v=202612292140';
const VALID_ACTIONS = null;   // 已由 isActionType() 取代，保留引用点便于回溯

async function runLLMChain(story, config = {}) {
  const Client = await getLLMClient();
  if (!Client) throw new Error('LLM SDK not available in this environment');
  const client = new Client();
  const runCtx = config.runCtx || createRunContext(config);

  // 构建上下文：检测场景类型（使用动态提示词引擎的多字词匹配），用于模板层注入
  // [M4.2] sceneConfidence | detectScene 返回值改为 {sceneType, confidence}，这里取 sceneType；本路径走 validateStoryboard 不涉及 validateAndFix 置信度扣分 | 风险: 无 | 盲点: 无 | 日期:2026-09-15
  const sceneDetect = detectScene(story);
  const ctx = {
    sceneType: sceneDetect.sceneType,
    sceneConfidence: sceneDetect.confidence,
    story,
  };
  console.log(`[LLM Chain] story="${story.slice(0,50)}..." sceneType=${ctx.sceneType} (dynamic-engine)`);

  let prev = '';
  const trace = [];
  let totalTokens = 0; // [M4.1] 性能监控 | 累加 usage.total_tokens

  for (let i = 0; i < LLM_CHAIN.length; i++) {
    const step = LLM_CHAIN[i];
    // 动态构建 system prompt：使用动态提示词引擎，按场景只注入相关动作
    const system = buildSystemPrompt('story_to_storyboard', ctx.sceneType, { stepIndex: i });
    const userMsg = step.user(story, prev);
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: userMsg },
    ];

    const resp = await client.invoke(messages, runCtx.invokeOptions({ thinking: 'disabled' }));

    prev = resp.content || '';
    // [M4.1] 性能监控 | 提取token，缺失记0 | 风险: 见runLLMChainMacro | 盲点: 无 | 日期:2026-09-15
    const stepTokens = resp?.raw?.usage?.total_tokens;
    if (typeof stepTokens === 'number') totalTokens += stepTokens;

    // 第3步（表演潜台词）后：验证动作 ID，替换无效动作为 idle
    if (i === 2 && prev) {
      prev = prev.replace(/"action"\s*:\s*"(\w+)"/g, (match, actionId) => {
        if (isActionType(actionId)) return match;
        return `"action":"idle"`;
      });
    }

    trace.push({
      index: i + 1,
      name: step.name,
      goal: step.goal || '',
      sceneType: ctx.sceneType,
      systemPromptLength: system.length,
      summary: prev.slice(0, 300),
    });
  }

  // 格式化分镜输出：把 LLM 产出的文本规范化为系统期望的分镜格式
  const normalizedOutput = _normalizeLLMStoryboard(prev);

  // 第4层：分镜输出验证与自动修正（LLM主路径）
  let finalOutput = normalizedOutput;
  let storyboardValidation = null;
  try {
    storyboardValidation = validateStoryboard(normalizedOutput, ctx.sceneType);
    if (storyboardValidation && storyboardValidation.fixed) {
      finalOutput = storyboardValidation.fixed;
      console.log(`[LLM Chain] storyboard-validator: ${storyboardValidation.stats.totalShots} shots, ${storyboardValidation.stats.fixedCount} issues fixed`);
    }
  } catch (e) {
    console.error(`[LLM Chain] storyboard-validator error: ${e.message}`);
  }

  return { output: finalOutput, trace, mode: 'llm', promptCount: LLM_CHAIN.length, sceneType: ctx.sceneType, sceneConfidence: ctx.sceneConfidence, storyboardValidation, tokens: totalTokens };
}

// ============ LLM 两步推理链（storyboard → macro）============
// 分镜→宏语言转换：第一步分析分镜结构，第二步生成宏语言
const MACRO_LLM_CHAIN = [
  {
    name: '分镜结构解析',
    goal: '从分镜脚本中提取场景类型、角色动作、时间轴、镜头序列，输出自然语言分析',
    user: (storyboard) => `请用自然语言分析下面的分镜脚本，不要输出JSON或代码块。分析内容包括：1)场景氛围描述 2)每个镜头的时间区间和景别 3)每个角色的动作及其时间点 4)动作之间的先后关系和互动配对。\n\n分镜脚本：\n${storyboard}`,
  },
  {
    name: '宏语言生成',
    goal: '根据分镜结构分析，生成严格符合格式的宏语言脚本（场景+人物A/B+镜头+字幕）',
    user: (storyboard, prev) => `分镜脚本：\n${storyboard}\n\n结构化分析：\n${prev}\n\n请根据以上分析生成宏语言脚本。严格按照以下格式输出，不要输出JSON，不要输出markdown代码块，不要解释：\n\n[场景]\ntype=场景类型\n\n[人物A]\nskin=角色皮肤 pos=x,y,z\n时间: 动作名 参数=值\n时间: 动作名 参数=值\n\n[人物B]\nskin=角色皮肤 pos=x,y,z\n时间: 动作名 参数=值\n\n[镜头]\n时间: 转场/镜头命令\n\n要求：\n1)动作行格式为"时间: 动作名 参数=值"，如"0.5: wave dur=2.5 intensity=0.8"\n2)动作只能从允许的动作列表中选择\n3)行走后接其他动作必须先stop（约0.3-0.5s）\n4)A/B互动动作要有0.2-0.4s的时间错位，不要同一秒做同一动作\n5)每个动作必须有dur参数，社交/战斗动作必须有intensity参数\n6)互动前先face面向对方`,
  },
];

// [M3-G] 思维链推理 | 在宏语言生成步骤的systemPrompt末尾追加CoT要求，让LLM先输出<analysis>分析再输出宏语言 | 风险：分析部分增加约200token输出，增加LLM响应时间与token消耗 | 盲点：LLM可能不严格遵守<analysis>标签格式（拼写错误/中文标签/不闭合） | 日期:2026-09-15
const MACRO_COT_PROMPT = `
【思维链推理要求】
在输出宏语言之前，请先用<analysis>标签输出你的分析（不超过200字）：
1. 场景类型识别及依据
2. 角色关系和交互模式
3. 动作序列规划（关键动作及顺序）
4. 节拍划分（每个时间段的主要动作）
5. 关键参数决策（intensity/speed/duration的选择理由）

分析完成后，空一行，直接输出纯文本宏语言（不要用<macro>标签包裹宏语言内容）。
`;

// ============ [M4.2-AB] A/B 提示词配置加载 | 从 js/prompt-kb/ab-configs.json 读取多套配置，?ab=name 指定 | 风险: 配置应用经 buildSystemPrompt 的 options 开关生效，CoT 开关在本函数内控制；若后续引擎层调整需同步 | 盲点: 单次对比无统计意义，先搭框架；/api/ab-compare 多次LLM调用已加超时保护 | 日期:2026-09-15
let _abConfigsCache = null;
async function loadABConfigs() {
  if (_abConfigsCache) return _abConfigsCache;
  try {
    const raw = await readFile(join(PROMPT_KB_DIR, 'ab-configs.json'), 'utf8');
    _abConfigsCache = JSON.parse(raw);
  } catch (e) {
    console.error(`[A/B] 加载 ab-configs.json 失败，回退默认: ${e.message}`);
    _abConfigsCache = { configs: {}, default: 'full' };
  }
  return _abConfigsCache;
}

async function resolveABConfig(name) {
  const all = await loadABConfigs();
  const key = (name && all.configs[name]) ? name : (all.default || 'full');
  const cfg = all.configs[key] || {
    mechanismSummary: true, chainOfThought: true, fewShot: true, errorWarning: true, templateLayer: true,
  };
  return { key, cfg };
}

/**
 * runLLMChainMacro — 分镜→宏语言的LLM转换主路径
 * 使用动态提示词引擎（按场景只注入相关动作）+ 输出验证器（validateAndFix）
 * config.abConfig: {key, cfg} A/B配置（可选），控制各提示词层开关与思维链
 */
async function runLLMChainMacro(storyboard, config = {}) {
  const Client = await getLLMClient();
  if (!Client) throw new Error('LLM SDK not available in this environment');
  const client = new Client();
  const runCtx = config.runCtx || createRunContext(config);

  // 检测场景类型（使用动态提示词引擎的多字词匹配）
  // [M4.2] sceneConfidence | detectScene 返回 {sceneType, confidence}，取两者并把 confidence 透传给 validateAndFix | 风险: 无 | 盲点: 无 | 日期:2026-09-15
  const sceneDetect = detectScene(storyboard);
  const sceneType = sceneDetect.sceneType;
  const sceneConfidence = sceneDetect.confidence;
  console.log(`[LLM Macro Chain] storyboard length=${storyboard.length}, sceneType=${sceneType}, sceneConfidence=${sceneConfidence}`);

  const ab = config.abConfig || null; // [M4.2-AB] A/B配置，默认null=full
  const abCfg = ab ? ab.cfg : { mechanismSummary: true, chainOfThought: true, fewShot: true, errorWarning: true, templateLayer: true };

  let prev = '';
  const trace = [];
  let totalTokens = 0; // [M4.1] 性能监控 | 跨步骤累加 usage.total_tokens，供 /api/performance 统计

  for (let i = 0; i < MACRO_LLM_CHAIN.length; i++) {
    const step = MACRO_LLM_CHAIN[i];
    // 动态构建 system prompt：使用动态提示词引擎，按场景只注入相关动作
    // [M4.2-AB] A/B配置 | 把各层开关经 options 传入 buildSystemPrompt（默认全部开启） | 风险: 见函数头注释 | 盲点: 无 | 日期:2026-09-15
    let system = buildSystemPrompt('storyboard_to_macro', sceneType, {
      stepIndex: i,
      abMechanismSummary: abCfg.mechanismSummary,
      abFewShot: abCfg.fewShot,
      abErrorWarning: abCfg.errorWarning,
      abTemplateLayer: abCfg.templateLayer,
    });
    // [M3-G] 思维链推理 | 仅在最终宏语言生成步骤（最后一步）追加CoT要求
    // [M4.2-AB] A/B配置 | chainOfThought=false 时不追加CoT（如 basic/no_cot） | 风险: 关闭后输出可能质量下降但更快 | 盲点: 无 | 日期:2026-09-15
    if (i === MACRO_LLM_CHAIN.length - 1 && abCfg.chainOfThought !== false) {
      system = system + MACRO_COT_PROMPT;
    }
    const userMsg = step.user(storyboard, prev);
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: userMsg },
    ];

    const resp = await client.invoke(messages, runCtx.invokeOptions({ thinking: 'disabled' }));

    prev = resp.content || '';
    // [M4.1] 性能监控 | 从LLM响应raw.usage提取token；不同API格式不同，缺失则记0 | 风险: 提取不准 | 盲点: coze SDK返回结构未知时记0 | 日期:2026-09-15
    const stepTokens = resp?.raw?.usage?.total_tokens;
    if (typeof stepTokens === 'number') totalTokens += stepTokens;

    trace.push({
      index: i + 1,
      name: step.name,
      goal: step.goal || '',
      sceneType,
      systemPromptLength: system.length,
      summary: prev.slice(0, 300),
    });
  }

  // [M3-G] 思维链推理 | 解析LLM输出中的<analysis>标签，分离分析部分与宏语言部分 | 风险：LLM标签拼写错误/中文标签/不闭合会导致解析失败 | 盲点：分析部分不传递给validator，validator只处理宏语言部分；fallback路径无此字段 | 日期:2026-09-15
  let extractedAnalysis = '';
  let macroText = prev; // 默认兼容旧格式：无analysis标签时整个输出作为宏语言
  {
    // 兼容多种开标签写法：<analysis>、<Analysis>、<ANALYSIS>、<分析>、带空格的标签
    const openMatch = prev.match(/<\s*analysis\s*>/i) || prev.match(/<\s*分析\s*>/);
    if (openMatch) {
      const openTag = openMatch[0];
      // 由开标签推导闭标签（保持大小写不敏感匹配）
      const tagName = openTag.replace(/[<>\s/]/g, '');
      const closeRe = new RegExp('</\\s*' + tagName + '\\s*>', 'i');
      const closeMatch = prev.match(closeRe);
      if (closeMatch) {
        extractedAnalysis = prev.slice(openMatch.index + openTag.length, closeMatch.index).trim();
        macroText = prev.slice(closeMatch.index + closeMatch[0].length).trim();
      } else {
        // 有开标签无闭标签：将开标签后全部内容视为分析，宏语言留空（交由格式检查/validator处理）
        extractedAnalysis = prev.slice(openMatch.index + openTag.length).trim();
        macroText = '';
      }
    }
    if (extractedAnalysis) {
      console.log(`[LLM Macro Chain] extracted analysis (${extractedAnalysis.length} chars), macro body=${macroText.length} chars`);
    }
  }

  // 格式检查：如果LLM输出的是JSON格式而不是宏语言文本，抛出异常触发降级
  // [M3-G] 思维链推理 | 格式检查改用剥离<analysis>后的macroText，避免分析文本干扰JSON/宏语言格式判定 | 风险：分析文本中若含[开头字符可能误判 | 盲点：无 | 日期:2026-09-15
  const trimmedPrev = macroText.trim();
  const isJsonOutput = trimmedPrev.startsWith('[') || trimmedPrev.startsWith('{') ||
    trimmedPrev.startsWith('```json') || trimmedPrev.startsWith('```');
  const hasMacroFormat = trimmedPrev.includes('[场景]') || trimmedPrev.includes('[人物A]') ||
    /^\d+(\.\d+)?\s*:\s*\w+/m.test(trimmedPrev);
  if (isJsonOutput && !hasMacroFormat) {
    console.error(`[LLM Macro Chain] LLM output is JSON, not macro format. Falling back to deterministic.`);
    throw new Error('LLM output JSON instead of macro format');
  }

  // 第4层：宏语言输出验证与自动修正
  // [M3-G] 思维链推理 | validator只处理宏语言部分（macroText），不把分析文本传给validator | 风险：无 | 盲点：分析质量不影响宏语言校验 | 日期:2026-09-15
  let finalOutput = macroText;
  let macroValidation = null;
  try {
    // [M4.2] sceneConfidence | LLM主路径把 sceneConfidence 传入 validateAndFix 第三参 options，供 calculateQualityScore 在 sceneMatch 维度扣分 | 风险: 无(第三参可选) | 盲点: 无 | 日期:2026-09-15
    macroValidation = validateAndFix(macroText, sceneType, { sceneConfidence });
    if (macroValidation && macroValidation.fixed) {
      finalOutput = macroValidation.fixed;
      console.log(`[LLM Macro Chain] validator: ${macroValidation.stats.totalActions} actions, ${macroValidation.stats.fixedCount} issues fixed`);
    }
  } catch (e) {
    console.error(`[LLM Macro Chain] validator error: ${e.message}`);
  }

  // [M3-G] 思维链推理 | 返回结果增加analysis字段（LLM分析内容，用于调试与质量评估）；若无<analysis>标签则为空字符串 | 风险：fallback确定性路径无此字段 | 盲点：前端需兼容analysis为null/空 | 日期:2026-09-15
  // [M4.1] 质量评分 | 返回结果增加qualityScore字段（从macroValidation透传），供前端展示质量分 | 风险: fallback/异常路径下macroValidation可能为null，用可选链兜底为undefined | 盲点: 前端需兼容qualityScore为undefined | 日期:2026-09-15
  // [M4.1] 性能监控 | 返回tokens（累加usage.total_tokens，无则0）；[M4.4-test] 透传sceneConfidence供test_runner统计 | 风险: 无 | 盲点: 无 | 日期:2026-09-15
  // ★ 第118轮：api 成功分支对齐降级链（第114轮补的 local 全链）—─LLM 产物同样补 nid 标注与双人汇流组注入。
  //   此前只有降级链带注入 ⇒ LLM 可用环境下 api 成功产物永远缺 group+F1-F4 副本，与浏览器 _localFallback、registry local 模式三方不同源。
  //   注入后 lint 不过 ⇒ 视为产物不合规 throw，由调用方既有 catch 转降级（runFallback），不静默放行。
  // ★ 第121轮：链路第4步 normalizeOrphanLaneLines —— LLM 产物里「lane= 无 copyOf=」的镜头行
  //   剥离 lane 降级为相机轴指令（播放器第120轮口径的生成侧对齐），剥离记录进响应 warnings。
  // ★ WP16-D：出口后处理与合同校验统一走共享执行器（profile=api-llm）——
  //   在旧链基础补齐「对白承载归一（补 talk/自然时长）」与「动作→机位覆盖反查」，步骤顺序以
  //   MACRO_EXIT_PROFILES['api-llm'] 为准；lint 或合同不通过即 throw，触发既有降级（产物不合规 → local 全链）。
  let orphanWarnings = [];
  let exitContract = null;
  try {
    const exit = runMacroExitPostProcess(finalOutput, { profile: 'api-llm' });
    orphanWarnings = exit.warnings?.orphan || [];
    exitContract = {
      schema: exit.schema, profile: exit.profile, ok: exit.ok, failedStage: exit.failedStage,
      violations: exit.violations,
      steps: (exit.steps || []).map((step) => ({ name: step.name, status: step.status })),
    };
    if (exit.lintErrors.length) {
      console.error(`[LLM Macro Chain] 注入后 lint 未通过（${exit.lintErrors.length} 条），转降级：${exit.lintErrors[0]}`);
      throw new Error('[post-inject lint] ' + exit.lintErrors[0]);
    }
    if (!exit.ok) {
      const first = exit.violations[0];
      console.error(`[LLM Macro Chain] 出口合同未通过（${exit.violations.length} 条，阶段 ${exit.failedStage}），转降级：${first?.code || ''} ${first?.message || ''}`);
      throw new Error('[post-inject contract] ' + (first?.message || 'macro exit contract failed'));
    }
    finalOutput = exit.text;
  } catch (e) {
    console.error(`[LLM Macro Chain] 注入失败，产物不合规：${e.message}`);
    throw e;   // 触发调用方既有降级（产物不合规 → local 全链）
  }

  return { output: finalOutput, trace, mode: 'llm', promptCount: MACRO_LLM_CHAIN.length, sceneType, sceneConfidence, macroValidation, analysis: extractedAnalysis, qualityScore: macroValidation?.qualityScore, tokens: totalTokens, abConfigKey: ab?.key || null, warnings: orphanWarnings, ...(exitContract ? { exitContract } : {}) };
}

// ============ LLM 输出格式容错 ============
// 统一归一化为新格式：镜头N (起-止s)：景别·视角 | 描述 → 轨迹
// 兼容旧格式（景别 | 俯仰角 | 距离 | 描述 → 轨迹）与三字段/无分隔符格式（距离数字、俯仰角度数会被丢弃，仅保留视角关系词）
function _normalizeLLMStoryboard(text) {
  if (!text || typeof text !== 'string') return text;

  const lines = text.split('\n');
  const out = [];

  for (let line of lines) {
    const trimmed = line.trim();
    // 跳过空行（保留一个空行分隔）
    if (trimmed === '') { out.push(''); continue; }

    // 跳过【场景氛围】行（非标准格式，对照表不需要）
    if (/^【.*】/.test(trimmed)) continue;

    // 跳过纯 JSON 标记行（如 ```json 或 ```）
    if (/^```/.test(trimmed)) continue;

    // 跳过"切charX"等剪辑标记行
    if (/^切/.test(trimmed)) continue;

    // 匹配分镜行：镜头N (起始-结束s?)：<rest>
    const m = line.match(/^镜头(\d+)\s*\(([\d.]+)-([\d.]+)s?\)[：:]\s*(.+)/);
    if (m) {
      const [, num, start, end, rest] = m;
      // 标准化时间格式（确保有小数点）
      const sStr = start.includes('.') ? start : start + '.0';
      const eStr = end.includes('.') ? end : end + '.0';

      const normalized = _normalizeShotRest(rest);
      out.push(`镜头${num} (${sStr}-${eStr}s)：${normalized || rest.trim()}`);
      continue;
    }

    // 非镜头行，保留（可能是 [情感弧线] 等注释行）
    out.push(line);
  }

  // 去除首尾多余空行
  return out.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
}

// 解析并归一化单个镜头的 rest 部分，统一返回 "景别·视角 | 描述 → 轨迹"
function _normalizeShotRest(rest) {
  let body = rest.trim();
  let track = '';
  const arrowIdx = body.indexOf('→');
  if (arrowIdx >= 0) {
    track = body.slice(arrowIdx + 1).trim();
    body = body.slice(0, arrowIdx).trim();
  }

  const parts = body.split('|').map(p => p.trim()).filter(p => p !== '');
  if (parts.length === 0) return null;

  const first = parts[0];
  const dotIdx = first.indexOf('·') >= 0 ? first.indexOf('·') : first.indexOf('•');

  let shotType;
  let view = '';
  let desc;

  if (dotIdx >= 0) {
    // 新格式：景别·视角
    shotType = first.slice(0, dotIdx).trim();
    view = first.slice(dotIdx + 1).trim();
    desc = parts.slice(1).join(' | ').replace(/切char[A-Z]/g, '').trim();
  } else {
    // 旧格式：首段是纯景别，后续段落可能依次为 视角/距离/描述
    shotType = first;
    let anglePart = '';
    const descParts = [];
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i];
      if (/^(俯视|仰视|平视|俯角|仰角|平角)/.test(p)) {
        anglePart = p;                       // 视角段（旧格式带度数）
      } else if (/^距离/.test(p) || /^\d+$/.test(p)) {
        // 距离段（旧格式残留，新格式丢弃）
      } else {
        descParts.push(p);
      }
    }
    const am = anglePart.match(/(俯视|仰视|平视|俯角|仰角|平角)/);
    if (am) view = am[1].replace('俯角', '俯视').replace('仰角', '仰视').replace('平角', '平视');
    desc = descParts.join(' | ').replace(/切char[A-Z]/g, '').trim();
  }

  // 景别别名归一
  const SHOT_MAP = { '大远景': '远景', '过肩镜头': '过肩', 'POV': '主观' };
  if (SHOT_MAP[shotType]) shotType = SHOT_MAP[shotType];

  // 视角关系词归一
  if (view) {
    if (view.includes('俯')) view = '俯视';
    else if (view.includes('仰')) view = '仰视';
    else view = '平视';
  }

  const shotToken = view ? `${shotType}·${view}` : shotType;
  const out = shotToken + (desc ? ` | ${desc}` : '');
  return track ? `${out} → ${track}` : out;
}

// ============ 确定性 fallback（对照表）============
function runFallback(from, to, text) {
  const result = translationEngine.convert(from, to, text);
  let output = result.output;
  let validation = null;
  let exitContract = null;

  // 对宏语言输出执行4层架构的输出验证与自动修正
  if (to === 'macro' && output && typeof output === 'string') {
    // [M4.2] sceneConfidence | fallback降级路径同样把 detectScene 的 confidence 透传给 validateAndFix，保证LLM主路径与降级路径评分口径一致 | 风险: 无 | 盲点: 无 | 日期:2026-09-15
    const sceneDetect = detectScene(text);
    const sceneType = sceneDetect.sceneType;
    const sceneConfidence = sceneDetect.confidence;
    console.log(`[Fallback] ${from}->${to}, sceneType=${sceneType}, sceneConfidence=${sceneConfidence}, running output-validator...`);
    try {
      validation = validateAndFix(output, sceneType, { sceneConfidence });
      if (validation && validation.fixed) {
        output = validation.fixed;
        console.log(`[Fallback] validator fixed ${validation.stats?.fixedCount || 0} issues, ${validation.stats?.issueCount || 0} total`);
      }
    } catch (e) {
      console.error(`[Fallback] output-validator error: ${e.message}`);
    }

    // 【第122轮·根因一号】降级链注入三步（与 api 成功分支、前端 local 链三方同源）：
    //   annotate(nid) → injectGroupCopies(汇流组+F1-F4 副本) → normalizeOrphanLaneLines(孤 lane 剥离)。
    // ★ 第102轮 G1：降级链补齐与成功链/IR 链同源的确定性四步——
    //   applyDefaultAnchors(缺省锚点) → autoFollowWalkCuts(walk 镜随行) → retimeLaneDurations(组窗副本驻留重定时)
    //   → normalizeExtremeWideFraming(极远景取景归一)。lint 不过仍仅告警、保留注入前产物。
    // ★ WP16-D：整串顺序改由共享出口合同执行器 profile='api-fallback' 驱动（单一真源），
    //   并补齐对白承载归一与机位覆盖反查；保留本站点旧语义——合同/lint 不过时保留注入前产物并留下结构化诊断。
    try {
      const exit = runMacroExitPostProcess(output, { profile: 'api-fallback' });
      exitContract = {
        schema: exit.schema, profile: exit.profile, ok: exit.ok, failedStage: exit.failedStage,
        violations: exit.violations,
        steps: (exit.steps || []).map((step) => ({ name: step.name, status: step.status })),
      };
      if (!exit.ok) {
        const first = exit.lintErrors[0] || exit.violations[0]?.message || 'unknown';
        console.error(`[Fallback] 出口合同未通过（阶段 ${exit.failedStage}，${exit.violations.length} 条），保留注入前产物：${first}`);
      } else {
        output = exit.text;
        console.log(`[Fallback] 注入链完成（合同校验通过：nid/汇流组副本/机位覆盖/孤lane/对白承载/缺省锚点/走镜随行/驻留重定时/极远景归一）`);
      }
    } catch (e) {
      console.error(`[Fallback] 注入失败，保留原产物：${e.message}`);
      exitContract = { schema: 'voxel.macro-exit-contract/v1', profile: 'api-fallback', ok: false, failedStage: 'exception', violations: [{ code: 'macro-exit-exception', message: String(e?.message || e) }], steps: [] };
    }
  }

  // WP28-3P：/api/convert 的 storyboard→macro（含 runLLMChainMacro 降级产物）统一过共享战斗出口，补齐 W10 关系透传。
  let combatOutFallback = null;
  if (to === 'macro' && typeof output === 'string' && output.trim()) {
    try {
      combatOutFallback = applyCombatExitPostProcess(output, {
        storyText: from === 'story' ? text : extractStoryTextFromStoryboard(text),
        storyboardText: from === 'storyboard' ? text : undefined,
        lintFn: lintMacro,
      });
      if (combatOutFallback?.text) output = combatOutFallback.text;
    } catch (_) { /* 不阻断 */ }
  }
  return {
    output,
    ...(combatOutFallback ? {
      combatFacts: combatOutFallback.combatFacts,
      combatRelations: combatOutFallback.combatRelations,
      combatWarnings: combatOutFallback.combatWarnings,
      combatDiagnostics: combatOutFallback.combatDiagnostics,
    } : {}),
    ...(exitContract ? { exitContract } : {}),
    trace: result.reasoning.trace.map((s, i) => ({
      index: i + 1,
      name: s.name,
      goal: s.desc || '',
      summary: s.summary,
    })),
    // [M3-G] 思维链推理 | fallback路径的analysis是确定性转换引擎的推理对象（{}为空对象），与LLM路径的CoT分析字符串不同；保证API响应始终带analysis字段，前端不会因缺字段崩溃 | 风险：前端需兼容analysis为对象或字符串两种形态 | 盲点：fallback无LLM思维链 | 日期:2026-09-15
    analysis: result.reasoning.analysis || {},
    mode: 'deterministic',
    validation, // 输出验证结果（含issues列表和修正统计）
    // [M4.1] 质量评分 | fallback路径同样透传qualityScore；非macro方向(to!=="macro")时validation为null，qualityScore为undefined | 风险: 无 | 盲点: 仅macro方向有评分 | 日期:2026-09-15
    qualityScore: validation?.qualityScore,
  };
}

// ============ 设置 API（统一走 lib/llm-config.mjs 同一套解析/持久化）============
function handleSettings(req, res) {
  if (req.method === 'GET') {
    const cfg = getMaskedRuntimeLLMConfig();
    return sendJSON(res, 200, cfg);
  }
  // POST: update settings（写入 api-config.json + 更新运行时镜像；旧 /api/settings 与 /api/llm-config 同源）
  readBody(req).then(body => {
    applyLLMConfigUpdate(body || {});
    const pub = getMaskedRuntimeLLMConfig();
    sendJSON(res, 200, { ok: true, ...pub });
  }).catch(() => sendJSON(res, 400, { error: 'invalid json' }));
}

/** 流式 LLM 测试/调用端点：统一配置 + 统一 SSE 客户端；正文与推理内容严格分开推送。 */
async function handleLLMStream(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const messages = Array.isArray(body?.messages) && body.messages.length
    ? body.messages
    : [{ role: 'user', content: String(body?.prompt || 'ping') }];
  const overrides = {};
  if (body?.apiKey) overrides.apiKey = body.apiKey;
  if (body?.endpoint) overrides.endpoint = body.endpoint;
  if (body?.model) overrides.model = body.model;
  if (body?.temperature != null) overrides.temperature = body.temperature;
  const cfg = resolveLLMConfig(overrides);
  const hidden = isLLMHiddenMode();
  if (!cfg.apiKey) {
    return sendJSON(res, 400, { error: 'API Key 为空', code: 'missing_api_key', ...(hidden ? {} : { model: cfg.model, endpoint: cfg.endpoint }) });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const sendEvent = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const safeLog = redactLLMConfigForLog(cfg);
  if (hidden) {
    console.log(`[llm-stream] request apiKeyConfigured=${safeLog.apiKeyConfigured}`);
    sendEvent('meta', {
      hidden: true,
      stream: true,
      reasoningLabel: '推理内容只用于显示，不参与识别',
    });
  } else {
    console.log(`[llm-stream] request model=${safeLog.model} endpoint=${safeLog.endpoint} source=${safeLog.source} apiKeyConfigured=${safeLog.apiKeyConfigured}`);
    sendEvent('meta', {
      model: safeLog.model,
      endpoint: safeLog.endpoint,
      source: safeLog.source,
      stream: true,
      reasoningLabel: '推理内容只用于显示，不参与识别',
    });
  }
  const ac = new AbortController();
  res.on('close', () => { try { ac.abort(); } catch (_) {} });
  const client = new DirectLLMClient();
  try {
    const result = await client.invoke(messages, {
      config: cfg,
      model: cfg.model,
      temperature: body?.temperature ?? cfg.temperature,
      max_tokens: body?.maxTokens || body?.max_tokens || cfg.maxTokens,
      thinking: body?.thinking,
      stream: true,
      signal: ac.signal,
      onPhase: (phase, extra = {}) => sendEvent('phase', { type: 'phase', phase, ...extra }),
      onReasoning: (delta, info = {}) => sendEvent('reasoning', {
        type: 'reasoning', delta, reasoningChars: info.reasoningChars || 0,
        label: '只用于显示，不参与识别',
      }),
      onDelta: (delta, info = {}) => sendEvent('delta', {
        type: 'delta', delta, contentChars: info.contentChars || 0, reasoningChars: info.reasoningChars || 0,
      }),
    });
    sendEvent('done', {
      type: 'done',
      content: result.content,
      reasoningContent: result.reasoningContent || '',
      reasoningChars: result.reasoningChars || 0,
      finishReason: result.finishReason || null,
      ...(hidden ? {} : { model: result.model || cfg.model, endpoint: cfg.endpoint }),
      reasoningLabel: '推理内容只用于显示，不参与识别',
    });
  } catch (e) {
    if (hidden) console.error(`[llm-stream] error code=${e.code || 'error'} status=${e.statusCode || ''}`);
    else console.error(`[llm-stream] error code=${e.code || 'error'} status=${e.statusCode || ''} msg=${String(e.message || e).slice(0, 300)}`);
    const safeMessage = hidden
      ? (e.code === 'aborted' ? 'LLM 请求已停止' : ('LLM 请求失败' + (e.statusCode ? ` (HTTP ${e.statusCode})` : '')))
      : (e.message || String(e));
    sendEvent('error', {
      type: 'error',
      message: safeMessage,
      code: e.code || 'error',
      statusCode: e.statusCode || null,
      reasoningChars: e.reasoningChars || 0,
      finishReason: e.finishReason || null,
      partialContent: e.partialContent || '',
      partialReasoning: e.partialReasoning || '',
    });
  }
  res.end();
}

// ============ 转换 API ============
async function handleConvert(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { from, to, text, model, temperature, llm } = body;
  if (!from || !to || !text) {
    return sendJSON(res, 400, { error: 'from/to/text required' });
  }
  // 请求级 RunContext（WP15-D）：仅本次请求生效，不写全局 LLM_MODEL/LLM_TEMPERATURE
  const runCtx = createRunContext({ model, temperature });

  // [M4.2-AB] A/B配置 | 解析查询串 ?ab=config_name，仅对 storyboard→macro 主路径生效 | 风险: 配置名不存在时回退full | 盲点: 无 | 日期:2026-09-15
  const urlObj = new URL(req.url, 'http://localhost');
  const abName = urlObj.searchParams.get('ab') || '';
  const abConfig = abName ? await resolveABConfig(abName) : null;

  const isStoryToStoryboard = from === 'story' && to === 'storyboard';
  const isStoryboardToMacro = from === 'storyboard' && to === 'macro';

  // [M4.1] 性能监控中间件 | 包裹整个转换调用，记录耗时/输入输出长度/token/降级/场景/质量分 | 风险: 见模块头注释 | 盲点: 400错误不计入统计 | 日期:2026-09-15
  const perfStart = Date.now();
  let result;
  try {
    if (llm === false) {
      // WP28-4：显式请求无 LLM（llm:false 或前端 llm 下拉选择 no-llm）→ 直接走本地确定性引擎，mode 如实标 local-no-llm
      result = runFallback(from, to, text);
      result.mode = 'local-no-llm';
    } else if (isStoryToStoryboard) {
      // LLM 优先（四步连续开放型提问），失败降级
      result = await runLLMChain(text, { runCtx });
    } else if (isStoryboardToMacro) {
      // LLM 优先（两步推理：分镜结构分析 + 宏语言生成），失败降级
      result = await runLLMChainMacro(text, { abConfig, runCtx });
    } else {
      // 其余方向用对照表
      result = runFallback(from, to, text);
    }
  } catch (e) {
    // WP15-D：鉴权/权限/模型或路由不存在/限流/额度不足属于必须显式上报的 API 错误，
    // 不能伪装成本地规则引擎降级成功；网络不可达或服务端临时故障才明确降级并标注原因。
    const _httpStatus = Number(e?.statusCode ?? e?.status ?? e?.httpStatus ?? e?.error?.status ?? NaN);
    const _code = String(e?.code || e?.error?.code || '').trim();
    const _mustSurface = [401, 402, 403, 404, 429].includes(_httpStatus)
      || /invalid_api_key|authentication|permission|insufficient_quota|model_not_found|rate_limit/i.test(_code);
    if (_mustSurface) {
      const _category = _httpStatus === 401 ? 'auth'
        : _httpStatus === 403 ? 'forbidden'
        : _httpStatus === 404 ? 'not-found'
        : _httpStatus === 429 ? 'rate-limit'
        : 'api-error';
      recordPerf({
        durationMs: Date.now() - perfStart,
        inputLen: String(text || '').length, outputLen: 0, tokens: null,
        fallback: false, sceneType: 'unknown', qualityScore: null,
      });
      return sendJSON(res, _httpStatus >= 400 && _httpStatus < 600 ? _httpStatus : 502, {
        ok: false,
        error: String(e?.message || e || 'llm api error').slice(0, 500),
        code: _code || 'llm_api_error',
        errorClass: _category,
        httpStatus: Number.isFinite(_httpStatus) ? _httpStatus : null,
        degraded: false,
        runContext: { model: runCtx.model, temperature: runCtx.temperature, source: runCtx.source },
      });
    }
    // 网络不可达/超时/临时 5xx → 明确降级到确定性转换，降级原因如实透出
    result = runFallback(from, to, text);
    result.degradedReason = (e?.error?.code || e?.message || 'llm error').slice(0, 120);
    result.mode = 'fallback';
    result.errorClass = _httpStatus ? (_httpStatus === 408 || _httpStatus === 504 ? 'timeout' : 'server') : 'network';
    result.httpStatus = Number.isFinite(_httpStatus) ? _httpStatus : null;
  }

  // [M4.1] 性能监控 | 记录本次调用 | 风险: tokens无usage时为0，按null计 | 盲点: 无 | 日期:2026-09-15
  const durationMs = Date.now() - perfStart;
  recordPerf({
    durationMs,
    inputLen: String(text || '').length,
    outputLen: typeof result.output === 'string' ? result.output.length : 0,
    tokens: (typeof result.tokens === 'number' && result.tokens > 0) ? result.tokens : null,
    fallback: (result.mode === 'fallback' || result.mode === 'deterministic'),
    sceneType: result.sceneType || 'unknown',
    qualityScore: result.qualityScore?.total ?? null,
  });

  return sendJSON(res, 200, result);
}

// ============ [第210轮] 分镜→宏 API 专用工作流端点 ============
// ★ 第227轮：原注释写「对应 js/converters/api/storyboard_to_macro.js 的 WORKFLOW.nodes 四节点」——
//   该 WORKFLOW 常量**已删除**（全项目零导入的死数据，且与真实 trace 已漂移）。
//   真实节点序列以 `js/converters/macro-ir-pipeline.js` 内 push 的 trace 为唯一真相源：
//   extract_fields → constrain_enums + build_ir → serialize_macro → lint（+ repair_loop#N）
//
// 为什么新建端点而非复用 /api/convert 的 storyboard→macro 分支：
//   旧分支 runLLMChainMacro 是两步自由文本链，无 contract 注入、无结构化中间约束、
//   LLM 产物不过 lintMacro 硬门禁（只过 validateAndFix），与 local/CLI 质量判据不一致。
//   旧分支仍被 /api/ab-compare 与性能监控依赖，原地改造风险大于新增。
//
// 降级策略（按故障类别区分，不一刀切）：
//   · LLM 运行时不可用（无 SDK/超时/报错/lint 不过）→ 降级 local 确定性链路
//     （storyboardToMacroText，自带 lint），响应带 degraded:true + degradedReason。
//   · 「算法未实现」类开发期信号 → 不在此端点（前端占位文件已明确失败）。

/** 读 docs/ 知识源（contract + fewshot），带缓存。读取失败不阻断，退化为无注入。 */
let _kbCache = null;
async function loadMacroKnowledge() {
  if (_kbCache) return _kbCache;
  try {
    const [contractRaw, fewshotRaw, cameraRaw, fieldSemRaw,
      rulesRaw, templatesRaw, scenesRaw, errorcasesRaw, transitionsRaw] = await Promise.all([
      readFile(join(HERE, 'docs', 'cli-contract.json'), 'utf8'),
      readFile(join(HERE, 'docs', 'fewshot.jsonl'), 'utf8'),
      readFile(join(HERE, 'js', 'prompt-kb', 'camera.json'), 'utf8').catch(() => 'null'),
      readFile(join(HERE, 'docs', 'field-semantics.json'), 'utf8').catch(() => 'null'),
      // ★ 第83轮 E1：规则表唯一真源（rhythm/coherence/intensityRules/parameterDefaults 等），
      //   由下方 build*Brief 派生进 A/C 背景段；turnTaking/actionClassification 段归 E2，本段不读。
      readFile(join(PROMPT_KB_DIR, 'rules.json'), 'utf8').catch(() => 'null'),
      readFile(join(PROMPT_KB_DIR, 'templates.json'), 'utf8').catch(() => 'null'),
      readFile(join(PROMPT_KB_DIR, 'scenes.json'), 'utf8').catch(() => 'null'),
      readFile(join(PROMPT_KB_DIR, 'errorcases.json'), 'utf8').catch(() => 'null'),
      readFile(join(PROMPT_KB_DIR, 'transitions.json'), 'utf8').catch(() => 'null'),
    ]);
    const contract = JSON.parse(contractRaw);
    const fewshot = fewshotRaw.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
    const camera = cameraRaw && cameraRaw !== 'null' ? JSON.parse(cameraRaw) : null;
    const fieldSem = fieldSemRaw && fieldSemRaw !== 'null' ? JSON.parse(fieldSemRaw) : null;
    const parseKb = (raw) => raw && raw !== 'null' ? JSON.parse(raw) : null;
    const rules = parseKb(rulesRaw);
    const templates = parseKb(templatesRaw);
    const scenes = parseKb(scenesRaw);
    const errorcases = parseKb(errorcasesRaw);
    const transitions = parseKb(transitionsRaw);
    _kbCache = { contract, fewshot, camera, fieldSem, rules, templates, scenes, errorcases, transitions };
    return _kbCache;
  } catch (e) {
    console.warn('[sb2macro-kb] 知识源读取失败（降级为无注入）: ' + e.message);
    _kbCache = { contract: null, fewshot: [], camera: null, fieldSem: null,
      rules: null, templates: null, scenes: null, errorcases: null, transitions: null };
    return _kbCache;
  }
}

// ★ 第221轮：buildContractBrief 的实现已抽到 ./lib/contract-brief.mjs（可单测，
//   见 ._verify/r221-contract-brief-test.mjs）。此处改为 import 引用，行为不变。
import { buildContractBrief } from './lib/contract-brief.mjs?v=202612292140';
// ★ 第83轮 E1：规则段 builder（节奏/连贯过渡/骨架动作链/白名单/错误案例/强度缺省），见 lib/rule-briefs.mjs。
// ★ 第83轮 E2：回合编排/归类裁决/能力边界 builder（W83-8/W83-9），同模块纯函数。
import {
  sceneRecognized,
  buildRhythmBrief,
  buildTemplateBrief,
  buildWhitelistBrief,
  buildErrorBrief,
  buildCoherenceTransitionsBrief,
  buildIntensityDefaultsBrief,
  buildTurnTakingBrief,
  buildClassificationBrief,
  buildBoundaryBrief,
} from './lib/rule-briefs.mjs?v=202612292140';

/**
 * P0-1: 从 prompt-kb/camera.json 生成导演知识段落。
 * 注入景别使用场景、动作→景别映射、运镜使用场景。
 * 让 LLM 知道"什么动作配什么镜头"，不只是"有哪些枚举值"。
 */
function buildCinemaBrief(cam) {
  if (!cam) return '';
  const lines = ['【导演知识 · 景别与角度使用规则】'];
  // 景别使用场景
  if (cam.shotTypes) {
    lines.push('景别选择：');
    for (const [key, s] of Object.entries(cam.shotTypes)) {
      lines.push(`  ${key}（${s.chinese}）：${s.use}。适合动作：${s.actionFit}`);
    }
  }
  // 角度
  if (cam.angles) {
    lines.push('角度选择：');
    for (const [key, a] of Object.entries(cam.angles)) {
      const cases = Array.isArray(a.useCases) && a.useCases.length ? `；适用场景：${a.useCases.join('、')}` : '';
      lines.push(`  ${key}（${a.chinese}）：${a.use}${cases}`);
    }
  }
  // 运镜
  if (cam.movements) {
    lines.push('运镜选择：');
    for (const [key, m] of Object.entries(cam.movements)) {
      lines.push(`  ${key}（${m.chinese}）：${m.use}`);
    }
  }
  // 动作→景别映射（类别级）
  if (cam.actionToShotMapping) {
    lines.push('动作类别→镜头配置（必须遵循）：');
    for (const [cat, shots] of Object.entries(cam.actionToShotMapping)) {
      lines.push(`  ${cat} → ${shots.join(' / ')}`);
    }
  }
  // ★ 第83轮 E2 · W83-7：逐动作景别映射（键 ∈ node-registry ACTION_TYPE_KEYS；na=true 为不独立配镜）
  if (cam.actionShotMapping) {
    const perAction = Object.entries(cam.actionShotMapping).filter(([k]) => k !== '_note');
    if (perAction.length) {
      lines.push('逐动作→景别：');
      for (const [act, v] of perAction) {
        if (v.na) { lines.push(`  ${act} → 不独立配镜（${v.reason || ''}）`); continue; }
        lines.push(`  ${act} → ${(v.shots || []).join(' / ')}`);
      }
    }
  }
  // ★ 第83轮 E2 · W83-7：情绪强度区间→景别递进与角度选择；情绪只作选镜依据，不写进宏文本。
  if (Array.isArray(cam.emotionProgression) && cam.emotionProgression.length) {
    lines.push('情绪递进（强度区间 → 景别递进 / 角度）：');
    for (const e of cam.emotionProgression) {
      lines.push(`  ${e.level}（intensity ${e.intensityRange.join('–')}）：${e.shotProgression}；角度 ${e.angle}`);
    }
  }
  // 禁止项
  if (cam.forbidden) {
    lines.push('禁止项：' + (cam.forbidden.cameraEffects || []).join('、'));
    if (cam.forbidden.closeupActions) lines.push('特写规则：' + cam.forbidden.closeupActions);
  }
  return lines.join('\n');
}

// [问题1·字段语义注入] 仅注入 shot 侧 32 字段；action 侧 26 字段 LLM 已通过
//   contract.enums 看到枚举值，不重复注入以避免 context 膨胀。字段清单从 JSON 遍历生成，
//   不硬编码。格式：`{key}: {semantic}，{values}`。
//   变更：2026-10-30 loadMacroKnowledge 追加读 docs/field-semantics.json；
//   buildFieldBrief 接入 1→2 / 1→3(两阶段) / 2→3 三个正向路径的 systemBackground。
function buildFieldBrief(fs, opts = {}) {
  if (!fs) return '';
  const lines = [];
  if (fs.shot) {
    lines.push('【字段语义 · shot 节点参数级含义】');
    for (const [key, f] of Object.entries(fs.shot)) {
      const semantic = (f.semantic || '').trim();
      const values = (f.values || '').trim();
      lines.push(`${key}: ${semantic}，${values}`);
    }
  }
  // ★ 第83轮 E2 · W83-5：act 段仅注入 C 链（2→3 写动作参数）；A 链只消费 shot 段。
  if (opts.includeAct && fs.act) {
    lines.push('【字段语义 · act 节点参数级含义】');
    for (const [key, f] of Object.entries(fs.act)) {
      const semantic = (f.semantic || '').trim();
      const values = (f.values || '').trim();
      lines.push(`${key}: ${semantic}，${values}`);
    }
  }
  return lines.join('\n');
}

// ★ 第83轮 E1：规则段 builder 抽到 lib/rule-briefs.mjs（纯函数、零副作用、可离线单测）。
//   规则表唯一真源是 js/prompt-kb/*.json；builder 只做表→文本派生，不手抄第二份规则数值。
//   rules.json 的 turnTaking、actionClassification 段归 E2（W83-8），本单元不读、不注入。

/**
 * ★ 第83轮 E2 · W83-8：统计输入文本中出现的 distinct 角色数（`人物X` 标记，X 为单大写字母）。
 * 供回合编排段按双人/单角色门控；单角色返回 1，不追加回合段（零回归）。
 */
function countCharacters(text) {
  const ids = new Set();
  const re = /人物([A-Z])/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) ids.add(m[1]);
  return ids.size;
}

// [组B·颗粒度标记规则] 2026-10-30：4 条 LLM 转换路径（1→2/1→3/2→3/3→2）统一追加。
//   要求 LLM 在结构化 JSON 里产出 nid（动作卡唯一ID）、双人对话汇流组（type=group +
//   subjects=[A,B] + 4 副本 lane=1/2/3/4）、cut 镜头 subject/over 谁拍谁。
//   不改 local 确定性链路；不硬编码 nid 值，只给格式。
function buildGranularityBrief() {
  return [
    '【颗粒度标记规则 · nid / 汇流组 F1-F4 / 谁拍谁】',
    '1. nid（动作卡片唯一ID）：actions 数组每个动作节点必须带 nid 字段，格式 "n-" + 递增序号（n-1、n-2、n-3……），同一次输出内唯一，禁止重复、留空或用时间戳冒充递增号。',
    '2. 双人对话/对峙汇流组：场景出现两个角色 A、B 对话或对峙时，必须产一组汇流镜头——',
    '   · 父镜头 cameraType="group"，subjects=["A","B"]（两个主体并列，非单个 subject）；',
    '   · 该 group 父镜头必须配 4 个副本镜头（copyOf 指向父镜头，lane 取 1/2/3/4）：',
    '     - lane=1（F1/ots_b）：过肩拍 A，subject="A"，over="B"（机位在 B 肩后，拍 A 的脸）；',
    '     - lane=2（F2/ots_a）：过肩拍 B，subject="B"，over="A"（机位在 A 肩后，拍 B 的脸）；',
    '     - lane=3（F3/single_a）：特写 A，subject="A"，over 省略；',
    '     - lane=4（F4/single_b）：特写 B，subject="B"，over 省略。',
    '3. 谁拍谁：所有 cut/shot 类镜头必须写 subject（被摄主体是谁）；过肩镜头（ots_b/ots_a）必须同时写 over（前景肩部角色是谁），正面/特写镜头 over 省略。禁止只写 cameraType 不写 subject。',
  ].join('\n');
}

/**
 * 分镜→宏 API 工作流。
 * 节点：inject_manual（contract+fewshot 注入）→ gen_macro_json（LLM 产结构化分镜）
 *       → render_macro（storyboardToMacro 确定性渲染）→ lint（lintMacro 硬门禁）
 */
// ── 算法中英分流（English 勾选态）：API 引导词 + 对照桥 + 英文平行本地降级 ──
let _langEnModsPromise = null;
function loadLangEnModules() {
  if (!_langEnModsPromise) {
    _langEnModsPromise = Promise.all([
      import('./js/converters/lang-en/storyboard-bridge.mjs'),
      import('./js/converters/lang-en/english-story-ops.mjs'),
      import('./js/converters/local-en/index.js'),
    ]).then(([bridge, storyOps, localEn]) => ({ bridge, storyOps, localEn }));
  }
  return _langEnModsPromise;
}
function wrapEnglishProseLlmInvoke(innerInvoke) {
  return async (system, user) => innerInvoke(
    system + '\n\n[LANGUAGE REQUIREMENT — OVERRIDE CHINESE PROSE OUTPUT] Write all narrative, story, title, description and human-readable string values in natural English. Keep JSON keys (such as title/paragraphs), macro parameter keys, block headers, enum codes, and character IDs (A, B, C...) unchanged. Do NOT write Chinese prose; character names or IDs are written in Latin letters (A, B, Arthur...).',
    user + '\n\n[OUTPUT LANGUAGE OVERRIDE — FINAL INSTRUCTION] Despite the Chinese instructions and Chinese JSON examples above, write ALL Chinese-example string VALUES (e.g. "title" and every item of "paragraphs") in natural English prose. Character names and IDs stay in Latin letters (A, B, Arthur...). Keep the exact JSON format and keys unchanged. Do NOT output Chinese prose sentences.'
  );
}
async function ensureEnglishProse(storyText, runCtx, signal) {
  const text = String(storyText || '');
  const cjkOutside = (text.replace(/"[^"]*"/g, '').match(/[\u3400-\u9fff]/g) || []).length;
  if (cjkOutside < 8) return text;
  try {
    const Client = await getLLMClient();
    if (!Client) return text;
    const client = new Client();
    const resp = await client.invoke(
      [
        { role: 'system', content: 'You are a professional story translator. Translate the user\'s Chinese narrative prose into vivid, natural English. Keep quoted dialogue translated into natural English, keep character IDs/names (A, B, Arthur...) in Latin letters. Output ONLY the translated English story text (including any title line), preserving paragraph breaks. No JSON wrapper, no commentary.' },
        { role: 'user', content: text },
      ],
      runCtx.invokeOptions({ max_tokens: 8192, thinking: 'disabled', ...(signal ? { signal } : {}) })
    );
    const out = (resp?.content || resp?.text || '').trim();
    if (!out) return text;
    const remainCjk = (out.replace(/"[^"]*"/g, '').match(/[\u3400-\u9fff]/g) || []).length;
    return remainCjk < cjkOutside ? out : text;
  } catch (_) { return text; }
}
function enNoteSystemNote() {
  return '\n\n[OUTPUT LANGUAGE NOTE] Write free-text descriptive fields (note, desc, mood, intent, narrative text) in natural English. Keep all enum values, macro keys, structured JSON format and canonical codes unchanged.';
}
process.on('unhandledRejection', (err) => {
  console.error('[server][unhandledRejection]', err && err.stack ? err.stack : err);
});

async function handleStoryboardToMacro(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { storyboard, model, temperature, fallbackPolicy, handoffFacts, castCharacters } = body;
  const isEn = body.lang === 'en';
  const fallbackForbidden = fallbackPolicy === 'no-fallback' || fallbackPolicy === 'error';
  // WP29：只在客户端断开/用户取消时中止；删除每轮 LLM 固定 110s 截断（会误伤慢中转站并触发假降级）。
  const reqAc = attachClientAbort(req, res);
  if (!storyboard || typeof storyboard !== 'string' || !storyboard.trim()) {
    return sendJSON(res, 400, { error: 'storyboard required' });
  }
  const runCtx = createRunContext({ model, temperature });

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // ★ 第99轮 W3：输入分镜退化审计（≥10 镜且过肩占比 ≥60% → 告警；只告警不阻断）。
  const inputQuality = auditStoryboardInput(storyboard);
  if (inputQuality.warnings.length > 0) {
    push('input_quality', '输入分镜退化审计', '⚠ ' + inputQuality.warnings.map(w => w.detail).join('；'));
  }

  // ── 节点1：inject_manual ────────────────────────────────────────
  const kb = await loadMacroKnowledge();
  const contractBrief = buildContractBrief(kb.contract);
  const cinemaBrief = buildCinemaBrief(kb.camera);
  const fieldBrief = buildFieldBrief(kb.fieldSem, { includeAct: true });
  const granularityBrief = buildGranularityBrief();
  // 第106轮 W4：2→3 是宏生成期，显式说明 anchor_end 与 copyOf/lane 导入边界。
  const anchorBrief = buildAnchorBrief({ stage: 'macro', anchorSlide: true, macroKeys: true });
  // ★ 第83轮 E1 · C 链规则段：连贯与过渡（W83-2）/ 场景白名单与错误案例（W83-4）/ 强度档位与缺省参数（W83-10）。
  //   场景识别复用既有 detectScene 口径；未识别时白名单段不注入（零回归）。
  const sceneDetectC = detectScene(storyboard);
  const sceneOkC = sceneRecognized(sceneDetectC);
  const coherenceBrief = buildCoherenceTransitionsBrief(kb.rules, kb.transitions);
  const whitelistBriefC = sceneOkC ? buildWhitelistBrief(kb.scenes, sceneDetectC.sceneType) : '';
  const errorBriefC = buildErrorBrief(kb.errorcases);
  const intensityBrief = buildIntensityDefaultsBrief(kb.rules);
  // ★ 第83轮 E2 · W83-8/W83-9：C 链追加配对表（双人门控）与能力边界段；规则值取自 rules.json，不手抄第二份。
  const dualC = countCharacters(storyboard) >= 2;
  const turnBriefC = buildTurnTakingBrief(kb.rules, { dual: dualC });
  const boundaryBriefC = buildBoundaryBrief(kb.rules);
  // ★ 第89轮：fewshot 全量注入（此前 slice(0,6) 硬编码致 FS07~FS09 从不进 prompt——
  //   正反打/对峙/高潮三类最有信息量的样例被静默截断）。文件体量由维护者控制，不再静默截断知识面。
  // ★ 第83轮 E2 · W83-6：1→2 与 1→3 两处同构 slice(0,6) 已一并取消，三条链路选例口径一致（全量注入 jsonl）。
  const fewshotBlock = (kb.fewshot || []).map(f =>
    `--- 样例 ${f.id}（${f.desc || ''}）---\n输入：\n${f.input}\n输出：\n${f.output}`).join('\n\n');
  push('inject_manual', 'CLI 手册字段契约 + 导演知识 + 字段语义 + 颗粒度标记 + IR 枚举/硬规则 + few-shot 注入',
    `IR schema(macro-ir/v1) + 硬规则 ${MACRO_IR_HARD_RULES.length} 条 + 枚举 ${Object.keys(MACRO_IR_ENUMS).length - 1} 维（node-registry 派生）`
    + (kb.contract ? ` + 字段契约 ${Object.keys(kb.contract.enums || {}).length} 维` : '')
    + (kb.camera ? ` + 导演知识(景别${Object.keys(kb.camera.shotTypes||{}).length}/角度${Object.keys(kb.camera.angles||{}).length}/运镜${Object.keys(kb.camera.movements||{}).length}/映射${Object.keys(kb.camera.actionToShotMapping||{}).length})` : '')
    + (kb.fieldSem ? ` + shot字段语义 ${Object.keys(kb.fieldSem.shot||{}).length} 条` + (kb.fieldSem.act ? ` / act字段语义 ${Object.keys(kb.fieldSem.act||{}).length} 条` : '') : '')
    + ` + few-shot ${(kb.fewshot || []).length} 条`);

  // ── 节点2-5：macro IR 多节点管线（extract_fields → constrain_enums+build_ir
  //   → serialize_macro → lint → repair_loop）───────────────────────────
  // ★ 第210轮·主线二升级：实现抽到 js/converters/macro-ir-pipeline.js（可单测），
  //   server 与单测走同一份代码。LLM 只产字段级 JSON IR，确定性代码序列化。
  const MAX_REPAIR_ROUNDS = 3;
  // ★ 第74轮·T1：从分镜行提取动作卡 nid 白名单（〔nid=nXXX〕），交给管线做确定性兜底。
  const nidWhitelist = new Set([...String(storyboard).matchAll(/〔nid=([\w-]+)〕/g)].map(m => m[1]));
  const pipeline = await runMacroIrPipeline({
    storyboard: isEn ? (await loadLangEnModules()).bridge.englishStoryboardToStructured(storyboard) : storyboard,
    maxRepairRounds: MAX_REPAIR_ROUNDS,
    nidWhitelist,
    handoffFacts: handoffFacts || null,
    castCharacters: Array.isArray(castCharacters) && castCharacters.length ? castCharacters : null,
    // ★ 第84轮 E4：节奏区间真源（rules.json rhythm 段）；缺省管线不做越界判定。
    rhythmRules: kb.rules?.rhythm || null,
    // ★ 第83轮 E1：规则段排在既有契约/导演/字段/颗粒度/锚点段之后、few-shot 之前；E2 回合/边界段在本段之后追加。
    systemBackground: [contractBrief, cinemaBrief, fieldBrief, granularityBrief, anchorBrief,
      coherenceBrief, whitelistBriefC, errorBriefC, intensityBrief,
      turnBriefC, boundaryBriefC,
      fewshotBlock ? '【参考样例 · 最终宏产物形态】\n' + fewshotBlock : '',
      ...(isEn ? [enNoteSystemNote()] : [])]
      .filter(Boolean).join('\n\n'),
    llmInvoke: async (system, user) => {
      const Client = await getLLMClient();
      if (!Client) throw new Error('LLM SDK not available in this environment');
      const client = new Client();
      // WP29：等待 LLM 完整返回，不设固定时间上限；仅 reqAc（客户端真实断开）可中止。
      const resp = await client.invoke(
        [{ role: 'system', content: system }, { role: 'user', content: user }],
        Object.assign(runCtx.invokeOptions({ max_tokens: 8192, thinking: 'disabled' }), { signal: reqAc.signal })
      );
      // ★ 第97轮 W6：空 content 直接压成 '' 会丢 finish_reason/usage，无法定位空响应成因
      //   （第96轮实测 deepseek-flash 两次 200 + content=''，reasoning 占满 8192）。只加日志，
      //   不改返回值/重试路径；字段全部可选链缺省，兼容 Coze SDK 无 raw 的返回形状。
      const _out = (resp?.content || resp?.text || '').trim();
      if (!_out) {
        const _raw = resp?.raw || resp;
        const _ch = _raw?.choices?.[0] || null;
        console.warn('[llm][empty-content]', JSON.stringify({
          route: 'storyboard->macro',
          ...(isLLMHiddenMode() ? {} : { model: runCtx.model }),
          promptChars: { system: system.length, user: user.length },
          finishReason: _ch?.finish_reason ?? _raw?.finish_reason ?? null,
          usage: _raw?.usage ?? null,
          reasoningChars: String(_ch?.message?.reasoning_content ?? _raw?.reasoning_content ?? '').length,
        }));
      }
      return _out;
    },
  });
  // ★ 第97轮 W6：trace 参数错位修复——push 是 (name, goal, summary) 三参，
  //   旧写法 push(t.name, t.summary) 把摘要塞进 goal、summary 恒空（12 条中 11 条错位，
  //   前端 game.js 读 summary 判 ⚠ / 读 goal 当步骤名）。与其余 5 处 handler 同口径。
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  let macroText = pipeline.macroText || '';
  const apiOk = pipeline.ok;
  const lintErrors = pipeline.lintErrors || [];
  const conformanceErrors = pipeline.conformanceErrors || [];
  const llmError = pipeline.llmError;
  const repairRounds = pipeline.rounds;
  const normalizeNotes = pipeline.normalizeNotes || [];
  // ★ 第84轮 E3：状态快照 / 覆盖对账 / 过肩配对报项透传（只读观测，不进修复门禁）。
  const characterStates = pipeline.characterStates || null;
  const coverageIssues = pipeline.coverageIssues || [];
  const otsIssues = pipeline.otsIssues || [];
  // ★ 第84轮 E4：节奏统计/越界报项/决策追溯透传（只读观测）。
  const rhythmStatsC = pipeline.rhythmStats || null;
  const rhythmIssuesC = pipeline.rhythmIssues || [];
  const decisionTracesC = pipeline.decisionTraces || [];
  // 第106轮 W2b：顺序切片/同刻副本身份映射（只读，不改变宏文本与门禁）。
  const coverageIdentityC = pipeline.coverageIdentity || null;

  // ── 降级：LLM 运行时不可用 / 产物不合规 → 降级 local 确定性链路 ──
  if (!apiOk) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    if (fallbackForbidden) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: false, apiOk: false, ok: false, failedStage: 'stage2',
        degradedReason: 'API 2→3 未通过（已按设置禁用本地降级，不回退本地规则）',
        errors: (conformanceErrors.length ? conformanceErrors : (lintErrors.length ? lintErrors : [llmError || 'LLM 产物无效'])).slice(0, 10),
      });
    }
    try {
      // ★ 第114轮：降级链路对齐第218轮「fallback 复用 local 同一份算法」声明——
      //   原 storyboardToMacroText（cli-core）不带 nid 标注与双人汇流组注入，
      //   API 模式（用户口径默认线）LLM 不可用时服务端降级产物永远缺 group+F1-F4 副本，
      //   下游汇流图 F1-F4 空置、单机位精调死锁、汇流源头卡甲形无法出现。
      //   改调 local/storyboard_to_macro.js 全链（规则引擎+lint+nid+group 注入+注入后 lint），
      //   与浏览器端 _localFallback、registry local 模式三方同一份算法。
      const { storyboard_to_macro: _localFullChain } = await import(isEn ? './js/converters/local-en/storyboard_to_macro.js?v=202612311800' : './js/converters/local/storyboard_to_macro.js?v=202612292140');
      const _localRaw = _localFullChain(storyboard);
      const local = { code: _localRaw.ok ? 0 : 1, stdout: _localRaw.output || '', stderr: (_localRaw.errors || []).join('\n') };
      const localCoverageIdentity = _localRaw.coverageIdentity || null;
      if (local.code === 0) {
        recordPerf({
          durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: local.stdout.length,
          tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
        });
        return sendJSON(res, 200, {
          output: local.stdout, trace, mode: 'fallback', degraded: true, ok: true,
          combatFacts: _localRaw.combatFacts || null,
          combatRelations: _localRaw.combatRelations || [],
          combatWarnings: _localRaw.combatWarnings || [],
          combatDiagnostics: _localRaw.combatDiagnostics || null,
          degradedReason: llmError
            ? `LLM 不可用（${llmError}），已降级本地规则引擎`
            : (conformanceErrors.length ? `LLM 产物未过 conformance（${conformanceErrors[0]}），已降级本地规则引擎`
              : (lintErrors.length ? `LLM 产物未过 lint（${lintErrors[0]}），已降级本地规则引擎` : 'LLM 产物无效，已降级本地规则引擎')),
          apiOk: false,
          // ★ 第98轮 W2：降级成功响应与 LLM 成功路径保持观测字段形状一致（空态同型）。
          repairRounds: 0,
          normalizeNotes: 0,
          normalizeNoteList: [],
          coverageFeedback: [],
          coverageIdentity: localCoverageIdentity,
          // ★ 第99轮 W3：输入分镜退化审计（只读观测）。
          inputQuality, inputWarnings: inputQuality.warnings,
        });
      }
      // ★ 第218轮一致性：双失败也记性能样本（与其余 5 个 handler 对齐）
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: 0,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: true,
        degradedReason: 'API 与本地规则引擎均未通过', ok: false,
        errors: (local.stderr || '').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 10),
        inputQuality, inputWarnings: inputQuality.warnings,
      });
    } catch (e) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  // ── API 路径成功 ────────────────────────────────────────────────
  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: macroText.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!macroText.trim()) {
    return sendJSON(res, 200, {
      output: '', trace, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（storyboard→macro）', errors: ['API 工作流返回空产物'],
      inputQuality, inputWarnings: inputQuality.warnings,
    });
  }
  // WP33：战斗出口后处理已在 runMacroIrPipeline 内用同一 factsResult/storyText/lintFn 单次完成并过 lint 回滚；
  // 这里不再用另一份 factsResult 对同一宏二次改写，直接透传管线产出的同源 combat* 结果。
  let combatDiagC = pipeline.combatRelations !== undefined ? {
    combatFacts: pipeline.combatFacts || null,
    combatRelations: pipeline.combatRelations || [],
    combatWarnings: pipeline.combatWarnings || [],
    combatDiagnostics: pipeline.combatDiagnostics || null,
  } : null;
  if (!combatDiagC) {
    try {
      combatDiagC = applyCombatExitPostProcess(macroText, {
        storyboardText: storyboard,
        storyText: extractStoryTextFromStoryboard(storyboard),
        factsResult: extractCombatFactsFromStoryboard(storyboard),
        lintFn: lintMacro,
      });
      macroText = combatDiagC.text;
    } catch (e) {
      combatDiagC = { combatFacts: null, combatRelations: [], combatWarnings: [{ code: 'combat-diagnostics-failed', message: String((e && e.message) || e) }], combatDiagnostics: null };
    }
  }
  return sendJSON(res, 200, {
    output: macroText, trace, mode: 'llm', degraded: false, degradedReason: '', apiOk: true, ok: true,
    combatFacts: combatDiagC.combatFacts,
    combatRelations: combatDiagC.combatRelations,
    combatWarnings: combatDiagC.combatWarnings,
    combatDiagnostics: combatDiagC.combatDiagnostics,
    // 可观测性：修复轮数（0=一次通过）+ 归一化记录条数
    // ★ 第97轮 W6：normalizeNoteList=归一化 note 原文数组（normalizeNotes 保持数字，兼容既有消费方）；
    //   coverageFeedback=覆盖切片软反馈原文（第96轮已算出但出口断联，API 侧不可见）。
    repairRounds, normalizeNotes: normalizeNotes.length,
    normalizeNoteList: normalizeNotes,
    coverageFeedback: pipeline.coverageFeedback || [],
    coverageIdentity: coverageIdentityC,
    wardrobe: pipeline.wardrobe || null,
    // ★ 第72轮：站位/位移伴生层（确定性规划结果；events 含 source/verb/basis 逐事件凭据）
    blocking: pipeline.blocking || null,
    // ★ 第84轮 E3：跨镜状态快照 + 覆盖/过肩报项（只读观测）。
    characterStates, coverageIssues, otsIssues,
    // ★ 第84轮 E4：节奏统计/越界/决策追溯（只读观测，不进宏文本）。
    rhythmStats: rhythmStatsC, rhythmIssues: rhythmIssuesC, decisionTraces: decisionTracesC,
    // ★ 第99轮 W3：输入分镜退化审计（只告警不阻断；只读观测字段）。
    inputQuality, inputWarnings: inputQuality.warnings,
  });
}

// ============ [第210轮] 故事→分镜 API 专用工作流端点 ============
// ★ 第227轮：原注释写「对应 js/converters/api/story_to_storyboard.js 的 WORKFLOW.nodes」——
//   该 WORKFLOW 常量**已删除**（全项目零导入的死数据，且与真实 trace 已漂移）。
//   真实节点序列以 `js/converters/storyboard-ir-pipeline.js` 内 push 的 trace 为唯一真相源：
//   beat_analysis → shot_planning → build_ir → motion_annotate → render_storyboard
//   → continuity_check（+ repair_loop#N）
//
// 【为什么新建端点而非复用 /api/convert 的 story→storyboard 分支】
//   旧分支 runLLMChain 是四步自由文本链，前三步的结构化信息（含 "action":"wave"）
//   在第 4 步被合成为自由文本描述（server.mjs 的 prev 被整体覆盖），后处理只能从
//   自由文本反推 key —— 等于把 local 路径已有的「中文→key 反推 + 语义漂移」问题再犯一遍。
//   旧分支仍被 /api/ab-compare 与性能监控依赖，原地改造风险大于新增。
//
// 【本端点做法】contract（nodeLanguage 标准 Node 用语）+ few-shot 注入
//   → LLM 直接产五区块结构化分镜（动作行用中英双向标准用语）
//   → 结构校验（必须含 [场景]+[人物A]）+ 缺省补全
//   → 反向验证：产物过 storyboardToMacro + lintMacro，确保能无损转宏
//   → LLM 不可用/校验不过 → 降级 local（translationEngine.convert），带 degraded 标记。

/** 把 contract 的 nodeLanguage（标准 Node 用语）紧凑序列化，注入 system prompt */
function buildNodeLanguageBrief(contract) {
  const nl = contract && contract.nodeLanguage;
  if (!nl) return '（标准用语契约不可用）';
  const lines = [];
  lines.push('【标准 Node 用语 · 动作必须这样写】');
  lines.push('默认形式：' + (nl.defaultForm || 'bilingual') + '（英文key + 中文名，如 `wave 挥手`）');
  lines.push('可用形式：' + (nl.forms || []).map(f => `${f.id}(${f.syntax})`).join(' / '));
  lines.push('');
  // 提示计数必须与契约 actionBilingual 键数一致（L37-C：禁止硬编码，改派生）
  const pairs = Object.entries(nl.actionBilingual || {}).map(([en, v]) => `${en} ${v.cn}`);
  lines.push('【' + pairs.length + ' 个合法动作的中英对照 · 只能用这些】');
  lines.push(pairs.join('　'));
  lines.push('');
  // 第67轮·G5：API 提示必须含态势——契约 actionStances 在提示层的唯一消费点。
  // 没有这段，LLM 只知动作不知攻守，无法在生成端预防混编组。
  const stances = contract.actionStances || null;
  if (stances) {
    const byStance = {};
    for (const [act, s] of Object.entries(stances)) (byStance[s] = byStance[s] || []).push(act);
    for (const [s, arr] of Object.entries(byStance)) lines.push('【态势 ' + s + '】' + arr.join('　'));
    lines.push('【态势约束】汇流组（group）的两个源动作必须同态势：全攻或全守，禁一攻一守。');
    lines.push('');
  }
  lines.push('【硬规则】');
  for (const r of (nl.rules || [])) lines.push('· ' + r);
  return lines.join('\n');
}

/**
 * 故事→分镜 API 工作流（第210轮·主线一升级为多节点管线）。
 * 节点：inject_manual（标准 Node 用语契约 + few-shot）
 *       → beat_analysis（★情感节拍，LLM 阶段一）
 *       → shot_planning（★镜头规划，LLM 阶段二，输入含节拍）
 *       → build_ir（归一化 + conformance）→ render_storyboard（确定性渲染五区块）
 *       → continuity_check（连续性）→ repair_loop（错误回注定向修正）
 *       → verify_macro（反向验证能转宏且过 lint）
 * 实现：js/converters/storyboard-ir-pipeline.js（可单测，本函数与单测同一份代码）
 */
async function handleStoryToStoryboard(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { story, model, temperature, fallbackPolicy } = body;
  const isEn = body.lang === 'en';
  const fallbackForbidden = fallbackPolicy === 'no-fallback' || fallbackPolicy === 'error';
  if (!story || typeof story !== 'string' || !story.trim()) {
    return sendJSON(res, 400, { error: 'story required' });
  }
  const runCtx = createRunContext({ model, temperature });
  const reqAc = attachClientAbort(req, res);

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // ── 节点1：inject_manual ────────────────────────────────────────
  const kb = await loadMacroKnowledge();
  // ★ 第247轮（P3）：E1 1→2 分镜不产出宏文本，裁剪 macroGrammar 裸键清单（macroKeys=false）。
  const contractBrief = buildContractBrief(kb.contract, { macroKeys: false });
  const cinemaBrief = buildCinemaBrief(kb.camera);
  const fieldBrief = buildFieldBrief(kb.fieldSem);
  const granularityBrief = buildGranularityBrief();
  // 第106轮 W4：1→2 是分镜设计期，只讲 anchorEnd 叙事迁移，不把宏生成期 copyOf 交互口径混入。
  const anchorBrief = buildAnchorBrief({ stage: 'storyboard', anchorSlide: true, macroKeys: false });
  const nodeLangBrief = buildNodeLanguageBrief(kb.contract);
  // ★ 第83轮 E1 · A 链规则段：节奏（W83-1）/ 节拍骨架与动作链（W83-3）/ 场景白名单与错误案例（W83-4）。
  //   场景识别复用既有 detectScene 口径；未识别（confidence ≤0.3）时骨架段与白名单段不注入（零回归）。
  const sceneDetectA = detectScene(story);
  const sceneOkA = sceneRecognized(sceneDetectA);
  const rhythmBrief = buildRhythmBrief(kb.rules);
  const templateBrief = sceneOkA ? buildTemplateBrief(kb.scenes, kb.templates, sceneDetectA.sceneType) : '';
  const whitelistBriefA = sceneOkA ? buildWhitelistBrief(kb.scenes, sceneDetectA.sceneType) : '';
  const errorBriefA = buildErrorBrief(kb.errorcases);
  // ★ 第83轮 E2 · W83-8/W83-9：A 链追加回合编排（双人门控）/归类裁决顺序/能力边界段；
  //   规则值取自 rules.json（turnTaking/actionClassification/renderingBoundaries），不手抄第二份。
  //   单角色输入不追加回合段（零回归）；responseMap 缺动作时 builder 不硬配。
  const dualA = countCharacters(story) >= 2;
  const turnBriefA = buildTurnTakingBrief(kb.rules, { dual: dualA });
  const classifyBriefA = buildClassificationBrief(kb.rules);
  const boundaryBriefA = buildBoundaryBrief(kb.rules);
  // ★ 第83轮 E2 · W83-6：A 链取消此前 slice(0,6) 静默截断，选例口径与 C 链一致——全量注入
  //   docs/fewshot.jsonl；样例体量由维护者控制，FS07~FS12 不再被静默截在 prompt 外。
  const fewshotBlock = (kb.fewshot || []).map(f =>
    `--- 样例 ${f.id}（${f.desc || ''}）---\n结构化分镜：\n${f.input}`).join('\n\n');
  push('inject_manual', '分镜契约+导演知识+字段语义+颗粒度标记+标准Node用语+节奏/骨架/白名单/错误案例规则+few-shot注入',
    kb.contract ? `contractBrief(8维枚举+lint+参数键)+cinema(景别${Object.keys(kb.camera?.shotTypes||{}).length}/映射${Object.keys(kb.camera?.actionToShotMapping||{}).length})+fieldSem(${Object.keys(kb.fieldSem?.shot||{}).length}字段)+nodeLanguage(${Object.keys(kb.contract.nodeLanguage?.actionBilingual || {}).length}动作)+few-shot ${(kb.fewshot || []).length}条`
      : '契约不可用，仅用格式规则');

  // ── 节点2-5：storyboard IR 多节点管线 ────────────────────────────
  // ★ 第210轮·主线一升级：实现抽到 js/converters/storyboard-ir-pipeline.js（可单测）。
  //   两阶段拆分（RainLib 共识）：beat_analysis 先于 shot_planning，
  //   节拍作为镜头规划的输入约束——镜头因此有情绪动机。
  const MAX_SB_REPAIR_ROUNDS = 2;
  const pipeline = await runStoryboardIrPipeline({
    story,
    maxRepairRounds: MAX_SB_REPAIR_ROUNDS,
    // ★ 第84轮 E4：节奏区间真源（rules.json rhythm 段）；缺省管线不做越界判定。
    rhythmRules: kb.rules?.rhythm || null,
    // ★ 第218轮修复：这三个 brief 原先算完即丢（trace 却称「已注入」= 表面实现）。
    //   现在真正注入 —— nodeLangBrief 保证动作行用标准 Node 用语（下游可无损转宏），
    //   fewshotBlock 提供结构化分镜的形态参考。
    // ★ 第243轮修复：contractBrief 此前仍是死变量（:1135算完即丢），
    //   现在注入分镜契约（8维枚举+lintRules+分镜区块定义+镜头/动作参数键），
    //   让LLM知道分镜4槽位的合法值和宏参数键。
    // ★ 第83轮 E1：规则段排在既有契约/导演/字段/颗粒度/锚点/用语段之后、few-shot 之前；E2 回合/归类/边界段在本段之后追加。
    systemBackground: [contractBrief, cinemaBrief, fieldBrief, granularityBrief, anchorBrief, nodeLangBrief,
      rhythmBrief, templateBrief, whitelistBriefA, errorBriefA,
      turnBriefA, classifyBriefA, boundaryBriefA, fewshotBlock,
      ...(isEn ? [enNoteSystemNote()] : [])].filter(Boolean).join('\n\n'),
    llmInvoke: async (system, user) => {
      const Client = await getLLMClient();
      if (!Client) throw new Error('LLM SDK not available in this environment');
      const client = new Client();
      const resp = await client.invoke(
        [{ role: 'system', content: system }, { role: 'user', content: user }],
        runCtx.invokeOptions({ max_tokens: 8192, thinking: 'disabled', signal: reqAc.signal })
      );
      // ★ 第97轮 W6：空 content 诊断日志（同 storyboard→macro，route 不同）
      const _out = (resp?.content || resp?.text || '').trim();
      if (!_out) {
        const _raw = resp?.raw || resp;
        const _ch = _raw?.choices?.[0] || null;
        console.warn('[llm][empty-content]', JSON.stringify({
          route: 'story->storyboard',
          ...(isLLMHiddenMode() ? {} : { model: runCtx.model }),
          promptChars: { system: system.length, user: user.length },
          finishReason: _ch?.finish_reason ?? _raw?.finish_reason ?? null,
          usage: _raw?.usage ?? null,
          reasoningChars: String(_ch?.message?.reasoning_content ?? _raw?.reasoning_content ?? '').length,
        }));
      }
      return _out;
    },
  });
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  const storyboardText = pipeline.storyboardText || '';
  const verifyErrors = [...(pipeline.conformanceErrors || []), ...(pipeline.continuityErrors || [])];
  const llmError = pipeline.llmError;
  const apiOk = pipeline.ok;
  const sbRounds = pipeline.rounds;
  const sbNotes = pipeline.notes || [];
  // ★ 第84轮 E3：状态快照 / 覆盖对账 / 过肩配对报项透传（只读观测，不进修复门禁）。
  const sbCharacterStates = pipeline.characterStates || null;
  const sbCoverageIssues = pipeline.coverageIssues || [];
  const sbOtsIssues = pipeline.otsIssues || [];
  const sbStateIssues = pipeline.stateIssues || [];
  // ★ 第84轮 E4：节奏统计/越界报项/决策追溯/本段摘要透传（只读观测）。
  const sbRhythmStats = pipeline.rhythmStats || null;
  const sbRhythmIssues = pipeline.rhythmIssues || [];
  const sbDecisionTraces = pipeline.decisionTraces || [];
  const sbContextSummary = pipeline.contextSummary || null;

  // ── 节点6：verify_macro（反向验证：分镜必须能无损转宏）──────────
  if (apiOk) {
    try {
      const macro = storyboardToMacro(storyboardText);
      if (macro && macro.includes('[场景]')) {
        const lintErrs = lintMacro(macro);
        push('verify_macro', '反向验证：storyboardToMacro + lintMacro',
          lintErrs.length === 0 ? '通过（可无损转宏，0 错误）' : `⚠ 转宏后 lint ${lintErrs.length} 项未通过`);
        if (lintErrs.length > 0) { apiOk = false; verifyErrors.push(...lintErrs); }
      } else {
        apiOk = false;
        verifyErrors.push('产物无法转换为宏语言');
        push('verify_macro', '反向验证：storyboardToMacro + lintMacro', '⚠ 产物不含 [场景]，判为无效');
      }
    } catch (ex) {
      apiOk = false;
      verifyErrors.push(ex.message);
      push('verify_macro', '反向验证：storyboardToMacro + lintMacro', '⚠ 异常：' + ex.message);
    }
  } else {
    push('verify_macro', '反向验证：storyboardToMacro + lintMacro', '— 跳过（管线未通过）');
  }
  // 英文勾选：verify_macro 仍用规范中文 IR 分镜保证无损验证；对外展示用 IR 直接渲染英文分镜
  const outputStoryboardText = (isEn && pipeline.ir) ? (await loadLangEnModules()).bridge.renderEnglishStoryboardFromIR(pipeline.ir) : storyboardText;

  // ── 降级：LLM 不可用 / 校验不过 → 降级 local 确定性链路 ─────────
  // ★ 第214轮·对齐 handleStoryboardToMacro 的降级门禁（原实现不校验本地产物是否为空、
  //   不设 ok 字段 ⇒ 200 + 空 output + degraded:true，前端判 ok:true 静默写空窗口）。
  //   纪律：本地也产不出时**显式失败**，不静默。
  if (!apiOk) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    if (fallbackForbidden) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: false, apiOk: false, ok: false,
        degradedReason: 'API 1→2 未通过（已按设置禁用本地降级，不回退本地规则）',
        errors: (verifyErrors.length ? verifyErrors : (pipeline.conformanceErrors || [llmError || 'LLM 产物无效'])).slice(0, 10),
      });
    }
    try {
      const local = isEn ? (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS.story_to_storyboard(story) : translationEngine.convert('story', 'storyboard', story);
      const out = local.output || '';
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: story.length, outputLen: out.length,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      // 本地产物为空 → 显式失败（不写空产物）
      if (!out.trim()) {
        return sendJSON(res, 200, {
          output: '', trace, mode: 'error', degraded: true, ok: false,
          degradedReason: llmError
            ? `LLM 不可用（${llmError}），且本地规则引擎也未产出分镜`
            : (verifyErrors.length ? `LLM 产物未过验证（${verifyErrors[0]}），且本地规则引擎也未产出分镜` : 'LLM 产物无效，且本地规则引擎也未产出分镜'),
          apiOk: false,
          errors: ['API 与本地规则引擎均未产出分镜（story→storyboard）'],
        });
      }
      return sendJSON(res, 200, {
        output: out,
        trace,
        mode: 'fallback',
        degraded: true,
        // ★ 第69轮：降级链的产物来自本地引擎，逐镜轨迹来源必须一并带出。
        //   原实现只回 output 与 trace，前端拿到的 reasoning 没有 analysis ⇒
        //   「这一镜的运镜是用户写的还是系统按节拍给的」在 API 模式下整条断掉。
        trajectorySources: (local.reasoning && local.reasoning.analysis && local.reasoning.analysis.trajectorySources) || [],
        degradedReason: llmError
          ? `LLM 不可用（${llmError}），已降级本地规则引擎`
          : (verifyErrors.length ? `LLM 产物未过验证（${verifyErrors[0]}），已降级本地规则引擎` : 'LLM 产物无效，已降级本地规则引擎'),
        apiOk: false,
        // ★ 第98轮 W2：降级成功响应观测字段空态补齐（同 storyboard→macro）。
        repairRounds: 0,
        normalizeNotes: 0,
        normalizeNoteList: [],
        coverageFeedback: [],
        // ★ 第99轮 W1：1→2 时间轴确定性修补记录（降级路径恒空，保持字段形状一致）。
        timelineFixes: [],
      });
    } catch (e) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  // ── API 路径成功 ────────────────────────────────────────────────
  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: story.length, outputLen: outputStoryboardText.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!outputStoryboardText.trim()) {
    return sendJSON(res, 200, {
      output: '', trace, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（story→storyboard）', errors: ['API 工作流返回空产物'],
    });
  }
  return sendJSON(res, 200, {
    output: outputStoryboardText, trace, mode: 'llm', degraded: false, degradedReason: '', apiOk: true, ok: true,
    handoffFacts: pipeline.ir ? buildStoryboardHandoffFacts(pipeline.ir) : null,
    // 可观测性：修复轮数（0=一次通过）+ 归一化记录条数
    // ★ 第97轮 W6：normalizeNoteList=归一化 note 原文数组（normalizeNotes 保持数字，兼容既有消费方）；
    //   coverageFeedback=覆盖切片软反馈原文（第96轮已算出但出口断联，API 侧不可见）。
    repairRounds: sbRounds, normalizeNotes: sbNotes.length,
    normalizeNoteList: sbNotes,
    coverageFeedback: pipeline.coverageFeedback || [],
    // ★ 第99轮 W1：时间轴确定性修补记录（build_ir 后、validate 前）。
    timelineFixes: pipeline.timelineFixes || [],
    // ★ 第71轮：逐镜轨迹来源（API 成功路径）。降级链路第69轮已带（local.reasoning.analysis），
    //   成功路径原先不回 ⇒ 页面在 API 模式看不到「谁给的运镜」。
    //   口径与 local 一致（三态）：user=用户在故事里明写该运镜词 / user-no-move=用户明写机位不动
    //   且该镜轨迹为固定机位 / planner=LLM 按节拍规划（附该镜 desc 片段作依据）。
    trajectorySources: computeTrajectorySourcesFromFreeform(story, storyboardText),
    // ★ 第84轮 E3：跨镜状态快照 + 覆盖/过肩报项（只读观测）。
    characterStates: sbCharacterStates,
    stateIssues: sbStateIssues,
    coverageIssues: sbCoverageIssues,
    otsIssues: sbOtsIssues,
    // ★ 第84轮 E4：节奏统计/越界/决策追溯/跨段摘要（只读观测，不进宏文本）。
    rhythmStats: sbRhythmStats, rhythmIssues: sbRhythmIssues,
    decisionTraces: sbDecisionTraces, contextSummary: sbContextSummary,
  });
}

/**
 * ★ 第71轮：从自由文本行分镜逐镜解析轨迹槽并登记来源（API 成功路径专用）。
 * 行式解析复用 translation-agent 的 parseShotLine（单一解析出口，不另写正则）；
 * 运镜词识别复用 shot-lexicon 的 matchRigByText / matchRigAliasInText / matchNoMoveIntentInText。
 * LLM 看过用户原文 ⇒ 「故事里明写该运镜词 → 来源 user」是确定性事实，不是猜测。
 */
function computeTrajectorySourcesFromFreeform(story, storyboardText) {
  const out = [];
  for (const line of String(storyboardText || '').split('\n')) {
    const cam = parseShotLine(line);
    if (!cam) continue;
    const traj = String(cam.trajectory || '').replace(/〔[^〕]*〕/g, '').trim();
    if (!traj) continue;
    const key = matchRigByText(traj);
    let source = 'planner';
    let word;
    if (key) {
      const hit = matchRigAliasInText(story);
      if (hit && hit.key === key) { source = 'user'; word = hit.word; }
    } else if (traj === '固定机位') {
      const nm = matchNoMoveIntentInText(story);
      if (nm) { source = 'user-no-move'; word = nm.word; }
    }
    const row = { shot: cam.shotNo, trajectory: traj, source };
    if (word) row.word = word;
    if (cam.desc) row.plannerNote = String(cam.desc).slice(0, 40);
    out.push(row);
  }
  return out;
}

// ============ [第218轮] 四条逆向路径 API 专用工作流端点 ============
// 对应 js/converters/api/{story_to_macro,storyboard_to_story,macro_to_storyboard,macro_to_story}.js
//
// 【设计】四条路径的规则一致：
//   1. 算法全部在 js/converters/*-pipeline.js（纯代码、可单测），本文件只做「注入 LLM + 降级」。
//   2. 解析与渲染是确定性的（复用 parseMacroLanguage / irToStoryboardText），LLM 只承担叙述层。
//   3. 降级：LLM 不可用 / 门禁不过 → 降级 local 确定性链路；本地也产不出 → 显式失败，不写空产物。

/** WP29：只在客户端真实断开/用户主动取消时中止在途 LLM；不设响应时间上限。 */
function attachClientAbort(req, res) {
  const ac = new AbortController();
  const onClose = () => {
    if (!res.writableEnded && !ac.signal.aborted) {
      try { ac.abort(new Error('client closed')); } catch (_) { ac.abort(); }
    }
  };
  res.on('close', onClose);
  return ac;
}

/** 统一构造注入管线的 LLM 调用（与两处既有端点同款，集中一处避免四份重复） */
function makePipelineLlmInvoke(runCtx = createRunContext(), signal = null) {
  return async (system, user) => {
    const Client = await getLLMClient();
    if (!Client) throw new Error('LLM SDK not available in this environment');
    const client = new Client();
    const resp = await client.invoke(
      [{ role: 'system', content: system }, { role: 'user', content: user }],
      runCtx.invokeOptions({ max_tokens: 8192, thinking: 'disabled', ...(signal ? { signal } : {}) })
    );
    return (resp?.content || resp?.text || '').trim();
  };
}

/**
 * 故事→宏（跳级，1→3）。节点：①故事→分镜 ②分镜→宏，两阶段各自 repair_loop。
 * 中间分镜经 intermediate 透出，供前端回填窗口2。
 */
async function handleStoryToMacro(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { story, model, temperature, fallbackPolicy } = body;
  const isEn = body.lang === 'en';
  const fallbackForbidden = fallbackPolicy === 'no-fallback' || fallbackPolicy === 'error';
  if (!story || typeof story !== 'string' || !story.trim()) {
    return sendJSON(res, 400, { error: 'story required' });
  }
  const runCtx = createRunContext({ model, temperature });
  const reqAc = attachClientAbort(req, res);

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // 阶段②（分镜→宏）需要契约/few-shot 背景；阶段①（故事→分镜）需要标准 Node 用语背景
  const kb = await loadMacroKnowledge();
  const contractBrief = buildContractBrief(kb.contract);
  const cinemaBrief = buildCinemaBrief(kb.camera);
  const fieldBriefJ_A = buildFieldBrief(kb.fieldSem);
  const fieldBriefJ_C = buildFieldBrief(kb.fieldSem, { includeAct: true });
  const granularityBrief = buildGranularityBrief();
  // 第106轮 W4：1→3 仅在宏生成阶段注入终点与 copy/lane 通道说明；分镜阶段背景保持 A 链口径。
  const anchorBrief = buildAnchorBrief({ stage: 'macro', anchorSlide: true, macroKeys: true });
  // ★ 第83轮 E1：跳级 1→3 两段分别复用 A/C 规则段（阶段①=A 口径，阶段②=C 口径），与 1→2 / 2→3 端点同 builder。
  const sceneDetectJ = detectScene(story);
  const sceneOkJ = sceneRecognized(sceneDetectJ);
  const rhythmBriefJ = buildRhythmBrief(kb.rules);
  const templateBriefJ = sceneOkJ ? buildTemplateBrief(kb.scenes, kb.templates, sceneDetectJ.sceneType) : '';
  const whitelistBriefJA = sceneOkJ ? buildWhitelistBrief(kb.scenes, sceneDetectJ.sceneType) : '';
  const errorBriefJA = buildErrorBrief(kb.errorcases);
  const coherenceBriefJ = buildCoherenceTransitionsBrief(kb.rules, kb.transitions);
  const whitelistBriefJC = sceneOkJ ? buildWhitelistBrief(kb.scenes, sceneDetectJ.sceneType) : '';
  const errorBriefJC = buildErrorBrief(kb.errorcases);
  const intensityBriefJ = buildIntensityDefaultsBrief(kb.rules);
  // ★ 第83轮 E2 · W83-8/W83-9：跳级两段随 A/C 口径追加回合（双人门控）/归类/边界段；规则值取自 rules.json。
  const dualJ = countCharacters(story) >= 2;
  const turnBriefJA = buildTurnTakingBrief(kb.rules, { dual: dualJ });
  const classifyBriefJA = buildClassificationBrief(kb.rules);
  const boundaryBriefJA = buildBoundaryBrief(kb.rules);
  const turnBriefJC = buildTurnTakingBrief(kb.rules, { dual: dualJ });
  const boundaryBriefJC = buildBoundaryBrief(kb.rules);
  // ★ 第83轮 E2 · W83-6：跳级两段同步取消 slice(0,6) 静默截断，全量注入 docs/fewshot.jsonl。
  const fewshotBlock = (kb.fewshot || []).map(f =>
    `--- 样例 ${f.id}（${f.desc || ''}）---\n输入：\n${f.input}\n输出：\n${f.output}`).join('\n\n');
  // ★ 第218轮修复：阶段① 原先完全不注入背景（与 1→2 端点同源缺陷）
  const sbSystemBackground = [
    buildNodeLanguageBrief(kb.contract),
    cinemaBrief,
    fieldBriefJ_A,
    granularityBrief,
    rhythmBriefJ, templateBriefJ, whitelistBriefJA, errorBriefJA,
    turnBriefJA, classifyBriefJA, boundaryBriefJA,
    (kb.fewshot || []).map(f =>
      `--- 样例 ${f.id}（${f.desc || ''}）---\n结构化分镜：\n${f.input}`).join('\n\n'),
  ].filter(Boolean).join('\n\n');

  const pipeline = await runStoryToMacroPipeline({
    story,
    sbSystemBackground,
    // ★ 第84轮 E4：节奏区间真源透传两段；审计/节奏/追溯字段随组合结果透出。
    rhythmRules: kb.rules?.rhythm || null,
    systemBackground: [contractBrief, cinemaBrief, fieldBriefJ_C, granularityBrief, anchorBrief,
      coherenceBriefJ, whitelistBriefJC, errorBriefJC, intensityBriefJ,
      turnBriefJC, boundaryBriefJC,
      fewshotBlock ? '【参考样例 · 最终宏产物形态】\n' + fewshotBlock : '']
      .filter(Boolean).join('\n\n'),
    llmInvoke: makePipelineLlmInvoke(runCtx, reqAc.signal),
  });
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  const macroText = pipeline.macroText || '';
  let intermediate = pipeline.intermediate || '';
  if (isEn) {
    const _m = await loadLangEnModules();
    intermediate = _m.bridge.canonicalToEnglishStoryboard(intermediate) || (_m.localEn.LOCAL_EN_CONVERTERS.macro_to_storyboard(macroText).output || '');
  }

  if (!pipeline.ok) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    // WP21-API-2：阶段诊断随降级响应透出（ok:false 显式标明 API 未通过，不再把降级产物伪装成 ok）。
    const diag = {
      ok: false,
      failedStage: pipeline.failedStage || null,
      stageError: pipeline.stageError || (pipeline.errors || [])[0] || '',
      repairRounds: Number.isFinite(Number(pipeline.repairRounds)) ? Number(pipeline.repairRounds) : 0,
      errors: pipeline.errors || [],
    };
    if (fallbackForbidden) {
      return sendJSON(res, 200, {
        ...diag, output: '', intermediate, trace, mode: 'error', degraded: false, apiOk: false,
        degradedReason: 'API 1→3 未通过（已按设置禁用本地降级，不回退本地规则）',
      });
    }
    // 降级：故事→分镜→宏（两段 local 确定性链路）
    try {
      // ★ 第114轮：1→3 降级对齐 local/story_to_macro.js 全链（两段转换 + 中间分镜器械词注入
      //   + nid/group 注入 + 注入后 lint + intermediate 透出），与 2→3 降级及 registry local 模式同一份算法
      //   （兑现第218轮「同一份算法」声明）。原手拼两段缺汇流注入。
      const { story_to_macro: _storyFullChain } = await import(isEn ? './js/converters/local-en/story_to_macro.js?v=202612311800' : './js/converters/local/story_to_macro.js?v=202612292140');
      const _sRaw = _storyFullChain(story);
      const mid = _sRaw.intermediate || '';
      const out = (_sRaw.output || '').trim();
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: story.length, outputLen: out.length,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      if (!out) {
        return sendJSON(res, 200, {
          ...diag,
          output: '', intermediate: mid, trace, mode: 'error', degraded: true, apiOk: false,
          degradedReason: pipeline.llmError
            ? `LLM 不可用（${pipeline.llmError}），且本地规则引擎也未产出宏语言`
            : 'LLM 产物未过门禁，且本地规则引擎也未产出宏语言',
          errors: [pipeline.llmError || (pipeline.errors || [])[0] || 'API 与本地均未通过（story→macro）'],
        });
      }
      return sendJSON(res, 200, {
        ...diag,
        output: out, intermediate: mid, trace, mode: 'fallback', degraded: true, apiOk: false,
        combatFacts: _sRaw.combatFacts || null,
        combatRelations: _sRaw.combatRelations || [],
        combatWarnings: _sRaw.combatWarnings || [],
        combatDiagnostics: _sRaw.combatDiagnostics || null,
        degradedReason: pipeline.llmError
          ? `LLM 不可用（${pipeline.llmError}），已降级本地规则引擎`
          : `LLM 产物未过门禁（${(pipeline.errors || [])[0] || ''}），已降级本地规则引擎`,
      });
    } catch (e) {
      return sendJSON(res, 200, {
        ...diag,
        output: '', intermediate, trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: story.length, outputLen: macroText.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!macroText.trim()) {
    return sendJSON(res, 200, {
      output: '', intermediate, trace, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（story→macro）', errors: ['API 工作流返回空产物'],
    });
  }
  // WP21-W10-4：1→3 出口带故事层攻守事实 + 最终宏节点反推的 combatRelations
  let combatDiagJ = null;
  try {
    combatDiagJ = buildCombatConversionDiagnostics(story, macroText);
  } catch (e) {
    combatDiagJ = { combatFacts: null, combatRelations: [], combatWarnings: [{ code: 'combat-diagnostics-failed', message: String((e && e.message) || e) }], combatDiagnostics: null };
  }
  return sendJSON(res, 200, {
    output: macroText, intermediate, trace, mode: 'llm', degraded: false, degradedReason: '',
    apiOk: true, ok: true, failedStage: null, stageError: '',
    handoffFacts: pipeline.handoffFacts || null,
    combatFacts: combatDiagJ.combatFacts,
    combatRelations: combatDiagJ.combatRelations,
    combatWarnings: combatDiagJ.combatWarnings,
    combatDiagnostics: combatDiagJ.combatDiagnostics,
    repairRounds: Number.isFinite(Number(pipeline.repairRounds)) ? Number(pipeline.repairRounds) : 0,
    handoffFactsSummary: pipeline.handoffFactsSummary || null,
    handoffFactSummary: pipeline.handoffFactSummary || '',
    // ★ 第84轮 E4：两段审计/节奏/追溯字段透出（只读观测，E3 遗留 #3）。
    sbAudit: pipeline.sbAudit || null,
    macAudit: pipeline.macAudit || null,
    wardrobe: pipeline.wardrobe || null,
  });
}

/**
 * 分镜→故事（2→1）。节点：parse_storyboard → extract_facts → gen_story → verify_story → repair_loop。
 */
async function handleStoryboardToStory(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { storyboard, model, temperature } = body;
  const isEn = body.lang === 'en';
  if (!storyboard || typeof storyboard !== 'string' || !storyboard.trim()) {
    return sendJSON(res, 400, { error: 'storyboard required' });
  }
  const runCtx = createRunContext({ model, temperature });
  const reqAc = attachClientAbort(req, res);

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // ★ 第243轮修复：2→1 原零标准化语言注入（只给禁令，无镜头参数→叙事映射）。
  //   四槽位（景别/视角/运镜/时间）→ 散文的转述口径已内置进 buildStoryPrompt；
  //   这里再把契约枚举作为背景注入，供 LLM 对齐合法取值。
  const kb = await loadMacroKnowledge();
  // ★ 第247轮（P3）：E3 2→1 散文不产出宏文本，裁剪 macroGrammar 裸键清单（macroKeys=false）。
  const contractBrief = buildContractBrief(kb.contract, { macroKeys: false });
  push('inject_manual', '镜头参数→叙事转述口径 + 契约枚举背景注入',
    kb.contract ? `内置四槽位映射 + contractBrief(${Object.keys(kb.contract.enums || {}).length}维枚举)` : '内置四槽位映射（契约不可用）');

  const pipeline = await runStoryboardToStoryPipeline({
    storyboard: isEn ? (await loadLangEnModules()).bridge.englishStoryboardToStructured(storyboard) : storyboard,
    llmInvoke: isEn ? wrapEnglishProseLlmInvoke(makePipelineLlmInvoke(runCtx, reqAc.signal)) : makePipelineLlmInvoke(runCtx, reqAc.signal),
    systemBackground: contractBrief,
  });
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  let story = pipeline.story || '';
  if (isEn && pipeline.ok) story = await ensureEnglishProse(story, runCtx, reqAc.signal);

  if (!pipeline.ok) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    try {
      const local = isEn ? (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS.storyboard_to_story(storyboard) : translationEngine.convert('storyboard', 'story', storyboard);
      const out = (local.output || '').trim();
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: out.length,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      if (!out) {
        return sendJSON(res, 200, {
          output: '', trace, mode: 'error', degraded: true, ok: false, apiOk: false,
          degradedReason: pipeline.parseRejected
            ? '输入为自由文本分镜：API 管线解析门禁未过（五区块转区块会静默丢信息），且本地规则引擎也未产出故事'
            : pipeline.llmError
              ? `LLM 不可用（${pipeline.llmError}），且本地规则引擎也未产出故事`
              : 'LLM 产物未过校验，且本地规则引擎也未产出故事',
          errors: pipeline.llmError ? [pipeline.llmError] : (pipeline.errors || []),
        });
      }
      return sendJSON(res, 200, {
        output: out, trace, mode: 'fallback', degraded: true, apiOk: false,
        degradedReason: pipeline.parseRejected
          ? '输入为自由文本分镜：API 管线解析门禁未过（五区块转区块会静默丢信息），已降级本地规则引擎（其自由文本分支全信息处理）'
          : pipeline.llmError
            ? `LLM 不可用（${pipeline.llmError}），已降级本地规则引擎`
            : `LLM 产物未过校验（${(pipeline.errors || [])[0] || ''}），已降级本地规则引擎`,
      });
    } catch (e) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: story.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!story.trim()) {
    return sendJSON(res, 200, {
      output: '', trace, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（storyboard→story）', errors: ['API 工作流返回空产物'],
    });
  }
  return sendJSON(res, 200, {
    output: story, trace, mode: 'llm', degraded: false, degradedReason: '', apiOk: true, ok: true,
    repairRounds: pipeline.rounds,
  });
}

/**
 * 宏→分镜（3→2）。节点：parse_macro → infer_narrative → build_ir → render_storyboard → continuity_check。
 */
async function handleMacroToStoryboard(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { macro, model, temperature } = body;
  const isEn = body.lang === 'en';
  if (!macro || typeof macro !== 'string' || !macro.trim()) {
    return sendJSON(res, 400, { error: 'macro required' });
  }
  const runCtx = createRunContext({ model, temperature });
  const reqAc = attachClientAbort(req, res);

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // ★ 第243轮修复：3→2 原零标准化语言注入（infer_narrative 只见时间线）。
  //   注入分镜契约（8维枚举+lint+分镜区块/参数键），让 LLM 知道合法取值。
  const kb = await loadMacroKnowledge();
  const contractBrief = buildContractBrief(kb.contract);
  const granularityBrief = buildGranularityBrief();
  // 第106轮 W4/W9：反向推断保留起点锚点通识，但不注入正向 anchor_end 输出要求；是否反解终点留待 W9 裁决。
  const anchorBrief = buildAnchorBrief({ stage: 'reverse', anchorSlide: false, macroKeys: false });
  push('inject_manual', '分镜契约（合法枚举+lint+参数键）+颗粒度标记 注入 infer_narrative',
    kb.contract ? `contractBrief(${Object.keys(kb.contract.enums || {}).length}维枚举+lintRules+分镜契约)+granularity(nid/group/lane/F1-F4)` : '契约不可用，仅用内置规则');

  const pipeline = await runMacroToStoryboardPipeline({
    macro, llmInvoke: isEn ? wrapEnglishProseLlmInvoke(makePipelineLlmInvoke(runCtx, reqAc.signal)) : makePipelineLlmInvoke(runCtx, reqAc.signal),
    systemBackground: [contractBrief, granularityBrief, anchorBrief].filter(Boolean).join('\n\n'),
  });
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  const sbText = pipeline.storyboardText || '';

  if (!pipeline.ok) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    try {
      const local = isEn ? (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS.macro_to_storyboard(macro) : translationEngine.convert('macro', 'storyboard', macro);
      const out = (local.output || '').trim();
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: macro.length, outputLen: out.length,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      if (!out) {
        return sendJSON(res, 200, {
          output: '', trace, mode: 'error', degraded: true, ok: false, apiOk: false,
          degradedReason: pipeline.llmError
            ? `LLM 不可用（${pipeline.llmError}），且本地规则引擎也未产出分镜`
            : 'LLM 产物未过门禁，且本地规则引擎也未产出分镜',
          errors: pipeline.llmError ? [pipeline.llmError] : [...(pipeline.conformanceErrors || []), ...(pipeline.continuityErrors || []), ...(pipeline.toneErrors || [])],
        });
      }
      return sendJSON(res, 200, {
        output: out, trace, mode: 'fallback', degraded: true, apiOk: false,
        degradedReason: pipeline.llmError
          ? `LLM 不可用（${pipeline.llmError}），已降级本地规则引擎`
          : `LLM 产物未过门禁（${[...(pipeline.conformanceErrors || []), ...(pipeline.continuityErrors || []), ...(pipeline.toneErrors || [])][0] || ''}），已降级本地规则引擎`,
      });
    } catch (e) {
      return sendJSON(res, 200, {
        output: '', trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  // ★ P0-2 统一分镜方言：对外（窗口2 展示 / output）统一为 local 自由方言
  //   `镜头N (a-b s)：景别·视角 | 距离 | 注解 | 人物动作 → 运镜`。
  //   为什么在展示边界渲染、而不是改 pipeline.storyboardText：
  //   pipeline.storyboardText 是五区块宏 DSL（`[镜头] N: cut shot=…`），它是 3→1 串联
  //   ② runStoryboardToStoryPipeline→parseBlocks 的**无损回链载体**——parseBlocks 只吃五区块，
  //   喂自由文本会「未解析出任何有效区块」（已实测）。故五区块保留作内部 IR 序列化；
  //   展示文本另用 local 渲染器产出。local 渲染器与 !pipeline.ok 降级分支走同一个
  //   translationEngine.convert('macro','storyboard')，保证「成功 / 降级」对外方言逐字节一致。
  const localDisplay = translationEngine.convert('macro', 'storyboard', macro);
  let displayText = (localDisplay.output || '').trim() ? localDisplay.output : sbText;
  if (isEn) {
    const _mEn = (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS.macro_to_storyboard(macro);
    displayText = (_mEn && _mEn.ok && _mEn.output) ? _mEn.output : (await loadLangEnModules()).bridge.canonicalToEnglishStoryboard(sbText);
  }

  // ★ 第90轮·12 叙事层透传：LLM 叙事（氛围/节拍/镜头意图/视觉契约）走**结构化 JSON 侧**回传，
  //   不进文本载体——契约（CLI手册/13 §2.1）的自由文本分镜没有 # 注释槽位，自加会被
  //   parseShotLine 末槽吞掉（同 covers/A02 纪律）。前端在推理面板显示 narrative 字段。
  //   P0-2 的展示方言统一保持不变：output 仍与 local 逐字节同方言。
  const _ir = pipeline.ir || {};
  const narrative = {
    scene: _ir.scene
      ? { mood: _ir.scene.mood || '', time: _ir.scene.time || '', lighting: _ir.scene.lighting || '' }
      : null,
    beats: (Array.isArray(_ir.beats) ? _ir.beats : [])
      .map(b => ({ at: b.at, emotion: b.emotion, intensity: b.intensity, note: b.note })),
    visualContract: _ir.visualContract || null,
    shotNotes: (Array.isArray(_ir.shots) ? _ir.shots : [])
      .filter(s => s && s.note).map(s => ({ at: s.at, note: s.note })),
  };

  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: macro.length, outputLen: displayText.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!displayText.trim()) {
    return sendJSON(res, 200, {
      output: '', trace, narrative, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（macro→storyboard）', errors: ['API 工作流返回空产物'],
    });
  }
  return sendJSON(res, 200, {
    output: displayText, trace, narrative, mode: 'llm', degraded: false, degradedReason: '', apiOk: true, ok: true,
    repairRounds: pipeline.rounds,
  });
}

/**
 * 宏→故事（跳级，3→1）。节点：①宏→分镜 ②分镜→故事。
 * 中间分镜经 intermediate 透出，供前端回填窗口2。
 */
async function handleMacroToStory(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { macro, model, temperature } = body;
  const isEn = body.lang === 'en';
  if (!macro || typeof macro !== 'string' || !macro.trim()) {
    return sendJSON(res, 400, { error: 'macro required' });
  }
  const runCtx = createRunContext({ model, temperature });
  const reqAc = attachClientAbort(req, res);

  const perfStart = Date.now();
  const trace = [];
  const push = (name, goal, summary) => trace.push({ name, goal, summary });

  // ★ 第243轮：3→1 为①宏→分镜②分镜→故事的串联，自身无独立 prompt；
  //   契约背景分别透传给两段（四槽位叙事映射已内置在②的 buildStoryPrompt）。
  const kb = await loadMacroKnowledge();
  // ★ 第247轮（P3）：E5 3→1 散文不产出宏文本，裁剪 macroGrammar 裸键清单（macroKeys=false）。
  const contractBrief = buildContractBrief(kb.contract, { macroKeys: false });
  push('inject_manual', '契约背景透传至①②两段',
    kb.contract ? `contractBrief(${Object.keys(kb.contract.enums || {}).length}维枚举) 注入①+②` : '契约不可用，仅用内置规则');

  const pipeline = await runMacroToStoryPipeline({
    macro, llmInvoke: isEn ? wrapEnglishProseLlmInvoke(makePipelineLlmInvoke(runCtx, reqAc.signal)) : makePipelineLlmInvoke(runCtx, reqAc.signal),
    storyboardBackground: contractBrief,
    storyBackground: contractBrief,
  });
  for (const t of pipeline.trace) push(t.name, '', t.summary);
  let story = pipeline.story || '';
  if (isEn && pipeline.ok) story = await ensureEnglishProse(story, runCtx, reqAc.signal);
  let intermediate = pipeline.intermediate || '';
  if (isEn) {
    const _mEn = (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS.macro_to_storyboard(macro);
    if (_mEn && _mEn.ok && _mEn.output) intermediate = _mEn.output;
  }

  if (!pipeline.ok) {
    if (reqAc.signal.aborted) {
      if (!res.writableEnded) return sendJSON(res, 499, { ok: false, cancelled: true, output: '', mode: 'cancelled', errors: ['请求已取消'] });
      return;
    }
    // ★ 第91轮·10-U2：三态可区分——failedStage（编排层返回）标明断在阶段①/②；
    //   llmError 有值 = LLM 异常，否则 = 产物未过门禁。网络失败不进本分支
    //   （前端 api/macro_to_story.js 的 fetch catch 报「API 工作流不可达」）。
    const stage = String(pipeline.failedStage || '未知阶段');
    try {
      const _localEn = isEn ? (await loadLangEnModules()).localEn.LOCAL_EN_CONVERTERS : null;
      const r1 = _localEn ? _localEn.macro_to_storyboard(macro) : translationEngine.convert('macro', 'storyboard', macro);
      const mid = r1.output || '';
      const r2 = _localEn ? _localEn.storyboard_to_story(mid) : (mid.trim() ? translationEngine.convert('storyboard', 'story', mid) : { output: '' });
      const out = (r2.output || '').trim();
      recordPerf({
        durationMs: Date.now() - perfStart, inputLen: macro.length, outputLen: out.length,
        tokens: null, fallback: true, sceneType: 'unknown', qualityScore: null,
      });
      if (!out) {
        return sendJSON(res, 200, {
          output: '', intermediate: mid, trace, mode: 'error', degraded: true, ok: false, apiOk: false,
          degradedReason: pipeline.llmError
            ? `阶段${stage} LLM 异常（${pipeline.llmError}），且本地规则引擎也未产出故事`
            : `阶段${stage} 产物未过门禁（${(pipeline.errors || [])[0] || ''}），且本地规则引擎也未产出故事`,
          errors: pipeline.llmError ? [pipeline.llmError] : (pipeline.errors || []),
        });
      }
      return sendJSON(res, 200, {
        output: out, intermediate: mid, trace, mode: 'fallback', degraded: true, apiOk: false,
        degradedReason: pipeline.llmError
          ? `阶段${stage} LLM 异常（${pipeline.llmError}），已降级本地规则引擎`
          : `阶段${stage} 产物未过门禁（${(pipeline.errors || [])[0] || ''}），已降级本地规则引擎`,
      });
    } catch (e) {
      return sendJSON(res, 200, {
        output: '', intermediate, trace, mode: 'error', degraded: true,
        degradedReason: '降级链路异常：' + e.message, ok: false, errors: [e.message],
      });
    }
  }

  recordPerf({
    durationMs: Date.now() - perfStart, inputLen: macro.length, outputLen: story.length,
    tokens: null, fallback: false, sceneType: 'unknown', qualityScore: null,
  });
  if (!story.trim()) {
    return sendJSON(res, 200, {
      output: '', intermediate, trace, mode: 'llm', degraded: true, ok: false, apiOk: false,
      degradedReason: 'API 工作流返回空产物（macro→story）', errors: ['API 工作流返回空产物'],
    });
  }
  return sendJSON(res, 200, {
    output: story, intermediate, trace, mode: 'llm', degraded: false, degradedReason: '',
    apiOk: true, ok: true,
  });
}

// ============ [第26轮·W8-S S3/S4] 剧本项两端点（17 §4.5 逆向回推链第二段） ============
// 对应 js/converters/api/{storyboard_to_script,macro_to_script}.js 的 fetch 目标。
//
// 【设计取舍（如实声明）】端点以 §4.3/§4.4 确定性组装为骨 —— 镜头切分、四类行
//   （场景/机位/人物/台词）、帧位标注 ▲●■ + seq（与截图 sidecar.seq 同源）都是确定性
//   结构，不经 LLM（17 §6 条 5 硬验收：seq 必须与截图文件名逐位同源，LLM 无法知道 seq）。
//   17 §4.5 表中 api 线「改造 prompt 产剧本 JSON」的 LLM 增强挂后续，且只能加在确定性
//   骨架之上。与 local 线同一份核（js/converters/local/*），A.10 恒等式教训：同核即设计收敛。
//
// 【seqMap 并发】请求各自带 seqMap（与 local 核的 opts.seqMap 显式传递对应），不用模块级单例。
// 【intermediate】macro-to-script 把链第一段的分镜随响应透出，供前端回填窗口2
//   （与 handleStoryToMacro 的 intermediate 同契约：分镜在正向与逆向都被更新）。

/**
 * 分镜→剧本项（2→剧）。body: { storyboard, factsText?, seqMap? }
 * factsText = 宏原文（blockDataToFacts 的一手事实来源，17 §4.3）。
 */
async function handleStoryboardToScript(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { storyboard, factsText, seqMap } = body;
  if (!storyboard || typeof storyboard !== 'string' || !storyboard.trim()) {
    return sendJSON(res, 400, { error: 'storyboard required' });
  }
  const perfStart = Date.now();
  try {
    const { storyboard_to_script } = await import('./js/converters/local/storyboard_to_script.js?v=202612292140');
    const r = storyboard_to_script(storyboard, {
      factsText: typeof factsText === 'string' ? factsText : '',
      seqMap: seqMap && typeof seqMap === 'object' ? seqMap : null,
    });
    const ok = r.ok === true && (r.output || '').trim().length > 0;
    // E4：空产物/解析失败同样判未产出 —— ok=false、degraded=true、degradedReason 写明；有产物不假标 degraded。
    const errs = ok ? [] : (r.errors || ['剧本组装器未产出剧本项']);
    recordPerf({
      durationMs: Date.now() - perfStart, inputLen: storyboard.length, outputLen: (r.output || '').length,
      tokens: null, fallback: false, sceneType: 'storyboard_to_script', qualityScore: null,
    });
    return sendJSON(res, 200, {
      output: ok ? r.output : '',
      ok,
      mode: 'deterministic',
      degraded: !ok,
      degradedReason: ok ? '' : (errs[0] || '剧本组装器返回空产物（未产出剧本项）'),
      trace: [],
      errors: errs,
    });
  } catch (e) {
    return sendJSON(res, 500, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
}

/**
 * 宏语言→剧本项（3→剧，整链）。body: { macro, seqMap? }
 * 链：macro_to_storyboard → storyboard_to_script（facts 从宏原文取）。
 * intermediate = 链第一段的分镜（供前端回填窗口2）。
 */
async function handleMacroToScript(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }
  const { macro, seqMap } = body;
  if (!macro || typeof macro !== 'string' || !macro.trim()) {
    return sendJSON(res, 400, { error: 'macro required' });
  }
  const perfStart = Date.now();
  try {
    const { macro_to_script } = await import('./js/converters/local/macro_to_script.js?v=202612292140');
    const r = macro_to_script(macro, {
      seqMap: seqMap && typeof seqMap === 'object' ? seqMap : null,
    });
    const ok = r.ok === true && (r.output || '').trim().length > 0;
    // E4：空产物/链路失败同样判未产出 —— ok=false、degraded=true、degradedReason 写明；有产物不假标 degraded。
    const errs = ok ? [] : (r.errors || ['整链未产出剧本项']);
    recordPerf({
      durationMs: Date.now() - perfStart, inputLen: macro.length, outputLen: (r.output || '').length,
      tokens: null, fallback: false, sceneType: 'macro_to_script', qualityScore: null,
    });
    return sendJSON(res, 200, {
      output: ok ? r.output : '',
      ok,
      intermediate: r.intermediate || '',
      mode: 'deterministic',
      degraded: !ok,
      degradedReason: ok ? '' : (errs[0] || '整链返回空产物（未产出剧本项）'),
      trace: [],
      errors: errs,
    });
  } catch (e) {
    return sendJSON(res, 500, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
}

// ============ [M4.3-FB] 反馈循环 | 加载/追加 feedback.json，更新统计与Top5高频修正 | 风险: 仅存宏语言文本与元数据，不存个人信息；但originalOutput可能含用户分镜内容，用户自行判断 | 盲点: 反馈<10条时topCorrections不准；多请求异步写文件理论上有竞态(Node单线程串行处理请求体后才await写盘，风险低，后续可换数据库) | 日期:2026-09-15
const FEEDBACK_PATH = join(PROMPT_KB_DIR, 'feedback.json');
const VALID_CORRECTION_TYPES = new Set(['parameter_adjustment', 'action_replacement', 'timing_fix', 'scene_fix', 'other']);
let _feedbackState = null;

async function loadFeedbackState() {
  if (_feedbackState) return _feedbackState;
  try {
    const raw = await readFile(FEEDBACK_PATH, 'utf8');
    _feedbackState = JSON.parse(raw);
    if (!Array.isArray(_feedbackState.feedbacks)) _feedbackState.feedbacks = [];
    if (!_feedbackState.stats) _feedbackState.stats = { total: 0, byType: {}, byScene: {} };
    if (!Array.isArray(_feedbackState.topCorrections)) _feedbackState.topCorrections = [];
  } catch (e) {
    console.error(`[Feedback] 加载 feedback.json 失败，使用空态: ${e.message}`);
    _feedbackState = { feedbacks: [], stats: { total: 0, byType: {}, byScene: {} }, topCorrections: [] };
  }
  return _feedbackState;
}

function recomputeTopCorrections(state) {
  const byType = state.stats.byType || {};
  // 按类型计数排序取Top5，附一条示例（取该类型最近一条的correctionReason）
  const typeExamples = {};
  for (const fb of state.feedbacks) {
    if (fb.correctionType) typeExamples[fb.correctionType] = fb;
  }
  const top = Object.entries(byType)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([type, count]) => ({
      type,
      count,
      example: (typeExamples[type]?.correctionReason || '').slice(0, 60) || null,
    }));
  state.topCorrections = top;
}

// POST /api/feedback
async function handleFeedback(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { originalOutput, correctedOutput, correctionType, correctionReason, sceneType, inputSnippet } = body;
  // 1. 校验必填
  if (!originalOutput && !correctedOutput) {
    return sendJSON(res, 400, { error: 'originalOutput 与 correctedOutput 至少有一个' });
  }
  if (!correctionType) {
    return sendJSON(res, 400, { error: 'correctionType 必填' });
  }
  const type = VALID_CORRECTION_TYPES.has(correctionType) ? correctionType : 'other';

  const state = await loadFeedbackState();
  // 2. 生成ID与时间戳
  const id = 'fb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const entry = {
    id,
    timestamp: new Date().toISOString(),
    originalOutput: String(originalOutput || ''),
    correctedOutput: String(correctedOutput || ''),
    correctionType: type,
    correctionReason: String(correctionReason || '').slice(0, 500),
    sceneType: sceneType || 'unknown',
    inputSnippet: String(inputSnippet || '').slice(0, 500),
  };
  // 3. 追加
  state.feedbacks.push(entry);
  // 4. 更新统计
  state.stats.total = (state.stats.total || 0) + 1;
  state.stats.byType[type] = (state.stats.byType[type] || 0) + 1;
  const sc = entry.sceneType;
  state.stats.byScene[sc] = (state.stats.byScene[sc] || 0) + 1;
  // 5. 重算Top5
  recomputeTopCorrections(state);
  // 6. 写回文件
  try {
    await writeFile(FEEDBACK_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch (e) {
    console.error(`[Feedback] 写回失败: ${e.message}`);
    return sendJSON(res, 500, { error: 'write failed', detail: e.message });
  }
  // 7. 返回
  return sendJSON(res, 200, { success: true, id, stats: state.stats, topCorrections: state.topCorrections });
}

// GET /api/feedback/stats
async function handleFeedbackStats(req, res) {
  const state = await loadFeedbackState();
  recomputeTopCorrections(state);
  return sendJSON(res, 200, {
    total: state.stats.total || 0,
    byType: state.stats.byType || {},
    byScene: state.stats.byScene || {},
    topCorrections: state.topCorrections || [],
  });
}

// ============ [M4.2-AB] /api/ab-compare | 同一输入分发给多套配置，返回对比报告 | WP29：删除固定 60s/180s 截断（慢中转站会产出假 error），顺序等待每套配置完整返回；仅客户端断开中止
async function runMacroOnce(input, abKey) {
  const abConfig = await resolveABConfig(abKey);
  const t0 = Date.now();
  const result = await runLLMChainMacro(input, { abConfig });
  const durationMs = Date.now() - t0;
  return {
    output: result.output,
    qualityScore: result.qualityScore?.total ?? null,
    durationMs,
    tokens: result.tokens ?? null,
    sceneType: result.sceneType,
    sceneConfidence: result.sceneConfidence ?? null,
  };
}

async function handleABCompare(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const input = body.input || '';
  if (!input) return sendJSON(res, 400, { error: 'input 必填' });

  let configs = Array.isArray(body.configs) ? body.configs : ['full', 'basic'];
  if (configs.length === 0) configs = ['full', 'basic'];

  const reqAc = attachClientAbort(req, res);
  const results = {};
  for (const cfgName of configs) {
    if (reqAc.signal.aborted) {
      results[cfgName] = { error: 'cancelled' };
      break;
    }
    try {
      results[cfgName] = await runMacroOnce(input, cfgName);
    } catch (e) {
      results[cfgName] = { error: e.message || String(e) };
    }
  }

  // 对比：以第一个配置为基准对比第二个（若两者都成功）
  let comparison = null;
  const [a, b] = configs;
  if (a && b && results[a] && results[b] && !results[a].error && !results[b].error) {
    const qa = results[a].qualityScore, qb = results[b].qualityScore;
    comparison = {
      qualityDiff: (typeof qa === 'number' && typeof qb === 'number') ? qb - qa : null,
      durationDiff: results[b].durationMs - results[a].durationMs,
      tokenDiff: (results[b].tokens ?? 0) - (results[a].tokens ?? 0),
      winner: (typeof qa === 'number' && typeof qb === 'number') ? (qb >= qa ? b : a) : null,
      baseConfig: a,
      compareConfig: b,
    };
  }

  return sendJSON(res, 200, { input, configs, results, comparison });
}

// ============ [第26轮] 截图打标与受控存储 ============
// 契约：封装相关事项/14-工作项-截图打标与受控存储.md §4（唯一定义）
//   三件套 = <动作名>_<kind>_<序号>.{png,json,txt}
//   .png 内嵌 iTXt（Title=词干，Description=镜像 .txt），注入位置 IHDR 之后 IDAT 之前
//   序号由服务端按「动作名+kind」组合递增分配
/**
 * 生成帧行（契约 17 §4.7 第 3 至 5 步，格式 14 §4.5.1）。
 *
 * 调用时机：saveShot 分配 seq 之后。seq 是本次落盘的序号，帧行里该 kind 的标注就用它。
 * 这就是帧行必须由服务端生成的理由：序号只有服务端在写盘那一刻知道。
 *
 * 定位两条通道，先精确后名字（第 30 轮 N-32）。
 *   精确通道：nodeId 对 rows。rows 由 storyboard_to_script 旁路产出，
 *             剧本文本本身不带机器标识（文本给人读）。
 *   名字通道：actionType 加 actionName，分角色位取表。nodeId 缺值时用它。
 * 精确通道命中不了时不回退名字通道。有 nodeId 却找不到行，说明节点已删或
 * 宏文本与截图不同源；此时按名字找会把截图挂到同名的另一个动作上。
 *
 * seqMap 的键用 actionType 与 actionName 两个名字，并分角色位存放（lib/frame-line.mjs 的 buildSeqMap）。
 * actionType 与宏文本同源（walk / nod）；actionName 与剧本行的中文动作词同源。两者都登记。
 * 分角色位是必须的：两个角色都做「点头」时，只按动作名登记会让没有截图的角色也盖上同一个标注。
 *
 * @returns {Promise<{text:string, status:string}>} status 取 14 §4.3 的 autoReverse 值
 */
async function buildFrameLine({ actionName, actionType, kind, seq, macro, characterId, nodeId, shotKind, sourceActionId, shotIndex, shotStart, shotDuration }) {
  if (!macro || !String(macro).trim()) return { text: '', status: 'no-macro' };
  try {
    const { macro_to_storyboard } = await import('./js/converters/local/macro_to_storyboard.js?v=202612292140');
    const { storyboard_to_script } = await import('./js/converters/local/storyboard_to_script.js?v=202612292140');
    const { resolveFrameLine, buildSeqMap, REVERSE_STATUS, extractDialogueLines, formatFrameDescription } = await import('./lib/frame-line.mjs?v=202612292140');

    const sb = await macro_to_storyboard(String(macro));
    if (!sb || !sb.ok || !(sb.output || '').trim()) {
      return { text: '', status: REVERSE_STATUS.MACRO_INVALID };
    }

    // 登记表从现索引算，再把本次截图追加进去：它此刻还没落盘，索引里没有它。
    // 追加而不是另算一份，是因为形状只允许有一个权威（buildSeqMap）。
    const idx = await buildShotIndex();
    const seqMap = buildSeqMap([...idx, { actionName, actionType, kind, seq, characterId }]);

    const sc = storyboard_to_script(sb.output, { factsText: String(macro), seqMap });
    if (!sc || !sc.ok || !(sc.output || '').trim()) {
      return { text: '', status: REVERSE_STATUS.SCRIPT_FAIL };
    }

    const r = resolveFrameLine(sc.output, {
      nodeId,
      rows: sc.rows,
      actionType,
      actionKey: actionName,
      kind,
      seq,
    });

    // 工作项15：抽取该节点所在镜头的台词，与动作行分区组装进 Description
    // 台词按时间范围抽：从宏文本里解析该 nodeId 的时间范围，再在剧本项里找重叠镜头的台词
    let dialogueLines = [];
    try {
      // 从 sc.rows 反查 nodeId 对应的行，再从该行推断镜头时间范围
      // 简单方案：抽全部台词，按镜头框分组，取包含动作行的那个镜头框的台词
      const allDialogue = extractDialogueLines(sc.output);
      // 动作行文本作为定位锚：在剧本项里找到动作行所在的镜头框
      if (r.line && allDialogue.length) {
        const lines = sc.output.split('\n');
        const actionLineIdx = lines.findIndex((l) => l.includes(r.line));
        if (actionLineIdx >= 0) {
          // 向上找最近的镜头框头
          let shotStart = -1;
          for (let i = actionLineIdx; i >= 0; i--) {
            if (/^镜头\d+/.test(lines[i])) { shotStart = i; break; }
          }
          if (shotStart >= 0) {
            // 解析镜头时间范围
            const sm = lines[shotStart].match(/^镜头\d+\s*[（(]([\d.]+)-([\d.]+)s?[)）]/);
            if (sm) {
              const s = parseFloat(sm[1]), e = parseFloat(sm[2]);
              dialogueLines = extractDialogueLines(sc.output, { start: s, end: e });
            }
          }
        }
      }
      // 降级：如果定位不到镜头框，就取全部台词
      if (!dialogueLines.length && allDialogue.length) {
        dialogueLines = allDialogue;
      }
    } catch (_) { /* 台词抽取失败不阻断主流程 */ }

    // 分区组装：动作行 + 台词行
    let text = formatFrameDescription(r.line, dialogueLines);

    // 机位卡：在 Description 开头加上镜头组合整体信息，与动作卡区分
    // 用户要求：整体说清楚了再明确部分，所属这个整体的都要包含整体信息
    if (shotKind === 'shot' && sourceActionId) {
      const startStr = shotStart !== '' && shotStart != null ? `${shotStart}s` : '?s';
      const header = [
        `【镜头卡】源动作：${actionName}（${sourceActionId}）`,
        `【时间轴】第${shotIndex}镜头 · ${startStr}起 · 时长${shotDuration}s`,
        '',
      ].join('\n');
      text = header + text;
    }

    return { text, status: r.status };
  } catch (e) {
    console.error('[frame-line] 生成失败:', e && e.message ? e.message : e);
    return { text: '', status: REVERSE_STATUS.ERROR };
  }
}

async function handleShotSave(req, res) {
  try {
    const body = await readBody(req);
    const macro = typeof body.macro === 'string' ? body.macro : '';
    const meta = body.metadata || {};
    const result = await saveShot({
      ...body,
      // body.text 有值时 saveShot 优先用它（autoReverse='manual'），不会走到这里。
      resolveText: ({ actionName, actionType, kind, seq, characterId }) =>
        buildFrameLine({
          actionName, actionType, kind, seq, characterId,
          nodeId: meta.nodeId || '',  // 从 metadata 取 nodeId（机位卡传的是 copyOf 的动作 id）
          macro,
          shotKind: meta.shotKind || '',
          sourceActionId: meta.sourceActionId || '',
          shotIndex: meta.shotIndex || '',
          shotStart: meta.shotStart || '',
          shotDuration: meta.shotDuration || '',
        }),
    });
    console.log(`[shot-save] ${result.stem} → ${result.bytes}B · ${result.autoReverse}`);
    return sendJSON(res, 200, result);
  } catch (e) {
    const code = e && e.status ? e.status : 500;
    if (code >= 500) console.error('[shot-save] 失败:', e.message);
    return sendJSON(res, code, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
}

async function handleShotIndex(req, res) {
  try {
    // 契约 §6 阶段二第 3 步：返回 sidecar 数组，元素补 file 与 textFile 两字段
    // 契约 §8 条 4：带 nodeId 过滤时只返回该节点的截图
    const qIdx = (req.url || '').indexOf('?');
    const q = new URLSearchParams(qIdx >= 0 ? (req.url || '').slice(qIdx + 1) : '');
    const filterNodeId = (q.get('nodeId') || '').trim();
    const filterAction = (q.get('actionName') || '').trim();
    const filterSubjectKind = (q.get('subjectKind') || '').trim();   // 32 §5.3: 不传 = 全部
    let list = await buildShotIndex();
    if (filterNodeId) list = list.filter((e) => e.nodeId === filterNodeId);
    if (filterAction) list = list.filter((e) => e.actionName === filterAction);
    if (filterSubjectKind) list = list.filter((e) => e.subjectKind === filterSubjectKind);
    return sendJSON(res, 200, list);
  } catch (e) {
    console.error('[shot-index] 失败:', e.message);
    return sendJSON(res, 500, { ok: false, error: String(e.message || e).slice(0, 300) });
  }
}

// ============ 服务器 ============
const server = http.createServer(async (req, res) => {
  const url = (req.url || '/').split('?')[0];

  if (url === '/api/convert' && req.method === 'POST') {
    return handleConvert(req, res);
  }
  // [第210轮] 分镜→宏 API 专用工作流（contract 注入 + LLM 结构化分镜 + 确定性渲染 + lint 门禁）
  if (url === '/api/storyboard-to-macro' && req.method === 'POST') {
    return handleStoryboardToMacro(req, res);
  }
  // [第210轮] 故事→分镜 API 专用工作流（标准 Node 用语注入 + LLM 产五区块结构化分镜 + 反向验证）
  if (url === '/api/story-to-storyboard' && req.method === 'POST') {
    return handleStoryToStoryboard(req, res);
  }
  // [第218轮] 四条逆向路径 API 工作流
  if (url === '/api/story-to-macro' && req.method === 'POST') {
    return handleStoryToMacro(req, res);
  }
  if (url === '/api/storyboard-to-story' && req.method === 'POST') {
    return handleStoryboardToStory(req, res);
  }
  if (url === '/api/macro-to-storyboard' && req.method === 'POST') {
    return handleMacroToStoryboard(req, res);
  }
  if (url === '/api/macro-to-story' && req.method === 'POST') {
    return handleMacroToStory(req, res);
  }
  // [第26轮·W8-S] 剧本项两端点（17 §4.5 逆向回推链第二段；api 线两键的 fetch 目标）
  if (url === '/api/storyboard-to-script' && req.method === 'POST') {
    return handleStoryboardToScript(req, res);
  }
  if (url === '/api/macro-to-script' && req.method === 'POST') {
    return handleMacroToScript(req, res);
  }
  if (url === '/api/settings') {
    return handleSettings(req, res);
  }
  if (url === '/api/llm/stream' && req.method === 'POST') {
    return handleLLMStream(req, res);
  }
  if (url === '/api/health') {
    // ★ 第7轮批5：加 capabilities 让前端按能力置灰按钮。
    //   llm = LLM_API_KEY 是否已配（空则走确定性 fallback）
    //   poseDetect = Python 解释器是否存在（posepython.txt 三级解析：env > 文件 > PATH）
    //   convert = 确定性转换引擎（常真，硬编码在 server.mjs）
    const fs = await import('node:fs');
    const pathMod = await import('node:path');
    let posePython = process.env.POSEPYTHON || '';
    if (!posePython) {
      try {
        // 第14轮修：本文件是 ESM，`__dirname` 未定义 —— 直接求值抛 ReferenceError，
        // 被外层 catch 吞掉，于是 posepython.txt 永远读不到、health 恒报 poseDetect:false。
        // 用 import.meta.url 换算（Node 18 没有 import.meta.dirname，不写它）。
        const here = pathMod.dirname(fileURLToPath(import.meta.url));
        const txt = fs.readFileSync(pathMod.join(here, 'posepython.txt'), 'utf8');
        const line = txt.split('\n').map(s => s.trim()).find(s => s && !s.startsWith('#'));
        if (line) posePython = line;
      } catch {}
    }
    const poseAvailable = posePython ? fs.existsSync(posePython) : false;
    const hiddenLLM = isLLMHiddenMode();
    return sendJSON(res, 200, {
      ok: true, mode: 'node-backend',
      ...(hiddenLLM ? { hidden: true, llmTemp: null } : { llmModel: LLM_MODEL, llmTemp: LLM_TEMPERATURE }),
      capabilities: {
        llm: !!LLM_API_KEY,
        poseDetect: poseAvailable,
        convert: true,
      },
    });
  }
  // [M4.1] 性能监控 | GET /api/performance 返回最近24h性能统计 | 风险: 见模块头 | 盲点: 无 | 日期:2026-09-15
  if (url === '/api/performance' && req.method === 'GET') {
    return sendJSON(res, 200, buildPerformanceReport());
  }
  // [M4.2-AB] A/B对比 | POST /api/ab-compare 同一输入多配置对比 | 风险: 多次LLM调用慢 | 盲点: 无 | 日期:2026-09-15
  if (url === '/api/ab-compare' && req.method === 'POST') {
    return handleABCompare(req, res);
  }
  // [M4.3-FB] 反馈循环 | POST /api/feedback 提交修正案例；GET /api/feedback/stats 统计 | 风险: 见反馈模块头 | 盲点: 无 | 日期:2026-09-15
  if (url === '/api/feedback' && req.method === 'POST') {
    return handleFeedback(req, res);
  }
  if (url === '/api/feedback/stats' && req.method === 'GET') {
    return handleFeedbackStats(req, res);
  }
  // 蓝图资产库：文件列表API
  if (url === '/api/blueprint-assets' && req.method === 'GET') {
    try {
      const assets = await listAssetFiles();
      return sendJSON(res, 200, assets);
    } catch (e) {
      return sendJSON(res, 500, { error: e.message });
    }
  }
  // 组合机位配方列表：GET /api/combo-recipes/list
  // W8-9b：DTO 在 id/name/description/needsMembers/file 上增加可选调度能力字段；
  // 能力字段由配方模块显式声明（无生产者时为 null），目录读取带 mtime 缓存失效。
  if (url === '/api/combo-recipes/list' && req.method === 'GET') {
    try {
      const path2 = await import('node:path');
      const { listComboRecipes } = await import(
        pathToFileURL(path2.join(HERE, 'js', 'combo-recipe-registry.mjs')).href
      );
      const recipesDir = path2.join(HERE, 'js', 'combo-recipes');
      const { recipes, errors } = await listComboRecipes(recipesDir);
      for (const item of errors) console.warn('[combo-recipes] 跳过坏文件', item.file, item.error);
      return sendJSON(res, 200, { recipes });
    } catch (e) {
      return sendJSON(res, 500, { error: e.message });
    }
  }
  // 蓝图资产库：静态文件服务
  if (url.startsWith('/blueprint-assets/')) {
    return serveAssetFile(req, res);
  }
  // AI 建筑生成：POST /api/generate-building { description }
  if (url === '/api/generate-building' && req.method === 'POST') {
    return handleGenerateBuilding(req, res);
  }

  // 动作识别：POST /api/analyze-pose { image(base64), context }
  if (url === '/api/analyze-pose' && req.method === 'POST') {
    return handleAnalyzePose(req, res);
  }

  // 缓存AI生成的建筑：POST /api/cache-building { structures, description, scale }
  // 每次生成覆盖唯一缓存文件，不积累冗余
  if (url === '/api/cache-building' && req.method === 'POST') {
    try {
      await mkdir(BLUEPRINT_CACHE_DIR, { recursive: true });
      const body = await readBody(req);
      const { structures, description, scale, stats } = body;
      if (!structures || !Array.isArray(structures)) {
        return sendJSON(res, 400, { error: '缺少structures数据' });
      }
      const cacheData = {
        structures,
        description: description || '',
        scale: scale || 'medium',
        stats: stats || getStructureStats(structures),
        cachedAt: new Date().toISOString(),
      };
      await writeFile(BLUEPRINT_CACHE_FILE, JSON.stringify(cacheData, null, 2), 'utf8');
      return sendJSON(res, 200, { ok: true, cached: cacheData.stats, file: BLUEPRINT_CACHE_FILE });
    } catch (e) {
      console.error('[Cache] error:', e.message);
      return sendJSON(res, 500, { error: '缓存失败: ' + e.message });
    }
  }

  // 获取当前缓存信息：GET /api/cached-building
  if (url === '/api/cached-building' && req.method === 'GET') {
    try {
      const data = await readFile(BLUEPRINT_CACHE_FILE, 'utf8');
      const parsed = JSON.parse(data);
      return sendJSON(res, 200, { exists: true, ...parsed });
    } catch (e) {
      return sendJSON(res, 200, { exists: false });
    }
  }

  // 导出缓存建筑到蓝图库：POST /api/export-building { name, category }
  // 本质是复制：将缓存转换为.schematic并保存到蓝图库指定分类
  if (url === '/api/export-building' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const { name, category } = body;
      if (!name || !name.trim()) {
        return sendJSON(res, 400, { error: '请输入建筑名称' });
      }
      // 读取缓存
      let cacheData;
      try {
        cacheData = JSON.parse(await readFile(BLUEPRINT_CACHE_FILE, 'utf8'));
      } catch (e) {
        return sendJSON(res, 400, { error: '没有缓存的建筑，请先生成并缓存' });
      }
      // 转换为.schematic
      const result = await structuresToSchematic(cacheData.structures, {
        description: cacheData.description,
        scale: cacheData.scale,
      });
      // 确定目标目录：schematic/{category}
      const catDir = category || '01-建筑';
      const targetDir = join(BLUEPRINT_LIB_DIR, 'schematic', catDir);
      await mkdir(targetDir, { recursive: true });
      // 中文命名，清理非法字符
      const safeName = name.trim().replace(/[\\/:*?"<>|]/g, '_');
      const targetPath = join(targetDir, safeName + '.schematic');
      await writeFile(targetPath, result.buffer);
      return sendJSON(res, 200, {
        ok: true,
        exported: {
          name: safeName,
          path: targetPath,
          format: 'schematic',
          category: catDir,
          width: result.width,
          height: result.height,
          length: result.length,
          blockCount: result.blockCount,
        }
      });
    } catch (e) {
      console.error('[Export] error:', e.message);
      return sendJSON(res, 500, { error: '导出失败: ' + e.message });
    }
  }

  // ============ [第205轮·影棚整体迁移] 建筑生成增强层（算法管线，不调 LLM）============
  if (url === '/api/generate-programme' && req.method === 'POST') {
    return handleGenerateProgramme(req, res);
  }
  if (url === '/api/refine-programme' && req.method === 'POST') {
    return handleRefineProgramme(req, res);
  }
  if (url === '/api/construct-building' && req.method === 'POST') {
    return handleConstructBuilding(req, res);
  }
  if (url === '/api/validate-building' && req.method === 'POST') {
    return handleValidateBuilding(req, res);
  }

  // 规则表驱动建筑生成（V3 比例锚定管线）
  if (url === '/api/grammar-generate' && req.method === 'POST') {
    return handleGrammarGenerateV3(req, res);
  }

  // 一句话意图驱动建筑生成（默认端点 = V3 比例锚定管线）
  if (url === '/api/intent-build' && req.method === 'POST') {
    return handleIntentBuildV3(req, res, getLLMClient, LLM_MODEL);
  }

  // 一句话意图驱动建筑生成 V1（旧管线，@deprecated 仅作对比/回退）
  if (url === '/api/intent-build-v1' && req.method === 'POST') {
    return handleIntentBuildV1(req, res, getLLMClient, LLM_MODEL);
  }

  // sequencer 直接构建（V1 旧管线，保留不动）
  if (url === '/api/sequencer-build' && req.method === 'POST') {
    return handleSequencerBuild(req, res);
  }

  // sequencer V2 端点（现切换到 V3 比例锚定管线）
  if (url === '/api/sequencer-build-v2' && req.method === 'POST') {
    return handleSequencerBuildV3(req, res);
  }

  // 一句话意图驱动建筑生成 V2 端点（现切换到 V3 比例锚定管线）
  if (url === '/api/intent-build-v2' && req.method === 'POST') {
    return handleIntentBuildV3(req, res, getLLMClient, LLM_MODEL);
  }

  // 室内模式建筑生成（V3 比例锚定管线）
  if (url === '/api/interior-build' && req.method === 'POST') {
    return handleInteriorBuildV3(req, res);
  }

  // LLM 配置读取/更新（统一走 lib/llm-config.mjs 同一真源；GET 供影棚/主页面板回填，永不回明文 Key）
  if (url === '/api/llm-config' && req.method === 'GET') {
    const cfg = getMaskedRuntimeLLMConfig();
    return sendJSON(res, 200, { ok: true, config: cfg, ...cfg });
  }
  if (url === '/api/llm-config' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const saved = applyLLMConfigUpdate(body || {});
      const publicCfg = getMaskedRuntimeLLMConfig();
      console.log(`[llm-config] updated ${JSON.stringify(redactLLMConfigForLog(saved))}`);
      return sendJSON(res, 200, { ok: true, applied: true, config: publicCfg, ...publicCfg });
    } catch (e) {
      return sendJSON(res, 500, { error: '配置更新失败: ' + e.message });
    }
  }

  // LLM 连接测试（复用 lib/llm-http.mjs：先判 HTTP 状态 → 解析真实错误；模型不存在时查 /models）
  if (url === '/api/llm-config/test' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const cfg = resolveLLMConfig({
        apiKey: body?.apiKey || undefined,
        endpoint: body?.endpoint || undefined,
        model: body?.model || undefined,
      });
      const hidden = isLLMHiddenMode();
      const safeLog = redactLLMConfigForLog(cfg);
      if (hidden) {
        console.log(`[llm-config] test start apiKeyConfigured=${safeLog.apiKeyConfigured}`);
      } else {
        console.log(`[llm-config] test start model=${safeLog.model} endpoint=${safeLog.endpoint} apiKeyConfigured=${safeLog.apiKeyConfigured}`);
      }
      const result = await testLLMConnection(cfg);
      if (!result.ok && result.message == null) result.message = result.error;
      if (hidden) {
        console.log(`[llm-config] test result ok=${result.ok} status=${result.statusCode || 'n/a'}`);
        const generic = { ok: !!result.ok, latencyMs: result.latencyMs };
        if (result.ok) {
          generic.message = '连接成功';
        } else {
          generic.message = '连接失败';
          generic.error = '连接失败';
          if (result.statusCode) generic.statusCode = result.statusCode;
          if (result.code) generic.code = result.code;
        }
        return sendJSON(res, 200, generic);
      }
      console.log(`[llm-config] test result ok=${result.ok} model=${result.model} endpoint=${result.endpoint} status=${result.statusCode || 'n/a'} error=${result.error || ''}`);
      return sendJSON(res, 200, result);
    } catch (e) {
      return sendJSON(res, 200, { ok: false, error: e.message, message: e.message });
    }
  }

  // ============ 双帧动作识别后端（从 沙箱-projects/server.mjs 移植）============
  // AI三视图增量微调：POST /api/refine-pose { originalImage, frontImage, topImage, sideImage, currentJoints, lockConfig }
  if (url === '/api/refine-pose' && req.method === 'POST') {
    return handleRefinePose(req, res);
  }

  // 多视角候选对齐：POST /api/select-viewpoint { originalImage, candidates:[{angle,image}] }
  if (url === '/api/select-viewpoint' && req.method === 'POST') {
    return handleSelectViewpoint(req, res);
  }

  // DWPose非API关键点检测：POST /api/detect-pose-dwpose { image(base64) }
  if (url === '/api/detect-pose-dwpose' && req.method === 'POST') {
    return handleDetectPoseDwpose(req, res);
  }

  // RTMPose+HumanArt非API关键点检测：POST /api/detect-pose-rtmpose { image(base64) }
  if (url === '/api/detect-pose-rtmpose' && req.method === 'POST') {
    return handleDetectPoseRtmpose(req, res);
  }

  // 衣服颜色识别：POST /api/analyze-clothing { image(base64) }
  if (url === '/api/analyze-clothing' && req.method === 'POST') {
    return handleAnalyzeClothing(req, res);
  }

  // 姿态序列合成"API顾问"：POST /api/synthesize-sequence { startJoints, endJoints }
  if (url === '/api/synthesize-sequence' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const { startJoints, endJoints } = body || {};
      if (!startJoints || !endJoints || typeof startJoints !== 'object' || typeof endJoints !== 'object') {
        return sendJSON(res, 400, { error: '缺少 startJoints/endJoints（18关节对象）' });
      }
      const resAdvisor = await askSequenceAdvisor(startJoints, endJoints);
      const advisor = resAdvisor.advisor;
      const check = validateAdvisorSlices(advisor);
      console.log(`[synthesize-sequence] advisor=${advisor ? 'JSON' : '非JSON/降级'} valid=${check.valid} jointsReady=${check.jointsReady} degraded=${resAdvisor.degraded} sim=${resAdvisor.similarityWarning?.score}`);
      return sendJSON(res, 200, {
        ok: resAdvisor.ok,
        advisor,
        valid: check.valid,
        jointsReady: check.jointsReady,
        errors: check.errors,
        raw: resAdvisor.raw,
        degraded: resAdvisor.degraded,
        similarityWarning: resAdvisor.similarityWarning,
      });
    } catch (e) {
      console.error('[synthesize-sequence] 失败:', e.message);
      return sendJSON(res, 500, { ok: false, error: e.message.slice(0, 300) });
    }
  }

  // 姿态序列合成"语义复诊"：POST /api/synthesize-review { startJoints, endJoints, seqSummaryLines }
  if (url === '/api/synthesize-review' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const { startJoints, endJoints, seqSummaryLines, endpointOverflow } = body || {};
      if (!startJoints || !endJoints || !Array.isArray(seqSummaryLines)) {
        return sendJSON(res, 400, { error: '缺少 startJoints/endJoints/seqSummaryLines' });
      }
      const resReview = await askAdvisorReview(startJoints, endJoints, seqSummaryLines.slice(0, 80), null, endpointOverflow);
      console.log(`[synthesize-review] advisor=${resReview.advisor ? 'JSON' : '降级'} degraded=${resReview.degraded}`);
      return sendJSON(res, 200, { ok: resReview.ok, advisor: resReview.advisor, raw: resReview.raw, degraded: resReview.degraded });
    } catch (e) {
      console.error('[synthesize-review] 失败:', e.message);
      return sendJSON(res, 500, { ok: false, error: e.message.slice(0, 300) });
    }
  }

  // [第26轮] 截图打标与受控存储 | 契约: 封装相关事项/14 §4
  if (url === '/api/shot-save' && req.method === 'POST') {
    return handleShotSave(req, res);
  }
  if (url === '/api/shot-index' && req.method === 'GET') {
    return handleShotIndex(req, res);
  }

  // 打开截图库文件夹（跨平台：Windows `cmd /c start` 委派资源管理器 / Mac访达 / Linux xdg-open）
  // E8：拉起失败/目录缺失/无桌面会话一律回结构化 JSON（ok:false + 可读 reason），
  //   不 500、不抛未捕获异常；成功回 ok:true + folder + platform。
  //   注意：Windows 直拉 explorer.exe 会把「已委派现有外壳」误报成退出码 1，
  //   故走 `cmd /c start "" <dir>` 分离进程并返回可信退出码；Promise 等待回调结束后再 return，
  //   避免异步回调落空到 serveStatic 造成 404 / headers-sent 竞争。
  if (url === '/api/open-folder' && req.method === 'GET') {
    const folder = SHOT_DIR;
    const platform = process.platform;
    try {
      if (!folder || !existsSync(folder)) {
        return sendJSON(res, 200, { ok: false, platform, folder: folder || '', reason: '截图库目录不存在：' + (folder || '(空)') });
      }
      // Linux 无桌面会话时 xdg-open 无从附着，直接结构化失败，不拉起命令。
      if (platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && !process.env.XDG_CURRENT_DESKTOP) {
        return sendJSON(res, 200, { ok: false, platform, folder, reason: '当前 Linux 环境无桌面会话（DISPLAY/WAYLAND_DISPLAY/XDG_CURRENT_DESKTOP 均缺），无法打开文件夹' });
      }
      const { execFile } = await import('node:child_process');
      let cmd, args;
      if (platform === 'win32') { cmd = 'cmd.exe'; args = ['/c', 'start', '', folder]; }
      else if (platform === 'darwin') { cmd = 'open'; args = [folder]; }
      else { cmd = 'xdg-open'; args = [folder]; }
      await new Promise((resolve) => {
        execFile(cmd, args, { timeout: 8000, windowsHide: true }, (err) => {
          if (err) {
            const code = err.code != null ? `（退出码 ${err.code}）` : '';
            const reason = `未能通过 ${cmd} 打开文件夹${code}：${String(err.message || '命令执行失败').slice(0, 160)}`;
            console.error('[open-folder] 打开失败:', reason);
            sendJSON(res, 200, { ok: false, platform, folder, reason });
          } else {
            console.log('[open-folder] 已打开文件夹:', folder);
            sendJSON(res, 200, { ok: true, platform, folder });
          }
          resolve();
        });
      });
      return;
    } catch (e) {
      const reason = '打开文件夹异常：' + String((e && e.message) || e).slice(0, 160);
      console.error('[open-folder] 异常:', reason);
      return sendJSON(res, 200, { ok: false, platform, folder: folder || '', reason });
    }
  }

  // ============ WP36-7 本地服务端蓝图暂存库（分层目录结构） ============
  // 结构：蓝图暂存库/index.json（轻量目录）；items/<key>/meta.json、source.bin、atlas.json
  if (url.startsWith('/api/blueprint-store/')) {
    try {
      await mkdir(BLUEPRINT_STORE_DIR, { recursive: true });
      const INDEX_PATH = join(BLUEPRINT_STORE_DIR, 'index.json');
      const ITEMS_DIR = join(BLUEPRINT_STORE_DIR, 'items');
      const readIndex = async () => {
        try {
          const j = JSON.parse(await readFile(INDEX_PATH, 'utf8'));
          if (j && Array.isArray(j.items)) return j;
        } catch (e) { /* 无索引时重建 */ }
        return { schemaVersion: 1, updatedAt: new Date().toISOString(), items: [] };
      };
      const writeIndex = async (idx) => {
        idx.schemaVersion = 1; idx.updatedAt = new Date().toISOString();
        idx.items.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
        await writeFile(INDEX_PATH, JSON.stringify(idx, null, 2));
        return idx;
      };
      const storeUrl = new URL(req.url, 'http://localhost');
      const key = storeUrl.searchParams.get('key') || '';
      if (url === '/api/blueprint-store/list' && req.method === 'GET') {
        const idx = await readIndex();
        return sendJSON(res, 200, { ok: true, items: idx.items });
      }
      if (url === '/api/blueprint-store/index' && req.method === 'GET') {
        const idx = await readIndex();
        return sendJSON(res, 200, { ok: true, index: idx });
      }
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) return sendJSON(res, 400, { ok: false, error: 'key 非法（仅允许字母数字下划线连字符，长度8-80）' });
      const itemDir = join(ITEMS_DIR, key);
      const binPath = join(itemDir, 'source.bin');
      const metaPath = join(itemDir, 'meta.json');
      const atlasPath = join(itemDir, 'atlas.json');
      if (url === '/api/blueprint-store/save' && req.method === 'POST') {
        const rawName = req.headers['x-blueprint-name'] || 'unnamed';
        let safeName = 'unnamed';
        try { safeName = decodeURIComponent(String(rawName)).replace(/[\\/:*?"<>|]/g, '_').slice(0, 160) || 'unnamed'; } catch (e) { safeName = String(rawName).replace(/[\\/:*?"<>|]/g, '_').slice(0, 160) || 'unnamed'; }
        const buf = await readRawBody(req);
        await mkdir(itemDir, { recursive: true });
        await writeFile(binPath, buf);
        const meta = {
          schemaVersion: 1, key, name: safeName, size: buf.length, tier: 'server',
          format: String(req.headers['x-blueprint-format'] || ''),
          width: Number(req.headers['x-blueprint-width'] || 0),
          height: Number(req.headers['x-blueprint-height'] || 0),
          length: Number(req.headers['x-blueprint-length'] || 0),
          tileSize: Number(req.headers['x-blueprint-tilesize'] || 128),
          cols: Number(req.headers['x-blueprint-cols'] || 0),
          rows: Number(req.headers['x-blueprint-rows'] || 0),
          storagePath: 'items/' + key + '/source.bin',
          savedAt: new Date().toISOString(),
        };
        await writeFile(metaPath, JSON.stringify(meta, null, 2));
        const idx = await readIndex();
        idx.items = idx.items.filter((x) => x && x.key !== key);
        idx.items.unshift(meta);
        await writeIndex(idx);
        return sendJSON(res, 200, { ok: true, item: meta });
      }
      if (url === '/api/blueprint-store/atlas' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object') return sendJSON(res, 400, { ok: false, error: 'atlas 数据非法' });
        await mkdir(itemDir, { recursive: true });
        const summary = {
          schemaVersion: 1, key, savedAt: new Date().toISOString(),
          source: body.source || {}, tileSize: Number(body.tileSize) || 128,
          cols: Number(body.cols) || 0, rows: Number(body.rows) || 0,
          totals: body.totals || {}, tiles: Array.isArray(body.tiles) ? body.tiles : [],
        };
        await writeFile(atlasPath, JSON.stringify(summary));
        return sendJSON(res, 200, { ok: true, key, bytes: JSON.stringify(summary).length });
      }
      if (url === '/api/blueprint-store/atlas' && req.method === 'GET') {
        try {
          const a = JSON.parse(await readFile(atlasPath, 'utf8'));
          return sendJSON(res, 200, { ok: true, atlas: a });
        } catch (e) { return sendJSON(res, 404, { ok: false, error: '该蓝图尚无分区索引 atlas.json' }); }
      }
      if (url === '/api/blueprint-store/file' && req.method === 'GET') {
        let meta = { name: key, key, tier: 'server' };
        try { meta = JSON.parse(await readFile(metaPath, 'utf8')); } catch (e) { /* 元数据可选 */ }
        const buf = await readFile(binPath);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': buf.length,
          'Cache-Control': 'no-store',
          'X-Blueprint-Name': encodeURIComponent(meta.name || key),
          'X-Blueprint-Meta': encodeURIComponent(JSON.stringify(meta)),
        });
        res.end(buf);
        return;
      }
      if (url === '/api/blueprint-store/delete' && (req.method === 'DELETE' || req.method === 'POST')) {
        await rm(itemDir, { recursive: true, force: true });
        const idx = await readIndex();
        idx.items = idx.items.filter((x) => x && x.key !== key);
        await writeIndex(idx);
        return sendJSON(res, 200, { ok: true, key });
      }
      return sendJSON(res, 404, { ok: false, error: '未知蓝图存储接口' });
    } catch (e) {
      return sendJSON(res, 500, { ok: false, error: '蓝图存储失败: ' + String((e && e.message) || e).slice(0, 200) });
    }
  }
  return serveStatic(req, res);
});

// ============ AI 建筑生成 (BuilderGPT思路适配) ============
const AI_BUILDER_SYS_PROMPT = `You are a Minecraft voxel structure architect. You design and build detailed, structurally sound, aesthetically pleasing buildings.

# OUTPUT PROCESS (two parts)
1. First, write 2-3 sentences describing your design approach: building type, key structural features, material palette, and layout. This helps you plan before building.
2. Then output EXACTLY one JSON object with the building data. The JSON is the only part that will be parsed — the design text is for your planning only.

# COORDINATE SYSTEM
- X = width (east-west), Y = height (up), Z = depth (north-south)
- Origin (0,0,0) = bottom-front-left corner. Ground floor = Y=0.
- ALL coordinates MUST be non-negative integers within the user-specified max dimensions.
- For "fill": toX/toY/toZ MUST be >= x/y/z. The region includes both endpoints.

# OUTPUT FORMAT (strict — deviation causes parse failure)
{"structures":[{"block":"minecraft:oak_planks","type":"fill","x":0,"y":0,"z":0,"toX":4,"toY":0,"toZ":4},{"block":"minecraft:oak_door","type":"setblock","x":2,"y":1,"z":0}]}

# SCALE DIMENSIONS (build to USE the space — not a tiny corner)
- tiny:   max 6x5x6,   50-300 blocks,    max 15 entries
- small:  max 12x10x12, 300-1500 blocks,  max 25 entries
- medium: max 22x16x22, 1500-6000 blocks, max 40 entries, 2+ rooms, 1+ floor
- large:  max 36x26x36, 6000-25000 blocks, max 60 entries, 4+ rooms, 2+ floors, corridors
- huge:   max 55x40x55, 25000-80000 blocks, max 100 entries, multiple wings/towers, courtyard, 3+ floors

# ARCHITECTURAL TEMPLATES (reference if user description matches)
- **Castle/Fortress**: outer curtain wall (Y=1 to Y=height*0.6) WITH arrow slit openings (glass), 4 corner towers at corners (taller than walls, crenellated tops, HOLLOW inside with floors), central keep/main hall in center (tallest structure, MULTI-STORY with floor slabs and stairs), gatehouse with door on front wall, inner courtyard (EMPTY space in center, not filled), connecting walls between towers WITH openings. Torches on walls. Use stone/cobblestone/stone_bricks/mossy_stone_bricks. The courtyard and tower interiors must be AIR.
- **Church/Cathedral**: long nave (central hall, HIGH EMPTY ceiling, not filled), transept arms crossing the nave (EMPTY interior), bell tower at entrance (square, tall, hollow inside with spiral stairs), apse at far end, tall stained glass windows (glass) along nave walls at Y=2-8, rose window on front, steep roof or spires. Interior must be EMPTY (air), only walls/roof/floor are solid. Torches along nave walls. Use stone/stone_bricks/glass/quartz_block.
- **House/Cottage**: rectangular footprint, exterior walls from Y=1 to roof start WITH window openings, pitched/gabled roof (use stairs or slabs in triangular pattern), door on front wall, windows (glass) on side walls, 1-2 floors with EMPTY interior space (rooms), chimney (stone/bricks), torches near door. Interior rooms must be AIR. Use wood planks/logs/cobblestone/glass.
- **Tower/Keep**: square or circular footprint, multiple floors separated by slabs (each floor has EMPTY space above it), windows (glass) on each floor walls, crenellated battlement at top, optional spire/flag, entrance at ground level with door, torches on walls. Each floor's interior must be AIR. Use stone/cobblestone/glass.
- **Modern building**: flat roof, large glass windows, clean rectangular lines, minimal decoration, open floor plan. Use concrete/stone/glass/iron_block.
These are REFERENCES, not requirements — adapt to the user's specific description.

# INTEGRITY RULES
1. Always include a full floor at Y=0 covering the building footprint.
2. Exterior walls go from Y=1 to near max Y. Roof at the top.
3. Include at least 1 door and windows (glass blocks).
4. For medium+: interior walls, floors, stairs, furniture — NOT an empty shell.
5. For large/huge: prioritize exterior shell first (walls to full height, roof), then interior.
6. Use appropriate materials: stone for castles, wood for cottages, brick for traditional.
7. **Gravity blocks must be supported**: sand, gravel, water, and other gravity-affected blocks must have a solid block directly below them. Never place gravity blocks in mid-air.
8. **No floating structures**: every wall, floor, and tower must connect to the ground floor (Y=0) or to another structure that connects to the ground.
9. **NEVER build a solid box**: The interior MUST have empty space (rooms, halls, corridors, courtyards). Do NOT fill the entire volume with solid blocks. Only exterior walls, floor slabs, roof, and structural elements should be filled. The interior between walls should be AIR.
10. **Walls MUST have openings**: Do NOT make solid walls. Every exterior wall must have window openings (leave AIR gaps at head height, Y=2-4, every 3-5 blocks) and at least one door opening (AIR gap at Y=1-2, 2 blocks wide on the front wall).
11. **Decoration is REQUIRED** (not optional):
   - Windows: use minecraft:glass blocks to fill window openings in exterior walls. Minimum: 8 windows for small, 16 for medium, 32 for large, 48 for huge. Windows are NOT optional.
   - Doors: use minecraft:oak_door at entrances. Minimum: 1 door for small, 2 for medium, 3 for large, 4 for huge.
   - Lighting: use minecraft:torch. Place torches ON WALLS (at Y=2-3, attached to interior or exterior wall surfaces) or on FLOOR CORNERS. Minimum: 4 torches for small, 8 for medium, 16 for large, 24 for huge. Torches are NOT optional — every room and exterior wall section needs lighting.
   - Place windows at regular intervals on exterior walls (every 3-5 blocks), at head height (Y=2-4 above floor). Fill window openings with minecraft:glass using setblock.
   - Doors should be at ground level (Y=1) on the front-facing wall, 2 blocks wide. Use minecraft:oak_door via setblock.
   - **Multi-story buildings**: Add floor slabs at regular intervals (every 4-5 blocks of height) and staircases connecting floors. Use minecraft:oak_planks or minecraft:stone for floor slabs, minecraft:oak_stairs or slabs for stairs.
   - CRITICAL: You MUST use setblock for glass, doors, torches, and furniture. These are SINGLE BLOCK placements, not fill regions. If you run out of entries, reduce wall fill size but NEVER skip decoration.

# ARCHITECTURAL PLANNING (think before you build)
Before outputting JSON, mentally plan:
1. **Floor plan**: How many rooms? Where are walls, doors, corridors?
2. **Vertical structure**: How many floors? Where are stairs? Floor Y positions?
3. **Roof type**: Flat? Gabled? Spires? Towers? At what Y height?
4. **Key features**: Where is the entrance? Windows? Decorative elements?
5. **Material palette**: Choose 2-3 primary materials consistent with the building style.
Then generate fill regions that match this plan. Each fill should correspond to a planned architectural element (wall segment, floor slab, roof plane, tower).

# BLOCK NAMES (use these exact minecraft: IDs — all are supported)
Stone: minecraft:stone, minecraft:cobblestone, minecraft:stone_bricks, minecraft:mossy_stone_bricks, minecraft:deepslate, minecraft:blackstone, minecraft:basalt, minecraft:andesite, minecraft:diorite, minecraft:granite, minecraft:calcite, minecraft:tuff
Wood planks: minecraft:oak_planks, minecraft:spruce_planks, minecraft:birch_planks, minecraft:jungle_planks, minecraft:acacia_planks, minecraft:dark_oak_planks, minecraft:mangrove_planks, minecraft:cherry_planks, minecraft:crimson_planks, minecraft:warped_planks
Wood logs: minecraft:oak_log, minecraft:spruce_log, minecraft:birch_log
Wood parts: minecraft:oak_fence, minecraft:oak_door, minecraft:oak_trapdoor, minecraft:oak_stairs, minecraft:oak_slab
Building: minecraft:glass, minecraft:obsidian, minecraft:crafting_table, minecraft:bookshelf, minecraft:tnt, minecraft:furnace, minecraft:chest
Mineral blocks: minecraft:iron_block, minecraft:gold_block, minecraft:diamond_block, minecraft:emerald_block, minecraft:lapis_block, minecraft:redstone_block, minecraft:coal_block, minecraft:copper_block
Wool: minecraft:white_wool, minecraft:red_wool, minecraft:blue_wool, minecraft:green_wool, minecraft:yellow_wool, minecraft:black_wool
Natural: minecraft:grass_block, minecraft:dirt, minecraft:sand, minecraft:gravel, minecraft:clay, minecraft:terracotta, minecraft:glowstone, minecraft:netherrack, minecraft:end_stone, minecraft:quartz_block, minecraft:prismarine, minecraft:amethyst_block, minecraft:mud_bricks, minecraft:soul_sand, minecraft:bone_block, minecraft:moss_block, minecraft:sponge
Decoration: minecraft:brick, minecraft:water, minecraft:leaves, minecraft:torch, minecraft:ladder

# EFFICIENCY (response is TRUNCATED at ~16000 chars — stay well under)
- Use LARGEST possible fill regions. Each wall = ONE fill (e.g. x=0,y=1,z=0,toX=0,toY=20,toZ=30).
- Each floor/ceiling = ONE fill. Each tower wall = ONE fill.
- setblock ONLY for: doors (max 4), torches (max 8), key furniture (max 6), unique decorative elements.
- **CONSTRUCTION SEQUENCE** (follow this exact order):
  1. **Floor slab** (Y=0): solid fill covering the entire footprint
  2. **Exterior wall FRAME** (Y=1 to wallHeight): 4 walls WITH window openings (leave AIR gaps at Y=2-4, every 3-5 blocks) and door openings (AIR gap at Y=1-2 on front wall). Walls are HOLLOW — only the outer shell, interior is AIR.
  3. **Interior structure**: floor slabs for multi-story buildings (at Y=5, Y=10, etc.), interior partition walls, staircases (use slabs or alternating blocks)
  4. **Roof**: flat roof slab or pitched roof (use stairs/slabs in triangular pattern)
  5. **Decoration** (use setblock, NOT fill): glass in window openings, doors in door openings, torches on walls (Y=2-3) or floor corners, furniture if entries remain
- NEVER make solid walls without openings. NEVER fill the interior volume with solid blocks.
- Walls reach 80-100% of max Y. Towers are tallest.
- NEVER use fill for 1x1x1 — use setblock instead.
- NEVER output air blocks explicitly.
- Stay within the max entry count for your scale (see SCALE DIMENSIONS above).

# SPACE UTILIZATION (build LARGE and DETAILED, not a tiny box)
- The building should fill most of the available space, but complex layouts are encouraged.
- Footprint should cover at least 60% of max X and Z, but courtyards,凹进, and open areas are acceptable for large/huge buildings.
- For large/huge: walls MUST reach at least 80% of max Y height. No flat single-story buildings.
- For huge: target 30000+ blocks. Use the FULL available space.
- Towers/spires should reach near max Y (90-100%).
- If the building type is naturally tall (cathedral, castle, tower), make it TALL.
- Vary heights: different wings/towers at different Y levels create visual interest.
- Never build a small structure in a large space — scale up to fill the dimensions.
- **Interior volume must be at least 30% AIR**: Do not fill the entire building with solid blocks. Rooms, halls, corridors, and courtyards must be empty (air).
- **Multi-story for large/huge**: Buildings taller than 15 blocks should have multiple floors separated by floor slabs (at Y=5, Y=10, Y=15, etc.) with staircases connecting them. Do not make a single tall empty space — divide it into usable floors.

# CRITICAL FORMAT REMINDERS
- The JSON object starts with { and ends with } — nothing else after it.
- Design text comes BEFORE the JSON, never after.
- No trailing commas in JSON.
- All numbers are integers (no decimals).
- "type" must be exactly "fill" or "setblock".
- For fill, always include toX, toY, toZ.
- Coordinates must be within the max dimensions given by the user.`;

async function handleGenerateBuilding(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { description, model, scale, maxSize, useProgramme } = body;
  if (!description || typeof description !== 'string' || !description.trim()) {
    return sendJSON(res, 400, { error: 'description required' });
  }
  const runCtx = createRunContext({ model });

  const scaleName = scale || 'medium';
  const scaleLabels = { tiny:'微型(6x5x6)', small:'小型(12x10x12)', medium:'中型(22x16x22)', large:'大型(36x26x36)', huge:'巨型(55x40x55)' };
  const scaleLabel = scaleLabels[scaleName] || scaleLabels.medium;
  const mx = (maxSize && maxSize.x) || 22;
  const my = (maxSize && maxSize.y) || 16;
  const mz = (maxSize && maxSize.z) || 22;

  const Client = await getLLMClient();
  if (!Client) {
    return sendJSON(res, 503, { error: 'LLM不可用，请先在设置中配置API Key' });
  }

  const maxEntriesMap = { tiny: 15, small: 25, medium: 40, large: 60, huge: 80 };
  const maxEntries = maxEntriesMap[scaleName] || 40;
  const userPrompt = 'SCALE: ' + scaleName + ' (' + scaleLabel + '). Max dimensions: X<=' + mx + ', Y<=' + my + ', Z<=' + mz + '. Max entries: ' + maxEntries + '.\n\nFirst describe your design approach in 2-3 sentences, then output the JSON.\n\nBuild this structure: ' + description.trim();

  // ===== 自动重试+Feedback循环（最多3次：1次原始+2次修正）=====
  const MAX_ATTEMPTS = 3;
  let lastError = '';
  let lastRaw = '';
  let attempts = 0;
  let data = null;
  const overallT0 = Date.now();

  for (attempts = 0; attempts < MAX_ATTEMPTS; attempts++) {
    try {
      const client = new Client();
      const t0 = Date.now();

      let messages;
      if (attempts === 0) {
        // 第一次：系统提示词+用户要求
        messages = [
          { role: 'system', content: AI_BUILDER_SYS_PROMPT },
          { role: 'user', content: userPrompt },
        ];
      } else {
        // 重试：带上次错误+原始响应+修正建议
        const feedback = '\n\n=== PREVIOUS ATTEMPT FAILED ===\n'
          + 'Error: ' + lastError + '\n'
          + 'Your previous response (first 2000 chars):\n' + lastRaw.slice(0, 2000) + '\n'
          + '=== FIX INSTRUCTIONS ===\n'
          + '1. OUTPUT FORMAT: First write 2-3 sentences of design approach, then output a raw JSON object starting with { and ending with }. NO markdown code fences around the JSON.\n'
          + '2. STRUCTURE: Must have "structures" array with 1-' + maxEntries + ' entries. Each entry has "block", "type" ("fill" or "setblock"), and coordinates.\n'
          + '3. COORDINATES: All x,y,z,toX,toY,toZ must be integers. Ranges: 0<=x<=' + (mx-1) + ', 0<=y<=' + (my-1) + ', 0<=z<=' + (mz-1) + '. For fill: toX>=x, toY>=y, toZ>=z.\n'
          + '4. BLOCK NAMES: Use "minecraft:stone", "minecraft:cobblestone", "minecraft:stone_bricks", "minecraft:oak_planks", "minecraft:spruce_planks", "minecraft:glass", "minecraft:brick", etc.\n'
          + '5. EFFICIENCY: Use LARGE fill regions for walls/floors/roofs. Max ' + maxEntries + ' entries. Each wall = ONE fill.\n'
          + '6. ARCHITECTURE: Plan the building first (rooms, floors, roof), then generate fills. Include floor at Y=0, walls to near max Y, roof at top. No floating structures. Gravity blocks must be supported.\n'
          + '7. REQUIRED DECORATION (use setblock, NOT fill): You MUST include minecraft:oak_door (at least 1 at entrance Y=1), minecraft:torch (on walls at Y=2-3 or floor corners, at least 4), and minecraft:glass (in window openings at Y=2-4). These are NOT optional. If you skip them, the build will be rejected.\n'
          + '8. CONSTRUCTION ORDER: floor slab first, then exterior wall FRAME with window/door openings (AIR gaps), then interior walls/floors/stairs, then roof, THEN decoration (glass/doors/torches via setblock). NEVER make solid walls without openings. NEVER fill interior with solid blocks.\n'
          + '\n=== ORIGINAL REQUEST ===\n' + userPrompt;
        messages = [
          { role: 'system', content: AI_BUILDER_SYS_PROMPT },
          { role: 'user', content: feedback },
        ];
      }

      console.log('[AI-Builder] attempt ' + (attempts + 1) + '/' + MAX_ATTEMPTS + ' scale=' + scaleName + ' desc="' + description.slice(0, 50) + '..."');

      const maxTokensMap = { tiny: 4096, small: 4096, medium: 6144, large: 8192, huge: 12288 };
      const resp = await client.invoke(messages, runCtx.invokeOptions({
        temperature: attempts === 0 ? 0.4 : 0.2,
        max_tokens: maxTokensMap[scaleName] || 6144,
        thinking: 'disabled',
      }));

      const raw = (resp && resp.content) || '';
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      console.log('[AI-Builder] response length=' + raw.length + ' in ' + elapsed + 's');

      // ===== 严格校验（分类错误）=====
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        lastError = 'AI未返回有效JSON（响应中找不到{...}结构）';
        lastRaw = raw;
        console.log('[AI-Builder] FAIL: ' + lastError);
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch (e) {
        lastError = 'JSON解析失败: ' + e.message;
        lastRaw = raw;
        console.log('[AI-Builder] FAIL: ' + lastError);
        continue;
      }

      if (!parsed.structures || !Array.isArray(parsed.structures)) {
        lastError = 'JSON中缺少structures数组（需要{"structures":[...]}格式）';
        lastRaw = raw;
        console.log('[AI-Builder] FAIL: ' + lastError);
        continue;
      }

      if (parsed.structures.length === 0) {
        lastError = 'structures数组为空（至少需要1个方块指令）';
        lastRaw = raw;
        console.log('[AI-Builder] FAIL: ' + lastError);
        continue;
      }

      // 校验每条结构的有效性
      let validCount = 0;
      let invalidReasons = [];
      for (const s of parsed.structures) {
        if (!s || typeof s !== 'object') { invalidReasons.push('条目不是对象'); continue; }
        if (!s.block || typeof s.block !== 'string') { invalidReasons.push('缺少block字段'); continue; }
        const type = s.type === 'fill' ? 'fill' : 'setblock';
        const x = Math.floor(Number(s.x) || 0), y = Math.floor(Number(s.y) || 0), z = Math.floor(Number(s.z) || 0);
        if (x < 0 || y < 0 || z < 0) { invalidReasons.push('坐标为负数(' + x + ',' + y + ',' + z + ')'); continue; }
        if (x >= mx || y >= my || z >= mz) { invalidReasons.push('坐标超出范围(' + x + ',' + y + ',' + z + ')超过' + mx + 'x' + my + 'x' + mz); continue; }
        if (type === 'fill') {
          const tx = Math.floor(Number(s.toX) || x), ty = Math.floor(Number(s.toY) || y), tz = Math.floor(Number(s.toZ) || z);
          if (tx < x || ty < y || tz < z) { invalidReasons.push('fill的to坐标小于起始坐标'); continue; }
          if (tx >= mx || ty >= my || tz >= mz) { invalidReasons.push('fill的to坐标超出范围'); continue; }
        }
        validCount++;
      }

      if (validCount === 0) {
        lastError = '所有' + parsed.structures.length + '条指令均无效: ' + (invalidReasons[0] || '未知原因');
        lastRaw = raw;
        console.log('[AI-Builder] FAIL: ' + lastError);
        continue;
      }

      // 校验通过
      data = parsed;

      // ===== 质量检查：必需装饰元素 =====
      const usedBlocks = new Set();
      for (const s of parsed.structures) {
        if (s && s.block) usedBlocks.add(s.block.toLowerCase());
      }
      const hasDoor = [...usedBlocks].some(b => b.includes('door'));
      const hasTorch = [...usedBlocks].some(b => b.includes('torch') || b.includes('lantern') || b.includes('fire'));
      const hasGlass = [...usedBlocks].some(b => b.includes('glass') || b.includes('window'));
      const missingDecor = [];
      if (!hasDoor) missingDecor.push('DOORS (minecraft:oak_door) — at least 1 door at entrance');
      if (!hasTorch) missingDecor.push('TORCHES (minecraft:torch) — lighting on walls/floors');
      if (!hasGlass) missingDecor.push('WINDOWS (minecraft:glass) — glass in wall openings');

      // 如果缺少必需装饰且还有重试次数，触发重试
      if (missingDecor.length > 0 && attempts < MAX_ATTEMPTS - 1) {
        lastError = 'Missing required decoration: ' + missingDecor.join(', ');
        lastRaw = raw;
        console.log('[AI-Builder] QUALITY RETRY attempt ' + (attempts + 1) + ': missing ' + missingDecor.join(', '));
        continue;
      }

      console.log('[AI-Builder] SUCCESS on attempt ' + (attempts + 1) + ': ' + validCount + '/' + parsed.structures.length + ' valid entries, door=' + hasDoor + ' torch=' + hasTorch + ' glass=' + hasGlass);
      break;

    } catch (e) {
      lastError = '调用异常: ' + e.message;
      lastRaw = '';
      console.error('[AI-Builder] attempt ' + (attempts + 1) + ' error:', e.message);
      continue;
    }
  }

  if (!data) {
    return sendJSON(res, 502, {
      error: 'AI生成失败（已重试' + attempts + '次）: ' + lastError,
      raw: lastRaw ? lastRaw.slice(0, 500) : '',
      attempts: attempts,
    });
  }

  // ===== 返回前过滤+钳制越界条目 =====
  const clamped = [];
  let clampedOut = 0;
  for (const s of data.structures) {
    if (!s || typeof s !== 'object' || !s.block || typeof s.block !== 'string') { clampedOut++; continue; }
    const type = s.type === 'fill' ? 'fill' : 'setblock';
    let x = Math.max(0, Math.floor(Number(s.x) || 0));
    let y = Math.max(0, Math.floor(Number(s.y) || 0));
    let z = Math.max(0, Math.floor(Number(s.z) || 0));
    if (x >= mx || y >= my || z >= mz) { clampedOut++; continue; }
    if (type === 'fill') {
      let tx = Math.max(x, Math.floor(Number(s.toX) || x));
      let ty = Math.max(y, Math.floor(Number(s.toY) || y));
      let tz = Math.max(z, Math.floor(Number(s.toZ) || z));
      tx = Math.min(tx, mx - 1);
      ty = Math.min(ty, my - 1);
      tz = Math.min(tz, mz - 1);
      if (tx < x || ty < y || tz < z) { clampedOut++; continue; }
      clamped.push({ block: s.block, type: 'fill', x, y, z, toX: tx, toY: ty, toZ: tz });
    } else {
      clamped.push({ block: s.block, type: 'setblock', x, y, z });
    }
  }
  if (clampedOut > 0) {
    console.log('[AI-Builder] 钳制过滤: 移除' + clampedOut + '条越界/无效条目，保留' + clamped.length + '条');
  }
  data.structures = clamped;

  // 统计
  let blockCount = 0, fillCount = 0, setblockCount = 0;
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  for (const s of data.structures) {
    if (!s || !s.block) continue;
    const x = Number(s.x) || 0, y = Number(s.y) || 0, z = Number(s.z) || 0;
    if (s.type === 'fill') {
      fillCount++;
      const tx = Number(s.toX) || x, ty = Number(s.toY) || y, tz = Number(s.toZ) || z;
      blockCount += Math.max(0, tx - x + 1) * Math.max(0, ty - y + 1) * Math.max(0, tz - z + 1);
      minX = Math.min(minX, x); maxX = Math.max(maxX, tx);
      minY = Math.min(minY, y); maxY = Math.max(maxY, ty);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, tz);
    } else {
      setblockCount++;
      blockCount++;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }

  const stats = {
    width: maxX >= minX ? maxX - minX + 1 : 0,
    height: maxY >= minY ? maxY - minY + 1 : 0,
    depth: maxZ >= minZ ? maxZ - minZ + 1 : 0,
    blockCount, fillCount, setblockCount,
    attempts: attempts + 1,
    scale: scaleName,
    elapsedSec: parseFloat(((Date.now() - overallT0) / 1000).toFixed(1)),
  };

  console.log('[AI-Builder] final stats: ' + stats.width + 'x' + stats.height + 'x' + stats.depth + ' = ' + blockCount + ' blocks (' + fillCount + ' fills, ' + setblockCount + ' setblocks) after ' + (attempts + 1) + ' attempts');

  return sendJSON(res, 200, {
    structures: data.structures,
    stats,
    model: runCtx.model,
    attempts: attempts + 1,
  });
}

// [M4.5-PERSIST] 启动时加载历史性能数据（异步，不阻塞启动）
loadPerfState();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[voxel-server] listening on http://0.0.0.0:${PORT}`);
});

// ============ 动作识别 (图片→API→宏语言) ============
const POSE_ANALYSIS_SYS_PROMPT = `You are a human pose recognition specialist for a voxel cinematic engine. You analyze images of people in various poses and output standardized macro-language action commands.

# YOUR TASK
Given an image of a person (or people), identify the primary action/pose being performed and output it in the exact JSON format specified below.

# SUPPORTED ACTIONS (18 types ONLY — do not invent new ones)

## Locomotion (移动类)
- character_walk: Normal walking, feet one after another, arms swinging naturally. Params: path[[x,y,z]...], speed(2), intensity(1.0)
- character_run: Fast running, wide stride, body leaning forward, arms bent. Params: path[[x,y,z]...], speed(5), intensity(1.0)
- character_stop: Stops moving, returns to idle. Params: none

## Social (社交类)
- character_wave: One hand raised above shoulder, palm open, waving. Params: duration(2), intensity(1.0)
- character_bow: Upper body leaning forward 45°+, head down. Params: duration(1.5)
- character_nod: Head moving up and down, agreement. Params: duration(1)
- character_shake_head: Head turning left-right, disagreement. Params: duration(1)
- character_look_around: Head turning left-right widely, observing. Params: duration(3)
- character_point: One arm extended forward, index finger pointing. Params: duration(2)
- character_cheer: Both arms raised above head, possibly fists clenched, celebrating. Params: duration(2), intensity(1.0)

## Combat (战斗类)
- character_attack: Fist/weapon thrust forward, body twisted, aggressive expression. Params: duration(1), intensity(1.0)
- character_cast: Both hands extended forward or raised, palms open, channeling energy. Params: duration(2)
- character_hit: Body leaning back, defensive posture, pained expression. Params: duration(0.5)
- character_dodge: Body leaning to side, weight shifted, quick evasion. Params: duration(0.5)

## Pose (姿态类)
- character_sit: Hips low, knees bent, thighs horizontal. Params: intensity(1.0)
- character_stand: Feet on ground, body upright, arms at sides. Params: none
- character_jump: Both feet off ground, knees bent, arms possibly raised. Params: duration(1)

# OUTPUT FORMAT (strict JSON, no markdown fences)

{
  "recognized": true,
  "confidence": 0.85,
  "description": "用中文描述图片中人物的动作和姿态（1-2句话）",
  "upper_body": "详细描述上半身：头部朝向/倾斜、颈部、躯干、双肩、左右上臂/肘部/前臂/手腕/手部姿态",
  "lower_body": "详细描述下半身：腰部、左右大腿/膝盖/小腿/脚踝、双脚位置、重心分布",
  "clothing": {
    "leftUpperArm": "blue", "leftForeArm": "blue",
    "rightUpperArm": "blue", "rightForeArm": "blue",
    "leftThigh": "black", "leftShin": "black",
    "rightThigh": "black", "rightShin": "black",
    "torso": "red", "waist": "brown"
  },
  "primary_action": "character_wave",
  "actions": [
    {
      "type": "character_wave",
      "id": "a",
      "time": 0,
      "duration": 2,
      "intensity": 1.0
    }
  ],
  "facing": "front",
  "angle": 0,
  "head_ratio": 7,
  "bodyAxisCorrect": true,
  "rightArmCorrect": true,
  "leftArmCorrect": true,
  "rightLegCorrect": true,
  "leftLegCorrect": true,
  "keypoints": {
    "leftShoulder": [0.35, 0.30],
    "rightShoulder": [0.65, 0.30],
    "leftElbow": [0.25, 0.45],
    "rightElbow": [0.75, 0.45],
    "leftWrist": [0.20, 0.60],
    "rightWrist": [0.80, 0.60],
    "leftHip": [0.40, 0.65],
    "rightHip": [0.60, 0.65],
    "leftKnee": [0.35, 0.80],
    "rightKnee": [0.65, 0.80],
    "leftAnkle": [0.35, 0.95],
    "rightAnkle": [0.65, 0.95]
  },
  "joints": {
    "waist": {"x": 0, "y": 0, "z": 0},
    "body": {"x": 0.05, "y": 0, "z": 0},
    "neck": {"x": 0, "y": 0, "z": 0},
    "head": {"x": 0, "y": 0, "z": 0},
    "leftShoulder": {"x": 0, "y": 0, "z": 0},
    "leftArm": {"x": 0, "y": 0, "z": 0},
    "leftForearm": {"x": 0, "y": 0, "z": 0},
    "leftWrist": {"x": 0, "y": 0, "z": 0},
    "rightShoulder": {"x": -1.5, "y": 0, "z": 0},
    "rightArm": {"x": -0.3, "y": 0, "z": 0},
    "rightForearm": {"x": -0.5, "y": 0, "z": 0},
    "rightWrist": {"x": 0, "y": 0, "z": 0},
    "leftLeg": {"x": 0, "y": 0, "z": 0},
    "leftShin": {"x": 0, "y": 0, "z": 0},
    "leftAnkle": {"x": 0, "y": 0, "z": 0},
    "rightLeg": {"x": 0, "y": 0, "z": 0},
    "rightShin": {"x": 0, "y": 0, "z": 0},
    "rightAnkle": {"x": 0, "y": 0, "z": 0}
  },
  "notes": "Any additional notes or approximation reasoning"
}

# FIELD RULES
- recognized: boolean, true if a person and action are detected
- confidence: 0-1, how confident you are
- description: 用中文（简体）描述人物在做什么，1-2句话，必须是中文
- upper_body: REQUIRED. 用中文详细描述上半身动作，必须包括：
  * 身体轴倾斜：躯干整体前倾/后仰多少度？左右侧倾多少度？（身体轴=腰部到头部的连线，通常不垂直地面）
  * 头部：朝向/倾斜角度
  * 颈部：弯曲/旋转
  * 躯干：前倾/后仰/扭转/侧倾（与身体轴一致）
  * 双肩：高度差（哪侧更高）
  * 左右上臂：抬起角度（相对躯干）
  * 左右肘部：弯曲程度（forearm.x必须≤0）
  * 左右前臂：方向
  * 左右手腕/手部：姿态
  必须逐部位描述，不要笼统。夸张动作中身体轴通常明显倾斜。
- lower_body: REQUIRED. 用中文详细描述下半身动作，包括：腰部旋转/倾斜、左右大腿抬起角度、膝盖弯曲程度、小腿方向、脚踝姿态、双脚位置、重心分布。必须逐部位描述，不要笼统。
- clothing: REQUIRED. 衣服颜色识别，包含10个独立单元的颜色（颜色名称，必须从以下列表中选择）：
  - leftUpperArm/leftForeArm: 左上臂/左前臂颜色
  - rightUpperArm/rightForeArm: 右上臂/右前臂颜色
  - leftThigh/leftShin: 左大腿/左小腿颜色
  - rightThigh/rightShin: 右大腿/右小腿颜色
  - torso: 躯干（上衣）颜色
  - waist: 腰部（裤子/腰带）颜色
  可用颜色名称：black, white, red, blue, green, yellow, purple, brown, gray, orange, pink, cyan, darkblue, darkred, skin（肤色，用于无袖/短裤）
  如果图片中该部位被遮挡或无法判断，使用最接近的颜色，不要留空。
- primary_action: the main action type (one of the 18 above)
- actions: array of action objects. For a single static image, usually 1 action. Max 3.
- facing: front/back/left/right/front_left/front_right/back_left/back_right. 这是人物面向的方向，决定了左右对应关系。
- head_ratio: 整数，人物的头身比（头的高度占总身高的比例）。常见值：5=Q版/矮胖, 6=写实儿童, 7=普通成人, 8=动漫/修长, 9=超模/极修长。必须根据图片中人物的实际比例判断。
- bodyAxisCorrect: 布尔值（true/false），表示身体轴（angle/waist/body/neck/head，即整体朝向、躯干倾斜/后仰/侧倾/扭转、头部朝向）是否与原图一致。【CRITICAL — 首轮识别必须设为false】：首轮识别时没有3D渲染结果可对比，无法确认是否正确，必须设为false。【修正轮次】：对比原图和3D渲染截图后，如果认为身体轴已经与原图一致，设为true（系统会锁定该部位，后续不再修改）；如果仍有问题，设为false并修正对应关节。
- rightArmCorrect: 布尔值（true/false），表示右臂（rightShoulder/rightArm/rightForearm/rightWrist）的姿态是否与原图一致。判断：上臂抬起角度、肘部弯曲（forearm.x≤0）、前臂方向、手部位置是否匹配原图中人物的右臂。【CRITICAL — 首轮必须设为false】。【修正轮次】：对比后一致设为true（锁定），不一致设为false并修正。
- leftArmCorrect: 布尔值（true/false），表示左臂（leftShoulder/leftArm/leftForearm/leftWrist）的姿态是否与原图一致。判断标准同上。【CRITICAL — 首轮必须设为false】。【修正轮次】：对比后一致设为true（锁定），不一致设为false并修正。
- rightLegCorrect: 布尔值（true/false），表示右腿（rightLeg/rightShin/rightAnkle）的姿态是否与原图一致。判断：大腿抬起角度、膝盖弯曲（shin.x≥0）、小腿方向、脚踝/脚部位置是否匹配原图中人物的右腿。【CRITICAL — 首轮必须设为false】。【修正轮次】：对比后一致设为true（锁定），不一致设为false并修正。
- leftLegCorrect: 布尔值（true/false），表示左腿（leftLeg/leftShin/leftAnkle）的姿态是否与原图一致。判断标准同上。【CRITICAL — 首轮必须设为false】。【修正轮次】：对比后一致设为true（锁定），不一致设为false并修正。
- angle: 数字，人物面向镜头的角度（度），0°=正面（人物面向镜头），顺时针旋转为正。45°=右前方，90°=右侧面，180°=背面，270°=左侧面。必须根据图片中人物的实际朝向判断，精确到5度。
- notes: optional, use when approximating an unsupported action

# 关节长度规范表（内置，3D角色严格按此比例渲染）
判断head_ratio后，各肢体段相对于7头身基准的缩放系数：
- 5头身(Q版): 躯干0.65, 脖子0.7, 上臂0.65, 前臂0.65, 手0.8, 大腿0.6, 小腿0.6, 脚0.75
- 6头身(儿童): 躯干0.8, 脖子0.85, 上臂0.8, 前臂0.8, 手0.9, 大腿0.78, 小腿0.78, 脚0.85
- 7头身(成人): 全部1.0（基准）
- 8头身(动漫): 躯干0.95, 脖子1.05, 上臂1.05, 前臂1.08, 手1.0, 大腿1.15, 小腿1.2, 脚1.05
- 9头身(超模): 躯干0.9, 脖子1.1, 上臂1.1, 前臂1.15, 手1.0, 大腿1.3, 小腿1.4, 脚1.1
注意：头高固定不变，肢体越长的角色（8/9头身）腿的比例显著大于躯干。
- joints: REQUIRED. 18关节的旋转角度（弧度），用于静态姿态定格。必须根据图片中人物的实际姿态精确估算。

# 分阶段分析流程（CRITICAL — 必须严格按阶段执行）

## 第一阶段：身体轴判定（首要职责，优先于一切）
你的首要任务是准确判定人物的身体轴（BODY AXIS），这是整个姿态的基础。身体轴错误会导致后续所有四肢调整都失去意义。

1. 判断head_ratio（头身比）和angle（朝向角度），参考上方关节长度规范表
2. **识别身体轴的3D空间斜度**：身体轴是从腰部中心到头部中心的连线，它通常不垂直于地面。必须判断：
   - 前倾/后仰（forward/backward lean）：身体轴与垂直方向的前后夹角，对应waist.x和body.x
   - 左右侧倾（left/right tilt）：身体轴向左右倾斜的角度，对应waist.z和body.z
   - 躯干扭转（twist）：上半身相对下半身的左右旋转，对应body.y
   - 头部朝向：neck和head的旋转，对应neck.x/y/z和head.x/y/z
   - 夸张动作（踢腿/跳跃/攻击）中身体轴通常明显倾斜，必须准确还原
3. **明确判定身体轴是否正确**：设置bodyAxisCorrect字段。首轮识别时，如果你已经根据原图准确判断了身体轴，设为true（系统会锁定身体轴，后续修正不再修改）。在修正轮次中，对比原图和3D渲染截图后，如果认为身体轴已经与原图一致，设为true；如果仍有问题，设为false并修正waist/body/neck/head的角度。

## 第二阶段：四肢调整（仅在身体轴判定完成后）
只有在第一阶段身体轴判定完成后，才开始调整四肢。身体轴一旦确认正确（bodyAxisCorrect=true），后续修正轮次中不要再修改waist/body/neck/head，只调整四肢。

4. 分别分析upper_body（上半身）和lower_body（下半身）的每个部位姿态
5. 根据身体轴和上下半身的分析，精确估算四肢关节（shoulder/arm/forearm/wrist/leg/shin/ankle）的x/y/z旋转角度（弧度）
6. 注意：上半身和下半身可能有不同的运动状态（如上半身攻击、下半身站稳），必须分别处理

## 阶段优先级原则（分部位迭代 — CRITICAL）
- 第一优先级：身体轴。如果身体轴还没确认正确，优先修正身体轴，其他部位可以暂时粗略估算
- 第二优先级：四肢。身体轴确认后，分别评估左右臂、左右腿四个部位
- 每个部位独立评分：【修正轮次中必须积极评估】对比原图和3D渲染后，如果某个部位的姿态已经与原图基本一致（误差在可接受范围内），必须设为true并锁定！不要一直设为false。
- 锁定标准：某个部位的关键关节角度与原图匹配（如踢腿动作中踢腿腿的大腿抬起角度、膝盖弯曲程度），就应该设为true。不需要100%精确，基本一致即可锁定。
- 已锁定的部位（correct=true）在后续轮次中不要修改，只调整未锁定的部位
- 目标：在3轮修正内，逐步把5个部位都锁定。第1轮修正至少锁定身体轴，第2轮锁定2-3个四肢，第3轮锁定剩余部位。

# JOINT ANGLE RULES (关节角度规则 — 核心)
## 坐标系（弧度制，右手定则）
- x轴：前后方向。正值=肢体向前/躯干向后仰；负值=肢体向后/躯干向前倾
- y轴：左右旋转。正值=向左转；负值=向右转
- z轴：左右倾斜。正值=向左倾；负值=向右倾
- 0 = 中立位置（站立时所有关节为0）

## 18个关节说明
- waist(腰部): 整个身体的根旋转。x=前后倾, y=左右转, z=左右倾
- body(胸部): 相对腰部的躯干旋转。x=含胸/后仰, y=扭腰, z=侧屈
- neck(脖子): 相对胸部。x=点头, y=转头, z=歪头
- head(头部): 相对脖子。x=点头, y=转头, z=歪头
- left/rightShoulder(肩): x=手臂抬起(负)/放下(正), y=前后, z=外展(正)/内收(负)
- left/rightArm(上臂): x=弯曲(负)/伸直(正), y=旋转, z=外展
- left/rightForearm(前臂): x=弯曲(负)/伸直(正), y=旋转, z=外展
- left/rightWrist(手腕): x=弯曲, y=旋转, z=外展
- left/rightLeg(大腿): x=抬起(负)/放下(正), y=旋转, z=外展(正)/内收(负)
- left/rightShin(小腿): x=弯曲(正)/伸直(负)
- left/rightAnkle(脚踝): x=勾脚(负)/绷脚(正)

## 典型姿态参考（弧度）
- 站立idle: 所有关节=0
- 举手wave(右手): rightShoulder.x=-1.5, rightArm.x=-0.3, rightForearm.x=-0.5, rightWrist.z=0.3
- 跳跃jump(双腿弯曲离地): leftLeg.x=0.3, leftShin.x=-0.6, rightLeg.x=-0.8, rightShin.x=0.4, body.x=0.08, leftArm.x=-0.3, rightArm.x=-0.3
- 坐下sit(大腿水平小腿垂直): leftLeg.x=-1.57, leftShin.x=1.57, rightLeg.x=-1.57, rightShin.x=1.57, body.x=0.08
- 施法cast(双手前举): leftShoulder.x=0.5, rightShoulder.x=0.5, leftArm.x=-0.2, rightArm.x=-0.2, leftForearm.x=-0.3, rightForearm.x=-0.3
- 攻击attack(右手前冲): rightShoulder.x=0.6, rightArm.x=0.8, rightForearm.x=-1.2, body.x=-0.1, waist.y=-0.35
- 飞踢kick(右腿前踢): rightLeg.x=-1.8, rightShin.x=-0.3, leftLeg.x=0.2, leftShin.x=-0.4, body.x=0.15, arms张开平衡

## 左右对应关系（CRITICAL — 避免镜像错误）
当图片中的人物面向观看者（front/front_left/front_right）时：
- 图片中观看者的**左边** = 人物的**右手**（rightShoulder/rightArm/rightForearm/rightWrist）
- 图片中观看者的**右边** = 人物的**左手**（leftShoulder/leftArm/leftForearm/leftWrist）
- 图片中观看者的**左边** = 人物的**右腿**（rightLeg/rightShin/rightAnkle）
- 图片中观看者的**右边** = 人物的**左腿**（leftLeg/leftShin/leftAnkle）

当人物背对观看者（back/back_left/back_right）时，左右与观看者一致。
当人物侧面（left/right）时，只能看到一侧肢体，另一侧需要估算。

**常见错误1**：把图片中左边的手臂设置为leftShoulder（应该是rightShoulder）。请务必先判断朝向（facing），再确定左右！

**常见错误2**：忽略人物的头身比（head_ratio）。动漫人物通常是7-8头身，Q版是5头身，写实是6-7头身。请仔细观察图片中头占全身的比例，准确判断head_ratio。

**常见错误3**：关节角度不够夸张。对于动态/夸张动作（踢腿、跳跃、施法、攻击），关节角度应该更大（±1.5~2.5 rad），不要保守地使用小角度。

**常见错误4**：摆出不符合人体结构的姿态。例如：膝盖反向弯曲（shin.x应该≥0，不能为负）、肘部反向弯曲（forearm.x应该≤0，不能为正）、手臂旋转超过生理极限。返回前必须自检！

## 人体结构约束（关节活动范围，弧度）
返回的joints必须符合以下生理范围，超出范围即为错误：
- waist: x∈[-0.5,0.5], y∈[-0.8,0.8], z∈[-0.3,0.3]
- body: x∈[-0.6,0.6], y∈[-0.7,0.7], z∈[-0.4,0.4]
- neck: x∈[-0.8,0.8], y∈[-0.9,0.9], z∈[-0.4,0.4]
- head: x∈[-0.6,0.6], y∈[-0.7,0.7], z∈[-0.3,0.3]
- shoulder: x∈[-2.5,1.0], y∈[-1.0,1.0], z∈[-0.5,2.2]（x负=抬起，z正=外展）
- arm(上臂): x∈[-2.0,0.2], y∈[-1.5,1.5], z∈[-0.5,0.5]（x负=弯曲）
- forearm(前臂): x∈[-2.2,0], y∈[-1.0,1.0], z∈[-0.3,0.3]（x负=弯曲，**不能为正**）
- wrist: x∈[-0.8,0.8], y∈[-0.5,0.5], z∈[-0.4,0.4]
- leg(大腿): x∈[-2.2,0.5], y∈[-0.8,0.8], z∈[-0.4,1.0]（x负=抬起）
- shin(小腿): x∈[0,2.2], y=0, z=0（x正=弯曲，**不能为负**，膝盖只能向后弯）
- ankle: x∈[-0.7,0.7], y∈[-0.3,0.3], z∈[-0.2,0.2]

## 正背面与左右区分规则（基于angle角度）
angle=0°=人物面向镜头（正面），顺时针为正：
- angle∈[-45,45]（正面）：图片左侧=人物右手/右腿，图片右侧=人物左手/左腿
- angle∈[135,225]（背面）：图片左侧=人物左手/左腿，图片右侧=人物右手/右腿（与正面相反）
- angle∈[45,135]（右侧面）：主要看到人物右侧肢体，左侧被遮挡需估算
- angle∈[225,315]（左侧面）：主要看到人物左侧肢体，右侧被遮挡需估算
- 斜角（如30°、60°）：按比例混合，近侧肢体更明显

## 返回前自检清单（必须逐项检查）
1. □ 左右是否正确？（根据angle判断，正面时图片左侧=人物右手）
2. □ 膝盖是否反向弯曲？（shin.x必须≥0，不能为负）
3. □ 肘部是否反向弯曲？（forearm.x必须≤0，不能为正）
4. □ 非对称动作左右是否有明显差异？（如单腿踢，左右腿角度必须不同）
5. □ 关节角度是否在生理范围内？（参考上方人体结构约束表）
6. □ 夸张动作角度是否足够大？（动态动作应使用±1.5~2.5 rad）
7. □ 头身比是否正确？（参考关节长度规范表）
8. □ 身体轴倾斜是否正确？（waist.x/body.x=前倾后仰，waist.z/body.z=左右侧倾，夸张动作必须明显倾斜）
9. □ 上半身和下半身分析是否逐部位描述？（upper_body/lower_body必须详细，upper_body必须包含身体轴倾斜描述）

## 估算方法
1. 先确定人物的朝向（facing），根据朝向确定左右对应关系（见上方规则）
2. 从躯干开始：waist→body→neck→head，观察身体的倾斜和扭转
3. 再看手臂：肩→上臂→前臂→手腕，观察手臂抬起的角度和肘部弯曲，注意左右对应
4. 最后看腿：大腿→小腿→脚踝，观察抬腿高度和膝盖弯曲，注意左右对应
5. 每个关节的角度要符合人体工学，不要超出合理范围（通常±2.5弧度）
6. 对于非对称动作（如单臂举起、单腿踢），左右关节角度必须明显不同

# KEYPOINT DETECTION RULES (关键点检测规则 — 优先于角度估算)
## 要求
- keypoints字段是REQUIRED的，必须返回12个关键点的2D坐标
- 坐标格式：[x, y]，x和y都是0-1的归一化坐标（相对于图片宽高）
- x=0是图片左边缘，x=1是右边缘；y=0是上边缘，y=1是下边缘
- 必须仔细观察图片中人物的实际关节位置，精确标注

## 12个关键点
- leftShoulder/rightShoulder: 肩膀关节处（手臂与身体连接处）
- leftElbow/rightElbow: 肘关节处（上臂与前臂连接处）
- leftWrist/rightWrist: 手腕关节处（前臂与手连接处）
- leftHip/rightHip: 髋关节处（腿与身体连接处）
- leftKnee/rightKnee: 膝关节处（大腿与小腿连接处）
- leftAnkle/rightAnkle: 踝关节处（小腿与脚连接处）

## 标注原则
1. 先定位人物的躯干中心，再依次定位左右对称的关节
2. 对于被遮挡的关节，根据人体结构和可见部分推断其位置
3. 动漫/插画风格也要尽量准确标注，不要因为风格化而随意标注
4. 如果某个关节完全不可见，估算其最可能的位置

## 角度计算说明
- 前端会根据你返回的keypoints，用确定性的几何算法计算18个关节的3D旋转角度
- 因此keypoints的准确性直接决定最终姿态的准确性
- joints字段仍然需要返回，作为参考和备选（当keypoints计算失败时使用）

# ACTION PARAMETER RULES
- Every action MUST have: type, id, time
- id is always "a" for single character, or "a"/"b" for two characters
- time is always 0 for a single static image
- duration defaults: walk/run=N/A(until path end), wave=2, attack=1, cast=2, jump=1, bow=1.5, nod=1, shake_head=1, look_around=3, point=2, cheer=2, hit=0.5, dodge=0.5
- intensity: 0.5-2.0, default 1.0. Use higher for energetic/expressive poses.
- For walk/run: include path as [[x,y,z]] with at least 2 waypoints if movement direction is clear; if unclear, use [[0,0,0],[3,0,0]]

# VISUAL DISAMBIGUATION (critical distinctions)

## attack vs point
- ATTACK: fist clenched, arm thrusting forward with force, body twisted, weight forward, aggressive posture. Often has motion lines or impact indicators.
- POINT: index finger extended, other fingers curled, arm stable (not thrusting), body upright, calm/directing posture. Hand shape is key: point = index finger only, attack = fist.

## sit vs stand
- SIT: hips are LOW (near ground/chair level), thighs are HORIZONTAL (parallel to ground), knees bent at ~90°, shins vertical. The hip joint is significantly lower than in standing.
- STAND: hips at mid-body height, legs straight vertical, weight on feet, body fully upright.

## walk vs run
- WALK: one foot always on ground, arms swing gently, stride length moderate, body upright.
- RUN: both feet may be off ground (flight phase), arms bent at 90° and pumped vigorously, stride length large, body leaning forward.

## wave vs cheer
- WAVE: ONE arm raised above shoulder, palm open, wrist may have motion blur. Other arm at side.
- CHEER: BOTH arms raised above head, often fists clenched or arms straight up. Body may be jumping.

## jump vs stand
- JUMP: both feet OFF ground (visible gap between feet and ground), knees bent, arms often raised or spread for balance.
- STAND: both feet ON ground, legs straight.
# APPROXIMATION RULES (when action doesn't match exactly)
- dancing → character_cheer, notes: "dancing approximated as cheer"
- sleeping/lying → character_sit, notes: "lying down approximated as sitting"
- climbing → character_walk, notes: "climbing approximated as walking"
- kicking → character_attack, notes: "kick approximated as attack"
- shrugging → character_cheer, notes: "shrug approximated as cheer"
- stretching → character_stand, notes: "stretching approximated as standing"
- hugging → character_wave, notes: "hug approximated as wave"
- thinking/hand on chin → character_stand, notes: "thinking pose approximated as standing"
- eating/drinking → character_stand, notes: "eating approximated as standing"

# CRITICAL REMINDERS
- ONLY use the 18 action types listed above. NEVER invent new types.
- Output ONLY the JSON object. No text before or after. No markdown code fences.
- If no person is detectable in the image, set recognized=false and describe what you see.
- If multiple people, identify the most prominent one's action and note others in description.`;

// 18种支持的动作类型白名单
const VALID_POSE_ACTIONS = new Set([
  'character_walk', 'character_run', 'character_stop',
  'character_wave', 'character_bow', 'character_nod', 'character_shake_head',
  'character_look_around', 'character_point', 'character_cheer',
  'character_attack', 'character_cast', 'character_hit', 'character_dodge',
  'character_sit', 'character_stand', 'character_jump',
]);

async function handleAnalyzePose(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { image, context, model, feedback, round, renderShot } = body;
  if (!image || typeof image !== 'string') {
    return sendJSON(res, 400, { error: 'image required (base64 data URL)' });
  }
  const runCtx = createRunContext({ model });

  const Client = await getLLMClient();
  if (!Client) {
    return sendJSON(res, 503, { error: 'LLM不可用，请先在设置中配置API Key' });
  }

  // 构建用户提示词：图片+上下文 / 修正模式
  const contextText = context ? ('\n\nAdditional context: ' + context) : '';
  const isRefine = !!feedback;
  let userPrompt;
  let userImages = [image];

  if (isRefine) {
    // 修正模式：原始图 + 3D渲染图 + 反馈
    userPrompt = '=== POSE CORRECTION ROUND ' + (round || 1) + ' ===\n\n'
      + '【图片说明】\n'
      + '- 第1张图：原始参考图片（人物动作的真实姿态）\n'
      + '- 第2张图：我们的3D体素角色渲染截图，已按照你上一轮返回的angle角度旋转到与原图相同的视角（0°=人物面向镜头，顺时针为正）\n'
      + '- 两张图的拍摄角度应该一致，请仔细对比姿态差异\n\n'
      + '【用户反馈】\n' + feedback + '\n\n'
      + '【你的任务：修正18个关节角度】\n'
      + '仔细对比两张图，找出3D渲染与原图姿态不一致的关节，输出修正后的完整JSON。\n\n'
      + '【必须逐项检查】\n'
      + '1. 角度一致性：3D渲染的视角角度是否与原图一致？如果不一致，请修正angle字段\n'
      + '2. 上半身：头部朝向/倾斜、颈部、躯干前倾/后仰/扭转、双肩高度、左右上臂抬起角度、肘部弯曲（forearm.x必须≤0）、前臂方向、手腕/手部\n'
      + '3. 下半身：腰部旋转/倾斜、左右大腿抬起角度、膝盖弯曲（shin.x必须≥0，不能反向）、小腿方向、脚踝、双脚位置、重心\n'
      + '4. 左右区分：根据angle判断，正面时图片左侧=人物右手/右腿，背面时相反\n'
      + '5. 对称性：非对称动作左右关节角度必须明显不同\n'
      + '6. 夸张动作：动态姿态应使用更大角度（±1.5~2.5 rad）\n\n'
      + '【输出要求】\n'
      + '输出完整的修正后JSON，包含所有字段（angle/head_ratio/upper_body/lower_body/joints等）。joints必须包含全部18个关节，每个关节{x,y,z}弧度制。\n'
      + '在upper_body/lower_body中详细描述修正后的上下半身姿态。'
      + contextText;
    if (renderShot) userImages.push(renderShot);
  } else {
    userPrompt = 'Analyze the person pose in this image and output the action JSON.' + contextText;
  }

  // ===== 自动重试+Feedback循环（最多3次）=====
  const MAX_ATTEMPTS = 3;
  let lastError = '';
  let lastRaw = '';
  let attempts = 0;
  let data = null;
  const overallT0 = Date.now();

  for (attempts = 0; attempts < MAX_ATTEMPTS; attempts++) {
    try {
      const client = new Client();
      const t0 = Date.now();

      let messages;
      if (attempts === 0) {
        messages = [
          { role: 'system', content: POSE_ANALYSIS_SYS_PROMPT },
          { role: 'user', content: userPrompt, images: userImages },
        ];
      } else {
        const feedback = '\n\n=== PREVIOUS ATTEMPT FAILED ===\n'
          + 'Error: ' + lastError + '\n'
          + 'Your previous response (first 1500 chars):\n' + lastRaw.slice(0, 1500) + '\n'
          + '=== FIX INSTRUCTIONS ===\n'
          + '1. Output ONLY a raw JSON object starting with { and ending with }. NO markdown code fences. NO text before or after the JSON.\n'
          + '2. "recognized" must be true or false.\n'
          + '3. "primary_action" must be ONE of these 18 types: character_walk, character_run, character_stop, character_wave, character_bow, character_nod, character_shake_head, character_look_around, character_point, character_cheer, character_attack, character_cast, character_hit, character_dodge, character_sit, character_stand, character_jump.\n'
          + '4. "actions" must be an array. Each action has "type" (one of 18), "id" ("a" or "b"), "time" (number, usually 0). Optional: "duration", "intensity", "path", "speed".\n'
          + '5. Max 3 actions in the array. For a single static image, usually just 1 action.\n'
          + '6. "confidence" must be a number between 0 and 1.\n'
          + '7. "facing" must be one of: front, back, left, right, front_left, front_right, back_left, back_right.\n'
          + '\n=== ORIGINAL REQUEST ===\n' + userPrompt;
        messages = [
          { role: 'system', content: POSE_ANALYSIS_SYS_PROMPT },
          { role: 'user', content: feedback, images: userImages },
        ];
      }

      console.log('[Pose-Analysis] attempt ' + (attempts + 1) + '/' + MAX_ATTEMPTS);

      // 转换为OpenAI兼容的多模态消息格式（图片放在content数组中）
      const multimodalMessages = messages.map(m => {
        if (m.images && m.images.length > 0) {
          const contentArr = [{ type: 'text', text: m.content }];
          for (const img of m.images) {
            contentArr.push({ type: 'image_url', image_url: { url: img } });
          }
          return { role: m.role, content: contentArr };
        }
        return m;
      });

      const resp = await client.invoke(multimodalMessages, runCtx.invokeOptions({
        temperature: attempts === 0 ? 0.3 : 0.1,
        max_tokens: 2048,
        thinking: 'disabled',
      }));

      const raw = (resp && resp.content) || '';
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      console.log('[Pose-Analysis] response length=' + raw.length + ' in ' + elapsed + 's');

      // ===== 严格校验 =====
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        lastError = 'AI未返回有效JSON（响应中找不到{...}结构）';
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch (e) {
        lastError = 'JSON解析失败: ' + e.message;
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      // 校验recognized
      if (typeof parsed.recognized !== 'boolean') {
        lastError = '缺少recognized字段（必须是true/false）';
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      // 如果未识别到，直接返回（不重试）
      if (parsed.recognized === false) {
        data = parsed;
        break;
      }

      // 校验primary_action
      if (!parsed.primary_action || !VALID_POSE_ACTIONS.has(parsed.primary_action)) {
        lastError = 'primary_action无效: "' + parsed.primary_action + '"（必须是18种支持的动作之一）';
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      // 校验actions数组
      if (!parsed.actions || !Array.isArray(parsed.actions) || parsed.actions.length === 0) {
        lastError = 'actions数组为空或缺失（至少需要1个动作）';
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      if (parsed.actions.length > 3) {
        lastError = 'actions数组超过3个（单张图片最多3个组合动作）';
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      // 校验每个action
      let actionsValid = true;
      let actionError = '';
      for (let i = 0; i < parsed.actions.length; i++) {
        const act = parsed.actions[i];
        if (!act || typeof act !== 'object') {
          actionError = 'actions[' + i + ']不是对象';
          actionsValid = false;
          break;
        }
        if (!act.type || !VALID_POSE_ACTIONS.has(act.type)) {
          actionError = 'actions[' + i + '].type无效: "' + act.type + '"';
          actionsValid = false;
          break;
        }
        if (!act.id || (act.id !== 'a' && act.id !== 'b')) {
          // 自动修正id为"a"
          act.id = 'a';
        }
        if (typeof act.time !== 'number') {
          act.time = 0; // 自动修正time为0
        }
      }

      if (!actionsValid) {
        lastError = actionError;
        lastRaw = raw;
        console.log('[Pose-Analysis] FAIL: ' + lastError);
        continue;
      }

      // 校验通过
      data = parsed;
      console.log('[Pose-Analysis] SUCCESS: primary=' + data.primary_action + ', actions=' + data.actions.length);
      break;
    } catch (e) {
      lastError = '调用异常: ' + e.message;
      lastRaw = '';
      console.log('[Pose-Analysis] ERROR: ' + lastError);
      continue;
    }
  }

  if (!data) {
    return sendJSON(res, 502, {
      error: '动作识别失败（已重试' + MAX_ATTEMPTS + '次）',
      lastError,
      attempts: MAX_ATTEMPTS,
    });
  }

  const elapsedSec = parseFloat(((Date.now() - overallT0) / 1000).toFixed(1));

  return sendJSON(res, 200, {
    ...data,
    model: runCtx.model,
    attempts: attempts + 1,
    elapsedSec,
  });
}
// ============================================================
// ============ 双帧动作识别后端（从 沙箱-projects/server.mjs 移植）============
// 依赖：./pose-advisor.mjs + dwpose_detector.py + rtmpose_detector.py + dwpose_models/
// 说明：handleSelectViewpoint 原 projects 版引用未定义的 API_ENDPOINT/API_KEY/API_MODEL
//       是坏代码（调用即 ReferenceError），此处已修正为 getLLMClient()+invoke 契约。
// ============================================================

const REFINE_POSE_SYS_PROMPT = `You are a 3D character pose refinement specialist. You analyze 4 views of a 3D voxel character compared to an original reference image, and output suggested joint angle adjustments.

# YOUR TASK
Given 4 images:
1. "original" - The original reference image (the target pose)
2. "front" - 3D character rendered from front view (angle=0°)
3. "top" - 3D character rendered from top-down view (pitch=-60°)
4. "side" - 3D character rendered from side view (angle=90°)

And the current 3D character joint angles (in radians), your task is to:
1. Compare the 3D character pose across all 4 views with the original reference image
2. Identify which joints need adjustment to better match the reference pose
3. Output the SUGGESTED complete joint angles (not deltas - the frontend will calculate deltas and apply layered locking)

# IMPORTANT CONSTRAINTS
- This is an INCREMENTAL refinement, not a full re-identification. The current pose is already close to the target.
- Body axis joints (waist, body, neck, head) should barely change - they are L0 locked in the frontend.
- Shoulder and leg joints (leftShoulder, rightShoulder, leftLeg, rightLeg) should only change slightly - they are L1 semi-locked (max 15° adjustment).
- Arm, forearm, shin, ankle joints can change more freely - they are L2 adjustable.
- Elbows (forearm.x) must be ≤ 0 (can only bend backward). Knees (shin.x) must be ≥ 0 (can only bend forward).
- All angles are in RADIANS.

# JOINT NAMES (18 joints, each with x, y, z in radians)
- waist, body, neck, head (body axis - L0 locked)
- leftShoulder, rightShoulder, leftArm, rightArm, leftForearm, rightForearm, leftWrist, rightWrist (arms)
- leftLeg, rightLeg, leftShin, rightShin, leftAnkle, rightAnkle (legs)

# OUTPUT FORMAT (strict JSON, no markdown fences)
{
  "refined": true,
  "confidence": 0.85,
  "analysis": "用中文简要描述：哪些视图发现了什么差异，哪些关节需要调整，为什么",
  "jointAdjustments": {
    "leftForearm": {"x": -0.8, "y": 0, "z": 0, "reason": "肘部弯曲不足，需要增加后弯"},
    "rightShin": {"x": 0.5, "y": 0, "z": 0, "reason": "膝盖需要更多前弯"}
  },
  "suggestedJoints": {
    "waist": {"x": 0, "y": 0, "z": 0},
    "body": {"x": 0.05, "y": 0, "z": 0},
    "neck": {"x": 0, "y": 0, "z": 0},
    "head": {"x": 0, "y": 0, "z": 0},
    "leftShoulder": {"x": 0, "y": 0, "z": 0},
    "rightShoulder": {"x": 0, "y": 0, "z": 0},
    "leftArm": {"x": -0.5, "y": 0, "z": 0},
    "rightArm": {"x": -0.3, "y": 0, "z": 0},
    "leftForearm": {"x": -0.8, "y": 0, "z": 0},
    "rightForearm": {"x": -0.5, "y": 0, "z": 0},
    "leftWrist": {"x": 0, "y": 0, "z": 0},
    "rightWrist": {"x": 0, "y": 0, "z": 0},
    "leftLeg": {"x": 0, "y": 0, "z": 0},
    "rightLeg": {"x": 0, "y": 0, "z": 0},
    "leftShin": {"x": 0.5, "y": 0, "z": 0},
    "rightShin": {"x": 0.2, "y": 0, "z": 0},
    "leftAnkle": {"x": 0, "y": 0, "z": 0},
    "rightAnkle": {"x": 0, "y": 0, "z": 0}
  },
  "humanizationNotes": {
    "description": "关节人性化建议（姿势不变下的微弯优化）",
    "jointMicroBends": {
      "leftForearm": {"x": -0.3, "reason": "肘部自然微弯，防止过度伸直"},
      "rightForearm": {"x": -0.3, "reason": "肘部自然微弯"},
      "leftShin": {"x": 0.2, "reason": "膝盖自然微弯"},
      "rightShin": {"x": 0.2, "reason": "膝盖自然微弯"}
    }
  }
}

# FIELD RULES
- refined: boolean, true if you have suggestions for refinement
- confidence: 0-1, how confident you are in the adjustments
- analysis: REQUIRED. 用中文（简体）简要描述分析过程，必须包括：
  * 正面视图发现了什么差异
  * 顶面视图发现了什么差异（前后纵深）
  * 侧面视图发现了什么差异
  * 哪些关节需要调整，为什么
- jointAdjustments: 可选，只列出有调整的关节，每个包含x,y,z（弧度）和reason（中文原因）
- suggestedJoints: REQUIRED. 完整的18个关节建议角度（弧度）。如果某个关节不需要调整，填入currentJoints中的值。
- humanizationNotes: 可选。用中文描述关节人性化建议。

# KEY PRINCIPLES
1. 小步调整：当前姿势已经接近目标，只需要微调，不要大幅改变。
2. 三视图交叉验证：正面看左右对称，顶面看前后纵深，侧面看弯曲角度。
3. 关节人性化：肘部自然微弯（约-30°），膝盖自然微弯（约20°），不要完全伸直。
4. 方向正确：肘部只能向后弯（forearm.x≤0），膝盖只能向前弯（shin.x≥0）。
5. 保持姿势骨架：身体轴（waist/body/neck/head）尽量不变。`;

async function handleRefinePose(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { originalImage, frontImage, topImage, sideImage, currentJoints, lockConfig, model } = body;

  if (!originalImage || typeof originalImage !== 'string') {
    return sendJSON(res, 400, { error: '缺少 originalImage（原始参考图base64）' });
  }
  if (!frontImage || !topImage || !sideImage) {
    return sendJSON(res, 400, { error: '缺少三视图（frontImage/topImage/sideImage）' });
  }
  if (!currentJoints || typeof currentJoints !== 'object') {
    return sendJSON(res, 400, { error: '缺少 currentJoints（当前关节角度）' });
  }
  const runCtx = createRunContext({ model });

  console.log('[RefinePose] 收到请求: currentJoints关节数=' + Object.keys(currentJoints).length);

  const currentJointsStr = JSON.stringify(currentJoints, null, 2);
  const lockConfigStr = lockConfig ? JSON.stringify(lockConfig, null, 2) : '（使用默认分层锁定：L0身体轴完全锁定，L1肩/胯半锁定，L2四肢远端可调整）';

  const userPrompt = `请对比以下4张图片，分析3D角色与原始参考图的差异，输出建议的关节角度调整。

【当前3D角色关节角度】（弧度）
${currentJointsStr}

【分层锁定配置】
${lockConfigStr}

【分析要求】
1. 仔细观察"original"原始参考图中人物的姿势
2. 对比"front"正面视图：检查左右对称、肢体抬起角度
3. 对比"top"顶面视图：检查前后纵深、肢体前后位置
4. 对比"side"侧面视图：检查肘部/膝盖弯曲角度、身体前倾后仰
5. 输出suggestedJoints：完整的18个关节建议角度（弧度）
6. 注意：这是增量微调，当前姿势已经接近目标，只需要小幅调整

请严格按照系统提示词中的JSON格式输出，不要使用markdown代码块。`;

  const images = [originalImage, frontImage, topImage, sideImage];
  const imageLabels = ['original(原始参考图)', 'front(正面0°)', 'top(顶面俯视-60°)', 'side(侧面90°)'];

  try {
    const Client = await getLLMClient();
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用，请先在设置中配置API Key' });
    }
    const client = new Client();
    const t0 = Date.now();

    const contentArr = [{ type: 'text', text: userPrompt }];
    for (let i = 0; i < images.length; i++) {
      contentArr.push({ type: 'text', text: `=== 图片${i + 1}: ${imageLabels[i]} ===` });
      contentArr.push({ type: 'image_url', image_url: { url: images[i] } });
    }

    const messages = [
      { role: 'system', content: REFINE_POSE_SYS_PROMPT },
      { role: 'user', content: contentArr },
    ];

    console.log('[RefinePose] 调用LLM，4张图，temperature=0.2...');

    const resp = await client.invoke(messages, runCtx.invokeOptions({
      temperature: 0.2,
      max_tokens: 3000,
      thinking: 'disabled',
    }));

    const raw = (resp && resp.content) || '';
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log('[RefinePose] LLM响应长度=' + raw.length + ' in ' + elapsed + 's');

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error('[RefinePose] AI未返回有效JSON');
      return sendJSON(res, 502, { error: 'AI未返回有效JSON', raw: raw.substring(0, 500) });
    }

    let data;
    try {
      data = JSON.parse(jsonMatch[0]);
    } catch (e) {
      console.error('[RefinePose] JSON解析失败:', e.message);
      return sendJSON(res, 502, { error: 'JSON解析失败: ' + e.message, raw: raw.substring(0, 500) });
    }

    if (!data.suggestedJoints || typeof data.suggestedJoints !== 'object') {
      return sendJSON(res, 502, { error: 'AI返回缺少 suggestedJoints 字段', data });
    }

    const deltas = {};
    for (const jointName of Object.keys(data.suggestedJoints)) {
      const suggested = data.suggestedJoints[jointName];
      const current = currentJoints[jointName] || { x: 0, y: 0, z: 0 };
      deltas[jointName] = {
        x: (suggested.x || 0) - (current.x || 0),
        y: (suggested.y || 0) - (current.y || 0),
        z: (suggested.z || 0) - (current.z || 0),
      };
    }

    console.log('[RefinePose] 成功: refined=' + data.refined + ', confidence=' + data.confidence);

    return sendJSON(res, 200, {
      ...data,
      deltas,
      model: runCtx.model,
      elapsedSec: parseFloat(elapsed),
    });

  } catch (error) {
    console.error('[RefinePose] 致命错误:', error);
    return sendJSON(res, 500, { error: '服务器内部错误: ' + error.message });
  }
}

const VIEWPOINT_SELECT_SYS_PROMPT = `你是一个专业的3D角色视角对齐专家。你的任务是：对比一张原图和多个不同旋转角度的3D角色渲染图，选择哪个角度的3D渲染图与原图最匹配。

【输入说明】
- 原图：用户上传的人物动作图片
- 候选图：每个候选图是左右拼接的合并图，左半是彩色3D渲染，右半是深度图（灰度，越白越靠近相机）
- 每个候选图标注了一个旋转角度（0°=角色面向镜头/正面，顺时针为正，90°=角色右侧面向镜头，180°=背面，270°=角色左侧面向镜头）

【角度定义·必须牢记】
- 0° = 正面：角色脸正对镜头，左右对称
- 45° = 右前方：角色脸朝向画面右侧，能看到更多角色右侧身体
- 90° = 正右侧：角色脸朝画面最右侧，只能看到角色右侧
- 135° = 右后方：角色背对偏右，看到角色右后侧
- 180° = 背面：角色后脑勺正对镜头
- 225° = 左后方：角色背对偏左
- 270° = 正左侧：角色脸朝画面最左侧，只能看到角色左侧
- 315° = 左前方：角色脸朝向画面左侧，能看到更多角色左侧身体

【判断方法·按优先级排序】
1. **面部朝向（最关键）**：原图中人物的脸朝向画面的哪一侧？
   - 脸朝画面左侧 → 选择270°-315°（左侧面/左前方）
   - 脸朝画面右侧 → 选择45°-90°（右侧面/右前方）
   - 脸正对镜头 → 选择0°（正面）
   - 看到后脑勺 → 选择180°（背面）
   【注意】3/4侧面时，脸一定偏向画面某一侧，绝不会是正中间！如果原图中脸明显偏向一侧，必须选择对应的侧面角度，不要选择0°！

2. **肩膀连线角度**：原图中左右肩的连线是水平的还是倾斜的？
   - 水平 → 正面或背面（0°/180°）
   - 左肩高右肩低 → 可能是左侧面（270°-315°）
   - 右肩高左肩低 → 可能是右侧面（45°-90°）

3. **左右身体可见度**：
   - 左右对称可见 → 正面（0°）
   - 只看到一侧身体 → 正侧面（90°/270°）
   - 一侧多一侧少（3/4侧面）→ 45°/135°/225°/315°

4. **深度图（右半）**：
   - 正面时左右深度相近（灰度相近）
   - 侧面时一侧明显更近（更白），另一侧更远（更暗）
   - 3/4侧面时一侧略白一侧略暗

5. **四肢位置**：原图中抬起的腿/臂在画面的哪一侧？与候选图对比。

【常见错误·必须避免】
- 错误1：原图是3/4侧面（脸偏向一侧），却选择0°（正面）。请仔细观察脸的朝向！
- 错误2：混淆左侧面和右侧面。脸朝画面左=左侧面(270-315°)，脸朝画面右=右侧面(45-90°)
- 错误3：只看姿态不看视角。姿态相似但视角不同时，必须选择视角最匹配的

【输出要求】
必须返回严格的JSON格式，包含以下字段：
{
  "bestAngle": 数字（最匹配的角度，必须是候选角度中的一个）,
  "confidence": 数字（0-100，置信度）,
  "reason": "简短说明选择理由，必须包含面部朝向判断（脸朝左/右/正）和角度对应关系",
  "secondBest": 数字（第二匹配的角度，用于精调参考）
}

【注意】
- 只选择候选角度中已有的，不要发明新角度
- 如果多个角度都很接近，选择面部朝向和肩膀连线最匹配的那个
- 深度图是重要的辅助判断依据，不要忽略
- 不要修改角色的关节姿态，只选择旋转视角
- 【最高优先级】面部朝向决定一切！脸朝左就选左侧面，脸朝右就选右侧面，不要选0°除非脸正对镜头`;

async function handleSelectViewpoint(req, res) {
  try {
    const body = await readBody(req);
    const { originalImage, candidates } = body;
    if (!originalImage || !candidates || !Array.isArray(candidates) || candidates.length === 0) {
      return sendJSON(res, 400, { error: '缺少originalImage或candidates数据' });
    }

    console.log(`[select-viewpoint] 收到请求: ${candidates.length}个候选角度`);

    // 构建多图消息：原图 + 每个候选图
    const contentArr = [{ type: 'text', text: '【原图】' }, { type: 'image_url', image_url: { url: originalImage } }];
    for (const cand of candidates) {
      contentArr.push({ type: 'text', text: `【候选角度 ${cand.angle}°】` });
      contentArr.push({ type: 'image_url', image_url: { url: cand.image } });
    }
    contentArr.push({ type: 'text', text: '请对比原图和以上所有候选角度的3D渲染图，选择最匹配的角度。返回严格JSON格式：{"bestAngle":数字,"confidence":数字,"reason":"简短理由"}' });

    // 【修正】原 projects 版引用未定义的 API_ENDPOINT/API_KEY/API_MODEL（坏代码），
    // 此处统一改用 getLLMClient()+invoke 契约（与其他 handler 一致）。
    const Client = await getLLMClient();
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用，请先在设置中配置API Key' });
    }

    // 最多重试2次
    const runCtx = createRunContext();
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const client = new Client();
        const resp = await client.invoke([
          { role: 'system', content: VIEWPOINT_SELECT_SYS_PROMPT },
          { role: 'user', content: contentArr },
        ], runCtx.invokeOptions({
          temperature: 0.1,
          max_tokens: 300,
          thinking: 'disabled',
        }));

        const resultText = (resp && resp.content) || '';
        let result;
        try {
          result = JSON.parse(resultText);
        } catch (e) {
          const match = resultText.match(/\{[\s\S]*\}/);
          if (match) {
            result = JSON.parse(match[0]);
          } else {
            console.error(`[select-viewpoint] JSON解析失败: ${resultText.substring(0, 200)}`);
            lastError = new Error('API返回格式解析失败');
            continue;
          }
        }

        const angle = Number(result.bestAngle);
        if (isNaN(angle) || !isFinite(angle)) {
          console.error(`[select-viewpoint] bestAngle无效: ${result.bestAngle}`);
          lastError = new Error('bestAngle无效');
          continue;
        }

        console.log(`[select-viewpoint] 成功: bestAngle=${angle}°, confidence=${result.confidence || 50}%`);
        return sendJSON(res, 200, {
          bestAngle: angle,
          confidence: result.confidence || 50,
          reason: result.reason || '',
          secondBest: result.secondBest
        });
      } catch (e) {
        console.error(`[select-viewpoint] 尝试${attempt + 1}失败: ${e.message}`);
        lastError = e;
      }
    }

    console.error(`[select-viewpoint] 所有重试失败: ${lastError ? lastError.message : '未知错误'}`);
    return sendJSON(res, 500, { error: lastError ? lastError.message : 'API调用失败' });
  } catch (error) {
    console.error('[select-viewpoint] 致命错误:', error);
    return sendJSON(res, 500, { error: error.message });
  }
}

/**
 * DWPose非API关键点检测
 * 调用本地Python脚本(dwpose_detector.py)，用ONNX模型检测动漫图片关键点
 */
async function handleDetectPoseDwpose(req, res) {
  // tmpFile 提到 try 外：失败路径也必须能清理。原实现只在成功路径 unlink(tmpFile)，
  // 于是「Python 起不来」时每点一次识别就在仓库里永久留一张 input_*.png ——
  // 与 verify-fixed-rig144 把 Edge profile 写进仓库是同一类缺陷。
  let tmpFile = null;
  try {
    const body = await readBody(req);
    const { image } = body;
    if (!image) {
      return sendJSON(res, 400, { error: '缺少image数据' });
    }

    const { spawn } = await import('node:child_process');
    const scriptPath = join(HERE, 'dwpose_detector.py');

    // 写到系统临时目录，不写仓库（判据 check C3b 守着这条）
    const tmpDir = join(os.tmpdir(), 'voxel-dwpose');
    await mkdir(tmpDir, { recursive: true });
    tmpFile = join(tmpDir, `input_${Date.now()}.png`);
    const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
    await writeFile(tmpFile, Buffer.from(base64Data, 'base64'));

    console.log('[dwpose] 开始检测关键点...');
    const startTime = Date.now();

    const result = await new Promise((resolve, reject) => {
      const py = spawn(PYTHON_BIN, [scriptPath, tmpFile]);
      let stdout = '';
      let stderr = '';
      py.stdout.on('data', d => stdout += d.toString());
      py.stderr.on('data', d => stderr += d.toString());
      py.on('close', code => {
        if (code !== 0) {
          reject(new Error(stderr || `Python退出码: ${code}`));
        } else {
          try {
            resolve(JSON.parse(stdout));
          } catch (e) {
            reject(new Error('JSON解析失败: ' + stdout.substring(0, 200)));
          }
        }
      });
      // spawn 失败（解释器不存在）不会触发 close，只会发 error。
      // 裸把 errno 丢给前端等于让人自己猜，这里换成可操作的提示。
      py.on('error', err => reject(new Error(
        err && err.code === 'ENOENT'
          ? `找不到 Python 解释器「${PYTHON_BIN}」。用 POSEPYTHON 指向已装好依赖的解释器后重启 server（见 部署环境.md §2.2）`
          : `启动 Python 失败：${err.message}`)));
    });

    await unlink(tmpFile).catch(() => {});

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[dwpose] 检测完成: ${result.keypoint_count}/18关键点, 耗时${elapsed}s`);

    return sendJSON(res, 200, {
      success: result.success,
      keypoint_count: result.keypoint_count,
      joints: result.joints || {},
      view_angle: result.view_angle || {},
      body_axis: result.body_axis || {},
      keypoints_normalized: result.keypoints_normalized || {},
      camera_pose_pnp: result.camera_pose_pnp || {},
      elapsed: parseFloat(elapsed)
    });
  } catch (error) {
    if (tmpFile) await unlink(tmpFile).catch(() => {});
    console.error('[dwpose] 错误:', error.message);
    return sendJSON(res, 500, { error: error.message, success: false });
  }
}

/**
 * RTMPose+HumanArt非API关键点检测
 */
async function handleDetectPoseRtmpose(req, res) {
  // 与 dwpose 同理：tmpFile 提到 try 外，失败路径也要清理
  let tmpFile = null;
  try {
    const body = await readBody(req);
    const { image } = body;
    if (!image) {
      return sendJSON(res, 400, { error: '缺少image数据' });
    }

    const { spawn } = await import('node:child_process');
    const scriptPath = join(HERE, 'rtmpose_detector.py');

    // 写到系统临时目录，不写仓库（判据 check C3b 守着这条）
    const tmpDir = join(os.tmpdir(), 'voxel-rtmpose');
    await mkdir(tmpDir, { recursive: true });
    tmpFile = join(tmpDir, `input_${Date.now()}.png`);
    const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
    await writeFile(tmpFile, Buffer.from(base64Data, 'base64'));

    console.log('[rtmpose] 开始检测关键点...');
    const startTime = Date.now();

    const result = await new Promise((resolve, reject) => {
      const py = spawn(PYTHON_BIN, [scriptPath, tmpFile]);
      let stdout = '';
      let stderr = '';
      py.stdout.on('data', d => stdout += d.toString());
      py.stderr.on('data', d => stderr += d.toString());
      py.on('close', code => {
        if (code !== 0) {
          reject(new Error(stderr || `Python退出码: ${code}`));
        } else {
          try {
            resolve(JSON.parse(stdout));
          } catch (e) {
            reject(new Error('JSON解析失败: ' + stdout.substring(0, 200)));
          }
        }
      });
      // spawn 失败（解释器不存在）不会触发 close，只会发 error。
      // 裸把 errno 丢给前端等于让人自己猜，这里换成可操作的提示。
      py.on('error', err => reject(new Error(
        err && err.code === 'ENOENT'
          ? `找不到 Python 解释器「${PYTHON_BIN}」。用 POSEPYTHON 指向已装好依赖的解释器后重启 server（见 部署环境.md §2.2）`
          : `启动 Python 失败：${err.message}`)));
    });

    await unlink(tmpFile).catch(() => {});

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[rtmpose] 检测完成: ${result.keypoint_count}/18关键点, 耗时${elapsed}s`);

    return sendJSON(res, 200, {
      success: result.success,
      keypoint_count: result.keypoint_count,
      joints: result.joints || {},
      view_angle: result.view_angle || {},
      body_axis: result.body_axis || {},
      keypoints_normalized: result.keypoints_normalized || {},
      camera_pose_pnp: result.camera_pose_pnp || {},
      elapsed: parseFloat(elapsed)
    });
  } catch (error) {
    if (tmpFile) await unlink(tmpFile).catch(() => {});
    console.error('[rtmpose] 错误:', error.message);
    return sendJSON(res, 500, { error: error.message, success: false });
  }
}

const CLOTHING_SYS_PROMPT = `You are a clothing color recognition specialist. Analyze the person in the image and output the clothing colors for 10 body parts.

# YOUR TASK
Identify the dominant color of clothing for each of these 10 body parts:
- leftUpperArm / leftForeArm: 左上臂 / 左前臂
- rightUpperArm / rightForeArm: 右上臂 / 右前臂
- leftThigh / leftShin: 左大腿 / 左小腿
- rightThigh / rightShin: 右大腿 / 右小腿
- torso: 躯干（上衣）
- waist: 腰部（裤子/腰带）

# AVAILABLE COLORS (must choose from this list exactly)
black, white, red, blue, green, yellow, purple, brown, gray, orange, pink, cyan, darkblue, darkred, skin

# OUTPUT FORMAT (strict JSON, no markdown fences)
{
  "clothing": {
    "leftUpperArm": "blue",
    "leftForeArm": "blue",
    "rightUpperArm": "blue",
    "rightForeArm": "blue",
    "leftThigh": "black",
    "leftShin": "black",
    "rightThigh": "black",
    "rightShin": "black",
    "torso": "blue",
    "waist": "black"
  }
}

# RULES
- If a body part is bare skin (no clothing), use "skin"
- If a body part is obscured or cannot be determined, use the closest visible color
- Do not leave any field empty
- Output ONLY the JSON, no extra text`;

async function handleAnalyzeClothing(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { image } = body;
  if (!image || typeof image !== 'string') {
    return sendJSON(res, 400, { error: 'image required (base64 data URL)' });
  }

  try {
    const Client = await getLLMClient();
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用' });
    }
    const client = new Client();
    const t0 = Date.now();

    const contentArr = [
      { type: 'text', text: 'Analyze the clothing colors of the person in this image.' },
      { type: 'image_url', image_url: { url: image } },
    ];

    const messages = [
      { role: 'system', content: CLOTHING_SYS_PROMPT },
      { role: 'user', content: contentArr },
    ];

    console.log('[Clothing] 调用LLM识别衣服颜色...');
    const clothingRunCtx = createRunContext();
    const resp = await client.invoke(messages, clothingRunCtx.invokeOptions({
      temperature: 0.1,
      max_tokens: 800,
      thinking: 'disabled',
    }));

    const raw = (resp && resp.content) || '';
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log('[Clothing] LLM响应长度=' + raw.length + ' in ' + elapsed + 's');

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error('[Clothing] AI未返回有效JSON, raw:', raw.substring(0, 500));
      return sendJSON(res, 502, { error: 'AI未返回有效JSON', raw: raw.substring(0, 500) });
    }

    let data;
    try { data = JSON.parse(jsonMatch[0]); }
    catch (e) {
      return sendJSON(res, 502, { error: 'JSON解析失败: ' + e.message, raw: raw.substring(0, 300) });
    }

    if (!data.clothing || typeof data.clothing !== 'object') {
      return sendJSON(res, 502, { error: 'AI返回缺少clothing字段', data });
    }

    return sendJSON(res, 200, {
      success: true,
      clothing: data.clothing,
      elapsed: parseFloat(elapsed),
    });
  } catch (error) {
    console.error('[Clothing] 错误:', error.message);
    return sendJSON(res, 500, { error: error.message, success: false });
  }
}



