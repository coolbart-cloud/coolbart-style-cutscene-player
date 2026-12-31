#!/usr/bin/env node
/**
 * P-100-w6 — 第100轮 W6：extreme_wide 取景缺省修正（normalizeExtremeWideFraming）
 *
 * A 命中：角色主体的 `cut shot=extreme_wide … view=high` → view=level，lens 保留；
 *   环境空镜（subject=center 等）与非 extreme_wide 不动；已 level/low 不动。
 * B 幂等：二次调用逐字节不变。
 * C 引擎常量零回归：SHOT_HEIGHT_OFFSET.EXTREME_WIDE=2.0、LENS_FEEL.wide_spatial.fov=78
 *   未被改（本单只改生成侧参数，不动全局常量）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeExtremeWideFraming } from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { SHOT_HEIGHT_OFFSET, LENS_FEEL } from '../js/cinematic-grammar.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');

const FIX = [
  '[场景]', 'type=village', '',
  '[镜头]',
  '0: cut shot=extreme_wide subject=A view=high lens=wide_spatial dur=3',   // 命中
  '3: cut shot=extreme_wide subject=center view=high dur=3',                // 不动：无此角色
  '6: cut shot=wide subject=A view=high dur=3',                             // 不动：非 extreme_wide
  '9: cut shot=extreme_wide subject=A view=level dur=3',                    // 不动：已 level
  '12: cut shot=extreme_wide subject=A view=low dur=3',                     // 不动：low
  '', '[人物A]', 'skin=hero pos=-4,15,0', '0: idle dur=3', '',
].join('\n');

// ── A 命中与不动 ──
{
  const r = normalizeExtremeWideFraming(FIX);
  const lines = r.text.split('\n');
  const l0 = lines.find(l => l.startsWith('0: '));
  const l3 = lines.find(l => l.startsWith('3: '));
  ok(/view=level/.test(l0) && /lens=wide_spatial/.test(l0),
    'A1 角色主体 extreme_wide：view=high → level，lens=wide_spatial 保留', l0);
  ok(/view=high/.test(l3), 'A2 环境空镜（subject=center）view=high 不动', l3);
  ok(lines.filter(l => /view=high/.test(l)).length === 2,
    'A3 仅环境空镜与非 extreme_wide 两处保留 high（角色极远景已改）');
  ok(JSON.stringify(r.changes) === JSON.stringify([{ time: '0', subject: 'A' }]),
    'A4 changes 记账正确', JSON.stringify(r.changes));
}

// ── B 幂等 ──
{
  const r1 = normalizeExtremeWideFraming(FIX);
  const r2 = normalizeExtremeWideFraming(r1.text);
  ok(r2.text === r1.text && r2.changes.length === 0, 'B1 二次调用逐字节不变且 0 改动');
  ok(normalizeExtremeWideFraming('').text === '' && normalizeExtremeWideFraming(null).text === null,
    'B2 空输入原样返回');
}

// ── C 引擎常量零回归 ──
{
  ok(SHOT_HEIGHT_OFFSET.EXTREME_WIDE === 2.0, 'C1 SHOT_HEIGHT_OFFSET.EXTREME_WIDE 仍 = 2.0');
  ok(LENS_FEEL.wide_spatial && LENS_FEEL.wide_spatial.fov === 78, 'C2 LENS_FEEL.wide_spatial.fov 仍 = 78');
  const gram = fs.readFileSync(path.join(ROOT, 'js/cinematic-grammar.js'), 'utf8');
  ok(/EXTREME_WIDE: 18,/.test(gram), 'C3 SHOT_DISTANCE.EXTREME_WIDE 仍 = 18');
}

console.log(`\nP-100-w6-ew-framing：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
