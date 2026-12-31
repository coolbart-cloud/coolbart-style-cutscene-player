#!/usr/bin/env node
/**
 * P-106-w1-storyboard-anchor-end
 * 第106轮 W1：故事→分镜 IR / 自由文本 / 本地分镜→宏链路的 anchor_end 往返。
 *
 * 边界：本判据只验证上游契约、文本生成、解析与本地宏翻译；
 * 播放插值由 P-104-w3 与第106轮 W5/W7 覆盖。
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = '?v=202612171230';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

const sbir = await imp('js/converters/storyboard-ir.js');
const ta = await imp('js/translation-agent.js');
const local23 = await imp('js/converters/local/storyboard_to_macro.js');
const { lintMacro } = await imp('lib/cli-core.mjs');

let passN = 0;
let failN = 0;
const ok = (cond, message, detail = '') => {
  if (cond) {
    passN++;
    console.log(`  ✓ ${message}`);
  } else {
    failN++;
    console.log(`  ✗ ${message}${detail ? `  → ${detail}` : ''}`);
  }
};

const baseIR = (shotOverrides = {}) => ({
  scene: { type: 'plains' },
  beats: [{ at: 0, emotion: '平静' }],
  characters: [{
    id: 'A',
    name: '林夏',
    skin: 'hero',
    pos: [0, 15, 0],
    actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }],
  }],
  actions: [],
  subtitles: [],
  shots: [{
    at: 0,
    dur: 3,
    cameraType: 'cut',
    shotType: 'CLOSE_UP',
    subject: 'A',
    anchor: 'head',
    ...shotOverrides,
  }],
});

// ── A. 分镜 IR：一等字段、snake/extras/中文别名归一 ──
{
  const { ir, notes } = sbir.normalizeStoryboardIR(baseIR({
    anchorEnd: '右手',
    extras: { lane: 'L1' },
  }));
  const shot = ir.shots[0] || {};
  ok(shot.anchorEnd === 'right_hand',
    'A1 顶层中文 anchorEnd 归一为 right_hand', JSON.stringify(shot.anchorEnd));
  ok(shot.extras && shot.extras.lane === 'L1' && !('anchor_end' in (shot.extras || {})) && !('anchorEnd' in (shot.extras || {})),
    'A2 归一后保留 lane 且从 extras 摘除 anchorEnd，避免双写', JSON.stringify(shot.extras));
  ok(notes.every(n => !/anchorEnd|anchor_end/.test(n)), 'A3 合法终点不产生丢弃 note', JSON.stringify(notes));

  const snake = sbir.normalizeStoryboardIR(baseIR({
    anchorEnd: undefined,
    anchor_end: 'Left-Hand',
  })).ir.shots[0];
  ok(snake.anchorEnd === 'left_hand', 'A4 兼容 snake_case 与连字符英文别名', JSON.stringify(snake.anchorEnd));

  const fromExtras = sbir.normalizeStoryboardIR(baseIR({
    anchorEnd: undefined,
    extras: { anchor_end: 'hands', copyOf: 'c001' },
  })).ir.shots[0];
  ok(fromExtras.anchorEnd === 'hands' && fromExtras.extras?.copyOf === 'c001',
    'A5 extras.anchor_end 提升为显式字段，其他深参保留', JSON.stringify(fromExtras));
}

// ── B. 非法终点：可修复校验错误，且不渲染成伪合法宏键 ──
{
  const invalid = sbir.irToStoryboardText(baseIR({ anchorEnd: 'not_an_anchor' }));
  ok(invalid.ok === false, 'B1 非法 anchorEnd 中止自由文本渲染', JSON.stringify(invalid.errors));
  ok((invalid.errors || []).some(e => /anchorEnd/.test(e) && /not_an_anchor/.test(e)),
    'B2 错误点名字段与非法值，供 API repair 回灌', JSON.stringify(invalid.errors));

  const normalizedInvalid = sbir.normalizeStoryboardIR(baseIR({ anchorEnd: 'not_an_anchor' })).ir;
  const directErrors = sbir.validateStoryboardIR(normalizedInvalid);
  ok(directErrors.some(e => /anchorEnd/.test(e)), 'B3 validateStoryboardIR 独立返回终点错误', JSON.stringify(directErrors));
}

// ── C. 两种分镜文本渲染：默认自由文本 + 五区块均不重复 ──
{
  const ir = sbir.normalizeStoryboardIR(baseIR({ anchorEnd: 'right_hand' })).ir;
  const freeform = sbir.renderFreeformStoryboard(ir);
  const shotLine = freeform.split('\n').find(l => l.startsWith('镜头1')) || '';
  ok(/anchor=head/.test(shotLine) && /anchor_end=right_hand/.test(shotLine),
    'C1 默认自由文本输出起点与终点', shotLine);

  const blocks = sbir.renderStoryboard(ir);
  const endCount = (blocks.match(/anchor_end=right_hand/g) || []).length;
  ok(endCount === 1, 'C2 五区块只输出一次 anchor_end（extras 不重复透传）', `count=${endCount}`);

  const legacyIR = sbir.normalizeStoryboardIR(baseIR()).ir;
  const legacyText = sbir.renderFreeformStoryboard(legacyIR);
  ok(!/anchor_end=/.test(legacyText), 'C3 无终点时不输出空 anchor_end 键', legacyText);
}

// ── D. 自由文本解析：起点/终点不互吞，deepKeys 与显式字段均可读 ──
{
  const text = sbir.irToStoryboardText(baseIR({ anchorEnd: 'right_hand' })).output;
  const line = text.split('\n').find(l => l.startsWith('镜头1'));
  const parsed = ta.parseShotLine(line);
  ok(parsed && parsed.anchorEnd === 'right_hand',
    'D1 parseShotLine 读回 anchorEnd', JSON.stringify(parsed && parsed.anchorEnd));
  ok(parsed && parsed.deepKeys && parsed.deepKeys.anchor_end === 'right_hand',
    'D2 通用键尾解析保留 anchor_end', JSON.stringify(parsed && parsed.deepKeys));
  ok(parsed && parsed.anchor !== 'right_hand',
    'D3 anchor 正则未把 anchor_end 当成起点', JSON.stringify(parsed && parsed.anchor));

  const cn = ta.parseShotLine('镜头1 (0.0-3.0s)：特写 | 林夏挥手（anchor=头部 终点锚点=右手）');
  ok(cn && cn.anchorEnd === 'right_hand', 'D4 中文「终点锚点=右手」可解析', JSON.stringify(cn && cn.anchorEnd));
}

// ── E. 本地分镜→宏：主相机行落 anchor_end，无终点产物只少该后缀 ──
{
  const legacyInput = '镜头1 (0.0-3.0s)：特写 | 林夏挥手（subject=A anchor=head）';
  const endInput = '镜头1 (0.0-3.0s)：特写 | 林夏挥手（subject=A anchor=head anchor_end=right_hand）';
  const legacyMacro = ta.storyboardToMacro(legacyInput);
  const endMacro = ta.storyboardToMacro(endInput);
  const cameraLine = endMacro.split('\n').find(l => /^\s*[\d.]+:\s*(cut|shot)\b/.test(l));
  ok(!!cameraLine && /anchor=head anchor_end=right_hand/.test(cameraLine),
    'E1 storyboardToMacro 主相机行携带终点', cameraLine || '(无相机行)');

  const stripped = endMacro.replace(/\s+anchor_end=[A-Za-z0-9_-]+/g, '');
  ok(stripped === legacyMacro,
    'E2 新增终点不改变其他动作/相机规划字节（仅追加该后缀）',
    `\n--- legacy ---\n${legacyMacro}\n--- stripped ---\n${stripped}`);

  const local = local23.storyboard_to_macro(endInput);
  ok(local.ok && /anchor_end=right_hand/.test(local.output || ''),
    'E3 本地 storyboard_to_macro 后处理后仍保留 anchor_end',
    local.ok ? '' : JSON.stringify(local.errors));

  const badMacro = ta.storyboardToMacro(
    '镜头1 (0.0-3.0s)：特写 | 林夏挥手（subject=A anchor=head anchor_end=nonsense）');
  const lintErrors = lintMacro(badMacro);
  ok(lintErrors.some(e => /终点锚点/.test(e) && /nonsense/.test(e)),
    'E4 非法终点进入宏 lint，而不是被静默当成合法锚点', JSON.stringify(lintErrors));
}

// ── F. API 提示词交接：硬规则与管线确实引用 ──
{
  ok(sbir.SB_IR_HARD_RULES.some(r => /anchorEnd/.test(r) && /anchor_end/.test(r)),
    'F1 SB_IR_HARD_RULES 同时说明 API 字段 anchorEnd 与宏键 anchor_end');
  const pipelineSource = fs.readFileSync(
    path.join(ROOT, 'js/converters/storyboard-ir-pipeline.js'), 'utf8');
  ok(/SB_IR_HARD_RULES/.test(pipelineSource) && /anchorEnd/.test(pipelineSource),
    'F2 故事→分镜 API 管线注入硬规则且源码包含终点字段交接');
}

console.log(`\nP-106-w1 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
