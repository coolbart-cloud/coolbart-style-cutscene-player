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

// ============================================================================
// 1. 眼高与镜头高度偏移（修复「height * distance」这种错误数学）
// ============================================================================

/** 角色身体中心高度（眼高），镜头默认水平线 */
export const EYE_LEVEL = 17;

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
  EXTREME_CLOSE_UP: -0.2, // 大特写：贴近
  OVER_SHOULDER: 0.2,  // 过肩：略高于/平于人物肩部
  LOW_ANGLE: -2.5,     // 仰拍：强化力量/压迫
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
export const SHOT_LOOKAT_OFFSET = {
  EXTREME_WIDE: 0.5,     // 大远景：全身中心略高，交代环境中的人物
  WIDE: 0.3,              // 远景：全身中心
  MEDIUM_WIDE: 0.0,       // 中远景：眼高，拍膝盖以上
  MEDIUM: -0.3,           // 中景：胸部高度，拍腰以上
  MEDIUM_CLOSE_UP: -0.1,  // 中近景：肩颈高度
  CLOSE_UP: 0.0,           // 特写：眼高，拍面部
  EXTREME_CLOSE_UP: 0.0,   // 大特写：眼高，拍面部细节
  OVER_SHOULDER: 0.0,      // 过肩：眼高
  LOW_ANGLE: 0.5,          // 仰拍：目标点略高，强化压迫感
  HIGH_ANGLE: -0.5,        // 俯拍：目标点略低，强化渺小感
  BIRD_EYE: -2.0,          // 鸟瞰：目标点在脚部附近
  POV: 0.0,                 // 主观视点：眼高
  // —— 增补景别 ——
  MACRO: 0.0,               // 微距：对准材质表面
  PROFILE: -0.1,            // 侧面：肩颈高度，突出轮廓
  INSERT: 0.0,              // 插入：对准被插入的细节
};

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
  EXTREME_CLOSE_UP: 1.2,
  OVER_SHOULDER: 2.6,
  LOW_ANGLE: 4.0,
  HIGH_ANGLE: 6.0,
  BIRD_EYE: 2.0,
  POV: 1.5,
  // —— 增补景别 ——
  MACRO: 0.6,          // 微距：极近距离（材质/道具表面）
  PROFILE: 5.0,        // 侧面：中景距离拍轮廓
  INSERT: 1.5,         // 插入：近距离拍细节
};

// ============================================================================
// 2. 轴线规则（180° 规则）
// ============================================================================

/**
 * 对两个角色求「关系轴线」方向与法向。
 * charA / charB: { x, z }（忽略 y）。
 * 返回：
 *   axis: {x,z} 从 A 指向 B 的单位向量（关系轴线）
 *   normal: {x,z} 轴线的法向（摄像机可用的前侧方向，默认 +Z 侧）
 */
