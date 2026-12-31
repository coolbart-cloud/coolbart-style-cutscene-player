/**
 * output-validator.js
 * 宏语言输出验证与自动修正引擎
 *
 * 依据 prompt-kb/ 下的三份知识库：
 *   - scenes.json  : 各场景 allowedActions / forbiddenActions
 *   - rules.json   : coherence / turnTaking / parameterDefaults 等规则
 *   - actions.json : 动作定义（category / isOneShot / params）
 *
 * 对翻译Agent / LLM 产出的宏语言文本做：白名单替换 → 连贯性过渡 → 参数补全
 * → 回合制错位 → 时间冲突去重，并把修正结果重新序列化为宏语言文本。
 * 修正全部留痕（issues 数组），且修正后的文本必须能被 macro-system.js 的
 * parseMacroLanguage 重新解析。
 *
 * ★ 第184轮改动：动作白名单从本地硬编码 24 个，改为引用 `js/node-registry.js`
 *   的单一真值（31 个动作）。原因：本地副本与核心引擎 ACTION_EVENT_MAP 脱节，
 *   LLM / CLI 产出 fly / leap_fwd / leap_back / slide / pose / look_at / remove
 *   这 7 个动作时会被判「未知动作」而拒收 —— 这就是「预设逻辑不足」的根源。
 */
import { isActionType, getActionMeta, ACTION_TYPE_KEYS } from './node-registry.js?v=202612292140';
import { SHOT_LEXICON } from './shot-lexicon.js?v=202612292140';

// ============================================================
// 知识库加载（跨环境：Node 用 fs 同步读，浏览器用 fetch 异步读）
// 通过顶层 await 加载，保证调用导出函数时 KB 已就绪。
// ============================================================
// [SSOT-VALIDATOR] 修改原因: 阶段3A新增加载 templates.json（beat骨架 + actionChains），供模板遵循检查/动作链识别使用
//   风险: 多加载一份KB，Node/浏览器双分支都要同步，漏一边会在对应环境取不到模板
//   盲点: templates.json 的键是 greeting_standard 等带_standard后缀，调用方需做 sceneType→键名兜底
//   日期: 2026-09-15
// [M3-H] JSON Schema | 加载 macro-schema.json 供 validateMacroSchema 使用 | 风险: 双分支(Node fs / 浏览器 fetch)需同步加载，漏一边会取到空schema导致校验跳过 | 盲点: macro-schema.json 为 M3-H 新建，旧部署环境缺文件时浏览器分支 .catch 兜底为空对象，校验函数应检测空schema直接返回valid=true | 日期:2026-09-15
const KB = { scenes: {}, rules: {}, actions: {}, templates: {}, transitions: {}, classification: {}, fewshot: {}, errorcases: {}, macroSchema: {} };
{
  const isNode = typeof process !== 'undefined' && !!process.versions && !!process.versions.node;
  const kbDir = new URL('./prompt-kb/', import.meta.url);
  // [M2-M3] 子任务B1/D1/E1/F1 | 原因: 新增加载 transitions/classification/fewshot/errorcases 四份KB
  //   | 风险: Node/浏览器双分支必须同步加载同一组文件，漏一边对应环境会取到空对象，相关检查静默跳过
  //   | 盲点: 浏览器分支Promise.all需同步补全；这些KB为M2-M3新建，旧部署环境若无对应json会fetch 404
  //   日期:2026-09-15
  if (isNode) {
    const fs = await import('node:fs');
    for (const name of ['scenes', 'rules', 'actions', 'templates', 'transitions', 'classification', 'fewshot', 'errorcases', 'macro-schema']) {
      // [M3-H] JSON Schema | macro-schema.json 键名映射为 KB.macroSchema（文件名带横线，对象属性名不带） | 风险: 文件名与对象属性名不一致，易混淆 | 盲点: 无 | 日期:2026-09-15
      KB[name === 'macro-schema' ? 'macroSchema' : name] = JSON.parse(fs.readFileSync(new URL(`${name}.json`, kbDir), 'utf8'));
    }
  } else {
    const [s, r, a, t, tr, cl, fs_, ec, ms] = await Promise.all([
      fetch(new URL('scenes.json', kbDir)).then((x) => x.json()),
      fetch(new URL('rules.json', kbDir)).then((x) => x.json()),
      fetch(new URL('actions.json', kbDir)).then((x) => x.json()),
      fetch(new URL('templates.json', kbDir)).then((x) => x.json()),
      fetch(new URL('transitions.json', kbDir)).then((x) => x.json()).catch(() => ({})),
      fetch(new URL('classification.json', kbDir)).then((x) => x.json()).catch(() => ({})),
      fetch(new URL('fewshot.json', kbDir)).then((x) => x.json()).catch(() => ({})),
      fetch(new URL('errorcases.json', kbDir)).then((x) => x.json()).catch(() => ({})),
      // [M3-H] JSON Schema | 浏览器分支加载 macro-schema.json，404时兜底空对象 | 风险: 空schema会让validateMacroSchema静默通过 | 盲点: 无 | 日期:2026-09-15
      fetch(new URL('macro-schema.json', kbDir)).then((x) => x.json()).catch(() => ({})),
    ]);
    KB.scenes = s; KB.rules = r; KB.actions = a; KB.templates = t;
    KB.transitions = tr; KB.classification = cl; KB.fewshot = fs_; KB.errorcases = ec;
    KB.macroSchema = ms;
  }
}

// ============================================================
// 内部工具
// ============================================================

/** 解析动作行参数串，返回 { path, speed, dur, target, intensity, blend, blend2d } */
function parseParams(paramsStr) {
  const p = {};
  let m;
  if ((m = paramsStr.match(/path\s*=\s*([-0-9.,;]+)/))) p.path = m[1].trim();
  if ((m = paramsStr.match(/speed\s*=\s*([\d.]+)/))) p.speed = parseFloat(m[1]);
  if ((m = paramsStr.match(/dur\s*=\s*([\d.]+)/))) p.dur = parseFloat(m[1]);
  if ((m = paramsStr.match(/target\s*=\s*(\w+)/))) p.target = m[1];
  if ((m = paramsStr.match(/intensity\s*=\s*([\d.]+)/))) p.intensity = parseFloat(m[1]);
  if ((m = paramsStr.match(/blend\s*=\s*([\d.]+)/))) p.blend = parseFloat(m[1]);
  if ((m = paramsStr.match(/blend2d\s*=\s*([\d.]+)\s*,\s*([\d.]+)/))) {
    p.blend2d = { x: parseFloat(m[1]), y: parseFloat(m[2]) };
  }
  return p;
}

/**
 * 为被禁止的动作挑选“最接近的允许动作”。
 * combat → social（wave/nod/bow…）；social/emotion/pose → idle/原地过渡。
 */
function pickReplacementAction(originalType, allowedActions) {
  const allowed = allowedActions || [];
  const cat = KB.actions[originalType] && KB.actions[originalType].category;
  if (cat === 'combat') {
    for (const cand of ['wave', 'nod', 'bow', 'point', 'shrug', 'idle']) {
      if (allowed.includes(cand)) return cand;
    }
  }
  // social / emotion / pose / auxiliary 等 → 安静过渡
  for (const cand of ['idle', 'stop', 'walk', 'face']) {
    if (allowed.includes(cand)) return cand;
  }
  return allowed[0] || 'idle';
}

/** 动作是否一次性动作（rules.oneShotActions 优先，其次 actions.json 的 isOneShot） */
function isOneShotAction(type) {
  const coh = KB.rules.coherence || {};
  if (Array.isArray(coh.oneShotActions) && coh.oneShotActions.includes(type)) return true;
  return !!(KB.actions[type] && KB.actions[type].isOneShot);
}

/** 动作是否属于原地 locomotion（walk/run/stop/idle），walk/run 后可直接接 */
function isLocomotionStay(type) {
  return type === 'walk' || type === 'run' || type === 'stop' || type === 'idle';
}

// ============================================================
// 1. parseMacroActions — 解析宏语言文本
// ============================================================
export function parseMacroActions(macroText) {
  const parsed = {
    characters: [],
    sceneLines: [],
    cameraLines: [],
    subtitleLines: [],
    sectionOrder: [], // 记录原文件段落顺序，序列化时保持
    comments: [],     // 顶部 // 诊断注释
  };

  const lines = String(macroText).split('\n');
  let currentChar = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('//')) { parsed.comments.push(line); continue; }

    // 段落标题（section 名小写判断，角色 id 保留原始大小写）
    if (line.startsWith('[') && line.endsWith(']')) {
      const orig = line.slice(1, -1);
      const section = orig.toLowerCase();
      if (section === '场景' || section === 'scene') {
        currentChar = null;
        parsed.sectionOrder.push('scene');
      } else if (section === '镜头' || section === 'camera') {
        currentChar = null;
        parsed.sectionOrder.push('camera');
      } else if (section === '字幕' || section === 'subtitle') {
        currentChar = null;
        parsed.sectionOrder.push('subtitle');
      } else if (section.startsWith('人物') || section.startsWith('character')) {
        const id = orig.replace(/^(人物|character)/, '').trim()
          || String.fromCharCode(65 + parsed.characters.length);
        currentChar = { id, skin: 'hero', position: [0, 15, 0], actions: [] };
        parsed.characters.push(currentChar);
        parsed.sectionOrder.push({ kind: 'char', char: currentChar });
      }
      continue;
    }

    // 各段落内容
    const sec = parsed.sectionOrder[parsed.sectionOrder.length - 1];
    if (sec === 'scene') {
      parsed.sceneLines.push(line);
    } else if (sec === 'camera') {
      parsed.cameraLines.push(line);
    } else if (sec === 'subtitle') {
      parsed.subtitleLines.push(line);
    } else if (sec && sec.kind === 'char' && currentChar) {
      // 角色属性行
      const skinM = line.match(/skin\s*=\s*(\w+)/);
      const posM = line.match(/pos\s*=\s*([-0-9.,]+)/);
      if (skinM) currentChar.skin = skinM[1];
      if (posM) {
        const parts = posM[1].split(',').map(Number);
        currentChar.position = [parts[0] || 0, parts[1] || 15, parts[2] || 0];
      }
      // 动作行：`时间: 动作名 参数=值 ...`
      const actM = line.match(/^([\d.]+):\s*(\w+)\s*(.*)/);
      if (actM) {
        currentChar.actions.push({
          time: parseFloat(actM[1]),
          type: actM[2],
          params: parseParams(actM[3]),
          rawLine: line,
        });
      }
    }
  }

  return parsed;
}

// ============================================================
// 2. checkActionWhitelist — 场景动作白名单检查
//    禁止动作不删行，而是替换为该场景最接近的允许动作
// ============================================================
export function checkActionWhitelist(parsed, sceneType) {
  const issues = [];
  const scene = KB.scenes[sceneType] || KB.scenes['narrative'] || {};
  const forbidden = new Set(scene.forbiddenActions || []);
  const allowed = scene.allowedActions || [];
  if (forbidden.size === 0) return issues;

  for (const ch of parsed.characters) {
    for (const act of ch.actions) {
      if (!forbidden.has(act.type)) continue;
      const replacement = pickReplacementAction(act.type, allowed);
      issues.push({
        type: 'forbidden_action',
        char: ch.id,
        time: act.time,
        original: act.type,
        replaced: replacement,
        description: `场景「${sceneType}」禁止动作 ${act.type}（${ch.id} @ ${act.time}s），已替换为允许动作 ${replacement}`,
      });
      // 清掉与新动作无关的参数，避免序列化出无意义的 path=/target=
      delete act.params.path;
      delete act.params.speed;
      delete act.params.target;
      act.type = replacement;
      act.rawLine = null;
    }
  }
  return issues;
}

// ============================================================
// 3. checkTimeConflicts — 同一角色同一时间（差<0.1s）两个动作
//    策略：保留先出现的，删除后出现的
// ============================================================
export function checkTimeConflicts(parsed) {
  const issues = [];
  const EPS = 0.1;
  for (const ch of parsed.characters) {
    ch.actions.sort((a, b) => a.time - b.time);
    let i = 0;
    while (i < ch.actions.length - 1) {
      const a = ch.actions[i];
      const b = ch.actions[i + 1];
      if (Math.abs(b.time - a.time) < EPS) {
        ch.actions.splice(i + 1, 1);
        issues.push({
          type: 'time_conflict',
          char: ch.id,
          time: b.time,
          original: `${a.type}@${a.time}`,
          removed: b.type,
          description: `同一角色 ${ch.id} 在相近时间(差<${EPS}s)有两个动作 ${a.type} 与 ${b.type}，已删除后出现的 ${b.type}`,
        });
        continue; // 重新比对 i 与新的 i+1
      }
      i++;
    }
  }
  return issues;
}

