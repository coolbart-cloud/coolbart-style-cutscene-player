#!/usr/bin/env node
/**
 * P-w35-playback-foundation — WP35 播放态底座修复专项判据（纯 Node 离线）
 *
 * 严格区分宏侧改动与后台底座改动：本文件只验证后台/播放器/CLI 底座能力（宏数据参数断言归 P-w34）。
 *  A 组：粒子发射与寿命物理更新解耦（停发后不死悬、寿命耗尽自动 dispose 并从 Map 注销）；
 *  B 组：burst=1 单次迸发合同（当帧一波、不重复发射）与 seekAdvance 余烬预推进、clearDynamic 环境粒子保留；
 *  C 组：Timeline 真实 _executeAction 分支验证 seek 重放短寿命特效不复活旧火星、stop_particle 按稳定 id 命中；
 *  D 组：特效 id/burst 宏文本 → CutPlayer.effects → buildMacro 往返不丢（修 importMacroLanguage 随机重写 id）；
 *  E 组：CLI `fields` 自由机位帮助键名与 parser 真源一致（dist/elev/az，清除错误的 distance/elevation/facing）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const THREE = await import('three');
const { ParticleSystem } = await imp('js/particles.js');
const { Timeline } = await imp('js/cinematic.js');
const { macroToLanguage, parseMacroLanguage, macroToTimeline } = await imp('js/macro-system.js');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');

let pass = 0, fail = 0;
const fails = [];
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 300) : ''}`); }
}
const stepSec = (sys, totalSec, step = 0.05) => {
  for (let t = 0; t < totalSec - 1e-9; t += step) sys.update(step);
};

console.log('[A] 粒子发射结束后继续物理更新与寿命回收（不再冻结悬停）');
{
  const scene = new THREE.Scene();
  const sys = new ParticleSystem(scene);
  const em = sys.create('test_timed', 'spark', new THREE.Vector3(0, 17, 0), { count: 6, duration: 0.2 });
  sys.update(0.016);
  const emittedFirst = em.particles.length;
  stepSec(sys, 2.5); // 远超过 duration=0.2 与粒子寿命
  check(emittedFirst > 0 && em.dead === true && em.particles.length === 0, '非 burst 定时发射器到期后存活粒子继续衰减并最终死亡（不冻结）');
  check(sys.emitters.size === 0 && scene.children.length === 0, '寿命耗尽的发射器自动 dispose 并同步从 ParticleSystem Map 注销、场景节点清零',
    `emitters=${sys.emitters.size} sceneChildren=${scene.children.length}`);
}

console.log('[B] burst=1 单次迸发合同、seekAdvance 预推进与 clearDynamic 环境保留');
{
  const scene = new THREE.Scene();
  const sys = new ParticleSystem(scene);
  const em = sys.create('test_burst', 'spark', new THREE.Vector3(0, 17, 0), { count: 16, burst: true });
  sys.update(0.016);
  const nFirstFrame = em.particles.length;
  stepSec(sys, 0.3); // 距首波仅 0.3s，仍在寿命内，但绝不能再发第 2 波
  check(nFirstFrame === 16 && em.particles.length === 16, 'burst 首帧即当帧发一波 count=16 颗，0.3s 后仍只有 16 颗（无二次发射）',
    `first=${nFirstFrame} after0.3s=${em.particles.length}`);

  // seek 到已远超寿命的时刻（如旧火花已过去 5.6s）：重放预推进后应完全消散，不留死火星
  const emOld = sys.create('fx_old_spark', 'spark', new THREE.Vector3(0, 17, 0), { count: 16, burst: true });
  emOld.seekAdvance(5.6);
  check(emOld.dead === true && emOld.particles.length === 0, 'seekAdvance 跨过全部粒子寿命后发射器 dead 且粒子清零（seek 不复活旧火星）');

  // seek 到仍在寿命内的时刻（触发后 0.1s）：呈现真实推进中的余烬
  const emFresh = sys.create('fx_live_spark', 'spark', new THREE.Vector3(0, 17, 0), { count: 12, burst: true });
  emFresh.seekAdvance(0.1);
  const ageAdvanced = emFresh.particles.length > 0 && emFresh.particles.every((p) => p.age > 0.05);
  check(ageAdvanced && emFresh.particles.length === 12, 'seekAdvance 处于寿命内的余烬按已流逝秒数推进年龄而非以 t=0 满状态重燃');

  // clearDynamic 只清动态特效，保留环境粒子
  sys.create('sceneFireflies', 'firefly', new THREE.Vector3(0, 18, 0), { count: 4 });
  sys.clearDynamic();
  const remainIds = [...sys.emitters.keys()];
  check(remainIds.length === 1 && remainIds[0] === 'sceneFireflies', 'clearDynamic 清掉所有动态/宏火花发射器但保留场景环境粒子（萤火虫）', remainIds.join(','));
  sys.clear();
  check(sys.emitters.size === 0, 'clear() 原有全量清理能力保持不变');
}

console.log('[C] Timeline._executeAction 真实分支：seek 重放余烬 / stop_particle 稳定 id');
{
  const scene = new THREE.Scene();
  const ps = new ParticleSystem(scene);
  const tl = Object.create(Timeline.prototype);
  tl.ctx = { particleSystem: ps };
  const spawnAction = { type: 'spawn_particle', id: 'fx_k1', particleType: 'spark', position: [0, 17.05, 0], options: { count: 16, burst: true } };

  // 模拟 seek 重放到 targetTime=15.6，而火花事件在 4.4s（已过去 11.2s）
  tl._seekTargetTime = 15.6;
  tl._execTime = 4.4;
  tl._executeAction(spawnAction, true);
  tl._execTime = null;
  tl._seekTargetTime = null;
  check(!ps.get('fx_k1'), 'Timeline seek 到 15.6s 重放 4.4s 的短寿命火花后发射器已被清除（画面右侧不重现历史火星）');

  // 模拟 seek 到 4.45s（火花刚发生 0.05s，在寿命内）：余烬在画面内
  tl._seekTargetTime = 4.45;
  tl._execTime = 4.4;
  tl._executeAction(spawnAction, true);
  tl._execTime = null;
  tl._seekTargetTime = null;
  const liveEm = ps.get('fx_k1');
  check(!!liveEm && liveEm.particles.length === 16, 'Timeline seek 到 4.45s（火花寿命内）正确呈现接触点余烬');

  // stop_particle 按作者写的稳定 id 精确停止
  tl._executeAction({ type: 'stop_particle', id: 'fx_k1', particleType: null }, false);
  check(!ps.get('fx_k1'), 'stop_particle id=fx_k1 精确移除对应发射器（作者显式 id 在 Timeline 层闭环）');
}

console.log('[D] 特效 id/burst 跨 importMacroLanguage 与 buildMacro 往返保留');
{
  const miniMacro = {
    scene: { type: 'mountain' },
    characters: [{ id: 'A', skin: 'hero', position: [0, 0, 0], actions: [{ type: 'thrust_step', time: 1, duration: 1.5 }] }],
    camera: [{ type: 'cut', shot: 'medium', time: 0 }],
    subtitles: [],
    effects: [
      { time: 1.2, type: 'spark', position: [0, 17.05, 0], count: 16, burst: true, id: 'fx_mine' },
      { time: 3.0, type: 'spark', position: [1, 17.05, 0], count: 10, duration: 0.5, id: 'fx_timed' },
    ],
  };
  const lang = macroToLanguage(miniMacro);
  const reParsed = parseMacroLanguage(lang);
  check(reParsed.effects[0]?.id === 'fx_mine' && reParsed.effects[0]?.burst === true && reParsed.effects[1]?.id === 'fx_timed',
    '宏文本 id=/burst=1 经 macroToLanguage 与 parseMacroLanguage 往返不丢');

  const { player } = createHeadlessCutPlayer();
  player.importMacroLanguage(lang);
  const importedIds = player.effects.map((e) => e.id);
  const rebuilt = player.buildMacro();
  check(importedIds.length === 2 && importedIds[0] === 'fx_mine' && importedIds[1] === 'fx_timed',
    'CutPlayer.importMacroLanguage 保留作者显式特效 id（不再被 fx+Date.now() 随机覆盖导致 stop 失效）', importedIds.join(','));
  check(rebuilt.effects[0]?.id === 'fx_mine' && rebuilt.effects[0]?.burst === true && rebuilt.effects[1]?.id === 'fx_timed',
    'CutPlayer.buildMacro 回写特效 id 与 burst，导出宏文本再次导入幂等', JSON.stringify(rebuilt.effects[0]));

  const evs = macroToTimeline(rebuilt).filter((e) => e.action?.type === 'spawn_particle');
  check(evs.length === 2 && evs[0].action.id === 'fx_mine' && evs[0].action.options.burst === true,
    '重导后 macroToTimeline 的 spawn_particle 仍使用作者稳定 id 与 burst 选项');
}

console.log('[E] CLI fields 自由机位帮助键名与 parser 真源一致');
{
  const src = fs.readFileSync(path.join(ROOT, 'lib/cli-core.mjs'), 'utf8');
  const idx = src.indexOf('## 自由机位');
  const seg = idx >= 0 ? src.slice(idx, idx + 1200) : '';
  check(idx >= 0 && /dist=/.test(seg) && /elev=/.test(seg) && /az=/.test(seg) && !/distance=5 elevation=0\.3 facing=0/.test(seg),
    'lib/cli-core.mjs 自由机位帮助使用真实 parser 键 dist=/elev=/az=，不再误导写 distance/elevation/facing');
}

console.log(`\nP-w35-playback-foundation: ${pass}/${fail}`);
if (fail) { console.log('FAILS:', fails.join(' | ')); process.exit(1); }

