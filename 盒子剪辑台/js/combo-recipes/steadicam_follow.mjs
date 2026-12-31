// js/combo-recipes/steadicam_follow.mjs
// 配方：一镜到底跟拍（Wave4B 建）——单人斯坦尼康式平滑跟随主角移动。
//
// 六元组：n=1 ｜ over=无 ｜ azRel=0 ｜ 动跟 ｜ movement=follow ｜ m=1 ｜ 剪辑=无（一镜到底）。
//
// 镜头语言：斯坦尼康（steadicam）式一镜到底。机位始终贴在主角斜后方/侧方，随主角走位
//   平滑平移，不切镜、不跳轴。主角走镜头走，主角停镜头停。MEDIUM_WIDE 框到膝盖以上，
//   既看清步态又留环境余地。这是「长镜头」语法，不是正反打那套叠层序列。
//
// 为什么 needsMembers=1：
//   跟拍只锁定一个主角，不需要关系轴线、不需要过肩者。这是 Wave4B 首个单人配方，
//   applyRecipe 据此走 singlePerson 分支：不要求 supportPos，构图仍按 frameH 反算 fov
//   （两角色重合才返回 null 构图的原行为只对双人配方生效）。
//
// frameH 4.0（MEDIUM_WIDE 距离 8 格 → fov 反算）：
//   中远景跟拍要框到膝盖以上，4.0 格竖直高度留出头顶空间与脚步余量。
//
// framex=0 / azRelDeg=0：
//   跟拍机位在主角正后方跟随，主体居中，不偏心、不偏转。
//
// durationFraction=1.0：
//   一镜到底铺满整段，不分切（单 lane 无叠层）。
//
// movement='follow'：
//   声明此 lane 产出 camera_follow 事件（而非静态 cut）。applyRecipe 把它透传到
//   spec.movement；下游序列化层据此产 follow 事件。本步只声明与透传，不改宏行序列化。

export default {
  id: 'steadicam_follow',
  name: '一镜到底跟拍',
  description: '单人斯坦尼康式平滑跟随：主角走镜头走，MEDIUM_WIDE 框膝以上，一镜到底不切。',
  needsMembers: 1,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM_WIDE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 4.0,
      framex: 0,
      azRelDeg: 0,
      movement: 'follow',
      durationFraction: 1.0,
    },
  ],
};
