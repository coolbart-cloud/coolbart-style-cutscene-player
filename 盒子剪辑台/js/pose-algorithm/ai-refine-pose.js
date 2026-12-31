/**
 * AI三视图微调算法模块
 *
 * 功能：基于四视角截图（原/正/顶/侧，身体主轴垂直）调用API分析姿势差异，
 *      输出关节微调建议，应用分层锁定与人性化关节调整。
 *
 * 状态：现役算法，由 pose-studio.html 的 refineBtn 调用
 * 说明：在 api-analysis-测试中未完成.js 基础上重构，聚焦于增量微调而非全量识别。
 *
 * 依赖：
 *   - layered-lock.js（分层锁定、关节提取、姿势保护、关节应用）
 *   - 全局 captureFourViews 函数（四视角截图，由 pose-studio.html 提供）
 *   - 后端 API POST /api/refine-pose（LLM多模态分析）
 *
 * 核心约束（用户反复强调）：
 *   1. 三层相对角度：大臂/大腿→身体主轴，小臂→大臂，小腿→大腿
 *   2. 不混淆相对角度与地平线/镜头角度
 *   3. 调整顺序：先大臂/大腿，再左右小腿，再左右小臂
 *   4. 空间角度XYZ分别调整
 *   5. 人性化关节：姿势固定下关节符合人体运动学（服务于动态动作引擎）
 *   6. 不硬绑定：通用算法，适用于任何图片
 *   7. 左右肢体不混淆：8种颜色严格对应
 */

import {
  applyLayeredDelta,
  validatePoseProtection,
  extractCurrentJoints,
  applyJointsToPreview,
  JOINT_LOCK_CONFIG,
  LOCK_LEVELS,
} from './layered-lock.js?v=202612292140';

/**
 * 执行AI三视图微调完整流程
 *
 * @param {Object} context - 上下文对象，包含所有依赖
 * @param {Object} context.posePreview - 3D角色预览实例
 * @param {string} context.currentImageData - 原始上传图片base64
 * @param {Function} context.setStatus - 状态显示函数 (msg, type)
 * @param {HTMLElement} context.refinePanel - 微调面板DOM
 * @param {HTMLImageElement} context.refineOriginalImg - 原始图显示img
 * @param {HTMLImageElement} context.refineRenderImg - 渲染图显示img
 * @param {HTMLElement} context.fourViewPanel - 四视角面板DOM
 * @param {Function} context.captureFourViews - 四视角截图函数
 * @param {HTMLButtonElement} context.refineBtn - 触发按钮（用于恢复状态）
 * @returns {Promise<Object>} 微调结果 { success, adjustedJoints, rollbacks, confidence, analysis }
 */
