// js/combo-presets.mjs
// 组合机位预设 · 配方驱动薄壳（第55轮重构）。
//
// 设计定位（第55轮·配方文件化）：
//   此前正反打机位数学直接写在本文件里（调 shotReverseShot + REVERSE_LANE_MAP 硬编码映射）。
//   现改为「配方文件夹 + 动态加载 + 应用器」三层：
//     · js/combo-recipes/*.mjs  —— 一个文件 = 一个配方，声明式（景别/角色/占尾，不写坐标）；
//     · loadRecipe(id)          —— 动态 import 对应配方文件，返回 default export；
//     · applyRecipe(recipe, ctx)—— 把配方应用到具体上下文（组/角色/来源节点），产出建副本计划。
//   本文件只做「加载 + 叠层时间数学 + 序列化」，不重写机位。
//
// 向后兼容：buildReversePresetPlan / buildComboApplyLines / copySpecToMacroLine /
//   REVERSE_LANE_MAP / normalizeOverlapCuts / OVERLAP_CUT_MIN_GAP 全部保留旧签名与行为。
//
// 天然映射（规格书 13-组合机位F1F4-部署策略）：
//   two_shot = 组主节点（type='group'，已由汇流扫描/手动建）；
//   F1 = ots_b（过肩拍 A，subject=A / over=B）
//   F2 = ots_a（过肩拍 B，subject=B / over=A）
//   F3 = single_a（特写 A）
//   F4 = single_b（特写 B）
//
// 为什么必须错峰叠层：播放期 _orderCameraEvents 把副本 rank 定为 100+lane（F4>F3>F2>F1），
//   同一时刻只一个机位上画面。四条副本若同刻创建（都落在来源动作时刻），F4 永远压过 F1~F3，
//   正反打序列塌成一条。故本模块按组时长把 4 镜铺成「同尾叠层」：p2/p3/p4 三个切分点相对组时长，
//   F1 从组起点铺满整段，F2/F3/F4 依次晚起、但都在同一尾 group.time+D 收束——从后往前叠，
//   rank 高的后起镜压过 rank 低的先起镜，于是 0~p2 见 F1、p2~p3 见 F2、p3~p4 见 F3、p4~1 见 F4。
//
// 不碰网络 / 不碰 UI：本文件只产出「建副本计划」与「宏行文本」，由调用方落盘。

import { computeAxis, resolveHalfNormal, resolveOverShoulderBack, resolveFovFromFrameHeight, FRAME_ASPECT_DEFAULT, SHOT_DISTANCE } from './cinematic-grammar.js?v=202612292140';
// 第101轮 W3：lane.anchor 单一归一出口（30 锚点 id/中文/英文别名 → 小写 id；失败 null 不猜）
import { normalizeAnchorKeyStrict } from './converters/anchor-key.js?v=202612292140';
import { candidateToMacroLine } from './converge-detect.mjs?v=202612292140';
import REVERSE_RECIPE from './combo-recipes/reverse.mjs?v=202612292140';

/**
 * shotReverseShot 返回镜头 id → F 轨 lane。
 * two_shot 不入表 = 它是组主节点本身，不建副本。
 * 顺序即播放顺序：ots_b(F1) → ots_a(F2) → single_a(F3) → single_b(F4)。
 * （第55轮：保留作向后兼容，新配方不依赖此表。）
 */
export const REVERSE_LANE_MAP = Object.freeze({
  ots_b: 1,
  ots_a: 2,
  single_a: 3,
  single_b: 4,
});

/** 切分点相邻最小间隔（相对组时长的分数）。 */
export const OVERLAP_CUT_MIN_GAP = 0.05;

/**
 * 归一化切分点数组：长度恒 = 副本机位数 − 1；全部落在 (0,1) 内；
 * 严格单调递增、相邻间隔 ≥ OVERLAP_CUT_MIN_GAP；不允许交叉。
 * 缺省（未给 / 全非法）时等分：need=3 → [0.25, 0.5, 0.75]。
 * 这是「表现层」调节的唯一真源：UI 滑杆拖动与 CLI --cuts 都先过本函数再喂布局数学。
 *
 * @param {Array<number>|undefined} raw  原始切分点（分数 0~1）
 * @param {number} nCopies  副本机位数（当前恒 4；N<4 自适应时传实际条数）
 * @returns {number[]} 长度 nCopies-1、单调递增、最小间隔 0.05 的分数数组
 */
export function normalizeOverlapCuts(raw, nCopies) {
  const need = Math.max(0, (nCopies | 0) - 1);
  if (need <= 0) return [];
  // 缺省等分：i/(need+1)
  const def = [];
  for (let i = 1; i <= need; i++) def.push(+(i / (need + 1)).toFixed(2));
  let nums = (Array.isArray(raw) ? raw : []).map(Number).filter(x => Number.isFinite(x));
  if (!nums.length) return def;
  nums.sort((a, b) => a - b);
  const GAP = OVERLAP_CUT_MIN_GAP;
  const out = [];
  for (const x of nums) {
    // 端点固定：首点 ≥ GAP，末点 ≤ 1-GAP（留出 F4 至少 GAP 长度）
    let v = Math.min(Math.max(x, GAP), 1 - GAP);
    if (out.length) v = Math.max(v, out[out.length - 1] + GAP);
    if (v > 1 - GAP) break;
    out.push(+v.toFixed(2));
  }
  // 规范化后条数不够（用户给得太少）→ 按 GAP 向右补齐到 need，不许越出 1-GAP
  for (let i = out.length; i < need; i++) {
    const v = out.length ? out[out.length - 1] + GAP : GAP;
    if (v > 1 - GAP) break;
    out.push(+v.toFixed(2));
  }
  return out.slice(0, need);
}

