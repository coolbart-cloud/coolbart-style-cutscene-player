import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/**
 * api/storyboard_to_script.js — 分镜→剧本项（API 线，S3）
 * ============================================================
 * 17 §4.5 对本线的要求：改造 runStoryboardToStoryPipeline 的 prompt，
 * 要求按镜头单元输出剧本 JSON（llmInvoke 注入式设计可复用）。
 *
 * ★ 第26轮：后端端点 /api/storyboard-to-script 已注册（server.mjs handleStoryboardToScript）。
 *   设计取舍（如实声明）：端点以 §4.3/§4.4 确定性组装为骨 —— 镜头切分、四类行
 *   （场景/机位/人物/台词）、帧位标注 ▲●■ + seq（与截图 sidecar.seq 同源，17 §6 条 5
 *   硬验收）都是确定性结构，不经 LLM（LLM 无法知道 seq）。17 §4.5 表中「改造 prompt
 *   产剧本 JSON」的 LLM 增强（台词/描写润色）挂后续，且只能加在确定性骨架之上。
 *   fetch 不可达时降级 local 组装器（同一份确定性核），降级可见、不静默。
 */
async function _localFallback(input, reason, opts) {
  const { storyboard_to_script } = await import('../local/storyboard_to_script.js?v=202612292140');
  const r = storyboard_to_script(input, opts);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地剧本组装器未产出剧本项']),
    degraded: true,
    degradedReason: reason,
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '确定性剧本组装（storyboard_to_script 本地核）' },
      trace: (r.reasoning?.trace || []),
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function storyboard_to_script(input, opts) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  try {
    const { getShotSeqMap } = await import('../local/storyboard_to_script.js?v=202612292140');
    const resp = await fetch('/api/storyboard-to-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storyboard: input,
        factsText: (opts && opts.factsText) || '',
        seqMap: getShotSeqMap() || null,
      }),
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

    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/storyboard-to-script' });
    return _localFallback(input, `后端剧本工作流不可达（${netError}），已降级确定性组装器`, opts);
  }
  if (data.ok === false) {
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 剧本工作流失败'],
      degraded: true,
      degradedReason: data.degradedReason || '',
      reasoning: { mode: 'error', procedure: { label: 'API 剧本工作流（失败）' }, trace: data.trace || [], output: '' },
    };
  }
  // E4：api 成功分支也要判空。纯空白产物不算成功：ok=false、degraded=true、reason 写明空产物；
  //   有真实产物不得打假降级标记（degraded 只透传服务端如实置位的 degraded）。
  const out = (data.output || '').trim();
  if (!out) {
    return {
      output: '',
      ok: false,
      errors: data.errors || ['API 剧本工作流返回空产物（未产出剧本项）'],
      degraded: true,
      degradedReason: data.degradedReason || 'API 剧本工作流返回空产物（未产出剧本项）',
      reasoning: { mode: 'empty-output', procedure: { label: 'API 剧本工作流（空产物）' }, trace: data.trace || [], output: '' },
    };
  }
  return {
    output: data.output,
    ok: true,
    errors: [],
    degraded: data.degraded === true,
    degradedReason: data.degradedReason || '',
    reasoning: {
      mode: data.mode || 'deterministic',
      procedure: { label: 'API 剧本工作流（§4.3 确定性组装 · 服务端）' },
      trace: data.trace || [],
      output: data.output,
    },
  };
}
