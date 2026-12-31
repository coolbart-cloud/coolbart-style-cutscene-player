#!/usr/bin/env node
/**
 * P-w6e-strong-ots.mjs — W6e：正反打·近景胸像（reverse_close）强力距离收敛
 *
 * 约定：
 *   1) 时间线“按配方出片”：forceOtsConverge=true ⇒ planOtsTimelineBlocking singleMover=true，
 *      优先 lead 独走全程 gap→GAP_TARGET(2.5)，lead 不可走则 support 独走全程；
 *      两侧全程都不行时回落旧的对称 half/half；再不行按旧规则失败。
 *   2) 宏投递/导入：带 recipe=reverse_close 的 OTS cut 即使行内有显式 dist/fov，
 *      仍强制补走位（优先 subject 独走全程，其次 over）；普通镜头显式 dist/fov 仍跳过。
 *   3) cut-player 导入边界调用 injectOtsTightWalkIntoMacro，时间线按钮单侧全程接线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
const approx = (a, b, eps = 0.02) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const arr2 = (a) => [+a[0].toFixed(2), +a[2].toFixed(2)];

const { planOtsTimelineBlocking } = await import(pathToFileURL(path.join(ROOT, 'js/ots-timeline-blocking.mjs')).href);
const { injectOtsTightWalkIntoMacro } = await import(pathToFileURL(path.join(ROOT, 'js/translation-agent.js')).href);
const { applyRecipe, loadRecipe } = await import(pathToFileURL(path.join(ROOT, 'js/combo-presets.mjs')).href);
const recipe = (await import(pathToFileURL(path.join(ROOT, 'js/combo-recipes/reverse-close.mjs')).href)).default;
const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const cutSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');

const isMove = (t) => /^(walk|run|fly|slide|leap_fwd|leap_back|jump)$/.test(String(t || ''));
const A = 'A', B = 'B';
function runTimeline(over = {}) {
  return planOtsTimelineBlocking({
    memberIds: [A, B],
    positions: { [A]: [-4, 15, 0], [B]: [4, 15, 0] },
    cutTime: 10,
    endTime: 14,
    surfaceY: 15,
    isMoveType: isMove,
    nodesByTrack: { [A]: [], [B]: [] },
    singleMover: true,
    ...over,
  });
}

// —— A. 时间线 singleMover ——
console.log('A 组 时间线 singleMover 强力收敛');
ok(recipe.forceOtsConverge === true, 'A1 reverse_close 配方声明 forceOtsConverge=true');
{
  const r = runTimeline();
  ok(r.ok && r.changed && r.reason === 'converge-single' && r.mode === 'single' && r.walks.length === 1,
    'A2 默认优先 lead 单侧走完全程（只插 1 段 walk）', JSON.stringify({ reason: r.reason, walks: r.walks.length }));
  ok(r.walks[0].trackId === A && r.walks[0].time === 7 && approx(r.walks[0].duration, 2.75)
    && arr2(r.walks[0].path[1]).join(',') === '1.5,0' && arr2(r.byTrack[A]).join(',') === '1.5,0'
    && arr2(r.byTrack[B]).join(',') === '4,0' && r.arrival === 9.75,
    'A3 lead 走 5.5 格（-4→1.5），support 不动（4），到位 gap=2.5，7s 起走、9.75s 到位留 0.25s 余量',
    JSON.stringify({ w: r.walks[0], by: r.byTrack }));
  const talkA = { id: 'talkA', type: 'talk', time: 10, duration: 4, position: [-4, 15, 0] };
  const talkB = { id: 'talkB', type: 'talk', time: 10, duration: 4, position: [4, 15, 0] };
  const m = runTimeline({ nodesByTrack: { [A]: [talkA], [B]: [talkB] } });
  const migA = m.migrations.find(x => x.trackId === A);
  const migB = m.migrations.find(x => x.trackId === B);
  ok(m.changed && migA && migA.nodeIds.includes('talkA') && arr2(migA.target).join(',') === '1.5,0'
    && !migB && arr2(m.byTrack[B]).join(',') === '4,0',
    'A4 只迁移走位者 cut 窗内固定节点；support 节点保持原位');
}
{
  const leadBusy = [{ id: 'busyA', type: 'talk', time: 7, duration: 3, position: [-4, 15, 0] }];
  const r = runTimeline({ nodesByTrack: { [A]: leadBusy, [B]: [] } });
  ok(r.ok && r.changed && r.reason === 'converge-single' && r.walks.length === 1 && r.walks[0].trackId === B
    && arr2(r.byTrack[A]).join(',') === '-4,0' && arr2(r.byTrack[B]).join(',') === '-1.5,0',
    'A5 lead 走位窗被占 ⇒ 改由 support 独走全程（4→-1.5），gap 仍 2.5', JSON.stringify({ w: r.walks[0], by: r.byTrack }));
  const leadSit = [{ id: 'sitA', type: 'sit', time: 9.8, duration: 5, position: [-4, 15, 0] }];
  const rs = runTimeline({ nodesByTrack: { [A]: leadSit, [B]: [] } });
  ok(rs.ok && rs.changed && rs.walks.length === 1 && rs.walks[0].trackId === B,
    'A6 lead 坐姿锚定 ⇒ 改由 support 独走全程', JSON.stringify(rs.walks));
  const old = runTimeline({ singleMover: false });
  ok(old.ok && old.changed && old.walks.length === 2 && arr2(old.byTrack[A]).join(',') === '-1.25,0'
    && arr2(old.byTrack[B]).join(',') === '1.25,0',
    'A7 singleMover=false 时保持第110轮双侧对称旧契约（零回归）');
  const near = runTimeline({ positions: { [A]: [-1.2, 15, 0], [B]: [1.2, 15, 0] } });
  ok(near.ok && near.changed === false && near.reason === 'gap-close' && near.walks.length === 0,
    'A8 间距≤GAP_MAX(3) 仍在域内 ⇒ 不插走位');
  const tight = runTimeline({ cutTime: 2.5 });
  ok(tight.ok && tight.changed && tight.walks.length === 2 && tight.reason === 'converge',
    'A9 单侧全程时间不够但双侧半程够 ⇒ 回落对称 half/half（不会整场失败）', JSON.stringify({ reason: tight.reason, walks: tight.walks.length }));
}
{
  const r = runTimeline();
  const plan = applyRecipe(recipe, {
    group: { time: 10, duration: 4 },
    leadPos: { id: A, x: r.byTrack[A][0], z: r.byTrack[A][2] },
    supportPos: { id: B, x: r.byTrack[B][0], z: r.byTrack[B][2] },
    sourceNodeId: 'n1', sourceNodes: { lead: 'n1', support: 'n2' }, sourceDurations: [4, 4], side: 'left',
  });
  ok(approx(plan[0].fov, 16.18, 0.08) && approx(plan[0].distance, 4.75, 0.03)
    && plan[0].shotType === 'OTS_CLOSE' && plan[0].subject === A && plan[0].over === B,
    'A10 收敛后站位喂 applyRecipe ⇒ OTS 仍是 dist=4.75 / fov≈16.18° 合法近景',
    `fov=${plan[0].fov} dist=${plan[0].distance}`);
}

// —— B. 宏层强力注入 ——
console.log('B 组 宏层 injectOtsTightWalkIntoMacro');
const macroBase = (opts = {}) => {
  const recipeTok = opts.recipe === false ? '' : ' recipe=reverse_close';
  const explicit = opts.explicit === false ? '' : ' fx=0.3 fov=16.18 dist=4.75';
  const aExtra = opts.aSit ? '\n0: sit dur=10' : '';
  return `[人物A]\npos=-4,0,0${aExtra}\n[人物B]\npos=4,0,0\n[镜头]\n4: cut shot=ots_close subject=A over=B${recipeTok}${explicit} dur=4`;
};
{
  const r = injectOtsTightWalkIntoMacro(macroBase());
  ok(r.changed && r.inserted.length === 1 && r.inserted[0].char === A
    && r.inserted[0].line === '1: walk path=-4,0,0;1.5,0,0 speed=2' && r.skipped.length === 0,
    'B1 recipe=reverse_close + 显式 dist/fov ⇒ 仍强制 subject A 独走全程（1s 起走 2.75s 到 1.5）',
    JSON.stringify(r.inserted));
  const sit = injectOtsTightWalkIntoMacro(macroBase({ aSit: true }));
  ok(sit.changed && sit.inserted.length === 1 && sit.inserted[0].char === B
    && sit.inserted[0].line === '1: walk path=4,0,0;-1.5,0,0 speed=2',
    'B2 subject 坐姿锚定 ⇒ 改由 over B 独走全程', JSON.stringify(sit.inserted));
  const plain = injectOtsTightWalkIntoMacro(macroBase({ explicit: false }));
  ok(plain.changed && plain.inserted.length === 1 && plain.inserted[0].char === A,
    'B3 recipe=reverse_close 无显式 dist/fov 也走单侧全程（不再默认双侧各一半）');
  const author = injectOtsTightWalkIntoMacro(macroBase({ recipe: false }));
  ok(author.changed === false && author.skipped.length === 1 && author.skipped[0].reason === 'explicit-dist-or-fov',
    'B4 无 recipe 标记的作者手写 OTS + 显式 dist/fov ⇒ 仍跳过，不夺作者裁决');
  const legacy = injectOtsTightWalkIntoMacro(macroBase({ recipe: false, explicit: false }));
  ok(legacy.changed && legacy.inserted.length === 2 && legacy.inserted.every(x => x.line.endsWith('speed=2')),
    'B5 无 recipe 标记的普通宏 gap8 ⇒ 沿用双侧半程旧行为（零回归）');
  const bothSit = macroBase({ aSit: true }).replace('[人物B]\npos=4,0,0', '[人物B]\npos=4,0,0\n0: sit dur=10');
  const blocked = injectOtsTightWalkIntoMacro(bothSit);
  ok(blocked.changed === false && blocked.inserted.length === 0 && blocked.skipped.some(s => s.reason === 'no-mover'),
    'B6 双方都被坐姿/占用挡死 ⇒ 不插半截 walk，如实 no-mover');
  const again = injectOtsTightWalkIntoMacro(r.text);
  ok(again.changed === false && again.inserted.length === 0 && again.skipped.every(s => s.reason === 'in-domain'),
    'B7 幂等：插后 gap=2.5 ≤ GAP_MAX，再次注入 no-op');
}

// —— C. 接线锚 ——
console.log('C 组 cut-player 接线');
ok(/singleMover:\s*entrySource !== 'converge-scan'[\s\S]{0,120}?!!\(recipe && recipe\.forceOtsConverge === true\)/.test(htmlSrc),
  'C1 手动配方仍把 forceOtsConverge 传给 singleMover，旧扫描入口除外');
ok(/otsBlock\.mode === 'single' \? '单侧全程' : ''/.test(htmlSrc),
  'C2 提示条对单侧全程有明确文案');
ok(/import\s*\{\s*injectOtsTightWalkIntoMacro\s*\}\s*from\s*'\.\/translation-agent\.js/.test(cutSrc)
  && /importMacroLanguage\(text\)\s*\{[\s\S]{0,300}?const otsWalk = injectOtsTightWalkIntoMacro\(text\);[\s\S]{0,400}?if \(otsWalk && otsWalk\.changed\) text = otsWalk\.text;[\s\S]{0,200}?parseMacroLanguage\(text\)/.test(cutSrc),
  'C3 cut-player.js 导入边界调用 injectOtsTightWalkIntoMacro（所有宏导入路径统一生效）');
ok(/已应用 · 时间线已重建[\s\S]{0,500}?otsAutoWalk > 0[\s\S]{0,160}?自动补 \$\{otsAutoWalk\} 段走近/.test(htmlSrc),
  'C4 宏应用状态栏显示自动补走近段数（W11 WP08-C2 后允许追加 playback 保留计数）');
{
  // W6g：下拉列表 id=reverse_close，但真实文件名 reverse-close.mjs；loadRecipe 必须能按别名或 file 字段加载。
  const loadedById = await loadRecipe('reverse_close');
  ok(loadedById && loadedById.id === 'reverse_close' && loadedById.forceOtsConverge === true,
    'C5 loadRecipe("reverse_close") 别名回退加载成功（id 与文件名不同名不再 404）');
  const loadedByFile = await loadRecipe('reverse_close', 'reverse-close.mjs');
  ok(loadedByFile && loadedByFile.id === 'reverse_close'
    && /loadRecipe\(sel\.value,\s*__rf && __rf\.file\)/.test(htmlSrc),
    'C6 页面按钮按配方列表 file 字段加载 + 别名双保险');
  ok(/setCameraParam\(node\.id,\s*'subject',\s*spec\.subject\); if \(spec\.anchor\) player\.setCameraParam\(node\.id,\s*'anchor',\s*spec\.anchor\);/.test(htmlSrc),
    'C7 按配方出片把 lane.anchor 写入副本（此前按钮路径副本回落 anchor=upper，与 lane 声明的 head 不一致）');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);