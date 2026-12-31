/**
 * W11 WP08-C2：当前工程宏文本重应用的 Node/CLI 适配层。
 *
 * 与“外部宏导入”区分：本命令用一份可能被手工编辑过的宏文本重建时间线，
 * 但保留当前工程 sidecar 中的 playback / W9 / W10 / 字幕等调度数据。
 * 真正的合并规则只在 CutPlayer + project-document 内核中，CLI 不复制 id/指纹匹配。
 */

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
  MACRO_PLAYBACK_APPLICATION_SCHEMA,
  MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
} from '../js/macro-playback-application.mjs?v=202612292140';
import { runMacroPlaybackPipeline } from '../js/macro-playback-pipeline-service.mjs?v=202612292140';

export const MACRO_REAPPLY_SCHEMA = 'voxel.cli-w11-macro-reapply/v1';
export const MACRO_REAPPLY_CLI_SCHEMA = 'voxel.cli-w11-macro-reapply-result/v1';

function okResult(data = {}, human = '') {
  const result = {
    ok: true,
    schema: MACRO_REAPPLY_CLI_SCHEMA,
    command: 'project.reapply-macro',
    ...data,
  };
  return {
    code: 0,
    result,
    stdout: JSON.stringify(result, null, 2),
    human,
  };
}

