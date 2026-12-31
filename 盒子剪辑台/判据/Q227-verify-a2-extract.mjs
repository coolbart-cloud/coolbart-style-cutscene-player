/**
 * Q227-verify-a2-extract.mjs — 第227轮 A2 验证：三个外提纯函数的单测
 *
 * 目的：A2 的验收是「拆分后产物逐字节一致」（由 Q227-a2-baseline.cjs 保证）。
 *   但**仅有一致性不够** —— 若函数本身语义错、而旧实现也错，基线比对会假绿。
 *   所以这里对三个外提函数做**独立语义断言**（按格式规范手算期望值，不看旧实现）。
 *
 * 覆盖：
 *   L1-L8   parseShotLine：4 种格式 + 非镜头行 + 景别·视角拆分 + 距离/角度/轨迹
 *   S1-S6   parseSubtitleLine：有引号/无引号/多段/时间分摊/非字幕行
 *   R1-R6   resolveDescRole：B 显式 / A 显式 / 双人 / 默认 / 判定顺序
 */
import { parseShotLine, parseSubtitleLine, resolveDescRole } from '../js/translation-agent.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

console.log('\n=== L · parseShotLine（4 种格式）===');
{
  const r = parseShotLine('镜头1 (0-2.6s)：远景·俯视 | 俯视 | 距离12 | 英雄挥手 → 降镜');
  ok(r && r.fmt === 4, 'L1 四段格式识别', `fmt=${r && r.fmt}`);
  ok(r && r.startT === 0 && r.endT === 2.6 && Math.abs(r.shotDur - 2.6) < 1e-9, 'L2 时间与时长', `${r && r.startT}-${r && r.endT}`);
  ok(r && r.shotType === '远景' && r.inlineView === '俯视', 'L3 「景别·视角」拆分', `shotType=${r && r.shotType} inlineView=${r && r.inlineView}`);
  ok(r && r.angleStr === '俯视' && r.distanceStr === '距离12', 'L4 角度/距离段', `angle=${r && r.angleStr} dist=${r && r.distanceStr}`);
  ok(r && r.desc === '英雄挥手' && r.trajectory === '降镜', 'L5 描述/轨迹段', `desc=${r && r.desc} traj=${r && r.trajectory}`);
}
{
  const r = parseShotLine('镜头2 (2.6-6.2s)：中景·平视 | 平视 | 守卫鞠躬 → 固定机位');
  ok(r && r.fmt === 3 && r.angleStr === '平视' && r.distanceStr === '' && r.desc === '守卫鞠躬' && r.trajectory === '固定机位',
    'L6 三段格式（无距离段）', `fmt=${r && r.fmt} dist=${JSON.stringify(r && r.distanceStr)}`);
}
{
  const r = parseShotLine('镜头3 (6-8s)：近景·仰视 | 英雄转身 → 环摇');
  ok(r && r.fmt === 2 && r.desc === '英雄转身' && r.trajectory === '环摇' && r.angleStr === '',
    'L7 二段格式（无角度段）', `fmt=${r && r.fmt} angle=${JSON.stringify(r && r.angleStr)}`);
}
{
  // ★ 第227轮实证：原 fmt=1「旧格式」`(\S+)[，,]\s*(.+)$` 被 fmt=2 **严格包含** ⇒ 永不可达。
  //   本例即旧注释里的「镜头1 (0-2s)：远景，描述内容」场景，实际由 fmt=2 承担。
  //   （证明见 parseShotLine 的 JSDoc；90 组合穷举 fmt=1 命中 0）
  const r = parseShotLine('镜头4 (8-10s)：远景，两人对视');
  ok(r && r.fmt === 2 && r.desc === '两人对视' && r.trajectory === '',
    'L8 旧注释场景「远景，描述」由 fmt=2 承担（原 fmt=1 已证死分支并删除）', `fmt=${r && r.fmt} desc=${r && r.desc}`);
}
ok(parseShotLine('这不是镜头行') === null, 'L9 非镜头行 → null');
ok(parseShotLine('[场景]') === null, 'L10 区块头 → null');
{
  const r = parseShotLine('镜头5 (0-1s)：中景·平视 | 中景·平视，两人点头');
  ok(r && r.shotType === '中景', 'L11 间隔号取首个（`中景·平视` → 中景）', r && r.shotType);
}

console.log('\n=== S · parseSubtitleLine（字幕）===');
{
  const r = parseSubtitleLine('字幕：英雄说"你好"，守卫说"欢迎"', [{ start: 0, end: 5 }, { start: 5, end: 10 }]);
  ok(Array.isArray(r) && r.length === 2, 'S1 多段字幕全部解析', `len=${r && r.length}`);
  ok(r[0].text === '你好' && r[0].speaker === '英雄', 'S2 有引号 + 说话人提取', JSON.stringify(r[0]));
  ok(Math.abs(r[0].time - 1.5) < 1e-9, 'S3 第 1 条时间 = 镜头1 的 30% 处', `time=${r[0].time}`);
  ok(Math.abs(r[1].time - 6.5) < 1e-9, 'S4 第 2 条时间 = 镜头2 的 30% 处', `time=${r[1].time}`);
}
{
  const r = parseSubtitleLine('字幕：守卫说欢迎来到这里', [{ start: 0, end: 4 }]);
  ok(r && r.length === 1 && r[0].speaker === '守卫' && r[0].text === '欢迎来到这里',
    'S5 无引号回退（XX说YYY）', JSON.stringify(r && r[0]));
}
ok(parseSubtitleLine('镜头1 (0-1s)：远景 | 挥手', []) === null, 'S6 非字幕行 → null');
{
  // 无镜头时段时回落 0~5s 的 30% = 1.5
  const r = parseSubtitleLine('字幕："你好"', []);
  ok(r && Math.abs(r[0].time - 1.5) < 1e-9, 'S7 无 shotTimes 时回落 0~5s×0.3', `time=${r && r[0] && r[0].time}`);
}

console.log('\n=== R · resolveDescRole（角色归属）===');
ok(resolveDescRole('守卫挥手', '挥手') === 'B', 'R1 守卫 + 动作 → B');
ok(resolveDescRole('英雄挥手', '挥手') === 'A', 'R2 英雄 + 动作 → A');
ok(resolveDescRole('两人互相点头', '点头') === 'both', 'R3 两人/互相 → both');
ok(resolveDescRole('某人站着不动', '站着') === 'A', 'R4 无标记 → 默认 A');
ok(resolveDescRole('B挥手，英雄也挥手', '挥手') === 'B', 'R5 ★ B 判定优先于 A（顺序语义）');
ok(resolveDescRole('村民挥手', '挥手') === 'B', 'R6 村民 + 挥（在 `[发做挥鞠点头说]` 类内）→ B');
// ★ 第227轮实证的**行为局限**（登记、不在 A2 修：A2 契约是逐字节一致）：
//   字符类 `[发做挥鞠点头说]` 不含「走」，只有「村民/守卫 + 动作词」精确后缀能命中
//   ⇒ `村民走过来 + 走来` 不含子串 `村民走来`，回落默认 A。
ok(resolveDescRole('村民走来', '走来') === 'B', 'R7 村民 + 走来（精确后缀）→ B');
ok(resolveDescRole('村民走过来', '走来') === 'A', 'R8 已知局限：村民走过来 → 回落 A（字符类不含「走」）');

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
