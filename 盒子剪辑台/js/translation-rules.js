/**
 * translation-rules.js — 三窗口转换规则文档（参考库）
 * ============================================================
 * 这是「故事描述 / 分镜脚本 / 宏语言」三个界面之间互相转换的
 * 唯一权威规则来源。TranslationEngine 读取本文件作为"参考"，
 * 对用户输入（"提问"）执行推理，生成转换结果（"回答"）。
 *
 * 设计原则：
 * 1. 规则与代码分离 —— 修改转换行为只需改本文件，不改引擎。
 * 2. 每一条动作/镜头都有明确的触发关键词与语义标签。
 * 3. 6 个转换方向共享同一套词汇表，避免信息丢失。
 */

// ============================================================================
// 一、动作词汇表（31 种动作）
// 语义标签：social(社交) / motion(位移) / combat(战斗) / idle(待机) / emotion(情绪)
//
// ★第140轮：从 23 种补齐到 31 种。补的 8 种此前**完全缺失**，导致引擎
//   ACTION_LIBRARY 里的移动类动作无法被分镜文本命中 —— 因为translation-engine
//   的匹配是 `keywords.some(k => input.includes(k))`（逐动作独立扫描、无互斥），
//   「奔跑」只能命中 walk 的『奔』，6 个移动类中的 5 个**确定性退化**为 walk。
//   完整对照表见 镜头算法/03-原型验证/action-lexicon140.mjs（唯一事实源 + 最长匹配实现）。
//
//   ⚠ 历史局限（L36-E 已修）：本表原先只做"逐动作独立 includes"、不做跨动作仲裁，
//     实测 23 对跨动作子串冲突（如「闪避武器」双命中 dodge/dodge_weapon、
//     「不同意」同时命中 nod[同意] 与 shake_head[不同意]、「打招呼」误命中 attack[打]）。
//     现由下方 matchActionOccurrences() 提供**跨度级最长匹配仲裁**：
//     他动作更长命中覆盖的短命中被丢弃，同动作重叠命中折叠为一次。
//     逐动作独立 includes 的旧口径只作为词条参考保留，不再被引擎直接消费。
// ============================================================================

// ★ 第83轮 E2 · W83-9：边界表单一真源收进 prompt-kb/rules.json renderingBoundaries；
//   本文件的 GROUNDED_FILTER_RULES 由该段派生，不在此手抄第二份清单。
import rulesBoundary from './prompt-kb/rules.json' with { type: 'json' };
// WP18-5-2：单字/高歧义词条的构词边界约束（constrained 模式才启用；默认路径零变化）
import { passesKeywordBounds, KEYWORD_SKIP } from './narrative/action-keyword-bounds.mjs?v=202612292140';

