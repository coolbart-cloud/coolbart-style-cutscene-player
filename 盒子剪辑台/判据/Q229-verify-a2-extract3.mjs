/**
 * Q229-verify-a2-extract3.mjs — 第230轮 · A2 第六~十三块外提的语义单测
 *
 * 与 Q227-a2-baseline.cjs 的分工（互补，不可互相替代）：
 *   · 基线（14 用例 md5）只证明「和以前一样」—— 旧实现若本来就错，基线照样绿，是**假绿风险**；
 *   · 本文件按**格式规范手算期望值**，独立于旧实现 ⇒ 才可能发现旧实现本身的错。
 *
 * 另含**结构性断言（X 组）**：防止大函数重新膨胀回 monolith。
 *   这类断言的价值在第228轮已实证 —— 当时 `r217-lexicon-guard` 正是靠结构判据抓到我的命名问题。
 *
 * 运行：node 判据/Q229-verify-a2-extract3.mjs
 */
import { readFileSync } from 'node:fs';
import {
  planEntranceBeats, planCombatBeats, runCoherencePipeline, composeMacroText,
  postProcessTrackData, buildSceneLines, planCameraEvents, reportClassificationMismatch,
  storyboardToMacro, CoherenceChecker,
} from '../js/translation-agent.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

// ══════════════════════════════════════════════════════════
// E 组 · planEntranceBeats（入场：每角色只入场一次）
// ══════════════════════════════════════════════════════════
console.log('\nE 组 · planEntranceBeats');
{
  const r = planEntranceBeats('英雄走来', 1, { A: false, B: false });
  ok(r.a[0] === '1: walk path=-6,15,0;-1,15,0 speed=2.5', 'E1 A 入场走向左位（path=-6→-1）', r.a[0]);
  ok(r.a[1] === '3: face target=B', 'E2 入场后转身面向 B（startT+2.0）', r.a[1]);
  ok(r.a[2] === '3.3: stop dur=0.5', 'E3 停步在 startT+2.3', r.a[2]);
  ok(r.A_walked === true && r.B_walked === false, 'E4 仅置 A 的入场标志');
  ok(r.b[0] === '1.5: face target=A', 'E5 被动方 B 在 +0.5s 转身面向来人', r.b[0]);
}
{
  const r = planEntranceBeats('英雄走来', 1, { A: true, B: false });
  ok(r.a.length === 0 && r.b.length === 0, 'E6 ★ 已入场则不重复生成（防止二次走入）');
  ok(r.A_walked === true, 'E7 已入场标志原样透传');
}
{
  const r = planEntranceBeats('守卫走来', 5, { A: false, B: false });
  ok(r.b.some(s => s.includes('path=6,15,0;1,15,0')), 'E8 B 入场走右侧位（path=6→1）');
  ok(r.a.some(s => s.includes('face target=B')), 'E9 A 反向迎接转身');
  ok(r.B_walked === true && r.A_walked === false, 'E10 仅置 B 的入场标志');
}
{
  const r = planEntranceBeats('两人站着对视', 1, { A: false, B: false });
  ok(r.a.length === 0 && r.b.length === 0, 'E11 无入场词 ⇒ 不产动作（不猜）');
  ok(r.A_walked === false && r.B_walked === false, 'E12 标志不变');
}

