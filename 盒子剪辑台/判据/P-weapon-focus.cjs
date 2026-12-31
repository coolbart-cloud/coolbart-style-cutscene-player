/**
 * P-weapon-focus.cjs — 第62轮 L36-A「镜头焦点跟随飞行武器」判据
 *
 * 守什么：
 *   F1 预设数据：四个武器动作的 fly 步骤在 node-registry 单一真值源上带
 *      cameraFocus/focusRelease/focusOffset（攻=掷出段跟+放手；守=来袭段跟、
 *      踢飞段继续跟到落地才放手——中间不交还常规镜头，避免机位跳变）。
 *   F2~F4 真编译：macroToTimeline 把预设展开成 prop_focus / prop_focus_release
 *      独立事件，时刻 = t2 与 t2+duration（key 按角色前缀化）。
 *   F5 执行器：cinematic.js 有 prop_focus / prop_focus_release 两个 case，
 *      follow 通道的多态读点（followTarget.position || followTarget）仍在——
 *      prop_focus 的全部正确性建立在这一行上。
 *   F6 非武器动作零污染：普通 attack 宏编译不产生任何 prop_focus 事件。
 *   F7 死路径已清：cut-player.js 不再含 _runPropScriptStep（零调用方的假路径，
 *      注释声称由 cinematic 调用与事实不符——事件路径唯一在 macroToTimeline）。
 *
 * 跑法（cd 到项目根）：node 判据/P-weapon-focus.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const MACRO_PATH = 'file:///' + path.join(ROOT, 'js/macro-system.js').replace(/\\/g, '/');
const REG_PATH = 'file:///' + path.join(ROOT, 'js/node-registry.js').replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; failures.push(label + (extra ? '  → ' + extra : '')); console.log(`  FAIL ${label}${extra ? '  → ' + extra : ''}`); }
}

(async () => {
  const M = await import(MACRO_PATH);
  const R = await import(REG_PATH);

  // ============ F1 预设数据（单一真值源） ============
  console.log('F1 预设：cameraFocus / focusRelease / focusOffset');
  const flySteps = (t) => (R.ACTIONS[t] && Array.isArray(R.ACTIONS[t].propScript))
    ? R.ACTIONS[t].propScript.filter(s => s.act === 'fly') : [];
  const t1 = flySteps('throw_light');
  ok(t1.length === 1 && t1[0].cameraFocus === true && t1[0].focusRelease === true
     && Array.isArray(t1[0].focusOffset) && t1[0].focusOffset.length === 3,
    'F1a throw_light 掷出段：cameraFocus+focusRelease+focusOffset 三键齐', JSON.stringify(t1));
  const t2s = flySteps('throw_heavy');
  ok(t2s.length === 1 && t2s[0].cameraFocus === true && t2s[0].focusRelease === true,
    'F1b throw_heavy 掷出段：cameraFocus+focusRelease', JSON.stringify(t2s));
  const p1 = flySteps('parry_kick');
  ok(p1.length === 2
     && p1[0].cameraFocus === true && p1[0].focusRelease === undefined
     && p1[1].cameraFocus === true && p1[1].focusRelease === true,
    'F1c parry_kick 来袭段跟不放手、踢飞段跟到落地才放手（中间不交还常规镜头）', JSON.stringify(p1));
  const d1 = flySteps('dodge_weapon');
  ok(d1.length === 1 && d1[0].cameraFocus === true && d1[0].focusRelease === true,
    'F1d dodge_weapon 来袭段：跟+落地放手', JSON.stringify(d1));

  // ============ F2 真编译：throw_light ============
  console.log('F2 真编译：预设展开成 prop_focus / prop_focus_release 独立事件');
  const macroOf = (lines) => M.parseMacroLanguage(
    `[场景]\ntype=castle\n\n[镜头]\n\n[人物A]\nskin=hero pos=-3,15,0\n${lines}\n\n[人物B]\nskin=guard pos=3,15,0\n`);
  const mThrow = macroOf('2: throw_light target=B dur=1.2');
  const evs = M.macroToTimeline(mThrow);
  const focus = evs.filter(e => e.action.type === 'prop_focus');
  const release = evs.filter(e => e.action.type === 'prop_focus_release');
  const fly = evs.filter(e => e.action.type === 'prop_fly');
  ok(fly.length === 1 && focus.length === 1 && release.length === 1,
    'F2a throw_light 编译出 1 fly + 1 focus + 1 release',
    `fly=${fly.length} focus=${focus.length} release=${release.length}`);
  // t2 = 2 + 0.40（drop/fly 同刻）；release = t2 + 0.55（fly duration）
  ok(Math.abs(focus[0].time - 2.4) < 1e-9 && focus[0].action.key === '_A_thrown'
     && Array.isArray(focus[0].action.offset),
    'F2b focus 时刻 = 动作起点+0.40，key 角色前缀化 _A_thrown，带 offset', JSON.stringify(focus));
  ok(Math.abs(release[0].time - 2.95) < 1e-9,
    'F2c release 时刻 = t2 + fly duration（0.55）= 2.95', `time=${release[0] && release[0].time}`);

  // ============ F3 真编译：parry_kick（跟两段、放一次） ============
  const mParry = macroOf('2: parry_kick target=B dur=1.4');
  const evs2 = M.macroToTimeline(mParry);
  const focus2 = evs2.filter(e => e.action.type === 'prop_focus');
  const release2 = evs2.filter(e => e.action.type === 'prop_focus_release');
  ok(focus2.length === 2 && release2.length === 1,
    'F3a parry_kick：两段 fly 各起跟一次，release 只有一次（踢飞段终点）',
    `focus=${focus2.length} release=${release2.length}`);
  const relT = release2[0] ? release2[0].time : -1;
  ok(Math.abs(focus2[0].time - 2.05) < 1e-9 && Math.abs(focus2[1].time - 2.5) < 1e-9
     && Math.abs(relT - 3.05) < 1e-9,
    'F3b 时刻链：来袭 2.05 起跟 → 踢飞 2.50 续跟 → 3.05 落地放手',
    `t=${focus2.map(e => e.time)} rel=${relT}`);

  // ============ F4 真编译：dodge_weapon（单段） ============
  const mDodge = macroOf('2: dodge_weapon target=B dur=1.0');
  const evs3 = M.macroToTimeline(mDodge);
  const focus3 = evs3.filter(e => e.action.type === 'prop_focus');
  const release3 = evs3.filter(e => e.action.type === 'prop_focus_release');
  ok(focus3.length === 1 && Math.abs(focus3[0].time - 2.05) < 1e-9
     && release3.length === 1 && Math.abs(release3[0].time - 2.85) < 1e-9,
    'F4 dodge_weapon：2.05 起跟、2.85（0.05+0.80）放手', JSON.stringify({ focus3, release3 }));

  // ============ F5 执行器结构 ============
  console.log('F5 执行器：prop_focus / prop_focus_release case 与 follow 多态读点');
  const cinSrc = fs.readFileSync(path.join(ROOT, 'js/cinematic.js'), 'utf8');
  ok((cinSrc.match(/case 'prop_focus':/g) || []).length === 1,
    'F5a cinematic.js case prop_focus 恰 1 处');
  ok((cinSrc.match(/case 'prop_focus_release':/g) || []).length === 1,
    'F5b cinematic.js case prop_focus_release 恰 1 处');
  ok(/followTarget\.position \|\| this\.followTarget/.test(cinSrc),
    'F5c follow 通道多态读点仍在（update: followTarget.position || followTarget）——prop_focus 正确性的地基');
  ok(/cam\.follow\(wpEntry\.mesh/.test(cinSrc) && /seekFastForward/.test(cinSrc.split("case 'prop_focus':")[1].split('case ')[0]),
    'F5d prop_focus 执行：cameraCtrl.follow(mesh) + seek 快进贴位');

  // ============ F6 非武器动作零污染 ============
  const mPlain = macroOf('2: attack target=B dur=1.0\n4: kick target=B dur=0.8');
  const evs4 = M.macroToTimeline(mPlain);
  ok(!evs4.some(e => String(e.action.type).startsWith('prop_focus')),
    'F6 普通 attack/kick 编译零 prop_focus 事件（闸门只随预设数据触发）');

  // ============ F7 死路径已清 ============
  const cpSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
  ok(!cpSrc.includes('_runPropScriptStep'),
    'F7 cut-player.js 无 _runPropScriptStep 残留（零调用假路径已删）');

  // ============ 终态 ============
  console.log(`\n${pass}/${pass + fail} 通过`);
  if (fail > 0) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); process.exit(1); }
})().catch(e => { console.error('判据崩溃：', e); process.exit(2); });