export const ACTION_VOCABULARY = [
  // ──第140轮新增的 8 种（原表缺失，按引擎 ACTION_LIBRARY 的 type 对齐）──
  {
    id: 'run',
    name: '奔跑',
    keywords: ['奔跑', '跑步', '跑向', '冲向', '狂奔', '飞奔', '奔驰', '奔', '跑'],
    category: 'motion',
    duration: 2.0,
    note: '快速位移，速度约为行走两倍',
  },
  {
    id: 'fly',
    name: '飞行',
    keywords: ['飞行', '飞翔', '飞向', '飞掠', '腾空', '飞过来', '飞来', '飞过'],
    category: 'motion',
    duration: 1.6,
    note: '横向/腾空位移，variant 决定左手/右手/中性',
  },
  {
    id: 'leap_fwd',
    name: '前跃',
    keywords: ['前跃', '向前跃', '跃出', '向前跳', '跃向'],
    category: 'motion',
    duration: 1.0,
    note: '向前跃出，variant 决定左腿/右腿/中性',
  },
  {
    id: 'leap_back',
    name: '后跃',
    keywords: ['后跃', '向后跃', '跃退', '向后跳'],
    category: 'motion',
    duration: 1.0,
    note: '向后跃退，variant 决定左腿/右腿/中性',
  },
  {
    id: 'slide',
    name: '落地滑行',
    keywords: ['滑行', '滑步', '滑铲', '打滑'],
    category: 'motion',
    duration: 1.2,
    note: '落地后滑行减速',
  },
  {
    id: 'look_at',
    name: '注视',
    keywords: ['注视', '盯着', '凝视', '看住', '抬眼', '抬眼看向', '抬眼望去'],
    category: 'social',
    duration: 1.5,
    note: '持续注视目标角色，需产出 target',
  },
  {
    id: 'remove',
    name: '移除',
    keywords: ['移除', '离场', '退场', '消失'],
    category: 'motion',
    duration: 0.6,
    note: '角色离场移除',
  },
  {
    id: 'pose',
    name: '摆姿势',
    keywords: ['摆姿势', '姿势', '造型', '定格', '摆pose'],
    category: 'emotion',
    duration: 2.0,
    note: '静态定格，variant 决定 T字/举手/思考者/马步/胜利等',
  },

  // ── 以下为原有 23 条（顺序与内容不变）──
  {
    id: 'walk',
    name: '行走',
    // ★第140轮改动：从 walk 移除『奔』（已转入 run），并去掉重复的『走来』（既存缺陷）。
    //   为何旧值错：旧表**没有 run**，「奔跑」只能命中 walk 的『奔』⇒ 奔跑被误判成行走。
    //   本轮新增 run 后若walk 仍留『奔』，两者会**同时**命中，下游取谁取决于数组顺序
    //   （假绿）。词条分层原则：短词归属**更具体的**动作（奔⇒run），长词同理。
    keywords: ['行走', '走路', '走', '走来', '走近', '从远处', '前往', '移动', '踱步', '散步'],
    category: 'motion',
    duration: 3.0,
    note: '主动位移，配合 face 目标与 stop',
  },
  {
    id: 'stand',
    name: '站立起身',
    keywords: ['站', '起', '立', '起身', '站起'],
    category: 'idle',
    duration: 1.5,
    note: '从坐姿/低姿恢复直立',
  },
  {
    id: 'sit',
    name: '坐下',
    keywords: ['坐', '坐下', '落座'],
    category: 'idle',
    duration: 1.5,
    note: '腿部弯曲，身体下沉',
  },
  {
    id: 'jump',
    name: '跳跃',
    keywords: ['跳', '跃', '蹦跳'],
    category: 'motion',
    duration: 1.2,
    note: '蓄力→起跳→落地',
  },
  {
    id: 'wave',
    name: '挥手',
    keywords: ['挥手', '打招呼', '叫住', '致意', '招呼'],
    category: 'social',
    duration: 1.8,
    note: '右臂上举 + 前臂摆动',
  },
  {
    id: 'bow',
    name: '鞠躬',
    keywords: ['鞠躬', '行礼', '致敬', '拜', '鞠'],
    category: 'social',
    duration: 2.0,
    note: '腰部前倾 + 头部跟随',
  },
  {
    id: 'nod',
    name: '点头',
    keywords: ['点头', '同意', '答应', '认可'],
    category: 'social',
    duration: 1.0,
    note: '头部 X 轴上下点动，常用于倾听/回应',
  },
  {
    id: 'shake_head',
    name: '摇头',
    keywords: ['摇头', '拒绝', '不同意', '否认'],
    category: 'social',
    duration: 1.2,
    note: '头部 Y 轴左右摆动，表示否定',
  },
  {
    id: 'point',
    name: '指向',
    keywords: ['指', '指向', '指着', '示意', '指引'],
    category: 'social',
    duration: 1.5,
    note: '右臂前伸指向目标',
  },
  {
    id: 'shrug',
    name: '耸肩',
    keywords: ['耸肩', '无奈', '摊手', '不知道'],
    category: 'social',
    duration: 1.5,
    note: '双肩交替上下 + 头部侧倾 + 手臂外展',
  },
  {
    id: 'look_around',
    name: '环顾四周',
    keywords: ['环顾', '张望', '观察', '警惕'],
    category: 'idle',
    duration: 2.0,
    note: '头部 Y 轴 360° 转动，用于探索/警觉',
  },
  {
    id: 'stretch',
    name: '伸展',
    keywords: ['伸', '舒展', '放松', '热身', '准备'],
    category: 'idle',
    duration: 2.0,
    note: '双臂上举 + 躯干扭转 + 侧弯',
  },
  {
    id: 'cheer',
    name: '欢呼',
    keywords: ['欢呼', '庆祝', '胜利', '喝彩', '雀跃'],
    category: 'emotion',
    duration: 1.8,
    note: '双臂上举 + 身体跳动 + 头部上仰',
  },
  {
    id: 'cast',
    name: '施法',
    keywords: ['施法', '魔法', '咒语', '施咒'],
    category: 'combat',
    duration: 2.5,
    note: '双臂上举 + 身体悬浮 + 头部仰起',
  },
  {
    id: 'attack',
    name: '攻击',
    keywords: ['攻击', '打', '战', '砍', '挥砍', '交战', '试探'],
    category: 'combat',
    duration: 1.5,
    note: '蓄力→挥砍→力尽→收招四阶段',
  },
  {
    id: 'kick',
    name: '踢腿',
    keywords: ['踢', '踹'],
    category: 'combat',
    duration: 1.5,
    note: '抬腿蓄力→快速踢出→收腿',
  },
  {
    id: 'uppercut',
    name: '上勾拳',
    keywords: ['上勾拳', '上钩拳', '勾拳'],
    category: 'combat',
    duration: 1.2,
    note: '下蹲蓄力→上勾挥拳→身体扭转',
  },
  {
    id: 'hit',
    name: '受击',
    keywords: ['受击', '被击', '中招', '遭到'],
    category: 'combat',
    duration: 1.0,
    note: '身体后仰 + 头部后仰 + 手臂张开',
  },
  {
    id: 'dodge',
    name: '闪避',
    keywords: ['闪避', '躲', '反击', '侧身'],
    category: 'combat',
    duration: 1.0,
    note: '水平位移 + 身体侧倾 + 腿部弯曲',
  },
  {
    id: 'backstep',
    name: '后撤步',
    keywords: ['后撤', '退后', '后退'],
    category: 'combat',
    duration: 1.0,
    note: '后跃位移 + 身体后倾 + 防御姿势',
  },
  // —— 第61轮：武器动作（攻/守两大类；needsTarget 动作须产出 target）——
  {
    id: 'throw_light',
    name: '掷剑',
    keywords: ['掷剑', '投掷', '掷出', '扔武器', '投剑'],
    category: 'combat',
    duration: 1.2,
    note: '武器攻击：把手中武器掷向目标，武器沿轨道飞到目标处；须产出 target',
  },
  {
    id: 'throw_heavy',
    name: '重掷',
    keywords: ['重掷', '奋力投掷', '掷锤', '大力掷出'],
    category: 'combat',
    duration: 1.6,
    note: '武器攻击（重型）：抡转蓄力奋力掷出重型武器；须产出 target',
  },
  {
    id: 'parry_kick',
    name: '踢挡',
    keywords: ['踢挡', '格挡', '踢开来袭', '挡开', '踢飞武器'],
    category: 'combat',
    duration: 1.4,
    note: '武器防守：来袭武器从目标方向飞来，提膝踢挡踢飞；须产出 target（来袭方向）',
  },
  {
    id: 'dodge_weapon',
    name: '闪避武器',
    keywords: ['闪避武器', '侧闪', '躲武器', '避剑'],
    category: 'combat',
    duration: 1.0,
    note: '武器防守：压低侧滑半步让过来袭武器；须产出 target（来袭方向）',
  },
  // —— 第68轮扩编：武器攻守各 14（43 号文档 §3/§4；needsTarget 动作须产出 target）——
  {
    id: 'thrust_step', name: '踏步刺',
    keywords: ['踏步刺', '垫步刺', '直线刺'],
    category: 'combat', duration: 5.0,
    note: '武器攻击：垫步前冲双臂送剑直线刺取胸口；须产出 target',
  },
  {
    id: 'overhead_swing', name: '抡劈',
    keywords: ['抡劈', '立圆劈落'],
    category: 'combat', duration: 6.0,
    note: '武器攻击：抡臂立圆一周由上而下劈落；须产出 target',
  },
  {
    id: 'rising_swing', name: '反撩',
    keywords: ['反撩', '撩剑'],
    category: 'combat', duration: 6.0,
    note: '武器攻击：沉身贴身由下向上撩起；须产出 target',
  },
  {
    id: 'sweep_cut', name: '横斩',
    keywords: ['横斩', '横扫', '水平斩'],
    category: 'combat', duration: 5.0,
    note: '武器攻击：平剑水平横扫过肩线；须产出 target',
  },
  {
    id: 'wrist_flick', name: '点腕',
    keywords: ['点腕', '提腕下点'],
    category: 'combat', duration: 4.0,
    note: '武器攻击：提腕短促下点的试探技；须产出 target',
  },
  {
    id: 'cloud_hew', name: '云劈',
    keywords: ['云劈', '云剑劈'],
    category: 'combat', duration: 7.0,
    note: '武器攻击：头顶绕环一周接下劈；须产出 target',
  },
  {
    id: 'flower_thrust', name: '腕花连刺',
    keywords: ['腕花连刺', '剪腕花', '腕花双刺'],
    category: 'combat', duration: 8.0,
    note: '武器攻击：绕腕两周接前后双刺；须产出 target',
  },
  {
    id: 'spin_parry_thrust', name: '转身挂刺',
    keywords: ['转身挂刺', '挂刺'],
    category: 'combat', duration: 6.5,
    note: '武器攻击：转身半周挂开来势顺势直刺；须产出 target',
  },
  {
    id: 'feint_lash', name: '虚点变撩',
    keywords: ['虚点变撩', '佯点变撩'],
    category: 'combat', duration: 5.5,
    note: '武器攻击：假点面门中途变撩下盘；须产出 target',
  },
  {
    id: 'boomerang_throw', name: '回旋掷',
    keywords: ['回旋掷', '回旋飞掷'],
    category: 'combat', duration: 6.0,
    note: '武器攻击（脱手·R1 回手）：掷出回旋飞回手中接住；须产出 target',
  },
  {
    id: 'lob_dive', name: '高抛坠刺',
    keywords: ['高抛坠刺', '抛剑坠刺'],
    category: 'combat', duration: 7.0,
    note: '武器攻击（脱手·R1 回手）：高抛悬停半拍垂直坠刺后飞回；须产出 target',
  },
  {
    id: 'ground_skimmer', name: '贴地掠',
    keywords: ['贴地掠', '地掠'],
    category: 'combat', duration: 6.5,
    note: '武器攻击（脱手·R1 回手）：贴地滑行弹起削小腿后飞回；须产出 target',
  },
  {
    id: 'hover_threat', name: '悬停威慑',
    keywords: ['悬停威慑', '悬剑威吓'],
    category: 'combat', duration: 8.0,
    note: '武器攻击（脱手·R3 悬停）：剑悬停目标脸前自转后召回；须产出 target',
  },
  {
    id: 'throw_reclaim', name: '掷而复夺',
    keywords: ['掷而复夺', '半空接剑'],
    category: 'combat', duration: 7.5,
    note: '武器攻击（脱手·R1 回手）：掷出弹空跃起半空接回；须产出 target',
  },
  {
    id: 'overhead_block', name: '头顶格挡',
    keywords: ['头顶格挡', '上架格挡'],
    category: 'combat', duration: 5.0,
    note: '武器防守：剑横过头架上托硬架来袭；须产出 target',
  },
  {
    id: 'deflect_side', name: '侧挂',
    keywords: ['侧挂', '挂拨', '侧身挂剑'],
    category: 'combat', duration: 5.0,
    note: '武器防守：剑尖贴身挂开来袭导向侧翼；须产出 target',
  },
  {
    id: 'low_stop', name: '下截',
    keywords: ['下截', '低截'],
    category: 'combat', duration: 4.5,
    note: '武器防守：斜剑下截断来袭线；须产出 target',
  },
  {
    id: 'retreat_dodge', name: '撤步闪',
    keywords: ['撤步闪', '后撤闪避'],
    category: 'combat', duration: 4.5,
    note: '武器防守：整身后撤让剑贴胸掠过；须产出 target',
  },
  {
    id: 'roll_out', name: '滚地脱出',
    keywords: ['滚地脱出', '滚地闪避', '翻滚脱身'],
    category: 'combat', duration: 6.0,
    note: '武器防守：团身侧滚脱出弹道；须产出 target',
  },
  {
    id: 'sweep_block', name: '扫格',
    keywords: ['扫格', '横剑拦截'],
    category: 'combat', duration: 5.0,
    note: '武器防守：低位平剑横拦顶停来袭；须产出 target',
  },
  {
    id: 'spiral_unload', name: '绞卸',
    keywords: ['绞卸', '绞转卸力'],
    category: 'combat', duration: 6.0,
    note: '武器防守：立圆绞转把来力旋偏；须产出 target',
  },
  {
    id: 'catch_return', name: '接剑还掷',
    keywords: ['接剑还掷', '借力还掷'],
    category: 'combat', duration: 7.0,
    note: '武器防守（守中转攻）：半空接住来袭原路掷回；须产出 target',
  },
  {
    id: 'pin_press', name: '扣压',
    keywords: ['扣压', '压剑'],
    category: 'combat', duration: 5.5,
    note: '武器防守：左手助按把来袭压死身前；须产出 target',
  },
  {
    id: 'near_miss_wrap', name: '贴险缠臂',
    keywords: ['贴险缠臂', '贴脸缠开'],
    category: 'combat', duration: 4.0,
    note: '武器防守：肩颈后仰腕外翻缠开来剑；须产出 target',
  },
  {
    id: 'brush_up', name: '拂撩上挑',
    keywords: ['拂撩上挑', '上挑格挡'],
    category: 'combat', duration: 5.0,
    note: '武器防守：低位腕花把贴地来袭挑向上方；须产出 target',
  },
  {
    id: 'turn_deflect', name: '转身卸掷',
    keywords: ['转身卸掷', '转身卸剑'],
    category: 'combat', duration: 6.5,
    note: '武器防守：转身让锋擦背反手引向第三方向；须产出 target',
  },
  {
    id: 'hover_parley', name: '悬停对峙',
    keywords: ['悬停对峙', '剑脊拨转'],
    category: 'combat', duration: 7.5,
    note: '武器防守：剑脊轻拨悬停来剑改变朝向；须产出 target',
  },
  {
    id: 'cast_counter', name: '弃械迎击',
    keywords: ['弃械迎击', '掷剑迎撞'],
    category: 'combat', duration: 6.0,
    note: '武器防守：掷出己剑迎撞来袭空手收势；须产出 target',
  },
  // —— Wave1B/Wave10 扩编：体态反应与对话体态（6；关键词逐条取 node-registry cn，不派生；duration 取注册表/动作模块）——
  {
    id: 'stagger', name: '受击踉跄',
    keywords: ['受击踉跄', '踉跄后退', '踉跄', '后退几步', '晃了晃'],
    category: 'combat', duration: 0.8,
    note: '受击后踉跄后退（带水平位移 + 上身摇晃）；与 hit 区别：hit 是定点后仰脉冲',
  },
  {
    id: 'kneel_cough', name: '跪撑咳嗽',
    keywords: ['跪撑咳嗽', '跪地咳嗽', '单膝跪地', '撑膝咳嗽', '跪咳'],
    category: 'idle', duration: 1.5,
    note: '双膝跪地、上身前倾、捂嘴周期咳嗽；与 crouch 区别：crouch 是主动半蹲蓄力',
  },
  {
    id: 'talk', name: '对话',
    keywords: ['对话', '说话', '交谈', '讲话', '说话体态'],
    category: 'social', duration: 3.0,
    note: '说话体态：轻点头、偶尔比划、身体微晃；循环动作由时长驱动',
  },
  {
    id: 'pant_on_knee', name: '撑膝喘气',
    keywords: ['撑膝喘气', '弯腰喘气', '双手撑膝', '大口喘气', '战后喘气', '撑膝喘息'],
    category: 'idle', duration: 4.0,
    note: '战后弯腰双手撑膝大口喘气；与 kneel_cough 区别：双脚站地非跪地',
  },
  {
    id: 'fall_back_stiff', name: '僵直后倒',
    keywords: ['僵直后倒', '僵直向后倒地', '直挺挺倒下', '向后倒', '僵倒', '仰面倒地'],
    category: 'combat', duration: 1.2,
    note: '僵直向后倒地平躺；与 hit 区别：hit 只后仰脉冲一下',
  },
  {
    id: 'hang_off_edge', name: '扒沿悬垂',
    keywords: ['扒沿悬垂', '扒边悬挂', '悬挂在边缘', '挂在崖边', '扒着边缘'],
    category: 'idle', duration: 2.0,
    note: '扒住边缘身体悬垂、腿下垂伴小幅晃动',
  },
  {
    id: 'lie_down', name: '躺下',
    keywords: ['躺下', '仰躺', '躺倒', '倒地不起', '躺在地上', '仰面躺下'],
    category: 'idle', duration: 3.2,
    note: '被击倒后仰面躺地停留（前 0.85s 倒向平躺，其后保持仰卧微弱呼吸，不自行起身）；与 fall_back_stiff 区别：fall_back_stiff 播完即起身，lie_down 留地',
  },
  // —— Wave4B · D9 武器类扩编（6；关键词逐条取 node-registry cn，不派生）——
  {
    id: 'draw_sword', name: '拔剑',
    keywords: ['拔剑', '抽出剑', '拔剑出鞘'],
    category: 'combat', duration: 2.5,
    note: '从腰间鞘中拔剑前指；与 attack 区别：attack 是挥砍，draw_sword 是起手拔剑',
  },
  {
    id: 'sheathe_sword', name: '收刀',
    keywords: ['收刀', '收剑', '剑入鞘', '归鞘', '插回鞘'],
    category: 'combat', duration: 2.0,
    note: '将前指的剑收回鞘中回中立；与 draw_sword 互为反向',
  },
  {
    id: 'sword_parry', name: '剑格挡',
    keywords: ['剑格挡', '举剑格挡', '横剑挡', '剑挡开', '用剑挡'],
    category: 'combat', duration: 2.5,
    note: '举剑横挡来袭之刃；与 overhead_block 区别：overhead_block 头顶上架；须产出 target',
  },
  {
    id: 'blade_shatter', name: '剑碎裂',
    keywords: ['剑碎裂', '剑被打飞', '格挡失败剑碎', '剑脱手', '武器被撞飞'],
    category: 'combat', duration: 2.0,
    note: '格挡失败剑被打飞碎裂；与 sword_parry 区别：parry 挡开，shatter 碎裂；须产出 target',
  },
  {
    id: 'plant_staff', name: '拄杖',
    keywords: ['拄杖', '拄地', '杖撑身', '把杖拄下', '持杖撑'],
    category: 'combat', duration: 2.5,
    note: '持杖拄地撑身、前倾靠在杖上',
  },
  {
    id: 'whip_lash', name: '挥鞭',
    keywords: ['挥鞭', '鞭抽', '一鞭', '抽鞭', '挥鞭子'],
    category: 'combat', duration: 2.0,
    note: '持鞭后引再前挥抽打；须产出 target',
  },
  // —— Wave4B · D11 复合动作扩编（5；关键词逐条取 node-registry cn，不派生）——
  {
    id: 'slam_desk', name: '摔桌',
    keywords: ['摔桌', '拍桌', '捶桌', '双手拍桌', '猛拍桌面', '砸桌子'],
    category: 'emotion', duration: 1.5,
    note: '双手猛拍桌面、前倾下砸后回弹；情绪爆发类非武器',
  },
  {
    id: 'raise_fist_half', name: '举拳停半空',
    keywords: ['举拳停半空', '举拳蓄力', '拳举到一半', '举拳不打', '蓄力举拳'],
    category: 'emotion', duration: 2.0,
    note: '拳举到一半蓄力停住；与 punch 区别：不挥出停在半空',
  },
  {
    id: 'pump_fist', name: '握拳振臂',
    keywords: ['握拳振臂', '振拳', '鼓劲挥拳', '握拳上下振', '挥拳鼓劲'],
    category: 'emotion', duration: 2.0,
    note: '单拳屈肘上下振臂鼓劲/施压；与 cheer 区别：cheer 双臂上举欢呼',
  },
  {
    id: 'throw_head_back_yell', name: '仰头长啸',
    keywords: ['仰头长啸', '仰天大喊', '仰头喊叫', '长啸', '仰天咆哮'],
    category: 'emotion', duration: 2.5,
    note: '仰头张嘴喊叫、双臂微张；情绪爆发类',
  },
  {
    id: 'combo', name: '连击',
    keywords: ['连击', '连招', '连续攻击', '组合拳', '三连击'],
    category: 'combat', duration: 4.0,
    note: '右直拳→上勾拳→踢腿三段串联；空手连击非武器',
  },
  {
    id: 'face',
    name: '转向',
    keywords: ['面向', '转向', '面对', '朝向'],
    category: 'motion',
    duration: 0.5,
    note: '旋转身体朝向目标（每角色仅一次）',
  },
  {
    id: 'stop',
    name: '停步',
    keywords: ['停', '停下', '止步'],
    category: 'motion',
    duration: 0.5,
    note: '重置移动状态',
  },
  {
    id: 'idle',
    name: '待机',
    keywords: ['待机', '站立不动', '静立'],
    category: 'idle',
    duration: 2.0,
    note: '呼吸 + 重心微移，用于填充自然留白',
  },
];

