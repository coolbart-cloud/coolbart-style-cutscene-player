/**
 * storyboard-ir.js — 故事→分镜的中间表示（IR）契约层（第210轮·主线一升级）
 * ============================================================
 * 存在理由（GitHub 共识印证 + 本轮实读审计）：
 *   原实现 = 单次 LLM 直接产五区块结构化分镜文本。问题：
 *     · 「情感节拍分析」「镜头规划」被压扁在一次生成里，镜头缺情绪动机
 *     · 无 IR 层，无法在「导演思维」与「目标格式」之间插入校验/修复
 *   共识做法（RainLib Beat Breakdown / Tesseract 分层 / Hitchcock Shot 模型）：
 *     LLM 先产**字段级 IR**（场景/角色/情感节拍/镜头规划/视觉契约），
 *     再由确定性代码把 IR 渲染成五区块结构化分镜。
 *
 * 本模块职责（纯代码、零 LLM、零 IO，可单测）：
 *   1. STORYBOARD_IR_SCHEMA —— IR 的 JSON Schema 声明
 *   2. normalizeStoryboardIR(ir) —— 清洗 LLM 产物（枚举归一化/缺省补全/别名解析）
 *   3. validateStoryboardIR(ir) —— 结构 + 枚举校验（conformance 硬门禁）
 *   4. renderStoryboard(ir) —— IR → 五区块结构化分镜文本（标准 Node 用语）
 *   5. renderFreeformStoryboard(ir) —— IR → 自由文本行分镜（第71轮 K2 修复，irToStoryboardText 默认出口）
 *
 * ★ 真值来源：所有枚举从 js/node-registry.js 派生，禁止本文件硬编码第二份。
 * ★ 五区块消费者契约（translation-agent.js:_parseStructuredStoryboard）：
 *     [场景] 只消费 type=；[人物X] 消费 skin=/pos= + 「数字: 动作 参数」行；
 *     [镜头] 消费镜头行；[字幕] 消费字幕行。其余字段一律渲染为 # 注释
 *     （注释行对解析器无副作用，P1-2 实测宏产物含注释块可证）。
 */

import {
  ACTIONS,
  ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20,
  SHOT_TYPES_15, LENS_5, SUPPORT_3, RELATION_6, VIEW_3,
  isActionType, isCameraType, isRigMove, matchActionKey,
} from '../node-registry.js?v=202612292140';
import { SHOT_ALIAS, ANCHOR_GROUPS, CAMERA_SUPPORT, SUBJECT_RELATION } from '../cinematic-grammar.js?v=202612292140';
import { speechSeconds } from '../time-cost.js?v=202612292140';
import { RIG_LEXICON } from '../shot-lexicon.js?v=202612292140';
import { normalizeShotKeyStrict as resolveShotKey, shotKeyToMacro } from './shot-key.js?v=202612292140';
import { normalizeAnchorKeyStrict } from './anchor-key.js?v=202612292140';
import { serializeLooks } from '../cast-looks.mjs?v=202612292140';
import { normalizeGender, normalizeAge, normalizeRole } from '../skin-resolver.mjs?v=202612292140';
import { SCENE_TYPES, canonicalizeSceneType } from './scene-types.js?v=202612292140';
import { resolveActionIdByText } from './action-grounding.mjs?v=202612292140';

/** 锚点值域（30 键，单一真源 ANCHOR_GROUPS；schema enum 与 normalize 校验共用） */
const ANCHOR_KEYS_30 = Object.keys(ANCHOR_GROUPS);

/** 移动类动作集合（必须给 path） */
const MOVEMENT_ACTIONS = new Set(
  Object.entries(ACTIONS).filter(([, m]) => m.movement === true).map(([t]) => t)
);

/** 独立 timeline 转场事件（非镜头 node type） */
const TIMELINE_TRANSITIONS = new Set(['fade_in', 'fade_out']);

/**
 * ★ 第48轮·A02（1→2 切分）：动作卡 id 形态。
 * 值域与宏侧 `nid=` **完全同源**（js/macro-system.js:484 `params.match(/nid\s*=\s*([\w-]+)/)`）：
 * 至少 1 个 [A-Za-z0-9_-] 字符。
 * 长度：nid 正则的 `+` 无上界，生产生成器（js/converters/local/_nid-group.mjs:34）
 * 产 `n` + 3 位零填充（n001…），但**值域本身不设长度上限**——此处同样不设。
 * 理由（有判据在案，不是偏好）：判据/P284-attachto-domain.cjs + 判据/manifest.json D-26 记录过
 * 「把 `n-123-ab` 截成前缀 `n` ⇒ 引用命中无关动作、零告警」的事故；截断比不截更危险。
 */
const CARD_ID_RE = /^[\w-]+$/;

/** 场景类型枚举：唯一真源见 converters/scene-types.js */
// SCENE_TYPES 由 scene-types.js 导入（保留原注释语义：与主页场景配置/影棚建筑枚举解耦）。

/**
 * SB_IR_ENUMS —— 注入 LLM prompt 的枚举全集（node-registry 派生）。
 */
export const SB_IR_ENUMS = Object.freeze({
  actionTypes: ACTION_TYPE_KEYS.slice(),
  cameraTypes: CAMERA_TYPE_KEYS.slice(),
  shotTypes: SHOT_TYPES_15.slice(),
  rigMoves: RIG_MOVES_20.slice(),
  lens: LENS_5.slice(),
  support: SUPPORT_3.slice(),
  relation: RELATION_6.slice(),
  view: VIEW_3.slice(),
  // ★ 第36轮·工单L2-c：锚点值域（30 键）进枚举注入——否则 1→2 的 LLM 只有 schema 属性名、
  //   没有合法值可选，仍会自造 head/face/eye 之类。
  anchor: ANCHOR_KEYS_30.slice(),
  sceneTypes: SCENE_TYPES.slice(),
  movementActions: [...MOVEMENT_ACTIONS],
  shotAlias: SHOT_ALIAS || {},
  /** 动作中英对照（从 ACTIONS 的 cn 派生，供「中英双向」渲染） */
  actionBilingual: Object.freeze(Object.fromEntries(
    ACTION_TYPE_KEYS.map(t => [t, (ACTIONS[t].cn || [])[0] || t])
  )),
});

// ────────────────────────────────────────────────────────────────
// 1. IR Schema 声明
// ────────────────────────────────────────────────────────────────

