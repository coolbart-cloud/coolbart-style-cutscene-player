/**
 * Q233-verify-storyboard-ir.mjs — 第233轮 · 分镜文本 IR 完整性守卫
 *
 * 判据：**IR 完整 = render(parse(x)) 与 x 逐字节一致**（生成器产出），
 *       且手写旧格式只发生**已声明**的时间写法归一。
 *
 * 组别：
 *   G · 生成器产出（6 段故事）：逐字节 + 零 raw 块
 *   F · fmt2/3/4/旧格式 + 字幕：结构等价 + 声明的时间归一
 *   R · 垃圾输入：不抛异常、内容进 raw 不丢
 *   S · 统计自洽：shots 计数 = 解析出的镜头数
 *
 * 运行：node 判据/Q233-verify-storyboard-ir.mjs
 */
import { translationEngine } from '../js/translation-engine.js?v=202612292140';
import {
  storyboardTextToIR, irToStoryboardText, summarizeIR, STORYBOARD_IR_VERSION,
} from '../js/converters/storyboard-text-ir.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const STORIES = [
  '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。',
  '夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。',
  '清晨的森林里，法师从远处走来，向老友鞠躬致意。两人交谈许久，最后告别离去。',
  '竞技场上，国王宣布比赛开始，英雄与守卫激烈交锋，观众欢呼庆祝胜利。',
  '废墟中，英雄环顾四周，发现商人躲在石柱后。英雄指向远方，商人点头。',
  '英雄站在山巅，沉默地望向远方。风起了。',
];

console.log('\nG 组 · 生成器产出（逐字节）');
{
  let bad = 0, rawTotal = 0, shots = 0;
  for (const s of STORIES) {
    const text = translationEngine.convert('story', 'storyboard', s).output;
    const ir = storyboardTextToIR(text);
    const back = irToStoryboardText(ir);
    const sum = summarizeIR(ir);
    rawTotal += (sum.byKind.raw || 0);
    shots += sum.shots;
    if (back !== text) {
      bad++;
      const A = text.split('\n'), B = back.split('\n');
      let k = 0; while (k < Math.max(A.length, B.length) && A[k] === B[k]) k++;
      console.log(`    差异@line${k + 1}: 原=${JSON.stringify(A[k])} 拼=${JSON.stringify(B[k])}`);
    }
  }
  ok(bad === 0, `G1 6 段故事产出全部逐字节还原（${STORIES.length} 个用例）`, `失败 ${bad}`);
  ok(rawTotal === 0, 'G2 真实产出零 raw 块（所有行都被结构化识别）', `raw=${rawTotal}`);
  ok(shots > 0, `G3 解析出 ${shots} 个镜头（非空）`);
  ok(storyboardTextToIR(STORIES[0] && '').blocks.length === 1, 'G4 空串 → 1 个空行块（不抛异常）');
}

console.log('\nF 组 · 各 fmt 变体 + 字幕（结构等价，时间写法归一）');
const FIXTURES = {
  'fmt2（现行格式）': '镜头1 (0.0-2.6s)：远景·俯视 | 英雄挥手 → 降镜',
  'fmt3（三段：角度）': '镜头1 (0.0-2.6s)：中景·平视 | 俯视 | 守卫鞠躬 → 固定机位',
  'fmt4（四段：角度+距离）': '镜头1 (0.0-2.6s)：近景·仰视 | 仰视 | 距离18 | 两人对视 → 环绕',
  '旧格式（逗号分隔）': '镜头1 (0.0-2.6s)：中景平视，英雄走来',
  '带字幕段': '镜头1 (0.0-3.0s)：中景·平视 | 挥手 → 固定机位\n字幕："你好"，"再见"',
};
{
  for (const [name, text] of Object.entries(FIXTURES)) {
    const ir = storyboardTextToIR(text);
    const back = irToStoryboardText(ir);
    // 结构等价：字段逐个相同（比较时把时间还原成数值再比）
    const ir2 = storyboardTextToIR(back);
    const strip = (x) => JSON.stringify(x.blocks.map(b => ({ ...b })));
    ok(strip(ir) === strip(ir2), `F ${name}：往返后 IR 结构等价`, `\n     原=${text}\n     拼=${back}`);
  }
}
{
  const legacy = '镜头1 (0-3s)：中景·平视 | 挥手';
  const ir = storyboardTextToIR(legacy);
  const back = irToStoryboardText(ir);
  ok(back === '镜头1 (0.0-3.0s)：中景·平视 | 挥手', 'F6 声明归一：`0-3s` → `0.0-3.0s`（时间写法归一）', back);
  ok(ir.blocks[0].start === 0 && ir.blocks[0].end === 3, 'F7 归一后数值不变（语义等价）');
}

console.log('\nR 组 · 垃圾输入不丢内容');
{
  const junk = '这是一段没有镜头标记的文字\n[未知段] 随便什么\n还有一个孤行';
  const ir = storyboardTextToIR(junk);
  const back = irToStoryboardText(ir);
  ok(back === junk, 'R1 无法识别的行原样保留（raw 块，不静默丢弃）', back);
  ok((summarizeIR(ir).byKind.raw || 0) === 2, 'R2 两行进 raw、一行进 section');
  let threw = false;
  try { storyboardTextToIR(null); storyboardTextToIR(undefined); storyboardTextToIR({}); } catch (e) { threw = true; }
  ok(!threw, 'R3 null/undefined/对象输入不抛异常');
  ok(irToStoryboardText(null) === '', 'R4 非法 IR 渲染为空串（不抛）');
}

console.log('\nS 组 · 统计自洽');
{
  const text = translationEngine.convert('story', 'storyboard', STORIES[3]).output + '\n字幕："你好"，"再见"';
  const ir = storyboardTextToIR(text);
  const sum = summarizeIR(ir);
  const actualShots = text.split('\n').filter(l => /^镜头\d+/.test(l.trim())).length;
  ok(sum.shots === actualShots, `S1 shots 计数与实际镜头行一致（${sum.shots}/${actualShots}）`);
  ok(ir.version === STORYBOARD_IR_VERSION, `S2 IR 版本号存在（v${ir.version}）`);
  ok(Object.keys(sum.byKind).every(k => ['blank', 'shot', 'section', 'subtitle', 'subtitle-group', 'raw'].includes(k)),
    'S3 block kind 仅出现已声明的 6 种', JSON.stringify(sum.byKind));
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
