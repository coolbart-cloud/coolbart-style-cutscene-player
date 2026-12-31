/**
 * registry.js — 转换节点算法注册表（第210轮）
 * ============================================================
 * 核心职责：把「6 个转换按钮」对应的 6 条算法路径，按「模式标记」路由到
 * 非 API（local）或 API 两套算法文件。
 *
 * 6 条路径（key = `${from}_to_${to}`）：
 *   story_to_storyboard   故事→分镜
 *   story_to_macro        故事→宏（跳过分镜）
 *   storyboard_to_story   分镜→故事
 *   storyboard_to_macro   分镜→宏
 *   macro_to_storyboard   宏→分镜
 *   macro_to_story        宏→故事
 *
 * 模式标记：mode = 'local' | 'api'
 *   - 'local'：非 API 本地确定性算法（服务 12 预设触发 + 默认态）
 *   - 'api'  ：API（LLM）算法 —— 【第13步-A】api 9 件已迁入本目录 api/，registry 恢复
 *              api 路由标记。后端 /api/* 尚未接线（D1/D2）：api 函数在调用时 fetch 后端，
 *              不可达则在各 api 文件内诚实降级复用 local 同一份算法（degraded:true），
 *              不伪造后端返回；模块静态层不引用后端，浏览器可安全解析。
 *
 * 设计原则（参考 LiteLLM 适配器 + 策略模式）：
 *   - 统一接口 convert(key, input) → { output, reasoning, ok, errors }
 *   - 每套算法 = 独立文件，通过 registry 动态导入
 *   - 模式切换只改一个标记，不改业务调用方
 *
 * 【迁移对账】CONVERTER_KEYS / convert 契约 / 空产物闸门 / 归一化字段逐字保留；
 * api 静态导入由本批恢复（api/*.js 顶层仅 fetch + 调用期动态导入 local，无静态后端依赖）。
 */

import * as localConverters from './local/index.js?v=202612292140';
import * as apiConverters from './api/index.js?v=202612292140';
import { LOCAL_EN_CONVERTERS } from './local-en/index.js';

/** 6 条路径的完整集合（from_to 顺序） */
export const CONVERTER_KEYS = [
  'story_to_storyboard',
  'story_to_macro',
  'storyboard_to_story',
  'storyboard_to_macro',
  'macro_to_storyboard',
  'macro_to_story',
  // S3（17 §4.5）：逆向回推链的剧本项两键。storyboard_to_script 是第 7 条键（§4.5 明文），
  // macro_to_script 是整链包装（供 3→1）。旧键并存不删（17 §8：删键会连带红判据）。
  'storyboard_to_script',
  'macro_to_script',
];

/** 当前模式标记：'local'（默认）| 'api' */
let currentMode = 'local';

/**
 * 设置转换模式标记。
 * @param {'local'|'api'} mode
 */
export function setConvertMode(mode) {
  if (mode !== 'local' && mode !== 'api') {
    throw new Error(`[registry] 非法模式: ${mode}`);
  }
  currentMode = mode;
}

/** 读取当前模式标记 */
export function getConvertMode() {
  return currentMode;
}

/**
 * 根据 key 取对应算法的转换函数。
 * @param {string} key 形如 'story_to_storyboard'
 * @returns {Function} convert(input) → { output, reasoning, ok?, errors? }
 */
function resolveConverter(key) {
  if (!CONVERTER_KEYS.includes(key)) {
    throw new Error(`[registry] 未知转换路径: ${key}`);
  }
  // D1/D2：后端 /api/* 工作流尚未接线。api 函数调用期 fetch 不可达时在其文件内
  // 诚实降级 local（degraded:true）；此处仅按模式取对应聚合表的函数，不再静态抛未接。
  const set = currentMode === 'api' ? apiConverters : localConverters;
  const fn = set[key];
  if (!fn || typeof fn !== 'function') {
    throw new Error(`[registry] 模式 ${currentMode} 下缺少算法: ${key}`);
  }
  return fn;
}

/**
 * 统一转换入口（async）。由 game.js 的 _convertWindow await 调用。
 *
 * ★ 第210轮·异步契约修正：原为同步函数，但 api 路径需要 fetch 后端 LLM，
 *   若 api 文件返回 Promise，同步调用方会读到 undefined 字段，
 *   且 `ok !== false` 会把 undefined 判成 true → **静默写入空产物**。
 *   故统一改为 async：本地算法（同步）与 api 算法（异步）都可被安全 await。
 *
 * @param {string} key 形如 'story_to_storyboard'
 * @param {string} input 源窗口文本
 * @param {object} [opts] 可选透传参数（S3 剧本项两键用：factsText=宏原文）
 * @returns {Promise<{ output: string, reasoning: object, ok: boolean, errors: string[], intermediate: string, degraded: boolean, degradedReason: string }>}
 */
