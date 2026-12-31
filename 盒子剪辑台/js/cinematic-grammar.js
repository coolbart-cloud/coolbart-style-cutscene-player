/**
 * cinematic-grammar.js — 影视镜头语言与动画编排「标准库」
 * ============================================================
 * 本模块是翻译环节（故事→分镜→宏）的领域知识底座，把「好莱坞/亚洲电影语言」
 * 与「动画十二原则」落成可直接被生成器引用的结构化规则，目标是消除
 * 「动作孤立、镜头单调、节奏均匀、内容无感知」导致的生硬感。
 *
 * 设计依据：
 *   - 《电影语言的语法》(Grammar of the Film Language) — Daniel Arijón（阿里洪）
 *     · 轴线原则（180° 规则）
 *     · 正反打（外反打/过肩、内反打/单人）
 *     · 视线顺接（eyeline match）
 *     · 运动顺接（match on action）
 *     · 定位镜头 → 覆盖镜头的分层拍摄法
 *   - 动画十二原则（Disney's 12 Principles）
 *     · 预备动作 anticipation → 动作 action → 反应 reaction → 收束 settle
 *     · 跟随与交叠动作（overlapping action）
 *     · 慢入慢出（slow in / slow out）
 *     · 二级动作（secondary action）
 *     · 节奏（timing）
 *
 * 坐标约定（与引擎一致）：
 *   - 地面层 Y=14，方块顶面 Y=15，角色脚部 Y=15，角色身体中心（眼高）Y≈17
 *   - 两个角色默认沿 X 轴面对面：A 在 -X 侧，B 在 +X 侧，轴线为 X 轴
 *   - 摄像机「前侧」= +Z，「后侧」= -Z；越轴 = 跨到轴线另一侧
 */

// ★ 第186轮·缺陷④：本模块的「情绪弧线阶段→景别」（EMOTION_SHOT_GRAMMAR）此前硬编码
//   shot key，与 shot-lexicon 的「情绪→景别」单一真值形成第三层对照。引入 matchShotByEmotion
//   让阶段景别统一经 emotionTag 派生（shot-lexicon 零依赖、纯数据，无循环 import）。
import { matchShotByEmotion, matchRigKey } from './shot-lexicon.js?v=202612292140';

// ============================================================================
// 1. 眼高与镜头高度偏移（修复「height * distance」这种错误数学）
// ============================================================================

/** 角色身体中心高度（眼高），镜头默认水平线 */
export const EYE_LEVEL = 17;

/**
 * v4 Q 版体素角色体量（世界格单位；脚底 = group.position.y）。
 * 旧骨架角色高约 5 格、眼高距脚底 2 格；v4 人偶高约 1.94 格，眼高距脚底约 1.68 格。
 * 景别距离表 SHOT_DISTANCE 是旧体量冻结口径（判据快照只读，不改表内数值）；
 * 这里在派生层按体量比缩放距离，眼高/注视点一律由「脚底高度 + 相对偏移」推导。
 */
export const V4_BODY = Object.freeze({
  HEIGHT: 1.94,          // 头顶距脚底（世界格）
  EYE_ABOVE_FEET: 1.68,  // 眼高距脚底
  MID_ABOVE_FEET: 0.97,  // 全身中心距脚底
  LEGACY_HEIGHT: 5.0,    // 旧骨架角色体量（距离表标定基准）
});
/** 旧体量 → v4 体量的距离缩放比（景别默认距离在派生层统一乘此系数）。 */
export const V4_DISTANCE_SCALE = V4_BODY.HEIGHT / V4_BODY.LEGACY_HEIGHT;

/** 由脚底高度推导 v4 眼高；subject.y 缺省/非有限时回退旧基准 EYE_LEVEL（兼容旧调用）。 */
export function v4EyeLevel(feetY) {
  return (typeof feetY === 'number' && Number.isFinite(feetY))
    ? feetY + V4_BODY.EYE_ABOVE_FEET
    : EYE_LEVEL;
}

/** 旧景别距离按 v4 体量缩放后的取值（下限防贴进人体）；显式传入的距离不缩放。 */
export function v4ShotDistance(legacyDist) {
  const d = typeof legacyDist === 'number' && Number.isFinite(legacyDist) ? legacyDist : 5;
  return Math.max(0.4, d * V4_DISTANCE_SCALE);
}

/**
 * 各景别对应的「摄像机相对眼高的偏移量」。
 * 正值 = 摄像机高于眼高（往下拍）；负值 = 低于眼高（仰拍）。
 * 单位：世界坐标单位（方块）。
 */
export const SHOT_HEIGHT_OFFSET = {
  EXTREME_WIDE: 2.0,   // 大远景：高位俯瞰，交代环境
  WIDE: 1.4,           // 远景：略高，交代空间关系
  MEDIUM_WIDE: 0.8,    // 中远景：接近平视但可俯视走位
  MEDIUM: 0.0,         // 中景：平视
  MEDIUM_CLOSE_UP: -0.1, // 中近景：略低于眼高，微仰增强情绪
  CLOSE_UP: -0.2,      // 特写：微仰贴近面孔
  CHEST_CLOSE: -0.1,   // 胸顶超近景：胸到头顶，情绪峰值/细节（眼神/嘴唇/汗珠）
  EXTREME_CLOSE_UP: -0.2, // 大特写：贴近
  OVER_SHOULDER: 0.2,  // 过肩：略高于/平于人物肩部
  OTS_CLOSE: 0.2,      // 过肩近景：同过肩（第86轮拆分）
  OTS_WIDE: 0.2,       // 过肩全景：同过肩（第86轮拆分）
  LOW_ANGLE: -1.2,     // 仰拍：强化力量/压迫（WP48 重标定：旧 -2.5 按 5m 骨架眼高设计，v4 眼高 1.68m 下 py=脚底-0.82m 钻地；现 py=脚底+0.48m 贴地仰拍）
  HIGH_ANGLE: 3.5,     // 俯拍：强化脆弱/渺小
  BIRD_EYE: 14.0,      // 鸟瞰：完全垂直
  POV: 0.0,            // 主观视点：严格眼高
  // —— 增补景别（对标 Cinematography Shot Language 的 shot size / angle）——
  MACRO: 0.0,          // 微距：贴平材质表面（材质/道具/手部细节）
  PROFILE: 0.0,        // 侧面：严格平视，拍轮廓（需配 az=±90° 侧方位）
  INSERT: 0.0,         // 插入：平视，插入细节（手部/道具/文字）
};

/**
 * FIX-P2-21: 各景别对应的「lookAt 目标点相对眼高的 Y 偏移量」。
 * 原来所有景别都 lookAt 眼高(17)，导致中景/全景画面中心偏高，角色脚部可能出画。
 * 角色身高：脚≈15，头≈20，眼高≈17，全身中心≈17.5。
 * 正值 = 目标点高于眼高；负值 = 低于眼高。
 * 风险：调整后特写/中景的构图可能与之前略有不同，需要视觉验证
 * 盲点：角色身高可能因皮肤/装备不同而有差异，目前用统一值
 * 缓解：偏移量较小（±0.5以内），构图变化渐进，不会出现跳变
 */
// ★ 第83轮：SHOT_LOOKAT_OFFSET 表已删除。它与新表 SHOT_LOOK_HEIGHT（:1948 附近）
//   是「同一概念两张表」（眼高±偏移 vs 脚底绝对高度），且执行层消费的是旧表——
//   第78轮建新表时只接了分析器与汇流链路，UI 播放纹丝不动（实测 CU lookAt=17
//   头顶出画）。统一后全部消费点走 SHOT_LOOK_HEIGHT；显式覆盖走 opts.lookAtYOff。

/**
 * ★ 第83轮：lookAt 高度的单一出口。脚底基准绝对高度 = subject.y + SHOT_LOOK_HEIGHT[st]。
 *   subject 无 y 时从 eye 反推脚底（eye − 眼高），保证机位与 lookAt 同基准——
 *   否则机位按旧系 EYE_LEVEL=17、lookAt 按脚底 0，两个世界混系，视线大角度畸变
 *   （实测 P-axis-closer C 组四镜投影全 NaN）。
 * @param {string} shotKey 大写景别键
 * @param {{x?:number,y?:number,z?:number}|null} subject 主体（y=脚底世界高）
 * @param {number} eye 机位基准眼高（v4EyeLevel(subject.y) 的返回值）
 * @returns {number} lookAt 的绝对 Y
 */
function _lookAtHeight(shotKey, subject, eye) {
  const h = SHOT_LOOK_HEIGHT[shotKey] ?? LOOK_MID;
  const footY = (subject && Number.isFinite(subject.y))
    ? subject.y
    : eye - (V4_BODY.EYE_ABOVE_FEET ?? 1.68);
  return footY + h;
}

/**
 * 各景别的镜头距离（河用），单位：世界坐标单位。
 */
export const SHOT_DISTANCE = {
  EXTREME_WIDE: 18,
  WIDE: 12,
  MEDIUM_WIDE: 8,
  MEDIUM: 5,
  MEDIUM_CLOSE_UP: 3.5,
  CLOSE_UP: 2.0,
  // Wave8·A：景别越近 FOV 应越窄（长焦压缩），不是相机越贴脸。ECU 原先 1.2 配
  // 框高 1.3 ⇒ FOV≈56.9°（广角贴脸，鼻畸变），比 CU(50.1°) 还宽，物理倒挂。
  // 同框高 1.3 不变（主体占屏比例不变），把相机退到 2.2 换长焦 ⇒ FOV≈32.9°，
  // 严格窄于 CHEST_CLOSE(39.3°) 与 CU(50.1°)。注意：此距离档不再要求随景别收近——
  // 长焦大特写本就站得比 CU 远，靠窄 FOV 压缩而非靠贴脸。CHEST_CLOSE=1.4 数值不动。
  CHEST_CLOSE: 1.4,       // 胸顶超近景（Wave2A 已验证，数值冻结）：框高1.0@d1.4 ⇒ FOV39.3°
  EXTREME_CLOSE_UP: 2.2,  // 大特写：退远换长焦，同框高1.3 ⇒ FOV≈32.9°（非贴脸广角）
  OVER_SHOULDER: 2.6,
  // —— 第86轮过肩拆分：近景档（胸上）与全景档（全身），距离档同过肩（2.6）——
  //   距离只在显式 dist= 时消费；缺省构图距离由求解器按间距+后退量算，不经本表。
  OTS_CLOSE: 2.6,
  OTS_WIDE: 2.6,
  LOW_ANGLE: 4.0,
  HIGH_ANGLE: 6.0,
  BIRD_EYE: 2.0,
  POV: 1.5,
  // —— 增补景别 ——
  MACRO: 0.6,          // 微距：极近距离（材质/道具表面）
  PROFILE: 5.0,        // 侧面：中景距离拍轮廓
  INSERT: 1.5,         // 插入：近距离拍细节
};

/**
 * D7 · 新增贴身紧景别的「默认取景高度 frameH」定义表（构图声明，非相机距离）。
 *
 * frameH = 画面竖直取景高度（格）：CHEST_CLOSE=1.0 即从胸部框到头顶，专供
 * 情绪峰值 / 细节（眼神、嘴唇、汗珠）。它【不是】相机距离——运行时距离仍走
 * SHOT_DISTANCE.CHEST_CLOSE(=1.4)，FOV 由 resolveFovFromFrameHeight(frameH, d)
 * 反算（见 §5.2）。这里只登记「该景别自带的默认取景框」，供 UI/配方作默认值；
 * 配方 lane 仍可覆盖自己的 frameH。
 *
 * ⚠️ 不把 frameH 硬编码进机位数学：距离/FOV 一律由本表 + SHOT_DISTANCE 派生。
 */
export const SHOT_DEFAULT_FRAME_H = Object.freeze({
  CHEST_CLOSE: 1.0,   // 胸顶超近景：胸到头顶（情绪峰值/细节）
});

// ============================================================================
// 2. 轴线规则（180° 规则）
// ============================================================================

/**
 * 对两个角色求「关系轴线」方向与法向。
 * charA / charB: { x, z }（忽略 y）。
 * 返回：
 *   axis:   {x,z} 从 A 指向 B 的单位向量（关系轴线）
 *   normal: {x,z} 轴线的右法向（= -left）
 *   left:   {x,z} 从 A 看向 B 时的左手侧单位法向
 *
 * ★ 第51轮修正：删掉「法向指向 -Z 侧就翻转」这条规则。
 *
 * 改前那段代码把半平面钉死在世界 +Z 一侧。后果：同一几何摆位只把 A/B 的角色
 * 标签互换，机位就从 A 的右手侧跳到左手侧 —— 半平面被世界坐标劫持，不是由关系
 * 决定。电影摄影的 180° 规则里，半平面是「相对关系轴」的组级选择，与世界朝向无关。
 *
 * 现在两个法向都由 axis 唯一确定，世界朝向不再参与。半平面由调用方按组级状态
 * （left / right）挑一个，见 `resolveHalfNormal`。
 */
export function computeAxis(charA, charB) {
  const dx = charB.x - charA.x;
  const dz = charB.z - charA.z;
  const len = Math.hypot(dx, dz) || 1;
  const axis = { x: dx / len, z: dz / len };
  // 左手侧 = axis 绕 +Y 逆时针转 90°。绕 +Y 旋转 θ 的映射是 (x,z)→(x·cosθ+z·sinθ, −x·sinθ+z·cosθ)，
  // 取 θ=90° 得 (z, −x)。
  const left = { x: axis.z, z: -axis.x };
  const normal = { x: -axis.z, z: axis.x };
  return { axis, normal, left };
}

/**
 * 取组级半平面的法向单位向量。
 *
 * @param {{x:number,z:number}} axis  computeAxis 的 axis（A→B）
 * @param {'left'|'right'} side      相对轴 A→B 的半平面；非法值按 'left'
 * @returns {{x:number,z:number,sign:1|-1}} 法向与符号（sign=+1 表示 left）
 *
 * 为什么是组级状态：一场正反打里所有机位必须落在同一半平面，否则越轴。
 * 单个镜头无法独立决定这件事，故它随 group 存（`side`），不随副本存。
 */
export function resolveHalfNormal(axis, side) {
  const sign = side === 'right' ? -1 : 1;
  // left = (axis.z, -axis.x)；right 取反。
  return { x: axis.z * sign, z: -axis.x * sign, sign };
}

/**
 * 计算给定主体的摄像机位姿（修复 monospace 摄像机数学）。
 * @param {string} shotType 景别键（SHOT_HEIGHT_OFFSET / SHOT_DISTANCE 的 key）
 * @param {{x:number,z:number}} subject 主体坐标（脚部平面）
 * @param {{x:number,z:number}|null} other 另一角色坐标（用于过肩/正反打朝向）
 * @param {number} angle 摄像机绕主体的方位角（弧度，0=前侧+Z，正=顺时针）
 * @param {number} heightBias 额外高度偏移（通常 0，除非过肩要贴主体肩高）
 * @returns {{pos:[number,number,number], lookAt:[number,number,number]}}
 */
/* ============================================
   镜头轨道插值（第97轮：移动动作首尾机位 + 中间函数）
   —— 语义：球坐标贴人插值（Orbital-Lerp）
   —— 动机：移动动作的镜头不能是「起点一次性静态机位」，
      必须是「从起点机位连续过渡到终点机位」，且人物同时在动。
      每帧用「人物实时位置 + 插值中的球坐标」重算机位 → lookAt 永远锁人。
   —— 坐标约定严格照抄 computeCameraPose：fx = -sin(az), fz = cos(az)
   ============================================ */

/** 角度插值：走最短弧，避免 350°→10° 绕远路。a/b 为弧度。 */
export function lerpAngle(a, b, s) {
  if (a == null || b == null) return a;          // 端点缺值 → 退化为保持起点（不猜）
  const TWO_PI = Math.PI * 2;
  let d = (b - a) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d <= -Math.PI) d += TWO_PI;
  return a + d * Math.max(0, Math.min(1, s));
}

/** 标量插值（零值合法，由调用方保证 s∈[0,1]）。 */
export function lerpScalar(a, b, s) {
  if (a == null || b == null) return a;
  return a + (b - a) * Math.max(0, Math.min(1, s));
}

/**
 * 移动动作的镜头插值进度。
 *
 * 进度来源优先级：
 *   1. 人物自身的弧长进度 walked/total（与第90轮人物朝向插值**同源**，
 *      两者用同一个进度 → 镜头与人物严格同步，不会各走各的）。
 *   2. 退化：人物未暴露弧长字段 → 用时间进度 (now-start)/duration。
 *
 * 为什么不强制「必须改人物侧」：当前人物移动是**严格匀速**
 * （characters.js `step = moveSpeed*dt`；oneShotMove 用 总长/时长 反推速度），
 * 匀速下弧长进度 ≡ 时间进度，两者数值等价。读人物已有字段的价值在于
 * **同源**（与朝向插值共用一个进度）与**未来-proof**（若人物加入加减速，
 * 两者自动仍同步，无需再改镜头层）。
 */
export function movementProgress(charRef, now, startTime, duration) {
  const walked = charRef && charRef._moveWalkedLen;
  const total = charRef && charRef._moveTotalLen;
  if (typeof walked === 'number' && typeof total === 'number' && total > 0) {
    return Math.max(0, Math.min(1, walked / total));
  }
  return Math.max(0, Math.min(1, (now - startTime) / Math.max(duration, 0.001)));
}

/**
 * 球坐标贴人插值 → 产出 {pos, lookAt}（可直接喂给相机）。
 *
 * 与 computeCameraPose 的区别：computeCameraPose 是「单点求值」（给定一组参数出一个机位），
 * 本函数是「两个机位之间连续过渡」，且主体位置取 t 时刻的**实时**坐标。
 *
 * @param {{x:number,z:number}} subjectT 人物 t 时刻实时位置（只有 x/z 参与机位计算）
 * @param {object} startCam { azimuth, distance, elevation } 起点机位（缺值=用景别默认）
 * @param {object} endCam   { azimuth, distance, elevation } 终点机位（缺值=回退起点，即退化为静态）
 * @param {number} s 进度 0~1
 * @param {string} shotKey 景别（决定默认距离/高度偏移/注视点偏移）
 * @param {object} [opts] { lookAtYOff, minDistance }
 * @returns {{pos:[number,number,number], lookAt:[number,number,number], _orbital:{az,dist,elev}}}
 */
export function lerpOrbitalPose(subjectT, startCam, endCam, s, shotKey, opts = {}) {
  const sa = startCam || {};
  const ea = endCam || {};
  // 终点三值缺任一 → 该维度不插值（保持起点），实现"部分维度过渡"。
  // 注意判空用 != null：azimuth=0 / elevation=0 / distance=0 都是合法值。
  const az = lerpAngle(sa.azimuth != null ? sa.azimuth : null, ea.azimuth != null ? ea.azimuth : null, s);
  const dist0 = sa.distance, dist1 = ea.distance;
  // 距离下限：防相机贴进人体（dist=0 时 pos 退化到 lookAt）
  const minD = opts.minDistance != null ? opts.minDistance : 0.5;
  let dist = lerpScalar(dist0, dist1, s);
  if (dist == null) dist = v4ShotDistance(SHOT_DISTANCE[shotKey] ?? 5);   // 端点都未指定距离 → 景别默认（v4 体量缩放）
  dist = Math.max(minD, dist);
  const elev = lerpScalar(sa.elevation, ea.elevation, s) || 0;

  const hOff = (SHOT_HEIGHT_OFFSET[shotKey] ?? 0) + (opts.heightBias || 0);
  const eye = v4EyeLevel(subjectT && subjectT.y);
  // ★ 第83轮：lookAt 高度统一走 _lookAtHeight 单一出口（脚底基准，无 y 时从 eye 反推）。
  //   opts.lookAtYOff 保留为显式覆盖通道（优先级最高）。
  const lookAtY = (opts.lookAtYOff != null) ? (eye + opts.lookAtYOff)
    : _lookAtHeight(shotKey, subjectT, eye);

  // 坐标约定照抄 computeCameraPose 154-155
  const cos = Math.cos(az || 0), sin = Math.sin(az || 0);
  const px = subjectT.x + (-sin) * dist;
  const pz = subjectT.z + cos * dist;
  const py = eye + hOff + Math.sin(elev || 0) * dist;

  return {
    pos: [px, py, pz],
    lookAt: [subjectT.x, lookAtY, subjectT.z],
    _orbital: { az: az || 0, dist, elev: elev || 0 },
  };
}

/**
 * 移动动作的实际时长（第97轮）——镜头首尾机位插值必须用它做 duration，
 * 否则镜头过渡与人物移动不同步（镜头走完了人还在走，或反之）。
 *
 * 规则（与人物侧实际推进方式严格一致，见 characters.js）：
 *   - 一次性移动（fly/leap_fwd/leap_back/slide）：用节点自带 duration。
 *     人物侧 oneShotMoveAlong 用 moveSpeed = 总长/时长 反推速度，位移在 duration 内恰好走完。
 *   - 循环移动（walk/run）：人物侧 step = moveSpeed*dt **匀速**，
 *     故时长 = 路径总长 / speed。
 *   - 缺路径或缺速度 → 退化 1.2（与既有 camera duration 缺省一致）。
 */
export function movementDuration(node, fallback = 1.2) {
  if (!node) return fallback;
  // 【第116轮·修复】walk/run 的 duration 是主字段（speed 是 buildMacro 阶段反推的派生物，
  //   从不写回 node），此前读 node.speed 恒 undefined ⇒ 返回 fallback，与挂载镜头反推逻辑
  //   字段来源不一致。改为「duration 优先，speed 兜底」，与 cut-player.js 挂载镜头反推同源。
  const durNum = Number(node.duration);
  if (durNum > 0) return durNum;
  const ONESHOT = new Set(['fly', 'leap_fwd', 'leap_back', 'slide']);
  if (ONESHOT.has(node.type)) return fallback;
  const path = node.path;
  const speed = Number(node.speed);
  if (Array.isArray(path) && path.length >= 2 && speed > 0) {
    let len = 0;
    for (let i = 1; i < path.length; i++) {
      len += Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
    }
    if (len > 0) return len / speed;
  }
  return fallback;
}

export function computeCameraPose(shotType, subject, other, angle = 0, heightBias = 0) {
  const dist = v4ShotDistance(SHOT_DISTANCE[shotType] ?? 5);
  const hOff = (SHOT_HEIGHT_OFFSET[shotType] ?? 0) + heightBias;
  const eye = v4EyeLevel(subject && subject.y);
  const cy = eye + hOff;

  // 主轴前侧方向（默认 +Z），绕 Y 旋转 angle
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const fx = -sin; // 前侧面 → 世界 X
  const fz = cos;  // 前侧面 → 世界 Z
  const px = subject.x + fx * dist;
  const pz = subject.z + fz * dist;

  // 视线目标：主体眼高，若有过肩则朝另一角色略偏移
  let lx = subject.x;
  let lz = subject.z;
  if (other) {
    // 过肩：看向主体与另一角色连线的 1/4 处（保证主体在画面内）
    lx = subject.x + (other.x - subject.x) * 0.25;
    lz = subject.z + (other.z - subject.z) * 0.25;
  }

  // FIX-P2-21: lookAt 的 Y 值按景别调整，不再固定眼高
  // ★ 第83轮：统一走 _lookAtHeight 单一出口（脚底基准绝对高度，无 y 时从 eye 反推脚底
  //   保持机位与 lookAt 同基准）。旧 SHOT_LOOKAT_OFFSET 是「眼高±偏移」的第二张表，
  //   与 SHOT_LOOK_HEIGHT 并存且值分歧（WIDE：旧=脚底+1.98，新=脚底+0.97），
  //   执行层消费旧表 ⇒ UI 与判据脱节。表已删。
  const lookAtY = _lookAtHeight(shotType, subject, eye);
  return { pos: [px, cy, pz], lookAt: [lx, lookAtY, lz] };
}

/* ============================================================
 * 第98轮：镜头轨迹采样器（rigTrajectory / sampleCameraTrajectory）
 * ------------------------------------------------------------
 * 解决什么问题：
 *   此前 20 个运镜动作（CAMERA_RIG_ACTIONS）在 cinematic.js 的
 *   `case 'camera_rig'` switch 里被展开成**硬编码魔数**（+4、*1.6、*0.75…），
 *   各自调 moveTo/orbit/spiral。于是：
 *     ① 无法回答「这个函数镜头在 t 时刻的机位是多少」——只能整段播放才知道；
 *     ② 无法把「函数镜头」当作插值的**端点**（闸门3：首帧是轨迹上的瞬时采样点）；
 *     ③ 无法在小地图上**画出镜头轨迹**（小地图是第二个播放器，播机位动态）。
 *
 * 核心思想：把 rig 从「一次性动作」升格为「**可采样的数学函数**」。
 *   rigTrajectory(rig, ctx) → { at(s) -> {pos, lookAt, fov}, duration }
 *   at(s) 纯函数：给定进度 s∈[0,1] 返回该时刻的机位，与播放解耦。
 * 于是同一个函数同时喂给三个消费者：
 *   - 执行层（每帧 at(s) 驱动相机）
 *   - 插值层（at(0)/at(1) 作为首尾端点 → 闸门3）
 *   - 小地图（at() 采样 N 点画轨迹 → 图形化演示）
 *
 * 坐标约定与 computeCameraPose / lerpOrbitalPose **完全一致**：
 *   fx = -sin(az), fz = cos(az)
 * 这是单一事实源 discipline 的关键——小地图若用自己的约定就会出现镜像错位。
 * ============================================================ */

/**
 * 工具：把「当前机位相对主体的偏移」转成绝对机位坐标（供 rig 相对运动用）。
 * @param {{x:number,y:number,z:number}} centerObj 环绕中心（主体），**必须是对象**含 x/y/z
 *        （camera_rig 的执行层用 center 数组 [x,y,z]，调用本函数前需转成对象，避免 undefined→NaN）
 */
function _orbitAround(centerObj, curPos, s, { angleDelta = 0, radiusScale = 1, heightDelta = 0, heightAbs = null }) {
  // 当前方位角（atan2 约定：fx=-sin, fz=cos）
  const dx = curPos[0] - centerObj.x;
  const dz = curPos[2] - centerObj.z;
  const curAz = Math.atan2(-dx, dz);
  const curR = Math.max(0.5, Math.hypot(dx, dz));
  const az = curAz + angleDelta * s;
  const r = Math.max(0.5, curR * (1 + (radiusScale - 1) * s));
  const fx = -Math.sin(az), fz = Math.cos(az);
  const y = heightAbs != null ? heightAbs : curPos[1] + heightDelta * s;
  return [centerObj.x + fx * r, y, centerObj.z + fz * r];
}

/**
 * 运镜轨迹函数工厂（第98轮）。
 *
 * @param {string} rig  CAMERA_RIG_ACTIONS 的 key（pan_left / arc / dolly_in / …）
 * @param {object} ctx  { subject:{x,y,z}, curPos:[x,y,z], curFov, center }
 * @returns {{ duration:number, at:(s:number)=>{pos:number[],lookAt:number[],fov:number|null}, rig:string }}
 *
 * 设计约束（防止再次出现"toy 自洽但引擎不用"）：
 *   - at(s) 必须是**纯函数**，不得读全局/时间；
 *   - 端点 s=1 必须落在 cinematic.js camera_rig 真实执行器会去的机位上
 *     （否则轨迹图与实际播放不一致 = 假支持）。
 */
export function rigTrajectory(rig, ctx) {
  const subject = ctx.subject || { x: 0, y: 17, z: 0 };
  const center = ctx.center || [subject.x, subject.y || 17, subject.z];
  const cur = ctx.curPos || [center[0] + 8, center[1] + 4, center[2] + 8];
  const curFov = ctx.curFov != null ? ctx.curFov : 55;
  const D = 2; // 默认时长（与 camera_rig 的 dur 默认一致）
  // 环绕中心的**对象形式**（_orbitAround 按 x/y/z 属性访问；center 可能是数组）
  const centerObj = { x: center[0], y: center[1], z: center[2] };

  // at(s) 的默认实现：lookAt 锁主体（与引擎所有 rig 分支一致）
  const lock = (pos, fov = null, lookOverride = null) => ({
    pos,
    lookAt: lookOverride || [center[0], center[1], center[2]],
    fov,
  });

  switch (rig) {
    // —— 水平摇（绕主体 Y 轴转，起止角由 camera_rig 的 +30°/+180° 语义给出）——
    case 'pan_left':
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { angleDelta: Math.PI / 6 })) };
    case 'pan_right':
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { angleDelta: Math.PI })) };
    case 'whip_pan':
      return { duration: Math.max(0.25, D * 0.4), rig, at: s => lock(_orbitAround(centerObj, cur, s, { angleDelta: Math.PI * 0.75 })) };

    // —— 环绕 / 弧线：一整圈（camera_rig arc 用 orbit 整圈）——
    case 'arc':
      // 第102轮修复：angleDelta 语义是「**总**转角」（_orbitAround 内部已乘进度 s）。
      // 此处原写作 `Math.PI * 2 * s`，与内部乘法叠加成 2π·s² —— 实际只转到
      // s=1/√2 就转满 2π 圈，之后随 s² 增大而**倒退**。表现为「arc 弧线看起来像直线」。
      // 与同组的 crane_up/arc_half 等（传常数总转角）风格对齐。
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { angleDelta: Math.PI * 2 })) };

    // —— 螺旋升：绕主体升高的同时环绕（camera_rig spiral_up：2 圈 + 抬 8）——
    case 'spiral_up':
      // 同上：2 圈 = 总转角 4π，不乘 s。
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { angleDelta: Math.PI * 2 * 2, heightDelta: 8 })) };

    // —— 推 / 拉：机位沿视线方向前后（camera_rig dolly_in *0.5 / dolly_out *1.6）——
    case 'dolly_in':
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { radiusScale: 1 - 0.5 * s })) };
    case 'dolly_out':
      return { duration: D, rig, at: s => lock(_orbitAround(centerObj, cur, s, { radiusScale: 1 + 0.6 * s })) };

    // —— 俯仰 / 升降 / 斜角：纯高度维——
    case 'tilt_up':
      return { duration: D, rig, at: s => lock([cur[0], cur[1] + 4 * s, cur[2]], null, [center[0], center[1] + 4 * s, center[2]]) };
    case 'tilt_down':
      return { duration: D, rig, at: s => lock([cur[0], Math.max(12, cur[1] - 4 * s), cur[2]], null, [center[0], center[1] - 1 * s, center[2]]) };
    case 'pedestal_up':
      return { duration: D, rig, at: s => lock([cur[0], cur[1] + 4 * s, cur[2]]) };
    case 'pedestal_down':
      return { duration: D, rig, at: s => lock([cur[0], Math.max(12, cur[1] - 4 * s), cur[2]]) };
    case 'crane_up':
      return { duration: D, rig, at: s => lock([cur[0], cur[1] + 12 * s, cur[2]]) };

    // —— 横移：整机平移（camera_rig truck ±4）——
    case 'truck_left':
      return { duration: D, rig, at: s => lock([cur[0] - 4 * s, cur[1], cur[2]], null, [center[0] - 4 * s, center[1], center[2]]) };
    case 'truck_right':
      return { duration: D, rig, at: s => lock([cur[0] + 4 * s, cur[1], cur[2]], null, [center[0] + 4 * s, center[1], center[2]]) };

    // —— 变焦推 / 拉 / 移焦 / 希区柯克：机位不动，FOV 通道（真光学变焦）——
    case 'zoom_in':
      return { duration: D, rig, at: s => lock(cur, Math.max(18, curFov * (1 - 0.4 * s))) };
    case 'zoom_out':
      return { duration: D, rig, at: s => lock(cur, Math.min(80, curFov * (1 + 0.6 * s))) };
    case 'rack_focus':
      return { duration: D, rig, at: s => lock(cur, Math.max(20, Math.min(70, curFov * (1 - 0.28 * s)))) };
    case 'dolly_zoom':
      // 希区柯克：机位推近 + FOV 收窄（背景剧变的近似）
      return {
        duration: D, rig,
        at: s => lock(_orbitAround(centerObj, cur, s, { radiusScale: 1 - 0.4 * s }), 35 * (1 - 0.3 * s) + curFov * 0),
      };

    // —— 揭示：由近拉远并升高（camera_rig reveal *2.2 距离 + 升高）——
    case 'reveal':
      return {
        duration: D, rig,
        at: s => lock(_orbitAround(centerObj, cur, s, { radiusScale: 1 + 1.2 * s, heightDelta: 8 }), null,
          [center[0], center[1], center[2]]),
      };

    // —— 斜角：机位微抬 + roll（roll 不影响 pos，由 fov=null 表达"位不变"）——
    case 'dutch_tilt':
      return { duration: D, rig, at: s => lock([cur[0], Math.max(cur[1], center[1] + 4 * s), cur[2]]) };

    default:
      // 未知 rig：退化为「原地不动」而非抛错（与 camera_rig default 的 warn 行为一致，不静默产生假轨迹）
      return { duration: D, rig, at: s => lock(cur) };
  }
}

/**
 * 采样一条镜头轨迹为离散点序列（供小地图绘制 / 端点插值 / 调试可视化）。
 *
 * @param {string} rig 运镜 id
 * @param {object} ctx { subject, curPos, curFov, center }
 * @param {number} steps 采样段数（默认 32；小地图 32 段足够平滑且开销极小）
 * @returns {{ rig, duration, samples: Array<{s, pos:[x,y,z], lookAt:[x,y,z], fov}> }}
 */
export function sampleCameraTrajectory(rig, ctx, steps = 32) {
  const traj = rigTrajectory(rig, ctx);
  const n = Math.max(2, steps | 0);
  const samples = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const r = traj.at(s);
    samples.push({ s, pos: r.pos.slice(), lookAt: (r.lookAt || r.pos).slice(), fov: r.fov });
  }
  return { rig, duration: traj.duration, samples };
}

