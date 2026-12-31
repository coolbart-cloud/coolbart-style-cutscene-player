#!/usr/bin/env node
/**
 * P-w15-f-ir-violations.mjs — WP15-F IR 结构化校验与定向修复。
 *
 * 验证：
 * A. scene.type 受控枚举 + 别名归一（码头→bridge、咖啡馆→interior），未知场景给字段级 violation；
 * B. 字幕 speaker 必须可映射到角色表，否则 subtitle-speaker-unmapped；
 * C. 每个话轮必须有同角色承载动作或显式 note，否则 subtitle-turn-uncarried；
 * D. 仅明确攻击/击打/闪避/格挡/肢体接触才允许战斗动作；对白情绪（拒绝/催促/讨价还价/焦急/商量）
 *    不自动放大成 attack/hit；短语级关键词避免单字“桥/砍/打”误伤（砍价、过桥摔等）；
 * E. 管线 repair_loop 收到字段级 violations（[code] path + 定向修复），按字段修正后可收敛；
 * F. prompt 枚举与规则同步；旧 validateMacroIR 字符串出口兼容、scene=null 兼容。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const V = '?v=202612242024';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

const mi = await imp('js/converters/macro-ir.js');
const mp = await imp('js/converters/macro-ir-pipeline.js');
const st = await imp('js/converters/scene-types.js');
const {
  validateMacroIR, validateMacroIRViolations, normalizeMacroIR,
  isCombatActionType, EXPLICIT_COMBAT_EVIDENCE_RE, EMOTIONAL_DIALOGUE_RE,
  SCENE_TYPES,
} = mi;
const { runMacroIrPipeline, buildIrSystemPrompt } = mp;
const { canonicalizeSceneType } = st;

let passed = 0;
const ok = (name, cond, detail = '') => {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
};

const baseChar = (actions = []) => ({ skin: 'hero', position: [0, 15, 0], actions });
const baseIr = (over = {}) => ({
  scene: { type: 'plains' },
  camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 6, support: 'locked_off' }],
  characters: [baseChar()],
  subtitles: [],
  dependencies: [],
  effects: [],
  ...over,
});

console.log('A. scene.type 受控枚举与别名归一');
{
  ok('A1 SCENE_TYPES 单一真源含 9 个受控场景', SCENE_TYPES.length === 9 && SCENE_TYPES.includes('bridge') && SCENE_TYPES.includes('interior'), JSON.stringify(SCENE_TYPES));
  ok('A2 中文码头归一 bridge', canonicalizeSceneType('黄昏码头') === 'bridge');
  ok('A3 咖啡馆归一 interior', canonicalizeSceneType('咖啡馆') === 'interior');
  ok('A4 未知场景不猜测、保留原值交校验拒绝', canonicalizeSceneType('月亮宫') === '月亮宫');
  ok('A5 单字“桥”不误伤格斗动作名：过桥摔不归一成 bridge', canonicalizeSceneType('过桥摔') !== 'bridge', canonicalizeSceneType('过桥摔'));
  const bad = validateMacroIRViolations(baseIr({ scene: { type: '月亮宫' } }));
  const v = bad.find(x => x.code === 'scene-type-not-in-enum');
  ok('A6 未知 scene.type 产出字段级 violation', !!v && v.path === 'scene.type' && v.field === 'type' && Array.isArray(v.allowed) && v.allowed.includes('bridge'), JSON.stringify(v));
  ok('A7 violation 带定向修复提示（列举合法枚举）', !!v && v.repairHint.includes('bridge') && v.repairHint.includes('plains'));
  ok('A8 scene=null 兼容旧 IR 不报错', validateMacroIR({ scene: null, camera: [], characters: [baseChar()] }).length === 0);
  const n = normalizeMacroIR({ scene: { type: '黄昏码头' }, camera: [], characters: [] });
  ok('A9 normalizeMacroIR 仍把码头归一 bridge 并记 note', n.ir.scene.type === 'bridge' && n.notes.some(s => s.includes('bridge')));
}

console.log('B. 字幕 speaker 必须映射角色表');
{
  const ir = baseIr({ characters: [baseChar([{ time: 1, type: 'talk', duration: 2 }])], subtitles: [{ time: 1, speaker: 'B', text: '拒绝' }] });
  const vs = validateMacroIRViolations(ir, { skipCombat: true });
  const v = vs.find(x => x.code === 'subtitle-speaker-unmapped');
  ok('B1 单角色 A 却写 speaker=B → subtitle-speaker-unmapped', !!v && v.path === 'subtitles[0].speaker' && v.field === 'speaker', JSON.stringify(v));
  ok('B2 修复提示列出有效角色 id', !!v && v.repairHint.includes('A'));
  const ir2 = baseIr({
    characters: [baseChar([{ time: 1, type: 'talk', duration: 2 }]), baseChar([{ time: 1, type: 'talk', duration: 2 }])],
    subtitles: [{ time: 1, speaker: 'B', text: '好' }],
  });
  ok('B3 双角色时 speaker=B 合法（无 speaker violation）',
    validateMacroIRViolations(ir2, { skipCombat: true }).every(x => x.code !== 'subtitle-speaker-unmapped'));
  const ir3 = baseIr({ characters: [baseChar([{ time: 1, type: 'talk', duration: 2 }])], subtitles: [{ time: 1, speaker: '角色A', text: '好' }] });
  ok('B4 角色A 别名可映射到 A', validateMacroIRViolations(ir3, { skipCombat: true }).length === 0);
}

console.log('C. 每个话轮必须有承载动作或显式 note');
{
  const ir = baseIr({ characters: [baseChar([])], subtitles: [{ time: 1, speaker: 'A', text: '走吧' }] });
  const vs = validateMacroIRViolations(ir, { skipCombat: true });
  const v = vs.find(x => x.code === 'subtitle-turn-uncarried');
  ok('C1 无动作且无 note → subtitle-turn-uncarried', !!v && v.path === 'subtitles[0]', JSON.stringify(v));
  ok('C2 修复提示包含 talk 与 note 两条合法路径', !!v && v.repairHint.includes('talk') && v.repairHint.includes('note'));
  const covered = baseIr({ characters: [baseChar([{ time: 1, type: 'talk', duration: 2 }])], subtitles: [{ time: 1, speaker: 'A', text: '走吧' }] });
  ok('C3 同角色 talk 覆盖字幕起点 → 通过', validateMacroIRViolations(covered, { skipCombat: true }).length === 0);
  const noted = baseIr({ characters: [baseChar([])], subtitles: [{ time: 1, speaker: 'A', text: '走吧', note: '画外音，无需舞台说话动作' }] });
  ok('C4 显式 note 说明 → 通过', validateMacroIRViolations(noted, { skipCombat: true }).length === 0);
  const wrongSpeaker = baseIr({
    characters: [baseChar([]), baseChar([{ time: 1, type: 'talk', duration: 2 }])],
    subtitles: [{ time: 1, speaker: 'A', text: '走吧' }],
  });
  ok('C5 其他角色动作不能替本话轮承载（必须同说话人）',
    validateMacroIRViolations(wrongSpeaker, { skipCombat: true }).some(x => x.code === 'subtitle-turn-uncarried'));
}

console.log('D. 对白情绪不等于打斗 + 短语级证据防误伤');
{
  ok('D1 attack/hit/dodge/武器攻守动作归类战斗类', isCombatActionType('attack') && isCombatActionType('hit') && isCombatActionType('dodge') && isCombatActionType('overhead_swing'));
  ok('D2 talk/wave/nod 非战斗类', !isCombatActionType('talk') && !isCombatActionType('wave') && !isCombatActionType('nod'));
  ok('D3 情绪对白检测覆盖拒绝/催促/讨价还价/焦急/商量',
    ['拒绝', '催促', '讨价还价', '焦急', '商量'].every(w => EMOTIONAL_DIALOGUE_RE.test(`我不${w}你`)));
  ok('D4 单字防误伤：“砍价”不算战斗依据', !EXPLICIT_COMBAT_EVIDENCE_RE.test('两人在集市砍价讨价还价'));
  ok('D5 单字防误伤：单独“桥”不算战斗依据，但“过桥摔”算明确招式',
    !EXPLICIT_COMBAT_EVIDENCE_RE.test('桥') && EXPLICIT_COMBAT_EVIDENCE_RE.test('他使出过桥摔'));
  ok('D6 明确攻击/闪避分镜文本可作依据', EXPLICIT_COMBAT_EVIDENCE_RE.test('A 挥拳攻击 B，B 侧身闪避'));

  const emotionalIr = baseIr({
    characters: [baseChar([{ time: 1, type: 'attack', duration: 1 }])],
    subtitles: [{ time: 1, speaker: 'A', text: '不行，我拒绝！这件事没得商量' }],
  });
  const vs = validateMacroIRViolations(emotionalIr, { sourceText: '码头边，A 与 B 讨价还价，A 焦急地拒绝并催促 B。' });
  const v = vs.find(x => x.code === 'combat-action-without-evidence');
  ok('D7 对白情绪被映射 attack 且分镜无战斗依据 → combat-action-without-evidence',
    !!v && v.path === 'characters[0].actions[0].type' && v.current === 'attack', JSON.stringify(v));
  ok('D8 修复提示要求改 talk/face/nod/shake_head 或写显式依据', !!v && v.repairHint.includes('talk') && v.repairHint.includes('note'));
  const vsNoSource = validateMacroIRViolations(emotionalIr);
  ok('D9 无 sourceText 时仅凭“情绪对白重叠 + 无显式依据”也拦截', vsNoSource.some(x => x.code === 'combat-action-without-evidence'));

  const explicitIr = baseIr({
    characters: [baseChar([{ time: 1, type: 'attack', duration: 1 }, { time: 1, type: 'hit', duration: 1 }])],
    subtitles: [{ time: 1, speaker: 'A', text: '休想！' }],
  });
  ok('D10 分镜明确写攻击/击打 → 战斗动作放行',
    validateMacroIRViolations(explicitIr, { sourceText: '镜头1 (0-6s)：A 挥拳攻击 B，B 被击中受击。' }).every(x => x.code !== 'combat-action-without-evidence'));
  const notedIr = baseIr({ characters: [baseChar([{ time: 1, type: 'attack', duration: 1, note: '分镜明确：A 举剑攻击' }])], subtitles: [{ time: 1, speaker: 'A', text: '拒绝' }] });
  ok('D11 动作 note 写明明确战斗依据 → 放行',
    validateMacroIRViolations(notedIr, { skipCombat: false }).every(x => x.code !== 'combat-action-without-evidence'));
  const socialIr = baseIr({ characters: [baseChar([{ time: 1, type: 'talk', duration: 2 }])], subtitles: [{ time: 1, speaker: 'A', text: '我拒绝，你再商量商量' }] });
  ok('D12 纯对白冲突用 talk → 0 violations', validateMacroIRViolations(socialIr, { sourceText: '两人商量，A 拒绝并催促 B。' }).length === 0);
}

console.log('E. 管线 repair_loop 接收字段级 violations 并定向修复');
{
  const structured = '[场景]\ntype=plains\n\n[人物A]\nskin=hero\npos=-4,15,0\n\n[人物B]\nskin=guard\npos=4,15,0\n\n[镜头]\n0: cut shot=medium subject=A dur=4';
  let calls = 0;
  let secondPrompt = '';
  const goodIr = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 4, support: 'locked_off' }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 1, type: 'talk', duration: 2 }] }, { skin: 'guard', position: [4, 15, 0], actions: [] }],
    subtitles: [{ time: 1, speaker: 'A', text: '不行' }], dependencies: [], effects: [],
  };
  const badScene = JSON.parse(JSON.stringify(goodIr));
  badScene.scene.type = '月亮宫';
  const res = await runMacroIrPipeline({
    storyboard: structured,
    maxRepairRounds: 2,
    llmInvoke: async (_sys, user) => {
      calls += 1;
      if (calls === 1) return JSON.stringify(badScene);
      secondPrompt = user;
      return JSON.stringify(goodIr);
    },
  });
  ok('E1 首轮 scene 非法触发定向修复，第二轮收敛 ok=true', res.ok === true && calls === 2 && res.rounds === 1, `ok=${res.ok} calls=${calls} rounds=${res.rounds} errs=${JSON.stringify(res.conformanceErrors)}`);
  ok('E2 修复 prompt 带 violation code 与字段路径',
    secondPrompt.includes('[scene-type-not-in-enum] scene.type') && secondPrompt.includes('定向修复'), secondPrompt.slice(0, 300));
  ok('E3 成功结果回传 conformanceViolations=[]', Array.isArray(res.conformanceViolations) && res.conformanceViolations.length === 0);

  // 话轮承载定向修复：字幕紧邻下一动作（<0.25s），ensureSpeechActions 不硬塞 talk → 第二轮补 note 收敛
  let calls2 = 0;
  let secondPrompt2 = '';
  const closeIr = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 4, support: 'locked_off' }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 1.1, type: 'wave', duration: 0.4 }] }, { skin: 'guard', position: [4, 15, 0], actions: [] }],
    subtitles: [{ time: 1.0, speaker: 'A', text: '好' }], dependencies: [], effects: [],
  };
  const fixedIr = JSON.parse(JSON.stringify(closeIr));
  fixedIr.subtitles[0].note = '短促回应与紧邻挥手同步，无需额外 talk';
  const res2 = await runMacroIrPipeline({
    storyboard: structured,
    maxRepairRounds: 2,
    llmInvoke: async (_sys, user) => {
      calls2 += 1;
      if (calls2 === 1) return JSON.stringify(closeIr);
      secondPrompt2 = user;
      return JSON.stringify(fixedIr);
    },
  });
  ok('E4 无承载动作话轮触发 subtitle-turn-uncarried 并进修复轮', calls2 === 2 && /\[subtitle-turn-uncarried\] subtitles\[0\]/.test(secondPrompt2), `calls=${calls2} prompt=${secondPrompt2.slice(0, 260)}`);
  ok('E5 第二轮给 subtitles[0].note 显式说明后收敛 ok=true', res2.ok === true && res2.rounds === 1, `ok=${res2.ok} errs=${JSON.stringify(res2.conformanceErrors)}`);
}

console.log('F. prompt 同步与旧出口兼容');
{
  const prompt = buildIrSystemPrompt('');
  ok('F1 prompt 注入 SCENE_TYPES 受控枚举', prompt.includes('SCENE_TYPES = ') && prompt.includes('"bridge"') && prompt.includes('"interior"'));
  ok('F2 prompt 保留码头/渡口/桥岸对应 bridge 与对白情绪不等于打斗两条硬规则',
    prompt.includes('码头/渡口/桥岸对应 bridge') && prompt.includes('对白情绪不等于打斗'));
  const legacy = validateMacroIR({ camera: 'bad', characters: [] });
  ok('F3 旧 validateMacroIR 仍返回字符串数组并含原消息', Array.isArray(legacy) && legacy.every(x => typeof x === 'string') && legacy.some(s => s.includes('characters 必须是非空数组')));
  const vs = validateMacroIRViolations({ camera: 'bad', characters: [] });
  ok('F4 结构错误也包成字段级 violation（path + repairHint）', vs.length >= 2 && vs.every(v => typeof v.path === 'string' && typeof v.repairHint === 'string'));
}

console.log(`\nPASS ${passed} / FAIL 0`);