/**
 * 加载配方（第55轮新 API）。
 * 动态 import js/combo-recipes/<id>.mjs，返回 default export。
 * 浏览器与 CLI 共用此入口；新丢一个 .mjs 文件到目录即出现。
 *
 * @param {string} id  配方 id（文件名 = id.mjs）
 * @returns {Promise<{id:string,name:string,description:string,needsMembers:number,lanes:Array}>}
 */
export async function loadRecipe(id, fileName) {
  if (!id) throw new TypeError('loadRecipe: id 必填');
  // W6g：配方 id 与文件名不一定同名（reverse_close ↔ reverse-close.mjs）。
  // 优先用 /api/combo-recipes/list 返回的真实文件名；缺省时回退已知别名，避免 404 断链。
  const base = fileName ? String(fileName).replace(/\.mjs$/i, '') : (id === 'reverse_close' ? 'reverse-close' : id);
  const mod = await import(`./combo-recipes/${base}.mjs?v=202612292140`);
  return mod.default;
}

/**
 * 列出所有可用配方（第55轮新 API，浏览器侧用；CLI 侧走 server /api/combo-recipes/list）。
 * 注意：浏览器不能列目录，此函数只硬编码已知配方 id 列表。
 *       真正的动态列表由 server.mjs 的 /api/combo-recipes/list 提供。
 * 本导出仅作 CLI / Node 侧的已知配方枚举。
 */
export const KNOWN_RECIPE_IDS = Object.freeze([
  'reverse', 'reverse_close', 'two_shot_dialogue', 'profile_two', 'over_the_shoulder_push',
  'walk_and_talk', 'insert_reverse', 'confrontation', 'reaction_cut',
  // 第58轮补全（42 §7.4 表外新增 + #6 甲化）：专业覆盖语法的缺失维度。
  // 全部 m≤4、n=2、只用既有九字段+rig，零新产品代码。
  'standard_coverage', 'master_wide', 'pov_pair', 'power_angle',
  'reveal_two', 'arc_two', 'vertigo_point',
  // 第59轮：丙级 #7 three_way 甲化 —— 不做多轴，序列组合（kind:'sequence'）。
  // 每步展开成一个双人单轴组，组级多值 side 不再需要。
  'three_way',
  // 第60轮（Wave3）：D2 动作反应对切 + D3 演讲高低轴 —— 补叙事节奏词汇。
  'action_reaction', 'speech_reaction',
  // Wave4B：单人相机配方 —— needsMembers=1，不要求 supportPos。
  //   steadicam_follow = 斯坦尼康一镜到底跟拍；hero_orbit_360 = 英雄环绕360。
  'steadicam_follow', 'hero_orbit_360',
]);
// 十五预设 + 序列：42 §7.4 甲级七（#1~#5/#8/#9）+ #6 甲化（m=3 重设计）+ 八个新维度 + #7 序列化

/**
 * 展开序列配方为归一化步骤表（第59轮·纯函数，不碰 player）。
 * @param {object} recipe   kind:'sequence' 的配方（如 three_way）
 * @param {string[]} memberIds 选中汇流组的成员轨 id（按序）
 * @returns {Array<{index:number, recipeId:string, pair:[string,string]}>}
 *   pair 已从成员索引展开成真实轨 id。
 */
export function expandSequenceRecipe(recipe, memberIds) {
  if (!recipe || recipe.kind !== 'sequence' || !Array.isArray(recipe.steps)) {
    throw new TypeError('expandSequenceRecipe: 需要 kind:"sequence" 与 steps 数组');
  }
  if (!Array.isArray(memberIds) || memberIds.length < 2) {
    throw new TypeError('expandSequenceRecipe: memberIds 至少 2 个');
  }
  return recipe.steps.map((st, k) => {
    if (!st || typeof st.recipe !== 'string') {
      throw new TypeError(`expandSequenceRecipe: steps[${k}].recipe 必填`);
    }
    let pair;
    if (st.pair == null) {
      pair = [memberIds[0], memberIds[1]];
    } else if (Array.isArray(st.pair) && st.pair.length === 2
      && st.pair.every(i => Number.isInteger(i) && i >= 0 && i < memberIds.length)) {
      pair = [memberIds[st.pair[0]], memberIds[st.pair[1]]];
    } else {
      throw new TypeError(`expandSequenceRecipe: steps[${k}].pair 必须是成员索引二元组（0..${memberIds.length - 1}）`);
    }
    if (pair[0] === pair[1]) {
      throw new TypeError(`expandSequenceRecipe: steps[${k}] pair 两端是同一成员`);
    }
    return { index: k, recipeId: st.recipe, pair };
  });
}
// （标准覆盖 / 定场 / 主观对切 / 仰俯强弱 / 揭示 / 环绕 / 希区柯克）。
// 丙级 three_way（n=3，需组级多值 side）仍不在列——组级状态扩容前做不了。