export const STORYBOARD_IR_SCHEMA = {
  $schema: 'storyboard-ir/v1',
  type: 'object',
  required: ['scene', 'characters', 'beats', 'shots'],
  description: '故事→分镜的中间表示。LLM 只填字段值，禁止直接写五区块文本。',
  properties: {
    scene: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: SCENE_TYPES.slice(), description: '场景类型 key' },
        mood: { type: 'string', description: '情绪基调（渲染为注释，不影响解析）' },
        time: { type: 'string', description: '时间/光线（渲染为注释）' },
        lighting: { type: 'string', description: '灯光（渲染为注释）' },
      },
    },
    characters: {
      type: 'array',
      description: '角色清单；身份 = 数组下标（A/B/C…）',
      items: {
        type: 'object',
        required: ['skin', 'pos'],
        properties: {
          skin: { type: 'string' },
          name: { type: 'string', description: '角色名（渲染为注释）' },
          pos: { type: 'array', description: '[x,y,z] 初始站位' },
          appearance: { type: 'string', description: '外形（渲染为注释）' },
          looks: {
            type: 'object',
            description: '性别/年龄/职业封闭标签与原文证据；由确定性衣橱层选皮，LLM 不直接猜 200 个皮肤 id',
            properties: {
              gender: { type: 'string', enum: ['m', 'f', 'unknown'] },
              age: { type: 'string', enum: ['young', 'adult', 'elder', 'unknown'] },
              role: { type: 'string', description: '职业/风格 style 键；不确定填 unknown' },
              style: { type: 'string', description: '可选细分风格键' },
              name: { type: 'string' },
              evidence: { type: 'string', description: '原文最短证据' },
            },
          },
        },
      },
    },
    beats: {
      type: 'array',
      description: '★情感节拍（RainLib Beat Breakdown）。每个节拍是镜头规划的输入约束',
      items: {
        type: 'object',
        required: ['at', 'emotion'],
        properties: {
          at: { type: 'number', description: '起始时间（秒）' },
          emotion: { type: 'string', description: '情感价值（如 期待/紧张/释然）' },
          intensity: { type: 'number', description: '强度 0~1' },
          note: { type: 'string', description: '叙事说明（渲染为注释）' },
        },
      },
    },
    shots: {
      type: 'array',
      description: '★镜头规划（Shot List）。每镜头必须挂到某个情感节拍',
      items: {
        type: 'object',
        required: ['at', 'cameraType'],
        properties: {
          at: { type: 'number', description: '起始时间（秒）' },
          beatIndex: { type: 'number', description: '所属节拍下标（beats 数组）' },
          cameraType: { type: 'string', enum: CAMERA_TYPE_KEYS.slice() },
          shotType: { type: 'string', description: '景别 key 或中文别名（shot/cut 语义生效）' },
          subject: { type: 'string', description: '主体角色 id（A/B/C…）' },
          // ★ 第36轮·工单L2-c：锚点显式槽。此前分镜 IR 只在 extras 注释里提到 anchor，
          //   schema 无属性 ⇒ 按 schema 生成的 LLM 不会产出；normalize 又只读 s.extras
          //   ⇒ 即便写了顶层 anchor 也被静默丢弃（第36轮实测：normalize 前后 shots[0].extras 为空）。
          //   值域 = ANCHOR_GROUPS 30 键；语义按镜头类型区分（cut/shot 取景、rig 运镜中心、
          //   follow 每帧看向、orbit/move 必须带 subject、converge/group 仅单角色退化分支）。
          anchor: {
            type: 'string',
            enum: ANCHOR_KEYS_30.slice(),
            description: '部位锚点（30 键）：cut/shot 取景对准该部位；rig 运镜中心；follow 每帧看向；'
              + 'orbit/move 必须同时写 subject；converge/group 仅单角色退化分支消费。'
              + '只在特写族或明确「对准某部位」时写，不要给 wide/medium 硬塞',
          },
          anchorEnd: {
            type: 'string',
            enum: ANCHOR_KEYS_30.slice(),
            description: '同一静态 cut/shot 内 lookAt 迁移终点锚点（宏键 anchor_end）；'
              + '仅在故事明确表现视线或对准部位在镜头时长内迁移时填写。'
              + 'follow/rig/orbit 的动态中心语义不保证按静态滑动消费。',
          },
          // ★ 第48轮·A02（1→2 切分语义）：covers = 本镜覆盖的动作卡 id 列表。
          //   1→2 是「切分」：唯一的语义判断是「某一张动作卡是否跨两个镜头」。跨了，
          //   两个镜头各自在 covers 里写同一个卡 id（同一张卡可被多镜覆盖，不是互斥分配）；
          //   没跨就不写此字段。
          //   颗粒纪律：颗粒身份只有「动作卡 id」这一种，帧（首/中/尾）只是同一
          //   (卡 × ts/te 区间) 的 3 个取样点 —— 所以本字段**不许**出现帧位/帧序号/三行结构。
          covers: {
            type: 'array',
            items: { type: 'string' },
            description: '本镜覆盖的动作卡 id 列表（宏 nid= 值域 /^[\\w-]+$/，如 ["n001","n003"]）；'
              + '一张卡跨两镜时两镜都写它；未跨镜省略此字段',
          },
          rig: { type: 'string', description: '运镜 key；仅 shot/cut/rig 三类允许' },
          dur: { type: 'number', description: '时长（秒）' },
          relation: { type: 'string', enum: RELATION_6.slice() },
          lens: { type: 'string', enum: LENS_5.slice() },
          view: { type: 'string', enum: VIEW_3.slice() },
          support: { type: 'string', enum: SUPPORT_3.slice() },
          // ★ 第248轮：显式机位数值槽（原缺失 ⇒ 故事里的「6米/俯拍30度」被折叠成
          //   view=high 等定性词，数值在 E1 阶段①丢失，E2② 拿不到 az/dist/elev）。
          //   仅当故事原文显式给出距离/方位/俯仰数值时填写，缺省省略（禁止臆造）。
          distance: { type: 'number', description: '到主体距离（格，正数）；故事显式给出才填' },
          azimuth: { type: 'number', description: '水平方位角（弧度，0=正对前侧，1.57=侧面，π=背面）；故事显式给出才填' },
          elevation: { type: 'number', description: '俯仰角（弧度，正=抬高机位向下俯，负=压低向上仰）；故事显式给出才填' },
          // ★ 第249轮·框架2：终点机位三元组（首尾机位渐变的终点）。故事给出终点位置才填，
          //   对应宏文本 az_end=/dist_end=/elev_end=；仅 move/首尾机位渐变镜头使用。
          azEnd: { type: 'number', description: '终点水平方位角（弧度）；故事给出终点方位才填，别名 az_end' },
          distEnd: { type: 'number', description: '终点到主体距离（格，正数）；故事给出终点距离才填，别名 dist_end' },
          elevEnd: { type: 'number', description: '终点俯仰角（弧度）；故事给出终点俯仰才填，别名 elev_end' },
          // ★ r252·E6（3→2）：宏侧深参透传袋。分镜IR无独立槽的宏字段（over/anchor/group/
          //   subjects/to/lookAt/center/radius/height/angle/offset/heightBias/easing/launchAz/
          //   launchAzEnd/trajectory）原样放进 extras，渲染时以宏键 `key=值` 落到镜头行，
          //   供 3→2 往返与 E4 抽取读数；不参与枚举/结构校验（不透明透传）。
          extras: { type: 'object', description: '宏侧深参透传袋（分镜IR无独立槽的字段原样保留）' },
          note: { type: 'string', description: '导演意图（渲染为注释）' },
        },
      },
    },
    actions: {
      type: 'array',
      description: '角色动作（请写顶层 actions 数组并带 charIndex；也可内联在 characters[].actions；不要内联在 shots[].actions）',
      items: {
        type: 'object',
        required: ['charIndex', 'at', 'actionType'],
        properties: {
          charIndex: { type: 'number', description: '角色下标（0=A, 1=B…）' },
          at: { type: 'number' },
          actionType: { type: 'string', enum: ACTION_TYPE_KEYS.slice() },
          // ★ 第249轮·框架1：动作时长/强度槽。IR 键 dur（=动作时长 actionDuration，秒）、
          //   intensity（=动作力度 actionIntensity，0~2）；LLM 写 actionDuration/actionIntensity
          //   别名也会在 normalizeAction 归一到 dur/intensity，渲染动作行输出 dur=/intensity=。
          dur: { type: 'number', description: '动作时长（秒，=actionDuration）；故事显式给出持续时长才填' },
          actionDuration: { type: 'number', description: '动作时长别名（秒），归一到 dur' },
          intensity: { type: 'number', description: '动作力度幅度系数（0~2，=actionIntensity；1=标准幅度，>1=夸张放大，0.5=轻柔，明显强弱才给，否则省略）' },
          actionIntensity: { type: 'number', description: '动作力度幅度系数别名（0~2），归一到 intensity' },
          target: { type: 'string', description: '目标角色 id' },
          path: { type: 'array', description: '移动类必填 [[x,y,z],...]' },
          speed: { type: 'number' },
          // ★ r252·E6：动作深参透传袋（blend/face/face_start/face_end/variant/hand_left/hand_right），
          //   分镜动作IR无独立槽，原样保留到动作行，不参与校验。
          extras: { type: 'object', description: '动作深参透传袋（分镜动作IR无独立槽的字段原样保留）' },
          note: { type: 'string', description: '表演说明（渲染为注释）' },
        },
      },
    },
    subtitles: {
      type: 'array',
      items: {
        type: 'object',
        required: ['at', 'speaker', 'text'],
        properties: {
          at: { type: 'number' },
          speaker: { type: 'string', description: '说话人 id（A/B…）' },
          text: { type: 'string' },
          dur: { type: 'number' },
        },
      },
    },
    visualContract: {
      type: 'object',
      description: '★视觉契约（跨镜头统一，渲染为注释；Tesseract L3ElementDesigner 对应物）',
      properties: {
        palette: { type: 'string' },
        lighting: { type: 'string' },
        props: { type: 'array' },
        atmosphere: { type: 'string' },
      },
    },
  },
};

/** 给 LLM 的硬规则（随 schema 一起注入 prompt） */
export const SB_IR_HARD_RULES = [
  'scene.type 必须取自 SCENE_TYPES（小写英文 key），禁止自造场景名',
  'characters 至少 1 个，每个必须有 pos:[x,y,z]；skin 仅在原文明确指定皮肤/点名角色时填写，否则省略并填写 looks 封闭标签',
  'characters[].looks 只填 gender=m|f|unknown、age=young|adult|elder|unknown、role=职业风格键或 unknown、evidence=短证据；禁止编造皮肤编号',
  'beats 至少 1 个情感节拍；shots 至少 1 个镜头',
  '每个 shot 的 cameraType 必须取自 CAMERA_TYPES；fade_in/fade_out 只能作时间线转场',
  'shotType/rig/relation/lens/view/support 必须取自对应枚举（可用中文别名，由代码归一化）',
  'actions 的 actionType 必须取自 ACTION_TYPES；移动类动作必须给 path',
  '动作/景别/运镜一律用标准英文 key（如 wave / medium / orbit），不要自造词',
  'subtitles 的 speaker 用角色 id（A/B…），text 是台词原文',
  // ★ 第48轮·A02：本文件是这个 LLM 唯一的字段宣示点（shots 的样例形状在
  //   storyboard-ir-pipeline.js:103，不在本文件、本轮不可改），故切分语义写进硬规则。
  '【1→2 切分】shots[].covers 只在一张动作卡被切到多个镜头时写：列出本镜覆盖的动作卡 id'
    + '（宏 nid= 值域，如 ["n001","n003"]），一张卡跨两镜就两镜都写它；未跨镜整个字段省略。'
    + '帧不是颗粒：禁止为「首帧/中段/尾帧」各写一项，禁止出现帧位、帧序号或三行结构',
  // ★ 第36轮·工单L2-c：锚点硬规则（与 SB_IR_ENUMS.anchor 配套：一条给值域，一条给用法）
  'anchor 只写在不写就会拍错的情况：特写族（CLOSE_UP/EXTREME_CLOSE）拍脸/手/脚等局部，'
    + '或故事明确说「对准/看向某部位」；wide/medium 等整身景别不要写。'
    + 'orbit/move 类型的镜头若写 anchor，必须同时给 subject=<角色id>（缺主语执行层会忽略锚点）',
  'anchorEnd（文本键 anchor_end）只用于同一静态镜头内视线/对准部位从 anchor 迁移到另一部位，'
    + '例如从脸移到握着信的手；没有明确镜内迁移时省略，不要给每个镜头自动补终点。'
    + 'follow/rig/orbit 不按静态 lookAt 滑动消费该字段，多人多机位应使用 group/copy/lane 结构。',
  // ★ 第100轮·W4：azimuth 是「相对被摄者正面」的方位（0=正脸）。看脸景别拍到后脑勺是
  //   标注与画面不符——特写族只允许正面区（|azimuth| ≤ 0.6 ≈ ±34°），不要写 π 附近的背面值；
  //   背面/侧后构图只允许远景/环境镜。
  'azimuth 语义是相对被摄者正面的水平方位（0=正脸，1.57=侧脸，π=背面）；'
    + 'CLOSE_UP/MEDIUM_CLOSE_UP/EXTREME_CLOSE 只取 -0.6~0.6（正面区），禁止 π 附近值；'
    + '背面/侧后方位只用于远景或环境镜',
];

// ────────────────────────────────────────────────────────────────
// 2. 归一化：清洗 LLM 产物
// ────────────────────────────────────────────────────────────────

/**
 * 景别中文/英文别名 → 规范 key（大写）。
 * ★ 第211轮·单一归一化出口：原私有同名实现已删除，改从 js/converters/shot-key.js
 *   导入（该模块零新映射表，全部从 SHOT_DISTANCE/SHOT_ALIAS/SHOT_MACRO_SHOT 派生）。
 *   ★ 大小写纪律：IR 层 shotType 一律存大写规范 key（MEDIUM/CLOSE_UP/WIDE…）；
 *     渲染到宏 shot= 时经 shotKeyToMacro 转官方小写宏值（见 renderStoryboard）。
 *   （resolveShotKey / shotKeyToMacro 已在文件头部 import，见 :31-32）
 */

/** 运镜中文别名 → 规范 key（CAMERA_RIG_LEXICON 未导出，先用 key 直配 + 常见中文） */
function resolveRigKey(v) {
  if (typeof v !== 'string' || !v) return null;
  const s = v.trim();
  if (RIG_MOVES_20.includes(s)) return s;
  const lower = s.toLowerCase().replace(/[\s-]+/g, '_');
  return RIG_MOVES_20.find(t => t === lower) || null;
}

