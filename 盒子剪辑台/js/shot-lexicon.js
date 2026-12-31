/**
 * shot-lexicon.js — 分镜技巧对照词典（第184轮 · 第十四段）
 *
 * ★ 权威源：`shot-reference.html` 的「69 镜头颗粒 · 标签对照表」+
 *   「工具语言可执行性追溯」+「汇流全景适用清单」。
 *   本文件把这三份 HTML 里「藏着的死数据」抽成可 import 的结构化词典，
 *   供 CLI「分镜→宏」转译时做「技巧对照」（情绪→景别、运镜→executor）。
 *
 * ★ 纯数据、零依赖：不 import three / 不碰 DOM，可被 Node 直接 require 做单测，
 *   也可被浏览器与 server.mjs 安全引用。
 *
 * ★ 为什么需要它（区别于已有的 SHOT_ALIAS 等「词 → key」表层对照词典）：
 *   现有词典只回答「中文词 → 哪个 key」（表层对照，第184轮 B/A 已做）。
 *   本词典额外回答两层深层语义（「技巧对照」）：
 *     1. 情绪/剧情标签：远景 → 建立场景·渺小·浩瀚（决定「什么剧情用什么景别」）
 *     2. 工具语言 executor：左摇 → orbit、推近 → moveTo、斜角 → setRoll（决定「运镜用哪个执行函数」）
 */

import { inferFunctionTag } from './converters/shot-arc-policy.mjs?v=202612292140';
import { ACTION_VOCABULARY } from './translation-rules.js?v=202612292140';

// ============================================================
// 一、69 镜头颗粒 · 标签对照表（key → 中文名/别名/情绪标签/动作语义）
// ============================================================

// 景别 15（shot）
export const SHOT_LEXICON = Object.freeze({
  EXTREME_WIDE:      { cn: '大远景', alias: ['大远景', '极远景', '远景全景', '建立远景'], emotion: ['建立场景', '渺小', '浩瀚', '史诗', '孤绝'] },
  WIDE:              { cn: '远景',   alias: ['远景', '全景', '全景镜头', '广景'], emotion: ['全身展示', '环境交代', '空间关系', '动作场面'] },
  MEDIUM_WIDE:       { cn: '中远景', alias: ['中远景', '中全景', '膝盖以上'], emotion: ['肢体动作', '手势展示', '走动交代'] },
  MEDIUM:            { cn: '中景',   alias: ['中景', '腰部以上', '腰上镜头'], emotion: ['对话', '日常', '中性距离', '平和', '松弛', '寻常'] },
  MEDIUM_CLOSE_UP:   { cn: '中近景', alias: ['中近景', '近景', '胸部以上', '半身近景'], emotion: ['表情反应', '情绪线索', '陈述', '温情', '关切'] },
  CLOSE_UP:          { cn: '特写',   alias: ['特写', '面部特写', '近景特写'], emotion: ['亲密', '内心世界', '紧张情绪', '思绪', '会心', '温存'] },
  CHEST_CLOSE:       { cn: '胸顶超近景', alias: ['胸顶超近景', '胸顶', '胸部特写', '胸顶特写'], emotion: ['情绪峰值', '贴身', '压迫', '告白', '眼神', '嘴唇', '汗珠', '细节侵入'] },
  EXTREME_CLOSE_UP:  { cn: '大特写', alias: ['大特写', '极特写', '局部特写'], emotion: ['细节象征', '焦虑', '侵入感', '超聚焦'] },
  OVER_SHOULDER:     { cn: '过肩镜头', alias: ['过肩镜头', '过肩', '肩上视角'], emotion: ['对峙', '视线交接', '关系交涉'] },
  // ★ 第86轮过肩拆分：近景档（肩头看胸上，真正反打）与全景档（肩头看全身+环境）。
  //   与 cinematic-grammar 的 SHOT_ALIAS 中文别名同词登记，两表词面一致（判据 P-86 钉）。
  OTS_CLOSE:         { cn: '过肩近景', alias: ['过肩近景', '过肩特写', '正反打'], emotion: ['对峙', '视线交接', '对话交锋', '亲密'] },
  OTS_WIDE:          { cn: '过肩全景', alias: ['过肩全景', '过肩全身', '过肩远景'], emotion: ['空间关系', '对峙', '环境交代'] },
  LOW_ANGLE:         { cn: '仰角',   alias: ['仰角', '仰拍', '低角度', '仰视角度'], emotion: ['权力', '支配', '英雄', '权威', '威慑'] },
  HIGH_ANGLE:        { cn: '俯角',   alias: ['俯角', '俯拍', '高角度', '俯视角度'], emotion: ['脆弱', '弱小', '挫败', '监视', '屈从'] },
  BIRD_EYE:          { cn: '鸟瞰',   alias: ['鸟瞰', '俯视全景', '俯瞰', '上帝视角'], emotion: ['全知', '图案', '迷宫', '棋盘'] },
  POV:               { cn: '主观视点', alias: ['主观视点', '主观视角', '视角镜头', '第一人称视角'], emotion: ['沉浸', '认同', '凝视', '主观'] },
  MACRO:             { cn: '微距景别', alias: ['微距景别', '微距', '极近特写', '放大特写'], emotion: ['纹理', '表面材质', '放大', '微观世界'] },
  PROFILE:           { cn: '侧面',   alias: ['侧面', '侧脸', '侧面角度'], emotion: ['剪影', '轮廓', '神秘莫测', '出神', '凝望'] },
  INSERT:            { cn: '插入镜头', alias: ['插入镜头', '插入', '物件插入'], emotion: ['线索', '道具', '物件细节', '信息镜头'] },
});

// 锚点（anchor）—— 第33轮工单E：15 语义 + 15 扩展 = 30，与 ANCHOR_GROUPS 同集
export const ANCHOR_LEXICON = Object.freeze({
  full:       { cn: '全身',   alias: ['全身', '整个人', '整个人物', '人形', '身影'], motion: ['全景身姿', '站立', '行走', '奔跑', '身法'] },
  upper:      { cn: '上半身', alias: ['上半身', '胸部', '躯干', '上身'], motion: ['挺胸', '含胸', '转体', '上肢'] },
  lower:      { cn: '下半身', alias: ['下半身', '腿部', '膝盖', '脚步', '踝部'], motion: ['迈步', '跨步', '屈膝', '下蹲', '步伐'] },
  head:       { cn: '头部',   alias: ['头部', '面部', '眼睛', '眼神', '嘴', '嘴唇', '鼻子', '眉毛', '表情', '脸庞'], motion: ['抬头', '低头', '回眸', '转头', '点头', '摇头'] },
  neck:       { cn: '颈部',   alias: ['颈部', '脖子', '喉咙'], motion: ['引颈', '缩脖', '吞咽', '颈动'] },
  shoulder:   { cn: '肩部',   alias: ['肩部', '双肩', '肩膀'], motion: ['耸肩', '塌肩', '撞肩'] },
  left_hand:  { cn: '左手',   alias: ['左手', '左拳', '左掌', '左手指'], motion: ['左握拳', '左抬手', '左伸掌', '左抓取'] },
  right_hand: { cn: '右手',   alias: ['右手', '右拳', '右掌', '右手指'], motion: ['右握拳', '右抬手', '右伸掌', '右抓取'] },
  left_arm:   { cn: '左臂',   alias: ['左臂', '左肘', '左胳膊'], motion: ['左挥臂', '左摆手', '左抱臂'] },
  right_arm:  { cn: '右臂',   alias: ['右臂', '右肘', '右胳膊'], motion: ['右挥臂', '右摆手', '右抱臂'] },
  left_leg:   { cn: '左腿',   alias: ['左腿', '左膝', '左脚', '左小腿'], motion: ['左迈腿', '左抬脚', '左跨步', '左踢腿'] },
  right_leg:  { cn: '右腿',   alias: ['右腿', '右膝', '右脚', '右小腿'], motion: ['右迈腿', '右抬脚', '右跨步', '右踢腿'] },
  hip:        { cn: '髋部',   alias: ['髋部', '腰部', '臀部', '骨盆'], motion: ['扭胯', '顶胯', '坐姿', '叉腰'] },
  hands:      { cn: '双手',   alias: ['双手', '手部', '两手指', '手掌'], motion: ['握拳', '双手合十', '鼓掌', '摊手', '搓手'] },
  feet:       { cn: '双脚',   alias: ['双脚', '脚部', '两脚', '足部'], motion: ['跺脚', '踮脚', '踏步', '站定', '落脚'] },
  // ★ 第33轮·工单E：补 15 个扩展锚点（与 cinematic-grammar.js ANCHOR_GROUPS 的 C5 扩展同集），
  //   消除「锚点词典 15 / 锚点表 30 / 预设 0」三层口径分裂。key 必须与 ANCHOR_GROUPS 全等。
  leftBigToe:    { cn: '左脚趾', alias: ['左脚趾', '左拇趾', '左趾'], motion: ['左趾抓地', '左踮趾'] },
  rightBigToe:   { cn: '右脚趾', alias: ['右脚趾', '右拇趾', '右趾'], motion: ['右趾抓地', '右踮趾'] },
  leftIndexTip:  { cn: '左手指尖', alias: ['左手指尖', '左指尖', '左指节'], motion: ['左指点', '左弹指'] },
  rightIndexTip: { cn: '右手指尖', alias: ['右手指尖', '右指尖', '右指节'], motion: ['右指点', '右弹指'] },
  chestplate:    { cn: '胸甲',   alias: ['胸甲', '护胸', '铠甲', '盔甲', '护甲'], motion: ['挺甲迎击', '甲胄受击'] },
  belt:          { cn: '腰带',   alias: ['腰带', '皮带', '腰封'], motion: ['束带', '按腰'] },
  leftSleeve:    { cn: '左袖',   alias: ['左袖', '左边衣袖'], motion: ['左拂袖', '左甩袖'] },
  rightSleeve:   { cn: '右袖',   alias: ['右袖', '右边衣袖'], motion: ['右拂袖', '右甩袖'] },
  skirtFront:    { cn: '裙前摆', alias: ['裙前摆', '前裙摆'], motion: ['裙摆前扬'] },
  skirtBack:     { cn: '裙后摆', alias: ['裙后摆', '后裙摆'], motion: ['裙摆后飘'] },
  skirtLeft:     { cn: '裙左摆', alias: ['裙左摆', '左裙摆'], motion: ['裙摆左旋'] },
  skirtRight:    { cn: '裙右摆', alias: ['裙右摆', '右裙摆'], motion: ['裙摆右旋'] },
  cape:          { cn: '披风',   alias: ['披风', '斗篷', '披风摆'], motion: ['披风猎猎', '披风飞扬'] },
  leftProp:      { cn: '左手道具', alias: ['左手道具', '左持武器', '左持'], motion: ['左持挥击', '左械出手'] },
  rightProp:     { cn: '右手道具', alias: ['右手道具', '右持武器', '右持'], motion: ['右持挥击', '右械出手'] },
});

