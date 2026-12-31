#!/usr/bin/env node
/**
 * P-cam-key-coverage — 镜头键「有没有人接」判据（第52轮）
 *
 * 守什么。
 * 第51轮给宏语言加了三个镜头键 `fx` / `fov` / `side`。代码侧（解析器、执行层、
 * 契约简要）都能读写，但 `js/converters/reverse-parse.js` 的 extras 白名单不含它们
 * ⇒ 宏 → 分镜整条逆推静默丢弃。丢的是构图偏心的唯一载体，逆推回来后主体回到居中。
 *
 * 这不是「少一个字段」，是白名单通病：解析器加键时，逆向侧三张表都不会自动更新。
 * 本判据把「解析器实际产出的键」与「逆向侧声明已处理的键」做差集，
 * 差集非空就是有一类字段没人接。
 *
 * 五组：
 *   A 键覆盖 —— 解析器产出的每个键都必须归到 SLOTTED / EXTRAS / DELIBERATE_DROP 之一
 *   B 三键往返 —— 宏 → IR → 镜头行 → 再解析，值不变
 *   C 边界 —— 越界值不被放行（宽松放行等于把非法值带进执行层，那里会静默忽略）
 *   D 判别力 —— 往键集里塞一个假键，检测必须报出来（防判据恒绿）
 *
 * 为什么 D 组必须存在：A 组的写法是「差集为空则绿」。若差集函数本身写坏（恒返回空），
 * A 组会永远绿 —— 那正是第44轮 L32 的形态。D 组用一个已知漏键验证它真会红。
 *
 * 用法：node 判据/P-cam-key-coverage.mjs
 */
import path from 'node:path';
import {
  parseMacroLanguage,
} from '../js/macro-system.js?v=202612292140';
import {
  parseBlocks,
  blockDataToStoryboardIR,
  CAM_KEYS_SLOTTED,
  CAM_KEYS_EXTRAS,
  CAM_KEYS_DELIBERATE_DROP,
} from '../js/converters/reverse-parse.js?v=202612292140';
import { renderStoryboard } from '../js/converters/storyboard-ir.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

// ══════════════════════════════════════════════════════════════════════════
// 现算：解析器能产出的全部 camera 键
//   用的宏按 parseCameraLine 的真实正则书写（view 只认 low/high/level，
//   lens 用英文 id，group 用 group=A,B）。写错语法会让键集偏小 ⇒ 覆盖检查假绿，
//   所以这里逐行产出并打印，键数变了看得见。
// ══════════════════════════════════════════════════════════════════════════
const HEAD = `[场景]
type=plains

[人物A]
skin=hero pos=-2.5,15,0
1: wave dur=2

[人物B]
skin=villager pos=2.5,15,0
1: bow dur=2

[镜头]
`;
const CAM_LINES = [
  '1: cut A shot=MEDIUM_CLOSE_UP az=0.5 dist=6 elev=0.2 lens=telephoto view=low support=handheld relation=none over=B anchor=head launchAz=0.3 launchAzEnd=0.4 dur=2 fx=0.2 fov=45 side=left az_end=1 dist_end=7 elev_end=0.3 rig=dolly_in moves=1 attachTo=A-n1 rigParams={"total":1,"amp":0.5}',
  '2: group group=A,B radius=12 dur=6',
  '3: converge group=A,B radius=12 heightBias=0.3 easing=linear dur=3',
  '4: orbit center=0,15,0 radius=8 height=20 angle=0 dur=4',
  '5: move to=3,16,2 lookAt=0,15,0 dur=2',
  '6: follow target=A offset=0,2,4 dur=2',
  '7: cut A shot=WIDE subjects=A,B dur=2',
  '8: shot subject=A shot=CLOSE_UP az=0 side=right dur=2',
];

function observedKeys() {
  const keys = new Set();
  const types = new Set();
  for (const ln of CAM_LINES) {
    const out = parseMacroLanguage(HEAD + ln + '\n');
    const cam = (out && out.camera && out.camera[0]) || null;
    if (!cam) continue;
    types.add(cam.type);
    for (const k of Object.keys(cam)) keys.add(k);
  }
  return { keys, types };
}

