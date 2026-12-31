#!/usr/bin/env node
/**
 * _calibrate-96-coverage.mjs — 覆盖切片预设表校准回路（第96轮 W3-F · 工单 §3.2）
 *
 * 用途回答「本地非 API 的预设从哪来」：预设表不是拍脑袋数字——它必须与 W3 写进
 * API prompt 的文本逐字同源（coveragePromptTable()），而 API（LLM）的真实回答
 * 就是这张表的校准证据。分歧若是系统性（LLM 一律选 k±1 / 景别顺序不同）→
 * 审查 COVERAGE_POLICY 或澄清规则 14 文本，然后同步更新 P-96-w3 判据表快照。
 * 数值只经本回路 + 判据变更，不随手工改。
 *
 * 用法：
 *   1) 有 LLM 配置时（环境变量，与 server.mjs 同源 makePipelineLlmInvoke）：
 *        node 判据/_calibrate-96-coverage.mjs --live
 *      对样例故事逐个跑 API 1→2，抽出 extras.coverIndex/coverTotal 与 planActionCoverage 比对。
 *   2) 无 LLM 时：读取录制样本 判据/基准/COVERAGE-96-llm-samples.json
 *      （格式：[{ "story": "...", "ir": {...} }, ...]；录法：--live 一轮的 raw IR 落盘）。
 *        node 判据/_calibrate-96-coverage.mjs
 *   3) 无样本文件：打印当前预设表快照（供人审），退出码 0。
 *
 * 本脚本只读产物，不改产品代码（W3-F 契约）。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SAMPLES = path.join(import.meta.dirname, '基准', 'COVERAGE-96-llm-samples.json');

const { planActionCoverage, coveragePromptTable, sliceMin, isSliceable } =
  await import(pathToFileURL(path.join(ROOT, 'js', 'action-coverage.js')));

/** 从 IR 抽出覆盖组：[{charIndex, type, k, slices:[{index,dur,at}]}] */
function extractCoverGroups(ir) {
  const groups = new Map();
  const collect = (list, ci) => {
    for (const a of (list || [])) {
      const ex = a && a.extras;
      if (!ex || !(Number.isFinite(ex.coverTotal) && ex.coverTotal >= 2)) continue;
      const key = `${ci}|${a.actionType}|${ex.coverTotal}`;
      if (!groups.has(key)) groups.set(key, { charIndex: ci, type: a.actionType, k: ex.coverTotal, slices: [] });
      groups.get(key).slices.push({ index: ex.coverIndex, dur: a.dur, at: a.at });
    }
  };
  (ir.characters || []).forEach((c, ci) => collect(c.actions, ci));
  (ir.actions || []).forEach(a => collect([a], a._charIndex != null ? a._charIndex : '?'));
  return [...groups.values()];
}

function compareGroup(g) {
  const plan = planActionCoverage(g.type, g.slices.reduce((n, s) => n + (s.dur || 0), 0));
  const diffs = [];
  if (plan.k !== g.k) diffs.push(`k: 预设 ${plan.k} vs LLM ${g.k}`);
  const pDur = plan.slices.map(s => s.dur).sort().join(',');
  const lDur = g.slices.map(s => s.dur).sort((a, b) => a - b).join(',');
  if (pDur !== lDur) diffs.push(`片长: 预设 [${pDur}] vs LLM [${lDur}]`);
  return { type: g.type, k: g.k, diffs };
}

async function main() {
  console.log('== 覆盖切片预设表快照（coveragePromptTable）==');
  console.log(coveragePromptTable());
  let samples = null;
  if (process.argv.includes('--live')) {
    // 真实 LLM 通道：需环境变量提供 LLM 配置（与 server.mjs 同源）。未配置则退出并如实说明。
    let invoke = null;
    try {
      const mod = await import(pathToFileURL(path.join(ROOT, 'server.mjs'))).catch(() => null);
      if (mod && typeof mod.makePipelineLlmInvoke === 'function') {
        invoke = mod.makePipelineLlmInvoke('storyboard-ir');
      }
    } catch { /* 无 server 导出 → 走录制样本 */ }
    if (!invoke) {
      console.log('\n[LIVE] 未找到可用 LLM 配置（makePipelineLlmInvoke 不可用）——请改用录制样本或配置环境变量后重试。');
      process.exit(0);
    }
    const { runStoryboardIrPipeline } = await import(pathToFileURL(path.join(ROOT, 'js', 'converters', 'storyboard-ir-pipeline.js')));
    const stories = [
      '英雄持续5秒挥手。',
      '英雄持续2秒向守卫发起攻击。',
      '英雄持续8秒环顾四周，警惕敌人的动向。',
    ];
    samples = [];
    for (const story of stories) {
      const r = await runStoryboardIrPipeline({ story, llmInvoke: invoke });
      samples.push({ story, ir: r.ir });
    }
    fs.mkdirSync(path.dirname(SAMPLES), { recursive: true });
    fs.writeFileSync(SAMPLES, JSON.stringify(samples, null, 2));
    console.log(`\n[LIVE] 已录制 ${samples.length} 条样本 → ${path.relative(ROOT, SAMPLES)}`);
  } else if (fs.existsSync(SAMPLES)) {
    samples = JSON.parse(fs.readFileSync(SAMPLES, 'utf8'));
  } else {
    console.log('\n（无录制样本：判据/基准/COVERAGE-96-llm-samples.json 不存在。');
    console.log('  真实校准待有 LLM 配置时执行：node 判据/_calibrate-96-coverage.mjs --live）');
    process.exit(0);
  }

  // 比对
  let total = 0, agree = 0;
  const patterns = new Map();
  for (const { story, ir } of samples) {
    for (const g of extractCoverGroups(ir)) {
      total++;
      const r = compareGroup(g);
      if (r.diffs.length === 0) agree++;
      else for (const d of r.diffs) patterns.set(d.split(':')[0], (patterns.get(d.split(':')[0]) || 0) + 1);
      console.log(`[${agree === total ? '一致' : '分歧'}] 「${story.slice(0, 18)}…」 ${g.type} k=${g.k}${r.diffs.length ? ' ← ' + r.diffs.join('；') : ''}`);
    }
  }
  console.log(`\n汇总：一致 ${agree}/${total}` + (patterns.size ? `；分歧模式：${[...patterns.entries()].map(([k, n]) => `${k}×${n}`).join('、')}` : '（无系统性分歧）'));
  if (total === 0) console.log('（样本里没有带 cover 标记的动作组——LLM 未采用覆盖式拍法，见规则 14 的服从性风险）');
}

main().catch(e => { console.error('校准脚本异常：', e.message); process.exit(1); });
