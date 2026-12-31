#!/usr/bin/env node
/**
 * P-l47b-fly-resolve.mjs — L47-B flyWorldProp resolve 诚实收窄守卫（第66轮）。
 *
 * 病灶（第65轮审计）：
 *   cut-player.js flyWorldProp 把归一写成 no-op 三元
 *     `resolve: opts.resolve === 'land' ? 'land' : 'land'`
 *   —— 归一结果与输入无关，任何未知值（return/deflect/拼错）都被静默吞成 land，
 *   等于宣称三态已实现（其实从未实现、也从未被要求）。cinematic.js prop_fly 的
 *   seek 快进分支另有一处分叉：`action.resolve === 'land' ? gy2 : to[1]` 读事件
 *   原始字段，无 resolve 的自定义轨道事件（undefined）快进停在锚点高度，
 *   稳态播放却经 _updateWorldProps 落地 —— 同一次飞行，seek 与播放终态不一致。
 *
 * 修法（诚实收窄，总账推荐方案 a）：
 *   flyWorldProp 值域只声明 {land}；缺省归 'land'，未知值 warn 后仍按 land 执行；
 *   motion.resolve 恒写 'land'；快进终态恒贴地（gy2），与稳态同语义。
 *
 * 本判据三组：
 *   A  静态：无 no-op 三元 / 有值域 warn / 快进不再读 action.resolve
 *   B  动态：CutPlayer 真跑（缺省/显式 land/未知值/落地语义/未知值同落地）
 *   C  变异自证：把 flyWorldProp 换回旧 no-op 行为，「未知值必须 warn」必须变红
 *      （证明判据有判别力，不是恒真）；恢复后回绿。
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};
const read = (p) => readFileSync(path.resolve('.', p), 'utf8');
// 断言只看**代码形态**：注释里的病灶引文（"原写法 `X ? Y : Z`"）不参与匹配。
// 本文件被断的区间不含字符串字面量里的 //，按行剥 // 安全。
const stripLineComments = (src) => src.split(/\r?\n/).map(l => l.replace(/\/\/.*$/, '')).join('\n');

console.log('=== A. 静态断言（源码诚实性） ===');
// ★ 断言锚点是**代码形态**不是语义子串：注释里引病灶原文（"原写法 `X ? 'land' : 'land'`"）
//   是允许的，断言若按语义子串匹配会把注释当病灶（R31：判据引文与断言同串必假红）。
const cpSrc = stripLineComments(read('js/cut-player.js'));
const cinSrc = stripLineComments(read('js/cinematic.js'));
ok(!/resolve:\s*opts\.resolve\s*===\s*'land'\s*\?\s*'land'\s*:\s*'land'/.test(cpSrc),
  'cut-player.js 无 no-op 三元代码形态（resolve: opts.resolve === land ? land : land）');
ok(cpSrc.includes('不在值域 {land, hold}'),
  'flyWorldProp 对未知 resolve 值有显式 warn（不静默吞）；值域 {land, hold}（43 号 §9 扩口③）');
ok(!/set\(to\[0\],\s*action\.resolve/.test(cinSrc),
  'cinematic.js prop_fly 快进不再读事件原始 action.resolve 字段（第66轮病灶形态不回归）');
ok(/const holdEnd\s*=\s*entry\.motion\.resolve\s*===\s*'hold'/.test(cinSrc)
   && /set\(to\[0\],\s*holdEnd\s*\?\s*to\[1\]\s*:\s*gy2,\s*to\[2\]\)/.test(cinSrc),
  'prop_fly 快进按 motion.resolve 分支：hold 停终点 to[1]、land 贴地 gy2（43 号 §9 扩口③ seek 同步，第68轮界面探针抓出的分叉）');
ok(/gy2\s*=\s*_sy\s*\+\s*\(Number\.isFinite\(entry\.lift\)\s*\?\s*entry\.lift\s*:\s*0\)/.test(cinSrc),
  '快进 land 终态含接地补偿 lift（y = surfaceY + lift，与稳态 _updateWorldProps 同语义——扩口①）');
// 【第68轮扩口②】drop 保高释放 off 的全链路透传（43 号 §9）：
//   propScript step.off → macro-system expandPropSteps → cinematic prop_drop → dropWorldProp
ok(/off:\s*step\.off\s*\|\|\s*null/.test(stripLineComments(read('js/macro-system.js'))),
  'macro-system expandPropSteps 的 drop 步透传 off（step.off || null）');
ok(/off:\s*action\.off\s*\|\|\s*null/.test(cinSrc),
  'cinematic.js prop_drop 事件透传 off（action.off || null）');
ok(/Array\.isArray\(opts\.off\)\s*&&\s*opts\.off\.length\s*>=\s*3/.test(stripLineComments(read('js/cut-player.js'))),
  'dropWorldProp 对 off 形参做长度守卫（<3 视为缺省贴地，不静默吞坏样本）');

// ── 动态底座 ──────────────────────────────────────────────────────────
const { CutPlayer } = await import(F('js/cut-player.js'));
CutPlayer.prototype._init = function () {};
const mkPlayer = () => {
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  p.scene = { add() {}, remove() {} };           // _init 已置空，补最小 scene
  p.surfaceY = 15;
  return p;
};
const mkProp = (p) => {
  const key = p.spawnWorldProp('sword', [0, 15, 0], { key: '_t' });
  if (!key) throw new Error('spawnWorldProp 返回 null（Node 下 buildPropGroup 失败）');
  return key;
};
const captureWarn = (fn) => {
  const msgs = [];
  const orig = console.warn;
  console.warn = (...a) => msgs.push(a.join(' '));
  try { fn(); } finally { console.warn = orig; }
  return msgs;
};

// 单套断言（真实现与变异体共用，C 组靠它证判别力）
function checkDynamic(p) {
  const out = [];
  const key = mkProp(p);
  // 1 缺省 resolve：归 land、无 warn
  let warns = captureWarn(() => p.flyWorldProp(key, [5, 15, 0], { t0: 0, duration: 1 }));
  out.push(['缺省 resolve 归 land 且无 warn',
    p.worldProps.get(key).motion.resolve === 'land' && warns.length === 0]);
  // 2 显式 'land'：同语义
  warns = captureWarn(() => p.flyWorldProp(key, [5, 15, 0], { t0: 0, duration: 1, resolve: 'land' }));
  out.push(["显式 resolve:'land' 归 land 且无 warn",
    p.worldProps.get(key).motion.resolve === 'land' && warns.length === 0]);
  // 3 未知值：warn + 仍按 land 执行（motion.resolve 恒 land）
  warns = captureWarn(() => p.flyWorldProp(key, [5, 15, 0], { t0: 0, duration: 1, resolve: 'deflect' }));
  out.push(['未知值 deflect 触发值域 warn', warns.some(m => m.includes('deflect') && m.includes('land'))]);
  out.push(['未知值 deflect 仍按 land 执行（motion.resolve === land）',
    p.worldProps.get(key).motion.resolve === 'land']);
  // 4 落地语义（43 号 §9 扩口①）：land 终点锚已含 lift，稳态 y = surfaceY + lift
  //   （「道具最低点贴地」——腕坐标系几何不再沉入地表）。lift 由真几何算出，必须 > 0。
  p.timeline = { currentTime: 5 };               // t0=0 dur=1 ⇒ p=1
  p._updateWorldProps();
  const lift = p.worldProps.get(key).lift || 0;
  const y = p.worldProps.get(key).mesh.position.y;
  out.push(['稳态 land 终态最低点贴地（y === surfaceY + lift，lift>0）',
    Math.abs(y - (15 + lift)) < 1e-6 && lift > 0]);
  // 5 hold（43 号 §9 扩口③）：显式 'hold' 归 hold、无 warn
  warns = captureWarn(() => p.flyWorldProp(key, [8, 18, 0], { t0: 0, duration: 1, resolve: 'hold' }));
  out.push(["显式 resolve:'hold' 归 hold 且无 warn",
    p.worldProps.get(key).motion.resolve === 'hold' && warns.length === 0]);
  // 6 hold 悬停：推进过终点后停在终点原点，不贴地、不加 lift
  p._updateWorldProps();
  const yh = p.worldProps.get(key).mesh.position.y;
  out.push(['hold 悬停停在终点（不贴地不抬升）', Math.abs(yh - 18) < 1e-6]);
  // 7 清理轨道状态供后续组
  p.worldProps.get(key).motion = null;
  return out;
}

console.log('=== B. 动态真跑（CutPlayer 离线实例） ===');
let results;
{
  const p = mkPlayer();
  results = checkDynamic(p);
}
for (const [label, cond] of results) ok(cond, label);

console.log('=== C. 变异自证：换回旧 no-op 行为，判据必须红 ===');
{
  const realImpl = CutPlayer.prototype.flyWorldProp;
  // 旧实现重建：无 warn、无值域校验、no-op 三元（行为与改前逐位等价）
  CutPlayer.prototype.flyWorldProp = function (key, to, opts = {}) {
    if (!this.worldProps || !this.worldProps.has(key)) return false;
    if (!Array.isArray(to) || to.length < 3 || to.some(v => !Number.isFinite(v))) return false;
    const entry = this.worldProps.get(key);
    const pos = entry.mesh.position;
    entry.motion = {
      from: [pos.x, pos.y, pos.z], to: [to[0], to[1], to[2]],
      t0: Number.isFinite(opts.t0) ? opts.t0 : 0,
      duration: Number.isFinite(opts.duration) && opts.duration > 0 ? opts.duration : 0.6,
      spin: Number.isFinite(opts.spin) ? opts.spin : 0,
      resolve: opts.resolve === 'land' ? 'land' : 'land',
      facing0: entry.mesh.rotation.y,
    };
    return true;
  };
  let mutantResults;
  try {
    const p = mkPlayer();
    mutantResults = checkDynamic(p);
  } finally {
    CutPlayer.prototype.flyWorldProp = realImpl;  // finally 恢复真实现
  }
  const p = mkPlayer();
  const restored = checkDynamic(p);
  ok(mutantResults.some(([, cond]) => !cond),
    '旧 no-op 行为下至少一条断言变红（判据有判别力）');
  ok(restored.every(([, cond]) => cond), '恢复真实现后全部回绿（finally 恢复成功）');
}

console.log('=== D. dropWorldProp 扩口②：off 保高释放 / 缺省贴地 / lift 记录（真跑） ===');

// stub 角色：releaseHandProp / adoptHandProp / 腕 pivot / facingAngle。
// 真实 mesh 来自 spawnWorldProp 产出的道具（与真几何同一来源，lift 由 Box3 现算）。
function mkStubChar() {
  return {
    facingAngle: 1.25,
    rightWristPivot: { getWorldPosition: (v) => v.set(3, 18, 2) },
    _held: null,
    adoptHandProp(side, mesh) { this._held = mesh; return true; },
    releaseHandProp(side) { const m = this._held; this._held = null; return m; },
  };
}
// 一轮「spawn → pickup → drop」：返回 dropWorldProp 的结果与 entry。
// ★ stub 必须**固定实例**：pickup 收编与 drop 交出必须发生在同一个角色对象上
//   （characterMgr.get 返回新实例会让 _held 永远为空 —— 第68轮实测踩点）
function runDrop(p, dropOpts) {
  const stub = mkStubChar();
  p.characterMgr = { get: () => stub };
  const k = p.spawnWorldProp('sword', [0, 15, 0], { key: '_dd' + Math.random().toString(36).slice(2, 6) });
  if (!k) throw new Error('spawnWorldProp 返回 null');
  p.pickupWorldProp(k, 'A', 'right');
  // stub 收编不挂腕（避免矩阵父链干扰 Box3），把 mesh 归零原点——
  // 让 dropWorldProp 里 setFromObject 算出的 lift 等于几何本身最低点深度
  const held = stub._held;
  if (!held) throw new Error('pickupWorldProp 未交出 mesh（stub adopt 失败）');
  held.position.set(0, 0, 0);
  held.rotation.set(0, 0, 0);
  const dropped = p.dropWorldProp('A', 'right', dropOpts);
  // ★ dropWorldProp 产生**新**世界键（pickup 已删旧键）——entry 必须按返回值查
  return { key: dropped, entry: dropped ? (p.worldProps.get(dropped) || null) : null, stub };
}
function checkDrop() {
  const out = [];
  const p = mkPlayer();
  // 1 缺省（无 off）：贴地 y = surfaceY + lift，x/z 取腕部世界位
  const r1 = runDrop(p, undefined);
  out.push(['drop 缺省返回新世界道具键', typeof r1.key === 'string' && !!r1.entry]);
  const lift1 = r1.entry ? (r1.entry.lift || 0) : 0;
  out.push(['drop 缺省记录 lift 且 > 0（扩口①联动：最低点贴地）', lift1 > 0]);
  if (r1.entry) {
    const m = r1.entry.mesh.position;
    out.push(['drop 缺省 y === surfaceY + lift（贴地语义）', Math.abs(m.y - (15 + lift1)) < 1e-6]);
    out.push(['drop 缺省 x/z 取腕部世界位', Math.abs(m.x - 3) < 1e-6 && Math.abs(m.z - 2) < 1e-6]);
    out.push(['drop 缺省朝向随角色 facingAngle', Math.abs(r1.entry.mesh.rotation.y - 1.25) < 1e-6]);
  }
  // 2 有 off：保高释放，y = 腕部 y + off[1]（不贴地、不加 lift）
  const OFF = [1, -2, 0.5];
  const r2 = runDrop(p, { off: OFF });
  out.push(['drop 带 off 返回新世界道具键', typeof r2.key === 'string' && !!r2.entry]);
  if (r2.entry) {
    const m = r2.entry.mesh.position;
    out.push(['drop off 后 y === 腕 y + off[1]（保高，不贴地）', Math.abs(m.y - (18 + OFF[1])) < 1e-6]);
    out.push(['drop off 后 x/z === 腕 + off[0]/off[2]', Math.abs(m.x - (3 + OFF[0])) < 1e-6 && Math.abs(m.z - (2 + OFF[2])) < 1e-6]);
    out.push(['drop off 与缺省 y 语义确凿不同', Math.abs((18 + OFF[1]) - (15 + lift1)) > 1e-3]);
  }
  // 3 off 长度不足（坏样本）：守卫拦下，按缺省贴地（R32：清单外扔坏样本）
  const r3 = runDrop(p, { off: [1, 2] });
  out.push(['off 长度 <3 视为缺省（贴地 y === surfaceY + lift）',
    r3.entry ? Math.abs(r3.entry.mesh.position.y - (15 + (r3.entry.lift || 0))) < 1e-6 : false]);
  // 4 空手 drop：releaseHandProp 返 null ⇒ 返回 null，不炸
  const empty = mkStubChar();
  empty._held = null;
  const p4 = mkPlayer();
  p4.characterMgr = { get: () => empty };
  let emptyOk = true;
  try { emptyOk = p4.dropWorldProp('A', 'right') === null; } catch { emptyOk = false; }
  out.push(['空手 drop 返回 null 不抛', emptyOk]);
  return out;
}
let dropResults;
{
  dropResults = checkDrop();
}
for (const [label, cond] of dropResults) ok(cond, label);

console.log('=== E. 变异自证：dropWorldProp 换回「无视 off 恒贴地」旧行为，判据必须红 ===');
{
  const realDrop = CutPlayer.prototype.dropWorldProp;
  CutPlayer.prototype.dropWorldProp = function (characterId, side, opts = {}) {
    const char = this.characterMgr.get(characterId);
    if (!char || typeof char.releaseHandProp !== 'function') return null;
    const mesh = char.releaseHandProp(side);
    if (!mesh) return null;
    const wp = { x: 3, y: 18, z: 2 };
    mesh.updateMatrixWorld(true);
    const _wbox = { min: { y: -1 } };               // 变异体不真算 Box3
    const lift = Number.isFinite(_wbox.min.y) ? -_wbox.min.y : 0;
    // 病灶：无视 opts.off，恒贴地（= 扩口② 未实现时的行为）
    mesh.position.set(wp.x, (this.surfaceY !== undefined ? this.surfaceY : 15) + lift, wp.z);
    mesh.rotation.set(0, char.facingAngle || 0, 0);
    const key = 'wp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    mesh.userData.propKey = key;
    this.worldProps = this.worldProps || new Map();
    this.worldProps.set(key, { key, propId: mesh.userData.propId, mesh, lift });
    return key;
  };
  let mutantDrop;
  try {
    mutantDrop = checkDrop();
  } finally {
    CutPlayer.prototype.dropWorldProp = realDrop;
  }
  ok(mutantDrop.some(([, cond]) => !cond), '旧「恒贴地」行为下至少一条 drop 断言变红（判据有判别力）');
  ok(checkDrop().every(([, cond]) => cond), '恢复真实现后 drop 全部回绿');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
