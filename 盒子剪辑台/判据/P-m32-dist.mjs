/**
 * P-m32-dist.mjs — 3→2 本地（11）：distance 产出 + 动作中文名派生 回归判据（第90轮）
 *
 * 守什么（对照 00-权威认知/06-12算法指导/11-宏转分镜-本地.md §7.1 U1/U2）：
 *   A组（U1 验收 a）：宏 [镜头] 行写 dist=N ⇒ 分镜行产出「距离N」；
 *     同构无 dist ⇒ 不含「距离」（判别力：证明 A1 不是恒真）。
 *   B组（U2）：actionNames 已由注册表动态派生——注册表全量动作逐个端到端
 *     （【2026-11-09 归因】注释里的 63/63 为第87轮口径，现注册表 80，规模死数字只留在 B2），
 *     产出必须含各自 cn[0] 标准 label、且不含英文 type 原文。
 *   C组（U2 判别力）：英文动作名残留检测器——产出镜头行「| 人物X<英文type>」模式零命中；
 *     坏样本（把期望 label 换成英文原文模拟旧 22 项手抄表）检测器必须报红。
 *
 * 数据现读 node-registry（ACTION_TYPE_KEYS / getActionMeta），无写死名单。
 * 用法：node 判据/P-m32-dist.mjs
 */
import { pathToFileURL } from 'node:url';
const ROOT = new URL('../', import.meta.url);
const { ACTION_TYPE_KEYS, getActionMeta } = await import(new URL('js/node-registry.js', ROOT));
const { translationEngine } = await import(new URL('js/translation-engine.js', ROOT));

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label); } };

const mkMacro = (camLine) => [
  '[场景]', 'type=arena', '',
  '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=1.5', '',
  '[人物B]', 'skin=guard pos=2,0,0', '', '[镜头]', camLine,
].join('\n');
const conv = (macro) => {
  try { return translationEngine.convert('macro', 'storyboard', macro) || {}; }
  catch (e) { return { output: '', error: e }; }
};

console.log('A组 · distance 产出（U1 验收 a）');
{
  const r = conv(mkMacro('0: cut shot=MEDIUM subject=A dist=5 dur=3'));
  const out = r.output || '';
  ok(r.ok !== false && out.includes('距离5'), 'A1 dist=5 → 分镜行含「距离5」');
  const r2 = conv(mkMacro('0: cut shot=MEDIUM subject=A dur=3'));
  const out2 = r2.output || '';
  ok(!out2.includes('距离'), 'A2 同构无 dist ⇒ 不含「距离」（判别力）');
}

console.log('B组 · 动作中文名 63/63 注册表派生（U2）');
{
  const bad = [];
  for (const k of ACTION_TYPE_KEYS) {
    const m = getActionMeta(k);
    const label = m && Array.isArray(m.cn) && m.cn[0];
    if (!label) { bad.push(`${k}: 无 cn[0]`); continue; }
    let line = `0.5: ${k} dur=1.5`;
    if (m.needsPath || m.movement) line += ' path=0,0,0;1,0,0';
    if (m.needsTarget) line += ' target=B';
    const macro = ['[场景]', 'type=arena', '', '[人物A]', 'skin=hero pos=0,0,0', line,
      '', '[人物B]', 'skin=guard pos=2,0,0', '', '[镜头]', '0: cut shot=MEDIUM subject=A dur=3'].join('\n');
    const out = conv(macro).output || '';
    if (!out.includes(label) || out.includes(k)) bad.push(`${k} (期望「${label}」)`);
  }
  ok(bad.length === 0, `B1 ${ACTION_TYPE_KEYS.length} 动作端到端：产出含 cn[0] 标准词且不含英文 type 原文（异常 ${bad.length} 项${bad.length ? '：' + bad.slice(0, 5).join('、') : ''}）`);
  // 【2026-11-09 归因】原死数字 63 是第87轮口径；Wave1B/Wave10/武器扩编批/Wave4B 四批共 +17
  //   后注册表实读 80（ACTION_TYPE_KEYS 运行时为准），死数字随实读重基线。
  ok(ACTION_TYPE_KEYS.length === 81, 'B2 注册表动作规模 81（WP41 新增 lie_down；注册表扩编时本条提醒同步复核）');

  const r3 = conv(['[场景]', 'type=arena', '', '[人物A]', 'skin=hero pos=0,0,0', '0.5: sweep_cut target=B dur=2',
    '', '[人物B]', 'skin=guard pos=2,0,0', '', '[镜头]', '0: cut shot=CLOSE_UP subject=A dur=3'].join('\n'));
  const out3 = r3.output || '';
  ok(out3.includes('横斩') && !out3.includes('sweep_cut'), 'B3 武器攻守代表 sweep_cut → 「横斩」（第85轮实测缺陷样本）');
}

console.log('C组 · 英文动作名残留检测器 + 判别力');
{
  // 检测器：镜头行人物动作槽出现连续英文标识符（旧 22 项手抄表时代的残留形态）
  const detectEnAction = (out) => (out || '').split('\n')
    .filter(l => /人物[AB].*\|\s*人物[AB][a-z][a-z_]*/.test(l) || /人物[AB][a-z][a-z_]{2,}/.test(l));
  const allOut = [];
  for (const k of ACTION_TYPE_KEYS) {
    const m = getActionMeta(k);
    let line = `0.5: ${k} dur=1.5`;
    if (m.needsPath || m.movement) line += ' path=0,0,0;1,0,0';
    if (m.needsTarget) line += ' target=B';
    const macro = ['[人物A]', 'skin=hero pos=0,0,0', line, '', '[镜头]', '0: cut shot=MEDIUM subject=A dur=3'].join('\n');
    allOut.push(conv(macro).output || '');
  }
  ok(allOut.every(o => detectEnAction(o).length === 0), `C1 ${ACTION_TYPE_KEYS.length} 产出英文动作名残留检测零命中`);

  // 坏样本：模拟旧 22 项手抄表（weapon 族回显英文）——检测器必须报红，否则恒绿（R32/L32 形态）
  const legacySample = '镜头1 (0-3s)：中景·平视 | 人物Asweep_cut → 缓慢推进';
  ok(detectEnAction(legacySample).length > 0, 'C2 坏样本（英文回显）检测器必须报红（判别力）');
}

console.log(`\nP-m32-dist：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
