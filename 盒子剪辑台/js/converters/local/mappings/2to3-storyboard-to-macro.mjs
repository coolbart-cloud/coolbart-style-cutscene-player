/**
 * r245 · 方向4 独立对照表：2→3 local（分镜 → 宏语言）
 * ============================================================
 * 转换器入口：local/storyboard_to_macro.js（cliCore.storyboardToMacroText = storyboardToMacro + lintMacro）
 *   分支A 结构化五区块：原样透传（_passthrough 段，translation-agent.js:1346-1509）
 *   分支B 自由文本：parseShotLine → resolveShotCameraParams → planCameraEvents/_inferCinematicCamera 富规划
 *
 * 冻结表独立性核查（r245）：
 *   - SHOT_MACRO_SHOT（大写key→宏小写shot）：原已 export（translation-agent.js:2830），可独立引用 ✓
 *   - SHOT_FRAMING（景别主体/取景语义）：原私有 const 不可引用，r245 加 export（:2878）✓
 *   - RIG 词典：shot-lexicon.js RIG_LEXICON（独立模块，matchRigByText 可引用）✓
 *   - VIEW 解析：resolveShotCameraParams 为函数而非冻结表，由映射文档记录其规则 ✓
 *   本表直接 import 上述冻结表作为映射注册表，不在此重复硬编码 15 行权威表。
 */
import { SHOT_MACRO_SHOT, SHOT_FRAMING } from '../../../translation-agent.js?v=202612292140';
import { SHOT_LEXICON } from '../../../shot-lexicon.js?v=202612292140';

export const META = {
  _meta: { role: "verification-spec", runtimeReferenced: false, actualLogic: "translation-agent.js/reverse-parse.js/cli-core.mjs", note: "本文件不被运行时代码引用，由 判据/P-l47e-mappings-verify.mjs 离线校验（数据驱动通用验证器，第66轮 L47-E 重建，取代已删除的 ._verify/r245-verify-*-local.mjs）" },
  direction: '2→3',
  label: '分镜 → 宏（local：结构化透传 / 自由文本富规划 + lint）',
  converter: 'js/converters/local/storyboard_to_macro.js',
  pipeline: 'A: _passthrough 原样透传；B: parseShotLine→resolveShotCameraParams→planCameraEvents→_inferCinematicCamera',
  frozenTables: {
    SHOT_MACRO_SHOT: 'translation-agent.js:2830（已export，15景别→宏shot值）',
    SHOT_FRAMING: 'translation-agent.js:2878（r245补export，主体/取景语义）',
    RIG_LEXICON: 'shot-lexicon.js:62（独立模块）',
  },
};

/** 由冻结表枚举 15 景别（不从手写清单取，避免遗漏）：key / 宏shot值 / 中文输入词 */
export const FREEFORM_SHOTS = Object.entries(SHOT_MACRO_SHOT).map(([key, macro]) => ({
  key,
  macro,
  cn: SHOT_LEXICON[key]?.cn || key,
  framing: SHOT_FRAMING[key] || null,
}));

