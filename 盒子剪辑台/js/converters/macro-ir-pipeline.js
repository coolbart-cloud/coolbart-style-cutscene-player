/**
 * macro-ir-pipeline.js — 「分镜 → macro IR → 宏」多节点管线（第210轮·主线二升级）
 * ============================================================
 * 存在理由（GitHub 共识印证 + 本轮实读审计）：
 *   原实现 = inject_manual → gen_macro_json(单次LLM) → render_macro → lint。
 *   共识结构（Onmark/Octocep/Instructor/SeaTunnel）要求 7 层：
 *     语义解析 → 字段抽取 → 枚举约束 → IR → 确定性序列化 → conformance/lint 分层 → 修复重试闭环
 *
 * 本模块 = 该共识的纯代码实现（零 IO、可单测）：
 *   runMacroIrPipeline({ storyboard, llmInvoke, maxRepairRounds })
 *     → extract_fields（LLM 只产字段级 JSON IR，不直接写宏）
 *     → constrain_enums + build_ir（normalizeMacroIR 硬过滤 + validateMacroIR conformance）
 *     → serialize_macro（irToMacroText 确定性序列化）
 *     → lint（lintMacro 复核）
 *     → repair_loop（门禁错误回注 LLM 定向 patch，SeaTunnel "Real errors are the best prompts"）
 *
 * ★ llmInvoke 是注入依赖：server.mjs 传真实 LLM，单测传 mock。
 *   llmInvoke(systemPrompt, userPrompt) => Promise<string>（LLM 原始响应文本）
 */

import {
  normalizeMacroIR, validateMacroIRViolations, irToMacroText, validateMacroTimeline, ensureSpeechActions,
  resolveMacroSubtitleSpeakerIndex,
  MACRO_IR_HARD_RULES, MACRO_IR_ENUMS, MOVEMENT_ACTIONS, TIMELINE_TRANSITIONS, SCENE_TYPES,
} from './macro-ir.js?v=202612292140';
import { normalizeStoryboardDialect, isStructuredStoryboard, extractShotWindows }
  from './reverse-parse.js?v=202612292140';
// ★ 第72轮：位移伴生层（站位/位移由确定性代码落笔，LLM 不发明坐标）
import { planBlocking, applyBlockingToIr } from './blocking-planner.js?v=202612292140';
// ★ WP16-D：文本出口后处理（nid/group/覆盖/孤lane/默认锚点/走位随行/重定时/极远景/衣橱/复检 lint）
//   统一走共享出口合同执行器；profile='api-ir' 是序列化后步骤顺序的唯一真源。
import { runMacroExitPostProcess } from './macro-exit-contract.mjs?v=202612292140';
import {
  buildCoverageIdentity,
  flattenMacroActions,
  flattenMacroCameras,
} from './local/_coverage-identity.mjs?v=202612292140';
import { parseMacroLanguage } from '../macro-system.js?v=202612292140';
import { applyApiWardrobe } from './_wardrobe-apply.mjs?v=202612292140';
// ★ 第84轮 E3 · W84-1/W84-2：跨镜状态快照 + 主体覆盖对账 + 过肩配对（只读报项，不回写 IR）。
import { auditMacroIr } from './state-coverage-audit.mjs?v=202612292140';
// ★ 第84轮 E4 · W84-4 决策追溯与节奏回检 / W84-5 非语法缺陷反馈组装。
import {
  auditRhythmMacro, rhythmIntervalFromRules, buildRepairFeedback,
} from './trace-feedback-audit.mjs?v=202612292140';
// ★ 第72轮：镜头行几何解析（起止秒真值来源；单一解析出口，不另写正则）
import { parseShotLine } from '../translation-agent.js?v=202612292140';
// ★ 第94轮 W3/W4：窗口拟合共享件 + 时间成本真源（确定性回压复用 W3-A 核心，不写第二份实现）。
import { clampEventsToWindow } from '../window-fit.js?v=202612292140';
import { applyCombatExitPostProcess, extractCombatFacts, extractCombatFactsFromStoryboard, extractStoryTextFromStoryboard, macroNodeOccupancy } from '../narrative/combat-facts.mjs?v=202612292140';
import { lintMacro } from '../../lib/cli-core.mjs?v=202612292140';
import { validateDefenseNodeContract, defenseMobilityOf, isMovableDefense, planDefenseMotion, parseActionPath, trackActorPositionAt, DEFENSE_MOVABLE_TYPES, DEFENSE_FIXED_TYPES } from '../defense-mobility.mjs?v=202612292140';
import { isEngagementActionEligible } from '../w10-engagement-profile.mjs?v=202612292140';
import { actionNaturalCost, speechSeconds } from '../time-cost.js?v=202612292140';
import {
  TALK_NATURAL_SEGMENT,
  formatDurationContractPromptBlock,
  getActionDurationContract,
  validateDurationRunnable,
} from '../duration-contract.mjs?v=202612292140';

/**
 * ★ 第72轮：时间轴确定性重盖章。
 * 病灶（工单-第72轮取证）：分镜行自带的 (起-止) 秒在 LLM IR 抽取时被丢弃，
 *   LLM 自行发明 time/duration——实测把 5.3s 的片写成 8s 且动作越界到 6s。
 * 修法（PACE「值在所属层级写一次，向下继承」）：camera 的 time/duration 以分镜行
 *   起止秒为准逐项覆盖；动作越界时刻钳回总时长内。数量不等时不强对，如实记 note。
 * @param {object} ir 已过 conformance 的 IR（原地修改）
 * @param {Array<{startT:number,endT:number}>} shots parseShotLine 解析出的镜头行几何
 * @param {string[]} notes 备注数组（原地追加）
 */
function restampTimelineFromShots(ir, shots, notes) {
  if (!shots.length) return;
  // ★ 第94轮 W4-B：剔除 IR camera 里的转场项（fade_in/fade_out）后再比数量——
  //   五区块 [镜头] 段含转场行，混入会导致数量恒不等 → 重盖章永远跳过。
  const camsAll = Array.isArray(ir.camera) ? ir.camera : [];
  const cams = camsAll.filter(c => c && !TIMELINE_TRANSITIONS.has(c.type));
  if (cams.length !== shots.length) {
    notes.push(`时间轴重盖章跳过：镜头行 ${shots.length} 行 vs IR camera ${cams.length} 项，数量不等不强对`);
  } else {
    cams.forEach((c, i) => {
      const s = shots[i];
      c.time = +s.startT.toFixed(2);
      c.duration = +(s.endT - s.startT).toFixed(2);
    });
    notes.push(`时间轴重盖章：${cams.length} 镜 time/duration 取自分镜行起止秒`);
  }
  // 动作越界钳制（与 camera 数量无关，只要有镜头行就有总时长真值）
  const total = Math.max(...shots.map(s => s.endT));
  let clamped = 0;
  for (const ch of (ir.characters || [])) {
    for (const a of (ch.actions || [])) {
      if (!a || typeof a.time !== 'number') continue;
      const d = typeof a.duration === 'number' ? a.duration : 0;
      if (a.time < 0 || a.time + d > total + 1e-6) {
        a.time = +Math.max(0, total - d).toFixed(2);
        clamped++;
      }
    }
  }
  if (clamped) notes.push(`动作越界时刻钳制 ${clamped} 处（≤ 总时长 ${total}s）`);
}

/**
 * ★ 第94轮 W4-D：重盖章同层确定性回压——动作越窗部分压回所在镜头窗内。
 *
 * 位置：restampTimelineFromShots 之后、validateMacroTimeline 之前——先把"能确定性修的"
 * 修掉，剩下的才交给门禁回注 LLM（只让 LLM 修"回压也装不下"的真错误）。
 * 底层复用 W3-A 共享件 window-fit 的 clampEventsToWindow（结构化终检回压核心），
 * 不写第二份拟合实现；floor 口径与 W3 拟合器一致：max(0.4, 自然成本×0.7)。
 * 移动类（walk/run 等跨切点合法）豁免；落镜外的动作不回压（交 W4-E 门禁报错）；
 * 自然下限已超镜长的动作不硬缩（note 后交门禁，repair 无法修时按既有降级本地）。
 *
 * @param {object} ir 已重盖章 IR（原地修改）
 * @param {Array<{startT:number,endT:number}>} windows 镜头时间窗
 * @param {string[]} notes 备注数组（原地追加）
 */
export function clampIrActionsToShotWindows(ir, windows, notes) {
  if (!ir || typeof ir !== 'object' || !Array.isArray(windows) || windows.length === 0) return;
  const hostOf = (t) => windows.find(w =>
    t >= w.startT - 1e-6 && t < w.endT);
  let clamped = 0;
  for (const ch of (ir.characters || [])) {
    // 按角色 × 宿主窗分组（clampEventsToWindow 的同角色间隙下限才成立）
    const byWin = new Map();
    for (const a of (ch.actions || [])) {
      if (!a || typeof a.time !== 'number' || typeof a.duration !== 'number') continue;
      if (MOVEMENT_ACTIONS.has(a.type)) continue;              // 移动类跨切点合法，不回压
      const host = hostOf(a.time);
      if (!host) continue;                                     // 落镜外交门禁（W4-E）
      const span = host.endT - host.startT;
      if ((a.time - host.startT) + a.duration <= span + 0.05) continue;   // 不越窗：零回归
      const nat = actionNaturalCost(a.type);
      const minDur = Math.max(0.4, (nat != null ? nat * 0.7 : 0.4));
      if (minDur > span + 0.05) {
        notes.push(`动作 ${a.type} 自然下限 ${minDur}s 已超所在镜长 ${+span.toFixed(2)}s，不回压，交门禁`);
        continue;
      }
      const key = host.startT;
      if (!byWin.has(key)) byWin.set(key, { host, events: [] });
      byWin.get(key).events.push({ t: a.time, dur: a.duration, kind: 'act', minDur, ref: a });
    }
    for (const { host, events } of byWin.values()) {
      for (const e of clampEventsToWindow(events, host.startT, host.endT)) {
        if (!e.changed) continue;
        e.ref.time = +e.t.toFixed(2);
        if (typeof e.dur === 'number') e.ref.duration = e.dur;
        clamped++;
      }
    }
  }
  if (clamped) notes.push(`时间窗回压：动作 ${clamped} 处越窗已压回所在镜头窗内`);
}

/**
 * ★ 第94轮 W4-D：重盖章同层确定性回压——字幕越窗部分提前到所在镜头窗内。
 *
 * 只做平移不缩水（台词秒数是语速真值，不可压）；装不下（need > 镜长）是真错误，
 * 不动、交 W4-E 门禁报错进 repair。无宿主不动（交门禁「未落镜」）。
 *
 * @param {object} ir 已重盖章 IR（原地修改）
 * @param {Array<{startT:number,endT:number}>} windows 镜头时间窗
 * @param {string[]} notes 备注数组（原地追加）
 */
export function normalizeIrSubtitleTiming(ir, windows, notes) {
  if (!ir || typeof ir !== 'object' || !Array.isArray(windows) || windows.length === 0) return;
  const hostOf = (t) => windows.find(w =>
    t >= w.startT - 1e-6 && t < w.endT);
  let moved = 0;
  let durationAdjusted = 0;
  for (const sub of (ir.subtitles || [])) {
    if (!sub || typeof sub.time !== 'number') continue;
    const host = hostOf(sub.time);
    if (!host) continue;                                       // 落镜外交门禁（W4-E）
    const need = speechSeconds(sub.text);
    if (need <= 0) continue;
    const span = host.endT - host.startT;
    if (need > span + 0.05) continue;                          // 装不下是真错误，交门禁
    const rawDuration = Number(sub.duration);
    const existingDuration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    // 对白时长必须覆盖台词秒数；LLM 常把每条字幕都写成 dur=2，
    // 这会让下游播放态误以为动作卡与对白已经齐长，自动时长延长永远不会触发。
    const targetDuration = Math.max(existingDuration, need);
    if (targetDuration > existingDuration + 1e-6) {
      sub.duration = +targetDuration.toFixed(2);
      durationAdjusted++;
    }
    if (sub.time + targetDuration > host.endT + 0.05) {
      sub.time = +Math.max(host.startT, host.endT - targetDuration).toFixed(2);
      moved++;
    }
  }
  if (moved) notes.push(`字幕时间回压：${moved} 处越窗字幕已提前到所在镜头内`);
  if (durationAdjusted) notes.push(`字幕时长校准：${durationAdjusted} 处 duration 提升至台词秒数`);
}

/** talk 自然承载段由 duration-contract 从 node-registry/time-cost 聚合，禁止在转换层另写默认值。 */

