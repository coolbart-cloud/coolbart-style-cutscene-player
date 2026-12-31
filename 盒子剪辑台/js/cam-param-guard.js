/**
 * cam-param-guard.js — 动作节点字段写入门（第 F04 轮）
 *
 * 存在理由：`CutPlayer.setCameraParam(nodeId, key, value)` 是**唯一通用写入口**
 * （UI 的镜头控件、发射角联动、建模卡、小地图全部走它），改前是裸的 `act[key] = value`
 * —— 任意 key 都「写成功」，CLI 批量下发指令时拼错字段名会静默无动作，用户无从察觉。
 *
 * 本模块把「能不能写」这件事从UI 层收敛成一份**纯函数**事实源：
 *  - 表 A拒绝：主键 / 派生镜像 / 无存储点字段（写了必丢或必伤）
 *  - 表 B 警告：会同时反向两个守门的字段（type）
 *  - 表 C 白名单：不在名单内的 key 一律拒绝，并给出编辑距离 1 的近似提示
 *
 * ★纯函数、零依赖：不 import 任何东西（不引 three / 不碰 DOM），
 *   因此可被 Node 直接 require 做单元测试，也可安全地被浏览器模块引用。
 */

// ============================================================
// 表 A：必须拒绝写入的字段（附拒绝理由，供 CLI 直接展示）
// ============================================================
export const REJECTED_KEYS = {
  id: '主键。改动后旧 id 立即失效，依赖边/挂载镜头/小地图等 6 处引用悬空且不报错。',
  nodeId: '主键的另一个名字（buildMacro 里 action.nodeId 是 node.id 的镜像）。改动同样导致引用悬空。',
  triggers: '派生镜像。真相源是 player.dependencies，且单写一个 key 信息不足——需要 from + to 两个 id 才能转写成依赖边。请改用 addDependency(from, to)。',
  category: '派生量。会被 buildMacro / replaceNodeWithMovement 按 isMovementType(node.type) 无条件重算覆盖，写了必丢。请改写 type。',
  speed: '节点级无存储点。buildMacro 里action.speed 是「折线长/duration」临时反推的产物，从不落回动作节点，写了必丢。',
  oneshot: '派生量。由动作类型 type 唯一确定（isOneShotMoveType(type)），执行层不读 action.oneshot，写了必丢。请改写 type。',
  animState: '派生量。执行层按 action.type 查 animStateMap（cinematic.js 一次性移动分支）重算，不读 action.animState，写了必丢。请改写 type。',
  characterId: '派生镜像。由所属 trackId 唯一确定（addNode / importMacroLanguage 均按所属 track 回填），action.characterId 全仓零消费，写了必丢。',
  transitionEasing: '死字段。addNode 与 importMacroLanguage 均写死 easeInOutCubic，action.transitionEasing 全仓零消费，写了必丢。',
  label: '派生显示字段。由 actionDef.label 派生（addNode），buildMacro / macroToLanguage 均不序列化，importMacroLanguage 导入时强制 label=type 覆盖，写了存盘必丢。',
};

// ============================================================
// 表 B：允许写入但必须警告的字段
// ============================================================
export const WARN_KEYS = {
  type: '翻转 type 会让 setNodePosition（仅非移动类生效）与 setNodePath（仅移动类生效）两个守门同时反向：'
      + '定点动作写 path 会被 setNodePath 拒、移动动作写 position 会被 setNodePosition 拒，且节点 position/path 语义不匹配。'
      + '若确实要换动作类型，请用 replaceNodeWithMovement(nodeId, def)。',
};

// ============================================================
// 表 C：白名单（三处权威来源的键之并集，见 F04-report.md 的推导过程）
// ============================================================

/** 来源①_snapshotCamFields（cut-player.js）产出的镜头字段清单*/
const FROM_SNAPSHOT = [
  // 第104轮 W2：anchorEnd 与 anchor 同族（cut/shot 同镜滑动终点），随快照/buildMacro 搬运。
  'shotType', 'anchor', 'anchorEnd', 'lens', 'support', 'relation', 'rig', 'rigParams',
  'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
  'launchAz', 'launchAzEnd', 'view', 'over',
  // ★ 第51轮·构图两量（`42` §5.1）。二者与 azimuth/distance 同级：都是 cut/shot 的取景输入，
  //   都由 _snapshotCamFields 搬进 buildMacro、由 camera_cut/camera_setup 事件携带、
  //   由 resolveShotPose / 执行层 fov 落点消费。
  'framex', 'fov',
  // ★ Wave2B·D4：handheld 抖动参数（support=handheld 的幅度/频率）。
  //   与 support 同属「器械承托」取景输入：由 macro 透传到 camera_* 事件、
  //   由 cinematic.js _applySupport handheld 分支消费。放 FROM_SNAPSHOT 而非
  //   FROM_ADDCAMERANODE（和 support/lens/relation 同族，不是 orbit 几何量）。
  'shakeAmp', 'shakeFreq',
];

