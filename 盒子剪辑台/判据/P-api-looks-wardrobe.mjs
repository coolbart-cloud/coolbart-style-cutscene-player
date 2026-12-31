#!/usr/bin/env node
/**
 * P-api-looks-wardrobe.mjs — 第111轮 W5c：API looks 契约与宏出口自动衣橱判据。
 */
import { normalizeStoryboardIR, renderStoryboard } from '../js/converters/storyboard-ir.js?v=202612292140';
import { buildBeatPrompt } from '../js/converters/storyboard-ir-pipeline.js?v=202612292140';
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';
import { runStoryToMacroPipeline } from '../js/converters/story-to-macro-pipeline.js?v=202612292140';
import { applyApiWardrobe } from '../js/converters/_wardrobe-apply.mjs?v=202612292140';
import { MC_SKIN_IDS } from '../js/mc-skin-catalog.generated.mjs?v=202612292140';

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

const IDS = new Set(MC_SKIN_IDS);
const macroAB = [
  '[场景]', 'type=plains', '',
  '[人物A]', 'skin=hero pos=-4,15,0', '0.4: wave dur=2.33', '',
  '[人物B]', 'skin=guard pos=4,15,0', '1.2: nod dur=1.2',
].join('\n');

// 1. IR 归一化保留合法 looks，非法值落 note 而不是抛错。
const rawIR = {
  scene: { type: 'castle' },
  characters: [
    { name: '林医生', pos: [0, 15, 0], looks: { gender: '女', age: '青年', role: '护士', evidence: '女医生' } },
    { pos: [2, 15, 0], looks: { gender: 'unknown', age: '火星年龄', role: '火星职业' } },
  ],
  beats: [{ at: 0, emotion: 'calm', intensity: 0.5 }],
  shots: [{ at: 0, duration: 2, cameraType: 'cut', shotType: 'medium' }],
};
const normalized = normalizeStoryboardIR(rawIR);
ok(normalized.ir.characters[0].looks?.gender === 'f', '中文性别归一为 f');
ok(normalized.ir.characters[0].looks?.age === 'young', '中文年龄归一为 young');
ok(normalized.ir.characters[0].looks?.role === 'doctor', '护士归一到 doctor style');
ok(normalized.ir.characters[0].skinExplicit === false, 'LLM 未给 skin 时标记为默认 skin');
ok(normalized.notes.some((n) => /age/.test(n) && /非法/.test(n)), '非法 age 记录归一化 note');
ok(normalized.notes.some((n) => /role/.test(n) && /未命中/.test(n)), '未知 role 记录归一化 note');

// 2. 分镜文本输出机器可读 looks 行。
const storyboardText = renderStoryboard(normalized.ir);
ok(/looks=gender=f;age=young;role=doctor/.test(storyboardText), 'renderStoryboard 输出 looks 机器行', storyboardText);

// 3. API 提示词要求封闭标签且不让 LLM 猜编号。
const prompt = buildBeatPrompt('测试故事');
ok(/looks/.test(prompt) && /gender/.test(prompt) && /role/.test(prompt), 'beat prompt 包含 looks 契约');
ok(/doctor/.test(prompt) && /unknown/.test(prompt), 'prompt 注入职业键与 unknown 兜底');
ok(/不要猜\s*200|禁止.*皮肤编号|不要从 200/.test(prompt), 'prompt 禁止 LLM 猜 200 个 id');

// 4. 直接用 IR characters 在宏出口选皮。
const viaCharacters = applyApiWardrobe(macroAB, { characters: normalized.ir.characters });
const lines = viaCharacters.output.split('\n').filter((l) => /(^|\s)skin=/.test(l));
ok(/doctor_f_young_\d+/.test(lines[0] || ''), 'IR 女医生标签写入 A', lines[0]);
ok(/garment=mc outfit=0/.test(lines[0] || ''), 'A 成对写 garment=mc outfit=0');
ok(IDS.has(viaCharacters.wardrobe.trace[0].skinId), '选中 id 在 200 目录内');

// 5. 2→3 可从分镜 looks 文本继承。
const sbWithLooks = [
  '[场景]', 'type=castle', '',
  '[人物A]', 'skin=hero pos=0,15,0', 'looks=gender=m;age=elder;role=knight',
].join('\n');
const macroA = '[人物A]\nskin=hero pos=0,15,0\n0.4: wave dur=1\n';
const viaText = applyApiWardrobe(macroA, { storyboardText: sbWithLooks });
ok(/knight_m_(?:elder|adult)_\d+/.test(viaText.output), '分镜 looks 行可驱动 2→3 选皮', viaText.output);

