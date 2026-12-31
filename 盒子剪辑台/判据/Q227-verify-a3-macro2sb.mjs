/**
 * Q227-verify-a3-macro2sb.mjs — 第227轮 A3 验证：local 3→2 收口解析器 + shotType 归一 + duration 透传
 *
 * 覆盖：
 *   T1-T3  shotType 三态归一（中文别名 / 大写规范名 / 小写宏 key）—— 原实现只认小写，另两态静默回落「中景」
 *   T4-T5  运镜名：trajectory= 定向提取 + rig= 兜底
 *   T6     字幕结构化保留
 *   T7     场景参数全量透传（time/weather/fog/particles）
 *   T8     duration 透传（末镜头窗口上界）
 *   T9-T11 边界：空输入 / 无结构输入 / 自写解析器已删（无 sections 残留）
 *   T12    端到端 3→2 仍 ok
 */
import { macroToStoryboard } from '../js/translation-agent.js?v=202612292140';
import * as reg from '../js/converters/registry.js?v=202612292140';
import { SCENE_TIME_LABELS, SCENE_WEATHER_LABELS } from '../js/node-registry.js?v=202612292140';
import { readFileSync } from 'node:fs';

reg.setConvertMode('local');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

/** 组装宏：shotLine 为 [镜头] 首行；camExtra 为同区块内附加镜头行（move/orbit/follow） */
const mk = (shotLine, camExtra = []) => [
  '[场景]', 'type=forest', 'time=night', 'weather=rain',
  '[人物A]', 'skin=hero', '0.5: wave dur=2',
  '[镜头]', '0.5: ' + shotLine, ...camExtra,
  '[字幕]', '1: A "你好！" dur=2',
].join('\n');

console.log('\n=== T · shotType 三态归一 ===');
{
  const out = macroToStoryboard(mk('cut shot=远景'));
  ok(out.includes('远景'), 'T1 中文景别名 → 远景（原静默回落「中景」）', out.split('\n').find(l => l.startsWith('镜头')) || out);
}
{
  const out = macroToStoryboard(mk('cut shot=WIDE'));
  ok(out.includes('远景'), 'T2 大写规范名 WIDE → 远景（原静默回落「中景」）', out.split('\n').find(l => l.startsWith('镜头')) || out);
}
{
  const out = macroToStoryboard(mk('cut shot=wide'));
  ok(out.includes('远景'), 'T3 小写宏 key wide → 远景（原行为，零回归）', out.split('\n').find(l => l.startsWith('镜头')) || out);
}

console.log('\n=== T · 运镜 / 字幕 / 场景 / duration ===');
{
  const out = macroToStoryboard(mk('cut shot=wide', ['1.0: move trajectory=拉镜 dur=2']));
  ok(out.includes('拉镜'), 'T4 trajectory= 定向提取保留', out.split('\n').find(l => l.includes('拉镜')) || '未找到');
}
{
  const out = macroToStoryboard(mk('cut shot=wide', ['1.0: move rig=dolly_in dur=2']));
  ok(out.includes('dolly_in'), 'T5 rig= 兜底保留', out.split('\n').find(l => l.includes('dolly_in')) || '未找到');
}
ok(macroToStoryboard(mk('cut shot=wide')).includes('你好'), 'T6 字幕结构化保留');
{
  const out = macroToStoryboard(mk('cut shot=wide'));
  // 原断言用 `time=night` / `weather=rain`。第227轮之后的收敛把场景氛围改为
  // **中文化**（node-registry 的 SCENE_TIME_LABELS / SCENE_WEATHER_LABELS 是唯一真值，
  // 逆向叙事渲染是它的下游），于是英文键值形态不再出现，断言过期。
  // 守的事实没变：宏里的 time/weather 必须一路透传到渲染文本。
  // 改为从真值表取期望词 —— 不锁中文字面量，映射表改词本判据自动跟随。
  const wantTime = SCENE_TIME_LABELS.night;
  const wantWeather = SCENE_WEATHER_LABELS.rain;
  ok(out.includes('森林') && out.includes(wantTime) && out.includes(wantWeather),
    'T7 场景参数全量透传（时间/天气按中文真值表落到渲染文本）',
    `期望「${wantTime}/${wantWeather}」· 首行=${out.split('\n')[0] || ''}`);
}
{
  // 单镜头 + dur=5 ⇒ 末镜头窗口上界应为 0.5+5=5.5（原写死 0.5+3=3.5）
  const mac = ['[场景]', 'type=plains', '[人物A]', 'skin=hero', '0.5: wave dur=2',
    '[镜头]', '0.5: cut shot=wide dur=5'].join('\n');
  const out = macroToStoryboard(mac);
  ok(out.includes('(0.5-5.5s)'), 'T8 duration 透传到末镜头窗口', out.split('\n').find(l => l.startsWith('镜头')) || out);
}

console.log('\n=== T · 边界 ===');
ok(macroToStoryboard('') === '', 'T9 空输入 → 空串');
ok(macroToStoryboard('这不是宏，随便一段文字') === '', 'T10 无结构输入 → 空串（不产占位废话）');
{
  const src = readFileSync(new URL('../js/translation-agent.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function macroToStoryboard'));
  // ★ 只查**代码行**（剥注释）：注释里提到旧实现名属正常留痕，不算残留。
  const codeLines = body.split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l)).join('\n');
  ok(!/sections\.(charA|charB|camera|subtitle|scene)/.test(codeLines),
    'T11 自写 section 解析器已删（代码中无 sections.* 残留）');
}
{
  const mac = ['[场景]', 'type=plains', '[人物A]', 'skin=hero', '0.5: wave dur=2',
    '[镜头]', '0.5: cut shot=wide', '3.1: cut shot=medium'].join('\n');
  const r = await reg.convert('macro_to_storyboard', mac);
  ok(r.ok && r.output.includes('镜头1'), 'T12 端到端 3→2 仍 ok', `ok=${r.ok} len=${r.output.length}`);
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
