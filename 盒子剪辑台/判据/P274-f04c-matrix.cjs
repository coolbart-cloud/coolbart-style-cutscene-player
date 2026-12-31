/**
 * P274-f04c-matrix.cjs — 第274轮 F04c「字段 × 节点类型」护栏矩阵综合探针
 *
 * 背景：Q162 快照 problems[0]=F04c「给定点动作（type=pose）写 azimuthEnd 会被放行」。
 *   本探针覆盖矩阵的六个侧面 + 编译层实况复核：
 *     M1 结构：V5 锚点行未漂 / 表键集与 node-registry CAMERA_TYPES_8 同源 / 冻结
 *     M2 F04c 原型实例：pose 拒、walk 放、自由 cut 拒、isMovement=1 的自由 cut 放（条件格）
 *     M3 每类型死格抽样（E1/E2 取证格的护栏行为）
 *     M4 挂载专属死写（copyOf/lane/isMovement 在动作节点死、自由 cut 活）
 *     M5 旧行为兼容：无 ctx = 第248轮表 D 原样（二参调用零变化）
 *     M6 strip 三路径净化（setCameraParam / addCameraNode / importMacroLanguage 同源）
 *     M7 与表 D 的关系：rig 八键理由沿用 playback 实测原文
 *     M8 编译层实况复核：macroToTimeline 真编译，死字段确实不进 camera_* 事件（E1）
 *
 * 跑法（cd 到项目根）：
 *   node 判据/P274-f04c-matrix.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const GUARD_PATH = 'file:///' + path.join(ROOT, 'js/cam-param-guard.js').replace(/\\/g, '/');
const MACRO_PATH = 'file:///' + path.join(ROOT, 'js/macro-system.js').replace(/\\/g, '/');
const REG_PATH = 'file:///' + path.join(ROOT, 'js/node-registry.js').replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; failures.push(label + (extra ? '  → ' + extra : '')); console.log(`  FAIL ${label}${extra ? '  → ' + extra : ''}`); }
}
const noReason = (v, label) => ok(!v.ok && v.code === 'type-dead', label, v.ok ? '竟放行' : `code=${v.code}`);
const yesReason = (v, label) => ok(v.ok, label, `被拒：${v.reason}`);
// copyOf 专用判定：N-04 裁决（cam-param-guard.js:57-58）——副本来源是归属引用（D-02），
// 刻意不进 48 键白名单 ⇒ 键级判定先行拒（code=unknown），类型级矩阵轮不到它。
const unknownKey = (v, label) => ok(!v.ok && v.code === 'unknown', label, v.ok ? '竟放行' : `code=${v.code}`);

(async () => {
  const G = await import(GUARD_PATH);
  const { checkCamParamForNode, stripDeadCameraKeys, stripRigDeadKeys, checkCamParamKey,
    TYPE_DEAD_FIELDS, END_POSE_KEYS, CAMERA_UNIVERSAL_FIELDS, CAMERA_BASIC_KEYS, RIG_REJECTED_KEYS } = G;
  const M = await import(MACRO_PATH);
  const R = await import(REG_PATH);

  // ============ M1 结构与同源 ============
  console.log('M1 结构：V5 锚点 / 类型注册表同源 / 冻结');
  const guardSrc = fs.readFileSync(path.join(ROOT, 'js/cam-param-guard.js'), 'utf8');
  // ★ 第7轮（rule 8）：原为「按数组下标锚定第 144 行」—— 判别对象是行号。
  //   插一行注释即红、真改签名留在原行反而绿。改为「符号 + 内容集合」：
  //   全文搜 checkCamParamKey 的 function 声明，断言恰 1 处且形状正确。
  const sigRe = /^\s*export function checkCamParamKey\(key\) \{\s*$/gm;
  const sigHits = guardSrc.match(sigRe) || [];
  ok(sigHits.length === 1,
    'M1a checkCamParamKey 签名恰 1 处（V5 锚点：符号级，不 pin 行号）',
    `命中 ${sigHits.length} 处`);
  // 键集合同源即可，两边各自按注册/定义序 ⇒ 排序后集合比较（首版写 JSON 逐位比较，
  // 顺序差异误报 FAIL，第274轮订正）
  ok([...Object.keys(TYPE_DEAD_FIELDS)].sort().join(',') === [...R.CAMERA_TYPE_KEYS].sort().join(','),
    'M1b TYPE_DEAD_FIELDS 键集 === node-registry CAMERA_TYPE_KEYS（同源；集合比较）',
    `guard=${Object.keys(TYPE_DEAD_FIELDS)} registry=${R.CAMERA_TYPE_KEYS}`);
  ok(Object.isFrozen(TYPE_DEAD_FIELDS) && Object.values(TYPE_DEAD_FIELDS).every(Object.isFrozen),
    'M1c TYPE_DEAD_FIELDS 及其每类型子表均已冻结');
  ok(JSON.stringify(END_POSE_KEYS) === JSON.stringify(['azimuthEnd', 'distanceEnd', 'elevationEnd']),
    'M1d END_POSE_KEYS 三键');
  ok(JSON.stringify(CAMERA_UNIVERSAL_FIELDS) === JSON.stringify(['lens', 'support', 'duration']),
    'M1e 全类型通用字段 = lens/support/duration');
  // 三个白名单外的不变量：矩阵不得放进任何活键
  // （group 用条件展开：类型表若缺 group，此处不抛错，让后续 group 断言把真实缺陷暴露完，
  //   防顺序执行里一次 TypeError 崩盘掩盖全部后续 FAIL——变异自检 V2 实测教训）
  const camFieldUniverse = new Set([...Object.keys(TYPE_DEAD_FIELDS.cut), ...Object.keys(TYPE_DEAD_FIELDS.shot),
    ...Object.keys(TYPE_DEAD_FIELDS.move), ...Object.keys(TYPE_DEAD_FIELDS.follow),
    ...Object.keys(TYPE_DEAD_FIELDS.orbit), ...Object.keys(TYPE_DEAD_FIELDS.rig),
    ...(TYPE_DEAD_FIELDS.group ? Object.keys(TYPE_DEAD_FIELDS.group) : []),
    ...Object.keys(TYPE_DEAD_FIELDS.converge)]);
  ok(!CAMERA_UNIVERSAL_FIELDS.some(k => camFieldUniverse.has(k)),
    'M1f 通用字段（lens/support/duration）不出现在任何死写表');

  // ============ M2 F04c 原型实例（快照原文：type=pose 写 azimuthEnd） ============
  console.log('M2 F04c 原型：定点动作 azimuthEnd / 移动动作 azimuthEnd / 自由 cut / 条件格');
  noReason(checkCamParamForNode('azimuthEnd', { type: 'pose' }, { movement: false }),
    'M2a pose 动作节点写 azimuthEnd 被拒（F04c 原型）');
  noReason(checkCamParamForNode('distanceEnd', { type: 'attack' }, { movement: false }),
    'M2b 非移动动作节点写 distanceEnd 被拒');
  yesReason(checkCamParamForNode('azimuthEnd', { type: 'walk' }, { movement: true }),
    'M2c walk 移动类挂载镜头写 azimuthEnd 放行（orbitalFollow 真消费者）');
  yesReason(checkCamParamForNode('azimuthEnd', { type: 'run' }, { movement: true }),
    'M2d run 移动类放行');
  noReason(checkCamParamForNode('azimuthEnd', { type: 'cut' }, { movement: false }),
    'M2e 自由 cut 镜头写 azimuthEnd 被拒（buildMacro 不给自由镜头打 isMovement）');
  yesReason(checkCamParamForNode('azimuthEnd', { type: 'cut', isMovement: true }, { movement: true }),
    'M2f 导入 isMovement=1 的自由 cut 保留终态机位（条件格尊重导入口径）');
  noReason(checkCamParamForNode('elevationEnd', { type: 'shot' }, { movement: false }),
    'M2g 自由 shot 写 elevationEnd 被拒');
  // 终点三键的拒答必须点名「消费者」而非泛泛「未知字段」
  const v2a = checkCamParamForNode('azimuthEnd', { type: 'pose' }, { movement: false });
  ok(/orbitalFollow/.test(v2a.reason) && /无执行层消费者/.test(v2a.reason),
    'M2h 拒答理由点名 orbitalFollow 消费者证据', v2a.reason);
  // ★ N-04 裁决（cam-param-guard.js:57-58）：copyOf「副本来源」是归属引用（D-02），
  //   刻意不进 48 键白名单 ⇒ 键级判定先行拒（code=unknown），类型级矩阵轮不到它。
  //   M3/M4 各分组里的 copyOf 断言按此口径改为 unknownKey（首版按 type-dead 预期，
  //   实测 code=unknown ⇒ 第274轮订正：这是设计裁决不是矩阵漏格）。
  unknownKey(checkCamParamForNode('copyOf', { type: 'cut' }, { movement: false }),
    'M2i 自由 cut 写 copyOf ⇒ unknown（N-04：白名单外归属引用）');
  unknownKey(checkCamParamForNode('copyOf', { type: 'move' }, { movement: false }),
    'M2j move 写 copyOf ⇒ unknown（N-04 同口径，与 cut 无差异）');
  unknownKey(checkCamParamForNode('copyOf', { type: 'pose' }, { movement: false }),
    'M2k 动作节点写 copyOf ⇒ unknown（白名单外先于一切类型判定）');

  // ============ M3 每类型死格抽样 ============
  console.log('M3 每类型死格抽样（E1/E2 取证格）');
  // move：★ 第33轮·工单B 后活键 to/lookAt/subject/anchor/duration/lens/support；
  //   死 az 族/景别族/rig/easing/relation/环绕几何（anchor 从死格移入活格：
  //   `move subject=A anchor=head` ⇒ 终点看向 A 头部，执行层 cinematic.js case 'camera_move' 消费）
  //   （copyOf 按 N-04 口径不在此列——白名单外 unknown 先拒，见 M2i~M2k）
  for (const k of ['azimuth', 'distance', 'elevation', 'azimuthEnd', 'elevationEnd', 'launchAz', 'easing', 'relation', 'rig', 'rigParams', 'shotType', 'view', 'center', 'radius', 'height', 'startAngle', 'offset', 'lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'move' }, { movement: false }), `M3 move.${k} 拒`);
  }
  for (const k of ['to', 'lookAt', 'anchor', ...CAMERA_UNIVERSAL_FIELDS]) {
    yesReason(checkCamParamForNode(k, { type: 'move' }, { movement: false }), `M3 move.${k} 放`);
  }
  // follow：★ 工单B 后活键 target/offset/anchor/duration/lens/support（每帧看向目标锚点部位）
  for (const k of ['azimuth', 'easing', 'relation', 'rig', 'shotType', 'to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'follow' }, { movement: false }), `M3 follow.${k} 拒`);
  }
  for (const k of ['target', 'offset', 'anchor', ...CAMERA_UNIVERSAL_FIELDS]) {
    yesReason(checkCamParamForNode(k, { type: 'follow' }, { movement: false }), `M3 follow.${k} 放`);
  }
  // orbit：★ 工单B 后活键 center/radius/height/startAngle/subject/anchor/to(兜底)/offset(兜底)/duration/lens/support
  //   （`orbit subject=A anchor=head` ⇒ 每帧环绕中心 = A 头部，cinematic.js orbit 分支消费）
  for (const k of ['azimuth', 'elevation', 'azimuthEnd', 'launchAzEnd', 'easing', 'relation', 'rig', 'shotType', 'lookAt', 'heightBias', 'lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'orbit' }, { movement: false }), `M3 orbit.${k} 拒`);
  }
  for (const k of ['center', 'radius', 'height', 'startAngle', 'to', 'offset', 'anchor', ...CAMERA_UNIVERSAL_FIELDS]) {
    yesReason(checkCamParamForNode(k, { type: 'orbit' }, { movement: false }), `M3 orbit.${k} 放`);
  }
  // rig：表 D 八键 + 本批 16 键
  for (const k of Object.keys(RIG_REJECTED_KEYS)) {
    noReason(checkCamParamForNode(k, { type: 'rig' }, { movement: false }), `M3 rig.${k} 拒（表 D 八键）`);
  }
  for (const k of ['shotType', 'over', 'view', 'relation', 'easing', 'to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'offset', 'heightBias', 'lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'rig' }, { movement: false }), `M3 rig.${k} 拒（本批新增）`);
  }
  for (const k of ['rig', 'rigParams', 'subject', 'anchor', 'duration', 'lens', 'support']) {
    yesReason(checkCamParamForNode(k, { type: 'rig' }, { movement: false }), `M3 rig.${k} 放`);
  }
  // converge：★ 工单B 后活键 group/subjects/radius/subject/anchor(单角色退化分支)/
  //   heightBias/duration/easing/lens/support（cinematic.js case 'camera_converge' 消费）
  for (const k of ['azimuth', 'distance', 'elevation', ...END_POSE_KEYS, 'launchAz', 'relation', 'rig', 'rigParams', 'shotType', 'over', 'view', 'to', 'lookAt', 'center', 'height', 'startAngle', 'offset', 'lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'converge' }, { movement: false }), `M3 converge.${k} 拒`);
  }
  for (const k of ['group', 'subjects', 'radius', 'subject', 'anchor', 'heightBias', 'duration', 'easing', 'lens', 'support']) {
    yesReason(checkCamParamForNode(k, { type: 'converge' }, { movement: false }), `M3 converge.${k} 放`);
  }
  // group：与 converge 编译成同一 camera_converge 事件、同一 handler
  //   （macro-system.js:1684 `cam.type === 'group' || cam.type === 'converge'` 同分支）
  //   ⇒ 死写表与 converge 逐键一致（第274轮 M1b 首测实测 registry 8 类型含 group ⇒ 补列）。
  for (const k of Object.keys(TYPE_DEAD_FIELDS.converge).filter(k => k !== 'copyOf')) {
    noReason(checkCamParamForNode(k, { type: 'group' }, { movement: false }), `M3 group.${k} 拒`);
  }
  for (const k of ['group', 'subjects', 'radius', 'subject', 'heightBias', 'duration', 'easing', 'lens', 'support']) {
    yesReason(checkCamParamForNode(k, { type: 'group' }, { movement: false }), `M3 group.${k} 放`);
  }
  ok(!!TYPE_DEAD_FIELDS.group
     && [...Object.keys(TYPE_DEAD_FIELDS.group)].sort().join(',') === [...Object.keys(TYPE_DEAD_FIELDS.converge)].sort().join(','),
    'M3 group 死写表与 converge 逐键一致（同事件同 handler：macro-system.js:1684）');
  // cut/shot：az 族/launchAz 族活；*End/easing/to/他族几何死；lane 在 cut 活（copyOf 按 N-04 不测类型格）
  for (const k of ['azimuth', 'distance', 'elevation', 'launchAz', 'launchAzEnd', 'shotType', 'over', 'view', 'anchor', 'relation', 'rig', 'rigParams', 'subject', 'duration', 'lens', 'support', 'lane', 'isMovement']) {
    yesReason(checkCamParamForNode(k, { type: 'cut' }, { movement: false }), `M3 cut.${k} 放`);
  }
  for (const k of [...END_POSE_KEYS, 'easing', 'to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'offset', 'heightBias']) {
    noReason(checkCamParamForNode(k, { type: 'cut' }, { movement: false }), `M3 cut.${k} 拒`);
  }
  for (const k of ['shotType', 'over', 'view', 'anchor', 'relation', 'rig', 'rigParams', 'subject', 'duration', 'lens', 'support', 'azimuth', 'launchAzEnd']) {
    yesReason(checkCamParamForNode(k, { type: 'shot' }, { movement: false }), `M3 shot.${k} 放`);
  }
  for (const k of ['azimuthEnd', 'elevationEnd', 'easing', 'to', 'center', 'lane']) {
    noReason(checkCamParamForNode(k, { type: 'shot' }, { movement: false }), `M3 shot.${k} 拒`);
  }

  // ============ M4 挂载专属死写 ============
  console.log('M4 挂载专属死写（动作节点 vs 自由 cut）');
  // copyOf 在挂载节点同为 unknown（N-04 白名单外先于一切类型判定）—— 见 M2i~M2k
  for (const k of ['lane', 'isMovement']) {
    noReason(checkCamParamForNode(k, { type: 'pose' }, { movement: false }), `M4 动作节点.${k} 拒（挂载路径死）`);
    yesReason(checkCamParamForNode(k, { type: 'cut' }, { movement: false }), `M4 自由cut.${k} 放（camera_cut 携带）`);
  }
  const v4 = checkCamParamForNode('isMovement', { type: 'walk' }, { movement: true });
  noReason(v4, 'M4 walk 动作节点.isMovement 拒（buildMacro 按类型重算覆盖）');

  // ============ M5 旧行为兼容（无 ctx） ============
  console.log('M5 旧行为兼容：二参调用 = 第248轮表 D 原样');
  const v5a = checkCamParamForNode('azimuth', { type: 'rig' });
  ok(!v5a.ok && v5a.code === 'rig-dead', 'M5a 无 ctx + rig + azimuth ⇒ rig-dead（表 D 原语义）', `code=${v5a.code}`);
  const v5b = checkCamParamForNode('azimuth', { type: 'move' });
  ok(v5b.ok, 'M5b 无 ctx + move + azimuth ⇒ 放行（旧行为不矩阵化，逐字兼容）', v5b.reason);
  const v5c = checkCamParamForNode('azimuthEnd', { type: 'pose' });
  ok(v5c.ok, 'M5c 无 ctx + pose + azimuthEnd ⇒ 放行（旧行为；矩阵化只在传 ctx 后生效）');
  ok(checkCamParamKey('distanc').code === 'unknown' && /distance/.test(checkCamParamKey('distanc').suggestion || ''),
    'M5d 键级判定未受影响（近似提示仍在）');

  // ============ M6 strip 三路径 ============
  console.log('M6 strip 净化（三条写路径同源）');
  const nRig = { type: 'rig', azimuth: 1, elevation: 2, azimuthEnd: 3, launchAz: 4, shotType: 'M', relation: 'observes', easing: 'x', rig: 'dolly_in', lens: 'natural_35mm', duration: 2 };
  stripDeadCameraKeys(nRig, { movement: false });
  ok(!('azimuth' in nRig) && !('elevationEnd' in nRig) && !('launchAz' in nRig) && !('shotType' in nRig) && !('relation' in nRig) && !('easing' in nRig),
    'M6a rig 节点：表 D 八键 + 本批 16 键全摘');
  ok(nRig.rig === 'dolly_in' && nRig.lens === 'natural_35mm' && nRig.duration === 2,
    'M6b rig 节点：活键（rig/lens/duration）保留');
  const nCut = { type: 'cut', azimuthEnd: 1.2, elevationEnd: 0.3, easing: 'linear', to: [1, 2, 3], azimuth: 0.5, copyOf: 'c1', lane: 2 };
  stripDeadCameraKeys(nCut, { movement: false });
  ok(!('azimuthEnd' in nCut) && !('elevationEnd' in nCut) && !('easing' in nCut) && !('to' in nCut),
    'M6c 自由 cut：死字段（*End/easing/to）摘除');
  ok(nCut.azimuth === 0.5 && nCut.copyOf === 'c1' && nCut.lane === 2,
    'M6d 自由 cut：活字段（azimuth/copyOf/lane）保留');
  const nWalk = { type: 'walk', azimuthEnd: 1.2, azimuth: 0.5, shotType: 'M' };
  stripDeadCameraKeys(nWalk, { movement: true });
  ok(nWalk.azimuthEnd === 1.2 && nWalk.azimuth === 0.5 && nWalk.shotType === 'M',
    'M6e walk 挂载镜头：终态机位保留（movement 条件格）');
  const nPose = { type: 'pose', azimuthEnd: 1.2, azimuth: 0.5, shotType: 'M', copyOf: 'c1' };
  stripDeadCameraKeys(nPose, { movement: false });
  ok(!('azimuthEnd' in nPose) && !('copyOf' in nPose) && nPose.azimuth === 0.5 && nPose.shotType === 'M',
    'M6f pose 挂载镜头：终态机位 + 挂载专属死写摘除，活字段保留');
  const nImpCut = { type: 'cut', isMovement: true, azimuthEnd: 1.2 };
  stripDeadCameraKeys(nImpCut, { movement: true });
  ok(nImpCut.azimuthEnd === 1.2, 'M6g 导入 isMovement=1 的自由 cut：终态机位保留');
  const nCompat = { type: 'move', azimuth: 1 };
  stripRigDeadKeys(nCompat);
  ok(nCompat.azimuth === 1, 'M6h stripRigDeadKeys 兼容壳：非 rig 节点不动（旧行为）');
  const nCompat2 = { type: 'rig', azimuth: 1 };
  stripRigDeadKeys(nCompat2);
  ok(!('azimuth' in nCompat2), 'M6i stripRigDeadKeys 兼容壳：rig 节点仍摘表 D 八键');

  // ============ M7 与表 D 关系 ============
  console.log('M7 表 D/E 关系');
  const allRigDead = Object.keys(TYPE_DEAD_FIELDS.rig);
  ok(Object.keys(RIG_REJECTED_KEYS).every(k => allRigDead.includes(k)),
    'M7a rig 死写表 ⊇ 表 D 八键（不丢既有防线）');
  ok(TYPE_DEAD_FIELDS.rig.azimuth === RIG_REJECTED_KEYS.azimuth,
    'M7b rig.azimuth 理由沿用表 D 的 playback 实测原文（未重写）');

  // ============ M8 编译层实况复核（E1） ============
  console.log('M8 编译层实况：macroToTimeline 真编译，死字段不进 camera_* 事件');
  const macroOf = (lines) => M.parseMacroLanguage(`[场景]\ntype=castle\n\n[镜头]\n${lines}\n\n[人物A]\nskin=hero pos=-3,15,0\n\n[人物B]\nskin=guard pos=3,15,0\n`);
  // move：text 里塞死字段（az=/elev=/rig=/easing=/relation=），编译后事件不得携带
  const mMacro = macroOf('0: move to=5,15,5 az=1.0 dist=10 elev=0.2 rig=dolly_in easing=linear relation=observes shotType=M dur=2');
  const mEv = M.macroToTimeline(mMacro).filter(e => e.action.type === 'camera_move');
  ok(mEv.length === 1, 'M8a move 编译出 camera_move');
  const mKeys = Object.keys(mEv[0].action);
  // ★ relation 是「E1 事件携带但 E2 handler 无读点」型死写：macro-system.js:1502 确实把
  //   relation 搬进 camera_move 事件（「全类型通用」注释），但 cinematic.js:1697-1727 的
  //   case 'camera_move' 只读 to/lookAt/duration/easing/lens/support，L1715 原文注释
  //   「relation 仅 shot/cut 生效」⇒ 拒写 move.relation 依据是 E2 读点，不是 E1 键集。
  //   首版按「事件无 relation」断言 ⇒ 实测事件带 ⇒ 订正为分层断言（第274轮）。
  ok(!mKeys.some(k => ['azimuth', 'distance', 'elevation', 'rig', 'easing', 'shotType'].includes(k))
     && mKeys.includes('relation'),
    'M8b camera_move 事件无 az/dist/elev/rig/easing/shotType；relation 属事件携带但 handler 无读点（cinematic.js:1715「relation 仅 shot/cut 生效」）', `实际键：${mKeys}`);
  ok(mKeys.includes('to') && mKeys.includes('lookAt') && mKeys.includes('lens'),
    'M8c camera_move 事件仍带 to/lookAt/lens（活键未误伤）');
  // follow：az 死
  const fMacro = macroOf('0: follow target=A offset=1,2,3 az=0.5 elevation=0.1 dur=2');
  const fEv = M.macroToTimeline(fMacro).filter(e => e.action.type === 'camera_follow');
  const fKeys = Object.keys(fEv[0].action);
  ok(!fKeys.some(k => CAMERA_BASIC_KEYS.includes(k)),
    'M8d camera_follow 事件无 az/dist/elev', `实际键：${fKeys}`);
  // cut：easing 死（事件无 easing），azimuth 活
  const cMacro = macroOf('0: cut shot=M subject=A az=0.5 dist=8 elev=0.1 easing=linear dur=1');
  const cEv = M.macroToTimeline(cMacro).filter(e => e.action.type === 'camera_cut');
  const cKeys = Object.keys(cEv[0].action);
  ok(cKeys.includes('azimuth') && cKeys.includes('distance') && cKeys.includes('elevation'),
    'M8e camera_cut 事件带 azimuth/distance/elevation（cut 活键）');
  ok(!cKeys.includes('easing'), 'M8f camera_cut 事件无 easing（cut 死格：读点恒 undefined）', `实际键：${cKeys}`);
  // converge：easing 活
  const gMacro = macroOf('0: converge group=A,B radius=10 easing=linear dur=2');
  const gEv = M.macroToTimeline(gMacro).filter(e => e.action.type === 'camera_converge');
  ok(gEv[0].action.easing === 'linear', 'M8g camera_converge 事件带 easing（汇流族唯一消费者）');
  // rig：表 D 八键编译层同样不携带（P248 同款复核）
  const rMacro = macroOf('0: rig rig=dolly_in subject=A az=1.0 dist=5 elev=0.3 dur=2');
  const rEv = M.macroToTimeline(rMacro).filter(e => e.action.type === 'camera_rig');
  const rKeys = Object.keys(rEv[0].action);
  ok(!rKeys.some(k => CAMERA_BASIC_KEYS.includes(k)),
    'M8h camera_rig 事件无 az/dist/elev（表 D 编译层复核）', `实际键：${rKeys}`);
  // 编译层的 target warn（S2 轮 L5）与矩阵互不干扰
  const warns = [];
  const origWarn = console.warn; console.warn = (...a) => warns.push(String(a[0]));
  M.macroToTimeline(macroOf('0: cut target=A'));
  console.warn = origWarn;
  ok(warns.some(w => /target= 只允许出现在 follow/.test(w)),
    'M8i cut 的 target= 仍走 S2 轮 L5 warn（矩阵未吞没既有通道）');

  console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
  if (fail) { console.log('失败项：'); failures.forEach(f => console.log('  · ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
