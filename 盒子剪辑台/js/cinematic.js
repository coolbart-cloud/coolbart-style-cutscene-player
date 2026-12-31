/**
 * 镜头控制 + 时间线系统
 * 核心动画播放引擎：管理镜头运动、场景事件、时间线执行
 */

import * as THREE from 'three';
import { generateStructure } from './structures.js?v=202612292140';
// 【第 13 轮 W-12】动作过渡时长：宏 blend= → 角色一次性覆盖位 → 动作入口消费。
// 纯查表叶子模块（无依赖），不在这里再写一份默认值。
import { applyActionBlend } from './transition-config.js?v=202612292140';
import { selectSeekOneShotTargets } from './actions/seek-restore.mjs?v=202612292140';
import { resolveShotPose, resolveAnchorWorldPosition, computeGroupBounds, convergeShotPose, detectConvergence,
  resolveConvergeRadius,
  resolveLensFov, DEFAULT_FOV, applyRelationToPose, resolveSupport, resolveShotKey,
  SHOT_DISTANCE, // handheld shake 振幅按距离缩放的真值表（cinematic-grammar.js:97）
  lerpOrbitalPose, movementProgress, resolveOrbitalEndpoints,
  // 第103轮：V2 三分量运镜模型（摇/环绕概念分离）。默认关闭，见 RIG_EXEC_MODEL。
  rigTrajectoryV2, orbitalEndpointsV2,
  // 第139轮：view（视角语义）→ heightBias 唯一换算事实源。移动路径此前用
  //   `typeof viewAngle==='number' ? viewAngle : 0`，而 viewAngle 是字符串 ⇒ 恒 0
  //   ⇒ 移动动作上 view=low/high 静默失效（定点路径正常）＝「对不上」。
  resolveViewHeightBias,
  // 【本轮第149轮·P1修复】rigPath 起算 fov 的域内安全区间求值所需的三件事实源。
  //   · RIG_V2：运镜分量定义表（rigPath 只拿到 rig id，要拿 def.fov 必须查这张表）
  //   · resolveRigParams：把外部覆盖参数合并进 def（与 atFov 内部用的是同一个函数 ⇒ 同源）
  //   · FOV_DOMAIN：全局物理域 [12,120]（与 atFov 末尾的 rigFovClamp 同一个常量）
  //   ⚠️ 只**读**这三个符号，不改 RIG_V2 单例（与 resolveRigParams 的「铁律一」一致）。
  RIG_V2, resolveRigParams, FOV_DOMAIN,
  // 第22轮（E6）：v4 人体分段高常量，供兜底注视点/眼高对齐地表 + 体高，不再写死旧 17/16.5。
  V4_BODY,
  // 第104轮 W3：同镜锚点滑动进度/缓动/插值/景别默认起点。
  anchorSlideProgress, anchorSlideEase, lerpAnchorWorldPoint, defaultAnchorForShot,
} from './cinematic-grammar.js?v=202612292140';
// ★ 第88轮：执行层注视高度回喂——shot-critic 是只读叶子模块，双向 import 无循环。
import { recordExecutedLookHeight } from './shot-critic.js?v=202612292140';

/* ============================================================
 * 第103轮：执行层运镜模型开关（零回归保险）
 * ------------------------------------------------------------
 * 背景：执行层 camera_rig 此前用 20 个 cameraCtrl.orbit/spiral/moveTo
 *   硬编码魔数实现，而小地图画的是 rigTrajectory 的 at(s) —— 两套数学，
 *   实测偏差 6.49~17.84 格（「小地图 = 第二个播放器」这条铁律被破坏）。
 *
 * 根因不是角度数值错，而是**概念错**：pan_left/pan_right/whip_pan 用
 *   cameraCtrl.orbit 实现，而 orbit 的角增量恒为 2π → 三个「摇镜」实际
 *   都转了整整一圈。CAMERA_RIG_ACTIONS 的 note 甚至写着「绕主体水平左转」
 *   —— 数据模型本身就认为「摇 = 绕主体转」，而电影语义里两者正交。
 *
 * V2 模型把运镜拆成 pos/orient/fov 三个**正交分量**：摇镜机位不动只转朝向，
 *   环绕改位置且锁主体。朝向不再由位置反推，故「机位不动转朝向」得以表达。
 *
 * 开关取值：
 *   'legacy'   走原有 20 个魔数 case（保留为**逃生通道**，非默认）
 *   'rigPath'  走 rigTrajectoryV2 单一数学（每帧 at(s) 驱动）—— **第104轮起为默认**
 * 验证器：镜头算法/03-原型验证/verify-rig-v2-model103.mjs（29 断言）
 *           镜头算法/03-原型验证/verify-rig-family104.mjs（29 断言，守护 family 与实际运动一致）
 *
 * ── 第104轮切换默认值的依据（不是"新代码更好"，而是三条硬判据）──────────
 * ① 影响面已盘查：206 个验证脚本中**仅 7 个**真正执行 camera_rig/rigTrajectory，
 *    其余 199 个与运镜执行无关 → 切默认的回归半径可控，不是一次全量赌注。
 * ② legacy 路径本身是**已证实的 bug**：pan_left/pan_right/whip_pan 借
 *    cameraCtrl.orbit 实现，而 orbit 角增量恒为 2π → 三个摇镜实际转了整整一圈。
 *    「摇镜从未真正实现过」。保留 legacy 为默认 = 保留一个已知错误当基准。
 * ③ rigPath 已过三道关：V2 语义 29/29、执行层接线 22/22、真实浏览器回归 10/10。
 *
 * 回退方式（一行）：窗口注入 window.__RIG_EXEC_MODEL = 'legacy' 后刷新。
 * ───────────────────────────────────────────────────────────────────────
 */
export const RIG_EXEC_MODEL = (typeof window !== 'undefined' && window.__RIG_EXEC_MODEL)
  || 'rigPath';   // 第104轮起默认 rigPath —— legacy 保留为逃生通道

/* ============================================
   缓动函数
   ============================================ */
export const Easing = {
  linear: t => t,
  easeInQuad: t => t * t,
  easeOutQuad: t => t * (2 - t),
  easeInOutQuad: t => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
  easeInCubic: t => t * t * t,
  easeOutCubic: t => (--t) * t * t + 1,
  easeInOutCubic: t => t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  easeInOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
};

/* ============================================
   镜头控制器
   ============================================ */

/**
 * 移动动作类型判定（第97轮）——用于 camera_setup 判断"是否走首尾机位插值分支"。
 * 与 cut-player.js 的 isMovementType 保持同一事实源（移动类动作的类型名集合）。
 * 说明：不在此 import cut-player.js（避免循环依赖：cut-player 依赖本模块）。
 */
const MOVEMENT_ACTION_TYPES = new Set(['walk', 'run', 'fly', 'leap_fwd', 'leap_back', 'slide']);
export function isMovementActionType(t) {
  return typeof t === 'string' && MOVEMENT_ACTION_TYPES.has(t);
}

/* ============================================================
 * 【F09d】duration=0 的执行层归一（truthy 吞零值 —— 消费端残留）
 * ------------------------------------------------------------
 * 背景：旧行为 `action.duration || 默认值` 会把显式 0 吞成缺省。但 0 是合法值：
 *   · cut-player.js:3092 `camDefaultDuration`（镜头时长口径·单一事实源）明写
 *     「语义：duration 显式给出（**含 0**）即尊重；缺省才按类型（cut=0，其余=2）」
 *     且「cut 的**瞬时硬切（duration=0）**」——即 0 = 瞬时，是登记在案的合法值；
 *   · cut-player.js:3084 `camOrder` 注释：「0 是合法值，不能用 truthy 吞掉」；
 *   · 本文件 setRoll 注释：「duration ... 0=瞬时」，实现即 `if (duration <= 0)` 瞬时。
 *
 * ★ 为什么不能只把 `||` 换成 `??`（这是本轮的关键判据，不做表面修正）：
 *   执行层有 5 处 `elapsed / action.duration` 除法。0 直通后会除零：
 *     · 有界型（move/spiral/rigPath）`Math.min(x/0, 1)`：x>0 得 1 侥幸、x=0 得 **NaN**；
 *     · 周期型（orbit/orbitEllipse）无 clamp：`Math.cos(Infinity)` = **NaN ⇒ 画面炸裂**。
 *   故必须**同时**做两件事：调用点 `||`→`??`（不再吞 0）+ 除法点 0 安全（0=瞬时终态）。
 *
 * 【非 0 值零回归】`duration > 0` 两个函数的返回值与原式逐位相同。
 * 【null/NaN 顺带更安全】原式对 null 得 1（等价瞬时）、对 NaN 得 NaN（炸）；
 *   新式对 null/NaN 一律走瞬时分支 —— 严格优于原式，无行为回退。
 *
 * 【intensity 同族】`action.intensity || 1.0` 同样吞 0：intensity=0 是合法值
 *   （characters.js 明写「intensity<0.4 时完全 idle（冷淡）」，0 = 完全冷淡），
 *   被 `|| 1.0` 吞成满强度，语义完全相反。cut-player.js:2639 落盘侧早已是
 *   `act.intensity ?? 1.0`，本文件对齐该口径（0 → 0，不兜底）。
 * ============================================================ */
/** 有界动作进度：duration<=0 = 瞬时 ⇒ 直接终态 t=1。原式 `Math.min(elapsed / duration, 1)`。 */
export function actionProgress(elapsed, duration) {
  return duration > 0 ? Math.min(elapsed / duration, 1) : 1;
}

/**
 * 周期型轨道圈数（orbit/orbitEllipse 的 duration 是「一圈时间」）。
 * 进度是**连续多圈**的圈数，故不 clamp（clamp 会让环绕转满一圈就停＝改坏既有语义）。
 * duration<=0 =「一圈用 0 秒走完」⇒ 取 1 圈终态；cos/sin 以 2π 为周期，
 * 一圈终点与 startAngle 的落点重合 ⇒ 相机停在起始角，画面有限且确定（不炸）。
 */
export function orbitTurns(elapsed, duration) {
  return duration > 0 ? elapsed / duration : 1;
}

/* ============================================================
 * 【本轮第149轮·P1修复】rigPath 起算fov 的「域内余量」钳制
 * ------------------------------------------------------------
 * 【被修的缺陷（复核 Agent E 报 P1/N1，我已独立实测复现）】
 *   连播 3 次 `zoom_in` + `rigParams={total:1,amp:1}`：
 *     fov 55 → 92.309 → 120 → **冻结在 120**（fovDistinct=1，镜头不动）。
 *   冻结机制（三段各自成立，我在 F149-0.cjs 里逐段实测）：
 *     ① rigPath.update() 每帧 `this.camera.fov = pose.fov`（:717-720）
 *        ⇒ 下一镜头 rigPath 的 startFov 实参取 `camera.fov`（:1699/:1839/:1944）
 *        ⇒ **fov 跨镜头累积**（第 1 次的终点就是第 2 次的起点）。
 *     ② 累积把 fov 推到 atFov 末尾 rigFovClamp（cinematic-grammar.js:2684）的
 *        `FOV_DOMAIN.max = 120`（:1890）。
 *     ③ 一旦 startFov 已在 120，zoom 通道算出的 f = 2·atan(tan(60°)·k) 恒 > 120
 *        ⇒ 被 rigFovClamp 钳回 120 ⇒ 整条轨迹恒等于 120 ⇒ **静默冻结**。
 *
 * 【★ 诚实归因：这是既有缺陷，不是本轮 G5 修复引入的】
 *   决定性对照实验（F149-0.cjs 实验③）：用 `zoom_out` 连播 5 次 ——
 *   `zoom_out` 的 RIG_V2 内置定义是 `fov:{mode:'zoom',total:+1,amp:0.60}`，
 *   **完全不过 rigParams 通道**（传 null，与本轮修复无关）：
 *     #1 fov 55→79.58  #2 79.59→106.23  #3 106.24→120  #4 **120→120 冻结**  #5 冻结
 *   ⇒ 该冻结在 rigParams 通道出现之前就已存在（rigPath 是第103轮上线的）。
 *   本轮 G5 修复（rigPath 第 9 形参透传 rigParams）做的是把 zoom_in 从
 *   「默认收窄」变成「按用户幅度滑杆放宽」，于是**同一条链第 3 次就撞顶**
 *   （改前需第 4 次，因为默认 total=−1 是收窄方向，撞不到上限）。
 *   ⇒ G5 **没有制造**冻结，只是**把既有冻结的触发点从第 4 次提前到第 3 次**，
 *      并让它在「用户真的拖过幅度滑杆」时可见。
 *   本函数因此按「**修既有缺陷**」立论，不按「修本轮回归」立论。
 *
 * 【修法：起算 fov 预钳（不改动任何运镜数学）】
 *   物理事实：zoom 通道的整条轨迹 f(s) = 2·atan(tan(f0/2)·k(s))，
 *   其中 k(s)=1+total·amp·easing(s) 单调（前提③）⇒ f 单调
 *   ⇒ 整条轨迹落在 [f(0), f(1)] 区间内，**端点即极值**。
 *   ⇒ 若起算 fov 距上限不足「本镜头需要的放宽量」，则**无论怎么算都会撞钳**。
 *   本函数把 startFov 钳进「让本镜头的放宽量完整落在域内」的区间：
 *     放宽方向 k>1 ⇒ f(1) 是最大值，需 f(1) ≤ FOV_DOMAIN.max
 *     ⇒ 反解使 f(1)=Fmax 成立的 f0：f0 = 2·atan(tan(Fmax/2)/k)，取 min(传入值, 该值)。
 *
 * 【赖以成立的前提 —— 逐条列明；改任何一条都必须重测本函数】
 *   ① **只在 rigParams 真正覆盖 fov 分量时生效**（resolveRigParams 后 fov.total/amp 被覆盖）。
 *      不传 rigParams ⇒ 本函数**原样返回 startFov** ⇒ atFov 数学逐位不变
 *      ⇒ 「默认等价性」零回归（由 verify-p1p3p7-149判据 F 逐位比对证明）。
 *      【为什么必须这样限定】既有泄漏在 null 路径上同样存在（zoom_out 实测），
 *      但修null 路径会改动**改前既有行为**，违反「不传 rigParams 时逐位一致」这条硬要求。
 *      取舍：保默认零回归（硬要求）> 顺手修 null 路径的既有泄漏（软收益）。
 *      null 路径的泄漏**已如实登记为遗留风险**，本轮不偷偷改。
 *   ② **只有 zoom / linear 通道**参与本钳制。
 *      `hold` 通道 fov 恒等于 startFov，不存在「变化量」可钳；
 *      `dutch` 通道（dolly_zoom）的 fov 由**实际距离比**反解，其不变式是
 *      「主体占画幅恒定」，用 f0 上界去钳会**破坏该不变式** ⇒ 一律不钳。
 *   ③ **单调性依赖** MOVE_POS_EASING 全表曲线在 [0,1] 上单调递增
 *      （cinematic-grammar.js:1841-1850 逐条核对：linear/Quad/Cubic/Sine 全单调）。
 *      若日后往该表加**非单调**曲线（回弹/过冲类），f(s) 可能中途越界 ⇒ 本钳制失效。
 *   ④ **FOV_DOMAIN 是全局唯一定义**（cinematic-grammar.js:1890），
 *      与 atFov 末尾 rigFovClamp 用的是**同一个常量** ⇒ 二者永不打架；
 *      本函数**不写死 12/120**，改 FOV_DOMAIN 会自动跟随。
 *   ⑤ 本函数**只在 rigPath 建动作那一刻**求值一次（**不逐帧调用**）⇒ 零帧开销。
 *   ⑥ **不改** atFov / rigFovClamp / RIG_V2 / orbitalFollow / lerpOrbitalPose /
 *      三张距离表 / resolveShotKey —— 本轮只改执行层的**起算点选取**。
 * ============================================================ */
export function clampRigStartFovForDomain(rig, startFov, rigParams) {
  // —— 前提①：rigParams 必须真的覆盖了 fov 分量，否则**原样返回**（零回归的关键）——
  if (!rigParams || typeof rigParams !== 'object') return startFov;
  const defRaw = RIG_V2[rig];
  if (!defRaw || !defRaw.fov) return startFov;
  const def = resolveRigParams(defRaw, rigParams);
  if (!def || !def.fov) return startFov;
  const mode = def.fov.mode;
  // —— 前提②：只有 zoom / linear 通道存在「变化量」可钳 ——
  if (mode !== 'zoom' && mode !== 'linear') return startFov;
  const total = def.fov.total != null ? def.fov.total : 0;
  const amp = def.fov.amp != null ? def.fov.amp : 1;
  const kEnd = 1 + total * amp;      // s=1 时的 k（表内缓动均满足 easing(1)=1）
  if (!(kEnd > 0) || kEnd === 1) return startFov;   // 无变化或 k 非法 ⇒ 不动
  // —— 收窄方向 k<1：f(1) 是**最小**值，撞的是下限而非上限。
  //   按前提① 的取舍，本轮**不改**收窄/默认方向的既有行为（含其撞下限的既有泄漏），
  //   只修「放宽方向撞上限」这一路—— 它是 P1 报告的复现路径。
  if (kEnd < 1) return startFov;
  // —— 放宽方向 k>1：f 单调递增，f(1) 是最大值，需 f(1) ≤ FOV_DOMAIN.max ——
  // 反解 f0 上界：2·atan(tan(f0/2)·k) = Fmax ⇒ f0 = 2·atan(tan(Fmax/2)/k)
  const fMax = FOV_DOMAIN.max;
  const f0Cap = 2 * Math.atan(Math.tan(fMax * Math.PI / 360) / kEnd) * 180 / Math.PI;
  // 留余量：乘一个 <1 的安全系数，使终值**严格小于**上限。
  // 【为什么不能取等号】f(1) 恰好等于 max 时，末段一小区间会被 rigFovClamp 视作撞钳，
  //   浮点上又会造出一段平台 ⇒ fovDistinct 掉下来。留 0.1% 余量换端点严格在域内。
  const FOV_HEADROOM = 0.999;
  const f0Safe = f0Cap * FOV_HEADROOM;
  return startFov > f0Safe ? f0Safe : startFov;
}


// WP47：非零相机滚转用相机本地 Z 轴四元数后乘，不再改 Euler XYZ 的 z 分量。
// Euler XYZ 的 z 是预旋转分量，在带俯仰/方位角时并不等于视线轴滚转（实测偏差可达 178°）。
const _CAMERA_ROLL_AXIS = new THREE.Vector3(0, 0, 1);
const _CAMERA_ROLL_QUAT = new THREE.Quaternion();

export class CameraController {
  constructor(camera) {
    this.camera = camera;
    this.activeAction = null;   // 当前镜头动作
    this.followTarget = null;   // 跟随目标
    this.followOffset = new THREE.Vector3(10, 8, 10);
    this.followAnchorProvider = null;   // ★ 工单B：跟随看向锚点提供器（follow 专用，null=原逻辑）
    this.currentLookAt = new THREE.Vector3(0, 10, 0);
    // —— 镜头质感通道（补齐 dutch_tilt / handheld 的真实语义）——
    this.roll = 0;              // 绕视线轴翻滚角（弧度），dutch_tilt 用
    this._rollTarget = 0;       // roll 目标值
    this._rollVelocity = 0;     // roll 平滑过渡速度
    this.shake = 0;             // 手持抖动幅度（世界单位），handheld 用
    this._shakeTime = 0;        // 抖动相位时间
    // WP48：幂等 roll 记录（静态机位每帧不 lookAt 直接调 _applyRoll，必须先撤销上帧滚转）
    this._appliedRollAngle = 0;
    this._lastRolledQuat = new THREE.Quaternion();
    // WP48：相机地表净空护栏（groundHeightProvider(x, z, refY) 由持有 World 的主机注入）
    this.groundHeightProvider = null;
    this.minGroundClearance = 0.25;
    this.lastGroundClearance = null;
    this.groundClampCount = 0;
  }

  /**
   * 平滑移动镜头到目标位置
   * @param {number[]} to - 目标位置 [x, y, z]
   * @param {number[]} lookAt - 注视点 [x, y, z]
   * @param {number} duration - 持续时间（秒）
   * @param {string} easing - 缓动函数名
   */
  moveTo(to, lookAt, duration = 2, easing = 'easeInOutCubic') {
    this.activeAction = {
      type: 'move',
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(to[0], to[1], to[2]),
      startLookAt: this.currentLookAt.clone(),
      endLookAt: new THREE.Vector3(lookAt[0], lookAt[1], lookAt[2]),
      duration,
      elapsed: 0,
      easing: Easing[easing] || Easing.easeInOutCubic,
    };
    this.followTarget = null;
  }

  /**
   * 跟随角色
   * @param {THREE.Vector3|THREE.Group} target - 跟随目标
   * @param {number[]} offset - 偏移量 [x, y, z]
   * @param {number} duration - 过渡时间（保留签名兼容；当前 follow 无过渡插值消费方）
   * @param {function|null} [anchorProvider=null] - ★ 第33轮·工单B：锚点看向提供器
   *   () => {x,y,z}|null，每帧调用；命中时 lookAt = 锚点世界位（跟随指定部位），
   *   未命中/缺省回落原逻辑（target.position.y + 2）。零回归：缺省 null 走原分支。
   */
  follow(target, offset = [10, 8, 10], duration = 1, anchorProvider = null) {
    this.followTarget = target;
    this.followOffset.set(offset[0], offset[1], offset[2]);
    this.followAnchorProvider = anchorProvider || null;
    this.activeAction = null; // 停止当前移动动作
  }

  /**
   * 轨道插值跟随（第97轮）——移动动作的「首尾机位 + 中间函数」执行器。
   *
   * 与 follow 的本质区别（这是本轮的关键设计点）：
   *   follow    = 固定 offset 贴住人物，**不读进度、不做首尾插值**，只能表达"维持某个偏移"。
   *   orbitalFollow = 每帧重算：人物实时位置 × 插值中的球坐标(az/dist/elev)，
   *                   能表达"镜头从人物的这个方位/距离/俯仰，连续变到那个方位/距离/俯仰"。
   * 所以「首尾两个不同机位」无法用 follow 表达，必须独立执行器。
   *
   * 进度来源：movementProgress() 优先读人物自身的弧长进度（与人物朝向插值同源），
   *          退化时才用时间进度。因此镜头与人物**共用同一个进度**，严格同步。
   *
   * @param {object} charRef 人物实例（characters.js 的 VoxelCharacter，需可读 group.position / _moveWalkedLen / _moveTotalLen）
   * @param {object} camSpec { shotType, azimuth, distance, elevation, azimuthEnd, distanceEnd, elevationEnd, anchor, heightBias }
   * @param {number} duration 过渡时长（秒）；与人物移动时长一致时首尾严丝合缝
   * @param {string} easing 缓动名（只允许单调缓动）
   * @param {object} [opts] { now, startTime, shotKey }
   */
  orbitalFollow(charRef, camSpec, duration = 2, easing = 'easeInOutCubic', opts = {}) {
    this.followTarget = null;              // 与 follow 通道互斥（update 里 followTarget 优先，会 early return）
    this.activeAction = {
      type: 'orbital',
      charRef,
      spec: { ...camSpec },
      // 第152轮·修正①：小写景别别名（wide/closeup/…）必须归一化成大写标准 key，
      //   否则下游 lerpOrbitalPose 查 SHOT_DISTANCE/HEIGHT_OFFSET/LOOKAT_OFFSET 三张表
      //   全落 undefined → ?? 5 / ?? 0 兜底（与定点路径 resolveShotPose 归一化不一致）。
      shotKey: resolveShotKey(camSpec.shotType),
      duration: Math.max(duration, 0.001),
      startTime: opts.startTime != null ? opts.startTime : (opts.now != null ? opts.now : 0),
      elapsed: 0,
      // 缓动：兜底 easeInOutCubic（单调）。非单调缓动（elastic/back）会让机位中途回头，已在方案文档标注禁用。
      easing: Easing[easing] || Easing.easeInOutCubic,
      easingName: easing,
      // 端点快照：seek 快进时用于瞬移到终点
      _endOrbital: { azimuth: camSpec.azimuthEnd, distance: camSpec.distanceEnd, elevation: camSpec.elevationEnd },
    };
  }

  /**
   * 环绕某个点旋转
   * @param {number[]} center - 中心点 [x, y, z]
   * @param {number} radius - 半径
   * @param {number} height - 高度
   * @param {number} duration - 一圈时间
   * @param {number} startAngle - 起始角度
   * @param {number} [revolutions=1] - 圈数；Wave7 起默认 1（自停一圈）。显式传 null 才走无限转。
   * @param {number} [endAngle=null] - 弧度终点（与 revolutions 二选一，revolutions 优先）
   * @param {function|null} [anchorCenterProvider=null] - ★ 第33轮·工单B：环绕中心锚点提供器
   *   () => {x,y,z}|null，每帧调用；命中时圆心 x/z 与看向点用锚点世界位（height 仍为绝对机位高）。
   *   缺省 null ⇒ 恒用静态 center（逐位零回归）。
   */
  orbit(center, radius = 20, height = 15, duration = 8, startAngle = 0, revolutions = 1, endAngle = null, anchorCenterProvider = null) {
    this.activeAction = {
      type: 'orbit',
      center: new THREE.Vector3(center[0], center[1], center[2]),
      radius,
      height,
      duration,
      elapsed: 0,
      angle: startAngle,
      // Wave6 修复：运行时消费 revolutions/endAngle（Wave2-B 加了参数但函数签名未接）
      revolutions,
      endAngle,
      // ★ 工单B：锚点中心提供器（null=原静态 center 语义）
      anchorCenterProvider: anchorCenterProvider || null,
    };
    this.followTarget = null;
  }

