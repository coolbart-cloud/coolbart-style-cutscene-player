/**
 * r222-verify-12paths.mjs — 主页面 12 条转换路径端到端实测（第222轮）
 *
 * 存在理由：文件在位 ≠ 算法做好。本探针直接 import registry，对
 * **6 个按钮 × 2 模式 = 12 条路径**逐条实跑，断言产出非空且 ok=true。
 *
 * ★ 首版探针的三处错（已修正，并因此暴露出一条真实缺口）：
 *   ① 分镜样例用了「结构化五区块」格式 —— 但 2→1/3→1 的本地算法契约是
 *     「全角冒号自由文本分镜」（见 js/converters/local/storyboard_to_story.js:7-12）。
 *     ⇒ 首版把「我的样例错」误报成算法失败。本轮改用**上游产出**作为下游输入（自洽链）。
 *  ② 镜头行写 `type=medium` —— `medium` 是 shotType，`cameraTypes` 实为
 *     `cut shot move orbit follow rig group converge`。
 *  ③ `api/*.js` 用 `fetch('/api/...')`（相对 URL，浏览器可用、Node 不可解析）
 *     ⇒ 探针内给 fetch 补 base origin，使 api 路径可被 Node 驱动。
 *
 * 用法：node 判据/r222-verify-12paths.mjs
 */
import * as registry from '../js/converters/registry.js?v=202612292140';

// ③ 给相对 URL 补 base（仅探针环境需要；浏览器里原生可用）
const BASE = 'http://localhost:5010';
const _fetch = globalThis.fetch;
globalThis.fetch = (u, o) => _fetch(typeof u === 'string' && u.startsWith('/') ? BASE + u : u, o);

const S_STORY = '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，然后走过去坐下。';

// ① 用上游产出构造下游输入（自洽链）—— 这才符合各算法的真实输入契约
registry.setConvertMode('local');
const SB = (await registry.convert('story_to_storyboard', S_STORY)).output;   // 全角冒号自由文本分镜
const MACRO = (await registry.convert('story_to_macro', S_STORY)).output;     // 宏文本

console.log('--- 上游产出（自洽链输入）---');
console.log('分镜(' + SB.length + '字): ' + SB.replace(/\n/g, ' ⏎ ').slice(0, 120));
console.log('宏(' + MACRO.length + '字): ' + MACRO.replace(/\n/g, ' ⏎ ').slice(0, 120));
console.log('');

const CASES = [
  ['story_to_storyboard', S_STORY, '故事→分镜'],
  ['story_to_macro', S_STORY, '故事→宏(跳级)'],
  ['storyboard_to_story', SB, '分镜→故事'],
  ['storyboard_to_macro', SB, '分镜→宏'],
  ['macro_to_storyboard', MACRO, '宏→分镜'],
  ['macro_to_story', MACRO, '宏→故事(跳级)'],
];

let pass = 0, fail = 0;
const rows = [];

for (const mode of ['local', 'api']) {
  registry.setConvertMode(mode);
  if (registry.getConvertMode() !== mode) { fail++; console.log('  x 模式切换失败: ' + mode); }
  for (const [key, input, label] of CASES) {
    let r;
    try {
      r = await registry.convert(key, input);
    } catch (e) {
      fail++; rows.push([mode, key, label, 'THROW', e.message.slice(0, 55), 0]);
      continue;
    }
    const outLen = (r.output || '').length;
    const good = r.ok === true && outLen > 0;
    if (good) pass++; else fail++;
    const note = (r.errors || []).join(' ; ').slice(0, 55)
      || (r.degraded ? '降级:' + String(r.degradedReason || '').slice(0, 40) : '-');
    rows.push([mode, key, label, good ? 'ok' : 'FAIL', note, outLen]);
  }
}

console.log('=== 主页面 12 条转换路径实测（6 按钮 × 2 模式）===');
console.log('模式   路径                     按钮             结果   长度   备注');
for (const [m, k, lb, s, note, len] of rows) {
  console.log(`${m.padEnd(6)} ${k.padEnd(24)} ${lb.padEnd(15)} ${s.padEnd(6)} ${String(len).padStart(5)}   ${note}`);
}
console.log(`\n通过 ${pass} / 失败 ${fail} （共 ${rows.length} 条）`);
process.exit(fail ? 1 : 0);
