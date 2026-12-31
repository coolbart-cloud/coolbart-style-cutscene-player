// js/combo-recipes/vertigo_point.mjs
// 配方：希区柯克主观点（甲·#16，第58轮建）——复合运镜（dolly_zoom）维从零到一。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静位动镜 ｜ rig=dolly_zoom ｜ m=2 ｜ 剪辑=静→动。
//
// 镜头语言：先静止建立说话者面部的中近景，后半窗起希区柯克变焦
// （dolly_zoom 档：推轨 + 变焦反向的复合运动，机位推近同时 FOV 拉宽，
// 主体大小不变而背景剧变——心理失衡 / 惊觉时刻的专用语法）。
// 主观感来自 azRel=0 的贴轴正对：镜头就是「此刻他眼里的世界在变形」。
//
// 静→动结构（m=2）的理由与 reveal_two/arc_two 相同：建立参照 + 位置连续 +
// 判据静态锚。第104轮修正已把 dolly_zoom 独立成 family='dolly_zoom'
// （机位确实在移动，不能归「机位不动」的 zoom 家族）。
//
// 判据映射：lane1 kind='angle' azRel=0（正对贴轴，G7b）；lane2 kind='rig'。

export default {
  id: 'vertigo_point',
  name: '希区柯克变焦（推拉）',
  description: '中近景静置半窗 → 推轨+反向变焦：主体大小不变、背景剧变；只拍 lead 单人，B 不入主镜，并非主观视角镜头。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'MEDIUM_CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 2.4,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'MEDIUM_CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 2.4,
      framex: 0.15,
      azRelDeg: 0,
      rig: 'dolly_zoom',    // 同位起推轨+反向变焦，位置连续
      durationFraction: 0.5,
    },
  ],
};
