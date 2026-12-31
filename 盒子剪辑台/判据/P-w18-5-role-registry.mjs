#!/usr/bin/env node
/**
 * P-w18-5-role-registry.mjs — WP18-5-3 角色注册表与 speaker 标签同源
 *
 * R1 注册表：角色名→id（英雄→A、村民/守卫→B）、display 取最先出现的别名、未登记说话实体保留原称谓不伪造 A/B；
 * R2 字幕 speaker 与注册表同源：已登记角色统一为 A/B（守卫不再写中文「守卫」），未登记实体写原称谓，无主语写旁白；
 * R3 speakerMap 由注册表派生：登记别名 + 句首重复真名（文森特/安娜）仍可识别；
 * R4 多说话人句按前缀各自归属（第95轮规则不回退）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const { buildRoleRegistry, KNOWN_SPEAKER_EXTRA } = await imp('js/narrative/role-registry.mjs');
const ca = await imp('js/cinematic-analyzer.js');

// —— R1 ——
{
  const r = buildRoleRegistry('英雄说：“你好。”村民点头。');
  ok(r.roles.A.display === '英雄' && r.roles.B.display === '村民', 'R1a display 取全文最先出现的别名', JSON.stringify([r.roles.A.display, r.roles.B.display]));
  ok(r.speakerLabel('英雄') === 'A' && r.speakerLabel('村民') === 'B' && r.speakerLabel('守卫') === 'B', 'R1b 登记别名归一为 A/B', JSON.stringify([r.speakerLabel('英雄'), r.speakerLabel('守卫')]));
  ok(r.speakerLabel('商人') === '商人' && r.speakerLabel('旁白') === '旁白', 'R1c 未登记实体保留原称谓，旁白不变');
  ok(KNOWN_SPEAKER_EXTRA.includes('商人') && KNOWN_SPEAKER_EXTRA.includes('法师'), 'R1d 旧硬编码兜底词表被收编进 KNOWN_SPEAKER_EXTRA');
  const r2 = buildRoleRegistry('掌柜说：「客官请。」');
  ok(r2.unknownEntities.some(e => e.name === '掌柜'), 'R1e 说话句式发现的未登记实体进 unknownEntities', JSON.stringify(r2.unknownEntities));
  ok(r2.normalizeSpeaker('掌柜') === '掌柜' && r2.resolveRoleLabel('掌柜') === null, 'R1f 未登记实体不映射到 A/B');
}

// —— R2 字幕同源 ——
{
  const an = new ca.CinematicAnalyzer();
  const a1 = an.analyzeStory('守卫说：“站住。”');
  ok(a1.subtitles.length === 1 && a1.subtitles[0].speaker === 'B', 'R2a 守卫说话→speaker=B（不再写中文标签）', JSON.stringify(a1.subtitles.map(s => s.speaker)));
  const a2 = an.analyzeStory('商人说：“来看看。”');
  ok(a2.subtitles.length === 1 && a2.subtitles[0].speaker === '商人', 'R2b 未登记说话实体保留「商人」', JSON.stringify(a2.subtitles.map(s => s.speaker)));
  const a3 = an.analyzeStory('“下雨了。”');
  ok(a3.subtitles.length === 1 && a3.subtitles[0].speaker === '旁白', 'R2c 无主语台词→旁白', JSON.stringify(a3.subtitles.map(s => s.speaker)));
  const a4 = an.analyzeStory('英雄说：“你好。”村民说：“走。”');
  ok(a4.subtitles.length === 2 && a4.subtitles[0].speaker === 'A' && a4.subtitles[1].speaker === 'B', 'R2d 双说话人句前缀各自归属', JSON.stringify(a4.subtitles.map(s => [s.speaker, s.text])));
}

// —— R3 speakerMap 派生 ——
{
  const realNameStory = '文森特坐下。安娜点头。文森特站起。安娜微笑。文森特问：“走吗？”安娜说：“走。”';
  const r = buildRoleRegistry(realNameStory);
  const map = ca._buildSpeakerMap(realNameStory, r);
  // speakerMap 只收录本文实际出现的登记别名（P-77 D8：无人名文本须为空映射，不能把未出场角色塞进对话层）
  const heroMap = ca._buildSpeakerMap('英雄向守卫挥手。', buildRoleRegistry('英雄向守卫挥手。'));
  ok(heroMap['英雄'] === 'A' && heroMap['守卫'] === 'B' && heroMap['村民'] === undefined, 'R3a 已出现登记别名进 speakerMap、未出现别名不写入', JSON.stringify(heroMap));
  ok(map['文森特'] === 'A' && map['安娜'] === 'B', 'R3b 句首重复真名检测仍生效', JSON.stringify(map));
  const a = new ca.CinematicAnalyzer().analyzeStory(realNameStory);
  ok(a.subtitles.some(s => s.speaker === 'A') && a.subtitles.some(s => s.speaker === 'B'), 'R3c 真名说话归属 A/B 经注册表输出', JSON.stringify(a.subtitles.map(s => [s.speaker, s.text])));
}

// —— R4 分析结果显式暴露注册表，不挂共享诊断缓存 ——
{
  const an = new ca.CinematicAnalyzer();
  const a = an.analyzeStory('英雄对村民说：“走吧。”');
  ok(a.roleRegistry && a.roleRegistry.roles && Array.isArray(a.roleRegistry.unknownEntities), 'R4a 分析结果带 roleRegistry 快照');
  const ownKeys = Object.keys(a).filter(k => /diagnostic|lastX|_last/i.test(k));
  ok(ownKeys.length === 0, 'R4b 不新增 this._lastXxx 诊断缓存键', ownKeys.join(','));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);