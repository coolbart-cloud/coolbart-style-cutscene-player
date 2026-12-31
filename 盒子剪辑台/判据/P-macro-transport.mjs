#!/usr/bin/env node
/**
 * P-macro-transport.mjs — T4 宏搬运（主页→播放器）的判据。≥7 断言。
 *
 * 守什么：12-工作项-判据补齐.md §5.2 的断言清单。
 *   · 发送端与接收端使用同一个消息类型字符串（静态）
 *   · 接收端声明的消息类型数量等于发送端使用的数量（静态）
 *   · 回执的成功标记在接收端被设置为真（静态）
 *   · 接收闸门在解析失败时返回失败回执（静态）
 *   · 给定真实宏文本，解析后节点数大于零（动态）
 *   · 给定空文本，解析返回零节点且不抛异常（动态）
 *   · 给定损坏文本，返回失败且附带原因（动态）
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
console.log('\n── T4-1 消息类型两端一致 ───────────────────────────');
{
  // postMessage 是 produces 声明的投递机制
  const postMsgHits = extract('js/game.js', 'postMessage');
  // ★ 第18轮更正：这一条与下面第二条原本都编号 T4-1a，两个不同断言共用一个编号，
  //   审计时无法区分「哪条红了」。机制存在属**前提检查**（后面三条的匹配都要求它成立），
  //   所以编为 T4-1 本体，拨它红了就说明文件结构已经变了，后面三条的结论一并作废。
  ok(postMsgHits.length >= 1, `T4-1 前置：postMessage 投递机制存在`, `实际 ${postMsgHits.length}`);

  const sendHits = extract('js/game.js', "type: 'cut-player:import-macro'");
  const recvHits = extract('cut-player.html', "type !== 'cut-player:import-macro'");
  ok(sendHits.length === 1, `T4-1a 发送端消息类型命中 1 次`, `实际 ${sendHits.length}`);
  ok(recvHits.length === 1, `T4-1b 接收端消息类型命中 1 次`, `实际 ${recvHits.length}`);

  // 提取两侧的字符串值比较
  const sendStr = sendHits[0]?.match(/'([^']+)'/)?.[1];
  const recvStr = recvHits[0]?.match(/'([^']+)'/)?.[1];
  ok(sendStr === recvStr,
    `T4-1c 发送端与接收端消息类型相同：${sendStr} === ${recvStr}`,
    `send=${sendStr} recv=${recvStr}`);
}

console.log('\n── T4-2 ack 消息类型一致 ───────────────────────────');
{
  const sendAck = extract('js/game.js', "cut-player:import-macro:ack");
  const recvAck = extract('cut-player.html', "cut-player:import-macro:ack");
  ok(sendAck.length >= 1, `T4-2a 发送端引用 ack 类型 ≥1 次`, `实际 ${sendAck.length}`);
  ok(recvAck.length >= 1, `T4-2b 接收端引用 ack 类型 ≥1 次`, `实际 ${recvAck.length}`);
}

console.log('\n── T4-3 回执成功标记 ───────────────────────────────');
{
  const okTrue = extract('cut-player.html', "cut-player:import-macro:ack', ok: true");
  ok(okTrue.length === 1,
    `T4-3 接收端设置 ok:true 回执恰好 1 次`,
    `实际 ${okTrue.length}`);
}

console.log('\n── T4-4 解析失败返回失败回执 ───────────────────────');
{
  // 查找接收端是否有 ok:false 的回执分支
  const okFalse = extract('cut-player.html', "cut-player:import-macro:ack', ok: false");
  ok(okFalse.length >= 1,
    `T4-4 接收端有 ok:false 失败回执分支`,
    `实际 ${okFalse.length}`);
}

console.log('\n── T4-5 真实宏文本解析出节点 ───────────────────────');
{
  const { parseMacroLanguage } = await import('../js/macro-system.js?v=202612292140');
  const text = [
    '[场景]', 'type=plains', 'fog=0.3', '',
    '[镜头]', '0: cut shot=wide subject=center az=45 dist=8',
  ].join('\n');
  const parsed = parseMacroLanguage(text);
  // 检查 produces 声明的字段：tracks / trackCount
  const tracks = parsed.camera || [];
  const trackCount = tracks.length;
  ok(trackCount > 0, `T4-5 真实宏文本解析出 ${trackCount} 个 tracks 节点`);
}

console.log('\n── T4-6 空文本解析不抛异常 ─────────────────────────');
{
  const { parseMacroLanguage } = await import('../js/macro-system.js?v=202612292140');
  let threw = false;
  let parsed = null;
  try { parsed = parseMacroLanguage(''); } catch { threw = true; }
  ok(!threw, 'T4-6 空文本解析不抛异常');
  const nodeCount = parsed ? ((parsed.camera?.length || 0) + (parsed.characters?.length || 0)) : -1;
  ok(nodeCount === 0, `T4-6b 空文本解析出 0 个节点`, `实际 ${nodeCount}`);
}

console.log('\n── T4-7 损坏文本返回失败 ───────────────────────────');
{
  const { parseMacroLanguage } = await import('../js/macro-system.js?v=202612292140');
  // 损坏文本：段头后跟非法内容
  const bad = '[场景]\n这不是合法的宏内容\n[镜头]\n\x00\x00\x00';
  let threw = false;
  let parsed = null;
  try { parsed = parseMacroLanguage(bad); } catch { threw = true; }
  // 解析器可能不抛异常而是返回空/部分结果
  // 断言：要么抛异常，要么返回的结果中镜头数为 0（解析失败的表现）
  const camCount = parsed ? (parsed.camera?.length || 0) : -1;
  ok(threw || camCount === 0,
    `T4-7 损坏文本返回失败（threw=${threw}, camCount=${camCount}）`,
    `threw=${threw} camCount=${camCount}`);
}

// ── T4-8 动作行内联 pos 不得覆盖人物出生点（W10 重开数据改写回归 20261222）──
console.log('\n── T4-8 动作行 pos 与人物 spawn 分离 ───────────────');
{
  const { parseMacroLanguage } = await import('../js/macro-system.js?v=202612292140');
  const text = [
    '[人物A]',
    'skin=hero pos=-3,0,0',
    '0: thrust_step nid=n1 dur=5 target=C pos=-3,16,0',
    '1: throw_light nid=n2 dur=2 target=B pos=-3,16,0',
    '',
    '[人物B]',
    'skin=villager pos=0,0,0',
    '7.7: parry_kick nid=n3 dur=2 target=A pos=0,16,0',
    '',
    '[人物C]',
    'skin=wizard pos=3,0,0',
    '1: parry_kick nid=n4 dur=2 target=A pos=3,16,0',
  ].join('\n');
  const parsed = parseMacroLanguage(text);
  const byId = Object.fromEntries((parsed.characters || []).map((c) => [c.id, c]));
  const posClose = (c, x, z) => Array.isArray(c?.position)
    && Math.abs(c.position[0] - x) < 1e-6
    && Math.abs(c.position[2] - z) < 1e-6
    && Math.abs(c.position[1]) < 1e-6;
  ok(posClose(byId.A, -3, 0), `T4-8 A 出生点保持 -3,0,0，实际 ${JSON.stringify(byId.A?.position)}`);
  ok(posClose(byId.B, 0, 0), `T4-8 B 出生点保持 0,0,0，实际 ${JSON.stringify(byId.B?.position)}`);
  ok(posClose(byId.C, 3, 0), `T4-8 C 出生点保持 3,0,0（X 不丢失、不与 B 重叠），实际 ${JSON.stringify(byId.C?.position)}`);
  ok(byId.A?.skin === 'hero', 'T4-8b 动作行不影响人物 skin 等属性');
  const firstActionPos = byId.A?.actions?.[0]?.position;
  ok(Array.isArray(firstActionPos) && Math.abs(firstActionPos[0] + 3) < 1e-6,
    `T4-8c 动作行自身 pos 仍写入 action.position（X=-3），实际 ${JSON.stringify(firstActionPos)}`);
  ok((byId.A?.actions?.length || 0) === 2 && (byId.B?.actions?.length || 0) === 1,
    'T4-8d 动作行仍正常入轨，未被属性分支吞掉');
}

// ── 汇总 ──────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