// 运镜 20（rig）
export const RIG_LEXICON = Object.freeze({
  pan_left:     { cn: '左摇',   alias: ['左摇', '向左摇', '左向环视'], emotion: ['左向环视', '左向扫视', '左向揭示'] },
  pan_right:    { cn: '右摇',   alias: ['右摇', '向右摇', '右向环视'], emotion: ['右向环视', '右向扫视', '右向揭示'] },
  tilt_up:      { cn: '仰摇',   alias: ['仰摇', '上摇', '向上摇', '仰视升高'], emotion: ['仰视升高', '敬仰', '身量'] },
  tilt_down:    { cn: '俯摇',   alias: ['俯摇', '下摇', '向下摇', '俯视下移'], emotion: ['俯视下移', '地面细节', '贬抑'] },
  pedestal_up:  { cn: '上升',   alias: ['上升', '升移', '垂直上升', '整机升高'], emotion: ['高度揭示', '攀升', '揭障'] },
  pedestal_down:{ cn: '下降',   alias: ['下降', '降移', '垂直下降', '整机降低'], emotion: ['降低视角', '下沉', '沉降'] },
  truck_left:   { cn: '左移',   alias: ['左移', '左横移', '向左横移'], emotion: ['左侧平行跟随', '左侧横移', '左侧扫列'] },
  truck_right:  { cn: '右移',   alias: ['右移', '右横移', '向右横移'], emotion: ['右侧平行跟随', '右侧横移', '右侧扫列'] },
  dolly_in:     { cn: '推近',   alias: ['推近', '推镜', '推入', '向前推'], emotion: ['逼近', '聚焦强化', '领悟'] },
  dolly_out:    { cn: '拉远',   alias: ['拉远', '拉镜', '向后拉', '拉回'], emotion: ['抽离', '孤独', '收场', '释然', '落幕'] },
  zoom_in:      { cn: '变焦推', alias: ['变焦推', '放大变焦', '突然放大', '光学拉近'], emotion: ['突然放大', '抓取注意', '强调'] },
  zoom_out:     { cn: '变焦拉', alias: ['变焦拉', '缩小变焦', '光学后拉'], emotion: ['语境扩展', '暴露语境', '揭示范围'] },
  arc:          { cn: '弧线环绕', alias: ['弧线环绕', '环绕', '轨道环绕', '三百六十度环绕'], emotion: ['英雄环绕', '浪漫', '展示', '留恋', '留连'] },
  spiral_up:    { cn: '螺旋升', alias: ['螺旋升', '螺旋上升', '涡旋上升'], emotion: ['涡旋上升', '梦境上升', '超升'] },
  dolly_zoom:   { cn: '希区柯克', alias: ['希区柯克', '滑动变焦', '眩晕变焦', '推拉变焦'], emotion: ['眩晕', '迷失方向', '顿悟震惊', '恐惧', '心理转变'] },
  whip_pan:     { cn: '甩摇',   alias: ['甩摇', '甩镜', '快速横摇', '急摇'], emotion: ['快速转场', '混乱', '能量爆发'] },
  rack_focus:   { cn: '移焦',   alias: ['移焦', '变焦点', '焦点转移', '拉焦点'], emotion: ['注意转移', '焦点揭示', '恍然大悟'] },
  crane_up:     { cn: '升机',   alias: ['升机', '摇臂升起', '吊臂上升', '大幅升机', '升镜头'], emotion: ['宏大揭示', '告别', '高飞', '升腾', '辽阔'] }, // ★ 第253轮 L2：补 alias「升镜头」= shot-system.js CAMERA_MOVES.CRANE_UP.name（此前权威表 name 反查不到 ⇒ 升镜语义丢失）
  reveal:       { cn: '揭示',   alias: ['揭示', '揭幕', '前景掠过', '展现全景'], emotion: ['前景掠过', '期待', '露出', '惊喜', '焕然'] },
  dutch_tilt:   { cn: '斜角',   alias: ['斜角', '荷兰角', '倾斜构图', '斜向镜头'], emotion: ['不安定', '不安', '倾斜迷失', '错乱'] },
});

// 器械 8（support）
export const SUPPORT_LEXICON = Object.freeze({
  locked_off: { cn: '固定机位', alias: ['固定机位', '锁死机位', '静止机位', '三脚架固定'], emotion: ['正式', '客观', '观察性', '克制', '冷峻'] },
  handheld:   { cn: '手持',   alias: ['手持', '肩扛', '手持感', '手执拍摄'], emotion: ['晃动', '纪实', '粗粝', '紧迫', '贴身'] },
  slider:     { cn: '滑轨',   alias: ['滑轨', '轨道平移', '滑动拍摄'], emotion: ['平滑滑动', '视差', '滑行', '精准'] },
  dolly:      { cn: '推轨',   alias: ['推轨', '轨道车', '轨道推进', '轨道拍摄'], emotion: ['稳定推进', '跟随轨道', '纵深移动'] },
  crane:      { cn: '升降机', alias: ['升降机', '摇臂', '吊臂', '吊车机位'], emotion: ['垂直升降', '大场面', '扫掠'] },
  drone:      { cn: '无人机', alias: ['无人机', '航拍', '空中拍摄', '飞行拍摄'], emotion: ['飞越', '高空', '自由'] },
  gimbal:     { cn: '稳定器', alias: ['稳定器', '斯坦尼康', '平衡器'], emotion: ['流畅', '漂浮', '顺滑', '轻盈', '丝滑'] },
  fpv:        { cn: '第一视角', alias: ['第一视角', '穿越机', '贴身视角', '主观飞行'], emotion: ['俯冲', '高速', '肾上腺素', '追逐'] },
});

// 焦段 5（lens）
export const LENS_LEXICON = Object.freeze({
  wide_spatial:         { cn: '广角空间', alias: ['广角空间', '广角镜头', '空间感广角'], emotion: ['扩展纵深', '沉浸空间', '畸变', '开阔空间'] },
  natural_35mm:         { cn: '自然35mm', alias: ['自然35mm', '标准焦', '自然视角'], emotion: ['人眼视角', '真实', '纪实视角', '平实', '质朴'] },
  portrait_compression: { cn: '长焦压缩', alias: ['长焦压缩', '人像压缩', '肖像压缩'], emotion: ['背景虚化', '扁平化', '美化'] },
  macro_detail:         { cn: '微距细节', alias: ['微距细节', '材质微距', '近焦细节'], emotion: ['纹理细节', '极近距离'] },
  telephoto:            { cn: '远摄',   alias: ['远摄', '长焦镜头', '远距镜头'], emotion: ['偷窥', '远距监视', '狙击', '不可及'] },
});

// 主体关系 6（relation）
export const RELATION_LEXICON = Object.freeze({
  follows:   { cn: '跟随',   alias: ['跟随', '尾随', '镜头跟随', '跟拍主体'], emotion: ['背后', '尾随', '第三人称', '追随'] },
  leads:     { cn: '引导',   alias: ['引导', '领着', '镜头引导', '倒退引领'], emotion: ['前方', '面向', '引导前行', '迎面'] },
  discovers: { cn: '发现',   alias: ['发现', '共同发现', '由远及近', '探索主体'], emotion: ['揭晓', '共同揭示', '好奇', '探索'] },
  holds:     { cn: '静止守候', alias: ['静止守候', '守候', '等主体', '机位守候'], emotion: ['稳住', '停留', '耐心', '见证', '陪伴', '静候'] },
  observes:  { cn: '旁观',   alias: ['旁观', '客观旁观', '纪录旁观', '旁观视角'], emotion: ['旁观', '疏离', '注视', '外部视角'] },
  blocks:    { cn: '前景遮挡', alias: ['前景遮挡', '遮挡', '窥视', '前景窥视'], emotion: ['遮蔽', '窥孔', '隐藏', '偷看'] },
});