// ============================================================
// 4. fixCoherence — 连贯性过渡
//    walk/run 后直接接非 locomotion → 中间插 stop(0.3s)
//    sit 后接非 pose → 中间插 stand
//    一次性动作被中断 → 仅记录 issue（hit 除外）
// [SSOT-ALIGN] 本层不校验动画引擎过渡时长（过渡时长属 characters.js 状态机，见 SSOT §3.1 默认 0.22s / §3.2 分类 fallback / §3.3 显式矩阵）
//   风险/盲点: 验证器只关心宏语言层时间线，插入 stop/stand 的时长取自 rules.json；0.22s 不进入本层计算
//   日期: 2026-09-15
// ============================================================
export function fixCoherence(parsed) {
  const issues = [];
  const coh = KB.rules.coherence || {};
  // [SSOT-ALIGN] 修改原因: stopDuration=0.3s 与 SSOT §3.4 一致（rules.json→coherence.stopDuration，walk/run 后插 stop），确认保留
  // 风险: stop 的"过渡感"由本层插入实现，非动画引擎原生过渡（SSOT §8.4.4）；描述建议值约 0.5s（server.mjs 铁律3），二者口径不同
  // 盲点: 若 rules.json stopDuration 被改，此处以 KB 为准；本兜底 0.3 仅在 KB 缺失时生效
  // 日期: 2026-09-15
  const stopDur = coh.stopDuration ?? 0.3;
  // [SSOT-ALIGN] 修改原因: standDuration=1.5s 与 SSOT §3.4 一致（rules.json→coherence.standDuration，sit 后插 stand），确认保留
  // 风险: 无；盲点: 无；日期: 2026-09-15
  const standDur = coh.standDuration ?? 1.5;

  for (const ch of parsed.characters) {
    ch.actions.sort((a, b) => a.time - b.time);
    const insertions = [];

    for (let i = 0; i < ch.actions.length - 1; i++) {
      const a = ch.actions[i];
      const b = ch.actions[i + 1];

      // walk/run 后直接接非 locomotion/非 face 动作 → 插 stop
      if ((a.type === 'walk' || a.type === 'run')
          && !isLocomotionStay(b.type) && b.type !== 'face') {
        const t = Math.max(a.time + stopDur, b.time - stopDur);
        insertions.push({
          time: t, type: 'stop', params: { dur: stopDur },
          description: `${ch.id} 的 ${a.type} 后直接接 ${b.type}，插入 stop(${stopDur}s) 过渡`,
        });
      }
      // sit 后接非 stand/sit → 插 stand
      if (a.type === 'sit' && b.type !== 'stand' && b.type !== 'sit') {
        // [SSOT-ALIGN] 修改原因: sit 缺 dur 时兜底 1.5→2.5，对齐 SSOT §1.1 sit=2.5（借用值，见 §8.3.1）
        // 风险: 此前按 1.5 预留的 stand 插入时点会晚 1.0s，可能使 stand 与后续动作时间冲突（由 checkTimeConflicts 兜底删后者）
        // 盲点: characters.js 的 sit() 无 duration 形参，2.5 仍是借用值
        // 日期: 2026-09-15
        const t = Math.max(a.time + (a.params.dur ?? 2.5), b.time - standDur);
        insertions.push({
          time: t, type: 'stand', params: { dur: standDur },
          description: `${ch.id} 的 sit 后直接接 ${b.type}，插入 stand 过渡`,
        });
      }
    }

    for (const ins of insertions) {
      ch.actions.push({ time: ins.time, type: ins.type, params: ins.params, rawLine: null });
      issues.push({
        type: 'coherence_transition',
        char: ch.id,
        time: ins.time,
        action: ins.type,
        description: ins.description,
      });
    }
    ch.actions.sort((a, b) => a.time - b.time);

    // 一次性动作被中断检查（hit 是唯一允许抢拍的动作，除外）
    // [FIX] 多角色(>=3)放宽oneshot打断判定 | 风险: 繁忙多角色场景下同角色快速连续oneshot本属有意编排，
    //       继续按"同角色自身下一动作太早"判中断会大量误报(TC-15/TC-19 coherence=0的来源之一)，
    //       故>=3角色时不再 emit oneshot_interrupted；双人(==2)保持原严格逻辑 | 日期:2026-09-15
    // 盲点: 真正的"被另一角色硬切打断"(跨角色时间窗重叠)未在本轮实现，留待后续按用例细化；
    //       时间冲突(checkTimeConflicts)本就只查同角色，多角色并行动作不受影响，无需改动
    const multiChar = parsed.characters.length >= 3;
    if (!multiChar) {
    for (let i = 0; i < ch.actions.length - 1; i++) {
      const a = ch.actions[i];
      const b = ch.actions[i + 1];
      if (a.type === 'hit' || b.type === 'hit') continue;
      if (!isOneShotAction(a.type)) continue;
      const dur = a.params.dur ?? (KB.actions[a.type] && KB.actions[a.type].params
        ? parseFloat(String(KB.actions[a.type].params.duration))
        // [SSOT-ALIGN] 修改原因: 通用兜底 1s；SSOT 未明确 validator 层通用兜底值，保留原值
        // 风险: 各动作真实 duration 默认见 SSOT §1.1（如 hit=0.5、dodge=0.6），此兜底偏长，oneshot 中断判定会偏松
        // 盲点: KB.actions 中的 duration 来自 actions.json（另一 Agent 负责），本次未改
        // 日期: 2026-09-15
        : 1);
      if (b.time < a.time + dur - 0.05) {
        issues.push({
          type: 'oneshot_interrupted',
          char: ch.id,
          time: b.time,
          original: a.type,
          interruptedBy: b.type,
          description: `一次性动作 ${a.type}(${a.time}s 起)尚未演完就被 ${b.type}(${b.time}s) 打断`,
        });
      }
    }
    } // end if(!multiChar)
  }
  return issues;
}

// ============================================================
// 5. fillMissingParams — 参数补全（不覆盖已有参数）
//    dur 按动作类型补；intensity 按 category 补；walk/run 补 speed
// ============================================================
export function fillMissingParams(parsed) {
  const issues = [];
  const pd = KB.rules.parameterDefaults || {};
  const durDefaults = pd.duration || {};
  const intDefaults = pd.intensity || {};
  const speedDefaults = pd.speed || {};

  for (const ch of parsed.characters) {
    for (const act of ch.actions) {
      const info = KB.actions[act.type] || {};
      const cat = info.category || 'default';

      // dur：auxiliary（face/stop）不补，避免给转身等过渡动作加噪音
      if (act.params.dur === undefined && cat !== 'auxiliary') {
        // [SSOT-ALIGN] 修改原因: 动作级 dur 补全优先读 rules.json(KB)，通用兜底 1.5；SSOT 未明确 validator 层通用兜底值，保留原值
        // 风险: KB 中各动作 duration 若与 SSOT §1.1 不一致（如 attack=1.5 vs 真实 1.0），本层会照单补全；KB 层由另一 Agent 负责，本次未改
        // 盲点: 本函数只"补缺失"，不覆盖 LLM 已给的 dur，也不做范围校验
        // 日期: 2026-09-15
        const d = durDefaults[act.type] ?? durDefaults.default ?? 1.5;
        act.params.dur = d;
        issues.push({
          type: 'missing_param', char: ch.id, time: act.time, action: act.type,
          param: 'dur', filledValue: d,
          description: `${ch.id}@${act.time}s ${act.type} 缺少 dur，补默认值 ${d}`,
        });
      }
      // intensity：按 category（social=0.8 / combat=1.5 / emotion=1.5 / locomotion=1.0）
      if (act.params.intensity === undefined && cat !== 'auxiliary') {
        // [SSOT-ALIGN] 修改原因: 全局默认 intensity=1.0，与 SSOT §2.1（characters.js 各方法签名 intensity=1.0）一致，确认保留
        // 风险: 本层只补缺失值，不对已有 intensity 做 clamp 校验；SSOT §2.1 全局上限 1.5、§2.2 分类上限（social/emotion/pose≤1.0，locomotion/combat≤1.5）
        // 盲点: 若需按分类硬截断，应在此处新增 clamp；本次按任务要求不新增校验逻辑，仅记录现状
        // 日期: 2026-09-15
        const v = intDefaults[cat] ?? intDefaults.default ?? 1.0;
        act.params.intensity = v;
        issues.push({
          type: 'missing_param', char: ch.id, time: act.time, action: act.type,
          param: 'intensity', filledValue: v,
          description: `${ch.id}@${act.time}s ${act.type} 缺少 intensity，按 category=${cat} 补 ${v}`,
        });
      }
      // speed：仅 walk/run
      if ((act.type === 'walk' || act.type === 'run') && act.params.speed === undefined) {
        // [SSOT-ALIGN] 修改原因: walk 默认 speed 2.0→3、run 默认 3.5→5，对齐 characters.js 方法签名 walkAlong(speed=3)/runAlong(speed=5)（SSOT §5.2）
        // 风险: KB(rules.json parameterDefaults.speed) 旧补全值 walk=2.0/run=3.5 被本层硬覆盖；原依赖补全速度的模板时序会变快
        // 盲点: SSOT §5.3 指出文档宣称 7 档 speed；[FIX] 本次已将校验档位对齐为 7 档(新增3.0)，与本默认值无关
        // 日期: 2026-09-15
        const ssotSpeedDefaults = { walk: 3, run: 5 };
        const v = ssotSpeedDefaults[act.type] ?? speedDefaults[act.type] ?? 2.0;
        act.params.speed = v;
        issues.push({
          type: 'missing_param', char: ch.id, time: act.time, action: act.type,
          param: 'speed', filledValue: v,
          description: `${ch.id}@${act.time}s ${act.type} 缺少 speed，补默认值 ${v}`,
        });
      }
      // path：移动类动作（needsPath）缺 path 时补一条确定性默认轨迹
      //   （从角色当前位置沿 +x 前进 2 米，保持 y 不变）
      // ★ 第184轮遗留修复：此前只补 speed 不补 path，导致 walk/run 缺 path 被引擎 lint 拦下
      const meta = getActionMeta(act.type);
      if (meta && meta.needsPath && act.params.path === undefined) {
        const pos = ch.position || [0, 15, 0];
        const [x, y, z] = pos;
        // 移动类默认前进 2 米（leap_back 后退 2 米）
        const dir = (act.type === 'leap_back') ? -2 : 2;
        const pathStr = `${x},${y},${z};${x + dir},${y},${z}`;
        act.params.path = pathStr;
        issues.push({
          type: 'missing_param', char: ch.id, time: act.time, action: act.type,
          param: 'path', filledValue: pathStr,
          description: `${ch.id}@${act.time}s ${act.type} 缺少 path，补默认轨迹 ${pathStr}`,
        });
      }
    }
  }
  return issues;
}

// ============================================================
// 6. fixTurnTaking — 回合制错位
//    两个角色同一时间（差<0.2s）做同类型动作 → 后出场角色延迟 0.2s
//    celebration 场景的 cheer 双人同步除外
// ============================================================
export function fixTurnTaking(parsed, sceneType) {
  const issues = [];
  const tt = KB.rules.turnTaking || {};
  if (tt.enabled === false) return issues;
  if (parsed.characters.length < 2) return issues;
  const offset = tt.defaultOffset ?? 0.2;

  // 汇总所有动作，按出场角色顺序记录
  const all = [];
  parsed.characters.forEach((ch, ci) => {
    ch.actions.forEach((act) => all.push({ ch, act, order: ci }));
  });
  all.sort((x, y) => x.act.time - y.act.time);

  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const dt = b.act.time - a.act.time;
      if (dt >= 0.2) break; // 已排序，后续时间差更大
      if (a.ch === b.ch) continue;
      if (a.act.type !== b.act.type) continue;
      // celebration 高潮允许双人同步 cheer
      if (sceneType === 'celebration' && b.act.type === 'cheer') continue;
      const newTime = Math.round((b.act.time + offset) * 10) / 10;
      issues.push({
        type: 'turn_taking',
        char: b.ch.id,
        time: b.act.time,
        newTime,
        action: b.act.type,
        description: `${b.ch.id} 与 ${a.ch.id} 在相近时间做相同动作 ${b.act.type}，将 ${b.ch.id} 的动作延迟 ${offset}s → ${newTime}`,
      });
      b.act.time = newTime;
    }
  }

  for (const ch of parsed.characters) {
    ch.actions.sort((x, y) => x.time - y.time);
  }
  return issues;
}

