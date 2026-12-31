/**
 * r245-lib.mjs —— 第245轮 6 端点独立验证的**共享装配/判定工具**（不含任何端点专有逻辑）
 *
 * 设计纪律：
 *   · 本库只提供「读真实契约 / 复刻 server 背景装配 / 字段覆盖分类 / live 3x / 矩阵 / 落盘 / 门禁」
 *     等通用能力；每个端点的输入、契约文件、输出判据全部写在各自的 r245-verify-*.mjs 里。
 *   · prompt 捕获**复用真实 builder 函数 + 真实契约文件**（不手抄猜测），背景装配逐字复刻
 *     server.mjs 各 handler，因此产出即线上实际发送文本（确定性部分）。
 *   · live 3x 直打 5010，全部真实调用，不用单次推断。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContractBrief } from '../lib/contract-brief.mjs?v=202612292140';
import { SB_IR_ENUMS } from '../js/converters/storyboard-ir.js?v=202612292140';
import { MACRO_IR_ENUMS } from '../js/converters/macro-ir.js?v=202612292140';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const OUTDIR = join(HERE, 'r245-out');
export const BASE = process.env.R245_BASE || 'http://127.0.0.1:5010';
export const RUNS = 3;

// ── 复刻 server.mjs loadMacroKnowledge（941-959，逐字）─────────────────
export async function readKb() {
  const contractRaw = await readFile(join(ROOT, 'docs', 'cli-contract.json'), 'utf8');
  const fewshotRaw = await readFile(join(ROOT, 'docs', 'fewshot.jsonl'), 'utf8');
  const contract = JSON.parse(contractRaw);
  const fewshot = fewshotRaw.split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return { contract, fewshot };
}

// ── 复刻 server.mjs buildNodeLanguageBrief（1092-1107，逐字）───────────
export function buildNodeLanguageBrief(contract) {
  const nl = contract && contract.nodeLanguage;
  if (!nl) return '（标准用语契约不可用）';
  const lines = [];
  lines.push('【标准 Node 用语 · 动作必须这样写】');
  lines.push('默认形式：' + (nl.defaultForm || 'bilingual') + '（英文key + 中文名，如 `wave 挥手`）');
  lines.push('可用形式：' + (nl.forms || []).map(f => `${f.id}(${f.syntax})`).join(' / '));
  lines.push('');
  // 与 server.mjs buildNodeLanguageBrief 同步复刻（L47-C：计数派生，禁止硬编码）
  const pairs = Object.entries(nl.actionBilingual || {}).map(([en, v]) => `${en} ${v.cn}`);
  lines.push('【' + pairs.length + ' 个合法动作的中英对照 · 只能用这些】');
  lines.push(pairs.join('　'));
  lines.push('');
  // 第67轮·G5：与 server.mjs 同步——态势段（契约 actionStances 的提示层消费点）
  const stances = contract.actionStances || null;
  if (stances) {
    const byStance = {};
    for (const [act, s] of Object.entries(stances)) (byStance[s] = byStance[s] || []).push(act);
    for (const [s, arr] of Object.entries(byStance)) lines.push('【态势 ' + s + '】' + arr.join('　'));
    lines.push('【态势约束】汇流组（group）的两个源动作必须同态势：全攻或全守，禁一攻一守。');
    lines.push('');
  }
  lines.push('【硬规则】');
  for (const r of (nl.rules || [])) lines.push('· ' + r);
  return lines.join('\n');
}

// ── fewshot 两种形态（复刻 server 各 handler）─────────────────────────
// E1/E2①：只用 f.input（结构化分镜样例）
export function fewshotSb(kb) {
  return (kb.fewshot || []).slice(0, 6).map(f =>
    `--- 样例 ${f.id}（${f.desc || ''}）---\n结构化分镜：\n${f.input}`).join('\n\n');
}
// E2②/E4：输入+输出（最终宏形态）
export function fewshotMacro(kb) {
  return (kb.fewshot || []).slice(0, 6).map(f =>
    `--- 样例 ${f.id}（${f.desc || ''}）---\n输入：\n${f.input}\n输出：\n${f.output}`).join('\n\n');
}

export { buildContractBrief };

// ── 字段覆盖分类：semantic(键名+语义都在) / key(仅键名) / absent(未注入) ──
export function classifyField(text, tokens, semanticTokens = []) {
  const t = String(text || '');
  const hitTokens = tokens.filter(tok => t.includes(tok));
  if (hitTokens.length === 0) return { level: 'absent', hitTokens: [], semHit: [] };
  const semHit = semanticTokens.filter(s => t.includes(s));
  return { level: semHit.length ? 'semantic' : 'key', hitTokens, semHit };
}

// ── live 调用 5010 ───────────────────────────────────────────────────
export async function liveCall(route, body, timeoutMs = 300000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + route, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await r.json();
    return { status: r.status, json, error: null };
  } catch (e) {
    return { status: 0, json: null, error: e.message };
  } finally { clearTimeout(timer); }
}

/** 对一组 check（{id,desc,regex,required,invert}）跑 N 次，返回矩阵行；invert=true 表示「不得出现」 */
export function buildMatrix(checks, outputs) {
  return checks.map(c => {
    const re = new RegExp(c.regex);
    const hits = outputs.map(o => {
      const m = re.test(String(o || ''));
      return c.invert ? !m : m;
    });
    const cnt = hits.filter(Boolean).length;
    const stab = cnt === RUNS ? '3/3 稳定' : cnt === 2 ? '2/3 不稳定' : cnt === 1 ? '1/3 偶发' : '0/3 不产出';
    return { id: c.id, desc: c.desc, required: !!c.required, hits, count: cnt, stability: stab };
  });
}

