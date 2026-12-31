import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/04-故事转宏-API.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * api/story_to_macro.js — 故事→宏（API 算法，第218轮落地）
 * ============================================================
 * 对应按钮 1→3（跳过分镜）。工作流（后端 /api/story-to-macro）：
 *   ① 故事→分镜   storyboard-ir-pipeline：beat_analysis → shot_planning → build_ir
 *                                              → render_storyboard → continuity_check
 *   ② 分镜→宏     macro-ir-pipeline：extract_fields → constrain_enums+build_ir
 *                                       → serialize_macro → lint
 *   → 两阶段各自 repair_loop；阶段①产出的分镜经 `intermediate` 透出，回填窗口2。
 *
 * 本文件是**薄包装**：算法全部在后端（LLM key 只存在于后端，浏览器不能自己调 LLM）。
 *
 * 降级边界：
 *   · 后端已内部降级（LLM 不可用/任一门禁不过 → local 确定性链路），
 *     响应 degraded:true + degradedReason，本文件如实透传（mode:'fallback'）。
 *   · 网络/后端不可达 → 本文件降级到本地 local 算法（local/story_to_macro.js），
 *     同样带 degraded 标记 + intermediate，绝不静默写空产物。
 *
 * @param {string} input 故事描述文本
 * @returns {Promise<{output, reasoning, ok, errors, intermediate, degraded, degradedReason}>}
 */