/**
 * ============================================================
 * 闸门3 闭环：函数镜头 → 球坐标端点（第100轮）
 * ============================================================
 * 问题：lerpOrbitalPose 消费的是**球坐标** {azimuth, distance, elevation}，
 * 而 rigTrajectory 产出的是**笛卡尔机位** [x,y,z]。二者之间缺一座桥，
 * 导致「函数镜头无法充当首尾机位插值的端点」——即闸门3 原义未闭环。
 *
 * 本函数把任意 rig 在 s 时刻的机位，反解成「相对主体的球坐标」，
 * 于是函数镜头可以**作为插值端点**与固定机位同台插值：
 *   起点 = 显式 az/dist/elev（若给）否则 rig 在 s=0 的采样点
 *   终点 = 显式 azEnd/distEnd/elevEnd（若给）否则 rig 在 s=1 的采样点
 *
 * 反解必须与 lerpOrbitalPose 的正向公式严格互逆（同 fx=-sin(az), fz=cos(az)）：
 *   pos.x = subj.x + (-sin az) * dist   →   dx = pos.x - subj.x = -sin(az) * dist
 *   pos.z = subj.z +  cos(az)   * dist  →   dz = pos.z - subj.z =  cos(az) * dist
 *   ⇒ dist = hypot(dx, dz);  az = atan2(-dx, dz)   ← 正是 _orbitAround 用的同一约定
 *   elevation: lerpOrbitalPose 用 py = EYE_LEVEL + hOff + sin(elev)*dist
 *   ⇒ sin(elev) = (pos.y - EYE_LEVEL - hOff) / dist  →  elev = asin(clamp(...))
 *
 * 距离过小时（机位几乎贴主体）方位角不可靠 → 返回 null 让调用方回退。
 */
export function orbitalFromCartesian(pos, subjectT, hOff = 0) {
  if (!pos || !subjectT) return null;
  const dx = pos[0] - subjectT.x;
  const dz = pos[2] - subjectT.z;
  const dist = Math.hypot(dx, dz);
  // 距离过小：方位角在数值上不可靠（人物中心附近机位），交调用方回退到显式值
  if (!(dist > 1e-4)) return null;
  const azimuth = Math.atan2(-dx, dz);          // 与 fx=-sin(az),fz=cos(az) 严格互逆
  // 仰角：反解 sin(elev) = (y - EYE_LEVEL - hOff) / dist，clamp 防 asin 域外
  const sinElevRaw = (pos[1] - EYE_LEVEL - hOff) / dist;
  const sinElev = Math.max(-1, Math.min(1, sinElevRaw));
  const elevation = Math.asin(sinElev);
  return { azimuth, distance: dist, elevation };
}

/**
 * ============================================================
 * 发射角语义（第133轮建立，第134轮修正符号）：人物朝向 facing ↔ 相机方位角 azimuth 的联动
 * ============================================================
 * 背景：facing（人物朝向，rotation.y）与 azimuth（相机绝对方位角）历史上是两套
 * 独立手动量，零联动——导致「从人物左侧/右侧/前侧/后侧发射」这一颗粒度无法表达。
 *
 * ★ 第134轮修正：三角关系是 **azimuth = −launchAz − facing**（两个负号！）。
 *   错因：两套角度的极角参数化方向**都**与直觉相反，且相反方式不同，必须靠几何解不能靠试凑。
 *     - 人物正面单位向量 = ( sin f, cos f)  → 标准极角 θ_face = 90° − f
 *       （characters.js:573 眼睛 z=+0.65s > 0 ⇒ rotation.y=0 时脸朝 +Z）
 *     - 机位偏移单位向量 = (−sin a, cos a)  → 标准极角 θ_cam  = a + 90°
 *       （lerpOrbitalPose / computeCameraPose 多处一致）
 *     - rel ≡「机位相对人物正面的有符号夹角」= θ_cam − θ_face = (a + 90) − (90 − f) = a + f
 *   要 rel = L ⇒ a = L − f …但这只是**忽略 sAng 手性**的朴素推导。
 *   sAng 的 cross 约定为 x1·z2 − z1·x2，实测（黑盒自检，探针 已归档/_diag-final134.mjs）：
 *     人物朝 +Z 时，机位在 +X（人物**右手**侧）读数 +90°，在 −X（左手侧）读数 −90°
 *     ⇒ sAng 正方向 = 人物右手侧，与「正 = 左侧」的语义约定差一个负号。
 *   故最终 a = −(L + f) = −L − f。
 *
 *   证据（黑盒可证伪：用真实 lerpOrbitalPose 暴力求解 0.01° 步长，探针 已归档/_diag-final134.mjs）：
 *     候选 az = −L − f 在 36 组 (f, L) 上最大偏差 0.0003°（浮点级）；
 *     其余五个候选（L+f / L−f / f+L / f−L / −L+f）全部偏差 180°（即恰好落到对面）。
 *
 *   ⚠ 历史教训（务必记取）：第133轮全部验证用 startFacing=0，而 f=0 时
 *     「f+L」「L−f」「−L−f」在 L∈{0,180} 恰好同值 ⇒ 符号 bug 被完美掩盖，
 *     「验证全绿」不等于语义正确。**退化用例 = 假绿工厂**。
 *
 * 语义（launchAz = 相机相对人物朝向的发射相对角，正 = 人物左侧）：
 *   - launchAz = 0       → 相机在人物正前方（正面发射）
 *   - launchAz = +π/2    → 相机在人物左侧
 *   - launchAz = −π/2    → 相机在人物右侧
 *   - launchAz = π       → 相机在人物正后方（背后发射）
 *
 * @param {number|null} facing 人物朝向（绝对世界角，弧度）；null/undefined 时退化为 0（朝 +Z）
 * @param {number|null} launchAz 发射相对角（相对 facing，弧度）；null/undefined 时返回 null（未联动，走显式 azimuth）
 * @returns {number|null} 联动后的绝对方位角；launchAz 未给时返回 null，表示不覆盖既有 azimuth
 */
export function resolveLaunchAzimuth(facing, launchAz) {
  if (launchAz == null) return null;             // 未设发射角 → 不联动，保持既有绝对 azimuth
  const f = (facing != null) ? facing : 0;       // facing 缺省朝 +Z（与人物默认朝向一致）
  let az = -launchAz - f;                        // 三角关系核心（第134轮修正）：绝对方位角 = −发射相对角 − 人物朝向
  // 归一化到 (-π, π]，保证传给 lerpAngle / atan2 下游时角度连续、无跳变
  while (az > Math.PI) az -= Math.PI * 2;
  while (az <= -Math.PI) az += Math.PI * 2;
  return az;
}

/**
 * 【第134轮】resolveLaunchAzimuth 的严格反函数：绝对方位角 + 人物朝向 ⇒ 发射相对角。
 * 存在的理由：建模卡落盘（commitPreviewPoseToCamera）与 UI 模式切换都需要「把用户
 * 转到的绝对方位角反解回相对角」。若这两处各自手写求差，必然与正函数漂移
 * （第134轮正是这样错的：正函数 f+L、反解 az−f，符号相反）。
 * **任何反解都必须走这里**，与正函数同源、严格互逆。
 * @param {number|null} facing 人物朝向（弧度）
 * @param {number} azimuth 绝对方位角（弧度）
 * @returns {number} 发射相对角，归一化到 (-π, π]
 */
export function invertLaunchAzimuth(facing, azimuth) {
  const f = (facing != null) ? facing : 0;
  const a = (azimuth != null) ? azimuth : 0;
  let rel = -a - f;                              // 与 az = −rel − f 严格互逆
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel <= -Math.PI) rel += Math.PI * 2;
  return rel;
}

/**
 * 闸门3 闭环入口：解析「移动动作首尾机位插值」的端点来源。
 *
 * 优先级（显式覆盖 > 函数镜头采样），这与 resolveShotPose 的
 * 「第7/8参数显式覆盖景别默认」是同一套纪律——用户手摆的永远优先于推导值。
 *
 * @param {object} spec 镜头 spec { azimuth, distance, elevation, azimuthEnd, distanceEnd, elevationEnd, rig }
 * @param {object} subjectT 主体实时位置 { x, z }
 * @param {object} [ctx] rigTrajectory 的上下文 { curPos, curFov, center }（缺省用主体自身当圆心）
 * @param {string} [shotKey] 景别（决定 hOff，从而影响 elevation 反解）
 * @returns {{ start:{azimuth,distance,elevation}|null, end:{...}|null, fromRig:boolean, rig:boolean }}
 *          start/end 任一为 null 表示该端点无任何可用来源，调用方应回退到既有行为。
 */
export function resolveOrbitalEndpoints(spec, subjectT, ctx = {}, shotKey = 'MEDIUM') {
  const s = spec || {};
  const hOff = SHOT_HEIGHT_OFFSET[shotKey] ?? 0;
  // 显式三值各自独立判定：允许只给 azimuth 而不给 distance（部分维度过渡）
  const startExplicit = (s.azimuth != null || s.distance != null || s.elevation != null)
    ? { azimuth: s.azimuth, distance: s.distance, elevation: s.elevation } : null;
  const endExplicit = (s.azimuthEnd != null || s.distanceEnd != null || s.elevationEnd != null)
    ? { azimuth: s.azimuthEnd, distance: s.distanceEnd, elevation: s.elevationEnd } : null;

  // 无 rig → 纯显式（既有行为，闸门1/2 的路径完全不变，零回归保证）
  if (!s.rig) {
    return { start: startExplicit, end: endExplicit, fromRig: false, rig: false };
  }

  // 有 rig：函数镜头在 s=0 / s=1 的瞬时采样点作为端点。
  // 【第108轮·复盘修复】V1 rigTrajectory → V2 rigTrajectoryV2（第103/104轮漏迁移的路径）。
  //   此前移动+rig 的端点用 V1（truck 是「世界 X 平移」的错误语义），
  //   定点+rig 用 V2（truck 是「视线切向平移」的正确语义）⇒ 同一 rig 移动/定点播的不一致。
  //   迁移后两端点统一到 V2，并透传 rigParams（第107轮全链路透传铁律，此处原漏）。
  const traj = rigTrajectoryV2(s.rig, {
    subject: subjectT,
    center: ctx.center || [subjectT.x, v4EyeLevel(subjectT.y), subjectT.z],
    curPos: ctx.curPos || [subjectT.x, v4EyeLevel(subjectT.y) + 3, subjectT.z + 8],
    curFov: ctx.curFov,
    curLookAt: ctx.curLookAt || [subjectT.x, v4EyeLevel(subjectT.y), subjectT.z],
  }, { rigParams: s.rigParams });
  const head = orbitalFromCartesian(traj.at(0).pos, subjectT, hOff);
  const tail = orbitalFromCartesian(traj.at(1).pos, subjectT, hOff);
  return {
    // 显式值优先（缺字段则 undefined，lerpOrbitalPose 内部按 != null 逐维判空）
    start: { azimuth: head?.azimuth, distance: head?.distance, elevation: head?.elevation },
    end: { azimuth: tail?.azimuth, distance: tail?.distance, elevation: tail?.elevation },
    // 第152轮·修正②：fov 通道补齐。函数镜头在 s=0/s=1 的瞬时 fov 作为端点，
    //   供执行层 orbital 分支逐帧插值（此前只反解 pos → 球坐标，fov 被丢弃
    //   ⇒ 移动+zoom_in/out/rack_focus 的 fov 变化完全丢失，与定点路径 rigPath 不一致）。
    startFov: traj.at(0).fov != null ? traj.at(0).fov : null,
    endFov: traj.at(1).fov != null ? traj.at(1).fov : null,
    fromRig: true, rig: true,
    startExplicit, endExplicit,
    duration: traj.duration,
  };
}

/**
 * 宏语言 / 分镜脚本使用的「小写电影景别名」→ 标准库大写 key。
 * 让导演可直接写 `shot=medium` / `shot=over_shoulder`，无需记忆物理坐标或大写枚举。
 */
export const SHOT_ALIAS = {
  ew: 'EXTREME_WIDE', extreme_wide: 'EXTREME_WIDE',
  ws: 'WIDE', wide: 'WIDE',
  mw: 'MEDIUM_WIDE', medium_wide: 'MEDIUM_WIDE',
  ms: 'MEDIUM', medium: 'MEDIUM',
  mcu: 'MEDIUM_CLOSE_UP', medium_close: 'MEDIUM_CLOSE_UP', medium_close_up: 'MEDIUM_CLOSE_UP',
  cu: 'CLOSE_UP', close: 'CLOSE_UP', close_up: 'CLOSE_UP', closeup: 'CLOSE_UP',
  cc: 'CHEST_CLOSE', chest_close: 'CHEST_CLOSE', chest: 'CHEST_CLOSE',
  ecu: 'EXTREME_CLOSE_UP', extreme_close: 'EXTREME_CLOSE_UP', extreme_close_up: 'EXTREME_CLOSE_UP',
  ots: 'OVER_SHOULDER', over_shoulder: 'OVER_SHOULDER',
  // —— 第86轮过肩拆分：近景档（胸上，真正反打）与全景档（全身+环境）——
  ots_close: 'OTS_CLOSE', ots_tight: 'OTS_CLOSE', otc: 'OTS_CLOSE',
  过肩近景: 'OTS_CLOSE', 过肩特写: 'OTS_CLOSE', 正反打: 'OTS_CLOSE', 过肩近景镜头: 'OTS_CLOSE',
  ots_wide: 'OTS_WIDE', ots_full: 'OTS_WIDE', osw: 'OTS_WIDE',
  过肩全景: 'OTS_WIDE', 过肩全身: 'OTS_WIDE', 过肩远景: 'OTS_WIDE', 过肩全景镜头: 'OTS_WIDE',
  la: 'LOW_ANGLE', low_angle: 'LOW_ANGLE', low: 'LOW_ANGLE',
  ha: 'HIGH_ANGLE', high_angle: 'HIGH_ANGLE', high: 'HIGH_ANGLE',
  bird: 'BIRD_EYE', bird_eye: 'BIRD_EYE',
  pov: 'POV',
  // —— 增补景别别名 ——
  macro: 'MACRO', 微距: 'MACRO',
  profile: 'PROFILE', 侧面: 'PROFILE', 侧脸: 'PROFILE',
  insert: 'INSERT', 插入: 'INSERT', 插入镜头: 'INSERT',

  // —— 第149轮 N8：中文景别词表扩充（本表=执行层唯一事实源）——
  // 归属依据（不凭摄影常识猜，逐档查 SHOT_DISTANCE/SHOT_HEIGHT_OFFSET/SHOT_LOOKAT_OFFSET
  // 三表 + 本文件上方各表内的中文注释，并与 shot-tag-system.js / translation-agent.js
  // 的在产 label 交叉对齐）：
  //   ⚠️ 按名字猜距离必错 —— BIRD_EYE 的 DISTANCE=2.0，比 MEDIUM 的 5 还近；
  //      它的"远"来自 HEIGHT_OFFSET=+14（完全垂直俯视）。LOW_ANGLE 4.0 / HIGH_ANGLE 6.0
  //      同理是机位语义档，不是距离档。
  //   ⚠️ 「近景」归 MEDIUM_CLOSE_UP(3.5)：另两张在产表均如此，且符合汉语摄影惯例
  //      （近景比特写更远一档）。注意「近景特写」是另一个词，归 CLOSE_UP。
  大远景: 'EXTREME_WIDE', 极远景: 'EXTREME_WIDE', 大远景镜头: 'EXTREME_WIDE',
  远景: 'WIDE', 全景: 'WIDE', 广景: 'WIDE', 远景镜头: 'WIDE', 全景镜头: 'WIDE',
  中远景: 'MEDIUM_WIDE', 中全景: 'MEDIUM_WIDE',
  // 第101轮 W1：双人镜头 → 中远景（与 shotReverseShot() 的 id:'two_shot', shotType:'MEDIUM_WIDE' 同口径）。
  //   此前 two_shot 不在表内 ⇒ normalizeShotKeyStrict 返回 null、resolveShotKey 兜底 MEDIUM(5 格)
  //   ⇒ 双人按 5 格中景摆位拍空（town 宏 8s 空镜根因）。补别名后合法归一，旧文本仍兼容。
  two_shot: 'MEDIUM_WIDE',
  中景: 'MEDIUM',
  中近景: 'MEDIUM_CLOSE_UP', 近景: 'MEDIUM_CLOSE_UP',
  特写: 'CLOSE_UP', 面部特写: 'CLOSE_UP', 近景特写: 'CLOSE_UP',
  胸顶超近景: 'CHEST_CLOSE', 胸顶: 'CHEST_CLOSE', 胸部特写: 'CHEST_CLOSE', 胸顶特写: 'CHEST_CLOSE',
  大特写: 'EXTREME_CLOSE_UP', 极特写: 'EXTREME_CLOSE_UP',
  过肩: 'OVER_SHOULDER', 过肩镜头: 'OVER_SHOULDER',
  仰拍: 'LOW_ANGLE', 仰角: 'LOW_ANGLE',
  俯拍: 'HIGH_ANGLE', 俯角: 'HIGH_ANGLE',
  鸟瞰: 'BIRD_EYE', 鸟瞰视角: 'BIRD_EYE',
  主观视角: 'POV', 主观视点: 'POV', 主观镜头: 'POV', 第一人称: 'POV', 主观: 'POV',
  微距景别: 'MACRO', 微距镜头: 'MACRO', 特写微距: 'MACRO',
};

/**
 * 归一化景别键：支持大写枚举 key 或小写别名，都映射到可靠的标准 key。
 */
export function resolveShotKey(key) {
  if (!key) return 'MEDIUM';
  if (SHOT_DISTANCE[key]) return key;
  return SHOT_ALIAS[key] || 'MEDIUM';
}

/**
 * 第101轮 W1：纯表归一（仅依赖 SHOT_DISTANCE + SHOT_ALIAS，零其它导入）——
 *   供 macro-system 解析告警 / shot-key 严格归一 / lint 共用同一实现，避免第二份逻辑漂移。
 *   与 consumer 的 resolveShotKey 的区别：失败返回 **null**（不兜底 MEDIUM）。
 *   覆盖：18 个大写键 / SHOT_ALIAS 精确别名（含 15 个官方小写宏值：wide/medium/close/ots/…）/
 *   最后一层小写别名 / 大小写+连字符宽松 + 去下划线紧凑匹配。
 * @param {*} v
 * @returns {string|null} 大写规范 key
 */
export function normalizeShotKeyByTables(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  if (SHOT_DISTANCE[s]) return s;
  if (SHOT_ALIAS[s]) return SHOT_ALIAS[s];
  const lowerAlias = s.toLowerCase();
  if (SHOT_ALIAS[lowerAlias]) return SHOT_ALIAS[lowerAlias];
  const upper = s.toUpperCase().replace(/[\s-]+/g, '_');
  if (SHOT_DISTANCE[upper]) return upper;
  const compact = upper.replace(/_/g, '');
  const hit = Object.keys(SHOT_DISTANCE).find(k => k.replace(/_/g, '') === compact);
  if (hit) return hit;
  return null;
}

// ═══ 第104轮 W3：同镜锚点滑动（anchor → anchorEnd）纯数学 ═══
// 进度只由时间差决定（播放逐帧累加与 seek 定点共用同一函数），不依赖帧历史，
// 因此 seek 到同一时刻结果唯一、可复现。时长非法时用 0.001s 下限避免除零。
export function anchorSlideProgress(startTime, duration, now) {
  const d = Number(duration);
  const denom = Number.isFinite(d) && d > 0 ? d : 0.001;
  const s = (Number(now) - Number(startTime)) / denom;
  if (!Number.isFinite(s)) return 0;
  return Math.max(0, Math.min(1, s));
}

const ANCHOR_SLIDE_EASING = {
  linear: t => t,
  easeInOutCubic: t => (t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1),
};

/** 归一滑动缓动：接受函数或具名键（复用宏 easing= 同名），未知值回落线性。 */
export function anchorSlideEase(s, easing) {
  const k = Math.max(0, Math.min(1, Number.isFinite(s) ? s : 0));
  const fn = typeof easing === 'function' ? easing : ANCHOR_SLIDE_EASING[easing] || ANCHOR_SLIDE_EASING.linear;
  return fn(k);
}

/** 两锚点世界坐标按已缓动进度插值；任一端缺失返回 null（调用方回落单锚点 pose）。 */
export function lerpAnchorWorldPoint(p0, p1, k) {
  if (!p0 || !p1) return null;
  return [
    p0.x + (p1.x - p0.x) * k,
    p0.y + (p1.y - p0.y) * k,
    p0.z + (p1.z - p0.z) * k,
  ];
}

/**
 * 给定角色与起/止锚点 id，求进度 s（0~1）处的注视世界点。
 * 两端每帧经 resolveAnchorWorldPosition 实时解析（人物动作/位移中成立）；
 * 任一锚点解析失败返回 null，由调用方回落既有单锚点/默认取景。
 */
export function resolveAnchorSlideLookAt(char, startKey, endKey, s, easing) {
  if (!char || !startKey || !endKey) return null;
  const p0 = resolveAnchorWorldPosition(char, startKey);
  const p1 = resolveAnchorWorldPosition(char, endKey);
  if (!p0 || !p1) return null;
  return lerpAnchorWorldPoint(p0, p1, anchorSlideEase(s, easing));
}

/**
 * 电影取景语义的「语义封装」：给定景别 + 主体 + 过肩对象 + 方位角，
 * 返回可直接交给 CameraController 的位姿。供宏语言 `[镜头]` 与 Timeline 直接消费。
 * 这是电影镜头语言真正落入引擎执行的入口（不再只存在于翻译层的死代码）。
 *
/**
 * 第139轮新增 · view（视角语义）→ heightBias 的**唯一换算事实源**。
 *
 * 【为什么必须抽成独立函数 —— 第139轮血泪】
 * `view` 是三值语义枚举（low 仰视 / high 俯视 / level 平视），表示机位相对主体的垂直关系。
 * 它此前有两套互不一致的消费方式：
 *   ① 定点路径 resolveShotPose：内部写死 `heightBias = ±常数 - SHOT_HEIGHT_OFFSET[st]`
 *      由于 computeCameraPose 的 hOff = SHOT_HEIGHT_OFFSET + heightBias，
 *      净效果 = **绝对偏移**（-3 / +4 / 0），即"抵消景别默认，改成绝对机位高度"。
 *   ② 移动路径 lerpOrbitalPose：hOff = SHOT_HEIGHT_OFFSET[shotKey] + (opts.heightBias || 0)
 *      执行层曾传 `typeof viewAngle === 'number' ? viewAngle : 0`，
 *      而 viewAngle 是**字符串** ⇒ typeof 恒 'string' ⇒ **heightBias 恒 0**
 *      ⇒ view 语义在移动路径**静默完全失效**（实测 MEDIUM：view=low 定点 py=14 / 移动 py=17）。
 *
 * 两条路径要同源，heightBias 必须取同一值。推导：
 *   目标净偏移 = ABS(view) = { low:-3, high:+4, level:0 }
 *   而两者都做 `hOff = SHOT_HEIGHT_OFFSET + heightBias`
 *   ⇒ heightBias = ABS(view) - SHOT_HEIGHT_OFFSET[st]
 * 这个式子同时喂给定点与移动两条路径 ⇒ 数值必然一致（同源铁律）。
 *
 * @param {string|null} view 视角语义 'low'|'high'|'level'；null/undefined/非法值 → 0
 * @param {string} shotType 景别键（大写 key 或小写别名皆可，内部 resolveShotKey 归一）
 * @returns {number} heightBias（叠加到 SHOT_HEIGHT_OFFSET 之上）
 */
export function resolveViewHeightBias(view, shotType) {
  const st = resolveShotKey(shotType);
  const base = SHOT_HEIGHT_OFFSET[st] ?? 0;
  // 三值语义 → 绝对净偏移。level 净偏移 0 ⇒ heightBias = -base ⇒ 抵消景别默认（平视）。
  let abs = 0;
  if (view === 'low') abs = -1.2;   // WP48：旧 -3.0 在 v4 眼高 1.68m 下 cy=脚底-1.32m 钻地，改为与 LOW_ANGLE 一致的贴地净偏移 -1.2（cy=脚底+0.48m）
  else if (view === 'high') abs = 4.0;
  else if (view === 'level') abs = 0.0;
  else return 0;   // null / undefined / 非法值：不改变既有行为（零回归）
  return abs - base;
}

// ============================================================================
// 2b. 构图的三把尺子（第51轮）
// ============================================================================
// 「不越轴」只保证机位在轴线同一侧，它不保证画面里人物站在哪里。要谈构图，必须有
// 屏幕空间的量。本段给出三个，全部是纯几何，不读 DOM、不读相机对象。
//
//   framex    主体在画面的归一化横坐标，[-1,1]，0=正中。它是「偏心」的显式表达。
//   frameH    画面竖直高度，单位格。它把「这一镜框住多大」从景别名里独立出来。
//   side      组级半平面。它决定屏幕方向的映射：partner 恒落在 -side 那一侧。

/** 过肩者落在画面边缘的目标屏幕横坐标幅值。 */
export const SHOULDER_FRAME_X = 0.72;

/** 主画面纵横比（`31` §2.3 的成片比例）。调用方传实时值时代替此缺省。 */
export const FRAME_ASPECT_DEFAULT = 1.45;

/**
 * 过肩镜的后退量：相机站到过肩者身后多远。
 *
 * 为什么随间距缩放，不用常数：
 *   后退量固定时，两人站得近，过肩者与主体几乎同深，画面里拉不开前后景，过肩构图
 *   塌成「双人近景」；两人站得远，过肩者被推到很远，变成一个小人。两者都不是过肩。
 *   实测（第51轮 probe-design-04.mjs）：常数 1.6 在间距 2.2 时过肩者只占屏宽 18%，
 *   且盖住主体。
 *
 * 上下限的来源（★ 第82轮·D3 实测定标，推翻改前的 0.55 / 1.6 / 0.32）：
 *   改前三值来自第51轮的屏宽观察，量的是「占屏宽」，没有量「占屏高」。
 *   占屏高才是「前景是否压满画面」的直接指标：
 *     占屏高 = 人高 / (2·d·tan(fov/2))，v4 人高 1.94、fov 55° ⇒ 占屏高 = 1.86/d。
 *   d=0.96（gap=3、旧系数 0.32）⇒ 占屏高 194%，过肩者超出画面 ⇒ 出图 ots5-02
 *     只剩一片后脑勺，主体被完全遮挡。
 *   d=2.8（对照实验 dist=2.8）⇒ 占屏高 66%，过肩者占右侧约一半屏高，
 *     主体可见且不与前景重叠 ⇒ 合格过肩（出图 ots6-d2.8-02-a / 03-b）。
 *   所以系数取 0.9、下限 1.0、上限 4.0：
 *     gap=3 ⇒ back=2.7（占屏高 69%，与实测最佳 2.8 相差 4%）
 *     gap=4 ⇒ back=3.6（占屏高 52%）
 *     gap≥4.4 ⇒ 夹到 4.0（占屏高 47%，过肩者仍明显大于主体）
 *   上限 4.0 的理由：再远过肩者就小于主体，失去「前景压边」的作用，
 *   过肩镜会退化成普通双人中景。
 *
 * @param {number} gap 两角色水平间距（格）
 * @returns {number} 后退量（格）
 */
export function resolveOverShoulderBack(gap) {
  const g = Number.isFinite(gap) && gap > 0 ? gap : 0;
  return Math.min(4.0, Math.max(1.0, 0.9 * g));
}

/**
 * 过肩贴肩档的画面竖直高度（格）——过肩缺省焦段的单一事实源（第85轮）。
 *
 * 标定源：正反打预设配方（combo-recipes/reverse.mjs）两条过肩 lane 的 frameH=3.3，
 * 出图 ots10 验收合格（主体占屏高约 59%，肩上构图清晰）。
 * 改前脚本路径（宏行只写 shot=ots，无 fov=）回落 DEFAULT_FOV=55 ⇒ 主体占屏高约 29%
 * 的全身景。同一座「过肩」，预设路径与脚本路径两种构图——脚本路径的
 * 「镜头拍的是身子不是肩上」根因就是缺省焦段没有贴肩档。
 *
 * 换算关系：主体占屏高 = V4_BODY.HEIGHT / frameH = 1.94 / 3.3 ≈ 59%。
 * 在 d=5.7（gap=3 + 后退量 2.7）时本档反推 fov = 32.29°，与预设配方落盘值同源同值。
 */
export const OTS_FRAME_HEIGHT = 3.3;

/**
 * 过肩近景档的画面竖直高度（格）——第86轮拆分新增。
 *
 * 构图目标：画面竖直只覆盖 1.7 格 < 身高 1.94 ⇒ 主体只露头顶到上胸（胸部以上），
 * 即电影正反打的标准过肩构图。3.3 档全身占屏约 59%，露的是全身——两档由用户显式选，
 * 不再靠两人间距隐式决定（第86轮工单 §1）。
 *
 * 域内条件：gap=2.5 ⇒ 后退 2.25 ⇒ d=4.75 ⇒ fov≈20.2°（域 [18,75] 中段）。
 * gap>3.1 时 fov 触 18° 下限，紧档失真——这正是「过肩近景必须触发角色走位」的
 * 几何依据（第87轮工单）。
 * 注：W6d-2b 只收紧「正反打·近景胸像」预设配方（reverse-close frameH=1.15），
 * 宏手动 OTS_CLOSE 维持本档 1.7 与 20.3° 旧契约，避免改动历史判据基线。
 */
export const OTS_TIGHT_FRAME_HEIGHT = 1.7;

/**
 * 过肩三键 → 画面竖直高度（格）。单一表，resolveShotPose 两个过肩分支查同表（第86轮）。
 */
export const OTS_FRAME_BY_KEY = Object.freeze({
  OVER_SHOULDER: OTS_FRAME_HEIGHT,
  OTS_WIDE: OTS_FRAME_HEIGHT,
  OTS_CLOSE: OTS_TIGHT_FRAME_HEIGHT,
});

/**
 * 窄工作台预览的 OTS 水平构图补偿。
 *
 * 镜头的 frameHeight 只决定竖直取景；右侧面板展开后主画布可能是竖幅（实测 0.43），
 * 水平 FOV 会随 aspect 同步变窄，导致前景头肩盒在 NDC 上被放大并盖住主体。
 * 窄画幅时按参考成片宽高比反向放大等效框高，使水平半视场回到宽画幅口径；
 * resolveOverShoulderFov 的 75° 上限仍负责极端窄屏/过近间距的畸变保护。
 * 宽画幅与显式 fov 路径保持零变化。
 */
export const OTS_REFERENCE_ASPECT = FRAME_ASPECT_DEFAULT;

export function resolveOtsFrameHeightForAspect(frameHeight, aspect) {
  const fh = (Number.isFinite(frameHeight) && frameHeight > 0) ? frameHeight : OTS_FRAME_HEIGHT;
  if (!(Number.isFinite(aspect) && aspect > 0) || aspect >= OTS_REFERENCE_ASPECT) return fh;
  return fh * (OTS_REFERENCE_ASPECT / aspect);
}

/**
 * 过肩族谓词——过肩判等的唯一出口（第86轮）。
 * 消费点：translation-agent 六处 `=== 'OVER_SHOULDER'` 判等改本谓词；
 * shot-critic 的宏级过肩集合须与本表经 SHOT_MACRO_SHOT 反查同集（判据 P-86 E 组钉）。
 * @param {string} key 大写景别键
 * @returns {boolean}
 */
export function isOverShoulderKey(key) {
  return !!key && Object.hasOwn(OTS_FRAME_BY_KEY, key);
}

/**
 * 过肩档的缺省视野角（度）——由画面高度反推（与 combo-presets.solveFraming 同式）。
 *
 * @param {number} d 主体水平取景距离（格）= 间距 + 后退量；显式 dist= 时即 dist 值
 * @param {number} [frameH] 画面竖直高度（格）；缺省 OTS_FRAME_HEIGHT（3.3，旧调用零回归）
 * @returns {number} 视野角。域钳 [18, 75] 与 solveFraming 同一物理域：
 *   太广（>75）画面畸变且前景失控；太窄（<18）是远距离强缩的几何极限，钳住即可。
 *   入参非法回落 DEFAULT_FOV（调用方没给距离的兜底，不应崩）。
 */
export function resolveOverShoulderFov(d, frameH = OTS_FRAME_HEIGHT) {
  if (!(Number.isFinite(d) && d > 0)) return DEFAULT_FOV;
  const fh = (Number.isFinite(frameH) && frameH > 0) ? frameH : OTS_FRAME_HEIGHT;
  let fov = resolveFovFromFrameHeight(fh, d);
  if (fov > 75) fov = 75;
  if (fov < 18) fov = 18;
  return fov;
}

/**
 * 由画面高度与取景距离反算视野角（度）。
 * `frameH = 2·d·tan(fov/2)` 的逆式。
 * @param {number} frameH 画面竖直高度（格）
 * @param {number} d      相机到主体的水平距离（格）
 * @returns {number} FOV 度；入参非法时返回 DEFAULT_FOV
 */
export function resolveFovFromFrameHeight(frameH, d) {
  if (!(frameH > 0) || !(d > 0)) return DEFAULT_FOV;
  return 2 * Math.atan(frameH / (2 * d)) * 180 / Math.PI;
}

/** 水平方位角 atan2(Δz, Δx)。@param {{x,z}} from @param {{x,z}} to */
function _headingXZ(from, to) {
  return Math.atan2(to.z - from.z, to.x - from.x);
}

/** 最短角差 a−b ∈ (−π, π]。 */
function _angDiff(a, b) {
  const TWO_PI = Math.PI * 2;
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d <= -Math.PI) d += TWO_PI;
  return d;
}

/**
 * 水平偏心：保持机位不动，把视线绕竖轴转一个角，使主体落在目标屏幕横坐标。
 *
 * 为什么是转视线而不是移机位：移机位会改透视（前后景比例、遮挡关系全变）；
 * 转视线只改取景框的相对位置，这正是「构图偏心」的本义。
 *
 * 转角取自解析式而非迭代：屏幕横坐标 x = tan(θ)/tanHalfX，要 x = framex 即
 * θ = atan(framex·tanHalfX)。对落在视轴上的点精确。
 *
 * @param {number[]} pos     机位 [x,y,z]
 * @param {number[]} lookAt  原注视点 [x,y,z]
 * @param {number} framex    目标屏幕横坐标 [-1,1]
 * @param {number} fovDeg    视野角（度）
 * @param {number} aspect    画面纵横比
 * @returns {number[]} 新的注视点（高度与距离不变，只转水平角）
 */
