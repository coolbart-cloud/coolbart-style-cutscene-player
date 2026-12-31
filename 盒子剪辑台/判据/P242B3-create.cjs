/**
 * P242B3-create — B3 批次「判定与创建」验收（第246轮）
 *
 * 覆盖：
 *   S1 NG-01  membersOf 过滤 tracks 中不存在的 id（group=A,C 而只有 A/B 不崩）
 *   S2        条件①②③ + 接管窗 D-09 边界（含 :5 与 :5.5）
 *   S3        单人在场 ⇒ radius 0 ⇒ 在范围内（用 computeGroupBounds 而非 detectConvergence）
 *   S4 B3-D3  group 优先于 subjects（与 cinematic.js:2067 / html:5538 同源）
 *   S5        evaluateCopyValidity 五种取值
 *   S6        createCopy 成功态 + 字段落值 + G-03（来源 time 逐位不变 ===）+ 来源 nodes 不变
 *   S7        isMovement 派生（movement⇒true；非 movement⇒字段不存在，不是 false）
 *   S8        五种拒绝（not_action/out_of_range/bad_lane/lane_busy/too_many）+ F4 优先序
 *   S9        removeCopy：删副本 / 拒绝非副本 / 拒绝动作节点 / 未知 id；换来源闭环
 *   S10       端到端：副本经 buildMacro → macroToLanguage → parseMacroLanguage → import
 *              后 copyOf/lane 仍在，且 evaluateCopyValidity 仍 ok（id 已重映射）
 *
 * 铁律：纯 Node + 内存；_init 替身只挡 WebGL，不挡任何被测代码段。
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const F = (p) => 'file:///' + path.join(ROOT, p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) pass++;
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};
/** 包一层 try：变异可能导致被测函数抛错——那必须表现为「断言变红」，而不是探针崩溃 */
const safe = (fn) => { try { return { v: fn() }; } catch (e) { return { err: e }; } };

