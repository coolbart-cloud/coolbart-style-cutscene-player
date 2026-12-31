/**
 * node-registry.js — node 预设单一真值（第184轮）
 *
 * 存在理由：
 *   动作 type / 镜头 type / rig 运镜 的合法值，此前散落在**三处硬编码副本**：
 *     · `js/output-validator.js:1541` VALID_ACTIONS_24（24 个）
 *     · `server.mjs:397` VALID_ACTIONS（24 个）
 *     · `js/translation-agent.js:951` AVAILABLE_ACTIONS（24 个）
 *   三份都是 24 个动作的子集，与核心引擎的 31 个动作脱节
 *   ⇒ LLM / CLI 产出 `fly` / `leap_fwd` / `pose` 等 7 个动作时，校验层判为「未知动作」而拒收。
 *   这就是「预设逻辑不足」的结构性根源：真值不在一个地方，各抄一份还会漏。
 *
 * 本模块把「什么是合法 node」收敛成**单一事实源**：
 *   · ACTIONS：核心引擎动作 type 真值表（源：cut-player.js ACTION_EVENT_MAP；L36-C 起不再把数量写进常量名——表会增长，名字里的数字会撒谎）
 *   · CAMERA_TYPES_8：核心引擎 8 个镜头 type
 *   · RIG_MOVES_20：20 种运镜（源：cinematic-grammar.js CAMERA_RIG_ACTIONS）
 *   · 每个动作带元数据（是否移动类 / 是否一次性 / 是否需要 path / 是否需要 target / 是否 pose）
 *
 * ★ 纯函数、零依赖：不 import three / 不碰 DOM，可被 Node 直接 require 做单测，
 *   也可被浏览器与 server.mjs 安全引用。
 * ★ 本模块只**声明**真值，不改任何现有校验逻辑。接入是后续逐点替换（先加引用，再删副本）。
 */

// WP32：防守位移二分真源（纯数据表，无反向依赖 → 无循环）
import { DEFENSE_MOBILITY_TABLE } from './defense-mobility.mjs?v=202612292140';

// ============================================================
// 一、动作 type 真值表（源 cut-player.js ACTION_EVENT_MAP；数量以 ACTION_TYPE_KEYS.length 实读为准）
// ============================================================

/**
 * 动作元数据表。字段含义：
 *   movement  — 是否移动类（isMovementType 为 true，需要 path）
 *   oneshot   — 是否一次性移动（动画播放一次，位移同步完成）
 *   needsPath — 是否必须给 path（移动类为 true）
 *   needsTarget — 是否必须给 target（face / look_at）
 *   isPose    — 是否 pose 型（携带 joints 18 关节 + transition）
 *   hasVariant — 是否支持肢体变体（left/right/neutral）
 *   eventType — ★ 第184轮·方向C：timeline 事件类型（`character_` + type）
 *   animState — ★ 第184轮·方向C：角色动画引擎内部状态名（-ing 分词）；
 *               null = 不走动画状态机（face/look_at/stop/remove 是瞬态操作）
 *
 * 【三层命名为什么必须收敛到这里 —— 消除「新增动作改 4 处」】
 *   此前动作有三层命名，散落在 4 个手写位置：
 *     ① type（动词原形 walk）        —— ACTION_LIBRARY / ACTION_EVENT_MAP
 *     ② eventType（character_walk）  —— ACTION_EVENT_MAP（cut-player.js:132-165）
 *     ③ animState（walking）         —— characters.js 方法内 _changeState
 *   新增一个动作要同时改 4 处，任一处漏改即断裂。
 *   本表把三层命名集中到一处，作为**单一事实源**：
 *     · eventType 与 animState 均从既有代码逐条实读提取（非推导）
 *     · 判据 P184-registry-test.mjs 断言它们与 ACTION_EVENT_MAP / characters.js 逐一对齐
 */
