#!/usr/bin/env node
/**
 * P-text-entry.mjs — T1 文本入库（三级创作）的结构与顺序判据。
 *
 * 为什么第17轮重写：
 *   原版 12 条断言里有 5 条是空转。实测五组变异，其中四组（含「转换结果根本不写回
 *   目标窗口」 = 整条功能失效）全绿 12/12，只有双绑那一组能打红。
 *   下列五条已删除，且**不要加回来**——它们不读产品逻辑：
 *     · 旧 T1-2 `_convertWindow` 命中 ≥1 次 —— 定义或调用任一处命中即通过，等于没验。
 *     · 旧 T1-3a `click` 绑定存在 >0 处 —— 全文件必然有 click，等于没验。
 *     · 旧 T1-4 `'  从前有座山  '.trim().length > 0` —— 测的是 String.prototype.trim。
 *     · 旧 T1-5 `''.trim()` 不抛异常 —— 同上，与产品代码无关。
 *     · 旧 T1-6 全文件任意 `.trim()` 与 `.length >` 命中 —— 注释说「_convertWindow 附近」，
 *       实现却扫全文件；产品在输入侧根本不做 trim。断言与意图不符。
 *   替换后共 26 条。原稿此处写「21 条全部读 _convertWindow 的函数体」——不成立：
 *   实际只有 16 条读函数体，另 10 条读的是页面与 registry。按**读取的文本源**分五类，
 *   全部不用文件行号：
 *     · 16 条读 `_convertWindow` 函数体（先剥离注释与字符串，再做**函数体内相对次序**
 *       与**大括号块作用域**比较）—— C2、D1~D8、E1~E4、F2、H1、H2
 *     · 3 条读 index.html —— A1~A3（三个输入面各命中 1 次）
 *     · 3 条读入口文件全文，只剥注释、**保留字符串字面量** —— B1、B2（click 绑定形态
 *       含字符串参数，剥掉字符串就匹配不到）、F1（import 的模块路径本身是字符串）
 *     · 2 条读入口文件全文，剥注释与字符串 —— B3、C1（只数调用点，不关心字符串内容）
 *     · 2 条读 converters/registry.js —— G1、G2（导出表必须与产品同源）
 *
 *   为什么不复制产品清单：G2 的期望集由 `['story','storyboard','macro']` 两两全排列
 *   派生（6 条），写死清单的话产品漏一条时判据会跟着漏。
 *
 * 覆盖的缺陷形态（每一种都做过变异，见文件尾「变异记录」）：
 *   1 输入不从源窗口读（读死值）
 *   2 绕过 registry 直调转换函数（分叉出第二套算法）
 *   3 忘记 await（历史真实缺陷，见 registry.js 第210轮注释）
 *   4 门禁失败仍写目标窗口（静默覆盖用户内容）
 *   5 转换结果不写入目标窗口（功能整体失效）
 *   6 状态按钮不恢复（只在成功分支关，异常时卡在「转换中」）
 *   7 双绑（点一次跑两次，第214轮修过）
 *   8 6 条转换路径缺一条
 *
 * 未覆盖（因此 manifest 里 T1 不标 ok）：
 *   真实 DOM 下的值流 —— 空文本时目标窗口是否真的不变、非空文本是否真的写入、
 *   三个 textarea 是否是页面上真实存在的输入面。这些需要 browser 环境。
 *   依据 `封装相关事项/12-工作项-判据补齐.md` §7.3：主要缺陷形态未被覆盖时不得标 ok。
 *
 * 判别手段：「文件 + 正则/子串 + 命中次数」与「函数体内相对次序」。不含文件行号。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

// ── 断言框架 ──────────────────────────────────────────────
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

/** 命中次数。正则用 g，命中即计数。 */
function count(src, re) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  return (src.match(g) || []).length;
}

/**
 * 剥离注释与字符串字面量，用等长空格替换。
 * 目的：大括号配对与子串定位不被注释、字符串里的 `{` `}` 与关键字干扰。
 * 保持长度不变 ⇒ 在 sanitized 文本上的下标与原文本一一对应。
 */
