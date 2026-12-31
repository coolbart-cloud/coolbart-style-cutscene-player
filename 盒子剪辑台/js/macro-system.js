/**
 * 动作宏系统 v2
 * 三区结构：场景 / 镜头 / 人物
 * 宏语言 = 纯文本格式，可直接编辑
 */

// 【FA-03】汇流半径缺省单源：camera_converge 事件构造的 radius 兜底不再内联 `!== undefined ? : 8`，
//   统一调 cinematic-grammar 的 resolveConvergeRadius（缺省 CONVERGE_RADIUS_DEFAULT=8）。
//   ★ 为什么 import 而不是复制常量：P2 原则「单源是调用，不是再写一份」。
//   ★ 为什么落 cinematic-grammar 而不是 CutPlayer 实例：macro-system 是纯转换模块，
//     反向依赖播放器实例会成环（cut-player.js 又 import 本文件）＝审计 C 类硬绑定。
//   cinematic-grammar 是零依赖叶子（只 import shot-lexicon 纯数据），无环。
//   ★ 版本戳与 cut-player.html / cut-player.js / cinematic.js 的 grammar 导入同步递增（C-21）。
import { resolveConvergeRadius, normalizeShotKeyByTables } from './cinematic-grammar.js?v=202612292140';
// 第101轮 W4：anchor= 值域单一归一出口（converters/anchor-key.js 只依赖 cinematic-grammar，无环）
import { normalizeAnchorKeyStrict } from './converters/anchor-key.js?v=202612292140';
import { getActionMeta, isMovementAction } from './node-registry.js?v=202612292140';
import { cliffDuel25, arenaFinale30, corridorAmbush35, hallSpar30, duskPressure30, snowRidge40, dimStorehouse38, mudTrial36, snowPlatform35, rainGrove45, rainDuel40, rainLane35 } from './presets/scenes/index.mjs?v=202612292140';

/**
 * ★ 第213轮·缺省景别统一（修「同字段不同兜底」不一致缺陷）
 * 背景：macroToTimeline 的 shot 分支缺省 'medium'、cut 分支缺省 'wide'，
 *   但下游 cinematic.js 的 camera_setup(:1753) 与 camera_cut(:1893) **都调同一个
 *   resolveShotPose(action.shotType, ...)**，对 shotType 的处理完全同构
 *   ——「shot=平滑取景 / cut=硬切」只描述**运动方式**差异，不构成景别缺省不同的理由。
 *   实测：同样一条不写 shot= 的镜头行，type=shot 得 medium、type=cut 得 wide，
 *   用户无预期地得到不同景别。
 * 取值理由：'medium' 是 resolveShotKey 的兜底值（cinematic-grammar.js:678），
 *   也是 SHOT_MACRO_SHOT 语义上的「标准中景」，与全链路兜底口径一致。
 */
const DEFAULT_SHOT_TYPE = 'medium';

/**
 * P1-3：朝向方向词 → 弧度 归一映射。
 * 后端 LLM 产出 face=north 这类英文方向词时，旧正则 (-?[\d.]+) 不匹配字母 ⇒
 * faceMatch 为 null ⇒ 字段被静默丢弃。本表作为唯一映射源，供 normalizeFacing 复用。
 * 约定（与镜头/角色朝向坐标系一致）：north=0（+Z 向前），顺时针为正弧度。
 */
const FACING_WORDS = Object.freeze({
  north: 0,
  east: Math.PI / 2,
  south: Math.PI,
  west: -Math.PI / 2,
  // 第89轮：中文等价键（与英文同值，IR 归一与解析侧共用本表，不建副本）
  '北': 0,
  '东': Math.PI / 2,
  '南': Math.PI,
  '西': -Math.PI / 2,
});
export { FACING_WORDS };

// ============================================================
// v4 坐标运行时 remap（旧宏口径 → v4 坐标系）
// ------------------------------------------------------------
// 旧宏语言以旧平坦草原表面 Y=15 为地面基准；v4 贴地高度由世界地表（getSurfaceHeight）驱动，
// 旧绝对 Y=15 不直接沿用。口径与 characters.js LEGACY_GROUND_Y 防御一致：
//   - 角色出生点 / 路径点 / 特效点：旧地面哨兵 Y → 贴地哨兵 0，落地时由世界地表解析；
//   - 机位 lookAt / center：旧脚底基准 Y=15 抬到 v4 全身中心高度（相对脚底 0.97 格），
//     避免镜头压到脚底。非哨兵高度一律保留原值，不改字面值（预设宏数据层零改动）。
// ============================================================
export const LEGACY_GROUND_Y = 15;
const LEGACY_GROUND_TOL = 0.5;
/** v4 Q 版人偶全身中心距脚底（格），与 cinematic-grammar V4_BODY / game.js 同源口径。 */
export const V4_MID_ABOVE_FEET = 0.97;

/** 是否旧地面哨兵：undefined/null/15±0.5 都视为「贴地由地表决定」。 */
export function isLegacyGroundY(y) {
  return y === undefined || y === null || Math.abs(y - LEGACY_GROUND_Y) <= LEGACY_GROUND_TOL;
}

/**
 * 角色/路径/特效坐标 remap：旧地面哨兵 Y → 贴地哨兵 0；其余分量与显式高度保留。
 * @param {number[]} coord [x,y,z]
 * @returns {number[]} remap 后的新数组（不改入参）
 */
export function remapBodyCoord(coord) {
  if (!Array.isArray(coord)) return coord;
  const x = Number.isFinite(coord[0]) ? coord[0] : 0;
  const z = Number.isFinite(coord[2]) ? coord[2] : 0;
  const y = isLegacyGroundY(coord[1]) ? 0 : coord[1];
  return [x, y, z];
}

/**
 * 机位注视点/环绕中心 remap：旧脚底基准 Y=15 → 旧地面基准 + v4 全身中心高度；
 * 其余显式高度保留。相机机位本身（to=）属显式取景高度，不走本换算。
 * @param {number[]} coord [x,y,z]
 * @returns {number[]} remap 后的新数组（不改入参）
 */
export function remapLookAtCoord(coord) {
  if (!Array.isArray(coord)) return coord;
  const x = Number.isFinite(coord[0]) ? coord[0] : 0;
  const z = Number.isFinite(coord[2]) ? coord[2] : 0;
  const y = isLegacyGroundY(coord[1]) ? LEGACY_GROUND_Y + V4_MID_ABOVE_FEET : coord[1];
  return [x, y, z];
}

/**
 * P1-3：把 face=/face_start=/face_end= 的原始值归一为弧度数字。
 * 纯数字串（含负号/小数）→ parseFloat 直通；英文方向词（大小写不敏感）→ 查表；
 * 两者都不命中 → 返回 null（调用处保持旧行为：不写该字段，不吞错不臆造）。
 * @param {string} raw - 正则捕获到的原始值片段
 * @returns {number|null}
 */
function normalizeFacing(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  if (/^-?[\d.]+$/.test(s)) return parseFloat(s);
  const key = s.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(FACING_WORDS, key)) return FACING_WORDS[key];
  return null;
}

/**
 * 第91轮 / WP32：判断动作类型是否为「移动类」（有起止两点、寻路绕建筑）。
 * walk/run 是循环移动；fly/leap_fwd/leap_back/slide 与 5 个移动防守是一次性移动（oneshot）。
 * WP32：不再写死 6 个字符串，单源 = node-registry.isMovementAction（读 ACTIONS.movement；
 *   防守位移二分真源在 defense-mobility.mjs，经 node-registry 注入）。
 * @param {string} type - 动作类型
 * @returns {boolean}
 */
function isMovementType(type) {
  return isMovementAction(type);
}

// ============================================================
// 宏语言解析器
// ============================================================

/**
 * 解析宏语言文本为宏数据结构
 * 格式：
 * [场景]
 * type=castle
 * 
 * [镜头]
 * 0: move to=15,12,15 lookAt=0,15,0 dur=1
 * 
 * [人物A]
 * skin=hero pos=-3,15,0
 * 0.5: walk path=-3,15,0;0,15,0 speed=2
 * 2.5: wave dur=2
 * 
 * [人物B]
 * skin=villager pos=3,15,0
 * 0.5: walk path=3,15,0;0,15,0 speed=2
 * 3: bow dur=1.5
 */
export function parseMacroLanguage(text) {
  const macro = {
    id: 'custom',
    name: '自定义宏',
    description: '',
    duration: 10,
    scene: null,
    camera: [],
    characters: [],
    subtitles: [],
    dependencies: [],
    effects: []
  };

  const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  let currentSection = null;
  let currentChar = null;
  let dupCharSection = false;   // 【第29轮·F1】当前段是否为重复声明的人物段（属性行跳过、动作行照并）

  for (const line of lines) {
    // 检测段落标题
    if (line.startsWith('[') && line.endsWith(']')) {
      // 段落名比较用小写，但角色 ID 必须保留原始大小写（[人物A] → 'A'，
      // 否则导出 [人物A] 再导入变成 [人物a]，往返不 stable 且依赖边「角色@时间」定位失效）
      const rawSection = line.slice(1, -1).trim();
      const section = rawSection.toLowerCase();
      if (section === '场景') {
        currentSection = 'scene';
        currentChar = null;
      } else if (section === '镜头') {
        currentSection = 'camera';
        currentChar = null;
      } else if (section.startsWith('人物')) {
        // 【第29轮·F1】人物级去重合并：同一 id 的 [人物X] 段重复声明时**合并进首段**，
        //   不再无条件 push 第二条同 id 角色。
        //   为什么必须合并而不是改名：改名会新建一条额外轨道 —— 小地图按 track 渲染出双套图标、
        //   EDIT_CHARS 按 track.id 键控会同 id 双轨反复「皮肤变了→重建替身」（第29轮盘查实证
        //   characters=[A,B,A]），播放态同 id spawn 替换式导致出生位被后者覆盖（人物跳位）。
        //   合并语义：首段声明 skin/pos/visible/garment/outfit 为准（人物身份），后续重复段
        //   只贡献 actions（按 time 排序由导入侧与 buildMacro 收口）；段头重复本身进
        //   macro.warnings 点名（沿用 macroCameraWarn 的 pushMacroWarning 单源）。
        const dupId = rawSection.replace(/^人物/, '').trim() || String.fromCharCode(65 + macro.characters.length);
        const dupExisting = macro.characters.find(c => c.id === dupId);
        if (dupExisting) {
          currentSection = 'character';
          currentChar = dupExisting;          // actions 继续并入首段对象
          dupCharSection = true;              // 标量属性行按「首段为准」跳过（见下方属性行分支）
          pushMacroWarning(macro, {
            line,
            key: '人物' + dupId,
            reason: 'duplicate-char',
            detail: `[人物${dupId}] 段在本文件内重复声明，已合并进首段：位置/皮肤等属性以首段为准，本段仅并入动作行`,
          });
        } else {
          currentSection = 'character';
          dupCharSection = false;
          currentChar = {
            id: dupId,
            skin: 'hero',
            skinExplicit: false,
            // 【v4 换装落文本】garment= 服装来源 / outfitState= 三态（0 全装 / 1 半装 / 2 无装）。
            //   缺省值改为无装(2)：新落轨/旧工程重载后内衬体素直接外露，便于核对几何；
            //   显式写 outfit= 的宏仍按其值覆盖。
            garment: 'none',
            outfitState: 2,
            // 【素体三型 · 第36轮】body=auto|male|female；缺省 auto=原有方头体素素体。
            //   与 garment 同层落宏、同层落轨；MC 不在素体通道（它是服装）。
            body: 'auto',
            position: [0, 0, 0],
            actions: []
          };
          macro.characters.push(currentChar);
        }
      } else if (section === '字幕') {
        currentSection = 'subtitle';
        currentChar = null;
      } else if (section === '依赖') {
        currentSection = 'dependency';
        currentChar = null;
      } else if (section === '特效' || section === '粒子') {
        currentSection = 'effect';
        currentChar = null;
      }
      continue;
    }

    // 解析各段落内容
    if (currentSection === 'scene') {
      // 支持多种场景参数：type, weather, time, fog, particles, duration（尾帧总时长）, rate（播放倍率）, studio（注入影棚场景）
      const typeMatch = line.match(/type\s*=\s*(\w+)/);
      const weatherMatch = line.match(/weather\s*=\s*(\w+)/);
      const timeMatch = line.match(/time\s*=\s*(\w+)/);
      const fogMatch = line.match(/fog\s*=\s*([0-9.]+)/);
      const particlesMatch = line.match(/particles\s*=\s*(\w+)/);
      const durationMatch = line.match(/duration\s*=\s*([0-9.]+)/);
      const rateMatch = line.match(/rate\s*=\s*([0-9.]+)/);
      const studioMatch = line.match(/(?:^|\s)studio\s*=\s*(1|true|0|false)(?=\s|$)/i);
      
      if (typeMatch || weatherMatch || timeMatch || fogMatch || particlesMatch || durationMatch || rateMatch || studioMatch) {
        if (!macro.scene) macro.scene = {};
        if (typeMatch) macro.scene.type = typeMatch[1];
        if (weatherMatch) macro.scene.weather = weatherMatch[1];
        if (timeMatch) { macro.scene.time = timeMatch[1]; macro.scene.timeOfDay = timeMatch[1]; }
        if (fogMatch) macro.scene.fog = parseFloat(fogMatch[1]);
        if (particlesMatch) macro.scene.particles = particlesMatch[1];
        if (durationMatch) macro.scene.duration = parseFloat(durationMatch[1]);
        if (rateMatch) macro.scene.rate = parseFloat(rateMatch[1]);
        if (studioMatch) {
          const sv = studioMatch[1].toLowerCase();
          if (sv === '1' || sv === 'true') macro.scene.studio = true;
          else delete macro.scene.studio;
        }
      }
    } else if (currentSection === 'camera') {
      const cam = parseCameraLine(line);
      if (cam) { macro.camera.push(cam); macroCameraWarn(macro, line, cam); }
    } else if (currentSection === 'character' && currentChar) {
      // 【W10 实测修复 20261222】动作行（"时间: 类型 ..."）内联的 pos= 是该动作的
      //   发生点（parseActionLine 会写入 action.position），不是人物出生点。
      //   旧逻辑对角色段每一行都跑 pos 正则并在下方覆盖 currentChar.position，
      //   导致重开工程后 spawn 被最后一条带 pos 的动作行改写（如 -3,0,0 → -3,16,0，
      //   且第三人 X 坐标丢失、多人重叠）。人物属性只允许出现在无时间戳前缀的属性行。
      const isCharacterActionLine = /^\s*[\d.]+:/.test(line);
      // 角色属性行
      const skinMatch = isCharacterActionLine ? null : line.match(/skin\s*=\s*(\w+)/);
      const posMatch = isCharacterActionLine ? null : line.match(/pos\s*=\s*([-0-9.,]+)/);
      const visMatch = isCharacterActionLine ? null : line.match(/visible\s*=\s*(true|false|1|0)/i);
      // 【v4 换装落文本】garment=none|soldier|xbot ；outfit=0|1|2（全装/半装/无装）
      //   白名单收口：非法取值**静默丢弃**而不是写入 —— 与 decodeRigParams「非法一律降级」
      //   同一条容错铁律，避免脏文本把渲染层推到未定义分支。
      //   `outfit` 用 [0-2] 单字符而非 \w+，防止把 outfitState 之类拼写吃进正则。
      const garmentMatch = isCharacterActionLine ? null : line.match(/garment\s*=\s*(\w+)/);
      const outfitMatch = isCharacterActionLine ? null : line.match(/(?:^|\s)outfit\s*=\s*([0-2])(?=\s|$)/);
      // 【第29轮·F1】重复声明段的属性行按「首段为准」跳过（只并入动作行）：
      //   若放行，第二段的 skin/pos 会覆盖首段声明的人物身份，且合并语义不可预测。
      if (!dupCharSection && !isCharacterActionLine) {
        if (skinMatch) { currentChar.skin = skinMatch[1]; currentChar.skinExplicit = true; }
        if (garmentMatch) {
          const g = garmentMatch[1].toLowerCase();
          if (g === 'none' || g === 'soldier' || g === 'xbot' || g === 'mc') currentChar.garment = g;
        }
        // 【素体三型 · 第36轮】body= 键：白名单收口，非法取值静默丢弃（同 garment 容错铁律）。
        const bodyMatch = line.match(/body\s*=\s*(\w+)/);
        if (bodyMatch) {
          const b = bodyMatch[1].toLowerCase();
          if (b === 'auto' || b === 'male' || b === 'female') currentChar.body = b;
        }
        if (outfitMatch) currentChar.outfitState = parseInt(outfitMatch[1], 10);
        if (visMatch) currentChar.visible = (visMatch[1].toLowerCase() === 'true' || visMatch[1] === '1');
        if (posMatch) {
          const parts = posMatch[1].split(',').map(Number);
          // 旧 Y=15 地面哨兵 → 贴地哨兵 0（地表落地解析）；不再内联 15 兜底。
          currentChar.position = remapBodyCoord([parts[0] || 0, parts[1], parts[2] || 0]);
        }
      }
      // 动作行
      const action = parseActionLine(line);
      if (action) currentChar.actions.push(action);
    } else if (currentSection === 'subtitle') {
      const sub = parseSubtitleLine(line);
      if (sub) macro.subtitles.push(sub);
    } else if (currentSection === 'dependency') {
      const dep = parseDependencyLine(line);
      if (dep) macro.dependencies.push(dep);
    } else if (currentSection === 'effect') {
      const eff = parseEffectLine(line);
      if (eff) macro.effects.push(eff);
    }
  }

  // 计算总时长
  let maxTime = 0;
  for (const char of macro.characters) {
    for (const act of char.actions) {
      const endTime = act.time + (act.duration ?? 1);
      if (endTime > maxTime) maxTime = endTime;
    }
  }
  macro.duration = Math.ceil(maxTime + 2);

  // 【第30轮·W14-3】人物数上限告警（放行不拒收，保数据，对齐 X-2 姿态）：
  //   原则=最多三个人物（用户产品约束）。超出时 macro.warnings 点名，导入侧不丢数据；
  //   UI 层 addTrackBtn 同步 3 人拒点（cut-player.html）。
  if (macro.characters.length > 3) {
    pushMacroWarning(macro, {
      line: '',
      key: '人物数',
      reason: 'char-limit',
      detail: `人物数 ${macro.characters.length} 超出上限 3（原则：最多三个人物），已照常导入，请删减人物段`,
    });
  }

  return macro;
}

