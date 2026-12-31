/**
 * reverse-parse.js — 逆向转换的「确定性前半段」（第218轮）
 * ============================================================
 * 存在理由：
 *   四条逆向路径（宏→分镜、分镜→故事、故事→宏、宏→故事）都需要先把**已有文本**
 *   解析回结构化数据。实测确认 `parseMacroLanguage`（js/macro-system.js）能同时
 *   完美解析 **宏文本** 与 **分镜文本**（自动跳过 `#` 注释）——两者区块同构。
 *   ⇒ 逆向路径的解析段是**确定性**的，LLM 只承担叙述性部分（情感节拍 / 散文生成）。
 *
 * 本模块 = 该共识的纯代码实现（零 IO、零 LLM、可单测）：
 *   - parseBlocks(text)             文本 → 区块结构（封 parseMacroLanguage，统一空判定）
 *   - blockDataToStoryboardIR(bd, n) 区块结构 + LLM 叙述 → 分镜 IR（喂 irToStoryboardText）
 *   - describeBlocks(bd)            区块结构 → 人类可读时间线（喂 LLM prompt）
 *   - blockDataToStoryFacts(bd)     区块结构 → 紧凑事实（喂 LLM prompt）
 *
 * ★ 本模块不引入任何新映射表：区块字段名直接取自 parseMacroLanguage 的返回，
 *   分镜 IR 字段名直接取自 storyboard-ir.js 的 normalizeStoryboardIR 期望输入。
 */

import { parseMacroLanguage } from '../macro-system.js?v=202612292140';
import { speechSeconds } from '../time-cost.js?v=202612292140';
import { CAMERA_BASIC_KEYS } from '../cam-param-guard.js?v=202612292140';
import { CAMERA_SUPPORT } from '../cinematic-grammar.js?v=202612292140';
import {
  ACTIONS, sceneTypeLabel, SCENE_TIME_LABELS,
  SCENE_WEATHER_LABELS, SCENE_PARTICLE_LABELS, SCENE_TYPE_LABELS, isMovementAction,
} from '../node-registry.js?v=202612292140';
import { lookupLexicon } from '../shot-lexicon.js?v=202612292140';
// r245·方向5：宏小写 shot 值（wide/close/ots…）→ 大写词典 key 的反向表。
// 仅在运行时读取（live binding），不在模块顶层求值，规避与 translation-agent 的循环。
// 第233轮桥接新增：parseShotLine / resolveShotCameraParams / resolveShotKeyByChinese
//   都是 translation-agent.js 顶层纯函数，此处 import 后仅在 normalizeStoryboardDialect
//   函数体内调用（不参与模块顶层求值），循环依赖安全。
import {
  SHOT_MACRO_SHOT,
  parseShotLine,
  resolveShotCameraParams,
  resolveShotKeyByChinese,
} from '../translation-agent.js?v=202612292140';

// ═══════════════════════════════════════════════════════════════════════════
// 【第52轮】镜头键归属总表 —— 防「解析器加了键、下游没人接」
//
// 问题。`blockDataToStoryboardIR` 对镜头字段有三套出口：独立槽、extras 透传袋、
//   刻意丢弃。三者都是**白名单**。白名单的通病是：解析器加键时三张表都不会自动更新
//   ⇒ 新键静默蒸发。`framex / fov / side` 就是这样丢的（第51轮加，第52轮才发现）。
//
// 做法。把三张表并集导出成判据可读的常量。判据用**现算**的
//   「parseMacroLanguage 实际产出的键」去比。差集非空 = 有字段没人接 ⇒ 红。
//   于是第四张清单（「剩下的那类」）由机器维护，不靠人记得更新。
//
// 维护规则。解析器加键时**不用先改这里**：判据会先红，红的时候才决定归哪一类。
//   · 进 CAM_KEYS_SLOTTED：它有独立槽（`s.xxx`）
//   · 进 CAM_KEYS_EXTRAS：IR 无槽，原样透传到镜头行
//   · 进 CAM_KEYS_DELIBERATE_DROP：故意不传，**必须在下方注释写清为什么**
// ═══════════════════════════════════════════════════════════════════════════
export const CAM_KEYS_SLOTTED = Object.freeze([
  'shotType', 'azimuth', 'distance', 'elevation',
  'azimuthEnd', 'distanceEnd', 'elevationEnd',
  'duration', 'relation', 'lens', 'view', 'support', 'rig',
  'subject', 'target', 'time', 'type',
]);
export const CAM_KEYS_EXTRAS = Object.freeze([
  'over', 'anchor', 'launchAz', 'launchAzEnd',
  'group', 'subjects', 'to', 'lookAt', 'center', 'radius',
  'height', 'startAngle', 'offset', 'heightBias', 'easing', 'trajectory',
  'framex', 'fov', 'side',
]);
// 故意不传的三个（理由与 blockDataToStoryboardIR 内的注释同源，不重复造第二份说明）：
//   rigParams —— 仅 rig 型序列化，由建模滑杆写入，LLM 不产出
//   attachTo  —— 内部指针，供 nid 往返重映射，运行时生成
//   isMovement —— 编译期由主体移动动作派生，非显式输入
// （`moves=1` 解析后落成 isMovement，故不单列）
export const CAM_KEYS_DELIBERATE_DROP = Object.freeze(['rigParams', 'attachTo', 'isMovement']);

// 中文场景名 → 英文 macro type（由 SCENE_TYPE_LABELS 派生，不新建第二张表）。
const CN_TO_SCENE_TYPE = Object.freeze(
  Object.fromEntries(Object.entries(SCENE_TYPE_LABELS).map(([en, cn]) => [cn, en]))
);

/**
 * 解析宏/分镜文本 → 区块结构。
 * @param {string} text 宏文本或分镜文本
 * @returns {{ok:boolean, blockData:object|null, error:string}}
 */
// ★ 第223轮：中文动词从 ACTIONS[type].cn[0] 派生（单一真值）—— **不新建第二张映射表**。
// （ACTIONS 已在文件头统一 import，此处不再重复声明）

/** 英文 action type → 中文标准用语（派生自 ACTIONS） */
const ACTION_CN = Object.fromEntries(
  Object.entries(ACTIONS || {}).map(([k, v]) => [k, (v && v.cn && v.cn[0]) || k])
);

// ★ r252·问题7：场景自定义参数中文化。优先复用 node-registry 单一真值词典
//   （SCENE_TIME_LABELS / SCENE_WEATHER_LABELS / SCENE_PARTICLE_LABELS），词典未收录的
//   环境粒子用下方扩展映射表补齐；仍未收录则回落原值（不猜、不造词），杜绝技术键
//   （particles=leaves 这类英文原值）原文漏进散文。
const EXTRA_PARTICLE_LABELS = Object.freeze({
  leaves: '落叶纷飞',
  petals: '花瓣纷飞',
});

/**
 * 场景 → 氛围中文标签序列（时间/天气/雾/粒子）。
 * 与 node-registry `sceneAtmosphereLabels` 口径一致，两处增强：
 *   · fog 按数值浓度分档（0=无雾，旧 truthy 会把显式 0 误判成有雾）；
 *   · particles 词典外值走扩展表，不再把英文原值直接回显。
 */
function _sceneAtmosphereCn(scene) {
  const s = scene && typeof scene === 'object' ? scene : {};
  const out = [];
  const push = (v) => { if (v && !out.includes(v)) out.push(v); };
  const t = s.time || s.timeOfDay;
  if (t) push(SCENE_TIME_LABELS[t] || t);
  if (s.weather) push(SCENE_WEATHER_LABELS[s.weather] || s.weather);
  if (typeof s.fog === 'number' && Number.isFinite(s.fog) && s.fog > 0) {
    push(s.fog >= 0.6 ? '浓雾笼罩' : s.fog >= 0.3 ? '薄雾弥漫' : '薄雾笼罩');
  } else if (s.fog) {
    push('薄雾笼罩');
  }
  if (s.particles) push(SCENE_PARTICLE_LABELS[s.particles] || EXTRA_PARTICLE_LABELS[s.particles] || s.particles);
  return out;
}

/**
 * ★ 第243轮修复：动作 path 归一为 vec3 数组（供 normalizeStoryboardIR 的 vec3 校验）。
 * 宏通道 parseMacroLanguage 把 path 存成**字符串** `x,y,z;x,y,z`；原实现只在
 * Array.isArray 时处理 ⇒ 字符串直接落空，normalizeAction 判「缺合法 path」把
 * run/walk/fly/leap/slide 整条移动动作丢弃（富宏实测 run 消失）。
 * 兼容两种输入：字符串（宏）或已解析的数组（单测/上游）。无法解析返回 null。
 */
function _parseActionPath(path) {
  if (path == null) return null;
  const segs = Array.isArray(path) ? path : String(path).split(';');
  const pts = [];
  for (const seg of segs) {
    if (Array.isArray(seg)) {
      const v = seg.map(Number);
      if (v.length === 3 && v.every(Number.isFinite)) pts.push(v);
      continue;
    }
    const nums = String(seg).split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n));
    if (nums.length === 3) pts.push(nums);
  }
  return pts.length >= 2 ? pts : null;
}

