import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/08-分镜转宏-API.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * api/storyboard_to_macro.js — 分镜→宏（API 算法，第210轮落地 / 第218轮统一）
 * ★核心路径
 * ============================================================
 * 工作流（与后端 /api/storyboard-to-macro 一致，与 macro-ir-pipeline 同源）：
 *   inject_manual（读 docs/cli-contract.json + docs/fewshot.jsonl 注入 prompt）
 *   → extract_fields（LLM：产字段级 JSON IR，不直接写宏）
 *   → constrain_enums + build_ir（确定性：归一化硬过滤 + conformance）
 *   → serialize_macro（确定性：IR → 宏 DSL）
 *   → lint（lintMacro 硬门禁：注册表 63 动作/8镜头/20rig/path≥2）→ repair_loop
 *
 * 本文件是**薄包装**：算法全部在后端（LLM key 只存在于后端，浏览器不能自己调 LLM）。
 *
 * 降级边界：
 *   · 后端内部降级（LLM 不可用/lint 不过 → local 确定性链路），degraded:true 如实透传。
 *   · 网络/后端不可达 → 本文件降级 local/storyboard_to_macro.js（同一份算法）。
 *   · 后端明确失败 → 如实上报，不写空产物。
 *
 * ★ 第218轮统一：fallback 改为**复用 local 转换器**（原为内联重复调用 cli-core，
 *   是第214轮 import 路径 bug 的复现面）；ok 门禁统一；WORKFLOW 骨架与真实管线对齐
 *   （原声明 gen_macro_json/render_macro 已漂移，真为 extract_fields/serialize_macro）。
 *
 * @param {string} input 分镜脚本文本
 * @returns {Promise<{output, reasoning, ok, errors, degraded, degradedReason}>}
 */

