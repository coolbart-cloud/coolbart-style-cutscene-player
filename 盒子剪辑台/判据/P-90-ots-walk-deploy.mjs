/**
 * P-90 — 第90轮判据：正反打宏层走位部署 + 预设过肩行修正（工单-第90轮）。
 *
 * 背景（第90轮复盘取证）：第87轮走位 planOtsCloseWalk 只在生成层 composeMacroText
 *   对 OTS_CLOSE 触发；预设是静态宏对象直出、手写宏不经生成层 ⇒ 部署缺口。
 *   12 预设宏语言 0 条 ots_close；cinematic 两条过肩带 lens=natural_35mm 被
 *   fov=55 直通压过框高反推（框高 12.49/16.66 格，人物占屏 15.5%/11.6%）。
 * 本轮：
 *   A. injectOtsTightWalkIntoMacro 纯函数（投递侧管线第 4 步的行为本体）。
 *   B. game.js 接线锚。
 *   C. 预设宏语言产物钉死（ots_close + 无 lens + 落位域内）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DIR, '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  x ' + name + (detail ? '   ' + detail : '')); }
};

console.log('P-90 正反打宏层走位部署 + 预设过肩修正');

const ms = await import(`../js/macro-system.js?v=202612292140`);
const legacy = await import(`../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140`);
const ta = await import(`../js/translation-agent.js?v=202612292140`);
const cg = await import(`../js/cinematic-grammar.js?v=202612292140`);
const inject = ta.injectOtsTightWalkIntoMacro;

// —— A 组：注入器行为 ——
{
  console.log('A 组 injectOtsTightWalkIntoMacro 行为');
  const m = ['[场景]', 'type=plains', '', '[镜头]', '0: cut shot=wide subject=center', '4: cut shot=ots_close subject=A over=B', '',
    '[人物A]', 'skin=hero pos=-4,15,0', '1: nod dur=2', '', '[人物B]', 'skin=villager pos=4,15,0', '1: nod dur=2', ''].join('\n');
  const r = inject(m);
  ok(r.inserted.length === 2 && r.inserted.every(x => x.line.endsWith('speed=2')),
     'A1 gap8 干净窗口 ⇒ 双 walk（speed=2）', JSON.stringify(r.inserted));
  ok(r.inserted.some(x => x.line === '2.38: walk path=-4,15,0;-1.25,15,0 speed=2')
     && r.inserted.some(x => x.line === '2.38: walk path=4,15,0;1.25,15,0 speed=2'),
     'A2 行内容：t0=2.38（cut4−余量0.25−半程1.375）、终点 gap2.5（need=5.5 各走一半）');
  const r2 = inject(r.text);
  ok(r2.inserted.length === 0 && r2.skipped.every(s => s.reason === 'in-domain'),
     'A3 幂等：插后 gap=2.5≤GAP_MAX，二次 no-op');
  ok(r.text.split('\n').filter(l => l.includes('walk path=-4,15,0;-1.25,15,0')).length === 1,
     'A4 walk 行进了人物段（只增不改）');

  const blind = inject(['[镜头]', '4: cut shot=ots_close subject=A over=B', '', '[人物A]', 'pos=-4,15,0', '1: leap_fwd', '', '[人物B]', 'pos=4,15,0', ''].join('\n'));
  ok(blind.inserted.length === 0 && blind.skipped.some(s => s.reason === 'pos-unknown'),
     'A5 位移盲区（leap）⇒ pos-unknown 保守跳过');
  const conflict = inject(['[镜头]', '4: cut shot=ots_close subject=A over=B', '',
    '[人物A]', 'pos=-4,15,0', '3: walk path=-3,15,0;-2,15,0 speed=0.5', '',
    '[人物B]', 'pos=4,15,0', '3: walk path=3,15,0;2,15,0 speed=0.5', ''].join('\n'));
  ok(conflict.inserted.length === 0 && conflict.skipped.some(s => s.reason === 'no-mover'),
     'A6 双侧既有 walk 压窗 ⇒ no-mover 跳过并登记');
  const single = inject(['[镜头]', '4: cut shot=ots_close subject=A over=B', '',
    '[人物A]', 'pos=-4,15,0', '3: walk path=-3,15,0;-2,15,0 speed=0.5', '',
    '[人物B]', 'pos=4,15,0', ''].join('\n'));
  ok(single.inserted.length === 1 && single.inserted[0].line === '1.75: walk path=4,15,0;0,15,0 speed=2',
     'A7 单侧压窗 ⇒ 另一侧走全程且 t0 按全程重算（1.75=4−0.25−4/2，不是半程的 2.75）', JSON.stringify(single.inserted));
  const sit = inject(['[镜头]', '6: cut shot=ots_close subject=A over=B', '', '[人物A]', 'pos=-4,15,0', '', '[人物B]', 'pos=4,15,0', '0: sit dur=10', ''].join('\n'));
  ok(sit.inserted.length === 1 && sit.inserted[0].char === 'A' && sit.inserted[0].line.includes('-4,15,0;1.5,15,0'),
     'A8 sit 锚定 over ⇒ 仅 subject 走全程到 gap2.5');
  const explicit = inject(['[镜头]', '4: cut shot=ots_close subject=A over=B dist=9', '', '[人物A]', 'pos=-4,15,0', '', '[人物B]', 'pos=4,15,0', ''].join('\n'));
  ok(explicit.inserted.length === 0 && explicit.skipped.some(s => s.reason === 'explicit-dist-or-fov'),
     'A9 显式 dist= 是作者裁决 ⇒ 跳过');
  const cn = inject(['[镜头]', '4: cut shot=正反打 subject=A over=B', '', '[人物A]', 'pos=-4,15,0', '', '[人物B]', 'pos=4,15,0', ''].join('\n'));
  ok(cn.inserted.length === 2, 'A10 中文别名「正反打」经 SHOT_ALIAS 归一触发');
  const noOver = inject(['[镜头]', '4: cut shot=ots_close subject=A', '', '[人物A]', 'pos=-4,15,0', '', '[人物B]', 'pos=4,15,0', ''].join('\n'));
  ok(noOver.inserted.length === 0, 'A11 缺 over= 不触发');
  const plain = ['[场景]', 'type=village', '', '[镜头]', '0: cut shot=wide subject=center', '5: cut shot=medium subject=A', '',
    '[人物A]', 'skin=hero pos=-5,15,0', '1: walk path=-5,15,0;-1.5,15,0 speed=1.5', '', '[人物B]', 'skin=villager pos=5,15,0', ''].join('\n');
  ok(inject(plain).text === plain, 'A12 零回归：无 ots_close 镜的宏逐字节不变');
}

// —— B 组：game.js 接线锚 ——
{
  console.log('B 组 game.js 投递管线第 4 步');
  const g = readFileSync(join(ROOT, 'js', 'game.js'), 'utf-8')
    .split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  ok(/import\s*\{[^}]*injectOtsTightWalkIntoMacro[^}]*\}\s*from\s*'\.\/translation-agent\.js\?v=\d+'/.test(g),
     'B1 game.js import injectOtsTightWalkIntoMacro（同戳实例）');
  ok(/const\s+norm\s*=\s*normalizeOrphanLaneLines\(piped\);[\s\S]{0,400}?const\s+walked\s*=\s*injectOtsTightWalkIntoMacro\(norm\.text\);[\s\S]{0,600}?const\s+finalText\s*=\s*normalizeExtremeWideFraming\(retimeRes\.text\)\.text;/.test(g)
     && /applyDefaultAnchors\(walked\.text\)/.test(g) && /autoFollowWalkCuts\(anchorsRes\.text\)/.test(g) && /retimeLaneDurations\(followRes\.text\)/.test(g), 'B2 管线顺序 annotate→inject→normalize→walk→anchors→follow→retime→extreme（第 4 步吃 norm.text）');
  ok(/补正反打走位 \$\{walked\.inserted\.length\} 条/.test(g), 'B3 补全提示条含「补正反打走位」');
}

// —— C 组：预设宏语言产物钉死 ——
{
  console.log('C 组 12 预设过肩行与落位');
  const cine = await import(`../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140`);
  const all = { ...legacy.MACRO_LIBRARY, ...cine.CINEMATIC_MACRO_LIBRARY };
  const txtOf = {};
  for (const [k, v] of Object.entries(all)) txtOf[k] = ms.macroToLanguage(v);

  const count = (t, re) => (t.match(re) || []).length;
  ok(count(txtOf.greeting, /shot=ots_close\b/g) === 1, 'C1 greeting 1 条 ots_close');
  ok(count(txtOf.conversation, /shot=ots_close\b/g) === 2, 'C2 conversation 2 条 ots_close');
  ok(count(txtOf.fight_25, /shot=ots_close\b/g) === 1, 'C3 fight_25 1 条 ots_close');
  ok(count(txtOf.fight_30, /shot=ots_close\b/g) === 1, 'C4 fight_30 1 条 ots_close');
  ok(count(txtOf.cinematic_conversation, /shot=ots_close\b/g) === 1, 'C5 cinematic_conversation 1 条 ots_close');
  ok(count(txtOf.cinematic_greeting, /shot=ots\b/g) === 1 && count(txtOf.cinematic_greeting, /shot=ots_close\b/g) === 0,
     'C6 cinematic_greeting 保留 ots 全景档（距离是叙事）');
  // 过肩行禁 lens（lens 会以 fov 直通压过框高反推——第90轮取证实锤）
  const otsLines = Object.values(txtOf).flatMap(t => t.split('\n')).filter(l => /shot=ots(_close|_wide)?\b/.test(l));
  ok(otsLines.length > 0 && otsLines.every(l => !/\blens\s*=/.test(l)),
     `C7 全部 ${otsLines.length} 条过肩行无 lens=`, otsLines.filter(l => /lens=/.test(l)).join(' | '));
  // 编排落位（作者级前置点）
  ok(/0\.5: walk path=-8,15,0;-1\.25,15,0 speed=2/.test(txtOf.greeting)
     && /0\.5: walk path=8,15,0;1\.25,15,0 speed=2/.test(txtOf.greeting),
     'C8 greeting 双人 0.5s 起走、3.875s 落位 gap2.5');
  ok(/0: walk path=-9,15,0;2\.5,15,0 speed=3/.test(txtOf.cinematic_conversation),
     'C9 cinematic_conversation A 落位 2.5（B sit 于 5，gap2.5）');
  // 注入器兜底：全部 ots_close 预设不允许 pos-unknown / no-mover 漏网（要么域内、要么插上）
  const bad = [];
  for (const [k, t] of Object.entries(txtOf)) {
    const r = inject(t);
    if (r.skipped.some(s => s.reason === 'pos-unknown' || s.reason === 'no-mover')) bad.push(k + ':' + JSON.stringify(r.skipped));
  }
  ok(bad.length === 0, 'C10 含 ots_close 的预设全部域内或成功插走位', bad.join(' | '));
  // fight 两组由注入器补走位（窗口干净、位置可算）；到位提前 0.25s 余量，
  // camera_cut 求解必须读到到位后的间距（第90轮真机取证：贴满 cut ⇒ fov 落 18° 钳）
  ok(count(inject(txtOf.fight_25).text, /15\.38: walk path=6,15,0;2\.25,15,0 speed=2/) === 1
     && count(inject(txtOf.fight_25).text, /15\.38: walk path=-4,15,0;-0\.25,15,0 speed=2/) === 1,
     'C11 fight_25 注入双 walk（15.38 起走、17.25 到位留余量、17.5 cut 求解读到 gap2.5）');
  // 几何：域内
  const d = 2.5 + cg.resolveOverShoulderBack(2.5);
  const fov = cg.resolveOverShoulderFov(d, 1.7);
  ok(fov > 18 && fov < 75, `C12 gap2.5 ⇒ d=${d.toFixed(2)} fov=${fov.toFixed(2)}° 域内（近景档不触钳）`);
}

console.log(`\nP-90 合计：绿 ${pass} / 红 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