/**
 * 应用配方（第55轮新 API · 核心）。
 * 把一个配方（声明式）应用到具体上下文，产出「建副本计划」（纯计算，不落节点）。
 *
 * context 字段：
 *   group        {time,duration}  组主节点（汇流窗口）
 *   leadPos      {id,x?,z?}      主角色（lead）站位——由调用方按磁力规则推
 *   supportPos   {id,x?,z?}      从角色（support）站位
 *   sourceNodeId string          副本 copyOf 指向的来源动作节点 id（旧签名·单值）
 *   sourceNodes  {lead,support}  各角色各自的来源动作 nid（第48轮·2→3 分配维度）
 *   sourceDurations number[]     各成员被选动作的时长（秒）；D=其 max
 *   cuts         number[]?       切分点分数数组（默认按配方 lane.durationFraction 推导）
 *   side         'left'|'right'? 组级半平面（第51轮）。缺省 'left'。
 *                                它是「这一场正反打的机位在轴线的哪一侧」，属组不属镜头。
 *                                翻转它，四条 lane 的屏幕构图全部取反（镜像）。
 *
 * 源动作分配（第48轮·修「四副本认错父亲」）：
 *   每条 lane 认哪个角色的卡，由 lane 的 sourceRole 声明（'lead' / 'support'）。
 *   · 给了 sourceNodes → copyOf = sourceNodes[lane.sourceRole]；该角色取不到 nid 时
 *     copyOf = null 且 plan 项带 sourceMissing: true。**不回落**到另一角色的 nid
 *     （回落就是保底，会让缺陷换个形式复现）。
 *   · 只给旧签名 sourceNodeId → 仅 sourceRole==='lead' 的 lane 得到它；
 *     support lane 一律 copyOf = null + sourceMissing: true。
 *   · 配方无 sourceRole（旧配方）→ 全部 lane 沿用 sourceNodeId，与改前逐字节一致。
 *
 * 叠层模型（同尾收束）：
 *   D = coverageEnd - group.time（真实动作并集尾点），缺省回落 max(sourceDurations) 或 group.duration。
 *   第 i 条 lane（0 起）：startFrac = i==0 ? 0 : cuts[i-1]；absTime = group.time + startFrac*D；
 *   duration = (1 - startFrac)*D —— 全部在 group.time+D 同时收束。
 *
 * @param {object} recipe  配方 default export
 * @param {object} context  应用上下文
 * @returns {Array<{lane:number,shotId:string,copyOf:(string|null),shotType:string,subject:string,over:(string|null),az:(number|null),timeOffset:number,absTime:number,duration:number,framex:(number|null),fov:(number|null),distance:(number|null),sourceMissing?:true}>}
 */