/** 动作别名 → 规范 key（中英双向，复用 node-registry 的 matchActionKey） */
function resolveActionKey(v) {
  if (typeof v !== 'string' || !v) return null;
  if (isActionType(v)) return v;
  return matchActionKey(v);
}

function num(v) {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function vec3(v) {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const a = v.map(num);
  return a.every(x => x !== null) ? a : null;
}

function normalizeLooks(raw, index, notes) {
  if (!raw || typeof raw !== 'object') return null;
  const looks = {};

  if (raw.gender && raw.gender !== 'unknown') {
    const gender = normalizeGender(raw.gender);
    if (gender) looks.gender = gender;
    else notes.push(`characters[${index}].looks.gender 非法（${String(raw.gender).slice(0, 20)}），已落 unknown`);
  }
  if (raw.age && raw.age !== 'unknown') {
    const age = normalizeAge(raw.age);
    if (age) looks.age = age;
    else notes.push(`characters[${index}].looks.age 非法（${String(raw.age).slice(0, 20)}），已落 unknown`);
  }

  const roleRaw = raw.role || raw.style || raw.profession;
  if (roleRaw && roleRaw !== 'unknown') {
    const role = normalizeRole(roleRaw);
    if (role) {
      looks.role = role;
      looks.style = role;
    } else {
      notes.push(`characters[${index}].looks.role 未命中封闭职业词表（${String(roleRaw).slice(0, 20)}），已落 unknown`);
    }
  }

  if (raw.name) looks.name = String(raw.name).replace(/[\r\n;=]/g, '').slice(0, 20);
  if (raw.evidence) {
    looks.evidence = String(Array.isArray(raw.evidence) ? raw.evidence.join('/') : raw.evidence)
      .replace(/[\r\n;]/g, ' ')
      .slice(0, 40);
  }

  return Object.keys(looks).length ? looks : null;
}

/**
 * 归一化 LLM 产物。
 * @returns {{ ir: object, notes: string[] }}
 */
export function normalizeStoryboardIR(raw) {
  const notes = [];
  const ir = { scene: null, characters: [], beats: [], shots: [], actions: [], subtitles: [], visualContract: null };

  // ── scene ──
  const sc = raw && typeof raw.scene === 'object' && raw.scene ? raw.scene : {};
  let sceneType = typeof sc.type === 'string' ? canonicalizeSceneType(sc.type) : '';
  if (!SCENE_TYPES.includes(sceneType)) {
    if (sceneType) notes.push(`scene.type "${sc.type}" 不在枚举，回落 plains`);
    sceneType = 'plains';
  }
  ir.scene = { type: sceneType };
  if (sc.mood) ir.scene.mood = String(sc.mood).slice(0, 40);
  if (sc.time) ir.scene.time = String(sc.time).slice(0, 40);
  if (sc.lighting) ir.scene.lighting = String(sc.lighting).slice(0, 40);
  // ★ r252·问题7：确定性环境参数 env（time/weather/fog/particles）透传。
  //   E5(3→1) 经 E6 中间件二次解析时，叙事 mood/time/lighting 是注释会被 parseSceneLine 丢弃，
  //   而宏原文的环境参数必须落到可解析的 scene 参数行，facts 层才能中文化、不漏技术键。
  if (sc.env && typeof sc.env === 'object' && !Array.isArray(sc.env)) {
    const e = sc.env, out = {};
    if (e.time) out.time = String(e.time).slice(0, 40);
    if (e.weather) out.weather = String(e.weather).slice(0, 40);
    if (typeof e.fog === 'number' && Number.isFinite(e.fog)) out.fog = e.fog;
    if (e.particles) out.particles = String(e.particles).slice(0, 40);
    if (Object.keys(out).length) ir.scene.env = out;
  }

  // ── characters ──
  const rawChars = Array.isArray(raw?.characters) ? raw.characters : [];
  rawChars.forEach((c, i) => {
    if (!c || typeof c !== 'object') return;
    const pos = vec3(c.pos) || vec3(c.position) || [i === 0 ? -4 : 4, 15, 0];
    if (!vec3(c.pos) && !vec3(c.position)) notes.push(`characters[${i}].pos 缺失，补默认 [${pos}]`);
    const requestedSkin = typeof c.skin === 'string' ? c.skin.trim() : '';
    const skinDefault = !requestedSkin;
    const ch = {
      skin: requestedSkin || (i === 0 ? 'hero' : 'guard'),
      skinExplicit: !skinDefault,
      pos,
    };
    if (skinDefault) notes.push(`characters[${i}].skin 缺失，补默认 ${ch.skin}`);
    if (c.name) ch.name = String(c.name).slice(0, 20);
    if (c.appearance) ch.appearance = String(c.appearance).slice(0, 80);
    if (['none', 'mc', 'soldier', 'xbot'].includes(String(c.garment || '').toLowerCase())) {
      ch.garment = String(c.garment).toLowerCase();
    }
    const looks = normalizeLooks(c.looks, i, notes);
    if (looks) ch.looks = looks;
    if (Array.isArray(c.actions)) {
      ch.actions = c.actions.map(a => normalizeAction(a, i, notes)).filter(Boolean);
    }
    ir.characters.push(ch);
  });

  // ── beats（情感节拍）──
  const rawBeats = Array.isArray(raw?.beats) ? raw.beats : [];
  rawBeats.forEach(b => {
    if (!b || typeof b !== 'object') return;
    const at = num(b.at);
    if (at === null) return;
    const beat = { at, emotion: String(b.emotion || '中性').slice(0, 20) };
    const inten = num(b.intensity);
    if (inten !== null) beat.intensity = Math.max(0, Math.min(1, inten));
    if (b.note) beat.note = String(b.note).slice(0, 120);
    ir.beats.push(beat);
  });
  ir.beats.sort((a, b) => a.at - b.at);

  // ── shots（镜头规划）──
  const rawShots = Array.isArray(raw?.shots) ? raw.shots : [];
  rawShots.forEach((s, i) => {
    if (!s || typeof s !== 'object') return;
    const at = num(s.at);
    if (at === null) return;
    let cameraType = typeof s.cameraType === 'string' ? s.cameraType.trim() : '';
    if (!isCameraType(cameraType) && !TIMELINE_TRANSITIONS.has(cameraType)) {
      notes.push(`shots[${i}].cameraType "${s.cameraType}" 非法，回落 cut`);
      cameraType = 'cut';
    }
    const shot = { at, cameraType };
    if (s.shotType != null && s.shotType !== '') {
      const sk = resolveShotKey(s.shotType);
      if (sk) shot.shotType = sk;
      else notes.push(`shots[${i}].shotType "${s.shotType}" 无法解析为景别枚举，已丢弃`);
    }
    if (s.rig != null && s.rig !== '') {
      const rk = resolveRigKey(s.rig);
      if (rk) {
        if (['shot', 'cut', 'rig'].includes(cameraType)) shot.rig = rk;
        else notes.push(`shots[${i}].rig 仅在 shot/cut/rig 三类镜头生效，已丢弃`);
      } else notes.push(`shots[${i}].rig "${s.rig}" 非法，已丢弃`);
    }
    if (s.subject != null && s.subject !== '') shot.subject = String(s.subject).slice(0, 4);
    // ★ 第48轮·A02（1→2 切分）：covers = 本镜覆盖的动作卡 id 列表。
    //   归一化只做「不丢信息」的动作：trim + 去重 + 保输入顺序；长度不截断（见 CARD_ID_RE 注释）。
    //   形态（字符集/空串/非字符串/非数组）**不在这里剔除**——剔了校验层就再也看不见它们，
    //   irToStoryboardText 会在数据已丢的情况下照常返回 ok:true（硬约束 3 的「静默丢弃后照常 ok」）。
    //   所以非法项原样留着，由 validateStoryboardIR 点名报错。
    //   零漂移：字段未提供（undefined/null）或归一化后为空 ⇒ 不建键（不产 covers:[] / covers:undefined）。
    if (s.covers !== undefined && s.covers !== null) {
      if (!Array.isArray(s.covers)) {
        shot.covers = s.covers;                    // 非数组原样留存，交校验报「必须是数组」
      } else {
        const seen = new Set();
        const covers = [];
        for (const v of s.covers) {
          if (typeof v !== 'string') { covers.push(v); continue; }   // 非字符串原样留存，交校验报错
          const id = v.trim();
          if (!id) { covers.push(id); continue; }                    // 空串原样留存，交校验报错
          if (seen.has(id)) continue;                                // 去重：保留首次出现位置
          seen.add(id);
          covers.push(id);
        }
        if (covers.length) shot.covers = covers;
      }
    }
    const dur = num(s.dur);
    if (dur !== null && dur > 0) shot.dur = dur;
    for (const k of ['relation', 'lens', 'view', 'support']) {
      if (s[k] != null && s[k] !== '') {
        const v = String(s[k]);
        const legal = { relation: RELATION_6, lens: LENS_5, view: VIEW_3, support: SUPPORT_3 }[k];
        if (legal.includes(v)) shot[k] = v;
        else notes.push(`shots[${i}].${k} "${v}" 非法，已丢弃`);
      }
    }
    // ★ 第248轮：显式机位数值（distance/azimuth/elevation）。
    //   接受 IR 键（distance/azimuth/elevation）与宏文本别名（dist/az/elev）两种口径，
    //   供 E6 逆向（cm.distance/azimuth/elevation 回灌）与手写结构化分镜往返；非法即丢弃。
    const NUM_ALIASES = { distance: ['distance', 'dist'], azimuth: ['azimuth', 'az'], elevation: ['elevation', 'elev'] };
    for (const [canon, aliases] of Object.entries(NUM_ALIASES)) {
      const rawVal = aliases.map(a => s[a]).find(v => v != null && v !== '');
      const n = num(rawVal);
      if (n === null) continue;
      if (canon === 'distance' && !(n > 0)) { notes.push(`shots[${i}].distance=${rawVal} 非正数，已丢弃`); continue; }
      shot[canon] = n;
    }
    // ★ 第249轮·框架2：终点机位三元组（azEnd/distEnd/elevEnd，别名 az_end/dist_end/elev_end）。
    //   仅故事/分镜显式给出终点位置才填；distEnd 必须为正数格。
    const END_ALIASES = { azEnd: ['azEnd', 'az_end'], distEnd: ['distEnd', 'dist_end'], elevEnd: ['elevEnd', 'elev_end'] };
    for (const [canon, aliases] of Object.entries(END_ALIASES)) {
      const rawVal = aliases.map(a => s[a]).find(v => v != null && v !== '');
      const n = num(rawVal);
      if (n === null) continue;
      if (canon === 'distEnd' && !(n > 0)) { notes.push(`shots[${i}].distEnd=${rawVal} 非正数，已丢弃`); continue; }
      shot[canon] = n;
    }
    // ★ r252·E6：extras 不透明透传（只剔 null/非有限数，不改键名、不校验枚举），
    //   保证宏侧深参在二次归一化（irToStoryboardText 内部二次调用）后仍存活。
    if (s.extras && typeof s.extras === 'object' && !Array.isArray(s.extras)) {
      const ex = {};
      for (const [k, v] of Object.entries(s.extras)) {
        if (v == null) continue;
        if (typeof v === 'number' && !Number.isFinite(v)) continue;
        ex[k] = v;
      }
      if (Object.keys(ex).length) shot.extras = ex;
    }
    // ★ 第36轮·工单L2-c：顶层 `anchor` 归一到 extras.anchor（放在 extras 之后，合并而非覆盖）。
    //   为什么放 extras 而不是新开独立槽：anchor 在分镜契约里没有第 5 槽位，
    //   extras 是「宏侧深参原样透传」的既定出口，渲染时自动成 `anchor=` token，
    //   3→2 往返与 2→3 抽取都能读到。非法值不猜：丢 + notes 留痕（与 shotType 同口径）。
    if (s.anchor != null && s.anchor !== '') {
      const av = String(s.anchor).trim();
      if (ANCHOR_KEYS_30.includes(av)) {
        shot.extras = Object.assign({}, shot.extras || {}, { anchor: av });
      } else {
        notes.push(`shots[${i}].anchor "${av}" 不是 30 个合法锚点之一，已丢弃`);
      }
    }
    // 第106轮 W1：anchorEnd 是分镜层一等字段；兼容 snake_case 与 extras 透传袋。
    // 合法值归一为 canonical id；非法值保留到显式槽，由 validateStoryboardIR 报为可修复错误，
    // 不渲染进宏文本（irToStoryboardText 遇 validation error 会中止输出）。
    const anchorEndRaw = s.anchorEnd ?? s.anchor_end
      ?? s.extras?.anchorEnd ?? s.extras?.anchor_end;
    if (anchorEndRaw != null && String(anchorEndRaw).trim() !== '') {
      const ev = String(anchorEndRaw).trim();
      const canonicalEnd = normalizeAnchorKeyStrict(ev);
      shot.anchorEnd = canonicalEnd || ev;
      if (shot.extras) {
        delete shot.extras.anchorEnd;
        delete shot.extras.anchor_end;
        if (Object.keys(shot.extras).length === 0) delete shot.extras;
      }
    }
    if (s.beatIndex != null && Number.isInteger(+s.beatIndex)) shot.beatIndex = +s.beatIndex;
    if (s.note) shot.note = String(s.note).slice(0, 120);
    ir.shots.push(shot);
  });
  ir.shots.sort((a, b) => a.at - b.at);

  // ── actions（顶层挂角色下标）──
  const rawActions = Array.isArray(raw?.actions) ? raw.actions : [];
  rawActions.forEach((a, i) => {
    // ★ r244 修复：归一化幂等。首次归一化已把 charIndex 改写为 _charIndex，
    //   irToStoryboardText 内部会第二次调用本函数；若只认 charIndex，
    //   二次归一化会把全部顶层动作判为「无法归属角色」整批丢弃（实测 E1 三次 0 动作行）。
    const ci = num(a?.charIndex ?? a?._charIndex);
    if (ci === null || ci < 0) {
      notes.push(`actions[${i}].charIndex 缺失或非法，该动作无法归属角色，已丢弃`);
      return;
    }
    const na = normalizeAction(a, ci, notes, i);
    if (na) {
      na._charIndex = ci;   // ★ 渲染时按此归并到 [人物X] 区块
      ir.actions.push(na);
    }
  });

  // ── subtitles ──
  const rawSubs = Array.isArray(raw?.subtitles) ? raw.subtitles : [];
  rawSubs.forEach(s => {
    if (!s || typeof s !== 'object') return;
    const at = num(s.at);
    if (at === null || !s.text) return;
    const sub = { at, speaker: String(s.speaker || 'A').slice(0, 4), text: String(s.text).slice(0, 60) };
    const dur = num(s.dur);
    if (dur !== null && dur > 0) sub.dur = dur;
    ir.subtitles.push(sub);
  });
  ir.subtitles.sort((a, b) => a.at - b.at);

  // ── visualContract ──
  const vc = raw?.visualContract;
  if (vc && typeof vc === 'object') {
    ir.visualContract = {};
    if (vc.palette) ir.visualContract.palette = String(vc.palette).slice(0, 60);
    if (vc.lighting) ir.visualContract.lighting = String(vc.lighting).slice(0, 60);
    if (vc.atmosphere) ir.visualContract.atmosphere = String(vc.atmosphere).slice(0, 60);
    if (Array.isArray(vc.props)) ir.visualContract.props = vc.props.map(p => String(p).slice(0, 30)).slice(0, 8);
  }

  return { ir, notes };
}

/** 归一化单条动作（charIndex 用于错误定位；顶层 actions 走 idx 分支） */
function normalizeAction(a, charIndex, notes, topIdx = null) {
  if (!a || typeof a !== 'object') return null;
  // WP31：兼容 time 别名（与 actionType 兼容 type、dur 兼容 actionDuration 同源），
  // 避免模型写 time 时整条动作在归一化被无声吞掉（硬约束3：不静默丢弃后照常 ok）。
  const at = num(a.at ?? a.time);
  const actionType = resolveActionKey(a.actionType ?? a.type);
  if (!actionType) {
    notes.push(`动作 "${a.actionType ?? a.type}" 无法解析为 ${ACTION_TYPE_KEYS.length} 个合法动作之一，已丢弃`);
    return null;
  }
  const out = { at: at === null ? null : at, actionType };
  if (at === null) {
    notes.push(`动作 "${actionType}" 缺合法起始时间 at（秒），保留该动作交 validateStoryboardIR 报错进入修复，不静默丢弃`);
  }
  // ★ 第249轮·框架1：actionDuration 别名归一到 dur（动作时长，秒）。
  const dur = num(a.dur ?? a.actionDuration);
  if (dur !== null && dur > 0) out.dur = dur;
  if (a.target != null && a.target !== '') out.target = String(a.target).slice(0, 4);
  // ★ 第243轮：保留动作 intensity（原被剥离，renderStoryboard 本就支持输出 intensity=）
  // ★ 第249轮·框架1：actionIntensity 别名归一到 intensity。
  // ★ 第92轮：钳制 0~1 改为 0~2。Node 手册 04-intensity §1：1.0 标准幅度、>1 夸张放大；
  //   执行层消费端最大实值 2.0（cut-player.js exaggerated 预设 uppercut intensity=2.0）。
  //   旧钳制 0~1 把夸张力度全部压平，与手册口径冲突（一词一义违规）。
  const inten = num(a.intensity ?? a.actionIntensity);
  if (inten !== null) out.intensity = Math.max(0, Math.min(2, inten));
  if (MOVEMENT_ACTIONS.has(actionType)) {
    const path = Array.isArray(a.path) ? a.path.map(vec3) : null;
    if (path && path.every(Boolean) && path.length >= 2) {
      out.path = path;
    } else {
      // WP31：不在归一化阶段删除动作（原实现删动作后 conformance/lint 对残存 IR 判通过，造成假绿与动作越转越少）。
      // 不写非法 path、不伪造坐标，保留动作交 validateStoryboardIR 硬门禁报错进入 repair_loop。
      notes.push(`移动类动作 ${actionType} 缺合法 path（≥2 个 [x,y,z]），保留该动作交校验报错进入修复（不静默丢弃）`);
    }
    const sp = num(a.speed);
    if (sp !== null && sp > 0) out.speed = sp;
  }
  // ★ r252·E6：动作 extras 不透明透传（blend/face/face_start/face_end/variant/hand_left/right）
  // ★ 第97轮 W3：extras 透传先**剥掉 coverIndex/coverTotal 两个保留键**——旧实现先透传后校验，
  //   顶层没有 cover 而 extras 带非法值（如 5/2）时原样流入 out.extras，渲染成「覆盖5/2」
  //   且下游 parseShotLine 读回 null（实测复现）。交给下方统一校验块处理。
  if (a.extras && typeof a.extras === 'object' && !Array.isArray(a.extras)) {
    const ex = {};
    for (const [k, v] of Object.entries(a.extras)) {
      if (k === 'coverIndex' || k === 'coverTotal') continue; // 第97轮 W3：保留键，统一校验
      if (v == null) continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      ex[k] = v;
    }
    if (Object.keys(ex).length) out.extras = Object.assign({}, out.extras || {}, ex);
  }
  // ★ 第96轮 W3-C / 第97轮 W3：覆盖切片标记**单点校验**（顶层优先 + extras 兜底），
  //   收进 extras（数值对，1-based；k≥2 且 1≤i≤k 的整数才收）。
  //   来源合并语义：顶层给键即顶层优先（含顶层非法→丢弃，不与 extras 拼半对）；
  //   顶层缺该键时用 extras 的值。非法组合（非整数、k<2、i<1、i>k、非有限数）丢弃全部并 note，
  //   不保留半对——不进硬门禁（validateStoryboardIR 不因覆盖标记增删红项），坏标记退回普通拍法。
  {
    const _extI = a.extras ? num(a.extras.coverIndex) : null;
    const _extK = a.extras ? num(a.extras.coverTotal) : null;
    const _hasTopI = a.coverIndex != null, _hasTopK = a.coverTotal != null;
    const covI = _hasTopI ? num(a.coverIndex) : _extI;
    const covK = _hasTopK ? num(a.coverTotal) : _extK;
    if (covI != null || covK != null) {
      const valid = covI != null && covK != null
        && Number.isInteger(covI) && Number.isInteger(covK)
        && covK >= 2 && covI >= 1 && covI <= covK;
      if (valid) {
        out.extras = Object.assign({}, out.extras || {}, { coverIndex: covI, coverTotal: covK });
      } else {
        notes.push(`动作 ${actionType} 覆盖标记非法（coverIndex=${a.coverIndex ?? _extI}/coverTotal=${a.coverTotal ?? _extK}），已丢弃（按普通拍法）`);
      }
    }
  }
  if (a.note) out.note = String(a.note).slice(0, 120);
  return out;
}

// ────────────────────────────────────────────────────────────────
// 3. 校验（conformance）
// ────────────────────────────────────────────────────────────────

/**
 * ★ 第99轮 W1：时间轴确定性自动修复（纯函数、不改入参、零 IO、幂等）。
 *
 * 存在理由（实测 857 字对话故事 1→2 API 31.8s 后降级本地）：
 *   LLM 产出的镜头/动作/字幕内容合法，但字幕 `at` 偏后或镜长少 1~2s，导致
 *   `validateStoryboardIR` 的字幕余量 / 一次性动作越界两条时间门禁不过；repair_loop
 *   让模型整篇重写 2 轮仍不收敛，整步降级本地规则引擎（继发整屏过肩，见 W2/W3）。
 *
 * 修法（只修两类可机械修复的时间余量，不动任何内容/顺序/枚举）：
 *   · 对每个有 dur 的镜头按数组序检查：镜头窗内每条字幕需
 *     `(sub.at - shot.at) + speechSeconds(sub.text) + 0.05`，每个非移动类一次性动作需
 *     `(a.at - shot.at) + a.dur + 0.05`；取最大值为 needEnd。
 *   · 若 needEnd > 镜尾 + 0.05：宿主镜 dur 延长到 ceil(needEnd*10)/10，delta 加到
 *     其后的所有 shots[].at / actions[].at / characters[].actions[].at / subtitles[].at /
 *     beats[].at（at >= 旧镜尾者统一右移，保持相对间隔）——字幕相对镜头起点的语义位置不变。
 *   · 不改 `validateStoryboardIR` 本身（直接调用门禁照旧报错）；缺 dur 的镜头跳过。
 *
 * @param {object} ir 归一化后的 IR
 * @returns {{ir:object, fixes:string[]}} 新 IR（深拷贝）与修复记录
 */
export function autoRepairTimeline(ir) {
  if (!ir || typeof ir !== 'object') return { ir, fixes: [] };
  let out;
  try { out = JSON.parse(JSON.stringify(ir)); } catch (e) { return { ir, fixes: [] }; }
  const fixes = [];
  const shots = Array.isArray(out.shots) ? out.shots : [];
  const subs = Array.isArray(out.subtitles) ? out.subtitles : [];
  const actions = Array.isArray(out.actions) ? out.actions : [];
  const beats = Array.isArray(out.beats) ? out.beats : [];
  const charActions = [];
  for (const c of (Array.isArray(out.characters) ? out.characters : [])) {
    if (c && Array.isArray(c.actions)) charActions.push(...c.actions);
  }
  const r1 = (n) => Math.round(n * 10) / 10;
  const EPS = 1e-6;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    if (!s || typeof s.at !== 'number' || !Number.isFinite(s.at)
      || typeof s.dur !== 'number' || !Number.isFinite(s.dur) || !(s.dur > 0)) continue;
    const start = s.at;
    const oldDur = s.dur;
    const end = start + oldDur;
    let needEnd = end;
    for (const sub of subs) {
      if (!sub || typeof sub.at !== 'number' || !Number.isFinite(sub.at) || typeof sub.text !== 'string') continue;
      if (sub.at < start - EPS || sub.at >= end - EPS) continue;
      const sp = speechSeconds(sub.text);
      if (sp > 0) needEnd = Math.max(needEnd, (sub.at - start) + sp + 0.05);
    }
    for (const a of actions) {
      if (!a || typeof a.at !== 'number' || !Number.isFinite(a.at)
        || typeof a.dur !== 'number' || !Number.isFinite(a.dur)) continue;
      if (a.at < start - EPS || a.at >= end - EPS) continue;
      if (MOVEMENT_ACTIONS.has(a.actionType ?? a.type)) continue;   // 与门禁同口径：移动类豁免
      needEnd = Math.max(needEnd, (a.at - start) + a.dur + 0.05);
    }
    if (needEnd > end + 0.05) {
      const newDur = Math.ceil(needEnd * 10) / 10;
      const delta = r1(newDur - oldDur);
      if (!(delta > 0)) continue;
      s.dur = newDur;
      for (let j = i + 1; j < shots.length; j++) {
        const sj = shots[j];
        if (sj && typeof sj.at === 'number' && Number.isFinite(sj.at)) sj.at = r1(sj.at + delta);
      }
      for (const a of actions.concat(charActions)) {
        if (a && typeof a.at === 'number' && Number.isFinite(a.at) && a.at >= end - EPS) a.at = r1(a.at + delta);
      }
      for (const sub of subs) {
        if (sub && typeof sub.at === 'number' && Number.isFinite(sub.at) && sub.at >= end - EPS) sub.at = r1(sub.at + delta);
      }
      for (const b of beats) {
        if (b && typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= end - EPS) b.at = r1(b.at + delta);
      }
      fixes.push(`shot[${i}] dur ${oldDur}→${newDur}s（+${delta}s）`);
    }
  }
  return { ir: out, fixes };
}

