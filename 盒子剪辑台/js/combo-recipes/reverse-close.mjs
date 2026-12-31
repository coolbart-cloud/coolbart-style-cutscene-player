// js/combo-recipes/reverse-close.mjs
// 第110轮：近景胸像正反打（电影常见的肩后胸像反打）。
//
// 与 reverse.mjs（远景/全身档，frameH=3.3）成对存在，不替换它：
//   · reverse       = OVER_SHOULDER + frameH 3.3，远景过肩，允许保留空间关系；
//   · reverse-close = OTS_CLOSE     + frameH 1.35 / framex 0.30（W6d-2b：经典三分线胸像）、
//                    fovFloor 12 让 50–85mm 等效焦段不被旧 18° 下限强行拉近压坏前景；
//                    特写 lanes 3/4 收紧到 frameH 1.15，形成「过肩胸像 → 更近特写」递进。
// 走位不在本文件声明：配方只声明构图；时间线走位由
// js/ots-timeline-blocking.mjs 在“按配方出片”落库前规划并迁移节点位置。
// W6e：forceOtsConverge=true 让“按配方出片”强制走单侧全程收敛（一侧不可走时换另一侧），
//       宏文本以 recipe=reverse_close 标记本预设，投递/导入侧对显式 dist/fov 也强制补走位。

export default {
  id: 'reverse_close',
  name: '正反打·近景胸像',
  description: '越过一人肩头看另一人胸像的经典近景正反打；间距过远时强制补单侧走近走位（优先一人走完全程，时间不足会明确跳过，不硬切）。',
  needsMembers: 2,
  forceOtsConverge: true,
  baseLeadFraction: 0.17,
  lanes: [
    {
      lane: 1,
      shotType: 'OTS_CLOSE',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.35,         // W6d-2b 胸像：gap=2.5 ⇒ d=4.75 ⇒ fov≈16.18°（≈84mm，50–85mm 上限内）
      fovFloor: 12,         // 允许 OTS_CLOSE 突破旧 18° 下限；否则求解器会把机位强拉到 3.63 造成前景爆框
      anchor: 'head',
      framex: 0.30,         // 三分线：主体头部中心落在画面右侧约 2/3 线，给左侧过肩者留出空间
      azRelDeg: null,
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'OTS_CLOSE',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: 'lead',
      frameH: 1.35,
      fovFloor: 12,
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
      frameH: 1.15,         // W6d-2b：特写收紧到胸像（原 1.87 头身占比过小，反而不如过肩近）
      distance: 2.0,        // W6d-2b：必须钉距并写盘；否则运行时按 v4ShotDistance(2.0)=0.776 缩放，fov32 会爆框
      anchor: 'head',
      framex: 0.33,
      azRelDeg: 30,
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