export function applyRecipe(recipe, context) {
  if (!recipe || !Array.isArray(recipe.lanes)) throw new TypeError('applyRecipe: recipe.lanes 必填');
  const { group, leadPos, supportPos, sourceNodeId, sourceNodes, sourceDurations, coverageEnd, cuts, windowEnd } = context || {};
  if (!group || !Number.isFinite(group.time)) throw new TypeError('applyRecipe: group.time 必须是有限数');
  if (!leadPos || !leadPos.id) throw new TypeError('applyRecipe: leadPos.id 必填');
  // Wave4B：单人配方（needsMembers=1，如 steadicam_follow / hero_orbit_360）只锁定主角，
  //   不要求 supportPos。判定只看 needsMembers：双人配方（needsMembers=2）缺 supportPos
  //   仍抛 TypeError（那是调用方错误，不能被 `!supportPos` 兜底吞掉）。
  const singlePerson = recipe.needsMembers === 1;
  if (!singlePerson && (!supportPos || !supportPos.id)) throw new TypeError('applyRecipe: supportPos.id 必填');

  // —— 源动作解析（第48轮）——
  // srcMap 存在 = 调用方按角色分别给了 nid；否则退回旧签名单值。
  const srcMap = (sourceNodes && typeof sourceNodes === 'object' && !Array.isArray(sourceNodes)) ? sourceNodes : null;
  // 只把 null/'' 视作「取不到」，其余真值原样透传（与改前 `if (spec.copyOf)` 的判真口径一致）。
  const asNid = (v) => (v == null || v === '') ? null : v;
  const nidLead = srcMap ? asNid(srcMap.lead) : null;
  const nidSupport = srcMap ? asNid(srcMap.support) : null;
  const nidSingle = asNid(sourceNodeId);
  if (nidLead == null && nidSupport == null && nidSingle == null) {
    throw new TypeError('applyRecipe: sourceNodeId 或 sourceNodes.lead / sourceNodes.support 至少一个必填');
  }

  /**
   * lane.sourceRole → copyOf。
   * 'lead'    ：有 srcMap 只认 srcMap.lead（缺失就是缺，不许吃单值保底）；无 srcMap 才吃旧单值。
   * 'support' ：只认 srcMap.support；旧单值属 lead，绝不跨角色回落。
   * 无 sourceRole（旧配方）：沿用改造前的单值行为（有 srcMap 时无角色语义，取 lead 那格）。
   * 未知角色名：不猜，返回 null 交由调用方看 sourceMissing。
   */
  const resolveCopyOf = (role) => {
    if (role === 'lead') return srcMap ? nidLead : nidSingle;
    if (role === 'support') return nidSupport;
    if (role == null) return nidSingle != null ? nidSingle : nidLead;
    return null;
  };

  // —— 分母 D（第54轮根因修 + 2026-12-30 覆盖尾点修）——
  // 第54轮把 D 从 group.duration 改成 max(成员动作时长)，解决了“错峰时窗口偏短把长表演切短”；
  // 但当最长动作更早开始，D=max(时长) 会让尾点越过真实动作并集尾点（如 A 1–7s / B 2–4s → 尾点 8s > 7s）。
  // 现在优先用调用方给的真实覆盖尾点 coverageEnd：D = coverageEnd - group.time；
  // 未给 coverageEnd 的旧调用（CLI/离线判据）保留 max(sourceDurations) → group.duration 回落，逐位不变。
  const srcDurs = (Array.isArray(sourceDurations) ? sourceDurations : [])
    .map(Number).filter(x => Number.isFinite(x) && x > 0);
  let D;
  if (Number.isFinite(coverageEnd) && coverageEnd > group.time) D = coverageEnd - group.time;
  else if (srcDurs.length) D = Math.max(...srcDurs);
  else D = (Number.isFinite(group.duration) && group.duration > 0) ? group.duration : 2;
  D = Math.max(D, 1);
  // ★ 第101轮 W3（E3）：组窗上界 = 下一主轨 cut 时刻（若调用方给了 windowEnd）。
  //   病灶：D 只看成员动作时长，不看作者主轨下一 cut；town 19.25s lane4 在 19s 主轨 wide cut
  //   之后仍产出并驻留（W5 retime 后拖到 24s fade_out = 4.75s）。修法：D 夹到 windowEnd−group.time；
  //   缺省（旧调用/旧测例）逐位不变。
  if (Number.isFinite(windowEnd) && windowEnd > group.time) {
    D = Math.min(D, windowEnd - group.time);
  }

  // —— 单人特写机位接轴线（第52轮）——
  // 复用 computeAxis 取关系轴线法向 normal（=观众侧/相机可用侧），
  // 把它推成方位角 azimuth 随副本计划一起传下去。computeCameraPose 约定 fx=-sin(az),
  // fz=cos(az)，故「机位偏移方向 = normal」⇒ az = atan2(-normal.x, normal.z)。
  // 零回归红线：两角色重合（无真实关系）时不算轴线、不下发 az。
  //
  // ★ 第51轮：normal 不再取 computeAxis 的 normal（那是「右法向」且改前还会被世界朝向
  //   翻转）。改为由组级半平面 `side` 挑 left/right 之一，见下方构图片段。
  const ax0 = Number(leadPos.x) || 0, az0 = Number(leadPos.z) || 0;
  // 第100轮 W4：各角色世界朝向（弧度，可选）。给了才启用「朝向基准」方位求解；
  //   形如 { lead: 0, support: 0 }（atan2(x,z) 口径，缺角色/缺值时该角色退旧轴基准）。
  const facings = (context && context.facings && typeof context.facings === 'object' && !Array.isArray(context.facings))
    ? context.facings : null;
  // Wave4B：单人配方无 supportPos 时退化为 lead 自身（gap=0, separated=false），
  //   不 crash；构图在 singlePerson 分支仍按 frameH 反算 fov（见 solveFraming）。
  const bx0 = supportPos ? (Number(supportPos.x) || 0) : ax0;
  const bz0 = supportPos ? (Number(supportPos.z) || 0) : az0;
  const dxg = bx0 - ax0, dzg = bz0 - az0;
  const gap = Math.hypot(dxg, dzg);
  const separated = dxg * dxg + dzg * dzg > 1e-6;

  // —— 构图片段（第51轮）——
  // 组级半平面。'left' = 从 lead 看向 support 的左手侧。缺省 left。
  const side = context && (context.side === 'right') ? 'right' : 'left';
  const sideSign = side === 'left' ? 1 : -1;
  let axisU = null, halfN = null, towardLead = null, towardSupport = null;
  if (separated) {
    const { axis } = computeAxis({ x: ax0, z: az0 }, { x: bx0, z: bz0 });
    axisU = { x: axis.x, z: axis.z };
    halfN = resolveHalfNormal(axisU, side);                    // 该半平面的法向（相机所在侧）
    towardLead = { x: axisU.x, z: axisU.z };                    // lead 的正对方向 = A→B
    towardSupport = { x: -axisU.x, z: -axisU.z };
  }

  /**
   * 由配方声明的「画面竖直高度」反算视野角，并按景别规则取距离。
   *
   * 为什么距离先定、视野角反算：距离受物理约束（过肩者必须站在相机与主体之间），
   * 视野角可以自由换（换镜头）。反过来固定视野角、让距离随间距漂移，会让同一预设
   * 在两人靠近时变成全景、远离时变成特写 —— 那不是预设。
   *
   * @param {object} lane 配方 lane
   * @returns {{fov:number|null, distance:number|null}} distance 仅在视野角被钳住时给出
   */
  const solveFraming = (lane) => {
    // Wave4B：双人配方且两角色重合（!separated）时仍返回 null（原行为不变）；
    //   单人配方（singlePerson）即使无关系轴，也按景别默认距离 + frameH 反算 fov。
    if (!separated && !singlePerson) return { fov: null, distance: null };
    const frameH = Number(lane.frameH);
    if (!(frameH > 0)) return { fov: null, distance: null };
    const baseD = SHOT_DISTANCE[lane.shotType] ?? 5;
    // 双人同框宽镜：未钉距时运行时会把 SHOT_DISTANCE 乘 v4 体量比（0.388），
    // frameH=7.5 实际只得到 2.91m 画高，4-5 格站位的第二人直接出画。
    // frameBoth=true 时按两人间距显式钉住距离（显式距离不缩放），fov 仍按基准
    // 距离的 frameH 反算，保证人物体量稳定且两人都落在画面内。
    const wantsBoth = lane.frameBoth === true && separated;
    let d;
    let fovD;
    if (lane.overRole) {
      // 过肩：相机站到过肩者身后，距离 = 间距 + 后退量
      d = gap + resolveOverShoulderBack(gap);
      fovD = d;
    } else if (Number.isFinite(Number(lane.distance)) && Number(lane.distance) > 0) {
      // W6d-2b：配方显式钉住单镜距离（如 reverse_close 特写 2.0）——
      // 非过肩镜运行时 computeCameraPose 走 v4ShotDistance(2.0)=0.776，
      // 若此处按旧表 2.0 算 fov 却不写 dist，画幅会从 1.15 缩成 0.45 爆框。
      d = Number(lane.distance);
      fovD = d;
    } else if (wantsBoth) {
      // 2.6 倍间距：默认间距 4 → 12 与 WIDE 旧表一致；间距 8 → 20.8，
      // 水平半宽随距离增大，第二人仍留在画面 ±0.9 内。
      d = Math.max(baseD, gap * 2.6);
      fovD = baseD;
    } else {
      d = baseD;
      fovD = d;
    }
    let fov = resolveFovFromFrameHeight(frameH, fovD);
    if (fov > 75) { fov = 75; d = frameH / (2 * Math.tan((fov / 2) * Math.PI / 180)); }
    // W6d-2b：配方可声明 fovFloor（如 reverse_close 胸像用 12），让 50–85mm 长焦胸像不被 18° 强制下钳；
    // 未声明（undefined）保持旧 18° 契约零回归。
    const fovFloor = (Number.isFinite(Number(lane.fovFloor)) && Number(lane.fovFloor) > 0) ? Number(lane.fovFloor) : 18;
    const minFov = Math.min(75, Math.max(8, fovFloor));
    if (fov < minFov) {
      fov = minFov;
      // 过肩镜不允许为凑 frameH 而把相机拉进过肩者身体：机位必须保持在
      // gap + 后退量处，宁可画幅随间距略放大，也要保住前景肩头遮挡关系。
      if (!lane.overRole) d = frameH / (2 * Math.tan((fov / 2) * Math.PI / 180));
    }
    const r2f = (x) => Math.round(x * 100) / 100;
    // 距离与景别默认值的差超过 0.05 格才写盘（否则沿用宏行缺省，保持旧文本干净）
    // 显式钉距的 lane 必须写盘（否则运行时回落 v4ShotDistance 缩放表，与求解距离不一致）
    const pinnedD = Number.isFinite(Number(lane.distance)) && Number(lane.distance) > 0;
    const needDist = pinnedD || wantsBoth || Math.abs(d - baseD) > 0.05;
    return { fov: r2f(fov), distance: needDist ? r2f(d) : null };
  };

  /**
   * 单人镜头的世界方位角。
   *
   * 第100轮 W4：方位基准分两路——
   *   ① context.facings 给了该角色的世界朝向（弧度，atan2(x,z) 口径，与 group.rotation.y 一致）：
   *      以「被摄人物朝向」为基准（azRelDeg 的语义本来就是「相对人物正面」：0=正脸、30=四分之三脸、
   *      90=侧脸）。人物没有沿轴对视时（如两人都朝 +Z），轴基准会把机位放到人物背后拍后脑勺
   *      （实测 az=-2.88 ≈ 相对朝向 -165°）。偏转符号取「机位方向在组级半平面上投影更大」的一侧
   *      （尽量不越轴；同分取 +）；结果再过背面区兜底：相对朝向落入背后半平面（|Δ|>π/2）时折回正面侧。
   *   ② 未给 facings：沿用旧「组关系轴 + 半平面」公式（人物沿轴对视的既有口径，判据锚），
   *      输出与改前逐位一致（零回归）。
   *
   * @param {'lead'|'support'|'both'} role subject 角色
   * @param {number} azRelDeg 相对正对方向的偏转角（度，正 = 朝 side 侧）
   * @returns {number|null} 世界方位角（弧度）；无真实站位时 null
   */
  const solveAzimuth = (role, azRelDeg) => {
    if (!separated || !axisU || !halfN) return null;
    if (!Number.isFinite(azRelDeg)) return null;
    const facing = (facings && Number.isFinite(facings[role])) ? facings[role] : null;
    if (facing == null) {
      // —— 旧路径：组关系轴 + 组级半平面（未提供朝向时保持原行为）——
      const toward = role === 'support' ? towardSupport : towardLead;
      const th = azRelDeg * Math.PI / 180;
      const c = Math.cos(th), s2 = Math.sin(th);
      const dir = {
        x: toward.x * c + halfN.x * s2,
        z: toward.z * c + halfN.z * s2,
      };
      // computeCameraPose 约定 fx = -sin(az), fz = cos(az) ⇒ az = atan2(-dir.x, dir.z)
      return Math.round(Math.atan2(-dir.x, dir.z) * 100) / 100;
    }
    // —— 新路径：以被摄人物朝向为基准 ——
    const rel = azRelDeg * Math.PI / 180;
    const dirOf = (a) => ({ x: -Math.sin(a), z: Math.cos(a) });
    const halfScore = (d) => d.x * halfN.x + d.z * halfN.z;
    // 符号择优：机位方向尽量留在声明的半平面一侧（不越轴）；两侧同分（如人物朝向 ⊥ 半平面）
    // 时取 +rel（看脸优先于半平面）。
    const relUsed = halfScore(dirOf(facing + rel)) >= halfScore(dirOf(facing - rel)) ? rel : -rel;
    let az = facing + relUsed;
    // 背面区兜底：机位相对人物朝向落入背后半平面（|Δ|>π/2，azRelDeg>90 或异常输入）时折回正面侧。
    let delta = Math.atan2(Math.sin(az - facing), Math.cos(az - facing));
    if (Math.abs(delta) > Math.PI / 2) {
      delta = (delta > 0 ? 1 : -1) * (Math.PI - Math.abs(delta));
    }
    return Math.round((facing + delta) * 100) / 100;
  };

  // 归一切分点：长度 = lane 数 - 1
  // durationFraction 的声明口径：1.0 / 0.75 / 0.5 / 0.25 的尾段占比，
  // 对应起点分数 0 / 0.25 / 0.5 / 0.75（= 1 - durationFraction）。
  // 旧实现先 normalizeOverlapCuts(cuts, nLanes) 拿到等分默认值，导致 lane.durationFraction
  // 的兜底永远不触发；这里改为未显式给 cuts 时从配方 lane 推导默认切点。
  const nLanes = recipe.lanes.length;
  const dfCuts = recipe.lanes.slice(1).map(l => Number(l.durationFraction));
  const derivedCuts = (!Array.isArray(cuts) && dfCuts.length && dfCuts.every(Number.isFinite))
    ? dfCuts.map(x => +(1 - x).toFixed(4))
    : undefined;
  const cutPts = normalizeOverlapCuts(Array.isArray(cuts) ? cuts : derivedCuts, nLanes);
  // 组底镜可见开场：recipe.baseLeadFraction 声明组窗口开头留给 group 底镜的比例（0~0.35）。
  // 没有该字段的配方保持原起点（零回归）；reverse / reverse_close 声明后可真正看见双人全景。
  const baseLeadRaw = Number(recipe.baseLeadFraction);
  const baseLeadFraction = Number.isFinite(baseLeadRaw) ? Math.min(0.35, Math.max(0, baseLeadRaw)) : 0;
  const usableSpan = 1 - baseLeadFraction;

  const r2 = (x) => Math.round(x * 100) / 100;
  // 四条同尾：尾锚定在 group.time+D，每条 duration = 尾 − 自身起。
  const endAbs = r2(group.time + D);

  const plan = [];
  recipe.lanes.forEach((lane, idx) => {
    // 按角色角色解析 subject / over 的站位
    let subjectPos = null;
    if (lane.subjectRole === 'lead') subjectPos = leadPos;
    else if (lane.subjectRole === 'support') subjectPos = supportPos;
    else if (lane.subjectRole === 'both') subjectPos = { id: null, x: (ax0 + bx0) / 2, z: (az0 + bz0) / 2 };

    let overPos = null;
    if (lane.overRole === 'lead') overPos = leadPos;
    else if (lane.overRole === 'support') overPos = supportPos;

    // 起播切分点：第 0 条从 baseLead 之后起，后续从 cuts 数组取并铺满剩余可用段
    const rawStartFrac = idx === 0
      ? 0
      : (cutPts[idx - 1] != null ? cutPts[idx - 1] : 1 - lane.durationFraction);
    const startFrac = baseLeadFraction + rawStartFrac * usableSpan;
    const absTime = r2(group.time + startFrac * D);
    const duration = r2(endAbs - absTime);
    // 越界 lane（起点已到/过组窗尾）不产出：不产语义为空的副本行（零宽度镜头）
    if (!(duration > 0.02)) return;


    // 这条 lane 认哪个角色的卡（第48轮）：由配方 lane.sourceRole 声明，缺源则显式标记。
    const srcRole = (lane.sourceRole != null) ? lane.sourceRole : null;
    const copyOf = resolveCopyOf(srcRole);

    // —— 构图（第51轮）——
    // framex 是「相对组级半平面的幅值」，乘两个符号得到实际屏幕横坐标：
    //   sideSign：翻转半平面 ⇒ 整组镜像。
    //   roleSign：subject 是从角色时取反。
    //
    // roleSign 为什么必须有（第51轮实测补上的一半）：
    //   正反打的两台过肩机位视线相反，轴线「同一侧」在各自画面里投影到相反的屏幕方向。
    //   若四条 lane 都用 +0.20，F2 的过肩者会跑到画面右侧 x=+2.29（出画），
    //   而且它所在半区根本无解（角差方程在该侧没有零点）。
    //   真实正反打里，A 与 B 在整组四个镜头中各自固定在一侧 —— 这就是互换的由来。
    const roleSign = lane.subjectRole === 'support' ? -1 : 1;
    // 构图（第51轮）与镜内运动（第57轮）。
    // lane.rig（第57轮新可选字段）：九字段之外的第 10 个字段，取值必须是
    // CAMERA_RIG_ACTIONS 的键（如 dolly_in）。原样进 spec.rig；null 不写。
    // 带 rig 的副本机位随时间移动，computeCopyCamMarkers 有意跳过它们
    // （运镜轨迹分支负责画），小地图上以运镜轨迹形态出现。
    const framexDecl = Number(lane.framex);
    const framex = (separated && Number.isFinite(framexDecl))
      ? Math.round(framexDecl * sideSign * roleSign * 100) / 100
      : null;
    // 方位角：配方给相对偏转角时按半平面换算；旧配方只给 azFromAxis 时按 90° 兼容。
    // 判 null 用 `!= null` 而不是 Number.isFinite(Number(x))：后者把 null 读成 0，
    // 会让「未声明偏转角的过肩镜」拿到 az=0（正对），与「不声明」的语义相反。
    const azRelRaw = (lane.azRelDeg != null && Number.isFinite(Number(lane.azRelDeg)))
      ? Number(lane.azRelDeg)
      : (lane.azFromAxis ? 90 : null);
    const az = azRelRaw == null ? null : solveAzimuth(lane.subjectRole, azRelRaw);
    const framing = solveFraming(lane);

    const spec = {
      lane: lane.lane,
      shotId: `lane_${lane.lane}`,
      copyOf,
      shotType: lane.shotType,
      subject: subjectPos ? subjectPos.id : null,
      over: overPos ? overPos.id : null,
      az,
      // ★ 第101轮 W3：配方声明的语义锚点（归一为小写 id）；未声明/非法 → null（不写 anchor=）。
      anchor: (() => {
        if (lane.anchor == null || lane.anchor === '') return null;
        return normalizeAnchorKeyStrict(lane.anchor) || null;
      })(),
      timeOffset: r2(absTime - group.time),
      absTime,
      duration,
      // 构图三量（缺省不写进宏行；null 表示这一 lane 不受构图控制）
      framex,
      fov: framing.fov,
      distance: framing.distance,
      // 镜内运动（第57轮）：配方 lane.rig 原样透传；null/缺省 = 无镜内运动
      rig: (lane.rig != null && lane.rig !== '') ? lane.rig : null,
      // Wave4B：镜内运动类型（'follow' | 'orbit' | null）。配方 lane.movement 声明；
      //   null = 沿用 cut 静态机位。与 rig 正交：rig 是 CAMERA_RIG_ACTIONS 的运镜动作，
      //   movement 是 camera_follow / camera_orbit 这类连续事件类型。下游序列化层据此
      //   决定产 follow/orbit 事件还是 cut 行（本步只透传，不改 copySpecToMacroLine）。
      movement: (lane.movement != null && lane.movement !== '') ? lane.movement : null,
      // Wave4B：orbit 几何量（仅 movement='orbit' 时有意义）。原样透传，缺省 null。
      //   对应 camera_orbit 事件的 radius/height/revolutions（macro-system.js:1469+）。
      orbitRadius: Number.isFinite(Number(lane.orbitRadius)) ? Number(lane.orbitRadius) : null,
      orbitHeight: Number.isFinite(Number(lane.orbitHeight)) ? Number(lane.orbitHeight) : null,
      revolutions: Number.isFinite(Number(lane.revolutions)) ? Number(lane.revolutions) : null,
      // Wave6：orbit 圆心世界坐标（仅 movement='orbit' 时有意义）。
      //   camera_orbit 事件需要 center=[x,y,z]（macro-system.js:1473），follow 用 target= 角色 id
      //   动态跟随，orbit 是固定圆心环绕——故在此把 leadPos 的世界坐标落进 spec，
      //   供 copySpecToMacroLine 序列化成 center=x,y,z 宏行。Y=1.0 取角色躯干中心高度。
      center: (lane.movement === 'orbit') ? [r2(ax0), 1.0, r2(az0)] : null,
    };
    // 缺源标记只在真的缺时追加（有源时对象键序与改前逐字节一致）。
    if (copyOf == null) spec.sourceMissing = true;
    plan.push(spec);
  });

  return plan;
}

