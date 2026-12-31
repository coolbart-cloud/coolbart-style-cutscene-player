#!/usr/bin/env node
/**
 * P-106-w4-api-anchor-contract
 * 第106轮 W4：API 锚点字段契约、方向分流、snake_case 别名与 copy/lane 双通道边界。
 * 纯离线：不访问真实 LLM；宏管线使用注入式 mock LLM。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612171438';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passN = 0;
let failN = 0;
const ok = (cond, msg) => {
  if (cond) { passN++; console.log(`  ✓ ${msg}`); }
  else { failN++; console.log(`  ✗ ${msg}`); }
};
const warn = console.warn;
console.warn = () => {};

const anchorBriefMod = await imp('lib/anchor-brief.mjs');
const macroIR = await imp('js/converters/macro-ir.js');
const pipeline = await imp('js/converters/macro-ir-pipeline.js');
const guard = await imp('js/cam-param-guard.js');

// ── 1. 提示词按方向分流 ────────────────────────────────────────────────
const designBrief = anchorBriefMod.buildAnchorBrief({
  stage: 'storyboard', anchorSlide: true, macroKeys: false,
});
ok(designBrief.includes('anchorEnd'), '1→2 设计期提示包含分镜 IR 字段 anchorEnd');
ok(designBrief.includes('不是机位移动'), '1→2 明确 anchorEnd 不是机位移动');
ok(designBrief.includes('多个镜头') || designBrief.includes('多镜'), '1→2 明确多镜覆盖不能伪装成镜内迁移');
ok(!designBrief.includes('setCameraParam'), '1→2 不混入 UI setCameraParam 通道说明');

const macroBrief = anchorBriefMod.buildAnchorBrief({
  stage: 'macro', anchorSlide: true, macroKeys: true,
});
ok(macroBrief.includes('anchor_end='), '2→3/1→3 宏生成期提示包含宏文本键 anchor_end=');
ok(macroBrief.includes('copyOf') && macroBrief.includes('lane'), '宏生成期说明 copyOf/lane 身份字段');
ok(macroBrief.includes('createCopy'), '宏生成期明确 UI 换副本来源必须走 createCopy 通道');

const reverseBrief = anchorBriefMod.buildAnchorBrief({
  stage: 'reverse', anchorSlide: false, macroKeys: false,
});
ok(!reverseBrief.includes('anchorEnd') && !reverseBrief.includes('anchor_end'),
  '反向 macro→storyboard 默认不注入正向终点字段要求（W9 未裁决前不扩反向链）');

const fieldSem = JSON.parse(read('docs/field-semantics.json'));
const anchorEndSem = fieldSem.shot?.anchorEnd;
ok(anchorEndSem && anchorEndSem.macroKey === 'anchor_end'
  && Array.isArray(anchorEndSem.apiAliases) && anchorEndSem.apiAliases.includes('anchor_end')
  && String(anchorEndSem.values).includes('anchor_end'),
  'field-semantics 以唯一 camelCase 字段 anchorEnd 声明宏键/API 别名 anchor_end，避免重复 shot 字段');
ok(Array.isArray(anchorEndSem.required_with)
  && anchorEndSem.required_with.includes('cut') && anchorEndSem.required_with.includes('shot')
  && !anchorEndSem.required_with.includes('follow'),
  'anchorEnd 语义的 required_with 限定静态 cut/shot，不谎报动态通道支持');

const serverSrc = read('server.mjs');
ok(/buildAnchorBrief\(\{\s*stage:\s*'storyboard'[\s\S]*?anchorSlide:\s*true[\s\S]*?macroKeys:\s*false/.test(serverSrc),
  'server.mjs 的 1→2 调用按 storyboard 设计期传参');
ok((serverSrc.match(/stage:\s*'macro'[\s\S]*?anchorSlide:\s*true[\s\S]*?macroKeys:\s*true/g) || []).length >= 2,
  'server.mjs 的 2→3 与 1→3 宏阶段均开启宏键说明');
ok(/stage:\s*'reverse'[\s\S]*?anchorSlide:\s*false[\s\S]*?macroKeys:\s*false/.test(serverSrc),
  'server.mjs 反向链显式关闭正向 anchor_end 注入');

// ── 2. macro IR snake_case 别名、优先级与非法值校验 ───────────────────
{
  const raw = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'CLOSE_UP', subject: 'A', anchor: 'head', anchor_end: 'right_hand', duration: 3 }],
    characters: [{
      skin: 'hero',
      position: [-4, 15, 0],
      actions: [{ time: 0.4, type: 'wave', duration: 2.2 }],
    }],
  };
  const { ir, notes } = macroIR.normalizeMacroIR(raw);
  const cam = ir.camera[0];
  ok(cam.anchorEnd === 'right_hand', 'normalize 将 anchor_end 映射为 anchorEnd');
  ok(!Object.prototype.hasOwnProperty.call(cam, 'anchor_end'), 'normalize 后不残留 snake_case 键');
  ok(notes.some((n) => String(n).includes('anchor_end → anchorEnd')), '映射留下可观测 note');
  const errs = macroIR.validateMacroIR(ir);
  ok(Array.isArray(errs) && errs.length === 0, `合法 snake_case 终点通过 validate（${errs.join('；')}）`);
}

{
  const raw = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', subject: 'A', anchorEnd: 'head', anchor_end: 'left_hand', duration: 2 }],
    characters: [],
  };
  const { ir, notes } = macroIR.normalizeMacroIR(raw);
  ok(ir.camera[0].anchorEnd === 'head', 'camelCase 与 snake_case 冲突时以非空 IR 规范键 anchorEnd 为准');
  ok(notes.some((n) => String(n).includes('同时给出 anchorEnd') && String(n).includes('anchor_end')),
    '双写冲突留下显式 note，不静默选择');
}

{
  const invalidSnake = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', subject: 'A', anchor_end: 'not_a_joint', duration: 2 }],
    characters: [],
  };
  const errs = macroIR.validateMacroIR(invalidSnake);
  ok(errs.some((e) => String(e).includes('anchor_end') && String(e).includes('非法终点锚点')),
    'validateMacroIR 对未归一的非法 anchor_end 直接报错');
  const { ir, notes } = macroIR.normalizeMacroIR(invalidSnake);
  ok(!('anchorEnd' in ir.camera[0]) && !('anchor_end' in ir.camera[0]),
    'normalize 删除非法 snake_case 终点，避免下游静默失效');
  ok(notes.some((n) => String(n).includes('anchorEnd') && String(n).includes('非法')),
    '非法 snake_case 映射后的删除 note 仍指向统一 anchorEnd 语义');
}

// ── 3. mock LLM 宏管线：提示词与最终宏文本闭合 ─────────────────────────
let capturedSystem = '';
const storyboard = [
  '场景：plains',
  '镜头1 (0.0-3.0s)：特写·平视 | 人物A从脸看向右手 → 固定机位（anchor=head anchor_end=right_hand）',
].join('\n');
const mockIR = {
  scene: { type: 'plains' },
  camera: [{
    time: 0, type: 'cut', shotType: 'CLOSE_UP', subject: 'A',
    anchor: 'head', anchor_end: 'right_hand', duration: 3,
  }],
  characters: [{
    skin: 'hero',
    position: [-4, 15, 0],
    actions: [{ time: 0.4, type: 'wave', duration: 2.2 }],
  }],
  subtitles: [],
};
const result = await pipeline.runMacroIrPipeline({
  storyboard,
  maxRepairRounds: 0,
  llmInvoke: async (system) => {
    capturedSystem = system;
    return JSON.stringify(mockIR);
  },
});
ok(result.ok === true, `mock LLM 的 anchor_end IR 一次通过（errors=${[...(result.conformanceErrors || []), ...(result.lintErrors || [])].join('；')}）`);
ok(capturedSystem.includes('anchorEnd') && capturedSystem.includes('anchor_end='),
  '宏管线 system prompt 同时说明 JSON 字段 anchorEnd 与宏文本键 anchor_end=');
ok(/anchor_end=right_hand/.test(result.macroText || ''),
  `最终宏文本保留 anchor_end=right_hand（${String(result.macroText || '').split(/\r?\n/).find((l) => l.includes('cut')) || '无 cut 行'}）`);

// ── 4. copyOf/lane：宏导入/生成通道与 UI 守卫不是同一写入口 ─────────────
const contract = JSON.parse(read('docs/cli-contract.json'));
const macroGrammar = contract.macroGrammar || {};
ok(macroGrammar.identityFields?.copyOf?.meaning?.includes('节点 id'),
  'cli-contract 声明 copyOf 是节点身份/来源引用');
ok(String(macroGrammar.identityFields?.copyOf?.cliRejectReason || macroGrammar.authorFaceExcluded?.copyOf || '').includes('createCopy'),
  'cli-contract 明确交互式换来源走 removeCopy/createCopy');

const guardResult = guard.checkCamParamKey('copyOf');
ok(guardResult.ok === false, 'UI setCameraParam 键守卫不允许直接写 copyOf');
const guardSrc = read('js/cam-param-guard.js');
ok(guardSrc.includes('换来源必须走 removeCopy + createCopy'),
  'cam-param-guard 源码保留 copyOf 与 createCopy 通道边界说明');

const macroSystemSrc = read('js/macro-system.js');
ok(/copyOf/.test(macroSystemSrc) && /anchor_end/.test(macroSystemSrc),
  '宏语言解析/编译源码同时存在 copyOf 与 anchor_end 消费/解析痕迹');
const postSrc = read('js/converters/macro-ir-pipeline.js');
// WP16-D：API 宏管线序列化后的 group/copy 注入已收口到共享出口合同执行器（profile='api-ir'），
// 判别锚点随架构迁移：管线必须委派执行器 + 执行器实现 injectGroupCopiesIntoMacro + api-ir profile 含该步骤。
const exitSrc = read('js/converters/macro-exit-contract.mjs');
const apiIrBlock = (exitSrc.match(/'api-ir': Object\.freeze\(\[([\s\S]*?)\]\)/) || [])[1] || '';
ok(postSrc.includes('runMacroExitPostProcess(macroText') && postSrc.includes("profile: 'api-ir'")
  && exitSrc.includes('text = injectGroupCopiesIntoMacro(text)') && apiIrBlock.includes("'inject-group-copies'"),
  'API 宏管线确定性后处理可注入 group/copy 结构（不是 UI setCameraParam 写来源）');

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