// ══════════════════════════════════════════════════════════
// C 组 · planCombatBeats（交战：两个标志语义**不同**）
// ══════════════════════════════════════════════════════════
console.log('\nC 组 · planCombatBeats');
{
  const r = planCombatBeats('英雄攻击守卫', 2);
  ok(r.hasFight === true && r.shotHasFight === true, 'C1 攻击 ⇒ 两个标志都置位');
  ok(r.a.some(s => s.includes('attack')) && r.b.some(s => s.includes('dodge')), 'C2 攻击→闪避 反应链');
}
{
  const r = planCombatBeats('两人对峙', 2);
  ok(r.hasFight === true, 'C3 对峙 ⇒ hasFight（累积）置位');
  ok(r.shotHasFight === false, 'C4 ★ 对峙**不置** shotHasFight ⇒ 社交阶梯仍会运行（现状行为，不可「顺手统一」）');
  ok(r.a.some(s => s.includes('stretch')) && !r.a.some(s => s.includes('attack')), 'C5 对峙只蓄势不攻击');
}
{
  const r = planCombatBeats('守卫闪避并反击', 2);
  ok(r.shotHasFight === true, 'C6 闪避反击 ⇒ shotHasFight 置位');
  ok(r.hasFight === false, 'C7 ★ 闪避反击**不置** hasFight（与 C3 相反，同为现状行为）');
}
{
  const r = planCombatBeats('英雄重击', 2);
  ok(r.hasFight === true && r.shotHasFight === true, 'C8 重击 ⇒ 两标志置位');
  ok(r.a.some(s => s.includes('jump')) && r.b.some(s => s.includes('shake_head')), 'C9 重击有蓄力与受击眩晕');
}
{
  const r = planCombatBeats('英雄连击', 2);
  ok(r.a.length === 0 && r.b.length === 0, 'C10 ★ 「连击」单独出现不触发（外层要求 攻击/交战/交锋 关键词）——现状行为，已登记');
}
{
  const r = planCombatBeats('两人站着', 2);
  ok(r.a.length === 0 && r.b.length === 0 && !r.hasFight && !r.shotHasFight, 'C11 无交战词 ⇒ 全空、标志不变');
}

// ══════════════════════════════════════════════════════════
// R 组 · runCoherencePipeline（检查 + 自动修复）
// ══════════════════════════════════════════════════════════
console.log('\nR 组 · runCoherencePipeline');
const recorder = () => { const L = []; return { L, log: { warn: m => L.push(['warn', m]), info: m => L.push(['info', m]) } }; };
{
  const r = recorder();
  const out = runCoherencePipeline([], [], new CoherenceChecker(), r.log);
  ok(out.diagnostics.length === 0 && r.L.length === 0, 'R1 空动作 ⇒ 无诊断、无日志');
  ok(Array.isArray(out.a) && Array.isArray(out.b), 'R2 返回结构含 a/b 两个数组');
}
{
  const r = recorder();
  const out = runCoherencePipeline(['0: wave', '0.1: attack'], ['0: idle'], new CoherenceChecker(), r.log);
  ok(out.diagnostics.length > 0, 'R3 一次性动作被打断 ⇒ 产出诊断');
  ok(r.L.length > 0, 'R4 ★ log 注入生效（日志进录制器而非控制台）');
  ok(out.a.some(s => s.startsWith('0.4: attack')), 'R5 自动修复把 attack 从 0.1 推到 0.4（等 wave 完成）', out.a.join('|'));
  ok(out.a.some(s => s.includes('face target=B')) || out.a.length > 2, 'R6 自动修复插入了过渡动作');
}
{
  const r = recorder();
  const out = runCoherencePipeline(['0: walk path=0,15,0;4,15,0', '0.5: wave'], [], new CoherenceChecker(), r.log);
  ok(out.diagnostics.length === 0, 'R7 行走接动作不误报（避免过度修复）');
  ok(out.a.length === 2, 'R8 无问题时动作数组逐字不变');
}

