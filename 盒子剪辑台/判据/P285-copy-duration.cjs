/**
 * P285 · 副本（组合机位 F1~F4）的时长与三条取景通道
 *
 * 为什么要这份判据：手册 §11.5 ⑤ 遗留项 2 的另一半（第247轮 §10.9 遗留 1）——
 *   「多副本 + 人物移动：副本 duration 节点层缺省 0、播放消费层兜底 1.2；来源动作时长
 *     变化后，副本首尾插值时段是否仍匹配」。第248轮复盘查实：B10 宣布关闭时**没做**这项。
 *
 * 本判据不预设结论，先把事实钉下来，再判它是缺陷还是结构必然：
 *   D1 副本的节点层事实：`duration` / `isMovement` / End 三值 / `relation` 创建态
 *   D2 来源时长改变后副本是否跟随（对比同动作的**挂载镜头**：那条规则在 buildMacro :1992）
 *   D3 事件层：副本 `camera_cut` 的 duration 是否被 `?? 1.2` 兜底（遗留前半的正面回答）
 *   D4 执行层门：副本事件载荷是否满足 `cinematic.js:2015/2022` 的 orbital 门
 *   D5 三条通道可达：静态（默认）/ 插值（显式 End 三值）/ 跟随（relation=follows）
 *      —— 三者的事件载荷必须互不相同，否则「通道存在」只是文档说法
 *
 * 结果落 判据/P285-copy-duration.out
 */
const path = require('path');
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; failures.push(name + '  →  ' + (extra === undefined ? '' : extra)); console.log('FAIL  ' + name + '  →  ' + extra); }
}

