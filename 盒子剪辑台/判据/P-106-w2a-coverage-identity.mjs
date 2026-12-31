#!/usr/bin/env node
/**
 * P-106-w2a-coverage-identity
 * 第106轮 W2a：锁定“顺序时间切片 / 同刻多机位副本 / covers 身份引用”的现状边界。
 *
 * 本判据是 W2b 身份模型改造前的特征矩阵：只描述当前确定性链路的真实行为，
 * 不把 covers 机械等同于 copyOf，也不修改第96轮覆盖阈值。
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = '?v=202612171505';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const coverage = await imp('js/action-coverage.js');
const ta = await imp('js/translation-agent.js');
const local23 = await imp('js/converters/local/storyboard_to_macro.js');
const macroSystem = await imp('js/macro-system.js');
const sbir = await imp('js/converters/storyboard-ir.js');
const grain = await imp('js/converters/story-to-macro-pipeline.js');
const anchorBriefMod = await imp('lib/anchor-brief.mjs');

let passN = 0;
let failN = 0;
const ok = (cond, message, detail = '') => {
  if (cond) {
    passN++;
    console.log(`  ✓ ${message}`);
  } else {
    failN++;
    console.log(`  ✗ ${message}${detail ? `  → ${detail}` : ''}`);
  }
};

const parseMacro = (text) => macroSystem.parseMacroLanguage(text);
const actionRows = (macro) => {
  const out = [];
  for (const ch of macro.characters || []) {
    for (const a of ch.actions || []) {
      out.push({ char: ch.id, type: a.type, time: a.time, duration: a.duration, nid: a.nodeId ?? a.nid ?? null });
    }
  }
  return out;
};
const cameraRows = (macro) => (macro.cameras || macro.camera || []).map((c) => ({
  type: c.type,
  time: c.time,
  duration: c.duration,
  subject: c.subject ?? null,
  copyOf: c.copyOf ?? null,
  lane: c.lane ?? null,
  raw: c,
}));

const sliceLine = (i, k, extra = '') => {
  const start = (i - 1) * 1.7;
  const end = i * 1.7;
  const shot = ['远景', '中景', '中近景', '特写'][i - 1] || '中景';
  return `镜头${i} (${start.toFixed(1)}-${end.toFixed(1)}s)：${shot}·平视 | 距离${12 - i} | 英雄挥手（A挥手）（持续1.2秒，覆盖${i}/${k}） → 固定机位${extra}`;
};

// ── A. 第96轮规划器边界由产品函数派生，不抄死阈值 ──
{
  const waveMin = coverage.sliceMin('wave');
  const maxK = coverage.COVERAGE_POLICY.maxSlices;
  ok(coverage.isSliceable('wave') === true && typeof waveMin === 'number',
    'A1 wave 仍是可切片动作且 sliceMin 为数值', String(waveMin));
  ok(coverage.planActionCoverage('wave', waveMin * 1.1).k === 1,
    'A2 刚过自然成本但未达到多片门槛时仍为 k=1');
  ok(coverage.planActionCoverage('wave', waveMin * (maxK + 1)).k === maxK,
    `A3 长 wave 被 maxSlices=${maxK} 封顶`);
  ok(coverage.isSliceable('talk') === false && coverage.planActionCoverage('talk', 99).k === 1,
    'A4 talk 不进入动作时间切片器');
  ok(coverage.isSliceable('walk') === false && coverage.planActionCoverage('walk', 99).k === 1,
    'A5 walk 不进入原地动作时间切片器（移动跟随另有通道）');
}

// ── B. 自由文本：i/k 是顺序切片，covers 是尾键引用；二者可同时解析但不同义 ──
{
  const lines = [1, 2, 3].map((i) => sliceLine(i, 3, ' （covers=n001）'));
  const parsed = lines.map((l) => ta.parseShotLine(l));
  ok(parsed.every((p, i) => p.sliceIndex === i + 1 && p.sliceTotal === 3 && p.actionDuration === 1.2),
    'B1 三行均解析出 actionDuration=1.2 与连续 coverIndex/coverTotal',
    JSON.stringify(parsed.map((p) => [p.actionDuration, p.sliceIndex, p.sliceTotal])));
  ok(parsed.every((p) => p.deepKeys && p.deepKeys.covers === 'n001'),
    'B2 covers=n001 被解析到 deepKeys.covers，但不冒充 sliceIndex',
    JSON.stringify(parsed.map((p) => p.deepKeys?.covers)));

  const bad = ta.parseShotLine(sliceLine(1, 3).replace('覆盖1/3', '覆盖4/3'));
  ok(bad.sliceIndex === null && bad.sliceTotal === null,
    'B3 非法 4/3 覆盖标记按既有口径回落为 null');
}

// ── C. 本地 2→3：covers 尾键当前不参与宏派生；顺序切片有独立动作 nid ──
{
  const sb = ['场景：tavern', ...[1, 2, 3].map((i) => sliceLine(i, 3, ' （covers=src-wave-1）'))].join('\n');
  const sbWithoutCovers = ['场景：tavern', ...[1, 2, 3].map((i) => sliceLine(i, 3))].join('\n');
  const r1 = local23.storyboard_to_macro(sb);
  const r2 = local23.storyboard_to_macro(sb);
  const rBase = local23.storyboard_to_macro(sbWithoutCovers);
  ok(r1.ok === true, 'C1 带 covers 尾键的三片分镜本地转换成功', (r1.errors || []).join('\n'));

  const macro = parseMacro(r1.output);
  const aWaves = actionRows(macro).filter((a) => a.char === 'A' && a.type === 'wave');
  const cams = cameraRows(macro);
  ok(aWaves.length === 3, 'C2 A 的三个顺序时间片生成三条 wave 动作节点', String(aWaves.length));
  const nids = aWaves.map((a) => a.nid);
  ok(nids.every(Boolean) && new Set(nids).size === nids.length,
    'C3 后处理为每个时间片分配不同宏动作 nid（当前不是共享 sourceNid）', JSON.stringify(nids));
  ok(r1.output === rBase.output,
    'C4 仅增加 covers 尾键不改变本地宏输出：它没有被机械翻译成 copyOf/lane',
    '差异通常意味着 covers 被本地生成器额外消费');
  ok(!cams.some((c) => c.copyOf === 'src-wave-1'),
    'C5 没有相机直接 copyOf 分镜逻辑 id；既有 copy/lane 只能来自真实宏动作 nid 与汇流后处理',
    cams.filter((c) => c.copyOf).map((c) => `${c.time}:${c.copyOf}/L${c.lane}`).join(' | '));
  ok(r1.output === r2.output, 'C6 同一输入二次转换宏文本逐字节一致，nid 不随机漂移');
}

// ── D. 双人同刻汇流：copyOf/lane 是独立的多机位派生结构，来源是真实动作 nid ──
{
  const mixed = [
    '场景：tavern',
    sliceLine(1, 3),
    sliceLine(2, 3),
    '镜头3 (3.4-5.1s)：中近景·平视 | 距离5 | 英雄挥手（A挥手、B挥手）（持续1.2秒，覆盖3/3） → 拉镜头',
  ].join('\n');
  const r = local23.storyboard_to_macro(mixed);
  ok(r.ok === true, 'D1 双人末片样本转换成功', (r.errors || []).join('\n'));
  const macro = parseMacro(r.output);
  const actionIds = new Set(actionRows(macro).map((a) => a.nid).filter(Boolean));
  const copies = cameraRows(macro).filter((c) => c.copyOf);
  ok(copies.length >= 2, 'D2 汇流后处理生成至少两条同刻机位副本', String(copies.length));
  ok(copies.every((c) => actionIds.has(c.copyOf)),
    'D3 每条 copyOf 都指向本次宏中真实存在的动作 nid，而非分镜 covers 的逻辑 id 字面量',
    JSON.stringify(copies.map((c) => c.copyOf)));
  const lanes = new Set(copies.map((c) => c.lane).filter((v) => v != null));
  ok([1, 2, 3, 4].every((n) => lanes.has(n)),
    'D4 F1–F4 lane=1..4 由既有汇流配方派生', JSON.stringify([...lanes]));
}

// ── E. windowEnd 当前是内部组窗上下文，不是可导入的宏文本键 ──
{
  const text = [
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero', 'position=0,15,0', '0: wave dur=3 nid=n001', '',
    '[镜头]', '0: cut shot=close subject=A dur=3 copyOf=n001 lane=1 windowEnd=3',
  ].join('\n');
  const cam = cameraRows(parseMacro(text))[0]?.raw;
  ok(cam && cam.copyOf === 'n001' && cam.lane === 1,
    'E1 copyOf/lane 可由宏解析器读取');
  ok(cam && !Object.prototype.hasOwnProperty.call(cam, 'windowEnd'),
    'E2 windowEnd= 不是当前宏 AST 一等键；它只作为确定性组窗计算上下文存在',
    cam ? JSON.stringify(Object.keys(cam).filter((k) => /window|end/i.test(k))) : 'no camera');
  const nidSrc = read('js/converters/local/_nid-group.mjs');
  ok(/windowEnd:\s*nextMainCut/.test(nidSrc),
    'E3 浏览器侧汇流后处理从下一主切点计算 windowEnd 并传给组合配方');
  const brief = anchorBriefMod.buildAnchorBrief({ stage: 'macro', anchorSlide: true, macroKeys: true });
  ok(!brief.includes('copyOf/lane/windowEnd'),
    'E4 API 提示不再把内部 windowEnd 误称为可输出宏键');
  ok(brief.includes('windowEnd 是确定性后处理'),
    'E5 API 提示明确 windowEnd 的内部派生边界');
}

// ── F. IR covers 与动作 coverIndex 是两套字段；checkGrainAlignment 仅做集合包含 ──
{
  const baseIR = {
    scene: { type: 'plains' },
    characters: [{ id: 'A', skin: 'hero', position: [0, 15, 0], actions: [] }],
    shots: [],
  };
  const { ir } = sbir.normalizeStoryboardIR({
    ...baseIR,
    characters: [{
      id: 'A',
      skin: 'hero',
      position: [0, 15, 0],
      actions: [{ at: 0.2, actionType: 'wave', dur: 1.2, extras: { coverIndex: 2, coverTotal: 3 } }],
    }],
    shots: [
      { at: 0, dur: 1.7, cameraType: 'cut', shotType: 'WIDE', covers: ['n001', 'n001'] },
      { at: 1.7, dur: 1.7, cameraType: 'cut', shotType: 'MEDIUM', covers: ['n001'] },
    ],
  });
  ok(ir.shots.map((s) => s.covers).flat().join(',') === 'n001,n001',
    'F1 shots[].covers 保序去重后跨两镜引用同一 id', JSON.stringify(ir.shots.map((s) => s.covers)));
  ok(ir.characters[0].actions[0].extras.coverIndex === 2
    && ir.characters[0].actions[0].extras.coverTotal === 3,
    'F2 顺序片号保留在角色动作 extras，不与 shot.covers 合并成同一结构',
    JSON.stringify(ir.characters[0].actions[0].extras));

  const rendered = sbir.renderFreeformStoryboard(ir);
  const renderedLine = rendered.split(/\r?\n/).find((l) => l.startsWith('镜头1')) || '';
  const reparsed = ta.parseShotLine(renderedLine);
  ok(reparsed.deepKeys?.covers === 'n001',
    'F3 自由文本渲染 covers=n001 后可由 parseShotLine 读回');

  const temporal = grain.checkGrainAlignment(
    { shots: [{ covers: ['n001'] }, { covers: ['n001'] }] },
    { camera: [{ type: 'cut' }, { type: 'cut' }] },
  );
  ok(temporal.ok === true && temporal.referenced.length === 0,
    'F4 当前集合检查对“无 copyOf 的顺序切镜”空成立（它不验证时间窗，也不生成副本）');

  const copies = grain.checkGrainAlignment(
    { shots: [{ covers: ['n001'] }] },
    { camera: [{ type: 'cut', copyOf: 'n001', lane: 1 }, { type: 'cut', copyOf: 'n001', lane: 2 }] },
  );
  ok(copies.ok === true && copies.referenced.join(',') === 'n001',
    'F5 同刻多副本只按 copyOf 源 id 集合判子集，不比较 lane 数或时间窗');

  const dangling = grain.checkGrainAlignment(
    { shots: [{ covers: ['n001'] }] },
    { camera: [{ type: 'cut', copyOf: 'n999', lane: 1 }] },
  );
  ok(dangling.ok === false && dangling.missing.join(',') === 'n999',
    'F6 悬空 copyOf 仍被明确判为越界引用');
}

console.log(`\n${failN === 0 ? 'PASS' : 'FAIL'} P-106-w2a-coverage-identity: ${passN}/${passN + failN}`);
process.exit(failN ? 1 : 0);