function _applyFramex(pos, lookAt, framex, fovDeg, aspect) {
  if (!Number.isFinite(framex) || framex === 0) return lookAt;
  const tanHalfX = Math.tan((fovDeg / 2) * Math.PI / 180) * aspect;
  const beta = Math.atan(framex * tanHalfX);
  const ux = lookAt[0] - pos[0], uz = lookAt[2] - pos[2];
  const uLen = Math.hypot(ux, uz);
  if (!(uLen > 1e-6)) return lookAt;
  const nx = ux / uLen, nz = uz / uLen;
  // 相机右向（水平）= 视线方向绕 +Y 转 −90° ⇒ (hx,hz) → (−hz, hx)
  // 视线要朝左转 β 才能让主体显示在 +framex ⇒ 沿 −right 转。
  const rx = -nz, rz = nx;
  const c = Math.cos(beta), s = Math.sin(beta);
  const dx = nx * c - rx * s;
  const dz = nz * c - rz * s;
  const dl = Math.hypot(dx, dz) || 1;
  return [pos[0] + (dx / dl) * uLen, lookAt[1], pos[2] + (dz / dl) * uLen];
}

/**
 * 过肩镜的构图求解（第51轮）。
 *
 * 改前的问题：`camera = over − unit(subject−over)×1.6`，相机、过肩者、主体三点共线。
 * 主体投影恒在屏幕正中（实测 x=0.000），过肩者也恒在正中且距相机仅 1.6 格，
 * 于是主体被完全遮挡 —— 那不是过肩镜，是「从别人后脑勺前面拍」。
 *
 * 本函数解两个放映意图：
 *   ① 主体落在 framex（配方声明）
 *   ② 过肩者落在对侧的 SHOULDER_FRAME_X（构图常数）
 *
 * 关键结构：两点屏幕横坐标之「差」只由机位决定，与相机朝向无关。所以先解位置，
 * 再解朝向。这样两个约束互不干扰，一次求解即可，不必迭代。
 *   （第51轮 probe-design-02/03 记录了顺序求解互相抵消的失败过程。）
 *
 * @param {object} a
 * @param {{x,z}} a.subject  主体站位（脚部平面）
 * @param {{x,z}} a.over     过肩者站位
 * @param {number} a.framex  主体目标屏幕横坐标（带符号）
 * @param {number} a.fov     视野角（度）
 * @param {number} a.aspect  画面纵横比
 * @param {number|null} a.distance 显式取景距离；null 时由间距与后退量派生
 * @param {{x:number,z:number}|null} a.halfNormal 组级半平面的世界法向
 * @returns {{pos:number[],lookAt:number[],reachable:boolean,shift:number,back:number}}
 */
/**
 * 过肩机位的后退量下限（格）。
 * 为什么是 0.8：v4 体量人高 1.94、肩宽约 0.45 ⇒ 躯体半径约 0.23。
 * 改前的 0.4 落在体型内，机位会穿进过肩者躯干，画面只剩后脑勺填满（实测 ots5-02）。
 * 0.8 让相机脱离躯干，同时仍在「肩后近景」的范围里。
 */
const OTS_MIN_BACK = 0.8;

/**
 * 过肩机位的后退量（格）——**单一出口**（第82轮·D2）。
 *
 * 显式 distance 有两种解释，按它与 gap 的大小关系分辨：
 *   · distance >  gap ⇒ 常规语义「机位到主体的距离」⇒ back = distance − gap。
 *   · distance <= gap ⇒ 不可能是到主体的距离（过肩机位至少要退到过肩者身后），
 *     改读作「后退量」⇒ back = distance。改前一律按前者解释，
 *     distance=2.6 与 gap=4 相撞得 −1.4，被夹到 0.4 ⇒ 机位穿进躯干。
 * 两条路径的下限都是 OTS_MIN_BACK。
 *
 * @param {number} gap 主体与过肩者的水平间距（格）
 * @param {number|null} distance 显式取景距离；非法值（null/0/负/NaN）视为未给
 * @returns {number} 相机在过肩者身后的距离（格）
 */
function _otsBackFrom(gap, distance) {
  const hasDist = Number.isFinite(distance) && distance > 0;
  if (!hasDist) return resolveOverShoulderBack(gap);
  if (distance > gap) return Math.max(OTS_MIN_BACK, distance - gap);
  return Math.min(Math.max(distance, OTS_MIN_BACK), gap);
}

function _solveOverShoulder({ subject, over, framex, fovExplicit, aspect, distance, halfNormal, frameHeight, shotKey }) {
  const gap = Math.hypot(over.x - subject.x, over.z - subject.z) || 1e-6;
  const back = _otsBackFrom(gap, distance);
  const d = (Number.isFinite(distance) && distance > gap) ? distance : gap + back;
  // ★ 第85轮：缺省焦段走贴肩档（由主体取景距离反推）；显式 fov 原样透传（预设路径零回归）。
  // ★ 第86轮：框高按键选（OTS_FRAME_BY_KEY），近景档 1.7 / 其余 3.3。
  // W6d-2：窄工作台画幅先做水平构图补偿，避免前景 MC 宽盒占满竖幅水平视野。
  const effectiveFrameHeight = resolveOtsFrameHeightForAspect(frameHeight, aspect);
  const fov = fovExplicit ?? resolveOverShoulderFov(d, effectiveFrameHeight);

  const tanHalfX = Math.tan((fov / 2) * Math.PI / 180) * aspect;
  const subjX = framex;
  const overX = (framex >= 0 ? -1 : 1) * SHOULDER_FRAME_X;

  // 基准：过肩者身后 back 处，正对主体
  const dirSOx = (subject.x - over.x) / gap;
  const dirSOz = (subject.z - over.z) / gap;
  const P0 = { x: over.x - dirSOx * back, z: over.z - dirSOz * back };
  // 水平右向 = 视线方向绕 +Y 转 −90°
  const r0 = { x: dirSOz, z: -dirSOx };

  // 目标角差：两条屏幕横坐标换算成相对视轴的角，再取差
  const D = Math.atan(overX * tanHalfX) - Math.atan(subjX * tanHalfX);
  const f = (t) => {
    const P = { x: P0.x + r0.x * t, z: P0.z + r0.z * t };
    return _angDiff(_headingXZ(P, over), _headingXZ(P, subject)) - D;
  };

  /**
   * ★ 两个解的问题（第51轮·实测发现）。
   *
   * 「两点屏幕横坐标之差 = D」是关于 t 的方程，它在 t 的正负两侧各有一个零点。
   * 两个零点给出**完全相同**的屏幕构图（主体都在 +framex、过肩者都在对侧边缘），
   * 差别只有一个：相机落在关系轴线的哪一侧。
   *
   * 跑 `probe-design-04.mjs` 的原始版本会看到：F1 的机位在 z=−0.76，F2 在 z=+0.76。
   * 构图判据全绿，但两台机位已经越轴 —— 这正是 180° 规则要禁止的。
   *
   * 所以必须由半平面来挑解：机位要落在 `halfNormal` 指向的那一侧。
   * 判据是「沿 r0 移动 t 后，位移在 halfNormal 上的投影为正」⇒ t 的符号固定。
   */
  const wantPositive = halfNormal
    ? (r0.x * halfNormal.x + r0.z * halfNormal.z) >= 0
    : true;

  // 角差不是单调的：|t| 大到一定程度，两点趋于同一方向，角差回落。
  // 那第二个零点对应「相机退到很远侧拍」，不是过肩。故搜索区间限制在近解一侧。
  const LIM = 3 * back;
  let lo = wantPositive ? 1e-9 : -LIM;
  let hi = wantPositive ? LIM : -1e-9;
  let flo = f(lo), fhi = f(hi);
  let t = NaN, reachable = true;
  if (flo * fhi <= 0) {
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if (fm === 0) { t = mid; break; }
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
      t = mid;
    }
  }
  if (!Number.isFinite(t)) {
    // 不可达：两人贴得太近，过肩者拉不到画面边缘。取该侧最靠边的点并显式标记。
    reachable = false;
    t = wantPositive ? LIM : -LIM;
  }

  const P = { x: P0.x + r0.x * t, z: P0.z + r0.z * t };
  // 朝向由主体的目标横坐标唯一确定
  const As = Math.atan(subjX * tanHalfX);
  const camH = _angDiff(_headingXZ(P, subject), As);
  const lookDist = Math.hypot(subject.x - P.x, subject.z - P.z);
  const eye = v4EyeLevel(subject && subject.y);
  // ★ 第86轮：机位高度偏移与注视高度按键取（三键数值同过肩档，单一出口不抄键名）
  const cy = eye + (SHOT_HEIGHT_OFFSET[shotKey] || SHOT_HEIGHT_OFFSET.OVER_SHOULDER || 0);
  // ★ 第83轮：与全系统统一，lookAt 高度走 _lookAtHeight 单一出口。旧表删除理由同 computeCameraPose 处。
  const lookAtY = _lookAtHeight(shotKey || 'OVER_SHOULDER', subject, eye);
  return {
    pos: [P.x, cy, P.z],
    lookAt: [P.x + Math.cos(camH) * lookDist, lookAtY, P.z + Math.sin(camH) * lookDist],
    reachable,
    shift: t,
    back,
    // ★ 第85轮：本镜实际使用的焦段随位姿一起返回，执行层据此落 camera.fov
    fov,
  };
}

/**
 * 电影取景语义的「语义封装」：给定景别 + 主体 + 过肩对象 + 方位角，
 * 返回可直接交给 CameraController 的位姿。供宏语言 `[镜头]` 与 Timeline 直接消费。
 * 这是电影镜头语言真正落入引擎执行的入口（不再只存在于翻译层的死代码）。
 *
 * @param {string} shotType 景别键（大写 key 或小写别名皆可）
 * @param {{x:number,z:number}} subject 主体坐标（脚部平面）
 * @param {{x:number,z:number}|null} over 过肩对象坐标（OTS 时相机将落在其身后）
 * @param {number|null} azimuth 方位角（弧度）；null 时自动推导（OTS 落在 over 身后，否则正对 +Z 前侧）
 * @param {string|null} viewAngle 视角语义（'low'=仰视 / 'high'=俯视 / 'level'=平视）；null 时用景别默认高度偏移
 * @param {string|null} anchor 部位锚点
 * @param {number|null} distance 相机到主体的水平距离（格）；覆盖景别默认
 * @param {number|null} elevation 俯仰角（弧度）
 * @param {{framex?:number,fov?:number,aspect?:number}} [opts] 构图三量（第51轮）
 *        framex  主体在画面的归一化横坐标 [-1,1]。缺省 null = 不偏心，与改前逐位一致。
 *        fov     视野角（度）。偏心换算要用它，缺省 DEFAULT_FOV。
 *        aspect  画面纵横比。缺省 FRAME_ASPECT_DEFAULT（1.45，`31` §2.3）。
 * @returns {{pos:number[], lookAt:number[], shotType:string}}
 */
export function resolveShotPose(shotType, subject, over = null, azimuth = null, viewAngle = null, anchor = null, distance = null, elevation = null, opts = null) {
  const st = resolveShotKey(shotType);
  // 构图三量：只在调用方显式给出时生效（零回归红线）。
  const framex = (opts && Number.isFinite(opts.framex)) ? opts.framex : null;
  // ★ 第85轮：fov 显式与缺省分开记。过肩缺省走「贴肩档」（OTS_FRAME_HEIGHT 反推，
  //   resolveOverShoulderFov 单一出口）；显式 fov（预设配方 / lens 枚举）原样透传，
  //   非过肩景别仍用 DEFAULT_FOV——三者互不串扰。
  const fovExplicit = (opts && Number.isFinite(opts.fov) && opts.fov > 0) ? opts.fov : null;
  const fov = fovExplicit ?? DEFAULT_FOV;
  const aspect = (opts && Number.isFinite(opts.aspect) && opts.aspect > 0) ? opts.aspect : FRAME_ASPECT_DEFAULT;

  // 过肩：相机紧贴 over 角色身后、越过其肩拍 subject（而非围绕 subject 摆位）
  // ★ 第86轮：过肩三键（OVER_SHOULDER/OTS_CLOSE/OTS_WIDE）共用本分支（isOverShoulderKey）
  if (isOverShoulderKey(st) && over) {
    // ★ 第37轮·工单L4：过肩分支此前在锚点覆盖（下方 :anchor 段）之前就 return，
    //   锚点从未生效（实测：OTS+head 的 lookAt.y 停在 1.68 眼高+偏移，而不是锚点 1.62）。
    //   这正是第33轮「ots 不写 anchor」的根因——不是不该写，是写了没用。
    //   修法：只覆盖 lookAt（看向部位），机位沿用「贴 over 身后」的过肩摆位（景别定距离、锚点定看向）。
    //   anchor 为 null ⇒ 原样返回，逐位不变（零回归）。
    const otsLookAt = (base, keepHorizontal = false) => {
      if (!anchor || !ANCHOR_GROUPS[anchor]) return base;
      const ap = subject && subject._anchor;
      if (!(ap && typeof ap === 'object' && ap.x !== undefined)) return base;
      // W6d-2b：framex 联立求解路径下 anchor 只覆盖观察高度（y），横向 x/z 沿用
      // _solveOverShoulder 已按 framex 旋转过的 base——直接 return [ap.x,ap.y,ap.z]
      // 会把镜轴拉回主体中心，导致 anchor=head + fx≠0 时偏心完全失效。
      // 无 framex 的旧闭式路径 keepHorizontal=false，保持「lookAt 指向锚点」旧契约零回归。
      return keepHorizontal ? [base[0], ap.y, base[2]] : [ap.x, ap.y, ap.z];
    };
    // ★ 第82轮实测记录（2026-12-14）：缺省 framex 强制走联立求解**不可行**，已回滚。
    //   实测 A[-2,0,0] / B[2,0,0]（gap=4）：framex 取 0.10~0.35 全部 reachable=false，
    //   求解器退到 t=±LIM（LIM=3*back），机位被推到距 A 4.05 / 距 B 6.53 格 ⇒ 画面成远景小人。
    //   共线摆位的病（A 挡住 B）确实存在，但补一个缺省 framex 只是把「贴脸后脑勺」
    //   换成「远处小人」，都没有解决。真解要同时动 back 的缺省与 LIM 策略，
    //   并确认引擎执行层是否把宏里的 dist= 传给本函数（未取证）。详见 工单-第82轮。
    if (framex != null) {
      const solved = _solveOverShoulder({
        subject, over,
        framex,
        fovExplicit,
        aspect,
        distance: (Number.isFinite(distance) && distance > 0) ? distance : null,
        halfNormal: (opts && opts.halfNormal
          && Number.isFinite(opts.halfNormal.x) && Number.isFinite(opts.halfNormal.z))
          ? opts.halfNormal : null,
        // ★ 第86轮：框高按键选（近景 1.7 / 全景与现过肩 3.3）
        frameHeight: OTS_FRAME_BY_KEY[st] ?? OTS_FRAME_HEIGHT,
        shotKey: st,
      });
      return { pos: solved.pos, lookAt: otsLookAt(solved.lookAt, true), shotType: st, reachable: solved.reachable, fov: solved.fov };
    }
    const dx = subject.x - over.x;
    const dz = subject.z - over.z;
    const len = Math.hypot(dx, dz) || 1;
    // ★ 第82轮·D2b（2026-12-14）：缺省路径不再三点共线。
    //
    //   病灶：改前 shoulderBack 固定 1.6、横向零偏移 ⇒ 机位、过肩者、主体严格共线
    //   （实测 A[-2,0,0] / B[2,0,0]，pos=[-3.6,1.88,0]，叉积 = 0）⇒ 过肩者恰好挡在
    //   主体正前方，画面只剩后脑勺。出图 ots5-02 已钉死这一条。
    //
    //   为什么不用 _solveOverShoulder 取代本分支：它要求 framex。实测 framex>0 时
    //   overX<0 ⇒ D 为负，而无 halfNormal 时 wantPositive 恒真（只搜 +r 一侧）⇒
    //   方程在搜索区间无零点 ⇒ reachable=false ⇒ 机位被推到 t=±3·back（画面成远景小人）。
    //   halfNormal 来自组级半平面，宏文本里没有这个量。所以缺省路径必须闭式求解。
    //
    //   闭式摆位：后退量按间距取（与求解器共用 _otsBackFrom），再沿水平右向偏移
    //   「让过肩者落到屏幕 SHOULDER_FRAME_X」所需的距离。
    //   屏幕横坐标 = tan(β−α)/tanHalfX：β 是「相机→过肩者」的偏角，α 是「相机→主体」
    //   的偏角（相机光轴指向主体，所以 α≠0）。设 u = s/back，等式化成 u 的二次方程：
    //     K·back·u² − gap·u + K·(gap+back) = 0,   K = SHOULDER_FRAME_X·tanHalfX
    //   取**小根**（相机贴在过肩者肩后的近解）；大根是「相机退到很远侧拍」，不是过肩。
    //   判别式为负 ⇒ 两人贴得太近，过肩者拉不到边缘 ⇒ 取顶点（|x| 的最大可达值）。
    //   实测 gap=4：u=0.723 ⇒ s=0.925 ⇒ |x_over|=0.72；gap=0.5 顶点解只能到 0.45，
    //   这是几何上限而非算法缺陷。
    const shoulderBack = _otsBackFrom(len, distance);
    // ★ 第85轮：缺省焦段走贴肩档。主体取景距离 = 间距 + 后退量（显式 dist>gap 时
    //   _otsBackFrom 已把后退量折成 dist−gap，len+shoulderBack 恰好还原 dist）。
    //   显式 fov（预设配方 / lens）原样透传，不走本档（零回归）。
    const dSubj = len + shoulderBack;
    // ★ 第86轮：框高按键选（OTS_FRAME_BY_KEY 单表），近景档 1.7 / 其余 3.3。
    // W6d-2：窄工作台画幅按参考宽画幅补偿等效框高；显式 fov 不覆盖用户镜头设置。
    const otsFrameHeight = OTS_FRAME_BY_KEY[st] ?? OTS_FRAME_HEIGHT;
    const effectiveOtsFrameHeight = resolveOtsFrameHeightForAspect(otsFrameHeight, aspect);
    const effFov = fovExplicit ?? resolveOverShoulderFov(dSubj, effectiveOtsFrameHeight);
    const rx2 = dz / len;          // 水平右向 = 视线方向绕 +Y 转 −90°
    const rz2 = -dx / len;
    const tanHalfX0 = Math.tan((effFov / 2) * Math.PI / 180) * aspect;
    const K = SHOULDER_FRAME_X * tanHalfX0;
    const qa = K * shoulderBack;
    const qb = -len;
    const qc = K * (len + shoulderBack);
    let otsU = 0;
    if (qa > 1e-9) {
      const disc = qb * qb - 4 * qa * qc;
      otsU = disc >= 0 ? (-qb - Math.sqrt(disc)) / (2 * qa) : (-qb / (2 * qa));
    }
    const sideShift = otsU * shoulderBack;
    const bx = over.x - (dx / len) * shoulderBack + rx2 * sideShift;
    const bz = over.z - (dz / len) * shoulderBack + rz2 * sideShift;
    const eyeOts = v4EyeLevel(subject && subject.y);
    // ★ 第86轮：机位高度偏移与注视高度按键取（三键同过肩数值，但单一出口不抄键名）
    const cy = eyeOts + (SHOT_HEIGHT_OFFSET[st] || 0);
    // FIX-P2-21: 过肩镜头的 lookAt 也按景别偏移调整
    // ★ 第83轮：高度统一走 _lookAtHeight 单一出口；旧表删除理由同 computeCameraPose 处。
    const otsLookAtY = _lookAtHeight(st, subject, eyeOts);
    // ★ 第85轮：贴肩档焦段随位姿返回，执行层（camera_setup/camera_cut）据此落 camera.fov。
    return { pos: [bx, cy, bz], lookAt: otsLookAt([subject.x, otsLookAtY, subject.z]), shotType: st, fov: effFov };
  }

  let angle = azimuth;
  if (angle == null) {
    if (over) {
      const dx = over.x - subject.x;
      const dz = over.z - subject.z;
      const len = Math.hypot(dx, dz) || 1;
      // 相机从 over 一侧看向 subject（让 over 提供画面关系）
      angle = Math.atan2(-dx / len, dz / len);
    } else {
      angle = 0; // 默认正对前侧（观众侧 +Z）
    }
  }
  // 视角语义覆盖：low(仰视)=机位低于主体；high(俯视)=高于主体；level(平视)=抵消景别默认高度偏移
  // ★第139轮：改为复用唯一事实源 resolveViewHeightBias，消除此处与移动路径 lerpOrbitalPose
  //   的第二份实现。两处公式曾不一致 ⇒ 移动路径上 view 语义静默失效（详见该函数注释）。
  const heightBias = resolveViewHeightBias(viewAngle, st);
  let pose = computeCameraPose(st, subject, over, angle, heightBias);
  // —— 距离 / 俯仰显式覆盖（建模卡「定人物挪相机」落盘的自由机位）——
  // 解锁态自由摆位后重新锁定，把「距离(dist) + 俯仰(elev)」也写回宏语言；
  // 此处显式传入时覆盖景别默认距离与高度，实现「所见即所得」的机位还原。
  if (distance != null || elevation != null) {
    const baseDist = v4ShotDistance(SHOT_DISTANCE[st] ?? 5);
    const baseHOff = SHOT_HEIGHT_OFFSET[st] ?? 0;
    const d = (distance != null ? distance : baseDist);
    const elev = (elevation != null ? elevation : 0);
    // 沿方位角方向摆机位，距离用显式值，高度 = 眼高 + 俯仰分量（elev 为俯仰弧度，正值抬高机位）
    const fx = -Math.sin(angle);
    const fz = Math.cos(angle);
    const px = subject.x + fx * d;
    const pz = subject.z + fz * d;
    // ★第139轮修复（第2号断裂）：此处原用 baseHOff（不含 heightBias），
    //   导致「view=low/high + 显式 distance/elevation」同给时 view 语义被静默丢弃 ——
    //   而移动路径 lerpOrbitalPose 的 hOff = SHOT_HEIGHT_OFFSET + heightBias 是含 view 的。
    //   ⇒ 同一组输入下定点 py=17 / 移动 py=14（Δ=3）或 21（Δ=-4）＝「对不上」。
    //   正解：与 lerpOrbitalPose 同口径，用 hOff = SHOT_HEIGHT_OFFSET + heightBias。
    //   其中 heightBias 由 resolveViewHeightBias(viewAngle, st) 给出（= ABS(view) - SHOT_HEIGHT_OFFSET），
    //   故 hOff 恒等于 ABS(view) ⇒ 与「不给 distance 时」的净偏移完全一致，两分支自洽。
    const hOff = baseHOff + heightBias;
    const eyeExplicit = v4EyeLevel(subject && subject.y);
    const py = eyeExplicit + hOff + Math.sin(elev) * d;
    pose = { pos: [px, py, pz], lookAt: pose.lookAt };
  }
  // 锚点（bodyPart）覆盖：若指定了部位锚点，lookAt 绑定到该锚点的世界坐标，
  // 而非默认的「眼高/胸高/全身中心」。这是「景别 × 锚点」构图的核心：
  //   closeup + anchor=head  → 特写面孔
  //   cut-in  + anchor=left_hand → 强调左手细节
  // ★ 第33轮·工单A：删除旧实现里对 head/hands 的无条件机位距离 ×0.5 收紧。
  //   【为什么删】旧收紧不分景别：wide+anchor=head 机位 4.66→2.33（wide 语义被吃）；
  //     close_up+anchor=head 0.78→0.39，fov34 下画幅高≈0.24 格 < 头部 0.5 格 ⇒ 头部爆框
  //     （判据/_probe_anchor_runtime.cjs F 用例实测）。
  //   【新语义】「景别定距离、锚点定看向」：距离完全由景别（或显式 dist=）决定，
  //     锚点只改 lookAt。close_up+head 在 0.78 距离下头部恰好满幅（E/F 对照实测）。
  //   用户要更近/更远时显式写 dist=（resolveShotPose 的 distance 覆盖通道，不受影响）。
  // 【零回归】anchor 为 null 时不进本分支；subject._anchor 由调用方
  //   （cinematic.js _subjectAnchor / cut-player.html:6461 / frame-render.js:278）
  //   预先用 resolveAnchorWorldPosition 解析后传入，口径不变。
  if (anchor) {
    const anchorDef = ANCHOR_GROUPS[anchor];
    if (anchorDef) {
      // anchor 若为 {x,y,z} 世界坐标对象则直接用；否则视为锚点 id，由调用方
      // 预先用 resolveAnchorWorldPosition 解析后传入 subject 的扩展字段。
      const ap = subject._anchor || null;
      if (ap && typeof ap === 'object' && ap.x !== undefined) {
        pose.lookAt = [ap.x, ap.y, ap.z];
      }
    }
  }
  // ★ 第51轮：水平偏心。放在锚点之后 —— 锚点会改注视点与机位距离，偏心必须作用在
  //   最终位姿上，否则两个调整互相覆盖。framex 缺省时原样返回，逐位不变。
  if (framex != null) {
    pose = { pos: pose.pos, lookAt: _applyFramex(pose.pos, pose.lookAt, framex, fov, aspect) };
  }
  return { pos: pose.pos, lookAt: pose.lookAt, shotType: st, anchor: anchor || null };
}

// ============================================================================
// 3. 正反打语法
// ============================================================================

/**
 * 外反打（过肩 OTS）：摄像机在某角色身后，越过其肩拍另一角色。
 * 内反打（单人 single）：摄像机贴近拍单一角色。
 * @returns 两位角色的正反打镜头序列（机位描述）
 */
export function shotReverseShot(charA, charB) {
  return [
    {
      id: 'two_shot',
      name: '双人镜头（建立）',
      note: '中远景，交代两人空间关系与轴线',
      shotType: 'MEDIUM_WIDE',
      subject: { x: (charA.x + charB.x) / 2, z: (charA.z + charB.z) / 2 },
    },
    {
      id: 'ots_b',
      name: '过肩拍 A（外反打）',
      note: '摄像机在 B 身后越过其肩对准 A，视线保持 B→A 方向',
      shotType: 'OVER_SHOULDER',
      subject: charA,
      behind: charB,
    },
    {
      id: 'ots_a',
      name: '过肩拍 B（外反打）',
      note: '摄像机在 A 身后越过其肩对准 B，视线保持 A→B 方向',
      shotType: 'OVER_SHOULDER',
      subject: charB,
      behind: charA,
    },
    {
      id: 'single_a',
      name: '单人 A（内反打/特写）',
      note: '贴近 A 的面部，用于反应与情感',
      shotType: 'CLOSE_UP',
      subject: charA,
    },
    {
      id: 'single_b',
      name: '单人 B（内反打/特写）',
      note: '贴近 B 的面部，用于反应与情感',
      shotType: 'CLOSE_UP',
      subject: charB,
    },
  ];
}

// ============================================================================
// 4. 运动顺接（match on action）
// ============================================================================

/**
 * 可在动作中途切镜（运动顺接）的动作：剪辑点在动作进行中，观众注意力被运动
 * 吸引，察觉不到切换，从而消除「顿挫感」。
 */
export const MATCH_ON_ACTION = new Set([
  'walk', 'jump', 'attack', 'kick', 'uppercut', 'dodge', 'backstep', 'bow', 'sit', 'stand',
]);

/** 该动作是否适合运动顺接（cut on action） */
export function isCutOnAction(actionType) {
  return MATCH_ON_ACTION.has(actionType);
}

// ============================================================================
// 5. 镜头长度节奏（shot length rhythm）
// ============================================================================

/**
 * 情绪节拍 → 平均镜头时长（秒）。
 * 高潮用短镜头营造紧张，平静用长镜头营造沉浸。
 */
export const SHOT_RHYTHM = {
  calm: 5.5,     // 平静：长镜头
  build: 3.8,    // 建立：中长
  tension: 2.8,  // 紧张：开始缩短
  climax: 1.5,   // 高潮：快速切换
  release: 4.0,  // 释放：回稳
};

/**
 * 情绪弧线阶段 → 首选的镜头语法（景别 + 运动 + 机位）。
 * ★ 第186轮·缺陷④：阶段不再硬编码 shot key；景别由 emotionTag 经 shot-lexicon 的
 *   matchShotByEmotion 反查派生（单一真值 SHOT_LEXICON.emotion），消除「第三层对照」分裂。
 *   emotionTag 取自已存在于 SHOT_LEXICON 的情绪标签，且反查结果与历史硬编码值逐位一致
 *   （calm=环境交代→WIDE / build、release=走动交代→MEDIUM_WIDE / tension=情绪线索→
 *   MEDIUM_CLOSE_UP / climax=紧张情绪→CLOSE_UP）⇒ 对齐不改变任何行为。
 */
export const EMOTION_SHOT_GRAMMAR = {
  calm:    { emotionTag: '环境交代', move: null,          angle: 0,    note: '稳定交代，几乎不动' },
  build:   { emotionTag: '走动交代', move: 'DOLLY_IN',    angle: 0.25, note: '缓慢推进，蓄势' },
  tension: { emotionTag: '情绪线索', move: 'DOLLY_IN',    angle: -0.4, note: '逼近式特写' },
  climax:  { emotionTag: '紧张情绪', move: 'DOLLY_IN',    angle: -0.5, note: '快速特写+仰拍' },
  release: { emotionTag: '走动交代', move: 'DOLLY_OUT',   angle: 0.2,  note: '拉远释压' },
};

/** 阶段 → 景别：由 emotionTag 经 shot-lexicon 反查派生（单一真值 SHOT_LEXICON.emotion） */
export function resolveEmotionShotGrammar(stageId) {
  const g = EMOTION_SHOT_GRAMMAR[stageId];
  if (!g) return null;
  const shot = matchShotByEmotion(g.emotionTag);
  return shot ? { ...g, shot } : null;
}

// ============================================================================
// 6. 覆盖模式（coverage pattern）——按场景类型
// ============================================================================

/**
 * 每种场景类型的一套「覆盖镜头」顺序。它把「定位镜头 → 双人 → 正反打 →
 * 反应 → 收束」的分层拍摄法标准化，使分镜不再是一串任意的景别。
 */
export const COVERAGE_PATTERNS = {
  greeting: [
    { shot: 'EXTREME_WIDE', move: null,      note: '定位镜头：环境与两人位置' },
    { shot: 'MEDIUM_WIDE',  move: 'DOLLY_IN', note: '双人镜头：建立关系与走位' },
    { shot: 'OVER_SHOULDER', move: null,      note: '过肩拍发起者' },
    { shot: 'OVER_SHOULDER', move: null,      note: '过肩拍回应者' },
    { shot: 'CLOSE_UP',     move: null,      note: '情感反应特写' },
    { shot: 'MEDIUM_WIDE',  move: 'DOLLY_OUT', note: '收束拉远' },
  ],
  conversation: [
    { shot: 'MEDIUM_WIDE',   move: null,      note: '双人定位' },
    { shot: 'OVER_SHOULDER', move: null,      note: '过肩 A 说话' },
    { shot: 'OVER_SHOULDER', move: null,      note: '过肩 B 回应' },
    { shot: 'CLOSE_UP',      move: null,      note: 'A 反应' },
    { shot: 'CLOSE_UP',      move: null,      note: 'B 反应' },
    { shot: 'MEDIUM_WIDE',   move: null,      note: '回到双人' },
  ],
  celebration: [
    { shot: 'WIDE',         move: null,        note: '全景：整体氛围' },
    { shot: 'MEDIUM_WIDE',  move: 'ORBIT_CW',  note: '环绕展示两人的庆祝' },
    { shot: 'CLOSE_UP',     move: null,        note: '情绪特写' },
    { shot: 'CLOSE_UP',     move: null,        note: '另一人情绪特写' },
    { shot: 'MEDIUM_WIDE',  move: 'DOLLY_OUT', note: '拉远收束' },
  ],
  fight: [
    { shot: 'WIDE',          move: null,        note: '对峙全景' },
    { shot: 'MEDIUM_CLOSE_UP', move: 'DOLLY_IN', note: '逼近特写（蓄势）' },
    { shot: 'MEDIUM_WIDE',   move: 'PAN_RIGHT', note: '动作覆盖：跟拍交锋' },
    { shot: 'CLOSE_UP',      move: null,        note: '命中/受击特写' },
    { shot: 'MEDIUM_WIDE',   move: 'PAN_LEFT',  note: '双方胶着' },
    { shot: 'LOW_ANGLE',     move: null,        note: '仰拍：压制/高潮' },
    { shot: 'HIGH_ANGLE',    move: 'DOLLY_OUT', note: '俯拍：结局收束' },
  ],
  exploration: [
    { shot: 'EXTREME_WIDE', move: null,       note: '环境大全景' },
    { shot: 'MEDIUM_WIDE',  move: 'PAN_RIGHT', note: '扫视环境' },
    { shot: 'CLOSE_UP',     move: null,       note: '主体观察特写' },
    { shot: 'WIDE',         move: 'DOLLY_OUT', note: '再见环境' },
  ],
  farewell: [
    { shot: 'MEDIUM_WIDE',   move: null,        note: '双人廓清' },
    { shot: 'CLOSE_UP',      move: null,        note: '情感特写 A' },
    { shot: 'CLOSE_UP',      move: null,        note: '情感特写 B' },
    { shot: 'EXTREME_WIDE',  move: 'DOLLY_OUT', note: '渐远收束' },
  ],
  suspense: [
    { shot: 'EXTREME_WIDE',  move: null,        note: '空旷环境（不安全感）' },
    { shot: 'CLOSE_UP',      move: 'DOLLY_IN',  note: '凝视/紧张特写' },
    { shot: 'OVER_SHOULDER', move: null,        note: '过肩（寻找什么）' },
    { shot: 'MEDIUM_CLOSE_UP', move: null,      note: '提防反应' },
  ],
};

// ============================================================================
// 7. 动作短语（anticipation → action → reaction → settle）
// ============================================================================

/**
 * 核心动作的「预备蓄力时间」（秒）。动画十二原则第一条：动作前先反向预备，
 * 观众才能「读到」即将发生的动作，避免突兀。
 */
