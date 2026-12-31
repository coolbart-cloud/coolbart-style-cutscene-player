#!/usr/bin/env node
/**
 * P-101-w4 — 第101轮 W4：入口层（宏解析 / lint / IR 归一）严格值与旧 LLM 链接线
 *
 * 病灶：入口不校验 shot= / anchor= 值域（只有 IR 层 validateMacroIR 拦）⇒ 非法景别静默回落
 *   MEDIUM、非法锚点在执行层静默退回默认取景；`shot=two_shot` 这种别名既不是合法大写键也
 *   不在小写宏值里（W1 前），会被误报；旧 LLM 链（server.mjs api 成功分支）缺 W3/W5/W6 三步。
 * 修法：macroCameraWarn 增 shot / anchor 严格归一告警（不合法才告警，合法零告警）；
 *   macro-ir 规则13 改为严格归一（别名→官方小写宏值，非法保留原值交 validateMacroIR 拒）；
 *   lib/cli-core lintMacro 增未知景别 / 未知锚点 error；presets conversation/greeting 的
 *   shot=two_shot 改 shot=medium_wide。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { lintMacro } from '../lib/cli-core.mjs?v=202612292140';
import { normalizeMacroIR, validateMacroIR } from '../js/converters/macro-ir.js?v=202612292140';
import { SHOT_DISTANCE, normalizeShotKeyByTables } from '../js/cinematic-grammar.js?v=202612292140';
import { normalizeShotKeyStrict, SHOT_KEY_TO_MACRO } from '../js/converters/shot-key.js?v=202612292140';
import { conversation } from '../过期/旧预设冗余-20261228/presets/basic/conversation.mjs?v=202612292140';
import { greeting } from '../过期/旧预设冗余-20261228/presets/basic/greeting.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');
const mkMacro = (line) => ['[场景]', 'type=town', '', '[镜头]', line, ''].join('\n');

// ── A parseMacroLanguage 告警（只有非法才告警） ──
{
  const p1 = parseMacroLanguage(mkMacro('1: cut shot=two_shot subject=center'));
  const w1 = p1.warnings || [];
  ok(!w1.some(w => w.key === 'shot' && w.reason === 'invalid'),
    'A1 shot=two_shot（W1 别名）不报 shot invalid 告警', JSON.stringify(w1.map(w => w.key + ':' + w.reason)));
  const p2 = parseMacroLanguage(mkMacro('1: cut shot=不存在xyz subject=A'));
  ok((p2.warnings || []).some(w => w.key === 'shot' && w.reason === 'invalid'),
    "A2 shot=不存在xyz → warnings 含 {key:'shot',reason:'invalid'}", JSON.stringify(p2.warnings));
  const p3 = parseMacroLanguage(mkMacro('1: cut shot=close subject=A anchor=nonsense'));
  ok((p3.warnings || []).some(w => w.key === 'anchor' && w.reason === 'invalid'),
    "A3 anchor=nonsense → warnings 含 {key:'anchor',reason:'invalid'}", JSON.stringify(p3.warnings));
  const p4 = parseMacroLanguage(mkMacro('1: cut shot=close subject=A anchor=head'));
  ok(!('warnings' in p4), 'A4 正常宏不创建 warnings 数组（零回归）');
}

// ── B lintMacro：未知景别/锚点 error；合法值全通过 ──
{
  const e1 = lintMacro(mkMacro('1: cut shot=不存在xyz subject=A'));
  ok(e1.length > 0 && e1.some(x => /未知景别/.test(x)), 'B1 shot=不存在xyz → lint error 含「未知景别」', JSON.stringify(e1));
  const e2 = lintMacro(mkMacro('1: cut shot=close subject=A anchor=xyz'));
  ok(e2.length > 0 && e2.some(x => /未知锚点/.test(x)), 'B2 anchor=xyz → lint error 含「未知锚点」', JSON.stringify(e2));
  const valid = [
    ['shot=two_shot', '1: cut shot=two_shot subject=A'],
    ['shot=CLOSE_UP', '1: cut shot=CLOSE_UP subject=A'],
    ['shot=close', '1: cut shot=close subject=A'],
    ['anchor=head', '1: cut shot=close subject=A anchor=head'],
    ['anchor=头', '1: cut shot=close subject=A anchor=头'],
    ['anchor=头部', '1: cut shot=close subject=A anchor=头部'],
  ];
  for (const [name, line] of valid) {
    const errs = lintMacro(mkMacro(line));
    ok(errs.length === 0, `B 合法值通过 lint：${name}`, JSON.stringify(errs).slice(0, 160));
  }
}

// ── C normalizeMacroIR 规则13 严格归一 ──
{
  const base = () => ({
    scene: { type: 'town' },
    characters: [{ id: 'A', skin: 'hero', position: [0, 15, 0] }],
    camera: [{ type: 'cut', time: 1, subject: 'A' }],
  });
  const ir1 = base(); ir1.camera[0].shotType = 'two_shot';
  const r1 = normalizeMacroIR(ir1);
  ok(r1.ir.camera[0].shotType === 'medium_wide' && r1.notes.some(n => /medium_wide/.test(n)),
    'C1 shotType=two_shot → 归一为 official 小写宏值 medium_wide + note',
    JSON.stringify(r1.ir.camera[0]) + ' | ' + JSON.stringify(r1.notes.slice(0, 2)));
  const ir2 = base(); ir2.camera[0].shotType = '不存在xyz';
  const r2 = normalizeMacroIR(ir2);
  ok(r2.ir.camera[0].shotType === '不存在xyz'
     && r2.notes.some(n => /非法/.test(n) && /拒绝|保留原值/.test(n)),
    'C2 非法 shotType 保留原值 + note「非法…交 validateMacroIR 拒绝」',
    JSON.stringify(r2.ir.camera[0]) + ' | ' + JSON.stringify(r2.notes.slice(0, 2)));
  const v2 = validateMacroIR(r2.ir);
  ok(Array.isArray(v2) && v2.length > 0 && v2.some(x => /非法景别|shotType/.test(x)),
    'C3 validateMacroIR 对非法 shotType 报错非空', JSON.stringify(v2).slice(0, 160));
}

// ── D 预设源码不再写 two_shot，仍过 lint ──
{
  const dir = path.join(ROOT, '过期/旧预设冗余-20261228/presets/basic');
  for (const [name, mod] of [['conversation.mjs', conversation], ['greeting.mjs', greeting]]) {
    const src = fs.readFileSync(path.join(dir, name), 'utf8');
    ok(!/shot=two_shot/.test(src) && /shot=medium_wide/.test(src),
      `D ${name} 源码无 shot=two_shot 且含 shot=medium_wide`);
    ok(typeof mod.macro === 'string' && lintMacro(mod.macro).length === 0,
      `D ${name} 预设宏通过 lintMacro（零 error）`, JSON.stringify(lintMacro(mod.macro || '')).slice(0, 160));
  }
}

// ── E 两套归一实现逐值一致（18 键 + 18 宏值 + 别名/中文） ──
{
  const inputs = [
    ...Object.keys(SHOT_DISTANCE),
    ...new Set(Object.values(SHOT_KEY_TO_MACRO)),
    '特写', '中景', '过肩近景', '远景', '大远景', 'close', 'wide', 'ots', 'ots_wide', 'medium_wide',
  ];
  const diff = inputs.filter(x => normalizeShotKeyByTables(x) !== normalizeShotKeyStrict(x));
  ok(inputs.length >= 40 && diff.length === 0,
    `E1 normalizeShotKeyByTables 与 normalizeShotKeyStrict 逐值一致（${inputs.length} 个输入）`,
    JSON.stringify(diff.map(x => [x, normalizeShotKeyByTables(x), normalizeShotKeyStrict(x)])));
  ok(normalizeShotKeyByTables('不存在xyz') === null && normalizeShotKeyStrict('不存在xyz') === null,
    'E2 未知输入两套均 null');
  ok(inputs.filter(x => !/不存在/.test(x)).every(x => normalizeShotKeyStrict(x) !== null),
    'E3 合法输入无 null（不漏归一）');
}

console.log(`\nP-101-w4 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