/** 来源② addCameraNode / _applyCamFieldsToNode 的字段清单（含自由镜头专属几何量）*/
const FROM_ADDCAMERANODE = [
  'subject', 'group', 'subjects', 'radius', 'heightBias',
  'to', 'lookAt', 'center', 'height', 'startAngle', 'offset', 'easing',
  // ★ Wave2B·D19：orbit 有限角度 sweep 参数。与 startAngle/center/radius/height 同属
  //   orbit 几何量（自由镜头专属）。endAngle=弧度终点；revolutions=圈数（二选一，
  //   runtime 以 revolutions 优先）。都不写 = 原无限匀速转。
  'endAngle', 'revolutions',
  // ★ 第243轮·组合机位（第246轮 B2 施行）：lane 轨位 0~4。
  //   copyOf **刻意不进本表**（N-04 裁决）：副本来源是归属引用（D-02），
  //   换来源必须走 removeCopy + createCopy；若经 setCameraParam 可改，
  //   一条副本的来源会被静默改写。schema 侧照写（addCameraNode 的 camDef），
  //   F04-guard-test.cjs 7.2/7.5 已按同一裁决显式排除并留反向断言。
  'lane',
  // ★ Wave1A·B-P0 修复（2026-11-08）：配方识别元数据两个键。
  //   'recipe'     = 机位来自哪个组合配方（reverse/over_the_shoulder_push/...），批量导出命名用；
  //   'convergeId' = 该机位副本所属汇流组主节点 id，批量导出分组聚合用。
  //   二者是**纯节点元数据**（与 lane/copyOf 同级）：不参与机位几何、不进 camera_* 事件、
  //   不由执行层消费——消费者是客户端批量导出命名（cut-player.html recipeIdToChinese）
  //   与 sidecar JSON 归档。故**刻意不进 TYPE_DEAD_LISTS 死写矩阵**：它们在全部 8 类相机上
  //   都是「元数据槽」而非「取景输入」，在任一类型上写都不应被判死、也不应被 stripDeadCameraKeys
  //   在导入时剥掉（否则 importMacroLanguage 的往返拷回会被净化掉，B-P0-2 往返仍丢）。
  //   也**不进 FROM_SNAPSHOT**：它们不是 _snapshotCamFields 产出的取景快照字段。
  'recipe', 'convergeId',
];

/** 来源③ addNode（动作节点本体）与 macroToLanguage 能写出的键*/
const FROM_ADDNODE = [
  'type', 'time', 'duration', 'intensity', 'joints', 'transition',
  'blend', 'blend2d', 'facing', 'startFacing', 'endFacing',
  'variant', 'path', 'target', 'position', 'handProps',
  'attachTo', 'isMovement',
];

/** 来源④ 组级字段（buildMacro:2129 出口 / importMacroLanguage:2945 落点，仅 converge/group 门控）
 *  ★ 第52轮·组级半平面。为什么单列一张表而不并入来源①②③：
 *    ① _snapshotCamFields 不搬它（那是副本级相机字段的快照通道）；
 *    ② _applyCamFieldsToNode 也不碰它（同上，副本级）；
 *    ③ camera_cut/camera_setup 事件不携带它（cinematic.js 全文零 .side 读点）——
 *      它不是「随镜头事件走」的取景输入，而是**写在组节点上的不变量**：
 *      一场正反打的所有机位必须落在轴线同一侧，半平面翻转 = 改组，不是改副本。
 *    消费者：_groupHalfNormal（cut-player.js:3215）→ resolveShotPose 第 9 参 opts.halfNormal；
 *      computeConvergeGeometry（小地图几何三件套之一）→ 半平面暗色填充与 180° 规则判据。
 *    宏键名就是 side（side=left/right），与字段名同名——不像 fx↔framex 需要换名。 */
const FROM_GROUP = [
  'side',
];

export const CAM_NODE_FIELD_WHITELIST = Object.freeze([
  ...new Set([...FROM_SNAPSHOT, ...FROM_ADDCAMERANODE, ...FROM_ADDNODE, ...FROM_GROUP]),
]);

const WHITELIST_SET = new Set(CAM_NODE_FIELD_WHITELIST);

/** 合并并集里的全部键（含被表 A 拒绝的 10 个），仅用于报告/自检，不参与放行*/
export const CAM_NODE_FIELD_UNION = Object.freeze([
  ...new Set([...CAM_NODE_FIELD_WHITELIST, ...Object.keys(REJECTED_KEYS)]),
]);

// ============================================================
// 原型污染键：白名单天然不含，但显式列出以给出可读理由（而非"未知字段"）
// ★ 第7轮 export：判据 F04-guard-test 原有一份字面量副本，违反 rule 9 单一真源。
//   导出后判据 import 本表，新增原型污染键时只改一处。
// ============================================================
export const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// ============================================================
// 编辑距离（手写，不引第三方库）：用于「你是不是想写 xxx？」
// ============================================================

/**
 * 标准 Levenshtein 编辑距离。字符串都很短（<20），直接 DP 即可。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshtein(a, b) {
  const s = String(a), t = String(b);
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    const cur = new Array(t.length + 1);
    cur[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[t.length];
}

/**
 * 在白名单里找编辑距离 ≤1 的最接近键（大小写不敏感也算近邻）。
 * @param {string} key
 * @returns {string|null}
 */
