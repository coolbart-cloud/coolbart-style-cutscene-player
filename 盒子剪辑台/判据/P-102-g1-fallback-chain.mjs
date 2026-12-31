#!/usr/bin/env node
/**
 * P-102-g1 — 第102轮 G1：降级链补接确定性四步（server.mjs:runFallback）
 *
 * 病灶：runFallback 的 to==='macro' try 块只有三步（annotate → injectGroupCopies →
 *   normalizeOrphanLaneLines），漏接第101轮 W6 的四步后处理（applyDefaultAnchors →
 *   autoFollowWalkCuts → retimeLaneDurations → normalizeExtremeWideFraming），
 *   导致 LLM 失败/llm:false 走 /api/convert 降级时产物缺默认锚点、走镜不随行、
 *   组窗副本驻留不对齐、极远景俯视取景。
 * 修法：顶部 import 补齐四函数；runFallback try 块在 normalizeOrphanLaneLines 后、
 *   lintMacro(injected) 之前按序调用四步（与成功链同源同序）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines,
  applyDefaultAnchors, autoFollowWalkCuts, retimeLaneDurations, normalizeExtremeWideFraming }
  from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { lintMacro } from '../lib/cli-core.mjs?v=202612292140';
import * as ngMod from '../js/converters/local/_nid-group.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 四函数名单从产品模块导出派生（单一真源，不手抄第二份清单）。
const FOUR = Object.keys(ngMod).filter(n => /^(applyDefaultAnchors|autoFollowWalkCuts|retimeLaneDurations|normalizeExtremeWideFraming)$/.test(n));

// ── A 源码锚（不依赖行号） ──
// WP16-D：降级链内联串收口到共享出口合同执行器（profile='api-fallback'）。
// 锚点迁移：server.runFallback 必须委派执行器；三步+四步+lint 的顺序真源在 MACRO_EXIT_PROFILES/执行器 switch。
{
  const srv = read('server.mjs');
  const exit = read('js/converters/macro-exit-contract.mjs');
  ok(FOUR.length === 4, 'A0b _nid-group.mjs 导出了全部四函数（名单自导出派生）', FOUR.join(','));
  const exitImpIdx = exit.indexOf("from './local/_nid-group.mjs");
  const impBlock = exitImpIdx >= 0 ? exit.slice(Math.max(0, exitImpIdx - 500), exitImpIdx + 40) : '';
  ok(exitImpIdx >= 0 && FOUR.every(n => impBlock.includes(n)),
    'A1 共享执行器顶部 import 含四函数（唯一实现处）',
    FOUR.filter(n => !impBlock.includes(n)).join(','));
  ok(/import\s*\{[^}]*runMacroExitPostProcess[^}]*\}\s*from\s*'\.\/js\/converters\/macro-exit-contract\.mjs/.test(srv),
    'A1b server.mjs 静态 import 共享执行器 runMacroExitPostProcess（不再内联 _nid-group 四步）');

  // runFallback 函数体切片（从函数声明到返回对象之前）
  const fnStart = srv.indexOf('function runFallback(');
  const fnEnd = fnStart >= 0 ? srv.indexOf('return {\n    output,', fnStart) : -1;
  const body = fnStart >= 0 && fnEnd > fnStart ? srv.slice(fnStart, fnEnd) : '';
  ok(body.length > 200, 'A2 定位 runFallback 函数体（不依赖行号）', String(body.length));

  ok(/runMacroExitPostProcess\(output,\s*\{\s*profile:\s*'api-fallback'\s*\}\)/.test(body),
    'A3 runFallback 委派共享执行器 profile=api-fallback');
  const { MACRO_EXIT_PROFILES } = await import('../js/converters/macro-exit-contract.mjs?v=202612292140');
  const order = MACRO_EXIT_PROFILES['api-fallback'] || [];
  const seq = ['normalize-scene-type', 'dialogue-carriers', 'annotate-nids', 'inject-group-copies',
    'camera-coverage', 'orphan-lanes', 'default-anchors', 'auto-follow-walk-cuts',
    'retime-lane-durations', 'extreme-wide-framing', 'post-lint'];
  ok(seq.every((s) => order.includes(s)),
    'A4 api-fallback profile 含三步/四步/lint 全部步骤',
    seq.filter((s) => !order.includes(s)).join(' | '));
  const idxs = seq.map((s) => order.indexOf(s));
  ok(idxs.every((v, i) => i === 0 || v > idxs[i - 1]),
    'A5 步骤按序：场景归一 → 对白承载 → nid/group/覆盖/孤lane → 四步 → post-lint', JSON.stringify(idxs));
  const orphanAt = order.indexOf('orphan-lanes');
  const lintAt = order.indexOf('post-lint');
  ok(order.indexOf('default-anchors') > orphanAt && order.indexOf('retime-lane-durations') > orphanAt
     && order.indexOf('extreme-wide-framing') > orphanAt && order.indexOf('extreme-wide-framing') < lintAt,
    'A6 四步严格位于 orphan-lanes 之后且早于 post-lint');
  const switchCalls = ['annotateMacroWithNids', 'injectGroupCopiesIntoMacro', 'normalizeOrphanLaneLines',
    'applyDefaultAnchors', 'autoFollowWalkCuts', 'retimeLaneDurations', 'normalizeExtremeWideFraming', 'lintMacro']
    .filter((fn) => !new RegExp(`\\b${fn}\\(`).test(exit));
  ok(switchCalls.length === 0, 'A7 执行器 switch 实际调用三步+四步+lintMacro 全部函数', switchCalls.join(','));
  ok(/runMacroExitPostProcess\(finalOutput,\s*\{\s*profile:\s*'api-llm'/.test(srv),
    'A8 LLM 成功链同样委派执行器（profile=api-llm，补齐对白承载与机位覆盖）');
}

// ── B 行为：同一链真跑夹具（三步 + 四步） ──
const chain = (text) => {
  let t = annotateMacroWithNids(text);
  t = injectGroupCopiesIntoMacro(t);
  t = normalizeOrphanLaneLines(t).text;
  t = applyDefaultAnchors(t).text;
  t = autoFollowWalkCuts(t).text;
  t = retimeLaneDurations(t).text;
  t = normalizeExtremeWideFraming(t).text;
  return t;
};
{
  const FIX = [
    '[场景]', 'type=town', '',
    '[镜头]',
    '0.5: cut shot=medium subject=A dur=2',
    '4.5: cut shot=extreme_wide subject=A view=high dur=2',
    '7.5: cut shot=medium subject=A copyOf=n001 lane=3 dur=3',
    '8.5: cut shot=wide subject=center dur=1', '',
    '[人物A]', 'pos=-3,15,0', '0.5: walk path=-3,15,0;3,15,0 dur=3', '',
  ].join('\n');
  const out = chain(FIX);
  const lines = out.split('\n');
  const l1 = lines.find(l => l.startsWith('0.5:'));
  ok(l1 && /\banchor=upper\b/.test(l1), 'B1 medium 角色行补默认锚点 anchor=upper', l1);
  ok(l1 && /\brelation=follows\b/.test(l1), 'B2 walk 期间的静态 cut 行补 relation=follows（走镜随行）', l1);
  const l2 = lines.find(l => l.startsWith('4.5:'));
  ok(l2 && /\bview=level\b/.test(l2) && !/\bview=high\b/.test(l2), 'B3 extreme_wide 角色行 view=high→level', l2);
  ok(l2 && /\banchor=full\b/.test(l2), 'B4 extreme_wide 行补默认锚点 anchor=full', l2);
  const l3 = lines.find(l => l.startsWith('7.5:'));
  ok(l3 && /\bdur=1\b/.test(l3) && /\banchor=upper\b/.test(l3), 'B5 副本行 dur=3→1（夹到下一相机事件 8.5）+ 默认锚点', l3);
  ok(l3 && /\bcopyOf=n001\b/.test(l3) && /\blane=3\b/.test(l3), 'B6 副本 copyOf/lane 保留');
  ok(lintMacro(out).length === 0, 'B7 降级链产物 lintMacro 0 error', JSON.stringify(lintMacro(out).slice(0, 2)));
  // 幂等
  const out2 = chain(out);
  ok(out2 === out, 'B8 二次运行整链逐字节不变（幂等）');
}

// ── C 零回归 ──
{
  const noChar = ['[场景]', 'type=town', '', '[镜头]', '0: cut shot=wide subject=center dur=2', '3: cut shot=medium subject=center dur=2', ''].join('\n');
  const out = chain(noChar);
  ok(out === noChar, 'C1 无角色环境镜宏四步前后逐字节不变');
  ok(applyDefaultAnchors(noChar).changes.length === 0, 'C2 无角色宏 applyDefaultAnchors 0 改动');
  const empty = '';
  ok(applyDefaultAnchors(empty).text === '' && autoFollowWalkCuts(empty).text === '' &&
     normalizeExtremeWideFraming(empty).text === '' && retimeLaneDurations(empty).text === '',
    'C3 空输入四步均原样返回');
}

console.log(`\nP-102-g1 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
