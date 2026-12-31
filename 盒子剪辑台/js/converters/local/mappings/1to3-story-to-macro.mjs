/**
 * r245 · 方向2 独立对照表：1→3 local（故事散文 → 宏语言，跳级两段）
 * ============================================================
 * 转换器入口：local/story_to_macro.js
 *   第一段 story→storyboard（translationEngine，同方向1）；
 *   第二段 storyboard→macro 复用 2→3 富规划器 storyboardToMacroText（lib/cli-core.mjs:217，
 *   = translation-agent.storyboardToMacro + lintMacro 硬门禁），
 *   不走 engine.convert 的「关键词重建」（该路径把 intensity 压成 1.0、丢 face target/path）。
 *
 * 状态约定同 1to2：通 / 断 / 载体不承载。
 */

// 【第66轮·L47-E①】动作词表从注册表派生，不再手写 12 键清单（原清单缺第61轮四条
//   武器动作 throw_light/throw_heavy/parry_kick/dodge_weapon —— 规格与真值源漂移）。
import { ACTION_TYPE_KEYS } from '../../../node-registry.js?v=202612292140';
const ACTION_DUR_RE = new RegExp('(' + ACTION_TYPE_KEYS.join('|') + ')\\s+dur=\\d');

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '1→3',
  label: '故事 → 宏（local 两段：story→sb 中转 → 2→3 富规划器 + lint）',
  converter: 'js/converters/local/story_to_macro.js',
  pipeline: 'leg1 storyToStoryboard（中文场景标签/氛围注入）→ leg2 storyboardToMacroText（lint 硬门禁）',
  outputSlots: ['[场景] type/time/fog/particles', '[人物] face target/intensity/walk path/speed', '[镜头] shot/view/dist/rig/follow', '[字幕]'],
};

