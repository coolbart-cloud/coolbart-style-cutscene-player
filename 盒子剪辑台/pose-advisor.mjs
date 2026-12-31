// ============================================================
// pose-advisor.mjs — 姿态序列合成"算法顾问"（暂用 API 对话接口）
// 用法: node pose-advisor.mjs "问题文本" [--sys 自定义系统提示文件]
//        node pose-advisor.mjs --mode sequence --start start_joints.json --end end_joints.json [--out 输出文件]
// 无参数时使用内置默认问题
// ============================================================
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolveLLMConfig } from './lib/llm-config.mjs?v=202612292140';
import { requestLLMOnce } from './lib/llm-http.mjs?v=202612292140';
// S18x：API算法直接桥接5010动作库（node端用相对路径，不经过浏览器版 action-assets.js）
// 5010动作文件名是状态名，5000用短名，此处建立映射
import { category as idle_cat } from './js/actions/idle.js?v=202612292140';
import { category as walk_cat } from './js/actions/walking.js?v=202612292140';
import { category as run_cat } from './js/actions/running.js?v=202612292140';
import { category as sit_cat } from './js/actions/sitting.js?v=202612292140';
import { category as stand_cat } from './js/actions/standing.js?v=202612292140';
import { category as wave_cat } from './js/actions/waving.js?v=202612292140';
import { category as nod_cat } from './js/actions/nodding.js?v=202612292140';
import { category as shake_head_cat } from './js/actions/shaking_head.js?v=202612292140';
import { category as look_around_cat } from './js/actions/looking_around.js?v=202612292140';
import { category as point_cat } from './js/actions/pointing.js?v=202612292140';
import { category as bow_cat } from './js/actions/bowing.js?v=202612292140';
import { category as shrug_cat } from './js/actions/shrugging.js?v=202612292140';
import { category as cheer_cat } from './js/actions/cheering.js?v=202612292140';
import { category as stretch_cat } from './js/actions/stretching.js?v=202612292140';
import { category as attack_cat } from './js/actions/attacking.js?v=202612292140';
import { category as kick_cat } from './js/actions/kicking.js?v=202612292140';
import { category as uppercut_cat } from './js/actions/uppercutting.js?v=202612292140';
import { category as cast_cat } from './js/actions/casting.js?v=202612292140';
import { category as jump_cat } from './js/actions/jumping.js?v=202612292140';
import { category as hit_cat } from './js/actions/hit.js?v=202612292140';
import { category as dodge_cat } from './js/actions/dodge.js?v=202612292140';
import { category as backstep_cat } from './js/actions/backstepping.js?v=202612292140';
import { category as face_cat } from './js/actions/face.js?v=202612292140';
import { category as stop_cat } from './js/actions/stop.js?v=202612292140';
import { category as crouch_cat } from './js/actions/crouch.js?v=202612292140';
import { category as land_cat } from './js/actions/land.js?v=202612292140';

// node端动作资产桥接：category来自5010，duration对齐actions.json/SSOT v1.2
const ENGINE_CATEGORY = {
  idle: idle_cat, walk: walk_cat, run: run_cat, sit: sit_cat, stand: stand_cat,
  wave: wave_cat, nod: nod_cat, shake_head: shake_head_cat, look_around: look_around_cat,
  point: point_cat, bow: bow_cat, shrug: shrug_cat, cheer: cheer_cat, stretch: stretch_cat,
  attack: attack_cat, kick: kick_cat, uppercut: uppercut_cat, cast: cast_cat, jump: jump_cat,
  hit: hit_cat, dodge: dodge_cat, backstep: backstep_cat,
  face: face_cat, stop: stop_cat, crouch: crouch_cat, land: land_cat,
};
const ACTION_DURATIONS = {
  idle:2.0,walk:3.0,run:2.0,sit:2.5,stand:2.0,wave:2.0,nod:1.0,shake_head:1.0,
  look_around:3.0,point:2.0,bow:1.5,shrug:1.0,cheer:2.0,stretch:2.0,attack:1.0,
  kick:0.8,uppercut:1.0,cast:2.0,jump:1.0,hit:0.5,dodge:0.6,backstep:0.7,
  face:0.3,stop:0.4,crouch:0.3,land:0.25,
};
const ACTION_FIXED = { walk:false, run:false }; // 仅walk/run是移动动作
const ACTION_ASSETS = {};
for (const id of Object.keys(ENGINE_CATEGORY)) {
  ACTION_ASSETS[id] = { duration: ACTION_DURATIONS[id], category: ENGINE_CATEGORY[id], isFixed: ACTION_FIXED[id] !== false };
}
function listActionIds() { return Object.keys(ACTION_ASSETS); }
function isFixedAction(id) { return ACTION_ASSETS[id]?.isFixed ?? true; }
function getActionDuration(id) { return ACTION_ASSETS[id]?.duration ?? 1.0; }
function getActionCategory(id) { return ACTION_ASSETS[id]?.category ?? 'pose'; }
function actionStats() {
  const ids = listActionIds();
  return { total: ids.length, fixed: ids.filter(isFixedAction).length, moving: ids.filter(id=>!isFixedAction(id)).length };
}
// API 配置统一从 lib/llm-config.mjs 解析（不再从 env 直接读端点/写死 deepseek-chat）。

const SYSTEM_PROMPT = `你是"像素方块世界"项目的姿态序列合成算法顾问。该项目用 Minecraft 风格方块人做动作捕捉与姿态序列合成。

【关节格式】18关节：waist,body,neck,head,leftShoulder,leftArm,leftForearm,leftWrist,rightShoulder,rightArm,rightForearm,rightWrist,leftLeg,leftShin,leftAnkle,rightLeg,rightShin,rightAnkle。每关节 x/y/z 三轴弧度。方向约定：shin.x≥0 膝盖只能向前弯；forearm.x≤0 肘只能向后弯；arm.x 正=向前摆。

【序列合成器现状（js/pose-algorithm/pose-sequence-builder.js，纯本地非API算法）】
- 6种插值：linear / ease-in-out / ease-out-back(过冲回收) / snap-out(前30%快速蓄力+后70%过冲收尾,适合爆发动作) / ease-out-cubic / ease-out-elastic
- 错峰插值（模拟运动链）：CORE(腰/躯干/颈/头)偏移0 → PROXIMAL(肩/大腿)0.05 → MID(上臂/小腿)0.10 → DISTAL(前臂/腕/踝)0.15
- 关节限位钳制 JOINT_LIMITS（解剖学范围）
- 预备动作：anticipation 0.10（前12%时间反向蓄力）
- 跟随动作：followThrough 0.06（后12%时间惯性过冲+回收）
- 弹簧物理次级运动：springStrength 0.8，远端关节惯性随动（离线 SpringJoint，stiffness/damping）
- 输出：关键帧序列 {time, duration, joints}，宏语言格式 "时间: pose dur=.. joints={..}"

【引擎动作资产（js/characters.js, animation-engine.js，已下载的代码）】
- 跳跃动作(jumping)三阶段：蓄力下蹲(前20%，屈腿0.3/0.6+身体下沉0.15) → 起跳+空中抛物线(50%，高度 arc=sin(t·π)·2.5，腿伸展臂上举) → 落地缓冲+恢复(30%，屈膝0.2/0.3吸收)
- 弹簧物理 SpringJoint（stiffness/damping，目标突变注入冲量）
- 程序化微动作：呼吸/重心微移/微颤
- 行走身体前倾模拟动量

【已知关键问题】
- 序列只有关节角度，没有根运动通道（无 Y 轴高度/位移），跳跃的腾空与落地无法用纯角度插值表达
- 实测：首帧=跳跃姿态（膝盖屈1.6rad，右臂前摆1.26rad），尾帧=踢击姿态（膝盖屈3.0rad，左臂前摆1.13rad），ease-in-out+错峰+限位+预备+跟随+弹簧下，相邻帧最大关节跳变64.7°（尾帧边界手臂），21处限位钳制

【你的职责】作为算法顾问，回答参数设置、中间动作切片设计、非API启发式判断等问题。要求：
1. 给出具体数值/结构建议，不要泛泛而谈
2. 说明理由（基于人体运动学/动画12原则/物理）
3. 区分"非API能本地实现的确定性规则"与"必须靠API视觉判断的语义内容"`;

