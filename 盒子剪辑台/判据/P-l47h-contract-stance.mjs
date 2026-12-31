#!/usr/bin/env node
/**
 * P-l47h-contract-stance.mjs — L47-H 契约 stance 元数据守卫（第66轮）。
 *
 * 病灶（第65轮审计）：docs/cli-contract.json 中 stance 零命中（现有两处匹配是 distance
 *   子串）——CLI/LLM 不知道哪些动作是攻/守 ⇒ 无法在提示层预防混编，CLI 侧也无法校验。
 *
 * 修法：
 *   ① r210-extract-contract.mjs 派生顶层 actionStances 映射（只含带 stance 的动作，
 *      从 node-registry ACTIONS 实读，单一真值）；
 *   ② cli-core convergeScanMacro 对候选做 stance 提醒（提示层非阻断——浏览器侧四入口
 *      闸门会拒，CLI 只预警不代持裁决权）。
 *
 * 断言：
 *   A  契约 actionStances === 注册表派生（两层数据不许漂移）
 *   B  convergeScanMacro 真跑：攻守混编候选 → stdout 有 ⚠ stance 提醒；两攻 → 无
 *   C  静态：r210 源码按 ACTIONS.stance 派生（非手抄）
 *   D  变异自证：进程内翻转 stance（攻→守）后真跑不再提醒（判据有判别力）；恢复回绿
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
// 版本戳：判据动态加载产品模块时必须与产品内部说明符同 URL，否则同一模块分裂成两个实例。
const AV = JSON.parse(readFileSync(path.join(path.resolve('.'), 'asset-version.json'), 'utf8')).v;
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/') + '?v=' + AV;

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

console.log('=== A. 契约 actionStances === 注册表派生 ===');
const { ACTIONS } = await import(F('js/node-registry.js'));
const derived = Object.fromEntries(
  Object.entries(ACTIONS).filter(([, m]) => m && (m.stance === 'attack' || m.stance === 'defense'))
    .map(([t, m]) => [t, m.stance]));
const contract = JSON.parse(readFileSync(path.resolve('.', 'docs/cli-contract.json'), 'utf8'));
// 【2026-11-09 归因】原断言 32 个（攻16+守16）是第68轮清单死数字；武器扩编批（draw_sword/
//   sheathe_sword/plant_staff/whip_lash=攻 +4，sword_parry/blade_shatter=守 +2）落地后
//   注册表实派生 38 个（攻 20 + 守 18，与契约 actionStances 逐键一致），数字随实读重基线。
ok(Object.keys(derived).length === 38, '注册表带 stance 的动作共 38 个（攻 20 + 守 18）', JSON.stringify(derived));
ok(JSON.stringify(contract.actionStances) === JSON.stringify(derived),
  '契约 actionStances 与注册表派生逐键一致', JSON.stringify(contract.actionStances));

console.log('=== B. convergeScanMacro 真跑：混编提醒 / 同态势无提醒 ===');
const { convergeScanMacro } = await import(F('lib/cli-core.mjs'));
const mkMacro = (aType, bType) => [
  '[场景]', 'type=forest', '',
  '[人物A]', 'skin=hero', 'pos=-2,15,0',
  `0.5: ${aType} target=B dur=1.2`, '',
  '[人物B]', 'skin=guard', 'pos=2,15,0',
  `0.5: ${bType} target=A dur=1.4`, '',
].join('\n');
{
  const mixed = convergeScanMacro(mkMacro('throw_light', 'parry_kick'));
  ok(mixed.candidates.length >= 1, '混编场景扫出候选（间距 4 < 半径 8）', JSON.stringify(mixed.candidates.map(c => c.time)));
  ok(/⚠ stance 提醒/.test(mixed.stdout) && /攻守混编/.test(mixed.stdout),
    '混编候选输出 ⚠ stance 提醒（含攻守混编文案）');
  const clean = convergeScanMacro(mkMacro('throw_light', 'throw_heavy'));
  ok(clean.candidates.length >= 1 && !/⚠ stance 提醒/.test(clean.stdout),
    '两攻候选无提醒（不误报）');
}

console.log('=== C. r210 派生形态（非手抄） ===');
{
  const src = readFileSync(path.resolve('.', '判据/r210-extract-contract.mjs'), 'utf8');
  ok(/m\.stance \?\? null/.test(src), 'actionMeta 逐动作读 m.stance（注册表实读）');
  ok(/filter\(\(\[, m\]\) => m\.stance === 'attack' \|\| m\.stance === 'defense'\)/.test(src.replace(/\s+/g, ' ')) || /actionStances = Object\.fromEntries/.test(src),
    'actionStances 由 ACTIONS 过滤派生（非手抄映射）');
}

console.log('=== D. 变异自证：翻转 stance，提醒必须消失 ===');
{
  const orig = ACTIONS.throw_light.stance;
  let mixed2;
  try {
    ACTIONS.throw_light.stance = 'defense';       // 变异：攻→守 ⇒ A/B 同守 ⇒ 无混编
    mixed2 = convergeScanMacro(mkMacro('throw_light', 'parry_kick'));
  } finally {
    ACTIONS.throw_light.stance = orig;            // finally 恢复
  }
  ok(mixed2.candidates.length >= 1 && !/⚠ stance 提醒/.test(mixed2.stdout),
    'stance 翻转后提醒消失（判据有判别力）');
  const back = convergeScanMacro(mkMacro('throw_light', 'parry_kick'));
  ok(/⚠ stance 提醒/.test(back.stdout), '恢复真值后提醒回绿');
}

console.log('=== E. G5 提示层：buildNodeLanguageBrief 必须消费 actionStances（第67轮） ===');
{
  const { buildNodeLanguageBrief } = await import(F('判据/r245-lib.mjs'));
  const brief = buildNodeLanguageBrief(contract);
  ok(brief.includes('【态势 attack】throw_light　throw_heavy'),
    'brief 含态势 attack 行（两攻动作齐全）');
  ok(brief.includes('【态势 defense】parry_kick　dodge_weapon'),
    'brief 含态势 defense 行（两守动作齐全）');
  ok(brief.includes('禁一攻一守'), 'brief 含禁混编约束文案');
  // 计数派生（L47-C 纪律延续）：brief 的动作数必须与契约 nodeLanguage.actionBilingual 实数一致
  //   【2026-11-09 归因】原写死 63（第68轮口径）；注册表扩编至 80 动作后契约 actionBilingual
  //   实数=80、brief 实数=80，死数字随实读改 80（契约 JSON 无需改，其本就是派生值）。
  const expectPairs = Object.keys((contract.nodeLanguage || {}).actionBilingual || {}).length;
  const mCount = brief.match(/【(\d+) 个合法动作/);
  ok(mCount && Number(mCount[1]) === expectPairs && expectPairs === 81,
    'brief 动作计数与契约一致（81，WP41 新增 lie_down）', 'brief=' + (mCount && mCount[1]) + ' 契约=' + expectPairs);
  // 变异：抽掉 actionStances ⇒ 态势段必须消失（证明真消费，非静态文本）
  const bare = buildNodeLanguageBrief({ ...contract, actionStances: undefined });
  ok(!bare.includes('【态势 ') && !bare.includes('禁一攻一守'),
    '抽掉契约 actionStances 后态势段消失（真消费自证）');
  // 两处复刻同步：server.mjs 与 r245-lib 都按 contract.actionStances 装配（代码形态匹配）
  const srvSrc = readFileSync(path.resolve('.', 'server.mjs'), 'utf8');
  const libSrc = readFileSync(path.resolve('.', '判据/r245-lib.mjs'), 'utf8');
  ok(srvSrc.includes('contract.actionStances') && libSrc.includes('contract.actionStances'),
    'server.mjs 与 r245-lib.mjs 两处复刻同步消费 actionStances');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
