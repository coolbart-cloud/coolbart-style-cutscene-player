/**
 * W8-11：工程 format 单一真源。
 *
 * 只统一播放/缩略图/导出共用的画幅比例与交换时间帧率；最终导出像素在用户确认前保持 null，
 * 不编造 1080p/4K。播放侧历史常量仍由 cinematic-grammar.js 导出，本模块提供同一语义的容器计算。
 */

export const PROJECT_FORMAT_SCHEMA = 'voxel.format/v1';

/** 与 cinematic-grammar.FRAME_ASPECT_DEFAULT 同值；此处不反向依赖 Three/播放器，Node 判据可直接用。 */
export const DEFAULT_FILM_ASPECT = 1.45;

/** W8-2 外部交换（SRT/OTIO/FCPXML）缺省帧率；不是拍摄/渲染帧率承诺。 */
export const DEFAULT_EXCHANGE_FPS = 30;

export function createProjectFormat(overrides = {}) {
  const filmAspect = Number.isFinite(Number(overrides.filmAspect)) && Number(overrides.filmAspect) > 0
    ? Number(overrides.filmAspect)
    : DEFAULT_FILM_ASPECT;
  const exchangeFps = Number.isFinite(Number(overrides.exchangeFps)) && Number(overrides.exchangeFps) > 0
    ? Number(overrides.exchangeFps)
    : DEFAULT_EXCHANGE_FPS;
  return {
    schema: PROJECT_FORMAT_SCHEMA,
    filmAspect,
    exchangeFps,
    pixelAspectH: Number.isFinite(Number(overrides.pixelAspectH)) ? Number(overrides.pixelAspectH) : 1,
    pixelAspectV: Number.isFinite(Number(overrides.pixelAspectV)) ? Number(overrides.pixelAspectV) : 1,
    timeOrigin: Number.isFinite(Number(overrides.timeOrigin)) ? Number(overrides.timeOrigin) : 0,
    // 导出宽高：未确认交付规格前为 null。消费端必须显式处理 null，不得静默拉伸到任意画布。
    exportWidth: Number.isFinite(Number(overrides.exportWidth)) && Number(overrides.exportWidth) > 0
      ? Math.round(Number(overrides.exportWidth))
      : null,
    exportHeight: Number.isFinite(Number(overrides.exportHeight)) && Number(overrides.exportHeight) > 0
      ? Math.round(Number(overrides.exportHeight))
      : null,
  };
}

/**
 * 在 W×H 视口内按 contain 方式计算成片框（与 cut-player letterbox 同数学）。
 * 返回整数像素矩形；调用方负责 scissor/居中黑边。
 */
export function computeContainRect(width, height, aspect = DEFAULT_FILM_ASPECT) {
  const W = Math.max(0, Number(width) || 0);
  const H = Math.max(0, Number(height) || 0);
  const a = Number.isFinite(Number(aspect)) && Number(aspect) > 0 ? Number(aspect) : DEFAULT_FILM_ASPECT;
  if (W <= 0 || H <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  let fw = W;
  let fh = H;
  if (W / H > a) {
    fh = H;
    fw = Math.max(1, Math.round(H * a));
  } else {
    fw = W;
    fh = Math.max(1, Math.round(W / a));
  }
  return {
    x: Math.round((W - fw) / 2),
    y: Math.round((H - fh) / 2),
    width: fw,
    height: fh,
  };
}

/** 导出目标尺寸：显式 exportWidth/Height 优先；否则使用成片框整数尺寸（不放大、不补造分辨率）。 */
export function resolveExportDimensions(format, viewportWidth, viewportHeight) {
  const f = createProjectFormat(format || {});
  if (f.exportWidth && f.exportHeight) {
    return { width: f.exportWidth, height: f.exportHeight, source: 'configured' };
  }
  const rect = computeContainRect(viewportWidth, viewportHeight, f.filmAspect);
  return { width: rect.width, height: rect.height, source: 'contain-viewport' };
}
