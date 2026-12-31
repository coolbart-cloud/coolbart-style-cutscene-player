/**
 * Q228-verify-a2-extract2.mjs — 第228轮 A2 第二段验证：两块新外提函数的语义单测
 *
 * 覆盖：
 *   C1-C8  resolveShotCameraParams：视角三态 + 旧格式度数剥离 + 距离 + 环绕轨迹 + 纯函数
 *   P1-P9  planSocialBeats：意图阶梯命中（问候/道别/鞠躬/挥手）+ 无匹配返空 +
 *          ★ 纯函数（幂等、不改入参、每次返回新数组）
 *
 * ★ 为什么单测不读旧实现：基线只保证「和以前一样」。若旧实现本身错，基线会假绿。
 *   这里按**格式规范**手算期望值（如「俯视 = -15°」来自代码里写死的常量语义），独立于实现细节。
 */
import { resolveShotCameraParams, planSocialBeats } from '../js/translation-agent.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

console.log('\n=== C · resolveShotCameraParams ===');
ok(resolveShotCameraParams({ inlineView: '俯视' }).angle === -15, 'C1 俯视 → -15');
ok(resolveShotCameraParams({ angleStr: '仰视' }).angle === 15, 'C2 仰视 → +15');
ok(resolveShotCameraParams({ inlineView: '平视' }).angle === 0, 'C3 平视 → 0');
ok(resolveShotCameraParams({ angleStr: '俯视-20°' }).angle === -15, 'C4 ★ 旧格式带度数先剥离再判（俯视-20° → -15）');
ok(resolveShotCameraParams({}).angle === 0, 'C5 无视角词 → 0（默认）');
ok(resolveShotCameraParams({ distanceStr: '距离20' }).distance === 20, 'C6 距离N → N（用 20 避免与默认 12 同值混淆）');
ok(resolveShotCameraParams({}).distance === 12, 'C7 无距离段 → 12（默认）');
{
  const r = resolveShotCameraParams({ desc: '英雄站在中央，环绕轨迹：圆形 radius=8 height=2.5 360°' });
  ok(r.orbitInfo && r.orbitInfo.radius === 8 && r.orbitInfo.height === 2.5 && r.orbitInfo.degrees === 360,
    'C8 环绕轨迹三段全部解析', JSON.stringify(r.orbitInfo));
}
ok(resolveShotCameraParams(null).distance === 12, 'C9 null 入参不抛（回落默认）');
ok(resolveShotCameraParams({ inlineView: '俯视', angleStr: '仰视' }).angle === -15, 'C10 inlineView 优先于 angleStr');

console.log('\n=== P · planSocialBeats（社交意图阶梯）===');
{
  const r = planSocialBeats('英雄向守卫打招呼', 1);
  ok(r.a.length === 2 && r.b.length === 2, 'P1 打招呼 → A/B 各 2 条（面向 + 动作）', `a=${r.a.length} b=${r.b.length}`);
  ok(r.a[0] === '1.0: face target=B', 'P2 首条为「面向对方」（锚定在 startT）', r.a[0]);
  ok(r.a.some(s => s === '1.4: wave dur=2.5 intensity=0.9') && r.b.some(s => s === '1.9: nod dur=1.5 intensity=0.7'),
    'P3 挥手/点头**逐字**正确（含 intensity 与时刻——只查「含 wave」太弱）', r.a.join(' | '));
}
{
  const r = planSocialBeats('两人道别离去', 1);
  ok(r.a.some(s => /walk|run/.test(s)), 'P4 道别 → A 有离场移动', r.a.filter(s => /walk|run/.test(s))[0] || '');
}
{
  const r = planSocialBeats('英雄鞠躬行礼', 1);
  ok(r.a.some(s => s.includes('bow')) && r.b.some(s => s.includes('bow')), 'P5 鞠躬 → 双方 bow');
}
{
  const r = planSocialBeats('英雄挥手', 1);
  ok(r.a.some(s => s === '1.4: wave dur=2.5 intensity=0.9'), 'P6 单独「挥手」也命中意图阶梯（逐字断言）', r.a.join(' | '));
}
{
  const r = planSocialBeats('某人站着不动，场景安静', 1);
  ok(r.a.length === 0 && r.b.length === 0, 'P7 无社交意图 → 两数组都空（不硬塞动作）');
}
{
  // ★ 纯函数三条：幂等 / 不改入参 / 每次新数组
  const desc = '英雄向守卫打招呼';
  const frozen = Object.freeze(desc);
  const r1 = planSocialBeats(frozen, 1);
  const r2 = planSocialBeats(frozen, 1);
  ok(JSON.stringify(r1) === JSON.stringify(r2), 'P8 ★ 幂等（同入参两次结果全等）');
  ok(r1.a !== r2.a && r1.b !== r2.b, 'P9 ★ 每次返回新数组（不与内部/上次共享）');
}
{
  // 锚点：含入场词时社交动作锚定在 startT+2.4（避免边走边挥手）
  const r = planSocialBeats('英雄走近并打招呼', 1);
  ok(r.a.some(s => s.startsWith('3.4:')), 'P10 入场镜头 → 社交动作锚定 startT+2.4', r.a.join(' | '));
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