function errorResult(code, message, details = {}, exitCode = 1) {
  const result = {
    ok: false,
    schema: MACRO_REAPPLY_CLI_SCHEMA,
    command: 'project.reapply-macro',
    applied: false,
    error: { code, message, ...details },
  };
  return {
    code: exitCode,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${code}: ${message}`,
  };
}

/**
 * 在已打开 host 上执行宏重应用。供 project serve 长会话复用。
 * 不负责导出文本/落盘；调用方决定 adoptSameHostExport 或 save。
 */
export function reapplyMacroForHost(host, macroText, options = {}) {
  if (!host || typeof host.applyMacroTextPreservingScheduling !== 'function') {
    return { ok: false, code: 'HOST_MACRO_REAPPLY_UNAVAILABLE' };
  }
  if (typeof macroText !== 'string' || !macroText.trim()) {
    return { ok: false, code: 'MACRO_TEXT_REQUIRED' };
  }
  const mergeStrategy = ['report-only', 'ours', 'theirs', 'drop-sidecar'].includes(options.mergeStrategy)
    ? options.mergeStrategy
    : (options.onConflict === 'drop-sidecar' ? 'drop-sidecar' : 'report-only');
  const onConflict = mergeStrategy === 'drop-sidecar' ? 'drop-sidecar' : 'report-only';

  try {
    const applied = host.applyMacroTextPreservingScheduling(macroText, { onConflict, mergeStrategy });
    const merge = applied.sidecarMerge || {};
    const playback = applied.playbackMerge || {};
    const conflicts = Array.isArray(merge.conflicts) ? merge.conflicts : [];
    const base = {
      ok: true,
      applied: true,
      schema: MACRO_REAPPLY_SCHEMA,
      onConflict: merge.onConflict || onConflict,
      mergeStrategy: merge.mergeStrategy || mergeStrategy,
      mergeSchema: merge.mergeStrategy ? 'voxel.macro-three-way-merge/v1' : null,
      conflictCount: merge.conflictCount || conflicts.length,
      conflicts,
      fieldResolutions: Array.isArray(merge.fieldResolutions) ? merge.fieldResolutions : [],
      droppedSidecarNodeIds: merge.droppedSidecarNodeIds || [],
      macroWarnings: applied.macroWarnings || [],
      playback: {
        matchedNodes: playback.matchedNodes || 0,
        matchedNodesById: playback.matchedNodesById || 0,
        matchedNodesByFingerprint: playback.matchedNodesByFingerprint || 0,
        missingNodeIds: playback.missingNodeIds || [],
        missingNodeFingerprints: playback.missingNodeFingerprints || [],
      },
      sidecar: {
        matchedNodes: merge.matchedNodes || 0,
        w10EdgesMatched: merge.w10EdgesMatched || 0,
        w10BridgesMatched: merge.w10BridgesMatched || 0,
        w9Timing: merge.w9Timing || null,
        warnings: merge.warnings || [],
        onConflict: merge.onConflict || onConflict,
        mergeStrategy: merge.mergeStrategy || mergeStrategy,
        conflictCount: merge.conflictCount || conflicts.length,
        conflicts,
        fieldResolutions: Array.isArray(merge.fieldResolutions) ? merge.fieldResolutions : [],
        droppedSidecarNodeIds: merge.droppedSidecarNodeIds || [],
      },
    };

    const pipelineMode = options.pipeline === true || options.autoPipeline === true;
    if (pipelineMode) {
      // WP14-B：CLI / serve 与浏览器真实入口共用同一阶段桥接内核；
      // pipeline 模式取代旧 autoTiming 单阶段开关，避免同一请求把 timing 重复应用两次。
      const pipeline = runMacroPlaybackPipeline(host, {
        text: macroText,
        convergeId: options.converge ?? options.group ?? null,
        group: options.group,
        cues: options.cues,
        speakerMap: options.speakerMap,
        roleTracks: options.roleTracks,
        roleLanes: options.roleLanes,
        memberIds: options.memberIds,
        moverId: options.moverId,
        targetId: options.targetId,
        autoMoverFromMemberOrder: options.autoMoverFromMemberOrder === true,
        autoDialogueScopes: options.autoDialogueScopes,
        usePlaybackPolicies: options.usePlaybackPolicies !== false,
        bindings: options.bindings,
        binding: options.binding,
        overrides: options.overrides,
        lockedNodeIds: options.lockedNodeIds,
        allowOverwriteManual: options.allowOverwriteManual === true,
        allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
        batchIdempotencyKey: options.batchIdempotencyKey,
        atomic: options.atomic !== false,
        confirm: options.confirm === true || options.allowConfirmation === true,
        w10RepairGate: options.w10RepairGate === true,
        allowW10Repair: options.repairW10 === true || options.allowW10Repair === true,
        w10Policies: options.w10Policies,
        w10Repair: typeof options.w10Repair === 'function' ? options.w10Repair : undefined,
        stages: options.stages,
        derivedRuntime: options.derivedRuntime === true,
      });
      base.pipeline = pipeline;
      base.durationLedger = pipeline.durationLedger || null;
      base.durationLedgerSummary = pipeline.durationLedgerSummary || null;
      if (!pipeline.ok) {
        return {
          ...base,
          ok: false,
          code: pipeline.code || 'MACRO_PIPELINE_FAILED',
          message: pipeline.statusText || '宏重应用后的全阶段流水线失败',
          macroReapply: base,
          pipeline,
          durationLedger: base.durationLedger,
          durationLedgerSummary: base.durationLedgerSummary,
        };
      }
      return base;
    }

    if (options.autoTiming === true) {
      const plan = buildMacroPlaybackAutoPlan(host, {
        convergeId: options.converge ?? options.group ?? null,
        usePlaybackPolicies: options.usePlaybackPolicies !== false,
        cues: options.cues,
        speakerMap: options.speakerMap,
        binding: options.binding,
        bindings: options.bindings,
        overrides: options.overrides,
      });
      const autoTiming = {
        schema: MACRO_PLAYBACK_APPLICATION_SCHEMA,
        planSchema: MACRO_PLAYBACK_APPLICATION_PLAN_SCHEMA,
        plan,
        planned: true,
        applied: false,
      };
      if (options.autoTimingApply === true) {
        const application = applyMacroPlaybackAutoPlan(host, plan, {
          allowRipple: options.allowRipple === true,
          allowConfirmation: options.allowConfirmation === true,
          allowOverwriteManual: options.allowOverwriteManual === true,
          allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
          selectedKeys: options.selectedKeys,
          batchIdempotencyKey: options.batchIdempotencyKey,
        });
        autoTiming.application = application;
        autoTiming.applied = application.ok && application.applied === true;
        if (!application.ok) {
          return {
            ...base,
            ok: false,
            code: application.code || 'AUTO_TIMING_APPLY_FAILED',
            message: application.message || '宏重应用后的自动时长应用失败',
            macroReapply: base,
            autoTiming,
          };
        }
      }
      base.autoTiming = autoTiming;
    }

    return base;
  } catch (error) {
    return {
      ok: false,
      code: error.code || 'MACRO_REAPPLY_FAILED',
      message: error.message || String(error),
    };
  }
}

/**
 * 一次性 CLI 命令：导入工程 → 用外部宏文本（或缺省使用工程内宏）重建并合并 → 导出新文档。
 * 不直接写文件；由 cli.mjs 根据 -o / --in-place 决定落盘。
 */
export function reapplyMacroCommand(projectText, macroText = null, options = {}) {
  let player;
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      return errorResult(
        imported.imported?.code || 'PROJECT_IMPORT_FAILED',
        imported.imported?.error || '工程导入失败',
        { importResult: imported.imported },
      );
    }
    player = imported.player;
  } catch (error) {
    return errorResult(error.code || 'PROJECT_IMPORT_FAILED', error.message, {
      importResult: error.importResult || null,
    });
  }

  let effectiveMacro = macroText;
  if (effectiveMacro == null) {
    try {
      effectiveMacro = player.exportMacroLanguage();
    } catch (error) {
      return errorResult('MACRO_EXPORT_FAILED', error.message);
    }
  }

  const applied = reapplyMacroForHost(player, effectiveMacro, {
    onConflict: options.onConflict,
    mergeStrategy: options.mergeStrategy,
    pipeline: options.pipeline === true || options.autoPipeline === true,
    atomic: options.atomic,
    confirm: options.confirm === true || options.allowConfirmation === true,
    repairW10: options.repairW10 === true,
    w10RepairGate: options.w10RepairGate === true,
    w10Policies: options.w10Policies,
    stages: options.stages,
    autoTiming: options.autoTiming === true,
    autoTimingApply: options.autoTimingApply === true,
    allowConfirmation: options.allowConfirmation === true,
    allowRipple: options.allowRipple === true,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
    converge: options.converge,
    group: options.group,
    usePlaybackPolicies: options.usePlaybackPolicies,
    cues: options.cues,
    speakerMap: options.speakerMap,
    roleTracks: options.roleTracks,
    roleLanes: options.roleLanes,
    memberIds: options.memberIds,
    moverId: options.moverId,
    targetId: options.targetId,
    autoMoverFromMemberOrder: options.autoMoverFromMemberOrder === true,
    lockedNodeIds: options.lockedNodeIds,
    binding: options.binding,
    bindings: options.bindings,
    overrides: options.overrides,
    selectedKeys: options.selectedKeys,
    batchIdempotencyKey: options.batchIdempotencyKey,
  });
  if (!applied.ok) {
    return errorResult(applied.code, applied.message || applied.code, { detail: applied });
  }

  let documentText;
  try {
    const documentObject = player.exportProjectDocument({ name: options.projectName });
    documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  } catch (error) {
    return errorResult('PROJECT_EXPORT_FAILED', error.message, { applied });
  }

  // 与 combat align 相同的写后重导入门：导出的工程必须能被同一 host 内核再次打开。
  try {
    const verify = createHeadlessCutPlayer(documentText);
    if (!verify.imported?.ok) {
      return errorResult('APPLIED_DOCUMENT_REIMPORT_FAILED', verify.imported?.error || '导出工程无法重新导入', {
        applied,
      });
    }
  } catch (error) {
    return errorResult('APPLIED_DOCUMENT_VERIFY_THREW', error.message, { applied });
  }

  return okResult({ ...applied, documentText }, `macro reapplied; playback matched ${applied.playback.matchedNodes}`);
}

export function macroReapplyCommandHelp() {
  return [
    '用法：',
    '  node cli.mjs project reapply-macro <project.voxel.json> [edited.macro|-]',
    '      [-o <out.voxel.json> | --in-place] [--json]',
    '      [--on-conflict report-only|ours|theirs|drop-sidecar] [--merge-strategy report-only|ours|theirs|drop-sidecar]',
    '      [--auto-timing] [--auto-timing-apply --confirm] [--allow-ripple] [--group <convergeId>]',
    '      [--pipeline [--confirm] [--repair-w10] [--no-atomic] [--derived-runtime]]',
    '      [--stages timing,coverage,schedule,w10-refresh]',
    '      [--mover <trackId/角色>] [--target <trackId/角色>] [--no-auto-dialogue-scopes]',
    '      [--srt <file.srt>] [--cues <json|file>] [--speaker-map <json|file>]',
    '      [--role-tracks <json|file>] [--role-lanes <json|file>]',
    '',
    '说明：用当前工程宏（或 edited.macro）重建时间线，并按稳定 id/指纹恢复 playback、',
    'W9/W10 等 sidecar。未提供宏文件时使用工程内 macroText，可用于跨解析版本归一化重导入。',
    '默认不覆盖输入文件；未给 -o 或 --in-place 时不写盘。',
    '',
    '冲突策略：宏时序（time/duration）相对 sidecar 记录发生漂移、且节点附着 playback/',
    'W9/W10 数据时进入 conflicts[] 并记录 base/ours/theirs 字段快照：report-only 保持宏侧时序并报告；',
    'ours 以宏重应用前的人工时序为准回写冲突字段；theirs 明确采用新宏时序；drop-sidecar 跳过冲突',
    '节点调度字段恢复（不自动删除 W10 edge/bake，派生修复仍需显式 repair-derived）。',
    '仅人工改动时序、而新宏未改该字段时，三方合并自动保留人工值（fieldResolutions[] 记录 auto-merge）。',
    '',
    '--auto-timing 在宏重建后附带 WP11 自动时长计划；再加 --auto-timing-apply 与 --confirm 才写入，',
    '有 ripple 候选时仍需 --allow-ripple，不因“自动”绕过确认屏障。',
    '',
    '--pipeline 在宏重建后走与浏览器「应用文本」相同的全阶段流水线（timing → coverage →',
    'schedule → w10-refresh），默认启用 atomic（失败整组回滚）；遇到确认门默认停住并返回',
    'needsConfirm=true，加 --confirm 才继续；--repair-w10 显式授权 W10 派生修复，否则 W10 只报告；',
    '--no-atomic 可关闭流水线整组回滚。--pipeline 已包含 timing 阶段，不再叠加 --auto-timing。',
    '--derived-runtime 在流水线结束后追加 WP14-C 派生失效复诊/补算（写回最终时间线后重烘焙 stale W10）；未确认的确认门不会被它绕过。',
    '外部输入面（WP14-F）：--srt 读外部 SRT 并解析为 cues；--cues/--speaker-map/--role-tracks/--role-lanes',
    '可传 JSON 文件路径或内联 JSON。多 converge 组时必须显式 --group，否则 coverage/schedule 会明确 blocked 不猜测。',
  ].join('\n');
}