/* ============================================================
 * 【第165轮·任务F02】运镜幅度覆盖参数 rigParams 的宏文本编解码
 * ------------------------------------------------------------
 * 【为什么需要这一对函数 —— 修的是「幅度存盘即丢」】
 *   UI 幅度滑杆把值写进 node.rigParams（cut-player.html:3470），
 *   buildMacro 会带它进 macro.camera（cut-player.js:1510），
 *   但 macroToLanguage 的 rig 分支**只写 rig=<名字>** ⇒ 幅度在这一步被丢弃，
 *   文本里没有任何痕迹 ⇒ parseCameraLine 自然读不回来
 *   ⇒ 用户观感「当次播对、一存一 reload 就退回默认幅度」。
 *   此前唯一的显式证据：._cli-contract136.json 的 "rigParamsLost": ["rigParams"]。
 *
 * 【为什么用紧凑 JSON 而不是自定义 kv】
 *   ① **零分隔符冲突**：parseCameraLine 现有 28 条正则全部形如 /key\s*=\s*.../，
 *      一律以「字面 key= 」为锚。JSON 用 `:` 分隔键值、payload 内**不含 `=`**，
 *      故任何一条老正则都不可能在内嵌 JSON 里误命中（`easing=` 这类尤其致命：
 *      若用 kv 格式写`easing=x`，老的 /easing\s*=\s*([\w]+)/ 会把它吃成 cam.easing）。
 *   ② **不破坏字段切分**：payload 内**无空格**（JSON.stringify 不加空格），
 *      故不会把 params 切成新的「字段」。
 *   ③ **精度足够**：JSON.stringify 走 JS Number 的最短往返表示，
 *      1.5 / 0.1 / 1e-7 全部逐位还原，**不用 toFixed**（那会把 1.5 写成 2）。
 *   ④ **只写真存在的键**：undefined 一律跳过，不会写出 `{"total":undefined}`。
 *
 * 【编码格式样例】
 *   {total:1.5}                 → {"total":1.5}
 *   {total:1.5, amp:0.8}        → {"total":1.5,"amp":0.8}
 *   {pos:{total:2}}             → {"pos":{"total":2}}      （嵌套，resolveRigParams 支持）
 *   {}                / 空→ ''      （⇒ macroToLanguage 整段不输出）
 *
 * 【为什么不按「是否被消费」过滤键 —— 见F02-report 风险盲点第5 条】
 *   简答：**不过滤**。roll/rollTotal 确被消费（atRoll，verify-rig-param-ui107.mjs:247
 *   实测 `{rollTotal:0.5}` 会改变 atRoll(1)），axis 虽当前零消费但属领域概念。
 *   文本层的职责是**忠实持久化**，过滤即不可逆丢数据；未知键由 resolveRigParams
 *   的「undefined=不覆盖」语义天然忽略。
 * ============================================================ */

/**
 * 把 rigParams 对象编码成紧凑 JSON 文本（可直接嵌进镜头行的 `rigParams=` 后）。
 * @param {object|null|undefined} obj
 * @returns {string} 形如 '{"total":1.5}'；无有效键时返回 ''（调用方据此整段跳过）
 */
export function encodeRigParams(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const out = {};
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === undefined) continue;                        // 不写 undefined
    if (typeof v === 'function' || typeof v === 'symbol') continue;  // 不可序列化
    if (typeof v === 'number' && !Number.isFinite(v)) continue;     // NaN/Infinity→null 会污染
    out[k] = v;
  }
  return Object.keys(out).length ? JSON.stringify(out) : '';
}

/**
 * decodeRigParams 的逆运算：从任意字符串里抠出 rigParams 的 JSON 并解析。
 * 【容错铁律】任何非法输入一律返回 null，**绝不抛错** ——
 *   旧项目文件（没有幅度文本）重载时走的就是这条路，必须安静降级为「无覆盖」。
 * 【平衡括号扫描而非 /\{[^}]*\}/】因为 pos/orient/fov/roll 是**嵌套对象**，
 *   非贪婪单层正则会在内层 `}` 处截断；这里逐字符数深度，支持任意嵌套与字符串字面量。
 * @param {string} str
 * @returns {object|null}
 */
export function decodeRigParams(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (!s) return null;
  const start = s.indexOf('{');
  if (start < 0) return null;

  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) return null;

  try {
    const v = JSON.parse(s.slice(start, end));
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    return v;
  } catch (e) {
    return null;   // 非法 JSON ⇒ null（向后兼容的安静降级）
  }
}

function parseCameraLine(line) {
  // 格式: 0: move to=15,12,15 lookAt=0,15,0 dur=1
  const match = line.match(/^([\d.]+):\s*(\w+)\s*(.*)/);
  if (!match) return null;

  const time = parseFloat(match[1]);
  const type = match[2];
  const params = match[3];

  const cam = { time, type };

  const toMatch = params.match(/to\s*=\s*([-0-9.,]+)/);
  const lookAtMatch = params.match(/lookAt\s*=\s*([-0-9.,]+)/);
  const centerMatch = params.match(/center\s*=\s*([-0-9.,]+)/);
  const radiusMatch = params.match(/radius\s*=\s*([-0-9.]+)/);
  const heightMatch = params.match(/height\s*=\s*([-0-9.]+)/);
  const angleMatch = params.match(/angle\s*=\s*([-0-9.]+)/);
  const durMatch = params.match(/dur\s*=\s*([\d.]+)/);
  const targetMatch = params.match(/target\s*=\s*(\w+)/);
  const offsetMatch = params.match(/offset\s*=\s*([-0-9.,]+)/);
// 电影取景语义参数（shot/cut 类型使用）
    // 【第144轮·C2 修复】shot= 的取值正则从 (\w+) 扩到 (\w+|[^\s,;]+)。
    //   【原缺陷】\w 只匹配 [A-Za-z0-9_]，**不匹配中文** ⇒ 实测 `shot=特写` /
    //   `shot=近景` / `shot=中景` 全部抽成 null ⇒ 中文景别在宏文本通道**根本进不来**。
    //   即使 SHOT_ALIAS 补全 15 档中文别名，这条正则不通也等于没补（修一个没人走的大门）。
    //   【为什么用 [^\s,;]+ 而不是 \u4e00-\u9fa5】取值以空格/逗号/分号分隔，
    //   这样中英文都能吃，且不会把 `shot=closeup rig=dolly_in` 的后半截吞进来。
    //   【零回归】英文 key 走原 \w 分支，行为逐位不变。
    const shotMatch = params.match(/shot\s*=\s*(\w+|[^\s,;]+)/);
  const subjectMatch = params.match(/subject\s*=\s*(\w+)/);
  const overMatch = params.match(/over\s*=\s*(\w+)/);
  const azMatch = params.match(/az\s*=\s*([-0-9.]+)/);
  const distMatch = params.match(/dist\s*=\s*([-0-9.]+)/);
  const elevMatch = params.match(/elev\s*=\s*([-0-9.]+)/);
  // ★ 第51轮·构图两量（`42-多镜头汇流图构建参考原理.md` §5.1）。
  //   fx=N  → cam.framex：主体在画面的归一化横坐标，[-1,1]，0=正中。
  //   fov=N → cam.fov   ：视野角（度）。由「画面高度 ÷ 取景距离」反算得出，
  //                       与 lens 并存时它优先（lens 是枚举，它是精确值）。
  //   两个正则都不会误吞：fx 后面紧跟 `\s*=`，与 fov 的首字母同为 f 但第二字符不同；
  //   dist=/elev=/az= 的取值集合是 [-0-9.]，不含字母，互不污染。
  const fxMatch = params.match(/fx\s*=\s*([-0-9.]+)/);
  const fovMatch = params.match(/fov\s*=\s*([-0-9.]+)/);
  // 第94轮：移动动作首尾双机位——终点机位三值（az_end/dist_end/elev_end）。
  // 必须先匹配长 key（az_end 等），避免 az=/dist=/elev= 误吞前缀。正则用词边界区分。
  const azEndMatch = params.match(/az_end\s*=\s*([-0-9.]+)/);
  const distEndMatch = params.match(/dist_end\s*=\s*([-0-9.]+)/);
  const elevEndMatch = params.match(/elev_end\s*=\s*([-0-9.]+)/);
  const viewMatch = params.match(/view\s*=\s*(low|high|level)\b/);
  // 【任务07·P31 新增】发射角本体：launchAz=N / launchAzEnd=N（相对人物朝向，弧度）。
  //   两个「不会误吞」的事实（已用 ._verify/F07-probe-regex.cjs 实测）：
  //   · launchAzEnd 不会被本行短吞：「launchAz」之后要求 \s*=，而实际紧跟 "E" ⇒ 不命中。
  //   · 既有的 /az\s*=/ 不会被 "launchAz=" 污染：正则是**大小写敏感**的，"Az" ≠ "az"。
  //   故此处按房屋风格写朴素形式（不加 lookbehind）：
  //   一来与 az=/dist=/view= 等既有 20 余处写法完全一致，
  //   二来 verify-cli-contract136.mjs 的 Q2 判据用 /params\.match\(\/(\w+)/ 扫描键名，
  //       加前缀会把 launchAz 藏在这个扫描器视野外 ⇒ 误报「往返丢失 launchAz」。
  const launchAzMatch = params.match(/launchAz\s*=\s*([-0-9.]+)/);
  const launchAzEndMatch = params.match(/launchAzEnd\s*=\s*([-0-9.]+)/);
  // 镜头锚点（bodyPart）：如 anchor=head / anchor=left_hand / anchor=full / anchor=头 / anchor=Left-Hand。
  //   第103轮 P1：token 正则从 [\w]+ 改为 [^\s,;]+（\w 只认 ASCII，anchor=头 不命中 ⇒ 锚点被静默丢弃；
  //   anchor=Left-Hand 被截成 Left ⇒ 报非法）。与 shotMatch 同口径；命中后经 normalizeAnchorKeyStrict
  //   归一为小写锚点 id（合法中文/连字符/英文别名落规范值，非法值保留原文交 lint 报错）。
  const anchorMatch = params.match(/anchor\s*=\s*([^\s,;]+)/);
  // 第104轮 W1：同镜锚点滑动终点 anchor_end=<id>。起点=anchor（缺省由投递层补）。
  //   注意 anchor\s*= 不会误匹配 anchor_end=（anchor 后要求可选空白紧跟 =，实际是下划线）。
  const anchorEndMatch = params.match(/anchor_end\s*=\s*([^\s,;]+)/);
  // 汇流镜头（group/converge）：group=A,B（参与汇流的主体）+ radius=N（汇流半径）
  // 注：radius 统一由上方 radiusMatch 解析到 cam.radius，不再重复解析（避免 radius= 双写）
  const groupMatch = params.match(/group\s*=\s*([\w,]+)/);
  const subjectsMatch = params.match(/subjects\s*=\s*([\w,]+)/);
  // ★ 第51轮：组级半平面 side=left|right（只对 group/converge 有意义）。
  //   与 subjects= 不冲突：本正则要求字面 "side="，而 "subjects=" 不含该子串。
  const sideMatch = params.match(/side\s*=\s*(left|right)\b/);
  // 运镜动作（rig）：rig=dolly_in（CAMERA_RIG_ACTIONS 的 key）
  const rigMatch = params.match(/rig\s*=\s*([\w]+)/);
  // ★ 第223轮·往返对称：**刻意不在此层解析 `trajectory=`**（曾加过，后撤回）。
  //   撤回原因（`verify-cli-contract136.mjs` 的 Q5 判据拦下并查明）：
  //   在此设 `cam.trajectory` 会成为一个**死字段** —— 全仓 `cam.trajectory` 零读取点
  //   （`translation-engine.js` 里的 `shot.trajectory` 是分镜解析层的另一个对象，与此无关），
  //   违反「不留假入口」纪律。
  //   trajectory 的真实修复点在 `translation-agent.js` 的 `macroToStoryboard` 内
  //   （直接从原始镜头行字符串提取）—— 那里才是它唯一的展示出口。
  // 【第165轮·任务F02】运镜幅度覆盖参数：rigParams={"total":1.5,"amp":0.8}
  //   · 缺失（旧项目文件）⇒ 不命中 ⇒ cam.rigParams 保持 undefined（= 无覆盖，零回归）
  //   · 命中的值交给 decodeRigParams 做平衡括号扫描 + JSON.parse，非法输入返 null
  //   · key 名带 s 后缀（rigParams ≠ rig），故不会被上面那条 /rig\s*=/ 截断；
  //     反过来 rig= 的匹配也不会误吞 rigParams=（rig 后紧跟的是字母 P，不是 \s 或 =）
  const rigParamsMatch = params.match(/rigParams\s*=\s*(\{.*\})/);
  // 增补三个镜头维度（对标 Cinematography Shot Language 的 Shot Contract）
  // 焦段质感：lens=portrait_compression（LENS_FEEL 的 key → FOV）
  const lensMatch = params.match(/lens\s*=\s*([\w]+)/);
  // 器械承托：support=handheld（CAMERA_SUPPORT 的 key）
  const supportMatch = params.match(/support\s*=\s*([\w-]+)/);
  // 主体关系：relation=observes（SUBJECT_RELATION 的 key）
  const relationMatch = params.match(/relation\s*=\s*([\w]+)/);
  // 汇流镜头高度偏置：heightBias=N（converge 取景时在群体中心之上的额外高度）
  const heightBiasMatch = params.match(/heightBias\s*=\s*([-0-9.]+)/);
  // 缓动函数：easing=easeInOutCubic（converge 等平滑过渡用）
  const easingMatch = params.match(/easing\s*=\s*([\w]+)/);
  // 视角附加：attachTo=动作节点ID（镜头挂载到动作，时间/主体随动作同步）。【第283轮·D-25】值域 `[\w]+`→`[\w-]+`：被引用方是 nid=/seq=（:448/:451，均 `[\w-]+`）⇒ 消费侧更窄即「生产侧能声明、消费侧读不回」；旧写法的后果不是解析失败而是**静默截断成前缀**（attachTo=n-123-ab 读成 n ⇒ 同文本若另有 id 为 n 的动作，镜头字段被铺到那个无关动作上且零告警，P284 A3 已复现），且 claimId 去重后缀 id（Z-d1）无法被引用。同族 copyOf（:401）/support（:347）已支持连字符，本键是唯一漏项。本行改为同行注记：添行会推 G6/Q161/手册对 macro-system.js:392-398/1578/2016-2020 的既有行号。
  const attachMatch = params.match(/attachTo\s*=\s*([\w-]+)/);

  if (toMatch) cam.to = toMatch[1].split(',').map(Number);
  // 注视点/环绕中心：旧脚底基准 15 → v4 全身中心高度；机位本身 to= 保留显式高度。
  if (lookAtMatch) cam.lookAt = remapLookAtCoord(lookAtMatch[1].split(',').map(Number));
  if (centerMatch) cam.center = remapLookAtCoord(centerMatch[1].split(',').map(Number));
  if (radiusMatch) cam.radius = parseFloat(radiusMatch[1]);
  if (heightMatch) cam.height = parseFloat(heightMatch[1]);
  if (angleMatch) cam.startAngle = parseFloat(angleMatch[1]);
  if (durMatch) cam.duration = parseFloat(durMatch[1]);
  if (targetMatch) cam.target = targetMatch[1];
  if (offsetMatch) cam.offset = offsetMatch[1].split(',').map(Number);
  if (shotMatch) cam.shotType = shotMatch[1];
  if (subjectMatch) cam.subject = subjectMatch[1];
  if (overMatch) cam.over = overMatch[1];
  if (azMatch) cam.azimuth = parseFloat(azMatch[1]);
  if (distMatch) cam.distance = parseFloat(distMatch[1]);
  if (elevMatch) cam.elevation = parseFloat(elevMatch[1]);
  // 第51轮·构图两量（缺省 undefined = 不偏心 / 用默认视野角，与改前同义）
  if (fxMatch) cam.framex = parseFloat(fxMatch[1]);
  if (fovMatch) cam.fov = parseFloat(fovMatch[1]);
  // 第94轮：终点机位三值（移动动作首尾双机位）
  if (azEndMatch) cam.azimuthEnd = parseFloat(azEndMatch[1]);
  if (distEndMatch) cam.distanceEnd = parseFloat(distEndMatch[1]);
  if (elevEndMatch) cam.elevationEnd = parseFloat(elevEndMatch[1]);
  if (viewMatch) cam.view = viewMatch[1];
  // 【任务07·P31 新增】发射角回挂。缺失（旧项目文本）⇒ undefined，与「未设发射角」同义。
  if (launchAzMatch) cam.launchAz = parseFloat(launchAzMatch[1]);
  if (launchAzEndMatch) cam.launchAzEnd = parseFloat(launchAzEndMatch[1]);
  if (anchorMatch) cam.anchor = normalizeAnchorKeyStrict(anchorMatch[1]) || anchorMatch[1];
  // 第104轮 W1：终点锚点同口径归一；非法值保留原文交 macroCameraWarn/lint/IR 报错。
  if (anchorEndMatch) cam.anchorEnd = normalizeAnchorKeyStrict(anchorEndMatch[1]) || anchorEndMatch[1];
  if (groupMatch) cam.group = groupMatch[1];
  if (subjectsMatch) cam.subjects = subjectsMatch[1];
  if (sideMatch) cam.side = sideMatch[1];
  if (rigMatch) cam.rig = rigMatch[1];
  // 【第165轮·任务F02】幅度回挂。decode 失败（非法/旧文本）⇒ null，
  //   与 resolveRigParams 的「null/undefined = 不覆盖」语义一致，不会让旧项目崩。
  if (rigParamsMatch) cam.rigParams = decodeRigParams(rigParamsMatch[1]);
  if (lensMatch) cam.lens = lensMatch[1];
  if (supportMatch) cam.support = supportMatch[1];
  if (relationMatch) cam.relation = relationMatch[1];
  if (heightBiasMatch) cam.heightBias = parseFloat(heightBiasMatch[1]);
  if (easingMatch) cam.easing = easingMatch[1];
  if (attachMatch) cam.attachTo = attachMatch[1];
  // 第97轮：主体是移动动作的标记（编译期决定执行层是否走首尾机位插值）。
  // 往返保持：moves=1 序列化 → 解析回 true。缺省 false（非移动动作不输出，保持宏语言简洁）。
  const movesMatch = params.match(/moves\s*=\s*(\d+)/);
  if (movesMatch) cam.isMovement = movesMatch[1] === '1';
  // ★ 第243轮·组合机位（第246轮 B2 施行）：副本归属与轨位解析。
  //   D-14：不加 \b（plane= 全库 0 命中——._verify/P246-SCAN.out；既有 52 个正则无一用 \b）。
  //   NG-15：lane 用 (\d+) 不用 [0-4]——[0-4] 会把 lane=10 静默解析成 1；
  //   (\d+) 让越界值显式为 10，再由赋值侧范围校验拒绝，不落错值。
  const copyOfMatch = params.match(/copyOf\s*=\s*([\w-]+)/);
  const laneMatch = params.match(/lane\s*=\s*(\d+)/);
  if (copyOfMatch) cam.copyOf = copyOfMatch[1];
  if (laneMatch) {
    const v = parseInt(laneMatch[1], 10);
    if (v >= 1 && v <= 4) cam.lane = v;      // 越界不落字段（不静默错值）
  }

  // ★ 第232轮·往返保真（配对修复）：运镜轨迹词 `trajectory=拉镜`。
  //   此前**只有写没有读**：2→3 写出 `move trajectory=拉镜`，存盘重载时该键被丢弃
  //   ⇒ 用户输入的信息在「保存→重开」后消失（3→2 只能显示泛化名「推拉」）。
  //   第223轮曾单独补过此解析，因「只写不读」（无序列化、无消费者）被 Q5 判据拦下并回退；
  //   本轮补齐**另外两半**才成立：
  //     ① 序列化：macroToLanguage 的 move/orbit/follow 分支写出 trajectory=（见该函数）
  //     ② 消费者：macroToStoryboard 的 trajByTime 改从本解析结果取，不再用原始文本正则
  //   缺省（旧文本无此键）⇒ undefined，与「未设轨迹」同义，零回归。
  const trajectoryMatch = params.match(/trajectory\s*=\s*([\w\u4e00-\u9fa5]+)/);
  if (trajectoryMatch) cam.trajectory = trajectoryMatch[1];

  // ★ Wave2B·D19/D4：相机运动参数打通（parse→cam→guard→runtime 四跳）。
  //   endAngle=N（弧度，与 angle=/startAngle 同单位）/ revolutions=N（圈数，1=一整圈）
  //     —— orbit 有限角度 sweep。二者二选一：**revolutions 优先**（更直观：用户想
  //       "转1.5圈"比"转到 4.712 弧度"好写）；若同时写，runtime 以 revolutions 为准，
  //       endAngle 被忽略（见 cinematic.js orbit 插值器注释）。都不写 ⇒ 保持原无限匀速转。
  //   shake_amp=N（世界单位）/ shake_freq=N（Hz）—— handheld 抖动参数化，
  //     缺省 runtime 走 0.18 / 6（与硬编码原值一致，向后兼容）。
  //   取值域：revolutions/shake_amp/shake_freq 非负；endAngle 可负（任意弧度位置）。
  //   缺省（旧文本无此键）⇒ undefined，与「未设」同义，零回归。
  const endAngleMatch = params.match(/endAngle\s*=\s*(-?\d+(?:\.\d+)?)/);
  const revolutionsMatch = params.match(/revolutions\s*=\s*(\d+(?:\.\d+)?)/);
  const shakeAmpMatch = params.match(/shake_amp\s*=\s*(\d+(?:\.\d+)?)/);
  const shakeFreqMatch = params.match(/shake_freq\s*=\s*(\d+(?:\.\d+)?)/);
  if (endAngleMatch) cam.endAngle = parseFloat(endAngleMatch[1]);
  if (revolutionsMatch) cam.revolutions = parseFloat(revolutionsMatch[1]);
  if (shakeAmpMatch) cam.shakeAmp = parseFloat(shakeAmpMatch[1]);
  if (shakeFreqMatch) cam.shakeFreq = parseFloat(shakeFreqMatch[1]);

  // ★ Wave1A·B-P0 修复：配方识别元数据两个键（与 copyOf/lane 同族的节点归属引用）。
  //   recipe=reverse          → cam.recipe     ：机位来自哪个组合配方
  //   convergeId=<nodeId>     → cam.convergeId ：所属汇流组主节点 id
  //   取值域 [\w-]+：recipe id 是 combo-recipes 文件名（下划线+连字符），convergeId 是节点 id
  //   （claimId 可能带 -dN 后缀，见 copyOf/attachTo 同款取值域）。缺省（旧文本无此键）⇒ undefined。
  const recipeMatch = params.match(/recipe\s*=\s*([\w-]+)/);
  const convergeIdMatch = params.match(/convergeId\s*=\s*([\w-]+)/);
  if (recipeMatch) cam.recipe = recipeMatch[1];
  if (convergeIdMatch) cam.convergeId = convergeIdMatch[1];

  // W11 WP12-A：自由镜头节点稳定身份（cid=<cameraNodeId>）。
  //   与动作行 nid= 同先例：机器分配的节点 id 随宏文本往返，导入侧 claimId 认领；
  //   convergeId=/copyOf= 等跨节点引用才有可解析的目标，sidecar/W9 closure 不再因每次导入
  //   重新 genId('c') 而失配。缺省（旧文本无 cid）⇒ undefined ⇒ 导入仍走 genId('c')，零回归。
  const cidMatch = params.match(/cid\s*=\s*([\w-]+)/);
  if (cidMatch) cam.nodeId = cidMatch[1];

  return cam;
}

