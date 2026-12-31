#!/usr/bin/env node
/**
 * P-l47a-weapon-semantic.mjs — L47-A weapon 形态语义守卫（第66轮）。
 *
 * 病灶（第65轮审计）：武器四动作带 `needsProp` 字段——全仓零消费点（死字段），
 *   且守势 needsProp:false 语义撒谎（守势并非「不需要武器」，而是武器形态不同：
 *   攻=手持自己的掷出、守=预设自 spawn 来袭）。用户第61轮原话「默认必须是带武器的」
 *   在元数据层被表达错。
 *
 * 修法（总账推荐方案：一词一义）：needsProp → weapon: 'held' | 'incoming'。
 *   判定职责归 stance（attack/defense），形态声明归 weapon（held/incoming）。
 *
 * 本判据四组：
 *   A  注册表语义：四动作 weapon 正确，stance 互证，全表无 needsProp 死字段残留
 *   B  propScript 对齐：held ⇒ ensure 起手且无 spawn；incoming ⇒ spawn 起手，
 *      再按武器模式分档（43 号 §5.3 + 第68轮用户裁决「双/单武器并存」）：
 *      有 ensure = 双武器模式（自持格挡，ensure 必须在 at:0 先立）；无 ensure = 单武器模式
 *   C  actions.json 同源：prompt-kb 层 weapon 与注册表一致（两层数据不许漂移）
 *   D  变异自证：进程内翻转 weapon 值，B/C 检查必须变红；恢复后回绿
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const { ACTIONS } = await import(F('js/node-registry.js'));
// 清单单一真源（check C8/rule 9）：武器动作集 = 注册表带 stance 的动作，不手抄
const WEAPON_ACTIONS = Object.keys(ACTIONS).filter(k => ACTIONS[k] && typeof ACTIONS[k] === 'object' && (ACTIONS[k].stance === 'attack' || ACTIONS[k].stance === 'defense'));

// 单套检查（真数据与变异体共用；mutations 参数允许 D 组临时翻转字段）
function checkAll(mutate) {
  const out = [];
  for (const k of WEAPON_ACTIONS) {
    const a = ACTIONS[k];
    out.push([`${k}.weapon 存在且合法`, a.weapon === 'held' || a.weapon === 'incoming']);
  }
  out.push(['throw_light/throw_heavy weapon=held（攻=手持）',
    ACTIONS.throw_light.weapon === 'held' && ACTIONS.throw_heavy.weapon === 'held']);
  out.push(['parry_kick/dodge_weapon weapon=incoming（守=来袭）',
    ACTIONS.parry_kick.weapon === 'incoming' && ACTIONS.dodge_weapon.weapon === 'incoming']);
  // stance 互证：held ⇔ attack，incoming ⇔ defense
  for (const k of WEAPON_ACTIONS) {
    const a = ACTIONS[k];
    out.push([`${k} stance 与 weapon 互证`, (a.weapon === 'held') === (a.stance === 'attack')]);
  }
  // 全表死字段残留（数据键层面，注释里的历史引文不管）
  const dead = Object.keys(ACTIONS).filter(k => ACTIONS[k] && typeof ACTIONS[k] === 'object' && 'needsProp' in ACTIONS[k]);
  out.push(['ACTIONS 全表无 needsProp 死字段', dead.length === 0]);
  // B 组：propScript 起手形态对齐
  for (const k of WEAPON_ACTIONS) {
    const ps = ACTIONS[k].propScript || [];
    const hasEnsure = ps.some(s => s.act === 'ensure');
    const hasSpawn = ps.some(s => s.act === 'spawn');
    if (ACTIONS[k].weapon === 'held') {
      out.push([`${k}（held）propScript 以 ensure 起手且无 spawn`, hasEnsure && !hasSpawn]);
    } else if (hasEnsure) {
      // 双武器模式（43 号 §5.3）：自持格挡剑（ensure）+ 来袭（spawn）并存；
      // ensure 必须在 propScript 首位（at:0）—— 自持先立，来袭后至。
      out.push([`${k}（incoming·双武器）ensure 与 spawn 并存且 ensure 在首位`,
        hasSpawn && ps[0] && ps[0].act === 'ensure']);
    } else {
      // 单武器模式：全场只有来袭那把，不持械
      out.push([`${k}（incoming·单武器）以 spawn 起手且无 ensure`, hasSpawn && !hasEnsure]);
    }
  }
  // C 组：actions.json 同源
  let kb = null;
  try { kb = JSON.parse(readFileSync(path.resolve('.', 'js/prompt-kb/actions.json'), 'utf8')); } catch { /* 读失败记红 */ }
  for (const k of WEAPON_ACTIONS) {
    out.push([`actions.json ${k}.weapon 与注册表一致`, !!kb && kb[k] && kb[k].weapon === ACTIONS[k].weapon]);
  }
  if (mutate) mutate();
  return out;
}

console.log('=== A+B+C. 真数据全量检查 ===');
let results = checkAll();
for (const [label, cond] of results) ok(cond, label);

console.log('=== D. 变异自证：翻转 weapon 值，检查必须红 ===');
{
  const origL = ACTIONS.throw_light.weapon;
  const origP = ACTIONS.parry_kick.weapon;
  const mutant = () => { ACTIONS.throw_light.weapon = 'incoming'; ACTIONS.parry_kick.weapon = 'held'; };
  const restore = () => { ACTIONS.throw_light.weapon = origL; ACTIONS.parry_kick.weapon = origP; };
  let mutantResults;
  try {
    mutant();
    mutantResults = checkAll(() => {});          // 变异生效状态下整跑
  } finally {
    restore();                                    // finally 恢复真数据
  }
  ok(mutantResults.some(([, cond]) => !cond), 'weapon 值翻转后至少一条断言红（判据有判别力）');
  const restoredResults = checkAll(() => {});
  ok(restoredResults.every(([, cond]) => cond), '恢复后全部回绿');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