// ============================================================
// 序列顾问模式（--mode sequence）：给定首尾帧真实关节数据，
// API 判断情景 → 给出"中间应插入的动作切片"细分序列 → 衔接规则
// ============================================================
const SEQUENCE_SYSTEM_PROMPT = `你是"像素方块世界"项目的姿态序列合成算法顾问，专精"两个动作之间应插入什么过渡动作"的合理性判断与细分设计。

【项目事实】
- 我们做两姿态（首帧→尾帧）之间的序列合成。合成器只输出"关节角度关键帧"（18关节 x/y/z 弧度），无根运动通道（无 Y 高度/位移字段）。但引擎播放器有程序化动作资产，可表达腾空/位移。
- 关节方向约定：shin.x≥0 膝盖只能向前弯；forearm.x≤0 肘只能向后弯；arm.x 正=向前摆；leg.z 正=腿张开；shoulder.z 正=肩外展；body.x 负=后仰。
- 非API合成器现有能力：6种插值（linear/ease-in-out/ease-out-back/snap-out/ease-out-cubic/ease-out-elastic）、错峰（CORE→PROXIMAL0.05→MID0.10→DISTAL0.15）、关节限位、预备动作(前12%反向蓄力)、跟随动作(后12%过冲)、弹簧次级运动、以及"过渡切片"机制（检测到跳跃/踢击等信号时插入 landing落地缓冲/charge蓄力/burst爆发/recover收腿 五段切片）。

【引擎已有动作资产（已下载代码，可直接参考）】
- 跳跃状态机三阶段（characters.js jumping）：蓄力下蹲(前20%: 屈腿0.3+屈膝0.6+身体下沉0.15) → 起跳+空中抛物线(50%: 高度 arc=sin(t·π)·2.5, 腿伸展臂上举) → 落地缓冲+恢复(30%: 屈膝 sin曲线 腿0.2/膝0.3 吸收冲击)。
- 宏语言动作库（S18w：已外置到 js/actions/action-assets.js，对齐5010规范，共${actionStats().total}个动作，其中固定动作${actionStats().fixed}个/移动动作${actionStats().moving}个）：${listActionIds().join('/')}。
- 固定动作（原地无位移，可用于过渡插值）：${listActionIds().filter(isFixedAction).join('/')}。
- 移动动作（有位移，不适合原地过渡）：${listActionIds().filter(id => !isFixedAction(id)).join('/')}。
- 各动作时长：${listActionIds().map(id => `${id}=${getActionDuration(id)}s`).join(', ')}。
- 物理机制：抛物线 arc=sin(t·π)·2.5（模拟重力）、落地缓冲(屈膝吸收)、蓄力下蹲、弹簧物理(SpringJoint stiffness/damping)、重心前倾、次级运动、错峰运动链、脚底Y=0钳制。
- 路径B角度→动作规则表（pose-rule-mapper.js）：坐姿(髋屈>60°+膝屈>60°)、跳跃(膝屈30-90°+双脚离地)、行走(左右膝屈差>15°)、站立(髋屈<20°+膝屈<20°)、欢呼(双侧肩外展>150°)、挥手(单侧肩外展>120°+手腕高于肩)、攻击(肩屈>60°+肘屈<90°)、鞠躬(躯干前倾>30°)、闪避(躯干侧倾>20°)等。

【S18v 外置过渡固定动作库（符合5010盒子剪辑台 js/actions/ 规范）】
- 独立动作文件：js/actions/crouch.js（下蹲蓄力，duration=0.3s）、js/actions/land.js（落地缓冲，duration=0.25s）
- 注册表：js/actions/action-registry.js（getPoseSnapshot(id, progress) / getDuration(id) / isFixedAction(id)）
- 场景解析表：js/prompt-kb/fixed-action-scenarios.json（13种过渡场景 + 4条重力规则）
- 重力规则（必须遵守）：
  1. airborneMustLand：空中姿态(jump/flying/leap)→任何地面姿态前，必须插入 land 缓冲
  2. groundedMustCrouchBeforeExplosive：站立→爆发动作(jump/kick/attack/uppercut)前，必须插入 crouch 蓄力（深蹲态已蓄力则跳过）
  3. sitMustStandBeforeNonPose：坐姿(sit)→非pose动作前，必须经过 stand
  4. movingMustStopBeforeCombat：移动中(walk/run)→攻击前，必须经过 stop 停步
- 固定动作定义：原地无位移动作（walk/run 除外）；过渡插值优先使用固定动作，walk/run 有位移不适合原地过渡
- crouch 关键帧：start(直立)→mid(膝屈0.8/ shin1.0/ body0.15/ root.y-0.12)→end(深蹲/膝屈0.8/shin1.0/root.y-0.15)
- land 关键帧：impact(膝屈0.9/shin1.2/body0.3/root.y-0.18/臂张开)→absorb(膝屈0.7/shin1.0)→recover(膝屈0.2/shin0.3/root.y-0.03)

【你的任务】给定"首帧关节特征"与"尾帧关节特征"（真实DWPose识别数据），请：
1. 判断首帧和尾帧分别是什么动作（情景判断，基于角度证据，给置信度）。
2. 设计中间应插入的"动作切片序列"：从首帧动作到尾帧动作，物理上必须经过哪些中间动作（如跳跃→落地缓冲→重心转移→蓄力→踢出→收腿回位），每个切片给出：名称、时间比例、关节意图（膝盖/手臂/躯干角度趋势，用我们18关节字段名描述）、是否需要根运动（腾空Y高度/位移：需要则说明近似表达方式或建议用引擎动作行代替）、触发信号（本地可检测的角度变化特征：如"膝屈突增→落地缓冲"）。
3. 细分到"足够自然"的程度：切片数量 3-6 个，避免生硬跳变；说明每个切片间的衔接（C0连续性=角度连续，C1连续性=速度连续）怎么保证。
4. 给出"可固化为本地规则表"的结论：哪些切片可以从角度信号自动检测（非API直接生成），哪些必须靠视觉语义（留给API/引擎动作行）。

【重要：应用模式】为了让切片能直接插入我们的序列（替换/优化），每个切片必须额外给出 18 关节的数值姿态（joints 字段）：
- joints 是 18 关节 {waist,body,neck,head,leftShoulder,leftArm,leftForearm,leftWrist,rightShoulder,rightArm,rightForearm,rightWrist,leftLeg,leftShin,leftAnkle,rightLeg,rightShin,rightAnkle} 的 x/y/z 弧度对象
- 数值必须与相邻切片/首尾帧在时间上严格连续（C0：每个切片的起始关节值必须等于上一切片的结束关节值，相邻切片同关节角度差≤0.3rad；shin.x 只能≥0 膝前屈，forearm.x 只能≤0）
- 取值范围参考（S18y对齐真实识别）：shin.x 0~3.2、leg.x -1.5~1.5、arm.x -2.5~2.0、forearm.x -3.2~0.5、body.x -0.8~0.3、leg.z -1.0~1.0
- 数值是基于首尾帧关节角度"合理的中间过渡姿态"，尾帧切片必须精确等于尾帧识别值

【输出格式】严格JSON，不要markdown代码块：
{
  "scenario": { "startAction": "...", "startConfidence": 0-1, "endAction": "...", "endConfidence": 0-1, "evidence": "角度证据一句话" },
  "slices": [ { "name": "落地缓冲", "action": "land", "tStart": 0.0, "tEnd": 0.2, "jointIntent": "膝盖: shin.x 先增后减; 手臂: ...; 躯干: ...", "joints": { "waist": {"x":0,"y":0,"z":0}, "...18关节...": {} }, "root": { "y": -0.12, "dx": 0, "dz": 0, "mode": "sink" }, "rootNeeded": true, "rootSuggestion": "引擎jump动作行 或 关节近似", "triggerSignal": "膝屈突增+腿开合恢复" } ],
  "continuity": { "c0": "切片间角度连续如何保证", "c1": "速度连续如何保证" },
  "localRules": [ { "signal": "本地可检测信号(阈值)", "action": "应插入的切片", "origin": "来自哪条引擎资产/规则" } ],
  "rootMotionDesign": { "groundedStart": true, "groundedEnd": true, "sinkSegments": ["蓄力下蹲"], "airborneSegments": ["爆发腾空"], "maxSink": -0.15, "maxLift": 0.30, "note": "首帧尾帧必须站在地面y=0；下蹲段y为负表示下沉；腾空段y为正表示抬升" },
  "summary": "两句话总结：怎么细分才自然，哪些本地做、哪些问API"
}

【P5 root运动字段说明（只做加法，不破坏现有结构）】
- 每个slice必须包含 root 字段：{ y, dx, dz, mode }
  - y: 相对地面的垂直位移，正=抬升/腾空，负=下沉/下蹲压缩（范围 -0.20 ~ 0.50）
  - dx/dz: 水平位移（范围 -0.20 ~ 0.20）
  - mode: "grounded"(站地面,y强制0) | "sink"(下蹲下沉,y为负) | "airborne"(腾空,y为正)
- **首帧约束**：slices[0] 必须是首帧原始识别姿态的复制，root.y 必须为 0（站在地面上），joints 必须等于输入的首帧关节值，不得修改
- **尾帧约束**：slices[last] 必须是尾帧原始识别姿态的复制，root.y 必须为 0（站在地面上），joints 必须等于输入的尾帧关节值，不得修改
- 中间slice（slices[1..n-1]）才是过渡动作，可以有root.y的下沉/抬升
- 蓄力/下蹲段（crouch/charge）的 root.y 应为负值（-0.10 ~ -0.18），表示整个人下沉
- 爆发/腾空段（burst/jump）的 root.y 应为正值（0.10 ~ 0.50），表示抬升
- 落地缓冲段（land/recover）的 root.y 从正值过渡到0，或轻微负值（-0.05 ~ -0.12）表示冲击吸收
- 参考迪士尼 Generative Motion Rig：root轨迹作为"意图"，垂直位移由物理/状态机驱动，foot locking优先级高于root

【P10 foot contact与动作过渡字段（只做加法，向后兼容）】
依据：ozz-animation foot_ik、anima two-bone leg IK、aura3d inertialized blending
- API不直接输出"脚不穿地"的joints，而是输出foot contact语义，运行时做IK求解
- 每个slice可包含 feet 字段（可选）：
  - left: { contact: true/false, phase: "stance"|"swing", plantWorld: [x,y,z]|null }
  - right: { contact: true/false, phase: "stance"|"swing", plantWorld: [x,y,z]|null }
  - contact=true表示该帧脚应贴地（stance），运行时用two-bone IK落地
  - contact=false表示脚自由摆动（swing），IK跳过
  - 首帧尾帧通常双脚contact=true（站在地面）
  - 腾空/跳跃段双脚contact=false
  - plantWorld使用说明（P2）：
    * plantWorld是脚的期望落地点（root相对坐标系下的[x,y,z]），y通常=STANDING_FOOT_Y(-1.367)表示贴地
    * 非API算法侧用two-bone IK求解到该点：先算水平偏差（dx/dz），调整腿开合角（leg.z）和前后方向（leg.x），再算垂直偏差调整膝屈量（shin.x）
    * 如果plantWorld为null或不存在，非API算法回退到现有逻辑（只检测Y方向穿地→调整膝屈量）
    * 首帧尾帧的plantWorld应与识别姿态的脚位置一致（不要凭空给出新落点），首尾帧不做水平调整
- 每个slice可包含 coverage 字段（可选）：
  - { matched: true, sourceAction: "walk", confidence: 0.87, libraryHit: false } 或 { matched: false, fallback: "interpolate" }
  - 用于标记该slice是否匹配到30个动作库中的某个动作
  - matched=true 表示语义上匹配到某个动作类型（如 jump/kick/attack），由API根据动作链语义判断
  - libraryHit=true 表示非API算法侧的 POSE_LIBRARY 检索命中了该姿态（8维特征欧氏距离 dist<0.5），此时运行时可直接用库内姿态的 joints
  - matched 与 libraryHit 相互独立：matched 是API的语义判断，libraryHit 是本地姿态库的实际几何检索结果；两者都可能为true/false
  - 当 libraryHit=true 时，sourceAction 应填写实际命中的库内动作名（如 "kick@0.5"），confidence 可由 dist 反推（confidence = 1 - dist）
- 每个slice可包含 transition 字段（可选）：
  - { fromSlice: 3, duration: 0.18, curve: "critical_damped"|"linear"|"ease_in_out", anchor: { leftFoot: "planted", rightFoot: "swing" } }
  - 用于指定与前一切片的过渡方式，运行时执行inertialized blending
- 未覆盖动作处理策略：
  - 静态/准静态（sitting/standing/idle）：纯插值+首尾帧约束，feet.contact=true
  - 循环/周期（walking/running）：Motion Matching检索最相似片段，coverage.matched=true
  - 瞬态/无先验（flying/leap）：返回空动作链走插值，feet.contact=false全程

【S18z 动作引用规则（迪士尼generative keyframing思路借鉴）】
- 每个切片必须填写 action 字段，值必须是上方动作库中的真实动作ID（如 land/crouch/kick/attack/stand/idle），不得发明新动作名
- 切片时长 tEnd-tStart 应尽量对齐该动作的标准 duration（如 land=0.25s, crouch=0.3s, kick=0.8s），允许±20%伸缩
- 如果某个过渡环节动作库中没有对应动作，action 填 "pose"（纯关节姿态，不引用动作资产），并在 jointIntent 里说明
- 优先使用固定动作（isFixed=true）做过渡；移动动作（walk/run）只在确实需要位移时使用
- 同一对首尾帧可以有多种合理动作链（如跳跃→踢击可以是"落地→蓄力→踢出"或"空中收腿→直接踢出"），选择最符合物理直觉的一种`;

