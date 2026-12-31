// js/combo-spacing.mjs
// 第111轮 W7a：汇流配方间距域与走位策略纯函数内核。
//
// 设计边界：
//   1. 本模块只描述“某类镜头需要什么间距”和“沿直线收敛的几何量”，不直接操作时间线节点。
//   2. reverse_close 的 2.5 格是近景胸像 OTS 域参数，不能作为所有汇流配方的统一距离。
//   3. 远档 OTS 的 4 格下限来自当前 cinematic-grammar 求解器数值探针；同框宽镜的最大间距
//      仍需 W7e 真机画面确认，因此这里只给估算函数，不提前冻结未经视觉验收的 maxGap。
//   4. 时间线节点占用检查与宏文本区间解析仍由各自适配层负责；本模块负责共享阈值、分类和几何。

export const NEAR_OTS_WALK = Object.freeze({
  GAP_TARGET: 2.5,
  GAP_MAX: 3,
  SPEED: 2,
  ARRIVE_MARGIN: 0.25,
});

export const WIDE_OTS_SPACING = Object.freeze({
  // W6g 间距探针：默认参数、aspect=1.45、A/B 沿 X 轴、side=left 时，
  // OVER_SHOULDER lane 在 gap<=3 返回 reachable=false，gap=4 起恢复可达。
  MIN_GAP: 4,
  IDEAL_MIN_GAP: 4,
  IDEAL_MAX_GAP: 6,
  BASIS: 'resolveShotPose OVER_SHOULDER reachability probe; 4-6 is candidate visual range pending W7e',
});

export const FILM_FRAME_ASPECT = 1.45;
const MC_VISUAL_BODY_WIDTH = 0.94;
const SAME_FRAME_EDGE_MARGIN = 0.35;

/**
 * 配方间距域分类。
 *
 * blocking 取值：
 *   converge-before-cut  首个 cut 前主动收敛（当前仅近景胸像强预设）
 *   advise-or-separate   间距不满足时建议切换配方/后撤/警告，不默认破坏作者站位
 *   same-frame-fit       以双人/多人同框宽度估算和真机验收为主
 *   hold-and-face        保持叙事站位，重点是朝向、视线和景别，不做 OTS 式强收敛
 *   action-range         间距由具体动作接触/位移范围决定
 *   walking-formation    行进队形，不能在对白 cut 前站定收敛
 *   single-motion        单人运镜，无双人 gap 约束
 *   sequence-pair        多人序列按 pair 和时间窗分别规划
 *   none                 无明确双人位置域
 */
const BUILTIN_RECIPE_SPACING = Object.freeze({
  reverse_close: Object.freeze({
    domain: 'ots-near',
    pairMode: 'pair',
    blocking: 'converge-before-cut',
    autoConverge: true,
    targetGap: NEAR_OTS_WALK.GAP_TARGET,
    triggerMaxGap: NEAR_OTS_WALK.GAP_MAX,
    speed: NEAR_OTS_WALK.SPEED,
    arriveMargin: NEAR_OTS_WALK.ARRIVE_MARGIN,
    moverOrder: Object.freeze(['subject-first', 'over-first']),
  }),

  reverse: wideOts('ots-wide'),
  insert_reverse: wideOts('ots-wide-with-insert'),
  over_the_shoulder_push: wideOts('ots-wide-push'),
  standard_coverage: Object.freeze({
    domain: 'mixed-coverage',
    pairMode: 'pair',
    blocking: 'advise-or-separate',
    autoConverge: false,
    minGap: WIDE_OTS_SPACING.MIN_GAP,
    idealMinGap: WIDE_OTS_SPACING.IDEAL_MIN_GAP,
    idealMaxGap: WIDE_OTS_SPACING.IDEAL_MAX_GAP,
    maxGap: null,
    constraints: Object.freeze(['establishing-wide-max-frame', 'ots-min-reachable-gap', 'close-up-anchor']),
  }),

  master_wide: sameFrame('same-frame-wide'),
  reveal_two: sameFrame('same-frame-reveal'),
  arc_two: sameFrame('same-frame-arc'),

  two_shot_dialogue: holdDialogue('dialogue-alternating'),
  profile_two: holdDialogue('profile-axis'),
  confrontation: holdDialogue('confrontation-hold'),
  reaction_cut: holdDialogue('reaction-single-subject'),
  pov_pair: holdDialogue('pov-eye-distance'),
  power_angle: holdDialogue('power-height-axis'),
  speech_reaction: holdDialogue('speech-audience-axis'),

  action_reaction: Object.freeze({
    domain: 'action-contact',
    pairMode: 'pair',
    blocking: 'action-range',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    maxGap: null,
  }),

  walk_and_talk: Object.freeze({
    domain: 'walking-formation',
    pairMode: 'pair-moving',
    blocking: 'walking-formation',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    maxGap: null,
  }),

  vertigo_point: singleMotion('dolly-zoom'),
  steadicam_follow: singleMotion('follow'),
  hero_orbit_360: singleMotion('orbit'),

  three_way: Object.freeze({
    domain: 'sequence-pair',
    pairMode: 'sequence',
    blocking: 'sequence-pair',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    maxGap: null,
  }),
});

