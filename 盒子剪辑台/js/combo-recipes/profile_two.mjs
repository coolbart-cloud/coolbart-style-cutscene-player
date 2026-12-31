// js/combo-recipes/profile_two.mjs
// 配方：侧面对话（甲·#3）——与 two_shot_dialogue 只差 azRel（六元组第 3 项取 90）。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=90（正侧）｜ 静 ｜ rig=无 ｜ m=4 ｜ 剪辑=交替。
//
// 镜头语言：侧面双人对话（profile shot）。机位放在关系轴的侧向正上方——
// 从「两人连线的延长线侧面」拍，两人各以正侧脸相对，同框感与对峙感最强。
// 这是喜剧、相声、谈判场景的经典机位。
//
// 几何后果（判据按此验）：azRel=90 时机位到轴的有符号距离 |v| = distToSubject·sin(90°)
// = distToSubject —— 四台机位离轴最远，是所有单人策略中「最侧面」的一档。
// P-minimap-geometry 的 G7b 用这个恒等式验：| |v| − dist·sin(azRel) | ≤ 0.15 格。
//
// framex 取 0.25：侧面对话的主体天然偏画面一侧（脸朝向的另一侧留白），
// 偏心量比正对档（0.15）大，比过肩档（0.20）略强，因为侧面构图没有过肩者压边。

export default {
  id: 'profile_two',
  name: '侧面对话',
  description: '双人侧面对话：正侧脸中景×2 + 特写×2，机位在轴侧向，同框对峙感最强。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.2,
      framex: 0.25,
      azRelDeg: 90,         // 正侧脸
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.2,
      framex: 0.25,
      azRelDeg: 90,
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 2.0,
      framex: 0.30,
      azRelDeg: 90,
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 2.0,
      framex: 0.30,
      azRelDeg: 90,
      durationFraction: 0.25,
    },
  ],
};
