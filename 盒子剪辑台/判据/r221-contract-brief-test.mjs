/**
 * r221-contract-brief-test.mjs — 契约注入单测（第221轮）
 *
 * 存在理由：第221轮给契约的 `lintRules` 接上消费（此前是零消费死键）。
 *   「注入是否真的生效」必须**可机器验证**，不能只靠读代码自证 ⇒ 把 buildContractBrief
 *   抽成 lib/contract-brief.mjs 后直接用本单测验证产出文本。
 *
 * 断言（每条都打在产出文本上，不是「文件存在」这类恒真检查）：
 *   P1 契约文件存在且 lintRules 键在位
 *   P2 产出含【硬门禁 · 违反即判失败】标题
 *   P3 产出含 7 条 lint 判据的规则文本（逐条关键词）
 *   P4 产出含【lint 不检查】段（notChecked 5 条）
 *   P5 产出含 8 组合法枚举（动作/镜头/运镜/景别/lens/support/relation/view）
 *   P6 产出**不含**已删除的空转键（lexicons / actionMeta 的痕迹）
 *   P7 产出规模受控（≤ 6000 字符，防 prompt 膨胀）
 *
 * 用法：node 判据/r221-contract-brief-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContractBrief } from '../lib/contract-brief.mjs?v=202612292140';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/cli-contract.json'), 'utf8'));

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  OK ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  x ' + name + (extra ? '  ' + extra : '')); }
};

console.log('=== r221 契约注入单测 ===');

// P1
ok(contract && typeof contract === 'object', 'P1 契约可解析');
ok(Array.isArray(contract.lintRules?.checks) && contract.lintRules.checks.length === 7,
  'P1b 契约含 lintRules.checks（7 条）', '实际 ' + (contract.lintRules?.checks?.length ?? 0));
ok(!('lexicons' in contract), 'P1c 契约已无 lexicons 空转键');
ok(!('actionMeta' in contract), 'P1d 契约已无 actionMeta 空转键');

const brief = buildContractBrief(contract);
ok(typeof brief === 'string' && brief.length > 200, 'P2 buildContractBrief 产出非空', brief.length + ' 字符');

// P2/P3
ok(brief.includes('【硬门禁 · 违反即判失败】'), 'P3 产出含「硬门禁」标题');
const KEYS = ['empty_input', 'parse_error', 'unknown_action', 'path_min_points', 'fade_exempt', 'unknown_camera', 'unknown_rig'];
for (const id of KEYS) {
  const c = contract.lintRules.checks.find(x => x.id === id);
  ok(!!c && brief.includes(c.rule), 'P3b lint 判据已注入: ' + id, c ? '' : '契约中缺失');
}

// P4
ok(brief.includes('【lint 不检查'), 'P4 产出含 notChecked 段');
for (const n of contract.lintRules.notChecked) ok(brief.includes(n), 'P4b notChecked 条目注入: ' + n.slice(0, 14));

// P5
// P5 —— 注意 label 必须与 buildContractBrief 的 push 文案**逐字一致**（含 type/rig/shotType 后缀）
for (const [k, label] of [['actions', '动作 type'], ['cameraTypes', '镜头 type'], ['rigMoves', '运镜 rig'],
  ['shotTypes', '景别 shotType'], ['lens', '镜头 lens'], ['support', '机位 support'], ['relation', '关系 relation'], ['view', '视角 view']]) {
  const n = (contract.enums?.[k] || []).length;
  ok(brief.includes(`${label}（${n}）`), 'P5 枚举注入: ' + label, '条数 ' + n);
}

// P6 —— 已删键不得以任何形式残留
ok(!/shotAlias|actionLexicon|rigLexicon/.test(brief), 'P6 产出无已删词典痕迹');
ok(!brief.includes('actionMeta'), 'P6b 产出无 actionMeta 痕迹');

// P8 —— 第244轮：actionParams 常驻断言（第243轮才把 actionParams 接入注入，
//   此前无守卫 ⇒ 一旦回退成「契约有、brief 不输出」的死键，本测试不会红）。
//   判据打在【动作参数键】这一行的 token 上（整行 includes 短键会误命中别处，故按行拆词）。
const AP = contract.macroGrammar?.actionParams || [];
const apLine = brief.split('\n').find(l => l.startsWith('【动作参数键】'));
ok(!!apLine, 'P8 产出含「动作参数键」段');
// P8b —— 键数断言改为「brief 行 token 数 === 契约数组长度」的一致性断言。
//   原写死 `=== 18`：契约参数清单是从解析器源码机械派生的真值（L36-B 起作者面 23 键），
//   手写数字必然再漂（第63轮实测红）。真值对真值，判一致性不判某个历史数。
ok(AP.length > 0, 'P8b 契约 actionParams 非空（键数随真值走）', '实际 ' + AP.length);
if (apLine) {
  const apTokens = apLine.replace('【动作参数键】', '').trim().split(/\s+/);
  ok(apTokens.length === AP.length, 'P8b2 brief 动作参数键数与契约一致',
    'brief=' + apTokens.length + ' 契约=' + AP.length);
  for (const k of AP) ok(apTokens.includes(k), 'P8c 动作参数键在段内: ' + k);
}

// P7 —— 规模受控
ok(brief.length <= 6000, 'P7 产出规模受控（≤6000）', brief.length + ' 字符');

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
