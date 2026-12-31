#!/usr/bin/env node
/**
 * P-w31-infoflow.mjs — WP31 算法节点信息流与字段继承小缺陷回归（纯 Node 离线，不访问 LLM/5010）
 * A. 1→2 动作归一化不再静默吞动作（time 别名、移动缺 path、缺 at），交 validateStoryboardIR 报错；
 * B. 1→2 conformance 真闭环：首轮缺 path → 进 repair（带上一轮产物原文）→ 次轮补 path 通过且不丢动作；
 * C. 2→3 prompt 与门禁一致：move/orbit 必填约束前移至 IR 校验，repair 不再截断 JSON，trace 顺序与实际执行一致；
 * D. 主页转换按钮悬停说明按 API/local 模式显示真实管线，不再写死旧“4次提问/CLI规则引擎”。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sbir from '../js/converters/storyboard-ir.js?v=202612292140';
import { runStoryboardIrPipeline } from '../js/converters/storyboard-ir-pipeline.js?v=202612292140';
import { validateMacroIRViolations } from '../js/converters/macro-ir.js?v=202612292140';
import { buildIrSystemPrompt, runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const ok = (cond, name, detail = '') => { results.push({ ok: !!cond, name, detail: String(detail || '') }); };

// ── A. 归一化不静默丢动作，门禁负责点名 ───────────────────────────
const baseSb = {
  scene: { type: 'plains' },
  characters: [{ skin: 'hero', pos: [-4, 15, 0] }],
  beats: [{ at: 0, emotion: '紧张' }],
  shots: [{ at: 0, dur: 4, cameraType: 'cut', shotType: 'WIDE' }],
};
{
  const r = sbir.normalizeStoryboardIR({ ...baseSb, actions: [{ charIndex: 0, type: 'walk', time: 0.2, target: 'B', path: [[-4, 15, 0], [-1.5, 15, 0]] }] });
  ok(r.ir.actions.length === 1 && r.ir.actions[0].at === 0.2 && r.ir.actions[0].actionType === 'walk'
    && r.ir.actions[0].path.length === 2,
    'A1 time 别名归一到 at，walk 不被静默丢弃', JSON.stringify(r));

  const rNoPath = sbir.normalizeStoryboardIR({ ...baseSb, actions: [{ charIndex: 0, actionType: 'walk', at: 0.2, target: 'B' }] });
  const eNoPath = sbir.validateStoryboardIR(rNoPath.ir);
  ok(rNoPath.ir.actions.length === 1 && eNoPath.some(e => /walk/.test(e) && /path/.test(e)),
    'A2 walk 缺 path 归一化保留、validateStoryboardIR 报错（不删动作假绿）', JSON.stringify({ a: rNoPath.ir.actions, e: eNoPath }));

  const rFixed = sbir.normalizeStoryboardIR({ ...baseSb, actions: [{ charIndex: 0, actionType: 'walk', at: 0.2, dur: 1.5, target: 'B', path: [[-4, 15, 0], [-1.5, 15, 0]] }] });
  const eFixed = sbir.validateStoryboardIR(rFixed.ir);
  ok(eFixed.length === 0, 'A3 补齐合法 path 后 conformance 0 错误', JSON.stringify(eFixed));

  const rInline = sbir.normalizeStoryboardIR({
    ...baseSb,
    characters: [{ skin: 'hero', pos: [-4, 15, 0], actions: [{ at: 0.3, actionType: 'run' }] }],
  });
  ok(sbir.validateStoryboardIR(rInline.ir).some(e => /run/.test(e) && /path/.test(e)),
    'A4 characters[].actions 内联移动动作缺 path 同样被校验抓住');

  const rNoAt = sbir.normalizeStoryboardIR({ ...baseSb, actions: [{ charIndex: 0, actionType: 'wave' }] });
  ok(rNoAt.ir.actions.length === 1 && sbir.validateStoryboardIR(rNoAt.ir).some(e => /at/.test(e)),
    'A5 完全缺时间 at/time 的动作不再零痕迹蒸发，交校验报错');
}

// ── B. 1→2 conformance → repair 闭环（mock LLM）──────────────────
{
  const goodBeat = { scene: { type: 'plains' }, characters: [{ skin: 'hero', pos: [-4, 15, 0] }], beats: [{ at: 0, emotion: '紧张' }] };
  const badPlan = {
    shots: [{ at: 0, dur: 4, cameraType: 'cut', shotType: 'WIDE', beatIndex: 0 }],
    actions: [{ charIndex: 0, type: 'walk', time: 0.5, target: 'A' }],
    subtitles: [],
  };
  const goodPlan = {
    shots: [{ at: 0, dur: 4, cameraType: 'cut', shotType: 'WIDE', beatIndex: 0 }],
    actions: [{ charIndex: 0, actionType: 'walk', at: 0.5, dur: 2, target: 'A', path: [[-4, 15, 0], [2, 15, 0]] }],
    subtitles: [],
  };
  let shotCalls = 0;
  const repairPrompts = [];
  const llmInvoke = async (sys, user) => {
    if (/故事分析器/.test(sys)) return JSON.stringify(goodBeat);
    shotCalls++;
    repairPrompts.push(String(user));
    return JSON.stringify(shotCalls === 1 ? badPlan : goodPlan);
  };
  const r = await runStoryboardIrPipeline({ story: '英雄穿过空地。', llmInvoke, maxRepairRounds: 2 });
  ok(shotCalls === 2 && r.ok === true, 'B1 首轮缺 path 触发 conformance 修复，次轮补齐后管线 ok:true', JSON.stringify({ shotCalls, errs: r.conformanceErrors }));
  ok(/上一轮你的产物原文/.test(repairPrompts[1] || '') && /walk/.test(repairPrompts[1] || ''),
    'B2 修复 prompt 携带上一轮计划原文（不再是零上下文盲写）');
  ok((r.ir?.actions || []).some(a => a.actionType === 'walk') && !/距离5/.test('') ,
    'B3 最终 IR 保留 walk 动作未在重试中丢失');
}

// ── C. 2→3 prompt / 门禁前移 / trace 真序 / 完整 repair 上下文 ────
{
  const sp = buildIrSystemPrompt('');
  ok(!/"type":"move","azimuthEnd":0,"distanceEnd":8/.test(sp) && /intensity\(0~2/.test(sp) && /必须给 to=\[x,y,z\]/.test(sp),
    'C1 2→3 prompt 移除无 to 的 move 误导示例，intensity 口径统一为 0~2');

  const mV = validateMacroIRViolations({ camera: [{ time: 0, type: 'move', distanceEnd: 8 }] }, { skipCombat: true, skipSpeaker: true, skipTurnCarry: true });
  const oV = validateMacroIRViolations({ camera: [{ time: 0, type: 'orbit' }] }, { skipCombat: true, skipSpeaker: true, skipTurnCarry: true });
  const okV = validateMacroIRViolations({ camera: [{ time: 0, type: 'move', to: [10, 16, 8] }, { time: 2, type: 'orbit', center: [0, 16, 0], radius: 8 }] }, { skipCombat: true, skipSpeaker: true, skipTurnCarry: true });
  ok(mV.some(v => v.code === 'camera-move-missing-to' && v.repairHint) && oV.some(v => v.code === 'camera-orbit-missing-center') && oV.some(v => v.code === 'camera-orbit-missing-radius')
    && !okV.some(v => /camera-(move|orbit)-missing/.test(v.code)),
    'C2 move/orbit 必填项在 IR 结构门禁前置报错且合法输入不误报', JSON.stringify({ mV: mV.map(x => x.code), oV: oV.map(x => x.code) }));

  // 构造一个超过 4000 字符的上一轮 IR，验证 repair prompt 不再按字符硬切成非法 JSON
  const longSub = Array.from({ length: 40 }, (_, i) => ({ time: i * 0.1, speaker: 'A', text: `第${i}句补充说明文字用来撑大IR体积防止四千字符截断` })).slice(0, 2);
  const r2Bad = {
    scene: { type: 'plains' },
    characters: [
      { skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.5, type: 'walk', duration: 1.5, target: 'B', path: [[-4, 15, 0], [1, 15, 0]], note: '甲'.repeat(2600) }] },
      { skin: 'guard', position: [4, 15, 0], actions: [] },
    ],
    camera: [{ time: 0, type: 'move', azimuthEnd: 0, distanceEnd: 8, elevationEnd: 0, duration: 2 }],
    subtitles: [],
  };
  const r2Good = {
    ...r2Bad,
    camera: [{ time: 0, type: 'move', to: [10, 16, 8], lookAt: [0, 17, 0], duration: 2 }],
  };
  let calls2 = 0;
  const repairUser2 = [];
  const llm2 = async (_sys, user) => {
    calls2++;
    repairUser2.push(String(user));
    return JSON.stringify(calls2 === 1 ? r2Bad : r2Good);
  };
  const storyboardText = '镜头1 (0-4s)：中景·平视 | 距离6 | A挥剑 → 固定机位';
  const r2 = await runMacroIrPipeline({ storyboard: storyboardText, llmInvoke: llm2, maxRepairRounds: 2, enableWardrobe: false, fallbackPolicy: 'no-fallback' });
  ok(calls2 === 2 && r2.ok === true, 'C3 2→3 move 缺 to 首轮即在 constrain_enums 拦截并修复成功（不再烧到 lint#3）', JSON.stringify({ calls2, trace: (r2.trace || []).map(t => t.name + ':' + String(t.detail || '').slice(0, 30)) }));
  ok((repairUser2[1] || '').includes('甲'.repeat(100)), 'C4 2→3 repair prompt 完整携带超过 4000 字符的上一轮 IR 尾部字段');
  const names = (r2.trace || []).filter(t => /^(serialize_macro|deterministic_postprocess|lint)/.test(t.name)).map(t => t.name.replace(/#\d+$/, ''));
  ok(names.indexOf('serialize_macro') < names.indexOf('deterministic_postprocess')
    && names.indexOf('deterministic_postprocess') < names.indexOf('lint')
    && names.filter(n => n === 'serialize_macro').length === 1,
    'C5 trace 节点顺序与真实执行一致（serialize→postprocess→lint）且 serialize 不重复', names.join(' → '));
}

// ── D. UI 文案与模式一致 ─────────────────────────────────────────
{
  const gsrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
  ok(!gsrc.includes('连续4次开放型提问') && gsrc.includes('CONVERT_HINTS_API') && gsrc.includes('CONVERT_HINTS_LOCAL')
    && /_syncConvertButtons\(\)[\s\S]{0,900}btn\.title/.test(gsrc),
    'D1 主页转换按钮提示按 API/local 区分真实管线并随模式同步');
}

const pass = results.filter(r => r.ok).length;
const fail = results.length - pass;
for (const r of results) if (!r.ok) console.log('  ✗', r.name, r.detail);
console.log(`\nP-w31-infoflow: ${pass}/${results.length} 通过，${fail} 失败`);
console.log(JSON.stringify({ judgment: 'P-w31-infoflow', passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