/**
 * matchActionOccurrences(input) — 动作命中的跨度级最长匹配仲裁（L36-E）。
 *
 * 为什么必须是「跨度级」而不能沿用逐动作 includes：
 *   全表实测 23 对跨动作子串冲突（stand[站]⊂idle[站立不动]、nod[同意]⊂shake_head[不同意]、
 *   attack[打]⊂wave[打招呼]、dodge[闪避]⊂dodge_weapon[闪避武器]、throw_light[投掷]⊂throw_heavy[奋力投掷]…）。
 *   逐动作独立 includes 对这些输入全部双命中，谁生效只取决于数组顺序（假绿）。
 *
 * 仲裁规则（与 action-lexicon140.matchAction 同思路，作用在本表词条上）：
 *   1. 收集全部命中（动作 × 词条 × 出现位置）。
 *   2. 按词条长度降序（同长按起点升序）逐个接受：
 *      · 与已接受的**他动作**跨度重叠 ⇒ 丢弃（被更长词条覆盖的短命中不生效）；
 *      · 与已接受的**同动作**跨度重叠 ⇒ 折叠（同一次出现不因多词条而重复计数）。
 *   3. 返回按出现位置升序的命中数组，每项 {id,name,category,kw,start,end}。
 *
 * @param {string} input 自然语言片段
 * @returns {Array<{id,name,category,kw,start,end}>}
 */
