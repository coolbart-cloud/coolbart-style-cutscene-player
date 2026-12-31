/**
 * P-root-render.mjs — 三格取帧必须画出快照里的 root 位移（P4 的正向判据）
 * ====================================================================
 * 为什么需要它（第 8 轮）。
 *   P4「三格取帧与实时播放的 root 口径不一致」在 08 号体检里挂了七轮，一直是
 *   「已定性、未修」。定性靠的是读代码：`applyPose` 只按关节名遍历，快照里的
 *   `root` 不是关节名 ⇒ 静默丢掉。但「读代码推出的结论」和「跑出来的结论」之间
 *   差一个判据，所以先建它、再改代码。
 *
 * 两条通道的口径（这是判据的规格来源，不是拍脑袋）：
 *   实时播放：`action-runtime.js:390` `char.group.position.y = char.groundY`
 *             + `attacking.js:100` `ctx.group.position.y = ctx.attackBaseY + s.root.y`
 *             ⇒ 位置 = 基线 + root（root 是**相对基线的米数**，不是绝对世界坐标）
 *   三格取帧：`Timeline.seek(t)` 摆好基线位置 → `applyPose(快照)` 摆关节
 *             → **缺一步**：root 没有落到 group.position 上
 *   判据要求的正是这第三步，且必须幂等：一张卡取三个时刻（ts / 中 / te），
 *   每次都会重新 seek，若直接累加则同一基线叠三次，人物越飞越高。
 *
 * 守什么（四组）。
 *   G  源码接线：三处调用/定义/世代号都在，且顺序是 applyPose → applyRootOffset。
 *   A  语义：基线采集、同世代幂等、跨世代重采、零偏移回基线、空 root 不动作。
 *   B  真动作端到端：jumping 在 p=0.45 的 rootY=0.75（WP43-2 由 2.5 校为合理腾空量级），改前 group.y 不动（缺陷可复现），
 *      改后 = 基线 + 0.75；attacking 的 x/y/z 三分量都要落地。
 *   C  互不干扰：root 不写关节 rotation，applyPose 不写 group.position。
 *
 * 口径边界（写清楚，避免下一轮误以为它守得更多）：
 *   不守 root 的**数值是否合理**（1 米在 3 米高的角色上是多大）——那是 P-root-scale 的尺。
 *   不守缩略图像素（那需要 WebGL 渲染器）——本判据只到 `group.position` 这一层，
 *   但 `group.position` 是三格相机取景与投影的唯一输入，所以它是必要且充分的位置层。
 *
 * 用法：node 判据/P-root-render.mjs
 * 离线可跑：three 由 resolve 钩子映射到 vendor/three.module.js（与浏览器 importmap 同源），
 * canvas 用最小替身（只喂 characters.js 的名字标签）。
 */
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const SRC = (p) => readFileSync(path.join(ROOT, p), 'utf8');

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: U('vendor/three.module.js'), shortCircuit: true };
    return next(spec, ctx);
  },
});

const noop = () => {};
globalThis.document = {
  createElement() {
    const c = {
      fillStyle: '', font: '', textAlign: '', globalAlpha: 1,
      beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
      closePath: noop, fill: noop, stroke: noop, fillText: noop,
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
      translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }),
    };
    return { width: 0, height: 0, getContext: () => c, toDataURL: () => 'data:,' };
  },
};

const THREE = await import(U('vendor/three.module.js'));
const { VoxelCharacter } = await import(U('js/characters.js'));
const jumping = await import(U('js/actions/jumping.js'));
const attacking = await import(U('js/actions/attacking.js'));

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function note(msg) { lines.push('  ·· ' + msg); }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function mkChar(x = 0, y = 0, z = 0) {
  const scene = new THREE.Scene();
  const ch = new VoxelCharacter(scene, 'hero');
  ch.group.position.set(x, y, z);
  return ch;
}