/**
 * 给定一个汇流组，产出 F1–F4 四条副本的「建副本计划」（纯计算，不落节点）。
 *
 * 【第55轮重构】此函数现为 backward-compat 薄壳：内部加载 reverse 配方并调 applyRecipe。
 *   旧签名与返回值逐位保留，外部调用方零改动。
 *
 * 分母 D（第54轮根因修）：
 *   D = 被选为汇流的那几个成员动作时长的 max。汇流扫描产出的 group.duration 是
 *   「连续重叠窗口长度」（t1-t0，是区间交，≤ min 成员时长），不是成员表演时长的 max；
 *   当两成员动作起点错开或时长不等时，它偏短。叠层序列必须覆盖较长那一方的整段表演，
 *   故 D 改从真实成员动作时长取 max（sourceDurations），不再借用重叠窗口当分母。
 *
 * @param {object}   args
 * @param {{time:number,duration:number}} args.group  组主节点（汇流窗口）
 * @param {{id:string,x?:number,z?:number}} args.charA  角色 A（= lead，主角色）
 * @param {{id:string,x?:number,z?:number}} args.charB  角色 B（= support，从角色）
 * @param {string}   args.sourceNodeId  副本 copyOf 指向的来源动作节点 id（旧签名·单值）
 * @param {{lead?:string,support?:string}} [args.sourceNodes]  各角色各自的来源动作 nid
 *        （第48轮·2→3 分配维度；给了它且配方声明了 sourceRole 时按角色取卡）
 * @param {Array<number>} [args.cuts]  切分点分数数组（默认等分 0.25/0.5/0.75）
 * @param {Array<number>} [args.sourceDurations]  各成员被选动作的时长（秒）；D=其 max
 * @returns {Array<{lane:number,shotId:string,copyOf:(string|null),shotType:string,subject:string,over:(string|null),az:(number|null),timeOffset:number,absTime:number,duration:number,sourceMissing?:true}>}
 */