// ============================================================
// 6b. checkTurnSequence — 回合制"同角色连续动作"序列检查（coherence 扣分，只读不改时序）
//    把全角色动作摊平到一条时间线，按时间排序后统计"同一角色连续动作"的跑长(run length)。
//    - 双人(==2)：严格交替 A→B→A→B；同一角色连续 ≥2 次即违规(A→A 抢了对方回合)
//    - 多角色(>=3)：放宽为任意轮转 A→B→C→A 均允许；同一角色连续 ≤2 次放行，连续 ≥3 次才违规
// [FIX] 三角色回合制优化 | 风险: 阈值为初始版本(2/3)，4+角色混战/议事的真实节奏可能需后续按用例微调；
//       双人"严格交替"为本次按任务要求显式补出(A→A→B 应扣)，若旧2人用例此前未被此规则约束，会新出现该类扣分 | 日期:2026-09-15
//   | 盲点: 仅看时间相邻不看动作语义(attack连打2次可能是故意combo)；跨角色真·打断仍由 fixCoherence oneshot 与本函数共同覆盖
// ============================================================
export function checkTurnSequence(parsed) {
  const issues = [];
  if (!parsed || !Array.isArray(parsed.characters)) return issues;
  const n = parsed.characters.length;
  if (n < 2) return issues;

  // 摊平到一条时间线，附带角色id
  const seq = [];
  for (const ch of parsed.characters) {
    for (const act of ch.actions) seq.push({ charId: ch.id, type: act.type, time: act.time });
  }
  seq.sort((a, b) => a.time - b.time);

  // 触发阈值：双人=2次连续即违规；多角色=3次连续才违规
  const maxRun = (n === 2) ? 2 : 3;

  let runChar = null, runStart = 0, runLen = 0;
  const flushRun = (endTime) => {
    if (runChar !== null && runLen >= maxRun) {
      issues.push({
        type: 'turn_sequence',
        char: runChar, runLength: runLen, time: endTime,
        multiChar: n >= 3,
        description: (n === 2)
          ? `双人回合制：${runChar} 连续动作 ${runLen} 次，未严格交替(应 A→B→A→B)`
          : `多角色回合制：${runChar} 连续动作 ${runLen} 次(>${maxRun - 1})，应让位给其他角色`,
      });
    }
  };
  for (const s of seq) {
    if (s.charId === runChar) {
      runLen++;
    } else {
      flushRun(s.time);
      runChar = s.charId; runStart = s.time; runLen = 1;
    }
  }
  flushRun(seq.length ? seq[seq.length - 1].time : 0);
  return issues;
}

// ============================================================
// 7. checkTemplateCompliance — 模板遵循检查（warning，只读，不修改输出）
//    输入: parsed（已完成自动修正）+ sceneType；对照 templates.json 的 beat 骨架
//    (a) 每个 beat 时间窗内至少有一个动作（否则报未覆盖）
//    (b) 落在某 beat 内的动作应在该 beat 的 allowedActions 池中；池外且连场景全局池也不在才告警
//    (c) 游离在所有 beat 时间窗外的动作，至少应落在场景全局动作池（各 beat 池并集）内
// [SSOT-VALIDATOR] 修改原因: 阶段3A新增；让LLM偏离模板时有据可查
//   风险: LLM合理偏离模板时会产生大量误报，故全部为warning级别，绝不升级error、绝不自动改动作
//   盲点: beat按时间窗匹配，重叠beat(greeting 2.0-4.0/2.5-4.5)会让一个动作同时归属两个beat；
//         跨角色动作被摊平到同一条场景时间线判定，未区分A/B谁该做这一拍；全局池取beat并集，未交叉校验scenes.json
//   日期: 2026-09-15
// ============================================================
export function checkTemplateCompliance(parsed, sceneType) {
  const warnings = [];
  if (!sceneType || !parsed || !Array.isArray(parsed.characters)) return warnings;
  // 模板键名兜底：sceneType 可能是 "greeting" 或已带 "_standard"
  const tplKey = KB.templates[sceneType] ? sceneType : `${sceneType}_standard`;
  const tpl = KB.templates[tplKey];
  if (!tpl || !Array.isArray(tpl.beats)) return warnings;

  // 场景全局动作池 = 所有 beat allowedActions 并集（自 templates.json 内自取，不依赖 scenes.json）
  const globalPool = new Set();
  for (const beat of tpl.beats) {
    for (const a of (beat.allowedActions || [])) globalPool.add(a);
  }

  // 汇总所有角色动作到一条时间线（模板骨架是场景级时间线）
  const allActions = [];
  for (const ch of parsed.characters) {
    for (const act of ch.actions) allActions.push(act);
  }
  allActions.sort((a, b) => a.time - b.time);

  const beatWindow = (beat) => {
    const m = String(beat.time).match(/([\d.]+)\s*-\s*([\d.]+)/);
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : [-Infinity, Infinity];
  };

  tpl.beats.forEach((beat, idx) => {
    const [lo, hi] = beatWindow(beat);
    const label = `#${idx + 1}(${beat.action || ''})`;
    const inBeat = allActions.filter((a) => a.time >= lo && a.time <= hi);

    // (a) beat 覆盖检查
    if (inBeat.length === 0) {
      warnings.push({
        type: 'template_compliance', severity: 'warning', beatIndex: idx,
        description: `[template] 未覆盖beat ${label}: 期望动作池[${(beat.allowedActions || []).join(',')}]`,
      });
      return;
    }
    // (b) 落在该beat的动作是否在该beat允许池
    const pool = beat.allowedActions || [];
    for (const act of inBeat) {
      if (pool.length && !pool.includes(act.type)) {
        // 退一步：在场景全局池内则视为可接受（beat级精确匹配失败时的宽松兜底）
        if (globalPool.has(act.type)) continue;
        warnings.push({
          type: 'template_compliance', severity: 'warning', beatIndex: idx, char: act._charId,
          description: `[template] 动作 ${act.type} 不在beat ${label} 的允许动作池中[${pool.join(',')}]`,
        });
      }
    }
  });

  // (c) 游离动作：不在任何 beat 时间窗内，且不在全局池
  for (const act of allActions) {
    const inAnyBeat = tpl.beats.some((beat) => {
      const [lo, hi] = beatWindow(beat);
      return act.time >= lo && act.time <= hi;
    });
    if (!inAnyBeat && globalPool.size && !globalPool.has(act.type)) {
      warnings.push({
        type: 'template_compliance', severity: 'warning',
        description: `[template] 动作 ${act.type} 未落在任何beat时间窗，且不在场景全局动作池中`,
      });
    }
  }
  return warnings;
}

// ============================================================
// 8. checkVisualThresholds — 视觉阈值低强度警告（warning，只读）
//    对带 visualThreshold 的动作（walk/run/sit/wave/cheer/attack，来自 actions.json），
//    若 LLM 显式给的 intensity 低于阈值，提示"动作可能几乎不可见"。
// [SSOT-VALIDATOR] 修改原因: 阶段3A新增；防止低intensity导致动作在混合空间里 blendValue≈0 而看不见
//   风险: visualThreshold 是从混合空间 blendValue=0 临界点反推的推断值（SOT §2.4 / §8.2），
//         characters.js 并无 VISUAL_THRESHOLD 常量，阈值本身可能不准
//   盲点: 只在 LLM 显式给了 intensity 且低于阈值时告警；fillMissingParams 补的默认值不告警；
//         无 visualThreshold 字段的动作（nod/point/hit 等）不在检查范围
//   日期: 2026-09-15
// ============================================================
export function checkVisualThresholds(parsed) {
  const warnings = [];
  if (!parsed || !Array.isArray(parsed.characters)) return warnings;
  for (const ch of parsed.characters) {
    for (const act of ch.actions) {
      const info = KB.actions[act.type];
      const thrField = info && info.visualThreshold;
      if (thrField === undefined || thrField === null) continue;
      const v = act.params && act.params.intensity;
      if (v === undefined || v === null) continue; // 未显式给intensity不报（默认补全后不归咎LLM）
      // [M2-M3] 子任务A3 | 原因: visualThreshold已从裸数值升级为对象{invisibleThreshold,normalRange,maxEffective,weightFormula}
      //   | 风险: 旧数值写法仍需兼容；walk/run的invisibleThreshold是字符串"never (floor 0.06)"，无数值阈值可比较，必须跳过
      //   | 盲点: normalRange下限由halfVisibleThreshold推断；只对<0.3做自动修正，接近阈值(0.3~invisibleThreshold)保留，
      //   |        防止把"刻意压低的含蓄表达"误改成满幅；attack normalRange下限=0.9，修正跳变较大
      //   日期:2026-09-15
      let invisible = null;
      let normalLow = null;
      if (typeof thrField === 'object') {
        if (typeof thrField.invisibleThreshold === 'number') {
          invisible = thrField.invisibleThreshold;
          if (Array.isArray(thrField.normalRange)) normalLow = thrField.normalRange[0];
        } else {
          continue; // walk/run: "never (floor ...)" — 永不完全不可见，无需告警/修正
        }
      } else {
        invisible = Number(thrField);
        normalLow = invisible; // 旧口径无normalRange，退化为阈值本身
      }
      if (v < invisible) {
        // 修正策略：只修正明显低于阈值的(v<0.3)，自动抬到normalRange下限；接近阈值(v≥0.3)保留并warning
        if (v < 0.3 && normalLow != null) {
          act.params.intensity = normalLow;
          warnings.push({
            type: 'visual_threshold_autofix',
            char: ch.id, time: act.time, action: act.type,
            originalIntensity: v, fixedIntensity: normalLow, threshold: invisible,
            description: `[visual-threshold] ${act.type} intensity=${v} 远低于视觉阈值${invisible}(<0.3)，自动修正到正常档下限${normalLow}`,
          });
        } else {
          warnings.push({
            type: 'visual_threshold', severity: 'warning',
            char: ch.id, time: act.time, action: act.type, intensity: v, threshold: invisible,
            description: `[visual-threshold] ${act.type} intensity=${v} 低于视觉阈值${invisible}，动作可能几乎不可见(接近阈值，保留未改)`,
          });
        }
      }
    }
  }
  return warnings;
}

// ============================================================
// 8.5 checkTransitionTiming — 相邻动作时间戳 vs 过渡时长（auto-fix）
//    同一角色相邻动作时间差若小于该状态对的过渡时长，自动把后一个动作延后到过渡完成。
// [M2-M3] 子任务B3 | 原因: 从prompt-kb/transitions.json读取45对显式过渡时长，防止两个动作挤在一起
//   | 风险: 状态对用characters.js内部状态名(walking/waving)，宏名walk/wave需先映射；at_end对由引擎自动对齐剩余时间，
//   |       本检查跳过at_end对，只对crossfade对做时间差校验，避免误推后一个动作
//   | 盲点: 找不到对应状态对时用categoryFallback.default=0.22；face/stop辅助命令无状态，跳过；
//   |       只看时间差不看动作duration，oneshot是否演完由fixCoherence的oneshot_interrupted兜底
//   日期: 2026-09-15
// ============================================================
const ACTION_TO_STATE = {
  idle: 'idle', walk: 'walking', run: 'running', sit: 'sitting', stand: 'standing',
  wave: 'waving', nod: 'nodding', shake_head: 'shaking_head', look_around: 'looking_around',
  point: 'pointing', bow: 'bowing', shrug: 'shrugging', cheer: 'cheering', stretch: 'stretching',
  attack: 'attacking', kick: 'kicking', uppercut: 'uppercutting', cast: 'casting',
  jump: 'jumping', hit: 'hit', dodge: 'dodge', backstep: 'backstepping',
};

