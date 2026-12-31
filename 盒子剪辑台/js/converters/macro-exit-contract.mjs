/**
 * macro-exit-contract.mjs — 转换出口宏合同（WP16-D）
 *
 * 定位（L1 命令侧/转换侧的「最终产物合同」）：
 *   同一份「分镜/故事 → 宏」任务，不论经 local 包装层、local 1→3、API IR 管线、server LLM 链
 *   还是 server 确定性降级，最终产物都必须经过同一套文本后处理编排，并用同一份合同校验。
 *   各入口不再各自维护 annotate → inject → coverage → orphan → follow → retime → wide → lint 这一长串顺序。
 *
 * 分层：
 *   1. IR 专属步骤（ensureSpeechActions / normalizeDialogueCarrierDurations / 重盖章 …）留在 macro-ir-pipeline 内，
 *      序列化之后进入本执行器；
 *   2. 文本出口统一由 runMacroExitPostProcess(text, { profile, ... }) 驱动——profile 是唯一顺序真源；
 *      入口差异（默认锚点 vs 分镜锚点回推 vs 故事锚点推断、衣橱适配器）以显式适配器传入，不再复制流程；
 *   3. validateMacroExitContract(text) 是合同本身：场景枚举、说话人/话轮承载、nid 唯一、copyOf 可解析、
 *      自动组 convergeId 确定存在、lint 0 错误；返回结构化 violations（code + stage + path + repairHint）；
 *   4. 执行器返回 steps 轨迹，validateMacroExitSteps 核对「按 profile 既定顺序执行、无步骤静默缺失」。
 *
 * 与播放器兼容路径的边界：本合同只约束**转换产物**；手写/历史宏经播放器导入仍走导入兼容兜底
 * （cut-player.js 重复 nid 改名告警），不因本门禁拒绝。
 *
 * 浏览器 / Node 通用：只依赖纯函数模块，不引用 node:* 内置模块。
 */
import { parseMacroLanguage } from '../macro-system.js?v=202612292140';
import { validateMacroIRViolations } from './macro-ir.js?v=202612292140';
import { normalizeLocalDialogueCarriers } from './local/_dialogue-carrier.mjs?v=202612292140';
import {
  annotateMacroWithNids,
  injectGroupCopiesIntoMacro,
  normalizeOrphanLaneLines,
  autoFollowWalkCuts,
  retimeLaneDurations,
  normalizeExtremeWideFraming,
  applyDefaultAnchors,
} from './local/_nid-group.mjs?v=202612292140';
import { ensureCameraCoverageForAllActions } from './local/_camera-coverage.mjs?v=202612292140';
import { SCENE_TYPES_12 } from '../node-registry.js?v=202612292140';
import { canonicalizeSceneType, SCENE_TYPES as IR_SCENE_TYPES } from './scene-types.js?v=202612292140';
import { lintMacro } from '../../lib/cli-core.mjs?v=202612292140';

export const MACRO_EXIT_CONTRACT_SCHEMA = 'voxel.macro-exit-contract/v1';

/**
 * 出口 profile → 文本后处理的唯一顺序真源。
 * - local-*：文本侧先补对白承载，收尾用分镜/故事锚点回推；
 * - api-ir：对白承载在 IR 阶段完成，序列化后补默认锚点；
 * - api-llm / api-fallback：第三方直出宏文本，对白承载与机位覆盖都要补齐，默认锚点。
 * wardrobe 步在所有 profile 中占位：未启用（api-ir enableWardrobe=false）记为 skipped(wardrobe-disabled)。
 */
export const MACRO_EXIT_PROFILES = Object.freeze({
  'local-storyboard': Object.freeze([
    'normalize-scene-type',
    'dialogue-carriers', 'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes',
    'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing',
    'anchor-backfill', 'wardrobe', 'post-lint',
  ]),
  'local-story': Object.freeze([
    'normalize-scene-type',
    'dialogue-carriers', 'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes',
    'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing',
    'anchor-backfill', 'wardrobe', 'post-lint',
  ]),
  'api-ir': Object.freeze([
    'normalize-scene-type',
    'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes',
    'default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing',
    'wardrobe', 'post-lint',
  ]),
  'api-llm': Object.freeze([
    'normalize-scene-type',
    'dialogue-carriers', 'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes',
    'default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing',
    'post-lint',
  ]),
  'api-fallback': Object.freeze([
    'normalize-scene-type',
    'dialogue-carriers', 'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes',
    'default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing',
    'post-lint',
  ]),
});