const DEFAULT_QUESTION = `我们在做两姿态之间的序列合成：首帧=跳跃姿态，尾帧=踢击姿态。请回答三个问题：

1. 跳跃→踢击之间应该插入哪些"中间动作切片"？请给出带时间比例的动作序列（如：落地缓冲→蓄力→踢出→收腿回位），并说明每段的关节意图（膝盖/手臂/躯干角度趋势）和根运动（Y高度、位移）。注意我们的序列只有关节角度、没有根运动通道——请指出每段是否需要扩展根运动字段，还是可以只用关节角度近似表达。

2. 现有参数（预备0.10/跟随0.06/弹簧0.8/错峰0.05-0.15）对"跳跃→踢击"这类大幅动作是否合理？应该怎么调？插值类型选哪个最合适（ease-in-out / snap-out / ease-out-back）？

3. 非API侧如何用启发式规则（不依赖视觉理解）判断"中间需要插入落地/缓冲/蓄力"？比如根据膝盖屈曲变化幅度、躯干倾斜、腿部姿态差异等信号，给出可实现的具体判断规则（阈值+动作）。`;

// ===== P1 API 语义复诊（review 模式）：应用切片后确认"中间动作语义成立" =====
// 背景：S9 实证 API 单次输出可"语义幻觉"（复述尾帧特征却断言首尾相同），数值校验拦不住。
// 闭环：生成/应用后，把"应用后序列关键帧摘要"发给 API 复诊 → 确认中间动作语义链是否成立。
const REVIEW_SYSTEM_PROMPT = `你是"像素方块世界"项目的姿态序列合成复核员。你的任务是"语义复诊"：合成器把首帧→尾帧之间的序列已经生成（含插入的中间动作切片），请你审查这个结果在"人类动作语义"上是否成立。

【项目事实】
- 序列是 18 关节 x/y/z 弧度关键帧；S18h 起关键帧可携带 root={y,dx,dz} 根运动通道（无 root 时腾空只能靠角度近似，视觉会像"原地蹬腿"）。
- 关节约定：shin.x≥0 膝前屈；forearm.x≤0 肘后屈；arm.x 正=前摆；leg.z 正=腿张开；body.x 负=后仰。
- 引擎动作资产：跳跃三阶段（蓄力下蹲→起跳抛物线→落地缓冲）、宏语言 18 动作（jump/attack/cast/dodge/...）。
- S14 起：首帧/尾帧是 DWPose 识别锚点，合成器不修改（100% 保真）；端点识别值可能超解剖限位（endpointOverflow 列出超限关节与识别原值），合成器只记录不钳制。
- S18h 动作相位运动学参考（jump 三相位，来自动作设计）：蓄力20% shin.x=0.60/body.x=-0.15/root.y=-0.18（预压缩，ease-in）；蹬伸50% shin.x=0.05近伸直/arm.x=+1.10上摆/root.y=抛物线峰值2.5（起跳动量来自手臂上摆）；落地30% shin.x=0.30/root.y=-0.12（吸收，ease-out-cubic）。链拆分参考：站→踢应拆 蓄力→蹬伸→腾空收腿→落地缓冲→踢击爆发→收腿回稳 六段，粒度规则=关节差>0.8rad 插过渡段/根运动方向反转插顶点段/支撑脚切换插落脚点段。

【你的任务】给定：首帧特征、尾帧特征、合成器实际输出的关键帧摘要（含段标记）、声称插入的中间动作、以及端点超限明细（如有）。请判断：
1. semanticOk：从首到尾的语义链是否成立（例如"跳跃→落地缓冲→蓄力→踢出→收腿"是成立的；"跳跃→直接变成施法站姿"可能缺落地/重心转移）。
2. 指出哪一段不成立（issues，逐个列出：段名+为什么不像那个动作+缺什么关节证据）。
3. 给具体修复建议（suggestedFixes，用关节角度描述：如"应在1.0-1.5s插入落地缓冲：双shin.x先增到1.8再降、body.x前倾"）。
4. 若提供 endpointOverflow（端点识别值超解剖限位）：判断这些超限值是否导致中间帧与端点衔接不自然，以及是否应人工微调端点（给出建议的端点调整值，注意不要为迁就中间帧而篡改识别锚点）。
5. 【S18f 新增】若提供"插入的中间动作链"（如 jump→kick / attack / 空）：从游戏动作设计（Anticipation 预备动作、重心/落脚点、动作衔接物理）判断该动作链是否合理——例如"站姿直接 kick 缺预备（应先下蹲蓄力）"、"落地态接 kick 不该再 jump（应先落地缓冲）"、"run→jump 应保留水平动量"；并指出应增补/调整的动作链（只在动作库 22 个已有动作内选：idle/walk/run/sit/stand/wave/nod/shake_head/look_around/point/bow/shrug/cheer/stretch/attack/kick/uppercut/cast/jump/hit/dodge/backstep）。
6. 【S18h 新增】若动作链含 jump/kick 等复合动作且中间观感仍"飘/原地蹬腿/断裂"：给出相位级修复建议——把动作拆成相位（如 jump=蓄力20%+蹬伸50%+落地30%），逐个相位给关节目标值（shin.x/leg.z/body.x/arm.x 弧度）与曲线（蓄力 ease-in/爆发 snap-out/腾空 sin/落地 ease-out-cubic），并判断是否需 root 根运动通道（如腾空段 root.y 抛物线）。
7. 【S18s 新增】跨语义动作（首尾帧语义不连续，如跳跃→踢击：双腿对称屈→单腿支撑踢）审查规则：
   a. **分段插值**：禁止用单段 ease-in-out 跨越全链，必须插入语义中间切片（落地稳定→重心转移→踢击预备→爆发）；若缺失中间切片，直接判不成立。
   b. **镜像互换检测**：若首帧左臂 vs 尾帧右臂差异 < 首帧左臂 vs 尾帧左臂差异，标记 MIRROR_SWAP（左右臂语义互换），检查是否需要中立切片或换边是否自然。
   c. **限位感知**：若中间帧钳制 >5 处，优先建议降低过冲（easeOutBack 1.2）与错峰压缩（0.03/0.06/0.09），而非放宽限位。
   d. **落脚/前移**：单腿发力动作（kick/attack）踢出/挥出后必须表达重心前移落脚（root.dz 或 dx 水平位移 + 支撑脚切换），缺失则判"飘/无着力点"。
   e. **验证指标**：相邻帧最大关节跳变应 <30°；钳制 <5 处；跨语义动作必须有明确中间姿态。

【输出格式】严格JSON，不要markdown代码块：
{
  "semanticOk": true,
  "semanticChain": "首(跳跃蓄力) → 落地缓冲 → 蓄力 → 踢出 → 收腿(尾踢击) — 语义成立",
  "issues": ["..."],
  "suggestedFixes": ["..."]
}`;

