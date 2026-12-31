/**
 * cli-core.mjs — CLI 核心逻辑（第184轮）
 *
 * 存在理由：cli.mjs 是薄入口（参数解析 + process.exit），
 *   本文件承载可 import 的纯逻辑（lint / convert / macro / validate / fields），
 *   使自检测试能在同一进程内直接 import 调用，无需 spawn 子进程
 *   （沙箱环境 spawn node.exe 恒 EBUSY）。
 *
 * ★ 纯逻辑，零 process.exit：所有函数返回 { code, stdout, stderr }。
 */

import {
  storyToStoryboard,
  storyboardToMacro,
  validateMacro,
} from '../js/translation-agent.js?v=202612292140';
import { applyCombatExitPostProcess } from '../js/narrative/combat-facts.mjs?v=202612292140';
import {
  parseMacroLanguage,
} from '../js/macro-system.js?v=202612292140';
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import {
  detectConvergeCandidates,
  normalizeMacroPath,
  candidateToMacroLine,
  resolveTrackPosAt,
  resolveActiveNodeAt,
} from '../js/converge-detect.mjs?v=202612292140';
import { buildComboApplyLines } from '../js/combo-presets.mjs?v=202612292140';
// 第102轮 G2：CLI 汇流副本的朝向基准复用浏览器同源实现（识别 face target / 数值槽）。
import { facingOfCharAtResolved } from '../js/converters/local/_nid-group.mjs?v=202612292140';
import {
  ACTION_TYPE_KEYS,
  CAMERA_TYPE_KEYS,
  RIG_MOVES_20,
  SHOT_TYPES_15,
  LENS_5,
  SUPPORT_3,
  RELATION_6,
  isActionType,
  isCameraType,
  isRigMove,
  getActionMeta,
} from '../js/node-registry.js?v=202612292140';
// 锚点值域单一真值源：CLI 字段说明直接取 ANCHOR_GROUPS，避免像 shot-lexicon / ANCHOR_POS
// 那样各自维护一份 15 项旧表而漂移（第34轮·口径归一）。
import { ANCHOR_GROUPS } from '../js/cinematic-grammar.js?v=202612292140';
// 第101轮 W4：入口严格值域单一出口（shot= 与 anchor= 与 IR 校验同口径）
import { normalizeShotKeyStrict } from '../js/converters/shot-key.js?v=202612292140';
import { normalizeAnchorKeyStrict } from '../js/converters/anchor-key.js?v=202612292140';
import {
  getDurationContractSummary,
  formatDurationContractPromptBlock,
  getActionDurationContract,
} from '../js/duration-contract.mjs?v=202612292140';
const ANCHOR_KEYS_ALL = Object.keys(ANCHOR_GROUPS);

// ============================================================
// lint：宏语言语法检查
// ============================================================

/**
 * 对宏语言文本做语法 lint。
 * 检查项：可解析 / 动作 type 合法 / 移动类有 path / 镜头 type 合法 / rig 合法。
 * @returns {string[]} 错误列表；空数组 = 通过
 */