/**
 * 场景类型归一（确定性修复步骤）：把 [场景] 段的 type= 别名规范到受控枚举。
 * 仅在规范值属于播放器场景表（SCENE_TYPES_12）或 IR 枚举（SCENE_TYPES）时改写；未知值不猜、保持原样交合同判红。
 */
export function normalizeMacroSceneType(macroText) {
  const src = String(macroText ?? '');
  const lines = src.split('\n');
  let inScene = false;
  let changed = false;
  let from = '';
  let to = '';
  for (let i = 0; i < lines.length; i += 1) {
    const tl = lines[i].trim();
    if (/^\[[^\]]+\]$/.test(tl)) { inScene = /^\[场景\]$/.test(tl); continue; }
    if (!inScene) continue;
    const m = lines[i].match(/^(\s*type\s*=\s*)(\S+)(\s*)$/);
    if (!m) continue;
    const raw = m[2];
    const canonical = canonicalizeSceneType(raw);
    if (canonical && canonical !== raw && (SCENE_TYPES_12.includes(canonical) || IR_SCENE_TYPES.includes(canonical))) {
      lines[i] = `${m[1]}${canonical}${m[3]}`;
      changed = true; from = raw; to = canonical;
    }
    break;
  }
  return { text: changed ? lines.join('\n') : src, changed, from, to };
}

const ALLOWED_SKIP_REASONS = Object.freeze(['wardrobe-disabled']);
/** 叙事旁白说话人约定：不需要映射到角色，也不要求承载动作卡。 */
const NARRATOR_SPEAKERS = Object.freeze(new Set(['旁白', 'narrator', 'narration', '画外音']));

function makeViolation(code, message, extra = {}) {
  return {
    schema: MACRO_EXIT_CONTRACT_SCHEMA,
    code,
    severity: extra.severity || 'error',
    stage: extra.stage || 'contract',
    path: extra.path || '',
    message,
    repairHint: extra.repairHint || '',
    ...(extra.nodeId ? { nodeId: extra.nodeId } : {}),
    ...(extra.index !== undefined ? { index: extra.index } : {}),
  };
}

/**
 * 校验执行轨迹是否符合 profile 的既定顺序。
 * @returns {Array} violations
 */
export function validateMacroExitSteps(steps, profile) {
  const out = [];
  const expected = MACRO_EXIT_PROFILES[profile];
  if (!expected) {
    out.push(makeViolation('macro-exit-profile-unknown', `未知出口 profile「${profile}」`, { stage: 'steps' }));
    return out;
  }
  const list = Array.isArray(steps) ? steps : [];
  const names = list.map((s) => s && s.name);
  if (names.length !== expected.length || names.some((n, i) => n !== expected[i])) {
    out.push(makeViolation(
      'macro-exit-step-order-mismatch',
      `出口后处理步骤与 profile「${profile}」不一致：期望 [${expected.join(', ')}]，实际 [${names.join(', ')}]`,
      { stage: 'steps', repairHint: '转换出口必须调用 runMacroExitPostProcess，不得绕过或重排既定步骤。' },
    ));
  }
  for (const step of list) {
    if (!step) continue;
    if (step.status === 'failed') {
      out.push(makeViolation('macro-exit-step-failed', `出口步骤「${step.name}」失败：${step.error || step.reason || 'unknown'}`,
        { stage: 'steps', path: step.name }));
    }
    if (step.status === 'skipped' && !ALLOWED_SKIP_REASONS.includes(step.reason)) {
      out.push(makeViolation('macro-exit-step-skipped', `出口步骤「${step.name}」被跳过（${step.reason || 'no-reason'}）`,
        { stage: 'steps', path: step.name }));
    }
  }
  return out;
}

