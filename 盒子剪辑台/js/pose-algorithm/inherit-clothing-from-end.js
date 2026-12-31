/**
 * inherit-clothing-from-end.js
 * 首帧继承尾帧衣服颜色
 *
 * 用途：当"服饰统一"勾选后，将尾帧识别到的衣服颜色应用到首帧3D角色。
 * 接续点：首帧AI三视图微调完成后调用（或DWPose+衣服识别完成后）。
 * 不干涉：首帧自身的独立衣服识别（DWPose后自动触发）保持原样。
 *
 * 调用方式：
 *   import { inheritClothingFromEnd } from './inherit-clothing-from-end.js?v=202612292140';
 *   inheritClothingFromEnd();
 */

export function inheritClothingFromEnd(retries = 3) {
  // 服饰统一未勾选则不执行
  if (!window.__clothingUnified) {
    console.log('[服饰统一] 未勾选，跳过首帧继承尾帧衣服');
    return false;
  }

  // 尾帧衣服数据还没识别完，延迟重试
  if (!window.__clothingEnd) {
    if (retries > 0) {
      console.warn('[服饰统一] 尾帧衣服数据尚未就绪，500ms后重试（剩余', retries, '次）');
      setTimeout(() => inheritClothingFromEnd(retries - 1), 500);
      return 'pending';
    }
    console.warn('[服饰统一] 尾帧衣服数据未就绪，已达最大重试次数，跳过首帧继承');
    return false;
  }

  // 首帧3D角色不存在
  const startPP = window._posePreview;
  if (!startPP || !startPP.setClothing) {
    console.warn('[服饰统一] 首帧posePreview无setClothing方法，跳过');
    return false;
  }

  // 应用尾帧衣服到首帧
  try {
    startPP.setClothing(window.__clothingEnd);
    console.log('[服饰统一] 首帧已继承尾帧衣服:', Object.keys(window.__clothingEnd).join(','));
    return true;
  } catch (e) {
    console.error('[服饰统一] 首帧继承尾帧衣服失败:', e.message);
    return false;
  }
}

// 暴露到全局（供HTML内联代码调用）
window.inheritClothingFromEnd = inheritClothingFromEnd;