export async function convert(key, input, opts) {
  let fn;
  try {
    fn = resolveConverter(key);
    // 中英文算法分流（默认 zh 完全走原中文路径；勾选 English 时本地非 API 走平行英文算法）
    if (currentMode === 'local' && opts && opts.lang === 'en' && LOCAL_EN_CONVERTERS[key]) {
      fn = LOCAL_EN_CONVERTERS[key];
    }
  } catch (e) {
    // ★ 未知 key / 模式缺算法：返回统一失败结构，不把异常抛给调用方
    //   （game.js 的 _convertWindow 是 try/finally 无 catch，异常会逃逸成未处理拒绝）
    return {
      output: '',
      reasoning: { mode: 'error', degradedReason: e.message },
      ok: false,
      errors: [e.message],
      intermediate: '',
      degraded: false,
      degradedReason: '',
    };
  }
  let result;
  try {
    // await 兼容同步函数与 Promise（本地算法同步返回，api 算法异步 fetch）；opts 透传（S3）
    result = await fn(input, opts);
  } catch (e) {
    // ★ 算法执行抛错：同样转为统一失败结构，杜绝未处理 Promise 拒绝
    return {
      output: '',
      reasoning: { mode: 'error', degradedReason: e.message },
      ok: false,
      errors: [`[registry] 算法 ${key} 执行异常：${e.message}`],
      intermediate: '',
      degraded: false,
      degradedReason: '',
    };
  }
  // ★ 防御：若算法返回的不是预期结构，显式失败而非静默写空产物
  if (!result || typeof result !== 'object' || typeof result.output !== 'string') {
    return {
      output: '',
      reasoning: { mode: 'error', degradedReason: `算法 ${key} 返回结构异常` },
      ok: false,
      errors: [`[registry] 算法 ${key} 返回结构异常（output 非字符串），已阻断写入`],
      intermediate: '',
      degraded: false,
      degradedReason: '',
    };
  }
  // ★★ 第214轮·空产物防御（系统性闸门，堵「静默写空产物」）
  //   根因：local 的 5 个文件不设 ok 字段，`result.ok !== false` 把 undefined 判成 true，
  //   于是「空 output + 无 errors」被当成成功，调用方把目标窗口清空且无任何告警。
  //   纪律：**不允许静默失败**——任何「空 output 且未显式声明 ok:true」的组合一律判失败。
  //   ★ 优先级：若算法**已给出** errors（即它自己已显式失败，只是没设 ok 字段），
  //     以算法的 errors 为准——不要把具体原因覆盖成通用文案（否则调用方看不到格式提示）。
  const trimmedOutput = result.output.trim();
  if (trimmedOutput === '' && result.ok !== true) {
    const ownErrors = Array.isArray(result.errors) ? result.errors.filter(Boolean) : [];
    if (result.cancelled === true) {
      return {
        output: '', ok: false, cancelled: true, degraded: false, degradedReason: '',
        errors: ownErrors.length ? ownErrors : ['转换已取消'],
        reasoning: result.reasoning || { mode: 'cancelled', trace: [] },
        intermediate: '', handoffFacts: null,
      };
    }
    return {
      output: '',
      reasoning: result.reasoning || {},
      ok: false,
      errors: ownErrors.length > 0
        ? ownErrors
        : [`[registry] 算法 ${key} 产出为空且未显式声明成功，已阻断写入（不允许静默空产物）`],
      intermediate: '',
      degraded: result.degraded === true,
      degradedReason: result.degradedReason || '',
      failedStage: result.failedStage ?? null,
      stageError: result.stageError || '',
      repairRounds: result.repairRounds ?? null,
    };
  }
  // 归一化返回结构，确保调用方拿到一致的字段
  return {
    output: result.output || '',
    reasoning: result.reasoning || {},
    ok: result.ok !== false,
    cancelled: result.cancelled === true,
    handoffFacts: result.handoffFacts || null,
    errors: result.errors || [],
    // 中间产物（仅跨级转换 story↔macro 会携带，用于回填窗口2）
    intermediate: result.intermediate || '',
    // 降级标记（LLM 不可用等运行时故障 → 降级 local 时置 true，供推理面板展示）
    degraded: result.degraded === true,
    degradedReason: result.degradedReason || '',
    // WP21-API-2：阶段诊断透传（阶段①/②/交接断言；降级产物仍可带 output 供调用方写入）
    failedStage: result.failedStage ?? null,
    stageError: result.stageError || '',
    repairRounds: result.repairRounds ?? null,
    apiOk: typeof result.apiOk === 'boolean' ? result.apiOk : undefined,
    handoffFactsSummary: result.handoffFactsSummary || null,
    handoffFactSummary: result.handoffFactSummary || '',
    combatFacts: result.combatFacts || null,
    combatRelations: Array.isArray(result.combatRelations) ? result.combatRelations : [],
    combatWarnings: Array.isArray(result.combatWarnings) ? result.combatWarnings : [],
    combatDiagnostics: result.combatDiagnostics || null,
  };
}

/** 供 UI 判断当前是否 API 模式（按钮文案切换用） */
export function isApiMode() {
  return currentMode === 'api';
}