  /**
   * 椭圆轨道环绕
   * @param {number[]} center - 中心点 [x, y, z]
   * @param {number} radiusX - X轴半径
   * @param {number} radiusZ - Z轴半径
   * @param {number} height - 相机高度（绝对Y坐标）
   * @param {number} duration - 一圈时间（秒）
   * @param {number} startAngle - 起始角度（弧度）
   * @param {number} tilt - 轨道倾斜角（弧度，0=水平）
   */
  orbitEllipse(center, radiusX = 20, radiusZ = 15, height = 15, duration = 8, startAngle = 0, tilt = 0) {
    this.activeAction = {
      type: 'orbitEllipse',
      center: new THREE.Vector3(center[0], center[1], center[2]),
      radiusX,
      radiusZ,
      height,
      duration,
      elapsed: 0,
      angle: startAngle,
      tilt,
    };
    this.followTarget = null;
  }

  /**
   * 设置镜头距离和角度（极坐标定位）
   * @param {number[]} target - 目标点 [x, y, z]
   * @param {number} distance - 距离
   * @param {number} azimuth - 方位角（水平旋转，弧度）
   * @param {number} elevation - 仰角（垂直角度，弧度，0=水平，正=俯视，负=仰视）
   * @param {number} duration - 过渡时间（秒）
   */
  setPolar(target, distance = 20, azimuth = 0, elevation = 0.5, duration = 1.5) {
    const x = target[0] + distance * Math.cos(elevation) * Math.sin(azimuth);
    const y = target[1] + distance * Math.sin(elevation);
    const z = target[2] + distance * Math.cos(elevation) * Math.cos(azimuth);
    this.moveTo([x, y, z], target, duration);
  }

  /**
   * 螺旋上升/下降环绕
   * @param {number[]} center - 中心点 [x, y, z]
   * @param {number} radius - 半径
   * @param {number} startHeight - 起始高度
   * @param {number} endHeight - 结束高度
   * @param {number} duration - 总时间（秒）
   * @param {number} rotations - 旋转圈数
   */
  spiral(center, radius = 20, startHeight = 10, endHeight = 25, duration = 6, rotations = 2) {
    this.activeAction = {
      type: 'spiral',
      center: new THREE.Vector3(center[0], center[1], center[2]),
      radius,
      startHeight,
      endHeight,
      duration,
      elapsed: 0,
      rotations,
    };
    this.followTarget = null;
  }

  /**
   * V2 运镜轨迹执行（第103轮）—— 与 orbit/spiral/moveTo 并列的第四类执行器。
   *
   * 区别：orbit/spiral 是「给定参数走一圈」，本执行器每帧调用
   *   rigTrajectoryV2(rig, ctx).at(s) 现算目标位姿 —— 单一数学来源，
   *   与小地图 drawCameraTrajectory 调的是**同一个函数**。
   *
   * ctx 每次调用时重建（主体会动、初始机位只在 s=0 取一次）：
   *   subject/curPos/curFov/curLookAt 全部取当前真实状态 → 语境自适应。
   *
   * @param {string} rig      RIG_V2 的 key
   * @param {number[]} center 环绕中心 [x,y,z]（主体位置）
   * @param {number[]} startPos 起始机位（s=0 的权威值）
   * @param {number[]} startLookAt 起始朝向
   * @param {number} duration 时长（秒）
   * @param {number} startFov 起始 FOV
   * @param {function} [subjectProvider] 每帧返回当前主体 {x,y,z}（用于主体移动时保持跟随）
   * @param {object} [whipTo]甩摇终点朝向（见 activeAction.whipTo 注释）
   * @param {object} [rigParams] **第149轮·G5修复** 运镜幅度覆盖参数（UI 幅度滑杆写入）。
   *   【为什么放在末尾】既有三处调用（camera_setup:1680 / camera_cut:1811 / camera_rig:1918）
   *   都按位置传前8 个实参，追加到末尾 ⇒ 不破坏任何现有调用位置。
   *   【默认值 = null 的零回归证明】update() 里读的是 `action.rigParams`，
   *   改前该字段在本执行器创建的动作上**从不存在** ⇒ 值为 `undefined`；
   *   改后为 `null`。二者喂给 resolveRigParams（cinematic-grammar.js:2222）
   *   都命中同一条 `if (!params || typeof params !== 'object') return defRaw;`
   *   ⇒ 返回**同一个 defRaw 引用** ⇒ at(s) 数学逐位不变。
   * @param {number} startFov **本轮第149轮·P1修复后** 不再直接采用调用方传入值，
   *   而是先过 clampRigStartFovForDomain（见 :147）做「域内余量」预钳。
   *   赖以成立的前提：① 不传 rigParams 时该函数**原样返回** ⇒ 逐位零回归；
   *   ② 只有 zoom/linear 通道参与钳制，hold/dutch 一律放行（dutch 的不变式不能碰）；
   *   ③ 求值只发生一次（建动作时），不逐帧调用 ⇒ 零帧开销。
   */
  rigPath(rig, center, startPos, startLookAt, duration = 2, startFov = DEFAULT_FOV, subjectProvider = null, whipTo = null, rigParams = null) {
    // 【本轮第149轮·P1修复】起算 fov 预钳（域内余量）——修「撞 FOV_DOMAIN 上限 ⇒ 静默冻结」。
    //   ★诚实归因：这是**既有缺陷**（rigPath 第103轮上线就带），不是本轮 G5 引入；
    //     G5 只是让 zoom_in 在用户拖了幅度滑杆时**放宽** fov，
    //     把既有冻结的触发点从「第 4 次」提前到「第 3 次」并使之可见。
    //     决定性对照：zoom_out（内置 total:+1，**不过 rigParams 通道**）连播 4 次同样冻结
    //     —— 见 已归档/F149-0.cjs 实验③ 与其 prechain 快照（过程实证已归集出仓；结论本身不依赖该文件）。
    //   【零回归边界】本函数在 rigParams 缺省时**原样返回**，故不传 rigParams 的调用
    //     （含收窄方向的 zoom_in、hold 通道的 pan/tilt、dutch 的 dolly_zoom）
    //     与改前**逐位一致**。
    const startFovSafe = clampRigStartFovForDomain(rig, startFov, rigParams);
    this.activeAction = {
      type: 'rigPath',
      rig,
      center: new THREE.Vector3(center[0], center[1], center[2]),
      startPos: new THREE.Vector3(startPos[0], startPos[1], startPos[2]),
      startLookAt: new THREE.Vector3(startLookAt[0], startLookAt[1], startLookAt[2]),
      // 【本轮第149轮·P1修复】存**钳制后**的起算 fov（不是调用方传入的原始值）。
      //   update() 每帧把它当作 ctx.curFov 喂给 rigTrajectoryV2（:713）——
      //   这是 fov 通道唯一的起算来源，故钳制只需在此处做一次（前提⑤零帧开销）。
      //   传 null rigParams 时 startFovSafe === startFov（同一数值）⇒ 逐位零回归。
      startFov: startFovSafe,
      duration: Math.max(0.05, duration),
      elapsed: 0,
      subjectProvider,
      // 【第109轮·whip_pan 阶段B】甩摇终点朝向（{lookAt:[x,y,z]} | 数字 yaw | null）。
      //   由 _executeAction 从 action.whipToSubject 运行时解析后传入；
      //   每帧喂给 rigTrajectoryV2 的 opts.whipTo，使甩动终点命中下一镜头主体朝向。
      //   null ⇒ 无衔接目标，退回固定 135°（与第103轮行为一致）。
      whipTo,
      // 【第149轮·G5 修复】运镜幅度覆盖参数（UI 幅度滑杆写入的 {total, amp, easing, pos/…}）。
      //   【原缺陷】update() 第695 行一直读 `action.rigParams`，但本执行器**从不写这个字段**
      //   ⇒ 三处调用点（camera_setup / camera_cut / camera_rig）传进来的 rigParams
      //   在此处被丢弃 ⇒ 「定点+运镜」时幅度滑杆完全无效（实测比值精确 1.000）。
      //   对照组orbitalFollow 走 spec.rigParams（:1634/:1750）⇒ 移动+rig 幅度有效。
      //   【与小地图同源】与小地图 computeTrajectoryPoints（cut-player.js:1211 → node.rigParams）
      //   读的是同一份数据 ⇒ 本修复正是恢复「画的 = 播的」。
      //   null ⇒ resolveRigParams 返原始 RIG_V2 定义 ⇒ 与第106轮逐位相同（零回归）。
      rigParams: rigParams || null,
    };
    this.followTarget = null;
  }

  /** 停止所有镜头动作 */
  stop() {
    this.activeAction = null; this.setShake(0);   // 【第248轮】stop=无镜头动作 ⇒ 抖动一并收掉（否则跨 play/seek 残留）
    this.anchorSlide = null;   // 第104轮 W3
    this.followTarget = null;
    this.followAnchorProvider = null;   // ★ 工单B：跟随看向锚点随 followTarget 一并清（防跨镜头残留）
    // 【第182轮·框架性修复】清 roll：rig 的 roll 由 rigPath 帧循环直接写 this.roll（:865，
    //   不经 setRoll 过渡），stop() 若不归零，dutch_tilt 播完的 0.35 会跨播放残留，
    //   贯穿后续所有镜头（主画面/A框/B框三方一致带着残留滚转）。
    //   第154轮已在 clearRollShake 修过「不清 this.roll」，但漏了 stop/reset 也应触发清理这个调用点。
    // 【第182轮·稳定性补正】同时清 _rollTarget/_rollTransitionRemaining：
    //   若 roll 是经 setRoll(angle,duration>0) 过渡通道设置的，仅清 this.roll 会被
    //   update() 的 roll 平滑块（:626 `_rollTransitionRemaining>0` 时持续推进 this.roll）下一帧拉回。
    //   完整清理三态，与 clearRollShake 口径对齐。
    this.roll = 0;
    this._rollTarget = 0;
    this._rollTransitionRemaining = 0;
    this._rollVelocity = 0;
    // WP37-01：禁止在这里直接写 camera.rotation.z = 0。
    // Three.js 的 lookAt 走四元数，相机朝 ±X 时 Euler XYZ 的 z 可能是 ±180°；
    // 强写 rotation.z=0 会按错误欧拉分解重算朝向，把 locked_off 过肩镜画面滚翻。
    // 零 roll 时 _applyRoll() 本就不写 Euler；此处只清 roll 状态。
  }

  /** 重置镜头到默认状态 */
  reset() {
    this.activeAction = null;
    this.anchorSlide = null;   // 第104轮 W3
    this.followTarget = null;
    this.followAnchorProvider = null;   // ★ 工单B：同 stop()，防残留
    this.currentLookAt.set(0, 10, 0);
    this.roll = 0;
    this._rollTarget = 0;
    this._rollTransitionRemaining = 0;
    this._rollVelocity = 0;
    // WP37-01：同 stop()，不直接写 camera.rotation.z；否则朝 ±X 的机位会被欧拉重算翻倒。
  }

