/**
 * 第139轮 · view（viewAngle）字段在「定点路径」与「移动路径」的同源性验证
 *
 * 【本脚本要钉死的缺陷（第139轮实测发现）】
 *   view 是三值语义枚举 low/high/level，表示"机位相对主体的仰/俯/平视"。
 *   定点路径（camera_setup 非移动分支）走 resolveShotPose，内部：
 *       heightBias = -3.0 - SHOT_HEIGHT_OFFSET[st]   (low)
 *                  = +4.0 - SHOT_HEIGHT_OFFSET[st]   (high)
 *                  =  -   SHOT_HEIGHT_OFFSET[st]     (level)
 *     再进 computeCameraPose: hOff = SHOT_HEIGHT_OFFSET + heightBias
 *     ⇒ 净偏移 = -3.0 / +4.0 / 0（**绝对值**，抵消景别默认）
 *
 *   移动路径（camera_setup 移动分支 → orbitalFollow）走 lerpOrbitalPose，其中：
 *       hOff = SHOT_HEIGHT_OFFSET[shotKey] + (opts.heightBias || 0)
 *     而 cinematic.js 传的是 heightBias = (typeof viewAngle === 'number' ? viewAngle : 0)
 *     viewAngle 是**字符串** ⇒ typeof 恒 'string' ⇒ **heightBias 恒 0**
 *     ⇒ 净偏移 = SHOT_HEIGHT_OFFSET（**景别默认**，view 语义完全失效）
 *
 *   实测差（MEDIUM 景别）：view=low 定点 py=14 / 移动 py=17 ⇒ Δ=-3.0
 *                        view=high 定点 py=21 / 移动 py=17 ⇒ Δ=+4.0
 *
 * 【为什么这个判据能证伪】
 *   它不是"两个消费者调同一函数对拍"（那种只证确定性）。
 *   参照值 14/21/17 是从「view 语义的字面定义」独立推出的绝对高度，
 *   被测值来自真实函数调用。若实现改错公式或漏传 heightBias，Δ 立刻非 0。
 *
 * 【已知缺口钉成回归常量 —— 铁律 3.3】
 *   下面 G 组的 Δ≠0 断言，当前钉的是"缺陷确实存在"。
 *   将来有人修好，G 组会变红并提醒更新本文件与规格书 —— 而不是静默通过、文档过期。
 *
 * 运行：node 镜头算法/03-原型验证/verify-view-heightbias139.mjs
 */
import * as G from '../../js/cinematic-grammar.js?v=202612292140';

const {
  resolveShotPose, lerpOrbitalPose, computeCameraPose,
  resolveShotKey, SHOT_HEIGHT_OFFSET, SHOT_DISTANCE, EYE_LEVEL,
} = G;
// ★ 用命名空间动态取，不做静态 import —— 因为该函数在修复【前】尚不存在（ES 静态导入
//   会直接 SyntaxError 崩掉整个脚本，就无法做"修复前/后"对照红绿了）。
const resolveViewHeightBias = typeof G.resolveViewHeightBias === 'function' ? G.resolveViewHeightBias : null;

let pass = 0, fail = 0;
const fails = [];

