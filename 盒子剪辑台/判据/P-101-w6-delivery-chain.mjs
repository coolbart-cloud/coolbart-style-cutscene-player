#!/usr/bin/env node
/**
 * P-101-w6 — 第101轮 W6：投递层（播放投递链 / 旧 LLM 链 / IR 管线）补接确定性后处理
 *
 * 病灶：预设/手写宏走 game.js `_openCutPlayerAndImport` 直接投递播放器，旧 LLM 链走
 *   server.mjs api 成功分支，IR 直出走 macro-ir-pipeline —— 这三条链此前只有 normalizeOrphanLaneLines
 *   /（部分有）walk 三步，缺「默认锚点 / 走镜随行 / 驻留重定时 / 极远景取景」⇒ 锚点交接链在
 *   投递关口断裂：同一宏走生成链与走投递链产物不同。
 * 修法：_nid-group 导出 `applyDefaultAnchors(macroText)`（只对真实角色 id 主体、行内无 anchor=
 *   的 cut/shot 行，按 SHOT_DEFAULT_ANCHOR 补 anchor=，幂等、解析失败原样）；三条链按序接
 *   四步：applyDefaultAnchors → autoFollowWalkCuts → retimeLaneDurations → normalizeExtremeWideFraming。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { applyDefaultAnchors } from '../js/converters/local/_nid-group.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ── A applyDefaultAnchors 夹具行为 ──
const FIX = [
  '[场景]', 'type=town', '',
  '[镜头]',
  '0: cut shot=wide subject=center',
  '4: cut shot=ots subject=A over=B',
  '6: cut shot=close subject=A',
  '7: cut shot=medium subject=B',
  '8: cut shot=close subject=A anchor=hands',
  '9: cut shot=close subject=B anchor=upper', '',
  '[人物A]', 'pos=-8,15,0', '1: nod dur=2', '',
  '[人物B]', 'pos=5,15,0', '1: nod dur=2', '',
].join('\n');
{
  const r = applyDefaultAnchors(FIX);
  const lines = r.text.split('\n');
  ok(lines.includes('0: cut shot=wide subject=center'), 'A1 subject=center（非真实角色）行不动（仍无 anchor=）');
  const l4 = lines.find(l => l.startsWith('4:'));
  const l6 = lines.find(l => l.startsWith('6:'));
  const l7 = lines.find(l => l.startsWith('7:'));
  const l8 = lines.find(l => l.startsWith('8:'));
  ok(/^4: cut shot=ots subject=A over=B anchor=head$/.test(l4), 'A2 ots 行末尾补 anchor=head', l4);
  ok(/^6: cut shot=close subject=A anchor=head$/.test(l6), 'A3 close 行补 anchor=head', l6);
  ok(/^7: cut shot=medium subject=B anchor=upper$/.test(l7), 'A4 medium 行补 anchor=upper', l7);
  ok(/^8: cut shot=close subject=A anchor=hands$/.test(l8), 'A5 已有 anchor=hands 不动（显式优先）', l8);
  ok(/^9: cut shot=close subject=B anchor=upper$/.test(lines.find(l => l.startsWith('9:'))),
    'A6 已有 anchor=upper（=该景别默认）保持原样');
  ok(lines.filter(l => /^\d+(\.\d+)?:\s*nod\b/.test(l)).length === 2 && !lines.some(l => /nod.*anchor=/.test(l)),
    'A7 [人物] 动作行不动（不补 anchor）');
  ok(r.changes.length === 3, 'A8 changes = 3（4/6/7 三行）', String(r.changes.length));
  const r2 = applyDefaultAnchors(r.text);
  ok(r2.text === r.text && r2.changes.length === 0, 'A9 幂等：二次调用逐字节不变、0 改动');
}

// ── B 源码锚：三条投递/转换链的调用顺序 ──
{
  const game = read('js/game.js');
  // W8UI-01 为播放桥增加可选第三参 projectDocument；旧两参调用与函数体内 W6 顺序不变。
  const gStartMatch = game.match(/_openCutPlayerAndImport\(text,\s*triggerBtn(?:,\s*projectDocument\s*=\s*null)?\)\s*\{/);
  const gStart = gStartMatch ? gStartMatch.index : -1;
  const gEnd = game.indexOf("createElement('iframe')", gStart);
  const gSeg = gStart >= 0 && gEnd > gStart ? game.slice(gStart, gEnd) : '';
  const gCalls = ['applyDefaultAnchors(', 'autoFollowWalkCuts(', 'retimeLaneDurations(', 'normalizeExtremeWideFraming('];
  const gIdx = gCalls.map(n => gSeg.indexOf(n));
  ok(gIdx.every(i => i >= 0) && gIdx[1] > gIdx[0] && gIdx[2] > gIdx[1] && gIdx[3] > gIdx[2],
    'B1 game.js _openCutPlayerAndImport：四步按序调用且都在 iframe 投递段之前', JSON.stringify(gIdx));
  ok(/const walked = injectOtsTightWalkIntoMacro\(norm\.text\);/.test(gSeg)
     && gSeg.indexOf('const walked =') < gIdx[0],
    'B1b game.js：四步接在 injectOtsTightWalkIntoMacro 之后');

  // WP16-D：server LLM 链与 IR 管线的文本出口已收口到共享合同执行器；
  // 四步顺序真源迁移到 MACRO_EXIT_PROFILES[profile]，入口判别「已委派对应 profile」。
  const { MACRO_EXIT_PROFILES } = await import('../js/converters/macro-exit-contract.mjs?v=202612292140');
  const orderHas = (profile, seq) => {
    const order = MACRO_EXIT_PROFILES[profile] || [];
    const idx = seq.map((s) => order.indexOf(s));
    return idx.every((i) => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]);
  };
  const fourSteps = ['applyDefaultAnchors', 'autoFollowWalkCuts', 'retimeLaneDurations', 'normalizeExtremeWideFraming'];
  const stepIds = ['default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing'];
  const srv = read('server.mjs');
  ok(/runMacroExitPostProcess\(finalOutput,\s*\{\s*profile:\s*'api-llm'/.test(srv)
     && orderHas('api-llm', [...stepIds, 'post-lint'])
     && srv.indexOf('runMacroExitPostProcess(finalOutput') < srv.indexOf('throw new Error(\'[post-inject lint]'),
    'B2 server.mjs LLM 成功链：委派共享执行器 profile=api-llm，四步按序且先于 post-lint 门禁',
    JSON.stringify(MACRO_EXIT_PROFILES['api-llm']));

  const pipe = read('js/converters/macro-ir-pipeline.js');
  ok(/runMacroExitPostProcess\(macroText,\s*\{\s*profile:\s*'api-ir'/.test(pipe)
     && orderHas('api-ir', ['orphan-lanes', 'default-anchors', 'auto-follow-walk-cuts']),
    'B3 macro-ir-pipeline.js：委派 profile=api-ir，applyDefaultAnchors 在 orphan 之后、walk 随行之前',
    JSON.stringify(MACRO_EXIT_PROFILES['api-ir']));
  ok(fourSteps.length === 4 && stepIds.length === 4, 'B4 四步名单与 profile 步骤 ID 一一对应（数量一致）');
}

// ── C 导入齐全 ──
{
  const four = ['applyDefaultAnchors', 'autoFollowWalkCuts', 'retimeLaneDurations', 'normalizeExtremeWideFraming'];
  const gImport = read('js/game.js').split('\n').find(l => /_nid-group\.mjs/.test(l) && /^import /.test(l)) || '';
  ok(four.every(n => gImport.includes(n)), 'C1 game.js 静态 import 含四函数', gImport.slice(0, 120));
  const exit = read('js/converters/macro-exit-contract.mjs');
  const exHit = exit.indexOf("from './local/_nid-group.mjs");
  const exImp = exHit >= 0 ? exit.slice(Math.max(0, exHit - 500), exHit + 100) : '';
  ok(four.every(n => exImp.includes(n)), 'C2 共享执行器从 _nid-group 静态解构四函数（唯一实现处）', exImp.slice(0, 120).replace(/\n/g, ' '));
  const srv = read('server.mjs');
  ok(/import\s*\{[^}]*runMacroExitPostProcess[^}]*\}\s*from\s*'\.\/js\/converters\/macro-exit-contract\.mjs/.test(srv),
    'C2b server.mjs 静态 import 共享执行器 runMacroExitPostProcess（不再内联 _nid-group 四步）');
  const pipe = read('js/converters/macro-ir-pipeline.js');
  ok(/import\s*\{[^}]*runMacroExitPostProcess[^}]*\}\s*from\s*'\.\/macro-exit-contract\.mjs/.test(pipe),
    'C3 macro-ir-pipeline.js import 共享执行器 runMacroExitPostProcess', pipe.slice(pipe.indexOf('macro-exit-contract'), pipe.indexOf('macro-exit-contract') + 80).replace(/\n/g, ' '));
  const ng = read('js/converters/local/_nid-group.mjs');
  ok(/export function applyDefaultAnchors\(macroText\)/.test(ng), 'C4 _nid-group.mjs 导出 applyDefaultAnchors');
}

// ── D 零回归 ──
{
  const noChar = ['[场景]', 'type=town', '', '[镜头]', '0: cut shot=wide subject=center', '4: cut shot=medium subject=A', ''].join('\n');
  const r = applyDefaultAnchors(noChar);
  ok(r.text === noChar && r.changes.length === 0, 'D1 无角色声明的宏逐字节不变（subject=A 非真实角色不动）');
  const withAnchor = ['[场景]', 'type=town', '', '[镜头]', '4: cut shot=close subject=A anchor=head', '',
    '[人物A]', 'pos=0,15,0', '1: nod dur=1', ''].join('\n');
  const r2 = applyDefaultAnchors(withAnchor);
  ok(r2.text === withAnchor && r2.changes.length === 0, 'D2 已有 anchor= 的宏逐字节不变');
  const bad = '[场景]\n乱码@@\n';
  ok(applyDefaultAnchors(bad).text === bad, 'D3 解析失败/空输入原样返回');
}

console.log(`\nP-101-w6 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