const RAW_ACTIONS = {
  // —— 移动类（循环移动）——
  // ★ 第210轮·标准语言表：每个动作补 cn（中文标准用语，源 action-lexicon140.js KEYWORDS）
  //   与 en（英文关键词，源 cinematic-grammar.js ACTION_LEXICON，含本轮补全的 wave/face），
  //   使 node-registry 成为「中英双向可识别」的单一真值源。
  walk:  { movement: true,  oneshot: false, needsPath: true,  hasVariant: false, eventType: 'character_walk',  animState: 'walking',
    cn: ['行走', '走路', '走', '走来', '走近', '前往', '移动', '踱步', '散步', '来'], en: ['walk'] },
  run:   { movement: true,  oneshot: false, needsPath: true,  hasVariant: false, eventType: 'character_run',   animState: 'running',
    cn: ['奔跑', '跑步', '跑向', '冲向', '冲', '狂奔', '飞奔', '疾走', '奔驰', '奔', '跑', '快跑', '小跑'], en: ['run'] },
  // —— 一次性移动 ——
  fly:       { movement: true, oneshot: true, needsPath: true, hasVariant: true, eventType: 'character_fly',       animState: 'flying',
    cn: ['飞行', '飞翔', '飞向', '飞掠', '腾空', '飞天', '滑翔', '飞过来', '飞过去', '飞来', '飞去', '飞来飞去'], en: ['fly'] },
  leap_fwd:  { movement: true, oneshot: true, needsPath: true, hasVariant: true, eventType: 'character_leap_fwd',  animState: 'leap_forward',
    cn: ['前跃', '向前跃', '跃出', '向前跳', '扑向', '跃向'], en: ['leap forward'] },
  leap_back: { movement: true, oneshot: true, needsPath: true, hasVariant: true, eventType: 'character_leap_back', animState: 'leap_backward',
    cn: ['后跃', '向后跃', '跃退', '向后跳', '跳回'], en: ['leap backward'] },
  slide:     { movement: true, oneshot: true, needsPath: true, hasVariant: true, eventType: 'character_slide',     animState: 'slide_landing',
    cn: ['滑行', '滑步', '滑铲', '溜冰', '打滑'], en: ['slide landing'] },
  // —— 标准定点动作 ——
  idle:        { movement: false, needsTarget: false, eventType: 'character_idle',        animState: 'idle',
    cn: ['待机', '站立不动', '静立', '发呆', '伫立'], en: ['idle'] },
  wave:        { movement: false, needsTarget: false, eventType: 'character_wave',        animState: 'waving',
    cn: ['挥手', '打招呼', '招呼', '致意', '招手'], en: ['wave'] },
  bow:         { movement: false, needsTarget: false, eventType: 'character_bow',         animState: 'bowing',
    cn: ['鞠躬', '行礼', '致敬', '弯腰', '作揖', '鞠'], en: ['bow'] },
  nod:         { movement: false, needsTarget: false, eventType: 'character_nod',         animState: 'nodding',
    cn: ['点头', '同意', '答应', '认可', '颔首'], en: ['nod'] },
  shake_head:  { movement: false, needsTarget: false, eventType: 'character_shake_head',  animState: 'shaking_head',
    cn: ['摇头', '拒绝', '不同意', '否认', '否定'], en: ['shake head'] },
  point:       { movement: false, needsTarget: false, eventType: 'character_point',       animState: 'pointing',
    cn: ['指向', '指着', '示意', '指引', '指'], en: ['point'] },
  look_around: { movement: false, needsTarget: false, eventType: 'character_look_around', animState: 'looking_around',
    cn: ['环顾', '张望', '观察', '警惕', '四顾'], en: ['look around'] },
  shrug:       { movement: false, needsTarget: false, eventType: 'character_shrug',       animState: 'shrugging',
    cn: ['耸肩', '无奈', '摊手', '不知道', '疑惑'], en: ['shrug'] },
  stretch:     { movement: false, needsTarget: false, eventType: 'character_stretch',     animState: 'stretching',
    cn: ['伸展', '舒展', '放松', '热身', '准备'], en: ['stretch'] },
  sit:         { movement: false, needsTarget: false, eventType: 'character_sit',         animState: 'sitting',
    cn: ['坐下', '落座', '坐', '入座'], en: ['sit'] },
  stand:       { movement: false, needsTarget: false, eventType: 'character_stand',       animState: 'standing',
    cn: ['站起', '起身', '站立', '站', '起身站定', '起立', '起身站起', '站立起身', '缓缓起立'], en: ['stand'] },
  jump:        { movement: false, needsTarget: false, eventType: 'character_jump',        animState: 'jumping',
    cn: ['跳跃', '跳', '跃', '蹦跳', '腾空跳'], en: ['jump'] },
  face:        { movement: false, needsTarget: true,  eventType: 'character_face',        animState: null,
    cn: ['面向', '转向', '面对', '朝向', '扭头看向'], en: ['face'] },
  stop:        { movement: false, needsTarget: false, eventType: 'character_stop',        animState: null,
    cn: ['停步', '停下', '止步', '停', '站定'], en: ['stop'] },
  look_at:     { movement: false, needsTarget: true,  eventType: 'character_look_at',     animState: null,
    cn: ['注视', '盯着', '凝视', '注视目标', '看住'], en: ['look at'] },
  remove:      { movement: false, needsTarget: false, eventType: 'character_remove',      animState: null,
    cn: ['移除', '离场', '退场', '消失', '离开画面'], en: ['remove'] },
  // —— 夸张动作（intensity > 1，复用同一动作引擎）——
  cheer:     { movement: false, needsTarget: false, eventType: 'character_cheer',     animState: 'cheering',
    cn: ['欢呼', '庆祝', '胜利', '喝彩', '雀跃', '欢呼起来'], en: ['cheer'] },
  attack:    { movement: false, needsTarget: false, eventType: 'character_attack',    animState: 'attacking',
    cn: ['攻击', '打', '战', '砍', '挥砍', '交战', '试探', '扑上去'], en: ['attack'] },
  kick:      { movement: false, needsTarget: false, eventType: 'character_kick',      animState: 'kicking',
    cn: ['踢腿', '踢', '踹'], en: ['kick'] },
  uppercut:  { movement: false, needsTarget: false, eventType: 'character_uppercut',  animState: 'uppercutting',
    cn: ['上勾拳', '上钩拳', '勾拳'], en: ['uppercut'] },
  cast:      { movement: false, needsTarget: false, eventType: 'character_cast',      animState: 'casting',
    cn: ['施法', '魔法', '咒语', '施咒', '咏唱'], en: ['cast'] },
  dodge:     { movement: false, needsTarget: false, eventType: 'character_dodge',     animState: 'dodge',
    cn: ['闪避', '躲', '闪开', '侧身', '避开'], en: ['dodge'] },
  backstep:  { movement: false, needsTarget: false, eventType: 'character_backstep',  animState: 'backstepping',
    cn: ['后撤步', '后撤', '退后', '后退', '倒退'], en: ['backstep'] },
  hit:       { movement: false, needsTarget: false, eventType: 'character_hit',       animState: 'hit',
    cn: ['受击', '被击', '中招', '遭到', '被打'], en: ['hit'] },
  // —— 第61轮·武器动作（攻/守两大类）——
  //   语义（用户第61轮裁决）：每个动作**自持完整武器轨道预设**（propScript）——
  //   攻 = 我把我的武器掷出去（ensure 有武器 → 掷出 → 飞向 target）；守 = 来袭武器
  //   由预设自己 spawn（从 target 方向飞来）+ 本体反应。两源混类（一攻一守）会让
  //   同一条武器的命运被两份预设声明两次，故汇流组入口按 stance 校验同类才放行。
  //   weapon 字段（第66轮·L37-A，取代死字段 needsProp）：该动作的武器形态——
  //     'held'     攻势：武器是执行角色手里的（propScript 以 ensure 起手，空手补挂）
  //     'incoming' 守势：武器是目标掷来的（propScript 以 spawn 起手，预设自造来袭）
  //   原 needsProp 全仓零消费点且守势=false 语义撒谎（守势并非「不需要武器」，而是
  //   武器形态不同）；一词一义改为 weapon，判定职责归 stance，形态声明归 weapon。
  //   propScript 锚点 {ref, side?, off?} 在执行层解析（_resolvePropAnchor）：
  //     self=执行角色｜target=动作目标角色｜hand=腕部｜away=远离 target 方向 2.5 格。
  //   key 以 '_' 开头 → macroToTimeline 展开时按角色前缀化（'_'+charId+key），
  //   两人对掷各自轨道互不干涉 —— 这是数据派生，不是硬编码坐标。
  //   at = 动作起点后的秒数（编译层展开成绝对时间事件，seek/暂停天然正确）。
  throw_light: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_throw_light', animState: 'throwing',
    propScript: [
      { at: 0.00, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0.40, act: 'drop',   side: 'right', key: '_thrown' },
      // cameraFocus：镜头焦点交给飞行武器（L36-A）；focusRelease：到终点放手交还常规镜头通道
      { at: 0.40, act: 'fly', arc: 0.45, spinAxis: 'z',    key: '_thrown', to: { ref: 'target', off: [0, 0.3, 0] }, duration: 0.55, spin: 5, resolve: 'land',
        cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], focusRelease: true },
    ],
    cn: ['掷剑', '投掷', '掷出', '扔武器', '投剑', '掷'], en: ['throw'] },
  throw_heavy: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_throw_heavy', animState: 'throwing_heavy',
    propScript: [
      { at: 0.00, act: 'ensure', side: 'right', propId: 'hammer' },
      { at: 0.55, act: 'drop',   side: 'right', key: '_thrown' },
      { at: 0.55, act: 'fly', arc: 0.3, spinAxis: 'z',    key: '_thrown', to: { ref: 'target', off: [0, 0.3, 0] }, duration: 0.70, spin: 8, resolve: 'land',
        cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], focusRelease: true },
    ],
    cn: ['重掷', '奋力投掷', '掷锤', '大力掷出'], en: ['throw heavy'] },
  parry_kick: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_parry_kick', animState: 'parry_kicking',
    propScript: [
      { at: 0.00, act: 'spawn', propId: 'sword', key: '_incoming', anchor: { ref: 'target', off: [0, 1.3, 0] } },
      // 来袭段：焦点追武器扑面而来（不放手，与踢飞段连续——中间不交还常规镜头，避免机位跳变）
      { at: 0.05, act: 'fly', arc: 0.12, spinAxis: 'z',   key: '_incoming', to: { ref: 'self', off: [0, 1.1, 0] }, duration: 0.35, spin: 2,
        cameraFocus: true, focusOffset: [3.5, 2, 3.5] },
      // 踢飞段：焦点继续追被踢飞的武器，落地才放手
      { at: 0.50, act: 'fly', arc: 0.12, spinAxis: 'z',   key: '_incoming', to: { ref: 'away', off: [0.9, 0, 0] }, duration: 0.55, spin: 7, resolve: 'land',
        cameraFocus: true, focusOffset: [4, 2.5, 4], focusRelease: true },
    ],
    cn: ['踢挡', '格挡', '踢开来袭', '挡开', '踢飞武器'], en: ['parry'] },
  dodge_weapon: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_dodge_weapon', animState: 'dodging_weapon',
    propScript: [
      { at: 0.00, act: 'spawn', propId: 'dagger', key: '_incoming', anchor: { ref: 'target', off: [0, 1.2, 0] } },
      { at: 0.05, act: 'fly', arc: 0.12, spinAxis: 'z',   key: '_incoming', to: { ref: 'away', off: [0, 1.2, 0] }, duration: 0.80, spin: 3, resolve: 'land',
        cameraFocus: true, focusOffset: [3.5, 2, 3.5], focusRelease: true },
    ],
    cn: ['闪避武器', '侧闪', '躲武器', '避剑'], en: ['dodge weapon'] },
  // —— 第68轮扩编：武器攻/守各 14（43 号文档 §3/§4，段落表 §7）——
  //   泛化分发：genericDispatch=true（cinematic 走 characters.playWeaponAction）。
  //   回流终止式（§5.2）：R1 回手（fly 到 hand + pickup）｜R3 悬停（resolve:'hold'）。
  //   禁 resolve:'land' 收尾（43 号 §0 硬约束 3）。旧四动作不重写（用户裁决：只增不改）。
  //   身份协议（§5.3）：守方来袭统一全局键 'blade'（攻守配对=同一把），双守自持 'bladeB'；
  //   攻方脱手 '_thrown'（本动作作用域）。endPose 键：sword_point 正握剑指 /
  //   reverse_grip 反手提剑 / sword_lean 拄剑 / half_crouch 半蹲持剑。
  //   hitAt：攻=武器到达接触区；守=格挡/接住/脱出（配对公式见 43 号 §6.1）。
  // —— 攻 A1~A14 ——
  thrust_step: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_thrust_step', animState: 'thrust_step', genericDispatch: true,
    duration: 5.0, hitAt: 0.64, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['踏步刺', '垫步刺', '直线刺'], en: ['stepping thrust'] },
  overhead_swing: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_overhead_swing', animState: 'overhead_swing', genericDispatch: true,
    duration: 6.0, hitAt: 0.62, endPose: 'half_crouch',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['抡劈', '立圆劈落'], en: ['overhead cleave'] },
  rising_swing: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_rising_swing', animState: 'rising_swing', genericDispatch: true,
    duration: 6.0, hitAt: 0.63, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['反撩', '撩剑'], en: ['rising slash'] },
  sweep_cut: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_sweep_cut', animState: 'sweep_cut', genericDispatch: true,
    duration: 5.0, hitAt: 0.63, endPose: 'reverse_grip',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['横斩', '横扫', '水平斩'], en: ['horizontal slash'] },
  wrist_flick: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_wrist_flick', animState: 'wrist_flick', genericDispatch: true,
    duration: 4.0, hitAt: 0.68, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['点腕', '提腕下点'], en: ['wrist flick'] },
  cloud_hew: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_cloud_hew', animState: 'cloud_hew', genericDispatch: true,
    duration: 7.0, hitAt: 0.62, endPose: 'half_crouch',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['云劈', '云剑劈'], en: ['cloud cleave'] },
  flower_thrust: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_flower_thrust', animState: 'flower_thrust', genericDispatch: true,
    duration: 8.0, hitAt: 0.619, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['腕花连刺', '剪腕花'], en: ['flower thrust combo'] },
  spin_parry_thrust: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_spin_parry_thrust', animState: 'spin_parry_thrust', genericDispatch: true,
    duration: 6.5, hitAt: 0.62, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['转身挂刺', '挂刺'], en: ['spin parry thrust'] },
  feint_lash: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_feint_lash', animState: 'feint_lash', genericDispatch: true,
    duration: 5.5, hitAt: 0.63, endPose: 'reverse_grip',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['虚点变撩', '佯点变撩'], en: ['feint lash'] },
  boomerang_throw: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_boomerang_throw', animState: 'boomerang_throw', genericDispatch: true,
    duration: 6.0, hitAt: 0.6, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 2.6, act: 'drop', side: 'right', key: '_thrown', off: [0, 1.2, 0.6] },
      { at: 2.60, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'toward', off: [1.8, 1.5, 0] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], ease: 'linear' },
      { at: 2.90, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'hand', side: 'right', off: [0.3, 0.2, 0] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 3.20, act: 'pickup', side: 'right', key: '_thrown' },
    ],
    cn: ['回旋掷', '回旋飞掷'], en: ['boomerang throw'] },
  lob_dive: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_lob_dive', animState: 'lob_dive', genericDispatch: true,
    duration: 7.0, hitAt: 0.62, endPose: 'reverse_grip',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 2.8, act: 'drop', side: 'right', key: '_thrown', off: [0, 1.4, 0.3] },
      { at: 2.80, act: 'fly', arc: 0.12, spinAxis: 'z', key: '_thrown', to: { ref: 'self', off: [1.5, 3.5, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], ease: 'linear' },
      { at: 3.10, act: 'fly', arc: 0.12, spinAxis: 'z', key: '_thrown', to: { ref: 'self', off: [1.5, 3.5, 0.8] }, duration: 0.30, spin: 2, resolve: 'hold', cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], ease: 'linear' },
      { at: 3.70, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 1.4, 0] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 4.10, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'hand', side: 'right', off: [0.3, 0.2, 0] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 4.40, act: 'pickup', side: 'right', key: '_thrown' },
    ],
    cn: ['高抛坠刺', '抛剑坠刺'], en: ['lob dive'] },
  ground_skimmer: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_ground_skimmer', animState: 'ground_skimmer', genericDispatch: true,
    duration: 6.5, hitAt: 0.63, hitstopSeconds: 0.06, endPose: 'sword_lean',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 2.9, act: 'drop', side: 'right', key: '_thrown', off: [0, 0.35, 0.5] },
      { at: 2.90, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 0.25, 0.6] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4, 2, 4], ease: 'linear' },
      { at: 3.20, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 1.1, 0.2] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 3.50, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'hand', side: 'right', off: [0.3, 0.3, 0] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 3.80, act: 'pickup', side: 'right', key: '_thrown' },
    ],
    cn: ['贴地掠', '地掠'], en: ['ground skim'] },
  hover_threat: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_hover_threat', animState: 'hover_threat', genericDispatch: true,
    duration: 8.0, hitAt: 0.62, hitstopSeconds: 0.06, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 3.0, act: 'drop', side: 'right', key: '_thrown', off: [0, 1.3, 0.5] },
      { at: 3.00, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 1.7, 0.9] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.2, 2.2, 3.2], ease: 'linear' },
      { at: 3.30, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 1.7, 0.9] }, duration: 0.30, spin: 2, resolve: 'hold', cameraFocus: true, focusOffset: [2.8, 2, 2.8], ease: 'linear' },
      { at: 5.40, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'hand', side: 'right', off: [0.3, 0.2, 0] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 5.70, act: 'pickup', side: 'right', key: '_thrown' },
    ],
    cn: ['悬停威慑', '悬剑威吓'], en: ['hover threat'] },
  throw_reclaim: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_throw_reclaim', animState: 'throw_reclaim', genericDispatch: true,
    duration: 7.5, hitAt: 0.62, endPose: 'half_crouch',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 2.7, act: 'drop', side: 'right', key: '_thrown', off: [0, 1.2, 0.7] },
      { at: 2.70, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 1.3, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], ease: 'linear' },
      { at: 3.00, act: 'fly', arc: 0.45, spinAxis: 'z', key: '_thrown', to: { ref: 'target', off: [0, 3.2, 0.4] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 3.30, act: 'fly', arc: 0.12, spinAxis: 'z', key: '_thrown', to: { ref: 'self', off: [0.5, 2.6, 0.5] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 3.60, act: 'pickup', side: 'right', key: '_thrown' },
    ],
    cn: ['掷而复夺', '半空接剑'], en: ['throw reclaim'] },
  // —— 守 D1~D14 ——
  overhead_block: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_overhead_block', animState: 'overhead_block', genericDispatch: true,
    duration: 5.0, hitAt: 0.65, blockAt: 0.65, endPose: 'half_crouch',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.9, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [0.8, 2.2, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['头顶格挡', '上架格挡'], en: ['overhead block'] },
  deflect_side: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_deflect_side', animState: 'deflect_side', genericDispatch: true,
    duration: 5.0, hitAt: 0.65, blockAt: 0.65, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.2, 1.1, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.5, 1.5, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['侧挂', '挂拨'], en: ['side deflect'] },
  low_stop: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_low_stop', animState: 'low_stop', genericDispatch: true,
    duration: 4.5, hitAt: 0.62, blockAt: 0.62, endPose: 'sword_lean',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.1, 0.7, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.2, 0.6, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['下截', '低截'], en: ['low stop'] },
  retreat_dodge: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_retreat_dodge', animState: 'retreat_dodge', genericDispatch: true,
    duration: 4.5, hitAt: 0.7, blockAt: 0.7, endPose: 'half_crouch',
    propScript: [
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.2, 0.35] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [0.5, 1.2, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['撤步闪', '后撤闪避'], en: ['retreat dodge'] },
  roll_out: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_roll_out', animState: 'roll_out', genericDispatch: true,
    duration: 6.0, hitAt: 0.7, blockAt: 0.7, endPose: 'sword_lean',
    propScript: [
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.0, 0.5] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.60, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.0, 1.0, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['滚地脱出', '滚地闪避'], en: ['roll out'] },
  sweep_block: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_sweep_block', animState: 'sweep_block', genericDispatch: true,
    duration: 5.0, hitAt: 0.62, blockAt: 0.62, endPose: 'half_crouch',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [-0.3, 0.9, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.4, 1.0, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['扫格', '横剑拦截'], en: ['sweep block'] },
  spiral_unload: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_spiral_unload', animState: 'spiral_unload', genericDispatch: true,
    duration: 6.0, hitAt: 0.7, blockAt: 0.7, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.2, 1.2, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.6, 1.1, 0.7] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 0.75, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.3, 1.6, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['绞卸', '绞转卸力'], en: ['spiral unload'] },
  catch_return: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_catch_return', animState: 'catch_return', genericDispatch: true,
    duration: 7.0, hitAt: 0.63, blockAt: 0.63, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.4, 1.3, 0.6] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.45, act: 'pickup', side: 'right', key: 'blade' },
      { at: 0.85, act: 'drop', side: 'right', key: 'blade', off: [0, 1.2, 0.5] },
      { at: 0.85, act: 'fly', arc: 0.45, spinAxis: 'z', key: 'blade', to: { ref: 'target', off: [0, 1.5, 0.6] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4.5, 2.5, 4.5], ease: 'linear' },
      { at: 1.15, act: 'fly', arc: 0.45, spinAxis: 'z', key: 'blade', to: { ref: 'target', off: [0, 1.8, 0.9] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['接剑还掷', '借力还掷'], en: ['catch and return'] },
  pin_press: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_pin_press', animState: 'pin_press', genericDispatch: true,
    duration: 5.5, hitAt: 0.65, blockAt: 0.65, hitstopSeconds: 0.10, endPose: 'half_crouch',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.2, 1.2, 0.7] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.2, 2, 3.2], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.3, 0.9, 0.7] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 0.75, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.2, 1.4, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['扣压', '压剑'], en: ['pin press'] },
  near_miss_wrap: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_near_miss_wrap', animState: 'near_miss_wrap', genericDispatch: true,
    duration: 4.0, hitAt: 0.68, blockAt: 0.68, endPose: 'reverse_grip',
    propScript: [
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.5, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.6, 0.3] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [2.8, 2, 2.8], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [0.4, 1.4, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['贴险缠臂', '贴脸缠开'], en: ['near miss wrap'] },
  brush_up: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_brush_up', animState: 'brush_up', genericDispatch: true,
    duration: 5.0, hitAt: 0.64, blockAt: 0.64, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.0, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 0.45, 0.8] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 1.6, 3.5], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.2, 2.2, 0.6] }, duration: 0.30, spin: 2, ease: 'linear' },
      { at: 0.75, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.0, 2.6, 0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['拂撩上挑', '上挑格挡'], en: ['brush up'] },
  turn_deflect: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_turn_deflect', animState: 'turn_deflect', genericDispatch: true,
    duration: 6.5, hitAt: 0.64, blockAt: 0.64, endPose: 'reverse_grip',
    propScript: [
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.2, 0.25] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [3.5, 2, 3.5], ease: 'linear' },
      { at: 0.60, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [-1.5, 1.3, 0.8] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['转身卸掷', '转身卸剑'], en: ['turning deflection'] },
  hover_parley: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_hover_parley', animState: 'hover_parley', genericDispatch: true,
    duration: 7.5, hitAt: 0.65, blockAt: 0.65, hitstopSeconds: 0.10, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.5, 1.0] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [2.8, 2, 2.8], ease: 'linear' },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.5, 1.0] }, duration: 0.30, spin: 2, resolve: 'hold', cameraFocus: true, focusOffset: [2.5, 1.8, 2.5], ease: 'linear' },
      { at: 2.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0.25, 1.45, 0.95] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['悬停对峙', '剑脊拨转'], en: ['hover parley'] },
  cast_counter: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_cast_counter', animState: 'cast_counter', genericDispatch: true,
    duration: 6.0, hitAt: 0.63, blockAt: 0.63, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.15, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.4, 2.2] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4, 2.2, 4], ease: 'linear' },
      { at: 0.45, act: 'drop', side: 'right', key: 'bladeB', off: [0, 1.3, 0.6] },
      { at: 0.45, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'bladeB', to: { ref: 'self', off: [0, 1.5, 2.2] }, duration: 0.30, spin: 2, cameraFocus: true, focusOffset: [4, 2.2, 4], ease: 'linear' },
      { at: 0.75, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [1.2, 2.4, 2.0] }, duration: 0.30, spin: 2, resolve: 'hold', focusRelease: true, ease: 'linear' },
      { at: 1.05, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'bladeB', to: { ref: 'self', off: [-1.2, 2.6, 2.0] }, duration: 0.30, spin: 2, resolve: 'hold', ease: 'linear' },
    ],
    cn: ['弃械迎击', '掷剑迎撞'], en: ['cast counter'] },
  // —— pose 静态姿态（18 关节）——
  pose: { movement: false, isPose: true, needsTarget: false, eventType: 'character_pose', animState: null,
    cn: ['摆姿势', '姿势', '造型', '定格', '摆pose', '摆造型'], en: ['pose'] },

  // —— Wave1B：四档倒地/体态反应类（D15 补齐）——
  stagger: { movement: false, needsTarget: false, eventType: 'character_stagger', animState: 'stagger',
    cn: ['受击踉跄', '踉跄后退', '踉跄', '后退几步', '晃了晃'], en: ['stagger', 'stagger back'] },
  kneel_cough: { movement: false, needsTarget: false, eventType: 'character_kneel_cough', animState: 'kneel_cough',
    cn: ['跪撑咳嗽', '跪地咳嗽', '单膝跪地', '撑膝咳嗽', '跪咳'], en: ['kneel cough', 'kneel and cough'] },
  // Wave10：对话体态（social）/ 撑膝喘气（pose）—— 循环姿态，由 cinematic 时长驱动
  talk: { movement: false, needsTarget: false, eventType: 'character_talk', animState: 'talk', duration: 2,
    cn: ['对话', '说话', '交谈', '讲话', '说话体态'], en: ['talk', 'talking', 'conversation'] },
  pant_on_knee: { movement: false, needsTarget: false, eventType: 'character_pant_on_knee', animState: 'pant_on_knee', duration: 4,
    cn: ['撑膝喘气', '弯腰喘气', '双手撑膝', '大口喘气', '战后喘气', '撑膝喘息'], en: ['pant on knee', 'hands on knees panting', 'post fight panting'] },
  fall_back_stiff: { movement: false, needsTarget: false, eventType: 'character_fall_back_stiff', animState: 'fall_back_stiff',
    cn: ['僵直向后倒地', '直挺挺倒下', '向后倒', '僵倒', '仰面倒地'], en: ['fall back stiff', 'rigid fall backward'] },
  lie_down: { movement: false, needsTarget: false, eventType: 'character_lie_down', animState: 'lie_down', duration: 3.2,
    cn: ['躺下', '仰躺', '躺倒', '倒地不起', '躺在地上', '仰面躺下'], en: ['lie down', 'lying down', 'lie on back'] },
  hang_off_edge: { movement: false, needsTarget: false, eventType: 'character_hang_off_edge', animState: 'hang_off_edge',
    cn: ['扒沿悬垂', '扒边悬挂', '悬挂在边缘', '挂在崖边', '扒着边缘'], en: ['hang off edge', 'hanging on edge'] },
  // —— Wave4B：D9 武器类 6 个（拔剑/收刀/剑格挡/剑碎裂/拄杖/挥鞭）——
  draw_sword: { movement: false, needsTarget: false, weapon: 'held', stance: 'attack',
    eventType: 'character_draw_sword', animState: 'draw_sword', genericDispatch: true,
    duration: 2.5, hitAt: 0.5, endPose: 'sword_point',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['拔剑', '抽出剑', '拔剑出鞘', '拔剑'], en: ['draw sword'] },
  sheathe_sword: { movement: false, needsTarget: false, weapon: 'held', stance: 'attack',
    eventType: 'character_sheathe_sword', animState: 'sheathe_sword', genericDispatch: true,
    duration: 2.0, hitAt: 0.6, endPose: 'neutral',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'sword' } ],
    cn: ['收刀', '收剑', '剑入鞘', '归鞘', '插回鞘'], en: ['sheathe sword'] },
  sword_parry: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_sword_parry', animState: 'sword_parry', genericDispatch: true,
    duration: 2.5, hitAt: 0.5, blockAt: 0.5, endPose: 'sword_point',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.1, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.2, 0.8] }, duration: 0.20, spin: 2, ease: 'linear' },
      { at: 0.3, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [1.0, 1.5, 0] }, duration: 0.25, spin: 5, resolve: 'hold', focusRelease: true, ease: 'linear' },
    ],
    cn: ['剑格挡', '举剑格挡', '横剑挡', '剑挡开', '用剑挡'], en: ['sword parry'] },
  blade_shatter: { movement: false, needsTarget: true, weapon: 'incoming', stance: 'defense',
    eventType: 'character_blade_shatter', animState: 'blade_shatter', genericDispatch: true,
    duration: 2.0, hitAt: 0.5, blockAt: 0.5, endPose: 'neutral',
    propScript: [
      { at: 0, act: 'ensure', side: 'right', propId: 'sword' },
      { at: 0, act: 'spawn', propId: 'sword', key: 'blade', anchor: { ref: 'target', off: [0, 1.3, 0.6] } },
      { at: 0.1, act: 'fly', arc: 0.12, spinAxis: 'z', key: 'blade', to: { ref: 'self', off: [0, 1.2, 0.8] }, duration: 0.20, spin: 2, ease: 'linear' },
      // 对撞后本方剑被打飞
      { at: 0.3, act: 'drop', side: 'right', key: '_broken', off: [0, 1.2, 0.3] },
      { at: 0.3, act: 'fly', arc: 0.3, spinAxis: 'z', key: '_broken', to: { ref: 'away', off: [1.5, 2.0, 0] }, duration: 0.30, spin: 10, resolve: 'land', ease: 'linear' },
      { at: 0.3, act: 'fly', arc: 0.3, spinAxis: 'z', key: 'blade', to: { ref: 'away', off: [0.5, 1.0, 0] }, duration: 0.20, spin: 5, resolve: 'hold', ease: 'linear' },
    ],
    cn: ['剑碎裂', '剑被打飞', '格挡失败剑碎', '剑脱手', '武器被撞飞'], en: ['blade shatter'] },
  plant_staff: { movement: false, needsTarget: false, weapon: 'held', stance: 'attack',
    eventType: 'character_plant_staff', animState: 'plant_staff', genericDispatch: true,
    duration: 2.5, hitAt: 0.5, endPose: 'sword_lean',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'staff' } ],
    cn: ['拄杖', '拄地', '杖撑身', '把杖拄下', '持杖撑'], en: ['plant staff'] },
  whip_lash: { movement: false, needsTarget: true, weapon: 'held', stance: 'attack',
    eventType: 'character_whip_lash', animState: 'whip_lash', genericDispatch: true,
    duration: 2.0, hitAt: 0.6, endPose: 'neutral',
    propScript: [ { at: 0, act: 'ensure', side: 'right', propId: 'whip' } ],
    cn: ['挥鞭', '鞭抽', '一鞭', '抽鞭', '挥鞭子'], en: ['whip lash'] },
  // —— Wave4B：D11 复合动作 5 个（摔桌/举拳停半空/握拳振臂/仰头长啸/连击）——
  slam_desk: { movement: false, needsTarget: false, eventType: 'character_slam_desk', animState: 'slam_desk',
    cn: ['摔桌', '拍桌', '捶桌', '双手拍桌', '猛拍桌面', '砸桌子'], en: ['slam desk'] },
  raise_fist_half: { movement: false, needsTarget: false, eventType: 'character_raise_fist_half', animState: 'raise_fist_half',
    cn: ['举拳停半空', '举拳蓄力', '拳举到一半', '举拳不打', '蓄力举拳'], en: ['raise fist half'] },
  pump_fist: { movement: false, needsTarget: false, eventType: 'character_pump_fist', animState: 'pump_fist',
    cn: ['握拳振臂', '振拳', '鼓劲挥拳', '握拳上下振', '挥拳鼓劲'], en: ['pump fist'] },
  throw_head_back_yell: { movement: false, needsTarget: false, eventType: 'character_throw_head_back_yell', animState: 'throw_head_back_yell',
    cn: ['仰头长啸', '仰天大喊', '仰头喊叫', '长啸', '仰天咆哮'], en: ['throw head back yell'] },
  combo: { movement: false, needsTarget: false, eventType: 'character_combo', animState: 'combo', genericDispatch: true,
    duration: 4.0, hitAt: 0.5, hitstopSeconds: 0, endPose: 'neutral',
    propScript: [],
    cn: ['连击', '连招', '连续攻击', '组合拳', '三连击'], en: ['combo', 'combo strike'] },
};

