import fs from 'node:fs';
import * as THREE from 'file:///D:/workbuddy/方块世界tailorrig/盒子剪辑台/node_modules/three/index.mjs';
import { pathToFileURL } from 'node:url';
const R = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台/';
const { VoxelCharacter } = await import(pathToFileURL(R + 'js/characters.js').href);
const rt = await import(pathToFileURL(R + 'js/actions/action-runtime.js').href);
const prof = await import(pathToFileURL(R + 'js/w10-engagement-profile.mjs').href);
const sr = await import(pathToFileURL(R + 'js/actions/seek-restore.mjs').href);
const svc = await import(pathToFileURL(R + 'js/combat-pair-service.mjs').href);
const { createHeadlessCutPlayer } = await import(pathToFileURL(R + 'lib/headless-cut-player.mjs').href);
let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail); } };
const mk = () => { const ch = new VoxelCharacter(new THREE.Group()); ch.world = { getSurfaceHeight: () => 10 }; ch.group.position.set(0, 10, 0); ch.refreshGround(); return ch; };
const runTo = (ch, t) => { let e = 0; while (e < t - 1e-6) { const dt = Math.min(1 / 60, t - e); rt.tickAction(ch, dt); e += dt; } ch.group.updateMatrixWorld(true); return new THREE.Box3().setFromObject(ch.group); };
const cases = [['crouch', 0.3, 0.25, 9.88, 9.99], ['kneel_cough', 1.5, 1.4, 9.88, 9.98], ['pant_on_knee', 4, 3.5, 9.86, 9.96], ['sitting', 0.25, 0.6, 9.88, 9.98]];
for (const [id, dur, at, lo, hi] of cases) {
  const ch = mk(); rt.enterAction(ch, id, { duration: dur }); const b = runTo(ch, at);
  ok('WP43-1 ' + id + ' 声明垂直所有权且贴地不悬空不陷地', ch._actVerticalOwned === true && b.min.y >= lo && b.min.y <= hi, JSON.stringify({ owned: ch._actVerticalOwned, min: +b.min.y.toFixed(4), range: [lo, hi] }));
}
{
  const ch = mk(); rt.enterAction(ch, 'sitting', { duration: 0.25 }); runTo(ch, 0.8); const ySit = ch.group.position.y;
  rt.enterAction(ch, 'standing', { duration: 0.25 }); runTo(ch, 0.8); const b = runTo(ch, 0.01);
  ok('WP43-1 坐→站回到同一地面基线（不累计下沉）', Math.abs(ySit - 9.62) < 0.03 && Math.abs(ch.group.position.y - 10) < 0.01 && b.min.y >= 9.88 && b.min.y <= 9.99, JSON.stringify({ ySit, yStand: ch.group.position.y, min: b.min.y }));
}
{
  const ch = mk(); rt.enterAction(ch, 'jumping', { duration: 1.0 }); runTo(ch, 0.5); const b = runTo(ch, 0.01);
  const clearance = b.min.y - 10;
  ok('WP43-2 跳跃腾空量级合理（脚离地约 0.6–0.8m，不再 2.5m）', clearance > 0.55 && clearance < 0.85 && ch._actVerticalOwned === true, JSON.stringify({ clearance }));
}
{
  const ev = [{ time: 28.95, action: { type: 'character_lie_down', id: 'B', duration: 3.2, animState: 'lie_down', seekHold: true } }];
  const a1 = sr.selectSeekOneShotTargets(ev, 31.2);
  const a2 = sr.selectSeekOneShotTargets(ev, 32.5);
  ok('WP43-3 seek 落在姿态窗内恢复时钟', a1.active.length === 1 && Math.abs(a1.active[0].windowElapsed - 2.25) < 1e-6, JSON.stringify(a1));
  ok('WP43-3 seek 越过名义时长窗仍保持末姿态（不叫起身）', a2.active.length === 1 && Math.abs(a2.active[0].windowElapsed - 3.55) < 1e-6 && a2.ended.length === 0, JSON.stringify(a2));
  const ev2 = [{ time: 1, action: { type: 'character_attack', id: 'A', duration: 1, animState: 'attack' } }];
  const a3 = sr.selectSeekOneShotTargets(ev2, 2.5);
  ok('WP43-3 普通一次性动作越过窗仍照旧收尾回 idle', a3.active.length === 0 && a3.ended.length === 1, JSON.stringify(a3));
  const ms = fs.readFileSync(R + 'js/macro-system.js', 'utf8');
  ok('WP43-3 宏展开专用事件带 animState/seekHold（lie_down/kneel_cough/pant_on_knee/fall_back_stiff/hang_off_edge）',
    ["type: 'character_lie_down', id: char.id, duration: act.duration ?? 3.2, animState: 'lie_down', seekHold: true", "type: 'character_kneel_cough', id: char.id, duration: act.duration ?? 1.5, animState: 'kneel_cough', seekHold: true"].every((t) => ms.includes(t)));
}
{
  const dual = prof.buildPairDualAxisCurve({ baseDistance: 1.6, approachSpeed: 0.8, separateSpeed: 1.0, before: 1.2, after: 1.5 });
  ok('WP43-4 双轴构建：负 dt 相近键 + dt=0 基准 + 正 dt 相离键同时存在',
    dual.ok && dual.active && dual.direction === 'both' && dual.keys.length === 3 && Math.abs(dual.keys[0].dt + 1.2) < 1e-6 && Math.abs(dual.keys[0].distance - 2.56) < 1e-4 && Math.abs(dual.keys[1].distance - 1.6) < 1e-6 && Math.abs(dual.keys[2].dt - 1.5) < 1e-6 && Math.abs(dual.keys[2].distance - 3.1) < 1e-4,
    JSON.stringify(dual));
  const edge = { distance: 1.6, distancePreset: 'single', distanceKeys: dual.keys };
  ok('WP43-4 播放端 desiredDistanceAt 直接消费双轴（接触前/接触/接触后）',
    Math.abs(prof.desiredDistanceAt(edge, 2.0, { contactAt: 2.6 }) - (1.6 + 0.8 * 0.6)) < 1e-4 && Math.abs(prof.desiredDistanceAt(edge, 2.6, { contactAt: 2.6 }) - 1.6) < 1e-4 && Math.abs(prof.desiredDistanceAt(edge, 3.35, { contactAt: 2.6 }) - (1.6 + 1.0 * 0.75)) < 1e-4);
  const fixture = fs.readFileSync(R + 'docs/w11-evidence/fixtures/wp09e-w10-pair-anchored.voxel.json', 'utf8');
  const { player } = createHeadlessCutPlayer(fixture);
  const edgeId = (player._w10Combat || player.w10Combat).edges[0].id;
  const res = svc.setCombatEdgeDualAxisCurve(player, edgeId, { approachSpeed: 0.8, separateSpeed: 1.0, before: 1.2, after: 1.5 });
  const read = svc.readCombatPairCurve(player, edgeId);
  ok('WP43-4 配对服务双轴写入与读回：两轴同时 active 且键不被互相覆盖',
    res.ok && res.changed && res.keys.length === 3 && read.active && read.axes.approach.active && read.axes.separate.active && Math.abs(read.axes.approach.speed - 0.8) < 1e-3 && Math.abs(read.axes.separate.speed - 1.0) < 1e-3,
    JSON.stringify({ res: { ok: res.ok, keys: res.keys, axes: res.axes }, read: read.axes }));
  const cliSrc = fs.readFileSync(R + 'cli.mjs', 'utf8');
  const mutSrc = fs.readFileSync(R + 'lib/cli-combat-mutations.mjs', 'utf8');
  ok('WP43-4 CLI 暴露 --approach-speed/--separate-speed 并走双轴入口', cliSrc.includes("'--approach-speed'") && cliSrc.includes("'--separate-speed'") && mutSrc.includes('setCombatEdgeDualAxisCurve') && mutSrc.includes('dualRequested'));
}
console.log(`P-w43-base-fixes: ${passed}/${passed + failed} 失败=${failed}`);
process.exit(failed ? 1 : 0);