// ============================================================
// 二、工具语言可执行性追溯（key → executor + 落地状态 + 执行说明）
// ============================================================

// 器械 → 执行器
export const SUPPORT_EXECUTOR = Object.freeze({
  locked_off: { exec: 'stop',        ok: true,  note: '锁死不动：对白/字幕锚点，画面绝对稳定' },
  handheld:   { exec: 'setShake',    ok: true,  note: '每帧高频抖动（真实 shake 通道）' },
  slider:     { exec: 'moveTo',      ok: true,  note: '直线平滑平移' },
  dolly:      { exec: 'moveTo',      ok: true,  note: '轨道推进/后拉' },
  crane:      { exec: 'moveTo',      ok: true,  note: '垂直大幅升降' },
  drone:      { exec: 'moveTo',      ok: true,  note: '高空俯瞰' },
  gimbal:     { exec: 'moveTo',      ok: true,  note: '超平滑跟随' },
  fpv:        { exec: 'follow',      ok: true,  note: '贴身跟随主观视角' },
});

// 运镜 → 执行器
export const RIG_EXECUTOR = Object.freeze({
  pan_left:     { exec: 'orbit',           ok: true, note: '绕主体水平左转' },
  pan_right:    { exec: 'orbit',           ok: true, note: '绕主体水平右转' },
  tilt_up:      { exec: 'moveTo',          ok: true, note: '垂直上摇' },
  tilt_down:    { exec: 'moveTo',          ok: true, note: '垂直下摇' },
  pedestal_up:  { exec: 'moveTo',          ok: true, note: '整机垂直上升' },
  pedestal_down:{ exec: 'moveTo',          ok: true, note: '整机垂直下降' },
  truck_left:   { exec: 'moveTo',          ok: true, note: '整机水平左移' },
  truck_right:  { exec: 'moveTo',          ok: true, note: '整机水平右移' },
  dolly_in:     { exec: 'moveTo',          ok: true, note: '向前推近' },
  dolly_out:    { exec: 'moveTo',          ok: true, note: '向后拉远' },
  zoom_in:      { exec: 'quickTransition', ok: true, note: '收窄 FOV（光学推近）' },
  zoom_out:     { exec: 'quickTransition', ok: true, note: '放宽 FOV（光学拉远）' },
  arc:          { exec: 'orbit',           ok: true, note: '绕主体弧线环绕' },
  spiral_up:    { exec: 'spiral',          ok: true, note: '螺旋上升环绕' },
  dolly_zoom:   { exec: 'quickTransition', ok: true, note: '推近+FOV 收窄，背景剧变' },
  whip_pan:     { exec: 'orbit',           ok: true, note: '极快横摇转场' },
  rack_focus:   { exec: 'quickTransition', ok: false, note: '用 FOV 变化表达注意力转移（体素引擎无后处理景深，语义近似）' },
  crane_up:     { exec: 'moveTo',          ok: true, note: '升降机大幅上升' },
  reveal:       { exec: 'moveTo',          ok: true, note: '拉远升高揭示环境' },
  dutch_tilt:   { exec: 'setRoll',         ok: true, note: '绕视线轴翻滚（真实 roll 通道）' },
});

// 其余维度 → 执行通道
export const DIMENSION_EXECUTOR = Object.freeze({
  shot:     { exec: 'hardCut / moveTo(resolveShotPose)', note: '景别距离 + 高度偏移 → 真实机位' },
  anchor:   { exec: 'anchor（取景锚点）', note: 'ANCHOR_GROUPS 语义锚点 → 部位坐标' },
  lens:     { exec: 'fov = {78 / 55 / 34 / 22 / 28}', note: '真实落地 camera.fov' },
  relation: { exec: 'applyRelationToPose', note: 'strategy + 距离倍率 → 取景距离/方位' },
});

// ============================================================
// 三、汇流全景适用清单（双角色近距离 → 群体全景）
// ============================================================

export const CONVERGE_SHOTS = Object.freeze(['EXTREME_WIDE', 'WIDE', 'MEDIUM_WIDE', 'BIRD_EYE', 'HIGH_ANGLE']);
export const CONVERGE_RIGS = Object.freeze(['dolly_out', 'zoom_out', 'crane_up', 'reveal', 'arc', 'spiral_up', 'tilt_down', 'pan_left', 'pan_right']);
export const CONVERGE_SUPPORTS = Object.freeze(['drone', 'crane', 'gimbal']);
export const CONVERGE_LENS = Object.freeze(['wide_spatial']);
export const CONVERGE_RELATIONS = Object.freeze(['observes', 'discovers']);

// ============================================================
// 四、查询函数（纯函数，零依赖）
// ============================================================

/** 按 key 查 69 项颗粒的完整词典条目 */
export function lookupLexicon(key) {
  if (!key) return null;
  return SHOT_LEXICON[key] || ANCHOR_LEXICON[key] || RIG_LEXICON[key]
    || SUPPORT_LEXICON[key] || LENS_LEXICON[key] || RELATION_LEXICON[key] || null;
}

/** 按 key 查执行器 */
export function lookupExecutor(key) {
  if (!key) return null;
  return SUPPORT_EXECUTOR[key] || RIG_EXECUTOR[key] || null;
}

/** 按「情绪/剧情词」反查景别 key（技巧对照：什么剧情用什么景别） */
export function matchShotByEmotion(emotionText) {
  if (!emotionText) return null;
  for (const [key, entry] of Object.entries(SHOT_LEXICON)) {
    for (const emo of entry.emotion) {
      if (emotionText.includes(emo)) return key;
    }
  }
  return null;
}

/**
 * 按「运镜词」反查 rig key（RIG_LEXICON 词池 = 权威登记域：情绪标签 + 别名 + 中文名）
 *
 * ★ 第275轮 L2map · 匹配纪律 =「长词优先」（最长命中者胜）：
 *   RIG_LEXICON 词池存在跨键包含关系（「吊臂上升」⊃「上升」、「宏大揭示」⊃「揭示」），
 *   旧版「先到先得」按对象键序返回 ⇒「吊臂上升」被 pedestal_up 的短词「上升」抢走
 *   —— 词典把它登记在 crane_up 名下，查询却背离登记 = 词表内部两处错配。
 *   现改为：收集全部命中词取最长者；同长时别名先于情绪、再按登记序（确定性）。
 *   ⇒ 每个词恒解析回它登记归属的键（词归其主），MOVE_TYPE 与词级两层一致。
 */
/**
 * ★ 第68轮（02号工单）：显式运镜词定位——只认 RIG_LEXICON 的**别名层**。
 *   为什么不复用 matchRigByText：它还扫情绪标签层，而情绪词会把叙事句误判成运镜意图
 *   （取证：对峙=OVER_SHOULDER.emotion、告别=crane_up.emotion、孤独/收场/落幕=dolly_out.emotion，
 *   基线故事「A和B在平原上对峙」「A挥手告别」都会误命中 ⇒ 接管会改动没写运镜的故事，
 *   违反工单 §6-3「用户没写运镜的故事逐字节一致」）。工单 §3 第一条口径：运镜词必须是
 *   显式词，别名表是权威登记域；情绪层留给规划器节拍，不参与接管。
 * 返回 { key, word }（最长别名优先；同长按登记序取先），未命中返回 null。
 */
export function matchRigAliasInText(text) {
  const t = String(text || '');
  if (!t) return null;
  let best = null;
  for (const [key, entry] of Object.entries(RIG_LEXICON)) {
    for (const a of entry.alias) {
      if (!t.includes(a)) continue;
      if (!best || a.length > best.word.length) best = { key, word: a };
    }
  }
  return best;
}

// ★ 第69轮：显式无运镜词表（单一真源）。此前 2→3 层在 translation-agent 内部私有一份
// NO_MOVE_WORDS，1→2 层没有对应判定 ⇒ 用户写「镜头固定不动」产物反而给「推镜头」
// （实测固定机位/固定不动/静止不动/机位不动/锁死机位 5/5 语义反转）。同一概念一张表：
// 两边共用这一份，不许另写。成员来源：2→3 原私有词表 4 词 + SUPPORT_LEXICON.locked_off
// 别名中的机位类静止词 2 词（都自带「机位」主体词约束）。「锁死」单字不收——
// 「锁死在房间里」这类句子会误命中。
export const NO_MOVE_WORDS = Object.freeze(['固定机位', '锁死机位', '静止机位', '固定', '静止', '不动']);

// ★ 第69轮：轨迹槽「显式不动」的取值。真源是 SUPPORT_LEXICON.locked_off 的中文名，
//   此处派生，不许写字面第二份。
export const NO_MOVE_TRAJECTORY_CN = SUPPORT_LEXICON.locked_off.cn;

// ★ 第69轮：显式无运镜意图检测。命中约束：词本身含「机位」，或词前 3 字内出现
//   主体词（镜头/机位/画面/摄影机/拍摄）。没有这个约束，「他一动不动」「他站住不动」
//   （人物动作描述）会被误判成机位静止。返回 { word }（命中词，取最长），不命中 null。
export function matchNoMoveIntentInText(text) {
  const t = String(text || '');
  if (!t) return null;
  const SUBJECT_RE = /(镜头|机位|画面|摄影机|拍摄)/;
  let best = null;
  for (const w of NO_MOVE_WORDS) {
    let i = t.indexOf(w);
    while (i >= 0) {
      const front = t.slice(Math.max(0, i - 3), i);
      if ((w.includes('机位') || SUBJECT_RE.test(front)) && (!best || w.length > best.word.length)) {
        best = { word: w };
      }
      i = t.indexOf(w, i + 1);
    }
  }
  return best;
}