/**
 * WP15 上游时长语义收口：对白承载动作只保留自然表演时长，不预填整镜跨度。
 *
 * 旧行为：LLM 常把承载对白的 shake_head/nod/shrug/talk 直接写成镜头跨度（3.5/4.5s），
 * 于是播放态规划看不到任何对白缺口，自动延长与 ripple 永远不会被触发。
 * 新契约：上游为每个对白承载动作给出自然成本（talk 用基准 2s；移动动作不缩，位移时长是物理真值），
 * 对白超出部分由播放态 W9 自动延长并联动后续对象。
 * 只处理“非移动动作且区间覆盖字幕起点”的承载动作，其他表演/战斗动作原样保留。
 */
export function normalizeDialogueCarrierDurations(ir, notes = []) {
  if (!ir || typeof ir !== 'object') return { adjusted: 0 };
  const adjustedActions = new Set();
  let adjusted = 0;
  for (const sub of (ir.subtitles || [])) {
    if (!sub || typeof sub.time !== 'number') continue;
    const idx = resolveMacroSubtitleSpeakerIndex(ir, sub.speaker);
    if (idx < 0) continue;
    const actions = ir.characters?.[idx]?.actions;
    if (!Array.isArray(actions)) continue;
    for (const a of actions) {
      if (!a || typeof a.time !== 'number') continue;
      if (MOVEMENT_ACTIONS.has(a.type)) continue;
      // 真实 API 宏常省略 duration（交给执行层默认值），也常把承载动作预填成整镜跨度。
      // 两种情况都统一归到自然表演时长：缺省则补自然成本，过长则回落；已更短则保留给下游延长。
      const hasDuration = typeof a.duration === 'number' && Number.isFinite(a.duration);
      const sameStartMissing = !hasDuration && Math.abs(a.time - sub.time) <= 0.3;
      const coversStart = hasDuration && a.time <= sub.time + 1e-6 && a.time + a.duration > sub.time + 1e-6;
      if (!sameStartMissing && !coversStart) continue;
      if (adjustedActions.has(a)) break;
      const natural = actionNaturalCost(a.type);
      const base = natural != null ? natural : (a.type === 'talk' ? TALK_NATURAL_SEGMENT : null);
      if (base == null || (hasDuration && a.duration <= base + 1e-6)) {
        adjustedActions.add(a);
        break;
      }
      a.duration = +base.toFixed(2);
      adjustedActions.add(a);
      adjusted++;
      break;
    }
  }
  if (adjusted) notes.push(`对白承载动作时长校准：${adjusted} 处校准为自然表演时长（对白余量交播放态自动延长）`);
  return { adjusted };
}

/**
 * WP19-4：生成出口的时长可执行收口。
 *
 * 缺 dur 时只允许从同一 Node 合同取注册表/路径速度默认值；补不齐的动作交给
 * conformance 修复回路，不能序列化出“播放器兜底 2s、投影却视为未闭合”的宏。
 */
export function normalizeIrDurationContract(ir, notes = []) {
  let filled = 0;
  const flatActions = [];
  for (const character of ir?.characters || []) {
    for (const action of character?.actions || []) {
      if (!action || typeof action !== 'object') continue;
      flatActions.push(action);
      const hasDuration = Number.isFinite(Number(action.duration)) && Number(action.duration) > 0;
      if (hasDuration) continue;
      const contract = getActionDurationContract(action.type, action);
      const fallback = contract.pathSpeedDuration ?? contract.registryDuration;
      if (fallback !== null && Number.isFinite(fallback) && fallback > 0) {
        action.duration = Number(fallback.toFixed(3));
        filled += 1;
      }
    }
  }

  const validation = validateDurationRunnable({
    actions: flatActions,
    subtitles: ir?.subtitles || [],
  });
  if (filled) {
    notes.push(`动作时长合同补齐：${filled} 处缺省 duration 已按 Node 注册表或路径速度补齐`);
  }
  if (!validation.ok) {
    notes.push(`时长可执行校验未通过：${validation.errors.length} 项错误`);
  }
  return { filled, validation };
}

/**
 * ★ 第96轮 W4-D：覆盖切片漏片软反馈（非门禁——只报不拦，`ok` 语义不变）。
 *
 * 判定：分镜原文里带 `覆盖i/k` 标记的镜头窗（parseShotLine 读回 sliceIndex/sliceTotal），
 * 若 IR 里**没有任何**非移动动作的 time 落在该窗内 ⇒ 该片漏抽，报一条反馈。
 * （不按动作类型对账——中文短语→动作类型的映射是 1→2 的事，2→3 只对「窗内有没有片」。）
 * 无标记分镜 ⇒ 返回 []（零回归锚）。
 *
 * @param {string} storyboardRaw 分镜原文（未归一方言）
 * @param {object} ir 归一化后的 macro IR
 * @returns {string[]} 反馈行（空 = 无标记或无漏片）
 */
export function coverageExtractionFeedback(storyboardRaw, ir) {
  const lines = [];
  if (!ir || typeof ir !== 'object') return lines;
  const sliceWindows = [];
  for (const line of String(storyboardRaw ?? '').split('\n')) {
    const p = parseShotLine(line);
    if (p && p.sliceIndex != null) {
      sliceWindows.push({ startT: p.startT, endT: p.endT, sliceIndex: p.sliceIndex, sliceTotal: p.sliceTotal });
    }
  }
  if (sliceWindows.length === 0) return lines;
  const inWindow = (t, w) => typeof t === 'number' && t >= w.startT - 1e-6 && t < w.endT;
  for (const w of sliceWindows) {
    const found = (ir.characters || []).some(ch =>
      (ch.actions || []).some(a =>
        a && !MOVEMENT_ACTIONS.has(a.type) && inWindow(a.time, w)));
    if (!found) {
      lines.push(`覆盖切片抽取不全：镜头行（覆盖${w.sliceIndex}/${w.sliceTotal}）窗 [${w.startT}s, ${w.endT}s] 内未抽到任何切片动作，请逐镜各抽一条、duration 照抄该行持续秒数`);
    }
  }
  return lines;
}

/**
 * 第106轮 W2b：最终宏文本的覆盖身份只读矩阵。
 * 此时 nid 标注、F1–F4 副本和机位反查均已完成，因此能对上播放器实际拿到的动作节点。
 * 不参与 lint 门禁，避免在来源身份模型尚未持久化前改变既有转换成功率。
 */
export function finalCoverageIdentity(storyboardRaw, macroText) {
  try {
    const windows = [];
    for (const line of String(storyboardRaw ?? '').split(/\r?\n/)) {
      const p = parseShotLine(line);
      if (!p || p.sliceIndex == null || p.sliceTotal == null) continue;
      windows.push({
        shotNo: p.shotNo,
        startT: p.startT,
        endT: p.endT,
        actionDuration: p.actionDuration,
        sliceIndex: p.sliceIndex,
        sliceTotal: p.sliceTotal,
        covers: p.deepKeys?.covers || '',
        desc: p.desc || '',
      });
    }
    if (!windows.length) return null;
    const parsed = parseMacroLanguage(macroText);
    return buildCoverageIdentity({
      windows,
      actions: flattenMacroActions(parsed),
      cameras: flattenMacroCameras(parsed),
    });
  } catch (e) {
    return {
      mode: 'identity-parse-error',
      groups: [],
      issues: [{ code: 'identity_parse_error', severity: 'warning', message: e.message }],
      counts: {},
    };
  }
}

