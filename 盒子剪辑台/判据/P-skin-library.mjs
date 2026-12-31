#!/usr/bin/env node
/**
 * P-skin-library.mjs — 第111轮 W3/W4/W5 皮肤库与选皮裁决判据。
 *
 * 守：
 *  A manifest 结构/数量/命名/必填字段/旧 id 与预设断链 id 覆盖；
 *  B 每张 PNG 存在、PNG 签名、64×64（IHDR，不解码像素；1632 像素门禁由生成器 Python 侧保证）；
 *  C skin-resolver：显式/别名、职业性别年龄打分、兜底、确定性、同片去重、旧 id 全可解析。
 *
 * 用法：node 判据/P-skin-library.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSkin, resolveCast, indexSkins, normalizeRole, isMcGarment, skinOptionModel } from '../js/skin-resolver.mjs?v=202612292140';
import { MC_SKIN_IDS, MC_SKIN_INDEX } from '../js/mc-skin-catalog.generated.mjs?v=202612292140';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SKIN_DIR = path.join(ROOT, 'models', 'skins');

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

console.log('\n【A manifest 资产】');
const manifestPath = path.join(SKIN_DIR, 'manifest.json');
ok(fs.existsSync(manifestPath), 'models/skins/manifest.json 存在');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
ok(['mc-skin-manifest/v1', 'mc-skin-manifest/v1.1'].includes(manifest.schema), 'schema 正确', manifest.schema);
ok(manifest.count === 200, 'count=200', String(manifest.count));
ok(Array.isArray(manifest.skins) && manifest.skins.length === 200, 'skins 数组 200 条');
ok(manifest.genderCounts?.m === 100 && manifest.genderCounts?.f === 100, '性别配额 100/100', JSON.stringify(manifest.genderCounts));
ok(MC_SKIN_IDS.length === 200 && MC_SKIN_INDEX.length === 200, '生成的 JS 同步索引为 200 条');

const ids = new Set();
const idRe = /^[a-z0-9_]+$/;
let fieldBad = 0;
for (const s of manifest.skins || []) {
  if (!s.id || !idRe.test(s.id)) fieldBad++;
  if (!s.name || !s.gender || !s.role || !s.style || !s.file) fieldBad++;
  if (!s.category || !s.profession || !Array.isArray(s.aliases) || s.aliases.length === 0) fieldBad++;
  if (!Array.isArray(s.tags) || s.tags.length === 0) fieldBad++;
  if (s.armType !== 'classic') fieldBad++;
  if (ids.has(s.id)) fieldBad++;
  ids.add(s.id);
}
ok(fieldBad === 0, '每条字段/aliases/tags 齐全、id 合法且唯一', fieldBad + ' 条异常');

const styleGenders = new Map();
for (const s of manifest.skins) {
  if (!styleGenders.has(s.style)) styleGenders.set(s.style, new Set());
  styleGenders.get(s.style).add(s.gender);
}
const singleGenderStyles = [...styleGenders.entries()].filter(([, gs]) => gs.size < 2).map(([k]) => k);
ok(singleGenderStyles.length === 0, '每个 style 都有男女皮肤（W5a 无单性别职业例外）', singleGenderStyles.join(','));

const REQUIRED = ['hero', 'guard', 'villager', 'wizard', 'king', 'merchant',
  'bartender', 'gunslinger', 'jules', 'vincent'];
for (const id of REQUIRED) ok(ids.has(id), `覆盖点名皮肤 ${id}`);

console.log('\n【B PNG 文件】');
let missing = 0, badPng = 0, badSize = 0;
for (const s of manifest.skins) {
  const fp = path.join(SKIN_DIR, s.file);
  if (!fs.existsSync(fp)) { missing++; continue; }
  const buf = fs.readFileSync(fp);
  const sig = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!sig) { badPng++; continue; }
  // IHDR：宽度/高度为偏移 16/20 的大端 UInt32
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== 64 || h !== 64) badSize++;
}
ok(missing === 0, '200 个 PNG 文件全部存在', missing + ' 缺失');
ok(badPng === 0, 'PNG 签名合法', badPng + ' 损坏');
ok(badSize === 0, '全部 64×64', badSize + ' 尺寸错误');

console.log('\n【C 选皮裁决】');
const idx = indexSkins(manifest);
ok(idx.list.length === 200, '索引建立 200 条');

const r1 = resolveSkin({ explicitSkin: 'jules' }, idx);
ok(r1.id === 'jules' && r1.reasons.includes('explicit'), '显式 id 最高优先（jules）', r1.id);

const rName = resolveSkin({ explicitSkin: '朱尔斯' }, idx);
ok(rName.id === 'jules', '中文点名别名可命中（朱尔斯→jules）', rName.id);
const rZhGender = resolveSkin({ explicitSkin: '女医生' }, idx);
ok(idx.byId.has(rZhGender.id) && idx.byId.get(rZhGender.id).gender === 'f'
  && idx.byId.get(rZhGender.id).style === 'doctor', '中文性别职业别名可命中（女医生）', rZhGender.id);

const r2 = resolveSkin({ gender: '女', role: '医生' }, idx);
ok(idx.byId.has(r2.id), '女医生选出可解析 id', r2.id);
ok(idx.byId.get(r2.id).gender === 'f', '女医生性别为 f', r2.id);
ok(['doctor'].includes(idx.byId.get(r2.id).style), '女医生 style=doctor', idx.byId.get(r2.id).style);

const r3 = resolveSkin({ gender: '男', age: '老年', role: '巫师' }, idx);
ok(idx.byId.get(r3.id).style === 'wizard', '老年男巫师命中 wizard', r3.id);
ok(idx.byId.get(r3.id).gender === 'm', '巫师性别 m', r3.id);

const r4 = resolveSkin({ gender: 'f' }, idx);
ok(idx.byId.has(r4.id) && idx.byId.get(r4.id).gender === 'f', '仅性别也能确定性选皮', r4.id);
const r4b = resolveSkin({ gender: 'f' }, idx);
ok(r4.id === r4b.id, '同输入结果稳定（确定性）');

const r5 = resolveSkin({ role: '不存在的职业xyz', gender: 'm' }, idx);
ok(idx.byId.has(r5.id), '未知职业走兜底且 id 存在', r5.id);

const cast = resolveCast([
  { gender: 'm', role: '医生' },
  { gender: 'm', role: '医生' },
  { gender: 'f', role: '骑士' },
], idx);
ok(cast.length === 3, 'resolveCast 返回 3 个');
ok(cast[0].id !== cast[1].id, '同片两个男医生去重', `${cast[0].id} vs ${cast[1].id}`);
ok(cast.every((c) => idx.byId.has(c.id)), '阵容 id 全部可解析');

for (const id of REQUIRED) {
  const r = resolveSkin({ explicitSkin: id }, idx);
  if (r.id !== id) { ok(false, `旧/预设 id ${id} 可解析`, r.id); }
}
ok(true, '10 个点名 id 显式解析循环完成（失败会逐条红）');

ok(normalizeRole('她是个调酒师') === 'bartender', '中文职业归一（调酒师→bartender）');
ok(normalizeRole('神枪手') === 'gunslinger', '中文职业归一（神枪手→gunslinger）');

console.log('\n【D 服装归属门控：MC 皮肤库只属于 garment=mc】');
const legacy = { hero: { name: '勇者' }, guard: { name: '卫兵' } };
ok(isMcGarment('mc') && !isMcGarment('soldier') && !isMcGarment(undefined), 'isMcGarment 只认 mc');

const mcModel = skinOptionModel('mc', 'jules', { manifest, legacySkins: legacy });
ok(mcModel.mode === 'mc', 'mc 服装下下拉为皮肤库模式');
ok(mcModel.groups.reduce((n, g) => n + g.options.length, 0) === 200, 'mc 模式分组含全部 200 项');
ok(mcModel.groups.some((g) => g.options.some((o) => o.id === 'jules')), 'mc 模式含 jules');

const mcOnlyId = manifest.skins.find((s) => s.style === 'doctor' && s.gender === 'f').id;
const solModel = skinOptionModel('soldier', mcOnlyId, { manifest, legacySkins: legacy });
ok(solModel.mode === 'legacy', 'soldier 下回到旧皮肤模式');
ok(solModel.options.some((o) => o.id === 'hero'), 'soldier 模式只列旧 CHARACTER_SKINS');
ok(!solModel.options.some((o) => o.id === mcOnlyId), 'MC 专属 id 不混进其他服装选项');
ok(solModel.hiddenMcId === mcOnlyId, 'MC 专属当前值标记为隐藏占位（不删 track.skin）');

const noneLegacy = skinOptionModel('none', 'hero', { manifest, legacySkins: legacy });
ok(noneLegacy.hiddenMcId === null, '旧皮肤 id 在非 MC 服装下不显示占位');
const defaultModel = skinOptionModel('xbot', 'default', { manifest, legacySkins: legacy });
ok(defaultModel.hiddenMcId === null, 'default 不被当成 MC 专属 id');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