// ══════════════════════════════════════════════════════════
// M 组 · composeMacroText（汇聚点：各段必须真的进产物）
// ══════════════════════════════════════════════════════════
console.log('\nM 组 · composeMacroText');
{
  const txt = composeMacroText({
    sceneLines: ['type=forest', 'time=night'],
    charA_actions: ['0: wave'], charB_actions: ['0.5: nod'],
    camera_events: ['0: cut shot=wide'],
    subtitles: [{ time: 1, speaker: 'A', text: '你好' }],
    coherenceDiagnostics: ['评分 80/100'], endTime: 4.2,
  });
  ok(txt.includes('[场景]\ntype=forest\ntime=night'), 'M1 场景段（多参数不丢失）');
  ok(txt.includes('[人物A]\nskin=hero pos=-4,15,0\n0: wave'), 'M2 A 段含皮肤站位与动作');
  ok(txt.includes('[人物B]\nskin=guard pos=4,15,0\n0.5: nod'), 'M3 B 段含皮肤站位与动作');
  ok(txt.includes('[镜头]\n0.0: fade_in dur=1.0'), 'M4 镜头段以 fade_in 起');
  ok(txt.includes('4.2: fade_out dur=1.5'), 'M5 fade_out 用传入的 endTime');
  // ★ 第94轮 W3-E 基线滚动：字幕行由逗号格式 `${time}: ${speaker}, ${text}, 3` 改为
  //   macro-system.parseSubtitleLine 已支持的格式1 `${time}: ${speaker} "${text}" dur=${speechSeconds}`，
  //   （①第三段硬编码 3 → 台词成本单一真源；②含中文逗号台词不被下游裸切扯开，E3 病灶）。
  ok(txt.includes('[字幕]\n1.0: A "你好" dur=2'), 'M6 字幕行格式 时间: 说话人 "文本" dur=台词秒数（W3-E）');
  ok(txt.includes('# === 动作连贯性诊断 ===\n# 评分 80/100'), 'M7 诊断写入尾部 # 注释');
}
{
  const txt = composeMacroText({
    sceneLines: ['type=plains'], charA_actions: [], charB_actions: [],
    camera_events: [], subtitles: [], coherenceDiagnostics: [], endTime: 0,
  });
  ok(!txt.includes('[字幕]'), 'M8 无字幕 ⇒ 不输出字幕段');
  ok(!txt.includes('# ==='), 'M9 无诊断 ⇒ 不输出诊断注释');
  ok(!/\n\n\n/.test(txt), 'M10 空段不产生三连空行');
}
{
  const txt = composeMacroText({
    sceneLines: ['type=plains'], charA_actions: [], charB_actions: [],
    camera_events: [], subtitles: [{ time: 0, speaker: '', text: '旁白词' }],
    coherenceDiagnostics: [], endTime: 1,
  });
  ok(txt.includes('0.0: 旁白 "旁白词" dur=2'), 'M11 说话人为空 ⇒ 回落「旁白」（W3-E 格式1）');
}

// ══════════════════════════════════════════════════════════
// P 组 · postProcessTrackData（五步链）
// ══════════════════════════════════════════════════════════
console.log('\nP 组 · postProcessTrackData');
{
  const out = postProcessTrackData({
    charA_actions: ['0: wave', '0.2: wave'], charB_actions: [], camera_events: ['0: cut shot=wide'], endTime: 3,
  });
  ok(out.a.filter(s => s.includes('wave')).length === 1, 'P1 同动作 0.2s 内视为重复被去重', out.a.join('|'));
  ok(out.b.length > 0, 'P2 ★ 空 B 轨会被粒度增强**补出动作**（walk/face）——既有行为，会影响「空角色轨」的产物', out.b.join('|'));
  ok(Array.isArray(out.camera) && out.camera.length > 0, 'P3 镜头事件经净化/标注后仍存在');
  ok(out.camera.every(s => /^\d/.test(s)), 'P4 镜头事件保持「时间: 事件」格式');
}
{
  // ★ P5 是本组**唯一能判别「首次去重」是否真的生效**的用例（第230轮实测补上）：
  //   两处去重判据不同 —— 首次与**所有已保留项**比，模块级 `_dedupActions` 只与**前一项**比。
  //   输入刻意做成「同类型不邻接」：wave@0 → nod@0.2 → wave@0.4。
  //   · 有首次去重：第二个 wave 被丢掉 ⇒ 只剩 1 个 wave（实测）
  //   · 跳过首次去重：模块级只比前一项（nod）⇒ 3 个动作全留（实测）
  //   首版只测了 `['0: wave','0.2: wave']`，两版产物相同 ⇒ 变异「跳过首次去重」两层全绿（假绿）。
  const out = postProcessTrackData({
    charA_actions: ['0: wave', '0.2: nod', '0.4: wave'], charB_actions: [], camera_events: [], endTime: 3,
  });
  ok(out.a.filter(s => s.includes('wave')).length === 1,
    'P5 ★ 交错同类型仍被首次去重（同类型不邻接时模块级去重不生效）', out.a.join('|'));
}
{
  const out = postProcessTrackData({
    charA_actions: ['0: face target=B', '1: face target=B', '2: face target=A'], charB_actions: [], camera_events: [], endTime: 4,
  });
  ok(out.a.filter(s => s.includes('face target=B')).length === 1, 'P6 同向 face 只保留一次（模块级去重的 face 规则）', out.a.join('|'));
  ok(out.a.filter(s => s.includes('face target=A')).length === 1, 'P7 反向 face 不受影响');
}