export function lintMacro(text) {
  const errors = [];
  if (!text || !text.trim()) {
    errors.push('空输入：宏语言文本不能为空');
    return errors;
  }

  let macro;
  try {
    macro = parseMacroLanguage(text);
  } catch (e) {
    errors.push(`解析失败：${e.message}`);
    return errors;
  }

  for (const [ci, char] of (macro.characters || []).entries()) {
    const label = char.id || `人物${ci}`;
    for (const [ai, act] of (char.actions || []).entries()) {
      const at = `${label}[${ai}] @${act.time}s`;
      if (!isActionType(act.type)) {
        errors.push(`${at}: 未知动作 type "${act.type}"（合法 ${ACTION_TYPE_KEYS.length} 个，见 fields）`);
        continue;
      }
      const meta = getActionMeta(act.type);
      if (meta && meta.needsPath) {
        // ★ 第227轮：原信息一律报「需要 path」，但当 path **在场、只是格式不对**时属**误导**
        //   （实测：用户写 `path=0,15,0,4,15,0` 漏写 `;`，被报「需要 path」⇒ 无法自查）。
        //   规范格式 = **点间 `;`、坐标间 `,`**（macro-system.js:669
        //   `path=${act.path.map(p => p.join(',')).join(';')}`；:393 有文档示例）。
        //   ★ pass/fail 逻辑**一字未改**（仍按 `;` 数字符串段数）—— 只改文案，零行为变化。
        const raw = act.path;
        const hasPath = Array.isArray(raw) ? raw.length > 0 : (raw != null && String(raw).trim() !== '');
        const pts = Array.isArray(raw)
          ? raw.length
          : String(raw || '').split(';').filter(s => s.trim()).length;
        if (pts < 2) {
          errors.push(hasPath
            ? `${at}: 动作 ${act.type} 的 path 点数不足或格式不正确（规范：点间用 ; 分隔，如 path=0,15,0;4,15,0）`
            : `${at}: 动作 ${act.type} 需要 path（至少两个点）`);
        }
      }
    }
  }

  for (const [i, cam] of (macro.camera || []).entries()) {
    const at = `镜头[${i}] @${cam.time}s`;
    // ★ fade_in / fade_out 是**独立 timeline 事件**（macro-system.js:1393/1925 生成、
    //   cinematic.js:2277/2286 消费），不是 cameraTrack 的镜头 node type。
    //   转译层把它们写在 [镜头] 区块里只是位置借用，故不参与「8 个镜头 type」检查。
    if (cam.type === 'fade_in' || cam.type === 'fade_out') continue;
    if (!isCameraType(cam.type)) {
      errors.push(`${at}: 未知镜头 type "${cam.type}"（合法 ${CAMERA_TYPE_KEYS.length} 个：${CAMERA_TYPE_KEYS.join('/')}；转场事件用 fade_in/fade_out）`);
    }
    if (cam.rig && !isRigMove(cam.rig)) {
      errors.push(`${at}: 未知运镜 rig "${cam.rig}"（合法 ${RIG_MOVES_20.length} 个，见 fields）`);
    }
    // ★ r253·S2：target= 只允许 follow（契约：9-宏语言完整语法规范.md §4.2/§4.3，
    //   cut/shot/rig 的对准角色键是 subject，target 是 follow 的跟随目标）。
    //   【为什么必须拦】cut/shot/rig 上带 target= 时，编译期 macroToTimeline 只读
    //     subject（缺省 'center'=A/B 中点）⇒ 该键被整体丢弃、机位拍空点，且**不抛不错**。
    //     第236轮实测：api 产物 5 个 cut 全部 target= ⇒ 机位 x 全 0（拍 A/B 之间的空点）。
    //     此前 lintMacro 零拦截 ⇒「语法通、语义断」的门禁漏放，与 S1 同类。
    //   【与 IR 层分工】macro-ir 的 normalizeMacroIR 规则5b 负责把 LLM 错键**重映射**
    //     （api 路径）；本规则是**文本层门禁**，覆盖手写宏/第三方产出的宏直接进 CLI 的路径。
    if (cam.target != null && cam.target !== '' && cam.type !== 'follow') {
      errors.push(`${at}: target= 只允许出现在 follow 类型镜头（当前 type=${cam.type}；对准角色请用 subject=）`);
    }

    // ★ P2-3：可播性硬门禁（语法对但播不了）。
    //   既有 7 条全是语法/枚举层，对下列三类静默放行（实测 lintMacro 返回 []）：
    //     · move  无 to/lookAt → cinematic.js camera_move 的 toValid 失败 ⇒ console.warn 跳过位移，镜头不动
    //     · orbit 无 center/radius → 编译层兜底 [0,15,0]@20，静默环绕世界原点（拍空点）
    //     · cut   无 shotType → 编译层兜底 DEFAULT_SHOT_TYPE='medium'，作者未显式取景
    //   分级：全部 error（硬门禁）—— 与任务 P2-3 一致，可播性缺陷不降级为 warning。
    //   字段存在性判定用解析后落值（cam.to 等为 Number 数组/数值），不读原始文本。
    if (cam.type === 'move') {
      // move = 绝对机位平移。消费端 camera_move 只认合法 to（≥3 有限数）做位移；
      // lookAt 仅决定朝向，不产生位移。只有 lookAt 没有 to 时旧规则放行，但镜头不会平移
      // —— lint 语义与引擎消费端不一致。故 to 为硬门禁（必须有），lookAt 降级为可选朝向参数。
      const hasTo = Array.isArray(cam.to) && cam.to.length >= 3
        && cam.to.every(v => typeof v === 'number' && Number.isFinite(v));
      if (!hasTo) {
        errors.push(`${at}: move 类型缺少 to=（目的地坐标），镜头不会平移`);
      }
    } else if (cam.type === 'orbit') {
      // orbit 支持两套等价写法：center=/radius=（FIGHT_25/30）或 to=/offset=（FIGHT_35）。
      // center 源 = cam.center 或 cam.to；radius 源 = cam.radius（含显式 0）或 cam.offset。
      // 两者皆缺 = 几何锚点全无，静默绕原点。
      const hasCenter = Array.isArray(cam.center) || Array.isArray(cam.to);
      const hasRadius = (cam.radius !== undefined && cam.radius !== null) || Array.isArray(cam.offset);
      if (!hasCenter) {
        errors.push(`${at}: orbit 类型缺少 center=（环绕中心坐标；也可用 to=），将静默环绕世界原点`);
      }
      if (!hasRadius) {
        errors.push(`${at}: orbit 类型缺少 radius=（环绕半径；也可用 offset=），将用缺省半径 20`);
      }
    } else if (cam.type === 'cut') {
      // 普通 cut 缺 shotType 会静默回退 medium，要求作者显式写明景别。
      // 例外：copyOf= 的副本切（画中画分镜）取景继承自源节点帧，本行 shot= 本就可省
      //   （P-card-form / 三格副本既有形态即 `cut copyOf=… lane=… subject=…`），不强制。
      if (!cam.copyOf && (cam.shotType == null || cam.shotType === '')) {
        errors.push(`${at}: cut 类型缺少 shot=（景别），镜头将回退默认 medium 而无提示`);
      }
    }
    // ★ 第101轮 W4：截入值域硬校验（与 validateMacroIR 同口径，把「静默兜底 MEDIUM / 锚点静默失效」
    //   变成显式 error）。合法口径：18 大写键 / 别名(含中文) / 15 官方小写宏值（含 two_shot 别名）/
    //   30 锚点 id / 中文部位名 / 英文别名。合法值不产生任何 error（既有宏零回归）。
    if (cam.shotType != null && cam.shotType !== '' && !normalizeShotKeyStrict(cam.shotType)) {
      errors.push(`${at}: 未知景别 "${cam.shotType}"（合法：18 个大写键 / 别名含中文 / 15 个官方小写宏值，见 fields）`);
    }
    if (cam.anchor != null && cam.anchor !== '' && !normalizeAnchorKeyStrict(cam.anchor)) {
      errors.push(`${at}: 未知锚点 "${cam.anchor}"（合法：30 个锚点 id / 中文部位名 / 英文别名，见 fields）`);
    }
    // 第104轮 W1：同镜滑动终点锚点同值域校验。
    if (cam.anchorEnd != null && cam.anchorEnd !== '' && !normalizeAnchorKeyStrict(cam.anchorEnd)) {
      errors.push(`${at}: 未知终点锚点 "${cam.anchorEnd}"（合法：30 个锚点 id / 中文部位名 / 英文别名，见 fields）`);
    }
  }

  return errors;
}

