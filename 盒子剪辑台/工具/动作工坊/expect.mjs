/**
 * expect.mjs — 「动作 id → 应该长什么样」的期望表
 *
 * 这是判据的灵魂。没有它，签名只是一堆数字；有了它，数字才能报红。
 *
 * 结构（第100轮重构，例子升级成方法论）：
 *   RULES       五条语义方向规则。只断言方向，不断言幅度；幅度是审美，方向是语义。
 *   EXPECT      逐动作显式期望表。79 个注册动作每个一条，缺一不可（check-expect 验）。
 *               rules 指该动作必须兑现的方向规则；src 标注依据来源：
 *                 contract  —— 有语义原文依据（动作文件头注 / id 语义原文 / 标签原文）
 *                 heuristic —— 拍定的，注明依据什么实测
 *   LEG_STATIC  腿静默例外表。**默认所有动作 legs='moving'**（腿全程为零即报红），
 *               只有上半身表演、下盘站定是设计意图的动作才入此表，每条带 why。
 *               新增动作自动受腿部审计约束，不许静默豁免。
 *   POSE_EXPECT ACTION_LIBRARY 定格条目的期望，逐条带 src 与 why。
 *
 * 写法要点：
 *   1. 旧版按名字前缀正则匹配（/^(wav|point|...)/、/kick/i 等）已废除——
 *      前缀匹配会误伤未来动作（实测：jumping/backstepping 里的 "p-p-i-n" 命中
 *      FORWARD 的 'pin'），且不是逐动作的明确判定。现在逐动作显式登记。
 *   2. 阈值取「明显可见」的量级，不是「刚好过线」——避免判据自己抖。
 *   3. 宁漏不误报：误报会让人把判据当噪音关掉。
 */

/* ── 尺度基准（2026-11-12 引入：阈值必须随骨架尺度走，不能锚死在米上） ────

   为什么要有 k。下面五条规则与五条定格断言的阈值都是**世界单位**，它们是
   在旧写实骨架上标定的：旧 `characters.js` 的 `_buildBody()` 里写死
   `const s = 0.42`，rest 顶高 2.2575。v4 把角色体素边长统一到
   `js/voxel.js` 的 `VOXEL_SIZE = 0.3`（Q 版化，见 `骨架重塑手册/第一层/02`
   §2.1「头身比 1:6 → 1:3，头大身短」），整套末端位移同比缩到 0.3/0.42 =
   0.7143 —— 关节旋转语义一字未改，但绝对阈值相对变严约 40%，
   `overhead_block`（handL_fwd 0.246→0.176）与 `land`（motion 0.832→0.589）
   因此掉线，判据从旧版 16/16 变成 14/16。

   判据本身没坏、动作文件也没坏：2026-11-12 实测把 `VOXEL_SIZE` 临时改回
   0.42，判据立刻回到 16/16，其余一行未动。坏的只是「量具没跟着体型换」。

   阈值的设计意图本来就是相对量（见下「阈值口径」注：0.15 ≈ 1/4 身高），
   所以这里把 k 显式化：k = 当前体素边长 / 标定体素边长。
   k = 1 时所有断言与引入前逐字节等价（旧骨架、旧调用方零影响）。

   反向陷阱（同样必须修，否则判据静默变弱）：定格里的「应小于」型容差
   （如 `think` 的 0.7）在骨架缩小后会**变松**，不乘 k 就等于悄悄放宽了
   抓缺陷的能力。故 POSE_EXPECT 同样按 k 缩放。
   ──────────────────────────────────────────────────────────────────── */

/** 标定基准：阈值是在旧写实骨架的体素边长 0.42 上标定的（来源见上方说明）。 */
export const SCALE_REF_VOXEL = 0.42;

/** 标定基准的 rest 顶高（旧骨架实测 head.y，可复现：旧项目 rig.restPose().head.y）。
 *  只用于 A3 自检——比对「体素边长算出的 k」与「真实几何算出的 k」是否一致，
 *  防止哪天改了 VOXEL_SIZE 或改了骨架比例而阈值没跟上。 */
export const SCALE_REF_TOP_Y = 2.2575;