export function suggestNearestKey(key) {
  if (typeof key !== 'string' || !key) return null;
  const lower = key.toLowerCase();
  let best = null, bestD = 2;// 只接受 ≤1
  for (const cand of CAM_NODE_FIELD_WHITELIST) {
    const d = Math.min(levenshtein(lower, cand.toLowerCase()), levenshtein(key, cand));
    if (d < bestD) { bestD = d; best = cand; if (d === 0) break; }
  }
  return bestD <= 1 ? best : null;
}

// ============================================================
// 门禁主体
// ============================================================

/**
 * 判定一次 setCameraParam 写请求是否放行。
 * @param {string} key 字段名
 * @returns {{ok: boolean, code: string, reason: string, suggestion: string|null, warning: string|null}}
 *   code: 'ok' | 'rejected' | 'proto' | 'unknown' | 'badkey'
 */
export function checkCamParamKey(key) {
  // 0) key 本身不是非空字符串 ⇒ 无法定位字段，直接拒
  if (typeof key !== 'string' || key === '') {
    return {
      ok: false, code: 'badkey', suggestion: null, warning: null,
      reason: `字段名非法（收到 ${JSON.stringify(key)}）。字段名必须是非空字符串。`,
    };
  }
  // 1) 原型污染键：act['__proto__'] = v 会改掉这个动作节点的原型（act 是普通对象字面量），
  //    后果是该节点后续所有属性查找都被污染，且不抛错。
  if (PROTO_KEYS.has(key)) {
    return {
      ok: false, code: 'proto', suggestion: null, warning: null,
      reason: `原型污染键「${key}」被拒绝：写入会改写动作节点的原型链（act 是普通对象），`
            + '导致该节点后续所有属性查找被污染且不报错。',
    };
  }
  // 2) 表 A：语义上禁止写入的字段
  if (Object.prototype.hasOwnProperty.call(REJECTED_KEYS, key)) {
    return {
      ok: false, code: 'rejected', suggestion: null, warning: null,
      reason: `字段「${key}」不可写：${REJECTED_KEYS[key]}`,
    };
  }
  // 3) 表 C：白名单外 ⇒ 未知字段（附近似提示）
  if (!WHITELIST_SET.has(key)) {
    const near = suggestNearestKey(key);
    let reason = `未知字段「${key}」：不在动作节点可写字段白名单内，已拒绝写入。`
      + `（合法字段共 ${CAM_NODE_FIELD_WHITELIST.length} 个）`;
    if (near) reason += ` 你是不是想写 ${near}？`;
    return { ok: false, code: 'unknown', suggestion: near, warning: null, reason };
  }
  // 4) 放行；表 B 字段附带警告（不拒绝）
  const warning = Object.prototype.hasOwnProperty.call(WARN_KEYS, key) ? WARN_KEYS[key] : null;
  return { ok: true, code: 'ok', suggestion: null, warning, reason: '' };
}

// ============================================================
// 表 D：节点类型级拒绝（同一字段在不同节点类型上「有消费者 / 无人消费」）
//
// ★ 第248轮 · 关闭 D-20 / F04c 的一个实例。
//   为什么追加在本文件末尾、而不是把 node 参数塞进 checkCamParamKey：
//     守卫 V5 把 JSDoc 之后的第 144 行钉在 checkCamParamKey 的签名上（快照 problems[0] = F04c），
//     在 179 行母本里就地把签名改成 (key, node) 会让锚点失效 ⇒ 守卫凭空多一条红。
//     任何「在 144 行之前插行」的做法同样会顶飞它。
//     ⇒ 母本 179 行逐字节不动（本文件前 179 行与被本轮改动之前完全一致），
//       「字段 × 节点类型」这一层判定由下面的 checkCamParamForNode 承担。
//   这不是遗留补丁：护栏的分层本来就是「① 键级判定（checkCamParamKey，与节点类型无关）
//   → ② 类型级判定（本段）」，两层的输入不同、事实源不同，合在一个函数里反而会让
//   单参调用（CLI 只给 key）被迫伪造一个 node。
// ============================================================

/**
 * 运镜节点（type=rig）上没有消费者的「自由机位标量」。
 *
 * 证据（._verify/P248-d20-probe.out / P248-d20.out，真播放 + 对照组）：
 *   ① 编译出的 camera_rig 事件只有 10 个键
 *      {type, rig, subject, anchor, duration, rigParams, whipToSubject, lens, support, relation}
 *      —— 下面这 8 个键一个都不在里面（执行层的唯一输入就是它，见 cinematic.js 的 case 'camera_rig'）。
 *   ② 写入三值后再播一遍，机位轨迹与「不写」的差 max=0.061312；
 *      同条件连播两次的噪声也是 max=0.061312（完全相同）⇒ 写入对画面零影响。
 *   ③ 宏语言导出、左侧预览都不渲染 rig 行的 az=/dist=/elev= ⇒ 连「假数值」都不显示，
 *      用户看到的是「拖了、没变化、也没有任何解释」。
 *
 * 为什么不把三值搬进 camera_rig 事件：那等于给运镜轨迹再造一套数学（与第247轮 P31
 * 「发射角已在 buildMacro 期折算成 azimuth，补执行层读取=造第二套数学」同型）。
 * 机位的唯一事实源是 rig 轨迹采样；界面（第247轮 6-2）已写明「运镜节点：朝向由运镜轨迹决定
 * （自由机位三值对它不适用）」，此处补上数据层的封口，使「界面说不可用」与「数据层拒收」同源。
 */