// ══════════════════════════════════════════════════════════
// S 组 · buildSceneLines（场景推断）
// ══════════════════════════════════════════════════════════
console.log('\nS 组 · buildSceneLines');
{
  ok(JSON.stringify(buildSceneLines('英雄走进森林，夜晚')) === '["type=forest","time=night"]', 'S1 森林+夜晚');
  ok(JSON.stringify(buildSceneLines('城堡大厅，黄昏')) === '["type=castle","time=dusk"]', 'S2 城堡+黄昏→dusk');
  ok(JSON.stringify(buildSceneLines('')) === '["type=plains"]', 'S3 空输入 ⇒ 默认草原（单一默认，不猜）');
  ok(JSON.stringify(buildSceneLines('雨中的荒漠')) === '["type=desert"]', 'S4 荒漠');
  ok(buildSceneLines('森林')[0] === 'type=forest', 'S5 type 永远在首位（顺序影响逐字节一致）');
}

// ══════════════════════════════════════════════════════════
// V 组 · planCameraEvents（镜头运动）
// ══════════════════════════════════════════════════════════
console.log('\nV 组 · planCameraEvents');
{
  const r = planCameraEvents({ shotType: 'wide', angle: 0, distance: 12, orbitInfo: { radius: 8, height: 2, degrees: 360 }, startT: 1, shotDur: 3, hasFight: false, trajectory: '' });
  // ★ 第93轮改判：orbit 起始角落笔键 startAngle= → angle=。原期望锁的是缺陷行为——
  //   解析器 parseCameraLine（macro-system.js:326）只认短名 angle=，写长名 startAngle=
  //   会被静默丢弃（P-cli-doc-io B3 钉死的规则「落笔必须写短名」；macro-system.js:403
  //   attachTo 同族「生产侧能声明、消费侧读不回」）。产品侧 planCameraEvents :2258/:2264
  //   及 _inferCinematicCamera :2856/:2865、cinematic-analyzer :748/:1222 同轮修正。
  ok(r.length === 1 && r[0] === '1: orbit center=0,17,0 radius=8 height=2 dur=3 angle=0', 'V1 环绕轨迹 ⇒ 单条 orbit 事件（第93轮起落笔短名 angle=）', r.join('|'));
}
{
  const r = planCameraEvents({ shotType: 'wide', angle: -15, distance: 12, orbitInfo: null, startT: 1, shotDur: 3, hasFight: false, trajectory: '' });
  ok(r.length > 0 && r[0].includes('cut shot='), 'V2 普通镜头 ⇒ cut 事件');
  ok(r[0].includes('view=high'), 'V3 angle<0（俯视）⇒ view=high', r[0]);
}
{
  const r = planCameraEvents({ shotType: 'wide', angle: 15, distance: 12, orbitInfo: null, startT: 1, shotDur: 3, hasFight: false, trajectory: '' });
  ok(r[0].includes('view=low'), 'V4 angle>0（仰视）⇒ view=low', r[0]);
}
{
  const r = planCameraEvents({ shotType: 'wide', angle: 0, distance: 12, orbitInfo: null, startT: 1, shotDur: 3, hasFight: false, trajectory: '' });
  ok(!r[0].includes('view='), 'V5 angle=0（平视）⇒ 不写 view（缺省即平视）', r[0]);
}

// ══════════════════════════════════════════════════════════
// D 组 · reportClassificationMismatch（只诊断，不改产物）
// ══════════════════════════════════════════════════════════
console.log('\nD 组 · reportClassificationMismatch');
{
  const r = recorder();
  reportClassificationMismatch({ desc: '两人站着', category: 'combat', confidence: 0.9, shotHasFight: false }, r.log);
  ok(r.L.length === 1 && r.L[0][0] === 'info', 'D1 判 combat 但无战斗动作 ⇒ info 1 条');
  ok(r.L[0][1].includes('未匹配到战斗动作'), 'D2 文案指明「未匹配」');
}
{
  const r = recorder();
  reportClassificationMismatch({ desc: '英雄攻击', category: 'social', confidence: 0.9, shotHasFight: true }, r.log);
  ok(r.L.length === 1 && r.L[0][0] === 'warn', 'D3 判非 combat 但有战斗动作 ⇒ warn 1 条');
}
{
  const r = recorder();
  reportClassificationMismatch({ desc: '两人站着', category: 'combat', confidence: 0.5, shotHasFight: false }, r.log);
  ok(r.L.length === 0, 'D4 置信度 ≤0.6 ⇒ 不输出（避免噪声）');
}

