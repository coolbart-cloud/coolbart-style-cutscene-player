#!/usr/bin/env node
/**
 * P-106-w2b-coverage-identity-map
 * 第106轮 W2b：顺序时间片 → 最终动作 nid 的确定性身份映射，以及同刻 copy/lane 分类。
 *
 * 边界：本判据只锁定只读对账与提示契约；不把 covers 机械翻译成 copyOf，
 * 不改变宏文本，也不把时间窗身份对账升级为新的转换硬门禁。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = '?v=202612171637';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

const identity = await imp('js/converters/local/_coverage-identity.mjs');
const local23 = await imp('js/converters/local/storyboard_to_macro.js');
const grainPipeline = await imp('js/converters/story-to-macro-pipeline.js');
const macroPipeline = await imp('js/converters/macro-ir-pipeline.js');

let pass = 0;
let fail = 0;
const ok = (cond, message, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${message}`); }
  else { fail++; console.log(`  ✗ ${message}${detail ? ` → ${detail}` : ''}`); }
};

const sliceLine = (i, k, covers = '') => {
  const start = (i - 1) * 1.7;
  const end = i * 1.7;
  const shot = ['远景', '中景', '中近景'][i - 1] || '中景';
  const tail = covers ? ` （covers=${covers}）` : '';
  return `镜头${i} (${start.toFixed(1)}-${end.toFixed(1)}s)：${shot}·平视 | 距离${12 - i} | 英雄挥手（A挥手）（持续1.2秒，覆盖${i}/${k}） → 固定机位${tail}`;
};

// ── A. 纯映射器：完整顺序片组 + 同刻副本分离 ──
{
  const windows = [1, 2, 3].map((i) => ({
    shotNo: i, startT: (i - 1) * 1.7, endT: i * 1.7, actionDuration: 1.2,
    sliceIndex: i, sliceTotal: 3, covers: ['src-wave-1'], desc: 'A挥手',
  }));
  const actions = [
    { char: 'A', time: 0.5, duration: 1.2, type: 'wave', nodeId: 'n002' },
    { char: 'A', time: 2.2, duration: 1.2, type: 'wave', nodeId: 'n003' },
    { char: 'A', time: 3.9, duration: 1.2, type: 'wave', nodeId: 'n004' },
  ];
  const cameras = [
    { time: 3.9, type: 'cut', copyOf: 'n004', lane: 1 },
    { time: 4.3, type: 'cut', copyOf: 'n004', lane: 2 },
  ];
  const r = identity.buildCoverageIdentity({ windows, actions, cameras });
  ok(r.mode === 'slice-windows' && r.groups.length === 1, 'A1 显式 covers 三片归为一个来源组');
  const g = r.groups[0];
  ok(g.complete === true && g.sourceRef === 'src-wave-1', 'A2 片号连续、动作均映射且来源 id 保留');
  ok(JSON.stringify(g.primaryNodeIds) === JSON.stringify(['n002', 'n003', 'n004']),
    'A3 三个时间片映射到三个不同最终动作 nid', JSON.stringify(g.primaryNodeIds));
  ok(g.identityKinds.temporalSlices === 3 && g.identityKinds.simultaneousCopies === 2,
    'A4 顺序切片数与同刻副本数分开统计');
  ok(g.lanes.join(',') === '1,2', 'A5 copy/lane 被识别为同刻机位副本', JSON.stringify(g.lanes));
  ok(r.issues.length === 0, 'A6 完整样本无告警', JSON.stringify(r.issues));
}

// ── B. 异常身份：漏动作、复用 nid、序号缺口、时长漂移、悬空 copyOf ──
{
  const windows = [
    { startT: 0, endT: 1, actionDuration: 0.9, sliceIndex: 1, sliceTotal: 3, covers: ['x'] },
    { startT: 1, endT: 2, actionDuration: 0.9, sliceIndex: 3, sliceTotal: 3, covers: ['x'] },
  ];
  const actions = [
    { char: 'A', time: 0.1, duration: 0.5, type: 'wave', nodeId: 'n1' },
    { char: 'A', time: 1.1, duration: 0.4, type: 'wave', nodeId: 'n1' },
  ];
  const r = identity.buildCoverageIdentity({
    windows,
    actions,
    cameras: [{ type: 'cut', copyOf: 'n999', lane: 1 }],
  });
  const codes = new Set(r.issues.map((x) => x.code));
  ok(codes.has('slice_index_gap'), 'B1 缺第2片产生 slice_index_gap');
  ok(codes.has('slice_node_reused'), 'B2 同一 nid 映射多片产生 slice_node_reused');
  ok(codes.has('slice_duration_drift'), 'B3 时长偏差产生 slice_duration_drift');
  ok(codes.has('dangling_copy_of'), 'B4 悬空 copyOf 产生 error 级问题');
  ok(r.groups[0].complete === false, 'B5 有身份缺口时 complete=false');
}

// ── C. IR 适配器：coverIndex extras + shot.covers → 同一窗口模型 ──
{
  const sbIR = {
    shots: [{ at: 0, duration: 3, covers: ['src-attack-9'] }],
    characters: [{
      id: 'A',
      actions: [
        { time: 0.2, duration: 1, type: 'attack', extras: { coverIndex: 1, coverTotal: 2 } },
        { time: 1.4, duration: 1, type: 'attack', extras: { coverIndex: 2, coverTotal: 2 } },
      ],
    }],
  };
  const macIR = {
    characters: [{
      id: 'A',
      actions: [
        { time: 0.2, duration: 1, type: 'attack', nodeId: 'a1' },
        { time: 1.4, duration: 1, type: 'attack', nodeId: 'a2' },
      ],
    }],
    camera: [],
  };
  const r = identity.identityFromIRs(sbIR, macIR);
  ok(r.counts.windows === 2 && r.groups[0].sourceRef === 'src-attack-9',
    'C1 结构化 IR 的 coverIndex/Total 与 shot.covers 可组装为来源组', JSON.stringify(r.counts));
  ok(JSON.stringify(r.groups[0].primaryNodeIds) === JSON.stringify(['a1', 'a2']),
    'C2 IR 时间片映射到宏动作 nodeId');
}

// ── D. 本地 2→3 真实后处理：输出不变，新增只读 coverageIdentity ──
{
  const sb = ['场景：tavern', ...[1, 2, 3].map((i) => sliceLine(i, 3, 'src-wave-1'))].join('\n');
  const sbNoCovers = ['场景：tavern', ...[1, 2, 3].map((i) => sliceLine(i, 3))].join('\n');
  const r = local23.storyboard_to_macro(sb);
  const base = local23.storyboard_to_macro(sbNoCovers);
  ok(r.ok === true, 'D1 三片转换成功', (r.errors || []).join('\n'));
  ok(r.output === base.output, 'D2 coverageIdentity 是附加元数据，宏文本与无 covers 基线逐字节一致');
  ok(!/sourceNid=|source_nid=/.test(r.output), 'D3 W2b 不向宏 DSL 注入未支持的新键');
  const ci = r.coverageIdentity;
  ok(ci && ci.mode === 'slice-windows' && ci.counts.completeGroups === 1,
    'D4 真实 nid/group 后处理后仍能完成三片映射', JSON.stringify(ci?.counts));
  const g = ci.groups[0];
  // R4 审计：三片 A wave 在宏里为 n001/n002/n003（旧期望 n002..n004 是旧规划器 face/入场节点占位造成的编号平移）；
  // 时间窗逐片对应 0.2/1.9/3.6s，语义仍是“三片主动作”，故按真实 nid 重锚。
  ok(g.sourceRef === 'src-wave-1'
    && JSON.stringify(g.primaryNodeIds) === JSON.stringify(['n001', 'n002', 'n003']),
    'D5 真实来源 id 与 A 三片主动作 nid 对齐', JSON.stringify(g?.primaryNodeIds));
  ok(g.lanes.join(',') === '1,2,3,4' && g.identityKinds.simultaneousCopies === 4,
    'D6 末片 F1–F4 副本被归类为同刻机位，而不是顺序切片', JSON.stringify(g?.lanes));
  ok(ci.issues.length === 0, 'D7 真实样本无身份告警', JSON.stringify(ci.issues));
}

// ── E. 1→3 交接函数：旧集合门禁不变，额外返回时间身份视图 ──
{
  const sbIR = {
    shots: [{ at: 0, duration: 3, covers: ['src-wave-1'] }],
    characters: [{
      id: 'A',
      actions: [
        { time: 0.2, duration: 1, type: 'wave', extras: { coverIndex: 1, coverTotal: 2 } },
        { time: 1.4, duration: 1, type: 'wave', extras: { coverIndex: 2, coverTotal: 2 } },
      ],
    }],
  };
  const resolvedMac = {
    characters: [{
      id: 'A',
      actions: [
        { time: 0.2, duration: 1, type: 'wave', nodeId: 'n1' },
        { time: 1.4, duration: 1, type: 'wave', nodeId: 'n2' },
      ],
    }],
    camera: [{ type: 'cut', copyOf: 'n1', lane: 1 }],
  };
  const grain = grainPipeline.checkGrainAlignment(sbIR, resolvedMac);
  ok(grain.ok === false && grain.missing.includes('n1'),
    'E1 W2b 不擅自放宽第48轮字面 covers⊇copyOf 硬门禁（nid 与来源 id 尚未持久同键）');
  ok(grain.coverageIdentity?.counts?.temporalSlices === 2,
    'E2 同一返回值额外提供时间窗身份映射，供 W2c 决定门禁迁移', JSON.stringify(grain.coverageIdentity?.counts));
  const mappedCopy = grain.coverageIdentity.groups
    .flatMap((g) => g.copyCameras)
    .some((c) => c.copyOf === 'n1' && c.identityKind === 'simultaneous_copy');
  ok(mappedCopy, 'E3 即使旧门禁报字面差异，时间映射仍能解释 n1 是顺序片组中的合法节点');

  const dangling = grainPipeline.checkGrainAlignment(
    { shots: [{ covers: ['x'] }] },
    { camera: [{ type: 'cut', copyOf: 'ghost' }] },
  );
  ok(dangling.ok === false && dangling.missing.includes('ghost'), 'E4 悬空引用仍由旧门禁拦截');
}

// ── F. API 提示与最终文本对账入口 ──
{
  const prompt = macroPipeline.buildIrSystemPrompt('');
  ok(/顺序时间切片[\s\S]*不要给这些切片写 copyOf\/lane/.test(prompt),
    'F1 API 宏提示明确“顺序切片不写 copyOf/lane”');
  ok(typeof macroPipeline.finalCoverageIdentity === 'function',
    'F2 宏管线导出最终宏文本身份对账函数');
  const ci = macroPipeline.finalCoverageIdentity(
    `${sliceLine(1, 2, 'src-x')}\n${sliceLine(2, 2, 'src-x')}`,
    [
      '[场景]', 'type=plains', '',
      '[人物A]', 'skin=hero', 'position=0,15,0',
      '0.5: wave dur=1 nid=n001',
      '2.2: wave dur=1 nid=n002',
      '', '[镜头]',
      '0: cut shot=medium subject=A dur=1.7',
      '1.7: cut shot=medium subject=A dur=1.7',
    ].join('\n'),
  );
  ok(ci && ci.counts.windows === 2 && ci.groups[0].complete === true,
    'F3 finalCoverageIdentity 可直接消费分镜原文与最终宏文本', JSON.stringify(ci?.counts));
}

// ── G. HTTP 出口不能把身份映射吞掉 ──
{
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
  ok(/coverageIdentity:\s*coverageIdentityC/.test(serverSrc),
    'G1 API 宏管线成功响应透出 coverageIdentity');
  ok(/coverageIdentity:\s*localCoverageIdentity/.test(serverSrc),
    'G2 本地降级响应透出 coverageIdentity');
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} P-106-w2b-coverage-identity-map: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
