#!/usr/bin/env node
/**
 * P-transition-mode.cjs — W-14「过渡 mode（at_end）+ curve 两列」判据（第 17 轮）
 * ========================================================================
 * 守什么
 *   旧目录 animation-engine 过渡配置的第 2/3 列（curve / mode）在 v4 真的生效：
 *   - curve：状态对缓动曲线查表（进入 one-shot easeOutCubic 快出、回收 easeOutSine、
 *     walking→running easeInOutCubic），tick 的 blend 插值按它取 ease；
 *   - mode（at_end）：旧 one-shot 未播完被新动作打断时，过渡时长 = 旧动作剩余时间
 *     （crossfade 到收尾，不打断——Godot AT_END 语义，旧目录 animation-engine:169/:184）。
 *
 * 为什么需要它（事故形状，与 P-blend-transition 同族）
 *   transition-config 第 13 轮建表时只搬了 duration 列，curve/mode 两列以「没有消费方」
 *   为由没搬。第 17 轮复查推翻该判断：applyEase 本就支持全套曲线名（只是被写死）；
 *   prompt 层（dynamic-prompt-engine:508）与 output-validator:723 一直在消费
 *   「引擎会 at_end」的假设——引擎不实现 = 承诺违约。只有行为断言能抓这种违约。
 *
 * 断言层次
 *   M0  前提：PAIR_CURVES 表存在且只收非默认曲线（默认值条目不入表 = 表是差异集）。
 *   M1  curve 纯函数：正向/反向键都命中；表外回落 easeInOutSine；null 安全。
 *   M2  curve 行为：transition.curve 真的进过渡对象；tick 半程的关节插值进度
 *       ≈ easeOutCubic(0.5)=0.875（若曲线没流到消费点，会是 easeInOutSine(0.5)=0.5）。
 *   M3  at_end 行为：未播完被切 → 时长=剩余时间（而非查表 0.25）；播完后切 → 查表；
 *       手动 blend 优先于 at_end（旧目录 :184 同序）；显式 stopAction 不被推迟（v4 语义
 *       收紧点，见判据头注释）；循环动作互切不触发。
 *   M4  回收曲线：waving→stopAction 的过渡 curve=easeOutSine（旧目录 :422 同源）。
 *   M5  回归守卫：idle→walking 的 duration/curve 不因本批改动漂移（W-12 行为基线）。
 *
 * 变异验证（人工执行，记录 06-进度记录 第 17 轮）
 *   删 enterBaseAction 的 atEndCrossfadeDuration 调用 → M3a/M3c 红；
 *   删 transition 构造的 curve 字段 → M2a/M2c/M4 红。均不动本判据。
 *
 * 离线可跑：与 P-blend-transition 同款（registerHooks 指 vendor three + canvas 替身）。
 * 用法：node 判据/P-transition-mode.cjs
 */
const path = require('node:path');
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
const near = (a, b, eps = 1e-6) => typeof a === 'number' && Math.abs(a - b) <= eps;

