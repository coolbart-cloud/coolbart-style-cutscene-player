#!/usr/bin/env node
/**
 * P-cli-patch.mjs — `doc patch` 批量写入的判据。纯函数层，零 I/O。
 *
 * ★ 断言数不写进注释。原写「≥20 断言」，随后又硬写「实际早已 41 条」——两句自相矛盾，
 *   而且 41 也早就不成立。数字写进注释必然与实现漂移，一律以末尾「合计」汇总为准。
 *
 * 守什么：11-工作项-批量层.md §10 的验收标准里**纯函数可判**的部分。
 *   · 一次提交多处修改，全部生效
 *   · 任一处失败时，返回的 text 是原文（未修改）
 *   · 同一 patch 连续应用两次，结果字节相同（幂等）
 *   · 同一地址重复出现时返回 DUPLICATE_ADDR
 *   · 相对变更按字面值写入，不做算术
 *   · 一行的多个修改合并为一次行替换，其他行逐字节不变
 *   · 阶段三使用真解析器
 *
 * ★ 本文件**测不到**两件事，因为它们不在纯函数里：
 *     ① 文件只写一次（W2-1 后半句）—— 本文件不碰文件系统，writeFileSync 在 cli.mjs。
 *     ② `--dry-run` 不修改文件（W2-7）—— applyPatch 没有 dryRun 参数，是 CLI 分支拦的。
 *   这两条由 `判据/P-cli-write-io.mjs` 的 E 组与 F 组用真文件系统守。
 *   原注释把这两条列进「守什么」，属声明范围大于实际能力，第17轮更正。
 *
 * 不依赖文件系统。全部操作在内存字符串上进行。
 */

import { applyPatch, applyPatchSync, PATCH_ERR } from '../lib/cli-patch.mjs?v=202612292140';

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

// ── 夹具 ──────────────────────────────────────────────────
const FIXTURE = [
  '// 头部注释：必须保留',
  '[场景]',
  'type=plains',
  'fog=0.3',
  '',
  '[镜头]',
  '0: cut shot=wide subject=center az=45 dist=8',
  '4: cut shot=ots subject=A over=B',
  '',
  '[人物A]',
  'skin=hero pos=-8,15,0',
  '1: walk path=-8,15,0;-1,15,0 speed=1.5',
].join('\n');

const CRLF_FIXTURE = FIXTURE.replace(/\n/g, '\r\n');

// ════════════════════════════════════════════════════════════
console.log('\n── A 多项修改一次提交 ──────────────────────────────');
{
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.distance', value: '3' },
    { addr: 'cam#0.shotType', value: 'closeup' },
    { addr: 'scene.fog', value: '0.5' },
  ]);
  ok(r.ok === true, 'A1 4 项修改一次提交全部成功');
  ok(r.report.length === 4, 'A2 报告 4 条', `实际 ${r.report.length}`);
  ok(r.text.includes('az=60'), 'A3 azimuth 已改');
  ok(r.text.includes('dist=3'), 'A4 distance 已改');
  ok(r.text.includes('shot=closeup'), 'A5 shotType 已改');
  ok(r.text.includes('fog=0.5'), 'A6 场景 fog 已改');
  ok(r.text.includes('// 头部注释：必须保留'), 'A7 注释保留');
  ok(r.text.includes('4: cut shot=ots subject=A over=B'), 'A8 其他行不变');
}

console.log('\n── B 任一处失败全文不变 ────────────────────────────');
{
  const before = FIXTURE;
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#99.shotType', value: 'closeup' },
  ]);
  ok(r.ok === false, 'B1 第 2 项失败时整体失败');
  ok(r.text === before, 'B2 失败时全文不变');
  ok(r.errors.length === 1 && r.errors[0].index === 1, 'B3 错误指向第 2 项', JSON.stringify(r.errors));
  ok(r.errors[0].code === PATCH_ERR.NO_NODE, 'B4 错误码是 NO_NODE', r.errors[0].code);
}

console.log('\n── C 幂等性 ────────────────────────────────────────');
{
  const edits = [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'scene.fog', value: '0.5' },
  ];
  const r1 = applyPatchSync(FIXTURE, edits);
  const r2 = applyPatchSync(r1.text, edits);
  ok(r2.ok === true, 'C1 同一 patch 应用两次成功');
  ok(r2.text === r1.text, 'C2 两次结果字节相同');
}

console.log('\n── D 重复地址拦截 ──────────────────────────────────');
{
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.azimuth', value: '70' },
  ]);
  ok(r.ok === false, 'D1 重复地址被拦截');
  ok(r.errors[0].code === PATCH_ERR.DUPLICATE_ADDR, 'D2 错误码是 DUPLICATE_ADDR', r.errors[0].code);
}

console.log('\n── E 相对变更不做算术 ──────────────────────────────');
{
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '+1' },
  ]);
  // 字面值写入，不做算术。+1 不是合法数字，但宏语言是裸 kv，写入原样
  ok(r.ok === true, 'E1 相对变更按字面值写入');
  ok(r.text.includes('az=+1'), 'E2 值是 +1 原文', r.text.match(/az=\S+/)?.[0] || '未找到');
}

console.log('\n── F 同行合并为一次行替换 ──────────────────────────');
{
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.distance', value: '3' },
    { addr: 'scene.fog', value: '0.5' },
  ]);
  ok(r.ok === true, 'F1 同行多项修改成功');
  ok(r.report.length === 3, 'F2 报告 3 条', `实际 ${r.report.length}`);
  ok(r.text.includes('az=60 dist=3'), 'F3 同行两项合并改（参数保持原序）');
  ok(r.text.includes('type=plains'), 'F4 场景其他行不变');
  ok(r.text.includes('skin=hero pos=-8,15,0'), 'F5 角色行不变');
}