/** 构造注入 LLM 的 system prompt（IR schema + 硬规则 + 枚举全集 + 中文别名） */
export function buildIrSystemPrompt(extraBackground = '') {
  return [
    '你是「分镜脚本 → macro IR」字段抽取器。你的唯一任务：把用户给的分镜脚本，',
    '抽取为**字段级 JSON IR**（不是宏文本，不是结构化分镜文本）。',
    '禁止输出任何解释性文字，只输出一个 JSON 对象。',
    '',
    '【IR 结构】',
    '{ scene, camera[], characters[], subtitles[], dependencies[], effects[] }',
    '- scene.type 必须取受控枚举 SCENE_TYPES 之一（小写英文 key）；分镜明确给出的场景语义要保留（码头/渡口/桥岸对应 bridge，室内对应 interior）；只有分镜未指定场景时才允许 plains，不得因角色冲突或动作较多自行改场景。',
    '- camera[]：镜头轨，每项 { time, type, ...参数 }，type 必须取自 CAMERA_TYPES',
    '- characters[]：角色轨，身份=数组下标（A/B/C…），每项 { skin, position:[x,y,z], actions[] }',
    '- actions[]：每项 { time, type, ...参数 }，type 必须取自 ACTION_TYPES',
    '- WP21 动作接地：方式/状态/程度词（如“喘着气说”“皱眉说”“冷笑说”）不是独立动作，禁止发明 action.type；只把它们作为已有动作（通常是 talk）的修饰或删除，不要生成 pant 这类表外 key。动作 type 必须是合法动作 key（或其注册表别名，确定性归一）。',
    '',
    '【硬规则 · 违反即失败】',
    ...MACRO_IR_HARD_RULES.map((r, i) => `${i + 1}. ${r}`),
    // ★ 第250轮：分镜给了明确终点位置时，到达镜必须 move 并带终点三元组，禁止 follow/cut 省略。
    // ★ r253·S2：MACRO_IR_HARD_RULES 新增第 5 条（target 只允许 follow）⇒ 数组 7→8 项，
    //   本条编号随之 8→9（编号由 `${i+1}` 单调生成，硬编码项必须手工对齐）。
    '9. 分镜给出明确终点位置（镜头行显式 dist_end=/az_end=/elev_end=，或动作行/注释写明「终点距离N米、走到X面前、镜头随主体平移过去」）',
    '   且镜头移向终点时，到达镜必须用 move 类型并填写 distanceEnd/azimuthEnd/elevationEnd，禁止改用 follow/cut 省略终点三元组；',
    '   分镜镜头行已显式带的 dist_end/az_end/elev_end 数值必须原样抽取到对应 End 字段，不得丢弃、不得并入起点、不得改成景别默认值。',
    '',
    // ★ 第94轮 W4-F：时间成本口径改写为五区块/自由文本/字幕锚点全覆盖（第93轮三条要点保留）。
    '【时间成本口径（镜头几何/动作窗/字幕锚点；数值合同由 duration-contract 同源生成）】',
    formatDurationContractPromptBlock(),
    '· 镜头时间以分镜为真值：五区块 `[镜头]` 段 `行首时间: cut … dur=N` ⇒ camera[].time=行首时间、duration=dur',
    '  （`fade_in`/`fade_out` 是转场、不是镜头，勿当 camera 镜头写）；自由文本 `镜头N (a-bs)` ⇒ time=a、duration=b−a。',
    '  不得发明镜头时长（抽取后会被确定性重盖章覆盖）。',
    '· 动作 time/duration 照抄分镜动作行的时刻与 dur；表演型动作（wave/nod/bow/kick…非移动类）time+duration 必须 ≤ 所在镜头结束时刻；',
    '  walk/run/fly 等移动类允许跨切点延续，不受此限。自然下限 = 动作自然成本×0.7（不足会被确定性回压，直至回到镜内）。',
    '· 字幕：`[字幕]` 段行首时间照抄为 subtitles[].time，不得发明；字幕 time 必须落在某镜头窗内，',
    '  且 time 到镜尾的余量满足上方时长合同的语音估算。单条台词过长时不在本阶段擅自改写语义，如实抽取并交后续时序规划。',
    '· 每条字幕必须能绑定到同说话人的动作卡：若字幕起点没有被该角色动作区间覆盖，应在该角色 actions 中生成 type:"talk"，',
    '  time=字幕时间，duration 按上方合同的自然承载段填写，不要预填到下一动作或镜尾——',
    '  对白超出的时长由播放态按动作角色选择安全写入（普通承载窗/hold-tail/播放策略）并联动后续；已有同刻/覆盖动作时复用该动作，禁止再插一张同刻 talk。',
    '· 对白情绪不等于打斗：拒绝、催促、讨价还价、焦急、商量等语言冲突优先使用 talk/face/nod/shake_head 等表演动作；',
    '  只有分镜明确写出攻击、击打、闪避、格挡或肢体接触时，才生成 attack/hit/dodge/block 等战斗动作，禁止把对话数量自动放大成连续打斗。',
    '',
    // ★ 第96轮 W4-A：覆盖切片照抄口径（W1/W3 写入的 `（持续N秒，覆盖i/k）` 行的抽取契约）。
    '【覆盖切片照抄（一个动作被多镜覆盖时）】',
    '· 分镜描述里同一角色在相邻多镜出现同型动作（动作短语相同/相近，行内带「持续N秒，覆盖i/k」括注',
    '  或同一角色连续动作）⇒ 这是**一个动作的覆盖切片**：每一片都是独立的 action。',
    '· 必须**逐镜各抽一条** action：type 相同、time 落该片所在镜窗内（各片 time 各自落各自镜窗，',
    '  不得抄成同一个 time）、duration 照抄该行「持续N秒」的数值（是 duration，不是 dur）；',
    '  cover 标记不必写入 IR（IR 无该字段）。',
    '· 顺序时间切片是多条独立 action，**不要给这些切片写 copyOf/lane**；copyOf/lane 只用于同一时间窗内的多机位副本。',
    '  分镜 covers 是来源卡集合，最终 nid/nodeId 可由确定性后处理重新编号，不要为了字面相等而把顺序切片写成同刻副本。',
    '· 禁止合并、去重、只留一条——相邻镜头重复出现的同型动作不是重复，是同一动作的连续截片。',
    '· 每片 time+duration ≤ 所在镜头结束时刻（现有硬门禁逐片回检）。',
    '',
    '【IR 字段名对照 · JSON 必须用 IR 键名，禁止用宏文本键名（az/dist/elev/angle/dur/shot/face/pos/nid/seq 都是宏文本键，勿写）】',
    '镜头 camera[] 按 type 只填**该类型需要**的参数，不要给不相干类型塞字段（实读 macroToTimeline 各分支透传什么，就填什么）：',
    '· cut / shot（静态机位，相对主体球坐标）：shotType(景别)、subject(对准角色代号 A/B)、over(过肩角色代号)、anchor(起点部位锚点)、anchorEnd(同一静态镜头内注意力迁移的终点部位锚点；仅明确迁移时填写，宏文本键为 anchor_end=)、',
    // ★ r253·S2：对准角色键唯一 = subject。target 专属 follow（跟随目标）。
    //   旧版 storyboard-ir 渲染器曾把 subject 渲染成 `target=`，导致分镜文本与
    //   宏契约不一致；渲染器已修（subject=），此处双向钉死，防 LLM 从旧样例学回错键。
    '  ★ 对准角色只写 subject（如 "subject":"A"），禁止写 target（target 是 follow 的跟随目标键，写 cut/shot 上编译期整个丢弃）；',
    '  azimuth(水平方位角，弧度，0=正对前侧+Z，绕Y轴左右；省略=景别默认朝向)、',
    '  distance(到主体距离，正数格；给出则覆盖景别默认距离，与 azimuth/elevation 同组使用)、',
    '  elevation(俯仰角，弧度，正=抬高机位向下俯、负=压低机位向上仰；省略=景别默认高度)、',
    // ★ r252·E4：补 launchAz/launchAzEnd 语义/值域/拼写（序列化 macro-system.js:609-610 已支持，
    //   旧 prompt 静默 ⇒ LLM 不产出）。launchAz=相对人物朝向的发射相对角（弧度），
    //   与绝对 az 并存（az=−launchAz−facing，resolveLaunchAzimuth cinematic-grammar.js:544）：
    //   0=正前方正面发射，+π/2=人物左侧，−π/2=人物右侧，π=正后方；仅 shot/cut 序列化。
    '  launchAz(发射相对角，弧度，相对人物朝向：0=正前方，+1.57=左侧，−1.57=右侧，3.14=正后方；与 azimuth 并存，',
    '    缺省省略；仅 shot/cut)、launchAzEnd(终点发射相对角，弧度，首尾机位渐变的终点发射角，值域同 launchAz，缺省省略)、',
    '  view(low/high/level)、lens、support、relation、duration(秒；不是 dur)；',
    '  ★ 分镜镜头行若已显式带 dist=/az=/elev= 数值，必须原样抽取到 IR 的 distance/azimuth/elevation，不得省略、不得改成景别默认值、不得只留 view 定性词。',
    '  ★ 分镜镜头行若显式带 az_end=/dist_end=/elev_end=（终点机位三元组），必须原样抽取到 IR 的',
    '    azimuthEnd/distanceEnd/elevationEnd，与起始 azimuth/distance/elevation 成对保留，不得省略、不得并入起点；',
    '    仅当主体是移动动作且要「首尾机位渐变」时才给这组终点机位。',
    '· orbit（环绕，绝对世界坐标）：center=[x,y,z]环绕圆心、radius(环绕半径格，默认20，0合法=贴圆心)、',
    '  height(相机**绝对世界Y高度**，默认20，不是相对高度)、startAngle(起始角弧度，默认0)、duration(秒，默认5)；',
    '  不要用 offset 表达环绕（offset 仅在缺 radius 时反算，显式 radius 优先）。',
    '· follow（跟随）：target(跟随角色代号 A/B)、offset=[x,y,z]相对偏移(默认[12,10,12]后上方，可省略)、duration(秒，默认3)。',
    '· move（机位平移，绝对世界坐标）：必须给 to=[x,y,z]目标机位（lint 硬门禁，缺 to 必失败）、lookAt=[x,y,z]注视点(省略默认[0,17,0])、duration(秒，默认2)；',
    '  ★ 注意：move 只消费绝对坐标 to（编译成 camera_move 世界平移），不要在 move 上用 azimuthEnd/distanceEnd/elevationEnd 替代 to；',
    '    若分镜行只有相对主体的 dist_end/az_end/elev_end（球坐标终点三元组）而没有绝对世界坐标 to=，请抽取为 shot 或 cut',
    '    （保留 shotType/subject/azimuth/distance/elevation 与 azimuthEnd/distanceEnd/elevationEnd 首尾机位渐变），不要抽成缺 to 的 move；',
    '  ★ move 通道编译期不透传 easing，不要在 move 上写 easing。',
    '· rig（独立运镜轨）：rig(20个运镜id之一)、subject(对准/环绕角色代号)、duration(秒，默认2)、lens、support；',
    '  rigParams 是 UI 幅度覆盖对象({total,amp})，由建模滑杆写入，**LLM 不产出，省略**。',
    '· group / converge（汇流取景）：group 或 subjects(参与角色代号，逗号分隔如 "A,B")、radius(汇流判定半径，默认8)、',
    '  heightBias(群体中心之上的额外高度格，默认0)、easing(缓动名，仅本类型编译期透传)、duration(秒，默认1.5)。',
    '· trajectory(中文轨迹展示词，如"拉镜")仅 move/orbit/follow 的存盘往返展示，执行层不消费其运动，可省略。',
    `动作 actions[]：time(秒)、type(${MACRO_IR_ENUMS.actionTypes.length}动作)、duration(秒；不是 dur)、target(对准角色)、path([[x,y,z],…]，移动类必填≥2点)、`,
    '',
    '【武器战斗与位移的自然语言契约（识别到武器攻防时必须按此决策，与本地对照表/播放端同一套规则）】',
    '· 第一步·识别攻守配对：分镜明确写了谁攻谁守（或 A踏步刺>B、B剑格挡>A 这类结构化清单）时，在对应攻方 characters[i].actions 写武器进攻（如 thrust_step/overhead_swing/sweep_cut），',
    '  在守方 characters[j].actions 写对应防守（如 sword_parry 格挡，或 retreat_dodge/dodge_weapon/roll_out 闪避），两边都写 target=对方代号，起点落在同一接触窗口（接触时刻相差≤0.12s），禁止把守方也写成攻击或把攻防放同一人物轨。',
    `· 第二步·决定防守方是否位移：必须显式判断「防守方是留在原地接招，还是离开当前站位躲让」。固定防守 ${JSON.stringify(DEFENSE_FIXED_TYPES)} 是原地动作（不位移、不写 path，即使写了也会被忽略）；`,
    `  移动防守 ${JSON.stringify(DEFENSE_MOVABLE_TYPES)} 本身就是位移躲让动作——若故事写了「撤步/滚地/侧身闪过/拉开距离」却抽成原地格挡，或抽成移动防守却不写 path 让它原地不动，都是错误。`,
    `  移动类全集 = ${JSON.stringify(MOVEMENT_ACTIONS.size ? [...MOVEMENT_ACTIONS] : [])}。`,
    '· 第三步·若决定让防守方移动，写清「从哪里位移到哪里」：移动防守的 path 必须是 ≥2 点的 [[x,y,z],...] 或分镜中的坐标串，起点=防守者在该时刻的实际站位（考虑其前序 walk 等移动后的位置，不是永远出生点），',
    '  终点=沿远离攻击者的方向（或侧向避开武器连线方向）偏移后的落点，保持地面 y 高度不变：retreat_dodge/backstep 正后撤约 1~1.4m，roll_out/dodge 侧后约 1.2~1.8m，dodge_weapon 侧让约 1.2m；位移平均速度不超过该动作的 maxSpeed，',
    '  startFacing/endFacing=面向攻击者。若故事只要求原地格挡，就选固定防守，不要为了凑移动而给固定防守写 path。',
    '· 第四步·武器进攻固定 + 底座二次修正（严禁自行给进攻画 path）：全部武器进攻动作是固定位置动作（不写 path，也不把武器进攻改成 walk）；进攻方「追着防守方靠近或拉开」的距离二次修正由播放端 W10 求解器按速度档案自动完成（默认步速约 2.5m/s、超范围放弃并报告 evaded-by-displacement），',
    '  不需要也不允许由你在武器进攻动作上写 path 或自造二次修正曲线；只有分镜明确要求角色在战斗前主动走位接近（walk/run 带 path）时才另加 walk，默认不要给武器攻防自动塞 walk。',
    '· 时长继承：动作 duration 照抄分镜显式时长或动作自然时长；不得为了让接触对齐而压短/拉长 duration（接触对齐只调 time，调防守 time 仍不够时同步顺延双方）。',
    '  duration 字段在 IR 中叫 duration（序列化成宏文本才写 dur）。',
    '  speed(米/秒)、intensity(0~2幅度系数，1=标准幅度，>1=夸张放大，0.5=轻柔，等于1省略)、blend(动作到下一动作的过渡混合时长，数值秒，undefined=自动故省略；非枚举)、',
    `  facing(固定动作朝向，弧度；也接受方向词 north/east/south/west/北/东/南/西，将自动转弧度) / startFacing+endFacing(移动类，勿写 face/face_start/face_end)、`,
    '  handProps:{left,right}(手持物词，不是 hand_left/hand_right)、variant、joints/transition(仅 type=pose)。',
    '',
    '【不要产出的内部/派生字段（写了会被丢弃或由运行时重映射，直接省略）】',
    '· characterId：全仓零消费，由所属角色下标回填，勿写。',
    '· isMovement：由主体是否移动动作在编译期派生，勿写。',
    '· nodeId(宏文本 nid) / seqGroup(宏文本 seq)：节点稳定标识，供镜头 attachTo 往返重映射，导入期生成，勿写。',
    '· attachTo：镜头挂载的动作节点内部指针，勿写。',
    '· poseKeyframes / poseMoves / previewStart / previewEnd：pose 引擎内存模型/位移轨迹/缩略图，不进 IR 与宏文本，勿写。',
    '· blend2d：引擎2D摆位辅助{x,y}，非叙事必需，省略。',
    '',
    '【镜头深字段 IR 示例（照此结构填；数值仅示范，按分镜实际改写）】',
    '- cut 静态：{"time":1,"type":"cut","shotType":"MEDIUM","subject":"A","azimuth":0.6,"distance":6,"elevation":-0.15,"launchAz":0.3,"duration":2}',
    '- cut 镜内锚点迁移（仅同一静态镜头从脸移到手；多机覆盖/反打不要用此字段）：{"time":1,"type":"cut","shotType":"CLOSE_UP","subject":"A","anchor":"head","anchorEnd":"right_hand","duration":3}',
    '- orbit 环绕：{"time":2,"type":"orbit","center":[0,16,0],"radius":8,"height":20,"startAngle":0.3,"duration":5}',
    '- follow 跟随：{"time":1,"type":"follow","target":"A","offset":[12,10,12],"duration":4}',
    '- move 平移：{"time":0,"type":"move","to":[15,12,15],"lookAt":[0,17,0],"duration":2}',
    '- cut 首尾机位渐变（分镜行带 dist_end/az_end/elev_end 球坐标终点、未给绝对 to 时用此结构，不要把终点三元组塞进缺 to 的 move）：{"time":4,"type":"cut","shotType":"MEDIUM","subject":"A","azimuth":0.6,"distance":6,"elevation":0.2,"azimuthEnd":0,"distanceEnd":8,"elevationEnd":0,"duration":2}',
    '- converge 汇流：{"time":3,"type":"converge","group":"A,B","radius":8,"heightBias":0,"duration":1.5}',
    '',
    '【可用枚举】',
    `SCENE_TYPES = ${JSON.stringify(SCENE_TYPES)}`,
    `CAMERA_TYPES = ${JSON.stringify(MACRO_IR_ENUMS.cameraTypes)}`,
    `ACTION_TYPES = ${JSON.stringify(MACRO_IR_ENUMS.actionTypes)}`,
    `SHOT_TYPES = ${JSON.stringify(MACRO_IR_ENUMS.shotTypes)}`,
    `RIG_MOVES = ${JSON.stringify(MACRO_IR_ENUMS.rigMoves)}`,
    `LENS = ${JSON.stringify(MACRO_IR_ENUMS.lens)}`,
    `SUPPORT = ${JSON.stringify(MACRO_IR_ENUMS.support)}`,
    `RELATION = ${JSON.stringify(MACRO_IR_ENUMS.relation)}`,
    `VIEW = ${JSON.stringify(MACRO_IR_ENUMS.view)}`,
    `MOVEMENT_ACTIONS = ${JSON.stringify(MACRO_IR_ENUMS.movementActions)}（这些动作必须给 path；朝向用 startFacing/endFacing）`,
    '',
    '【景别/运镜中文别名表（中英双向可识别）】',
    JSON.stringify(MACRO_IR_ENUMS.shotAlias),
    extraBackground ? `\n${extraBackground}` : '',
  ].join('\n');
}

