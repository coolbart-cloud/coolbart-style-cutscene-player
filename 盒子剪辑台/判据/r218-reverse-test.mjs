/**
 * r218-reverse-test.mjs — 四条逆向路径（第218轮）单测
 * ============================================================
 * 覆盖：reverse-parse 确定性层 / 宏→分镜 / 分镜→故事 / 故事→宏 / 宏→故事。
 * 全部用 mock LLM（零网络），复现 launch 全链路。
 *
 * 用法：node 判据/r218-reverse-test.mjs
 */
import { parseBlocks, blockDataToStoryboardIR, describeBlocks, blockDataToStoryFacts } from '../js/converters/reverse-parse.js?v=202612292140';
import { runMacroToStoryboardPipeline } from '../js/converters/macro-to-storyboard-pipeline.js?v=202612292140';
import { runStoryboardToStoryPipeline, verifyStory } from '../js/converters/storyboard-to-story-pipeline.js?v=202612292140';
import { runStoryToMacroPipeline } from '../js/converters/story-to-macro-pipeline.js?v=202612292140';
import { runMacroToStoryPipeline } from '../js/converters/macro-to-story-pipeline.js?v=202612292140';
import { buildBeatPrompt, buildShotPrompt, runStoryboardIrPipeline } from '../js/converters/storyboard-ir-pipeline.js?v=202612292140';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const __ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; }
  else { fail++; fails.push(name); console.log(`[FAIL] ${name}${extra ? ' | ' + extra : ''}`); }
}

const MACRO = '[场景]\ntype=plains\n\n[人物A]\nskin=hero pos=-4,15,0\n2: wave dur=2\n\n[人物B]\nskin=guard pos=4,15,0\n\n[镜头]\n0: fade_in dur=1\n0: cut shot=wide target=A dur=2\n2: follow target=A relation=follows dur=4\n6: fade_out dur=1.5\n';
const SB = '[场景]\ntype=plains\n# 情绪基调：温和\n\n[人物A]\nskin=hero\npos=-4,15,0\n2: wave dur=2\n#   └ 挥手\n\n[人物B]\nskin=guard\npos=4,15,0\n\n[镜头]\n0: fade_in dur=1.0\n0: cut shot=wide target=A dur=2\n2: follow target=A relation=follows dur=4\n\n[字幕]\n2: A, 你好, 2\n';

// ═══════════ P1 · reverse-parse 确定性层 ═══════════
console.log('\n=== P1 reverse-parse 确定性层 ===');
{
  const a = parseBlocks(MACRO);
  ok(a.ok && a.blockData.camera.length === 4 && a.blockData.characters.length === 2, 'P1a 宏文本解析出 4 镜头 / 2 人物');
  const b = parseBlocks(SB);
  ok(b.ok && b.blockData.camera.length === 3, 'P1b 分镜文本（含 # 注释）解析正确');
  ok(b.blockData.characters[0].actions.length === 1 && b.blockData.characters[0].actions[0].type === 'wave', 'P1c 分镜动作解析正确');
  ok(!parseBlocks('').ok, 'P1d 空输入判失败');
  ok(!parseBlocks('这是一段没有任何区块的散文。').ok, 'P1e 无区块文本判失败');

  const ir = blockDataToStoryboardIR(a.blockData, { beats: [{ at: 0, emotion: '期待' }] });
  ok(ir.shots.length === 4 && ir.characters.length === 2 && ir.actions.length === 1, 'P1f 区块→分镜 IR 映射正确');
  ok(ir.shots.find(s => s.cameraType === 'cut').shotType === 'wide', 'P1g 镜头字段透传（shotType=wide）');
  ok(ir.actions[0].charIndex === 0 && ir.actions[0].actionType === 'wave', 'P1h 动作归并到 charIndex=0');

  const tl = describeBlocks(a.blockData);
  ok(tl.includes('人物A') && tl.includes('wave') && tl.includes('镜头时间线'), 'P1i 时间线可读文本含人物/动作/镜头');
  const facts = blockDataToStoryFacts(a.blockData);
  ok(facts.characterCount === 2 && facts.shotCount === 4, 'P1j 紧凑事实正确');
}

