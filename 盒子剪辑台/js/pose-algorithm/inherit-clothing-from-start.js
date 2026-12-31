/**
 * inherit-clothing-from-start.js
 * 尾帧继承首帧衣服颜色
 *
 * 用途：当"服饰统一"勾选后，将首帧识别到的衣服颜色应用到尾帧3D角色。
 * 接续点：尾帧AI三视图微调完成后调用（或DWPose+衣服识别完成后）。
 * 不干涉：尾帧自身的独立衣服识别（DWPose后自动触发）保持原样。
 *
 * 调用方式：
 *   import { inheritClothingFromStart } from './inherit-clothing-from-start.js?v=202612292140';
 *   inheritClothingFromStart();
 */

export function inheritClothingFromStart(retries = 3) {
  // 服饰统一未勾选则不执行
  if (!window.__clothingUnified) {
    console.log('[服饰统一] 未勾选，跳过尾帧继承首帧衣服');
    return false;
  }

  // 首帧衣服数据还没识别完，延迟重试
  if (!window.__clothingStart) {
    if (retries > 0) {
      console.warn('[服饰统一] 首帧衣服数据尚未就绪，500ms后重试（剩余', retries, '次）');
      setTimeout(() => inheritClothingFromStart(retries - 1), 500);
      return 'pending';
    }
    console.warn('[服饰统一] 首帧衣服数据未就绪，已达最大重试次数，跳过尾帧继承');
    return false;
  }

  // 尾帧3D角色不存在
  const endPP = window._posePreviewEnd;
  if (!endPP || !endPP.setClothing) {
    console.warn('[服饰统一] 尾帧posePreviewEnd无setClothing方法，跳过');
    return false;
  }

  // 应用首帧衣服到尾帧
  try {
    endPP.setClothing(window.__clothingStart);
    console.log('[服饰统一] 尾帧已继承首帧衣服:', Object.keys(window.__clothingStart).join(','));
    return true;
  } catch (e) {
    console.error('[服饰统一] 尾帧继承首帧衣服失败:', e.message);
    return false;
  }
}

// 暴露到全局（供HTML内联代码调用）
window.inheritClothingFromStart = inheritClothingFromStart;