// ============================================================
// convert：自然语言 → 宏语言（全链）
// ============================================================

export function convertToMacro(text) {
  if (!text || !text.trim()) return { code: 2, stderr: '[cli] 输入为空\n' };
  let macro;
  try {
    const storyboard = storyToStoryboard(text);
    macro = storyboardToMacro(storyboard);
  } catch (e) {
    return { code: 1, stderr: `[cli] 转换失败：${e.message}\n` };
  }
  if (!macro || !macro.trim()) {
    return { code: 1, stderr: '[cli] 转换结果为空（输入可能不含可识别内容）\n' };
  }
  const errs = lintMacro(macro);
  if (errs.length) {
    return { code: 1, stderr: `[cli] lint 未通过（${errs.length} 个错误）：\n` + errs.map(e => `  - ${e}`).join('\n') + '\n' };
  }
  // WP28-3P：cli convert 统一出口收口——在 lint 与出口合同后做 W10 接触对齐/走位避让（内部自带 lint 回退保护）。
  const cOut = applyCombatExitPostProcess(macro, { storyText: text, lintFn: lintMacro });
  return { code: 0, stdout: cOut.text || macro, combatRelations: cOut.combatRelations || [], combatWarnings: cOut.combatWarnings || [] };
}
// ============================================================

export function analyzeToMacro(text) {
  if (!text || !text.trim()) return { code: 2, stderr: '[cli] 输入为空\n' };
  let macro;
  try {
    const analyzer = new CinematicAnalyzer();
    const analysis = analyzer.analyzeStory(text);
    if (!analysis) return { code: 1, stderr: '[cli] 分析失败：无法识别剧情内容\n' };
    macro = analyzer.analysisToMacro(analysis);
  } catch (e) {
    return { code: 1, stderr: `[cli] 分析失败：${e.message}\n` };
  }
  if (!macro || !macro.trim()) {
    return { code: 1, stderr: '[cli] 分析结果为空\n' };
  }
  const errs = lintMacro(macro);
  if (errs.length) {
    return { code: 1, stderr: `[cli] lint 未通过（${errs.length} 个错误）：\n` + errs.map(e => `  - ${e}`).join('\n') + '\n' };
  }
  // WP28-3P：cli analyze 同源 W10 战斗出口收口（带 lint 回退保护）
  const cOut = applyCombatExitPostProcess(macro, { storyText: text, lintFn: lintMacro });
  return { code: 0, stdout: cOut.text || macro, combatRelations: cOut.combatRelations || [], combatWarnings: cOut.combatWarnings || [] };
}

// ============================================================
// llm：LLM 主链转译（经 server.mjs /api/convert，LLM 优先 + 规则降级）
// ============================================================

/**
 * 经 HTTP 调 server.mjs 的 /api/convert，走 LLM 主链。
 * 依赖：server.mjs 已在 5010（或 --server 指定端口）运行。
 * 无 server / 网络失败时返回 code 1，由调用方决定是否回退 analyze。
 *
 * @param {string} text  自然语言故事
 * @param {string} base  服务基址，默认 http://localhost:5010
 * @returns {Promise<{code,stdout,stderr}>}
 */
