/**
 * r245 · 方向3 独立对照表：2→1 local（分镜 → 故事散文）
 * ============================================================
 * 转换器入口：local/storyboard_to_story.js（按输入格式自适应，两分支同源不同实现）
 *   分支A 结构化五区块：parseBlocks → blockDataToStory（reverse-parse.js 事实层+渲染）
 *   分支B 自由文本：translation-agent.storyboardToStory(:1178) 文本抽取+白描
 *
 * 状态约定：通 / 断 / 载体不承载。
 */

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '2→1',
  label: '分镜 → 故事（local：结构化走事实层 / 自由文本走白描抽取）',
  converter: 'js/converters/local/storyboard_to_story.js',
  pipeline: 'A: parseBlocks→blockDataToFacts→renderStoryFromFacts（reverse-parse.js）；B: storyboardToStory（translation-agent.js:1178）',
  outputSlots: ['开场场景+氛围', '时间线动作/台词', '镜头白描收尾段'],
};

export const CASES = [
  {
    id: 'structured',
    branch: 'A 结构化五区块（事实层）',
    desc: '场景/时间/#注释/intensity/face/view/dist/relation/字幕',
    input: [
      '[场景]',
      'type=forest time=day',
      '# 薄雾，林间晨光（氛围注释）',
      '',
      '[人物A]',
      'skin=hero pos=-4,15,0',
      '0.5: wave dur=2 intensity=0.9',
      '',
      '[人物B]',
      'skin=villager pos=4,15,0',
      '1.0: nod dur=1.5 intensity=0.6',
      '',
      '[镜头]',
      '0: cut shot=wide subject=A view=high dist=12 relation=observes',
      '',
      '[字幕]',
      '2: 英雄 "你好，老朋友。" dur=2',
    ].join('\n'),
    checks: [
      { el: 'scene-label', input: 'type=forest', outputField: '开场「故事发生在森林」', status: '通', kind: 'includes', expect: '森林', required: true, codeRef: 'reverse-parse.js:453-456,572-574（sceneTypeLabel）' },
      { el: 'scene-time', input: 'time=day', outputField: '氛围「日间」', status: '通', kind: 'includes', expect: '日间', required: true, codeRef: 'reverse-parse.js:451,456（sceneAtmosphereLabels/SCENE_TIME_LABELS）' },
      { el: 'scene-comment', input: '# 林间晨光（[场景]段注释）', outputField: '开场氛围白描保留', status: '通', kind: 'includes', expect: '林间晨光', required: true, codeRef: 'reverse-parse.js:88-101,459,571-574（_collectSceneComments）' },
      { el: 'intensity-high', input: 'intensity=0.9', outputField: '力度状语「用力地」', status: '通', kind: 'includes', expect: '用力地', required: true, codeRef: 'reverse-parse.js:282-288,292（_intensityAdverb ≥0.9）' },
      { el: 'intensity-low', input: 'intensity=0.6', outputField: '力度状语「轻轻地」', status: '通', kind: 'includes', expect: '轻轻地', required: true, codeRef: 'reverse-parse.js:282-288（≤0.6）' },
      { el: 'view-high', input: 'view=high', outputField: '镜头白描「俯瞰」', status: '通', kind: 'includes', expect: '俯瞰', required: true, codeRef: 'reverse-parse.js:322,358（VIEW_PHRASE.high）' },
      { el: 'dist', input: 'dist=12', outputField: '距离白描「适中距离」', status: '通', kind: 'includes', expect: '适中距离', required: true, codeRef: 'reverse-parse.js:369-371（12→保持适中距离）' },
      { el: 'relation', input: 'relation=observes', outputField: '关系白描「旁观」', status: '通', kind: 'includes', expect: '旁观', required: true, codeRef: 'reverse-parse.js:333-340,364-367（RELATION_CN_PHRASE）' },
      { el: 'subtitle', input: '字幕「你好，老朋友。」', outputField: '散文「说：『你好，老朋友。』」', status: '通', kind: 'includes', expect: '你好，老朋友', required: true, codeRef: 'reverse-parse.js:510-519,582-586' },
      { el: 'dur', input: 'dur=2', outputField: '叙事不搬 dur 碎词', status: '载体不承载', kind: 'absent', expect: /dur=/, required: false, codeRef: 'reverse-parse.js:504-506（技术参数不进叙事）' },
      { el: 'lens-support', input: 'lens/support（事实采集但不渲染）', outputField: '散文无 lens/support 白描槽', status: '载体不承载', kind: 'absent', expect: /lens=|support=/, required: false, codeRef: 'reverse-parse.js:353-363（_cameraPhrase 不读 lens/support）' },
      { el: 'az-elev', input: 'az/elev（事实采集但不渲染）', outputField: '散文无方位/俯仰槽', status: '载体不承载', kind: 'absent', expect: /az=|elev=/, required: false, codeRef: 'reverse-parse.js:540-541 采集，_cameraPhrase 不消费' },
    ],
  },
  {
    id: 'freeform',
    branch: 'B 自由文本（白描抽取）',
    desc: '景别/视角/运镜/距离全回显，无技术词泄漏；补全中远景/仰角/鸟瞰/主观视点',
    input: [
      '镜头1 (0.0-3.0s)：远景·俯视 | 距离12 | 英雄从远处走来 → 拉镜',
      '镜头2 (3.0-6.0s)：中近景·平视 | 距离3.5 | 英雄挥手，村民点头 → 固定机位',
      '镜头3 (6.0-9.0s)：特写·仰视 | 距离2 | 英雄鞠躬 → 推近',
      '镜头4 (9.0-11.0s)：中远景·平视 | 距离8 | 两人并肩站立 → 固定机位',
      '镜头5 (11.0-13.0s)：仰角·仰视 | 距离4 | 英雄握拳 → 固定机位',
      '镜头6 (13.0-15.0s)：鸟瞰·俯视 | 距离18 | 战场全景 → 固定机位',
      '镜头7 (15.0-17.0s)：主观视点·平视 | 距离1.5 | 第一视角望去 → 固定机位',
      '字幕："你好，老朋友。"',
    ].join('\n'),
    checks: [
      { el: 'shot-wide', input: '远景', outputField: '景别白描「画面拉开」', status: '通', kind: 'includes', expect: '画面拉开', required: true, codeRef: 'translation-agent.js:1195-1203（SHOT_PHRASE.远景）' },
      { el: 'view-down', input: '俯视', outputField: '视角白描「俯瞰」', status: '通', kind: 'includes', expect: '俯瞰', required: true, codeRef: 'translation-agent.js:1204,1242（VIEW_PHRASE.俯视）' },
      { el: 'move-out', input: '拉镜', outputField: '运镜白描「画面渐渐拉开」', status: '通', kind: 'includes', expect: '画面渐渐拉开', required: true, codeRef: 'translation-agent.js:1205-1217（MOVE_PHRASE.拉镜）' },
      { el: 'move-in', input: '推近', outputField: '运镜白描「画面渐渐靠近」（不泄漏「推近」技术词）', status: '通', kind: 'includes', expect: '画面渐渐靠近', required: true, codeRef: 'translation-agent.js:1206,1245-1248' },
      { el: 'dist-phrase', input: '距离2/3.5/12', outputField: '距离白描（贴近/近处/适中）', status: '通', kind: 'regex', expect: '贴近|近处|适中', required: true, codeRef: 'translation-agent.js:1218,1238（DIST_PHRASE）' },
      { el: 'no-separator', input: '分隔符 · → |', outputField: '散文无分隔符泄漏', status: '通', kind: 'absent', expect: /[·→|]/, required: true, codeRef: 'translation-agent.js:1232,1252（原子切分后重组）' },
      { el: 'shot-medium-wide', input: '中远景', outputField: '景别白描「带出人物与环境的关系」（不泄漏「中远景」）', status: '通', kind: 'includes', expect: '带出人物与环境', absent: '中远景', required: true, codeRef: 'translation-agent.js:1192 SHOT_VIEW_RE 补「中远景」（r245 修）' },
      { el: 'shot-low-angle', input: '仰角', outputField: '景别白描「自下而上仰望人物」（不泄漏「仰角」）', status: '通', kind: 'includes', expect: '自下而上仰望人物', absent: '仰角', required: true, codeRef: 'translation-agent.js:1195-1208 SHOT_PHRASE.仰角 + SHOT_SELF_VIEW（r245 修）' },
      { el: 'shot-bird-eye', input: '鸟瞰', outputField: '景别白描「俯瞰整片场地」（不泄漏「鸟瞰」）', status: '通', kind: 'includes', expect: '俯瞰整片场地', absent: '鸟瞰', required: true, codeRef: 'translation-agent.js:1195-1208 SHOT_PHRASE.鸟瞰（r245 修）' },
      { el: 'shot-pov', input: '主观视点', outputField: '景别白描「以人物的视角观看」（不泄漏「主观视点」）', status: '通', kind: 'includes', expect: '以人物的视角观看', absent: '主观视点', required: true, codeRef: 'translation-agent.js:1195-1208 SHOT_PHRASE.主观视点（r245 修）' },
      { el: 'subtitle', input: '字幕行', outputField: '「对话片段：你好，老朋友。」', status: '通', kind: 'includes', expect: '你好，老朋友', required: true, codeRef: 'translation-agent.js:1272-1279' },
      { el: 'hash-comment', input: '#注释（自由文本无区块）', outputField: '自由文本分支不承载 #注释', status: '载体不承载', kind: 'absent', expect: /#/, required: false, codeRef: 'translation-agent.js:1226（无冒号行跳过）' },
    ],
  },
];