export const CASES = [
  {
    id: 'structured',
    branch: 'A 结构化五区块（原样透传）',
    desc: '场景/人物/动作/镜头/字幕全部透传，缺省补默认，不丢字段',
    input: [
      '[场景]', 'type=forest time=day fog=0.2 particles=leaves', '',
      '[人物A]', 'skin=hero pos=-4,15,0',
      '0.5: wave dur=2 intensity=0.9 target=B',
      '',
      '[人物B]', 'skin=guard pos=4,15,0',
      '1.0: nod dur=1.5 intensity=0.6',
      '',
      '[镜头]',
      '0: cut shot=wide subject=A view=high dist=12 relation=observes lens=35mm support=tripod',
      '1: follow target=A',
      // 【第66轮·L47-E】原写 `orbit target=A radius=…` 被 lint 硬化拒绝（target= 只允许
      //   follow；orbit 需 center=，对准角色用 subject=）——fixture 同步为合规语法。
      '2: orbit subject=A center=-4,17,0 radius=6 startAngle=0 height=2.5',
      '',
      '[字幕]', '2: 英雄 "你好，老朋友。" dur=2',
    ].join('\n'),
    checks: [
      { el: 'scene-type', input: 'type=forest', outputField: '[场景] type=forest 原样', status: '通', kind: 'includes', expect: 'type=forest', required: true, codeRef: 'translation-agent.js:1348-1355' },
      { el: 'scene-time', input: 'time=day', outputField: 'time=day 原样', status: '通', kind: 'includes', expect: 'time=day', required: true, codeRef: 'translation-agent.js:1348-1355' },
      { el: 'scene-fog', input: 'fog=0.2', outputField: 'fog=0.2 原样', status: '通', kind: 'includes', expect: 'fog=0.2', required: true, codeRef: 'translation-agent.js:1348-1355' },
      { el: 'scene-particles', input: 'particles=leaves', outputField: 'particles=leaves 原样', status: '通', kind: 'includes', expect: 'particles=leaves', required: true, codeRef: 'translation-agent.js:1348-1355' },
      { el: 'char-skin-pos', input: 'skin=hero pos=-4,15,0', outputField: '[人物A] skin/pos 原样', status: '通', kind: 'includes', expect: 'skin=hero pos=-4,15,0', required: true, codeRef: 'translation-agent.js:1358-1370' },
      { el: 'action-dur', input: 'wave dur=2', outputField: '动作行 dur=2 原样', status: '通', kind: 'includes', expect: 'dur=2', required: true, codeRef: 'translation-agent.js:1373-1397' },
      { el: 'action-intensity', input: 'intensity=0.9', outputField: 'intensity=0.9 不压成1.0', status: '通', kind: 'includes', expect: 'intensity=0.9', required: true, codeRef: 'translation-agent.js:1373-1397（缺省才补，已有值不动）' },
      { el: 'action-face-target', input: 'target=B（face）', outputField: 'face target=B 原样', status: '通', kind: 'includes', expect: 'target=B', required: true, codeRef: 'translation-agent.js:1373-1397' },
      { el: 'camera-shot', input: 'shot=wide', outputField: 'cut shot=wide 原样', status: '通', kind: 'includes', expect: 'shot=wide', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'camera-subject', input: 'subject=A（结构化镜头行角色主体）', outputField: 'subject=A 原样透传到宏镜头行', status: '通', kind: 'includes', expect: 'subject=A', required: true, codeRef: '_structuredStoryboardToMacro：cameraLines=[...parsed.camera] 原样保留（translation-agent.js:1476 赋值、:1500 挂入[镜头]），subject 不被改写' },
      { el: 'camera-view', input: 'view=high', outputField: 'view=high 原样', status: '通', kind: 'includes', expect: 'view=high', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'camera-dist', input: 'dist=12', outputField: '显式 dist=12 原样', status: '通', kind: 'includes', expect: 'dist=12', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'camera-relation', input: 'relation=observes', outputField: 'relation=observes 原样', status: '通', kind: 'includes', expect: 'relation=observes', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'camera-lens', input: 'lens=35mm', outputField: 'lens=35mm 原样', status: '通', kind: 'includes', expect: 'lens=35mm', required: true, codeRef: 'translation-agent.js:1466-1477（结构化透传 lens/support）' },
      { el: 'camera-support', input: 'support=tripod', outputField: 'support=tripod 原样', status: '通', kind: 'includes', expect: 'support=tripod', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'follow', input: 'follow target=A', outputField: 'follow target=A 原样', status: '通', kind: 'includes', expect: 'follow target=A', required: true, codeRef: 'translation-agent.js:1466-1477' },
      { el: 'orbit', input: 'orbit subject=A center=-4,17,0 radius=6 startAngle=0 height=2.5', outputField: 'orbit 参数原样', status: '通', kind: 'includes', expect: 'orbit subject=A center=-4,17,0 radius=6 startAngle=0 height=2.5', required: true, codeRef: 'translation-agent.js:1466-1477（orbit 透传含 subject/center/radius/startAngle/height）；lint 硬化后 target= 只许 follow（第66轮 L47-E fixture 同步）' },
      { el: 'subtitle', input: '字幕「你好，老朋友。」', outputField: '[字幕] 块原样', status: '通', kind: 'includes', expect: '你好，老朋友', required: true, codeRef: 'translation-agent.js:1494-1497' },
    ],
  },
  {
    id: 'freeform-15shots',
    branch: 'B 自由文本（15景别全枚举，由 SHOT_MACRO_SHOT 冻结表驱动）',
    desc: '15 个中文景别各起一行 → 宏 shot 值；俯视→view=high；显式距离→dist=；跟移→follow；推近→rig=dolly_in；无距离不写 dist',
    // 【第66轮·L47-E】autoBuild 随已删的 r245-verify 脚本消失；改为手写输入
    //   （格式与 r249-freeform-degree 同款），覆盖本用例全部 check 的 input 语义。
    input: [
      '镜头1 (0.0-3.0s)：远景·俯视 | 人物A站立 → 固定机位',
      '镜头2 (3.0-6.0s)：远景·仰视 | 人物A站立 → 固定机位',
      '镜头3 (6.0-9.0s)：全景·平视 | 距离2.6 | 人物A挥手 → 固定机位',
      '镜头4 (9.0-12.0s)：全景·平视 | 跟移 | 人物A行走 → 跟踪镜头',
      '镜头5 (12.0-15.0s)：中景·平视 | 推近 | 人物A站立 → 推近',
      // ★ 侧面必须占景别槽（'侧面·平视'）才产出 profile+az；写成 '中景·侧面·平视'
      //   会被中景覆盖（resolveShotKeyByChinese 取主槽，第66轮实测）——那是另一条语义，
      //   不是本 check 的对象。
      '镜头6 (15.0-18.0s)：侧面·平视 | 人物A站立 → 固定机位',
    ].join('\n'),
    checks: [
      { el: 'freeform-view-down', input: '俯视', outputField: 'view=high', status: '通', kind: 'includes', expect: 'view=high', required: true, codeRef: 'resolveShotCameraParams :1667-1672；_inferCinematicCamera :2895' },
      { el: 'freeform-view-up', input: '仰视', outputField: 'view=low', status: '通', kind: 'includes', expect: 'view=low', required: true, codeRef: 'resolveShotCameraParams :1667-1672' },
      { el: 'freeform-dist-explicit', input: '静态镜头显式距离2.6', outputField: 'cut 写 dist=2.6（跟移事件不携带距离）', status: '通', kind: 'includes', expect: 'dist=2.6', required: true, codeRef: '_inferCinematicCamera :2898（explicit 才写 dist=；follow 分支不挂 dist :2959-2963）' },
      { el: 'freeform-follow', input: '跟移（不带距离）', outputField: 'follow target=A', status: '通', kind: 'includes', expect: 'follow target=A', required: true, codeRef: '_inferCinematicCamera :2959-2963' },
      { el: 'freeform-rig', input: '推近（运镜词）', outputField: 'rig rig=dolly_in', status: '通', kind: 'includes', expect: 'rig=dolly_in', required: true, codeRef: '_inferCinematicCamera :2953-2958（matchRigByText）' },
      { el: 'freeform-profile-az', input: '侧面(PROFILE)取景语义', outputField: 'profile 注入 framing.az=1.57', status: '通', kind: 'includes', expect: 'az=1.57', required: true, codeRef: 'SHOT_FRAMING.PROFILE.az :2892 → _inferCinematicCamera' },
      { el: 'freeform-no-dist', input: '未写距离的镜头', outputField: '不臆造中文距离词', status: '载体不承载', kind: 'absent', expect: /距离/, required: false, codeRef: '_inferCinematicCamera：宏文本不出现中文距离词' },
      { el: 'freeform-elev', input: 'elev（自由文本无度数时）', outputField: '无度数自由文本不臆造 elev=', status: '载体不承载', kind: 'absent', expect: /elev=/, required: false, codeRef: 'parseShotLine 仅在抽到「俯/仰N度」时产出 elevDegrees，否则 null' },
    ],
  },
  {
    // ★ r249 框架10：自由文本显式俯仰度数 → elev 弧度（不再只发定性 view）
    id: 'r249-freeform-degree',
    branch: 'B 自由文本（r249 框架10：显式俯/仰N度 → elev 弧度；侧面 → az）',
    desc: '中景·俯30度 | 距离6 → view=high elev=0.52 dist=6；侧面·平视 | 距离3 → az=1.57 dist=3',
    input: [
      '镜头1 (0-5.0s)：中景·俯30度 | 距离6 | 人物A挥手 → 固定机位',
      '镜头2 (5.0-8.0s)：侧面·平视 | 距离3 | 人物A站立 → 固定机位',
    ].join('\n'),
    checks: [
      { el: 'freeform-elev-num', input: '俯30度', outputField: 'elev=0.52（30°×π/180≈0.52rad）', status: '通', kind: 'includes', expect: 'elev=0.52', required: true, codeRef: 'parseShotLine 抽 elevDegrees → resolveShotCameraParams 转弧度 → _inferCinematicCamera elevSuffix' },
      { el: 'freeform-elev-view', input: '俯30度', outputField: '定性 view=high 保留（度数符号补定性）', status: '通', kind: 'includes', expect: 'view=high', required: true, codeRef: 'resolveShotCameraParams：无关系词时按度数符号补 angle' },
      { el: 'freeform-dist-6', input: '距离6', outputField: 'dist=6', status: '通', kind: 'includes', expect: 'dist=6', required: true, codeRef: 'resolveShotCameraParams explicit dist' },
      { el: 'freeform-side-az', input: '侧面（PROFILE）', outputField: 'az=1.57', status: '通', kind: 'includes', expect: 'az=1.57', required: true, codeRef: 'SHOT_FRAMING.PROFILE.az' },
      { el: 'freeform-side-dist', input: '距离3', outputField: 'dist=3', status: '通', kind: 'includes', expect: 'dist=3', required: true, codeRef: 'resolveShotCameraParams explicit dist' },
    ],
  },
];
