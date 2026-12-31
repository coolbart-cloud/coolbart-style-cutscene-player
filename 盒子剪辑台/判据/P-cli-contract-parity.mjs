#!/usr/bin/env node
/**
 * P-cli-contract-parity.mjs — 契约 ⇄ 解析器 双向对齐（CLI 地址空间的地基）
 * ============================================================
 * 为什么需要这条判据（本轮发现的真实缺陷，不是假想）：
 *
 *   `docs/cli-contract.json` 由 `判据/r210-extract-contract.mjs` 生成，但
 *   macroGrammar 里的参数清单**原来是手写字面量数组**。手写清单无法自证与解析器一致，
 *   于是发生了两件事：
 *     ① 键名叫 `cameraParams31`，实际一直装着 33 项 —— 名字里的数字不参与任何断言，
 *        所以漂了无人发现。这是「名字与内容不符」的典型：**别名当契约**。
 *     ② `moves`（相机 isMovement 标记）、`attachTo`、`copyOf` 三个解析器认得的参数
 *        不在清单里，排除理由只写在注释里。注释无法被机器校验 ⇒ 排除与遗漏
 *        在文件形态上完全一样，无法区分。
 *
 *   本轮把清单改为「从 macro-system.js 机械派生 − 显式排除表」，于是本判据才有意义：
 *   它守的不是某个数字，而是**派生关系本身**。
 *
 * 断言（A~G，七条，全部双向）：
 *   A 契约 parserParams 与实时派生结果逐项相等（双向：多一个少一个都红）
 *   B cameraParams === parseCameraLine − authorFaceExcluded 的键
 *   C actionParams === parseActionLine（动作侧当前无排除；若将来有，必须显式登记排除）
 *   D authorFaceExcluded 的每个键必须真存在于 parseCameraLine（排除不存在的键 = 假声明）
 *   E identityFields 的每个键必须真存在于 parseCameraLine
 *   F 参数清单键名不得含数字（禁 `cameraParams31` 这类把项数写进名字的命名）
 *   G 生成器源码内不得有「参数名连续字面量数组」（禁手写清单回潮）
 *
 * requires: none（纯静态，零 server、零浏览器、零 Python）
 * sideEffect: none（只读，不写任何文件）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractMacroParams, MACRO_TO_NODE, NODE_TO_MACRO, TWO_LEVEL_ALIAS, toMacroField,
} from '../lib/macro-params.mjs?v=202612292140';
import { CAM_NODE_FIELD_WHITELIST } from '../js/cam-param-guard.js?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const CONTRACT = path.join(ROOT, 'docs', 'cli-contract.json');
const MACRO_SRC = path.join(ROOT, 'js', 'macro-system.js');
const GENERATOR = path.join(HERE, 'r210-extract-contract.mjs');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail !== undefined ? '  → ' + detail : '')); }
};

/**
 * 两个清单的差异描述。
 * ★ 必须区分「集合差」与「仅顺序差」：两者都该红（契约须按派生顺序，手改顺序等于手改产物），
 *   但**红的原因完全不同**，混为一谈会让人看不懂。实测踩过：删掉排除项 moves 后
 *   cameraParams 变成 34 项，期望也是 34 项、差集双向为空，旧版只报「34 vs 34，差集 []/[]」，
 *   完全看不出是顺序问题。
 */
const cmpLists = (a, b) => {
  const onlyA = a.filter((x) => !b.includes(x));
  const onlyB = b.filter((x) => !a.includes(x));
  const sameSet = onlyA.length === 0 && onlyB.length === 0;
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) return { same: true, detail: '' };
  if (sameSet) {
    // 找第一个位置不同的下标，直接点出来
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return {
      same: false,
      sameSet: true,
      detail: `集合相同但顺序不同（首个分歧在第 ${i + 1} 项：前者="${a[i]}" 后者="${b[i]}"；清单须按派生顺序，不得手改）`,
    };
  }
  return { same: false, sameSet: false, detail: `多出[${onlyA.join(',') || '-'}] 缺少[${onlyB.join(',') || '-'}]` };
};

const contract = JSON.parse(fs.readFileSync(CONTRACT, 'utf8'));
const g = contract.macroGrammar || {};
const live = extractMacroParams(MACRO_SRC);

console.log('P-cli-contract-parity — 契约 ⇄ 解析器 双向对齐');
console.log('  契约: ' + path.relative(ROOT, CONTRACT));
console.log('  源码: ' + path.relative(ROOT, MACRO_SRC));
console.log('');