/**
 * H4 战斗顿帧角色默认（W11 WP08-C4）。
 *
 * 旧手写动作源成组保留的口径是：attack/held=0.06s、defense/incoming=0.10s。
 * 这里只在动作有接触相位且未显式声明 hitstopSeconds 时补默认；combo=0 等
 * 显式零值/定制值必须原样保留。播放内核仍允许节点级 node.playback 覆盖。
 */
const COMBAT_HITSTOP_DEFAULTS = Object.freeze({
  attack: Object.freeze({ held: 0.06 }),
  defense: Object.freeze({ incoming: 0.10 }),
});
for (const action of Object.values(RAW_ACTIONS)) {
  if (typeof action.hitstopSeconds === 'number' && Number.isFinite(action.hitstopSeconds)) continue;
  if (!Number.isFinite(Number(action.hitAt))) continue;
  const seconds = COMBAT_HITSTOP_DEFAULTS[action.stance]?.[action.weapon];
  if (Number.isFinite(seconds)) action.hitstopSeconds = seconds;
}

// ============================================================
// WP32：防守位移二分真源接入（js/defense-mobility.mjs 为单一事实源）
//   5 个「动作本体就离开原地」的防守 → movement:true / oneshot:true / needsPath:true；
//   其余 15 个保持 movement:false。防守意图/时长同时对齐到动作模块真源，避免两处漂移。
//   注意：本段只改元数据，不改任何动作模块帧表（动捕一致性红线）。
// ============================================================
for (const [t, mob] of Object.entries(DEFENSE_MOBILITY_TABLE)) {
  const a = RAW_ACTIONS[t];
  if (!a) continue;
  if (mob.mobility === 'move') {
    a.movement = true;
    a.oneshot = true;
    a.needsPath = true;
    a.grounded = mob.grounded !== false;
    a.defenseMobility = 'move';
    if (Number.isFinite(Number(mob.baseDuration))) a.duration = Number(mob.baseDuration);
  } else {
    a.movement = false;
    a.defenseMobility = 'fixed';
  }
  a.defenseIntent = mob.intent;
  if (mob.thrownPropPolicy) a.thrownPropPolicy = mob.thrownPropPolicy;
}

