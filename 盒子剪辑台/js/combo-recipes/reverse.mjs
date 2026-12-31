// js/combo-recipes/reverse.mjs
// 配方：双人正反打（F1–F4）——第一个配方文件。
//
// 统一配方格式（export default）：
//   { id, name, description, needsMembers, lanes:[ { lane, shotType, subjectRole,
//     overRole, sourceRole, frameH, framex, azRelDeg, durationFraction } ] }
//
// 配方只声明「拍什么角色、什么景别、画面框多高、主体站在画面哪一边」，
// 不写死坐标、不写死角色 id、不写死世界方位。坐标与方位由 applyRecipe 按
// 当场站位与组级半平面解出来（见 `42-多镜头汇流图构建参考原理.md` 第 4 节）。
//
// ── 第51轮：为什么删掉 azFromAxis、anchor，加入 frameH / framex / azRelDeg ──
//
// 改前四条 lane 只声明景别与角色。机位全靠 computeAxis 的「法向 90°」与固定后退量
// 1.6。实跑（第51轮 probe-composition-01.mjs）测出四台机位的主体屏幕横坐标全为
// 0.000 —— 构图零自由度，正反打退化成「四台机位都把人放正中」。
//
// frameH（画面竖直高度，格）：
//   把「这一镜框住多大」从景别名里独立出来。应用器由它反算视野角，
//   于是两人站远站近，画面里的人物大小不变 —— 这才是预设应有的稳定性。
//
// framex（主体屏幕横坐标幅值，正 = 朝组级半平面那一侧）：
//   显式的构图偏心量。0.33 是三分线，0.20 是过肩镜里主体略偏中。
//   实际生效值 = 本值 × 半平面符号，故翻转 side 时四条 lane 同时取反。
//
// azRelDeg（相对正对方向的偏转角，度）：
//   只为单人镜声明。0 = 正对（正脸），30 = 四分之三脸，90 = 正侧脸。
//   改前恒为 90（正侧脸），与 `10` §1「CLOSE_UP 头肩构图、面部表情」直接冲突。
//
// 第101轮 W3：恢复 lane.anchor 声明。旧注释「锚点会 ×0.5 收紧机位距离」已在第33轮失效
//   （resolveShotPose 现为「景别定距离、锚点定看向」：锚点只改 lookAt，距离仍由 frameH 反算的
//   fov/景别决定）。故 anchor 与 frameH/framex 正交：frameH 管框多高、framex 管人站哪、
//   anchor 管看向哪个部位（头/上身）。过肩看向对方头部、特写看向被摄者头部 → anchor:'head'。
//
// sourceRole（第48轮·2→3 逆问题）：
//   「这条 lane 的副本认哪个角色的哪张源动作卡」——这是分配维度。此前配方缺这一维，
//   导致 applyRecipe 只能把同一个 sourceNodeId 发给四条 lane（四副本认错父亲）。
//   配不到时 copyOf=null + sourceMissing:true，**不回落**到另一角色的 nid。
//   注意：三帧（首/中/尾）不是颗粒，是同一颗粒（一张卡 × 一个 ts/te 区间）的 3 个取样点，
//   故本配方不声明任何帧位字段；颗粒身份 = 动作卡 nid，镜头身份 = (copyOf, lane)。
//
// 叠层模型：四条副本同尾收束（group.time+D），从后往前叠，配合 rank=100+lane 遮挡出序列。
// durationFraction = 该 lane 占组时长 D 的尾段比例（1.0=铺满整段，0.25=最后 1/4）。

export default {
  id: 'reverse',
  name: '正反打',
  description: '双人对话经典正反打：开场底镜 → 近景过肩×2 + 胸像特写×2，同尾叠层播放。',
  needsMembers: 2,
  // 组窗口开头保留 17% 给 group 底镜可见开场（D=3s 时约 0.51s）；
  // 未声明该字段的配方保持原起点不变。
  baseLeadFraction: 0.17,
  lanes: [
    {
      lane: 1,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.35,         // 近景过肩：与 reverse_close 胸像档对齐（原 3.3 在 v4 体量下是全身双人）
      fovFloor: 10,         // 宽间距时允许长焦压近，不被 18° 下限强拉回大远景
      anchor: 'head',       // 第101轮 W3：看向主体头部（过肩默认锚点 head 与 LOOK_EYE 同值）
      framex: 0.30,         // 三分线：主体在右中，左缘留给过肩者肩头/后脑遮挡
      azRelDeg: null,       // 过肩镜的方位由「站在过肩者身后 + 横移」解出，不用偏转角
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: 'lead',
      frameH: 1.35,
      fovFloor: 10,
      anchor: 'head',
      framex: 0.30,
      azRelDeg: null,
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'CLOSE_UP',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: null,
      frameH: 1.15,         // 胸像特写：显式钉距 2.0，避免未钉距时按 0.388 缩成 0.73m 大脸
      distance: 2.0,
      anchor: 'head',       // 第101轮 W3：特写看头（anchor 只改 lookAt，不收紧距离）
      framex: 0.33,         // 三分线
      azRelDeg: 30,         // 四分之三脸
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 1.15,
      distance: 2.0,
      anchor: 'head',
      framex: 0.33,
      azRelDeg: 30,
      durationFraction: 0.25,
    },
  ],
};