export const RIG_REJECTED_KEYS = {
  azimuth: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 azimuth（实测重播轨迹零变化）。',
  distance: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 distance（实测重播轨迹零变化）。',
  elevation: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 elevation（实测重播轨迹零变化）。',
  azimuthEnd: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 azimuthEnd。',
  distanceEnd: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 distanceEnd。',
  elevationEnd: '运镜节点的机位由 rig 轨迹采样决定，camera_rig 事件不携带 elevationEnd。',
  launchAz: '运镜节点的朝向不走发射角通道（camera_rig 事件无 launchAz），机位/朝向都由 rig + rigParams 决定。',
  launchAzEnd: '运镜节点的朝向不走发射角通道，camera_rig 事件不携带 launchAzEnd。',
};

/**
 * 【第274轮·F04c】本函数的矩阵化版本见文件末尾「表 E」段的同名函数（三参签名）。
 * 此处旧二参定义的职责已由其后端继承：省略 ctx 时的 rig 规则逐字保留。
 */

/**
 * 把表 D 的键从运镜节点上摘掉（就地修改并返回同一对象）。
 *
 * 为什么需要它：setCameraParam 只是**三条写路径之一**。实测（P248-d20.cjs 的 I1/I2 两段）
 * `addCameraNode({type:'rig', azimuth:1.1})` 与 `importMacroLanguage('[镜头] 0: rig ... az=1.0')`
 * 都是直接给节点赋值、完全绕过守卫 —— 只封 setCameraParam 会留下两条后门。
 * 三条路径统一调本函数，「能不能写」仍然只有 RIG_REJECTED_KEYS 这一个事实源。
 * @param {object} node
 * @returns {object} 同一个 node
 */
export function stripRigDeadKeys(node) {
  if (!node || node.type !== 'rig') return node;
  for (const k of Object.keys(RIG_REJECTED_KEYS)) {
    if (Object.prototype.hasOwnProperty.call(node, k)) delete node[k];
  }
  return node;
}

// ============================================================
// 表 E：字段 × 节点类型死写矩阵（第274轮 · F04c 契约补足）
//
// ★ 为什么需要本表（第274轮取证的完整因果）：
//   表 D（rig 八键）只封了一个类型。其余 7 个相机类型 + 挂载动作节点上，
//   大批「在某些类型上根本没有执行层消费者」的字段仍被键级放行——
//   典型实例即 Q162 快照 problems[0]=F04c 原文：「给定点动作（type=pose）写
//   azimuthEnd 会被放行，但该字段对定点无意义」。
//
// ★ 契约补足（对应「CAMERA_TYPES_8 只有 4 开关判不了通用键」）：
//   本表把「字段 × 类型的消费者有无」显式枚举成数据。**禁止机械相减补表**：
//   每一格都由三层取证得出（2026-10-20 第274轮，全部可行号复核）：
//     E1 编译层：macroToTimeline 的 8 个 camera_* 分支（macro-system.js:1491-1703）
//        各自事件的键集——**编译事件是执行层的唯一输入**，不在键集里的字段
//        执行层物理上读不到（第248轮表 D 同款判据）。
//     E2 执行层：cinematic.js 的 8 个 case（:1697/:1729/:1749/:1780/:1925/:2077/:2120）
//        的读点——「事件携带但 handler 不读」同样是死写（relation 在 move/follow/
//        orbit/rig/converge 上正是此型：事件带 relation，handler 无读点）。
//     E3 播放层：P274 探针逐族实测「写入三值前后机位轨迹差」与 warn 捕获
//        （表 D 的 8 键已有 P248-d20 的对照组实测；本表新增格复用同法）。
//
// ★ 分类口径（第三参 ctx，由 cut-player.js 传入——本文件因 V5 行号锚点
//   （Q162-snapshot problems[0] 钉在第 144 行 checkCamParamKey 签名上）
//   禁止在文件头新增 import，故「是不是相机类型」由本表的键集合自证：
//   命中 TYPE_DEAD_FIELDS 的键即是 8 个相机类型之一，其余一律按
//   「挂载镜头」处理——buildMacro:1957 挂载 entry 的 type 恒为 'cut'）：
//     ctx = { effType, movement }
//       effType  ：实际编译成的相机类型（相机节点取其 type；动作节点恒 'cut'）
//       movement ：isMovementType(node.type) || node.isMovement === true
//                 （buildMacro:1968 的打标口径 + 导入口径 importMacroLanguage:2766）
//   省略 ctx = 旧行为（仅表 D 的 rig 规则），既有二参调用零变化。
//
// ★ 明确不进本表的四类（防「机械扩大化」，留待后续批次各例）：
//   ① subject / target / group / subjects —— whip_pan 的 lookahead
//      （macro-system.js:1654 `nxt.subject||nxt.target||nxt.group||subjects[0]`）
//      使它们在**任意类型**上都有可能被下一枚 whip_pan 消费 ⇒ 判「死」需
//      先论证 lookahead 语义，不属本批；
//   ② 动作节点结构字段（path/position/facing/joints/intensity/...）——
//      属动作 schema 契约，不属相机矩阵；
//   ③ 表 A/B/C 已覆盖的键级问题——本表只做类型级；
//   ④ duration/lens/support —— 8 类型全活（见 CAMERA_UNIVERSAL_FIELDS）。
// ============================================================