/**
 * ★ 第233轮桥接：自由方言分镜 → 五区块文本（预处理，喂给 parseMacroLanguage）。
 *
 * 存在理由：
 *   生成器产出的分镜是自由方言（`镜头1 (0.0-3.0s)：远景·俯视 | 挥手 → 固定机位`），
 *   而 parseBlocks 只认五区块（`[镜头]\n0: cut shot=wide view=high dur=3`）。
 *   实测 `parseBlocks(自由方言).ok=false` ⇒ local 方言喂 3→1 倒推走不通。
 *
 * 行为契约：
 *   · 不含 `镜头N (a-b)：` 行（已是五区块）→ **原样返回**，零改动（零回归保证）。
 *   · 含自由方言行 → 逐行转五区块：
 *       - `镜头N (start-end)：景别·视角 | desc → 轨迹`
 *           → `[镜头]` + `start: cut shot=<en> view=<high|low> dur=<dur>`
 *             + `# 镜头N: desc → 轨迹`（描述/轨迹落注释，不硬塞进五区块）
 *       - `[场景] castle | 夜晚` → `[场景]\ntype=castle\n# 夜晚`
 *       - `场景：城堡`           → `[场景]\ntype=castle`（反查 SCENE_TYPE_LABELS）
 *       - 其他 `[xxx] yyy` 段头   → `# [xxx] yyy`（保留为注释，不喂给 parseMacroLanguage）
 *
 * ★ 不硬编码景别/视角映射：
 *   · 景别中文 → 宏英文：复用 resolveShotKeyByChinese + SHOT_MACRO_SHOT（单一真值）。
 *   · 视角中文 → high/low：复用 resolveShotCameraParams 的 angle（俯=-15→high，仰=+15→low）。
 *   · 场景中文 → 英文 type：派生自 SCENE_TYPE_LABELS（node-registry 单一真值）。
 *
 * @param {string} text
 * @returns {string} 五区块格式文本（未触发时原样返回）
 */
export function normalizeStoryboardDialect(text) {
  if (typeof text !== 'string' || !text) return text;
  // 触发判据：自由方言镜头行 `镜头N (a-b)：`。五区块用 `[镜头]` + `0: cut ...`，不会出现此形态。
  if (!/^\s*镜头\s*\d+\s*[（(][\d.\-~s]+\s*[)）]\s*[：:]/m.test(text)) {
    return text;
  }

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCamera = false;
  // ★ 第95轮：字幕行升级转换。API 1→2 渲染（第95轮起）带「（镜头K）」括注，
  //   桥接时把 `字幕N（镜头K）：说话人，"文本"` 转成五区块 [字幕] 行
  //   `镜K起点: 说话人 "文本" dur=台词秒数`——下游 LLM 按「照抄行首时间」拿到真锚点，
  //   不再面对 `# 字幕N：…` 注释自行发明时间。无括注字幕行保持旧注释行为。
  let inSubtitle = false;
  const shotStarts = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();

    // 1) 自由方言镜头行 → 五区块 [镜头] 行
    const shot = parseShotLine(line);
    if (shot) {
      if (!inCamera) { out.push('[镜头]'); inCamera = true; }
      const start = shot.startT;
      shotStarts.push(start);
      const dur = Math.max(0.1, shot.shotDur);
      // 景别中文 → 宏英文 shot=
      let shotMacro = '';
      const key = resolveShotKeyByChinese(shot.shotType);
      if (key && SHOT_MACRO_SHOT[key]) shotMacro = ` shot=${SHOT_MACRO_SHOT[key]}`;
      // 视角中文 → view=high/low（复用 resolveShotCameraParams 的 angle 语义）
      const { angle } = resolveShotCameraParams(shot);
      let viewMacro = '';
      if (angle < 0) viewMacro = ' view=high';
      else if (angle > 0) viewMacro = ' view=low';
      out.push(`${start}: cut${shotMacro}${viewMacro} dur=${dur.toFixed(1)}`);
      // 描述 + 轨迹落注释（不硬塞进五区块键值行）
      const descPart = [shot.desc, shot.trajectory].filter(Boolean).join(' → ');
      if (descPart) out.push(`# 镜头${shot.shotNo}: ${descPart}`);
      continue;
    }

    // 2) 段头带值：`[场景] castle | 夜晚`
    let m = line.match(/^\[\s*场景\s*\]\s*(.*)$/);
    if (m) {
      out.push('[场景]');
      const val = (m[1] || '').trim();
      if (val) {
        const parts = val.split('|').map(s => s.trim()).filter(Boolean);
        const first = parts[0] || '';
        if (/^[a-z_][a-z0-9_]*$/.test(first)) {
          out.push(`type=${first}`);
        } else {
          const en = CN_TO_SCENE_TYPE[first];
          if (en) out.push(`type=${en}`);
          else out.push(`# 场景:${first}`);
        }
        for (const p of parts.slice(1)) out.push(`# ${p}`);
      }
      continue;
    }

    // 3) 中文场景行：`场景：城堡`
    m = line.match(/^场景\s*[：:]\s*(.+)$/);
    if (m) {
      out.push('[场景]');
      const cn = m[1].trim();
      const en = CN_TO_SCENE_TYPE[cn];
      if (en) out.push(`type=${en}`);
      else out.push(`# 场景:${cn}`);
      continue;
    }

    // 4) 其他段头 `[xxx] yyy`（情感弧线/节奏/总时长…）→ 注释保留
    m = line.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (m) {
      out.push(`# [${m[1]}]${m[2] ? ' ' + m[2] : ''}`);
      continue;
    }

    // 5) 空行
    if (line === '') { out.push(''); continue; }

    // 6) 字幕行（带「（镜头K）」括注）→ 五区块 [字幕] 行（第95轮）
    m = line.match(/^字幕\s*\d*\s*（镜头(\d+)）\s*[：:]?\s*(.*)$/);
    if (m) {
      const k = parseInt(m[1], 10);
      const st = shotStarts[k - 1];
      const rest2 = m[2] || '';
      const qm = rest2.match(/"([^"]*)"|“([^“”]*)”|「([^「」]*)」|『([^『』]*)』/);
      if (st != null && qm) {
        const text2 = (qm[1] ?? qm[2] ?? qm[3] ?? qm[4] ?? '').trim();
        const spk = rest2.slice(0, qm.index).replace(/[，,]\s*$/, '').trim();
        if (!inSubtitle) { out.push('[字幕]'); inSubtitle = true; }
        out.push(`${+st.toFixed(1)}: ${spk} "${text2}" dur=${speechSeconds(text2)}`);
        continue;
      }
      // 括注缺镜或无引号文本：注释保留不丢
      out.push(`# ${line}`);
      continue;
    }

    // 7) 其余行（字幕/散文）→ 注释保留，不丢
    out.push(`# ${line}`);
  }

  return out.join('\n');
}

export function parseBlocks(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, blockData: null, error: '输入为空' };
  }
  // ★ 第233轮桥接：自由方言 → 五区块预处理（五区块文本零改动返回）
  const normalized = normalizeStoryboardDialect(text);
  let bd;
  try {
    bd = parseMacroLanguage(normalized);
  } catch (e) {
    return { ok: false, blockData: null, error: '解析异常：' + e.message };
  }
  if (!bd || typeof bd !== 'object') {
    return { ok: false, blockData: null, error: '解析未产出结构' };
  }
  // 有效判据：至少有场景、角色或镜头之一
  const hasCamera = Array.isArray(bd.camera) && bd.camera.length > 0;
  const hasChars = Array.isArray(bd.characters) && bd.characters.some(c => c && c.skin);
  const hasScene = bd.scene && bd.scene.type;
  if (!hasCamera && !hasChars && !hasScene) {
    return { ok: false, blockData: null, error: '未解析出任何有效区块（场景/人物/镜头）' };
  }
  // r244·方向3遗留5：parseMacroLanguage 只跳过 `//`（macro-system.js 注释约定），
  // [场景] 段内的 `#` 注释行被静默丢弃。预扫 `#` 行作为氛围白描挂到 bd.sceneComments，
  // 只透传给故事散文，不发明宏参、不参与解析。
  // ★ 第233轮：改为扫 normalized（归一后的文本），这样自由方言转写后的 `# 镜头N: desc`
  //   也能被收集（虽然在 [镜头] 段外不被收；此处保持原语义只收 [场景] 段内 # 行）。
  bd.sceneComments = _collectSceneComments(normalized);
  return { ok: true, blockData: bd, error: '' };
}

