// js/combo-recipes/pov_pair.mjs
// 配方：主观对切（甲·#12，第58轮建）——POV 维度从零到一。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=2 ｜ 剪辑=交替。
//
// 镜头语言：主观镜头（POV）对切。每条 lane 是「其中一人的视点」：
//   lane1 = lead 眼中的 support（subject=support）。
//   lane2 = support 眼中的 lead（subject=lead）。
// 交替播放 = 两人视点互换，观众被放进对话里而不是旁观。
//
// 为什么 azRel=0 能表达 POV：机位落在关系轴上、被摄者正前方
// （engine POV 档：眼高 elevation bias 0.0 + 距离 1.5，cinematic-grammar.js
// SHOT_ELEVATION/SHOT_TARGET_HEIGHT/SHOT_DISTANCE 三表各有 POV 键）——
// 机位贴轴正对 = 「站在对方位置平视」的几何，读作第一人称。
// 与 two_shot_dialogue（也是 azRel=0）的差别在第 2 项 over=无之上还有
// 景别档（POV 1.5 vs MEDIUM 5）与眼高语义——六元组第 3 项相同、其余项分开。
//
// sourceRole = 视点所属角色（这一镜属于谁的视线，副本认谁的动作卡为父）：
// 看对方的镜属于看的人。这与过肩镜（sourceRole=被摄者）相反，是有意的：
// POV 的颗粒身份在视线上，不在被摄对象上。
//
// 判据映射：kind='angle' azRel=0 —— 正对贴轴是正确几何（G7b 反查）。

export default {
  id: 'pov_pair',
  name: '主观对切',
  description: '两人视点互换：眼高贴轴 POV×2，交替播放，观众被放进对话里。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'POV',
      subjectRole: 'support',   // lead 眼中的 support
      sourceRole: 'lead',       // 这一镜属于 lead 的视线
      overRole: null,
      frameH: 1.8,          // 对方面部占满视野（距离 1.5 格）
      framex: 0,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'POV',
      subjectRole: 'lead',      // support 眼中的 lead
      sourceRole: 'support',
      overRole: null,
      frameH: 1.8,
      framex: 0,
      azRelDeg: 0,
      durationFraction: 0.5,
    },
  ],
};
