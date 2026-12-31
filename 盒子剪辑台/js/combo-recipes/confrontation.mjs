// js/combo-recipes/confrontation.mjs
// 配方：对峙（甲·#8）——与 two_shot_dialogue 靠第 6 项（m=2）与剪辑结构（单侧）分开。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=2 ｜ 剪辑=单侧。
//
// 镜头语言：对峙只有两台机位，一人一台，正对，强偏心（0.30，三分线偏外）——
// 每一镜里说话者被推到画面边缘，画面另一侧空着「留给对方」，压迫感来自构图
// 而不是剪辑频率。全程只有一刀（中点对切）：前半看 A、后半看 B。
// 与 reverse 的差别不是构图强度（那是参数档），是 m=2 + 单刀：没有过肩、
// 没有特写递进，两台对称机位硬切 —— 这才是「对峙」。
//
// §7.4 的教训（confrontation 初版误判）：如果它只差 frameH/framex，它就是
// reverse 的参数档。它成立的理由是 m=2 与单侧剪辑，配方按此写。

export default {
  id: 'confrontation',
  name: '对峙',
  description: '两台对称正对机位，强偏心，中点单刀对切——压迫感来自构图而非剪辑频率。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.0,
      framex: 0.30,         // 强偏心：主体压边，另一侧留白给对峙方
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.0,
      framex: 0.30,         // roleSign 取反后实际 −0.30：两镜主体各据一边，对称
      azRelDeg: 0,
      durationFraction: 0.5, // m=2 → 切分点 [0.5]：前半 A 后半 B，单刀
    },
  ],
};