export const ANTICIPATION = {
  walk: 0.0, jump: 0.4, attack: 0.3, kick: 0.35, uppercut: 0.3, dodge: 0.2,
  backstep: 0.2, bow: 0.3, sit: 0.25, stand: 0.25, wave: 0.1, point: 0.15,
  cast: 0.5, hit: 0.0, cheer: 0.2, shrug: 0.1, stretch: 0.2, nod: 0.0, shake_head: 0.0,
};

/**
 * 核心动作的「收束时间」（秒）。动作结束后留出回落/恢复，避免瞬时复位。
 */
export const SETTLE = {
  jump: 0.4, attack: 0.35, kick: 0.3, uppercut: 0.3, dodge: 0.3, backstep: 0.25,
  bow: 0.4, sit: 0.3, stand: 0.3, wave: 0.3, point: 0.2, cast: 0.5, cheer: 0.4,
  hit: 0.4, shrug: 0.2, stretch: 0.3,
};

/**
 * 动作强度（intensity）推荐：社交动作克制（0.5~0.8），战斗高潮动作加强（1.0~1.4）。
 * intensity 会传给动画引擎，驱动弹簧/微动作/动作幅度的缩放。
 */
export const INTENSITY_BY_EMOTION = {
  calm:    0.55,
  build:   0.7,
  tension: 0.85,
  climax:  1.25,
  release: 0.6,
};

/** 社交类动作的强度上限（避免挥手也演成夸张挥舞） */
export const SOCIAL_INTENSITY_CAP = 0.85;

// ============================================================================
// 8. 节奏曲线（rhythm curve）——把「均匀等距」变成「疏密有致」
// ============================================================================

/**
 * 把一个场景的总时长按情绪弧线切分成「渐快」或「渐慢」的节拍分布。
 * @param {number} total 场景总时长
 * @param {number} beats 节拍数
 * @param {string} curve 'linear'|'accelerate'|'decelerate'|'peak'|'valley'
 * @returns {number[]} 每拍起点时间（相对场景开始）
 */
export function distributeBeats(total, beats, curve = 'linear') {
  const t = [];
  if (beats <= 0) return t;
  if (beats === 1) return [0];

  // 归一化位置 0..1（线性映射 + 节奏曲线形变），直接映射为绝对时间。
  // 关键：这里不是"权重累计"，而是"位置形变"——否则会产生 [0,0,x] 的重复节拍（同帧堆叠 = 生硬主因）。
  for (let i = 0; i < beats; i++) {
    const u = i / (beats - 1);   // 0..1 均匀位置
    let w;
    switch (curve) {
      case 'accelerate': w = 1 - (1 - u) * (1 - u); break; // 后段加速（节拍变密，推向高潮）
      case 'decelerate': w = u * u; break;                  // 后段减速（节拍变疏，趋于平静）
      case 'peak':       w = Math.sin(u * Math.PI); break;  // 中间密集
      case 'valley':     w = 1 - Math.sin(u * Math.PI); break; // 中间稀疏
      default:           w = u; break;                      // linear 均匀
    }
    t.push(Math.round(w * total * 10) / 10);
  }
  t[0] = 0;
  t[t.length - 1] = Math.max(t[t.length - 1], Math.max(0, total - 0.1));
  return t;
}

// ============================================================================
// 9. business beats（二级动作/闲笔）
// ============================================================================

/**
 * 在主要动作之间插入的「有目的闲笔」，让角色不是站在原地等待下一个动作。
 * 每个条目是 { type, note, intensity }，用于填充讲话间隙/等待期间的微动作。
 */
export const BUSINESS_BEATS = {
  look_around: { type: 'look_around', note: '环顾四周', intensity: 0.5 },
  subtle_nod:  { type: 'nod',         note: '轻微点头', intensity: 0.4 },
  shift:       { type: 'idle',        note: '重心转移', intensity: 0.3 },
  look_at:     { type: 'face',        note: '看向对方', intensity: 0.4 },
  shrug_light: { type: 'shrug',       note: '轻轻耸肩', intensity: 0.5 },
  stretch:     { type: 'stretch',     note: '舒展一下', intensity: 0.5 },
};

// ============================================================================
// 10. 情绪弧线（5 阶段）
// ============================================================================

/**
 * 标准情绪弧线：平静 → 建立 → 升级 → 高潮 → 释放。
 * 每个阶段给出相应的节奏曲线与强度，供生成器把「故事情绪」映射为「镜头/动作节奏」。
 */
export const EMOTION_ARC_STAGES = [
  { id: 'calm',  name: '平静', curve: 'decelerate', emotion: 'calm',    note: '慢起，蓄积' },
  { id: 'build', name: '建立', curve: 'linear',     emotion: 'build',   note: '推进，铺垫' },
  { id: 'rise',  name: '升级', curve: 'accelerate', emotion: 'tension', note: '加速，张力' },
  { id: 'peak',  name: '高潮', curve: 'peak',       emotion: 'climax',  note: '密集，爆发' },
  { id: 'fall',  name: '释放', curve: 'decelerate', emotion: 'release', note: '回落，收束' },
];

/**
 * 依据情绪弧线阶段索引求该阶段应占全片的大致时长比例。
 */
export const ARC_STAGE_WEIGHT = [0.18, 0.22, 0.24, 0.2, 0.16];

// ============================================================================
// 11. 别名与运行时查询（供 cinematic-analyzer 调用）
// ============================================================================

export const ANTICIPATION_OFFSET = ANTICIPATION;
export const SETTLE_SUFFIX = SETTLE;

/** 情绪强度映射（大写情绪键 → 动作强度，0.3~1.2）。社交动作取低值，高潮动作取高值。 */
export const EMOTION_INTENSITY = {
  CALM: 0.45,
  INTRODUCTION: 0.55,
  DEPARTURE: 0.45,
  TENSION_BUILD: 0.7,
  TENSION_RELEASE: 0.55,
  CONFRONTATION: 0.85,
  CLIMAX: 1.2,
  REVELATION: 0.8,
  EMOTIONAL_PEAK: 0.9,
  VICTORY: 1.0,
  DEFEAT: 0.6,
};

function intensityForEmotion(emotion) {
  if (!emotion) return 0.6;
  return EMOTION_INTENSITY[emotion] ?? 0.6;
}

/**
 * 在情绪弧线中按时间点定位情绪节拍。
 * @param {Array} emotionArc 情绪弧线（每项含 emotion/name/cameraGrammar/characterStyle，可含 sentenceIndex）
 * @param {number} time 当前时间（秒）
 * @param {number|null} totalDuration 全片时长（秒），用于把句子均匀铺到时间轴
 * @returns {{emotion:string,name:string,intensity:number,cameraGrammar:*,characterStyle:string}}
 */
export function findEmotionBeatAtTime(emotionArc, time, totalDuration = null) {
  if (!emotionArc || emotionArc.length === 0) {
    return { emotion: 'CALM', name: '平静', intensity: 0.5, cameraGrammar: null, characterStyle: 'natural' };
  }
  if (emotionArc.length === 1) {
    const b = emotionArc[0];
    return { ...b, intensity: intensityForEmotion(b.emotion) };
  }
  // 按句子/节拍均匀铺满时间轴（缺 totalDuration 时按每句约 4s 估算）
  const perBeat = totalDuration ? totalDuration / emotionArc.length : 4;
  const idx = Math.min(emotionArc.length - 1, Math.max(0, Math.floor(time / perBeat)));
  const b = emotionArc[idx];
  return { ...b, intensity: intensityForEmotion(b.emotion) };
}

/**
 * 从 business beats 清单按序取一个「过渡动作」，用于在主要动作之间的呼吸留白处填充。
 * @param {string} style 角色风格（natural/aggressive 等，本实现按通用清单轮转）
 * @param {number} index 序号
 * @returns {{type:string,note:string,intensity:number}} 动作对象
 */
export function nextBusinessBeat(style = 'natural', index = 0) {
  const beats = Object.values(BUSINESS_BEATS);
  if (!beats.length) return { type: 'idle', note: '待机', intensity: 0.3 };
  return beats[index % beats.length];
}

// ============================================================================
// 6. 镜头锚点体系（BodyPart Anchor）
// ============================================================================
// 镜头库的「字段」基础：把「对整个人取景」升级为「对指定人体部位（锚点）取景」。
//
// 三套来源统一（见 ._verify/临时验证功能记录.md 第三节）：
//   - DWPose COCO 18 点（图片识别后端，面部5+颈+四肢12）
//   - MediaPipe KP 13 点（前端识别）
//   - 体素引擎 JOINT_NAMES 18 个骨骼 pivot（动画引擎实际驱动）
//
// 本模块以「体素引擎 18 关节」为镜头定位的底层（因为镜头对准的是体素角色的
// 实际关节），并向上提供：
//   1. 语义锚点（ANCHOR_GROUPS）—— 全身/上半身/下半身/头/颈/肩/臂/肘/手/髋/腿/膝/脚
//   2. 中英文标识（供后续正则匹配小说文本）
//   3. COCO18 ↔ 体素关节 ↔ 中文语义 三层对照
//   4. 锚点世界坐标解析（复用脚底接地已验证的 getWorldPosition 能力）

/**
 * 语义锚点组：把体素引擎的 18 个关节 pivot 归并为「导演语言」级别的部位。
 * key = 锚点 id（宏语言用），label = 中文，en = 英文（正则匹配用），
 * joints = 参与定位的体素关节名（用于求该部位的世界坐标中心）。
 */
export const ANCHOR_GROUPS = {
  full:        { label: '全身',   en: 'full body, whole body, figure, person', joints: ['bodyPivot'] },
  upper:       { label: '上半身', en: 'upper body, torso, chest, bust',       joints: ['bodyPivot', 'leftShoulderPivot', 'rightShoulderPivot'] },
  lower:       { label: '下半身', en: 'lower body, legs, waist down',          joints: ['leftLegPivot', 'rightLegPivot'] },
  head:        { label: '头',     en: 'head, face, eye, eyes, mouth, lips, nose, ear, ears, brow', joints: ['headPivot'] },
  neck:        { label: '颈',     en: 'neck, throat',                          joints: ['neckPivot'] },
  shoulder:    { label: '肩',     en: 'shoulder, shoulders',                   joints: ['leftShoulderPivot', 'rightShoulderPivot'] },
  left_hand:   { label: '左手',   en: 'left hand, left fist, left palm',        joints: ['leftWristPivot'] },
  right_hand:  { label: '右手',   en: 'right hand, right fist, right palm',      joints: ['rightWristPivot'] },
  left_arm:    { label: '左臂',   en: 'left arm, left elbow',                  joints: ['leftArmPivot', 'leftForearmPivot'] },
  right_arm:   { label: '右臂',   en: 'right arm, right elbow',                joints: ['rightArmPivot', 'rightForearmPivot'] },
  left_leg:    { label: '左腿',   en: 'left leg, left knee, left foot',        joints: ['leftLegPivot', 'leftShinPivot'] },
  right_leg:   { label: '右腿',   en: 'right leg, right knee, right foot',     joints: ['rightLegPivot', 'rightShinPivot'] },
  hip:         { label: '髋',     en: 'hip, hips, waist, pelvis',              joints: ['waistPivot'] },
  hands:       { label: '双手',   en: 'both hands, hands',                     joints: ['leftWristPivot', 'rightWristPivot'] },
  feet:        { label: '双脚',   en: 'both feet, feet',                       joints: ['leftAnklePivot', 'rightAnklePivot'] },

  // —— C5 扩展锚点：细分趾/指 + 服装/道具（2026-11-11 入表）——
  // 口径：joints = 角色实例上的细分/核心 pivot 属性名；anchor = 实例 char.anchorPivots 里的
  // 服装/道具锚点 id（真名，见 skeleton-manifest.EXTRA_JOINTS）；fallbacks = pivot 缺失时
  // 回退的邻近核心关节，解析不抛错。注意「chestplate」是镜头侧语义名，对应 v4 真名 chestArmor。
  leftBigToe:  { label: '左脚趾', en: 'left toe, left big toe, left toes',
    joints: ['leftToeBallPivot', 'leftToe1Pivot', 'leftToe2Pivot', 'leftToe3Pivot'],
    fallbacks: ['leftAnklePivot'] },
  rightBigToe: { label: '右脚趾', en: 'right toe, right big toe, right toes',
    joints: ['rightToeBallPivot', 'rightToe1Pivot', 'rightToe2Pivot', 'rightToe3Pivot'],
    fallbacks: ['rightAnklePivot'] },
  leftIndexTip:  { label: '左手指尖', en: 'left fingers, left fingertips, left index tip',
    joints: [
      'leftThumbPivot', 'leftThumbMidPivot', 'leftThumbTipPivot',
      'leftIndexPivot', 'leftIndexMidPivot', 'leftIndexTipPivot',
      'leftMiddlePivot', 'leftMiddleMidPivot', 'leftMiddleTipPivot',
      'leftRingPivot', 'leftRingMidPivot', 'leftRingTipPivot',
      'leftPinkyPivot', 'leftPinkyMidPivot', 'leftPinkyTipPivot',
    ],
    fallbacks: ['leftWristPivot'] },
  rightIndexTip: { label: '右手指尖', en: 'right fingers, right fingertips, right index tip',
    joints: [
      'rightThumbPivot', 'rightThumbMidPivot', 'rightThumbTipPivot',
      'rightIndexPivot', 'rightIndexMidPivot', 'rightIndexTipPivot',
      'rightMiddlePivot', 'rightMiddleMidPivot', 'rightMiddleTipPivot',
      'rightRingPivot', 'rightRingMidPivot', 'rightRingTipPivot',
      'rightPinkyPivot', 'rightPinkyMidPivot', 'rightPinkyTipPivot',
    ],
    fallbacks: ['rightWristPivot'] },
  chestplate:  { label: '胸甲', en: 'chestplate, chest armor, armor', anchor: 'chestArmor',
    fallbacks: ['bodyPivot'] },
  belt:        { label: '腰带', en: 'belt, waist belt', anchor: 'belt',
    fallbacks: ['waistPivot'] },
  leftSleeve:  { label: '左袖', en: 'left sleeve', anchor: 'leftSleeve',
    fallbacks: ['leftShoulderPivot'] },
  rightSleeve: { label: '右袖', en: 'right sleeve', anchor: 'rightSleeve',
    fallbacks: ['rightShoulderPivot'] },
  skirtFront:  { label: '裙前摆', en: 'skirt front', anchor: 'skirtFront',
    fallbacks: ['waistPivot'] },
  skirtBack:   { label: '裙后摆', en: 'skirt back', anchor: 'skirtBack',
    fallbacks: ['waistPivot'] },
  skirtLeft:   { label: '裙左摆', en: 'skirt left', anchor: 'skirtLeft',
    fallbacks: ['waistPivot'] },
  skirtRight:  { label: '裙右摆', en: 'skirt right', anchor: 'skirtRight',
    fallbacks: ['waistPivot'] },
  cape:        { label: '披风', en: 'cape, cloak', anchor: 'cape',
    fallbacks: ['neckPivot'] },
  leftProp:    { label: '左手道具', en: 'left prop, left weapon', anchor: 'leftProp',
    fallbacks: ['leftWristPivot'] },
  rightProp:   { label: '右手道具', en: 'right prop, right weapon', anchor: 'rightProp',
    fallbacks: ['rightWristPivot'] },
};

/**
 * 锚点中英文别名 → 锚点 id（正则匹配词典的数据源）。
 * 每个 entry: { pattern: RegExp, anchor: 锚点id }。
 * 说明：这里的正则有意「宽匹配」，中文用部位单字/词，英文用词边界，
 * 供后续「小说文本提到部位 → 匹配锚点 → 选择镜头」的算法直接消费。
 */
export const ANCHOR_LEXICON = [
  // C5 扩展：细分趾/指与服装/道具最优先（必须先于泛「手/脚/身」词条，避免被吞匹配）
  { pattern: /左脚趾|左拇趾/, anchor: 'leftBigToe' },
  { pattern: /右脚趾|右拇趾/, anchor: 'rightBigToe' },
  { pattern: /左手指|左指尖|左指节/, anchor: 'leftIndexTip' },
  { pattern: /右手指|右指尖|右指节/, anchor: 'rightIndexTip' },
  { pattern: /胸甲|护胸|铠甲|盔甲|护甲/, anchor: 'chestplate' },
  { pattern: /腰带|皮带|腰封/, anchor: 'belt' },
  { pattern: /左袖/, anchor: 'leftSleeve' },
  { pattern: /右袖/, anchor: 'rightSleeve' },
  { pattern: /裙前摆|前裙摆/, anchor: 'skirtFront' },
  { pattern: /裙后摆|后裙摆/, anchor: 'skirtBack' },
  { pattern: /裙左摆/, anchor: 'skirtLeft' },
  { pattern: /裙右摆/, anchor: 'skirtRight' },
  { pattern: /披风|斗篷/, anchor: 'cape' },
  { pattern: /左手武器|左手道具|左持/, anchor: 'leftProp' },
  { pattern: /右手武器|右手道具|右持/, anchor: 'rightProp' },
  // 中文（按「越具体越靠前」排序，避免「手」被「左手/右手」误匹配）
  { pattern: /左手|左拳|左掌/, anchor: 'left_hand' },
  { pattern: /右手|右拳|右掌/, anchor: 'right_hand' },
  { pattern: /左臂|左肘/, anchor: 'left_arm' },
  { pattern: /右臂|右肘/, anchor: 'right_arm' },
  { pattern: /左腿|左膝|左脚/, anchor: 'left_leg' },
  { pattern: /右腿|右膝|右脚/, anchor: 'right_leg' },
  { pattern: /双手|两[只双手]手/, anchor: 'hands' },
  { pattern: /双脚|两[只双]脚/, anchor: 'feet' },
  // ★ 第36轮·工单L1：拳/掌 必须先于裸「头」——旧顺序「拳头」被 /头/ 抢走判成 head。
  //   「指」保留在本段，但排除「指向/指导/指挥/指示/指定/指认/指责」这类动词搭配。
  // ★ 第37轮·工单L2：泛称必须让位于具体。原写法「右拳」同时命中 right_hand 与本条 ⇒
  //   取景窗口里永远凑成「多个锚点」⇒ 歧义门把正确答案整条丢掉（实测：镜头对准他的右手 → 不注入）。
  //   加 `(?<![左右])` 后「右手/左拳/右掌」只归具体键，泛称只在没有左右侧别时生效。
  { pattern: /(?<![左右])(?:拳|掌|指(?![向导挥示定认责]))/, anchor: 'hands' },
  // 下半身/脚/腿 优先于「头」（避免「低头看脚」被「头」抢先匹配）
  // ★ 第36轮·工单L1：补规范名「下半身/下身」（旧表只有腿膝脚足踝，label 自身走不到 lower）；
  //   裸「脚」排除山/墙/桌/床（山脚是地形不是身体），裸「足」排除满足/不足/足够/足球。
  { pattern: /下半身|下身|腿|膝|(?<![山墙桌床])脚|(?<![满不充])足(?![球够迹])|踝/, anchor: 'lower' },
  { pattern: /腰|髋|臀/, anchor: 'hip' },
  // 全身/身影 优先于裸「身」（避免「全身」「身影」被 upper 抢先）
  { pattern: /全身|整个人|整个人物|人形|身影/, anchor: 'full' },
  // ★ 第36轮·工单L1：补规范名「上半身/上身」（同上，label 自身走不到 upper）。
  // ★ 第34轮·工单H：收窄宽匹配。旧写法含单字「身」「背」⇒「转身」「身边」「背景」全误命中 upper。
  //   改为只认部位实词；「身体/身子/身躯/躯干」仍覆盖整体上半身语义。
  { pattern: /上半身|上身|胸|腹|躯干|身体|身子|身躯|后背|背部|胸膛/, anchor: 'upper' },
  // 头/脸/五官 放在腿、身之后（它们更具体时优先，泛指时靠后）
  // ★ 第36轮·工单L1：删裸「目」——目标/目的/项目/目录/题目/科目/栏目/数目/节目 全是误命中；
  //   改为词组（目光/双眸/双眼/眼神/眼中）。首级归于「首」的负向断言那一行。
  { pattern: /眼|眸|目光|双眸|双眼|眼神|眼中|脸|面[孔庞]|嘴|唇|鼻|眉|表情|五官/, anchor: 'head' },
  // ★ 第36轮·工单L1：裸「头」加负向类，守镜头/开头/念头/街头/钟头/尽头/石头/木头/骨头/
  //   枕头/罐头/馒头/码头/铺头/源头/关头/年头/前头/后头/里头/外头/上头/下头。
  { pattern: /(?<![镜开念街钟尽石木骨枕馒罐码铺源关年前后里外上下])头/, anchor: 'head' },
  // 裸「首」同理：匕首（前）+ 首席/首先/首次/首都/要领/首饰/首批/首创/书页（后）。
  { pattern: /(?<!匕)首(?![席先次都要领饰批创页])/, anchor: 'head' },
  { pattern: /颈|脖/, anchor: 'neck' },
  // ★ 第34轮·工单H：`并肩` 是「并列」义而非肩部取景 ⇒ 反向断言排除。
  { pattern: /(?<!并)肩/, anchor: 'shoulder' },
  // ★ 第34轮·工单H：单字「手」会吞「手机」「帮手」⇒ 前后断言各排除常见非部位搭配。
  // ★ 第37轮·工单L2：再排除「左右」前缀——「右手」是 right_hand，不该同时算 hands。
  { pattern: /(?<![帮助身随顺就左右])手(?![机法边])/, anchor: 'hands' },
  // 英文（词边界）
  { pattern: /\bleft\s+toe[s]?\b|\bleft\s+big\s+toe\b/i, anchor: 'leftBigToe' },
  { pattern: /\bright\s+toe[s]?\b|\bright\s+big\s+toe\b/i, anchor: 'rightBigToe' },
  { pattern: /\bleft\s+finger[s]?|\bleft\s+fingertip[s]?|\bleft\s+index\s+tip\b/i, anchor: 'leftIndexTip' },
  { pattern: /\bright\s+finger[s]?|\bright\s+fingertip[s]?|\bright\s+index\s+tip\b/i, anchor: 'rightIndexTip' },
  { pattern: /\bchestplate\b|\bchest\s+armor\b|\barmou?r\b/i, anchor: 'chestplate' },
  { pattern: /\bbelt\b/i, anchor: 'belt' },
  { pattern: /\bleft\s+sleeve\b/i, anchor: 'leftSleeve' },
  { pattern: /\bright\s+sleeve\b/i, anchor: 'rightSleeve' },
  { pattern: /\bskirt\s+front\b/i, anchor: 'skirtFront' },
  { pattern: /\bskirt\s+back\b/i, anchor: 'skirtBack' },
  { pattern: /\bskirt\s+left\b/i, anchor: 'skirtLeft' },
  { pattern: /\bskirt\s+right\b/i, anchor: 'skirtRight' },
  { pattern: /\bcape\b|\bcloak\b/i, anchor: 'cape' },
  { pattern: /\bleft\s+prop\b|\bleft\s+weapon\b/i, anchor: 'leftProp' },
  { pattern: /\bright\s+prop\b|\bright\s+weapon\b/i, anchor: 'rightProp' },
  { pattern: /\bleft\s+hand\b|\bleft\s+fist\b|\bleft\s+palm\b/i, anchor: 'left_hand' },
  { pattern: /\bright\s+hand\b|\bright\s+fist\b|\bright\s+palm\b/i, anchor: 'right_hand' },
  { pattern: /\bleft\s+arm\b|\bleft\s+elbow\b/i, anchor: 'left_arm' },
  { pattern: /\bright\s+arm\b|\bright\s+elbow\b/i, anchor: 'right_arm' },
  { pattern: /\bleft\s+leg\b|\bleft\s+knee\b|\bleft\s+(?:foot|ankle)\b/i, anchor: 'left_leg' },
  { pattern: /\bright\s+leg\b|\bright\s+knee\b|\bright\s+(?:foot|ankle)\b/i, anchor: 'right_leg' },
  { pattern: /\bboth\s+feet\b|\bfeet\b/i, anchor: 'feet' },
  { pattern: /\bhead\b|\bface\b|\beye[s]?\b|\bmouth\b|\blips?\b|\bnose\b|\bear[s]?\b|\bbrow[s]?\b/i, anchor: 'head' },
  { pattern: /\bneck\b|\bthroat\b/i, anchor: 'neck' },
  { pattern: /\bshoulder[s]?\b/i, anchor: 'shoulder' },
  { pattern: /\bhand[s]?\b|\bfist\b|\bpalm\b/i, anchor: 'hands' },
  { pattern: /\blower\s+body\b|\bwaist\s+down\b|\bleg[s]?\b|\bknee[s]?\b|\bfoot\b/i, anchor: 'lower' },
  { pattern: /\bwaist\b|\bhip[s]?\b|\bpelvis\b/i, anchor: 'hip' },
  { pattern: /\btorso\b|\bchest\b|\bbust\b|\bupper\s+body\b/i, anchor: 'upper' },
  { pattern: /\bfull\s+body\b|\bwhole\s+body\b|\bfigure\b|\bperson\b|\bsilhouette\b/i, anchor: 'full' },
];

/**
 * COCO 18 点 ↔ 体素关节 ↔ 中文 三层对照表。
 * 用途：对齐「图片识别主体」（DWPose 用 COCO18）与「体素引擎骨骼」。
 * 镜头锚点以体素关节为准，此表保证从 COCO 点能定位到体素关节。
 */
export const COCO_TO_JOINT = {
  nose: 'headPivot',
  left_eye: 'headPivot', right_eye: 'headPivot',
  left_ear: 'headPivot', right_ear: 'headPivot',
  neck: 'neckPivot',
  left_shoulder: 'leftShoulderPivot', right_shoulder: 'rightShoulderPivot',
  left_elbow: 'leftForearmPivot', right_elbow: 'rightForearmPivot',
  left_wrist: 'leftWristPivot', right_wrist: 'rightWristPivot',
  left_hip: 'leftLegPivot', right_hip: 'rightLegPivot',
  left_knee: 'leftShinPivot', right_knee: 'rightShinPivot',
  left_ankle: 'leftAnklePivot', right_ankle: 'rightAnklePivot',
};

/** COCO 18 点中文名（与 dwpose_detector.py 的 COCO_KEYPOINTS 顺序一致） */
export const COCO_CN = {
  nose: '鼻', left_eye: '左眼', right_eye: '右眼', left_ear: '左耳', right_ear: '右耳',
  neck: '颈', left_shoulder: '左肩', right_shoulder: '右肩',
  left_elbow: '左肘', right_elbow: '右肘', left_wrist: '左腕', right_wrist: '右腕',
  left_hip: '左髋', right_hip: '右髋', left_knee: '左膝', right_knee: '右膝',
  left_ankle: '左踝', right_ankle: '右踝',
};

/**
 * 从文本中匹配到锚点 id（不依赖 LLM，纯正则）。
 * @param {string} text 小说/剧本文本（或描述片段）
 * @returns {string|null} 命中的锚点 id；未命中返回 null
 */