export const ACTIONS = Object.freeze(RAW_ACTIONS);

export const ACTION_TYPE_KEYS = Object.freeze(Object.keys(ACTIONS));

/** 取动作的 timeline 事件类型（`character_` + type） */
export function getEventType(actionType) {
  const m = getActionMeta(actionType);
  return m ? m.eventType : null;
}

/** 取动作的动画引擎状态名（-ing）；瞬态动作（face/look_at/stop/remove/pose）返回 null */
export function getAnimState(actionType) {
  const m = getActionMeta(actionType);
  return m ? m.animState : null;
}

/** 由事件类型反查动作 type（eventType → type） */
export function getActionTypeByEvent(eventType) {
  for (const [t, m] of Object.entries(ACTIONS)) {
    if (m.eventType === eventType) return t;
  }
  return null;
}

/** 由动画状态名反查动作 type（animState → type） */
export function getActionTypeByAnim(animState) {
  for (const [t, m] of Object.entries(ACTIONS)) {
    if (m.animState === animState) return t;
  }
  return null;
}

/** 快速判定：是否合法动作 type */
export function isActionType(t) {
  return Object.prototype.hasOwnProperty.call(ACTIONS, t);
}

/** 取动作元数据；非法 type 返回 null */
export function getActionMeta(t) {
  return isActionType(t) ? ACTIONS[t] : null;
}