(async () => {
  const { CutPlayer } = await import(F('js/cut-player.js'));
  const { macroToLanguage, parseMacroLanguage } = await import(F('js/macro-system.js'));
  CutPlayer.prototype._init = function () {};
  const mk = () => new CutPlayer({ clientWidth: 800, clientHeight: 500 });

  /** 双轨 + 一个 group='A,B' radius=8 的汇流镜头 @2s（duration=1.5 ⇒ 接管窗恒 3.0） */
  const build = (opt = {}) => {
    const p = mk();
    const A = p.addTrack('hero', opt.aPos || [0, 15, 0]);
    const B = p.addTrack('hero2', opt.bPos || [4, 15, 0]);
    const conv = p.addCameraNode({
      type: 'converge', group: opt.group || 'A,B', radius: opt.radius,
    }, 2);
    return { p, A, B, conv };
  };

  // ═══ S1 NG-01：不存在的轨 id 不得让判定崩 ═══
  {
    const { p, conv } = build({ group: 'A,C' });     // 工程只有 A/B，C 不存在
    const ids = p._convergeMemberIds(conv);
    ok(JSON.stringify(ids) === JSON.stringify(['A']),
      'S1 NG-01 group=A,C ⇒ 成员仅 [A]（C 被过滤）', JSON.stringify(ids));
    const A = p.addNode('A', { type: 'wave', duration: 2 }, 2);
    const r1 = safe(() => p.isConvergeAction('A', A));
    ok(r1.err === undefined, 'S1 NG-01 isConvergeAction 不抛异常（membersOf 过滤 + position 守卫双保险）',
      r1.err && r1.err.message);
    ok(r1.err === undefined && r1.v === true, 'S1 NG-01 过滤后 A 单人在场 ⇒ true');
    const r2 = safe(() => p._convergeGroupRadius(conv));
    ok(r2.err === undefined && r2.v === 0, 'S1 NG-01 radius 只算真实存在的成员（C 无 position）', JSON.stringify(r2));

    const p2 = mk();
    const tA = p2.addTrack('hero', [0, 15, 0]);
    const c2 = p2.addCameraNode({ type: 'converge', group: 'X,Y' }, 2);
    const n2 = p2.addNode(tA.id, { type: 'wave', duration: 2 }, 2);
    ok(c2 && p2._convergeMemberIds(c2).length === 0, 'S1b NG-01 group=X,Y ⇒ 成员空（不清空为全部）');
    const r3 = safe(() => p2.isConvergeAction('A', n2));
    ok(r3.err === undefined && r3.v === false, 'S1b NG-01 成员全无效 ⇒ false（radius 解析不出 ⇒ 拒绝）');
  }

  // ═══ S2 条件①②③ 与接管窗边界 ═══
  {
    const { p, A } = build();
    const at = (t) => p.addNode('A', { type: 'wave', duration: 1 }, t);
    ok(p.isConvergeAction('A', at(2)) === true, 'S2-① t=2 恰在汇流点 ⇒ true');
    ok(p.isConvergeAction('A', at(1)) === false, 'S2-② 条件①：动作早于汇流起点 ⇒ false');
    ok(p.isConvergeAction('A', at(5)) === true, 'S2-③ 边界 t=5（|5-2|=3 ≤ 3.0）⇒ true');
    ok(p.isConvergeAction('A', at(5.5)) === false, 'S2-④ 边界 t=5.5（>3.0）⇒ false');
    ok(p.isConvergeAction('A', at(-1)) === false, 'S2-⑤ t=-1 在窗内但早于汇流点 ⇒ false');
    // 条件②：C 轨不在 group='A,B' 内
    const C = p.addTrack('hero3', [9, 15, 0]);
    const nc = p.addNode(C.id, { type: 'wave', duration: 1 }, 2);
    ok(p.isConvergeAction('C', nc) === false, 'S2-⑥ 条件②：C 不在成员内 ⇒ false');
    // 条件③：距离拉开 ⇒ 超半径
    const p3 = build({ aPos: [0, 15, 0], bPos: [100, 15, 0] }).p;
    ok(Math.abs(p3._convergeGroupRadius(p3.cameraTrack.nodes[0]) - 50) < 1e-9,
      'S2-⑦ radius = hypot(100,0)/2 = 50', String(p3._convergeGroupRadius(p3.cameraTrack.nodes[0])));
    const n3 = p3.addNode('A', { type: 'wave', duration: 1 }, 2);
    ok(p3.isConvergeAction('A', n3) === false, 'S2-⑧ 条件③：50 > 8 ⇒ false');
    // 显式大半径则回来
    const p4 = build({ aPos: [0, 15, 0], bPos: [100, 15, 0], radius: 60 }).p;
    ok(p4.isConvergeAction('A', p4.addNode('A', { type: 'wave', duration: 1 }, 2)) === true,
      'S2-⑨ radius=60 ⇒ 50 ≤ 60 ⇒ true');
    // duration>3 ⇒ 窗宽取 duration
    const p5 = mk();
    p5.addTrack('hero', [0, 15, 0]);
    p5.addCameraNode({ type: 'converge', group: 'A', duration: 6 }, 2);
    ok(p5.isConvergeAction('A', p5.addNode('A', { type: 'wave', duration: 1 }, 7)) === true,
      'S2-⑩ duration=6 ⇒ 窗宽 6，t=7 仍覆盖');
    ok(p5.isConvergeAction('A', p5.addNode('A', { type: 'wave', duration: 1 }, 8.5)) === false,
      'S2-⑪ t=8.5 超出 6 宽窗 ⇒ false');
  }

  // ═══ S3 单人在场（computeGroupBounds 而非 detectConvergence）═══
  {
    const p = mk();
    p.addTrack('hero', [0, 15, 0]);
    p.addCameraNode({ type: 'converge', group: 'A' }, 2);
    ok(p.isConvergeAction('A', p.addNode('A', { type: 'wave', duration: 1 }, 2)) === true,
      'S3 单成员 radius=0 ≤ 8 ⇒ 可建副本（若误用 detectConvergence 恒 false）');
  }

  // ═══ S4 B3-D3 group 优先 ═══
  {
    const p = mk();
    p.addTrack('hero', [0, 15, 0]);
    p.addTrack('hero2', [50, 15, 0]);
    const c = p.addCameraNode({ type: 'converge', group: 'A', subjects: 'B' }, 2);
    ok(JSON.stringify(p._convergeMemberIds(c)) === JSON.stringify(['A']),
      'S4 group 优先于 subjects（与 cinematic.js:2067 / html:5538 同源）',
      JSON.stringify(p._convergeMemberIds(c)));
    // 仅 subjects（group 缺省）
    const p2 = mk();
    p2.addTrack('hero', [0, 15, 0]);
    p2.addTrack('hero2', [3, 15, 0]);
    const c2 = p2.addCameraNode({ type: 'converge', subjects: 'A,B' }, 2);
    ok(JSON.stringify(p2._convergeMemberIds(c2)) === JSON.stringify(['A', 'B']),
      'S4b group 缺省时回落 subjects', JSON.stringify(p2._convergeMemberIds(c2)));
    // 全缺省 ⇒ 全部轨
    const p3 = mk();
    p3.addTrack('hero', [0, 15, 0]);
    p3.addTrack('hero2', [3, 15, 0]);
    const c3 = p3.addCameraNode({ type: 'converge' }, 2);
    ok(JSON.stringify(p3._convergeMemberIds(c3)) === JSON.stringify(['A', 'B']),
      'S4c group/subjects 全缺 ⇒ 全部轨', JSON.stringify(p3._convergeMemberIds(c3)));
    // all
    const p4 = mk();
    p4.addTrack('hero', [0, 15, 0]);
    p4.addTrack('hero2', [3, 15, 0]);
    const c4 = p4.addCameraNode({ type: 'converge', group: 'all' }, 2);
    ok(JSON.stringify(p4._convergeMemberIds(c4)) === JSON.stringify(['A', 'B']),
      'S4d group=all ⇒ 全部轨', JSON.stringify(p4._convergeMemberIds(c4)));
  }

  // ═══ S5 evaluateCopyValidity ═══
  {
    const { p, A } = build();
    const src = p.addNode('A', { type: 'wave', duration: 3 }, 2);
    const cp = p.createCopy(src.id, 2).node;
    ok(p.evaluateCopyValidity(cp).ok === true, 'S5-① 正常副本 ⇒ ok');
    // 悬空 copyOf
    const v2 = safe(() => p.evaluateCopyValidity({ copyOf: 'nope' }));
    ok(v2.err === undefined && JSON.stringify(v2.v) === JSON.stringify({ ok: false, reason: 'orphan' }),
      'S5-② 悬空 copyOf ⇒ orphan', v2.err ? v2.err.message : JSON.stringify(v2.v));
    // copyOf 指向自由镜头
    const freeCam = p.addCameraNode({ type: 'cut' }, 2);
    const v3 = safe(() => p.evaluateCopyValidity({ copyOf: freeCam.id }));
    ok(v3.err === undefined && v3.v.reason === 'orphan',
      'S5-③ copyOf 指向自由镜头 ⇒ orphan（_isFreeCamNode 拦截）', v3.err ? v3.err.message : JSON.stringify(v3.v));
    // 无 copyOf
    const v4 = safe(() => p.evaluateCopyValidity(freeCam));
    ok(v4.err === undefined && v4.v.reason === 'orphan', 'S5-④ 无 copyOf ⇒ orphan', v4.err ? v4.err.message : JSON.stringify(v4.v));
    // 来源越界
    const far = build({ aPos: [0, 15, 0], bPos: [200, 15, 0] }).p;
    const farSrc = far.addNode('A', { type: 'wave', duration: 3 }, 2);
    ok(far.evaluateCopyValidity({ copyOf: farSrc.id }).reason === 'out_of_range',
      'S5-⑤ 来源越出半径 ⇒ out_of_range');
    // 先建后判，再把汇流节点删掉 ⇒ 失效
    const { p: p6, conv: conv6 } = build();
    const s6 = p6.addNode('A', { type: 'wave', duration: 3 }, 2);
    const cp6 = p6.createCopy(s6.id, 1).node;
    ok(p6.evaluateCopyValidity(cp6).ok === true, 'S5-⑥ 先建后判 ⇒ ok');
    p6.cameraTrack.nodes = p6.cameraTrack.nodes.filter(n => n.id !== conv6.id);
    ok(p6.evaluateCopyValidity(cp6).ok === false, 'S5-⑦ 汇流节点被删 ⇒ 副本失效（G-07）');
  }

  // ═══ S6/S7/S8 createCopy ═══
  {
    const { p } = build();
    const src = p.addNode('A', { type: 'walk', duration: 3 }, 2);
    const srcTime = src.time, srcId = src.id;
    const nodesBefore = p.tracks.find(t => t.id === 'A').nodes.length;
    const r = p.createCopy(src.id, 2);
    ok(r.ok === true, 'S6-① createCopy 成功', JSON.stringify(r));
    ok(r.node.copyOf === srcId, 'S6-② copyOf 指向来源动作 id', String(r.node.copyOf));
    ok(r.node.lane === 2, 'S6-③ lane 落值', String(r.node.lane));
    ok(r.node.subject === 'A', 'S6-④ subject = 来源角色 id', String(r.node.subject));
    ok(r.node.type === 'cut', 'S6-⑤ 默认 type=cut', r.node.type);
    ok(r.node.shotType === 'MEDIUM', 'S6-⑥ 默认 shotType=MEDIUM', String(r.node.shotType));
    ok(r.node.time === srcTime, 'S6-⑦ 副本 time === 来源 time');
    ok(src.time === srcTime && Object.is(src.time, srcTime), 'S6-⑧ G-03 来源 time 逐位不变（===）');
    ok(p.tracks.find(t => t.id === 'A').nodes.length === nodesBefore,
      'S6-⑨ 来源轨 nodes 数量不变');
    ok(r.node.isMovement === true, 'S7-① movement 来源 ⇒ isMovement=true');
    ok(p._isFreeCamNode(r.node) === true, 'S6-⑩ 副本在 cameraTrack（不动 tracks[]）');

    const p7 = build().p;
    const s7 = p7.addNode('A', { type: 'wave', duration: 3 }, 2);
    const r7 = p7.createCopy(s7.id, 1);
    ok(!('isMovement' in r7.node) || r7.node.isMovement === undefined,
      'S7-② 非 movement ⇒ isMovement 字段不落（不是 false）',
      JSON.stringify(Object.keys(r7.node).filter(k => k === 'isMovement')));

    // 拒绝态
    const p8 = build().p;
    const s8 = p8.addNode('A', { type: 'wave', duration: 3 }, 2);
    ok(p8.createCopy(s8.id, 5).reason === 'bad_lane', 'S8-① lane=5 ⇒ bad_lane');
    ok(p8.createCopy(s8.id, -1).reason === 'bad_lane', 'S8-② lane=-1 ⇒ bad_lane');
    const freeCam = p8.addCameraNode({ type: 'cut' }, 2);
    const w3 = safe(() => p8.createCopy(freeCam.id, 1));
    ok(w3.err === undefined && w3.v.reason === 'not_action', 'S8-③ 传自由镜头 ⇒ not_action',
      w3.err ? w3.err.message : JSON.stringify(w3.v));
    const w4 = safe(() => p8.createCopy('nope', 1));
    ok(w4.err === undefined && w4.v.reason === 'not_action', 'S8-④ 未知 id ⇒ not_action',
      w4.err ? w4.err.message : JSON.stringify(w4.v));
    ok(p8.createCopy(s8.id, 1).ok === true, 'S8-⑤ lane=1 可建');
    ok(p8.createCopy(s8.id, 1).reason === 'lane_busy', 'S8-⑥ lane=1 重复 ⇒ lane_busy');
    const oob = build({ aPos: [0, 15, 0], bPos: [200, 15, 0] }).p;
    const sOob = oob.addNode('A', { type: 'wave', duration: 3 }, 2);
    const w7 = safe(() => oob.createCopy(sOob.id, 0));
    ok(w7.err === undefined && w7.v.reason === 'out_of_range', 'S8-⑦ 越界 ⇒ out_of_range',
      w7.err ? w7.err.message : JSON.stringify(w7.v));
    // 第 5 个被拒
    const p9 = build().p;
    const s9 = p9.addNode('A', { type: 'wave', duration: 3 }, 2);
    // 【第118轮重锚】F0 收紧（33 §6.1 + 用户三分拍板）：副本 lane 池收窄为 1~4。
    const made = [1, 2, 3, 4].map(l => p9.createCopy(s9.id, l));
    ok(made.every(x => x.ok), 'S8-⑧ 前 4 个副本（lane 1/2/3/4）全建成', JSON.stringify(made.map(m => m.reason)));
    const bad0 = p9.createCopy(s9.id, 0);
    ok(bad0.ok === false && bad0.reason === 'bad_lane', 'S8-⑧b lane=0 ⇒ bad_lane（第118轮 F0 收紧正向断言）', JSON.stringify(bad0));
    // 第 5 个被拒：lane 池 1~4 与上限 4 重合 ⇒ createCopy 层恒 lane_busy 先挡（too_many 不可达）；
    // too_many 语义由导入侧 ≥4 拒绝守卫承担（importMacro 落库 existing>=4 → continue）。
    const fifth = p9.createCopy(s9.id, 1);
    ok(fifth.ok === false && fifth.reason === 'lane_busy',
      'S8-⑨ 占满后第 5 个被拒 ⇒ lane_busy（lane 池=上限=4，too_many 由导入侧承担）', JSON.stringify(fifth));
    // F4 优先序（camOrder 升序 ⇒ 同刻最后一个是最高 lane）
    const p10 = build().p;
    const s10 = p10.addNode('A', { type: 'wave', duration: 3 }, 2);
    for (const l of [3, 1, 4, 2]) p10.createCopy(s10.id, l);
    const lanes = p10.cameraTrack.nodes.filter(n => n.copyOf === s10.id).map(n => n.lane);
    ok(JSON.stringify(lanes) === JSON.stringify([1, 2, 3, 4]),
      'S8-⑩ 同刻四条按 lane 升序（camOrder）⇒ 最后写入者 lane4 胜', JSON.stringify(lanes));
  }

  // ═══ S9 removeCopy ═══
  {
    const { p } = build();
    const src = p.addNode('A', { type: 'wave', duration: 3 }, 2);
    const cp = p.createCopy(src.id, 2).node;
    const other = p.addCameraNode({ type: 'cut' }, 2);   // 普通自由镜头，非副本
    ok(p.removeCopy(cp.id) === true, 'S9-① 删除副本 ⇒ true');
    ok(p.cameraTrack.nodes.some(n => n.id === cp.id) === false, 'S9-② 副本已不在 cameraTrack');
    ok(p.removeCopy(other.id) === false, 'S9-③ 非副本自由镜头 ⇒ 拒绝删除（不误删）');
    ok(p.cameraTrack.nodes.some(n => n.id === other.id) === true, 'S9-④ 非副本仍在');
    ok(p.removeCopy(src.id) === false, 'S9-⑤ 动作节点 ⇒ 拒绝（不动 tracks[]）');
    ok(p.tracks.find(t => t.id === 'A').nodes.some(n => n.id === src.id) === true, 'S9-⑥ 来源未被误删');
    ok(p.removeCopy('nope') === false, 'S9-⑦ 未知 id ⇒ false');
    // 四种空入参都不得崩、不得误删
    const e1 = safe(() => p.removeCopy(null));
    const e2 = safe(() => p.removeCopy(undefined));
    const e3 = safe(() => p.removeCopy({}));
    ok(e1.err === undefined && e1.v === false, 'S9-⑩ removeCopy(null) ⇒ false（不抛错）', e1.err && e1.err.message);
    ok(e2.err === undefined && e2.v === false, 'S9-⑪ removeCopy(undefined) ⇒ false（不抛错）');
    ok(e3.err === undefined && e3.v === false, 'S9-⑫ removeCopy({})（无 id）⇒ false（不抛错）');
    ok(p.cameraTrack.nodes.some(n => n.id === other.id) === true, 'S9-⑬ 上述空入参不误删非副本节点');
    // 换来源闭环（N-04：删旧建新，不可改 copyOf）
    const again = p.createCopy(src.id, 2);
    ok(again.ok === true, 'S9-⑧ removeCopy + createCopy 可原样重建（换来源路径）');
    ok(p.removeCopy({ id: again.node.id }) === true, 'S9-⑨ 也接受节点对象');
  }

  // ═══ S10 端到端：副本过宏文本往返与导入 ═══
  {
    const { p } = build();
    const src = p.addNode('A', { type: 'walk', duration: 3 }, 2);
    p.createCopy(src.id, 3);
    const macro = p.buildMacro();
    const text = macroToLanguage(macro);
    ok(text.indexOf('copyOf=') >= 0, 'S10-① 宏文本含 copyOf=',
      text.split('\n').filter(l => l.indexOf('copyOf=') >= 0).join(' | '));
    ok(/ lane=3(\s|$)/.test(text), 'S10-② 宏文本含 lane=3');
    const back = parseMacroLanguage(text);
    const backCam = (back.camera || []).find(c => c.copyOf);
    ok(!!backCam && backCam.lane === 3, 'S10-③ 解析回来 copyOf/lane 齐全');
    const p2 = mk();
    p2.importMacroLanguage(text);
    const impCam = (p2.cameraTrack.nodes || []).find(n => n.copyOf);
    ok(!!impCam, 'S10-④ 导入后有副本节点');
    const newSrc = p2.findNode(impCam.copyOf);
    ok(!!newSrc && p2._isFreeCamNode(newSrc) === false,
      'S10-⑤ 导入后 copyOf 指向新工程的动作节点（nodeIdMap 重映射）',
      'copyOf=' + (impCam && impCam.copyOf));
    ok(p2.evaluateCopyValidity(impCam).ok === true,
      'S10-⑥ 导入后的副本仍然有效（汇流条件在新工程同样成立）',
      JSON.stringify(p2.evaluateCopyValidity(impCam)));
  }

  // ═══ 老工程回归：无 copyOf 的镜头一切如旧 ═══
  {
    const p = mk();
    p.addTrack('hero', [0, 15, 0]);
    p.addCameraNode({ type: 'converge', group: 'A,B', radius: 8 }, 2);
    const before = JSON.stringify(p.cameraTrack.nodes);
    const r = safe(() => p.createCopy('nope', 1));
    ok(r.err === undefined && r.v.ok === false, 'S11-① 老工程无动作节点时 createCopy 安全拒绝',
      r.err ? r.err.message : JSON.stringify(r.v));
    ok(JSON.stringify(p.cameraTrack.nodes) === before, 'S11-② 拒绝后 cameraTrack 逐字节不变');
  }

  console.log('__P242B3_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures }, null, 2));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('PROBE_CRASH', e); process.exit(2); });
