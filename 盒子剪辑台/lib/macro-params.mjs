/**
 * macro-params.mjs — 从 js/macro-system.js 机械提取宏语言参数清单
 * ============================================================
 * ★ 归属层：**产品层**（`盒子剪辑台/lib/`），不是判据层私有工具。
 *   理由：这份清单同时是 CLI 的**地址空间定义**（`cli doc ls` 要按它枚举可寻址字段），
 *   判据只是它的消费者之一。曾短暂放在 `判据/lib/`，被 C3「判据目录只允许 基准/ 子目录」
 *   正确拦下——那个拦截是对的，错的是归属判断，不是规则。
 *
 * 存在理由（P-cli-contract-parity 的核心）：
 *   `docs/cli-contract.json` 的 macroGrammar 参数清单**原来是手写字面量数组**，
 *   历史上已漂过一次（键名叫 `cameraParams31`，实际装着 33 项；`moves` 等参数的
 *   「有意排除」只写在注释里，与遗漏在文件形态上无法区分）。
 *   手写契约无法自证准确，必须有一份**从源码派生**的对照物。
 *
 * ★ 本模块只做一件事：给定 macro-system.js 源码，返回「哪个解析函数认哪些参数」。
 *   它不读契约、不做判断，判断留给调用方（判据 / CLI）。这样提取器本身可被单测。
 *
 * ★ 提取口径（三条，缺一条就漏）：
 *   ① `params.match(/NAME\s*=/`  —— 主流写法
 *   ② 正则字面量里的 `\sNAME\s*=` —— `parseDependencyLine` 的 `from=A@6 to=B@6.5` 复合正则
 *   ③ 正则字面量里的 `NAME\s*=`  —— 行首无分隔的写法
 *   三种合并去重。**不做「已知参数白名单过滤」**——过滤就等于把答案写死，
 *   那正是「例子当方法论」：白名单外的新参数会被静默忽略。
 *
 * ★ 必须在扫正则前剥注释：macro-system.js 的注释里大量以 `/easing\s*=\s*([\w]+)/`
 *   形式引用正则作反例说明，不剥就会被当成「解析器能力」，凭空造出参数（实测复现）。
 *
 * ★ 已知边界（如实登记，不假装完整）：
 *   `parseSubtitleLine` 的 `dur=` 写在 `/(?:\s*dur\s*=\s*([\d.]+))?/` 里，
 *   会被口径②命中（前提是 `\s` 侧允许 `*`）。若未来出现「参数名不是标识符」
 *   的语法（如 `@name=`），本提取器会漏，届时应扩展提取器而不是回头改契约。
 */

import fs from 'node:fs';
// 原型污染键清单从护栏层取，不在此复制第二份（rule 9：清单只允许一处字面量）
import { PROTO_KEYS } from '../js/cam-param-guard.js?v=202612292140';

/** 解析函数边界：函数名 → 起始行（1-based）。由 parse-functions 扫描得出，非写死行号。 */
export const PARSE_FUNCTIONS = [
  'parseMacroLanguage',
  'parseCameraLine',
  'parseActionLine',
  'parseDependencyLine',
  'parseEffectLine',
  'parseSubtitleLine',
];

/**
 * 从源码里找出每个 parse* 函数的行区间。
 * 不写死行号（rule 8：禁行号判别）——按 `function NAME(` 定位起点，下一个顶层 function 为终点。
 */
export function locateParseFunctions(src) {
  const lines = src.split('\n');
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    // 顶层函数：行首（可有 export）跟 function，缩进 0
    const m = lines[i].match(/^(?:export\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (m) starts.push({ name: m[1], line: i + 1 });
  }
  const out = {};
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1].line - 1 : lines.length;
    out[starts[i].name] = { from: starts[i].line, to: end };
  }
  // 只保留关心的解析函数（其余函数如 isMovementType / macroToLanguage 不参与参数提取）
  const picked = {};
  for (const name of PARSE_FUNCTIONS) {
    if (out[name]) picked[name] = out[name];
  }
  return picked;
}

/**
 * 剥掉行注释与块注释。
 * 注释里的正则示例不是解析器能力，必须剔除，否则会凭空造出参数。
 * 用空格填充而非删除，保持字符偏移与行结构不变（便于按行调试）。
 */
export function stripComments(src) {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  out = out.replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
  return out;
}

