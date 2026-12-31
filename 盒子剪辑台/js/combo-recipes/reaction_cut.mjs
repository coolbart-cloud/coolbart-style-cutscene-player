// js/combo-recipes/reaction_cut.mjs
// 配方：反应镜头（甲·#9）——与 confrontation 靠第 6 项（m=3）分开。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=3 ｜ 剪辑=单侧。
//
// 镜头语言：反应镜头（reaction shot）。三条机位全部拍**同一个主体**（support，
// 听话的一方）：中景交代状态 → 特写 → 大特写收情绪。没有对切（三条 lane 的
// subjectRole 相同），剪辑的推进全靠景别收窄 —— 这是「听者反应」的标准排法。
//
// sourceRole 三条都是 support：三条副本都认 support 角色的动作卡为父。
// 这依赖应用端按角色传 sourceNodes（第57轮补齐）：UI 现在为每个成员找
// 组窗口内各自的动作节点，support lane 不再回落到 lead 的卡。
//
// frameH 3.2 → 2.2 → 1.5：逐镜收窄到 eyebrow-level 大特写。
// azRel 全 0：反应镜头要满正面 —— 观众在读表情，不是在看关系。

export default {
  id: 'reaction_cut',
  name: '反应镜头',
  description: '三机位全拍听者：中景→特写→大特写，无对切，情绪靠景别收窄推进。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.2,
      framex: 0.20,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 2.2,
      framex: 0.25,
      azRelDeg: 0,
      durationFraction: 0.66,
    },
    {
      lane: 3,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 1.5,
      framex: 0.33,
      azRelDeg: 0,
      durationFraction: 0.33,
    },
  ],
};
