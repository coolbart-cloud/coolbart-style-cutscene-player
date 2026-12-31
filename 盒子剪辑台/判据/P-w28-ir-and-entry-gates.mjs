#!/usr/bin/env node
/**
 * P-w28-ir-and-entry-gates.mjs — WP28-2P IR 管线与 WP28-3P 入口门禁/锚点判据
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { W10_WEAPON_PAIR_PRESETS } from '../js/w10-pair-presets.mjs?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import { normalizeMacroIR, validateMacroIRViolations } from '../js/converters/macro-ir.js?v=202612292140';
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';
import { parseMacroLanguage, macroToLanguage } from '../js/macro-system.js?v=202612292140';
import { findSameTrackOverlaps } from '../js/narrative/combat-facts.mjs?v=202612292140';
import { storyboard_to_macro as localS23 } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const ok = (cond, name, detail = '') => { results.push({ ok: !!cond, name, detail: String(detail || '') }); };
const cn0 = (key) => { const c = getActionMeta(key)?.cn; return (Array.isArray(c) ? c[0] : c) || key; };

// A. dependencies 合同：拒 undefined、拒指向 W10 防守的边、保留正常边；宏文本 round-trip 无 on=undefined
const baseIr = {
  scene: { type: 'plains' },
  characters: [
    { name: 'A', skin: 'hero', position: [-2, 15, 0], actions: [{ type: 'wave', time: 0, duration: 1 }, { type: 'thrust_step', time: 2, duration: 1.2 }] },
    { name: 'B', skin: 'hero', position: [2, 15, 0], actions: [{ type: 'nod', time: 1, duration: 1 }, { type: 'sword_parry', time: 2.5, duration: 1 }] },
  ],
  camera: [{ type: 'follow', time: 0, duration: 6, subject: 'A' }],
  dependencies: [
    { fromChar: 0, fromTime: 0, toChar: 1, toTime: 1, on: 'undefined', delay: 0 },
    { fromChar: 0, fromTime: 2, toChar: 1, toTime: 2.5, on: 'onComplete', delay: 0 },
    { fromChar: 0, fromTime: 0, toChar: 1, toTime: 1, on: 'onComplete', delay: 0.2 },
  ],
};
const normIr = normalizeMacroIR(structuredClone(baseIr));
const deps = normIr.ir?.dependencies || normIr.dependencies || [];
ok(!deps.some((d) => !d.on || d.on === 'undefined'), 'A1 dependencies 不含 on=undefined 边', JSON.stringify(deps));
ok(deps.length === 1 && deps[0].toTime === 1, 'A2 指向 W10 防守的依赖边被剔除而普通 onComplete 边保留', JSON.stringify(deps));

const macroWithDeps = '[场景]\ntype=plains\n[人物A]\n0: wave dur=1 nid=n001\n1: nod dur=1 target=B\n[人物B]\n1: nod dur=1 nid=n002\n依赖 A@0 -> B@1 on=undefined delay=0\n依赖 A@0 -> B@1 on=onComplete delay=0.2\n';
const parsed = parseMacroLanguage(macroWithDeps);
const ser = macroToLanguage(parsed);
ok(!ser.includes('on=undefined'), 'A3 宏语言解析→序列化不产生 on=undefined', ser.split('\n').filter((l) => l.includes('依赖')).join(' | '));

// B. 证据门：17 组紧凑 cue 不误拦；纯情绪无依据写 W10 攻击仍被拦（非空性对照）
const compactLines = Object.entries(W10_WEAPON_PAIR_PRESETS).map(([atk, p]) => `A${cn0(atk)}B，B${cn0(p.defaultDefense)}A`);
// 逐项测试 17 组预设紧凑 cue 原文下的证据误拦
let directBlocked = 0;
for (const [atk, p] of Object.entries(W10_WEAPON_PAIR_PRESETS)) {
  const line = `A${cn0(atk)}B，B${cn0(p.defaultDefense)}A`;
  const vs = validateMacroIRViolations({
    scene: { type: 'plains' },
    characters: [
      { name: 'A', skin: 'hero', position: [-2, 15, 0], actions: [{ type: atk, time: 1, duration: 1.2 }] },
      { name: 'B', skin: 'hero', position: [2, 15, 0], actions: [{ type: p.defaultDefense, time: 2, duration: 1 }] },
    ],
    camera: [{ type: 'follow', time: 0, duration: 5, subject: 'A' }],
  }, { sourceText: line });
  if (vs.some((v) => v.code === 'combat-action-without-evidence')) directBlocked++;
}
void compactLines;
ok(directBlocked === 0, 'B1 17 组紧凑 cue 原文下 IR 攻防动作 0 误拦（combat-action-without-evidence）', `误拦 ${directBlocked}`);

const negVs = validateMacroIRViolations({
  scene: { type: 'plains' },
  characters: [{ name: 'A', skin: 'hero', position: [-2, 15, 0], actions: [{ type: 'thrust_step', time: 1, duration: 1.2 }] }],
  camera: [{ type: 'follow', time: 0, duration: 5, subject: 'A' }],
}, { sourceText: '两人相对无言，各自沉默不语，随后只是轻轻挥手道别。' });
ok(negVs.some((v) => v.code === 'combat-action-without-evidence'), 'B2 非空性对照：纯情绪对白无招式依据写 W10 攻击仍触发 combat-action-without-evidence', `${negVs.length} violations`);

// C. IR 管线模拟 LLM 漏招式/缺 path：确定性补齐 + 门禁后时序 + 战斗出口对齐（离线不调 LLM）
const sb = '镜头1 (0-6s)：中景·平视 | （A拔剑、A踏步刺>B、B剑格挡>A）\n镜头2 (6-12s)：近景·平视 | （A横斩>B、B闪避武器>A）';
const fakeLlm = async () => JSON.stringify({
  scene: { type: 'plains' },
  characters: [
    { name: 'A', skin: 'hero', position: [-2, 15, 0], actions: [{ type: 'thrust_step', time: 2.4, duration: 1.2 }, { type: 'walk', time: 0.2, duration: 1.2 }] },
    { name: 'B', skin: 'hero', position: [2, 15, 0], actions: [{ type: 'sword_parry', time: 0.8, duration: 1.2 }] },
  ],
  camera: [{ type: 'follow', time: 0, duration: 6, subject: 'A' }],
});
const pipe = await runMacroIrPipeline({ storyboard: sb, llmInvoke: fakeLlm, maxRepairRounds: 1 });
ok(pipe.ok === true && pipe.lintErrors.length === 0 && pipe.conformanceErrors.length === 0, 'C1 模拟 LLM 漏招式/缺 walk path 时 IR 管线最终通过门禁', JSON.stringify([...pipe.lintErrors, ...pipe.conformanceErrors].slice(0, 3)));
ok(pipe.macroText.includes('sweep_cut') && pipe.macroText.includes('dodge_weapon') && pipe.macroText.includes('sword_parry'), 'C2 分镜 cue 明确招式被确定性保全进最终宏（不因 LLM 漏抽而丢招式）', '');
ok(/walk [^\n]*path=/.test(pipe.macroText), 'C3 IR walk 缺失 path 已补齐后进入宏', '');
ok((pipe.combatRelations || []).length >= 2 && pipe.combatRelations.every((r) => r.attackNodeId && r.defenseNodeId), 'C4 IR 管线返回的 combatRelations 非空且带真实 nid', `rels=${(pipe.combatRelations || []).length}`);
ok(findSameTrackOverlaps(pipe.macroText).length === 0, 'C5 IR 管线最终宏无同轨动作重叠', JSON.stringify(findSameTrackOverlaps(pipe.macroText)));

// D. 本地 2→3 复杂多招式分镜关系 + server 锚点与入口收口源码合同
const multiSb = '镜头1 (0-5s)：中景·平视 | （A横斩>B、B扫格>A） → 固定机位\n镜头2 (5-10s)：近景·平视 | （A虚点变撩>B、B侧挂>A） → 固定机位';
const l23 = localS23(multiSb);
ok(l23.ok && (l23.combatRelations || []).length >= 1 && findSameTrackOverlaps(l23.output || '').length === 0, 'D1 本地 2→3 多镜多攻防分镜产关系且无同轨重叠', `rels=${(l23.combatRelations || []).length}`);

const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const pipeSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'macro-ir-pipeline.js'), 'utf8');
ok(serverSrc.includes('runMacroExitPostProcess(finalOutput'), 'D2 锚点保留：server.mjs 保留 runMacroExitPostProcess(finalOutput（P-101 合同）');
ok(pipeSrc.includes('runMacroExitPostProcess(macroText') && pipeSrc.includes("profile: 'api-ir'"), 'D3 锚点保留：macro-ir-pipeline.js 保留 api-ir 出口调用（P-106 合同）');
ok(serverSrc.includes('applyCombatExitPostProcess') && serverSrc.includes('_localRaw.combatRelations'), 'D4 server.mjs /api/convert 与 /api/storyboard-to-macro（成功+降级）均透传共享战斗出口 combat* 字段');

const pass = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('  x', r.name, r.detail);
console.log(`\nP-w28-ir-and-entry-gates: 通过 ${pass} / 失败 ${results.length - pass}`);
console.log(JSON.stringify({ judgment: 'P-w28-ir-and-entry-gates', passed: pass, failed: results.length - pass }));
process.exit(pass === results.length ? 0 : 1);
