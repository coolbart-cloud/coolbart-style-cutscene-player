/**
 * Q223-verify-macro2sb.mjs — 3→2（宏→分镜）信息保真验证（第223轮）
 *
 * 针对本轮修复的 4 个信息丢失点，各设一条断言：
 *   S1 多行场景参数透传（原 sections.scene 字符串赋值互相覆盖 ⇒ time/weather 全丢）
 *   S2 字幕保留（原 split(',')≥3 判据与真实格式不匹配 ⇒ 字幕 100% 丢）
 *   S3 trajectory 保留（原无解析器 + camNames 泛化 ⇒ 运镜名必丢）
 *   S4 边界动作保留（原右开区间 + cam.time+3 上界 ⇒ 3 秒后的动作被丢）
 *   S5 每镜动作数不限（原 slice(0,2)）
 *   S6 占位串不再伪成功（原返回非空占位串 ⇒ ok=true）
 *
 * 用法：node 判据/Q223-verify-macro2sb.mjs
 */
import * as reg from '../js/converters/registry.js?v=202612292140';
import { SCENE_TIME_LABELS, SCENE_WEATHER_LABELS } from '../js/node-registry.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => {
  if (c) { pass++; console.log('  OK ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  x ' + name + (extra ? '  ' + extra : '')); }
};

reg.setConvertMode('local');

// ── 全要素宏 ────────────────────────────────────────────────
const MACRO = [
  '[场景]', 'type=forest', 'time=night', 'weather=rain',
  '[人物A]', 'skin=hero',
  '0.5: sit dur=2.5',
  '3.1: wave dur=2',
  '5.0: nod dur=1',
  '[人物B]', 'skin=guard',
  '6.1: nod dur=1',
  '[镜头]',
  '0.5: cut shot=extreme_wide',
  '3.1: cut shot=wide',
  '3.1: move trajectory=拉镜 dur=2',
  '7.2: fade_out dur=1',
  '[字幕]',
  '3: 英雄 "你好！" dur=2',
].join('\n');

const r = await reg.convert('macro_to_storyboard', MACRO);
console.log('=== 3→2（宏→分镜）信息保真验证 ===');
console.log('ok=' + r.ok + ' 长度=' + r.output.length + '\n' + r.output + '\n---');

ok(r.ok === true, 'S0 全要素宏可正常转换');
// 原断言用 `time=night` / `weather=rain`。场景氛围此后收敛为**中文化**
// （node-registry 的 SCENE_TIME_LABELS / SCENE_WEATHER_LABELS 是唯一真值），
// 英文键值不再出现在渲染文本里，于是断言过期 —— 但 time/weather 并没有丢。
// 改为从真值表取期望词：不锁中文字面量，映射表改词本判据自动跟随。
const wantTime = SCENE_TIME_LABELS.night;
const wantWeather = SCENE_WEATHER_LABELS.rain;
ok(r.output.includes(wantTime) && r.output.includes(wantWeather),
  'S1 多行场景参数透传（时间/天气按中文真值表落到渲染文本）',
  `期望「${wantTime}/${wantWeather}」`);
// ★ 判别力自证：删掉宏里的 time/weather 再转一次，渲染文本必须**不**出现那两个词。
//   否则 S1 可能只是「输出里本来就有雨字」之类的恒真。
{
  const noAtm = MACRO.split('\n').filter(l => l.trim() !== 'time=night' && l.trim() !== 'weather=rain').join('\n');
  const rNoAtm = await reg.convert('macro_to_storyboard', noAtm);
  ok(rNoAtm.ok === true && !rNoAtm.output.includes(wantTime) && !rNoAtm.output.includes(wantWeather),
    'S1b 反面：宏里没有 time/weather 时渲染文本不得出现这两个词（证明 S1 不是恒真）',
    (rNoAtm.output.split('\n')[0] || '').slice(0, 40));
}
ok(r.output.includes('你好'), 'S2 字幕保留');
ok(r.output.includes('拉镜') && !r.output.includes('推拉'), 'S3 trajectory 保留（未泛化）');
// S4：6.1s 的 nod 必须出现在某个镜头行里（最后一个镜头 7.2 之后仍有 6.1 的动作）
ok(/6\.1/.test(r.output) || r.output.includes('点头'), 'S4 边界动作（6.1 nod）保留');
// S5：第一个镜头窗口 0.5~3.1 内只有 sit；把多个动作放进同一窗口再验
const MACRO2 = [
  '[场景]', 'type=plains',
  '[人物A]', 'skin=hero',
  '0.5: sit dur=1', '1.0: wave dur=1', '1.5: nod dur=1', '2.0: bow dur=1',
  '[镜头]', '0.5: cut shot=wide', '9.0: cut shot=medium',
].join('\n');
const r2 = await reg.convert('macro_to_storyboard', MACRO2);
const cnt = (r2.output.match(/人物[AB]/g) || []).length;
ok(cnt >= 4, 'S5 每镜动作数不受 slice(0,2) 限制', '实得 ' + cnt + ' 个动作');

// S6：占位串不得再以 ok=true 出现
const r3 = await reg.convert('macro_to_storyboard', '镜头1 (0-2.6s)：远景 | 挥手');
ok(r3.ok === false && r3.output === '', 'S6 占位串不再伪成功（显式失败）',
  'ok=' + r3.ok + ' errors=' + JSON.stringify(r3.errors));

// ── B：2→1 契约分裂修复（两种输入格式都应可用）────────────────
const BLOCKS = ['[场景]', 'type=forest', '[人物A]', 'skin=hero', '0.5: sit dur=2.5',
  '[镜头]', '0.5: cut shot=wide', '[字幕]', '3: 英雄 "你好！" dur=2'].join('\n');
const bBlocks = await reg.convert('storyboard_to_story', BLOCKS);
ok(bBlocks.ok === true && bBlocks.output.length > 10, 'B1 2→1 支持区块头输入（原空串）', bBlocks.output.length + ' 字');
const bFree = await reg.convert('storyboard_to_story', '镜头1 (0-2.6s)：远景·俯视 | 挥手 → 固定机位');
ok(bFree.ok === true, 'B2 2→1 仍支持全角冒号自由文本（原路径零改动）');
const sbChain = (await reg.convert('story_to_storyboard', '英雄走进酒馆，向守卫挥手打招呼。')).output;
const bChain = await reg.convert('storyboard_to_story', sbChain);
ok(bChain.ok === true, 'B3 2→1 自洽链（1→2 产出 → 2→1）可用');

// ── E：2→3 输入格式门禁 ────────────────────────────────────────
const eBad = await reg.convert('storyboard_to_macro', '这不是分镜，随便一段文字');
ok(eBad.ok === false && eBad.output === '', 'E1 2→3 拒绝非分镜输入（原静默产默认宏）');
const eGood = await reg.convert('storyboard_to_macro', '[场景]\ntype=plains\n[人物A]\nskin=hero\n1: wave 挥手 dur=2.0\n[镜头]\n0: fade_in dur=1.0\n');
ok(eGood.ok === true, 'E2 2→3 正常分镜仍可用', eGood.output.length + ' 字');

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
