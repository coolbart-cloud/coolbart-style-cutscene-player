/**
 * Q235-verify-shot-tolerance.mjs — 第235轮 · 分镜解析容差（内核口径）
 *
 * 判据来源（**用内核反推，不是比两个解析器**）：
 *   引擎第 1 步真正消费的只有 `shotType → cut shot=` / `trajectory → move` / `start,end → 时长`，
 *   `description` **从未被读取**。所以正确性 = 这 4 项投影对不对，而不是 desc 长什么样。
 *
 * 断言：
 *   K1 四种旧写法（~ / — / 全角括号 / s 前空格）必须解析成功（此前 null ⇒ 写得出来却播不出来）
 *   K2 标准格式与 fmt4/旧格式的投影不得改变
 *   K3 缺省：`描述` 缺失时 desc 为空而不抛
 */
import { parseShotLine, resolveShotKeyByChinese, SHOT_MACRO_SHOT } from '../js/translation-agent.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (c, n, e = '') => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (e ? '  [' + e + ']' : '')); } };

const proj = (line) => {
  const r = parseShotLine(line);
  if (!r) return null;
  const k = resolveShotKeyByChinese(r.shotType);
  return {
    start: r.startT, end: r.endT,
    shot: (k && SHOT_MACRO_SHOT[k]) || 'medium',
    traj: /推|拉|环绕|摇|升降|跟/.test(r.trajectory || '') ? r.trajectory : '',
  };
};

console.log('\nK1 四种旧写法必须解析（修复「写得出来播不出来」）');
for (const [name, line] of [
  ['波浪号 ~', '镜头1 (0~5s)：远景·俯视 | 挥手 → 拉镜'],
  ['长破折号 —', '镜头1 (0—5s)：远景·俯视 | 挥手 → 拉镜'],
  ['全角括号（）', '镜头1（0-5s）：远景·俯视 | 挥手'],
  ['s 前空格', '镜头1 (0-5 s)：远景·俯视 | 挥手'],
]) {
  const p = proj(line);
  ok(p !== null, `K1 ${name} 解析成功`, 'null');
  if (p) ok(p.shot === 'wide' && p.start === 0 && p.end === 5, `K1 ${name} 投影正确`, JSON.stringify(p));
}

console.log('\nK2 既有格式的投影不得改变');
{
  const a = proj('镜头1 (0.0-3.0s)：远景·俯视 | 攻击（A攻击、B受击） → 固定机位');
  ok(a && a.shot === 'wide' && a.start === 0 && a.end === 3 && a.traj === '', 'K2 标准格式投影不变', JSON.stringify(a));
  const b = proj('镜头1 (0-5s)：远景 | 俯视 | 距离18 | 两人对视 → 环绕');
  ok(b && b.shot === 'wide' && b.traj === '环绕' && b.end === 5, 'K2 fmt4 四段投影不变（desc 分歧不进内核）', JSON.stringify(b));
  const c = proj('镜头1 (0-5s)：中景平视，英雄走来');
  ok(c && c.shot === 'medium', 'K2 旧格式逗号分隔投影不变', JSON.stringify(c));
}

console.log('\nK3 边界');
{
  ok(proj('这不是分镜') === null, 'K3 非镜头行仍返回 null（不误吞）');
  // 事实：描述段要求至少 1 个字符（正则 .+?），故「只有分隔符、无描述」返回 null，由调用方跳过。
  // 这是既有行为，本守卫只做「钉住」，不擅自改成宽松（改动会改变哪些行被识别）。
  const r = parseShotLine('镜头2 (1.5-4.5s)：特写·平视 |');
  ok(r === null, 'K3 无描述行按既有约定返回 null（不误报为镜头）', JSON.stringify(r));
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