/** 是否移动类（含一次性移动）—— 与 cut-player.js isMovementType 同口径 */
export function isMovementAction(t) {
  const m = getActionMeta(t);
  return !!(m && m.movement);
}

/** 是否一次性移动 —— 与 cut-player.js isOneShotMoveType 同口径 */
export function isOneshotAction(t) {
  const m = getActionMeta(t);
  return !!(m && m.oneshot);
}

/** 是否 pose 型（携带 joints / transition） */
export function isPoseAction(t) {
  const m = getActionMeta(t);
  return !!(m && m.isPose);
}

/** 是否支持肢体变体（fly / leap_fwd / leap_back / slide） */
export function hasVariantAction(t) {
  const m = getActionMeta(t);
  return !!(m && m.hasVariant);
}

/** 肢体变体全集 */
export const ACTION_VARIANTS = Object.freeze(['left', 'right', 'neutral']);

// ============================================================
// 二、镜头 type（8 个 · 源 cut-player.html 各分支 + typeLabel 映射表）
// ============================================================

/**
 * 镜头元数据表。字段含义：
 *   coord      — 坐标类型：'relative'（相对主体球坐标）/ 'absolute'（绝对世界坐标）
 *   needsRig   — 是否携带 rig 运镜字段
 *   needsGroup — 是否携带汇流主体（group / subjects）
 *   hasShot    — 是否携带景别（shotType）
 */