function lookupTransitionDuration(fromState, toState) {
  const tr = KB.transitions;
  if (!tr || !Array.isArray(tr.explicitTransitions)) return null;
  for (const pair of tr.explicitTransitions) {
    if (pair.from === fromState && pair.to === toState) return pair;
  }
  return null;
}

export function checkTransitionTiming(parsed) {
  const issues = [];
  if (!parsed || !Array.isArray(parsed.characters)) return issues;
  const fallbackDefault = (KB.transitions.categoryFallback && KB.transitions.categoryFallback.default) ?? 0.22;

  for (const ch of parsed.characters) {
    ch.actions.sort((a, b) => a.time - b.time);
    for (let i = 0; i < ch.actions.length - 1; i++) {
      const a = ch.actions[i];
      const b = ch.actions[i + 1];
      const fromState = ACTION_TO_STATE[a.type];
      const toState = ACTION_TO_STATE[b.type];
      if (!fromState || !toState) continue; // face/stop/未知动作无状态，跳过

      const pair = lookupTransitionDuration(fromState, toState);
      // at_end：引擎自动对齐旧动作剩余时间，不卡固定时间差，跳过
      if (pair && pair.mode === 'at_end') continue;
      const need = pair ? pair.duration : fallbackDefault;

      const gap = b.time - a.time;
      if (gap < need) {
        const newTime = Math.round((a.time + need) * 100) / 100;
        issues.push({
          type: 'transition_timing',
          char: ch.id, time: b.time, newTime, action: b.type,
          prevAction: a.type, needDuration: need,
          description: `[transition] ${ch.id}: ${a.type}(${fromState})→${b.type}(${toState}) 时间差${gap.toFixed(2)}s小于过渡时长${need}s，延后 ${b.type} → ${newTime}s`,
        });
        b.time = newTime;
      }
    }
    ch.actions.sort((a, b) => a.time - b.time);
  }
  return issues;
}

// ============================================================
// 8.6 checkBlendSpaceParams — 混合空间参数有效性（warning + run blend2d自动补全）
//    (a) 有混合空间的动作：intensity 是否落在[invisibleThreshold, maxEffective]
//    (b) walk/run：speed 是否在合法档位 {1.2,2.0,2.5,3.0,3.5,5.0,6.0}
// [FIX] run缺blend2d自动补全 | 风险: 见函数内注释 | 日期:2026-09-15
// [M2-M3] 子任务C3 | 原因: 从actions.json blendSpace对象与SOT speed档位做参数合法性校验
//   | 风险: 只warning不改值——故意的艺术夸张(如attack 1.4)可能是有意的；speed偏离档位也可能是自由节奏
//   |       例外：run动作缺blend2d时会按speed档位自动补全(写入params并计入fixedCount)，仅补缺失不覆盖
//   | 盲点: bow/kick把2D空间钉死顶点，intensity不影响幅度，故不查它们的intensity区间；
//   |       walk/run的invisibleThreshold是字符串floor，跳过intensity下限比较，只查speed档位与maxEffective
//   日期: 2026-09-15
// ============================================================
const SPEED_GEARS = [1.2, 2.0, 2.5, 3.0, 3.5, 5.0, 6.0];

export function checkBlendSpaceParams(parsed) {
  const warnings = [];
  if (!parsed || !Array.isArray(parsed.characters)) return warnings;

  for (const ch of parsed.characters) {
    for (const act of ch.actions) {
      const info = KB.actions[act.type];
      if (!info) continue;
      const bs = info.blendSpace;
      const thr = info.visualThreshold;

      // (a) intensity 区间检查：仅对有数值invisibleThreshold的动作（wave/sit/cheer/attack）
      if (bs && thr && typeof thr === 'object' && typeof thr.invisibleThreshold === 'number') {
        const v = act.params && act.params.intensity;
        if (v !== undefined && v !== null) {
          const lo = thr.invisibleThreshold;
          const hi = thr.maxEffective;
          if (hi != null && v > hi) {
            warnings.push({
              type: 'blend_space_param', severity: 'warning',
              char: ch.id, time: act.time, action: act.type, param: 'intensity', value: v,
              description: `[blend-space] ${act.type} intensity=${v} 超过混合空间满幅上界${hi}（超出部分不再增加幅度），建议≤${hi}`,
            });
          }
        }
      }

      // (b) walk/run speed 档位检查
      if (act.type === 'walk' || act.type === 'run') {
        const sp = act.params && act.params.speed;

        // [FIX] run动作缺少blend2d时按speed档位自动补全 | 风险: speed→blend2d映射为推测档位，实际视觉效果需后续按画面调优；
        //       用户可能故意省略blend2d交给引擎自动算，故只在缺失时补全、不覆盖已有值，并在issues留痕 | 日期:2026-09-15
        // 经核对 characters.js：blend2d 宏参数实为 x,y 坐标(0~1)，_moveBlendSpace2D 内部命名点 idle=(0,0)/walking=(1,0)/running=(0.5,1)；
        // 故按 speed 档位映射到对应坐标写入 params.blend2d={x,y}，与 serializeMacro / macro-system.js 的 x,y 消费口径一致。
        if (act.type === 'run' && !act.params.blend2d) {
          let name, bx, by;
          if (sp === undefined || sp === null) { name = 'walking'; bx = 1.0; by = 0.0; }      // speed缺失默认中速跑
          else if (sp <= 2)                   { name = 'idle';    bx = 0.0; by = 0.0; }      // 慢跑≈行走
          else if (sp <= 3.5)                 { name = 'walking'; bx = 1.0; by = 0.0; }      // 中速跑
          else                                { name = 'running'; bx = 0.5; by = 1.0; }     // 快跑
          act.params.blend2d = { x: bx, y: by };
          warnings.push({
            type: 'blend_space_param_autofix',
            char: ch.id, time: act.time, action: act.type, param: 'blend2d',
            filledValue: `${bx},${by}`,
            description: `[blend-space-autofix] ${act.type} speed=${(sp == null ? '缺失' : sp)} 缺少blend2d，按speed档位自动补全为${name}(x=${bx},y=${by})`,
          });
        }

        if (sp !== undefined && sp !== null) {
          const inGear = SPEED_GEARS.some((g) => Math.abs(g - sp) < 1e-6);
          if (!inGear) {
            warnings.push({
              type: 'blend_space_param', severity: 'warning',
              char: ch.id, time: act.time, action: act.type, param: 'speed', value: sp,
              description: `[blend-space] ${act.type} speed=${sp} 不在合法${SPEED_GEARS.length}档{${SPEED_GEARS.join(',')}}，建议取最近档`,
            });
          }
          // speed>3 必须带blend2d（run 已在上方自动补全，此处仅对未补全者/或walk 告警）
          if (sp > 3 && !act.params.blend2d) {
            warnings.push({
              type: 'blend_space_param', severity: 'warning',
              char: ch.id, time: act.time, action: act.type, param: 'blend2d',
              description: `[blend-space] ${act.type} speed=${sp}>3 必须带blend2d=x,y坐标，否则行走/奔跑混合不正确`,
            });
          }
        }
      }
    }
  }
  return warnings;
}

// ============================================================
// 8.7 checkActionClassification — 动作分类与参数约束（warning，不自动修正）
//    (a) 分类参数约束：social/pose/cheer intensity≤1.0，attack≤1.3，其余≤1.5
//    (b) 场景-分类粗匹配：combat动作出现在非fight/celebration弱战斗场景时提示
// [M2-M3] 子任务D3 | 原因: 从classification.json读取6类paramConstraints做分类口径校验
//   | 风险: 只warning不改值；场景违禁动作已由checkActionWhitelist处理，这里只做参数层面的分类约束
//   | 盲点: 场景-分类匹配较粗，celebration允许cheer(emotion)与jump(combat)，不能简单"非fight禁combat"，
//   |       故仅对combat动作出现在greeting/conversation/explore/narrative这类明确非战斗场景给提示
//   日期: 2026-09-15
// ============================================================
const PEACEFUL_SCENES = new Set(['greeting', 'conversation', 'explore', 'narrative']);
// ★ 第90轮：加 export（成员不变）。3→2 管线的叙事-动作一致性检查（macro-to-storyboard-pipeline.js）
//   以本表为经典战斗动作单一真源，再并上 node-registry 的 stance 武器攻守族。消费方只增不改语义。
export const COMBAT_ACTIONS = new Set(['attack', 'kick', 'uppercut', 'cast', 'jump', 'hit', 'dodge', 'backstep']);

export function checkActionClassification(parsed, sceneType) {
  const warnings = [];
  if (!parsed || !Array.isArray(parsed.characters)) return warnings;

  for (const ch of parsed.characters) {
    for (const act of ch.actions) {
      const info = KB.actions[act.type];
      if (!info) continue;
      const cat = info.category;
      const v = act.params && act.params.intensity;

      // (a) 分类参数约束
      if (v !== undefined && v !== null) {
        if ((cat === 'social' || cat === 'pose') && v > 1.0) {
          warnings.push({
            type: 'classification_param', severity: 'warning',
            char: ch.id, time: act.time, action: act.type, category: cat, intensity: v,
            description: `[classification] ${act.type}属${cat}类，intensity=${v}超过${cat}类上限1.0，建议≤1.0`,
          });
        }
        if (act.type === 'cheer' && v > 1.0) {
          warnings.push({
            type: 'classification_param', severity: 'warning',
            char: ch.id, time: act.time, action: act.type, category: cat, intensity: v,
            description: `[classification] cheer intensity=${v}超过上界1.0（旧模板1.5-2.0已废弃）`,
          });
        }
        if (act.type === 'attack' && v > 1.3) {
          warnings.push({
            type: 'classification_param', severity: 'warning',
            char: ch.id, time: act.time, action: act.type, category: cat, intensity: v,
            description: `[classification] attack intensity=${v}超过满幅上界1.3（超出部分不再增加幅度）`,
          });
        }
        if (v > 1.5) {
          warnings.push({
            type: 'classification_param', severity: 'warning',
            char: ch.id, time: act.time, action: act.type, category: cat, intensity: v,
            description: `[classification] intensity=${v}超过全局硬上限1.5，渲染层会被clamp`,
          });
        }
      }

      // (b) 场景-分类粗匹配：combat动作出现在明确和平场景
      if (PEACEFUL_SCENES.has(sceneType) && COMBAT_ACTIONS.has(act.type)) {
        warnings.push({
          type: 'classification_scene', severity: 'warning',
          char: ch.id, time: act.time, action: act.type, scene: sceneType,
          description: `[classification] ${sceneType}是和平场景，出现combat动作${act.type}，请确认是否场景误切或应替换为social动作`,
        });
      }
    }
  }
  return warnings;
}

// ============================================================
// 8.8 checkCommonErrors — 常见错误模式兜底（warning，不自动修正）
//    只检查尚未被既有函数覆盖的模式：
//    (a) 恢复拍缺失：uppercut/jump/cast 后未接 idle/backstep
//    (b) 连续高强度combat无喘息：attack→attack(或kick→attack)间隔<0.5s
//    (c) 孤立受击：hit/dodge 前0.5s内无任何攻击类动作
//    (d) 同帧矛盾：walk/idle 与 wave/attack/sit 同时间点共存
// [M2-M3] 子任务F3 | 原因: 基于errorcases.json补充既有fixCoherence/fillMissingParams/checkActionWhitelist未覆盖的错误模式
//   | 风险: 只warning不改值；受击配对时序需跨角色上下文，本检查为粗粒度，可能误报
//   | 盲点: 时间重叠(checkTimeConflicts)/缺stop(fixCoherence)/参数缺失(fillMissingParams)/场景违禁(checkActionWhitelist)已存在，不重复；
//   |       受击时序精确配对(谁打谁)需turnPairs语义，本层只查"孤立hit"粗信号
//   日期:2026-09-15
// ============================================================
const RECOVERY_AFTER = new Set(['uppercut', 'jump', 'cast']);
const RECOVERY_OK = new Set(['idle', 'backstep', 'hit', 'dodge']);
const HEAVY_COMBAT = new Set(['attack', 'kick', 'uppercut', 'cast']);
const ATTACK_LIKE = new Set(['attack', 'kick', 'uppercut', 'cast', 'dodge']);

