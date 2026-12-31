/**
 * building-grammar.js — 递归分割文法引擎（Box-Split Grammars）
 *
 * 查表 → 约束过滤 → 加权选规则 → 执行动作 → 递归主循环。
 * 纯函数实现，零项目依赖（除 building-box / building-constraints），ESM 格式。
 *
 * 规则表 JSON 格式见同目录文档。引擎只负责收集终端放置请求（terminals），
 * 不实际放置方块（由阶段4 building-terminals.js 处理）。
 */

import {
  split,
  reorient,
  repeat,
} from './building-box.js?v=202612292140';
import {
  filterRules,
} from './building-constraints.js?v=202612292140';

/**
 * mulberry32 — 可复现伪随机数生成器
 * @param {number} seed
 * @returns {function(): number} 返回 [0,1)
 */
export function createRng(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 按 weight 加权随机选择一条规则
 * @param {object[]} rules - 已过滤的适用规则
 * @param {function(): number} rng - 返回 [0,1) 的函数
 * @returns {object} 选中的规则
 */
export function weightedRandom(rules, rng) {
  let total = 0;
  for (const r of rules) {
    const w = r.weight != null ? r.weight : 1.0;
    total += w;
  }
  // 总权重<=0 时退化为均匀选择
  if (total <= 0) {
    return rules[Math.floor(rng() * rules.length)];
  }
  let pick = rng() * total;
  for (const r of rules) {
    const w = r.weight != null ? r.weight : 1.0;
    pick -= w;
    if (pick < 0) return r;
  }
  // 浮点兜底
  return rules[rules.length - 1];
}

/**
 * 加载并校验规则表，返回引擎实例
 * @param {object} rulesJSON - 解析后的规则表对象（不是 JSON 字符串）
 * @returns {object} GrammarEngine
 */
export function loadRules(rulesJSON) {
  if (!rulesJSON || typeof rulesJSON !== 'object' || Array.isArray(rulesJSON)) {
    throw new Error('loadRules: rulesJSON 必须是对象');
  }
  if (!rulesJSON.rules || typeof rulesJSON.rules !== 'object' || Array.isArray(rulesJSON.rules)) {
    throw new Error('loadRules: 缺少 rules 对象');
  }
  if (!Array.isArray(rulesJSON.terminals)) {
    throw new Error('loadRules: terminals 必须是数组');
  }
  for (const [label, ruleList] of Object.entries(rulesJSON.rules)) {
    if (!Array.isArray(ruleList)) {
      throw new Error(`loadRules: 标签 "${label}" 的规则必须是数组`);
    }
    for (const rule of ruleList) {
      if (!rule.action) {
        throw new Error(`loadRules: 标签 "${label}" 下存在缺少 action 字段的规则`);
      }
    }
  }
  return {
    version: rulesJSON.version || '1.0',
    type: rulesJSON.type || 'unknown',
    description: rulesJSON.description || '',
    maxDepth: rulesJSON.maxDepth != null ? rulesJSON.maxDepth : 20,
    terminals: [...rulesJSON.terminals],
    rules: rulesJSON.rules,
  };
}

/**
 * 返回所有非终结符标签（rules 的 key）
 * @param {object} engine
 * @returns {string[]}
 */
export function listNonTerminals(engine) {
  return Object.keys(engine.rules);
}

/**
 * 返回终端符号列表
 * @param {object} engine
 * @returns {string[]}
 */
export function listTerminals(engine) {
  return [...engine.terminals];
}

/** 连续 rename 的安全上限（防止自引用 rename 无限递归） */
const MAX_CONSECUTIVE_RENAMES = 10;

/**
 * 递归分割主循环
 * @param {object} engine
 * @param {object} startBox - 起始盒子
 * @param {string} startLabel - 起始标签
 * @param {object} [options] - { seed?, maxDepth?, rng? }
 * @returns {{blocks: object[], terminals: object[], trace: object[], warnings: string[]}}
 */
export function generate(engine, startBox, startLabel, options) {
  const opts = options || {};
  const rng = opts.rng || (opts.seed != null ? createRng(opts.seed) : Math.random);
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : engine.maxDepth;

  const terminals = [];
  const trace = [];
  const warnings = [];
  const blocks = []; // 阶段4处理，此阶段为空数组

  const terminalSet = new Set(engine.terminals);

  function expand(box, label, depth, consecutiveRenames) {
    // 深度保护
    if (depth > maxDepth) {
      warnings.push(`深度保护: depth=${depth} 超过 maxDepth=${maxDepth}，停止展开标签 "${label}"`);
      return;
    }
    // 连续 rename 保护（rename 不增加深度，需独立计数）
    if (consecutiveRenames > MAX_CONSECUTIVE_RENAMES) {
      warnings.push(`深度保护: 连续rename ${consecutiveRenames} 次仍未产生新空间，停止展开标签 "${label}"（可能存在递归循环）`);
      return;
    }
    // 标签本身是终端符号 → 记录放置请求
    if (terminalSet.has(label)) {
      terminals.push({ box, terminal: label });
      return;
    }
    // 查规则表
    const rules = engine.rules[label];
    if (!rules || rules.length === 0) {
      warnings.push(`无规则: 标签 "${label}" 在规则表中没有任何规则`);
      return;
    }
    // 约束过滤
    const applicable = filterRules(box, rules);
    if (applicable.length === 0) {
      warnings.push(`无适用规则: 标签 "${label}" 的所有规则约束均不满足当前盒子 (dx=${box.size.dx}, dy=${box.size.dy}, dz=${box.size.dz})`);
      return;
    }
    // ELSE优先级：如果有非ELSE规则满足约束，排除ELSE兜底规则（只做加法）
    const nonElse = applicable.filter(r => !(r.constraint && r.constraint.ELSE === true));
    const candidates = nonElse.length > 0 ? nonElse : applicable;
    // 加权随机选规则
    const rule = weightedRandom(candidates, rng);
    // 记录展开轨迹
    trace.push({
      label,
      ruleName: rule.name || '(unnamed)',
      depth,
      boxOrigin: { ...box.origin },
      boxSize: { ...box.size },
    });

    // 执行动作
    switch (rule.action) {
      case 'split': {
        if (!rule.children || rule.children.length !== rule.sizes.length) {
          warnings.push(`规则 "${rule.name}": split 的 children 长度必须等于 sizes 长度`);
          return;
        }
        const children = split(box, rule.axis, rule.sizes);
        for (let i = 0; i < children.length; i++) {
          children[i].label = rule.children[i];
          expand(children[i], children[i].label, depth + 1, 0);
        }
        break;
      }
      case 'repeat': {
        const children = repeat(box, rule.axis, rule.count);
        for (const child of children) {
          child.label = rule.child;
          expand(child, rule.child, depth + 1, 0);
        }
        break;
      }
      case 'reorient': {
        const newBox = reorient(box, rule.orientation || {});
        newBox.label = rule.child;
        expand(newBox, rule.child, depth + 1, 0);
        break;
      }
      case 'rename': {
        box.label = rule.to;
        expand(box, rule.to, depth, consecutiveRenames + 1);
        break;
      }
      case 'terminal': {
        terminals.push({
          box,
          terminal: rule.terminal,
          material: rule.material,
          params: rule.params,
        });
        break;
      }
      default: {
        warnings.push(`规则 "${rule.name}": 未知 action "${rule.action}"`);
      }
    }
  }

  expand(startBox, startLabel, 0, 0);

  return { blocks, terminals, trace, warnings };
}