/**
 * 结构 + 枚举校验。返回错误数组，空 = 通过。
 * @param {object} ir 已归一化的 IR
 * @returns {string[]}
 */
const _validActionPath = (p) => Array.isArray(p) && p.length >= 2
  && p.every(pt => Array.isArray(pt) && pt.length === 3 && pt.every(n => typeof n === 'number' && Number.isFinite(n)));

export function validateStoryboardIR(ir) {
  const errs = [];
  if (!ir || typeof ir !== 'object') return ['IR 不是对象'];
  if (!ir.scene || typeof ir.scene.type !== 'string') errs.push('scene.type 缺失');
  else if (!SCENE_TYPES.includes(ir.scene.type)) errs.push(`scene.type "${ir.scene.type}" 非法`);
  if (!Array.isArray(ir.characters) || ir.characters.length === 0) {
    errs.push('characters 必须是非空数组');
  } else {
    ir.characters.forEach((c, i) => {
      const tag = `characters[${i}]`;
      if (typeof c.skin !== 'string' || !c.skin) errs.push(`${tag}.skin 缺失`);
      if (!Array.isArray(c.pos) || c.pos.length !== 3 || !c.pos.every(Number.isFinite)) {
        errs.push(`${tag}.pos 必须是 [x,y,z] 有限数数组`);
      }
      (c.actions || []).forEach((a, j) => {
        if (typeof a.at !== 'number' || !Number.isFinite(a.at)) errs.push(`${tag}.actions[${j}].at 非有限数`);
        if (!isActionType(a.actionType)) errs.push(`${tag}.actions[${j}].actionType 非法 "${a.actionType}"`);
        if (MOVEMENT_ACTIONS.has(a.actionType) && !_validActionPath(a.path)) {
          errs.push(`${tag}.actions[${j}] 移动类动作 ${a.actionType} 缺少合法 path（至少 2 个 [x,y,z] 有限数值点）；请按角色起始 pos 与目标站位补齐真实移动路径，不得省略`);
        }
      });
    });
  }
  if (!Array.isArray(ir.beats) || ir.beats.length === 0) errs.push('beats 必须是非空数组（至少 1 个情感节拍）');
  else ir.beats.forEach((b, i) => {
    if (typeof b.at !== 'number' || !Number.isFinite(b.at)) errs.push(`beats[${i}].at 非有限数`);
    if (typeof b.emotion !== 'string' || !b.emotion) errs.push(`beats[${i}].emotion 缺失`);
  });
  if (!Array.isArray(ir.shots) || ir.shots.length === 0) errs.push('shots 必须是非空数组（至少 1 个镜头）');
  else ir.shots.forEach((s, i) => {
    const tag = `shots[${i}]`;
    if (typeof s.at !== 'number' || !Number.isFinite(s.at)) errs.push(`${tag}.at 非有限数`);
    if (!isCameraType(s.cameraType) && !TIMELINE_TRANSITIONS.has(s.cameraType)) {
      errs.push(`${tag}.cameraType 非法 "${s.cameraType}"`);
    }
    if ('rig' in s && !isRigMove(s.rig)) errs.push(`${tag}.rig 非法 "${s.rig}"`);
    if ('shotType' in s && !SHOT_TYPES_15.includes(s.shotType)) errs.push(`${tag}.shotType 非法 "${s.shotType}"`);
    if (s.anchorEnd != null && s.anchorEnd !== '' && !ANCHOR_KEYS_30.includes(s.anchorEnd)) {
      errs.push(`${tag}.anchorEnd 非法锚点 "${s.anchorEnd}"：必须是 30 个合法锚点 id 或可归一别名`);
    }
    // ★ 第48轮·A02：covers 每项必须是合法动作卡 id（宏 nid= 值域），非法项点名报错、不静默丢。
    if ('covers' in s) {
      if (!Array.isArray(s.covers)) {
        errs.push(`${tag}.covers 必须是数组（动作卡 id 列表），实为 ${typeof s.covers}`);
      } else {
        s.covers.forEach((v, j) => {
          if (typeof v !== 'string') {
            errs.push(`${tag}.covers[${j}] 非法动作卡 id ${JSON.stringify(v)}：必须是字符串`);
          } else if (!CARD_ID_RE.test(v)) {
            errs.push(`${tag}.covers[${j}] 非法动作卡 id ${JSON.stringify(v)}：`
              + '须匹配宏 nid= 值域 /^[\\w-]+$/（如 "n001"，非空、只含字母数字下划线连字符）');
          }
        });
      }
    }
  });
  // ★ 第92轮：时间 conformance 两项（硬门禁，报错进 repair_loop 定向修正）。
  //   口径单一真源 = js/time-cost.js（语速 8 字/秒 + 1s 起收）。
  //   缺 dur 数据的镜头不查（缺数据不臆造，不猜镜尾）。
  //   ★ 第92轮复核：镜长窗 [2.5,8] 不进硬门禁——合法短插镜（dur=2）与既有预设/测试
  //     语料大量使用 2s 镜，硬卡会打挂正常管线（P-text-convert-paths/r218 实证）；
  //     镜长分布仍由 rhythm 回检只读观测 + shot prompt 软约束。
  if (Array.isArray(ir.shots) && ir.shots.length > 0) {
    const _host = (t) => ir.shots.find(s =>
      typeof s.at === 'number' && typeof s.dur === 'number' && s.dur > 0
      && t >= s.at - 1e-6 && t < s.at + s.dur);
    // ① 台词秒数 vs 起点-镜尾余量
    //   ★ 第94轮 W2-C：由「sp > 整镜长」改为「sp > 自 at 起到镜尾的余量」——只拦
    //     "按现状无法成立"：字幕落镜中后段且余量装不下台词（改前放行、改后必拦；
    //     把 at 提前到镜首即可通过 ⇒ 不误杀任何合法排法）。at 在镜首时与旧口径等价
    //     （avail = host.dur），既有样例凡字幕在镜首者零变化。
    //   仍不加 >8s 硬门禁：9s 长镜独白 + at=镜首按现行契约合法（E9 实证）。
    // ③ 落镜检查（第95轮）：at 找不到任何镜头窗 → 报错而非静默放行（旧版 return）。
    //   缺 dur 的镜头按「下一镜起点」推窗；推不出的末尾缺 dur 镜不查（缺数据不臆造）。
    const _hostLoose = (t) => ir.shots.findIndex((s, i) => {
      if (typeof s.at !== 'number' || !Number.isFinite(s.at)) return false;
      const end = (typeof s.dur === 'number' && s.dur > 0) ? s.at + s.dur
        : (ir.shots[i + 1] && typeof ir.shots[i + 1].at === 'number' ? ir.shots[i + 1].at : Infinity);
      return t >= s.at - 1e-6 && t < end;
    });
    // ④ speaker 白名单（第95轮）：speaker 契约是角色 id（A/B…），也可写角色名；
    //   对不上任何角色 → 报错（旧版静默放行，台词整体挂错人无感知）。
    const _speakerOk = (spk) => {
      const s = String(spk || '').trim();
      if (!s) return false;
      if (ir.characters.some((_, i) => charId(i) === s.toUpperCase())) return true;
      return ir.characters.some(c => c.name && String(c.name) === s);
    };
    (ir.subtitles || []).forEach((sub, j) => {
      if (!_speakerOk(sub.speaker)) {
        errs.push(`subtitles[${j}] speaker "${sub.speaker}" 不在角色表内（${ir.characters.length} 个角色：${ir.characters.map((_, i) => charId(i)).join('/')}，或直接写角色名）`);
        return;
      }
      const host = _host(sub.at);
      if (!host) {
        if (_hostLoose(sub.at) >= 0) return; // 落在缺 dur 镜内：余量无法计算，不臆造
        errs.push(`subtitles[${j}] at=${Number.isFinite(sub.at) ? +sub.at.toFixed(2) : sub.at}s 不落在任何镜头窗内`);
        return;
      }
      const sp = speechSeconds(sub.text);
      const avail = host.dur - (sub.at - host.at);
      if (sp > avail + 0.05) {
        errs.push(`subtitles[${j}] 台词需 ${sp}s（语速口径 time-cost.js），自 at 起到镜尾仅余 ${+avail.toFixed(2)}s（镜头 dur=${host.dur}s）——字幕起点过晚或镜长不足`);
      }
    });
    // ② 动作越出镜头尾
    //   ★ 第92轮复核：移动类（walk/run/fly…）豁免——走位跨切点是合法语法
    //     （角色继续走、镜头切走，P-m32-carrier 实证）；硬卡只对表演型一次性动作。
    (ir.actions || []).forEach((a, j) => {
      if (typeof a.at !== 'number' || !Number.isFinite(a.at)) {
        errs.push(`actions[${j}] ${a.actionType || ''} at 非有限数`);
        return;
      }
      if (MOVEMENT_ACTIONS.has(a.actionType ?? a.type) && !_validActionPath(a.path)) {
        errs.push(`actions[${j}] 移动类动作 ${a.actionType ?? a.type} 缺少合法 path（至少 2 个 [x,y,z] 有限数值点）；请按角色起始 pos 与目标站位补齐真实移动路径，不得省略`);
      }
      if (typeof a.dur !== 'number') return;
      if (MOVEMENT_ACTIONS.has(a.actionType ?? a.type)) return;
      const host = _host(a.at);
      if (!host) {
        if (_hostLoose(a.at) >= 0) return;
        errs.push(`actions[${j}] ${a.actionType ?? a.type} at=${Number.isFinite(a.at) ? +a.at.toFixed(2) : a.at}s 不落在任何镜头窗内`);
        return;
      }
      const end = a.at + a.dur;
      if (end > host.at + host.dur + 0.05) {
        errs.push(`actions[${j}] ${a.actionType ?? a.type} 结束 ${+end.toFixed(2)}s > 所在镜头尾 ${+(host.at + host.dur).toFixed(2)}s`);
      }
    });
  }
  return errs;
}