  /**
   * 硬切 - 瞬间切换到新机位，无过渡
   * 这是电影剪辑中的"切"（cut），不是平滑过渡
   * @param {number[]} pos - 相机位置 [x, y, z]
   * @param {number[]} lookAt - 注视点 [x, y, z]
   * @param {number} fov - 视野角度
   */
  hardCut(pos, lookAt, fov) {
    this.activeAction = null;
    this.followTarget = null;
    this.anchorSlide = null;   // 第104轮 W3：新硬切清掉上一刀的锚点滑动，防跨镜残留
    this._shakeApplied = null; // 新基准位置已覆写，禁止下一帧再减旧切抖动偏移
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.currentLookAt.set(lookAt[0], lookAt[1], lookAt[2]);
    this.camera.lookAt(this.currentLookAt);
    if (fov && this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this._enforceGroundClearance();
  }

  // ═══ 第104轮 W3：同镜锚点滑动（机位不动，只插值 lookAt） ═══
  // 与 move/orbital 等 activeAction 正交：静态 cut 没有机位主动作，由 update() 每帧推进。
  // resolveStart/resolveEnd 是无参提供器，每帧返回锚点世界位（人物移动/动作中实时成立）。
  startAnchorSlide({ duration = 1.2, easing = null, resolveStart = null, resolveEnd = null } = {}) {
    this.anchorSlide = {
      elapsed: 0,
      duration: Math.max(Number(duration) > 0 ? Number(duration) : 1.2, 0.001),
      easing,
      resolveStart,
      resolveEnd,
    };
  }

  clearAnchorSlide() { this.anchorSlide = null; }

  /** 按进度 s 把相机朝向写到 A→B 插值点；端点缺失/无状态返回 false（调用方回落原 pose）。 */
  _applyAnchorSlide(s) {
    const st = this.anchorSlide;
    if (!st || !this.camera) return false;
    const p0 = typeof st.resolveStart === 'function' ? st.resolveStart() : null;
    const p1 = typeof st.resolveEnd === 'function' ? st.resolveEnd() : null;
    const k = anchorSlideEase(s, st.easing);
    const look = lerpAnchorWorldPoint(p0, p1, k);
    if (!look) return false;
    this.currentLookAt.set(look[0], look[1], look[2]);
    this.camera.lookAt(this.currentLookAt);
    return true;
  }

  /** seek/快进：直接落到指定进度（不依赖 elapsed 累加）；s>=1 时把计时填满。 */
  seekAnchorSlide(s) {
    if (!this.anchorSlide) return false;
    const clamped = Math.max(0, Math.min(1, Number(s) || 0));
    const ok = this._applyAnchorSlide(clamped);
    if (clamped >= 1) this.anchorSlide.elapsed = this.anchorSlide.duration;
    else this.anchorSlide.elapsed = clamped * this.anchorSlide.duration;
    return ok;
  }

  /**
   * 快速过渡 - 极短时间的平滑切换（0.3s），模拟"甩切"
   * @param {number[]} pos - 目标位置
   * @param {number[]} lookAt - 注视点
   * @param {number} fov - 视野
   * @param {number} duration - 过渡时间（默认0.3s）
   */
  quickTransition(pos, lookAt, fov, duration = 0.3) {
    this.activeAction = {
      type: 'move',
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(pos[0], pos[1], pos[2]),
      startLookAt: this.currentLookAt.clone(),
      endLookAt: new THREE.Vector3(lookAt[0], lookAt[1], lookAt[2]),
      duration,
      elapsed: 0,
      easing: Easing.easeInOutCubic,
      targetFov: fov,
    };
    this.followTarget = null;
  }

  /**
   * 设置镜头翻滚角（dutch_tilt 荷兰角真实通道）
   * 之前 dutch_tilt 用 orbitEllipse 的轨道倾斜近似斜角（无真 roll），
   * 现在直接对相机绕视线轴（z）翻滚，是真正的斜角构图。
   * @param {number} angle - 翻滚角（弧度），正=顺时针
   * @param {number} duration - 平滑过渡时长（秒），0=瞬时
   */
  setRoll(angle, duration = 0.5) {
    this._rollTarget = angle;
    if (duration <= 0) {
      this.roll = angle;
      this._applyRoll();
      return;
    }
    // 平滑过渡：用 damp 思想（保留一点惯性），在 update() 里推进
    this._rollVelocity = 0;
    this._rollTransitionRemaining = duration;
  }

  /** 设置手持抖动幅度/频率（handheld 真实 shake 通道；每帧小幅高频叠加=呼吸感）。
   * 【第248轮】相位按镜次归零：抖动必须能由「时间线位置」复现，旧实现随会话历史累积（复播同刻相差 6.7s 相位）。
   * 幅度归零时立即撤销已叠加的偏移 —— 否则「收抖」只停未来不还旧账，画面停在偏出去的机位。
   * Wave7：默认频率 6→2.5 Hz（真人手持呼吸 1-2Hz，6Hz 像地震；2.5Hz 基频叠加高次谐波才像呼吸）。
   * @param {number} amplitude 世界单位；@param {number} frequency Hz，默认 2.5 */
  setShake(amplitude, frequency = 2.5) {
    this.shake = amplitude;
    this._shakeFrequency = frequency;
    this._shakeTime = 0;
    if (!(amplitude > 0) && this._shakeApplied) { this.camera.position.sub(this._shakeApplied); this._shakeApplied = null; }
  }

  /**
   * 清除翻滚/抖动（恢复水平、稳定镜头）
   */
  clearRollShake() {
    // 【第154轮·修正】此前只清 _rollTarget 与 shake，**不清 this.roll**。
    // 后果：update() 的 roll 平滑过渡块（:610 附近）只在 _rollTransitionRemaining > 0 时才推进 this.roll，
    // clearRollShake 既不设 this.roll 也不重置过渡计时 ⇒ 过渡块不再进入 ⇒ this.roll 永久停在旧值
    // 修法：瞬时回正 this.roll（与函数名「清除」及 setRoll(angle, duration<=0) 的瞬时分支对称）。
    this._rollTarget = 0;
    this._rollTransitionRemaining = 0;
    this.roll = 0;
    this.shake = 0;
    if (this._shakeApplied) { this.camera.position.sub(this._shakeApplied); this._shakeApplied = null; }
    this._applyRoll();
  }

  /**
   * 应用当前 roll 到相机（在 lookAt 之后调用，绕视线轴翻滚）。
   * WP48 幂等修复：四元数 multiply 非幂等。静态机位/anchorSlide 分支每帧不重算 lookAt
   * 而直接调 _applyRoll，旧实现会把 this.roll 每帧右乘一次，导致荷兰角镜头原地风车打转
   * （实测 setRoll(0.35,0) 后静态 update 第 2 帧偏 0.70 rad、第 10 帧偏 2.78 rad）。
   * 现在：若 quaternion 自上次 _applyRoll 后未变（dot≈1），先右乘 qz(-_appliedRollAngle)
   * 精确撤掉上帧滚转，再叠当前 this.roll；若中间已 lookAt/外部重设则 quaternion 已是
   * 未滚转基姿态，直接叠当前 roll。切到 roll=0 时同样能把旧滚转干净撤掉。
   */
  _applyRoll() {
    if (!this.camera) return;
    if (!this.camera.quaternion) {
      // 兼容仅提供 position/rotation/lookAt 的轻量 mock 相机（无四元数）：零 roll 无副作用，非零 roll 走 rotation.z
      const fallbackRoll = Number(this.roll) || 0;
      if (Math.abs(fallbackRoll) > 1e-9 && this.camera.rotation) this.camera.rotation.z = fallbackRoll;
      this._appliedRollAngle = 0;
      return;
    }
    if (!this._lastRolledQuat && typeof THREE !== 'undefined') {
      this._lastRolledQuat = new THREE.Quaternion().copy(this.camera.quaternion);
    }
    const q = this.camera.quaternion;
    const applied = Number(this._appliedRollAngle) || 0;
    if (Math.abs(applied) > 1e-12
      && Math.abs(q.dot(this._lastRolledQuat)) >= 1 - 1e-12) {
      this.camera.quaternion.multiply(_CAMERA_ROLL_QUAT.setFromAxisAngle(_CAMERA_ROLL_AXIS, -applied));
    }
    const nextRoll = Math.abs(this.roll) > 1e-9 ? this.roll : 0;
    if (nextRoll !== 0) {
      this.camera.quaternion.multiply(_CAMERA_ROLL_QUAT.setFromAxisAngle(_CAMERA_ROLL_AXIS, nextRoll));
    }
    this._appliedRollAngle = nextRoll;
    this._lastRolledQuat.copy(q);
  }

  /**
   * seek 快进：把当前 activeAction 瞬移到「终点」状态，
   * 使 seek 落点与正常播放到该时刻一致（避免中间态）。
   */
  /**
   * seek 快进：把持续型镜头动作瞬移到目标状态。
   * @param {number} [sOverride] - 显式指定进度（0~1）。用于 seek 到**中途**时刻：
   *   人物侧 `_fastForwardContinuous` 是按 t 时刻比例插值到路径上的对应点，
   *   若相机侧一律跳 s=1（终点机位），会出现「人物在中间、相机在终点」的脱节。
   *   不传时保持原语义（跳到 s=1 终点），与既有 camera_move/orbit 行为一致。
   */
  _fastForwardToEnd(sOverride) {
    const action = this.activeAction;
    if (!action) return;
    // seek 直接写新基准位置，先丢弃上帧残留 shake 叠加量，防止 seek 落点被旧抖动偏移污染
    this._shakeApplied = null;
    if (action.type === 'move') {
      this.camera.position.copy(action.endPos);
      this.currentLookAt.copy(action.endLookAt);
      if (action.targetFov) {
        this.camera.fov = action.targetFov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.currentLookAt);
      this._applyRoll();
      this.activeAction = null;
    }
    // 第97轮：orbital（移动动作首尾机位插值）seek 时瞬移到终点机位。
    // 人物位置取其**当前**（seek 后的）位置——因为 lookAt 是锁人的，
    // 机位必须相对人物重算，不能用 seek 前的旧人物位置（否则会脱节）。
    if (action.type === 'orbital') {
      const charRef = action.charRef;
      const group = charRef && charRef.group;
      if (group) {
        const spec = action.spec;
        const sp = group.position;
        // 第100轮：seek 瞬移也要用同一套端点解析（含 rig），否则 seek 后机位
        // 与正常播放到该时刻的机位不一致（rig 端点 vs 显式端点走两套逻辑）。
        //
        // 第102轮修复（确定性）：rig 端点解析的 ctx.curPos **不能用 this.camera.position**
        // （= seek 前残留的相机位）。rigTrajectory 的 dolly_in/crane_up 等是**相对运动**
        // （基于 cur 的半径/高度做增减），cur 不同 → 端点不同 → 同一 seek 序列
        // 里 seek(0)→seek(1)→seek(0) 会得到不同结果（不可复现）。
        // 正确基准 = resolveShotPose(景别,主体)，因为正常播放时 camera_cut 分支先
        // hardCut(posed.pos) 再 orbitalFollow 接管，rig 看到的初始 cur 就是 posed.pos。
        let curForRig = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
        if (spec.rig) {
          const basePose = resolveShotPose(action.shotKey, { x: sp.x, z: sp.z }, null,
            spec.azimuth ?? null, spec.view ?? null, null, spec.distance ?? null, spec.elevation ?? null);
          if (basePose && basePose.pos) curForRig = basePose.pos;
        }
        const eps = spec.rig
          ? resolveOrbitalEndpoints(spec, { x: sp.x, z: sp.z },
              { curPos: curForRig, curFov: this.camera.fov },
              action.shotKey)
          : null;
        // 端点归一化：无论来源是显式三值还是函数镜头采样，都统一成
        // {azimuth, distance, elevation} 三元组 —— lerpOrbitalPose 只认这套键。
        //
        // 【踩坑修复】此处曾直接 `endCam = spec`，但 spec 的终点字段名是
        // azimuthEnd/distanceEnd/elevationEnd（不是 azimuth/distance/elevation）。
        // 直接把 spec 当 endCam 传入 → endCam.azimuth === undefined →
        // lerpOrbitalPose 判空后终点回落起点 → 距离恒定、方位角不动（插值静默失效）。
        // 这个 bug 表现为「激活了 orbital 执行器但机位不插值」，极具迷惑性
        // （第100轮由 verify-orbital-interp97 的 23/23→21/2 暴露）。
        const startCam = eps ? eps.start : { azimuth: spec.azimuth, distance: spec.distance, elevation: spec.elevation };
        const endCam = eps ? eps.end : { azimuth: spec.azimuthEnd, distance: spec.distanceEnd, elevation: spec.elevationEnd };
        // 第102轮：seek 到中途时按 sOverride 求机位（与人物侧按 t 插值同步）；
        // 不传则跳 s=1 终点（保持既有语义）。
        const sSeek = typeof sOverride === 'number' ? Math.max(0, Math.min(1, sOverride)) : 1;
        const endPose = lerpOrbitalPose(
          { x: sp.x, z: sp.z },
          { azimuth: startCam.azimuth, distance: startCam.distance, elevation: startCam.elevation },
          { azimuth: endCam.azimuth, distance: endCam.distance, elevation: endCam.elevation },
          sSeek, action.shotKey, { heightBias: spec.heightBias || 0 }
        );
        this.camera.position.set(endPose.pos[0], endPose.pos[1], endPose.pos[2]);
        this.currentLookAt.set(endPose.lookAt[0], endPose.lookAt[1], endPose.lookAt[2]);
        this.camera.lookAt(this.currentLookAt);
      }
      this._applyRoll();
      this.activeAction = null;
    }
    // Wave4A·orbit 有限 sweep 模式 seek：revolutions / endAngle 指定了确定终点角度，
    // seek 到中途时必须按 sOverride 计算目标角度，不能跳回起点（否则拖进度条到 50%
    // 时相机会闪回起点，而不是停在半圆位置）。
    // 无限旋转模式（无 revolutions/endAngle，终点即回到起点）保持原行为：停在起点、
    // 不释放 activeAction（与 update() 中无限模式不释放 activeAction 一致）。
    if (action.type === 'orbit') {
      // 与 update() 第856-861行 totalTurns 计算逻辑完全一致。
      let totalTurns = null;
      if (action.revolutions != null) {
        totalTurns = action.revolutions;
      } else if (action.endAngle != null) {
        totalTurns = (action.endAngle - action.angle) / (Math.PI * 2);
      }
      if (totalTurns !== null) {
        const sSeek = typeof sOverride === 'number' ? Math.max(0, Math.min(1, sOverride)) : 1;
        // 与 update() 第865行 angle 公式同源：angle = start + totalTurns * t * 2π。
        const angle = action.angle + totalTurns * sSeek * Math.PI * 2;
        this.camera.position.set(
          action.center.x + Math.cos(angle) * action.radius,
          action.height,
          action.center.z + Math.sin(angle) * action.radius
        );
        this.currentLookAt.copy(action.center);
        this.camera.lookAt(this.currentLookAt);
        this._applyRoll();
        this.activeAction = null;
      }
      // totalTurns === null：无限旋转，保持原行为（不动相机、不释放 activeAction）。
    }
    // spiral / orbitEllipse 属循环运动且无有限终点参数，seek 时停在「起点」即可。
    this._enforceGroundClearance();
  }

  /**
   * 每帧更新（外层统一做地表净空护栏，覆盖所有内部早退 return 分支）
   * @param {number} dt - 帧间隔（秒）
   */
  update(dt) {
    this._stepUpdate(dt);
    this._enforceGroundClearance();
  }

  _stepUpdate(dt) {
    // —— roll 平滑过渡（每帧推进，独立于 lookAt）——
    if (this._rollTransitionRemaining !== undefined && this._rollTransitionRemaining > 0) {
      this._rollTransitionRemaining -= dt;
      // 用 easeOutCubic 平滑逼近目标 roll
      const t = 1 - Math.max(0, this._rollTransitionRemaining) / (this._rollTransitionRemaining + dt);
      const k = 1 - Math.pow(1 - Math.min(1, t), 3);
      this.roll = this.roll + (this._rollTarget - this.roll) * Math.min(1, k);
      if (this._rollTransitionRemaining <= 0) this.roll = this._rollTarget;
    }

    // —— shake 抖动叠加（handheld）：在相机位置上加小幅高频随机偏移 ——
    let shakeOffset = { x: 0, y: 0, z: 0 };
    if (this.shake > 0) {
      this._shakeTime += dt;
      const f = this._shakeFrequency || 2.5;
      // 用多个正弦叠加模拟自然的"手持呼吸"，而非纯随机跳变
      shakeOffset = {
        x: Math.sin(this._shakeTime * f * 1.0) * this.shake * 0.6 + Math.sin(this._shakeTime * f * 2.3 + 1.7) * this.shake * 0.4,
        y: Math.sin(this._shakeTime * f * 1.3 + 0.9) * this.shake * 0.5 + Math.sin(this._shakeTime * f * 3.1 + 4.2) * this.shake * 0.3,
        z: Math.sin(this._shakeTime * f * 1.1 + 2.4) * this.shake * 0.4 + Math.sin(this._shakeTime * f * 2.7 + 5.1) * this.shake * 0.3,
      };
    }

    // 跟随模式
    if (this.followTarget) {
      const targetPos = this.followTarget.position || this.followTarget;
      const desiredPos = new THREE.Vector3(
        targetPos.x + this.followOffset.x,
        targetPos.y + this.followOffset.y,
        targetPos.z + this.followOffset.z
      );
      // 平滑跟随
      this.camera.position.lerp(desiredPos, Math.min(1, dt * 3));
      // ★ 第33轮·工单B：锚点看向 —— `follow target=A anchor=head` ⇒ 每帧看向
      //   A 的锚点世界位；解析失败/缺省回落原「头顶 +2」逻辑（逐位零回归）。
      let lookTarget = null;
      if (this.followAnchorProvider) {
        const ap = this.followAnchorProvider();
        if (ap) lookTarget = new THREE.Vector3(ap.x, ap.y, ap.z);
      }
      if (!lookTarget) lookTarget = new THREE.Vector3(targetPos.x, targetPos.y + 2, targetPos.z);
      this.currentLookAt.lerp(lookTarget, Math.min(1, dt * 3));
      this.camera.lookAt(this.currentLookAt);
      this._applyShake(shakeOffset);
      this._applyRoll();
      return;
    }

    // 第104轮 W3：静态 cut 的同镜锚点滑动（无 activeAction；机位不动，只更新 lookAt）。
    //   若 orbital/move/rig 等主动作存在则不抢（那些分支自带逐帧 lookAt）。
    if (this.anchorSlide && !this.activeAction) {
      this.anchorSlide.elapsed += dt;
      const s = anchorSlideProgress(0, this.anchorSlide.duration, this.anchorSlide.elapsed);
      if (this._applyAnchorSlide(s)) {
        this._applyShake(shakeOffset);
        this._applyRoll();
        if (s >= 1) this.anchorSlide.elapsed = this.anchorSlide.duration;
        return;
      }
    }

    // 主动作
    if (!this.activeAction) {
      // 无主动作时也要应用 roll/shake（保持镜头质感）
      this._applyShake(shakeOffset);
      this._applyRoll();
      return;
    }
    const action = this.activeAction;
    action.elapsed += dt;

    if (action.type === 'move') {
      const t = actionProgress(action.elapsed, action.duration);
      const eased = action.easing(t);

      this.camera.position.lerpVectors(action.startPos, action.endPos, eased);
      this.currentLookAt.lerpVectors(action.startLookAt, action.endLookAt, eased);
      this.camera.lookAt(this.currentLookAt);
      
      // 处理FOV变化
      if (action.targetFov) {
        this.camera.fov = action.targetFov;
        this.camera.updateProjectionMatrix();
      }

      this._shakeApplied = null; // 位置已被 move 基准覆写，不扣上帧残留
      this._applyShake(shakeOffset);
      this._applyRoll();
      if (t >= 1) this.activeAction = null;
    }

    // —— orbital：移动动作首尾机位的球坐标贴人插值（第97轮）——
    // 每帧重算：人物实时位置 × 插值中的球坐标(az/dist/elev)。
    // 这是 follow（固定 offset）做不到的：follow 只能维持偏移，无法表达"方位/距离/俯仰渐变"。
    if (action.type === 'orbital') {
      const charRef = action.charRef;
      const group = charRef && charRef.group;
      if (!group) {
        // 人物已消失（seek 越界/被清场）→ 退化为无动作，避免每帧空转报错
        this.activeAction = null;
      } else {
        // 进度：优先人物自身弧长进度（与人物朝向插值同源），退化才用时间进度
        const sRaw = movementProgress(charRef, action.startTime + action.elapsed, action.startTime, action.duration);
        // 缓动只作用在进度上（保证 lookAt 锁人的同时机位过渡平滑）
        const s = action.easing(sRaw);
        const sp = group.position;
        const spec = action.spec;
        // 第100轮（闸门3 闭环）：端点来源解析。spec.rig 存在时，首尾端点来自
        // 「函数镜头在 s=0 / s=1 的瞬时采样点」（笛卡尔机位反解为球坐标）。
        // 每帧重算（人物位置会变）；无 rig 时 endpoints 为 null → 走下方纯 spec 路径，
        // 与第97轮行为逐位一致（零回归）。
        //
        // 【第113轮·修复】curPos 必须用「基于当前主体的固定起点机位」而非 this.camera.position。
        //   根因（第113轮复盘抓到）：此前每帧用 this.camera.position（上一帧已插值的实时位）当 curPos，
        //   rigTrajectoryV2 的 dolly/reveal 是**相对缩放**（baseDist×k，baseDist 基于 curPos 到 center 的距离），
        //   扩张型 dolly（dolly_out/reveal）形成正反馈：每帧 baseDist 增长 → 下一帧更大 → 指数爆炸
        //   （实测移动+dolly_out 距离 12→172.75 格）。dolly_in 是收缩（负反馈收敛）侥幸正常，
        //   掩盖了这个 bug。与 seek 路径（第423-428行）同源修正：curPos 用 resolveShotPose
        //   基于当前主体算的固定起点机位，其到主体的距离恒等于景别距离，不随播放漂移。
        let curForRig = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
        if (spec.rig) {
          const basePose = resolveShotPose(action.shotKey, { x: sp.x, z: sp.z }, null,
            spec.azimuth ?? null, spec.view ?? null, null, spec.distance ?? null, spec.elevation ?? null);
          if (basePose && basePose.pos) curForRig = basePose.pos;
        }
        const eps = spec.rig
          ? resolveOrbitalEndpoints(spec, { x: sp.x, z: sp.z },
              { curPos: curForRig, curFov: this.camera.fov },
              action.shotKey)
          : null;
        // 端点归一化：无论来源是显式三值还是函数镜头采样，都统一成
        // {azimuth, distance, elevation} 三元组 —— lerpOrbitalPose 只认这套键。
        //
        // 【踩坑修复】此处曾直接 `endCam = spec`，但 spec 的终点字段名是
        // azimuthEnd/distanceEnd/elevationEnd（不是 azimuth/distance/elevation）。
        // 直接把 spec 当 endCam 传入 → endCam.azimuth === undefined →
        // lerpOrbitalPose 判空后终点回落起点 → 距离恒定、方位角不动（插值静默失效）。
        // 这个 bug 表现为「激活了 orbital 执行器但机位不插值」，极具迷惑性
        // （第100轮由 verify-orbital-interp97 的 23/23→21/2 暴露）。
        const startCam = eps ? eps.start : { azimuth: spec.azimuth, distance: spec.distance, elevation: spec.elevation };
        const endCam = eps ? eps.end : { azimuth: spec.azimuthEnd, distance: spec.distanceEnd, elevation: spec.elevationEnd };
        const pose = lerpOrbitalPose(
          { x: sp.x, z: sp.z },
          { azimuth: startCam.azimuth, distance: startCam.distance, elevation: startCam.elevation },
          { azimuth: endCam.azimuth, distance: endCam.distance, elevation: endCam.elevation },
          s,
          action.shotKey,
          { heightBias: spec.heightBias || 0 }
        );
        // ★ 第33轮·工单C：移动取景锚点看向 —— spec.anchor 命中时看向点 = 主体锚点
        //   世界位（每帧重算，人物边走边动锚点跟着走）。机位球坐标（pos）不收不扩，
        //   「景别定距离、锚点定看向」与定点路径（工单A 后的 resolveShotPose）同语义。
        //   解析失败/缺省 null ⇒ 用 lerpOrbitalPose 原看向（眼高+景别偏移，逐位零回归）。
        let lookFinal = pose.lookAt;
        if (spec.anchor) {
          const ap = resolveAnchorWorldPosition(charRef, spec.anchor);
          if (ap) lookFinal = [ap.x, ap.y, ap.z];
        }
        this.camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
        this.currentLookAt.set(lookFinal[0], lookFinal[1], lookFinal[2]);
        this.camera.lookAt(this.currentLookAt);
        // 第152轮·修正②：移动+rig 的 fov 通道。函数镜头（rig）在 s=0/s=1 的瞬时 fov
        //   由 resolveOrbitalEndpoints 的 startFov/endFov 给出，此处逐帧线性插值。
        //   此前移动+rig 完全不写 fov ⇒ zoom_in/out/rack_focus 的 fov 变化被丢弃，
        //   与定点+rig（rigPath 走 pose.fov）不一致。无 rig 时 startFov/endFov 为 null ⇒ 不写（零回归）。
        if (eps && eps.startFov != null && eps.endFov != null) {
          this.camera.fov = eps.startFov + (eps.endFov - eps.startFov) * s;
          this.camera.updateProjectionMatrix();
        }
        this._shakeApplied = null;
        this._applyShake(shakeOffset);
        this._applyRoll();
        // 结束条件：以**时间**进度为准（人物弧长进度可能先到 1，
        // 但人物自身动画未收尾；反之亦然。用时间保证镜头时长与设定一致，避免镜头悬停不收）
        if (action.elapsed >= action.duration) {
          // 终帧锁定：强制 s=1 的机位，避免缓动尾段残留微小误差
          const endPose = lerpOrbitalPose(
            { x: sp.x, z: sp.z },
            { azimuth: startCam.azimuth, distance: startCam.distance, elevation: startCam.elevation },
            { azimuth: endCam.azimuth, distance: endCam.distance, elevation: endCam.elevation },
            1, action.shotKey, { heightBias: spec.heightBias || 0 }
          );
          // ★ 第33轮·工单C：终帧锁定同样走锚点看向（与逐帧同源，否则尾帧回跳）
          let endLook = endPose.lookAt;
          if (spec.anchor) {
            const ap = resolveAnchorWorldPosition(charRef, spec.anchor);
            if (ap) endLook = [ap.x, ap.y, ap.z];
          }
          this.camera.position.set(endPose.pos[0], endPose.pos[1], endPose.pos[2]);
          this.currentLookAt.set(endLook[0], endLook[1], endLook[2]);
          this.camera.lookAt(this.currentLookAt);
          // 第152轮·修正②：终帧锁定 fov 到 endFov（与逐帧插值同源）。
          if (eps && eps.endFov != null) {
            this.camera.fov = eps.endFov;
            this.camera.updateProjectionMatrix();
          }
          this._shakeApplied = null;
          this.activeAction = null;
        }
      }
    }

    if (action.type === 'orbit') {
      action.elapsed += 0; // already added above
      // ★ Wave2B·D19：有限角度 sweep。
      //   revolutions 优先于 endAngle（同时写以 revolutions 为准，parser 侧注释已说明）。
      //   Wave7：revolutions 默认 1（见函数签名），故「二者皆缺」已不会触发；
      //   只有显式传 revolutions=null 才走原 orbitTurns 无限匀速转（向后兼容逃生门）。
      //   有限模式用 actionProgress clamp 进度到 [0,1]，到点停住并释放 activeAction
      //   （与 move 分支 t>=1 置 null 同语义）。
      //   revolutions=0 或 endAngle=startAngle ⇒ totalTurns=0 ⇒ 停在起始角，不报错。
      //   跨 ±π 不做 unwrap：endAngle 是用户显式指定的绝对弧度终点，直线插值到该角即可
      //   （cos/sin 以 2π 为周期，angle 从 startAngle 走到 endAngle 的弧线路径是确定的）。
      let totalTurns = null;
      if (action.revolutions != null) {
        totalTurns = action.revolutions;
      } else if (action.endAngle != null) {
        totalTurns = (action.endAngle - action.angle) / (Math.PI * 2);
      }
      let angle;
      if (totalTurns !== null) {
        const t = actionProgress(action.elapsed, action.duration);
        angle = action.angle + totalTurns * t * Math.PI * 2;
      } else {
        angle = action.angle + orbitTurns(action.elapsed, action.duration) * Math.PI * 2;
      }
      // ★ 第33轮·工单B：锚点环绕中心 —— 命中时圆心/看向 = 锚点世界位（每帧重算，
      //   人物移动时环绕中心跟走）；解析失败回落静态 center（零回归）。
      let cx = action.center.x, cz = action.center.z, cyLook = action.center.y;
      if (action.anchorCenterProvider) {
        const ap = action.anchorCenterProvider();
        if (ap) { cx = ap.x; cz = ap.z; cyLook = ap.y; }
      }
      this.camera.position.set(
        cx + Math.cos(angle) * action.radius,
        action.height,  // height 是绝对世界Y坐标
        cz + Math.sin(angle) * action.radius
      );
      this.currentLookAt.set(cx, cyLook, cz);
      this.camera.lookAt(this.currentLookAt);
      this._shakeApplied = null;
      this._applyShake(shakeOffset);
      this._applyRoll();
      // 有限 sweep 到点释放；无限模式保持原行为（不释放，靠下一 camera 事件顶掉）。
      if (totalTurns !== null && actionProgress(action.elapsed, action.duration) >= 1) {
        this.activeAction = null;
      }
    }

    if (action.type === 'orbitEllipse') {
      const angle = action.angle + orbitTurns(action.elapsed, action.duration) * Math.PI * 2;
      // 椭圆轨道 + 倾斜
      const x = action.radiusX * Math.cos(angle);
      const z = action.radiusZ * Math.sin(angle);
      // 应用倾斜旋转（绕X轴旋转）
      const y = action.height + z * Math.sin(action.tilt);
      const zFinal = z * Math.cos(action.tilt);
      this.camera.position.set(
        action.center.x + x,
        y,
        action.center.z + zFinal
      );
      this.currentLookAt.copy(action.center);
      this.camera.lookAt(this.currentLookAt);
      this._shakeApplied = null;
      this._applyShake(shakeOffset);
      this._applyRoll();
    }

    if (action.type === 'spiral') {
      const t = actionProgress(action.elapsed, action.duration);
      const angle = t * action.rotations * Math.PI * 2;
      const height = action.startHeight + (action.endHeight - action.startHeight) * t;
      this.camera.position.set(
        action.center.x + Math.cos(angle) * action.radius,
        height,
        action.center.z + Math.sin(angle) * action.radius
      );
      this.currentLookAt.copy(action.center);
      this.camera.lookAt(this.currentLookAt);
      this._shakeApplied = null;
      this._applyShake(shakeOffset);
      this._applyRoll();
      if (t >= 1) this.activeAction = null;
    }

    // —— rigPath：V2 三分量运镜轨迹（第103轮）——
    // 每帧 at(s) 现算目标位姿：pos/orient/fov 三分量各由运镜定义决定。
    // 与小地图 drawCameraTrajectory / computeTrajectoryPoints 同源（同一函数）。
    if (action.type === 'rigPath') {
      const t = actionProgress(action.elapsed, action.duration);
      // 主体位置：优先 subjectProvider（主体移动时保持跟随），退化用建动作时的中心
      const sp = action.subjectProvider ? action.subjectProvider() : null;
      const c = action.center;
      const centerPt = sp ? { x: sp.x, y: sp.y != null ? sp.y : c.y, z: sp.z } : { x: c.x, y: c.y, z: c.z };
      // ctx 只在 s=0 用 startPos（起算机位的权威值），之后由 at(s) 自行推演
      // 【第107轮·遗留一】第三参数传递 rigParams —— UI 幅度滑杆写入的覆盖参数。
      //   缺省时为 undefined ⇒ resolveRigParams 返回原始 RIG_V2 定义 ⇒ 行为与第106轮逐位相同。
      //   与小地图 computeTrajectoryPoints 传的是**同一个** action.rigParams，
      //   保证「画的 = 播的」同源数学不被破坏。
      // 【第109轮·whip_pan 阶段B】透传 action.whipTo（甩摇终点朝向）。
      //   null ⇒ opts 无 whipTo 字段 ⇒ orientWhipToDeg 返回 null ⇒ 固定 135°（零回归）。
      // 【T6】拆出 traj 引用（供下方 atRoll 取用）的同时，保留 `rigTrajectoryV2(action.rig, …).at(t)`
      //   的链式求值文本形态 —— verify-exec-wiring103.mjs 的静态断言依赖该形态确认「每帧调 at」。
      //   赋值表达式 `(traj = rigTrajectoryV2(…)).at(t)` 一次调用同时产出 traj 引用与 pose。
      let traj;
      const pose = (traj = rigTrajectoryV2(action.rig, {
        subject: centerPt,
        curPos: [action.startPos.x, action.startPos.y, action.startPos.z],
        curFov: action.startFov,
        curLookAt: [action.startLookAt.x, action.startLookAt.y, action.startLookAt.z],
      }, { rigParams: action.rigParams, whipTo: action.whipTo || null })).at(t);
      this.camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      this.currentLookAt.set(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2]);
      this.camera.lookAt(this.currentLookAt);
      if (pose.fov != null && this.camera.fov !== undefined) {
        this.camera.fov = pose.fov;
        this.camera.updateProjectionMatrix();
      }
      // 【T6·roll 通道接线】有 roll 定义的运镜（dutch_tilt）每帧读 traj.atRoll(s) 驱动，
      //   替代执行层「写死 setRoll(0.35, ...)」的硬编码。atRoll 自身已带 easing（easeComponentS），
      //   故直接写 this.roll、不经过 setRoll 的平滑过渡（_rollTransitionRemaining 不参与）。
      //   无 roll 定义时 def.roll 不存在 → 不写 this.roll，保持其他运镜既有 roll 残留行为不变。
      if (traj.def && traj.def.roll) this.roll = traj.atRoll(t);
      this._shakeApplied = null;
      this._applyShake(shakeOffset);
      this._applyRoll();
      if (t >= 1) {
        // 【dutch_tilt 残留修正】带 roll 通道的 rig（如 dutch_tilt）播完后，this.roll 停在
        // atRoll(1)=0.35rad 不回零 ⇒ 后续所有镜头地平线持续倾斜约 20°。
        // rig 结束后用 setRoll(0, 0.6) 经既有 roll 平滑块（:683）平滑回正，而非瞬时 snap。
        if (traj.def && traj.def.roll) this.setRoll(0, 0.6);
        this.activeAction = null;
      }
    }
  }

  /**
   * WP48：相机地表净空护栏。
   * groundHeightProvider(x, z, refY) 由主机（cut-player / game）注入，基于 refY（注视点高度，
   * 通常在角色脚底+眼高）向下找支撑面——不会把屋顶/树冠顶面当成“地面”把相机吸上房，也不会
   * 在起伏地形把相机留在大坑里。低于 ground + minGroundClearance 时托起，并重算 lookAt 与幂等 roll。
   */
  _enforceGroundClearance() {
    if (!this.camera || typeof this.groundHeightProvider !== 'function') return;
    const minClear = Number(this.minGroundClearance);
    if (!Number.isFinite(minClear) || minClear < 0) return;
    const refY = this.currentLookAt ? this.currentLookAt.y : this.camera.position.y;
    let ground;
    try {
      ground = Number(this.groundHeightProvider(this.camera.position.x, this.camera.position.z, refY));
    } catch {
      this.lastGroundClearance = null;
      return;
    }
    if (!Number.isFinite(ground)) {
      this.lastGroundClearance = null;
      return;
    }
    const minY = ground + minClear;
    if (this.camera.position.y < minY - 1e-9) {
      this.camera.position.y = minY;
      if (this.currentLookAt) {
        this.camera.lookAt(this.currentLookAt);
        this._applyRoll();
      }
      this.groundClampCount = (this.groundClampCount || 0) + 1;
    }
    this.lastGroundClearance = this.camera.position.y - ground;
  }

  /** 叠加 shake 抖动到相机位置。【第248轮】抖动是视觉叠加，不得进入基准位置：每帧先撤销上一帧叠加、再叠本帧。
   *  旧实现只加不减 ⇒ 静态机位逐帧积分，实测 0.18 的幅度漂到 ±1.3 世界单位（P248-delta 逐帧增量与公式逐位相等）。 */
  _applyShake(offset) {
    if (this._shakeApplied) { this.camera.position.sub(this._shakeApplied); this._shakeApplied = null; }
    if (this.shake > 0) {
      this.camera.position.x += offset.x; this.camera.position.y += offset.y; this.camera.position.z += offset.z;
      (this._shakeApplied || (this._shakeApplied = new THREE.Vector3())).set(offset.x, offset.y, offset.z);
    }
  }
}

/* ============================================
   淡入淡出效果
   ============================================ */
export class FadeEffect {
  constructor() {
    // 使用HTML中已存在的fade-overlay元素
    this.overlay = document.querySelector('.fade-overlay');
    if (!this.overlay) {
      // 如果不存在则创建
      this.overlay = document.createElement('div');
      this.overlay.className = 'fade-overlay';
      document.body.appendChild(this.overlay);
    }
    this.state = 'clear'; // clear, fading-in, faded, fading-out
  }

  /** 淡入（从黑到透明） */
  fadeIn(duration = 1) {
    return new Promise(resolve => {
      this.overlay.style.transition = `opacity ${duration}s ease`;
      this.overlay.style.opacity = '0';
      this.state = 'clear';
      setTimeout(resolve, duration * 1000);
    });
  }

  /** 淡出（从透明到黑） */
  fadeOut(duration = 1) {
    return new Promise(resolve => {
      this.overlay.style.transition = `opacity ${duration}s ease`;
      this.overlay.style.opacity = '1';
      this.state = 'faded';
      setTimeout(resolve, duration * 1000);
    });
  }

  /** 立即隐藏遮罩 */
  hide() {
    this.overlay.style.transition = 'none';
    this.overlay.style.opacity = '0';
    this.state = 'clear';
  }
}

/* ============================================
   字幕系统
   ============================================ */
export class SubtitleSystem {
  constructor() {
    this.element = document.getElementById('subtitleContainer');
    this.hideTimeout = null;
  }