export function buildReversePresetPlan({ group, charA, charB, sourceNodeId, sourceNodes, cuts, sourceDurations, coverageEnd, side, facings, windowEnd }) {
  // 第55轮：加载 reverse 配方并应用。charA=lead, charB=support（旧调用方约定）。
  // 同步 import 以保持旧 API 的同步签名（浏览器侧配方已在 IIFE 里 await 过）。
  const recipe = REVERSE_RECIPE_CACHE;
  return applyRecipe(recipe, {
    group,
    leadPos: charA,
    supportPos: charB,
    sourceNodeId,
    sourceNodes,
    sourceDurations,
    coverageEnd,
    cuts,
    side,
    // 第100轮 W4：各角色世界朝向（可选；给了才启用朝向基准方位求解）
    facings,
    // 第101轮 W3（E3）：下一主轨 cut 时刻（可选；给了才把组窗 D 夹在其内）
    windowEnd,
  });
}

// 反向打配方的同步缓存（模块加载时预加载，供同步的 buildReversePresetPlan 使用）
const REVERSE_RECIPE_CACHE = REVERSE_RECIPE;

/**
 * 把一条副本计划序列化成宏 [镜头] 段可追加的 cut 行（CLI --apply 用）。
 * 字段顺序与 macro-system.js 相机行序列化逐位对齐：
 *   shot= → subject= → over= → az= → dur= → copyOf= → lane=
 * over 为 null（单人特写）时不写 over=；duration>0 才写 dur=（与序列化稀疏风格一致）。
 * copyOf 为 null（sourceMissing：该 lane 认不到来源动作卡）时不写 copyOf=——
 *   绝不写 copyOf=null / copyOf= 空串（那会让宏解析出孤儿副本）。
 */