// ────────────────────────────────────────────────────────────────
// 4. 渲染：IR → 五区块结构化分镜
// ────────────────────────────────────────────────────────────────

/** 角色下标 → 区块 id（0→A, 1→B…） */
const charId = i => String.fromCharCode(65 + i);

/**
 * IR → 五区块结构化分镜文本（标准 Node 用语）。
 * 输出严格遵循 _parseStructuredStoryboard 的消费者契约：
 *   [场景] 只写 type=（其余为 # 注释）
 *   [人物X] 写 skin=/pos= + 「数字: 动作 参数」行（动作用英文 key，中文别名作注释）
 *   [镜头] 写镜头行
 *   [字幕] 写字幕行
 * @param {object} ir 已归一化+校验的 IR
 * @returns {string} 五区块结构化分镜文本
 */
export function renderStoryboard(ir) {
  const L = [];
  const comment = s => L.push(`# ${s}`);

  // ── [场景] ──
  L.push('[场景]');
  L.push(`type=${ir.scene.type}`);
  // ★ r252·问题7：确定性环境参数作为可解析 scene 参数行输出（非注释），供 E5 二次解析
  if (ir.scene.env) {
    const e = ir.scene.env;
    if (e.time) L.push(`time=${e.time}`);
    if (e.weather) L.push(`weather=${e.weather}`);
    if (typeof e.fog === 'number') L.push(`fog=${e.fog}`);
    if (e.particles) L.push(`particles=${e.particles}`);
  }
  if (ir.scene.mood) comment(`情绪基调：${ir.scene.mood}`);
  if (ir.scene.time) comment(`时间/光线：${ir.scene.time}`);
  if (ir.scene.lighting) comment(`灯光：${ir.scene.lighting}`);
  L.push('');

  // ── [人物A]/[人物B]… ──
  const total = Math.max(ir.characters.length, 2); // 至少渲染 A/B 两个区块头
  for (let i = 0; i < total; i++) {
    L.push(`[人物${charId(i)}]`);
    const c = ir.characters[i];
    if (c) {
      L.push(`skin=${c.skin}`);
      L.push(`pos=${c.pos.join(',')}`);
      if (c.looks && Object.keys(c.looks).length) L.push(`looks=${serializeLooks(c.looks)}`);
      if (c.name) comment(`角色名：${c.name}`);
      if (c.appearance) comment(`外形：${c.appearance}`);
      // 该角色的动作：内联 actions + 顶层 actions 按 charIndex 归并
      const acts = [
        ...(c.actions || []),
        ...ir.actions.filter(a => a._charIndex === i),
      ].sort((a, b) => a.at - b.at);
      for (const a of acts) {
        const cn = SB_IR_ENUMS.actionBilingual[a.actionType] || a.actionType;
        const parts = [`${fmtNum(a.at)}: ${a.actionType}`];
        if (a.dur != null) parts.push(`dur=${a.dur}`);
        if (a.target) parts.push(`target=${a.target}`);
        if (a.speed != null) parts.push(`speed=${a.speed}`);
        if (a.intensity != null) parts.push(`intensity=${a.intensity}`);
        parts.push(...extrasTokens(a.extras));
        if (a.path) parts.push(`path=${a.path.map(p => p.join(',')).join(';')}`);
        L.push(parts.join(' '));
        comment(`  └ ${cn}${a.note ? ' · ' + a.note : ''}`);
      }
    } else {
      // 空角色位：不写 skin/pos，让下游补默认（诊断可见）
      comment('（该角色位在 IR 中未定义，下游将补默认）');
    }
    L.push('');
  }

  // ── [镜头] ──
  L.push('[镜头]');
  const shots = ir.shots;
  // 头部转场：若首个镜头不是 fade_in，补一个（与 storyboardToMacro 缺省行为一致）
  if (shots.length === 0 || shots[0].cameraType !== 'fade_in') {
    L.push('0: fade_in dur=1.0');
  }
  for (const s of shots) {
    if (s.cameraType === 'fade_in' || s.cameraType === 'fade_out') {
      L.push(`${fmtNum(s.at)}: ${s.cameraType}${s.dur != null ? ` dur=${s.dur}` : ''}`);
      continue;
    }
    const parts = [`${fmtNum(s.at)}: ${s.cameraType}`];
    // ★ node key(大写) → 官方小写宏值，走 shot-key.js 单一归一化出口
    //   （原为裸 .toLowerCase()，会把 MEDIUM_CLOSE_UP 产成 medium_close_up，
    //     与官方 SHOT_MACRO_SHOT 的 medium_close 口径不一致——第211轮修）
    const macroShot = shotKeyToMacro(s.shotType);
    if (macroShot) parts.push(`shot=${macroShot}`);
    // ★ r253·S2 修复：镜头主体键按**镜头类型**分流，不许一律写同一个键。
    //   【契约】9-宏语言完整语法规范.md §4.2/§4.3：
    //     · cut/shot/rig 的对准角色键 = `subject=`（关键字段 shot/subject/over/az/dist/elev）；
    //     · follow 的跟随目标键 = `target=`（关键字段 target/offset/dur）。
    //   【原缺陷】旧代码一律写 `target=${s.subject}`：cut/shot/rig 上成错键——编译期
    //     macroToTimeline 只读 cam.subject（缺省 'center'=A/B 中点）⇒ target 整体丢弃，
    //     第236轮实测 api 产物 5 个 cut 机位 x 全 0（5 个景别全拍同一个空点）。
    //     api 的 1→3/2→3「12 次中 11 次用 target=」根因即此（不是 LLM 随机犯错）。
    //   【IR 侧统一】分镜 IR 的 shots[].subject 是**类型无关**的唯一槽（schema :127），
    //     类型差异只在**渲染到宏语法时**分叉；反解侧 reverse-parse.js:233
    //     （target 优先、subject 兜底 → s.subject）保持统一，与本渲染器对称。
    //   【为什么不是表达形式的必然结果】契约两键分工明确、宏序列化侧
    //     （macro-system.js:609 subject= / macroToLanguage:672 target=）本就按类型分流，
    //     唯独本渲染器没分 ⇒ 是生产者缺陷。
    if (s.subject) {
      if (s.cameraType === 'follow') parts.push(`target=${s.subject}`);
      else parts.push(`subject=${s.subject}`);
    }
    if (s.rig) parts.push(`rig=${s.rig}`);
    if (s.relation) parts.push(`relation=${s.relation}`);
    if (s.lens) parts.push(`lens=${s.lens}`);
    if (s.view) parts.push(`view=${s.view}`);
    if (s.support) parts.push(`support=${s.support}`);
    // ★ 第248轮：显式机位数值原样落到镜头行（宏文本键 dist=/az=/elev=，
    //   本地结构化透传逐字保留，E4/E2② LLM 抽取器可直接读数，不再折叠成定性词）。
    if (s.distance != null) parts.push(`dist=${fmtNum(s.distance)}`);
    if (s.azimuth != null) parts.push(`az=${fmtNum(s.azimuth)}`);
    if (s.elevation != null) parts.push(`elev=${fmtNum(s.elevation)}`);
    // ★ 第249轮·框架2：终点机位三元组原样落到镜头行（宏文本键 az_end=/dist_end=/elev_end=），
    //   供 E2② 分镜→宏 LLM 抽取器读数，不折叠、不丢失。
    if (s.azEnd != null) parts.push(`az_end=${fmtNum(s.azEnd)}`);
    if (s.distEnd != null) parts.push(`dist_end=${fmtNum(s.distEnd)}`);
    if (s.elevEnd != null) parts.push(`elev_end=${fmtNum(s.elevEnd)}`);
    if (s.anchorEnd && ANCHOR_KEYS_30.includes(s.anchorEnd)) parts.push(`anchor_end=${s.anchorEnd}`);
    // ★ r252·E6：宏侧深参透传袋原样落到镜头行（over/anchor/group/subjects/to/lookAt/…）
    parts.push(...extrasTokens(s.extras));
    if (s.dur != null) parts.push(`dur=${s.dur}`);
    L.push(parts.join(' '));
    const beat = s.beatIndex != null ? ir.beats[s.beatIndex] : null;
    // 反查中文别名：shotCnOf（第71轮抽出，与自由文本行渲染器共用同一逻辑）
    const cn = shotCnOf(s.shotType);
    // ★ 第48轮·A02 返工：covers **不在渲染层表达**（原实现落了 `# …覆盖卡 …` 注释行，已撤回）。
    //   理由（三条都实读核对过，不是偏好）：
    //     ① 契约无此槽位：CLI手册/13-分镜格式契约.md:75-97 的结构化分镜只有「区块 + 键值对」，
    //        机读载体是 §2.3 的 `<!-- shot: {...} -->`，全篇没有 `#` 注释槽位 —— 契约没写的不许自加。
    //     ② 注释 = 人看得见、解析器读不到：covers 是结构化数据，写进注释等于数据面有线、链路仍断，
    //        属表面修正。
    //     ③ 会污染 round-trip：translation-agent.js:1278 `cameraLines = [...parsed.camera]` 把
    //        [镜头] 块的每一行**原样搬进宏文本**，`#` 行会变成宏 [镜头] 块里一条无 `N:` 前缀的非法行。
    //   结论：covers 只活在 IR 层（schema + normalize + validate），渲染逐字节保持改前形状。
    comment(`  └ ${cn ? cn + ' ' : ''}${s.cameraType}${beat ? ` · 节拍「${beat.emotion}」` : ''}${s.note ? ' · ' + s.note : ''}`);
  }
  // 尾部转场：补 fade_out（与 storyboardToMacro 缺省行为一致）
  const last = shots[shots.length - 1];
  const endAt = last ? fmtNum(last.at + (last.dur != null ? last.dur : 2)) : '2.0';
  if (!shots.some(s => s.cameraType === 'fade_out')) {
    L.push(`${endAt}: fade_out dur=1.5`);
  }
  L.push('');

  // ── [字幕] ──
  L.push('[字幕]');
  if (ir.subtitles.length === 0) comment('（本段无字幕）');
  for (const s of ir.subtitles) {
    L.push(`${fmtNum(s.at)}: ${s.speaker}, ${s.text}, ${s.dur != null ? s.dur : 2}`);
  }
  L.push('');

  // ── 情感节拍 + 视觉契约（IR 层信息，渲染为注释，不进入解析链路）──
  if (ir.beats.length) {
    comment('=== 情感节拍（IR · Beat Breakdown）===');
    for (const b of ir.beats) {
      comment(`${fmtNum(b.at)}s 「${b.emotion}」${b.intensity != null ? ` 强度=${b.intensity}` : ''}${b.note ? ' · ' + b.note : ''}`);
    }
  }
  if (ir.visualContract && Object.keys(ir.visualContract).length) {
    comment('=== 视觉契约（IR · 跨镜头统一）===');
    const vc = ir.visualContract;
    if (vc.palette) comment(`色调：${vc.palette}`);
    if (vc.lighting) comment(`灯光：${vc.lighting}`);
    if (vc.atmosphere) comment(`氛围：${vc.atmosphere}`);
    if (Array.isArray(vc.props) && vc.props.length) comment(`道具：${vc.props.join('、')}`);
  }

  return L.join('\n');
}