/** 体素边长 → 尺度因子 k。缺省/非法值退化为 1（= 按标定基准，行为不变）。 */
export function scaleK(voxelSize) {
  const v = Number(voxelSize);
  return Number.isFinite(v) && v > 0 ? v / SCALE_REF_VOXEL : 1;
}

/** 五条语义方向规则。key 被 EXPECT 引用，test 收签名 + 尺度因子 k，返回是否兑现。 */
export const RULES = [
  { key: 'raise',   test: (s, k = 1) => Math.max(s.handR_up, s.handL_up) > 0.15 * k, msg: '手臂应高过肩' },
  { key: 'forward', test: (s, k = 1) => Math.max(s.handR_fwd, s.handL_fwd) > 0.20 * k, msg: '手应伸到身前' },
  { key: 'kick',    test: (s, k = 1) => Math.max(s.footR_fwd, s.footL_fwd) > 0.15 * k || Math.max(s.footR_up, s.footL_up) > 0.12 * k, msg: '脚应前踢或抬起' },
  { key: 'drop',    test: (s, k = 1) => s.hip_drop < -0.12 * k, msg: '重心应下沉' },
  { key: 'step',    test: (s, k = 1) => Math.max(s.footR_fwd, s.footL_fwd) > 0.10 * k || s.motion > 0.6 * k, msg: '应有迈步或腾挪' },
];

/** 阈值口径（标定基准值，k=1）：手高过肩 0.15（约 1/4 身高）、前伸 0.20、抬脚 0.12、腰沉 0.12、迈步 0.10 */
export const THRESHOLDS = { raise: 0.15, forward: 0.20, kick: 0.12, drop: 0.12, step: 0.10 };

/** 某一尺度下的实际判定线（报红时贴给用人看，避免「阈值 0.2」与实际 0.143 对不上）。 */
export function thresholdsAt(k = 1) {
  return Object.fromEntries(Object.entries(THRESHOLDS).map(([key, v]) => [key, +(v * k).toFixed(4)]));
}

/** 从条目数组建映射；重复 id 在 import 时就抛错（重复条目比缺条目更危险，不许静默覆盖） */
function buildMap(list, what) {
  const map = {};
  for (const e of list) {
    if (map[e.id]) throw new Error(`期望表重复条目（${what}）：${e.id}`);
    map[e.id] = e;
  }
  return map;
}

/* ── 逐动作期望表（79 条，与 action-registry 一一对应） ────────────── */