export function computeAxis(charA, charB) {
  const dx = charB.x - charA.x;
  const dz = charB.z - charA.z;
  const len = Math.hypot(dx, dz) || 1;
  const axis = { x: dx / len, z: dz / len };
  // 法向取轴线的「右手侧」（保持摄像机在轴线同一侧）
  const normal = { x: -axis.z, z: axis.x };
  // 若法向指向 -Z 侧，则翻转到 +Z 侧，保证默认前侧为观众侧
  if (normal.z < 0) {
    normal.x = -normal.x;
    normal.z = -normal.z;
  }
  return { axis, normal };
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
  if (dist == null) dist = SHOT_DISTANCE[shotKey] ?? 5;   // 端点都未指定距离 → 用景别默认
  dist = Math.max(minD, dist);
  const elev = lerpScalar(sa.elevation, ea.elevation, s) || 0;

  const hOff = (SHOT_HEIGHT_OFFSET[shotKey] ?? 0) + (opts.heightBias || 0);
  const lookAtY = EYE_LEVEL + (opts.lookAtYOff != null ? opts.lookAtYOff : (SHOT_LOOKAT_OFFSET[shotKey] ?? 0));

  // 坐标约定照抄 computeCameraPose 154-155
  const cos = Math.cos(az || 0), sin = Math.sin(az || 0);
  const px = subjectT.x + (-sin) * dist;
  const pz = subjectT.z + cos * dist;
  const py = EYE_LEVEL + hOff + Math.sin(elev || 0) * dist;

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
  const ONESHOT = new Set(['fly', 'leap_fwd', 'leap_back', 'slide']);
  if (ONESHOT.has(node.type)) {
    const d = Number(node.duration);
    return d > 0 ? d : fallback;
  }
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
  const dist = SHOT_DISTANCE[shotType] ?? 5;
  const hOff = (SHOT_HEIGHT_OFFSET[shotType] ?? 0) + heightBias;
  const cy = EYE_LEVEL + hOff;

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
  // 特写聚焦面部(眼高)，中景聚焦胸部，全景聚焦全身中心
  const lookAtY = EYE_LEVEL + (SHOT_LOOKAT_OFFSET[shotType] ?? 0);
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

  // 有 rig：函数镜头在 s=0 / s=1 的瞬时采样点作为端点
  const traj = rigTrajectory(s.rig, {
    subject: subjectT,
    center: ctx.center || [subjectT.x, EYE_LEVEL, subjectT.z],
    curPos: ctx.curPos || [subjectT.x, EYE_LEVEL + 3, subjectT.z + 8],
    curFov: ctx.curFov,
  });
  const head = orbitalFromCartesian(traj.at(0).pos, subjectT, hOff);
  const tail = orbitalFromCartesian(traj.at(1).pos, subjectT, hOff);
  return {
    // 显式值优先（缺字段则 undefined，lerpOrbitalPose 内部按 != null 逐维判空）
    start: { azimuth: head?.azimuth, distance: head?.distance, elevation: head?.elevation },
    end: { azimuth: tail?.azimuth, distance: tail?.distance, elevation: tail?.elevation },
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
  ecu: 'EXTREME_CLOSE_UP', extreme_close: 'EXTREME_CLOSE_UP', extreme_close_up: 'EXTREME_CLOSE_UP',
  ots: 'OVER_SHOULDER', over_shoulder: 'OVER_SHOULDER',
  la: 'LOW_ANGLE', low_angle: 'LOW_ANGLE', low: 'LOW_ANGLE',
  ha: 'HIGH_ANGLE', high_angle: 'HIGH_ANGLE', high: 'HIGH_ANGLE',
  bird: 'BIRD_EYE', bird_eye: 'BIRD_EYE',
  pov: 'POV',
  // —— 增补景别别名 ——
  macro: 'MACRO', 微距: 'MACRO',
  profile: 'PROFILE', 侧面: 'PROFILE', 侧脸: 'PROFILE',
  insert: 'INSERT', 插入: 'INSERT', 插入镜头: 'INSERT',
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
 * 电影取景语义的「语义封装」：给定景别 + 主体 + 过肩对象 + 方位角，
 * 返回可直接交给 CameraController 的位姿。供宏语言 `[镜头]` 与 Timeline 直接消费。
 * 这是电影镜头语言真正落入引擎执行的入口（不再只存在于翻译层的死代码）。
 *
 * @param {string} shotType 景别键（大写 key 或小写别名皆可）
 * @param {{x:number,z:number}} subject 主体坐标（脚部平面）
 * @param {{x:number,z:number}|null} over 过肩对象坐标（OTS 时相机将落在其身后）
 * @param {number|null} azimuth 方位角（弧度）；null 时自动推导（OTS 落在 over 身后，否则正对 +Z 前侧）
 * @param {string|null} viewAngle 视角语义（'low'=仰视 / 'high'=俯视 / 'level'=平视）；null 时用景别默认高度偏移
 * @returns {{pos:[number,number,number], lookAt:[number,number,number], shotType:string}}
 */
export function resolveShotPose(shotType, subject, over = null, azimuth = null, viewAngle = null, anchor = null, distance = null, elevation = null) {
  const st = resolveShotKey(shotType);
  // 过肩：相机紧贴 over 角色身后、越过其肩拍 subject（而非围绕 subject 摆位）
  if (st === 'OVER_SHOULDER' && over) {
    const dx = subject.x - over.x;
    const dz = subject.z - over.z;
    const len = Math.hypot(dx, dz) || 1;
    const shoulderBack = 1.6; // 相机在 over 身后的距离
    const bx = over.x - (dx / len) * shoulderBack;
    const bz = over.z - (dz / len) * shoulderBack;
    const cy = EYE_LEVEL + (SHOT_HEIGHT_OFFSET.OVER_SHOULDER || 0);
    // FIX-P2-21: 过肩镜头的 lookAt 也按景别偏移调整
    const otsLookAtY = EYE_LEVEL + (SHOT_LOOKAT_OFFSET.OVER_SHOULDER ?? 0);
    return { pos: [bx, cy, bz], lookAt: [subject.x, otsLookAtY, subject.z], shotType: st };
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
  let heightBias = 0;
  if (viewAngle === 'low') {
    heightBias = -3.0 - (SHOT_HEIGHT_OFFSET[st] || 0);
  } else if (viewAngle === 'high') {
    heightBias = 4.0 - (SHOT_HEIGHT_OFFSET[st] || 0);
  } else if (viewAngle === 'level') {
    heightBias = -(SHOT_HEIGHT_OFFSET[st] || 0);
  }
  let pose = computeCameraPose(st, subject, over, angle, heightBias);
  // —— 距离 / 俯仰显式覆盖（建模卡「定人物挪相机」落盘的自由机位）——
  // 解锁态自由摆位后重新锁定，把「距离(dist) + 俯仰(elev)」也写回宏语言；
  // 此处显式传入时覆盖景别默认距离与高度，实现「所见即所得」的机位还原。
  if (distance != null || elevation != null) {
    const baseDist = SHOT_DISTANCE[st] ?? 5;
    const baseHOff = SHOT_HEIGHT_OFFSET[st] ?? 0;
    const d = (distance != null ? distance : baseDist);
    const elev = (elevation != null ? elevation : 0);
    // 沿方位角方向摆机位，距离用显式值，高度 = 眼高 + 俯仰分量（elev 为俯仰弧度，正值抬高机位）
    const fx = -Math.sin(angle);
    const fz = Math.cos(angle);
    const px = subject.x + fx * d;
    const pz = subject.z + fz * d;
    const py = EYE_LEVEL + baseHOff + Math.sin(elev) * d;
    pose = { pos: [px, py, pz], lookAt: pose.lookAt };
  }
  // 锚点（bodyPart）覆盖：若指定了部位锚点，lookAt 与机位高度绑定到该锚点的世界坐标，
  // 而非默认的「眼高/胸高/全身中心」。这是「景别 × 锚点」构图的核心：
  //   closeup + anchor=head  → 特写面孔
  //   cut-in  + anchor=left_hand → 强调左手细节
  if (anchor) {
    const anchorDef = ANCHOR_GROUPS[anchor];
    if (anchorDef) {
      // anchor 若为 {x,y,z} 世界坐标对象则直接用；否则视为锚点 id，由调用方
      // 预先用 resolveAnchorWorldPosition 解析后传入 subject 的扩展字段。
      const ap = subject._anchor || null;
      if (ap && typeof ap === 'object' && ap.x !== undefined) {
        pose.lookAt = [ap.x, ap.y, ap.z];
        // 特写类景别：机位距离按锚点部位收紧（头/手比全身近）
        if (anchor === 'head' || anchor === 'left_hand' || anchor === 'right_hand' || anchor === 'hands') {
          pose.pos = [ap.x + (pose.pos[0] - ap.x) * 0.5, pose.pos[1], ap.z + (pose.pos[2] - ap.z) * 0.5];
        }
      }
    }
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
 * 情绪 → 首选的镜头语法（景别 + 运动 + 机位）。
 */
export const EMOTION_SHOT_GRAMMAR = {
  calm:    { shot: 'WIDE',          move: null,          angle: 0,    note: '稳定交代，几乎不动' },
  build:   { shot: 'MEDIUM_WIDE',   move: 'DOLLY_IN',    angle: 0.25, note: '缓慢推进，蓄势' },
  tension: { shot: 'MEDIUM_CLOSE_UP', move: 'DOLLY_IN',  angle: -0.4, note: '逼近式特写' },
  climax:  { shot: 'CLOSE_UP',      move: 'DOLLY_IN',    angle: -0.5, note: '快速特写+仰拍' },
  release: { shot: 'MEDIUM_WIDE',   move: 'DOLLY_OUT',   angle: 0.2,  note: '拉远释压' },
};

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
  left_hand:   { label: '左手',   en: 'left hand, left fist, left palm, left fingers', joints: ['leftWristPivot'] },
  right_hand:  { label: '右手',   en: 'right hand, right fist, right palm, right fingers', joints: ['rightWristPivot'] },
  left_arm:    { label: '左臂',   en: 'left arm, left elbow',                  joints: ['leftArmPivot', 'leftForearmPivot'] },
  right_arm:   { label: '右臂',   en: 'right arm, right elbow',                joints: ['rightArmPivot', 'rightForearmPivot'] },
  left_leg:    { label: '左腿',   en: 'left leg, left knee, left foot',        joints: ['leftLegPivot', 'leftShinPivot'] },
  right_leg:   { label: '右腿',   en: 'right leg, right knee, right foot',     joints: ['rightLegPivot', 'rightShinPivot'] },
  hip:         { label: '髋',     en: 'hip, hips, waist, pelvis',              joints: ['waistPivot'] },
  hands:       { label: '双手',   en: 'both hands, hands',                     joints: ['leftWristPivot', 'rightWristPivot'] },
  feet:        { label: '双脚',   en: 'both feet, feet',                       joints: ['leftAnklePivot', 'rightAnklePivot'] },
};

/**
 * 锚点中英文别名 → 锚点 id（正则匹配词典的数据源）。
 * 每个 entry: { pattern: RegExp, anchor: 锚点id }。
 * 说明：这里的正则有意「宽匹配」，中文用部位单字/词，英文用词边界，
 * 供后续「小说文本提到部位 → 匹配锚点 → 选择镜头」的算法直接消费。
 */
export const ANCHOR_LEXICON = [
  // 中文（按「越具体越靠前」排序，避免「手」被「左手/右手」误匹配）
  { pattern: /左手|左拳|左掌/, anchor: 'left_hand' },
  { pattern: /右手|右拳|右掌/, anchor: 'right_hand' },
  { pattern: /左臂|左肘/, anchor: 'left_arm' },
  { pattern: /右臂|右肘/, anchor: 'right_arm' },
  { pattern: /左腿|左膝|左脚/, anchor: 'left_leg' },
  { pattern: /右腿|右膝|右脚/, anchor: 'right_leg' },
  { pattern: /双手|两[只双手]手/, anchor: 'hands' },
  { pattern: /双脚|两[只双]脚/, anchor: 'feet' },
  // 下半身/脚/腿 优先于「头」（避免「低头看脚」被「头」抢先匹配）
  { pattern: /腿|膝|脚|足|踝/, anchor: 'lower' },
  { pattern: /腰|髋|臀/, anchor: 'hip' },
  // 全身/身影 优先于裸「身」（避免「全身」「身影」被 upper 抢先）
  { pattern: /全身|整个人|整个人物|人形|身影/, anchor: 'full' },
  { pattern: /胸|腹|背|躯干|身[体子]|身子|身/, anchor: 'upper' },
  // 头/脸/五官 放在腿、身之后（它们更具体时优先，泛指时靠后）
  { pattern: /眼|目|眸|脸|面[孔庞]|嘴|唇|鼻|眉|表情|首级/, anchor: 'head' },
  { pattern: /头|首/, anchor: 'head' },
  { pattern: /颈|脖/, anchor: 'neck' },
  { pattern: /肩/, anchor: 'shoulder' },
  { pattern: /手|拳|掌|指/, anchor: 'hands' },
  // 英文（词边界）
  { pattern: /\bleft\s+hand\b|\bleft\s+fist\b/i, anchor: 'left_hand' },
  { pattern: /\bright\s+hand\b|\bright\s+fist\b/i, anchor: 'right_hand' },
  { pattern: /\bhead\b|\bface\b|\beye[s]?\b|\bmouth\b|\bnose\b/i, anchor: 'head' },
  { pattern: /\bshoulder[s]?\b/i, anchor: 'shoulder' },
  { pattern: /\bhand[s]?\b|\bfist\b|\bpalm\b/i, anchor: 'hands' },
  { pattern: /\bleg[s]?\b|\bknee[s]?\b|\bfoot\b|\bfeet\b/i, anchor: 'lower' },
  { pattern: /\bwaist\b|\bhip[s]?\b/i, anchor: 'hip' },
  { pattern: /\btorso\b|\bchest\b|\bupper\s+body\b/i, anchor: 'upper' },
  { pattern: /\bfull\s+body\b|\bwhole\s+body\b/i, anchor: 'full' },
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
  const pts = [];
  for (const jointName of group.joints) {
    const pivot = char[jointName];
    if (pivot && typeof pivot.getWorldPosition === 'function') {
      // 用 pivot 自身的向量类型构造目标（引擎内是 THREE.Vector3）
      const target = pivot.position.clone ? pivot.position.clone() : null;
      if (target) {
        pivot.getWorldPosition(target);
        pts.push(target);
      }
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
};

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
 * @property {string} executor 真实落到的 CameraController 执行器方法名（均实际存在）
 * @property {string} note 说明（供 UI/文档）
 *
 * 说明：executor 字段仅供文档/调试参考。实际执行由 cinematic.js 的
 * `camera_rig` 事件处理器按 rig id（而非 executor）分发——executor 与
 * switch 分支一一对应，不存在"声明了但引擎没有的方法"。
 * 执行器方法全在 CameraController 内：moveTo / orbit / spiral / quickTransition。
 *
 * ── 第104轮修正：executor 曾是「概念错误」的载体 ────────────────────────
 * 历史问题：pan_left/pan_right/whip_pan 声明 executor='orbit'，note 写「绕主体水平左转」。
 * 而 cameraCtrl.orbit 的角增量恒为 2π（整圈），导致三个**摇镜实际都转了整整一圈**——
 * 即「摇镜从未真正实现过」。tilt_up/down 声明 'moveTo'（升/降机位）同样是错的概念：
 * 仰摇/俯摇转的是**镜头朝向**，不是机位高度。
 *
 * 根因不在角度数值，在**数据模型把两类运动混为一谈**：
 *   摇（pan/tilt）    = 三脚架不动，转的是**镜头朝向**（orient 通道）
 *   移/环/升（dolly/truck/arc/pedestal）= 改的是**机位位置**（pos 通道）
 *
 * 修正：新增 `family` 字段作为**语义第一声明**（正解），`executor` 降级为
 * legacy 模型下的历史映射（仅供旧路径/文档追溯）。真实求值走 RIG_V2 三分量模型
 * （rigTrajectoryV2：pos / orient / fov 正交），family 与之一一对应。
 * ——「声明即真理」：family 描述运动学，executor 只描述历史实现。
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
  pan_left:   { label: '左摇',   en: 'pan left',  family: 'pan',  executor: 'orbit',   note: '机位不动，镜头水平左摇' },
  pan_right:  { label: '右摇',   en: 'pan right', family: 'pan',  executor: 'orbit',   note: '机位不动，镜头水平右摇' },
  tilt_up:    { label: '仰摇',   en: 'tilt up',   family: 'tilt', executor: 'moveTo',  note: '机位不动，镜头垂直上仰' },
  tilt_down:  { label: '俯摇',   en: 'tilt down', family: 'tilt', executor: 'moveTo',  note: '机位不动，镜头垂直下俯' },
  pedestal_up:   { label: '升',  en: 'pedestal up / crane up', family: 'pedestal', executor: 'moveTo', note: '整机垂直上升' },
  pedestal_down: { label: '降',  en: 'pedestal down / crane down', family: 'pedestal', executor: 'moveTo', note: '整机垂直下降' },
  truck_left:  { label: '左移',  en: 'truck left', family: 'truck', executor: 'moveTo', note: '整机沿视线切向左平移' },
  truck_right: { label: '右移',  en: 'truck right', family: 'truck', executor: 'moveTo', note: '整机沿视线切向右平移' },
  dolly_in:   { label: '推',     en: 'dolly in / push in', family: 'dolly', executor: 'moveTo', note: '向前推近' },
  dolly_out:  { label: '拉',     en: 'dolly out / pull out', family: 'dolly', executor: 'moveTo', note: '向后拉远' },
  zoom_in:    { label: '变焦推', en: 'zoom in',  family: 'zoom', executor: 'quickTransition', note: '机位不动，收窄视野（FOV 变窄）' },
  zoom_out:   { label: '变焦拉', en: 'zoom out', family: 'zoom', executor: 'quickTransition', note: '机位不动，放宽视野（FOV 变宽）' },
  arc:        { label: '弧线',   en: 'arc / 360 shot', family: 'orbit', executor: 'orbit', note: '机位绕主体弧线环绕' },
  spiral_up:  { label: '螺旋升', en: 'spiral up', family: 'spiral', executor: 'spiral', note: '机位绕主体螺旋上升环绕' },
  // 【第104轮修正】dolly_zoom 原声明 family='zoom' 是错的：希区柯克变焦是
  // 「推轨 + 变焦反向」的**复合**运镜（机位确实在移动，实测 pos 位移 3.394 格），
  // 归入 zoom 家族会与「机位不动」的语义承诺矛盾。故独立成族。
  dolly_zoom: { label: '希区柯克', en: 'dolly zoom / zolly / vertigo', family: 'dolly_zoom', executor: 'quickTransition', note: '推轨+变焦反向（复合运动：机位推近同时FOV拉宽，背景剧变）' },
  // —— 增补特殊运镜（对标 Motion Prompt Library / Cinematography Shot Language 的 movement）——
  whip_pan:   { label: '甩摇',   en: 'whip pan / swish pan', family: 'pan', executor: 'orbit', note: '机位不动，极快横摇转场（主体甩出画面），带运动模糊感' },
  rack_focus: { label: '移焦',   en: 'rack focus / focus pull', family: 'focus', executor: 'quickTransition', note: '机位不动，焦点在两个主体间转移（FOV 通道，体素引擎无后处理景深）' },
  crane_up:   { label: '升降机升', en: 'crane up / jib up', family: 'crane', executor: 'moveTo', note: '升降机大幅垂直上升，交代尺度' },
  reveal:     { label: '揭示',   en: 'reveal shot', family: 'dolly', executor: 'moveTo', note: '由遮挡处拉远升高，揭示环境与主体' },
  // 第41轮已补 roll 通道（CameraController.setRoll → rotation.z），荷兰角现为真翻滚。
  dutch_tilt: { label: '斜角',   en: 'dutch angle / dutch tilt', family: 'roll', executor: 'setRoll', note: '绕视线轴翻滚（真实 roll 通道）' },
};

/**
 * 运镜动作中英文词典 → 动作 id（正则匹配，供「文本提到运镜手法 → 选运镜动作」）。
 */
export const CAMERA_RIG_LEXICON = [
  // —— 增补特殊运镜（必须排在通用词条之前）——
  // 原因：「升降机」含「升」字，若排在 pedestal_up(/升|上升/) 之后会被误抢；
  //       同理「甩摇」需先于 pan_left 判定。故特化词一律前置（与锚点词典同样的顺序纪律）。
  { pattern: /甩摇|快速横摇|whip\s+pan|swish\s+pan/i, anchor: 'whip_pan' },
  { pattern: /移焦|变焦点|焦点转移|拉焦点|rack\s+focus|focus\s+pull/i, anchor: 'rack_focus' },
  { pattern: /升降机|摇臂|吊臂|crane\s+up|jib\s+up/i, anchor: 'crane_up' },
  { pattern: /揭示|揭开|展现全景|reveal\s+shot|revealing/i, anchor: 'reveal' },
  { pattern: /斜角|荷兰角|倾斜构图|dutch\s+angle|dutch\s+tilt/i, anchor: 'dutch_tilt' },
  { pattern: /左摇|pan[s]?\s+left/i, anchor: 'pan_left' },
  { pattern: /右摇|pan[s]?\s+right/i, anchor: 'pan_right' },
  { pattern: /仰摇|上摇|tilt\s+up/i, anchor: 'tilt_up' },
  { pattern: /俯摇|下摇|tilt\s+down/i, anchor: 'tilt_down' },
  { pattern: /升|上升|crane\s+up|pedestal\s+up/i, anchor: 'pedestal_up' },
  { pattern: /降|下降|crane\s+down|pedestal\s+down/i, anchor: 'pedestal_down' },
  { pattern: /左移|truck\s+left/i, anchor: 'truck_left' },
  { pattern: /右移|truck\s+right/i, anchor: 'truck_right' },
  { pattern: /推近|推镜|dolly\s+in|push\s+in/i, anchor: 'dolly_in' },
  { pattern: /拉远|拉镜|dolly\s+out|pull\s+out/i, anchor: 'dolly_out' },
  { pattern: /变焦推|放大|zoom\s+in/i, anchor: 'zoom_in' },
  { pattern: /变焦拉|缩小|zoom\s+out/i, anchor: 'zoom_out' },
  { pattern: /环绕|弧线|360|arc/i, anchor: 'arc' },
  { pattern: /螺旋|spiral/i, anchor: 'spiral_up' },
  { pattern: /希区柯克|眩晕|zolly|dolly\s+zoom|vertigo/i, anchor: 'dolly_zoom' },
];

/**
 * 从文本匹配运镜动作（零 LLM）。与 matchAnchorFromText（部位锚点）互补：
 * 一个管「拍哪个部位」，一个管「怎么运镜」。
 * @param {string} text
 * @returns {string|null} 运镜动作 id
 */
export function matchCameraRigFromText(text) {
  if (!text) return null;
  for (const entry of CAMERA_RIG_LEXICON) {
    if (entry.pattern.test(text)) return entry.anchor;
  }
  return null;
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
 * @returns {{center:{x,y,z}, size:{x,y,z}, radius:number}|null}
 */
export function computeGroupBounds(positions) {
  if (!positions || positions.length === 0) return null;
  if (positions.length === 1) {
    return { center: { ...positions[0] }, size: { x: 0, y: 0, z: 0 }, radius: 0 };
  }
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
  return { center, size, radius };
}

/**
 * 判定多人物是否「汇流」（是否都进入某个半径内）。
 * @param {Array<{x,y,z}>} positions 各人物位置
 * @param {number} convergeRadius 汇流半径（可动态设置）
 * @returns {{converged:boolean, bounds:object|null}}
 */
export function detectConvergence(positions, convergeRadius = 8) {
  const bounds = computeGroupBounds(positions);
  if (!bounds || bounds.radius === 0) return { converged: false, bounds };
  return { converged: bounds.radius <= convergeRadius, bounds };
}

/**
 * 汇流 → 区域全景特写镜头位姿。
 * 镜头距离由群体包围盒半径决定（越大越远，保证全体入画），机位略高俯视群体。
 * @param {object} bounds computeGroupBounds 的返回值
 * @param {number} heightBias 额外高度偏移
 * @returns {{pos:[number,number,number], lookAt:[number,number,number]}}
 */
export function convergeShotPose(bounds, heightBias = 0) {
  const c = bounds.center;
  const dist = Math.max(8, bounds.radius * 2.2);  // 距离随群体大小自适应
  const h = c.y + 4 + heightBias;
  return {
    pos: [c.x, h, c.z + dist],
    lookAt: [c.x, c.y + 1, c.z],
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
 * @property {string} executor CameraController 中**真实存在**的执行器方法名
 * @property {string} note 用法说明
 */
export const CAMERA_SUPPORT = {
  locked_off: { label: '固定机位', en: 'locked-off / locked off / static', executor: 'stop',
    note: '锁死不动：对白/口型/字幕/特效锚点，画面绝对稳定' },
  handheld:   { label: '手持',     en: 'handheld / hand-held', executor: 'setShake',
    note: '每帧高频抖动：增强临场感与紧张感（真实 shake 通道）' },
  slider:     { label: '滑轨',     en: 'slider / slider move', executor: 'moveTo',
    note: '直线平滑平移：过场、平移交代' },
  dolly:      { label: '推轨',     en: 'dolly / dolly track', executor: 'moveTo',
    note: '轨道推进/后拉：发现、亲密、产品揭示' },
  crane:      { label: '升降机',   en: 'crane / jib', executor: 'moveTo',
    note: '垂直大幅升降：交代尺度、地理、登场' },
  drone:      { label: '无人机',   en: 'drone / aerial', executor: 'moveTo',
    note: '高空俯瞰：环境、到达、规模' },
  gimbal:     { label: '稳定器',   en: 'gimbal / steadicam', executor: 'moveTo',
    note: '超平滑跟随：长镜头跟拍' },
  fpv:        { label: '第一视角', en: 'FPV / first person / pov rig', executor: 'follow',
    note: '贴身跟随的主观视角：沉浸、探索' },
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
    nz = lz + (dx * Math.sin(a) + dz * Math.cos(a));
  }
  return { pos: [nx, py, nz], lookAt: [lx, ly, lz] };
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

/**
 * V2 运镜定义表 —— 声明式：每个运镜只说「哪些分量变、怎么变」。
 *
 * 字段语义：
 *   kind      运镜类别（决定语境化时的默认参数来源，见 resolveRigV2）
 *   pos       位置分量变换 { mode, ...params }
 *   orient    朝向分量变换 { mode, ...params }
 *   fov       视野分量变换 { mode, ...params }
 *   duration  基准时长（秒）；可被语境覆盖
 *
 * mode 取值：
 *   pos.mode:   'orbit'(绕主体转角) | 'hold'(不动) | 'dolly'(径向推拉)
 *               | 'truck'(水平平移) | 'crane'(垂直升降)
 *   orient.mode:'lock'(锁主体) | 'yaw'(水平偏航) | 'pitch'(俯仰) | 'hold'
 *   fov.mode:   'hold' | 'linear'
 */
export const RIG_V2 = {
  // —— 环绕类：位置绕主体转，朝向始终锁主体 ——
  arc:        { kind: 'orbit', pos: { mode: 'orbit', total: Math.PI * 2 },        orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  spiral_up:  { kind: 'orbit', pos: { mode: 'orbit', total: Math.PI * 4, rise: 8 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 摇镜类：机位固定不动，只转朝向（这是 V1 缺失的语义）——
  pan_left:   { kind: 'pan',   pos: { mode: 'hold' },  orient: { mode: 'yaw',   total: -Math.PI / 6 }, fov: { mode: 'hold' }, duration: 2 },
  pan_right:  { kind: 'pan',   pos: { mode: 'hold' },  orient: { mode: 'yaw',   total:  Math.PI / 6 }, fov: { mode: 'hold' }, duration: 2 },
  whip_pan:   { kind: 'pan',   pos: { mode: 'hold' },  orient: { mode: 'yaw',   total:  Math.PI * 0.75 }, fov: { mode: 'hold' }, duration: 0.8 },

  // —— 俯仰摇：机位不动，只抬头/低头（V1 误作「升机位 + 抬头」）——
  tilt_up:    { kind: 'tilt',  pos: { mode: 'hold' },  orient: { mode: 'pitch', total:  Math.PI / 6 }, fov: { mode: 'hold' }, duration: 2 },
  tilt_down:  { kind: 'tilt',  pos: { mode: 'hold' },  orient: { mode: 'pitch', total: -Math.PI / 6 }, fov: { mode: 'hold' }, duration: 2 },

  // —— 推拉：沿视线径向推近/拉远，朝向锁主体 ——
  dolly_in:   { kind: 'dolly', pos: { mode: 'dolly', total: -0.5 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  dolly_out:  { kind: 'dolly', pos: { mode: 'dolly', total:  0.6 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 升降：机位垂直移动，朝向锁主体 ——
  pedestal_up:   { kind: 'crane', pos: { mode: 'crane', total:  4 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  pedestal_down: { kind: 'crane', pos: { mode: 'crane', total: -4 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  crane_up:      { kind: 'crane', pos: { mode: 'crane', total:  12 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 横移：机位平移，朝向锁主体（主体在画面里平移）——
  truck_left:   { kind: 'truck', pos: { mode: 'truck', total: -4 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
  truck_right:  { kind: 'truck', pos: { mode: 'truck', total:  4 },  orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 揭示：径向拉远 + 升高，朝向锁主体 ——
  reveal:  { kind: 'reveal', pos: { mode: 'dolly', total: 1.2, rise: 8 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },

  // —— 变焦：机位与朝向都不动，只改 FOV（真光学变焦）——
  zoom_in:    { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'linear', total: -0.4, floor: 18 }, duration: 2 },
  zoom_out:   { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'linear', total:  0.6, cap: 80 },  duration: 2 },
  rack_focus: { kind: 'zoom', pos: { mode: 'hold' }, orient: { mode: 'hold' }, fov: { mode: 'linear', total: -0.28, floor: 20, cap: 70 }, duration: 2 },

  // —— 希区柯克：推近 + 视野反向收窄（背景剧变）——
  dolly_zoom: { kind: 'dolly', pos: { mode: 'dolly', total: -0.4 }, orient: { mode: 'lock' }, fov: { mode: 'linear', total: -0.3, floor: 20 }, duration: 2 },

  // —— 斜角：机位微抬 + 真实 roll 通道（roll 由执行层单独施加）——
  dutch_tilt: { kind: 'roll', pos: { mode: 'crane', total: 4 }, orient: { mode: 'lock' }, fov: { mode: 'hold' }, duration: 2 },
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
 * @param {object} [opts] { duration } 语境覆盖（如 whip_pan 转场用更短时长）
 * @returns {{ duration, rig, kind, at:(s)=>{pos,lookAt,fov}, atPos, atOrient }}
 */
export function rigTrajectoryV2(rig, ctx = {}, opts = {}) {
  const def = RIG_V2[rig];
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

  // ================= 位置分量 =================
  function atPos(s) {
    const pm = def.pos.mode;
    if (pm === 'hold') return cur.slice();
    if (pm === 'orbit') {
      // 绕主体转：与 _orbitAround 同源约定（fx=-sin(az), fz=cos(az)）
      const az = baseAz + def.pos.total * s;
      const r = Math.max(0.5, baseDist);
      const y = cur[1] + (def.pos.rise || 0) * s;
      return [center[0] - Math.sin(az) * r, y, center[2] + Math.cos(az) * r];
    }
    if (pm === 'dolly') {
      // 径向推拉：沿「机位→主体」方向缩放水平距离（球面坐标语义，与 V1 radiusScale 一致）
      const k = 1 + def.pos.total * s;
      const r = Math.max(0.5, baseDist * k);
      const az = baseAz;
      const y = cur[1] + (def.pos.rise || 0) * s;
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
      const fx = -Math.sin(baseAz), fz = Math.cos(baseAz);   // 视线方向（机位→主体）
      const tx = -fz, tz = fx;                                 // 切向（视线转 90°）
      return [cur[0] + tx * def.pos.total * s, cur[1], cur[2] + tz * def.pos.total * s];
    }
    if (pm === 'crane') {
      return [cur[0], cur[1] + def.pos.total * s, cur[2]];
    }
    return cur.slice();
  }

  // ================= 朝向分量 =================
  function atOrient(s, pos) {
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
      // **摇镜核心**：机位不动，初始朝向叠加偏航增量。
      // 注意这里用的是 baseYaw（初始视线方位）而非主体方位 —— 摇镜的语义是
      // 「镜头在原地转」，转多少由运镜决定，与主体在哪无关。
      const yaw = baseYaw + def.orient.total * s;
      const d = Math.max(0.5, baseDist);
      return [pos[0] + Math.sin(yaw) * d, center[1], pos[2] + Math.cos(yaw) * d];
    }
    if (om === 'pitch') {
      // 俯仰摇：机位不动，视线在垂直面内上下摆
      const d = Math.max(0.5, baseDist);
      const pitch = def.orient.total * s;
      return [center[0], center[1] + Math.sin(pitch) * d, center[2]];
    }
    return [center[0], center[1], center[2]];
  }

  // ================= 视野分量 =================
  function atFov(s) {
    if (def.fov.mode === 'linear') {
      let f = curFov * (1 + def.fov.total * s);
      if (def.fov.floor != null) f = Math.max(def.fov.floor, f);
      if (def.fov.cap != null) f = Math.min(def.fov.cap, f);
      return f;
    }
    return curFov;
  }

  const at = (s) => {
    const pos = atPos(s);
    return { pos, lookAt: atOrient(s, pos), fov: atFov(s) };
  };

  return { duration: D, rig, kind: def.kind, def, at, atPos, atOrient, atFov };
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