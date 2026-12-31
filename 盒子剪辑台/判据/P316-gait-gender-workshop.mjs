#!/usr/bin/env node
/**
 * P316-gait-gender-workshop.mjs — 2026-12-29
 * 宏性别→男女步态 + 工坊走路动作接入 + 单人动作预览同源 离线判据。
 *
 * 守什么：
 *   G1 本地故事链（applyLocalWardrobe）：女角色写 body=female，男角色不写 body；
 *   G2 分镜头 cast-looks 头链：同样能写 body=female；
 *   G3 API characters.looks 链：同样能写 body=female；
 *   G4 人工显式 body=male/female 优先保留，body=auto 可升级；重复运行幂等；
 *   G5 js/actions/walking.js 与 walking-female.js 已替换为动作移植工坊生成的数据动作
 *      （isDataAction/loop/duration/来源注释/姿态随进度变化）；
 *   G6 data-action path-aware：循环数据走路在真实 action-runtime 下沿朝向前进（不被
 *      root 归零锁死在起点）；女性 walking_female 同样。
 *
 * 用法：node 判据/P316-gait-gender-workshop.mjs
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const THREE_URL = U('vendor/three.module.js');
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
});
const noop = () => {};
globalThis.document = {
  createElement() {
    const ctx = {
      fillStyle: '', font: '', textAlign: '', globalAlpha: 1,
      beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
      closePath: noop, fill: noop, stroke: noop, fillText: noop,
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
      translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }),
    };
    return { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' };
  },
};

const { applyLocalWardrobe, annotateLocalLooks } = await import(U('js/converters/local/_cast-wardrobe.mjs'));
const { applyApiWardrobe } = await import(U('js/converters/_wardrobe-apply.mjs'));
const { getAction } = await import(U('js/actions/action-registry.js'));
const { VoxelCharacter } = await import(U('js/characters.js'));
const { enterAction, tickAction } = await import(U('js/actions/action-runtime.js'));

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
const macro = (a = 'skin=hero pos=-4,15,0', b = 'skin=guard pos=4,15,0') => [
  '[场景]', 'type=castle', '',
  '[人物A]', a, '1.0: wave dur=1', '',
  '[人物B]', b, '2.0: nod dur=1', '',
].join('\n');
const identityLines = (text) => text.split('\n').filter((l) => /(^|\s)skin=/.test(l) && !/^\s*\d/.test(l));
const bodyTokens = (line) => (line.match(/\bbody=([a-z]+)/g) || []);
const story = '年轻的女医生林医生走进房间，她对老兵点头。老兵握紧枪。';

console.log('\n[G1] 本地故事衣橱 → 宏 body');
{
  const r = applyLocalWardrobe(macro(), { storyText: story });
  const lines = identityLines(r.output);
  ok(/doctor_f_young_\d+/.test(lines[0] || ''), 'A 落女青年医生皮肤', lines[0]);
  ok(bodyTokens(lines[0] || '').includes('body=female') && bodyTokens(lines[0] || '').length === 1, 'A 写明 body=female 且仅一次', lines[0]);
  ok(bodyTokens(lines[1] || '').length === 0, 'B 男性/守卫不写 body（保持 auto 男步态，不切 UAL 黄体）', lines[1]);
  ok(lines.every((l) => /garment=mc/.test(l) && /outfit=0/.test(l)), '服装 token 仍成对写入');
}

console.log('\n[G2] 分镜头 cast-looks 头 → 宏 body');
{
  const sb = annotateLocalLooks('镜头1 (0-2s)：中景 | 距离3 | 女医生入场。', story);
  ok(/^# cast-looks: A gender=f/m.test(sb), '分镜头头记录 A gender=f', sb.split('\n')[0]);
  const r = applyLocalWardrobe(macro(), { storyboardText: sb });
  const lines = identityLines(r.output);
  ok(bodyTokens(lines[0] || '').includes('body=female'), 'A 经 cast-looks 头写 body=female', lines[0]);
  ok(bodyTokens(lines[1] || '').length === 0, 'B 无女性标签不写 body', lines[1]);
}

console.log('\n[G3] API characters.looks → 宏 body');
{
  const r = applyApiWardrobe(macro(), {
    characters: [
      { name: '林医生', looks: { gender: 'f', age: 'young', role: 'doctor' } },
      { name: '老兵', looks: { gender: 'm', age: 'elder', role: 'knight' } },
    ],
  });
  const lines = identityLines(r.output);
  ok(/doctor_f_young_\d+/.test(lines[0] || ''), 'A 落女医生皮肤', lines[0]);
  ok(bodyTokens(lines[0] || '').includes('body=female'), 'A 写 body=female', lines[0]);
  ok(bodyTokens(lines[1] || '').length === 0, 'B 男性不写 body', lines[1]);
}

console.log('\n[G4] 人工 body 优先与幂等');
{
  const keepMale = applyLocalWardrobe(macro('skin=hero body=male pos=-4,15,0', 'skin=guard body=female pos=4,15,0'), { storyText: story });
  const keepLines = identityLines(keepMale.output);
  ok(/body=male/.test(keepLines[0]) && !/body=female/.test(keepLines[0]), 'A 已有 body=male 不被女性故事覆盖', keepLines[0]);
  ok(/body=female/.test(keepLines[1]), 'B 显式 body=female 保留', keepLines[1]);
  const autoUp = applyLocalWardrobe(macro('skin=hero body=auto pos=-4,15,0'), { storyText: story });
  const upLine = identityLines(autoUp.output)[0] || '';
  ok(/body=female/.test(upLine) && !/body=auto/.test(upLine) && bodyTokens(upLine).length === 1, 'body=auto 可升级为 female 且不重复', upLine);
  const again = applyLocalWardrobe(autoUp.output, { storyText: story });
  ok(identityLines(again.output)[0] === upLine, '重复运行输出幂等', identityLines(again.output)[0]);
  ok(bodyTokens(upLine).length === 1, 'token 不重复叠加');
}

console.log('\n[G5] 工坊数据走路动作已接入');
{
  const w = getAction('walking');
  const wf = getAction('walking_female');
  ok(!!w && w.isDataAction === true && w.loop === true && w.isOneShot === false && w.category === 'locomotion', 'walking 为工坊 loop 数据动作', JSON.stringify({ isData: w?.isDataAction, loop: w?.loop, one: w?.isOneShot, cat: w?.category }));
  ok(!!wf && wf.isDataAction === true && wf.loop === true && wf.isOneShot === false && wf.category === 'locomotion', 'walking_female 为工坊 loop 数据动作', JSON.stringify({ isData: wf?.isDataAction, loop: wf?.loop, one: wf?.isOneShot, cat: wf?.category }));
  ok(Math.abs((w?.duration || 0) - 1.625) < 0.01, 'walking 时长=1.625s（男走 49 帧）', String(w?.duration));
  ok(Math.abs((wf?.duration || 0) - 1.333333) < 0.01, 'walking_female 时长=1.333s（女走 40 帧）', String(wf?.duration));
  const wSrc = readFileSync(path.join(ROOT, 'js/actions/walking.js'), 'utf8');
  const wfSrc = readFileSync(path.join(ROOT, 'js/actions/walking-female.js'), 'utf8');
  ok(/动作库\/(变体-步态\/男走|movement\/walk)\/导出\/Walk\.json/.test(wSrc) && /data-action\.js/.test(wSrc), 'walking.js 头注明来源为工坊男走 Walk.json（与 movement/walk 同源）数据动作');
  ok(/变体-步态\/女走\/导出\/Walk_Female\.json/.test(wfSrc) && /ctxField:\s*'act'/.test(wfSrc), 'walking-female.js 头注明来源为工坊女走 Walk_Female.json');
  ok(typeof w?.getPoseSnapshot === 'function' && typeof wf?.getPoseSnapshot === 'function', '两个数据走路都导出 getPoseSnapshot（三格/预览同源）');
  const wp0 = w.getPoseSnapshot(0), wpMid = w.getPoseSnapshot(0.5);
  const wf0 = wf.getPoseSnapshot(0), wfMid = wf.getPoseSnapshot(0.5);
  const diff = (a, b, k) => Math.abs(((a?.[k]?.x ?? a?.[k] ?? 0)) - ((b?.[k]?.x ?? b?.[k] ?? 0)));
  ok(diff(wp0, wpMid, 'leftLeg') > 0.05 || diff(wp0, wpMid, 'rightLeg') > 0.05, '男走中段腿摆与首帧不同', String(diff(wp0, wpMid, 'leftLeg')));
  ok(diff(wf0, wfMid, 'leftLeg') > 0.05 || diff(wf0, wfMid, 'rightLeg') > 0.05, '女走中段腿摆与首帧不同', String(diff(wf0, wfMid, 'leftLeg')));
}

console.log('\n[G6] 循环数据走路在 action-runtime 下沿路径前进（path-aware）');
{
  // 用真实 THREE.Scene：动态 import vendor three
  const THREE = await import(THREE_URL);
  const run = (id) => {
    const ch = new VoxelCharacter(new THREE.Scene(), 'hero');
    const p0 = ch.group.position.clone();
    enterAction(ch, id, { heading: 0 });
    for (let i = 0; i < 60; i++) tickAction(ch, 1 / 60);
    const dx = ch.group.position.x - p0.x;
    const dz = ch.group.position.z - p0.z;
    return { dist: Math.hypot(dx, dz), dx, dz, base: ch._sm.base };
  };
  const m = run('walking');
  const f = run('walking_female');
  ok(m.dist > 0.5, '男走 1s 前进 >0.5m（不被 root 归零锁死）', JSON.stringify(m));
  ok(f.dist > 0.5, '女走 1s 前进 >0.5m（walking_female 同源）', JSON.stringify(f));
  ok(Math.abs(m.dist - 1.6) < 0.5 && Math.abs(f.dist - 1.6) < 0.5, '循环数据走路位移由运行时按 1.6m/s 驱动', JSON.stringify({ m: m.dist, f: f.dist }));
}

console.log('\n────────────────────────');
console.log(`通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
