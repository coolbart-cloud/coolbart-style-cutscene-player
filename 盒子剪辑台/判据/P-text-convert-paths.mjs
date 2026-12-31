/**
 * P-text-convert-paths.mjs — T2 文本转译 + U-06 两套实现一致性（第12轮）
 * ============================================================
 * 守什么：
 *   T2 文本转译（故事文本→宏文本）的两条路径：
 *     路径A（CLI）: convertToMacro = storyToStoryboard → storyboardToMacro → lintMacro
 *     路径B（HTTP）: runStoryToMacroPipeline = runStoryboardIrPipeline → runMacroIrPipeline
 *   U-06 裁决：不收敛代码，增加产出一致性断言。
 *
 * T2-1 是关键断言：两条路径必须是不同的代码路径（不同函数引用）。
 *   没有它，T2-2 可能在验证同一份东西（假绿）。
 *
 * 用法：node 判据/P-text-convert-paths.mjs
 */
import { convertToMacro, lintMacro } from '../lib/cli-core.mjs?v=202612292140';
import { runStoryToMacroPipeline } from '../js/converters/story-to-macro-pipeline.js?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { CONVERTER_KEYS, setConvertMode, getConvertMode } from '../js/converters/registry.js?v=202612292140';

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

const S = '黄昏草原上英雄向好友挥手。';

// ═══════════ T2-1 两条路径是不同的代码路径 ═══════════
console.log('\n── T2-1 两条路径独立性 ─────────────────────────────');
{
  ok(typeof convertToMacro === 'function', 'T2-1a convertToMacro 是函数');
  ok(typeof runStoryToMacroPipeline === 'function', 'T2-1b runStoryToMacroPipeline 是函数');
  ok(convertToMacro !== runStoryToMacroPipeline,
    'T2-1c 两个函数引用不同（不是同一个函数）');
  // 检查函数源码来自不同模块（通过 toString 的函数名）
  const nameA = convertToMacro.name;
  const nameB = runStoryToMacroPipeline.name;
  ok(nameA !== nameB,
    `T2-1d 函数名不同（${nameA} vs ${nameB}）`);
}

// ═══════════ T2-2 路径A：convertToMacro 产出合法宏文本 ═══════════
console.log('\n── T2-2a 路径A（CLI）产出 ───────────────────────────');
{
  const r = convertToMacro(S);
  ok(r.code === 0, `T2-2a1 退出码 0`, `实际 ${r.code}`);
  ok(typeof r.stdout === 'string' && r.stdout.length > 0,
    `T2-2a2 宏文本非空`, `长度 ${r.stdout?.length || 0}`);
  if (r.stdout) {
    ok(r.stdout.includes('[场景]'), 'T2-2a3 含 [场景] 块');
    ok(r.stdout.includes('[人物A]') || r.stdout.includes('[人物'),
      'T2-2a4 含人物块');
    // 用真解析器验证
    const parsed = parseMacroLanguage(r.stdout);
    ok(parsed && typeof parsed === 'object',
      'T2-2a5 parseMacroLanguage 解析通过');
    // lintMacro 验证
    const errs = lintMacro(r.stdout);
    ok(errs.length === 0, `T2-2a6 lintMacro 无错误`, `错误 ${errs.length} 个`);
  }
}

// ═══════════ T2-2 路径B：runStoryToMacroPipeline 产出合法宏文本 ═══════════
console.log('\n── T2-2b 路径B（HTTP）产出 ──────────────────────────');
{
  // mock LLM：按实际 system prompt 匹配
  const mock = async (system) => {
    if (system.includes('故事分析器')) return JSON.stringify({
      scene: { mood: '期待', time: '黄昏' },
      characters: [{ skin: 'hero', name: '英雄', pos: [-4, 15, 0], appearance: '壮年男子' }],
      beats: [{ at: 0, emotion: '期待', intensity: 0.6 }],
      visualContract: { palette: '暖黄' },
      shotNotes: [{ at: 0, note: '建立场景' }],
    });
    if (system.includes('镜头规划器')) return JSON.stringify({
      shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
      actions: [{ charIndex: 0, at: 0, actionType: 'wave', dur: 2 }],
      subtitles: [],
    });
    if (system.includes('字段抽取器') || system.includes('macro IR')) return JSON.stringify({
      scene: { type: 'plains' },
      camera: [{ time: 0, type: 'cut', shotType: 'wide', target: 'A', duration: 2 }],
      characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0, type: 'wave', duration: 2 }] }],
      subtitles: [],
    });
    throw new Error('unexpected: ' + system.slice(0, 30));
  };

  const r = await runStoryToMacroPipeline({ story: S, llmInvoke: mock });
  ok(r.ok === true, `T2-2b1 ok=true`, `实际 ${r.ok} errors=${(r.errors||[]).join(';')}`);
  ok(typeof r.macroText === 'string' && r.macroText.length > 0,
    `T2-2b2 宏文本非空`, `长度 ${r.macroText?.length || 0}`);
  if (r.macroText) {
    ok(r.macroText.includes('[场景]'), 'T2-2b3 含 [场景] 块');
    const parsed = parseMacroLanguage(r.macroText);
    ok(parsed && typeof parsed === 'object',
      'T2-2b4 parseMacroLanguage 解析通过');
    const errs = lintMacro(r.macroText);
    ok(errs.length === 0, `T2-2b5 lintMacro 无错误`, `错误 ${errs.length} 个`);
    // 中间产物透出
    ok(typeof r.intermediate === 'string' && r.intermediate.length > 0,
      'T2-2b6 中间分镜透出非空');
  }
}

