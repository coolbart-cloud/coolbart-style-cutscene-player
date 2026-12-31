#!/usr/bin/env node
/**
 * P-w37-fixes — WP37 小修与反思验证专项（纯 Node 离线）
 *
 *  A 组：CameraController.stop()/reset() 不再直接覆写 camera.rotation.z，朝 ±X 的过肩/手持机位
 *        收机位后不会因 Euler XYZ 分解（z≈±180°）被滚翻；roll 状态仍正常清零。
 *  B 组：[特效] 参数 size/speed/spread/life/gravity 贯通 parser → serializer → timeline options →
 *        CutPlayer 导入/导出往返；首片 7 簇火花已改为细碎多量参数且与文本宏同源。
 *  C 组：ParticleSystem.create 真正消费这些覆盖参数（发射数量、粒子尺寸、寿命）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const THREE = await import('three');
const { CameraController } = await imp('js/cinematic.js');
const { ParticleSystem } = await imp('js/particles.js');
const { macroToLanguage, parseMacroLanguage, macroToTimeline } = await imp('js/macro-system.js');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { cliffDuel25 } = await imp('js/presets/scenes/cliff-duel-25.mjs');

let pass = 0, fail = 0;
const fails = [];
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 300) : ''}`); }
}
const quatAngleDeg = (a, b) => a.angleTo(b) * 180 / Math.PI;

console.log('[A] 相机 stop()/reset() 不再写 Euler z 把 ±X 机位滚翻');
{
  // 扫一圈相机朝向：以目标点为原点、相机在半径 3 的圆周上看向中心，覆盖 ±X 的 Euler 奇点
  let worstStopDeg = 0, worstResetDeg = 0, worstBugDeg = 0;
  let bugSensitive = 0;
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = deg * Math.PI / 180;
    const pos = [Math.cos(rad) * 3, 17.9, Math.sin(rad) * 3];
    const look = [0, 16.8, 0];
    for (const mode of ['stop', 'reset']) {
      const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
      const ctrl = new CameraController(cam);
      ctrl.hardCut(pos, look, 55);
      cam.updateMatrixWorld(true);
      const beforeQ = cam.quaternion.clone();
      // 记录旧写法在这套朝向下会不会把相机朝向滚翻（仅作对照统计，不参与产品行为）
      const probe = cam.clone();
      probe.rotation.z = 0;
      probe.updateMatrixWorld(true);
      const bugDeg = quatAngleDeg(probe.quaternion, beforeQ);
      worstBugDeg = Math.max(worstBugDeg, bugDeg);
      if (bugDeg > 20) bugSensitive++;
      ctrl.roll = 0.35;
      ctrl._rollTarget = 0.35;
      if (mode === 'stop') ctrl.stop(); else ctrl.reset();
      cam.updateMatrixWorld(true);
      const afterDeg = quatAngleDeg(cam.quaternion, beforeQ);
      if (mode === 'stop') worstStopDeg = Math.max(worstStopDeg, afterDeg);
      else worstResetDeg = Math.max(worstResetDeg, afterDeg);
      if (Math.abs(ctrl.roll) > 1e-12 || Math.abs(ctrl._rollTarget) > 1e-12) worstStopDeg = 999;
    }
  }
  check(bugSensitive > 0 && worstBugDeg > 100, '对照实验：圆周扫描中存在会被直接写 rotation.z=0 滚翻 >100° 的朝向（证明该 bug 真实可复现）', `sensitive=${bugSensitive} worstBugDeg=${worstBugDeg.toFixed(1)}`);
  check(worstStopDeg < 1e-3 && worstResetDeg < 1e-3,
    'stop()/reset() 后 72 个朝向相机四元数零变化（不再滚翻/倒置），且 roll 状态清零',
    `afterStopDeg=${worstStopDeg.toExponential(2)} afterResetDeg=${worstResetDeg.toExponential(2)}`);
}

console.log('[B] [特效] 参数宏语法与播放态往返');
{
  const text = [
    '[场景]',
    'type=mountain',
    '[角色]',
    'A: hero pos=0,0,0',
    '  thrust_step time=1 dur=1',
    '[镜头]',
    '0: cut shot=medium subject=A',
    '[特效]',
    '1.2: spark pos=0,17.05,0 id=fx_custom count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1',
  ].join('\n');
  const parsed = parseMacroLanguage(text);
  const e0 = parsed.effects?.[0] || {};
  check(e0.id === 'fx_custom' && e0.count === 36 && e0.size === 0.06 && e0.speed === 6 && e0.spread === 2.2 && e0.life === 0.45 && e0.gravity === -4 && e0.burst === true,
    'parser 解析 size/speed/spread/life/gravity（负重力）与既有 id/count/burst', JSON.stringify(e0));
  const lang = macroToLanguage(parsed);
  const parsed2 = parseMacroLanguage(lang);
  const e1 = parsed2.effects?.[0] || {};
  check(e1.size === 0.06 && e1.speed === 6 && e1.spread === 2.2 && e1.life === 0.45 && e1.gravity === -4 && e1.count === 36,
    'serializer → parser 二次往返参数不丢', lang.split('\n').filter((l) => l.includes('spark')).join(' | '));

  const evs = macroToTimeline(parsed).filter((e) => e.action?.type === 'spawn_particle');
  const opts = evs[0]?.action?.options || {};
  check(evs.length === 1 && opts.count === 36 && opts.size === 0.06 && opts.speed === 6 && opts.spread === 2.2 && opts.lifetime === 0.45 && opts.gravity === -4 && opts.burst === true,
    'macroToTimeline 把 macro 字段映射到 ParticleSystem 真源键（life→lifetime）', JSON.stringify(opts));

  const { player } = createHeadlessCutPlayer();
  player.importMacroLanguage(lang);
  const impEff = player.effects?.[0] || {};
  const rebuilt = player.buildMacro();
  const rob = rebuilt.effects?.[0] || {};
  check(impEff.size === 0.06 && impEff.life === 0.45 && rob.size === 0.06 && rob.speed === 6 && rob.spread === 2.2 && rob.life === 0.45 && rob.gravity === -4,
    'CutPlayer.importMacroLanguage 与 buildMacro 往返保留全部粒子参数', JSON.stringify(rob));
  const evs2 = macroToTimeline(rebuilt).filter((e) => e.action?.type === 'spawn_particle');
  const opts2 = evs2[0]?.action?.options || {};
  check(opts2.size === 0.06 && opts2.lifetime === 0.45 && opts2.gravity === -4,
    '重导后的 spawn_particle 事件仍携带完整参数');

  const allSparks = (cliffDuel25.effects || []);
  check(allSparks.length === 6 && allSparks.every((e) => e.count === 36 && e.size === 0.06 && e.speed === 6 && e.spread === 2.2 && e.life === 0.45 && e.gravity === -4 && e.burst === true),
    '首片《断崖试剑》6 簇火花（WP41 首片 6 次近战接触）全部切到 count=36 / size=0.06 等细碎多量参数');
  check(cliffDuel25.macro === macroToLanguage(cliffDuel25),
    '首片内嵌宏文本与结构化字段同源（macroToLanguage 往返严格一致）');
}

console.log('[C] ParticleSystem.create 真正消费 size/speed/spread/lifetime/gravity 覆盖参数');
{
  const scene = new THREE.Scene();
  const sys = new ParticleSystem(scene);
  const em = sys.create('fx_override', 'spark', new THREE.Vector3(0, 17.05, 0), {
    count: 36, size: 0.06, speed: 6, spread: 2.2, lifetime: 0.45, gravity: -4, burst: true,
  });
  sys.update(0.016);
  check(em.particles.length === 36, 'burst 首帧按 count=36 发射 36 颗（而非默认 30）', `n=${em.particles.length}`);
  check(em.config.size === 0.06 && em.config.lifetime === 0.45 && em.config.gravity === -4 && em.config.speed === 6 && em.config.spread === 2.2,
    '发射器 config 已合并覆盖参数（不是只吃默认 spark 档案）', JSON.stringify({ size: em.config.size, lifetime: em.config.lifetime, gravity: em.config.gravity }));
  const p0 = em.particles[0];
  const geomWidth = p0?.mesh?.geometry?.parameters?.width ?? null;
  check(Math.abs(geomWidth - 0.06) < 1e-6 && p0.lifetime === 0.45,
    '粒子网格实际尺寸与寿命采用 size=0.06 / lifetime=0.45', `geomWidth=${geomWidth} lifetime=${p0?.lifetime}`);
  for (let t = 0; t < 1.2; t += 0.05) sys.update(0.05);
  check(em.dead === true && em.particles.length === 0 && sys.emitters.size === 0,
    '0.45s 寿命结束后 1.2s 内全部回收（不滞留成黄墙）');
}

console.log(`\nP-w37-fixes: ${pass}/${fail}`);
if (fail) { console.log('FAILS:', fails.join(' | ')); process.exit(1); }