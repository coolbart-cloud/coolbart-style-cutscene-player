/**
 * r245 · 方向1 独立对照表：1→2 local（故事散文 → 分镜脚本）
 * ============================================================
 * 转换器入口：local/story_to_storyboard.js → translationEngine.convert('story','storyboard')
 *   → translation-agent.js storyToStoryboard() (:1009)
 *   → _storyToStoryboardCinematic() (:1055)，电影级 analyzer 选模板 + 确定性渲染。
 *
 * 状态约定：
 *   通          = 输入元素按契约进入输出对应字段（脚本断言，缺失即 fail）
 *   断          = 契约应通但实测丢失（脚本断言，缺失即 fail，需修）
 *   载体不承载  = 目标载体（分镜自由文本）无此槽位，不要求回显（脚本断言“不出现”，不算失败）
 *
 * 本文件只声明映射事实与测试用例，不含转换逻辑；验证脚本 r245-verify-1to2-local.mjs
 * 只调用本方向转换器，不跑整体回归。
 */

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '1→2',
  label: '故事 → 分镜（local 确定性）',
  converter: 'js/converters/local/story_to_storyboard.js',
  pipeline: 'story → cinematic-analyzer 模板选段 → _storyToStoryboardCinematic 渲染',
  outputSlots: ['景别槽', '视角槽', '距离槽', '轨迹槽', '时间区间', '动作行', '[场景]氛围行', '字幕行'],
};

/**
 * 每个 check：
 *  el        输入元素 id
 *  input     输入侧元素说明（故事散文里的什么）
 *  outputField 输出侧落到分镜的哪个字段
 *  status    通 / 断 / 载体不承载（静态判断，脚本实测复核）
 *  kind      includes | regex | absent（absent = 载体不承载，要求不出现）
 *  expect    断言值（includes 子串 / regex 源串 / absent 时为应缺席的正则或子串）
 *  required  true = 关键字段，不通则 exit 1
 *  codeRef   代码位置（file:line）
 */
