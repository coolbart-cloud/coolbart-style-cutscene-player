#!/usr/bin/env node
/**
 * P-98-w1 — 工单 W1：LLM `thinking` 参数归一透传 + API 管线关闭推理（源级检查组）
 * ============================================================================
 * A DirectLLMClient.invoke：payload 构造前存在 thinking 归一逻辑
 *   - A1 含 options.thinking / 字符串分支映射 { type: _t } / 对象分支透传 / if (_thinking) _body.thinking = _thinking
 *   - A2 非 'disabled'/'enabled' 字符串不写请求体（分支条件锁定）
 *   - A3 未传 thinking 时不发该键（if (_thinking) 守卫存在）
 * B 三处管线调用显式 thinking: 'disabled'（旧四键写法零命中）
 *   - B1 三处 { model: LLM_MODEL, temperature: LLM_TEMPERATURE, max_tokens: 8192, thinking: 'disabled' }
 *   - B2 旧写法（无 thinking）零命中
 *   - B3 thinking: 'disabled' 代码行 ≥ 10（既有 7 处 + 新 3 处）；客户端不直接引用字符串
 * C 语法：node --check server.mjs 通过
 *
 * sideEffect none，纯 Node 离线（只读 server.mjs 源码文本）。
 */
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const lines = src.split('\n');

// 截取 DirectLLMClient 类体（invoke 方法所在区域）
const clsStart = src.indexOf('class DirectLLMClient');
const clsEnd = src.indexOf('return new Promise', clsStart);
const invokeHead = clsStart >= 0 && clsEnd > clsStart ? src.slice(clsStart, clsEnd) : '';
const invokeBody = clsStart >= 0 ? src.slice(clsStart, clsStart + 4000) : '';

// ── A 客户端归一 ──
{
  ok(invokeHead.includes('options.thinking'), 'A1 invoke 头部含 options.thinking 归一入口');
  ok(invokeHead.includes("if (typeof options.thinking === 'string')"), 'A1 字符串分支存在');
  ok(invokeHead.includes("if (_t === 'disabled' || _t === 'enabled') _thinking = { type: _t };"),
    'A2 仅 disabled/enabled（大小写归一后）映射为 { type }');
  ok(invokeHead.includes('.trim().toLowerCase()'), 'A2 字符串归一前 trim + toLowerCase');
  ok(/else if \(options\.thinking && typeof options\.thinking === 'object'\)\s*\{\s*_thinking = options\.thinking;\s*\}/
    .test(invokeHead), 'A1 对象分支原样透传');
  ok(invokeHead.includes('if (_thinking) _body.thinking = _thinking;'), 'A3 未传 thinking 时不写该键（if 守卫）');
  // 锁定：旧写法 JSON.stringify({ model, messages, temperature, max_tokens }) 内联对象不再直接作为 payload
  ok(!/const payload = JSON\.stringify\(\{\s*model,/.test(src), 'A1 payload 不再由内联对象直接序列化');
  ok(/const _body = \{\s*model,\s*messages,\s*temperature,\s*max_tokens: options\.max_tokens \|\| 4096,\s*\};/
    .test(invokeHead), 'A1 _body 保留 model/messages/temperature/max_tokens 原键序');
  ok(/const payload = JSON\.stringify\(_body\);/.test(invokeHead), 'A1 payload 序列化自 _body');
  // 客户端内不出现直接字符串 thinking 透传（防止回退为字符串直传）
  ok(!/thinking:\s*['"]disabled['"]/.test(invokeHead), 'A 客户端类内无 thinking 字符串字面量直传');
}

// ── B 管线调用三处（WP15-D 后统一走请求级 runCtx.invokeOptions） ──
{
  // WP29：runCtx.invokeOptions 允许追加 signal（客户端断开中止），thinking/max_tokens 合同不变。
  const newForm = "runCtx.invokeOptions({ max_tokens: 8192, thinking: 'disabled'";
  const cntNew = lines.filter(l => l.includes(newForm)).length;
  ok(cntNew === 3, `B1 请求级管线调用 3 处（实得 ${cntNew}）`);
  const oldLit = "max_tokens: 8192 }";
  const cntOld = lines.filter(l => l.includes(oldLit)).length;
  ok(cntOld === 0, `B2 旧四键写法零命中（实得 ${cntOld}）`);
  const cntStr = lines.filter(l => l.includes("thinking: 'disabled'")).length;
  ok(cntStr >= 10, `B3 含 thinking: 'disabled' 的源码行 ≥10（实得 ${cntStr}）`);
  ok(src.includes('function makePipelineLlmInvoke(runCtx = createRunContext()')
    && !/model: LLM_MODEL,\s*temperature: LLM_TEMPERATURE/.test(src), 'B1 管线调用不再读全局模型镜像');
}

// ── C 语法 ──
{
  const r = cp.spawnSync(process.execPath, ['--check', path.join(ROOT, 'server.mjs')], { encoding: 'utf8' });
  ok(r.status === 0, 'C node --check server.mjs 通过');
}

console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