/** 从 LLM 响应提取 JSON IR（容错：去 markdown 围栏、截取首尾花括号） */
export function parseLlmIr(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```[a-z]*\n?/im, '').replace(/\n?```$/im, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
}

// ────────────────────────────────────────────────────────────────
// WP21-API-2：1→3 结构化交接（阶段① storyboard IR 事实 → 阶段② prompt + 确定性事实核对）
//   阶段②不只拿到渲染后的中文分镜文本，还拿到阶段①已归一的结构化动作归属/字幕/镜头事实。
//   文本仍是展示与抽取载体；结构化事实是权威防漂移锚点（保留阶段①已算对的角色归属）。
// ────────────────────────────────────────────────────────────────

function _handoffCharId(index) {
  return String.fromCharCode(65 + Number(index));
}

function _normSubText(s) {
  return String(s ?? '').replace(/[「」『』“”"'\s]/g, '').trim();
}

function _normSpeaker(s) {
  const m = String(s ?? '').trim().match(/^(?:角色|人物)?\s*([A-Za-z])$/);
  return m ? m[1].toUpperCase() : String(s ?? '').trim();
}

/** 将阶段①归一后的 storyboard IR 抽成阶段②可直接消费的权威结构化交接事实。 */
export function buildStoryboardHandoffFacts(sbIr) {
  const ir = sbIr && typeof sbIr === 'object' ? sbIr : {};
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const characters = chars.map((c, i) => ({
    index: i,
    id: _handoffCharId(i),
    name: c?.name || '',
    skin: c?.skin || '',
    garment: c?.garment || '',
    pos: Array.isArray(c?.pos) ? c.pos : (Array.isArray(c?.position) ? c.position : null),
    looks: c?.looks || null,
  }));
  const actions = [];
  const seen = new Set();
  const pushAction = (a, ci) => {
    if (!a || typeof a !== 'object' || !a.actionType) return;
    const key = `${ci}|${a.at}|${a.actionType}|${JSON.stringify(a.path || a.target || '')}`;
    if (seen.has(key)) return;
    seen.add(key);
    const row = {
      charIndex: ci,
      charId: _handoffCharId(ci),
      at: Number(a.at),
      type: a.actionType,
    };
    if (typeof a.dur === 'number') row.duration = a.dur;
    if (a.target != null) row.target = a.target;
    if (Array.isArray(a.path)) row.path = a.path;
    if (typeof a.speed === 'number') row.speed = a.speed;
    if (a.intensity != null) row.intensity = a.intensity;
    if (a.note) row.note = a.note;
    if (a.extras && typeof a.extras === 'object') row.extras = a.extras;
    actions.push(row);
  };
  chars.forEach((c, ci) => {
    for (const a of (Array.isArray(c?.actions) ? c.actions : [])) pushAction(a, ci);
  });
  for (const a of (Array.isArray(ir.actions) ? ir.actions : [])) {
    const ci = Number.isFinite(Number(a?._charIndex)) ? Number(a._charIndex) : Number(a?.charIndex);
    if (Number.isFinite(ci) && ci >= 0) pushAction(a, ci);
  }
  actions.sort((a, b) => a.at - b.at || a.charIndex - b.charIndex);

  const subtitles = (Array.isArray(ir.subtitles) ? ir.subtitles : []).map((s) => ({
    at: Number(s.at),
    speaker: _normSpeaker(s.speaker),
    text: String(s.text ?? ''),
    ...(typeof s.dur === 'number' ? { dur: s.dur } : {}),
  }));
  const shots = (Array.isArray(ir.shots) ? ir.shots : []).map((s, i) => ({
    index: i + 1,
    at: Number(s.at),
    cameraType: s.cameraType || 'cut',
    ...(s.shotType ? { shotType: s.shotType } : {}),
    ...(typeof s.dur === 'number' ? { duration: s.dur } : {}),
    ...(s.subject ? { subject: s.subject } : {}),
    ...(Array.isArray(s.covers) && s.covers.length ? { covers: s.covers } : {}),
    ...(s.note ? { note: s.note } : {}),
  }));
  return {
    schema: 'voxel.storyboard-handoff/v1',
    scene: ir.scene ? { ...ir.scene } : null,
    characters,
    actions,
    subtitles,
    shots,
    beats: Array.isArray(ir.beats) ? ir.beats.map((b) => ({ ...b })) : [],
    visualContract: ir.visualContract || null,
  };
}

/**
 * WP28-2P：分镜显式 W10 攻/守事实 → IR 动作守恒（补漏抽招式 + 补 target）。
 * 只在角色轨上不存在同 type（±0.3s 内或任意时刻同招式且归属同）的对应动作时插入；幂等。
 */
function ensureCombatFactActionsInIr(ir, storyboardRaw, notes = [], handoffFacts = null) {
  // WP33：用「从分镜结构化清单读取」的抽取器（原把整篇分镜散文重新当故事抽，丢失分镜阶段已确认的主/副镜头结构化清单）
  let facts = [];
  try { facts = extractCombatFactsFromStoryboard(storyboardRaw).facts || []; } catch (_) { facts = []; }
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const sideList = [];
  for (const f of facts) {
    if (!f?.attackAction || !f?.defenseAction) continue;
    sideList.push({ ch: f.attacker, type: f.attackAction, tgt: f.defender });
    sideList.push({ ch: f.defender, type: f.defenseAction, tgt: f.attacker });
  }
  // WP33：同时消费阶段① handoffFacts 里已确认的 W10 攻防动作（含 dur/target/path），只补“本轨缺失且未错挂到其他轨”的动作；
  // 不把错挂在别的角色上的动作搬走（归属漂移仍交 validateHandoffFactConsistency 进 repair 门禁）。
  if (handoffFacts && Array.isArray(handoffFacts.actions)) {
    for (const ha of handoffFacts.actions) {
      if (!ha || typeof ha.type !== 'string' || !Number.isFinite(Number(ha.charIndex))) continue;
      if (!isEngagementActionEligible(ha.type, 'attack') && !isEngagementActionEligible(ha.type, 'defense')) continue;
      const ch = String.fromCharCode(65 + Number(ha.charIndex));
      const already = sideList.some((s) => s.ch === ch && s.type === ha.type);
      if (!already) sideList.push({ ch, type: ha.type, tgt: ha.target || null, hintTime: Number(ha.at), hintDur: ha.duration ?? null, hintPath: ha.path || null });
    }
  }
  if (!sideList.length) return;
  const placed = []; // 本轮新插入的 { ch, type, time }，防止同 fact 双方互找 baseT 时拿到刚插入的自己的时刻
  const allActions = (ci) => chars[ci]?.actions || [];
  for (const s of sideList) {
    const ci = s.ch.charCodeAt(0) - 65;
    if (ci < 0 || !chars[ci] || !s.type) continue;
    if (!Array.isArray(chars[ci].actions)) chars[ci].actions = [];
    const list = chars[ci].actions;
    const same = list.filter((a) => a && a.type === s.type);
    if (same.length) {
      for (const a of same) {
        if (!a.target && s.tgt && (isEngagementActionEligible(s.type, 'attack') || isEngagementActionEligible(s.type, 'defense'))) {
          a.target = s.tgt;
        }
        if (!a.path && s.hintPath && isMovableDefense(s.type)) a.path = s.hintPath;
      }
      continue;
    }
    // 若该动作已经挂到了别的角色轨上（归属漂移），不在这里另插一份掩盖问题，留给 handoff 门禁报 violation
    const wrongTrackHas = chars.some((c, k) => k !== ci && (c?.actions || []).some((a) => a && a.type === s.type));
    if (wrongTrackHas) continue;
    const otherChars = chars.map((_, k) => k).filter((k) => k !== ci);
    const otherActs = otherChars.flatMap((oci) => allActions(oci).filter((a) => a && (isEngagementActionEligible(a.type, 'attack') || isEngagementActionEligible(a.type, 'defense'))));
    const baseT = s.hintTime != null && Number.isFinite(Number(s.hintTime)) ? Number(s.hintTime)
      : (otherActs.length ? Math.min(...otherActs.map((a) => Number(a.time) || 0)) : 0);
    const desired = Math.max(0, Math.round(baseT * 10) / 10);
    const naturalDur = actionNaturalCost(s.type) || Number(defenseMobilityOf(s.type)?.baseDuration || 1.5);
    const dur = s.hintDur != null && Number.isFinite(Number(s.hintDur)) && Number(s.hintDur) > 0 ? Number(s.hintDur) : naturalDur;
    const pathStr = (p) => Array.isArray(p) ? p.map((pt) => Array.isArray(pt) ? pt.join(',') : String(pt)).join(';') : (p || null);
    const occupied = list.filter(Boolean).map((a) => ({
      s: Number(a.time) || 0,
      e: (Number(a.time) || 0) + macroNodeOccupancy({ type: a.type, duration: a.duration, path: pathStr(a.path), speed: a.speed }),
    }));
    const overlapsAt = (st) => occupied.some((o) => st < o.e - 1e-6 && st + dur > o.s + 1e-6);
    let time = desired;
    if (overlapsAt(time)) {
      const grid = [];
      for (let k = -30; k <= 40; k++) { const st = Math.round((desired + k * 0.1) * 10) / 10; if (st >= 0) grid.push(st); }
      grid.sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
      const free = grid.find((st) => !overlapsAt(st));
      if (free !== undefined) time = free;
    }
    const item = { type: s.type, time, duration: dur, target: s.tgt || undefined, note: 'WP33 分镜事实补回' };
    if (s.hintPath) item.path = s.hintPath;
    list.push(item);
    list.sort((a, b) => (a.time || 0) - (b.time || 0));
    placed.push({ ch: s.ch, type: s.type, time });
    notes.push(`WP33 补回分镜显式攻守动作 [人物${s.ch}] ${s.type}@${time}s target=${s.tgt || '-'}（确定性事实补齐）`);
  }
}

/** WP28-2P：IR 中 walk/run 缺 path 时确定性补齐 [x,y,z] 路径（从当前/上一段位置到目标或前方 1.8m） */
function completeIrWalkPaths(ir, notes = []) {
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const posOf = (c) => {
    const p = c?.position || c?.pos;
    return Array.isArray(p) && p.length >= 3 && p.every((v) => Number.isFinite(Number(v))) ? p.map(Number) : null;
  };
  chars.forEach((ch, ci) => {
    let curPos = posOf(ch) || [ci * 4 - 4, 15, 0];
    for (const a of (Array.isArray(ch.actions) ? ch.actions : [])) {
      if (!a || !/^(walk|run|run_fast|sprint)$/.test(a.type)) continue;
      const hasPath = (Array.isArray(a.path) && a.path.length >= 2) || (typeof a.path === 'string' && a.path.split(';').length >= 2);
      if (hasPath) {
        if (Array.isArray(a.path) && Array.isArray(a.path[a.path.length - 1])) curPos = a.path[a.path.length - 1].map(Number);
        continue;
      }
      const tIdx = typeof a.target === 'string' ? a.target.charCodeAt(0) - 65 : -1;
      const tPos = tIdx >= 0 && tIdx !== ci ? posOf(chars[tIdx]) : null;
      let ex = curPos[0], ez = curPos[2] ?? 0;
      const ey = curPos[1];
      if (tPos) {
        const dx = tPos[0] - curPos[0], dz = (tPos[2] ?? 0) - (curPos[2] ?? 0);
        const d = Math.hypot(dx, dz) || 1;
        const stopGap = 1.6;
        const step = Math.max(0.5, d - stopGap);
        ex = curPos[0] + (dx / d) * step;
        ez = (curPos[2] ?? 0) + (dz / d) * step;
      } else {
        ex = curPos[0] + 1.8;
      }
      const r2 = (n) => Math.round(n * 100) / 100;
      a.path = [[r2(curPos[0]), r2(ey), r2(curPos[2] ?? 0)], [r2(ex), r2(ey), r2(ez)]];
      if (!Number.isFinite(Number(a.speed)) || Number(a.speed) <= 0) a.speed = a.type === 'walk' ? 2 : 4;
      notes.push(`WP28 补全 ${a.type} 缺失 path（${a.path[0].join(',')}→${a.path[1].join(',')}）`);
      curPos = [r2(ex), r2(ey), r2(ez)];
    }
  });
}

/**
 * WP32-4：IR 层移动防守缺 path 的确定性补齐（与 completeIrWalkPaths 同层同理，与播放端 addNode/宏文本补齐共用 planDefenseMotion）：
 *   - 只处理 5 个移动防守中「path 缺失/不足两点」的动作，且必须有可解析的对手站位（target 指定，或 12m 内最近的其他角色）；
 *   - 起点 = 该角色按 IR position + 前序带路径动作推算的当前站位，终点 = 按 DEFENSE_MOBILITY_TABLE 方向/默认距离规划；
 *   - 规划失败（无对手/退化连线/超速且压不进 60%）不硬造坐标，保持原样交 validateDefenseMobilityInIr 门禁回注 LLM；
 *   - 已有 path 的动作不覆盖（合法性仍由门禁校验）。
 */
function completeIrDefensePaths(ir, notes = []) {
  const chars = Array.isArray(ir?.characters) ? ir.characters : [];
  if (!chars.length) return;
  const posOf = (c) => {
    const p = c?.position || c?.pos;
    return Array.isArray(p) && p.length >= 3 && p.every((v) => Number.isFinite(Number(v))) ? p.map(Number) : null;
  };
  // WP33：跨角色站位必须按「同一时刻 t」各自轨道独立插值，不能用一个角色遍历游标去推其他角色当前位置
  const trackNodes = chars.map((ch, ci) => (Array.isArray(ch?.actions) ? ch.actions : []).map((a) => ({
    time: Number(a?.time ?? a?.at ?? 0),
    duration: a?.duration ?? a?.dur ?? null,
    path: Array.isArray(a?.path) ? a.path.map((pt) => Array.isArray(pt) ? pt.join(',') : String(pt)).join(';') : a?.path,
    speed: a?.speed,
    type: a?.type,
  })).filter((n) => Number.isFinite(n.time)));
  const spawns = chars.map((c, i) => posOf(c) || [i * 4 - 4, 15, 0]);
  const posAt = (ci, t) => trackActorPositionAt({ spawn: spawns[ci], nodes: trackNodes[ci], atTime: t }) || spawns[ci];
  const findIdx = (ref) => {
    if (typeof ref !== 'string' || !ref) return -1;
    return chars.findIndex((c, k) => c?.name === ref || c?.id === ref || String.fromCharCode(65 + k) === ref.toUpperCase());
  };
  chars.forEach((ch, ci) => {
    const acts = (Array.isArray(ch?.actions) ? ch.actions : []).slice()
      .sort((a, b) => Number(a?.time ?? a?.at ?? 0) - Number(b?.time ?? b?.at ?? 0));
    for (const a of acts) {
      if (!a || !a.type) continue;
      if (isMovableDefense(a.type)) {
        const has = (Array.isArray(a.path) && a.path.length >= 2)
          || (typeof a.path === 'string' && a.path.split(';').length >= 2);
        if (has) continue;
        const aTime = Number(a.time ?? a.at ?? 0) || 0;
        let ti = findIdx(a.target);
        if (ti === ci) ti = -1;
        const selfP = posAt(ci, aTime);
        if (ti < 0) {
          let best = -1; let bd = Infinity;
          chars.forEach((_, k) => {
            if (k === ci) return;
            const op = posAt(k, aTime);
            const d = Math.hypot(op[0] - selfP[0], op[2] - selfP[2]);
            if (d < bd) { bd = d; best = k; }
          });
          if (best >= 0 && Number.isFinite(bd) && bd <= 12) ti = best;
        }
        const cid = chars[ci]?.name || String.fromCharCode(65 + ci);
        if (ti < 0) {
          notes.push(`WP32 移动防守 ${cid} ${a.type} 缺 path 且无可用对手站位，留门禁回注`);
          continue;
        }
        const oppP = posAt(ti, aTime);
        const durRaw = Number(a.duration ?? a.dur);
        const entry = defenseMobilityOf(a.type) || {};
        const dur = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : Number(entry.baseDuration || 1);
        const plan = planDefenseMotion({ actionType: a.type, defenderPos: selfP, attackerPos: oppP, duration: dur });
        if (plan.ok) {
          a.path = plan.path;
          a.startFacing = plan.startFacing;
          a.endFacing = plan.endFacing;
          // 补齐后同步更新该角色在 trackNodes 中的节点 path，供同角色后续时刻站位插值使用
          const orig = acts.find((x) => x === a);
          const tn = trackNodes[ci].find((n) => n.time === (Number(orig?.time ?? orig?.at ?? 0) || 0) && n.type === a.type && !n.path);
          if (tn) tn.path = a.path.map((pt) => pt.join(',')).join(';');
          notes.push(`WP32 补全移动防守 ${cid} ${a.type} 缺失 path（站位规划 ${plan.path[0].join(',')}→${plan.path[1].join(',')}，来源 defense-motion-plan）`);
        } else {
          notes.push(`WP32 移动防守 ${cid} ${a.type} 缺 path 且站位规划失败（${plan.code}），留门禁回注`);
        }
      }
    }
  });
}

/**
 * WP32-4：防守位移合同门禁（IR 版，与 defense-mobility.validateDefenseNodeContract 同一判据）：
 *   - 移动防守（5）：必须合法 path（≥2 点、长度>0.05）且速度 ≤ maxSpeed×1.5；违规给字段级 violations 进定向修复；
 *   - 固定防守（15）：带 path 不报错，只记 note（固定动作不位移，path 会被忽略）。
 * completeIrWalkPaths 只补 walk/run；移动防守缺 path 由同文件 completeIrDefensePaths 按站位规划补齐（规划不了才留门禁）。
 */
function validateDefenseMobilityInIr(ir) {
  const errors = [];
  const notes = [];
  (Array.isArray(ir?.characters) ? ir.characters : []).forEach((ch, ci) => {
    (Array.isArray(ch?.actions) ? ch.actions : []).forEach((a, ai) => {
      if (!a || !a.type) return;
      const r = validateDefenseNodeContract({ type: a.type, path: a.path, duration: a.duration });
      if (r.code === 'defense-fixed-with-path-ignored') {
        notes.push(`characters[${ci}].actions[${ai}] ${r.message}`);
        return;
      }
      if (r.ok) return;
      const cid = String.fromCharCode(65 + ci);
      const entry = defenseMobilityOf(a.type) || {};
      const dist = Number(entry.defaultDist || 1.2);
      const maxSpeed = Number(entry.maxSpeed || 2.8);
      const baseDur = Number(entry.baseDuration || 1);
      let repairHint;
      if (r.code === 'defense-move-path-missing' || r.code === 'defense-move-path-zero-length') {
        repairHint = `移动防守 ${a.type} 是位移动作（动作本体离开原地）：补 path=[[x,y,z],[x,y,z]]，起点=${cid} 当时站位 pos，终点=沿远离对手方向后撤/侧移约 ${dist}m 的落点（可用 startFacing/endFacing 面向对手）；不要删除该动作、不要改成 walk/run 替代。`;
      } else {
        const maxDistInDur = Math.max(dist * 0.6, Math.min(dist, maxSpeed * baseDur));
        repairHint = `移动防守 ${a.type} 位移超速：path 终点拉近到 ≤${Number(maxDistInDur.toFixed(2))}m（或把 duration 提到约 ${baseDur}s 的自然时长，使位移速度 ≤ ${maxSpeed}m/s），保持起点仍是 ${cid} 的站位。`;
      }
      errors.push({
        path: `characters[${ci}].actions[${ai}].path`,
        field: 'path',
        code: r.code,
        severity: 'error',
        message: `${cid} 的 ${a.type}：${r.message}`,
        repairHint,
      });
    });
  });
  return { errors, notes };
}

/** 把结构化交接事实格式化为阶段② user prompt 的权威事实块（动态内容，不进静态 system prompt）。 */
export function formatHandoffFactsPrompt(facts) {
  if (!facts || facts.schema !== 'voxel.storyboard-handoff/v1') return '';
  const L = [];
  L.push('【阶段①结构化事实（权威交接，来自已通过校验的分镜 IR；以下事实优先于散文推断）】');
  if (facts.scene?.type) L.push(`场景：scene.type=${facts.scene.type}`);
  if (facts.characters?.length) {
    L.push('角色（数组下标即身份 A/B/C…，不得改归属或删角色）：');
    for (const c of facts.characters) {
      const bits = [`${c.id}(characters[${c.index}])`, `skin=${c.skin || ''}`];
      if (c.name) bits.push(`名字=${c.name}`);
      if (c.pos) bits.push(`pos=[${c.pos.join(',')}]`);
      if (c.garment) bits.push(`garment=${c.garment}`);
      L.push('- ' + bits.join(' '));
    }
  }
  if (facts.actions?.length) {
    L.push(`动作事实（共 ${facts.actions.length} 条；charId/type/time 必须保留，不得把人物A的动作挪给其他角色）：`);
    for (const a of facts.actions) {
      const bits = [`[人物${a.charId}]`, `at=${a.at}`, `type=${a.type}`];
      if (a.duration != null) bits.push(`duration=${a.duration}`);
      if (a.target) bits.push(`target=${a.target}`);
      if (a.path) bits.push(`path=${JSON.stringify(a.path)}`);
      if (a.note) bits.push(`note=${JSON.stringify(a.note)}`);
      L.push('- ' + bits.join(' '));
    }
  }
  if (facts.subtitles?.length) {
    L.push(`字幕事实（共 ${facts.subtitles.length} 条；text/speaker/time 逐条照抄，不得改写或张冠李戴）：`);
    for (const s of facts.subtitles) {
      L.push(`- at=${s.at} speaker=${s.speaker} text=${JSON.stringify(s.text)}${s.dur != null ? ` dur=${s.dur}` : ''}`);
    }
  } else {
    L.push('字幕事实：无字幕（不要凭空生成 subtitles[]）。');
  }
  if (facts.shots?.length) {
    L.push(`镜头事实（共 ${facts.shots.length} 镜；camera[].time 必须落在这些起始时刻）：`);
    for (const s of facts.shots) {
      const bits = [`#${s.index}`, `at=${s.at}`, `cameraType=${s.cameraType}`];
      if (s.shotType) bits.push(`shotType=${s.shotType}`);
      if (s.duration != null) bits.push(`duration=${s.duration}`);
      if (s.subject) bits.push(`subject=${s.subject}`);
      if (s.covers) bits.push(`covers=${s.covers.join(',')}`);
      L.push('- ' + bits.join(' '));
    }
  }
  L.push('冲突裁决：结构化事实与分镜文本重复表述不一致时，以本块事实为准；不得新增/删除/改写事实中的角色归属、字幕文本与说话人。');
  return L.join('\n');
}

/** 确定性核对：阶段②产物与阶段①结构化事实是否一致（不一致 → 字段级 violation 进 repair_loop）。 */
export function validateHandoffFactConsistency(ir, facts) {
  if (!facts || facts.schema !== 'voxel.storyboard-handoff/v1' || !ir || typeof ir !== 'object') return [];
  const out = [];
  const v = ({ path, code, message, repairHint, current }) => out.push({
    path, field: String(path).split('.').pop().replace(/\[\d+\]/g, ''), code,
    severity: 'error', message, repairHint: repairHint || '', current,
  });
  const chars = Array.isArray(ir.characters) ? ir.characters : [];

  if (facts.scene?.type && ir.scene?.type && ir.scene.type !== facts.scene.type) {
    v({
      path: 'scene.type', code: 'handoff-scene-mismatch', current: ir.scene.type,
      message: `scene.type="${ir.scene.type}" 与阶段①事实 "${facts.scene.type}" 不一致`,
      repairHint: `把 scene.type 改回 "${facts.scene.type}"（阶段①已校验的场景语义）。`,
    });
  }
  if (Array.isArray(facts.characters) && facts.characters.length > chars.length) {
    v({
      path: 'characters', code: 'handoff-character-missing', current: chars.length,
      message: `characters 只有 ${chars.length} 个，阶段①事实有 ${facts.characters.length} 个角色（不能删角色）`,
      repairHint: `按阶段①顺序补全 ${facts.characters.length} 个 characters（A/B${facts.characters.length >= 3 ? '/C…' : ''}）。`,
    });
  }

  // 字幕：文本一致 + speaker/time 不得改写
  const subs = Array.isArray(ir.subtitles) ? ir.subtitles : [];
  const usedSub = new Set();
  for (let fi = 0; fi < (facts.subtitles || []).length; fi++) {
    const fs = facts.subtitles[fi];
    let j = subs.findIndex((s, k) => !usedSub.has(k) && _normSubText(s?.text) === _normSubText(fs.text));
    if (j < 0 && subs[fi] && !usedSub.has(fi)) j = fi;
    if (j < 0) {
      v({
        path: `subtitles[${fi}]`, code: 'handoff-subtitle-missing', current: null,
        message: `缺少阶段①事实字幕 #${fi + 1}（${fs.speaker} @${fs.at}s："${fs.text}"）`,
        repairHint: `在 subtitles 补回/改为 {time:${fs.at}, speaker:"${fs.speaker}", text:${JSON.stringify(fs.text)}}；不要改写台词原文。`,
      });
      continue;
    }
    usedSub.add(j);
    const got = subs[j];
    const gotSp = _normSpeaker(got?.speaker);
    if (gotSp !== fs.speaker) {
      v({
        path: `subtitles[${j}].speaker`, code: 'handoff-subtitle-speaker', current: got?.speaker ?? '',
        message: `subtitles[${j}].speaker="${got?.speaker ?? ''}" 与阶段①事实 "${fs.speaker}" 不一致`,
        repairHint: `把 subtitles[${j}].speaker 改回 "${fs.speaker}"（阶段①已绑定真实说话人）。`,
      });
    }
    if (typeof got?.time === 'number' && Number.isFinite(fs.at) && Math.abs(got.time - fs.at) > 0.25) {
      v({
        path: `subtitles[${j}].time`, code: 'handoff-subtitle-time', current: got.time,
        message: `subtitles[${j}].time=${got.time} 与阶段①事实 at=${fs.at} 偏差超过 0.25s`,
        repairHint: `把 subtitles[${j}].time 改回 ${fs.at}（或该字幕所在镜头起点对应的分镜时刻）。`,
      });
    }
  }

  // 动作事实：归属/类型/时间不得漂移（talk 允许由承载规则补充，不强制逐条对照）
  const macroActions = [];
  chars.forEach((ch, ci) => {
    for (const a of (Array.isArray(ch?.actions) ? ch.actions : [])) {
      if (!a || typeof a !== 'object') continue;
      macroActions.push({ ci, type: a.type, time: Number(a.time), path: a.path });
    }
  });
  const _pathPts = (p) => parseActionPath(p);
  const _endPt = (pts) => pts && pts.length ? pts[pts.length - 1] : null;
  for (const fa of (facts.actions || [])) {
    if (!fa || fa.type === 'talk' || !Number.isFinite(Number(fa.at))) continue;
    const at = Number(fa.at);
    const ownMatch = macroActions.find((m) => m.ci === fa.charIndex && m.type === fa.type && Number.isFinite(m.time) && Math.abs(m.time - at) <= 1.0);
    const okOwn = !!ownMatch;
    if (okOwn) {
      // WP33：阶段①已确定的路径事实（path）不得在阶段②被静默改终点或抹掉
      const faPts = _pathPts(fa.path);
      if (faPts && faPts.length >= 2) {
        const gotPts = _pathPts(ownMatch.path);
        const faEnd = _endPt(faPts); const gotEnd = _endPt(gotPts);
        const drift = (!gotEnd || !faEnd) ? Infinity : Math.hypot(Number(gotEnd[0]) - Number(faEnd[0]), Number(gotEnd[2]) - Number(faEnd[2]));
        if (!(drift <= 0.6)) {
          v({
            path: `characters[${fa.charIndex}].actions`, code: 'handoff-action-path', current: ownMatch.path || null,
            message: `阶段①动作 [人物${fa.charId}] ${fa.type}@${at}s 的 path 终点在阶段②中缺失或漂移`,
            repairHint: `保留该动作原有 path（终点 ${faEnd ? faEnd.join(',') : ''}），移动防守的位移终点不得被改回原地。`,
          });
        }
      }
      continue;
    }
    const okOther = macroActions.find((m) => m.ci !== fa.charIndex && m.type === fa.type && Number.isFinite(m.time) && Math.abs(m.time - at) <= 1.0);
    if (okOther) {
      v({
        path: `characters[${fa.charIndex}].actions`, code: 'handoff-action-owner', current: okOther.ci,
        message: `阶段①动作 [人物${fa.charId}] ${fa.type}@${at}s 被挂到了 characters[${okOther.ci}]，归属与阶段①事实不一致`,
        repairHint: `把 ${fa.type}（time≈${at}）放回 characters[${fa.charIndex}].actions（人物${fa.charId}）；不要用其他角色的动作替代。`,
      });
    } else {
      v({
        path: `characters[${fa.charIndex}].actions`, code: 'handoff-action-missing', current: null,
        message: `阶段①动作 [人物${fa.charId}] ${fa.type}@${at}s 在阶段②产物中缺失`,
        repairHint: `在 characters[${fa.charIndex}].actions 补回 {type:"${fa.type}", time:${at}${fa.duration != null ? `, duration:${fa.duration}` : ''}${fa.note ? `, note:${JSON.stringify(fa.note)}` : ''}}；保留阶段①已确定的动作归属。`,
      });
    }
  }

  // 镜头事实：阶段①每个镜头起始时刻都应在 camera[] 有对应镜头（fade 转场不算）
  const cams = Array.isArray(ir.camera) ? ir.camera : [];
  const camTypes = new Set(Array.isArray(MACRO_IR_ENUMS?.cameraTypes) ? MACRO_IR_ENUMS.cameraTypes : []);
  for (const fs of (facts.shots || [])) {
    if (!Number.isFinite(Number(fs.at))) continue;
    const at = Number(fs.at);
    const hit = cams.some((c) => c && c.type !== 'fade_in' && c.type !== 'fade_out'
      && Number.isFinite(Number(c.time)) && Math.abs(Number(c.time) - at) <= 0.3);
    if (!hit) {
      const camType = camTypes.has(fs.cameraType) ? fs.cameraType : 'cut';
      v({
        path: 'camera', code: 'handoff-shot-missing', current: at,
        message: `阶段①镜头 #${fs.index} 起始 at=${at}s 在 camera[] 中没有对应镜头`,
        repairHint: `在 camera[] 补一个 time=${at}、type="${camType}"${fs.subject ? `、subject="${fs.subject}"` : ''} 的镜头（不得丢镜头起点）。`,
      });
    }
  }
  return out;
}

// ★ 第97轮 W5：空响应 / 截断的诚实诊断——与 W4（storyboard-ir-pipeline）文案逐字同源，
//   同一概念一张表。0 字符（含纯空白）是独立错误模态（第96轮实测 reasoning 占满 8192、
//   finish_reason=length、content=''），非空解析失败补响应长度；每轮把 llmError 更新为最新原因
//   （旧实现只在首轮写固定文案，修复轮原因变化不更新）。成功路径返回 llmError:null 不受影响。
const _rawDiag = (raw) => {
  const s = String(raw ?? '');
  return { len: s.trim().length, empty: s.trim().length === 0 };
};

/**
 * 多节点管线主入口。
 * @param {object} opts
 * @param {string} opts.storyboard      分镜脚本（源文本）
 * @param {(system:string, user:string)=>Promise<string>} opts.llmInvoke  注入的 LLM 调用
 * @param {number} [opts.maxRepairRounds=3]  最大修复轮数
 * @param {string} [opts.systemBackground=''] 额外背景知识（字段契约/few-shot），server 注入
 * @returns {Promise<{ok:boolean, ir:object|null, macroText:string, conformanceErrors:string[],
 *                    lintErrors:string[], rounds:number, normalizeNotes:string[],
 *                    trace:Array<{name:string,summary:string}>, llmError:string|null}>}
 */
export async function runMacroIrPipeline(opts) {
  const { storyboard, llmInvoke, maxRepairRounds = 3, systemBackground = '',
    // ★ 第74轮·T1：动作卡 nid 白名单（分镜行 〔nid=nXXX〕 提取所得）。
    //   传入 Set<string> 时：①user prompt 注入清单；②normalize 后剥除清单外的 action.nodeId
    //   （确定性兜底，不依赖 prompt 服从性）；不传时不剥（判据/单测兼容）。
    nidWhitelist = null,
    // ★ 第84轮 E4：rhythmRules=rules.json rhythm 段（节奏区间真源；缺省不做越界判定）。
    rhythmRules = null,
    // 第111轮 W5c：宏 lint 通过后确定性写 skin/garment；单测可显式关闭。
    enableWardrobe = true,
    // WP21-API-2：阶段①（故事→分镜）结构化交接事实；存在时注入 user prompt 并做确定性事实核对。
    handoffFacts = null,
    castCharacters = null,
    storyText = '' } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });
  const rhythmInterval = rhythmIntervalFromRules(rhythmRules);

  // ★ 第59轮 P2·方言桥接（单点，不裁语言）：自由文本分镜（`镜头N (a-b)：…` 4 槽）先经
  //   既有 normalizeStoryboardDialect 归一为五区块，再进 prompt；五区块输入原样返回（幂等）。
  //   桥两端都是既有解析器（reverse-parse 归一 → parseBlocks 解析），不新增第三种语法。
  const storyboardRaw = String(storyboard ?? '');
  const storyboardNorm = normalizeStoryboardDialect(storyboardRaw);
  const dialectBridged = storyboardNorm !== storyboardRaw;
  push('normalize_dialect', dialectBridged
    ? `自由文本分镜 → 五区块（${storyboardRaw.length} → ${storyboardNorm.length} 字符）`
    : `入参原样透传（${isStructuredStoryboard(storyboardRaw) ? '五区块结构化' : '未识别方言'}）`);

  const systemPrompt = buildIrSystemPrompt(systemBackground);
  const handoffPrompt = formatHandoffFactsPrompt(handoffFacts);
  let handoffFactSummary = '';
  if (handoffPrompt) {
    push('handoff_facts',
      `阶段①结构化事实：角色 ${handoffFacts.characters?.length || 0} / 动作 ${handoffFacts.actions?.length || 0} / 字幕 ${handoffFacts.subtitles?.length || 0} / 镜头 ${handoffFacts.shots?.length || 0}`);
  }

  let currentIR = null;
  let macroText = '';
  let conformanceErrors = [];
  let conformanceViolations = [];
  let lintErrors = [];
  let normalizeNotes = [];
  let llmError = null;
  let rounds = 0;
  // ★ 第84轮 E3：状态/覆盖/过肩报项快照（只读入参 IR；随产物输出供 trace 回看）。
  let auditSnapshot = null;
  // ★ 第84轮 E4：节奏回检结果 / 非语法缺陷反馈（只读观测，不进门禁阻断）。
  let rhythmResult = null;
  let nonGateFeedback = { lines: [] };
  // ★ 第96轮 W4-D：覆盖切片漏片软反馈（随产物输出供观测；不进门禁）。
  let coverageFeedbackLines = [];
  let coverageIdentity = null;

  for (let round = 0; round <= maxRepairRounds; round++) {
    const isRepair = round > 0;
    if (isRepair) rounds = round;

    // ── 节点 extract_fields（首轮）/ repair_loop#N（后续轮）────────────────
    let rawResp;
    try {
      const userParts = [
        `请把下面的分镜脚本抽取为 macro IR（只输出 JSON 对象）：\n\n${storyboardNorm}`,
      ];
      // WP21-API-2：阶段①结构化事实作为权威交接块随首轮/修复轮一并注入（动态内容不进 system）。
      if (handoffPrompt) userParts.push('', handoffPrompt);
      // ★ 第74轮·T1：nid 白名单注入 user prompt（动态内容不进静态 system prompt）。
      if (nidWhitelist && nidWhitelist.size > 0) {
        userParts.push('',
          '【动作卡 nodeId 白名单】',
          '分镜行自带动作卡身份 〔nid=…〕，以下是从中提取的全部合法值：',
          `[${[...nidWhitelist].join(', ')}]`,
          'actions[].nodeId（宏文本 nid）只允许取白名单内的值；白名单为空或动作无法对应时省略 nodeId 字段，禁止自造。');
      }
      // ★ 第74轮·T2：轨迹段尾括注优先——分镜行尾 `（subject=A over=B lens=… az=…）` 是
      //   1→2 IR 落进行式的深参真值，优先级高于从 desc 散文的推断。
      userParts.push('',
        '【镜头行尾括注】',
        '镜头行轨迹段尾部可能带括注 `（subject=A over=B lens=portrait_compression az=0.4 …）`，',
        '这些是分镜层的显式深参真值：camera[].subject/over/anchor/lens/azimuth/elevation 等字段',
        '必须优先取括注值，desc 散文推断只在括注缺项时兜底。');
      if (isRepair) {
        userParts.push(
          '',
          '【上一轮产物未通过门禁 · 定向修正】',
          '下面是门禁给出的**真实错误**（这是最好的 prompt，请按字段路径逐条修正；不要整篇重写无关字段）：',
          ...(conformanceViolations.length > 0
            ? conformanceViolations.map((v, i) => `conformance ${i + 1}. [${v.code}] ${v.path || 'IR'}：${v.message}${v.repairHint ? `｜定向修复：${v.repairHint}` : ''}`)
            : conformanceErrors.map((e, i) => `conformance ${i + 1}. ${e}`)),
          ...lintErrors.map((e, i) => `lint ${i + 1}. ${e}`),
          // ★ 第84轮 E4 · W84-5：覆盖/过肩/节奏等非语法缺陷按镜头归组回注；
          //   不强制 LLM 接受，最终仍以 conformance / lint 门禁为准。
          ...nonGateFeedback.lines,
          '',
          '请输出**完整的**修正后 IR JSON 对象（不要只输出 diff，不要输出解释文字）：',
          '',
          '【上一轮 IR（完整结构，在此基础上定向修正报错项；未报错的角色/动作/镜头/字幕字段必须原样保留，不得因结构截断而漏改后半部分）】',
          JSON.stringify(currentIR || {}),
        );
      }
      rawResp = await llmInvoke(systemPrompt, userParts.join('\n'));
    } catch (e) {
      llmError = (e?.error?.code || e?.message || 'llm error').slice(0, 160);
      push(isRepair ? `repair_loop#${round}` : 'extract_fields', '⚠ 失败：' + llmError);
      return {
        ok: false, ir: currentIR, macroText, conformanceErrors, conformanceViolations, lintErrors,
        rounds, normalizeNotes, trace, llmError,
      };
    }

    // ★ 第97轮 W5：空响应（0 字符）与非空解析失败分开报，长度入 conformanceErrors/trace；
    //   llmError 每轮更新为最新原因（成功路径返回 llmError:null，不回传脏值）。
    const _d = _rawDiag(rawResp);
    const parsed = parseLlmIr(rawResp);
    if (!parsed) {
      const msg = _d.empty
        ? 'LLM 返回空内容（0 字符；疑似输出预算被 reasoning / max_tokens 耗尽）'
        : `LLM 返回内容无法解析为 JSON IR（响应 ${_d.len} 字符）`;
      conformanceErrors = [msg];
      conformanceViolations = [];
      llmError = msg;
      push(isRepair ? `repair_loop#${round}` : 'extract_fields',
        `⚠ ${_d.empty ? '返回空内容' : `无法解析 JSON（${_d.len} 字符）`}`);
      continue; // 进 repair_loop（轮数/序列不变）
    }

    if (!isRepair) {
      const actionCount = (parsed.characters || []).reduce((n, c) => n + ((c.actions || []).length), 0);
      push('extract_fields',
        `camera ${(parsed.camera || []).length} 镜头 / characters ${(parsed.characters || []).length} 角色 / actions ${actionCount}`);
    } else {
      push(`repair_loop#${round}`, `LLM 已按 ${conformanceErrors.length + lintErrors.length} 项门禁错误重新抽取`);
    }

    // ── 节点 constrain_enums + build_ir（确定性硬过滤 + conformance）───────
    const norm = normalizeMacroIR(parsed);
    normalizeNotes = norm.notes || [];
    currentIR = norm.ir;
    // 首轮 conformance 先查结构/场景枚举/说话人映射/战斗依据；话轮承载等 ensureSpeechActions 补 talk 后再查。
    conformanceViolations = validateMacroIRViolations(currentIR, {
      sourceText: storyboardRaw,
      skipTurnCarry: true,
    });
    conformanceErrors = conformanceViolations.map(v => v.message);
    push('constrain_enums' + (isRepair ? `#${round}` : ''),
      `归一化 ${normalizeNotes.length} 处` + (conformanceErrors.length === 0
        ? ' / conformance 通过'
        : ` / ⚠ conformance ${conformanceErrors.length} 项未过`));
    if (conformanceErrors.length > 0) continue; // 进 repair_loop

    // ── 节点 deepkey_gate（第74轮·T4：深参缺失报项，不红死不臆造补值）──────────
    //   E2 实证 LLM 深参概率性缺失（copyOf 4/0/0 三采样）。特写缺 anchor / 过肩缺 over /
    //   每镜缺 support 此处点名记 note；值由 T3 四步或 LLM repair 轮兜底，本节点不造值。
    for (const c of (currentIR.camera || [])) {
      if (!['cut', 'shot'].includes(c.type)) continue;
      const st = String(c.shotType || '').toLowerCase();
      // ★ 官方小写宏值含 close（normalizeMacroIR 规则13 会把 closeup/close_up/CLOSE_UP 归一到 close）
      const closeupLike = ['closeup', 'close_up', 'close', 'chest_close', 'extreme_close_up'].includes(st);
      if (closeupLike && !c.anchor) {
        normalizeNotes.push(`深参缺失：camera[t=${c.time}] 景别 ${st} 缺 anchor（部位锚点）`);
      }
      if (st === 'over_shoulder' && !c.over && !(c.extras && c.extras.over)) {
        normalizeNotes.push(`深参缺失：camera[t=${c.time}] 过肩缺 over（从谁肩后拍）`);
      }
      if (!c.support && !(c.extras && c.extras.support)) {
        normalizeNotes.push(`深参缺失：camera[t=${c.time}] 缺 support（器械/支撑）`);
      }
      if (st === 'over_shoulder' && c.copyOf == null && !c.lane) {
        normalizeNotes.push(`深参缺失：camera[t=${c.time}] 过肩缺 copyOf/lane（机位归属）`);
      }
    }

    // ── 节点 strip_foreign_nids（第74轮·T1：nid 白名单确定性兜底）────────────
    //   prompt 注入只是提效；真正的保证在解析侧：白名单外的 action.nodeId 一律剥除并记 note，
    //   被剥动作交给序列化后（第74轮·T3）的 annotateMacroWithNids 统一重编号。
    //   位置：conformance 之后（不与校验竞争）、序列化之前（剥完再写出）。
    if (nidWhitelist) {
      for (const ch of (currentIR.characters || [])) {
        for (const a of (ch.actions || [])) {
          if (a.nodeId != null && !nidWhitelist.has(String(a.nodeId))) {
            normalizeNotes.push(`action[${a.type}] nodeId "${a.nodeId}" 不在分镜 nid 白名单，已剥除（交由后处理统一编号）`);
            delete a.nodeId;
          }
        }
      }
    }

    // ── 节点 restamp_timeline + blocking（第72轮：确定性重盖章，LLM 不发明坐标）──
    // 位置：conformance 之后、序列化之前——重盖章改的是 time/duration/position，
    //   必须在 validate 之后（不与校验竞争），在序列化之前（写出的宏要带真值）。
    // ★ 第94轮 W4-A/B：时间窗单一出口（两种方言都能抽）；E11 实证五区块输入原实现
    //   抽不到 → 重盖章跳过、时间门禁空转、ok:true 毫无提示。
    const { windows: rawShots, source: windowSource, notes: winNotes } =
      extractShotWindows(storyboardRaw, storyboardNorm);
    for (const wn of winNotes) normalizeNotes.push(wn);
    // ★ 第96轮 W4-B：覆盖切片识别 note（可观测；只在原文带 `覆盖i/k` 标记时出现，
    //   无标记分镜 notes 逐字节不变。不改 timeline_conformance 等 trace summary 原文）。
    const _covRows = [...storyboardRaw.matchAll(/覆盖\s*(\d+)\s*\/\s*(\d+)/g)];
    if (_covRows.length > 0) {
      normalizeNotes.push(`覆盖切片行 ${_covRows.length} 条（k=${Math.max(..._covRows.map(x => parseInt(x[2], 10)))}，逐片抽取）`);
    }
    restampTimelineFromShots(currentIR, rawShots, normalizeNotes);
    // ★ 第94轮 W4-D：重盖章同层确定性回压（先修能确定性修的，剩下的才交门禁回注 LLM）。
    clampIrActionsToShotWindows(currentIR, rawShots, normalizeNotes);
    normalizeIrSubtitleTiming(currentIR, rawShots, normalizeNotes);
    // WP28-2P：走位规划前移到对白承载与门禁校验之前（原先在 validateMacroTimeline/handoff 之后，
    // 补进来的 walk 既无门禁复验又无 path/dur 合同兜底，导致 walk 需要 path 或同轨重叠漏检）。
    const blocking = planBlocking(storyboardRaw);
    applyBlockingToIr(currentIR, blocking, normalizeNotes);
    // WP28-2P：walk/run 缺 path 时按角色当前 position → 目标/前进方向确定性补路径三元组，避免硬门禁卡死。
    completeIrWalkPaths(currentIR, normalizeNotes);
    // WP28-2P：分镜显式 W10 攻/守事实确定性核对（重盖章与走位之后、时长门禁之前，防重盖章再移位与占位重叠）。
    ensureCombatFactActionsInIr(currentIR, storyboardRaw, normalizeNotes, handoffFacts);
    // WP32-4：移动防守缺 path 时按 IR 站位 + 对手位置确定性补齐（规划失败不造坐标，留门禁回注）
    completeIrDefensePaths(currentIR, normalizeNotes);
    // ── WP32-4：防守位移合同门禁（移动防守必须合法 path 且不超速；固定防守带 path 仅记 note）──
    {
      const defCheck = validateDefenseMobilityInIr(currentIR);
      for (const nt of defCheck.notes) normalizeNotes.push(nt);
      push('defense_mobility_conformance' + (isRepair ? `#${round}` : ''),
        defCheck.errors.length === 0 ? '通过（0 违规）' : `⚠ ${defCheck.errors.length} 项防守位移合同未过`);
      if (defCheck.errors.length > 0) {
        conformanceViolations = defCheck.errors;
        conformanceErrors = defCheck.errors.map(v => v.message);
        continue;
      }
    }
    // 对白必须有同角色动作卡承载：在字幕时间最终回压后补 talk，再进入动作越窗校验。
    ensureSpeechActions(currentIR, rawShots, normalizeNotes);
    // WP15：承载动作只保留自然表演时长，不预填整镜跨度；对白缺口交播放态自动延长 + ripple。
    normalizeDialogueCarrierDurations(currentIR, normalizeNotes);
    // WP19-4：缺 dur 按同一 Node 合同补齐；仍不可解析的时间结构进入定向修复，而不是留给播放器分叉默认值。
    const durationContractResult = normalizeIrDurationContract(currentIR, normalizeNotes);
    if (!durationContractResult.validation.ok) {
      conformanceErrors = durationContractResult.validation.errors.map((e) => e.message || e.code);
      conformanceViolations = durationContractResult.validation.errors.map((e) => ({
        path: e.type ? `characters.actions[${e.index}]` : `subtitles[${e.index}]`,
        field: 'duration',
        code: e.code,
        severity: 'error',
        message: e.message || e.code,
        repairHint: '为动作补可解析 duration，或提供合法 path+speed；字幕必须有正数时间区间和可映射说话人。',
      }));
      push('duration_contract_conformance' + (isRepair ? `#${round}` : ''),
        `⚠ ${conformanceErrors.length} 项时长不可执行`);
      continue;
    }
    // WP15-F：补 talk 后校验“每个话轮有承载动作或显式 note”，失败给字段级 violations 进定向修复。
    const turnViolations = validateMacroIRViolations(currentIR, { onlyTurnCarry: true });
    if (turnViolations.length > 0) {
      conformanceViolations = turnViolations;
      conformanceErrors = turnViolations.map(v => v.message);
      push('dialogue_carry_conformance' + (isRepair ? `#${round}` : ''),
        `⚠ ${turnViolations.length} 项话轮无承载动作且无显式 note`);
      continue;
    }
    // ★ 第93轮：时间成本 conformance（API 2→3 此前不校验动作/台词时长——调用缺失）。
    //   位置：重盖章+回压之后（以分镜行真值为窗口）、序列化之前；越界进 repair_loop 定向修正。
    // ★ 第94轮 W4-C：空窗必须可见——消灭「静默通过」（无窗与真通过不再共用同一摘要）。
    const timelineErrors = validateMacroTimeline(currentIR, rawShots);
    // ★ 第94轮 W4-A：窗口来源单列一条 trace（有窗 0 越界的摘要保持「通过（0 越界）」逐字节不变）。
    push('shot_windows', `source=${windowSource} / ${rawShots.length} 窗`);
    if (rawShots.length === 0) {
      normalizeNotes.push(`无镜头时间窗（source=${windowSource}）：重盖章与时间门禁未执行（分镜未给镜头时间）`);
      push('timeline_conformance', '未执行（无镜头时间窗）');
    } else {
      push('timeline_conformance',
        timelineErrors.length === 0 ? '通过（0 越界）' : `⚠ ${timelineErrors.length} 项越界`);
    }
    if (timelineErrors.length > 0) {
      conformanceErrors = timelineErrors;
      conformanceViolations = timelineErrors.map(message => ({
        path: 'timeline', field: 'timeline', code: 'timeline-violation', severity: 'error', message,
        repairHint: '按分镜镜窗回压动作/字幕时间与时长：字幕起点提前或缩短，动作 time+duration 不越镜尾；不要改写其他字段。',
      }));
      continue;
    }
    // WP21-API-2：确定性核对阶段②产物 vs 阶段①结构化事实（归属/字幕/镜头不得漂移）。
    if (handoffFacts) {
      const factViolations = validateHandoffFactConsistency(currentIR, handoffFacts);
      if (factViolations.length > 0) {
        conformanceViolations = factViolations;
        conformanceErrors = factViolations.map((x) => x.message);
        handoffFactSummary = `⚠ ${factViolations.length} 项与阶段①事实不一致`;
        push('handoff_fact_check' + (isRepair ? `#${round}` : ''), handoffFactSummary);
        continue;
      }
      handoffFactSummary = '与阶段①事实一致（归属/字幕/镜头 0 漂移）';
      push('handoff_fact_check' + (isRepair ? `#${round}` : ''), handoffFactSummary);
    }
    // ── 第84轮 E3：跨镜状态快照 + 覆盖对账 + 过肩配对（确定性，只读报项）─────────
    //   只观测既有字段：缺覆盖/未反向均记报项，不补镜头、不猜值、不回写 IR。
    auditSnapshot = auditMacroIr(currentIR);
    const covN = auditSnapshot.coverageIssues.length;
    const otsN = auditSnapshot.otsIssues.length;
    push('state_coverage_audit',
      `状态快照 ${auditSnapshot.characterStates.shots.length} 镜`
      + (covN ? ` / 覆盖 ⚠ ${covN}` : ' / 覆盖 0')
      + (otsN ? ` / 过肩 ⚠ ${otsN}` : ' / 过肩 0'));

    // ── 第84轮 E4 · W84-4：决策四段结构化 + 节奏回检（只读观测，不阻断门禁）─────────
    rhythmResult = auditRhythmMacro(currentIR, rhythmInterval);
    const rhythmN = rhythmResult.issues.length;
    const rs = rhythmResult.stats;
    push('decision_trace',
      `决策追溯 ${rhythmResult.decisions.length} 镜（trigger/shotTypeBasis/alternatives/durationBasis）`);
    push('rhythm_check',
      `镜长 ${rs.duration.min ?? '-'}~${rs.duration.max ?? '-'}s（均值 ${rs.duration.mean ?? '-'}）`
      + ` / 动作镜 ${rs.actionShotRatio}（${rs.actionShots}）/ 对话镜 ${rs.dialogueShotRatio}（${rs.dialogueShots}）`
      + (rhythmN ? ` / ⚠ 节奏越界 ${rhythmN}` : ' / 节奏越界 0'));

    // ── 第84轮 E4 · W84-5：非语法缺陷按镜头归组，供下一轮 repair 反馈回注 ──────────
    nonGateFeedback = buildRepairFeedback([
      ...auditSnapshot.coverageIssues,
      ...auditSnapshot.otsIssues,
      ...rhythmResult.issues,
    ]);
    // ★ 第96轮 W4-D：覆盖切片漏片软反馈并入 nonGateFeedback（非门禁——
    //   不进 conformanceErrors、不触发修复轮；prompt 已说清照抄口径，此为收敛辅助）。
    const covFb = coverageExtractionFeedback(storyboardRaw, currentIR);
    if (covFb.length > 0) {
      nonGateFeedback = { lines: [...nonGateFeedback.lines, ...covFb] };
    }
    coverageFeedbackLines = covFb;

    // ── 节点 serialize_macro（IR → 宏 DSL 确定性序列化）──────────────────
    let ser;
    try {
      ser = irToMacroText(currentIR);
    } catch (e) {
      conformanceErrors = [`序列化异常：${e.message}`];
      conformanceViolations = [];
      push('serialize_macro' + (isRepair ? `#${round}` : ''), '⚠ 异常：' + e.message);
      continue;
    }
    if (!ser.ok) {
      conformanceErrors = ser.errors.length ? ser.errors : ['序列化失败（无错误明细）'];
      conformanceViolations = [];
      push('serialize_macro' + (isRepair ? `#${round}` : ''), '⚠ ' + conformanceErrors[0]);
      continue;
    }
    macroText = ser.output;
    if (!macroText || !macroText.includes('[场景]')) {
      conformanceErrors = ['序列化产物不含 [场景]，判为无效'];
      conformanceViolations = [];
      push('serialize_macro' + (isRepair ? `#${round}` : ''), '⚠ 产物不含 [场景]');
      continue;
    }
    push('serialize_macro' + (isRepair ? `#${round}` : ''), `序列化长度 ${macroText.length}`);

    // ── 节点 deterministic_postprocess + lint + 衣橱（WP16-D：统一走共享出口合同执行器）────
    //   IR 专属步骤（补 talk / 承载自然时长 / 重盖章 / 回压 / IR 校验）已在序列化前完成；
    //   序列化后的文本出口由 MACRO_EXIT_PROFILES['api-ir'] 单一顺序真源驱动：
    //   annotate → injectGroupCopies → coverage → orphan → defaultAnchors → follow → retime → wide
    //   → 衣橱（适配器，enableWardrobe 才启用）→ 复检 lint + 合同校验（nid 唯一 / convergeId / 说话承载 / lint）。
    const exit = runMacroExitPostProcess(macroText, {
      profile: 'api-ir',
      notes: normalizeNotes,
      enableWardrobe,
      wardrobeApply: enableWardrobe
        ? (t) => applyApiWardrobe(t, { storyboardText: storyboardRaw, characters: castCharacters })
        : null,
    });
    macroText = exit.text;
    push('deterministic_postprocess' + (isRepair ? `#${round}` : ''),
      'nid 标注 + F1~F4 汇流副本 + 机位覆盖反查 + 孤 lane 规范化 + walk 镜随行 + 副本驻留重定时 + 极远景取景（local 同源），出口长度 ' + macroText.length);

    // ── 节点 lint（结构+枚举复核；conformance 已过，这里是第二道防线）──────
    lintErrors = exit.lintErrors;
    push('lint' + (isRepair ? `#${round}` : ''),
      lintErrors.length === 0 ? '通过（0 错误）' : `⚠ ${lintErrors.length} 项未过`);
    if (lintErrors.length === 0 && !exit.ok) {
      // 合同未过（nid 重复/缺失、copyOf 不可解析、自动组缺 convergeId 等）：不静默输出，进修复轮。
      conformanceViolations = exit.violations.map((v) => ({ ...v, severity: 'error' }));
      conformanceErrors = exit.violations.map((v) => v.message);
      push('exit_contract' + (isRepair ? `#${round}` : ''),
        `⚠ 转换出口合同未过（${exit.violations.length} 项，阶段 ${exit.failedStage || 'contract'}）：${exit.violations[0]?.code || ''}`);
      continue;
    }
    if (lintErrors.length === 0) {
      // WP28-3P：在 runMacroExitPostProcess（nid 已标注）之后跑共享 W10 战斗出口（接触对齐→走位避让→关系反推），
      // lint 新增错误自动回退。API 2→3 与经 runMacroIrPipeline 的 1→3 阶段②因此同源得到对齐后的宏与 combatRelations。
      let combatExit = null;
      try {
        combatExit = applyCombatExitPostProcess(macroText, {
          storyboardText: storyboardRaw,
          storyText: String(storyText || '') || extractStoryTextFromStoryboard(storyboardRaw),
          factsResult: extractCombatFactsFromStoryboard(storyboardRaw),
          lintFn: lintMacro,
        });
        macroText = combatExit.text;
        push('combat_exit' + (isRepair ? `#${round}` : ''),
          `接触对齐 ${combatExit.alignChanged.length} / 走位补齐 ${combatExit.walkAdded.length} / W10 关系 ${combatExit.combatRelations.length}`);
      } catch (e) {
        push('combat_exit', '⚠ 战斗出口异常（保留 exit 产物）：' + String(e?.message || e).slice(0, 120));
      }
      coverageIdentity = finalCoverageIdentity(storyboardRaw, macroText);

      // 第111轮 W5c：LLM 只产出 looks/动作，最终 MC 衣橱由确定性代码在宏出口写入。
      // WP16-D：衣橱写入已并入出口执行器（lint 前写入；写入后 lint 不过自动回退到未改衣橱版本再复检）。
      const wardrobeResult = exit.wardrobeRaw || null;
      if (enableWardrobe && wardrobeResult) {
        if (wardrobeResult.changed?.length) {
          push('wardrobe', `写入 ${wardrobeResult.changed.length} 个角色的 skin/garment/outfit`);
        }
        for (const w of wardrobeResult.warnings || []) push('wardrobe_warning', w);
      }

      return {
        ok: true, ir: currentIR, macroText, conformanceErrors: [], conformanceViolations: [], lintErrors: [],
        blocking,
        rounds, normalizeNotes, trace, llmError: null,
        coverageFeedback: coverageFeedbackLines,
        coverageIdentity,
        handoffFactSummary,
        wardrobe: wardrobeResult,
        ...(combatExit ? {
          combatFacts: combatExit.combatFacts,
          combatRelations: combatExit.combatRelations,
          combatWarnings: combatExit.combatWarnings,
          combatDiagnostics: combatExit.combatDiagnostics,
        } : {}),
        exitContract: {
          schema: exit.schema, profile: exit.profile, ok: exit.ok, failedStage: exit.failedStage,
          violations: exit.violations,
          steps: (exit.steps || []).map((step) => ({ name: step.name, status: step.status })),
        },
        characterStates: auditSnapshot?.characterStates || null,
        coverageIssues: auditSnapshot?.coverageIssues || [],
        otsIssues: auditSnapshot?.otsIssues || [],
        rhythmStats: rhythmResult?.stats || null,
        rhythmIssues: rhythmResult?.issues || [],
        decisionTraces: rhythmResult?.decisions || [],
      };
    }
    // lint 未过 → 进 repair_loop（最后一轮退出，由调用方决定降级）
  }

  return {
    ok: false, ir: currentIR, macroText, conformanceErrors, conformanceViolations, lintErrors,
    rounds, normalizeNotes, trace, llmError,
    coverageFeedback: coverageFeedbackLines,
    coverageIdentity,
    handoffFactSummary,
    characterStates: auditSnapshot?.characterStates || null,
    coverageIssues: auditSnapshot?.coverageIssues || [],
    otsIssues: auditSnapshot?.otsIssues || [],
    rhythmStats: rhythmResult?.stats || null,
    rhythmIssues: rhythmResult?.issues || [],
    decisionTraces: rhythmResult?.decisions || [],
  };
}