/** 终点机位三键：仅在 movement=true 的 cut/shot（挂载移动动作的自由/挂载镜头）上有消费者 */
export const END_POSE_KEYS = Object.freeze(['azimuthEnd', 'distanceEnd', 'elevationEnd']);

/** 起点机位三键：cut/shot 的 coord=relative 取景族消费（resolveShotPose 的三个形参） */
export const CAMERA_BASIC_KEYS = Object.freeze(['azimuth', 'distance', 'elevation']);

/** 矩阵证明 8 类型全活、无死格的通用字段（lens/support 每分支都读；duration 每分支都读） */
export const CAMERA_UNIVERSAL_FIELDS = Object.freeze(['lens', 'support', 'duration']);

/**
 * 死写理由模板。{t} = 有效类型名。每条理由都带 E1/E2 取证行号，可复核。
 * rig 的 8 键沿用 RIG_REJECTED_KEYS 原文（ playback 实测过的版本，不重写）。
 */
const DEAD_REASON = {
  azimuth: '「方位角」只对 cut/shot（coord=relative 取景族）有消费者：{t} 编译出的 camera_* 事件键集无 azimuth（macro-system.js:1491-1703），执行层 resolveShotPose（cinematic.js:1792/1947）读不到。',
  distance: '「机位距离」只对 cut/shot 有消费者：{t} 的 camera_* 事件不携带 distance（macro-system.js:1491-1703），resolveShotPose 的 distance 形参收不到。',
  elevation: '「俯仰角」只对 cut/shot 有消费者：{t} 的 camera_* 事件不携带 elevation（macro-system.js:1491-1703），resolveShotPose 的 elevation 形参收不到。',
  azimuthEnd: '「终点方位角」只对 movement=true 的 cut/shot 有消费者（cinematic.js:1827/1971 的 orbitalFollow 门 = （End三值||rig）&&（isMovement|| MovementSubject））；{t} 镜头不进该分支，终值无读者。',
  distanceEnd: '「终点距离」只对 movement=true 的 cut/shot 有消费者（cinematic.js:1827/1971 orbitalFollow 门）；{t} 镜头不进该分支，终值无读者。',
  elevationEnd: '「终点俯仰」只对 movement=true 的 cut/shot 有消费者（cinematic.js:1827/1971 orbitalFollow 门）；{t} 镜头不进该分支，终值无读者。',
  launchAz: '「发射相对角」经 buildMacro 折算成 azimuth 后才可能被消费（cut-player.js:2019/2023 自由镜头、:1747-1762 挂载镜头）；折算产物 azimuth 在 {t} 上无消费者（见 azimuth 格），故发射角本身在 {t} 上同样无读者。',
  launchAzEnd: '「终点发射相对角」经 buildMacro 折算成 azimuthEnd 后才可能被消费（cut-player.js:2023/1751）；折算产物 azimuthEnd 在 {t} 上无消费者，故本键在 {t} 上无读者。',
  relation: '「主体关系」只有 cut/shot 消费（applyRelationToPose cinematic.js:1800/1954 + follows/leads 持续跟随门 :1863/:2005）；{t} 的 camera_* 事件虽携带 relation（macro-system.js「全类型通用」注释）但 handler 无读点 = 携带不读的死写。',
  easing: '「过渡缓动」只有汇流族消费（camera_converge 事件携带 easing 且 cinematic.js:2100 moveTo 第 4 实参读取）；{t} 的 camera_* 事件不携带 easing（r253·项4 已定性：仅 converge/group 消费），执行层 action.easing 恒 undefined 走默认 easeInOutCubic。',
  rig: '「函数镜头」只在 rig 型（camera_rig 事件）与 cut/shot 的 orbital/rigPath 分支被读（cinematic.js:1849/1987/1890-1907/2038-2064）；{t} 的 camera_* 事件不携带 rig。',
  rigParams: '「运镜幅度」只随 rig 一起被消费（camera_rig/camera_cut/camera_setup 事件，cinematic.js:1853/1989/2063）；{t} 的 camera_* 事件不携带 rigParams。',
  shotType: '「景别」只对 cut/shot 有消费者（resolveShotPose 第一形参，cinematic.js:1788/1943）；{t} 的 camera_* 事件不携带 shotType。',
  over: '「过肩对象」只对 cut/shot 有消费者（cinematic.js:1783/1939 _subjectPosition(action.over)）；{t} 的 camera_* 事件不携带 over。',
  view: '「视点高低」只对 cut/shot 有消费者（编译为 viewAngle → resolveViewHeightBias，cinematic.js:1793-1794/1847）；{t} 的 camera_* 事件不携带 view。',
  anchor: '（第33轮·工单B 后 anchor 已全线接通：cut/shot 取景锚点、rig 环绕中心（r252·#31）、follow 跟随看向、orbit 环绕中心（需 subject）、move 终点看向（需 subject）、converge 单角色退化分支。本键不再出现在任何类型的死写清单里，保留理由条目仅为历史溯源。）',
  // 第104轮 W2：anchorEnd 仅 cut/shot（camera_cut/camera_setup）消费；与 anchor 同策略，
  // 不进各类型显式死写矩阵（缺省稀疏，其它类型不生产该键）。
  anchorEnd: '「同镜滑动终点锚点」只对 cut/shot 有消费者（第104轮：camera_cut/camera_setup 携带，执行层在镜头时长内把 lookAt 从 anchor 插值到 anchorEnd）；其余相机类型本批不编译该键。缺省不写，不进死写剥离矩阵。',
  to: '「笛卡尔目的地」是 move 专属（camera_move 事件 to，cinematic.js:1702-1713；orbit 仅以 center||to 兜底读一次）；{t} 的 camera_* 事件不携带 to。',
  lookAt: '「看向点」是 move 专属（camera_move 事件 lookAt，cinematic.js:1710）；{t} 的 camera_* 事件不携带 lookAt。',
  center: '「环绕圆心」是 orbit 专属（camera_orbit 事件 center，cinematic.js:1754；汇流族用 group/subjects 包围盒不用 center）；{t} 的 camera_* 事件不携带 center。',
  radius: '「环绕/汇流半径」只对 orbit（环绕半径）与汇流族（汇流半径）有消费者；{t} 的 camera_* 事件不携带 radius。',
  height: '「环绕高度（绝对Y）」是 orbit 专属（camera_orbit 事件 height，cinematic.js:1756；汇流族的高度语义是 heightBias 不是 height）；{t} 的 camera_* 事件不携带 height。',
  startAngle: '「环绕起始角」是 orbit 专属（camera_orbit 事件 startAngle，cinematic.js:1758）；{t} 的 camera_* 事件不携带 startAngle。',
  offset: '「第三人称偏移」只对 follow（camera_follow 事件 offset，cinematic.js:1733）与 orbit（radius 缺省时的反算兜底，macro-system.js:1538-1544）有消费者；{t} 的 camera_* 事件不携带 offset。',
  heightBias: '「取景高度偏置」只对汇流族消费（camera_converge 事件 heightBias → convergeShotPose 第 2 参，cinematic.js:2099）；{t} 的 camera_* 事件不携带 heightBias。',
  copyOf: '「副本来源」只对 cut 有消费者（camera_cut 事件 copyOf → evaluateCopyValidity/activeCamIdentity，第247轮 B7；camera_setup 及其余类型键集均无）；{t} 的 camera_* 事件不携带 copyOf。',
  lane: '「组合轨位」只对 cut 有消费者（camera_cut 事件 lane，第243轮）；{t} 的 camera_* 事件不携带 lane。',
  isMovement: '「移动标记」只对 cut/shot 有消费者（作为 orbitalFollow 门的输入，cinematic.js:1821/1971）；{t} 的 camera_* 事件不携带 isMovement。',
  // ★ 第51轮·构图两量
  framex: '「构图偏心」只对 cut/shot 有消费者（camera_cut/camera_setup 事件携带 framex，执行层传给 resolveShotPose 的第 9 参 opts.framex）；{t} 的 camera_* 事件不携带该键。',
  fov: '「精确视野角」只对 cut/shot 有消费者（camera_cut/camera_setup 事件携带 fov，执行层优先于 lens 落 camera.fov）；{t} 的 camera_* 事件不携带该键。',
};