export function matchActionOccurrences(input, options = {}) {
  const s = String(input || '');
  if (!s) return [];
  const constrained = !!(options && options.constrained);
  const dropped = Array.isArray(options && options.droppedOut) ? options.droppedOut : null;
  const hits = [];
  for (const action of ACTION_VOCABULARY) {
    for (const kw of action.keywords) {
      if (constrained && KEYWORD_SKIP[action.id] && KEYWORD_SKIP[action.id].includes(kw)) {
        // WP18-5-2：显式废弃的错误映射（如 dodge:反击）不参与约束匹配，登记进诊断
        let at = s.indexOf(kw);
        while (at >= 0) {
          if (dropped) dropped.push({ id: action.id, kw, start: at, reason: 'keyword-skip' });
          at = s.indexOf(kw, at + 1);
        }
        continue;
      }
      let from = 0;
      for (;;) {
        const at = s.indexOf(kw, from);
        if (at < 0) break;
        if (constrained && !passesKeywordBounds(kw, s, at, at + kw.length)) {
          if (dropped) dropped.push({ id: action.id, kw, start: at, reason: 'bound-fail' });
          from = at + 1;
          continue;
        }
        hits.push({ id: action.id, name: action.name, category: action.category, kw, start: at, end: at + kw.length });
        from = at + 1;
      }
    }
  }
  hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const accepted = [];
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  for (const h of hits) {
    if (accepted.some(a => overlaps(a, h))) continue; // 他动作覆盖 or 同动作折叠，同一规则
    accepted.push(h);
  }
  return accepted.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

// ============================================================================
// 二、镜头词汇表（景别）—— 已删除
// ★ 第88轮：原 SHOT_VOCABULARY 是死表（全仓库零消费，仅本文件定义+导出）。
//   与第79轮景别单表化的权威表 js/shot-lexicon.js 构成同一概念两张表。
//   景别参数唯一真源 = shot-lexicon.js；本文件的景别词只出现在示例文本里。
// ============================================================================

// ============================================================================
// 三、镜头运动词汇表
// ============================================================================

export const CAMERA_MOVE_VOCABULARY = {
  '推近': { type: 'dolly_in', note: '向主体推进，聚焦注意力' },
  '拉远': { type: 'dolly_out', note: '远离主体，揭示环境/结尾' },
  '缓推': { type: 'slow_push', note: '缓慢推进，营造紧张/关注' },
  '环绕': { type: 'orbit', note: '围绕主体旋转，展示立体关系' },
  '跟随': { type: 'follow', note: '跟随角色移动，代入感' },
  '升降': { type: 'crane', note: '垂直移动，揭示与升华' },
  '固定': { type: 'static', note: '静止镜头，强调表演' },
  '甩镜': { type: 'whip_pan', note: '快速横摇，制造冲击' },
};

// ============================================================================
// 四、场景识别规则
// ============================================================================

export const SCENE_DETECTION_RULES = [
  {
    type: 'castle',
    keywords: ['城堡', '石墙', '塔楼', '宫殿', '城墙', '王座'],
    scene: { type: 'castle' },
  },
  {
    type: 'village',
    keywords: ['村庄', '村子', '房屋', '街道', '广场', '集市', '喷泉'],
    scene: { type: 'village' },
  },
  {
    type: 'forest',
    keywords: ['森林', '树林', '丛林', '草地', '树木'],
    scene: { type: 'forest' },
  },
  {
    type: 'desert',
    keywords: ['沙漠', '荒漠', '沙丘', '沙地'],
    scene: { type: 'desert' },
  },
  {
    type: 'mountain',
    keywords: ['山', '山巅', '峭壁', '峡谷', '山间'],
    scene: { type: 'mountain' },
  },
  {
    type: 'plains',
    keywords: ['平原', '草原', '广场', '开阔'],
    scene: { type: 'plains' },
  },
  {
    type: 'night',
    keywords: ['夜', '深夜', '月光', '星空', '黑夜'],
    scene: { time: 'night' },
  },
  {
    type: 'dusk',
    keywords: ['黄昏', '日落', '夕阳', '傍晚', '暮色'],
    scene: { time: 'dusk' },
  },
  {
    type: 'dawn',
    keywords: ['黎明', '日出', '清晨', '曙光'],
    scene: { time: 'dawn' },
  },
  {
    type: 'day',
    keywords: ['白天', '正午', '日光', '阳光'],
    scene: { time: 'day' },
  },
  {
    type: 'rain',
    keywords: ['雨', '下雨', '暴雨', '阴雨'],
    scene: { weather: 'rain' },
  },
  {
    type: 'snow',
    keywords: ['雪', '下雪', '风雪', '飘雪'],
    scene: { weather: 'snow' },
  },
];

// ============================================================================
// 五、转换流水线定义（6 个方向）
// 每个方向：from → 分析步骤 → to
// ============================================================================

export const CONVERSION_PIPELINE = {
  // 故事 → 分镜
  'story_to_storyboard': {
    label: '故事 → 分镜',
    steps: [
      '解析故事中的角色、地点、事件',
      '识别场景类型与氛围（时间/天气）',
      '推断情感弧线（建立→升级→高潮→释放）',
      '切分镜头，分配景别/距离/角度/运动',
      '生成分镜脚本文本',
    ],
  },
  // 分镜 → 宏
  'storyboard_to_macro': {
    label: '分镜 → 宏',
    steps: [
      '解析每个镜头的景别/距离/角度/描述',
      '识别每个镜头中谁做什么（角色与动作）',
      '应用回合制：主角动作 → 配角反应',
      '生成摄像机事件（位置/环绕/淡入淡出）',
      '去重冗余动作（转向仅一次、连续相同去除）',
      '生成宏语言文本',
    ],
  },
  // 宏 → 分镜
  'macro_to_storyboard': {
    label: '宏 → 分镜',
    steps: [
      '解析宏的镜头/人物/场景/字幕区块',
      '将摄像机事件反推为景别与运动描述',
      '将动作序列归类为镜头段落',
      '生成分镜脚本文本',
    ],
  },
  // 分镜 → 故事
  'storyboard_to_story': {
    label: '分镜 → 故事',
    steps: [
      '合并镜头内容为叙事段落',
      '提取对话与字幕',
      '补充叙事连接词与情感线索',
      '生成故事描述文本',
    ],
  },
  // 故事 → 宏（跨级，先经分镜）
  'story_to_macro': {
    label: '故事 → 宏',
    steps: ['故事 → 分镜', '分镜 → 宏'],
  },
  // 宏 → 故事（跨级，先经分镜）
  'macro_to_story': {
    label: '宏 → 故事',
    steps: ['宏 → 分镜', '分镜 → 故事'],
  },
};

// ============================================================================
// 六、接地过滤规则（不可实现元素 → 可实现的替代表达）
// 单一真源：prompt-kb/rules.json renderingBoundaries（remove/replace 段）。
// 本常量为旧引擎默认对象兼容导出，派生自真源，禁止在此另抄清单。
// ============================================================================

const _renderingBoundaries = rulesBoundary.renderingBoundaries || {};
export const GROUNDED_FILTER_RULES = {
  remove: (_renderingBoundaries.remove || []).map((x) => (typeof x === 'string' ? x : x.term)),
  replace: Object.fromEntries((_renderingBoundaries.replace || []).map((r) => [r.from, r.to])),
};

// ============================================================================
// 七、镜头编排原则（过程性规则——"语法"而非"词典"）
// 每种场景类型有专业镜头序列，这是转换的核心推理依据
// ============================================================================

export const SHOT_SEQUENCING_RULES = {
  greeting: {
    principle: '问候场景：建立空间→双方接近→致意互动→收束',
    sequence: [
      { shotType: '远景', purpose: '建立镜头，交代两角色空间位置', duration: 5 },
      { shotType: '中景', purpose: '角色A走向B，展示行走与接近', duration: 3 },
      { shotType: '近景', purpose: '角色B注意到A，环顾辨认', duration: 3 },
      { shotType: '过肩', purpose: '正反打：A致意（挥手/鞠躬）', duration: 3 },
      { shotType: '过肩', purpose: '正反打：B回应致意', duration: 3 },
      { shotType: '中景', purpose: '两人面对面互动交谈', duration: 4 },
      { shotType: '远景', purpose: '收束镜头，全景淡出', duration: 4 },
    ],
  },
  conversation: {
    principle: '对话场景：建立→正反打交替→反应镜头→情感节拍→收束',
    sequence: [
      { shotType: '远景', purpose: '建立空间', duration: 4 },
      { shotType: '中景', purpose: 'A说话，展示手势与表情', duration: 4 },
      { shotType: '过肩', purpose: 'B倾听反应', duration: 3 },
      { shotType: '过肩', purpose: 'A继续说', duration: 3 },
      { shotType: '近景', purpose: 'B回应，展示情感', duration: 3 },
      { shotType: '中景', purpose: 'A对B的回应做出反应', duration: 3 },
      { shotType: '近景', purpose: '情感节拍特写', duration: 3 },
      { shotType: '远景', purpose: '收束', duration: 4 },
    ],
  },
  celebration: {
    principle: '庆祝场景：建立→展示→高潮→环绕展示→收束',
    sequence: [
      { shotType: '远景', purpose: '建立庆祝场景', duration: 4 },
      { shotType: '中景', purpose: 'A发起庆祝（举手/欢呼）', duration: 3 },
      { shotType: '近景', purpose: 'B惊喜反应', duration: 3 },
      { shotType: '中景', purpose: '两人共同庆祝', duration: 4 },
      { shotType: '近景', purpose: '情感高潮特写', duration: 3 },
      { shotType: '动作覆盖', purpose: '环绕展示庆祝全景', duration: 4 },
      { shotType: '远景', purpose: '收束', duration: 4 },
    ],
  },
  fight: {
    principle: '战斗场景：建立→对峙→交锋→受击/闪避→高潮→决胜→收束',
    sequence: [
      { shotType: '远景', purpose: '建立战场空间', duration: 4 },
      { shotType: '中景', purpose: '双方对峙/准备', duration: 3 },
      { shotType: '动作覆盖', purpose: 'A发起攻击', duration: 3 },
      { shotType: '近景', purpose: 'B闪避/受击反应', duration: 2 },
      { shotType: '动作覆盖', purpose: 'B反击', duration: 3 },
      { shotType: '近景', purpose: 'A受击反应', duration: 2 },
      { shotType: '动作覆盖', purpose: '交锋高潮，环绕镜头', duration: 4 },
      { shotType: '近景', purpose: '决胜瞬间特写', duration: 2 },
      { shotType: '远景', purpose: '收束，胜负已分', duration: 4 },
    ],
  },
  narrative: {
    principle: '叙事场景：建立→推进→转折→结果',
    sequence: [
      { shotType: '远景', purpose: '建立场景', duration: 4 },
      { shotType: '中景', purpose: '角色行动/推进', duration: 4 },
      { shotType: '近景', purpose: '关键转折反应', duration: 3 },
      { shotType: '中景', purpose: '结果展示', duration: 4 },
    ],
  },
  explore: {
    principle: '探索场景：建立→发现→接近→揭示',
    sequence: [
      { shotType: '远景', purpose: '建立环境', duration: 4 },
      { shotType: '中景', purpose: '角色探索/环顾', duration: 3 },
      { shotType: '近景', purpose: '发现目标特写', duration: 3 },
      { shotType: '中景', purpose: '接近/互动', duration: 4 },
    ],
  },
};

// ============================================================================
// 八、回合制规则（社交/战斗互动的响应映射）
// 当 A 做 X，B 应做 Y —— 这是"思考"的关键推理
// ============================================================================

export const TURN_TAKING_RULES = [
  { trigger: 'wave',   response: 'nod',        note: 'A挥手致意→B点头回应' },
  { trigger: 'bow',    response: 'bow',        note: 'A鞠躬行礼→B回礼' },
  { trigger: 'nod',    response: 'nod',        note: 'A点头→B回以点头' },
  { trigger: 'cheer',  response: 'cheer',      note: 'A欢呼→B一起欢呼' },
  { trigger: 'point',  response: 'look_around',note: 'A指向→B顺着方向看' },
  { trigger: 'attack', response: 'dodge',      note: 'A攻击→B闪避' },
  { trigger: 'kick',   response: 'dodge',      note: 'A踢腿→B闪避' },
  { trigger: 'uppercut',response:'hit',        note: 'A上勾拳→B受击' },
  { trigger: 'cast',   response: 'dodge',      note: 'A施法→B闪避' },
  { trigger: 'hit',    response: 'backstep',   note: 'A受击→B后撤' },
  { trigger: 'dodge',  response: 'attack',     note: 'A闪避后→B追击' },
  { trigger: 'shrug',  response: 'nod',        note: 'A耸肩无奈→B点头理解' },
];

// ============================================================================
// 九、时间分配原则
// ============================================================================

export const TIMING_PRINCIPLES = {
  minShotDuration: 2.5,      // 最短镜头（秒）
  maxShotDuration: 8.0,      // 最长镜头（秒）
  defaultShotDuration: 4.0,  // 默认镜头时长
  walkSpeed: 2.0,            // 行走速度（格/秒）
  actionGap: 0.3,            // 动作间最小间隔（秒）
  transitionBlend: 0.22,     // 动作过渡混合时间（秒）
  fadeDuration: { in: 1.0, out: 1.5 }, // 淡入淡出时长
  pacing: {
    fast:    { avgShot: 3.0, note: '战斗/紧张场景，短镜头快节奏' },
    standard:{ avgShot: 4.5, note: '对话/叙事场景，标准节奏' },
    slow:    { avgShot: 6.0, note: '情感/氛围场景，长镜头慢节奏' },
    epic:    { avgShot: 7.5, note: '史诗/高潮场景，超长镜头' },
  },
};

// ============================================================================
// 十、镜头运动原则（何时用 orbit / move / fade）
// ============================================================================

export const CAMERA_PRINCIPLES = {
  orbit: {
    when: '中景/近景/特写/动作覆盖，需要展示角色立体感或环绕展示',
    angleByShot: { '中景': 30, '近景': 60, '特写': 90, '动作覆盖': 120, '全景': 0, '远景': 0, '过肩': 0 },
  },
  fade: {
    whenFirstShot: '场景首个镜头前淡入，交代时间流逝',
    whenLastShot:  '场景末尾镜头后淡出，收束情绪',
    inDuration: 1.0,
    outDuration: 1.5,
  },
  dolly: {
    when: '远景→中景的过渡，或聚焦特定角色时缓慢推进',
  },
  follow: {
    when: '角色移动时跟随，保持构图稳定',
  },
  crane: {
    when: '升降镜头：从低到高揭示场景全貌（大结局/开场）',
  },
};

// ============================================================================
// 十一、场景类型识别规则（扩展版，含情感/叙事功能）
// ============================================================================

export const SCENE_TYPE_RULES = [
  { type: 'greeting',    keywords: ['问候','打招呼','致意','鞠躬','挥手','寒暄','走近','见面','相遇','你好'], emotion: 'warm',    pacing: 'standard' },
  { type: 'conversation',keywords: ['交谈','对话','讨论','询问','告诉','说','问','聊','倾听','讲述'],       emotion: 'neutral', pacing: 'standard' },
  { type: 'celebration', keywords: ['庆祝','欢呼','胜利','喜悦','雀跃','喝彩','高兴','开心','成功'],        emotion: 'joy',     pacing: 'fast' },
  { type: 'fight',       keywords: ['战斗','攻击','打斗','交战','挥砍','闪避','对峙','出招','反击','防守'], emotion: 'tense',   pacing: 'fast' },
  { type: 'narrative',   keywords: ['发现','找到','出发','前往','到达','离开','穿越','探索'],              emotion: 'calm',    pacing: 'slow' },
  { type: 'explore',     keywords: ['环顾','张望','搜索','观察','注视','审视','打量'],                    emotion: 'curious', pacing: 'slow' },
  { type: 'farewell',    keywords: ['告别','离开','送别','再见','离去','分手','珍重'],                    emotion: 'bittersweet', pacing: 'slow' },
  { type: 'suspense',    keywords: ['等待','屏息','沉默','紧张','未知','阴影','危险'],                    emotion: 'tense',   pacing: 'slow' },
];

export default {
  ACTION_VOCABULARY,
  CAMERA_MOVE_VOCABULARY,
  SCENE_DETECTION_RULES,
  CONVERSION_PIPELINE,
  GROUNDED_FILTER_RULES,
  SHOT_SEQUENCING_RULES,
  TURN_TAKING_RULES,
  TIMING_PRINCIPLES,
  CAMERA_PRINCIPLES,
  SCENE_TYPE_RULES,
};