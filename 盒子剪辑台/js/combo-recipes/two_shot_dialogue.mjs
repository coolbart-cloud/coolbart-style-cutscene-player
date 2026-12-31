// js/combo-recipes/two_shot_dialogue.mjs
// 配方：双人对话（甲·#2）——与 profile_two 只差方位角策略（六元组第 3 项）。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0（正对）｜ 静 ｜ rig=无 ｜ m=4 ｜ 剪辑=交替。
//
// 镜头语言：双人对话的正面拍法。四人位全部无过肩者，机位正对说话者（azRelDeg=0，
// 即机位落在关系轴上、从对方方向正对拍摄）。前两镜中景交代说话状态，后两镜收近
// 到特写强调情绪 —— 逐镜递减的交替（A,B,A,B）。
//
// 为什么正对机位贴轴不算越轴：180° 规则禁的是「越过轴到另一侧拍摄」，不是「在轴上」。
// 正对单人镜的机位天然在轴线上（到轴有符号距离 = 0），这是正确几何。
// 判据 P-minimap-geometry 对 azRel=0 的 lane 期望 |v|≈0，而不是「必须离轴」。
//
// azRel=0 的画面后果：机位正对，主体满正面（正脸）。与 profile_two（azRel=90，
// 正侧脸）构成同一套机位结构下的两种方位角策略 —— 这就是六元组第 3 项的独立价值。

export default {
  id: 'two_shot_dialogue',
  name: '双人对话',
  description: '双人正面对话：正对中景×2 + 正对特写×2，交替 A,B,A,B，逐镜收近。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.6,          // 胸上中景：说话状态与手势可见
      framex: 0.15,         // 轻偏心，给对话感留出视线空间
      azRelDeg: 0,          // 正对：满正面
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.6,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 2.2,          // 头肩特写，收近强调情绪
      framex: 0.25,
      azRelDeg: 0,
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 2.2,
      framex: 0.25,
      azRelDeg: 0,
      durationFraction: 0.25,
    },
  ],
};
