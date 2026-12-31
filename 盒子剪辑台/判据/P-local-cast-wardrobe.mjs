#!/usr/bin/env node
/**
 * P-local-cast-wardrobe.mjs — 第111轮 W5d：本地算法衣橱适配层判据。
 *
 * 用法：node 判据/P-local-cast-wardrobe.mjs
 */
import {
  applyLocalWardrobe,
  annotateLocalLooks,
  parseCastLooksHeader,
  extractMacroCastState,
} from '../js/converters/local/_cast-wardrobe.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { MC_SKIN_IDS } from '../js/mc-skin-catalog.generated.mjs?v=202612292140';

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

const IDS = new Set(MC_SKIN_IDS);
function macro(a = 'skin=hero pos=-4,15,0', b = 'skin=guard pos=4,15,0', c = '') {
  return [
    '[场景]', 'type=castle', '',
    '[人物A]', a, '1.0: wave dur=1', '',
    '[人物B]', b, '2.0: nod dur=1',
    ...(c ? ['', '[人物C]', c, '3.0: look dur=1'] : []),
  ].join('\n');
}
function identityLines(text) {
  return text.split('\n').filter((l) => /(^|\s)skin=/.test(l) && !/^\s*\d/.test(l));
}
function planFor(text, source = {}) {
  const r = applyLocalWardrobe(text, source);
  return { r, lines: identityLines(r.output) };
}

// 1. 女青年医生 + 男性老兵：从原始故事识别并落 MC 成衣。
{
  const story = '年轻的女医生林医生走进房间，她对老兵点头。老兵握紧枪。';
  const { r, lines } = planFor(macro(), { storyText: story });
  ok(/doctor_f_young_\d+/.test(lines[0] || ''), 'A 落女青年医生皮肤', lines[0]);
  ok(/skin=guard(\s|$|_)/.test(lines[1] || ''), 'B 落男性守卫/老兵皮肤', lines[1]);
  ok(lines.every((l) => /garment=mc/.test(l) && /outfit=0/.test(l)), '默认成对写 garment=mc outfit=0', lines.join(' | '));
  ok(r.trace.every((d) => IDS.has(d.skinId)), '所有 skinId 均在 200 目录内');
  ok(r.detectedCount === 2, '同句重复职业不制造第三人', String(r.detectedCount));
}

// 2. 老年男骑士：当前骑士职业无老年配额时，就近落到成年男性，而非最靠前的青年。
{
  const { r, lines } = planFor(macro(), { storyText: '老骑士站在灯下，他握紧剑柄。' });
  ok(/knight_m_adult_\d+/.test(lines[0] || ''), '老年标签在缺老年配额时就近成年', lines[0]);
  ok(r.trace[0].reasons.includes('age-nearest'), '选皮原因记录 age-nearest', JSON.stringify(r.trace[0].reasons));
}

// 3. 无性别酒保：确定性选择，不随机。
{
  const source = { storyText: '酒保擦着杯子。' };
  const first = planFor(macro(), source).lines[0];
  const second = planFor(macro(), source).lines[0];
  ok(/skin=bartender(?:_[mf]_adult_\d+)?\s/.test(first), '酒保落到职业皮肤', first);
  ok(first === second, '同一输入选皮确定', `${first} != ${second}`);
}

// 4. 无身份信号：保留宏原有 hero/guard，只新增 MC 服装 token。
{
  const before = macro();
  const { lines } = planFor(before, { storyText: '两个人走进房间。' });
  ok(/skin=hero\s/.test(lines[0]) && /skin=guard\s/.test(lines[1]), '无明确职业时保留 A/B 原 skin', lines.join(' | '));
  ok(lines.every((l) => /garment=mc outfit=0/.test(l)), '无信号仍按默认 MC 成衣', lines.join(' | '));
}

// 5. 显式 jules 不被职业检测覆盖。
{
  const { lines } = planFor(macro('skin=jules garment=mc outfit=0 pos=0,15,0'), {
    storyText: '女医生走进来。',
  });
  ok(/skin=jules\s/.test(lines[0]), '宏显式点名皮肤优先', lines[0]);
}