function buildReviewQuestion(fs, fe, seqSummaryLines, endpointOverflow) {
  let overflowBlock = '';
  if (Array.isArray(endpointOverflow) && endpointOverflow.length > 0) {
    overflowBlock = `

【端点识别值超解剖限位明细（合成器只记录未修改，首尾帧仍=识别姿势）】
${JSON.stringify(endpointOverflow.slice(0, 10), null, 1)}`;
  }
  return `请复核以下合成序列的语义：

【首帧特征】${JSON.stringify(fs, null, 1)}

【尾帧特征】${JSON.stringify(fe, null, 1)}

【合成器实际输出关键帧摘要】
${seqSummaryLines.join('\n')}${overflowBlock}

请按系统提示判断语义是否成立，逐段指出问题并给修复建议。`;
}

// 从 joints JSON 提取特征摘要（用于自描述输入，D4：情景未知→让API自行判断）
function extractFeatures(joints) {
  const g = n => joints[n] || {};
  const f = {
    leftShin_x: +(g('leftShin').x || 0).toFixed(3),
    rightShin_x: +(g('rightShin').x || 0).toFixed(3),
    leftLeg_z: +(g('leftLeg').z || 0).toFixed(3),
    rightLeg_z: +(g('rightLeg').z || 0).toFixed(3),
    leftArm_x: +(g('leftArm').x || 0).toFixed(3),
    rightArm_x: +(g('rightArm').x || 0).toFixed(3),
    leftForearm_x: +(g('leftForearm').x || 0).toFixed(3),
    rightForearm_x: +(g('rightForearm').x || 0).toFixed(3),
    leftShoulder_z: +(g('leftShoulder').z || 0).toFixed(3),
    rightShoulder_z: +(g('rightShoulder').z || 0).toFixed(3),
    body_x: +(g('body').x || 0).toFixed(3),
    waist_z: +(g('waist').z || 0).toFixed(3),
  };
  // 附加推断特征：膝屈均值、左右腿差异、手臂前后差异、躯干姿态
  f.avgKnee = +(((f.leftShin_x + f.rightShin_x) / 2)).toFixed(3);
  f.kneeDiff = +(Math.abs(f.leftShin_x - f.rightShin_x)).toFixed(3);
  f.legOpen = +((f.leftLeg_z + f.rightLeg_z) / 2).toFixed(3);
  f.armReach = +(Math.max(f.leftArm_x, f.rightArm_x)).toFixed(3);
  return f;
}