function sanitize(src) {
  const out = src.split('');
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out[i] = ' '; i++; }
      continue;
    }
    if (c === '/' && n === '*') {
      out[i] = ' '; out[i + 1] = ' '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out[i] = ' '; i++; }
      if (i < src.length) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') {
      const q = c;
      out[i] = ' '; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') { out[i] = ' '; i++; if (i < src.length) { out[i] = ' '; i++; } continue; }
        out[i] = ' '; i++;
      }
      if (i < src.length) { out[i] = ' '; i++; }
      continue;
    }
    i++;
  }
  return out.join('');
}

/**
 * 只剥离注释，保留字符串字面量。
 * 用于「模式里带字符串」的匹配（如 querySelectorAll('.convert-btn')、
 * import ... from './converters/registry.js?v=202612292140'）——若用 sanitize，字符串会被清空，
 * 断言会变成恒假。这是本判据第一版踩过的坑：B1 与 F1 因此误红。
 */
function stripComments(src) {
  const out = src.split('');
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out[i] = ' '; i++; }
      continue;
    }
    if (c === '/' && n === '*') {
      out[i] = ' '; out[i + 1] = ' '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out[i] = ' '; i++; }
      if (i < src.length) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') {
      const q = c; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') { i += 2; continue; }
        i++;
      }
      if (i < src.length) i++;
      continue;
    }
    i++;
  }
  return out.join('');
}

/**
 * 从 idx 之后第一个 `{` 开始，返回配对大括号的 [开, 闭] 下标。
 * 返回 null 表示没找到配对。
 *
 * ★ 为什么需要它：只比较子串下标的先后，证明不了「这条语句在这个分支内」。
 *   复核时构造过一个变异：把门禁分支里的 `return` 移到分支外、写在写目标窗口之前。
 *   功能等于整体失效（永不写目标窗口），但只比下标的三条断言（D6、D7、D8）
 *   全部为真。所以判定必须落到**块作用域**，不能落到「谁在前面」。
 *
 * 注意：本函数只做「配对」，定位控制语句请用下面的 blockRangeStrict。
 */
function blockRange(san, idx) {
  const open = san.indexOf('{', idx);
  if (open < 0) return null;
  let depth = 0;
  for (let j = open; j < san.length; j++) {
    if (san[j] === '{') depth++;
    else if (san[j] === '}') {
      depth--;
      if (depth === 0) return [open, j];
    }
  }
  return null;
}

/** 取块内容（不含外层大括号）。 */
function blockBody(san, idx) {
  const r = blockRange(san, idx);
  return r ? san.slice(r[0] + 1, r[1]) : '';
}

/**
 * 严格版块定位：`afterHeaderIdx` 是**头部文本之后**的下标（不是头部起点），
 * 要求跳过空白后的第一个字符就是 `{`，否则返回 null（这条语句没有自己的块）。
 *
 * ★ 为什么必须有这一版：`blockRange` 取的是「idx 之后第一个 `{`」，它会**越过**
 *   无块单语句形态，错抓到后面某个无关的块。实测反例（变异 X3）：
 *   把门禁分支改成 `if (cliError) return;` 之后，`blockRange` 抓到的是后面
 *   `if (intermediate) {` 的块 —— 于是 D5「能定位块边界」照样通过，
 *   而 D7「块内不写目标窗口」也因为查错了块而通过。声明强于实现，等于没守。
 */
function blockRangeStrict(san, afterHeaderIdx) {
  let j = afterHeaderIdx;
  while (j < san.length && /\s/.test(san[j])) j++;
  if (san[j] !== '{') return null;
  let depth = 0;
  for (let k = j; k < san.length; k++) {
    if (san[k] === '{') depth++;
    else if (san[k] === '}') {
      depth--;
      if (depth === 0) return [j, k];
    }
  }
  return null;
}

/**
 * 截取一个方法的完整函数体（含签名到配对的右大括号）。
 * 用法：sliceMethod(sanitizedSrc, 'async _convertWindow(from, to) {')
 * 返回空串表示没找到——断言应当把它判红，而不是静默通过。
 */
function sliceMethod(san, header) {
  const start = san.indexOf(header);
  if (start < 0) return '';
  const open = san.indexOf('{', start + header.length - 1);
  if (open < 0) return '';
  let depth = 0;
  for (let j = open; j < san.length; j++) {
    if (san[j] === '{') depth++;
    else if (san[j] === '}') {
      depth--;
      if (depth === 0) return san.slice(start, j + 1);
    }
  }
  return '';
}