/**
 * 转换产物宏合同（文本层不变量 + 可选轨迹校验）。
 *
 * @param {string} macroText 最终宏文本
 * @param {object} [options]
 * @param {string} [options.profile] 出口 profile；提供 steps 时同时校验顺序
 * @param {Array}  [options.steps] runMacroExitPostProcess 返回的步骤轨迹
 * @returns {{schema:string, ok:boolean, violations:Array, stats:object}}
 */
export function validateMacroExitContract(macroText, options = {}) {
  const text = String(macroText ?? '');
  const violations = [];
  const stats = { actions: 0, nids: 0, cameras: 0, groups: 0, subtitles: 0, sceneType: '', lintErrors: 0 };

  let parsed = null;
  try {
    parsed = parseMacroLanguage(text);
  } catch (e) {
    violations.push(makeViolation('macro-parse-error', `宏文本无法解析：${e?.message || e}`));
  }

  if (parsed) {
    const sceneType = typeof parsed.scene?.type === 'string' ? parsed.scene.type.trim() : '';
    stats.sceneType = sceneType;
    if (!sceneType) {
      violations.push(makeViolation('scene-type-missing', '缺少 [场景] type=（无法证明场景类型已归一为受控枚举）', {
        path: 'scene.type',
        repairHint: `在 [场景] 段写入受控枚举值（${SCENE_TYPES_12.join('/')}）。`,
      }));
    } else if (!SCENE_TYPES_12.includes(sceneType)) {
      violations.push(makeViolation('scene-type-not-in-enum', `scene.type "${sceneType}" 不在播放器受控场景枚举内（合法：${SCENE_TYPES_12.join('/')}）`, {
        path: 'scene.type',
        repairHint: `把 [场景] type= 改为 ${SCENE_TYPES_12.join('/')} 之一（文本层以播放器 node-registry 场景表为准；IR 层另有受控子集校验）。`,
      }));
    }
    // WP15-F 同源：字幕说话人可映射 / 话轮有承载动作（或显式 note）。
    // 场景枚举在文本层按播放器场景表单独判定（skipScene），无分镜原文时跳过战斗证据判定。
    // api-ir 的 IR 侧已在序列化前用 onlyTurnCarry 校验过话轮承载（note 不进宏文本），文本层可用 skipTurnCarry 跳过。
    const irViolations = validateMacroIRViolations(parsed, {
      skipStructural: true, skipCombat: true, skipScene: true, skipTurnCarry: options.skipTurnCarry === true,
    });
    // 旁白是本地/故事转换器的显式叙事约定（speaker 恒为「旁白」/narrator，无角色承载卡）：
    // 不按「说话人无法映射」判红，也不要求同角色承载动作。
    // 非空「说话人标签」（如「英雄」）是文本层历史透传：播放态按字幕说话人另行绑定，
    // 文本合同降级为 warning 记录而不判红；IR 层（validateMacroIRViolations）仍按硬规则强制映射。
    const subs = Array.isArray(parsed.subtitles) ? parsed.subtitles : [];
    const isNarratorSub = (index) => NARRATOR_SPEAKERS.has(String(subs[index]?.speaker ?? '').trim().toLowerCase());
    for (const v of irViolations) {
      const m = /^subtitles\[(\d+)\]/.exec(String(v.path || ''));
      const sub = m ? subs[Number(m[1])] : null;
      if (m && isNarratorSub(Number(m[1]))) continue;
      if (v.code === 'subtitle-speaker-unmapped' && String(sub?.speaker ?? '').trim() !== '') {
        violations.push(makeViolation('subtitle-speaker-label-passthrough',
          `${v.message}（文本层警告：转换器透传说话人标签，播放态按标签绑定）`, {
            severity: 'warning',
            path: v.path || '',
            repairHint: v.repairHint || '',
          }));
        continue;
      }
      violations.push(makeViolation(v.code || 'macro-ir-violation', v.message, {
        path: v.path || '',
        repairHint: v.repairHint || '',
      }));
    }

    // 身份契约：动作节点 nid 全局唯一；copyOf 必须指向已存在的动作 nid。
    const chars = Array.isArray(parsed.characters) ? parsed.characters : [];
    const nids = [];
    let missingNid = 0;
    for (const ch of chars) {
      for (const action of (Array.isArray(ch?.actions) ? ch.actions : [])) {
        const nid = action && action.nodeId != null ? String(action.nodeId).trim() : '';
        if (!nid) { missingNid += 1; continue; }
        nids.push(nid);
      }
    }
    const counts = new Map();
    for (const nid of nids) counts.set(nid, (counts.get(nid) || 0) + 1);
    const duplicates = [...counts.entries()].filter(([, n]) => n > 1).map(([nid]) => nid);
    stats.actions = nids.length + missingNid;
    stats.nids = counts.size;
    if (missingNid > 0) {
      violations.push(makeViolation('macro-nid-missing', `${missingNid} 个动作节点缺少 nid（动作标识不可追溯）`, {
        path: 'characters[].actions[].nid',
        repairHint: '由 annotateMacroWithNids 统一编号；不要手工留空或绕过出口后处理。',
      }));
    }
    if (duplicates.length) {
      violations.push(makeViolation('macro-nid-duplicate', `动作节点 nid 重复：${duplicates.join('、')}（全局必须唯一）`, {
        path: 'characters[].actions[].nid',
        nodeId: duplicates[0],
        repairHint: `重新运行出口后处理（annotateMacroWithNids）生成唯一编号；重复值：${duplicates.join(', ')}。`,
      }));
    }

    const cameras = Array.isArray(parsed.camera) ? parsed.camera : [];
    stats.cameras = cameras.length;
    const nidSet = new Set(nids);
    cameras.forEach((cam, index) => {
      if (!cam) return;
      if (cam.copyOf != null && String(cam.copyOf).trim() !== '' && !nidSet.has(String(cam.copyOf))) {
        violations.push(makeViolation('macro-copyof-unresolved', `镜头[${index}] copyOf=${cam.copyOf} 找不到对应的动作 nid`, {
          path: `camera[${index}].copyOf`,
          index,
          repairHint: '副本镜头必须由 injectGroupCopiesIntoMacro 依据真实动作 nid 生成；检查是否有动作被删后残留副本。',
        }));
      }
    });

    // 自动汇流组：必须有确定性 convergeId 且互不冲突。
    const groups = cameras.filter((cam) => cam && cam.type === 'group');
    stats.groups = groups.length;
    const convCounts = new Map();
    groups.forEach((g, gi) => {
      const cid = g.convergeId == null ? '' : String(g.convergeId).trim();
      if (!cid) {
        violations.push(makeViolation('macro-convergeid-missing', `group 镜头（第 ${gi + 1} 个，@${g.time}s）缺少 convergeId`, {
          path: `camera[group:${gi}].convergeId`,
          index: gi,
          repairHint: '汇流组必须带确定性 convergeId（injectGroupCopiesIntoMacro 自动生成 g-<时间>-<成员>；不得留空）。',
        }));
        return;
      }
      convCounts.set(cid, (convCounts.get(cid) || 0) + 1);
    });
    const dupConv = [...convCounts.entries()].filter(([, n]) => n > 1).map(([cid]) => cid);
    if (dupConv.length) {
      violations.push(makeViolation('macro-convergeid-duplicate', `汇流组 convergeId 冲突：${dupConv.join('、')}`, {
        path: 'camera[].convergeId',
        nodeId: dupConv[0],
        repairHint: '自动组 convergeId 必须全局唯一；若原文已有同名 convergeId，注入需换用不冲突的确定性标识。',
      }));
    }

    stats.subtitles = Array.isArray(parsed.subtitles) ? parsed.subtitles.length : 0;
  }

  // 最终 lint 门禁（与 CLI lint 同一真源）。
  let lintErrors = [];
  try {
    lintErrors = lintMacro(text);
  } catch (e) {
    lintErrors = [`lint 异常：${e?.message || e}`];
  }
  stats.lintErrors = lintErrors.length;
  for (const err of lintErrors) {
    violations.push(makeViolation('macro-lint-error', String(err), {
      stage: 'post-lint',
      path: 'lint',
      repairHint: '修正对应动作/镜头字段取值，使产物通过 lintMacro；不得跳过 lint 门禁。',
    }));
  }

  // 轨迹校验（仅当调用方给出 steps 且声明 profile）。
  if (options.steps && options.profile) {
    violations.push(...validateMacroExitSteps(options.steps, options.profile));
  }
  stats.warningCount = violations.filter((v) => v.severity === 'warning').length;
  stats.errorCount = violations.filter((v) => v.severity === 'error').length;

  return {
    schema: MACRO_EXIT_CONTRACT_SCHEMA,
    profile: options.profile || null,
    ok: stats.errorCount === 0,
    violations,
    stats,
  };
}