/**
 * ★ 第94轮 W4-A：分镜 → 镜头时间窗的**单一出口**（两种方言都能抽）。
 *
 * 存在理由（E11 实证）：API 2→3 的 `rawShots` 原先只由 parseShotLine 逐行抽取，
 *   五区块输入全不命中 ⇒ 重盖章跳过、时间门禁空转、且 ok:true 毫无提示。
 * 本函数把"分镜 → 时间窗"做成两种方言共用的出口，只**组合既有解析器**、
 *   不另写镜头行正则（不新建第二套解析器）。
 *
 * 优先分支（自由文本，精度最高）：parseShotLine 逐行解析 `镜头N (a-bs)：…`。
 *   不用 normalizeStoryboardDialect 转写后的 `dur=` 反推——那一步 dur 被 toFixed(1) 丢精度。
 * 五区块分支：parseBlocks(normText) → blockData.camera 的 {time, duration}：
 *   · 剔除 fade_in/fade_out（转场不是镜头，与 macro-ir.js TIMELINE_TRANSITIONS 同口径）；
 *   · 缺有效 dur 的镜头跳过并记 notes（不臆造默认 2s）。
 *
 * @param {string} rawText  分镜原文（自由文本或五区块）
 * @param {string} [normText] 已归一的五区块文本（调用方已有一份就传入，避免重复转换）
 * @returns {{windows:Array<{startT:number,endT:number,shotNo?:number}>, source:'freeform'|'blocks'|'none', notes:string[]}}
 */
export function extractShotWindows(rawText, normText) {
  const notes = [];
  const windows = [];
  const raw = String(rawText ?? '');
  // 优先分支：自由文本镜头行
  for (const line of raw.split('\n')) {
    const shot = parseShotLine(line);
    if (shot && Number.isFinite(shot.startT) && Number.isFinite(shot.endT)) {
      windows.push({ startT: shot.startT, endT: shot.endT, shotNo: shot.shotNo });
    }
  }
  if (windows.length > 0) return { windows, source: 'freeform', notes };
  // 五区块分支：[镜头] 段 camera 项的 time/duration
  const norm = (typeof normText === 'string' && normText) ? normText : normalizeStoryboardDialect(raw);
  const parsed = parseBlocks(norm);
  if (parsed.ok && Array.isArray(parsed.blockData.camera)) {
    for (const cm of parsed.blockData.camera) {
      if (!cm || typeof cm !== 'object') continue;
      if (cm.type === 'fade_in' || cm.type === 'fade_out') continue;   // 转场不是镜头
      if (typeof cm.time === 'number' && Number.isFinite(cm.time)
        && typeof cm.duration === 'number' && Number.isFinite(cm.duration) && cm.duration > 0) {
        windows.push({ startT: cm.time, endT: +(cm.time + cm.duration).toFixed(2) });
      } else {
        notes.push(`镜头 time=${cm.time} 缺有效 dur，时间窗不完整（不臆造默认值）`);
      }
    }
    if (windows.length > 0) {
      windows.sort((a, b) => a.startT - b.startT);
      return { windows, source: 'blocks', notes };
    }
  }
  return { windows: [], source: 'none', notes };
}