export async function dumpPrompt(stageKey, system, user) {
  await mkdir(OUTDIR, { recursive: true });
  const body = `===== [${stageKey}] SYSTEM =====\n${system}\n\n===== [${stageKey}] USER =====\n${user}\n`;
  await writeFile(join(OUTDIR, `prompt-${stageKey}.txt`), body, 'utf8');
}

export async function writeResult(name, payload) {
  await mkdir(OUTDIR, { recursive: true });
  await writeFile(join(OUTDIR, `${name}.json`), JSON.stringify(payload, null, 2), 'utf8');
}

/** 门禁：收集失败项，非零即 exit 1 */
export function gate(failures, title) {
  if (failures.length === 0) {
    console.log(`\n✅ [${title}] PASS：所有必需覆盖项 3/3 稳定，无缺失注入。`);
    process.exit(0);
  }
  console.log(`\n❌ [${title}] FAIL（${failures.length} 项）：`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}

// ── 通用编排：加载契约 → 离线捕获覆盖 → live 3x → 矩阵 → 落盘 → 门禁 ──────
export async function loadContract(contractPath) {
  return JSON.parse(await readFile(contractPath, 'utf8'));
}

/** 枚举漂移比对（仅警告，不判失败）：contract.legalValues 与运行时枚举不一致即提示 */
export function enumDriftCheck(contract) {
  const runtime = { sb: SB_IR_ENUMS, macro: MACRO_IR_ENUMS };
  const warns = [];
  for (const [ref, arr] of Object.entries(contract.legalValues || {})) {
    const [ns, key] = ref.split('.');
    const live = runtime[ns]?.[key];
    if (!Array.isArray(live)) continue;
    const a = [...arr].sort().join(',');
    const b = [...live].sort().join(',');
    if (a !== b) warns.push(`枚举漂移 ${ref}：contract 与运行时不一致（以运行时为准）`);
  }
  return warns;
}

/**
 * orchestrate：各端点脚本只提供 capture()/route/body/pick，其余统一走这里。
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.contractPath 契约 JSON 绝对路径
 * @param {()=>Array<{key:string,system:string,user:string}>} o.capture 离线复刻实际发送 prompt
 * @param {string} o.route live 路由
 * @param {object} o.body live 请求体
 * @param {(json:object)=>string} o.pick 从响应取待判文本
 * @param {boolean} [o.requireLlm=true] 是否强制 mode=llm（降级/错误即失败）
 */
export async function orchestrate(o) {
  const { title, contractPath, capture, route, body, pick, requireLlm = true, offline = process.env.R245_OFFLINE === '1' } = o;
  const contract = await loadContract(contractPath);
  const failures = [];
  const notes = [];

  // 1) 离线捕获 + 落盘 + 覆盖分类
  const stages = await capture();
  const coverage = [];
  for (const st of stages) {
    await dumpPrompt(`${contract.endpoint}-${st.key}`, st.system, st.user);
    const text = `${st.system}\n${st.user}`;
    for (const f of (contract.injected?.[st.key] || [])) {
      const c = classifyField(text, f.tokens || [], f.semanticTokens || []);
      coverage.push({ stage: st.key, field: f.field, required: !!f.required, level: c.level, semHit: c.semHit });
      if (f.required && c.level === 'absent') failures.push(`[覆盖] ${st.key}/${f.field} 未注入（必需）`);
    }
  }

  // 枚举漂移仅警告
  for (const w of enumDriftCheck(contract)) notes.push('⚠ ' + w);

  // 2) live 3x（offline 模式跳过，仅做覆盖/装配自检）
  const outputs = [];
  const meta = [];
  let matrix = [];
  if (!offline) {
    console.log(`\n=== ${title} live ${RUNS}x 调用 ${BASE}${route} ===`);
    for (let i = 1; i <= RUNS; i++) {
      const { status, json, error } = await liveCall(route, body);
      if (error || status !== 200 || !json) {
        failures.push(`live 第${i}次失败：status=${status} ${error || ''}`);
        meta.push({ run: i, status, error });
        outputs.push('');
        continue;
      }
      const text = pick(json) || '';
      outputs.push(text);
      meta.push({ run: i, status, mode: json.mode, degraded: json.degraded, llmUsed: json.llmUsed, len: text.length, error: json.error });
      if (requireLlm && json.mode !== 'llm') failures.push(`live 第${i}次 mode=${json.mode}（非 llm，疑似降级：${json.degraded || json.error || ''}）`);
      console.log(`run${i}: mode=${json.mode} len=${text.length}${json.degraded ? ' DEGRADED' : ''}`);
    }

    // 3) 矩阵
    matrix = buildMatrix(contract.outputChecks || [], outputs);
    for (const row of matrix) {
      if (row.required && row.count < RUNS) failures.push(`[稳定性] ${row.id}「${row.desc}」${row.stability}（要求3/3）`);
    }
  }

  // 4) 落盘（offline 自检只覆盖/装配，绝不覆盖 live 的 result.json 与三次原始产物）
  if (!offline) {
    const result = {
      endpoint: contract.endpoint, label: contract.label, route, title,
      capturedStages: stages.map(s => s.key),
      coverage, matrix, meta, notes,
      time: new Date().toISOString(),
      failures,
    };
    await writeResult(`r245-${contract.endpoint}-result`, result);
    // 同时存原始三次产物
    for (let i = 0; i < outputs.length; i++) {
      await writeFile(join(OUTDIR, `r245-${contract.endpoint}-run${i + 1}.txt`), outputs[i], 'utf8');
    }
  }

  // 控制台矩阵
  console.log(`\n--- ${contract.endpoint} 字段覆盖矩阵（输入字段 × ${RUNS}次产出）---`);
  for (const row of matrix) {
    console.log(`  [${row.count}/${RUNS}] ${row.required ? '*' : ' '} ${row.id} ${row.stability} — ${row.desc}`);
  }
  console.log('\n--- 注入覆盖（离线捕获）---');
  for (const c of coverage) console.log(`  [${c.level}] ${c.required ? '*' : ' '} ${c.stage}/${c.field}`);

  gate(failures, title);
}
