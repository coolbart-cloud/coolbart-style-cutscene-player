/**
 * macro-ir.js — 宏语言中间表示（IR）契约层（第210轮）
 * ============================================================
 * 存在理由（主线二升级，依据 GitHub 共识 + 本轮实读审计）：
 *   原实现让 LLM **直接产宏语言文本**，再由 storyboardToMacro 转。问题：
 *     · LLM 直接产 DSL 无字段级约束，语法合法性只能靠事后 lint
 *     · 无「IR 中间层」，无法在「语义」与「语法」之间插入校验/修复
 *   共识做法（Onmark "Intent before coordinates" / dsl-kit typed AST）：
 *     LLM 只产**字段级 JSON IR**，确定性代码从 IR 序列化成宏 DSL。
 *
 * 本模块职责（纯代码、零 LLM、零 IO，可被 Node 与浏览器同时 import）：
 *   1. MACRO_IR_SCHEMA —— IR 的 JSON Schema 声明（供 LLM 约束与文档）
 *   2. normalizeMacroIR(ir) —— 按实读审计的 18 条归一化规则清洗 LLM 产物
 *   3. validateMacroIR(ir) —— 结构 + 枚举校验（conformance 硬门禁，先于 lint）
 *   4. serializeMacroIR(ir) —— IR → 宏 DSL 文本（委托 macroToLanguage）
 *
 * ★ 真值来源：所有枚举从 js/node-registry.js 派生，禁止本文件硬编码第二份。
 */

import {
  ACTIONS,
  ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20,
  SHOT_TYPES_15, LENS_5, SUPPORT_3, RELATION_6, VIEW_3,
  isActionType, isCameraType, isRigMove, getActionMeta,
} from '../node-registry.js?v=202612292140';
import { macroToLanguage, FACING_WORDS } from '../macro-system.js?v=202612292140';
import { SHOT_ALIAS } from '../cinematic-grammar.js?v=202612292140';
import { normalizeShotKeyStrict, shotKeyToMacro } from './shot-key.js?v=202612292140';
import { normalizeAnchorKeyStrict, anchorKeyToMacro } from './anchor-key.js?v=202612292140';
import { groundActionType, resolveActionTypeAlias, buildCameraTypeViolationMetadata, actionDisplayLabel } from './action-grounding.mjs?v=202612292140';
import { isEngagementActionEligible } from '../w10-engagement-profile.mjs?v=202612292140';
import { extractCombatFacts } from '../narrative/combat-facts.mjs?v=202612292140';
import { speechSeconds } from '../time-cost.js?v=202612292140';
import {
  DIALOGUE_CARRIER_COVER_EPS,
  DIALOGUE_CARRIER_MIN_GAP,
  DIALOGUE_CARRIER_NEAR_START,
} from '../duration-contract.mjs?v=202612292140';
import { SCENE_TYPES, canonicalizeSceneType } from './scene-types.js?v=202612292140';
import { DEFENSE_MOVABLE_TYPES, DEFENSE_FIXED_TYPES } from '../defense-mobility.mjs?v=202612292140';

/** 移动类动作集合（从 ACTIONS 的 movement 元数据派生；朝向必须用 startFacing/endFacing）
 *  ★ 第94轮 W4-D：导出供 macro-ir-pipeline 的确定性回压复用（单一派生点，禁第二份副本）。 */
export const MOVEMENT_ACTIONS = new Set(
  Object.entries(ACTIONS).filter(([, m]) => m.movement === true).map(([t]) => t)
);

/** 独立 timeline 转场事件（非镜头 node type，lintMacro/validateMacro 同样豁免）
 *  ★ 第94轮 W4-B：导出供 restamp/extractShotWindows 复用（转场不是镜头）。 */
export const TIMELINE_TRANSITIONS = new Set(['fade_in', 'fade_out']);

/**
 * 轨位（lane）契约值域：F1~F4 四个机位。
 * 【第48轮·A04】2→3 路径（分镜 → 宏）的「分配」侧：分镜只有镜头序列，没有「角色×时间」动作参数，
 *   要把机位分配给源动作卡，IR 必须能写下镜头身份 (copyOf, lane) 与颗粒身份（动作行 nid/nodeId）。
 *   值域与 macro-system.js:436-437 的解析口径**必须一致**（越界不落字段），
 *   故此处只声明区间、不写死单点；判断用 isLaneInRange() 单一出口，禁止散落兜底。
 */
const LANE_MIN = 1;
const LANE_MAX = 4;

/** lane 值域判定（唯一出口）：必须是整数且在 [LANE_MIN, LANE_MAX] 闭区间内。 */
function isLaneInRange(v) {
  return Number.isInteger(v) && v >= LANE_MIN && v <= LANE_MAX;
}

/**
 * MACRO_IR_ENUMS —— 注入 LLM prompt 的枚举全集（从 node-registry 实读派生）。
 * ★ 单一真值源纪律：本对象不硬编码任何值，全部由 node-registry / SHOT_ALIAS 派生，
 *   与 validateMacroIR 的校验用的是同一批常量，杜绝「prompt 说的」与「校验用的」漂移。
 */
export const MACRO_IR_ENUMS = Object.freeze({
  cameraTypes: CAMERA_TYPE_KEYS.slice(),
  actionTypes: ACTION_TYPE_KEYS.slice(),
  shotTypes: SHOT_TYPES_15.slice(),
  rigMoves: RIG_MOVES_20.slice(),
  lens: LENS_5.slice(),
  support: SUPPORT_3.slice(),
  relation: RELATION_6.slice(),
  view: VIEW_3.slice(),
  shotAlias: SHOT_ALIAS || {},
  movementActions: [...MOVEMENT_ACTIONS],
});

// ────────────────────────────────────────────────────────────────
// 1. IR Schema 声明（供 LLM function calling / 文档 / 校验描述）
// ────────────────────────────────────────────────────────────────

// ★ 第89轮：朝向三字段清单单一真源（C8 清单单一真源守卫要求：判据 Q237 的 VALUE_BREAK
//   与本文件规则11b/validate 的遍历清单都引用此常量，字面量只许出现这一处）
export const FACING_FIELDS = Object.freeze(['facing', 'startFacing', 'endFacing']);

export const MACRO_IR_SCHEMA = {
  $schema: 'macro-ir/v1',
  type: 'object',
  required: ['scene', 'camera', 'characters'],
  description: '宏语言中间表示。LLM 只填本结构的字段值，禁止直接写宏文本。',
  properties: {
    scene: {
      type: ['object', 'null'],
      description: '场景配置；null 或缺 type 时序列化补 type=plains',
      properties: {
        type: { type: 'string', default: 'plains', description: '场景类型' },
        weather: { type: 'string' },
        time: { type: 'string', description: '时间（勿用 timeOfDay）' },
        fog: { type: 'number' },
        particles: { type: 'string' },
        duration: { type: 'number', description: '尾帧总时长' },
        rate: { type: 'number', default: 1.0, description: '倍率，1.0 会被归一化' },
      },
    },
    camera: {
      type: 'array',
      description: '镜头轨；即使为空也输出 [镜头] 头',
      items: {
        type: 'object',
        required: ['time', 'type'],
        properties: {
          time: { type: 'number' },
          type: { enum: CAMERA_TYPE_KEYS.slice() },
          shotType: { type: 'string', description: '景别值；任意口径（大写/小写/中文别名）均可，归一化时统一转官方小写宏值' },
          subject: { type: 'string' }, over: { type: 'string' },
          azimuth: { type: 'number' }, distance: { type: 'number' }, elevation: { type: 'number' },
          azimuthEnd: { type: 'number' }, distanceEnd: { type: 'number' }, elevationEnd: { type: 'number' },
          view: { enum: VIEW_3.slice() },
          launchAz: { type: 'number' }, launchAzEnd: { type: 'number' },
          rig: { type: 'string', description: '运镜 key；仅 shot/cut/rig 三类允许，其余 type 携带会丢' },
          rigParams: { type: 'object', description: '仅 type==="rig" 时才真正往返' },
          group: { type: 'string' }, subjects: { type: 'string' },
          lens: { type: 'string' }, support: { type: 'string' }, relation: { type: 'string' },
          to: { type: 'array' }, lookAt: { type: 'array' }, center: { type: 'array' },
          radius: { type: 'number' }, height: { type: 'number' }, startAngle: { type: 'number' },
          duration: { type: 'number', description: '秒；文本键是 dur=' },
          target: { type: 'string' },
          offset: { type: 'array' },
          heightBias: { type: 'number' },
          easing: { type: 'string' },
          anchor: { type: 'string', description: '镜头锚点；任意口径（大写/中文/英文别名）均可，归一化时统一转小写锚点 id' },
          // 第104轮 W1：同镜滑动终点锚点（仅 cut/shot 消费；缺省不滑动）。
          anchorEnd: { type: 'string', description: '同镜锚点滑动终点；值域与 anchor 相同，归一化为小写锚点 id；缺省表示不滑动' },
          // 第106轮 W4：宏文本 snake_case 别名；归一化时映射到 anchorEnd，二者同给且冲突时以非空 camelCase 为准并留 note。
          anchor_end: { type: 'string', description: 'anchorEnd 的宏文本/API snake_case 别名；归一化后统一为 anchorEnd' },
          attachTo: { type: 'string', description: '引用动作 nodeId' },
          // ★ 第48轮·A04：2→3（分镜 → 宏）「分配」两键。分镜只有镜头序列，缺「角色×时间」动作参数，
          //   4 个机位要分配给 2 张源动作卡 ⇒ 必须在 IR 里写下这两项（否则 LLM 无处落笔）。
          //   镜头身份 = (copyOf, lane)；颗粒身份 = 动作卡 nid（写在 characters[].actions[].nid/nodeId，
          //   不写在镜头行 —— 一词一义：nid 在动作行是自身身份，在镜头行只能是「引用来源」，混用会分叉）。
          //   三帧（首/中/尾）是**同一颗粒**的取样点，不是三颗颗粒 ⇒ 本 schema 不设任何帧位字段
          //   （无 frame/index/phase，也无三行结构）。
          copyOf: { type: 'string', description: '副本来源：指向**动作节点** nodeId（不是镜头 id）；带 copyOf 的 cut 必须同时有 subject' },
          lane: {
            type: 'integer', minimum: LANE_MIN, maximum: LANE_MAX,
            description: `轨位 F${LANE_MIN}~F${LANE_MAX}（整数，与 copyOf 共同构成镜头身份）；越界不落字段`,
          },
          isMovement: { type: 'boolean', default: false, description: 'false 会被归一化' },
        },
      },
    },
    characters: {
      type: 'array',
      description: '角色轨；身份 = 数组下标（A/B/C…），勿发明自定义 id',
      items: {
        type: 'object',
        required: ['skin', 'position'],
        properties: {
          skin: { type: 'string' },
          position: { type: 'array', description: '[x,y,z] 必填，缺失会导致序列化崩溃' },
          visible: { type: 'boolean', default: true, description: 'true 会被归一化' },
          actions: {
            type: 'array',
            items: {
              type: 'object',
              required: ['time', 'type'],
              properties: {
                time: { type: 'number' },
                type: { enum: ACTION_TYPE_KEYS.slice() },
                path: { type: ['array', 'string'] },
                speed: { type: 'number' },
                duration: { type: 'number' },
                target: { type: 'string' },
                position: { type: 'array' },
                facing: { type: 'number', description: '仅非移动类' },
                startFacing: { type: 'number', description: '仅移动类' },
                endFacing: { type: 'number', description: '仅移动类' },
                variant: { type: 'string', default: 'neutral' },
                intensity: { type: 'number', default: 1 },
                blend: { type: 'number' },
                blend2d: { type: 'object' },
                handProps: { type: 'object' },
                nodeId: { type: 'string' },
                seqGroup: { type: 'string' },
                joints: { type: 'object', description: '仅 type==="pose" 有效' },
                transition: { type: 'number', description: '仅 type==="pose" 有效' },
                propOverrides: { type: 'object', description: '显式 prop 覆盖键（L36-B：五键 spawn/pickup/drop/fly/focus 补丁或声明 + extra 数组恒叠加）；有预设动作五键为部分补丁，无预设动作为自定义轨道声明，extra 在两者之外追加自定义步骤' },
              },
            },
          },
        },
      },
    },
    subtitles: { type: 'array', items: { type: 'object', required: ['time', 'speaker', 'text'] } },
    dependencies: { type: 'array', items: { type: 'object', required: ['fromChar', 'fromTime', 'toChar', 'toTime'] } },
    effects: { type: 'array', items: { type: 'object', required: ['time', 'type'] } },
  },
};

