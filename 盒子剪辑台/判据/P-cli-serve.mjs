#!/usr/bin/env node
/**
 * P-cli-serve.mjs — `doc serve` 会话状态机的判据。零环境依赖。
 *
 * ★ 断言数不在本行硬写。数字写进注释必然与实现漂移（本文件原写「30 断言」，
 *   实际已是 37）。以文件末尾汇总为准。第17轮加入 H/I/J/K 四组。
 *
 * 守什么：10-工作项-协议层.md §9 的验收标准。
 *   · 修改只在内存，save 才落盘（A~B）
 *   · 全部方法幂等（D）
 *   · 坏 JSON 不中断会话（E · 第13轮）
 *   · 错误码精确（F）
 *   · 复用 cli-doc.mjs，不定义第二套解析（文件尾 `_reusedFromCliDoc`）
 *   · 保存失败不产生部分写入，且失败不污染会话（H · 第17轮）
 *   · 连续 100 次 set 不写盘、changes 计数正确（I · 第17轮）
 *   · 10 行坏 JSON 后会话仍可服务、坏行计数归零（J · 第17轮）
 *   · 拒绝字段后内存文本与计数均不变、会话可继续（K · 第17轮）
 *
 * 不依赖文件系统。readFile / atomicWrite 注入内存 map。
 * ★ 本文件只覆盖状态机层。真实文件系统的原子性与写盘次数见
 *   `判据/P-cli-write-io.mjs`（spawn 真 CLI，写系统临时目录）。
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');
const { handleMessage, initState, ERR, LIMITS } = await import(
  new URL('../lib/cli-serve.mjs', import.meta.url).href
);

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

// ── 注入式文件系统 ─────────────────────────────────────────
function makeEnv(initial = {}) {
  const files = { ...initial };
  const writes = [];
  return {
    files, writes,
    opts: {
      readFile: (p) => {
        if (!(p in files)) throw new Error('ENOENT: ' + p);
        return files[p];
      },
      atomicWrite: (p, t) => { files[p] = t; writes.push(p); },
    },
  };
}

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

function session(env) {
  let s = initState();
  return {
    call(msg) {
      const line = typeof msg === 'string' ? msg : JSON.stringify(msg);
      const r = handleMessage(line, s, env.opts);
      s = r.state;
      return r;
    },
    get state() { return s; },
  };
}

// ════════════════════════════════════════════════════════════
console.log('\n── A 会话生命周期 ──────────────────────────────────');
{
  const env = makeEnv({ 'a.macro': FIXTURE });
  const ses = session(env);

  // A1 未 open 就调文档方法 → NOT_OPEN
  let r = ses.call({ id: 1, method: 'doc.get', params: { addr: 'cam#0.az' } });
  ok(!r.response.ok && r.response.error.code === ERR.NOT_OPEN,
    'A1 未 open 就 get 返回 NOT_OPEN', JSON.stringify(r.response.error));

  // A2 open 成功
  r = ses.call({ id: 2, method: 'doc.open', params: { path: 'a.macro' } });
  ok(r.response.ok && r.response.result.path === 'a.macro',
    'A2 doc.open 成功返回路径');

  // A3 重复 open → ALREADY_OPEN
  r = ses.call({ id: 3, method: 'doc.open', params: { path: 'a.macro' } });
  ok(!r.response.ok && r.response.error.code === ERR.ALREADY_OPEN,
    'A3 重复 open 返回 ALREADY_OPEN');

  // A4 open 不存在的文件 → FILE_NOT_FOUND
  const env2 = makeEnv({});
  const ses2 = session(env2);
  r = ses2.call({ id: 4, method: 'doc.open', params: { path: 'nope.macro' } });
  ok(!r.response.ok && r.response.error.code === ERR.FILE_NOT_FOUND,
    'A4 open 不存在的文件返回 FILE_NOT_FOUND');

  // A5 status 初始态
  r = ses.call({ id: 5, method: 'doc.status' });
  ok(r.response.ok && r.response.result.open === true && r.response.result.dirty === false,
    'A5 刚 open 后 status 为 open=true dirty=false');

  // A6 close 后回初始态
  r = ses.call({ id: 6, method: 'doc.close' });
  ok(r.response.ok && ses.state.open === false,
    'A6 doc.close 后 state.open=false');

  // A7 close 后 get → NOT_OPEN
  r = ses.call({ id: 7, method: 'doc.get', params: { addr: 'cam#0.az' } });
  ok(!r.response.ok && r.response.error.code === ERR.NOT_OPEN,
    'A7 close 后 get 返回 NOT_OPEN');
}

console.log('\n── B 修改只在内存 ──────────────────────────────────');
{
  const env = makeEnv({ 'b.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'b.macro' } });

  // B1 set 后磁盘不变
  let r = ses.call({ id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });
  ok(r.response.ok && r.response.result.changed === true,
    'B1 set 返回 changed=true');
  ok(env.files['b.macro'] === FIXTURE,
    'B2 set 后磁盘字节不变（修改只在内存）');

  // B3 status dirty=true changes=1
  r = ses.call({ id: 3, method: 'doc.status' });
  ok(r.response.ok && r.response.result.dirty === true && r.response.result.changes === 1,
    'B3 status 反映 dirty=true changes=1');

  // B4 get 看到新值
  r = ses.call({ id: 4, method: 'doc.get', params: { addr: 'cam#0.azimuth' } });
  ok(r.response.ok && r.response.result.value === '60',
    'B4 get 读到修改后的值 60');

  // B5 save 后磁盘改变
  r = ses.call({ id: 5, method: 'doc.save' });
  ok(r.response.ok && env.files['b.macro'].includes('az=60'),
    'B5 save 后磁盘包含新值');

  // B6 save 后 dirty=false
  r = ses.call({ id: 6, method: 'doc.status' });
  ok(r.response.ok && r.response.result.dirty === false && r.response.result.changes === 0,
    'B6 save 后 dirty=false changes=0');

  // B7 save 后注释仍在
  ok(env.files['b.macro'].includes('// 头部注释'),
    'B7 save 后注释未丢');

  // B8 save 后行尾保留
  ok(env.files['b.macro'].split('\n').length === FIXTURE.split('\n').length,
    'B8 save 后行数不变');
}

console.log('\n── C revert ───────────────────────────────────────');
{
  const env = makeEnv({ 'c.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'c.macro' } });
  ses.call({ id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '99' } });

  // C1 revert 后 dirty=false
  let r = ses.call({ id: 3, method: 'doc.revert' });
  ok(r.response.ok, 'C1 doc.revert 成功');
  r = ses.call({ id: 4, method: 'doc.status' });
  ok(r.response.ok && r.response.result.dirty === false,
    'C2 revert 后 dirty=false');

  // C3 revert 后 get 回旧值
  r = ses.call({ id: 5, method: 'doc.get', params: { addr: 'cam#0.azimuth' } });
  ok(r.response.ok && r.response.result.value === '45',
    'C3 revert 后 get 回旧值 45');
}

console.log('\n── D 幂等 ─────────────────────────────────────────');
{
  const env = makeEnv({ 'd.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'd.macro' } });

  // D1 set 两次同值，第二次 changed=false
  ses.call({ id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });
  const r = ses.call({ id: 3, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });
  ok(r.response.ok && r.response.result.changed === false,
    'D1 同值重复 set 返回 changed=false');

  // D2 ping 幂等
  const p1 = ses.call({ id: 4, method: 'ping' });
  const p2 = ses.call({ id: 5, method: 'ping' });
  ok(p1.response.ok && p2.response.ok && JSON.stringify(p1.response.result) === JSON.stringify(p2.response.result),
    'D2 ping 两次结果相同');

  // D3 status 幂等
  const s1 = ses.call({ id: 6, method: 'doc.status' });
  const s2 = ses.call({ id: 7, method: 'doc.status' });
  ok(JSON.stringify(s1.response.result) === JSON.stringify(s2.response.result),
    'D3 status 两次结果相同');

  // D4 unset 幂等：删合法但不存在于该行的字段返回 changed=false
  const u = ses.call({ id: 8, method: 'doc.unset', params: { addr: 'cam#0.lens' } });
  ok(u.response.ok && u.response.result.changed === false,
    'D4 unset 不存在的合法字段返回 changed=false（幂等）');
}

console.log('\n── E 坏输入不中断 ─────────────────────────────────');
{
  const env = makeEnv({ 'e.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'e.macro' } });

  // E1 坏 JSON → BAD_JSON，会话存活
  let r = ses.call('this is not json');
  ok(!r.response.ok && r.response.error.code === ERR.BAD_JSON,
    'E1 坏 JSON 返回 BAD_JSON');

  // E2 坏 JSON 后正常请求仍可用
  r = ses.call({ id: 2, method: 'doc.get', params: { addr: 'cam#0.az' } });
  ok(r.response.ok, 'E2 坏 JSON 后正常请求仍可用');

  // E3 缺 method → NO_METHOD
  r = ses.call({ id: 3, params: {} });
  ok(!r.response.ok && r.response.error.code === ERR.NO_METHOD,
    'E3 缺 method 返回 NO_METHOD');

  // E4 未知方法 → UNKNOWN_METHOD
  r = ses.call({ id: 4, method: 'doc.frobnicate' });
  ok(!r.response.ok && r.response.error.code === ERR.UNKNOWN_METHOD,
    'E4 未知方法返回 UNKNOWN_METHOD');

  // E5 连续 100 行坏 JSON → exit=true
  const ses2 = session(makeEnv({ 'e2.macro': FIXTURE }));
  ses2.call({ id: 1, method: 'doc.open', params: { path: 'e2.macro' } });
  let lastExit = false;
  for (let i = 0; i < LIMITS.MAX_BAD_LINES; i++) {
    lastExit = ses2.call('bad').exit;
  }
  ok(lastExit === true,
    `E5 连续 ${LIMITS.MAX_BAD_LINES} 行坏 JSON 后 exit=true`);
}

console.log('\n── F 地址与护栏 ───────────────────────────────────');
{
  const env = makeEnv({ 'f.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'f.macro' } });

  // F1 找不到节点 → NO_NODE
  let r = ses.call({ id: 2, method: 'doc.get', params: { addr: 'cam#99.az' } });
  ok(!r.response.ok && r.response.error.code === ERR.NO_NODE,
    'F1 找不到节点返回 NO_NODE');

  // F2 地址语法错误 → BAD_ADDR
  r = ses.call({ id: 3, method: 'doc.get', params: { addr: 'not-an-address' } });
  ok(!r.response.ok && r.response.error.code === ERR.BAD_ADDR,
    'F2 地址语法错误返回 BAD_ADDR');

  // F3 护栏拒绝 → REJECTED
  r = ses.call({ id: 4, method: 'doc.set', params: { addr: 'cam#0.nid', value: 'evil' } });
  ok(!r.response.ok && r.response.error.code === ERR.REJECTED,
    'F3 写 nid 返回 REJECTED');

  // F4 原型污染 → REJECTED
  r = ses.call({ id: 5, method: 'doc.set', params: { addr: 'cam#0.__proto__', value: 'evil' } });
  ok(!r.response.ok && r.response.error.code === ERR.REJECTED,
    'F4 写 __proto__ 返回 REJECTED');

  // F5 短名长名等价
  r = ses.call({ id: 6, method: 'doc.get', params: { addr: 'cam#0.az' } });
  const r2 = ses.call({ id: 7, method: 'doc.get', params: { addr: 'cam#0.azimuth' } });
  ok(r.response.ok && r2.response.ok && r.response.result.value === r2.response.result.value,
    'F5 短名与长名读到相同的值');

  // F6 内存态字段拒绝理由含「不进宏文本」
  r = ses.call({ id: 8, method: 'doc.set', params: { addr: 'A#0.poseKeyframes', value: 'x' } });
  ok(!r.response.ok && /不进宏文本/.test(r.response.error.message),
    'F6 poseKeyframes 拒绝理由含「不进宏文本」', JSON.stringify(r.response.error));
}

console.log('\n── G diff 与 unset ────────────────────────────────');
{
  const env = makeEnv({ 'g.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'g.macro' } });

  // G1 diff 初始无差异
  let r = ses.call({ id: 2, method: 'doc.diff' });
  ok(r.response.ok && r.response.result.dirty === false && r.response.result.changedCount === 0,
    'G1 初始 diff 无差异');

  // G2 set 后 diff 有差异
  ses.call({ id: 3, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });
  r = ses.call({ id: 4, method: 'doc.diff' });
  ok(r.response.ok && r.response.result.dirty === true && r.response.result.changedCount > 0,
    'G2 set 后 diff 报告有差异');

  // G3 unset 字段后 diff 扩大
  r = ses.call({ id: 5, method: 'doc.unset', params: { addr: 'cam#0.dist' } });
  ok(r.response.ok && r.response.result.changed === true,
    'G3 unset dist 返回 changed=true');

  // G4 unset 后 get 该字段找不到
  r = ses.call({ id: 6, method: 'doc.get', params: { addr: 'cam#0.dist' } });
  ok(!r.response.ok, 'G4 unset 后 get 该字段失败');
}

// ════════════════════════════════════════════════════════════
// 第17轮新增 H~K。对应 W1-3 / W1-1 / W1-5 / W1-6。
// 分组依据：H 守「失败不产生部分写入」，I 守「计数正确且不落盘」，
//          J 守「坏行容忍的边界」，K 守「拒绝不污染状态」。
// ════════════════════════════════════════════════════════════
console.log('\n── H 保存失败不产生部分写入（W1-3）─────────────────');
{
  const env = makeEnv({ 'h.macro': FIXTURE });
  let attempts = 0;
  let failing = true;
  // 注入的写函数第一次抛异常，之后转真写。这样既能构造失败，又能验证重试。
  const opts = {
    readFile: env.opts.readFile,
    atomicWrite: (p, t) => {
      attempts++;
      if (failing) throw new Error('injected disk full');
      env.opts.atomicWrite(p, t);
    },
  };
  let st = initState();
  const call = (msg) => {
    const res = handleMessage(JSON.stringify(msg), st, opts);
    st = res.state;
    return res;
  };

  call({ id: 1, method: 'doc.open', params: { path: 'h.macro' } });
  call({ id: 2, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });

  let res = call({ id: 3, method: 'doc.save' });
  ok(!res.response.ok && res.response.error.code === ERR.SAVE_FAILED,
    'H1 注入写盘异常时返回 SAVE_FAILED', JSON.stringify(res.response.error));
  ok(/injected disk full/.test(res.response.error.message),
    'H2 错误消息保留底层原因，不是空串', res.response.error.message);
  ok(attempts === 1, 'H3 确实尝试过写盘（尝试次数 1）', `实际 ${attempts}`);
  // ★ 第17轮复核后改：原断言是 `env.files['h.macro'] === before`，它恒为真。
  //   原因：注入的 atomicWrite 在 failing 时先抛、从不委托，env.files 只有它一个写入口，
  //   所以「目标文件没变」无论如何都成立——那断言的是 mock 自己没写，不是产品行为。
  //   「真实文件字节不变」由 `P-cli-write-io` 的 B4/B5 用真文件系统守。
  //   这里改为断言状态机的真事实：失败后 originalText 不能被当成「已保存」。
  ok(st.originalText === FIXTURE,
    'H4 失败后会话的 originalText 仍是原文（未把失败当成功）',
    `originalText 长度 ${st.originalText ? st.originalText.length : 'null'}`);

  res = call({ id: 4, method: 'doc.status' });
  ok(res.response.result.dirty === true && res.response.result.changes === 1,
    'H5 失败后 dirty 与 changes 未被重置（内存修改仍在）',
    JSON.stringify(res.response.result));
  res = call({ id: 5, method: 'doc.get', params: { addr: 'cam#0.azimuth' } });
  ok(res.response.ok && res.response.result.value === '60',
    'H6 失败后内存中的新值仍可读');

  failing = false;
  res = call({ id: 6, method: 'doc.save' });
  ok(res.response.ok && env.files['h.macro'].includes('az=60'),
    'H7 故障消除后重试 save 成功并落盘');
  res = call({ id: 7, method: 'doc.status' });
  ok(res.response.result.dirty === false && res.response.result.changes === 0,
    'H8 重试成功后 dirty=false changes=0');
}

console.log('\n── I 100 次 set 不落盘且计数正确（W1-1）────────────');
{
  const env = makeEnv({ 'i.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'i.macro' } });

  let changedTrue = 0;
  for (let i = 1; i <= 100; i++) {
    const res = ses.call({
      id: 2, method: 'doc.set',
      params: { addr: 'cam#0.azimuth', value: String(i) },
    });
    if (res.response.ok && res.response.result.changed === true) changedTrue++;
  }
  // 100 个互不相同的值，每次都必须报告 changed=true。
  // ★ 第17轮复核后更正：原注释写「这条断言同时守住归一化行为」，不成立。
  //   取值 1..100 全部落在方位角的任何合理区间内，且 cli-doc 没有钳制逻辑
  //   （实测 361 / 999 / -1 都原样写入）。要守归一化必须用越界值，
  //   但越界写不写是产品设计选择，不是本组要守的东西。此处只守计数。
  ok(changedTrue === 100, 'I1 100 次 set 每次都报告 changed=true', `实际 ${changedTrue}`);
  ok(env.writes.length === 0,
    'I2 100 次 set 全程零写盘', `写盘 ${env.writes.length} 次`);
  ok(env.files['i.macro'] === FIXTURE,
    'I3 100 次 set 后磁盘字节与原文逐字节一致');

  const st = ses.call({ id: 3, method: 'doc.status' });
  ok(st.response.result.changes === 100,
    'I4 status.changes 为 100', JSON.stringify(st.response.result));
  ok(st.response.result.dirty === true, 'I5 100 次 set 后 dirty=true');
}

console.log('\n── J 10 行坏 JSON 后会话仍可服务（W1-5）────────────');
{
  const env = makeEnv({ 'j.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'j.macro' } });

  const exits = [];
  const codes = [];
  for (let i = 0; i < 10; i++) {
    const res = ses.call('this line is not json');
    exits.push(res.exit);
    codes.push(res.response.error.code);
  }
  ok(exits.every((e) => e === false), 'J1 10 行坏 JSON 全部 exit=false', JSON.stringify(exits));
  ok(codes.every((c) => c === ERR.BAD_JSON), 'J2 10 次都返回 BAD_JSON');
  ok(ses.state.badLineStreak === 10,
    'J3 坏行计数累计到 10（未提前清零）', `实际 ${ses.state.badLineStreak}`);

  const res = ses.call({ id: 2, method: 'doc.get', params: { addr: 'cam#0.az' } });
  ok(res.response.ok && res.response.result.value === '45',
    'J4 第 11 行合法请求正常返回', JSON.stringify(res.response));
  ok(ses.state.badLineStreak === 0,
    'J5 合法请求后坏行计数归零', `实际 ${ses.state.badLineStreak}`);

  // ★ 第17轮复核后删掉原 J6（`LIMITS.MAX_BAD_LINES > 10`）。
  //   它只断言一个产品常量，且是 J1 成立的必要条件 —— J1 绿就已蕴含它，零新增判别力。
  //   容忍上限本身由 E5（连续 MAX_BAD_LINES 行坏 JSON 后 exit=true）守。
}

console.log('\n── K 拒绝后状态不被污染（W1-6）────────────────────');
{
  const env = makeEnv({ 'k.macro': FIXTURE });
  const ses = session(env);
  ses.call({ id: 1, method: 'doc.open', params: { path: 'k.macro' } });
  const textBefore = ses.state.currentText;

  let res = ses.call({ id: 2, method: 'doc.set', params: { addr: 'cam#0.nid', value: 'evil' } });
  ok(!res.response.ok && res.response.error.code === ERR.REJECTED, 'K1 写 nid 返回 REJECTED');
  ok(ses.state.currentText === textBefore, 'K2 拒绝后内存文本逐字节不变');
  ok(ses.state.changes === 0, 'K3 拒绝后 changes 仍为 0', `实际 ${ses.state.changes}`);
  ok(env.writes.length === 0, 'K4 拒绝后未触发任何写盘');

  res = ses.call({ id: 3, method: 'doc.set', params: { addr: 'cam#0.azimuth', value: '60' } });
  ok(res.response.ok && res.response.result.changed === true, 'K5 拒绝后的下一个合法 set 成功');
  res = ses.call({ id: 4, method: 'doc.get', params: { addr: 'cam#0.az' } });
  ok(res.response.ok && res.response.result.value === '60', 'K6 拒绝后会话可继续读写');
}

console.log(`\n═══════════════════════════════════════════════════`);
console.log(`P-cli-serve：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗', f);
}
process.exit(fail > 0 ? 1 : 0);
