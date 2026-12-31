/**
 * P242B2-contract — B2 批次七段契约验收（第246轮·第243轮组合机位）
 *
 * 七段（比"五段"多的两段静默失败点见记忆库原则一）：
 *   ① addCameraNode schema（copyOf/lane 落节点）
 *   ② buildMacro entry 透传
 *   ③ macroToLanguage 宏行渲染
 *   ④ parseCameraLine 宏行解析（含越界值不静默错值）
 *   ⑤ importMacroLanguage 落节点（copyOf 经 nodeIdMap 重映射，与 attachTo 同款）
 *   ⑥ —— N-05 裁决取消：lane 不进事件层（执行层零消费者）——
 *   ⑦ cam-param-guard 白名单：lane 放行 / copyOf 拒写（N-04）
 *   ⑧ 契约登记由 r244-contract-keys-probe.mjs + r217-contract-guard.mjs 单独承担
 *
 * 纯 Node：cut-player.js / macro-system.js 均可直接 import（无需浏览器）。
 *   构造器只读 container.clientWidth/Height ⇒ 传 { clientWidth, clientHeight } 即可。
 * 铁律：只读 + 内存操作，不写任何业务文件；输出必须落 .out。
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const F = (p) => 'file:///' + path.join(ROOT, p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; }
  else { fail++; failures.push(label + (extra !== undefined ? '  →  ' + extra : '')); }
};

(async () => {
  const { CutPlayer } = await import(F('js/cut-player.js'));
  const { macroToLanguage, parseMacroLanguage } = await import(F('js/macro-system.js'));
  // 测试替身：_init() 只建 WebGLRenderer/场景/相机（:341-…），与七段契约（纯数据函数：
  // addTrack/addNode/addCameraNode/buildMacro/importMacroLanguage/setCameraParam）无关。
  // 覆盖的是**探针侧**的初始化，不是被测代码的任何一段 ⇒ 不掩盖被测对象。
  CutPlayer.prototype._init = function () {};
  const mkPlayer = () => new CutPlayer({ clientWidth: 800, clientHeight: 500 });

  // ============ ① schema：addCameraNode 落键 ============
  // 注意 referent：copyOf 指向**动作节点** id（跟 attachTo 同一空间，过 nodeIdMap 重映射），
  // 不是轨道/角色 id（subject= 才是角色轨 id）。这是文档 §6.5 的设计。
  const p = mkPlayer();
  const tA = p.addTrack('hero', [0, 15, 0]);
  const actNode = p.addNode(tA.id, { type: 'wave', duration: 10 }, 0);
  const cam = p.addCameraNode({
    type: 'cut', shotType: 'WIDE', subject: tA.id, duration: 0,
    copyOf: actNode.id, lane: 2,
  }, 0);
  ok(cam.copyOf === actNode.id, 'S1 ① schema: node.copyOf 落键', String(cam.copyOf));
  ok(cam.lane === 2, 'S1 ① schema: node.lane 落键（数值而非字符串）', JSON.stringify(cam.lane));
  // lane=0 显式落键（0 与缺省等价但如实记录）
  const cam0 = p.addCameraNode({ type: 'cut', shotType: 'MEDIUM', subject: tA.id, duration: 0, lane: 0 }, 3);
  ok(cam0.lane === 0, 'S1 ① schema: lane=0 显式落键', JSON.stringify(cam0.lane));
  ok(cam0.copyOf === undefined, 'S1 ① schema: 无 copyOf 时不落键（稀疏）');

  // ============ ② buildMacro entry 透传 ============
  const macro = p.buildMacro();
  const entry = macro.camera.find(e => e.copyOf);
  ok(!!entry, 'S2 ② buildMacro: entry 含 copyOf');
  ok(entry && entry.copyOf === actNode.id, 'S2 ② buildMacro: entry.copyOf 透传', String(entry && entry.copyOf));
  ok(entry && entry.lane === 2, 'S2 ② buildMacro: entry.lane 透传', String(entry && entry.lane));
  // lane=0 的节点不落 entry.lane（0 与缺省等价 ⇒ 老工程逐字节不变）
  const entry0 = macro.camera.find(e => e.shotType === 'MEDIUM');
  ok(entry0 && entry0.lane === undefined, 'S2 ② buildMacro: lane=0 不进 entry（>0 门控）', JSON.stringify(entry0 && entry0.lane));

  // ============ ③ macroToLanguage 渲染 ============
  const text = macroToLanguage(macro);
  const camLine = text.split('\n').find(l => l.includes('copyOf='));
  ok(!!camLine, 'S3 ③ 渲染: 文本含 copyOf 行');
  ok(camLine && camLine.includes(' copyOf=' + actNode.id), 'S3 ③ 渲染: copyOf 值正确', camLine);
  ok(camLine && camLine.includes(' lane=2'), 'S3 ③ 渲染: lane=2 输出', camLine);

  // ============ ④ parseCameraLine 解析 ============
  const back = parseMacroLanguage(text);
  const backCam = back.camera.find(c => c.copyOf);
  ok(!!backCam, 'S4 ④ 解析: copyOf 读回');
  ok(backCam && backCam.lane === 2, 'S4 ④ 解析: lane=2 读回', JSON.stringify(backCam && backCam.lane));
  // NG-15：lane=10 必须显式为 10 而不是静默变 1 ⇒ 越界不落字段
  const HEAD = '[场景]\ntype=plains\n\n[镜头]\n';
  const t10 = parseMacroLanguage(HEAD + '0: cut copyOf=A lane=10\n').camera[0];
  ok(t10.lane === undefined, 'S4 ④ 解析: lane=10 不落字段（不静默变 1）', JSON.stringify(t10.lane));
  ok(t10.copyOf === 'A', 'S4 ④ 解析: 同行 copyOf 不受 lane 越界影响');
  const t0 = parseMacroLanguage(HEAD + '0: cut copyOf=A lane=0\n').camera[0];
  ok(t0.lane === undefined, 'S4 ④ 解析: lane=0 不落字段');
  const t5 = parseMacroLanguage(HEAD + '0: cut copyOf=A lane=5\n').camera[0];
  ok(t5.lane === undefined, 'S4 ④ 解析: lane=5（越界）不落字段');
  const tneg = parseMacroLanguage(HEAD + '0: cut copyOf=A lane=-1\n').camera[0];
  ok(tneg.lane === undefined, 'S4 ④ 解析: lane=-1（负值）不落字段');
  const t4 = parseMacroLanguage(HEAD + '0: cut copyOf=A lane=4\n').camera[0];
  ok(t4.lane === 4, 'S4 ④ 解析: lane=4（边界合法值）落字段', JSON.stringify(t4.lane));
  // copyOf 值域 [\w-]+：带连字符的节点 id 也能读回
  const th = parseMacroLanguage(HEAD + '0: cut copyOf=n-123-ab\n').camera[0];
  ok(th.copyOf === 'n-123-ab', 'S4 ④ 解析: copyOf 允许连字符 id', String(th.copyOf));

  // ============ ⑤ importMacroLanguage 落节点 + 重映射 ============
  const p2 = mkPlayer();
  p2.importMacroLanguage(text);
  const impCam = p2.cameraTrack.nodes.find(n => n.copyOf);
  ok(!!impCam, 'S5 ⑤ 导入: 节点含 copyOf');
  const newAct = (p2.tracks[0] && p2.tracks[0].nodes[0]) || null;
  ok(!!newAct, 'S5 ⑤ 导入: 新工程存在来源动作节点');
  // nid= 稳定性：buildMacro 带出 nodeId（cut-player.js:2139）⇒ 往返后动作 id 不变
  ok(newAct && newAct.id === actNode.id, 'S5 ⑤ 导入: 动作节点 id 经 nid= 往返稳定',
    'orig=' + actNode.id + ' new=' + (newAct && newAct.id));
  ok(impCam && newAct && impCam.copyOf === newAct.id,
    'S5 ⑤ 导入: copyOf 指向新工程动作节点 id（nodeIdMap 重映射，非孤儿）',
    'copyOf=' + (impCam && impCam.copyOf) + ' newAct.id=' + (newAct && newAct.id));
  ok(impCam && impCam.lane === 2, 'S5 ⑤ 导入: lane 落节点', JSON.stringify(impCam && impCam.lane));
  // 兜底语义留证：copyOf 指向不存在的动作 id 时，与 attachTo 同款保留原值（不洗成 null），
  // 由 B3 的 evaluateCopyValidity 判失效 ⇒ 这里只登记「不静默改写」这一半。
  const staleText = HEAD + '0: cut copyOf=NOPE lane=1\n';
  const p2b = mkPlayer();
  p2b.importMacroLanguage(staleText);
  const staleCam = p2b.cameraTrack.nodes.find(n => n.copyOf);
  ok(staleCam && staleCam.copyOf === 'NOPE', 'S5 ⑤ 导入: copyOf 悬空引用保留原值（与 attachTo 同款兜底）',
    String(staleCam && staleCam.copyOf));
  // 反向：不含 copyOf 的老文本导入后节点无 copyOf/lane（零新增字段）
  // macroToLanguage 末尾有一个空行元素 ⇒ join 后带尾部 '\n'（既有行为，非本次改动）
  const oldText = '[场景]\ntype=plains\n\n[镜头]\n0: cut shot=WIDE subject=A\n1: move to=3,15,3\n';
  const p3 = mkPlayer();
  p3.importMacroLanguage(oldText);
  const oldNode = p3.cameraTrack.nodes[0];
  ok(oldNode && oldNode.copyOf === undefined && oldNode.lane === undefined,
    'S5 ⑤ 导入: 老文本导入后无 copyOf/lane（零新增）');

  // ============ ⑦ 护栏：lane 放行 / copyOf 拒写 ============
  // 健壮性：impCam 缺失（上游段被变异删除）时如实记红并跳过，不让探针崩溃——
  // 变异自检要求「断言红」，不是「探针崩」。
  if (!impCam) {
    ok(false, 'S6 ⑦ 护栏: impCam 缺失（上游 ⑤ 段红，本段跳过）');
  } else {
    const wr = p2.setCameraParam(impCam.id, 'lane', 3);
    ok(wr !== null, 'S6 ⑦ 护栏: setCameraParam(lane,3) 放行', String(wr));
    ok(impCam.lane === 3, 'S6 ⑦ 护栏: lane 写入生效', JSON.stringify(impCam.lane));
    const wrCopy = p2.setCameraParam(impCam.id, 'copyOf', 'B');
    ok(wrCopy === null, 'S6 ⑦ 护栏: setCameraParam(copyOf) 拒写（N-04）', JSON.stringify(wrCopy));
    ok(impCam.copyOf !== 'B', 'S6 ⑦ 护栏: copyOf 未被改写');
  }

  // ============ 老工程宏文本往返逐字节不变 ============
  const oldBack = macroToLanguage(parseMacroLanguage(oldText));
  ok(oldBack === oldText, 'S7 老工程宏文本往返逐字节不变',
    JSON.stringify(oldBack) + ' vs ' + JSON.stringify(oldText));

  // ============ 含新键的宏文本往返 ============
  // ★ 2026-11-12 修订：v4 坐标哨兵归一化（macro-system.js:74 remapBodyCoord）把旧地面哨兵
  //   `pos y=15` 改写成贴地 `0`，**首次**往返因此不可能逐字节相等。实测确认这是设计内的一次性
  //   归一化、不是丢数据：y=3 等显式高度原样保留；0 不回写 15；第二次起逐字节稳定。
  //   原断言「逐字节不变」守的其实是「不漂移」，改守更准的三条：单向、只一次、真对象不丢。
  const newBack = macroToLanguage(parseMacroLanguage(text));
  const newBack2 = macroToLanguage(parseMacroLanguage(newBack));
  ok(newBack2 === newBack, 'S8 含 copyOf/lane 的宏文本二次往返逐字节不变（首次归一化后稳定）',
    JSON.stringify(newBack2) + ' vs ' + JSON.stringify(newBack));
  ok(/copyOf=n\d/.test(newBack) && /lane=2/.test(newBack),
    'S8a copyOf/lane 经往返仍在（本判据真对象）', (newBack.split('\n').find(l => l.includes('copyOf=')) || ''));
  ok(!/pos=[^ \n]*,15,/.test(newBack), 'S8b 贴地哨兵 0 不被写回旧哨兵 15');

  // ============ 汇总 ============
  // 结果标记：变异台架按标记切 JSON，不受 console.warn 前缀干扰
  console.log('__P242B2_RESULT__');
  console.log(JSON.stringify({
    pass, fail, failures,
    camLine: camLine || null,
  }, null, 2));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('EXCEPTION', e); process.exit(2); });
