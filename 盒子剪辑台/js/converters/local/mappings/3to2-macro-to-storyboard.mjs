/**
 * r245 · 方向6 独立对照表：3→2 local（宏语言 → 分镜脚本）
 * ============================================================
 * 转换器入口：local/macro_to_storyboard.js → translation-agent.macroToStoryboard(:2988)
 *   宏镜头字段 → 分镜4槽位（景别/视角/距离/轨迹）+ 动作行 + 场景行 + 字幕行。
 *
 * 状态约定：通 / 断 / 载体不承载。
 * 分镜4槽位 = 景别槽 / 视角槽 / 距离槽 / 轨迹槽。
 */

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '3→2',
  label: '宏 → 分镜（local：macroToStoryboard 确定性反译）',
  converter: 'js/converters/local/macro_to_storyboard.js',
  pipeline: 'parseBlocks → macroToStoryboard(:2988) → 分镜自由文本（4槽位+动作行+场景行+字幕行）',
  outputSlots: ['景别槽', '视角槽', '距离槽', '轨迹槽', '动作行', '场景行', '字幕行'],
};

export const CASES = [
  {
    id: 'rich',
    desc: '宏镜头全字段：shot/view/elev/distance/rig/orbit/follow/lens/support/relation/az + 动作/场景/字幕',
    input: [
      '[场景]', 'type=forest time=day fog=0.2 particles=leaves', '',
      '[人物A]', 'skin=hero pos=-4,15,0',
      '0.5: wave dur=2 intensity=0.9',
      '2.0: walk path=-4,15,0;-1,15,0 speed=2',
      '',
      '[人物B]', 'skin=guard pos=4,15,0',
      '1.0: nod dur=1.5 intensity=0.6',
      '',
      '[镜头]',
      '0: cut shot=medium subject=A view=high dist=8 lens=35mm support=tripod relation=observes',
      '2: rig rig=arc subject=A',
      '4: orbit target=A radius=6 startAngle=0 height=2.5',
      '6: follow target=A',
      '8: cut shot=close subject=A elev=12',
      '',
      '[字幕]', '2: 英雄 "你好，老朋友。" dur=2',
    ].join('\n'),
    checks: [
      { el: 'shot-medium', input: 'shot=medium', outputField: '景别槽「中景」', status: '通', kind: 'includes', expect: '中景', required: true, codeRef: 'translation-agent.js:3016-3020,3085（shotNames）' },
      { el: 'view-high', input: 'view=high', outputField: '视角槽「俯视」', status: '通', kind: 'includes', expect: '俯视', required: true, codeRef: 'translation-agent.js:3074-3078（VIEW_CN）' },
      { el: 'elev-fold', input: 'elev=12（无显式view）', outputField: '视角槽折叠「俯视」', status: '通', kind: 'includes', expect: '俯视', required: true, codeRef: 'translation-agent.js:3076-3078（elev≥8→俯视）' },
      { el: 'distance', input: 'dist=8', outputField: '距离槽「距离8」', status: '通', kind: 'includes', expect: '距离8', required: true, codeRef: 'translation-agent.js:3087,3163' },
      { el: 'rig-arc', input: 'rig=arc', outputField: '轨迹槽「弧线环绕」', status: '通', kind: 'includes', expect: '弧线环绕', required: true, codeRef: 'translation-agent.js:3092-3099（RIG_CN）' },
      { el: 'orbit-radius', input: 'orbit radius=6', outputField: '轨迹槽「环绕(半径6)」', status: '通', kind: 'includes', expect: '环绕(半径6)', required: true, codeRef: 'translation-agent.js:3100-3107' },
      { el: 'follow', input: 'follow target=A', outputField: '轨迹槽「跟随」', status: '通', kind: 'includes', expect: '跟随', required: true, codeRef: 'translation-agent.js:3108-3122' },
      { el: 'camera-extra', input: 'lens/support/relation', outputField: '括注保留（镜头=/器械=/关系=，中间产物不进4槽）', status: '通', kind: 'regex', expect: /35mm|tripod|observes/, required: true, codeRef: 'translation-agent.js:3166-3172（extras 括注：镜头=/器械=/关系=）' },
      { el: 'action-type', input: 'wave/nod/walk', outputField: '动作行中文（挥手/点头/行走）', status: '通', kind: 'includes', expect: '挥手', required: true, codeRef: 'translation-agent.js:3156-3160（ACTION_NAMES）' },
      { el: 'scene', input: 'type=forest/time=day', outputField: '场景行「森林 | 白天」', status: '通', kind: 'includes', expect: '森林', required: true, codeRef: 'translation-agent.js:3221-3245' },
      { el: 'subtitle', input: '字幕「你好，老朋友。」', outputField: '字幕行', status: '通', kind: 'includes', expect: '你好，老朋友', required: true, codeRef: 'translation-agent.js:3251-3258' },
      { el: 'intensity', input: 'intensity=0.9（wave 高强度）', outputField: '动作行力度状语回显「用力地」（r249 框架12：≥0.7→用力地，0.4~0.7 中间档不贴标签，≤0.4→轻轻地）', status: '通', kind: 'includes', expect: '用力地', required: false, codeRef: 'translation-agent.js macroToStoryboard whoDesc：intensity 阈值映射为力度状语后缀' },
      { el: 'action-dur', input: 'wave dur=2 / nod dur=1.5', outputField: '动作行时长后缀「持续N秒」（r249 框架12）', status: '通', kind: 'includes', expect: '持续2秒', required: false, codeRef: 'translation-agent.js macroToStoryboard whoDesc：duration→（持续N秒）' },
      { el: 'walk-path', input: 'walk path=/speed=', outputField: '分镜不回显坐标路径/速度', status: '载体不承载', kind: 'absent', expect: /path=|speed=|-4,15,0/, required: false, codeRef: 'translation-agent.js:3156-3160（路径/速度不进自由文本）' },
      { el: 'pos', input: 'pos=-4,15,0', outputField: '分镜不回显出生坐标', status: '载体不承载', kind: 'absent', expect: /pos=/, required: false, codeRef: '分镜自由文本无坐标槽' },
      { el: 'face-target', input: 'face target=B（本用例未给，见 face 用例）', outputField: '分镜无目标槽，不回显对手', status: '载体不承载', kind: 'absent', expect: /target=B|对着B|转向B/, required: false, codeRef: 'translation-agent.js:3156-3160（动作行只发「人物X转向」，不挂 target）' },
      { el: 'orbit-geo', input: 'startAngle=0/height=2.5', outputField: '分镜不回显环绕几何（仅半径保留括注/轨迹）', status: '载体不承载', kind: 'absent', expect: /startAngle=|height=/, required: false, codeRef: 'translation-agent.js:3100-3107（只取 radius）' },
      { el: 'rigParams', input: 'rigParams（宏扩展参）', outputField: '分镜不回显', status: '载体不承载', kind: 'absent', expect: /rigParams=/, required: false, codeRef: 'macroToStoryboard 不消费 rigParams' },
    ],
  },
  {
    id: 'view-low',
    desc: '显式 view=low（低角度仰视）回显到视角槽「仰视」（rich 用例只覆盖 view=high，本用例补 low 向）',
    input: [
      '[场景]', 'type=forest', '',
      '[人物A]', 'skin=hero',
      '',
      '[镜头]',
      '0: cut shot=medium subject=A view=low dist=8',
    ].join('\n'),
    checks: [
      { el: 'view-low', input: 'view=low（显式低角度）', outputField: '视角槽「仰视」', status: '通', kind: 'includes', expect: '仰视', required: true, codeRef: 'translation-agent.js:3088（cm.view===\'low\' → 仰视，显式 view 优先于 elev/景别默认）' },
      { el: 'view-low-shot', input: 'shot=medium', outputField: '景别槽「中景」与视角槽并列', status: '通', kind: 'includes', expect: '中景', required: true, codeRef: 'translation-agent.js:3085-3086（toMacroShotKey→shotNames.medium=中景）' },
    ],
  },
  {
    id: 'three-extra-shots',
    desc: 'macro/profile/insert 三个景别不得回落中景',
    input: [
      '[场景]', 'type=forest', '',
      '[人物A]', 'skin=hero',
      '',
      '[镜头]',
      '0: cut shot=macro subject=A',
      '2: cut shot=profile subject=A az=1.57',
      '4: cut shot=insert subject=A',
    ].join('\n'),
    checks: [
      { el: 'shot-macro', input: 'shot=macro', outputField: '景别槽「微距」（不回落中景）', status: '通', kind: 'includes', expect: '微距', required: true, codeRef: 'translation-agent.js:3026-3032 shotNames.macro（r245 补）' },
      { el: 'shot-profile', input: 'shot=profile az=1.57', outputField: '景别槽「侧面」+ 视角侧面（不回落中景）', status: '通', kind: 'includes', expect: '侧面', required: true, codeRef: 'translation-agent.js:3026-3032 shotNames.profile（r245 补）；:3090-3092 az≈90°' },
      { el: 'shot-insert', input: 'shot=insert', outputField: '景别槽「插入镜头」（不回落中景）', status: '通', kind: 'includes', expect: '插入', required: true, codeRef: 'translation-agent.js:3026-3032 shotNames.insert（r245 补）' },
      { el: 'az-side', input: 'az=1.57（≈90°）', outputField: '视角槽并入「侧面」', status: '通', kind: 'includes', expect: '侧面', required: true, codeRef: 'translation-agent.js:3080-3082（|az-1.57|<0.2 → 侧面）' },
    ],
  },
  {
    // ★ r249 框架12：az/elev 数值回显（弧度→度）+ 动作 dur/intensity 后缀
    id: 'r249-numeric-echo',
    desc: '宏 dist=6/az=1.57/elev=0.5/dur=3/intensity=0.8 → 分镜回显 侧90度/俯29度/持续3秒/用力地',
    input: [
      '[场景]', 'type=forest', '',
      '[人物A]', 'skin=hero pos=-4,15,0',
      '0.5: wave dur=3 intensity=0.8',
      '',
      '[人物B]', 'skin=guard pos=4,15,0',
      '',
      '[镜头]',
      '0: cut shot=medium subject=A dist=6 az=1.57 elev=0.5',
    ].join('\n'),
    checks: [
      { el: 'elev-num', input: 'elev=0.5（≈28.6°）', outputField: '视角槽数值「俯29度」（弧度→度，定性俯视保留）', status: '通', kind: 'includes', expect: '俯29度', required: true, codeRef: 'macroToStoryboard viewNum：elev>0→俯N度（rad×180/π 取整）' },
      { el: 'az-num', input: 'az=1.57（≈90°）', outputField: '视角槽数值「侧90度」', status: '通', kind: 'includes', expect: '侧90度', required: true, codeRef: 'macroToStoryboard viewNum：侧方位→侧N度' },
      { el: 'dist', input: 'dist=6', outputField: '距离槽「距离6」', status: '通', kind: 'includes', expect: '距离6', required: true, codeRef: 'macroToStoryboard distance 槽' },
      { el: 'action-dur', input: 'wave dur=3', outputField: '动作行「持续3秒」', status: '通', kind: 'includes', expect: '持续3秒', required: true, codeRef: 'macroToStoryboard whoDesc duration 后缀' },
      { el: 'action-intensity', input: 'intensity=0.8', outputField: '动作行力度「用力地」', status: '通', kind: 'includes', expect: '用力地', required: true, codeRef: 'macroToStoryboard whoDesc intensity≥0.7→用力地' },
    ],
  },
];