/** 给 LLM 的硬约束（随 schema 一起注入 prompt） */
export const MACRO_IR_HARD_RULES = [
  '角色身份 = characters 数组下标（A/B/C…），不要发明自定义 id，不要写 id/name/description/duration',
  '移动类动作（walk/run/fly/leap_fwd/leap_back/slide 与 5 个移动防守 ' + DEFENSE_MOVABLE_TYPES.join('/') + '）用 startFacing/endFacing，其余动作用 facing',
  '移动防守类（' + DEFENSE_MOVABLE_TYPES.join('/') + '）动作本体就离开原地：必须给 path（≥2 个 [x,y,z]：起点=防守者站位，终点=远离攻击者的后撤/侧移落点），不要省略、不要朝场地原点编方向；它们的时长取动作模块自然时长，不要为凑路径硬拉长',
  '固定防守（' + DEFENSE_FIXED_TYPES.join('/') + '）与全部武器进攻动作（swing/thrust/shoot/throw_weapon 等）是固定位置动作：不要给 path（固定防守带 path 无效；武器进攻保持原位，靠近/远离由 W10 二次修正完成）',
  'joints/transition 只允许出现在 type:"pose" 的动作上',
  'propOverrides 是显式道具轨道（五键 spawn/pickup/drop/fly/focus + extra 数组），值必须是对象；'
    + '武器动作上五键是预设补丁（缺省字段保留预设值），其他动作上五键是自定义轨道声明（fly/drop/pickup/focus 必须带 key）；'
    + 'extra=[{act,...},...] 恒叠加（不管有无预设都在既有步骤之外追加），元素 act ∈ spawn/pickup/drop/fly/focus/ensure，fly/focus 元素必须带 key',
  'rig/rigParams 只允许出现在 shot/cut/rig 类型的镜头上',
  'target 只允许出现在 follow 类型镜头上（跟随目标）；cut/shot/rig 的「对准哪个角色」用 subject，不要写 target',
  'intensity:1 / rate:1.0 / variant:"neutral" / isMovement:false / visible:true 写了等于没写，表达"默认"请直接省略',
  'characters[].skin 与 position 必填；position 缺失会导致序列化崩溃',
  'camera 时长用 duration 字段（秒），不要自己拼 dur= 文本',
];

// ────────────────────────────────────────────────────────────────
// 2. 归一化（依据本轮实读审计的 18 条规则）
// ────────────────────────────────────────────────────────────────

/**
 * 归一化 LLM 产出的 IR：剔除会被序列化丢弃/产生歧义的字段，补必需默认值。
 * 不修改传入对象（返回新对象）。
 * @param {object} ir
 * @returns {{ ir: object, notes: string[] }} ir 为归一化结果；notes 记录做了什么
 */
// scene.type 受控枚举/别名归一统一由 converters/scene-types.js 提供（单一真源）。
export { SCENE_TYPES, canonicalizeSceneType } from './scene-types.js?v=202612292140';