// ═══════════ P2 · 宏→分镜 管线 ═══════════
console.log('\n=== P2 宏→分镜管线 ===');
{
  const good = async () => JSON.stringify({
    scene: { mood: '期待', time: '黄昏' },
    beats: [{ at: 0, emotion: '期待', intensity: 0.6 }, { at: 2, emotion: '喜悦', intensity: 0.8 }],
    visualContract: { palette: '暖黄' },
    shotNotes: [{ at: 0, note: '建立场景' }],
  });
  const r = await runMacroToStoryboardPipeline({ macro: MACRO, llmInvoke: good });
  ok(r.ok, 'P2a 正常路径 ok');
  // ★ 第71轮（K2 载体归一 · 06-12算法指导/02 §7.1 U4 改法 a）：3→2 api 产物载体从
  //   五区块改为自由文本行（全项目「分镜」一词一义）。口径随载体更新：
  //   场景行 + 镜头N 行 + 无 [人物A] 区块头。P2c（节拍「X」）与 P2d（情绪基调：）的
  //   信息保真由渲染器的行式槽承接（desc 节拍括注 / 场景行 | 附加段），断言原样保留。
  ok(r.storyboardText.includes('[场景]') && /镜头\d\s*[（(]/.test(r.storyboardText)
    && !/\[人物A\]/.test(r.storyboardText), 'P2b 产物=行式分镜（场景行+镜头N 行，无区块头）');
  ok(/节拍「期待」/.test(r.storyboardText), 'P2c 节拍注入镜头注释');
  ok(/情绪基调：期待/.test(r.storyboardText), 'P2d 场景氛围注入');
  ok(r.continuityErrors.length === 0, 'P2e 连续性校验通过');

  // LLM 抛错 → ok:false 且带 llmError（不崩）
  const boom = async () => { throw new Error('LLM down'); };
  const r2 = await runMacroToStoryboardPipeline({ macro: MACRO, llmInvoke: boom });
  ok(!r2.ok && !!r2.llmError, 'P2f LLM 抛错 → ok:false + llmError');

  // 输入不可解析 → 明确失败
  const r3 = await runMacroToStoryboardPipeline({ macro: '无关散文', llmInvoke: good });
  ok(!r3.ok && r3.conformanceErrors.length > 0, 'P2g 不可解析输入 → 明确失败');

  // repair：首轮节拍 at 非法（无对齐镜头）→ 应触发 repair 并最终通过
  let call = 0;
  const flaky = async () => {
    call++;
    if (call === 1) return JSON.stringify({ beats: [{ at: 999, emotion: '孤儿节拍' }] });  // 该节拍无镜头覆盖
    return JSON.stringify({ beats: [{ at: 0, emotion: '期待' }] });
  };
  const r4 = await runMacroToStoryboardPipeline({ macro: MACRO, llmInvoke: flaky });
  ok(r4.rounds >= 1, 'P2h 未覆盖节拍触发 repair_loop（rounds≥1）', `rounds=${r4.rounds}`);
  ok(r4.ok, 'P2i repair 后通过');
}

// ═══════════ P3 · 分镜→故事 管线 ═══════════
console.log('\n=== P3 分镜→故事管线 ===');
{
  const good = async () => JSON.stringify({
    title: '黄昏的问候',
    paragraphs: ['黄昏的草原上，英雄缓缓走来。', '他抬手向好友挥了挥，好友也报以微笑。', '两人在暮色里静静伫立。'],
  });
  const r = await runStoryboardToStoryPipeline({ storyboard: SB, llmInvoke: good });
  ok(r.ok, 'P3a 正常路径 ok');
  ok(r.story.length >= 40 && r.story.includes('黄昏'), 'P3b 故事非空且含内容');
  ok(r.facts && r.facts.characterCount === 2, 'P3c facts 透出');

  // verifyStory 直测：技术碎片必须被抓出
  // ★ 样本必须足够长（>40 字），否则会因「过短」而非「技术碎片」通过（变异自检发现的盲区）
  ok(verifyStory('黄昏的草原上，远景·俯视 | 英雄缓缓走来并挥手示意（A挥手、B挥手） → 固定机位，随后好友报以微笑，暮色温柔而安静。').length > 0, 'P3d 残留技术碎片被抓出');
  ok(verifyStory('黄昏的草原上，英雄从远处走来，抬手向好友挥了挥，好友也报以微笑，暮色里满是温柔。').length === 0, 'P3e 干净散文通过校验');
  ok(verifyStory('太短').length > 0, 'P3f 过短被抓出');

  // repair：首轮含碎片 → 修正
  let call = 0;
  const flaky = async () => {
    call++;
    if (call === 1) return JSON.stringify({ title: 'x', paragraphs: ['远景·俯视 | 挥手（A挥手） → 固定机位。'] });
    return JSON.stringify({ title: '黄昏', paragraphs: ['黄昏时分，英雄在草原上向好友挥手致意，好友微笑回应，两人在暮色中静静相对，风很轻。'] });
  };
  const r2 = await runStoryboardToStoryPipeline({ storyboard: SB, llmInvoke: flaky });
  ok(r2.rounds >= 1 && r2.ok, 'P3g 技术碎片触发 repair 并最终通过', `rounds=${r2.rounds}`);

  const boom = async () => { throw new Error('LLM down'); };
  const r3 = await runStoryboardToStoryPipeline({ storyboard: SB, llmInvoke: boom });
  ok(!r3.ok && !!r3.llmError, 'P3h LLM 抛错 → ok:false + llmError');
}

// ═══════════ P4 · 故事→宏 组合管线 ═══════════
console.log('\n=== P4 故事→宏组合管线 ===');
{
  const mock = async (system) => {
    if (system.includes('故事分析器')) return JSON.stringify({
      scene: { type: 'plains', mood: '期待' },
      characters: [{ skin: 'hero', pos: [-4, 15, 0] }, { skin: 'guard', pos: [4, 15, 0] }],
      beats: [{ at: 0, emotion: '期待' }, { at: 2, emotion: '喜悦' }],
    });
    if (system.includes('镜头规划器')) return JSON.stringify({
      shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 },
              { at: 2, beatIndex: 1, cameraType: 'follow', subject: 'A', relation: 'follows', dur: 4 }],
      actions: [{ charIndex: 0, at: 2, actionType: 'wave', dur: 2 }], subtitles: [],
    });
    if (system.includes('macro IR')) return JSON.stringify({
      scene: { type: 'plains' },
      camera: [{ time: 0, type: 'cut', shotType: 'wide', target: 'A', duration: 2 }, { time: 2, type: 'follow', target: 'A', relation: 'follows', duration: 4 }],
      characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 2, type: 'wave', duration: 2 }] }, { skin: 'guard', position: [4, 15, 0], actions: [] }],
      subtitles: [],
    });
    throw new Error('unexpected: ' + system.slice(0, 30));
  };
  const r = await runStoryToMacroPipeline({ story: '黄昏草原上英雄向好友挥手。', llmInvoke: mock });
  ok(r.ok, 'P4a 组合管线 ok');
  ok(r.macroText.includes('[场景]') && r.macroText.includes('[人物A]'), 'P4b 宏产物含区块');
  ok(/镜头\d\s*[（(]/.test(r.intermediate), 'P4c 中间分镜透出（第71轮行式口径）');
  ok(r.trace.some(t => t.name.includes('①')) && r.trace.some(t => t.name.includes('②')), 'P4d trace 区分两阶段');
  // 阶段①失败 → 整体失败（不静默）
  const bad = async (s) => (s.includes('故事分析器') ? '不是JSON' : '{}');
  const r2 = await runStoryToMacroPipeline({ story: 'x', llmInvoke: bad });
  ok(!r2.ok && r2.errors.length > 0, 'P4e 阶段①失败 → 整体 ok:false + errors');
}

