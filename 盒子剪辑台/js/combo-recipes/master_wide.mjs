// js/combo-recipes/master_wide.mjs
// 配方：定场双人（甲·#11，第58轮建）——单镜定场，standard_coverage 的 lane1 独立形态。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=90 ｜ 静 ｜ rig=无 ｜ m=1 ｜ 剪辑=单镜。
//
// 镜头语言：establishing / master shot。一个宽框交代「谁和谁、在哪、什么关系」，
// 整组窗口一镜到底，不切。用在覆盖序列之前，或独立作场面锚点。
// 播放器上的既有事实：汇流镜头（type=group）本身就是群体包围盒的宽框，
// 但它是扫描产物、不可一键生成构图；本配方把它变成可选的构图级定场卡。
//
// 两人同框的既有字段表达：subject 锚 lead、azRel=90（机位在轴侧向）、
// frameH 7.5 把 support 框进画面（推导见 standard_coverage 头注）。
// 判据映射：kind='angle' azRel=90 —— 离轴机位（G3）+ 方位角恒等式（G7c）。

export default {
  id: 'master_wide',
  name: '定场双人',
  description: '单镜定场：侧向宽框两人同框，整窗一镜交代地理与关系，不切。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'WIDE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 7.5,
      framex: 0.15,
      azRelDeg: 90,
      frameBoth: true,      // 双人同框：按间距显式钉距，避免 v4 缩放把 B 挤出画外
      durationFraction: 1.0,
    },
  ],
};
