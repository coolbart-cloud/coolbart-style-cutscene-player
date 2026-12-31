// Wave4B 验证脚本：动态 import 两个新配方，确认 default export 结构；
// 调 applyRecipe 确认单人配方不再要求 supportPos；双人 reverse 向后兼容。
// 运行：node js/_verify_wave4b.mjs
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
// 版本戳：与产品内部说明符同 URL，否则同一模块分裂成两个实例（配方模块有模块级状态）。
const AV = JSON.parse(readFileSync(join(here, '..', 'asset-version.json'), 'utf8')).v;
const presetsUrl = pathToFileURL(join(here, 'combo-presets.mjs')).href + '?v=' + AV;

let pass = 0, fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass++; console.log(`  PASS  ${msg}`); }
  else { fail++; console.log(`  FAIL  ${msg}`); }
};

// 1. 直接 import 两个新配方文件，确认 default export 结构
console.log('== 1. 新配方 default export 结构 ==');
const sMod = await import(pathToFileURL(join(here, 'combo-recipes', 'steadicam_follow.mjs')).href);
const hMod = await import(pathToFileURL(join(here, 'combo-recipes', 'hero_orbit_360.mjs')).href);
const s = sMod.default, h = hMod.default;
ok(s && s.id === 'steadicam_follow', 'steadicam_follow.id === "steadicam_follow"');
ok(s && s.name === '一镜到底跟拍', `steadicam_follow.name === "${s && s.name}"`);
ok(s && s.needsMembers === 1, 'steadicam_follow.needsMembers === 1');
ok(s && Array.isArray(s.lanes) && s.lanes.length === 1, 'steadicam_follow.lanes.length === 1');
const sl = s.lanes[0];
ok(sl.subjectRole === 'lead', `steadicam lane.subjectRole === "${sl.subjectRole}"`);
ok(sl.shotType === 'MEDIUM_WIDE', `steadicam lane.shotType === "${sl.shotType}"`);
ok(sl.frameH === 4.0, `steadicam lane.frameH === ${sl.frameH}`);
ok(sl.framex === 0, `steadicam lane.framex === ${sl.framex}`);
ok(sl.azRelDeg === 0, `steadicam lane.azRelDeg === ${sl.azRelDeg}`);
ok(sl.durationFraction === 1.0, `steadicam lane.durationFraction === ${sl.durationFraction}`);
ok(sl.movement === 'follow', `steadicam lane.movement === "${sl.movement}"`);

ok(h && h.id === 'hero_orbit_360', 'hero_orbit_360.id === "hero_orbit_360"');
ok(h && h.name === '英雄环绕360', `hero_orbit_360.name === "${h && h.name}"`);
ok(h && h.needsMembers === 1, 'hero_orbit_360.needsMembers === 1');
const hl = h.lanes[0];
ok(hl.movement === 'orbit', `orbit lane.movement === "${hl.movement}"`);
ok(hl.orbitRadius === 8, `orbit lane.orbitRadius === ${hl.orbitRadius}`);
ok(hl.orbitHeight === 2, `orbit lane.orbitHeight === ${hl.orbitHeight}`);
ok(hl.revolutions === 1, `orbit lane.revolutions === ${hl.revolutions}`);
ok(hl.frameH === 3.5, `orbit lane.frameH === ${hl.frameH}`);

// 2. loadRecipe 动态加载
console.log('== 2. loadRecipe(id) 动态加载 ==');
const { loadRecipe, applyRecipe, KNOWN_RECIPE_IDS } = await import(presetsUrl);
const sLoaded = await loadRecipe('steadicam_follow');
const hLoaded = await loadRecipe('hero_orbit_360');
ok(sLoaded.id === 'steadicam_follow', 'loadRecipe("steadicam_follow") 成功');
ok(hLoaded.id === 'hero_orbit_360', 'loadRecipe("hero_orbit_360") 成功');
ok(KNOWN_RECIPE_IDS.includes('steadicam_follow'), 'KNOWN_RECIPE_IDS 含 steadicam_follow');
ok(KNOWN_RECIPE_IDS.includes('hero_orbit_360'), 'KNOWN_RECIPE_IDS 含 hero_orbit_360');

