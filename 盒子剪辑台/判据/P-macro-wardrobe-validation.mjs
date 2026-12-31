#!/usr/bin/env node
/**
 * P-macro-wardrobe-validation.mjs — 第111轮 W5e：宏校验器皮肤/服装口径。
 *
 * 用法：node 判据/P-macro-wardrobe-validation.mjs
 */
import { validateMacro } from '../js/translation-agent.js?v=202612292140';

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

function macroWith(a, b = 'skin=guard pos=4,15,0') {
  return [
    '[场景]', 'type=castle', '',
    '[人物A]', a, '1.0: nod dur=1', '',
    '[人物B]', b, '2.0: wave dur=1',
  ].join('\n');
}

const jules = validateMacro(macroWith('skin=jules garment=mc outfit=0 pos=0,15,0'));
ok(!jules.errors.some((e) => /皮肤/.test(e)), '点名皮肤 jules 不再报未知皮肤', JSON.stringify(jules.errors));

const generated = validateMacro(macroWith('skin=doctor_f_adult_01 garment=mc outfit=0 pos=0,15,0'));
ok(!generated.errors.some((e) => /皮肤/.test(e)), '新配额生成 id 合法', JSON.stringify(generated.errors));

const typo = validateMacro(macroWith('skin=julies garment=mc pos=0,15,0'));
ok(typo.errors.some((e) => /未知皮肤.*julies/.test(e) && /jules/.test(e)), '拼错 id 报错并给相近建议', JSON.stringify(typo.errors));

const conflict = validateMacro(macroWith('skin=jules garment=soldier pos=0,15,0'));
ok(conflict.warnings.some((w) => /jules.*MC 专属.*garment=soldier/.test(w)), 'MC 皮肤配 soldier 给归属警告但不阻断', JSON.stringify(conflict.warnings));
ok(!conflict.errors.some((e) => /未知皮肤/.test(e)), '冲突警告不被误报为未知 id');

const badGarment = validateMacro(macroWith('skin=hero garment=armor pos=0,15,0'));
ok(badGarment.errors.some((e) => /非法服装 garment=armor/.test(e)), '非法 garment 被拦截', JSON.stringify(badGarment.errors));

const legacySoldier = validateMacro(macroWith('skin=hero garment=soldier pos=0,15,0'));
ok(!legacySoldier.warnings.some((w) => /MC 专属/.test(w)), '旧六皮肤在 soldier 下不触发 MC 专属警告');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
process.exit(0);