export function normalizeMacroIR(ir) {
  const notes = [];
  if (!ir || typeof ir !== 'object') {
    return { ir: { scene: null, camera: [], characters: [] }, notes: ['IR 非对象，已置空骨架'] };
  }
  const out = {};

  // —— scene ——
  if (ir.scene && typeof ir.scene === 'object') {
    const s = { ...ir.scene };
    // 规则4：只用 time，删掉 timeOfDay（会被复制成双键）
    if ('timeOfDay' in s) { delete s.timeOfDay; notes.push('scene.timeOfDay 已删除（只用 time）'); }
    // 规则3：rate===1.0 删（归一化）
    if (s.rate === 1.0 || s.rate === 1) { delete s.rate; notes.push('scene.rate=1.0 已归一化删除'); }
    if (s.type != null) {
      const canonicalType = canonicalizeSceneType(s.type);
      if (canonicalType !== s.type) {
        notes.push(`scene.type "${s.type}" 已归一化为 "${canonicalType}"`);
        s.type = canonicalType;
      }
    }
    out.scene = s;
  } else {
    out.scene = null;   // 序列化补 type=plains
  }

  // —— camera ——
  out.camera = Array.isArray(ir.camera) ? ir.camera.map(c => {
    if (!c || typeof c !== 'object') return c;
    const o = { ...c };
    // ★ r244 兜底：LLM 偶发用宏文本键名时映射到 IR 键名，避免字段被序列化静默丢弃。
    //   实测 E4：LLM 把景别写成 shot="MEDIUM"，而序列化只认 shotType ⇒ shot= 整列消失。
    if (o.shot != null && o.shotType == null) { o.shotType = o.shot; delete o.shot; notes.push(`camera[${o.time}] shot → shotType "${o.shotType}"`); }
    if (o.dur != null && o.duration == null) { o.duration = o.dur; delete o.dur; }
    // 规则5：rig/rigParams 只允许 shot/cut/rig
    if ('rig' in o && !['shot', 'cut', 'rig'].includes(o.type)) {
      delete o.rig; delete o.rigParams;
      notes.push(`camera[type=${o.type}] 的 rig/rigParams 已删除（仅 shot/cut/rig 允许）`);
    }
    // ★ 规则5b（r253·S2）：cut/shot/rig 的 `target` → `subject` 重映射。
    //   【背景】契约（9-宏语言完整语法规范.md §4.2/§4.3）：cut/shot/rig 的对准角色键是
    //     `subject`，`target` 专属 `follow`（跟随目标）。第236轮实测：LLM（及旧版
    //     storyboard-ir 渲染器）在 cut 上写 target=B 时，编译期只读 subject（缺省
    //     'center'=A/B 中点）⇒ 机位全拍空点（x 全 0），且 lintMacro/validateMacroIR
    //     此前零拦截 ⇒ 静默失效。
    //   【为什么重映射而不是删除】与规则5（rig on move 无意义 ⇒ 删）不同类：
    //     cut/shot/rig 上 target 的语义**无歧义**（对准哪个角色），只是键名用错；
    //     这与 r244 兜底 `shot→shotType`/`dur→duration` 同型（错键名、同语义 ⇒ 映射）。
    //     删字段会让「拍谁」信息整体退回 center，把可修复的输入变成信息丢失。
    //   【两个分支】subject 缺省 ⇒ 重映射（保留意图）；subject 已在场 ⇒ 删除 target
    //     （契约键优先，避免同一镜头两个互相矛盾的主体指涉）。两者都留 note。
    if ((o.type === 'cut' || o.type === 'shot' || o.type === 'rig')
        && o.target != null && o.target !== '') {
      const t = String(o.target).slice(0, 4);
      if (o.subject != null && o.subject !== '') {
        delete o.target;
        notes.push(`camera[type=${o.type}] 的 target=${t} 已删除（对准角色键是 subject，已用 subject=${o.subject}）`);
      } else {
        o.subject = t;
        delete o.target;
        notes.push(`camera[type=${o.type}] 的 target → subject「${t}」（cut/shot/rig 对准角色用 subject，target 是 follow 的跟随目标键）`);
      }
    }
    // 规则6：isMovement===false 删
    if (o.isMovement === false) { delete o.isMovement; }
    // ★ 规则13（第213轮）：shotType 归一到**官方小写宏值**
    //   背景：macroToLanguage 对 shotType 是纯透传（macro-system.js:566），
    //   LLM 若产大写 MEDIUM/CLOSE_UP，会直接写出 `shot=MEDIUM` 这种全仓从未有过的值。
    //   上轮只修了 storyboard-ir 渲染侧 + validateMacroIR 校验侧，**漏了本序列化出口**
    //   ⇒「只改局部、平行没跟上」复发。现在在归一化阶段就经 shot-key.js 单一出口转官方值。
    if ('shotType' in o && o.shotType != null && o.shotType !== '') {
      // ★ 第101轮 W4：不得把非法 raw 当合法写出（旧写法 `normalize(...) || o.shotType` 经 shotKeyToMacro
      //   对未知 key 返回 null 不替换，原值最终序列化成 shot=two_shot 之类非法 token）。
      //   现在：严格归一成功 → 官方小写宏值（two_shot 经 W1 别名 → medium_wide）；失败 → 保留原值并留 note，
      //   由 validateMacroIR 显式拒绝/进入修复轮。
      const strictKey = normalizeShotKeyStrict(o.shotType);
      if (strictKey) {
        const macroShot = shotKeyToMacro(strictKey);
        if (macroShot && macroShot !== o.shotType) {
          notes.push(`camera[type=${o.type}].shotType "${o.shotType}" → 官方小写宏值 "${macroShot}"`);
          o.shotType = macroShot;
        }
      } else {
        notes.push(`camera[type=${o.type}].shotType "${o.shotType}" 非法（无法归一），保留原值交 validateMacroIR 拒绝`);
      }
    }
    // ★ 规则14（第215轮）：anchor 归一到**小写锚点 id**
    //   背景：anchor 此前三环节全空（schema 声明了但 normalize/validate/serialize 都没管），
    //   实测 anchor=HEAD / anchor=头 / anchor=xyz 全部 ok=true 直接写出。
    //   失效链路：resolveAnchorWorldPosition(char,'HEAD') → ANCHOR_GROUPS['HEAD'] undefined
    //   → 返回 null → anchorPos=null → 镜头**静默退回默认取景**（与 shotType 静默兜底同构）。
    //   现在经 anchor-key.js 单一出口归一到小写 id（消费端可直接用）。
    if ('anchor' in o && o.anchor != null && o.anchor !== '') {
      const key = normalizeAnchorKeyStrict(o.anchor);
      if (key && key !== o.anchor) {
        notes.push(`camera[type=${o.type}].anchor "${o.anchor}" → 锚点 id "${key}"`);
        o.anchor = key;
      } else if (!key) {
        notes.push(`camera[type=${o.type}].anchor "${o.anchor}" 非法，已删除（避免下游静默失效）`);
        delete o.anchor;
      }
    }
    // 第106轮 W4：显式接受宏文本/API snake_case 别名 anchor_end。
    //   camelCase 是 IR 规范键；两个键同时非空且值不同时，不做猜测合并，以 camelCase 为准并留冲突 note。
    const hasEndCamel = Object.prototype.hasOwnProperty.call(o, 'anchorEnd')
      && o.anchorEnd != null && o.anchorEnd !== '';
    const hasEndSnake = Object.prototype.hasOwnProperty.call(o, 'anchor_end')
      && o.anchor_end != null && o.anchor_end !== '';
    if (hasEndSnake) {
      if (hasEndCamel) {
        if (String(o.anchorEnd) !== String(o.anchor_end)) {
          notes.push(`camera[type=${o.type}] 同时给出 anchorEnd="${o.anchorEnd}" 与 anchor_end="${o.anchor_end}"，已按 IR 键 anchorEnd 为准；snake_case 值未采用`);
        }
      } else {
        o.anchorEnd = o.anchor_end;
        notes.push(`camera[type=${o.type}].anchor_end → anchorEnd`);
      }
    }
    if (Object.prototype.hasOwnProperty.call(o, 'anchor_end')) delete o.anchor_end;

    // 第104轮 W1：anchorEnd 同构归一/非法删除（与起点同一单一出口）。
    if ('anchorEnd' in o && o.anchorEnd != null && o.anchorEnd !== '') {
      const endKey = normalizeAnchorKeyStrict(o.anchorEnd);
      if (endKey && endKey !== o.anchorEnd) {
        notes.push(`camera[type=${o.type}].anchorEnd "${o.anchorEnd}" → 锚点 id "${endKey}"`);
        o.anchorEnd = endKey;
      } else if (!endKey) {
        notes.push(`camera[type=${o.type}].anchorEnd "${o.anchorEnd}" 非法，已删除（避免同镜滑动静默失效）`);
        delete o.anchorEnd;
      }
    }
    // ★ 规则15（第48轮·A04）：copyOf / lane —— 2→3「分配」两键的透传与值域守卫。
    //   【为什么需要显式处理】本函数是 `{ ...c }` 宽松拷贝，**没有字段白名单**（不丢弃未知键），
    //     ⇒ copyOf/lane 其实已经能穿到序列化（macro-system.js:730-731 无条件读 cam.copyOf / cam.lane）；
    //     真正缺的是值域守卫与校验。实测（改前）：lane=5 会原样写出 `lane=5`，
    //     而解析侧 macro-system.js:436-437 只收 1~4 ⇒ 写出去的值重载后被丢，往返不闭合。
    //   【camera 侧不设 nid】`nid=` 在宏文本里只写在**动作行**（macro-system.js:751 读 act.nodeId）：
    //     同一个 nid 在动作行是「自身身份」、在镜头行退化成「引用来源」，一词二义会分叉。
    //     故镜头侧只保留 copyOf（引用来源）这一个名字；camera 上的 nid 是未知键，
    //     由上面的宽松透传原样穿过且**不产生 copyOf=**（已用反向用例钉死，见 s48-a04-assert 的 (a-neg)）。
    //   【lane 值域】越界/非整数不落字段（与 macro-system.js:436-437 解析口径逐字对齐），但**不静默**：
    //     留在 notes 里供上游修复轮看见；validateMacroIR 对未经归一化的原始 IR 另有硬校验。
    if ('lane' in o && o.lane !== undefined && o.lane !== null && !isLaneInRange(o.lane)) {
      notes.push(`camera[type=${o.type}].lane ${JSON.stringify(o.lane)} 非法（契约值域 ${LANE_MIN}~${LANE_MAX} 的整数），已删除`);
      delete o.lane;
    }
    return o;
  }) : [];

  // —— characters ——
  out.characters = Array.isArray(ir.characters) ? ir.characters.map(ch => {
    if (!ch || typeof ch !== 'object') return ch;
    const o = { ...ch };
    // ★ r244 兜底：角色位置宏文本键名 pos → IR 键名 position（validate 强制要求 position，缺省会进无谓修复轮）
    if (o.position == null && Array.isArray(o.pos)) { o.position = o.pos; delete o.pos; }
    // 规则2：删自定义 id（身份由下标决定）
    if ('id' in o) { delete o.id; notes.push('characters[].id 已删除（身份由下标决定）'); }
    // 规则8：visible===true 删
    if (o.visible === true) { delete o.visible; }
    // —— actions ——
    if (Array.isArray(o.actions)) {
      o.actions = o.actions.map(a => {
        if (!a || typeof a !== 'object') return a;
        const x = { ...a };
        // ★ WP21-API-1：动作 type 接地（canonical/alias 归一）。只做注册表派生别名精确归一，
        //  不做模糊映射：未知/方式词保留原值交 validator 给出候选与可删除提示，绝不静默硬改。
        if (x.type != null) {
          const grounded = resolveActionTypeAlias(x.type);
          if (grounded && grounded.actionType !== x.type) {
            const prevType = x.type;
            x.type = grounded.actionType;
            notes.push(`action[${prevType}] type "${prevType}" → "${x.type}"（动作接地别名）`);
          }
        }
        // ★ r244 兜底：动作时长宏文本键名 dur → IR 键名 duration（序列化只读 duration）
        if (x.dur != null && x.duration == null) { x.duration = x.dur; delete x.dur; }
        // ★ 第48轮·A04：动作颗粒身份宏文本键名 nid → IR 键名 nodeId（序列化只读 act.nodeId，
        //   macro-system.js:751 写 `nid=`）。与上面 shot→shotType / dur→duration 同型：错键名、同语义 ⇒ 映射。
        //   这是「颗粒身份 = 动作卡 nid」在 IR 侧的落点；copyOf 引用的就是这里写下的 id。
        if (x.nid != null && x.nid !== '') {
          const nidVal = String(x.nid);
          if (x.nodeId == null) {
            x.nodeId = nidVal;
            notes.push(`action[${x.type}] nid → nodeId "${nidVal}"`);
          } else if (String(x.nodeId) !== nidVal) {
            notes.push(`action[${x.type}] nid "${nidVal}" 与 nodeId "${x.nodeId}" 不同指，已保留 nodeId（契约键优先）`);
          }
          delete x.nid;
        }
        // 规则9：intensity===1 删
        if (x.intensity === 1) { delete x.intensity; }
        // 规则10：variant==='neutral' 删
        if (x.variant === 'neutral') { delete x.variant; }
        // 规则11：朝向按 type 二选一
        if (MOVEMENT_ACTIONS.has(x.type)) {
          if ('facing' in x) { delete x.facing; notes.push(`action[${x.type}] 的 facing 已删除（移动类用 start/endFacing）`); }
        } else {
          if ('startFacing' in x) delete x.startFacing;
          if ('endFacing' in x) delete x.endFacing;
        }
        // 规则11b（第89轮）：朝向值归一 —— 方向词（north/北 等）转弧度，复用 macro-system
        //   FACING_WORDS 单一真源（不建副本）。null/空串 = 「不指定」，删键等同省略
        //   （与序列化侧 act.facing !== null 跳过语义、规则13 handProps 'inherit' 删键先例一致，
        //   否则 LLM 常见的 "facing": null 会被新校验误拦进 repair_loop）；
        //   数字直通；可归一方向词原位转数字；其余非法值不删不吞，交给 validateMacroIR 报错。
        for (const fk of FACING_FIELDS) {
          if (!(fk in x)) continue;
          const v = x[fk];
          if (typeof v === 'number' && Number.isFinite(v)) continue;
          if (v === null || String(v).trim() === '') { delete x[fk]; notes.push(`action[${x.type}] 的 ${fk}=null 已省略（等同不指定）`); continue; }
          const key = String(v).trim().toLowerCase();
          if (Object.prototype.hasOwnProperty.call(FACING_WORDS, key)) {
            x[fk] = FACING_WORDS[key];
            notes.push(`action[${x.type}] 的 ${fk} 方向词 "${v}" 已转弧度 ${x[fk]}`);
          }
        }
        // 规则12：joints/transition 仅 pose
        if (x.type !== 'pose') {
          if ('joints' in x) { delete x.joints; notes.push(`action[${x.type}] 的 joints 已删除（仅 pose 有效）`); }
          if ('transition' in x) { delete x.transition; notes.push(`action[${x.type}] 的 transition 已删除（仅 pose 有效）`); }
        }
        // 规则13：handProps 值 'inherit' → 删除该键（等同缺省）
        if (x.handProps && typeof x.handProps === 'object') {
          const hp = {};
          for (const k of ['left', 'right']) {
            if (k in x.handProps && x.handProps[k] !== 'inherit') hp[k] = x.handProps[k];
          }
          if (Object.keys(hp).length === 0) delete x.handProps;
          else x.handProps = hp;
        }
        // 规则14（L36-B）：propOverrides 值必须是普通对象，否则整键删除（LLM 产字符串/数组是错键形态）
        if ('propOverrides' in x
            && (x.propOverrides === null || Array.isArray(x.propOverrides) || typeof x.propOverrides !== 'object')) {
          delete x.propOverrides;
          notes.push(`action[${x.type}] 的 propOverrides 已删除（值必须是对象）`);
        }
        // 规则15（L36-B 第64轮）：propOverrides.extra 归一化——
        //   非数组 → 删键；数组内非对象元素剔除；剔完为空 → 删键（残留空数组是假键）。
        //   元素级 act/key 的枚举硬校验在 validateMacroIR（归一只管形状，校验管语义）。
        if (x.propOverrides && typeof x.propOverrides === 'object' && !Array.isArray(x.propOverrides)
            && 'extra' in x.propOverrides) {
          const ex = x.propOverrides.extra;
          if (!Array.isArray(ex)) {
            delete x.propOverrides.extra;
            notes.push(`action[${x.type}] 的 propOverrides.extra 已删除（值必须是数组）`);
          } else {
            const kept = ex.filter(it => it && typeof it === 'object' && !Array.isArray(it));
            if (kept.length !== ex.length) {
              notes.push(`action[${x.type}] 的 propOverrides.extra 剔除 ${ex.length - kept.length} 个非对象元素`);
            }
            if (kept.length === 0) delete x.propOverrides.extra;
            else x.propOverrides.extra = kept;
          }
          if (Object.keys(x.propOverrides).length === 0) delete x.propOverrides;
        }
        return x;
      });
    }
    return o;
  }) : [];

  // —— 其余数组：缺省补空 ——
  out.subtitles = Array.isArray(ir.subtitles) ? ir.subtitles : [];
  // WP28-2P dependencies 合同：枚举 on∈{onStart,onComplete}、from/to 锚点真实存在、
  // 禁止指向 W10 武器攻/守卡（否则播放期 onComplete 触发把已对齐的防守卡后移，破坏接触同步）。
  const _depCharIdx = (v) => {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 26) return v;
    const s = String(v ?? '').trim().toUpperCase();
    if (/^[A-Z]$/.test(s)) return s.charCodeAt(0) - 65;
    const n = Number(s);
    return Number.isInteger(n) && n >= 0 && n < 26 ? n : -1;
  };
  const _cleanDeps = [];
  const _seenDep = new Set();
  for (const d of (Array.isArray(ir.dependencies) ? ir.dependencies : [])) {
    if (!d || typeof d !== 'object') { notes.push('dependencies 剔除非法项'); continue; }
    const on = d.on == null || d.on === '' ? 'onStart' : d.on;
    if (on !== 'onStart' && on !== 'onComplete') { notes.push(`dependencies 剔除非法 on=${d.on}`); continue; }
    const fci = _depCharIdx(d.fromChar), tci = _depCharIdx(d.toChar);
    const ft = Number(d.fromTime), tt = Number(d.toTime);
    if (fci < 0 || tci < 0 || !out.characters[fci] || !out.characters[tci] || !Number.isFinite(ft) || !Number.isFinite(tt)) {
      notes.push('dependencies 剔除悬空 from/to 引用'); continue;
    }
    const fAct = (out.characters[fci].actions || []).find((a) => Math.abs(Number(a.time) - ft) <= 0.5);
    const tAct = (out.characters[tci].actions || []).find((a) => Math.abs(Number(a.time) - tt) <= 0.5);
    if (!fAct || !tAct) { notes.push('dependencies 剔除无对应动作锚点的边'); continue; }
    if (isEngagementActionEligible(tAct.type, 'attack') || isEngagementActionEligible(tAct.type, 'defense')) {
      notes.push(`dependencies 剔除指向 W10 武器动作 ${tAct.type} 的边（W10 时间由接触对齐决定，不走触发后移）`);
      continue;
    }
    const delay = Number.isFinite(Number(d.delay)) && Number(d.delay) >= 0 ? Number(d.delay) : 0;
    const key = `${fci}:${ft}:${tci}:${tt}:${on}:${delay}`;
    if (_seenDep.has(key)) continue;
    _seenDep.add(key);
    _cleanDeps.push({
      fromChar: String.fromCharCode(65 + fci), fromTime: ft,
      toChar: String.fromCharCode(65 + tci), toTime: tt,
      on, delay,
    });
  }
  out.dependencies = _cleanDeps;
  out.effects = Array.isArray(ir.effects) ? ir.effects : [];

  return { ir: out, notes };
}

