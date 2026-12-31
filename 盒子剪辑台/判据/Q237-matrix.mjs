/**
 * Q237-matrix.mjs — 生成「node 字段 × 12 算法」权威对照表（产出 md/csv）
 *
 * 设计原则（回答用户第237轮要求）：
 *   行 = 后台 node 字段清单（Q162 快照实读，唯一权威来源；第66轮 L47-D 重同步；
 *        2026-11-09 六相机字段入表；第104轮 anchorEnd 入表，Q162 现 75 项）
 *   列 = 12 条算法（6 按钮 × local/api）
 *   格 = 该字段在该路径上的**最高到达层**，用 0-4 五级：
 *        0 ·  不承载（该路径输出物没有这个结构化位）
 *        1 P  格式可承载（载体有槽位，但本次语料未产出）
 *        2 G  已产出（文本里出现，但 node 不落地 / 落地后丢失）
 *        3 L  已落地 node（但执行器不消费或条件消费）
 *        4 E  端到端执行（产出→落地→执行器消费，且本语料可见）
 *   每行另带「职责」与「执行层」两列，避免把「派生字段」误判成「算法缺失」。
 *
 * 用法：
 *   node 判据/Q237-matrix.mjs                          # 全 12 列（需 5010），打印 + 写 md/csv
 *   node 判据/Q237-matrix.mjs --local-only --no-write  # 仅 6 local 列（离线可跑），纯读
 *   （--local-only --no-write 由 P-l47d-matrix-compare 包装进离线套件，第66轮 L47-D②）
 */
