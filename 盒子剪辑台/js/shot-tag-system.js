/**
 * shot-tag-system.js — 镜头颗粒「多标签 + 全局不重复」识别体系
 * ============================================================
 * 目标：为引擎全部 69 个镜头颗粒建立「多标签识别体系」，使从小说/剧本文本中
 * 提取到信息时，正则能**唯一**地匹配到某个镜头颗粒（不产生歧义）。
 *
 * 设计依据（对标 GitHub 上 AI 视频/电影分镜提示词库）：
 *   - Rylaispirit/cinematic-video-prompt-skill（mood→combo 查找表、when-to-use 语义）
 *   - StudioBinder / MasterClass / Adobe（dolly zoom=眩晕、rack focus=恍然大悟等）
 *   - Seedance Shot Language / Motion Prompt Library（shot size/angle/movement 语义）
 *
 * 核心约束（用户要求）：任意两个镜头颗粒的「标签集合」之间**不能有任何重复标签**，
 * 否则正则无法唯一确定镜头。本模块用「反向索引 + 加载时强校验」把这条约束
 * 从「约定」变成「可自动化验证的不变量」。
 *
 * 颗粒构成（69 = 15 景别 + 15 锚点 + 20 运镜 + 8 器械 + 5 焦段 + 6 关系）：
 *   1. 景别 shot      15 —— SHOT_DISTANCE 的 key
 *   2. 锚点 anchor    15 —— ANCHOR_GROUPS 的 key
 *   3. 运镜 rig       20 —— CAMERA_RIG_ACTIONS 的 key
 *   4. 器械 support    8 —— CAMERA_SUPPORT 的 key
 *   5. 焦段 lens       5 —— LENS_FEEL 的 key
 *   6. 关系 relation   6 —— SUBJECT_RELATION 的 key
 */

// 维度前缀（命名空间隔离：根除跨维度撞名）
export const TAG_DIMS = {
  shot: 'shot',
  anchor: 'anchor',
  rig: 'rig',
  support: 'support',
  lens: 'lens',
  relation: 'relation',
};

/**
 * 每个镜头颗粒的标签定义。
 * 字段：
 *   dim      维度（shot/anchor/rig/support/lens/relation）
 *   key      原字典的 key（如 CLOSE_UP / head / pan_left）
 *   label    中文主标签（人读，唯一）
 *   labels   中文标签组（含别名，全部参与唯一性校验）
 *   enLabels 英文标签组（全部参与唯一性校验）
 *   tags     剧情/情绪/戏剧功能特征词（本颗粒「最特征」归属，全局唯一）
 *   emotionTags 中文情绪/剧情标签（全部参与唯一性校验）
 *   actionTags  中文动作语义标签（锚点颗粒专用：脚本描述部位时出现的动作词）
 *
 * 唯一性纪律（务必遵守，否则正则无法唯一匹配）：
 *   - 任一中文标签 / 英文标签 / 特征词，在整个 SHOT_GRANULES 中只出现一次。
 *   - 跨维度同词已做显式裁决（见文件末尾「裁决表」注释）。
 *   - 方向成对镜头（左/右、上/下、升/降）用方向限定词区分。
 */