  /**
   * 显示字幕
   * @param {string} text - 字幕文本
   * @param {string} speaker - 说话者（可选）
   * @param {number} duration - 持续时间（秒），0=手动隐藏
   */
  show(text, speaker = '', duration = 4) {
    if (!this.element) return;

    if (speaker) {
      this.element.innerHTML = `<span class="subtitle-speaker">${speaker}</span><br>${text}`;
    } else {
      this.element.textContent = text;
    }
    this.element.classList.add('visible');

    if (this.hideTimeout) clearTimeout(this.hideTimeout);
    if (duration > 0) {
      this.hideTimeout = setTimeout(() => this.hide(), duration * 1000);
    }
  }

  /** 隐藏字幕 */
  hide() {
    if (!this.element) return;
    this.element.classList.remove('visible');
  }
}

/* ============================================
   时间线 / 动画编排器
   ============================================ */
export class Timeline {
  /**
   * @param {object} context - 执行上下文
   * @param {World} context.world
   * @param {CharacterManager} context.characterMgr
   * @param {CameraController} context.cameraCtrl
   * @param {FadeEffect} context.fadeEffect
   * @param {SubtitleSystem} context.subtitleSystem
   * @param {THREE.Scene} context.scene
   */
  constructor(context) {
    this.ctx = context;
    this.events = [];         // 事件列表
    this.currentTime = 0;
    this.eventIndex = 0;
    this.playing = false;
    this.totalDuration = 0;
    this.onComplete = null;
    this.onEvent = null;       // 事件触发回调（用于UI更新）
    this._pendingPromises = [];
    // 【2026-12-29 小地图节点循环】holdCompleteUntil=Infinity 时事件全部执行完也不触发
    //   onComplete，由 CutPlayer 的区间循环在 clipLoop.end 处自行回卷；默认 null 行为不变。
    this.holdCompleteUntil = null;
  }

  /**
   * v4 地表兜底高：ctx.surfaceY 有效则取之；世界未生成/未回填时取世界根基准 0，
   * 不再沿用旧绝对地面 Y=15（LEGACY_GROUND_Y）。
   * @returns {number}
   */
  _groundY() {
    const sy = this.ctx && this.ctx.surfaceY;
    return (typeof sy === 'number' && Number.isFinite(sy)) ? sy : 0;
  }

  /**
   * v4 取景高兜底：主体脚底 y 有效 → 脚底 + 对应体高；缺主体 → 地表 + 体高。
   * 不再写死旧注视/眼高 17 / 16.5。
   * @param {number|null} feetY 主体脚底世界 y（缺省传 null/undefined）
   * @param {'mid'|'eye'} part mid=全身中心高（注视点默认），eye=眼高
   * @returns {number}
   */
  _bodyY(feetY, part = 'mid') {
    const off = part === 'eye' ? V4_BODY.EYE_ABOVE_FEET : V4_BODY.MID_ABOVE_FEET;
    const base = (typeof feetY === 'number' && Number.isFinite(feetY)) ? feetY : this._groundY();
    return base + off;
  }

  /**
   * 加载时间线
   * @param {Array} events - 事件数组 [{time, action}]
   */
  load(events) {
    this.events = events.sort((a, b) => a.time - b.time);
    this.totalDuration = this.events.length > 0
      ? this.events[this.events.length - 1].time + 3
      : 0;
    this.reset();
  }

  /** 重置时间线 */
  reset() {
    this.currentTime = 0;
    this.eventIndex = 0;
    this.playing = false;
    this._pendingPromises = [];
  }

  /** 开始播放 */
  play() {
    this.playing = true;
  }

  /** 暂停 */
  pause() {
    this.playing = false;
  }

  /** 恢复播放 */
  resume() {
    this.playing = true;
  }

  /** 停止播放并重置 */
  stop() {
    this.playing = false;
    this.currentTime = 0;
    this.eventIndex = 0;
  }

  /**
   * 跳转到指定时间点（seek）
   *
   * 解决「时间线只能顺序播放、无法回看/快进」的遗留缺口。
   * 策略：把 ≤ time 的事件按「状态型」与「持续型」分别处理——
   *   - 状态型事件（spawn/face/pose/camera_cut/clear_world 等）：直接重放，
   *     因为它们的执行结果立即确定（角色出场、相机瞬切、静态姿态）。
   *   - 持续型事件（walk/run/camera_move/orbit 等）：重放以触发状态切换，
   *     再将其「终点状态」快进应用到场景（角色瞬移到路径终点、相机瞬移到目标位），
   *     避免逐帧推进造成的慢动作与中间态。
   * 重放后 currentTime 落在 time，eventIndex 指向第一个 > time 的事件，
   * 之后 resume() 从该点继续正常播放。
   *
   * @param {number} time - 目标时间（秒）
   */
  seek(time) {
    const t = Math.max(0, time);

    // 0. 位置世代号 +1。
    //    三格取帧要在 seek 之后补 root 偏移（P4），而偏移的基线 = 「本次 seek 落定后的位置」。
    //    seek 每调用一次都会重写 group.position（spawn 重放 / path 落点），所以基线有效期
    //    等于「两次 seek 之间」。调用方拿这个号透传给 applyRootOffset，同一世代的重复调用
    //    会被还原成基线而不会叠加；世代一变则重采基线。角色侧不反向依赖 timeline。
    this._seekGen = (this._seekGen || 0) + 1;

    // 0.5 作废 root 基线（必须在重放之前）。
    //    为什么在之前：seek 只给「有 spawn / 有 path」的角色重写位置，其余角色会保留
    //    上一帧的画面位置（含上一帧的 root 偏移）。若在之后清空，这些角色就带着旧偏移
    //    被当作新基线 ⇒ 三格之间跨帧累积、人越飞越高。在之前还原，两种角色都干净。
    {
      const chars = this.ctx && this.ctx.characterMgr && this.ctx.characterMgr.characters;
      if (chars && typeof chars.forEach === 'function') {
        chars.forEach((c) => {
          if (c && typeof c.cancelRootOffset === 'function') c.cancelRootOffset();
        });
      }
    }

    // 1. 重置时间线与场景基线（但保留 events 列表）
    const events = this.events;
    this.currentTime = 0;
    this.eventIndex = 0;
    this._pendingPromises = [];

    // 2. 找出 ≤ t 的事件与 > t 的事件分界
    const past = [];
    for (let i = 0; i < events.length; i++) {
      if (events[i].time <= t) past.push(events[i]);
      else break;
    }

    // 3. 重放 ≤ t 的事件
    this._seekTargetTime = t;
    try {
      for (const event of past) {
        this._execTime = event.time;
        this._executeAction(event.action, /* seekFastForward */ true);
        this._execTime = null;
        this.eventIndex++;
      }
    } finally {
      this._seekTargetTime = null;
    }

    // 4. 快进「持续型」动作的终点状态（确保角色/相机已走到 t 时刻应有的位置）
    this._fastForwardContinuous(past, t);

    // 4.5 W11 WP-02（B-03）：一次性角色动作不快进，重放只会把 elapsed 清零；
    //     这里按「最后一个覆盖 t 的动作事件」把播放钟拨到 t-event.time 并求值一帧，
    //     否则 seek 后动作从 0 重演、resume 整体晚一个已播放时长。
    this._restoreOneShotElapsed(past, t);

    // 5. 落定时间
    this.currentTime = t;
    this.playing = false;
  }

  /**
   * W11 WP-02/WP-06：seek 后恢复角色一次性动作的窗口进度。
   * 真实宏的旧武器动作可能 generic=false（throw_light/parry_kick），因此按动作窗口选择，
   * 不再要求 generic=true；walk/run 等持续位移仍由 _fastForwardContinuous 处理。
   * 已越过窗口且后续无接管动作时回到 idle，避免 seek 停在旧攻击姿态。
   * @param {Array} pastEvents ≤ t 的事件（含 event.time）
   * @param {number} t seek 目标时间
   */
  _restoreOneShotElapsed(pastEvents, t) {
    const characterMgr = this.ctx && this.ctx.characterMgr;
    if (!characterMgr) return;
    const { active, ended } = selectSeekOneShotTargets(pastEvents, t);

    if (typeof characterMgr.seekOneShot === 'function') {
      for (const item of active) {
        characterMgr.seekOneShot(item.charId, item.windowElapsed, {
          playbackTimeMap: item.action.playbackTimeMap || null,
          playbackPolicy: item.action.playbackPolicy || null,
        });
      }
    }

    if (typeof characterMgr.stop === 'function') {
      for (const item of ended) {
        // 仅处理仍停留在该动作状态的角色，避免覆盖 seek 重放后由其他通道建立的状态。
        const ch = typeof characterMgr.get === 'function' ? characterMgr.get(item.charId) : null;
        const state = ch && (ch.state || (ch._sm && ch._sm.base));
        if (state === item.action.animState || state === item.action.type) {
          characterMgr.stop(item.charId);
        }
      }
    }
  }

  /**
   * 快进持续型事件到时间 t 的终点状态。
   * walk/run：角色瞬移到路径终点；camera_move/orbit 等：相机瞬移到目标位。
   * @param {Array} pastEvents - ≤ t 的事件列表
   * @param {number} t - 目标时间
   */
  _fastForwardContinuous(pastEvents, t) {
    const { characterMgr, cameraCtrl, camera } = this.ctx;
    for (const event of pastEvents) {
      const a = event.action;
      // 第91轮：一次性移动动作事件集合（飞行/前跃/后跃/落地滑行）
      // WP32：新移动防守事件不再写死进数组 —— 编译层给事件打 displacement:true（或 grounded/animState），
      //   seek 快进按事件标记派生；旧 4 个事件名保留兼容旧时间线。
      const ONE_SHOT_TYPES = ['character_fly', 'character_leap_fwd', 'character_leap_back', 'character_slide'];
      const isDisplacementEvent = a.displacement === true || a.grounded === true || ONE_SHOT_TYPES.includes(a.type);
      // 角色移动：walk/run 及一次性移动动作记录 path，seek 时把角色放到路径终点
      if ((a.type === 'character_walk' || a.type === 'character_run' || isDisplacementEvent) && a.path && a.path.length) {
        const char = characterMgr?.get(a.id);
        if (char && char.group) {
          // 判定该移动事件在 t 时刻是否已走完：近似按 speed 估算，未走完则按比例插值
          // 第91轮：一次性移动动作的 pathDur = action.duration（位移与动画同步），无 speed 概念
          const isOneShot = isDisplacementEvent;
          const speed = a.speed || (a.type === 'character_run' ? 5 : 3);
          const startTime = event.time;
          // Wave11：walk/run 若 macro 写了 dur=N，播放时 runAlong 反推 speed 恰好在 N 秒走完——
          //   seek 快进必须用同一个 N 作为 pathDur，否则定位到中途时角色位置/朝向插值会错。
          //   未写 dur 时保持旧行为：按 speed 估算路径时长。
          const hasWalkDur = (a.type === 'character_walk' || a.type === 'character_run')
            && a.duration !== undefined && a.duration !== null && Number.isFinite(Number(a.duration)) && Number(a.duration) > 0;
          const pathDur = isOneShot ? (a.duration ?? 1)
            : (hasWalkDur ? Number(a.duration) : this._estimatePathDuration(a.path, speed));
          const endTime = startTime + pathDur;
          let pos;
          if (t >= endTime) {
            pos = a.path[a.path.length - 1];
          } else if (t <= startTime) {
            pos = a.path[0];
          } else {
            // 插值到 t 时刻的路径位置
            const frac = (t - startTime) / Math.max(pathDur, 0.001);
            pos = this._samplePath(a.path, frac);
          }
          // WP20-9：seek 快进复用连续播放的贴地规则。宏路径的 legacy y=15 已 remap 成
          // 贴地哨兵 0，直接 position.set(..., 0, ...) 会把角色沉到地表下方（surfaceY 以下），
          // 拖动时间线后角色消失/对白覆盖镜拍空。walk/run 与 _tickPath 同口径 refreshGround；
          // 其余一次性位移按地表基准 + 路径 y 偏移落点。
          if (a.type === 'character_walk' || a.type === 'character_run' || a.grounded === true) {
            char.group.position.x = pos[0];
            char.group.position.z = pos[2];
            if (typeof char.refreshGround === 'function') char.refreshGround();
            else char.group.position.y = (char.groundY ?? this._groundY());
            if (typeof char.group.position.y === 'number' && !Number.isFinite(char.group.position.y)) {
              char.group.position.y = this._groundY();
            }
          } else {
            const baseY = this._groundY();
            const dy = Number.isFinite(Number(pos[1])) ? Number(pos[1]) : 0;
            char.group.position.set(pos[0], baseY + dy, pos[2]);
          }
          // 第90轮：seek 快进时，移动动作若已走完且有终点朝向，则应用 endFacing；
          // 未走完且有起止朝向，则按插值进度应用朝向（与播放时一致）。
          if (a.startFacing !== undefined || a.endFacing !== undefined) {
            let facing;
            if (t >= endTime && a.endFacing !== undefined) {
              facing = a.endFacing;
            } else if (t <= startTime && a.startFacing !== undefined) {
              facing = a.startFacing;
            } else if (a.startFacing !== undefined && a.endFacing !== undefined) {
              const frac = (t - startTime) / Math.max(pathDur, 0.001);
              facing = a.startFacing + (a.endFacing - a.startFacing) * Math.min(1, frac);
            }
            if (facing !== undefined) char.setFacing?.(facing);
          }
          char.stopWalking?.();
        }
      }
      // 相机持续动作：moveTo/converge 在 seek 时瞬移到「终点/当前」位
      // 注：camera_setup 由下方第102轮的分支统一处理（它可能创建 orbital 执行器，
      // 需按 t 时刻进度快进而非跳终点），故此处不再重复调用。
      if (a.type === 'camera_move' || a.type === 'camera_converge') {
        cameraCtrl._fastForwardToEnd?.();
      }
      if (a.type === 'camera_orbit' || a.type === 'camera_rig') {
        cameraCtrl._fastForwardToEnd?.();
      }
      // 第102轮：移动动作首尾机位插值（orbital 执行器）也需参与 seek 快进。
      // 此前遗漏 → seek 到移动动作中途时相机不更新。
      // 关键：这里遍历的是**编译产物 event.action**（type 为 camera_cut / camera_setup），
      // 而非执行器内部创建的 orbital action —— 用 'orbital' 匹配永远不命中。
      // 这两个分支内部会调 orbitalFollow 创建 orbital 执行器，快进才能作用到它。
      if (a.type === 'camera_cut' || a.type === 'camera_setup') {
        const startTime = event.time;
        const dur = Number(a.duration) > 0 ? Number(a.duration) : 1.2;
        const sAtT = t <= startTime ? 0 : Math.min(1, (t - startTime) / dur);
        cameraCtrl._fastForwardToEnd?.(sAtT);
        // 第104轮 W3：静态 cut 锚点滑动 seek 到同一进度（无滑动态时 no-op）。
        if (a.anchorEnd && typeof cameraCtrl.seekAnchorSlide === 'function') {
          cameraCtrl.seekAnchorSlide(sAtT);
        }
      }
    }
    // WP20-9b：seek 步骤 3 在角色快进到 walk/run 终点之前就重放了静态 cut，
    // 当时主体还在出生点 → 覆盖镜（subject=B）机位按旧坐标拍空。
    // 角色位置已在上面快进落定，这里重放最后一个纯静态硬切，让构图按实时主体坐标重算。
    let lastCamEvent = null;
    for (const event of pastEvents) {
      const typ = event && event.action && event.action.type;
      if (typ === 'camera_cut' || typ === 'camera_setup' || typ === 'camera_rig'
          || typ === 'camera_move' || typ === 'camera_orbit') lastCamEvent = event;
    }
    const lastCamAction = lastCamEvent && lastCamEvent.action;
    if (lastCamAction
        && (lastCamAction.type === 'camera_cut' || lastCamAction.type === 'camera_setup')
        && !lastCamAction.rig
        && lastCamAction.azimuthEnd == null && lastCamAction.distanceEnd == null && lastCamAction.elevationEnd == null
        && lastCamAction.anchorEnd == null
        && lastCamAction.relation !== 'follows' && lastCamAction.relation !== 'leads'
        && lastCamAction.isMovement !== true) {
      this._executeAction(lastCamAction, true);
    }
  }

  /** 估算路径总时长（秒），按直线距离 / speed */
  _estimatePathDuration(path, speed) {
    let dist = 0;
    for (let i = 1; i < path.length; i++) {
      dist += Math.hypot(
        path[i][0] - path[i-1][0],
        path[i][2] - path[i-1][2]
      );
    }
    return speed > 0 ? dist / speed : 0;
  }

  /** 沿路径按比例采样位置（0~1） */
  _samplePath(path, frac) {
    if (path.length === 1) return path[0];
    let dist = 0;
    for (let i = 1; i < path.length; i++) {
      dist += Math.hypot(path[i][0]-path[i-1][0], path[i][2]-path[i-1][2]);
    }
    let target = frac * dist, acc = 0;
    for (let i = 1; i < path.length; i++) {
      const seg = Math.hypot(path[i][0]-path[i-1][0], path[i][2]-path[i-1][2]);
      if (acc + seg >= target) {
        const f = seg > 0 ? (target - acc) / seg : 0;
        return [
          path[i-1][0] + (path[i][0]-path[i-1][0]) * f,
          path[i-1][1] + (path[i][1]-path[i-1][1]) * f,
          path[i-1][2] + (path[i][2]-path[i-1][2]) * f,
        ];
      }
      acc += seg;
    }
    return path[path.length - 1];
  }

  /**
   * 每帧更新
   * @param {number} dt - 帧间隔（秒）
   */
  update(dt) {
    if (!this.playing) return;

    this.currentTime += dt;

    // 触发到时间的事件
    while (this.eventIndex < this.events.length &&
           this.events[this.eventIndex].time <= this.currentTime) {
      const event = this.events[this.eventIndex];
      console.log('[Timeline] 执行事件:', event.time, event.action.type, event.action);
      this._execTime = event.time;
      this._executeAction(event.action);
      this._execTime = null;
      if (this.onEvent) this.onEvent(event, this.currentTime);
      this.eventIndex++;
    }

    // 检查是否完成
    if (this.eventIndex >= this.events.length && this._pendingPromises.length === 0) {
      // 循环区间播放期间（holdCompleteUntil 有限值）不因“事件已放完”提前收尾，等播放器在区间末端回卷
      const _hold = Number(this.holdCompleteUntil);
      const _holdCompletion = Number.isFinite(_hold) && this.currentTime < _hold;
      if (!_holdCompletion) {
        this.playing = false;
        if (this.onComplete) this.onComplete();
      }
    }
  }

  /** 获取总时长 */
  get duration() {
    return this.totalDuration;
  }

  /** 获取播放进度 (0-1) */
  get progress() {
    return this.totalDuration > 0 ? this.currentTime / this.totalDuration : 0;
  }

  /**
   * 解析取景主体坐标：'A' / 'B' / 'center'（两角色中点）→ Vector3。
   * 用于电影取景语义（camera_setup / camera_cut）按角色实时位置取景，
   * 镜头能真正"跟随主体"，而非盯着翻译层预先算好的死坐标。
   */
  _subjectPosition(id, fallback = null) {
    const mgr = this.ctx?.characterMgr;
    if (!mgr) return fallback;
    if (!id || id === 'center') {
      const a = mgr.get('A')?.group?.position;
      const b = mgr.get('B')?.group?.position;
      if (a && b) {
        return new THREE.Vector3((a.x + b.x) / 2, Math.min(a.y, b.y), (a.z + b.z) / 2);
      }
      return a || b || fallback;
    }
    return mgr.get(id)?.group?.position || fallback;
  }

  /**
   * 解析主体的锚点（bodyPart）世界坐标，供「景别 × 锚点」取景。
   * 锚点 = 人体部位（头/手/全身…），返回其世界坐标中心（复用脚底接地的 getWorldPosition）。
   * @param {string} subjectId 主体 id（'A'/'B'/角色 id）
   * @param {string} anchorId 锚点 id（ANCHOR_GROUPS 的 key）
   * @returns {{x:number,y:number,z:number}|null}
   */
  /**
   * 质感（承托方式）落地：把 support= 映射到 CameraController 的 shake 通道。
   * support 现在是纯质感叠加层——只调 setShake，绝不调 moveTo/follow，绝不覆盖 rig 轨迹。
   * 原 slider/dolly/crane/drone/fpv 五个轨迹型键已从 support 移除（其语义归位到 rig），
   * 旧分镜文本里的这些键经 SUPPORT_LEXICON 解析后 resolveSupport 返回 null，安全 no-op。
   * @param {string} supportId 质感 id（locked_off / handheld / gimbal）
   * @param {string} subjectId 主体 id（已废弃，保留形参兼容旧调用）
   * @param {number[]} lookAt 当前注视点（已废弃，保留形参兼容旧调用）
   * @param {object} cameraCtrl
   * @param {object} camera
   * @param {number} duration 过渡时长（已废弃，保留形参兼容旧调用）
   */
  _applySupport(supportId, subjectId, lookAt, cameraCtrl, camera, duration = 1.2, basePos = null) {
    const sup = resolveSupport(supportId);
    if (!sup || !cameraCtrl) return;
    // 【第52轮·补齐】器械 = 机位「承托」，`CLI手册/03a-气泡文案全表.md` 器械表逐项规定位移：
    //   slider 横移 ~2 格 / dolly 推近 ~1.5 格 / crane +10 格 / drone +18 格 /
    //   gimbal 第三人称跟拍 [3,4,3] / fpv 第一人称 [0,1.2,1.2]。
    //   此前只实现 locked_off / handheld / gimbal，其余落 default「不动作」——
    //   而 resolveSupport 对它们返回非 null（CAMERA_SUPPORT 有 8 个键），所以不会早返，
    //   结果是「下拉能选、有中文名、画面完全不动、不报错」。判据 P-support-devices 一直红着，
    //   守的正是这条契约；红被当成「判据过期」搁置了两轮，等于缺陷被静默。
    // ★ basePos：位移基准。moveTo() 只写 activeAction，真实 camera.position 要到帧循环才更新 ⇒
    //   若以 camera.position 起算，器械位移会叠在**上一镜**机位上（画面漂移）。
    //   camera_setup 分支因此传本镜构图机位 posed.pos；不传则回落当前机位（连续运动通道语义）。
    const mgr = this.ctx?.characterMgr;
    const charOf = (id) => (mgr && typeof mgr.get === 'function' && id) ? mgr.get(id) : null;
    const p0 = (camera && camera.position) ? camera.position : { x: 0, y: 0, z: 0 };
    const cur = (Array.isArray(basePos) && basePos.length === 3
      && basePos.every(v => Number.isFinite(v))) ? [basePos[0], basePos[1], basePos[2]] : [p0.x, p0.y, p0.z];
    const look = (Array.isArray(lookAt) && lookAt.length === 3) ? lookAt : [0, this._bodyY(null, 'mid'), 0];
    switch (supportId) {
      case 'locked_off':
        // 固定机位：停掉一切运动 + 零抖动锁死（对白/字幕/特效锚点）
        cameraCtrl.stop();
        cameraCtrl.clearRollShake?.();
        cameraCtrl.setShake(0, 0);
        break;
      case 'handheld': {
        // 手持：每帧小幅低频抖动（临场感与紧张感）
        // ★ Wave2B·D4：振幅/频率可从 macro 配（shake_amp=/shake_freq=）。
        //   经 _executeAction 开头挂的 this._currentAction 读入。
        //   Wave7：缺省 0.18/6 → 0.08/2.5。0.18 在 CU(d=2) 下 = 5.1° 角抖动（恐慌级）；
        //   0.08 在 CU 下 = 2.3°（自然手持），在 MEDIUM(d=5) 下 = 0.9°（呼吸感）。
        //   6Hz 基频叠加 2.3x/3.1x 谐波到 18Hz 像震动；2.5Hz 基频才像手持呼吸。
        // ★ legacy-fixes：默认振幅按镜头距离缩放（屏幕观感一致）。
        //   原理：setShake 的 amplitude 是【世界空间】偏移（格）。屏幕上看到的角抖动≈
        //   worldAmp/distance（小角度近似）。固定 0.08 格在大全景 d=18 下角抖动仅 0.25°（几乎看不见），
        //   在特写 d=2 下却是 2.3°（太明显）。要让各景别屏幕观感一致 ⇒ worldAmp 必须 ∝ distance。
        //   基准：MEDIUM d=5 时 amp=0.08（现状默认值，向后兼容）。
        //     scale = currentDistance / 5；effectiveAmp = 0.08 * scale；clamp [0.02, 0.5] 防极端。
        //   距离取值优先级：action.distance（macro 显式 dist=）> SHOT_DISTANCE[action.shotType] > 5。
        //   ⚠️ 仅当 macro【未】显式写 shake_amp=（action.shakeAmp 非 number）时才缩放；
        //      用户显式给的 shake_amp=X 是世界空间目标值，原样使用、不二次缩放。
        const _cur = this._currentAction;
        const _freq = (_cur && typeof _cur.shakeFreq === 'number') ? _cur.shakeFreq : 2.5;
        let _amp;
        if (_cur && typeof _cur.shakeAmp === 'number') {
          _amp = _cur.shakeAmp; // 显式覆盖：尊重用户世界空间数值，不缩放
        } else {
          const BASE_AMP = 0.08, REF_DIST = 5, MIN_AMP = 0.02, MAX_AMP = 0.5;
          let _dist = 5;
          if (_cur && Number.isFinite(_cur.distance) && _cur.distance > 0) {
            _dist = _cur.distance;                       // macro 显式 dist=
          } else if (_cur && _cur.shotType && SHOT_DISTANCE[_cur.shotType] > 0) {
            _dist = SHOT_DISTANCE[_cur.shotType];        // 景别默认距离
          }
          _amp = Math.min(MAX_AMP, Math.max(MIN_AMP, BASE_AMP * (_dist / REF_DIST)));
        }
        cameraCtrl.setShake(_amp, _freq);
        break;
      }
      case 'gimbal': {
        // 稳定器：第三人称丝滑跟拍主体，偏移 [3,4,3]，全程不抖。
        // 无主体时不硬造位移 —— 原地保持当前机位与注视点（稳定器的「稳」）。
        const ch = charOf(subjectId);
        if (ch) cameraCtrl.follow(ch.group || ch, [3, 4, 3], duration);
        else cameraCtrl.moveTo(cur, look, duration);
        break;
      }
      case 'slider': {
        // 滑轨：沿「与水平视线垂直」的水平轴平移 2 格，注视点锁主体（truck 不推拉）。
        let dx = look[0] - cur[0], dz = look[2] - cur[2];
        const hl = Math.hypot(dx, dz);
        if (hl < 1e-6) { dx = 0; dz = -1; } else { dx /= hl; dz /= hl; }
        cameraCtrl.moveTo([cur[0] + dz * 2, cur[1], cur[2] - dx * 2], look, duration);
        break;
      }
      case 'dolly': {
        // 推轨：沿视线向主体推近 1.5 格，注视点不变（景别微推近，不重定位）。
        const dx = look[0] - cur[0], dy = look[1] - cur[1], dz = look[2] - cur[2];
        const d = Math.hypot(dx, dy, dz);
        if (d < 1e-6) break;
        const k = Math.max(0, d - 1.5) / d;
        cameraCtrl.moveTo([look[0] - dx * k, look[1] - dy * k, look[2] - dz * k], look, duration);
        break;
      }
      case 'crane':
        // 升降机：机位抬升 10 格（注视点不变即形成俯角），交代空间尺度。
        cameraCtrl.moveTo([cur[0], cur[1] + 10, cur[2]], look, duration);
        break;
      case 'drone':
        // 无人机：抬到 18 格高空俯瞰全场。
        cameraCtrl.moveTo([cur[0], cur[1] + 18, cur[2]], look, duration);
        break;
      case 'fpv': {
        // 第一视角：贴身跟随主体，偏移 [0,1.2,1.2]（眼睛高度、贴脸距离）。
        const ch = charOf(subjectId);
        if (ch) cameraCtrl.follow(ch.group || ch, [0, 1.2, 1.2], duration);
        else cameraCtrl.moveTo(cur, look, duration);
        break;
      }
      default:
        // resolveSupport 已过滤未知 id；能到这里只可能是字典新增而此处未接 —— 保持不动作。
        break;
    }
  }

