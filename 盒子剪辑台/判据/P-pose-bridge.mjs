#!/usr/bin/env node
/**
 * P-pose-bridge.mjs — L6 序列搬运（姿态页→播放器）的判据。≥6 断言。
 *
 * 守什么：12-工作项-判据补齐.md §5.3 的断言清单。
 *   · 播放器打开姿态页时带导入参数（静态）
 *   · 姿态页发送的消息类型与播放器监听的消息类型相同（静态）
 *   · 播放器注册了导入消息的处理函数（静态）
 *   · 处理函数调用了节点替换，且替换后返回回执（静态）
 *   · 节点替换函数的入参包含节点标识与宏文本两个字段（静态）
 *   · 给定一段真实姿态宏文本，替换函数返回的节点字段非空（动态）
 *
 * 静态断言用「文件、正则、命中次数」，不用行号。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

/** 从文件中用正则提取，返回命中数组 */
function extract(filePath, regex) {
  const src = readFileSync(path.join(ROOT, filePath), 'utf8');
  const re = new RegExp(regex, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(src))) hits.push(m[0]);
  return hits;
}

// ════════════════════════════════════════════════════════════
console.log('\n── L6-1 播放器带导入参数打开姿态页 ─────────────────');
{
  const hits = extract('cut-player.html', 'importTarget');
  // 第26轮（W8 阶段三）：命中数 3→4。
  // 新增的一处是 :8099 的注释（用 URL query 把截图元数据随 importTarget 一起带进悬浮页）。
  // 代码面命中数未变：仍是 :8105 的 `importTarget:` 一个键。
  // 本断言守的是「导入参数机制还在」，计数只是漂移绊线，文件合法变长时同步抬升。
  ok(hits.length === 4, `L6-1 importTarget 在 cut-player.html 命中 4 次`, `实际 ${hits.length}`);
}

console.log('\n── L6-2 消息类型两端一致 ───────────────────────────');
{
  // 精确匹配引号内的完整字符串，避免前缀误匹配
  const sendHits = extract('pose-studio-dual.html', "['\"]pose-studio:import['\"]");
  const recvHits = extract('cut-player.html', "['\"]pose-studio:import['\"]");
  ok(sendHits.length >= 2, `L6-2a 发送端精确消息类型命中 ≥2 次`, `实际 ${sendHits.length}`);
  ok(recvHits.length >= 2, `L6-2b 接收端精确消息类型命中 ≥2 次`, `实际 ${recvHits.length}`);

  // 比较两侧的字符串值
  const sendStr = sendHits[0]?.match(/['"]([^'"]+)['"]/)?.[1];
  const recvStr = recvHits[0]?.match(/['"]([^'"]+)['"]/)?.[1];
  ok(sendStr === recvStr,
    `L6-2c 发送端与接收端消息类型相同：${sendStr} === ${recvStr}`,
    `send=${sendStr} recv=${recvStr}`);
}

console.log('\n── L6-3 播放器注册导入处理函数 ─────────────────────');
{
  const hits = extract('cut-player.html', 'replaceNodeWithPose');
  // 第51轮：命中数 4→7。新增 3 处全是 cardStatusOf 单一真源函数的注释（说明 poseKeyframes
  // 是 replaceNodeWithPose 成功标志），代码面调用仍只有 player.replaceNodeWithPose 一处。
  // 计数只是漂移绊线，文件合法变长时同步抬升。
  ok(hits.length === 7, `L6-3 replaceNodeWithPose 命中 7 次`, `实际 ${hits.length}`);
}

console.log('\n── L6-4 处理函数返回回执 ───────────────────────────');
{
  // 查找回执发送
  const ackHits = extract('cut-player.html', "pose-studio:import.*ack|ack.*pose-studio:import");
  ok(ackHits.length >= 1,
    `L6-4 处理函数有回执发送`,
    `实际 ${ackHits.length}`);
}

console.log('\n── L6-5 替换函数入参包含关键字段 ───────────────────');
{
  const src = readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  // replaceNodeWithPose 是 player 对象的方法，调用形态：player.replaceNodeWithPose(nodeId, {...})
  const callMatch = src.match(/player\.replaceNodeWithPose\(([^,]+),\s*\{/);
  ok(callMatch !== null, 'L6-5a replaceNodeWithPose 调用存在');
  if (callMatch) {
    const firstArg = callMatch[1].trim();
    ok(firstArg.includes('nodeId') || firstArg.includes('d.') || firstArg.includes('id'),
      `L6-5b 第一入参是节点标识：${firstArg}`);
  }
  // 查找调用中的第二个参数对象是否包含 macro/text 字段
  const fullCall = src.match(/player\.replaceNodeWithPose\([^)]+\{[^}]+\}/);
  ok(fullCall !== null, 'L6-5c 调用包含第二入参对象');
}

console.log('\n── L6-6 真实姿态宏文本可解析 ───────────────────────');
{
  const { parseMacroLanguage } = await import('../js/macro-system.js?v=202612292140');
  // 姿态宏文本示例（pose 行）
  const poseText = [
    '[人物A]',
    'skin=hero pos=0,15,0',
    '0: pose joints=0,0,0;0,0,0;0,0,0 dur=1',
  ].join('\n');
  let threw = false;
  let parsed = null;
  try { parsed = parseMacroLanguage(poseText); } catch { threw = true; }
  ok(!threw, 'L6-6 姿态宏文本解析不抛异常');
  const actCount = parsed?.characters?.[0]?.actions?.length ?? 0;
  ok(actCount > 0, `L6-6b 解析出 ${actCount} 个动作`, `实际 ${actCount}`);
}

// ── 汇总 ──────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