// WP29：原生 http/https 请求，不设响应时间上限（Node 内置 fetch 的 undici 默认 300s 会截断慢中转站长链）。
// ★ node:http/https 必须动态 import：本文件被浏览器端 macro-ir-pipeline 间接静态导入（只取 lintMacro），
//   顶层静态 import 会让浏览器尝试加载 node: 协议并整页丢模块。
async function postJsonNoTimeout(base, path, body) {
  const url = new URL(path, base);
  const lib = url.protocol === 'https:' ? (await import('node:https')).default : (await import('node:http')).default;
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = lib.request({
      hostname: url.hostname,
      port: url.port || undefined,
      path: url.pathname + url.search,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* 交由调用方按空 JSON 处理 */ }
        resolve({ status: res.statusCode || 0, json, text });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

export async function llmToMacro(text, base = 'http://localhost:5010') {
  if (!text || !text.trim()) return { code: 2, stderr: '[cli] 输入为空\n' };

  // ★ 统一回退：LLM 链路任何一环失败，都自动回退到本地电影级 analyze
  //   （LLM 是「增强」非「必需」，保证 cli llm 在任何环境都能出产物）
  const fallback = (reason) => {
    const r = analyzeToMacro(text);
    return { ...r, stderr: `[cli] LLM 转译不可用（${reason}），已自动回退到本地 analyze\n` + (r.stderr || '') };
  };

  let storyboard;
  try {
    const r1 = await postJsonNoTimeout(base, '/api/convert', { from: 'story', to: 'storyboard', text });
    if (r1.status < 200 || r1.status >= 300) return fallback(`story→storyboard HTTP ${r1.status}`);
    const j1 = r1.json || {};
    // WP29：前序步骤未真正由 LLM 完成（降级/规则引擎）时，不把降级分镜当作 LLM 产物继续喂阶段②。
    if (j1.mode === 'fallback' || j1.mode === 'deterministic' || j1.degraded === true) {
      return fallback('阶段①故事→分镜已降级，未把降级分镜继续送入阶段②');
    }
    storyboard = j1.output || j1.storyboard || '';
    if (!storyboard) return fallback('LLM 未产出分镜');
  } catch (e) {
    return fallback(`无法连接转换服务 ${base}`);
  }

  try {
    const r2 = await postJsonNoTimeout(base, '/api/convert', { from: 'storyboard', to: 'macro', text: storyboard });
    if (r2.status < 200 || r2.status >= 300) return fallback(`storyboard→macro HTTP ${r2.status}`);
    const j2 = r2.json || {};
    const macro = j2.output || j2.macro || '';
    if (!macro) return fallback('LLM 未产出宏语言');
    if (j2.mode === 'fallback' || j2.mode === 'deterministic' || j2.degraded === true) {
      return fallback('阶段②分镜→宏已降级，不以降级产物冒充 LLM 宏');
    }
    const errs = lintMacro(macro);
    if (errs.length) {
      // LLM 产物不合规 → 回退到本地 analyze（而非直接报错）
      return fallback(`LLM 产物 lint 未通过（${errs.length} 个错误）`);
    }
    return { code: 0, stdout: macro, stderr: '[cli] LLM 转译完成\n' };
  } catch (e) {
    return fallback(`LLM 宏生成失败：${e.message}`);
  }
}

// ============================================================
// macro：分镜 → 宏语言
// ============================================================

export function storyboardToMacroText(text) {
  if (!text || !text.trim()) return { code: 2, stderr: '[cli] 输入为空\n' };
  let macro;
  try {
    macro = storyboardToMacro(text);
  } catch (e) {
    return { code: 1, stderr: `[cli] 转换失败：${e.message}\n` };
  }
  const errs = lintMacro(macro);
  if (errs.length) {
    return { code: 1, stderr: `[cli] lint 未通过（${errs.length} 个错误）：\n` + errs.map(e => `  - ${e}`).join('\n') + '\n' };
  }
  return { code: 0, stdout: macro };
}

// ============================================================
// validate：校验（lint + translation-agent 的 validateMacro）
// ============================================================

export function validateMacroText(text) {
  if (!text || !text.trim()) return { code: 2, stderr: '[cli] 输入为空\n' };
  // ① lint（引擎视角）：这是**硬判据**，以核心引擎/node-registry 为准
  const errs = lintMacro(text);
  // ② translation-agent 校验：作为**附加提示**
  //   ★ 为什么不当硬失败：agent 的约束比引擎窄（如它硬性要求 [人物B]，
  //     而宏语言本身支持单人物，parseMacroLanguage 不要求 B）。
  //     CLI 的判据必须与引擎一致，不能被更窄的下游约束误伤。
  let agentErrs = [];
  try {
    const res = validateMacro(text);
    agentErrs = (res && res.errors) || [];
  } catch (e) {
    agentErrs = [String(e.message)];
  }

  if (errs.length === 0) {
    let msg = `[cli] 校验通过：${ACTION_TYPE_KEYS.length} 动作 / ${CAMERA_TYPE_KEYS.length} 镜头 / ${RIG_MOVES_20.length} rig 全部合法\n`;
    if (agentErrs.length) {
      msg += `[cli] 附加提示（转译层约束，非引擎判据，${agentErrs.length} 条）：\n`;
      agentErrs.forEach(e => { msg += `  [hint] ${e}\n`; });
    }
    return { code: 0, stdout: msg };
  }
  let msg = '[cli] 校验失败：\n';
  errs.forEach(e => { msg += `  [lint] ${e}\n`; });
  agentErrs.forEach(e => { msg += `  [agent] ${e}\n`; });
  return { code: 1, stderr: msg };
}

// ============================================================
// fields：合法字段值全集
// ============================================================

export function fieldsText() {
  const L = [];
  L.push('# 合法字段值全集（源：js/node-registry.js 单一真值）');
  L.push('');
  L.push(`## 动作 type（${ACTION_TYPE_KEYS.length}）`);
  L.push(ACTION_TYPE_KEYS.join(' '));
  L.push('');
  L.push(`## 镜头 type（${CAMERA_TYPE_KEYS.length}）`);
  L.push(CAMERA_TYPE_KEYS.join(' '));
  L.push('');
  L.push(`## 运镜 rig（${RIG_MOVES_20.length}）`);
  L.push(RIG_MOVES_20.join(' '));
  L.push('');
  L.push('  怎么写进分镜行（中文，parseShotLine 识别）：');
  L.push('    镜头1 (0-5s)：特写·平视 | 少年缓缓抬眼 → 缓慢环绕');
  L.push('    镜头2 (5-8s)：中景·平视 | 两人对话 → 甩摇切到门口');
  L.push('  宏语言也可直接写：camera cut shot=medium rig=arc');
  L.push('  含义（键=中文=机位怎么动）：');
  L.push('    pan_left=左摇=机位不动，水平左转');
  L.push('    pan_right=右摇=机位不动，水平右转');
  L.push('    tilt_up=仰摇=机位不动，垂直上仰');
  L.push('    tilt_down=俯摇=机位不动，垂直下俯');
  L.push('    pedestal_up=升=整机垂直上升');
  L.push('    pedestal_down=降=整机垂直下降');
  L.push('    truck_left=左移=整机水平左移');
  L.push('    truck_right=右移=整机水平右移');
  L.push('    dolly_in=推=向前推近');
  L.push('    dolly_out=拉=向后拉远');
  L.push('    zoom_in=变焦推=机位不动，收窄 FOV');
  L.push('    zoom_out=变焦拉=机位不动，放宽 FOV');
  L.push('    arc=弧线=绕主体弧线环绕');
  L.push('    spiral_up=螺旋升=绕主体螺旋上升');
  L.push('    dolly_zoom=希区柯克=推轨+变焦反向复合');
  L.push('    whip_pan=甩摇=极快横摇转场');
  L.push('    rack_focus=移焦=焦点转移（FOV 近似）');
  L.push('    crane_up=升降机升=大幅垂直上升');
  L.push('    reveal=揭示=从遮挡后拉远揭示');
  L.push('    dutch_tilt=斜角=绕视线轴翻滚');
  L.push('');
  L.push('  rig 节点增补维度（可与 rig 键同写在一行）：');
  L.push('    rig：运镜类型（决定相机怎么动）');
  L.push('    subject：绕谁/看谁（默认 center=双人中点）');
  L.push('    anchor：部位锚点（头/手/腰等，默认 full=躯干中心）');
  L.push('    lens：焦段（决定 FOV 基准）');
  L.push('    support：质感（抖动叠加层）');
  L.push('    rigParams.total：幅度覆盖档位');
  L.push('');
  L.push(`## 锚点 anchor（${ANCHOR_KEYS_ALL.length}）`);
  L.push(ANCHOR_KEYS_ALL.join(' '));
  L.push('  anchor=<部位id> 让镜头对准具体部位，而不只是整身。语义按镜头类型区分：');
  L.push('    cut / shot：取景对准该部位（close_up + anchor=head ⇒ 特写对准头部）');
  L.push('    rig：运镜中心偏移到该部位（推近对准头 / 环绕绕头）');
  L.push('    follow：每帧看向 target 的该部位');
  L.push('    orbit / move：环绕中心 / 终点看向该部位，必须同时写 subject=A（缺主语执行层忽略）');
  L.push('    converge / group：仅单角色退化分支消费（多人包围盒无单一部位语义）');
  L.push('  例：  4.5: cut shot=close_up subject=A anchor=head');
  L.push('  例：  8.0: rig rig=dolly_in subject=A anchor=head dur=3');
  L.push('');
  L.push(`## 景别 shotType（${SHOT_TYPES_15.length}）`);
  L.push(SHOT_TYPES_15.join(' '));
  L.push('');
  L.push('  怎么写进分镜行（中文，parseShotLine 识别）：');
  L.push('    镜头1 (0-5s)：远景·俯视 | 英雄从地平线走来 → 缓慢推近');
  L.push('    镜头2 (5-8s)：过肩·平视 | 从村民肩后看英雄走近 → 固定机位');
  L.push('  已识别中文景别：大远景 远景 全景 中远景 中近景 中景 近景 大特写 特写 过肩 仰角 俯角 鸟瞰 主观视点 微距 侧面 插入');
  L.push('  已识别中文视角：俯视 仰视 平视 微仰 微俯');
  L.push('  已识别中文运镜：固定机位 推近 缓慢推进 慢推 跟随 跟移 快速跟拍 环绕 缓慢环绕 升降 拉远 拉镜 正反打 甩摇 变焦推 变焦拉 移焦');
  L.push('');
  L.push(`## 焦段 lens（${LENS_5.length}）`);
  L.push(LENS_5.join(' '));
  L.push('');
  L.push('  怎么写进分镜行（中文，parseShotLine 识别）：');
  L.push('    镜头1 (0-5s)：远景·俯视 | 山谷全貌（广角）');
  L.push('    镜头2 (5-8s)：特写·平视 | 少年眼神（长焦压缩）');
  L.push('  已识别中文焦段词：广角/空间感 / 35mm/自然焦/标准焦 / 长焦压缩/肖像压缩 / 微距/材质细节 / 远摄/长镜头焦');
  L.push('  宏语言也可直接写：camera cut shot=wide lens=telephoto');
  L.push('  含义：wide_spatial=广角空间感 / natural_35mm=标准35mm / portrait_compression=人像压缩 / macro_detail=微距细节 / telephoto=长焦远摄');
  L.push('');
  L.push(`## 质感 support（${SUPPORT_3.length}）`);
  L.push(SUPPORT_3.join(' '));
  L.push('');
  L.push('  怎么写进分镜行（中文，parseShotLine 识别）：');
  L.push('    镜头1 (0-5s)：中景·平视 | 少年快步穿过集市（手持·跟随）');
  L.push('    镜头2 (5-8s)：远景·俯视 | 荒原上独自站立（固定机位·守候）');
  L.push('  已识别中文质感词：固定机位/锁死/手持/肩扛（旧词滑轨/推轨/升降机/无人机/航拍/稳定器/斯坦尼康/第一视角/FPV 仍可解析，但已简化为纯质感，轨迹型语义归位到 rig）');
  L.push('  宏语言也可直接写：camera cut shot=medium support=handheld');
  L.push('  含义：locked_off=固定机位零抖动 / handheld=手持高频抖动 / gimbal=稳定器极轻微微动');
  L.push('');
  L.push(`## 关系 relation（${RELATION_6.length}）`);
  L.push(RELATION_6.join(' '));
  L.push('');
  L.push('  怎么写进分镜行（中文，parseShotLine 识别，紧跟质感词或单独写）：');
  L.push('    镜头1 (0-5s)：中景·平视 | 少年奔跑过走廊（手持·跟随）');
  L.push('    镜头2 (5-8s)：远景·俯视 | 英雄从地平线走来（无人机·发现）');
  L.push('  已识别中文关系词：跟随/跟着/尾随 / 引导/领着/倒退 / 发现/揭示/由远及近 / 守候/静止等待 / 旁观/客观/纪录 / 遮挡/窥视/前景');
  L.push('  宏语言也可直接写：camera cut shot=medium relation=follows');
  L.push('  含义：follows=跟随主体运动 / leads=引导主体视线 / discovers=发现揭示 / holds=保持构图守候 / observes=静观观察 / blocks=遮挡前景');
  L.push('');
  L.push('## 自由机位（距离 / 俯仰 / 相机方位角）');
  L.push('  这三个字段在分镜文本（中文行）通道里**没有中文识别词典**——写"近距拍摄""俯拍"不会自动匹配到这些字段。');
  L.push('  只能通过两种方式设置：');
  L.push('    ① 宏语言直写（parser 真实键名）：camera cut shot=medium dist=5 elev=0.3 az=0');
  L.push('    ② UI 滑杆调整：左侧边栏「自由机位」区块的三个滑杆');
  L.push('');
  L.push('  dist（距离，对应 distance）：世界单位（格），范围 0.5~30，默认 5；不写时按景别默认距离缩放');
  L.push('    含义：相机到人物的直线距离。特写≈3.5~4.8格（双人过肩实测），中景≈5.5~8格，远景≈10~20格');
  L.push('  elev（俯仰，对应 elevation）：弧度，范围 -80°~+80°，默认 0°');
  L.push('    含义：相机俯仰角。+为俯视（从高处往下拍），−为仰视（从低处往上拍）');
  L.push('    UI 显示用度，宏语言用弧度（度×π/180）');
  L.push('  az（相机发射角/方位角，对应 azimuth）：弧度，范围 -180°~+180°，默认 0°');
  L.push('    含义：相机相对主体的水平方位角（0°=+Z正前，az 在 parser 写入 cam.azimuth；勿写未注册的 distance=/elevation=/facing=）');
  L.push('');
  L.push('  移动动作额外有终点三键（distanceEnd / elevationEnd / facingEnd），语义同上，控制运动终点的机位');
  L.push('');
  L.push('## 通道总览');
  L.push('  分镜文本（中文行）→ storyboardToMacro：四层字段全识别');
  L.push('    第一层 景别 shotType：远景/中景/特写/过肩 等');
  L.push('    第二层 焦段 lens：广角/35mm/长焦压缩/微距/远摄');
  L.push('    第三层 质感 support：固定机位/手持/稳定器');
  L.push('    第四层 关系 relation：跟随/引导/发现/守候/旁观/遮挡');
  L.push('  宏语言（cam 行）→ parseMacroLanguage：同四层，键名用英文枚举');
  L.push('  local 算法从故事生成分镜时，会根据情绪基调自动注入第二至第四层中文短语');
  return L.join('\n') + '\n';
}

/** WP19：播放态卡片时长合同；CLI 只暴露 Node 真源，不另维护表格。 */
export function durationContractJson(type = '') {
  if (type) return getActionDurationContract(type);
  return getDurationContractSummary();
}

export function durationFieldsText(type = '') {
  if (type) {
    const c = getActionDurationContract(type);
    return [
      `# duration contract: ${type}`,
      `registered=${c.registered}`,
      `role=${c.durationRole}`,
      `automation=${c.automationStatus}`,
      `registryDuration=${c.registryDuration ?? ''}`,
      `naturalDuration=${c.naturalDuration ?? ''}`,
      `pathSpeedDuration=${c.pathSpeedDuration ?? ''}`,
      `authorForm=${c.authorDurationForm}`,
      `dialogueCarrierEligible=${c.dialogueCarrierEligible}`,
      `dialogueCarrierAutoNormalize=${c.dialogueCarrierAutoNormalize}`,
      `keyed=${c.keyed}`,
      `locomotion=${c.locomotion}`,
      `safeStrategies=${c.safeStrategies.join(',')}`,
      `operations=${c.candidateOperations.join(',')}`,
      ...c.risks.map(r => `risk=${r}`),
    ].join('\n') + '\n';
  }
  const s = getDurationContractSummary();
  return [
    '# 播放态时长合同（WP19，源：node-registry + time-cost + duration-semantics）',
    `version=${s.version}`,
    `speechRate=${s.speechRate} 字/秒；speechPad=${s.speechPad}s`,
    `talkNaturalSegment=${s.talkNaturalSegment}s`,
    `carrierNearStart=${s.carrier.nearStart}s；coverEps=${s.carrier.coverEps}s；minGap=${s.carrier.minGap}s`,
    `pathSpeedTypes=${s.pathSpeedTypes.join(' ')}`,
    `roles=${Object.entries(s.roles).map(([k, v]) => `${k}:${v}`).join('；')}`,
    '',
    formatDurationContractPromptBlock(),
    '',
    '查询单动作：node cli.mjs fields --duration <type>',
    'JSON：node cli.mjs fields --duration --json [type]',
  ].join('\n') + '\n';
}

// ============================================================
// converge：自动汇流候选扫描（纯函数，零 process.exit）
// ============================================================

/**
 * 扫描宏文本里多条人物轨：时间重叠且角色间距在 radius 内的动作簇 → group 镜头候选。
 *
 * 与浏览器侧「🔍 扫描汇流」共用同一份 js/converge-detect.mjs 算法（不复制公式）。
 * 入参是宏 AST（parseMacroLanguage），不是浏览器 player：CLI 无 DOM。
 *
 * @param {string} text 宏文本
 * @param {object} [opts]
 * @param {number}  [opts.radius=8]     汇流半径
 * @param {number}  [opts.minOverlap=0.5]
 * @param {boolean} [opts.apply=false] true=只打印可追加到 [镜头] 段的 group 行；false=人类可读报告
 * @param {'reverse'} [opts.combo] --apply 时追加 F1–F4 副本行（每成员各认自己的源动作卡）
 * @param {Array<number>} [opts.cuts] --combo 时的切分点分数
 * @returns {{code:number, stdout:string, stderr:string, candidates:Array, skipped?:Array}}
 *   skipped 仅在 --combo=reverse 时出现：缺源 lane / 整窗无 nid 的可读说明（不静默丢）。
 */
export function convergeScanMacro(text, opts = {}) {
  const macro = parseMacroLanguage(text);
  const tracks = (macro.characters || [])
    .filter(c => c.visible !== false)
    .map(c => ({
      id: c.id,
      position: c.position,
      nodes: (c.actions || []).map(a => ({
        time: a.time,
        duration: Number.isFinite(a.duration) ? a.duration : 2,
        type: a.type,
        nodeId: a.nodeId,
        position: a.position || undefined,
        // 宏 AST 里 path 是字符串 "-8,15,0;0,15,0"；扫描器要数组
        path: a.path ? normalizeMacroPath(a.path) : undefined,
      })),
    }));
  // 现有 group/converge 镜头 → 幂等去重（重复扫描不重复建议）
  const existingGroups = (macro.camera || [])
    .filter(n => n.type === 'group' || n.type === 'converge')
    .map(n => ({ group: n.group, time: n.time, duration: n.duration }));
  const radius = Number.isFinite(opts.radius) ? opts.radius : 8;
  const minOverlap = Number.isFinite(opts.minOverlap) ? opts.minOverlap : 0.5;
  const candidates = detectConvergeCandidates(tracks, { radius, minOverlap, existingGroups });

  if (opts.apply) {
    if (!candidates.length) {
      return { code: 0, stdout: '', stderr: '汇流扫描：无候选（或已被现有 group 覆盖）\n', candidates };
    }
    // --combo=reverse：组主行之后追加 F1–F4 副本行（纯计划来自 js/combo-presets.mjs，
    //   CLI 不另写机位数学）。成员位置复用 resolveTrackPosAt（与浏览器 _trackPosAt 同口径）。
    if (opts.combo === 'reverse') {
      const byId = new Map(tracks.map(t => [t.id, t]));
      const outLines = [];
      // skipped：缺源说明逐条透给上层（第48轮·不许静默丢）
      const skipped = [];
      for (const c of candidates) {
        const mIds = c.group.split(',').map(s => s.trim()).filter(Boolean);
        // 某轨在 c.time 正在进行的动作节点——实现单源在 js/converge-detect.mjs（与转换器共用）。
        const nodeAt = (id) => {
          const tr = byId.get(id);
          return tr ? resolveActiveNodeAt(tr.nodes, c.time) : null;
        };
        const members = mIds.map(id => {
          const tr = byId.get(id);
          const pos = tr ? resolveTrackPosAt(tr.nodes, tr.position, c.time) : null;
          const node = nodeAt(id);
          return { id, x: pos ? pos[0] : 0, z: pos ? pos[2] : 0, duration: node ? node.duration : null };
        });
        // 每个成员各取一次自己的动作 nid 组成源动作表（第48轮·2→3 分配维度）。
        // 取不到就是取不到：no copyOf=none、也不许拿另一成员的 nid 顶替（保底=四副本认错父亲）。
        const sourceNodes = {
          lead: (() => { const n = nodeAt(mIds[0]); return (n && n.nodeId) ? n.nodeId : null; })(),
          support: (() => { if (mIds.length < 2) return null; const n = nodeAt(mIds[1]); return (n && n.nodeId) ? n.nodeId : null; })(),
        };
        // 整窗两成员都没有 nid → 没有任何真实来源可指，不生成 group/副本行（改前此处会造
        //   'combo-<成员>-<time>' 占位 id，导入后是孤儿副本，且四副本仍同父）。改为显式记账。
        if (!sourceNodes.lead && !sourceNodes.support) {
          skipped.push({
            lane: null,
            group: c.group,
            time: c.time,
            sourceRole: null,
            reason: 'noSourceNid',
            cause: 'nidMissing',
            message: `t=${c.time}s 成员 ${c.group} 在窗口内都没有带 nid 的动作，未生成 group/副本行（copyOf 必须有真实来源，不造占位 id）`,
          });
          continue;
        }
        // ★ 第102轮 G2：与浏览器侧 _nid-group.injectGroupCopiesIntoMacro 同口径补传两项——
        //   ① 各成员在候选时刻的世界朝向（识别 face target / 数值槽），供 solveAzimuth 以人物朝向为基准；
        //   ② 组窗上界 = 候选之后最近一条主轨 cut/shot（无 copyOf），副本不越主轨切点驻留。
        const facings = {
          lead: facingOfCharAtResolved(macro, mIds[0], c.time),
          support: mIds.length > 1 ? facingOfCharAtResolved(macro, mIds[1], c.time) : 0,
        };
        const nextMainCut = (() => {
          let min = null;
          for (const cm of (macro.camera || [])) {
            if (!cm || !Number.isFinite(cm.time) || cm.time <= c.time + 1e-6) continue;
            if (cm.copyOf) continue;
            if (cm.type !== 'cut' && cm.type !== 'shot') continue;
            if (min == null || cm.time < min) min = cm.time;
          }
          return min;
        })();
        const combo = buildComboApplyLines({ candidate: c, members, sourceNodes, facings, windowEnd: nextMainCut, cuts: opts.cuts });
        outLines.push(combo.groupLine, ...combo.copyLines);
        // 缺源 lane：区分「该成员此刻无动作」与「有动作但没 nid」，便于上层给用户具体修法。
        for (const s of combo.skipped) {
          const id = s.sourceRole === 'lead' ? mIds[0] : (s.sourceRole === 'support' ? mIds[1] : null);
          const node = id ? nodeAt(id) : null;
          skipped.push({ ...s, group: c.group, time: c.time, cause: node ? 'nidMissing' : 'noActiveAction' });
        }
      }
      return { code: 0, stdout: outLines.length ? outLines.join('\n') + '\n' : '', stderr: '', candidates, skipped };
    }
    return { code: 0, stdout: candidates.map(candidateToMacroLine).join('\n') + '\n', stderr: '', candidates };
  }
  if (!candidates.length) {
    return { code: 0, stdout: `汇流扫描：半径 ${radius} 格，未发现候选（或已被现有 group 覆盖）。\n`, stderr: '', candidates };
  }
  const out = [`汇流扫描：半径 ${radius} 格，发现 ${candidates.length} 处候选：`];
  const byId = new Map(tracks.map(t => [t.id, t]));
  for (const c of candidates) {
    out.push(`  t=${c.time}s  窗=${c.duration}s  成员=${c.group}  →  ${candidateToMacroLine(c)}`);
    // 【第66轮·L37-H】stance 提醒（CLI 提示层，非阻断）：候选成员动作一攻一守 =
    //   同一条武器两份命运预设。浏览器侧四个生成入口会被 validateConvergeStance 拒绝；
    //   CLI 只提醒不代持裁决权（与浏览器闸门语义不同，此处是预警不是拦截）。
    const stances = String(c.group || '').split(',').map(s => s.trim()).filter(Boolean)
      .map(id => {
        const tr = byId.get(id);
        const n = tr ? resolveActiveNodeAt(tr.nodes, c.time) : null;
        const meta = n ? getActionMeta(n.type) : null;
        return (meta && (meta.stance === 'attack' || meta.stance === 'defense'))
          ? { id, type: n.type, stance: meta.stance } : null;
      })
      .filter(Boolean);
    if (stances.some(s => s.stance === 'attack') && stances.some(s => s.stance === 'defense')) {
      out.push(`  ⚠ stance 提醒：${c.group} 成员动作攻守混编（${stances.map(s => `${s.id}:${s.type}·${s.stance === 'attack' ? '攻' : '守'}`).join('、')}）——浏览器侧汇流生成会拒绝该组合：攻自持「我的武器掷出」轨道，守自持「来袭武器+反应」轨道，一攻一守让同一条武器的命运被两份预设声明两次。建议把组内武器动作改成同一态势。`);
    }
  }
  out.push('');
  out.push('用 --apply 输出可直接追加到 [镜头] 段的 group 行。');
  return { code: 0, stdout: out.join('\n') + '\n', stderr: '', candidates };
}
