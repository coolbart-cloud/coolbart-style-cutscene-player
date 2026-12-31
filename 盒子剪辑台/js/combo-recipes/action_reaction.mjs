// js/combo-recipes/action_reaction.mjs
// 配方：动作反应对切（D2，第60轮建）——动作方—反应方交替，无过肩。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=3 ｜ 剪辑=交替（动作→反应→回切）。
//
// 镜头语言：动作—反应剪辑（action / reaction cutting）。
//   lane1 = A（lead）做动作，中景，让观众看清肢体行为；
//   lane2 = B（support）反应，特写，让观众读情绪；
//   lane3 = 切回 A，中景略收近，看动作落定/后果。
// 三镜形成「因 → 果 → 收」的短句节奏，不靠景别逐层收窄（那是 reaction_cut 的做法），
// 而靠**主体交替**推进——这是它与 reaction_cut（三镜全拍同一听者）的根本分野。
//
// 为什么 overRole=null：
//   动作反应切是正反打的近亲，但不带前景肩膀。打斗/惊讶/震惊场景里，
//   过肩者的肩会挡住动作幅度，也会让反应特写里挤进一个不该出现的后脑勺。
//   干净的两个单人镜，轴上正对（azRel=0），观众只看谁在动、谁在惊。
//
// frameH 节奏（3.0 → 1.87 → 2.8）：
//   lane1 中景 3.0：框到大腿中段，够看清出拳/挥臂/踉跄。
//   lane2 特写 1.87：头肩构图，与 reverse 特写档对齐，表情是唯一信息。
//   lane3 中景 2.8：比 lane1 略收近一档（3.0→2.8），暗示动作已落定、
//   镜头不再需要那么大的肢体展示空间，但又不切到特写——我们要看 A 的处境，
//   不是看 A 的毛孔。
//
// azRelDeg 全 0：动作镜要正面看清肢体轨迹，反应镜要正面读表情，
//   两者都不需要四分之三脸（30°）或侧脸（90°）——那是对话镜头的语法。
//
// durationFraction（1.0 / 0.6 / 0.18）：
//   可见节奏 ≈ 动作 40% → 反应 42% → 回切 18%。
//   Wave7 修正：经典动作反应剪辑里动作镜短而锐（动作本身快），反应镜稍长
//   （要留时间读表情）。原 1.0/0.5/0.2 给动作 50%、反应仅 30%，节奏反了；
//   现把反应提前到 60% 起点、回切推迟到 18% 起点，反应略长于动作。

export default {
  id: 'action_reaction',
  name: '动作反应对切',
  description: 'A做动作中景→B反应特写→切回A中景，动作—反应—收束三拍，无过肩干净单人镜。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.0,
      framex: 0.15,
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
      durationFraction: 0.6,
    },
    {
      lane: 3,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 2.8,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 0.18,
    },
  ],
};