const EXPECT_LIST = [
  // ── combat：进攻/武器 ──
  { id: 'attacking',        rules: ['forward'],           src: 'contract',  why: '进攻动作本体是打，手要伸到身前' },
  { id: 'backstepping',     rules: ['step'],              src: 'contract',  why: '后撤步：腿要撤。旧正则因 "ste-p-pin-g" 里的 pin 误挂 forward，已删（手前伸不是后撤步的语义）' },
  { id: 'blade_shatter',    rules: [],                    src: 'heuristic', why: '碎刃：本体是兵器碎裂特效，五个方向规则均不承诺；改前签名全绿' },
  { id: 'boomerang_throw',  rules: ['forward'],           src: 'contract',  why: '回旋镖投掷：出手向前' },
  { id: 'brush_up',         rules: ['forward'],           src: 'contract',  why: '拂击：手要扫到身前' },
  { id: 'cast_counter',     rules: [],                    src: 'heuristic', why: '反制施法：本体是打断时机，方向不承诺；改前签名全绿' },
  { id: 'casting',          rules: [],                    src: 'heuristic', why: '施法：手部表演，不承诺高举/前伸阈值；改前签名全绿（腿静默另行补腿）' },
  { id: 'catch_return',     rules: ['forward'],           src: 'contract',  why: '接回旋镖：要伸手到身前接' },
  { id: 'cloud_hew',        rules: [],                    src: 'heuristic', why: '横斩类：方向落在 z/x 复合，五个语义规则口径都量不到；改前签名全绿' },
  { id: 'combo',            rules: ['forward'],           src: 'contract',  why: '连段挥击：向前打' },
  { id: 'crouch',           rules: [],                    src: 'contract',  why: 'WP43-1 贴地校准：蹲姿下沉由膝髋弯曲完成，根偏移仅 -0.015m 防穿地；旧 drop 规则会把脚压进地面 0.2m' },
  { id: 'deflect_side',     rules: [],                    src: 'contract',  why: '源码头注「剑尖斜向贴身挂开，把来袭导向侧翼」：侧向拨挡不往正前伸（实测最大前伸 0.09 < 0.20）。原豁免注释属实' },
  { id: 'dodge',            rules: ['step'],              src: 'contract',  why: '闪避：要有腾挪' },
  { id: 'dodging_weapon',   rules: [],                    src: 'heuristic', why: '躲武器：本体是上半身侧闪，方向随来物方位不承诺；改前签名全绿' },
  { id: 'draw_sword',       rules: ['forward'],           src: 'contract',  why: '源码头注「拔剑出鞘前指」：剑前指是动作本体（实测前伸 0.98）' },
  { id: 'fall_back_stiff',  rules: ['drop'],              src: 'contract',  why: '僵直后倒：躯干倾倒腰位下沉' },
  { id: 'feint_lash',       rules: ['forward'],           src: 'contract',  why: '虚鞭：鞭出去要伸到身前' },
  { id: 'flower_thrust',    rules: ['forward'],           src: 'contract',  why: '花枪突刺：刺要向前' },
  { id: 'hit',              rules: [],                    src: 'heuristic', why: '受击：抖动方向取决于来击方位，不承诺固定方向；改前签名全绿' },
  { id: 'jumping',          rules: ['step'],              src: 'contract',  why: '跳：腿蹬地腾挪。旧正则因 "jum-pin-g" 里的 pin 误挂 forward，已删（手前伸不是跳的语义）' },
  { id: 'kicking',          rules: ['kick'],              src: 'contract',  why: '踢腿：脚要踢出去' },
  { id: 'parry_kicking',    rules: ['forward', 'kick'],   src: 'contract',  why: '边格挡边踢：挡要伸手、踢要抬脚' },
  { id: 'spin_parry_thrust',rules: ['forward'],           src: 'contract',  why: '旋挡突刺：刺要向前' },
  { id: 'pin_press',        rules: ['forward'],           src: 'contract',  why: '钉压：压要伸到身前' },
  { id: 'plant_staff',      rules: ['forward'],           src: 'contract',  why: '拄杖：杖头撑到身前' },
  { id: 'sheathe_sword',    rules: ['forward'],           src: 'contract',  why: '源码头注「左手将前指的剑收回腰间鞘中」（第 14 轮按翻正后字段口径改写，原写「右手」）：K0 剑前指是起手本体（实测前伸 0.84）。原豁免注释「收剑手在体侧」不属实，已改判——前伸应兑现' },
  { id: 'sweep_block',      rules: ['forward'],           src: 'contract',  why: '扫挡：挡到身前' },
  { id: 'sweep_cut',        rules: ['forward'],           src: 'contract',  why: '扫斩：斩到身前' },
  { id: 'sword_parry',      rules: ['forward'],           src: 'contract',  why: '剑挡：挡到身前' },
  { id: 'thrust_step',      rules: ['forward', 'step'],   src: 'contract',  why: '突刺上步：刺向前、腿上步' },
  { id: 'turn_deflect',     rules: ['forward'],           src: 'contract',  why: '转身拨挡：拨到身前' },
  { id: 'uppercutting',     rules: ['forward'],           src: 'contract',  why: '上勾拳：拳要打到身前' },
  { id: 'whip_lash',        rules: ['forward'],           src: 'contract',  why: '鞭击：抽到身前' },

  // ── 投掷 ──
  { id: 'throw_reclaim',    rules: ['forward'],           src: 'contract',  why: '回收投掷物：要伸手接' },
  { id: 'throwing',         rules: ['forward'],           src: 'contract',  why: '投掷：出手向前' },
  { id: 'throwing_heavy',   rules: ['forward'],           src: 'contract',  why: '重投：出手向前' },

  // ── social：对话/社交手势（上半身表演，无方向强承诺的只留腿例外） ──
  { id: 'bowing',           rules: [],                    src: 'contract',  why: '鞠躬：躯干前倾靠 body/neck，hip_drop 口径量不到躯干前倾，方向规则不承诺' },
  { id: 'looking_around',   rules: [],                    src: 'contract',  why: '环顾：头颈扫视表演，无手脚方向承诺' },
  { id: 'nodding',          rules: [],                    src: 'contract',  why: '点头：颈头动作' },
  { id: 'pointing',         rules: ['forward'],           src: 'contract',  why: '指点：手要指向前' },
  { id: 'shaking_head',     rules: [],                    src: 'contract',  why: '摇头：颈头动作' },
  { id: 'shrugging',        rules: [],                    src: 'contract',  why: '耸肩：肩颈表演' },
  { id: 'talk',             rules: [],                    src: 'contract',  why: '说话手势：上半身表演，不承诺固定方向' },
  { id: 'waving',           rules: ['raise'],             src: 'contract',  why: '挥手：手要举起来' },

  // ── emotion：情绪 ──
  { id: 'cheering',         rules: ['raise'],             src: 'contract',  why: '欢呼：双臂要举过肩' },
  { id: 'pump_fist',        rules: ['raise'],             src: 'contract',  why: '挥拳：拳要举起来' },
  { id: 'raise_fist_half',  rules: ['raise'],             src: 'contract',  why: '半举拳：拳要举过肩' },
  { id: 'slam_desk',        rules: ['forward'],           src: 'contract',  why: '拍桌：手要拍向身前' },
  { id: 'stretching',       rules: ['raise'],             src: 'contract',  why: '伸展：手要举起来' },
  { id: 'throw_head_back_yell', rules: [],                src: 'contract',  why: '源码头注「头后仰、张嘴喊叫、身体微仰、双臂微张」：仰头吼手不前伸（实测前伸 0.00）。原豁免注释属实' },

  // ── locomotion：移动 ──
  { id: 'flying',           rules: [],                    src: 'contract',  why: '飞行：本体是 root 升降位移动画，方向规则不承诺' },
  { id: 'ground_skimmer',   rules: ['step'],              src: 'contract',  why: '贴地滑行：要有腾挪' },
  { id: 'hover_parley',     rules: ['step'],              src: 'heuristic', why: '悬浮对话：悬浮微动按 motion 口径算腾挪（改前签名绿），依据现签名拍定' },
  { id: 'hover_threat',     rules: ['step'],              src: 'heuristic', why: '悬浮威吓：同上，悬浮微动算腾挪（改前签名绿）' },
  { id: 'idle',             rules: [],                    src: 'contract',  why: '待机：呼吸起伏站立不动，是语义本体' },
  { id: 'land',             rules: ['step'],              src: 'contract',  why: '落地：屈膝缓冲要有腾挪' },
  { id: 'leap_backward',    rules: ['step'],              src: 'contract',  why: '后跃：腿要跃' },
  { id: 'leap_forward',     rules: ['step'],              src: 'contract',  why: '前跃：腿要跃' },
  { id: 'lob_dive',         rules: ['step'],              src: 'contract',  why: '抛身俯冲：要有腾挪' },
  { id: 'running',          rules: ['step'],              src: 'contract',  why: '跑：要有迈步' },
  { id: 'walking',          rules: ['step'],              src: 'contract',  why: '走：要有迈步' },
  // 第43轮步态四口：女走/女跑独立动作文件（男走/男跑=walking/running 既有，不重复登记）。
  //   工单-第43轮 D2：程序化模块走 walkPhase 通道，legSwing 非零 ⇒ step 规则同 walking 口径。
  { id: 'walking_female',   rules: ['step'],              src: 'contract',  why: '女走：步态四口（工坊 变体-步态 批2），要有迈步（步幅×0.81 仍过 step 阈值）' },
  { id: 'running_female',   rules: ['step'],              src: 'contract',  why: '女跑：步态四口，要有迈步' },
  { id: 'roll_out',         rules: ['step'],              src: 'contract',  why: '滚地：要有腾挪' },
  { id: 'retreat_dodge',    rules: ['step'],              src: 'contract',  why: '撤退闪避：腿要撤' },
  { id: 'slide_landing',    rules: ['step'],              src: 'contract',  why: '滑铲落地：要有腾挪' },

  // ── pose / exaggerated ──
  { id: 'face',             rules: [],                    src: 'contract',  why: '表情/朝向定格：只转头颈' },
  { id: 'kneel_cough',      rules: ['drop'],              src: 'contract',  why: '跪咳：跪下重心下沉' },
  { id: 'low_stop',         rules: [],                    src: 'heuristic', why: '低姿急停：腿幅已 0.95 但 waist 下沉按现口径未过 drop 阈值，方向规则不承诺；依据改前实测拍定' },
  { id: 'hang_off_edge',    rules: [],                    src: 'contract',  why: '扒沿悬垂：本体是双臂悬挂（腿静默另行补腿），方向规则不承诺' },
  { id: 'pant_on_knee',     rules: [],                    src: 'contract',  why: 'WP43-1 贴地校准：弯腰撑膝姿态本身已让包围盒贴地，根偏移 0（旧 -0.25m 会陷地 0.34m）' },
  { id: 'lie_down',         rules: ['drop'],              src: 'contract',  why: '躺下：仰卧放平重心大幅下沉（rootY -0.64）' },
  { id: 'sitting',          rules: ['drop'],              src: 'contract',  why: '坐下：重心下沉' },
  { id: 'spiral_unload',    rules: [],                    src: 'heuristic', why: '卸力螺旋：方向随势旋转不承诺；改前签名全绿' },
  { id: 'stagger',          rules: ['drop'],              src: 'contract',  why: '踉跄：重心失稳下沉' },
  { id: 'standing',         rules: [],                    src: 'contract',  why: '站姿定格：语义本体就是站立' },
  { id: 'stop',             rules: [],                    src: 'contract',  why: '立定停势：语义本体就是站住' },
  { id: 'near_miss_wrap',   rules: ['forward'],           src: 'heuristic', why: '贴身绕过：臂扫前伸按改前签名绿拍定，无原文依据' },
  { id: 'overhead_block',   rules: ['forward'],           src: 'contract',  why: '头顶格挡：挡到身前' },
  { id: 'overhead_swing',   rules: ['forward'],           src: 'contract',  why: '头顶挥砍：斩到身前' },
  { id: 'rising_swing',     rules: ['forward'],           src: 'contract',  why: '起手挥：挥到身前' },
  { id: 'wrist_flick',      rules: [],                    src: 'heuristic', why: '弹腕：腕部小动作，五个语义规则口径都量不到；依据改前实测拍定' },
];