// ═══════════ P5 · 宏→故事 组合管线 ═══════════
console.log('\n=== P5 宏→故事组合管线 ===');
{
  const mock = async (system) => {
    if (system.includes('情感节拍分析器')) return JSON.stringify({
      scene: { mood: '期待' }, beats: [{ at: 0, emotion: '期待' }, { at: 2, emotion: '喜悦' }],
      shotNotes: [{ at: 0, note: '建立' }],
    });
    if (system.includes('故事改写器')) return JSON.stringify({
      title: '平原致意', paragraphs: ['黄昏的平原上，英雄缓缓走来，抬手向远方的好友挥了挥。', '好友看见他的动作，报以微笑，暮色在两人之间静静流淌。'],
    });
    throw new Error('unexpected: ' + system.slice(0, 30));
  };
  const r = await runMacroToStoryPipeline({ macro: MACRO, llmInvoke: mock });
  ok(r.ok, 'P5a 组合管线 ok');
  ok(r.story.length >= 40, 'P5b 故事产物非空');
  ok(r.intermediate.includes('[场景]') && /镜头\d\s*[（(]/.test(r.intermediate), 'P5c 中间分镜透出（第71轮行式口径）');
  const bad = async (s) => (s.includes('情感节拍分析器') ? (() => { throw new Error('down'); })() : '{}');
  const r2 = await runMacroToStoryPipeline({ macro: MACRO, llmInvoke: bad });
  ok(!r2.ok && r2.llmError, 'P5d 阶段① LLM 失败 → ok:false + llmError');
}

// ═══════════ P6 · 1→2 契约/few-shot 真注入（第218轮修复「空转注入」表面实现）═══════════
console.log('\n=== P6 systemBackground 真注入 ===');
{
  const BG = '【标准 Node 用语 · 动作必须这样写】wave 挥手';
  ok(buildBeatPrompt('s', BG).includes('wave 挥手'), 'P6a beat prompt 含 background');
  ok(buildShotPrompt('s', [{ at: 0, emotion: 'x' }], BG).includes('wave 挥手'), 'P6b shot prompt 含 background');
  ok(!buildBeatPrompt('s').includes('wave 挥手'), 'P6c 不传 background 时不出现（避免误判）');
  let saw = false;
  const mock = async (_sys, user) => {
    if (user.includes('wave 挥手')) saw = true;
    return JSON.stringify({
      scene: { type: 'plains' }, characters: [{ skin: 'hero', pos: [0, 15, 0] }],
      beats: [{ at: 0, emotion: '期待' }],
      shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
      actions: [], subtitles: [],
    });
  };
  const r = await runStoryboardIrPipeline({ story: 'x', llmInvoke: mock, systemBackground: BG });
  ok(saw, 'P6d ★管线真的把 background 传给 LLM（修复前「算完即丢」）');
  ok(r.ok, 'P6e 注入后管线仍正常');
}

// ═══════════ P7 · fewshot.jsonl 数据完整性（第218轮：修「假往返」）═══════════
console.log('\n=== P7 fewshot 数据完整性 ===');
{
  const lines = readFileSync(join(__ROOT, 'docs/fewshot.jsonl'), 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
  const recs = lines.map(l => JSON.parse(l));
  // 原断言「恰好 6 条」。此后扩到 9 条（新增 FS07 对峙过肩慢推 / FS08 高潮环绕升降 /
  // FS09 对话正反打 —— 都是多镜头机位配方的示例）。「恰好 6」把当时数量当契约，
  // 与「例子当方法论」同形：示例数量本可增长，要守的是「不低于原有覆盖」+「不是靠复制凑数」。
  ok(recs.length >= 6, 'P7a fewshot 条数不低于 6（可增，不许减到丢覆盖）', `n=${recs.length}`);
  ok(new Set(recs.map(r => r.id)).size === recs.length, 'P7e id 唯一（防复制粘贴凑数）', `ids=${recs.map(r => r.id).join(',')}`);
  ok(recs.every(r => r.id && r.desc && r.input && r.output), 'P7f 每条都有 id/desc/input/output');
  ok(recs.every(r => r.roundtripOk === true), 'P7b ★全部通过无损校验（roundtripOk=true）');
  // 旧缺陷值 = 把宏文本喂给 convertToMacro（故事→宏）得到的宏文本，以 [场景] 开头
  ok(recs.every(r => typeof r.roundtrip === 'string' && r.roundtrip.length > 0 && !r.roundtrip.includes('[场景]')),
    'P7c ★roundtrip 不再是垃圾宏文本（旧假往返值以 [场景] 开头）');
  const uniq = new Set(recs.map(r => r.roundtrip));
  ok(uniq.size >= 3, 'P7d ★roundtrip 值有区分度（旧值仅 2 种且 5 条雷同）', `unique=${uniq.size}`);
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
if (fails.length) { console.log('失败项：'); fails.forEach(f => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