export const CASES = [
  {
    id: 'greet',
    desc: '寒暄入场：步行位移→跟踪镜头；距离槽；场景中文标签；时间；动作中文',
    input: '黄昏的森林里，英雄从远处走来，向村民打招呼挥手，两人寒暄，互相鞠躬行礼。',
    checks: [
      { el: 'scene-word', input: '场景词「森林」', outputField: '[场景] 中文标签行', status: '通', kind: 'includes', expect: '森林', required: true, codeRef: 'translation-agent.js:1026-1029（sceneTypeLabel 中文标签）' },
      { el: 'time-word', input: '时间词「黄昏」', outputField: '[场景] 氛围标签行', status: '通', kind: 'includes', expect: '黄昏', required: true, codeRef: 'translation-agent.js:1021-1028（_extractAtmosphereLabels 注入）' },
      // 【第66轮·L47-E】TRACKING 槽的中文标签后续轮次由「跟移」改为「跟踪镜头」——
      //   语义（LOCOMOTION_TYPES→TRACKING）未变，断言随显示层现值同步。
      { el: 'locomotion', input: '位移「从远处走来」(walk)', outputField: '轨迹槽 → 跟踪镜头', status: '通', kind: 'includes', expect: '跟踪镜头', required: true, codeRef: 'translation-agent.js:1090,1140-1143（LOCOMOTION_TYPES→TRACKING）' },
      // 【对齐 SHOT_DISTANCE 真值 · legacy-fixes】渲染见 translation-agent.js:946 `距离${shotDist}`，
      //   shotDist 是 Number 直接插值：2.0→"2"、4.0→"4"、6.0→"6"。本表唯一渲染字符串集合=
      //   {18(EW),12(W),8(MW),5(M/PROFILE),3.5(MCU),2(CU/BIRD_EYE),1.4(CHEST_CLOSE),2.2(ECU),
      //    2.6(OTS),4(LOW),6(HIGH),1.5(POV/INSERT),0.6(MACRO)}。
      //   旧正则残留已废的 1.2（ECU Wave8 退远换长焦→2.2），且漏了新增 CHEST_CLOSE=1.4；
      //   死分支 2.0（永不渲染成 "2.0"）一并删除。小数分支排在裸 2 之前，避免前缀误吞。
      { el: 'shot-distance', input: '景别模板派生距离', outputField: '距离槽「距离N」', status: '通', kind: 'regex', expect: '距离(18|12|8|5|3\\.5|2\\.6|2\\.2|2|1\\.5|1\\.4|0\\.6|4|6)', required: true, codeRef: 'cinematic-grammar.js:97-120（SHOT_DISTANCE）；translation-agent.js:927,946（渲染）' },
      { el: 'time-range', input: '镜头时刻 cam.time', outputField: '时间区间 (x.y-z.ys)', status: '通', kind: 'regex', expect: '\\(\\d+\\.\\d+-\\d+\\.\\d+s\\)', required: true, codeRef: 'translation-agent.js:1094-1100,1154' },
      { el: 'action-cn', input: '动作词「挥手/鞠躬/走来」', outputField: '动作行中文（无英文动作名泄漏）', status: '通', kind: 'regex', expect: '挥手|鞠躬|行走', required: true, codeRef: 'translation-agent.js:1062-1069,1119-1132（ACTION_NAMES + ACTIONS.cn 回落）' },
      { el: 'action-no-en', input: '动作词', outputField: '动作行不得泄漏 attack/hit/wave 英文', status: '通', kind: 'absent', expect: /\b(attack|hit\d?|wave|bow|nod)\b/, required: true, codeRef: 'translation-agent.js:1122-1126（r244 遗留1：HAND 缺项回落 cn[0]）' },
      { el: 'char-cn-name', input: '具体角色名「村民」', outputField: '动作行归属（仅 A/B 代号）', status: '载体不承载', kind: 'absent', expect: '村民', required: false, codeRef: 'translation-agent.js:1127-1129（模板只发 A/B，散文不解析 skin）' },
      { el: 'intensity', input: '力度（散文无此 token）', outputField: '分镜无力度槽', status: '载体不承载', kind: 'absent', expect: /intensity=/, required: false, codeRef: '分镜自由文本无 intensity 槽（力度属宏层）' },
      { el: 'path-pos', input: '坐标 path/pos（散文无）', outputField: '分镜无坐标槽', status: '载体不承载', kind: 'absent', expect: /path=|pos=/, required: false, codeRef: '分镜自由文本无坐标槽（坐标属宏层）' },
    ],
  },
  {
    id: 'climax',
    desc: '高潮对决：CLIMAX 情绪→仰视；距离槽；无英文泄漏',
    input: '最终决战，两人全力爆发对决，激烈交锋，高潮顶点。',
    checks: [
      { el: 'emotion-power-view', input: '力量节拍「高潮/爆发」(CLIMAX)', outputField: '视角槽 → 仰视', status: '通', kind: 'includes', expect: '仰视', required: true, codeRef: 'translation-agent.js:1088,1146-1148（POWER_VIEW_EMOTIONS）' },
      { el: 'shot-distance', input: '景别 → 距离槽（SHOT_DISTANCE 派生）', outputField: '距离槽', status: '通', kind: 'regex', expect: /距离\d+(?:\.\d+)?/, required: true, codeRef: 'translation-agent.js:1152-1154' },
      { el: 'action-no-en', input: '战斗动作词', outputField: '无英文动作泄漏', status: '通', kind: 'absent', expect: /\b(attack|hit\d?|kick|cast)\b/, required: true, codeRef: 'translation-agent.js:1124-1126' },
    ],
  },
  {
    id: 'victory',
    desc: '胜利：VICTORY 力量节拍→仰视',
    input: '胜利时刻，众人欢呼庆祝，凯旋的喜悦笼罩全场。',
    checks: [
      { el: 'emotion-power-view', input: 'VICTORY 节拍「胜利/庆祝」', outputField: '视角槽 → 仰视', status: '通', kind: 'includes', expect: '仰视', required: true, codeRef: 'translation-agent.js:1088（POWER_VIEW_EMOTIONS.VICTORY）' },
      { el: 'action-cn', input: '「欢呼」', outputField: '动作行中文「欢呼」', status: '通', kind: 'includes', expect: '欢呼', required: true, codeRef: 'translation-agent.js:1062-1069' },
    ],
  },
  {
    id: 'face',
    desc: '看向/面对：face 中文化为「面向」，无 Aface 泄漏；字幕「」进分镜',
    input: '英雄看向村民，面对他说道：「你好。」',
    checks: [
      { el: 'face-cn', input: 'face（看向/面对）', outputField: '动作行保留原文「看向村民」（WP18-5 残句句镜不造动作标签）', status: '通', kind: 'includes', expect: '看向村民', required: true, codeRef: 'cinematic-analyzer._buildSentencePhase（残句 sourceText 原文入镜）' },
      { el: 'face-no-en', input: 'face', outputField: '无 Aface/Bface 原始英文泄漏', status: '通', kind: 'absent', expect: /Aface|Bface|face[、）]/, required: true, codeRef: 'translation-agent.js:1122-1126' },
      { el: 'subtitle', input: '台词「你好。」', outputField: '字幕行', status: '通', kind: 'includes', expect: '你好', required: true, codeRef: 'translation-agent.js:1166-1169（「」引号提取）' },
    ],
  },
  {
    id: 'castle',
    desc: '城堡场景二级可检；黎明时间',
    input: '黎明的城堡前，两人见面鞠躬行礼。',
    checks: [
      { el: 'scene-word', input: '场景词「城堡」', outputField: '[场景] 中文标签「城堡」', status: '通', kind: 'includes', expect: '城堡', required: true, codeRef: 'translation-agent.js:1026-1029' },
      { el: 'time-word', input: '时间词「黎明」', outputField: '氛围标签「黎明」', status: '通', kind: 'includes', expect: '黎明', required: true, codeRef: 'translation-agent.js:1021-1028' },
    ],
  },
  {
    // ★ r249 框架7：散文显式俯仰度数/动作时长/力度状语进入分镜自由文本行
    id: 'r249-degree-dur-intensity',
    desc: '「6米外的高处，以俯拍30度的角度，持续5秒用力地挥手」→ 俯30度 / 持续5秒 / 用力地 / 距离6',
    input: '6米外的高处，以俯拍30度的角度，持续5秒用力地挥手',
    checks: [
      { el: 'elev-degree', input: '俯拍30度', outputField: '视角槽「俯30度」（度数不丢）', status: '通', kind: 'includes', expect: '俯30度', required: true, codeRef: 'analyzer._extractProseCameraParams→cam.elevationDegrees；_storyToStoryboardCinematic viewSlot' },
      { el: 'action-dur', input: '持续5秒', outputField: '动作行切片后缀「（持续2.5秒，覆盖1/2）」（第96轮起显式时长被覆盖切片消费：k=2 各 2.5s，Σ=5s 守恒于两片）', status: '通', kind: 'includes', expect: '（持续2.5秒，覆盖1/2）', required: true, codeRef: 'cam.sliceDur/sliceIndex/sliceTotal → actionSlot（第96轮 W1-D 契约）' },
      { el: 'action-intensity', input: '用力地', outputField: '动作行力度状语「用力地」', status: '通', kind: 'includes', expect: '用力地', required: true, codeRef: 'cam.actionIntensity≥0.75 → 用力地前缀' },
      { el: 'dist', input: '6米外', outputField: '距离槽「距离6」（r248 既有）', status: '通', kind: 'includes', expect: '距离6', required: true, codeRef: 'proseDistance' },
    ],
  },
  {
    // ★ r249 框架7 反向词控制：仰拍/轻轻 负号不误触发成俯/强
    id: 'r249-neg-sign-control',
    desc: '「仰拍20度…持续3秒轻轻地挥手」→ 仰20度 / 轻轻地 / 持续3秒，不得出现俯/用力地',
    input: '6米外的高处，以仰拍20度的角度，持续3秒轻轻地挥手',
    checks: [
      { el: 'elev-neg', input: '仰拍20度', outputField: '视角槽「仰20度」（负号）', status: '通', kind: 'includes', expect: '仰20度', required: true, codeRef: 'elevationDegrees=-20' },
      { el: 'dur-neg', input: '持续3秒', outputField: '动作行「持续3秒」', status: '通', kind: 'includes', expect: '持续3秒', required: true, codeRef: 'cam.actionDuration' },
      { el: 'soft', input: '轻轻地', outputField: '动作行「轻轻地」', status: '通', kind: 'includes', expect: '轻轻地', required: true, codeRef: 'actionIntensity≤0.45 → 轻轻地' },
      { el: 'no-false-strong', input: '反向词', outputField: '不得误出「用力地/俯」', status: '载体不承载', kind: 'absent', expect: /用力地|俯\d+度/, required: true, codeRef: '仅命中对应状语才贴标签' },
    ],
  },
];