export function matchRigByText(text) {
  if (!text) return null;
  let best = null;
  const consider = (key, w, isAlias) => {
    if (!text.includes(w)) return;
    if (!best || w.length > best.len || (w.length === best.len && isAlias && !best.isAlias)) {
      best = { key, len: w.length, isAlias };
    }
  };
  // 别名层（登记序）
  for (const [key, entry] of Object.entries(RIG_LEXICON)) {
    for (const a of entry.alias) consider(key, a, true);
  }
  // 情绪标签层（登记序；同长不覆盖别名）
  for (const [key, entry] of Object.entries(RIG_LEXICON)) {
    for (const emo of entry.emotion) consider(key, emo, false);
  }
  return best ? best.key : null;
}

/**
 * 第275轮 L2map · 词池未收录词形补充层（RIG_SUPPLEMENT_PATTERNS）
 * ─────────────────────────────────────────────────────────────────────────────
 * 单一事实源分工（禁止再造第二张「词 → rig key」对照表）：
 *   · 权威登记域 = RIG_LEXICON 词池（上方 matchRigByText，长词优先）——中文运镜词以它为准；
 *   · 本层只补「词池未收录的词形」：英文术语 + 未登记中文俗称（升降机/揭开/放大/缩小/弧线/螺旋）。
 * 来源：原 `cinematic-grammar.js` CAMERA_RIG_LEXICON 独立正则表（第275轮两表错配根治时收编，
 *       那张表已删除；matchCameraRigFromText 现在**调用** matchRigKey，不再各写一份）。
 * 收编时的三条削减（均属错配根因修复，不是往 alias 加词的表面修正）：
 *   ① 过宽裸字「升」「降」删除 —— 正则 `/升|上升/` 是「升镜头/升机/升腾/仰视升高」
 *      被 pedestal_up 抢走的冲突源（P268 实测键冲突 10 处全由它与顺序 bug 造成）；
 *      词池已登记「上升/下降」等确切词形，裸字歧义词不再兜底（未命中交 warn）。
 *   ② `crane\s+up` 只在 crane_up 条目登记一次（原表在 pedestal_up 条目重复登记）。
 *   ③ `crane\s+down` 删除 —— CRANE_DOWN 无 rig 键（MOVE_TYPE_TO_EXPR 缺口①），
 *      pedestal_down 是「整机垂直下降」，与吊臂下降不同物，不许混用（第252轮设计规格）。
 * 匹配纪律：词池优先（matchRigByText 命中即返回），本层仅在词池未命中时兜底（first-match，
 * 特化词前置顺序纪律与原 CAMERA_RIG_LEXICON 一致）。
 */
export const RIG_SUPPLEMENT_PATTERNS = Object.freeze([
  // —— 特化词前置（「升降机」含「升」类字，须先于通用词条判定）——
  { pattern: /whip\s+pan|swish\s+pan/i, anchor: 'whip_pan' },
  { pattern: /rack\s+focus|focus\s+pull/i, anchor: 'rack_focus' },
  { pattern: /升降机|摇臂|吊臂|crane\s+up|jib\s+up/i, anchor: 'crane_up' },
  { pattern: /揭开|reveal\s+shot|revealing/i, anchor: 'reveal' },
  { pattern: /dutch\s+angle|dutch\s+tilt/i, anchor: 'dutch_tilt' },
  { pattern: /pan[s]?\s+left/i, anchor: 'pan_left' },
  { pattern: /pan[s]?\s+right/i, anchor: 'pan_right' },
  { pattern: /tilt\s+up/i, anchor: 'tilt_up' },
  { pattern: /tilt\s+down/i, anchor: 'tilt_down' },
  { pattern: /pedestal\s+up/i, anchor: 'pedestal_up' },
  { pattern: /pedestal\s+down/i, anchor: 'pedestal_down' },
  { pattern: /truck\s+left/i, anchor: 'truck_left' },
  { pattern: /truck\s+right/i, anchor: 'truck_right' },
  { pattern: /dolly\s+in|push\s+in/i, anchor: 'dolly_in' },
  { pattern: /dolly\s+out|pull\s+out/i, anchor: 'dolly_out' },
  { pattern: /放大|zoom\s+in/i, anchor: 'zoom_in' },
  { pattern: /缩小|zoom\s+out/i, anchor: 'zoom_out' },
  { pattern: /弧线|360|arc/i, anchor: 'arc' },
  { pattern: /螺旋|spiral/i, anchor: 'spiral_up' },
  { pattern: /zolly|dolly\s+zoom|vertigo/i, anchor: 'dolly_zoom' },
]);

/** 补充层匹配（first-match；只由 matchRigKey 在词池未命中时调用） */
export function matchRigSupplement(text) {
  if (!text) return null;
  for (const e of RIG_SUPPLEMENT_PATTERNS) {
    if (e.pattern.test(text)) return e.anchor;
  }
  return null;
}

/**
 * 运镜词 → rig key 统一查询入口：词池优先，补充层兜底。
 * 词 → key 的映射数据全在本文件（RIG_LEXICON + RIG_SUPPLEMENT_PATTERNS），
 * 查询纪律只写一次（matchRigByText 长词优先 + 补充层 first-match）；
 * 表B（cinematic-grammar.js matchCameraRigFromText）对它是**引用**，不许再写第二份。
 */
export function matchRigKey(text) {
  return matchRigByText(text) ?? matchRigSupplement(text);
}

/**
 * 第253轮 L2 · MOVE_TYPE → 执行表达 权威映射表（唯一一张，禁止再造第二张）
 * ─────────────────────────────────────────────────────────────────────────────
 * 上游：`js/shot-system.js` 的 `CAMERA_MOVES`（14 项，每项带 `type` / `direction`）。
 *       它是全项目唯一权威源；此前 `js/translation-agent.js` 的 `MOVE_MAP` 是它的
 *       **降级手抄副本**（只抄了一个中文字符串，丢了 type 与 direction），
 *       造成「上游给 PAN_LEFT、下游查不到键直接回落固定机位」的静默丢失。
 * 下游：`RIG_LEXICON`（rig 通道）/ follow 通道 / support 通道。
 *
 * 通道三分依据 = `CAMERA_MOVES[k].type`：
 *   rig     → `rig rig=<key>`（20 种运镜，RIG_EXECUTOR 全覆盖）
 *   follow  → `follow target=A offset=...`（第三人称跟随，**不是 rig**）
 *   support → 后缀 `support=<key>`（运动质感，**不是 rig**）
 *
 * ★ 两个已确认真缺口（不是「表达形式的必然结果」，**不许用兜底掩盖**）：
 *   ① CRANE_DOWN 的 rig=null  ⇒ `RIG_MOVES_20` 无 `crane_down` 键（全仓零命中）。
 *      `pedestal_down` 是「整机垂直下降」，与 Crane Down（吊臂下降）不同物，不许混用。
 *   ② ORBIT_CCW 标 dir='ccw' 但 `arc` 执行层写死 `angleDelta: Math.PI*2`（正向一整圈）
 *      ⇒ cw 与 ccw 产出**完全相同**。修法：给 arc 加方向参数，或新增 arc_ccw。
 */
export const MOVE_TYPE_TO_EXPR = Object.freeze({
  DOLLY_IN:   { channel: 'rig',     rig: 'dolly_in' },
  DOLLY_OUT:  { channel: 'rig',     rig: 'dolly_out' },
  CRANE_UP:   { channel: 'rig',     rig: 'crane_up' },
  CRANE_DOWN: { channel: 'rig',     rig: null },            // ★ 缺口①：RIG_MOVES_20 无 crane_down
  TRACKING:   { channel: 'follow' },                        // type=follow，非 rig
  PAN_LEFT:   { channel: 'rig',     rig: 'pan_left' },
  PAN_RIGHT:  { channel: 'rig',     rig: 'pan_right' },
  TILT_UP:    { channel: 'rig',     rig: 'tilt_up' },
  TILT_DOWN:  { channel: 'rig',     rig: 'tilt_down' },
  ORBIT_CW:   { channel: 'rig',     rig: 'arc', dir: 'cw' },
  ORBIT_CCW:  { channel: 'rig',     rig: 'arc', dir: 'ccw' }, // ★ 缺口②：arc 无方向参数
  HANDHELD:   { channel: 'support', support: 'handheld' },  // type=shake，非 rig
  ZOOM_IN:    { channel: 'rig',     rig: 'zoom_in' },
  ZOOM_OUT:   { channel: 'rig',     rig: 'zoom_out' },
});

/**
 * 非 rig 通道 MOVE_TYPE 的**权威中文词集**。
 * 基源 = `CAMERA_MOVES[k].name`；同义词是**已真实出现过的用词**（非我发明的例子）：
 *   「跟随」「跟移」——`translation-agent.js` includes 分支与 MOVE_MAP 旧值在用的词；
 *   「跟拍」——`Q231-engine-baseline.mjs` 用例里的真实输入「快速跟拍」。
 * 未命中即返回 null，由调用方 warn 留痕 —— 不允许静默丢弃。
 */