  _subjectAnchor(subjectId, anchorId) {
    const mgr = this.ctx?.characterMgr;
    if (!mgr || !anchorId) return null;
    // subject 为 'center' 或空时，取 A（默认主角）
    const char = mgr.get(subjectId && subjectId !== 'center' ? subjectId : 'A');
    if (!char) return null;
    return resolveAnchorWorldPosition(char, anchorId);
  }

  /**
   * 第104轮 W3：为静态 cut 动作登记「同镜锚点滑动」。
   * 起点缺省取景别默认锚点（与投递链 applyDefaultAnchors 同一事实源）；
   * 仅当存在显式 anchorEnd 且相机未进入 orbital/move/rig/follow 主动作时登记，
   * 避免与既有逐帧通道互相覆盖。端点每帧实时解析，人物移动/动作中成立。
   */
  _startAnchorSlideForAction(action, cameraCtrl) {
    if (!action || !action.anchorEnd || !cameraCtrl
        || typeof cameraCtrl.startAnchorSlide !== 'function') return;
    if (cameraCtrl.activeAction || cameraCtrl.followTarget) return;
    const startKey = action.anchor || defaultAnchorForShot(action.shotType || 'MEDIUM');
    const subject = action.subject;
    cameraCtrl.startAnchorSlide({
      duration: action.duration ?? 1.2,
      easing: action.easing || null,
      resolveStart: () => (startKey ? this._subjectAnchor(subject, startKey) : null),
      resolveEnd: () => this._subjectAnchor(subject, action.anchorEnd),
    });
  }

  /**
   * 采集多个主体的实时世界位置（汇流镜头的数据源）。
   * @param {string[]|string} subjectIds 主体 id 列表（'A'/'B'/...），或逗号分隔字符串，或 'all'（所有在场角色）
   * @returns {Array<{x:number,y:number,z:number}>} 各主体位置（仅含存在的角色）
   */
  _groupPositions(subjectIds) {
    const mgr = this.ctx?.characterMgr;
    if (!mgr) return [];
    // 归一化为 id 数组
    let ids = [];
    if (Array.isArray(subjectIds)) {
      ids = subjectIds;
    } else if (typeof subjectIds === 'string') {
      const s = subjectIds.trim();
      if (s === 'all' || s === '') {
        ids = [...mgr.characters.keys()];
      } else {
        ids = s.split(',').map(x => x.trim()).filter(Boolean);
      }
    } else if (!subjectIds) {
      ids = [...mgr.characters.keys()];
    }
    const pts = [];
    for (const id of ids) {
      const char = mgr.get(id);
      if (!char || !char.group || !char.group.position) continue;
      const p = char.group.position;
      pts.push({ x: p.x, y: p.y, z: p.z });
    }
    return pts;
  }

  /**
   * ★ 第88轮：汇流取景权重（第80轮 computeGroupBounds weights 通路的调用方接线）。
   * 语义：action.subject 是焦点人物（宏 `converge subject=A` 既有语法），权重 2、
   *   其余 1 —— Cinemachine TargetGroup Weight 同义。权重只影响注视点
   *   （weightedCenter → convergeShotPose 的 focus），取景半径永不因权重改写
   *   （缩半径会裁切人物，第80轮工单 §2 D1.4）。
   * 返回 null（无焦点 / center / 焦点不在群内）⇒ 与改前逐字段相同（零回归）。
   * 判定侧（cut-player.js:4026 / converge-detect.mjs）**不传**权重：判定半径必须
   *   覆盖全体，与取景注视点是两件事——只有执行层取景链传权重。
   * @param {object|null} action camera_converge 动作（读 subject）
   * @param {string|Array|null} subjectIds 与 _groupPositions 同源的原始归组参数
   * @returns {Array<number>|null}
   */
  _convergeWeights(action, subjectIds) {
    const focus = action && action.subject;
    if (!focus || focus === 'center') return null;
    const mgr = this.ctx?.characterMgr;
    if (!mgr) return null;
    // 归一化 ids：与 _groupPositions 同口径（数组 / 'all' / 逗号串 / 缺省）
    let ids = [];
    if (Array.isArray(subjectIds)) {
      ids = subjectIds;
    } else if (typeof subjectIds === 'string') {
      const s = subjectIds.trim();
      if (s === 'all' || s === '') {
        ids = [...mgr.characters.keys()];
      } else {
        ids = s.split(',').map(x => x.trim()).filter(Boolean);
      }
    } else if (!subjectIds) {
      ids = [...mgr.characters.keys()];
    }
    const weights = [];
    let hit = false;
    for (const id of ids) {
      const char = mgr.get(id);
      if (!char || !char.group || !char.group.position) continue;   // 与 _groupPositions 同跳过
      const isFocus = id === focus;
      if (isFocus) hit = true;
      weights.push(isFocus ? 2 : 1);
    }
    return hit ? weights : null;
  }

  /**
   * 【B-01·第 11 轮】定点动作落位：把 action.position（绝对世界坐标）落到角色 group.position。
   * 为什么必须在执行层做：判定侧 `_trackPosAt` 读「time≤at 最近动作的 node.position」
   * （cut-player.js），磁力 `magnetizePair` 的写值口径也承诺「只写节点 position，
   * 同时改判定与画面」——若执行层不落位，判定 true 而画面不动（P291 D1 / P294 B10 实测 26/28 格）。
   * 机制说明：这是**绝对落位**，不是 P4 applyRootOffset 那类**叠加偏移**——
   * 两者机制不同，不得互相替代。移动动作（walk/run）的 position 在宏构建期已被
   * `delete act.position`（cut-player.js）天然豁免，无需在此额外设门。
   * y 哨兵与 characters.spawn / spawn_character 复用分支同口径：
   * undefined/null/0/旧基准 15 都表示「贴地由地表决定」。
   * @returns {boolean} 是否落位
   */
  _applyCharLanding(char, p) {
    if (!char || !char.group || !Array.isArray(p)) return false;
    // 【第50轮·P2 §5.7】硬落位告警（D1=A 配套）：落位点与角色当前位置距离 > 1.5 格
    //   ⇒ 播放中发生了视觉瞬移。正常定点动作落位距离≈0（position 由前序移动终点派生）；
    //   只有补走未在时限内完成、或缺少补走段（R6：改了位移终点但后续固定 position 写死）
    //   才会远距硬落。此告警让瞬移可被探针按 console 抓取，不再静默。
    const _landDx = (p[0] || 0) - char.group.position.x;
    const _landDz = (p[2] || 0) - char.group.position.z;
    const _landDist = Math.hypot(_landDx, _landDz);
    // 【第51轮·P3 INV-1 闸门】enforce 模式：默认 warning（零回归），开关式 enforce。
    //   enforce=true 时**拒绝执行远距落位**（返回 false，角色留在原地），
    //   把"绝不瞬移"从口号变成可执行的硬闸：宁可这一帧不动，也不瞬移。
    //   为什么默认关：既有工程里 position 派生口径仍有 R6 残留（后续固定动作 position 写死），
    //   直接 enforce 会让老工程画面卡住 —— 先让用户/判据显式打开（D5=默认 warning，开关式 enforce）。
    const _landEnforce = (typeof window !== 'undefined') && window.__CHAR_LANDING_ENFORCE === true;
    if (_landDist > 1.5) {
      if (_landEnforce) {
        console.warn(`[位移][enforce] 拒绝硬落位：角色「${char.id || '?'}」距目标 ${_landDist.toFixed(1)} 格（阈值 1.5），保持原地不动 —— 请延长时长或补一段移动`);
        return false;
      }
      console.warn(`[位移] 硬落位（近似瞬移）：角色「${char.id || '?'}」从 (${char.group.position.x.toFixed(1)}, ${char.group.position.z.toFixed(1)}) 跳到 (${(p[0] || 0).toFixed(1)}, ${(p[2] || 0).toFixed(1)})，距离 ${_landDist.toFixed(1)} 格 —— 补走未在时限内完成或缺少补走段`);
    }
    const yRaw = p[1];
    const _sentinelY = yRaw === undefined || yRaw === null || yRaw === 0 || yRaw === 15;
    char.group.position.x = p[0] || 0;
    char.group.position.z = p[2] || 0;
    if (!_sentinelY) char.group.position.y = yRaw;
    else if (typeof char.refreshGround === 'function') char.refreshGround();
    return true;
  }

