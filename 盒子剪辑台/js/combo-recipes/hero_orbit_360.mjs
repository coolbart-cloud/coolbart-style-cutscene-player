// js/combo-recipes/hero_orbit_360.mjs
// 配方：英雄环绕360（Wave4B 建）——单人绕主角一圈高光定格。
//
// 六元组：n=1 ｜ over=无 ｜ azRel=0 ｜ 动绕 ｜ movement=orbit ｜ m=1 ｜ 剪辑=无（一镜绕一圈）。
//
// 镜头语言：英雄登场/高光时刻的 360° 环绕。机位以主角为圆心，半径 8 格、
//   高度 2 格（略高于肩的英雄角度），在整段时长内匀速绕主角转整整一圈
//   （revolutions=1）。背景随角度连续旋转，仪式感与张力累积。
//
// 为什么 needsMembers=1：
//   环绕只锁定一个主角，不需要关系轴线。与 steadicam_follow 同属 Wave4B 单人配方，
//   applyRecipe 走 singlePerson 分支。
//
// orbitRadius=8 / orbitHeight=2 / revolutions=1：
//   对应 camera_orbit 事件的 radius/height/revolutions（macro-system.js:1469+）。
//   radius=8 与汇流半径缺省同档，距离足够看清主体又不挤；height=2 是略高于眼的
//   英雄角度；revolutions=1 正好一圈（runtime 以 revolutions 优先，见 cam-param-guard:67）。
//   时长（dur=8 秒量级）由 durationFraction=1.0 × D 决定，配方不写死秒数。
//
// frameH 3.5（MEDIUM_WIDE 距离 8 格 → fov 反算）：
//   环绕时主体在画面中要稳定居中，3.5 格略收近，让主体在一圈中保持足够尺寸。
//
// framex=0 / azRelDeg=0：
//   环绕机位始终正对主角，主体居中。

export default {
  id: 'hero_orbit_360',
  name: '英雄环绕360',
  description: '单人 360° 环绕：半径8/高2/一圈，英雄登场高光定格，背景连续旋转。',
  needsMembers: 1,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM_WIDE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.5,
      framex: 0,
      azRelDeg: 0,
      movement: 'orbit',
      orbitRadius: 8,
      orbitHeight: 2,
      revolutions: 1,
      durationFraction: 1.0,
    },
  ],
};