/** 数字格式化：整数不带小数点 */
function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * ★ r252·E6：extras 透传袋 → 宏键 token 序列（`key=值`）。
 * 数组按逗号拼接（to/lookAt/center/offset 三元组），数字原样，字符串原样；
 * null/undefined/非有限数跳过。键名沿用宏文本键（over/anchor/group/to/…），
 * 使 parseCameraLine / parseActionLine 往返可直接重读。
 */
function extrasTokens(extras) {
  if (!extras || typeof extras !== 'object' || Array.isArray(extras)) return [];
  const out = [];
  for (const [k, v] of Object.entries(extras)) {
    // anchorEnd 已提升为显式字段，由调用方按宏键输出；避免 camel/snake 两份重复。
    if (k === 'anchorEnd' || k === 'anchor_end') continue;
    if (v == null) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    const val = Array.isArray(v) ? v.map(fmtNum).join(',') : String(v);
    if (val === '') continue;
    out.push(`${k}=${val}`);
  }
  return out;
}

/** 景别 key → 中文名（SHOT_ALIAS 反查，优先含 CJK 的别名；五区块注释与本渲染器共用） */
function shotCnOf(shotType) {
  if (!shotType || !SHOT_ALIAS) return '';
  const cjk = Object.keys(SHOT_ALIAS).find(k => SHOT_ALIAS[k] === shotType && /[\u4e00-\u9fa5]/.test(k));
  return cjk || Object.keys(SHOT_ALIAS).find(k => SHOT_ALIAS[k] === shotType) || '';
}