// ── A：parserParams 与实时派生逐项相等 ──────────────────────────────
const declared = g.parserParams || {};
const liveFns = Object.keys(live.functions).sort();
const declFns = Object.keys(declared).sort();
ok(JSON.stringify(liveFns) === JSON.stringify(declFns),
  'A1 契约登记了全部 6 个解析函数',
  '契约 ' + JSON.stringify(declFns) + ' vs 实况 ' + JSON.stringify(liveFns));

let aMismatch = [];
for (const fn of liveFns) {
  const a = live.functions[fn].params;
  const b = declared[fn] || [];
  const c = cmpLists(a, b);
  if (!c.same) aMismatch.push(`${fn}: ${c.detail}`);
}
ok(aMismatch.length === 0, 'A2 每个解析函数的参数清单与源码逐项相等', aMismatch.join(' | '));

// ── B：cameraParams = parseCameraLine − authorFaceExcluded ────────
const excluded = g.authorFaceExcluded || {};
const camAll = live.functions.parseCameraLine.params;
const camExpect = camAll.filter((k) => !(k in excluded));
const b1 = cmpLists(g.cameraParams || [], camExpect);
ok(b1.same, 'B1 cameraParams = 解析器镜头参数 − 作者面排除', b1.detail);
// B2：镜头参数不得凭空多出源码里没有的键（防「契约撒谎」）
const camPhantom = (g.cameraParams || []).filter((k) => !camAll.includes(k));
ok(camPhantom.length === 0, 'B2 cameraParams 无源码不存在的键', camPhantom.join(','));

// ── C：actionParams = parseActionLine（当前无排除）────────────────
const actAll = live.functions.parseActionLine.params;
const c1 = cmpLists(g.actionParams || [], actAll);
ok(c1.same, 'C1 actionParams = 解析器动作参数', c1.detail);

// ── D：排除表里的每个键必须真存在（排除不存在的键 = 假声明）────────
const exclPhantom = Object.keys(excluded).filter((k) => !camAll.includes(k));
ok(exclPhantom.length === 0 && Object.keys(excluded).length > 0,
  'D1 authorFaceExcluded 的每个键都真存在于 parseCameraLine',
  exclPhantom.length ? '不存在的排除键: ' + exclPhantom.join(',') : '排除表为空（应至少含 attachTo/copyOf/moves）');
// D2：排除项必须有非空理由（空理由等于没登记）
const exclNoReason = Object.entries(excluded).filter(([, v]) => !v || String(v).trim().length < 8);
ok(exclNoReason.length === 0, 'D2 每个排除项都有可读理由（≥8 字符）', exclNoReason.map(([k]) => k).join(','));

// ── E：identityFields 的键必须真存在 ─────────────────────────────
const identPhantom = Object.keys(g.identityFields || {}).filter((k) => !camAll.includes(k));
ok(identPhantom.length === 0, 'E1 identityFields 的键都真存在于 parseCameraLine', identPhantom.join(','));
// E2：identityFields 必须声明 cliWritable（CLI 面维度，不能只有 authorFace）
const identNoCli = Object.entries(g.identityFields || {})
  .filter(([, v]) => typeof v.cliWritable !== 'boolean').map(([k]) => k);
ok(identNoCli.length === 0, 'E2 identityFields 每项都声明了 cliWritable', identNoCli.join(','));

// ── F：清单键名不得含数字（禁把项数写进名字）──────────────────────
const keyNames = ['cameraParams', 'actionParams'];
const numKeys = Object.keys(g).filter((k) => /\d/.test(k) && /Params$/.test(k));
ok(numKeys.length === 0 && keyNames.every((k) => k in g),
  'F1 参数清单键名不含数字，且用 cameraParams / actionParams 命名',
  numKeys.length ? '含数字的键: ' + numKeys.join(',') : '缺 cameraParams/actionParams');

// ── G：生成器内不得回潮「手写参数数组」────────────────────────────
// 判据形态：在 r210 源码里，cameraParams / actionParams 必须是**裸标识符**，
// 不能写成 `cameraParams: ['to', 'lookAt', ...]` 这种字面量数组。
// 允许的唯一形态：`cameraParams,` / `actionParams,`（简写属性，值来自派生变量）。
const genSrc = fs.readFileSync(GENERATOR, 'utf8');
const handwritten = [];
for (const name of ['cameraParams', 'actionParams', 'parserParams']) {
  // 匹配 `name: [` 或 `name: ['`（字面量数组）
  const re = new RegExp('\\b' + name + '\\s*:\\s*\\[', 'g');
  if (re.test(genSrc)) handwritten.push(name);
}
ok(handwritten.length === 0,
  'G1 生成器内参数清单不得手写字面量数组（必须取自 extractMacroParams）',
  handwritten.length ? '手写: ' + handwritten.join(',') : '');

