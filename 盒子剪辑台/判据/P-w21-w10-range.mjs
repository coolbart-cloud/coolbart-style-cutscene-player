#!/usr/bin/env node
/**
 * P-w21-w10-range.mjs — WP21-W10-1 有效距离档案与接触预检
 *
 * 覆盖：
 * A 档案层（武器/徒手最小集/thrown；旧四动作相位兜底 warning；hit/combo 不可配对）
 * B 配对校验与 edge 档案字段规范化（不写样本特判）
 * C 预检（base 8 格 out-of-range；范围内 ok；thrown unsupported；maxCorrection 覆盖）
 * D 播放态限幅（8 格不再 6.4 瞬移；范围正常对齐；thrown 不 warp；override 生效；旧 edge 兼容）
 * E 烘焙限幅（8 格最大偏移受 maxCorrection 限制；thrown 拒绝烘焙）
 * F UI 无硬编码 1.6、目录含徒手最小集、表单默认距离来自档案、错误提示可读
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const prof = await imp('js/w10-engagement-profile.mjs');
const ci = await imp('js/combat-interaction.mjs');
const cp = await imp('js/combat-playback.mjs');
const svc = await imp('js/combat-pair-service.mjs');
const ui = await imp('js/w10-combat-ui.mjs');

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const approx = (a, b, eps = 1e-5) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

function createHost(x = 8) {
  let seq = 0;
  return {
    tracks: [
      { id: 'A', position: [0, 0, 0], nodes: [] },
      { id: 'B', position: [x, 0, 0], nodes: [] },
    ],
    addNode(trackId, data, time) {
      const tr = this.tracks.find((t) => t.id === trackId);
      if (!tr) return null;
      const node = { id: `n${++seq}`, time, ...data };
      tr.nodes.push(node);
      return node;
    },
  };
}

// A. 档案层
const weapon = prof.resolveEngagementProfile('thrust_step', { role: 'attack' });
ok(weapon?.eligible && weapon.mode === 'melee_weapon' && approx(weapon.contactDistance, 1.6)
  && weapon.maxCorrection < 6.4 && weapon.supportsRootWarp,
  'W21W10-01 持械攻击档案默认 1.6m，且限幅低于 8 格全量 6.4m', JSON.stringify(weapon));

const unarmedAtk = prof.resolveEngagementProfile('kick', { role: 'attack' });
const unarmedDef = prof.resolveEngagementProfile('dodge', { role: 'defense' });
ok(unarmedAtk?.eligible && unarmedAtk.mode === 'melee_unarmed'
  && unarmedDef?.eligible && unarmedDef.mode === 'melee_unarmed'
  && approx(unarmedAtk.contactDistance, 1.1),
  'W21W10-02 徒手最小集 attack/kick/uppercut + dodge/backstep 可进入 W10 档案', JSON.stringify({ unarmedAtk, unarmedDef }));

ok(prof.isEngagementActionEligible('attack', 'defense') === false
  && prof.isEngagementActionEligible('hit', 'defense') === false
  && prof.isEngagementActionEligible('combo', 'attack') === false
  && prof.isEngagementActionEligible('draw_sword', 'attack') === false
  && prof.isEngagementActionEligible('uppercut', 'attack') === true,
  'W21W10-03 受击 hit / 连击 combo / 拔剑 不进入配对，徒手攻防角色匹配正确');

const oldThrow = prof.resolveEngagementProfile('throw_light', { role: 'attack' });
ok(oldThrow?.eligible && oldThrow.mode === 'thrown' && oldThrow.supportsRootWarp === false
  && oldThrow.phaseEstimated === true
  && oldThrow.warnings.some((w) => w.code === 'contact-phase-fallback')
  && oldThrow.warnings.some((w) => w.code === 'w10-thrown-no-root-warp'),
  'W21W10-04 投掷类标记 thrown 且不触发近战 warp；旧四动作缺相位显式 warning', JSON.stringify(oldThrow));

// WP32 迁移：dodge 归移动防守（intent=evade），徒手+闪避不再是接触锁 melee_unarmed 配对，
// 而是 evade 模式（不锁接触、权重只作用于防守方）；接触距离仍取徒手攻方档案 1.1m。
const pairUnarmed = prof.resolvePairEngagement('kick', 'dodge');
ok(pairUnarmed.ok && pairUnarmed.mode === 'evade_weapon' && pairUnarmed.defenseIntent === 'evade'
  && pairUnarmed.supportsContactLock === false && pairUnarmed.weights.attack === 0
  && approx(pairUnarmed.contactDistance, 1.1),
  'W21W10-05 徒手+闪避配对走 evade 模式（不锁接触）且接触距离沿用徒手档案 1.1m', JSON.stringify({ mode: pairUnarmed.mode, intent: pairUnarmed.defenseIntent, cd: pairUnarmed.contactDistance }));

// B. 配对校验 + edge 规范化
const hostU = createHost(1.8);
const pairU = svc.applyCombatPair(hostU, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'kick', defenseType: 'dodge', contactAt: 1,
});
ok(pairU.ok && pairU.edges[0].engagementMode === 'evade_weapon' && pairU.edges[0].profileId === 'evade_weapon'
  && approx(pairU.edges[0].distance, 1.1) && pairU.feasibility?.status === 'ok',
  'W21W10-06 服务层可为徒手+闪避建立 evade 配对并携带档案字段（1.1m）', JSON.stringify({ ok: pairU.ok, edge: pairU.edges?.[0], feasibility: pairU.feasibility?.status }));

const badPair = svc.applyCombatPair(createHost(2), {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'attack', defenseType: 'hit', contactAt: 1,
});
ok(!badPair.ok && badPair.code === 'defense-role-invalid',
  'W21W10-07 hit 作为防守被角色校验拒绝', JSON.stringify(badPair));

const normalized = ci.normalizeCombatState({
  edges: [{
    id: 'e1', bridgeId: 'b1', attackNodeId: 'a', defenseNodeId: 'd',
    distance: 1.6, engagementMode: 'melee_weapon', profileId: 'melee_weapon', maxCorrection: 1.2,
  }],
});
ok(normalized.edges[0].engagementMode === 'melee_weapon'
  && normalized.edges[0].profileId === 'melee_weapon'
  && normalized.edges[0].maxCorrection === 1.2,
  'W21W10-08 normalizeCombatState 保留 engagementMode/profileId/maxCorrection');

// C. 预检
const host8 = createHost(8);
const pair8 = svc.applyCombatPair(host8, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'sword_parry', contactAt: 2,
});
const pre8 = svc.preflightCombatEdge(host8, pair8.edges[0].id);
ok(pair8.ok && pre8.status === 'out-of-range' && approx(pre8.baseDistance, 8)
  && pre8.warning?.code === 'w10-out-of-range' && pre8.positionBasis === 'static',
  'W21W10-09 8 格同轴 + 1.6m 目标预检返回 out-of-range/w10-out-of-range', JSON.stringify(pre8));

const host24 = createHost(2.4);
const pair24 = svc.applyCombatPair(host24, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'sword_parry', contactAt: 2,
});
const pre24 = svc.preflightCombatEdge(host24, pair24.edges[0].id);
ok(pre24.status === 'ok' && approx(pre24.baseDistance, 2.4) && approx(pre24.desiredDistance, 1.6)
  && approx(pre24.correction, 0.8),
  'W21W10-10 2.4m 基线与 1.6m 目标在档案范围内预检 ok', JSON.stringify(pre24));

const hostT = createHost(4);
const pairT = svc.applyCombatPair(hostT, {
  attackTrackId: 'A', defenseTrackId: 'B', attackType: 'throw_heavy', defenseType: 'sword_parry', contactAt: 1,
});
const preT = svc.preflightCombatEdge(hostT, pairT.edges[0].id);
ok(pairT.ok && pairT.edges[0].engagementMode === 'thrown'
  && preT.status === 'unsupported' && preT.warning?.code === 'w10-thrown-no-root-warp',
  'W21W10-11 thrown 配对预检 status=unsupported / w10-thrown-no-root-warp', JSON.stringify({ pairT: pairT.ok, preT }));

const overridePre = prof.checkCombatFeasibility({
  attackType: 'thrust_step', defenseType: 'sword_parry', desiredDistance: 1.6, maxCorrectionOverride: 1.0,
  attackPosition: { x: 0, y: 0, z: 0 }, defensePosition: { x: 2.8, y: 0, z: 0 }, positionBasis: 'static',
  edge: { distance: 1.6, maxCorrection: 1.0 },
});
ok(overridePre.status === 'out-of-range',
  'W21W10-12 edge.maxCorrection 覆盖为 1.0 时，2.8m 基线（需 1.2m 修正）预检转 out-of-range（限幅生效）', JSON.stringify(overridePre));

// D. 播放态限幅
const diag8 = [];
const offsets8 = cp.collectCombatOffsetsAtTime(host8, 2, { diagnostics: diag8 });
const atk8 = offsets8.get('A');
ok(atk8 && Math.hypot(atk8.x, atk8.z) <= prof.W10_ENGAGEMENT_BASE.melee_weapon.maxCorrection + 1e-4
  && Math.hypot(atk8.x, atk8.z) < 6.4 - 0.01
  && diag8.some((d) => d.code === 'w10-out-of-range' && d.baseDistance === 8 && d.appliedCorrection !== 6.4),
  'W21W10-13 8 格播放态只做限幅修正，不出现一次性 6.4 格拉扯', JSON.stringify({ atk8, diag8 }));

const diag24 = [];
const offsets24 = cp.collectCombatOffsetsAtTime(host24, 2, { diagnostics: diag24 });
const atk24 = offsets24.get('A');
ok(atk24 && approx(atk24.x, 0.8, 1e-3) && diag24.length === 0,
  'W21W10-14 2.4m 范围内播放态正常对齐到 1.6m（攻击方 x+0.8）', JSON.stringify({ atk24, diag24 }));

const diagT = [];
const offsetsT = cp.collectCombatOffsetsAtTime(hostT, 1, { diagnostics: diagT });
ok(offsetsT.size === 0 && diagT.some((d) => d.code === 'w10-thrown-no-root-warp'),
  'W21W10-15 thrown 配对播放态不产生近战偏移并给出诊断', JSON.stringify({ size: offsetsT.size, diagT }));

host8._w10Combat.edges[0].maxCorrection = 1.0;
const diagCap = [];
const offsetsCap = cp.collectCombatOffsetsAtTime(host8, 2, { diagnostics: diagCap });
const atkCap = offsetsCap.get('A');
ok(atkCap && approx(Math.hypot(atkCap.x, atkCap.z), 1.0, 1e-4),
  'W21W10-16 edge.maxCorrection=1.0 时播放态偏移被限到 1.0m', JSON.stringify(atkCap));
delete host8._w10Combat.edges[0].maxCorrection;

const legacyHost = {
  tracks: [
    { id: 'A', nodes: [{ id: 'a', type: 'thrust_step', time: 1, duration: 5, position: [2, 0, 0] }] },
    { id: 'B', nodes: [{ id: 'd', type: 'overhead_block', time: 0.95, duration: 5, position: [-2, 0, 0] }] },
  ],
  _w10Combat: {
    schema: 'voxel.w10-combat-interaction/v1',
    bridges: [{ id: 'w10-bridge:d', defenseNodeId: 'd', attackNodeIds: ['a'] }],
    edges: [{ id: 'w10-edge:a:d', bridgeId: 'w10-bridge:d', attackNodeId: 'a', defenseNodeId: 'd', distance: 1.6 }],
  },
};
const legacyOffsets = cp.collectCombatOffsetsAtTime(legacyHost, 4.2);
const legacyAtk = legacyOffsets.get('A');
ok(legacyAtk && approx(legacyAtk.x, -2.4, 1e-3),
  'W21W10-17 旧 edge 无档案字段仍按动作类型解析档案并保留 4m→1.6m 完整对齐', JSON.stringify(legacyAtk));

// E. 烘焙限幅
const resolverFor = (host) => ({ trackId }) => {
  const tr = host.tracks.find((t) => String(t.id) === String(trackId));
  return tr?.position || { x: 0, y: 0, z: 0 };
};
const bake8 = svc.bakeCombatEdgeOffsets(host8, pair8.edges[0].id, { positionResolver: resolverFor(host8) });
const bakeMax = Math.max(...(bake8.bake?.curves?.attack || []).map((k) => Math.hypot(k.x, k.z)));
ok(bake8.ok && bakeMax <= prof.W10_ENGAGEMENT_BASE.melee_weapon.maxCorrection + 1e-3
  && bakeMax < 6.4 - 0.01
  && bake8.warnings.some((w) => w.code === 'w10-out-of-range'),
  'W21W10-18 烘焙 8 格曲线最大偏移受 maxCorrection 限制，不写 6.4m 瞬移', JSON.stringify({ bakeMax, diagnostics: bake8.diagnostics, warnings: bake8.warnings }));

const bakeT = svc.bakeCombatEdgeOffsets(hostT, pairT.edges[0].id);
ok(!bakeT.ok && bakeT.code === 'w10-thrown-no-root-warp',
  'W21W10-19 thrown 配对拒绝近战位移烘焙（w10-thrown-no-root-warp）', JSON.stringify({ ok: bakeT.ok, code: bakeT.code }));

// F. UI
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(!/1\.6/.test(uiSource),
  'W21W10-20 w10-combat-ui.mjs 不再硬编码 1.6（默认距离从档案派生）');
const catalog = ui.collectCombatCatalog({
  weapon_attack: [{ type: 'thrust_step', label: '突刺', duration: 5 }, { type: 'draw_sword', label: '拔剑', duration: 2 }],
  weapon_defense: [{ type: 'sword_parry', label: '剑格挡', duration: 2.5 }],
  standard: [
    { type: 'attack', label: '攻击' }, { type: 'kick', label: '踢' }, { type: 'uppercut', label: '上勾拳' },
    { type: 'dodge', label: '闪避' }, { type: 'backstep', label: '后撤' }, { type: 'hit', label: '受击' }, { type: 'combo', label: '连击' },
  ],
});
const atkTypes = catalog.attacks.map((a) => a.type);
const defTypes = catalog.defenses.map((a) => a.type);
ok(atkTypes.includes('kick') && atkTypes.includes('attack') && !atkTypes.includes('hit')
  && defTypes.includes('dodge') && defTypes.includes('backstep') && !defTypes.includes('hit') && !defTypes.includes('combo'),
  'W21W10-21 UI 目录纳入徒手最小集并排除 hit/combo/draw_sword', JSON.stringify({ atkTypes, defTypes }));

const unarmedCatalog = ui.collectCombatCatalog({
  standard: [{ type: 'kick', label: '踢' }, { type: 'dodge', label: '闪避' }],
});
const unarmedHtml = ui.renderPanelHtml(createHost(1.8), unarmedCatalog, {});
const unarmedForm = ui.createPairFromForm(createHost(1.8), {
  attackType: 'kick', defenseType: 'dodge', attackTrackId: 'A', defenseTrackId: 'B', contactAt: 2,
});
ok(!unarmedHtml.includes('id="w10Distance"')
  && unarmedForm.ok && approx(unarmedForm.edges?.[0]?.distance, 1.1),
  'W21W10-22 旧手工距离输入已下线；徒手配对创建默认距离仍来自徒手档案（1.1）',
  JSON.stringify({ formOk: unarmedForm.ok, code: unarmedForm.code, distance: unarmedForm.edges?.[0]?.distance }));
const menuHtml = ui.renderCardMenuHtml(createHost(1.8), unarmedCatalog, 'dodge', 'defense');
ok(menuHtml.includes('旧二级菜单已下线') && approx(prof.defaultDistanceForPair('kick', 'dodge'), 1.1),
  'W21W10-23 卡片二级菜单已退役，徒手默认距离仍由档案真源派生（1.1）');

ok(ui.describeW10Failure({ ok: false, code: 'w10-thrown-no-root-warp' }).includes('投掷')
  && ui.describeW10Failure({ ok: false, code: 'w10-out-of-range' }).includes('有效范围'),
  'W21W10-24 UI 对 thrown / out-of-range 失败给出可执行中文提示');

const rows8 = ui.collectBridgeRows(host8);
ok(rows8.length === 1 && rows8[0].profile?.mode === 'melee_weapon'
  && rows8[0].feasibility?.status === 'out-of-range',
  'W21W10-25 面板行模型透出档案模式与预检状态', JSON.stringify(rows8[0]?.profile));

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);