/** 本地降级链路（复用 local/storyboard_to_macro.js，保证与 local 模式同一份算法） */
async function _localFallback(input, reason, opts = {}) {
  const { storyboard_to_macro } = await import(opts && opts.lang === 'en' ? '../local-en/storyboard_to_macro.js?v=202612292140' : '../local/storyboard_to_macro.js?v=202612292140');
  const r = storyboard_to_macro(input);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    mode: ok ? 'fallback' : 'error',
    errors: ok ? [] : (r.errors || ['本地规则引擎未产出宏语言']),
    degraded: true,
    degradedReason: reason,
    inputWarnings: r.inputWarnings || [],
    combatFacts: r.combatFacts || null,
    combatRelations: r.combatRelations || [],
    combatWarnings: r.combatWarnings || [],
    combatDiagnostics: r.combatDiagnostics || null,
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '本地规则引擎（storyboardToMacro + lint 门禁）' },
      trace: (r.reasoning?.trace || []),
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function storyboard_to_macro(input, opts = {}) {
  // ── 调后端 API 工作流 ───────────────────────────────────────────
  let data = null;
  let netError = null;
  let apiFailure = null;
  // WP29：不再设置前端固定超时（原 150s 会截断中转站慢响应并伪造“API 不可达”降级）。
  // 只响应外部显式取消信号（用户主动取消/关闭页面）；真正返回由后端 LLM 完成决定。
  const ctrl = new AbortController();
  const extSignal = opts?.signal || null;
  const onExtAbort = () => { try { ctrl.abort(); } catch (_) {} };
  if (extSignal) {
    if (extSignal.aborted) onExtAbort();
    else extSignal.addEventListener('abort', onExtAbort, { once: true });
  }
  try {
    const resp = await fetch('/api/storyboard-to-macro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storyboard: input,
        ...(opts?.fallbackPolicy ? { fallbackPolicy: opts.fallbackPolicy } : {}),
        ...(opts?.lang === 'en' ? { lang: 'en' } : {}),
        ...(opts?.handoffFacts ? { handoffFacts: opts.handoffFacts } : {}),
        ...(Array.isArray(opts?.castCharacters) && opts.castCharacters.length ? { castCharacters: opts.castCharacters } : {}),
      }),
      signal: ctrl.signal,
    });
    if (!resp.ok) throw await readApiError(resp);
    data = await resp.json();
    if (data.error) throw errorFromResponseData(data);
  } catch (e) {
    if (ctrl.signal.aborted) {
      return { output: '', ok: false, cancelled: true, degraded: false, degradedReason: '', errors: ['已取消 2→3 转换'], reasoning: { mode: 'cancelled', trace: [] } };
    } else {
      apiFailure = classifyConversionApiError(e);
      data = null;
      netError = apiFailure.message.slice(0, 160);
    }
    data = null;
  } finally {
    if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
  }

  // ── 网络/后端不可达 → 降级本地（非可降级鉴权/配额错误仍如实上报） ──
  const fallbackForbidden = opts?.fallbackPolicy === 'no-fallback' || opts?.fallbackPolicy === 'error';
  if (!data) {
    if (fallbackForbidden) {
      return {
        output: '', ok: false, degraded: false, degradedReason: '',
        errors: ['API 不可达且已指定禁降级（fallbackPolicy=' + opts.fallbackPolicy + '）：' + netError],
        reasoning: { mode: 'error', procedure: { label: 'API 工作流（网络不可达，禁降级）' }, trace: [], output: '', degradedReason: netError },
      };
    }    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/storyboard-to-macro' });
    return _localFallback(input, `API 工作流不可达（${netError}），已降级本地规则引擎`, opts);
  }

  // ── 后端明确失败 ────────────────────────────────────────────
  if (data.ok === false) {
    // 降级且带非空产物：透传为可写降级结果（与 game.js degradedWritable 合同对齐）
    if (data.degraded === true && typeof data.output === 'string' && data.output.trim()) {
      return {
        output: data.output, ok: true, errors: data.errors || [],
        degraded: true, degradedReason: data.degradedReason || 'API 降级产物', inputWarnings: data.inputWarnings || [],
        combatFacts: data.combatFacts || null, combatRelations: data.combatRelations || [],
        combatWarnings: data.combatWarnings || [], combatDiagnostics: data.combatDiagnostics || null,
        reasoning: { mode: 'fallback', procedure: { label: 'API 降级产物' }, trace: data.trace || [], output: data.output, degradedReason: data.degradedReason || '' },
      };
    }
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 工作流失败'],
      degraded: data.degraded !== false,
      degradedReason: data.degradedReason || '',
      inputWarnings: data.inputWarnings || [],
      reasoning: {
        mode: 'error',
        procedure: { label: 'API 工作流（失败）' },
        trace: data.trace || [],
        output: '',
        degradedReason: data.degradedReason || '',
        inputWarnings: data.inputWarnings || [],
      },
    };
  }

  // ── 成功 或 后端已降级：透传标记，让推理面板可见 ────────────────
  const out = (data.output || '').trim();
  if (!out) {
    return {
      output: '',
      ok: false,
      errors: ['API 返回空产物（storyboard→macro）'],
      degraded: true,
      degradedReason: 'API 返回空产物（storyboard→macro）',
      inputWarnings: data.inputWarnings || [],
      reasoning: {
        mode: data.mode || 'llm',
        procedure: { label: 'API 工作流（空产物）' },
        trace: data.trace || [],
        output: '',
        degradedReason: 'API 返回空产物（storyboard→macro）',
        inputWarnings: data.inputWarnings || [],
      },
    };
  }

  return {
    output: data.output,
    ok: true,
    errors: [],
    degraded: data.degraded === true,
    degradedReason: data.degradedReason || '',
    // ★ 第99轮 W3：2→3 输入分镜退化审计告警透传（只读观测，不阻断）。
    inputWarnings: data.inputWarnings || [],
    combatFacts: data.combatFacts || null,
    combatRelations: data.combatRelations || [],
    combatWarnings: data.combatWarnings || [],
    combatDiagnostics: data.combatDiagnostics || null,
    handoffFacts: data.handoffFacts || null,
    reasoning: {
      mode: data.mode || 'llm',
      procedure: {
        label: data.degraded
          ? 'API 工作流（已降级本地）'
          : 'API 工作流（contract 注入 + LLM 字段级 IR 抽取 + 确定性序列化 + lint 门禁）',
      },
      trace: data.trace || [],
      output: data.output || '',
      degradedReason: data.degradedReason || '',
      inputWarnings: data.inputWarnings || [],
    },
  };
}

/** 工作流骨架声明（★ 第218轮与真实管线对齐；原声明 gen_macro_json/render_macro 已漂移） */
/**
 * ★ 第227轮（C 项）：原此处的 `export const WORKFLOW = {…}` 已**删除**。
 *   理由：全项目零导入（实测仅 server.mjs 两处注释提到名字）= 死数据；
 *   且它声明的"节点序列"与 pipeline 内手写 `push(name, …)` 产生的真实 trace 各自维护，
 *   已实测漂移（本文件注释曾自承"原声明已漂移"）⇒ 属第226轮 H 类「假节点声明」。
 *   节点真相源已收敛为 pipeline 自身的 trace（`*-pipeline.js` 的 push）。
 *   若将来需要机器可读的节点声明，应按第225/226 轮的「节点注册表」方案重建，
 *   而不是在这里再放一份手写数组。
 */