/** 从一段源码里提取所有参数名（三种口径合并） */
export function extractParamsFromSlice(rawSlice) {
  // ★ 必须先剥注释。macro-system.js 的注释里大量以 `/easing\s*=\s*([\w]+)/` 形式引用正则
  //   作为反例说明（例如 :192-194 解释「不要用 kv 格式，否则老正则会吃成 cam.easing」）。
  //   不剥注释，这些**举例用的正则**会被当成「解析器能识别的能力」，凭空造出 key/easing
  //   在场景段可用的假象。这就是典型的「例子当方法论」：反例文本被读成了能力声明。
  const slice = stripComments(rawSlice);
  const names = new Set();

  // 口径①：params.match(/NAME\s*=/  （含 /\\bNAME\s*=/ 变体）
  //   ★ 必须用 (?:\\b)? 而不是 \\?b?——后者会把以 b 开头的参数名（blend/blend2d）的首字母
  //     吃掉，产出 `lend` / `lend2d` 这种源码里根本不存在的伪参数（实测已复现）。
  for (const m of slice.matchAll(/params\.match\(\s*\/(?:\\b)?([A-Za-z_$][\w$]*)\\s\*[=:]/g)) {
    names.add(m[1]);
  }

  // 口径②③：扫所有正则字面量，提取其中的 `\sNAME\s*=` 与 `NAME\s*=`
  // 只扫 `/.../ ` 形式（不含 flags 内的斜杠，够用且不误伤除号）
  for (const rx of slice.matchAll(/\/(?:[^/\\\n]|\\.)+\/[gimsuy]*/g)) {
    const body = rx[0];
    // `\sNAME\s*=` / `\s+NAME\s*=` / `\s*NAME\s*=`
    //   ★ 两处 `\\s` 后面都要允许 `*` / `+`：
    //     · 分隔符侧：字幕行写作 `(?:\s*dur\s*=\s*...)`，只认 `\s+` 会漏掉 dur。
    //     · 等号侧：源码里 `\s*=` 是字面 `\s` + `*` + `=`，写成 `\\s*[=:]` 会要求
    //       `\s` 之后立刻是 `=`，把 `*` 卡住 ⇒ 整个匹配失败（实测：to/on/delay/dur 全漏）。
    for (const m of body.matchAll(/\\s[*+]?([A-Za-z_$][\w$]*)\\s\*?[=:]/g)) {
      names.add(m[1]);
    }
    // `NAME\s*=` 在正则体开头或捕获组开头（`\s*` 同样是字面 `\s` + `*`）
    for (const m of body.matchAll(/(?:^\/|\()([A-Za-z_$][\w$]*)\\s\*?[=:]/g)) {
      names.add(m[1]);
    }
  }

  // 过滤正则语法噪声（不是参数名，是正则自身的构造关键字）
  const NOISE = new Set(['g', 'i', 'm', 's', 'u', 'y', 'd', 'v']);
  for (const n of [...names]) {
    if (NOISE.has(n)) names.delete(n);
  }
  return [...names].sort();
}

/**
 * 主入口：给定 macro-system.js 路径，返回
 *   { functions: { 函数名: {from,to,params:[...]} }, byFunction: {参数名: [函数名...]}, all: [...] }
 */
export function extractMacroParams(sourcePath) {
  const src = fs.readFileSync(sourcePath, 'utf8');
  const lines = src.split('\n');
  const located = locateParseFunctions(src);
  const functions = {};
  const byFunction = {};
  for (const [name, range] of Object.entries(located)) {
    const slice = lines.slice(range.from - 1, range.to).join('\n');
    const params = extractParamsFromSlice(slice);
    functions[name] = { from: range.from, to: range.to, params };
    for (const p of params) {
      (byFunction[p] || (byFunction[p] = [])).push(name);
    }
  }
  const all = Object.keys(byFunction).sort();
  return { functions, byFunction, all };
}

/**
 * ── 宏短名 ⇄ node 长名 别名表 ─────────────────────────────────────
 * 为什么必须有一张显式表：宏语言里作者写的是短名（`az=45`），而 node 对象与
 * `CAM_NODE_FIELD_WHITELIST` 用的是长名（`azimuth`）。同一个字段两个名字，
 * 不加映射的话 CLI 会出现「`doc get cam#0.az` 能读到、`doc get cam#0.azimuth` 说没有」
 * 这种看起来像 bug 的正常行为。
 *
 * 表的来源：**机械提取**自 macro-system.js 的 `const XXXMatch = params.match(/SHORT\s*=/)`
 * + `if (XXXMatch) node.LONG =` 配对（16 条全部由此得出，非手写猜测）。
 * `hand_left` / `hand_right` 是唯一的两级映射特例（都落到 `handProps` 的子键），
 * 且值域有 `none`→null、`inherit`→undefined 的语义，必须单独标注。
 *
 * 一致性由 判据/P-cli-contract-parity 的 H 组守住：
 *   · 每个短名必须真在 parserParams 里（否则是凭空的别名）
 *   · 每个长名（非两级路径）必须真在 CAM_NODE_FIELD_WHITELIST 里
 */
export const MACRO_TO_NODE = Object.freeze({
  az: 'azimuth',
  dist: 'distance',
  elev: 'elevation',
  az_end: 'azimuthEnd',
  dist_end: 'distanceEnd',
  elev_end: 'elevationEnd',
  shot: 'shotType',
  angle: 'startAngle',
  dur: 'duration',
  pos: 'position',
  face: 'facing',
  face_start: 'startFacing',
  face_end: 'endFacing',
  nid: 'nodeId',
  seq: 'seqGroup',
  moves: 'isMovement',
  hand_left: 'handProps.left',
  hand_right: 'handProps.right',
});

/** 两级路径（`handProps.left`）的反向不可单值化，显式登记，供 CLI 报错时给正确指引 */
export const TWO_LEVEL_ALIAS = Object.freeze({
  handProps: '在宏语言里 handProps 拆成 hand_left= / hand_right= 两个独立参数（none=空手，inherit=继承）',
});

/** 长名 → 短名（多对一时取先出现的；两级路径不参与） */
export const NODE_TO_MACRO = (() => {
  const o = {};
  for (const [short, long] of Object.entries(MACRO_TO_NODE)) {
    if (long.includes('.')) continue;
    if (!(long in o)) o[long] = short;
  }
  return Object.freeze(o);
})();

/**
 * 把用户输入的字段名归一成「宏文本里的键名」。
 * 接受：宏短名（原样）/ node 长名（转短名）/ 两级路径的父名（报错，给出指引）
 *
 * ★ 必须用 hasOwnProperty 而不是 `key in obj`：`'__proto__' in {}` 恒为 true
 *   （原型链），`obj['__proto__']` 返回 Object.prototype ⇒ 报错信息会变成
 *   「不可直接寻址：[object Object]」这种既不安全也不可读的结果。
 *   这正是 js/cam-param-guard.js 的 PROTO_KEYS 要防的原型污染，本模块不得自己再犯。
 * @returns {{ok:true, key:string} | {ok:false, reason:string}}
 */
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export function toMacroField(field) {
  if (typeof field !== 'string' || !field) return { ok: false, reason: '字段名不能为空' };
  if (PROTO_KEYS.has(field)) {
    return { ok: false, reason: `「${field}」是原型污染键，任何情况下都不允许作为字段名。` };
  }
  if (hasOwn(TWO_LEVEL_ALIAS, field)) {
    return { ok: false, reason: `${field} 在宏文本层不可直接寻址：${TWO_LEVEL_ALIAS[field]}` };
  }
  if (hasOwn(NODE_TO_MACRO, field)) return { ok: true, key: NODE_TO_MACRO[field] };
  return { ok: true, key: field };
}

// 直接运行时打印清单（供人工核对，不写文件）
//   守卫必须容忍 process.argv[1] 不存在（node -e / node --input-type=module -e 场景）。
const _entry = process.argv[1] || '';
if (_entry.endsWith('macro-params.mjs')) {
  const target = process.argv[2] || 'js/macro-system.js';
  const r = extractMacroParams(target);
  for (const [name, info] of Object.entries(r.functions)) {
    console.log(`${name} [${info.from}-${info.to}] (${info.params.length}):`);
    console.log('  ' + info.params.join(', '));
    console.log('');
  }
  console.log('全部参数名 (' + r.all.length + '):');
  console.log(r.all.join(', '));
  console.log('');
  console.log('宏短名 → node 长名 (' + Object.keys(MACRO_TO_NODE).length + ' 条):');
  for (const [s, l] of Object.entries(MACRO_TO_NODE)) console.log('  ' + s.padEnd(12) + '→ ' + l);
}
