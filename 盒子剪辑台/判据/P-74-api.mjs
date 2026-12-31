#!/usr/bin/env node
/**
 * P-74-api.mjs — API 路径迭代判据（第74轮：nid 兜底 / 渲染补槽 / 确定性后处理 / 深参门禁）
 * ============================================================
 * T1 nid 兜底：白名单外 action.nodeId 必须被剥除（prompt 服从性不是保证，解析侧才是）；
 *    白名单内 nid 原样保留。病灶（第73轮 E5）：LLM 自造 nid=n-9，与分镜 n001 命名空间分裂，
 *    预演接 coverage 后产物出现 copyOf=n-1 与 copyOf=n001 混用。
 * T2 渲染补槽：满深参 IR → 行式尾括注（subject/over/anchor/lens/az/elev/End 三元组/covers）；
 *    无深参 IR → 零追加字符（第71轮行式产物逐字节不变，负向控制）。
 * T3 确定性后处理：管线序列化后必须跑 local 四步（annotate/group/coverage/orphan）——
 *    产物动作行带 nid= 标注即为 annotate 生效的直接证据。
 * T4 深参门禁：特写缺 anchor / 过肩缺 over / 缺 support 必须在 notes 报项（不红死不造值）。
 *
 * 全程 mock llmInvoke，不依赖 5010，不调真 LLM。
 * sideEffect: none（只读，不写文件、不开浏览器、不碰 5010）
 * requires: none（纯 Node 离线）
 */
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';
import { irToStoryboardText } from '../js/converters/storyboard-ir.js?v=202612292140';
import { parseShotLine } from '../js/translation-agent.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

const SB = [
  '镜头1 (0-5.3s)：远景·平视 | 距离5 | A注视B，B待机 → 固定机位 〔nid=n001〕',
  '镜头2 (0-1.2s)：特写·平视 | 距离5 | A注视B → 固定机位 〔nid=n002〕',
].join('\n');

function mockIr({ foreignNid = false, closeupNoAnchor = true } = {}) {
  return JSON.stringify({
    scene: { type: 'plains' },
    camera: [
      { time: 0, type: 'cut', shotType: 'wide', subject: 'A', duration: 5.3, support: 'locked_off' },
      { time: 0, type: 'cut', shotType: 'closeup', subject: 'A', duration: 1.2, ...(closeupNoAnchor ? {} : { anchor: 'head' }) },
    ],
    characters: [
      { skin: 'hero', position: [-4, 15, 0], actions: [
        { time: 0, type: 'look_at', duration: 2, target: 'B', ...(foreignNid ? { nid: 'n-9' } : { nid: 'n001' }) },
      ] },
      { skin: 'guard', position: [4, 15, 0], actions: [{ time: 0, type: 'idle', duration: 3 }] },
    ],
    subtitles: [],
  });
}

// ══ T1：nid 白名单兜底 ══
{
  const wl = new Set(['n001', 'n002']);
  const rForeign = await runMacroIrPipeline({ storyboard: SB, llmInvoke: async () => mockIr({ foreignNid: true }), maxRepairRounds: 0, nidWhitelist: wl });
  assert('T1-1 管线成功（自造 nid 输入）', rForeign.ok === true, JSON.stringify(rForeign.conformanceErrors || []).slice(0, 150));
  const outForeign = rForeign.macroText || '';
  assert('T1-2 白名单外 nid=n-9 必须被剥除（负向控制）', !outForeign.includes('n-9'), outForeign.includes('n-9') ? '产物含 n-9' : '已剥除');
  assert('T1-3 剥除必须留 note 痕', (rForeign.normalizeNotes || []).some(n => n.includes('白名单')), 'notes=' + JSON.stringify((rForeign.normalizeNotes || []).filter(n => n.includes('白名单'))).slice(0, 150));
  const rKeep = await runMacroIrPipeline({ storyboard: SB, llmInvoke: async () => mockIr({}), maxRepairRounds: 0, nidWhitelist: wl });
  assert('T1-4 白名单内 nid=n001 原样保留', (rKeep.macroText || '').includes('n001'), '');
}

