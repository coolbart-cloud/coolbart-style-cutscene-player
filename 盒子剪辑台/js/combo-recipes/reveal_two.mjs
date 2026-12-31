// js/combo-recipes/reveal_two.mjs
// 配方：揭示双人（甲·#14，第58轮建）——揭示（reveal）维从零到一。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=90 ｜ 静位动镜 ｜ rig=reveal ｜ m=2 ｜ 剪辑=静→动。
//
// 镜头语言：先静止建立，后拉开升高揭示。lane1 侧向宽框静置半窗（观众以为
// 看清了关系）；lane2 从同位起 revelations（reveal 档：由遮挡处拉远升高，
// cinematic-grammar.js CAMERA_RIG_ACTIONS.reveal，family='dolly'），环境与
// 两人关系的尺度在后半窗展开。「先建立后打破」是揭示语法的基本节奏。
//
// 静→动结构（m=2）而不是单镜全程动（m=1）的理由：
//   ① 全程动没有「建立」参照，揭示感无从谈起；
//   ② lane2 轨迹起点 = 自身静态位姿 = lane1 机位 ⇒ 切换瞬间位置连续，
//     观众读到的是「同一镜开始动了」，不是跳切；
//   ③ 判据侧 G4a「每条机位都有视锥」要求至少一条静态机位（带 rig 的副本
//     有意不进 marks，走运镜轨迹形态），m=2 静+动让几何断言有锚。
//
// 判据映射：lane1 kind='angle' azRel=90；lane2 kind='rig'（不进 marks）。

export default {
  id: 'reveal_two',
  name: '揭示双人',
  description: '侧向宽框静置半窗 → reveal 拉远升高：先建立后打破，环境与尺度在后半窗展开。',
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
      frameBoth: true,      // 双人同框：两镜均按间距显式钉距，B 不再出画
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'WIDE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 7.5,
      framex: 0.15,
      azRelDeg: 90,
      frameBoth: true,
      rig: 'reveal',        // 同位起拉远升高，位置连续
      durationFraction: 0.5,
    },
  ],
};