// ★ 第71轮（K2 载体漂移修复 · 权威文档 06-12算法指导/02 §7.1 U4）：
//   02（故事→分镜 api）与 04（宏→分镜 api）两条管线共用本文件渲染器。旧渲五区块
//   `[场景]/[人物A]/[镜头]`，与本地行式 `镜头N (a-b)s：…` 互不认——parseShotLine 不认
//   区块、parseBlocks 不认镜头N 行 ⇒ API 产物喂 07（分镜→宏）/08（分镜→故事）过不了
//   输入门禁。按 U4 改法 a：本渲染器改产自由文本行，全项目「分镜」一词一义；
//   五区块渲染（renderStoryboard）保留，供区块系消费方（_parseStructuredStoryboard）使用。
//   词源全部取既有真源，不新建第二张表：
//   · 景别中文     ← SHOT_ALIAS 反查（shotCnOf，与五区块注释同一逻辑）；
//   · 角度中文     ← view 三值（node-registry VIEW_3），中文口径 = prompt-kb/camera.json
//                    angles 键（high=俯视 / low=仰视 / level=平视）；
//   · 运镜中文     ← shot-lexicon RIG_LEXICON[rig].cn（与 1→2 轨迹槽同一真源）；
//   · 器械/关系括注 ← cinematic-grammar CAMERA_SUPPORT / SUBJECT_RELATION 的 label
//                    （与 1→2 的 desc 括注同形，2→3 的 matchSupport/RelationFromText 靠它命中）；
//   · 动作中文     ← SB_IR_ENUMS.actionBilingual（ACTIONS cn 派生，与五区块注释同源）。
const VIEW_CN = Object.freeze({ high: '俯视', low: '仰视', level: '平视' });