export const CASES = [
  {
    id: 'greet',
    desc: '寒暄入场：场景二级可检、face target、intensity、walk path、过肩 dist、跟移→follow',
    input: '黄昏的森林里，英雄从远处走来，向村民打招呼挥手，两人寒暄，互相鞠躬行礼。',
    checks: [
      { el: 'scene-type', input: '场景词「森林」', outputField: '[场景] type=forest', status: '通', kind: 'includes', expect: 'type=forest', required: true, codeRef: 'local/story_to_macro.js:21-31；leg2 buildSceneLines :2300-2311（中文标签→_detectSceneType）' },
      { el: 'time', input: '时间词「黄昏」', outputField: '[场景] time=dusk', status: '通', kind: 'includes', expect: 'time=dusk', required: true, codeRef: 'translation-agent.js:2542-2567（_detectSceneParams）' },
      { el: 'face-target', input: '社交朝向（打招呼/面对）', outputField: 'face target=B', status: '通', kind: 'includes', expect: 'face target=B', required: true, codeRef: 'planSocialBeats :1711-1896（社交意图→face target）' },
      { el: 'intensity', input: '社交力度（结构化清单默认 0.7/0.8，不再统一 0.9）', outputField: '动作行 intensity= 值', status: '通', kind: 'regex', expect: 'intensity=0\\.[78]', required: true, codeRef: 'WP18-5 planStructuredActionCues：非战斗 A 0.8 / B 0.7' },
      { el: 'walk-path', input: '入场位移（结构化清单默认站位 path）', outputField: 'walk path= 两点路径', status: '通', kind: 'includes', expect: 'walk path=-4,15,0;-1,15,0', required: true, codeRef: 'WP18-5 planStructuredActionCues：默认从 -4 到 -1（不再从 -6 入场）' },
      // ★ 第38轮改判：原 expect='dist=2.6'（1→2 恒发过肩、距离恒 2.6）。
      //   景别改由「动作语义」决定后，本用例的 走近/挥手/鞠躬 三段分别落到 远景/中远景/中远景，
      //   1→2 不再有这个故事的过肩镜头 ⇒ 1→3 的 dist 来自汇流副本的 fx/fov 反算（2.15）。
      //   判据守卫的不变量保留：「cut 行必须带距离槽」，不再钉死具体数值（钉死会把景别表锁回旧行为）。
      { el: 'dist', input: '距离槽（1→2 景别 → 镜头 cut 行距离）', outputField: 'cut 镜头 dist=<数值>', status: '通', kind: 'regex', expect: /dist=(8|12)/, required: true, codeRef: '_inferCinematicCamera：中远景 dist=8、远景 dist=12（WP18-5 景别策略）' },
      { el: 'follow', input: '跟移（位移模板轨迹）', outputField: 'follow target=A 运动镜头', status: '通', kind: 'includes', expect: 'follow target=A', required: true, codeRef: '_inferCinematicCamera :2959-2963（跟移→follow）' },
      { el: 'action-dur', input: '动作时长（规划器按动作类型写默认 dur，故事散文无 duration token，非散文透传）', outputField: '动作行 dur= 数值时长（动作动词行，如 wave dur=2.5；不含 fade_in/fade_out）', status: '通', kind: 'regex', expect: ACTION_DUR_RE, required: true, codeRef: '词表=ACTION_TYPE_KEYS 派生（第66轮 L47-E①，原手写 12 键缺四武器动作）；planSocialBeats:1761（wave dur=2.5 intensity=0.9）、:1818（cheer dur=2.5）、:1813（cast dur=3.0）等规划器硬编码默认时长；leg2 storyboardToMacro→composeMacroText:2215 原样挂接动作行，故事散文不解析 duration；cli-core.mjs:217 storyboardToMacroText 为薄封装，不转换 dur' },
      { el: 'skin', input: '具体角色 skin「村民」', outputField: '[人物] skin=（规划器固定 hero/guard）', status: '载体不承载', kind: 'absent', expect: /skin=villager/, required: false, codeRef: '自由文本规划器不解析散文 skin，固定 hero/guard（structured 路径才透传 skin）' },
      { el: 'pos-default', input: '散文无坐标 token（不解析散文坐标）', outputField: '默认兜底 pos=-4/4（composeMacroText 写死 A=-4,15,0 / B=4,15,0）', status: '默认兜底', kind: 'includes', expect: 'pos=-4,15,0', required: false, codeRef: 'translation-agent.js:2214（skin=hero pos=-4,15,0）、:2218（skin=guard pos=4,15,0）composeMacroText 写死默认兜底，不解析散文坐标' },
      { el: 'pos-prose', input: '散文坐标 pos（散文本无）', outputField: '不臆造散文提供的坐标（如 pos=-6）', status: '默认兜底', kind: 'absent', expect: /pos=-6/, required: false, codeRef: '散文无坐标 token，不解析；默认兜底见 composeMacroText:2214,2218' },
    ],
  },
  {
    id: 'castle',
    desc: '城堡场景二级不丢',
    input: '黎明的城堡前，两人见面鞠躬行礼。',
    checks: [
      { el: 'scene-type', input: '场景词「城堡」', outputField: 'type=castle', status: '通', kind: 'includes', expect: 'type=castle', required: true, codeRef: 'buildSceneLines :2300-2311' },
      { el: 'time', input: '「黎明」', outputField: 'time=dawn', status: '通', kind: 'includes', expect: 'time=dawn', required: true, codeRef: '_detectSceneParams' },
    ],
  },
  {
    id: 'atmos',
    desc: '雾/粒子/字幕经二级传递',
    input: '夜晚的森林里飘着薄雾，萤火虫明灭。英雄走来，说道：「好久不见。」',
    checks: [
      { el: 'time', input: '「夜晚」', outputField: 'time=night', status: '通', kind: 'includes', expect: 'time=night', required: true, codeRef: '_detectSceneParams :2542-2567' },
      { el: 'fog', input: '「薄雾」', outputField: 'fog=0.15', status: '通', kind: 'includes', expect: 'fog=0.15', required: true, codeRef: '_detectSceneParams（薄雾→0.15）' },
      { el: 'particles', input: '「萤火虫」', outputField: 'particles=fireflies', status: '通', kind: 'includes', expect: 'particles=fireflies', required: true, codeRef: '_detectSceneParams' },
      { el: 'subtitle', input: '台词「好久不见。」', outputField: '[字幕] 块', status: '通', kind: 'includes', expect: '好久不见', required: true, codeRef: 'parseSubtitleLine :1580-1613 → composeMacroText' },
    ],
  },
  {
    // ★ r249 框架8：leg1 分镜带度数/时长/力度后，leg2 透传到宏（不再回落默认 dur=2.5/intensity=0.9）
    id: 'r249-degree-dur-intensity',
    desc: '「6米外…俯拍30度…持续5秒用力地挥手」→ leg2 宏 elev=0.52 / dur=5 / intensity=0.9 / view=high / dist=6',
    input: '6米外的高处，以俯拍30度的角度，持续5秒用力地挥手',
    checks: [
      { el: 'elev', input: '俯拍30度（leg1 分镜俯30度）', outputField: '宏镜头 elev=0.52（30°→弧度）', status: '通', kind: 'includes', expect: 'elev=0.52', required: true, codeRef: 'parseShotLine.elevDegrees→resolveShotCameraParams.elevRad→_inferCinematicCamera elevSuffix' },
      { el: 'view', input: '俯30度', outputField: '定性 view=high 保留', status: '通', kind: 'includes', expect: 'view=high', required: true, codeRef: '度数符号补定性 angle' },
      { el: 'dur', input: '持续5秒', outputField: 'wave 切片两条 dur=2.5（第96轮起显式时长经覆盖切片：k=2 各 2.5s，Σ=5s 守恒）', status: '通', kind: 'includes', expect: 'wave dur=2.5', required: true, codeRef: '第96轮 W1-D/W2 契约：切片行（持续d_i秒，覆盖i/k）→ _applyExplicitActionOverride 逐片回填' },
      { el: 'intensity', input: '用力地', outputField: '主动作 intensity=0.9', status: '通', kind: 'includes', expect: 'intensity=0.9', required: true, codeRef: '显式 intensity 覆盖主动作行' },
      { el: 'dist', input: '6米外', outputField: '宏镜头 dist=6', status: '通', kind: 'includes', expect: 'dist=6', required: true, codeRef: 'resolveShotCameraParams explicit dist' },
    ],
  },
];
