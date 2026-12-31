// js/combo-recipes/speech_reaction.mjs
// 配方：演讲高低轴（D3，第60轮建）——仰拍讲者→听众特写→俯拍讲者，权力弧光。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=3 ｜ 剪辑=高低轴（非左右轴）。
//
// 镜头语言：演讲/独白/布道的单向灌输镜头，不是对话。
//   lane1 = 讲者（lead）仰拍（LOW_ANGLE），机位低、框到中景，显权威/煽动/君临；
//   lane2 = 听众（support）反应特写（CLOSE_UP），插入听众被击中的表情；
//   lane3 = 切回讲者俯拍（HIGH_ANGLE），机位高、框到中景，显渺小/心虚/被看穿。
//
// 为什么不用过肩（overRole 全 null）：
//   过肩是平等对话轴——两个人互看，肩在画面前景建立关系。演讲是单向灌输，
//   讲者不看听众、听众也不看讲者（听众在台下/在座位上）。加过肩会虚构一个
//   不存在的对视关系，把布道拍成访谈。这里走的是**高低轴**：仰/俯改变机位高度，
//   不改变左右方位，权力位阶由垂直方向读出。
//
// 与 power_angle 的分野：
//   power_angle 是两人对称仰俯交替（lead 仰 / support 俯），拍的是两个角色之间
//   不对等的对话关系。本配方是**单人主导 + 听众插入**：讲者两次出现（仰→俯），
//   中间夹一个听众反应特写——拍的是讲者自身的权力弧光（从权威到崩塌），
//   不是两个人的相对地位。
//
// frameH 节奏（3.5 → 1.87 → 3.2）：
//   lane1 仰拍 3.5：LOW_ANGLE 默认距离 4.0，frameH 3.5 反算 FOV 让讲者居中偏上，
//   仰拍本身已经压低机位，frameH 再略松一点，讲者在画面里显得高大。
//   lane2 特写 1.87：听众头肩，与 reaction_cut 同款，情绪插入。
//   lane3 俯拍 3.2：HIGH_ANGLE 默认距离 6.0，frameH 收到 3.2，讲者在画面里
//   缩成一个小轮廓——俯拍+收框双重作用，权力位阶反转。
//
// azRelDeg 全 0：讲者面对观众/镜头，不需要侧脸或四分之三脸；
//   听众也面向讲者方向（轴上），正面读反应。
//
// durationFraction（1.0 / 0.5 / 0.2）：
//   可见节奏 ≈ 讲者立威 50% → 听众反应 30% → 讲者崩塌 20%。
//   立威是主语最长，反应是插入节拍，崩塌是落点最短。

export default {
  id: 'speech_reaction',
  name: '演讲高低轴',
  description: '讲者仰拍立威→听众反应特写→讲者俯拍崩塌，高低轴权力弧光，无过肩单向灌输。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'LOW_ANGLE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.5,
      framex: 0.10,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 1.87,
      framex: 0.25,
      azRelDeg: 0,
      durationFraction: 0.5,
    },
    {
      lane: 3,
      shotType: 'HIGH_ANGLE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.2,
      framex: 0.10,
      azRelDeg: 0,
      durationFraction: 0.2,
    },
  ],
};