/** 预扫 [场景] 段内的 `#` 注释行（取 `#` 之后纯文本）；段外 `#` 行不收。 */
function _collectSceneComments(text) {
  const out = [];
  let inScene = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (/^\[场景\]/.test(line)) { inScene = true; continue; }
    if (/^\[/.test(line) && !/^\[场景\]/.test(line)) { inScene = false; continue; }
    if (inScene && line.startsWith('#')) {
      const note = line.replace(/^#+\s*/, '').trim();
      if (note) out.push(note);
    }
  }
  return out;
}

/**
 * 区块结构 + LLM 叙述 → 分镜 IR。
 *
 * 确定性部分（本函数）：scene.type / characters(skin,pos) / shots / actions / subtitles。
 * 叙述部分（narrative 参数，由 LLM 产出）：scene.mood/time/lighting、beats[]、visualContract、
 *   shotNotes（按 at 归并到 shots[].note）。
 *
 * 产出的 IR 直接喂 `irToStoryboardText`（其内部会再 normalize + validate）。
 *
 * @param {object} bd parseMacroLanguage 的返回
 * @param {object} [narrative] LLM 叙述
 * @returns {object} 分镜 IR（raw，未归一化）
 */
export function blockDataToStoryboardIR(bd, narrative = {}) {
  const nar = narrative && typeof narrative === 'object' ? narrative : {};

  // ── scene：确定性 type + LLM 叙述 ──
  const scene = { type: (bd.scene && bd.scene.type) || 'plains' };
  const ns = nar.scene && typeof nar.scene === 'object' ? nar.scene : {};
  if (ns.mood) scene.mood = String(ns.mood).slice(0, 40);
  if (ns.time) scene.time = String(ns.time).slice(0, 40);
  if (ns.lighting) scene.lighting = String(ns.lighting).slice(0, 40);
  // ★ r252·问题7：宏原文确定性环境参数（time/weather/fog/particles）挂 env 透传，
  //   供 E5 经 E6 中间件二次解析后由 facts 层中文化；LLM 叙述只进注释，不覆盖原值。
  const sc0 = (bd.scene && typeof bd.scene === 'object') ? bd.scene : {};
  const env = {};
  if (sc0.time) env.time = sc0.time;
  if (sc0.weather) env.weather = sc0.weather;
  if (typeof sc0.fog === 'number' && Number.isFinite(sc0.fog)) env.fog = sc0.fog;
  if (sc0.particles) env.particles = sc0.particles;
  if (Object.keys(env).length) scene.env = env;

  // ── characters + actions：确定性 ──
  const characters = [];
  const actions = [];
  const rawChars = Array.isArray(bd.characters) ? bd.characters : [];
  rawChars.forEach((c, ci) => {
    if (!c || typeof c !== 'object') return;
    const ch = {};
    if (c.skin) ch.skin = String(c.skin);
    if (Array.isArray(c.position)) ch.pos = c.position.map(Number);
    characters.push(ch);
    (Array.isArray(c.actions) ? c.actions : []).forEach(a => {
      if (!a || typeof a !== 'object') return;
      const act = { charIndex: ci, at: a.time, actionType: a.type };
      if (a.duration != null) act.dur = a.duration;
      if (a.target != null) act.target = a.target;
      // ★ 第243轮：字符串 path 也解析为 vec3，避免移动动作被 normalize 整条丢弃
      const parsedPath = _parseActionPath(a.path);
      if (parsedPath) act.path = parsedPath;
      if (a.speed != null) act.speed = a.speed;
      if (a.intensity != null) act.intensity = a.intensity;
      // ★ r252·E6：动作深参透传袋。分镜动作IR无独立槽，原样保留到动作行（宏键），
      //   供 3→2 往返与下游抽取读数，不从默认值臆造。
      //   · blend（过渡秒数，undefined=自动）、facing(face=固定朝向弧度)、
      //     startFacing(face_start=)/endFacing(face_end=移动类起止朝向)、variant(肢体变体)、
      //     handProps.left/right → hand_left=/hand_right=。
      const actExtras = {};
      if (typeof a.blend === 'number' && Number.isFinite(a.blend)) actExtras.blend = a.blend;
      if (typeof a.facing === 'number' && Number.isFinite(a.facing)) actExtras.face = a.facing;
      if (typeof a.startFacing === 'number' && Number.isFinite(a.startFacing)) actExtras.face_start = a.startFacing;
      if (typeof a.endFacing === 'number' && Number.isFinite(a.endFacing)) actExtras.face_end = a.endFacing;
      if (a.variant != null && a.variant !== '' && a.variant !== 'neutral') actExtras.variant = a.variant;
      if (a.handProps && typeof a.handProps === 'object') {
        if (a.handProps.left != null) actExtras.hand_left = a.handProps.left;
        if (a.handProps.right != null) actExtras.hand_right = a.handProps.right;
      }
      // ★ 分镜载体不承载（代码证据，刻意不进 extras、不臆造）：
      //   · position(pos=)：引擎动作发生点，分镜五区块无槽；
      //   · nodeId(nid=)/seqGroup(seq=)：节点稳定标识/挂载往返重映射的内部键，运行时生成；
      //   · blend2d：引擎2D摆位辅助{x,y}，非叙事必需（E4 prompt「不要产出」清单）；
      //   · joints/transition：仅 type=pose 的引擎专属，分镜不承载。
      if (Object.keys(actExtras).length) act.extras = actExtras;
      actions.push(act);
    });
  });

  // ── shots：确定性 + LLM 叙述（note）──
  const shotNotes = new Map();
  if (Array.isArray(nar.shotNotes)) {
    for (const sn of nar.shotNotes) {
      if (sn && sn.at != null) shotNotes.set(Number(sn.at), String(sn.note || '').slice(0, 120));
    }
  }
  const shots = [];
  const rawCam = Array.isArray(bd.camera) ? bd.camera : [];
  for (const cm of rawCam) {
    if (!cm || typeof cm !== 'object') continue;
    const s = { at: cm.time, cameraType: cm.type };
    if (cm.shotType != null && cm.shotType !== '') s.shotType = cm.shotType;
    if (cm.rig != null && cm.rig !== '') s.rig = cm.rig;
    // ★ r252·E6：主体兜底链 target= → subject=。旧实现只读 cm.target，shot/cut 的
    //   subject=（序列化 :598）被整条丢弃 ⇒ 改取 target 优先、subject 兜底。
    const subject = cm.target != null && cm.target !== '' ? cm.target
      : (cm.subject != null && cm.subject !== '' ? cm.subject : null);
    if (subject) s.subject = subject;
    if (cm.duration != null) s.dur = cm.duration;
    for (const k of ['relation', 'lens', 'view', 'support']) {
      if (cm[k] != null && cm[k] !== '') s[k] = cm[k];
    }
    // ★ 第248轮：显式机位数值回灌（原整段丢弃 ⇒ E6 宏→分镜丢 az/dist/elev，
    //   E5 经 E6 中转后也拿不到）。仅透传有限数，缺省省略，不臆造。
    for (const k of CAMERA_BASIC_KEYS) {
      if (typeof cm[k] === 'number' && Number.isFinite(cm[k])) s[k] = cm[k];
    }
    // ★ r252·E6·重点：终点机位三元组 az_end/dist_end/elev_end → 分镜IR azEnd/distEnd/elevEnd。
    //   旧 blockDataToStoryboardIR 未回灌（251轮登记的确定性丢弃项），归一化已接受别名。
    if (typeof cm.azimuthEnd === 'number' && Number.isFinite(cm.azimuthEnd)) s.azEnd = cm.azimuthEnd;
    if (typeof cm.distanceEnd === 'number' && Number.isFinite(cm.distanceEnd) && cm.distanceEnd > 0) s.distEnd = cm.distanceEnd;
    if (typeof cm.elevationEnd === 'number' && Number.isFinite(cm.elevationEnd)) s.elevEnd = cm.elevationEnd;

    // ★ r252·E6：镜头深参透传袋（分镜IR无独立槽的宏字段，原样保留到镜头行，宏键）。
    //   逐项确认映射，不写「其他按需透传」：
    //   · over(过肩角色代号) / anchor(部位锚点)：shot/cut 语义，IR 无槽 → extras
    //   · launchAz(发射相对角弧度, shot/cut) / launchAzEnd(终点发射相对角)：IR 无槽 → extras
    //   · group / subjects(汇流主体逗号分隔)：group/converge 语义，IR 无槽 → extras
    //   · to=[x,y,z](move目标机位) / lookAt=[x,y,z](注视点) / center=[x,y,z](环绕圆心)：绝对坐标，IR 无槽 → extras
    //   · radius(orbit环径/converge半径) / height(绝对世界Y) / angle(startAngle起始角)：orbit 深参，IR 无槽 → extras
    //   · offset=[x,y,z](follow相对偏移) / heightBias(converge叠加Y偏移) / easing(缓动名,仅converge编译透传) → extras
    //   · trajectory(中文轨迹展示词，move/orbit/follow 存盘往返展示，执行层不消费) → extras
    const camExtras = {};
    if (cm.over != null && cm.over !== '') camExtras.over = cm.over;
    if (cm.anchor != null && cm.anchor !== '') camExtras.anchor = cm.anchor;
    if (typeof cm.launchAz === 'number' && Number.isFinite(cm.launchAz)) camExtras.launchAz = cm.launchAz;
    if (typeof cm.launchAzEnd === 'number' && Number.isFinite(cm.launchAzEnd)) camExtras.launchAzEnd = cm.launchAzEnd;
    if (cm.group != null && cm.group !== '') camExtras.group = cm.group;
    if (cm.subjects != null && cm.subjects !== '') camExtras.subjects = cm.subjects;
    if (Array.isArray(cm.to)) camExtras.to = cm.to;
    if (Array.isArray(cm.lookAt)) camExtras.lookAt = cm.lookAt;
    if (Array.isArray(cm.center)) camExtras.center = cm.center;
    if (typeof cm.radius === 'number' && Number.isFinite(cm.radius)) camExtras.radius = cm.radius;
    if (typeof cm.height === 'number' && Number.isFinite(cm.height)) camExtras.height = cm.height;
    if (typeof cm.startAngle === 'number' && Number.isFinite(cm.startAngle)) camExtras.angle = cm.startAngle;
    if (Array.isArray(cm.offset)) camExtras.offset = cm.offset;
    if (typeof cm.heightBias === 'number' && Number.isFinite(cm.heightBias)) camExtras.heightBias = cm.heightBias;
    if (cm.easing != null && cm.easing !== '') camExtras.easing = cm.easing;
    if (cm.trajectory != null && cm.trajectory !== '') camExtras.trajectory = cm.trajectory;
    // —— 【第52轮】构图三键 ——
    //   ★ 问题：`fx=` / `fov=` / `side=` 是第51轮新加的宏键，代码侧（macro-system.js 解析器、
    //     执行层、契约简要）都能读写，但**本透传袋的白名单不含它们** ⇒ 宏→分镜整条逆推
    //     静默丢弃。丢的后果不是「少个数字」：`fx` 是构图偏心的唯一载体，丢了之后
    //     逆推出的镜头行再正推回宏，构图就回到「主体居中」，与用户看到的成片不符。
    //   ★ 为什么放进 extras 而不是加独立槽：分镜 IR（`13-分镜格式契约.md`）的镜头槽是
    //     叙事语言（谁、多远、多高），构图偏心是**投影参数**，性质与 over/launchAz 同类。
    //     加槽会逼所有正向管线（LLM 生成分镜）也产出它，而模型没有依据写 `fx`。
    //   ★ 取值范围按写入端（combo-presets.mjs）的实际产出收紧，不做宽松放行：
    //     framex ∈ [-1,1] 且非 0 才有意义；fov > 0；side 只有两个字面量。
    //     越界值不放行 —— 放行等于把非法值带进执行层，那里会静默忽略，用户查不出来。
    //   ★★ extras 的键必须是**宏键**，不是 IR 字段名。这里写 `fx` 而不是 `framex`：
    //     extrasTokens 把键原样拼成 `key=值`，写 `framex=0.2` 出去的镜头行，
    //     parseCameraLine 的正则是 `/fx\s*=/`，读不回来 ⇒ 往返断在键名上。
    //     同一条规则已体现在 down 的 `startAngle → angle`（:398）：
    //     IR 字段名 startAngle、宏键 angle。两套命名必须有一处转写。
    if (typeof cm.framex === 'number' && Number.isFinite(cm.framex)
        && cm.framex >= -1 && cm.framex <= 1 && cm.framex !== 0) camExtras.fx = cm.framex;
    if (typeof cm.fov === 'number' && Number.isFinite(cm.fov) && cm.fov > 0 && cm.fov < 180) camExtras.fov = cm.fov;
    if (cm.side === 'left' || cm.side === 'right') camExtras.side = cm.side;
    // ★ 分镜载体不承载（代码证据，刻意不进 extras、不臆造）：
    //   · rigParams(UI幅度覆盖{total,amp})：仅 rig 型序列化、LLM 不产出（macro-ir.js schema、
    //     E4 prompt「rigParams 由建模滑杆写入，LLM 不产出，省略」）；
    //   · attachTo(挂载动作节点ID)：内部指针，供 nid 往返重映射，运行时生成；
    //   · isMovement(moves=1)：编译期由主体移动动作派生，非显式输入。
    if (Object.keys(camExtras).length) s.extras = camExtras;

    const note = shotNotes.get(Number(cm.time));
    if (note) s.note = note;
    shots.push(s);
  }

  // ── subtitles：确定性 ──
  const subtitles = (Array.isArray(bd.subtitles) ? bd.subtitles : []).map(s => {
    const o = { at: s.time, speaker: s.speaker, text: s.text };
    if (s.duration != null) o.dur = s.duration;
    return o;
  });

  // ── beats / visualContract：LLM 叙述（可为空）──
  const beats = Array.isArray(nar.beats) ? nar.beats : [];
  let visualContract = null;
  if (nar.visualContract && typeof nar.visualContract === 'object') {
    visualContract = nar.visualContract;
  }

  return { scene, characters, beats, shots, actions, subtitles, visualContract };
}

/**
 * 区块结构 → 人类可读时间线文本（喂 LLM prompt）。
 * 目的：让 LLM 看到「谁在什么时刻做了什么 + 镜头怎么走」，而不是裸 JSON。
 * @param {object} bd
 * @returns {string}
 */
export function describeBlocks(bd) {
  const L = [];
  // ★ 第243轮：场景行带上氛围（时间/天气/雾/粒子，sceneAtmosphereLabels 单一真值），
  //   否则下游 LLM 只看到 type=castle，会自由编造与输入矛盾的时间/天气（如输入 night/rain
  //   却被写成「白天·自然光」）。
  if (bd.scene && bd.scene.type) {
    const atmos = _sceneAtmosphereCn(bd.scene);
    L.push(`场景：${sceneTypeLabel(bd.scene.type)}${atmos.length ? '（' + atmos.join('、') + '）' : ''}`);
  }
  if (bd.duration != null) L.push(`总时长：${bd.duration}s`);
  L.push('');

  L.push('【人物与动作】');
  for (const c of (Array.isArray(bd.characters) ? bd.characters : [])) {
    if (!c) continue;
    const acts = (Array.isArray(c.actions) ? c.actions : [])
      .map(a => {
        // ★ r252·E3：动作行补 intensity（旧只拼 type+duration，力度丢失 ⇒ LLM 无法散文化）。
        //   阈值口径（任务书）：≥0.7 用力地 / ≤0.4 轻轻地 / 中间(0.4<v<0.7) 适中地；
        //   同时保留数值力度（力度=0.8），供 LLM 转述强弱；无 intensity 不加状语，不臆造。
        let t = `${a.time}s ${a.type}`;
        if (a.duration != null) t += `持续${a.duration}秒`;
        if (typeof a.intensity === 'number' && Number.isFinite(a.intensity)) {
          const word = a.intensity >= 0.7 ? '用力地' : a.intensity <= 0.4 ? '轻轻地' : '适中地';
          t += `，${word}力度${a.intensity}`;
        }
        if (a.target) t += `→${a.target}`;
        return t;
      })
      .join('，');
    L.push(`- 人物${c.id}（${c.skin || '?'}）${acts ? '：' + acts : '（无动作）'}`);
  }
  L.push('');

  L.push('【镜头时间线】');
  for (const cm of (Array.isArray(bd.camera) ? bd.camera : [])) {
    if (!cm) continue;
    const bits = [`${cm.time}s`, cm.type];
    if (cm.shotType) bits.push(`景别=${cm.shotType}`);
    if (cm.target) bits.push(`对准=${cm.target}`);
    if (cm.rig) bits.push(`运镜=${cm.rig}`);
    // ★ 第243轮：补出 view/lens/support —— 原时间线只给 shotType/rig/relation，
    //   LLM 看不到视角（high/low/level），无法把观察角度转成叙事表达。
    if (cm.view) bits.push(`视角=${cm.view}`);
    if (cm.lens) bits.push(`镜头=${cm.lens}`);
    if (cm.support) bits.push(`机位=${cm.support}`);
    if (cm.relation) bits.push(`关系=${cm.relation}`);
    // ★ 第248轮：显式机位数值进入时间线（原 describeBlocks 只给定性键，
    //   E3 分镜→故事 LLM 看不到距离/方位/俯仰数值 ⇒ 无法转述）。
    if (typeof cm.distance === 'number') bits.push(`距离=${cm.distance}`);
    if (typeof cm.azimuth === 'number') bits.push(`方位=${cm.azimuth}`);
    if (typeof cm.elevation === 'number') bits.push(`俯仰=${cm.elevation}`);
    if (cm.duration != null) bits.push(`持续=${cm.duration}s`);
    L.push('- ' + bits.join(' '));
  }

  if (Array.isArray(bd.subtitles) && bd.subtitles.length) {
    L.push('');
    L.push('【字幕】');
    for (const s of bd.subtitles) L.push(`- ${s.time}s 人物${s.speaker}：${s.text}`);
  }
  return L.join('\n');
}

/**
 * 区块结构 → 紧凑事实对象（喂 LLM prompt 或做校验）。
 * @param {object} bd
 * @returns {object}
 */
export function blockDataToStoryFacts(bd) {
  const characters = (Array.isArray(bd.characters) ? bd.characters : [])
    .filter(c => c && c.skin)
    .map(c => ({
      id: c.id,
      skin: c.skin,
      actionCount: (Array.isArray(c.actions) ? c.actions : []).length,
      actionTypes: [...new Set((Array.isArray(c.actions) ? c.actions : []).map(a => a.type))],
    }));
  return {
    scene: (bd.scene && bd.scene.type) || null,
    duration: bd.duration != null ? bd.duration : null,
    characterCount: characters.length,
    characters,
    shotCount: (Array.isArray(bd.camera) ? bd.camera : []).length,
    subtitleCount: (Array.isArray(bd.subtitles) ? bd.subtitles : []).length,
  };
}

/**
 * 角色显示名（沿用既有规则，不新建第二套）。
 * @param {string} id 宏里的角色 id（'A'/'B'/数字/中文名/skin 名）
 */
function _roleName(id) {
  if (id === 'A') return '英雄';
  if (id === 'B') return '对手';
  if (!id) return '有人';
  // speaker 可能是 skin 名（hero）或宏里直接写的中文名（英雄）—— 后者不再加「人物」前缀
  if (/[\u4e00-\u9fa5]/.test(String(id))) return String(id);
  return `人物${id}`;
}

/** 强度 → 力度状语（阈值派生，不新建动作表；null 不加状语） */
function _intensityAdverb(v) {
  if (v == null) return '';
  if (v >= 0.9) return '用力地';
  if (v >= 0.7) return '自然地';
  if (v <= 0.6) return '轻轻地';
  return '';
}

/** 单个动作 → 中文短语（target 的介词按「是否移动类动作」分流，用既有 isMovementAction 判定，不新建映射表） */
function _actionPhrase(it) {
  const adv = _intensityAdverb(it.intensity);
  // ★ r248·方向5：动作显式 dur → 「，持续N秒」尾缀（散文可承载秒数；无 dur 不加）。
  const durClause = (typeof it.duration === 'number' && it.duration > 0) ? `，持续${it.duration}秒` : '';
  // face（面向/转向）：needsTarget 但语义是「转向某人」，不走「对着X面向」的别扭句式
  if (it.actionType === 'face') {
    return it.targetName ? `转向${it.targetName}${durClause}` : `转过身来${durClause}`;
  }
  if (!it.targetName) return adv ? `${adv}${it.verb}${durClause}` : `${it.verb}${durClause}`;
  const core = it.movement ? `${it.verb}至${it.targetName}` : `对着${it.targetName}${it.verb}`;
  return adv ? `${adv}${core}${durClause}` : `${core}${durClause}`;
}

// ── r243 方向3/5 · 镜头参数 → 叙事化短语（只做「画面/视角」白描，不搬技术词）──────────
// 景别 cn（SHOT_LEXICON）→ 白描；视角 view；运镜 cn（RIG_LEXICON）→ 白描；主体关系 cn → 白描。
// 刻意避开 R2/E3 禁词：镜头/景别/运镜/机位/推拉/拉镜/trajectory=/dur=/shot=/cut/move。
// ★ 第68轮（01号工单）：机器标签出口闸门——共享谓词。两道闸（切原子 / 拼句出口）必须共用
//   这一份判断，不许各写一份（工单 §7 风险二）。结构判断，不按字符黑名单：
//   键为英文标识符或 ≤4 个汉字、值为非空且不含结构分隔符的「键=值」片段才判机器标签。
//   「1+1=2」的键以数字开头且含「+」⇒ 两种形态都不命中（工单 §7-1 正文保护）。
export function isMachineLabelToken(tok) {
  const t = String(tok || '').trim();
  if (!t) return false;
  return /^[A-Za-z_][A-Za-z0-9_-]*=[^\s]+$/.test(t) || /^[\u4e00-\u9fa5]{1,4}=[^\s（(，,|；;]+/.test(t);
}

/** 剥内联机器标签（「器械=locked_off，关系=holds，锚点=头」「… 锚点=手」），返回剥后的散文 */
export function stripInlineMachineLabels(text) {
  return String(text || '')
    .replace(/\s*[A-Za-z_][A-Za-z0-9_-]*=[^\s（(，,|；;]+/g, '')
    .replace(/\s*[\u4e00-\u9fa5]{1,4}=[^\s（(，,|；;]+/g, '')
    .replace(/^[，,、；;\s]+/, '')
    .replace(/[，,、；;\s]+$/, '')
    .replace(/[，,、；;]{2,}/g, '，')
    .trim();
}

// ★ 第66轮（两表合一）：SHOT_CN_PHRASE（本表，15 键一对一）与 translation-agent.js 的
//   SHOT_PHRASE（第65轮改一对多）是同一概念两张表，违反「同一概念一张表」。收敛为本表：
//   22 键并集（含自由文本拼 alias 微距/插入/过肩 与 lexicon cn 拼写 微距景别/插入镜头），
//   每键 2-3 个语义等价变体，首位恒为原一对一白描 ⇒ 单次出现产物与改前逐字一致。
//   本文件 export 真源，translation-agent.js 改 import（依赖已互引，无新增环）。
//   取用口径两路同款：按该景别本轮第 n 次出现取模轮换（计数器在 _renderCameraBlock 重置）。
export const SHOT_PHRASE = {
  '大远景': ['视野在天地间全面铺开', '天地占满画面，人物只剩一个小点', '镜头放到最远，收进整片天地'],
  '极远景': ['视野在天地间全面铺开', '天地占满画面，人物只剩一个小点', '镜头放到最远，收进整片天地'],
  '远景': ['画面拉开，展现开阔环境', '镜头退远，环境先于人出现', '画面从远处收进整片场景'],
  '全景': ['画面展开人物与周遭环境', '人物全身入画，四周留出环境', '镜头收回全身，环境随人入画'],
  '中远景': ['画面带出人物与环境的关系', '人与环境各占一半画面', '镜头中距离取景，人物与四周同框'],
  '中景': ['画面展现人物周身', '画面收进人物膝上身形', '人物半身入画，四周留有余地'],
  '中近景': ['画面停在人物半身', '镜头收近一档，胸像入画', '人物胸部以上占满画面'],
  '近景': ['画面贴近人物', '镜头再收近一档，肩部以上入画', '人物肩像入画，背景向后退去'],
  '特写': ['画面聚焦人物面部', '镜头推到脸前，只留表情', '面孔占满画面'],
  '大特写': ['画面推到人物细微之处', '镜头顶到细节跟前，局部占满画面'],
  '极特写': ['画面推到人物细微之处', '镜头顶到细节跟前，局部占满画面'],
  '过肩镜头': ['从对方肩后望去', '越过一个肩膀看另一人', '肩膀入画作前景，视线落向对面的人'],
  '过肩': ['从对方肩后望去', '越过一个肩膀看另一人', '肩膀入画作前景，视线落向对面的人'],
  // 仰角/俯角/鸟瞰 自身已含视角语义，命中时不再叠加 VIEW_PHRASE 的重复从句（两路同口径）
  '仰角': ['自下而上仰望人物', '镜头压低，从下往上取人'],
  '俯角': ['从高处俯瞰人物', '镜头抬高，自上而下看人'],
  '鸟瞰': ['从高处俯瞰整片场地', '镜头垂直向下，场地尽收'],
  '主观视点': ['以人物的视角观看', '画面即人物眼中景象'],
  '微距': ['画面贴近细微之处', '镜头贴到物件表面，细节放大'],
  '微距景别': ['画面贴近细微之处', '镜头贴到物件表面，细节放大'],
  '插入': ['画面切入一处细节', '镜头短暂离开人物，只拍相关物'],
  '插入镜头': ['画面切入一处细节', '镜头短暂离开人物，只拍相关物'],
  '侧面': ['从侧面勾勒人物轮廓', '镜头移到人物身侧，剪影入画'],
};
const VIEW_PHRASE = { high: '从高处俯瞰', low: '自下而上仰望' };
const RIG_CN_PHRASE = {
  '推近': '画面渐渐靠近',
  '拉远': '画面渐渐拉开',
  '左摇': '画面缓缓向左扫视',
  '右摇': '画面缓缓向右扫视',
  '弧线环绕': '画面绕着人物缓缓转动',
  '螺旋升': '画面盘旋升高',
  '升机': '画面向上升起',
  '揭示': '画面缓缓展开',
};
const RELATION_CN_PHRASE = {
  '旁观': '以旁观的视角',
  '跟随': '画面跟在人物身后',
  '引导': '画面迎面引导',
  '发现': '与人物一同发现',
  '静止守候': '静静守候在一旁',
  '前景遮挡': '隔着前景窥视',
};

/**
 * 器械 id → 中文白描括注（第91轮·09-U3 迁入：单一真源）。
 *
 * ★ 迁移史：此前 05（local/storyboard_to_story.js）与 09（local/macro_to_story.js）
 *   各自手抄一份 `_supportPhrase`，措辞逐字相同但来源是两个文件——改一处漏一处
 *   （09 指导文件 §6 K3 实证）。现收口为本导出，两文件改 import，措辞逐字不变。
 * ★ 与 relation 白描（上方 _cameraPhrase / RELATION_CN_PHRASE）同文件：
 *   器械与关系是「抽象时必须保住的拍摄信息」的两半，白描来源从此同源。
 * ★ 不发明新词：label 取 CAMERA_SUPPORT[supportId].label 实值；未知 id 返回空串
 *   （调用方按空串跳过追加，不猜不兜底）。
 * @param {string} supportId CAMERA_SUPPORT 的键（handheld/slider/…）
 * @returns {string} 「（采用XX拍摄）」或空串
 */
export function supportPhrase(supportId) {
  const def = CAMERA_SUPPORT[supportId];
  if (!def) return '';
  return `（采用${def.label}拍摄）`;
}

/** 单个镜头事件 → 一条白描短语（无可叙事项返回 null） */
function _cameraPhrase(cm) {
  const parts = [];
  // r244·方向5遗留3：orbit 此前无运镜词典条目，整条事件静默丢弃。
  //   复用 RIG_CN_PHRASE['弧线环绕'] 白描（不新造词典）；radius/center/height/startAngle
  //   属坐标参数，叙事散文无槽位 ⇒ 载体不承载，不回显。
  if (cm.type === 'orbit') {
    parts.push(RIG_CN_PHRASE['弧线环绕'] || '画面绕着人物缓缓转动');
  }
  // follow（第三人称跟随）非 rig 运镜，词典无条目，给固定白描。
  if (cm.type === 'follow') parts.push('画面跟在人物身后移动');
  if (cm.shotType) {
    // r245·方向5：宏小写 shot 值（wide/close/ots/low_angle…）lookupLexicon 直接查不到，
    // 先原样/大写试查，再经 SHOT_MACRO_SHOT 反向得大写词典 key，最后取 cn 配白描。
    let lex = lookupLexicon(cm.shotType) || lookupLexicon(String(cm.shotType).toUpperCase());
    if (!lex) {
      const upper = Object.entries(SHOT_MACRO_SHOT).find(([, v]) => v === cm.shotType)?.[0];
      if (upper) lex = lookupLexicon(upper);
    }
    const cn = lex && lex.cn;
    // ★ 第66轮：一对多取用，与 translation-agent.js 自由文本路径同口径。
    //   按该景别本轮第 n 次出现取模轮换（计数器见 _renderCameraBlock，每次转换重置）。
    if (cn && SHOT_PHRASE[cn]) {
      const variants = SHOT_PHRASE[cn];
      const n = shotPhraseSeen.get(cn) || 0;
      shotPhraseSeen.set(cn, n + 1);
      parts.push(variants[n % variants.length]);
    }
  }
  if (cm.view && VIEW_PHRASE[cm.view]) parts.push(VIEW_PHRASE[cm.view]);
  if (cm.rig) {
    const lex = lookupLexicon(cm.rig);
    const cn = lex && lex.cn;
    if (cn && RIG_CN_PHRASE[cn]) parts.push(RIG_CN_PHRASE[cn]);
  }
  if (cm.relation) {
    const lex = lookupLexicon(cm.relation);
    const cn = lex && lex.cn;
    if (cn && RELATION_CN_PHRASE[cn]) parts.push(RELATION_CN_PHRASE[cn]);
  }
  if (typeof cm.distance === 'number') {
    // ★ r248·方向5：保留显式距离数值（定性档 + 距人物N米），原实现只折叠成定性档、丢数值。
    const band = cm.distance <= 3 ? '贴近人物' : cm.distance <= 6 ? '停在近处' : cm.distance <= 12 ? '保持适中距离' : '退到远处';
    parts.push(`${band}（距人物${cm.distance}米）`);
  }
  // ★ r248·方向5：方位角弧度 → 定性方位（≈0 迎面 / ≈90° 侧面 / ≈180° 对面）；散文不回显弧度数值。
  // ★ 第249轮·框架3/5：补 az≈0 迎面分支（原漏 0，正面被当默认略过）。
  if (typeof cm.azimuth === 'number') {
    if (Math.abs(cm.azimuth) < 0.2) parts.push('迎面观察');
    else if (Math.abs(Math.abs(cm.azimuth) - Math.PI / 2) < 0.2) parts.push('从侧面观察');
    else if (Math.abs(Math.abs(cm.azimuth) - Math.PI) < 0.3) parts.push('从对面观察');
  }
  // ★ r248·方向5：俯仰角仅在无显式 view 时按正负给定性俯/仰（不回显角度数值）。
  if (!cm.view && typeof cm.elevation === 'number') {
    if (cm.elevation > 0) parts.push('从高处俯瞰');
    else if (cm.elevation < 0) parts.push('自下而上仰望');
  }
  return parts.length ? parts.join('，') : null;
}

/** 镜头数组 → 收尾白描段（去重；无事件返回空串） */
// ★ 第66轮：景别白描轮换计数器。每次转换（本函数入口）重置 ⇒ 确定性不变：同输入同产物。
const shotPhraseSeen = new Map();
function _renderCameraBlock(camera) {
  shotPhraseSeen.clear();
  const phrases = [];
  for (const cm of (Array.isArray(camera) ? camera : [])) {
    const p = _cameraPhrase(cm);
    if (p && !phrases.includes(p)) phrases.push(p);
  }
  if (!phrases.length) return '';
  // ★ r248：多个白描短语本身以「画面」开头时，外层前缀会叠出「画面画面…」，剥掉一个重复前缀。
  const joined = phrases.join('；').replace(/^画面/, '');
  return `画面${joined}。`;
}

/**
 * ★★ 「分镜格式」判据的**唯一真值源**（第227轮 · C-2 收敛）
 *
 * 收敛前有 **3 份口径不一致的副本**：
 *   · `local/storyboard_to_macro.js:17-18` —— 大小写不敏感 + 认 `[scene]`/`[角色A]` 变体 + 自由文本判据
 *   · `translation-engine.js:319`          —— 只认 `[场景]` + `[人物A]`（无变体、无 i  flag）
 *   · `translation-agent.js:1242`          —— 同上一版
 * ⇒ 同一份文本在三个调用点可能被判成不同格式（静默分叉）。
 *
 * 本处以**超集**口径统一（= 副本1，因为它是最晚加入且最有意的判据）：
 *   · 结构化：同时出现场景块与人物A块（块名允许中英/角色变体、大小写不敏感）；
 *   · 自由文本：出现「镜头N (」行。
 *   ★ 行为变化说明：副本2/3 变严为变宽 —— 含 `[scene]`/`[角色A]` 的输入现在会正确走结构化路径
 *     （此前被当成自由文本）。这属于修正，非回归；已由全量回归 + 专项断言验证。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isStructuredStoryboard(text) {
  if (typeof text !== 'string' || !text) return false;
  const hasScene = /\[\s*(?:场景|scene)\s*\]/i.test(text);
  const hasCharA = /\[\s*(?:人物|角色)\s*A\s*\]/i.test(text);
  return hasScene && hasCharA;
}

// ★ 第87轮 E5：区块头行白名单（结构化/宏区块分支选择器）。
//   与 isStructuredStoryboard 同源口径，区块头名允许中英/角色变体。
//   供 local 分支选择器调用；转换器不另写第二份区块头判定正则（唯一入口）。
const BLOCK_HEAD_RE = /^\s*\[(?:场景|scene|人物A|角色A|人物B|角色B|镜头|camera|字幕|subtitle)\]\s*$/m;

/**
 * 输入是否含结构化/宏区块头行（分支选择器，非完整方言判定）。
 * 与 `isStructuredStoryboard` 区分：后者要求场景块 + 人物A块同时出现；
 * 本谓词只判是否出现白名单区块头，供区块解析分支选用。
 * @param {string} text
 * @returns {boolean}
 */
export function hasBlockHead(text) {
  if (typeof text !== 'string' || !text) return false;
  return BLOCK_HEAD_RE.test(text);
}

/**
 * 是否为「自由文本分镜」（`镜头N (…` 行）。
 * 与 `isStructuredStoryboard` 并列，供「两者都不满足 ⇒ 显式失败」的门禁使用。
 * @param {string} text
 * @returns {boolean}
 */
export function isFreeformStoryboard(text) {
  if (typeof text !== 'string' || !text) return false;
  return /^\s*镜头\s*\d+\s*[（(]/m.test(text);
}

/**
 * 区块结构 → 叙事事实层（确定性，无 LLM）。
 *
 * 存在理由（第226轮判定：local 2→1 的**算法本身有缺失**）：
 *   旧实现 `blockDataToStory` 是「把区块字段直接拼成句子」，缺一层**事实抽取** ⇒
 *   · 场景中文名丢失（输出 `故事发生在plains`）；
 *   · 场景氛围（time/weather/fog/particles）**完全不用**（bd 里有，旧实现不读）；
 *   · 动作按角色分组输出，**不按时间排序** ⇒ 叙事顺序与演出顺序不一致；
 *   · target 直接黏在动词后（`挥手B`）。
 *
 * 本函数把区块拍平成「场景 + 角色 + 一条按时间排序的事件流」，供 `renderStoryFromFacts` 渲染。
 *
 * ★ 不引入任何新映射表：
 *   · 场景中文名   → node-registry.js `sceneTypeLabel`（第227轮单一真值源）
 *   · 氛围标签     → node-registry.js SCENE_TIME/WEATHER/PARTICLE_LABELS 词典 + 本文件扩展表（_sceneAtmosphereCn）
 *   · 动作中文动词 → ACTIONS[type].cn[0]（既有 ACTION_CN）
 *   · 角色名       → 沿用 _roleName 既有规则
 *
 * ★ **诚实边界**：facts **不含情绪/情感弧线** —— `bd` 里没有情绪字段
 *   （情绪来源是 LLM 叙述或故事原文启发式，属 api 侧 plan.beats 的职责）。
 *   本层只承载「谁 / 在哪 / 何时 / 做了什么 / 说了什么」这些**结构里真实存在**的信息，不编造。
 *
 * @param {object} bd parseMacroLanguage 的返回
 * @returns {object|null} facts；bd 无效时返回 null
 */
export function blockDataToFacts(bd) {
  if (!bd || typeof bd !== 'object') return null;

  const sc = bd.scene && typeof bd.scene === 'object' ? bd.scene : {};
  const atmos = _sceneAtmosphereCn(sc);
  const timeRaw = sc.time || sc.timeOfDay || null;
  const scene = {
    type: sc.type || null,
    label: sc.type ? sceneTypeLabel(sc.type) : null,
    time: timeRaw ? (SCENE_TIME_LABELS[timeRaw] || timeRaw) : null,
    atmosphere: atmos,
    // r244·方向3遗留5：[场景] 段 `#` 注释白描（parseBlocks 预扫），原样并列，不解释
    notes: Array.isArray(bd.sceneComments) ? bd.sceneComments.slice(0, 4) : [],
    duration: typeof bd.duration === 'number' ? bd.duration : null,
  };

  // 角色名寻址表：id 与 skin 都可作为 target 的别名（宏里 target 两种写法都出现过）
  const nameById = new Map();
  const characters = [];
  for (const c of (Array.isArray(bd.characters) ? bd.characters : [])) {
    if (!c || typeof c !== 'object') continue;
    const id = c.id != null ? String(c.id) : '';
    const name = _roleName(id);
    if (id) nameById.set(id, name);
    if (c.skin) nameById.set(String(c.skin), name);
    characters.push({
      id, name, skin: c.skin || null,
      actionCount: (Array.isArray(c.actions) ? c.actions : []).length,
    });
  }
  // target → 角色显示名。寻址顺序：显式别名表 → 单字母角色位次（A/B/…）→ 原值
  //   （原值可能是道具/位置名，不能一律套 `人物X` 前缀 —— 那会编造出不存在的角色）
  const resolveTarget = (t) => {
    const s = String(t);
    if (nameById.has(s)) return nameById.get(s);
    if (/^[A-Za-z]$/.test(s)) return _roleName(s);
    return s;
  };

  // 事件流：动作 + 字幕混排，按 at 升序（显式稳定：V8 对 >10 元素不保证排序稳定）
  const raw = [];
  let seq = 0;
  for (const c of (Array.isArray(bd.characters) ? bd.characters : [])) {
    if (!c || typeof c !== 'object') continue;
    const id = c.id != null ? String(c.id) : '';
    for (const a of (Array.isArray(c.actions) ? c.actions : [])) {
      if (!a || typeof a !== 'object' || !a.type) continue;
      const tName = a.target != null ? resolveTarget(a.target) : null;
      raw.push({
        _seq: seq++,
        at: typeof a.time === 'number' ? a.time : null,
        kind: 'action',
        // ★ 第28轮：角色位随事件下行。剧本项的人物行要标 [A]，抽帧行时才能把
        //   「英雄点头」与「对手点头」区分开。缺 actorId 时下游退化，不猜。
        actorId: id,
        actorName: _roleName(id),
        // ★ 第30轮 N-32：nodeId 随事件下行，成为抽行的第一定位键。
        //   宏里的 nid= 由 parseMacroLanguage 解析到 actions[].nodeId，本层原来没接，
        //   于是抽行只能靠「角色位 + 动作名 + kind + 序号」四个名字定位。
        //   四个名字都不唯一：同镜同角色同名动作做两次，两行同名不同文本，只能返空。
        //   nodeId 一个 node 对应一个动作、一行，按它找必然唯一。
        //   缺值写空串，下游退回名字通道，不猜。
        nodeId: a.nodeId == null ? '' : String(a.nodeId),
        actionType: String(a.type),
        verb: ACTION_CN[a.type] || String(a.type),
        movement: isMovementAction(String(a.type)),
        targetName: tName,
        // ★ r243 方向5：强度采入事实层（叙事化为力度状语）；时长/dur 不进叙事（技术参数，
        //   叙事载体不承载，避免把 dur= 碎词搬进故事）。
        // ★ r248·方向5：动作 dur 采入事实层，叙事化为「持续N秒」（散文可承载秒数，原实现丢弃）。
        intensity: typeof a.intensity === 'number' ? a.intensity : null,
        duration: typeof a.duration === 'number' ? a.duration : null,
      });
    }
  }
  for (const s of (Array.isArray(bd.subtitles) ? bd.subtitles : [])) {
    if (!s || typeof s !== 'object' || !s.text) continue;
    const sid = s.speaker != null ? String(s.speaker) : '';
    raw.push({
      _seq: seq++,
      at: typeof s.time === 'number' ? s.time : null,
      kind: 'line',
      actorId: sid,
      actorName: nameById.get(sid) || _roleName(sid),
      text: String(s.text),
    });
  }
  raw.sort((x, y) => {
    const ax = x.at == null ? Infinity : x.at;
    const ay = y.at == null ? Infinity : y.at;
    if (ax !== ay) return ax - ay;
    return x._seq - y._seq;
  });
  const timeline = raw.map(({ _seq, ...rest }) => rest);

  // ★ r243 方向3/5 · 镜头参数采集（原 facts 层整体丢弃 bd.camera）：
  //   景别/视角/距离/方位/俯仰/运镜/主体关系/焦段/器械 原样进入 facts.camera，
  //   由 renderStoryFromFacts 做叙事化回显（不直接搬英文键/技术词）。
  const camera = (Array.isArray(bd.camera) ? bd.camera : [])
    .filter(cm => cm && typeof cm === 'object')
    .map(cm => ({
      at: typeof cm.time === 'number' ? cm.time : null,
      type: cm.type || null,
      shotType: cm.shotType || null,
      view: cm.view || null,
      distance: typeof cm.distance === 'number' ? cm.distance : null,
      azimuth: typeof cm.azimuth === 'number' ? cm.azimuth : null,
      elevation: typeof cm.elevation === 'number' ? cm.elevation : null,
      rig: cm.rig || null,
      relation: cm.relation || null,
      lens: cm.lens || null,
      support: cm.support || null,
      subject: cm.subject || cm.target || null,
      radius: typeof cm.radius === 'number' ? cm.radius : null,
      // ★ 组A：汇流组/副本字段透传（reverse-parse 散文加镜头号前缀用）
      //   over=过肩角色 / copyOf=来源动作节点 / lane=副本轨位(1~4) / group=组主体 / duration=组时长
      over: cm.over || null,
      copyOf: cm.copyOf || null,
      lane: (typeof cm.lane === 'number' && cm.lane >= 1 && cm.lane <= 4) ? cm.lane : null,
      group: cm.group || null,
      duration: typeof cm.duration === 'number' ? cm.duration : null,
    }));

  return { scene, characters, timeline, camera };
}

/**
 * ★ 组A：由 facts.camera 构建「镜头号标签时间线」。
 *
 * 编号规则（5 层标记体系之第 2/3/4 层）：
 *   · 普通镜头顺序编号 镜头1、镜头2…；
 *   · type=group 编号后成为「当前组」，组内 lane=1~4 副本共享该编号为基，
 *     标注 [镜头N/F1]…[镜头N/F4]（lane=1→F1, 2→F2, 3→F3, 4→F4，从 lane 号映射，不硬编码名称）；
 *   · 同刻多条（group 与 F1 同刻起）时副本排在组之后 ⇒ 取标签时副本覆盖组；
 *   · subject+over ⇒ 追加「过肩拍{subject}」；仅 subject ⇒ 追加「{subject}特写」。
 *
 * @param {Array<object>} camera facts.camera
 * @returns {Array<{at:number|null,label:string}>} 按时间升序的标签序列
 */
function _buildShotLabels(camera) {
  const camList = (Array.isArray(camera) ? camera : [])
    .filter(cm => cm && typeof cm === 'object')
    .slice()
    .sort((a, b) => {
      const da = a.at == null ? Infinity : a.at;
      const db = b.at == null ? Infinity : b.at;
      if (da !== db) return da - db;
      // 同刻：group 排最前，lane 副本按轨位列其后，普通镜头再后。
      const orderOf = (cm) => {
        if (cm.type === 'group') return 0;
        if (cm.lane >= 1 && cm.lane <= 4) return cm.lane; // 1~4
        return 10;
      };
      return orderOf(a) - orderOf(b);
    });

  const labels = [];
  let shotNum = 0;
  let groupNum = 0;
  let groupEnd = -Infinity;

  for (const cm of camList) {
    const t = cm.at == null ? Infinity : cm.at;
    // 已走出组的时间范围 ⇒ 复位组号（后续普通镜头重新编号）
    if (groupNum > 0 && t > groupEnd) groupNum = 0;

    // 括号内附加：谁拍谁（subject/over）
    let extra = '';
    if (cm.subject && cm.over) extra = ` 过肩拍${cm.subject}`;
    else if (cm.subject) extra = ` ${cm.subject}特写`;

    if (cm.lane >= 1 && cm.lane <= 4 && groupNum > 0) {
      // 组内副本：共享组编号为基
      labels.push({ at: cm.at, label: `[镜头${groupNum}/F${cm.lane}${extra}]` });
    } else {
      shotNum++;
      if (cm.type === 'group') {
        groupNum = shotNum;
        groupEnd = t + (typeof cm.duration === 'number' ? cm.duration : 0);
      } else {
        groupNum = 0;
      }
      labels.push({ at: cm.at, label: `[镜头${shotNum}${extra}]` });
    }
  }
  return labels;
}

/** 在标签时间线中查 time 时刻生效的标签（取 at <= time 的最后一条）。无匹配返回空串。 */
function _labelAt(labels, time) {
  if (time == null || !Array.isArray(labels) || !labels.length) return '';
  let active = '';
  for (const l of labels) {
    if (l.at != null && l.at <= time) active = l.label;
    else break;
  }
  return active;
}

/**
 * facts → 故事文本（确定性 NLG，无 LLM）。
 *
 * 结构：① 开场（场景 + 氛围）→ ② 主体（时间线；**同角色连续条目合并为一句**，
 *       动词/台词间用轮换连接词；台词 `说：「…」` 也作为短语并入同一句）→ ③ 收尾。
 * 镜头/运镜信息**刻意不进叙事** —— 那是摄影信息不是故事内容（与旧实现的取舍一致）。
 *
 * @param {object} facts blockDataToFacts 的返回
 * @returns {string} 叙事文本；无任何可叙事内容时返回空串（由调用方显式判失败，不返回占位废话）
 */
export function renderStoryFromFacts(facts) {
  if (!facts || typeof facts !== 'object') return '';
  const out = [];
  const sc = facts.scene || {};
  const atmos = Array.isArray(sc.atmosphere) ? sc.atmosphere : [];

  // ① 开场：场景 + 氛围（氛围为时间/天气/雾/粒子的压缩并列，不做拟人化修辞）
  //    r244·方向3遗留5：sceneNotes（# 注释白描）跟在氛围之后并列，原样转述。
  const notes = Array.isArray(sc.notes) ? sc.notes.filter(Boolean) : [];
  if (sc.label) {
    const tail = [...atmos, ...notes];
    out.push(`故事发生在${sc.label}${tail.length ? `，${tail.join('、')}` : ''}。`);
  } else if (atmos.length || notes.length) {
    out.push(`${[...atmos, ...notes].join('、')}。`);
  }

  // ② 主体
  const tl = Array.isArray(facts.timeline) ? facts.timeline : [];
  // ★ 组A：构建镜头号标签时间线（[镜头N] / [镜头N/Fk]），给每个动作句加前缀
  const shotLabels = _buildShotLabels(facts.camera);
  const CONN = ['然后', '接着', '随后', '而后'];
  const linePhrase = (it) => {
    const t = String(it.text);
    // 台词自带句末标点时不再补句号，避免 `！」。` 这类双重标点
    return `说：「${/[。！？!?]$/.test(t) ? t : t + '。'}」`;
  };
  let run = null;
  let prevAt = null;
  const flush = () => {
    if (!run || !run.parts.length) { run = null; return; }
    const body = run.parts.length === 1
      ? run.parts[0]
      : run.parts.map((p, i) => (i === 0 ? p : `${CONN[(i - 1) % CONN.length]}${p}`)).join('，');
    // 句末已是终止符（含右引号）则不补句号
    const end = /[。！？!?」]$/.test(body) ? '' : '。';
    // ★ 组A：句首加镜头号前缀（无标签时不加，保持零回归）
    const prefix = run.shotLabel ? run.shotLabel + ' ' : '';
    out.push(`${prefix}${run.actor}${body}${end}`);
    run = null;
  };
  for (const it of tl) {
    const phrase = it.kind === 'line' ? linePhrase(it) : _actionPhrase(it);
    const gap = (prevAt != null && it.at != null) ? it.at - prevAt : 0;
    if (run && run.actor === it.actorName && gap < 2) {
      run.parts.push(phrase);
    } else {
      flush();
      // ★ 组A：记录本句首个事件所属的镜头号标签
      run = { actor: it.actorName, parts: [phrase], shotLabel: _labelAt(shotLabels, it.at) };
    }
    prevAt = it.at;
  }
  flush();

  // ★ r243 方向3/5 · 镜头参数叙事化回显：仅当故事主体（时间线）非空时追加；
  //   纯场景/纯镜头（无角色事件）不补镜头白描，保持 B3「只忠实输出开场」。
  if (tl.length > 0) {
    const camBlock = _renderCameraBlock(facts.camera);
    if (camBlock) out.push(camBlock);
  }

  return out.join('\n').trim();
}

/**
 * 区块结构 → 叙事文本（确定性，无 LLM）。
 *
 * 存在理由（第223轮 · P0-B 契约分裂）：
 *   local 2→1 与 api 2→1 的输入契约**正好相反** ——
 *     · local `local/storyboard_to_story.js` 只吃「全角冒号的自由文本分镜」；
 *     · api 管线 `storyboard-to-story-pipeline.js:107` 只吃「区块头」（parseBlocks）。
 *   ⇒ 同一份窗口 2 内容，在两种模式下**必然有一端失败/降级**（第223轮实测矩阵确证）。
 *   本函数给 local 侧补上「区块头输入」能力，使两侧契约统一为「**两者都吃**」。
 *
 * ★ 第227轮（A1）重构为「事实层 + 渲染器」两段，替换原「字段直接拼句子」实现：
 *   `blockDataToFacts` → `renderStoryFromFacts`。语义更丰富、顺序与演出一致。
 *
 * ★ 中文动词从 `ACTIONS[type].cn[0]` 派生（单一真值），不新建第二张映射表。
 * ★ 场景中文名从 `node-registry.js sceneTypeLabel` 派生（第227轮单一真值源）。
 * ★ 这是确定性拼接，叙事质量低于 LLM；要高质量叙事请用 api 模式。
 *
 * @param {object} bd parseMacroLanguage 的返回
 * @returns {string} 叙事文本（无有效内容时返回空串，交由调用方显式判失败）
 */
export function blockDataToStory(bd) {
  const facts = blockDataToFacts(bd);
  return facts ? renderStoryFromFacts(facts) : '';
}