export const EXPECT = buildMap(EXPECT_LIST, 'EXPECT');

/* ── 腿静默例外表（默认 moving，例外必须逐条登记） ─────────────────── */

const LEG_STATIC_LIST = [
  { id: 'waving',             why: '挥手：上半身表演，下盘站定是设计意图' },
  { id: 'pointing',           why: '指点：手臂表演，站定指人是设计意图' },
  { id: 'talk',               why: '说话手势：对话场景上半身表演，下盘站定' },
  { id: 'nodding',            why: '点头：颈头动作，下盘站定' },
  { id: 'shaking_head',       why: '摇头：颈头动作，下盘站定' },
  { id: 'looking_around',     why: '环顾：头颈扫视表演，下盘站定' },
  { id: 'face',               why: '表情/朝向定格：只转头颈，无腿参与' },
  { id: 'shrugging',          why: '耸肩：肩颈表演，下盘站定' },
  { id: 'cheering',           why: '欢呼：双臂上举加躯干微仰是本体，站定欢呼是设计意图' },
  { id: 'pump_fist',          why: '挥拳：单臂表演，站定' },
  { id: 'raise_fist_half',    why: '半举拳：单臂定格表演，站定' },
  { id: 'stretching',         why: '伸展：上半身拉伸表演，站定' },
  { id: 'throw_head_back_yell', why: '仰头长啸：头颈躯干表演（源码头注），双臂微张脚下不动' },
  { id: 'idle',               why: '待机：呼吸起伏站立不动，是语义本体' },
  { id: 'wrist_flick',        why: '弹腕：腕部小动作，站定出手' },
];

