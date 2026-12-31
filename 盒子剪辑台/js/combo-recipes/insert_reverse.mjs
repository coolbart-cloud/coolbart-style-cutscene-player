// js/combo-recipes/insert_reverse.mjs
// 配方：插入正反打（原 42 §7.4 乙级 #6，第58轮甲化重设计）。
//
// 六元组：n=2 ｜ over=有 ｜ azRel=—/0/— ｜ 静 ｜ rig=无 ｜ m=3 ｜ 剪辑=插入。
//
// 为什么改 m=6 → m=3（用户裁决「不设计新 Node」）：原设计的六镜结构
// （正打→插入→反打→正打→插入→反打）需要 m=6 轨位，而轨位固定 1–4、
// rank=100+lane 的叠放模型按四条设计（42 §7.5）。甲化重设计保留插入结构的
// 镜头语言，把序列压进三镜：正打 → 插入 → 反打。插入结构的本质是
// 「在双向对切之间插一张与双方都不同景别的镜」，三镜已经成立。
//
// 镜头语言：
//   lane1 正打：过肩拍 lead（over=support）。
//   lane2 插入：听者（support）面部大特写（EXTREME_CLOSE_UP，azRel=0 满正面）。
//     插入镜与前后两镜景别差最大，剪辑上才「插得进去」——这是 30° 规则的正面用法。
//   lane3 反打：过肩拍 support（over=lead）。
// 播放顺序 = lane 升序：正打 1/3 窗 → 插入中 1/3 → 反打尾 1/3。
//
// 物体插入（手部/道具细节）需要道具体系承载，在「不加 Node」约束下不做；
// 当前插入取「听者面部大特写」形态。道具体系落地后可另立物体插入配方，
// 本文件的插入 lane 换 shotType 与 subject 即可，结构不变。

export default {
  id: 'insert_reverse',
  name: '插入正反打',
  description: '正打 → 听者大特写插入 → 反打：在双向对切之间插一张异景别镜，30° 规则的正面用法。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.35,
      fovFloor: 10,
      framex: 0.30,
      anchor: 'head',
      azRelDeg: null,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'EXTREME_CLOSE_UP',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: null,
      frameH: 1.3,          // 大特写：眉眼级别（距离 1.2 格档）
      framex: 0.25,
      azRelDeg: 0,          // 满正面：插入镜读表情，不看关系
      durationFraction: 0.66,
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
      anchor: 'head',
      azRelDeg: null,
      durationFraction: 0.33,
    },
  ],
};