// ════════════════════════════════════════════════════════════
const HTML = read('index.html');
const GAME = read('js/game.js');
const REG = read('js/converters/registry.js');
const SAN = sanitize(GAME);
const STRIPPED = stripComments(GAME);
const BODY = sliceMethod(SAN, 'async _convertWindow(from, to) {');

console.log('\n── A 三个文本输入面存在 ───────────────────────────');
{
  ok(count(HTML, /id="storyInput"/) === 1, 'A1 storyInput 命中 1 次', `实际 ${count(HTML, /id="storyInput"/)}`);
  ok(count(HTML, /id="storyboardInput"/) === 1, 'A2 storyboardInput 命中 1 次', `实际 ${count(HTML, /id="storyboardInput"/)}`);
  ok(count(HTML, /id="macroInput"/) === 1, 'A3 macroInput 命中 1 次', `实际 ${count(HTML, /id="macroInput"/)}`);
}

console.log('\n── B 绑定唯一性（守双绑）──────────────────────────');
{
  // ★ 不能断言 `querySelectorAll('.convert-btn')` 只出现 1 次。实测该选择器在
  //   game.js 里合法地出现 3 次：绑定点击、切换禁用态（_setConverting）、同步文案
  //   （_syncConvertButtons）。断言「只查询一次」会把正常的文案同步判成缺陷。
  //   要守的缺陷形态是「点一次跑两次」，所以数**与 _convertWindow 绑定的 click 监听**。
  ok(count(STRIPPED, /addEventListener\('click',\s*\(\)\s*=>\s*\{\s*this\._convertWindow\(from, to\);\s*\}\)/) === 1,
    'B1 与 _convertWindow 绑定的 click 监听恰好 1 处',
    `实际 ${count(STRIPPED, /addEventListener\('click',\s*\(\)\s*=>\s*\{\s*this\._convertWindow\(from, to\);\s*\}\)/)}`);
  // 第214轮的真实回归形态：跨级按钮同时带 convert-btn 与 convert-skip，
  // 若再写一段 querySelectorAll('.convert-skip') 绑定，点一次会跑两次。
  ok(count(STRIPPED, /querySelectorAll\(\s*'\.convert-skip'\s*\)/) === 0,
    'B2 不存在 .convert-skip 的独立绑定（跨级按钮由 .convert-btn 统一覆盖）',
    `实际 ${count(STRIPPED, /querySelectorAll\(\s*'\.convert-skip'\s*\)/)}`);
  ok(count(SAN, /this\._convertWindow\s*\(/) === 1,
    'B3 _convertWindow 调用点恰好 1 处',
    `实际 ${count(SAN, /this\._convertWindow\s*\(/)}`);
}

console.log('\n── C 定义唯一性 ───────────────────────────────────');
{
  ok(count(SAN, /async _convertWindow\(from, to\)\s*\{/) === 1,
    'C1 _convertWindow 定义恰好 1 处',
    `实际 ${count(SAN, /async _convertWindow\(from, to\)\s*\{/)}`);
  ok(BODY.length > 0, 'C2 能截出 _convertWindow 函数体（后续断言依赖它）',
    `长度 ${BODY.length}`);
}

console.log('\n── D 函数体内的次序与作用域（守输入取值与门禁）───');
{
  const iInput = BODY.indexOf('const input = sourceEl.value');
  // S3（第26轮末）：convert 调用多了可选第三参 convOpts（剧本项两键的 factsText 透传，17 §4.5）。
  // 形状断言改前缀匹配，语义不变：仍要求调用恰一次、传入取到的 input、有 await。
  const iConvert = BODY.indexOf('convertViaRegistry(key, input');
  const iCli = BODY.indexOf('if (cliError)');
  const cliRange = iCli >= 0 ? blockRangeStrict(BODY, iCli + 'if (cliError)'.length) : null;
  const cliBody = cliRange ? BODY.slice(cliRange[0] + 1, cliRange[1]) : '';
  const iWrite = BODY.indexOf('targetEl.value = output');

  ok(iInput >= 0 && count(BODY, /const input = sourceEl\.value/) === 1,
    'D1 输入取自源窗口的值，且只取一次',
    `命中下标 ${iInput}`);
  ok(iInput >= 0 && iConvert > iInput,
    'D2 取值发生在调用转换之前（不是先转换后取值）',
    `input@${iInput} / convert@${iConvert}`);
  ok(count(BODY, /convertViaRegistry\(key, input/) === 1,
    'D3 转换入口调用 1 次，且传入的就是取到的 input',
    `实际 ${count(BODY, /convertViaRegistry\(key, input/)}`);
  ok(iWrite >= 0 && count(BODY, /targetEl\.value = output/) === 1,
    'D4 转换结果写入目标窗口，且只写一处',
    `命中下标 ${iWrite}`);

  // ★ 必须按大括号作用域判定。
  //   复核构造的反例：`if (cliError) { alert(...) } return; targetEl.value = output;`
  //   —— 只看「cliError 之后第一个 return」会判绿，而该写法让功能整体失效。
  ok(cliRange !== null,
    'D5 if (cliError) 后面紧跟它自己的块（不是无块单语句，也不是借用后面无关的块）',
    JSON.stringify(cliRange));
  ok(/\breturn\b/.test(cliBody),
    'D6 门禁失败分支（块内）有 return，不是块外的无条件 return',
    `块内文本长度 ${cliBody.length}`);
  ok(cliBody !== '' && !cliBody.includes('targetEl.value = output'),
    'D7 门禁失败分支内不写目标窗口（失败不写空产物）');
  ok(iWrite >= 0 && cliRange !== null && iWrite > cliRange[1],
    'D8 写目标窗口发生在门禁分支整体之后',
    `分支止于 ${cliRange ? cliRange[1] : -1} / write@${iWrite}`);
}

console.log('\n── E 目标窗口与状态恢复 ───────────────────────────');
{
  ok(BODY.includes('WINDOW_ELEMENT[to]'),
    'E1 目标窗口由 to 参数经映射表决定，未硬编码某个 id');
  ok(count(BODY, /this\._setConverting\(true\)/) === 1,
    'E2 进入转换时置「转换中」状态 1 次');
  // ★ 必须确认调用**在 finally 块内**，不能只比「offset 在 finally 之后」。
  //   复核构造的反例：finally 空块 + 块外恢复，异常路径不恢复，只比下标的写法判绿。
  //   定位用严格版：`} catch {` 这种把 finally 写成 catch 的退化，必须判 null，
  //   不能因为后面还有别的 `{` 就当成找到了 finally 块。
  const iFinally = BODY.indexOf('finally');
  const finRange = iFinally >= 0 ? blockRangeStrict(BODY, iFinally + 'finally'.length) : null;
  const finBody = finRange ? BODY.slice(finRange[0] + 1, finRange[1]) : '';
  ok(finRange !== null,
    'E3 finally 后面紧跟它自己的块（写成 catch 或后面无块的形态都不算）',
    JSON.stringify(finRange));
  ok(finBody.includes('this._setConverting(false)')
    && count(BODY, /this\._setConverting\(false\)/) === 1,
    'E4 「转换中」在 finally 块内恢复（异常路径也恢复），且只恢复一处',
    `finally 块内文本长度 ${finBody.length} / 全文恢复次数 ${count(BODY, /this\._setConverting\(false\)/)}`);
}

console.log('\n── F 走 registry，不分叉第二套算法 ─────────────────');
{
  ok(count(STRIPPED, /import\s*\{[^}]*convert as convertViaRegistry[^}]*\}\s*from\s*'\.\/converters\/registry\.js(?:\?[^']*)?'/) === 1,
    'F1 convertViaRegistry 由 converters/registry.js 具名导入 1 次');
  ok(count(BODY, /storyToStoryboard\s*\(/) === 0 && count(BODY, /storyboardToMacro\s*\(/) === 0,
    'F2 函数体内不直接调用转换函数（必须经 registry 路由）',
    `storyToStoryboard ${count(BODY, /storyToStoryboard\s*\(/)} / storyboardToMacro ${count(BODY, /storyboardToMacro\s*\(/)}`);
}

console.log('\n── G 6 条转换路径齐全 ─────────────────────────────');
{
  // 期望集由类型列表派生，不手写 6 条清单（rule 9：清单只允许一处字面量）。
  // S3（第26轮末）：17 §4.5 明文「storyboard_to_script 是第 7 条键」，17 §8「两键并存，不删旧键」；
  // 第 8 条 macro_to_script 是整链包装（供 3→1）。期望集 = 6 条主路径 + 2 条剧本项键，仍「无多无缺」。
  const TYPES = ['story', 'storyboard', 'macro'];
  const expected = TYPES.flatMap((f) => TYPES.filter((t) => t !== f).map((t) => `${f}_to_${t}`))
    .concat(['storyboard_to_script', 'macro_to_script']);
  const m = REG.match(/export const CONVERTER_KEYS = \[([\s\S]*?)\]/);
  // 口径（第26轮）：数组体内允许合法 // 行注释（registry 借注释记 17 §4.5/§8 设计依据）。
  // 先剥注释再切逗号，否则注释与后随键名粘连成假键（实测把 'storyboard_to_script' 吞掉）。
  // 语义不变：键集合仍须与期望集完全相等（无多无缺）——注释不是键，剥掉它不算放宽。
  const bodyNoCmt = m ? m[1].replace(/\/\/[^\n]*/g, '') : '';
  const keys = bodyNoCmt.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const missing = expected.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !expected.includes(k));
  ok(m !== null, 'G1 registry 导出 CONVERTER_KEYS 数组');
  ok(missing.length === 0 && extra.length === 0,
    `G2 3 类 × 2 方向共 ${expected.length} 条路径全部登记，无多无缺`,
    `缺 ${JSON.stringify(missing)} 多 ${JSON.stringify(extra)}`);
}

console.log('\n── H 异步契约（历史缺陷：忘记 await）──────────────');
{
  // registry.js 第210轮注释记的坑：api 路径返回 Promise，若调用方不 await，
  // result 是 Promise，result.ok 是 undefined，`!undefined` 为真 —— 会把成功判成失败，
  // 或者按 `ok !== false` 的写法把 undefined 判成成功并写入空产物。
  ok(count(BODY, /const result = await convertViaRegistry\(key, input/) === 1,
    'H1 调用处有 await（不拿 Promise 当结果）',
    `实际 ${count(BODY, /const result = await convertViaRegistry\(key, input/)}`);
  ok(count(BODY, /if \(!result\.ok\)/) === 1,
    'H2 成功判定读的是 result.ok，且只有一处判定',
    `实际 ${count(BODY, /if \(!result\.ok\)/)}`);
}

// ── 汇总 ──────────────────────────────────────────────────
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
}

/*
 * 变异记录（第17轮实测，第18轮按 26 条断言重算）。
 * 22 组变异，每组施加后跑本判据、记录红项，再**逐字节还原**并比对 md5：
 *   index.html        b2cb163f841faa58d7222b47ffe9b049
 *   js/game.js        bdbc8836b3c289a6de6bedf2b92335be
 *   registry.js       4532c20cd321765ab429c868bc5eb62e
 * 还原后三个 md5 全部回原值（脚本实测）。
 *
 * ★ 这张表是**跑出来的**，不是推出来的。第17轮首次成表时按「我以为哪条会红」填，
 *   复核重跑后发现 M1、M2、M8、N9 的红项全填错：M1 实际还打红 D8（写入消失后
 *   「写发生在分支之后」自然不成立）、M2 只打红 D6（D5 是定位前提，删 return 不影响定位）、
 *   M8/X2 打红的是 E4 不是 E3。已按实测更正——这也是「把推断当实测」的一次实证。
 *
 * 第一轮 8 组（打缺陷形态，对比原版 12 条）：
 *   变异                                        | 本判据变红        | 原版 12 条
 *   --------------------------------------------|-------------------|-------------
 *   M1 删掉 `targetEl.value = output;`          | D4、D8            | 全绿（漏）
 *   M2 门禁分支的 return 删掉                   | D6                | 全绿（漏）
 *   M3 `const input = sourceEl.value` -> `''`   | D1、D2            | 全绿（漏）
 *   M4 去掉 await                               | H1                | 全绿（漏）
 *   M5 直调 storyToStoryboard 绕开 registry     | D2、D3、F2、H1    | 全绿（漏）
 *   M6 恢复双绑（多一个 click 监听）            | B1、B3            | T1-3b 红（唯一重合）
 *   M7 CONVERTER_KEYS 删掉 macro_to_story       | G2                | 全绿（漏）
 *   M8 finally 里不恢复「转换中」               | E4                | 全绿（漏）
 *
 * 第二轮 10 组（补齐「每条断言都有自己的双向确认」，W3-2）：
 *   变异                                        | 变红                | 覆盖了哪几条
 *   --------------------------------------------|---------------------|-------------
 *   N1 storyInput 的 id 改坏                    | A1                  | A1
 *   N2 storyboardInput 的 id 改坏               | A2                  | A2
 *   N3 macroInput 的 id 改坏                    | A3                  | A3
 *   N4 加一段 .convert-skip 独立绑定            | B2                  | B2
 *   N5 方法去掉 async                           | C1、C2、D1~D8、E1~E4、H1、H2（16 条）| C1、C2
 *   N6 目标窗口硬编码成 WINDOW_ELEMENT[1]       | E1                  | E1
 *   N7 不置「转换中」状态                       | E2                  | E2
 *   N8 registry 导入路径改走 local 目录         | F1                  | F1
 *   N9 CONVERTER_KEYS 不再导出                  | G1、G2              | G1
 *   N10 成功判定改成 `ok !== false`             | H2                  | H2
 *
 * 第三轮 4 组（复核追加：专打「块作用域」这条主干，X1~X4）：
 *   变异                                        | 变红              | 说明
 *   --------------------------------------------|-------------------|-------------
 *   X1 门禁 return 移出块、写在写窗口之前       | D6                | 功能整体失效；只比下标的写法会全绿
 *   X2 finally 置空、恢复移到块外               | E4                | 异常路径不恢复；只比下标的写法会全绿
 *   X3 门禁走无块单语句 `if (cliError) return;` | D5、D6、D7、D8    | 见下（打出真缺陷）
 *   X4 `} finally {` 写成 `} catch (_e) {`      | E3、E4            | 正常路径不恢复
 *
 * ★ X3 打出的真缺陷（第18轮已修）：D5 原用 blockRange 的「后面第一个 `{`」定位，
 *   对 `if (cliError) return;` 这形态会**越过**它、抓到后面 `if (intermediate) {` 的块，
 *   于是 D5「能定位块边界」通过、D7「块内不写目标窗口」也因为查错了块而通过。
 *   已新增 blockRangeStrict（跳过空白后第一个字符必须是 `{`），D5、E3 改用它。
 *   修前 X3 红项 = {D6, D8}；修后 = {D5, D6, D7, D8}。
 *
 * 逐条映射（26 条无一遗漏，全部为实测）：
 *   A1←N1      A2←N2        A3←N3
 *   B1←M6      B2←N4        B3←M6
 *   C1←N5      C2←N5
 *   D1←M3,N5   D2←M3,M5,N5  D3←M5,N5     D4←M1,N5
 *   D5←N5,X3   D6←M2,X1,X3  D7←X3        D8←M1,X3
 *   E1←N5,N6   E2←N5,N7     E3←N5,X4     E4←M8,X2,X4,N5
 *   F1←N8      F2←M5
 *   G1←N9      G2←M7,N9
 *   H1←M4,M5   H2←N10
 *
 * 结论：原版 12 条对 8 类缺陷形态只覆盖 1 类（双绑）。
 * 重写后 26 条覆盖全部 8 类，且每一条都至少有一组变异能打红（上表逐条可查）。
 * 其中 D7 只有 X3 一组、C1/C2 只有 N5 一组 —— 覆盖面窄，但不是空转：
 * 抽掉那一条产品语句，它们就红。
 * N5 会连带打红 16 条 —— 因为方法不再是 async 会让函数体切片整体失效，
 * 属预期（那一条变异破坏的是结构前提，不是单个行为）。
 * 仍未覆盖：真实 DOM 值流（见文件头「未覆盖」）。
 */
process.exit(fail > 0 ? 1 : 0);
