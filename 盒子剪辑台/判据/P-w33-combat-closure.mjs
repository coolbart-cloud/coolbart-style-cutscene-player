#!/usr/bin/env node
/**
 * P-w33-combat-closure.mjs — WP33 武器攻守后端/播放/Node/CLI/API 与卡片 UI 信息流闭环（纯 Node 离线）
 *
 * A 本地非 API（故事→分镜→宏）：攻守配对 rels=1、W10 自然时长不被覆盖切片压短、显式持续时长保留、
 *   target/path 字段继承、负起点双方同步平移不改 duration
 * B 二次修正求解器：限速/预算上限、窗后不回弹、evade 模式不移动防守方且识别 evaded-by-displacement
 * C 真实 CutPlayer 宿主（CLI 同源 createHeadlessCutPlayer + applyMacroTextPreservingScheduling）：
 *   配对边落地、移动防守 path 保留、二次修正只作用进攻方、超距诚实告警不瞬移、CLI preflight/preview 同源接口可用
 * D IR 提示词自然语言攻守契约 + 阶段① path 终点漂移校验（validateHandoffFactConsistency）
 * E 三个 API 薄包装（1→2 / 1→3 / 2→3）：fallbackPolicy 透传请求体、后端禁降级如实 degraded:false、
 *   网络失败禁降级不伪造本地产物、未指定策略保留本地降级、取消不降级
 * F 卡片 UI 纯函数：徽标无 select、两级卡片级联无 select、推荐范围同角色非空且推荐制可越界
 */
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

const localConv = await imp('js/converters/local/story_to_macro.js');
const ta = await imp('js/translation-agent.js');
const { getDuration } = await imp('js/actions/action-registry.js');
const { getActionMeta } = await imp('js/node-registry.js');
const { computeSecondaryMotionSample } = await imp('js/combat-interaction.mjs');
const { buildIrSystemPrompt, validateHandoffFactConsistency } = await imp('js/converters/macro-ir-pipeline.js');
const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { preflightCombatForHost, previewCombatForHost } = await imp('lib/cli-combat.mjs');
const { story_to_storyboard: apiS2Sb } = await imp('js/converters/api/story_to_storyboard.js');
const { story_to_macro: apiS2M } = await imp('js/converters/api/story_to_macro.js');
const { storyboard_to_macro: apiSb2M } = await imp('js/converters/api/storyboard_to_macro.js');
const {
  renderPresetCardControlsHtml, buildPairCascadeModel, renderPairCascadeHtml,
  resolveRecommendedCardsForSelection, orderCascadePartners, buildCascadeOutlineGeometry,
} = await imp('js/w10-combat-ui.mjs');