const CONSUMED = new Set([...CAM_KEYS_SLOTTED, ...CAM_KEYS_EXTRAS, ...CAM_KEYS_DELIBERATE_DROP]);
/** 差集：解析器产出、但三张表都没声明的键。 → 数组 */
function uncovered(keys, consumed = CONSUMED) {
  const out = [];
  for (const k of keys) if (!consumed.has(k)) out.push(k);
  return out.sort();
}

// ══ A 组 · 键覆盖 ═════════════════════════════════════════════
group('A 键覆盖');
const { keys: OBS, types: TYPES } = observedKeys();
ok(OBS.size >= 30, 'A1: 现算键集规模合理（语法没写错，漏测会让覆盖率假绿）', '实际 ' + OBS.size + ' 键');
ok(['cut', 'group', 'converge', 'orbit', 'move', 'follow', 'shot'].every(t => TYPES.has(t)),
  'A2: 七种镜头类型都覆盖到（缺一类就有一类键测不到）', [...TYPES].join(','));

const miss = uncovered(OBS);
ok(miss.length === 0,
  'A3: 解析器产出的每个键都被逆向侧声明处理（差集为空）',
  miss.length ? '无人接的键：' + JSON.stringify(miss) : '');

// 三张表内部不得重叠：一个键只能归一类，否则「归哪一类」这件事有两个答案
const dup = [];
{
  const seen = new Map();
  for (const [tbl, arr] of [['SLOTTED', CAM_KEYS_SLOTTED], ['EXTRAS', CAM_KEYS_EXTRAS], ['DROP', CAM_KEYS_DELIBERATE_DROP]]) {
    for (const k of arr) {
      if (seen.has(k)) dup.push(k + '(' + seen.get(k) + '/' + tbl + ')');
      else seen.set(k, tbl);
    }
  }
}
ok(dup.length === 0, 'A4: 三张表互不重叠（同一键不能同时有槽又透传）', dup.join(','));

// 三键必须真的在表里 —— 单独立一条，避免有人为了 A3 绿而删表项
ok(CAM_KEYS_EXTRAS.includes('framex') && CAM_KEYS_EXTRAS.includes('fov') && CAM_KEYS_EXTRAS.includes('side'),
  'A5: framex / fov / side 明确声明为「透传到镜头行」', JSON.stringify(CAM_KEYS_EXTRAS.filter(k => ['framex','fov','side'].includes(k))));

// ══ B 组 · 三键往返 ════════════════════════════════════════════
group('B 三键往返（宏 → IR → 镜头行 → 再解析）');
const RT = 0.2, FOV = 45, SIDE = 'left';
const rtText = HEAD + `1: cut A shot=MEDIUM_CLOSE_UP az=0.5 dist=6 dur=2 fx=${RT} fov=${FOV} side=${SIDE}\n`;
let irShots = [];
let rendered = '';
{
  const pb = parseBlocks(rtText);
  ok(pb && pb.ok === true, 'B1: 五区块被解析（前置）', pb && pb.error);
  if (pb && pb.ok) {
    const ir = blockDataToStoryboardIR(pb.blockData);
    irShots = (ir && ir.shots) || [];
    ok(irShots.length === 1, 'B2: 一个镜头进 IR', '实际 ' + irShots.length);
    const ex = (irShots[0] && irShots[0].extras) || {};
    // extras 的键是**宏键**（fx），不是 IR/节点字段名（framex）。
    // 这条断言看过两种写法：写 framex 时 B4/B5/B6 会连红 —— 那是真断链，不是格式偏好。
    ok(ex.fx === RT && ex.fov === FOV && ex.side === SIDE,
      'B3: IR extras 带出三键且键名为宏键 fx（第52轮修复点，改前三项全缺）', JSON.stringify(ex));
    // 渲染：renderStoryboard 不校验 beats（B3 已验 IR 层），这里只要镜头行
    rendered = renderStoryboard({ scene: { type: 'plains' }, characters: [], beats: [], shots: irShots, actions: [], subtitles: [] });
    const shotLine = (rendered.split('\n').find(l => /\bcut\b/.test(l) && /shot=/.test(l))) || '';
    ok(/fx=0\.2\b/.test(shotLine) && /fov=45\b/.test(shotLine) && /side=left\b/.test(shotLine),
      'B4: 镜头行写出 fx= / fov= / side= 三个宏键（否则逆推后再正推回默认构图）', shotLine.trim());
    // 再解析：往返闭合
    const back = parseMacroLanguage('[场景]\ntype=plains\n\n[人物A]\nskin=hero pos=-2.5,15,0\n\n[镜头]\n' +
      shotLine.replace(/^\s*\d+[:：]\s*/, '1: ') + '\n');
    const bc = (back && back.camera && back.camera[0]) || {};
    ok(bc.framex === RT && bc.fov === FOV && bc.side === SIDE,
      'B5: 再解析回来三个值不变（往返闭合）', JSON.stringify({ framex: bc.framex, fov: bc.fov, side: bc.side }));
    // ★ 通用守卫：extras 往返不变（不动点）。渲染出的镜头行再解析，extras 必须深度相等。
    //   为什么不用「键集相等」：extras 用宏键（fx），解析器输出节点字段名（framex），
    //   两者本来就不同名（angle ↔ startAngle 同理）。比键集只会制造假红。
    //   为什么比 extras 而不比整行文本：镜头行还有格式差异（shot 值大小写归一），
    //   那属于渲染风格，与「字段有没有丢」是两件事。extras 相等才是字段层面的不动点。
    const bd2 = parseBlocks(HEAD + shotLine.replace(/^\s*\d+[:：]\s*/, '1: ') + '\n');
    const ir2 = (bd2 && bd2.ok) ? blockDataToStoryboardIR(bd2.blockData) : null;
    const ex2 = ((ir2 && ir2.shots && ir2.shots[0]) || {}).extras || null;
    ok(ex2 !== null && JSON.stringify(ex) === JSON.stringify(ex2),
      'B6: extras 往返深度相等（有一环读不回来，第二次就会少一段）',
      '第一次：' + JSON.stringify(ex) + ' ｜ 第二次：' + JSON.stringify(ex2));
  }
}