// 6. soldier 服装门控：不写 MC 库专属 id，不强制 outfit=0。
{
  const sol = macro('skin=hero garment=soldier pos=0,15,0');
  const { r, lines } = planFor(sol, { storyText: '女医生走进来。' });
  ok(/garment=soldier/.test(lines[0]) && !/doctor_/.test(lines[0]), 'soldier 块不注入 MC 医生皮肤', lines[0]);
  ok(r.trace[0].mode === 'legacy', 'soldier 决策模式为 legacy', r.trace[0].mode);
}

// 7. 显式脱装态 outfit=2 保留。
{
  const undressed = macro('skin=doctor_f_adult_01 garment=mc outfit=2 pos=0,15,0');
  const { lines } = planFor(undressed, { storyText: '女医生站着。' });
  ok(/garment=mc outfit=2/.test(lines[0]), '已有 outfit=2 不被自动成衣覆盖', lines[0]);
}

// 8. C 块已存在时可写；检测到第三人但宏无 C 时只警告，不伪造 C 块。
{
  const withC = macro(undefined, undefined, 'skin=villager pos=8,15,0');
  const { lines } = planFor(withC, { storyText: '女医生、老兵和商人依次入场。' });
  ok(lines.length === 3 && /skin=(?:merchant(?:_[mf]_adult_\d+)?|villager)/.test(lines[2]), '已有 C 身份块可写', lines[2]);

  const onlyAB = planFor(macro(), { storyText: '女医生、老兵和商人依次入场。' });
  ok(!/\[人物C\]/.test(onlyAB.r.output), '本地只有 A/B 动作轨时不新增空 C 块');
  ok(onlyAB.r.warnings.some((w) => /第三个|3 个角色|只有 2/.test(w)), '多出的检测角色产生边界警告', JSON.stringify(onlyAB.r.warnings));
}

// 9. 幂等与字段保留。
{
  const source = { storyText: '年轻的女医生走进来。' };
  const first = applyLocalWardrobe(macro(), source);
  const second = applyLocalWardrobe(first.output, source);
  ok(first.output === second.output, '重复执行不产生 diff');
  ok(/path=|facing=|nid=/.test(applyLocalWardrobe(macro('skin=hero path=walk facing=1 nid=n001 pos=0,15,0'), source).output),
    '保留 path/facing/nid 等非衣橱 token');
}

// 10. 产物可被宏运行时解析。
{
  const out = applyLocalWardrobe(macro(), { storyText: '女医生与老兵对话。' }).output;
  let parsed = null;
  let parseError = null;
  try { parsed = parseMacroLanguage(out); } catch (e) { parseError = e.message; }
  ok(!parseError && parsed, '写入后宏仍可被 parseMacroLanguage 解析', parseError);
  const chars = parsed?.characters || parsed?.tracks || [];
  ok(chars.length >= 2, '解析出至少两个角色轨', String(chars.length));
}

// 11. 本地 1→2 cast-looks 头可回读并按 A/B 映射。
{
  const sb = annotateLocalLooks('镜头1 (0-2s)：中景 | 距离3 | 女医生入场。', '年轻的女医生入场。');
  ok(/^# cast-looks: A gender=f;age=young;role=doctor/m.test(sb), '分镜头部写入机器可读 cast-looks', sb.split('\n')[0]);
  const header = parseCastLooksHeader(sb);
  ok(header.get('A')?.looks?.role === 'doctor' && header.get('A')?.looks?.gender === 'f', 'cast-looks 头可解析');

  const fromHeader = applyLocalWardrobe(macro(), { storyboardText: sb });
  ok(/doctor_f_young_\d+/.test(identityLines(fromHeader.output)[0]), '2→3 可仅从分镜头部选皮');
}

// 12. 已有宏状态提取以首个人物段为准。
{
  const repeated = [
    '[人物A]', 'skin=jules garment=mc pos=0,15,0', '1.0: wave dur=1',
    '[人物A]', 'skin=guard pos=9,15,0', '2.0: nod dur=1',
  ].join('\n');
  const state = extractMacroCastState(repeated);
  ok(state.get('A')?.skin === 'jules' && state.get('A')?.garment === 'mc', '重复人物段首段身份胜出');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
process.exit(0);