export const SHOT_GRANULES = [
  // ==========================================================================
  // 1. 景别（15）
  // ==========================================================================
  { dim: 'shot', key: 'EXTREME_WIDE', label: '大远景',
    emotionTags: ["建立场景", "渺小", "浩瀚", "史诗", "孤绝"],
    labels: ['大远景', '极远景', '远景全景', '建立远景'],
    enLabels: ['extreme wide', 'extreme wide shot', 'extremely wide', 'EW'],
    tags: ['establishing', 'insignificance', 'vastness', 'grandeur', 'epic', 'lonely_expanse'] },

  { dim: 'shot', key: 'WIDE', label: '远景',
    emotionTags: ["全身展示", "环境交代", "空间关系", "动作场面"],
    labels: ['远景', '全景镜头', '广景'],
    enLabels: ['wide shot', 'wide', 'WS'],
    tags: ['full_body', 'environment_context', 'geography', 'staging', 'action_scene'] },

  { dim: 'shot', key: 'MEDIUM_WIDE', label: '中远景',
    emotionTags: ["肢体动作", "手势展示", "走动交代"],
    labels: ['中远景', '中全景', '膝盖以上'],
    enLabels: ['medium wide', 'medium wide shot', 'MW'],
    tags: ['three_quarter', 'knees_up', 'gesture', 'ambulation', 'body_motion'] },

  { dim: 'shot', key: 'MEDIUM', label: '中景',
    emotionTags: ["对话", "日常", "中性距离", "平和", "松弛", "寻常"],
    labels: ['中景', '腰部以上', '腰上镜头'],
    enLabels: ['medium shot', 'medium', 'MS'],
    tags: ['waist_up', 'dialogue', 'interview', 'neutral_distance', 'everyday'] },

  { dim: 'shot', key: 'MEDIUM_CLOSE_UP', label: '中近景',
    emotionTags: ["表情反应", "情绪线索", "陈述", "温情", "关切"],
    labels: ['中近景', '胸部以上', '半身近景'],
    enLabels: ['medium close-up', 'medium close up', 'medium close', 'MCU'],
    tags: ['chest_up', 'expression', 'reaction', 'testimony', 'emotional_cue'] },

  { dim: 'shot', key: 'CLOSE_UP', label: '特写',
    emotionTags: ["亲密", "内心世界", "紧张情绪", "思绪", "会心", "温存"],
    labels: ['特写', '面部特写', '近景特写'],
    enLabels: ['close-up', 'close up', 'closeup', 'CU'],
    tags: ['emotion', 'intimacy', 'inner_world', 'tension', 'thought'] },

  { dim: 'shot', key: 'EXTREME_CLOSE_UP', label: '大特写',
    emotionTags: ["细节象征", "焦虑", "侵入感", "超聚焦"],
    labels: ['大特写', '极特写', '局部特写'],
    enLabels: ['extreme close-up', 'extreme close up', 'extreme closeup', 'ECU'],
    tags: ['detail', 'symbolism', 'invasive', 'visceral', 'anxiety', 'hyperfocus'] },

  { dim: 'shot', key: 'OVER_SHOULDER', label: '过肩镜头',
    emotionTags: ["对峙", "视线交接", "关系交涉"],
    labels: ['过肩镜头', '过肩', '肩上视角'],
    enLabels: ['over-the-shoulder', 'over the shoulder', 'over shoulder', 'OTS'],
    tags: ['confrontation', 'eyeline', 'relationship', 'negotiation'] },

  { dim: 'shot', key: 'LOW_ANGLE', label: '仰角',
    emotionTags: ["权力", "支配", "英雄", "权威", "威慑"],
    labels: ['仰角', '仰拍', '低角度', '仰视角度'],
    enLabels: ['low angle', 'low angle shot'],
    tags: ['power', 'dominance', 'heroic', 'authority', 'menace'] },

  { dim: 'shot', key: 'HIGH_ANGLE', label: '俯角',
    emotionTags: ["脆弱", "弱小", "挫败", "监视", "屈从"],
    labels: ['俯角', '俯拍', '高角度', '俯视角度'],
    enLabels: ['high angle', 'high angle shot'],
    tags: ['vulnerability', 'weakness', 'defeat', 'surveillance', 'submission'] },

  { dim: 'shot', key: 'BIRD_EYE', label: '鸟瞰',
    emotionTags: ["全知", "图案", "迷宫", "棋盘"],
    labels: ['鸟瞰', '俯视全景', '俯瞰', '上帝视角'],
    enLabels: ["bird's eye", 'bird eye', 'bird-eye view', 'aerial overhead'],
    tags: ['omniscient', 'overhead', 'pattern', 'maze', 'chessboard'] },

  { dim: 'shot', key: 'POV', label: '主观视点',
    emotionTags: ["沉浸", "认同", "凝视", "主观"],
    labels: ['主观视点', '主观视角', '视角镜头', '第一人称视角'],
    enLabels: ['POV', 'point of view', 'point-of-view'],
    tags: ['first_person', 'immersion', 'identification', 'subjective', 'gaze'] },

  { dim: 'shot', key: 'MACRO', label: '微距景别',
    emotionTags: ["纹理", "表面材质", "放大", "微观世界"],
    labels: ['微距景别', '极近特写', '放大特写'],
    enLabels: ['macro shot', 'macro'],
    tags: ['texture', 'surface', 'magnification', 'microcosm', 'material'] },

  { dim: 'shot', key: 'PROFILE', label: '侧面',
    emotionTags: ["剪影", "轮廓", "神秘莫测", "出神", "凝望"],
    labels: ['侧面', '侧脸', '侧面角度'],
    enLabels: ['profile', 'profile shot', 'side profile'],
    tags: ['silhouette', 'profile_view', 'contour', 'side_angle', 'enigma'] },

  { dim: 'shot', key: 'INSERT', label: '插入镜头',
    emotionTags: ["线索", "道具", "物件细节", "信息镜头"],
    labels: ['插入镜头', '插入', '物件插入'],
    enLabels: ['insert', 'insert shot', 'cutaway', 'cut-in'],
    tags: ['clue', 'prop', 'object_detail', 'information_shot'] },

  // ==========================================================================
  // 2. 锚点（30：15 语义 + 15 扩展，第33轮工单E 与 ANCHOR_GROUPS 归一）
  // ==========================================================================
  { dim: 'anchor', key: 'full', label: '全身',
    actionTags: ["全景身姿", "站立", "行走", "奔跑", "身法"],
    emotionTags: ["整个人物", "整体姿态"],
    labels: ['全身', '整个人', '整个人物', '人形', '身影'],
    enLabels: ['full body', 'whole body', 'figure', 'person'],
    tags: ['entire_person', 'whole_figure'] },

  { dim: 'anchor', key: 'upper', label: '上半身',
    actionTags: ["挺胸", "含胸", "转体", "上肢"],
    emotionTags: ["躯干姿态", "上身动作"],
    labels: ['上半身', '胸部', '躯干', '上身'],
    enLabels: ['upper body', 'torso', 'chest', 'bust'],
    tags: ['torso_focus', 'upper_torso'] },

  { dim: 'anchor', key: 'lower', label: '下半身',
    actionTags: ["迈步", "跨步", "屈膝", "下蹲", "步伐"],
    emotionTags: ["腿部动作", "下肢姿态"],
    labels: ['下半身', '腿部', '膝盖', '脚步', '踝部'],
    enLabels: ['lower body', 'legs', 'waist down', 'feet region'],
    tags: ['leg_focus', 'lower_limbs'] },

  { dim: 'anchor', key: 'head', label: '头部',
    actionTags: ["抬头", "低头", "回眸", "转头", "点头", "摇头"],
    emotionTags: ["面部表情", "眼神"],
    labels: ['头部', '面部', '眼睛', '眼神', '嘴', '嘴唇', '鼻子', '眉毛', '表情', '脸庞'],
    enLabels: ['head', 'face', 'eye', 'eyes', 'mouth', 'lips', 'nose', 'brow'],
    tags: ['face_focus', 'facial_expression'] },

  { dim: 'anchor', key: 'neck', label: '颈部',
    actionTags: ["引颈", "缩脖", "吞咽", "颈动"],
    emotionTags: ["颈部细节", "喉部"],
    labels: ['颈部', '脖子', '喉咙'],
    enLabels: ['neck', 'throat'],
    tags: ['neck_focus', 'throat_detail'] },

  { dim: 'anchor', key: 'shoulder', label: '肩部',
    actionTags: ["耸肩", "塌肩", "撞肩"],
    emotionTags: ["肩部姿态", "锁骨"],
    labels: ['肩部', '双肩', '肩膀'],
    enLabels: ['shoulder', 'shoulders'],
    tags: ['shoulder_focus', 'collarbone'] },

  { dim: 'anchor', key: 'left_hand', label: '左手',
    actionTags: ["左握拳", "左抬手", "左伸掌", "左抓取"],
    emotionTags: ["左手动作", "左握持"],
    labels: ['左手', '左拳', '左掌', '左手指'],
    enLabels: ['left hand', 'left fist', 'left palm'],
    tags: ['left_hand_focus', 'left_grip'] },

  { dim: 'anchor', key: 'right_hand', label: '右手',
    actionTags: ["右握拳", "右抬手", "右伸掌", "右抓取"],
    emotionTags: ["右手动作", "右握持"],
    labels: ['右手', '右拳', '右掌', '右手指'],
    enLabels: ['right hand', 'right fist', 'right palm'],
    tags: ['right_hand_focus', 'right_grip'] },

  { dim: 'anchor', key: 'left_arm', label: '左臂',
    actionTags: ["左挥臂", "左摆手", "左抱臂"],
    emotionTags: ["左臂动作", "左前臂"],
    labels: ['左臂', '左肘', '左胳膊'],
    enLabels: ['left arm', 'left elbow'],
    tags: ['left_arm_focus', 'left_forearm'] },

  { dim: 'anchor', key: 'right_arm', label: '右臂',
    actionTags: ["右挥臂", "右摆手", "右抱臂"],
    emotionTags: ["右臂动作", "右前臂"],
    labels: ['右臂', '右肘', '右胳膊'],
    enLabels: ['right arm', 'right elbow'],
    tags: ['right_arm_focus', 'right_forearm'] },

  { dim: 'anchor', key: 'left_leg', label: '左腿',
    actionTags: ["左迈腿", "左抬脚", "左跨步", "左踢腿"],
    emotionTags: ["左腿动作", "左步伐"],
    labels: ['左腿', '左膝', '左脚', '左小腿'],
    enLabels: ['left leg', 'left knee', 'left foot'],
    tags: ['left_leg_focus', 'left_stride'] },

  { dim: 'anchor', key: 'right_leg', label: '右腿',
    actionTags: ["右迈腿", "右抬脚", "右跨步", "右踢腿"],
    emotionTags: ["右腿动作", "右步伐"],
    labels: ['右腿', '右膝', '右脚', '右小腿'],
    enLabels: ['right leg', 'right knee', 'right foot'],
    tags: ['right_leg_focus', 'right_stride'] },

  { dim: 'anchor', key: 'hip', label: '髋部',
    actionTags: ["扭胯", "顶胯", "坐姿", "叉腰"],
    emotionTags: ["髋部姿态", "腰部姿态"],
    labels: ['髋部', '腰部', '臀部', '骨盆'],
    enLabels: ['hip', 'hips', 'waist', 'pelvis'],
    tags: ['hip_focus', 'waist_focus'] },

  { dim: 'anchor', key: 'hands', label: '双手',
    actionTags: ["握拳", "双手合十", "鼓掌", "摊手", "搓手"],
    emotionTags: ["双手动作", "抓握"],
    labels: ['双手', '手部', '两手指', '手掌'],
    enLabels: ['both hands', 'hands', 'fists', 'palms'],
    tags: ['hands_focus', 'grasping'] },

  { dim: 'anchor', key: 'feet', label: '双脚',
    actionTags: ["跺脚", "踮脚", "踏步", "站定", "落脚"],
    emotionTags: ["双脚动作", "步法"],
    labels: ['双脚', '脚部', '两脚', '足部'],
    enLabels: ['both feet', 'feet', 'foot'],
    tags: ['feet_focus', 'footwork'] },

  // ★ 第33轮·工单E：补 15 个扩展锚点标签（与 cinematic-grammar.js ANCHOR_GROUPS 的
  //   C5 扩展同集；此前文本打标签只能产出 15 个身体锚点，趾/指/服装/道具锚点永远不出）。
  { dim: 'anchor', key: 'leftBigToe', label: '左脚趾',
    actionTags: ["左趾抓地", "左踮趾"],
    emotionTags: ["足部细节"],
    labels: ['左脚趾', '左拇趾', '左趾'],
    enLabels: ['left toe', 'left big toe'],
    tags: ['left_toe_focus'] },
  { dim: 'anchor', key: 'rightBigToe', label: '右脚趾',
    actionTags: ["右趾抓地", "右踮趾"],
    emotionTags: ["足部细节"],
    labels: ['右脚趾', '右拇趾', '右趾'],
    enLabels: ['right toe', 'right big toe'],
    tags: ['right_toe_focus'] },
  { dim: 'anchor', key: 'leftIndexTip', label: '左手指尖',
    actionTags: ["左指点", "左弹指"],
    emotionTags: ["指尖细节", "触碰"],
    labels: ['左手指尖', '左指尖', '左指节'],
    enLabels: ['left fingertips', 'left index tip'],
    tags: ['left_fingertip_focus'] },
  { dim: 'anchor', key: 'rightIndexTip', label: '右手指尖',
    actionTags: ["右指点", "右弹指"],
    emotionTags: ["指尖细节", "触碰"],
    labels: ['右手指尖', '右指尖', '右指节'],
    enLabels: ['right fingertips', 'right index tip'],
    tags: ['right_fingertip_focus'] },
  { dim: 'anchor', key: 'chestplate', label: '胸甲',
    actionTags: ["挺甲迎击", "甲胄受击"],
    emotionTags: ["铠甲质感", "受击点"],
    labels: ['胸甲', '护胸', '铠甲', '盔甲', '护甲'],
    enLabels: ['chestplate', 'chest armor', 'armor'],
    tags: ['armor_focus', 'chest_hit'] },
  { dim: 'anchor', key: 'belt', label: '腰带',
    actionTags: ["束带", "按腰"],
    emotionTags: ["腰腹细节"],
    labels: ['腰带', '皮带', '腰封'],
    enLabels: ['belt', 'waist belt'],
    tags: ['belt_focus'] },
  { dim: 'anchor', key: 'leftSleeve', label: '左袖',
    actionTags: ["左拂袖", "左甩袖"],
    emotionTags: ["衣袖动态"],
    labels: ['左袖', '左边衣袖'],
    enLabels: ['left sleeve'],
    tags: ['left_sleeve_focus'] },
  { dim: 'anchor', key: 'rightSleeve', label: '右袖',
    actionTags: ["右拂袖", "右甩袖"],
    emotionTags: ["衣袖动态"],
    labels: ['右袖', '右边衣袖'],
    enLabels: ['right sleeve'],
    tags: ['right_sleeve_focus'] },
  { dim: 'anchor', key: 'skirtFront', label: '裙前摆',
    actionTags: ["裙摆前扬"],
    emotionTags: ["裙摆动态"],
    labels: ['裙前摆', '前裙摆'],
    enLabels: ['skirt front'],
    tags: ['skirt_front_focus'] },
  { dim: 'anchor', key: 'skirtBack', label: '裙后摆',
    actionTags: ["裙摆后飘"],
    emotionTags: ["裙摆动态"],
    labels: ['裙后摆', '后裙摆'],
    enLabels: ['skirt back'],
    tags: ['skirt_back_focus'] },
  { dim: 'anchor', key: 'skirtLeft', label: '裙左摆',
    actionTags: ["裙摆左旋"],
    emotionTags: ["裙摆动态"],
    labels: ['裙左摆', '左裙摆'],
    enLabels: ['skirt left'],
    tags: ['skirt_left_focus'] },
  { dim: 'anchor', key: 'skirtRight', label: '裙右摆',
    actionTags: ["裙摆右旋"],
    emotionTags: ["裙摆动态"],
    labels: ['裙右摆', '右裙摆'],
    enLabels: ['skirt right'],
    tags: ['skirt_right_focus'] },
  { dim: 'anchor', key: 'cape', label: '披风',
    actionTags: ["披风猎猎", "披风飞扬"],
    emotionTags: ["披风动态", "气场"],
    labels: ['披风', '斗篷', '披风摆'],
    enLabels: ['cape', 'cloak'],
    tags: ['cape_focus'] },
  { dim: 'anchor', key: 'leftProp', label: '左手道具',
    actionTags: ["左持挥击", "左械出手"],
    emotionTags: ["持械细节"],
    labels: ['左手道具', '左持武器', '左持'],
    enLabels: ['left prop', 'left weapon'],
    tags: ['left_prop_focus'] },
  { dim: 'anchor', key: 'rightProp', label: '右手道具',
    actionTags: ["右持挥击", "右械出手"],
    emotionTags: ["持械细节"],
    labels: ['右手道具', '右持武器', '右持'],
    enLabels: ['right prop', 'right weapon'],
    tags: ['right_prop_focus'] },

  // ==========================================================================
  // 3. 运镜（20）
  // ==========================================================================
  { dim: 'rig', key: 'pan_left', label: '左摇',
    emotionTags: ["左向环视", "左向扫视", "左向揭示"],
    labels: ['左摇', '向左摇', '左向环视'],
    enLabels: ['pan left', 'panning left'],
    tags: ['survey_left', 'sweep_left', 'reveal_left', 'scan_left'] },

  { dim: 'rig', key: 'pan_right', label: '右摇',
    emotionTags: ["右向环视", "右向扫视", "右向揭示"],
    labels: ['右摇', '向右摇', '右向环视'],
    enLabels: ['pan right', 'panning right'],
    tags: ['survey_right', 'sweep_right', 'reveal_right', 'scan_right'] },

  { dim: 'rig', key: 'tilt_up', label: '仰摇',
    emotionTags: ["仰视升高", "敬仰", "身量"],
    labels: ['仰摇', '上摇', '向上摇', '仰视升高'],
    enLabels: ['tilt up', 'tilting up'],
    tags: ['rising_reveal', 'elevation_gaze', 'admiration', 'stature'] },

  { dim: 'rig', key: 'tilt_down', label: '俯摇',
    emotionTags: ["俯视下移", "地面细节", "贬抑"],
    labels: ['俯摇', '下摇', '向下摇', '俯视下移'],
    enLabels: ['tilt down', 'tilting down'],
    tags: ['descend_reveal', 'look_down', 'ground_detail', 'diminishment'] },

  { dim: 'rig', key: 'pedestal_up', label: '上升',
    emotionTags: ["高度揭示", "攀升", "揭障"],
    labels: ['上升', '升移', '垂直上升', '整机升高'],
    enLabels: ['pedestal up', 'crane up motion'],
    tags: ['height_reveal', 'rise_above', 'obstructed_reveal', 'ascend'] },

  { dim: 'rig', key: 'pedestal_down', label: '下降',
    emotionTags: ["降低视角", "下沉", "沉降"],
    labels: ['下降', '降移', '垂直下降', '整机降低'],
    enLabels: ['pedestal down', 'crane down motion'],
    tags: ['lower_view', 'descend', 'settled_view', 'submerge'] },

  { dim: 'rig', key: 'truck_left', label: '左移',
    emotionTags: ["左侧平行跟随", "左侧横移", "左侧扫列"],
    labels: ['左移', '左横移', '向左横移'],
    enLabels: ['truck left', 'trucking left', 'dolly left'],
    tags: ['parallel_left', 'lateral_left', 'shelf_left'] },

  { dim: 'rig', key: 'truck_right', label: '右移',
    emotionTags: ["右侧平行跟随", "右侧横移", "右侧扫列"],
    labels: ['右移', '右横移', '向右横移'],
    enLabels: ['truck right', 'trucking right', 'dolly right'],
    tags: ['parallel_right', 'lateral_right', 'shelf_right'] },

  { dim: 'rig', key: 'dolly_in', label: '推近',
    emotionTags: ["逼近", "聚焦强化", "领悟"],
    labels: ['推近', '推镜', '推入', '向前推'],
    enLabels: ['dolly in', 'push in', 'pushing in'],
    tags: ['approach', 'focus_intensify', 'realization'] },

  { dim: 'rig', key: 'dolly_out', label: '拉远',
    emotionTags: ["抽离", "孤独", "收场", "释然", "落幕"],
    labels: ['拉远', '拉镜', '向后拉', '拉回'],
    enLabels: ['dolly out', 'pull out', 'pulling out', 'pull back'],
    tags: ['withdraw', 'solitude', 'closing'] },

  { dim: 'rig', key: 'zoom_in', label: '变焦推',
    emotionTags: ["突然放大", "抓取注意", "强调"],
    labels: ['变焦推', '放大变焦', '突然放大', '光学拉近'],
    enLabels: ['zoom in', 'zooming in'],
    tags: ['magnify_sudden', 'optical_pull', 'attention_grab', 'emphasis'] },

  { dim: 'rig', key: 'zoom_out', label: '变焦拉',
    emotionTags: ["语境扩展", "暴露语境", "揭示范围"],
    labels: ['变焦拉', '缩小变焦', '光学后拉'],
    enLabels: ['zoom out', 'zooming out'],
    tags: ['context_expand', 'optical_pullback', 'exposure_context', 'reveal_scope'] },

  { dim: 'rig', key: 'arc', label: '弧线环绕',
    emotionTags: ["英雄环绕", "浪漫", "展示", "留恋", "留连"],
    labels: ['弧线环绕', '环绕', '轨道环绕', '三百六十度环绕'],
    enLabels: ['arc shot', 'orbit', '360 shot', 'revolve'],
    tags: ['hero_circle', 'romance', 'showcase'] },

  { dim: 'rig', key: 'spiral_up', label: '螺旋升',
    emotionTags: ["涡旋上升", "梦境上升", "超升"],
    labels: ['螺旋升', '螺旋上升', '涡旋上升'],
    enLabels: ['spiral up', 'spiral shot', 'corkscrew'],
    tags: ['vortex_ascent', 'dream_rise', 'transcend'] },

  { dim: 'rig', key: 'dolly_zoom', label: '希区柯克',
    emotionTags: ["眩晕", "迷失方向", "顿悟震惊", "恐惧", "心理转变"],
    labels: ['希区柯克', '滑动变焦', '眩晕变焦', '推拉变焦'],
    enLabels: ['dolly zoom', 'zolly', 'vertigo effect', 'hitchcock zoom'],
    tags: ['vertigo', 'disorientation', 'realization_shock', 'fear', 'psychological_shift'] },

  { dim: 'rig', key: 'whip_pan', label: '甩摇',
    emotionTags: ["快速转场", "混乱", "能量爆发"],
    labels: ['甩摇', '甩镜', '快速横摇', '急摇'],
    enLabels: ['whip pan', 'swish pan', 'whip-pan'],
    tags: ['swish', 'rapid_transition', 'chaos', 'energy_burst'] },

  { dim: 'rig', key: 'rack_focus', label: '移焦',
    emotionTags: ["注意转移", "焦点揭示", "恍然大悟"],
    labels: ['移焦', '变焦点', '焦点转移', '拉焦点'],
    enLabels: ['rack focus', 'focus pull', 'focus shift'],
    tags: ['attention_shift', 'reveal_focus', 'dawning'] },

  { dim: 'rig', key: 'crane_up', label: '升机',
    emotionTags: ["宏大揭示", "告别", "高飞", "升腾", "辽阔"],
    labels: ['升机', '摇臂升起', '吊臂上升', '大幅升机'],
    enLabels: ['crane up', 'jib up', 'boom up'],
    tags: ['grand_reveal', 'depart', 'soar'] },

  { dim: 'rig', key: 'reveal', label: '揭示',
    emotionTags: ["前景掠过", "期待", "露出", "惊喜", "焕然"],
    labels: ['揭示', '揭幕', '前景掠过', '展现全景'],
    enLabels: ['reveal shot', 'revealing shot', 'unveil'],
    tags: ['foreground_pass', 'anticipation', 'emergence'] },

  { dim: 'rig', key: 'dutch_tilt', label: '斜角',
    emotionTags: ["不安定", "不安", "倾斜迷失", "错乱"],
    labels: ['斜角', '荷兰角', '倾斜构图', '斜向镜头'],
    enLabels: ['dutch angle', 'dutch tilt', 'canted angle', 'oblique angle'],
    tags: ['instability', 'unease', 'disorientation_tilt', 'wrongness'] },

  // ==========================================================================
  // 4. 器械（8）
  // ==========================================================================
  { dim: 'support', key: 'locked_off', label: '固定机位',
    emotionTags: ["正式", "客观", "观察性", "克制", "冷峻"],
    labels: ['固定机位', '锁死机位', '静止机位', '三脚架固定'],
    enLabels: ['locked-off', 'locked off', 'static shot', 'tripod shot'],
    tags: ['formal', 'objective', 'observational'] },

  { dim: 'support', key: 'handheld', label: '手持',
    emotionTags: ["晃动", "纪实", "粗粝", "紧迫", "贴身"],
    labels: ['手持', '肩扛', '手持感', '手执拍摄'],
    enLabels: ['handheld', 'hand-held', 'hand held'],
    tags: ['shaky', 'documentary', 'raw', 'urgency', 'close_body'] },

  { dim: 'support', key: 'slider', label: '滑轨',
    emotionTags: ["平滑滑动", "视差", "滑行", "精准"],
    labels: ['滑轨', '轨道平移', '滑动拍摄'],
    enLabels: ['slider', 'slider move', 'sliding shot'],
    tags: ['smooth_slide', 'parallax', 'glide', 'precise'] },

  { dim: 'support', key: 'dolly', label: '推轨',
    emotionTags: ["稳定推进", "跟随轨道", "纵深移动"],
    labels: ['推轨', '轨道车', '轨道推进', '轨道拍摄'],
    enLabels: ['dolly track', 'dolly support', 'tracking dolly'],
    tags: ['steady_push', 'follow_track', 'depth_move'] },

  { dim: 'support', key: 'crane', label: '升降机',
    emotionTags: ["垂直升降", "大场面", "扫掠"],
    labels: ['升降机', '摇臂', '吊臂', '吊车机位'],
    enLabels: ['crane', 'jib', 'boom', 'crane support'],
    tags: ['vertical_rise', 'grand_scale', 'sweeping'] },

  { dim: 'support', key: 'drone', label: '无人机',
    emotionTags: ["飞越", "高空", "自由"],
    labels: ['无人机', '航拍', '空中拍摄', '飞行拍摄'],
    enLabels: ['drone', 'aerial', 'drone shot', 'aerial shot'],
    tags: ['flyover', 'altitude', 'liberation'] },

  { dim: 'support', key: 'gimbal', label: '稳定器',
    emotionTags: ["流畅", "漂浮", "顺滑", "轻盈", "丝滑"],
    labels: ['稳定器', '斯坦尼康', '平衡器'],
    enLabels: ['gimbal', 'steadicam', 'stabilizer'],
    tags: ['fluid', 'floating', 'sleek'] },

  { dim: 'support', key: 'fpv', label: '第一视角',
    emotionTags: ["俯冲", "高速", "肾上腺素", "追逐"],
    labels: ['第一视角', '穿越机', '贴身视角', '主观飞行'],
    enLabels: ['FPV', 'fpv drone', 'first person rig', 'pov rig'],
    tags: ['dive', 'high_speed', 'adrenaline', 'chase'] },

  // ==========================================================================
  // 5. 焦段（5）
  // ==========================================================================
  { dim: 'lens', key: 'wide_spatial', label: '广角空间',
    emotionTags: ["扩展纵深", "沉浸空间", "畸变", "开阔空间"],
    labels: ['广角空间', '广角镜头', '空间感广角'],
    enLabels: ['wide spatial', 'wide angle lens', 'wide lens'],
    tags: ['expand_depth', 'immersive_space', 'distortion', 'vast_space'] },

  { dim: 'lens', key: 'natural_35mm', label: '自然35mm',
    emotionTags: ["人眼视角", "真实", "纪实视角", "平实", "质朴"],
    labels: ['自然35mm', '标准焦', '自然视角'],
    enLabels: ['natural 35mm', '35mm', 'natural lens', 'standard lens'],
    tags: ['human_eye', 'honesty', 'neutral_lens', 'documentary_lens'] },

  { dim: 'lens', key: 'portrait_compression', label: '长焦压缩',
    emotionTags: ["背景虚化", "扁平化", "美化"],
    labels: ['长焦压缩', '人像压缩', '肖像压缩'],
    enLabels: ['portrait compression', 'portrait lens', 'telephoto compression'],
    tags: ['bokeh', 'flatten', 'flattering'] },

  { dim: 'lens', key: 'macro_detail', label: '微距细节',
    emotionTags: ["纹理细节", "极近距离"],
    labels: ['微距细节', '材质微距', '近焦细节'],
    enLabels: ['macro detail', 'macro lens', 'close focus', 'magnified detail'],
    tags: ['texture_detail', 'extreme_proximity'] },

  { dim: 'lens', key: 'telephoto', label: '远摄',
    emotionTags: ["偷窥", "远距监视", "狙击", "不可及"],
    labels: ['远摄', '长焦镜头', '远距镜头'],
    enLabels: ['telephoto', 'long lens', 'telephoto lens'],
    tags: ['voyeur', 'distant_surveillance', 'sniper', 'unreachable'] },

  // ==========================================================================
  // 6. 主体关系（6）
  // ==========================================================================
  { dim: 'relation', key: 'follows', label: '跟随',
    emotionTags: ["背后", "尾随", "第三人称", "追随"],
    labels: ['跟随', '尾随', '镜头跟随', '跟拍主体'],
    enLabels: ['camera follows', 'following shot'],
    tags: ['behind', 'trailing', 'third_person', 'pursuit'] },

  { dim: 'relation', key: 'leads', label: '引导',
    emotionTags: ["前方", "面向", "引导前行", "迎面"],
    labels: ['引导', '领着', '镜头引导', '倒退引领'],
    enLabels: ['camera leads', 'leading shot'],
    tags: ['ahead', 'face_forward', 'guiding', 'meet_headon'] },

  { dim: 'relation', key: 'discovers', label: '发现',
    emotionTags: ["揭晓", "共同揭示", "好奇", "探索"],
    labels: ['发现', '共同发现', '由远及近', '探索主体'],
    enLabels: ['camera discovers', 'discover shot'],
    tags: ['uncover', 'reveal_together', 'curiosity', 'explore'] },

  { dim: 'relation', key: 'holds', label: '静止守候',
    emotionTags: ["稳住", "停留", "耐心", "见证", "陪伴", "静候"],
    labels: ['静止守候', '守候', '等主体', '机位守候'],
    enLabels: ['camera holds', 'holding shot'],
    tags: ['steady', 'linger', 'patience', 'witness'] },

  { dim: 'relation', key: 'observes', label: '旁观',
    emotionTags: ["旁观", "疏离", "注视", "外部视角"],
    labels: ['旁观', '客观旁观', '纪录旁观', '旁观视角'],
    enLabels: ['camera observes', 'observing shot'],
    tags: ['bystander', 'detached', 'watch', 'external_view'] },

  { dim: 'relation', key: 'blocks', label: '前景遮挡',
    emotionTags: ["遮蔽", "窥孔", "隐藏", "偷看"],
    labels: ['前景遮挡', '遮挡', '窥视', '前景窥视'],
    enLabels: ['camera blocks with', 'blocking shot'],
    tags: ['occlude', 'peephole', 'hidden', 'spy'] },
];