// ────────────────────────────────────────────────────────────────
// 3. Conformance 硬校验（先于 lint；只报"结构/枚举不合法"）
// ────────────────────────────────────────────────────────────────

/**
 * 结构 + 枚举校验（conformance）。返回错误数组，空 = 通过。
 * 与 lintMacro 的分工：本函数查 IR 层（字段/枚举/必填），lintMacro 查宏文本层。
 * @param {object} ir 已归一化的 IR
 * @returns {string[]} 错误列表
 */
function validateMacroIRLegacyStrings(ir) {
  const errs = [];
  if (!ir || typeof ir !== 'object') return ['IR 不是对象'];
  if (!Array.isArray(ir.characters) || ir.characters.length === 0) {
    errs.push('characters 必须是非空数组');
  }
  if (!Array.isArray(ir.camera)) errs.push('camera 必须是数组');

  if (Array.isArray(ir.characters)) {
    ir.characters.forEach((ch, i) => {
      const tag = `characters[${i}]`;
      if (!ch || typeof ch !== 'object') { errs.push(`${tag} 不是对象`); return; }
      if (typeof ch.skin !== 'string' || !ch.skin) errs.push(`${tag}.skin 缺失或非字符串`);
      if (!Array.isArray(ch.position) || ch.position.length !== 3
          || !ch.position.every(Number.isFinite)) {
        errs.push(`${tag}.position 必须是 [x,y,z] 有限数数组（缺失会导致序列化崩溃）`);
      }
      if (Array.isArray(ch.actions)) {
        ch.actions.forEach((a, j) => {
          const atag = `${tag}.actions[${j}]`;
          if (!a || typeof a !== 'object') { errs.push(`${atag} 不是对象`); return; }
          if (typeof a.time !== 'number' || !Number.isFinite(a.time)) errs.push(`${atag}.time 必须是有限数`);
          // ★ 第89轮：朝向值硬校验 —— normalize 阶段已把可归一方向词转弧度，走到这里
          //   仍非有限数的（LLM 编造的怪词）报错进 repair_loop，不静默丢弃（旧行为=序列化直通、解析时静默丢字段）。
          for (const fk of FACING_FIELDS) {
            if (fk in a && !(typeof a[fk] === 'number' && Number.isFinite(a[fk]))) {
              errs.push(`${atag}.${fk}="${a[fk]}" 不是弧度数或可识别方向词（可用 north/east/south/west/北/东/南/西）`);
            }
          }
          if (!isActionType(a.type)) errs.push(`${atag}.type 非法动作 "${a.type}"（合法 ${ACTION_TYPE_KEYS.length} 个，见 fields）`);
          // ★ L36-B：propOverrides 形状硬校验（编译前拒绝，不留给执行层运行时 warn）。
          //   无预设动作的自定义轨道：fly/focus 缺 key ⇒ 执行层无从引用道具（必失败）——拒绝；
          //   drop/pickup 缺 key 有执行层缺省语义（放下手中物/抓最近道具），放行；
          //   spawn 是创建、本来就不需要 key。武器动作预设自带 key，五键整类豁免。
          if (a.propOverrides && typeof a.propOverrides === 'object' && !Array.isArray(a.propOverrides)) {
            const hasPreset = !!(getActionMeta(a.type) && Array.isArray(getActionMeta(a.type).propScript));
            if (!hasPreset) {
              for (const k of ['fly', 'focus']) {
                const v = a.propOverrides[k];
                if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.key !== 'string') {
                  errs.push(`${atag}.propOverrides.${k} 缺 key：无预设动作的自定义道具轨道必须指定道具键（prop_${k}={"key":"_x",...}）`);
                }
              }
            }
            // ★ L36-B 第64轮：propOverrides.extra 元素硬校验（恒叠加步骤，**不分有无预设**——
            //   叠加出来的新步骤没有任何预设可借 key，fly/focus 缺 key 同样必失败）。
            if (Array.isArray(a.propOverrides.extra)) {
              const ACTS = new Set(['spawn', 'pickup', 'drop', 'fly', 'focus', 'ensure']);
              a.propOverrides.extra.forEach((it, ei) => {
                const etag = `${atag}.propOverrides.extra[${ei}]`;
                if (!it || typeof it !== 'object' || Array.isArray(it)) {
                  errs.push(`${etag} 必须是对象`);
                  return;
                }
                if (!ACTS.has(it.act)) {
                  errs.push(`${etag}.act 非法 "${it.act}"（合法 spawn/pickup/drop/fly/focus/ensure）`);
                  return;
                }
                if ((it.act === 'fly' || it.act === 'focus') && typeof it.key !== 'string') {
                  errs.push(`${etag} 缺 key：叠加的 ${it.act} 步骤必须指定道具键（key:"_x"）`);
                }
              });
            }
          }
        });
      }
    });
  }

  if (Array.isArray(ir.camera)) {
    ir.camera.forEach((c, i) => {
      const tag = `camera[${i}]`;
      if (!c || typeof c !== 'object') { errs.push(`${tag} 不是对象`); return; }
      if (typeof c.time !== 'number' || !Number.isFinite(c.time)) errs.push(`${tag}.time 必须是有限数`);
      // ★ fade_in/fade_out 是独立 timeline 转场事件，不是镜头 node type（与 lintMacro 口径一致豁免）
      if (!TIMELINE_TRANSITIONS.has(c.type) && !isCameraType(c.type)) {
        errs.push(`${tag}.type 非法镜头 "${c.type}"（合法 8 个）`);
      }
      if ('rig' in c && !isRigMove(c.rig)) errs.push(`${tag}.rig 非法运镜 "${c.rig}"（合法 20 个）`);
      // rig 只允许 shot/cut/rig（归一化应已处理，这里兜底再查一次）
      if ('rig' in c && !['shot', 'cut', 'rig'].includes(c.type)) {
        errs.push(`${tag}.rig 只允许出现在 shot/cut/rig 类型镜头（当前 type=${c.type}）`);
      }
      // ★ r253·S2：target 只允许 follow（与上方 rig 门控同型）。
      //   契约依据：9-宏语言完整语法规范.md §4.2（cut/shot/rig 关键字段 = shot/subject/…）
      //   + §4.3（target | 单词 | follow | 跟随目标）。cut/shot/rig 的对准角色键是 subject；
      //   normalizeMacroIR 规则5b 已把缺省 subject 的 target 重映射、把冲突的 target 删除，
      //   此处拦的是「重映射后仍带 target」的残留（如前两者都非法/被外部直接构造的 IR）。
      if ('target' in c && c.target != null && c.target !== '' && c.type !== 'follow') {
        errs.push(`${tag}.target 只允许出现在 follow 类型镜头（当前 type=${c.type}；对准角色请用 subject）`);
      }
      if ('view' in c && !VIEW_3.includes(c.view)) errs.push(`${tag}.view 非法 "${c.view}"`);
      if ('lens' in c && !LENS_5.includes(c.lens)) errs.push(`${tag}.lens 非法 "${c.lens}"`);
      if ('support' in c && !SUPPORT_3.includes(c.support)) errs.push(`${tag}.support 非法 "${c.support}"`);
      if ('relation' in c && !RELATION_6.includes(c.relation)) errs.push(`${tag}.relation 非法 "${c.relation}"`);
      // ★ 第211轮·补 shotType 校验（原不对称缺陷：查了 lens/support/relation/view 却独漏 shotType，
      //   导致 shotType=不存在xyz 能过校验，最终被消费端 resolveShotKey 静默兜底成 MEDIUM）。
      //   用 shot-key.js 严格归一：不合法即报错，把「静默 MEDIUM」变成「显式拒绝」。
      if ('shotType' in c && c.shotType != null && c.shotType !== '') {
        if (!normalizeShotKeyStrict(c.shotType)) {
          errs.push(`${tag}.shotType 非法景别 "${c.shotType}"（合法：15 大写键 / 71 别名 / 15 官方小写宏值）`);
        }
      }
      // ★ 第215轮·补 anchor 校验（原三环节全空：anchor=HEAD/头/xyz 全部 ok=true 写出，
      //   下游 resolveAnchorWorldPosition 查 ANCHOR_GROUPS 失败返回 null ⇒ 静默失效）。
      //   用 anchor-key.js 严格归一：不合法即报错。
      if ('anchor' in c && c.anchor != null && c.anchor !== '') {
        if (!normalizeAnchorKeyStrict(c.anchor)) {
          errs.push(`${tag}.anchor 非法锚点 "${c.anchor}"（合法：15 个锚点 id / 中文部位名 / 英文别名）`);
        }
      }
      // 第104轮 W1：终点锚点同值域校验；第106轮 W4：snake_case 别名同校验。
      if ('anchorEnd' in c && c.anchorEnd != null && c.anchorEnd !== '') {
        if (!normalizeAnchorKeyStrict(c.anchorEnd)) {
          errs.push(`${tag}.anchorEnd 非法终点锚点 "${c.anchorEnd}"（合法：锚点 id / 中文部位名 / 英文别名）`);
        }
      }
      if ('anchor_end' in c && c.anchor_end != null && c.anchor_end !== '') {
        if (!normalizeAnchorKeyStrict(c.anchor_end)) {
          errs.push(`${tag}.anchor_end 非法终点锚点 "${c.anchor_end}"（合法：锚点 id / 中文部位名 / 英文别名）`);
        }
      }
      // ★ 第48轮·A04：lane 契约值域硬校验（2→3「分配」侧）。
      //   只对**显式带 lane** 的镜头生效 ⇒ 无 lane 的既有产物零影响。
      //   normalizeMacroIR 规则15 已把越界值剔除并留 note；此处拦的是「未经归一化直接送检」或
      //   「归一化后被外部写回」的残留，口径与 macro-system.js:436-437 一致（1~4 整数）。
      if ('lane' in c && c.lane !== undefined && c.lane !== null && !isLaneInRange(c.lane)) {
        errs.push(`${tag}.lane 必须是 ${LANE_MIN}~${LANE_MAX} 的整数（当前 ${JSON.stringify(c.lane)}）`
          + `；lane 是 F${LANE_MIN}~F${LANE_MAX} 轨位契约值域，越界会被解析层丢弃（macro-system.js:436-437）`);
      }
      // ★ 第48轮·A04：带 copyOf 的 cut 必须同时有 subject（硬门禁）。
      //   【来源】宏解析层已有同判据告警 macro-system.js:1926-1935（L19）：
      //     cut 带 copyOf 却没写 subject ⇒ 相机对准世界原点、三帧拍到空地而不报错。
      //   本路径把它从 warn 升为**编译前硬校验**：LLM 产物在落文本之前就被拒，不进下游。
      //   【只判 cut】**与 L19 逐字同口径**：converge 主体由 group 决定，本来就可以没有 subject，
      //     一并收进来会产生大量误报（L19 注释已论证）。自由镜头（无 copyOf）更不受影响。
      if (c.copyOf != null && c.copyOf !== '') {
        if (typeof c.copyOf !== 'string') {
          errs.push(`${tag}.copyOf 必须是动作节点 id 字符串（当前 typeof=${typeof c.copyOf}）`);
        }
        if (c.type === 'cut' && (c.subject == null || c.subject === '')) {
          errs.push(`${tag}.copyOf 指向动作节点「${c.copyOf}」但缺 subject：`
            + 'cut 会对准世界原点、三帧拍到空地而不报错（宏解析层同判据仅 warn，见 macro-system.js:1926）');
        }
      }
    });
  }

  return errs;
}

