#!/usr/bin/env node
/**
 * P-anchor-wiring.mjs — 锚点链路判据（第34轮·工单J）。
 *
 * 守什么：第33轮工单 A~F + 第34轮 G~I 落地后的四条不可回退性质。
 *   ① 口径一致：ANCHOR_GROUPS / ANCHOR_DEFAULT_SHOT / shot-lexicon / shot-tag-system / ANCHOR_POS
 *      五张表恒 30 项且键集相同（旧版 30/15/0 三种口径并存）。
 *   ② 语义精度：matchAnchorFromText 正向命中正确 id；负向非部位搭配不得误命中
 *      （旧版「转身」「身边」「手机」「帮手」「并肩」全误命中）。
 *   ③ 预设落地：12 预设 anchor 解析数 = 编译事件数（零丢失）；
 *      close_up/extreme_close 行 anchor 恒为 head；非特写行不得出现 anchor。
 *   ④ 转译链路：desc 含部位词 → cut/rig 行带 anchor=；无部位词 → 输出与基线逐字节一致。
 *
 * 数据来源：js/cinematic-grammar.js、js/shot-lexicon.js、js/shot-tag-system.js、
 *           cut-player.html、js/macro-system.js、js/translation-agent.js、js/presets/**
 */

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { ANCHOR_GROUPS, ANCHOR_DEFAULT_SHOT, matchAnchorFromText } from '../js/cinematic-grammar.js?v=202612292140';
import { ANCHOR_LEXICON as SHOT_LEXICON_ANCHORS } from '../js/shot-lexicon.js?v=202612292140';
import { parseMacroLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { planCameraEvents } from '../js/translation-agent.js?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

const GROUPS = Object.keys(ANCHOR_GROUPS);
const SET = new Set(GROUPS);

// ── ① 五表口径一致 ────────────────────────────────────────
console.log('\n── ① 锚点口径一致（30 项五表对齐）─────────────────');
{
  ok(GROUPS.length === 30, `ANCHOR_GROUPS 恒 30 键`, `实际 ${GROUPS.length}`);

  const shots = Object.keys(ANCHOR_DEFAULT_SHOT);
  ok(shots.length === 30 && shots.every(k => SET.has(k)) && GROUPS.every(k => shots.includes(k)),
    'ANCHOR_DEFAULT_SHOT 与 ANCHOR_GROUPS 键集相同', `实际 ${shots.length}`);

  const lex = Object.keys(SHOT_LEXICON_ANCHORS);
  const lexMiss = GROUPS.filter(k => !lex.includes(k));
  ok(lexMiss.length === 0, 'shot-lexicon 覆盖全部 30 键', `缺 ${lexMiss.join(',')}`);

  const tagSrc = readFileSync(path.join(ROOT, 'js', 'shot-tag-system.js'), 'utf8');
  const tagKeys = [...tagSrc.matchAll(/dim:\s*'anchor',\s*key:\s*'(\w+)'/g)].map(m => m[1]);
  const tagMiss = GROUPS.filter(k => !tagKeys.includes(k));
  ok(tagMiss.length === 0, 'shot-tag-system 覆盖全部 30 键', `缺 ${tagMiss.join(',')}`);

  const html = readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const posBlock = html.slice(html.indexOf('const ANCHOR_POS = {'));
  const posKeys = [...posBlock.slice(0, posBlock.indexOf('};')).matchAll(/^\s{2}(\w+):\s*\{/gm)].map(m => m[1]);
  const posMiss = GROUPS.filter(k => !posKeys.includes(k));
  ok(posMiss.length === 0, 'cut-player ANCHOR_POS 降级表覆盖全部 30 键', `缺 ${posMiss.join(',')}`);
}

// ── ② 语义精度 ────────────────────────────────────────────
console.log('\n── ② matchAnchorFromText 精度 ────────────────────');
{
  const POS = [
    ['英雄的眼神闪过一丝迟疑', 'head'],
    ['守卫缓缓握紧右拳', 'right_hand'],
    ['他左脚向前踏出半步', 'left_leg'],
    ['披风在风中扬起', 'cape'],
    ['腰带上的徽章闪了一下', 'belt'],
    ['胸口传来一阵刺痛', 'upper'],
    ['肩膀被剑锋擦过', 'shoulder'],
    ['握紧双手', 'hands'],
    ['他身体微微一震', 'upper'],
    ['整个人立在原地', 'full'],
    ['颈侧有一道疤', 'neck'],
    ['左手指尖发抖', 'leftIndexTip'],
    ['胸甲反光', 'chestplate'],
  ];
  const badPos = POS.filter(([t, exp]) => matchAnchorFromText(t) !== exp)
    .map(([t, exp]) => `「${t}」→${matchAnchorFromText(t) ?? 'null'}（期望 ${exp}）`);
  ok(badPos.length === 0, `正向 ${POS.length} 例全部命中正确 id`, badPos.join('；'));

  // 负向：这些句子不含「可用于取景的部位词」，恒返回 null。
  //   「手指远处的塔」不在列表：手指本身是部位词，字面歧义无法消除（见手册 §6.4）。
  const NEG = ['他转身走向门口', '身边的风很大', '手机响了', '帮手赶到',
    '并肩作战', '背景里的塔', '顺手关上门', '他随手一挥'];
  const badNeg = NEG.filter(t => matchAnchorFromText(t) !== null)
    .map(t => `「${t}」→${matchAnchorFromText(t)}`);
  ok(badNeg.length === 0, `负向 ${NEG.length} 例全部为 null`, badNeg.join('；'));

  // 值域：任何返回都必须是合法 id
  const all = [...POS.map(x => x[0]), ...NEG];
  const illegal = all.map(t => matchAnchorFromText(t)).filter(v => v !== null && !SET.has(v));
  ok(illegal.length === 0, '返回值恒为 ANCHOR_GROUPS 内合法 id', illegal.join(','));
}

// ── ③ 12 预设落地 ─────────────────────────────────────────
console.log('\n── ③ 12 预设锚点落地 ─────────────────────────────');
{
  const load = async (dir) => {
    const out = [];
    for (const f of readdirSync(path.join(ROOT, '过期/旧预设冗余-20261228/presets', dir))) {
      if (!f.endsWith('.mjs') || f === 'index.mjs') continue;
      const mod = await import(`../过期/旧预设冗余-20261228/presets/${dir}/${f}`);
      for (const [k, v] of Object.entries(mod)) {
        const arr = Array.isArray(v) ? v : [v];
        for (const p of arr) if (p && (p.macro || p.text)) out.push([p.name || k, p.macro || p.text]);
      }
    }
    return out;
  };
  const presets = [...await load('basic'), ...await load('cinematic')];

  // ③-a 生效路径：主页面 game.js _loadPreset 用 macroToLanguage(macro) 读 **camera 结构化数组**，
  //   不读预设里的 macro 文本块（第34轮实证：只改文本块 ⇒ 主页面 anchor 恒 0）。
  //   这里按 game.js 的真实取数口径重建 12 预设。
  const live = [];
  {
    const { MACRO_LIBRARY, FIGHT_25, FIGHT_30, FIGHT_35 } = await import('../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140');
    live.push(['greeting', MACRO_LIBRARY.greeting], ['conversation', MACRO_LIBRARY.conversation],
      ['celebration', MACRO_LIBRARY.celebration], ['fight_25', FIGHT_25],
      ['fight_30', FIGHT_30], ['fight_35', FIGHT_35]);
    const CIN = await import('../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140');
    for (const [k, v] of Object.entries(CIN.CINEMATIC_MACRO_LIBRARY)) live.push([k, v]);
  }
  const CLOSE_RE = /^(closeup|close_up|extreme_close|extreme_closeup)$/;
  let liveClose = 0, liveCloseA = 0, liveOtherA = 0;
  const liveBad = [];
  for (const [name, p] of live) {
    if (!p || !Array.isArray(p.camera)) { liveBad.push(`${name} 无 camera 数组`); continue; }
    for (const c of p.camera) {
      const isClose = CLOSE_RE.test(String(c.shotType || ''));
      if (isClose) { liveClose++; if (c.anchor === 'head') liveCloseA++; else liveBad.push(`${name}@${c.time} shot=${c.shotType} anchor=${c.anchor ?? 'null'}`); }
      else if (c.anchor) { liveOtherA++; liveBad.push(`${name}@${c.time} 非特写却带 anchor=${c.anchor}`); }
    }
  }
  ok(live.length === 12, '生效路径覆盖 12 预设（MACRO_LIBRARY + FIGHT_* + CINEMATIC_*）', `实际 ${live.length}`);
  ok(liveClose > 0 && liveCloseA === liveClose, '生效路径：特写族条目全部 anchor=head', liveBad.join('；'));
  ok(liveOtherA === 0, '生效路径：非特写条目不误带 anchor', `实际 ${liveOtherA}`);
  process.stdout.write(`    （生效路径特写条目 ${liveClose} 条，全部带 anchor=head）\n`);

  // ③-b 文本路径：预设里的 macro 文本块（导出/复制宏/验收用）解析→编译零丢失
  let lensSum = 0, parsedSum = 0, evSum = 0;
  const drift = [], nonClose = [], closeBad = [];
  for (const [name, text] of presets) {
    const m = parseMacroLanguage(text);
    const cams = m.camera || [];
    const withA = cams.filter(c => c.anchor);
    const tl = macroToTimeline(m);
    const evA = tl.filter(e => e.action && String(e.action.type).startsWith('camera') && e.action.anchor).length;
    lensSum += cams.length; parsedSum += withA.length; evSum += evA;
    if (withA.length !== evA) drift.push(`${name} ${withA.length}→${evA}`);

    for (const c of cams) {
      const isClose = CLOSE_RE.test(String(c.shotType || ''));
      if (isClose && c.anchor !== 'head') closeBad.push(`${name}@${c.time} shot=${c.shotType} anchor=${c.anchor ?? 'null'}`);
      if (!isClose && c.anchor) nonClose.push(`${name}@${c.time} shot=${c.shotType} anchor=${c.anchor}`);
    }
  }

  ok(presets.length >= 12, `文本路径：预设数量 ≥12`, `实际 ${presets.length}`);
  ok(parsedSum > 0, '文本路径：存在锚点声明', `解析带锚点 ${parsedSum}`);
  ok(drift.length === 0, '文本路径：解析锚点数 = 编译事件锚点数（零丢失）', drift.join('；'));
  ok(closeBad.length === 0, '文本路径：特写族行 anchor 恒为 head', closeBad.join('；'));
  ok(nonClose.length === 0, '文本路径：非特写族行不带 anchor', nonClose.join('；'));
  process.stdout.write(`    （文本路径镜头 ${lensSum} 条 / 带锚 ${parsedSum} 条 / 编译事件 ${evSum} 个）\n`);
}

// ── ④ 转译链路 ────────────────────────────────────────────
console.log('\n── ④ 转译链路（cut/shot 与 rig 两线）──────────────');
{
  const base = {
    angle: 0, distance: 12, explicit: false, orbitInfo: null, elevRad: null,
    startT: 0, shotDur: 5, lens: null, support: null, relation: null,
    anchor: null, orbitGeo: null,
  };
  const cut = (o) => (planCameraEvents({ ...base, ...o })[0] || '');

  // 静态线
  const cutWith = cut({ shotType: '特写', hasFight: false, trajectory: '固定机位', anchor: 'head' });
  ok(/^0: cut shot=\S+ subject=\S+ anchor=head/.test(cutWith), 'cut 行携带 anchor=head', cutWith);
  const cutNo = cut({ shotType: '特写', hasFight: false, trajectory: '固定机位' });
  ok(/anchor=head\b/.test(cutNo), '第101轮W2：无显式锚点时 cut 行补默认锚点（特写→head）', cutNo);

  // 运镜线（第34轮·工单I）
  const rigWith = cut({ shotType: '中景', hasFight: false, trajectory: '缓慢推近', anchor: 'head' });
  ok(/^0: rig rig=\S+ subject=A dur=[\d.]+ anchor=head/.test(rigWith),
    'rig 行携带 anchor 且主体收敛到 A', rigWith);
  const rigNo = cut({ shotType: '中景', hasFight: false, trajectory: '缓慢推近' });
  ok(/^0: rig rig=\S+ subject=A dur=[\d.]+ anchor=upper$/.test(rigNo),
    '第101轮W2：无显式锚点时 rig 行 subject=A 且补默认锚点（中景→upper）', rigNo);

  // 过肩不挂锚点（执行层早退，写了也是死写）
  const ots = cut({ shotType: '过肩', hasFight: false, trajectory: '固定机位', anchor: 'head' });
  ok(/anchor=head\b/.test(ots), '第101轮W2：过肩行携带锚点（执行层 OTS 分支已消费 lookAt）', ots);

  // anchor=null 与不传 anchor 必须逐字节一致
  const a1 = cut({ shotType: '中景', hasFight: false, trajectory: '缓慢推近', anchor: null });
  const a2 = cut({ shotType: '中景', hasFight: false, trajectory: '缓慢推近' });
  ok(a1 === a2, '显式 null 与缺省输出逐字节一致', `${a1} ≠ ${a2}`);
}

// ── ⑤ 锚点覆盖面（第36轮·工单 L1/L2/L3 新增三条）────────────
console.log('\n── ⑤ 词典闭合 / 契约枚举 / IR 接收 ─────────────────');
{
  // ⑤-a 词典闭合：30 锚点的中英规范名必须全部回指自身。
  //   旧表 33 条英文别名走不到正确 id（neck→null、left arm→null、feet→lower…）、
  //   「上半身/下半身」两个中文 label 也走不到 ⇒ 属于「举例式词典」而不是「穷举式对照」。
  const badEn = [];
  for (const id of GROUPS) {
    for (const alias of String(ANCHOR_GROUPS[id].en || '').split(',').map(s => s.trim()).filter(Boolean)) {
      const got = matchAnchorFromText('the camera focuses on the ' + alias + ' of the hero');
      if (got !== id) badEn.push(`${id}:"${alias}"→${got}`);
    }
  }
  ok(badEn.length === 0, '英文规范名全部回指自身（33→0）', badEn.slice(0, 5).join('；'));

  const badCn = [];
  for (const id of GROUPS) {
    const got = matchAnchorFromText('对准他的' + ANCHOR_GROUPS[id].label);
    if (got !== id) badCn.push(`${id}:"${ANCHOR_GROUPS[id].label}"→${got}`);
  }
  ok(badCn.length === 0, '中文 label 全部回指自身（含 上半身/下半身）', badCn.join('；'));

  // ⑤-b 契约枚举：cli-contract.enums.anchor 必须与 ANCHOR_GROUPS 全等（API 提醒的值域来源）
  const contract = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'cli-contract.json'), 'utf8'));
  const ce = (contract.enums && contract.enums.anchor) || [];
  ok(ce.length === GROUPS.length && GROUPS.every(k => ce.includes(k)),
    'cli-contract.enums.anchor 与 ANCHOR_GROUPS 全等', `实际 ${ce.length}`);

  // ⑤-c 分镜 IR 接收：顶层 anchor 归一进 extras；非法值丢弃 + 留痕
  const { normalizeStoryboardIR } = await import('../js/converters/storyboard-ir.js?v=202612292140');
  const good = normalizeStoryboardIR({ shots: [{ at: 0, cameraType: 'cut', anchor: 'head' }] });
  const bad = normalizeStoryboardIR({ shots: [{ at: 0, cameraType: 'cut', anchor: 'nonsense' }] });
  ok(good.ir.shots[0].extras && good.ir.shots[0].extras.anchor === 'head'
    && !bad.ir.shots[0].extras?.anchor && bad.notes.some(n => n.includes('anchor')),
    '分镜 IR 接收顶层 anchor（合法落地 / 非法留痕）');
}

// ── 汇总 ──────────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