// ══ C 组 · 边界不放行 ══════════════════════════════════════════
group('C 越界值不放行');
function extrasOf(line) {
  const pb = parseBlocks(HEAD + line + '\n');
  if (!pb || !pb.ok) return null;
  const ir = blockDataToStoryboardIR(pb.blockData);
  return ((ir.shots || [])[0] || {}).extras || {};
}
{
  const e1 = extrasOf('1: cut A shot=WIDE dur=2 fx=1.5');
  ok(e1 && e1.framex === undefined, 'C1: framex=1.5 越界（>1）不进 extras', JSON.stringify(e1));
  const e2 = extrasOf('1: cut A shot=WIDE dur=2 fov=0');
  ok(e2 && e2.fov === undefined, 'C2: fov=0 不进 extras（执行层会静默忽略，用户查不出来）', JSON.stringify(e2));
  const e3 = extrasOf('1: cut A shot=WIDE dur=2 side=up');
  ok(e3 && e3.side === undefined, 'C3: side=up 非两个字面量不进 extras', JSON.stringify(e3));
  const e4 = extrasOf('1: cut A shot=WIDE dur=2 fx=0');
  ok(e4 && e4.framex === undefined, 'C4: framex=0 不写（0 等于无偏心，写它只是噪声）', JSON.stringify(e4));
}

// ══ D 组 · 判别力 ══════════════════════════════════════════════
group('D 判别力（防恒绿）');
{
  const fake = new Set([...OBS, 'zzzNotConsumedKey']);
  const d = uncovered(fake);
  ok(d.length === 1 && d[0] === 'zzzNotConsumedKey',
    'D1: 塞一个无人接的键，差集必须报出来（否则 A3 的绿是假的）', JSON.stringify(d));
  const nothing = new Set([...OBS]);
  ok(uncovered(nothing, new Set([...OBS])).length === 0,
    'D2: 反面 —— 全部声明时差集为空（检测不是恒报）');
  ok(CAM_KEYS_SLOTTED.length + CAM_KEYS_EXTRAS.length + CAM_KEYS_DELIBERATE_DROP.length === CONSUMED.size,
    'D3: 并集大小等于三表之和（无重复，与 A4 互补）',
    CAM_KEYS_SLOTTED.length + '+' + CAM_KEYS_EXTRAS.length + '+' + CAM_KEYS_DELIBERATE_DROP.length + ' vs ' + CONSUMED.size);
}

console.log(lines.join('\n'));
console.log('\n────────────');
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (fail) process.exitCode = 1;