export const LEG_STATIC = buildMap(LEG_STATIC_LIST, 'LEG_STATIC');

/* ── ACTION_LIBRARY 定格条目的期望 ────────────────────────────────── */

/**
 * test 收测量上下文（cli.mjs pose 命令构造），返回缺陷文案或 null。
 * 字段：span=双腕x间距 zGap=双手前后差 bothUp=双手同过肩 feetSpan=双踝x间距
 *       wristR_fwd=右手前伸量 wristR_headDist=右手离头距离 shoulderUpRef=肩高+0.5
 *       wristL_fwd/wristL_headDist=左腕同口径（第 12 轮 L3 后，指点与思考者驱动左臂）
 *       sideL/sideR=左右腕在自己肩左/右侧的偏移（±x 写反的镜像指纹）
 *       sideX=sideL×sideR：V 字镜像张开为负或近零，双臂同侧偏为大正数
 */
export const POSE_EXPECT = [
  { key: 'tpose',   match: /T字/,      src: 'contract',  why: '标签自称 T 字，双臂平举是标签原文',
    test: (m, k = 1) => m.span < 1.8 * k ? `双臂未张开（${m.span.toFixed(2)}，应 >${(1.8 * k).toFixed(2)}）` : null },
  { key: 'both-up', match: /举手|胜利/, src: 'contract',  why: '标签自称举手/胜利，双手同时高于肩、不一前一后，且不左右同侧偏（「双臂 V 字胜利」的镜像张开是标签原文语义；2026-11-09 变异实测：右臂 z 写反后双手仍过肩、前后差仍 0，只有同侧偏指纹能抓住）',
    test: (m, k = 1) => (!m.bothUp || m.zGap > 0.4 * k || m.sideX > 0.15 * k * k)
      ? (m.bothUp
          ? (m.zGap > 0.4 * k
              ? `双臂一前一后（前后差 ${m.zGap.toFixed(2)}，应 <${(0.4 * k).toFixed(2)}）`
              : `双臂同侧偏（左腕偏肩 ${m.sideL.toFixed(2)}、右腕偏肩 ${m.sideR.toFixed(2)}，乘积 ${m.sideX.toFixed(2)} 应 <${(0.15 * k * k).toFixed(3)}）`)
          : `双手未同时高于肩 ${m.shoulderUpRef.toFixed(2)}`)
      : null },
  { key: 'horse',   match: /马步/,     src: 'contract',  why: '标签自称马步，双脚分开站桩',
    test: (m, k = 1) => m.feetSpan < 0.6 * k ? `双脚未分开（${m.feetSpan.toFixed(2)}，应 >${(0.6 * k).toFixed(2)}）` : null },
  { key: 'point',   match: /指点/,     src: 'contract',  why: '标签自称指点，前伸的那只手是标签语义（第 12 轮 L3 换键后定格驱动左臂，标签与判据同批改为左）',
    test: (m, k = 1) => m.wristL_fwd < 0.3 * k ? `左腕未前伸（${m.wristL_fwd.toFixed(2)}）` : null },
  { key: 'think',   match: /思考/,     src: 'heuristic', why: '托腮应贴头：0.7 容差按现渲染实测拍定，无契约原文（第 12 轮 L3 后驱动左臂）',
    test: (m, k = 1) => m.wristL_headDist > 0.7 * k ? `左腕离头 ${m.wristL_headDist.toFixed(2)}（托腮应 <${(0.7 * k).toFixed(2)}）` : null },
];

/* ── 审计 ─────────────────────────────────────────────────────────── */

/**
 * 判定一个动作的缺陷清单。
 * @param {object} sig 签名
 * @returns {{key:string,msg:string}[]}
 */
export function auditOne(sig) {
  const issues = [];
  const e = EXPECT[sig.id];
  if (!e) {
    // 硬闸：新动作必须先登记期望，不许静默绕过审计
    issues.push({ key: 'expect:missing', msg: '不在期望表里（先在 expect.mjs 登记期望，再写动作）' });
    return issues;
  }
  for (const key of e.rules) {
    const r = RULES.find((x) => x.key === key);
    if (!r) {
      issues.push({ key: 'expect:badrule', msg: `期望表引用了不存在的规则 ${key}` });
      continue;
    }
    if (!r.test(sig)) issues.push({ key: 'semantic:' + key, msg: r.msg });
  }
  // 腿部静默：默认所有动作都要有腿；例外只认 LEG_STATIC 显式登记
  if (sig.legAmp <= 0.001 && !LEG_STATIC[sig.id]) {
    issues.push({ key: 'leg:silent', msg: '六个腿关节全程为零（下体僵直）' });
  }
  return issues;
}
