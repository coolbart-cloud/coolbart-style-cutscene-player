#!/usr/bin/env node
/**
 * P29-dup-char-import.mjs — 人物级去重合并判据（第29轮·F1）。
 *
 * 病灶（第29轮盘查实证）：
 *   parseMacroLanguage 对每个 [人物X] 段头无条件 push 新角色，无同 id 去重、无告警。
 *   实测重复 [人物A] 段 → characters = [A, B, A] ⇒ importMacroLanguage 建出双轨同 id：
 *   小地图按 track 渲染出双套图标/双 tab；EDIT_CHARS 按 track.id 键控，两轨 skin 不同时
 *   每次 sync 反复「皮肤变了→重建替身」（remove+new）；播放态同 id spawn 替换式，
 *   出生位被后一个 spawn 覆盖（人物跳位）。
 *
 * 修法（macro-system.js parseMacroLanguage）：
 *   重复段头合并进首段：首段声明 skin/pos/visible/garment/outfit 为准（人物身份），
 *   重复段仅并入 actions；段头重复进 macro.warnings（reason=duplicate-char）。
 *   为什么不选 claimId 改名：改名新建第 4 条轨，重复模型换个 id 依然在场。
 *
 * 零回归锚：无告警宏不带 warnings 键（pushMacroWarning 按需创建，既有口径）。
 */
import { parseMacroLanguage, macroToLanguage } from '../js/macro-system.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const DUP = `[场景]
type=plains

[人物A]
skin=hero pos=0,0,0
0: wave dur=2

[人物B]
skin=villager pos=3,0,0 visible=false
0.5: bow dur=2

[人物A]
skin=king pos=-4,0,0
1: talk dur=3`;

console.log('── A 组 重复段合并 ──────────────────────────');
{
  const m = parseMacroLanguage(DUP);
  ok(m.characters.length === 2, 'A1 重复段合并后角色数=2（此前 3）',
    '实际 ' + m.characters.length);
  ok(m.characters.map(c => c.id).join(',') === 'A,B', 'A2 id 列表无重复 [A,B]',
    '实际 ' + m.characters.map(c => c.id).join(','));
  const a = m.characters[0];
  ok(a.skin === 'hero', 'A3 首段 skin 为准（重复段的 skin=king 不覆盖）',
    '实际 ' + a.skin);
  ok(JSON.stringify(a.position) === '[0,0,0]', 'A4 首段 pos 为准（重复段 pos=-4 不覆盖）',
    '实际 ' + JSON.stringify(a.position));
  ok(a.actions.length === 2, 'A5 重复段 actions 并入首段（wave+talk）',
    '实际 ' + a.actions.length + ': ' + a.actions.map(x => x.type).join(','));
  ok(a.actions.map(x => x.type).join(',') === 'wave,talk', 'A6 并入动作类型正确');
  const b = m.characters[1];
  ok(b.visible === false, 'A7 未重复段属性行不受影响（B visible=false）',
    '实际 ' + b.visible);
}

console.log('── B 组 告警 ────────────────────────────────');
{
  const m = parseMacroLanguage(DUP);
  ok(Array.isArray(m.warnings) && m.warnings.length === 1, 'B1 段头重复产生 1 条告警',
    '实际 ' + (m.warnings || []).length);
  const w = (m.warnings || [])[0] || {};
  ok(w.reason === 'duplicate-char', 'B2 告警 reason=duplicate-char',
    '实际 ' + w.reason);
  ok(/人物A/.test(w.detail || ''), 'B3 告警点名重复 id');
  const m2 = parseMacroLanguage('[人物A]\nskin=hero\n0: wave\n');
  ok(!('warnings' in m2), 'B4 无告警宏不带 warnings 键（零回归：与改前逐字段相同）');
}

console.log('── C 组 三连重复段 ─────────────────────────');
{
  const text3 = `[人物A]
skin=hero pos=1,0,0
0: wave

[人物A]
2: bow

[人物A]
4: talk`;
  const m = parseMacroLanguage(text3);
  ok(m.characters.length === 1, 'C1 三连 [人物A] 合并为 1 条',
    '实际 ' + m.characters.length);
  ok(m.characters[0].actions.length === 3, 'C2 三段动作全部并入',
    '实际 ' + m.characters[0].actions.length);
  ok((m.warnings || []).length === 2, 'C3 第 2/3 次重复各 1 条告警（共 2）',
    '实际 ' + (m.warnings || []).length);
}

console.log('── D 组 往返收敛 ───────────────────────────');
{
  const m = parseMacroLanguage(DUP);
  const text = macroToLanguage(m);
  const m2 = parseMacroLanguage(text);
  ok(m2.characters.length === 2, 'D1 合并后导出→再导入角色数稳定=2',
    '实际 ' + m2.characters.length);
  ok(m2.characters.map(c => c.id).join(',') === 'A,B', 'D2 再导入 id 无重复',
    '实际 ' + m2.characters.map(c => c.id).join(','));
  ok(m2.characters[0].actions.length === 2, 'D3 动作往返不丢',
    '实际 ' + m2.characters[0].actions.length);
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`P29-dup-char-import：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
if (fail) process.exit(1);
process.exit(0);