(async () => {
  const { CutPlayer } = await import(F('js/cut-player.js'));
  const { macroToTimeline } = await import(F('js/macro-system.js'));
  CutPlayer.prototype._init = function () {};
  const mk = () => new CutPlayer({ clientWidth: 800, clientHeight: 500 });

  // 造场景：A 轨一个 2s 的 walk（带挂载镜头 + 终点机位），一条 converge 让动作进汇流范围
  const build = (dur = 2) => {
    const p = mk();
    const tA = p.addTrack('A', [0, 15, 0]);
    const act = p.addNode(tA.id, { type: 'walk', duration: dur, path: [[0, 15, 0], [2, 15, 0]] }, 0);
    p.setCameraParam(act.id, 'shotType', 'WIDE');
    p.setCameraParam(act.id, 'azimuthEnd', 90);
    p.addCameraNode({ type: 'converge', subject: 'A', duration: 3 }, 0);
    const r = p.createCopy(act.id, 2);
    return { p, act, copy: r.node, createRes: r };
  };

  const camEvents = (macro) => macroToTimeline(macro).filter(e => e.action && String(e.action.type).startsWith('camera'));
  const byKey = (evs, k) => evs.filter(e => e.action[k] !== undefined && e.action[k] !== null);

  // ════════════════ D1 创建态事实 ════════════════
  {
    const { copy, createRes } = build();
    ok(createRes.ok === true, 'D1 前置：createCopy 成功', JSON.stringify(createRes.reason));
    ok(copy.duration === 0, 'D1a 副本节点层 duration === 0（cut 语义：瞬切）', JSON.stringify(copy.duration));
    ok(copy.isMovement === true, 'D1b 副本携带 isMovement=true（来源是移动动作）', JSON.stringify(copy.isMovement));
    ok(copy.azimuthEnd === undefined && copy.distanceEnd === undefined && copy.elevationEnd === undefined,
      'D1c 副本创建态无 End 三值（不预设插值）',
      JSON.stringify([copy.azimuthEnd, copy.distanceEnd, copy.elevationEnd]));
    ok(copy.relation === undefined, 'D1d 副本创建态无 relation（默认静态机位）', JSON.stringify(copy.relation));
    ok(copy.type === 'cut', 'D1e 副本 type === cut（不是 shot/rig）', JSON.stringify(copy.type));
  }

  // ════════════════ D2 来源时长变化是否带动副本 ════════════════
  {
    const { p, act, copy } = build(2);
    const m0 = p.buildMacro();
    const mounted0 = m0.camera.find(e => e.attachTo);
    const copy0 = m0.camera.find(e => e.copyOf);
    ok(mounted0 && mounted0.duration === 2, 'D2a 前置：挂载 entry duration = 来源时长 2', JSON.stringify(mounted0 && mounted0.duration));
    ok(copy0 && copy0.duration === 0, 'D2b 前置：副本 entry duration = 0', JSON.stringify(copy0 && copy0.duration));

    p.setNodeDuration(act.id, 5);
    const m1 = p.buildMacro();
    const mounted1 = m1.camera.find(e => e.attachTo);
    const copy1 = m1.camera.find(e => e.copyOf);
    ok(act.duration === 5, 'D2c 前置：来源动作 duration 已改为 5', JSON.stringify(act.duration));
    ok(mounted1 && mounted1.duration === 5,
      'D2d 挂载 entry 跟随来源时长（buildMacro 单源规则生效）', JSON.stringify(mounted1 && mounted1.duration));
    // 事实陈述：副本不跟随。这不是「算错了」，而是 cut 副本的 duration 语义是「保持」而非「插值」
    ok(copy.duration === 0 && copy1 && copy1.duration === 0,
      'D2e 副本 duration 不随来源变化（恒 0）—— 钉住事实，供 D4/D5 判定语义',
      JSON.stringify({ node: copy.duration, entry: copy1 && copy1.duration }));
  }

  // ════════════════ D3 事件层：显式 0 不被 1.2 兜底 ════════════════
  {
    const { p, copy } = build();
    const evs = camEvents(p.buildMacro());
    const copyEv = evs.find(e => e.action.copyOf === copy.copyOf && e.action.lane === 2);
    ok(!!copyEv, 'D3 前置：事件里能找到该副本的 camera_cut', JSON.stringify(evs.map(e => e.action.type)));
    ok(copyEv && copyEv.action.duration === 0,
      'D3a 副本事件 duration === 0（显式 0 未被 `?? 1.2` 兜底；遗留前半的正面回答）',
      JSON.stringify(copyEv && copyEv.action.duration));
  }

  // ════════════════ D4 orbital 门：默认副本不插值 ════════════════
  {
    const { p, copy } = build();
    const evs = camEvents(p.buildMacro());
    const copyEv = evs.find(e => e.action.copyOf === copy.copyOf && e.action.lane === 2);
    const a = copyEv.action;
    // 门（cinematic.js:2015/2022）：(任一端点三值非空 || rig) && isMovement === true
    const cutHasEndPose = a.azimuthEnd != null || a.distanceEnd != null || a.elevationEnd != null;
    const gate = (cutHasEndPose || a.rig) && a.isMovement === true;
    ok(a.isMovement === true, 'D4a 副本事件 isMovement=true（门的第二半成立）', JSON.stringify(a.isMovement));
    ok(!cutHasEndPose && !a.rig, 'D4b 副本事件无端点三值、无 rig（门的第一半不成立）',
      JSON.stringify({ az: a.azimuthEnd, dist: a.distanceEnd, elev: a.elevationEnd, rig: a.rig }));
    // 注意取值形态：事件里 rig 显式写 null（macro-system.js:1644 `cam.rig || null`），
    //   故 `(cutHasEndPose || a.rig)` 得 null 而不是 false ⇒ 门的值是 **falsy** 而非严格 false。
    //   判据按「if 里为假」断言（执行层是 `if (门) {...}`，null 与 false 行为一致）。
    ok(!gate,
      'D4c ⇒ 默认副本**不进** orbital 插值：duration 对它不是「插值时长」，「首尾插值时段」不适用（≡ 结构必然）',
      JSON.stringify({ gate, cutHasEndPose }));
  }

  // ════════════════ D5 三条通道可达且形态互异 ════════════════
  {
    // ① 静态（默认）
    const s = build();
    const evStatic = camEvents(s.p.buildMacro()).find(e => e.action.copyOf === s.copy.copyOf);

    // ② 插值：给副本显式设终点机位
    const i = build();
    const wr = i.p.setCameraParam(i.copy.id, 'azimuthEnd', 45);
    ok(wr && i.copy.azimuthEnd === 45, 'D5a 副本可写 azimuthEnd（插值通道入口存在）', JSON.stringify([wr, i.copy.azimuthEnd]));
    const evInterp = camEvents(i.p.buildMacro()).find(e => e.action.copyOf === i.copy.copyOf);
    ok(evInterp && evInterp.action.azimuthEnd === 45 && evInterp.action.isMovement === true,
      'D5b 插值通道：事件带 azEnd + isMovement ⇒ 门成立',
      JSON.stringify({ az: evInterp && evInterp.action.azimuthEnd, im: evInterp && evInterp.action.isMovement }));
    ok(evInterp && evInterp.action.duration === 0,
      'D5c 插值通道的时长 = 副本自身 duration（0=瞬时；显式 0 被尊重，不静默放大成 1.2）',
      JSON.stringify(evInterp && evInterp.action.duration));

    // ③ 跟随：给副本设 relation=follows
    const f = build();
    const wr2 = f.p.setCameraParam(f.copy.id, 'relation', 'follows');
    ok(wr2 && f.copy.relation === 'follows', 'D5d 副本可写 relation=follows（跟随通道入口存在）', JSON.stringify([wr2, f.copy.relation]));
    const evFollow = camEvents(f.p.buildMacro()).find(e => e.action.copyOf === f.copy.copyOf);
    ok(evFollow && evFollow.action.relation === 'follows',
      'D5e 跟随通道：事件带 relation=follows', JSON.stringify(evFollow && evFollow.action.relation));

    // 形态互异：三种事件不得逐字节相同，否则「三条通道」只是文档说法
    const sig = (e) => JSON.stringify(e && e.action);
    ok(sig(evStatic) !== sig(evInterp) && sig(evStatic) !== sig(evFollow) && sig(evInterp) !== sig(evFollow),
      'D5f 三通道事件载荷两两互异', JSON.stringify({ s: !!evStatic, i: !!evInterp, f: !!evFollow }));
  }

  console.log('__P285_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures }, null, 2));
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('EXCEPTION', e); process.exit(2); });
