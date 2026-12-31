#!/usr/bin/env node
/**
 * P-cast-wardrobe.mjs — 第111轮 W5b：中文外观识别、衣橱规划与宏身份行写入判据。
 *
 * 用法：node 判据/P-cast-wardrobe.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectCastLooks, serializeLooks, parseLooksLine } from '../js/cast-looks.mjs?v=202612292140';
import { planCastWardrobe } from '../js/wardrobe-planner.mjs?v=202612292140';
import { applyWardrobeToMacro } from '../js/wardrobe-writer.mjs?v=202612292140';
import { MC_SKIN_INDEX } from '../js/mc-skin-catalog.generated.mjs?v=202612292140';
import { parseMacroLanguage, macroToLanguage } from '../js/macro-system.js?v=202612292140';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
void ROOT;

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

const idx = MC_SKIN_INDEX;
const byId = new Map(MC_SKIN_INDEX.map((s) => [s.id, s]));

console.log('\n【A 中文识别】');
const story = '雨夜医院，年轻的女医生林医生快步走来。老骑士站在灯下，他握紧剑。酒保在门口擦杯子。';
const cast = detectCastLooks(story);
ok(cast.length === 3, '识别出 3 个角色', String(cast.length));
const doctor = cast.find((p) => p.role === 'doctor');
ok(doctor && doctor.gender === 'f' && doctor.age === 'young', '女青年医生标签正确', JSON.stringify(doctor));
ok(doctor && doctor.name === '林医生', '同句重复职业指代合并并保留姓名', doctor?.name);
const knight = cast.find((p) => p.role === 'knight');
ok(knight && knight.gender === 'm' && knight.age === 'elder', '老年男骑士标签正确', JSON.stringify(knight));
ok(cast.some((p) => p.role === 'bartender'), '酒保识别为 bartender');

const called = detectCastLooks('一个叫老周的铁匠在打铁。');
ok(called.some((p) => p.role === 'blacksmith' && p.name?.includes('周')), '“老周的铁匠”抽取姓氏', JSON.stringify(called));

const truncated = detectCastLooks('医生、骑士、酒保、厨师、农夫依次走进大厅。');
ok(truncated.length === 3, '超过产品三角色上限时截断为 3', String(truncated.length));

console.log('\n【B 衣橱规划与服装门控】');
const plan = planCastWardrobe([
  { gender: 'f', age: 'young', role: 'doctor' },
  { gender: 'm', age: 'elder', role: 'knight' },
], idx);
ok(plan[0].garment === 'mc' && plan[0].outfitState === 0, '自动 MC 成衣写 garment=mc/outfit=0', JSON.stringify(plan[0]));
ok(byId.get(plan[0].skinId)?.gender === 'f' && byId.get(plan[0].skinId)?.style === 'doctor', '女医生选皮匹配', plan[0].skinId);
ok(byId.get(plan[1].skinId)?.gender === 'm' && byId.get(plan[1].skinId)?.style === 'knight', '老骑士选皮匹配', plan[1].skinId);

const sameJob = planCastWardrobe([
  { gender: 'm', role: 'doctor' },
  { gender: 'm', role: 'doctor' },
], idx);
ok(sameJob[0].skinId !== sameJob[1].skinId, '同片两个自动男医生软去重', `${sameJob[0].skinId} vs ${sameJob[1].skinId}`);

const explicit = planCastWardrobe([{ explicitSkin: 'jules', gender: 'f', role: 'doctor' }], idx);
ok(explicit[0].skinId === 'jules' && explicit[0].garment === 'mc', '显式点名皮肤优先并归 MC 域', explicit[0].skinId);

const soldier = planCastWardrobe([
  { garment: 'soldier', explicitSkin: 'doctor_f_adult_01', legacySkin: 'hero' },
], idx, { legacyIds: ['hero', 'guard'] });
ok(soldier[0].garment === 'soldier', '显式 soldier 不被改成 mc');
ok(soldier[0].skinId === 'hero', '非 MC 域使用旧皮肤而不是 MC 库 id', soldier[0].skinId);

const noneGarment = planCastWardrobe([{ garment: 'none', gender: 'f', role: 'doctor' }], idx);
ok(noneGarment[0].garment === 'none', '显式 none 不强制成衣');

console.log('\n【C 宏文本写入】');
const macro = [
  '[场景]', 'type=castle', '',
  '[人物A]', 'skin=hero pos=-4,15,0 body=auto',
  '1.0: nod dur=1 target=B nid=abc', '',
  '[人物B]', 'skin=guard pos=4,15,0',
  '2.0: walk dur=1 path=1,0,0 facing=1.5', '',
  '[人物C]', 'skin=villager pos=0,15,2',
  '3.0: wave dur=1',
].join('\n');

const decisions = ['A', 'B', 'C'].map((id, i) => ({
  charId: id,
  skinId: plan[i]?.skinId || ['doctor_f_adult_01', 'knight_m_adult_01', 'bartender_m_adult_01'][i],
  garment: 'mc',
  outfitState: 0,
}));
const written = applyWardrobeToMacro(macro, decisions);
ok(written.changed.length === 3, 'A/B/C 三个身份行均更新', JSON.stringify(written.changed));
ok(/skin=doctor_f_young_01 pos=-4,15,0 body=auto garment=mc outfit=0/.test(written.text), 'A 行保留 pos/body 并追加服装 token');
ok(/target=B nid=abc/.test(written.text), '动作行 target/nid 不被改写');
ok(/path=1,0,0 facing=1\.5/.test(written.text), 'B 动作行 path/facing 不被改写');

const reparsed = parseMacroLanguage(written.text);
ok(reparsed.characters.length === 3, '写入后宏解析仍为 3 角色', String(reparsed.characters.length));
ok(reparsed.characters[0].skin === decisions[0].skinId, '解析回读 A skin', reparsed.characters[0].skin);
ok(reparsed.characters[0].garment === 'mc' && reparsed.characters[0].outfitState === 0, '解析回读 A garment/outfit');
const roundtrip = macroToLanguage(reparsed);
ok(roundtrip.includes(`skin=${decisions[0].skinId}`) && roundtrip.includes('garment=mc'), 'macroToLanguage 往返保留衣橱字段');

const again = applyWardrobeToMacro(written.text, decisions);
ok(again.text === written.text && again.changed.length === 0, '重复写入幂等');

const dupMacro = '[人物A]\nskin=hero pos=0,15,0\n1: wave\n\n[人物A]\nskin=guard pos=9,15,0\n2: nod\n';
const dupOut = applyWardrobeToMacro(dupMacro, [{ charId: 'A', skinId: 'jules', garment: 'mc', outfitState: 0 }]);
ok((dupOut.text.match(/skin=jules/g) || []).length === 1, '重复 [人物A] 只改首个身份行');
ok(dupOut.text.includes('skin=guard'), '重复段后续 skin 不被批量替换');

const missingBlock = applyWardrobeToMacro(macro, [{ charId: 'Z', skinId: 'hero' }]);
ok(missingBlock.skipped.some((x) => x.reason === 'character-block-not-found'), '不存在的角色块进入 skipped 而不是抛错');

console.log('\n【D looks 机器行】');
const line = serializeLooks({ gender: 'f', age: 'adult', role: 'doctor', evidence: '女医生/她' });
ok(/^gender=f;age=adult;role=doctor;evidence=/.test(line), 'looks 序列化格式稳定', line);
const parsedLooks = parseLooksLine(`[人物A]\nlooks=${line}`);
ok(parsedLooks.gender === 'f' && parsedLooks.age === 'adult' && parsedLooks.role === 'doctor', 'looks 行可解析回标签');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
process.exit(0);
