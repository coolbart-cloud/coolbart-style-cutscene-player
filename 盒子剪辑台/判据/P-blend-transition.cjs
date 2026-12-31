#!/usr/bin/env node
/**
 * P-blend-transition.cjs — W-12「过渡配置查表 + blend 覆盖通道」判据（第 13 轮）
 * ========================================================================
 * 守什么
 *   宏里 write 的 `blend=0.6` 必须真的改变这次动作切换的过渡时长。
 *
 * 为什么需要它（事故形状）
 *   cinematic.js 的动作预处理块原写 `_char._blender._manualDuration = action.blend`。
 *   v4 的 VoxelCharacter 没有 `_blender`（旧版 TransitionBlender 也没有 `_manualDuration`
 *   字段），整个 if 恒假 ⇒ blend 静默丢失：不报错、不打日志、画面照常播。
 *   这类「接线写在代码里但恒不执行」的缺陷，只有行为断言能抓——
 *   读符号（有没有 `_blender` 这个名字）反而会误判成「接好了」。
 *
 * 断言的层次
 *   B0  旧通道确实不存在（`_blender` / `_manualDuration` 都是 undefined）——这是断线的前提，
 *       也是本判据的负向锚：若有人重新种回假对象，B0 立刻红，提醒「别再用符号冒充通道」。
 *   B1  blend 覆盖真的生效（基础层）：宏写 0.6 → 过渡时长 0.6，且 0.15s 后仍在过渡中。
 *       对照组（不写 blend）走查表的 0.10，0.15s 后过渡已结束 —— 同一段时间窗两种结果，
 *       证明读到的是「真实推进中的过渡」，不是某个字段被赋值。
 *   B2  不写 blend → 按状态对查表：idle→attacking 0.10（≠0.25）、idle→walking 0.30、
 *       sitting→idle 0.40；查表没覆盖的状态对才回落到角色基础值 0.25。
 *   B3  一次性语义：blend 只作用于本条动作事件，消费即清；下一条没写 blend 的动作回到
 *       查表值，不被上一次的手动值污染（`_blendDuration` 自身也不许被改写）。
 *   B4  叠层通道（waving/cheering/nodding/talking 是 social/emotion，走上半身叠层）：
 *       blend=0.5 → 叠层淡入时长 0.5，0.25s 时权重约 0.5；对照组走查表 0.15，0.25s 时已满权重。
 *   B5  断线守卫（唯一一条源码锚，标注 seam）：cinematic.js 必须调用 applyActionBlend，
 *       且不得再出现 `_blender` / `_manualDuration`。B1~B4 守运行时，这条守「谁把值送进去」——
 *       送不进来时运行时自己测不出来（这正是原事故的盲区）。
 *
 * 变异验证（B6 由人工执行，记录在 06-进度记录 第 13 轮）
 *   删掉 cinematic 的 applyActionBlend 调用 → B5 红；删掉 action-runtime 的
 *   resolveTransitionDuration 调用 → B1/B2/B4 红。两条都不动本判据。
 *
 * 离线可跑：VoxelCharacter / action-runtime 都是 ES 模块，Node 用 resolve 钩子把裸标识符
 * `three` 指到 vendor/three.module.js（与浏览器 importmap 同源），canvas 只替名字标签。
 * 不拉 server、不开浏览器、不占端口。
 *
 * 用法：node 判据/P-blend-transition.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');          // 盒子剪辑台/
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const THREE_URL = U('vendor/three.module.js');

// 浏览器用 importmap 把 `three` 指到 vendor；Node 用同一个文件，不做第二套实现。
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
});

// 最小 canvas 2D 替身：characters.js 造名字标签要它。替的是 DOM，不是动画算法。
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
  const { enterAction, tickAction, stopAction } = await import(U('js/actions/action-runtime.js'));
  const TC = await import(U('js/transition-config.js'));
  const { applyActionBlend, resolveTransitionDuration, PAIR_DURATIONS } = TC;

  const mk = () => new VoxelCharacter(new THREE.Scene(), 'hero');
  /** 推进 n 帧、每帧 dt 秒（tickAction 是真实逐帧通道，过渡在这里推进）。 */
  const advance = (ch, dt, n) => { for (let i = 0; i < n; i++) tickAction(ch, dt); };

  // ══════════ B0 · 旧通道确实不存在（断线前提 + 负向锚）══════════
  console.log('\n[B0] 旧通道（_blender / _manualDuration）不存在');
  {
    const ch = mk();
    ok(ch._blender === undefined,
      'B0a 角色实例没有 _blender（原 if 恒假的前提；若有人再种回假对象，本项即红）',
      'typeof=' + typeof ch._blender);
    ok(ch._manualDuration === undefined && ch._blendOverride === null,
      'B0b 没有 _manualDuration 死字段，取代它的是 _blendOverride（初值 null）',
      '_manualDuration=' + typeof ch._manualDuration + ' _blendOverride=' + ch._blendOverride);
    ok(!Object.prototype.hasOwnProperty.call(PAIR_DURATIONS, 'idle->nonsense'),
      'B0c 查表里不存在凭空编的状态对（表是显式配置，不是任意键都命中）');
  }

  // ══════════ B1 · blend 覆盖真的改变过渡（基础层）═════════
  console.log('\n[B1] blend=0.6 让过渡时长真的变 0.6（基础层 attacking）');
  {
    const withBlend = mk();
    applyActionBlend(withBlend, { blend: 0.6 });
    enterAction(withBlend, 'attacking');
    ok(near(withBlend._sm.transition && withBlend._sm.transition.duration, 0.6),
      'B1a blend=0.6 → _sm.transition.duration = 0.6',
      '实际 ' + (withBlend._sm.transition && withBlend._sm.transition.duration));
    ok(withBlend._blendOverride === null,
      'B1b 覆盖位被动作入口消费即清（不常驻）',
      '实际 ' + withBlend._blendOverride);

    // 行为面：0.15s 后过渡仍在推进（0.15 < 0.6），权重进度约 0.25
    advance(withBlend, 0.05, 3);
    ok(!!withBlend._sm.transition,
      'B1c 0.15s 时仍在过渡中（blend=0.6 的时间轴上只走了 1/4）',
      'transition=' + JSON.stringify(withBlend._sm.transition && { t: withBlend._sm.transition.t, d: withBlend._sm.transition.duration }));

    // 对照组：不写 blend ⇒ 查表 idle→attacking = 0.10，同样的 0.15s 已经结束
    const plain = mk();
    enterAction(plain, 'attacking');
    ok(near(plain._sm.transition && plain._sm.transition.duration, 0.10),
      'B1d 对照组不写 blend → 走查表 idle→attacking = 0.10（不是 0.25 也不是 0.6）',
      '实际 ' + (plain._sm.transition && plain._sm.transition.duration));
    advance(plain, 0.05, 3);
    ok(plain._sm.transition === null,
      'B1e 对照组 0.15s 时过渡已结束（与 B1c 同窗不同结果 = 判据区分的是真实推进）',
      'transition=' + JSON.stringify(plain._sm.transition));
  }

  // ══════════ B2 · 不写 blend → 按状态对查表 ══════════
  console.log('\n[B2] 无 blend 时的查表值（不是恒 0.25）');
  {
    const cases = [
      ['idle', 'walking', 0.30],
      ['idle', 'attacking', 0.10],
      ['sitting', 'idle', 0.40],
      ['idle', 'hit', 0.06],
    ];
    for (const [from, to, expect] of cases) {
      const ch = mk();
      if (from !== 'idle') enterAction(ch, from);          // 先站到 from 状态
      enterAction(ch, to);
      // idle→idle 的收尾兜底会覆盖 transition，此时改看 _sm.transition 是否还在推进
      ok(near(ch._sm.transition && ch._sm.transition.duration, expect),
        'B2 ' + from + '→' + to + ' = ' + expect + 's（查表）',
        '实际 ' + (ch._sm.transition && ch._sm.transition.duration));
    }
    // 表外状态对 → 回落角色基础值（0.25），且基础值本身不被改写
    const ch = mk();
    enterAction(ch, 'throwing');
    ok(near(ch._sm.transition && ch._sm.transition.duration, 0.25),
      'B2e 表外状态对（idle→throwing）回落角色基础值 0.25',
      '实际 ' + (ch._sm.transition && ch._sm.transition.duration));
    ok(near(ch._blendDuration, 0.25),
      'B2f 角色基础值 _blendDuration 未被查表/覆盖改写',
      '实际 ' + ch._blendDuration);
    // 查表方向性：进入/退出可以不同值
    ok(TC.durationFor('idle', 'waving') === 0.15 && TC.durationFor('waving', 'idle') === 0.20,
      'B2g 同一对状态进入/退出各自取值（0.15 / 0.20，方向性来自显式两键）',
      JSON.stringify([TC.durationFor('idle', 'waving'), TC.durationFor('waving', 'idle')]));
    ok(resolveTransitionDuration('a', 'b', null, 0.33) === 0.33
      && resolveTransitionDuration('idle', 'walking', null, 0.33) === 0.30,
      'B2h 优先级：查表命中优先于角色基础值（0.30 而不是 0.33）');
  }

  // ══════════ B3 · 一次性覆盖（不污染后续动作）═════════
  console.log('\n[B3] blend 只作用于本条事件（一次性）');
  {
    const ch = mk();
    applyActionBlend(ch, { blend: 0.6 });
    enterAction(ch, 'attacking', { duration: 0.1 });    // 消费 0.6（短时长便于收尾）
    advance(ch, 0.05, 4);                               // 【第 17 轮 W-14】播完收尾（_sm.base 翻 idle）。
                                                        // 原场景「未播完即切 walking」现在是 at_end
                                                        // crossfade 语义（过渡=剩余时间，见 P-transition-mode
                                                        // M3a），测「不继承」改在收尾后的正常切换上测。
    enterAction(ch, 'walking');                         // 本条没写 blend
    ok(near(ch._sm.transition && ch._sm.transition.duration, 0.30),
      'B3a 下一条没写 blend 的动作不继承 0.6（收尾后走 idle→walking 查表 0.30）',
      '实际 ' + (ch._sm.transition && ch._sm.transition.duration));

    // 显式「清空」语义：没有 blend 的事件必须把槽位写 null，否则会继承上一条
    const ch2 = mk();
    applyActionBlend(ch2, { blend: 0.9 });
    applyActionBlend(ch2, { type: 'character_wave' });  // 无 blend 字段
    ok(ch2._blendOverride === null,
      'B3b 无 blend 的事件把覆盖位写 null（不是留着上一条的 0.9）',
      '实际 ' + ch2._blendOverride);

    // stopAction 也是「动作→idle」切换，走查表，blend 同样可覆盖
    const ch3 = mk();
    enterAction(ch3, 'attacking');
    stopAction(ch3);
    ok(near(ch3._sm.transition && ch3._sm.transition.duration, 0.25),
      'B3c stopAction 的 attacking→idle 走查表 0.25',
      '实际 ' + (ch3._sm.transition && ch3._sm.transition.duration));
    const ch4 = mk();
    enterAction(ch4, 'attacking');
    stopAction(ch4, { blend: 0.45 });
    ok(near(ch4._sm.transition && ch4._sm.transition.duration, 0.45),
      'B3d stopAction({blend:0.45}) 覆盖查表值',
      '实际 ' + (ch4._sm.transition && ch4._sm.transition.duration));
  }

  // ══════════ B4 · 叠层通道（social/emotion 走上半身叠层）══════════
  console.log('\n[B4] 叠层动作（waving）的 blend 也生效');
  {
    const withBlend = mk();
    applyActionBlend(withBlend, { blend: 0.5 });
    enterAction(withBlend, 'waving');
    ok(near(withBlend._sm.overlayFadeDuration, 0.5),
      'B4a blend=0.5 → 叠层淡入时长 0.5',
      '实际 ' + withBlend._sm.overlayFadeDuration);
    advance(withBlend, 0.05, 5);                        // 0.25s = 半个 0.5
    ok(near(withBlend._sm.overlayWeight, 0.5, 0.02),
      'B4b 0.25s 时叠层权重约 0.5（半个淡入，真实插值）',
      '实际 ' + withBlend._sm.overlayWeight);

    const plain = mk();
    enterAction(plain, 'waving');
    ok(near(plain._sm.overlayFadeDuration, 0.15),
      'B4c 对照组不写 blend → 查表 idle→waving = 0.15',
      '实际 ' + plain._sm.overlayFadeDuration);
    advance(plain, 0.05, 5);
    ok(near(plain._sm.overlayWeight, 1, 0.02),
      'B4d 对照组 0.25s 时叠层权重已满 1（0.15 的淡入早就走完）',
      '实际 ' + plain._sm.overlayWeight);
    ok(near(plain._overlayBlendDuration, 0.2),
      'B4e 角色级 _overlayBlendDuration 未被本次覆盖改写（仍是 0.2）',
      '实际 ' + plain._overlayBlendDuration);
  }

  // ══════════ B5 · 断线守卫：cinematic 把 blend 送进覆盖位 ══════════
  console.log('\n[B5] cinematic 的接线（seam 守卫）');
  {
    // 只扫「活代码」：注释里必须允许出现 _blender（讲清事故要靠它），
    // 但可执行代码里不许再有这个假通道。因此先剥注释再匹配。
    const stripComments = (s) => s
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/).map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const src = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8'));
    ok(/applyActionBlend\s*\(\s*_char\s*,\s*action\s*\)/.test(src),
      'B5a cinematic 的 character_* 预处理调 applyActionBlend(_char, action)');
    ok(!/_blender|_manualDuration/.test(src),
      'B5b cinematic 的活代码不再出现 _blender / _manualDuration（假通道不留残迹）');
    const rt = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'actions', 'action-runtime.js'), 'utf8'));
    ok(/resolveTransitionDuration\s*\(/.test(rt) && /takeBlendOverride\s*\(/.test(rt),
      'B5c action-runtime 的动作入口消费覆盖位并走查表（基础层/叠层/停止三处同源）');
  }

  // ══════════ B6 · 同一断线的第二入口：剪辑台预览 previewTriggerAction ══════════
  // 第 13 轮补：cinematic 修完后复扫全仓（含 *.html）才发现 cut-player.html 的预览触发
  //   函数里还有一句同款 `char._blender._manualDuration = node.blend` —— 恒假死代码。
  //   Agent 首轮只 grep 了 js/ 目录，漏了 html 内联脚本；这条断言就是那次的防回退锁。
  console.log('\n[B6] 剪辑台预览入口（cut-player.html，第二断点）');
  {
    const stripComments = (s) => s
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/).map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const html = stripComments(fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8'));
    ok(!/_blender\s*\)?\s*\S*_manualDuration|_blender\._manualDuration/.test(html),
      'B6a cut-player.html 活代码不再有 _blender._manualDuration 假通道');
    ok(/char\._blendOverride\s*=/.test(html),
      'B6b 预览入口 previewTriggerAction 写 _blendOverride（与 applyActionBlend 同口径）');
  }

  console.log('');
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  if (fail) console.log('红项：' + fails.join(' | '));
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  console.log('EXCEPTION ' + (e && e.stack || e));
  console.log('通过 ' + pass + ' / 失败 ' + (fail + 1));
  process.exit(3);
});
