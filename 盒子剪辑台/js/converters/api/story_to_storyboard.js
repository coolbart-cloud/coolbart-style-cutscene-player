import { readApiError } from '../../llm-api-client.js?v=202612292140';
import { classifyConversionApiError, conversionApiFailureResult, errorFromResponseData } from './api-failure-contract.js?v=202612292140';
/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/02-故事转分镜-API.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * api/story_to_storyboard.js — 故事→分镜（API 算法，第210轮落地 / 第218轮统一）
 * ============================================================
 * 工作流（与后端 /api/story-to-storyboard 一致，与 storyboard-ir-pipeline 同源）：
 *   inject_manual（标准 Node 用语契约 + few-shot 注入）
 *   → beat_analysis（LLM#1：情感节拍）
 *   → shot_planning（LLM#2：镜头规划，输入含节拍）
 *   → build_ir（确定性：归一化 + conformance）
 *   → render_storyboard（确定性：五区块渲染）
 *   → continuity_check（确定性：时序/节拍覆盖）→ repair_loop
 *   → verify_macro（确定性：反向验证可无损转宏且过 lint）
 *
 * 本文件是**薄包装**：算法全部在后端（LLM key 只存在于后端，浏览器不能自己调 LLM）。
 *
 * 降级边界：
 *   · 后端内部降级（LLM 不可用/门禁不过 → local 确定性链路），degraded:true 如实透传。
 *   · 网络/后端不可达 → 本文件降级 local/story_to_storyboard.js（同一份算法）。
 *   · 后端明确失败 → 如实上报，不写空产物。
 *
 * ★ 第218轮统一：fallback 改为**复用 local 转换器**（原为内联重复调用 translation-engine，
 *   是第214轮 import 路径 bug 的复现面）；ok 门禁统一为「r.ok===true 且产物非空」；
 *   reasoning.mode 补 'fallback-error' 态；WORKFLOW 骨架与真实管线对齐（原声明已漂移）。
 *
 * @param {string} input 故事描述文本
 * @returns {Promise<{output, reasoning, ok, errors, degraded, degradedReason}>}
 */

/** 本地降级链路（复用 local/story_to_storyboard.js，保证与 local 模式同一份算法） */
async function _localFallback(input, reason, opts = {}) {
  const { story_to_storyboard } = await import(opts && opts.lang === 'en' ? '../local-en/story_to_storyboard.js?v=202612292140' : '../local/story_to_storyboard.js?v=202612292140');
  const r = story_to_storyboard(input);
  const ok = r.ok === true && (r.output || '').trim().length > 0;
  return {
    output: ok ? r.output : '',
    ok,
    errors: ok ? [] : (r.errors || ['本地规则引擎未产出分镜']),
    degraded: true,
    degradedReason: reason,
    timelineFixes: [],
    reasoning: {
      mode: ok ? 'fallback' : 'fallback-error',
      procedure: { label: '本地规则引擎（story→storyboard）' },
      trace: (r.reasoning?.trace || []),
      analysis: r.reasoning?.analysis || {},
      output: ok ? r.output : '',
      degradedReason: reason,
    },
  };
}

export async function story_to_storyboard(input, opts = {}) {
  let data = null;
  let netError = null;
  let apiFailure = null;
  // WP33：不设前端固定超时（不截断慢模型）；只响应外部显式取消信号，取消绝不伪装成“API 不可达”而降级本地伪产物。
  const ctrl = new AbortController();
  const extSignal = opts?.signal || null;
  const onExtAbort = () => { try { ctrl.abort(); } catch (_) {} };
  if (extSignal) {
    if (extSignal.aborted) onExtAbort();
    else extSignal.addEventListener('abort', onExtAbort, { once: true });
  }
  try {
    const resp = await fetch('/api/story-to-storyboard', {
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
      return { output: '', ok: false, cancelled: true, degraded: false, degradedReason: '', errors: ['已取消 1→2 转换'], reasoning: { mode: 'cancelled', trace: [] } };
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
    if (apiFailure && !apiFailure.degradable) return conversionApiFailureResult(apiFailure, { path: '/api/story-to-storyboard' });
    return _localFallback(input, `API 工作流不可达（${netError}），已降级本地规则引擎`, opts);
  }

  if (data.ok === false) {
    return {
      output: '',
      ok: false,
      errors: data.errors || [data.degradedReason || 'API 工作流失败'],
      degraded: data.degraded === true,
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
      errors: ['API 返回空产物（story→storyboard）'],
      degraded: true,
      degradedReason: 'API 返回空产物（story→storyboard）',
      reasoning: {
        mode: data.mode || 'llm',
        procedure: { label: 'API 工作流（空产物）' },
        trace: data.trace || [],
        output: '',
        degradedReason: 'API 返回空产物（story→storyboard）',
      },
    };
  }

  return {
    output: data.output,
    ok: true,
    errors: [],
    degraded: data.degraded === true,
    degradedReason: data.degradedReason || '',
    // ★ 第99轮 W1：1→2 时间轴确定性修补记录透传（观测字段；降级路径为空数组）。
    timelineFixes: Array.isArray(data.timelineFixes) ? data.timelineFixes : [],
    handoffFacts: data.handoffFacts || null,
    reasoning: {
      mode: data.mode || 'llm',
      procedure: {
        label: data.degraded
          ? 'API 工作流（已降级本地）'
          : 'API 工作流（标准 Node 用语注入 + 情感节拍 + 镜头规划 + 反向验证）',
      },
      trace: data.trace || [],
      output: data.output || '',
      degradedReason: data.degradedReason || '',
      timelineFixes: Array.isArray(data.timelineFixes) ? data.timelineFixes : [],
      // ★ 第69轮：逐镜轨迹来源随降级链透传（后端只回 trajectorySources 一个字段，
      //   这里补回 analysis 形状，页面推理面板才与 local 模式看到同一份信息）。
      analysis: { trajectorySources: Array.isArray(data.trajectorySources) ? data.trajectorySources : [] },
    },
  };
}

/** 工作流骨架声明（★ 第218轮与真实管线对齐；原声明 gen_storyboard/validate 已漂移） */
/**
 * ★ 第227轮（C 项）：原此处的 `export const WORKFLOW = {…}` 已**删除**。
 *   理由：全项目零导入（实测仅 server.mjs 两处注释提到名字）= 死数据；
 *   且它声明的"节点序列"与 pipeline 内手写 `push(name, …)` 产生的真实 trace 各自维护，
 *   已实测漂移（本文件注释曾自承"原声明已漂移"）⇒ 属第226轮 H 类「假节点声明」。
 *   节点真相源已收敛为 pipeline 自身的 trace（`*-pipeline.js` 的 push）。
 *   若将来需要机器可读的节点声明，应按第225/226 轮的「节点注册表」方案重建，
 *   而不是在这里再放一份手写数组。
 */