// 6. 显式 soldier 不被注入 MC 专属皮肤。
const soldierMacro = '[人物A]\nskin=hero garment=soldier pos=0,15,0\n0.4: wave dur=1\n';
const soldier = applyApiWardrobe(soldierMacro, {
  characters: [{ looks: { gender: 'f', role: 'doctor' } }],
});
ok(/garment=soldier/.test(soldier.output) && !/doctor_/.test(soldier.output), '非 MC 服装保持自己的服装域', soldier.output);

// 7. 幂等：第二次 API 出口处理无 diff。
const again = applyApiWardrobe(viaCharacters.output, { characters: normalized.ir.characters });
ok(again.output === viaCharacters.output, 'API 衣橱写入幂等');

// 8. 宏管线成功出口自动成衣；可通过 enableWardrobe=false 关闭。
const freeformSB = '场景：plains\n镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 医生挥手 → 固定机位';
const macroIR = {
  scene: { type: 'plains' },
  camera: [{ time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 }],
  characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.4, type: 'wave', duration: 2.33 }] }],
  subtitles: [],
};
const piped = await runMacroIrPipeline({
  storyboard: freeformSB,
  maxRepairRounds: 1,
  castCharacters: [{ skin: 'hero', skinExplicit: false, looks: { gender: 'f', age: 'young', role: 'doctor' } }],
  llmInvoke: async () => JSON.stringify(macroIR),
});
ok(piped.ok === true, 'mock API 宏管线成功', JSON.stringify(piped.lintErrors || piped.conformanceErrors));
ok(/doctor_f_young_\d+/.test(piped.macroText) && /garment=mc/.test(piped.macroText),
  'runMacroIrPipeline 成功出口已自动成衣', piped.macroText.split('\n').find((l) => /skin=/.test(l)));
ok(Array.isArray(piped.wardrobe?.changed), '管线返回 wardrobe trace');

const disabled = await runMacroIrPipeline({
  storyboard: freeformSB,
  maxRepairRounds: 1,
  enableWardrobe: false,
  llmInvoke: async () => JSON.stringify(macroIR),
});
ok(disabled.ok && !/garment=mc/.test(disabled.macroText), 'enableWardrobe=false 时保持旧宏产物');

// 9. 1→3 串联：第一段 IR looks 不经 LLM 宏服装字段，直接进入第二段衣橱出口。
const story = '年轻的女医生林医生在城堡大厅向守卫挥手。';
const chained = await runStoryToMacroPipeline({
  story,
  maxSbRepairRounds: 1,
  maxMacroRepairRounds: 1,
  llmInvoke: async (system) => {
    if (system.includes('故事分析器')) {
      return JSON.stringify({
        scene: { mood: '紧张', time: '白天', type: 'castle' },
        characters: [{
          name: '林医生', skin: 'hero', pos: [-4, 15, 0],
          looks: { gender: 'f', age: 'young', role: 'doctor' },
        }],
        beats: [{ at: 0, emotion: 'calm', intensity: 0.5 }],
        visualContract: { palette: '冷色' },
        shotNotes: [{ at: 0, note: '建立大厅' }],
      });
    }
    if (system.includes('镜头规划器')) {
      return JSON.stringify({
        shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
        actions: [{ charIndex: 0, at: 0, actionType: 'wave', dur: 2 }],
        subtitles: [],
      });
    }
    return JSON.stringify({
      scene: { type: 'castle' },
      camera: [{ time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 }],
      characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.4, type: 'wave', duration: 2.33 }] }],
      subtitles: [],
    });
  },
});
ok(chained.ok === true, '1→3 mock 串联成功', (chained.errors || []).join(';'));
ok(/doctor_f_young_\d+/.test(chained.macroText) && /garment=mc outfit=0/.test(chained.macroText),
  '1→3 宏文本继承第一段 IR looks 并自动成衣', chained.macroText.split('\n').find((l) => /skin=/.test(l)));
ok(chained.wardrobe && Array.isArray(chained.wardrobe.changed), '1→3 返回 wardrobe 决策 trace');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
process.exit(0);
