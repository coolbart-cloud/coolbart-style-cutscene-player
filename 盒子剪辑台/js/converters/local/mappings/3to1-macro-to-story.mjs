/**
 * r245 · 方向5 独立对照表：3→1 local（宏语言 → 故事散文）
 * ============================================================
 * 转换器入口：local/macro_to_story.js → reverse-parse.parseBlocks + blockDataToStory（事实层渲染）
 *   与方向3结构化分支共用同一事实层，但输入是宏（动作字段+镜头字段），
 *   本表按「宏字段 → 故事表达」逐项核对。
 *
 * 状态约定：通 / 断 / 载体不承载。
 */

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '3→1',
  label: '宏 → 故事（local：parseBlocks 事实层 → renderStoryFromFacts）',
  converter: 'js/converters/local/macro_to_story.js',
  pipeline: 'parseBlocks（宏语言解析）→ blockDataToFacts → renderStoryFromFacts（reverse-parse.js）',
  outputSlots: ['开场场景+氛围', '时间线动作/力度/朝向/台词', '镜头白描收尾段'],
};

export const CASES = [
  {
    id: 'rich',
    desc: '宏动作字段(type/dur/intensity/face/target/path/pos) + 宏镜头字段(shotType/view/lens/rig/support/relation/az/elev/distance)',
    input: [
      '[场景]', 'type=forest time=day fog=0.2 particles=leaves', '',
      '[人物A]', 'skin=hero pos=-4,15,0',
      '0.5: wave dur=2 intensity=0.9 target=B',
      '1.0: face target=B',
      '2.0: walk path=-4,15,0;-1,15,0 speed=2',
      '',
      '[人物B]', 'skin=guard pos=4,15,0',
      '1.0: nod dur=1.5 intensity=0.6',
      '',
      '[镜头]',
      '0: cut shot=wide subject=A view=high dist=12 relation=observes lens=35mm support=tripod az=1.57 elev=12',
      '2: orbit target=A radius=6 startAngle=0 height=2.5',
      '',
      '[字幕]', '2: 英雄 "你好，老朋友。" dur=2',
    ].join('\n'),
    checks: [
      { el: 'action-type', input: 'wave/nod/walk 动作type', outputField: '中文动词（挥手/点头/行走）', status: '通', kind: 'includes', expect: '挥手', required: true, codeRef: 'reverse-parse.js:501,276-280（ACTIONS.cn 动词）' },
      { el: 'intensity', input: 'intensity=0.9', outputField: '力度状语「用力地」', status: '通', kind: 'includes', expect: '用力地', required: true, codeRef: 'reverse-parse.js:282-288,292（_intensityAdverb）' },
      { el: 'intensity-low', input: 'intensity=0.6', outputField: '力度状语「轻轻地」', status: '通', kind: 'includes', expect: '轻轻地', required: true, codeRef: 'reverse-parse.js:282-288（≤0.6）' },
      { el: 'face-target', input: 'face target=B', outputField: '「转向对手」', status: '通', kind: 'includes', expect: '转向对手', required: true, codeRef: 'reverse-parse.js:294-296（face→转向对手）' },
      { el: 'shot-type', input: 'shot=wide', outputField: '景别白描「画面拉开」', status: '通', kind: 'includes', expect: '画面拉开', required: true, codeRef: 'reverse-parse.js（SHOT_PHRASE，第66轮两表合一后唯一真源）' },
      { el: 'view-high', input: 'view=high', outputField: '「俯瞰」', status: '通', kind: 'includes', expect: '俯瞰', required: true, codeRef: 'reverse-parse.js:322,358（VIEW_PHRASE.high）' },
      { el: 'relation', input: 'relation=observes', outputField: '关系白描「旁观」', status: '通', kind: 'includes', expect: '旁观', required: true, codeRef: 'reverse-parse.js:333-340,364-367（RELATION_CN_PHRASE）' },
      { el: 'rig-orbit', input: 'orbit（弧线环绕）', outputField: '运镜白描「画面绕着人物缓缓转动」', status: '通', kind: 'includes', expect: '绕着人物缓缓转动', required: true, codeRef: 'reverse-parse.js:348-352（orbit→RIG_CN_PHRASE.弧线环绕）' },
      { el: 'distance', input: 'dist=12', outputField: '距离白描「适中距离」', status: '通', kind: 'includes', expect: '适中距离', required: true, codeRef: 'reverse-parse.js:369-371（12→适中）' },
      { el: 'subtitle', input: '字幕「你好，老朋友。」', outputField: '「说：『你好，老朋友。』」', status: '通', kind: 'includes', expect: '你好，老朋友', required: true, codeRef: 'reverse-parse.js:510-519,582-586' },
      { el: 'dur', input: 'dur=2/1.5', outputField: '叙事不搬 dur 碎词', status: '载体不承载', kind: 'absent', expect: /dur=/, required: false, codeRef: 'reverse-parse.js:504-506（技术参数不进叙事）' },
      { el: 'walk-path', input: 'walk path=-4,15,0;-1,15,0', outputField: '叙事不搬坐标路径', status: '载体不承载', kind: 'absent', expect: /path=|15,0/, required: false, codeRef: 'reverse-parse.js:501-506（动作只取动词/力度/朝向）' },
      { el: 'pos', input: 'pos=-4,15,0', outputField: '叙事不搬出生坐标', status: '载体不承载', kind: 'absent', expect: /pos=/, required: false, codeRef: 'reverse-parse.js:524-527（pos 仅事实采集）' },
      { el: 'lens', input: 'lens=35mm', outputField: '散文无 lens 白描槽', status: '载体不承载', kind: 'absent', expect: /lens=|35mm/, required: false, codeRef: 'reverse-parse.js:540-541 采集，_cameraPhrase:353-363 不消费' },
      { el: 'support', input: 'support=tripod', outputField: '散文无 support 白描槽', status: '载体不承载', kind: 'absent', expect: /support=|tripod/, required: false, codeRef: 'reverse-parse.js:540-541 采集，_cameraPhrase 不消费' },
      { el: 'az', input: 'az=1.57', outputField: '散文无方位角槽', status: '载体不承载', kind: 'absent', expect: /az=|1\.57/, required: false, codeRef: 'reverse-parse.js:540-541 采集，_cameraPhrase 不消费' },
      { el: 'elev', input: 'elev=12', outputField: '散文无俯仰角槽', status: '载体不承载', kind: 'absent', expect: /elev=/, required: false, codeRef: 'reverse-parse.js:540-541 采集，_cameraPhrase 不消费' },
      { el: 'orbit-geo', input: 'radius=6/startAngle=0/height=2.5', outputField: '叙事不搬环绕几何参数', status: '载体不承载', kind: 'absent', expect: /radius=|startAngle=|height=/, required: false, codeRef: 'reverse-parse.js:348-352（只取 rig 白描，几何不渲染）' },
    ],
  },
];