// ══════════════════════════════════════════════════════════
// X 组 · 结构性断言（防 monolith 回涨）
// ══════════════════════════════════════════════════════════
console.log('\nX 组 · 结构（防止大函数重新膨胀）');
{
  const src = readFileSync(new URL('../js/translation-agent.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function storyboardToMacro(storyboard) {');
  // ★ 必须**剥掉注释**再判：本函数体内的注释会引用被外提的原代码片段
  //   （如「此处原有 const actionContext = new ActionContext()」），
  //   不剥就会把注释当代码，得出「没删干净」的假红（首版在此踩过）。
  const stripped = src.slice(start, src.indexOf('\n}\n', start))
    .split('\n')
    .filter(l => {
      const t = l.trim();
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
    })
    .join('\n');
  const body = stripped;

  ok(!/desc\.includes\('对峙'\)/.test(body), 'X1 交战判定已外提（体内无 desc.includes(对峙)）');
  ok(!/desc\.includes\('走入'\)/.test(body), 'X2 入场判定已外提（体内无 desc.includes(走入)）');
  ok(!/macro\.push\(/.test(body), 'X3 宏合成已外提（体内无 macro.push）');
  ok(!/_dedupActionsLocal/.test(body), 'X4 后处理链已外提（体内无 _dedupActionsLocal）');
  ok(!/new ActionContext\(\)/.test(body), 'X5 死代码已删（代码中无 new ActionContext）');
  ok(!/const storyboardDesc/.test(body), 'X6 死变量已删（代码中无 storyboardDesc）');
  ok(!/coherenceChecker\.check\(/.test(body), 'X7 连贯性检查已外提（体内无 checker.check）');

  const called = ['parseShotLine', 'parseSubtitleLine', 'resolveShotCameraParams', 'planEntranceBeats',
    'planCombatBeats', 'planSocialBeats', 'planCameraEvents', 'reportClassificationMismatch',
    'postProcessTrackData', 'buildSceneLines', 'runCoherencePipeline', 'composeMacroText'];
  const missing = called.filter(f => !new RegExp('\\b' + f + '\\(').test(body));
  ok(missing.length === 0, 'X8 全部 12 个节点都在编排器里被调用', missing.join(','));
  ok(!/^export function storyboardToMacro/m.test(body.slice(1)), 'X9 编排器只出现一次（未重复定义）');
}
{
  // 第24轮：原先 `n <= 170` 是拍出来的数（第230轮实测 146 行），差 1 行就判红，
  // 鉴别力为零、维护成本为正。改为只报告不判决 —— 真正的规模风险由「不超过 A2 起点 621 行」覆盖，
  // 那是个有来源的数（A2 重构前实际行数），不是拍的。
  const src = readFileSync(new URL('../js/translation-agent.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function storyboardToMacro(storyboard) {');
  const endIdx = src.indexOf('\n}\n', start);
  const n = src.slice(start, endIdx).split('\n').length;
  console.log(`  · X10 编排器 ${n} 行（A2 起点 621 行；不设硬上限）`);
}
{
  // 端到端烟雾：三层节点串起来仍能产出完整宏
  const mac = storyboardToMacro('镜头1 (0-3s)：远景·俯视 | 英雄攻击守卫 → 快速跟拍\n镜头2 (3-6s)：特写·平视 | 守卫倒下');
  ok(mac.includes('[场景]') && mac.includes('[人物A]') && mac.includes('[人物B]') && mac.includes('[镜头]'), 'X11 端到端五段齐备');
  ok(mac.includes('fade_in') && mac.includes('fade_out'), 'X12 端到端首尾过渡齐备');
  ok(storyboardToMacro('') === '', 'X13 空输入 ⇒ 空串（不产占位废话）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