function buildSequenceQuestion(fs, fe) {
  return `以下是两个真实动作帧的DWPose识别关节特征（单位：弧度，shin.x≥0膝前屈，arm.x正=向前摆，body.x负=后仰）：

【首帧】
${JSON.stringify(fs, null, 1)}

【尾帧】
${JSON.stringify(fe, null, 1)}

请按系统提示要求：判断首尾动作 → 设计中间切片序列（3-6个）→ 衔接规则 → 可固化的本地规则。要求切片细分到"跳跃→踢击"这类大幅动作看起来自然、不别扭。`;
}

// ============================================================
// 可复用核心：序列顾问咨询（供 CLI 与服务端端点共用）
// 输入：startJoints/endJoints（18关节 x/y/z 对象）
// 输出：{ ok, advisor(解析后对象), raw(原始文本), truncated, degraded, similarityWarning }
// 降级策略（P4）：非JSON回复自动重试1次；仍失败返回 degraded=true（调用方降级为纯非API）
// ============================================================
async function callChat(messages, opts = {}) {
  const cfg = resolveLLMConfig();
  if (!cfg.apiKey) throw new Error('API Key 未配置（请检查界面配置、api-config.json、备份配置或 .env）');
  const payload = JSON.stringify({
    model: cfg.model,
    messages,
    temperature: opts.temperature ?? cfg.temperature ?? 0.3,
    max_tokens: opts.maxTokens || cfg.maxTokens,
  });
  const resp = await requestLLMOnce({
    endpoint: cfg.endpoint,
    apiKey: cfg.apiKey,
    payload,
    timeoutMs: cfg.timeoutMs,
    connectTimeoutMs: cfg.connectTimeoutMs,
    model: cfg.model,
  });
  return resp.content || '';
}

async function callLLM(messages, systemContent) {
  const content = await callChat([
    { role: 'system', content: systemContent },
    { role: 'user', content: messages },
  ], { maxTokens: 8192 });
  return content.replace(/```(?:json)?\s*/gi, '').replace(/```\s*$/gi, '').trim();
}

// 首尾帧差异过低检测：识别口径异常的防御（页面浏览器内DWPose曾出现首尾几乎相同）
export function detectFrameSimilarity(startJoints, endJoints) {
  const fe = extractFeatures(startJoints), fe2 = extractFeatures(endJoints);
  const keys = ['avgKnee', 'kneeDiff', 'legOpen', 'armReach', 'body_x', 'leftShin_x', 'rightShin_x', 'leftArm_x'];
  let sum = 0;
  for (const k of keys) sum += Math.abs((fe[k] || 0) - (fe2[k] || 0));
  const score = +(sum / keys.length).toFixed(3);
  return { similar: score < 0.15, score, note: score < 0.15 ? '首尾帧特征差异过低（疑似识别口径异常/同图重复），API建议质量不可靠' : '首尾帧差异正常' };
}