function ok(cond, label, detail) {
  if (cond) { pass++; console.log(`  [PASS] ${label}${detail ? '  ' + detail : ''}`); }
  else { fail++; fails.push(label); console.log(`  [FAIL] ${label}${detail ? '  ' + detail : ''}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

// 视锥常量（与 resolveShotPose 中字面量一致；改动实现时这些期望值也要跟着重新推导）
const VIEW_ABS_OFFSET = { low: -3.0, high: 4.0, level: 0.0 };

section('组 -1 判据自检（判据自身错时不能据此判断实现）');
{
  // 自检1：computeCameraPose 的 hOff 公式复刻是否正确 —— 用 view=null 的 medium 做基准
  const st = resolveShotKey('medium');
  const p = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, null, null, null, null);
  const expect = EYE_LEVEL + (SHOT_HEIGHT_OFFSET[st] ?? 0);
  ok(Math.abs(p.pos[1] - expect) < 1e-9, 'S1 resolveShotPose(view=null) 复刻公式正确',
    `实测py=${p.pos[1].toFixed(6)} 预期=${expect.toFixed(6)}`);

  // 自检2：(1,0)×(0,1) 夹角恒等式 —— 防止任何角度类判据塌成 0
  const D = 180 / Math.PI;
  const dot = 1 * 0 + 0 * 1, n1 = Math.hypot(1, 0), n2 = Math.hypot(0, 1);
  const ang = Math.acos(Math.min(1, Math.max(-1, dot / (n1 * n2)))) * D;
  ok(Math.abs(ang - 90) < 1e-9, 'S2 弧度↔度换算自检 (1,0)×(0,1)=90°', `实测=${ang.toFixed(6)}°`);

  // 自检3：MEDIUM 景别基线确实是 0（若基线非 0，第139轮的期望值推导要重做）
  ok((SHOT_HEIGHT_OFFSET[st] ?? 0) === 0, 'S3 MEDIUM 景别 SHOT_HEIGHT_OFFSET 基线为 0',
    `实测=${SHOT_HEIGHT_OFFSET[st]}`);
}

section('组 A 定点路径：view 语义必须生效（本功能的原始目的）');
const fixedPy = {};
for (const view of ['low', 'high', 'level']) {
  const st = 'MEDIUM';
  const pose = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, view, null, null, null);
  fixedPy[view] = pose.pos[1];
  const expect = EYE_LEVEL + VIEW_ABS_OFFSET[view];
  ok(Math.abs(pose.pos[1] - expect) < 1e-9, `A-${view} 定点路径 view=${view} 机位高度=绝对偏移`,
    `实测py=${pose.pos[1].toFixed(6)} 预期=${expect.toFixed(6)}`);
}

section('组 B 移动路径 lerpOrbitalPose：heightBias 叠加公式的正确性');
{
  // 直接给 lerpOrbitalPose 传"正确"的 heightBias，验证它能复现定点路径的绝对高度。
  // 这是修法的**可行性证明**：证明只要传对参数，两条路径就能同源。
  for (const view of ['low', 'high', 'level']) {
    const st = 'MEDIUM';
    const base = SHOT_HEIGHT_OFFSET[st] ?? 0;
    // 绝对偏移 -3 ⇒ 需 heightBias = -3 - base
    const hb = VIEW_ABS_OFFSET[view] - base;
    const pose = lerpOrbitalPose(
      { x: 0, z: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      0, st, { heightBias: hb }
    );
    const expect = EYE_LEVEL + VIEW_ABS_OFFSET[view];
    ok(Math.abs(pose.pos[1] - expect) < 1e-9, `B-${view} 移动路径传对 heightBias 后高度=绝对偏移`,
      `heightBias=${hb.toFixed(4)} 实测py=${pose.pos[1].toFixed(6)} 预期=${expect.toFixed(6)}`);
  }
}

section('组 C 单一事实源 resolveViewHeightBias（修好后必须存在且三值正确）');
const hasFn = typeof resolveViewHeightBias === 'function';
{
  ok(hasFn, 'C0 resolveViewHeightBias 已从 grammar 导出（唯一事实源）',
    hasFn ? '' : '★当前不存在 ⇒ 组 E/F/G 的断裂仍在');
  if (hasFn) {
    for (const view of ['low', 'high', 'level']) {
      const st = 'MEDIUM';
      const base = SHOT_HEIGHT_OFFSET[st] ?? 0;
      const got = resolveViewHeightBias(view, st);
      const expect = VIEW_ABS_OFFSET[view] - base;
      ok(Math.abs(got - expect) < 1e-9, `C-${view} resolveViewHeightBias 返回 heightBias`,
        `实测=${got.toFixed(6)} 预期=${expect.toFixed(6)}`);
    }
    // view 缺失时必须返回 0（不改变既有默认行为）
    ok(resolveViewHeightBias(null, 'MEDIUM') === 0, 'C-null view 缺省返回 0（零回归保证）',
      `实测=${resolveViewHeightBias(null, 'MEDIUM')}`);
    ok(resolveViewHeightBias(undefined, 'MEDIUM') === 0, 'C-undefined view 缺省返回 0');
    // 非法值必须不改变行为（不能静默产生怪异偏移）
    const bogus = resolveViewHeightBias('sideways', 'MEDIUM');
    ok(bogus === 0, 'C-bogus 非法 view 值返回 0（不静默改构图）', `实测=${bogus}`);
  }
}

section('组 D 六方同源：定点 py == 移动 py（修好后必须全等）');
{
  for (const view of ['low', 'high', 'level']) {
    const st = 'MEDIUM';
    const base = SHOT_HEIGHT_OFFSET[st] ?? 0;
    const hb = hasFn ? resolveViewHeightBias(view, st) : (VIEW_ABS_OFFSET[view] - base);
    const pose = lerpOrbitalPose(
      { x: 0, z: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      0, st, { heightBias: hb }
    );
    const diff = fixedPy[view] - pose.pos[1];
    ok(Math.abs(diff) < 1e-9, `D-${view} 定点/移动机位高度同源`,
      `定点=${fixedPy[view].toFixed(6)} 移动=${pose.pos[1].toFixed(6)} Δ=${diff.toFixed(9)}`);
  }
}

section('组 E ★旧公式的偏差已被第139轮修复钉死（历史留证，防回归复现）');
{
  // 复刻 cinematic.js:1621 的**旧**表达式（修复前的写法），证明它确实错。
  // 本组不再是"期望缺陷存在"，而是"期望旧公式仍错" —— 若哪天有人把旧写法恢复回来，
  // 下面 F1/F2 会立刻变红；本组则保证"旧公式确实是错的"这个事实有数字留证。
  const oldHeightBias = (viewAngle) =>
    viewAngle != null ? (typeof viewAngle === 'number' ? viewAngle : 0) : 0;

  for (const view of ['low', 'high']) {
    const st = 'MEDIUM';
    const pose = lerpOrbitalPose(
      { x: 0, z: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      { azimuth: 0, distance: 5, elevation: 0 },
      0, st, { heightBias: oldHeightBias(view) }
    );
    const diff = fixedPy[view] - pose.pos[1];
    // ★ 为何旧值（-3 / +4）是对的：这是修复前实测到的真实偏差。
    //   保留它是为了留证"旧公式确实错"，而不是期望缺陷存在。
    //   真正的守卫在 F1（源码无旧写法）与 D（两路径现已 Δ=0）。
    const expectedGap = view === 'low' ? -3.0 : 4.0;
    ok(Math.abs(diff - expectedGap) < 1e-9,
      `E-${view} 【留证】旧 heightBias 公式的偏差恰为 ${expectedGap}（证明修复的必要性）`,
      `实测Δ=${diff.toFixed(6)}`);
  }

  // level 的旧公式恰好正确（净偏移 0 == MEDIUM 基线 0）—— 防止后人误以为 level 也坏过
  const poseLevel = lerpOrbitalPose(
    { x: 0, z: 0 }, { azimuth: 0, distance: 5, elevation: 0 }, { azimuth: 0, distance: 5, elevation: 0 },
    0, 'MEDIUM', { heightBias: oldHeightBias('level') }
  );
  ok(Math.abs(fixedPy['level'] - poseLevel.pos[1]) < 1e-9,
    'E-level 旧公式对 level 恰好正确（MEDIUM 基线为 0，故 level 从未受影响）',
    `Δ=${(fixedPy['level'] - poseLevel.pos[1]).toFixed(9)}`);
}

section('组 F 源码同源守卫：六方必须都走唯一 heightBias 换算');
{
  // 读源码文本（旧写法若仍存在会在这里被抓到）
  // ★ 路径必须相对【脚本自身】解析，不能用 process.cwd()（运行目录是 03-原型验证/，
  //   ../.. 会跑到盒子剪辑台/ 的上一级 → 读不到文件 → F0 假失败、F1~F6 假跳过）。
  const fs = await import('fs');
  const url = await import('url');
  const path = await import('path');
  const selfDir = path.dirname(url.fileURLToPath(import.meta.url));
  const root = path.resolve(selfDir, '..', '..');

  const read = (rel) => {
    try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) { return null; }
  };

  const cin = read('js/cinematic.js');
  const html = read('cut-player.html');
  const gram = read('js/cinematic-grammar.js');

  ok(!!cin, 'F0 源文件可读');
  if (!cin || !html || !gram) {
    console.log('  [SKIP] 源文件读取失败，跳过源码守卫');
  } else {
    // ★ 判据自身修正（第139轮实测踩到两次）：
    //   (1) F1 必须只查**代码行**，不能查注释。修复后我把旧写法写进了注释做说明，
    //       若不剔除注释就会假红。
    //   (2) 本项目源文件是 **CRLF 行尾**。JS 正则里 `.` 不匹配 `\r`，且 `$` 锚点在 `\n` 前，
    //       所以 `\/\/.*$` 对 CRLF 行**整行不匹配** ⇒ 注释剔不掉 ⇒ 假红。
    //       正解：先去掉行尾 `\r` 再剥注释。
    //   判据出错时不能据此判断实现对错 —— 这两次都是先修判据。
    const stripComments = (src) => src
      .replace(/\r/g, '')                          // ← 必须：CRLF 行尾，否则 .*$ 失配
      .split('\n')
      .map(l => l.replace(/\/\/.*$/, ''))          // 行注释（本项目风格为 // 块注释）
      .join('\n');
    const cinCode = stripComments(cin);

    // F1: cinematic.js 代码中不得再有 typeof viewAngle === 'number' 的旧写法
    ok(!/typeof\s+action\.viewAngle\s*===\s*['"]number['"]/.test(cinCode),
      'F1 cinematic.js 代码已无 typeof viewAngle==="number" 旧写法（注释不计）');

    // F2: 移动分支必须调 resolveViewHeightBias
    ok(/resolveViewHeightBias/.test(cinCode),
      'F2 cinematic.js 移动分支已调 resolveViewHeightBias（view 语义生效）');

    // F3: grammar 必须导出唯一换算函数，且 resolveShotPose 内部复用它（消除重复实现）
    ok(/export\s+function\s+resolveViewHeightBias/.test(gram),
      'F3 grammar 已导出 resolveViewHeightBias');
    ok(/resolveViewHeightBias/.test(stripComments(gram)),
      'F4 grammar 内部（resolveShotPose）复用同一函数，未复制粘贴第二份公式');

    // F5/F6: 投影侧每一处 lerpOrbitalPose 调用都必须带 heightBias。
    //   ★ 判据自身修正：不能用「调用行往后 N 字符窗口」找 heightBias ——
    //   单行调用（p0/p1 两处）把 heightBias 放在实参里但整个调用挤在一行，
    //   窗口法会假红。正解：逐处取出「该调用所在的完整语句」（到分号为止），
    //   再看它是否引用了 heightBias（含通过中间变量 _hb 间接传入的情形）。
    const htmlLines = html.split('\n');
    const callLines = [];
    for (let i = 0; i < htmlLines.length; i++) {
      if (htmlLines[i].includes('lerpOrbitalPose(')) callLines.push(i);
    }
    let withBias = 0;
    const misses = [];
    for (const i of callLines) {
      // 从调用行起，向后拼到该语句结束（以 ';' 收尾），最多 12 行
      let stmt = '';
      for (let k = i; k < Math.min(i + 12, htmlLines.length); k++) {
        stmt += htmlLines[k] + '\n';
        if (htmlLines[k].includes(';')) break;
      }
      if (/heightBias|_hb\b/.test(stmt)) withBias++;
      else misses.push(i + 1);
    }
    ok(callLines.length > 0, 'F5 定位到投影侧 lerpOrbitalPose 调用', `共 ${callLines.length} 处`);
    ok(withBias === callLines.length, 'F6 投影侧每一处调用都带 heightBias（六方同源，无"画的≠播的"）',
      `${withBias}/${callLines.length}${misses.length ? '  缺:行' + misses.join(',') : ''}`);
  }
}

section('组 G 零回归守卫：view 缺省时行为必须与改动前完全一致');
{
  // 改动前 view 缺省 ⇒ heightBias=0 ⇒ 移动路径用景别默认偏移。这条不能被改动影响。
  for (const shot of ['wide', 'medium', 'close_up', 'bird_eye']) {
    const st = resolveShotKey(shot);
    const pose = lerpOrbitalPose(
      { x: 0, z: 0 }, { azimuth: 0, distance: null, elevation: 0 }, { azimuth: 0, distance: null, elevation: 0 },
      0, st, hasFn ? { heightBias: resolveViewHeightBias(null, st) } : {}
    );
    const base = SHOT_HEIGHT_OFFSET[st] ?? 0;
    const expect = EYE_LEVEL + base;
    ok(Math.abs(pose.pos[1] - expect) < 1e-9, `G-${shot} view 缺省时高度=景别默认（零回归）`,
      `实测py=${pose.pos[1].toFixed(6)} 预期=${expect.toFixed(6)}`);
  }
}

section('组 H ★view 与 distance/elevation 同给时，定点路径不得丢弃 view（第2号断裂）');
{
  // 取证（resolveShotPose 的 distance/elevation 覆盖分支）：
  //   覆盖分支用 `baseHOff`（= SHOT_HEIGHT_OFFSET[st]）重算 py，**不含 heightBias**
  //   ⇒ 「view=low + dist=8」时 view 语义被静默丢弃，py 恒等于景别默认。
  //   而移动路径 lerpOrbitalPose 的 hOff = SHOT_HEIGHT_OFFSET + heightBias ⇒ view 生效。
  //   ⇒ 两条路径在同一组输入下不等（第2号断裂，独立于第1号）。
  const st = 'MEDIUM';
  const base = SHOT_HEIGHT_OFFSET[st] ?? 0;

  for (const view of ['low', 'high']) {
    const expect = EYE_LEVEL + VIEW_ABS_OFFSET[view];   // 绝对偏移定义
    const p = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, view, null, 8, null);
    ok(Math.abs(p.pos[1] - expect) < 1e-9,
      `H-dist-${view} 定点 view=${view}+dist=8 时 view 仍生效`,
      `实测py=${p.pos[1].toFixed(6)} 预期=${expect.toFixed(6)}`);

    const pe = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, view, null, null, 0.3);
    const expectE = EYE_LEVEL + VIEW_ABS_OFFSET[view] + Math.sin(0.3) * SHOT_DISTANCE[st];
    ok(Math.abs(pe.pos[1] - expectE) < 1e-9,
      `H-elev-${view} 定点 view=${view}+elev=0.3 时 view 仍生效（与俯仰叠加）`,
      `实测py=${pe.pos[1].toFixed(6)} 预期=${expectE.toFixed(6)}`);
  }

  // 移动路径同样输入下必须与定点一致（真正的同源对拍，Δ=0）
  for (const view of ['low', 'high']) {
    const fixed = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, view, null, 8, null);
    const move = lerpOrbitalPose(
      { x: 0, z: 0 },
      { azimuth: 0, distance: 8, elevation: 0 },
      { azimuth: 0, distance: 8, elevation: 0 },
      0, st, hasFn ? { heightBias: resolveViewHeightBias(view, st) } : {}
    );
    const diff = fixed.pos[1] - move.pos[1];
    ok(Math.abs(diff) < 1e-9, `H-sameness-${view} 定点/移动在 view+dist 同给时同源`,
      `定点=${fixed.pos[1].toFixed(6)} 移动=${move.pos[1].toFixed(6)} Δ=${diff.toFixed(9)}`);
  }

  // 零回归：view 缺省 + dist 给定时，高度必须等于「景别默认 + 俯仰分量」（不含任何 view 偏移）
  const pn = resolveShotPose('medium', { x: 0, z: 0 }, null, 0, null, null, 8, null);
  const expectN = EYE_LEVEL + base;
  ok(Math.abs(pn.pos[1] - expectN) < 1e-9, 'H-null view 缺省 + dist 时高度=景别默认（零回归）',
    `实测py=${pn.pos[1].toFixed(6)} 预期=${expectN.toFixed(6)}`);
}

// ── 汇总 ──
console.log('\n' + '='.repeat(64));
console.log(`通过 ${pass} / 失败 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of fails) console.log('  · ' + f);
}
console.log('='.repeat(64));
process.exit(fail > 0 ? 1 : 0);
