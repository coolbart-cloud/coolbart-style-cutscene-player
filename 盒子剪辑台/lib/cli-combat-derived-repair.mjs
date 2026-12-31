/**
 * W11 WP08-C3e：W10 派生修复的 Node/CLI 执行适配层。
 *
 * 计划纯函数在 js/w10-derived-repair-plan.mjs；本模块只负责按计划调用既有
 * bake/clear host 事务、导出校验和 CLI 结果封装。禁止在这里重新实现烘焙、
 * 指纹、历史栈或 W10 delta。
 *
 * 多 edge 顺序执行不是原子批事务：每条 rebake/clear 都是独立可撤销 W10 命令。
 * 一次性 CLI 仅在全部成功且有变更时返回 documentText；失败时不写输出文件。
 * project serve 长会话中已成功的前序命令保留在 host/历史栈内，可逐条 undo。
 */

import { createHeadlessCutPlayer } from './headless-cut-player.mjs?v=202612292140';
import {
  repairW10DerivedArtifactsForHost,
  W10_DERIVED_REPAIR_SCHEMA,
  W10_DERIVED_REPAIR_PLAN_SCHEMA,
  W10_REPAIR_ACTION,
} from '../js/w10-derived-repair-service.mjs?v=202612292140';

export const W10_DERIVED_REPAIR_CLI_SCHEMA = 'voxel.cli-w11-derived-repair-result/v1';

function failureResult(code, message, extra = {}) {
  return {
    ok: false,
    applied: false,
    changed: false,
    schema: W10_DERIVED_REPAIR_SCHEMA,
    action: 'repairDerived',
    code,
    message,
    ...extra,
  };
}

function cliError(hostResult) {
  const result = {
    ok: false,
    schema: W10_DERIVED_REPAIR_CLI_SCHEMA,
    command: 'combat.repair-derived',
    applied: hostResult.applied === true,
    changed: hostResult.changed === true,
    partial: hostResult.partial === true,
    error: {
      code: hostResult.code,
      message: hostResult.message,
      ...(hostResult.failedEdgeId ? { edgeId: hostResult.failedEdgeId } : {}),
      ...(hostResult.failedAction ? { action: hostResult.failedAction } : {}),
      ...(hostResult.conflicts ? { conflicts: hostResult.conflicts } : {}),
    },
    plan: hostResult.plan || null,
    results: hostResult.results || [],
  };
  return {
    code: 1,
    result,
    stdout: JSON.stringify(result, null, 2),
    human: `${hostResult.code}: ${hostResult.message}`,
  };
}

/** 一次性 CLI：导入 → 修复 → 导出 → 重新导入校验。 */
export function repairW10DerivedArtifactsCommand(projectText, options = {}) {
  let player;
  try {
    const imported = createHeadlessCutPlayer(projectText);
    if (!imported.imported?.ok) {
      const code = imported.imported?.code || 'PROJECT_IMPORT_FAILED';
      return cliError(failureResult(code, imported.imported?.error || '工程导入失败'));
    }
    player = imported.player;
  } catch (error) {
    return cliError(failureResult(error.code || 'PROJECT_IMPORT_FAILED', error.message));
  }

  const repair = repairW10DerivedArtifactsForHost(player, options);
  if (!repair.ok) return cliError(repair);

  if (options.dryRun === true || !repair.changed) {
    const result = {
      ok: true,
      schema: W10_DERIVED_REPAIR_CLI_SCHEMA,
      command: 'combat.repair-derived',
      applied: false,
      changed: false,
      dryRun: options.dryRun === true,
      repairSummary: repair.repairSummary || { requested: 0, executed: 0, rebake: 0, clear: 0 },
      plan: repair.plan,
      after: repair.after,
    };
    return {
      code: 0,
      result,
      stdout: JSON.stringify(result, null, 2),
      human: options.dryRun ? 'repair-derived dry-run ok' : 'no actionable W10 derived artifacts',
    };
  }

  let documentText;
  try {
    const documentObject = player.exportProjectDocument({ name: options.projectName });
    documentText = `${JSON.stringify(documentObject, null, 2)}\n`;
  } catch (error) {
    return cliError(failureResult('PROJECT_EXPORT_FAILED', error.message));
  }

  try {
    const verify = createHeadlessCutPlayer(documentText);
    if (!verify.imported?.ok) {
      return cliError(failureResult(
        'APPLIED_DOCUMENT_REIMPORT_FAILED',
        verify.imported?.error || '导出工程无法重新导入',
      ));
    }
  } catch (error) {
    return cliError(failureResult('APPLIED_DOCUMENT_VERIFY_THREW', error.message));
  }

  const result = {
    ok: true,
    schema: W10_DERIVED_REPAIR_CLI_SCHEMA,
    command: 'combat.repair-derived',
    applied: true,
    changed: true,
    repairSummary: repair.repairSummary,
    results: repair.results,
    plan: repair.plan,
    after: repair.after,
    documentText,
  };

  return {
    code: 0,
    result,
    stdout: JSON.stringify((({ documentText, ...rest }) => rest)(result), null, 2),
    human: `repair-derived applied ${repair.repairSummary.executed} W10 command(s)`,
  };
}

export function derivedRepairHelp() {
  return [
    '派生修复（显式策略；默认只出计划，不修改工程）：',
    '  node cli.mjs combat repair-derived <project> --dry-run [--edge <id>] [--json]',
    '  node cli.mjs combat repair-derived <project> \\',
    '      --rebake-stale [--clear-invalid] [--clear-missing-endpoints] \\',
    '      [--edge <id>] [--sample-hz 24] [-o out.json|--in-place] [--json]',
    '',
    '说明：',
    '  --rebake-stale             对端点仍存在但指纹过期/缺失版本的 bake 重新采样；',
    '  --clear-invalid            清除结构损坏、无法归一化的 bake；',
    '  --clear-missing-endpoints  清除攻防端点已缺失的旧 bake；',
    '  --edge <id1,id2>          只处理指定 edge，多个 id 用逗号分隔。',
    '每条修复都是独立 W10 bake/clear 事务，可通过 combat undo 逐条撤销；不是跨 edge 原子批事务。',
  ].join('\n');
}

export {
  repairW10DerivedArtifactsForHost,
  W10_DERIVED_REPAIR_SCHEMA,
  W10_DERIVED_REPAIR_PLAN_SCHEMA,
  W10_REPAIR_ACTION,
};