/** 挂载镜头（动作节点）专属死写：编译恒为 cut，但 buildMacro 挂载 entry 不带这些键 */
const ATTACHED_EXTRA_DEAD_REASON = {
  copyOf: '「副本来源」只对自由 cut 镜头有消费者（camera_cut 事件 copyOf）；挂载镜头的 buildMacro entry（cut-player.js:1953-1959 只搬 _snapshotCamFields 的 17 键）不携带 copyOf ⇒ 动作节点上写它无读者。',
  lane: '「组合轨位」只对自由 cut 镜头有消费者；buildMacro 挂载 entry 不搬 lane ⇒ 动作节点上写它无读者。',
  isMovement: '「移动标记」在挂载路径由 buildMacro 按 isMovementType(act.type) 重算覆盖（cut-player.js:1968-1969），直写 node.isMovement 永不抵达编译 ⇒ 动作节点上写它无效。',
};

/** 每有效相机类型的死写字段清单（显式枚举；禁机械相减） */
const TYPE_DEAD_LISTS = Object.freeze({
  // 自由 cut：终点机位三键恒死（自由镜头永不带 isMovement，buildMacro:2001-2024 不搬）；
  // easing 死（camera_cut 事件无 easing，cinematic.js:1992 读点恒 undefined）。
  cut: ['azimuthEnd', 'distanceEnd', 'elevationEnd', 'easing',
    'to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'offset', 'heightBias'],
  // 自由 shot：与 cut 同族（camera_setup 键集），另无 copyOf/lane（camera_setup 键集
  //   无此二键，macro-system.js:1561-1594；cut 的 camera_cut 分支 L1604-1605 才携带）。
  shot: ['azimuthEnd', 'distanceEnd', 'elevationEnd', 'easing',
    'to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'offset', 'heightBias',
    'copyOf', 'lane'],
  // move：活键 to/lookAt/subject/anchor/duration/lens/support（camera_move 事件 + handler）。
  //   ★ 第33轮·工单B：anchor 移出死表 —— `move subject=A anchor=head` ⇒ 终点看向头部；
  //     subject 同步视为活键（anchor 的主语）。
  move: ['shotType', 'over', 'view', 'relation', 'rig', 'rigParams',
    'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'easing', 'center', 'radius', 'height', 'startAngle',
    'offset', 'heightBias', 'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
  // follow：活键 target/offset/anchor/duration/lens/support（附 whip lookahead 侧注，target 不进本表）。
  //   ★ 第33轮·工单B：anchor 移出死表 —— `follow target=A anchor=head` ⇒ 每帧看向 A 头部。
  follow: ['shotType', 'over', 'view', 'to', 'lookAt', 'relation', 'rig', 'rigParams',
    'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'easing', 'center', 'radius', 'height', 'startAngle',
    'heightBias', 'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
  // orbit：活键 center/radius/height/startAngle/subject/anchor/to(兜底)/offset(兜底)/duration/lens/support。
  //   ★ 第33轮·工单B：anchor 移出死表 —— `orbit subject=A anchor=head` ⇒ 环绕中心=头部。
  orbit: ['shotType', 'over', 'view', 'relation', 'rig', 'rigParams',
    'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'easing', 'lookAt', 'heightBias', 'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
  // rig：表 D 的 8 键（azimuth/distance/elevation/azimuthEnd/distanceEnd/elevationEnd/
  //   launchAz/launchAzEnd；物料化时经 buildTypeDeadFields 的 rig 分支启用
  //   RIG_REJECTED_KEYS playback 实测原文，不重写）+ 本批新增 16 键。
  rig: ['azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd',
    'shotType', 'over', 'view', 'relation', 'easing', 'to', 'lookAt',
    'center', 'radius', 'height', 'startAngle', 'offset', 'heightBias',
    'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
  // group：与 converge 编译成同一 camera_converge 事件、由同一 handler 消费
  //   （macro-system.js `cam.type === 'group' || cam.type === 'converge'` 同分支，
  //    事件键集 group/subjects/radius/subject/anchor/heightBias/duration/easing/lens/support/relation，
  //    cinematic.js case 'camera_converge'）⇒ 死写表与 converge 逐键一致。
  //   第274轮 P274 首测 M1b 实测 registry 8 类型含 group 而本表缺 ⇒ 补列。
  //   ★ 第33轮·工单B：anchor 移出死表（仅单角色退化分支消费，见 cinematic.js 注释）。
  group: ['shotType', 'over', 'view', 'to', 'lookAt', 'relation', 'rig', 'rigParams',
    'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'center', 'height', 'startAngle', 'offset',
    'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
  // 汇流族（group/converge 同事件 camera_converge）：活键 group/subjects/radius/subject/
  //   anchor（单角色退化分支）/heightBias/duration/easing/lens/support。
  converge: ['shotType', 'over', 'view', 'to', 'lookAt', 'relation', 'rig', 'rigParams',
    'azimuth', 'distance', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'center', 'height', 'startAngle', 'offset',
    'copyOf', 'lane', 'isMovement', 'framex', 'fov'],
});

/** 物料化：类型 → { 字段: 理由 }（rig 的 8 键优先用 RIG_REJECTED_KEYS 原文） */
const buildTypeDeadFields = () => {
  const out = {};
  for (const [t, keys] of Object.entries(TYPE_DEAD_LISTS)) {
    const m = {};
    for (const k of keys) {
      m[k] = (t === 'rig' && Object.prototype.hasOwnProperty.call(RIG_REJECTED_KEYS, k))
        ? RIG_REJECTED_KEYS[k]
        : DEAD_REASON[k].replace(/\{t\}/g, t);
    }
    out[t] = Object.freeze(m);
  }
  return Object.freeze(out);
};

/**
 * 表 E 成品：8 类型各自的死写字段 → 理由（可被 CLI/报告直接读取的单一事实源）。
 * 键集合同时充当「相机类型注册表」的护栏侧副本（与 node-registry.js CAMERA_TYPES_8
 * 的同源性由 P274 探针逐键断言）。
 */
export const TYPE_DEAD_FIELDS = buildTypeDeadFields();

/**
 * 「字段 × 节点类型」矩阵判定：键级判定（表 A/B/C）之后追加类型级判定（表 D/E）。
 * @param {string} key
 * @param {object} [node] 目标节点
 * @param {{effType?: string, movement?: boolean}} [ctx] 分类上下文。
 *   effType  缺省时按 node.type 自证：命中 TYPE_DEAD_FIELDS ⇒ 相机类型；否则 'cut'（挂载口径）。
 *   movement 缺省时按 node.isMovement === true 推导（导入口径的最小充分集）。
 *   整个 ctx 省略 = 旧行为（仅 rig 表 D 规则），二参调用逐字兼容。
 * @returns {{ok: boolean, code: string, reason: string, suggestion: string|null, warning: string|null}}
 *   code 新增：'type-dead'（表 E 拒写）
 */
export function checkCamParamForNode(key, node, ctx) {
  const base = checkCamParamKey(key);
  if (!base.ok || !node) return base;
  if (!ctx) {
    // —— 旧行为（第248轮表 D）：未传 ctx 时只认 rig 规则，二参调用零变化 ——
    if (node.type === 'rig' && Object.prototype.hasOwnProperty.call(RIG_REJECTED_KEYS, key)) {
      return {
        ok: false, code: 'rig-dead', suggestion: null, warning: null,
        reason: `字段「${key}」在运镜节点（type=rig）上不可写：${RIG_REJECTED_KEYS[key]}`
              + ' 机位请改用 rig（运镜动作）与 rigParams（幅度覆盖）。',
      };
    }
    return base;
  }
  // —— 表 E：有效类型 = 相机类型取其 type，其余（挂载动作节点）恒 'cut' ——
  const effType = Object.prototype.hasOwnProperty.call(TYPE_DEAD_FIELDS, node.type) ? node.type : 'cut';
  const movement = ctx.movement != null ? ctx.movement === true : node.isMovement === true;
  const dead = TYPE_DEAD_FIELDS[effType];
  if (!dead || !Object.prototype.hasOwnProperty.call(dead, key)) {
    // 挂载动作节点专属死写（自由 cut 上活的 copyOf/lane/isMovement，挂载路径死）
    const isAttached = !Object.prototype.hasOwnProperty.call(TYPE_DEAD_FIELDS, node.type);
    if (isAttached && Object.prototype.hasOwnProperty.call(ATTACHED_EXTRA_DEAD_REASON, key)) {
      return {
        ok: false, code: 'type-dead', suggestion: null, warning: null,
        reason: `字段「${key}」在挂载镜头（动作节点，编译恒为 cut）上不可写：${ATTACHED_EXTRA_DEAD_REASON[key]}`,
      };
    }
    return base;
  }
  // 条件格：终点机位三键在 movement=true 的 cut/shot 上是活字段（orbitalFollow 消费）
  if (END_POSE_KEYS.includes(key) && effType !== 'rig' && movement) return base;
  const typeLabel = Object.prototype.hasOwnProperty.call(TYPE_DEAD_FIELDS, node.type)
    ? `${effType} 类型镜头` : '挂载镜头（动作节点，编译恒为 cut）';
  return {
    ok: false, code: 'type-dead', suggestion: null, warning: null,
    reason: `字段「${key}」在${typeLabel}上无执行层消费者：${dead[key]}`,
  };
}

/**
 * 表 E 的第三条写路径净化版：把当前节点的死写字段就地删掉。
 * 与 checkCamParamForNode 同一事实源（TYPE_DEAD_FIELDS），同一 movement 条件格。
 * @param {object} node
 * @param {{effType?: string, movement?: boolean}} [ctx] 语义同 checkCamParamForNode；
 *   省略 ctx 时仅摘 rig 节点的表 D 八键（与 stripRigDeadKeys 旧行为一致）。
 * @returns {object} 同一个 node
 */
export function stripDeadCameraKeys(node, ctx) {
  if (!node) return node;
  if (!ctx) {
    // 旧行为：只摘 rig 的表 D 八键
    if (node.type !== 'rig') return node;
    for (const k of Object.keys(RIG_REJECTED_KEYS)) {
      if (Object.prototype.hasOwnProperty.call(node, k)) delete node[k];
    }
    return node;
  }
  const effType = Object.prototype.hasOwnProperty.call(TYPE_DEAD_FIELDS, node.type) ? node.type : 'cut';
  const movement = ctx.movement != null ? ctx.movement === true : node.isMovement === true;
  const dead = TYPE_DEAD_FIELDS[effType];
  if (dead) {
    for (const k of Object.keys(dead)) {
      if (END_POSE_KEYS.includes(k) && effType !== 'rig' && movement) continue;
      if (Object.prototype.hasOwnProperty.call(node, k)) delete node[k];
    }
  }
  // 挂载动作节点专属死写
  if (!Object.prototype.hasOwnProperty.call(TYPE_DEAD_FIELDS, node.type)) {
    for (const k of Object.keys(ATTACHED_EXTRA_DEAD_REASON)) {
      if (Object.prototype.hasOwnProperty.call(node, k)) delete node[k];
    }
  }
  return node;
}