export async function runAIRefinePose(context) {
  const {
    posePreview,
    currentImageData,
    setStatus,
    refinePanel,
    refineOriginalImg,
    refineRenderImg,
    fourViewPanel,
    captureFourViews,
    refineBtn,
    showFourViewPanel = false,  // 默认后台执行四视角截图，不弹出面板
  } = context;

  // 前置检查
  if (!posePreview || !posePreview.character) {
    setStatus('请先执行DWPose检测生成3D角色', 'error');
    return { success: false, error: 'no_3d_character' };
  }
  if (!currentImageData) {
    setStatus('请先上传动作图片', 'error');
    return { success: false, error: 'no_image' };
  }

  // 保存按钮原始状态
  const origBtnText = refineBtn ? refineBtn.textContent : '';
  if (refineBtn) {
    refineBtn.disabled = true;
    refineBtn.style.opacity = '0.6';
  }

  let result = { success: false };

  try {
    // ============================================================
    // 步骤1：自动执行四视角截图（原/正/顶/侧，身体主轴垂直）
    // ============================================================
    setStatus('AI微调：捕获四视角截图（后台执行）...', 'loading');
    if (refinePanel) refinePanel.classList.add('active');
    if (refineOriginalImg) refineOriginalImg.src = currentImageData;

    // 记录四视角面板原始状态（后台执行时不弹出面板）
    const fourViewOrigDisplay = fourViewPanel ? fourViewPanel.style.display : 'none';

    let fourShots;
    try {
      // 只有用户要求显示时才弹出面板；默认后台执行
      if (showFourViewPanel && fourViewPanel) {
        fourViewPanel.style.display = 'block';
      }
      fourShots = await captureFourViews();
      // 后台执行时，截图完成后恢复面板原始状态（captureFourViews内部可能会显示面板）
      if (!showFourViewPanel && fourViewPanel) {
        fourViewPanel.style.display = fourViewOrigDisplay;
      }
    } catch (e) {
      console.warn('[AI微调] 四视角截图失败，使用单图降级:', e.message);
      const renderShot = posePreview.capture();
      fourShots = {
        original: currentImageData,
        front: renderShot,
        top: renderShot,
        side: renderShot,
      };
      if (!showFourViewPanel && fourViewPanel) {
        fourViewPanel.style.display = fourViewOrigDisplay;
      }
    }

    // 只有显示面板时才更新面板图片；后台执行时只保存数据用于API
    if (showFourViewPanel) {
      if (refineRenderImg && fourShots.front) {
        refineRenderImg.src = fourShots.front;
      }
    }

    // ============================================================
    // 步骤2：提取当前关节角度（18个关节，弧度）
    // ============================================================
    setStatus('AI微调：提取当前关节角度...', 'loading');
    const currentJoints = extractCurrentJoints(posePreview);
    console.log('[AI微调] 当前关节数:', Object.keys(currentJoints).length);

    // ============================================================
    // 步骤3：调用后端API（LLM多模态分析4张图差异）
    // ============================================================
    setStatus('AI微调：调用API分析四视图差异...', 'loading');
    const apiResponse = await fetch('/api/refine-pose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originalImage: currentImageData,
        frontImage: fourShots.front,
        topImage: fourShots.top,
        sideImage: fourShots.side,
        currentJoints: currentJoints,
        lockConfig: {
          L0: '身体轴完全锁定',
          L1: '肩/胯半锁定(±15°)',
          L2: '四肢远端可调整',
        },
        refineConstraints: {
          threeLayerRelative: true,
          order: ['upperArms_thighs', 'leftShin_rightShin', 'leftForearm_rightForearm'],
          xyzSeparate: true,
          humanizeJoints: true,
          noHardBinding: true,
        },
      }),
    });

    if (!apiResponse.ok) {
      const errText = await apiResponse.text();
      throw new Error('API请求失败: ' + apiResponse.status + ' ' + errText.substring(0, 200));
    }

    const apiData = await apiResponse.json();
    console.log('[AI微调] API返回:', {
      refined: apiData.refined,
      confidence: apiData.confidence,
      analysis: apiData.analysis ? apiData.analysis.substring(0, 100) : null,
      elapsedSec: apiData.elapsedSec,
    });

    if (!apiData.suggestedJoints) {
      throw new Error('API未返回suggestedJoints');
    }

    // ============================================================
    // 步骤4：计算delta并应用分层锁定
    // ============================================================
    setStatus('AI微调：应用分层锁定（L0锁定/L1半锁/L2可调）...', 'loading');
    const { newJoints, applied, rollbacks } = applyLayeredDelta(
      currentJoints,
      apiData.deltas || apiData.suggestedJoints,
      {
        applyNeutral: true,
        neutralWeightScale: 1.0,
      }
    );

    console.log('[AI微调] 分层应用结果:', {
      rollbacks: rollbacks,
      L0调整数: Object.values(applied).filter(a => a.level === 'L0').length,
      L1调整数: Object.values(applied).filter(a => a.level === 'L1').length,
      L2调整数: Object.values(applied).filter(a => a.level === 'L2').length,
    });

    // ============================================================
    // 步骤5：姿势保护验证
    // ============================================================
    setStatus('AI微调：姿势保护验证（身体轴/大臂方向偏差检查）...', 'loading');
    const protection = validatePoseProtection(currentJoints, newJoints, {
      bodyAxisDeg: 5,
      limbDirDeg: 10,
    });

    if (!protection.passed) {
      console.warn('[AI微调] 姿势保护验证失败，违规项:', protection.violations);
      setStatus(
        'AI微调：姿势保护触发，部分调整被回滚（' + protection.violations.length + '项违规）',
        'warning'
      );
      for (const v of protection.violations) {
        if (newJoints[v.joint] && currentJoints[v.joint]) {
          newJoints[v.joint] = { ...currentJoints[v.joint] };
        }
      }
    } else {
      console.log('[AI微调] 姿势保护验证通过');
    }

    // ============================================================
    // 步骤5.5：应用API的关节人性化建议（humanizationNotes）
    // 姿势不变下的微弯优化，只对肘/膝应用，影响最小
    // ============================================================
    let humanizationApplied = 0;
    if (apiData.humanizationNotes && apiData.humanizationNotes.jointMicroBends) {
      const microBends = apiData.humanizationNotes.jointMicroBends;
      console.log('[AI微调] API关节人性化建议:', microBends);
      for (const [jointName, bend] of Object.entries(microBends)) {
        if (newJoints[jointName] && bend && typeof bend.x === 'number') {
          // 只应用x轴微弯（肘后弯/膝前弯），且不超过API建议值
          const currentX = newJoints[jointName].x;
          const targetX = bend.x;
          // 如果当前角度比建议更"直"，则向建议方向微弯（不超过建议值）
          if ((targetX < 0 && currentX > targetX) || (targetX > 0 && currentX < targetX)) {
            // 微弯幅度：建议值的50%，避免过度改变姿势
            const bendAmount = (targetX - currentX) * 0.5;
            newJoints[jointName].x = currentX + bendAmount;
            humanizationApplied++;
            console.log('[AI微调] 关节人性化:', jointName, 'x:', currentX.toFixed(3), '→', newJoints[jointName].x.toFixed(3));
          }
        }
      }
      // 应用后再次验证方向硬约束
      for (const [jointName, constraint] of Object.entries({
        leftForearm: { x: { max: 0 } },
        rightForearm: { x: { max: 0 } },
        leftShin: { x: { min: 0 } },
        rightShin: { x: { min: 0 } },
      })) {
        if (newJoints[jointName]) {
          const c = constraint.x;
          if (c.max != null && newJoints[jointName].x > c.max) newJoints[jointName].x = c.max;
          if (c.min != null && newJoints[jointName].x < c.min) newJoints[jointName].x = c.min;
        }
      }
    }

    // ============================================================
    // 步骤6：应用关节角度到3D预览
    // ============================================================
    setStatus('AI微调：应用调整到3D角色...', 'loading');
    applyJointsToPreview(posePreview, newJoints);

    // 更新_poseJoints防止被覆盖
    if (posePreview.character && posePreview.character._poseJoints) {
      for (const jointName of Object.keys(newJoints)) {
        const pivotName = jointName + 'Pivot';
        if (posePreview.character._poseJoints[pivotName]) {
          posePreview.character._poseJoints[pivotName] = { ...newJoints[jointName] };
        }
      }
    }

    await new Promise(r => setTimeout(r, 500));
    const afterShot = posePreview.capture();
    if (refineRenderImg) refineRenderImg.src = afterShot;

    // ============================================================
    // 步骤7：统计调整摘要并返回结果
    // ============================================================
    const adjustedJoints = Object.entries(applied)
      .filter(
        ([_, a]) =>
          Math.abs(a.delta.x) > 0.001 ||
          Math.abs(a.delta.y) > 0.001 ||
          Math.abs(a.delta.z) > 0.001
      )
      .map(([name, a]) => name + '(' + a.level + ')');

    const confidence = apiData.confidence || 0;
    const analysis = apiData.analysis || '';

    setStatus(
      `AI微调完成 ✓ 置信度${(confidence * 100).toFixed(0)}%，调整${adjustedJoints.length}个关节，回滚${rollbacks.length}个，人性化${humanizationApplied}个`,
      'success'
    );
    console.log('[AI微调] 完成。调整关节:', adjustedJoints.join(', '), '人性化:', humanizationApplied);
    if (analysis) console.log('[AI微调] API分析:', analysis);

    result = {
      success: true,
      adjustedJoints,
      rollbacks,
      humanizationApplied,
      confidence,
      analysis,
      newJoints,
      protectionPassed: protection.passed,
      protectionViolations: protection.violations || [],
    };
  } catch (error) {
    console.error('[AI微调] 失败:', error);
    setStatus('AI微调失败: ' + error.message, 'error');
    result = { success: false, error: error.message };
  } finally {
    if (refineBtn) {
      refineBtn.disabled = false;
      refineBtn.style.opacity = '1';
      refineBtn.textContent = origBtnText;
    }
  }

  return result;
}

/**
 * 获取模块版本信息
 */
export function getAIRefineVersion() {
  return {
    name: 'ai-refine-pose',
    version: '1.0.0',
    description: 'AI三视图增量微调算法（四视角截图+分层锁定+人性化关节）',
    dependencies: ['layered-lock.js'],
    backendAPI: '/api/refine-pose',
    constraints: {
      threeLayerRelative: true,
      humanizeJoints: true,
      noHardBinding: true,
      xyzSeparate: true,
    },
  };
}

export { JOINT_LOCK_CONFIG, LOCK_LEVELS };
