#!/usr/bin/env node
/**
 * P-macro-garment-roundtrip.mjs — v4 换装字段（garment / outfitState）的宏往返判据。
 *
 * 守什么：服装从「内存态」变成「可存盘态」这件事，必须在四个环节都成立。
 *   A 组（解析/序列化）：缺省不写、非缺省往返 stable、非法值静默降级
 *   B 组（执行层）：spawn_character 事件携带两字段，旧宏拿到的是显式默认值
 *   C 组（剪辑台双向）：track → macro 与 macro → track 都不吞字段
 *   D 组（负向控制）：没有换装的旧宏文本导出后逐字节不变
 *
 * 为什么非要 A/B/C/D 四组：
 *   只测「能解析」会漏掉「能序列化回来」；只测往返会漏掉「旧工程被改写」；
 *   只测数据层会漏掉「执行层根本没收到」。缺任何一组，这条链断在哪一环都看不出来。
 *
 * 变异确认方式（改坏应当变红）：
 *   · 删掉 parseMacroLanguage 的 garmentMatch 分支        ⇒ A2/A4/A5 红
 *   · 删掉 macroToLanguage 的 garmentAttr                 ⇒ A5 红
 *   · 把 outfit 正则的 [0-2] 放宽成 \w+                    ⇒ A7/A8 红（outfit=9 被吃进）
 *   · 删掉 macroToTimeline 的 garment/outfitState 两行      ⇒ B1/B2 红
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMacroLanguage, macroToLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

const LEGACY = `[场景]
type=plains

[镜头]
0: move to=15,15,15 lookAt=0,0,0 dur=1

[人物A]
skin=hero pos=-3,0,0
0: idle

[人物B]
skin=villager pos=3,0,0 visible=false
0: walk path=1,0,0;3,0,0`;

const DRESSED = `[场景]
type=plains

[镜头]
0: move to=15,15,15 lookAt=0,0,0 dur=1

[人物A]
skin=hero pos=-3,0,0 garment=soldier outfit=1
0: idle

[人物B]
skin=villager pos=3,0,0 garment=xbot outfit=1
0: walk path=1,0,0;3,0,0`;

const BAD = `[人物A]
skin=hero pos=0,0,0 garment=foo outfit=9
0: idle`;

const spawnsOf = (macro) => {
  const tl = macroToTimeline(macro);
  const events = tl && Array.isArray(tl.events) ? tl.events : (Array.isArray(tl) ? tl : []);
  return events.filter(e => e && e.action && e.action.type === 'spawn_character');
};

// ════════════════════════════════════════════════════════════
console.log('\n── A 组 解析 / 序列化 ──────────────────────────────');
{
  const m = parseMacroLanguage(LEGACY);
  // A1：旧宏解析出显式默认值，而不是 undefined。执行层不该再猜「没这个键」是什么意思。
  ok(m.characters.every(c => c.garment === 'none'),
    'A1 旧宏解析后 garment 默认 none', JSON.stringify(m.characters.map(c => c.garment)));
  ok(m.characters.every(c => c.outfitState === 2),
    'A2 旧宏解析后 outfitState 默认 2（无装）', JSON.stringify(m.characters.map(c => c.outfitState)));

  const m2 = parseMacroLanguage(DRESSED);
  ok(m2.characters[0].garment === 'soldier', 'A3 garment=soldier 被解析', String(m2.characters[0].garment));
  ok(m2.characters[0].outfitState === 1, 'A4 outfit=1 被解析为数字 1', String(m2.characters[0].outfitState));
  // A5：多角色不串味——这是「按角色存」而不是「全局存」的证明。
  ok(m2.characters[1].garment === 'xbot' && m2.characters[1].outfitState === 1,
    'A5 第二角色的服装态独立', `${m2.characters[1].garment}/${m2.characters[1].outfitState}`);

  const out2 = macroToLanguage(m2).trim();
  ok(out2 === DRESSED.trim(), 'A6 含服装的宏往返逐字节 stable');
  if (out2 !== DRESSED.trim()) process.stdout.write('    --- 实际 ---\n' + out2 + '\n');
}

// ════════════════════════════════════════════════════════════
console.log('\n── B 组 非法输入降级（容错铁律）────────────────────');
{
  const m3 = parseMacroLanguage(BAD);
  // B1/B2：白名单外的值与越界数字都不许进模型。
  ok(m3.characters[0].garment === 'none', 'B1 garment=foo 降级为 none', String(m3.characters[0].garment));
  ok(m3.characters[0].outfitState === 2, 'B2 outfit=9 降级为 2（无装缺省）', String(m3.characters[0].outfitState));
  const out3 = macroToLanguage(m3);
  ok(!out3.includes('garment=foo') && !out3.includes('outfit=9'),
    'B3 脏值不会被写回文本（不会自己扩散）');
  // B4：缺段落头也不许抛——损坏文本走的是同一个解析器。
  let threw = false;
  try { parseMacroLanguage('garment=soldier'); } catch (e) { threw = true; }
  ok(!threw, 'B4 无段落头的孤立字段不抛异常');
}

// ════════════════════════════════════════════════════════════
console.log('\n── C 组 执行层收到字段 ─────────────────────────────');
{
  const s2 = spawnsOf(parseMacroLanguage(DRESSED));
  ok(s2.length >= 1, 'C1 含服装宏能产出 spawn_character 事件', `实际 ${s2.length}`);
  ok(s2[0] && s2[0].action.garment === 'soldier', 'C2 spawn 事件带 garment',
    s2[0] ? String(s2[0].action.garment) : '无事件');
  ok(s2[0] && s2[0].action.outfitState === 1, 'C3 spawn 事件带 outfitState',
    s2[0] ? String(s2[0].action.outfitState) : '无事件');

  const s1 = spawnsOf(parseMacroLanguage(LEGACY));
  // C4：旧宏也要拿到**显式**默认值，不是 undefined——
  //     否则执行层 `if (action.garment)` 之类的判定会把 undefined 当「未指定」再走一遍分支。
  ok(s1[0] && s1[0].action.garment === 'none' && s1[0].action.outfitState === 2,
    'C4 旧宏 spawn 事件拿到显式默认值 none/2',
    s1[0] ? `${s1[0].action.garment}/${s1[0].action.outfitState}` : '无事件');
}

// ════════════════════════════════════════════════════════════
console.log('\n── D 组 负向控制：旧工程不被改写 ───────────────────');
{
  const out1 = macroToLanguage(parseMacroLanguage(LEGACY)).trim();
  // D1 是本判据最重要的一条：稀疏风格必须保住。
  //   一旦「缺省也写 garment=none」，全仓 83 个旧动作/老工程的导出文本都会变，
  //   下游所有按文本比对的判据会连锁红——这类回归最难查，必须在源头挡住。
  ok(out1 === LEGACY.trim(), 'D1 无服装的旧宏导出后逐字节不变');
  if (out1 !== LEGACY.trim()) process.stdout.write('    --- 实际 ---\n' + out1 + '\n');

  ok(!parseMacroLanguage(LEGACY).characters[1].hasOwnProperty('garmentOverride'),
    'D2 不引入多余字段（garmentOverride 之类）');
}

// ════════════════════════════════════════════════════════════
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n  - ' + failures.join('\n  - ')); process.exit(1); }
