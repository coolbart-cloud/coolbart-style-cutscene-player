#!/usr/bin/env node
/**
 * _probe_anchor_12algo.mjs — 12 算法锚点覆盖探针（第36轮·工单 L0~L5）
 *
 * 守什么：8 条与锚点有关的算法路径「能产出/能保留/能读回」，4 条自然语言算法「不接锚点」。
 *   A 静态接线：每条算法找到它真正的实现文件，断言该文件对 anchor 的接线状态（有/刻意无）
 *   B 词典闭合：30 锚点 × 中英规范名全部回指自身；10 类技术/物体词不误命中
 *   C API 提醒：字段语义 30 项 + 8 类消费者；契约 enums.anchor = 30；两条 buildSystemPrompt 均含锚点词表
 *   D 往返：分镜行显式 anchor=（id / 中文 label）→ 宏；宏 → 分镜行「锚点=」→ 再回宏
 *   E 零回归：无锚点输入不得凭空产出锚点
 *
 * 只读、离线、零 server。返回码：0 全绿 / 1 有红。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { ANCHOR_GROUPS, ANCHOR_LEXICON, matchAnchorFromText } from '../js/cinematic-grammar.js?v=202612292140';
import { parseShotLine, macroToStoryboard } from '../js/translation-agent.js?v=202612292140';
import { normalizeStoryboardIR, STORYBOARD_IR_SCHEMA, SB_IR_ENUMS } from '../js/converters/storyboard-ir.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { buildSystemPrompt } from '../js/dynamic-prompt-engine.js?v=202612292140';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const countAnchor = (rel) => (read(rel).match(/anchor/gi) || []).length;

const IDS = Object.keys(ANCHOR_GROUPS);

// ── A. 静态接线矩阵 ────────────────────────────────────────────────
console.log('\n── A. 12 算法接线（8 接 / 4 不接）──────────────────');
{
  // 要接的 8 条：按「真正实现文件」检查，不按薄包装 api/*.js（它们只转发）
  // ★ 第37轮：1 号（1→2 本地）**改判为接**。第36轮判「不接」的依据是「特写族恒 0」，
  //   复测推翻（特写由情绪强度驱动可达，只是不看显式取景指令）⇒ 承载点落在
  //   cinematic-analyzer 的取景指令解析（framingShot/framingAnchor）+ translation-agent 的渲染。
  const WIRED = [
    ['1 故事→分镜 本地', 'js/cinematic-analyzer.js', 1,
      '取景指令→framingAnchor（第37轮 L1）；渲染在 translation-agent「锚点=<label>」'],
    ['2 故事→分镜 API', 'js/converters/storyboard-ir.js', 1],
    ['3 故事→宏 本地', 'js/converters/local/story_to_macro.js', 1],
    ['4 故事→宏 API', 'server.mjs', 1],
    ['7 分镜→宏 本地', 'js/translation-agent.js', 1],
    ['8 分镜→宏 API', 'docs/field-semantics.json', 1],
    ['11 宏→分镜 本地', 'js/translation-agent.js', 1],
    ['12 宏→分镜 API', 'js/converters/reverse-parse.js', 1],
  ];
  for (const [name, rel, min, note] of WIRED) {
    const n = countAnchor(rel);
    ok(n >= min, `${name}：${rel} 锚点接线 ${n} 处（需 ≥${min}）`, note || '');
  }
  // 不接的 4 条：自然语言载体，任何 anchor 接线都是技术碎片泄漏
  const NOT_WIRED = [
    ['5 分镜→故事 本地', 'js/converters/local/storyboard_to_story.js'],
    ['6 分镜→故事 API', 'js/converters/api/storyboard_to_story.js'],
    ['9 宏→故事 本地', 'js/converters/local/macro_to_story.js'],
    ['10 宏→故事 API', 'js/converters/api/macro_to_story.js'],
  ];
  for (const [name, rel] of NOT_WIRED) {
    ok(countAnchor(rel) === 0, `${name}：${rel} 刻意零锚点`, `实际 ${countAnchor(rel)} 处`);
  }
}

// ── B. 词典闭合（穷举对照）─────────────────────────────────────────
console.log('\n── B. 词典闭合：30 锚点中英规范名全回指 ────────────');
{
  const badEn = [];
  for (const id of IDS) {
    for (const alias of String(ANCHOR_GROUPS[id].en || '').split(',').map(s => s.trim()).filter(Boolean)) {
      const got = matchAnchorFromText('the camera focuses on the ' + alias + ' of the hero');
      if (got !== id) badEn.push(`${id}:"${alias}"→${got}`);
    }
  }
  ok(badEn.length === 0, '30 锚点的英文规范名全部回指自身', badEn.slice(0, 6).join('；'));

  const badCn = [];
  for (const id of IDS) {
    const got = matchAnchorFromText('对准他的' + ANCHOR_GROUPS[id].label);
    if (got !== id) badCn.push(`${id}:"${ANCHOR_GROUPS[id].label}"→${got}`);
  }
  ok(badCn.length === 0, '30 锚点的中文 label 全部回指自身', badCn.join('；'));

  ok(IDS.every(id => ANCHOR_LEXICON.some(e => e.anchor === id)), '每个锚点至少有一条触发词');

  const NEG = ['镜头缓缓推近', '故事的开头', '一个念头', '街头的灯', '钟头', '画面的尽头',
    '目标就在前方', '目的很明确', '他满足了', '粮食不足', '踢足球', '山脚下有条河',
    '他拔出匕首', '首席大法官', '石头滚落', '木头断裂', '并肩作战', '转身就走', '手机响了', '帮手赶到'];
  const badNeg = NEG.filter(t => matchAnchorFromText(t) !== null)
    .map(t => `${t}→${matchAnchorFromText(t)}`);
  ok(badNeg.length === 0, `负向 ${NEG.length} 例（技术/物体/非取景搭配）全部 null`, badNeg.join('；'));

  // 取景实词必须仍命中（不能被负向断言误伤）
  const POS = [['他握紧拳头', 'hands'], ['抬头看天', 'head'], ['点头', 'head'],
    ['他上半身赤裸', 'upper'], ['下半身浸在水里', 'lower'], ['胸口一紧', 'upper'],
    ['颈侧有疤', 'neck'], ['披风扬起', 'cape'], ['腰带闪了一下', 'belt']];
  const badPos = POS.filter(([t, e]) => matchAnchorFromText(t) !== e)
    .map(([t, e]) => `${t}→${matchAnchorFromText(t)}（期望 ${e}）`);
  ok(badPos.length === 0, `正向 ${POS.length} 例（含旧误命中修复后的实词）全部正确`, badPos.join('；'));
}

// ── C. API 提醒（4 条 API 路径的 5 个注入点）───────────────────────
console.log('\n── C. API 提醒：字段语义 / 契约 / schema / 提示词 ──');
{
  const fsem = JSON.parse(read('docs/field-semantics.json'));
  const a = fsem.shot.anchor;
  const valCount = (a.values.match(new RegExp(IDS.join('|'), 'g')) || []).length;
  ok(valCount === 30, 'field-semantics.values 列全 30 个锚点', `实际 ${valCount}`);
  ok(a.required_with.length === 8, 'field-semantics.required_with = 8 类消费者', `实际 ${a.required_with.length}`);
  ok(/\bsubject\b/.test(a.semantic), 'field-semantics.semantic 写明 orbit/move 的 subject 约束');

  const contract = JSON.parse(read('docs/cli-contract.json'));
  const ce = contract.enums.anchor || [];
  ok(ce.length === 30 && IDS.every(k => ce.includes(k)), 'cli-contract.enums.anchor = 30 键且与 ANCHOR_GROUPS 全等');

  const schemaAnchor = STORYBOARD_IR_SCHEMA.properties.shots.items.properties.anchor;
  ok(!!schemaAnchor && schemaAnchor.enum.length === 30, '分镜 IR schema 有 anchor 属性（30 枚举）');
  ok(SB_IR_ENUMS.anchor && SB_IR_ENUMS.anchor.length === 30, '分镜 IR 枚举注入含 anchor（30）');

  for (const dir of ['story_to_storyboard', 'storyboard_to_macro']) {
    const p = buildSystemPrompt(dir, 'fight', {});
    ok(p.includes('anchor') && p.includes('rightProp'),
      `buildSystemPrompt(${dir}) 含锚点词表（30 键）`);
  }

  const norm = normalizeStoryboardIR({ shots: [{ at: 0, cameraType: 'cut', anchor: 'head' }] });
  ok(norm.ir.shots[0].extras && norm.ir.shots[0].extras.anchor === 'head',
    'normalize 接受顶层 anchor → extras.anchor');
  const bad = normalizeStoryboardIR({ shots: [{ at: 0, cameraType: 'cut', anchor: 'nonsense' }] });
  ok(!bad.ir.shots[0].extras?.anchor && bad.notes.some(n => n.includes('anchor')),
    '非法 anchor 丢弃并留 notes（不静默）');
}

// ── D. 往返（2→3 读回 / 3→2 回写）─────────────────────────────────
console.log('\n── D. 往返：显式锚点读回 + 3→2 回写 ────────────────');
{
  const l1 = parseShotLine('镜头1 (0-3s)：特写·平视 | 英雄抬眼 | anchor=head');
  ok(l1 && l1.anchor === 'head', 'parseShotLine 认 anchor=head', JSON.stringify(l1 && l1.anchor));
  const l2 = parseShotLine('镜头2 (3-6s)：特写·平视 | 握紧拳头 | 锚点=右手');
  ok(l2 && l2.anchor === 'right_hand', 'parseShotLine 认 锚点=<中文label>', JSON.stringify(l2 && l2.anchor));
  const l3 = parseShotLine('镜头3 (6-8s)：特写·平视 | 抬眼 | anchor=nonsense');
  ok(l3 && l3.anchor === null && l3.anchorRaw === 'nonsense', '非法 anchor 不猜（null + 原文留痕）');

  const m = storyboard_to_macro('镜头1 (0-3s)：特写·平视 | 英雄抬眼 | anchor=head\n');
  ok(m.ok && /anchor=head/.test(m.output || ''), '2→3 本地：显式锚点落进宏', (m.output || '').slice(0, 80));

  const macro = `[场景]
type=plains

[人物A]
skin=hero
pos=-1,0,0

[人物B]
skin=guard
pos=1,0,0

[镜头]
0: cut shot=close_up subject=A anchor=head dur=3
4: fade_out dur=1.5

[字幕]
`;
  const sb = macroToStoryboard(macro);
  ok(/锚点=头/.test(sb), '3→2 本地：锚点回写为「锚点=头」', sb.split('\n').slice(0, 4).join(' / '));
}

// ── E. 零回归：无锚点输入不得凭空产出 ──────────────────────────────
console.log('\n── E. 零回归：无锚点输入不产锚点 ──────────────────');
{
  const sbPlain = '镜头1 (0-4s)：远景·平视 | 英雄走来\n镜头2 (4-8s)：中景·平视 | 两人相视而立 → 固定机位\n';
  const r = storyboard_to_macro(sbPlain);
  ok(r.ok && /anchor=/.test(r.output || ''), '2→3：无锚点分镜 → 宏补默认 anchor（第101轮W2）');

  const macroPlain = `[场景]
type=plains

[人物A]
skin=hero
pos=-1,0,0

[人物B]
skin=guard
pos=1,0,0

[镜头]
0: cut shot=medium subject=center
4: fade_out dur=1.5

[字幕]
`;
  const sb2 = macroToStoryboard(macroPlain);
  ok(!/锚点=/.test(sb2), '3→2：无锚点宏 → 分镜无「锚点=」');
}

console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
