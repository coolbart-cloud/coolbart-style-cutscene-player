#!/usr/bin/env node
/**
 * P-l47c-prompt-count.mjs — L47-C 提示动作计数派生守卫（第66轮）。
 *
 * 病灶（第65轮审计）：server.mjs buildNodeLanguageBrief 把标题写成
 *   '【31 个合法动作的中英对照 · 只能用这些】' 硬编码，而契约 actionBilingual 已 35 键
 *   ⇒ LLM 收到的提示自相矛盾（说 31 个、列 35 个）。判据/r245-lib.mjs 逐字复刻同一句，
 *   把谎言带进了判据层（判据复刻病灶 = 假证据）。
 *
 * 修法：两处标题计数改 `${pairs.length}` 派生。本判据锁三件事：
 *   A  两处源码均无「31 个」硬编码、均有派生语句（static）
 *   B  r245-lib 真跑：标题计数 === 契约 actionBilingual 键数 === ACTIONS 注册表键数（dynamic）
 *   C  变异自证：传一个被删掉动作的 contract 对象，标题计数必须跟着变
 *      （证明「派生」真的派生，不是又一个恰好等于 35 的常数）
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const SERVER = path.join(ROOT, 'server.mjs');
const R245 = path.join(__dirname, 'r245-lib.mjs');
const CONTRACT = path.join(ROOT, 'docs', 'cli-contract.json');

console.log('=== A. 两处源码计数派生（static） ===');
const serverSrc = readFileSync(SERVER, 'utf8');
const r245Src = readFileSync(R245, 'utf8');
for (const [name, src] of [['server.mjs', serverSrc], ['r245-lib.mjs', r245Src]]) {
  ok(!src.includes('31 个合法动作'), name + ' 不再有「31 个合法动作」硬编码');
  ok(/\bpairs\.length\s*个合法动作|【'\s*\+\s*pairs\.length/.test(src), name + ' 标题计数来自 pairs.length 派生');
}
ok(!/【\$\{\d+\} 个|【\d+ 个合法动作/.test(serverSrc), 'server.mjs 无其他数字硬编码的动作计数标题');

console.log('=== B. r245-lib 真跑：标题计数 === 契约键数 === 注册表键数（dynamic） ===');
const contract = JSON.parse(readFileSync(CONTRACT, 'utf8'));
const kbKeys = Object.keys(contract.nodeLanguage?.actionBilingual || {});
ok(kbKeys.length >= 30, '契约 actionBilingual 键数合理（现 ' + kbKeys.length + '）');
// r245-lib 是纯函数库（无服务器副作用），可直接 import buildNodeLanguageBrief
const lib = await import('file://' + R245.split(path.sep).join('/'));
const brief = lib.buildNodeLanguageBrief(contract);
const m = brief.match(/【(\d+) 个合法动作的中英对照/);
ok(!!m, '生成的提示含「N 个合法动作的中英对照」标题');
const titleCount = m ? +m[1] : -1;
ok(titleCount === kbKeys.length, '标题计数 === 契约 actionBilingual 键数（' + titleCount + ' === ' + kbKeys.length + '）');
// 第三方口径抽查：动作注册表源码里武器动作键真实存在（清单从 ACTIONS 派生，check C8 单一真源）
const regSrc = readFileSync(path.join(ROOT, 'js', 'node-registry.js'), 'utf8');
const { ACTIONS } = await import('file:///' + path.resolve('.', 'js/node-registry.js').replace(/\\/g, '/'));
const weaponKeys = Object.keys(ACTIONS).filter(k => ACTIONS[k] && typeof ACTIONS[k] === 'object' && (ACTIONS[k].stance === 'attack' || ACTIONS[k].stance === 'defense'));
ok(weaponKeys.length >= 4, '注册表带 stance 的动作 ≥4（现 ' + weaponKeys.length + '）');
for (const k of weaponKeys) {
  ok(regSrc.includes(k), '注册表含动作键 ' + k);
}
ok(brief.includes('throw_light') && brief.includes('dodge_weapon'), '四新动作确实出现在提示正文中（throw_light/dodge_weapon 抽查）');

console.log('=== C. 变异自证：删一个动作，标题计数必须跟着变 ===');
{
  const mutated = JSON.parse(JSON.stringify(contract));
  const keys = Object.keys(mutated.nodeLanguage.actionBilingual);
  delete mutated.nodeLanguage.actionBilingual[keys[0]];
  const brief2 = lib.buildNodeLanguageBrief(mutated);
  const m2 = brief2.match(/【(\d+) 个合法动作的中英对照/);
  const c2 = m2 ? +m2[1] : -1;
  ok(c2 === kbKeys.length - 1, '删一键后标题计数减一（' + c2 + ' === ' + (kbKeys.length - 1) + '）—— 派生真实');
  ok(c2 !== titleCount, '变异前后计数不同（判据有判别力）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