  /** 执行单个动作 */
  _executeAction(action, seekFastForward = false) {
    const { world, characterMgr, cameraCtrl, fadeEffect, subtitleSystem, scene, camera } = this.ctx; if (action.type && action.type.startsWith('camera_') && cameraCtrl) cameraCtrl.setShake(0);   // 【第248轮】抖动是镜次级属性：每个相机事件先收抖，再由 support=handheld 重新起（不跨镜续传）
    // ★ Wave2B·D4：把当前 action 挂在 executor 上，供 _applySupport（handheld 分支）
    //   读 action.shakeAmp / action.shakeFreq。不改 _applySupport 签名、不改 switch 内
    //   8 个调用点——它们 Wave1-B 刚动过，保持原样。无新字段时读 undefined → ?? 走默认值。
    this._currentAction = action;

    // v4: 角色动作预处理 — 设置intensity和blend
    // 【第 13 轮 W-12】blend 断线修复：原代码写 `_char._blender._manualDuration`，
    //   而 v4 的 _char 没有 _blender（旧版 TransitionBlender 也没有 _manualDuration 这个字段，
    //   见 legacy studio-animation-engine.deprecated.js:149-166 构造函数）⇒ 整个 if 恒假，
    //   宏里的 blend= 静默丢失、无日志。现改为写真实存在的一次性覆盖位 _blendOverride，
    //   由动作入口（enterBaseAction / enterOverlayAction / stopAction）消费一次即清。
    //   _blendChar 用于 switch 结束后兜底清空：本事件若没进任何动作（pose/face/remove），
    //   槽位必须复位，否则会被下一个动作误读。
    let _blendChar = null;
    if (action.type && action.type.startsWith('character_') && action.id) {
      const _char = characterMgr.characters.get(action.id);
      if (_char) {
        const intensity = action.intensity !== undefined ? action.intensity : 1;
        _char._actionIntensity = intensity;
        // 【B-01·第 11 轮】定点动作落位：判定/磁力/范围带都按「该时刻最近动作的
        //   node.position」取位（B 口径），执行层必须把同一份位置落到画面上——
        //   否则「判定 true 画面 26 格」（P291 D1/P294 B10 实测）。spawn_character
        //   自带落位（下方分支），跳过防双写。移动动作 position 已在建宏期删除，天然豁免。
        if (action.type !== 'spawn_character' && Array.isArray(action.position)) {
          this._applyCharLanding(_char, action.position);
        }
        if (_char._secondaryMotion) _char._secondaryMotion.setStrength(intensity);
        if (_char._microMotion) _char._microMotion.setStrength(intensity);
        // blend 手动覆盖过渡时长：本次事件一次性覆盖（优先级高于状态对查表自动规则）；
        // 无 blend 时显式写 null，避免继承上一条动作的手动值。
        applyActionBlend(_char, action);
        _blendChar = _char;
      }
    }

    // WP32：带位移的一次性事件统一入口（移动防守：retreat_dodge/roll_out/dodge_weapon/dodge/backstep，
    //   以及 fly/leap_fwd/leap_back/slide 的 displacement 事件）。
    //   必须放在 generic 分支之前：否则带 path 的泛化武器动作会被 playWeaponAction 原地表演、path 被丢弃。
    //   位移与动画同一 duration 同步（characters.oneShotMoveAlong 内部 _startPath 按 duration 反推速度）。
    if (action.displacement === true && Array.isArray(action.path) && action.path.length && typeof action.animState === 'string' && action.animState) {
      const facingOpts = (action.startFacing !== undefined || action.endFacing !== undefined)
        ? { startFacing: action.startFacing, endFacing: action.endFacing }
        : null;
      // 未显式携带起止朝向时：进入前面向目标（与 generic 分支同口径）；显式朝向数值优先，不被 lookAt 覆盖
      if (!facingOpts && action.target && typeof characterMgr.get === 'function' && action.target !== action.id) {
        const faceTarget = characterMgr.get(action.target);
        if (faceTarget && faceTarget.group && faceTarget.group.position && characterMgr.lookAt) {
          const tp = faceTarget.group.position;
          characterMgr.lookAt(action.id, [tp.x, tp.y, tp.z]);
        }
      }
      if (_blendChar) { _blendChar._blendOverride = null; _blendChar = null; }
      characterMgr.oneShotMove(
        action.id,
        action.animState,
        action.path,
        action.duration ?? 1,
        action.variant || 'neutral',
        facingOpts,
        {
          grounded: action.grounded === true,
          playbackTimeMap: action.playbackTimeMap || null,
          playbackPolicy: action.playbackPolicy || null,
        }
      );
      return;
    }
    // 【第68轮扩编】泛化武器/战斗动作事件：只有 generic=true 的事件（第68轮起的
    //   28 个新动作）走这里，统一通用一次性入口 —— 不再各自复制「角色方法 +
    //   manager 分发 + switch 分支」三层样板。旧四动作 generic 缺省假，
    //   继续走下面原有 switch 分支（它们依赖各自专用 ctx 字段），不受影响。
    //   武器轨道是独立 prop_* 事件，本事件到此为止。
    if (action.generic === true && typeof action.animState === 'string' && action.animState &&
        typeof characterMgr.playWeaponAction === 'function') {
      // 此路不进动作入口（playWeaponAction 走武器动作自有时序），blend 槽位无人消费 ⇒ 就地清
      if (_blendChar) { _blendChar._blendOverride = null; _blendChar = null; }
      // WP26-A：携带 target 的武器动作在进入前排先面向目标（不写宏、不改 DSL）。
      // 同刻显式 character_face_angle 事件排在本事件之后，仍可覆盖自动朝向。
      if (action.target && typeof characterMgr.get === 'function' && action.target !== action.id) {
        const faceTarget = characterMgr.get(action.target);
        if (faceTarget && faceTarget.group && faceTarget.group.position && characterMgr.lookAt) {
          const tp = faceTarget.group.position;
          characterMgr.lookAt(action.id, [tp.x, tp.y, tp.z]);
        }
      }
      // W11 WP-02：把窗口→源映射/策略透传给动作运行时（无则旧 legacy 路径）。
      characterMgr.playWeaponAction(action.id, action.animState, action.duration ?? 4, {
        playbackTimeMap: action.playbackTimeMap || null,
        playbackPolicy: action.playbackPolicy || null,
      });
      return;
    }
    // WP26-C：配对态过滤守方自造来袭武器事件（含其镜头焦点事件）。
    // 非配对单放动作时宿主不抑制，solo 演出逐位不变。
    if (action && typeof action.type === 'string' && action.type.startsWith('prop_') && action.key
        && this.ctx && typeof this.ctx.isPairedDefensePropSuppressed === 'function'
        && this.ctx.isPairedDefensePropSuppressed(action.id, action.key, this._execTime ?? this.currentTime)) {
      return;
    }

    try {
    switch (action.type) {

      /* --- 世界构建 --- */
      case 'generate_structure': {
        const blocks = generateStructure(
          action.generator,
          action.position[0], action.position[1], action.position[2],
          action.params || {}
        );
        if (action.animated !== false) {
          // 动画方式逐批生成
          world.buildStructureAnimated(blocks, action.speed || 80);
        } else {
          world.buildStructureInstant(blocks);
        }
        break;
      }

      case 'generate_terrain': {
        // 生成基础地形（草地平台）
        const { cx, cz, radius, y } = action;
        const blocks = [];
        for (let x = -radius; x <= radius; x++) {
          for (let z = -radius; z <= radius; z++) {
            if (x * x + z * z <= radius * radius) {
              blocks.push({ x: cx + x, y: y, z: cz + z, type: action.blockType || 1 });
            }
          }
        }
        world.buildStructureInstant(blocks);
        break;
      }

      case 'clear_world': {
        world.clearAll();
        characterMgr.clear();
        break;
      }

      case 'generate_scene': {
        // 场景生成由 game.js 处理，这里跳过
        break;
      }

      /* --- 角色控制 ---
       * v4 地形地表高由世界 getSurfaceHeight / ctx.surfaceY 驱动，角色脚底贴地表；
       * 宏命令 Y 坐标走绝对世界坐标，旧 legacy 站位 Y=15 在 macro-system 解析入口 remap 到地表基准。
       */
      case 'spawn_character': {
        console.log('[Timeline] spawn_character:', action.id, action.skin, 'at', action.position);
        // 第 6 轮：seek 期间「同 id 同皮肤」不重建角色，只把位置/朝向归位。
        //
        // 为什么：seek 的语义是「时间线倒回去再重放」，不是「换一个角色」。
        //   但 spawn_character 一律走 CharacterManager.spawn → 内部先 remove 再 new，
        //   于是每次拖时间轴都换一个新 VoxelCharacter 对象。
        //   凡是「挂在角色名下」的东西（真盔甲 wrapper、手持道具、任何 attachExternal 的资源）
        //   都会随旧对象一起销毁 → 拖一下时间轴盔甲就没了；不销毁则留一具绑着死骨骼的孤儿壳。
        //   2026-11-13 实测：spawn→挂甲→同 id 再 spawn，orphan=1 / liveBound=0（盔甲壳留在原地）。
        //
        //   复用是安全的：实测两个同参角色的 53 个 pivot rest 世界矩阵 maxDiff = 0，
        //   即「重建」与「复用」在当前参数下不可区分；而动作状态由 seek 重放逐条重算，不依赖新对象。
        const _exist = (seekFastForward && characterMgr.get) ? characterMgr.get(action.id) : null;
        const _sameSkin = _exist && (!action.skin || _exist.skinName === action.skin);
        if (_exist && _sameSkin) {
          // 归位即可：位置交给下面的统一逻辑，姿态由随后的 _fastForwardContinuous / 快照重算
          // 【B-01·第 11 轮】落位逻辑抽为 _applyCharLanding（与 character_* 预处理块共用，含 y 哨兵）
          if (Array.isArray(action.position)) {
            this._applyCharLanding(_exist, action.position);
          }
          if (typeof _exist._resetPose === 'function') _exist._resetPose();
          if (typeof action.facing === 'number' && _exist.group) _exist.group.rotation.y = action.facing;
        } else {
          characterMgr.spawn(
            action.id,
            action.skin || 'hero',
            action.position,
            null,
            { skinExplicit: !!action.skinExplicit }
          );
        }
        // 【v4 换装·L1 数据链闭环】spawn 后把宏里的服装态落到角色上。
        //   这里只驱**体素层**（outfitState 三态 → applyOutfit 改 garmentMesh 可见性）；
        //   真盔甲（soldier/xbot 的 glb 绑定）由剪辑台播放器侧通过 GLTFLoader + bind-pipeline
        //   与 syncTrackArmor 挂载，本模块只负责体素服装数据层。
        //   守卫 applyOutfit 是否存在：cinematic-bridge / 旧 CharacterManager 的鸭子类型
        //   可能不带这个方法，缺失时只记录状态不报错。
        {
          const _c = characterMgr.get ? characterMgr.get(action.id) : null;
          if (_c) {
            if (typeof action.outfitState === 'number') _c.outfitState = action.outfitState;
            if (action.garment) _c.garment = action.garment;
            if (typeof _c.applyOutfit === 'function') _c.applyOutfit();
            // 【素体三型 · 第36轮】body=auto|male|female 落数据层；
            //   男/女素体的 GLB 蒙皮绑骨需要 GLTFLoader + bind-pipeline（剪辑台侧能力），
            //   通过 __cpBody 钩子（duck-typing，同 __cpArmor 模式）异步接管；
            //   钩子不在场（主界面/旧宿主）时 body 数据只留存，体素素体照常显示。
            if (action.body) _c.body = action.body;
            if (typeof window !== 'undefined' && window.__cpBody && typeof window.__cpBody.syncChar === 'function') {
              try { window.__cpBody.syncChar(_c, action.body || 'auto'); } catch (e) { console.warn('[Timeline·素体] 同步失败:', e && e.message); }
            }
            // 【第39轮·服装显示链】真盔甲钩子（duck-typing，同 __cpBody 模式）：
            //   此前这里只落数据层（注释自称"播放器侧尚未接入，属独立工单"），2026-11-20 实证
            //   （量具/_zoom39/verify39.cjs S2）：每次全新 spawn（首次播放/换皮肤/非 seek 重播）
            //   真盔甲网格随旧角色对象一起销毁，spawn 后只剩体素占位——而面板手动挂甲能成，
            //   只因面板 pushToScene 调了 syncTrackArmor。补上同一钩子，spawn 与面板走同一条路。
            //   worn 从 outfitState 推导（宏无 armorWorn 字段）：outfit=2（无装）⇒ 脱；
            //   outfit=0/1 ⇒ 按 garment 穿上。armorWorn 语义与面板 track.armorWorn 一致。
            if (typeof window !== 'undefined' && window.__cpArmor && typeof window.__cpArmor.sync === 'function') {
              try {
                window.__cpArmor.sync({
                  id: action.id,
                  garment: action.garment || 'none',
                  armorWorn: (typeof action.outfitState === 'number' ? action.outfitState : 2) !== 2,
                });
              } catch (e) { console.warn('[Timeline·盔甲] 同步失败:', e && e.message); }
            }
          }
        }
        if (action.showName) {
          characterMgr.showName(action.id, true);
        }
        break;
      }

      case 'character_walk': {
        // FIX-P1-15: 传递 intensity 参数，与 wave/attack/cheer 保持一致
        // 第90轮：传递起止双朝向（startFacing/endFacing），移动中按进度插值
        const facingOpts = (action.startFacing !== undefined || action.endFacing !== undefined)
          ? { startFacing: action.startFacing, endFacing: action.endFacing }
          : null;
        // Wave11：第7参 duration——macro 写了 dur=N 时，walkAlong 内部反推 speed=路径长/N，覆盖 speed=
        characterMgr.walk(action.id, action.path, action.speed || 3, null, action.intensity ?? 1.0, facingOpts, action.duration ?? null);
        // P11: 如果指定了 blend2d，应用2D移动混合
        if (action.blend2d) {
          const char = characterMgr.get(action.id);
          if (char && char.setMoveBlend2D) {
            char.setMoveBlend2D(action.blend2d.x, action.blend2d.y);
          }
        }
        break;
      }

      case 'character_run': {
        // FIX-P1-15: 传递 intensity 参数
        // 第90轮：传递起止双朝向（startFacing/endFacing），移动中按进度插值
        const facingOpts = (action.startFacing !== undefined || action.endFacing !== undefined)
          ? { startFacing: action.startFacing, endFacing: action.endFacing }
          : null;
        // Wave11：第7参 duration——macro 写了 dur=N 时，runAlong 内部反推 speed=路径长/N，覆盖 speed=
        characterMgr.run(action.id, action.path, action.speed || 5, null, action.intensity ?? 1.0, facingOpts, action.duration ?? null);
        // P11: 如果指定了 blend2d，应用2D移动混合
        if (action.blend2d) {
          const char = characterMgr.get(action.id);
          if (char && char.setMoveBlend2D) {
            char.setMoveBlend2D(action.blend2d.x, action.blend2d.y);
          }
        }
        break;
      }

      case 'character_stop': {
        characterMgr.stop(action.id);
        break;
      }

      // 第91轮：一次性移动动作（飞行/前跃/后跃/落地滑行）。
      // 与 walk/run 的区别：动画姿态播放一次，位移在同一 duration 内同步完成。
      // 复用 characterMgr.oneShotMove（内部映射到 VoxelCharacter.oneShotMoveAlong）。
      case 'character_fly':
      case 'character_leap_fwd':
      case 'character_leap_back':
      case 'character_slide': {
        const animStateMap = {
          character_fly: 'flying',
          character_leap_fwd: 'leap_forward',
          character_leap_back: 'leap_backward',
          character_slide: 'slide_landing',
        };
        const animState = animStateMap[action.type];
        // 起止双朝向（同 walk/run，第90轮）
        const facingOpts = (action.startFacing !== undefined || action.endFacing !== undefined)
          ? { startFacing: action.startFacing, endFacing: action.endFacing }
          : null;
        characterMgr.oneShotMove(
          action.id,
          animState,
          action.path,
          action.duration ?? 1,
          action.variant || 'neutral',
          facingOpts
        );
        break;
      }

      case 'character_wave': {
        characterMgr.wave(action.id, action.duration ?? 2, action.intensity ?? 1.0);
        break;
      }

      case 'character_attack': {
        characterMgr.attack(action.id, action.duration ?? 1, action.intensity ?? 1.0);
        break;
      }

      case 'character_cast': {
        characterMgr.cast(action.id, action.duration ?? 2);
        break;
      }

      case 'character_sit': {
        characterMgr.sit(action.id, action.intensity ?? 1.0);
        break;
      }

      case 'character_stand': {
        characterMgr.stand(action.id);
        break;
      }

      case 'character_jump': {
        characterMgr.jump(action.id, action.duration ?? 1);
        break;
      }

      case 'character_bow': {
        characterMgr.bow(action.id, action.duration ?? 1.5);
        break;
      }

      case 'character_nod': {
        characterMgr.nod(action.id, action.duration ?? 1);
        break;
      }

      case 'character_shake_head': {
        characterMgr.shakeHead(action.id, action.duration ?? 1);
        break;
      }

      case 'character_look_around': {
        characterMgr.lookAround(action.id, action.duration ?? 3);
        break;
      }

      case 'character_point': {
        characterMgr.point(action.id, action.duration ?? 2);
        break;
      }

      case 'character_cheer': {
        characterMgr.cheer(action.id, action.duration ?? 2, action.intensity ?? 1.0);
        break;
      }

      case 'character_hit': {
        characterMgr.hit(action.id, action.duration ?? 0.5);
        break;
      }

      // Wave1B：四档倒地/体态反应（D15）—— 踉跄/跪咳/僵直倒地/扒沿悬垂
      case 'character_stagger': {
        characterMgr.stagger(action.id, action.duration ?? 0.8);
        break;
      }

      case 'character_kneel_cough': {
        characterMgr.kneelCough(action.id, action.duration ?? 1.5);
        break;
      }

      case 'character_talk': {
        characterMgr.talk(action.id, action.duration ?? 3);
        break;
      }

      case 'character_pant_on_knee': {
        characterMgr.pantOnKnee(action.id, action.duration ?? 4);
        break;
      }

      case 'character_fall_back_stiff': {
        characterMgr.fallBackStiff(action.id, action.duration ?? 1.2);
        break;
      }

      case 'character_lie_down': {
        characterMgr.lieDown(action.id, action.duration ?? 3.2);
        break;
      }

      case 'character_hang_off_edge': {
        characterMgr.hangOffEdge(action.id, action.duration ?? 2.0);
        break;
      }

      // Wave4B：D9 武器类 6 个 + D11 复合动作 5 个 —— 执行层补全
      case 'character_draw_sword': {
        characterMgr.drawSword(action.id, action.duration ?? 2.5);
        break;
      }

      case 'character_sheathe_sword': {
        characterMgr.sheatheSword(action.id, action.duration ?? 2.0);
        break;
      }

      case 'character_sword_parry': {
        characterMgr.swordParry(action.id, action.duration ?? 2.5);
        break;
      }

      case 'character_blade_shatter': {
        characterMgr.bladeShatter(action.id, action.duration ?? 2.0);
        break;
      }

      case 'character_plant_staff': {
        characterMgr.plantStaff(action.id, action.duration ?? 2.5);
        break;
      }

      case 'character_whip_lash': {
        characterMgr.whipLash(action.id, action.duration ?? 2.0);
        break;
      }

      case 'character_slam_desk': {
        characterMgr.slamDesk(action.id, action.duration ?? 1.5);
        break;
      }

      case 'character_raise_fist_half': {
        characterMgr.raiseFistHalf(action.id, action.duration ?? 2.0);
        break;
      }

      case 'character_pump_fist': {
        characterMgr.pumpFist(action.id, action.duration ?? 2.0);
        break;
      }

      case 'character_throw_head_back_yell': {
        characterMgr.throwHeadBackYell(action.id, action.duration ?? 2.5);
        break;
      }

      case 'character_combo': {
        characterMgr.comboAction(action.id, action.duration ?? 4.0);
        break;
      }

      case 'character_dodge': {
        characterMgr.dodge(action.id, action.duration ?? 0.5);
        break;
      }

      case 'character_pose': {
        // 静态姿态定格（pose-studio输出的关节级控制）
        // 格式：{ type: 'character_pose', id: 'hero', duration: 3, joints: {...} }
        // 支持可选 transition 参数（秒），>0 时平滑过渡进入/退出，而非瞬切
        const char = characterMgr.get(action.id);
        if (char && action.joints) {
          const transition = (typeof action.transition === 'number' && action.transition >= 0) ? action.transition : 0.35;
          char.applyPose(action.joints, { transition });
          // duration结束后自动清除静态姿态，恢复动态动画（同样平滑过渡回）
          const poseDuration = action.duration ?? 2;
          // seek 快进重放时：不挂 setTimeout 清除器（避免 seek 后遗留的定时器
          // 在错误时刻清掉姿态，导致 seek 落点状态不对）。
          if (!seekFastForward) {
            setTimeout(() => {
              if (char.poseMode) char.clearPose({ transition });
            }, poseDuration * 1000);
          }
          console.log(`[Cinematic] 静态姿态已应用: ${action.id}, 持续${poseDuration}s, 过渡=${transition}s`);
        }
        break;
      }

      case 'character_face': {
        // 让角色面向另一个角色或一个坐标
        if (action.target) {
          const target = characterMgr.get(action.target);
          if (target) {
            characterMgr.lookAt(action.id, [target.group.position.x, target.group.position.y, target.group.position.z]);
          }
        } else if (action.position) {
          characterMgr.lookAt(action.id, action.position);
        }
        break;
      }

      /* ===== 【第59轮】世界道具（离体肢体）三事件 =====
       * 道具锚点转移：prop_spawn 世界→场景 ｜ prop_pickup 世界→手腕 ｜ prop_drop 手腕→世界。
       * 锚点系统完全复用：手持物 = 腕 pivot 挂载（characters.js adopt/release），
       * 离体 = 世界坐标挂载（cut-player.js spawnWorldProp）。几何全程不销毁重建。 */
      case 'prop_spawn': {
        // { type:'prop_spawn', propId:'sword', pos:[x,y,z] | anchor:{ref,off}, facing?, color?, key?, id?, target? }
        // 第61轮：anchor 存在时先解析为世界坐标（武器动作预设的来袭道具）；
        //   解析失败不猜位置，warn 后跳过。
        if (this.ctx && typeof this.ctx.spawnWorldProp === 'function') {
          let pos = action.pos;
          if (action.anchor && typeof this.ctx._resolvePropAnchor === 'function') {
            pos = this.ctx._resolvePropAnchor(action.anchor, action.id, action.target);
            if (!pos) {
              console.warn(`[Cinematic] prop_spawn 锚点解析失败：${JSON.stringify(action.anchor)}`);
              break;
            }
          }
          const key = this.ctx.spawnWorldProp(action.propId, pos, {
            facing: action.facing, color: action.color, key: action.key,
          });
          if (!key) console.warn(`[Cinematic] prop_spawn 失败：propId=${action.propId}（词表外或坐标非法）`);
        }
        break;
      }
      case 'prop_pickup': {
        // { type:'prop_pickup', id:'A', side:'right', key? }
        // key 缺省 = 抓距角色最近的一件世界道具（「拿起身边道具」语义，不指定不空手）
        if (this.ctx && typeof this.ctx.pickupWorldProp === 'function') {
          let key = action.key || null;
          if (!key) {
            const me = this._subjectPosition(action.id);
            const props = this.ctx.worldProps;
            if (me && props && props.size) {
              let best = null, bestD = Infinity;
              for (const [k, e] of props) {
                const d = (e.mesh.position.x - me.x) ** 2 + (e.mesh.position.z - me.z) ** 2;
                if (d < bestD) { bestD = d; best = k; }
              }
              key = best;
            }
          }
          if (key) this.ctx.pickupWorldProp(key, action.id, action.side || 'right');
          else console.warn(`[Cinematic] prop_pickup 失败：${action.id} 身边没有世界道具`);
        }
        break;
      }
      case 'prop_drop': {
        // { type:'prop_drop', id:'A', side:'right', key?, off? }
        // 第61轮：key 可指定（武器动作预设的 _thrown 前缀键，供后续 prop_fly 引用）
        // 第68轮扩口②：off = 保高释放（相对腕部世界位的偏移），缺省贴地不变
        if (this.ctx && typeof this.ctx.dropWorldProp === 'function') {
          this.ctx.dropWorldProp(action.id, action.side || 'right', { key: action.key, off: action.off || null });
        }
        break;
      }
      case 'prop_ensure': {
        // 【第61轮】{ type:'prop_ensure', id:'A', side:'right', propId:'sword' }
        // 「默认带武器」的原始状态：该手空则补挂，有武器则原样保留（幂等）。
        if (this.ctx && typeof this.ctx.ensureHandProp === 'function') {
          this.ctx.ensureHandProp(action.id, action.side || 'right', action.propId || 'sword');
        }
        break;
      }
      case 'prop_fly': {
        // 【第61轮】{ type:'prop_fly', key, to:[x,y,z] | toAnchor:{ref,off}, duration?, spin?, resolve?, id?, target? }
        // to 是世界坐标或锚点符号（toAnchor）；锚点在执行层解析（编译层无角色实时位置）。
        // seek 快进：重放时直接落到终态（land 贴地），不挂轨道 —— 与 walk 终点快进同语义。
        if (this.ctx && typeof this.ctx.flyWorldProp === 'function') {
          let to = action.to;
          if (action.toAnchor && typeof this.ctx._resolvePropAnchor === 'function') {
            to = this.ctx._resolvePropAnchor(action.toAnchor, action.id, action.target);
            if (!to) {
              console.warn(`[Cinematic] prop_fly 终点解析失败：${JSON.stringify(action.toAnchor)}`);
              break;
            }
          }
          const ok = this.ctx.flyWorldProp(action.key, to, {
            duration: action.duration,
            spin: action.spin,
            resolve: action.resolve,
            ease: action.ease,
            arc: action.arc,
            spinAxis: action.spinAxis,
            t0: this.currentTime,
          });
          if (!ok) console.warn(`[Cinematic] prop_fly 失败：key=${action.key}（道具不存在或坐标非法）`);
          if (ok && seekFastForward && this.ctx.worldProps) {
            const entry = this.ctx.worldProps.get(action.key);
            if (entry && entry.motion) {
              // 第61轮修复：终态坐标用**已解析的 to**（预设展开的事件只带 toAnchor，
              // action.to 是 undefined —— 原写法在 seek 重放时抛 TypeError 中断 seek，
              // 武器停在起飞点而不是终点）。
              // L37-B（第66轮）：终态 y 恒取贴地。当时值域只有 {land}，快进与稳态同语义。
              // 第68轮（43 号 §9 扩口①③）：值域扩到 {land, hold}、贴地含接地补偿 lift 后，
              //   快进必须与稳态 _updateWorldProps 同语义，两处分叉都由界面探针实测抓出：
              //   ① land：稳态 y = surfaceY + lift，快进原写 gy2=surfaceY ⇒ seek 后武器
              //      半埋 lift 深度；现在 gy2 含 entry.lift。
              //   ② hold：稳态悬停停在 fly 终点 to[1]，快进原写恒贴地 ⇒ seek 与播放
              //      终态分叉；现在按 motion.resolve 分支（hold → to[1]，land → gy2）。
              const _sy = this.ctx.surfaceY !== undefined ? this.ctx.surfaceY : 0;
              const gy2 = _sy + (Number.isFinite(entry.lift) ? entry.lift : 0);
              const holdEnd = entry.motion.resolve === 'hold';
              entry.mesh.position.set(to[0], holdEnd ? to[1] : gy2, to[2]);
              entry.mesh.rotation.y = entry.motion.facing0 + entry.motion.spin * Math.PI * 2;
              entry.motion = null;
            }
          }
        }
        break;
      }

      case 'prop_focus': {
        // 【第62轮·L36-A】{ type:'prop_focus', key, offset? } —— 镜头焦点交给世界道具。
        // follow 通道本就多态（update: targetPos = followTarget.position || followTarget），
        // 世界道具 mesh 有 .position 且被 _updateWorldProps 每帧推进 ⇒ 零新增轨道，
        // 焦点自动贴住飞行中的武器。seek 快进：机位直接落到道具当前位置（follow 每帧
        // lerp dt*3 虽会收敛，但重放起点可能离道具很远，跳变半场）。
        const wpEntry = this.ctx && this.ctx.worldProps ? this.ctx.worldProps.get(action.key) : null;
        const cam = this.ctx && this.ctx.cameraCtrl;
        if (!wpEntry || !wpEntry.mesh || !cam) {
          console.warn(`[Cinematic] prop_focus 失败：key=${action.key}（道具不存在）`);
          break;
        }
        const foff = Array.isArray(action.offset) && action.offset.length >= 3 ? action.offset : [5, 3, 5];
        cam.follow(wpEntry.mesh, foff);
        if (seekFastForward) {
          const mp = wpEntry.mesh.position;
          cam.camera.position.set(mp.x + foff[0], mp.y + foff[1], mp.z + foff[2]);
          if (cam.currentLookAt) cam.currentLookAt.set(mp.x, mp.y, mp.z);
        }
        break;
      }
      case 'prop_focus_release': {
        // 【第62轮·L36-A】到终点放手：followTarget=null ⇒ cut-player._animate 的
        // driven 判定翻 false，镜头交还常规通道（既有镜头事件/默认机位接管）。
        // 执行器不硬造机位 —— 与 R25 同纪律：开跟与放手写在同一个条件式的两支上。
        if (this.ctx && this.ctx.cameraCtrl) this.ctx.cameraCtrl.followTarget = null;
        break;
      }

      /* ===== 【第61轮】武器动作（攻/守两大类）—— 本体关节表演 =====
       * 武器轨道由 macroToTimeline 展开的 prop_* 道具事件驱动（本体/道具解耦）：
       * 这些 case 只调 characterMgr 的状态方法，不碰道具。 */
      case 'character_throw_light': {
        characterMgr.throwWeapon(action.id, action.duration ?? 1.2);
        break;
      }
      case 'character_throw_heavy': {
        characterMgr.throwHeavyWeapon(action.id, action.duration ?? 1.6);
        break;
      }
      case 'character_parry_kick': {
        characterMgr.parryKick(action.id, action.duration ?? 1.4);
        break;
      }
      case 'character_dodge_weapon': {
        characterMgr.dodgeWeapon(action.id, action.duration ?? 1.0);
        break;
      }

      case 'character_face_angle': {
        // 第87轮：预设朝向（弧度）。小地图 12 向/4 向量化后落成一个连续角度，
        // 直接喂给引擎的 setFacing（引擎 360° 朝向不变，这里只是预设的落地入口）。
        if (action.facing !== undefined && action.facing !== null) {
          characterMgr.setFacing(action.id, action.facing);
        }
        break;
      }

      // ====== v3 新增动作处理器 ======
      case 'character_shrug': {
        characterMgr.shrug(action.id, action.duration ?? 1);
        break;
      }

      case 'character_kick': {
        characterMgr.kick(action.id, action.duration ?? 0.8);
        break;
      }

      case 'character_uppercut': {
        characterMgr.uppercut(action.id, action.duration ?? 1);
        break;
      }

      case 'character_backstep': {
        characterMgr.backstep(action.id, action.duration ?? 0.7);
        break;
      }

      case 'character_stretch': {
        characterMgr.stretch(action.id, action.duration ?? 2);
        break;
      }

      /* --- 粒子特效 --- */
      case 'spawn_particle': {
        const pos = new THREE.Vector3(action.position[0], action.position[1], action.position[2]);
        const ps = this.ctx.particleSystem;
        const opts = action.options || {};
        const em = ps.create(action.id, action.particleType, pos, opts);
        // WP35-03：seek 重放短寿命爆发特效（duration 非空或 burst 单次迸发）时按已流逝时间预推进粒子寿命；
        // 早已消散的旧火花不再以“刚爆炸”满状态复活，仍在寿命内的呈现真实余烬。持久环境粒子照常重放。
        if (seekFastForward && (opts.duration != null || opts.burst)
            && Number.isFinite(this._seekTargetTime) && em && typeof em.seekAdvance === 'function') {
          const since = this._seekTargetTime - (Number.isFinite(this._execTime) ? this._execTime : this._seekTargetTime);
          em.seekAdvance(Math.max(0, since));
          if (em.dead && ps && typeof ps.remove === 'function') ps.remove(action.id);
        }
        break;
      }

      case 'stop_particle': {
        // 优先按 id 停止；若给了 particleType 则按类型批量停止
        if (action.id) {
          this.ctx.particleSystem.remove(action.id);
        } else if (action.particleType) {
          this.ctx.particleSystem.removeByType(action.particleType);
        }
        break;
      }

      case 'character_look_at': {
        // 第100轮 W2：target 是角色 id 字符串（宏 `look_at target=A`），不能当坐标读——
        //   原样传给 lookAt 会 `pos[0]-x = undefined-x = NaN` → `rotation.y = atan2(NaN,NaN)`
        //   → 角色全部网格 matrixWorld NaN（150/150 不可见）。
        //   与 character_face 同源解析：id → 目标角色**执行时刻**的当前坐标；坐标数组直用；
        //   解析失败不写旋转（保持原朝向），绝不产出 NaN。
        let _laPos = null;
        if (Array.isArray(action.target) && action.target.length >= 3) {
          _laPos = action.target;
        } else if (typeof action.target === 'string' && action.target) {
          const _laTarget = characterMgr.get(action.target);
          if (_laTarget && _laTarget.group && _laTarget.group.position) {
            _laPos = [_laTarget.group.position.x, _laTarget.group.position.y, _laTarget.group.position.z];
          }
        } else if (action.position) {
          _laPos = action.position;
        }
        if (_laPos) characterMgr.lookAt(action.id, _laPos);
        break;
      }

      case 'character_remove': {
        characterMgr.remove(action.id);
        break;
      }

      /* --- 镜头控制 ---
       * v4 地形地表高由世界地表驱动（surfaceY），宏坐标走世界坐标。
       * 角色脚底落在地表，眼高 = 地表 + EYE_ABOVE_FEET(1.68)，身体中部 = 地表 + MID_ABOVE_FEET(0.97)。
       * 镜头 lookAt 缺主体时兜底指向「地表 + 全身中心高」，不再写死旧 Y=17。
       */
      case 'camera_move': {
        // r253·项6：缺 to（目的地）时旧实现把 undefined 透传给 moveTo，
        // `new THREE.Vector3(to[0],to[1],to[2])` 抛 TypeError，被外层 try/catch 吞掉，
        // 镜头不动且只有一条泛化 error。改为前置校验：无效 to 显式 console.warn 并跳过
        // 本次位移（不臆造 [0,0,0] 落点把镜头瞬移到原点），镜头保持原位、时间线继续。
        const toValid = Array.isArray(action.to) && action.to.length >= 3
          && action.to.every(v => typeof v === 'number' && Number.isFinite(v));
        if (!toValid) {
          console.warn('[Timeline] camera_move 缺少合法 to（目的地坐标），已跳过本次位移：',
            { time: action.time, type: action.type, to: action.to });
        } else {
          // ★ 第33轮·工单B：anchor 接线 —— `move subject=A anchor=head` ⇒
          //   终点看向 = A 头部世界位（执行时一次性解析；move 是绝对世界位移，
          //   不做逐帧跟踪，walk 跟拍请用挂载镜头 orbital 通道/工单C）。
          //   缺 subject ⇒ anchor 无主，warn 留痕后走原 lookAt 兜底（不猜 A）。
          let endLookAt = action.lookAt || [0, this._bodyY(null, 'mid'), 0];
          if (action.anchor) {
            if (action.subject) {
              const ap = this._subjectAnchor(action.subject, action.anchor);
              if (ap) endLookAt = [ap.x, ap.y, ap.z];
              else console.warn(`[Timeline] camera_move 锚点解析失败 subject=${action.subject} anchor=${action.anchor}，lookAt 走缺省`);
            } else {
              console.warn(`[Timeline] camera_move 带 anchor=${action.anchor} 但缺 subject= —— anchor 无主已忽略（move 是绝对世界位移，锚点需指定是"谁"的部位）`);
            }
          }
          cameraCtrl.moveTo(
            action.to,
            endLookAt,
            action.duration ?? 2,
            action.easing || 'easeInOutCubic'
          );
        }
        // 增补维度（全类型通用）：焦段 → FOV；器械 → 运动质感（relation 仅 shot/cut 生效）
        if (action.lens) {
          const fov = resolveLensFov(action.lens);
          if (camera && camera.fov !== undefined) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        }
        if (action.support) {
          this._applySupport(action.support, null, action.lookAt || [0, this._bodyY(null, 'mid'), 0], cameraCtrl, camera, action.duration ?? 2);
        }
        break;
      }

      case 'camera_follow': {
        const char = characterMgr.get(action.target);
        if (char) {
          // 第三人称跟随偏移：在角色后上方
          // ★ 第33轮·工单B：anchor 接线 —— `follow target=A anchor=head` ⇒
          //   每帧看向 = A 的锚点世界位（人物走动时锚点跟着走，与跟随语义天然同源）。
          //   锚点解析失败（角色无该 pivot）时回落原 lookAt（target.position.y+2）。
          const anchorProvider = action.anchor
            ? () => this._subjectAnchor(action.target, action.anchor)
            : null;
          cameraCtrl.follow(char.group, action.offset || [12, 10, 12], undefined, anchorProvider);
        }
        // 增补维度（全类型通用）：焦段 → FOV；器械 → 运动质感（relation 仅 shot/cut 生效）
        if (action.lens) {
          const fov = resolveLensFov(action.lens);
          if (camera && camera.fov !== undefined) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        }
        if (action.support) {
          this._applySupport(action.support, action.target, null, cameraCtrl, camera, action.duration ?? 3);
        }
        break;
      }

      case 'camera_orbit': {
        // r253·项2：radius=0（相机贴环心）是显式合法值，旧 `action.radius || 20` 把
        // falsy 的 0 吞成缺省 20 ⇒ 用户显式 0 失效。改用空值合并 ?? ：undefined/null
        // 才兜底 20，显式 0 原样透传（与 macro-system.js:1502 编译层同口径）。
        // ★ 第33轮·工单B：anchor 接线 —— `orbit subject=A anchor=head` ⇒
        //   每帧环绕中心 = A 锚点世界位（圆心 x/z、看向 x/y/z），人物移动时中心跟走。
        //   center= 与 anchor 并存时 anchor 优先（更具体的「环绕谁」表达）。
        //   缺 subject ⇒ anchor 无主，warn 留痕后忽略（走原 center）。
        let orbitAnchorProvider = null;
        if (action.anchor) {
          if (action.subject) {
            orbitAnchorProvider = () => this._subjectAnchor(action.subject, action.anchor);
          } else {
            console.warn(`[Timeline] camera_orbit 带 anchor=${action.anchor} 但缺 subject= —— anchor 无主已忽略（环绕中心请写 subject=<角色> anchor=<部位>）`);
          }
        }
        cameraCtrl.orbit(
          action.center,
          action.radius ?? 20,
          action.height,
          action.duration ?? 8,
          action.startAngle || 0,
          action.revolutions ?? null,
          action.endAngle ?? null,
          orbitAnchorProvider
        );
        // 增补维度（全类型通用）：焦段 → FOV；器械 → 运动质感（relation 仅 shot/cut 生效）
        if (action.lens) {
          const fov = resolveLensFov(action.lens);
          if (camera && camera.fov !== undefined) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        }
        if (action.support) {
          this._applySupport(action.support, null, action.center, cameraCtrl, camera, action.duration ?? 8);
        }
        break;
      }

      case 'camera_stop': {
        cameraCtrl.stop();
        break;
      }

      /* 电影取景语义：shot(=景别) + subject(=主体) + over(=过肩) → 引擎按主体实时位置取景 */
      case 'camera_setup': {
        const sp = this._subjectPosition(action.subject);
        if (!sp) break;
        const over = action.over ? this._subjectPosition(action.over, sp) : null;
        // 锚点：若指定部位，解析其世界坐标并附到 subject 供 resolveShotPose 使用
        const anchorPos = action.anchor ? this._subjectAnchor(action.subject, action.anchor) : null;
        const subject = { x: sp.x, y: sp.y, z: sp.z };   // ★第83轮：补 y——lookAt 高度按 SHOT_LOOK_HEIGHT（脚底基准）算，缺 y 会回退旧地面系 EYE_LEVEL=17
        if (anchorPos) subject._anchor = anchorPos;
        const pose = resolveShotPose(
          action.shotType,
          subject,
          over ? { x: over.x, z: over.z } : null,
          action.azimuth ?? null,
          action.viewAngle ?? null,
          action.anchor ?? null,
          action.distance ?? null,
          action.elevation ?? null,
          // ★ 第51轮：构图两量 + 成片纵横比。偏心是屏幕空间的量，换算成视线转角
          //   必须用视野角与纵横比，缺一个就会偏。
          //   halfNormal 由所属汇流组的半平面现算：过肩镜的角差方程有两个镜像解，
          //   不给半平面就选不定「相机在轴的哪一侧」，两台过肩机会越轴。
          {
            framex: action.framex ?? null,
            fov: action.fov ?? (action.lens ? resolveLensFov(action.lens) : null),
            aspect: camera && camera.aspect ? camera.aspect : null,
            halfNormal: (this.ctx && typeof this.ctx._groupHalfNormal === 'function')
              ? this.ctx._groupHalfNormal(action) : null,
          },
        );
        // 主体关系（camera follows/leads/discovers/holds/observes/blocks）：
        // 按策略调整机位距离与方位（真实影响取景，不是只存字段）
        const posed = applyRelationToPose(pose, action.relation);
        // 第91轮：镜头「函数滑动」——relation=follows/leads 时，镜头持续跟随移动主体，
        // 机位基于主体实时位置动态计算（每帧），而非基于起点静态取景一次。
        // 这是"镜头变换函数"的核心：主体移动时，镜头起止点随主体自动滑动，
        // 复用 CameraController.follow（真实跟随通道，与 fpv 器械承托同源）。
        // offset 由景别位姿相对主体起点推导，保证跟随距离/方位与静态取景一致。
        // 第97轮：移动动作「首尾机位 + 中间函数插值」——
        // 触发条件：主体是移动动作 且 终点机位任一维度存在（azimuthEnd/distanceEnd/elevationEnd）。
        // 语义：镜头从起点机位连续过渡到终点机位，每帧用人物**实时位置**重算球坐标机位
        //      → lookAt 永远锁人，且方位/距离/俯仰可以渐变（follow 做不到后者）。
        // 进度来源与人物朝向插值同源（人物自身弧长进度），两者共用一个进度 → 严格同步。
        // 零回归：无终点机位 / 非移动动作 → 完全走下方原有分支（follow 或 moveTo），行为不变。
        // r253·项5【判定：subjectType 为历史遗留「死读字段」，不接线】
        // 证据：全仓 grep subjectType 仅此处与下方 camera_cut 两处读取，0 处赋值
        // （无 producer）；项目契约脚本 verify-cli-contract136.mjs R2 已将其分类为
        // 「死读确认（有读无写，执行层永远读到 undefined）」。isMovementActionType 的
        // 合法域是 walk/run/fly/leap_fwd/leap_back/slide（主体动作类型），并非 rig 类别，
        // 故按 rig 类别赋 'orbital'/'static' 永远不命中该 Set，接线无效。
        // 活通道是 action.isMovement 布尔（buildMacro 对移动动作节点打标、宏文本 moves=1
        // 解析、macroToTimeline 透传，三段已通）。静态主体 + rig 不进本 orbitalFollow
        // （那是给移动主体锁实时位置的插值通道），由下方 rigPath 定点分支承接。
        const isMoveSubject = action.isMovement === true || isMovementActionType(action.subjectType);
        const hasEndPose = action.azimuthEnd != null || action.distanceEnd != null || action.elevationEnd != null;
        // 第100轮（闸门3 闭环）：rig 也触发 orbital 分支。
        // 此前触发条件只有 End 三值 → 「带函数镜头但没手摆终点机位」的动作被漏掉，
        // 函数镜头永远进不了插值通道。rig 的端点由 resolveOrbitalEndpoints 从
        // rigTrajectory 的 s=0/s=1 采样点反解（笛卡尔→球坐标）。
        if ((hasEndPose || action.rig) && (isMoveSubject || action.isMovement)) {
          const mgr = this.ctx?.characterMgr;
          const char = mgr && mgr.get ? mgr.get(action.subject) : null;
          if (char && char.group) {
            // 【F09d 同族残留 · 第275轮 L4fix】显式给出（含 0=瞬时）即尊重；缺省/非法才兜底 1.2。
            //   旧写法 `Number(action.duration) > 0 ? ... : 1.2` 把显式 0 吞成 1.2
            //   ⇒ UI 显示 0.0s、播放却拖 1.2s 过渡（L4 缺口①「画的≠播的」的消费侧根因）。
            //   口径与 rigDur（F09d A4，本文件 :1940/:2092）/ camDefaultDuration「显式含 0 即尊重」一致；
            //   orbitalFollow 内部 Math.max(duration, 0.001) 下限 ⇒ 0 稳定表达「瞬时落终点机位」。
            const moveDur = (action.duration !== undefined && action.duration !== null
              && Number.isFinite(Number(action.duration))) ? Number(action.duration) : 1.2;
            // 第100轮：把 rig 透传给 orbitalFollow，端点解析在 update() 每帧进行
            // （人物位置会变，函数镜头的相对球坐标也可能变，不能只在启动时算一次）。
            cameraCtrl.orbitalFollow(
              char,
              {
                shotType: action.shotType,
                azimuth: action.azimuth ?? null,
                distance: action.distance ?? null,
                elevation: action.elevation ?? null,
                azimuthEnd: action.azimuthEnd ?? null,
                distanceEnd: action.distanceEnd ?? null,
                elevationEnd: action.elevationEnd ?? null,
                // 第139轮：view 语义 → heightBias 走唯一事实源，与定点路径 resolveShotPose 同源。
                //   旧写法 `action.viewAngle != null ? (typeof action.viewAngle === 'number' ? action.viewAngle : 0) : 0`
                //   对字符串 'low'/'high'/'level' 恒取 0 ⇒ 移动动作上仰/俯视完全失效（Δ=-3/+4 格）。
                heightBias: resolveViewHeightBias(action.viewAngle, action.shotType),
                // ★ 第33轮·工单C：锚点透传 —— walk+anchor=head ⇒ 边走边拍头。
                //   语义：机位球坐标（az/dist/elev 插值）不变，看向点每帧锁锚点世界位
                //   （见 update() orbital 分支）。缺省 null ⇒ 原逻辑（lookAt=眼高+景别偏移）逐位不变。
                //   函数镜头文档块（CameraController.orbitalFollow camSpec）本来就声明了 anchor 键，
                //   此前调用方漏传 = 文档与实现脱节，本行补齐。
                anchor: action.anchor || null,
                // 第100轮：函数镜头 id（端点来源）。显式三值优先于 rig 采样（见 resolveOrbitalEndpoints）。
                rig: action.rig || null,
                // 【第113轮·修复】rigParams 透传——幅度覆盖参数进 spec，供 resolveOrbitalEndpoints
                //   喂给 rigTrajectoryV2。此前漏传 ⇒「移动+rig+幅度」时执行层读不到幅度，
                //   与右侧 sampleNodeCameraTrajectory / 小地图 computeTrajectoryPoints 不同源。
                rigParams: action.rigParams || null,
              },
              moveDur,
              action.easing || 'easeInOutCubic',
              { now: this.currentTime, startTime: action.time != null ? action.time : this.currentTime }
            );
          } else {
            // 人物还没 spawn / 已被清场 → 退回静态取景（与旧行为一致，不静默失败）
            cameraCtrl.moveTo(posed.pos, posed.lookAt, action.duration ?? 1.2, action.easing || 'easeInOutCubic');
          }
        } else if (action.relation === 'follows' || action.relation === 'leads') {
          const mgr = this.ctx?.characterMgr;
          const char = mgr && mgr.get ? mgr.get(action.subject) : null;
          if (char && char.group) {
            const offset = [
              posed.pos[0] - sp.x,
              posed.pos[1] - (sp.y != null ? sp.y : (char.group.position.y)),
              posed.pos[2] - sp.z,
            ];
            cameraCtrl.follow(char.group, offset, Math.max(0.5, action.duration ?? 1.2));
          } else {
            cameraCtrl.moveTo(posed.pos, posed.lookAt, action.duration ?? 1.2, action.easing || 'easeInOutCubic');
          }
        }
        /* 【第147轮·G6 修复】定点动作 + 函数镜头（rig）→ 走 rigPath 连续轨迹。
         * 【原缺陷·第146轮实测】camera_setup 有与 camera_cut:1608 同款门槛
         *   （action.isMovement 字段缺失 ⇒ 后半永不成立）⇒ 定点+rig 实测
         *   acts=null / pos去重=1 / **机位一位不动**。与 camera_cut G1 是孪生副本。
         * 【为什么走 rigPath】lerpOrbitalPose（cinematic-grammar.js:206-235）无
         *   fov/roll 通道 ⇒ pan/tilt/whip 与 zoom 放行仍静止。
         *   采样源 cut-player.html:4222-4224 原文即写「定点动作+rig 走 rigPath 同源」。
         * 【分支位置·硬约束】必须与 follows/leads 同级且在其后：那里已走
         *   cameraCtrl.follow（followTarget=true），而 rigPath 内显式置
         *   followTarget=null（:284）⇒ 无条件抢入会顶替 follow 通道。
         * 【负效应·第146轮实测】当前是「完全不动」而非「动了但动错」
         *   ⇒ 用户不可能已习惯错误运动形态 ⇒ 修好无观感倒退风险（低风险）。
         */
        else if (action.rig) {
          // 环绕中心：优先锚点世界位置（与 camera_rig :1856-1860 同源）。
          // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心），
          //   而非脚底 group.position.y=15 —— 与采样器 cut-player.html 共用同一语义源。
          const fullPos = this._subjectAnchor(action.subject, 'full');
          const centerForRig = anchorPos
            ? [anchorPos.x, anchorPos.y != null ? anchorPos.y : this._bodyY(null, 'mid'), anchorPos.z]
            : [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z];
          // 定点主体不动 ⇒ subjectProvider 返回静态中心（rigPath 每帧调用）
          const staticProvider = () => ({ x: centerForRig[0], y: centerForRig[1], z: centerForRig[2] });
          // 【F09d】时长：显式给出（含 0=瞬时）即尊重，口径同 cut-player.js:3092
          //   camDefaultDuration「显式给出含 0 即尊重；缺省才兜底」。旧写法
          //   `Number(action.duration) > 0 ? ... : 2` 把显式 0 映射成 2（吞零值）。
          //   兜底 2 而非 1.2 —— 那会让定点+rig 恒 1.2s，而 rigPath 默认 2s，错配 40%。
          const rigDur = (action.duration !== undefined && action.duration !== null
            && Number.isFinite(Number(action.duration))) ? Number(action.duration) : 2;
          // ★ 第88轮：lens/fov 预解析提前到 rigPath 固化 startFov 之前（与 camera_rig
          //   分支 :2935 同口径收口）。rigPath 帧循环逐帧覆写 camera.fov（fov 通道唯一
          //   起算来源 = startFovSafe），此前 lens/fov 在 rigPath 之后才写 camera.fov
          //   ⇒ 只活到第一帧 ⇒ lens 静默失效。预解析后帧循环从预解析值出发。
          //   无 fov/lens ⇒ rigStartFov 仍取继承值（camera.fov 或 DEFAULT_FOV），零回归。
          let rigStartFov = (camera && camera.fov != null) ? camera.fov : DEFAULT_FOV;
          if (action.fov != null && Number.isFinite(action.fov) && action.fov > 0) {
            rigStartFov = action.fov;
          } else if (action.lens) {
            rigStartFov = resolveLensFov(action.lens);
          }
          if (camera && camera.fov !== undefined) {
            camera.fov = rigStartFov;
            camera.updateProjectionMatrix();
          }
          cameraCtrl.rigPath(action.rig, centerForRig, posed.pos, posed.lookAt, rigDur,
            rigStartFov, staticProvider, null,
            // 【第149轮·G5 修复】幅度覆盖参数透传（第9 形参）——此前漏传 ⇒
            //   「定点动作 + 运镜 + 幅度滑杆」时执行层读不到幅度（实测比值精确 1.000）。
            //   null/缺省 ⇒ 与改前逐位相同（resolveRigParams 返原始 RIG_V2 定义）。
            action.rigParams || null);
          // 【T6】roll 通道已由 rigPath 帧循环 traj.atRoll(s) 驱动，此处不再 setRoll 硬编码。
        } else {
          cameraCtrl.moveTo(posed.pos, posed.lookAt, action.duration ?? 1.2, action.easing || 'easeInOutCubic');
        }
        // 焦段（lens）：落到 camera.fov（CameraController 真实支持 fov 通道）
        // ★ 第51轮：显式 fov 优先。fov 由配方按「画面高度 ÷ 取景距离」反算，是精确值；
        //   lens 是枚举档位，只在没有精确值时兜底。
        // ★ 第85轮：三级兜底补贴肩档——过肩缺省时 resolveShotPose 已按
        //   OTS_FRAME_HEIGHT 反推 fov 并随位姿返回；显式 fov/lens 优先级不变（零回归）。
        if (action.fov != null || action.lens) {
          const fov = (action.fov != null && Number.isFinite(action.fov) && action.fov > 0)
            ? action.fov : resolveLensFov(action.lens);
          if (camera && camera.fov !== undefined) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        } else if (posed.fov != null && Number.isFinite(posed.fov) && posed.fov > 0) {
          if (camera && camera.fov !== undefined) {
            camera.fov = posed.fov;
            camera.updateProjectionMatrix();
          }
        }
        // 器械承托（support=）：同上。第 7 参传本镜构图机位 —— moveTo 只写 activeAction，
        //   camera.position 要到帧循环才更新，不传就会以上一镜机位为基准做器械位移。
        this._applySupport(action.support, action.subject, posed.lookAt, cameraCtrl, camera, action.duration ?? 1.2, posed.pos);
        break;
      }

      case 'camera_cut': {
        // 1-3（第247轮 B7）：来源在本刀执行时已失效（播放中被删 / 移出汇流范围）⇒ 不抢画面。
        //   必须先校验、后写身份：反过来的话，界面会显示一个根本没有执行的层号。
        //   编译期过滤（_buildPlayMacro）只覆盖 load 之前的状态；播放中状态会变，故须二次校验。
        if (action.copyOf && this.ctx && typeof this.ctx.evaluateCopyValidity === 'function'
            && !this.ctx.evaluateCopyValidity(action).ok) break;
        // 1-1：把身份写进执行上下文（ctx 即 CutPlayer 实例，见 js/cut-player.js:379）。
        //   普通 cut 显式清 null —— 否则 seek 回放会残留上一刀的身份。
        if (this.ctx) {
          this.ctx.activeCamIdentity = action.copyOf
            ? { copyOf: action.copyOf, lane: action.lane ?? 0 } : null;
        }
        const sp = this._subjectPosition(action.subject);
        if (!sp) break;
        const over = action.over ? this._subjectPosition(action.over, sp) : null;
        const anchorPos = action.anchor ? this._subjectAnchor(action.subject, action.anchor) : null;
        const subject = { x: sp.x, y: sp.y, z: sp.z };   // ★第83轮：补 y——lookAt 高度按 SHOT_LOOK_HEIGHT（脚底基准）算，缺 y 会回退旧地面系 EYE_LEVEL=17
        if (anchorPos) subject._anchor = anchorPos;
        const pose = resolveShotPose(
          action.shotType,
          subject,
          over ? { x: over.x, z: over.z } : null,
          action.azimuth ?? null,
          action.viewAngle ?? null,
          action.anchor ?? null,
          action.distance ?? null,
          action.elevation ?? null,
          // ★ 第51轮：构图两量 + 成片纵横比（同 camera_setup 分支）
          {
            framex: action.framex ?? null,
            fov: action.fov ?? (action.lens ? resolveLensFov(action.lens) : null),
            aspect: camera && camera.aspect ? camera.aspect : null,
            halfNormal: (this.ctx && typeof this.ctx._groupHalfNormal === 'function')
              ? this.ctx._groupHalfNormal(action) : null,
          },
        );
        // 主体关系 → 距离/方位策略（同上）
        const posed = applyRelationToPose(pose, action.relation);
        // 焦段 → FOV：hardCut 第三个参数就是 fov，直接落（真实执行通道）
        // ★ 第51轮：显式 fov 优先于 lens 枚举（同 camera_setup 分支）。
        // ★ 第85轮：第三级兜底补贴肩档——过肩缺省时 posed.fov 携带
        //   resolveShotPose 按 OTS_FRAME_HEIGHT 反推的焦段（否则脚本路径过肩恒 55°，
        //   主体只有 29% 全身景）。
        // ★ 第85轮·补丁1（出图探针实锤）：末级兜底从「沿用 camera.fov」改为
        //   DEFAULT_FOV。病灶：切镜头不继承上一镜焦段——贴肩档把 OTS 镜的
        //   camera.fov 收窄到 18 后，后续无显式 fov 的镜头全部继承 18
        //   （探针实测 ctrl 镜 medium_close dist=3.5 渲成极端特写）。
        //   改前这是潜伏行为（脚本路径从不写 camera.fov）；贴肩档落地后成为
        //   每故事必踩的回归。切镜 = 新镜头，焦段显式（fov=/lens=）才换，缺省回默认。
        const fov = (action.fov != null && Number.isFinite(action.fov) && action.fov > 0)
          ? action.fov
          : (action.lens ? resolveLensFov(action.lens)
            : (posed.fov != null && Number.isFinite(posed.fov) && posed.fov > 0
              ? posed.fov
              : DEFAULT_FOV));
        cameraCtrl.hardCut(posed.pos, posed.lookAt, fov);
        // ★ 第88轮：执行层注视高度回喂（工单-第81轮 D3.1 预留通道，本轮接线）。
        //   生成期 records 的 lookHeight=null（那时没有注视高度）；此处每镜 hardCut
        //   落地后把实际 lookAt.y 记进 shot-critic 回喂数组，重算入口
        //   （translation-agent.refreshShotCritiqueFromExecution）消费后
        //   ALL_BODY_HEIGHT 规则才真正有输入。非有限值由 record 内部忽略。
        // ★ 第88轮真机补正：口径统一为「相对脚底」（SHOT_LOOK_HEIGHT 同基准）。
        //   此前直接记 posed.lookAt[1]（世界 Y，如 17.3）⇒ 与规则 BODY_MID_HEIGHT=0.97
        //   （脚底以上本地位）永不相等 ⇒ 即使回填也永不触发 ALL_BODY_HEIGHT。
        //   sp.y 即 resolveShotPose 构造 subject 时用的脚底基准（同式反减）。
        recordExecutedLookHeight(
          action.time != null ? action.time : this.currentTime,
          Array.isArray(posed.lookAt) && Number.isFinite(sp.y)
            ? posed.lookAt[1] - sp.y : null,
        );
        // 第97轮：移动动作的「首尾机位」——
        // 挂载镜头在 buildMacro 里 type 恒为 'cut'（第79轮架构），所以首尾机位插值必须
        // 也接在 cut 分支上，否则挂载镜头永远走不到插值逻辑。
        // 语义协调：cut = 瞬切到**起点机位**（尊重硬切语义，不破坏既有行为），
        //          随后由 orbital 执行器把机位从起点连续过渡到终点（每帧锁人物）。
        // 无终点机位 / 非移动动作 → 完全保持原 hardCut 行为（零回归）。
        const cutHasEndPose = action.azimuthEnd != null || action.distanceEnd != null || action.elevationEnd != null;
        // 第100轮（闸门3 闭环）：rig 与 End 三值同等触发 orbital。
        // 挂载镜头此前必须手摆终点机位才能进入插值通道；带函数镜头（rig）时
        // 端点由 resolveOrbitalEndpoints 从 rigTrajectory 的 s=0/s=1 采样点反解。
        // r253·项5：subjectType 为死读字段（详见 camera_setup 分支同处注释与
        // verify-cli-contract136.mjs R2），活通道为 action.isMovement；静态 + rig 由
        // 本分支下方 `else if (action.rig && action.isMovement !== true)` 的 rigPath 承接。
        if ((cutHasEndPose || action.rig) && (action.isMovement === true || isMovementActionType(action.subjectType))) {
          const mgr = this.ctx?.characterMgr;
          const char = mgr && mgr.get ? mgr.get(action.subject) : null;
          if (char && char.group) {
            // 【F09d 同族残留 · 第275轮 L4fix】显式给出（含 0=瞬时）即尊重；缺省/非法才兜底 1.2。
            //   旧写法 `Number(action.duration) > 0 ? ... : 1.2` 把显式 0 吞成 1.2
            //   ⇒ UI 显示 0.0s、播放却拖 1.2s 过渡（L4 缺口①「画的≠播的」的消费侧根因）。
            //   口径与 rigDur（F09d A4，本文件 :1940/:2092）/ camDefaultDuration「显式含 0 即尊重」一致；
            //   orbitalFollow 内部 Math.max(duration, 0.001) 下限 ⇒ 0 稳定表达「瞬时落终点机位」。
            const moveDur = (action.duration !== undefined && action.duration !== null
              && Number.isFinite(Number(action.duration))) ? Number(action.duration) : 1.2;
            cameraCtrl.orbitalFollow(
              char,
              {
                shotType: action.shotType,
                azimuth: action.azimuth ?? null,
                distance: action.distance ?? null,
                elevation: action.elevation ?? null,
                azimuthEnd: action.azimuthEnd ?? null,
                distanceEnd: action.distanceEnd ?? null,
                elevationEnd: action.elevationEnd ?? null,
                // ★ 第33轮·工单C：锚点透传（与 camera_setup 分支同口径，walk+anchor=head）
                anchor: action.anchor || null,
                // 第100轮：函数镜头 id（端点来源）
                rig: action.rig || null,
                // 【第113轮·修复】rigParams 透传——与 camera_setup 分支同理。
                rigParams: action.rigParams || null,
              },
              moveDur,
              action.easing || 'easeInOutCubic',
              { now: this.currentTime, startTime: action.time != null ? action.time : this.currentTime }
            );
          }
        }
        // 【第121轮·修复】挂载镜头 relation=follows/leads 的「持续跟随」通道补齐。
        //   此前 camera_cut 分支只有 hardCut 静态摆位 + orbitalFollow（End三值/rig），
        //   relation 只被 applyRelationToPose 用于一次性摆位偏置——挂载 follows 镜头
        //   「相机持续跟随移动主体」的第91轮设计意图从未在挂载路径生效（实测：
        //   walk 3s 人物走 3.3 格，相机纹丝不动，距离 8.15→10.46 持续拉大）。
        //   修复对齐 camera_setup 分支（1637行）的同源逻辑：hardCut 先瞬切到起点机位
        //   （保留 cut 语义），follow 接管后续每帧（update 里 followTarget 优先）。
        //   优先级：orbital（显式 End 三值/rig 声明）> follows/leads（关系声明）。
        else if (action.relation === 'follows' || action.relation === 'leads') {
          const mgr = this.ctx?.characterMgr;
          const char = mgr && mgr.get ? mgr.get(action.subject) : null;
          if (char && char.group) {
            const offset = [
              posed.pos[0] - sp.x,
              posed.pos[1] - (sp.y != null ? sp.y : (char.group.position.y)),
              posed.pos[2] - sp.z,
            ];
            cameraCtrl.follow(char.group, offset, Math.max(0.5, action.duration ?? 1.2));
          }
        }
        /* 【第144轮·G1 修复】定点动作 + 函数镜头（rig）→ 走 rigPath 连续轨迹。
         *
         * 【原缺陷】rig 此前只在 camera_rig 分支被处理（:1849），camera_cut 分支
         *   对「定点动作 + rig」完全无处理 ⇒ 实测 6/6 rig 主画面 pos 逐位不动
         *   （distinctPos=1/9），而采样源已产出 49 点 ⇒ 纯执行层断链。
         *
         * 【为什么不能简单放行到 orbitalFollow（第143轮研究结论）】
         *   lerpOrbitalPose（cinematic-grammar.js:206-235）返回值只有
         *   {pos, lookAt, _orbital}，**没有 fov / roll 通道**。
         *   ⇒ pan/tilt/whip（orient 通道）与 zoom（fov 通道）即使放行仍全程静止；
         *   实测放行后 20 个 rig 里 9 个仍不动。
         *
         * 【为什么走 rigPath 是"补齐既有契约"而非新发明】
         *   采样源 cut-player.html:4222-4224 原文即写明：
         *   「定点动作 + rig 走连续轨迹（与执行层 rigPath 同源）」。
         *   本分支让执行层与采样源对齐 —— 这正是"六方同源"的本意。
         *
         * 【分支位置】必须放在 relation=follows/leads 分支【之后】：
         *   follows/leads 时 followTarget=true，而 rigPath 内显式置
         *   followTarget=null（:284）⇒ 无条件抢入会顶替 follow 通道。
         */
        else if (action.rig && action.isMovement !== true) {
          // 环绕中心：优先锚点世界位置（与 camera_rig 分支 :1856-1860 同源），退到主体位置。
          // anchor 由 _subjectAnchor 现算，保证锚点语义在定点路径同样生效。
          // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心）。
          const fullPos = this._subjectAnchor(action.subject, 'full');
          const centerForRig = anchorPos
            ? [anchorPos.x, anchorPos.y != null ? anchorPos.y : this._bodyY(null, 'mid'), anchorPos.z]
            : [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z];
          // 定点动作主体不动 ⇒ subjectProvider 返回静态中心即可（rigPath 每帧调用）。
          const staticProvider = () => ({ x: centerForRig[0], y: centerForRig[1], z: centerForRig[2] });
          // 【F09d】时长：显式给出（含 0=瞬时）即尊重，口径同 cut-player.js:3092
          //   camDefaultDuration「显式给出含 0 即尊重；缺省才兜底」。旧写法
          //   `Number(action.duration) > 0 ? ... : 2` 把显式 0 映射成 2（吞零值）。
          //   兜底 2 而非 1.2 —— 那会让定点+rig 恒 1.2s，而 rigPath 默认 2s，错配 40%。
          //   （RIG_V2 内没有 duration 字段，"whip_pan 0.8s" 只是注释里的推导，不可引用。）
          const rigDur = (action.duration !== undefined && action.duration !== null
            && Number.isFinite(Number(action.duration))) ? Number(action.duration) : 2;
          // ★ 第88轮：lens/fov 预解析提前到 rigPath 之前（与上方定点分支、camera_rig
          //   分支三处同口径收口）。理由同上：帧循环逐帧覆写 camera.fov，
          //   后写的 lens 只活到第一帧。无 fov/lens ⇒ 继承值原样，零回归。
          let rigStartFov = (camera && camera.fov != null) ? camera.fov : DEFAULT_FOV;
          if (action.fov != null && Number.isFinite(action.fov) && action.fov > 0) {
            rigStartFov = action.fov;
          } else if (action.lens) {
            rigStartFov = resolveLensFov(action.lens);
          }
          if (camera && camera.fov !== undefined) {
            camera.fov = rigStartFov;
            camera.updateProjectionMatrix();
          }
          cameraCtrl.rigPath(
            action.rig,
            centerForRig,
            posed.pos,
            posed.lookAt,
            rigDur,
            rigStartFov,
            staticProvider,
            null,
            // 【第149轮·G5 修复】幅度覆盖参数透传（第9 形参）——与 camera_setup 同源同值。
            //   null/缺省 ⇒ 与改前逐位相同（零回归）。
            action.rigParams || null
          );
          // 【T6】斜角 roll 已由 rigPath 帧循环 traj.atRoll(s) 驱动，此处不再 setRoll 硬编码。
        }
        // 第104轮 W3：静态 cut 的同镜锚点 A→B 滑动（机位不动）。
        //   orbital/follows/rig 分支已设置 activeAction/followTarget，此处不叠加。
        if (action.anchorEnd && !cameraCtrl.activeAction && !cameraCtrl.followTarget) {
          this._startAnchorSlideForAction(action, cameraCtrl);
        }
        // 器械承托（support=）：固定/手持/第一视角/升降机/无人机 → 已有执行器
        this._applySupport(action.support, action.subject, posed.lookAt, cameraCtrl, camera, action.duration ?? 1.2);
        break;
      }

      /* 汇流镜头：多人物进入「汇流半径」内 → 区域全景特写（群体包围盒取景）
       * 对标 Unity Cinemachine TargetGroup / Group Composer。
       * 与单人锚点的区别：锚点拍「一个人物的部位」，汇流拍「多个人物的区域」。
       * 判定用角色实时位置（运行时），而非翻译层死坐标。
       */
      case 'camera_converge': {
        const groupIdsRaw = action.group || action.subjects || 'all';
        const pts = this._groupPositions(groupIdsRaw);
        // ★ 第88轮：汇流取景权重接线（第80轮 computeGroupBounds weights 通路 + 本轮调用方）。
        //   action.subject 是焦点人物（宏 `converge subject=A` 既有语法）⇒ 权重 2、其余 1
        //   ⇒ 注视点（weightedCenter → convergeShotPose 的 focus）偏向焦点。
        //   null（无焦点/center/焦点不在群内）⇒ 与改前逐字段相同（零回归）。
        const convWeights = this._convergeWeights(action, groupIdsRaw);
        if (pts.length < 2) {
          // 只有一个角色时退化为单人全景
          // ★ 第33轮·工单B：anchor 接线（仅此退化分支）——
          //   `converge subject=A anchor=head` ⇒ 单人全景对准 A 头部。
          //   群体包围盒分支不消费：多人没有"单一锚点"语义（锚谁的部位都会偏袒），
          //   如需对准某人部位请用 cut/shot 挂载镜头。
          const sp = this._subjectPosition(action.subject || 'center');
          if (sp) {
            const anchorPos = action.anchor ? this._subjectAnchor(action.subject || 'center', action.anchor) : null;
            const subj = { x: sp.x, z: sp.z };
            if (anchorPos) subj._anchor = anchorPos;
            const pose = resolveShotPose('WIDE', subj, null, null, null, action.anchor || null);
            cameraCtrl.moveTo(pose.pos, pose.lookAt, action.duration ?? 1.5);
          }
          break;
        }
        // 【FA-03】detectConvergence 用的半径走 convergeRadius 单源（原内联 `!== undefined ? : 8`，
        //   会把 null 透传成「永不汇流」；现 null/undefined 同归缺省 8，与判定/小地图/范围带同值）。
        //   注意 convergeShotPose 仍传 action.radius 原文（见下方 F11 注释：未设要走保持分支），
        //   两处取的都是「同一个字段」，只是缺省解析统一交给 resolveConvergeRadius。
        const radius = resolveConvergeRadius(action);
        const result = detectConvergence(pts, radius, convWeights);
        // 汇流判定：已汇流 → 用群体包围盒；未汇流 → 回退到双人中心全景（保持画面稳定）
        const bounds = result.converged ? result.bounds : computeGroupBounds(pts, convWeights);
        if (bounds) {
          // 【第F11轮·修复】补传第 3 实参 action.radius。
          //   缺陷：radius 原先只在 :2009-2010 被 detectConvergence 消费后即丢弃，
          //   从未进入取景 ⇒ 用户设的汇流半径对画面零影响（实测 pos 逐位不变）。
          //   注意传的是 action.radius 原文（可能 undefined），而不是上面兜底后的
          //   `radius`（默认 8）—— undefined 会让 convergeShotPose 走「保持变更前
          //   公式」的分支，从而对「没设过汇流半径」的旧镜头逐位不变。
          const pose = convergeShotPose(bounds, action.heightBias || 0, action.radius);
          cameraCtrl.moveTo(pose.pos, pose.lookAt, action.duration ?? 1.5, action.easing || 'easeInOutCubic');
        }
        // 增补维度（全类型通用）：焦段 → FOV；器械 → 运动质感（relation 同上，仅 shot/cut 生效）
        if (action.lens) {
          const fov = resolveLensFov(action.lens);
          if (camera && camera.fov !== undefined) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        }
        if (action.support) {
          this._applySupport(action.support, action.subject, null, cameraCtrl, camera, action.duration ?? 1.5);
        }
        break;
      }

      /* 运镜动作（独立拍摄手法线）：CAMERA_RIG_ACTIONS 的语义动作 → CameraController 已有执行器。
       * 零新执行器：pan/tilt/pedestal/truck/dolly/zoom/arc/spiral/dolly_zoom 全部落到
       * moveTo / orbit / spiral 三个方法上。rig id 见 cinematic-grammar.js CAMERA_RIG_ACTIONS。
       */
      case 'camera_rig': {
        const rigId = action.rig;
        const sp = this._subjectPosition(action.subject || 'center');
        // 第105轮：锚点接入（与 camera_setup/camera_cut 同源）。
        //   此前运镜线的环绕中心恒为「主体位置中心」，无法绕头部/手部等部位环绕 ——
        //   这是「框架混淆导致要素丢失」的具体实例：硬切线早有 anchor，运镜线缺失。
        //   锚点决定**环绕中心**（family=orbit/spiral 时是公转圆心）与**看向点**。
        const anchorPos = action.anchor ? this._subjectAnchor(action.subject || 'center', action.anchor) : null;
        // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心）。
        const fullPos = this._subjectAnchor(action.subject || 'center', 'full');
        let center = sp ? [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z] : [0, this._bodyY(null, 'mid'), 0];
        if (anchorPos) {
          center = [anchorPos.x, anchorPos.y != null ? anchorPos.y : this._bodyY(null, 'mid'), anchorPos.z];
        }
        const dur = action.duration ?? 2;
        const cur = camera ? [camera.position.x, camera.position.y, camera.position.z] : [0, 20, 0];

        // 【第109轮·whip_pan 阶段B】甩摇转场衔接：运行时解析「下一镜头主体」的实时位置，
        //   反解成甩动终点朝向 {lookAt}，喂给 rigTrajectoryV2 的 whipTo。
        //   编译期（macroToTimeline）只存了主体符号 whipToSubject（无法算世界坐标），
        //   此处是唯一能拿到角色实时位置的层级，故「符号 → 坐标」在此完成。
        //   null ⇒ whip_pan 无下一镜头（末尾）→ 退回固定 135°，与第103轮一致。
        let whipTo = null;
        if (rigId === 'whip_pan' && action.whipToSubject) {
          const nextSp = this._subjectPosition(action.whipToSubject);
          if (nextSp) {
            whipTo = { lookAt: [nextSp.x, nextSp.y != null ? nextSp.y : this._bodyY(null, 'mid'), nextSp.z] };
          }
        }

        // 第103轮：V2 单一数学路径（开关 window.__RIG_EXEC_MODEL='rigPath' 启用）。
        // 与下方 legacy 分支的**唯一区别**是数学来源，不是另一套逻辑：
        //   legacy  → 20 个 cameraCtrl 魔数（历史行为，默认）
        //   rigPath → rigTrajectoryV2(rig).at(s) 每帧现算（与小地图同源）
        if (RIG_EXEC_MODEL === 'rigPath') {
          const lookNow = cameraCtrl.currentLookAt
            ? [cameraCtrl.currentLookAt.x, cameraCtrl.currentLookAt.y, cameraCtrl.currentLookAt.z]
            : center;
          const subjectProvider = () => {
            // 第105轮：锚点随主体移动而更新（每帧重新解析），
            //   否则运镜过程中主体一动，环绕中心就退化成旧位置（锚点只生效一次）。
            if (action.anchor) {
              const ap = this._subjectAnchor(action.subject || 'center', action.anchor);
              if (ap) return { x: ap.x, y: ap.y != null ? ap.y : this._bodyY(null, 'mid'), z: ap.z };
            }
            // 【框架性修复】无显式 anchor 时，每帧主体取景中心同样取 full 部位（bodyPivot 躯干中心），
            //   与静态 center 同源 —— 否则 rigPath 的每帧 provider 会用脚底地表高覆盖已统一的 center。
            const q = this._subjectPosition(action.subject || 'center');
            const fullPos = this._subjectAnchor(action.subject || 'center', 'full');
            return q ? { x: q.x, y: fullPos ? fullPos.y : this._bodyY(q.y, 'mid'), z: q.z } : null;
          };
          // 焦段 FOV 必须在 rigPath 固化 startFov 之前解析，否则帧循环逐帧覆写导致 lens 失效
          // ★ 第88轮：兜底从裸字面量 55 收口为 DEFAULT_FOV（单源，值同为 55 但禁第二份魔数）。
          let startFov = (camera && camera.fov != null) ? camera.fov : DEFAULT_FOV;
          if (action.lens) {
            startFov = resolveLensFov(action.lens);
            if (camera) { camera.fov = startFov; camera.updateProjectionMatrix(); }
          }
          cameraCtrl.rigPath(rigId, center, cur, lookNow, dur,
            startFov, subjectProvider,
            whipTo,
            // 【第149轮·G5 修复】幅度覆盖参数透传（第9 形参）。
            //   ★ 风险已排查：camera_rig 事件的 rigParams 由 macro-system.js:1434 写入，
            //     缺省为 null；null ⇒ resolveRigParams 返原始 RIG_V2 定义 ⇒ 与改前逐位相同。
            //     只有用户真的拖过幅度滑杆（camDef.rigParams 存在，cut-player.js:1211）时才有值，
            //     那正是本修复的目标场景（此前是「假支持」：UI 有滑杆、主画面不变）。
            action.rigParams || null);
          // 【T6】斜角 roll 已由 rigPath 帧循环 traj.atRoll(s) 驱动，此处不再 setRoll 硬编码。
        } else {
        switch (rigId) {
          case 'pan_left':
            // 绕主体水平左摇：以当前机位为起点，绕 Y 转 +30°（左摇）
            cameraCtrl.orbit(center, Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2])), cur[1], dur, Math.atan2(cur[2] - center[2], cur[0] - center[0]));
            break;
          case 'pan_right':
            cameraCtrl.orbit(center, Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2])), cur[1], dur, Math.atan2(cur[2] - center[2], cur[0] - center[0]) + Math.PI);
            break;
          case 'arc':
            // 弧线环绕一整圈
            cameraCtrl.orbit(center, Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2])), Math.max(cur[1], 20), dur, 0);
            break;
          case 'spiral_up':
            cameraCtrl.spiral(center, Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2])), cur[1], cur[1] + 8, dur, 2);
            break;
          case 'dolly_in':
            cameraCtrl.moveTo([center[0], center[1] + 2, center[2] + Math.max(2, Math.hypot(cur[0] - center[0], cur[2] - center[2]) * 0.5)], center, dur);
            break;
          case 'dolly_out':
            cameraCtrl.moveTo([center[0], center[1] + 2, center[2] + Math.hypot(cur[0] - center[0], cur[2] - center[2]) * 1.6], center, dur);
            break;
          case 'zoom_in':
            // 光学变焦推近：机位基本不动，收窄 FOV（放大主体）。用 quickTransition 的 targetFov 通道。
            cameraCtrl.quickTransition(cur, center, Math.max(18, (camera ? camera.fov : 55) * 0.6), dur);
            break;
          case 'zoom_out':
            // 光学变焦拉远：机位基本不动，放宽 FOV（缩小主体）。
            cameraCtrl.quickTransition(cur, center, Math.min(80, (camera ? camera.fov : 55) * 1.6), dur);
            break;
          case 'tilt_up':
            cameraCtrl.moveTo([cur[0], cur[1] + 4, cur[2]], [center[0], center[1] + 4, center[2]], dur);
            break;
          case 'tilt_down':
            cameraCtrl.moveTo([cur[0], Math.max(12, cur[1] - 4), cur[2]], [center[0], center[1] - 1, center[2]], dur);
            break;
          case 'pedestal_up':
            cameraCtrl.moveTo([cur[0], cur[1] + 4, cur[2]], center, dur);
            break;
          case 'pedestal_down':
            cameraCtrl.moveTo([cur[0], Math.max(12, cur[1] - 4), cur[2]], center, dur);
            break;
          case 'truck_left':
            cameraCtrl.moveTo([cur[0] - 4, cur[1], cur[2]], [center[0] - 4, center[1], center[2]], dur);
            break;
          case 'truck_right':
            cameraCtrl.moveTo([cur[0] + 4, cur[1], cur[2]], [center[0] + 4, center[1], center[2]], dur);
            break;
          case 'dolly_zoom':
            // 希区柯克：推近 + 拉远视场的近似（用 quickTransition 的 FOV 收窄 + 前推）
            cameraCtrl.quickTransition([center[0], center[1] + 2, center[2] + 2], center, 35, dur);
            break;
          /* —— 增补特殊运镜（对标 Motion Prompt Library / Cinematography Shot Language）—— */
          case 'whip_pan':
            // 甩摇：极快绕主体转一个大角度（转场用）。用 orbit 的快速小 duration 近似运动模糊感
            cameraCtrl.orbit(center, Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2])),
              cur[1], Math.max(0.25, dur * 0.4), Math.atan2(cur[2] - center[2], cur[0] - center[0]) + Math.PI * 0.75);
            break;
          case 'rack_focus':
            // 移焦：焦点在两个主体间转移。引擎无景深通道，用 FOV 变化表达「注意力转移」
            cameraCtrl.quickTransition(cur, center,
              Math.max(20, Math.min(70, (camera ? camera.fov : 55) * 0.72)), dur);
            break;
          case 'crane_up':
            // 升降机上升：大幅垂直抬升并俯视主体（交代尺度/登场）
            cameraCtrl.moveTo([cur[0], cur[1] + 12, cur[2]], [center[0], center[1], center[2]], dur);
            break;
          case 'reveal':
            // 揭示：从贴近主体处拉远并升高，逐步揭示环境与主体关系
            cameraCtrl.moveTo([center[0] + (cur[0] - center[0]) * 2.2, Math.max(cur[1], center[1] + 8),
              center[2] + (cur[2] - center[2]) * 2.2], center, dur);
            break;
          case 'dutch_tilt':
            // 斜角构图：走真实 roll 通道（绕视线轴翻滚），是真正的荷兰角。
            // 保持当前机位/取景，仅给相机加翻滚角，机位略抬高以强调倾斜张力。
            cameraCtrl.moveTo([cur[0], Math.max(cur[1], center[1] + 4), cur[2]], center, dur);
            cameraCtrl.setRoll(0.35, dur);  // 约 20° 顺时针翻滚
            break;
          default:
            console.warn('[Timeline] 未知运镜动作:', rigId);
        }
        }  // ← 第103轮：闭合 legacy 分支（else 内的原 20 个魔数 case）
        // 增补维度（全类型通用）：焦段 → FOV（纯相机参数，无冲突）；器械 → 运动质感。
        // 主体关系（relation）不在此消费：relation 改变的是「取景距离/方位」，与运镜的
        // 明确机位指令语义冲突，故 relation 仅在 shot/cut（按主体取景）语义下生效。
        // 焦段 lens → FOV 已在上方 rigPath 分支前统一解析（startFov），此处不再重复消费，
        // 否则 rigPath 帧循环逐帧用 startFov 覆写 camera.fov，后改值无效。
        if (action.support) {
          this._applySupport(action.support, action.subject, center, cameraCtrl, camera, dur);
        }
        break;
      }

      /* 旧镜头系统（shot-system.js）兼容：camera_pan / camera_tilt / camera_zoom。
       * 这三个事件由 shot-system.js 的 generateCameraMoveCommand 生成，
       * 历史上一度落到 default 分支（执行器缺失）。此处把它们映射到
       * CameraController 已有执行器（orbit/moveTo/quickTransition），零新执行器。
       * 语义说明：
       *   pan   = 水平摇镜（绕主体转角度）
       *   tilt  = 垂直俯仰（机位上下 + lookAt 同步）
       *   zoom  = 变焦（收窄/放宽 FOV，用 quickTransition 的 targetFov 通道）
       */
      case 'camera_pan': {
        const sp = this._subjectPosition(action.subject || 'center');
        // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心）。
        const fullPos = this._subjectAnchor(action.subject || 'center', 'full');
        const center = sp ? [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z] : [0, this._bodyY(null, 'mid'), 0];
        const cur = camera ? [camera.position.x, camera.position.y, camera.position.z] : [0, 20, 0];
        const angle = action.angle !== undefined ? action.angle : -45;
        const radius = Math.max(5, Math.hypot(cur[0] - center[0], cur[2] - center[2]));
        const start = Math.atan2(cur[2] - center[2], cur[0] - center[0]);
        // 用 orbit 的 startAngle 实现"转到新角度后停下"的效果
        cameraCtrl.orbit(center, radius, cur[1], action.duration ?? 2, start + (angle * Math.PI / 180));
        break;
      }
      case 'camera_tilt': {
        const sp = this._subjectPosition(action.subject || 'center');
        // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心）。
        const fullPos = this._subjectAnchor(action.subject || 'center', 'full');
        const center = sp ? [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z] : [0, this._bodyY(null, 'mid'), 0];
        const cur = camera ? [camera.position.x, camera.position.y, camera.position.z] : [0, 20, 0];
        const angle = action.angle !== undefined ? action.angle : 30;
        const deltaY = Math.tan(angle * Math.PI / 180) * Math.max(4, Math.hypot(cur[0] - center[0], cur[2] - center[2]));
        cameraCtrl.moveTo([cur[0], cur[1] + deltaY, cur[2]], [center[0], center[1], center[2]], action.duration ?? 2);
        break;
      }
      case 'camera_zoom': {
        const factor = action.factor !== undefined ? action.factor : 0.5;
        const baseFov = camera ? (camera.fov || 60) : 60;
        // factor < 1 = 推近（收窄 FOV），factor > 1 = 拉远（放宽 FOV）
        const targetFov = Math.max(15, Math.min(110, baseFov * factor));
        const sp = this._subjectPosition(action.subject || 'center');
        // 【框架性修复】无显式 anchor 时，取景默认中心统一为 full 部位（bodyPivot 躯干中心）。
        const fullPos = this._subjectAnchor(action.subject || 'center', 'full');
        const lookAt = sp ? [sp.x, fullPos ? fullPos.y : this._bodyY(sp.y, 'mid'), sp.z] : [0, this._bodyY(null, 'mid'), 0];
        const cur = camera ? [camera.position.x, camera.position.y, camera.position.z] : [0, 20, 0];
        cameraCtrl.quickTransition(cur, lookAt, targetFov, action.duration ?? 1.5);
        break;
      }

      /* --- 效果 --- */
      case 'fade_in': {
        const p = fadeEffect.fadeIn(action.duration ?? 1);
        this._pendingPromises.push(p);
        p.then(() => {
          this._pendingPromises = this._pendingPromises.filter(x => x !== p);
        });
        break;
      }

      case 'fade_out': {
        const p = fadeEffect.fadeOut(action.duration ?? 1);
        this._pendingPromises.push(p);
        p.then(() => {
          this._pendingPromises = this._pendingPromises.filter(x => x !== p);
        });
        break;
      }

      case 'subtitle': {
        subtitleSystem.show(action.text, action.speaker || '', action.duration ?? 4);
        break;
      }

      case 'subtitle_hide': {
        subtitleSystem.hide();
        break;
      }

      case 'show_name': {
        characterMgr.showName(action.id, action.show !== false);
        break;
      }

      /* --- 控制 --- */
      case 'wait': {
        // 等待通过时间线自然处理
        break;
      }

      case 'end': {
        this.playing = false;
        if (this.onComplete) this.onComplete();
        break;
      }

      default:
        console.warn('Unknown timeline action:', action.type);
    }
    } catch (err) {
      console.error('[Timeline] Error executing action:', action.type, err);
      // Don't let errors freeze the timeline - continue to next event
    } finally {
      // 【第 13 轮 W-12】本事件收尾：blend 槽位是「一次性」的，本事件若没进任何动作入口
      //   （pose / face / remove 三个不进动作入口的分支）则无人消费，必须就地复位，
      //   否则会泄漏给下一个动作（症状：某个没写 blend 的动作忽然变慢，且无报错）。
      //   放在 finally 因为抛错路径同样要清；进过动作入口的情况此处是空操作。
      if (_blendChar) { _blendChar._blendOverride = null; _blendChar = null; }
    }
  }
}