export function checkCommonErrors(parsed, sceneType) {
  const warnings = [];
  if (!parsed || !Array.isArray(parsed.characters)) return warnings;

  for (const ch of parsed.characters) {
    const acts = ch.actions.slice().sort((a, b) => a.time - b.time);
    for (let i = 0; i < acts.length; i++) {
      const cur = acts[i];
      // (a) 恢复拍缺失
      if (RECOVERY_AFTER.has(cur.type)) {
        const nxt = acts[i + 1];
        if (!nxt || !(RECOVERY_OK.has(nxt.type) || nxt.time - cur.time >= 0.5)) {
          warnings.push({
            type: 'common_error', severity: 'warning',
            char: ch.id, time: cur.time, action: cur.type,
            description: `[common-error] 高强度动作${cur.type}后未接idle/backstep恢复拍(下一个动作:${nxt ? nxt.type : '无'})`,
          });
        }
      }
      // (b) 连续高强度combat无喘息
      if (HEAVY_COMBAT.has(cur.type)) {
        const nxt = acts[i + 1];
        if (nxt && HEAVY_COMBAT.has(nxt.type) && nxt.time - cur.time < 0.5) {
          warnings.push({
            type: 'common_error', severity: 'warning',
            char: ch.id, time: nxt.time, action: nxt.type,
            description: `[common-error] ${cur.type}→${nxt.type} 间隔仅${(nxt.time - cur.time).toFixed(2)}s，高强度combat连打无喘息(应≥0.5s或插idle)`,
          });
        }
      }
      // (c) 孤立受击：hit 前0.5s内无攻击类动作
      if (cur.type === 'hit') {
        const prev = acts[i - 1];
        const hasAttack = prev && ATTACK_LIKE.has(prev.type) && (cur.time - prev.time) <= 0.5;
        if (!hasAttack) {
          warnings.push({
            type: 'common_error', severity: 'warning',
            char: ch.id, time: cur.time, action: 'hit',
            description: `[common-error] hit受击@${cur.time} 前0.5s内无攻击类动作，受击失去依据`,
          });
        }
      }
      // (d) 同帧矛盾：walk/idle 与 wave/attack/sit 同时刻(差<0.05)
      if (cur.type === 'walk' || cur.type === 'idle') {
        for (let j = 0; j < acts.length; j++) {
          if (j === i) continue;
          const o = acts[j];
          if ((o.type === 'wave' || o.type === 'attack' || o.type === 'sit' || o.type === 'bow')
              && Math.abs(o.time - cur.time) < 0.05) {
            warnings.push({
              type: 'common_error', severity: 'warning',
              char: ch.id, time: cur.time, action: cur.type, conflict: o.type,
              description: `[common-error] 同一时间点${cur.type}与${o.type}矛盾共存，应先后排列`,
            });
          }
        }
      }
    }
  }
  return warnings;
}

// ============================================================
// 9. recognizeActionChains — 动作链识别与建议（info，只读，不修改输出）
//    扫描 templates.json 的 actionChains，在每个角色的动作类型序列中做连续子序列匹配：
//    完整命中 → 确认；命中前缀(≥2步) → 建议补全剩余步骤。
// [SSOT-VALIDATOR] 修改原因: 阶段3A新增；把高频预制序列(问候/告别/攻击/连击/对话链)识别出来给诊断
//   风险: 纯动作类型连续子序列匹配，无时间对齐、无语义上下文，随机出现的 walk→stop→face 会被误识别为问候链前缀
//   盲点: 只按 triggerScenes 过滤与当前场景相关的链以降噪；跨角色动作不拼接；
//         链内重复 idle（对话链 idle→…→idle）按出现顺序贪心消费，只报告每角色每链最长一次
//   日期: 2026-09-15
// ============================================================
export function recognizeActionChains(parsed, sceneType) {
  const infos = [];
  const chains = KB.templates && KB.templates.actionChains;
  if (!chains || !parsed || !Array.isArray(parsed.characters)) return infos;

  for (const ch of parsed.characters) {
    const seq = ch.actions.slice().sort((a, b) => a.time - b.time).map((a) => a.type);
    if (seq.length === 0) continue;

    for (const [chainId, chain] of Object.entries(chains)) {
      // 只识别与当前场景相关的链（triggerScenes 含 sceneType），降低随机误识别
      if (sceneType && Array.isArray(chain.triggerScenes)
          && !chain.triggerScenes.includes(sceneType)) continue;
      const want = chain.sequence || [];
      if (want.length === 0) continue;

      // 在 seq 中找 want 的最长连续前缀命中长度
      let best = 0;
      for (let start = 0; start < seq.length; start++) {
        let k = 0;
        while (k < want.length && start + k < seq.length && seq[start + k] === want[k]) k++;
        if (k > best) best = k;
      }
      if (best < 2) continue; // 单步巧合不报

      const matched = want.slice(0, best).join('→');
      const name = chain.name || chainId;
      if (best >= want.length) {
        infos.push({
          type: 'action_chain', severity: 'info', char: ch.id, chain: chainId, matchLength: best,
          description: `[action-chain] 完整匹配${name}(${matched})`,
        });
      } else {
        const suggest = want.slice(best).join('→');
        infos.push({
          type: 'action_chain', severity: 'info', char: ch.id, chain: chainId, matchLength: best,
          description: `[action-chain] 识别到${name}前${best}步(${matched})，建议补充${suggest}完成链`,
        });
      }
    }
  }
  return infos;
}

// ============================================================
// 7.0 calculateQualityScore — 质量评分（M4.1，只读，不改输出）
//    输入: parsed(已修正) + sceneType + issues(全量diagnostics)
//    输出: { total:0-100, dimensions:{...}, grade:A|B|C|D|F }
//    五维度权重: coherence=25 / params=20 / sceneMatch=20 / template=15 / structure=20
// [M4.1] 质量评分 | 按issues.type标签路由扣分(每类问题只进一个维度以去重)，结构/时长/face缺失等在函数内补查
//   | 风险: 权重初始值主观(待A/B调优)；grade分数线(A≥90/B≥75/C≥60/D≥40/F<40)为主观划分；
//   |       评分纯规则，无法评估"动作好不好看"这类视觉效果
//   | 盲点: sceneConfidence扣分(占sceneMatch 5分)由 [M4.2] 接通调用链：validateAndFix options.sceneConfidence 透传；
//   |       未传入时不扣分但在deductions留痕"sceneConfidence未提供"，兼容旧调用；
//   |       同一问题(如缺stop)已被fixCoherence自动插入，这里按"插入次数"折算扣2分/次，非漏报计数
//   日期:2026-09-15
// ============================================================
// [M4.2] sceneConfidence | calculateQualityScore 新增第4参 options，读取 options.sceneConfidence | 风险: 旧3参调用时 options={} 走 undefined 兼容分支不扣分 | 盲点: 无 | 日期:2026-09-15
function calculateQualityScore(parsed, sceneType, issues, options = {}) {
  const { sceneConfidence } = options;
  const issuesArr = Array.isArray(issues) ? issues : [];
  const chars = (parsed && Array.isArray(parsed.characters)) ? parsed.characters : [];
  const sectionOrder = (parsed && Array.isArray(parsed.sectionOrder)) ? parsed.sectionOrder : [];

  // 各维度初始满分
  const dim = {
    coherence: { max: 25, deductions: [] },
    params: { max: 20, deductions: [] },
    sceneMatch: { max: 20, deductions: [] },
    template:  { max: 15, deductions: [], bonuses: [] },
    structure: { max: 20, deductions: [] },
  };
  const addDeduct = (name, reason, count, per) => {
    if (!count || count <= 0) return;
    dim[name].deductions.push({ reason, count, perDeduct: per, total: count * per });
  };

  // ---- 1) 按 issue.type 聚合计数（每类只路由一个维度，天然去重）----
  const cnt = {
    time_conflict: 0, oneshot_interrupted: 0, turn_taking: 0,
    turn_sequence: 0,
    coherence_transition: 0, transition_timing: 0,
    forbidden_action: 0, classification_scene: 0,
    visual_threshold: 0, missing_param: 0,
    template_uncovered: 0, template_outofpool: 0,
    action_chain_complete: 0,
    intensity_over: 0, speed_bad: 0,
  };
  for (const it of issuesArr) {
    const t = it.type || '';
    switch (t) {
      case 'time_conflict': cnt.time_conflict++; break;
      case 'oneshot_interrupted': cnt.oneshot_interrupted++; break;
      case 'turn_taking': cnt.turn_taking++; break;
      // [FIX] turn_sequence 路由到coherence | 风险: 无 | 日期:2026-09-15
      case 'turn_sequence': cnt.turn_sequence++; break;
      case 'coherence_transition': cnt.coherence_transition++; break;
      case 'transition_timing': cnt.transition_timing++; break;
      case 'forbidden_action': cnt.forbidden_action++; break;
      case 'classification_scene': cnt.classification_scene++; break;
      case 'visual_threshold':
      case 'visual_threshold_autofix': cnt.visual_threshold++; break;
      case 'missing_param': cnt.missing_param++; break;
      case 'template_compliance':
        // 区分"beat未覆盖"与"动作不在beat允许池/游离池外"
        if (/未覆盖beat/.test(it.description || '')) cnt.template_uncovered++;
        else cnt.template_outofpool++;
        break;
      case 'action_chain':
        if (/完整匹配/.test(it.description || '')) cnt.action_chain_complete++;
        break;
      case 'classification_param':
      case 'blend_space_param': {
        // intensity超限(>1.5或超maxEffective) → -4；speed非7档 → -2
        const desc = it.description || '';
        if (it.param === 'speed' || /speed/.test(desc)) cnt.speed_bad++;
        else cnt.intensity_over++;
        break;
      }
      default: break; // oneshot_interrupted 之外的其他类型不计分
    }
  }

  // ---- 2) 维度1：动作连贯性(25) ----
  addDeduct('coherence', '时间冲突(同角色动作时间重叠)', cnt.time_conflict, 3);
  addDeduct('coherence', 'one-shot动作未演完被打断', cnt.oneshot_interrupted, 3);
  addDeduct('coherence', '回合制错位(双人同动作同步未错开)', cnt.turn_taking, 2);
  // [FIX] 同角色连续动作跑长违规(双人≥2次/多角色≥3次) | 风险: 无 | 日期:2026-09-15
  addDeduct('coherence', '同角色连续动作抢回合', cnt.turn_sequence, 2);
  addDeduct('coherence', '缺少过渡动作(自动插入stop/stand)', cnt.coherence_transition, 2);
  addDeduct('coherence', '过渡时序过短(相邻动作间隔<过渡时长)', cnt.transition_timing, 1);

  // ---- 3) 维度2：参数合理性(20) ----
  addDeduct('params', 'intensity超出范围(>1.5或超maxEffective)', cnt.intensity_over, 4);
  addDeduct('params', 'intensity低于视觉阈值(可能不可见)', cnt.visual_threshold, 2);
  addDeduct('params', 'speed不在合法7档内', cnt.speed_bad, 2);
  // duration 过短/过长：函数内扫描
  let durBad = 0;
  for (const ch of chars) for (const a of ch.actions) {
    const d = a.params && a.params.dur;
    if (typeof d === 'number' && isFinite(d) && (d < 0.3 || d > 5)) durBad++;
  }
  addDeduct('params', 'duration过短(<0.3s)或过长(>5s)', durBad, 1);
  addDeduct('params', '必填参数缺失(已自动补全)', cnt.missing_param, 1);

  // ---- 4) 维度3：场景匹配(20) ----
  addDeduct('sceneMatch', '禁止动作泄漏(已替换为允许动作)', cnt.forbidden_action, 5);
  addDeduct('sceneMatch', '动作分类与场景不匹配(和平场景出现combat动作)', cnt.classification_scene, 3);
  // [M4.2] sceneConfidence | sceneMatch维度内的置信度评分项(占5分)：
  //   >=0.8不扣分(5分全得) / 0.5~0.8扣2分(得3分) / 0.3~0.5扣3分(得2分) / <0.3扣5分(得0分) / undefined不扣分但留痕
  //   与其他sceneMatch扣分叠加，维度总分由 finalize 钳制在[0,20] | 风险: narrative兜底(0.3)本可能是正确场景却扣3分，属参考指标 | 盲点: 置信度是"系统确定度"非"识别正确率" | 日期:2026-09-15
  if (sceneConfidence === undefined) {
    dim.sceneMatch.deductions.push({ reason: 'sceneConfidence未提供(兼容旧调用)', count: 0, perDeduct: 0, total: 0 });
  } else if (sceneConfidence >= 0.8) {
    // 高置信度，不扣分
  } else if (sceneConfidence >= 0.5) {
    dim.sceneMatch.deductions.push({ reason: `场景识别置信度偏低(${sceneConfidence}∈[0.5,0.8))`, count: 1, perDeduct: 2, total: 2 });
  } else if (sceneConfidence >= 0.3) {
    dim.sceneMatch.deductions.push({ reason: `场景识别置信度低(${sceneConfidence}∈[0.3,0.5))`, count: 1, perDeduct: 3, total: 3 });
  } else {
    dim.sceneMatch.deductions.push({ reason: `场景识别置信度极低(${sceneConfidence}<0.3)`, count: 1, perDeduct: 5, total: 5 });
  }
  // 双人互动场景无 face 动作
  let noFace = 0;
  if (chars.length >= 2) {
    const hasFace = chars.some((ch) => ch.actions.some((a) => a.type === 'face'));
    if (!hasFace) noFace = 1;
  }
  addDeduct('sceneMatch', '双人互动场景缺少face动作', noFace, 3);

  // ---- 5) 维度4：模板遵循(15，可+2动作链奖励但不超过15) ----
  addDeduct('template', 'beat未覆盖(模板beat无对应动作)', cnt.template_uncovered, 2);
  addDeduct('template', '动作不在beat允许池内', cnt.template_outofpool, 1);
  if (cnt.action_chain_complete > 0) {
    dim.template.bonuses.push({
      reason: '完整识别到动作链',
      count: cnt.action_chain_complete,
      perBonus: 2,
      total: cnt.action_chain_complete * 2,
    });
  }

  // ---- 6) 维度5：结构完整性(20) ----
  const hasScene = sectionOrder.includes('scene');
  const hasCamera = sectionOrder.includes('camera');
  if (!hasScene) dim.structure.deductions.push({ reason: '缺少场景块', count: 1, perDeduct: 5, total: 5 });
  if (chars.length === 0) dim.structure.deductions.push({ reason: '缺少人物块', count: 1, perDeduct: 5, total: 5 });
  if (!hasCamera) dim.structure.deductions.push({ reason: '缺少镜头块(可选块，不强制)', count: 1, perDeduct: 3, total: 3 });
  // 动作行格式错误/必填字段缺失 + 时间戳非升序（同角色内）
  let malformed = 0, unsorted = 0;
  for (const ch of chars) {
    let prev = -Infinity;
    for (const a of ch.actions) {
      if (typeof a.time !== 'number' || !a.type) malformed++;
      if (typeof a.time === 'number' && a.time < prev - 1e-9) unsorted++;
      prev = a.time;
    }
  }
  if (malformed) addDeduct('structure', '动作行格式错误或必填字段缺失', malformed, 3);
  if (unsorted)  addDeduct('structure', '时间戳非升序(同一角色内)', unsorted, 2);

  // ---- 7) 汇总各维度得分（0≤score≤max，template允许奖励但封顶max）----
  const finalize = (d) => {
    const deduct = d.deductions.reduce((s, x) => s + x.total, 0);
    const bonus = (d.bonuses || []).reduce((s, x) => s + x.total, 0);
    let score = d.max - deduct + bonus;
    if (score < 0) score = 0;
    if (score > d.max) score = d.max;
    const out = { score, deductions: d.deductions };
    if (d.bonuses && d.bonuses.length) out.bonuses = d.bonuses;
    return out;
  };
  const dimensions = {
    coherence: finalize(dim.coherence),
    params: finalize(dim.params),
    sceneMatch: finalize(dim.sceneMatch),
    template: finalize(dim.template),
    structure: finalize(dim.structure),
  };
  const total = dimensions.coherence.score + dimensions.params.score
    + dimensions.sceneMatch.score + dimensions.template.score + dimensions.structure.score;
  const grade = total >= 90 ? 'A' : total >= 75 ? 'B' : total >= 60 ? 'C' : total >= 40 ? 'D' : 'F';
  return { total, dimensions, grade };
}