// ══ T3：确定性后处理四步接入（nid 标注为直接证据）══
{
  // 不带 nid 的动作 → annotate 必须补 n001 型编号（identity 链闭合）
  const irObj = JSON.parse(mockIr());
  delete irObj.characters[0].actions[0].nid;
  const irNoNid = JSON.stringify(irObj);
  const r = await runMacroIrPipeline({ storyboard: SB, llmInvoke: async () => irNoNid, maxRepairRounds: 0, nidWhitelist: new Set(['n001', 'n002']) });
  assert('T3-1 管线成功', r.ok === true, JSON.stringify(r.conformanceErrors || r.lintErrors || []).slice(0, 150));
  const out = r.macroText || '';
  assert('T3-2 产物动作行带 nid= 标注（annotate 生效）', /nid=n\d+/.test(out), '产物 nid 出现=' + ((out.match(/nid=n[\w+]*/g) || []).join(',').slice(0, 60)));
  assert('T3-3 trace 含 deterministic_postprocess 节点', (r.trace || []).some(t => (t.name || '').includes('deterministic_postprocess')), '');
}

// ══ T4：深参门禁报项 ══
{
  const r = await runMacroIrPipeline({ storyboard: SB, llmInvoke: async () => mockIr({ closeupNoAnchor: true }), maxRepairRounds: 0, nidWhitelist: new Set(['n001', 'n002']) });
  const notes = r.normalizeNotes || [];
  assert('T4-1 特写缺 anchor 必须报项', notes.some(n => n.includes('anchor')), JSON.stringify(notes.filter(n => n.includes('anchor'))).slice(0, 150));
  assert('T4-2 缺 support 必须报项（过肩 wide 行无 support）', notes.some(n => n.includes('support')), JSON.stringify(notes.filter(n => n.includes('support'))).slice(0, 150));
  // 负向：深参齐全时不报
  const rFull = await runMacroIrPipeline({ storyboard: SB, llmInvoke: async () => mockIr({ closeupNoAnchor: false }), maxRepairRounds: 0, nidWhitelist: new Set(['n001', 'n002']) });
  assert('T4-3 深参齐全时不报 anchor（负向控制）', !(rFull.normalizeNotes || []).some(n => n.includes('anchor')), '');
}

// ══ T2：渲染补槽 + 读回 ══
{
  const irNoDeep = { scene: { type: 'village' }, characters: [{ skin: 'hero', pos: [-4, 15, 0] }], beats: [{ at: 0, emotion: '静' }],
    shots: [{ at: 0, cameraType: 'cut', shotType: 'wide', view: 'high', distance: 5, dur: 4 }],
    actions: [{ charIndex: 0, at: 0.5, actionType: 'idle', dur: 2 }], subtitles: [] };
  const rNo = irToStoryboardText(irNoDeep);
  const lineNo = rNo.output.split('\n').find(l => /^镜头1/.test(l)) || '';
  assert('T2-1 无深参 IR 渲染零追加（逐字节负向控制）', !lineNo.includes('（subject') && !lineNo.includes('） ') && lineNo.endsWith('〔nid=n001〕'), JSON.stringify(lineNo).slice(0, 120));

  const irDeep = JSON.parse(JSON.stringify(irNoDeep));
  irDeep.shots[0].subject = 'A';
  irDeep.shots[0].extras = { over: 'B', anchor: 'head' };
  irDeep.shots[0].lens = 'portrait_compression';
  irDeep.shots[0].azimuth = 0.4;
  irDeep.shots[0].covers = ['n001'];
  const rDeep = irToStoryboardText(irDeep);
  const lineDeep = rDeep.output.split('\n').find(l => /^镜头1/.test(l)) || '';
  assert('T2-2 满深参 IR 行尾括注出现', lineDeep.includes('（subject=A over=B anchor=head lens=portrait_compression az=0.4 covers=n001）'), JSON.stringify(lineDeep).slice(0, 160));

  const p = parseShotLine(lineDeep);
  const dk = (p && p.deepKeys) || {};
  assert('T2-3 parseShotLine.deepKeys 读回全部键',
    dk.subject === 'A' && dk.over === 'B' && dk.anchor === 'head' && dk.lens === 'portrait_compression' && dk.az === '0.4' && dk.covers === 'n001',
    JSON.stringify(dk));

  // 基线产物（无深参）deepKeys 必须为空对象——旧文本零误读
  const pNo = parseShotLine(lineNo);
  assert('T2-4 旧行式 deepKeys 为空（负向控制）', pNo && Object.keys(pNo.deepKeys || {}).length === 0, JSON.stringify(pNo && pNo.deepKeys));
}

let pass = 0, fail = 0;
for (const r of results) { console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); r.ok ? pass++ : fail++; }
console.log(`\nP-74-api: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
