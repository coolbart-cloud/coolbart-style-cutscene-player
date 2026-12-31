/**
 * P-s21-blocks-evidence.mjs — 第92轮·05-U3 判据：分支 1（结构化五区块）A 级证据
 * ============================================================
 * 守什么：五区块分镜走「事实层 + 确定性渲染」（blockDataToStory，reverse-parse 同源）时，
 *   三项关键信息必须齐出：① 场景中文名（不再是英文 type）② 氛围标签（time/weather
 *   被渲染器消费）③ 器械白描括注（support= 不再整条丢弃，第 P0 轮修复）。
 *   外加：动作按注册表标准用语（cn[0]）出现。
 * 口径统一：产出同时必须过 06 的 verifyStory（零技术碎片）——两键 verify 口径同源。
 *
 * 用法：node 判据/P-s21-blocks-evidence.mjs
 */
import { storyboard_to_story } from '../js/converters/local/storyboard_to_story.js?v=202612292140';
import { verifyStory } from '../js/converters/storyboard-to-story-pipeline.js?v=202612292140';
import { sceneTypeLabel, SCENE_TIME_LABELS, getActionMeta } from '../js/node-registry.js?v=202612292140';
import { supportPhrase } from '../js/converters/reverse-parse.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.log('  ✗', label); }
};

const BLOCK = [
  '[场景]',
  'type=plains',
  'time=night',
  '',
  '[人物A]',
  'skin=hero pos=0,0,0',
  '0.5: wave dur=2',
  '',
  '[人物B]',
  'skin=guard pos=3,0,0',
  '1.0: nod dur=2',
  '',
  '[镜头]',
  '0: cut shot=WIDE subject=A support=handheld dur=3',
].join('\n');

const sceneCn = sceneTypeLabel('plains');
const nightCn = SCENE_TIME_LABELS['night'] || '夜晚';
const waveCn = getActionMeta('wave').cn[0];
const nodCn = getActionMeta('nod').cn[0];
const supportCn = supportPhrase('handheld');   // （采用手持拍摄）
ok(!!sceneCn && !!supportCn, 'A0 运行时真值可得（sceneTypeLabel/supportPhrase 非空）');

const r = storyboard_to_story(BLOCK);
ok(r.ok === true && (r.output || '').trim().length > 0, 'A1 分支 1 产出非空');
ok((r.reasoning || {}).mode === 'local-blocks', 'A2 走的是区块分支（mode=local-blocks）');

ok(r.output.includes(sceneCn), `A3 场景中文名「${sceneCn}」齐出（不再是英文 type）`);
ok(!r.output.includes('plains'), 'A4 英文 type 不回显');
ok(r.output.includes(nightCn), `A5 氛围标签「${nightCn}」被消费（time=night 不再丢弃）`);
ok(r.output.includes(supportCn), `A6 器械白描括注「${supportCn}」齐出`);
ok(r.output.includes(waveCn) && r.output.includes(nodCn),
  `A7 动作用注册表标准用语（${waveCn}/${nodCn}）`);

const frag = verifyStory(r.output).filter(e => e.includes('残留技术碎片'));
ok(frag.length === 0, 'A8 产出零技术碎片（与 06 verify 口径同源）');
ok(r.output.includes('手持'), 'A9 白描带画面感（手持）而非英文键 handheld');
ok(!/\bsupport\s*=/i.test(r.output) && !r.output.includes('handheld'), 'A10 英文键不回显');

console.log(`\n[P-s21-blocks-evidence] 通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