export function matchAnchorFromText(text) {
  if (!text) return null;
  for (const entry of ANCHOR_LEXICON) {
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
}

// ============================================================
// 取景指令（framing cue）→ 锚点：作用域 + 具体优先
// ============================================================
// ★ 第37轮·工单L2。为什么需要单独一个函数：
//   ① 作用域：旧实现「整句扫表」⇒「镜头特写他的眼睛，握紧右拳」把**动作**里的
//      「右拳」也算成取景对象，凑成多锚点 ⇒ 歧义门把正确的 head 整条丢掉（实测）。
//      取景是镜头对准谁，作用域应是**指令的宾语**：从指令词末尾到最近标点为止。
//   ② 具体优先：`hands` 的泛称正则 `拳|掌|指` 会落在 `right_hand` 的「右拳」里面。
//      两者同时命中 ⇒ 同一条被算两次 ⇒ 又触发歧义门。
//      判据用**区间包含**（泛称片段被具体片段包住且更短 ⇒ 丢弃泛称），不写死配对表，
//      这样新增锚点不必改这里。

/** 取景指令词（长的在前，保证「镜头对准」不被「对准」抢走）。 */
export const FRAMING_CUE_RE = /大特写|极特写|特写|中近景|近景|镜头对准|对准|聚焦|推向|怼脸/g;

/** 宾语窗口的终止符与长度上限（12 字够「他的左手掌心」这种长修饰，又不会跨到下一句动作）。 */
const CUE_WINDOW_STOP = /[，,。！？；;、\n]/;
const CUE_WINDOW_MAX = 12;

/**
 * 从一段文本里解析「取景指令所指的部位锚点」。
 *
 * 规则：对每个取景指令，取其后到最近标点（≤12 字）的窗口，只在窗口内扫 ANCHOR_LEXICON；
 * 同一窗口内若有锚点片段被另一更长的锚点片段**区间包含**，丢弃被包含者（泛称让位于具体）。
 * 无取景指令 ⇒ 返回空数组（不猜）。
 *
 * @param {string} text 小说/故事/分镜描述片段
 * @returns {string[]} 锚点 id 数组（去重、按出现顺序）；无取景指令或无部位词返回 []
 */
export function resolveAnchorsInFramingCue(text) {
  const s = String(text || '');
  if (!s) return [];
  const out = [];
  const push = (id) => { if (id && !out.includes(id)) out.push(id); };
  FRAMING_CUE_RE.lastIndex = 0;
  let m;
  while ((m = FRAMING_CUE_RE.exec(s)) !== null) {
    const start = m.index + m[0].length;
    let end = Math.min(s.length, start + CUE_WINDOW_MAX);
    for (let i = start; i < end; i++) {
      if (CUE_WINDOW_STOP.test(s[i])) { end = i; break; }
    }
    const win = s.slice(start, end);
    if (!win.trim()) continue;
    const hits = [];
    for (const entry of ANCHOR_LEXICON) {
      // 去掉 g 位：词典正则有状态，复用会让 lastIndex 残留（历史踩过的坑）
      const re = new RegExp(entry.pattern.source, entry.pattern.flags.replace('g', ''));
      const mm = re.exec(win);
      if (mm) hits.push({ anchor: entry.anchor, start: mm.index, end: mm.index + mm[0].length });
    }
    for (const a of hits) {
      const covered = hits.some(b => b !== a
        && b.start <= a.start && b.end >= a.end
        && (b.end - b.start) > (a.end - a.start));
      if (!covered) push(a.anchor);
    }
  }
  return out;
}

/**
 * 解析体素角色的锚点世界坐标（复用脚底接地已验证的 getWorldPosition 能力）。
 * @param {object} char 体素角色实例（含各关节 pivot + group）
 * @param {string} anchorId 锚点 id（ANCHOR_GROUPS 的 key）
 * @returns {{x:number,y:number,z:number}|null} 锚点世界坐标中心；关节缺失时回退 group 位置
 */
export function resolveAnchorWorldPosition(char, anchorId) {
  const group = ANCHOR_GROUPS[anchorId];
  if (!group) return null;
  if (char.group && typeof char.group.updateMatrixWorld === 'function') {
    char.group.updateMatrixWorld(true);
  }
  const pickPivot = (name) => {
    if (!char || !name) return null;
    const p = char[name];
    return (p && typeof p.getWorldPosition === 'function') ? p : null;
  };
  // 候选 pivot 按优先级收集：细分/核心 joints → 服装/道具 anchorPivot → 邻近核心关节回退。
  const candidates = [];
  (group.joints || []).forEach(n => { const p = pickPivot(n); if (p) candidates.push(p); });
  if (group.anchor) {
    const ap = char.anchorPivots && char.anchorPivots[group.anchor];
    const anchorPivot = (ap && ap.pivot) || pickPivot(group.anchor + 'Pivot');
    if (anchorPivot && typeof anchorPivot.getWorldPosition === 'function') candidates.push(anchorPivot);
  }
  (group.fallbacks || []).forEach(n => { const p = pickPivot(n); if (p) candidates.push(p); });

  const pts = [];
  for (const pivot of candidates) {
    // 用 pivot 自身的向量类型构造目标（引擎内是 THREE.Vector3）
    const target = pivot.position.clone ? pivot.position.clone() : null;
    if (target) {
      pivot.getWorldPosition(target);
      pts.push(target);
    }
  }
  if (pts.length === 0) {
    if (char.group && char.group.position) {
      return { x: char.group.position.x, y: char.group.position.y, z: char.group.position.z };
    }
    return null;
  }
  let x = 0, y = 0, z = 0;
  for (const p of pts) { x += p.x; y += p.y; z += p.z; }
  return { x: x / pts.length, y: y / pts.length, z: z / pts.length };
}

/**
 * 锚点 → 默认景别映射：每个部位锚点最「自然」的景别（符合人体/电影常识）。
 * 例如「头」→ 特写、「手」→ 大特写(细节)、「全身」→ 远景。
 * 供「文本提到部位 → 锚点 → 选景别」的自动推导（不依赖 LLM）。
 */
export const ANCHOR_DEFAULT_SHOT = {
  full: 'WIDE',
  upper: 'MEDIUM',
  lower: 'MEDIUM_WIDE',
  head: 'CLOSE_UP',
  neck: 'CLOSE_UP',
  shoulder: 'MEDIUM_CLOSE_UP',
  left_hand: 'EXTREME_CLOSE_UP',
  right_hand: 'EXTREME_CLOSE_UP',
  hands: 'CLOSE_UP',
  left_arm: 'CLOSE_UP',
  right_arm: 'CLOSE_UP',
  left_leg: 'MEDIUM',
  right_leg: 'MEDIUM',
  hip: 'MEDIUM',
  feet: 'MEDIUM_WIDE',
  // C5 扩展锚点默认景别
  leftBigToe: 'EXTREME_CLOSE_UP', rightBigToe: 'EXTREME_CLOSE_UP',
  leftIndexTip: 'EXTREME_CLOSE_UP', rightIndexTip: 'EXTREME_CLOSE_UP',
  chestplate: 'MEDIUM_CLOSE_UP', belt: 'MEDIUM',
  leftSleeve: 'MEDIUM_CLOSE_UP', rightSleeve: 'MEDIUM_CLOSE_UP',
  skirtFront: 'MEDIUM', skirtBack: 'MEDIUM', skirtLeft: 'MEDIUM', skirtRight: 'MEDIUM',
  cape: 'MEDIUM_WIDE',
  leftProp: 'EXTREME_CLOSE_UP', rightProp: 'EXTREME_CLOSE_UP',
};

// ============================================================================
// 【第78轮】景别 → 注视高度（距脚底，世界格）
// ----------------------------------------------------------------------------
// 病灶：`cinematic-analyzer.js` 的 `_calculateLookAtPosition` 对所有景别一律返回
// `subject.y + V4_BODY.MID_ABOVE_FEET`（0.97，全身中心）。结果：特写看腰、过肩看
// 对方的身子而不是脸。用户看到的「镜头只冲身子」有一半出自这里。
//
// 本表是「正查」的真源。`ANCHOR_DEFAULT_SHOT`（上文）是「反查」的近似——它把
// 锚点映射到景别，反过来推高度时同一个景别会对应多个锚点（head 与 neck 都是
// CLOSE_UP，但高度不同）。两者冲突时以本表为准。
//
// 取值全部由 V4_BODY 派生，不写裸小数：0.97 是全身中心，1.68 是眼高，
// 中间三档按比例插值。改人体常量时本表自动跟随。
// ============================================================================
const LOOK_MID = V4_BODY.MID_ABOVE_FEET;      // 0.97
const LOOK_EYE = V4_BODY.EYE_ABOVE_FEET;      // 1.68
/** 按「中点→眼高」的比例插值，保留两位小数。r=0 是身高中点，r=1 是眼高。 */
const lookAtRatio = (r) => Math.round((LOOK_MID + (LOOK_EYE - LOOK_MID) * r) * 100) / 100;

export const SHOT_LOOK_HEIGHT = Object.freeze({
  EXTREME_WIDE:      LOOK_MID,          // 0.97 身高中点（看清环境与站位）
  WIDE:              LOOK_MID,          // 0.97 身高中点
  MEDIUM_WIDE:       lookAtRatio(0.18), // 1.10 胸口偏上（两人关系镜）
  MEDIUM:            lookAtRatio(0.46), // 1.30 胸口上（常规对话）
  MEDIUM_CLOSE_UP:   lookAtRatio(0.82), // 1.55 颈部（胸顶以上、下巴以下）
  CHEST_CLOSE:       lookAtRatio(0.82), // 1.55 同中近景
  CLOSE_UP:          LOOK_EYE,          // 1.68 眼高（特写看脸）
  EXTREME_CLOSE_UP:  LOOK_EYE,          // 1.68 眼高
  OVER_SHOULDER:     LOOK_EYE,          // 1.68 眼高。看对手的脸，不看身子
  OTS_CLOSE:         LOOK_EYE,          // 1.68 过肩近景同过肩：看脸（第86轮拆分）
  OTS_WIDE:          LOOK_MID,          // 0.97 过肩全景看全身站位（第86轮拆分）
  LOW_ANGLE:         LOOK_EYE,          // 1.68
  HIGH_ANGLE:        LOOK_EYE,          // 1.68
  BIRD_EYE:          LOOK_MID,          // 0.97 俯视看站位
  POV:               LOOK_EYE,          // 1.68 主观视点即眼睛位置
  MACRO:             LOOK_EYE,          // 1.68
  PROFILE:           LOOK_EYE,          // 1.68
  INSERT:            lookAtRatio(0.46), // 1.30 插入镜按中景档
});

// ============================================================================
// 【第101轮 W1】景别 → 默认部位锚点（反查唯一真源）
// ----------------------------------------------------------------------------
// 病灶：第33轮后执行层已支持 `anchor=`（景别定距离、锚点定看向），但生成端只有
//   「分镜描述命中部位词」才写 anchor，普通镜头行 0 条 anchor ⇒ 镜头只能按
//   SHOT_LOOK_HEIGHT 的「高度」近似取景，锚点交接链在第 1 站就断了。
// 本表 = 「该景别自然看向哪个部位」的单一真源（键集 = SHOT_DISTANCE 18 键）：
//   取值与 SHOT_LOOK_HEIGHT 数值同义（full≈LOOK_MID 0.97 / upper≈1.1~1.55 / head=LOOK_EYE 1.68），
//   因此给缺省锚点补 `anchor=` 不改变任何既有构图数值，只把「看向谁的身体」显式写进宏。
//   · WIDE/EXTREME_WIDE/BIRD_EYE/OTS_WIDE → full （全身/站位/环境关系）
//   · MEDIUM/…/INSERT → upper （胸上/头肩/常规对话）
//   · CLOSE_UP/EXTREME_CLOSE_UP/OVER_SHOULDER/OTS_CLOSE/POV/MACRO/PROFILE/LOW_ANGLE/HIGH_ANGLE → head
// 消费方：translation-agent._inferCinematicCamera（缺省落宏）、_nid-group.applyDefaultAnchors
//   （文本兜底）、combo 配方 lane.anchor（显式声明，不依赖本表）。
// ============================================================================
export const SHOT_DEFAULT_ANCHOR = Object.freeze({
  EXTREME_WIDE: 'full',
  WIDE: 'full',
  MEDIUM_WIDE: 'upper',
  MEDIUM: 'upper',
  MEDIUM_CLOSE_UP: 'upper',
  CHEST_CLOSE: 'upper',
  CLOSE_UP: 'head',
  EXTREME_CLOSE_UP: 'head',
  OVER_SHOULDER: 'head',
  OTS_CLOSE: 'head',
  OTS_WIDE: 'full',
  LOW_ANGLE: 'head',
  HIGH_ANGLE: 'head',
  BIRD_EYE: 'full',
  POV: 'head',
  MACRO: 'head',
  PROFILE: 'head',
  INSERT: 'upper',
});

/**
 * 景别（任意口径：大写键/小写宏值/别名/中文）→ 默认锚点 id（小写，∈ ANCHOR_GROUPS 键）。
 * 未识别景别返回 null（不猜）。
 * @param {string} shotType
 * @returns {string|null}
 */
export function defaultAnchorForShot(shotType) {
  if (shotType == null || shotType === '') return null;
  const raw = String(shotType);
  const key = SHOT_DISTANCE[raw] ? raw : normalizeShotKeyByTables(raw);
  if (!key) return null;
  return SHOT_DEFAULT_ANCHOR[key] || null;
}

/**
 * 文本 → 镜头选择的算法入口（零 LLM）：
 * 1. 用 ANCHOR_LEXICON 正则匹配文本命中的锚点
 * 2. 用 ANCHOR_DEFAULT_SHOT 映射到默认景别
 * 3. 返回 { anchor, shotType } 供上层生成宏语言 `[镜头]` 段落
 * @param {string} text 小说/剧本片段
 * @returns {{anchor:string|null, shotType:string|null, matched:boolean}}
 */
export function deriveShotFromText(text) {
  const anchor = matchAnchorFromText(text);
  if (!anchor) return { anchor: null, shotType: null, matched: false };
  return { anchor, shotType: ANCHOR_DEFAULT_SHOT[anchor] || 'MEDIUM', matched: true };
}

// ============================================================================
// 7. 独立拍摄手法线（Camera Rig Actions）—— 第三条线
// ============================================================================
// 对标 three-story-controls 的 CameraRig：把「不绑定人物片段的运镜动作」抽象为
// 独立于「人物动作锚点」的标准动作库。这些是引擎的中间过程（拍摄手法本身），
// 与「人物片段锚点线」区分开，是可复用的运镜积木。
//
// 命名对齐电影术语 + three-story-controls 的 CameraAction：
//   Pan(摇) / Tilt(俯仰) / Roll(滚转) / Pedestal(升降) / Truck(横移)
//   Dolly(推拉) / Zoom(变焦) / Push(推近) / Pull(拉远) / Arc(弧线)
// 每个动作都落到 CameraController 已有的执行器（moveTo/orbit/...），零新执行器。

/**
 * 运镜动作库：key = 动作 id（宏语言/UI 用），映射到 CameraController 的调用参数。
 * @property {string} label 中文名
 * @property {string} en 英文名（正则匹配用）
 * @property {string} note 说明（供 UI/文档）
 * @property {string} family **语义第一声明**（运动学家族，与 RIG_V2 三分量通道一一对应）
 *
 * ── 第107轮：executor 字段已退役（纯死字段清理，零运行时影响）────────────
 * 本轮核实证据：全仓 grep `\.executor|\[.executor.\]|executor\s*=` → **零消费点**。
 *   实际执行由 cinematic.js 的 `camera_rig` 事件处理器按 **rig id** 分发，
 *   从不读 executor。故 29 处 `executor: 'xxx'` 字段已全部删除。
 *
 * 【历史记录 · 保留以便追溯「为什么曾经有它」——第104轮修正】
 *   executor 曾是「概念错误」的载体：pan_left/pan_right/whip_pan 声明 executor='orbit'，
 *   而 cameraCtrl.orbit 的角增量恒为 2π（整圈），导致三个**摇镜实际都转了整整一圈**——
 *   即「摇镜从未真正实现过」。tilt_up/down 声明 'moveTo'（升/降机位）同样是错的概念：
 *   仰摇/俯摇转的是**镜头朝向**，不是机位高度。
 *
 *   根因不在角度数值，在**数据模型把两类运动混为一谈**：
 *     摇（pan/tilt）    = 三脚架不动，转的是**镜头朝向**（orient 通道）
 *     移/环/升（dolly/truck/arc/pedestal）= 改的是**机位位置**（pos 通道）
 *
 *   解法：新增 `family` 作为**语义第一声明**（正解），真实求值走 RIG_V2 三分量模型
 *   （rigTrajectoryV2：pos / orient / fov 正交），family 与之一一对应。
 *   ——「声明即真理」；且声明完必须机器校验（verify-rig-family104.mjs，29 断言）。
 *   本轮 executor 退役是这条线索的**终点**：family 成为唯一声明。
 *
 * family 取值与通道：
 *   'pan'/'tilt'     → 只动 orient（机位不动，三脚架固定转头）
 *   'focus'/'zoom'   → 只动 fov（机位不动）
 *   'truck'/'dolly'/'pedestal'/'crane' → 只动 pos（朝向锁主体）
 *   'orbit'/'spiral' → 动 pos（公转）(+ spiral 叠加 pos.y)
 *   'dolly_zoom'     → 复合：pos 与 fov 反向同时动（希区柯克变焦）
 *   'roll'           → 动 roll 通道（CameraController.setRoll）
 *
 * 【守护】family 不得与 at(s) 实际运动脱节。校验见
 *   镜头算法/03-原型验证/verify-rig-family104.mjs
 *   —— 「声明即真理」的反面是「声明即谎言」，必须有机器校验兜底。
 * =========================================================================
 */
export const CAMERA_RIG_ACTIONS = {
  // —— 摇镜家族：机位不动，转朝向（family='pan'/'tilt'，见下节语义家族说明）——
  pan_left:   { label: '左摇',   en: 'pan left',  family: 'pan',   note: '机位不动，镜头水平左摇' },
  pan_right:  { label: '右摇',   en: 'pan right', family: 'pan',   note: '机位不动，镜头水平右摇' },
  tilt_up:    { label: '仰摇',   en: 'tilt up',   family: 'tilt',  note: '机位不动，镜头垂直上仰' },
  tilt_down:  { label: '俯摇',   en: 'tilt down', family: 'tilt',  note: '机位不动，镜头垂直下俯' },
  pedestal_up:   { label: '升',  en: 'pedestal up / crane up', family: 'pedestal', note: '整机垂直上升' },
  pedestal_down: { label: '降',  en: 'pedestal down / crane down', family: 'pedestal', note: '整机垂直下降' },
  truck_left:  { label: '左移',  en: 'truck left', family: 'truck', note: '整机沿视线切向左平移' },
  truck_right: { label: '右移',  en: 'truck right', family: 'truck', note: '整机沿视线切向右平移' },
  dolly_in:   { label: '推',     en: 'dolly in / push in', family: 'dolly', note: '向前推近' },
  dolly_out:  { label: '拉',     en: 'dolly out / pull out', family: 'dolly', note: '向后拉远' },
  zoom_in:    { label: '变焦推', en: 'zoom in',  family: 'zoom', note: '机位不动，收窄视野（FOV 变窄）' },
  zoom_out:   { label: '变焦拉', en: 'zoom out', family: 'zoom', note: '机位不动，放宽视野（FOV 变宽）' },
  arc:        { label: '弧线',   en: 'arc / 360 shot', family: 'orbit', note: '机位绕主体弧线环绕' },
  spiral_up:  { label: '螺旋升', en: 'spiral up', family: 'spiral', note: '机位绕主体螺旋上升环绕' },
  // 【第104轮修正】dolly_zoom 原声明 family='zoom' 是错的：希区柯克变焦是
  // 「推轨 + 变焦反向」的**复合**运镜（机位确实在移动，实测 pos 位移 3.394 格），
  // 归入 zoom 家族会与「机位不动」的语义承诺矛盾。故独立成族。
  dolly_zoom: { label: '希区柯克', en: 'dolly zoom / zolly / vertigo', family: 'dolly_zoom', note: '推轨+变焦反向（复合运动：机位推近同时FOV拉宽，背景剧变）' },
  // —— 增补特殊运镜（对标 Motion Prompt Library / Cinematography Shot Language 的 movement）——
  whip_pan:   { label: '甩摇',   en: 'whip pan / swish pan', family: 'pan', note: '机位不动，极快横摇转场（主体甩出画面），带运动模糊感' },
  rack_focus: { label: '移焦',   en: 'rack focus / focus pull', family: 'focus', note: '机位不动，焦点在两个主体间转移（FOV 通道，体素引擎无后处理景深）' },
  crane_up:   { label: '升降机升', en: 'crane up / jib up', family: 'crane', note: '升降机大幅垂直上升，交代尺度' },
  reveal:     { label: '揭示',   en: 'reveal shot', family: 'dolly', note: '由遮挡处拉远升高，揭示环境与主体' },
  // 第41轮已补 roll 通道（CameraController.setRoll → rotation.z），荷兰角现为真翻滚。
  dutch_tilt: { label: '斜角',   en: 'dutch angle / dutch tilt', family: 'roll', note: '绕视线轴翻滚（真实 roll 通道）' },
};

/**
 * 运镜动作词典 → 动作 id（第275轮 L2map · 单一事实源引用）
 * ─────────────────────────────────────────────────────────────────────────────
 * 原 CAMERA_RIG_LEXICON（20 条正则独立表）与 shot-lexicon.js 的 RIG_LEXICON 词池
 * 构成「两表错配」：同一运动类型两边映射到不同 rig key（P268 实测键冲突 10 处，
 * 如「升镜头」→ 本表 pedestal_up vs 权威表 crane_up）。根治 = 拆掉第二张表，
 * 本处只**调用**单一事实源（手册 P2 原则：单源是调用，不是再写一份）：
 *
 *   matchRigKey = matchRigByText（RIG_LEXICON 词池，长词优先）
 *               ?? matchRigSupplement（词池未收录词形：英文术语/未登记俗称）
 *
 * 映射数据与匹配纪律全部在 shot-lexicon.js；本文件不再维护任何「词 → key」对照数据。
 * @param {string} text
 * @returns {string|null} 运镜动作 id
 */
export function matchCameraRigFromText(text) {
  return matchRigKey(text);
}

// ============================================================================
// 8. 汇流机制（Convergence）—— 多人物接近 → 区域全景特写
// ============================================================================
// 预留功能：多条人物轨道（每人一条既定路线）在空间上接近到「可动态设置的半径」内时，
// 自动判定为「汇流点」，镜头切换为「区域全景特写」——镜头范围绑定人物群体的包围盒
// （对标 Unity Cinemachine 的 TargetGroup / Group Composer）。
//
// 与「单人锚点」的区别：锚点线拍的是「一个人物的部位」，汇流拍的是「多个人物的区域」。
// 本质仍是引擎的一部分，只是把「群体包围盒」当作一个更大的锚点。

/**
 * 计算多人物群体的包围盒（用于汇流镜头的「区域」）。
 * @param {Array<{x:number,y:number,z:number}>} positions 各人物位置
 * @param {Array<number>|null} [weights=null] 【第80轮·新增】各人物的权重（Cinemachine
 *   Target Group 的 Weight 同义）。取值由调用方决定，本函数只建通路。
 *   ★ 有效性口径：null / undefined / 长度与 positions 不符 / 含非有限值（NaN、±Infinity）
 *     ⇒ 一律视为「未传」，返回值与改前逐字段相同（不含 weightedCenter 键）。
 *   ★ 权重只影响 weightedCenter（加权平均，y 同样加权）；center / size / radius
 *     三项永不因权重改写——取景半径必须覆盖全体，缩半径会裁切人物（工单 §2 D1.4）。
 * @returns {{center:{x,y,z}, size:{x,y,z}, radius:number, weightedCenter?:{x,y,z}}|null}
 */
export function computeGroupBounds(positions, weights = null) {
  if (!positions || positions.length === 0) return null;
  if (positions.length === 1) {
    const base = { center: { ...positions[0] }, size: { x: 0, y: 0, z: 0 }, radius: 0 };
    // 第80轮：单角色 + 有效权重 ⇒ weightedCenter = 该角色位置（工单 §3 C3）。
    if (Array.isArray(weights) && weights.length === 1 && Number.isFinite(weights[0])) {
      base.weightedCenter = { ...positions[0] };
    }
    return base;
  }
  // 权重有效性闸门：任一不满足 ⇒ 整体视为未传（工单 §3 C1/C2：逐字段回落 null 行为）
  const wOk = Array.isArray(weights)
    && weights.length === positions.length
    && weights.every(w => Number.isFinite(w));
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of positions) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
  const radius = Math.hypot(size.x, size.z) / 2;
  if (!wOk) return { center, size, radius };
  // 加权平均（x/y/z 同式，y 也用加权——工单 §2 D1.5）
  let sw = 0, sx = 0, sy = 0, sz = 0;
  for (let i = 0; i < positions.length; i++) {
    const w = weights[i];
    sw += w;
    sx += positions[i].x * w;
    sy += positions[i].y * w;
    sz += positions[i].z * w;
  }
  const weightedCenter = { x: sx / sw, y: sy / sw, z: sz / sw };
  return { center, size, radius, weightedCenter };
}

// ============================================================================
// 【FA-03】汇流半径缺省 —— 全链路唯一事实源（第275轮方法论审计·D-10 根治）
// ----------------------------------------------------------------------------
// 背景：缺省值此前以内联字面量散布在 8 处（html 预览/画圈/标签/范围带、
//   cut-player.js 判定、macro-system.js 事件构造、cinematic.js 执行层、
//   本文件 detectConvergence 形参），且写法分 `!= null ? : 8` 与
//   `!== undefined ? : 8` 两种口径、标签处更是残留旧缺省 6
//   ⇒ 用户看到「半径 6」实际范围 8 格（D-10/FA-03 标签失真）。
// 修法：缺省值只在下面 CONVERGE_RADIUS_DEFAULT 写一次；各写点一律
//   「调用」resolveConvergeRadius（player.convergeRadius 是它的薄委托），
//   不许再内联 `?: 8` / `?: 6`（手册 P2 原则：单源是调用，不是再写一份）。
// 口径统一：显式给出（含 0）即尊重；null 与 undefined 同视为「未设」→ 缺省。
//   （null 视为未设与 P247-flow P8 的 `radius = null` 制造缺省、macro-system
//     P32「0 合法」注释的 `!== undefined && !== null` 口径一致；旧 macro-system
//     /cinematic.js 的 `!== undefined` 会把 null 透传成「永不汇流」，一并收编。）
// ============================================================================

/** 汇流半径缺省值（格）。全链路唯一一处缺省数字，其余位置必须调用而非复制。 */
export const CONVERGE_RADIUS_DEFAULT = 8;

/**
 * 解析汇流镜头的有效半径（格）——读侧唯一事实源。
 * @param {{radius?: number|null}|null|undefined} cam 汇流镜头定义（camera_converge
 *   动作、cameraTrack 的 converge/group 节点、宏行 cam 对象等，凡带可选 radius 字段者）
 * @returns {number} 显式 radius（含 0）原样返回；null/undefined/缺字段 → CONVERGE_RADIUS_DEFAULT
 */
export function resolveConvergeRadius(cam) {
  const r = (cam == null) ? undefined : cam.radius;
  return (r === undefined || r === null || !Number.isFinite(r) || r < 0) ? CONVERGE_RADIUS_DEFAULT : r;   // 【第292轮】NaN/负数兜底
}

/**
 * 判定多人物是否「汇流」（是否都进入某个半径内）。
 * @param {Array<{x,y,z}>} positions 各人物位置
 * @param {number} convergeRadius 汇流半径（可动态设置）
 * @param {Array<number>|null} [weights=null] 【第88轮·接线】透传给 computeGroupBounds 的
 *   人物权重（执行层取景链专用）。null ⇒ bounds 不含 weightedCenter，与改前逐字段相同。
 *   判定语义（converged/radius）永不因权重改写——半径必须覆盖全体。
 * @returns {{converged:boolean, bounds:object|null}}
 */
export function detectConvergence(positions, convergeRadius = CONVERGE_RADIUS_DEFAULT, weights = null) {
  const bounds = computeGroupBounds(positions, weights);
  if (!bounds || bounds.radius === 0) return { converged: false, bounds };
  return { converged: bounds.radius <= convergeRadius, bounds };
}

/**
 * 汇流取景的「竖直半角余割」系数K = 1 / sin(竖直半角)。
 *
 * 【推导】把半径R 的人群（各向同性，地面圆盘 + 身高）包成半径 R 的**包围球**，
 * 球心 = group center。相机 P=(c.x, c.y+4, c.z+dist)，球心C=(c.x,c.y,c.z)，
 *   ⇒ 相机到球心距离 D = sqrt(4² + dist²) = sqrt(16 + dist²)。
 * 球的角半径 = asin(R / D)。要求「球完整落入视野」：
 *   asin(R/D) <= v  ⇒  R/D <= sin v  ⇒  D >= R / sin v
 *   ⇒  16 + dist² >= (R/sin v)²  ⇒  dist >= sqrt( (R/sin v)² − 16 )
 * 而 sqrt(x − 16) <= sqrt(x)，故 dist = R / sin(v) 是**充分保守**的上界。
 *
 * 【为什么与 aspect 无关 —— 这是本系数成立的真正理由】
 * 包围球是各向同性的，条件 asin(R/D) <= v 只用到**竖直**半角 v = fov/2，
 * 对水平方向天然留有余量（水平半角 = atan(tan v × aspect) >= v）。
 * ⇒ K 与 aspect 无关，**不依赖「哪个轴是紧约束」这个易错前提**。
 * （实测：R>= 12 时水平轴反而先满，若按「竖直是紧约束」反推 K 会偏小；见F11-report。）
 *
 * 【与现状 2.2 的关系】2.2 / (1/sin 27.5°) = 1.0158，即现状常数只比本系数宽裕 1.58%
 * —— 反证原作者用的就是「竖直球解 + 一点安全余量」。
 *
 * 【实现注记·必须惰性求值】DEFAULT_FOV 声明在本段之后（:1656），模块顶层 const
 * 无提升，若在此处直接 `1/Math.sin(DEFAULT_FOV/2)` 会在 import 时抛 TDZ 错误。
 * 故改为惰性函数，首次调用时才读取 DEFAULT_FOV。
 */
function convergeK() {
  return 1 / Math.sin((DEFAULT_FOV / 2) * Math.PI / 180); // = 2.165681
}

/**
 * 汇流 → 区域全景特写镜头位姿。
 * 镜头距离由群体包围盒半径决定（越大越远，保证全体入画），机位略高俯视群体。
 * @param {object} bounds computeGroupBounds 的返回值
 * @param {number} heightBias 额外高度偏移
 * @param {number|null} frameRadius 【第F11轮·新增】用户设的「汇流半径」（可空）。
 *   非空时与 bounds.radius 做**平方和软max** 后取景 —— 于是用户半径真正影响画面。
 *   为空 / 非有限值时**逐位保持变更前行为** `Math.max(8, bounds.radius * 2.2)`。
 * @returns {{pos:[number,number,number], lookAt:[number,number,number]}}
 */
export function convergeShotPose(bounds, heightBias = 0, frameRadius = null) {
  const c = bounds.center;
  let dist;
  if (frameRadius === null || frameRadius === undefined || !Number.isFinite(frameRadius)) {
    // —— 未传 radius：保持变更前公式**逐位一致**（回归硬要求，勿改）——
    dist = Math.max(8, bounds.radius * 2.2);  // 距离随群体大小自适应
  } else {
    // —— 传入 radius：软max 后按包围球解取景 ——
    // 平方和软max（C¹ 连续，无导数折断；且恒 >= max(a,b) ⇒ 永不裁切群体）：
    //   smax(a,b) = ½(a + b + √((a−b)² + t²))，t=2 给出约 2格的过渡宽度。
    // 对角线上 smax(a,a) = a + t/2 = a + 1，是C¹ 化必须付出的偏置（无法既
    // 贴合 max 又保持 C¹）。相对滑块 step=1 / 区间 1..20，t=2 即约 2 档过渡。
    const b = bounds.radius;
    const t = 2;
    const R = 0.5 * (b + frameRadius + Math.sqrt((frameRadius - b) * (frameRadius - b) + t * t));
    dist = Math.max(8, R * convergeK());
  }
  const h = c.y + 4 + heightBias;
  // ★ 第80轮：注视点 x/z 改用 weightedCenter（computeGroupBounds 加权平均产物）。
  //   权重用于**主次**——人群里主角该被看着——不用于**裁切**：机位 x/z 仍取群体
  //   几何中心 c（机位在群体中心正前方，不跟权重偏），距离/半径算法完全不动。
  //   bounds 未带 weightedCenter（调用方没传权重）时回落 c ⇒ 全局行为零变化。
  const focus = bounds.weightedCenter || c;
  return {
    pos: [c.x, h, c.z + dist],
    // ★ 第78轮：注视点从写死的 `c.y + 1` 改为按景别取。汇流按中远景（MEDIUM_WIDE）计。
    //   `c.y + 1` 是「身子上方一格」，不是任何景别的高度定义；换成查表后与单镜同一真源。
    lookAt: [focus.x, c.y + SHOT_LOOK_HEIGHT.MEDIUM_WIDE, focus.z],
  };
}

// ============================================================================
// 9. 器械 / 承托（Camera Support）—— 新增分类
// ============================================================================
// 参照：Cinematography Shot Language（Seedance 2.0 references）的 "Camera support"
// 字段：locked-off, handheld, slider, dolly, crane, drone, gimbal, virtual product table。
// 本引擎此前**完全没有**该维度，只有「运镜动作」（怎么动），没有「用什么器械承托」（运动质感）。
// 与运镜动作的区别：运镜动作描述轨迹（推/拉/摇），器械描述质感与约束（固定/手持感/空中/稳定）。
//
// 全部映射到 CameraController **已有**执行器（stop/moveTo/follow），零新执行器。

/**
 * 器械（承托方式）字典：key = 器械 id（宏语言 support= 用）。
 * @property {string} label 中文名
 * @property {string} en 英文名（正则匹配用）
 * @property {string} note 用法说明
 *
 * 【第107轮修正】原 JSDoc 里的 `@property executor` 是从 CAMERA_RIG_ACTIONS
 *   复制粘贴过来的**陈旧注释** —— 本表（CAMERA_SUPPORT 器械表）从来没有 executor 字段。
 *   executor 已于第107轮从 CAMERA_RIG_ACTIONS 退役；此处一并清理，避免误导。
 */
export const CAMERA_SUPPORT = {
  locked_off: { label: '固定机位', en: 'locked-off / locked off / static',
    note: '锁死零抖动：对白/口型/字幕/特效锚点' },
  handheld:   { label: '手持',     en: 'handheld / hand-held',
    note: '每帧高频抖动：临场感与紧张感' },
  // 【第48轮·补足】以下 5 项是 `CLI手册/03a-气泡文案全表.md:143-152` 器械全表已定义、
  //   本表此前**漏实现**的键。SUPPORT_LEXICON（:1621-1628）一直把它们 anchor 出来，
  //   但本表无定义 ⇒ getSupportDef 返回 null ⇒ 匹配到的器械静默丢失；
  //   其中 `drone` 更被 story_to_storyboard.js:57 直接取 .label ⇒ 故事含
  //   「登场/到达/出现/走近/发现/现身/闯入」任一词即抛 TypeError，1→2 与 1→3 两条路径一起崩。
  //   此处按契约顺序补齐，label 取契约「中文名」列，note 取契约「中文气泡」列（去英文）。
  //   刻意不动 gimbal 的既有 label「稳定器质感」：它已进入既有产物文本，改字即产物漂移，
  //   与契约「稳定器」的差异另记遗留项，不在本处一并改。
  slider:     { label: '滑轨',     en: 'slider',
    note: '相机沿垂直视线方向横移约 2 格，主体留在画面里' },
  dolly:      { label: '推轨',     en: 'dolly track / track dolly',
    note: '相机沿光轴向主体推近约 1.5 格，景别微推近' },
  crane:      { label: '升降机',   en: 'crane / jib',
    note: '机位向上抬升约 10 格并俯视，交代空间尺度' },
  drone:      { label: '无人机',   en: 'drone / aerial',
    note: '机位抬到约 18 格高空，俯瞰全场' },
  gimbal:     { label: '稳定器质感', en: 'gimbal / steadicam feel',
    note: '极轻微微动：稳定器平滑呼吸感' },
  fpv:        { label: '第一视角', en: 'FPV / first person / pov rig',
    note: '贴身第一人称跟随主体，像长在角色身上' },
};

/**
 * 器械中英文词典 → 器械 id（正则匹配）。
 * 顺序纪律：特化词前置（「手持」需先于「持」类泛词；「无人机」先于「机」）。
 */
export const SUPPORT_LEXICON = [
  { pattern: /固定机位|锁死|静止机位|locked[\s-]?off|static\s+shot/i, anchor: 'locked_off' },
  { pattern: /手持|肩扛|hand[\s-]?held/i, anchor: 'handheld' },
  { pattern: /滑轨|轨道平移|slider/i, anchor: 'slider' },
  { pattern: /推轨|轨道推|dolly\s+track|track\s+dolly/i, anchor: 'dolly' },
  { pattern: /升降机|摇臂|吊臂|crane|jib/i, anchor: 'crane' },
  { pattern: /无人机|航拍|aerial|drone/i, anchor: 'drone' },
  { pattern: /稳定器|斯坦尼康|gimbal|steadicam/i, anchor: 'gimbal' },
  { pattern: /第一视角|主观视角|贴身|FPV|first\s+person|pov\s+rig/i, anchor: 'fpv' },
];

/**
 * 从文本匹配器械（零 LLM）。
 * @param {string} text
 * @returns {string|null} 器械 id
 */