// ============================================================
// 7. validateAndFix — 主验证入口
//    执行顺序：parse → whitelist → coherence → fillParams → turnTaking → conflicts →
//              模板遵循 / 视觉阈值 / 动作链识别（三项只读诊断）→ serialize
// ============================================================
// [M4.2] sceneConfidence | validateAndFix 新增第3参 options(可选)，把 options.sceneConfidence 透传给 calculateQualityScore | 风险: 旧2参调用兼容(options={}，sceneConfidence=undefined走不扣分分支) | 盲点: 无 | 日期:2026-09-15
export function validateAndFix(macroText, sceneType, options = {}) {
  const { sceneConfidence } = options;
  const issues = [];
  const parsed = parseMacroActions(macroText);

  issues.push(...checkActionWhitelist(parsed, sceneType));
  issues.push(...fixCoherence(parsed));
  issues.push(...fillMissingParams(parsed));
  issues.push(...fixTurnTaking(parsed, sceneType));
  // [FIX] 三角色回合制 | 在时间冲突之前做同角色连续动作序列检查 | 风险: 双人A→A会新扣分 | 日期:2026-09-15
  issues.push(...checkTurnSequence(parsed));
  // [M2-M3] 子任务B3 | 在回合制错位/时间冲突之前，先把相邻动作时间差补足过渡时长
  //   | 风险: 延后动作时间戳可能与后续动作新产生冲突，由紧随的checkTimeConflicts(EPS=0.1)兜底去重
  //   | 盲点: at_end对跳过；找不到状态对用0.22默认
  //   日期:2026-09-15
  issues.push(...checkTransitionTiming(parsed));
  issues.push(...checkTimeConflicts(parsed));
  // [SSOT-VALIDATOR] 修改原因: 阶段3A新增三项只读诊断，在所有自动修正跑完后作用于最终动作序列，不修改任何动作/参数
  //   风险: 模板遵循与动作链识别会随LLM正常偏离模板产生噪音；视觉阈值为推断值；故全部 warning/info，不升级
  //   盲点: 三项只进 issues 诊断通道，不计入 fixedCount（下方已按 severity 排除），也不改序列化输出
  //   日期: 2026-09-15
  issues.push(...checkTemplateCompliance(parsed, sceneType));
  issues.push(...checkVisualThresholds(parsed));
  // [M2-M3] 子任务C3/D3/F3 | 混合空间参数/动作分类/常见错误三项诊断
  //   | 风险: 均为warning只读，不改序列化输出；speed档位与分类约束可能对艺术夸张误报
  //   | 盲点: 见各函数注释
  //   日期:2026-09-15
  issues.push(...checkBlendSpaceParams(parsed));
  issues.push(...checkActionClassification(parsed, sceneType));
  issues.push(...checkCommonErrors(parsed, sceneType));
  issues.push(...recognizeActionChains(parsed, sceneType));

  let totalActions = 0;
  for (const ch of parsed.characters) totalActions += ch.actions.length;
  // oneshot_interrupted 只报告不改动，不计入实际修正数；
  // [SSOT-VALIDATOR] 阶段3A: warning/info（模板/视觉阈值/动作链）同样是只读诊断，不计入修正数
  const fixedCount = issues.filter((i) => i.type !== 'oneshot_interrupted'
    && i.severity !== 'warning' && i.severity !== 'info').length;

  // 顶部诊断注释
  const summary = issues.length
    ? issues.slice(0, 6).map((i) => {
        if (i.type === 'forbidden_action') return `${i.original}→${i.replaced}(${i.char}@${i.time})`;
        if (i.type === 'coherence_transition') return `+${i.action}@${i.time}`;
        if (i.type === 'missing_param') return `${i.char}@${i.time}:${i.param}=${i.filledValue}`;
        if (i.type === 'turn_taking') return `${i.char}@${i.time}→${i.newTime}`;
        // [FIX] blend2d自动补全 | 风险: 无 | 日期:2026-09-15
        if (i.type === 'blend_space_param_autofix') return `${i.char}@${i.time}:blend2d=${i.filledValue}`;
        if (i.type === 'turn_sequence') return `${i.char}连续${i.runLength}次`;
        return i.type;
      }).join(', ')
    : 'none';
  const comment = `// [validator] fixed ${fixedCount} issues: ${summary}`;

  const fixed = comment + '\n' + serializeMacro(parsed);

  // [M4.1] 质量评分 | 在validateAndFix返回中附加qualityScore字段，供server.mjs透传到API | 风险: 评分基于已修正后的parsed，反映的是修正后质量而非原始LLM输出质量 | 盲点: 评分只读不改fixed输出 | 日期:2026-09-15
  return {
    original: macroText,
    sceneType,
    issues,
    fixed,
    stats: { totalActions, fixedCount, issueCount: issues.length },
    // [M4.2] sceneConfidence | 把 validateAndFix 收到的 options.sceneConfidence 透传给评分函数 | 风险: 无 | 盲点: 无 | 日期:2026-09-15
    qualityScore: calculateQualityScore(parsed, sceneType, issues, { sceneConfidence }),
  };
}

// ============================================================
// 8. serializeMacro — 把 parsed 对象重新序列化为宏语言文本
//    保持原段落顺序；动作行 `时间: 动作名 参数=值`（时间一位小数）
// ============================================================
export function serializeMacro(parsed) {
  const out = [];
  const fmtTime = (t) => Number(Number(t).toFixed(1)).toFixed(1);

  // ★ 第186轮·缺陷A 修复：中文景别 → 合法宏镜头 type 的映射改为从 SHOT_LEXICON
  //   （15 景别 cn/alias 唯一真值）派生，不再硬编码。消除「全景→MEDIUM_WIDE」
  //   「近景→CLOSE_UP」双标错配，并补全鸟瞰/微距/侧面/插入等此前缺失的景别。
  const SHOT_CN_TO_EN = {};
  for (const [key, entry] of Object.entries(SHOT_LEXICON)) {
    SHOT_CN_TO_EN[entry.cn] = key;
    for (const a of entry.alias) SHOT_CN_TO_EN[a] = key;
  }
  // 非景别的中文视角词 / 英文 key 直通（宏观镜头行「视角」部分，SHOT_LEXICON 无对应别名）
  Object.assign(SHOT_CN_TO_EN, {
    '俯视': 'HIGH_ANGLE', '仰视': 'LOW_ANGLE',
    '主观': 'POV', 'POV': 'POV',
  });
  const MOVE_CN_TO_TYPE = {
    '固定机位': 'cut', '推镜': 'move', '拉镜': 'move', '摇镜': 'move',
    '环绕': 'orbit', '跟拍': 'follow', '移镜': 'move', '升降': 'move',
    '环绕60°': 'orbit', '拉镜升高': 'move',
  };

  // 把一条中文镜头行转成合法宏镜头行；无法识别时返回 null（保留原样，不静默丢弃）
  const renderCameraLine = (raw) => {
    const line = raw.trim();
    // 已是合法宏镜头行（type=... / shot=...）→ 原样返回
    if (/\b(type|shot|rig|center|radius|to|lookAt|orbit|follow|group|converge)\s*=/.test(line)) {
      return line;
    }
    // 中文形态：`0.0: 远景·俯视 → 推镜` 或 `0.0: 远景·俯视 推镜`
    const m = line.match(/^([\d.]+)\s*:\s*(.+)$/);
    if (!m) return line; // 无法解析 → 原样保留
    const time = fmtTime(m[1]);
    const rest = m[2].trim();
    // 拆景别·视角 与 运动（用 → / · / 空格）
    const body = rest.replace(/→/g, ' ').replace(/·/g, ' ').split(/\s+/).filter(Boolean);
    if (body.length === 0) return line;
    // 找景别（第一个命中 SHOT_CN_TO_EN 的词）
    let shotKey = null;
    for (const w of body) {
      if (SHOT_CN_TO_EN[w]) { shotKey = SHOT_CN_TO_EN[w]; break; }
    }
    // 找运动（命中 MOVE_CN_TO_TYPE 的词）
    let camType = null;
    for (const w of body) {
      if (MOVE_CN_TO_TYPE[w]) { camType = MOVE_CN_TO_TYPE[w]; break; }
    }
    // 都识别不出 → 原样保留（不造非法行）
    if (!shotKey && !camType) return line;
    const type = camType || 'cut';
    let result = `${time}: ${type}`;
    if (shotKey) result += ` shot=${shotKey}`;
    return result;
  };

  const renderAction = (act) => {
    let line = `${fmtTime(act.time)}: ${act.type}`;
    const p = act.params || {};
    if (p.path !== undefined) line += ` path=${p.path}`;
    if (p.speed !== undefined) line += ` speed=${p.speed}`;
    if (p.dur !== undefined) line += ` dur=${p.dur}`;
    if (p.target !== undefined) line += ` target=${p.target}`;
    if (p.intensity !== undefined) line += ` intensity=${p.intensity}`;
    if (p.blend !== undefined) line += ` blend=${p.blend}`;
    if (p.blend2d) line += ` blend2d=${p.blend2d.x},${p.blend2d.y}`;
    return line;
  };

  for (const sec of parsed.sectionOrder) {
    if (sec === 'scene') {
      out.push('[场景]');
      out.push(...parsed.sceneLines);
      out.push('');
    } else if (sec === 'camera') {
      out.push('[镜头]');
      out.push(...parsed.cameraLines.map(renderCameraLine));
      out.push('');
    } else if (sec === 'subtitle') {
      out.push('[字幕]');
      out.push(...parsed.subtitleLines);
      out.push('');
    } else if (sec && sec.kind === 'char') {
      const ch = sec.char;
      out.push(`[人物${ch.id}]`);
      out.push(`skin=${ch.skin} pos=${ch.position.join(',')}`);
      for (const act of ch.actions) out.push(renderAction(act));
      out.push('');
    }
  }

  return out.join('\n');
}

