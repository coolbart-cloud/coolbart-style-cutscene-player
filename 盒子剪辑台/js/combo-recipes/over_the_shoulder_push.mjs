// js/combo-recipes/over_the_shoulder_push.mjs
// 配方：过肩推进（甲·#4）——与 reverse 只差第 5 项（每镜镜内运动 rig）。
//
// 六元组：n=2 ｜ over=有 ｜ azRel=—（过肩走角差联立）｜ 静 ｜ rig=有 ｜ m=4 ｜ 剪辑=交替。
//
// 镜头语言：对话情绪升温。前两镜在过肩机位上缓推（dolly_in），把观众「压近」两人；
// 后两镜收成静态过肩特写，止在情绪顶点。推进只给前两镜 —— 全程都在推会让后两镜
// 无处可去，也与「逐镜收近」的交替节奏重复。
//
// rig 声明（第57轮）：lane.rig 是配方九字段之外的第 10 个可选字段。它原样进
// applyRecipe 产出的 spec.rig，由应用端 setCameraParam('rig') 落到副本节点，
// 宏行侧写 rig=。取值必须是 CAMERA_RIG_ACTIONS 的键（此处 dolly_in「推」）。
// 判据侧：带 rig 的副本机位随时间移动，computeCopyCamMarkers 有意跳过
// （if (cam.rig) continue），它们以运镜轨迹形态画在小地图上 —— 所以本配方
// 只把 lane 1/2 声明为 rig，lane 3/4 保持静态，机位点判据仍有数据可验。
//
// frameH 前两镜 3.3 与 reverse 相同；后两镜 2.6（过肩特写，比正反打的
// CLOSE_UP 1.87 略松，因为过肩者还要占画面一角）。

export default {
  id: 'over_the_shoulder_push',
  name: '过肩推进',
  description: '过肩缓推×2 + 过肩特写×2：前两镜 dolly_in 压近，后两镜静态收顶。',
  needsMembers: 2,
  lanes: [
    {
      lane: 1,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.6,          // 推进起步：近景过肩（原 3.3 在 v4 下是全身远景）
      fovFloor: 10,
      anchor: 'head',
      framex: 0.30,
      azRelDeg: null,       // 过肩镜方位由角差联立解出
      rig: 'dolly_in',      // 镜内缓推
      durationFraction: 1.0,
    },
    {
      lane: 2,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: 'lead',
      frameH: 1.6,
      fovFloor: 10,
      anchor: 'head',
      framex: 0.30,
      azRelDeg: null,
      rig: 'dolly_in',
      durationFraction: 0.75,
    },
    {
      lane: 3,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'lead',
      sourceRole: 'lead',
      overRole: 'support',
      frameH: 1.25,
      fovFloor: 10,
      anchor: 'head',
      framex: 0.30,
      azRelDeg: null,
      rig: null,            // 静态过肩特写
      durationFraction: 0.5,
    },
    {
      lane: 4,
      shotType: 'OVER_SHOULDER',
      subjectRole: 'support',
      sourceRole: 'support',
      overRole: 'lead',
      frameH: 1.25,
      fovFloor: 10,
      anchor: 'head',
      framex: 0.30,
      azRelDeg: null,
      rig: null,
      durationFraction: 0.25,
    },
  ],
};