(async () => {
  const THREE = await import(THREE_URL);
  const { VoxelCharacter } = await import(U('js/characters.js'));
  const { enterAction, tickAction, stopAction } = await import(U('js/actions/action-runtime.js'));
  const TC = await import(U('js/transition-config.js'));
  const { applyActionBlend, resolveTransitionCurve, PAIR_CURVES } = TC;

  const mk = () => new VoxelCharacter(new THREE.Scene(), 'hero');
  const advance = (ch, dt, n) => { for (let i = 0; i < n; i++) tickAction(ch, dt); };

  // ══════════ M0 · 前提 ══════════
  console.log('\n[M0] PAIR_CURVES 表前提');
  {
    const n = Object.keys(PAIR_CURVES).length;
    ok(n >= 25,
      'M0a 曲线表非空（进入 12 + 回收 12 + walking->running = 25 条差异配置）',
      '实际 ' + n + ' 条');
    ok(!Object.values(PAIR_CURVES).includes('easeInOutSine'),
      'M0b 默认曲线不入表（表是差异集，不是全量复制——默认值由 resolveTransitionCurve 回落给出）');
    ok(!Object.prototype.hasOwnProperty.call(PAIR_CURVES, 'idle->bowing'),
      'M0c 旧目录配置值为默认 sine 的对（bowing/stretching）不入表（逐条对齐，不凭空加）');
  }

  // ══════════ M1 · curve 纯函数 ══════════
  console.log('\n[M1] resolveTransitionCurve 纯函数');
  {
    ok(resolveTransitionCurve('idle', 'attacking') === 'easeOutCubic',
      'M1a idle→attacking = easeOutCubic（快出：动作迅速到位）',
      '实际 ' + resolveTransitionCurve('idle', 'attacking'));
    ok(resolveTransitionCurve('attacking', 'idle') === 'easeOutSine',
      'M1b 反向键回收（attacking→idle = easeOutSine 自然回收）',
      '实际 ' + resolveTransitionCurve('attacking', 'idle'));
    ok(resolveTransitionCurve('walking', 'running') === 'easeInOutCubic',
      'M1c walking→running = easeInOutCubic（速度衔接重加减速）',
      '实际 ' + resolveTransitionCurve('walking', 'running'));
    ok(resolveTransitionCurve('sitting', 'standing') === 'easeInOutSine',
      'M1d 表外状态对回落默认 easeInOutSine',
      '实际 ' + resolveTransitionCurve('sitting', 'standing'));
    ok(resolveTransitionCurve(null, 'walking') === 'easeInOutSine'
      && resolveTransitionCurve('idle', '') === 'easeInOutSine',
      'M1e null/空参数安全回落（不抛错）');
  }

  // ══════════ M2 · curve 行为 ══════════
  console.log('\n[M2] curve 真的流到过渡插值（行为断言）');
  {
    const ch = mk();
    enterAction(ch, 'attacking');
    ok(ch._sm.transition && ch._sm.transition.curve === 'easeOutCubic',
      'M2a transition 对象携带查表曲线（idle→attacking → easeOutCubic）',
      '实际 ' + (ch._sm.transition && ch._sm.transition.curve));

    // 三步法测插值进度：基础层切换的 blend 语义是 from(rest 快照) → 模块本帧实时姿态，
    // e = applyEase(w, curve)。取三个角色同帧对比：
    //   pure：清掉 transition → 关节值 = 纯模块姿态（插值终点 P_mod）
    //   half：保留 transition 推进到 w=0.5 → 关节值 = from + (P_mod-from)*e
    //   from：transition.from 快照（起点）
    // 在多条轴里选 |P_mod - from| 最大者（attacking 各轴位移不同，蓄力段有些轴为 0），
    // 断言 e ≈ easeOutCubic(0.5)=0.875；若曲线没流到消费点（回落 sine）会是 0.5。
    const AXES = ['waistPivot', 'leftArmPivot', 'rightArmPivot', 'leftShoulderPivot',
      'rightShoulderPivot', 'leftForearmPivot', 'leftLegPivot', 'rightLegPivot'];
    const readJoint = (c, ax) => {
      const p = c[ax];
      if (!p) return null;
      // 腰的驱动轴是 y（attacking.js:85 口径），其余 x
      return ax === 'waistPivot' ? p.rotation.y : p.rotation.x;
    };
    const dur = ch._sm.transition.duration;                 // 0.10 查表
    const from = ch._sm.transition.from;

    const pure = mk();
    enterAction(pure, 'attacking');
    pure._sm.transition = null;                             // 跳过 blend → 纯模块姿态
    advance(pure, dur / 2, 1);

    const half = mk();
    enterAction(half, 'attacking');
    advance(half, dur / 2, 1);

    let best = null;
    for (const ax of AXES) {
      const f = from[ax] ? (ax === 'waistPivot' ? from[ax].rot.y : from[ax].rot.x) : null;
      const m = readJoint(half, ax), t = readJoint(pure, ax);
      if (f === null || m === null || t === null) continue;
      const span = t - f;
      if (Math.abs(span) > (best ? Math.abs(best.span) : 1e-4)) best = { ax, f, m, span };
    }
    ok(!!best,
      'M2-pre attacking 蓄力段存在可测关节位移（快照字段名 = pivot 属性名）',
      best ? best.ax + ' span=' + best.span.toFixed(4) : '全部轴 span≈0');
    if (best) {
      const eActual = (best.m - best.f) / best.span;
      ok(near(eActual, 0.875, 0.05) && !near(eActual, 0.5, 0.05),
        'M2b ' + best.ax + ' 半程插值进度 ≈ 0.875（easeOutCubic(0.5)），不是 0.5（sine 未生效形状）',
        '实际进度 ' + eActual.toFixed(3));
    }
  }

  // ══════════ M3 · at_end 行为 ══════════
  console.log('\n[M3] at_end crossfade：打断未播完的 one-shot 时过渡 = 剩余时间');
  {
    // M3a：attacking(2s) 播 1s 后切 walking → duration ≈ 1.0（剩余），不是查表 0.25
    const ch = mk();
    enterAction(ch, 'attacking', { duration: 2 });
    advance(ch, 0.05, 20);                                  // 播 1.0s
    // 第46轮：attacking 已是数据动作（ctxField='act' ⇒ actElapsed/actDuration）。
    //   生产代码（characters.js / cut-player.html）统一读 actElapsed；
    //   attackElapsed 是手写版的历史字段名，全库已无生产消费方。
    ok(near(ch.actElapsed, 1.0, 0.02),
      'M3-pre 前置：actElapsed 真的推进到 1.0（模块逐帧累加；attacking 为数据动作，ctxField=act）',
      '实际 ' + ch.actElapsed);
    enterAction(ch, 'walking');
    ok(near(ch._sm.transition && ch._sm.transition.duration, 1.0, 0.02),
      'M3a 打断未播完 attacking(剩1s) → 过渡时长=剩余1.0s（at_end crossfade），不是查表 0.25',
      '实际 ' + (ch._sm.transition && ch._sm.transition.duration));

    // M3b 对照：播完之后再切 → 模块收尾已把 _sm.base 翻回 idle（attacking.js:106 收尾），
    // 新切换走 idle→walking 查表 0.30（比回落 0.25 更强的断言）
    const done = mk();
    enterAction(done, 'attacking', { duration: 0.3 });
    advance(done, 0.05, 10);                                // 播完 0.5s > 0.3s
    ok(done._sm.base === 'idle',
      'M3b-pre one-shot 收尾把 _sm.base 翻回 idle（收尾后无 at_end 残留）',
      '实际 ' + done._sm.base);
    enterAction(done, 'walking');
    ok(near(done._sm.transition && done._sm.transition.duration, 0.30),
      'M3b 旧动作已收尾 → 正常走 idle→walking 查表 0.30，at_end 不生效',
      '实际 ' + (done._sm.transition && done._sm.transition.duration));

    // M3c 手动 blend 优先于 at_end（旧目录 :184 优先级序）
    const manual = mk();
    enterAction(manual, 'attacking', { duration: 2 });
    advance(manual, 0.05, 20);
    applyActionBlend(manual, { blend: 0.15 });
    enterAction(manual, 'walking');
    ok(near(manual._sm.transition && manual._sm.transition.duration, 0.15),
      'M3c 写了 blend=0.15 的事件 → 手动值优先（不被 at_end 拉长到 1.0）',
      '实际 ' + (manual._sm.transition && manual._sm.transition.duration));

    // M3d 显式 stopAction 不被推迟（v4 语义收紧点：idle 走显式停止，立即回收）
    const stop = mk();
    enterAction(stop, 'attacking', { duration: 2 });
    advance(stop, 0.05, 20);
    stopAction(stop);
    ok(near(stop._sm.transition && stop._sm.transition.duration, 0.25),
      'M3d 显式停止（stopAction）→ 查表 attacking->idle 0.25 立即回收，不做 at_end 排队',
      '实际 ' + (stop._sm.transition && stop._sm.transition.duration));

    // M3e 循环动作互切不触发（prevBase 非 one-shot）
    const loop = mk();
    enterAction(loop, 'walking');
    advance(loop, 0.4, 10);
    enterAction(loop, 'running');
    ok(near(loop._sm.transition && loop._sm.transition.duration, 0.20),
      'M3e walking→running（循环互切）→ 查表 0.20，at_end 不触发',
      '实际 ' + (loop._sm.transition && loop._sm.transition.duration));
  }

  // ══════════ M4 · 回收曲线行为 ══════════
  console.log('\n[M4] stopAction 回收曲线查表');
  {
    // 注意：waving 是叠加层动作（social 类走 enterOverlayAction），stopAction 的
    // fromState 取 _sm.base（='idle'）——叠加层回收的 curve 查表属既有 fromState 语义
    // 范畴，本轮不动（缺口已记录）。base 类 one-shot 的回收曲线在此断言：
    const ch = mk();
    enterAction(ch, 'attacking');
    stopAction(ch);
    ok(ch._sm.transition && ch._sm.transition.curve === 'easeOutSine',
      'M4a attacking→显式停止的过渡 curve = easeOutSine（旧目录 :423 回收列同源）',
      '实际 ' + (ch._sm.transition && ch._sm.transition.curve));
    ok(near(ch._sm.transition && ch._sm.transition.duration, 0.25),
      'M4b attacking->idle 回收时长 0.25（W-12 时长列不回归）',
      '实际 ' + (ch._sm.transition && ch._sm.transition.duration));
  }

  // ══════════ M4c/d/e · 叠加层回收（第 18 轮 W-15）══════════
  console.log('\n[M4c/d/e] 叠加层（overlay）被显式停止也走查表回收');
  {
    // 此前缺口（第 17 轮登记）：stopAction fromState 取 _sm.base，waving 作 overlay 时
    // base=idle → 查表落空（duration 撞 0.2 兜底巧合、curve 走默认 easeInOutSine）。
    // W-15 修法：fromState 优先取 _sm.overlay。
    const ch = mk();
    enterAction(ch, 'waving');
    if (ch._sm.overlay !== 'waving') {
      ok(false, 'M4c-pre waving 作为 overlay 挂载（前置确认）', '实际 _sm.overlay=' + ch._sm.overlay);
    } else {
      stopAction(ch);
      ok(ch._sm.transition && ch._sm.transition.curve === 'easeOutSine',
        'M4c 叠加层 waving 被显式停止 → 回收曲线查表 easeOutSine（不再走默认 sine）',
        '实际 ' + (ch._sm.transition && ch._sm.transition.curve));
      ok(near(ch._sm.transition && ch._sm.transition.duration, 0.20),
        'M4d 叠加层 waving→idle 回收时长 0.20 来自查表（非兜底巧合）',
        '实际 ' + (ch._sm.transition && ch._sm.transition.duration));
      // M4f：waving->idle 表值 0.20 与兜底 0.2 重合，区分不出查表与兜底——
      // 用 nodding->idle=0.15（表值≠兜底 0.2）做可证伪断言。
      const ch3 = mk();
      enterAction(ch3, 'nodding');
      stopAction(ch3);
      ok(near(ch3._sm.transition && ch3._sm.transition.duration, 0.15),
        'M4f 叠加层 nodding→idle 回收时长 0.15（表值≠兜底 0.2，证明查表真实生效）',
        '实际 ' + (ch3._sm.transition && ch3._sm.transition.duration));
      // 对照：base 层 one-shot 的回收不被本次改动破坏（M4a 语义）
      const ch2 = mk();
      enterAction(ch2, 'attacking');
      stopAction(ch2);
      ok(near(ch2._sm.transition && ch2._sm.transition.duration, 0.25)
        && ch2._sm.transition.curve === 'easeOutSine',
        'M4e base 层 attacking→stop 回收不变（0.25 + easeOutSine，M4a 不回归）',
        '实际 d=' + (ch2._sm.transition && ch2._sm.transition.duration)
        + ' c=' + (ch2._sm.transition && ch2._sm.transition.curve));
    }
  }

  // ══════════ M5 · 回归守卫 ══════════
  console.log('\n[M5] 基线不漂移');
  {
    const ch = mk();
    enterAction(ch, 'walking');
    ok(near(ch._sm.transition && ch._sm.transition.duration, 0.30)
      && ch._sm.transition.curve === 'easeInOutSine',
      'M5a idle→walking 基线：0.30s + 默认曲线（W-12 行为不受 W-14 影响）',
      '实际 ' + (ch._sm.transition && ch._sm.transition.duration + '/' + ch._sm.transition.curve));
  }

  console.log('\n══════════════════════════════');
  console.log(`通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('判据执行异常：', e); process.exit(1); });