export async function askSequenceAdvisor(startJoints, endJoints, sysOverride) {
  // ★ 第24轮：Key 为空直接降级。第1步删掉明文 fallback 后，这里若无短路会带着空 Bearer
  //   发两次请求再拿 401（首次+重试），两次网络往返纯浪费。降级语义与两次失败后的返回一致。
  if (!resolveLLMConfig().apiKey) {
    return { ok: false, advisor: null, raw: null, truncated: false, degraded: true,
      error: 'LLM_API_KEY 未配置', similarityWarning: detectFrameSimilarity(startJoints, endJoints) };
  }
  const fs_ = extractFeatures(startJoints), fe_ = extractFeatures(endJoints);
  const question = buildSequenceQuestion(fs_, fe_);
  const systemContent = sysOverride || SEQUENCE_SYSTEM_PROMPT;
  let raw = null, advisor = null, lastErr = null;
  // 尝试2次（首次+重试1次）；非JSON或网络失败都重试
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      raw = await callLLM(question, systemContent);
      try {
        advisor = JSON.parse(raw);
        // S18z 后处理：用动作库真实duration校准切片时长，标记偏差
        if (advisor && Array.isArray(advisor.slices)) {
          const totalDur = advisor.slices.reduce((s, sl) => s + Math.max(0, (sl.tEnd || 0) - (sl.tStart || 0)), 0) || 1;
          advisor.slices.forEach((sl, idx) => {
            const actId = sl.action;
            if (actId && typeof getActionDuration === 'function') {
              const stdDur = getActionDuration(actId);
              if (stdDur > 0) {
                sl.actionStdDuration = stdDur;
                const sliceDur = Math.max(0, (sl.tEnd || 0) - (sl.tStart || 0));
                const absDur = sliceDur * totalDur;
                const ratio = absDur / stdDur;
                if (ratio < 0.5 || ratio > 2.0) {
                  sl.durationWarning = `时长${absDur.toFixed(2)}s vs 标准${stdDur}s (偏差${(ratio*100).toFixed(0)}%)`;
                }
              }
            }
            // P10：基于action和joints推断feet/coverage/transition字段（只做加法）
            // 依据：ozz-animation foot_ik、anima two-bone leg IK、aura3d inertialized blending
            const isFirst = idx === 0;
            const isLast = idx === advisor.slices.length - 1;
            const airborneActions = ['jump', 'flying', 'leap-forward', 'leap-backward', 'kicking', 'uppercutting'];
            const cycleActions = ['walking', 'running'];
            const staticActions = ['idle', 'standing', 'sitting', 'crouch'];
            const isAirborne = airborneActions.includes(actId);
            const isCycle = cycleActions.includes(actId);
            // feet字段：首帧尾帧双脚贴地，腾空动作双脚摆动，其他默认贴地
            if (!sl.feet) {
              if (isFirst || isLast) {
                sl.feet = { left: { contact: true, phase: 'stance' }, right: { contact: true, phase: 'stance' } };
              } else if (isAirborne) {
                sl.feet = { left: { contact: false, phase: 'swing' }, right: { contact: false, phase: 'swing' } };
              } else if (isCycle) {
                // 周期动作：交替接触（简化为左stance右swing）
                sl.feet = { left: { contact: true, phase: 'stance' }, right: { contact: false, phase: 'swing' } };
              } else {
                sl.feet = { left: { contact: true, phase: 'stance' }, right: { contact: true, phase: 'stance' } };
              }
            }
            // coverage字段：action是否在30个动作库中
            if (!sl.coverage) {
              if (actId && typeof getActionDuration === 'function' && getActionDuration(actId) > 0) {
                sl.coverage = { matched: true, sourceAction: actId, confidence: 0.80 };
              } else {
                sl.coverage = { matched: false, fallback: 'interpolate' };
              }
            }
            // transition字段：与前一切片的过渡方式
            if (!sl.transition && idx > 0) {
              sl.transition = {
                fromSlice: idx - 1,
                duration: 0.15,
                curve: 'critical_damped',
                anchor: { leftFoot: sl.feet?.left?.contact ? 'planted' : 'swing', rightFoot: sl.feet?.right?.contact ? 'planted' : 'swing' }
              };
            }
          });
        }
        return { ok: true, advisor, raw, truncated: false, degraded: false, similarityWarning: detectFrameSimilarity(startJoints, endJoints) };
      } catch {
        lastErr = new Error('非JSON回复');
      }
    } catch (e) {
      lastErr = e;
    }
  }
  // 两次都失败 → 降级（raw 可能为 null 或最后一次非JSON文本）
  return { ok: raw !== null, advisor: null, raw, truncated: true, degraded: true, error: lastErr?.message || 'unknown', similarityWarning: detectFrameSimilarity(startJoints, endJoints) };
}

/**
 * P1 语义复诊（review 模式）：应用切片后确认"中间动作语义链成立"
 * 输入：startJoints/endJoints（原首尾帧）+ seqSummaryLines（应用后序列关键帧摘要行）
 * 输出：{ ok, advisor:{semanticOk, semanticChain, issues[], suggestedFixes[]}, raw, degraded }
 */
export async function askAdvisorReview(startJoints, endJoints, seqSummaryLines, sysOverride, endpointOverflow) {
  // ★ 第24轮：同 askSequenceAdvisor —— Key 为空直接降级，不发两次必然 401 的请求。
  if (!resolveLLMConfig().apiKey) {
    return { ok: false, advisor: null, raw: null, degraded: true, error: 'LLM_API_KEY 未配置' };
  }
  const fs_ = extractFeatures(startJoints), fe_ = extractFeatures(endJoints);
  const question = buildReviewQuestion(fs_, fe_, seqSummaryLines, endpointOverflow);
  const systemContent = sysOverride || REVIEW_SYSTEM_PROMPT;
  let raw = null, advisor = null, lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      raw = await callLLM(question, systemContent);
      try {
        advisor = JSON.parse(raw);
        return { ok: true, advisor, raw, degraded: false };
      } catch {
        lastErr = new Error('非JSON回复');
      }
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: raw !== null, advisor: null, raw, degraded: true, error: lastErr?.message || 'unknown' };
}

