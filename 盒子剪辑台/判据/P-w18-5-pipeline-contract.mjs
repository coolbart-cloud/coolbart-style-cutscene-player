#!/usr/bin/env node
/**
 * P-w18-5-pipeline-contract.mjs — WP18-5-0 基线护栏与跨层合同快照
 *
 * 用途
 *   1. 锁住 story→storyboard / storyboard→macro / story→macro 三条对外合同：
 *      · storyToStoryboard 仍返回 string（不是对象）；
 *      · 每个「镜头N (a-bs)：…」行可被 parseShotLine 解析，且 startT < endT；
 *      · 每个「字幕N…："…"」行可被 parseSubtitleLine 解析且不截断台词；
 *      · converter、engine、CLI 内核（convertToMacro）走同一份故事→分镜产物。
 *   2. 冻结 18 篇多题材 + 反例样本的修复前快照（判据/基准/WP18-5-pre-breakdown-snapshot.json），
 *      后续每个子工单改完均可用 diff 审计变化来源；禁止为了刷绿直接 --save。
 *
 * 用法
 *   node 判据/P-w18-5-pipeline-contract.mjs          只读校验（离线判据入口用法）
 *   node 判据/P-w18-5-pipeline-contract.mjs --save   审计差异后重建快照（非判据入口，人工执行）
 *
 * requires: none　sideEffect: 默认 none（--save 时写基准文件）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = '?v=202612251125';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

// WP18-5 修复后：pre 快照冻结不再改写（审计证据），另立 post 快照锁当前行为，
// 并验「跨级同源」与「修复生效差异」（pre≠post 且关键归属已改）。
const SNAP_PATH = path.join(ROOT, '判据', '基准', 'WP18-5-pre-breakdown-snapshot.json');
const POST_PATH = path.join(ROOT, '判据', '基准', 'WP18-5-post-breakdown-snapshot.json');
const SAVE = process.argv.includes('--save');

let pass = 0, fail = 0;
const ok = (cond, m) => { if (cond) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');

const ta = await imp('js/translation-agent.js');
const te = await imp('js/translation-engine.js');
const { story_to_storyboard } = await imp('js/converters/local/story_to_storyboard.js');
const cli = await imp('lib/cli-core.mjs');

const SAMPLES = [
  ['villager-point', '村民抬手指向钟楼。英雄点头，随后摇头。'],
  ['repair-tools', '英雄拧紧螺丝，拿起锤子敲打，然后坐下检查零件。'],
  ['wave-greet', '英雄向守卫挥手打招呼。'],
  ['enter-tavern', '英雄走进酒馆。'],
  ['two-quotes', '英雄说“你好呀朋友”，接着说“欢迎回来吧”。'],
  ['explicit-burst-wave', '英雄持续5秒挥手。'],
  ['explicit-burst-attack', '英雄持续2秒向守卫发起攻击。'],
  ['two-walk-nod', '黄昏的草原上，两人走近，互相点头。'],
  ['fist-clench', '他握紧拳头，指节发白。'],
  ['pronoun-walk-nod', '他走进森林。随后他点了点头。'],
  ['mixed-weather', '村民抬手指向钟楼，风吹过空荡的广场。'],
  ['passive-knockdown', '守卫被英雄击倒在地。'],
  ['draw-and-rush', '英雄拔出长剑，随后冲向守卫。'],
  ['quote-question-leave', '「你去哪儿？」他低声问。她转身离开。'],
  ['look-then-nod', '英雄看着村民，点了点头。'],
  ['cafe-ab', '深夜咖啡馆。A独坐吧台。A低声说：“世界上有那么多酒馆。”B点头。'],
  ['names-dialogue', '文森特推开酒馆的门。莱昂抬起头。文森特说：「你来晚了。」莱昂回答：「路上有雨。」'],
  ['env-only', '夜色渐深，远处有一盏灯。'],
];

if (SAVE) {
  const out = { schema: 1, note: 'WP18-5 修复后（post-breakdown）跨层合同快照；仅允许 --save 重建本文件，pre 快照永不复写', samples: [] };
  for (const [id, text] of SAMPLES) {
    const sb = ta.storyToStoryboard(text);
    const macro = ta.storyboardToMacro(sb);
    const cross = te.translationEngine.convert('story', 'macro', text).output;
    out.samples.push({ id, text, storyboard: sb, storyboardMd5: md5(sb), macroFromStoryboard: macro, macroMd5: md5(macro), crossStoryToMacro: cross, crossMd5: md5(cross) });
  }
  fs.writeFileSync(POST_PATH, JSON.stringify(out, null, 1));
  console.log(`  · 已写入 post 快照 ${out.samples.length} 条 → ${path.relative(ROOT, POST_PATH)}`);
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

// ── 1. 对外合同（机器不变量，与快照无关） ──────────────────────────────
console.log('=== A 跨层合同不变量 ===');
const probe = '村民抬手指向钟楼。英雄点头，随后摇头。';
const rawSb = ta.storyToStoryboard(probe);
ok(typeof rawSb === 'string', 'A1 storyToStoryboard 返回 string（不改对象返回类型）');
const conv = story_to_storyboard(probe);
const eng = te.translationEngine.convert('story', 'storyboard', probe);
ok(typeof conv?.output === 'string' && typeof eng?.output === 'string', 'A2 converter / engine.convert 均返回 { output: string }');
const normConv = conv.output.split('\n').filter(l => !l.startsWith('# cast-looks')).join('\n')
  .replace(/（固定机位·静止守候）/g, '').replace(/ 〔nid=[^〕]+〕/g, '');
ok(normConv === eng.output, 'A3 local converter 与 engine.convert(story→storyboard) 去除展示层注记后同源');
const cliOut = cli.convertToMacro(probe);
ok(!!cliOut && cliOut.code === 0 && typeof cliOut.stdout === 'string' && cliOut.stdout.includes('镜头1'),
  'A4 CLI 内核 convertToMacro 仍可用（code=0 且 stdout 含镜头行）');

// 每一行镜头/字幕可解析
{
  const sb = conv.output;
  const sbAll = story_to_storyboard('英雄说：“你好。”村民点头。').output;
  const shotLines = sb.split('\n').filter(l => /^镜头\d+/.test(l.trim()));
  ok(shotLines.length >= 3, `A5 探针分镜含镜头行（${shotLines.length} 行）`);
  let badShot = 0;
  for (const l of shotLines) {
    const p = ta.parseShotLine(l);
    if (!p || !(p.startT < p.endT) || !p.shotType) badShot++;
  }
  ok(badShot === 0, `A6 镜头行 100% 可被 parseShotLine 解析且 startT<endT（坏 ${badShot}/${shotLines.length}）`);
  const sbDlg = conv._dlgLike || story_to_storyboard('英雄说：“你好。”村民点头。').output;
  const subLines = sbDlg.split('\n').filter(l => /^字幕\d+/.test(l.trim()));
  let badSub = 0;
  const dlgShotTimes = sbDlg.split('\n').filter(l => /^镜头\d+/.test(l.trim())).map(x => ta.parseShotLine(x)).filter(Boolean).map(p => ({ start: p.startT, end: p.endT }));
  for (const l of subLines) {
    const arr = ta.parseSubtitleLine(l, dlgShotTimes);
    if (!Array.isArray(arr) || arr.length === 0 || !arr.every(s => s.text && !/[“”"]/.test(s.text))) badSub++;
  }
  ok(badSub === 0 && subLines.length >= 1, `A7 字幕行 100% 可被 parseSubtitleLine 解析且台词无残余引号（坏 ${badSub}/${subLines.length}）`);
}

// ── 2. 快照对账 ───────────────────────────────────────────────────────
console.log('=== B 修复前快照对账（18 样本 × 3 管线） ===');
let pre = null, post = null;
if (fs.existsSync(SNAP_PATH)) pre = JSON.parse(fs.readFileSync(SNAP_PATH, 'utf8'));
if (fs.existsSync(POST_PATH)) post = JSON.parse(fs.readFileSync(POST_PATH, 'utf8'));
ok(!!pre && Array.isArray(pre.samples) && pre.samples.length === SAMPLES.length,
  `B1 pre 快照冻结存在且样本数=${SAMPLES.length}（实得 ${pre?.samples?.length ?? 0}）`);
ok(!!post && Array.isArray(post.samples) && post.samples.length === SAMPLES.length,
  `B2 post 快照存在且样本数=${SAMPLES.length}（实得 ${post?.samples?.length ?? 0}）`);
const sbFail = [], macroFail = [], crossFail = [], crossEqFail = [];
for (const [id, text] of SAMPLES) {
  const rec = post?.samples?.find(s => s.id === id);
  if (!rec) { sbFail.push(id + ':missing'); continue; }
  const sb = ta.storyToStoryboard(text);
  const macro = ta.storyboardToMacro(sb);
  const cross = te.translationEngine.convert('story', 'macro', text).output;
  if (sb !== rec.storyboard) sbFail.push(id);
  if (macro !== rec.macroFromStoryboard) macroFail.push(id);
  if (cross !== rec.crossStoryToMacro) crossFail.push(id);
  if (cross !== macro) crossEqFail.push(id);
}
ok(sbFail.length === 0, `B3 story→storyboard 18/18 与修复后快照逐字节一致（diff: ${sbFail.join(',') || '无'}）`);
ok(macroFail.length === 0, `B4 storyboard→macro(agent) 18/18 与修复后快照逐字节一致（diff: ${macroFail.join(',') || '无'}）`);
ok(crossFail.length === 0, `B5 story→macro(engine 跨级) 18/18 与修复后快照逐字节一致（diff: ${crossFail.join(',') || '无'}）`);
ok(crossEqFail.length === 0, `B6 跨级同源：engine 跨级输出 === agent 逐段直连 18/18（diff: ${crossEqFail.join(',') || '无'}）`);
// 修复生效差异审计：pre vs post 必须出现实质变化，且关键归属已从旧的「全 A / 反应合成」改正
{
  let changed = 0;
  const un = [];
  for (const rec of post?.samples || []) {
    const old = pre?.samples?.find(s => s.id === rec.id);
    if (!old) { un.push(rec.id); continue; }
    if (old.storyboardMd5 !== rec.storyboardMd5) changed++;
  }
  ok(changed >= 10, `B7 修复前后实质变化样本 ≥10（实得 ${changed}/18；防假修复/未生效）`, `unchanged/missing: ${un.join(',')}`);
  const vpOld = pre?.samples?.find(s => s.id === 'villager-point')?.storyboard || '';
  const vpNew = post?.samples?.find(s => s.id === 'villager-point')?.storyboard || '';
  ok(/B指向|指向（B/.test(vpNew) && !/指向（B/.test(vpOld), 'B8 关键样本 villager-point：修复前无 B 归属 → 修复后指向归 B（B指向）');
  ok(/A点头/.test(vpNew) && !/B点头/.test(vpNew), 'B9 关键样本 villager-point：英雄点头归 A（不再按出现顺序轮转成 B）');
  const wgOld = pre?.samples?.find(s => s.id === 'wave-greet')?.storyboard || '';
  const wgNew = post?.samples?.find(s => s.id === 'wave-greet')?.storyboard || '';
  ok(wgNew !== wgOld, 'B10 关键样本 wave-greet：修复前后快照有实质差异（默认不再合成 B 反应）');
}
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);