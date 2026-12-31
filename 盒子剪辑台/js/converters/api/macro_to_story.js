import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/10-宏转故事-API.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * api/macro_to_story.js — 宏→故事（API 算法，第218轮落地）
 * ============================================================
 * 对应按钮 3→1（跳过分镜）。工作流（后端 /api/macro-to-story）：
 *   ① 宏→分镜   macro-to-storyboard-pipeline：parse_macro → infer_narrative
 *                  → build_ir → render_storyboard → continuity_check
 *   ② 分镜→故事 storyboard-to-story-pipeline：parse_storyboard → extract_facts
 *                  → gen_story → verify_story → repair_loop
 *   → 阶段①产出的分镜经 `intermediate` 透出，回填窗口2。
 *
 * ★ 本路径 = 两条逆向管线的串联，非新算法。
 *
 * 降级边界：后端内部降级 / 网络不可达 → 本文件降级 local/macro_to_story.js。
 */

/** 本地降级链路（复用 local/macro_to_story.js） */
async function _localFallback(input, reason, opts = {}) {
  const { macro_to_story } = await import(opts && opts.lang === 'en' ? '../local-en/macro_to_story.js?v=202612292140' : '../local/macro_to_story.js?v=202612292140');
  const r = macro_to_story(input);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地规则引擎未产出故事']),
    intermediate: r.intermediate || '',
    degraded: true,
    degradedReason: reason,
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '本地规则引擎（宏→故事，经分镜中转）' },
      trace: (r.reasoning?.trace || []),
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function macro_to_story(input, opts = {}) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  try {
    const resp = await fetch('/api/macro-to-story', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ macro: input, ...(opts?.lang === 'en' ? { lang: 'en' } : {}) }),
    });
    if (!resp.ok) throw await readApiError(resp);
    data = await resp.json();
    if (data.error) throw errorFromResponseData(data);
  } catch (e) {
    apiFailure = classifyConversionApiError(e);
    data = null;
    netError = apiFailure.message.slice(0, 160);
  }

  if (!data) {

    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/macro-to-story' });
    return _localFallback(input, `API 工作流不可达（${netError}），已降级本地规则引擎`, opts);
  }

  if (data.ok === false) {
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 工作流失败'],
      intermediate: data.intermediate || '',
      degraded: true,
      degradedReason: data.degradedReason || '',
      reasoning: {
        mode: 'error',
        procedure: { label: 'API 工作流（失败）' },
        trace: data.trace || [],
        output: '',
        degradedReason: data.degradedReason || '',
      },
    };
  }

  const out = (data.output || '').trim();
  if (!out) {
    return {
      output: '',
      ok: false,
      errors: ['API 返回空产物（macro→story）'],
      intermediate: data.intermediate || '',
      degraded: true,
      degradedReason: 'API 返回空产物（macro→story）',
      reasoning: {
        mode: data.mode || 'llm',
        procedure: { label: 'API 工作流（空产物）' },
        trace: data.trace || [],
        output: '',
        degradedReason: 'API 返回空产物（macro→story）',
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
    reasoning: {
      mode: data.mode || 'llm',
      procedure: {
        label: data.degraded
          ? 'API 工作流（已降级本地）'
          : 'API 工作流（宏→分镜 叙事反推 + 分镜→故事 叙述合成）',
      },
      trace: data.trace || [],
      output: data.output || '',
      degradedReason: data.degradedReason || '',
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
