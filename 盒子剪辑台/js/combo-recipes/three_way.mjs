// js/combo-recipes/three_way.mjs
// 三人对话 · 配方序列（第59轮·单轴组合方案）。
//
// 为什么是序列不是 lanes：
//   三人三轴需要组级多值 side —— 用户裁决不做多轴系统。三人对话的本质是
//   「动作与两个角色之间的叠加」：每个镜头都是预设，多镜头组合 = 针对特定
//   角色对的预设串行。本文件声明一个 steps 序列，应用端把它展开成时间上
//   串行的多个**双人单轴组**，每段组有自己的 side —— 组级多值 side 完全
//   不需要，零新 Node。
//
// 定场去哪了：
//   主汇流组（type:'group' 的主节点）本身就是一台 converge 主镜头（two_shot
//   不入 lane 表 = 组主节点本身，combo-presets.mjs 头注）。三人组的定场由它
//   承担，序列只铺三段对切 —— 这也守住了 createCopy 的两条硬上限：
//   同源 ≤4 副本、同源同 lane 唯一。三人轮换（每人在一段做 lead、一段做
//   support）时每人动作卡恰好 4 条副本且 lane 集合互补（lead{1,3} ∪
//   support{2,4}），两条上限都恰好满足。
//
// steps 语义：
//   recipe  步骤子配方 id（必须是普通 lanes 配方，不得再是 sequence —— 不嵌套）
//   pair    组内成员索引二元组（应用时按选中汇流组的成员表展开成真实轨 id）
//
// 播放顺序（= 三人对话的覆盖语法）：
//   主组定场 → A,B 对切 → B,C 对切 → C,A 对切（B 是 A/C 的连接者，闭环）
// 三段在主组时长内等分串行，段与段衔接处即硬切点。
export const id = 'three_way';
export const name = '三人对话（序列）';
export const kind = 'sequence';
export const needsMembers = 3;
export const description = '三人对话按覆盖语法串行展开：主组定场 → AB 对切 → BC 对切 → CA 对切。每段一个双人单轴组，段内遵守 180° 规则。';
export const steps = [
  { recipe: 'two_shot_dialogue', pair: [0, 1] },
  { recipe: 'two_shot_dialogue', pair: [1, 2] },
  { recipe: 'two_shot_dialogue', pair: [2, 0] },
];
export default { id, name, kind, needsMembers, description, steps };
