// js/combo-recipes/power_angle.mjs
// 配方：仰俯强弱（甲·#13，第58轮建）——角度维（仰/俯）从零到一。
//
// 六元组：n=2 ｜ over=无 ｜ azRel=0 ｜ 静 ｜ rig=无 ｜ m=2 ｜ 剪辑=交替。
//
// 镜头语言：权力不对等对话。仰拍强化力量（LOW_ANGLE，机位低、目标点略高），
// 俯拍强化脆弱（HIGH_ANGLE，机位高、目标点略低）。一仰一俯交替 =
// 同一场对话里两个角色被钉在不对称的视觉地位上——这是角度语法最纯粹的用法。
//
// 景别档（既有词表，此前零配方使用）：
//   LOW_ANGLE：距离 4.0、elevation bias -2.5、目标高 +0.5（cinematic-grammar.js 三表）。
//   HIGH_ANGLE：距离 6.0、elevation bias +3.5、目标高 -0.5。
//
// 间距约束（诚实登记）：机位沿轴摆位，HIGH_ANGLE 距离 6.0 > 默认间距 5 ⇒
// 相机越过对方头顶，对方会以近前景入画。仰俯强弱适合间距 ≥7 的组；
// 间距小先拉大站位，或出片后用 dist 滑杆收近。这不是缺陷，是角度镜的
// 真实调度约束（实拍同样要求给仰俯镜留纵深）。
//
// 判据映射：kind='angle' azRel=0 —— 正对贴轴（G7b）；仰俯改变的是高度不改变
// 轴向距离，俯视几何断言不受影响。

export default {
  id: 'power_angle',
  name: '仰俯强弱',
  description: '仰拍主导者 + 俯拍弱势方交替：权力不对等钉进视觉地位。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'LOW_ANGLE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 3.2,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'HIGH_ANGLE',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 3.2,
      framex: 0.15,
      azRelDeg: 0,
      durationFraction: 0.5,
    },
  ],
};