try {
  // ═══════════ G 源码接线 ═══════════
  group('G 源码接线');
  const charSrc = SRC('js/characters.js');
  const frSrc = SRC('js/frame-render.js');
  const cinSrc = SRC('js/cinematic.js');

  ok(/applyRootOffset\s*\(\s*root\s*,\s*gen\s*\)\s*\{/.test(charSrc),
    'G1 characters.js 定义了 applyRootOffset(root, gen)');
  ok(typeof VoxelCharacter.prototype.applyRootOffset === 'function',
    'G2 applyRootOffset 挂在 VoxelCharacter.prototype 上（不是场景里的临时补丁）');

  const poseIdx = frSrc.indexOf('applyPose(_jointsForApply(_snap))');
  const rootIdx = frSrc.indexOf('applyRootOffset(_snap.root');
  ok(poseIdx > 0, 'G3 frame-render 取帧链路仍在调 applyPose');
  ok(rootIdx > poseIdx, 'G4 applyRootOffset 在 applyPose 之后调用（顺序错了会用到未落定的基线）');
  ok(/_snap\s*=\s*mod\.getPoseSnapshot\(p\)/.test(frSrc),
    'G5 关节与 root 取自同一份快照（分两次调用会取到两个时刻）');
  ok(/_seekGen/.test(frSrc) && /timeline\._seekGen/.test(frSrc),
    'G6 取帧侧透传 seek 世代号');

  ok(/this\._seekGen\s*=\s*\(\s*this\._seekGen\s*\|\|\s*0\s*\)\s*\+\s*1/.test(cinSrc),
    'G7 Timeline.seek 每次递增 _seekGen（基线有效期 = 两次 seek 之间）');
  ok(/_resetPose\s*\(\)\s*\{[\s\S]{0,400}cancelRootOffset\(\)/.test(charSrc),
    'G8 _resetPose 先 cancelRootOffset（否则重置姿态只复位关节、人留在半空）');
  ok(/seek\s*\(\s*time\s*\)[\s\S]{0,1200}cancelRootOffset\(\)/.test(cinSrc),
    'G9 Timeline.seek 在重放前对每个角色 cancelRootOffset');
  {
    // 顺序断言：cancel 必须在「重置时间线与场景基线」之前，否则跨帧累积（见 A5c 的语义）
    const seekBody = cinSrc.slice(cinSrc.indexOf('seek(time)'));
    const iCancel = seekBody.indexOf('cancelRootOffset()');
    const iReset = seekBody.indexOf('this.currentTime = 0');
    ok(iCancel > 0 && iReset > 0 && iCancel < iReset,
      'G10 cancelRootOffset 在 events 重放之前（在之后清空会把旧偏移当新基线）',
      `cancel@${iCancel} reset@${iReset}`);
  }

  // ═══════════ A 语义 ═══════════
  group('A 幂等与基线语义');
  {
    const ch = mkChar(0, 0.25, 0);              // 基线故意不在 0，避免「恰好等于 0」蒙对
    const r1 = ch.applyRootOffset({ x: 0, y: 2.5, z: 0 }, 1);
    ok(r1 === true, 'A1 有 root 时返回 true');
    ok(near(ch.group.position.y, 2.75), 'A2 首次应用 = 基线 0.25 + 2.5', `实际 ${ch.group.position.y}`);

    ch.applyRootOffset({ x: 0, y: 2.5, z: 0 }, 1);
    ok(near(ch.group.position.y, 2.75), 'A3 同世代重复调用不叠加（幂等）', `实际 ${ch.group.position.y}`);

    // 跨世代：模拟「seek 把位置重写回基线」
    ch.group.position.set(0, 0.25, 0);
    ch.applyRootOffset({ x: 0, y: 1.0, z: 0 }, 2);
    ok(near(ch.group.position.y, 1.25), 'A4 世代变了 ⇒ 重采基线，不累积', `实际 ${ch.group.position.y}`);

    // 同世代内把 root 改成 0：走「先还原基线再应用」分支
    ch.applyRootOffset({ x: 0, y: 0, z: 0 }, 2);
    ok(near(ch.group.position.y, 0.25), 'A5 同世代内 root 归零 ⇒ 回到基线（不是叠在上一次的 1.25 上）',
      `实际 ${ch.group.position.y}`);

    // 新世代 = seek 重写过位置；root 归零应当落在新基线上
    ch.group.position.set(0, 0.6, 0);
    ch.applyRootOffset({ x: 0, y: 0, z: 0 }, 3);
    ok(near(ch.group.position.y, 0.6), 'A5b 新世代 + 零 root ⇒ 落在新基线上', `实际 ${ch.group.position.y}`);

    // 显式作废：还原 + 清记录（Timeline.seek 在重放前对每个角色调它）
    ch.applyRootOffset({ x: 0, y: 2, z: 0 }, 4);
    const yOffset = ch.group.position.y;
    ch.cancelRootOffset();
    ok(near(ch.group.position.y, 0.6), 'A5c cancelRootOffset 把位置还原到基线',
      `撤销前 ${yOffset} → 撤销后 ${ch.group.position.y}`);
    ok(ch._rootBase === null && ch._rootGen === null, 'A5d cancelRootOffset 清空基线记录');

    const before = ch.group.position.y;
    ok(ch.applyRootOffset(null, 4) === false, 'A6 root 为 null ⇒ 返回 false');
    ok(near(ch.group.position.y, before), 'A7 root 为 null ⇒ 位置不动', `实际 ${ch.group.position.y}`);
    ok(ch.applyRootOffset(undefined, 4) === false, 'A8 root 为 undefined ⇒ 返回 false');

    // 非数值容错：宏/快照里缺分量时不能变成 NaN 把人送出画面
    ch.applyRootOffset({ y: 2 }, 5);
    ok(Number.isFinite(ch.group.position.x) && Number.isFinite(ch.group.position.y),
      'A9 缺分量按 0 处理，位置保持有限值', `x=${ch.group.position.x} y=${ch.group.position.y}`);
  }

  // ═══════════ B 真动作端到端 ═══════════
  group('B 真动作端到端');
  {
    const snap = jumping.getPoseSnapshot(0.45);
    ok(!!snap && !!snap.root, 'B1 jumping 快照带 root');
    ok(near(snap.root.y, 0.75), 'B2 jumping p=0.45 的 rootY = 0.75（WP43-2 校准）', `实际 ${snap && snap.root && snap.root.y}`);

    const ch = mkChar(0, 0, 0);
    ch.applyPose(snap);
    ok(near(ch.group.position.y, 0),
      'B3 【缺陷复现】只 applyPose 时人仍在地面（root 被静默丢弃）',
      `实际 ${ch.group.position.y}`);

    ch.applyRootOffset(snap.root, 1);
    ok(near(ch.group.position.y, 0.75), 'B4 【修复验证】补 applyRootOffset 后离地 0.75', `实际 ${ch.group.position.y}`);
  }
  {
    const snap = attacking.getPoseSnapshot(0.5);
    ok(!!snap && !!snap.root, 'B5 attacking 快照带 root');
    const hasXZ = snap && snap.root && (Math.abs(snap.root.x) > 1e-6 || Math.abs(snap.root.z) > 1e-6);
    ok(hasXZ, 'B6 attacking 的 root 含水平分量（只补 y 的修法在这里会露馅）',
      snap && snap.root ? JSON.stringify(snap.root) : 'null');

    const ch = mkChar(0, 0, 0);
    ch.applyRootOffset(snap.root, 1);
    ok(near(ch.group.position.x, snap.root.x || 0) && near(ch.group.position.z, snap.root.z || 0),
      'B7 x / z 分量同样落地（不是只补 y）',
      `实际 x=${ch.group.position.x} z=${ch.group.position.z}`);
  }

  // ═══════════ C 三格不叠加 ═══════════
  group('C 一张卡取三帧不叠加');
  {
    const ch = mkChar(0, 0, 0);
    const probes = [0.0, 0.45, 1.0];
    const got = [];
    let gen = 0;
    for (const p of probes) {
      gen++;                                  // 每个时刻一次 seek
      ch.group.position.set(0, 0, 0);         // seek 落定后的位置（基线）
      const s = jumping.getPoseSnapshot(p);
      ch.applyPose(s);
      ch.applyRootOffset(s.root, gen);
      got.push(+(ch.group.position.y).toFixed(6));
    }
    ok(got[0] === 0 && near(got[1], 0.75) && got[2] === 0,
      'C1 三帧各自 = 该时刻 root（0 → 0.75 → 0），没有累积',
      JSON.stringify(got));
  }

  // ═══════════ D 互不干扰 ═══════════
  group('D root 与关节互不干扰');
  {
    const ch = mkChar(0, 0, 0);
    const snap = jumping.getPoseSnapshot(0.45);
    ch.applyPose(snap);
    const rBefore = ch.waistPivot.rotation.x;
    const legBefore = ch.rightLegPivot.rotation.x;
    ch.applyRootOffset(snap.root, 1);
    ok(ch.waistPivot.rotation.x === rBefore && ch.rightLegPivot.rotation.x === legBefore,
      'D1 applyRootOffset 不写关节 rotation（关节归 applyPose）');

    const ch2 = mkChar(1.5, 0.3, -2);
    ch2.applyPose(snap);
    ok(near(ch2.group.position.x, 1.5) && near(ch2.group.position.y, 0.3) && near(ch2.group.position.z, -2),
      'D2 applyPose 不写 group.position（位置归 seek / applyRootOffset）',
      `实际 ${ch2.group.position.x},${ch2.group.position.y},${ch2.group.position.z}`);

    const ch3 = mkChar(0, 0, 0);
    ch3.applyRootOffset({ y: 2.5 }, 1);
    ch3._resetPose();
    ok(near(ch3.group.position.y, 0), 'D3 _resetPose 收回 root 偏移', `实际 ${ch3.group.position.y}`);
    ok(ch3._rootBase === null, 'D4 收回后基线清空（不留可复用的陈旧基线）');
  }
} catch (e) {
  for (const l of lines) console.log(l);
  console.log('');
  console.log(`P-root-render：崩溃于第 ${pass + fail + 1} 条断言 —— ${e && e.message ? e.message : e}`);
  console.log('  判据崩溃 ≠ 判据报红：崩溃说明后续断言没跑，读数不可信。');
  process.exit(1);
}

for (const l of lines) console.log(l);
console.log('');
console.log(`P-root-render：${pass} / ${pass + fail}${fail === 0 ? '　全绿' : `　${fail} 红`}`);
process.exit(fail === 0 ? 0 : 1);
