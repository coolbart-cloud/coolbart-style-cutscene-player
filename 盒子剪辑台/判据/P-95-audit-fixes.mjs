#!/usr/bin/env node
/**
 * P-95 — 第95轮：审查六修（API 1→2 接口契约断裂 + 本地字幕/引号/trace 失真）
 * ============================================================================
 * 背景：第94轮完成后做了一轮「通读代码 + 定向探针」审查，确认 6 处 bug / 信息断联，
 *       本判据把 6 处修复逐一钉住，防止回归。
 * 对应修改：
 *   #1 storyboard-ir.js renderFreeformStoryboard 字幕行补「（镜头K）」括注
 *      + reverse-parse.js normalizeStoryboardDialect 括注字幕行 → 五区块 [字幕] 真锚行
 *   #2 storyboard-ir.js validateStoryboardIR 落镜检查（at 不落任何镜头窗必红，旧版 return 放行）
 *   #3 storyboard-ir-pipeline.js buildShotPrompt 注入角色表（空角色表零回归）
 *      + validateStoryboardIR speaker 白名单（角色 id A/B… 或角色名）
 *   #4 cinematic-analyzer.js _extractSubtitles 每引号独立说话人（角色词表兜底）
 *      + translation-agent.js parseSubtitleLine 同镜字幕游标顺延（跨行共享）
 *   #5 _HAS_DIALOGUE_RE / _QUOTE_SPAN_RE / 引号区间正则补 ASCII "
 *   #6 context_window trace 如实化（分段未接线不再谎称「N 段」）
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const sbir = await imp('js/converters/storyboard-ir.js');
const rp = await imp('js/converters/reverse-parse.js');
const pipe = await imp('js/converters/storyboard-ir-pipeline.js');
const ta = await imp('js/translation-agent.js');

const { normalizeStoryboardIR, validateStoryboardIR, renderFreeformStoryboard } = sbir;
const { normalizeStoryboardDialect } = rp;
const { buildShotPrompt, buildTimeBudgetSheet, runStoryboardIrPipeline } = pipe;
const { storyToStoryboard, storyboardToMacro, parseSubtitleLine } = ta;

const baseIR = (over) => normalizeStoryboardIR({
  scene: { type: 'tavern' },
  characters: [{ skin: 'hero', name: '英雄', pos: [0, 0, 0] }, { skin: 'guard', name: '守卫', pos: [4, 15, 0] }],
  beats: [{ at: 0, emotion: '平静', intensity: 0.5 }],
  shots: [{ at: 0, cameraType: 'cut', shotType: '中景', subject: 'A', dur: 3 }, { at: 3, cameraType: 'cut', shotType: '中景', subject: 'B', dur: 3 }],
  actions: [], subtitles: [],
  ...over,
}).ir;

console.log('【#1】API 1→2 渲染出口带括注，下游两路都接得上');
{
  const sb = renderFreeformStoryboard(baseIR({ subtitles: [{ at: 3, speaker: 'B', text: '你终于来了。' }] }));
  ok(sb.includes('字幕1（镜头2）：B，"你终于来了。"'), '1a 渲染字幕行带（镜头K）括注');
  const subs = parseSubtitleLine('字幕1（镜头2）：守卫，"你终于来了。"', [{ start: 0, end: 3 }, { start: 3, end: 6 }]);
  ok(subs[0] && subs[0].time === 3, `1b 本地2→3 按括注落镜 time=3（非旧 30% 回落 0.9），实得 ${subs[0] && subs[0].time}`);
  const bridged = normalizeStoryboardDialect(sb);
  ok(bridged.includes('[字幕]') && /3: B "你终于来了。" dur=2/.test(bridged), '1c API2→3 桥接产出 [字幕] 真锚行');
}

console.log('【#2】落镜检查（旧版 return 静默放行）');
{
  const e1 = validateStoryboardIR(baseIR({ subtitles: [{ at: 99, speaker: 'A', text: '你好' }] }));
  ok(e1.some(e => e.includes('不落在任何镜头窗内')), '2a subtitles at=99 必红');
  const e2 = validateStoryboardIR(baseIR({ actions: [{ charIndex: 0, at: 99, actionType: 'wave', dur: 1 }] }));
  ok(e2.some(e => e.includes('不落在任何镜头窗内')), '2b actions at=99 必红');
  const e3 = validateStoryboardIR(baseIR({ subtitles: [{ at: 0, speaker: 'A', text: '你好' }] }));
  ok(!e3.some(e => e.includes('不落在任何镜头窗内')), '2c 反向锚：at 在窗内不因落镜检查报错');
}

console.log('【#3】角色表进第二阶段 + speaker 白名单');
{
  const a = buildShotPrompt('英雄走进酒馆。', []);
  const b = buildShotPrompt('英雄走进酒馆。', [], '', '', '');
  ok(a === b, '3a 零回归锚：空角色表 → shot prompt 逐字节不变');
  const sheet = '【角色表（第一阶段产物 · actions[].charIndex 与 subtitles[].speaker 按此下标/顺序）】\n0: hero 「英雄」 pos=0,0,0\n1: guard 「守卫」 pos=4,15,0\nsubtitles[].speaker 必须是上表某行的下标 id（A/B）或角色名，不得发明其他说话人。';
  const p = buildShotPrompt('英雄走进酒馆。', [{ at: 0, emotion: '平静', intensity: 0.5 }], '', '', sheet);
  ok(p.includes('0: hero 「英雄」') && p.includes('不得发明其他说话人'), '3b 有角色表 → 注入角色行与 speaker 约束');
  const eC = validateStoryboardIR(baseIR({ subtitles: [{ at: 0, speaker: 'C', text: '我是谁' }] }));
  ok(eC.some(e => e.includes('speaker') && e.includes('不在角色表内')), '3c speaker 不在角色表内必红');
  const eA = validateStoryboardIR(baseIR({ subtitles: [{ at: 0, speaker: 'A', text: '你好' }] }));
  const eN = validateStoryboardIR(baseIR({ subtitles: [{ at: 0, speaker: '英雄', text: '你好' }] }));
  ok(!eA.some(e => e.includes('speaker')) && !eN.some(e => e.includes('speaker')), '3d 反向锚：角色 id 与角色名双通道均放行');
}

console.log('【#4】同句多引号：说话人各自归位 + 时间顺延不重叠');
{
  const warn = console.warn; console.warn = () => {};
  let m1 = '', m2 = '';
  try {
    m1 = storyboardToMacro(storyToStoryboard('英雄说“你好呀朋友”，接着说“欢迎回来吧”。'));
    m2 = storyboardToMacro(storyToStoryboard('英雄对守卫说“你好呀朋友”，守卫回答“欢迎回来”。'));
  } finally { console.warn = warn; }
  const L = m1.split('\n'); const i = L.indexOf('[字幕]');
  const subs = L.slice(i + 1, i + 4).filter(l => l.trim() && !l.startsWith('['));
  const t0 = parseFloat(subs[0] || 'NaN'); const t1 = parseFloat(subs[1] || 'NaN');
  ok(Number.isFinite(t1) && t1 >= t0 + 1.9, `4a 宏内两条字幕时间顺延（${t0} → ${t1}），旧版同刻重叠`);
  // R7 口径审计：WP18-5-3 后字幕 speaker 统一写角色 id（未登记“守卫”占 B 槽）→ `B "欢迎回来"`；
  // 断言目标不变：第二段引号说话人必须归位、不得是旁白。
  ok(/(?:守卫|B) "欢迎回来"/.test(m2), '4b 第二段引号说话人归位（守卫→角色B），旧版全旁白');
}

console.log('【#5】ASCII 引号识别');
{
  ok(buildTimeBudgetSheet('英雄说"你好呀朋友"然后走开。').includes('台词0'), '5a ASCII 引号进时间账本（旧版空串）');
  const warn = console.warn; console.warn = () => {};
  let sb;
  try { sb = storyToStoryboard('英雄说"你好呀朋友"然后走开。'); } finally { console.warn = warn; }
  ok(sb.split('\n').some(l => l.startsWith('字幕') && l.includes('你好呀朋友')), '5b ASCII 引号进本地字幕链路');
}

console.log('【#6】分段 trace 如实化');
{
  const llm = async (sys) => {
    if (sys.includes('故事分析器')) return JSON.stringify({ scene: { type: 'tavern' }, characters: [{ skin: 'hero', name: '英雄', pos: [0, 0, 0] }], beats: [{ at: 0, emotion: '平静', intensity: 0.5, note: 'x' }], visualContract: {} });
    return JSON.stringify({ shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: '中景', subject: 'A', dur: 3 }], actions: [], subtitles: [] });
  };
  const r = await runStoryboardIrPipeline({ story: '英雄走进酒馆。'.repeat(220), llmInvoke: llm, maxRepairRounds: 0 });
  const t = (r.trace || []).find(x => x.name === 'context_window');
  ok(t && t.summary.includes('未按段循环'), '6a 长文本 trace 明示「未按段循环」（旧版谎称「N 段」）');
}

console.log(`\nP-95 合计：绿 ${passN} / 红 ${failN}`);
process.exit(failN ? 1 : 0);