export const MOVE_NONRIG_ALIAS = Object.freeze({
  TRACKING: ['跟踪镜头', '跟随', '跟移', '跟拍'],
  HANDHELD: ['手持感', '手持', '晃动'],
});

/**
 * 第253轮 L2 · 运镜词 → 执行表达（**单一权威入口**）
 *
 * 取代 `translation-agent.js` 里三段散判：
 *   `matchRigByText(text)` → `includes('跟随') || includes('跟移')` → `includes('摇')||...`
 * 后两段是「例子当方法论」：拿两个碰巧对的词做 if-else，与权威表 name 脱节
 * （实测 `CAMERA_MOVES.TRACKING.name='跟踪镜头'` 既不含「跟随」也不含「跟移」⇒ 分支成死代码或补丁）。
 *
 * 返回：
 *   { channel:'rig', rig:<key>, moveType }         → rig 运镜
 *   { channel:'follow', moveType }                 → 第三人称跟随
 *   { channel:'support', support:<key>, moveType } → 运动质感
 *   null                                          → 未命中（调用方必须 warn）
 */
export function resolveMoveExpression(text) {
  if (!text) return null;
  // ① rig 通道：RIG_LEXICON 全 alias + 情绪标签（既有权威实现，语义不变）
  const rigKey = matchRigByText(text);
  if (rigKey) return { channel: 'rig', rig: rigKey, moveType: rigKey };
  // ② 非 rig 通道：MOVE_NONRIG_ALIAS 权威词集（长词优先，避免「跟」类短词抢先）
  for (const [mt, words] of Object.entries(MOVE_NONRIG_ALIAS)) {
    for (const w of words) {
      if (text.includes(w)) return { ...MOVE_TYPE_TO_EXPR[mt], moveType: mt };
    }
  }
  return null;
}

/** 判断某 key 是否可用于汇流全景 */
export function isConvergeApplicable(key) {
  return CONVERGE_SHOTS.includes(key) || CONVERGE_RIGS.includes(key)
    || CONVERGE_SUPPORTS.includes(key) || CONVERGE_LENS.includes(key) || CONVERGE_RELATIONS.includes(key);
}

// ============================================================
// 动作语义 → 取景（第38轮 · 工单 L3）
// ============================================================
/**
 * `ACTION_FRAMING` —— 「角色做什么」决定「镜头看多大」。
 *
 * ★ 为什么需要它：景别原先只由**情绪强度**和一条中文正则 `fullBody` 决定
 *   （`cinematic-analyzer._phaseAlignedCameraPlan`）。实测两个反例：
 *   ① 情绪 CLIMAX（intensity 1.2 ≥ 0.9）排在全身动作判定**之前** ⇒ 整场打斗 6 个连排特写，
 *      拳脚全丢（「看不懂在打什么」）；
 *   ② 单镜头故事被结构位（首镜=建立）独占 ⇒ 「鞠躬」「指向」「上勾拳」三句不同的话
 *      产出**完全相同**的 4 秒远景。
 *   情绪是**强度**，动作是**对象**；强度不能决定"拍什么"，只能决定"靠多近"。
 *
 * ★ 闭合纪律（判据 `_probe_shot_priority.mjs` 逐条断言，不得举例式登记）：
 *   ① key ⊆ `ACTION_LEXICON` 的 type 集（`matchActionFromText` 的返回域，80 个）
 *   ② anchor ∈ `ANCHOR_GROUPS`（30 个）
 *   ③ shot ∈ `SHOT_LEXICON`（15 个）
 *   ④ 同组动作的景别必须落在同一「景别族」（头面系不得登记成远景）
 *
 * ★ anchor 列本单**不参与渲染**（`锚点=` 仍由显式取景指令独占），它有两个用途：
 *   ① 记录"为什么是这个景别"的依据；② 供判据断言「头面系动作不得配远景」。
 *
 * ★ 不登记 = 不干预：`talk` `face` `stop` `idle` `remove` `pose` 与 50 余个武器招式
 *   （`draw_sword` / `flower_thrust` …）走情绪/结构/默认，保持既有语法不变。
 */
export const ACTION_FRAMING = Object.freeze({
  // —— 位移（下肢迈步决定取景）——
  walk:               { anchor: 'lower',    shot: 'MEDIUM_WIDE' },
  run:                { anchor: 'lower',    shot: 'MEDIUM_WIDE' },
  jump:               { anchor: 'full',     shot: 'MEDIUM_WIDE' },

  // —— 躯干（弯腰/落座/起立的身段在中段）——
  bow:                { anchor: 'upper',    shot: 'MEDIUM_WIDE' },
  sit:                { anchor: 'upper',    shot: 'MEDIUM_WIDE' },
  stand:              { anchor: 'upper',    shot: 'MEDIUM_WIDE' },
  stretch:            { anchor: 'full',     shot: 'MEDIUM_WIDE' },
  cheer:              { anchor: 'upper',    shot: 'MEDIUM_WIDE' },

  // —— 上肢（手势要带出方向/对象）——
  wave:               { anchor: 'hands',    shot: 'MEDIUM_WIDE' },
  point:              { anchor: 'hands',    shot: 'MEDIUM_WIDE' },
  slam_desk:          { anchor: 'hands',    shot: 'MEDIUM_CLOSE_UP' },
  pump_fist:          { anchor: 'hands',    shot: 'MEDIUM_CLOSE_UP' },
  raise_fist_half:    { anchor: 'hands',    shot: 'MEDIUM_CLOSE_UP' },

  // —— 头面（表情反应，中近景起）——
  nod:                { anchor: 'head',     shot: 'MEDIUM_CLOSE_UP' },
  shake_head:         { anchor: 'head',     shot: 'MEDIUM_CLOSE_UP' },
  look_around:        { anchor: 'head',     shot: 'MEDIUM_CLOSE_UP' },
  look_at:            { anchor: 'head',     shot: 'MEDIUM_CLOSE_UP' },
  shrug:              { anchor: 'shoulder', shot: 'MEDIUM_CLOSE_UP' },
  throw_head_back_yell:{ anchor: 'head',    shot: 'MEDIUM_CLOSE_UP' },

  // —— 战斗（攻防要看清全身到中景，不能用特写糊掉身体）——
  attack:             { anchor: 'hands',    shot: 'MEDIUM' },
  uppercut:           { anchor: 'hands',    shot: 'MEDIUM' },
  combo:              { anchor: 'hands',    shot: 'MEDIUM' },
  cast:               { anchor: 'hands',    shot: 'MEDIUM' },
  kick:               { anchor: 'lower',    shot: 'MEDIUM' },
  dodge:              { anchor: 'full',     shot: 'MEDIUM' },
  backstep:           { anchor: 'full',     shot: 'MEDIUM' },
  hit:                { anchor: 'full',     shot: 'MEDIUM' },
  stagger:            { anchor: 'full',     shot: 'MEDIUM' },
});

// R7-D：80 键取景族（由动作词表 category 派生，不新增第二张手工表）。
//   ACTION_FRAMING 里显式登记的仍是覆盖项；未登记的动作先按族落到合理基础景别，
//   不再掉到层 8 默认过肩。talk/face/stop/idle/remove/pose 不进动作取景，交给
//   对话层/情绪层（半身状态不是「动作节拍」）。
const ACTION_CATEGORY_MAP = new Map((ACTION_VOCABULARY || []).map(a => [a.id, a.category]));
export const FRAMING_FAMILY_BY_CATEGORY = Object.freeze({
  motion: 'MEDIUM_WIDE',
  social: 'MEDIUM_WIDE',
  idle: 'MEDIUM_WIDE',
  combat: 'MEDIUM',
  emotion: 'MEDIUM_CLOSE_UP',
});
const NON_FRAMED_ACTIONS = new Set(['talk', 'face', 'stop', 'idle', 'remove', 'pose']);
export function resolveActionFraming(actionType) {
  if (!actionType) return null;
  if (Object.hasOwn(ACTION_FRAMING, actionType)) return ACTION_FRAMING[actionType];
  if (NON_FRAMED_ACTIONS.has(actionType)) return null;
  const cat = ACTION_CATEGORY_MAP.get(actionType);
  const shot = cat ? FRAMING_FAMILY_BY_CATEGORY[cat] : null;
  return shot ? { anchor: 'full', shot } : null;
}

/**
 * 首镜特例：位移类动作不抢建立镜头。
 * 理由：建立镜头的职能是「交代空间」，位移本身就是空间信息的载体；
 * 若首镜因 walk 被压到中远景，整片的方位感就没了。
 * 其余动作（鞠躬/点头/上勾拳…）首镜直接按动作取景 —— 开场就是动作的故事没有空间可交代。
 */
export const DISPLACEMENT_BEATS = Object.freeze(new Set(['walk', 'run']));

/**
 * 战斗节拍（第77轮新增）。
 * 用途：对话段内，战斗动作不许被过肩压掉。理由：过肩是「两人交谈」的语法，
 * 打斗要看清招式与冲击，换成过肩会丢掉攻击方向与命中点。
 * 取值来自 ACTION_FRAMING 的战斗组（attack / uppercut / combo / cast / kick /
 * dodge / backstep / hit / stagger）。
 */
export const FIGHT_BEATS = Object.freeze(new Set([
  'attack', 'uppercut', 'combo', 'cast', 'kick', 'dodge', 'backstep', 'hit', 'stagger',
]));