let pass = 0, fail = 0;
const fails = [];
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 260) : ''}`); }
}

console.log('[A] 本地非 API 故事→宏：配对、自然时长、target/path 继承与显式时长区分');
const stories = [
  { key: 'S1', text: '甲拔剑直刺乙，乙举剑格挡。' },
  { key: 'S2', text: '甲挺剑刺向乙，乙向后撤步躲开。' },
  { key: 'S3', text: '甲抡起重剑劈下，乙横剑架住。' },
  { key: 'S4', text: '甲冲上前挥剑砍向乙，乙滚地脱出。' },
  { key: 'S5', text: '甲持剑刺向乙，乙侧身闪过。' },
];
const localResults = {};
for (const s of stories) localResults[s.key] = localConv.story_to_macro(s.text);
check(Object.values(localResults).every((r) => (r.combatRelations || []).length === 1),
  '5 个本地攻防故事均生成 1 条攻守配对（combatRelations=1）',
  Object.entries(localResults).map(([k, r]) => `${k}:${(r.combatRelations || []).length}`).join(','));

const mS4 = localResults.S4.output || '';
check(/overhead_swing dur=2\.2/.test(mS4) && /roll_out dur=1\.6/.test(mS4),
  '故事4 覆盖切片下 overhead_swing=2.2s / roll_out=1.6s 保持自然时长不被切片压短', mS4.replace(/\n/g, ' | '));
check(/overhead_swing[^\n]*target=B/.test(mS4) && /roll_out[^\n]*target=A[^\n]*path=/.test(mS4),
  '故事4 攻方 target=B、守方 target=A 且移动防守携带非空 path', mS4.replace(/\n/g, ' | '));
const gapS4 = localResults.S4.combatDiagnostics?.deriveDebug?.[0]?.gap;
check(gapS4 == null || gapS4 <= 0.12 + 1e-6, '故事4 接触对齐 gap≤0.12s 容差', String(gapS4));

const mS1 = localResults.S1.output || '';
const aLinesS1 = mS1.split(/\[人物A\]/)[1]?.split(/\[人物B\]/)[0] || '';
const bLinesS1 = mS1.split(/\[人物B\]/)[1]?.split(/\[镜头\]/)[0] || '';
check(/thrust_step dur=1\.4/.test(aLinesS1) && !/sword_parry/.test(aLinesS1)
  && (bLinesS1.match(/sword_parry/g) || []).length === 1,
  '拔剑直刺复合句不被“拔剑”抢跑成 draw_sword；乙格挡只归 B 轨且不重复生成', (aLinesS1 + ' | ' + bLinesS1).replace(/\n+/g, ' ; '));

const mS3 = localResults.S3.output || '';
check(/overhead_swing dur=2\.2/.test(mS3) && /sword_parry dur=2\.5/.test(mS3),
  '故事3 固定防守剑格挡保持自然时长 2.5s（动作表 meta.duration 不作自然时长源）', mS3.replace(/\n/g, ' | '));

const cueFixture = [{ actionId: 'overhead_swing', actor: 'A', target: 'B' }];
const realExplicit = ta.planStructuredActionCues(cueFixture, { startT: 0.2, shotDur: 3.2, desc: '抡劈（持续3秒）', actionDuration: 3, coverageSliceDuration: null });
const realSlice = ta.planStructuredActionCues(cueFixture, { startT: 0.2, shotDur: 1.25, desc: '抡劈（持续1.25秒，覆盖1/2）', actionDuration: 1.25, coverageSliceDuration: 1.25 });
const cueLineDur = (res) => { const m = String(res?.a?.[0] || '').match(/dur=([\d.]+)/); return m ? Number(m[1]) : null; };
check(cueLineDur(realExplicit) === 3, '显式用户时长 3s 保留为 3.0（不被自然时长 2.2 覆盖）', JSON.stringify(realExplicit));
check(cueLineDur(realSlice) === 2.2, '覆盖切片派生时长 1.25s 不压短武器动作自然时长 2.2s', JSON.stringify(realSlice));

console.log('[B] 二次修正求解器：限速、预算上限、不回弹、evade 只修攻方');
const basePos = () => ({ attack: [0, 15, 0], defense: [0, 15, 6] });
const sampleBasePos = (role) => basePos()[role];
const sBefore = computeSecondaryMotionSample({ edge: { distance: 1.6, maxCorrection: 4 }, attack: { time: 0, position: [0, 15, 0] }, defense: { position: [0, 15, 6] }, time: 0, sampleBasePos });
const sEarly = computeSecondaryMotionSample({ edge: { distance: 1.6, maxCorrection: 4 }, attack: { time: 0, position: [0, 15, 0] }, defense: { position: [0, 15, 6] }, time: 0.4, sampleBasePos });
const sLate1 = computeSecondaryMotionSample({ edge: { distance: 1.6, maxCorrection: 4 }, attack: { time: 0, position: [0, 15, 0] }, defense: { position: [0, 15, 6] }, time: 4, sampleBasePos });
const sLate2 = computeSecondaryMotionSample({ edge: { distance: 1.6, maxCorrection: 4 }, attack: { time: 0, position: [0, 15, 0] }, defense: { position: [0, 15, 6] }, time: 8, sampleBasePos });
check(sBefore.active === false, 't≤t0 二次修正尚未启动', JSON.stringify(sBefore));
check(sEarly.active === true && sEarly.appliedCorrection <= 2.5 * 0.4 + 1e-6 && sEarly.appliedCorrection > 0,
  '二次修正受 speedCap×(t-t0) 预算限速（2.5m/s → 0.4s 最多 1.0m）', JSON.stringify(sEarly));
check(sLate1.appliedCorrection <= 4 + 1e-6 && Math.abs(sLate2.appliedCorrection - sLate1.appliedCorrection) < 1e-6,
  '二次修正不超过 maxCorrection 且收敛后窗后保持不回弹', `${sLate1.appliedCorrection} vs ${sLate2.appliedCorrection}`);

const evadePos = (role, t) => (role === 'attack' ? [0, 15, 0] : (t <= 0.001 ? [0, 15, 6] : [2.2, 15, 6])); // t0 后守方向 x 侧让 2.2m
const sEvade = computeSecondaryMotionSample({
  mode: 'evade_weapon', edge: { distance: 1.6, maxCorrection: 3 },
  attack: { time: 0, position: [0, 15, 0] }, defense: { position: [0, 15, 6] },
  time: 0.5, sampleBasePos: evadePos,
});
check(sEvade.mode === 'evade_weapon' && sEvade.outcome === 'evaded-by-displacement' && sEvade.appliedCorrection <= 1.25 + 1e-6,
  'evade 模式识别侧向脱离（evaded-by-displacement）且攻方补偿受预算限制', JSON.stringify(sEvade));

console.log('[C] 真实宿主 CutPlayer 导入 + CLI 同源 preflight/preview 接口');
const { player } = createHeadlessCutPlayer();
const impRes = player.applyMacroTextPreservingScheduling(localResults.S4.output, { combatRelations: localResults.S4.combatRelations });
const pf = preflightCombatForHost(player);
const pv = previewCombatForHost(player, { sampleHz: 10 });
check(impRes?.ok === true, 'applyMacroTextPreservingScheduling 成功导入本地故事4宏', JSON.stringify(impRes?.errors || []));
check(!!pf.edgeId && pf.mode === 'evade_weapon' && pf.secondary?.speedCap === 2.5,
  'preflightCombatForHost 识别 evade_weapon 配对并给出同源 speedCap=2.5', JSON.stringify({ edgeId: pf.edgeId, mode: pf.mode }));
check(Array.isArray(pf.warnings) && pf.warnings.some((w) => w.code === 'w10-out-of-range') && pf.ok === false,
  '出生点超距时 preflight 诚实报 w10-out-of-range（ok:false）而非伪造对齐', JSON.stringify(pf.warnings));
check(pv.ok === true && Array.isArray(pv.samples) && pv.samples.length >= 5,
  'previewCombatForHost 输出非空采样序列', String(pv.samples?.length));
const onlyAttackerOffset = pv.samples.every((s) => {
  const keys = Object.keys(s.offsets || {});
  return keys.every((k) => k === pf.pair?.attackerTrackId || k === 'A');
});
check(onlyAttackerOffset, '预览二次修正偏移只加在攻方轨道，守方位移走自身 path 不叠加双倍 evade 偏移',
  JSON.stringify(pv.samples[Math.floor(pv.samples.length / 2)]?.offsets || {}));

console.log('[D] API 提示词自然语言契约与阶段① path 漂移门禁');
const prompt = buildIrSystemPrompt();
check(prompt.includes('武器战斗与位移的自然语言契约') && prompt.includes('从哪里位移到哪里')
  && prompt.includes('retreat_dodge') && prompt.includes('sword_parry'),
  'IR 系统提示含自然语言攻守契约：识别配对/是否位移/从哪里到哪里/固定+二次修正',
  prompt.slice(0, 80));
check(prompt.includes('严禁自行给进攻画 path') && prompt.includes('时长继承'),
  '提示词明确禁止进攻自画 path 与禁止压短时长对齐接触');

const facts = {
  schema: 'voxel.storyboard-handoff/v1',
  characters: [{ id: 'A' }, { id: 'B' }],
  actions: [{ charId: 'B', charIndex: 1, type: 'retreat_dodge', at: 0.4, path: [[4, 15, 0], [5.4, 15, 0]] }],
};
const irOk = { characters: [{ actions: [] }, { actions: [{ type: 'retreat_dodge', time: 0.4, path: [[4, 15, 0], [5.4, 15, 0]] }] }] };
const irDrift = { characters: [{ actions: [] }, { actions: [{ type: 'retreat_dodge', time: 0.4, path: [[4, 15, 0], [0, 15, 0]] }] }] };
const irNoPath = { characters: [{ actions: [] }, { actions: [{ type: 'retreat_dodge', time: 0.4 }] }] };
check(!validateHandoffFactConsistency(irOk, facts).some((v) => v.code === 'handoff-action-path'),
  '阶段②保留阶段① path 时无 handoff-action-path 违规');
check(validateHandoffFactConsistency(irDrift, facts).some((v) => v.code === 'handoff-action-path')
  && validateHandoffFactConsistency(irNoPath, facts).some((v) => v.code === 'handoff-action-path'),
  '阶段②抹掉或改偏阶段① path 终点被 handoff-action-path 拦截');

console.log('[E] 三个 API 薄包装 fallbackPolicy / degraded 诚实透传 / 取消');
const origFetch = globalThis.fetch;
try {
  for (const [name, fn, input] of [['1→2', apiS2Sb, '甲刺向乙'], ['1→3', apiS2M, '甲刺向乙'], ['2→3', apiSb2M, '镜头1：甲刺向乙']]) {
    let seenBody = null;
    globalThis.fetch = async (_u, opts) => {
      seenBody = JSON.parse(opts.body || '{}');
      return { ok: true, json: async () => ({ ok: false, mode: 'error', degraded: false, degradedReason: '禁降级测试', errors: ['后端禁降级'] }) };
    };
    const r1 = await fn(input, { fallbackPolicy: 'no-fallback' });
    check(seenBody?.fallbackPolicy === 'no-fallback' && r1.ok === false && r1.degraded === false && !r1.output,
      `${name} API 包装请求体透传 fallbackPolicy 且后端 ok:false/degraded:false 如实返回（不谎报 degraded:true）`,
      JSON.stringify({ body: seenBody, degraded: r1.degraded }));

    globalThis.fetch = async () => { throw new Error('network down'); };
    const r2 = await fn(input, { fallbackPolicy: 'no-fallback' });
    check(r2.ok === false && r2.degraded === false && !r2.output,
      `${name} 网络不可达 + no-fallback 不触发 _localFallback 伪造产物`);

    const r3 = await fn(input, {});
    check(r3.degraded === true, `${name} 未指定 fallbackPolicy 时网络失败保留原本地降级合同`, JSON.stringify({ ok: r3.ok, degraded: r3.degraded }));

    const ac = new AbortController(); ac.abort();
    globalThis.fetch = async (_u, opts) => { if (opts.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); return { ok: true, json: async () => ({ ok: true, output: 'X' }) }; };
    const r4 = await fn(input, { signal: ac.signal });
    check(r4.cancelled === true && r4.degraded === false && !r4.output, `${name} 外部取消返回 cancelled:true/degraded:false 不降级`);
  }
} finally {
  globalThis.fetch = origFetch;
}

console.log('[F] 卡片 UI：无下拉框徽标、搭档滑出卡片条（无大弹框）、同角色推荐范围');
const badgeHtml = renderPresetCardControlsHtml({ ok: true, actionType: 'thrust_step', role: 'attack' });
const model = buildPairCascadeModel('thrust_step');
const cascadeHtml = renderPairCascadeHtml(model);
check(!badgeHtml.includes('<select') && badgeHtml.includes('data-w10-card-preset'), '侧边栏预设卡控件为徽标、无 <select>', badgeHtml);
check(model.ok && Array.isArray(model.partners) && model.partners.length > 0 && !cascadeHtml.includes('<select')
  && cascadeHtml.includes('data-cascade-level="2"') && cascadeHtml.includes('w10-cascade-card')
  && !cascadeHtml.includes('data-cascade-level="1"') && !cascadeHtml.includes('w10-pair-cascade-head')
  && cascadeHtml.includes('w10-cascade-viewport') && cascadeHtml.includes('data-w10-wheel="1"'),
  '搭档滑出条只渲染可选搭档卡（同侧栏 .lib-item 卡片 DOM，无 select／无大标题弹框／无主卡重复）', String(model.partners?.length));
const w10UiSrc = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
const cascadeRule = (w10UiSrc.match(/\.w10-pair-cascade\{[^}]*\}/) || [''])[0];
const cascadeCardRule = (w10UiSrc.match(/\.lib-item\.w10-cascade-card\{[^}]*\}/) || [''])[0];
check(cascadeRule.includes('position:fixed') && !cascadeRule.includes('right:0') && !cascadeRule.includes('left:0')
  && cascadeRule.includes('overflow:hidden') && cascadeRule.includes('height:238px') && cascadeRule.includes('width:103px')
  && w10UiSrc.includes('if (rect && rect.width > 0) left = rect.left - drawerW;')
  && w10UiSrc.includes('else if (libRect && libRect.width > 0) left = libRect.left - drawerW;')
  && w10UiSrc.includes('const anchorCenter = rect ? rect.top + rect.height / 2 : 72 + drawerH / 2;')
  && w10UiSrc.includes('Math.min(anchorCenter - drawerH / 2') && w10UiSrc.includes('cascadeEl.style.left ='),
  '搭档滚轮环为触发卡片左侧飞层：右缘紧贴所点卡片左缘（无卡片几何才退到动作库左缘），纵向中线对齐所点卡片中心、夹在视口内，三卡窗口、无原生滚动条', cascadeRule.slice(0, 140));
check(cascadeCardRule.includes('height:69.2px')
  && w10UiSrc.includes("window.addEventListener('wheel', cascadeWheelHandler, { passive: false, capture: true })")
  && w10UiSrc.includes('function handleCascadeWheel') && w10UiSrc.includes('inLibrary')
  && w10UiSrc.includes('function stepCascade') && w10UiSrc.includes('function paintCascadeActive')
  && w10UiSrc.includes('translateY(${ty}px)') && w10UiSrc.includes('maxShift')
  && w10UiSrc.includes('const delta = (ar.top + ar.height / 2) - (vpRect.top + vpRect.height / 2);'),
  '窗口级滚轮捕获（条上或动作库上均可拨动）→步进→整条 translateY 滑动→正中行（与一级卡片框框对齐）自动成为已选搭档的链路闭环');
check(w10UiSrc.includes('export function orderCascadePartners')
  && w10UiSrc.includes('const centerSlot = Math.floor((n - 1) / 2);')
  && !w10UiSrc.includes('cloneNode(true)') && !w10UiSrc.includes('cascadeCopies')
  && w10UiSrc.includes('const next = Math.max(0, Math.min(n - 1, cascadeActiveIndex + dir));'),
  '搭档滚轮环为有限列表：单份卡片不克隆副本、不循环，滚到首/尾即止（stepCascade 夹在 0..n-1）');
const orderedTypes = (m, chosen) => orderCascadePartners(m.partners, chosen).map((p) => String(p.type));
const baseTypes = model.partners.map((p) => String(p.type));
const ordDefault = orderedTypes(model, model.chosenPartner);
const slot = Math.floor((baseTypes.length - 1) / 2);
const expectRot = baseTypes.map((_, i) => (i < slot
  ? baseTypes[(baseTypes.indexOf(String(model.chosenPartner)) + (baseTypes.length - 1 - slot) + (slot - i)) % baseTypes.length]
  : baseTypes[(baseTypes.indexOf(String(model.chosenPartner)) + (i - slot)) % baseTypes.length]));
const htmlTypes = [...cascadeHtml.matchAll(/data-partner-type="([^"]+)"/g)].map((m) => m[1]);
check(cascadeHtml.match(/data-partner-type="/g)?.length === baseTypes.length
  && ordDefault[slot] === String(model.chosenPartner)
  && JSON.stringify(ordDefault) === JSON.stringify(expectRot)
  && JSON.stringify(htmlTypes) === JSON.stringify(ordDefault),
  '有限滚轮环展示顺序：最推荐/已选搭档排在正中槽位（上下各有有限候选、滚到两端即止），HTML 只渲染单份且按该顺序',
  JSON.stringify({ slot, ordDefault, htmlTypes }));
// 并集外轮廓（旋转的 T 形）：条 511.9–614.9 × 265.6–503.6、卡片 614.9–700.76 × 350–419.2
const outGeo = buildCascadeOutlineGeometry(
  { left: 511.9, top: 265.6, right: 614.9, bottom: 503.6 },
  { left: 614.9, top: 350, right: 700.76, bottom: 419.2 },
);
const outlineRule = (w10UiSrc.match(/\.w10-pair-cascade-outline\{[^}]*\}/) || [''])[0];
const attachedRule = (w10UiSrc.match(/\.w10-pair-cascade\.w10-cascade-attached\{[^}]*\}/) || [''])[0];
const anchorRule = (w10UiSrc.match(/\.lib-item\.w10-cascade-anchor\{[^}]*\}/) || [''])[0];
check(!!outGeo && outGeo.d.startsWith('M ') && outGeo.d.endsWith(' Z')
  && (outGeo.d.match(/ Q /g) || []).length === 8 && (outGeo.d.match(/ L /g) || []).length === 8
  && Math.abs(outGeo.left - 509.9) < 0.01 && Math.abs(outGeo.top - 263.6) < 0.01
  && Math.abs(outGeo.width - 192.86) < 0.01 && Math.abs(outGeo.height - 242) < 0.01
  && outGeo.d.includes('190.86') && outGeo.d.includes('Q 2 2 10 2') && buildCascadeOutlineGeometry({ left: 0, top: 0, right: 100, bottom: 100 }, { left: 500, top: 10, right: 600, bottom: 20 }) === null,
  '滚轮条+所点卡片并集外轮廓几何：8 顶点闭合路径（旋转 T 形，条与卡片交界凹角内圆角、外包盒含描边余量；卡片不贴条时拒绝出图）', outGeo?.d);
check(outlineRule.includes('position:fixed') && outlineRule.includes('pointer-events:none')
  && outlineRule.includes('z-index:331')
  && attachedRule.includes('border-color:transparent') && anchorRule.includes('outline:none!important')
  && anchorRule.includes('border-color:transparent!important')
  && w10UiSrc.includes('stroke="rgba(203,213,225,.5)"') && w10UiSrc.includes('function syncCascadeOutline')
  && w10UiSrc.includes('w10-cascade-anchor') && w10UiSrc.includes('w10-cascade-attached')
  && w10UiSrc.includes("window.addEventListener('scroll', cascadeOutlineHandler, true)"),
  '并集外轮廓 UI 接线：条边框与所点卡片琥珀拾取框在打开期间隐去，叠加层用比侧栏边框更淡的中性浅灰描边把“竖条+一级卡片”包成一个闭合整体，随滚动/缩放同步', outlineRule.slice(0, 160));

const hostWithPair = {
  tracks: [{ id: 'ta', nodes: [{ id: 'n1', type: 'thrust_step', time: 0.4 }] }, { id: 'tb', nodes: [{ id: 'n2', type: 'sword_parry', time: 0.4 }] }],
  _w10Combat: { edges: [{ id: 'e1', attackNodeId: 'n1', defenseNodeId: 'n2' }] },
};
const rec1 = resolveRecommendedCardsForSelection(hostWithPair, { id: 'n2', type: 'sword_parry' }, ['thrust_step', 'sword_parry', 'overhead_block', 'retreat_dodge', 'roll_out']);
check(rec1.ok && rec1.role === 'defense' && rec1.partnerType === 'thrust_step'
  && rec1.recommendedTypes.includes('sword_parry') && rec1.recommendedTypes.includes('retreat_dodge')
  && !rec1.recommendedTypes.includes('thrust_step'),
  '推荐范围按配对对手卡（thrust_step）过滤同角色防守卡且排除异角色', JSON.stringify(rec1));

const metaWeapon = getActionMeta('thrust_step')?.weapon;
check(metaWeapon === 'held' && getDuration('overhead_swing') === 2.2 && getDuration('sword_parry') === 2.5,
  '动作注册表真源未漂移：thrust_step 为 held、自然时长 2.2/2.5', `${metaWeapon}`);

console.log(`\nP-w33-combat-closure: ${pass}/${fail}`);
if (fail > 0) process.exit(1);