// ────────────────────────────────────────────────────────────────
// 3b. WP15-F：字段级 violations + 结构化语义规则（场景枚举 / 说话人 / 话轮承载 / 对白情绪≠打斗）
// ────────────────────────────────────────────────────────────────

/** 明确战斗/接触依据：全部 phrase-level；禁止单字“打/砍/桥”等误伤（如“砍价/过桥摔”）。 */
export const EXPLICIT_COMBAT_EVIDENCE_RE = /(?:攻击|击打|击退|击倒|击中|打中|打到|打倒|打架|大打出手|动手打|出手攻击|挥拳|出拳|拳打|脚踢|踢向|踢中|踹向|踹中|踹开|砍向|砍去|砍中|挥砍|刀砍|劈砍|劈向|劈中|刺中|刺向|挥剑|举剑|拔剑|出剑|格挡|挡住|架住|挡开|闪避|闪开|躲开|侧身躲|躲过|中招|受击|被击|交手|交锋|战斗|搏斗|过招|厮杀|扭打|扑倒|撞倒|推开|推倒|推搡|抓住|拽住|拉扯|扇耳光|一巴掌|肢体接触|拳脚相向|兵刃相击|过桥摔|\b(?:attack|hit|dodge|block|parry|kick|uppercut|combat|strike|punch)\b)/i;

