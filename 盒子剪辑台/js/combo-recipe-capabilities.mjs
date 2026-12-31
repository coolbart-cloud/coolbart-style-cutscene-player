/**
 * W8-9b：配方调度能力元数据。
 *
 * 第114轮核查：21 个配方模块原本只有 id/name/description/needsMembers/lanes，
 * forceOtsConverge/spacing/sequenceMode/shotPlanSupport 没有生产者。
 * 本模块只读取配方显式声明的 capabilities/w8；无法从现有代码确定的值一律为 null，
 * 不在服务端或这里硬编码“某类配方一定需要 OTS 收敛”。W7a 间距分类若后续沉淀为
 * 配方侧单一真源，可在 deriveRecipeCapabilities 内追加派生，但必须有判据证据。
 */

export const RECIPE_CAPABILITY_FIELDS = Object.freeze([
  'forceOtsConverge',
  'spacing',
  'sequenceMode',
  'shotPlanSupport',
]);

export function deriveRecipeCapabilities(recipe = {}) {
  const explicit = (recipe && (recipe.capabilities || recipe.w8)) || {};
  const out = {};
  for (const key of RECIPE_CAPABILITY_FIELDS) {
    // 兼容顶层旧声明（如 reverse-close.mjs 的 forceOtsConverge:true）：
    // explicit 未声明该键时回落到 recipe[key]，显式 false 仍优先保留。
    const direct = explicit[key];
    const top = recipe ? recipe[key] : undefined;
    const value = direct !== undefined ? direct : top;
    out[key] = value === undefined ? null : value;
  }
  return out;
}