/**
 * 共享文本出口后处理执行器：按 profile 唯一顺序执行全部确定性步骤 + 合同校验。
 *
 * 入口差异只通过显式适配器传入（不复制流程）：
 *  - anchorInject(text, anchorSource) → {text, injected, anchor, warnings?, unknownLabels?}（local 两类锚点回推）
 *  - wardrobeApply(text) → {output, changed, skipped, trace, detectedCount, warnings}（local/API 衣橱各自适配）
 *  - notes 数组（IR 侧 normalizeNotes）会传给 annotateMacroWithNids
 *
 * @param {string} inputText 序列化后 / 规则引擎产出的宏文本
 * @param {object} options
 * @param {string} options.profile MACRO_EXIT_PROFILES 的键
 * @returns {object} 出口结果（见 return）
 */
export function runMacroExitPostProcess(inputText, options = {}) {
  const profile = options.profile;
  const order = MACRO_EXIT_PROFILES[profile];
  if (!order) throw new Error(`runMacroExitPostProcess: 未知 profile「${profile}」`);

  let text = String(inputText ?? '');
  const steps = [];
  const warnings = { coverage: [], orphan: [], anchor: [], wardrobe: [], dialogue: [] };
  const notes = { dialogue: [], anchor: null };
  let anchorResult = null;
  let wardrobeRaw = null;
  let beforeWardrobe = null;
  let wardrobeReverted = false;
  let wardrobeAttempted = false;

  const record = (name, extra = {}) => {
    const step = { name, status: 'done', ...extra };
    steps.push(step);
    return step;
  };

  const contractOptions = { profile, steps, skipTurnCarry: profile === 'api-ir' };
  for (const name of order) {
    switch (name) {
      case 'normalize-scene-type': {
        const norm = normalizeMacroSceneType(text);
        text = norm.text;
        record(name, { changed: norm.changed, from: norm.from || null, to: norm.to || null });
        break;
      }
      case 'dialogue-carriers': {
        const r = normalizeLocalDialogueCarriers(text);
        text = r.text;
        notes.dialogue = Array.isArray(r.notes) ? r.notes : [];
        record(name, { added: r.added ?? 0, adjusted: r.adjusted ?? 0 });
        break;
      }
      case 'annotate-nids': {
        text = Array.isArray(options.notes)
          ? annotateMacroWithNids(text, options.notes)
          : annotateMacroWithNids(text);
        record(name);
        break;
      }
      case 'inject-group-copies': {
        text = injectGroupCopiesIntoMacro(text);
        record(name);
        break;
      }
      case 'camera-coverage': {
        const r = ensureCameraCoverageForAllActions(text);
        text = r.text;
        warnings.coverage = Array.isArray(r.warnings) ? r.warnings : [];
        record(name, { warningCount: warnings.coverage.length });
        break;
      }
      case 'orphan-lanes': {
        const r = normalizeOrphanLaneLines(text);
        text = r.text;
        warnings.orphan = Array.isArray(r.warnings) ? r.warnings : [];
        record(name, { warningCount: warnings.orphan.length });
        break;
      }
      case 'default-anchors': {
        text = applyDefaultAnchors(text).text;
        record(name);
        break;
      }
      case 'anchor-backfill': {
        if (typeof options.anchorInject !== 'function') {
          record(name, { status: 'skipped', reason: 'missing-anchor-adapter' });
          break;
        }
        anchorResult = options.anchorInject(text, options.anchorSource);
        text = anchorResult.text;
        warnings.anchor = Array.isArray(anchorResult.warnings) ? anchorResult.warnings : [];
        notes.anchor = {
          injected: anchorResult.injected || 0,
          anchor: anchorResult.anchor || null,
          unknownLabels: Array.isArray(anchorResult.unknownLabels) ? anchorResult.unknownLabels : [],
        };
        record(name, { injected: notes.anchor.injected, anchor: notes.anchor.anchor });
        break;
      }
      case 'auto-follow-walk-cuts': {
        text = autoFollowWalkCuts(text).text;
        record(name);
        break;
      }
      case 'retime-lane-durations': {
        text = retimeLaneDurations(text).text;
        record(name);
        break;
      }
      case 'extreme-wide-framing': {
        text = normalizeExtremeWideFraming(text).text;
        record(name);
        break;
      }
      case 'wardrobe': {
        if (typeof options.wardrobeApply !== 'function') {
          record(name, { status: 'skipped', reason: 'wardrobe-disabled' });
          break;
        }
        beforeWardrobe = text;
        wardrobeAttempted = true;
        try {
          const wr = options.wardrobeApply(text);
          text = wr.output;
          wardrobeRaw = wr;
          if (Array.isArray(wr.warnings)) warnings.wardrobe.push(...wr.warnings);
          record(name, { changed: (wr.changed || []).length });
        } catch (e) {
          text = beforeWardrobe;
          warnings.wardrobe.push(`衣橱自动选皮跳过：${e?.message || e}`);
          record(name, { status: 'reverted', reason: 'wardrobe-exception', error: String(e?.message || e) });
        }
        break;
      }
      case 'post-lint': {
        let errs = lintMacro(text);
        if (errs.length && wardrobeAttempted && wardrobeRaw && (wardrobeRaw.changed || []).length && beforeWardrobe !== null && text !== beforeWardrobe) {
          text = beforeWardrobe;
          warnings.wardrobe.push('衣橱写入后 lint 未通过，已回退到写入前宏文本');
          wardrobeReverted = true;
          const wStep = steps.find((s) => s.name === 'wardrobe');
          if (wStep) { wStep.status = 'reverted'; wStep.reason = 'post-lint-reverted'; }
          errs = lintMacro(text);
        }
        record(name, { ok: errs.length === 0, errorCount: errs.length });
        if (errs.length) {
          const contract = validateMacroExitContract(text, contractOptions);
          return finish({
            ok: false, failedStage: 'post-lint', text, lintErrors: errs, contract,
          });
        }
        break;
      }
      default:
        record(name, { status: 'skipped', reason: 'unknown-step' });
        break;
    }
  }

  const contract = validateMacroExitContract(text, contractOptions);
  const failedStep = steps.find((s) => s.status === 'failed');
  return finish({
    ok: contract.ok,
    failedStage: contract.ok ? null : (failedStep ? failedStep.name : (contract.violations.some((v) => v.stage === 'post-lint') ? 'post-lint' : 'contract')),
    text,
    lintErrors: contract.violations.filter((v) => v.code === 'macro-lint-error').map((v) => v.message),
    contract,
  });

  function finish(base) {
    return {
      schema: MACRO_EXIT_CONTRACT_SCHEMA,
      profile,
      ok: base.ok === true,
      failedStage: base.failedStage || null,
      text,
      lintErrors: base.lintErrors || [],
      violations: base.contract?.violations || [],
      contract: base.contract || null,
      steps,
      warnings,
      notes,
      anchor: notes.anchor,
      anchorResult,
      wardrobeRaw,
      wardrobeTrace: wardrobeRaw
        ? {
          changed: wardrobeRaw.changed || [],
          skipped: wardrobeRaw.skipped || [],
          decisions: wardrobeRaw.trace || [],
          detectedCount: wardrobeRaw.detectedCount ?? null,
        }
        : null,
      wardrobeReverted,
    };
  }
}