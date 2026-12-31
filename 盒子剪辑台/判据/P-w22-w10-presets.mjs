#!/usr/bin/env node
/**
 * P-w22-w10-presets.mjs — WP22-1 武器攻防卡后台预设单一真源
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const presets = await imp('js/w10-pair-presets.mjs');
const prof = await imp('js/w10-engagement-profile.mjs');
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

const eligible = presets.collectWeaponPresetEligibleActions();
ok(eligible.attacks.length >= 10 && eligible.defenses.length >= 10,
  'W22P-01 武器攻/防预设候选来自档案资格与 node-registry 武器姿态，不靠硬编码UI枚举',
  JSON.stringify({ attacks: eligible.attacks.length, defenses: eligible.defenses.length }));

const resolved = [...eligible.attacks, ...eligible.defenses].map((type) => presets.resolveCardPreset(type));
const bad = resolved.filter((item) => !item.ok);
ok(bad.length === 0,
  'W22P-02 每张有资格的武器攻/防卡都能解析出 ok 预设（缺失/不兼容显式诊断而非静默兜底）',
  JSON.stringify(bad.slice(0, 3)));

const attackResolved = resolved.filter((item) => item.ok && item.role === 'attack');
const defenseResolved = resolved.filter((item) => item.ok && item.role === 'defense');
const uniqueDefaults = attackResolved.every((item) => item.partners.includes(item.defaultPartner)
  && item.presets.some((p) => p.id === item.defaultPresetId && p.partnerType === item.defaultPartner));
ok(uniqueDefaults,
  'W22P-03 每个攻击预设的默认防守必须存在于自身 partners，且 defaultPresetId 指向同一项');

const allPairsValid = attackResolved.every((item) => item.presets.every((p) => {
  const pair = prof.resolvePairEngagement(item.actionType, p.partnerType);
  return pair.ok && item.partners.includes(p.partnerType);
})) && defenseResolved.every((item) => item.presets.every((p) => {
  const pair = prof.resolvePairEngagement(p.partnerType, item.actionType);
  return pair.ok && item.partners.includes(p.partnerType);
}));
ok(allPairsValid,
  'W22P-04 攻击侧声明的每个预设组合都通过 W10 有效距离档案校验');

const reverseOk = defenseResolved.every((item) => item.partners.length > 0
  && item.partners.every((attackType) => attackResolved.some((atk) => atk.actionType === attackType && atk.partners.includes(item.actionType))));
ok(reverseOk,
  'W22P-05 防守侧的 partners/defaultAttack 全部由攻击表反向派生，没有第二份清单漂移');

const noneOk = presets.resolveCardPreset('kick').ok === false
  && presets.resolveCardPreset('dodge').ok === false
  && presets.resolveCardPreset('draw_sword').ok === false
  && presets.resolveCardPreset('hit').ok === false
  && presets.resolveCardPreset('__nope__').ok === false;
ok(noneOk,
  'W22P-06 徒手最小集/拔剑/受击/未知动作不会被误判为武器预设卡（普通单块拖放语义保留）');

const thrust = presets.resolveCardPreset('thrust_step');
const overhead = presets.resolveCardPreset('overhead_block');
const attackDraft = ui.buildPresetCardDraft({ tracks: [{ id: 'A', nodes: [] }] }, {
  actionType: 'thrust_step', role: 'attack', partnerType: 'sword_parry',
});
const defenseDraft = ui.buildPresetCardDraft({ tracks: [{ id: 'A', nodes: [] }] }, {
  actionType: 'overhead_block', role: 'defense', partnerType: 'overhead_swing',
});
ok(thrust.ok && overhead.ok
  && attackDraft.ok && attackDraft.draft.attackType === 'thrust_step' && attackDraft.draft.defenseType === 'sword_parry'
  && attackDraft.draft.attackTrackId === '' && attackDraft.draft.defenseTrackId === ''
  && defenseDraft.ok && defenseDraft.draft.attackType === 'overhead_swing' && defenseDraft.draft.defenseType === 'overhead_block'
  && attackDraft.draft.distancePreset === 'single',
  'W22P-07 预设草稿按攻/防角色都能生成双块数据，且不提前锁死另一端人物轴');

const badPartner = ui.buildPresetCardDraft({}, { actionType: 'thrust_step', role: 'attack', partnerType: 'kick' });
ok(!badPartner.ok && badPartner.code === 'preset-partner-invalid',
  'W22P-08 预设卡拖放非法搭档返回 preset-partner-invalid，不静默换默认值');

const unarmedControls = ui.renderPresetCardControlsHtml(presets.resolveCardPreset('kick'));
const weaponControls = ui.renderPresetCardControlsHtml(thrust);
ok(unarmedControls === '' && weaponControls.includes('双块') && weaponControls.includes('data-w10-card-preset="1"'),
  'W22P-09 只有武器预设卡追加“双块”标记与预设选择器，普通动作卡不挂冗余UI');

const panelHtml = ui.renderPanelHtml({ tracks: [] }, {}, {});
ok(!panelHtml.includes('w10CreateBtn') && !panelHtml.includes('w10AttackType')
  && !panelHtml.includes('w10DefenseType') && !panelHtml.includes('w10ContactAt'),
  'W22P-10 旧“格斗成对动作”手工创建表单和冗余选项已从常驻面板下线');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);