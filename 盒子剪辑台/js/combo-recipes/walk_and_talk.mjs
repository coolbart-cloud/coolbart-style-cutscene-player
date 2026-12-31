// js/combo-recipes/walk_and_talk.mjs
// 配方：边走边谈（甲·#5）——与 two_shot_dialogue 只差第 4 项（主体移动）。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 动 ｜ rig=无 ｜ m=4 ｜ 剪辑=交替。
//
// 镜头语言：两人边走边谈（walk-and-talk，West Wing 式长镜头对话的切开版）。
// 配方本身与双人对话同构 —— 「动」不是配方声明的，是场景给的：组窗口内两个角色
// 挂 walk 动作，机位随主体走。这正是六元组第 4 项「主体是否移动」的语义：
// 机位不再是常量，而是时间的函数。
//
// 动态链路（为什么小地图能跟着动，第57轮补全）：
//   副本机位由 resolveShotPose 相对「主体实时位置」解出；应用器每帧喂的
//   主体位置来自 _trackPosAt(tr, 播放头)。人物走，机位跟着走，轴也跟着转 ——
//   computeConvergeGeometry 同样吃播放头（第57轮补），半平面填充、组框、
//   视锥全部逐帧重算。本配方是九个预设里唯一以此为主要看点的。
//
// frameH 取 4.0/3.4：行进中的人物需要更松的框（迈步要入画），
// 比静态对话档（3.6/2.2）宽一档。framex 收小到 0.10/0.15：
// 行进构图以跟随为主，强偏心会把人推出画面。

export default {
  id: 'walk_and_talk',
  name: '边走边谈',
  description: '行进对话：正对中景×2 + 中近×2，机位随行走主体逐帧重解，轴随动。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 4.0,
      framex: 0.10,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 4.0,
      framex: 0.10,
      azRelDeg: 0,
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.4,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.4,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 0.25,
    },
  ],
};