// 3. applyRecipe 单人配方：不给 supportPos，不应抛错
console.log('== 3. applyRecipe 单人配方（无 supportPos）==');
const group = { time: 0, duration: 5 };
const lead = { id: 'lead_1', x: 0, z: 0 };
let sPlan = null, sErr = null;
try {
  sPlan = applyRecipe(s, { group, leadPos: lead, sourceNodeId: 'node_lead_1', sourceDurations: [5] });
} catch (e) { sErr = e; }
ok(sErr == null, `steadicam applyRecipe 不抛错（err=${sErr && sErr.message}）`);
ok(sPlan && sPlan.length === 1, `steadicam plan.length === 1（实际 ${sPlan && sPlan.length}）`);
if (sPlan) {
  const sp = sPlan[0];
  ok(sp.subject === 'lead_1', `steadicam spec.subject === "${sp.subject}"`);
  ok(sp.movement === 'follow', `steadicam spec.movement === "${sp.movement}"`);
  ok(sp.fov != null && sp.fov > 0, `steadicam spec.fov 已反算（${sp.fov}）`);
  ok(sp.over == null, 'steadicam spec.over === null');
  ok(sp.copyOf === 'node_lead_1', `steadicam spec.copyOf === "${sp.copyOf}"`);
}

let hPlan = null, hErr = null;
try {
  hPlan = applyRecipe(h, { group, leadPos: lead, sourceNodeId: 'node_lead_1', sourceDurations: [5] });
} catch (e) { hErr = e; }
ok(hErr == null, `hero_orbit applyRecipe 不抛错（err=${hErr && hErr.message}）`);
if (hPlan) {
  const hp = hPlan[0];
  ok(hp.movement === 'orbit', `orbit spec.movement === "${hp.movement}"`);
  ok(hp.orbitRadius === 8, `orbit spec.orbitRadius === ${hp.orbitRadius}`);
  ok(hp.orbitHeight === 2, `orbit spec.orbitHeight === ${hp.orbitHeight}`);
  ok(hp.revolutions === 1, `orbit spec.revolutions === ${hp.revolutions}`);
  ok(hp.fov != null && hp.fov > 0, `orbit spec.fov 已反算（${hp.fov}）`);
}

// 4. 双人 reverse 向后兼容：给 leadPos+supportPos，应仍产出 4 条 lane
console.log('== 4. 双人 reverse 向后兼容 ==');
const reverse = await loadRecipe('reverse');
const support = { id: 'support_1', x: 3, z: 1 };
let rPlan = null, rErr = null;
try {
  rPlan = applyRecipe(reverse, {
    group: { time: 0, duration: 4 },
    leadPos: lead, supportPos: support,
    sourceNodeId: 'node_lead_1',
    sourceNodes: { lead: 'node_lead_1', support: 'node_support_1' },
    sourceDurations: [4, 3.5],
  });
} catch (e) { rErr = e; }
ok(rErr == null, `reverse applyRecipe 不抛错（err=${rErr && rErr.message}）`);
ok(rPlan && rPlan.length === 4, `reverse plan.length === 4（实际 ${rPlan && rPlan.length}）`);
if (rPlan) {
  const roles = rPlan.map(p => p.subject).join(',');
  ok(rPlan[0].over != null, `reverse F1 带 over（over=${rPlan[0].over}）`);
  ok(rPlan[0].fov != null, `reverse F1 fov 已反算（${rPlan[0].fov}）`);
  ok(rPlan[0].framex != null, `reverse F1 framex 已解（${rPlan[0].framex}）`);
  ok(rPlan[0].movement == null, `reverse F1 movement === null（向后兼容，实际 ${rPlan[0].movement}）`);
  ok(rPlan[0].rig == null, `reverse F1 rig === null（实际 ${rPlan[0].rig}）`);
}

// 5. 双人配方缺 supportPos 仍应抛错（向后兼容：needsMembers=2 必须给 support）
console.log('== 5. 双人 reverse 缺 supportPos 仍抛错 ==');
let rNoSup = null;
try {
  applyRecipe(reverse, { group: { time: 0, duration: 4 }, leadPos: lead, sourceNodeId: 'n1' });
} catch (e) { rNoSup = e; }
ok(rNoSup instanceof TypeError, `reverse 缺 supportPos 抛 TypeError（实际 ${rNoSup && rNoSup.message}）`);

console.log(`\n== 结果：${pass} passed, ${fail} failed ==`);
process.exit(fail ? 1 : 0);
