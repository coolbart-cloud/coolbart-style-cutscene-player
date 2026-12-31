/**
 * field-extract.cjs — node/act 字段集提取（★ 单一真源，第220轮）
 *
 * 存在理由（消除三份实现的分歧源）
 *   此前「字段全集」判据有三份各自独立的实现：
 *     1) Q159-fields.cjs           ALIAS 9 个，扫 4 个目标文件
 *     2) Q162-snapshot.cjs 内联     ALIAS 6 个，扫 js/cut-player.js
 *     3) Q162-verify-snapshot.cjs  ALIAS 6 个，扫 js/cut-player.js
 *   第220轮实测：**6 别名与 9 别名扫 js/cut-player.js 结果完全相同（均 58 字段，差异为空）**
 *   ⇒ 当前无实际分叉影响；但三份实现是**潜在分歧源**（未来若有人用 `a.xxx`/`camNode.xxx`
 *     写字段，两份就会给出不同结论）。故抽为单一真源。
 *
 * ★★ 边界（重要，勿越界）
 *   `Q162-verify-snapshot.cjs` **刻意不引用本模块** —— 它是「校验方」，必须独立重算字段集，
 *   否则「生成器与校验器同源」会变成同错同绿，交叉校验的价值归零。
 *   本模块只服务于「提取器」一侧（Q159-fields / Q162-snapshot）。
 */

// 变量别名：node 类对象在代码里的可能变量名（取两套实现的并集 9 个）。
// ★ WP14-H：`a` 已移除。WP11/WP12 后 `a` 在 js/cut-player.js 里是 runtime-only 播放事件对象
//   （a.generic / a.playbackPolicy / a.playbackTimeMap），不是持久化节点；把它当 node 别名会把
//   3 个派生态字段误收进 node 字段全集，导致 Q162 生成器 79 字段 vs 校验器 76 字段永久失配。
const ALIAS = ['node', 'act', 'n', 'cameraNode', 'camNode', 'actionDef', 'movementDef', 'camDef'];
const NAME = '[a-zA-Z_][a-zA-Z0-9_]*';
// 赋值算符（排除 == / ===）
const ASSIGN = '(?:=(?!=)|[+\\-*/%|&^]=)(?![=])';

/**
 * 剥注释：块注释直接删；行注释仅当 `//` 前面不是 `:` `"` `` ` `` 时删
 * （避免误伤 http:// 与字符串字面量）。
 */
function strip(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ')
          .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1 ');
}

/**
 * 从已剥注释的代码文本提取字段集。
 * @param {string} code 已 strip 的源码
 * @returns {{write: string[], readOnly: string[]}} 写集（有赋值）与只读集（出现但从不赋值）
 *
 * ★ 单字母过滤（第 3 轮迁移补，2026-10-21）
 *   别名表里有 `n` / `a` / `c` 这类单字母变量名，于是 `n.i`（循环下标）、`a.r`、`c.t`
 *   会被当成 node 字段收进来。实测：
 *     js/cut-player.js → 多出 `i` `r` `t`；cut-player.html → 多出 `d`；js/cinematic.js → 多出 `x` `y` `z`
 *   而基准 `基准/Q162-snapshot.json` 的 63 个字段里**一个单字母都没有**。
 *   加此过滤后，`Q162-snapshot.cjs` 重算 = 63，与基准逐键一致（此前重算 66，基准无法复现）。
 *   判据：node 字段是语义名（camelCase），单字母标识符在这个上下文里必然是循环变量或向量分量。
 */
function extractFields(code) {
  const w = new Set(), r = new Set();
  const reW = new RegExp('\\b(?:' + ALIAS.join('|') + ')\\.(' + NAME + ')\\s*' + ASSIGN, 'g');
  for (const m of code.matchAll(reW)) { if (m[1].length > 1) w.add(m[1]); }
  const reR = new RegExp('\\b(?:' + ALIAS.join('|') + ')\\.(' + NAME + ')(?![a-zA-Z0-9_$])(?!\\s*(?:=(?!=)|[+\\-*/%|&^]=|\\+\\+|--))', 'g');
  for (const m of code.matchAll(reR)) if (!w.has(m[1]) && m[1].length > 1) r.add(m[1]);
  return { write: [...w].sort(), readOnly: [...r].sort() };
}

module.exports = { ALIAS, NAME, ASSIGN, strip, extractFields };
