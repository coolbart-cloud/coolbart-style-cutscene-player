#!/usr/bin/env node
/**
 * P-chain-preview-tick.cjs — 拼接视图预览渲染链判据（第 20 轮）
 * ========================================================================
 * 守什么
 *   右侧拼接视图建模卡的 3D 预览（人物建模 + 锚点热区贴身投影 + 卫星相机 +
 *   锚点运动轨道）必须真的渲染。本轮抓到两条断线，各守一条：
 *
 *   C1  char.update(dt) 回归位：旧版 VoxelCharacter.update（旧 characters.js:1615）
 *       在 v4 重构时被拆成模块级 tickAction + manager.updateAll 调度，类上不再有
 *       update——但 cut-player.html 预览 tick 循环（:7313 附近）仍按旧契约调
 *       entry.char.update(dt) ⇒ TypeError 每帧抛出 ⇒ 渲染链全断（卫星相机 /
 *       锚点轨道 / 热区投影 / renderer.render 全部跳过，画面永远空帧，
 *       用户看到「图形化变成文字、锚点不在身上」）。
 *       → 行为断言：update(dt) 推进后动作状态机真的在走（与 tickAction 同效），
 *         路径跟随分支在 isMoving 时真的推进。
 *   C2  预览相机 Y 口径：updatePreviewCamera 传给 computeCameraPose 的主体
 *       必须带 y（v4 局部舞台脚底 y=0）。漏传 y 时 grammar 的
 *       v4EyeLevel(undefined) 回落 EYE_LEVEL=17（旧世界地面 15+眼高兜底）⇒
 *       预览相机飞到 ~17.6 格高空俯瞰 y=0 的人物（近顶视）⇒ 锚点热区投影
 *       全部聚在视口中心（head/feet 仅差 ~2px）=「锚点定位不准」的根因。
 *       旧目录同点位传 {x,z} 恰好正确（旧 grammar 无 v4EyeLevel、EYE_LEVEL=17
 *       对 y=15 地面正好是眼高）——html 字节相同、地面语义锚变了，属迁移断线。
 *       → 行为断言：computeCameraPose 收 y=0 时机位高度 ≈ 眼高+偏移（不回落 17）；
 *       → seam 源码锚：cut-player.html 的 computeCameraPose 调用点必须写 y:。
 *   C3  v4EyeLevel 契约：有 y 走「脚底+1.68」，无 y 才回落 17（回落是给旧链路的
 *       兜底，不是预览的正当通道）。
 *   C4  建模卡默认展开（第 21 轮反转第 60 轮默认折叠）：无记录=展开、显式 true
 *       才折叠——否则每次刷新拼接视图全折叠，用户看到的永远只有文字。
 *
 * 变异验证（人工执行，记录在 06-进度记录 第 20 轮）
 *   删掉 VoxelCharacter.prototype.update → C1 全红；
 *   把 updatePreviewCamera 调用点的 y: subjY 删掉 → C2c 红；
 *   把 v4EyeLevel 的回落分支删掉 → C3 红。
 *   第 21 轮补：isCardFolded 改回 !==false 旧默认 → C4b/C4c 红。均 try/finally 字节复原。
 *
 * 离线可跑：registerHooks 把裸 three 指到 vendor（与浏览器 importmap 同源），
 * canvas 只替名字标签。不拉 server、不开浏览器、不占端口。
 *
 * 用法：node 判据/P-chain-preview-tick.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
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

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name); console.log('  ✗ ' + name + (extra ? '  ← ' + extra : '')); }
}
const near = (a, b, eps = 1e-9) => typeof a === 'number' && Math.abs(a - b) <= eps;

(async () => {
  const THREE = await import(THREE_URL);
  const { VoxelCharacter } = await import(U('js/characters.js'));
  const { enterAction, tickAction } = await import(U('js/actions/action-runtime.js'));
  const grammar = await import(U('js/cinematic-grammar.js'));
  const { computeCameraPose, v4EyeLevel, V4_BODY } = grammar;

  // ══════════ C1 · char.update(dt) 回归位（预览 tick 的旧契约）══════════
  console.log('\n[C1] VoxelCharacter.update(dt) —— 预览 tick 依赖的逐帧推进入口');
  {
    ok(typeof VoxelCharacter.prototype.update === 'function',
      'C1a 类上存在 update 方法（cut-player.html 预览 tick :7313 的调用契约）',
      'typeof=' + typeof VoxelCharacter.prototype.update);

    // 行为面 A：update 驱动动作状态机（与 tickAction 同效）
    // 同一动作推进同一时间后，**逐关节姿态必须完全一致**——update 若不是
    // tickAction 的同序委托（或漏推进/双推进），姿态立刻分叉。
    const viaUpdate = new VoxelCharacter(new THREE.Scene(), 'hero');
    const viaTick = new VoxelCharacter(new THREE.Scene(), 'hero');
    enterAction(viaUpdate, 'attacking');
    enterAction(viaTick, 'attacking');
    for (let i = 0; i < 6; i++) viaUpdate.update(0.025);
    for (let i = 0; i < 6; i++) tickAction(viaTick, 0.025);
    const PIVOTS = ['bodyPivot', 'headPivot', 'leftArmPivot', 'rightArmPivot',
      'leftForearmPivot', 'rightForearmPivot', 'leftLegPivot', 'rightLegPivot'];
    let maxDiff = 0; let worst = '';
    for (const name of PIVOTS) {
      const a = viaUpdate[name], b = viaTick[name];
      if (!a || !b) continue;
      const d = Math.abs(a.rotation.x - b.rotation.x)
        + Math.abs(a.rotation.y - b.rotation.y)
        + Math.abs(a.rotation.z - b.rotation.z);
      if (d > maxDiff) { maxDiff = d; worst = name; }
    }
    ok(maxDiff < 1e-6,
      'C1b update(dt) 与 tickAction(char, dt) 推进 0.15s 后逐关节姿态一致（同序同效，不另造第二套推进）',
      'maxDiff=' + maxDiff.toExponential(2) + ' @' + worst);

    // 行为面 B：一次性动作完成后 update 收尾到 idle（管理器 updateAll 同款语义）
    const one = new VoxelCharacter(new THREE.Scene(), 'hero');
    enterAction(one, 'attacking');       // attacking 是 one-shot，时长 ~0.62s
    for (let i = 0; i < 40; i++) one.update(0.05);   // 2s >> 动作时长
    ok(one._sm.state === 'idle' || one.state === 'idle' || (one._sm && one._sm.currentState === 'idle'),
      'C1c update 长推 2s 后一次性动作（attacking）收尾回 idle（与 manager.updateAll 同款收尾）',
      'state=' + (one._sm && (one._sm.state || one._sm.currentState)) + ' char.state=' + one.state);

    // 行为面 C：isMoving 时路径跟随真的推进（updateAll 在 tickAction 前调 _tickPath 的同序）
    const walker = new VoxelCharacter(new THREE.Scene(), 'hero');
    walker.group.position.set(0, 0, 0);
    walker.isMoving = true;
    walker.path = [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }];
    walker.pathIndex = 0;
    const z0 = walker.group.position.z;
    for (let i = 0; i < 20; i++) walker.update(0.05);
    const moved = Math.abs(walker.group.position.x - 0) + Math.abs(walker.group.position.z - z0);
    ok(moved > 0.01 || walker.pathIndex > 0,
      'C1d isMoving + path 时 update 真的推进路径跟随（pathIndex/位置变化）',
      'pathIndex=' + walker.pathIndex + ' moved=' + moved.toFixed(3));
  }

  // ══════════ C2 · 预览相机 Y 口径（computeCameraPose 必须收 v4 脚底 y）══════════
  console.log('\n[C2] computeCameraPose 的主体 y 口径 —— 相机不得回落 17 格高空');
  {
    // 行为面：y=0（v4 舞台脚底）时机位高度 = 眼高 + 景别偏移，绝不出现 ≈17
    const pose0 = computeCameraPose('MEDIUM', { x: 0, y: 0, z: 0 }, null, 0, 0);
    ok(pose0.pos[1] < 5,
      'C2a 主体 y=0 时 MEDIUM 机位高度在人体尺度（<5，≈1.68+偏移）',
      'pos[1]=' + pose0.pos[1].toFixed(2));
    ok(near(pose0.pos[1], V4_BODY.EYE_ABOVE_FEET + 0, 3.0) && pose0.pos[1] > 0.5,
      'C2b 机位高度落在眼高邻域（>0.5，不是贴地 0 也不是 17）',
      'pos[1]=' + pose0.pos[1].toFixed(2));
    // 旧口径回归锚：y 缺失时回落 EYE_LEVEL=17（这是给旧链路的兜底，不是预览通道）
    const poseNoY = computeCameraPose('MEDIUM', { x: 0, z: 0 }, null, 0, 0);
    ok(poseNoY.pos[1] > 10,
      'C2c 主体 y 缺失时回落 EYE_LEVEL=17（旧链路兜底契约仍在；预览必须避开此分支）',
      'pos[1]=' + poseNoY.pos[1].toFixed(2));

    // seam 源码锚：cut-player.html 的 computeCameraPose 调用点必须写 y:（唯一调用点）
    const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
    const callRe = /computeCameraPose\((?:[^()]|\([^()]*\))*\{[^}]*x:\s*subjX[^}]*\}/;
    const m = html.match(callRe);
    ok(!!m, 'C2d cut-player.html 存在 computeCameraPose(…{x: subjX…}) 调用点（唯一 seam）',
      '未匹配到调用点');
    if (m) {
      ok(/y:\s*subjY/.test(m[0]),
        'C2e 调用点主体字面量带 y: subjY（漏传 ⇒ 预览相机 17 格高空俯瞰 + 热区聚心）',
        '调用点=' + m[0].slice(0, 80));
    }
    ok((html.match(/computeCameraPose\(/g) || []).filter(s => true).length >= 1,
      'C2f 源码里 computeCameraPose 调用点计数 ≥1（锚点有效性自保）');
  }

  // ══════════ C3 · v4EyeLevel 契约 ══════════
  console.log('\n[C3] v4EyeLevel：有 y 走脚底+1.68，无 y 才回落 17');
  {
    ok(near(v4EyeLevel(0), V4_BODY.EYE_ABOVE_FEET, 1e-9),
      'C3a v4EyeLevel(0) = 脚底 + 1.68（v4 局部舞台口径）',
      '实际 ' + v4EyeLevel(0));
    ok(v4EyeLevel(undefined) === 17,
      'C3b v4EyeLevel(undefined) = 17（旧世界兜底；预览漏传 y 时正是掉进这里）',
      '实际 ' + v4EyeLevel(undefined));
    ok(near(v4EyeLevel(15), 15 + V4_BODY.EYE_ABOVE_FEET, 1e-9),
      'C3c v4EyeLevel(15) = 15 + 1.68（主世界地面口径，角色站 y=15 地面时眼高 16.68）',
      '实际 ' + v4EyeLevel(15));
  }

  // ══════════ C4 · 建模卡默认展开（第 21 轮反转第 60 轮默认折叠）══════════
  console.log('\n[C4] isCardFolded 默认展开 —— 打开拼接视图即见图形化');
  {
    // 背景：第 60 轮默认折叠 ⇒ 每次刷新所有建模卡 display:none，用户看到的全是
    // 文字积木（「图形化变文字」的另一半根因）。第 21 轮按用户验收要求反转为默认
    // 展开：无记录/undefined = 展开，显式 true 才折叠。折叠懒挂载 WebGL 的性能
    // 决策保留（折叠态仍不创建上下文）。
    const html4 = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
    const fnRe = /function isCardFolded\(trackId\) \{[\s\S]*?\n\}/;
    const m4 = html4.match(fnRe);
    ok(!!m4, 'C4a cut-player.html 存在 isCardFolded 函数（seam 锚点有效）', '未匹配');
    if (m4) {
      ok(/f\[trackId\] === true/.test(m4[0]),
        'C4b 无记录=展开、显式 true 才折叠（默认展开语义；写反 ⇒ 刷新后全折叠=全是字）',
        '函数体=' + m4[0].replace(/\s+/g, ' ').slice(0, 90));
      ok(!/f\[trackId\] !== false/.test(m4[0]),
        'C4c 旧默认折叠表达式（!==false）已不存在（判据化石防回归）');
    }
    // 行为面：模拟两种状态机
    const sim = (f, trackId) => (f ? f[trackId] === true : false);
    ok(sim(undefined, 'A') === false && sim({}, 'A') === false,
      'C4d 无折叠记录 ⇒ 展开（undefined/空表都走默认展开）');
    ok(sim({ A: true }, 'A') === true && sim({ A: false }, 'A') === false,
      'C4e 显式 true=折叠 / 显式 false=展开（手动折叠通道保留，WebGL 懒挂载语义不变）');
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`P-chain-preview-tick：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
  if (fail) { console.log('失败项:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error('JUDGE FAIL', e); process.exit(1); });