// ── H：宏短名 ⇄ node 长名 别名表的一致性 ──────────────────────────
// ★ 为什么别名表要在这里守、而不在行为判据 P-cli-doc-io 里：
//   那条守的是「读写行为对不对」（真写一遍看结果），这条守的是**表本身有没有撒谎**。
//   表撒谎有两种形态，行为判据都测不出来（它只测夹具里出现过的字段）：
//     ① 短名在 parserParams 里根本不存在 ⇒ 凭空的别名，CLI 会写入一个解析器不认的键；
//     ② 长名不在 node 护栏白名单里 ⇒ 短名归一到长名后过不了护栏，读写突然被拒。
const macroParserParams = g.parserParams || {};
// 短名可能出现在多个解析函数里（dur 同时在相机/动作/字幕/特效），只要**有一处**认得即合法
const allParserKeys = new Set(Object.values(macroParserParams).flat());
const aliasEntries = Object.entries(MACRO_TO_NODE);

const aliasPhantom = aliasEntries.filter(([short]) => !allParserKeys.has(short)).map(([s]) => s);
ok(aliasPhantom.length === 0 && aliasEntries.length > 0,
  'H1 别名表里每个短名都真在 parserParams 里（否则是凭空的别名，会写出解析器不认的键）',
  aliasPhantom.length ? '源码里不存在的短名: ' + aliasPhantom.join(',') : '别名表为空');

// 长名（非两级路径）必须在 node 护栏白名单里。
// 例外必须显式登记成数据：nodeId 在 REJECTED_KEYS 里（正是因为不许被直接写），
// 白名单里没有它是**正确的**，不是表撒谎。
const LONG_NAME_NOT_IN_WHITELIST = {
  nodeId: 'REJECTED_KEYS：node 稳定 id 不许直接写（改它会让 attachTo/copyOf 引用悬空）',
  isMovement: '派生标记，真值由相机 type 决定，导出时被重算覆盖',
  seqGroup: '导入期成为该节点的稳定 id（oldId = act.seqGroup || act.nodeId），'
    + '不在运行时写白名单里是因为它由宏文本 seq= 承载、不该被 setCameraParam 运行时改写',
};
const longPhantom = aliasEntries
  .map(([, long]) => long)
  .filter((long) => !long.includes('.'))
  .filter((long) => !CAM_NODE_FIELD_WHITELIST.includes(long))
  .filter((long) => !(long in LONG_NAME_NOT_IN_WHITELIST));
ok(longPhantom.length === 0,
  'H2 别名表的每个长名（非两级路径）要么在 node 白名单里、要么在显式例外表里',
  longPhantom.length ? '既不在白名单也不在例外表: ' + longPhantom.join(',') : '');

// 例外表里的键必须真在别名表里（防例外表变成写错的挡箭牌）
const strayException = Object.keys(LONG_NAME_NOT_IN_WHITELIST)
  .filter((k) => !aliasEntries.some(([, long]) => long === k));
ok(strayException.length === 0,
  'H3 白名单例外表里不得出现别名表中不存在的长名',
  strayException.join(','));

// 反向表必须与正向表互逆（两级路径不参与，因为不可单值化）
const revBad = Object.entries(NODE_TO_MACRO)
  .filter(([long, short]) => MACRO_TO_NODE[short] !== long)
  .map(([long, short]) => `${long}→${short}`);
ok(revBad.length === 0, 'H4 NODE_TO_MACRO 与 MACRO_TO_NODE 互逆',
  revBad.join(','));

// 两级路径必须被登记进 TWO_LEVEL_ALIAS，否则 toMacroField 会返回一个不可用的单值键
const twoLevelLongs = aliasEntries.map(([, l]) => l).filter((l) => l.includes('.'));
const twoLevelParents = [...new Set(twoLevelLongs.map((l) => l.split('.')[0]))];
const unregisteredParent = twoLevelParents.filter((p) => !(p in TWO_LEVEL_ALIAS));
ok(unregisteredParent.length === 0 && twoLevelParents.length > 0,
  'H5 两级路径的父名必须在 TWO_LEVEL_ALIAS 里登记（否则会被当成单值键写入）',
  unregisteredParent.join(','));
// 登记的父名被寻址时必须给出指引而不是放行
const guideBad = twoLevelParents.filter((p) => {
  const r = toMacroField(p);
  return r.ok || !r.reason.includes('hand_');
});
ok(guideBad.length === 0, 'H6 寻址两级路径父名时给出 hand_left/hand_right 指引', guideBad.join(','));

// 反向表不得含两级路径（`handProps` 不可单值化，出现即为误登记）
ok(!('handProps' in NODE_TO_MACRO), 'H7 NODE_TO_MACRO 不含两级路径');

console.log('');
console.log(`通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
