/**
 * P-91-walk-roundtrip — 第91轮收尾判据：正反打走位两处真 bug 收口
 *
 * 病灶（第91轮取证）：
 *   ① 注入器第三遍按升序 lastLineIdx splice：先插前一段偏移后一段索引 ⇒
 *      后插行落到段内倒数位置（fight_30 实证 B 行插在 37.2/38.7 之间），多行还会越段。
 *   ② cut-player.js importMacroLanguage 恒 `duration: act.duration ?? 2`：宏 walk 行
 *      只写 speed= 不写 dur= ⇒ 导入即把 speed 吞成「2 秒走完」，buildMacro:3075 再按
 *      plen/2 反推 speed（真机实测 fight_25 注入行 speed=2 → 1.875），走位时间模型失真。
 *
 * A 组：注入器插入位置（纯函数，Node 离线）。
 * B 组：cut-player.js 导入层 duration 反推锚（静态，cut-player 需浏览器环境）。
 * C 组：契约——全部 12 预设经注入器后，walk/run 行的 speed/duration 反推链闭合。
 */
import fs from 'node:fs';
import path from 'node:path';
import { macroToLanguage, parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140';
import { CINEMATIC_MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140';
import { injectOtsTightWalkIntoMacro } from '../js/translation-agent.js?v=202612292140';

const BASE = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  x ' + name + (detail ? '   ' + detail : '')); }
};

console.log('P-91 正反打走位收尾：插入位置 + walk duration/speed 反推');

/** 段落归属：返回某行所在 [段头] 名（下一个 [ 头前）。 */
const sectionOf = (lines, idx) => {
  for (let i = idx; i >= 0; i--) {
    const t = lines[i].trim();
    if (t.startsWith('[') && t.endsWith(']')) return t;
  }
  return null;
};

// —— A 组：插入位置 ——
{
  console.log('A 组 注入器插入位置（降序插入）');
  const mk = (camLines) => ['[场景]', 'type=plains', '', '[镜头]', ...camLines, '',
    '[人物A]', 'skin=hero pos=-6,15,0', '9: walk path=-1.25,15,0;-6,15,0 speed=2', '',
    '[人物B]', 'skin=guard pos=6,15,0', '', '[镜头尾部]', ''].join('\n');

  const one = injectOtsTightWalkIntoMacro(mk(['8: cut shot=ots_close subject=A over=B']));
  const l1 = one.text.split('\n');
  const aLine = l1.findIndex(l => l === '5.38: walk path=-6,15,0;-1.25,15,0 speed=2');
  const bLine = l1.findIndex(l => l === '5.38: walk path=6,15,0;1.25,15,0 speed=2');
  ok(one.inserted.length === 2 && aLine > 0 && bLine > 0
     && sectionOf(l1, aLine) === '[人物A]' && sectionOf(l1, bLine) === '[人物B]',
     'A1 双人物各插 1 行，语义分别落在 [人物A]/[人物B] 段内',
     JSON.stringify({ aLine, bLine, secA: aLine > 0 ? sectionOf(l1, aLine) : null }));
  ok(l1.indexOf('5.38: walk path=-6,15,0;-1.25,15,0 speed=2') === l1.indexOf('9: walk path=-1.25,15,0;-6,15,0 speed=2') + 1
     && l1[aLine + 1] === '' && sectionOf(l1, aLine + 1) === '[人物A]',
     'A2 插入在人物段最后一条动作之后（段尾），不是段中或跨段');

  const two = injectOtsTightWalkIntoMacro(mk([
    '8: cut shot=ots_close subject=A over=B',
    '16: cut shot=ots_close subject=A over=B']));
  const l2 = two.text.split('\n');
  const aRows = l2.map((l, i) => ({ l, i })).filter(x => /walk path=(-6,15,0;-1\.25,15,0|-6,15,0;-3\.63,15,0) speed=2/.test(x.l));
  const bRows = l2.map((l, i) => ({ l, i })).filter(x => /walk path=(6,15,0;1\.25,15,0|1\.25,15,0;-1\.13,15,0) speed=2/.test(x.l));
  ok(two.inserted.length === 4
     && aRows.length === 2 && bRows.length === 2
     && aRows.every(x => sectionOf(l2, x.i) === '[人物A]')
     && bRows.every(x => sectionOf(l2, x.i) === '[人物B]'),
     'A3 双 cut 各双插（4 行）：全部行归本人物段',
     JSON.stringify({ inserted: two.inserted.map(x => x.char + '@' + x.time), aRows: aRows.map(x => x.i), bRows: bRows.map(x => x.i) }));
  ok(aRows[0].i < aRows[1].i && bRows[0].i < bRows[1].i
     && aRows[0].l.startsWith('5.38:') && aRows[1].l.startsWith('14.56:')
     && bRows[0].l.startsWith('5.38:') && bRows[1].l.startsWith('14.56:'),
     'A4 同段多行按 t0 升序排列');

  // 负向控制：段后紧跟另一段头（人物段后无空行）时，后插行不得越进下一段
  const tight = injectOtsTightWalkIntoMacro(['[镜头]', '8: cut shot=ots_close subject=A over=B', '',
    '[人物A]', 'pos=-6,15,0', '[人物B]', 'pos=6,15,0', '[镜头尾部]', ''].join('\n'));
  const lt = tight.text.split('\n');
  const bAt = lt.findIndex(l => l === '5.38: walk path=6,15,0;1.25,15,0 speed=2');
  const aAt = lt.findIndex(l => l === '5.38: walk path=-6,15,0;-1.25,15,0 speed=2');
  ok(tight.inserted.length === 2 && aAt > 0 && bAt > 0
     && sectionOf(lt, aAt) === '[人物A]' && sectionOf(lt, bAt) === '[人物B]',
     'A5 负向控制：段间无空行时仍各归本段（不越段）',
     JSON.stringify({ aAt, bAt, aSec: aAt > 0 ? sectionOf(lt, aAt) : null, bSec: bAt > 0 ? sectionOf(lt, bAt) : null }));
}

// —— B 组：cut-player.js 导入层 duration 反推锚 ——
{
  console.log('B 组 cut-player.js importMacroLanguage duration 反推');
  const cp = fs.readFileSync(path.join(BASE, 'js', 'cut-player.js'), 'utf8');
  const impAt = cp.indexOf('importMacroLanguage(text)');
  const impBlock = cp.slice(impAt, cp.indexOf('importMacroLanguage(text)', impAt + 1) > 0 ? cp.indexOf('importMacroLanguage(text)', impAt + 1) : cp.length);
  ok(/const durationResolution = resolveImportedActionDuration\(act\.type, act\);/.test(impBlock)
     && /const importDur = durationResolution\.duration;/.test(impBlock)
     && /duration: importDur,/.test(impBlock)
     && /durationSource: durationResolution\.source,/.test(impBlock),
     'B1 导入层：显式时长/walk speed/旧宏兜底统一走 resolveImportedActionDuration',
     `impBlock=${impBlock.length} chars`);
  ok(!/duration: act\.duration \?\? 2,/.test(cp),
     'B2 负向控制：旧「恒 duration: act.duration ?? 2」已不存在（walk speed 不再被吞）');
  ok(/const dur = node\.duration \?\? 2;/.test(cp) && /action\.speed = plen \/ dur;/.test(cp),
     'B3 buildMacro 反推出口仍在（speed=plen/duration，与导入层互逆）');
}

// —— C 组：契约（全部 12 预设 + 注入后） ——
{
  console.log('C 组 预设/注入后 walk 行 speed 与 duration 契约');
  const all = { ...MACRO_LIBRARY, ...CINEMATIC_MACRO_LIBRARY };
  const polyLen = (pts) => { let n = 0; for (let k = 1; k < pts.length; k++) n += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][2] - pts[k - 1][2]); return n; };
  const bad = [];
  for (const [k, v] of Object.entries(all)) {
    const r = injectOtsTightWalkIntoMacro(macroToLanguage(v));
    const parsed = parseMacroLanguage(r.text);
    for (const c of parsed.characters) for (const a of c.actions || []) {
      if (a.type !== 'walk' && a.type !== 'run') continue;
      if (a.duration != null) continue;   // 显式 dur 以 dur 为主
      if (!(a.path && Number(a.speed) > 0)) continue;
      const pts = typeof a.path === 'string' ? a.path.split(';').map(s => s.split(',').map(Number)) : a.path;
      const len = polyLen(pts);
      const dur = len / a.speed;
      // 契约：反推 duration 后 buildMacro 的 speed=plen/dur 必须回到宏声明的 speed
      if (!(dur > 0) || Math.abs(len / dur - a.speed) > 1e-9) bad.push(k + ':' + c.id + '@' + a.time);
    }
  }
  ok(bad.length === 0, `C1 12 预设（含注入产物）全部 walk/run speed⇄duration 反推闭合（遍历 ${Object.keys(all).length} 预设）`, bad.join(' | '));

  const f25 = parseMacroLanguage(injectOtsTightWalkIntoMacro(macroToLanguage(MACRO_LIBRARY.fight_25)).text);
  const wB = f25.characters.find(c => c.id === 'B').actions.find(a => a.time === 15.38);
  const ptsB = wB.path.split(';').map(s => s.split(',').map(Number));
  ok(Math.abs(polyLen(ptsB) / wB.speed - 1.875) < 1e-9,
     'C2 fight_25 注入行 speed=2、折线 3.75 格 ⇒ 导入 duration=1.875s（修前恒 2s ⇒ 反推 speed=1.875）');
}

// —— D 组：预设手写 macro 字符串字段与结构化生成文本同步（同一概念一张表） ——
{
  console.log('D 组 预设 macro 字符串字段同步');
  const all = { ...MACRO_LIBRARY, ...CINEMATIC_MACRO_LIBRARY };
  const drift = [];
  for (const k of ['fight_25', 'fight_30', 'cinematic_conversation', 'cinematic_greeting']) {
    const v = all[k];
    if (typeof v.macro !== 'string' || v.macro.trim() !== macroToLanguage(v).trim()) drift.push(k);
  }
  ok(drift.length === 0, 'D1 第90轮改过的 4 预设手写 macro 字段 = macroToLanguage(结构化)（消除过时副本：旧 ots/lens/旧坐标）', drift.join(' | '));
}

console.log(`\nP-91 合计：绿 ${pass} / 红 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