console.log('\n── G unset 操作 ────────────────────────────────────');
{
  const r = applyPatchSync(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'A#0', unset: 'speed' },
  ]);
  ok(r.ok === true, 'G1 set + unset 混合提交成功');
  ok(r.text.includes('az=60'), 'G2 set 生效');
  ok(!r.text.includes('speed=1.5'), 'G3 unset 生效');
  ok(r.text.includes('1: walk path=-8,15,0;-1,15,0'), 'G4 行的其他内容保留');
}

console.log('\n── H 坏输入不崩溃 ──────────────────────────────────');
{
  const r1 = applyPatchSync(FIXTURE, []);
  ok(r1.ok === false && r1.errors[0].code === PATCH_ERR.BAD_INPUT, 'H1 空 edits 被拒');

  const r2 = applyPatchSync(FIXTURE, [{ value: '60' }]);
  ok(r2.ok === false && r2.errors[0].code === PATCH_ERR.BAD_INPUT, 'H2 缺 addr 被拒');

  const r3 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.azimuth' }]);
  ok(r3.ok === false && r3.errors[0].code === PATCH_ERR.BAD_INPUT, 'H3 缺 value 和 unset 被拒');

  const r4 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.azimuth', value: '60', unset: 'x' }]);
  ok(r4.ok === false && r4.errors[0].code === PATCH_ERR.BAD_INPUT, 'H4 value 和 unset 同时出现被拒');
}

console.log('\n── I CRLF 保真 ─────────────────────────────────────');
{
  const r = applyPatchSync(CRLF_FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
  ]);
  ok(r.ok === true, 'I1 CRLF 文件修改成功');
  ok(r.text.includes('\r\n'), 'I2 CRLF 行尾保留');
  const crCount = (r.text.match(/\r/g) || []).length;
  const originalCrCount = (CRLF_FIXTURE.match(/\r/g) || []).length;
  ok(crCount === originalCrCount, 'I3 \\r 数量不变', `原 ${originalCrCount} 现 ${crCount}`);
}

console.log('\n── J 护栏与身份字段 ────────────────────────────────');
{
  const r1 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.nid', value: 'hack' }]);
  ok(r1.ok === false && r1.errors[0].code === PATCH_ERR.REJECTED, 'J1 nid 被拒');

  const r2 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.__proto__', value: 'x' }]);
  ok(r2.ok === false, 'J2 原型污染键被拒');

  const r3 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.copyOf', value: 'x' }]);
  ok(r3.ok === false && r3.errors[0].code === PATCH_ERR.REJECTED, 'J3 copyOf 被拒');
}

// ── 异步：阶段三真解析器验证 ─────────────────────────────
console.log('\n── K 阶段三真解析器验证 ────────────────────────────');
{
  const r = await applyPatch(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'scene.fog', value: '0.5' },
  ]);
  ok(r.ok === true, 'K1 阶段三验证通过');
  ok(r.text.includes('az=60'), 'K2 修改生效');

  // 空行-only 修改不应破坏解析
  const r2 = await applyPatch(FIXTURE, [
    { addr: 'cam#0.azimuth', value: '60' },
    { addr: 'cam#0.distance', value: '3' },
    { addr: 'cam#0.shotType', value: 'closeup' },
    { addr: 'A#0.speed', value: '2.0' },
    { addr: 'scene.fog', value: '0.5' },
    { addr: 'A.skin', value: 'villain' },
  ]);
  ok(r2.ok === true, 'K3 6 项修改全部通过验证');
  ok(r2.text.includes('skin=villain'), 'K4 角色属性修改生效');
}

// ── 同步版必须有阶段三（CLI 走这一条）─────────────────────
// ★ 第13轮新增。原判据的 K 组只测 async 版 applyPatch。
//   实际 CLI 调的是 applyPatchSync，而 applyPatchSync 当时完全没有阶段三。
//   于是 K1~K4 全绿，线上命令却缺一整环。这四条断言堵住这个分叉。
console.log('\n── K\' 同步版阶段三 ─────────────────────────────────');
{
  // K5 默认解析器：正常路径必须通过
  const r1 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.azimuth', value: '60' }]);
  ok(r1.ok === true, 'K5 同步版默认用真解析器时通过');
  ok(r1.text.includes('az=60'), 'K6 同步版修改生效');

  // K7 注入抛异常的解析器：必须返回 VERIFY_FAILED，而不是当作成功
  const r2 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.azimuth', value: '60' }],
    { parser: () => { throw new Error('注入故障'); } });
  ok(r2.ok === false, 'K7 同步版解析器抛异常时不得返回成功');
  ok(r2.errors.length === 1 && r2.errors[0].code === PATCH_ERR.VERIFY_FAILED,
    'K8 同步版解析异常映射为 VERIFY_FAILED',
    `实际 ${JSON.stringify(r2.errors)}`);
  ok(r2.text === FIXTURE, 'K9 阶段三失败时文本保持原样（不落半改结果）');

  // K10 注入返回非对象的解析器：命中「解析结果非空」分支
  const r3 = applyPatchSync(FIXTURE, [{ addr: 'cam#0.azimuth', value: '60' }],
    { parser: () => null });
  ok(r3.ok === false && r3.errors[0].code === PATCH_ERR.VERIFY_FAILED,
    'K10 同步版解析结果为空时返回 VERIFY_FAILED');

  // K11 同步版与异步版对同一输入结论一致
  const edits = [{ addr: 'cam#0.distance', value: '3' }];
  const s1 = applyPatchSync(FIXTURE, edits);
  const a1 = await applyPatch(FIXTURE, edits);
  ok(s1.ok === a1.ok && s1.text === a1.text,
    'K11 同步版与异步版结论与产出完全一致');
}

// ── 汇总 ──────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