export function copySpecToMacroLine(spec) {
  // ★ Wave6 修复：movement='follow'/'orbit' 序列化为 camera_follow/camera_orbit 宏行。
  //   Wave4B 前本函数恒输出 `cut`，导致 steadicam_follow / hero_orbit_360 配方产出的
  //   follow/orbit spec 在落盘时塌成静态 cut 行——相机既不跟随也不环绕。
  //   参照 macro-system.js parseCameraLine 的 follow/orbit 分支（:1455/:1469）字段格式：
  //     follow → target=<角色id> dur=N
  //     orbit  → center=x,y,z radius=N height=N revolutions=N dur=N
  //   cut 路径（既有双人正反打/特写）逐字不变，零回归。
  if (spec.movement === 'follow') {
    let line = `${spec.absTime}: follow`;
    // follow 事件用 target= 锁定角色 id（runtime 动态跟随），不是 subject=。
    if (spec.subject) line += ` target=${spec.subject}`;
    if (Number.isFinite(spec.duration) && spec.duration > 0) line += ` dur=${spec.duration}`;
    if (spec.copyOf) line += ` copyOf=${spec.copyOf}`;
    if (Number(spec.lane) > 0) line += ` lane=${spec.lane}`;
    return line;
  }
  if (spec.movement === 'orbit') {
    let line = `${spec.absTime}: orbit`;
    // orbit 事件用固定圆心 center=[x,y,z]（macro-system.js:1473），radius/height/revolutions
    //   由配方声明。缺省 center 时不写（runtime 兜底 [0,15,0]）。
    if (Array.isArray(spec.center)) line += ` center=${spec.center.join(',')}`;
    if (spec.orbitRadius != null) line += ` radius=${spec.orbitRadius}`;
    if (spec.orbitHeight != null) line += ` height=${spec.orbitHeight}`;
    if (Number.isFinite(spec.duration) && spec.duration > 0) line += ` dur=${spec.duration}`;
    if (spec.revolutions != null) line += ` revolutions=${spec.revolutions}`;
    if (spec.copyOf) line += ` copyOf=${spec.copyOf}`;
    if (Number(spec.lane) > 0) line += ` lane=${spec.lane}`;
    return line;
  }
  // —— 既有 cut 路径（双人正反打 / 单人特写），逐字不变 ——
  let line = `${spec.absTime}: cut`;
  if (spec.shotType) line += ` shot=${spec.shotType}`;
  if (spec.subject) line += ` subject=${spec.subject}`;
  if (spec.over) line += ` over=${spec.over}`;
  // 第101轮 W3：语义锚点（排在 subject/over 之后、az 之前；未声明不写，旧文本逐字节不变）
  if (spec.anchor) line += ` anchor=${spec.anchor}`;
  // 单人特写的 normal 侧方位角（弧度）。过肩镜 over 分支不读 az；无关系时为 null 不写。
  if (spec.az != null) line += ` az=${spec.az}`;
  // 显式取景距离（仅当与景别默认差超过 0.05 格时才有值）。
  if (spec.distance != null) line += ` dist=${spec.distance}`;
  // 叠层时长：副本显式带 duration。
  if (Number.isFinite(spec.duration) && spec.duration > 0) line += ` dur=${spec.duration}`;
  if (spec.copyOf) line += ` copyOf=${spec.copyOf}`;
  if (Number(spec.lane) > 0) line += ` lane=${spec.lane}`;
  // ★ 第51轮·构图两量。追加在行末：既有字段的顺序与位置逐字不变，
  //   旧工程导出文本因此逐字节相同（这两个键缺省时不写）。
  if (spec.framex != null) line += ` fx=${spec.framex}`;
  if (spec.fov != null) line += ` fov=${spec.fov}`;
  // ★ 第57轮·镜内运动。排在 fx/fov 之后（新键只许追加在行末，保旧文本逐字节稳定）。
  if (spec.rig != null) line += ` rig=${spec.rig}`;
  return line;
}