// ============================================================
// 9. validateStoryboard — 分镜输出验证与自动修正
//    检查：镜头时间递增、景别合法性、最少镜头数、格式规范
//    用于 LLM 主路径（runLLMChain）输出后的第4层验证
// ============================================================

const VALID_SHOT_TYPES = new Set([
  '大远景', '远景', '全景', '中景', '近景', '特写', '大特写',
  '过肩', '过肩近景', '过肩远景', '主观', 'POV', '俯拍', '仰拍'
]);

const VALID_ANGLES = new Set(['俯视', '仰视', '平视']);

const VALID_MOVEMENTS = new Set([
  '固定机位', '推镜', '拉镜', '摇镜', '环绕', '升降', '跟拍', '移镜'
]);

export function validateStoryboard(storyboardText, sceneType) {
  const issues = [];
  const lines = storyboardText.split('\n');
  const shotLines = [];
  const otherLines = [];

  // 分离镜头行和非镜头行
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^镜头\d+\s*\(/.test(trimmed)) {
      shotLines.push(trimmed);
    } else if (trimmed !== '') {
      otherLines.push(trimmed);
    }
  }

  // 检查1：最少镜头数
  if (shotLines.length === 0) {
    issues.push({ type: 'no_shots', severity: 'error', message: '分镜输出中没有找到任何镜头行' });
    return { original: storyboardText, sceneType, issues, fixed: storyboardText, stats: { totalShots: 0, fixedCount: 0, issueCount: issues.length } };
  }

  if (shotLines.length < 2) {
    issues.push({ type: 'too_few_shots', severity: 'warning', message: `只有${shotLines.length}个镜头，建议至少2个镜头形成节奏对比` });
  }

  // 解析每个镜头
  const parsedShots = [];
  for (let i = 0; i < shotLines.length; i++) {
    const line = shotLines[i];
    const m = line.match(/^镜头(\d+)\s*\(([\d.]+)-([\d.]+)s?\)[：:]\s*(.+)/);
    if (!m) {
      issues.push({ type: 'format_error', severity: 'error', shotIndex: i + 1, message: `镜头${i + 1}格式不规范: ${line.slice(0, 50)}` });
      continue;
    }

    const shotNum = parseInt(m[1]);
    const startTime = parseFloat(m[2]);
    const endTime = parseFloat(m[3]);
    const rest = m[4];

    // 解析景别·视角
    let shotType = '';
    let angle = '';
    let desc = '';
    let movement = '';

    const arrowIdx = rest.indexOf('→');
    const body = arrowIdx >= 0 ? rest.slice(0, arrowIdx).trim() : rest;
    movement = arrowIdx >= 0 ? rest.slice(arrowIdx + 1).trim() : '';

    const parts = body.split('|').map(p => p.trim()).filter(p => p !== '');
    if (parts.length > 0) {
      const first = parts[0];
      const dotIdx = first.indexOf('·') >= 0 ? first.indexOf('·') : first.indexOf('•');
      if (dotIdx >= 0) {
        shotType = first.slice(0, dotIdx).trim();
        angle = first.slice(dotIdx + 1).trim();
      } else {
        shotType = first;
      }
      desc = parts.slice(1).join(' | ');
    }

    parsedShots.push({ index: i + 1, shotNum, startTime, endTime, duration: endTime - startTime, shotType, angle, desc, movement, original: line });
  }

  // 检查2：镜头编号是否连续
  for (let i = 0; i < parsedShots.length; i++) {
    if (parsedShots[i].shotNum !== i + 1) {
      issues.push({ type: 'shot_number_mismatch', severity: 'warning', shotIndex: i + 1, message: `镜头编号不连续：期望${i + 1}，实际${parsedShots[i].shotNum}` });
    }
  }

  // 检查3：时间是否递增
  for (let i = 1; i < parsedShots.length; i++) {
    if (parsedShots[i].startTime < parsedShots[i - 1].endTime - 0.01) {
      issues.push({
        type: 'time_overlap',
        severity: 'error',
        shotIndex: i + 1,
        message: `镜头${i + 1}起始时间(${parsedShots[i].startTime}s)早于镜头${i}结束时间(${parsedShots[i - 1].endTime}s)，存在时间重叠`
      });
    }
    if (parsedShots[i].startTime > parsedShots[i - 1].endTime + 0.5) {
      issues.push({
        type: 'time_gap',
        severity: 'warning',
        shotIndex: i + 1,
        message: `镜头${i + 1}与镜头${i}之间有${(parsedShots[i].startTime - parsedShots[i - 1].endTime).toFixed(1)}s的时间空隙`
      });
    }
  }

  // 检查4：景别是否合法
  for (const shot of parsedShots) {
    if (shot.shotType && !VALID_SHOT_TYPES.has(shot.shotType)) {
      issues.push({
        type: 'invalid_shot_type',
        severity: 'warning',
        shotIndex: shot.index,
        message: `镜头${shot.index}景别"${shot.shotType}"不在标准列表中，建议使用：${Array.from(VALID_SHOT_TYPES).join('/')}`
      });
    }
    if (shot.angle && !VALID_ANGLES.has(shot.angle)) {
      issues.push({
        type: 'invalid_angle',
        severity: 'warning',
        shotIndex: shot.index,
        message: `镜头${shot.index}视角"${shot.angle}"不标准，建议使用：俯视/仰视/平视`
      });
    }
    if (shot.movement && !VALID_MOVEMENTS.has(shot.movement)) {
      issues.push({
        type: 'invalid_movement',
        severity: 'info',
        shotIndex: shot.index,
        message: `镜头${shot.index}运动"${shot.movement}"不在标准列表中`
      });
    }
  }

  // 检查5：镜头时长是否合理
  for (const shot of parsedShots) {
    if (shot.duration <= 0) {
      issues.push({ type: 'negative_duration', severity: 'error', shotIndex: shot.index, message: `镜头${shot.index}时长为${shot.duration}s，必须大于0` });
    } else if (shot.duration < 0.5) {
      issues.push({ type: 'too_short', severity: 'warning', shotIndex: shot.index, message: `镜头${shot.index}时长仅${shot.duration}s，过短可能导致闪切` });
    } else if (shot.duration > 8) {
      issues.push({ type: 'too_long', severity: 'info', shotIndex: shot.index, message: `镜头${shot.index}时长${shot.duration}s，较长建议考虑是否需要内部节奏变化` });
    }
  }

  // 检查6：场景-景别匹配（简单规则）
  if (sceneType === 'greeting') {
    const hasCloseup = parsedShots.some(s => s.shotType === '特写' || s.shotType === '近景');
    if (!hasCloseup && parsedShots.length > 0) {
      issues.push({ type: 'scene_shot_mismatch', severity: 'info', message: '问候场景建议至少有1个近景/特写捕捉表情互动' });
    }
  }
  if (sceneType === 'fight') {
    const hasMediumOrWide = parsedShots.some(s => ['中景', '全景', '远景'].includes(s.shotType));
    if (!hasMediumOrWide && parsedShots.length > 0) {
      issues.push({ type: 'scene_shot_mismatch', severity: 'info', message: '战斗场景建议有中景/全景展示空间关系和动作幅度' });
    }
  }

  // 自动修正：重新规范化镜头行（时间格式、编号）
  let fixedText = storyboardText;
  const fixedCount = issues.filter(i => i.severity !== 'info').length;

  if (parsedShots.length > 0) {
    const rebuiltLines = [];
    for (let i = 0; i < parsedShots.length; i++) {
      const s = parsedShots[i];
      const fmt = (n) => Number(n.toFixed(1)).toString();
      let shotToken = s.shotType;
      if (s.angle) shotToken += `·${s.angle}`;
      let line = `镜头${i + 1} (${fmt(s.startTime)}-${fmt(s.endTime)}s)：${shotToken}`;
      if (s.desc) line += ` | ${s.desc}`;
      if (s.movement) line += ` → ${s.movement}`;
      rebuiltLines.push(line);
    }

    // 替换原文本中的镜头行
    const outLines = [];
    let shotIdx = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^镜头\d+\s*\(/.test(trimmed)) {
        if (shotIdx < rebuiltLines.length) {
          outLines.push(rebuiltLines[shotIdx]);
          shotIdx++;
        } else {
          outLines.push(line);
        }
      } else {
        outLines.push(line);
      }
    }
    fixedText = outLines.join('\n');
  }

  // 顶部诊断注释
  const summary = issues.length
    ? issues.slice(0, 5).map(i => {
        if (i.shotIndex) return `#${i.shotIndex}:${i.type}`;
        return i.type;
      }).join(', ')
    : 'none';
  const comment = `// [storyboard-validator] ${parsedShots.length} shots, ${fixedCount} issues: ${summary}`;

  return {
    original: storyboardText,
    sceneType,
    issues,
    fixed: comment + '\n' + fixedText,
    stats: { totalShots: parsedShots.length, fixedCount, issueCount: issues.length },
  };
}

// ============================================================
// 10. validateMacroSchema — 轻量级 JSON Schema 校验（M3-H）
//    输入: 已解析的 JSON 对象（符合 macro-schema.json 结构）
//    输出: { valid, errors, warnings }
//    不依赖 ajv 等外部库，只实现关键字段校验。
// [M3-H] JSON Schema | 新增轻量级Schema校验器，用于未来LLM直接输出JSON宏语言时的结构校验
//   | 风险: 只校验关键字段（scene/characters必选、动作白名单、intensity≤1.5、speed 7档、时间升序），
//   |       不支持完整JSON Schema规范（$ref/patternProperties/嵌套枚举等），对缺失的可选块不报错
//   | 盲点: macro-schema.json 若未加载（KB.macroSchema为空对象），本函数直接返回 valid=true 静默放行；
//   |       时间升序只检查同一角色内，跨角色不要求；name 的 ^[A-Z]$ 正则只校验单大写字母
//   日期:2026-09-15
// ============================================================
// ★ 第184轮：VALID_ACTIONS_24 已废弃 —— 本地 24 动作副本与核心引擎 31 动作脱节。
//   改用 node-registry.js 的单一真值 isActionType()（覆盖 31 个）。
//   保留本常量仅供旧代码引用，值改为「由 registry 派生」，不再手写维护。
const VALID_ACTIONS_24 = null;
// [FIX] speed档位6→7档(新增3.0) | 风险: walk默认speed=3现为合法档，旧模板若靠3.0触发"非档"提示将不再告警 | 日期:2026-09-15
const SPEED_GEARS_7 = [1.2, 2.0, 2.5, 3.0, 3.5, 5.0, 6.0];