export function matchSupportFromText(text) {
  if (!text) return null;
  for (const entry of SUPPORT_LEXICON) {
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
}

/**
 * 取器械定义（用于引擎分发）。
 * @param {string} supportId
 * @returns {object|null}
 */
export function resolveSupport(supportId) {
  if (!supportId) return null;
  return CAMERA_SUPPORT[supportId] || null;
}

// ============================================================================
// 10. 焦段质感（Lens Feel）—— 新增分类
// ============================================================================
// 参照：Cinematography Shot Language 的 "Lens feel"：
// wide spatial energy / natural 35mm perspective / portrait compression / macro material detail。
// 本引擎此前**完全没有**该维度（景别只管距离与高度，不管「用什么焦段看」）。
//
// 执行通道：CameraController 的 hardCut(pos, lookAt, fov) 与 quickTransition(pos, lookAt, fov, dur)
// **真实支持 fov 参数**，故焦段可真实落地（不是假字段）。

/**
 * 焦段字典：key = 焦段 id（宏语言 lens= 用），值为该焦段对应的 FOV（度）。
 * FOV 越大 = 视野越广 = 越接近广角；FOV 越小 = 视野越窄 = 越接近长焦/微距。
 */
export const LENS_FEEL = {
  wide_spatial:       { label: '广角空间', en: 'wide spatial energy',  fov: 78, note: '强调空间纵深与边缘张力（大场面/环境）' },
  natural_35mm:       { label: '自然35mm', en: 'natural 35mm perspective', fov: 55, note: '接近人眼视角，叙事默认' },
  portrait_compression: { label: '长焦压缩', en: 'portrait compression', fov: 34, note: '压缩背景、突出主体（人物肖像）' },
  macro_detail:       { label: '微距细节', en: 'macro material detail', fov: 22, note: '极窄视野，拍材质/道具/手部细节' },
  telephoto:          { label: '远摄',     en: 'telephoto / long lens', fov: 28, note: '远距离压缩空间（窥视/望远）' },
};

/** 默认 FOV（未指定焦段时） */
export const DEFAULT_FOV = 55;

/**
 * 焦段中英文词典 → 焦段 id（正则匹配）。
 */
export const LENS_LEXICON = [
  { pattern: /广角|空间感|wide\s+spatial|wide[\s-]?angle\s+energy/i, anchor: 'wide_spatial' },
  { pattern: /35\s?mm|自然焦|natural\s+35|标准焦/i, anchor: 'natural_35mm' },
  { pattern: /长焦压缩|肖像压缩|portrait\s+compression/i, anchor: 'portrait_compression' },
  { pattern: /微距|材质细节|macro\s+(material\s+)?detail/i, anchor: 'macro_detail' },
  { pattern: /远摄|长镜头焦|telephoto|long\s+lens/i, anchor: 'telephoto' },
];

/**
 * 从文本匹配焦段（零 LLM）。
 */
export function matchLensFromText(text) {
  if (!text) return null;
  for (const entry of LENS_LEXICON) {
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
}

/**
 * 解析焦段 → FOV 数值（真实落地到 camera.fov）。
 * @param {string} lensId
 * @returns {number} FOV 度；未识别时返回 DEFAULT_FOV
 */
export function resolveLensFov(lensId) {
  if (!lensId) return DEFAULT_FOV;
  const def = LENS_FEEL[lensId];
  return def ? def.fov : DEFAULT_FOV;
}

// ============================================================================
// 11. 主体关系（Subject Relation）—— 新增分类
// ============================================================================
// 参照：Cinematography Shot Language 的 "Subject relation"：
// camera follows / leads / discovers / holds / observes / blocks with the subject。
// 本引擎此前**完全没有**该维度（只有景别×锚点，没有「相机与主体的戏剧关系」）。
//
// 该维度是「语义 → 取景策略」的映射层：决定相机相对主体的站位策略，
// 再落到已有的 computeCameraPose / follow 等执行通道。

/**
 * 主体关系字典：key = 关系 id（宏语言 relation= 用）。
 * @property {string} label 中文名
 * @property {string} en 英文名（正则匹配用）
 * @property {string} strategy 取景策略（引擎消费）
 * @property {number|null} distanceBias 距离倍率（相对景别基准距离）
 * @property {number|null} azimuthBias 方位角偏置（弧度）：null=保持景别默认
 * @property {string} note 说明
 */
export const SUBJECT_RELATION = {
  follows:   { label: '跟随',     en: 'camera follows',   strategy: 'follow',   distanceBias: 1.0, azimuthBias: null,
    note: '相机跟在主体身后，主体始终在画面内' },
  leads:     { label: '引导',     en: 'camera leads',     strategy: 'lead',     distanceBias: 1.0, azimuthBias: Math.PI,
    note: '相机走在主体前方，倒退着引导主体前进' },
  discovers: { label: '发现',     en: 'camera discovers', strategy: 'discover', distanceBias: 2.2, azimuthBias: null,
    note: '由远及近揭示主体（起幅远、收幅近）' },
  holds:     { label: '静止守候', en: 'camera holds',     strategy: 'hold',     distanceBias: 1.0, azimuthBias: null,
    note: '机位不动，等主体入画/出画（lock-off 式守候）' },
  observes:  { label: '旁观',     en: 'camera observes',  strategy: 'observe',  distanceBias: 1.8, azimuthBias: null,
    note: '远距离客观旁观，不介入（纪录感）' },
  blocks:    { label: '前景遮挡', en: 'camera blocks with', strategy: 'block',  distanceBias: 1.1, azimuthBias: null,
    note: '借前景遮挡构成窥视感（纵深构图）' },
};

/**
 * 主体关系中英文词典 → 关系 id（正则匹配）。
 */
export const RELATION_LEXICON = [
  { pattern: /跟随|跟着|尾随|camera\s+follows|follow\s+the\s+subject/i, anchor: 'follows' },
  { pattern: /引导|领着|倒退|camera\s+leads|lead\s+the\s+subject/i, anchor: 'leads' },
  { pattern: /发现|揭示主体|由远及近|camera\s+discovers/i, anchor: 'discovers' },
  { pattern: /守候|静止等待|等主体|camera\s+holds/i, anchor: 'holds' },
  { pattern: /旁观|客观|纪录|camera\s+observes/i, anchor: 'observes' },
  { pattern: /遮挡|窥视|前景|camera\s+blocks|blocks\s+with/i, anchor: 'blocks' },
];

/**
 * 从文本匹配主体关系（零 LLM）。
 */
export function matchRelationFromText(text) {
  if (!text) return null;
  for (const entry of RELATION_LEXICON) {
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
}

// ============================================================================
// 【第184轮·B1】动作词典：31 动作中文/英文 → 动作 type key
// ----------------------------------------------------------------------------
// 【为什么需要】
//   三层嵌套工作流的中间层，此前已有六词典（景别/锚点/运镜/器械/焦段/关系），
//   唯独缺「动作词典」。动作是宏语言里最丰富的一类字段（31 个 type，
//   见 cut-player.js:132-165 的 ACTION_EVENT_MAP），却没有中文对照表。
//   ⇒ LLM 产出「他飞了过去」时，中间层无法确定性对照到 `fly`；
//     转译层 AVAILABLE_ACTIONS（translation-agent.js:951）更只有 24 个动作，
//     缺 fly/leap_fwd/leap_back/slide/pose/look_at/remove 共 7 个。
//
// 【数据源（单一真值）】
//   中文 label 全部来自 cut-player.js:42-129 的 ACTION_LIBRARY（工作台预设库），
//   不是转译层的子集。英文 key 与 ACTION_EVENT_MAP 的 key 逐一对齐。
//
// 【顺序纪律（与 shot-lexicon.js RIG_SUPPLEMENT_PATTERNS 同款）】
//   特化词一律前置，通用词后置。原因：
//   · 「左手前飞」含「飞」字，若排在 /飞/ 之后会被误抢成中性 fly；
//   · 「深鞠躬」含「鞠躬」，若排在 /鞠躬/ 之前则 bow 的两个 label 都指向深鞠躬；
//   · 「落地滑行」含「滑」，「左腿滑行」也含「滑」⇒ 先匹配更具体的。
// ============================================================================
export const ACTION_LEXICON = [
  // —— 一次性移动动作（4 个 type × variant，共 12 个 label）——
  { pattern: /左手前飞|左臂前飞/i, anchor: 'fly', variant: 'left' },
  { pattern: /右手前飞|右臂前飞/i, anchor: 'fly', variant: 'right' },
  { pattern: /飞过去|飞过|飞行|飞了|飞起来|腾空飞|fly/i, anchor: 'fly', variant: 'neutral' },
  { pattern: /左腿前跃|左腿前跳/i, anchor: 'leap_fwd', variant: 'left' },
  { pattern: /右腿前跃|右腿前跳/i, anchor: 'leap_fwd', variant: 'right' },
  { pattern: /前跃|前跳|跃出|向前跃|leap\s+forward/i, anchor: 'leap_fwd', variant: 'neutral' },
  { pattern: /左腿后跃|左腿后跳/i, anchor: 'leap_back', variant: 'left' },
  { pattern: /右腿后跃|右腿后跳/i, anchor: 'leap_back', variant: 'right' },
  { pattern: /后跃|后跳|跃退|向后跃|leap\s+backward/i, anchor: 'leap_back', variant: 'neutral' },
  { pattern: /左腿滑行|左腿伸直滑行/i, anchor: 'slide', variant: 'left' },
  { pattern: /右腿滑行|右腿伸直滑行/i, anchor: 'slide', variant: 'right' },
  { pattern: /落地滑行|滑行|打滑|slide\s+landing/i, anchor: 'slide', variant: 'neutral' },

  // —— 第61轮：武器动作（攻/守）——
  // ★ 顺序纪律：本块必须排在 dodge 之前 —— 「闪避武器」含「闪避」二字，若排在
  //   dodge 的 /闪避/ 之后会被抢先命中成 dodge（长词优先，与 bow/wave 同纪律）。
  //   「重掷」同理必须排在「掷」之前。
  // —— 第68轮扩编：武器攻守各 14（长词优先，必须排在下方旧武器的泛词 /掷/ /格挡/ 之前）——
  { pattern: /悬停对峙|剑脊拨转|hover\s+parley/i, anchor: 'hover_parley' },
  { pattern: /悬停威慑|悬剑威吓|hover\s+threat/i, anchor: 'hover_threat' },
  { pattern: /掷剑迎撞|弃械迎击|cast\s+counter/i, anchor: 'cast_counter' },
  { pattern: /转身卸掷|转身卸剑|turn\s+deflect/i, anchor: 'turn_deflect' },
  { pattern: /上挑格挡|拂撩上挑|brush\s+up/i, anchor: 'brush_up' },
  { pattern: /贴脸缠开|贴险缠臂|near\s+miss\s+wrap/i, anchor: 'near_miss_wrap' },
  { pattern: /压剑|扣压来袭|扣压|pin\s+press/i, anchor: 'pin_press' },
  { pattern: /接剑还掷|借力还掷|接掷|catch\s+return/i, anchor: 'catch_return' },
  { pattern: /绞转卸力|绞卸|spiral\s+unload/i, anchor: 'spiral_unload' },
  { pattern: /横剑拦截|扫格|sweep\s+block/i, anchor: 'sweep_block' },
  { pattern: /翻滚脱身|滚地脱出|滚地闪避|roll\s+out/i, anchor: 'roll_out' },
  { pattern: /后撤闪避|撤步闪|retreat\s+dodge/i, anchor: 'retreat_dodge' },
  { pattern: /低截|下截|low\s+stop/i, anchor: 'low_stop' },
  { pattern: /侧身挂剑|挂拨|侧挂|deflect\s+side/i, anchor: 'deflect_side' },
  { pattern: /上架格挡|头顶格挡|overhead\s+block/i, anchor: 'overhead_block' },
  { pattern: /半空接剑|掷而复夺|throw\s+reclaim/i, anchor: 'throw_reclaim' },
  { pattern: /地掠|贴地掠|ground\s+skimmer/i, anchor: 'ground_skimmer' },
  { pattern: /抛剑坠刺|高抛坠刺|lob\s+dive/i, anchor: 'lob_dive' },
  { pattern: /回旋飞掷|回旋掷|boomerang\s+throw/i, anchor: 'boomerang_throw' },
  { pattern: /佯点变撩|虚点变撩|feint\s+lash/i, anchor: 'feint_lash' },
  { pattern: /转身挂刺|挂刺|spin\s+parry\s+thrust/i, anchor: 'spin_parry_thrust' },
  { pattern: /腕花双刺|剪腕花|腕花连刺|flower\s+thrust/i, anchor: 'flower_thrust' },
  { pattern: /云剑劈|云劈|cloud\s+hew/i, anchor: 'cloud_hew' },
  { pattern: /提腕下点|点腕|wrist\s+flick/i, anchor: 'wrist_flick' },
  { pattern: /水平斩|横斩|横扫|sweep\s+cut/i, anchor: 'sweep_cut' },
  { pattern: /撩剑|反撩|rising\s+swing/i, anchor: 'rising_swing' },
  { pattern: /立圆劈落|抡劈|overhead\s+swing/i, anchor: 'overhead_swing' },
  { pattern: /垫步刺|直线刺|踏步刺|thrust\s+step/i, anchor: 'thrust_step' },

  // —— 动作规模扩编同步：Wave1B/Wave10/武器扩编批/Wave4B 共 17 锚点 ——
  //   关键词取 node-registry cn 与 actions.json trigger，不派生。必须排在下方
  //   第61轮泛词（/挡开|格挡|掷/）之前：「剑挡开」「举剑格挡」「格挡失败剑碎」
  //   含泛词子串，排后会被 parry_kick 抢走（长词优先，同上纪律）。
  { pattern: /受击踉跄|踉跄后退|踉跄|后退几步|stagger/i, anchor: 'stagger' },
  { pattern: /跪撑咳嗽|跪地咳嗽|撑膝咳嗽|跪咳|kneel[_ ]?cough/i, anchor: 'kneel_cough' },
  { pattern: /说话体态|交谈|讲话|对话|说话|talk/i, anchor: 'talk' },
  { pattern: /撑膝喘气|弯腰喘气|双手撑膝|大口喘气|战后喘气|pant/i, anchor: 'pant_on_knee' },
  { pattern: /僵直后倒|僵直向后倒地|直挺挺倒下|向后倒|僵倒|仰面倒地|fall\s+back\s+stiff/i, anchor: 'fall_back_stiff' },
  { pattern: /仰面躺下|躺地不起|躺在地上|倒地不起|躺倒|躺下|lie[_\s]?down/i, anchor: 'lie_down' },
  { pattern: /扒沿悬垂|扒边悬挂|悬挂在边缘|挂在崖边|扒着边缘|hang\s+off\s+edge/i, anchor: 'hang_off_edge' },
  { pattern: /拔剑出鞘|抽出剑|拔剑|draw\s+sword/i, anchor: 'draw_sword' },
  { pattern: /剑入鞘|插回鞘|归鞘|收剑|收刀|sheathe/i, anchor: 'sheathe_sword' },
  { pattern: /举剑格挡|横剑挡|剑挡开|用剑挡|剑格挡|sword\s+parry/i, anchor: 'sword_parry' },
  { pattern: /格挡失败剑碎|武器被撞飞|剑被打飞|剑脱手|剑碎裂|blade\s+shatter/i, anchor: 'blade_shatter' },
  { pattern: /把杖拄下|持杖撑|杖撑身|拄杖|拄地|plant\s+staff/i, anchor: 'plant_staff' },
  { pattern: /挥鞭子|挥鞭|鞭抽|抽鞭|一鞭|whip/i, anchor: 'whip_lash' },
  { pattern: /双手拍桌|猛拍桌面|砸桌子|摔桌|拍桌|捶桌|slam\s+desk/i, anchor: 'slam_desk' },
  { pattern: /举拳停半空|拳举到一半|举拳不打|蓄力举拳|举拳蓄力|raise\s+fist/i, anchor: 'raise_fist_half' },
  { pattern: /握拳上下振|鼓劲挥拳|握拳振臂|振拳|挥拳鼓劲|pump\s+fist/i, anchor: 'pump_fist' },
  { pattern: /仰头长啸|仰天大喊|仰头喊叫|仰天咆哮|长啸|yell/i, anchor: 'throw_head_back_yell' },
  { pattern: /三连击|组合拳|连续攻击|连招|连击|combo/i, anchor: 'combo' },

  // —— 第61轮：武器动作（攻/守两大类）——
  { pattern: /闪避武器|侧闪|躲武器|避剑|dodge\s+weapon/i, anchor: 'dodge_weapon' },
  { pattern: /踢挡|格挡|踢开来袭|挡开|踢飞武器|parry/i, anchor: 'parry_kick' },
  { pattern: /重掷|奋力投掷|掷锤|大力掷出|throw\s+heavy/i, anchor: 'throw_heavy' },
  { pattern: /掷剑|投掷|掷出|扔武器|投剑|掷|throw/i, anchor: 'throw_light' },

  // —— 夸张动作（intensity > 1）——
  { pattern: /上勾拳|勾拳|致命上勾拳|uppercut/i, anchor: 'uppercut' },
  { pattern: /翻滚闪避|翻滚|闪避|dodge/i, anchor: 'dodge' },
  { pattern: /后撤步|快速后撤|backstep/i, anchor: 'backstep' },
  { pattern: /被击倒|受击倒地|被击中|hit/i, anchor: 'hit' },
  { pattern: /飞踢|强力踢击|踢腿|kick/i, anchor: 'kick' },
  { pattern: /猛击|重拳出击|攻击|attack/i, anchor: 'attack' },
  { pattern: /施法|强力施法|cast/i, anchor: 'cast' },
  { pattern: /热情挥手|大幅挥手|热烈招手|挥手致意|挥手|打招呼|wave/i, anchor: 'wave' },
  { pattern: /欢呼|欢呼雀跃|雀跃|cheer/i, anchor: 'cheer' },

  // —— 标准定点动作 ——
  // ★ 顺序纪律：bow 的「致意」必须排在 wave 之后 —— 否则「挥手致意」会被
  //   bow 的 /致意/ 抢走（wave 才是主语动作）。故 bow 只保留「鞠躬」族。
  { pattern: /深鞠躬|90度鞠躬|深深鞠躬|鞠躬|bow/i, anchor: 'bow' },
  { pattern: /摇头|否认|shake\s+head/i, anchor: 'shake_head' },
  { pattern: /点头|同意|nod/i, anchor: 'nod' },
  { pattern: /环顾|环顾四周|look\s+around/i, anchor: 'look_around' },
  { pattern: /耸肩|无奈|shrug/i, anchor: 'shrug' },
  { pattern: /大幅伸展|夸张伸展/i, anchor: 'stretch' },
  { pattern: /伸展|伸懒腰|stretch/i, anchor: 'stretch' },
  { pattern: /坐下|就坐|sit/i, anchor: 'sit' },
  { pattern: /站起|站起来|stand/i, anchor: 'stand' },
  { pattern: /指向|指方向|point/i, anchor: 'point' },
  { pattern: /注视|看向|瞧着|凝视|look\s+at/i, anchor: 'look_at' },
  { pattern: /面向|转向面向|朝向|面对|\bface\b/i, anchor: 'face' },
  // ★ 顺序纪律：pose 的姿态名（T字站立/举手/单手指点/思考者/马步/胜利）必须
  //   排在 idle 的 /站立/ 之前 —— 否则「T字站立」会被 idle 抢走。
  { pattern: /T字站立|双臂平举|双臂高举|举手|单手指点|思考者|托腮|马步|下蹲|胜利|V字|姿态|摆出|pose/i, anchor: 'pose' },
  { pattern: /待机|站立|自然站立|idle/i, anchor: 'idle' },
  { pattern: /停止|停下|stop/i, anchor: 'stop' },
  { pattern: /移除|离场|退场|remove/i, anchor: 'remove' },

  // —— 移动类（循环移动）——
  { pattern: /奔跑|快跑|跑起来|run/i, anchor: 'run' },
  { pattern: /行走|走路|漫步|走起来|walk/i, anchor: 'walk' },
  { pattern: /腾空跳|高高跳起|高高跃起/i, anchor: 'jump' },
  { pattern: /跳跃|跳起|原地跳|jump/i, anchor: 'jump' },
];

/**
 * 从文本匹配动作类型（零 LLM）。
 *
 * 与 matchCameraRigFromText（运镜）互补：一个管「角色做什么」，一个管「相机怎么动」。
 * 与既有六词典（SHOT_ALIAS / ANCHOR / RIG / SUPPORT / LENS / RELATION）共同构成中间层词典全集。
 *
 * ★ 为什么返回 variant：一次性移动动作（fly/leap_fwd/leap_back/slide）有肢体变体
 *   （left/right/neutral），只回 type 会丢「左手前飞 vs 右手前飞」的差异。
 *   调用方若不需要 variant，取 `.anchor` 即可。
 *
 * @param {string} text 自然语言片段
 * @returns {{anchor: string, variant: string}|null} 动作 type + 肢体变体；无命中返回 null
 */
export function matchActionFromText(text) {
  if (!text) return null;
  for (const entry of ACTION_LEXICON) {
    if (entry.pattern.test(text)) {
      return { anchor: entry.anchor, variant: entry.variant || 'neutral' };
    }
  }
  return null;
}

/**
 * 取动作定义（label / desc / duration / needsPath 等）。
 * 数据源是 cut-player.js 的 ACTION_LIBRARY，本函数只做查表，不复制数据。
 *
 * @param {string} actionType 动作 type key
 * @returns {object|null} 该 type 的首条预设（同名多变体取第一条）
 */
export function resolveActionDef(actionType) {
  if (!actionType || typeof ACTION_LIBRARY !== 'undefined') {
    // ACTION_LIBRARY 在 cut-player.js，本模块不 import（避免循环依赖）。
    // 本函数保留签名，供未来把预设库下沉到 grammar 层时使用。
  }
  return null;
}

/**
 * 取主体关系定义。
 */
export function resolveRelation(relationId) {
  if (!relationId) return null;
  return SUBJECT_RELATION[relationId] || null;
}

/**
 * 把「主体关系」应用到位姿上：按策略调整距离与方位。
 * 这是本体关系维度真正落入取景计算的入口（不是只存字段）。
 * @param {{pos:number[], lookAt:number[]}} pose 原始位姿（景别算出的）
 * @param {string} relationId 主体关系 id
 * @returns {{pos:number[], lookAt:number[]}} 调整后的位姿
 */
export function applyRelationToPose(pose, relationId) {
  const rel = resolveRelation(relationId);
  if (!rel || !pose || !pose.pos || !pose.lookAt) return pose;
  const [px, py, pz] = pose.pos;
  const [lx, ly, lz] = pose.lookAt;
  // 距离倍率：沿「相机→主体」方向缩放距离
  const k = rel.distanceBias ?? 1;
  let nx = px, nz = pz;
  if (k !== 1) {
    const dx = px - lx, dz = pz - lz;
    nx = lx + dx * k;
    nz = lz + dz * k;
  }
  // 方位角偏置：绕主体（lookAt）旋转机位
  if (rel.azimuthBias) {
    const a = rel.azimuthBias;
    const dx = nx - lx, dz = nz - lz;
    nx = lx + (dx * Math.cos(a) - dz * Math.sin(a));
    nz = lz + (dz * Math.cos(a) + dx * Math.sin(a));
  }
  // ★ 第85轮：透传贴肩档派生 fov。口径：焦段属于镜头，不随 relation 改距重算
  //   （真实摄影同理：换机位不换镜头）；关系策略只动机位，不动焦段。
  const out = { pos: [nx, py, nz], lookAt: [lx, ly, lz] };
  if (pose.fov != null) out.fov = pose.fov;
  return out;
}

/* ============================================================
 * 第103轮：运镜语义模型 V2 —— 「摇」与「环绕」的概念分离
 * ------------------------------------------------------------
 * 【起因】执行层 case 'camera_rig' 的 pan_left/pan_right/whip_pan 用
 *   cameraCtrl.orbit 实现，而 orbit 的角增量恒为 (elapsed/duration)*2π
 *   → 三个「摇镜」实际都转了整整 360°（实测 6.49~17.84 格偏差，
 *   见 镜头算法/03-原型验证/baseline-rig-parity103.mjs）。
 *
 * 【真正的根源】不是角度数值错，而是**概念错**：
 *   CAMERA_RIG_ACTIONS 里 pan_left 的 note 就写着「绕主体水平左转」，
 *   executor: 'orbit' —— 数据模型本身就认为「摇 = 绕主体转」。
 *   但电影摄影里两者正交：
 *     摇(pan)  = 机位**固定**，转镜头**朝向** → 主体在画面里平移
 *     环绕(arc) = 转**机位位置**绕主体，朝向锁主体 → 主体居中、背景旋转
 *   cameraCtrl.orbit 把两者混为一谈（既改位置又强制 lookAt 锁主体），
 *   所以用它实现 pan 得到「机位绕一圈 + 锁主体」，既不是摇也不是标准环绕。
 *
 * 【解决思路·三分量正交分解】
 *   不做「语义以哪边为准」的选择题，而是把运镜拆成**正交分量**：
 *     pos(s)    位置轨迹 —— 环绕类改位置；摇/变焦不动；推拉/升降改位置
 *     lookAt(s) 朝向轨迹 —— 摇/俯摇改朝向；环绕锁主体
 *     fov(s)    视野轨迹 —— 变焦类改 FOV
 *   各分量独立求值再合成。朝向**不再是位置的反推**，而是独立分量，
 *   于是「机位不动但转朝向」得以表达 —— 这正是摇镜的定义。
 *
 * 【与 V1 的关系·零回归保证】
 *   本块是**纯新增**，不修改 rigTrajectory / _orbitAround / CAMERA_RIG_ACTIONS
 *   任何一个旧函数。V1 保持原样供既有调用方使用；
 *   迁移路径与开关见 镜头算法/02-数学方案/运镜语义模型重构103.md。
 * ============================================================ */

/* ============================================================
 * 【第106轮·移动家族参数化】幅度契约与共用的物理常量
 * ------------------------------------------------------------
 * 【为什么要「参数化」】第103轮 RIG_V2 把幅度写死成数值（total:-0.5 / total:4），
 *   于是「同一个运镜在不同景别下要多少幅度」这件事无法表达 ——
 *   而摄影上推 3 格在特写是怼脸、在远景几乎看不出（见 移动家族参数化106.md 任务D）。
 *   改造后每个分量的幅度拆成两个正交量：
 *     total —— 归一化档位，无量纲，默认 [-1,1]，0=不动，±1=「设计基准幅度」
 *     amp   —— 基准幅度，**带单位的真实数值**，定义 total=1.0 时实际走多远
 *   实际幅度 = total × amp（线性叠加），由 at(s) 真正消费（禁止假参数）。
 *
 * 【amp 的单位随 mode 而变 —— 这是第106轮的核心研究结论，不是偷懒】
 *   dolly 的 total 是**水平距离的比例**（k = 1 + total·s，无量纲）→ amp 单位 = 倍数
 *   truck/crane 的 total 是**世界坐标长度**（格）        → amp 单位 = 格
 *   ⇒ 三个模式**不能共用同一个 amp 数值**，见 移动家族参数化106.md 任务A 结论。
 *   故 amp 一律「按 mode 各自的自然单位填写」，不做跨模式强行统一。
 * ============================================================ */

/**
 * 角色全身高度（格）—— dolly 距离下限保护的物理依据。
 * 依据本文件顶部坐标铁律：脚部 Y=15、头顶 Y≈20 → 全身 5 格。
 * 取全身而非头高，是因为「怼到看不见头」和「怼到看不见脚」都是溢出画幅。
 */
export const SUBJECT_BODY_H = 5;

/**
 * dolly 距离下限保护的两个参数。
 *
 * 【为什么要保护】实测（第106轮数值分析，脚本 已归档/_analysis-106.mjs）：
 *   dolly_in(total=-0.5) 在 baseDist=3 格时终距仅 1.5 格，
 *   而人物画面占比 fraction = BODY_H/(2·dist·tan(fov/2)) = 5/(2·1.5·0.5206) = **3.20**
 *   —— 人物高出画幅 3.2 倍，等于把镜头怼进方块里，画面里只有几块马赛克。
 *   原实现的下限是写死的 `Math.max(0.5, ...)`，0.5 格处 fraction = **8.0**（完全失效）。
 *
 * 【解法】下限不再是魔数，而是由「主体必须仍然可辨识」反解出来：
 *   要求 fraction ≤ DOLLY_MAX_FILL，即 BODY_H ≤ dist · 2·tan(fov/2) · DOLLY_MAX_FILL
 *   ⇒ dist ≥ BODY_H / (2·tan(fov/2) · DOLLY_MAX_FILL)
 * 关键性质：**下限随 fov 变化**（长焦需要更远的距离才能装下同一个人），
 *   fov=20 → 10.13 格，fov=55 → 3.43 格，fov=80 → 2.13 格。
 *   这是「按 fov 自适应」而非拍脑袋常数，故仍留在 pos 通道内、被 at(s) 真实消费。
 */
export const DOLLY_MAX_FILL = 1.4;   // 允许主体最多占画幅的 1.4 倍（溢出 40% 仍可辨识五官）
export const DOLLY_HARD_MIN = 0.5;  // 绝对硬下限（保留第103轮原值，防 tan(fov/2)→0 的病态输入）

/**
 * 由 fov 反解 dolly 的最小安全水平距离（格）。
 * @param {number} [fovDeg] 垂直视野角（度），缺省 55（与 rigTrajectoryV2 的 curFov 缺省一致）
 * @returns {number} 最小安全距离（格），恒 ≥ DOLLY_HARD_MIN
 */
export function rigDollyMinDist(fovDeg) {
  const fov = fovDeg != null && fovDeg > 1 && fovDeg < 179 ? fovDeg : 55;
  const halfTan = Math.tan(fov * Math.PI / 360);      // fov/2 的正切
  const need = SUBJECT_BODY_H / (2 * halfTan * DOLLY_MAX_FILL);
  return Math.max(DOLLY_HARD_MIN, need);
}

/**
 * 缓动曲线表 —— 【与 js/cinematic.js:52 的 Easing 逐项同源镜像】
 *
 * 【为什么不 import cinematic.js 的 Easing】
 *   ① cinematic-grammar.js 目前是**零依赖**模块，被 cut-player.html 直接以
 *      `<script type=module>` 引入；import cinematic.js 会连带拉入 THREE，
 *      把一个纯数学模块变成重依赖模块（且 cinematic.js ↔ 本文件已存在循环引用）。
 *   ② 本文件是「同源数学」的单一定义点，缓动也应是单一事实源，镜像比跨模块引用更可控。
 * 【如何保证不漂移】verify-rig-param-move.mjs 断言：本表 key 集合
 *   === cinematic.js Easing 的 key 集合，且同名函数源码字符串完全相同。
 *   任何一侧新增/改名而另一侧未同步，验证脚本立刻失败。
 */
export const MOVE_POS_EASING = {
  linear: t => t,
  easeInQuad: t => t * t,
  easeOutQuad: t => t * (2 - t),
  easeInOutQuad: t => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
  easeInCubic: t => t * t * t,
  easeOutCubic: t => (--t) * t * t + 1,
  easeInOutCubic: t => t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  easeInOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
};

/**
 * 分量级缓动解析：s' = easing(s)。
 * 缺省 'linear'（即恒等）—— 这是**零回归的关键**：
 *   未声明 easing 的既有运镜（arc/pan/tilt/zoom/orbit…）逐点取值完全不变。
 * 所有本表曲线满足 easing(0)=0 且 easing(1)=1，故**端点 at(0)/at(1) 永不受缓动影响**
 *   （这正是「参数化前后端点一致」得以成立的原因，见验证断言⑥）。
 * @param {object} comp 分量定义（def.pos / def.orient / def.fov）
 * @param {number} s    原始进度 0→1
 * @returns {number} 缓动后进度 0→1
 */
export function easeComponentS(comp, s) {
  const fn = comp && comp.easing ? MOVE_POS_EASING[comp.easing] : null;
  return fn ? fn(s) : s;
}

/* ============================================================
 * 【第106轮·变焦家族】FOV 的全局物理域
 * ------------------------------------------------------------
 * 【为什么是「全局约束」而不是每个运镜各自的 floor/cap —— 任务B 结论】
 *   旧实现把 18 / 80 / 70 三个魔数写在各自的运镜行里，代价是**参数失效**：
 *   floor=18 时，curFov≤18 的镜头上 zoom_in 的 total 完全不起作用
 *   （实测 curFov=18 → at(1) 仍为 18.000°，Δfov 恒等于 0，静默无反馈）。
 *   更糟的是这三个数**没有摄影学依据**：它们是「先跑起来再调」的手感值，
 *   而 FOV 的合法域是由**镜头物理**决定的全局量，不该由运镜各自为政。
 *
 * 【域边界的物理依据（不是拍脑袋）】
 *   针孔成像 tan(θ/2) = h / f，取 35mm 全画幅 sensor 半高 h = 12mm：
 *     θ = 120° → f = 12 / tan(60°) = **6.9mm**（超广角/鱼眼的现实下界）
 *     θ =  12° → f = 12 / tan( 6°) = **114mm**（长焦的现实上界）
 *   12°~120° 覆盖了 LENS_FEEL 全表（macro_detail 22° ~ wide_spatial 78°）且两端有余量。
 *   超出该域在物理上要么需要鱼眼（透视投影无法表达）要么画面已无可用信息。
 *
 * 【职责划分（重要）】
 *   · rigFovClamp 是**全局兜底**：所有运镜、所有 fov.mode 的输出都要过它，
 *     保证 camera.fov 永远落在物理合法域内（防脏数据进渲染管线）。
 *   · 逐运镜的 def.fov.floor/cap 降级为**可选的 artistic override**（美术收窄用），
 *     默认不写。dolly_zoom 仍带 floor:20（本轮不动复合段），故该字段必须继续被支持。
 * ============================================================ */
export const FOV_DOMAIN = { min: 12, max: 120 };

/**
 * 把任意 FOV 夹到全局物理域 [FOV_DOMAIN.min, FOV_DOMAIN.max]。
 * 非有限值（NaN/Infinity）退化为 DEFAULT_FOV，而不是让 NaN 污染 camera.fov。
 * @param {number} fov 候选 FOV（度）
 * @returns {number} 域内 FOV（度）
 */
export function rigFovClamp(fov) {
  if (!Number.isFinite(fov)) return DEFAULT_FOV;
  return Math.min(FOV_DOMAIN.max, Math.max(FOV_DOMAIN.min, fov));
}

/**
 * tan 空间比例因子 k 的正数下限。
 *
 * 【为什么需要它】tan 空间模型要求 k > 0（k=0 ⇔ θ=0 ⇔ 焦距无穷 ⇔ 物理不可达）。
 *   total×amp < −1 的越界参数（如 total=-1, amp=1.5）会让 k 变负，
 *   而 atan(负数) 给出**负 FOV** —— 一个会直接污染 camera.fov 的脏值。
 *   故钳到极小正数：结果 ≈ 0.0000018°，随后仍由 rigFovClamp 收进 [12,120] 域。
 *   这与 pos 家族的 DOLLY_HARD_MIN 是同一类防御：防病态输入，不是业务逻辑。
 */
export const ZOOM_K_MIN = 1e-6;

/**
 * V2 运镜定义表 —— 声明式：每个运镜只说「哪些分量变、怎么变」。
 *
 * 字段语义：
 *   kind      运镜类别（决定语境化时的默认参数来源，见 resolveRigV2）
 *   pos       位置分量变换 { mode, total, amp, easing, ... }
 *   orient    朝向分量变换 { mode, total, amp, easing }
 *   fov       视野分量变换 { mode, total, amp, easing }
 *   duration  基准时长（秒）；可被语境覆盖
 *
 * 【第106轮新增字段】
 *   total   归一化档位，无量纲，默认 [-1,1]（0=不动，±1=设计基准幅度）
 *   amp     基准幅度（带单位）：total=1.0 时的真实幅度
 *             · pos.mode='dolly' → 单位「倍」（水平距离的比例）
 *             · pos.mode='truck' → 单位「格」
 *             · pos.mode='crane' → 单位「格」
 *             · pos.mode='orbit' → 单位「弧度」（第106轮复合家族统一，见 arc 行注释）
 *   easing  缓动曲线名（取自 MOVE_POS_EASING），作用于 s 本身：s' = easing(s)
 *   riseTotal / rise  pos 通道内第二子幅度（升降）：riseTotal(档位) × rise(格)
 *   roll   **三分量之外的附加通道**（仅 dutch_tilt）：{ mode:'roll', total, amp, easing }
 *          由 atRoll(s) 独立求值，**不进 at(s) 的返回结构**（理由见 dutch_tilt 行）
 *
 * mode 取值：
 *   pos.mode:   'orbit'(绕主体转角) | 'hold'(不动) | 'dolly'(径向推拉)
 *               | 'truck'(水平平移) | 'crane'(垂直升降)
 *   orient.mode:'lock'(锁主体) | 'yaw'(水平偏航) | 'pitch'(俯仰) | 'hold'
 *   fov.mode:   'hold' | 'zoom'(tan空间乘算，变焦族) | 'dutch'(tan空间×距离比倒数，希区柯克)
 *               | 'linear'(度空间乘算，**已无内置运镜使用**，仅向后兼容)
 */
export const RIG_V2 = {
  /* ============================================================
   * 【第106轮·复合家族】arc / spiral_up / dolly_zoom / dutch_tilt —— 参数化
   * ------------------------------------------------------------
   * 本家族是 20 个运镜里语义最复杂的 4 个，因为它们包含**三种不同性质的运动**：
   *   arc / spiral_up    pos 走 orbit（公转）+ orient 锁主体
   *   dolly_zoom         **pos 与 fov 反向同时动**（唯一的真复合运动）
   *   dutch_tilt         动的是 **roll 通道**（第四通道，绕视线轴翻滚）
   * 契约：total(归一化档位 ±1) × amp(基准幅度，单位随 mode 而定) × easing
   * ============================================================ */

  // —— 弧线：机位绕主体公转整圈，朝向锁主体（主体恒居画面中心，背景旋转）——
  /* 【任务A·裁决】orbit 的 total 从「弧度实际量」改为「归一化档位」，弧度移入 amp。
   * 改前的 total:2π 与其他家族的 total（无量纲档位）**语义不同构**，
   *   导致 UI 无法对 20 个运镜渲染统一的「幅度」滑杆（有的滑 0~1，有的滑 0~6.28）。
   * 改后 total:1 × amp:2π —— 数值完全等价（orbitAmp = 1×2π = 2π，浮点逐位相同），
   *   但 total 的含义与其余 19 个运镜统一为「档位」，amp 成为「设计基准幅度」。
   *   「一眼看出转多少度」的信息并未丢失：amp 就是那个数（2π = 360°）。
   * 零回归：orbitAmp = total×amp = 1×Math.PI*2 与改前 def.pos.total 逐位相等。
   *
   * 【amp=2π(360°) 的数值论证 —— 结论是「偏快，但受回归护栏冻结，见研究文档」】
   *   角速度 = 360°/2s = 180.0°/s；而 whip_pan 是 135°/0.8s = 168.8°/s。
   *   ⇒ arc 的角速度比甩摇还快 6.6%，**读不出「环绕」而读成「旋转」**。
   *   真实 arc shot 通常 90~180° / 2~4s（30~90°/s）。
   *   另一独立缺陷：360° 整圈让机位**终点 = 起点**（净位移恒 0），
   *   作为转场端点毫无用处（首尾位移度量必然得 0，即第103轮踩过的假阴性）。
   *   ⇒ 建议未来把基准降到 π(180°)。**本轮不改**：
   *     verify-rig-v2-model103 断言 arc 转角=360° 且 spiral_up=720°（A_STRICT 全程等价 V1），
   *     改值 = 改判据，须审核方裁决。
   *   ★ 但契约统一已使该修正**零代码**：UI/ctx 传 total:0.5 即得 180°（即 arc_half）。
   *     这正是本轮参数化最直接的收益 —— 把「幅度」从硬编码常量变成可调档位。 */
  arc:        { kind: 'orbit', pos: { mode: 'orbit', total: 1, amp: Math.PI * 2, easing: 'linear' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 螺旋升：公转 + 垂直上升（pos 通道内的**双分量**）——
  /* 【任务B·裁决】rise 复用 reveal 已确立的**第二子幅度**契约：riseTotal(档位) × rise(格)。
   *   riseTotal 缺省 1 ⇒ ampRise = 1×8 = 8 格，与改前 def.pos.rise 逐位相等（零回归），
   *   同时让「转多少」与「升多少」成为两个**正交可调**的量（此前 rise 是裸值，无法归一化调档）。
   *
   * 【为什么 4π(720°) 偏大 —— 数值结论】
   *   角速度 = 720°/2s = 360.0°/s = whip_pan 的 **2.13 倍**，
   *   横向线速度 167.5 格/s（baseDist=8.49）。2 秒转两圈在真实摄影里只有特效会用
   *   （真实 crane/jib 螺旋升通常 180~360° / 3~6s）。
   *   螺距（pitch）= rise/圈数：现状 8格/2圈 = **4.0 格/圈**。
   *   若改为 360°+8格（total:0.5）则螺距 = 8.0 格/圈，螺旋更「陡」更易读。
   *   终态俯视角差 atan(8/8.49) = 43.3°（两方案相同 —— 俯角只由 rise 与水平距决定）。
   * 【本轮不改 720°】理由同 arc：verify-rig-v2-model103 断言 720° 且要求全程等价 V1，
   *   属改判据，须审核方裁决。★ 契约统一后修正同样零代码：total:0.5 即得 360° 螺旋。 */
  spiral_up:  { kind: 'orbit', pos: { mode: 'orbit', total: 1, amp: Math.PI * 4, easing: 'linear', riseTotal: 1, rise: 8 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  /* ============================================================
   * 【第106轮·摇镜家族】pan / tilt 五运镜 —— 参数化
   *   total(归一化档位) × amp(基准幅度，弧度) × easing(缓动名)
   * ------------------------------------------------------------
   * 零回归保证：每行 total×amp **精确等于**第103轮写死的 total 数值
   *   （pan ∓1×30°=∓30°；whip 1×135°=135°；tilt ±1×26°=±26° ← tilt 基准刻意改动，见 ③），
   *   且 easing(0)=0 / easing(1)=1 ⇒ at(0) 与 at(1) 逐点不变（回归安全）。
   *
   * 【幅度基准的来源 —— 数值论证，非拍脑袋】
   *   画幅 264:225（FRAME_ASPECT=1.1733，与 cut-player.html:2787 卫星相机一致），
   *   垂直半FOV = fov/2 = 27.5°，水平半FOV = atan(tan(27.5°)×1.1733) = **31.417°**。
   *
   *   ① pan 基准 = 30°（π/6）
   *      构图落点 ndc_x = tan(30°)/tan(31.417°) = **0.945** —— 主体中心恰落在画框边缘，
   *      即「主体刚好被摇到画框边」。这是 pan 不使主体出画的**天然上限**：
   *      再大主体即出画，pan 就退化成 whip 的语义。详见 摇镜家族参数化106.md 任务A。
   *
   *   ② whip 基准 = 135°（0.75π）
   *      135° = 4.30 × 31.417°，主体中心甩到画框外 3.3 倍半宽处 —— 彻底出画，
   *      这是 whip「甩出主体接新镜头」的物理前提。
   *
   *   ③ tilt 基准 = 26°（≠ pan 的 30°，这是**刻意的**）
   *      垂直半FOV(27.5°) < 水平半FOV(31.417°)，两轴画框「容量」不同，
   *      用同一个 30° 会让 tilt 在垂直方向占画幅 94.5%~106% —— 仰摇到顶主体已出画。
   *      要让 tilt 与 pan 的**构图位移占比**一致，需
   *        atan(tan(30°)/FRAME_ASPECT) = atan(0.5774/1.1733) = **26.20°**。
   *      取整 26°：既与 pan 构图等价，又 < 垂直半FOV 27.5°，
   *      保证仰摇到顶时主体**仍留一线在画内**（符合「仰摇交代环境高度」的镜头语言）。
   *      详见 摇镜家族参数化106.md 任务C。
   *
   * 【缓动选择依据】
   *   pan/tilt → easeInOutSine：首尾一阶导为 0、严格单调，起停最「软」，
   *     是真实云台摇摄/俯仰的标准曲线，且满足 cinematic.js:153 的单调性铁律。
   *   whip     → easeInCubic：甩摇的力学是「起步蓄力 → 末端暴冲急停」，
   *     easeInCubic 前段极缓后段极快且末端速度为 0，正好复刻「甩出去」的手感。
   * ============================================================ */

  // —— 摇镜类：机位固定不动，只转朝向（这是 V1 缺失的语义）——
  pan_left:   { kind: 'pan',  pos: { mode: 'hold' }, orient: { mode: 'yaw',   total: -1, amp: Math.PI / 6,          easing: 'easeInOutSine' }, fov: { mode: 'hold' }, duration: 2 },
  pan_right:  { kind: 'pan',  pos: { mode: 'hold' }, orient: { mode: 'yaw',   total:  1, amp: Math.PI / 6,          easing: 'easeInOutSine' }, fov: { mode: 'hold' }, duration: 2 },
  // 甩摇：amp=135°（4.3 倍水平半FOV，确保主体彻底出画），duration 0.8s。
  //   whipTo: true = 支持「甩到指定朝向」语义（反解见 rigTrajectoryV2）。
  //   未给 opts.whipTo 时退化为固定 135°，与第103轮完全一致。
  whip_pan:   { kind: 'pan',  pos: { mode: 'hold' }, orient: { mode: 'yaw',   total:  1, amp: Math.PI * 0.75,     easing: 'easeInCubic',    whipTo: true }, fov: { mode: 'hold' }, duration: 0.8 },

  // —— 俯仰摇：机位不动，只抬头/低头（V1 误作「升机位 + 抬头」）——
  // 【第106轮】tilt 用**独立基准 26°**，非 pan 的 30°（理由见上方 ③）。
  tilt_up:    { kind: 'tilt', pos: { mode: 'hold' }, orient: { mode: 'pitch', total:  1, amp: 26 * Math.PI / 180,   easing: 'easeInOutSine' }, fov: { mode: 'hold' }, duration: 2 },
  tilt_down:  { kind: 'tilt', pos: { mode: 'hold' }, orient: { mode: 'pitch', total: -1, amp: 26 * Math.PI / 180,   easing: 'easeInOutSine' }, fov: { mode: 'hold' }, duration: 2 },

  /* ============================================================
   * 【第106轮】移动家族 8 运镜 —— 参数化（total 档位 × amp 基准幅度 × easing）
   * ------------------------------------------------------------
   * 零回归保证：每行的 total×amp **精确等于**第103轮写死的数值，
   *   且 easing(0)=0 / easing(1)=1 ⇒ at(0) 与 at(1) 逐点不变。
   *   （at(0.5) 等中段会变 —— 那是本次改造的**预期收益**，见验证断言⑥）
   *
   * 【amp 单位随 mode 不同，勿跨模式比较数值】
   *   dolly → 倍（水平距离的比例）  truck/crane → 格
   * ============================================================ */

  // —— 推拉：沿视线径向推近/拉远，朝向锁主体 ——
  // total=-1.0 × amp=0.5倍 ⇒ k: 1→0.5（水平距离减半）。
  // 【下限保护】实际终距 = max(rigDollyMinDist(fov), baseDist·k)：
  //   baseDist=8 时 4.0 格（人物占比 1.20，画面内）；
  //   baseDist=3 时被下限 3.43 格拦住 —— 无保护时会算成 1.5 格、人物占画幅 3.2 倍（怼脸）。
  dolly_in:   { kind: 'dolly', pos: { mode: 'dolly', total: -1.0, amp: 0.5, easing: 'easeInOutCubic' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  dolly_out:  { kind: 'dolly', pos: { mode: 'dolly', total:  1.0, amp: 0.6, easing: 'easeInOutCubic' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 升降（pedestal：剪臂/升降台，小幅度；crane：摇臂/大升降机，大幅度）——
  // 两者同为 pos.mode='crane'（纯垂直），**区别在 amp 的量级** 4格 vs 12格。
  // 分细依据见 移动家族参数化106.md 任务B（仰角变化率 1.5~2.7 倍，跨景别稳健）。
  pedestal_up:   { kind: 'crane', pos: { mode: 'crane', total:  1.0, amp: 4, easing: 'easeInOutCubic' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  pedestal_down: { kind: 'crane', pos: { mode: 'crane', total: -1.0, amp: 4, easing: 'easeInOutCubic' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  // crane 的 amp=12 在近景会失控（水平距 3.5 格时仰角变化 73.7°，等于直接跳到鸟瞰）。
  // 这是实测结论，处置见任务B「风险」小节：建议后续给 crane 加 swing（弧线摆动）子参数，
  // 本轮**不擅自新增**，保持与第103轮完全一致的端点。
  crane_up:      { kind: 'crane', pos: { mode: 'crane', total:  1.0, amp: 12, easing: 'easeInOutSine' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 横移：机位平移，朝向锁主体（主体在画面里平移）——
  // total=±1.0 × amp=4格。切向 = 视线的 90° 旋转，at(s) 内保证与视线点积恒为 0。
  truck_left:   { kind: 'truck', pos: { mode: 'truck', total: -1.0, amp: 4, easing: 'easeInOutSine' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  truck_right:  { kind: 'truck', pos: { mode: 'truck', total:  1.0, amp: 4, easing: 'easeInOutSine' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 揭示：径向拉远 + 升高，朝向锁主体（pos 通道内的**双分量**）——
  // ① 径向：total=1.0 × amp=1.2倍 ⇒ k: 1→2.2（距离变为 2.2 倍）
  // ② 垂直：riseTotal=1.0 × rise=8格 ⇒ 升高 8 格
  // 【为什么 rise 也归一化】riseTotal 与 total 同为 [-1,1] 档位后，
  //   「拉远多少 : 升高多少」的比例 = (amp : rise·riseTotal/total)，可被语境覆盖，
  //   无需改 at(s) 签名（riseTotal 缺省 1 ⇒ 与第103轮 `rise` 绝对值语义完全一致）。
  // 固定比例 1.2倍 : 8格 ≈ 1 : 6.7，实测仰角 24.4°、主体缩小 2.20 倍（见任务C）。
  reveal:  { kind: 'reveal', pos: { mode: 'dolly', total: 1.0, amp: 1.2, easing: 'easeInOutCubic', riseTotal: 1.0, rise: 8 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  /* ============================================================
   * 【第106轮·变焦家族】zoom_in / zoom_out / rack_focus —— 参数化
   * ------------------------------------------------------------
   * 契约：total(归一化有符号档位 ±1) × amp(基准幅度, **单位=倍率**) × easing
   *   实际 tan 比例因子 k(s) = 1 + total·amp·easing(s)
   *   实际角倍率 M(s) = 1 / k(s)   ← 「推近 1.67 倍」就是 M=1.667
   *
   * 【amp 为什么是「倍率」而不是「度」（任务A 核心结论）】
   *   针孔成像 tan(θ/2) = h/f ⇒ **焦距与 tan(θ/2) 成反比**，故 FOV 的自然单位是倍率。
   *   若 amp 用「度」：同样「推 10°」在 22° 镜头上是 1.72x、在 78° 镜头上只有 1.16x
   *   —— 同一参数在不同景别下效果差 48%，参数无法跨景别复用（这正是旧实现的病根）。
   *   摄影师的实际控制方式也正是**倍率/焦段**：变焦环刻度 16-35 / 24-70 本身就是
   *   焦距倍率（2.2x / 2.9x），而不是度数。故 amp 取倍率，与 pos 家族的「格」同构
   *   （都是「该分量的自然单位」），但**不可跨分量比较数值**。
   *
   * 【amp 基准的摄影学依据（对照真实变焦环）】
   *   zoom_in   amp=0.40 → M=1.667x  ≈ 35mm→58mm 一档推近
   *   zoom_out  amp=0.60 → M=0.625x  ≈ 35mm→22mm 一档拉宽（等效 1.6x 变宽）
   *   rack_focus amp=0.28 → M=1.389x  ≈ 35mm→48mm，**刻意比 zoom_in 弱**（见下）
   *
   * 【零回归保证】每行 total×amp 精确等于第103轮写死的 total 数值
   *   （−0.4 / +0.6 / −0.28），且 easing(0)=0 / easing(1)=1
   *   ⇒ at(0) 恒等于 curFov；at(1) 的**变化**是本次物理修正的预期收益
   *      （curFov=55 时 zoom_in: 33.000° → 34.691°，+1.691°，见验证脚本断言⑥）。
   *
   * 【floor/cap 已移除 —— 任务B 结论：它们是补丁不是参数】
   *   旧值 18 / 80 / 70 无摄影学依据，且导致**参数失效**：
   *   floor=18 时 curFov≤18 的镜头 zoom_in 的 total 完全失效
   *   （实测 curFov=18 → at(1) 仍 18.000°，Δfov 恒 0，静默无反馈）。
   *   改为全局物理域 FOV_DOMAIN=[12°,120°]（由 35mm 全画幅 h=12mm 反解，
   *   6.9mm~114mm 焦段范围）统一兜底，运镜行不再各写魔数。
   *   逐运镜 floor/cap **机制保留**（dolly_zoom 仍带 floor:20，本轮不动复合段），
   *   语义降级为可选的 artistic override。
   *
   * 【缓动选择依据】easeInOutSine —— 变焦是「机械匀速运动 + 起停变缓」：
   *   真实变焦环/跟焦操作员的起停都是渐变的，首尾一阶导为 0 消除生硬顿挫。
   *   与 pan/tilt 同选（同一物理直觉：机械云台/变焦环的起停特性一致）。
   * ============================================================ */
  zoom_in:    { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'zoom', total: -1, amp: 0.40, easing: 'easeInOutSine' }, duration: 2 },
  zoom_out:   { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'zoom', total:  1, amp: 0.60, easing: 'easeInOutSine' }, duration: 2 },
  // 【移焦·语义局限见 变焦家族参数化106.md 任务C】
  //   实测查证：全仓 js/ 无 depthOfField / bokeh / EffectComposer / ShaderPass 等后处理，
  //   **引擎无景深通道** ⇒ 「焦点在两主体间转移」无法用 FOV 表达。
  //   保留 FOV 近似但刻意**弱于 zoom_in**（M=1.389 vs 1.667），
  //   使「注意力轻微转移」与「明显推近」在观感上仍可区分。
  rack_focus: { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'zoom', total: -1, amp: 0.28, easing: 'easeInOutSine' }, duration: 2 },

  // —— 希区柯克变焦：推轨 + 视野反向（**唯一的真复合运动**：pos 与 fov 同时反向）——
  /* 【任务C·核心发现】改前的配置**方向是反的**，不是「近似」：
   *   改前：pos dolly total=-0.4 ⇒ 距离 ×0.6（推近）
   *         fov linear total=-0.3 ⇒ fov = curFov×0.7（**收窄**）
   *   而 CAMERA_RIG_ACTIONS.dolly_zoom.note 自己写的是「机位推近同时**FOV拉宽**」。
   *   两者矛盾。而希区柯克的物理定义是：推近 k 倍 ⇒ **拉宽** tan(θ'/2)=k·tan(θ/2)，
   *   使主体占画幅恒定、只有背景透视剧变。
   *   实测（基准 curFov=55°、baseDist=8.485 格，数值脚本 已归档/_analysis-combo106.mjs）：
   *     改前 主体占画幅 0.5660 → 1.4061 = **放大 2.4845 倍**（推近+变焦推近 = 双重放大）
   *     严格 55° → 81.891°，主体占画幅 0.5660 → 0.5660 = **恒定（误差 1e-16）**
   *   ⇒ 改前既不是希区柯克，也与自己的文档矛盾。本轮**修正**。
   *
   * 【两方案对照（任务C 要求给数值）】
   *   方案①「独立参数」：fov 也有自己的 total×amp，共享同一条缓动 s′，取 B 使**端点**相等
   *        B = 1/(1+A) - 1 = 2/3（A=-0.4）⇒ tan 空间 fov: 1+B·s′
   *        端点误差 0，但**中段主体尺寸偏小最多 6.25%**（s′=0.5 处 0.9375），
   *        且该偏差**随 total 幅度放大**（total=-1 时更大），景别越宽越明显。
   *   方案②「耦合反解」：fov 不设独立 total，改为由 pos 的**实际距离比**反解
   *        tan(θ(s)/2) = tan(θ₀/2) / k(s)，k(s) = 实际距离/基准距离
   *        ⇒ **逐点恒定**（浮点级误差），且与景别、与缓动曲线、与 total 幅度**全都无关**。
   *   ★ 采用方案②。理由：希区柯克的定义就是「主体尺寸恒定」这一**不变式**，
   *     不变式必须逐点成立才成立；方案①只是「端点对了」，中段仍在偷偷变焦。
   *     另：方案②对 ctx 里已有的 dollyFloor 夹持**自动免疫**（它读的是夹持后的实际距离），
   *     方案①做不到 —— 夹持会静默破坏方案①的中段不变式。
   *
   * 【fov.mode 裁决：新增 'dutch' 分支，'linear' 分支保留】
   *   'dutch' 分支 = tan 空间乘算（与变焦族 mode:'zoom' **同一数学**：tan(θ/2)=h/f），
   *   差别只在「乘什么」：变焦族乘常数比例，dutch 乘**距离比的倒数**。
   *   ⇒ 架构债在此还清：fov 通道**只有一套物理模型（tan 空间）**。
   *   'linear'（度空间）分支保留但**不再被任何内置运镜使用**（它隐含 tan(θ/2)∝θ 的错误假设），
   *   保留仅为不破坏外部自定义 rig 的向后兼容。
   *
   * 【floor:20 已移除 —— 它会破坏不变式，数值证据】
   *   curFov=12° 时耦合要求终态 fov=19.872°，floor:20 把它抬到 20.000° ⇒ 偏差 +0.645%，
   *   即在最广角端**恒等式被 artistic override 单方面破坏**。
   *   既然 dolly_zoom 的整个卖点就是那条不变式，就不该给它挂 override。
   *   改前之所以有 floor:20，是因为旧实现**收窄** fov（55→38.5），
   *   在长焦端可能撞到下限；新实现只会**拉宽** fov，永远不会撞下限 ⇒ floor 的存在理由已消失。
   *   全局兜底由 FOV_DOMAIN=[12,120]（atFov 末尾统一施加）承担，职责不变。 */
  dolly_zoom: { kind: 'dolly', pos: { mode: 'dolly', total: -1.0, amp: 0.4, easing: 'easeInOutSine' }, orient: { mode: 'lock' }, fov: { mode: 'dutch' }, duration: 2 },

  // —— 斜角：机位微抬（crane）+ **真实 roll 通道**（roll 由执行层 cameraCtrl.setRoll 单独施加）——
  /* 【任务D·架构裁决：roll 保持为「三分量之外的附加通道」，不并入 at(s)】
   *   at(s) 的返回结构 {pos, lookAt, fov} 被**三个消费者**解构：
   *     执行层 rigPath（cinematic.js:665 `pose.pos/lookAt/fov`）、
   *     小地图 computeTrajectoryPoints（cut-player.html:5951 `f.pos[0]`）、7 个验证脚本。
   *   加第 4 个自由度到 at(s) 会改动这三处的契约 —— 收益（形式统一）远小于
   *   破坏「同源数学」铁律的代价。**故 at(s) 签名与返回结构一律不动。**
   *   roll 改为**声明式**存在 def.roll（与 def.pos/def.orient/def.fov 平级），
   *   由 atRoll(s) 这个**独立导出**求值 —— 执行层/验证脚本可各自取用，互不干扰。
   *
   * 【roll 幅度与 pos 幅度的关系：正交，不挂钩（任务E）】
   *   roll 是「画面整体绕视线轴旋转」，画面上地平线的倾角**恰等于** roll 本身，
   *   与 fov（景别）、主体距离、主体占画幅**全都不相关**。
   *   对比 dolly：dolly 幅度**必须**跟景别走（否则怼脸/出画）。
   *   ⇒ roll 用「弧度」为单位且**不做景别自适应**，这是它与 pos 幅度在数学上的分界。
   *
   * 【amp=0.35 rad = 20.05° 的依据】
   *   电影荷兰角惯例：<10° 轻微（不安感）/ 10~20° 中度 / 20~30° 强烈（经典「眩晕」）/ >30° 失真。
   *   0.35 rad 落在「强烈」档下沿，是刻意的失衡构图（dutch angle 的 purpose 就是制造不安）。
   *   与 pos 的 crane total:4（抬 4 格）是**两个独立档位**：pos 抬机位制造俯角变化，
   *   roll 转机身制造地平线倾斜，二者物理来源不同（移动 vs 旋转），不设联动。
   *   pos 的 total×amp = 1×4 = 4 格，与改前 def.pos.total=4 逐位相等（零回归）。 */
  dutch_tilt: { kind: 'roll', pos: { mode: 'crane', total: 1.0, amp: 4, easing: 'easeInOutSine' }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, roll: { mode: 'roll', total: 1.0, amp: 0.35, easing: 'easeInOutSine' }, duration: 2 },
};

/**
 * V2 运镜轨迹求值器 —— 三分量正交分解的核心。
 *
 * 与 V1 rigTrajectory 的本质区别：
 *   V1 把每个运镜写成「一条完整轨迹」，朝向被硬绑在 center 上（lock()），
 *      所以 pan 类只能靠「绕主体转」表达 → 退化成环绕。
 *   V2 把朝向提升为独立分量：orient.mode='yaw' 时**位置完全不动**，
 *      只在原朝向上叠加偏航增量 —— 这才是摇镜。
 *
 * @param {string} rig   RIG_V2 的 key
 * @param {object} ctx   { subject:{x,y,z}, curPos:[x,y,z], curFov, curLookAt:[x,y,z] }
 * @param {object} [opts] { duration, rigParams, whipTo, whipToDir }
 *        · duration   语境覆盖时长（如 whip_pan 转场用更短时长）
 *        · rigParams  **第107轮·外部参数覆盖**（见下方 resolveRigParams 注释）
 *        · whipTo     甩摇目标朝向（第106轮已实现，支持数字 | {yaw|targetYaw|lookAt}）
 * @returns {{ duration, rig, kind, at:(s)=>{pos,lookAt,fov}, atPos, atOrient, atFov, atRoll }}
 */
/**
 * 【第107轮·外部参数覆盖】把 opts.rigParams 浅合并到 RIG_V2 的分量定义上。
 *
 * 【为什么必须有这个函数 —— 否则参数是"假参数"】
 *   第106轮建好了 total×amp×easing 三参数，`at(s)` 也真消费它们（离线验证过 amp 减半 → 幅度减半）。
 *   但**外部没有任何入口能改它们**：UI 侧边栏只有运镜按钮（renderRigGrid），
 *   没有幅度滑杆，用户点"左摇"永远是固定 30°。
 *   ⇒ 建好了可调的水龙头，却没装阀门。本函数就是那个阀门。
 *
 * 【铁律一：绝不污染 RIG_V2 全局表】
 *   RIG_V2 是模块级单例，被所有运镜、所有消费者共享。若直接 `def.pos.total = x`，
 *   则**一次 UI 调节会永久改写全局默认**，后续所有播放都用被改过的值 —— 这是灾难。
 *   故本函数返回**深拷贝**（各分量对象各拷一份），零副作用。
 *
 * 【铁律二：undefined = 不覆盖】
 *   UI 未提供的字段一律保持 RIG_V2 默认值（缺省即零回归），
 *   而不是"重置为 0"或"变成 undefined 参与运算"。这是参数覆盖的通用语义。
 *
 * 【覆盖粒度：一个 total/amp/easing 同时作用于「主分量」】
 *   多数运镜只有一个非-hold 分量（如 pan_left 只动 orient、dolly_in 只动 pos），
 *   故单个 total 足以覆盖。但 dolly_zoom 动 pos+fov 两个分量、reveal 动 pos 的
 *   dolly+rise 两个子幅度，故提供**分量限定**写法（见下），
 *   避免"改 fov 却连 pos 一起改了"这种误伤。
 *
 * @param {object} defRaw   RIG_V2[rig] 原始定义（不修改它）
 * @param {object} [params] 外部覆盖参数，缺省/空 ⇒ 原样返回 defRaw（零回归）
 * @returns {object} 合并后的分量定义（可能是 defRaw 本体，当无覆盖时）
 */
export function resolveRigParams(defRaw, params) {
  if (!defRaw) return defRaw;
  if (!params || typeof params !== 'object') return defRaw;

  // 按需拷贝：只有真提供了覆盖字段才新建对象，全无覆盖时零分配、零回归
  const needMain   = params.total != null || params.amp != null || params.easing != null;
  const needPos    = params.pos && typeof params.pos === 'object';
  const needOrient = params.orient && typeof params.orient === 'object';
  const needFov    = params.fov && typeof params.fov === 'object';
  const needRoll   = params.roll && typeof params.roll === 'object'
                  || params.rollTotal != null;
  const needRise   = params.riseTotal != null;

  if (!needMain && !needPos && !needOrient && !needFov && !needRoll && !needRise) {
    return defRaw;   // ← 零覆盖：直接返回原引用，行为与第106轮逐位相同
  }

  /* ============================================================
   * 【第107轮·主覆盖的写入目标：先定目标、再只拷贝那一个】
   * ------------------------------------------------------------
   * 【踩坑·自测第⑤条断言抓到的真缺陷】初版写成
   *   「needMain 时把 pos/orient/fov 都拷贝一份」，看似安全，实则有两个问题：
   *     ① 无谓分配 —— 大多数运镜只有一个非-hold 分量，拷贝另外两个是浪费；
   *     ② 更严重：若只拷贝 pos（如本初版），而 pickTarget() 选中的是 **orient**
   *        （pan_left 就是这种：pos=hold, orient=yaw），则写入落到**未拷贝的原引用**上
   *        ⇒ **污染模块级 RIG_V2 单例**，后续所有播放都用被改过的值。
   *   第⑤条断言（全局表零污染）在实测中确实报出 after=-0.9，证实了这个缺陷。
   *
   * 【正确做法】把「选主分量」提到拷贝之前，只拷贝真正会被写的那一个：
   *   needMain ⇒ 先按 pos→orient→fov 顺序定出 targetKey，再只拷贝 targetKey 对应的分量。
   *   这样既零污染（target 必是副本），又零多余分配。
   * ============================================================ */
  const mainKey = (() => {
    // 优先选 roll：荷兰角（dutch_tilt）的主要效果是地平线倾斜，不是升降
    //   如果先选 pos（crane 升降），用户调幅度会调升降而不是倾斜 —— 语义错位
    if (defRaw.roll    && defRaw.roll.mode    !== 'hold') return 'roll';
    if (defRaw.pos     && defRaw.pos.mode     !== 'hold') return 'pos';
    if (defRaw.orient  && defRaw.orient.mode  !== 'hold') return 'orient';
    if (defRaw.fov     && defRaw.fov.mode     !== 'hold') return 'fov';
    return 'pos';   // 全 hold：退回 pos（覆盖无实际效果，但仍不污染）
  })();

  // 浅拷贝各分量：只拷贝「确实会被写入」的那些，未改的保持原引用（省分配）
  const pos    = (needMain && mainKey === 'pos')    || needPos    || needRise
                 ? { ...defRaw.pos } : defRaw.pos;
  const orient = (needMain && mainKey === 'orient') || needOrient
                 ? { ...defRaw.orient } : defRaw.orient;
  const fov    = (needMain && mainKey === 'fov')    || needFov
                 ? { ...defRaw.fov } : defRaw.fov;
  const roll   = needRoll && defRaw.roll
                 ? { ...defRaw.roll } : defRaw.roll;

  // —— 主覆盖：total / amp / easing 落到「第一个非-hold 分量」（mainKey 已定）——
  if (needMain) {
    const t = mainKey === 'pos' ? pos : mainKey === 'orient' ? orient : mainKey === 'fov' ? fov : roll;
    if (t) {
      // 【不写入 undefined】只有显式给值才写，保持"undefined=不覆盖"的语义
      if (params.total != null)  t.total  = params.total;
      if (params.amp != null)    t.amp    = params.amp;
      if (params.easing != null) t.easing = params.easing;
    }
  }

  // —— 分量限定覆盖：params.pos / params.orient / params.fov（细粒度，可分别调）——
  const applyScoped = (target, scoped) => {
    if (!target || !scoped) return;
    if (scoped.total != null)   target.total   = scoped.total;
    if (scoped.amp != null)     target.amp     = scoped.amp;
    if (scoped.easing != null)  target.easing  = scoped.easing;
    if (scoped.floor != null)   target.floor   = scoped.floor;
    if (scoped.cap != null)     target.cap     = scoped.cap;
  };
  applyScoped(pos,    needPos    ? params.pos    : null);
  applyScoped(orient, needOrient ? params.orient : null);
  applyScoped(fov,    needFov    ? params.fov    : null);
  applyScoped(roll,   needRoll   ? params.roll   : null);

  // —— 平铺的 rollTotal：等价于 roll.total（单分量，无需限定写法）——
  if (params.rollTotal != null && roll) roll.total = params.rollTotal;

  return { ...defRaw, pos, orient, fov, ...(roll ? { roll } : {}) };
}

export function rigTrajectoryV2(rig, ctx = {}, opts = {}) {
  const defRaw = RIG_V2[rig];
  const def = resolveRigParams(defRaw, opts.rigParams);
  const subject = ctx.subject || { x: 0, y: EYE_LEVEL, z: 0 };
  const center = [subject.x, subject.y != null ? subject.y : EYE_LEVEL, subject.z];
  // 初始机位：调用方给的 curPos 是权威（语境相关，不能假设任何默认值）
  const cur = ctx.curPos || [center[0] + 6, center[1] + 3, center[2] + 6];
  const curFov = ctx.curFov != null ? ctx.curFov : 55;
  const D = opts.duration != null ? opts.duration : (def ? def.duration : 2);

  if (!def) {
    // 未知运镜：退化为「原地不动」（与 camera_rig default 的 warn 行为一致，不静默产生假轨迹）
    return { duration: D, rig, kind: 'unknown', at: () => ({ pos: cur.slice(), lookAt: center.slice(), fov: curFov }) };
  }

  // —— 球坐标基准：严格照抄 V1 _orbitAround 的推导，保证 V1↔V2 同源 ——
  //
  // 【踩坑·第103轮自测抓到】初版误写成 `atan2(center.x-cur[0], center.z-cur[2])`
  //   （**主体相对机位**的方位角），与 V1 的 `atan2(-dx, dz)`（**机位相对主体**）
  //   方向相反 —— 两者差 π，导致所有 orbit/dolly 类运位起算点错半个圆，
  //   V1↔V2 对照全项差 12~26 格。铁律重申：fx=-sin(az), fz=cos(az)，
  //   az 恒为「机位相对主体」的方位角，不可用反向量。
  const dx0 = cur[0] - center[0], dz0 = cur[2] - center[2];
  const baseDist = Math.hypot(dx0, dz0);
  const baseAz = baseDist > 1e-6
    ? Math.atan2(-dx0, dz0)          // ← 与 V1 _orbitAround:327 完全一致
    : 0;
  // 初始视线偏航（摇镜分量的基准）：机位看向主体的方向，atan2(dx, dz) 约定。
  // 与 baseAz 差一个「取负 + 换序」的关系：baseAz 描述机位在哪儿，
  // baseYaw 描述镜头朝哪儿 —— 二者互为反向，不可混用。
  const baseYaw = (ctx.curLookAt && Math.hypot(ctx.curLookAt[0] - cur[0], ctx.curLookAt[2] - cur[2]) > 1e-6)
    ? Math.atan2(ctx.curLookAt[0] - cur[0], ctx.curLookAt[2] - cur[2])
    : Math.atan2(-dx0, -dz0);

  /* ============================================================
   * 【第106轮·摇镜家族】朝向分量的参数解析 + whipTo 反解
   * ------------------------------------------------------------
   * 【实际幅度】orientAmp = total × amp  （线性叠加，无隐藏系数）
   *   amp 缺省 1 ⇒ 未参数化的既有运镜（orbit 家族等）逐点不变。
   * 【基准俯仰 basePitch】第106轮新增 —— 实测缺陷修复所需，见下方 yaw 分支注释。
   * 【whipTo 反解】见下方 orientWhipToDeg()。
   * ============================================================ */
  const orientAmp = (def.orient.total != null ? def.orient.total : 1)
                  * (def.orient.amp != null ? def.orient.amp : 1);

  /**
   * 初始视线的俯仰角（弧度）。atan2(dy, 水平距离) —— 与 baseYaw 同源同约定。
   *
   * 【为什么必须引入 basePitch · 第106轮实测抓到的缺陷】
   *   第103轮的 yaw 分支写死 `lookAt[1] = center[1]`，即**无条件把视线拉平到主体中心高度**。
   *   后果：相机原本俯视 19.47°（curPos.y=20 高于 curLookAt.y=17）时，
   *   pan_left 在 s=0 瞬间把俯仰「吞掉」归零 —— 实测 at(0).lookAt 被改写成主体中心，
   *   仰角从 -19.47° 跳到 0°，这是一次**非摇镜运动的伪俯仰瞬跳**。
   *   正交分解的铁律是「orient 只动 yaw 通道，pitch 必须原样透传」，
   *   故正确做法是以 basePitch 为基准做**增量**旋转，而非重算绝对仰角。
   */
  const basePitch = (() => {
    if (ctx.curLookAt) {
      const hz = Math.hypot(ctx.curLookAt[0] - cur[0], ctx.curLookAt[2] - cur[2]);
      if (hz > 1e-6) return Math.atan2(ctx.curLookAt[1] - cur[1], hz);
    }
    return 0;
  })();

  /**
   * whipTo 反解：由「目标朝向」反推本镜头的偏航总幅度（弧度）。
   *
   * 【数学形式】yaw 分量是 baseYaw 上的**加法**：
   *     yaw(s) = baseYaw + yawTotal · s
   * 要终态命中目标朝向 θ_target（wrap 到 (-π, π]）：
   *     yawTotal = wrapPi(θ_target − baseYaw)
   * 反解是**精确解**（不是近似），因为整条链路只有一次加法 ——
   *   故 at(1) 的朝向与 θ_target 的误差 = 浮点误差量级（1e-16 rad），
   *   远优于验证要求的 0.5°。
   *
   * 【θ_target 的两种来源】
   *   ① opts.whipTo = 数字 → 直接当作目标偏航角（弧度）
   *   ② opts.whipTo = { yaw } | { lookAt:[x,y,z] } | { targetYaw }
   *      lookAt 形式最实用：调用方给出**下一个镜头的注视点**（可由 resolveShotPose 产出），
   *      本函数按 atan2(dx,dz) 换算出目标偏航 —— 与 baseYaw 同一约定，零换算歧义。
   *
   * 【方向选择】默认取**最短路径**（结果落在 (-π,π]）。
   *   甩摇有时需要「反向多转」制造更强的动势，故支持 opts.whipToDir:'long'，
   *   把它推到 (+π, 2π) 或 (-2π, -π) —— 仍是精确解，只是选另一条等效路径。
   *
   * 【不改变 at(s) 签名】本函数只在 rigTrajectoryV2 内部、构建 traj 时求值一次，
   *   结果作为常量喂给 atOrient；at(s) 的签名与调用方式完全不变。
   */
  function orientWhipToDeg() {
    const spec = opts.whipTo;
    if (spec == null) return null;
    let targetYaw;
    if (typeof spec === 'number') {
      targetYaw = spec;
    } else if (Array.isArray(spec.lookAt)) {
      // 目标注视点 → 目标偏航（与 baseYaw 同一 atan2(dx,dz) 约定，d 为视线长）
      const dx = spec.lookAt[0] - cur[0], dz = spec.lookAt[2] - cur[2];
      if (Math.hypot(dx, dz) <= 1e-6) return null;   // 目标与机位同位 → 无解，退回固定幅度
      targetYaw = Math.atan2(dx, dz);
    } else {
      targetYaw = spec.yaw != null ? spec.yaw : spec.targetYaw;
    }
    if (targetYaw == null || !Number.isFinite(targetYaw)) return null;
    // wrap 到 (-π, π]：最短路径
    let delta = targetYaw - baseYaw;
    delta = ((((delta + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    if (delta <= -Math.PI) delta = Math.PI;
    // 反向长路径：改走「另一侧」，即 delta ∓ 2π。
    // 【第106轮自测抓到的错】初版写成 `delta += 2π`（delta>0 时），结果是最短路径
    //   163.648° 变成 523.648°（>2π，是**同向多绕一圈**，不是反向），
    //   实测由 sweptYaw 累加测出 523.648° 而非期望的 196.352°。
    //   正确：delta>0 时减去 2π（得到 −196.352°，即反向的那条路）；
    //   delta<0 时加上 2π（得到 +196.352°）。两者都满足 |delta_long| = 360° − |delta_short|。
    if (opts.whipToDir === 'long') {
      if (delta > 0) delta -= 2 * Math.PI;
      else if (delta < 0) delta += 2 * Math.PI;
    }
    return delta;
  }

  /** whipTo 生效时的偏航总幅度（优先于 table 的 total×amp） */
  const whipTotalDeg = orientWhipToDeg();

  // ================= 位置分量 =================
  //
  // 【第106轮·参数化】统一入口：先解出「实际幅度」与「缓动后进度」，再进各 mode 分支。
  //   实际幅度 = (total ?? 1) × (amp ?? 1)   ← 缺省均为 1 ⇒ 未参数化的既有运镜逐点不变
  //   s'       = easing(s)                  ← 缓动作用在 s 上，不是作用在结果上
  //
  // 【为什么 amp 缺省为 1 而不是必填】
  //   缺省 1 ⇒ 未声明 amp 的既有写法（如 V1 遗留或外部自定义 rig）逐点不变。
  //   【第106轮·复合家族修正】此前本注释写的是「orbit 的 total 是弧度、不读 amp」——
  //   那是**契约不一致的补丁**：同一个 total 字段在 dolly/truck/crane 里是「无量纲档位」，
  //   在 orbit 里却是「弧度实际量」，导致 UI 无法用统一的滑杆表达幅度。
  //   现已统一：orbit 也走 total(档位) × amp(弧度)，见 arc / spiral_up 行。
  const posAmp = (def.pos.amp != null) ? def.pos.amp : 1;
  const posTotal = (def.pos.total != null) ? def.pos.total : 1;
  // 各 mode 的实际幅度（total × amp 线性叠加，无隐藏系数；单位随 mode 而定）
  const ampDolly = posTotal * posAmp;                                   // 单位：倍（距离比例）
  const ampTruck = posTotal * posAmp;                                   // 单位：格
  const ampCrane = posTotal * posAmp;                                   // 单位：格
  const ampOrbit = posTotal * posAmp;                                   // 单位：弧度（第106轮复合家族）
  // pos 通道内的第二子幅度（升降）：riseTotal(档位) × rise(格)，缺省 riseTotal=1
  //   ⇒ reveal 与 spiral_up 共用同一契约（reveal 是第106轮移动家族立的先例）
  const ampRise = ((def.pos.riseTotal != null ? def.pos.riseTotal : 1)) * (def.pos.rise || 0);
  // dolly 距离下限：由 fov 反解（见 rigDollyMinDist 注释），随 fov 自适应
  const dollyFloor = rigDollyMinDist(curFov);

  function atPos(sRaw) {
    // 缓动统一在 s 上做一次（s' = easing(s)），三个分支共用 —— 契约第 5 条
    const s = easeComponentS(def.pos, sRaw);
    const pm = def.pos.mode;
    if (pm === 'hold') return cur.slice();
    if (pm === 'orbit') {
      // 绕主体转：与 _orbitAround 同源约定（fx=-sin(az), fz=cos(az)）
      // 【第106轮·复合家族】orbit 改为消费 total×amp（单位：弧度），与其余 mode 契约一致。
      //   零回归：arc 的 1×2π、spiral_up 的 1×4π 与改前 def.pos.total 逐位相等。
      const az = baseAz + ampOrbit * s;
      const r = Math.max(0.5, baseDist);
      // 升降量走 ampRise（riseTotal×rise），与 dolly 分支的 reveal 同一条契约
      const y = cur[1] + ampRise * s;
      return [center[0] - Math.sin(az) * r, y, center[2] + Math.cos(az) * r];
    }
    if (pm === 'dolly') {
      // 径向推拉：沿「机位→主体」方向缩放水平距离（球面坐标语义，与 V1 radiusScale 一致）
      // 【第106轮】k = 1 + (total×amp)·s'；amp 单位 = 倍（水平距离的比例）
      const k = 1 + ampDolly * s;
      // 【第106轮·距离下限保护】由 fov 反解的最小安全距离，而非第103轮的写死 0.5。
      //   无保护时 baseDist=3 会被算到 1.5 格（人物占画幅 3.2 倍 = 怼脸）；
      //   有保护时停在 3.43 格（占画幅 1.4 倍 = 五官仍可辨）。
      //   生效方向：只要**结果距离**低于 floor 就夹住，与 k 的符号无关。
      //   实测：dolly_out 在 baseDist=1.2 时 bd×1.6=1.92 < floor 3.43，也会被夹
      //   （此时主体原本占画幅 4.0 倍=严重怼脸，夹到 3.43 反而是修正而非误伤）。
      //   baseDist≥8 时两者都远大于 floor，行为与第103轮完全一致（零回归）。
      const r = Math.max(dollyFloor, baseDist * k);
      const az = baseAz;
      // 【第106轮】rise 归一化：riseTotal(档位) × rise(格)。dolly_zoom 无 rise → 0，行为不变。
      const y = cur[1] + ampRise * s;
      return [center[0] - Math.sin(az) * r, y, center[2] + Math.cos(az) * r];
    }
    if (pm === 'truck') {
      // 水平平移：沿**视线的切向**（垂直于机位→主体方向）——「主体在画面里平移」。
      //
      // 【踩坑·第103轮自测抓到】初版写成 `sin(baseAz+π/2), cos(baseAz+π/2)`，
      //   期望借「转 90°」拿到切向，但实际算出的 (0.707,0.707) 与视线**平行**
      //   （点积 -8.49，cos=±1）—— 因为基向量 (fx,fz)=(-sin az, cos az) 本身就是
      //   「机位→主体」方向，再叠一个 +90° 反而转回了原方向。
      // 正确做法：直接把基向量转 90°，即切向 = (-fz, fx)。无需角度运算，零歧义。
      // 【第106轮】位移 = 切向 × (total×amp) × s'，amp 单位 = 格。
      const fx = -Math.sin(baseAz), fz = Math.cos(baseAz);   // 视线方向（机位→主体）
      const tx = -fz, tz = fx;                                 // 切向（视线转 90°）
      const d = ampTruck * s;
      return [cur[0] + tx * d, cur[1], cur[2] + tz * d];
    }
    if (pm === 'crane') {
      // 纯垂直升降：位移 = (total×amp) × s'，amp 单位 = 格。
      // 【第106轮】不设下限保护（依据：见 移动家族参数化106.md 任务A-5）
      //   pedestal_down 在 dist=3 时 4 格升降即超出半画幅，但**朝向下压/上仰**是
      //   刻意的构图变化而非「怼脸」错误 —— 与 dolly 的下限保护不是同一类风险，不应混为一谈。
      return [cur[0], cur[1] + ampCrane * s, cur[2]];
    }
    return cur.slice();
  }

  // ================= 朝向分量 =================
  function atOrient(sRaw, pos) {
    // 【第106轮】缓动统一在 s 上做（s' = easing(s)）—— 契约第 5 条。
    //   与位置分量各自独立做一次（而不是在 at() 里做一次再分发），
    //   是因为 atPos/atOrient 也可能被单独调用（当前无外部消费者，但签名保留）。
    //   两者用同一 comp 的 easing，结果一致 ⇒ 三分量天然同步。
    const s = easeComponentS(def.orient, sRaw);
    const om = def.orient.mode;
    if (om === 'hold') {
      // 保持初始朝向
      return ctx.curLookAt
        ? ctx.curLookAt.slice()
        : [center[0], center[1], center[2]];
    }
    if (om === 'lock') {
      // 锁主体：位置到主体的视线（摇完/环绕完都仍看着主体）
      return [center[0], center[1], center[2]];
    }
    if (om === 'yaw') {
      // **摇镜核心**：机位不动，初始朝向叠加**偏航**增量。
      // 注意这里用的是 baseYaw（初始视线方位）而非主体方位 —— 摇镜的语义是
      // 「镜头在原地转」，转多少由运镜决定，与主体在哪无关。
      //
      // 【第106轮·缺陷修复】原来写死 `lookAt[1] = center[1]`，会**吞掉初始俯仰**：
      //   相机高于注视点时（俯视状态），s=0 瞬间仰角被拉平 → 伪俯仰瞬跳。
      //   改为在 basePitch 上做增量，pitch 通道严格透传（正交分解铁律）。
      //   回归性：curLookAt 就在主体中心时 basePitch 复现原值，端点逐点不变。
      const yawTotal = whipTotalDeg != null ? whipTotalDeg : orientAmp;
      const yaw = baseYaw + yawTotal * s;
      const d = Math.max(0.5, baseDist);
      const cp = Math.cos(basePitch);
      return [pos[0] + Math.sin(yaw) * cp * d,
              pos[1] + Math.sin(basePitch) * d,
              pos[2] + Math.cos(yaw) * cp * d];
    }
    if (om === 'pitch') {
      // 俯仰摇：机位不动，视线在**垂直面内**摆动（yaw 通道零变化）。
      //
      // 【第106轮·缺陷修复】原来返回 `[center.x, center.y+sin(pitch)·d, center.z]`：
      //   ① 隐含把视线**拽向主体水平位置**（center.xz），于是 ctx.curLookAt 偏离主体时
      //      会顺带改 yaw —— 违反「pitch 只动 pitch 通道」的正交铁律；
      //   ② 以 center 为原点 ⇒ 实测 Δelev 非对称：tilt_up +27.80° / tilt_down −21.01°
      //      （名义都是 30°），因为它算的是「相对主体中心的绝对仰角」而非「相对初始视线的增量」。
      //   改为：以 pos 为原点、baseYaw 固定、俯仰角 = basePitch + 幅度×s'，
      //   于是 Δyaw 恒为 0、Δelev 恒等于 total×amp（严格对称，误差 = 浮点级）。
      const pitch = basePitch + orientAmp * s;
      const d = Math.max(0.5, baseDist);
      const cp = Math.cos(pitch);
      return [pos[0] + Math.sin(baseYaw) * cp * d,
              pos[1] + Math.sin(pitch) * d,
              pos[2] + Math.cos(baseYaw) * cp * d];
    }
    return [center[0], center[1], center[2]];
  }

  // ================= 视野分量 =================
  /**
   * 视野分量求值 —— 第106轮·变焦家族参数化 + **物理模型修正**。
   *
   * 【at(s) 签名不变】本函数仍是 atFov(s)，返回值仍是 number（度）。
   *   改动只发生在**内部数学**，at / atPos / atOrient / atFov 四个导出签名一律不动
   *   —— 这是「同源数学」铁律（执行层 rigPath / 小地图 / 验证脚本三处共用）的硬要求。
   *
   * 【① 为什么从「度空间乘算」改成「tan 空间乘算」（任务A 核心结论）】
   *   旧实现（度空间乘算）：f = curFov × (1 + total·totalAmp·s')
   *     隐含假设「角倍率 = fov 之比」，即 tan(θ/2) ∝ θ。仅在 θ→0 时成立。
   *   物理正确的关系：针孔成像 tan(θ/2) = h / f  ⇒  **焦距 f 与 tan(θ/2) 成反比**。
   *     设角倍率 M = f_end / f_start = tan(θ_start/2) / tan(θ_end/2)，
   *     反解得 θ_end = 2·arctan( tan(θ_start/2) / M )。
   *   于是把模型写成「tan 空间乘算」即可同时满足两端：
   *     tan(θ(s)/2) = tan(θ₀/2) × k(s)，其中 k(s) = 1 + total·amp·s'
   *     ⇒ θ(s) = 2·arctan( tan(θ₀/2)·k(s) )   ← 本实现
   *   该式在数学上**恒等于**「角倍率 M(s) = 1/k(s)」，与景别完全无关。
   *
   * 【② 实测证据：修正前后 total 的「景别一致性」对比】
   *   zoom_in(total=-0.4) 在 curFov = 22/28/34/55/78 下：
   *     旧（度空间）实际角倍率 = 1.2273 / 1.5742 / 1.6992 / 1.7574 / 1.8713
   *                            ⇒ 跨度 1.2273~1.8713，**离散 52.5%**（缺陷）
   *     新（tan 空间）       = 1.6667 / 1.6667 / 1.6667 / 1.6667 / 1.6667
   *                            ⇒ 离散 2.2e-14%（浮点级，即完全一致）
   *   含义：旧模型里「同一个 total=-0.4」在长焦端只推 1.23 倍、在广角端推 1.87 倍，
   *   **参数不可跨景别复用**；新模型下 total 获得「精确角倍率」语义。
   *   详见 变焦家族参数化106.md 任务A 与验证脚本断言⑥。
   *
   * 【③ amp 的单位：倍率（无量纲），不是「度」—— 这是与 pos 家族的关键差异】
   *   pos 家族的 amp 是「格」（世界坐标，有量纲）；
   *   而 fov 的自然单位是**倍率**：total×amp 的绝对数值毫无物理意义，
   *   有意义的是它与 1 的**比值** k−1。k=0.6 ⇔ 推近 1.667 倍（角倍率）。
   *   若把 amp 定义成「度」，则「推 10°」在 22° 镜头与 78° 镜头上
   *   对应完全不同的角倍率（1.72x vs 1.16x）—— 正是任务A 要消除的病根。
   *   摄影师的实际控制方式也是**倍率/焦段**（推近一档 = 1.4x~2x），
   *   镜头上的变焦环刻度（16-35mm、24-70mm）本身就是**焦距倍率**而非度数。
   *
   * 【④ 缓动】作用于 s 本身（s' = easing(s)），复用 MOVE_POS_EASING（单一事实源）。
   *   所有表内曲线满足 easing(0)=0 / easing(1)=1 ⇒ 端点永不受缓动影响。
   *   zoom 选 easeInOutSine：变焦是**机械匀速运动 + 起停软**，
   *   与 pan/tilt 同理（真实变焦环/跟焦操作员起停都是渐变的）。
   *
   * 【⑤ fov 通道的三种 mode 与架构债的还清（任务C 裁决）】
   *   'zoom'   tan 空间乘算（变焦族）：tan(θ(s)/2) = tan(θ₀/2)·(1+total·amp·easing(s))
   *   'dutch'  tan 空间 × **距离比倒数**（希区柯克，本轮新增）：
   *            tan(θ(s)/2) = tan(θ₀/2) · baseDist / dist(s)
   *            其中 dist(s) 取自 **atPos 的实际输出**（含 dollyFloor 夹持后的真实距离），
   *            不是 1+total·amp 的名义值 —— 这正是它对下限保护免疫的原因。
   *            该式即「主体占画幅恒定」的不变式：fraction = H/(2·dist·tan(θ/2))，
   *            代入上式后 fraction(s) ≡ H/(2·baseDist·tan(θ₀/2)) = 常数（与 s 无关）。
   *   'linear' 度空间乘算（第103轮原实现）：**已无内置运镜使用**。
   *            它隐含「角倍率 = fov 之比」即 tan(θ/2)∝θ 的错误假设（仅 θ→0 成立），
   *            且正是它让 dolly_zoom 变成「推近+收窄」的双重放大（见 dolly_zoom 行）。
   *            保留仅为向后兼容外部自定义 rig，不删（删除是破坏性变更，超出本轮授权）。
   */
  function atFov(sRaw) {
    const mode = def.fov.mode;
    if (mode === 'dutch') {
      // —— 希区柯克变焦：fov 由 pos 的**实际**水平距离比反解 ——
      // 【为什么必须读 atPos 的实际输出而不是名义 k】dolly 分支有 dollyFloor 夹持
      //   （rigDollyMinDist(curFov)，近景时会把距离抬回安全值）。
      //   若用名义 k 反解 fov，夹持发生处 fov 会与真实距离脱钩 ⇒ 主体尺寸在那一段偷偷变化。
      //   实测 baseDist=3、curFov=55 时：名义 k=0.6 ⇒ 名义距离 1.8 被夹到 3.4303，
      //   真实距离比 = 3.4303/3 = 1.1434（>1，实际是**拉远**），
      //   用名义值会把 fov 算成 2·atan(tan(27.5°)/0.6)=81.89°（大幅拉宽），
      //   而正确值是 2·atan(tan(27.5°)/1.1434)=48.66°。差 33° —— 足以让主体尺寸变化 2 倍。
      const p = atPos(sRaw);
      const distNow = Math.max(1e-6, Math.hypot(p[0] - center[0], p[2] - center[2]));
      const halfTan0 = Math.tan(rigFovClamp(curFov) * Math.PI / 360);
      // 不变式：tan(θ/2)·dist = tan(θ₀/2)·baseDist  ⇒ 主体占画幅恒定
      // 数值形式取「baseDist/distNow」而非「1/k」：distNow 已含下限保护，前者更直白且免去 k 的符号问题。
      let f = 2 * Math.atan(halfTan0 * (baseDist / distNow)) * 180 / Math.PI;
      // 【为什么 dolly_zoom 不允许 floor/cap】见 dolly_zoom 行：floor:20 在 curFov=12 时
      //   会把耦合要求的 19.872° 抬到 20°（+0.645%），单方面破坏不变式。
      //   但仍保留 artistic override 机制本身（其他运镜/外部自定义 rig 可能用）。
      if (def.fov.floor != null) f = Math.max(def.fov.floor, f);
      if (def.fov.cap != null) f = Math.min(def.fov.cap, f);
      return rigFovClamp(f);
    }
    if (mode === 'zoom' || mode === 'linear') {
      // 实际幅度 = total × amp（契约第 3 条）。amp 缺省 1 ⇒ 与未参数化写法等价。
      const total = def.fov.total != null ? def.fov.total : 0;
      const amp = def.fov.amp != null ? def.fov.amp : 1;
      const k = 1 + total * amp * easeComponentS(def.fov, sRaw);
      let f;
      if (mode === 'zoom') {
        // —— tan 空间乘算（物理正确）：角倍率 M = 1/k，与景别无关 ——
        //   k 必须为正：k≤0 意味着 tan(θ/2)≤0，物理上不存在（θ→0 即无穷变焦）。
        //   负 k 只可能来自「用户把 total×amp 调到 < −1」的越界参数，
        //   此时钳到极小正数得到「接近 0° 的合法最小视野」，而不是产生负 FOV。
        const kk = Math.max(k, ZOOM_K_MIN);
        const halfTan = Math.tan(rigFovClamp(curFov) * Math.PI / 360);
        f = 2 * Math.atan(halfTan * kk) * 180 / Math.PI;
      } else {
        // —— 度空间乘算（第103轮原实现）：dolly_zoom 专用，保持逐点不变 ——
        f = curFov * k;
      }
      // artistic override（可选，默认不写）：先于全局域生效，语义是「美术额外收窄」
      if (def.fov.floor != null) f = Math.max(def.fov.floor, f);
      if (def.fov.cap != null) f = Math.min(def.fov.cap, f);
      // 全局物理兜底（任务B）：保证输出永远落在 FOV_DOMAIN 内
      return rigFovClamp(f);
    }
    return rigFovClamp(curFov);
  }

  // ================= roll 通道（附加自由度，不进 at(s)）=================
  /**
   * roll（绕视线轴翻滚角，弧度）求值 —— 唯一的第四通道消费者：dutch_tilt。
   *
   * 【为什么 atRoll 独立导出、at(s) 不增加 roll 字段（任务D 架构裁决）】
   *   at(s) 的返回结构 {pos, lookAt, fov} 被**三个消费者**按位置解构：
   *     ① 执行层 rigPath  cinematic.js:665  `pose.pos[0] / pose.lookAt / pose.fov`
   *     ② 小地图        cut-player.html:5951 `f.pos[0] / f.pos[2]`
   *     ③ 7 个验证脚本   `t.at(s).pos` 等
   *   若把 roll 并入 at(s) 的返回值，这三处虽然「多一个字段」在 JS 里不会报错，
   *   但会**改变契约的语义边界**：at(s) 从「相机在空间中的位姿」变成「相机位姿 + 机身姿态」，
   *   而 roll 在物理上不属于相机**位姿**（位姿 = 位置 + 朝向；roll 是绕光轴的**自转**，
   *   与相机「朝哪儿看」正交 —— 这也是 roll 不并入 orient 的原因）。
   *   更关键：小地图画的是**地面轨迹**（俯视 pos.xz），roll 在俯视图里**不可见**，
   *   把它塞进 at(s) 会诱使未来把小地图「画 roll」——那是在画一个正交于俯视投影的量。
   *   ⇒ 结论：**at(s) 签名与返回结构绝对不动**（三个消费者的契约零破坏），
   *     roll 以「平行导出函数」的形式提供，需要它的执行层显式取用。
   *
   * 【幅度的物理性质（任务E 的定量依据）】
   *   roll 是纯角度量：画面上地平线的倾角**恰等于** roll 本身，
   *   与 fov（景别）、主体距离、主体占画幅**全都无关**。
   *   对比 dolly：dolly 幅度必须随景别自适应（否则怼脸/出画，见 rigDollyMinDist）。
   *   ⇒ roll 的 amp 单位是「弧度」且**不做景别反解**，这是它与 pos 幅度的数学分界。
   *
   * 【与 pos 的关系：正交，不联动】
   *   dutch_tilt 的 pos 抬 4 格（移动 → 俯角变化）与 roll 转 0.35 rad（自转 → 地平线倾斜）
   *   物理来源不同、量纲不同（格 vs 弧度），不设任何耦合。
   *   唯一共享的是**时间轴**：两者用同一条缓动曲线 ⇒ 起停同步（一次完整的「斜角 + 升机位」gesture）。
   *
   * @param {number} sRaw 原始进度 0→1
   * @returns {number} roll 角（弧度）；未定义 roll 的运镜恒返回 0
   */
  function atRoll(sRaw) {
    const rc = def.roll;
    if (!rc) return 0;
    const total = rc.total != null ? rc.total : 0;
    const amp = rc.amp != null ? rc.amp : 0;
    return total * amp * easeComponentS(rc, sRaw);
  }

  const at = (s) => {
    const pos = atPos(s);
    return { pos, lookAt: atOrient(s, pos), fov: atFov(s) };
  };

  return { duration: D, rig, kind: def.kind, def, at, atPos, atOrient, atFov, atRoll };
}

/**
 * V2 采样器（供小地图绘制 / 端点插值 / 调试可视化）—— 与 V1 sampleCameraTrajectory 同签名。
 */
export function sampleCameraTrajectoryV2(rig, ctx, steps = 32) {
  const traj = rigTrajectoryV2(rig, ctx);
  const n = Math.max(2, steps | 0);
  const samples = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const r = traj.at(s);
    samples.push({ s, pos: r.pos.slice(), lookAt: r.lookAt.slice(), fov: r.fov });
  }
  return { rig, duration: traj.duration, samples };
}

/**
 * V2 → 球坐标端点（对接 lerpOrbitalPose / 插值通道）。
 * 与 V1 orbitalFromCartesian 同约定，额外区分「机位是否动过」：
 *   摇镜类机位不动 → 距离不变，只有方位角变（这才是「摇」的插值语义）。
 */
export function orbitalEndpointsV2(rig, ctx = {}) {
  const traj = rigTrajectoryV2(rig, ctx);
  const subject = ctx.subject || { x: 0, y: EYE_LEVEL, z: 0 };
  const head = orbitalFromCartesian(traj.at(0).pos, subject);
  const tail = orbitalFromCartesian(traj.at(1).pos, subject);
  return {
    start: head ? { azimuth: head.azimuth, distance: head.distance, elevation: head.elevation } : null,
    end: tail ? { azimuth: tail.azimuth, distance: tail.distance, elevation: tail.elevation } : null,
    kind: traj.kind,
  };
}

/* ============================================================
 * 【第184轮·方向B】统一语义对照调度 —— resolveSemanticField
 * ------------------------------------------------------------
 * 【为什么需要它 —— 消除「例子当方法论」】
 *   此前 7 类字段各有自己的 match*FromText 函数（SHOT_ALIAS 直查 + 6 个 match），
 *   但它们**散落孤立**，没有统一入口：调用方必须自己记住「哪个字段该调哪个函数」，
 *   且 4 个（动作/锚点/器械/关系）根本没被任何入口调用。
 *   这就是「例子当方法论」——每个词典是一个孤立的例子，不是一套方法论。
 *
 * 【本函数的定位】
 *   它是**唯一的中间层对照入口**：输入「字段名 + 自然语言片段」，
 *   输出「正式键 + 附加信息」或 null。内部按字段名分发到对应词典。
 *   上层（UI 写入路径 normalizeCamEnumValue / LLM 转译层 / CLI）一律调它，
 *   不再各自 import 零散的 match*FromText。
 *
 * 【统一返回结构（关键设计）】
 *   7 类字段的返回值形态统一为 { value, variant }：
 *     · value    正式键（string）；无命中返回 null
 *     · variant  肢体变体（仅一次性移动动作有值：left/right/neutral；其余字段为 null）
 *   这样调用方只需处理一种返回结构，不用为动作单独写分支。
 *   ★ 动作的 variant 是「左手前飞 vs 右手前飞」的关键差异，不能丢。
 *
 * 【零回归保证】
 *   · 已有入口（normalizeCamEnumValue 的 shotType/lens/rig 分支）行为逐位不变
 *     —— 本函数内部就是调同一批 SHOT_ALIAS / matchLensFromText / matchCameraRigFromText。
 *   · 新增的 action/anchor/support/relation 分支是**加法**，不影响任何既有行为。
 *
 * 【不做什么（边界）】
 *   · 不做语义判断（如「这个场景该用推镜还是拉镜」）—— 那是外层 LLM 的职责。
 *   · 不做数值换算（如景别 → 距离）—— 那是内层 resolveShotPose 的职责。
 *   · 只做「自由文本 → 正式键」的确定性对照。
 * ============================================================ */

/**
 * 支持统一对照的字段名全集。
 * 这 7 个字段是「自然语言能说、且内层有枚举预设」的字段。
 * @type {ReadonlyArray<string>}
 */
export const SEMANTIC_FIELDS = Object.freeze([
  'shotType', 'lens', 'rig', 'support', 'relation', 'action', 'anchor',
]);

/**
 * 统一语义对照：把自然语言片段对照到内层预设的正式键。
 *
 * @param {string} key      字段名（SEMANTIC_FIELDS 之一）
 * @param {string} text     自然语言片段（如「远景」「左手前飞」「手持」「跟随」）
 * @returns {{value: string, variant: string|null}|null}
 *   · 命中：{ value: 正式键, variant: 变体或null }
 *   · 未命中 / 字段不支持 / 输入非法：null
 *
 * @example
 *   resolveSemanticField('shotType', '远景')   → { value: 'WIDE', variant: null }
 *   resolveSemanticField('action', '左手前飞') → { value: 'fly', variant: 'left' }
 *   resolveSemanticField('lens', '长焦')       → { value: 'telephoto', variant: null }
 *   resolveSemanticField('rig', '环绕')        → { value: 'arc', variant: null }
 *   resolveSemanticField('action', '今天天气') → null
 */
export function resolveSemanticField(key, text) {
  // 输入校验：字段名必须在支持清单内，文本必须是非空字符串
  if (typeof key !== 'string' || typeof text !== 'string' || text === '') return null;

  switch (key) {
    // —— 景别：SHOT_ALIAS 直查（与 normalizeCamEnumValue 的 shotType 分支同源）——
    case 'shotType': {
      if (SHOT_ALIAS[text]) return { value: SHOT_ALIAS[text], variant: null };
      const lv = text.toLowerCase();
      if (SHOT_ALIAS[lv]) return { value: SHOT_ALIAS[lv], variant: null };
      // 已是正式大写键（SHOT_DISTANCE 的 key）也接受，方便 LLM 直接给规范名
      if (SHOT_DISTANCE[text]) return { value: text, variant: null };
      return null;
    }
    // —— 焦段：matchLensFromText ——
    case 'lens': {
      const v = matchLensFromText(text);
      // 已是正式键（LENS_FEEL 的 key）也接受
      if (!v && LENS_FEEL[text]) return { value: text, variant: null };
      return v ? { value: v, variant: null } : null;
    }
    // —— 运镜：matchCameraRigFromText ——
    case 'rig': {
      const v = matchCameraRigFromText(text);
      // 已是正式键（RIG_V2 的 key）也接受
      if (!v && RIG_V2[text]) return { value: text, variant: null };
      return v ? { value: v, variant: null } : null;
    }
    // —— 器械：matchSupportFromText（第184轮接入统一入口）——
    case 'support': {
      const v = matchSupportFromText(text);
      if (!v && CAMERA_SUPPORT[text]) return { value: text, variant: null };
      return v ? { value: v, variant: null } : null;
    }
    // —— 主体关系：matchRelationFromText（第184轮接入统一入口）——
    case 'relation': {
      const v = matchRelationFromText(text);
      if (!v && SUBJECT_RELATION[text]) return { value: text, variant: null };
      return v ? { value: v, variant: null } : null;
    }
    // —— 锚点：matchAnchorFromText（第184轮接入统一入口）——
    case 'anchor': {
      const v = matchAnchorFromText(text);
      if (!v && ANCHOR_GROUPS[text]) return { value: text, variant: null };
      return v ? { value: v, variant: null } : null;
    }
    // —— 动作：matchActionFromText（第184轮接入统一入口，带 variant）——
    case 'action': {
      const r = matchActionFromText(text);
      return r ? { value: r.anchor, variant: r.variant } : null;
    }
    default:
      return null;
  }
}