function wideOts(domain) {
  return Object.freeze({
    domain,
    pairMode: 'pair',
    blocking: 'advise-or-separate',
    autoConverge: false,
    minGap: WIDE_OTS_SPACING.MIN_GAP,
    idealMinGap: WIDE_OTS_SPACING.IDEAL_MIN_GAP,
    idealMaxGap: WIDE_OTS_SPACING.IDEAL_MAX_GAP,
    maxGap: null,
  });
}

function sameFrame(domain) {
  return Object.freeze({
    domain,
    pairMode: 'pair',
    blocking: 'same-frame-fit',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    // 不把估算值冻结成产品硬阈值；W7e 真机验收后可由 recipe.spacing 显式覆盖。
    maxGap: null,
    estimate: 'same-frame-width',
  });
}

function holdDialogue(domain) {
  return Object.freeze({
    domain,
    pairMode: 'pair',
    blocking: 'hold-and-face',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    maxGap: null,
  });
}

function singleMotion(domain) {
  return Object.freeze({
    domain,
    pairMode: 'single',
    blocking: 'single-motion',
    autoConverge: false,
    minGap: null,
    idealMinGap: null,
    idealMaxGap: null,
    maxGap: null,
  });
}

const UNKNOWN_SPACING = Object.freeze({
  domain: 'unknown',
  pairMode: 'unknown',
  blocking: 'none',
  autoConverge: false,
  minGap: null,
  idealMinGap: null,
  idealMaxGap: null,
  maxGap: null,
});

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/**
 * 解析配方间距策略。
 * @param {string|object|null} recipeOrId 配方 id、配方对象或 undefined
 * @returns {object} 不可变策略对象；未知 id 返回 unknown，不抛异常，避免旧宏/旧配方被阻断。
 */
export function resolveRecipeSpacing(recipeOrId) {
  const id = typeof recipeOrId === 'string'
    ? recipeOrId
    : (recipeOrId && (recipeOrId.id || recipeOrId.recipe)) || null;
  const builtin = (id && BUILTIN_RECIPE_SPACING[id]) || UNKNOWN_SPACING;

  let explicit = null;
  if (recipeOrId && typeof recipeOrId === 'object' && recipeOrId.spacing && typeof recipeOrId.spacing === 'object') {
    explicit = recipeOrId.spacing;
  }

  const forceStrong = recipeOrId && typeof recipeOrId === 'object'
    && recipeOrId.forceOtsConverge === true;

  const merged = {
    ...builtin,
    ...(explicit || {}),
    id,
    source: explicit ? 'recipe.spacing' : (forceStrong ? 'forceOtsConverge+builtin' : 'builtin'),
  };

  if (forceStrong) {
    Object.assign(merged, {
      domain: merged.domain === 'unknown' ? 'ots-near' : merged.domain,
      blocking: 'converge-before-cut',
      autoConverge: true,
      targetGap: Number.isFinite(merged.targetGap) ? merged.targetGap : NEAR_OTS_WALK.GAP_TARGET,
      triggerMaxGap: Number.isFinite(merged.triggerMaxGap) ? merged.triggerMaxGap : NEAR_OTS_WALK.GAP_MAX,
      speed: Number.isFinite(merged.speed) ? merged.speed : NEAR_OTS_WALK.SPEED,
      arriveMargin: Number.isFinite(merged.arriveMargin) ? merged.arriveMargin : NEAR_OTS_WALK.ARRIVE_MARGIN,
    });
  }

  return deepFreeze(merged);
}

/** 强收敛配方判定：供宏注入和时间线适配层共用。 */
export function isStrongConvergenceRecipe(recipeOrId) {
  return resolveRecipeSpacing(recipeOrId).autoConverge === true;
}

/**
 * 评估当前 gap 相对间距域的状态。
 * 注意：advisory 区间只给建议，hard=false；只有求解器不可达或显式 maxGap 才是硬约束。
 */