import * as reg from '../js/converters/registry.js?v=202612292140';
import { FACING_FIELDS } from '../js/converters/macro-ir.js?v=202612292140';
import { writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => realFetch(typeof u === 'string' && u.startsWith('/') ? 'http://localhost:5010' + u : u, o);

// ★ 第 3 轮迁移补（2026-10-21）：5010 不可达时，api 列会**静默退化成 local 列**且不报错。
//   实测：服务在线时 A 双证 76 / E 55；服务不在线时同样跑完，吐出 50 / 35，退出码 0。
//   若不拦，一张「看起来正常」的表就会覆盖权威表。故先探活，不在线直接退出（退出码 2）。
//   第66轮 L47-D②：--local-only 模式只跑 6 条 local 确定性列，不依赖 5010，离线可跑。
const LOCAL_ONLY = process.argv.includes('--local-only');
const NO_WRITE = process.argv.includes('--no-write');
if (!LOCAL_ONLY) {
  let alive = false, llmOk = null;
  try {
    const r = await realFetch('http://127.0.0.1:5010/api/health', { signal: AbortSignal.timeout(3000) });
    alive = r.ok;
    if (alive) { try { llmOk = !!(await r.json()).capabilities?.llm; } catch { llmOk = null; } }
  } catch { alive = false; }
  if (!alive) {
    console.error('✗ 5010 不可达。api 列会静默退化成 local 列，本表不可生成。');
    console.error('  先起服务：node 盒子剪辑台/start-server-daemon.mjs 5010');
    process.exit(2);
  }
  // LLM 能力如实入表（第66轮 L47-D③）：llm=false 时 api 列是服务端降级链产物，
  // 不是 LLM 抽样 —— 表头必须声明，否则「api 列是 LLM 抽样」的口径撒谎。
  globalThis.__Q237_LLM_OK = llmOk;
}

// ══════════════════════════════════════════════════════════════════
// 1. 字段清单（76）：硬编码于本文件 F 数组（第66轮 L47-D 重同步；2026-11-09 六相机字段入表；
//    第104轮 +anchorEnd）
//    构成 = Q162 快照 75 项（2026-11-09 基准重建后 74 项 + 第104轮 anchorEnd）
//    + 1 项 Q162 未收录：trajectory（第59轮 P0 复核：`macro-system.js:585` 已有写入点、
//      `:973-974` 序列化出口，macroToStoryboard 的 trajByTime 读；执行层零消费 ⇒ 封顶 L。
//      旧注记「node 无落点第三态」已作废）。
//    easing / isMovement 已有 node 落点（cut-player.js:2909/:3796、:2142/:3336）；
//    blend2d 亦已对称回搬（cut-player.js:3043/:3662）+ 执行（cinematic.js:1863/:1881 调 setMoveBlend2D）。
//    职责：A=算法应产出 / D=派生（由 type 唯一确定）/ I=内部机制 / E=引擎专属 / X=不可写
//    执行层：4=消费中 / 3=条件消费 / 2=消费但需换算 / 1=无消费者 / 0=落地即丢
// ══════════════════════════════════════════════════════════════════
const F = [
  // field,            side, duty, exec, macroSpell, sbSlot, note
  ['type', 'both', 'A', 4, 'positional', 'implicit', '动作/镜头类型本体，两处都有位'],
  ['time', 'both', 'A', 4, 'positional', 'implicit', '行首时间'],
  ['duration', 'both', 'A', 4, 'dur=', 'range', '分镜的 (a-b s) 区间'],
  ['intensity', 'act', 'A', 4, 'intensity=', 'no', '动作强度（六方全不可见，仅执行层用）'],
  ['blend', 'act', 'A', 4, 'blend=', 'no', '过渡时长覆盖'],
  ['blend2d', 'act', 'A', 4, 'blend2d=', 'no', '◐对称回搬已补（cut-player.js:3043 节点→动作对象、:3662 动作→节点）；执行层 cinematic.js:1863/:1881 条件调 setMoveBlend2D（characters.js:1352 实现）⇒ 端到端'],
  ['joints', 'act', 'A', 3, 'joints=', 'no', '仅pose动作有意义（非pose导出丢）；△条件消费'],
  ['transition', 'act', 'A', 3, 'transition=', 'no', '仅pose有意义（非pose导出丢）'],
  ['facing', 'act', 'A', 4, 'face=', 'no', '定点动作朝向（弧度；api常产方向词被解析器丢弃，值域断裂）'],
  ['startFacing', 'act', 'A', 3, 'face_start=', 'no', '移动起始朝向（弧度；仅移动型消费；△条件）'],
  ['endFacing', 'act', 'A', 3, 'face_end=', 'no', '移动结束朝向（弧度；仅移动型消费；△条件）'],
  ['path', 'act', 'A', 4, 'path=', 'no', '移动折线'],
  ['position', 'act', 'A', 3, 'pos=', 'no', '定点动作发生点；△条件：仅_injectAutoMove条件消费为路由锚点，事件链不携带、执行器不读（第242轮探针验证）'],
  ['target', 'both', 'A', 3, 'target=', 'partial', '动作face/look_at + 镜头follow均消费；cut/shot不消费（S2）；△条件'],
  ['handProps', 'act', 'A', 4, 'hand_left=', 'no', '左右手持物三态（宏拼写为 hand_left= / hand_right= 分开写）'],
  ['variant', 'act', 'A', 4, 'variant=', 'no', '一次性移动肢体变体'],
  ['category', 'act', 'D', 4, 'derived', 'no', '◐镜像：node有镜像值、执行层不读、写了必丢（拒绝表）'],
  ['oneshot', 'act', 'D', 4, 'derived', 'no', '◐镜像：node有镜像值、执行层不读、写了必丢（拒绝表）'],
  ['animState', 'act', 'D', 4, 'derived', 'no', '◐镜像：node有镜像值、执行层不读、写了必丢（拒绝表）'],
  ['label', 'act', 'D', 4, 'derived', 'no', '◐镜像：=type，node有镜像值、执行层不读（拒绝表）'],
  ['speed', 'act', 'D', 1, 'speed=', 'no', '由 path 长度/duration 反推，节点级无存储（拒绝表：写了必丢）'],
  ['id', 'both', 'I', 4, 'nid=', 'no', '节点标识（导入可保留）'],
  ['nodeId', 'both', 'I', 4, 'nid=', 'no', '宏文本稳定 id，映射用'],
  ['seqGroup', 'act', 'I', 3, 'seq=', 'no', 'pose序列代表节点标记；仅导入期重映射，播放执行层不读'],
  ['triggers', 'act', 'I', 4, 'derived', 'no', 'dependencies 的镜像'],
  ['attachTo', 'cam', 'I', 3, 'attachTo=', 'no', '镜头挂载映射（非node字段）；仅导入期重映射，播放执行层不读'],

  ['shotType', 'cam', 'A', 4, 'shot=', 'slot1', '景别（15 规范名，分镜第 1 段）'],
  ['view', 'cam', 'A', 4, 'view=', 'slot1b', '视角（分镜「景别·视角」后半）'],
  ['subject', 'cam', 'A', 4, 'subject=', 'no', '主体（cut/shot/rig 唯一认的键）'],
  ['over', 'cam', 'A', 4, 'over=', 'no', '过肩对拍对象'],
  ['anchor', 'cam', 'A', 4, 'anchor=', 'no', '取景锚点（头/手/全身）'],
  // 第104轮 W1/W2/W3：同镜锚点滑动终点。五项——侧=cam；职责=A；执行=4（仅静态 cut 通道）；
  //   宏拼写 anchor_end=；分镜槽位=no。边界：orbital/follow/rig 与 camera_setup 平滑移动不叠加；
  //   反向 macro→story 刻意丢弃（P-104-p2-reverse-no-anchor）。
  ['anchorEnd', 'cam', 'A', 4, 'anchor_end=', 'no', '同镜滑动终点锚点：解析/IR/lint 归一（macro-system.js anchor_end 正则+normalizeAnchorKeyStrict、macro-ir.js），node 全通道与白名单（cam-param-guard.js FROM_SNAPSHOT）；静态 camera_cut 在镜头时长内把 lookAt 从 anchor（缺省=景别默认锚点）缓动到本键（cinematic.js startAnchorSlide/_applyAnchorSlide，两端每帧实时解析），seek 与三帧取帧同进度（seekAnchorSlide/frame-render）；orbital/follow/rig 与 camera_setup 平滑通道不启动滑动；分镜无槽位；反向故事链显式不译回'],
  ['lens', 'cam', 'A', 4, 'lens=', 'no', '焦段（5 档 → FOV）'],
  ['support', 'cam', 'A', 4, 'support=', 'no', '承托器械（8档；主画面消费，六方采样器零命中P06；dolly/gimbal/slider空转）'],
  ['relation', 'cam', 'A', 4, 'relation=', 'no', '主体关系（6档，仅shot/cut消费）'],
  ['rig', 'cam', 'A', 4, 'rig=', 'no', '函数镜头（20个）；独立rig型无条件消费；挂载cut/shot受isMovement门控（旧S3已失效，第144轮G1修复后静态cut走rigPath）；relation=follows/leads与rig同线时抢先于rigPath（第242轮api抽样10/10同线，cinematic.js:1955抢先:1988）'],
  ['rigParams', 'cam', 'A', 4, 'rigParams=', 'no', '幅度覆盖；★ 文本只在 type=rig 时写'],
  ['azimuth', 'cam', 'A', 4, 'az=', 'no', '方位角'],
  ['distance', 'cam', 'A', 4, 'dist=', 'slot3', '机位距离（分镜 fmt4「距离N」）'],
  ['elevation', 'cam', 'A', 4, 'elev=', 'no', '俯仰'],
  ['azimuthEnd', 'cam', 'A', 4, 'az_end=', 'no', '终点方位（移动动作双机位）'],
  ['distanceEnd', 'cam', 'A', 4, 'dist_end=', 'no', '终点距离'],
  ['elevationEnd', 'cam', 'A', 4, 'elev_end=', 'no', '终点俯仰'],
  ['launchAz', 'cam', 'A', 2, 'launchAz=', 'no', '相对发射角 → 换算成 azimuth 后消费'],
  ['launchAzEnd', 'cam', 'A', 2, 'launchAzEnd=', 'no', '相对发射角（终点）'],
  ['group', 'cam', 'A', 4, 'group=', 'no', '汇流主体集'],
  ['subjects', 'cam', 'A', 4, 'subjects=', 'no', '汇流主体集（别名）'],
  ['radius', 'cam', 'A', 4, 'radius=', 'no', '环绕/汇流半径'],
  ['height', 'cam', 'A', 4, 'height=', 'no', '环绕高度'],
  ['startAngle', 'cam', 'A', 4, 'angle=', 'no', '环绕起始角'],
  ['offset', 'cam', 'A', 4, 'offset=', 'no', '跟随偏移 / 环绕等价写法'],
  ['center', 'cam', 'A', 4, 'center=', 'no', '环绕中心'],
  ['to', 'cam', 'A', 4, 'to=', 'no', '★ move 的必需参数（算法从不产出）'],
  ['lookAt', 'cam', 'A', 4, 'lookAt=', 'no', '★ move 的必需参数（算法从不产出）'],
  ['heightBias', 'cam', 'A', 4, 'heightBias=', 'no', '汇流高度偏置'],
  ['easing', 'cam', 'A', 3, 'easing=', 'no', '◐条件消费：仅汇流族（cam.type=converge/group）写 node.easing（cut-player.js:2909/:3796）并被 cinematic.js moveTo 第4实参读；其余 camera_* 事件不携带 ⇒ 恒走默认（cam-param-guard.js:352 原文）'],
  ['trajectory', 'cam', 'A', 1, 'trajectory=', 'slot4', '◐落点在：macro-system.js:585 写 cam.trajectory、:973-974 序列化、macroToStoryboard 的 trajByTime 读；执行层零消费 ⇒ 封顶 L（第59轮P0 移出 NO_LAND）'],
  ['isMovement', 'cam', 'A', 3, 'moves=', 'no', '★ node 落点已出现（cut-player.js:2142/:3336 写 true）；挂载路径 buildMacro 按 isMovementType 重算覆盖（cam-param-guard.js:360），直写永不抵达编译'],
  // —— 第66轮 L47-D 补行（Q162 有 F 无的 7 项；元数据按代码实读）——
  ['characterId', 'act', 'D', 4, 'derived', 'no', '◐镜像：trackId 回填（cut-player.js 写入）；战斗交互真实消费：cut-player.js:2077 用 node.characterId 选对拍对象，combat-interaction.mjs:896 写 node.characterId=target.id/读取镜像；旧「零消费」已过期（WP14-H）'],
  ['copyOf', 'cam', 'A', 4, 'copyOf=', 'no', '机位副本来源（createCopy：F1~F4 每副本一张卡永不合并）；导入解析 copyOf=；执行层 cameraOfCopy/convergeSetOf/组内连线消费'],
  ['fov', 'cam', 'A', 4, 'fov=', 'no', '焦距直写（覆盖值）；执行层 action.fov ?? resolveLensFov(lens) 显式值优先（cinematic.js:2029/:2164）'],
  ['framex', 'cam', 'A', 4, 'fx=', 'no', '构图偏心；宏拼写 fx=（L42 修复：IR 字段名 framex 直写会让镜头行读不回来）；执行层 opts.framex 消费（resolveShotPose 第 9 参）'],
  ['lane', 'cam', 'A', 4, 'lane=', 'no', '机位泳道（0 自由 + F1~F4 副本各一道）；只对 cut/shot 有效，机位卡只能 createCopy 造（数据真相）'],
  ['propOverrides', 'act', 'A', 4, 'prop_', 'no', 'L36-B 显式道具轨道：五键 spawn/pickup/drop/fly/focus（有预设=部分补丁/无预设=声明）+ extra 恒叠加；宏拼写按前缀 prop_*（各 JSON 值）；执行层 expandPropSteps 展开 prop 事件（macro-system.js:1888/:1920）'],
  ['side', 'cam', 'A', 4, 'side=', 'no', '汇流取景侧（left/right）；_groupHalfNormal→resolveHalfNormal 消费（cut-player.js:3595）'],
  // WP14-H：W11 播放时长策略字段（Q162 已收录；非宏拼写，sidecar/CLI/UI 设置，运行时消费）
  ['playback', 'act', 'I', 4, 'no', 'no', 'W11 播放时长策略（node.playback）：macroToTimeline 经 resolvePlaybackCompileArgs/compilePlaybackTimeMap 编译 runtime-only map；UI/CLI 经 timing.setPlaybackPolicy 写入并随 sidecar 持久化；不进宏文本'],
  // WP20-7b：W9 coverage 自动覆盖切镜的运行时归属元数据（Q162 已收录；非宏拼写，不写进宏语言文本）
  ['w9Coverage', 'cam', 'I', 4, 'no', 'no', 'W9 coverage 自动覆盖切镜的归属载荷（coverageKind/scopeId/锚点动作）：coverage 编译器与 W9 timing 事务写入并随工程 sidecar 持久化；播放执行层 evaluateCopyValidity 据其识别 coverage 切镜并放行，不进宏文本'],
  // WP32：5 个移动防守动作的路径来源溯源字段（cut-player 导入期写入，不进宏文本；无执行层消费者，仅诊断溯源）
  ['pathSource', 'act', 'I', 1, 'no', 'no', 'WP32 防守移动动作路径来源溯源（defense-motion-plan / defense-motion-degenerate / fallback-no-attacker）：cut-player.js 导入期防守位移规划写入 node.pathSource，不进宏文本，CLI 不可写（IDENTITY_OR_DERIVED_KEYS 显式裁决）；无执行层消费者 ⇒ exec=1'],
  ['w9CoverageKey', 'cam', 'I', 4, 'no', 'no', 'W9 coverage 自动覆盖切镜的稳定键（w9cov:...）：coverage 编译器与 W9 timing 事务写入，退役对账/派生域状态/_filterInvalidCopies/evaluateCopyValidity 按它识别 coverage 切镜；不进宏文本'],

  // —— 2026-11-09 六相机字段入表（Wave2B+机位配方批；Q162 基准重建 68→74，五项齐全 + 证据）——
  ['endAngle', 'cam', 'A', 4, 'endAngle=', 'no', 'orbit 有限角度 sweep 终点角（弧度，与 revolutions 二选一、revolutions 优先）；解析 macro-system.js:482/:486、序列化 :882、node 落点 cut-player.js:3671、camera_orbit 事件透传 macro-system.js:1510；执行器消费 cinematic.js:893-896（orbit 插值器）/ :688-696（seek）/ :2198-2199（透传 orbit()）；白名单 cam-param-guard.js:69（Wave2B·D19）；宏拼写依据 12-宏语言语法.md:191；Wave2B 报告 :40/:53/:60/:68-69/:83-84'],
  ['revolutions', 'cam', 'A', 4, 'revolutions=', 'no', 'orbit 总圈数（与 endAngle 二选一、优先）；解析 macro-system.js:483/:487、序列化 :883、node 落点 cut-player.js:3672、事件透传 :1511；执行器消费 cinematic.js:893-894 / :688-689；白名单 cam-param-guard.js:69；宏拼写依据 12-宏语言语法.md:192；Wave2B 报告 :41/:54/:68/:81（优先级与退化行为）'],
  ['shakeAmp', 'cam', 'A', 4, 'shake_amp=', 'no', 'handheld 抖动幅度（世界单位）；★ 宏拼写 snake_case、node 字段 camelCase（同 framex→fx= 先例）；解析 macro-system.js:484/:488、序列化 :884、node 落点 cut-player.js:3673、camera_* 事件透传 :1451 等 7 处；执行器消费 cinematic.js:1444-1445（handheld 分支经 _currentAction，:1552 挂载）显式值优先不二次缩放；白名单 cam-param-guard.js:59（Wave2B·D4）；宏拼写依据 12-宏语言语法.md:179；Wave2B 报告 :42/:55/:61/:92'],
  ['shakeFreq', 'cam', 'A', 4, 'shake_freq=', 'no', 'handheld 抖动频率（Hz）；解析 macro-system.js:485/:489、序列化 :885、node 落点 cut-player.js:3674；执行器消费 cinematic.js:1442（缺省回退 2.5）；白名单 cam-param-guard.js:59；宏拼写依据 12-宏语言语法.md:180；Wave2B 报告 :43/:56/:93'],
  ['recipe', 'cam', 'I', 3, 'recipe=', 'no', '机位来自哪个组合配方（纯节点元数据，与 lane/copyOf 同级）；解析 macro-system.js:496/:498、序列化 :900、node 落点 cut-player.js:3711；导入期消费 cut-player.js:2225（recipe 落位把静态 cut 转 follow/orbit）+ 批量导出命名 cut-player.html:10641 recipeIdToChinese / :10818 / :10846 + sidecar 归档 :10845；播放执行层不读（cam-param-guard.js:77-83 明示「不由执行层消费」）；白名单 cam-param-guard.js:85（Wave1A·B-P0）；宏拼写依据 12-宏语言语法.md:199；02-机位配方系统手册 :82/:197；分类先例 seqGroup/attachTo：仅导入期/导出链消费 ⇒ exec=3 + NO_EXEC'],
  ['convergeId', 'cam', 'I', 3, 'convergeId=', 'no', '机位副本所属汇流组主节点 id（纯节点元数据）；解析 macro-system.js:497/:499、序列化 :901、node 落点 cut-player.js:3712、createCopy 侧写入 cut-player.html:16610/:16697；批量导出按 convergeId 分组聚合 cut-player.html:10661-10702 + sidecar :10845；播放执行层不读（cam-param-guard.js:77-83）；白名单 cam-param-guard.js:85；宏拼写依据 12-宏语言语法.md:200；02-机位配方系统手册 :82'],

  ['poseKeyframes', 'act', 'E', 4, 'no', 'no', '引擎专属：多关键帧序列'],
  ['poseMoves', 'act', 'E', 4, 'no', 'no', '引擎专属：序列内位移'],
  ['previewStart', 'act', 'E', 4, 'no', 'no', '引擎专属：预览起点'],
  ['previewEnd', 'act', 'E', 4, 'no', 'no', '引擎专属：预览终点'],
  ['transitionEasing', 'act', 'E', 1, 'no', 'no', '拒绝表死字段：全仓零消费，写了必丢（cam-param-guard.js:29）'],
];

// ══════════════════════════════════════════════════════════════════
// 2. 12 列：路径 + 载体类型 + 实测语料
// ══════════════════════════════════════════════════════════════════
// 2. 12 列：路径 + 载体类型 + 实测语料
//    ★ 第7轮抽样型返工：语料从「每格式 1 份」扩成「每格式 2 份合并」。
//      原版单份样本只触发约 8~10 个格式可承载字段，其余全标 o（样本未产出），
//      把「样本没触发」误读成「算法缺口」= 例子当方法论。现合并第二组样本
//      覆盖相机/运镜/空间字段（shot/lens/rig/azimuth/distance/…），降低假阴性。
//      o 的语义同步修正：从「算法没写」改为「样本未产出，需代码级确认」。
// ══════════════════════════════════════════════════════════════════
const STORY = [
  // 样本 1A：日常动作链（原版）
  '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。',
  // 样本 1B：情绪+时序+空间锚定（第7轮新增，覆盖 facing/target/position 语义）
  '夜幕降临，英雄独自站在城墙上眺望远方。三秒后他猛然转身，紧张地拔出长剑。守卫从暗处走出，缓缓靠近英雄。',
].join('\n');

const SB = [
  // 样本 2A：基础两镜（原版）
  '镜头1 (0-2.6s)：远景·俯视 | 英雄走进场景 → 降镜',
  '镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位',
  // 样本 2B：含距离/轨迹/多景别（第7轮新增，覆盖 distance/trajectory/多 view）
  '镜头3 (6.2-9s)：特写·仰拍 距离3 | 英雄面部特写 → 推镜',
  '镜头4 (9-12s)：全景·鸟瞰 距离15 | 城墙全貌 → 弧线环绕',
].join('\n');

const MAC = [
  // 样本 3A：场景+人物+动作+基础镜头（原版）
  '[场景]', 'type=forest', 'time=night', 'weather=rain', 'fog=0.3',
  '[人物A]', 'skin=hero', 'pos=-4,15,0', '0.5: sit dur=2.5 intensity=0.8', '3.1: walk path=-4,15,0;0,15,0 dur=2',
  '[人物B]', 'skin=guard', 'pos=4,15,0', '6.1: nod dur=1',
  '[镜头]', '0.5: cut shot=wide view=high', '3.1: cut shot=close',
  '[字幕]', '3: A "你好" dur=2',
  // 样本 3B：相机参数+运镜+空间关系（第7轮新增，覆盖 lens/support/rig/azimuth/distance/elevation/…）
  '[场景]', 'type=city', 'time=day', 'weather=clear',
  '[人物A]', 'skin=hero', 'pos=0,15,0',
  '0: walk path=0,15,0;10,15,0 dur=3 speed=2',
  '3: face target=B dur=1 facing=0,0,1',
  '4: run path=10,15,0;20,15,0 dur=2',
  '[镜头]',
  '0: orbit shot=wide view=level dist=8 az=45 elev=30 radius=5 height=3 center=0,15,0 angle=0 offset=1',
  '3: follow shot=medium view=low lens=telephoto support=tripod relation=follows anchor=head rig=pan_left to=0,15,0 lookAt=A heightBias=1',
  '6: cut shot=close view=level launchAz=90',
  '',
].join('\n');

const COLS_ALL = [
  ['1→2 local', 'story_to_storyboard', 'local', STORY, 'sb'],
  // ★ 实测：api 的「2」层产物是**宏语法**（`[场景] type=` / `[镜头] 0: cut shot=`），
  //   不是 local 的 `镜头N (a-b s)：景别·视角 | …` 分镜语法 ⇒ 载体按 mac 计。
  ['1→2 api', 'story_to_storyboard', 'api', STORY, 'mac'],
  ['1→3 local', 'story_to_macro', 'local', STORY, 'mac'],
  ['1→3 api', 'story_to_macro', 'api', STORY, 'mac'],
  ['2→1 local', 'storyboard_to_story', 'local', SB, 'story'],
  ['2→1 api', 'storyboard_to_story', 'api', SB, 'story'],
  ['2→3 local', 'storyboard_to_macro', 'local', SB, 'mac'],
  ['2→3 api', 'storyboard_to_macro', 'api', SB, 'mac'],
  ['3→1 local', 'macro_to_story', 'local', MAC, 'story'],
  ['3→1 api', 'macro_to_story', 'api', MAC, 'story'],
  ['3→2 local', 'macro_to_storyboard', 'local', MAC, 'sb'],
  ['3→2 api', 'macro_to_storyboard', 'api', MAC, 'mac'],
];
// --local-only：只跑 6 条 local 确定性列（离线可跑、可作契约）；全量 12 列需 5010。
const COLS = LOCAL_ONLY ? COLS_ALL.filter(c => c[2] === 'local') : COLS_ALL;

// ── 实测：每列产出里实际出现的「字段证据」 ─────────────────────────
// 宏列：按 key 拼写命中；分镜列：按分镜语法槽位命中；故事列：无结构化位
const out = {};
for (const [label, key, mode, input, kind] of COLS) {
  reg.setConvertMode(mode);
  try { out[label] = (await reg.convert(key, input)).output || ''; } catch (e) { out[label] = ''; }
}

const SHOT_CN = /大远景|中远景|中近景|大特写|远景|中景|特写|过肩|主观视点|主观视角|鸟瞰|仰角|仰拍|俯角|俯拍|近景|全景|微距景别/;
const sbHits = t => ({
  shotType: SHOT_CN.test(t),
  view: /[·•](俯视|仰视|平视)/.test(t) || /view=(low|high|level)/.test(t),
  distance: /距离\s*\d+|\bdist=/.test(t),
  trajectory: /→\s*[^\s|→][^|→]*$/.test(t),  // 收窄到行尾尾段，对齐translation-engine.js:249贪婪取尾段；动作链箭头不误判
  duration: /\(\s*[\d.]+\s*[-~—]\s*[\d.]+\s*s\s*\)/.test(t),
});

function cellFor(field, spell, sbSlot, kind, text) {
  if (kind === 'story') return 0;                       // 故事文本无结构化位
  if (kind === 'sb') {
    // 分镜载体：只认 4 个槽位
    if (!sbSlot || sbSlot === 'no' || sbSlot === 'partial') return 0;
    if (sbSlot === 'implicit') return /^镜头\d+\s*\(/m.test(text) ? 2 : 1;
    if (sbSlot === 'range') return /\(\s*[\d.]+\s*[-~—]\s*[\d.]+\s*s\s*\)/.test(text) ? 2 : 1;
    const h = sbHits(text);
    const map = { slot1: 'shotType', slot1b: 'view', slot3: 'distance', slot4: 'trajectory' };
    return h[map[sbSlot]] ? 2 : 1;
  }
  // 宏载体：格式可承载 = 有 key 拼写；产出 = 文本里出现
  if (spell === 'no' || spell === 'derived') return 0;
  if (spell === 'positional') return /^\s*[\d.]+:/m.test(text) ? 2 : 1;
  // ★ position 特殊处理：pos= 同时出现在角色头（[人物A] pos=）和动作行（0.5: sit pos=）
  //   只认动作行中的 pos=（行首为时间戳），排除角色头误报
  if (field === 'position') {
    const hit = /(?:^|\n)\s*\d+(?:\.\d+)?:[^\n]*\bpos=/.test(text);
    return hit ? 2 : 1;
  }
  const hit = text.includes(spell);
  return hit ? 2 : 1;
}

// 宏列里「产出」之后还能到 L/E 的判定：看导入是否落地 + 执行是否消费
// ★ 第59轮 P0 重校：不再采信旧注记，逐字段扫写入点（判据第7项自检守这条）。
//   trajectory → `macro-system.js:585` 写 `cam.trajectory`；`:973-974` 序列化出口；
//                `macroToStoryboard` 的 trajByTime 读 ⇒ **移出 NO_LAND**；执行层零消费 ⇒ 保留 NO_EXEC（封顶 L）。
//   blend2d    → `macro-system.js:681` 写 + `cut-player.js:3043`/`:3662` 对称回搬 +
//                `cinematic.js:1863`/`:1881` 条件调 setMoveBlend2D ⇒ **移出 NO_LAND 且移出 NO_EXEC**（端到端）。
//   characterId→ 全仓无 `(cam|node|action|act).characterId =` 写入点；`cam-param-guard.js:28` 拒绝表写了必丢 ⇒ 保留。
const NO_LAND = new Set();   // WP14-H：characterId 已移出（combat-interaction.mjs:896 真实写入，cut-player.js:2077 真实消费）
const NO_EXEC = new Set(['trajectory', 'speed', 'attachTo', 'seqGroup',
  'recipe', 'convergeId']);  // seqGroup/attachTo 仅导入期重映射；recipe/convergeId 仅导入期落位与批量导出链消费，播放执行层不读（cam-param-guard.js:77-83）
// 值域断裂：api 常产方向词/角色符号。第89轮起 IR 侧已有方向词归一（规则11b）+ 怪词硬校验，
// 本集合降级为保守封顶（api 列不升 E），清单单一真源 = macro-ir.js FACING_FIELDS（C8）。
const VALUE_BREAK = new Set(FACING_FIELDS);
// cell级verified_E：探针实证端到端后，跳过exec===3一律不升E的保守降级。
// 仅限「exec=3但该语境下条件恒成立」的单格，禁止字段级整行放行。
// 第242轮探针验证：target@2→3loc（face动作行target必被cinematic.js:1606消费）
const VERIFIED_E = new Set(['target@2→3 local']);
function upgrade(field, raw, exec, kind, mode, colLabel) {
  if (kind !== 'mac' || raw < 2) return raw;
  if (NO_LAND.has(field)) return 2;            // 产出但落地丢
  if (exec === 1 || NO_EXEC.has(field)) return 3; // 落地但无消费者
  if (exec === 3 && !VERIFIED_E.has(`${field}@${colLabel}`)) return 3; // △条件消费：最多L；verified_E格跳过
  if (VALUE_BREAK.has(field) && mode === 'api') return 3; // api值域断裂：方向词被解析器丢弃，最多L
  return 4;                                    // 落地且消费（exec=4且非值域断裂，或verified_E格）
}

const CODES = { 0: '·', 1: 'o', 2: 'G', 3: 'L', 4: 'E' };
/** 分镜列的「已产出」用 S（须再经 2→3 才能落地），与宏列的 G（落地丢）区分开 */
const renderCell = (c, kind) => (c === 0 ? '·' : (kind === 'sb' && c === 2) ? '**S**' : `**${CODES[c]}**`);

// ── 生成矩阵 ──────────────────────────────────────────────────────
const rows = F.map(([field, side, duty, exec, spell, sbSlot, note]) => {
  const cells = COLS.map(([label, , mode, , kind]) => {
    const raw = cellFor(field, spell, sbSlot, kind, out[label] || '');
    return upgrade(field, raw, exec, kind, mode, label);
  });
  return { field, side, duty, exec, spell, sbSlot, note, cells };
});

// ── 统计 ──────────────────────────────────────────────────────────
const cnt = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, S: 0 };
rows.forEach(r => r.cells.forEach((c, ci) => {
  if (COLS[ci][4] === 'sb' && c === 2) cnt.S++; else cnt[c]++;
}));
const cellOf = (c, ci) => (COLS[ci][4] === 'sb' && c === 2) ? 'S' : String(c);
const total = rows.length * COLS.length;
const dutyA = rows.filter(r => r.duty === 'A');
const dutyA_cells = dutyA.length * COLS.length;
const dutyA_nonzero = dutyA.reduce((a, r) => a + r.cells.filter(c => c > 0).length, 0);
const dutyA_produced = dutyA.reduce((a, r) => a + r.cells.filter(c => c >= 2).length, 0); // S/G/L/E
const dutyA_gap = dutyA.reduce((a, r) => a + r.cells.filter(c => c === 1).length, 0);      // o
const evidenceA = cnt[4] + cnt[3] + cnt[2] + cnt.S;   // 实测 + 代码双证
const evidenceB = cnt[1];                             // 代码可证「可承载未产出」
const evidenceC = cnt[0];                             // 载体决定的不适用
const localE = rows.reduce((a, r) => a + r.cells.filter((c, ci) => COLS[ci][2] === 'local' && c === 4).length, 0);
const apiE = cnt[4] - localE;  // api侧E = 总E - localE（单次抽样可能产出，非契约）
// 全部「承载宏语法」的列里都未产出的字段（本表自算，不引用旧结论）
const MAC_COLS = COLS.map((c, i) => [c, i]).filter(([c]) => c[4] === 'mac');
const neverProduced = rows.filter(r => r.duty === 'A'
  && MAC_COLS.every(([, i]) => r.cells[i] === 1)).map(r => r.field);

// ── Markdown ──────────────────────────────────────────────────────
const DUTY_CN = { A: '算法应产出', D: '派生', I: '内部', E: '引擎专属' };
const EXEC_CN = { 4: '✓消费', 3: '△条件', 2: '⇄换算', 1: '✗无', 0: '✗丢失' };
const md = [];
md.push('# node 字段 × 12 算法 · 权威对照表（机器生成）');
md.push('');
md.push('> **本表的地位**：`00-权威认知/` 的**主索引**。其他认知文件（CLI 手册 / 规格书 / 程序文件卡）按本表的行与列挂载。');
md.push('> 生成器：`盒子剪辑台/判据/Q237-matrix.mjs`｜字段清单：F数组硬编码80项 = Q162 现值 79 项 + trajectory（Q162 快照未收录，代码已有 `cam.trajectory` 落点；第59轮P0 已移出 NO_LAND。2026-11-09 六相机字段入表；第104轮 +anchorEnd；WP14-H +playback；WP20-7b +w9Coverage/w9CoverageKey；WP32 +pathSource；启动时断言集合一致）');
md.push(`> 语料：故事 / 自由文本分镜 / 满配宏 各一份（固定，可复跑）｜生成时间：${new Date().toISOString().slice(0, 19)}`);
md.push(`> **本次生成 api 列的 LLM 能力：${LOCAL_ONLY ? '未调用（--local-only，仅 6 条 local 确定性列）' : (globalThis.__Q237_LLM_OK === true ? '可用（api 列 = LLM 抽样）' : globalThis.__Q237_LLM_OK === false ? '不可用（api 列 = 服务端降级链产物，非 LLM 抽样；「api 列是抽样」的抖动口径不适用于本表）' : '未知（health 无 capabilities 字段）')}**`);
md.push('');
md.push('## 0. 直接回答：这张表现在能填到什么程度');
md.push('');
md.push(`**${rows.length} 行 × ${COLS.length} 列 = ${total} 格，全部有值，没有一个空格。** 但"有值"分三档，能当判据用的只有第一档：`);
md.push('');
md.push('| 档 | 含义 | 格数 | 占比 | 能不能用来约束代码 |');
md.push('|---|---|---:|---:|---|');
md.push(`| **A 双证** | 实测语料里出现 + 代码证实落 node / 被执行 | **${evidenceA}** | ${(evidenceA / total * 100).toFixed(1)}% | ✅ 可以，作为"已对齐"的基线 |`);
md.push(`| **B 代码可证** | 载体格式**能**写该键，但样本未产出（o）——需代码级确认真缺口 vs 样本未触发 | ${evidenceB} | ${(evidenceB / total * 100).toFixed(1)}% | ⚠ 可以当**待排查清单**，不能直接当「算法缺口」 |`);
md.push(`| **C 载体不承载** | 该路径输出物没有这个结构化位（·） | ${evidenceC} | ${(evidenceC / total * 100).toFixed(1)}% | ✅ 可以，作为"不必补"的依据 |`);
md.push('');
md.push(`- 只看「算法应产出」的字段（${dutyA_cells} 格）：**已产出 ${dutyA_produced} 格（${(dutyA_produced / dutyA_cells * 100).toFixed(1)}%）**、**样本未产出 ${dutyA_gap} 格（${(dutyA_gap / dutyA_cells * 100).toFixed(1)}%，= 待排查清单，需代码级确认）**、载体装不下 ${dutyA_cells - dutyA_nonzero} 格。`);
md.push(`- **真正端到端跑通的（E）只有 ${cnt[4]} 格（${(cnt[4] / total * 100).toFixed(1)}%）**，其中 local 侧 ${localE} 格（确定性可复现），api 侧 ${cnt[4] - localE} 格（单次抽样）。`);
md.push(`- **落地但不被执行消费的（L）${cnt[3]} 格；产出了但落地丢的（G）${cnt[2]} 格**——这两类是真缺陷，不是缺口。`);
md.push('');
md.push('> 换句话说：**这张表今天已经能把"该补什么"和"补了也没用"分开**，但"补完是否真跑通"仍需逐字段端到端探针（B→A 升级），');
md.push('> 那部分是下一轮的工作量，不是文字工作。');
md.push('');
md.push('## 图例');
md.push('');
md.push('> **读法**：`o` = 样本未产出（载体能写但**本轮语料**没触发，**需代码级确认是真缺口还是样本未触发**）；`G` = 产出了但 node 落地丢；`L` = 落地了但执行器不消费；`E` = 端到端通了；`·` = 该路径输出物没有这个结构化位。');
md.push('> ★ 落地分层（第59轮 P0 重校，WP14-H 更新）：NO_LAND 现为空集（characterId 已由 combat-interaction.mjs:896 真实写入、cut-player.js:2077 消费）。`trajectory` 有落点（macro-system.js:585）但执行层零消费 ⇒ 封顶 L；`blend2d` 落点 + 对称回搬 + 执行全通 ⇒ 可到 E；`easing` 仅汇流族条件消费 ⇒ 封顶 L；`isMovement` 挂载路径被 buildMacro 重算覆盖。');
md.push('');
md.push('| 码 | 含义 |');
md.push('|---|---|');
md.push('| **E** | 端到端执行：产出 → 落 node → 执行器消费 |');
md.push('| **L** | 已落 node，但执行器不消费 / 条件消费 |');
md.push('| **G** | 已产出（文本里有），但 node 落地丢失 |');
md.push('| **S** | 分镜列专用：已产出（有槽位且有值），须再经 2→3 才能落地 |');
md.push('| **o** | 载体格式**能**承载，但样本未产出（需代码级确认：真缺口 or 样本未触发） |');
md.push('| **·** | 载体不承载（该路径输出物没有这个结构化位） |');
md.push('');
md.push('');
md.push('## 载体分类（实测首行，决定每列能填到哪一层）');
md.push('');
md.push('| 列 | 载体 | 产出首行（实测） |');
md.push('|---|---|---|');
COLS.forEach(([label, , , , kind]) => {
  const t = (out[label] || '').split('\n').find(l => l.trim()) || '（空）';
  const K = { mac: '宏语法', sb: '分镜语法', story: '自然语言' }[kind];
  md.push(`| ${label} | ${K} | \`${t.trim().slice(0, 46).replace(/\|/g, '\\|')}\` |`);
});
md.push('');
md.push('> ★ **格式契约缺陷**：api 的 `1→2` / `3→2` 名义上是「分镜」，实际渲染出的是**宏语法**（`renderStoryboard` 输出 `[镜头] 0: cut shot=…`）。');
md.push('> 与 local 的 `镜头N (a-b s)：景别·视角 | …` **互不认**——`parseShotLine` 不认 `0: cut`，`parseBlocks` 不认 `镜头N (`。⇒ 同一个「2」在两种模式下是两种语言。');
md.push('');
md.push('> ★★ **api 列是抽样，不是契约**：同一输入连跑 3 次 `story_to_macro`，产出键数 **11 / 11 / 8**；');
md.push('> `face_start` / `face_end` / `path` 三次不同定。⇒ **api 列只能读作「可能产出集」**，不能冻结成期望值；');
md.push('> local 列是确定性算法，可作契约。');
md.push('');
md.push('## 主表');
md.push('');
md.push('| # | 字段 | 侧 | 职责 | 执行层 | ' + COLS.map(c => c[0].replace(' ', '<br>')).join(' | ') + ' |');
md.push('|---:|---|---|---|---|' + COLS.map(() => ':-:').join('|') + '|');
rows.forEach((r, i) => {
  md.push(`| ${i + 1} | \`${r.field}\` | ${r.side} | ${DUTY_CN[r.duty]} | ${EXEC_CN[r.exec]} | `
    + r.cells.map((c, ci) => renderCell(c, COLS[ci][4])).join(' | ') + ' |');
});
md.push('');
md.push('## 填充度');
md.push('');
md.push('| 指标 | 数值 |');
md.push('|---|---|');
md.push(`| 行数（node 字段） | ${rows.length} |`);
md.push(`| 列数（算法） | ${COLS.length} |`);
md.push(`| 总格数 | ${total} |`);
md.push(`| E(local 确定性) | ${localE}（${(localE / total * 100).toFixed(1)}%，可复现、可作契约） |`);
md.push(`| E(api 抽样) | ${apiE}（${(apiE / total * 100).toFixed(1)}%，单次抽样可能产出，非契约） |`);
for (const [k, label] of [[3, 'L'], [2, 'G'], ['S', 'S'], [1, 'o'], [0, '·']]) {
  md.push(`| ${label} | ${cnt[k]}（${(cnt[k] / total * 100).toFixed(1)}%） |`);
}
md.push(`| 「算法应产出」行数 × 列 | ${dutyA_cells} |`);
md.push(`| 其中已产出（S/G/L/E） | ${dutyA_produced}（${(dutyA_produced / dutyA_cells * 100).toFixed(1)}%） |`);
md.push(`| 其中可承载但未产出（o，待补） | ${dutyA_gap}（${(dutyA_gap / dutyA_cells * 100).toFixed(1)}%） |`);

// ── 证据强度（回答「能填到什么程度」） ──────────────────────────
md.push('');
md.push('## 证据强度（这张表现在能信到什么程度）');
md.push('');
md.push('| 级别 | 含义 | 格数 | 占比 | 升级条件 |');
md.push('|---|---|---:|---:|---|');
md.push(`| **A 双证** | 实测语料出现 + 代码证实落地/执行 | ${evidenceA} | ${(evidenceA / total * 100).toFixed(1)}% | 已可作判据 |`);
md.push(`| **B 代码可证** | 载体格式能写该键，但本语料未产出（o） | ${evidenceB} | ${(evidenceB / total * 100).toFixed(1)}% | 需逐字段造输入实测一次 → 可升 A/G |`);
md.push(`| **C 载体不承载** | 该路径输出物没有这个结构化位（·） | ${evidenceC} | ${(evidenceC / total * 100).toFixed(1)}% | 不需要升级（结构性 N/A） |`);
md.push('');
md.push(`> **结论**：表面 ${total} 格**全部有值**（无空格）；但**能当判据用的只有 A 级 ${evidenceA} 格**。`);
md.push('> B 级 ' + evidenceB + ' 格是「代码说它写得出来，但没见它写过」——这正是下一轮要逐字段实测补齐的部分。');
md.push('> 68 行元数据（职责/执行层）来自代码实读定位；其中 20 行经 Q238 真实播放实测、4 行（endAngle/revolutions/shakeAmp/shakeFreq）经 Wave2B 验证段实测（`_方块世界-过程归集/批量导出实施-20261108/手册/修正报告-Wave2B-orbit与shake.md:125-136` ALL PASS）、2 行（recipe/convergeId）经 Wave1A 宏语言往返实测（同目录 `修正报告-Wave1A-recipe断链.md:248-270`），其余 42 行为代码推断（未播放），不得当作已端到端验证。');

// ── 逐列缺口榜（用户真正要的：每个算法缺哪些字段） ────────────────
md.push('');
md.push('## 逐列缺口（只统计「算法应产出」的字段）');
md.push('');
md.push('| 列 | E 通 | L 落地未消费 | G 落地丢 | S 分镜已产出 | o 未产出 | · 载体不承载 |');
md.push('|---|---:|---:|---:|---:|---:|---:|');
COLS.forEach(([label, , , , kind], ci) => {
  const c = { 4: 0, 3: 0, 2: 0, 1: 0, 0: 0 };
  let sCnt = 0;
  for (const r of dutyA) {
    if (kind === 'sb' && r.cells[ci] === 2) sCnt++;
    else c[r.cells[ci]]++;
  }
  md.push(`| ${label} | ${c[4]} | ${c[3]} | ${c[2]} | ${sCnt} | ${c[1]} | ${c[0]} |`);
});
md.push('');
md.push('### 每条算法的「未产出」字段名单（o）');
md.push('');
md.push('> 这些是该算法**格式上完全能写、但实际没写**的 node 参数——补全清单的直接来源。');
md.push('');
COLS.forEach(([label, , , , kind], ci) => {
  if (kind === 'story') { md.push(`- **${label}**：不适用（产出为故事文本，无结构化参数位）`); return; }
  const gaps = dutyA.filter(r => r.cells[ci] === 1).map(r => r.field);
  if (kind === 'sb') {
    const got = dutyA.filter(r => r.cells[ci] === 2).map(r => r.field);
    md.push(`- **${label}**（分镜载体，槽位仅 4 个）：已产出 ${got.join(' ') || '（无）'}｜未产出 ${gaps.join(' ') || '（无）'}`);
    return;
  }
  const lost = dutyA.filter(r => r.cells[ci] === 2).map(r => r.field);
  md.push(`- **${label}**（${gaps.length} 项）：${gaps.join(' ') || '（无）'}`
    + (lost.length ? `　｜★ 已产出但落地丢：${lost.join(' ')}` : ''));
});

// ★ 第5轮：本脚本的产物**不落判据目录**。判据目录只放「可执行断言」与「它读的基准」，
//   生成物是过程产物（manifest 规则 1）。产物的唯一定点 = 00-权威认知/01-对照表/（见下方 writeFileSync）。
//   原先这里往 `判据/Q237-matrix.md` 与 `.csv` 各写一份，是「同一内容两个落点」，
//   且判据目录那份永远比认知库那份早一步（缺维护契约段），必被下方覆盖 ⇒ 纯粹的过程垃圾。
const csv = ['field,side,duty,exec,note,' + COLS.map(c => c[0]).join(',')]
  .concat(rows.map(r => [r.field, r.side, r.duty, r.exec, JSON.stringify(r.note || ''),
    ...r.cells.map((c, ci) => cellOf(c, ci))].join(','))).join('\n');

// ── 自检（把这张表当权威文件用，必须能自己防退化）─────────────────
// ★ api 列是 LLM 抽样、非确定（实测 story_to_macro 三次 11/11/8 键，face_start/face_end/path 不稳定）
//   ⇒ 稳定性断言只对 **local 列**（确定性）成立；api 列只断言「有产出」。
const checks = [];
checks.push(['行数 = Q162(79) + trajectory(Q162 未收录但代码有落点) = 80（2026-11-09 六相机字段；第104轮 anchorEnd；WP14-H playback；WP20-7b w9Coverage/w9CoverageKey；WP32 pathSource 入表）', rows.length === 80, rows.length]);
checks.push([`${COLS.length} 列全部有产出（无空列）`, COLS.every(c => (out[c[0]] || '').trim().length > 0),
  COLS.filter(c => !(out[c[0]] || '').trim()).map(c => c[0])]);
checks.push(['local 列 E 格数不低于基线 13（第242轮VERIFIED_E恢复target@2→3loc后从12回到13；exec=3一律不升E，仅verified_E白名单格例外）', localE >= 13, localE]);
// 第59轮 P0：NO_LAND 由上方集合单点定义，本处不得再抄一份字段名单（同一概念不许两张表）。
checks.push([`NO_LAND 在宏列不升 E（现 NO_LAND = {${[...NO_LAND].join(',')}}）`, [...NO_LAND].every(f => {
  const r = rows.find(x => x.field === f);
  return r && MAC_COLS.every(([, i]) => r.cells[i] <= 3);
}), [...NO_LAND].filter(f => { const r = rows.find(x => x.field === f); return !r || !MAC_COLS.every(([, i]) => r.cells[i] <= 3); })]);

// ★ 第59轮 P0 第7项自检：NO_LAND 与「真实赋值写入点」求交必须为空。
//   扫全仓 `(cam|node|action|act).<字段> =`；命中即说明该字段其实有落点 ⇒ NO_LAND 已失真，判 FAIL。
//   只看赋值（排除 `==`），跳过 _backup / 备份 / node_modules。
const WRITE_HITS = {};
(function scanWrites() {
  const SKIP = /(^|[\\/])(_backup|备份|node_modules|归档|过期文档)([\\/]|$)/;
  const walk = (dir, rel) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const rp = `${rel}/${ent.name}`;
      if (SKIP.test(rp)) continue;
      if (ent.isDirectory()) { walk(abs, rp); continue; }
      if (!/\.(js|mjs|html)$/.test(ent.name)) continue;
      let txt;
      try { txt = readFileSync(abs, 'utf8'); } catch { continue; }
      for (const f of NO_LAND) {
        const hits = txt.match(new RegExp(`\\b(?:cam|node|action|act)\\.${f}\\s*=[^=]`, 'g'));
        if (hits) (WRITE_HITS[f] = WRITE_HITS[f] || []).push(`${rp}×${hits.length}`);
      }
    }
  };
  for (const d of ['js', 'lib']) { const abs = path.join(ROOT, d); if (existsSync(abs)) walk(abs, d); }
})();
checks.push(['NO_LAND ∩ 真实赋值写入点 = ∅（第59轮P0第7项：命中即该字段有落点，须移出 NO_LAND）',
  Object.keys(WRITE_HITS).length === 0, WRITE_HITS]);
