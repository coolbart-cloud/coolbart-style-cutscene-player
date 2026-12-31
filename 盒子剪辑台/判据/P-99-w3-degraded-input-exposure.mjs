#!/usr/bin/env node
/**
 * P-99-w3 — 第99轮 W3：2→3 退化输入检测与降级状态前端持久暴露
 *
 * A 纯函数 auditStoryboardInput：退化样本（39 镜/36 过肩）命中 OTS_SATURATION；阈值边界
 *   （10 镜/6 过肩=0.6 命中；12 镜/6 过肩=0.5 不命中）；正常 3 镜/1 过肩不命中；空串不抛错。
 * B 服务端接线：server.mjs 导入审计函数、handleStoryboardToMacro 调用并 push input_quality、
 *   响应带 inputQuality/inputWarnings（≥4 处）、node --check 通过。
 * C 前端：index.html 告警条节点、styles/main.css 样式、game.js 持久告警与 inputWarnings 渲染、
 *   api/storyboard_to_macro.js inputWarnings 透传（≥3 处）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import {
  auditStoryboardInput, STORYBOARD_QUALITY_CODES, STORYBOARD_QUALITY_THRESHOLDS,
} from '../js/converters/storyboard-quality-audit.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const ROOT = path.resolve(import.meta.dirname, '..');

const mkShots = (n, otsN) => Array.from({ length: n }, (_, i) =>
  i < otsN
    ? `镜头${i + 1} (${i * 5}.0-${i * 5 + 5}.0s)：过肩镜头·平视 | 距离2.6 | 台词${i + 1} → 固定机位（subject=A over=B）`
    : `镜头${i + 1} (${i * 5}.0-${i * 5 + 5}.0s)：中景·平视 | 距离5 | 画面${i + 1} → 固定机位`
).join('\n');

// ── A 纯函数 ──
{
  const deg = auditStoryboardInput(mkShots(39, 36));
  ok(deg.shots === 39 && deg.ots === 36 && deg.otsRatio === 0.92, `A1 退化样本统计 39/36/0.92（实得 ${deg.shots}/${deg.ots}/${deg.otsRatio}）`);
  ok(deg.degraded === true && deg.warnings.length === 1 && deg.warnings[0].code === STORYBOARD_QUALITY_CODES.OTS_SATURATION,
    'A2 退化样本命中 OTS_SATURATION 告警');
  ok(deg.warnings[0].detail.includes('过肩') && deg.warnings[0].detail.includes('疑似上游本地降级产物'),
    'A3 告警文案含过肩占比与降级提示');
  const edge = auditStoryboardInput(mkShots(10, 6));
  ok(edge.otsRatio === 0.6 && edge.degraded === true, 'A4 阈值边界 10 镜/6 过肩（0.6）命中告警');
  const below = auditStoryboardInput(mkShots(12, 6));
  ok(below.otsRatio === 0.5 && below.degraded === false, 'A5 12 镜/6 过肩（0.5）不命中');
  const normal = auditStoryboardInput(mkShots(3, 1));
  ok(normal.shots === 3 && normal.ots === 1 && normal.degraded === false && normal.warnings.length === 0, 'A6 正常 3 镜/1 过肩零告警');
  const empty = auditStoryboardInput('');
  ok(empty.shots === 0 && empty.ots === 0 && empty.otsRatio === 0 && empty.degraded === false, 'A7 空串不抛错且零告警');
  ok(STORYBOARD_QUALITY_THRESHOLDS.minShots === 10 && STORYBOARD_QUALITY_THRESHOLDS.maxOtsRatio === 0.6, 'A8 阈值常量 10 / 0.6');
}

// ── B 服务端接线 ──
{
  const server = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
  ok(/import \{ auditStoryboardInput \} from '\.\/js\/converters\/storyboard-quality-audit\.mjs/.test(server), 'B1 server 导入 auditStoryboardInput');
  ok(server.includes('const inputQuality = auditStoryboardInput(storyboard);'), 'B2 2→3 handler 调用输入审计');
  ok(server.includes("push('input_quality'") && /push\('input_quality', '输入分镜退化审计'/.test(server), 'B3 trace 增 input_quality 步骤');
  const cnt = (server.match(/inputQuality, inputWarnings: inputQuality\.warnings/g) || []).length;
  ok(cnt >= 4, `B4 2→3 四类返回均带 inputQuality/inputWarnings（实得 ${cnt} 处）`);
  const r = cp.spawnSync(process.execPath, ['--check', path.join(ROOT, 'server.mjs')], { encoding: 'utf8' });
  ok(r.status === 0, 'B5 node --check server.mjs 通过');
}

// ── C 前端与 API 封装 ──
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  const game = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
  const api = fs.readFileSync(path.join(ROOT, 'js/converters/api/storyboard_to_macro.js'), 'utf8');
  ok(html.includes('id="storyboardDegradedNotice"') && html.includes('class="window-quality-notice"'), 'C1 index.html 告警条节点存在');
  ok(/\.window-quality-notice\s*\{/.test(css), 'C2 main.css 告警条样式存在');
  ok(game.includes('_setWindow2Notice') && game.includes('_initQualityNotices'), 'C3 game.js 告警条方法存在');
  ok(game.includes("为降级产物（${flow}${stage ? ' ' + stage : ''} 未通过校验${rounds}，已降级本地规则引擎）") && game.includes("const flow = to === 2 ? '1→2 API'"), 'C4 1→2 degraded 时设置持久告警文案');
  ok(/storyboardInput'\);\s*\n\s*if \(sb\) sb\.addEventListener\('input'/.test(game), 'C5 编辑窗口2（input）清除告警');
  ok(game.includes('输入分镜告警') && game.includes('reasoning.inputWarnings'), 'C6 推理面板渲染 inputWarnings');
  // C9（第99轮浏览器实测回归）：result 声明在 try 块内，块外引用 result.degraded 会抛 ReferenceError
  //   导致 _renderReasoning 不执行。降级标记必须提为块外变量（lastDegraded）。
  ok(game.includes('let lastDegraded = false;') && game.includes('if (lastDegraded) {')
    && !/if \(result\.degraded === true\) \{\s*\n\s*const why = result\.degradedReason/.test(game),
    'C9 降级标记提为块外变量（result 不跨 try 块作用域引用，防 ReferenceError）');
  ok((api.match(/inputWarnings/g) || []).length >= 5, `C7 api 封装透传 inputWarnings（${(api.match(/inputWarnings/g) || []).length} 处）`);
  const auditFile = path.join(ROOT, 'js/converters/storyboard-quality-audit.mjs');
  ok(fs.existsSync(auditFile), 'C8 审计模块文件存在');
}

console.log(`\nP-99-w3: 通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