export const CAMERA_TYPES_8 = Object.freeze({
  cut:      { coord: 'relative', hasShot: true  },
  shot:     { coord: 'relative', hasShot: true  },
  move:     { coord: 'absolute' },
  orbit:    { coord: 'absolute' },
  follow:   { coord: 'absolute' },
  rig:      { coord: 'relative', needsRig: true },
  group:    { coord: 'absolute', needsGroup: true },
  converge: { coord: 'absolute', needsGroup: true },
});

export const CAMERA_TYPE_KEYS = Object.freeze(Object.keys(CAMERA_TYPES_8));

/** 快速判定：是否合法镜头 type */
export function isCameraType(t) {
  return Object.prototype.hasOwnProperty.call(CAMERA_TYPES_8, t);
}

/** 取镜头元数据；非法 type 返回 null */
export function getCameraMeta(t) {
  return isCameraType(t) ? CAMERA_TYPES_8[t] : null;
}

/** 是否绝对世界坐标型（orbit / move / follow / group / converge） */
export function isAbsoluteCamera(t) {
  const m = getCameraMeta(t);
  return !!(m && m.coord === 'absolute');
}

// ============================================================
// 三、rig 运镜（20 种 · 源 cinematic-grammar.js:1383 CAMERA_RIG_ACTIONS）
// ============================================================