export function parseActionLine(line) {
  // 格式: 0.5: walk path=-3,15,0;0,15,0 speed=2
  // 或: 2.5: wave dur=2
  // v4新增: intensity=0.8 (动作强度0-2, 默认1), blend=0.3 (过渡时间秒)
  const match = line.match(/^([\d.]+):\s*(\w+)\s*(.*)/);
  if (!match) return null;

  const time = parseFloat(match[1]);
  const type = match[2];
  const params = match[3];

  const action = { time, type };

  const pathMatch = params.match(/path\s*=\s*([-0-9.,;]+)/);
  const speedMatch = params.match(/speed\s*=\s*([\d.]+)/);
  const durMatch = params.match(/dur\s*=\s*([\d.]+)/);
  const targetMatch = params.match(/target\s*=\s*(\w+)/);
  const intensityMatch = params.match(/intensity\s*=\s*([\d.]+)/);
  const blendMatch = params.match(/blend\s*=\s*([\d.]+)/);
  // P11: 解析 blend2d=x,y（2D移动混合坐标）
  // ★ P-blend2d-sign 修复：坐标系是有向的，两轴都能为负（左/后方向）。
  //   旧写法 `([\d.]+)` 不认负号 ⇒ `blend2d=0.2,-0.1` 整个 match 失败、字段被静默丢弃，
  //   而 macroToLanguage:747 是无条件 `blend2d=${x},${y}` 序列化 ⇒ 「写得出、读不回」的单向丢数据。
  //   实测：{x:0.2,y:0.3} 往返 ✓；{x:0.2,y:-0.1} 与 {x:-0.5,y:-0.5} 往返后 LOST。
  //   同文件 posMatch(:453) 早已用 `[-0-9.]+`，本处与之对齐。
  const blend2dMatch = params.match(/blend2d\s*=\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/);
  // 动作级手持物（左右手）：hand_left=sword hand_right=shield（none=空手）
  const handLeftMatch = params.match(/hand_left\s*=\s*(\w+)/);
  const handRightMatch = params.match(/hand_right\s*=\s*(\w+)/);
  // 动作节点稳定标识（供镜头 attachTo 往返重映射）
  const nidMatch = params.match(/nid\s*=\s*([\w-]+)/);
  // 序列组标记（pose 序列展开的首个关键帧携带，与 nid 解耦）：只供镜头 attachTo
  // 往返重映射到「序列代表节点」，不参与依赖编译/时间解析（不进 nodeId）。
  const seqMatch = params.match(/seq\s*=\s*([\w-]+)/);
  // 第86轮：固定动作「发生点」position（x,y,z）
  const posMatch = params.match(/pos\s*=\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)/);
  // 第87轮：预设朝向 facing（弧度，face=0.523...）
  // 注意：face 也是动作类型，但动作类型在 type 位，不会进 params；params 里的 face= 一定是朝向。
  // P1-3：值放宽到 [-\w.]+|[北东南西] 以接受英文/中文方向词（FACING_WORDS 单一真源），数字串仍直通。
  //   face_start=/face_end= 的正则在其前定义、且要求 face 后紧跟 `=`，故长 key 不会被本处误吞。
  const faceMatch = params.match(/face\s*=\s*([-\w.]+|[北东南西])/);
  // 第90轮：移动动作起止双朝向 face_start=/face_end=（必须先匹配长 key，避免 face= 误吞 face_start）
  // P1-3：值同样放宽以接受方向词。
  const faceStartMatch = params.match(/face_start\s*=\s*([-\w.]+|[北东南西])/);
  const faceEndMatch = params.match(/face_end\s*=\s*([-\w.]+|[北东南西])/);
  // 第91轮：一次性移动动作的肢体变体（left/right/neutral）
  const variantMatch = params.match(/variant\s*=\s*(\w+)/);

  if (pathMatch) action.path = pathMatch[1].trim();
  if (speedMatch) action.speed = parseFloat(speedMatch[1]);
  if (durMatch) action.duration = parseFloat(durMatch[1]);
  if (targetMatch) action.target = targetMatch[1];
  if (intensityMatch) action.intensity = parseFloat(intensityMatch[1]);
  if (blendMatch) action.blend = parseFloat(blendMatch[1]);
  if (nidMatch) action.nodeId = nidMatch[1];
  if (seqMatch) action.seqGroup = seqMatch[1];
  if (posMatch) action.position = remapBodyCoord([parseFloat(posMatch[1]), parseFloat(posMatch[2]), parseFloat(posMatch[3])]);
  if (faceMatch) { const v = normalizeFacing(faceMatch[1]); if (v !== null) action.facing = v; }
  // 第90轮：移动动作起止双朝向（face_start=/face_end=）
  if (faceStartMatch) { const v = normalizeFacing(faceStartMatch[1]); if (v !== null) action.startFacing = v; }
  if (faceEndMatch) { const v = normalizeFacing(faceEndMatch[1]); if (v !== null) action.endFacing = v; }
  // 第91轮：一次性移动动作肢体变体（left/right/neutral）
  if (variantMatch) action.variant = variantMatch[1];
  if (blend2dMatch) action.blend2d = { x: parseFloat(blend2dMatch[1]), y: parseFloat(blend2dMatch[2]) };
  if (handLeftMatch || handRightMatch) {
    action.handProps = {
      left: handLeftMatch ? (handLeftMatch[1] === 'none' ? null : (handLeftMatch[1] === 'inherit' ? undefined : handLeftMatch[1])) : undefined,
      right: handRightMatch ? (handRightMatch[1] === 'none' ? null : (handRightMatch[1] === 'inherit' ? undefined : handRightMatch[1])) : undefined,
    };
  }
  
  // P3-pose: 解析 joints={...} 参数（用于character_pose静态姿态的18关节角度）
  // 格式: 0: pose dur=5 joints={"leftLeg":{"x":-1.8,"y":0,"z":0.2},...}
  // L36-B：值改走 balancedJsonObject（括号配平）—— 原贪婪 `(\{[\s\S]*\})` 会把行内
  //   后续的另一个 JSON 键（prop_fly= 等）一起吞进 joints 再 JSON.parse 失败。
  if (type === 'pose') {
    const jointsMatch = params.match(/joints\s*=\s*\{/);
    if (jointsMatch) {
      const v = balancedJsonObject(params, jointsMatch, 'joints');
      if (v) action.joints = v;
    }
    // 第183轮：pose 型过渡时长 transition（秒），与序列化 macroToLanguage 的 transition= 对应。
    const transitionMatch = params.match(/transition\s*=\s*(-?[\d.]+)/);
    if (transitionMatch) action.transition = parseFloat(transitionMatch[1]);
  }

  // L36-B：显式 prop 覆盖键（五键，JSON 值）。
  //   prop_spawn= / prop_pickup= / prop_drop= / prop_fly= / prop_focus=
  //   · 有 propScript 预设的动作（武器四动作）：键值是**部分补丁**，浅合并进预设
  //     对应 act 的步骤（缺省字段保留预设值）；prop_focus= 的 focus:false 显式压制
  //     预设的镜头焦点跟随（cameraFocus）。
  //   · 无预设动作：键值**定义**一个独立道具事件（at 缺省 0）—— 显式自定义轨道。
  //   值必须是 JSON 对象（与 joints= 同先例）；解析失败 console.warn 后丢弃，不静默。
  //   五个 match 必须字面出现：lib/macro-params.mjs 按源码字面机械提取参数清单，
  //   动态构造键名会让 cli-contract.json 漏掉这五个键（口径①见 macro-params.mjs:96）。
  const propSpawnMatch = params.match(/prop_spawn\s*=\s*\{/);
  const propPickupMatch = params.match(/prop_pickup\s*=\s*\{/);
  const propDropMatch = params.match(/prop_drop\s*=\s*\{/);
  const propFlyMatch = params.match(/prop_fly\s*=\s*\{/);
  const propFocusMatch = params.match(/prop_focus\s*=\s*\{/);
  if (propSpawnMatch || propPickupMatch || propDropMatch || propFlyMatch || propFocusMatch) {
    const po = {};
    const put = (name, m) => {
      if (!m) return;
      const v = balancedJsonObject(params, m, 'prop_' + name);
      if (v && typeof v === 'object' && !Array.isArray(v)) po[name] = v;
    };
    put('spawn', propSpawnMatch);
    put('pickup', propPickupMatch);
    put('drop', propDropMatch);
    put('fly', propFlyMatch);
    put('focus', propFocusMatch);
    if (Object.keys(po).length > 0) action.propOverrides = po;
  }

  // 【L36-B 第64轮】prop_extra=[...] —— 恒叠加键（与五键的补丁/声明语义正交）。
  //   五键：有预设=补丁、无预设=声明；prop_extra：**不管有无预设都在既有步骤之外追加**。
  //   值=JSON 数组，元素形状与预设步骤一致（{act, at, key, ...}，act ∈
  //   spawn/pickup/drop/fly/focus/ensure），expandPropSteps 原样消费。
  //   典型场景：throw_light 想额外砸出第二把飞斧（预设的 fly 补丁改不了「再加一把」）、
  //   walk 路上顺手丢下再捡起两件道具（同一动作多条独立轨道）。
  //   非对象元素丢弃并 console.warn（不静默）；全被丢弃则不建 extra 键。
  //   match 必须字面出现：lib/macro-params.mjs 按源码字面机械提取（同五键口径①）。
  const propExtraMatch = params.match(/prop_extra\s*=\s*\[/);
  if (propExtraMatch) {
    const arr = balancedJsonArray(params, propExtraMatch, 'prop_extra');
    if (Array.isArray(arr)) {
      const steps = [];
      for (const it of arr) {
        if (it && typeof it === 'object' && !Array.isArray(it)) steps.push(it);
        else console.warn('[parseActionLine] prop_extra 数组元素必须是对象，已丢弃:', JSON.stringify(it));
      }
      if (steps.length > 0) {
        if (!action.propOverrides) action.propOverrides = {};
        action.propOverrides.extra = steps;
      }
    }
  }

  return action;
}

/**
 * balancedJsonObject(params, match, label) — 从参数串里做**括号配平**的 JSON 对象提取。
 * 返回解析成功的对象；键未出现由调用方判（match 为 null 不进本函数）；
 * 括号不平衡或 JSON 非法 → console.warn（带 label 点名是哪个键）并返回 null（调用方丢弃）。
 * 为什么不用贪婪正则 `(\{[\s\S]*\})`：一行里出现两个 JSON 键时贪婪会吞到行尾最后一个 `}`，
 * 两个键一起坏（joints + prop_fly 同行的实测场景）。
 */
function balancedJsonObject(params, match, label) {
  const start = params.indexOf('{', match.index);
  if (start < 0) return null;
  return balancedBracket(params, start, label);
}

/**
 * balancedJsonArray(params, match, label) — 同上，但提取 `[...]` 数组（prop_extra= 用）。
 */
function balancedJsonArray(params, match, label) {
  const start = params.indexOf('[', match.index);
  if (start < 0) return null;
  return balancedBracket(params, start, label);
}

/**
 * balancedBracket(params, start, label) — 从 start（开括号位置）做括号配平提取。
 * 开括号 { 配 } 、[ 配 ]；字符串内的引号/转义不参与深度计数。
 * 上面两个包装共用本核心——第二份括号逻辑就是第二处会漂移的配平实现。
 */
function balancedBracket(params, start, label) {
  const closeCh = params[start] === '{' ? '}' : params[start] === '[' ? ']' : null;
  if (!closeCh) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < params.length; i++) {
    const ch = params[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      // 深度对所有括号**统一**计数：配平即整体闭合（JSON 值的深度剖面必然归零于终点），
      // 终点闭括号是否与开括号同类由 JSON.parse 兜底（`{a]` 这类错配解析必炸 → warn + null）。
      depth--;
      if (depth === 0) {
        try { return JSON.parse(params.slice(start, i + 1)); }
        catch (e) { console.warn(`[parseActionLine] ${label} JSON解析失败:`, e.message); return null; }
      }
    }
  }
  console.warn(`[parseActionLine] ${label} JSON括号不平衡（截断?）`);
  return null;
}

/**
 * 解析依赖边（跨角色"触发"连线）
 * 格式: from=A@6 to=B@6.5 on=onComplete delay=0.5
 *   from/to 用「角色ID@时间」定位动作节点（如 A@6 = A 角色 time=6 的动作）
 *   on = onStart | onComplete（默认 onComplete）
 *   delay = 秒（默认 0）
 */
function parseDependencyLine(line) {
  const m = line.match(/from\s*=\s*([A-Z])@([\d.]+)\s+to\s*=\s*([A-Z])@([\d.]+)(?:\s+on\s*=\s*(\w+))?(?:\s+delay\s*=\s*([\d.]+))?/i);
  if (!m || m[5] === 'undefined') return null; // WP28：on=undefined 拒收
  return {
    fromChar: m[1].toUpperCase(),
    fromTime: parseFloat(m[2]),
    toChar: m[3].toUpperCase(),
    toTime: parseFloat(m[4]),
    on: m[5] || 'onComplete',
    delay: parseFloat(m[6] || '0'),
  };
}

/**
 * 解析粒子特效动作行（动作级粒子事件，区别于场景级 particles= 环境参数）
 * 格式: 0.5: fire pos=3,15,0 dur=2
 * 或:   1.0: stop id=fx1
 * 支持的粒子类型（对齐 particles.js 的 PARTICLE_TYPES）：fire/smoke/magic/spark/rain/snow
 *   id 可选，缺省自动生成 fx_N；stop 需要 id 或 type 定位要停掉的粒子
 */
function parseEffectLine(line) {
  const m = line.match(/^([\d.]+):\s*(\w+)\s*(.*)/);
  if (!m) return null;
  const time = parseFloat(m[1]);
  const type = m[2];
  const params = m[3] || '';

  const posMatch = params.match(/pos\s*=\s*([-0-9.,]+)/);
  const durMatch = params.match(/dur\s*=\s*([\d.]+)/);
  const idMatch = params.match(/id\s*=\s*(\w+)/);
  const countMatch = params.match(/count\s*=\s*([\d]+)/);
  const sizeMatch = params.match(/size\s*=\s*([\d.]+)/);
  const speedMatch = params.match(/speed\s*=\s*([\d.]+)/);
  const spreadMatch = params.match(/spread\s*=\s*([\d.]+)/);
  const lifeMatch = params.match(/(?:life|lifetime)\s*=\s*([\d.]+)/);
  const gravityMatch = params.match(/gravity\s*=\s*(-?[\d.]+)/);
  const burstMatch = params.match(/burst\s*=\s*([01])/);

  const eff = { time, type };
  if (posMatch) {
    const parts = posMatch[1].split(',').map(Number);
    eff.position = remapBodyCoord([parts[0] || 0, parts[1], parts[2] || 0]);
  }
  if (durMatch) eff.duration = parseFloat(durMatch[1]);
  if (idMatch) eff.id = idMatch[1];
  if (countMatch) eff.count = parseInt(countMatch[1], 10);
  // WP37-02：动作级粒子外观/运动参数（ParticleSystem.create 早已支持覆盖这些配置）
  if (sizeMatch) { const v = parseFloat(sizeMatch[1]); if (Number.isFinite(v) && v > 0) eff.size = v; }
  if (speedMatch) { const v = parseFloat(speedMatch[1]); if (Number.isFinite(v) && v >= 0) eff.speed = v; }
  if (spreadMatch) { const v = parseFloat(spreadMatch[1]); if (Number.isFinite(v) && v >= 0) eff.spread = v; }
  if (lifeMatch) { const v = parseFloat(lifeMatch[1]); if (Number.isFinite(v) && v > 0) eff.life = v; }
  if (gravityMatch) { const v = parseFloat(gravityMatch[1]); if (Number.isFinite(v)) eff.gravity = v; }
  if (burstMatch && burstMatch[1] === '1') eff.burst = true;

  // stop 支持两种写法：`stop id=fx1` 或 `stop fire`（按粒子类型停止）
  if (type === 'stop' && !idMatch) {
    const typeWord = params.trim().split(/\s+/)[0];
    if (typeWord && !typeWord.startsWith('pos=') && !typeWord.startsWith('dur=') && !typeWord.startsWith('count=')) {
      eff.particleType = typeWord;
    }
  }

  return eff;
}

function decodeSubtitleField(value) {
  return String(value ?? '').replace(/\\(.)/gs, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    if (ch === '"' || ch === '\\') return ch;
    return ch;
  });
}

function encodeSubtitleField(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n?/g, '\\n')
    .replace(/\n/g, '\\n');
}

/** 从 s[start] 的引号开始读取一个支持反斜杠转义的字符串；找不到闭合引号时返回 null。 */
function readQuotedSubtitleToken(s, start) {
  if (s[start] !== '"') return null;
  let out = '';
  for (let i = start + 1; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      out += decodeSubtitleField('\\' + s[i + 1]);
      i++;
      continue;
    }
    if (ch === '"') return { value: out, end: i + 1 };
    out += ch;
  }
  return null;
}

export function parseSubtitleLine(line) {
  // 格式1: 3: 英雄 "你好！" dur=2
  // 格式1b: 4:  "没有角色前缀的台词" dur=2（speaker 允许为空，SRT 无角色前缀时会产生）
  // 格式1c: 5: "说话 人" "正文" dur=2（含空白/反斜杠的 speaker 加引号）
  // 正文里的英文双引号、换行、反斜杠必须转义，否则一行宏会被截断或整条丢弃。
  // 格式2: 2.5: 英雄, 你好！, 2
  const timeMatch = line.match(/^([\d.]+):\s*/);
  if (timeMatch) {
    const rest = line.slice(timeMatch[0].length);
    const firstQuote = rest.indexOf('"');
    if (firstQuote >= 0) {
      const first = readQuotedSubtitleToken(rest, firstQuote);
      if (first) {
        const prefix = rest.slice(0, firstQuote).trim().replace(/,\s*$/, '');
        let speaker = prefix;
        let textToken = first;

        // 引号开头且引号后还有第二个引号串：第一个引号串是 speaker。
        // 空 speaker 行只有正文一个引号串，不能把正文误当成 speaker。
        if (!prefix) {
          const afterFirst = rest.slice(first.end);
          const secondQuoteRel = afterFirst.search(/^\s*"/);
          if (secondQuoteRel >= 0) {
            const second = readQuotedSubtitleToken(rest, first.end + secondQuoteRel + afterFirst.slice(secondQuoteRel).indexOf('"'));
            if (second) {
              speaker = first.value;
              textToken = second;
            }
          }
        }

        const tail = rest.slice(textToken.end);
        const durMatch = tail.match(/dur\s*=\s*([\d.]+)/);
        // W11 WP12-A：字幕稳定身份 sid=（与 serializeSubtitleLine 配对；稀疏——旧文本无此键不落 id）。
        const sidMatch = tail.match(/sid\s*=\s*([\w-]+)/);
        // WP39-A2：显示名与角色身份分离。speaker 仍是屏幕显示名（如“伊尼戈”），
        //   speakerId= 显式声明它对应哪条角色轨（如 B）。仅当作者写了对白时才绑定承载卡，
        //   未写 speakerId 的旧字幕行为逐字节不变（仍按 speaker 原文走旧映射）。
        const speakerIdMatch = tail.match(/speakerId\s*=\s*([\w-]+)/);
        const parsed = {
          time: parseFloat(timeMatch[1]),
          speaker,
          text: textToken.value,
          duration: parseFloat(durMatch ? durMatch[1] : '2'),
          durationSource: durMatch ? 'explicit' : 'parser-default',
        };
        if (sidMatch) parsed.id = sidMatch[1];
        if (speakerIdMatch) parsed.speakerId = speakerIdMatch[1];
        return parsed;
      }
    }
  }

  // 尝试逗号分隔格式；speaker/text 均允许为空，text 内普通逗号由末尾时长锚点保留。
  const commaMatch = line.match(/^([\d.]+):\s*(.*?),\s*(.*?),\s*([\d.]+)/);
  if (commaMatch) {
    return {
      time: parseFloat(commaMatch[1]),
      speaker: commaMatch[2].trim(),
      text: commaMatch[3].trim(),
      duration: parseFloat(commaMatch[4]), durationSource: 'explicit'
    };
  }
  return null;
}

/** 序列化单条字幕宏行；CLI 行级 upsert 与整篇导出共用同一出口。 */
export function serializeSubtitleLine(sub) {
  const speaker = sub.speaker == null ? '' : String(sub.speaker);
  const speakerToken = /[\s"\\]/.test(speaker)
    ? `"${encodeSubtitleField(speaker)}"`
    : speaker;
  const duration = Number.isFinite(Number(sub.duration)) ? Number(sub.duration) : 2;
  // W11 WP12-A：字幕节点稳定身份 sid=（与 parseSubtitleLine 配对）。
  //   只在 id 是合法 token（[A-Za-z0-9_-]）时写；缺省/异常 id 不输出 ⇒ 手写字幕与旧文本逐字节不变。
  const sid = (sub.id != null && /^[\w-]+$/.test(String(sub.id))) ? ` sid=${sub.id}` : '';
  // WP39-A2：角色身份稀疏输出；旧字幕无 speakerId 时逐字节不变。
  const speakerId = (sub.speakerId != null && /^[\w-]+$/.test(String(sub.speakerId))) ? ` speakerId=${sub.speakerId}` : '';
  return `${sub.time}: ${speakerToken} "${encodeSubtitleField(sub.text ?? '')}" dur=${duration}${sid}${speakerId}`;
}

/**
 * 将宏数据结构转换为宏语言文本
 */
export function macroToLanguage(macro) {
  const lines = [];

  // 场景
  lines.push('[场景]');
  if (macro.scene) {
    lines.push(`type=${macro.scene.type || 'plains'}`);
    if (macro.scene.studio === true) lines.push('studio=1');
    if (macro.scene.weather) lines.push(`weather=${macro.scene.weather}`);
    if (macro.scene.time || macro.scene.timeOfDay) lines.push(`time=${macro.scene.time || macro.scene.timeOfDay}`);
    if (macro.scene.fog !== undefined) lines.push(`fog=${macro.scene.fog}`);
    if (macro.scene.particles) lines.push(`particles=${macro.scene.particles}`);
    // 尾帧总时长 + 播放倍率（缺省不输出，保持宏文本精简）
    if (macro.scene.duration !== undefined && macro.scene.duration !== null) lines.push(`duration=${macro.scene.duration}`);
    if (macro.scene.rate !== undefined && macro.scene.rate !== null && macro.scene.rate !== 1.0) lines.push(`rate=${macro.scene.rate}`);
  } else {
    lines.push('type=plains');
  }
  lines.push('');

  // 镜头
  lines.push('[镜头]');
  for (const cam of macro.camera) {
    let line = `${cam.time}: ${cam.type}`;
    // 电影取景语义（shot/cut）：序列化景别 + 主体 + 过肩 + 方位角，供 parseMacroLanguage 还原
    if (cam.type === 'shot' || cam.type === 'cut') {
      if (cam.shotType) line += ` shot=${cam.shotType}`;
      if (cam.subject) line += ` subject=${cam.subject}`;
      if (cam.over) line += ` over=${cam.over}`;
      if (cam.azimuth !== undefined && cam.azimuth !== null) line += ` az=${cam.azimuth}`;
      if (cam.distance !== undefined && cam.distance !== null) line += ` dist=${cam.distance}`;
      if (cam.elevation !== undefined && cam.elevation !== null) line += ` elev=${cam.elevation}`;
      if (cam.view) line += ` view=${cam.view}`;
      // 【任务07·P31 新增】发射角本体（相对人物朝向的相对角，弧度）。
      //   此前文本层零支持 ⇒ 存盘必丢、重载彻底消失。
      //   与 az= 并存是**有意**的：launchAz 是语义源（相对角），
      //   az 是它经 resolveLaunchAzimuth 换算出的绝对角快照（供不认 rel 的下游/旧解析器）。
      //   缺省不写（保持与既有 if (cam.xxx) 一致的稀疏风格）。
      if (cam.launchAz !== undefined && cam.launchAz !== null) line += ` launchAz=${cam.launchAz}`;
      if (cam.launchAzEnd !== undefined && cam.launchAzEnd !== null) line += ` launchAzEnd=${cam.launchAzEnd}`;
    }
    // 第100轮：挂载镜头（cut/shot）也可携带 rig —— 声明「首尾机位从哪来」，
    // 不改变 cut 的挂载语义。此前只在 cam.type==='rig' 分支序列化，
    // 导致挂载镜头上的函数镜头 id 在往返中丢失（闸门3 数据链路断点）。
    if ((cam.type === 'shot' || cam.type === 'cut') && cam.rig) line += ` rig=${cam.rig}`;
    // ★ r252·#36：挂载 cut/shot 的 rigParams 此前只在独立 rig 分支序列化 ⇒ 导出即丢、
    //   存盘重载后幅度覆盖消失（编译侧 shot:1553/cut:1589 早已透传，断在序列化）。
    //   encodeRigParams 空对象/全 undefined 返回 '' ⇒ 无幅度镜头输出逐字节不变（零回归）。
    if (cam.type === 'shot' || cam.type === 'cut') {
      const _rpCut = encodeRigParams(cam.rigParams);
      if (_rpCut) line += ` rigParams=${_rpCut}`;
    }
    // 汇流镜头（group/converge）：序列化 group（参与主体）与 subjects；radius 由下方通用位置统一写出
    if (cam.type === 'group' || cam.type === 'converge') {
      if (cam.group) line += ` group=${cam.group}`;
      if (cam.subjects) line += ` subjects=${cam.subjects}`;
      if (cam.subject) line += ` subject=${cam.subject}`;
      // ★ 第51轮：组级半平面。缺省不写 ⇒ 旧工程 group 行逐字节不变。
      if (cam.side) line += ` side=${cam.side}`;
    }
    // 运镜动作（rig）：序列化 rig id
    if (cam.type === 'rig') {
      if (cam.rig) line += ` rig=${cam.rig}`;
      // 【第165轮·任务F02】幅度覆盖参数随 rig 一起落文本 —— 修「存盘重载后幅度丢失」。
      //   encodeRigParams 返回 '' 时（无 rigParams / 空对象 / 全 undefined）整段跳过，
      //   ⇒ 无幅度的镜头产出的文本与改前**逐字节相同**（老项目不会被改写、判据零回归）。
      const _rp = encodeRigParams(cam.rigParams);
      if (_rp) line += ` rigParams=${_rp}`;
      if (cam.subject) line += ` subject=${cam.subject}`;
    }
    // ★ 第232轮·往返保真：运镜轨迹词（move/orbit/follow）—— 与 parseCameraLine 末尾的
    //   `trajectoryMatch` 配对。缺省不写（保持稀疏风格；旧文本无此键 ⇒ 无该字段 ⇒ 输出不变）。
    if ((cam.type === 'move' || cam.type === 'orbit' || cam.type === 'follow') && cam.trajectory) {
      line += ` trajectory=${cam.trajectory}`;
    }
    // 增补三个镜头维度：焦段 lens / 器械 support / 主体关系 relation（全类型通用后缀）
    if (cam.lens) line += ` lens=${cam.lens}`;
    if (cam.support) line += ` support=${cam.support}`;
    if (cam.relation) line += ` relation=${cam.relation}`;
    if (cam.to) line += ` to=${cam.to.join(',')}`;
    if (cam.lookAt) line += ` lookAt=${cam.lookAt.join(',')}`;
    // ★ 第249轮·框架2修复：终点机位三值（az_end/dist_end/elev_end）原仅在 shot/cut 块内输出，
    //   move/首尾机位渐变携带的 distanceEnd/azimuthEnd/elevationEnd 被静默丢弃 ⇒ E2 终点三元组 0/3。
    //   改为全类型通用输出（与 to/lookAt 同级），shot/cut 行为不变（缺省不写的稀疏风格保持）。
    if (cam.azimuthEnd !== undefined && cam.azimuthEnd !== null) line += ` az_end=${cam.azimuthEnd}`;
    if (cam.distanceEnd !== undefined && cam.distanceEnd !== null) line += ` dist_end=${cam.distanceEnd}`;
    if (cam.elevationEnd !== undefined && cam.elevationEnd !== null) line += ` elev_end=${cam.elevationEnd}`;
    if (cam.center) line += ` center=${cam.center.join(',')}`;
    if (cam.radius !== undefined) line += ` radius=${cam.radius}`;
    if (cam.height !== undefined) line += ` height=${cam.height}`;
    if (cam.startAngle !== undefined) line += ` angle=${cam.startAngle}`;
    if (cam.duration !== undefined) line += ` dur=${cam.duration}`;
    // ★ Wave2B·D19/D4：稀疏风格有才写 ⇒ 老工程无此键的宏文本逐字节不变。
    //   endAngle/revolutions 是 orbit 几何量（与 angle= 同级）；
    //   shake_amp/shake_freq 是 support=handheld 的抖动参数（全类型通用后缀）。
    if (cam.endAngle !== undefined && cam.endAngle !== null) line += ` endAngle=${cam.endAngle}`;
    if (cam.revolutions !== undefined && cam.revolutions !== null) line += ` revolutions=${cam.revolutions}`;
    if (cam.shakeAmp !== undefined && cam.shakeAmp !== null) line += ` shake_amp=${cam.shakeAmp}`;
    if (cam.shakeFreq !== undefined && cam.shakeFreq !== null) line += ` shake_freq=${cam.shakeFreq}`;
    if (cam.target) line += ` target=${cam.target}`;
    if (cam.offset) line += ` offset=${cam.offset.join(',')}`;
    if (cam.heightBias !== undefined) line += ` heightBias=${cam.heightBias}`;
    if (cam.easing) line += ` easing=${cam.easing}`;
    // 锚点 anchor：8 类镜头全量编译+执行（第33轮·工单B 补齐 move/follow/orbit/converge）。
    //   - cut/shot：取景锚点（lookAt 与机位高度绑到部位）——macroToTimeline :1663/:1708
    //   - rig：环绕/运镜中心的部位偏移 —— :1772
    //   - follow：每帧看向 target 的部位 —— :1585
    //   - orbit：环绕中心=部位世界位（**需 subject**，缺主语执行层 warn 忽略）—— :1642
    //   - move：终点 lookAt=部位世界位（**需 subject**）—— :1563
    //   - converge/group：仅单角色退化分支消费 —— :1804
    if (cam.anchor) line += ` anchor=${cam.anchor}`;
    // 第104轮 W1：同镜滑动终点，紧随起点；缺省不输出（旧宏逐字节不变）。
    if (cam.anchorEnd) line += ` anchor_end=${cam.anchorEnd}`;
    // ★ 第243轮·组合机位（第246轮 B2 施行）：副本归属与轨位。
    //   稀疏风格：无 copyOf / lane≤0 时整段不输出 ⇒ 老工程宏文本逐字节不变。
    //   配对解析见 parseCameraLine 的 copyOfMatch/laneMatch（D-14：不加 \b）。
    if (cam.copyOf) line += ` copyOf=${cam.copyOf}`;
    if (cam.lane !== undefined && cam.lane !== null && cam.lane > 0) line += ` lane=${cam.lane}`;
    // ★ Wave1A·B-P0 修复：配方识别元数据写出（与 parseCameraLine 末尾的 recipeMatch/convergeIdMatch 配对）。
    //   稀疏风格：有才写 ⇒ 老工程无此键的宏文本逐字节不变；缺省不写保持宏语言精简。
    if (cam.recipe) line += ` recipe=${cam.recipe}`;
    if (cam.convergeId) line += ` convergeId=${cam.convergeId}`;
    // ★ 第51轮·构图两量：追加在行末。缺省时整段不输出 ⇒ 旧工程宏文本逐字节不变。
    if (cam.framex !== undefined && cam.framex !== null) line += ` fx=${cam.framex}`;
    if (cam.fov !== undefined && cam.fov !== null) line += ` fov=${cam.fov}`;
    // 视角附加：attachTo=动作节点ID（镜头挂载到动作，时间/主体随动作同步）
    if (cam.attachTo) line += ` attachTo=${cam.attachTo}`;
    // 第97轮：移动动作标记（仅 true 时输出；执行层据此走首尾机位插值分支）
    if (cam.isMovement) line += ` moves=1`;
    // W11 WP12-A：自由镜头节点稳定身份 cid=（与 parseCameraLine 的 cidMatch 配对）。
    //   稀疏风格：只有 buildMacro 从 cameraTrack 节点拷出 nodeId 的镜头才写；
    //   手写宏/渲染默认夹具（无 nodeId）整段不输出 ⇒ 老文本逐字节不变。
    if (cam.nodeId) line += ` cid=${cam.nodeId}`;
    lines.push(line);
  }
  lines.push('');

  // 人物
  for (let i = 0; i < macro.characters.length; i++) {
    const char = macro.characters[i];
    const label = String.fromCharCode(65 + i);
    lines.push(`[人物${label}]`);
    // visible=false 才显式输出（缺省 true，保持宏语言简洁；隐藏状态往返不丢失）
    const visAttr = (char.visible === false) ? ' visible=false' : '';
    // 【v4 换装落文本】garment= / outfit= 同样走「缺省不写」的稀疏风格：
    //   garment 缺省 none、outfit 缺省无装(2)，二者都不输出 ⇒ 不含换装信息的旧宏
    //   导出后与本改动前**逐字节相同**（老工程不被改写，判据 D1 守这条）。
    const garmentAttr = (char.garment && char.garment !== 'none') ? ` garment=${char.garment}` : '';
    const outfitAttr = (typeof char.outfitState === 'number' && char.outfitState !== 2) ? ` outfit=${char.outfitState}` : '';
    // 【素体三型 · 第36轮】body= 同走「缺省不写」的稀疏风格：auto（原有素体）不输出
    //   ⇒ 不含素体信息的旧宏导出后与本改动前逐字节相同。
    const bodyAttr = (char.body && char.body !== 'auto') ? ` body=${char.body}` : '';
    lines.push(`skin=${char.skin} pos=${char.position.join(',')}${visAttr}${garmentAttr}${outfitAttr}${bodyAttr}`);
    for (const act of char.actions) {
      let line = `${act.time}: ${act.type}`;
      // nodeId：动作节点的稳定标识，供镜头 attachTo / 依赖边往返时重映射（否则导入后挂载镜头变孤儿）
      if (act.nodeId) line += ` nid=${act.nodeId}`;
      // seqGroup：pose 序列展开的「序列组标记」，与 nid 解耦——只供镜头 attachTo 往返重映射到
      // 序列代表节点（首个关键帧），不进入依赖编译/时间解析（关键帧行仍不带 nid，防塌缩）。
      if (act.seqGroup) line += ` seq=${act.seqGroup}`;
      if (act.path) {
        // 路径是嵌套数组 [[x,y,z],[x,y,z]]，需要转为 "x,y,z;x,y,z" 格式
        if (Array.isArray(act.path) && act.path.length > 0 && Array.isArray(act.path[0])) {
          line += ` path=${act.path.map(p => p.join(',')).join(';')}`;
        } else {
          line += ` path=${act.path}`;
        }
      }
      if (act.speed) line += ` speed=${act.speed}`;
      // 任务09·④：duration 是数值字段，0 是合法值，不能用 truthy 判定。
      //   同函数镜头段:608 与特效段:703 已是 `!== undefined` 口径，此处保持一致。
      //   ⚠️ 执行层（cinematic.js）此前是 `action.duration || 默认值` ⇒ 0 会被兜底；
      //   【F09d】已改为 `action.duration ??` 并给除法点加 0 守卫（0=瞬时，见
      //   cinematic.js 的 actionProgress/orbitTurns），现在 0 可全链路直通（详见 F09d-report.md）。
      if (act.duration !== undefined && act.duration !== null) line += ` dur=${act.duration}`;
      if (act.target) line += ` target=${act.target}`;
      // 第86轮：固定动作「发生点」position（数组 [x,y,z] → "x,y,z"）
      if (act.position) line += ` pos=${act.position.join(',')}`;
      // 第87轮：预设朝向 facing（弧度 → 保留小数，往返无损；固定=12向30°，移动=4向90°）
      // 第90轮：移动动作起止双朝向 face_start=/face_end=，固定动作单值 face=
      if (isMovementType(act.type)) {
        if (act.startFacing !== undefined && act.startFacing !== null) line += ` face_start=${act.startFacing}`;
        if (act.endFacing !== undefined && act.endFacing !== null) line += ` face_end=${act.endFacing}`;
      } else if (act.facing !== undefined && act.facing !== null) {
        line += ` face=${act.facing}`;
      }
      // 第91轮：一次性移动动作的变体（variant=left/right/neutral）
      if (act.variant !== undefined && act.variant !== 'neutral') line += ` variant=${act.variant}`;
      if (act.intensity !== undefined && act.intensity !== 1) line += ` intensity=${act.intensity}`;
      if (act.blend !== undefined) line += ` blend=${act.blend}`;
      // P11: 序列化 blend2d 坐标
      if (act.blend2d) line += ` blend2d=${act.blend2d.x},${act.blend2d.y}`;
      // 动作级手持物（左右手）：建模卡「器械·手持物」往返
      // 缺省侧不写=继承上一动作；none=显式空手(覆盖继承)；武器名=显式持有。三态无损。
      if (act.handProps) {
        if (act.handProps.left !== undefined) line += ` hand_left=${act.handProps.left === null ? 'none' : act.handProps.left}`;
        if (act.handProps.right !== undefined) line += ` hand_right=${act.handProps.right === null ? 'none' : act.handProps.right}`;
      }
      // 第183轮：pose 型关节角度 joints（18 关节）与过渡时长 transition（秒）进宏文本往返。
      //   两者仅 pose 型有值（buildMacro :1805/:1844 只在 type==='pose' 时搬运），
      //   act.joints 为对象需 JSON 序列化，与解析器 parseActionLine :431-442 的 JSON.parse 对应。
      if (act.joints) line += ` joints=${JSON.stringify(act.joints)}`;
      if (act.transition !== undefined && act.transition !== null) line += ` transition=${act.transition}`;
      // 【L36-B】显式 prop 覆盖键（五键 + extra，JSON 值）往返。
      //   只在覆盖/声明发生时写键（缺省零冗余——没写 prop_fly 的行重导出不凭空长键）；
      //   键序固定 spawn/pickup/drop/fly/focus，extra 收尾（与解析无关，稳定 diff）。
      //   JSON.stringify 紧凑无换行 ⇒ 单行安全；解析侧括号配平（对象 balancedJsonObject、
      //   数组 balancedJsonArray）。
      if (act.propOverrides) {
        for (const pname of ['spawn', 'pickup', 'drop', 'fly', 'focus']) {
          if (act.propOverrides[pname]) line += ` prop_${pname}=${JSON.stringify(act.propOverrides[pname])}`;
        }
        // 【L36-B 第64轮】prop_extra=[...]：恒叠加步骤数组，原样序列化（元素顺序即追加序）。
        if (Array.isArray(act.propOverrides.extra) && act.propOverrides.extra.length) {
          line += ` prop_extra=${JSON.stringify(act.propOverrides.extra)}`;
        }
      }
      lines.push(line);
    }
    lines.push('');
  }

  // 字幕
  if (macro.subtitles && macro.subtitles.length > 0) {
    lines.push('[字幕]');
    for (const sub of macro.subtitles) {
      lines.push(serializeSubtitleLine(sub));
    }
    lines.push('');
  }

  // 依赖（跨角色"触发"连线）
  if (macro.dependencies && macro.dependencies.length > 0) {
    lines.push('[依赖]');
    for (const dep of macro.dependencies) {
      if (!dep || dep.on === 'undefined') continue;
      const fc = dep.fromChar || 'A', tc = dep.toChar || 'B';
      const ft = dep.fromTime !== undefined ? dep.fromTime : 0, tt = dep.toTime !== undefined ? dep.toTime : 0;
      const delay = Number.isFinite(Number(dep.delay)) && Number(dep.delay) >= 0 ? Number(dep.delay) : 0;
      lines.push(`from=${fc}@${ft} to=${tc}@${tt} on=${dep.on || 'onStart'} delay=${delay}`);
    }
    lines.push('');
  }

  // 特效（动作级粒子事件）
  if (macro.effects && macro.effects.length > 0) {
    lines.push('[特效]');
    for (const eff of macro.effects) {
      let line = `${eff.time}: ${eff.type}`;
      if (eff.particleType) line += ` ${eff.particleType}`;
      if (eff.position) line += ` pos=${eff.position.join(',')}`;
      if (eff.duration !== undefined) line += ` dur=${eff.duration}`;
      if (eff.id) line += ` id=${eff.id}`;
      if (eff.count !== undefined) line += ` count=${eff.count}`;
      if (eff.size !== undefined) line += ` size=${eff.size}`;
      if (eff.speed !== undefined) line += ` speed=${eff.speed}`;
      if (eff.spread !== undefined) line += ` spread=${eff.spread}`;
      if (eff.life !== undefined) line += ` life=${eff.life}`;
      if (eff.gravity !== undefined) line += ` gravity=${eff.gravity}`;
      if (eff.burst) line += ` burst=1`;
      lines.push(line);
    }
    lines.push('');
  }

  return lines.join('\n');
}

// ============================================================
// 预设宏库
// ============================================================

export const MACRO_LIBRARY = {};

// 旧 basic/cinematic 预设宏已退役并归档到 过期/旧预设冗余-20261228/legacy-macro-library.mjs
// （greeting/conversation/celebration 与 FIGHT_25/30/35 不再在此定义或注册）。

// Fight presets are defined below and merged into MACRO_LIBRARY at the end of this file

// ============================================================
// 打斗序列预设（25/30/35动作）
// 编排原则：
// 1. 角色从两侧走向战斗位置，保持2格间距（A在x=-1，B在x=1）
// 2. 面向对手（face动作）
// 3. 交替攻防：A攻击→B受击/闪避→B攻击→A受击/闪避
// 4. 镜头近距离拍摄（8-12格），关键时刻切换角度
// 5. 节奏：快速连击0.5s间隔，组合间1-2s喘息
// ============================================================

/**
 * 25动作打斗序列 — 激战序章
 * 节奏：入场→试探→交锋→中段→收尾
 */
// ===== 场景预设（20261228 去版权化重命名）：12 个原创场景，宏语言数据未改 =====
// 数据源：js/presets/scenes/*.mjs；旧 basic/cinematic/fight-* 已归档至 过期/旧预设冗余-20261228/
// 此处仅做 re-export 与 MACRO_LIBRARY 注册桥接

export { cliffDuel25 as CLIFF_DUEL_25, arenaFinale30 as ARENA_FINALE_30, corridorAmbush35 as CORRIDOR_AMBUSH_35, hallSpar30 as HALL_SPAR_30, duskPressure30 as DUSK_PRESSURE_30, snowRidge40 as SNOW_RIDGE_40 };
export { dimStorehouse38 as DIM_STOREHOUSE_38, mudTrial36 as MUD_TRIAL_36, snowPlatform35 as SNOW_PLATFORM_35, rainGrove45 as RAIN_GROVE_45, rainDuel40 as RAIN_DUEL_40, rainLane35 as RAIN_LANE_35 };

// 注册到 MACRO_LIBRARY（主页保留的 12 个原创场景预设）
MACRO_LIBRARY.cliff_duel_25 = cliffDuel25;
MACRO_LIBRARY.arena_finale_30 = arenaFinale30;
MACRO_LIBRARY.hall_spar_30 = hallSpar30;
MACRO_LIBRARY.dusk_pressure_30 = duskPressure30;
MACRO_LIBRARY.dim_storehouse_38 = dimStorehouse38;
MACRO_LIBRARY.rain_lane_35 = rainLane35;
MACRO_LIBRARY.corridor_ambush_35 = corridorAmbush35;
MACRO_LIBRARY.snow_ridge_40 = snowRidge40;
MACRO_LIBRARY.mud_trial_36 = mudTrial36;
MACRO_LIBRARY.snow_platform_35 = snowPlatform35;
MACRO_LIBRARY.rain_grove_45 = rainGrove45;
MACRO_LIBRARY.rain_duel_40 = rainDuel40;

// ============================================================
// 宏执行器
// ============================================================

/**
 * expandPropSteps(steps, act, char, events) — propScript 步骤 → prop_* 时间线事件
 * （L36-B 从 macroToTimeline 武器分支提炼成唯一展开出口；预设合并分支与
 *   显式自定义轨道分支都走本函数，杜绝第二份展开逻辑漂移）。
 *
 * 步骤字段（预设源 node-registry propScript / 覆盖键 prop_*）：
 *   at        — 相对动作起点的偏移秒（缺省 0）
 *   act       — spawn / pickup / drop / fly / focus / ensure
 *   key       — 道具键；`_` 开头 = 按角色前缀化（'_'+charId+key），两人对掷不冲突
 *   side      — 手侧（ensure/drop/pickup，缺省 right）
 *   propId    — 道具型号（spawn/ensure，缺省 sword）
 *   anchor    — spawn 出生锚点 {ref,off}（执行层 _resolvePropAnchor 播放时解析）
 *   to        — fly 终点锚点 {ref,off}
 *   duration/spin/resolve — fly 轨道参数
 *   focusOffset — fly 伴随镜头焦点的偏移（prop_focus.offset）
 *   cameraFocus/focusRelease — fly 伴随镜头焦点的开/放
 *
 * focus 步骤（仅自定义轨道）：独立 prop_focus 事件（key 必填，offset 可选）；
 *   release:true 且 duration 为有限数 → 终点再发 prop_focus_release。
 */
function expandPropSteps(steps, act, char, events, timingOwner = null) {
  // WP12-H：带 timingOwner（仅武器预设分支）时给每个道具事件挂 runtime-only 的 propTiming，
  // 指向所属动作事件在 events 中的下标，并区分两类时间：
  //   · offset — 与身体源相位同源的释放/施加时刻（at = 作者偏移秒）
  //   · follow — 跟随某个 offset 锚点之后再加墙钟增量（如 prop_focus_release = fly 起跟 + fly 时长）
  // 宏展开本身仍写「动作起点 + 作者偏移秒」的绝对时间（静态产物、零漂移）；宿主 side 播放前
  // 按所属动作节点的播放时间映射（runtime 编译）把这些事件重编译到当前窗口（见 js/prop-timing-compile.mjs）。
  const ownerIndex = timingOwner && timingOwner.ownerIndex != null ? timingOwner.ownerIndex : null;
  const markOffset = (ev, at) => (ownerIndex == null ? ev : Object.assign(ev, { propTiming: { ownerIndex, kind: 'offset', at } }));
  const markFollow = (ev, at, delta) => (ownerIndex == null ? ev : Object.assign(ev, {
    propTiming: { ownerIndex, kind: 'follow', at, delta: Number.isFinite(delta) ? delta : 0 },
  }));
  for (const step of steps) {
    const atRaw = Number.isFinite(step.at) ? step.at : 0;
    const t2 = act.time + atRaw;
    const key = (typeof step.key === 'string' && step.key.startsWith('_'))
      ? '_' + char.id + step.key : (step.key || null);
    if (step.act === 'ensure') {
      events.push(markOffset({ time: t2, action: { type: 'prop_ensure', id: char.id, side: step.side || 'right', propId: step.propId || 'sword' } }, atRaw));
    } else if (step.act === 'drop') {
      // 第68轮扩口②：off = 保高释放（相对腕部世界位的偏移），缺省贴地不变
      events.push(markOffset({ time: t2, action: { type: 'prop_drop', id: char.id, side: step.side || 'right', key, off: step.off || null } }, atRaw));
    } else if (step.act === 'spawn') {
      events.push(markOffset({ time: t2, action: { type: 'prop_spawn', id: char.id, target: act.target || null, propId: step.propId || 'sword', key, anchor: step.anchor || null } }, atRaw));
    } else if (step.act === 'pickup') {
      // key 缺省 = 执行层抓距角色最近的世界道具（不指定不空手）
      events.push(markOffset({ time: t2, action: { type: 'prop_pickup', id: char.id, side: step.side || 'right', key } }, atRaw));
    } else if (step.act === 'fly') {
      // 【第72轮·H6】透传 ease/arc/spinAxis 三字段（预设数据，node-registry 单一真值源）
      events.push(markOffset({ time: t2, action: { type: 'prop_fly', id: char.id, target: act.target || null, key, toAnchor: step.to || null, duration: step.duration, spin: step.spin, resolve: step.resolve, ease: step.ease, arc: step.arc, spinAxis: step.spinAxis } }, atRaw));
      // 【第62轮·L36-A】镜头焦点跟随飞行武器：
      //   cameraFocus=true → 同刻发射 prop_focus（镜头 follow 道具 mesh，每帧读 mesh.position，
      //   与 _updateWorldProps 的轨道推进天然同步——同一份位置数据，没有第二条轨道）；
      //   focusRelease=true → 飞行终点发射 prop_focus_release（followTarget=null，
      //   cut-player._animate 的 driven 判定翻 false，镜头交还常规通道，执行器不硬造机位）。
      //   两字段都是预设数据（node-registry 单一真值源），编辑态/导入重展开同源自带。
      //   L36-B：这两字段可被宏行 prop_focus= 覆盖（merge 分支已并入 step）。
      if (step.cameraFocus) {
        events.push(markOffset({ time: t2, action: { type: 'prop_focus', id: char.id, key,
          offset: Array.isArray(step.focusOffset) && step.focusOffset.length >= 3 ? step.focusOffset : [5, 3, 5] } }, atRaw));
      }
      if (step.cameraFocus && step.focusRelease) {
        const flyDelta = Number.isFinite(step.duration) ? step.duration : 0.6;
        events.push(markFollow({ time: t2 + flyDelta,
          action: { type: 'prop_focus_release', id: char.id, key } }, atRaw, flyDelta));
      }
    } else if (step.act === 'focus') {
      // 【L36-B】独立焦点步骤（自定义轨道）：对一件已存在的世界道具开镜头焦点。
      //   与 prop_focus_release 的成对关系同 R25 纪律：开跟与放手写在同一条件式两支。
      if (!key) { console.warn('[macroToTimeline] prop_focus 覆盖缺少 key（自定义轨道必须指定要跟的道具键）'); continue; }
      events.push(markOffset({ time: t2, action: { type: 'prop_focus', id: char.id, key,
        offset: Array.isArray(step.offset) && step.offset.length >= 3 ? step.offset : [5, 3, 5] } }, atRaw));
      if (step.release && Number.isFinite(step.duration)) {
        events.push(markFollow({ time: t2 + step.duration,
          action: { type: 'prop_focus_release', id: char.id, key } }, atRaw, step.duration));
      }
    }
  }
}

/**
 * WP32：武器动作预设道具展开（正交复用）。
 * 位移分支与武器分支共用同一份 propScript / propOverrides 展开逻辑 ——
 * 移动防守（retreat_dodge/roll_out/dodge_weapon）同时具备 movement 与 weapon 元数据，
 * 必须产出「一个带 path 的角色位移事件 + 照常展开的 prop_* 道具事件」，不能因 if/else-if 互斥丢武器轨迹。
 * @param {object} act - 宏动作（含 time/target/propOverrides）
 * @param {object} char - 角色（含 id）
 * @param {Array} events - 输出事件数组
 * @param {object} meta - node-registry 动作元数据
 * @param {number} propOwnerIndex - 所属角色事件在 events 中的下标（propTiming.ownerIndex）
 */
function expandWeaponPresetProps(act, char, events, meta, propOwnerIndex) {
  if (!meta || !Array.isArray(meta.propScript)) return;
  // L36-B：预设步骤先按 act.propOverrides 打补丁再展开。
  //   · ov[step.act]（spawn/pickup/drop/fly）：部分补丁浅合并，patch 字段胜出，
  //     act 名不可被改写（覆盖的是步骤参数，不是步骤种类）。
  //   · ov.focus：合并进 fly 步骤的镜头焦点三字段（cameraFocus/focusOffset/
  //     focusRelease）；focus:false 显式压制预设焦点跟随。
  let steps = meta.propScript;
  if (act.propOverrides) {
    const ov = act.propOverrides;
    steps = meta.propScript.map(step => {
      let s = step;
      const patch = ov[step.act];
      if (patch) s = { ...step, ...patch, act: step.act };
      if (step.act === 'fly' && ov.focus) {
        s = { ...s };
        if (ov.focus.focus !== undefined) s.cameraFocus = !!ov.focus.focus;
        if (Array.isArray(ov.focus.offset)) s.focusOffset = ov.focus.offset;
        if (ov.focus.release !== undefined) s.focusRelease = !!ov.focus.release;
      }
      return s;
    });
    // 【L36-B 第64轮】ov.extra：恒叠加——预设步骤（含补丁）之外追加整批自定义步骤。
    //   与五键的「补丁」语义正交：五键改既有步骤的参数，extra 加新步骤。
    //   map 已产新数组，push 安全（meta.propScript 是注册表共享数据，绝不可原地改）；
    //   元素浅拷贝一份，防调用方后续原地改预设外的共享引用。
    if (Array.isArray(ov.extra) && ov.extra.length) {
      steps.push(...ov.extra.map(s => ({ ...s })));
    }
  }
  expandPropSteps(steps, act, char, events, { ownerIndex: propOwnerIndex });
}

/**
 * 将宏转换为时间线事件
 */
export function macroToTimeline(macro) {
  const events = [];

  // 1. 开场淡入
  if (!(macro.camera || []).some(c => c.type === 'fade_in')) events.push({ time: 0, action: { type: 'fade_in', duration: 1 } }); // ★ 第275轮·S4：用户在 [镜头] 写了任何 fade_in 行即不自动补（存在性去重，与 translation-agent.js:1533 hasFadeIn 补默认同口径）；用户行经下方 fade 分支编译，由 cinematic.js:2327 case 'fade_in' 消费

  // 2. 场景生成
  if (macro.scene) {
    events.push({
      time: 0.1,
      action: {
        type: 'generate_scene',
        sceneType: macro.scene.type || 'plains'
      }
    });
  }

  // 3. 镜头
  if (macro.camera && macro.camera.length > 0) {
    for (let camIdx = 0; camIdx < macro.camera.length; camIdx++) {
      const cam = macro.camera[camIdx];
      // ★ r253·S2：cut/shot/rig 上带 target= 是「键用错」——契约唯一对准角色键是 subject
      //   （9-宏语言完整语法规范.md §4.2/§4.3；target 专属 follow 的跟随目标）。
      //   下方三个分支都只读 cam.subject，target 在此处起即被静默丢弃。
      //   【为什么 warn 而不重映射】执行层不做「猜意图」的键改写：一旦编译层把 target
      //     当 subject 兜底，主体键就从「契约唯一」退化成「两键通用」，与对照表登记的
      //   「主体键不归一」缺陷同向而行，且用户文本里的错键永远得不到纠正。
      //   API 路径的确定性修复在 macro-ir.js 的 normalizeMacroIR 规则5b（重映射+notes）。
      // 【零回归】无 target 的镜头（全部正常工程）不进本分支，行为逐位不变。
      if (cam.target != null && cam.target !== '' && cam.type !== 'follow') {
        console.warn(
          `[macroToTimeline] 镜头 @${cam.time}s type=${cam.type} 带 target=${cam.target} 已被忽略：` +
          `target= 只允许出现在 follow 类型镜头；对准角色请改用 subject=（缺省 center=A/B 中点）。`);
      }
      if (cam.type === 'move') {
        // ★ 第33轮·工单B：move 事件携带 subject/anchor。
        //   语义：move 是绝对世界位移，anchor 必须有主语才有意义 ——
        //   `move subject=A anchor=head to=…` ⇒ 终点 lookAt = A 头部世界位
        //   （执行时一次性解析，见 cinematic.js case 'camera_move'）。
        //   缺 subject 时 anchor 无主：执行层 warn 后忽略（不猜 A）。
        //   【零回归】两者缺省 null ⇒ 事件键集多两键，值恒 null，
        //   执行分支读到 null 走原 lookAt 兜底（[0, bodyY, 0]），逐位不变。
        events.push({
          time: cam.time,
          action: {
            type: 'camera_move',
            to: cam.to,
            lookAt: cam.lookAt,
            subject: cam.subject || null,
            anchor: cam.anchor || null,
            duration: cam.duration ?? 2,
            // 增补维度（全类型通用）
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数（runtime _applySupport handheld 分支消费）
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
          }
        });
      } else if (cam.type === 'follow') {
        // ★ 第33轮·工单B：follow 事件携带 anchor。
        //   语义：跟随目标 target 的指定部位 —— 每帧 lookAt = 目标锚点世界位
        //   （见 cinematic.js follow 分支 + CameraController.follow 第 4 参）。
        //   target 缺省时 anchor 无主：执行层忽略。零回归同上。
        events.push({
          time: cam.time,
          action: {
            type: 'camera_follow',
            target: cam.target,
            offset: cam.offset,
            anchor: cam.anchor || null,
            duration: cam.duration ?? 3,
            // 增补维度（全类型通用）
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // Wave6 补：follow 事件此前缺 shakeAmp/shakeFreq 透传（orbit/move/shot/cut 均有）
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
          }
        });
      } else if (cam.type === 'orbit') {
        // 支持 center/radius/height/startAngle 格式（FIGHT_25/30 使用）
        // 也支持 to/offset 格式（FIGHT_35 使用）
        // height 始终是绝对世界Y坐标（相机所在高度）
        const center = remapLookAtCoord(cam.center || cam.to || [0, LEGACY_GROUND_Y, 0]);
        // 任务09·③：radius=0 是合法值（相机贴在环心），不能被 `|| 20` 吞掉，也不能因
        // 0 falsy 而误入下面的 offset 反算。原写法 `cam.radius || 20` + `!cam.radius`
        // 会把用户显式设的 0 先兜底成 20、再跳过反算 ⇒ 用户设的 0 完全无效。
        // ★优先级：显式 radius 优先于 offset。offset 只是 radius/height/startAngle 的
        //   另一套等价写法（FIGHT_35 用 offset，FIGHT_25/30 用 radius），二者语义重叠；
        //   用户显式写了 radius 就以它为准（哪怕是 0），offset 仅在 radius 缺省时兜底反算。
        //   这样 radius=0+offset 的矛盾组合有确定语义（offset 被忽略），而非被静默改写。
        const radiusGiven = cam.radius !== undefined && cam.radius !== null;
        let radius = radiusGiven ? cam.radius : 20;
        // ★ r252·#48：height 是绝对世界Y，height=0（贴地）是合法显式值，旧 `cam.height || 20`
        //   把 0 吞成 20 ⇒ 用户显式贴地无效；与 radius 同口径：显式给值（含0）优先，缺省才兜底20。
        const heightGiven = cam.height !== undefined && cam.height !== null;
        let height = heightGiven ? cam.height : 20;
        let startAngle = cam.startAngle || 0;
        if (cam.offset && !radiusGiven) {
          // offset 是 [x, y, z] 相对偏移格式
          if (cam.offset.length >= 3) {
            radius = Math.sqrt(cam.offset[0] * cam.offset[0] + cam.offset[2] * cam.offset[2]);
            height = center[1] + cam.offset[1];  // 转换为绝对Y坐标
            startAngle = Math.atan2(cam.offset[2], cam.offset[0]);
          }
        }
        events.push({
          time: cam.time,
          action: {
            type: 'camera_orbit',
            center: center,
            radius: radius,
            height: height,
            duration: cam.duration ?? 5,
            startAngle: startAngle,
            // ★ Wave2B·D19：有限角度 sweep（runtime orbit 插值器消费）。
            //   都为 null ⇒ runtime 走原无限匀速转（向后兼容）。
            endAngle: cam.endAngle ?? null,
            revolutions: cam.revolutions ?? null,
            // ★ 第33轮·工单B：orbit 事件携带 subject/anchor。
            //   语义：`orbit subject=A anchor=head …` ⇒ 每帧环绕中心 = A 头部世界位
            //   （圆心用 x/z，看向用 y；人物移动时中心跟着走，见 cinematic.js orbit 分支）。
            //   center= 与 anchor 并存时 anchor 优先（锚点是「环绕谁」的更具体表达）；
            //   缺 subject 时 anchor 无主：执行层 warn 后忽略。零回归：null 走原 center。
            subject: cam.subject || null,
            anchor: cam.anchor || null,
            // 增补维度（全类型通用）
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数（runtime _applySupport handheld 分支消费）
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
          }
        });
      } else if (cam.type === 'shot') {
        // 电影取景语义：景别(shotType) + 主体(subject) + 过肩(over)，引擎按主体实时位置取景
        events.push({
          time: cam.time,
          action: {
            type: 'camera_setup',
            shotType: cam.shotType || DEFAULT_SHOT_TYPE,
            subject: cam.subject || 'center',
            over: cam.over || null,
            azimuth: cam.azimuth ?? null,
            viewAngle: cam.view || null,
            anchor: cam.anchor || null,
            // 第104轮 W1：同镜滑动终点（仅 cut/shot 编译携带；缺省显式 null）。
            anchorEnd: cam.anchorEnd ?? null,
            // 增补维度：焦段 → FOV；器械 → 运动质感；主体关系 → 取景策略
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
            duration: cam.duration ?? 1.2,
            // 距离/俯仰显式覆盖（建模卡「定人物挪相机」落盘的自由机位）
            distance: cam.distance ?? null,
            elevation: cam.elevation ?? null,
            // ★ 第51轮·构图两量（camera_setup / camera_cut 同键集）
            framex: cam.framex ?? null,
            fov: cam.fov ?? null,
            // 第94轮：终点机位三值（移动动作首尾双机位，编译携带供执行层插值）
            azimuthEnd: cam.azimuthEnd ?? null,
            distanceEnd: cam.distanceEnd ?? null,
            elevationEnd: cam.elevationEnd ?? null,
            // 第97轮：主体是移动动作 → 执行层走「首尾机位插值」而非静态机位
            isMovement: cam.isMovement === true,
            // 第100轮：rig（函数镜头 id）—— 挂载镜头可携带函数镜头，首尾机位来自 s=0/s=1 采样。
            rig: cam.rig || null,
            // 【第113轮·修复】rigParams 透传——运镜幅度覆盖参数必须随 shot 事件抵达执行层，
            //   否则「移动动作 + rig + 幅度滑杆」时执行层 resolveOrbitalEndpoints 读不到幅度
            //   ⇒ 右侧/小地图变、主画面不变 =「画的≠播的」。与 camera_rig 分支对齐。
            rigParams: cam.rigParams || null,
          }
        });
      } else if (cam.type === 'cut') {
        // 硬切取景：立即切换到指定景别/主体，不做平滑过渡
        events.push({
          time: cam.time,
          action: {
            type: 'camera_cut',
            // WP20-7b：把宏里稳定 nodeId 带进执行事件，供执行层按运行时 cameraTrack 回查
            // coverage 切镜归属（此前只有 copyOf，cinematic 会误判成汇流副本失效）。
            nodeId: cam.nodeId || null,
            // 1-1（第247轮 B7）：把「这一刀是谁切的」送进事件。
            //   仅副本有值；普通 cut 显式写 null（**不是缺键**）——执行层靠「键存在且为 null」
            //   把身份清空，缺键会让 seek 回放残留上一刀的身份（界面显示错的层号）。
            copyOf: cam.copyOf || null,
            lane: (cam.lane === undefined || cam.lane === null) ? null : cam.lane,
            shotType: cam.shotType || DEFAULT_SHOT_TYPE,
            subject: cam.subject || 'center',
            over: cam.over || null,
            azimuth: cam.azimuth ?? null,
            viewAngle: cam.view || null,
            anchor: cam.anchor || null,
            // 第104轮 W1：同镜滑动终点（与 camera_setup 同键集；缺省显式 null）。
            anchorEnd: cam.anchorEnd ?? null,
            // 增补维度（同上）
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
            // 距离/俯仰显式覆盖（建模卡「定人物挪相机」落盘的自由机位）
            distance: cam.distance ?? null,
            elevation: cam.elevation ?? null,
            // ★ 第51轮·构图两量（camera_setup / camera_cut 同键集）
            framex: cam.framex ?? null,
            fov: cam.fov ?? null,
            // 第94轮：终点机位三值（移动动作首尾双机位，编译携带供执行层插值）
            azimuthEnd: cam.azimuthEnd ?? null,
            distanceEnd: cam.distanceEnd ?? null,
            elevationEnd: cam.elevationEnd ?? null,
            // 第97轮：主体是移动动作 → 执行层走「首尾机位插值」而非静态硬切
            isMovement: cam.isMovement === true,
            // 第97轮：镜头过渡时长（buildMacro 按人物移动实际时长算好）。
            // 缺省 1.2 —— 与既有 camera duration 缺省一致（非移动动作行为不变）。
            duration: cam.duration ?? 1.2,
            // 第100轮：rig（函数镜头 id）—— 闸门3 闭环。声明首帧/尾帧机位来自
            // 该函数镜头的 s=0 / s=1 瞬时采样点，缺省 null → 纯首尾固定机位（既有行为不变）。
            rig: cam.rig || null,
            // 【第113轮·修复】rigParams 透传——与 shot 分支同理，移动动作挂载镜头带 rig 时
            //   幅度覆盖参数必须抵达执行层 orbitalFollow 的 spec，否则三方不同源。
            rigParams: cam.rigParams || null,
          }
        });
      } else if (cam.type === 'rig') {
        // 运镜动作（独立拍摄手法线）：rig id → CameraController 已有执行器
        // 【第109轮·whip_pan 阶段B】甩摇转场：向前看（lookahead）下一镜头，把其「主体符号」
        //   存为 whipToSubject —— 执行层据此在**运行时**解析下一镜头主体的实时位置，
        //   反解甩动终点朝向（orientWhipToDeg 的 {lookAt} 形式），使「甩出去」与「接下一镜头」
        //   成为同一连续动作（甩动终点精确命中下一镜头要拍的主体朝向）。
        //   为什么存「符号」而非「坐标」：macroToTimeline 是纯编译函数，无角色实时位置，
        //   主体世界坐标须待 spawn 后由执行层 _subjectPosition 解析 —— 编译期只能存符号。
        let whipToSubject = null;
        if (cam.rig === 'whip_pan') {
          // 向前看：时间上紧随其后的镜头（cut/shot/rig/move/orbit/follow/group/converge），
          //   取其「主体」作为甩动终点朝向的目标。
          //   subject 覆盖：cut/shot/rig 用 subject，follow 用 target，group/converge 用 group 或首个 subjects。
          for (let k = camIdx + 1; k < macro.camera.length; k++) {
            const nxt = macro.camera[k];
            if (nxt.type === 'cut' || nxt.type === 'shot' || nxt.type === 'rig' ||
                nxt.type === 'move' || nxt.type === 'orbit' || nxt.type === 'follow' ||
                nxt.type === 'group' || nxt.type === 'converge') {
              whipToSubject = nxt.subject || nxt.target ||
                nxt.group || (Array.isArray(nxt.subjects) ? nxt.subjects[0] : null) || null;
              break;
            }
          }
        }
        events.push({
          time: cam.time,
          action: {
            type: 'camera_rig',
            rig: cam.rig || null,
            subject: cam.subject || 'center',
            // ★ r252·#31：独立 rig 事件此前不透传 anchor ⇒ 执行层 camera_rig 分支
            //   （cinematic.js:2077/2111）读不到锚点，环绕中心恒为 full/主体中心，绕头/手失效。
            //   缺省 null ⇒ 与改前行为逐位一致（无锚点回退 full）。
            anchor: cam.anchor || null,
            duration: cam.duration ?? 2,
            // 【第107轮·遗留一】运镜幅度覆盖参数（UI 幅度滑杆写入）。
            //   必须在此透传，否则 camera_rig 事件丢失覆盖参数 ⇒ 执行层读到 undefined，
            //   用户拖了滑杆却「主画面不变 = 假支持」。缺省 null ⇒ 与第106轮行为一致。
            rigParams: cam.rigParams || null,
            // 【第109轮·whip_pan 阶段B】甩摇终点朝向的「下一镜头主体符号」。
            //   null ⇒ 无下一镜头（whip_pan 在末尾）→ 退回固定 135°（与第103轮行为一致）。
            whipToSubject: whipToSubject,
            // 增补维度（全类型通用）：焦段/器械/主体关系同样适用于运镜
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
          }
        });
      } else if (cam.type === 'group' || cam.type === 'converge') {
        // 汇流镜头：多人物进入汇流半径 → 区域全景特写（群体包围盒取景）
        events.push({
          time: cam.time,
          action: {
            type: 'camera_converge',
            group: cam.group || null,
            subjects: cam.subjects || null,
            radius: resolveConvergeRadius(cam),   // 【FA-03】缺省半径单源（原内联 `!== undefined ? : 8`；null 也归「未设」→8）
            subject: cam.subject || null,
            // ★ 第33轮·工单B：converge 事件携带 anchor。
            //   语义：仅单角色退化分支消费（resolveShotPose 现有锚点通道，对准
            //   subject 的指定部位）；群体包围盒分支不消费（多人无单一锚点语义，
            //   见 cinematic.js case 'camera_converge' 注释）。零回归：null 不进分支。
            anchor: cam.anchor || null,
            heightBias: cam.heightBias !== undefined ? cam.heightBias : 0,
            duration: cam.duration ?? 1.5,
            easing: cam.easing || 'easeInOutCubic',
            // 增补维度（全类型通用）
            lens: cam.lens || null,
            support: cam.support || null,
            relation: cam.relation || null,
            // ★ Wave2B·D4：handheld 抖动参数
            shakeAmp: cam.shakeAmp ?? null,
            shakeFreq: cam.shakeFreq ?? null,
          }
        });
      } else if (cam.type === 'fade_in' || cam.type === 'fade_out') {
        // ★ 第275轮·S4 修复：fade_in/fade_out 是 timeline 转场事件而非镜头 node type——
        //   lintMacro（cli-core.mjs:90-93）明文豁免于「8 镜头 type」检查、cinematic.js:2327/2336
        //   有 case 且只读 action.duration；但此前八个 camera_* 分支之后没有 else 分支 ⇒
        //   用户/转译层写在 [镜头] 区块的 fade 行（parseCameraLine:265-272 照收
        //   {time, type, duration}）进 macro.camera 后被静默丢弃 = lint 放行、播放无效果、
        //   零提示的幽灵节点（第236轮审计 S4）。
        //   修法 = 补编译分支（零新数学：duration 缺省 1，与上方自动补的 duration:1 一致）；
        //   自动补（L1461/L2028）同步改存在性去重，避免与用户行重复淡入/淡出。
        events.push({
          time: cam.time,
          action: {
            type: cam.type,
            duration: (cam.duration !== undefined && cam.duration !== null) ? cam.duration : 1,
          }
        });
      }
    }
  }

  // 4. 角色生成和动作
  for (const char of macro.characters) {
    // 【P0 修复】空轨（actions 为空）不 spawn、不显名。
    //   原缺陷：buildMacro 遍历全部 tracks，空 nodes 的轨也构造 char，
    //   导致播放时空轨人物站在出生点不动，用户看到"好多人"。
    if (!char.actions || char.actions.length === 0) continue;

    // 生成角色：确保在第一个动作之前生成
    let firstActionTime = 1;
    for (const act of char.actions) {
      if (act.time < firstActionTime) firstActionTime = act.time;
    }
    const spawnTime = Math.max(0, firstActionTime - 0.5);

    events.push({
      time: spawnTime,
      action: {
        type: 'spawn_character',
        id: char.id,
        skin: char.skin,
        skinExplicit: !!char.skinExplicit,
        // 【v4 换装落执行层】服装来源与三态随生成事件下发，
        //   缺省值也显式带上（none / 2 无装）——执行层无需再猜「没这个键」是旧宏还是新宏。
        garment: char.garment || 'none',
        outfitState: typeof char.outfitState === 'number' ? char.outfitState : 2,
        // 【素体三型 · 第36轮】素体选择随生成事件下发（执行层按 body= 落男/女素体网格）。
        body: char.body || 'auto',
        position: remapBodyCoord(char.position),
      }
    });

    // 显示名字（生成后0.3秒）
    events.push({
      time: spawnTime + 0.3,
      action: {
        type: 'show_name',
        id: char.id,
        name: char.id,
      }
    });

    // 角色动作
    for (const act of char.actions) {
      if (isMovementType(act.type) && act.path) {
        // 兼容字符串格式和数组格式的路径
        let waypoints;
        if (typeof act.path === 'string') {
          waypoints = act.path.split(';').map(p => {
            const parts = p.trim().split(',').map(Number);
            return remapBodyCoord([parts[0] || 0, parts[1], parts[2] || 0]);
          });
        } else if (Array.isArray(act.path)) {
          if (act.path.length > 0 && Array.isArray(act.path[0])) {
            // 2D array [[x,y,z], [x,y,z]]
            waypoints = act.path.map(p => remapBodyCoord([...p]));
          } else if (act.path.length === 3 && typeof act.path[0] === 'number') {
            // 1D array [x,y,z] - single point
            waypoints = [remapBodyCoord([...act.path])];
          } else {
            console.warn('[macroToTimeline] Invalid path format:', act.path);
            waypoints = [];
          }
        } else {
          console.warn('[macroToTimeline] Invalid path type:', typeof act.path, act.path);
          waypoints = [];
        }
        if (waypoints.length > 0) {
          // 第91轮 / WP32：事件类型、一次性位移、动画状态、贴地、泛化标记全部由 node-registry 元数据派生，
          //   不再写死 4 个动作名（新移动防守 retreat_dodge/roll_out/dodge_weapon/dodge/backstep 自动接入）。
          const _mm = getActionMeta(act.type) || {};
          const isOneShot = _mm.oneshot === true;
          const ev = {
            time: act.time,
            action: {
              type: _mm.eventType || ('character_' + act.type),
              id: char.id,
              path: waypoints,
              speed: act.speed || (act.type === 'run' ? 5 : 2),
              blend2d: act.blend2d || null,
            }
          };
          // 第91轮：一次性移动动作携带 variant（肢体变体）与 duration（位移+动画同步时长）
          if (isOneShot) {
            ev.action.variant = act.variant || 'neutral';
            // 任务09·④：duration=0 是合法值，不能用 truthy 判定（同 :645 宏文本出口）。
            if (act.duration !== undefined && act.duration !== null) ev.action.duration = act.duration;
            else if (Number.isFinite(Number(_mm.duration))) ev.action.duration = Number(_mm.duration);
            // WP32：一次性位移统一标记 + 动画状态 + 贴地（地面型）/泛化/目标/锁朝向 —— 供 cinematic 统一入口与 seek 快进
            ev.action.displacement = true;
            if (_mm.animState) ev.action.animState = _mm.animState;
            if (_mm.grounded === true) ev.action.grounded = true;
            if (_mm.genericDispatch === true) ev.action.generic = true;
            if (act.target) ev.action.target = act.target;
          }
          // 第90轮：移动动作起止双朝向 startFacing/endFacing 带进 walk/run/一次性位移事件
          if (act.startFacing !== undefined && act.startFacing !== null) ev.action.startFacing = act.startFacing;
          if (act.endFacing !== undefined && act.endFacing !== null) ev.action.endFacing = act.endFacing;
          events.push(ev);
          // WP32（WP32-1 正交化）：位移动作若同时是武器动作（weapon+animState+propScript，如 retreat_dodge），
          //   照常展开道具事件 —— 位移、动作本体、道具轨迹三者共存，不因分支互斥丢失武器动作/道具。
          if (_mm.weapon && _mm.animState) {
            expandWeaponPresetProps(act, char, events, _mm, events.length - 1);
          }
        }
      } else if (act.type === 'stop') {
        events.push({
          time: act.time,
          action: { type: 'character_stop', id: char.id }
        });
      } else if (act.type === 'wave') {
        events.push({
          time: act.time,
          action: { type: 'character_wave', id: char.id, duration: act.duration ?? 2 }
        });
      } else if (act.type === 'attack') {
        events.push({
          time: act.time,
          action: { type: 'character_attack', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'cast') {
        events.push({
          time: act.time,
          action: { type: 'character_cast', id: char.id, duration: act.duration ?? 2 }
        });
      } else if (act.type === 'sit') {
        events.push({
          time: act.time,
          action: { type: 'character_sit', id: char.id }
        });
      } else if (act.type === 'stand') {
        events.push({
          time: act.time,
          action: { type: 'character_stand', id: char.id }
        });
      } else if (act.type === 'jump') {
        events.push({
          time: act.time,
          action: { type: 'character_jump', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'bow') {
        events.push({
          time: act.time,
          action: { type: 'character_bow', id: char.id, duration: act.duration ?? 1.5 }
        });
      } else if (act.type === 'nod') {
        events.push({
          time: act.time,
          action: { type: 'character_nod', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'shake_head') {
        events.push({
          time: act.time,
          action: { type: 'character_shake_head', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'look_around') {
        events.push({
          time: act.time,
          action: { type: 'character_look_around', id: char.id, duration: act.duration ?? 3 }
        });
      } else if (act.type === 'point') {
        events.push({
          time: act.time,
          action: { type: 'character_point', id: char.id, duration: act.duration ?? 2 }
        });
      } else if (act.type === 'cheer') {
        events.push({
          time: act.time,
          action: { type: 'character_cheer', id: char.id, duration: act.duration ?? 2 }
        });
      } else if (act.type === 'hit') {
        events.push({
          time: act.time,
          action: { type: 'character_hit', id: char.id, duration: act.duration ?? 0.5 }
        });
      } else if (act.type === 'dodge') {
        events.push({
          time: act.time,
          action: { type: 'character_dodge', id: char.id, duration: act.duration ?? 0.5 }
        });
      } else if (act.type === 'pose') {
        // ★ r252·#08：pose 事件携带 transition（关节切换过渡秒数）。旧实现只带 joints、
        //   不带 transition ⇒ 执行层 cinematic.js:1588 读不到恒兜底 0.35，用户显式过渡无效。
        //   非有限数/缺省 → null，执行层维持 0.35 默认（行为不变）。
        const poseTransition = (typeof act.transition === 'number' && act.transition >= 0)
          ? act.transition : null;
        events.push({
          time: act.time,
          action: {
            type: 'character_pose', id: char.id,
            duration: act.duration ?? 3,
            joints: act.joints || null,
            transition: poseTransition,
          }
        });
      } else if (act.type === 'face') {
        // 面向另一个角色
        events.push({
          time: act.time,
          action: { type: 'character_face', id: char.id, target: act.target }
        });
      } else if (act.type === 'look_at') {
        // 持续注视目标角色
        events.push({
          time: act.time,
          action: { type: 'character_look_at', id: char.id, target: act.target }
        });
      } else if (act.type === 'remove') {
        // 角色离场移除
        events.push({
          time: act.time,
          action: { type: 'character_remove', id: char.id }
        });
      } else if (act.type === 'idle') {
        // idle=回到待机：停止当前移动/动作（stopWalking 对已待机角色是 no-op）。
        // 关键场景：walk 未走完时插入 idle 节点，角色应立即停下而不是走完路径。
        events.push({
          time: act.time,
          action: { type: 'character_stop', id: char.id }
        });
      } else if (act.type === 'shrug') {
        events.push({
          time: act.time,
          action: { type: 'character_shrug', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'kick') {
        events.push({
          time: act.time,
          action: { type: 'character_kick', id: char.id, duration: act.duration ?? 0.8 }
        });
      } else if (act.type === 'uppercut') {
        events.push({
          time: act.time,
          action: { type: 'character_uppercut', id: char.id, duration: act.duration ?? 1 }
        });
      } else if (act.type === 'backstep') {
        events.push({
          time: act.time,
          action: { type: 'character_backstep', id: char.id, duration: act.duration ?? 0.7, animState: 'backstep' }
        });
      } else if (act.type === 'stretch') {
        events.push({
          time: act.time,
          action: { type: 'character_stretch', id: char.id, duration: act.duration ?? 2, animState: 'stretch' }
        });
      } else if (act.type === 'stagger') {
        // D15 体态/反应类：受击踉跄后退（一次性，~0.8s）
        events.push({
          time: act.time,
          action: { type: 'character_stagger', id: char.id, duration: act.duration ?? 0.8, animState: 'stagger' }
        });
      } else if (act.type === 'kneel_cough') {
        // D15：跪撑咳嗽（可循环，~1.5s）
        events.push({
          time: act.time,
          action: { type: 'character_kneel_cough', id: char.id, duration: act.duration ?? 1.5, animState: 'kneel_cough', seekHold: true }
        });
      } else if (act.type === 'talk') {
        // Wave10：对话体态（循环，~3s，多频率呼吸+点头+抬手比划）
        events.push({
          time: act.time,
          action: { type: 'character_talk', id: char.id, duration: act.duration ?? 3, animState: 'talk' }
        });
      } else if (act.type === 'pant_on_knee') {
        // Wave10：撑膝喘气（循环，~4s，弯腰双手撑膝随喘气起伏）
        events.push({
          time: act.time,
          action: { type: 'character_pant_on_knee', id: char.id, duration: act.duration ?? 4, animState: 'pant_on_knee', seekHold: true }
        });
      } else if (act.type === 'fall_back_stiff') {
        // D15：僵直向后倒地（一次性，~1.2s，停在平躺不复位）
        events.push({
          time: act.time,
          action: { type: 'character_fall_back_stiff', id: char.id, duration: act.duration ?? 1.2, animState: 'fall_back_stiff', seekHold: true }
        });
      } else if (act.type === 'lie_down') {
        // WP41：躺下（循环姿态，~3.2s，前 0.85s 倒向仰卧后保持躺地，不自行起身）
        events.push({
          time: act.time,
          action: { type: 'character_lie_down', id: char.id, duration: act.duration ?? 3.2, animState: 'lie_down', seekHold: true }
        });
      } else if (act.type === 'hang_off_edge') {
        // D15：扒沿悬垂（可循环，~2s）
        events.push({
          time: act.time,
          action: { type: 'character_hang_off_edge', id: char.id, duration: act.duration ?? 2, animState: 'hang_off_edge', seekHold: true }
        });
      } else if (act.type === 'slam_desk') {
        // Wave4B·D11 复合动作：摔桌（animState 驱动，走 cinematic 泛化分发 generic+animState）
        events.push({
          time: act.time,
          action: { type: 'character_slam_desk', id: char.id, duration: act.duration ?? 1.5,
            generic: true, animState: 'slam_desk', target: act.target || null }
        });
      } else if (act.type === 'raise_fist_half') {
        // Wave4B·D11：举拳停半空蓄力
        events.push({
          time: act.time,
          action: { type: 'character_raise_fist_half', id: char.id, duration: act.duration ?? 2.0,
            generic: true, animState: 'raise_fist_half', target: act.target || null }
        });
      } else if (act.type === 'pump_fist') {
        // Wave4B·D11：握拳振臂鼓劲
        events.push({
          time: act.time,
          action: { type: 'character_pump_fist', id: char.id, duration: act.duration ?? 2.0,
            generic: true, animState: 'pump_fist', target: act.target || null }
        });
      } else if (act.type === 'throw_head_back_yell') {
        // Wave4B·D11：仰头长啸
        events.push({
          time: act.time,
          action: { type: 'character_throw_head_back_yell', id: char.id, duration: act.duration ?? 2.5,
            generic: true, animState: 'throw_head_back_yell', target: act.target || null }
        });
      } else if (act.type === 'combo') {
        // Wave4B·D11：连击（genericDispatch 泛化分发，duration=4.0 与 registry 对齐）
        events.push({
          time: act.time,
          action: { type: 'character_combo', id: char.id, duration: act.duration ?? 4.0,
            generic: true, animState: 'combo', target: act.target || null }
        });
      } else if (getActionMeta(act.type)?.weapon && getActionMeta(act.type)?.animState) {
        // 【第61轮】武器动作（攻/守两大类）：本体事件 + propScript 预设展开。
        //   【第68轮扩编】门控从「四动作点名」改为「ACTIONS 元数据驱动」：
        //   带 weapon + animState 的动作一律走本分支，28 个新动作零样板接入。
        //   预设展开成**独立道具事件**（time = 动作起点 + at）：时序由事件表唯一决定，
        //   seek 重放/暂停天然正确 —— 若在 case 里 setTimeout 延迟触发，seek 后时序全错。
        //   key 以 '_' 开头 → 按角色前缀化（'_'+charId+key）：两人对掷各自轨道不冲突，
        //   这是确定性派生，不是硬编码坐标。
        //   锚点/终点保留符号（ref/off），编译层无角色实时位置 —— 由执行层
        //   _resolvePropAnchor 在播放时解析（与 whip_pan 存「主体符号」同设计依据）。
        const _wm = getActionMeta(act.type);
        const propOwnerIndex = events.length;
        events.push({
          time: act.time,
          action: {
            type: _wm.eventType || ('character_' + act.type),
            id: char.id,
            duration: act.duration ?? _wm.duration ?? 4,
            // generic：只有第68轮起的泛化动作带 true —— 旧四动作走 cinematic 原有
            // switch 分支（它们依赖各自的 throwElapsed 等专用 ctx 字段，不能被
            // 泛化入口截走）。这是新旧两代的分界字段，不是冗余布尔。
            generic: _wm.genericDispatch === true,
            animState: _wm.animState,
            target: act.target || null,
          }
        });
        const meta = getActionMeta(act.type);
        // WP32：道具展开抽为 expandWeaponPresetProps，位移分支与武器分支共用同一实现（不再两处复制）
        expandWeaponPresetProps(act, char, events, meta, propOwnerIndex);
      }

      // 【L36-B】无 propScript 预设的动作：propOverrides 五键**定义**独立道具事件
      // （显式自定义轨道）。必须是独立 if 而不是类型链上的 else-if——walk/wave 等
      // 类型都有自己的分支，else-if 会永远轮不到（首跑实测：自定义轨道零事件）。
      // 武器动作不进本块（有预设，覆盖走上方 merge 分支）——按 propScript 守卫排除，
      // 否则同一覆盖展开两次。at 缺省 0；key 建议下划线开头（编译期角色前缀化）。
      const _meta = getActionMeta(act.type);
      if (act.propOverrides && !(_meta && Array.isArray(_meta.propScript))) {
        const ov = act.propOverrides;
        const steps = [];
        for (const name of ['spawn', 'pickup', 'drop', 'fly']) {
          if (ov[name]) steps.push({ act: name, at: 0, ...ov[name] });
        }
        if (ov.focus) steps.push({ act: 'focus', at: 0, ...ov.focus });
        // 【L36-B 第64轮】ov.extra：无预设动作上同样恒叠加（与五键声明正交；
        //   元素自带 act 字段，不必像五键那样按键名推 act、at 也不强制缺省 0）。
        if (Array.isArray(ov.extra) && ov.extra.length) {
          steps.push(...ov.extra.map(s => ({ ...s })));
        }
        expandPropSteps(steps, act, char, events);
      }

      // 第87轮：预设朝向 facing（弧度）。固定动作与移动动作都可带。
      // 固定动作：预设 12 向（30°间隔）中选一个角度，动作发生时角色转向该角度；
      // 移动动作：预设 4 向（90°间隔）中选一个，与移动线平行/垂直，角色移动时沿该方向。
      // 引擎本身 360° 连续，这里只在动作开始时刻注入一个明确角度，中间过程由引擎自行插值/沿路朝向。
      if (act.facing !== undefined && act.facing !== null) {
        events.push({
          time: act.time,
          action: { type: 'character_face_angle', id: char.id, facing: act.facing }
        });
      }
    }

    // v4: 将intensity/blend从原始action附加到对应事件
    // 修复：用"动作类型→事件类型"精确映射，避免时间冲突时附加到错误事件
    // （原逻辑按 time+id 匹配，spawn_character 与首动作同时间会误附加）
    const ACT_TO_EVENT = {
      walk: 'character_walk', run: 'character_run',
      // 第91轮：一次性移动动作
      fly: 'character_fly', leap_fwd: 'character_leap_fwd',
      leap_back: 'character_leap_back', slide: 'character_slide',
      wave: 'character_wave', attack: 'character_attack',
      cast: 'character_cast', sit: 'character_sit', stand: 'character_stand',
      jump: 'character_jump', bow: 'character_bow', nod: 'character_nod',
      shake_head: 'character_shake_head', look_around: 'character_look_around',
      point: 'character_point', cheer: 'character_cheer', hit: 'character_hit',
      dodge: 'character_dodge', shrug: 'character_shrug', kick: 'character_kick',
      uppercut: 'character_uppercut', backstep: 'character_backstep',
      stretch: 'character_stretch', pose: 'character_pose', face: 'character_face',
      look_at: 'character_look_at', remove: 'character_remove',
      stagger: 'character_stagger', kneel_cough: 'character_kneel_cough',
      fall_back_stiff: 'character_fall_back_stiff', hang_off_edge: 'character_hang_off_edge',
      talk: 'character_talk', pant_on_knee: 'character_pant_on_knee', lie_down: 'character_lie_down',
      slam_desk: 'character_slam_desk', raise_fist_half: 'character_raise_fist_half',
      pump_fist: 'character_pump_fist', throw_head_back_yell: 'character_throw_head_back_yell',
      combo: 'character_combo',
    };
    for (const act of char.actions) {
      if (act.intensity === undefined && act.blend === undefined) continue;
      // WP32：事件类型优先取注册表 eventType（新移动防守等未列进旧映射表的动作也能附着 intensity/blend）
      const _actMeta = getActionMeta(act.type);
      const targetEventType = (_actMeta && _actMeta.eventType) || ACT_TO_EVENT[act.type];
      if (!targetEventType) continue;
      for (const ev of events) {
        if (ev.action && ev.action.type === targetEventType && ev.action.id === char.id && ev.time === act.time) {
          if (act.intensity !== undefined) ev.action.intensity = act.intensity;
          if (act.blend !== undefined) ev.action.blend = act.blend;
          break;
        }
      }
    }
  }

  // 【B-01·第 11 轮】定点动作 position 透传进播放事件（与上方 intensity/blend 透传同构）。
  //   为什么必须有：B 口径（isConvergeAction / 磁力 magnetizePair / 范围带）都按
  //   「该时刻最近动作的 node.position」取位并承诺「写 position = 同时改判定与画面」；
  //   _injectAutoMove 也会按它补走位。但走位可能到不了——实测 BFS 寻路不可达退回
  //   直线后撞上 >1 格台阶，_stuck 侧步失败，角色卡在半路（P291 D1/P294 B10 的
  //   26/28 格就是这么来的）。原先 idle 等定点动作编译成 character_stop 时把
  //   position 丢了 ⇒ 执行层落位（cinematic._applyCharLanding）无从谈起。
  //   透传后语义：能走到就走过去（auto-walk），走不到就在动作开始时落位兜底——
  //   「动作发生在 position」由构造保证。移动动作带 path，天然跳过。
  for (const char of macro.characters) {
    for (const act of (char.actions || [])) {
      if (!Array.isArray(act.position)) continue;
      for (const ev of events) {
        const a = ev.action;
        if (a && a.id === char.id && ev.time === act.time && !Array.isArray(a.path)) {
          a.position = remapBodyCoord([...act.position]);
          break;
        }
      }
    }
  }

  // 4.5 特效（动作级粒子事件：fire/smoke/magic/spark/rain/snow 的发射与停止）
  if (macro.effects) {
    for (const eff of macro.effects) {
      if (eff.type === 'stop') {
        events.push({
          time: eff.time,
          action: { type: 'stop_particle', id: eff.id || null, particleType: eff.particleType || null }
        });
      } else {
        // 发射粒子：id 缺省自动生成 fx_<序号>
        const fxId = eff.id || ('fx_' + macro.effects.indexOf(eff));
        // options 只在有值时传入，避免 undefined 覆盖 PARTICLE_TYPES 的默认值（如 count/duration）
        const options = {};
        if (eff.count !== undefined) options.count = eff.count;
        if (eff.duration !== undefined) options.duration = eff.duration;
        if (eff.size !== undefined) options.size = eff.size;
        if (eff.speed !== undefined) options.speed = eff.speed;
        if (eff.spread !== undefined) options.spread = eff.spread;
        if (eff.life !== undefined) options.lifetime = eff.life;
        if (eff.gravity !== undefined) options.gravity = eff.gravity;
        if (eff.burst) options.burst = true;
        events.push({
          time: eff.time,
          action: {
            type: 'spawn_particle',
            id: fxId,
            particleType: eff.type,
            position: remapBodyCoord(eff.position || [0, 0, 0]),
            options,
          }
        });
      }
    }
  }

  // 5. 字幕
  if (macro.subtitles) {
    for (const sub of macro.subtitles) {
      events.push({
        time: sub.time,
        action: {
          type: 'subtitle',
          text: sub.text,
          speaker: sub.speaker || '',
          duration: sub.duration ?? 2,
        }
      });
      events.push({
        time: sub.time + (sub.duration ?? 2),
        action: { type: 'subtitle_hide' }
      });
    }
  }

  // 6. 结尾淡出
  const endTime = macro.duration || 10;
  if (!(macro.camera || []).some(c => c.type === 'fade_out')) events.push({ time: endTime - 1, action: { type: 'fade_out', duration: 1.5 } }); // ★ 第275轮·S4：用户写了任何 fade_out 行即不自动补（存在性去重，与 translation-agent.js:1542 同口径；自写结尾淡出把 endTime-1 那行写出来即可，不写则自动补照旧）
  events.push({ time: endTime + 0.5, action: { type: 'end' } });

  // WP46：propTiming.ownerIndex 是展开期（排序前）的数组下标；events.sort 后下标会漂移，
  // 导致播放端 _attachPlaybackPolicies 的 _compilePropTimingForOwner 取错 ownerTime 编译道具事件。
  // 排序前记住对象引用，排序后按引用回填真实下标（不改任何事件内容/顺序语义）。
  const propOwnerRefs = events.slice();
  const hasPropTiming = events.some((ev) => ev && ev.propTiming && Number.isInteger(ev.propTiming.ownerIndex));
  // 按时间排序。同时间事件需保证「角色 spawn 先于镜头取景」——
  // 否则 camera_cut/camera_setup 在主体尚未 spawn 时 _subjectPosition 返回 null，
  // 取景被静默丢弃（第62轮修复：镜头事件时序错误导致「写回宏语言但播放不生效」）。
  events.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    const rank = (x) => x.action.type === 'spawn_character' ? 0 : (x.action.type.startsWith('camera_') ? 2 : 1);
    return rank(a) - rank(b);
  });
  if (hasPropTiming) {
    const sortedIndex = new Map();
    for (let i = 0; i < events.length; i++) sortedIndex.set(events[i], i);
    for (const ev of events) {
      const pt = ev && ev.propTiming;
      if (!pt || !Number.isInteger(pt.ownerIndex)) continue;
      const owner = propOwnerRefs[pt.ownerIndex];
      if (owner && sortedIndex.has(owner)) pt.ownerIndex = sortedIndex.get(owner);
    }
  }

  return events;
}

/**
 * 获取所有可用的宏
 */
export function getAllMacros() {
  return Object.values(MACRO_LIBRARY);
}

/**
 * 根据ID获取宏
 */
export function getMacro(id) {
  return MACRO_LIBRARY[id] || null;
}

/**
 * 创建自定义宏
 */
export function createMacro(macro) {
  MACRO_LIBRARY[macro.id] = macro;
}

/**
 * 更新宏
 */
export function updateMacro(id, updates) {
  if (MACRO_LIBRARY[id]) {
    MACRO_LIBRARY[id] = { ...MACRO_LIBRARY[id], ...updates };
  }
}

/**
 * 删除宏
 */
export function deleteMacro(id) {
  delete MACRO_LIBRARY[id];
}

// ============================================================
// MacroSystem 类
// ============================================================

export class MacroSystem {
  constructor() {
    this.macros = { ...MACRO_LIBRARY };
  }

  loadPreset(id) {
    return this.macros[id] || null;
  }

  savePreset(name, macro) {
    const id = name.toLowerCase().replace(/\s+/g, '_');
    this.macros[id] = { ...macro, id, name };
    MACRO_LIBRARY[id] = this.macros[id];
  }

  getAllMacros() {
    return Object.values(this.macros);
  }

  getMacro(id) {
    return this.macros[id] || null;
  }

  deleteMacro(id) {
    delete this.macros[id];
    delete MACRO_LIBRARY[id];
  }

  // 解析宏语言
  parseLanguage(text) {
    return parseMacroLanguage(text);
  }

  // 转换为宏语言
  toLanguage(macro) {
    return macroToLanguage(macro);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 【L4 + L19】镜头行的解析告警：让「键写了但取不到值」与「键没写」可区分
// ═══════════════════════════════════════════════════════════════════════════
//
// 为什么必须有这一层。两条遗留同根：
//
//   L4（`39`，`35` R18）：宏写 `group=人物A,人物B`，`/group\s*=\s*([\w,]+)/` 的 `\w` 是
//     `[A-Za-z0-9_]`，中文匹配不上 ⇒ `cam.group = null` ⇒ `_convergeMemberIds`
//     （`js/cut-player.js`）对 `null` 返全体轨。而「不写 group = 全体参与汇流」是**设计语义**。
//     于是「写了写错」与「没写」在数据上同形 —— 用户以为限定了成员，实际全员汇流，界面无提示。
//
//   L19（`39`）：`0.0: cut copyOf=t-a1 lane=1` 不带 `subject=` 时，`cameraOfCopy`
//     （`js/frame-render.js`）的主体取 `{x:0,z:0}` ⇒ 相机对着世界原点，角色在 ±8 格外
//     ⇒ 三帧拍到的是一片空场景。**不报错、不提示、像素非空** —— 界面上是「有画面」，
//     内容上是「没拍到人」。
//
// 判定口径（这是本层唯一的分界线，写错就退化成一个只会喊的检查器）：
//   键**出现在本行文本里**，而 `cam` 上**对应字段没落值**。不是「值里有非 ASCII 字符」。
//   把正则从 `[\w,]+` 扩到「中英文」没有用 —— 轨 id 是 `A`/`B`（`parseMacroLanguage`
//   把 `[人物A]` 的 `^人物` 切掉），扩了也匹配不到 `人物A`。那只是把错误挪到另一个位置。
//
// 范围（刻意不做全）：只收**语义键** —— 改变取景、汇流成员、身份引用的那些。数值键
//   （`az` / `dist` / `elev` / `radius` / `height` …）不列入：它们缺失即用默认值，
//   不改变语义范围；错值形态 `az=abc` 的后果是「用了默认机位」，与「没写」等价，不产生
//   用户看不见的语义漂移。把它们一并收进来只会让告警变吵，掩盖真问题。
//
// 零回归：`macro.warnings` 只在**有告警时**才创建。无告警的宏与改前逐字节相同，
//   `macroToLanguage` 逐字段拼文本、`importMacroLanguage` 逐字段赋节点，
//   都不读这个键（已核：全仓无 `JSON.stringify(cam)` / 无 `{...cam}`）。

/**
 * `键名 → cam 上落值的字段名`。两列之差就是「解析器认这个键，但值域可能吃不下」的那些。
 *
 * 顺序按「后果严重度」排，前三条是 L4/L19 的主角（汇流成员集、主体、过肩）。
 */
const CAM_KEY_FIELDS = [
  ['group', 'group'],            // 汇流成员集：解析失败 ⇒ 静默全员汇流（L4）
  ['subjects', 'subjects'],      // 同上，另一写法（`_convergeMemberIds` 的次选）
  ['subject', 'subject'],        // 取景主体：缺失或解析失败 ⇒ 对准世界原点（L19）
  ['over', 'over'],              // 过肩关系对象：解析失败 ⇒ 无过肩，画面差别大
  ['shot', 'shotType'],          // 景别：`\w` 吃过中文的历史缺陷（第144轮 C2 已扩，仍守）
  ['anchor', 'anchor'],          // 镜头锚点（bodyPart）
  ['lens', 'lens'],              // 焦段质感
  ['relation', 'relation'],      // 主体关系
  ['support', 'support'],        // 器械承托
  ['view', 'view'],              // 视角 `low|high|level`，值域闭集合，写错必静默
  ['rig', 'rig'],                // 运镜动作 id
  ['trajectory', 'trajectory'],  // 运镜轨迹词
  ['attachTo', 'attachTo'],      // 挂载引用：失败 ⇒ 镜头挂不上动作
  ['copyOf', 'copyOf'],          // 副本来源：失败 ⇒ 机位卡无来源，三格取不到帧
  ['lane', 'lane'],              // 泳道 1~4：越界时 `parseCameraLine:404-407` 刻意不落字段
];

/**
 * 把一行镜头文本的解析告警追加进 `macro.warnings`。无告警时**不创建**该数组。
 *
 * @param {object} macro  `parseMacroLanguage` 正在构建的结果对象
 * @param {string} line   原始行（用于让用户定位）
 * @param {object} cam    `parseCameraLine` 的返回值（字段已落）
 */
function macroCameraWarn(macro, line, cam) {
  if (!cam) return;
  // 去掉「时间: 类型」前缀，只留参数段 —— 与 `parseCameraLine` 内部 `params` 同源。
  const params = String(line).replace(/^[\d.]+\s*:\s*\w+\s*/, '');

  for (const [key, field] of CAM_KEY_FIELDS) {
    if (cam[field] != null) continue;                                   // ① 值已落 ⇒ 无告警
    if (!new RegExp('(^|[\\s,;])' + key + '\\s*=').test(params)) continue;  // ② 键没写 ⇒ 无告警
    // ③ 键写了、值没落 ⇒ 告警。detail 不猜成因（可能是值域、可能越界），只陈述事实。
    pushMacroWarning(macro, {
      line,
      time: cam.time,
      type: cam.type,
      key,
      reason: 'unparsed',
      detail: `\`${key}=\` 出现在本行，但没有解析出值（值域不接受这段文本，或值越界被拒）`,
    });
  }

  // L19：`cut` 带 `copyOf` 却没写 `subject`。
  //
  // 为什么只判 `cut`：`converge` 是群体镜头，主体由 `group` 决定，本来就可以没有 `subject`
  //   （`macroToLanguage` 对 converge 写 `subject=` 的条件同样是「有才写」）。把 converge
  //   一并收进来会产生大量合法告警。
  //
  // 为什么只判「缺」不判「center」：写 `subject=center` 是**显式**选择对准中心，是用户意图；
  //   而 `cameraOfCopy` 对 `center` 与缺省的处理相同（都落到原点）—— 那条差异另行登记，
  //   不在解析层判，因为解析层看不出「中心」是否真的是空地。
  if (cam.type === 'cut' && cam.copyOf && cam.subject == null) {
    pushMacroWarning(macro, {
      line,
      time: cam.time,
      type: cam.type,
      key: 'subject',
      reason: 'missing',
      detail: '`cut` 带 `copyOf=` 却没写 `subject=`：相机将对准世界原点，三帧拍到空地而不报错',
    });
  }

  // ★ 第101轮 W4：值域非法告警（此前「值落了但值不认识」静默通过 —— 消费端 resolveShotKey 兜底 MEDIUM、
  //   锚点查不到则整镜退回默认取景，用户无感知）。
  //   合法口径与消费端一致：18 大写键 / 全部别名（含中文）/ 15 官方小写宏值 / two_shot；不合法才告警。
  if (cam.shotType != null && cam.shotType !== '' && normalizeShotKeyByTables(cam.shotType) == null) {
    pushMacroWarning(macro, {
      line,
      time: cam.time,
      type: cam.type,
      key: 'shot',
      reason: 'invalid',
      detail: `未知景别「${cam.shotType}」：合法为 18 个大写键 / 别名（含中文）/ 15 个官方小写宏值；消费端会静默回落 MEDIUM`,
    });
  }
  if (cam.anchor != null && cam.anchor !== '' && normalizeAnchorKeyStrict(cam.anchor) == null) {
    pushMacroWarning(macro, {
      line,
      time: cam.time,
      type: cam.type,
      key: 'anchor',
      reason: 'invalid',
      detail: `未知锚点「${cam.anchor}」：合法为 30 个锚点 id / 中文部位名 / 英文别名；执行层查不到会静默退回默认取景`,
    });
  }
  // 第104轮 W1：终点锚点同值域校验（仅 cut/shot 消费，但 lint 对所有镜头行生效）。
  if (cam.anchorEnd != null && cam.anchorEnd !== '' && normalizeAnchorKeyStrict(cam.anchorEnd) == null) {
    pushMacroWarning(macro, {
      line,
      time: cam.time,
      type: cam.type,
      key: 'anchorEnd',
      reason: 'invalid',
      detail: `未知终点锚点「${cam.anchorEnd}」：合法为 30 个锚点 id / 中文部位名 / 英文别名；同镜滑动将无法解析终点`,
    });
  }
}

/** 追加一条告警。数组按需创建 ⇒ 无告警的宏不带 `warnings` 键（零回归）。 */
function pushMacroWarning(macro, w) {
  if (!macro.warnings) macro.warnings = [];
  macro.warnings.push(w);
}
