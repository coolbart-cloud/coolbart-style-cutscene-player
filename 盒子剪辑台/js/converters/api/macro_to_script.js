import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/**
 * api/macro_to_script.js — 宏语言→剧本项（API 线，S3 整链包装）
 * ============================================================
 * 链：宏语言 ──macro_to_storyboard──▶ 分镜 ──storyboard_to_script──▶ 剧本项
 *
 * ★ 第26轮：后端端点 /api/macro-to-script 已注册（server.mjs handleMacroToScript）。
 *   端点以 §4.3/§4.4 确定性组装为骨（四类行 + 帧位标注 + seq 同源是 17 §6 条 5 硬验收，
 *   不经 LLM）。17 §4.5 表中 api 线「改造 prompt 产剧本 JSON」的 LLM 增强挂后续。
 *   fetch 不可达时降级 local 整链（同一份确定性核），降级可见。
 *
 * ★ 第26轮流向核对：intermediate（链第一段的分镜）随响应透传 —— 3→1 跨级时
 *   _convertWindow 回填窗口2，与 story_to_macro 的 1→3 对称（分镜在正向与逆向都被更新）。
 */
export async function macro_to_script(input, opts) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  try {
    const { getShotSeqMap } = await import('../local/storyboard_to_script.js?v=202612292140');
    const resp = await fetch('/api/macro-to-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ macro: input, seqMap: getShotSeqMap() || null }),
    });
    if (!resp.ok) throw await readApiError(resp);
    data = await resp.json();
    if (data.error) throw errorFromResponseData(data);
  } catch (e) {
    apiFailure = classifyConversionApiError(e);
    data = null;
    netError = apiFailure.message.slice(0, 160);
  }

  if (apiFailure && !apiFailure.degradable) {
    return conversionApiFailureResult(apiFailure, { path: '/api/macro-to-script' });
  }

  // E4：api 成功分支同样判空。纯空白产物不算成功，落到本地整链复核；
  //   「后端不可达降级 local」与「后端返回空产物降级 local」两种 reason 区分写明。
  if (data && data.ok !== false) {
    const out = (data.output || '').trim();
    if (out.length > 0) {
      return {
        output: data.output,
        ok: true,
        errors: [],
        degraded: data.degraded === true,
        degradedReason: data.degradedReason || '',
        intermediate: data.intermediate || '',
        reasoning: {
          mode: data.mode || 'deterministic',
          procedure: { label: 'API 剧本工作流（整链）' },
          trace: data.trace || [],
          output: data.output,
        },
      };
    }
  }

  const { macro_to_script: localMacroToScript } = await import('../local/macro_to_script.js?v=202612292140');
  const r = localMacroToScript(input, opts);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  const apiReachable = !netError && !!data;
  let degradedReason = apiReachable
    ? 'API 剧本整链返回空产物，已降级确定性整链复核'
    : `后端剧本工作流不可达（${netError}），已降级确定性整链`;
  if (!ok) degradedReason = `${degradedReason}；本地核同样未产出剧本项（空产物）`;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地整链未产出剧本项']),
    degraded: true,
    degradedReason,
    intermediate: r.intermediate || '',
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '确定性整链（macro_to_storyboard → storyboard_to_script）' },
      output: ok ? r.output : '',
    },
  };
}
