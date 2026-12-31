#!/usr/bin/env node
/**
 * P-w29-no-timeout-closure.mjs — WP29 无响应时限 + 前序完成确认 + 算法误配回归
 * 1) LLM 响应/流空闲默认 0=无限等待；仅显式正数才计时；连接超时保留。
 * 2) 前端/服务端/AB 对比/CLI 不再用固定秒数截断；仅外部取消/客户端断开中止。
 * 3) API 1→2 输出结构化动作清单可被 2→3 解析；攻守事实逐镜配对不跨镜。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LLM_CONFIG, sanitizeLLMConfig, resolveLLMConfig } from '../lib/llm-config.mjs?v=202612292140';
import { requestLLMOnce, streamLLMRequest } from '../lib/llm-http.mjs?v=202612292140';
import * as sbir from '../js/converters/storyboard-ir.js?v=202612292140';
import { parseStructuredActionCues } from '../js/translation-agent.js?v=202612292140';
import { extractCombatFactsFromStoryboard } from '../js/narrative/combat-facts.mjs?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const ok = (cond, name, detail = '') => { results.push({ ok: !!cond, name, detail: String(detail || '') }); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ── A. 配置与 HTTP 传输层：默认无响应时限 ──
ok(DEFAULT_LLM_CONFIG.timeoutMs === 0 && DEFAULT_LLM_CONFIG.streamIdleTimeoutMs === 0, 'A1 默认 timeoutMs/streamIdleTimeoutMs = 0（无限等待）');
ok(Number.isFinite(DEFAULT_LLM_CONFIG.connectTimeoutMs) && DEFAULT_LLM_CONFIG.connectTimeoutMs > 0, 'A2 保留 TCP/TLS 连接超时 connectTimeoutMs（只约束建连）');
ok(sanitizeLLMConfig({ timeoutMs: 0 }).timeoutMs === 0, 'A3 sanitize 保留 0 不被当空值丢弃');
ok(resolveLLMConfig({ timeoutMs: 0, streamIdleTimeoutMs: 0 }, { env: {} }).timeoutMs === 0
  && resolveLLMConfig({ timeoutMs: 0, streamIdleTimeoutMs: 0 }, { env: {} }).streamIdleTimeoutMs === 0,
  'A4 resolveLLMConfig 不用 || 默认值把 0 改回 180s/120s');

const mock = http.createServer((req, res) => {
  if (req.url.startsWith('/slow-json')) {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'mock', choices: [{ message: { content: 'SLOW_OK' }, finish_reason: 'stop' }] }));
    }, 320);
    return;
  }
  if (req.url.startsWith('/slow-stream')) {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"ST"}}]}\n\n');
      setTimeout(() => {
        res.write('data: {"choices":[{"delta":{"content":"REAM_OK"},"finish_reason":"stop"}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      }, 220);
    }, 260);
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;
const mockBase = `http://127.0.0.1:${mockPort}`;
try {
  const slow = await requestLLMOnce({ endpoint: `${mockBase}/slow-json`, apiKey: 'x', payload: '{}', timeoutMs: 0, connectTimeoutMs: 2000 });
  ok(slow.content === 'SLOW_OK', 'A5 timeoutMs=0 时慢响应（>300ms）正常等待返回');
  let timedOutCode = '';
  try {
    await requestLLMOnce({ endpoint: `${mockBase}/slow-json`, apiKey: 'x', payload: '{}', timeoutMs: 120, connectTimeoutMs: 2000 });
  } catch (e) { timedOutCode = e.code || e.message; }
  ok(timedOutCode === 'response_timeout', 'A6 仅显式正数 timeoutMs 才启用诊断封顶', timedOutCode);
  const streamed = await streamLLMRequest({ endpoint: `${mockBase}/slow-stream`, apiKey: 'x', payload: '{}', timeoutMs: 0, streamIdleTimeoutMs: 0, connectTimeoutMs: 2000 });
  ok(streamed.content === 'STREAM_OK', 'A7 streamIdle/header=0 时慢流式响应正常等待完成');
} finally {
  await new Promise((resolve) => mock.close(resolve));
}

// ── B. 入口/端点不再固定秒数截断 ──
const serverSrc = read('server.mjs');
const api23Src = read('js/converters/api/storyboard_to_macro.js');
const cliSrc = read('lib/cli-core.mjs');
ok(!/llmCallTimeoutMs|llmTimeoutMs/.test(serverSrc), 'B1 server.mjs 删除 2→3 每轮 LLM 固定超时（110s）');
ok(!/AB_PER_CONFIG_TIMEOUT_MS|AB_TOTAL_TIMEOUT_MS|withTimeout\(/.test(serverSrc), 'B2 /api/ab-compare 删除 60s/180s Promise.race 截断');
ok((serverSrc.match(/makePipelineLlmInvoke\(runCtx, reqAc\.signal\)/g) || []).length === 4
  && (serverSrc.match(/const reqAc = attachClientAbort\(req, res\)/g) || []).length >= 6,
  'B3 1→3/2→1/3→2/3→1 管线 + 1→2/2→3 均接客户端断开中止信号（无自动计时）');
ok(api23Src.includes('opts?.signal') && api23Src.includes('signal: ctrl.signal') && !api23Src.includes('setTimeout') && !api23Src.includes('timeoutMs'),
  'B4 前端 api/storyboard_to_macro.js 删除 150s 定时器，仅外部 AbortSignal 取消');
ok(cliSrc.includes('postJsonNoTimeout') && !cliSrc.includes('await fetch(') && cliSrc.includes('阶段①故事→分镜已降级'),
  'B5 CLI llm 不用带隐式 300s 超时的 fetch，且前序降级不继续喂阶段②');

// ── C. 算法契约回归：1→2 结构化清单 + 攻守事实逐镜配对 ──
const dualIR = {
  scene: { type: 'plains', mood: '紧张' }, beats: [{ at: 0, emotion: '紧张' }],
  characters: [
    { skin: 'hero', name: 'A', pos: [0, 15, 0], actions: [{ at: 0.2, actionType: 'overhead_swing', target: 'B', dur: 1.5 }] },
    { skin: 'guard', name: 'B', pos: [0, 15, 2], actions: [{ at: 0.4, actionType: 'dodge', target: 'A', dur: 1.2 }] },
  ],
  actions: [], subtitles: [],
  shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'MEDIUM', view: 'level' }],
};
const dualTxt = sbir.renderFreeformStoryboard(sbir.normalizeStoryboardIR(dualIR).ir);
ok(dualTxt.includes('（A抡劈>B、B闪避>A）'), 'C1 API 1→2 渲染器输出结构化动作清单');
const parsed = parseStructuredActionCues(dualTxt.split('\n').find(l => l.startsWith('镜头1')) || '');
ok(parsed && parsed.cues.length === 2 && parsed.cues[0].actor === 'A' && parsed.cues[0].target === 'B'
  && parsed.cues[1].actor === 'B' && parsed.cues[1].target === 'A', 'C2 2→3 parseStructuredActionCues 精确还原 A/B 归属与 target');
const plainIR = {
  scene: { type: 'plains', mood: '平静' }, beats: [{ at: 0, emotion: '平静' }],
  characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }] }],
  actions: [], subtitles: [{ at: 0.5, speaker: 'A', text: '你好' }],
  shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE', subject: 'A' }],
};
const plainTxt = sbir.renderFreeformStoryboard(structuredClone(plainIR));
ok(!plainTxt.includes('（A挥手）'), 'C3 单条无目标动作保持旧渲染（历史零回归锚）');

const crossSb = [
  '镜头1 (0-2s)：中景·平视 | 距离5 | A抡劈B，试探 → 固定机位 〔nid=n001〕',
  '镜头2 (2-4s)：中景·平视 | 距离5 | B闪避A，试探 → 固定机位 〔nid=n002〕',
].join('\n');
const crossFacts = extractCombatFactsFromStoryboard(crossSb);
ok(crossFacts.facts.length === 0, 'C4 跨镜攻击/防守不被错配成事实', JSON.stringify(crossFacts.facts));
const sameSb = '镜头1 (0-2s)：中景·平视 | 距离5 | A抡劈B，B闪避A → 固定机位 〔nid=n001〕';
const sameFacts = extractCombatFactsFromStoryboard(sameSb);
ok(sameFacts.facts.length === 1 && sameFacts.facts[0].attacker === 'A' && sameFacts.facts[0].defender === 'B',
  'C5 同镜攻守仍正常配对', JSON.stringify(sameFacts.facts));

const pass = results.filter(r => r.ok).length;
for (const r of results) if (!r.ok) console.log('  x', r.name, r.detail);
console.log(`\nP-w29-no-timeout-closure: 通过 ${pass} / 失败 ${results.length - pass}`);
console.log(JSON.stringify({ judgment: 'P-w29-no-timeout-closure', passed: pass, failed: results.length - pass }));
process.exit(pass === results.length ? 0 : 1);