export const RIG_MOVES_20 = Object.freeze([
  'pan_left', 'pan_right', 'tilt_up', 'tilt_down',
  'pedestal_up', 'pedestal_down', 'truck_left', 'truck_right',
  'dolly_in', 'dolly_out', 'zoom_in', 'zoom_out',
  'arc', 'spiral_up', 'dolly_zoom',
  'whip_pan', 'rack_focus', 'crane_up', 'reveal', 'dutch_tilt',
]);

const RIG_SET = new Set(RIG_MOVES_20);

/** 快速判定：是否合法 rig 运镜 id */
export function isRigMove(r) {
  return RIG_SET.has(r);
}

// ============================================================
// 四、枚举全集（源 cinematic-grammar.js / CLI字段契约台账 §5）
// ============================================================

// ★ 第59轮 P1 补登记 CHEST_CLOSE。名字里的 15 是历史遗留（改名会牵动 5 处 import 与外部引用，
//   最小可逆优先）。依据：SHOT_DISTANCE 已 16 键、shot-lexicon.js:31 已有释义、
//   prompt-kb/camera.json:19 已有 chest_close、Q162.enums.shotType_15 已是 16 项 —— 本表是唯一漏登记方。
export const SHOT_TYPES_15 = Object.freeze([   // 现 18 项（名字里的 15 为历史遗留，不改名）
  'EXTREME_WIDE', 'WIDE', 'MEDIUM_WIDE', 'MEDIUM', 'MEDIUM_CLOSE_UP',
  'CLOSE_UP', 'CHEST_CLOSE', 'EXTREME_CLOSE_UP', 'OVER_SHOULDER',
  'OTS_CLOSE', 'OTS_WIDE',
  'LOW_ANGLE', 'HIGH_ANGLE',
  'BIRD_EYE', 'POV', 'MACRO', 'PROFILE', 'INSERT',
]);

export const LENS_5 = Object.freeze([
  'wide_spatial', 'natural_35mm', 'portrait_compression', 'macro_detail', 'telephoto',
]);

export const SUPPORT_3 = Object.freeze([
  'locked_off', 'handheld', 'gimbal',
]);

export const RELATION_6 = Object.freeze([
  'follows', 'leads', 'discovers', 'holds', 'observes', 'blocks',
]);

export const VIEW_3 = Object.freeze(['low', 'high', 'level']);

// ============================================================
// 四之二、场景类型（17 个 · 第227轮新增单一真值源；Wave4B 扩到 17）
// ============================================================
//
// 【为什么加这一段】「场景 type → 中文名」此前有 **3 份各自为政的副本**：
//   · js/game.js:549（6 项：plains/castle/village/mountain/desert/forest）
//   · js/game.js:1129（6 项，同上）
//   · js/translation-agent.js:2744（8 项：plains/castle/village/forest/desert/mountain/arena/ruins）
//   而 `translation-agent.js:971 AVAILABLE_SCENES` 又是**另一套 8 项**
//   （plains/castle/village/forest/palace/bridge/camp/tower，无中文名）。
// ⇒ 三份副本条目数不同、覆盖不同；改一处忘两处即静默漂移。
//
// 本表 = 两套集合的**并集**（12 项），作为唯一真值源：
//   · 缺中文名的 type 一律回落到英文原值（调用方 `|| type`），不猜、不兜底造词；
//   · 后续 game.js / translation-agent.js 的副本应改为从本表 import（删冗余属独立收尾项）。
// ★ Wave4B（2026-11-09）扩展：+dojo/snowy_yard/underground_bridge/throne_room/temple
//   原数组名 SCENE_TYPES_12 / SCENE_TYPE_LABELS 为历史常量名，未改名以保持下游 import 稳定；
//   实际条目数 = 17。新 case 在 game.js / cut-player.js 的 switch 中同步接线。
export const SCENE_TYPES_12 = Object.freeze([
  'plains', 'castle', 'village', 'forest', 'desert', 'mountain',
  'arena', 'ruins', 'palace', 'bridge', 'camp', 'tower',
  'dojo', 'snowy_yard', 'underground_bridge', 'throne_room', 'temple',
  // ★ 第76轮·D3：室内场景键（与 js/converters/storyboard-ir.js 的 SCENE_TYPES 同源加键）。
  'interior',
]);

/** 场景 type → 中文标准用语（单一真值源；未收录的 type 由调用方回落英文原值） */
export const SCENE_TYPE_LABELS = Object.freeze({
  plains: '草原', castle: '城堡', village: '村庄', forest: '森林',
  desert: '荒漠', mountain: '山脉', arena: '竞技场', ruins: '废墟',
  palace: '宫殿', bridge: '桥', camp: '营地', tower: '塔',
  dojo: '日式道场', snowy_yard: '落雪庭院', underground_bridge: '地底石桥',
  throne_room: '王座厅', temple: '寺庙',
  interior: '室内',
});

/** 场景 type → 中文名；未收录则回落英文原值（永不返回空） */
export function sceneTypeLabel(t) {
  const k = String(t || '').trim();
  return SCENE_TYPE_LABELS[k] || k;
}

/** 快速判定：是否合法场景 type */
export function isSceneType(t) {
  return SCENE_TYPES_12.includes(String(t || '').trim());
}