export function evaluateGapDomain(spacingLike, gap) {
  const spacing = resolveRecipeSpacing(spacingLike);
  if (!Number.isFinite(gap) || gap < 0) {
    return { code: 'invalid-gap', hard: false, spacing, gap: null };
  }

  if (spacing.autoConverge
      && Number.isFinite(spacing.triggerMaxGap)
      && gap > spacing.triggerMaxGap) {
    return {
      code: 'too-far-needs-converge',
      hard: true,
      action: 'converge-before-cut',
      spacing,
      gap,
    };
  }

  if (Number.isFinite(spacing.minGap) && gap < spacing.minGap) {
    return {
      code: 'too-close-for-domain',
      hard: true,
      action: spacing.blocking === 'advise-or-separate' ? 'advise-or-separate' : spacing.blocking,
      spacing,
      gap,
    };
  }

  if (Number.isFinite(spacing.maxGap) && gap > spacing.maxGap) {
    return {
      code: 'too-far-for-frame',
      hard: true,
      action: spacing.blocking,
      spacing,
      gap,
    };
  }

  if (Number.isFinite(spacing.idealMinGap) && gap < spacing.idealMinGap) {
    return { code: 'below-ideal-range', hard: false, action: 'advise', spacing, gap };
  }

  if (Number.isFinite(spacing.idealMaxGap) && gap > spacing.idealMaxGap) {
    return { code: 'above-ideal-range', hard: false, action: 'advise', spacing, gap };
  }

  return { code: 'within-domain', hard: false, action: null, spacing, gap };
}

/**
 * 固定成片画幅下，主体平面的估算可见世界宽度。
 * 仅用于 W7a 审计和 W7e 真机阈值推导，不替代最终相机投影。
 */
export function estimateFrameWorldWidth(frameHeight, aspect = FILM_FRAME_ASPECT) {
  const fh = Number(frameHeight);
  const ar = Number(aspect);
  if (!(fh > 0) || !(ar > 0)) return null;
  return fh * ar;
}

/**
 * 双人同框时的估算最大中心间距。
 *
 * 推导：可见宽 W；两人各占约一个身体宽 B；左右各留边距 M。
 *   gapMax ≈ W - B - 2M
 *
 * 这是正侧机位、两人近似同深度时的一阶估算；透视、前后错位和手臂动作会改变实际值。
 */
export function estimateSameFrameMaxCenterGap(frameHeight, opts = {}) {
  const width = estimateFrameWorldWidth(frameHeight, opts.aspect ?? FILM_FRAME_ASPECT);
  if (width == null) return null;
  const bodyWidth = Number.isFinite(opts.bodyWidth) ? opts.bodyWidth : MC_VISUAL_BODY_WIDTH;
  const edgeMargin = Number.isFinite(opts.edgeMargin) ? opts.edgeMargin : SAME_FRAME_EDGE_MARGIN;
  return Math.max(0, width - bodyWidth - 2 * edgeMargin);
}

function dist2D(a, b) {
  return Math.hypot(b[0] - a[0], b[2] - a[2]);
}

/**
 * 计算一个角色沿两人连线走向另一角色的直线收敛几何。
 * 不检查时间窗/坐姿/动作占用；调用方负责这些适配层规则。
 *
 * @param {object} args
 * @param {number[]} args.from 移动者 [x,y,z]
 * @param {number[]} args.toward 另一人 [x,y,z]
 * @param {number} [args.gap] 已计算间距，避免重复开方
 * @param {number} [args.targetGap]
 * @param {number} [args.speed]
 * @param {number} [args.arriveMargin]
 * @param {number} [args.cutTime] 首个 cut 绝对时间；不给则不计算起止时间
 */
export function planStraightConvergence(args = {}) {
  const {
    from, toward, gap: gapInput,
    targetGap = NEAR_OTS_WALK.GAP_TARGET,
    speed = NEAR_OTS_WALK.SPEED,
    arriveMargin = NEAR_OTS_WALK.ARRIVE_MARGIN,
    cutTime = null,
    surfaceY = 0,
  } = args;

  if (!Array.isArray(from) || !Array.isArray(toward)) return null;
  const g = Number.isFinite(gapInput) ? gapInput : dist2D(from, toward);
  if (!(g > 1e-6)) return null;
  if (!(speed > 0)) return null;

  const needMove = Math.max(0, g - targetGap);
  const ux = (toward[0] - from[0]) / g;
  const uz = (toward[2] - from[2]) / g;
  const y = Number.isFinite(from[1]) ? from[1] : surfaceY;
  const target = [
    +(from[0] + ux * needMove).toFixed(3),
    y,
    +(from[2] + uz * needMove).toFixed(3),
  ];
  const duration = +(needMove / speed).toFixed(3);
  const arrival = Number.isFinite(cutTime) ? +(cutTime - arriveMargin).toFixed(3) : null;
  const startTime = arrival != null ? +(arrival - duration).toFixed(3) : null;
  const endFacing = +Math.atan2(toward[0] - target[0], toward[2] - target[2]).toFixed(4);

  return {
    gap: +g.toFixed(3),
    needMove: +needMove.toFixed(3),
    unit: { x: ux, z: uz },
    target,
    duration,
    arrival,
    startTime,
    endFacing,
  };
}

export const COMBO_SPACING_RECIPE_IDS = Object.freeze(Object.keys(BUILTIN_RECIPE_SPACING));