// ============================================================================
// 反向索引与唯一性强校验
// ============================================================================

/**
 * 构建「标签 → 颗粒 id」反向索引，并在构建时强校验唯一性。
 * 若任一标签被两个不同颗粒重复使用，立即抛错（这是本体系的核心不变量）。
 * @returns {Map<string, string>} tag -> granuleId（`dim:key`）
 */
export function buildTagIndex() {
  const index = new Map();
  for (const g of SHOT_GRANULES) {
    const gid = `${g.dim}:${g.key}`;
    const allTags = [...g.labels, ...g.enLabels, ...g.tags, ...(g.emotionTags || []), ...(g.actionTags || [])];
    for (const t of allTags) {
      const norm = normalizeTag(t);
      if (!norm) continue;
      if (index.has(norm) && index.get(norm) !== gid) {
        throw new Error(
          `[shot-tag-system] 标签冲突：「${t}」同时属于 ${index.get(norm)} 与 ${gid}，` +
          `违反「标签全局不重复」约束。请裁决该标签的唯一归属。`
        );
      }
      index.set(norm, gid);
    }
  }
  return index;
}

/**
 * 归一化标签：小写、去首尾空白、英文折叠空格与连字符。
 * 用于唯一性校验（不区分大小写与空格/连字符写法差异）。
 */