/** 语言冲突/情绪化对白：不得无条件映射为 attack/hit 等战斗动作。 */
export const EMOTIONAL_DIALOGUE_RE = /(拒绝|不行|不可以|不能|不要|别这样|别急|别走|别碰|催促|快点|赶紧|抓紧|讨价还价|还价|便宜|商量|讨论|拜托|求求你|焦急|着急|怎么办|为什么|怎么会|听我说|冷静)/;

const COMBAT_EXPLICIT_TYPES = new Set(['attack', 'hit', 'dodge', 'kick', 'uppercut', 'parry_kick', 'dodge_weapon']);

/** 动作是否属于战斗类：由 node-registry 元数据派生（stance/eventType/animState），不硬编码第二份表。 */
export function isCombatActionType(type) {
  if (COMBAT_EXPLICIT_TYPES.has(type)) return true;
  const meta = getActionMeta(type) || {};
  if (meta.stance === 'attack' || meta.stance === 'defense') return true;
  const state = `${meta.eventType || ''} ${meta.animState || ''}`;
  return /(attack|combat|hit|dodge|block|parry|strike|swing)/i.test(state);
}

function makeIrViolation({ path = '', code, message, repairHint = '', severity = 'error', ...extra }) {
  const segs = String(path).split('.');
  const last = segs[segs.length - 1] || '';
  const field = last.replace(/\[\d+\]/g, '') || '';
  return { path, field, code, message, repairHint, severity, ...extra };
}

function pathFromLegacyMessage(msg) {
  const m = String(msg).match(/^([A-Za-z_]\w*(?:\[\d+\])*(?:\.[A-Za-z_]\w*(?:\[\d+\])*)*)/);
  return m ? m[1] : '';
}

/** 字幕 speaker 映射到 characters 下标：支持 A/B/C、角色A/人物B，以及角色 name（若 IR 带）。 */
export function resolveMacroSubtitleSpeakerIndex(ir, speaker) {
  const chars = Array.isArray(ir?.characters) ? ir.characters : [];
  const raw = String(speaker ?? '').trim();
  if (!raw) return -1;
  const m = raw.match(/^(?:角色|人物)?\s*([A-Za-z])$/);
  if (m) {
    const idx = m[1].toUpperCase().charCodeAt(0) - 65;
    return idx >= 0 && idx < chars.length ? idx : -1;
  }
  return chars.findIndex(c => c && c.name && String(c.name) === raw);
}

function actionCoversTime(action, t) {
  if (!action || typeof action.time !== 'number' || !Number.isFinite(action.time)) return false;
  const meta = getActionMeta(action.type) || {};
  const dur = (typeof action.duration === 'number' && action.duration > 0)
    ? action.duration
    : (Number(meta.duration) || 1);
  return t >= action.time - 0.05 && t <= action.time + dur + 0.05;
}

function subtitleOverlapsAction(sub, action) {
  if (!sub || typeof sub.time !== 'number') return false;
  if (typeof action.time !== 'number') return false;
  const meta = getActionMeta(action.type) || {};
  const dur = (typeof action.duration === 'number' && action.duration > 0)
    ? action.duration
    : (Number(meta.duration) || 1);
  return sub.time >= action.time - 0.25 && sub.time <= action.time + dur + 0.25;
}

