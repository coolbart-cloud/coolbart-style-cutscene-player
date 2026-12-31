/** 临时只读探针 4：W10 edge 接触时间不随 duration 修改重算 → 补偿包络整段失效（不进项目判据目录）。 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const ROOT = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台';
const combat = await import(pathToFileURL(path.join(ROOT, 'js/combat-interaction.mjs')).href);
const pb = await import(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href);
const { getActionMeta } = await import(pathToFileURL(path.join(ROOT, 'js/node-registry.js')).href);

const meta = getActionMeta('thrust_step');
const defenseMeta = getActionMeta('parry_kick');

// 1) 按 D=5 建边时：接触时间
const attack = { id: 'a1', type: 'thrust_step', time: 0, duration: 5, position: [-3, 0, 0] };
const defense = { id: 'd1', type: 'parry_kick', time: 1, duration: 2, position: [3, 0, 0] };
const ac0 = combat.contactTime({ ...attack, __w10Role: 'attack' }, meta);
const dc0 = combat.contactTime({ ...defense, __w10Role: 'defense' }, defenseMeta);
console.log('[1] 建边时(D=5): attackContactAt=', ac0, ' defenseContactAt=', dc0);

// 2) 用户把 attack duration 从 5 改成 2（setNodeDuration 只写 node.duration，不看 _w10Combat）
attack.duration = 2;
const acExpected = combat.contactTime({ ...attack, __w10Role: 'attack' }, meta);
console.log('[2] duration 改为 2 后: 真实命中时刻 phase*D =', acExpected, ' | 但 edge 里存的仍是', ac0);

// 3) 用旧 edge.attackContactAt 采样包络：整个 0..2 窗口是否还能触发补偿？
const edge = { distance: 1.6, attackContactAt: ac0, defenseContactAt: dc0 };
let maxEnv = 0, maxAt = null;
for (let i = 0; i <= 200; i++) {
  const t = (i / 200) * attack.duration;
  const e = pb.combatEnvelopeAtTime(attack, edge.attackContactAt, t, {});
  if (e > maxEnv) { maxEnv = e; maxAt = t; }
}
console.log(`[3] 用旧 contactAt=${ac0} 在 [0,2] 采样: 最大包络=${maxEnv} (at t=${maxAt})  ← 0 表示补偿整段不再生效`);
console.log('[4] 正确 contactAt 的对照: 最大包络=', Math.max(...Array.from({ length: 201 }, (_, i) => pb.combatEnvelopeAtTime(attack, acExpected, (i / 200) * 2, {}))));