// ── 场景氛围标签（第227轮收敛为单一真值）────────────────────────
//
// 【为什么加这一段】`translation-engine.js:85-86` 原为**内联字面量** TIME_MAP / PART_MAP，
// 只服务它自己；逆向路径（reverse-parse 的叙事渲染）要同样信息时只能再抄一份。
// 收敛到此 ⇒ 一份真值、两个消费者，改一处即全局一致。
export const SCENE_TIME_LABELS = Object.freeze({
  day: '日间', dusk: '黄昏', dawn: '黎明', night: '夜晚',
});

export const SCENE_WEATHER_LABELS = Object.freeze({
  rain: '雨', snow: '雪',
});

export const SCENE_PARTICLE_LABELS = Object.freeze({
  fireflies: '萤火虫', dust: '扬尘', embers: '余烬', rain: '雨', snow: '雪',
});

/**
 * 场景 → 氛围中文标签序列（时间 / 天气 / 雾 / 粒子）。
 * 与原 `translation-engine.js:85-91` 的口径一致，两处修正：
 *   · `day` 原回落英文原值（TIME_MAP 无 day 键）⇒ 现映射为「日间」；
 *   · 未知 weather 原一律显示「雪」⇒ 现回落英文原值（不把未知值说成雪）。
 * 未收录值一律回落原值，不猜、不造词。
 */
export function sceneAtmosphereLabels(scene) {
  const out = [];
  const push = (v) => { if (v && !out.includes(v)) out.push(v); };
  const s = scene && typeof scene === 'object' ? scene : {};
  const t = s.time || s.timeOfDay;
  if (t) push(SCENE_TIME_LABELS[t] || t);
  if (s.weather) push(SCENE_WEATHER_LABELS[s.weather] || s.weather);
  if (s.fog) push('薄雾');
  if (s.particles) push(SCENE_PARTICLE_LABELS[s.particles] || s.particles);
  return out;
}

// ============================================================
// 五、汇总自检（供 Node 单测断言规模，防真值被误改）
// ============================================================

export const REGISTRY_COUNTS = Object.freeze({
  actions: ACTION_TYPE_KEYS.length,   // 动作数随真值走（L36-C 前这里写「期望 31」，表扩到 35 后注释撒谎）
  cameraTypes: CAMERA_TYPE_KEYS.length, // 期望 8
  rigMoves: RIG_MOVES_20.length,     // 期望 20
  shotTypes: SHOT_TYPES_15.length,   // 期望 16（第59轮 P1 补登记 CHEST_CLOSE）
  lens: LENS_5.length,               // 期望 5
  support: SUPPORT_3.length,         // 期望 3（纯质感：locked_off/handheld/gimbal）
  relation: RELATION_6.length,       // 期望 6
  scenes: SCENE_TYPES_12.length,     // 期望 17（Wave4B 由 12 扩到 17：+dojo/snowy_yard/underground_bridge/throne_room/temple）
});

// ============================================================
// 六、标准语言派生（第210轮·消除三套词表并存）
// ============================================================
//
// 【为什么加这一段】动作的中文词条此前有**四套**并存（第221轮实测更正，原写「三套」漏了第四套）：
//   · node-registry.js ACTIONS（中英双向单一真值源，本轮已把 cn/en 并入）
//   · action-lexicon140.js KEYWORDS（中文，从 ACTIONS.cn 派生；文件零生产 import）
//   · cinematic-grammar.js ACTION_LEXICON（扁平数组，顺序敏感，真正在跑）
//   · **translation-rules.js:30 ACTION_VOCABULARY（第四套，被生产链路消费：
//     `js/translation-engine.js:121` 与 `:256` —— 分镜文本召回层，语义=宽松 includes）**
//   注释宣称「真正仲裁用 action-lexicon140.matchAction()」，但实际业务链路
//   用的是 cinematic-grammar 的 matchActionFromText —— 说法与实现脱节。
//
// ★ 第221轮判定：ACTION_VOCABULARY **必须独立，不能从 ACTIONS 派生**（三条可证伪理由）：
//   ① 字段语义不等价（它携带 name/category，被引擎 trace 消费 :123/:128，ACTIONS 无这些字段）；
//   ② 词条集合双向差异（A-only 42 词 / B-only 7 词）⇒ 派生即改行为 —— 其中 walk 的『来』是高频字，
//      includes 派生后会让 walk 在几乎任何中文文本中必中，且会丢 7 个 B 独有词；
//   ③ 仲裁语义不同（B 原为逐动作独立 includes 无仲裁，L36-E 起改 matchActionOccurrences
//      跨度级最长匹配；A=最长匹配；D=有序正则首命中——四表语义自此不再互斥，但词条仍各自独立维护）。
//   ⇒ 单源化只做「真值集中在 ACTIONS + 注释如实登记四套」，**不动四张运行表**。
//
// 【本轮收敛策略】不重构 ACTION_LEXICON 的顺序结构（顺序纪律是实测产物，动它有风险），
//   而是让 ACTIONS 成为**中英双向单一真值源**（本轮已把 cn/en 并入每个动作），
//   再由它派生出 KEYWORDS 结构，供 action-lexicon140.js 消费。
//   这样真值只在一处（node-registry），下游两份表都是派生物，杜绝「改一处漏两处」。

/**
 * 从 ACTIONS 派生「中文关键词表」（结构对齐 action-lexicon140.js 的 KEYWORDS）。
 * 下游（action-lexicon140.js）应改为消费此派生结果，而非自带一份硬编码副本。
 * @returns {Record<string, string[]>} type → 中文词条数组
 */
export function deriveActionKeywordsCN() {
  const out = {};
  for (const [type, meta] of Object.entries(ACTIONS)) {
    out[type] = Array.isArray(meta.cn) ? meta.cn.slice() : [];
  }
  return out;
}

/**
 * 从 ACTIONS 派生「英文关键词表」。
 * @returns {Record<string, string[]>} type → 英文词条数组
 */
export function deriveActionKeywordsEN() {
  const out = {};
  for (const [type, meta] of Object.entries(ACTIONS)) {
    out[type] = Array.isArray(meta.en) ? meta.en.slice() : [];
  }
  return out;
}

/**
 * 中英双向识别：给定文本，返回命中的动作 type（零 LLM，最长匹配优先）。
 * 中文词条与英文词条统一走「最长优先」，消除「纯中文可识别、纯英文识别不了」的单向缺口。
 *
 * @param {string} text 自然语言片段（可含中文/英文/中英混合）
 * @returns {string|null} 动作 type；无命中返回 null
 */
export function matchActionKey(text) {
  if (!text) return null;
  const s = String(text).toLowerCase();
  let best = null;
  let bestLen = 0;
  for (const [type, meta] of Object.entries(ACTIONS)) {
    const cands = [].concat(meta.cn || [], meta.en || []);
    for (const kw of cands) {
      const k = String(kw).toLowerCase();
      if (!k) continue;
      const idx = s.indexOf(k);
      if (idx >= 0 && k.length > bestLen) {
        bestLen = k.length;
        best = type;
      }
    }
  }
  return best;
}