/** 景别「多大」的序（用于断言"情绪只能推近、不能拉远"）。OVER_SHOULDER 按中景计（距离 2.6 ≈ 中景）。 */
export const SHOT_SIZE_RANK = Object.freeze({
  EXTREME_WIDE: 0, WIDE: 1, MEDIUM_WIDE: 2, MEDIUM: 3, OVER_SHOULDER: 3,
  // ★ 第86轮：过肩近景按胸上构图计（同中近景档）；过肩全景同过肩/中景档
  OTS_CLOSE: 4, OTS_WIDE: 3,
  MEDIUM_CLOSE_UP: 4, CLOSE_UP: 5, CHEST_CLOSE: 5, EXTREME_CLOSE_UP: 6,
});

/** 取景大小排名；未知景别返回 null（调用方必须自己判空，不得默认成中景） */
export function shotSizeRank(key) {
  return Object.hasOwn(SHOT_SIZE_RANK, key) ? SHOT_SIZE_RANK[key] : null;
}

/** 情绪峰值闸门：与 `_phaseAlignedCameraPlan` 历史上用的 0.9 同值（CLIMAX 1.2 / VICTORY 1.0 / EMOTIONAL_PEAK 0.9 过闸） */
export const EMOTION_PEAK_INTENSITY = 0.9;

// ============================================================
// 句子类型词典（第40轮）
// ============================================================
//
// 解决什么：句子驱动编舞（第39轮）做到「一句一镜、desc=原句」之后，
//   **景别仍与句子语义无关** —— 环境句、群像句、微表情句全部落同一种景别。
//   改前实测 13 类输入 24 镜里 22 镜中景：「夜很黑，风很冷」（该远景的空间）
//   与「他握紧拳头」（该特写的细节）同景别同距离。
//
// 为什么必须另起一表（而不是复用现成的）：
//   · `EMOTION_BEATS` 只回答「有没有情绪词」——「握紧拳头」没有，于是拿不到任何线索；
//   · `ACTION_LEXICON` 只回答「有没有可编排的动作」——环境句/群像句压根没有动作；
//   · `ANCHOR_GROUPS` 只回答「镜头对准身上哪儿」——不回答「这句整体是环境还是人」；
//   · `SHOT_LEXICON.emotion` 是「景别 → 情绪标签」的正向登记，无法从中文句子反查。
//   ⇒ 缺的正是「句子这一层」的类型判断。
//
// ★ 设计纪律（留出集教训，见工单 §1.4）：
//   ① **单字词是误判主源**，凡单字进表必须双字化或带负向断言：
//      「颤」→`颤抖|发颤|打颤`（否则「树叶在风里颤动」被判微表情特写）；
//      「人群」→`人群(?!外|旁|边|之)`（否则「她站在人群外」被判群像远景）；
//      `ACTOR` 不用裸「有人/一人」（否则「没有人知道答案」「空无一人」被判有人）。
//   ② **误判方向必须是「保持现状」而不是「变坏」**：判不出 ⇒ `PERSON`（shot=null ⇒ 不干预）。
//   ③ `PERSON` 显式不干预（不是兜底 MEDIUM）：句子类型是「拍什么」的粗判，
//      没有把握时不该压掉「多近」的细判（情绪词命中 / 强度峰值）。
export const SENTENCE_TYPE = Object.freeze({
  CROWD:      { shot: 'WIDE',     label: '群像' },
  MICRO:      { shot: 'CLOSE_UP', label: '微表情' },
  // 第44轮（K13）：细节 + **位置改变** ⇒ 特写装不下，降一档。
  // 「她攥紧拳头，扑向对手」若给 CLOSE_UP，画面只有手或脸，「扑向对手」无处安放。
  MICRO_MOVE: { shot: 'MEDIUM',   label: '微表情·位移' },
  ENV:        { shot: 'WIDE',     label: '环境' },
  PERSON:     { shot: null,       label: '人物' },   // null = 不干预，交回情绪/峰值通道
});

/** 群像：≥3 人的名词信号。出现即「要看全景」，特写会把人群拍成一个人。 */
export const SENTENCE_CROWD_RE = /人群(?!外|旁|边|之)|众人|群众|大家|人们|人山人海|熙熙攘攘|熙攘|人流|人来人往|来往|涌动|围观|掌声|喝彩|欢呼|(?:孩子|士兵|村民|路人|行人|观众|守卫|居民|弟子|族人|百姓)们/;

/** 微表情：表情 / 体感 / 局部细节。这些词出现时「人」的判断已经成立，靠部位+细节取景。 */
export const SENTENCE_MICRO_RE = /眉|嘴唇|嘴角|牙|眼睛|眼神|目光|瞳孔|眼眶|泪|汗|呼吸|颤抖|发抖|打颤|发颤|指节|拳头|攥|喉|脸色|心跳|手心|胸口|后背|咬|抿|皱眉|瞪|眯/;

/** 人物指称：代词 + 常见身份/年龄词。**开集**，漏判落 PERSON（现状），不倒退。 */
export const SENTENCE_ACTOR_RE = /[他她它你您我咱]|少年|少女|青年|老人|老者|孩子|小孩|男孩|女孩|男子|女子|男人|女人|妇人|身影|人影|来人|一个人|独自|两人|二人|三人|老师|师父|师傅|父亲|母亲|妈妈|爸爸|爷爷|奶奶|哥哥|姐姐|弟弟|妹妹|医生|士兵|商人|骑士|国王|公主|掌柜|客人|旅人|猎人/;

/** 环境信号：天象 / 地貌 / 建筑 / 静物 / 声音。「声」是空间信息的听觉载体（脚步声、雨声、叫卖声），画面同样该交代空间。 */
export const SENTENCE_ENV_RE = /夜|风|雨|雪|云|雾|天|光|影|声|天空|阳光|月光|星光|空气|远处|四周|街角|院子|广场|草原|山坡|山谷|森林|街道|路|窗|门|墙|屋顶|桌|椅|灯|水|河|湖|海|山|树|花|草|石|屋|村|房间|走廊|大厅|地面|大地/;

/** 内心活动：句子里没有代词但主语是人的信号（「心里想着远方的母亲」）。 */
export const SENTENCE_INNER_RE = /心里|心中|内心|脑海|脑中|心头|想着|想起|记得|以为|仿佛/;

/**
 * 句子 → 类型 → 景别（第40轮，纯函数、可单测）。
 *
 * | 序 | 类型 | 判据 | 景别 |
 * |---:|---|---|---|
 * | 1 | CROWD      | 命中群像词 | WIDE |
 * | 2 | MICRO      | 命中微表情词，且**无**位置改变 | CLOSE_UP |
 * | 3 | MICRO_MOVE | 命中微表情词，且**有**位置改变（第44轮） | MEDIUM |
 * | 4 | ENV        | **无**人物指称 且 命中环境信号 | WIDE |
 * | 5 | PERSON     | 其余 | null（不干预） |
 *
 * 判序理由：
 *   · CROWD 在 MICRO 之前：「孩子们咬着嘴唇」画面主体是**一群孩子**，不是某人的嘴唇；
 *   · MICRO 在 ACTOR 之前：「指节发白」没有主语但显然是人，靠部位词认出来；
 *   · MICRO / MICRO_MOVE 的分叉（第44轮 K13）：一个镜头同时装"手部细节"和"人换位置"是不可能的。
 *     「攥紧拳头」要特写，「扑向对手」要中景，两者在同一句里 ⇒ 只能退到中景（装得下人和动作，
 *     细节弱一些）。**不许为它拆成两张镜**：第42轮已否决按子句拆镜（长句会炸成几十张）。
 *     反例守卫：「她攥紧拳头，砸向桌面」是手部挥击、人不换位置 ⇒ 仍是 CLOSE_UP；
 *   · ENV 必须双条件：只要「无代词」就判环境，会把「老师沉默良久」判成远景（v1 实测倒退）。
 *
 * @param {string} text 句子原文
 * @returns {{type:string, shot:string|null, label:string, hit:string}|null} 空句/纯标点返回 null
 */
export function classifySentence(text) {
  const s = String(text == null ? '' : text);
  if (!/[^\s，。！？；、：·「」『』""''（）()…—\-]/.test(s)) return null;
  const pick = (type, hit) => ({ type, shot: SENTENCE_TYPE[type].shot, label: SENTENCE_TYPE[type].label, hit });

  if (SENTENCE_CROWD_RE.test(s)) return pick('CROWD', 'crowd');
  if (SENTENCE_MICRO_RE.test(s)) {
    // `hasDisplacement` 声明在本函数之后（函数声明提升，调用发生在模块初始化完成后，安全）。
    return hasDisplacement(s) ? pick('MICRO_MOVE', 'micro+displace') : pick('MICRO', 'micro');
  }
  const hasActor = SENTENCE_ACTOR_RE.test(s) || SENTENCE_INNER_RE.test(s);
  if (!hasActor && SENTENCE_ENV_RE.test(s)) return pick('ENV', 'env');
  return pick('PERSON', hasActor ? 'actor' : 'none');
}

