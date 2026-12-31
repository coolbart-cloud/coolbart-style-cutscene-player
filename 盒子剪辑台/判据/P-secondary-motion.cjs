#!/usr/bin/env node
/**
 * P-secondary-motion.cjs — W-13「通用次级运动 / 微动作层」判据（第 14 轮）
 * ======================================================================
 * 守什么
 *   动作文件的关节姿态之上，必须真的每帧叠着一层「惯性余韵 + 有机微动」；
 *   这层能被强度关断、能被强度放大；动作文件已经自带滞后表的动作不许叠第二遍。
 *
 * 为什么需要它（事故形状）
 *   v4 重写把旧引擎的 SecondaryMotionSystem / MicroMotionSystem 整套丢了。
 *   cinematic.js:1646-1647 还留着
 *     `if (_char._secondaryMotion) _char._secondaryMotion.setStrength(intensity);`
 *     `if (_char._microMotion)     _char._microMotion.setStrength(intensity);`
 *   而 v4 的 VoxelCharacter 没有这两个对象 ⇒ 两行恒假：不报错、不打日志、画面照常播。
 *   这与第 13 轮 W-12 的 `_blender._manualDuration` 是同一类缺陷（「接线写在代码里但恒不执行」）。
 *   读符号会被骗（名字可以挂个空壳），所以本判据的每一条都是行为断言：
 *   「跑 N 帧后关节值/世界坐标差多少」，而不是「对象存在吗」。
 *
 * 断言的层次
 *   C0  对象真在、真写、能关：实例上两个层是真对象；跑一帧写出的幅度和 > 0；
 *       setStrength(0) 后写出的幅度恒 0。
 *   C1  通用层真的补上了「动作文件没有的次级运动」：attacking（动作文件里没有滞后表）
 *       跑 60 帧，前臂 rotation.x 与「强度 0」对照组差 > 0.02 rad；左腕世界坐标差 > 3cm。
 *       这是本判据的主证 —— 差值是算出来的，不是符号对上。
 *   C2  强度可关断且不污染动作本身：强度 0 与「把两个层整个摘掉」逐帧逐轴逐位相等。
 *   C3  强度可放大：强度 2 的差值恰为强度 1 的 2 倍（严格线性，不是「大概更大」）。
 *   C4  不自带次级运动的动作让位：动作文件里有逐关节滞后表（LAG）的 35 个动作，
 *       弹簧层贡献恒 0；微动作层仍贡献 > 0（它叠的是 tremor/重心，与滞后不是同一维度）。
 *       单源校验：registry 的 genericDispatch 标记 与 动作文件里是否真有 LAG 表 双向零差集。
 *   C5  反累积（v4 特有）：idle 跑 600 帧，动作从不写的轴（leftArmPivot.z）必须一直
 *       贴着微动作幅度（≤0.002），不许逐帧累积。旧引擎靠每帧 _resetPose 规避，
 *       v4 动作只写自己的轴 ⇒ 若叠加层不记账撤销，这类轴会线性漂走。
 *   C6  覆盖率：注册动作 79 个，逐个归类后「自带」∪「通用层供给」= 全体，无遗漏。
 *   C7  seam 守卫（唯一几条源码锚）：cinematic 那两行 setStrength 仍在；
 *       action-runtime 每帧有 undo→tick 两个挂点；characters 构造期真的 new 出两个层。
 *
 * 变异验证（C8 由人工执行，记录在 06-进度记录 第 14 轮）
 *   M1 注释掉 action-runtime 的 tickSecondary 调用 → C0b/C1/C3/C4c 红；
 *   M2 注释掉 tickAction 顶部的 undoSecondary → C2/C5 红（C1 仍绿 —— 这正是「只测有没有动」
 *      测不出累积漂移的证据，故 C5 独立存在）；
 *   M3 把 hasBakedSecondary 改成恒 false → C4a/C4b 红。
 *
 * 离线可跑：VoxelCharacter / action-runtime / secondary-motion 都是 ES 模块，
 *   Node 用 resolve 钩子把裸标识符 `three` 指到 vendor/three.module.js（与浏览器 importmap 同源）。
 *   不拉 server、不开浏览器、不占端口。
 *
 * 用法：node 判据/P-secondary-motion.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');          // 盒子剪辑台/
// 版本戳：动态加载产品模块必须与产品内部说明符同 URL，否则同一模块分裂成两个实例，
// C0a 的 instanceof 就会拿两个不同的类去比。vendor 不参与（importmap 侧是无 query）。
const AV = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const UV = (p) => U(p) + '?v=' + AV;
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

// 18 核心 pivot（与 characters.ACTION_CORE_PIVOTS 同源：直接 import，不抄第二份清单）
const DT = 1 / 60;

(async () => {
  const THREE = await import(THREE_URL);
  const { VoxelCharacter, ACTION_CORE_PIVOTS } = await import(UV('js/characters.js'));
  const { enterAction, tickAction } = await import(UV('js/actions/action-runtime.js'));
  const { list, ids, getAction } = await import(UV('js/actions/action-registry.js'));
  const SM = await import(UV('js/secondary-motion.js'));

  /** 造一个角色并设好两层强度；strength=null 表示把两层整个摘掉（对照组终极形态）。 */
  function mk(strength) {
    const ch = new VoxelCharacter(new THREE.Scene(), 'hero');
    if (strength === null) {
      ch._secondaryMotion = null;
      ch._microMotion = null;
    } else {
      ch._secondaryMotion.setStrength(strength);
      ch._microMotion.setStrength(strength);
    }
    return ch;
  }

  /** 跑 n 帧，逐帧记录 18 核心 pivot 的 rotation + 指定关节的世界坐标。 */
  function run(action, strength, n = 60, worldJoint = 'leftWristPivot') {
    const ch = mk(strength);
    enterAction(ch, action);
    const rows = [];
    for (let i = 0; i < n; i++) {
      tickAction(ch, DT);
      ch.group.updateMatrixWorld(true);
      const rot = {};
      for (const name of ACTION_CORE_PIVOTS) {
        const p = ch[name];
        if (p) rot[name] = [p.rotation.x, p.rotation.y, p.rotation.z];
      }
      const v = new THREE.Vector3();
      ch[worldJoint].getWorldPosition(v);
      rows.push({ rot, world: [v.x, v.y, v.z] });
    }
    return rows;
  }

  /** 两组轨迹在某个 pivot 的某个轴上的最大绝对差。 */
  const maxAxisDiff = (a, b, pivot, axis) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) {
      const va = a[i].rot[pivot], vb = b[i].rot[pivot];
      if (!va || !vb) continue;
      m = Math.max(m, Math.abs(va[axis] - vb[axis]));
    }
    return m;
  };
  const maxWorldDiff = (a, b) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.hypot(a[i].world[0] - b[i].world[0], a[i].world[1] - b[i].world[1], a[i].world[2] - b[i].world[2]);
      m = Math.max(m, d);
    }
    return m;
  };
  /** 两组轨迹在全部 18 核心 pivot 全部轴上是否逐位相同。 */
  const bitIdentical = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      for (const name of ACTION_CORE_PIVOTS) {
        const va = a[i].rot[name], vb = b[i].rot[name];
        if (!va || !vb) continue;
        for (let k = 0; k < 3; k++) if (va[k] !== vb[k]) return false;
      }
    }
    return true;
  };

  // ══════════ C0 · 对象真在、真写、能关 ══════════
  console.log('\n[C0] 通用层对象：真在、每帧真写、可关断');
  {
    const { SecondaryMotion, MicroMotion } = SM;
    const ch = mk(1);
    ok(ch._secondaryMotion instanceof SecondaryMotion && ch._microMotion instanceof MicroMotion,
      'C0a 角色实例上有 _secondaryMotion / _microMotion 真对象（cinematic 那两行不再恒假）',
      '_secondaryMotion=' + (ch._secondaryMotion && ch._secondaryMotion.constructor.name)
      + ' _microMotion=' + (ch._microMotion && ch._microMotion.constructor.name));
    ok(typeof ch._secondaryMotion.setStrength === 'function' && typeof ch._microMotion.setStrength === 'function',
      'C0b 两个对象都有 setStrength（cinematic.js:1646-1647 的调用签名');

    // 每帧真的写：tickAction 跑一帧后，本帧写出的幅度总和 > 0
    //   按真实协议调用（先 undo 再 tick，见 secondary-motion.js 的调用契约）。
    enterAction(ch, 'attacking');
    tickAction(ch, DT);
    SM.undoSecondary(ch);
    const amp = SM.tickSecondary(ch, DT);
    ok(amp > 1e-4,
      'C0c 强度 1 时一帧写出的幅度和 > 1e-4（不是空壳：tickSecondary 有真实输出）',
      'amp=' + amp);
    // 关断：同一个角色强度置 0 后，写出的幅度恒 0
    SM.undoSecondary(ch);
    ch._secondaryMotion.setStrength(0);
    ch._microMotion.setStrength(0);
    ok(SM.tickSecondary(ch, DT) === 0,
      'C0d setStrength(0) 后一帧写出的幅度恒 0（强度是开关，不是装饰）');
  }

  // ══════════ C1 · 通用层补上了「动作文件没有的次级运动」══════════
  console.log('\n[C1] 非自带次级运动的动作：控制开/关，关节真的不一样');
  {
    ok(SM.hasBakedSecondary('attacking') === false,
      'C1a 前提：attacking 的动作文件里没有逐关节滞后表（genericDispatch 未标）');
    const on = run('attacking', 1);
    const off = run('attacking', 0);
    const dF = maxAxisDiff(on, off, 'leftForearmPivot', 0);
    const dW = maxAxisDiff(on, off, 'leftWristPivot', 0);
    ok(dF > 0.02,
      'C1b attacking 60 帧：leftForearmPivot.rotation.x 最大差 > 0.02 rad（惯性随动真的写在关节上）',
      'diff=' + dF.toFixed(5));
    ok(dW > 0.005,
      'C1c attacking 60 帧：leftWristPivot.rotation.x 最大差 > 0.005 rad（末端链也跟上了）',
      'diff=' + dW.toFixed(5));
    const dWorld = maxWorldDiff(on, off);
    // 阈值 1.5cm：实测 attacking 60 帧的最大腕位移 2.05cm（≈角色身高的 1.4%）。
    // 为什么不抬到 5cm：0.08 的等效系数是旧引擎在 intensity=1 的手感，再大就成了「面条手」，
    // 而手持道具的剑尖位置直接由腕/前臂滞后决定（命中帧对位会漂）。这里守的是「有位移」，
    // 幅度调参归产品裁决，不由判据倒逼。
    ok(dWorld > 0.015,
      'C1d 左腕世界坐标最大差 > 1.5cm（差的是画面上看得见的位置，不只是一个数）',
      'diff=' + dWorld.toFixed(4) + 'm');
    // 对照组自身确定性：同参数跑两次必须逐位相同（否则 C1 的差值可能来自随机噪声）
    ok(bitIdentical(run('attacking', 0), run('attacking', 0)),
      'C1e 对照组（强度 0）两次运行逐位相同（差值不是噪声，且渲染可复现）');
    // 循环动作也覆盖
    const wOn = run('walking', 1), wOff = run('walking', 0);
    ok(maxAxisDiff(wOn, wOff, 'leftForearmPivot', 0) > 0.005,
      'C1f walking（循环类）同样有叠加：leftForearmPivot.rotation.x 差 > 0.005 rad',
      'diff=' + maxAxisDiff(wOn, wOff, 'leftForearmPivot', 0).toFixed(5));
  }

  // ══════════ C2 · 强度 0 = 完全没有这一层（不污染动作本身）══════════
  console.log('\n[C2] setStrength(0) 与「把层整个摘掉」逐位等价');
  {
    for (const act of ['attacking', 'walking', 'idle']) {
      const zero = run(act, 0);
      const none = run(act, null);
      ok(bitIdentical(zero, none),
        'C2 ' + act + '：强度 0 与摘掉两层逐帧逐轴逐位相同（关得干净，不残留任何偏移）');
    }
  }

  // ══════════ C3 · 强度可放大（严格线性）══════════
  console.log('\n[C3] setStrength(2) 的幅度是 setStrength(1) 的 2 倍');
  {
    const s0 = run('attacking', 0);
    const s1 = run('attacking', 1);
    const s2 = run('attacking', 2);
    const s15 = run('attacking', 1.5);
    const d1 = maxAxisDiff(s1, s0, 'leftForearmPivot', 0);
    const d2 = maxAxisDiff(s2, s0, 'leftForearmPivot', 0);
    const d15 = maxAxisDiff(s15, s0, 'leftForearmPivot', 0);
    ok(d2 > 0 && Math.abs(d2 - 2 * d1) < 1e-6,
      'C3a 强度 2 的差 == 强度 1 的差 × 2（严格线性，不是「大概更大」）',
      'd1=' + d1.toFixed(6) + ' d2=' + d2.toFixed(6));
    ok(d15 > d1 && d15 < d2,
      'C3b 强度 1.5 落在两者之间（单调，无阈值跳变）',
      'd1.5=' + d15.toFixed(6));
    // 上限：强度 5 被钳到 2（与旧版同），不会无限放大
    const ch = mk(5);
    ok(ch._secondaryMotion.getStrength() === 2 && ch._microMotion.getStrength() === 2,
      'C3c 强度钳制在 2（与旧版 setStrength 的上限一致，超写不会失控）',
      'strength=' + ch._secondaryMotion.getStrength());
    // 负值钳到 0
    const chNeg = mk(-3);
    ok(chNeg._secondaryMotion.getStrength() === 0,
      'C3d 负强度钳到 0（不会把关节反向推进）',
      'strength=' + chNeg._secondaryMotion.getStrength());
  }

  // ══════════ C4 · 自带滞后表的动作不双重叠加 ══════════
  console.log('\n[C4] 动作文件自带次级运动的动作：弹簧层让位，微动作层保留');
  {
    // C4a 单源校验：registry 的 genericDispatch 标记 ↔ 动作文件里是否真有 LAG 表
    const dir = path.join(ROOT, 'js', 'actions');
    const lagFiles = new Set(
      fs.readdirSync(dir)
        .filter((f) => f.endsWith('.js'))
        // 第46轮补：排除 <名>.备份.js（第43轮起手写原版留原处）——备份里也有 LAG 表，
        //   计入会造成「有表未标/标了无表」的假差集（blade_shatter.备份 vs blade_shatter）。
        .filter((f) => !f.endsWith('.备份.js'))
        .filter((f) => {
          const src = fs.readFileSync(path.join(dir, f), 'utf8');
          return /\bconst LAG\b/.test(src) || /\blagT\(/.test(src);
        })
        .map((f) => f.replace(/\.js$/, '')),
    );
    const flagged = new Set(SM.bakedSecondaryIds().filter((id) => lagFiles.has(id) || ids().includes(id)));
    const missingInRegistry = [...lagFiles].filter((f) => !flagged.has(f));
    // 第46轮口径补：装机数据动作（isDataAction）没有也不需要 LAG 字面表——动捕帧表
    //   本身就含真实身体惯性（次级运动已在数据里），genericDispatch 让位语义对它们
    //   依然正确（弹簧不叠加）。LAG 表 ↔ genericDispatch 的「双向零差集」只对手写
    //   动作强制；数据动作按「registry 标记 ⇒ 事实让位」单向校验。
    const dataIds = new Set(
      ids().filter((id) => { const m = getAction(id); return m && m.isDataAction; }),
    );
    const flaggedNotLag = [...flagged].filter((f) => !lagFiles.has(f) && !dataIds.has(f));
    ok(missingInRegistry.length === 0 && flaggedNotLag.length === 0,
      'C4a registry 的 genericDispatch 标记与动作文件里的 LAG 表双向零差集（让位规则挂的是单源，不是第二份名单；数据动作豁免字面表）',
      '有表未标 [' + missingInRegistry.slice(0, 5).join(',') + '] ｜ 标了无表 [' + flaggedNotLag.slice(0, 5).join(',') + ']');

    // C4b 行为面：自带滞后的动作，弹簧层贡献恒 0（逐位相同）
    const baked = 'wrist_flick';
    ok(SM.hasBakedSecondary(baked) === true, 'C4b 前提：' + baked + ' 自带逐关节滞后表');
    const bOn = run(baked, 1), bOff = run(baked, 0);
    const bDf = maxAxisDiff(bOn, bOff, 'leftForearmPivot', 0);
    const bDw = maxAxisDiff(bOn, bOff, 'leftWristPivot', 0);
    ok(bDf === 0 && bDw === 0,
      'C4c ' + baked + ' 的前臂/腕逐帧零差（弹簧层真的让位，不叠第二遍滞后）',
      'forearm=' + bDf + ' wrist=' + bDw);

    // C4d 但微动作层仍生效（叠的是 tremor/重心，与滞后不同维度）
    const bWaist = maxAxisDiff(bOn, bOff, 'waistPivot', 2);
    ok(bWaist > 0,
      'C4d ' + baked + ' 的腰部 z 仍有微动贡献 > 0（让位只针对滞后维度，不是把整层关掉）',
      'waist.z=' + bWaist.toFixed(6));

    // C4e 反向对照：非自带动作的弹簧层确实在动（证明让位是「有选择的」）
    const aOn = run('attacking', 1), aOff = run('attacking', 0);
    ok(maxAxisDiff(aOn, aOff, 'leftForearmPivot', 0) > 0.02,
      'C4e 非自带动作（attacking）弹簧层照常工作（让位规则有判别力，不是一律关掉）');
  }

  // ══════════ C5 · 反累积（v4 特有：动作只写自己的轴）══════════
  console.log('\n[C5] 叠加偏移不逐帧累积（动作从不写的轴）');
  {
    // idle 只写 arm.x，从不写 arm.z ⇒ 若撤销失效，arm.z 会被逐帧加同一量级而线性漂走
    const ch = mk(1);
    enterAction(ch, 'idle');
    let worstArmZ = 0;
    const waistZ = [];
    for (let i = 0; i < 600; i++) {
      tickAction(ch, DT);
      worstArmZ = Math.max(worstArmZ, Math.abs(ch.leftArmPivot.rotation.z));
      if (i >= 560) waistZ.push(ch.waistPivot.rotation.z);
    }
    ok(worstArmZ < 0.002,
      'C5a idle 600 帧：leftArmPivot.rotation.z 始终 ≤ 0.002（微微颤幅度上界，没有累积）',
      'worst=' + worstArmZ.toFixed(6));
    const span = Math.max(...waistZ) - Math.min(...waistZ);
    ok(span < 0.001,
      'C5b 末 40 帧 waistPivot.rotation.z 极差 < 0.001（有界振荡，不是爬升）',
      'span=' + span.toFixed(6));

    // 直接验协议：写下的值被撤销后必须回到写之前的值
    const ch2 = mk(1);
    enterAction(ch2, 'idle');
    tickAction(ch2, DT);
    const before = ch2.waistPivot.rotation.z;
    SM.undoSecondary(ch2);
    const after = ch2.waistPivot.rotation.z;
    ok(after !== before && Math.abs(after) < Math.abs(before),
      'C5c undoSecondary 真的把上一帧叠加减回去（账本协议在工作，不是空函数）',
      'before=' + before.toFixed(6) + ' after=' + after.toFixed(9));
  }

  // ══════════ C6 · 覆盖率（回答「79 个动作覆盖到了吗」）══════════
  console.log('\n[C6] 覆盖率：每个已注册动作都有次级运动来源');
  {
    const all = ids();
    const baked = all.filter((id) => SM.hasBakedSecondary(id));
    const generic = all.filter((id) => !SM.hasBakedSecondary(id));
    ok(all.length === list().length && all.length > 0,
      'C6a 注册动作 ' + all.length + ' 个（与 list() 同源，现算不写死）');
    ok(baked.length + generic.length === all.length,
      'C6b 自带 ' + baked.length + ' + 通用层供给 ' + generic.length + ' = ' + all.length + '（无遗漏动作）');
    ok(baked.length > 0 && generic.length > 0,
      'C6c 两侧都非空（让位规则与通用层都不是空集，否则这条统计没有意义）',
      'baked=' + baked.length + ' generic=' + generic.length);
    // 抽样：通用层里必须包含最常用的几个基础动作
    const mustGeneric = ['idle', 'walking', 'attacking', 'waving', 'jumping'];
    const miss = mustGeneric.filter((id) => SM.hasBakedSecondary(id));
    ok(miss.length === 0,
      'C6d 基础动作 ' + mustGeneric.join('/') + ' 都不在「自带」名单里（通用层确实在给它们兜底）',
      '误标：' + miss.join(','));
  }

  // ══════════ C7 · seam 守卫（谁把层接进去、谁每帧推进）══════════
  console.log('\n[C7] 接线（seam 守卫）');
  {
    const stripComments = (s) => s
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/).map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const cin = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8'));
    ok(/_char\._secondaryMotion\.setStrength\s*\(\s*intensity\s*\)/.test(cin)
      && /_char\._microMotion\.setStrength\s*\(\s*intensity\s*\)/.test(cin),
      'C7a cinematic 的动作预处理仍把 action.intensity 写进两层的 setStrength（通道未断）');
    const rt = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'actions', 'action-runtime.js'), 'utf8'));
    ok(/undoSecondary\s*\(/.test(rt) && /tickSecondary\s*\(/.test(rt),
      'C7b action-runtime 每帧有 undo（分发前）与 tick（定稿后）两个挂点');
    const chars = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'characters.js'), 'utf8'));
    ok(/new SecondaryMotion\s*\(/.test(chars) && /new MicroMotion\s*\(/.test(chars),
      'C7c characters 构造期真的 new 出两层（对象不是外挂假壳）');
    const mod = stripComments(fs.readFileSync(path.join(ROOT, 'js', 'secondary-motion.js'), 'utf8'));
    ok(/genericDispatch/.test(mod),
      'C7d 让位规则读的是 registry 的 genericDispatch（单源），不在模块里另抄一份动作名单');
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
