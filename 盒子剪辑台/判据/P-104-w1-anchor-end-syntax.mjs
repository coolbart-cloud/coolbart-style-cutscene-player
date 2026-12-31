#!/usr/bin/env node
/**
 * P-104-w1-anchor-end-syntax — 第104轮 W1：同镜锚点滑动终点 anchor_end 的
 * 解析 / 归一 / 告警 / lint / 序列化往返 / 编译透传 / IR 门禁。
 *
 * 口径（用户 2026-12-17 拍板）：两锚点、cut/shot 先行。
 *   起点 = 既有 anchor（缺省由投递链补景别默认）；终点 = 新增 anchor_end=<id>。
 *   缺省（无 anchor_end）时解析/序列化/编译行为与第103轮逐字节一致（零回归）。
 *
 * 本判据只覆盖文本与 IR 层；插值数学见 P-104-w3，Node/UI 见 P-104-w2。
 * sideEffect: none。纯 Node 离线。
 */
import { parseMacroLanguage, macroToLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { lintMacro } from '../lib/cli-core.mjs?v=202612292140';
import { normalizeMacroIR, validateMacroIR } from '../js/converters/macro-ir.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const mkMacro = (lines) => ['[场景]', 'type=town', '', '[镜头]', ...(Array.isArray(lines) ? lines : [lines]), ''].join('\n');
const camOf = (text) => parseMacroLanguage(mkMacro(text)).camera[0] || {};

// ═══ A 解析与归一（与起点同一 anchor-key 单一出口） ═══
{
  const cases = [
    ['anchor_end=头', 'head'],
    ['anchor_end=HEAD', 'head'],
    ['anchor_end=Right-Hand', 'right_hand'],
    ['anchor_end=右手', 'right_hand'],
    ['anchor_end=hands', 'hands'],
  ];
  for (const [tok, expect] of cases) {
    const c = camOf(`1: cut shot=close subject=A anchor=head ${tok} dur=3`);
    ok(c.anchorEnd === expect, `A1 ${tok} → ${expect}`, `actual=${JSON.stringify(c.anchorEnd)}`);
  }
  // 关键：anchor= 正则不得吞掉 anchor_end（下划线不是 =）
  const both = camOf('1: cut shot=close subject=A anchor=head anchor_end=hands dur=3');
  ok(both.anchor === 'head' && both.anchorEnd === 'hands',
    'A2 起点与终点同时解析且互不串值', JSON.stringify({ a: both.anchor, e: both.anchorEnd }));

  const bad = parseMacroLanguage(mkMacro('1: cut shot=close subject=A anchor=head anchor_end=nonsense dur=3'));
  const c0 = (bad.camera || [])[0] || {};
  ok(c0.anchorEnd === 'nonsense', 'A3 非法终点保留原文（不静默丢弃）', String(c0.anchorEnd));
  ok((bad.warnings || []).some(w => w.key === 'anchorEnd' && w.reason === 'invalid'),
    'A4 非法终点产生 anchorEnd:invalid 告警', JSON.stringify(bad.warnings));
}

// ═══ B lint（CLI 同一值域） ═══
{
  const errs = lintMacro(mkMacro('1: cut shot=close subject=A anchor=head anchor_end=nonsense dur=3'));
  ok(errs.some(e => /终点锚点/.test(e) && /nonsense/.test(e)),
    'B1 lint 对非法 anchor_end 报「未知终点锚点」', JSON.stringify(errs));
  const okErrs = lintMacro(mkMacro('1: cut shot=close subject=A anchor=头 anchor_end=右手 dur=3'));
  ok(okErrs.length === 0, 'B2 合法中文起点+终点零 error', JSON.stringify(okErrs).slice(0, 160));
}

// ═══ C 序列化往返与缺省零回归 ═══
{
  const src = '1: cut shot=close subject=A dur=3 anchor=head anchor_end=right_hand';
  const parsed = parseMacroLanguage(mkMacro([src]));
  const out = macroToLanguage(parsed);
  const line = out.split('\n').find(l => l.startsWith('1:')) || '';
  ok(/anchor=head anchor_end=right_hand/.test(line),
    'C1 序列化在起点后稳定输出 anchor_end', line);
  const again = parseMacroLanguage(mkMacro([line]));
  const c = (again.camera || [])[0] || {};
  ok(c.anchor === 'head' && c.anchorEnd === 'right_hand', 'C2 二次解析幂等');

  // 缺省：旧宏不出现 anchor_end，且字段顺序与第103轮逐字节一致
  const legacy = '1: cut shot=close subject=A dur=2 anchor=head';
  const outLegacy = macroToLanguage(parseMacroLanguage(mkMacro([legacy])));
  const ll = outLegacy.split('\n').find(l => l.startsWith('1:')) || '';
  ok(ll === legacy, 'C3 无终点宏序列化逐字节不变（零回归）', ll);
  ok(!/anchor_end=/.test(outLegacy), 'C4 缺省不写出空 anchor_end 键');
}

// ═══ D 编译事件透传（cut + setup/shot） ═══
{
  const tlCut = macroToTimeline(parseMacroLanguage(
    mkMacro(['1: cut shot=close subject=A anchor=head anchor_end=hands dur=3'])));
  const cutEv = tlCut.find(e => e.action && e.action.type === 'camera_cut');
  ok(cutEv && cutEv.action.anchor === 'head' && cutEv.action.anchorEnd === 'hands',
    'D1 camera_cut 事件携带 anchor/anchorEnd',
    JSON.stringify(cutEv && [cutEv.action.anchor, cutEv.action.anchorEnd]));

  const tlShot = macroToTimeline(parseMacroLanguage(
    mkMacro(['1: shot shot=close subject=A anchor=head anchor_end=hands dur=3'])));
  const setupEv = tlShot.find(e => e.action && e.action.type === 'camera_setup');
  ok(setupEv && setupEv.action.anchorEnd === 'hands',
    'D2 shot 编译为 camera_setup 且携带 anchorEnd',
    JSON.stringify(setupEv && setupEv.action.anchorEnd));

  const tlNone = macroToTimeline(parseMacroLanguage(
    mkMacro(['1: cut shot=close subject=A anchor=head dur=2'])));
  const noneEv = tlNone.find(e => e.action && e.action.type === 'camera_cut');
  ok(noneEv && noneEv.action.anchorEnd === null,
    'D3 无终点时编译事件显式 anchorEnd=null（执行层靠键存在区分 seek 残留）',
    String(noneEv && noneEv.action.anchorEnd));
}

// ═══ E IR 归一与校验 ═══
{
  const { ir } = normalizeMacroIR({
    scene: { type: 'town' },
    characters: [{ id: 'A', skin: 'steve', position: [0, 15, 0], actions: [] }],
    camera: [{ type: 'cut', time: 1, anchor: 'HEAD', anchorEnd: 'Right-Hand' }],
  });
  ok(ir.camera[0].anchor === 'head' && ir.camera[0].anchorEnd === 'right_hand',
    'E1 normalizeMacroIR 归一起点与终点', JSON.stringify(ir.camera[0]));

  const { ir: badIr } = normalizeMacroIR({
    scene: { type: 'town' },
    characters: [{ id: 'A', skin: 'steve', position: [0, 15, 0], actions: [] }],
    camera: [{ type: 'cut', time: 1, anchorEnd: 'nonsense' }],
  });
  ok(!('anchorEnd' in badIr.camera[0]), 'E2 非法终点在 normalize 阶段被删除（不送下游）',
    JSON.stringify(badIr.camera[0]));

  const errs = validateMacroIR({
    characters: [{ id: 'A', skin: 'steve', position: [0, 15, 0], actions: [] }],
    camera: [{ type: 'cut', time: 1, anchorEnd: 'nonsense' }],
  });
  ok(errs.some(e => /anchorEnd/.test(e)), 'E3 validateMacroIR 对非法终点报错', JSON.stringify(errs));
}

console.log(`\nP-104-w1 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