/** lane → sourceRole 速查（skipped 说明用；配方无 sourceRole 时为 null）。 */
const LANE_SOURCE_ROLE = new Map(
  (REVERSE_RECIPE_CACHE.lanes || []).map(l => [l.lane, l.sourceRole != null ? l.sourceRole : null])
);

/**
 * CLI 便利入口：给定一个汇流候选 + 两条成员轨，产出 [组主行, F1..F4 副本行]。
 * 组主行复用 converge-detect.candidateToMacroLine（不另写 group 行格式）。
 *
 * sourceMissing（第48轮）：某个 lane 认不到来源动作 nid 时，该行照样产出但**不带 copyOf=**，
 *   并把可读说明放进返回的 skipped[]（不静默丢，也不静默回落成别的角色的 nid）。
 *   上层（调用方）看到 skipped 自行决定：报错 / 提示补 nid / 丢弃该行。
 *
 * @param {object} args
 * @param {{time:number,duration:number,group:string}} args.candidate  detectConvergeCandidates 的输出
 * @param {Array<{id:string,x?:number,z?:number,duration?:number}>} args.members  与 candidate.group 成员同序
 * @param {string} [args.sourceNodeId]  来源动作节点 id（旧签名·单值，只喂 sourceRole='lead' 的 lane）
 * @param {{lead?:string|null,support?:string|null}} [args.sourceNodes]  各成员各自的来源动作 nid
 * @param {Array<number>} [args.cuts] 切分点分数（默认 0.25/0.5/0.75）
 * @returns {{groupLine:string,copyLines:Array<string>,plan:Array,skipped:Array<{lane:number,shotId:string,sourceRole:(string|null),reason:string,message:string}>,sourceMissing:boolean}}
 */
export function buildComboApplyLines({ candidate, members, sourceNodeId, sourceNodes, cuts, side, facings, windowEnd }) {
  if (!candidate || !candidate.group) throw new TypeError('buildComboApplyLines: candidate.group 必填');
  const ids = candidate.group.split(',').map(s => s.trim()).filter(Boolean);
  if (ids.length < 2) throw new TypeError('buildComboApplyLines: 正反打需要至少 2 个成员');
  const charA = members && members[0] ? members[0] : { id: ids[0] };
  const charB = members && members[1] ? members[1] : { id: ids[1] };
  const sourceDurations = (members || [])
    .map(m => (m && Number.isFinite(m.duration)) ? Number(m.duration) : null)
    .filter(x => x != null && x > 0);
  const plan = buildReversePresetPlan({ group: candidate, charA, charB, sourceNodeId, sourceNodes, cuts, sourceDurations, side, facings, windowEnd });

  const copyLines = [];
  const skipped = [];
  for (const spec of plan) {
    // 缺源 lane：行照出（保住四拍节奏与 lane 身份），但不带 copyOf=，并逐条记账。
    if (spec.sourceMissing) {
      const role = LANE_SOURCE_ROLE.has(spec.lane) ? LANE_SOURCE_ROLE.get(spec.lane) : null;
      skipped.push({
        lane: spec.lane,
        shotId: spec.shotId,
        sourceRole: role,
        reason: 'sourceMissing',
        message: `lane ${spec.lane}（${spec.shotType}，主体 ${spec.subject}）认不到 sourceRole=${role == null ? '(未声明)' : role} 的来源动作 nid，该行不带 copyOf=`,
      });
    }
    copyLines.push(copySpecToMacroLine(spec));
  }

  return {
    groupLine: candidateToMacroLine(candidate),
    copyLines,
    plan,
    skipped,
    sourceMissing: skipped.length > 0,
  };
}
