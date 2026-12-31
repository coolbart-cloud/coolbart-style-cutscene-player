#!/usr/bin/env node
/**
 * P-w21-api-grounding.mjs — WP21-API-1 动作语义接地与可执行修复反馈判据
 *
 * 守护：
 *  A. 接地别名表从 node-registry 单一真源派生（80 动作，中英词条可精确归一，不硬编码第二份动作表）
 *  B. 非法动作不模糊硬改：pant 不映射成 pant_on_knee；violation 带候选、canOmit、可执行 repairHint
 *  C. 镜头 type 等枚举违规同样带候选/可执行修复提示（覆盖 dolly_out）
 *  D. normalizeMacroIR 归一 alias（横剑挡→sword_parry）但保留未知值交 validator；本地 resolveActionIdByCn 同源
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612261105';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const reg = await imp('js/node-registry.js');
const g = await imp('js/converters/action-grounding.mjs');
const ir = await imp('js/converters/macro-ir.js');
const ta = await imp('js/translation-agent.js');
const pipe = await imp('js/converters/macro-ir-pipeline.js');

// ── A. 单一真源与别名归一 ─────────────────────────────────────────
ok(g.ACTION_GROUNDING_STATS.actionCount === reg.ACTION_TYPE_KEYS.length
  && g.ACTION_GROUNDING_STATS.actionCount === 81,
  'API1-A1 动作接地表从 node-registry 派生（81 键，无手抄第二份）',
  JSON.stringify(g.ACTION_GROUNDING_STATS));
ok(g.ACTION_GROUNDING_STATS.aliasCount > g.ACTION_GROUNDING_STATS.actionCount,
  'API1-A2 别名表包含 key + 中英词条 + 空格/下划线变体');
ok(g.resolveActionTypeAlias('walk')?.matchedBy === 'canonical', 'API1-A3 合法 key 直通 canonical');
ok(g.resolveActionTypeAlias('pant on knee')?.actionType === 'pant_on_knee',
  'API1-A4 英文空格别名归一（pant on knee → pant_on_knee）');
ok(g.resolveActionTypeAlias('横剑挡')?.actionType === 'sword_parry'
  && g.resolveActionTypeAlias('剑格挡')?.actionType === 'sword_parry',
  'API1-A5 中文别名归一（横剑挡/剑格挡 → sword_parry）');
ok(g.resolveActionIdByText('行走') === 'walk' && g.resolveActionIdByText('等待') === 'idle',
  'API1-A6 中文基础动作词条归一（行走/等待）');

// ── B. 非法动作：候选 + canOmit + 可执行反馈，不静默错改 ───────────
{
  const gp = g.groundActionType('pant');
  ok(gp.status === 'invalid' && gp.actionType === null, 'API1-B1 pant 判 invalid，不模糊映射');
  ok(gp.candidates?.some((c) => c.type === 'pant_on_knee'),
    'API1-B2 pant 提供最近候选 pant_on_knee 作为参考', JSON.stringify(gp.candidates));
  ok(gp.canOmit === true && /删除|并入|合并/.test(gp.repairHint) && /talk/.test(gp.repairHint),
    'API1-B3 repairHint 明确可由 LLM 删除/并入同角色 talk');
  ok(/不要|禁止|不要发明/.test(gp.repairHint) && /不要再输出/.test(gp.repairHint),
    'API1-B4 repairHint 明确禁止原样重发未知 key');

  const baseIR = {
    scene: { type: 'interior' },
    characters: [{
      skin: 'steve', position: [0, 0, 0],
      actions: [{ time: 0, type: 'pant', duration: 1 }],
    }],
    camera: [{ time: 0, type: 'shot', subject: 'A' }],
    subtitles: [],
  };
  const norm = ir.normalizeMacroIR(baseIR);
  ok(norm.ir.characters[0].actions[0].type === 'pant',
    'API1-B5 normalizeMacroIR 不静默删除/改写未知动作（保留原值交 validator）',
    JSON.stringify(norm.ir.characters[0].actions[0]));
  const vs = ir.validateMacroIRViolations(norm.ir, { skipCombat: true, skipSpeaker: true, skipTurnCarry: true });
  const v = vs.find((x) => x.code === 'action-type-not-in-enum');
  ok(!!v && v.path === 'characters[0].actions[0].type',
    'API1-B6 validator 产出结构化 action-type-not-in-enum violation', JSON.stringify(vs));
  ok(!!v && v.canOmit === true && Array.isArray(v.allowedCandidates) && v.allowedCandidates.includes('pant_on_knee'),
    'API1-B7 violation 携带 canOmit 与 allowedCandidates', JSON.stringify(v));
  ok(!!v && /删除/.test(v.repairHint) && /talk/.test(v.repairHint),
    'API1-B8 violation repairHint 可直接进入 repair prompt');

  // 别名在 normalize 阶段确定性归一
  const aliasIR = JSON.parse(JSON.stringify(baseIR));
  aliasIR.characters[0].actions[0] = { time: 0, type: '横剑挡', duration: 1 };
  const norm2 = ir.normalizeMacroIR(aliasIR);
  ok(norm2.ir.characters[0].actions[0].type === 'sword_parry'
    && norm2.notes.some((n) => /动作接地别名/.test(n)),
    'API1-B9 normalizeMacroIR 将别名归一为 canonical 并留 note',
    JSON.stringify({ a: norm2.ir.characters[0].actions[0], notes: norm2.notes }));
}

// ── C. 镜头 type 等枚举的可执行反馈 ────────────────────────────────
{
  const camIR = {
    scene: { type: 'interior' },
    characters: [{ skin: 'steve', position: [0, 0, 0], actions: [] }],
    camera: [{ time: 0, type: 'dolly_out' }],
    subtitles: [],
  };
  const vs = ir.validateMacroIRViolations(camIR, { skipCombat: true, skipSpeaker: true, skipTurnCarry: true });
  const v = vs.find((x) => x.code === 'camera-type-not-in-enum');
  ok(!!v && v.path === 'camera[0].type', 'API1-C1 dolly_out 产出 camera-type-not-in-enum violation', JSON.stringify(vs));
  ok(!!v && Array.isArray(v.allowedCandidates) && v.allowedCandidates.length > 0
    && v.allowedCandidates.every((c) => reg.CAMERA_TYPE_KEYS.includes(c)),
    'API1-C2 镜头违规候选均为合法 8 个镜头类型之一', JSON.stringify(v?.allowedCandidates));
  ok(!!v && /move/.test(v.repairHint) && /dolly_out/.test(v.repairHint),
    'API1-C3 repairHint 指名合法集合、相近候选及推拉镜头的正确表达');
}

// ── D. 本地结构化桥与 API ground 同源 + prompt 硬规则 ──────────────
{
  ok(ta.resolveActionIdByCn('横剑挡') === 'sword_parry'
    && ta.resolveActionIdByCn('剑格挡') === 'sword_parry'
    && ta.resolveActionIdByCn('行走') === 'walk'
    && ta.resolveActionIdByCn('等待') === 'idle',
    'API1-D1 translation-agent 结构化动作桥改为共享 action-grounding（不再本地手抄表）');
  ok(ta.resolveActionIdByCn('pant') === null,
    'API1-D2 本地结构化桥对 pant 仍返回 null（不模糊映射）');
  const prompt = pipe.buildIrSystemPrompt('测试背景');
  ok(/动作接地/.test(prompt) && /不要发明|禁止发明/.test(prompt) && /pant/.test(prompt),
    'API1-D3 阶段② system prompt 注入动作接地硬规则（方式词不得发明 action.type）');
}

console.log(`\nP-w21-api-grounding: passed=${pass}, failed=${fail}`);
process.exit(fail ? 1 : 0);