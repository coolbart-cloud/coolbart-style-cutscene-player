/**
 * W8-7b-seq：多时间窗调度批次事务。
 *
 * 同窗口多 mover 已由 TimelineTransaction 的 report.walkPlans[] 处理；本模块处理
 * sequence 配方的多个时间窗：每个步骤可以有独立 report/targetKey/mutation，但全部
 * 步骤共享同一份 before/after 快照、一次失败整批回滚和一条 ScheduleHistory 记录。
 *
 * 注意：调用方负责按当前宿主状态生成每一步 report。若前一步 ripple 可能移动后续窗口，
 * 应传 resolveReport({ host, completed }) 在该步执行前重算，不能复用过期静态报告。
 */

import { TimelineTransaction } from './timeline-transaction.mjs?v=202612292140';

export const SCHEDULE_BATCH_TRANSACTION_SCHEMA = 'voxel.schedule-batch-transaction/v1';

function cloneSafe(value) {
  try {
    return structuredClone(value);
  } catch {
    return { unserializable: true };
  }
}

function isMutationOnlyStep(step = {}) {
  return step.kind === 'mutation' || step.mutationOnly === true;
}

function hasStableStepIdentity(step = {}) {
  if (step.stepKey || step.idempotencyKey) return true;
  if (step.targetKey || step.targetCutId) return true;
  if (step.targetKeys && Object.keys(step.targetKeys).length) return true;
  if (step.targetCutIds && Object.keys(step.targetCutIds).length) return true;
  const report = step.report;
  if (report && (report.targetKey || report.targetCutId || report.convergeId)) return true;
  if (Array.isArray(report?.walkPlans)
    && report.walkPlans.some(plan => plan.targetKey || plan.targetCutId)) return true;
  if (report?.walkPlan && (report.walkPlan.targetKey || report.walkPlan.targetCutId)) return true;
  return false;
}

export function validateScheduleBatchSteps(steps, options = {}) {
  const requireStableKeys = options.requireStableKeys !== false;
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, code: 'sequence-steps-required' };
  }
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step || typeof step !== 'object') {
      return { ok: false, code: 'sequence-step-invalid', stepIndex: index };
    }
    const mutationOnly = isMutationOnlyStep(step);
    const hasReport = step.report || typeof step.resolveReport === 'function';
    if (mutationOnly) {
      // 纯生成步骤（如序列里的普通对切配方）没有 W8 走位报告，
      // 但必须显式提供 mutate，避免空步骤被当成已提交。
      if (typeof step.mutate !== 'function') {
        return { ok: false, code: 'sequence-mutate-required', stepIndex: index };
      }
    } else if (!hasReport) {
      return { ok: false, code: 'sequence-report-required', stepIndex: index };
    }
    if (requireStableKeys && !hasStableStepIdentity(step)) {
      return { ok: false, code: 'sequence-step-key-required', stepIndex: index };
    }
  }
  return { ok: true };
}

/**
 * 在一个外层快照内顺序执行多个时间窗步骤。
 *
 * @returns 成功：{ ok:true, transaction, receipt }
 *          失败：{ ok:false, transaction:null, ...error, failedStep }
 */