// F集合 vs Q162一致性断言（第66轮 L47-D 重校：F === Q162 ∪ {trajectory}）
try {
  const q162 = JSON.parse(readFileSync(path.join(ROOT, '判据', '基准', 'Q162-snapshot.json'), 'utf8'));
  const q162Fields = new Set(q162.fields.map(f => f.field));
  const fFields = new Set(F.map(f => f[0]));
  const EXTRA = new Set(['trajectory']);   // Q162 快照未收录；代码侧 macro-system.js:585 已有写入点（第59轮P0）
  const diff1 = [...fFields].filter(x => !q162Fields.has(x) && !EXTRA.has(x));
  const diff2 = [...q162Fields].filter(x => !fFields.has(x));
  checks.push(['F集合 === Q162 fields[] ∪ {trajectory}', diff1.length === 0 && diff2.length === 0,
    `F有Q162无:${diff1.join(',') || '无'} | Q162有F无:${diff2.join(',') || '无'}`]);
} catch (e) {
  checks.push(['F集合 vs Q162一致性（读取失败）', false, e.message]);
}
// 拒绝表死字段不得标exec=4（B5-3：防stale元数据）
checks.push(['拒绝表死字段transitionEasing不得标exec=4', (() => {
  const r = rows.find(x => x.field === 'transitionEasing'); return r && r.exec <= 1;
})(), rows.find(x => x.field === 'transitionEasing')?.exec]);
const failed = checks.filter(c => !c[1]);
console.log('\n[自检]');
for (const [name, ok, val] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  → ' + JSON.stringify(val)}`);

md.push('');
md.push('## 结构性结论（从表里读出来的五件事）');
md.push('');
md.push(`1. **${neverProduced.length} 个字段本次样本零产出**：所有承载宏语法的列（${MAC_COLS.map(([c]) => c[0]).join(' / ')}）在本次固定语料×api单次抽样下未产出——`);
md.push('   ' + neverProduced.map(f => '`' + f + '`').join(' ') + '。（非永久缺口，需多样本复测；换语料会改变此名单）');
md.push(`2. **落地分层（第59轮 P0 重校，WP14-H 更新）**：NO_LAND 为空集（characterId 已由 combat-interaction.mjs:896 真实写入、cut-player.js:2077 消费）。\`trajectory\` 落点在 \`macro-system.js:585\`、序列化在 \`:973-974\`、展示层 trajByTime 有读点，**执行层零消费** ⇒ 封顶 L；\`blend2d\` 写入 + 回搬 + \`setMoveBlend2D\` 执行全通 ⇒ 不再封顶；\`easing\` 仅汇流族条件消费（cam-param-guard.js:352）；\`isMovement\` 挂载路径被 buildMacro 重算覆盖。`);
md.push('3. **「2」层在两种模式下是两种语言**：local 出 `镜头N (a-b s)：景别·视角 | …`，api 出 `[场景] type=` + `[镜头] 0: cut shot=`；`parseShotLine` 与 `parseBlocks` 互不认。⇒ 12 条路径**不能自由组合**。');
md.push('4. **主体键不归一**：`subject`（cut/shot/rig）／`target`（follow/face）／`group+subjects`（converge）／`offset`（orbit 变体）。算法用 `target` 写 cut 就整段失效（第236轮 S2 实测：机位 x 全 0）。');
md.push('5. **门禁不查可播性**：`lintMacro` 6 条语法检查，对含必炸点的宏返回 `[]`；执行层 `try/catch` 吞错。⇒ 表里 G/L 两类缺陷**永远不会让回归变红**。');
md.push('');
md.push('## 如实登记（这张表现在还不能声称什么）');
md.push('');
md.push('- **api 8 列是 LLM 抽样，不是契约**：同一输入连跑 3 次 `story_to_macro`，产出 **11 / 11 / 8** 键，`face_start / face_end / path` 三次不同定。⇒ api 列只能读作「可能产出集」。**api 列的 E 格是单次抽样可能产出，不是端到端对齐契约；可作契约的 E 仅 local 侧确定性格。**');
md.push('- **facing/startFacing/endFacing 值域断裂**：解析器 `macro-system.js:436/:438/:439` 只吃数字弧度，api 常产出 `face=north`/`face_start=south`/`face=B` 等方向词或角色符号，被静默丢弃。⇒ 这三字段 api 列不升 E（最多 L）。');
md.push('- **每列只用 1 组语料**（故事×1 / 分镜×1 / 宏×1）。换语料会改变 B 档（o）的数量；local 列 E/G/L 由代码路径决定不随语料变，但 **api 列 E 来自单次 LLM 抽样，会随抽样抖动**。');
md.push('- **`o` 的判据是「载体能写」**，来自解析器代码（`parseCameraLine` 34 键 / `parseActionLine` 18 键 / 分镜 4 槽），**没有逐字段造输入验证过**。这是 B→A 升级的工作量。');
md.push('- **未覆盖**：浏览器按钮点击后的窗口回填、CLI 端到端、小地图/六方投影面。本表只覆盖「算法 → 宏/分镜文本 → node → 执行器」主链。');
md.push('- **`isMovement` 的 ✗/△ 不要误读**：它作为 node 字段无落点，但挂载镜头的 isMovement 由 `action.type` 重导出，功能不缺。');
md.push('');
md.push('## 维护契约（当权威文件用的规则）');
md.push('');
md.push('### 口径对照（58 / 68 / 79 / 80）');
md.push('');
md.push('| 口径 | 含义 | 数量 | 事实源 |');
md.push('|---|---|---:|---|');
md.push('| 58 | CLI护栏白名单现值 = CAM_NODE_FIELD_WHITELIST（四来源①②③④并集；含 Wave2B 六键；第104轮 +anchorEnd；第66轮时为 47） | 58 | `cam-param-guard.js` CAM_NODE_FIELD_WHITELIST |');
md.push('| 68 | CLI护栏写入口 = 白名单58 ∪ 拒绝表10 | 68 | `cam-param-guard.js` CAM_NODE_FIELD_UNION |');
md.push('| 79 | Q162代码实读 node 字段全集（含 inNodeWrite=false 的镜像/旁路字段；WP32 +pathSource） | 79 | `Q162-snapshot.json` fields[]（第104轮 anchorEnd；WP14-H playback 入集；WP32 pathSource 入集） |');
md.push('| 80 | 权威表行集 = 79 + trajectory（Q162 未收录；代码侧 `macro-system.js` 有写入点，执行层零消费） | 80 | 本表F数组（启动断言与Q162差集恰为 trajectory） |');
md.push('');
md.push('差集：77 有 76 无 = `trajectory`；76 有 58 无 = 18 项（poseKeyframes/poseMoves/previewStart/previewEnd 引擎专属 4 项 + id/nodeId/label/triggers/category/oneshot/animState/characterId/speed/transitionEasing 派生与主键 9 项 + 第61~64轮补行的 copyOf/propOverrides/side/seqGroup 4 项 + WP14-H playback 1 项；anchorEnd 同时在 Q162 与白名单内，不进此差集）。三口径服务不同问题（写入门/落点数/权威行集），互不矛盾。');
md.push('');
md.push('### 排除字段登记');
md.push('');
md.push('| 字段 | 处置 | 证据 |');
md.push('|---|---|---|');
md.push('| `characterId` | **已入表**（第66轮 L47-D）：Q162 已收录，行集不再排除；标 D/derived/exec=1（派生镜像，写了必丢） | 写入 `cut-player.js:886/:2576`；拒绝表 `cam-param-guard.js:28` |');
md.push('');
md.push('### 规则');
md.push('');
md.push('1. **行集冻结**：80 行 = Q162 现值 79 项 + trajectory（Q162 快照未收录，代码已有落点）。新增字段必须同时给出「侧 / 职责 / 执行层 / 宏拼写 / 分镜槽位」五项，缺一项不许进表。');
md.push('2. **载体必须实测**：每列首行由生成器实跑打印（见上「载体分类」），不得手填。');
md.push('3. **E 格必须有端到端证据**：E = 产出→落 node→执行器消费；local 列 E 可作契约（确定性可复现）；**api 列 E 是单次抽样可能产出，不是契约**，不得当作已端到端对齐的证据。upgrade() 对 exec=3（△条件）一律不升 E，对值域断裂字段（facing/startFacing/endFacing）api 列不升 E。');
md.push('4. **生成器自检**：行数 80 / 空列 / local E 格数不下降 / NO_LAND 宏列不升 E / NO_LAND ∩ 真实赋值写入点 = ∅ / F集合与Q162一致性（∪{trajectory}）/ 拒绝表死字段不得标exec=4，**七项**任一 FAIL 即视为表已失真，不得引用。');

// 产物唯一定点：**顶层权威库**（单一生成器 ⇒ 副本不会漂移）。判据目录不落任何生成物。
// --no-write（第66轮 L47-D②）：纯比对模式，不落盘 —— P-l47d-matrix-compare 据此把
//   本生成器的自检接线进离线套件（sideEffect=none 诚实：无旗标时写盘能力真实存在）。
if (!NO_WRITE) {
  writeFileSync(path.join(ROOT, '..', '00-权威认知', '01-对照表', 'node字段×12算法-对照表.md'), md.join('\n') + '\n');
  // CSV 同步放一份到权威目录（供表格工具直接打开）
  writeFileSync(path.join(ROOT, '..', '00-权威认知', '01-对照表', 'node字段×12算法-对照表.csv'), csv + '\n');
}

// ── 控制台 ────────────────────────────────────────────────────────
console.log(md.join('\n'));
console.log('\n[写出] ../00-权威认知/01-对照表/node字段×12算法-对照表.md / .csv');