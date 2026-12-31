// js/combo-recipes/arc_two.mjs
// 配方：环绕双人（甲·#15，第58轮建）——环绕（orbit）维从零到一。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=90 ｜ 静位动镜 ｜ rig=arc ｜ m=2 ｜ 剪辑=静→动。
//
// 镜头语言：先静止建立双人关系，后机位绕主体弧线环绕（arc 档，
// CAMERA_RIG_ACTIONS.arc，family='orbit'）。环绕把「静态的关系图」转成
// 「动态的关系场」——背景与轴线持续旋转，仪式感与张力随弧线累积。
// 环绕中对方随角度入画出画，是这一语法的固有特征，不是缺陷。
//
// 静→动结构（m=2）的理由与 reveal_two 相同：① 全程动没有建立参照；
// ② lane2 轨迹起点 = lane1 机位，切换位置连续不跳切；③ 判据 G4a 需要
// 至少一条静态机位锚。
//
// frameH 7.0（MEDIUM 距离 5 格 → fov≈70°，贴 75° 钳制线）：环绕是大范围
// 运动，宽视野才能在弧线各相位把两人留在画面里。
//
// 判据映射：lane1 kind='angle' azRel=90；lane2 kind='rig'（不进 marks）。

export default {
  id: 'arc_two',
  name: '主角环绕（弧线）',
  description: '侧向中景静置半窗（此时 B 同框）→ 绕 lead 弧线环绕：动态环绕段只拍 lead 单人，B 不入主镜。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 7.0,
      framex: 0.15,
      azRelDeg: 90,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 7.0,
      framex: 0.15,
      azRelDeg: 90,
      rig: 'arc',           // 同位起弧线环绕，位置连续
      durationFraction: 0.5,
    },
  ],
};
