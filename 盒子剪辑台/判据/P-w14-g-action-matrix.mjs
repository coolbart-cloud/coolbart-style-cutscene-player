#!/usr/bin/env node
/**
 * P-w14-g-action-matrix.mjs — WP14-G：完整格斗动作矩阵的回归扩面 + W10 同帧接触一致性。
 *
 * 对注册表里所有格斗攻击（17）逐一与 parry_kick 配对，对所有格斗防守（18）逐一与 thrust_step 配对：
 *   - 创建配对 + bake 成功，初始接触=3.20s 且 W10 派生为 current；
 *   - 把攻击时长 +0.5s 后，接触派生按比例更新、防守端保持不动、W10 正确标记 stale；
 *   - 用 WP14-G 统一默认策略（W10_DEFAULT_REPAIR_POLICIES 全开）修复后，冻结窗起点与接触同帧；
 *   - undoLastCombatPair 能回滚最近一次 rebake（恢复为 stale，可再次修复）。
 * 断言数量随注册表动作数动态生成；动作集合来自 node-registry，不手抄清单。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { ACTIONS, getActionMeta } = await import(u('js/node-registry.js'));
const { isCombatAttackMeta, isCombatDefenseMeta } = await import(u('js/combat-interaction.mjs'));
const { resolvePairEngagement } = await import(u('js/w10-engagement-profile.mjs'));
const mutations = await import(u('lib/cli-combat-mutations.mjs'));
const combatState = await import(u('js/combat-pair-service.mjs'));
const combatPlayback = await import(u('js/combat-playback.mjs'));
const repairService = await import(u('js/w10-derived-repair-service.mjs'));
const repairPlan = await import(u('js/w10-derived-repair-plan.mjs'));

let passed = 0;
let failed = 0;
function ok(label, cond, detail = '') {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const approx = (a, b, eps = 1e-4) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const metaOf = (type) => { try { return getActionMeta(type) || {}; } catch { return {}; } };
const attacks = Object.keys(ACTIONS).filter((type) => isCombatAttackMeta(metaOf(type)));
const defenses = Object.keys(ACTIONS).filter((type) => isCombatDefenseMeta(metaOf(type)));

function exercise({ axis, attackType, defenseType, attackDuration, defenseDuration }) {
  const tag = `${axis}:${attackType}→${defenseType}`;
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  for (const x of [-3, 0, 3]) player.addTrack('hero', [x, 0, 0]);

  const created = mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType,
    defenseType,
    contactAt: 3.2,
    distance: 1.6,
    attackDuration,
    defenseDuration,
  });
  const baked = created.ok ? mutations.bakeCombatEdgeForHost(player, { edgeId: created.edgeId }) : null;
  // WP21-W10-1：投掷/飞行类（含被档案判为 thrown 的守方）明确不支持近战根位移；
  // 旧矩阵对全量动作笛卡尔积要求 bake 成功，现按档案区分：melee 走完整 bake 校验，thrown 断言被护栏拒绝。
  const pairMode = resolvePairEngagement(attackType, defenseType)?.mode;
  if (pairMode === 'thrown') {
    ok(`MATRIX-01 ${tag} thrown 配对拒绝近战根位移 bake（w10-thrown-no-root-warp）`,
      created.ok === true && baked?.ok === false && baked?.code === 'w10-thrown-no-root-warp',
      JSON.stringify({ created: created.code || null, baked: baked?.code || null }));
    return;
  }
  ok(`MATRIX-01 ${tag} 创建并 bake 成功`, created.ok === true && baked?.ok === true,
    JSON.stringify(created.code || baked?.code || null));
  if (!created.ok || !baked?.ok) return;

  const edge0 = combatState.getCombatState(player).edges.find((e) => e.id === created.edgeId);
  const attackNode = player.tracks.find((t) => t.id === 'A').nodes[0];
  const defenseNode = player.tracks.find((t) => t.id === 'B').nodes[0];
  const hitPhase = (edge0.attackContactAt - attackNode.time) / attackNode.duration;
  const initialAttackContact = edge0.attackContactAt;
  const initialDefenseContact = edge0.defenseContactAt;
  const initialPlan = repairPlan.planW10DerivedRepairs(player, repairPlan.W10_DEFAULT_REPAIR_POLICIES);
  ok(`MATRIX-02 ${tag} 初始接触落在各自节点窗口内且防守锚定 3.20s、W10 current`,
    edge0?.attackContactAt >= attackNode.time && edge0?.attackContactAt <= attackNode.time + attackNode.duration
    && approx(initialDefenseContact, 3.2)
    && initialDefenseContact >= defenseNode.time && initialDefenseContact <= defenseNode.time + defenseNode.duration
    && initialPlan.summary?.actionable === 0,
    JSON.stringify({ ac: edge0?.attackContactAt, dc: edge0?.defenseContactAt, at: attackNode.time, dur: attackNode.duration, dt: defenseNode.time, dd: defenseNode.duration, plan: initialPlan.summary }));

  const oldDur = attackNode.duration;
  const delta = 0.5;
  const newDur = Number((oldDur + delta).toFixed(4));
  const changed = player.setNodeDuration(attackNode.id, newDur);
  combatPlayback.syncCombatContacts(player);
  const edge1 = combatState.getCombatState(player).edges.find((e) => e.id === created.edgeId);
  const expectedContact = initialAttackContact + hitPhase * delta;
  const stalePlan = repairPlan.planW10DerivedRepairs(player, repairPlan.W10_DEFAULT_REPAIR_POLICIES);
  ok(`MATRIX-03 ${tag} 时长变更后接触按命中相位重算、防守不动、W10 标 stale`,
    Boolean(changed) && approx(edge1?.attackContactAt, expectedContact)
    && approx(edge1?.defenseContactAt, 3.2)
    && stalePlan.summary?.stale === 1 && stalePlan.summary?.actionable === 1,
    JSON.stringify({ changed: Boolean(changed), ac: edge1?.attackContactAt, exp: expectedContact, dc: edge1?.defenseContactAt, plan: stalePlan.summary }));

  const repaired = repairService.repairW10DerivedArtifactsForHost(player, { ...repairPlan.W10_DEFAULT_REPAIR_POLICIES });
  const edge2 = combatState.getCombatState(player).edges.find((e) => e.id === created.edgeId);
  const afterPlan = repairPlan.planW10DerivedRepairs(player, repairPlan.W10_DEFAULT_REPAIR_POLICIES);
  ok(`MATRIX-04 ${tag} 默认策略修复后冻结窗与接触同帧、W10 回 current`,
    repaired.ok === true && repaired.changed === true && repaired.repairSummary?.executed === 1
    && afterPlan.summary?.actionable === 0
    && approx(edge2?.attackFreezeStart, edge2?.attackContactAt)
    && approx(edge2?.defenseFreezeStart, edge2?.defenseContactAt),
    JSON.stringify({ ok: repaired.ok, code: repaired.code, summary: repaired.repairSummary, plan: afterPlan.summary, af: edge2?.attackFreezeStart, ac: edge2?.attackContactAt }));

  const undone = combatState.undoLastCombatPair(player);
  const undonePlan = repairPlan.planW10DerivedRepairs(player, repairPlan.W10_DEFAULT_REPAIR_POLICIES);
  ok(`MATRIX-05 ${tag} undo 回滚 rebake 后重新标 stale，可再次修复`,
    undone.ok === true && undonePlan.summary?.stale === 1 && undonePlan.summary?.actionable === 1,
    JSON.stringify({ ok: undone.ok, code: undone.code, plan: undonePlan.summary }));
}

for (const attackType of attacks) {
  const meta = metaOf(attackType);
  exercise({
    axis: 'ATTACK',
    attackType,
    defenseType: 'parry_kick',
    attackDuration: Number(meta.duration) || 2,
    defenseDuration: 3,
  });
}
for (const defenseType of defenses) {
  exercise({
    axis: 'DEFENSE',
    attackType: 'thrust_step',
    defenseType,
    attackDuration: Number(metaOf('thrust_step').duration) || 5,
    defenseDuration: 3,
  });
}

// 静态守护：动作集合不手抄，且默认策略三键全开。
ok('MATRIX-CATALOG 攻击/防守矩阵来自注册表且非空', attacks.length >= 17 && defenses.length >= 18,
  JSON.stringify({ attacks: attacks.length, defenses: defenses.length }));
ok('MATRIX-POLICY 默认策略三键全开', repairPlan.W10_DEFAULT_REPAIR_POLICIES.rebakeStale === true
  && repairPlan.W10_DEFAULT_REPAIR_POLICIES.clearInvalid === true
  && repairPlan.W10_DEFAULT_REPAIR_POLICIES.clearMissingEndpoints === true);

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed} (attacks=${attacks.length}, defenses=${defenses.length})`);
process.exit(failed === 0 ? 0 : 1);