#!/usr/bin/env node
/**
 * P-scene-whitelist — 场景白名单覆盖度判据（第87轮）
 *
 * 守什么。
 * prompt-kb/scenes.json 的 allowedActions 是 API 模式提示词的硬闸：
 * dynamic-prompt-engine.js 明写「仅当前场景可用，禁止编造其他动作名」。
 * 第68轮扩编 28 个武器攻守动作后，六场景白名单并集停在 28，
 * LLM 被显式禁止产出全部扩编动作 —— 写了新动作、没接进知识层、没人管。
 *
 * 本判据把三件事变成机器守卫：
 *   A 并集覆盖 —— 注册表 ACTION_TYPE_KEYS 每个动作必须至少进一个场景白名单。
 *     否则该动作在 API 模式对 LLM 不存在（结构性静默丢弃）。
 *   B 悬空引用 —— 每个场景 allowed/forbidden 里出现的 id 必须真实存在于注册表。
 *     白名单写死过期 id 等于给 LLM 一个引擎会拒绝的动作。
 *   C 自洽 —— 单场景 allowed ∩ forbidden 必须为空。同表既放行又禁止，
 *     提示词自相矛盾，LLM 行为不可预测。
 *   D 判别力 —— 在内存副本里删掉一个动作再跑同一检测器，必须报红。
 *     防 A 组差集函数写坏后恒绿（第44轮 L32 形态）。
 *
 * 为什么 D 组必须存在：A/B/C 都是「差集为空则绿」。若遍历写坏（漏文件、漏键），
 * 三组同时假绿。D 用一个已知坏样本验证检测器真会红。
 *
 * 数据来源：js/node-registry.js（运行时注册表，唯一动作真值）+
 *           js/prompt-kb/scenes.json（场景知识层）。两边都是现读现算。
 *
 * 用法：node 判据/P-scene-whitelist.mjs
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const lines = [];
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

// ── 读盘 ──────────────────────────────────────────────────────────────
const scenesPath = path.join(ROOT, 'js/prompt-kb/scenes.json');
const scenesRaw = JSON.parse(readFileSync(scenesPath, 'utf8'));
const sceneNames = Object.keys(scenesRaw).filter(k => !k.startsWith('_'));
const registry = new Set(ACTION_TYPE_KEYS);

lines.push(`注册表动作 ${registry.size} 个；场景 ${sceneNames.length} 个：${sceneNames.join(', ')}`);
ok(registry.size >= 60, 'A0 注册表动作规模 ≥60（防注册表本身被清空后判据假绿）',
  `实际 ${registry.size}`);
ok(sceneNames.length >= 6, 'A0 场景数 ≥6（防 scenes.json 被清空后判据假绿）',
  `实际 ${sceneNames.length}`);

// 检测器：对任意 {场景名→{allowed,forbidden}} 形态返回缺陷清单。
// 抽成纯函数是为了 D 组能对坏样本复用同一套逻辑。
function detect(map) {
  const defects = [];
  const union = new Set();
  for (const name of Object.keys(map)) {
    const allow = map[name].allowed || [];
    const forb = map[name].forbidden || [];
    for (const a of allow) {
      union.add(a);
      if (!registry.has(a)) defects.push(`B ${name}.allowed 悬空引用: ${a}`);
      if (forb.includes(a)) defects.push(`C ${name} 同一动作既 allowed 又 forbidden: ${a}`);
    }
    for (const f of forb) {
      if (!registry.has(f)) defects.push(`B ${name}.forbidden 悬空引用: ${f}`);
    }
  }
  for (const k of registry) {
    if (!union.has(k)) defects.push(`A 动作 ${k} 不在任何场景白名单中（API 模式 LLM 不可见）`);
  }
  for (const u of union) {
    if (!registry.has(u)) defects.push(`B 并集悬空引用: ${u}`);
  }
  return defects;
}

const current = {};
for (const name of sceneNames) {
  current[name] = {
    allowed: scenesRaw[name].allowedActions || [],
    forbidden: scenesRaw[name].forbiddenActions || [],
  };
}

lines.push('');
lines.push('【A+B+C 现行数据全量检测】');
const defects = detect(current);
ok(defects.length === 0, `A/B/C 六场景白名单对注册表 ${registry.size} 动作全覆盖、零悬空、零自相矛盾`,
  defects.slice(0, 8).join('；') + (defects.length > 8 ? `（共${defects.length}条）` : ''));

// 场景级非空：某场景 allowedActions 被整体清空时，只要并集仍被别的场景盖住，
// A 组不会红 —— 但该场景的 LLM 提示词会退化成只剩 AUX 强制注入。单独守。
const emptyScenes = sceneNames.filter(n => current[n].allowed.length === 0);
ok(emptyScenes.length === 0, 'A1 每个场景 allowedActions 非空（防单场景清空后并集仍绿）',
  `空场景: ${emptyScenes.join(',')}`);

lines.push('');
lines.push('【D 判别力：内存副本注入坏样本，检测器必须报红】');
// D1 动态选样：从现算数据里找「仅被单一场景持有」的动作，从该场景删掉。
//   不写死动作名 —— 未来动作扩编/迁移场景后判据依然成立（防数据演化把 D 组变成误报）。
const holderCount = {};
for (const k of registry) {
  holderCount[k] = sceneNames.filter(n => current[n].allowed.includes(k)).length;
}
const soloActions = Object.keys(holderCount).filter(k => holderCount[k] === 1);
ok(soloActions.length > 0, 'D0 存在仅单场景持有的动作（D1 的选样前提，兼守场景差异化不塌缩）',
  '单场景持有动作数=0，场景白名单已同质化');
const d1Target = soloActions[0];
const d1Scene = sceneNames.find(n => current[n].allowed.includes(d1Target));
const broken1 = JSON.parse(JSON.stringify(current));
broken1[d1Scene].allowed = broken1[d1Scene].allowed.filter(a => a !== d1Target);
const d1 = detect(broken1);
ok(d1.some(d => d.startsWith('A') && d.includes(d1Target)),
  `D1 删掉 ${d1Scene}.${d1Target}（动态选样）后检测器报 A 类红`, `实报 ${d1.length} 条缺陷`);
// D2 塞一个注册表外的假动作 → 必须出 B 类红
const broken2 = JSON.parse(JSON.stringify(current));
broken2.explore.allowed = [...broken2.explore.allowed, 'ghost_move'];
const d2 = detect(broken2);
ok(d2.some(d => d.startsWith('B') && d.includes('ghost_move')),
  'D2 塞入假动作 ghost_move 后检测器报 B 类红', `实报 ${d2.length} 条缺陷`);
// D3 同场景 allowed 与 forbidden 撞车 → 必须出 C 类红
const broken3 = JSON.parse(JSON.stringify(current));
broken3.narrative.forbidden = [...broken3.narrative.forbidden, 'wave'];
const d3 = detect(broken3);
ok(d3.some(d => d.startsWith('C') && d.includes('wave')),
  'D3 narrative 把 wave 同时放进 allowed+forbidden 后检测器报 C 类红', `实报 ${d3.length} 条缺陷`);

lines.push('');
lines.push(`合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  lines.push('');
  lines.push('★ 修复指引：');
  lines.push('  A 类 → 把缺的动作按场景语义加进 js/prompt-kb/scenes.json 对应场景 allowedActions，');
  lines.push('        并核对不与该场景 forbiddenActions 冲突；同步在 _modificationLog 记账。');
  lines.push('  B 类 → 悬空 id 要么改对、要么从白名单删除；禁止为过绿而往注册表塞同名假动作。');
  lines.push('  C 类 → 同场景 allowed/forbidden 二选一，以场景语义定去留。');
  lines.push('  D 类 → 检测器本身坏了，修本文件 detect()，不许改数据迁就。');
}
process.exitCode = fail > 0 ? 1 : 0;
console.log(lines.join('\n'));