// ---------------------------------------------------------------------------
// 残句「可拍性」判定（第43轮）
// ---------------------------------------------------------------------------
/**
 * 一个镜头要拍得出来，画面里必须有**看得见的东西**：
 * 身体部位的动作、被操作的器物、或体态位移。
 * 纯评价 / 纯氛围（「气氛紧张」「心里泛酸」「一言不发」「向老师致谢」）拍不出内容——
 * 给它们补镜只会造空镜，或让情绪词把抽象短语推成一张人脸特写（第42轮实测打回）。
 *
 * ★ 这三张表**不是动作词表**：它回答的是「这句能不能成一个画面」，
 *   而不是「谁做了什么」。动作编排仍归 `ACTION_LEXICON`（技术术语表），
 *   两者职责不同，因此不构成"同一概念两张表"。
 *
 * ★ 纪律：**禁止裸单字**（第36/38/40/42 轮已踩四次）。这里全部双字化或带负向断言：
 *   `手` 只以 抬手/双手/手掌/手指/握着/握紧… 出现；
 *   `剑`/`门`/`杯`/`刀`/`信` 单字保留，但各自带成语负向断言（剑拔弩张 / 门可罗雀 / 杯水车薪）。
 */
export const FILMABLE_BODY_RE = /抬手|举手|伸手|握手|挥手|摆手|摊手|双手|手掌|掌心|手(?:指|背|肘|腕|中|里)|握着|握紧|攥|抓住|拉住|扶住|按住|拍了拍|摸了摸|擦了擦|捶|挠了?挠|折(?:好|起|叠)|握拳|拳头|一拳|出拳|挥拳|抬腿|迈步|后退|踢(?:向|开|中)|一脚|单膝|双膝|跪|肩膀|肩头|耸了?耸|抬头|低头|回头|转头|点头|摇头|抬眼|眼睛|双眼|眼眶|眼角|泪水|眼泪|咬着(?:嘴|牙|唇)|嘴唇|嘴角|牙关|身体/;

/** 器物：必须有"被操作物"。单字项一律带成语负向断言。 */
export const FILMABLE_PROP_RE = /剑(?!拔弩张)|刀(?!山火海)|枪(?!械)|盾|弓(?!箭手)|长杖|鞭(?!炮)|匕首|杯(?!水车薪)|碗|书信|信纸|信封|纸条|信(?!任|息|心|念|件|用|徒|奉|口|箱|封)|门(?!可罗雀|外汉)|窗(?!明几净)|灯(?!红酒绿)|烛火|火把|桌子|桌沿|外套|披风|斗篷|衣襟|衣服|帽子|盔甲|锁链|绳索|包袱|行囊/;

/**
 * 体态：**只收"姿势改变"**，不收位移。
 * ★ 第43轮实测打回：初稿收了 冲上前/走近/退后/转身/回头，于是「他冲上前，上勾拳」的
 *   「冲上前」补出一张 `CLOSE_UP` 插入镜——**冲锋是位移，该跟拍不该特写**。
 *   位移类归 `DISPLACEMENT_BEATS`（结构层：建立/收束），不进残句闸门。
 */
export const FILMABLE_MOVE_RE = /站起|站起身来|起身|坐下|蹲下|躺在|趴下|跪|跺脚/;

/**
 * 位移：**人整体换了位置**。既是插入镜的排除项，也是第44轮 CLOSE_UP 的降档依据
 * （一张特写装不下"位置改变"，这是同一概念的两种用法，故只有这一张表）。
 *
 * 实测来源两处：
 *   · 第43轮 M11「他把手中的碗放下，站起身，走向门口」曾因「门口」命中器物，
 *     给「走向门口」补了一张特写 —— 观众看到的是一扇门，不是"他走过去"。
 *   · 第44轮「她攥紧拳头，扑向对手」判 MICRO → CLOSE_UP，特写里塞了一个"扑"。
 *
 * ★ 只收「人换位置」，**不收手部挥击方向**：`劈向 / 砍向 / 刺向 / 砸向 / 挥向` 是手和武器在动、
 *   人没换位置，特写完全装得下（「她攥紧拳头，砸向桌面」必须仍是特写）。
 * ★ 裸单字第五次守卫：`逃` 只以 逃走/逃离/逃开/逃窜/逃出 出现；`追` 只以
 *   追(了)上去/追向/追赶/追逐/追击 出现；`离` 只以 离开/离去 出现。
 * ★ 例外：同时带身体动作时仍可拍（「抬手推开门」= 手部细节 + 位移，细节成立）。
 */
export const FILMABLE_DISPLACE_RE = /走(?:向|进|出|过(?!场)|开|近|远|上|下|到|回)|跑(?:向|进|出|开|上|下|到|走|回)|冲(?:向|进|出|上|入|过|到)|奔(?:向|去|上|逃)|逃(?:走|离|开|跑|窜|出)|追(?:了?上去|向|赶|逐|击)|离开|离去|扑(?:向|过|上)|闯|迈(?:向|进|出)/;

/**
 * 这句话里有没有「位置改变」。
 *
 * 为什么需要它（第44轮 K13）：上表原本只服务"残句能不能补插入镜"，但同一个判断也是
 * **景别上限**——一张 CLOSE_UP 只装得下人脸/手/器物，装不下一句「冲/逃/追/离开」。
 * 因此把它抽成一个具名判据，供 `classifySentence`（MICRO 降档）与
 * `_buildSentencePhase`（残段不标 insert）共用，避免出现两张各自演化的位移表。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasDisplacement(text) {
  return FILMABLE_DISPLACE_RE.test(String(text == null ? '' : text));
}

/**
 * 残句是否"拍得出来"。
 * @param {string} text 残句子句原文（或原文切片）
 * @returns {{ok:boolean, hits:string[]}} hits 供排障：身体/器物/体态
 */
export function isFilmableResidual(text) {
  const t = String(text == null ? '' : text);
  if (!t.trim()) return { ok: false, hits: [] };
  const body = FILMABLE_BODY_RE.test(t);
  if (FILMABLE_DISPLACE_RE.test(t) && !body) return { ok: false, hits: ['位移'] };
  const hits = [];
  if (body) hits.push('身体');
  if (FILMABLE_PROP_RE.test(t)) hits.push('器物');
  if (FILMABLE_MOVE_RE.test(t)) hits.push('体态');
  return { ok: hits.length > 0, hits };
}

/**
 * 景别优先级表（本单核心，纯函数、无副作用、可单测）。
 *
 * | 序 | 层 | 判据 | 景别 |
 * |---:|---|---|---|
 * | 1 | 显式取景指令 | `cam.framingShot`（第37轮，在 analyzeStory 覆写，不在本函数内） | 指令值 |
 * | 2 | 结构·建立 | `allowStructural` 且 首镜 且 n ≥ 2 且（无动作 或 位移类） | WIDE |
 * | 3 | 动作语义 | `actionType` → `ACTION_FRAMING` | 表值 |
 * | 4 | 内容语义 | `contentShot`（句子类型词典派生的取景，第40轮） | 派生值 |
 * | 5 | 情绪景别 | `emotionShot`（句子情绪节拍派生的取景） | 派生值 |
 * | 6 | 结构·收束 | `allowStructural` 且 末镜 且 n ≥ 2 且无动作 | EXTREME_WIDE + DOLLY_OUT |
 * | 7 | 情绪峰值 | `intensity >= 0.9` | CLOSE_UP + DOLLY_IN |
 * | 8 | 默认 | 其余 | OVER_SHOULDER |
 *
 * ★ 次序的三处反直觉，都是实测换来的（见工单 §3.1）：
 *   ① 动作在情绪**之前**：情绪是强度、动作是对象。反例——CLIMAX 打斗 6 个连排特写，拳脚全丢。
 *   ② 收束在情绪**之前**：收束是情绪释放，末镜推近特写与"释放"相反。历史上 `isLast` 也排在
 *      `intensity` 之前，本表保持该语义；但收束**打不过**动作——末镜的动作才是这一段的落点。
 *   ③ 情绪景别（第39轮）夹在动作与收束之间：它是**动作缺席时的对象线索**，不是强度。
 *      句子驱动编舞的 phase 没有 `actionType`，此时该句的情绪节拍就是唯一的取景依据；
 *      若排到收束之后，末句会被拉成大远景（「她坐在窗边」→ 大远景），反而丢信息。
 *   ④ 内容语义（第40轮）必须排在**情绪景别之前**——初稿排在之后，实测**永远不生效**：
 *      `_analyzeEmotionArc` 在全篇无情绪词时会兜底一个 `CALM / MEDIUM` 节拍，
 *      于是任何单句故事都拿到非空 `emotionShot`，第 5 层直接 return，句子类型永远轮不到。
 *      何况真命中的情绪词也会压掉语义（「爆发」→CLIMAX→CLOSE_UP ⇒ 「他冲上前」被拍成特写）。
 *      次序本身与第38轮同一哲学：**「拍什么」优先于「多近」**（动作压情绪是同一句话）。
 *
 * ★ `allowStructural`（第39轮）：句子驱动编舞传 false。
 *   理由：句子 phase 的契约是「一句一镜，忠实呈现」；建立/收束是模板的**位置语法填充**，
 *   套上去会把首末句改成远景/大远景（「他握紧拳头」→ 远景），实际是拿结构压内容。
 *   默认 true ⇒ 有内容动作的编舞与模板编舞行为**完全不变**（零回归）。
 *
 * @param {{actionType?:string|null, intensity?:number, isFirst?:boolean, isLast?:boolean,
 *          phaseCount?:number, contentShot?:string|null, emotionShot?:string|null, emotionMove?:string|null,
 *          allowStructural?:boolean}} p
 * @returns {{shotType:string, move:string, layer:string}} layer 是归属层，透出便于判据与排障
 */