/** 本地降级链路（复用 local/story_to_macro.js，保证与 local 模式同一份算法） */
async function _localFallback(input, reason, opts = {}) {
  const { story_to_macro } = await import(opts && opts.lang === 'en' ? '../local-en/story_to_macro.js?v=202612292140' : '../local/story_to_macro.js?v=202612292140');
  const r = story_to_macro(input);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地规则引擎未产出宏语言']),
    intermediate: r.intermediate || '',
    degraded: true,
    degradedReason: reason,
    combatFacts: r.combatFacts || null,
    combatRelations: r.combatRelations || [],
    combatWarnings: r.combatWarnings || [],
    combatDiagnostics: r.combatDiagnostics || null,
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '本地规则引擎（故事→宏，经分镜中转）' },
      trace: (r.reasoning?.trace || []),
      analysis: r.reasoning?.analysis || {},
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function story_to_macro(input, opts = {}) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  const ctrl = new AbortController();
  const extSignal = opts?.signal || null;
  const onExtAbort = () => { try { ctrl.abort(); } catch (_) {} };
  if (extSignal) {
    if (extSignal.aborted) onExtAbort();
    else extSignal.addEventListener('abort', onExtAbort, { once: true });
  }
  try {
    const resp = await fetch('/api/story-to-macro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        story: input,
        ...(opts?.fallbackPolicy ? { fallbackPolicy: opts.fallbackPolicy } : {}),
        ...(opts?.lang === 'en' ? { lang: 'en' } : {}),
      }),
      signal: ctrl.signal,
    });
    if (!resp.ok) throw await readApiError(resp);
    data = await resp.json();
    if (data.error) throw errorFromResponseData(data);
  } catch (e) {
    if (ctrl.signal.aborted) {
      return { output: '', ok: false, cancelled: true, degraded: false, degradedReason: '', intermediate: '', errors: ['已取消 1→3 转换'], reasoning: { mode: 'cancelled', trace: [] } };
    }
    apiFailure = classifyConversionApiError(e);
    data = null;
    netError = apiFailure.message.slice(0, 160);
  } finally {
    if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
  }

  const fallbackForbidden = opts?.fallbackPolicy === 'no-fallback' || opts?.fallbackPolicy === 'error';
  if (!data) {
    if (fallbackForbidden) {
      return {
        output: '', ok: false, degraded: false, degradedReason: '',
        errors: ['API 不可达且已指定禁降级（fallbackPolicy=' + opts.fallbackPolicy + '）：' + netError],
        reasoning: { mode: 'error', procedure: { label: 'API 工作流（网络不可达，禁降级）' }, trace: [], output: '', degradedReason: netError },
      };
    }
    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/story-to-macro' });
    return _localFallback(input, `API 工作流不可达（${netError}），已降级本地规则引擎`, opts);
  }

  if (data.ok === false) {
    // WP21-API-2：API 门禁未过但后端已产出本地降级产物（mode='fallback' 且 output 非空）——
    //   如实返回为“可写入的降级产物”（ok:false 标明未通过 API 门禁），由 game.js 识别后写入并展示阶段诊断；
    //   不再把降级产物当空失败丢弃，也不再伪装 ok:true。
    const fallbackOut = data.mode === 'fallback' && typeof data.output === 'string' ? data.output.trim() : '';
    const diag = {
      failedStage: data.failedStage || null,
      stageError: data.stageError || '',
      repairRounds: data.repairRounds ?? null,
      apiOk: data.apiOk === true,
    };
    if (fallbackOut) {
      return {
        output: data.output,
        ok: false,
        errors: data.errors || [data.degradedReason || `API 未通过（${data.failedStage || 'unknown'}）`],
        intermediate: data.intermediate || '',
        degraded: true,
        degradedReason: data.degradedReason || '',
        ...diag,
        combatFacts: data.combatFacts || null,
        combatRelations: data.combatRelations || [],
        combatWarnings: data.combatWarnings || [],
        combatDiagnostics: data.combatDiagnostics || null,
        reasoning: {
          mode: 'fallback',
          procedure: { label: '本地规则引擎（故事→宏，经分镜中转；API 门禁未过已降级）' },
          trace: data.trace || [],
          output: data.output || '',
          degradedReason: data.degradedReason || '',
          failedStage: data.failedStage || null,
          stageError: data.stageError || '',
          repairRounds: data.repairRounds ?? null,
        },
      };
    }
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 工作流失败'],
      intermediate: data.intermediate || '',
      degraded: data.degraded === true,
      degradedReason: data.degradedReason || '',
      ...diag,
      reasoning: {
        mode: 'error',
        procedure: { label: 'API 工作流（失败）' },
        trace: data.trace || [],
        output: '',
        degradedReason: data.degradedReason || '',
        failedStage: data.failedStage || null,
        stageError: data.stageError || '',
        repairRounds: data.repairRounds ?? null,
      },
    };
  }

  const out = (data.output || '').trim();
  if (!out) {
    return {
      output: '',
      ok: false,
      errors: ['API 返回空产物（story→macro）'],
      intermediate: data.intermediate || '',
      degraded: true,
      degradedReason: 'API 返回空产物（story→macro）',
      reasoning: {
        mode: data.mode || 'llm',
        procedure: { label: 'API 工作流（空产物）' },
        trace: data.trace || [],
        output: '',
        degradedReason: 'API 返回空产物（story→macro）',
      },
    };
  }

  return {
    output: data.output,
    ok: true,
    errors: [],
    intermediate: data.intermediate || '',
    degraded: data.degraded === true,
    degradedReason: data.degradedReason || '',
    failedStage: data.failedStage ?? null,
    stageError: data.stageError || '',
    repairRounds: data.repairRounds ?? null,
    handoffFactsSummary: data.handoffFactsSummary || null,
    handoffFactSummary: data.handoffFactSummary || '',
    handoffFacts: data.handoffFacts || null,
    combatFacts: data.combatFacts || null,
    combatRelations: data.combatRelations || [],
    combatWarnings: data.combatWarnings || [],
    combatDiagnostics: data.combatDiagnostics || null,
    reasoning: {
      mode: data.mode || 'llm',
      procedure: {
        label: data.degraded
          ? 'API 工作流（已降级本地）'
          : 'API 工作流（故事→分镜 两阶段 + 分镜→宏 IR 管线 + 双 repair_loop）',
      },
      trace: data.trace || [],
      output: data.output || '',
      degradedReason: data.degradedReason || '',
      failedStage: data.failedStage ?? null,
      stageError: data.stageError || '',
      repairRounds: data.repairRounds ?? null,
    },
  };
}

/** 工作流骨架声明（供文档对齐；实际执行在后端） */
/**
 * ★ 第227轮（C 项）：原此处的 `export const WORKFLOW = {…}` 已**删除**。
 *   理由：全项目零导入（实测仅 server.mjs 两处注释提到名字）= 死数据；
 *   且它声明的"节点序列"与 pipeline 内手写 `push(name, …)` 产生的真实 trace 各自维护，
 *   已实测漂移（本文件注释曾自承"原声明已漂移"）⇒ 属第226轮 H 类「假节点声明」。
 *   节点真相源已收敛为 pipeline 自身的 trace（`*-pipeline.js` 的 push）。
 *   若将来需要机器可读的节点声明，应按第225/226 轮的「节点注册表」方案重建，
 *   而不是在这里再放一份手写数组。
 */
