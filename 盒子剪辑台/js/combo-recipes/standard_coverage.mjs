// js/combo-recipes/standard_coverage.mjs
// 配方：标准覆盖（甲·#10，第58轮建）——专业覆盖语法的锚点预设。
//
// 六元组：n=2 ｜ over=有（lane2/3）｜ azRel=90/—/30 ｜ 静 ｜ rig=无 ｜ m=4 ｜ 剪辑=定场→交替→收顶。
//
// 镜头语言：一场对话的标准覆盖序列（coverage，对标 shot-list 体系的
// Master → OTS A → OTS B → CU）：
//   lane1 定场主镜头：侧向宽框（azRel=90，机位在轴的半平面侧、正对连线中段），
//     两人同框交代地理关系。主体锚在 lead 上、frameH 7.5 把 support 框进画面
//     —— 引擎没有「中点主体」（subject 缺省回落人物、'center' 返 null 会被
//     静默丢弃，见 cut-player.js:2056 注释），两人同框只能用
//     「单一主体 + 侧向 90° + 大 frameH」表达，这是既有字段内的正解。
//   lane2/3 过肩正反打：与 reverse 同构，交代对话。
//   lane4 说话者特写收顶（azRel=30 四分之三脸）。
// 播放顺序 = lane 升序（rank=100+lane，后起镜压先起镜）：定场 → 对切 → 特写。
// 与 reverse 的差别不是构图参数，是 lane1 的定场职能——覆盖体系以 master 为锚，
// 没有它的覆盖是无根的。42 §7.4 表外新增，与九预设六元组不冲突（多了定场维）。
//
// frameH 7.5 按默认间距 5 格定（对方在主体侧面 5 格，水平半宽需 ≈5.8 格，
// 7.5×1.547/2≈5.8）。组内间距明显更大时用 fov 滑杆收窄或改用 master_wide 调距。

export default {
  id: 'standard_coverage',
  name: '四镜标准覆盖（A 收顶）',
  description: '定场双人宽框 → 过肩正反打×2 → A 收顶特写（四镜版；B 特写不在此配方内）。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'WIDE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 7.5,          // 侧向宽框：两人同框（frameBoth 按间距显式钉距）
      framex: 0.15,         // 主体略偏一侧，给对方留出画面空间
      azRelDeg: 90,         // 机位在轴侧向，正对连线——双人定场的标准几何
      frameBoth: true,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.35,
      fovFloor: 10,
      framex: 0.30,
      azRelDeg: null,       // 过肩镜方位由角差联立解出
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: 'lead',
      frameH: 1.35,
      fovFloor: 10,
      framex: 0.30,
      azRelDeg: null,
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 1.15,         // 胸像特写：显式钉距 2.0，实际画高与帧高口径一致
      distance: 2.0,
      framex: 0.33,
      azRelDeg: 30,         // 四分之三脸收顶
      durationFraction: 0.25,
    },
  ],
};
