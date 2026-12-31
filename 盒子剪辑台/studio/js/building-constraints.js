/**
 * building-constraints.js — 约束检查器模块
 *
 * 判断一条文法规则的约束条件是否适用于当前盒子。
 * 纯函数实现，零项目依赖。
 *
 * 约束条件格式（JSON 可序列化的纯数据）：
 *   { "dx%3==0": true }          // 原子条件
 *   { "all": [c1, c2] }          // 组合：全部满足
 *   { "any": [c1, c2] }          // 组合：任一满足
 *   { "ELSE": true }             // 兜底，恒真
 */

/**
 * 解析条件字符串为结构化对象
 * @param {string} condStr - 条件表达式，如 "dx>=8"、"dx%3==0"、"ELSE"
 * @returns {{field:string, op:string, value:number|number[]}|null}
 *   - "dx>=8"     → {field:'dx', op:'>=', value:8}
 *   - "dx%3==0"   → {field:'dx', op:'%==', value:[3,0]}
 *   - "ELSE"      → {field:'ELSE', op:'always', value:true}
 *   - 无法解析    → null
 */
export function parseCondition(condStr) {
  if (condStr === 'ELSE') {
    return { field: 'ELSE', op: 'always', value: true };
  }

  // 取模条件：dx%N==R 或 dx%N!=R
  const modMatch = condStr.match(/^(d[xyz])%(\d+)(==|!=)(\d+)$/);
  if (modMatch) {
    return {
      field: modMatch[1],
      op: '%' + modMatch[3],           // '%==' 或 '%!='
      value: [parseInt(modMatch[2], 10), parseInt(modMatch[4], 10)],
    };
  }

  // 比较条件：dx>=8（右值为数字）或 dx>dz（右值为另一个尺寸字段）
  const cmpMatch = condStr.match(/^(d[xyz])(>=|<=|==|!=|>|<)(d[xyz]|-?\d+)$/);
  if (cmpMatch) {
    const rhs = cmpMatch[3];
    const isField = /^d[xyz]$/.test(rhs);
    return {
      field: cmpMatch[1],
      op: cmpMatch[2],
      value: isField ? rhs : parseInt(rhs, 10),
      rhsIsField: isField,
    };
  }

  return null;
}

/**
 * 对盒子求值单个原子条件字符串
 * @param {object} box
 * @param {string} condStr
 * @returns {boolean}
 */
function evaluateAtomic(box, condStr) {
  const parsed = parseCondition(condStr);
  if (!parsed) return false; // 未知条件名 → 安全失败

  if (parsed.field === 'ELSE') return true;

  const lhs = box.size[parsed.field];
  if (lhs === undefined) return false;

  // 右值：可能是数字，也可能是另一个尺寸字段名
  const rhs = parsed.rhsIsField ? box.size[parsed.value] : parsed.value;
  if (rhs === undefined) return false;

  switch (parsed.op) {
    case '>=': return lhs >= rhs;
    case '<=': return lhs <= rhs;
    case '>':  return lhs > rhs;
    case '<':  return lhs < rhs;
    case '==': return lhs === rhs;
    case '!=': return lhs !== rhs;
    case '%==': return lhs % parsed.value[0] === parsed.value[1];
    case '%!=': return lhs % parsed.value[0] !== parsed.value[1];
    default: return false;
  }
}

/**
 * 判断盒子是否满足约束条件
 * 支持原子条件、all 组合、any 组合；未知条件名返回 false（安全失败）。
 *
 * @param {object} box
 * @param {object} [constraint] - 约束条件对象，缺省/空 = 恒满足
 * @returns {boolean}
 */
export function checkConstraint(box, constraint) {
  if (!constraint) return true;

  // all 组合：所有子条件都满足
  if (Array.isArray(constraint.all)) {
    return constraint.all.every((sub) => checkConstraint(box, sub));
  }

  // any 组合：任一子条件满足
  if (Array.isArray(constraint.any)) {
    return constraint.any.some((sub) => checkConstraint(box, sub));
  }

  // 平铺对象：所有 key 对应的原子条件都必须满足（隐式 AND）
  for (const key of Object.keys(constraint)) {
    if (!evaluateAtomic(box, key)) return false;
  }
  return true;
}

/**
 * 从规则数组中过滤出约束满足的规则，按原顺序返回。
 * 规则格式：{ label, constraint?, action, weight?, children? }
 * 没有 constraint 字段的规则视为恒满足。
 *
 * @param {object} box
 * @param {object[]} rules
 * @returns {object[]}
 */
export function filterRules(box, rules) {
  return rules.filter((rule) => checkConstraint(box, rule.constraint));
}