export function normalizeTag(tag) {
  return String(tag)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '');
}

/**
 * 反向索引（惰性构建 + 缓存）。首次访问时构建并强校验。
 */
let _tagIndex = null;
export function getTagIndex() {
  if (!_tagIndex) _tagIndex = buildTagIndex();
  return _tagIndex;
}

// ============================================================================
// 匹配：从文本唯一确定镜头颗粒
// ============================================================================

/**
 * 英文标签的词边界增强正则：把 `-`、`_`、数字也视为边界，
 * 避免 `hand-held` 的 `hand`、`crane-up` 的 `crane` 被误拆。
 * @param {string} tag 英文标签
 */
function enBoundaryPattern(tag) {
  const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`, 'i');
}

/**
 * 按标签长度降序排序颗粒的匹配规则，实现「最长匹配优先」。
 * 避免「左摇」先于「向左摇」、「手」先于「左手」这类子串抢先。
 * @returns {Array<{granule, pattern, tag, dim}>}
 */
let _matchers = null;
function getMatchers() {
  if (_matchers) return _matchers;
  const matchers = [];
  for (const g of SHOT_GRANULES) {
    // 中文标签（子串匹配，按长度降序）
    for (const zh of g.labels) {
      matchers.push({ granule: g, tag: zh, pattern: new RegExp(escapeRegex(zh)), dim: g.dim });
    }
    // 中文情绪/剧情标签（子串匹配）
    for (const zh of (g.emotionTags || [])) {
      matchers.push({ granule: g, tag: zh, pattern: new RegExp(escapeRegex(zh)), dim: g.dim });
    }
    // 中文动作语义标签（子串匹配，脚本描述部位时的动作词）
    for (const zh of (g.actionTags || [])) {
      matchers.push({ granule: g, tag: zh, pattern: new RegExp(escapeRegex(zh)), dim: g.dim });
    }
    // 英文标签（词边界增强匹配）
    for (const en of g.enLabels) {
      matchers.push({ granule: g, tag: en, pattern: enBoundaryPattern(en), dim: g.dim });
    }
    // 特征词（英文词边界）
    for (const tg of g.tags) {
      matchers.push({ granule: g, tag: tg, pattern: enBoundaryPattern(tg), dim: g.dim });
    }
  }
  // 按标签长度降序（长标签优先），长度相同按维度顺序稳定排序
  matchers.sort((a, b) => {
    const la = a.tag.length, lb = b.tag.length;
    if (la !== lb) return lb - la;
    return dimOrder(a.dim) - dimOrder(b.dim);
  });
  _matchers = matchers;
  return matchers;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DIM_ORDER = { shot: 0, anchor: 1, rig: 2, support: 3, lens: 4, relation: 5 };
function dimOrder(dim) { return DIM_ORDER[dim] ?? 9; }

/**
 * 从文本匹配镜头颗粒，返回「命中集合」（而非单一 id）。
 *
 * 说明：即使标签全局唯一，一段自然文本仍可能同时命中多个颗粒
 * （例如「他抬起右手挥拳」同时命中 right_hand 与 hands）。
 * 因此返回按维度分组的命中集合，让上层做组合/消歧。
 *
 * @param {string} text 小说/剧本文本片段
 * @returns {{ hits: Array<{granuleId:string, dim:string, key:string, label:string, tag:string}>,
 *             byDim: Record<string, Array>, primary: object|null }}
 */
export function matchShotFromText(text) {
  if (!text) return { hits: [], byDim: {}, primary: null };
  const matchers = getMatchers();
  const hits = [];
  const byDim = {};
  // 每个维度只保留「最长命中」的若干颗粒（同一维度可能命中多个，如左手+双手）
  for (const m of matchers) {
    if (m.pattern.test(text)) {
      const gid = `${m.granule.dim}:${m.granule.key}`;
      hits.push({
        granuleId: gid,
        dim: m.granule.dim,
        key: m.granule.key,
        label: m.granule.label,
        tag: m.tag,
      });
      if (!byDim[m.granule.dim]) byDim[m.granule.dim] = [];
      // 避免同一颗粒重复记录
      if (!byDim[m.granule.dim].some(h => h.granuleId === gid)) {
        byDim[m.granule.dim].push({
          granuleId: gid,
          dim: m.granule.dim,
          key: m.granule.key,
          label: m.granule.label,
        });
      }
    }
  }
  // primary：全局「最长命中标签」优先（而非固定维度优先级）。
  // 理由：中文标签存在子串包含（如「远距监视」⊃「监视」），最长命中通常是最精确的语义。
  // 命中标签长度相同时，才回落到维度优先级（shot > anchor > rig > support > lens > relation）。
  let primary = null;
  let primaryTagLen = -1;
  for (const h of hits) {
    const len = h.tag.length;
    if (len > primaryTagLen ||
        (len === primaryTagLen && primary && dimOrder(h.dim) < dimOrder(primary.dim))) {
      primary = { granuleId: h.granuleId, dim: h.dim, key: h.key, label: h.label };
      primaryTagLen = len;
    }
  }
  return { hits, byDim, primary };
}

/**
 * 校验标签体系唯一性（供验证脚本/构建断言调用）。
 *
 * 注意：唯一性的「强约束」是「任一（归一化后的）标签至多属于一个颗粒」，
 * 由 buildTagIndex 在构建时强校验（跨颗粒重复即抛错）。本函数做**原始标签**层面的
 * 统计，报告跨颗粒重复（写法变体如 close-up/closeup 属同颗粒内部，不算重复）。
 *
 * @returns {{total:number, granuleCount:number, uniqueTags:number,
 *            ok:boolean, dupes:Array<{tag:string, granules:string[]}>}}
 */
export function verifyTagUniqueness() {
  const index = getTagIndex(); // 构建即强校验，跨颗粒冲突会抛错
  // 原始标签（不去空格/连字符）→ 颗粒 id 集合
  const rawToGranules = new Map();
  let total = 0;
  for (const g of SHOT_GRANULES) {
    const gid = `${g.dim}:${g.key}`;
    for (const t of [...g.labels, ...g.enLabels, ...g.tags, ...(g.emotionTags || []), ...(g.actionTags || [])]) {
      const raw = String(t).trim();
      if (!raw) continue;
      total++;
      if (!rawToGranules.has(raw)) rawToGranules.set(raw, new Set());
      rawToGranules.get(raw).add(gid);
    }
  }
  const dupes = [];
  for (const [tag, granules] of rawToGranules) {
    if (granules.size > 1) dupes.push({ tag, granules: [...granules] });
  }
  return {
    total,
    granuleCount: SHOT_GRANULES.length,
    uniqueTags: rawToGranules.size,
    ok: dupes.length === 0,
    dupes,
  };
}

/**
 * 获取某维度的全部颗粒 id 列表（供统计/UI）。
 */
export function listGranulesByDim(dim) {
  return SHOT_GRANULES.filter(g => g.dim === dim).map(g => `${g.dim}:${g.key}`);
}

/**
 * 统计各维度颗粒数量。
 */
export function countGranulesByDim() {
  const c = {};
  for (const g of SHOT_GRANULES) c[g.dim] = (c[g.dim] || 0) + 1;
  return c;
}