export function validateMacroSchema(macroJSON) {
  const errors = [];
  const warnings = [];

  // schema未加载时静默放行（浏览器分支404兜底空对象的情况）
  if (!KB.macroSchema || !KB.macroSchema.properties) {
    return { valid: true, errors, warnings };
  }
  if (!macroJSON || typeof macroJSON !== 'object' || Array.isArray(macroJSON)) {
    errors.push({ type: 'schema_root', message: '宏语言JSON根必须是对象' });
    return { valid: false, errors, warnings };
  }

  // (1) 必须有 scene 块和 characters 块
  if (!macroJSON.scene || typeof macroJSON.scene !== 'object') {
    errors.push({ type: 'schema_required', field: 'scene', message: '缺少必需字段 scene' });
  } else {
    if (typeof macroJSON.scene.name !== 'string' || !macroJSON.scene.name) {
      errors.push({ type: 'schema_required', field: 'scene.name', message: 'scene.name 必须是非空字符串' });
    }
    if (!Array.isArray(macroJSON.scene.atmosphere)) {
      errors.push({ type: 'schema_required', field: 'scene.atmosphere', message: 'scene.atmosphere 必须是字符串数组' });
    }
  }

  if (!Array.isArray(macroJSON.characters) || macroJSON.characters.length === 0) {
    errors.push({ type: 'schema_required', field: 'characters', message: '缺少必需字段 characters（非空数组）' });
  }

  // (2) 每个 character 必须有 name 和 actions
  if (Array.isArray(macroJSON.characters)) {
    macroJSON.characters.forEach((ch, ci) => {
      const tag = `characters[${ci}]`;
      if (!ch || typeof ch !== 'object') {
        errors.push({ type: 'schema_item', field: tag, message: `${tag} 必须是对象` });
        return;
      }
      if (typeof ch.name !== 'string' || !/^[A-Z]$/.test(ch.name)) {
        errors.push({ type: 'schema_item', field: `${tag}.name`, message: `${tag}.name 必须是单个大写字母(A-Z)，实际=${JSON.stringify(ch.name)}` });
      }
      if (!Array.isArray(ch.actions)) {
        errors.push({ type: 'schema_item', field: `${tag}.actions`, message: `${tag}.actions 必须是数组` });
        return;
      }

      let prevTime = -Infinity;
      ch.actions.forEach((act, ai) => {
        const atag = `${tag}.actions[${ai}]`;
        if (!act || typeof act !== 'object') {
          errors.push({ type: 'schema_item', field: atag, message: `${atag} 必须是对象` });
          return;
        }
        // time 必须是数字 ≥0
        if (typeof act.time !== 'number' || isNaN(act.time) || act.time < 0) {
          errors.push({ type: 'schema_item', field: `${atag}.time`, message: `${atag}.time 必须是 ≥0 的数字，实际=${JSON.stringify(act.time)}` });
        } else {
          // (6) time 必须按升序排列（同一角色内）
          if (act.time < prevTime - 1e-9) {
            errors.push({ type: 'schema_order', field: `${atag}.time`, message: `${atag}.time=${act.time} 不大于前一动作时间=${prevTime}，同一角色内时间必须递增` });
          }
          prevTime = act.time;
        }
        // action 必须在合法动作集内（第184轮：31 个，源 node-registry 单一真值）
        if (typeof act.action !== 'string' || !isActionType(act.action)) {
          errors.push({ type: 'schema_enum', field: `${atag}.action`, message: `${atag}.action="${act.action}" 不在合法动作集内（node-registry ${ACTION_TYPE_KEYS.length} 个动作）` });
        }
        // intensity 若存在必须 ≤1.5
        if (act.intensity !== undefined && act.intensity !== null) {
          if (typeof act.intensity !== 'number' || act.intensity < 0 || act.intensity > 1.5) {
            errors.push({ type: 'schema_range', field: `${atag}.intensity`, message: `${atag}.intensity=${act.intensity} 必须在[0,1.5]范围内` });
          }
        }
        // speed 若存在必须在7档范围内
        if (act.speed !== undefined && act.speed !== null) {
          const inGear = SPEED_GEARS_7.some((g) => Math.abs(g - act.speed) < 1e-6);
          if (!inGear) {
            errors.push({ type: 'schema_enum', field: `${atag}.speed`, message: `${atag}.speed=${act.speed} 不在合法7档{${SPEED_GEARS_7.join(',')}}` });
          }
        }
        // duration 若存在必须 ≥0.1
        if (act.duration !== undefined && act.duration !== null) {
          if (typeof act.duration !== 'number' || act.duration < 0.1) {
            warnings.push({ type: 'schema_range', field: `${atag}.duration`, message: `${atag}.duration=${act.duration} 建议≥0.1` });
          }
        }
      });
    });
  }

  // (3) cameras 块（可选）若存在则逐项校验
  if (macroJSON.cameras !== undefined) {
    if (!Array.isArray(macroJSON.cameras)) {
      errors.push({ type: 'schema_item', field: 'cameras', message: 'cameras 必须是数组' });
    } else {
      macroJSON.cameras.forEach((cam, i) => {
        const tag = `cameras[${i}]`;
        if (!cam || typeof cam !== 'object') {
          errors.push({ type: 'schema_item', field: tag, message: `${tag} 必须是对象` });
          return;
        }
        if (typeof cam.time !== 'number' || cam.time < 0) {
          errors.push({ type: 'schema_item', field: `${tag}.time`, message: `${tag}.time 必须是 ≥0 的数字` });
        }
        if (typeof cam.shot !== 'string' || !cam.shot) {
          errors.push({ type: 'schema_item', field: `${tag}.shot`, message: `${tag}.shot 必须是非空字符串` });
        }
      });
    }
  }

  // (4) subtitles 块（可选）若存在则逐项校验
  if (macroJSON.subtitles !== undefined) {
    if (!Array.isArray(macroJSON.subtitles)) {
      errors.push({ type: 'schema_item', field: 'subtitles', message: 'subtitles 必须是数组' });
    } else {
      macroJSON.subtitles.forEach((sub, i) => {
        const tag = `subtitles[${i}]`;
        if (!sub || typeof sub !== 'object') {
          errors.push({ type: 'schema_item', field: tag, message: `${tag} 必须是对象` });
          return;
        }
        if (typeof sub.time !== 'number' || sub.time < 0) {
          errors.push({ type: 'schema_item', field: `${tag}.time`, message: `${tag}.time 必须是 ≥0 的数字` });
        }
        if (typeof sub.text !== 'string' || !sub.text) {
          errors.push({ type: 'schema_item', field: `${tag}.text`, message: `${tag}.text 必须是非空字符串` });
        }
      });
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

// ============================================================
// 11. parseMacroToJSON — 文本宏语言 → 结构化 JSON（M3-H 辅助函数）
//    解析规则：
//      [场景] 块 → { scene: { name, atmosphere } }
//      [人物A]/[人物B] 块 → characters 数组（每项 {name, actions[]}）
//      动作行 `0.0: walk speed=3 dur=1 intensity=0.9` → action 对象 {time, action, duration, intensity, speed, target, blend2d}
//      [镜头] 块 → cameras 数组 {time, shot, angle, motion}
//      [字幕] 块 → subtitles 数组 {time, text, speaker}
//    注意：本函数为辅助工具，不接入 validateAndFix 主流程；
//          解析失败的行静默跳过，不抛异常。
// [M3-H] JSON Schema | 文本宏语言→JSON转换，方便后续schema校验与结构化处理
//   | 风险: 文本格式有多种变体（如 skin=/pos= 行、注释行、镜头行中文分隔符），解析器做了宽松匹配；
//   |       未识别的行会被静默丢弃，可能导致信息丢失
//   | 盲点: [场景]块内的 type=greeting 行 → scene.name；其余行作为 atmosphere 字符串；
//   |       镜头行 `0.0: 远景·俯视 推镜` 用·和空格拆分 shot/angle/motion，若格式变体则angle/motion可能为空；
//   |       字幕行格式未在现有测试样例中出现，按 `时间: 文本` 宽松解析
//   日期:2026-09-15
// ============================================================
export function parseMacroToJSON(macroText) {
  const result = {
    scene: { name: '', atmosphere: [] },
    characters: [],
    cameras: [],
    subtitles: [],
  };

  if (!macroText || typeof macroText !== 'string') return result;
  const lines = macroText.split('\n');

  let currentSection = null; // 'scene' | 'camera' | 'subtitle' | { char: characterObj }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('//')) continue;

    // 段落标题
    if (line.startsWith('[') && line.endsWith(']')) {
      const orig = line.slice(1, -1);
      const section = orig.toLowerCase();
      if (section === '场景' || section === 'scene') {
        currentSection = 'scene';
      } else if (section === '镜头' || section === 'camera') {
        currentSection = 'camera';
      } else if (section === '字幕' || section === 'subtitle') {
        currentSection = 'subtitle';
      } else if (section.startsWith('人物') || section.startsWith('character')) {
        const id = orig.replace(/^(人物|character)/, '').trim()
          || String.fromCharCode(65 + result.characters.length);
        const charObj = { name: id, actions: [] };
        result.characters.push(charObj);
        currentSection = { char: charObj };
      }
      continue;
    }

    // 按段落分发
    if (currentSection === 'scene') {
      // type=greeting → scene.name；其余非空行 → atmosphere
      const typeM = line.match(/^type\s*=\s*(\w+)/);
      if (typeM) {
        result.scene.name = typeM[1];
      } else if (line) {
        result.scene.atmosphere.push(line);
      }
    } else if (currentSection === 'camera') {
      // `0.0: 远景·俯视 推镜` → {time, shot, angle, motion}
      const m = line.match(/^([\d.]+)\s*:\s*(.+)/);
      if (m) {
        const time = parseFloat(m[1]);
        const rest = m[2].trim();
        // 拆 shot·angle motion
        let shot = rest, angle = '', motion = '';
        const dotIdx = rest.indexOf('·');
        if (dotIdx >= 0) {
          shot = rest.slice(0, dotIdx).trim();
          const afterDot = rest.slice(dotIdx + 1).trim();
          // afterDot 形如 "俯视 推镜" 或 "俯视"
          const sp = afterDot.split(/\s+/);
          if (sp.length >= 2) {
            angle = sp[0];
            motion = sp.slice(1).join(' ');
          } else {
            angle = afterDot;
          }
        } else {
          // 无·分隔，尝试按空格拆
          const sp = rest.split(/\s+/);
          shot = sp[0] || rest;
          if (sp.length >= 2) motion = sp.slice(1).join(' ');
        }
        result.cameras.push({ time, shot, angle, motion });
      }
    } else if (currentSection === 'subtitle') {
      // `0.0: 你好！ speaker=A` 或 `0.0: 你好！`
      const m = line.match(/^([\d.]+)\s*:\s*(.+)/);
      if (m) {
        const time = parseFloat(m[1]);
        let rest = m[2].trim();
        let speaker = '';
        const spM = rest.match(/speaker\s*=\s*(\w+)/);
        if (spM) {
          speaker = spM[1];
          rest = rest.replace(/speaker\s*=\s*\w+/, '').trim();
        }
        result.subtitles.push({ time, text: rest, speaker });
      }
    } else if (currentSection && currentSection.char) {
      const ch = currentSection.char;
      // 角色属性行（skin=/pos=）跳过，不进入JSON结构
      if (/^(skin|pos)\s*=/.test(line)) continue;
      // 动作行：`0.0: walk speed=3 dur=1 intensity=0.9`
      const actM = line.match(/^([\d.]+)\s*:\s*(\w+)\s*(.*)/);
      if (actM) {
        const time = parseFloat(actM[1]);
        const action = actM[2];
        const params = parseParams(actM[3]);
        const actObj = { time, action };
        // dur → duration
        if (params.dur !== undefined) actObj.duration = params.dur;
        if (params.intensity !== undefined) actObj.intensity = params.intensity;
        if (params.speed !== undefined) actObj.speed = params.speed;
        if (params.target !== undefined) actObj.target = params.target;
        if (params.blend2d !== undefined) {
          actObj.blend2d = typeof params.blend2d === 'object'
            ? `${params.blend2d.x},${params.blend2d.y}`
            : String(params.blend2d);
        }
        ch.actions.push(actObj);
      }
    }
  }

  return result;
}

// [M4.1] 质量评分 | 导出calculateQualityScore供server.mjs与单元测试直接调用 | 风险: 无(纯只读函数) | 盲点: 无 | 日期:2026-09-15
export { calculateQualityScore };