export function renderFreeformStoryboard(ir) {
  const L = [];
  // 场景行（信息保真）：行式语言没有场景槽，但 1→3 链路（storyboard-ir-pipeline →
  //   macro-ir-pipeline）的归一桥 normalizeStoryboardDialect 认 `[场景] 英文键` 单行形态
  //   并转成 type=；local 07/08 对该行原样跳过（实测不进散文、不进宏）。
  //   检测器口径：isStructuredStoryboard 要求 [场景]+[人物A] 同时出现，单场景行不触发。
  //   ★ 第71轮补：氛围信息随 `|` 附加段走（桥按段拆，首段转 type=、余段进注释），
  //     口径沿用五区块注释原文（情绪基调：/时间/光线：），P2d 语义不丢。
  if (ir.scene?.type) {
    const sceneParts = [`[场景] ${ir.scene.type}`];
    if (ir.scene.mood) sceneParts.push(`情绪基调：${ir.scene.mood}`);
    if (ir.scene.time) sceneParts.push(`时间/光线：${ir.scene.time}`);
    L.push(sceneParts.join(' | '));
  }
  const shots = (ir.shots || []).filter(s => s.cameraType !== 'fade_in' && s.cameraType !== 'fade_out');
  // 动作按角色归并（与 renderStoryboard 同一逻辑）：角色自带 actions + 顶层 actions 按 _charIndex
  const actsByChar = [];
  for (let i = 0; i < ir.characters.length; i++) {
    const c = ir.characters[i];
    actsByChar[i] = [...(c?.actions || []), ...ir.actions.filter(a => a._charIndex === i)]
      .sort((a, b) => a.at - b.at);
  }
  shots.forEach((s, idx) => {
    const shotNo = idx + 1;
    const start = s.at;
    const dur = s.dur != null ? s.dur : 2;
    const end = start + dur;
    const shotCn = shotCnOf(s.shotType) || '中景';
    const viewCn = VIEW_CN[s.view] || '平视';
    const dist = s.distance != null ? fmtNum(s.distance) : '5';
    // desc：窗口内动作短语。动作动词必须进 desc——2→3 的动作识别靠 desc 段产动作节点。
    //   窗口 = 本镜起幅到下一镜起幅（dur 缺省时防止吞并后续动作）。
    const winEnd = shots[idx + 1] ? Math.min(shots[idx + 1].at, end) : end;
    const phrases = [];
    // WP29：与本地 1→2 同契约，输出机器可读结构化动作清单「（A动作>B、B动作>A）」。
    // 2→3 的 parseStructuredActionCues 优先消费该清单；旧版 API 分镜只有散文串，
    // 本地 2→3 解析失败退回关键词猜测，A/B 归属错乱。
    const cueParts = [];
    actsByChar.forEach((list, ci) => {
      for (const a of list) {
        if (a.at >= start && a.at < Math.max(winEnd, start + 0.1)) {
          const cn = SB_IR_ENUMS.actionBilingual[a.actionType] || a.actionType;
          const tgt = a.target && /^[A-Za-z]$/.test(String(a.target)) ? String(a.target) : '';
          const actor = charId(ci);
          // 2→3 结构化清单解析器只识别 A/B 两轨；动作中文名必须能被 action-grounding 反查，
          // 否则不写入清单（避免写入后整组解析失败退回散文猜测）。
          if ((actor === 'A' || actor === 'B') && resolveActionIdByText(cn) && (!tgt || tgt === 'A' || tgt === 'B')) {
            // WP31-S1：移动类动作（含 5 个移动防守）的 path 随结构化清单带出 → 2→3 读回，不再丢坐标。
            //   非移动动作零后缀（既有产物逐字节不变）。
            let cueToken = `${actor}${cn}${tgt ? '>' + tgt : ''}`;
            if (MOVEMENT_ACTIONS.has(a.actionType) && Array.isArray(a.path) && a.path.length >= 2) {
              const pathStr = a.path.map((p) => p.map((v) => fmtNum(v)).join(',')).join(';');
              cueToken += `{path=${pathStr}}`;
            }
            cueParts.push(cueToken);
          }
          // ★ 第96轮 W3-D / 第97轮 W3：覆盖切片后缀（合法整数对才写；无标记动作零字符——
          //   普通动作的渲染与 .bak96 逐字节相同）。格式与本地 1→2（W1-D）同契约：
          //   `（持续N秒，覆盖i/k）`，2→3 的 parseShotLine 用「持续N秒」子串照旧可读。
          //   ★ 第97轮 W3 渲染纵深防御：cvI/cvK 必须是 1≤i≤k≤整数的合法对，非法 extras
          //   不写后缀（不产生「覆盖5/2」「覆盖?/」）；normalize 层已单点校验，此为第二道闸。
          let phrase = `${charId(ci)}${cn}${tgt}`;
          const cvK = a.extras ? a.extras.coverTotal : null;
          const cvI = a.extras ? a.extras.coverIndex : null;
          if (Number.isInteger(cvK) && cvK >= 2 && Number.isInteger(cvI) && cvI >= 1 && cvI <= cvK) {
            const durPart = (typeof a.dur === 'number' && a.dur > 0) ? `持续${fmtNum(a.dur)}秒，` : '';
            phrase += `（${durPart}覆盖${cvI}/${cvK}）`;
          }
          phrases.push(phrase);
        }
      }
    });
    const note = s.note ? String(s.note) : '';
    // ★ 第71轮补：节拍情绪随镜透出（五区块注释「节拍「X」」的行式对应槽）。
    //   追加在 desc 末尾括注；情绪词不在动作/器械/运镜任何一张触发表里（第68轮已验），
    //   不会让 2→3 的 ActionClassifier / matchSupport / matchRig 误判。
    const beat = s.beatIndex != null && ir.beats && ir.beats[s.beatIndex] ? ir.beats[s.beatIndex] : null;
    const beatTag = beat && beat.emotion ? `（节拍「${beat.emotion}」）` : '';
    // 单条无目标动作（如「A挥手」）归属与目标本就无歧义，保持旧渲染逐字节不变（历史零回归锚）；
    // 多条动作或带目标（>B）才追加结构化清单，补回 A/B 归属与 target。
    // WP31-S1：单条带 path 的移动动作也必须输出结构化清单（否则 {path=…} 无载体、2→3 退回关键词猜测丢路径）
    const cueList = (cueParts.length >= 2 || cueParts.some(x => x.includes('>')) || cueParts.some(x => x.includes('{path=')))
      ? `（${cueParts.join('、')}）` : '';
    let desc = [phrases.join('，'), note].filter(Boolean).join('，');
    if (cueList) desc += cueList;
    // 器械/关系括注（与 1→2 desc 括注同形：`（固定机位·静止守候）`）
    const supportCn = s.support ? (CAMERA_SUPPORT[s.support]?.label || '') : '';
    const relationCn = s.relation ? (SUBJECT_RELATION[s.relation]?.label || '') : '';
    const brace = [supportCn, relationCn].filter(Boolean).join('·');
    if (brace) desc = `${desc}（${brace}）`;
    desc = `${desc}${beatTag}`;
    // 轨迹槽：与 1→2 同一真源（RIG_LEXICON cn），无 rig = 固定机位
    const trajectory = s.rig ? (RIG_LEXICON[s.rig]?.cn || s.rig) : '固定机位';
    const nidTag = `〔nid=n${String(shotNo).padStart(3, '0')}〕`;
    // ★ 第74轮·T2：行尾深参括注（IR 有值才追加，无值零字符——第71轮产物逐字节不变）。
    //   行式槽缺以下字段：subject/over/anchor/lens/方位角/终点三元组/covers。
    //   下游 parseShotLine 的 parseMacroKeyTail（第74轮·T2 同批）从本段读回 key=value。
    //   轨迹段是 `.+` 懒匹配尾组，括注不破坏 fmt 判定（形态 F 实测兼容，见工单-第73轮）。
    const deepParts = [];
    if (s.subject) deepParts.push(`subject=${s.subject}`);
    // ★ 第87轮 E5：多主体清单（extras.subjects / extras.group）随行尾深参括注写出，
    //   与 parseShotLine 读回的同一组槽位对齐；无值不写零字符（既有产物逐字节不变）。
    const subjectsVal = s.extras?.subjects;
    if (subjectsVal) deepParts.push(`subjects=${subjectsVal}`);
    const groupVal = s.extras?.group;
    if (groupVal) deepParts.push(`group=${groupVal}`);
    // anchor/over 无独立槽：anchor 归一到 extras.anchor（第36轮·L2-c），over 只在 extras 透传袋
    const overVal = s.over != null ? s.over : s.extras?.over;
    if (overVal) deepParts.push(`over=${overVal}`);
    const anchorVal = s.anchor != null ? s.anchor : s.extras?.anchor;
    if (anchorVal) deepParts.push(`anchor=${anchorVal}`);
    if (s.anchorEnd && ANCHOR_KEYS_30.includes(s.anchorEnd)) {
      deepParts.push(`anchor_end=${s.anchorEnd}`);
    }
    if (s.lens) deepParts.push(`lens=${s.lens}`);
    if (Number.isFinite(s.azimuth)) deepParts.push(`az=${fmtNum(s.azimuth)}`);
    if (Number.isFinite(s.elevation)) deepParts.push(`elev=${fmtNum(s.elevation)}`);
    if (Number.isFinite(s.azEnd)) deepParts.push(`az_end=${fmtNum(s.azEnd)}`);
    if (Number.isFinite(s.distEnd)) deepParts.push(`dist_end=${fmtNum(s.distEnd)}`);
    if (Number.isFinite(s.elevEnd)) deepParts.push(`elev_end=${fmtNum(s.elevEnd)}`);
    if (Array.isArray(s.covers) && s.covers.length) deepParts.push(`covers=${s.covers.join(',')}`);
    const deepTag = deepParts.length ? `（${deepParts.join(' ')}）` : '';
    L.push(`镜头${shotNo} (${fmtNum(start)}-${fmtNum(end)}s)：${shotCn}·${viewCn} | 距离${dist} | ${desc} → ${trajectory} ${nidTag}${deepTag}`);
  });
  // 字幕（parseSubtitleLine 形态：字幕N（镜头K）：说话人，"文本"）
  //   ★ 第95轮：补「（镜头K）」括注——sub.at 落在哪个镜头窗内就标哪个镜。
  //   旧版无括注，本地 2→3 parseSubtitleLine 走「按序号落第 N 镜 30%」回落，
  //   会把第 2 镜的字幕落错镜；括注形态与本地 1→2（W1-D）同一契约，下游同一解析出口。
  //   找不到所属镜头时不标括注（保持旧行，越界由 1→2 门禁第95轮新增的落镜检查暴露）。
  (ir.subtitles || []).forEach((sub, i) => {
    let shotTag = '';
    if (typeof sub.at === 'number') {
      const hi = shots.findIndex(s => sub.at >= s.at - 1e-6 && sub.at < s.at + (s.dur != null ? s.dur : 2));
      if (hi >= 0) shotTag = `（镜头${hi + 1}）`;
    }
    L.push(`字幕${i + 1}${shotTag}：${sub.speaker || ''}，"${sub.text}"`);
  });
  // 尾注（与 1→2 产物同形；2→3/2→1 对未知行原样跳过，parity 判据实证无害）
  if (ir.beats && ir.beats.length) {
    L.push(`[情感弧线] ${ir.beats[0].emotion || ''} → ${ir.beats[ir.beats.length - 1].emotion || ''}`);
  }
  const last = shots[shots.length - 1];
  if (last) {
    const endAll = last.at + (last.dur != null ? last.dur : 2);
    L.push(`[总时长] ${fmtNum(endAll)}s`);
  }
  return L.join('\n');
}

/** 一站式：归一化 → 校验 → 渲染（供节点编排调用）。
 *  ★ 第71轮：默认出口改为自由文本行（K2 载体漂移修复，见 renderFreeformStoryboard 注）。 */
export function irToStoryboardText(rawIR) {
  if (!rawIR || typeof rawIR !== 'object') return { ok: true, output: '', errors: [], notes: [] };
  const { ir, notes } = normalizeStoryboardIR(rawIR);
  const errors = validateStoryboardIR(ir);
  if (errors.length > 0) return { ok: false, output: '', errors, notes };
  const output = renderFreeformStoryboard(ir);
  return { ok: true, output, errors: [], notes };
}
