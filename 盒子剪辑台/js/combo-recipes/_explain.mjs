// js/combo-recipes/_explain.mjs
// 组合机位配方解释器（第57轮建，第51轮同步配方格式）。
//
// 输入：两个角色 + 谁主谁从（走磁力规则推）+ 站位。
// 输出：对应配方文件内容（标准 .mjs default export 格式）。
//
// 用法（Node CLI）：
//   node js/combo-recipes/_explain.mjs --lead=A --support=B --lead-pos=-3,15,0 --support-pos=0,15,0
//
// 用法（编程调用）：
//   import { explainRecipe } from './_explain.mjs?v=202612292140';
//   const recipe = explainRecipe({ leadId: 'A', supportId: 'B', leadPos: {x:-3,z:0}, supportPos: {x:0,z:0} });
//
// 设计原则：不重写机位数学。主从由调用方传入（或按磁力规则：选中者=lead，未选中时靠前=lead）。
//   本模块只做「站位 → 配方声明」的翻译，坐标实际由应用器 computeAxis + resolveShotPose 算。
//
// ── 第51轮同步（与 reverse.mjs 对齐）──
//   本文件此前产出的是第48轮之前的配方格式：四条 lane 只有 anchor / azFromAxis，
//   缺 sourceRole，缺 frameH / framex / azRelDeg。用它生成的配方交给 applyRecipe，
//   会得到「anchor 与 frameH 双套距离规则」和「四副本认错父亲」。三处一并改：
//     ① 删 anchor / azFromAxis（理由见 reverse.mjs 头注）；
//     ② 补 sourceRole（第48轮·2→3 逆问题）；
//     ③ 补 frameH / framex / azRelDeg（构图三量，见 `42` §2）。
//   本文件只是生成器，判定配方好坏的是 判据/P-combo-recipes.mjs，不要在这里加校验。

import { computeAxis } from '../cinematic-grammar.js?v=202612292140';

/** 过肩镜的画面高（格）：主体约半身，过肩者只露肩与后脑。 */
const OTS_FRAME_H = 3.3;
/** 过肩镜偏心幅值：主体略偏中，给过肩者的肩让出一侧。 */
const OTS_FRAME_X = 0.20;
/** 特写镜的画面高（格）：一个头 + 一点肩。 */
const CU_FRAME_H = 1.87;
/** 特写镜偏心幅值：三分线。 */
const CU_FRAME_X = 0.33;
/** 特写镜相对偏转角（度）：四分之三脸。0=正脸，90=正侧脸。 */
const CU_AZ_REL_DEG = 30;

/**
 * 解释配方：给定两角色站位与主从，产出标准配方对象。
 *
 * @param {object} args
 * @param {string} args.leadId     主角色 id
 * @param {string} args.supportId  从角色 id
 * @param {{x:number,z:number}} args.leadPos    主角色站位
 * @param {{x:number,z:number}} args.supportPos 从角色站位
 * @returns {{id:string,name:string,description:string,needsMembers:number,lanes:Array}}
 */
export function explainRecipe({ leadId, supportId, leadPos, supportPos }) {
  if (!leadId || !supportId) throw new TypeError('explainRecipe: leadId/supportId 必填');
  if (!leadPos || !supportPos) throw new TypeError('explainRecipe: leadPos/supportPos 必填');

  // 站位关系分析：算出轴线与两个半平面法向，仅供 CLI 打印，不写入配方。
  // 注意：配方不携带方位。方位由 applyRecipe 按当场站位 + 组级 side 解，见 `42` §3。
  const ax0 = Number(leadPos.x) || 0;
  const az0 = Number(leadPos.z) || 0;
  const bx0 = Number(supportPos.x) || 0;
  const bz0 = Number(supportPos.z) || 0;
  const separated = (bx0 - ax0) ** 2 + (bz0 - az0) ** 2 > 1e-6;

  let axisInfo = null;
  if (separated) {
    const { axis, normal, left } = computeAxis({ x: ax0, z: az0 }, { x: bx0, z: bz0 });
    axisInfo = { axis, normal, left };
  }

  // 产出标准配方（正反打结构：2 过肩 + 2 特写，同尾叠层）
  const recipe = {
    id: 'reverse',
    name: '正反打',
    description: `双人对话经典正反打（主=${leadId} / 从=${supportId}）：过肩×2 + 特写×2，同尾叠层播放。`,
    needsMembers: 2,
    lanes: [
      {
        lane: 1,
        shotType: 'OVER_SHOULDER',
        subjectRole: 'lead',
        sourceRole: 'lead',
        overRole: 'support',
        frameH: OTS_FRAME_H,
        framex: OTS_FRAME_X,
        azRelDeg: null,
        durationFraction: 1.0,
      },
      {
        lane: 2,
        shotType: 'OVER_SHOULDER',
        subjectRole: 'support',
        sourceRole: 'support',
        overRole: 'lead',
        frameH: OTS_FRAME_H,
        framex: OTS_FRAME_X,
        azRelDeg: null,
        durationFraction: 0.75,
      },
      {
        lane: 3,
        shotType: 'CLOSE_UP',
        subjectRole: 'lead',
        sourceRole: 'lead',
        overRole: null,
        frameH: CU_FRAME_H,
        framex: CU_FRAME_X,
        azRelDeg: CU_AZ_REL_DEG,
        durationFraction: 0.5,
      },
      {
        lane: 4,
        shotType: 'CLOSE_UP',
        subjectRole: 'support',
        sourceRole: 'support',
        overRole: null,
        frameH: CU_FRAME_H,
        framex: CU_FRAME_X,
        azRelDeg: CU_AZ_REL_DEG,
        durationFraction: 0.25,
      },
    ],
  };

  // 附站位分析报告（不写入配方文件，仅供 CLI 打印）
  recipe._analysis = {
    leadId,
    supportId,
    separated,
    axis: axisInfo,
    relation: separated ? '两人有真实站位关系，轴线与半平面可解' : '两人重合/无站位，半平面不可解，配方按 side 直读',
  };

  return recipe;
}

/**
 * 把配方对象序列化为 .mjs 文件文本（export default ...）。
 * @param {object} recipe  explainRecipe 的输出
 * @returns {string}  可直接写盘的 .mjs 文件内容
 */
export function recipeToMjs(recipe) {
  const { _analysis, ...clean } = recipe;
  return `// 自动生成的组合机位配方（_explain.mjs）
// 主: ${recipe._analysis?.leadId || '?'} / 从: ${recipe._analysis?.supportId || '?'}
export default ${JSON.stringify(clean, null, 2)};
`;
}

// CLI 入口
if (process.argv[1] && process.argv[1].endsWith('_explain.mjs')) {
  const args = Object.fromEntries(
    process.argv.slice(2).map(a => {
      const m = a.match(/^--([^=]+)=(.*)$/);
      return m ? [m[1], m[2]] : [a, true];
    })
  );
  const leadPos = (args['lead-pos'] || '0,15,0').split(',').map(Number);
  const supportPos = (args['support-pos'] || '0,15,0').split(',').map(Number);
  const recipe = explainRecipe({
    leadId: args['lead'] || 'A',
    supportId: args['support'] || 'B',
    leadPos: { x: leadPos[0], z: leadPos[2] },
    supportPos: { x: supportPos[0], z: supportPos[2] },
  });
  console.log(recipeToMjs(recipe));
}