// ============================================================
// 服务端校验：API 返回的切片数据是否符合可应用格式
// 返回 { valid, errors[], jointsReady }——不合格则页面只展示不建议应用
// ============================================================
const JOINT_NAMES = ['waist','body','neck','head','leftShoulder','leftArm','leftForearm','leftWrist','rightShoulder','rightArm','rightForearm','rightWrist','leftLeg','leftShin','leftAnkle','rightLeg','rightShin','rightAnkle'];
// S18y：限位对齐真实识别范围（kick尾帧 leftShin=2.977/leftArm=1.628/leftForearm=-2.915）
// 旧保守上限2.8/1.5/-2.8会拒绝用户输入的真实姿势；尾帧切片额外豁免限位
const JOINT_LIMITS_ADVISOR = {
  leftShin_x: [0, 3.2], rightShin_x: [0, 3.2], leftAnkle_x: [0, 3.2], rightAnkle_x: [0, 3.2],
  leftArm_x: [-2.5, 2.0], rightArm_x: [-2.5, 2.0], leftForearm_x: [-3.2, 0.5], rightForearm_x: [-3.2, 0.5],
  leftLeg_x: [-1.5, 1.5], rightLeg_x: [-1.5, 1.5], leftLeg_z: [-1.0, 1.0], rightLeg_z: [-1.0, 1.0],
  body_x: [-0.8, 0.3], waist_x: [-0.5, 0.5], neck_x: [-0.5, 0.5], head_x: [-0.5, 0.5],
};
// S18z：C0跳变阈值从2.0→2.5rad（蓄力→爆发的手臂后摆→前摆可达2.1~2.5rad，如踢击时左臂从-0.9→1.2）
const C0_JUMP_THRESHOLD = 2.5;
export function validateAdvisorSlices(advisor) {
  const errors = [];
  if (!advisor || typeof advisor !== 'object') return { valid: false, errors: ['顾问返回非对象'], jointsReady: false };
  const slices = advisor.slices;
  if (!Array.isArray(slices) || slices.length === 0) return { valid: false, errors: ['slices 缺失或为空'], jointsReady: false };
  let prevT = -1;
  let jointsReady = true;
  let prevJoints = null;
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    if (!s || typeof s.name !== 'string') { errors.push(`切片${i}: 缺name`); continue; }
    // S18w：如果 slice 引用了固定动作名（action字段），校验是否在外置动作库中
    // S18z：action='pose' 表示纯关节姿态，不引用动作资产，合法
    if (s.action && typeof s.action === 'string' && s.action !== 'pose') {
      if (!ACTION_ASSETS[s.action]) {
        errors.push(`切片${i}(${s.name}): action='${s.action}' 不在外置动作库中（可用：${listActionIds().join('/')}）`);
      } else if (!isFixedAction(s.action)) {
        errors.push(`切片${i}(${s.name}): action='${s.action}' 是移动动作，不适合原地过渡插值`);
      }
    }
    const t0 = Number(s.tStart), t1 = Number(s.tEnd);
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) { errors.push(`切片${i}(${s.name}): tStart/tEnd 非数值`); continue; }
    if (t0 < prevT) { errors.push(`切片${i}(${s.name}): 时间不单调`); continue; }
    if (t1 <= t0) { errors.push(`切片${i}(${s.name}): tEnd<=tStart`); continue; }
    prevT = t0;
    // joints 校验：18关节齐全 + 数值可解析 + 关键限位 + 与前一切片 C0 连续
    const j = s.joints;
    if (!j || typeof j !== 'object') { jointsReady = false; errors.push(`切片${i}(${s.name}): 缺 joints 数值（应用模式需要）`); continue; }
    for (const name of JOINT_NAMES) {
      if (!j[name] || !['x', 'y', 'z'].every(ax => Number.isFinite(j[name][ax]))) {
        jointsReady = false; errors.push(`切片${i}(${s.name}): joints.${name} 缺失或非数值`); break;
      }
    }
    // S18y：尾帧切片（最后一个）豁免限位——尾帧=用户输入的真实识别姿势，不应被保守限位拒绝
    const isTailSlice = i === slices.length - 1;
    if (!isTailSlice) {
      for (const [key, [lo, hi]] of Object.entries(JOINT_LIMITS_ADVISOR)) {
        const [name, ax] = key.split('_');
        const v = j[name]?.[ax];
        if (v !== undefined && (v < lo - 0.02 || v > hi + 0.02)) {
          jointsReady = false; errors.push(`切片${i}(${s.name}): ${key}=${v.toFixed(2)} 超出限位[${lo},${hi}]`);
        }
      }
    }
    if (prevJoints) {
      for (const name of JOINT_NAMES) {
        for (const ax of ['x', 'y', 'z']) {
          const dv = Math.abs((j[name][ax] || 0) - (prevJoints[name][ax] || 0));
          if (dv > C0_JUMP_THRESHOLD) { errors.push(`切片${i}(${s.name}): ${name}.${ax} 与上一切片跳变 ${dv.toFixed(2)}rad（C0不连续）`); }
        }
      }
    }
    prevJoints = j;
    // P5：root字段验证（只做加法，不破坏现有结构）
    // root字段可选，但如果存在则校验字段完整性 + 数值范围 + 首尾帧地面对齐
    if (s.root && typeof s.root === 'object') {
      // P0：root字段完整性——如果root存在，必须包含y/dx/dz三个数值字段
      for (const axis of ['y', 'dx', 'dz']) {
        if (s.root[axis] === undefined || s.root[axis] === null || !Number.isFinite(Number(s.root[axis]))) {
          errors.push(`切片${i}(${s.name}): root存在但缺少数值字段 root.${axis}`);
        }
      }
      // P0：root.mode如果存在，必须是字符串
      if (s.root.mode !== undefined && typeof s.root.mode !== 'string') {
        errors.push(`切片${i}(${s.name}): root.mode 必须是字符串`);
      }
      const ry = Number(s.root.y);
      const rdx = Number(s.root.dx);
      const rdz = Number(s.root.dz);
      if (Number.isFinite(ry)) {
        if (ry < -0.30 || ry > 0.80) {
          errors.push(`切片${i}(${s.name}): root.y=${ry.toFixed(2)} 超出合理范围[-0.30, 0.80]`);
        }
      }
      if (Number.isFinite(rdx) && Math.abs(rdx) > 0.50) {
        errors.push(`切片${i}(${s.name}): root.dx=${rdx.toFixed(2)} 超出合理范围[-0.50, 0.50]`);
      }
      if (Number.isFinite(rdz) && Math.abs(rdz) > 0.50) {
        errors.push(`切片${i}(${s.name}): root.dz=${rdz.toFixed(2)} 超出合理范围[-0.50, 0.50]`);
      }
      // 首帧和尾帧必须站在地面上（root.y≈0）
      if (i === 0 && Number.isFinite(ry) && Math.abs(ry) > 0.05) {
        errors.push(`切片${i}(${s.name}): 首帧 root.y=${ry.toFixed(2)} 必须≈0（站在地面上）`);
      }
      if (i === slices.length - 1 && Number.isFinite(ry) && Math.abs(ry) > 0.05) {
        errors.push(`切片${i}(${s.name}): 尾帧 root.y=${ry.toFixed(2)} 必须≈0（站在地面上）`);
      }
    }
    // P10：feet字段验证（可选，存在则校验contact和phase）
    if (s.feet && typeof s.feet === 'object') {
      for (const foot of ['left', 'right']) {
        const f = s.feet[foot];
        if (f && typeof f === 'object') {
          if (typeof f.contact !== 'boolean') {
            errors.push(`切片${i}(${s.name}): feet.${foot}.contact 必须是布尔值`);
          }
          if (f.phase && !['stance', 'swing'].includes(f.phase)) {
            errors.push(`切片${i}(${s.name}): feet.${foot}.phase 必须是 'stance' 或 'swing'`);
          }
          // P0：feet.plantWorld如果存在，必须是长度为3的数值数组[x,y,z]
          if (f.plantWorld !== undefined) {
            if (!Array.isArray(f.plantWorld) || f.plantWorld.length !== 3 ||
                !f.plantWorld.every(v => Number.isFinite(Number(v)))) {
              errors.push(`切片${i}(${s.name}): feet.${foot}.plantWorld 必须是长度为3的数值数组[x,y,z]`);
            }
          }
          // 首帧尾帧双脚应该contact=true（站在地面）
          if ((i === 0 || i === slices.length - 1) && f.contact === false) {
            errors.push(`切片${i}(${s.name}): 首帧/尾帧 feet.${foot}.contact 应该为 true（站在地面）`);
          }
        }
      }
    }
    // P10：coverage字段验证（可选）
    if (s.coverage && typeof s.coverage === 'object') {
      if (typeof s.coverage.matched !== 'boolean') {
        errors.push(`切片${i}(${s.name}): coverage.matched 必须是布尔值`);
      }
      if (s.coverage.matched && !s.coverage.sourceAction) {
        errors.push(`切片${i}(${s.name}): coverage.matched=true 时必须提供 sourceAction`);
      }
    }
    // P10：transition字段验证（可选）
    if (s.transition && typeof s.transition === 'object') {
      if (s.transition.curve && !['critical_damped', 'linear', 'ease_in_out'].includes(s.transition.curve)) {
        errors.push(`切片${i}(${s.name}): transition.curve 必须是 critical_damped/linear/ease_in_out`);
      }
      if (s.transition.duration && (typeof s.transition.duration !== 'number' || s.transition.duration < 0)) {
        errors.push(`切片${i}(${s.name}): transition.duration 必须是非负数`);
      }
    }
  }
  return { valid: errors.length === 0, errors, jointsReady };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--mode') ? args[args.indexOf('--mode') + 1] : 'chat';
  const sysFile = args.includes('--sys') ? args[args.indexOf('--sys') + 1] : null;

  // 序列模式：--mode sequence --start start_joints.json --end end_joints.json
  if (mode === 'sequence') {
    const sf = args.includes('--start') ? args[args.indexOf('--start') + 1] : null;
    const ef = args.includes('--end') ? args[args.indexOf('--end') + 1] : null;
    if (!sf || !ef) {
      console.error('用法: node pose-advisor.mjs --mode sequence --start start_joints.json --end end_joints.json');
      process.exit(1);
    }
    const readJ = p => JSON.parse(fs.readFileSync(p, 'utf8'));
    let sj, ej;
    try {
      sj = readJ(sf); ej = readJ(ef);
    } catch (e) {
      console.error('读取 joints JSON 失败:', e.message);
      process.exit(1);
    }
    const sjJ = sj.joints || sj, ejJ = ej.joints || ej;
    const res = await askSequenceAdvisor(sjJ, ejJ, sysFile ? fs.readFileSync(sysFile, 'utf8') : null);
    console.log('===== 序列顾问回复 =====');
    console.log(res.raw);
    // 附加：把回复落盘，供非API对照表校准
    const outName = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'advisor_sequence_reply.txt';
    fs.writeFileSync(outName, res.raw);
    console.log('\n[已保存]', outName);
    return;
  }

  // 诊断模式：--mode diagnose --file 序列摘要.txt（模式B：问API"这个序列效果如何"）
  if (mode === 'diagnose') {
    const f = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
    const seqText = f ? fs.readFileSync(f, 'utf8') : (args.find(a => !a.startsWith('--')) || '（无序列数据）');
    const question = `以下是"姿态序列合成器"刚刚生成的一个过渡序列（首帧→尾帧）的关键帧摘要（单位弧度）。请以动画师视角诊断：

${seqText}

请回答：
1. 这个序列整体效果如何？最可能让人感觉"别扭"的位置在哪里（给出具体时间点和关节）？
2. 与"该情景应有的过渡路径"（蓄力→蹬伸→空中→踢出→收腿落地）相比，偏差在哪里？
3. 哪些参数/段需要修改？给出具体建议（可固化为本地规则的）。`;

    let content = '';
    try {
      content = await callChat([
        { role: 'system', content: sysFile ? fs.readFileSync(sysFile, 'utf8') : SEQUENCE_SYSTEM_PROMPT },
        { role: 'user', content: question },
      ], { maxTokens: 4096 });
    } catch (e) {
      console.error('请求失败:', e.message);
      process.exit(1);
    }
    console.log('===== 序列诊断回复 =====');
    console.log(content);
    const outName = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'advisor_diagnose_reply.txt';
    fs.writeFileSync(outName, content);
    console.log('\n[已保存]', outName);
    return;
  }

  // 复核模式：--mode review --start start_joints.json --end end_joints.json --file 序列摘要.txt
  if (mode === 'review') {
    const sf = args.includes('--start') ? args[args.indexOf('--start') + 1] : null;
    const ef = args.includes('--end') ? args[args.indexOf('--end') + 1] : null;
    const f = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
    if (!sf || !ef || !f) {
      console.error('用法: node pose-advisor.mjs --mode review --start start_joints.json --end end_joints.json --file 序列摘要.txt');
      process.exit(1);
    }
    const readJ = p => JSON.parse(fs.readFileSync(p, 'utf8'));
    const sj = readJ(sf), ej = readJ(ef);
    const seqLines = fs.readFileSync(f, 'utf8').split('\n');
    const res = await askAdvisorReview(sj.joints || sj, ej.joints || ej, seqLines, sysFile ? fs.readFileSync(sysFile, 'utf8') : null);
    console.log('===== 语义复诊回复 =====');
    console.log(res.raw);
    const outName = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'advisor_review_reply.txt';
    fs.writeFileSync(outName, res.raw);
    console.log('\n[已保存]', outName);
    return;
  }

  const question = args.find(a => !a.startsWith('--')) || DEFAULT_QUESTION;

  let content = '';
  try {
    content = await callChat([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: question },
    ], { maxTokens: 4096 });
  } catch (e) {
    console.error('请求失败:', e.message);
    process.exit(1);
  }
  console.log('===== 算法顾问回复 =====');
  console.log(content);
}

// ★ 第26轮修复：main() 只在「本文件是入口」时跑。
//   原实现是顶层 main().catch(...) ⇒ server.mjs 一 import 本模块就执行 main()。
//   main() 走 chat 分支打 LLM，Key 被第24轮清空后必得 401，随即 process.exit(1)
//   ⇒ **把整个 server 进程杀掉**。实测表现是服务端启动后 1~2 秒随机猝死
//   （启动快慢与 LLM 往返时间在赛跑，selftest 有时赶得完所以时红时绿）。
//   判据：isDirectRun 用 import.meta.url 与 process.argv[1] 的 file:// 形式比对。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error('ERR', e.message); process.exit(1); });
}