function parseEvidenceLineTime(line) {
  const hm = String(line).match(/\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/);
  if (hm) return (+hm[1]) * 60 + (+hm[2]);
  const range = String(line).match(/(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\s*(?:s|秒)/);
  if (range) return +range[1];
  const sec = String(line).match(/(?:^|[\s（(])(\d+(?:\.\d+)?)\s*(?:s|秒)/);
  if (sec) return +sec[1];
  const lead = String(line).match(/^\s*(\d+(?:\.\d+)?)\s*[:：]/);
  if (lead) return +lead[1];
  return null;
}

/** 取动作时间附近的分镜行作为战斗依据窗口；无时间行时退回整段分镜。 */
function parseStructuredCueTokensSafe(sourceText) {
  try {
    return (extractCombatFacts(sourceText)?.facts?.length || 0) > 0;
  } catch (_) { return false; }
}
function combatEvidenceSourceForAction(sourceText, action) {
  if (!sourceText) return '';
  const meta = getActionMeta(action.type) || {};
  const dur = (typeof action.duration === 'number' && action.duration > 0)
    ? action.duration
    : (Number(meta.duration) || 1);
  const start = action.time - 2.5;
  const end = action.time + dur + 2.5;
  const lines = String(sourceText).split(/\r?\n/);
  const near = [];
  for (const line of lines) {
    const t = parseEvidenceLineTime(line);
    if (t != null && t >= start && t <= end) near.push(line);
  }
  return near.length ? near.join('\n') : String(sourceText);
}

/**
 * 校验并返回字段级 violations。
 * options:
 *   - sourceText：原始分镜/故事文本（用于战斗动作的显式依据检查）
 *   - skipStructural / skipScene / skipSpeaker / skipTurnCarry / skipCombat：按阶段跳过
 *   - onlyTurnCarry：只查“每话轮有承载动作或显式 note”（ensureSpeechActions 之后调用）
 */
function validateMacroIRViolations(ir, options = {}) {
  if (!ir || typeof ir !== 'object') {
    return [makeIrViolation({
      path: '', code: 'ir-not-object', message: 'IR 不是对象',
      repairHint: '输出一个 JSON 对象作为完整 macro IR。',
    })];
  }
  const flags = options.onlyTurnCarry
    ? { skipStructural: true, skipScene: true, skipSpeaker: true, skipTurnCarry: false, skipCombat: true }
    : options;
  const out = [];

  if (!flags.skipStructural) {
    for (const msg of validateMacroIRLegacyStrings(ir)) {
      const path = pathFromLegacyMessage(msg);
      // ── WP21-API-1：动作 type / 镜头 type 的违规给出可执行候选与删除/合并提示 ──
      const am = path.match(/^characters\[(\d+)\]\.actions\[(\d+)\]\.type$/);
      if (am) {
        const ci = Number(am[1]);
        const ai = Number(am[2]);
        const current = ir?.characters?.[ci]?.actions?.[ai]?.type;
        const g = groundActionType(current);
        out.push(makeIrViolation({
          path,
          code: 'action-type-not-in-enum',
          message: msg,
          repairHint: g.repairHint || `把 ${path} 改为合法动作 key；若是方式/状态词则删除该 action 或并入同角色相邻 talk。`,
          current: current ?? '',
          allowedCandidates: (g.candidates || []).map((c) => c.type),
          candidateDetails: (g.candidates || []).map((c) => ({ type: c.type, label: actionDisplayLabel(c.type) })),
          canOmit: true,
        }));
        continue;
      }
      const cm = path.match(/^camera\[(\d+)\]\.type$/);
      if (cm) {
        const ci = Number(cm[1]);
        const current = ir?.camera?.[ci]?.type;
        const meta = buildCameraTypeViolationMetadata(current);
        out.push(makeIrViolation({
          path,
          code: 'camera-type-not-in-enum',
          message: msg,
          repairHint: meta.repairHint,
          current: meta.current ?? '',
          allowedCandidates: meta.allowedCandidates,
        }));
        continue;
      }
      out.push(makeIrViolation({
        path, code: 'ir-conformance', message: msg,
        repairHint: `只改 ${path || '对应字段'} 使其满足该条，保留其他字段与整体结构不变。`,
      }));
    }
    // WP31：把 lintMacro 既有的 move/orbit 可播性硬门禁前移到 IR 结构校验（不在 lint 最后一刻才首次暴露，
    // 避免模型在不知道缺 to 的情况下把修复轮预算全耗在前序检查上）。判定条件与 lib/cli-core.mjs 逐字同源，
    // 不填默认坐标、不放宽门禁。文本出口合同层（skipStructural:true）与话轮单项检查（onlyTurnCarry）不重复执行。
    const irCams = Array.isArray(ir.camera) ? ir.camera : [];
    irCams.forEach((c, ci) => {
      if (!c || typeof c !== 'object') return;
      if (c.type === 'move') {
        const hasTo = Array.isArray(c.to) && c.to.length >= 3
          && c.to.every(v => typeof v === 'number' && Number.isFinite(v));
        if (!hasTo) {
          out.push(makeIrViolation({
            path: `camera[${ci}].to`,
            code: 'camera-move-missing-to',
            message: `camera[${ci}] move 类型缺少合法 to=（目的地 [x,y,z] 坐标），镜头不会平移`,
            repairHint: `move 是绝对世界坐标平移，必须补 to:[x,y,z]。若原意只是相对主体的首尾机位渐变（分镜行带 dist_end/az_end/elev_end 而未给绝对坐标 to），把 camera[${ci}].type 改为 "shot" 或 "cut"（保留 shotType/subject 及 azimuth/distance/elevation 与 azimuthEnd/distanceEnd/elevationEnd 成对），不要把终点三元组留在缺 to 的 move 上。`,
            current: c.to ?? null,
            allowedCandidates: ['move', 'shot', 'cut'],
          }));
        }
      } else if (c.type === 'orbit') {
        const hasCenter = Array.isArray(c.center) || Array.isArray(c.to);
        const hasRadius = (c.radius !== undefined && c.radius !== null) || Array.isArray(c.offset);
        if (!hasCenter) {
          out.push(makeIrViolation({
            path: `camera[${ci}].center`,
            code: 'camera-orbit-missing-center',
            message: `camera[${ci}] orbit 类型缺少 center=（环绕中心坐标；也可用 to=），将静默环绕世界原点`,
            repairHint: `orbit 必须补环绕中心 center:[x,y,z]（如对准角色 A，参考其位置坐标），或明确改为以角色为主体的 follow/shot 类型；不得省略 center 依赖原点兜底。`,
            current: c.center ?? null,
          }));
        }
        if (!hasRadius) {
          out.push(makeIrViolation({
            path: `camera[${ci}].radius`,
            code: 'camera-orbit-missing-radius',
            message: `camera[${ci}] orbit 类型缺少 radius=（环绕半径；也可用 offset=），将用缺省半径 20`,
            repairHint: `按分镜距离或景别距离给 orbit 补显式 radius（正数格数，显式 0 亦可），不要用默认值掩盖缺失。`,
            current: c.radius ?? null,
          }));
        }
      }
    });
  }

  const scan = flags.onlyTurnCarry ? [] : [ir];

  if (!flags.skipScene && scan.length) {
    const t = typeof ir.scene?.type === 'string' ? ir.scene.type : '';
    if (t && !SCENE_TYPES.includes(t)) {
      out.push(makeIrViolation({
        path: 'scene.type',
        code: 'scene-type-not-in-enum',
        message: `scene.type "${t}" 不在受控场景枚举内（合法：${SCENE_TYPES.join('/')}）`,
        repairHint: `把 scene.type 改为 ${SCENE_TYPES.join('/')} 之一；码头/渡口/桥岸归 bridge，室内归 interior，不确定时用 plains。`,
        current: t,
        allowed: SCENE_TYPES.slice(),
      }));
    }
  }

  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const subs = Array.isArray(ir.subtitles) ? ir.subtitles : [];

  if (!flags.skipSpeaker && scan.length) {
    subs.forEach((sub, i) => {
      const idx = resolveMacroSubtitleSpeakerIndex(ir, sub?.speaker);
      if (idx < 0) {
        const valid = chars.map((_, j) => String.fromCharCode(65 + j)).join('/');
        out.push(makeIrViolation({
          path: `subtitles[${i}].speaker`,
          code: 'subtitle-speaker-unmapped',
          message: `subtitles[${i}].speaker "${sub?.speaker ?? ''}" 无法映射到 characters 中的角色（有效：${valid || '无角色'}）`,
          repairHint: `把 subtitles[${i}].speaker 改为角色表内的 id（${valid || 'A'}）；不得留空或指向不存在角色。`,
          current: sub?.speaker ?? '',
        }));
      }
    });
  }

  if (!flags.skipTurnCarry) {
    subs.forEach((sub, i) => {
      if (!sub || typeof sub.time !== 'number' || !Number.isFinite(sub.time)) return;
      const idx = resolveMacroSubtitleSpeakerIndex(ir, sub.speaker);
      if (idx < 0 || !chars[idx]) return; // speaker 问题由 subtitle-speaker-unmapped 报
      const explicitNote = String(sub.note ?? sub.extras?.note ?? '').trim();
      if (explicitNote) return;
      const actions = Array.isArray(chars[idx].actions) ? chars[idx].actions : [];
      if (actions.some(a => actionCoversTime(a, sub.time))) return;
      const who = String(sub.speaker || String.fromCharCode(65 + idx));
      out.push(makeIrViolation({
        path: `subtitles[${i}]`,
        code: 'subtitle-turn-uncarried',
        message: `subtitles[${i}]（${who}@${sub.time}s）没有同说话人的承载动作，也没有显式 note`,
        repairHint: `在 characters[${idx}].actions 添加/调整 {type:"talk", time:${sub.time}, duration:至少到下一动作或镜尾} 覆盖该话轮，或给 subtitles[${i}].note 写明无需说话动作的显式理由；禁止改挂其他角色。`,
      }));
    });
  }

  if (!flags.skipCombat && scan.length) {
    const sourceText = String(options.sourceText || '');
    // WP28-1P：来源中的规范 cue / 紧凑攻防串抽出的精确 facts，按「角色+动作」直接构成显式依据
    // （修 17 组 W10 预设卡中文名只有 5/17 命中 EXPLICIT_COMBAT_EVIDENCE_RE、11/17 被误拦的问题）
    const factBacked = new Set();
    if (sourceText) {
      try {
        for (const f of (extractCombatFacts(sourceText).facts || [])) {
          if (f.attackAction) factBacked.add(`${f.attacker}:${f.attackAction}`);
          if (f.defenseAction) factBacked.add(`${f.defender}:${f.defenseAction}`);
        }
      } catch (_) { /* 事实解析异常不阻断既有依据判定 */ }
    }
    let nonTalkCount = 0;
    chars.forEach((ch) => { for (const a of (Array.isArray(ch?.actions) ? ch.actions : [])) if (a && a.type && a.type !== 'talk') nonTalkCount++; });
    if (sourceText && nonTalkCount === 0 && (factBacked.size > 0 || parseStructuredCueTokensSafe(sourceText))) {
      out.push(makeIrViolation({
        path: 'characters.actions',
        code: 'ir-empty-action-content',
        message: 'IR 只剩 talk 承载动作或空动作轨，丢失了分镜/事实中明确给出的非说话动作',
        repairHint: `按分镜原文或阶段①结构化动作清单恢复非说话动作（含原动作 type、归属角色、time 与 target），不要用整轨 talk 冒充动作抽取完成。`,
      }));
    }
    chars.forEach((ch, ci) => {
      const charId = String.fromCharCode(65 + ci);
      (Array.isArray(ch?.actions) ? ch.actions : []).forEach((a, ai) => {
        if (!a || !isCombatActionType(a.type)) return;
        const actionNote = String(a.note || '');
        const nearSource = combatEvidenceSourceForAction(sourceText, a);
        const metaCn = (getActionMeta(a.type)?.cn || []).filter((w) => typeof w === 'string' && w.length >= 2);
        const explicitByFact = factBacked.has(`${charId}:${a.type}`);
        const explicitByLabel = !!nearSource && metaCn.some((w) => nearSource.includes(w));
        const explicitInNote = EXPLICIT_COMBAT_EVIDENCE_RE.test(actionNote);
        const explicitInSource = nearSource ? EXPLICIT_COMBAT_EVIDENCE_RE.test(nearSource) : false;
        const overlappingSubs = subs.filter(s => subtitleOverlapsAction(s, a));
        const explicitInSub = overlappingSubs.some(s => EXPLICIT_COMBAT_EVIDENCE_RE.test(String(s?.text || '')));
        const explicit = explicitInNote || explicitInSub || explicitInSource || explicitByFact || explicitByLabel;
        const emotionalOverlap = overlappingSubs.some(s =>
          EMOTIONAL_DIALOGUE_RE.test(String(s?.text || '')) && !EXPLICIT_COMBAT_EVIDENCE_RE.test(String(s?.text || '')));
        // 无分镜上下文时（直接调用 validateMacroIR），仅在“情绪对白重叠且无显式依据”时判红，避免误伤已有测试。
        const shouldFlag = sourceText
          ? (!explicit || (emotionalOverlap && !explicitInNote && !explicitInSub && !explicitByFact && !explicitByLabel))
          : (emotionalOverlap && !explicitInNote && !explicitInSub);
        if (!shouldFlag) return;
        out.push(makeIrViolation({
          path: `characters[${ci}].actions[${ai}].type`,
          code: 'combat-action-without-evidence',
          message: `characters[${ci}].actions[${ai}] 使用战斗动作 "${a.type}"，但分镜/动作 note 中没有明确攻击、击打、闪避、格挡或肢体接触依据（对白情绪不等于打斗）`,
          repairHint: `先对照分镜原文：若分镜确实写了该招式/动作（含武器动作中文名或结构化清单「（A招式>B、B防守>A）」），保留 "${a.type}" 并在该 action.note 写明对应分镜原句（或将原文招式名写回对应镜头 desc）；仅当分镜确实只有拒绝/催促/争吵等情绪对白而没有攻防情节时，才改为 talk/face 等表演动作。`,
          current: a.type,
        }));
      });
    });
  }

  return out;
}

export { validateMacroIRViolations };

/** 兼容旧调用：返回 message 字符串数组；需要字段级对象请用 validateMacroIRViolations。 */
export function validateMacroIR(ir, options = {}) {
  return validateMacroIRViolations(ir, options).map(v => v.message);
}

/**
 * 时间成本 conformance（第93轮：API 2→3 接时间成本表，与 time-cost.js 单一真源）。
 * 第92轮成本表只接到本地 2→3（planSocialBeats 拟合）与 API 1→2 门禁，API 2→3 的
 * macro-ir 管线仍不校验动作/台词时长（调用缺失）。本函数补齐：
 *   ① 非移动动作 time+duration ≤ 所在镜头尾（移动类跨切点豁免，与 1→2 门禁同口径）；
 *   ② 字幕台词秒数 ≤ 所在镜头时长（speechSeconds：ceil(字数/8)+1s）。
 * 缺 duration 的动作不查（缺数据不臆造）；无 shots 时不查（无从判定窗口）。
 * @param {object} ir 已归一化 IR
 * @param {Array<{startT:number,endT:number}>} shots parseShotLine 解析出的镜头几何
 * @returns {string[]} 错误列表（空 = 通过）
 */
export function validateMacroTimeline(ir, shots) {
  const errs = [];
  if (!ir || typeof ir !== 'object' || !Array.isArray(shots) || shots.length === 0) return errs;
  // ★ 第94轮 W4-E：查找容差 1e-6 → 0.05（切点后 0.01s 的浮点漂移不误杀）。
  const hostOf = (t) => shots.find(s => typeof s.startT === 'number' && typeof s.endT === 'number'
    && t >= s.startT - 0.05 && t < s.endT);
  (ir.characters || []).forEach((ch, i) => {
    (ch.actions || []).forEach((a, j) => {
      if (!a || typeof a.time !== 'number' || typeof a.duration !== 'number') return;
      if (MOVEMENT_ACTIONS.has(a.type)) return;
      const host = hostOf(a.time);
      // ★ 第94轮 W4-E：动作落镜——原实现找不到宿主直接 return（静默跳过），
      //   现在报「未落镜」（落镜外属真错误：门禁必须可见，交 repair 定向修正）。
      if (!host) {
        errs.push(`characters[${i}].actions[${j}] ${a.type} 起始 time ${a.time}s 未落在任何镜头窗内`);
        return;
      }
      const end = a.time + a.duration;
      if (end > host.endT + 0.05) {
        errs.push(`characters[${i}].actions[${j}] ${a.type} 结束 ${+end.toFixed(2)}s > 所在镜头尾 ${host.endT}s`);
      }
    });
  });
  (ir.subtitles || []).forEach((sub, j) => {
    if (!sub || typeof sub.time !== 'number') return;
    const host = hostOf(sub.time);
    // ★ 第94轮 W4-E：字幕落镜——同上，找不到宿主不再静默跳过。
    if (!host) {
      errs.push(`subtitles[${j}] 时间 ${sub.time}s 未落在任何镜头窗内`);
      return;
    }
    const need = speechSeconds(sub.text);
    const span = host.endT - host.startT;
    // ★ 第94轮 W4-E：由「need > 整镜长」改为「need > 自 time 起到镜尾的余量」——
    //   字幕落镜中后段且余量装不下台词（改前放行、改后必拦）；time 在镜首时与旧口径等价。
    //   仍不加 >8s 硬门禁：长镜独白（time=镜首）按现行契约合法。
    const avail = span - (sub.time - host.startT);
    if (need > avail + 0.05) {
      errs.push(`subtitles[${j}] 台词需 ${need}s（语速口径 time-cost.js），自 time 起到镜尾仅余 ${+avail.toFixed(2)}s（镜头 ${+span.toFixed(2)}s）`);
    }
  });
  return errs;
}

// ────────────────────────────────────────────────────────────────
// 3.5 对白→说话动作承载契约
// ────────────────────────────────────────────────────────────────

const SPEECH_ACTION_EPS = DIALOGUE_CARRIER_COVER_EPS;
const SPEECH_ACTION_NEAR_START = DIALOGUE_CARRIER_NEAR_START;
const SPEECH_ACTION_MIN_GAP = DIALOGUE_CARRIER_MIN_GAP;

function finiteSpeechNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function resolveSpeakerCharacterIndex(speaker, characterCount) {
  const match = String(speaker ?? '').trim().match(/^(?:角色\s*)?([A-Z])$/i);
  if (!match) return -1;
  const index = match[1].toUpperCase().charCodeAt(0) - 65;
  return index >= 0 && index < characterCount ? index : -1;
}

function speechActionEnd(action) {
  const start = finiteSpeechNumber(action?.time);
  if (start === null) return null;
  const explicitDuration = finiteSpeechNumber(action?.duration);
  if (explicitDuration !== null && explicitDuration > 0) return start + explicitDuration;
  const metaDuration = finiteSpeechNumber(getActionMeta(action?.type)?.duration);
  // 多数动作的自然时长由执行层/序列化默认值决定；IR 缺 duration 时用 1s 保守判断覆盖，
  // 宁可少补一张 talk，也不要在已有表演卡上制造同刻双动作冲突。
  return start + (metaDuration !== null && metaDuration > 0 ? metaDuration : 1);
}

function collectSpeechWindows(shots, cameras) {
  if (Array.isArray(shots) && shots.length) {
    return shots
      .map((w) => ({ start: finiteSpeechNumber(w.startT), end: finiteSpeechNumber(w.endT) }))
      .filter((w) => w.start !== null && w.end !== null && w.end > w.start);
  }
  return (Array.isArray(cameras) ? cameras : [])
    .map((c) => {
      const start = finiteSpeechNumber(c?.time);
      const duration = finiteSpeechNumber(c?.duration);
      return start !== null && duration !== null && duration > 0
        ? { start, end: start + duration }
        : null;
    })
    .filter(Boolean);
}

/**
 * 为没有动作承载的字幕补一张同角色 talk 卡。
 *
 * 这里只做“能稳定绑定”的最小结构补齐：若台词起点已被同角色动作覆盖，或 0.1s 内已有
 * 同刻动作，则不重复添加；若下一动作很近（<0.25s），也不硬塞一张会重叠的短 talk。
 * 补出的 talk 先只填到下一动作/镜尾；台词更长的部分交给播放态 W9 时序规划延长并 ripple。
 *
 * @returns {{added:number, skipped:Array<{subtitleIndex:number,reason:string}>}}
 */
export function ensureSpeechActions(ir, shots = null, notes = []) {
  const result = { added: 0, skipped: [] };
  if (!ir || typeof ir !== 'object' || !Array.isArray(ir.characters) || !Array.isArray(ir.subtitles)) {
    return result;
  }

  const windows = collectSpeechWindows(shots, ir.camera);
  const hostEndAt = (time) => {
    let end = null;
    for (const w of windows) {
      if (time >= w.start - SPEECH_ACTION_EPS && time < w.end - SPEECH_ACTION_EPS) {
        end = end === null ? w.end : Math.min(end, w.end);
      }
    }
    return end;
  };

  ir.subtitles.forEach((sub, subtitleIndex) => {
    if (!sub || typeof sub !== 'object') return;
    const start = finiteSpeechNumber(sub.time);
    if (start === null) {
      result.skipped.push({ subtitleIndex, reason: 'invalid-time' });
      return;
    }

    const characterIndex = resolveSpeakerCharacterIndex(sub.speaker, ir.characters.length);
    if (characterIndex < 0) {
      result.skipped.push({ subtitleIndex, reason: 'unmapped-speaker' });
      notes.push(`subtitles[${subtitleIndex}] speaker="${sub.speaker}" 无法映射到 A/B 角色，未自动补说话动作`);
      return;
    }

    const character = ir.characters[characterIndex];
    if (!character || typeof character !== 'object') return;
    if (!Array.isArray(character.actions)) character.actions = [];
    const actions = character.actions;

    const sameStart = actions.find((action) => {
      const actionStart = finiteSpeechNumber(action?.time);
      return actionStart !== null && Math.abs(actionStart - start) <= SPEECH_ACTION_NEAR_START;
    });
    if (sameStart) {
      result.skipped.push({ subtitleIndex, reason: 'same-start-action' });
      return;
    }

    const covering = actions.find((action) => {
      const actionStart = finiteSpeechNumber(action?.time);
      const actionEnd = speechActionEnd(action);
      return actionStart !== null && actionEnd !== null
        && start >= actionStart - SPEECH_ACTION_EPS
        && start < actionEnd - SPEECH_ACTION_EPS;
    });
    if (covering) {
      result.skipped.push({ subtitleIndex, reason: 'covered-by-action' });
      return;
    }

    const nextStart = actions.reduce((nearest, action) => {
      const actionStart = finiteSpeechNumber(action?.time);
      if (actionStart === null || actionStart <= start + SPEECH_ACTION_EPS) return nearest;
      return nearest === null ? actionStart : Math.min(nearest, actionStart);
    }, null);

    if (nextStart !== null && nextStart - start < SPEECH_ACTION_MIN_GAP) {
      result.skipped.push({ subtitleIndex, reason: 'upcoming-action-too-close' });
      return;
    }

    const speechDuration = finiteSpeechNumber(sub.duration);
    const need = speechDuration !== null && speechDuration > 0
      ? speechDuration
      : speechSeconds(sub.text);
    let duration = need;
    if (nextStart !== null) duration = Math.min(duration, nextStart - start);
    const shotEnd = hostEndAt(start);
    if (shotEnd !== null) duration = Math.min(duration, shotEnd - start);
    duration = Number(duration.toFixed(3));

    if (duration < SPEECH_ACTION_MIN_GAP) {
      result.skipped.push({ subtitleIndex, reason: 'insufficient-gap-or-shot-window' });
      return;
    }

    const talkAction = { time: Number(start.toFixed(3)), type: 'talk', duration };
    const insertAt = actions.findIndex((action) => {
      const actionStart = finiteSpeechNumber(action?.time);
      return actionStart !== null && actionStart > start + SPEECH_ACTION_EPS;
    });
    if (insertAt >= 0) actions.splice(insertAt, 0, talkAction);
    else actions.push(talkAction);

    result.added += 1;
    notes.push(`subtitles[${subtitleIndex}] 为角色 ${sub.speaker} 补承载动作 talk@${talkAction.time} dur=${duration}（台词不足时长由播放时序规划延长）`);
  });

  return result;
}

// ────────────────────────────────────────────────────────────────
// 4. 序列化：IR → 宏 DSL 文本
// ────────────────────────────────────────────────────────────────

/**
 * IR → 宏 DSL 文本（确定性，委托 macroToLanguage）。
 * 调用前应已 normalize + validate。
 * @param {object} ir
 * @returns {string} 宏语言文本
 */
export function serializeMacroIR(ir) {
  return macroToLanguage(ir);
}

/** 一站式：归一化 → 校验 → 序列化（供节点编排调用） */
export function irToMacroText(rawIR) {
  const { ir, notes } = normalizeMacroIR(rawIR);
  const errors = validateMacroIR(ir);
  if (errors.length > 0) {
    return { ok: false, output: '', errors, notes };
  }
  const output = serializeMacroIR(ir);
  return { ok: true, output, errors: [], notes };
}