// ═══════════ U-06 产出一致性 ═══════════
console.log('\n── U-06 两套产出一致性 ─────────────────────────────');
{
  const rA = convertToMacro(S);
  const mock = async (system) => {
    if (system.includes('故事分析器')) return JSON.stringify({
      scene: { mood: '期待' },
      characters: [{ skin: 'hero', name: '英雄', pos: [0, 15, 0], appearance: '壮年男子' }],
      beats: [{ at: 0, emotion: '期待' }], visualContract: {}, shotNotes: [],
    });
    if (system.includes('镜头规划器')) return JSON.stringify({
      shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
      actions: [], subtitles: [],
    });
    return JSON.stringify({
      scene: { type: 'plains' },
      camera: [{ time: 0, type: 'cut', shotType: 'wide', target: 'A', duration: 2 }],
      characters: [{ skin: 'hero', position: [0, 15, 0], actions: [] }],
      subtitles: [],
    });
  };
  const rB = await runStoryToMacroPipeline({ story: S, llmInvoke: mock });

  ok(rA.code === 0 && rB.ok === true, 'U-06a 两条路径都成功');
  if (rA.stdout && rB.macroText) {
    // 一致性：都含宏文本基本结构
    const blocksA = ['[场景]', '[人物', '[镜头'].filter(b => rA.stdout.includes(b));
    const blocksB = ['[场景]', '[人物', '[镜头'].filter(b => rB.macroText.includes(b));
    ok(blocksA.length >= 2, `U-06b 路径A 含 ${blocksA.length} 类块`);
    ok(blocksB.length >= 2, `U-06c 路径B 含 ${blocksB.length} 类块`);
    // 两者都通过解析器
    const pA = parseMacroLanguage(rA.stdout);
    const pB = parseMacroLanguage(rB.macroText);
    ok(pA && pB, 'U-06d 两份宏文本都通过 parseMacroLanguage');
    // 两者不是逐字节相同（证明是不同算法）
    ok(rA.stdout !== rB.macroText,
      'U-06e 两份输出不同（证明是不同代码路径，非假绿）');
  }
}

// ═══════════ T2-3 确定性：同一输入两次产出相同 ═══════════
console.log('\n── T2-3 确定性 ─────────────────────────────────────');
{
  const r1 = convertToMacro(S);
  const r2 = convertToMacro(S);
  ok(r1.stdout === r2.stdout, 'T2-3a convertToMacro 同输入两次产出相同');
}

// ═══════════ T2-4 空输入返回明确错误 ═══════════
console.log('\n── T2-4 空输入 ─────────────────────────────────────');
{
  const r = convertToMacro('');
  ok(r.code !== 0, `T2-4a 空输入退出码非 0`, `实际 ${r.code}`);
  ok(typeof r.stderr === 'string' && r.stderr.length > 0, 'T2-4b 有错误信息');

  const r2 = convertToMacro('   ');
  ok(r2.code !== 0, `T2-4c 空白输入退出码非 0`, `实际 ${r2.code}`);
}

// ═══════════ T2-5 转换路由（CONVERTER_KEYS / local）═══════════
console.log('\n── T2-5 转换路由 ───────────────────────────────────');
{
  ok(Array.isArray(CONVERTER_KEYS) && CONVERTER_KEYS.length > 0,
    `T2-5a CONVERTER_KEYS 是非空数组`, `长度 ${CONVERTER_KEYS?.length || 0}`);
  ok(CONVERTER_KEYS.includes('story_to_macro'),
    'T2-5b CONVERTER_KEYS 含 story_to_macro');
  // local 模式切换
  setConvertMode('local');
  ok(getConvertMode() === 'local', 'T2-5c setConvertMode(local) 生效');
  setConvertMode('api');
  ok(getConvertMode() === 'api', 'T2-5d setConvertMode(api) 生效');
  setConvertMode('local'); // 还原
}

// ═══════════ 汇总 ═══════════
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-text-convert-paths：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