export function applyScheduleBatch(host, rawSteps, options = {}) {
  const validation = validateScheduleBatchSteps(rawSteps, options);
  if (!validation.ok) {
    return { ok: false, schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA, status: 'rejected', ...validation };
  }

  const steps = rawSteps.map((step, index) => ({ ...step, stepIndex: Number.isInteger(step.stepIndex) ? step.stepIndex : index }));
  const snapshotTx = new TimelineTransaction(host);
  const snapshotBefore = snapshotTx._capture();
  const childTransactions = [];
  const stepReceipts = [];
  const mutationResults = [];
  const walkResults = [];

  const restoreBefore = () => {
    snapshotTx._restore(snapshotBefore);
    return snapshotTx._invalidate();
  };

  for (const step of steps) {
    if (isMutationOnlyStep(step)) {
      let mutationResult;
      try {
        mutationResult = step.mutate({
          host,
          batchIndex: step.stepIndex,
          batchStep: step,
          stepKey: step.stepKey || step.targetKey || null,
        });
      } catch (error) {
        const cleared = restoreBefore();
        return {
          ok: false,
          schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
          status: 'rolled-back',
          code: 'sequence-mutation-failed',
          stage: 'external-mutation',
          failedStep: step.stepIndex,
          error: String(error && error.message || error),
          restored: true,
          cleared,
        };
      }
      const mutationReceipt = {
        ok: true,
        schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
        status: 'committed',
        kind: 'mutation',
        sequenceStepIndex: step.stepIndex,
        stepKey: step.stepKey || step.targetKey || null,
        convergeId: step.convergeId || null,
        mutationResult: mutationResult === undefined ? null : cloneSafe(mutationResult),
      };
      stepReceipts.push(mutationReceipt);
      mutationResults.push(mutationResult);
      continue;
    }

    let report = step.report;
    if (typeof step.resolveReport === 'function') {
      try {
        report = step.resolveReport({
          host,
          stepIndex: step.stepIndex,
          completed: stepReceipts,
        });
      } catch (error) {
        const cleared = restoreBefore();
        return {
          ok: false,
          schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
          status: 'rolled-back',
          code: 'sequence-report-resolve-failed',
          failedStep: step.stepIndex,
          error: String(error && error.message || error),
          restored: true,
          cleared,
        };
      }
    }

    const tx = new TimelineTransaction(host);
    const txOptions = {
      allowRipple: step.allowRipple ?? options.allowRipple ?? false,
      targetKey: step.targetKey,
      targetCutId: step.targetCutId,
      targetKeys: step.targetKeys,
      targetCutIds: step.targetCutIds,
      faultInject: step.faultInject,
    };

    if (typeof step.mutate === 'function') {
      txOptions.mutate = (mutationContext) => step.mutate({
        ...mutationContext,
        batchIndex: step.stepIndex,
        batchStep: step,
      });
    }

    const receipt = tx.apply(report, txOptions);
    if (!receipt || receipt.ok !== true) {
      // 子事务会恢复到该步开始前；外层再恢复到整个批次开始前，撤销前序步骤。
      const cleared = restoreBefore();
      return {
        ok: false,
        schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
        status: 'rolled-back',
        code: receipt?.code || 'sequence-step-failed',
        stage: receipt?.stage || null,
        failedStep: step.stepIndex,
        failedReceipt: cloneSafe(receipt),
        restored: true,
        cleared,
      };
    }

    childTransactions.push(tx);
    const annotated = { ...receipt, sequenceStepIndex: step.stepIndex };
    stepReceipts.push(annotated);
    if (receipt.mutationResult !== undefined) mutationResults.push(receipt.mutationResult);
    if (Array.isArray(receipt.walks)) walkResults.push(...receipt.walks);
  }

  const snapshotAfter = snapshotTx._capture();
  const aggregateConvergeIds = [...new Set(stepReceipts.map(item => item.convergeId).filter(Boolean))];
  const receipt = {
    ok: true,
    schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
    status: 'committed',
    batchKind: 'sequence-multi-window',
    stepCount: steps.length,
    convergeIds: aggregateConvergeIds,
    convergeId: aggregateConvergeIds.length === 1 ? aggregateConvergeIds[0] : null,
    steps: stepReceipts.map(item => cloneSafe(item)),
    walks: walkResults.map(item => cloneSafe(item)),
    walkCount: walkResults.length,
    mutationResults: mutationResults.map(item => cloneSafe(item)),
    verification: {
      ok: true,
      stepCount: stepReceipts.length,
      scheduleStepCount: stepReceipts.filter(item => item.kind !== 'mutation').length,
      mutationStepCount: stepReceipts.filter(item => item.kind === 'mutation').length,
      walkCount: walkResults.length,
      moverCount: new Set(walkResults.map(item => item.moverId)).size,
    },
    undoable: true,
  };

  const batchTransaction = {
    schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
    status: 'committed',
    kind: 'sequence-batch',
    snapshotBefore,
    snapshotAfter,
    childTransactions,
    receipt,
    undo() {
      if (this.status !== 'committed' || !this.snapshotBefore) {
        return { ok: false, schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA, status: this.status, code: 'no-undo-snapshot' };
      }
      snapshotTx._restore(this.snapshotBefore);
      const cleared = snapshotTx._invalidate();
      this.status = 'undone';
      return {
        ok: true,
        schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
        status: 'undone',
        batchKind: 'sequence-multi-window',
        stepCount: steps.length,
        cleared,
      };
    },
    redo() {
      if (this.status !== 'undone' || !this.snapshotAfter) {
        return { ok: false, schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA, status: this.status, code: 'no-redo-snapshot' };
      }
      snapshotTx._restore(this.snapshotAfter);
      const cleared = snapshotTx._invalidate();
      this.status = 'committed';
      return {
        ok: true,
        schema: SCHEDULE_BATCH_TRANSACTION_SCHEMA,
        status: 'committed',
        batchKind: 'sequence-multi-window',
        stepCount: steps.length,
        cleared,
      };
    },
  };

  return { ok: true, transaction: batchTransaction, receipt };
}

export default {
  SCHEDULE_BATCH_TRANSACTION_SCHEMA,
  validateScheduleBatchSteps,
  applyScheduleBatch,
};