export function decidePhaseShot({
  actionType = null, intensity = 0.6, isFirst = false, isLast = false, phaseCount = 1,
  contentShot = null, emotionShot = null, emotionMove = null, allowStructural = true,
  dialogue = null,
  phaseText = '',
  narrativeTagInput = null,
  sentencePhase = false,
  closingIntent = null,
  sliceCtx = null,   // ★ 第96轮 W1-C：覆盖切片景别上下文 { shot, move, anchor }（无切片恒 null）
} = {}) {
  const many = phaseCount >= 2;
  const framing = resolveActionFraming(actionType);
  // 情绪景别 / 内容语义都必须是已知景别键才采信（值域 = SHOT_SIZE_RANK 的键）；
  // 非法值当作"没有"继续往下走，不得默认成中景（与 shotSizeRank 同纪律）。
  const emoShot = emotionShot && Object.hasOwn(SHOT_SIZE_RANK, emotionShot) ? emotionShot : null;
  const conShot = contentShot && Object.hasOwn(SHOT_SIZE_RANK, contentShot) ? contentShot : null;
  const narrativeTag = (narrativeTagInput && ['establish','closure','detail','reaction','dialogue','climax','context'].includes(narrativeTagInput))
    ? narrativeTagInput
    : inferFunctionTag({ text: phaseText });
  const narrativeEstablish = narrativeTag === 'establish';
  const narrativeClosing = closingIntent === true
    || (closingIntent !== false && isLast && narrativeTag === 'closure');

  // WP18-5：句子 phase 默认仍遵守“一句一镜”，但明确的环境建立句需要空间景别。
  // 动作硬映射（尤其战斗/手部细节）仍优先；位移本身承担空间信息，允许建立景别。
  if (many && isFirst && narrativeEstablish
    && (!framing || DISPLACEMENT_BEATS.has(actionType))) {
    return { shotType: 'WIDE', move: 'STATIC', layer: 'narrative_establish' };
  }

  // 2. 结构·建立（唯一能压住动作语义的结构位，且只在「首镜 + 有后续镜头」时）
  if (allowStructural && many && isFirst && (!framing || DISPLACEMENT_BEATS.has(actionType))) {
    return { shotType: 'WIDE', move: 'STATIC', layer: 'structure_establish' };
  }
  // 2.5 覆盖切片（第96轮 W1-C）：切片 phase 的景别由覆盖序列显式给出（wider→closer→余波
  //     递进，首源 action-coverage.planActionCoverage），直接采信——这是「同一动作多镜覆盖」
  //     的既有电影语法，不是默认兜底。sliceCtx 缺席（无切片）时本层不命中 ⇒ 逐字节零回归。
  //     排在层 3 之前：切片景别优先于 ACTION_FRAMING 单值（否则 k 片全落同一档，切点无视觉理由）。
  //     层 2 对切片动作不命中（切片类非位移且必在 ACTION_FRAMING），故插在层 2 后是安全的。
  if (sliceCtx && Object.hasOwn(SHOT_SIZE_RANK, sliceCtx.shot)) {
    return { shotType: sliceCtx.shot, move: sliceCtx.move || 'STATIC', layer: 'action_slice' };
  }
  // 3. 动作语义
  if (framing) {
    return { shotType: framing.shot, move: (many && isLast) ? 'DOLLY_OUT' : 'STATIC', layer: 'action' };
  }
  // 3.5 对话关系（第77轮新增）
  //   ★ 为什么必须有这一层：`_buildSentencePhase` 给 `emotionShot` 默认写 'MEDIUM'
  //     （cinematic-analyzer.js:762）。层 5 对句子 phase 恒命中 ⇒ 原层 6/7/8 全是死代码，
  //     过肩（层 8）永远轮不到。对话层是唯一能让对话场景出过肩的插入点。
  //   ★ 为什么排在层 4 之前：初版排在层 4 之后，实测过肩为 0。原因是对话句多带微动作词
  //     （抬手/耸肩/点头），`classifySentence` 把它们判成 MICRO ⇒ `contentShot=CLOSE_UP`
  //     ⇒ 层 4 照样截胡。对话是场戏的语法，高过「这句拍什么细节」。
  //   ★ 为什么不排在层 3 之前：模板 phase 的动作语义（`ACTION_FRAMING`）必须先落地。
  //     句子 phase 的 `actionType` 恒为 null，层 3 对本层输入不命中，故插在层 3 后是安全的。
  //   ★ 插入镜不进本层：由 `_dialogueOfPhase` 的 `phase.insert` 守卫拦下。
  //   ★ 原意承接：cinematic-analyzer.js:760-762 作者写明「无情绪节拍不给过肩，理由是
  //     单人物氛围句套过肩会凭空造关系」。本层按这个意图执行——只在确认两人对话时给过肩。
  //   ★ 首末镜降级：结构位层（层 2/6）对句子 phase 全部关闭（allowStructural=false），
  //     所以建立与收束由本层代劳。首镜 WIDE 交代两人空间关系，末镜 MEDIUM_WIDE 收。
  //   ★ 段落级判定（实测修正）：条件用 `dialogue.scene`，不用逐句 `dialogue.role`。
  //     实测原因：主路径走内容驱动 choreography，phase 的动作直接是 nod/shrug/talk，
  //     层 3 会先命中 ⇒ 逐句判 role 的方案在真实输入上过肩为 0。段落是否对话由调用方
  //     统计（命中人名的句数 >= 2），逐镜不再判句子内容。
  //   ★ 排他集：位移（walk/run）与战斗（FIGHT_BEATS）不许被过肩压掉，仍走层 3。
  if (dialogue && dialogue.scene && many
    && !(actionType && (DISPLACEMENT_BEATS.has(actionType) || FIGHT_BEATS.has(actionType)))) {
    if (isFirst) {
      return { shotType: 'WIDE', move: 'STATIC', layer: 'dialogue_establish', dialogueTarget: null };
    }
    if (isLast) {
      return { shotType: 'MEDIUM_WIDE', move: 'DOLLY_OUT', layer: 'dialogue_close', dialogueTarget: null };
    }
    return {
      shotType: 'OVER_SHOULDER', move: 'STATIC', layer: 'dialogue',
      dialogueTarget: dialogue.target || null,
    };
  }
  // WP18-5：明确的叙事收束句优先于情绪默认，但不压过手部/道具细节内容景别与战斗硬映射。
  if (many && narrativeClosing && !conShot
    && !(actionType && FIGHT_BEATS.has(actionType))
    && (!framing || DISPLACEMENT_BEATS.has(actionType))) {
    return { shotType: 'EXTREME_WIDE', move: 'DOLLY_OUT', layer: 'narrative_closing' };
  }
  // 4. 内容语义（句子在拍什么；null = 该句类型不干预，落下一层）
  //   ★ 运镜继承 `emotionMove`：本层只决定「拍多大」，不接管「怎么动」。
  //     实测教训——句子类型把「他皱起眉头」判成 MICRO 特写（与情绪景别同值），
  //     若 move 硬写 STATIC，运镜就从「推镜头」退化成「固定机位」：景别没变、镜头死了。
  //     兜底 CALM 的 move 是 null ⇒ 环境句/人物句仍是 STATIC，行为正常。
  if (conShot) {
    return { shotType: conShot, move: emotionMove || 'STATIC', layer: 'content_framing' };
  }
  // 5. 情绪景别（动作缺席时的对象线索；move 取情绪节拍自带的运镜）
  if (emoShot) {
    return { shotType: emoShot, move: emotionMove || 'STATIC', layer: 'emotion_framing' };
  }
  // 6. 结构·收束
  if (allowStructural && many && isLast) {
    return { shotType: 'EXTREME_WIDE', move: 'DOLLY_OUT', layer: 'structure_closing' };
  }
  // 7. 情绪峰值
  if (intensity >= EMOTION_PEAK_INTENSITY) {
    return { shotType: 'CLOSE_UP', move: 'DOLLY_IN', layer: 'emotion_peak' };
  }
  // R3：未登记取景的 80 键动作在落到层 8 时不再凭空变 OVER_SHOULDER（纯动作段零过肩）；
  //   情绪/内容层仍先于本层生效（抬眼等微动作保持中近景）。
  if (actionType && !(actionType === 'talk' || actionType === 'face' || actionType === 'idle')) {
    return { shotType: 'MEDIUM_WIDE', move: 'STATIC', layer: 'action_policy_fallback' };
  }
  // R3：句子 phase 在非对话场景不得落入层 8 默认过肩（纯动作/位移句零污染）
  if (sentencePhase && !(dialogue && dialogue.scene)) {
    return { shotType: 'MEDIUM_WIDE', move: 'STATIC', layer: 'sentence_default' };
  }
  // 8. 默认（正反打）
  return { shotType: 'OVER_SHOULDER', move: 'STATIC', layer: 'default' };
}

// 导出 69 项总数（用于校验完整性：15+15+20+8+5+6 = 69）
export const LEXICON_TOTAL = Object.freeze({
  shot: Object.keys(SHOT_LEXICON).length,
  anchor: Object.keys(ANCHOR_LEXICON).length,
  rig: Object.keys(RIG_LEXICON).length,
  support: Object.keys(SUPPORT_LEXICON).length,
  lens: Object.keys(LENS_LEXICON).length,
  relation: Object.keys(RELATION_LEXICON).length,
});
