import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/12-宏转分镜-API.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * api/macro_to_storyboard.js — 宏→分镜（API 算法，第218轮落地）
 * ============================================================
 * 对应按钮 3→2。工作流（后端 /api/macro-to-storyboard）：
 *   parse_macro（确定性：parseMacroLanguage，宏与分镜区块同构）
 *   → infer_narrative（LLM：场景氛围 / 情感节拍 / 视觉契约 / 逐镜头导演意图）
 *   → build_ir（确定性：blockDataToStoryboardIR + 节拍对齐镜头）
 *   → render_storyboard（确定性：irToStoryboardText）→ continuity_check → repair_loop
 *
 * ★ 本路径的价值：宏文本无叙述信息（无情绪/节拍/导演意图），LLM 反推这些叙事层，
 *   把「纯技术宏」还原成「带叙事注释的分镜脚本」。解析/渲染是确定性的，不是 LLM 硬猜。
 *
 * 降级边界：后端内部降级 / 网络不可达 → 本文件降级 local/macro_to_storyboard.js。
 */

/** 本地降级链路（复用 local/macro_to_storyboard.js） */
async function _localFallback(input, reason, opts = {}) {
  const { macro_to_storyboard } = await import(opts && opts.lang === 'en' ? '../local-en/macro_to_storyboard.js?v=202612292140' : '../local/macro_to_storyboard.js?v=202612292140');
  const r = macro_to_storyboard(input);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地规则引擎未产出分镜']),
    degraded: true,
    degradedReason: reason,
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '本地规则引擎（macro→storyboard）' },
      trace: (r.reasoning?.trace || []),
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function macro_to_storyboard(input, opts = {}) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  try {
    const resp = await fetch('/api/macro-to-storyboard', {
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

    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/macro-to-storyboard' });
    return _localFallback(input, `API 工作流不可达（${netError}），已降级本地规则引擎`, opts);
  }

  if (data.ok === false) {
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 工作流失败'],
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
      errors: ['API 返回空产物（macro→storyboard）'],
      degraded: true,
      degradedReason: 'API 返回空产物（macro→storyboard）',
      reasoning: {
        mode: data.mode || 'llm',
        procedure: { label: 'API 工作流（空产物）' },
        trace: data.trace || [],
        output: '',
        degradedReason: 'API 返回空产物（macro→storyboard）',
        narrative: data.narrative || null,
      },
    };
  }

  return {
    output: data.output,
    ok: true,
    errors: [],
    degraded: data.degraded === true,
    degradedReason: data.degradedReason || '',
    reasoning: {
      mode: data.mode || 'llm',
      procedure: {
        label: data.degraded
          ? 'API 工作流（已降级本地）'
          : 'API 工作流（确定性解析 + LLM 叙事反推 + 确定性渲染）',
      },
      trace: data.trace || [],
      output: data.output || '',
      degradedReason: data.degradedReason || '',
      // ★ 第90轮：叙事层（氛围/节拍/镜头意图/视觉契约）结构化透传——
      //   P0-2 把对外文本统一为 local 方言后，LLM 叙事不进文本载体（契约无 # 槽位），
      //   改走 reasoning.narrative 供前端推理面板显示。降级/失败时为 null。
      narrative: data.narrative || null,
      toneErrors: data.toneErrors || [],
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
